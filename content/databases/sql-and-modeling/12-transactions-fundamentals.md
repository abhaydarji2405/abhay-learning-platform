# Transactions Fundamentals

:::goals
- Explain atomicity, consistency, isolation and durability (ACID) with a bank transfer
- Group statements with `BEGIN`, `COMMIT` and `ROLLBACK`, and understand autocommit
- Recover from errors inside a transaction and use `SAVEPOINT` / `ROLLBACK TO`
- Use PostgreSQL's transactional DDL to make schema changes all-or-nothing
- Defer constraint checks to commit time with deferrable constraints
- Recognise dirty reads, non-repeatable reads, phantoms and lost updates
- Keep transactions short and run them correctly from application code
:::

Until now, every statement you ran stood alone. Real work rarely does. Moving money takes two
updates. Placing an order inserts an order, several order items and changes stock. If the server
crashes halfway, or two customers click "buy" at the same moment, the data must still make
sense. **Transactions** are how databases guarantee that. They are one of the main reasons to use
a database instead of files.

## What is a transaction?

:::eli10 Swapping cards with a friend
You and a friend swap trading cards. You hand over your card and they hand over theirs. A fair
swap means **both** cards move, or **neither** does. If you let go of yours and your friend runs
off, that's not a swap, that's a loss. A transaction is a promise that a group of steps happens
completely or not at all.
:::

A **transaction** is a group of SQL statements that the database treats as **one unit of work**.
You start it with `BEGIN`, run your statements, and finish with either:

- `COMMIT`: make every change permanent and visible to others, or
- `ROLLBACK`: throw every change away, as if nothing happened.

Let's set up two bank accounts and move 30 from Asha to Ben:

```sql
-- db: empty
CREATE TABLE accounts (
  id      int  PRIMARY KEY,
  owner   text NOT NULL,
  balance numeric(10,2) NOT NULL CHECK (balance >= 0)
);
INSERT INTO accounts VALUES (1, 'Asha', 100.00), (2, 'Ben', 50.00);

BEGIN;
UPDATE accounts SET balance = balance - 30 WHERE id = 1;
UPDATE accounts SET balance = balance + 30 WHERE id = 2;
COMMIT;

SELECT * FROM accounts ORDER BY id;
```

```text
 id | owner | balance
----+-------+---------
  1 | Asha  |   70.00
  2 | Ben   |   80.00
(2 rows)
```

Both updates happened together. Now the same transfer, but we change our mind before committing:

```sql
-- db: empty
CREATE TABLE accounts (id int PRIMARY KEY, owner text, balance numeric(10,2));
INSERT INTO accounts VALUES (1, 'Asha', 100.00), (2, 'Ben', 50.00);

BEGIN;
UPDATE accounts SET balance = balance - 30 WHERE id = 1;
SELECT owner, balance FROM accounts WHERE id = 1;     -- inside: we see our own change
ROLLBACK;

SELECT owner, balance FROM accounts WHERE id = 1;     -- after: it never happened
```

```text
 owner | balance
-------+---------
 Asha  |   70.00
(1 row)

ROLLBACK

 owner | balance
-------+---------
 Asha  |  100.00
(1 row)
```

Inside the transaction, you see your own uncommitted change. After `ROLLBACK`, it is gone.
Other sessions never saw it at all.

## ACID, explained with a bank transfer

:::eli10 Four promises
A good bank makes four promises. Your transfer is never half-done (Atomic). Your balance never
breaks the bank's rules (Consistent). Other customers can't see your transfer while it's half
done (Isolated). Once the bank says "done", it stays done even if the power fails (Durable).
:::

**ACID** is the name for the four guarantees a transactional database gives:

| Letter | Promise | In the transfer | How PostgreSQL does it |
|---|---|---|---|
| **A**tomicity | All or nothing | Never take 30 from Asha without giving it to Ben | Changes of an aborted transaction are simply never marked as committed |
| **C**onsistency | Rules always hold | Balances never go negative; totals stay the same | Constraints, checked on every statement (or at commit) |
| **I**solation | Concurrent transactions don't see each other's half-done work | Nobody sees money "in flight" | MVCC snapshots and locks (Volume 3) |
| **D**urability | Committed means saved | After "transfer complete", a crash cannot undo it | Write-ahead log flushed to disk at commit |

### Atomicity in action

