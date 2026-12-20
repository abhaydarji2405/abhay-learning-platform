# Writing SQL Migrations by Hand

:::goals
- Build a tiny migration runner in PL/pgSQL with a history table, checksums and an advisory lock
- Write the same runner in Node.js with node-postgres to see what real tools do inside
- Use PostgreSQL's transactional DDL so a failed migration leaves nothing half-done
- Recognise the statements that cannot run inside a transaction and handle them safely
- Make migrations idempotent where it helps, and know when it hides problems
- Order, name and split migrations so they are easy to review and retry
- Review a migration with a checklist before it reaches production
:::

## Why Learn to Do It by Hand?

:::eli10 Knowing how the dishwasher works
You can use a dishwasher without knowing how it works. But when it beeps and stops half way, the person who knows "it fills, it washes, it rinses, it drains" can fix it. Everyone else calls for help. Migration tools are dishwashers. This chapter opens the door and shows you the parts.
:::

Every migration tool you will meet in Chapter 3 (Prisma, Drizzle Kit, Flyway, Knex, node-pg-migrate, ...) does the same few things:

1. Takes a **lock** so two processes never migrate at the same time.
2. Makes sure the **history table** exists.
3. Lists the **migration files** in version order.
4. Compares them with the history table, including **checksums**.
5. Runs each pending file, usually **inside a transaction**, and records it.

When a deploy fails at 2 a.m. with "migration 20260310101500 failed" or "checksum mismatch" or "could not acquire advisory lock", you will know exactly which of these five steps broke. So we build all five, first in SQL, then in Node.

## Transactional DDL: All or Nothing

:::eli10 A sandwich order
You order a sandwich with three fillings. If the shop runs out of the third filling, it does not hand you bread with two fillings and say "sorry". It cancels the whole order and you try again. A transaction does the same for database changes: every change happens, or none of them do.
:::

Volume 2 used transactions for data: `BEGIN`, some `INSERT`s and `UPDATE`s, then `COMMIT` or `ROLLBACK`. In PostgreSQL, **schema changes are transactional too**. `CREATE TABLE`, `ALTER TABLE`, `CREATE INDEX`, `DROP COLUMN`: all of them can be rolled back. This is called **transactional DDL** (DDL = Data Definition Language, the statements that change structure).

Here is a migration that creates a table, adds a column, and then fails on a typo. Because it runs inside one transaction, the table never appears:

```sql
-- expect: error
BEGIN;
CREATE TABLE coupons (
  code       text PRIMARY KEY,
  percent    integer NOT NULL CHECK (percent BETWEEN 1 AND 90)
);
ALTER TABLE orders ADD COLUMN coupon_code text REFERENCES coupons (code);
CREATE INDEX orders_coupon_code_idx ON orders (copon_code);   -- typo!
COMMIT;

SELECT to_regclass('coupons') AS coupons_table,
       (SELECT count(*) FROM information_schema.columns
        WHERE table_name = 'orders' AND column_name = 'coupon_code') AS coupon_column;
```
```text
BEGIN

CREATE TABLE

ALTER TABLE

ERROR:  column "copon_code" does not exist

ROLLBACK

 coupons_table | coupon_column
---------------+---------------
               |             0
(1 row)
```

Read the output carefully. After the error, PostgreSQL puts the transaction in an **aborted** state, the `COMMIT` turns into a `ROLLBACK`, and the final query proves that neither the table nor the column exists. The database is exactly as it was before. You fix the typo and run the migration again from the start.

:::concept Not every database does this
MySQL and MariaDB do **not** have transactional DDL: each `CREATE`/`ALTER` commits immediately (an "implicit commit"). If the third statement of a MySQL migration fails, the first two stay applied and you must clean up by hand. Oracle behaves the same way. SQL Server and SQLite do support transactional DDL. This is one of the quiet reasons PostgreSQL migrations are pleasant: a failed migration is usually just "fix and re-run".
:::

### Statements that cannot run in a transaction

A few PostgreSQL commands refuse to run inside a transaction block, because they need to commit internally or wait for other transactions:

| Statement | Why it is special |
|---|---|
| `CREATE INDEX CONCURRENTLY` / `DROP INDEX CONCURRENTLY` | Builds in several phases, each in its own transaction, so writes are not blocked |
| `REINDEX ... CONCURRENTLY` | Same idea as above |
| `VACUUM` (any form) | Manages its own transactions |
| `CREATE DATABASE`, `DROP DATABASE` | Cannot be rolled back at the file level |
| `ALTER SYSTEM` | Writes a config file |
| `CREATE TABLESPACE` / `DROP TABLESPACE` | Touches the file system |

Try one inside a transaction and PostgreSQL stops you:

```sql
-- expect: error
BEGIN;
CREATE INDEX CONCURRENTLY orders_status_idx ON orders (status);
ROLLBACK;

-- Outside a transaction it works (and does not block writes while it builds)
CREATE INDEX CONCURRENTLY orders_status_idx ON orders (status);
SELECT indexname FROM pg_indexes WHERE tablename = 'orders' ORDER BY indexname;
```
```text
BEGIN

ERROR:  CREATE INDEX CONCURRENTLY cannot run inside a transaction block

ROLLBACK

CREATE INDEX

     indexname
-------------------
 orders_pkey
 orders_status_idx
(2 rows)
```

There is one more special case worth knowing. `ALTER TYPE ... ADD VALUE` (adding a value to an enum) **can** run in a transaction since PostgreSQL 12, but the new value cannot be *used* until the transaction commits:

```sql
-- db: empty
-- expect: error
CREATE TYPE ticket_status AS ENUM ('open', 'closed');

BEGIN;
ALTER TYPE ticket_status ADD VALUE 'on_hold';
SELECT 'on_hold'::ticket_status;   -- used in the same transaction
ROLLBACK;
```
```text
ALTER TYPE

ERROR:  unsafe use of new value "on_hold" of enum type ticket_status
HINT:  New enum values must be committed before they can be used.

ROLLBACK
```

So a migration that adds an enum value **and** backfills rows with it must be split into two migrations (or the tool must commit in between).

How tools let you opt out of the transaction for one file:

| Tool | How to mark a migration as non-transactional |
|---|---|
| node-pg-migrate | call `pgm.noTransaction()` in the migration |
| Knex | `export const config = { transaction: false };` in the migration file |
| Flyway | a script config file `V5__idx.sql.conf` with `executeInTransaction=false` (Flyway also detects many such statements itself) |
| Liquibase | `runInTransaction="false"` on the changeSet (or `--changeset id runInTransaction:false` in SQL format) |
| golang-migrate | each file runs as written; put `CREATE INDEX CONCURRENTLY` alone in its own file |
| Prisma / Drizzle | put the statement alone in its own migration (details in Chapter 4) |

:::warning A non-transactional migration can stop half way
Without a transaction there is no automatic cleanup. If `CREATE INDEX CONCURRENTLY` fails (a duplicate value for a unique index, a cancelled deploy), PostgreSQL leaves behind an **INVALID** index that takes up space and slows writes but is never used for reads. The history table has no row for the migration, so the tool will try again, and `CREATE INDEX CONCURRENTLY IF NOT EXISTS` will happily skip the broken index because the name exists. Rule: one non-transactional statement per migration file, and on failure check `pg_index.indisvalid` and drop the invalid index before retrying. Chapter 5 shows the full recipe.
:::

## A Tiny Migration Runner in SQL

:::eli10 The librarian's checklist
A careful librarian adding new books follows a checklist: lock the door so nobody else is shelving at the same time, look at the logbook, shelve only the books not yet logged, and write each one in the logbook the moment it is on the shelf. If a book does not match what the logbook says, she stops and asks.
:::

Our runner is one PL/pgSQL function (Volume 2 Chapter 9). It receives a version, a name and the SQL of a migration, and:

1. takes an **advisory lock** so only one runner works at a time,
2. checks the **history table**: already applied? then the **checksum** must match, and it skips,
3. otherwise **executes** the SQL and **records** it, in the same transaction.

```sql
-- db: empty
CREATE TABLE schema_migrations (
  version    text PRIMARY KEY,
  name       text NOT NULL,
  checksum   text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION apply_migration(p_version text, p_name text, p_sql text)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  v_sum  text := md5(p_sql);
  v_seen text;
BEGIN
  -- 1. Only one runner at a time (released automatically at COMMIT)
  PERFORM pg_advisory_xact_lock(727001);

  -- 2. Already applied? Then the file must not have changed.
  SELECT checksum INTO v_seen FROM schema_migrations WHERE version = p_version;
  IF FOUND THEN
    IF v_seen <> v_sum THEN
      RAISE EXCEPTION 'checksum mismatch for migration %', p_version
        USING HINT = 'Never edit an applied migration. Write a new one.';
    END IF;
    RETURN p_version || ' skipped (already applied)';
  END IF;

  -- 3. Run it and record it, in the same transaction
  EXECUTE p_sql;
  INSERT INTO schema_migrations (version, name, checksum)
  VALUES (p_version, p_name, v_sum);
  RETURN p_version || ' applied';
END $$;

SELECT apply_migration('001', 'create_customers',
  'CREATE TABLE customers (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                           email text NOT NULL UNIQUE)');
SELECT apply_migration('002', 'add_customers_name',
  'ALTER TABLE customers ADD COLUMN name text');
-- Running the same files again is safe
SELECT apply_migration('001', 'create_customers',
  'CREATE TABLE customers (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                           email text NOT NULL UNIQUE)');
SELECT version, name, left(checksum, 8) AS checksum FROM schema_migrations;
```
```text
 apply_migration
-----------------
 001 applied
(1 row)

 apply_migration
-----------------
 002 applied
(1 row)

        apply_migration
-------------------------------
 001 skipped (already applied)
(1 row)

 version |        name        | checksum
---------+--------------------+----------
 001     | create_customers   | 46d423cd
 002     | add_customers_name | 66e9314c
(2 rows)
```

