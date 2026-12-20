# Zero-Downtime Migrations

:::goals
- Explain why a harmless-looking `ALTER TABLE` can take a whole site down
- Read the lock level of common DDL statements and see them in `pg_locks`
- Tell which changes rewrite the table and which only touch the catalog
- Use `lock_timeout` and retries so a migration never blocks the queue for long
- Apply expand and contract (parallel change) step by step on a real table
- Use the safe recipes: add column, add NOT NULL, add foreign keys and checks with NOT VALID, build indexes concurrently, rename, change type, drop, split a table
- Order migrations and code deploys so both the old and the new code work at every moment
:::

## Why DDL Can Take Your Site Down

:::eli10 Repainting the school corridor
The caretaker wants to repaint the main corridor. To do it, nobody may walk through it. He puts up a sign: "wait here until I'm done". If he paints for one second, nobody notices. If he paints for ten minutes, a crowd builds up at both ends, classes start late and the whole school stops. And here is the sneaky part: even while he is only *waiting* for the last child to leave the corridor so he can start, everyone who arrives has to line up behind him.
:::

Every SQL statement takes **locks** on the tables it touches (Volume 3 Chapter 7 covers them fully). A plain `SELECT` takes the weakest table lock, `ACCESS SHARE`. Most `ALTER TABLE` forms take the strongest, `ACCESS EXCLUSIVE`, which conflicts with **everything**, including plain `SELECT`s.

On a quiet laptop that is invisible: the `ALTER` gets its lock in a microsecond and finishes. On a busy production table, two things can go wrong.

**1. The statement takes a long time while holding the lock.** If the `ALTER` has to rewrite the whole table (for example changing `integer` to `bigint` on 200 million rows), every query on that table waits for the rewrite. Minutes of downtime.

**2. The lock queue.** Even an instant `ALTER` must first *wait* for its lock. If a long-running query (a report, a stuck transaction, an `idle in transaction` session) holds `ACCESS SHARE` on the table, the `ALTER` waits. While it waits in the queue, **every new query on the table queues behind it**, because PostgreSQL grants locks in order and the new queries conflict with the waiting `ACCESS EXCLUSIVE` request.

```text
 Session A (report)       | Session B (migration)     | Sessions C, D, E… (app)
--------------------------+---------------------------+--------------------------
 BEGIN;                   |                           |
 SELECT … FROM orders …;  |                           |
   -- runs for 60 s       |                           |
   -- holds ACCESS SHARE  | ALTER TABLE orders        |
                          |   ADD COLUMN note text;   |
                          |   -- wants ACCESS         |
                          |   -- EXCLUSIVE, waits     | SELECT … FROM orders;
                          |                           |   -- waits behind B!
                          |                           | SELECT …  -- waits
                          |                           | SELECT …  -- waits
 COMMIT;  (after 60 s)    |                           |
                          |   -- gets lock, 1 ms      |
                          |                           |   -- everyone continues
```

The migration itself needed one millisecond. The site was down for a minute. Connection pools fill up, health checks fail, the load balancer marks instances unhealthy. This is the most common way migrations cause outages, and it surprises people because "adding a nullable column is instant".

### The fix: `lock_timeout`

`lock_timeout` limits how long a statement may **wait** for a lock. If it cannot get the lock in time, it fails, leaves the queue, and the app's queries flow again. Then you retry a bit later.

```sql
-- expect: error
SET lock_timeout = '2s';
SHOW lock_timeout;

-- A statement that cannot get its lock in time fails like this (simulated):
DO $$ BEGIN
  RAISE EXCEPTION USING ERRCODE = '55P03',
    MESSAGE = 'canceling statement due to lock timeout';
END $$;
```
```text
 lock_timeout
--------------
 2s
(1 row)

ERROR:  canceling statement due to lock timeout
```

(The browser database has a single session, so the error above is raised by hand with the real error code `55P03`, `lock_not_available`, to show what your migration tool will print.)

Every migration that touches a busy table should start with a lock timeout, and the deploy should retry on `55P03`:

```pgsql
-- first lines of a migration
SET lock_timeout = '3s';         -- give up waiting after 3 seconds
SET statement_timeout = '15min'; -- safety net for the statement itself
ALTER TABLE orders ADD COLUMN note text;
```

```bash
# retry a migration up to 5 times when it times out waiting for a lock
for attempt in 1 2 3 4 5; do
  if npx prisma migrate deploy; then exit 0; fi
  echo "attempt $attempt failed, retrying in $((attempt * 10))s"
  sleep $((attempt * 10))
done
exit 1
```

Before a risky migration, also look for sessions that would block it. Long transactions and `idle in transaction` sessions are the usual culprits:

```sql
SELECT pid, state, now() - xact_start AS xact_age, left(query, 40) AS query
FROM pg_stat_activity
WHERE xact_start < now() - interval '1 minute'
   OR state = 'idle in transaction';
```
```text
 pid | state | xact_age | query
-----+-------+----------+-------
(0 rows)
```

No rows here, because the browser database has only your session. In production this list tells you whom to wait for (or, carefully, cancel with `pg_cancel_backend(pid)`). Setting `idle_in_transaction_session_timeout` for the app role stops forgotten transactions from blocking migrations at all.