Atomicity also protects you from your own errors. Here the second update breaks the `CHECK`
constraint, so the whole transaction fails:

```sql
-- db: empty
-- expect: error
CREATE TABLE accounts (
  id int PRIMARY KEY, owner text, balance numeric(10,2) CHECK (balance >= 0)
);
INSERT INTO accounts VALUES (1, 'Asha', 100.00), (2, 'Ben', 50.00);

BEGIN;
UPDATE accounts SET balance = balance + 80 WHERE id = 1;   -- Asha gets 80 …
UPDATE accounts SET balance = balance - 80 WHERE id = 2;   -- … from Ben, who has only 50
COMMIT;

SELECT * FROM accounts ORDER BY id;
```

```text
ERROR:  new row for relation "accounts" violates check constraint "accounts_balance_check"
DETAIL:  Failing row contains (2, Ben, -30.00).

ROLLBACK

 id | owner | balance
----+-------+---------
  1 | Asha  |  100.00
  2 | Ben   |   50.00
(2 rows)
```

Look carefully at the `COMMIT` line: PostgreSQL answered **`ROLLBACK`**. Once any statement in a
transaction fails, the transaction can only be rolled back. Asha did not get the 80 either.

:::concept How durability really works
When you `COMMIT`, PostgreSQL does not rewrite the table files immediately. It first appends a
description of every change to the **write-ahead log (WAL)** and waits for the operating system to
confirm the WAL is physically on disk (`fsync`). Only then does `COMMIT` return. If the server
crashes, PostgreSQL replays the WAL on restart and every committed change comes back. The table
files are updated later, in the background, at checkpoints. Volume 3, Chapter 1 shows this in
detail. The setting `synchronous_commit = off` lets commits return before the WAL flush: much
faster, but a crash can lose the last fraction of a second of commits (never corrupting data).
:::

## Autocommit: the invisible transaction

:::eli10 Every sentence is its own letter
If you don't say "I'm writing a long letter", the post office treats every sentence you say as its
own tiny letter and sends it at once.
:::

Every statement in PostgreSQL runs inside a transaction. If you don't type `BEGIN`, the statement
gets its own transaction that commits automatically when it succeeds. This is **autocommit**, the
default in psql, node-postgres, and almost every driver.

That is why a single `UPDATE accounts SET balance = balance * 1.01` is always atomic, even across
a million rows: if it fails on row 700,000, none of the rows change. Atomicity covers **one
statement** automatically; you need `BEGIN … COMMIT` only to group **several** statements.

:::warning Two statements, two transactions
```pgsql
UPDATE accounts SET balance = balance - 30 WHERE id = 1;   -- committed
-- the app crashes here
UPDATE accounts SET balance = balance + 30 WHERE id = 2;   -- never runs
```
Without `BEGIN`, the first update is already committed when the second one starts. Thirty units
of money have vanished. Any time two or more writes must succeed together, wrap them in a
transaction.
:::

## Errors abort the transaction

In PostgreSQL, an error inside a transaction block puts it into the **aborted** state. Every
following statement is refused until you end the block:

```sql
-- db: empty
-- expect: error
CREATE TABLE accounts (id int PRIMARY KEY, owner text, balance numeric(10,2));
INSERT INTO accounts VALUES (1, 'Asha', 100.00);

BEGIN;
UPDATE accounts SET balance = balance - 10 WHERE id = 1;
SELECT 1 / 0;                                    -- oops
UPDATE accounts SET balance = balance + 10 WHERE id = 1;
COMMIT;
SELECT balance FROM accounts;
```

```text
ERROR:  division by zero

ERROR:  current transaction is aborted, commands ignored until end of transaction block

ROLLBACK

 balance
---------
  100.00
(1 row)
```

This strictness is a feature: you can never accidentally commit a transaction in which something
went wrong. Some other databases (MySQL, SQL Server by default) keep going after many errors and
let you commit the parts that worked, which is a common source of silent data corruption.

## SAVEPOINT: a checkpoint inside a transaction

:::eli10 Saving your game before the boss fight
In a video game you save before the big fight. If you lose, you don't restart the whole game;
you go back to the save point and try again. A savepoint is a save point inside a transaction.
:::

`SAVEPOINT name` marks a point you can return to. `ROLLBACK TO SAVEPOINT name` undoes everything
after it **and clears the error state**, so the transaction can continue. `RELEASE SAVEPOINT name`
forgets the savepoint (keeping its changes).