Each `SELECT apply_migration(...)` is its own statement, so it runs in its own transaction. The `EXECUTE` and the `INSERT` into the history table either both happen or both do not.

Now the two failure modes every tool must handle. Migration `002` below has two statements and the second one has a typo. Then somebody "fixes" migration `001` after it was applied:

```sql
-- db: empty
-- expect: error
CREATE TABLE schema_migrations (
  version text PRIMARY KEY, name text NOT NULL, checksum text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION apply_migration(p_version text, p_name text, p_sql text)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_sum text := md5(p_sql); v_seen text;
BEGIN
  PERFORM pg_advisory_xact_lock(727001);
  SELECT checksum INTO v_seen FROM schema_migrations WHERE version = p_version;
  IF FOUND THEN
    IF v_seen <> v_sum THEN
      RAISE EXCEPTION 'checksum mismatch for migration %', p_version
        USING HINT = 'Never edit an applied migration. Write a new one.';
    END IF;
    RETURN p_version || ' skipped (already applied)';
  END IF;
  EXECUTE p_sql;
  INSERT INTO schema_migrations (version, name, checksum) VALUES (p_version, p_name, v_sum);
  RETURN p_version || ' applied';
END $$;

SELECT apply_migration('001', 'create_customers',
  'CREATE TABLE customers (id int PRIMARY KEY, email text NOT NULL UNIQUE)');

-- A migration with a typo in its second statement
SELECT apply_migration('002', 'create_orders_and_index',
  'CREATE TABLE orders (id int PRIMARY KEY, customer_id int REFERENCES customers);
   CREATE INDEX orders_customer_id_idx ON orders (custmer_id);');
SELECT to_regclass('orders') AS orders_table,
       (SELECT count(*) FROM schema_migrations) AS history_rows;

-- Somebody edited migration 001 after it ran (int -> bigint)
SELECT apply_migration('001', 'create_customers',
  'CREATE TABLE customers (id bigint PRIMARY KEY, email text NOT NULL UNIQUE)');
```
```text
 apply_migration
-----------------
 001 applied
(1 row)

ERROR:  column "custmer_id" does not exist

 orders_table | history_rows
--------------+--------------
              |            1
(1 row)

ERROR:  checksum mismatch for migration 001
HINT:  Never edit an applied migration. Write a new one.
```

- Migration `002` failed, and thanks to transactional DDL the `orders` table does **not** exist and there is no history row. Fix the typo and run again.
- The edited `001` is caught by the checksum. Without it, this database and a fresh one would silently differ (`int` vs `bigint`).

## The Same Runner in Node.js

Real runners live in your application code or a CLI. Here is a complete, small runner for Node.js 22 and node-postgres 8 (`npm install pg`). It reads `db/migrations/*.sql`, uses a SHA-256 checksum, a **session-level** advisory lock (held across many transactions), one transaction per file, and a magic comment to opt out of the transaction:

```ts
// scripts/migrate.ts   run with: node --experimental-strip-types scripts/migrate.ts
import { readdir, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import pg from "pg";

const DIR = path.resolve("db/migrations");
const LOCK_KEY = 727001; // any constant bigint shared by all runners of this app

async function main() {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    // Wait until no other instance is migrating (session lock: survives COMMITs)
    await client.query("SELECT pg_advisory_lock($1)", [LOCK_KEY]);

    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version      text PRIMARY KEY,
        name         text NOT NULL,
        checksum     text NOT NULL,
        applied_at   timestamptz NOT NULL DEFAULT now(),
        execution_ms integer
      )`);

    const files = (await readdir(DIR)).filter((f) => f.endsWith(".sql")).sort();
    const { rows } = await client.query("SELECT version, checksum FROM schema_migrations");
    const applied = new Map(rows.map((r) => [r.version, r.checksum]));

    for (const file of files) {
      const [version, ...rest] = file.replace(/\.sql$/, "").split("_");
      const name = rest.join("_");
      const sql = await readFile(path.join(DIR, file), "utf8");
      const checksum = createHash("sha256").update(sql).digest("hex");

      if (applied.has(version)) {
        if (applied.get(version) !== checksum)
          throw new Error(`Checksum mismatch for ${file}: edited after being applied`);
        continue;
      }

      const noTransaction = /^--\s*migrate:no-transaction/m.test(sql);
      const started = Date.now();
      const record = () =>
        client.query(
          `INSERT INTO schema_migrations (version, name, checksum, execution_ms)
           VALUES ($1, $2, $3, $4)`,
          [version, name, checksum, Date.now() - started],
        );

      if (noTransaction) {
        // must be a single statement, e.g. CREATE INDEX CONCURRENTLY
        await client.query(sql);
        await record();
      } else {
        try {
          await client.query("BEGIN");
          // no parameters = simple protocol, so many statements are allowed
          await client.query(sql);
          await record();
          await client.query("COMMIT");
        } catch (err) {
          await client.query("ROLLBACK");
          throw new Error(`Migration ${file} failed and was rolled back: ${err.message}`);
        }
      }
      console.log(`applied ${file} in ${Date.now() - started} ms`);
    }
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]).catch(() => {});
    await client.end();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
```

A run against a database that already has the first migration might print:

```bash
export DATABASE_URL=postgres://app:secret@localhost:5432/shop
node --experimental-strip-types scripts/migrate.ts
```
```text
applied 20260302143000_create_orders.sql in 18 ms
applied 20260310101500_add_customers_phone.sql in 6 ms
```

A few details that are easy to miss:

- `client.query(sql)` **without parameters** uses PostgreSQL's simple query protocol, which accepts many statements in one string. With parameters (`$1`) only one statement is allowed.
- A non-transactional file must hold **one** statement. Several statements sent in one simple-protocol string run in an implicit transaction, and `CREATE INDEX CONCURRENTLY` would fail with "cannot run inside a transaction block".
- The advisory lock is taken on the **same connection** that runs the migrations. Session advisory locks belong to a connection; with a pooler in transaction mode (PgBouncer, Chapter 9 and Volume 3 Chapter 13) they can leak or be lost, so run migrations over a **direct** connection.

The planning part of the runner (which files are pending, has anything been edited?) is pure logic. You can try it right here. A tiny non-cryptographic hash stands in for SHA-256:

```js
// FNV-1a: a small string hash, good enough to demo checksums
const hash = (s) => {
  let h = 0x811c9dc5;
  for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
};

const filesOnDisk = {
  "003_add_customers_phone.sql": "ALTER TABLE customers ADD COLUMN phone text;",
  "001_create_customers.sql": "CREATE TABLE customers (id int PRIMARY KEY);",
  "002_create_orders.sql": "CREATE TABLE orders (id bigint PRIMARY KEY);", // edited!
};

const history = new Map([
  ["001", hash("CREATE TABLE customers (id int PRIMARY KEY);")],
  ["002", hash("CREATE TABLE orders (id int PRIMARY KEY);")],
]);

for (const file of Object.keys(filesOnDisk).sort()) {
  const version = file.split("_")[0];
  const sum = hash(filesOnDisk[file]);
  if (!history.has(version)) console.log(`PENDING   ${file}`);
  else if (history.get(version) !== sum) console.log(`MISMATCH  ${file} (edited)`);
  else console.log(`applied   ${file}`);
}
```

It prints `applied` for 001, `MISMATCH` for 002 and `PENDING` for 003. Note the `.sort()`: directory listings are not guaranteed to be sorted, and every runner must sort versions itself.

## Locking with Advisory Locks

:::eli10 The one bathroom key
A café has one bathroom key hanging on a hook. If the key is on the hook, you take it and go. If it is gone, you wait. Nobody has to know who has it or why. An advisory lock is that key: a number that only one connection can hold at a time, with no meaning except the one your app gives it.
:::

Why does a runner need a lock at all? Modern deploys start several copies of your app at once (three Kubernetes pods, ten serverless instances). If each one runs "migrate on startup", two of them can read the history table at the same moment, both see `003` as pending, and both try to apply it. One fails with "column already exists", or worse, a data migration runs twice.

PostgreSQL's **advisory locks** (Volume 3 Chapter 7) solve this. They lock a number, not a row or table:

| Function | Behaviour |
|---|---|
| `pg_advisory_lock(key)` | Wait until the lock is free, hold it until `pg_advisory_unlock` or disconnect |
| `pg_try_advisory_lock(key)` | Return `true`/`false` immediately, never wait |
| `pg_advisory_xact_lock(key)` | Wait, hold until the transaction ends (no unlock needed) |
| `pg_advisory_unlock(key)` | Release a session-level lock |

You can see the lock while it is held:

```sql
SELECT pg_try_advisory_lock(727001) AS got_it;
SELECT locktype, objid, mode, granted FROM pg_locks WHERE locktype = 'advisory';
SELECT pg_advisory_unlock(727001) AS released;
SELECT count(*) AS advisory_locks_left FROM pg_locks WHERE locktype = 'advisory';
```
```text
 got_it
