# MVCC and Isolation Levels

:::goals
- Explain multi-version concurrency control: row versions, xmin/xmax, transaction IDs and the commit log
- Read a snapshot (`xmin:xmax:xip_list`) and apply the visibility rules to decide which row version a transaction sees
- Explain why readers never block writers and writers never block readers in PostgreSQL
- Describe the anomalies: dirty read, non-repeatable read, phantom, lost update, write skew and serialization anomalies
- Compare Read Committed, Repeatable Read and Serializable (SSI) in PostgreSQL, using two-session timelines
- Handle serialization failures (SQLSTATE 40001) with a retry loop
- Recognise the costs of MVCC: dead tuples and long-running transactions
:::

Volume 2 introduced transactions: BEGIN, COMMIT, ROLLBACK, and the promise of ACID. It left
one big question open: when hundreds of transactions run **at the same time**, what does each
one see? The "I" in ACID, **isolation**, is the answer, and PostgreSQL implements it with a
technique called **MVCC**. This chapter shows how it works inside, then what each isolation
level guarantees, and how to write application code that survives concurrency.

:::note Two sessions on paper
Concurrency needs at least two sessions running at once. The browser database has only one,
so multi-session examples are shown as side-by-side timelines (read top to bottom; each row
is a moment in time). Everything that one session can show by itself (row versions, xmin,
snapshots, predicate locks) is runnable.
:::

## The problem MVCC solves

:::eli10 The class photo
A teacher wants to count the pupils in the classroom, but children keep walking in and out.
If she counts while they move, she may count someone twice or miss someone. Solution: take a
**photo** and count the people in the photo. Children can keep moving; the count is
consistent with one moment. PostgreSQL gives every query (or every transaction) its own
"photo" of the data, called a **snapshot**.
:::

The simplest way to keep concurrent transactions apart is locking: a reader locks the row so
nobody changes it, and a writer locks it so nobody reads it. That works, but readers and
writers constantly wait for each other. A long report would block every update.

**MVCC** (multi-version concurrency control) takes another approach: **never overwrite a row
in place**. An UPDATE creates a **new version** of the row and leaves the old one where it
is. Each transaction then sees the versions that were committed when its snapshot was taken.
Consequences:

- **Readers never block writers, and writers never block readers.** A SELECT simply looks at
  the older version while an UPDATE writes a newer one.
- **Writers do block writers** on the *same row*: two transactions cannot both update one row
  at the same time (Chapter 7).
- Old versions pile up and must be cleaned later: that is VACUUM's job (Chapter 8).

## Row versions: xmin and xmax

Chapter 1 showed that every tuple header carries `xmin` (the transaction that created this
version) and `xmax` (the transaction that deleted or replaced it, or 0). Every transaction
that writes gets a **transaction ID** (XID), a 32-bit counter (exposed as a 64-bit `xid8` by
newer functions so it never wraps in your code).

```sql
-- db: empty
CREATE TABLE accounts (id int PRIMARY KEY, owner text, balance numeric);
INSERT INTO accounts VALUES (1, 'Ana', 100), (2, 'Ben', 50);

BEGIN;
SELECT pg_current_xact_id_if_assigned() AS xid_before_write;
UPDATE accounts SET balance = balance - 30 WHERE id = 1;
SELECT pg_current_xact_id_if_assigned() AS xid_after_write;
SELECT ctid, xmin, xmax, owner, balance FROM accounts ORDER BY id;
ROLLBACK;

SELECT ctid, xmin, xmax, owner, balance FROM accounts ORDER BY id;
SELECT pg_xact_status('664'::xid8) AS what_happened_to_664;
```

```text
CREATE TABLE

INSERT 0 2

BEGIN

 xid_before_write
------------------

(1 row)

UPDATE 1

 xid_after_write
-----------------
 664
(1 row)

 ctid  | xmin | xmax | owner | balance
-------+------+------+-------+---------
 (0,3) | 664  | 0    | Ana   |      70
 (0,2) | 663  | 0    | Ben   |      50
(2 rows)

ROLLBACK

 ctid  | xmin | xmax | owner | balance
-------+------+------+-------+---------
 (0,1) | 663  | 664  | Ana   |     100
 (0,2) | 663  | 0    | Ben   |      50
(2 rows)

 what_happened_to_664
----------------------
 aborted
(1 row)
```

Step by step:

1. Both rows were inserted by transaction 663, so their `xmin` is 663.
2. Inside the new transaction, **no XID is assigned until the first write**. Read-only
   transactions never consume an XID (this is called lazy XID assignment and it saves a lot of
   work).
