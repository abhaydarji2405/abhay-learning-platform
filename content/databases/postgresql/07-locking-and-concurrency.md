# Locking and Concurrency Control

:::goals
- Name PostgreSQL's table lock modes, which statements take them, and read the lock conflict matrix
- Explain the lock queue and why a quick ALTER TABLE can freeze a busy table, and use lock_timeout to prevent it
- Use the four row lock modes (FOR UPDATE, FOR NO KEY UPDATE, FOR SHARE, FOR KEY SHARE) with NOWAIT and SKIP LOCKED
- Build a reliable job queue with `FOR UPDATE SKIP LOCKED`
- Implement optimistic locking with a version column, and choose between optimistic and pessimistic locking
- Use advisory locks for application-level mutual exclusion
- Explain how deadlocks happen, how PostgreSQL detects them, and how to prevent them
- Find who is blocking whom with pg_locks, pg_stat_activity and pg_blocking_pids()
:::

Chapter 6 showed that MVCC lets readers and writers work without waiting for each other. But
some things must wait: two transactions cannot change the same row at the same moment, and
nobody should read a table while another transaction is dropping one of its columns. That is
what **locks** are for. This chapter covers every kind of lock you can see and control,
the patterns built on them (job queues, optimistic locking, advisory locks), and the
production problems they cause (lock queues, deadlocks) with their fixes.

:::note Two sessions on paper, again
Blocking needs two sessions. The browser database has one, so waiting and deadlocks are
shown as timelines. Locks that a single transaction *holds* are fully visible in `pg_locks`,
so those examples are runnable.
:::

## The kinds of locks

:::eli10 Keys to a school
A school has different kinds of keys. The **main gate key** controls the whole building
(table locks). Each **locker** has its own small padlock (row locks). There is also a
**sign-up sheet on the noticeboard** that the pupils agree to respect, even though no real
door is locked (advisory locks). And the **head teacher** walks around checking that two
pupils are not each waiting for the other's key forever (the deadlock detector).
:::

| Kind | Protects | Where you see it |
|---|---|---|
| **Table-level locks** (8 modes) | A whole table (or index, sequence) | `pg_locks`, `locktype = 'relation'` |
| **Row-level locks** (4 modes) | Individual rows | Stored in the row's `xmax`; waiters appear in `pg_locks` |
| **Transaction ID locks** | "Wait until transaction X finishes" | `pg_locks`, `locktype = 'transactionid'` |
| **Advisory locks** | Whatever your application decides | `pg_locks`, `locktype = 'advisory'` |
| **Predicate locks** (SIRead) | Reads under Serializable (Chapter 6) | `pg_locks`, `mode = 'SIReadLock'` |
| Lightweight locks, spinlocks | Internal shared-memory structures | Only as wait events in `pg_stat_activity` |

All heavyweight locks are held **until the end of the transaction** (except advisory locks
taken at session level). You cannot release a table or row lock early.

## Table-level lock modes

Every statement takes a table-level lock on each table it touches, automatically. There are
eight modes. Their names are historical and confusing (a "Row Exclusive" lock is a *table*
lock), so learn them by the statements that take them:

| Mode | Taken by |
|---|---|
| **ACCESS SHARE** | `SELECT` |
| **ROW SHARE** | `SELECT … FOR UPDATE / FOR SHARE` (and other row-locking clauses) |
| **ROW EXCLUSIVE** | `INSERT`, `UPDATE`, `DELETE`, `MERGE` |
| **SHARE UPDATE EXCLUSIVE** | `VACUUM` (not FULL), `ANALYZE`, `CREATE INDEX CONCURRENTLY`, `REINDEX CONCURRENTLY`, some `ALTER TABLE` forms (e.g. `VALIDATE CONSTRAINT`, `SET STATISTICS`) |
| **SHARE** | `CREATE INDEX` (non-concurrent) |
| **SHARE ROW EXCLUSIVE** | `CREATE TRIGGER`, some `ALTER TABLE` forms (e.g. `ADD FOREIGN KEY`) |
| **EXCLUSIVE** | `REFRESH MATERIALIZED VIEW CONCURRENTLY` |
| **ACCESS EXCLUSIVE** | `DROP TABLE`, `TRUNCATE`, `VACUUM FULL`, `CLUSTER`, `REINDEX` (non-concurrent), most `ALTER TABLE` forms, `LOCK TABLE` (default mode) |

Which modes conflict (✗ = the second must wait for the first):

```text
 Requested ↓  /  Held →   AS   RS   RE   SUE  S    SRE  E    AE
 ACCESS SHARE (AS)                                            ✗
 ROW SHARE (RS)                                          ✗    ✗
 ROW EXCLUSIVE (RE)                            ✗    ✗    ✗    ✗
 SHARE UPDATE EXCL. (SUE)                 ✗    ✗    ✗    ✗    ✗
 SHARE (S)                           ✗    ✗         ✗    ✗    ✗
 SHARE ROW EXCL. (SRE)               ✗    ✗    ✗    ✗    ✗    ✗
 EXCLUSIVE (E)                  ✗    ✗    ✗    ✗    ✗    ✗    ✗
 ACCESS EXCLUSIVE (AE)     ✗    ✗    ✗    ✗    ✗    ✗    ✗    ✗
```

The rows of that matrix that matter every day:

- **SELECT conflicts only with ACCESS EXCLUSIVE.** Reads keep working during VACUUM, CREATE
  INDEX, inserts and updates. Only DROP, TRUNCATE, VACUUM FULL and most ALTER TABLE stop them.