```sql
-- db: empty
-- expect: error
CREATE TABLE imports (sku text PRIMARY KEY, qty int NOT NULL CHECK (qty > 0));

BEGIN;
INSERT INTO imports VALUES ('LP14', 5);

SAVEPOINT row2;
INSERT INTO imports VALUES ('USBC', -3);         -- bad row: CHECK fails
ROLLBACK TO SAVEPOINT row2;                      -- undo just that, keep going

SAVEPOINT row3;
INSERT INTO imports VALUES ('MOUSE', 2);
RELEASE SAVEPOINT row3;
COMMIT;

SELECT * FROM imports ORDER BY sku;
```

```text
ERROR:  new row for relation "imports" violates check constraint "imports_qty_check"
DETAIL:  Failing row contains (USBC, -3).

ROLLBACK

SAVEPOINT

INSERT 0 1

RELEASE

COMMIT

  sku  | qty
-------+-----
 LP14  |   5
 MOUSE |   2
(2 rows)
```

The good rows were committed and the bad one was skipped, all in one transaction.

:::concept Savepoints are subtransactions
Each savepoint is a **subtransaction** with its own transaction ID. ORMs use them to implement
"nested transactions" (Prisma's nested `$transaction`, Knex's nested `transaction`), and PL/pgSQL
uses them for every `EXCEPTION` block (Chapter 10). They are cheap one at a time but expensive by
the thousand: more than 64 active subtransactions in one transaction overflows a per-backend cache
and can slow down every session on a busy server. Use savepoints for the occasional "try this
step", not one per row in a 100,000-row import; validate the data first or use
`INSERT … ON CONFLICT`.
:::

## Transactional DDL

:::eli10 Rearranging furniture with an undo button
Imagine rearranging your whole room, and if you don't like it, pressing one button puts every
piece back exactly where it was. In PostgreSQL, even changing the shape of tables can be undone.
:::

In PostgreSQL, schema changes (DDL) such as `CREATE TABLE`, `ALTER TABLE` and `DROP TABLE` are
transactional too. A migration that creates a table, adds a column and backfills data either
completes fully or leaves no trace:

```sql
BEGIN;
ALTER TABLE customers ADD COLUMN loyalty_tier text NOT NULL DEFAULT 'bronze';
CREATE TABLE loyalty_points (customer_id int REFERENCES customers, points int);
DROP TABLE reviews;
SELECT count(*) AS tables_now
FROM information_schema.tables WHERE table_schema = 'public';
ROLLBACK;

-- everything is back: reviews exists, loyalty_points does not, no new column
SELECT count(*) AS tables_after
FROM information_schema.tables WHERE table_schema = 'public';
SELECT count(*) AS loyalty_columns
FROM information_schema.columns WHERE column_name = 'loyalty_tier';
```

```text
 tables_now
------------
          7
(1 row)

ROLLBACK

 tables_after
--------------
            7
(1 row)

 loyalty_columns
-----------------
               0
(1 row)
```

This is a superpower that MySQL and Oracle do not have (their DDL commits implicitly). It makes
PostgreSQL migrations much safer: a failed migration does not leave a half-changed schema. Volume
4 relies on it heavily.

:::warning The exceptions
A few commands cannot run inside a transaction block: `CREATE INDEX CONCURRENTLY`,
`REINDEX CONCURRENTLY`, `VACUUM`, `CREATE DATABASE`, `DROP DATABASE` and `ALTER SYSTEM`. Also,
DDL takes strong locks (often `ACCESS EXCLUSIVE`) that are held **until the transaction ends**,
so a long migration transaction can block all reads and writes on the table. Volume 4, Chapter 5
shows how to change busy tables safely.
:::

## Consistency and deferred constraints

Constraints are normally checked **at the end of each statement**. Sometimes a transaction must
pass through a temporarily invalid state to reach a valid one. Example: two products swap their
positions in a "featured" list where `position` is unique. Moving product A to position 2 first
collides with product B, which is still at 2.

A constraint declared `DEFERRABLE` can be checked at `COMMIT` instead:

```sql
-- db: empty
-- expect: error
CREATE TABLE featured (
  product text PRIMARY KEY,
  position int NOT NULL,
  CONSTRAINT featured_position_unique UNIQUE (position) DEFERRABLE INITIALLY IMMEDIATE
);
INSERT INTO featured VALUES ('Laptop', 1), ('Phone', 2);

-- checked immediately: the first update collides
UPDATE featured SET position = 2 WHERE product = 'Laptop';

-- defer the check to COMMIT, then swap
BEGIN;
SET CONSTRAINTS featured_position_unique DEFERRED;
UPDATE featured SET position = 2 WHERE product = 'Laptop';
UPDATE featured SET position = 1 WHERE product = 'Phone';
COMMIT;

SELECT * FROM featured ORDER BY position;
```

```text
ERROR:  duplicate key value violates unique constraint "featured_position_unique"
DETAIL:  Key ("position")=(2) already exists.

BEGIN

SET CONSTRAINTS

UPDATE 1

UPDATE 1

COMMIT

 product | position
---------+----------
 Phone   |        1
 Laptop  |        2
(2 rows)
```

`INITIALLY IMMEDIATE` keeps normal behaviour unless a transaction asks for deferral;
`INITIALLY DEFERRED` defers it always. Foreign keys can be deferrable too, which helps when two
rows reference each other. `NOT NULL` and `CHECK` constraints are always immediate.

## Isolation: what others can see (a preview)

:::eli10 Two people editing the same shopping list
You and your sister share a shopping list. While you are crossing out "milk" and writing "oat
milk", she reads the list. Does she see the old line, your half-finished scribble, or the new
line? And if you both change the same line at the same moment, whose change wins? Isolation is
the set of rules that answers these questions.
:::

Databases run many transactions at the same time. If each one could see the others' unfinished
work, chaos follows. If they ran strictly one after another, the database would be very slow.
**Isolation levels** are the trade-off between the two. The SQL standard describes them by the
**read phenomena** they allow.

### Dirty read

Reading another transaction's **uncommitted** change, which might still be rolled back.

```text
 Session A                                  | Session B
--------------------------------------------+--------------------------------------------
 BEGIN;                                     |
 UPDATE accounts SET balance = 0            |
   WHERE id = 1;                            |
                                            | SELECT balance FROM accounts WHERE id = 1;
                                            |   -- dirty read would show 0
 ROLLBACK;                                  |
                                            |   -- … but 0 never really existed
```

PostgreSQL **never** allows dirty reads, at any isolation level. Session B sees the last committed
value, 100.

### Non-repeatable read

Reading the same row twice in one transaction and getting **different values**, because another
transaction committed a change in between.

```text
 Session A                                  | Session B
--------------------------------------------+--------------------------------------------
 BEGIN;                                     |
 SELECT balance … WHERE id = 1;  -- 100     |
                                            | UPDATE accounts SET balance = 70
                                            |   WHERE id = 1;   -- autocommit
 SELECT balance … WHERE id = 1;  -- 70 !    |
 COMMIT;                                    |
```

### Phantom read

Running the same **query** twice and getting a **different set of rows**, because another
transaction inserted or deleted matching rows.

```text
 Session A                                  | Session B
--------------------------------------------+--------------------------------------------
 BEGIN;                                     |
 SELECT count(*) FROM orders                |
   WHERE status = 'pending';   -- 3         |
                                            | INSERT INTO orders (…, status)
                                            |   VALUES (…, 'pending');  -- autocommit
 SELECT count(*) FROM orders                |
   WHERE status = 'pending';   -- 4 !       |
 COMMIT;                                    |
```

### Lost update

Two transactions read the same value, both compute a new value from it, and the second write
silently **overwrites** the first. This is the most common real-world concurrency bug in web apps.

```text
 Session A                                  | Session B
--------------------------------------------+--------------------------------------------
 BEGIN;                                     | BEGIN;
 SELECT stock FROM products WHERE id = 4;   |
   -- app reads 10                          | SELECT stock FROM products WHERE id = 4;
                                            |   -- app reads 10
 UPDATE products SET stock = 9              |
   WHERE id = 4;  -- 10 - 1 computed in app |
 COMMIT;                                    | UPDATE products SET stock = 9
                                            |   WHERE id = 4;  -- also 10 - 1
                                            | COMMIT;
 -- two items sold, stock only dropped by 1 |
```

### The isolation levels