3. The UPDATE got XID 664, wrote a **new version** of Ana's row at ctid `(0,3)` with
   `xmin = 664`, and stamped `xmax = 664` on the old version at `(0,1)`. Inside the
   transaction we see only the new version.
4. After ROLLBACK we see the **old** version again, still at `(0,1)`, and it still has
   `xmax = 664`. Nothing was "undone" on the page. PostgreSQL simply recorded in the **commit
   log** that 664 aborted, so its `xmax` is ignored and its new version is invisible.

That last point is why ROLLBACK in PostgreSQL is instant, even for a transaction that changed
millions of rows: no undo work is done. The cost is paid later by VACUUM, which removes the
dead version at `(0,3)`.

:::concept The commit log (pg_xact) and hint bits
The status of every transaction (in progress, committed, aborted, sub-committed) is stored as
2 bits per XID in the **commit log**, the files in `pg_xact/` (formerly `pg_clog`), cached in
shared memory. To decide visibility, a backend checks a tuple's xmin and xmax against it. To
avoid looking it up again and again, the first backend that learns "663 committed" sets a
**hint bit** in the tuple's `t_infomask` (`HEAP_XMIN_COMMITTED`). That is why the first read
after a big load dirties pages (Chapter 1).
:::

## Snapshots

A **snapshot** records which transactions' work a query may see. You can look at one:

```sql
-- db: empty
CREATE TABLE t (id int);
BEGIN;
SELECT pg_current_snapshot() AS snapshot;
INSERT INTO t VALUES (1);
SELECT pg_current_xact_id() AS my_xid;
SELECT pg_snapshot_xmin(pg_current_snapshot()) AS snap_xmin,
       pg_snapshot_xmax(pg_current_snapshot()) AS snap_xmax;
COMMIT;
```

```text
CREATE TABLE

BEGIN

 snapshot
----------
 663:663:
(1 row)

INSERT 0 1

 my_xid
--------
 663
(1 row)

 snap_xmin | snap_xmax
-----------+-----------
 663       | 663
(1 row)

COMMIT
```

A snapshot is written `xmin:xmax:xip_list`:

- **xmin**: every transaction with an XID *below* this had finished (committed or aborted)
  when the snapshot was taken.
- **xmax**: every XID *at or above* this had not started yet: invisible.
- **xip_list**: XIDs in between that were still **in progress**: also invisible.

With only one session there are no other running transactions, so the list is empty. On a
busy server you might see `1000:1010:1003,1007`: transactions 1003 and 1007 were running, so
their changes are invisible to this snapshot even if they commit a microsecond later.

### The visibility rules (simplified)

A tuple version is visible to a snapshot if:

1. its **xmin** is committed **and** visible to the snapshot (below xmax, not in xip_list), or
   is the current transaction itself (and was created by an earlier command), **and**
2. its **xmax** is 0, **or** aborted, **or** not visible to the snapshot (still running, or
   started after the snapshot), **or** only a row lock (not a delete).

```mermaid
flowchart TD
  A["Tuple version"] --> B{"xmin committed and visible to my snapshot?"}
  B -->|"no"| X["Invisible"]
  B -->|"yes"| C{"xmax set by a real delete or update?"}
  C -->|"no"| V["Visible"]
  C -->|"yes"| D{"That xmax committed and visible to my snapshot?"}
  D -->|"yes"| X
  D -->|"no"| V
```

Two transactions can therefore look at the same table at the same moment and see different
versions of the same row. Both are "correct" for their own snapshot.

:::concept Command IDs: a statement does not see its own effects
Inside one transaction, each statement gets a **command ID** (stored as cmin/cmax in the tuple
header). A statement sees rows created by *earlier* commands of its own transaction, but not
rows it is creating right now. That is why `INSERT INTO t SELECT * FROM t` doubles the table
exactly once instead of looping forever, and why `UPDATE t SET n = n + 1` updates each row
once (the famous "Halloween problem" cannot happen).
:::

```sql
-- db: empty
CREATE TABLE t (n int);
INSERT INTO t VALUES (1), (2), (3);
INSERT INTO t SELECT n + 10 FROM t;
SELECT n FROM t ORDER BY n;
```

```text
CREATE TABLE

INSERT 0 3

INSERT 0 3

 n
----
  1
  2
  3
 11
 12
 13
(6 rows)
```

## Isolation levels and anomalies

:::eli10 How private is your desk?
Imagine everyone in an office editing the same set of papers. Isolation levels are rules for
how much you notice the others. At the lowest level you see their changes as soon as they
press "save". At the highest level it is as if you worked completely alone, one person after
another, and the office manager sends you back to redo your work if your work and someone
else's could not have happened one after the other.
:::

The SQL standard defines isolation levels by which **anomalies** (read phenomena) they allow.
First the anomalies:

| Anomaly | What happens |
|---|---|
| **Dirty read** | You read data another transaction has written but not committed (and may roll back) |
| **Non-repeatable read** | You read a row twice and get different values, because someone committed an update in between |
| **Phantom read** | You run the same query twice and get a different *set* of rows, because someone inserted or deleted matching rows |
| **Lost update** | Two transactions read a value, both compute a new one and write it; one write silently overwrites the other |
| **Write skew** | Two transactions read overlapping data, each makes a decision and writes *different* rows; together they break a rule neither broke alone |
| **Serialization anomaly** | Any result that could not happen if the transactions ran one at a time in some order (write skew is one kind) |

What PostgreSQL's levels prevent:

| Level | Dirty read | Non-repeatable read | Phantom | Lost update | Write skew |
|---|---|---|---|---|---|
| Read Uncommitted (= Read Committed in PostgreSQL) | prevented | possible | possible | possible | possible |
| **Read Committed** (default) | prevented | possible | possible | possible | possible |
| **Repeatable Read** | prevented | prevented | prevented | prevented (error) | possible |
| **Serializable** | prevented | prevented | prevented | prevented (error) | prevented (error) |

Two PostgreSQL specifics: **dirty reads never happen**, even if you ask for Read Uncommitted
(it behaves as Read Committed); and **Repeatable Read also prevents phantoms**, which the
standard does not require, because it is implemented as **snapshot isolation**.

Set the level per transaction:

```sql
BEGIN ISOLATION LEVEL REPEATABLE READ;
SHOW transaction_isolation;
SELECT count(*) FROM orders;
COMMIT;

SHOW default_transaction_isolation;
```

```text
BEGIN

 transaction_isolation
-----------------------
 repeatable read
(1 row)

 count
-------
    28
(1 row)

COMMIT

 default_transaction_isolation
-------------------------------
 read committed
(1 row)
```

The level must be chosen before the transaction's first query, because that is when the
snapshot is taken:

```sql
-- expect: error
BEGIN;
SELECT count(*) FROM orders;
SET TRANSACTION ISOLATION LEVEL SERIALIZABLE;
ROLLBACK;
```

```text
BEGIN

 count
-------
    28
(1 row)

ERROR:  SET TRANSACTION ISOLATION LEVEL must be called before any query

ROLLBACK
```

## Read Committed

:::eli10 A fresh photo for every question
In Read Committed, every time you ask a question (run a statement), you get a brand-new photo.
Two questions in a row can give different answers if somebody changed something between them.
:::

**Read Committed** takes a **new snapshot for every statement**. Each statement sees
everything committed before *it* started. This is the default and is fine for most
short transactions. Its anomalies in action, a **non-repeatable read**:

```text
 Session A (Read Committed)                 | Session B
--------------------------------------------+--------------------------------------------
 BEGIN;                                     |
 SELECT balance FROM accounts WHERE id = 1; |
   -- 100                                   |
                                            | UPDATE accounts SET balance = 70
                                            |   WHERE id = 1;   -- autocommit
 SELECT balance FROM accounts WHERE id = 1; |
   -- 70  (changed inside A's transaction!) |
 COMMIT;                                    |
```

And the classic **lost update**, when the application reads, computes and writes back:

```text
 Session A (Read Committed)                 | Session B (Read Committed)
--------------------------------------------+--------------------------------------------
 BEGIN;                                     | BEGIN;
 SELECT stock FROM products WHERE id = 7;   |
   -- 10                                    | SELECT stock FROM products WHERE id = 7;
                                            |   -- 10
 -- app computes 10 - 1 = 9                 | -- app computes 10 - 2 = 8
 UPDATE products SET stock = 9              |
   WHERE id = 7;                            |
                                            | UPDATE products SET stock = 8
                                            |   WHERE id = 7;   -- waits for A's row lock
 COMMIT;                                    |
                                            |   -- continues: sets stock = 8
                                            | COMMIT;
 -- Final stock: 8. Three items were sold, but stock only dropped by two.
```

The fix at Read Committed is to let the database do the arithmetic in one statement, so the
read and the write happen together under the row lock:

```sql
UPDATE products SET stock = stock - 1 WHERE id = 7 AND stock >= 1 RETURNING stock;
```

```text
 stock
-------
    59
(1 row)
```

Other fixes: lock the row while reading (`SELECT … FOR UPDATE`, Chapter 7), optimistic
locking with a version column (Chapter 7), or a higher isolation level.