- **INSERT/UPDATE/DELETE (ROW EXCLUSIVE) do not conflict with each other** at table level.
  Concurrent writers only meet at row level.
- **CREATE INDEX (SHARE) blocks writes**; CREATE INDEX CONCURRENTLY (SHARE UPDATE EXCLUSIVE)
  does not.
- **SHARE UPDATE EXCLUSIVE conflicts with itself**, so two VACUUMs (or a VACUUM and a CREATE
  INDEX CONCURRENTLY) on the same table never run at the same time.

Watch a transaction collect locks:

```sql
BEGIN;
SELECT count(*) FROM products;
SELECT relation::regclass AS rel, mode
FROM pg_locks
WHERE pid = pg_backend_pid() AND locktype = 'relation'
  AND relation::regclass::text NOT LIKE 'pg_%'
ORDER BY 1::text, 2;

UPDATE products SET stock = stock - 1 WHERE id = 7;
SELECT locktype, relation::regclass AS rel, mode
FROM pg_locks
WHERE pid = pg_backend_pid() AND locktype IN ('relation', 'transactionid')
  AND coalesce(relation::regclass::text, '') NOT LIKE 'pg_%'
ORDER BY 1, 2::text, 3;

ALTER TABLE products ADD COLUMN note text;
SELECT mode FROM pg_locks
WHERE pid = pg_backend_pid() AND relation = 'products'::regclass ORDER BY 1;
ROLLBACK;
```

```text
BEGIN

 count
-------
    20
(1 row)

      rel      |      mode
---------------+-----------------
 products      | AccessShareLock
 products_pkey | AccessShareLock
(2 rows)

UPDATE 1

   locktype    |      rel      |       mode
---------------+---------------+------------------
 relation      | products      | AccessShareLock
 relation      | products_pkey | AccessShareLock
 relation      | products      | RowExclusiveLock
 relation      | products_pkey | RowExclusiveLock
 transactionid |               | ExclusiveLock
(5 rows)

ALTER TABLE

        mode
---------------------
 AccessExclusiveLock
 AccessShareLock
 RowExclusiveLock
(3 rows)

ROLLBACK
```

Notes:

- The SELECT also locked `products_pkey`: the planner opens every index of the table it
  considers, so indexes get ACCESS SHARE too.
- The UPDATE added ROW EXCLUSIVE locks and made the transaction take an **XID**. Every
  transaction holds an exclusive lock on its own XID (`transactionid` lock). Other sessions
  that need to wait for this transaction (for example, to update the same row) wait on that
  lock.
- The ALTER TABLE took ACCESS EXCLUSIVE. Until this transaction ends, **nobody else can even
  read `products`**. Locks only accumulate; they are released all together at COMMIT or
  ROLLBACK.

You can also lock explicitly with `LOCK TABLE name IN mode MODE [NOWAIT]`, but explicit table
locks are rarely the right tool in application code; row locks are.

## The lock queue: how a fast ALTER takes a site down

:::eli10 The queue at the school gate
Pupils go in and out of the gate freely. A delivery truck needs the gate closed for one
minute. The truck must wait until the pupils inside the gateway have passed. But while the
truck waits, every pupil who arrives must queue **behind the truck**, even though they would
not get in its way. If one slow pupil dawdles in the gateway, the whole school is stuck
outside.
:::

Lock requests queue up in order. A new request must wait if it conflicts with a lock that is
**held or already waiting in the queue**. That rule creates the most common locking outage:

```text
 Session A (report)          | Session B (migration)          | Sessions C, D, E … (app)
-----------------------------+--------------------------------+-----------------------------
 BEGIN;                      |                                |
 SELECT … FROM orders …;     |                                |
   -- runs for 5 minutes,    |                                |
   -- holds ACCESS SHARE     |                                |
                             | ALTER TABLE orders             |
                             |   ADD COLUMN note text;        |
                             |   -- needs ACCESS EXCLUSIVE:   |
                             |   -- waits for A               |
                             |                                | SELECT … FROM orders …;
                             |                                |   -- ACCESS SHARE conflicts
                             |                                |   -- with B's WAITING lock:
                             |                                |   -- queues behind B
                             |                                | (every request piles up,
                             |                                |  connections run out)
 COMMIT;  -- 5 minutes later |                                |
                             |   -- B runs in 5 ms            |
                             |                                |   -- C, D, E … finally run
```

Adding a nullable column is instant (a catalog change). But it needs ACCESS EXCLUSIVE for a
moment, and while it *waits* for that moment, it blocks everyone. The fix is to never let DDL
wait long:

```pgsql
SET lock_timeout = '3s';
ALTER TABLE orders ADD COLUMN note text;
-- If it cannot get the lock within 3 s it fails with
-- "canceling statement due to lock timeout" instead of freezing the table.
-- Retry later (migration tools can retry automatically).
```

Volume 4 (zero-downtime migrations) builds on this: every migration on a busy database sets
`lock_timeout`, and long-running transactions are hunted down before deploying.

## Row-level locks

:::eli10 A padlock on one locker
Changing one pupil's locker does not need the whole school closed. Each locker has its own
padlock. Most of the time you do not even notice the padlocks: they are put on automatically
when you change a locker and taken off when your transaction ends.
:::

Writers lock the rows they change: UPDATE and DELETE wait if another transaction has locked
the same row, until it commits or rolls back. You can also lock rows you only read, with a
locking clause on SELECT. There are four modes, from strongest to weakest:

| Clause | Use | Taken automatically by |
|---|---|---|
| `FOR UPDATE` | You will update or delete the row, or change its key | `DELETE`, `UPDATE` of a unique/primary key column |
| `FOR NO KEY UPDATE` | You will update non-key columns | `UPDATE` that does not change key columns |
| `FOR SHARE` | Nobody may change the row while you rely on it | none |
| `FOR KEY SHARE` | Nobody may delete the row or change its key | foreign key checks on the referenced row |

Conflicts between them (✗ = must wait):

```text
 Requested ↓ / Held →   FOR KEY SHARE  FOR SHARE  FOR NO KEY UPDATE  FOR UPDATE
 FOR KEY SHARE                                                        ✗
 FOR SHARE                                         ✗                  ✗
 FOR NO KEY UPDATE                      ✗          ✗                  ✗
 FOR UPDATE              ✗              ✗          ✗                  ✗
```

The weak modes exist for **foreign keys**. Inserting an order checks that the customer row
exists and takes `FOR KEY SHARE` on it, so the customer cannot be deleted before the order
commits. A normal UPDATE of the customer's name takes only `FOR NO KEY UPDATE`, which does not
conflict with `FOR KEY SHARE`, so inserting orders and editing customers do not block each
other. (Before PostgreSQL 9.3 they did, and it was a well-known pain.)

### Where row locks live

PostgreSQL does **not** keep a list of locked rows in memory: a transaction might lock
millions of rows. Instead, a row lock is written into the tuple itself: the locker's XID goes
into `xmax` with a flag saying "locked only". To wait for a row, another session looks at
`xmax`, finds the XID and waits on that **transaction's** lock.

```sql
BEGIN;
SELECT id, name, stock FROM products WHERE id = 7 FOR UPDATE;
SELECT ctid, xmin, xmax, pg_current_xact_id() AS me FROM products WHERE id = 7;
ROLLBACK;
```

```text
BEGIN

 id |        name         | stock
----+---------------------+-------
  7 | Mechanical Keyboard |    60
(1 row)

 ctid  | xmin | xmax | me
-------+------+------+-----
 (0,7) | 662  | 663  | 663
(1 row)

ROLLBACK
```

The row's `xmax` is now our own XID even though we did not update anything. This is the same
mechanism that made the products' `xmax` non-zero in Chapter 1 (foreign key checks took
`FOR KEY SHARE`). When several transactions share-lock one row, `xmax` holds a **multixact**
ID pointing to the list of lockers (Chapter 6). One consequence: locking rows **writes to the
table** (it dirties the page and generates WAL), so `SELECT … FOR UPDATE` on many rows is not
free.

### NOWAIT and SKIP LOCKED

By default a locking SELECT waits for a conflicting lock. Two options change that:

- `NOWAIT`: do not wait; raise an error immediately (`could not obtain lock on row in relation
  "…"`, SQLSTATE 55P03).
- `SKIP LOCKED`: do not wait; silently skip rows that are locked and return the others.

```text
 Session A                                   | Session B
---------------------------------------------+---------------------------------------------
 BEGIN;                                      |
 SELECT * FROM seats WHERE id = 12           |
   FOR UPDATE;                               |
                                             | SELECT * FROM seats WHERE id = 12
                                             |   FOR UPDATE NOWAIT;
                                             | ERROR:  could not obtain lock on row in
                                             |         relation "seats"
                                             | SELECT * FROM seats WHERE id IN (11,12,13)
                                             |   FOR UPDATE SKIP LOCKED;
                                             |   -- returns seats 11 and 13 only
 COMMIT;                                     |
```

`NOWAIT` suits interactive features ("someone else is editing this, try again").
`SKIP LOCKED` is made for **queues**, where any free item will do.

## Building a job queue with SKIP LOCKED

:::eli10 Taking tickets from a pile
Ten workers stand at a table with a pile of task tickets. Each worker grabs the top ticket
that nobody else is holding, puts their hand on it, and works on it. Nobody waits for anybody,
and no ticket is done twice. If a worker faints, their hand comes off the ticket and someone
else can take it.
:::

Many apps need background jobs: send emails, resize images, call webhooks. A table plus
`FOR UPDATE SKIP LOCKED` gives you a correct, transactional queue without a separate broker:

```sql
-- db: empty
CREATE TABLE jobs (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind       text NOT NULL,
  payload    jsonb NOT NULL,
  status     text NOT NULL DEFAULT 'queued'
             CHECK (status IN ('queued', 'running', 'done', 'failed')),
  attempts   int NOT NULL DEFAULT 0,
  run_after  timestamptz NOT NULL DEFAULT '2026-01-01',
  locked_at  timestamptz
);
-- only queued jobs are indexed: the index stays tiny however many jobs are done
CREATE INDEX jobs_ready_idx ON jobs (run_after, id) WHERE status = 'queued';

INSERT INTO jobs (kind, payload) VALUES
  ('email',  '{"to": "ana@example.com"}'),
  ('resize', '{"image": 17}'),
  ('email',  '{"to": "ben@example.com"}');

-- a worker claims the next job
WITH next_job AS (
  SELECT id FROM jobs
  WHERE status = 'queued' AND run_after <= '2026-01-02'
  ORDER BY run_after, id
  LIMIT 1
  FOR UPDATE SKIP LOCKED
)
UPDATE jobs j
SET status = 'running', attempts = attempts + 1, locked_at = '2026-01-02 10:00+00'
FROM next_job
WHERE j.id = next_job.id
RETURNING j.id, j.kind, j.payload, j.attempts;

SELECT id, kind, status, attempts FROM jobs ORDER BY id;
```