--------
 t
(1 row)

 locktype | objid  |     mode      | granted
----------+--------+---------------+---------
 advisory | 727001 | ExclusiveLock | t
(1 row)

 released
----------
 t
(1 row)

 advisory_locks_left
---------------------
                   0
(1 row)
```

In a second session, `pg_try_advisory_lock(727001)` would return `false` while the first session holds it, and `pg_advisory_lock(727001)` would wait. That waiting is exactly what you want: instance 2 waits, then sees that instance 1 already applied everything, and does nothing.

How the real tools lock:

| Tool | Lock mechanism |
|---|---|
| Prisma Migrate | PostgreSQL advisory lock (can be disabled with `PRISMA_SCHEMA_DISABLE_ADVISORY_LOCK`) |
| Flyway | PostgreSQL advisory lock |
| node-pg-migrate | PostgreSQL advisory lock |
| Knex | a row in the `knex_migrations_lock` table |
| Liquibase | a row in the `databasechangeloglock` table |
| golang-migrate | PostgreSQL advisory lock |

:::warning Table-based locks can get stuck
Knex and Liquibase lock by setting a flag in a table. If the process is killed (out of memory, a cancelled CI job) the flag stays set and every later run waits or fails with "migration table is already locked". Advisory locks do not have this problem: PostgreSQL releases them when the connection drops. The fixes are `npx knex migrate:unlock` and `liquibase release-locks`, but only after you are sure no migration is really running.
:::

## Idempotent Migrations

:::eli10 Pressing the lift button twice
Pressing the lift button once calls the lift. Pressing it five more times does not call five more lifts. A button like that is *idempotent*: doing it again changes nothing. An idempotent migration is safe to run twice.
:::

Normally the history table guarantees "run once", so migrations do not need to be idempotent. But it is valuable in three places:

- **Non-transactional migrations** that might stop half way and get retried.
- **Repairing** a database whose history and schema disagree (Chapter 7).
- **Repeatable scripts**: views, functions, grants and reference data that you re-run on every deploy (Flyway calls these `R__` repeatable migrations).

PostgreSQL has many `IF [NOT] EXISTS` and `OR REPLACE` forms:

```sql
-- Run the same "migration" twice: the second run changes nothing and does not fail
CREATE TABLE IF NOT EXISTS coupons (code text PRIMARY KEY, percent integer NOT NULL);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS coupon_code text;
CREATE INDEX IF NOT EXISTS orders_coupon_code_idx ON orders (coupon_code);
CREATE OR REPLACE VIEW paid_orders AS
  SELECT id, customer_id FROM orders WHERE status = 'paid';

CREATE TABLE IF NOT EXISTS coupons (code text PRIMARY KEY, percent integer NOT NULL);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS coupon_code text;
CREATE INDEX IF NOT EXISTS orders_coupon_code_idx ON orders (coupon_code);
CREATE OR REPLACE VIEW paid_orders AS
  SELECT id, customer_id FROM orders WHERE status = 'paid';
```
```text
NOTICE:  relation "coupons" already exists, skipping
CREATE TABLE

NOTICE:  column "coupon_code" of relation "orders" already exists, skipping
ALTER TABLE

NOTICE:  relation "orders_coupon_code_idx" already exists, skipping
CREATE INDEX

CREATE VIEW
```

`ADD CONSTRAINT` has **no** `IF NOT EXISTS`. The usual pattern is a `DO` block that checks the catalog first:

```sql
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conname = 'orders_shipped_check') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_shipped_check
      CHECK (shipped_at IS NULL OR shipped_at >= ordered_at);
  END IF;
END $$;

-- Second run: the IF skips the ALTER
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conname = 'orders_shipped_check') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_shipped_check
      CHECK (shipped_at IS NULL OR shipped_at >= ordered_at);
  END IF;
END $$;

SELECT conname, convalidated FROM pg_constraint WHERE conname = 'orders_shipped_check';
```
```text
       conname        | convalidated
----------------------+--------------
 orders_shipped_check | t