## Lock Levels of Common Operations

:::eli10 Different kinds of "keep out" signs
Some signs say "please don't run" (you can still walk through). Some say "no new visitors" (people inside can finish). The strongest says "everybody out, now". Each SQL statement hangs one of these signs on the table. Knowing which sign a statement uses tells you whether the app can keep working while it runs.
:::

You can see which locks a statement takes by running it in a transaction and looking at `pg_locks` before committing. This helper does that for any DDL string, reports the **strongest** lock per table, and then rolls the change back:

```sql
CREATE FUNCTION locks_for(ddl text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  r text;
  strength text[] := ARRAY['AccessShareLock', 'RowShareLock', 'RowExclusiveLock',
    'ShareUpdateExclusiveLock', 'ShareLock', 'ShareRowExclusiveLock',
    'ExclusiveLock', 'AccessExclusiveLock'];
BEGIN
  BEGIN
    EXECUTE ddl;
    SELECT string_agg(relname || ': ' || replace(mode, 'Lock', ''), ', '
                      ORDER BY relname) INTO r
    FROM (SELECT DISTINCT ON (c.relname) c.relname, l.mode
          FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
          WHERE l.pid = pg_backend_pid() AND c.relkind = 'r'
            AND c.relnamespace = 'public'::regnamespace
          ORDER BY c.relname, array_position(strength, l.mode) DESC) s;
    RAISE EXCEPTION 'undo';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'undo' THEN RAISE; END IF;
    RETURN r;   -- the subtransaction is rolled back, so the change is undone
  END;
END $$;

SELECT change, locks_for(ddl) AS strongest_lock FROM (VALUES
  ('add nullable column', 'ALTER TABLE orders ADD COLUMN note text'),
  ('set default', 'ALTER TABLE orders ALTER COLUMN status SET DEFAULT ''new'''),
  ('rename column', 'ALTER TABLE orders RENAME COLUMN status TO state'),
  ('create index', 'CREATE INDEX ON orders (status)'),
  ('add check NOT VALID', 'ALTER TABLE orders ADD CONSTRAINT c CHECK (id > 0) NOT VALID'),
  ('validate constraint', 'ALTER TABLE orders VALIDATE CONSTRAINT orders_status_check'),
  ('add FK NOT VALID', 'ALTER TABLE orders ADD FOREIGN KEY (customer_id)
                        REFERENCES customers NOT VALID'),
  ('set statistics', 'ALTER TABLE orders ALTER COLUMN status SET STATISTICS 500')
) AS v(change, ddl);
```
```text
       change        |                     strongest_lock
---------------------+---------------------------------------------------------
 add nullable column | orders: AccessExclusive
 set default         | orders: AccessExclusive
 rename column       | orders: AccessExclusive
 create index        | orders: Share
 add check NOT VALID | orders: AccessExclusive
 validate constraint | orders: ShareUpdateExclusive
 add FK NOT VALID    | customers: ShareRowExclusive, orders: ShareRowExclusive
 set statistics      | orders: ShareUpdateExclusive
(8 rows)
```

`CREATE INDEX CONCURRENTLY` cannot run inside the helper (it refuses transactions), but it takes `SHARE UPDATE EXCLUSIVE`, the same "polite" level as `VALIDATE CONSTRAINT`.

What the lock modes mean for your app:

| Lock | Taken by | Blocks reads? | Blocks writes? |
|---|---|---|---|
| `ACCESS EXCLUSIVE` | most `ALTER TABLE`, `DROP`, `TRUNCATE`, `VACUUM FULL` | **Yes** | **Yes** |
| `SHARE ROW EXCLUSIVE` | `ADD FOREIGN KEY`, `CREATE TRIGGER` | No | Yes |
| `SHARE` | `CREATE INDEX` (non-concurrent) | No | **Yes**, for the whole build |
| `SHARE UPDATE EXCLUSIVE` | `VALIDATE CONSTRAINT`, `CREATE INDEX CONCURRENTLY`, `VACUUM`, `ANALYZE`, `SET STATISTICS` | No | No |

The rule of thumb: `ACCESS EXCLUSIVE` is fine **only if it is held for milliseconds**. Anything slow must run under `SHARE UPDATE EXCLUSIVE` or weaker.

### Rewrite or metadata only?

The second question for every `ALTER` is: does it **rewrite** the table (copy every row into a new file), or only change the catalog? A rewrite holds `ACCESS EXCLUSIVE` for as long as copying the table takes. You can detect a rewrite because the table's file number (`relfilenode`) changes:

```sql
CREATE FUNCTION rewrites(tbl regclass, ddl text) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE before oid := pg_relation_filenode(tbl); changed boolean;
BEGIN
  BEGIN
    EXECUTE ddl;
    changed := pg_relation_filenode(tbl) IS DISTINCT FROM before;
    RAISE EXCEPTION 'undo';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'undo' THEN RAISE; END IF;
    RETURN changed;
  END;
END $$;

ALTER TABLE customers ADD COLUMN nick varchar(50);

SELECT change, rewrites('customers', ddl) AS rewrites_table FROM (VALUES
  ('constant default', 'ALTER TABLE customers ADD COLUMN points int NOT NULL DEFAULT 0'),
  ('now() default', 'ALTER TABLE customers ADD COLUMN seen timestamptz DEFAULT now()'),
  ('clock_timestamp() default',
   'ALTER TABLE customers ADD COLUMN seen timestamptz DEFAULT clock_timestamp()'),
  ('gen_random_uuid() default',
   'ALTER TABLE customers ADD COLUMN token uuid DEFAULT gen_random_uuid()'),
  ('integer -> bigint', 'ALTER TABLE customers ALTER COLUMN id TYPE bigint'),
  ('varchar(50) -> varchar(100)',
   'ALTER TABLE customers ALTER COLUMN nick TYPE varchar(100)'),
  ('varchar(50) -> text', 'ALTER TABLE customers ALTER COLUMN nick TYPE text'),
  ('date -> timestamptz', 'ALTER TABLE customers ALTER COLUMN joined_on TYPE timestamptz'),
  ('drop column', 'ALTER TABLE customers DROP COLUMN city')
) AS v(change, ddl);
```
```text
           change            | rewrites_table
-----------------------------+----------------
 constant default            | f
 now() default               | f
 clock_timestamp() default   | t
 gen_random_uuid() default   | t
 integer -> bigint           | t
 varchar(50) -> varchar(100) | f
 varchar(50) -> text         | f
 date -> timestamptz         | t
 drop column                 | f
(9 rows)
```

What to learn from this:

- **Adding a column with a constant default is instant** since PostgreSQL 11 (`now()` counts as constant here: it is evaluated once for the statement). PostgreSQL stores the default in the catalog as a "missing value" and returns it for old rows without touching them.
- A **volatile** default (`clock_timestamp()`, `gen_random_uuid()`, `random()`) must compute a different value per row, so it rewrites the table.
- **Changing a type** usually rewrites: `integer → bigint`, `date → timestamptz`. Exceptions that are metadata only: increasing a `varchar(n)` limit, `varchar → text`, removing a `numeric` precision limit.
- **Dropping a column** is metadata only: the column is hidden and its space reclaimed by later updates and vacuum.

You can see the stored "missing value" for a fast default:

```sql
ALTER TABLE customers ADD COLUMN points integer NOT NULL DEFAULT 0;
SELECT attname, atthasmissing, attmissingval
FROM pg_attribute
WHERE attrelid = 'customers'::regclass AND attname = 'points';
```
```text
 attname | atthasmissing | attmissingval
---------+---------------+---------------
 points  | t             | {0}
(1 row)
```

## Expand and Contract

:::eli10 Building a new bridge before closing the old one
A town wants to replace an old bridge. It does not close the old bridge and then start building, leaving everyone stranded for a year. It builds the new bridge next to the old one, lets cars use both for a while, moves all traffic to the new one, and only then knocks the old one down. Nobody is ever stuck.
:::

Most real schema changes cannot be made safe with one clever statement, because **two versions of your app run at the same time** during a deploy (rolling deploys, several pods, serverless instances warming up, background workers deployed separately). Old code and new code must both work against the schema at every moment.

**Expand and contract** (also called **parallel change**) splits a breaking change into steps that are each backward compatible:

```mermaid
flowchart LR
  A["1. Expand: add the new structure"] --> B["2. Dual write: app or trigger writes both"]
  B --> C["3. Backfill old rows"]
  C --> D["4. Switch reads to the new structure"]
  D --> E["5. Stop writing the old structure"]
  E --> F["6. Contract: drop the old structure"]
```

| Step | Schema | Code | Safe to roll back the code? |
|---|---|---|---|
| 1. Expand | add `town` (nullable) | unchanged | Yes |
| 2. Dual write | sync trigger, or code writes both | writes `city` and `town` | Yes |
| 3. Backfill | copy `city` → `town` in batches | unchanged | Yes |
| 4. Switch reads | unchanged | reads `town` | Yes (old code still works) |
| 5. Stop old writes | unchanged | writes only `town` | Yes, if the trigger still syncs |
| 6. Contract | drop trigger and `city` | unchanged | **No**: old code would break |

Each step is a separate deploy (or at least a separate migration). It is slower, but at every point you can stop, roll back the code, and nothing breaks.

### Expand and contract in action: renaming a column

`ALTER TABLE ... RENAME COLUMN` is instant, but the moment it commits, every running instance of the old code that says `city` starts failing. Here is the safe version, renaming `customers.city` to `town`, run on the shop data. A trigger keeps the two columns in sync, so old code (writing `city`) and new code (writing `town`) can run at the same time:

```sql
-- Migration 1 (expand): new column + two-way sync trigger
ALTER TABLE customers ADD COLUMN town text;

CREATE FUNCTION customers_sync_town() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.town := coalesce(NEW.town, NEW.city);
    NEW.city := coalesce(NEW.city, NEW.town);
  ELSIF NEW.city IS DISTINCT FROM OLD.city THEN
    NEW.town := NEW.city;           -- old code changed city
  ELSIF NEW.town IS DISTINCT FROM OLD.town THEN
    NEW.city := NEW.town;           -- new code changed town
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER customers_sync_town BEFORE INSERT OR UPDATE ON customers
FOR EACH ROW EXECUTE FUNCTION customers_sync_town();

-- Migration 2 (backfill existing rows; batch it on big tables, Chapter 6)
UPDATE customers SET town = city WHERE town IS DISTINCT FROM city;

-- Old code and new code running side by side:
INSERT INTO customers (name, email, city, country, joined_on)
VALUES ('Old App User', 'old@example.com', 'Lisbon', 'Portugal', '2026-03-01');
INSERT INTO customers (name, email, town, country, joined_on)
VALUES ('New App User', 'new@example.com', 'Porto', 'Portugal', '2026-03-01');
UPDATE customers SET city = 'Paris' WHERE name = 'Ben Carter';     -- old code
UPDATE customers SET town = 'Madrid' WHERE name = 'Chen Wei';      -- new code

SELECT name, city, town FROM customers
WHERE name IN ('Old App User', 'New App User', 'Ben Carter', 'Chen Wei')
ORDER BY name;
```
```text
     name     |  city  |  town
--------------+--------+--------
 Ben Carter   | Paris  | Paris
 Chen Wei     | Madrid | Madrid
 New App User | Porto  | Porto
 Old App User | Lisbon | Lisbon
(4 rows)
```

Every row has matching `city` and `town`, whichever version wrote it. Once all code reads and writes only `town` (and you have waited long enough that no old instance is left), the contract migration removes the old structure:

```sql
ALTER TABLE customers ADD COLUMN town text;
UPDATE customers SET town = city;

-- Migration 3 (contract), shipped in a later release
BEGIN;
SET LOCAL lock_timeout = '3s';
ALTER TABLE customers DROP COLUMN city;
COMMIT;

SELECT column_name FROM information_schema.columns
WHERE table_name = 'customers' ORDER BY ordinal_position;
```
```text
 column_name
-------------
 id
 name
 email
 country
 joined_on
 town
(6 rows)
```

(In the real contract migration you would also `DROP TRIGGER customers_sync_town ON customers` and `DROP FUNCTION customers_sync_town()`.)

:::tip A shortcut for renames: rename plus a view
For a table rename there is a lighter trick: rename the table and create a view with the old name (`ALTER TABLE customers RENAME TO clients; CREATE VIEW customers AS SELECT * FROM clients;`). Simple views are automatically updatable, so old code keeps working through the view while new code uses the new name. Drop the view in the contract step. Both statements are quick and can run in one transaction.
:::

## Safe Recipes

:::eli10 A cookbook for surgery
Doctors do not invent a new way to take out an appendix every time. They follow a recipe that is known to be safe. These are the known-safe recipes for the changes you will make most often.
:::

### Add a column

| What you want | Safe? | How |
|---|---|---|
| Nullable column, no default | Yes | `ADD COLUMN note text` (instant, brief `ACCESS EXCLUSIVE`) |
| Column with a constant default | Yes (PG 11+) | `ADD COLUMN points int NOT NULL DEFAULT 0` (instant) |
| Column with a volatile default | No, rewrites | Add nullable, backfill in batches, then set the default for new rows |
| `NOT NULL` column without default | Fails on non-empty tables | Add nullable, backfill, then add NOT NULL safely (next recipe) |

Always with `SET lock_timeout`.

### Add NOT NULL to an existing column

`ALTER COLUMN ... SET NOT NULL` must check every row, and it holds `ACCESS EXCLUSIVE` while it scans. On a big table that is a long lock. The safe recipe proves "no NULLs" **without** the strong lock first, using a `CHECK` constraint that is added `NOT VALID` and validated separately:

```sql
-- Products #20 has no category; backfill it first (Chapter 6 for big tables)
UPDATE products SET category_id = 1 WHERE category_id IS NULL;

-- Step 1: add the rule for NEW rows only. Instant, no scan.
ALTER TABLE products ADD CONSTRAINT products_category_check
  CHECK (category_id IS NOT NULL) NOT VALID;

-- Step 2: check existing rows. Scans, but only takes SHARE UPDATE EXCLUSIVE.
BEGIN;
ALTER TABLE products VALIDATE CONSTRAINT products_category_check;
SELECT mode FROM pg_locks
WHERE relation = 'products'::regclass AND pid = pg_backend_pid();
COMMIT;

-- Step 3: SET NOT NULL sees the validated CHECK and skips the full scan (PG 12+)
ALTER TABLE products ALTER COLUMN category_id SET NOT NULL;

-- Step 4: the CHECK is now redundant
ALTER TABLE products DROP CONSTRAINT products_category_check;

SELECT is_nullable FROM information_schema.columns
WHERE table_name = 'products' AND column_name = 'category_id';
```
```text
UPDATE 1

ALTER TABLE

BEGIN

ALTER TABLE

           mode
--------------------------
 ShareUpdateExclusiveLock
(1 row)

COMMIT

ALTER TABLE

ALTER TABLE

 is_nullable
-------------
 NO
(1 row)
```

`VALIDATE CONSTRAINT` scans the table while reads **and writes** continue. Step 3 still takes `ACCESS EXCLUSIVE`, but only for a moment, because PostgreSQL trusts the validated `CHECK` instead of scanning.