```text
CREATE TABLE

CREATE INDEX

INSERT 0 3

 id | kind  |          payload          | attempts
----+-------+---------------------------+----------
  1 | email | {"to": "ana@example.com"} |        1
(1 row)

 id |  kind  | status  | attempts
----+--------+---------+----------
  1 | email  | running |        1
  2 | resize | queued  |        0
  3 | email  | queued  |        0
(3 rows)
```

(The fixed timestamps stand in for `now()` so the output is stable; a real worker uses
`now()`.) How it behaves with several workers:

```text
 Worker 1                                    | Worker 2
---------------------------------------------+---------------------------------------------
 BEGIN;                                      | BEGIN;
 WITH next_job AS (… FOR UPDATE SKIP LOCKED) |
 UPDATE … RETURNING …;   -- claims job 1     |
                                             | WITH next_job AS (… FOR UPDATE SKIP LOCKED)
                                             | UPDATE … RETURNING …;
                                             |   -- job 1 is locked: skipped
                                             |   -- claims job 2, no waiting
 COMMIT;                                     | COMMIT;
```

Two designs for processing:

1. **Claim and commit, then work** (shown above): the claim transaction commits immediately
   with `status = 'running'`; the worker does the job outside any transaction, then marks it
   `done` (or back to `queued` with a later `run_after` on failure). A **reaper** query puts
   back jobs whose `locked_at` is too old (worker crashed):
   `UPDATE jobs SET status = 'queued' WHERE status = 'running' AND locked_at < now() - interval
   '10 minutes'`. Long jobs never hold a transaction open.
2. **Work inside the transaction**: claim with `FOR UPDATE SKIP LOCKED` and keep the
   transaction open while working, then delete or mark the job done and commit. If the worker
   dies, the connection drops, the transaction rolls back, and the job is automatically
   available again. Simple and exactly-once in the database, but only for short jobs (seconds):
   long open transactions hold back VACUUM (Chapter 6).

:::tip Queue hygiene
- Keep the queue table small: delete or archive done jobs, or partition by time (Chapter 11).
  A queue table with millions of dead rows gets slow.
- Use a **partial index** on the ready jobs, as above.
- Add `attempts` and a maximum; move poison jobs to `failed`.
- To wake workers instantly instead of polling, combine with `LISTEN/NOTIFY`.
- Libraries such as pg-boss and Graphile Worker (Node.js) implement this pattern for you.
:::

## Optimistic locking with a version column

:::eli10 Checking the page number before you save
Two people edit the same document on paper. Instead of locking it, each writes down "I
started from version 5". When saving, the clerk checks: "Is the document still at version 5?"
If yes, save it as version 6. If someone already saved version 6, the second person is told
"the document changed, please look again".
:::

Pessimistic locking (`FOR UPDATE`) holds a lock while the user thinks. That is impossible
across HTTP requests: a user may open an edit form, go to lunch, and come back. **Optimistic
locking** takes no lock while reading. It detects a conflict at write time:

```sql
-- db: empty
CREATE TABLE documents (
  id      int PRIMARY KEY,
  title   text NOT NULL,
  body    text NOT NULL,
  version int NOT NULL DEFAULT 1
);
INSERT INTO documents (id, title, body) VALUES (1, 'Policy', 'Draft text');

-- Ana and Ben both load the document: both see version 1.
-- Ana saves first: the WHERE matches, version becomes 2.
UPDATE documents SET body = 'Ana''s text', version = version + 1
WHERE id = 1 AND version = 1
RETURNING id, version;

-- Ben saves, still believing it is version 1: no row matches.
UPDATE documents SET body = 'Ben''s text', version = version + 1
WHERE id = 1 AND version = 1
RETURNING id, version;

SELECT id, body, version FROM documents;
```

```text
CREATE TABLE

INSERT 0 1

 id | version
----+---------
  1 |       2
(1 row)

 id | version
----+---------
(0 rows)

 id |    body    | version
----+------------+---------
  1 | Ana's text |       2
(1 row)
```

Ben's UPDATE affected **0 rows**. The application checks the row count (or the empty
RETURNING) and responds with "409 Conflict: the document was changed by someone else", shows
the latest version, and lets Ben merge his edits. No lock was held between the read and the
write, and Ana's work was not silently overwritten (a lost update, Chapter 6).

The check is safe under concurrency: if Ana and Ben send their UPDATEs at the same instant,
one takes the row lock first and bumps the version; the other waits, then (at Read Committed)
re-checks `version = 1` against the new row version, finds 2, and updates nothing.

:::tip Version column, updated_at, or xmin?
A dedicated `version int` (or `bigint`) is the clearest. `updated_at timestamptz` works if it is
set by the database and has enough precision, but two writes in the same microsecond collide.
Some ORMs use the hidden `xmin` column as a free version number; it works, but it changes on
any update (including ones you do not care about) and is an internal detail. In HTTP APIs the
version maps naturally to an **ETag** with `If-Match` headers.
:::

### Optimistic or pessimistic?

| | Optimistic (version check) | Pessimistic (`SELECT … FOR UPDATE`) |
|---|---|---|
| Lock held while the user thinks | none | for the whole transaction |
| Works across HTTP requests | yes | no (only within one transaction) |
| On conflict | the write affects 0 rows; app retries or asks the user | the second transaction waits |
| Best when | conflicts are rare; human editing; APIs | conflicts are frequent; short critical sections inside one request (stock, balances, seats) |