| Level | Dirty read | Non-repeatable read | Phantom | Lost update | PostgreSQL notes |
|---|---|---|---|---|---|
| Read Uncommitted | Allowed by standard | Possible | Possible | Possible | Behaves as Read Committed |
| **Read Committed** (default) | No | Possible | Possible | Possible | Each *statement* sees a fresh snapshot |
| Repeatable Read | No | No | No (in PostgreSQL) | Detected: error | One snapshot for the whole transaction |
| Serializable | No | No | No | Detected: error | As if transactions ran one at a time |

You choose a level per transaction:

```sql
SHOW transaction_isolation;

BEGIN ISOLATION LEVEL REPEATABLE READ;
SHOW transaction_isolation;
SELECT count(*) AS orders_in_my_snapshot FROM orders;
COMMIT;
```

```text
 transaction_isolation
-----------------------
 read committed
(1 row)

BEGIN

 transaction_isolation
-----------------------
 repeatable read
(1 row)

 orders_in_my_snapshot
-----------------------
                    28
(1 row)

COMMIT
```

Volume 3, Chapter 6 explains how PostgreSQL implements these levels with MVCC, demonstrates every
anomaly with two sessions, and covers write skew and retrying serialization failures. For now,
remember the first-line defences against lost updates, which work at the default level:

1. **Let the database do the arithmetic**: `UPDATE products SET stock = stock - 1 WHERE id = 4
   AND stock > 0`. The row lock makes concurrent updates queue up and each sees the latest value.
2. **Lock what you read**: `SELECT … FOR UPDATE` inside the transaction, then update.
3. **Optimistic locking**: keep a `version` column and update with `WHERE id = 4 AND version = 7`;
   zero rows updated means someone else got there first.

```sql
-- the atomic decrement: safe without any explicit locking
UPDATE products SET stock = stock - 1
WHERE id = 3 AND stock > 0
RETURNING id, name, stock;
```

```text
 id |  name   | stock
----+---------+-------
  3 | Phone X |    39
(1 row)
```

## Keep transactions short

:::eli10 Don't hog the bathroom
While you are in the bathroom, the door is locked and others wait outside. Go in, do what you
need, come out. Don't take a phone call in there.
:::

An open transaction holds resources the whole time:

- **Locks.** Every row it updated stays locked until the end; other writers to those rows wait.
- **Old row versions.** PostgreSQL cannot clean up rows that an open transaction might still need
  to see, so a transaction open for hours causes table bloat everywhere (Volume 3, Chapter 8).
- **A connection.** The connection is pinned to that transaction and cannot serve anyone else.

Rules that follow from this:

- **Never wait for a human** inside a transaction (no "BEGIN, show form, wait for click, COMMIT").
- **Never call slow external services** (payment APIs, email, HTTP) between `BEGIN` and `COMMIT`.
  Do the external call first or after, and use idempotency keys or an outbox (Volume 4).
- **Do the reading and computing first**, then open the transaction just for the writes.
- **Watch for "idle in transaction"** sessions in `pg_stat_activity`, and set
  `idle_in_transaction_session_timeout` so forgotten transactions are killed automatically.

:::tip Time inside a transaction
`now()` and `current_timestamp` return the transaction's **start** time and stay constant until
it ends. That keeps all rows of one transaction consistent (same `created_at`). Use
`clock_timestamp()` when you need the real time at each statement, for example to measure how
long steps take.
:::

## Transactions from application code (preview)

In application code, the golden rule is: **all statements of a transaction must run on the same
connection.** A connection pool hands out a possibly different connection for each query, so
sending `BEGIN` through the pool and then `UPDATE` through the pool may put them on different
connections, and the "transaction" protects nothing.

The correct node-postgres pattern checks out one client, and always ends with `COMMIT` or
`ROLLBACK` and releasing the client:

```js
import pg from "pg";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

async function transfer(fromId, toId, amount) {
  const client = await pool.connect();          // one connection for the whole transaction
  try {
    await client.query("BEGIN");
    await client.query(
      "UPDATE accounts SET balance = balance - $1 WHERE id = $2", [amount, fromId]);
    await client.query(
      "UPDATE accounts SET balance = balance + $1 WHERE id = $2", [amount, toId]);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");             // undo everything on any error
    throw err;
  } finally {
    client.release();                           // give the connection back to the pool
  }
}
```

ORMs wrap the same pattern in a helper: `prisma.$transaction(async (tx) => { … })`,
`db.transaction(async (tx) => { … })` in Drizzle and Kysely, `knex.transaction(…)`. Inside the
callback you must use `tx`, not the global client, or your queries escape the transaction.
Volume 4, Chapter 9 covers transactions in Node.js in depth, including retrying serialization
failures.