(1 row)
```

:::warning IF NOT EXISTS checks the name, not the shape
`CREATE TABLE IF NOT EXISTS coupons (...)` skips if *any* table named `coupons` exists, even one with completely different columns. `CREATE INDEX IF NOT EXISTS` skips an INVALID index of the same name. Idempotency can hide drift instead of reporting it. Use it on purpose for retry-safety, not as a habit to make errors go away.
:::

## Ordering, Naming and Size

### Order inside and between migrations

Dependencies decide the order. Something must exist before anything can point at it:

```text
Create:  extensions → types (enums, domains) → tables → columns → foreign keys
         → indexes → views → functions → triggers → grants
Drop:    the reverse order
```

Within one file PostgreSQL runs statements top to bottom, so a foreign key to a table created later in the same file fails. Between files, the version order is the only order there is: never rely on two migrations running "close together".

### Name things explicitly

If you do not name a constraint or index, PostgreSQL invents a name. The sample shop database was created without names, so look at what PostgreSQL chose:

```sql
SELECT conname, contype
FROM pg_constraint
WHERE conrelid = 'products'::regclass
ORDER BY conname;
```
```text
          conname           | contype
----------------------------+---------
 products_added_on_not_null | n
 products_category_id_fkey  | f
 products_id_not_null       | n
 products_name_not_null     | n
 products_pkey              | p
 products_price_check       | c
 products_price_not_null    | n
 products_stock_check       | c
 products_stock_not_null    | n
(9 rows)
```

PostgreSQL 18 and newer also record `NOT NULL` constraints in `pg_constraint` (the `n` rows, named `<table>_<column>_not_null`); on PostgreSQL 17 and older you only see the primary key, foreign key and check rows.

These generated names are predictable (`<table>_<column>_<suffix>`), but they can differ between environments if a table was renamed or a constraint was created in a different way, and long names get truncated at 63 characters. A later migration that says `DROP CONSTRAINT products_price_check` breaks if one environment has a different name. Name things yourself in migrations:

```pgsql
ALTER TABLE orders
  ADD CONSTRAINT orders_customer_id_fkey
  FOREIGN KEY (customer_id) REFERENCES customers (id);

CREATE INDEX orders_customer_id_idx ON orders (customer_id);
```

A common convention: `<table>_<columns>_pkey | _key | _fkey | _check | _idx | _excl`. It matches PostgreSQL's own style, so generated and hand-written names look alike.

### File names

- Version first, then a short intent in `snake_case`: `20260310101500_add_customers_phone.sql`.
- Use a verb: `create_`, `add_`, `drop_`, `rename_`, `backfill_`, `index_`.
- The name is stored in history forever. `fix` and `update2` help nobody.

### One change per migration

Small migrations are easier to review, faster to run and easier to recover:

| One big migration | Several small ones |
|---|---|
| If step 5 of 6 fails, the reviewer must reason about all 6 | Each failure is isolated |
| Holds locks for the total time of all steps | Locks are short and separate |
| Cannot mix transactional and non-transactional steps | `CREATE INDEX CONCURRENTLY` gets its own file |
| Schema change and data backfill tangled together | Backfill can be retried on its own (Chapter 6) |

"One change" means one *logical* change, not one statement. Creating a table with its indexes and foreign keys is one change. Adding a column *and* backfilling ten million rows *and* adding a constraint is three.

## Settings Inside a Migration

A migration can set session options with `SET LOCAL`, which lasts only until the end of its transaction. The most important one is `lock_timeout`: how long a statement may **wait** for a lock before giving up. Chapter 5 explains why this single line can save your site; here is the shape:

```sql
BEGIN;
SET LOCAL lock_timeout = '3s';        -- give up instead of queueing forever
SET LOCAL statement_timeout = '60s';  -- never run longer than this
ALTER TABLE customers ADD COLUMN phone text;
SELECT current_setting('lock_timeout') AS lock_timeout_inside;
COMMIT;
SELECT current_setting('lock_timeout') AS lock_timeout_after;
```
```text
 lock_timeout_inside
---------------------
 3s
(1 row)

COMMIT

 lock_timeout_after
--------------------
 0