## Advisory locks

:::eli10 The sign-up sheet
An advisory lock is a name on a sign-up sheet: "I'm using the printer". The printer itself is
not locked; everyone simply agrees to check the sheet first. PostgreSQL keeps the sheet for
you, makes sure only one person signs each line at a time, and wipes the line if that person
leaves.
:::

**Advisory locks** lock a number that means whatever your application decides: "the nightly
billing job", "migrations", "user 42's import". PostgreSQL enforces mutual exclusion on the
number but attaches no meaning to it.

| Function | Behaviour |
|---|---|
| `pg_advisory_lock(key)` | Wait until the lock is free, hold it until unlock or session end |
| `pg_try_advisory_lock(key)` | Return true if acquired, false immediately if not |
| `pg_advisory_unlock(key)` | Release a session-level lock |
| `pg_advisory_xact_lock(key)`, `pg_try_advisory_xact_lock(key)` | Held until the **transaction** ends; no unlock needed |
| `…_shared` variants | Shared mode: many holders, excludes exclusive holders |

Keys are one `bigint` or two `int`s. To lock by name, hash it:

```sql
SELECT pg_try_advisory_lock(42) AS got_42,
       pg_try_advisory_lock(hashtext('nightly-billing')) AS got_billing;

SELECT locktype, objid, mode, granted FROM pg_locks WHERE locktype = 'advisory'
ORDER BY objid;

SELECT pg_advisory_unlock(42) AS released_42;
SELECT count(*) AS advisory_locks_left FROM pg_locks WHERE locktype = 'advisory';
```

```text
 got_42 | got_billing
--------+-------------
 t      | t
(1 row)

 locktype |   objid    |     mode      | granted
----------+------------+---------------+---------
 advisory |         42 | ExclusiveLock | t
 advisory | 3993195869 | ExclusiveLock | t
(2 rows)

 released_42
-------------
 t
(1 row)

 advisory_locks_left
---------------------
                   1
(1 row)
```

A typical use is a **singleton job**: several app servers run the same cron schedule, but only
one should do the work:

```pgsql
-- every server runs this; only one gets true and does the work
SELECT pg_try_advisory_lock(hashtext('nightly-billing'));
-- … do the billing if true …
SELECT pg_advisory_unlock(hashtext('nightly-billing'));
```

Migration tools use the same trick (Volume 4): each deploy takes an advisory lock before
applying migrations, so two instances starting at once never run them twice.

:::warning Advisory locks and connection poolers
A **session-level** advisory lock belongs to the database connection. Behind a transaction-mode
pooler (PgBouncer `pool_mode = transaction`), your next statement may run on a different
server connection, so you cannot reliably unlock, and another client may inherit the lock. Use
the **transaction-level** variants (`pg_advisory_xact_lock`) there, or a dedicated direct
connection. Also note `hashtext` can collide: two different names may map to the same key.
:::

## Deadlocks

:::eli10 Two pupils and two keys
Pupil A holds the art-room key and wants the music-room key. Pupil B holds the music-room key
and wants the art-room key. Each waits for the other forever. The head teacher notices,
picks one pupil, and makes them give their key back so the other can continue.
:::

A **deadlock** is a cycle of waits: A waits for B while B waits for A. The classic case is two
transfers locking the same two accounts in opposite orders:

```text
 Session A                                   | Session B
---------------------------------------------+---------------------------------------------
 BEGIN;                                      | BEGIN;
 UPDATE accounts SET balance = balance - 10  |
   WHERE id = 1;   -- locks row 1            |
                                             | UPDATE accounts SET balance = balance - 20
                                             |   WHERE id = 2;   -- locks row 2
 UPDATE accounts SET balance = balance + 10  |
   WHERE id = 2;   -- waits for B            |
                                             | UPDATE accounts SET balance = balance + 20
                                             |   WHERE id = 1;   -- waits for A: a cycle!
                                             |
                 … after deadlock_timeout (1 s) the detector runs …
                                             |
                                             | ERROR:  deadlock detected
                                             | DETAIL: Process 2001 waits for ShareLock on
                                             |   transaction 901; blocked by process 2000.
                                             |   Process 2000 waits for ShareLock on
                                             |   transaction 902; blocked by process 2001.
                                             | HINT:  See server log for query details.
   -- A's UPDATE now continues               |
 COMMIT;                                     | ROLLBACK;
```

How detection works: a session that has waited for a lock longer than `deadlock_timeout`
(default 1 s) runs the deadlock detector, which looks for a cycle in the wait graph. If it
finds one, it aborts **one** of the transactions (the one that ran the check) with SQLSTATE
**40P01**. The other continues. Deadlocks are not a crash, but each one wastes a second of
waiting and a whole transaction of work.

How to prevent them:

1. **Lock in a consistent order.** If every transfer updates the lower account id first, the
   cycle cannot form. In SQL: `SELECT … FROM accounts WHERE id IN (1, 2) ORDER BY id FOR UPDATE`
   at the start of the transaction, then do the updates.
2. **Keep transactions short** and do not wait for users or network calls while holding locks.
3. **Lock everything you need up front** rather than gradually.
4. **Retry on 40P01** like a serialization failure (the retry helper in Chapter 6 already
   includes it).
5. Watch out for hidden lock orders: foreign key checks, triggers that update other tables,
   and batch UPDATEs that touch rows in different physical orders.