:::concept How UPDATE behaves when the row changed under it
In Read Committed, when an UPDATE (or DELETE, or SELECT FOR UPDATE) finds that the row it wants
was updated by a transaction that committed **after** the statement's snapshot, it does not
fail. It waits for that transaction if needed, then **re-reads the newest version of that row
and re-checks the WHERE clause** on it (internally called EvalPlanQual). If it still matches,
the update applies to the newest version; otherwise the row is skipped. This is what makes
`SET stock = stock - 1` safe. It can also produce surprises: rows that *started* matching
because of the other transaction's change are not found, because the scan itself used the old
snapshot. Example: `UPDATE accounts SET flagged = true WHERE balance < 0` can miss a row that
another transaction just made negative.
:::

## Repeatable Read

:::eli10 One photo for the whole visit
In Repeatable Read you get **one** photo when you ask your first question, and every later
question is answered from that same photo. Your view never changes during the transaction.
If you try to change something that someone else changed after your photo was taken, you are
told "sorry, start again".
:::

**Repeatable Read** takes **one snapshot at the first statement** and uses it for the whole
transaction. The same query returns the same rows every time: no non-repeatable reads, no
phantoms. This is perfect for reports that run several queries and need them to agree
(for example a total and a breakdown that must add up), and it is what `pg_dump` uses for a
consistent backup.

```text
 Session A (Repeatable Read)                | Session B
--------------------------------------------+--------------------------------------------
 BEGIN ISOLATION LEVEL REPEATABLE READ;     |
 SELECT sum(balance) FROM accounts;         |
   -- 150                                   |
                                            | INSERT INTO accounts VALUES (3,'Cy',500);
                                            | UPDATE accounts SET balance = 0
                                            |   WHERE id = 2;   -- both autocommit
 SELECT sum(balance) FROM accounts;         |
   -- 150  (same snapshot: no phantom,      |
   --       no non-repeatable read)         |
 COMMIT;                                    |
 SELECT sum(balance) FROM accounts;         |
   -- 600  (new transaction, new snapshot)  |
```

What about writes? If a Repeatable Read transaction tries to update or delete a row that a
**concurrent** transaction changed and committed after the snapshot, PostgreSQL cannot apply
the change to a version it is not allowed to see, so it raises a **serialization failure**
instead of losing an update:

```text
 Session A (Repeatable Read)                | Session B (Repeatable Read)
--------------------------------------------+--------------------------------------------
 BEGIN ISOLATION LEVEL REPEATABLE READ;     | BEGIN ISOLATION LEVEL REPEATABLE READ;
 SELECT stock FROM products WHERE id = 7;   | SELECT stock FROM products WHERE id = 7;
   -- 10                                    |   -- 10
 UPDATE products SET stock = 9              |
   WHERE id = 7;                            |
                                            | UPDATE products SET stock = 8
                                            |   WHERE id = 7;   -- waits for A
 COMMIT;                                    |
                                            | ERROR:  could not serialize access due
                                            |         to concurrent update
                                            | ROLLBACK;   -- the app must retry
```

The lost update is prevented, at the price of an error the application must handle by
**retrying the whole transaction**. When B retries, it starts a new snapshot, reads 9, and
writes 7: correct.

### Write skew: what Repeatable Read still allows

Snapshot isolation only detects conflicts when two transactions write the **same row**. When
they read overlapping data but write **different rows**, both can commit and together break a
rule. The textbook example: a hospital requires at least one doctor on call. Ana and Ben are
both on call and both feel ill:

```text
 Session A (Repeatable Read)                | Session B (Repeatable Read)
--------------------------------------------+--------------------------------------------
 BEGIN ISOLATION LEVEL REPEATABLE READ;     | BEGIN ISOLATION LEVEL REPEATABLE READ;
 SELECT count(*) FROM doctors               |
   WHERE on_call;   -- 2, fine to leave     | SELECT count(*) FROM doctors
                                            |   WHERE on_call;   -- 2, fine to leave
 UPDATE doctors SET on_call = false         |
   WHERE name = 'Ana';                      |
                                            | UPDATE doctors SET on_call = false
                                            |   WHERE name = 'Ben';  -- different row
 COMMIT;                                    |
                                            | COMMIT;   -- succeeds
 -- Nobody is on call. Each transaction was fine alone; together they broke the rule.
```

No row was written twice, so no conflict was detected. Other real cases of write skew:
double-booking a meeting room by checking for overlaps and then inserting, two withdrawals
from linked accounts that share a minimum balance, two users claiming the last username
variant. The fixes: Serializable isolation, explicit locks (`SELECT … FOR UPDATE` on the
rows that represent the rule, Chapter 7), or a constraint that makes the database enforce
the rule (a UNIQUE or exclusion constraint, Chapter 2).

## Serializable (SSI)