(1 row)
```

Inside the transaction the timeout is `3s`; after `COMMIT` it is back to the default `0` (wait forever). `SET LOCAL` cannot leak into the next migration or into the application's connections.

## Reviewing a Migration

:::eli10 The pilot's checklist
Pilots have flown thousands of times, and they still read a checklist before every take-off. Not because they are forgetful, but because the one time they skip a step is the time it matters. A migration review checklist works the same way.
:::

Use this list on every migration pull request, your own included:

| Check | Question to ask |
|---|---|
| Intent | Does the file name say what it does? Is it one logical change? |
| Correctness | Does it run on an empty database **and** on a copy of production? |
| Locks | Which lock does each statement take, on which table, for how long? (Chapter 5) |
| Table size | How many rows does it touch? Does it rewrite the table? |
| Transactions | Does it contain anything that cannot run in a transaction? |
| Data loss | Does it drop or narrow anything (columns, types, constraints, tables)? |
| Defaults and NULLs | What do existing rows get for a new column? |
| Names | Are constraints and indexes named explicitly? |
| Order | Does the app code work with the schema **before** and **after** this runs? |
| Recovery | If it fails half way, or is wrong, what is the plan? (Chapter 7) |

A reviewed, realistic migration file looks like this:

```pgsql
-- 20260310101500_add_customers_phone.sql
-- Why: SMS order notifications (ticket SHOP-412).
-- Safe: nullable column, no default, metadata-only change; brief ACCESS EXCLUSIVE lock.
SET lock_timeout = '3s';

ALTER TABLE customers ADD COLUMN phone text;

ALTER TABLE customers
  ADD CONSTRAINT customers_phone_format_check
  CHECK (phone IS NULL OR phone ~ '^\+[0-9]{7,15}$') NOT VALID;
-- VALIDATE CONSTRAINT runs in the next migration (Chapter 5).
```

A short comment saying **why** and **why it is safe** saves the reviewer ten minutes and saves the next person who reads the history an hour.

## Practice

:::question Q1. What is transactional DDL, and why does it make PostgreSQL migrations easier to recover?
**Answer:** It means schema statements (`CREATE`, `ALTER`, `DROP`) take part in transactions and can be rolled back. A migration wrapped in a transaction either applies completely or not at all, so a failure leaves the database unchanged and you can fix and re-run. In MySQL each DDL statement commits on its own, so a failed migration can leave half its changes applied.
:::

:::question Q2. What does this block print for the last query?
```sql
-- expect: error
BEGIN;
ALTER TABLE products ADD COLUMN sku text;
ALTER TABLE products ADD CONSTRAINT products_sku_key UNIQUE (sku);
ALTER TABLE products ADD COLUMN sku text;
COMMIT;
SELECT count(*) AS sku_columns FROM information_schema.columns
WHERE table_name = 'products' AND column_name = 'sku';
```
```text
 sku_columns
-------------
           0
(1 row)
```
**Answer:** `0`. The second `ADD COLUMN sku` fails ("already exists"), the transaction is aborted, `COMMIT` becomes a rollback, and the first `ADD COLUMN` and the constraint are undone too.
:::

:::question Q3. Why must `CREATE INDEX CONCURRENTLY` be the only statement in its migration file?
**Answer:** It cannot run inside a transaction block. If the file is wrapped in a transaction by the tool, or sent as several statements in one simple-protocol query (an implicit transaction), it fails. Alone, with the tool's "no transaction" option, it runs. And if it fails, it leaves an INVALID index to clean up, which is easier to reason about when nothing else was in the file.
:::

:::question Q4. Why does a migration runner take an advisory lock, and why session-level rather than transaction-level in the Node runner?
**Answer:** Several app instances may start at once and each try to migrate; the lock makes the second one wait instead of applying the same migration twice. The Node runner applies many files, each in its own transaction, so it needs a lock that lasts across transactions: a session-level `pg_advisory_lock`, released with `pg_advisory_unlock` or when the connection closes.
:::

:::question Q5. A checksum mismatch is reported for an old migration. What happened and what should you do?
**Answer:** The file was changed after it was applied to this database (or line endings or whitespace changed it). Do not "fix" the stored checksum blindly. Find out what changed: if it was a harmless edit (a comment), restore the original file or use the tool's repair command after confirming the schema matches. If it was a real schema change, revert the file and put the change in a new migration.
:::

:::question Q6. What is wrong with relying on `CREATE TABLE IF NOT EXISTS` in normal migrations?
**Answer:** It only checks the name. If a table with that name exists but has a different shape (drift, a manual change, a half-finished earlier attempt), the statement silently does nothing and the migration is recorded as applied. The history then claims a schema the database does not have. In versioned migrations you usually want the error.
:::

:::question Q7. Why should constraints and indexes be named explicitly in migrations?
**Answer:** Later migrations refer to them by name (`DROP CONSTRAINT`, `VALIDATE CONSTRAINT`, `DROP INDEX`). Generated names depend on how and when the object was created and can differ between environments or get truncated at 63 characters. Explicit names make every environment identical and later migrations reliable.
:::

:::exercise Make a failing migration safe to re-run
A teammate's migration creates a `wishlists` table and an index, but the index line references a column that does not exist, so it fails in CI. Show that, wrapped in a transaction, the failed attempt leaves nothing behind, then run the corrected version in the same block and list the table's indexes.

**Solution**

```sql
-- expect: error
-- Attempt 1 (broken)
BEGIN;
CREATE TABLE wishlists (
  customer_id integer NOT NULL REFERENCES customers (id),
  product_id  integer NOT NULL REFERENCES products (id),
  added_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (customer_id, product_id)
);
CREATE INDEX wishlists_product_id_idx ON wishlists (product);
COMMIT;