```sql
-- db: empty
CREATE TABLE accounts (id int PRIMARY KEY, balance numeric NOT NULL CHECK (balance >= 0));
INSERT INTO accounts VALUES (1, 100), (2, 50);

-- transfer 30 from account 2 to account 1, locking both rows in id order first
BEGIN;
SELECT id, balance FROM accounts WHERE id IN (2, 1) ORDER BY id FOR UPDATE;
UPDATE accounts SET balance = balance - 30 WHERE id = 2;
UPDATE accounts SET balance = balance + 30 WHERE id = 1;
COMMIT;

SELECT id, balance FROM accounts ORDER BY id;
```

```text
CREATE TABLE

INSERT 0 2

BEGIN

 id | balance
----+---------
  1 |     100
  2 |      50
(2 rows)

UPDATE 1

UPDATE 1

COMMIT

 id | balance
----+---------
  1 |     130
  2 |      20
(2 rows)
```

Whichever direction the money moves, both rows are locked lowest id first, so two concurrent
transfers between the same accounts queue up instead of deadlocking.

## Timeouts: limits that protect the server

| Setting | Stops | Typical value |
|---|---|---|
| `lock_timeout` | a statement waiting for any lock longer than this | `'3s'` for migrations, a few seconds for app requests |
| `statement_timeout` | any statement running longer than this | `'30s'` for web requests, higher for reports |
| `idle_in_transaction_session_timeout` | a session sitting idle inside an open transaction | `'5min'` |
| `transaction_timeout` | a whole transaction (PostgreSQL 17+) | depends on the workload |
| `deadlock_timeout` | how long to wait before checking for a deadlock (also the threshold for `log_lock_waits`) | `'1s'` (default) |

Set them per role (`ALTER ROLE app SET statement_timeout = '30s'`), per session, or per
transaction with `SET LOCAL`:

```pgsql
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';
UPDATE orders SET status = 'shipped' WHERE id = 42;
COMMIT;
-- A statement that exceeds statement_timeout fails with:
-- ERROR:  canceling statement due to statement timeout
```

:::warning Timeouts need retries or clear errors
A timeout turns an endless wait into an error, which is what you want, but the application must
handle it: retry with backoff for transient lock waits, or return a clear error to the user.
Also turn on `log_lock_waits` (newer releases enable it by default) so the server log records
every wait longer than `deadlock_timeout`, with the blocking process.
:::

## Watching locks

When the app "hangs", the first question is: **who is waiting, and for whom?** Sessions waiting
on a heavyweight lock show `wait_event_type = 'Lock'` in `pg_stat_activity`, and
`pg_blocking_pids(pid)` returns the PIDs blocking a given session:

```pgsql
SELECT blocked.pid                    AS blocked_pid,
       left(blocked.query, 40)        AS blocked_query,
       now() - blocked.query_start    AS waiting_for,
       blocking.pid                   AS blocking_pid,
       blocking.state                 AS blocking_state,
       left(blocking.query, 40)       AS blocking_query,
       now() - blocking.xact_start    AS blocking_xact_age
FROM pg_stat_activity AS blocked
JOIN LATERAL unnest(pg_blocking_pids(blocked.pid)) AS b(pid) ON true
JOIN pg_stat_activity AS blocking ON blocking.pid = b.pid
WHERE blocked.wait_event_type = 'Lock'
ORDER BY waiting_for DESC;
```

An illustrative result during an incident (PIDs and times made up):

```text
 blocked_pid | blocked_query            | waiting_for | blocking_pid | blocking_state
-------------+--------------------------+-------------+--------------+--------------------
        3112 | ALTER TABLE orders ADD … | 00:02:11    |         2987 | idle in transaction
        3120 | SELECT * FROM orders WH… | 00:02:05    |         3112 | active
        3125 | UPDATE orders SET statu… | 00:02:01    |         3112 | active
```

Read it as a tree: 2987 is **idle in transaction** (someone ran BEGIN and a SELECT, and never
committed) and blocks the ALTER (3112), which blocks everyone else (the lock queue). The fix is
to end 2987: `SELECT pg_cancel_backend(2987)` cancels its current query (not enough when it is
idle), `SELECT pg_terminate_backend(2987)` closes its connection and rolls back its
transaction. Then find out why that session was left open.

`pg_locks` itself shows every lock, granted or waiting. Its main columns: `locktype`,
`relation`, `transactionid`, `mode`, `granted` (false = waiting), `pid`, and `waitstart`
(PostgreSQL 14+, when the wait began). You can query it from SQL in one session too:

```sql
BEGIN;
LOCK TABLE orders IN SHARE ROW EXCLUSIVE MODE NOWAIT;
SELECT locktype, relation::regclass AS rel, mode, granted, waitstart
FROM pg_locks
WHERE pid = pg_backend_pid() AND relation = 'orders'::regclass;
ROLLBACK;
```

```text
BEGIN

LOCK TABLE

 locktype |  rel   |         mode          | granted | waitstart
----------+--------+-----------------------+---------+-----------
 relation | orders | ShareRowExclusiveLock | t       |
(1 row)

ROLLBACK
```

## Practice

:::question Q1. Which statements can run while a long `CREATE INDEX` (not concurrent) builds on a table: SELECT, INSERT, UPDATE, VACUUM?
**Answer:** Only SELECT. CREATE INDEX takes a SHARE lock, which conflicts with ROW EXCLUSIVE
(INSERT/UPDATE/DELETE) and with SHARE UPDATE EXCLUSIVE (VACUUM). Reads (ACCESS SHARE) are fine.
`CREATE INDEX CONCURRENTLY` takes SHARE UPDATE EXCLUSIVE instead, which allows writes.
:::