## Practice

:::question Q1. What does ACID stand for, in one sentence each?
**Answer:** Atomicity: all statements of a transaction happen or none do. Consistency: every
committed transaction leaves the data obeying all rules (constraints). Isolation: concurrent
transactions do not see each other's unfinished work (to a degree set by the isolation level).
Durability: once committed, changes survive crashes.
:::

:::question Q2. What does PostgreSQL reply to COMMIT after an error occurred inside the transaction, and why?
**Answer:** It replies `ROLLBACK`. An error puts the transaction in the aborted state, and an
aborted transaction can only be rolled back, so PostgreSQL never commits a transaction in which
something failed.
:::

:::question Q3. What is the final content of `t`?
```pgsql
CREATE TABLE t (x int);
BEGIN;
INSERT INTO t VALUES (1);
SAVEPOINT s1;
INSERT INTO t VALUES (2);
ROLLBACK TO SAVEPOINT s1;
INSERT INTO t VALUES (3);
COMMIT;
SELECT x FROM t ORDER BY x;
```

**Answer:** Two rows: `1` and `3`. Rolling back to `s1` undid only the insert of `2`; the
transaction continued and committed the rest.
:::

:::question Q4. Is a single `UPDATE` that changes 1 million rows atomic without BEGIN/COMMIT?
**Answer:** Yes. In autocommit mode each statement runs in its own transaction, so either all
million rows change or, if any error occurs, none do. `BEGIN … COMMIT` is needed only to make
several statements atomic together.
:::

:::question Q5. Which read phenomenon does PostgreSQL never allow, at any isolation level?
**Answer:** Dirty reads. Even when you ask for Read Uncommitted, PostgreSQL behaves like Read
Committed, and transactions only ever see committed data (plus their own changes).
:::

:::question Q6. Two requests both run `SELECT stock …`, compute `stock - 1` in JavaScript and write it back. What can go wrong, and what is the simplest fix?
**Answer:** A lost update: both read the same value, both write the same new value, and one sale
disappears from the stock count. The simplest fix is to let the database compute it atomically:
`UPDATE products SET stock = stock - 1 WHERE id = $1 AND stock > 0`.
:::

:::question Q7. Why does `pool.query('BEGIN')` followed by `pool.query('UPDATE …')` not create a transaction?
**Answer:** A pool may send each query on a different connection. The `BEGIN` opens a transaction
on one connection; the `UPDATE` may run on another connection in autocommit mode. Use
`const client = await pool.connect()` and run every statement of the transaction on that client.
:::

:::question Q8. Name two problems caused by a transaction left open for hours.
**Answer:** It keeps row locks, blocking other writers to those rows, and it prevents VACUUM from
removing old row versions, so tables and indexes bloat. It also pins a connection. (DDL in it
can block every query on the table.)
:::

:::exercise Safe transfer with a check
The finance team needs a script that moves 75 from Ben (account 2) to Asha (account 1), but only
if Ben has enough money; otherwise nothing must change. Write it as one transaction using a
single conditional update for the withdrawal, and show what happens when Ben's balance (50) is not
enough.

**Solution**

```sql
-- db: empty
CREATE TABLE accounts (
  id int PRIMARY KEY, owner text, balance numeric(10,2) NOT NULL CHECK (balance >= 0)
);
INSERT INTO accounts VALUES (1, 'Asha', 100.00), (2, 'Ben', 50.00);

BEGIN;
UPDATE accounts SET balance = balance - 75
WHERE id = 2 AND balance >= 75
RETURNING owner, balance;                -- 0 rows: not enough money
-- the app sees 0 rows and rolls back instead of crediting Asha
ROLLBACK;

SELECT * FROM accounts ORDER BY id;
```

```text
 owner | balance
-------+---------
(0 rows)

ROLLBACK

 id | owner | balance
----+-------+---------
  1 | Asha  |  100.00
  2 | Ben   |   50.00
(2 rows)
```

The condition `balance >= 75` is checked and applied in one atomic statement, so no other
transaction can spend Ben's money between the check and the update. The application looks at the
row count from `RETURNING` (or the `UPDATE 0` tag) and rolls back. The `CHECK` constraint remains
a backstop: even if the application forgot the condition, the update would fail.
:::