:::eli10 The referee who checks the story
At Serializable, a referee watches who read what and who wrote what. If the referee sees that
the results could not be explained by people taking turns one after the other, the referee
cancels one person's work and says "please do that again". Everyone's work then looks as if
they really did take turns.
:::

**Serializable** guarantees that the result of committed transactions is the same as if they
had run **one at a time in some order**. PostgreSQL (since 9.1) implements it with
**Serializable Snapshot Isolation (SSI)**: transactions run on snapshots exactly like
Repeatable Read, plus PostgreSQL tracks what each transaction **read** using
**predicate locks** (mode `SIReadLock`). Predicate locks never block anyone. They are only
used to detect dangerous patterns. You can see them in one session:

```sql
-- db: empty
CREATE TABLE accounts AS
SELECT g AS id, 100 AS balance FROM generate_series(1, 10000) AS g;
ALTER TABLE accounts ADD PRIMARY KEY (id);
ANALYZE accounts;

BEGIN ISOLATION LEVEL SERIALIZABLE;
SELECT balance FROM accounts WHERE id = 42;
SELECT locktype, relation::regclass AS rel, page, tuple, mode
FROM pg_locks WHERE mode = 'SIReadLock' ORDER BY locktype;

SELECT count(*) FROM accounts WHERE balance > 50;   -- a sequential scan
SELECT locktype, relation::regclass AS rel, page, tuple, mode
FROM pg_locks WHERE mode = 'SIReadLock' ORDER BY locktype;
COMMIT;
```

```text
SELECT 10000

ALTER TABLE

ANALYZE

BEGIN

 balance
---------
     100
(1 row)

 locktype |      rel      | page | tuple |    mode
----------+---------------+------+-------+------------
 page     | accounts_pkey |    1 |       | SIReadLock
 tuple    | accounts      |    0 |    42 | SIReadLock
(2 rows)

 count
-------
 10000
(1 row)

 locktype |      rel      | page | tuple |    mode
----------+---------------+------+-------+------------
 page     | accounts_pkey |    1 |       | SIReadLock
 relation | accounts      |      |       | SIReadLock
(2 rows)

COMMIT
```

The first query read one tuple through the primary key index, so the transaction holds an
SIRead lock on that tuple **and on the index page** it searched. The index-page lock is how
SSI notices **phantoms**: if another transaction inserts a row with an id on that index page,
it "writes into" what we read. The second query scanned the whole table, so PostgreSQL took
one lock on the **whole relation** (which covers the tuple lock, so the finer locks were
dropped): from now on *any* write to `accounts` by a concurrent serializable transaction
creates a dependency. Good indexes therefore mean fewer false alarms.

How detection works: when transaction T1 reads something that a concurrent T2 later writes
(or the other way round), PostgreSQL records a **read-write dependency** (rw-antidependency)
T1 → T2. Every serialization anomaly contains a "dangerous structure": two consecutive rw
dependencies T1 → T2 → T3 among concurrent transactions (T1 and T3 can be the same
transaction, as in write skew). When PostgreSQL sees one, it aborts one transaction with
SQLSTATE **40001**. The doctors example at Serializable:

```text
 Session A (Serializable)                   | Session B (Serializable)
--------------------------------------------+--------------------------------------------
 BEGIN ISOLATION LEVEL SERIALIZABLE;        | BEGIN ISOLATION LEVEL SERIALIZABLE;
 SELECT count(*) FROM doctors               |
   WHERE on_call;   -- 2                    | SELECT count(*) FROM doctors
                                            |   WHERE on_call;   -- 2
 UPDATE doctors SET on_call = false         |
   WHERE name = 'Ana';                      |
                                            | UPDATE doctors SET on_call = false
                                            |   WHERE name = 'Ben';
 COMMIT;   -- succeeds                      |
                                            | COMMIT;
                                            | ERROR:  could not serialize access due to
                                            |   read/write dependencies among transactions
                                            | DETAIL: Reason code: Canceled on
                                            |   identification as a pivot, during commit
                                            |   attempt.
                                            | HINT:  The transaction might succeed if
                                            |   retried.
```

When B retries, it sees Ana is already off call, counts 1, and the application refuses to let
Ben leave. The rule holds without any explicit lock.

:::concept SSI in practice
- **False positives.** SSI tracks reads at tuple, page and relation granularity; when memory
  runs short (`max_pred_locks_per_transaction`), fine locks are promoted to coarser ones, which
  can abort transactions that did not really conflict. A sequential scan takes a relation-level
  predicate lock, so good indexes reduce false positives.
- **Cost.** Throughput is usually somewhat lower than Repeatable Read, plus the cost of retries.
  Keep serializable transactions short.
- **All or nothing.** The guarantee only covers transactions that run at Serializable. A Read
  Committed transaction writing the same tables is not protected against.