:::question Q2. Adding a nullable column is instant, yet `ALTER TABLE orders ADD COLUMN note text` froze the whole site for five minutes. What happened and how do you prevent it?
**Answer:** The ALTER needed an ACCESS EXCLUSIVE lock and had to wait for a long-running
transaction holding ACCESS SHARE on orders. While it waited in the queue, every new query on
orders (even plain SELECTs) queued behind it. Prevent it with `SET lock_timeout = '3s'` before
DDL (fail fast and retry), and by finding and ending long-running or idle-in-transaction
sessions before deploying.
:::

:::question Q3. Why doesn't an UPDATE of a customer's name block inserting an order for that customer?
**Answer:** The UPDATE does not change a key column, so it takes only a `FOR NO KEY UPDATE` row
lock. The foreign key check of the order INSERT takes `FOR KEY SHARE` on the customer row.
Those two modes do not conflict. Only deleting the customer or changing its key (`FOR UPDATE`)
would conflict with the FK check.
:::

:::question Q4. Where does PostgreSQL store row locks, and what is a consequence of that design?
**Answer:** In the tuple header: the locker's XID (or a multixact ID for several lockers) goes
into `xmax` with lock-only flags. So there is no memory limit on the number of locked rows, but
locking rows writes to the table pages (dirty pages, WAL), and you cannot list locked rows from
`pg_locks` (only the waiters and the transaction ID locks show up there).
:::

:::question Q5. What does this return in a single session? `SELECT pg_try_advisory_lock(7), pg_try_advisory_lock(7);`
**Answer:** `t | t`. Advisory locks are re-entrant for the session that holds them: the same
session can acquire the same lock again (it then needs two unlocks to fully release it).
`pg_try_advisory_lock` returns false only when *another* session holds the lock.
:::

:::question Q6. Two workers run the job-claiming query at the same moment without SKIP LOCKED (plain FOR UPDATE). What happens?
**Answer:** Both select the same first job; the second worker waits on the first worker's row
lock. When the first commits (status now 'running'), the second re-checks its WHERE clause at
Read Committed, finds the row no longer matches `status = 'queued'`, and gets **no row**, even
though other jobs are waiting. Workers serialise on the head of the queue and sometimes come
back empty. SKIP LOCKED lets each worker move past locked rows immediately.
:::

:::question Q7. How does PostgreSQL choose which transaction to abort in a deadlock, and how long does detection take?
**Answer:** A waiting session runs the deadlock check after waiting `deadlock_timeout` (default
1 s). If it finds a cycle, it aborts its own transaction with SQLSTATE 40P01, and the others in
the cycle continue. So detection takes at least about one second, and which transaction loses
depends on which one checked first.
:::

:::question Q8. When would you choose optimistic locking over SELECT … FOR UPDATE?
**Answer:** When the read and the write happen in different requests or transactions (a user
editing a form), when conflicts are rare, or when you cannot hold a transaction open. Choose
`FOR UPDATE` for short critical sections inside one transaction with frequent contention, such
as decrementing stock or booking a seat, where waiting a few milliseconds is better than
failing and retrying.
:::

:::exercise Seat reservation without double booking
A cinema app shows free seats; when a customer clicks "book", the server must reserve the seat
only if it is still free, and fail fast (not wait) if another customer is in the middle of
booking the same seat. Create a `seats` table and write the booking transaction using a row
lock with NOWAIT. Run it for seat 12, then show the table.

**Solution**

```sql
-- db: empty
CREATE TABLE seats (id int PRIMARY KEY, booked_by text);
INSERT INTO seats SELECT g, NULL FROM generate_series(1, 20) g;

BEGIN;
SELECT id FROM seats WHERE id = 12 AND booked_by IS NULL FOR UPDATE NOWAIT;
UPDATE seats SET booked_by = 'customer-77' WHERE id = 12 AND booked_by IS NULL;
COMMIT;

SELECT id, booked_by FROM seats WHERE id BETWEEN 11 AND 13 ORDER BY id;
```

```text
CREATE TABLE

INSERT 0 20

BEGIN

 id
----
 12
(1 row)

UPDATE 1

COMMIT

 id |  booked_by
----+-------------
 11 |
 12 | customer-77
 13 |
(3 rows)
```

If another session holds the lock on seat 12, `FOR UPDATE NOWAIT` fails immediately with
SQLSTATE 55P03 and the app answers "this seat is being booked, pick another". If the SELECT
returns no row, the seat was already booked. The `booked_by IS NULL` check in the UPDATE is a
second guard. An even simpler design for this rule is a single atomic statement:
`UPDATE seats SET booked_by = $1 WHERE id = $2 AND booked_by IS NULL RETURNING id` (zero rows
returned = not available), but it waits instead of failing fast when the row is locked.
:::

:::exercise A complete job queue cycle
Build a job queue that supports claiming with SKIP LOCKED, marking jobs done, retrying failed
jobs with a delay, and giving up after 3 attempts. Insert three jobs, claim one, fail it once
(it should be re-queued with a later run time), claim again, and mark it done. Use fixed
timestamps instead of `now()` so the result is reproducible.

**Solution**