:::note PostgreSQL 18: NOT NULL ... NOT VALID directly
PostgreSQL 18 lets you add a `NOT NULL` constraint as `NOT VALID` and validate it later, without the `CHECK` detour: `ALTER TABLE products ADD CONSTRAINT products_category_id_not_null NOT NULL category_id NOT VALID;` then `ALTER TABLE products VALIDATE CONSTRAINT products_category_id_not_null;`. On PostgreSQL 12 to 17, use the CHECK recipe above.
:::

New rows are protected from the moment step 1 commits: an insert with a NULL category fails even though old rows have not been checked yet:

```sql
-- expect: error
ALTER TABLE products ADD CONSTRAINT products_category_check
  CHECK (category_id IS NOT NULL) NOT VALID;

-- old rows are not checked (Smart Watch still has NULL), but new rows are:
INSERT INTO products (name, price, stock, added_on)
VALUES ('Box', 9.99, 5, '2026-03-01');

SELECT count(*) AS old_rows_with_null FROM products WHERE category_id IS NULL;
```
```text
ERROR:  new row for relation "products" violates check constraint "products_category_check"
DETAIL:  Failing row contains (21, Box, null, 9.99, 5, 2026-03-01).

 old_rows_with_null
--------------------
                  1
(1 row)
```

### Add a foreign key

`ADD FOREIGN KEY` checks every existing row against the referenced table, holding `SHARE ROW EXCLUSIVE` (which blocks writes) on **both** tables. Split it the same way:

```sql
CREATE TABLE coupons (code text PRIMARY KEY);
INSERT INTO coupons VALUES ('WELCOME10');
ALTER TABLE orders ADD COLUMN coupon_code text;

-- Step 1: instant; enforced for new and updated rows from now on
ALTER TABLE orders ADD CONSTRAINT orders_coupon_code_fkey
  FOREIGN KEY (coupon_code) REFERENCES coupons (code) NOT VALID;

-- Step 2: check old rows without blocking writes
BEGIN;
ALTER TABLE orders VALIDATE CONSTRAINT orders_coupon_code_fkey;
SELECT relation::regclass AS locked_table, mode FROM pg_locks
WHERE pid = pg_backend_pid() AND relation IN ('orders'::regclass, 'coupons'::regclass)
ORDER BY 1, 2;
COMMIT;

SELECT conname, convalidated FROM pg_constraint WHERE conname = 'orders_coupon_code_fkey';
```
```text
 locked_table |           mode
--------------+--------------------------
 orders       | AccessShareLock
 orders       | ShareUpdateExclusiveLock
 coupons      | AccessShareLock
 coupons      | RowShareLock
(4 rows)

COMMIT

         conname         | convalidated
-------------------------+--------------
 orders_coupon_code_fkey | t
(1 row)
```

During validation the strongest locks are `SHARE UPDATE EXCLUSIVE` on `orders` and `ROW SHARE` on `coupons` (the `ACCESS SHARE` rows come from reading the data): the shop keeps taking orders. The same `NOT VALID` + `VALIDATE` pattern works for any `CHECK` constraint.

### Create an index

A normal `CREATE INDEX` holds `SHARE` on the table for the whole build: reads work, **writes wait**. On a large table that can be minutes. Use `CONCURRENTLY`, which builds the index in several passes without blocking writes (it is slower and cannot run in a transaction, Chapter 2):

```sql
CREATE INDEX CONCURRENTLY orders_ordered_at_idx ON orders (ordered_at);

SELECT c.relname AS index_name, i.indisvalid AS valid
FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
WHERE i.indrelid = 'orders'::regclass ORDER BY 1;
```
```text
      index_name       | valid
-----------------------+-------
 orders_ordered_at_idx | t
 orders_pkey           | t
(2 rows)
```

If a concurrent build fails, it leaves an **invalid** index behind. A unique index on data with duplicates shows it:

```sql
-- expect: error
CREATE TABLE coupons_import (code text);
INSERT INTO coupons_import VALUES ('SPRING'), ('SPRING'), ('SUMMER');

CREATE UNIQUE INDEX CONCURRENTLY coupons_import_code_key ON coupons_import (code);

SELECT indexrelid::regclass AS index_name, indisvalid AS valid
FROM pg_index WHERE indrelid = 'coupons_import'::regclass;

-- The cleanup before retrying
DROP INDEX CONCURRENTLY coupons_import_code_key;
SELECT count(*) AS indexes_left FROM pg_index WHERE indrelid = 'coupons_import'::regclass;
```
```text
INSERT 0 3

ERROR:  could not create unique index "coupons_import_code_key"
DETAIL:  Key (code)=(SPRING) is duplicated.

       index_name        | valid
-------------------------+-------
 coupons_import_code_key | f
(1 row)

DROP INDEX

 indexes_left
--------------
            0
(1 row)
```

An invalid index is never used for reads but **is** maintained on every write, and `IF NOT EXISTS` would skip over it. Always check `indisvalid` after a failed concurrent build. This query finds them across the database:

```pgsql
SELECT indexrelid::regclass AS invalid_index, indrelid::regclass AS on_table
FROM pg_index WHERE NOT indisvalid;
```

**Unique constraints and primary keys** use the same trick: build a unique index concurrently, then attach it as a constraint, which is instant:

```sql
CREATE UNIQUE INDEX CONCURRENTLY products_name_key ON products (name);
ALTER TABLE products ADD CONSTRAINT products_name_key UNIQUE USING INDEX products_name_key;
SELECT conname, contype FROM pg_constraint WHERE conname = 'products_name_key';
```
```text
      conname      | contype
-------------------+---------
 products_name_key | u
(1 row)
```

### Rename a column or table

Use expand and contract (above) or, for tables, rename plus a compatibility view. Never a bare `RENAME` while old code is running.

### Change a column's type

Some changes are metadata only (bigger `varchar`, `varchar → text`). For the rest, such as `integer → bigint` on a large table, a direct `ALTER COLUMN ... TYPE` rewrites the table under `ACCESS EXCLUSIVE`. The expand and contract version:

```pgsql
-- 1. Expand: new column, kept in sync by a trigger for new writes
ALTER TABLE orders ADD COLUMN customer_id_new bigint;
CREATE FUNCTION orders_sync_customer_id() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.customer_id_new := NEW.customer_id; RETURN NEW; END $$;
CREATE TRIGGER orders_sync_customer_id BEFORE INSERT OR UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION orders_sync_customer_id();

-- 2. Backfill old rows in batches (Chapter 6)

-- 3. Prove it is complete without a long lock
ALTER TABLE orders ADD CONSTRAINT orders_customer_id_new_not_null
  CHECK (customer_id_new IS NOT NULL) NOT VALID;
ALTER TABLE orders VALIDATE CONSTRAINT orders_customer_id_new_not_null;
CREATE INDEX CONCURRENTLY orders_customer_id_new_idx ON orders (customer_id_new);

-- 4. Swap in one short transaction
BEGIN;
SET LOCAL lock_timeout = '3s';
ALTER TABLE orders RENAME COLUMN customer_id TO customer_id_old;
ALTER TABLE orders RENAME COLUMN customer_id_new TO customer_id;
DROP TRIGGER orders_sync_customer_id ON orders;
COMMIT;

-- 5. Contract later: drop customer_id_old (and move FKs, defaults, sequences)
```

Converting a primary key (with its sequence and every referencing foreign key) is the hardest version of this; Chapter 14 walks through it as a full project.

### Drop a column

`DROP COLUMN` is metadata only and quick, but it breaks any code still using the column, including code that does not mention it explicitly:

- ORMs that list every known column in `SELECT` and `INSERT` (Prisma, Drizzle, TypeORM, Active Record) fail on a missing column.
- Prepared statements and cached plans that used `SELECT *` can error after the table changes.