- **Read-only optimisation.** `BEGIN ISOLATION LEVEL SERIALIZABLE READ ONLY DEFERRABLE` waits
  for a "safe" snapshot and then can never fail with a serialization error: ideal for long
  reports and backups that need a serializable view.
- **Replicas.** Serializable is not available on hot standby replicas; the strongest level
  there is Repeatable Read.
:::

## Retrying serialization failures

At Repeatable Read and Serializable, **serialization failures are normal**, not bugs. Your code
must catch them and retry the **whole transaction** (all its reads and decisions, not just the
last statement). The error codes to retry:

| SQLSTATE | Name | Retry? |
|---|---|---|
| `40001` | serialization_failure | Yes, the whole transaction |
| `40P01` | deadlock_detected | Yes (Chapter 7) |
| `23505` | unique_violation | No: a real conflict, report it (unless your logic expects it) |

A retry helper with node-postgres:

```js
import pg from "pg";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const RETRYABLE = new Set(["40001", "40P01"]);

export async function withSerializableTx(work, { maxAttempts = 5 } = {}) {
  for (let attempt = 1; ; attempt++) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
      const result = await work(client);   // all reads AND writes happen in here
      await client.query("COMMIT");
      return result;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      if (!RETRYABLE.has(err.code) || attempt >= maxAttempts) throw err;
      // exponential backoff with jitter so retries do not collide again
      const delay = Math.random() * 20 * 2 ** attempt;
      await new Promise((resolve) => setTimeout(resolve, delay));
    } finally {
      client.release();
    }
  }
}

// usage: the callback must be safe to run more than once
await withSerializableTx(async (db) => {
  const { rows } = await db.query("SELECT count(*)::int AS n FROM doctors WHERE on_call");
  if (rows[0].n < 2) throw new Error("At least one doctor must stay on call");
  await db.query("UPDATE doctors SET on_call = false WHERE name = $1", ["Ben"]);
});
```

:::warning Side effects inside a retried transaction
Because the callback may run several times, do not send emails, call payment APIs or publish
messages inside it. Do them after COMMIT succeeds, or write them to an outbox table inside the
transaction and send them from a background worker (Volume 4, transactional outbox).
:::

## Choosing an isolation level

| Use case | Level | Why |
|---|---|---|
| Typical web requests: single-statement writes, atomic `UPDATE … SET x = x - 1` | Read Committed | Simple, no retries; make each write a single statement |
| Read-modify-write on one row | Read Committed + `SELECT … FOR UPDATE` or optimistic version check | Explicit and cheap (Chapter 7) |
| A report with several queries that must agree | Repeatable Read (read only) | One consistent snapshot, never fails for read-only work |
| Business rules spanning several rows (on-call, budgets, bookings without a constraint) | Serializable + retry loop | Correct without reasoning about every interleaving |
| Rules a constraint can express | Any level + UNIQUE / CHECK / EXCLUDE / FK | The database enforces it at every level |

:::tip Prefer constraints, then Serializable, then hand-made locks
A constraint is the most reliable guard because it works at every isolation level and for
every client. When a rule cannot be a constraint, Serializable plus a retry loop is easier to
get right than reasoning about which rows to lock. Explicit locking (Chapter 7) is the tool
when you need predictable behaviour under heavy contention.
:::

## The cost of MVCC

MVCC is not free. Three costs every expert watches:

1. **Dead tuples.** Every UPDATE and DELETE leaves an old version behind. Until VACUUM removes
   them, they take space and slow scans (**bloat**, Chapter 8).
2. **The xmin horizon.** VACUUM may only remove a dead version if **no running transaction
   could still see it**. One transaction left open for hours (a forgotten `BEGIN` in a psql
   window, an app that leaks a connection "idle in transaction", a long analytics query on the
   primary) holds back cleanup for the **whole database**. Find them:

```pgsql
SELECT pid, state, backend_xmin, now() - xact_start AS xact_age, left(query, 60) AS query
FROM pg_stat_activity
WHERE backend_xmin IS NOT NULL
ORDER BY xact_start
LIMIT 5;
```

   Protect yourself with `idle_in_transaction_session_timeout` (for example `'5min'`) and
   `transaction_timeout` (PostgreSQL 17+), and keep transactions short.
3. **XID consumption.** Transaction IDs are 32-bit and wrap around after about 4 billion.
   VACUUM must **freeze** old rows long before that. This is Chapter 8's topic; for now
   remember that read-only transactions do not consume XIDs, but every write transaction does.