-- Attempt 2 (fixed): runs cleanly because attempt 1 left nothing behind
BEGIN;
CREATE TABLE wishlists (
  customer_id integer NOT NULL REFERENCES customers (id),
  product_id  integer NOT NULL REFERENCES products (id),
  added_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (customer_id, product_id)
);
CREATE INDEX wishlists_product_id_idx ON wishlists (product_id);
COMMIT;

SELECT indexname FROM pg_indexes WHERE tablename = 'wishlists' ORDER BY indexname;
```
```text
        indexname
--------------------------
 wishlists_pkey
 wishlists_product_id_idx
(2 rows)
```

Without the transaction, attempt 1 would have left the table behind and attempt 2 would fail with "relation wishlists already exists".
:::

:::exercise Add history and checksums to a runner
Extend the SQL runner idea: write a function `migration_status(p_files jsonb)` that receives the files on disk as a JSON object `{ "version": "sql text", ... }` and returns one row per version with `applied`, `pending` or `mismatch`. Test it with a history that has `001` and an edited `002`.

**Solution**

```sql
-- db: empty
CREATE TABLE schema_migrations (version text PRIMARY KEY, checksum text NOT NULL);
INSERT INTO schema_migrations VALUES
  ('001', md5('CREATE TABLE a (id int);')),
  ('002', md5('CREATE TABLE b (id int);'));

CREATE FUNCTION migration_status(p_files jsonb)
RETURNS TABLE (version text, state text) LANGUAGE sql AS $$
  SELECT f.key,
         CASE WHEN m.version IS NULL THEN 'pending'
              WHEN m.checksum <> md5(f.value) THEN 'mismatch'
              ELSE 'applied' END
  FROM jsonb_each_text(p_files) AS f
  LEFT JOIN schema_migrations m ON m.version = f.key
  ORDER BY f.key
$$;

SELECT * FROM migration_status('{
  "001": "CREATE TABLE a (id int);",
  "002": "CREATE TABLE b (id bigint);",
  "003": "CREATE TABLE c (id int);"
}');
```
```text
 version |  state
---------+----------
 001     | applied
 002     | mismatch
 003     | pending
(3 rows)
```

`jsonb_each_text` turns the object into rows (Volume 2), and the `LEFT JOIN` plus `CASE` classifies each one. This is the same report `flyway info` or `prisma migrate status` prints.
:::

:::exercise Split an unsafe migration
This migration was submitted for review:

```pgsql
BEGIN;
ALTER TYPE order_status ADD VALUE 'refunded';
UPDATE orders SET status = 'refunded' WHERE id IN (SELECT order_id FROM refunds);
CREATE INDEX CONCURRENTLY orders_status_idx ON orders (status);
COMMIT;
```

List what is wrong and rewrite it as a set of migration files.

**Solution**

Problems: the new enum value is used in the same transaction (PostgreSQL rejects it); `CREATE INDEX CONCURRENTLY` cannot run inside `BEGIN ... COMMIT`; and a data update on a possibly large table is mixed with schema changes.

```text
db/migrations/
├── 20260401090000_add_order_status_refunded.sql   ALTER TYPE ... ADD VALUE
├── 20260401090100_backfill_refunded_orders.sql    UPDATE ... (batched, Chapter 6)
└── 20260401090200_index_orders_status.sql         -- migrate:no-transaction
                                                    CREATE INDEX CONCURRENTLY ...
```

Each file now does one thing, the enum value is committed before it is used, and the index builds without blocking writes in its own non-transactional migration.
:::

:::remember
- Every tool does the same five things: lock, ensure the history table, list files in order, compare with history and checksums, apply and record.
- PostgreSQL DDL is transactional: wrap each migration in a transaction and a failure leaves no trace.
- `CREATE INDEX CONCURRENTLY`, `VACUUM`, `CREATE DATABASE` and friends cannot run in a transaction; give them their own file and the tool's no-transaction option.
- New enum values cannot be used in the transaction that adds them.
- Advisory locks stop two app instances from migrating at once and are released automatically when the connection drops.
- Checksums catch edited migrations; never edit an applied file.
- Idempotent forms (`IF NOT EXISTS`, `OR REPLACE`, `DO` blocks) help retries but can hide drift.
- Name constraints and indexes yourself, keep one logical change per file, and review every migration with a checklist.
:::