:::exercise Import with skipped rows
A supplier sends a batch of new products. Some rows are bad (negative price). The catalogue team
wants all good rows imported in one transaction and the bad ones skipped and reported. Using the
shop's `products` table, insert the three rows below, each protected by a savepoint, and report
which rows were skipped with `RAISE NOTICE`. Use a DO block.

Rows: ('Laptop Stand', 49.00), ('Broken Item', -5.00), ('Monitor Arm', 89.00), all in category 6
with stock 10.

**Solution**

```sql
ALTER TABLE products ADD CONSTRAINT price_positive CHECK (price > 0);

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('Laptop Stand', 49.00), ('Broken Item', -5.00),
                                 ('Monitor Arm', 89.00)) AS v(name, price)
  LOOP
    BEGIN                                    -- inner block = savepoint
      INSERT INTO products (name, category_id, price, stock, added_on)
      VALUES (r.name, 6, r.price, 10, '2025-12-01');
    EXCEPTION WHEN check_violation THEN
      RAISE NOTICE 'skipped "%": %', r.name, SQLERRM;
    END;
  END LOOP;
END;
$$;

SELECT id, name, price FROM products WHERE id > 20 ORDER BY id;
```

```text
NOTICE:  skipped "Broken Item": new row for relation "products" violates check constraint "price_positive"
DO

 id |     name     | price
----+--------------+-------
 21 | Laptop Stand | 49.00
 23 | Monitor Arm  | 89.00
(2 rows)
```

Each inner `BEGIN … EXCEPTION … END` block is a savepoint (Chapter 10), so a failing row is rolled
back alone and the loop continues. Notice the gap: id 22 was handed out to the bad row and is never
reused, because identity and sequence values are not rolled back (that keeps them fast and
lock-free). Never expect ids without gaps. For three rows that is ideal. For 100,000 rows, filter out bad
rows with a `WHERE` clause first instead of relying on one savepoint per row.
:::

:::exercise An all-or-nothing migration
A developer must add a `country_code char(2)` column to `customers`, fill it from the `country`
name for the known countries, and make it `NOT NULL`. If any customer cannot be mapped, the whole
migration must fail and leave the schema untouched. Write it as one transaction and show that it
fails safely (Bulgaria is missing from the mapping).

**Solution**

```sql
-- expect: error
BEGIN;
ALTER TABLE customers ADD COLUMN country_code char(2);
UPDATE customers c SET country_code = m.code
FROM (VALUES ('India', 'IN'), ('UK', 'GB'), ('China', 'CN'), ('Spain', 'ES'),
             ('USA', 'US'), ('Japan', 'JP'), ('Italy', 'IT'), ('Ireland', 'IE'))
     AS m(name, code)
WHERE c.country = m.name;
ALTER TABLE customers ALTER COLUMN country_code SET NOT NULL;   -- fails: Ivan has none
COMMIT;

SELECT count(*) AS country_code_columns
FROM information_schema.columns
WHERE table_name = 'customers' AND column_name = 'country_code';
```

```text
ERROR:  column "country_code" of relation "customers" contains null values

ROLLBACK

 country_code_columns
----------------------
                    0
(1 row)
```

`SET NOT NULL` fails because Ivan Petrov (Bulgaria) has no code. The transaction is aborted, the
`COMMIT` becomes a `ROLLBACK`, and the column does not exist afterwards: no half-done migration.
Add `('Bulgaria', 'BG')` to the mapping and the same script succeeds.
:::

:::remember
- A transaction groups statements into one all-or-nothing unit: `BEGIN` … `COMMIT` or `ROLLBACK`.
- ACID: Atomic, Consistent (constraints), Isolated (snapshots and locks), Durable (WAL on disk).
- Without `BEGIN`, every statement autocommits on its own; group related writes explicitly.
- Any error aborts the transaction; `COMMIT` then performs a `ROLLBACK`.
- `SAVEPOINT` / `ROLLBACK TO` undo part of a transaction and clear the error; use them sparingly.
- PostgreSQL DDL is transactional (except `CONCURRENTLY`, `VACUUM`, database-level commands).
- Deferrable constraints are checked at `COMMIT`, allowing temporary violations such as swaps.
- Know the phenomena: dirty read (never in PostgreSQL), non-repeatable read, phantom, lost update;
  default isolation is Read Committed.
- Keep transactions short, never wait on users or external APIs inside one, and run all of a
  transaction's statements on one connection.
:::