:::concept Multixacts
`xmax` has room for one transaction ID. When several transactions hold a *shared* lock on the
same row at once (for example many foreign key checks taking `FOR KEY SHARE`), PostgreSQL
stores a **multixact** ID in xmax instead, which points to a list of members kept in
`pg_multixact/`. Multixacts have their own counter and their own wraparound to manage. You
will meet them in Chapter 7's lock modes and Chapter 8's freezing.
:::

## Practice

:::question Q1. A transaction updates 5 million rows and then runs ROLLBACK. Why is the rollback instant, and what work is left?
**Answer:** PostgreSQL does not undo anything on the data pages. It marks the transaction as
aborted in the commit log, which makes every new version it created invisible and every xmax
it set meaningless. The 5 million dead new versions remain on disk until VACUUM removes them,
so the cost is paid later as cleanup work (and temporary bloat).
:::

:::question Q2. A snapshot is `1000:1010:1003,1007`. Which of these transactions' committed changes are visible: 998, 1003, 1005, 1012?
**Answer:** 998: visible (below xmin, finished; visible if it committed). 1003: invisible (in
progress when the snapshot was taken, even if it commits later). 1005: visible if committed
(between xmin and xmax and not in the in-progress list). 1012: invisible (at or above xmax:
started after the snapshot).
:::

:::question Q3. Why does PostgreSQL's Read Uncommitted level never show dirty reads?
**Answer:** PostgreSQL treats Read Uncommitted exactly like Read Committed. With MVCC there is
no benefit to reading uncommitted versions: readers do not block on writers anyway, so the
weaker level would only add risk. The SQL standard allows an implementation to give stronger
guarantees than requested.
:::

:::question Q4. In Read Committed, two sessions each run `UPDATE counters SET n = n + 1 WHERE id = 1` at the same time, starting from n = 5. What is the final value, and why?
**Answer:** 7. The second UPDATE waits for the first one's row lock. When the first commits,
the second re-reads the newest version of the row (n = 6), re-checks the WHERE clause, and
applies `n + 1` to it. The increment happens on the latest value, so no update is lost. A lost
update only happens when the application reads the value in one statement and writes a
computed constant in another.
:::

:::question Q5. Your nightly report runs four SELECTs that must be consistent with each other. Which isolation level do you use and can it fail?
**Answer:** `REPEATABLE READ` (ideally `READ ONLY`): all four queries share one snapshot, so
totals and breakdowns agree. A read-only Repeatable Read transaction never gets a
serialization failure. If you need a truly serializable view, use `SERIALIZABLE READ ONLY
DEFERRABLE`, which may wait at the start but then cannot fail.
:::

:::question Q6. What is write skew, and why doesn't Repeatable Read prevent it?
**Answer:** Two transactions read overlapping data, each makes a decision based on what it
read, and each writes a *different* row; the combination violates a rule that each
transaction respected alone. Repeatable Read (snapshot isolation) only detects conflicts when
two transactions write the *same* row, so this pattern slips through. Serializable detects
the read-write dependencies and aborts one transaction.
:::

:::question Q7. What does this return in one session, and why? `BEGIN; SELECT pg_current_xact_id_if_assigned(); SELECT count(*) FROM orders; SELECT pg_current_xact_id_if_assigned(); COMMIT;`
**Answer:** NULL both times. A transaction gets an XID only when it first writes (inserts,
updates, deletes, takes a row lock or creates something). Read-only transactions never
consume an XID, which reduces commit-log traffic and the pressure toward XID wraparound.
:::

:::question Q8. A developer wraps a payment API call inside the serializable retry callback. What can go wrong?
**Answer:** If the transaction hits a serialization failure after the API call, the callback
runs again and the customer is charged twice. Side effects outside the database must happen
after a successful COMMIT, or be recorded in an outbox table inside the transaction and
processed afterwards (with an idempotency key).
:::

:::exercise See an aborted change on the page
A teammate thinks ROLLBACK "restores the old row". Show with system columns and pageinspect
that after a rolled-back UPDATE both versions still exist on the page, what their xmin and
xmax are, and how PostgreSQL knows which one to show.

**Solution**

```sql
-- db: empty
CREATE EXTENSION pageinspect;
CREATE TABLE prices (id int, amount numeric);
INSERT INTO prices VALUES (1, 10);

BEGIN;
UPDATE prices SET amount = 99 WHERE id = 1;
SELECT pg_current_xact_id() AS updater;
ROLLBACK;

SELECT ctid, xmin, xmax, amount FROM prices;
SELECT lp, t_xmin, t_xmax, t_ctid,
       pg_xact_status(t_xmin::text::xid8) AS xmin_status,
       pg_xact_status(nullif(t_xmax::text, '0')::xid8) AS xmax_status
FROM heap_page_items(get_raw_page('prices', 0));
```