```sql
-- db: empty
CREATE TABLE jobs (
  id        int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind      text NOT NULL,
  status    text NOT NULL DEFAULT 'queued',
  attempts  int NOT NULL DEFAULT 0,
  run_after timestamptz NOT NULL DEFAULT '2026-03-01 09:00+00',
  last_error text
);
CREATE INDEX jobs_ready_idx ON jobs (run_after, id) WHERE status = 'queued';
INSERT INTO jobs (kind) VALUES ('email'), ('report'), ('email');

-- claim (at 09:00)
UPDATE jobs SET status = 'running', attempts = attempts + 1
WHERE id = (SELECT id FROM jobs
            WHERE status = 'queued' AND run_after <= '2026-03-01 09:00+00'
            ORDER BY run_after, id LIMIT 1 FOR UPDATE SKIP LOCKED)
RETURNING id, kind, attempts;

-- the job failed: re-queue with a delay, or give up after 3 attempts
UPDATE jobs
SET status    = CASE WHEN attempts >= 3 THEN 'failed' ELSE 'queued' END,
    run_after = '2026-03-01 09:00+00'::timestamptz + attempts * interval '5 minutes',
    last_error = 'SMTP timeout'
WHERE id = 1;

-- claim again at 09:06: job 1 is ready again, but job 2 is older in the queue
UPDATE jobs SET status = 'running', attempts = attempts + 1
WHERE id = (SELECT id FROM jobs
            WHERE status = 'queued' AND run_after <= '2026-03-01 09:06+00'
            ORDER BY run_after, id LIMIT 1 FOR UPDATE SKIP LOCKED)
RETURNING id, kind, attempts;

UPDATE jobs SET status = 'done' WHERE id = 2;
SELECT id, kind, status, attempts, run_after, last_error FROM jobs ORDER BY id;
```

```text
CREATE TABLE

CREATE INDEX

INSERT 0 3

 id | kind  | attempts
----+-------+----------
  1 | email |        1
(1 row)

UPDATE 1

 id |  kind  | attempts
----+--------+----------
  2 | report |        1
(1 row)

UPDATE 1

 id |  kind  | status | attempts |       run_after        |  last_error
----+--------+--------+----------+------------------------+--------------
  1 | email  | queued |        1 | 2026-03-01 09:05:00+00 | SMTP timeout
  2 | report | done   |        1 | 2026-03-01 09:00:00+00 |
  3 | email  | queued |        0 | 2026-03-01 09:00:00+00 |
(3 rows)
```

The failed job went back to `queued` with `run_after` pushed 5 minutes per attempt (a simple
linear backoff), so the next claim picked job 2, which had been waiting longer. After 3
attempts the CASE would move a job to `failed` for a human to inspect. In production, claim in
a short transaction, process outside it, and add a reaper for jobs stuck in `running`.
:::

:::exercise Safe concurrent edits for a REST API
The product API has `PUT /products/:id` that receives the full product plus the version the
client last saw. Add a version column to a copy of the shop's products, then write the UPDATE
the API runs so that a stale write is rejected. Simulate a client saving with the current
version, then another client saving with the old one, and show how the API can tell the
difference.

**Solution**

```sql
ALTER TABLE products ADD COLUMN version int NOT NULL DEFAULT 1;

-- client A read version 1 and saves
UPDATE products SET price = 79.00, version = version + 1
WHERE id = 7 AND version = 1
RETURNING id, price, version;

-- client B also read version 1 and saves later: stale
UPDATE products SET price = 75.00, version = version + 1
WHERE id = 7 AND version = 1
RETURNING id, price, version;

-- the API distinguishes "stale" from "not found"
SELECT CASE WHEN EXISTS (SELECT 1 FROM products WHERE id = 7)
            THEN '409 Conflict' ELSE '404 Not Found' END AS response_for_b;
```

```text
ALTER TABLE

 id | price | version
----+-------+---------
  7 | 79.00 |       2
(1 row)

 id | price | version
----+-------+---------
(0 rows)

 response_for_b
----------------
 409 Conflict
(1 row)
```

Client A's update returns the new row with version 2. Client B's returns nothing, and a quick
existence check tells the API to answer 409 (with the current product so the client can
merge) rather than 404. Adding `NOT NULL DEFAULT 1` to an existing table is a fast
metadata-only change in PostgreSQL 11+, so this is safe to add to a large table too.
:::

:::remember
- Every statement takes a **table-level lock** automatically; SELECT (ACCESS SHARE) conflicts only with ACCESS EXCLUSIVE (most ALTER TABLE, DROP, TRUNCATE, VACUUM FULL).
- Locks are held to the end of the transaction, and requests **queue**: a waiting ACCESS EXCLUSIVE blocks every later query. Always `SET lock_timeout` before DDL on busy tables.
- Four **row lock** modes; FK checks take **FOR KEY SHARE**, ordinary UPDATEs **FOR NO KEY UPDATE**, so they do not block each other. Row locks live in the tuple's **xmax**.
- **NOWAIT** fails fast; **SKIP LOCKED** skips locked rows and makes a table a correct concurrent **job queue**.
- **Optimistic locking** (`WHERE version = $n`, check the row count) works across requests; **pessimistic** `FOR UPDATE` suits short, contended critical sections.
- **Advisory locks** give application-defined mutual exclusion; use transaction-level ones behind transaction poolers.
- **Deadlocks** are lock cycles, detected after `deadlock_timeout` and reported as **40P01**; prevent them by locking in a consistent order and keeping transactions short; retry when they happen.
- Diagnose blocking with `pg_stat_activity` (`wait_event_type = 'Lock'`), `pg_blocking_pids()` and `pg_locks`; protect the server with lock, statement and idle-in-transaction timeouts.
:::