So the order is: **first** deploy code that no longer reads or writes the column (remove it from the Prisma or Drizzle schema, or use Rails' `ignored_columns`), **then** drop it in a later migration:

```sql
-- Release N: code stops using customers.country (no schema change)
-- Release N+1: the migration
BEGIN;
SET LOCAL lock_timeout = '3s';
ALTER TABLE customers DROP COLUMN country;
COMMIT;
SELECT count(*) AS country_columns FROM information_schema.columns
WHERE table_name = 'customers' AND column_name = 'country';
```
```text
 country_columns
-----------------
               0
(1 row)
```

### Drop a table or an index

Drop tables only after the code stopped using them for a full release; consider renaming first (`orders_archive_to_delete_2026_04`) so a mistake is a quick rename back instead of a restore. Drop indexes with `DROP INDEX CONCURRENTLY` on busy tables.

### Split a table

Moving columns into a new table (for example `customers` → `customers` + `customer_addresses`) is expand and contract at table level:

1. Create the new table (expand).
2. Dual write: the app writes both places, or a trigger copies changes.
3. Backfill existing rows in batches and verify counts (Chapter 6).
4. Switch reads to the new table, behind a feature flag if possible.
5. Stop writing the old columns.
6. Drop the old columns (contract).

Chapter 14 has a complete worked example of splitting `users` into `users` + `profiles`.

## Deploy Ordering

:::eli10 Moving house with the kids at school
If you move house while the kids are at school, they must be able to get home either way: the old address must still work until they know the new one. You do not hand back the old keys until everyone has learned the new route.
:::

During a deploy, the database is shared by old and new code. The question for every change is: **does the migration run before or after the new code goes live?**

| Change | Run the migration | Why |
|---|---|---|
| Add a table, nullable column, or column with a default | **Before** the code deploy | Old code ignores what it does not know |
| Add an index | Before (concurrently) | Old and new code both benefit |
| Add a constraint (`CHECK`, FK, `NOT NULL`) | **After** all code always satisfies it | Old code might still write rows that violate it |
| Drop a column or table | **After** a release in which no code uses it | Old code would fail on the missing column |
| Rename or change type | Never in one step: expand and contract over several releases | Old code uses the old shape |

Most pipelines run `migrate deploy` (or equivalent) **before** starting the new code. That works automatically for additive changes. For destructive changes, it means the drop must be a **separate, later** release. Teams often keep two kinds of migrations: "pre-deploy" (additive) and "post-deploy" (cleanup), and some tools support this split directly (for example, GitLab's post-deployment migrations).

:::warning "Our deploy is atomic" is rarely true
Even a single server restarts gradually, background job workers often deploy separately, and a rollback brings old code back after the migration ran. Design every migration so that **the previous version of the code** works against the **new schema**. If it cannot, you need expand and contract.
:::

### Tools that catch unsafe migrations

You do not have to remember all of this alone. Linters read migrations and flag dangerous statements before they ship (Chapter 8 shows how to run them in CI):

- **squawk** lints PostgreSQL SQL files: missing `CONCURRENTLY`, `ADD COLUMN ... DEFAULT` on old versions, `SET NOT NULL`, foreign keys without `NOT VALID`, renames, type changes, missing `lock_timeout`.
- **strong_migrations** (Rails) and **django-pg-zero-downtime-migrations** for those frameworks.
- **Atlas** `migrate lint` analyses destructive and locking changes.

## Practice

:::question Q1. A migration only adds a nullable column, which is instant. How can it still cause an outage?
**Answer:** It needs an `ACCESS EXCLUSIVE` lock. If a long query or an idle-in-transaction session holds any lock on the table, the `ALTER` waits, and every new query on that table queues behind the waiting `ALTER`. The site stalls for as long as the blocker runs. `SET lock_timeout` makes the `ALTER` give up quickly so the queue drains; then retry.
:::

:::question Q2. Which of these rewrite the table on PostgreSQL 11+? (a) `ADD COLUMN flag boolean NOT NULL DEFAULT false` (b) `ADD COLUMN id2 uuid DEFAULT gen_random_uuid()` (c) `ALTER COLUMN amount TYPE bigint` (from integer) (d) `ALTER COLUMN title TYPE text` (from varchar(200))
**Answer:** (b) and (c). A constant default (a) is stored as a "missing value" in the catalog. A volatile default (b) needs a different value per row. `integer → bigint` (c) changes the storage format. `varchar → text` (d) is binary compatible, so metadata only.
:::

:::question Q3. Why is `ADD CONSTRAINT ... NOT VALID` followed by `VALIDATE CONSTRAINT` safer than adding the constraint in one step?
**Answer:** Adding a validated constraint scans the table while holding a lock that blocks writes (`ACCESS EXCLUSIVE` for checks, `SHARE ROW EXCLUSIVE` for foreign keys). `NOT VALID` adds it instantly and enforces it only for new and changed rows. `VALIDATE` then scans existing rows under `SHARE UPDATE EXCLUSIVE`, which does not block reads or writes.
:::

:::question Q4. What does this return?
```sql
ALTER TABLE orders ADD CONSTRAINT orders_id_positive CHECK (id > 0) NOT VALID;
SELECT conname, convalidated FROM pg_constraint WHERE conname = 'orders_id_positive';
```
```text
      conname       | convalidated
--------------------+--------------
 orders_id_positive | f
(1 row)
```
**Answer:** One row with `convalidated = f`. The constraint exists and is enforced for new rows, but PostgreSQL has not yet verified the old rows. After `VALIDATE CONSTRAINT` it becomes `t`.
:::

:::question Q5. A `CREATE INDEX CONCURRENTLY` migration failed half way. What is left in the database, and what must you do before retrying?
**Answer:** An index marked invalid (`pg_index.indisvalid = false`). It is not used by queries but slows every write, and `CREATE INDEX CONCURRENTLY IF NOT EXISTS` would skip it because the name exists. Drop it with `DROP INDEX CONCURRENTLY`, fix the cause (for example duplicates for a unique index), and run the migration again.
:::

:::question Q6. In expand and contract, which step cannot be undone by rolling back the code, and why?
**Answer:** The contract step (dropping the old column, table or trigger). Before it, the old structure still exists and is kept in sync, so old code can come back at any time. After it, old code would reference something that no longer exists, and the data in it is gone.
:::

:::question Q7. Should a migration that adds `CHECK (price > 0)` run before or after the code deploy that stops creating free products?
**Answer:** After. If it runs before, old code that still inserts products with price 0 starts failing. Deploy the code first, clean up existing rows, then add the constraint (with `NOT VALID` + `VALIDATE` on a big table).
:::

:::exercise Make products.stock safely NOT NULL with a minimum
The warehouse team wants every product to have `stock >= 0` and never NULL, and also a new `reorder_level integer` column that must be NOT NULL with a default of 5. The table is large and busy. Write the migrations so no step holds an `ACCESS EXCLUSIVE` lock for longer than a moment, and verify the final state.

**Solution**

```sql
-- Migration 1: constant default, instant on PG 11+
SET lock_timeout = '3s';
ALTER TABLE products ADD COLUMN reorder_level integer NOT NULL DEFAULT 5;

-- Migration 2: stock is already NOT NULL in the sample; add the rule as NOT VALID...
ALTER TABLE products ADD CONSTRAINT products_stock_nonnegative
  CHECK (stock >= 0) NOT VALID;

-- Migration 3: ...and validate without blocking writes
ALTER TABLE products VALIDATE CONSTRAINT products_stock_nonnegative;

SELECT conname, convalidated FROM pg_constraint
WHERE conrelid = 'products'::regclass AND conname = 'products_stock_nonnegative';
SELECT count(*) AS rows_with_default FROM products WHERE reorder_level = 5;
```
```text
          conname           | convalidated
----------------------------+--------------
 products_stock_nonnegative | t
(1 row)

 rows_with_default
-------------------
                20
(1 row)
```

Adding a column with a constant default does not rewrite the table. The check is added instantly and validated under `SHARE UPDATE EXCLUSIVE`. (The sample table already has an unnamed `stock >= 0` check, so in real life you would notice that in review and skip migrations 2 and 3: reviewing the existing schema is part of the job.)
:::

:::exercise Plan a column rename across releases
The `employees.title` column should become `job_title`. The API runs on 6 pods with rolling deploys and a separate worker fleet. Write the release plan (what ships in each release, schema and code), then run the expand step with the sync trigger and prove that writes through either name stay in sync.

**Solution**

```text
Release 1  migration: add job_title + sync trigger + backfill
           code:      unchanged
Release 2  migration: none
           code:      reads and writes job_title
Release 3  migration: drop trigger, drop title
           code:      unchanged
           (only after every pod and worker runs Release 2 code)
```

```sql
ALTER TABLE employees ADD COLUMN job_title text;

CREATE FUNCTION employees_sync_job_title() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.job_title := coalesce(NEW.job_title, NEW.title);
    NEW.title := coalesce(NEW.title, NEW.job_title);
  ELSIF NEW.title IS DISTINCT FROM OLD.title THEN
    NEW.job_title := NEW.title;
  ELSIF NEW.job_title IS DISTINCT FROM OLD.job_title THEN
    NEW.title := NEW.job_title;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER employees_sync_job_title BEFORE INSERT OR UPDATE ON employees
FOR EACH ROW EXECUTE FUNCTION employees_sync_job_title();

UPDATE employees SET job_title = title WHERE job_title IS DISTINCT FROM title;

UPDATE employees SET title = 'Chief Executive' WHERE id = 1;       -- old code
UPDATE employees SET job_title = 'Staff Engineer' WHERE id = 2;    -- new code

SELECT id, title, job_title FROM employees WHERE id IN (1, 2) ORDER BY id;
```
```text
 id |      title      |    job_title
----+-----------------+-----------------
  1 | Chief Executive | Chief Executive
  2 | Staff Engineer  | Staff Engineer
(2 rows)
```

Both columns match no matter which code version wrote. Release 3's contract migration is the only irreversible step, and it ships only when nothing uses `title` any more.
:::

:::exercise Review a dangerous migration
A pull request contains this migration for the busy `orders` table. List every problem and rewrite it safely.

```pgsql
ALTER TABLE orders ADD COLUMN tracking_code text NOT NULL;
CREATE INDEX orders_tracking_code_idx ON orders (tracking_code);
ALTER TABLE orders ADD CONSTRAINT orders_customer_fk
  FOREIGN KEY (customer_id) REFERENCES customers (id);
ALTER TABLE orders RENAME COLUMN shipped_at TO dispatched_at;
```

**Solution**

Problems: (1) `NOT NULL` without a default fails on a non-empty table (and must be backfilled first). (2) A plain `CREATE INDEX` blocks writes for the whole build. (3) The foreign key is validated immediately, blocking writes on both tables. (4) The rename breaks all running code that uses `shipped_at`. (5) No `lock_timeout`. (6) Several unrelated changes in one migration.

```pgsql
-- 001_add_orders_tracking_code.sql
SET lock_timeout = '3s';
ALTER TABLE orders ADD COLUMN tracking_code text;   -- nullable; backfill later

-- 002_index_orders_tracking_code.sql   (no transaction)
CREATE INDEX CONCURRENTLY orders_tracking_code_idx ON orders (tracking_code);

-- 003_add_orders_customer_fk.sql
SET lock_timeout = '3s';
ALTER TABLE orders ADD CONSTRAINT orders_customer_fk
  FOREIGN KEY (customer_id) REFERENCES customers (id) NOT VALID;

-- 004_validate_orders_customer_fk.sql
ALTER TABLE orders VALIDATE CONSTRAINT orders_customer_fk;

-- shipped_at -> dispatched_at: expand and contract over three releases;
-- NOT NULL on tracking_code: after backfill, CHECK NOT VALID + VALIDATE + SET NOT NULL.
```
:::

:::remember
- Most `ALTER TABLE` forms take `ACCESS EXCLUSIVE`, which blocks even reads; it is safe only if held for milliseconds.
- The lock queue turns a waiting migration into an outage; always `SET lock_timeout` and retry.
- Know which operations rewrite the table: constant defaults are instant (PG 11+), volatile defaults and most type changes rewrite.
- Add constraints `NOT VALID`, then `VALIDATE CONSTRAINT` under a weak lock; use a validated `CHECK` to make `SET NOT NULL` instant (or `NOT NULL ... NOT VALID` on PG 18).
- Build indexes with `CREATE INDEX CONCURRENTLY`, check `indisvalid` after failures, and attach unique indexes with `USING INDEX`.
- Renames, type changes, splits and drops use expand and contract: add, dual write, backfill, switch reads, stop old writes, then drop.
- Old and new code run at the same time: additive migrations go before the code deploy, destructive ones in a later release.
- Let linters (squawk, strong_migrations, Atlas) catch unsafe statements in CI.
:::