```text
CREATE EXTENSION

CREATE TABLE

INSERT 0 1

BEGIN

UPDATE 1

 updater
---------
 665
(1 row)

ROLLBACK

 ctid  | xmin | xmax | amount
-------+------+------+--------
 (0,1) | 664  | 665  |     10
(1 row)

 lp | t_xmin | t_xmax | t_ctid | xmin_status | xmax_status
----+--------+--------+--------+-------------+-------------
  1 | 664    | 665    | (0,2)  | committed   | aborted
  2 | 665    | 0      | (0,2)  | aborted     |
(2 rows)
```

Both versions are on the page. Version 1 has `xmax` = the updater and its `t_ctid` points to
version 2, exactly as after a committed update. The only difference is the commit log entry
for the updater: **aborted**. So version 2 (created by an aborted transaction) is invisible,
and version 1's xmax is ignored, making it visible. (`xid` values are cast through text to
`xid8` because `pg_xact_status` takes the 64-bit form.)
:::

:::exercise Prevent the on-call write skew with a constraint-free design
The hospital cannot express "at least one doctor on call" as a simple constraint. Model the
`doctors` table, and write the transaction that takes a doctor off call so that it is correct
at **Read Committed** without using Serializable, by locking the rows that represent the rule.
Show it runs in one session.

**Solution**

```sql
-- db: empty
CREATE TABLE doctors (name text PRIMARY KEY, on_call boolean NOT NULL);
INSERT INTO doctors VALUES ('Ana', true), ('Ben', true), ('Cara', false);

BEGIN;
-- lock every on-call doctor row: a concurrent transaction doing the same waits here
SELECT name FROM doctors WHERE on_call ORDER BY name FOR UPDATE;
UPDATE doctors SET on_call = false
WHERE name = 'Ana'
  AND (SELECT count(*) FROM doctors WHERE on_call) >= 2;
COMMIT;

SELECT name, on_call FROM doctors ORDER BY name;
```

```text
CREATE TABLE

INSERT 0 3

BEGIN

 name
------
 Ana
 Ben
(2 rows)

UPDATE 1

COMMIT

 name | on_call
------+---------
 Ana  | f
 Ben  | t
 Cara | f
(3 rows)
```

`FOR UPDATE` on all on-call rows serialises the two transactions: Ben's transaction blocks on
the same locks until Ana's commits, then (at Read Committed) re-runs its count on fresh data,
sees only one doctor on call, and its UPDATE matches no row. The `ORDER BY name` makes every
transaction lock rows in the same order, which avoids deadlocks (Chapter 7). The alternative
is Serializable with a retry loop and no explicit locks.
:::

:::exercise A consistent snapshot for a report
Finance needs the number of orders per status **and** the total number of orders, and the two
numbers must agree even if orders are inserted while the report runs. Write the report as one
transaction at the right isolation level, and show that the total of the breakdown equals the
count.

**Solution**

```sql
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT status, count(*) AS orders FROM orders GROUP BY status ORDER BY status;
SELECT count(*) AS total_orders FROM orders;
COMMIT;
```

```text
BEGIN

  status   | orders
-----------+--------
 cancelled |      2
 delivered |     17
 paid      |      3
 pending   |      3
 shipped   |      3
(5 rows)

 total_orders
--------------
           28
(1 row)

COMMIT
```

The breakdown (2 + 17 + 3 + 3 + 3) adds up to 28, the total. At Repeatable
Read both queries use the snapshot taken by the first one, so a new order committed between
them would be invisible to both. At Read Committed the second query could see an order the
first did not, and the numbers would disagree. `READ ONLY` documents intent and lets
PostgreSQL reject accidental writes.
:::

:::remember
- PostgreSQL uses **MVCC**: an UPDATE writes a new row version; `xmin` and `xmax` record which transactions created and ended each version.
- A **snapshot** (`xmin:xmax:xip_list`) decides which versions a query sees; the **commit log** says whether each transaction committed or aborted.
- **Readers never block writers and writers never block readers**; writers block writers on the same row.
- ROLLBACK is instant because nothing is undone on disk; dead versions are cleaned later by VACUUM.
- **Read Committed** (default): new snapshot per statement; atomic `UPDATE … SET x = x - 1` is safe, read-then-write in the app is not.
- **Repeatable Read**: one snapshot per transaction (snapshot isolation); no phantoms in PostgreSQL; concurrent writes to the same row raise **40001**; write skew is still possible.
- **Serializable (SSI)**: predicate locks track reads; dangerous rw-dependency patterns abort a transaction with **40001**. Always **retry the whole transaction**.
- Keep transactions short: long-running or idle-in-transaction sessions hold back the **xmin horizon** and VACUUM for everyone.
:::
