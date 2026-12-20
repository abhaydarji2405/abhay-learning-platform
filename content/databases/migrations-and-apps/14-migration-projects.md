# Migration Projects and Problem Statements

:::goals
- Plan a real schema change end to end: risks, expand/contract phases, migration files, backfill, verification and rollback
- Rename a column on a busy table without breaking old or new app versions
- Convert an `integer` primary key to `bigint` before it overflows, including foreign keys and the identity sequence
- Split one table into two (customers and customer profiles) with dual writes and verification queries
- Move a single-tenant app to multi-tenant with `tenant_id`, composite foreign keys and row-level security
- Remove a column safely, including the hidden dependencies that make `DROP COLUMN` fail or break inserts
- Simulate every step on the shop database and prove the result with SQL
:::

This chapter puts the whole volume to work. Each project is a problem statement you are likely
to meet in a real product, solved the way an experienced team would solve it: small reversible
steps, each one safe to deploy while users keep clicking. Every project follows the same shape:

1. **The situation**: what the business needs and why it is hard.
2. **Risks**: what can go wrong, in order of how badly it hurts.
3. **The plan**: expand and contract phases, with the app change that goes with each.
4. **Migration files**: the SQL, as you would commit it.
5. **Backfill**: moving existing data in batches.
6. **Verification**: queries that prove the data is right before you take the next step.
7. **Rollback plan**: what to do at each phase if something goes wrong.
8. **A runnable simulation** on the shop database, so you can watch it work.

The techniques come from earlier chapters: lock levels and expand/contract (chapter 5),
backfills (chapter 6), rollbacks (chapter 7), pipelines (chapter 8), testing (chapter 12). Here
they come together.

:::eli10 Rebuilding a bridge while cars drive over it
You cannot close the only bridge into town for a month. So engineers build a new lane next to
the old one, let cars use both for a while, move all the traffic to the new lane, and only then
take the old lane apart. At every moment, cars can cross. Every project in this chapter is a
bridge rebuild: add the new thing, run old and new side by side, switch over, then remove the
old thing.
:::

## The Shared Toolkit

Three pieces appear in every project, so here they are once.

### 1. Short locks with lock_timeout and retries

Every DDL statement on a busy table runs with a `lock_timeout`, so it gives up instead of
queueing behind a long query and blocking everyone behind itself (chapter 5). The migration
runner retries a few times with a pause:

```pgsql
-- At the top of every migration that touches a busy table
SET lock_timeout = '3s';
SET statement_timeout = '15min';   -- for steps like VALIDATE that scan but do not block
```

```ts
// scripts/with-lock-retry.ts: retry a migration step that hit lock_timeout (55P03)
export async function withLockRetry(run: () => Promise<void>, attempts = 10) {
  for (let i = 1; ; i++) {
    try {
      return await run();
    } catch (err) {
      if ((err as { code?: string }).code !== "55P03" || i >= attempts) throw err;
      console.log(`lock_timeout hit, retry ${i}/${attempts} in ${i * 2}s`);
      await new Promise((r) => setTimeout(r, i * 2000));
    }
  }
}
```

### 2. A batched backfill procedure

Backfills update existing rows in small batches, each in its **own transaction**, so locks are
short, replicas keep up, and progress survives a crash (chapter 6). A procedure can `COMMIT`
between batches (PostgreSQL 11+, when called outside an explicit transaction):

```pgsql
CREATE PROCEDURE backfill(batch_size int, pause interval DEFAULT '50 milliseconds')
LANGUAGE plpgsql AS $$
DECLARE last_id bigint := 0; max_id bigint; n bigint;
BEGIN
  SELECT max(id) INTO max_id FROM big_table;
  WHILE last_id < max_id LOOP
    UPDATE big_table SET new_col = old_col
    WHERE id > last_id AND id <= last_id + batch_size AND new_col IS NULL;
    GET DIAGNOSTICS n = ROW_COUNT;
    RAISE NOTICE 'ids % to %: % rows', last_id + 1, last_id + batch_size, n;
    last_id := last_id + batch_size;
    COMMIT;
    PERFORM pg_sleep(extract(epoch FROM pause));
  END LOOP;
END $$;
```

### 3. Verification before every contract step

Never drop anything until a query proves the new structure holds the same data as the old one.
The universal check is "count the rows where old and new disagree" and expect zero:

```pgsql
SELECT count(*) FILTER (WHERE new_col IS DISTINCT FROM old_col) AS mismatches,
       count(*) FILTER (WHERE new_col IS NULL)                  AS missing
FROM big_table;
```

`IS DISTINCT FROM` treats two NULLs as equal and a NULL versus a value as different, which is
exactly what "same data" means.

### The release train

Each project ships as several small releases. Migrations run **before** the app rollout in the
same release (chapter 8), and contract migrations always wait for a **later** release:

```mermaid
flowchart LR
  E["Release 1: expand schema"] --> D["Release 2: dual write and backfill"]
  D --> S["Release 3: switch reads"]
  S --> X["Release 4: stop old writes"]
  X --> C["Release 5: contract schema"]
```

Small projects merge some steps; big ones split them further. The rule that never changes: at
every point, the **currently deployed** app version and the **previous** one both work with the
schema.

## Project 1: Rename a Column on a Busy Table

### The situation

The product team renamed "join date" to "sign-up date" everywhere in the UI, and the API now
says `signedUpOn`. The `customers.joined_on` column should become `signed_up_on` so the code and
the database speak the same language. `customers` is read on every page load and written on
every sign-up.

### Risks

- `ALTER TABLE customers RENAME COLUMN joined_on TO signed_up_on` is instant, but **every running
  app instance** still sends `joined_on` and starts failing the moment it commits. During a
  rolling deploy, old and new pods run side by side for minutes, so one of them is always broken.
- The rename needs an `ACCESS EXCLUSIVE` lock. Behind a long-running query, it waits and blocks
  every other query on `customers` meanwhile (a lock queue outage).
- Views, functions, triggers, reports, BI dashboards and other services may reference the old
  name.

:::tip Is the rename worth it?
Ask first. Often the cheapest answer is to keep the database name and map it in the ORM
(`@map("joined_on")` in Prisma, `date("joined_on")` in Drizzle). Rename only when the old name
is truly misleading or many teams query the table directly.
:::

### The plan

| Phase | Schema change | App change |
|---|---|---|
| 1. Expand | Add `signed_up_on`, plus a trigger that keeps both columns in sync | None |
| 2. Backfill | Copy `joined_on` into `signed_up_on` in batches; verify | None |
| 3. Switch | Enforce `NOT NULL` on the new column | Read and write `signed_up_on` only |
| 4. Contract | Drop the trigger and `joined_on` (later release) | None |

The sync trigger is what makes this safe: old app versions write only `joined_on`, new versions
write only `signed_up_on`, and the trigger copies whichever one changed into the other.

### Migration files

```pgsql
-- 20261220_01_customers_add_signed_up_on.sql   (release 1)
SET lock_timeout = '3s';
ALTER TABLE customers ADD COLUMN signed_up_on date;

CREATE FUNCTION customers_sync_signup_date() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.signed_up_on := COALESCE(NEW.signed_up_on, NEW.joined_on);
    NEW.joined_on    := COALESCE(NEW.joined_on, NEW.signed_up_on);
  ELSIF NEW.joined_on IS DISTINCT FROM OLD.joined_on THEN
    NEW.signed_up_on := NEW.joined_on;          -- an old app version changed it
  ELSIF NEW.signed_up_on IS DISTINCT FROM OLD.signed_up_on THEN
    NEW.joined_on := NEW.signed_up_on;          -- a new app version changed it
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER customers_sync_signup_date
BEFORE INSERT OR UPDATE ON customers
FOR EACH ROW EXECUTE FUNCTION customers_sync_signup_date();
```

```pgsql
-- 20261221_01_customers_signed_up_on_not_null.sql   (release 3, after the backfill)
SET lock_timeout = '3s';
ALTER TABLE customers ADD CONSTRAINT customers_signed_up_on_not_null
  CHECK (signed_up_on IS NOT NULL) NOT VALID;               -- instant
ALTER TABLE customers VALIDATE CONSTRAINT customers_signed_up_on_not_null;  -- scans
ALTER TABLE customers ALTER COLUMN signed_up_on SET NOT NULL;  -- PG 12+: no scan
ALTER TABLE customers DROP CONSTRAINT customers_signed_up_on_not_null;
ALTER TABLE customers ALTER COLUMN joined_on DROP NOT NULL;  -- new code no longer sends it
```

```pgsql
-- 20261228_01_customers_drop_joined_on.sql   (release 4, days later)
SET lock_timeout = '3s';
DROP TRIGGER customers_sync_signup_date ON customers;
DROP FUNCTION customers_sync_signup_date();
ALTER TABLE customers DROP COLUMN joined_on;
```

The `joined_on DROP NOT NULL` in release 3 matters: once the trigger is gone (release 4), a
`NOT NULL` column that new code never fills would reject every insert. In this project the
trigger still fills it until the drop, but relaxing it early makes the order of steps forgiving.

### Simulation

The whole project on the shop database, including an "old app" insert and a "new app" insert
during the transition:

```sql
-- Release 1: expand
ALTER TABLE customers ADD COLUMN signed_up_on date;
CREATE FUNCTION customers_sync_signup_date() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.signed_up_on := COALESCE(NEW.signed_up_on, NEW.joined_on);
    NEW.joined_on    := COALESCE(NEW.joined_on, NEW.signed_up_on);
  ELSIF NEW.joined_on IS DISTINCT FROM OLD.joined_on THEN
    NEW.signed_up_on := NEW.joined_on;
  ELSIF NEW.signed_up_on IS DISTINCT FROM OLD.signed_up_on THEN
    NEW.joined_on := NEW.signed_up_on;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER customers_sync_signup_date BEFORE INSERT OR UPDATE ON customers
FOR EACH ROW EXECUTE FUNCTION customers_sync_signup_date();

-- Release 2: backfill in batches of 5, one transaction per batch
CREATE PROCEDURE backfill_signed_up_on(batch_size int) LANGUAGE plpgsql AS $$
DECLARE last_id int := 0; max_id int; n int;
BEGIN
  SELECT max(id) INTO max_id FROM customers;
  WHILE last_id < max_id LOOP
    UPDATE customers SET signed_up_on = joined_on
    WHERE id > last_id AND id <= last_id + batch_size AND signed_up_on IS NULL;
    GET DIAGNOSTICS n = ROW_COUNT;
    RAISE NOTICE 'ids % to %: % rows', last_id + 1, last_id + batch_size, n;
    last_id := last_id + batch_size;
    COMMIT;
  END LOOP;
END $$;
CALL backfill_signed_up_on(5);

-- Traffic during the transition
INSERT INTO customers (name, email, country, joined_on)          -- an OLD app pod
VALUES ('Old Pod User', 'old.pod@example.test', 'Testland', '2025-12-20');
INSERT INTO customers (name, email, country, signed_up_on)       -- a NEW app pod
VALUES ('New Pod User', 'new.pod@example.test', 'Testland', '2025-12-21');
UPDATE customers SET joined_on = '2024-12-31' WHERE id = 1;      -- old pod edits a date

-- Verification before switching
SELECT count(*) FILTER (WHERE signed_up_on IS DISTINCT FROM joined_on) AS mismatches,
       count(*) FILTER (WHERE signed_up_on IS NULL)                    AS missing,
       count(*)                                                        AS total
FROM customers;
SELECT id, name, joined_on, signed_up_on FROM customers WHERE id IN (1, 13, 14) ORDER BY id;
```
```text
CREATE PROCEDURE

NOTICE:  ids 1 to 5: 5 rows
NOTICE:  ids 6 to 10: 5 rows
NOTICE:  ids 11 to 15: 2 rows
CALL

INSERT 0 1

INSERT 0 1

UPDATE 1

 mismatches | missing | total 
------------+---------+-------
          0 |       0 |    14
(1 row)

 id |     name     | joined_on  | signed_up_on 
----+--------------+------------+--------------
  1 | Asha Patel   | 2024-12-31 | 2024-12-31
 13 | Old Pod User | 2025-12-20 | 2025-12-20
 14 | New Pod User | 2025-12-21 | 2025-12-21
(3 rows)
```

All three kinds of traffic kept both columns identical, and the verification shows zero
mismatches and nothing missing. Only now is it safe to ship release 3. The contract step:

```sql
ALTER TABLE customers ADD COLUMN signed_up_on date;
UPDATE customers SET signed_up_on = joined_on;

-- Release 3: enforce NOT NULL without a long lock
ALTER TABLE customers ADD CONSTRAINT customers_signed_up_on_not_null
  CHECK (signed_up_on IS NOT NULL) NOT VALID;
ALTER TABLE customers VALIDATE CONSTRAINT customers_signed_up_on_not_null;
ALTER TABLE customers ALTER COLUMN signed_up_on SET NOT NULL;
ALTER TABLE customers DROP CONSTRAINT customers_signed_up_on_not_null;

-- Release 4: contract
ALTER TABLE customers DROP COLUMN joined_on;

SELECT column_name, is_nullable FROM information_schema.columns
WHERE table_name = 'customers' AND column_name IN ('joined_on', 'signed_up_on');
```
```text
 column_name  | is_nullable 
--------------+-------------
 signed_up_on | NO
(1 row)
```

### Rollback plan

| If it goes wrong in… | Do this |
|---|---|
| Release 1 or 2 | Drop the trigger and the new column. Nothing reads it yet. |
| Release 3 (new app misbehaves) | Roll the app back to release 2. The trigger still fills `joined_on`, so old code works. |
| Release 4 (after the drop) | Roll forward: re-add `joined_on` and backfill from `signed_up_on` if anything still needs it. That is why release 4 waits until logs show no query mentions `joined_on`. |

:::note A quicker trick for renames: a view
Some teams rename the table, then create a **view with the old table name** that exposes the old
column names (`CREATE VIEW customers AS SELECT ..., signed_up_on AS joined_on FROM customers_v2`).
Simple views are automatically updatable, so old code keeps working. It is fast to set up, but it
renames the whole table, confuses tools that inspect the schema, and has to be removed later.
The column-plus-trigger approach is more steps but stays obvious.
:::

## Project 2: Convert an integer id to bigint

### The situation

`orders.id` is an `integer` identity column. Monitoring shows the sequence at 71% of
2,147,483,647 and growing by 40 million a month: in about 15 months, inserts will fail with
"integer out of range" (on a sequence, "reached maximum value of sequence") and the checkout
stops. `order_items.order_id` references it. Volume 2, chapter 7 explained why new tables should
use `bigint`; this project fixes an old one.

First, find the problem before it finds you. A query for every sequence's headroom:

```sql
SELECT sequencename, data_type, last_value, max_value,
       round(100.0 * last_value / max_value, 6) AS pct_used
FROM pg_sequences
WHERE schemaname = 'public'
ORDER BY pct_used DESC NULLS LAST
LIMIT 3;
```
```text
   sequencename   | data_type | last_value | max_value  | pct_used 
------------------+-----------+------------+------------+----------
 customers_id_seq | integer   |         12 | 2147483647 | 0.000001
 products_id_seq  | integer   |         20 | 2147483647 | 0.000001
 orders_id_seq    | integer   |         28 | 2147483647 | 0.000001
(3 rows)
```

The shop's tables are tiny, but alert on anything above 50%: the fix takes weeks of careful work
on a big table, not an afternoon.

### Risks

- `ALTER TABLE orders ALTER COLUMN id TYPE bigint` **rewrites the whole table and every index**
  under an `ACCESS EXCLUSIVE` lock. On a billion-row table that is hours of total outage, and the
  same again for `order_items.order_id`.
- Every foreign key column that references the id must change too, or new ids will not fit.
- The identity sequence must continue from the right value, or new orders collide with old ids.
- The app and its JSON consumers must handle ids above 2^31 (JavaScript is fine up to 2^53;
  `pg` returns `bigint` as a string by default, chapter 9).

### The plan

| Phase | Schema change | App change |
|---|---|---|
| 1. Expand | Add `orders.id_new bigint`, `order_items.order_id_new bigint`, sync triggers | Make sure the app treats ids as `bigint` (string or BigInt) |
| 2. Backfill | Copy ids in batches; build unique indexes `CONCURRENTLY`; add `NOT NULL` checks | None |
| 3. Swap | One short transaction: swap columns, primary keys, identity, foreign key | None (column names are unchanged after the swap) |
| 4. Contract | Validate the new FK; drop the old columns later | None |

Because the swap renames `id_new` to `id`, the application never sees a new column name: the
only visible change is that ids may grow beyond 2^31 in the future.

### Migration files

```pgsql
-- 20261220_02_orders_bigint_expand.sql
SET lock_timeout = '3s';
ALTER TABLE orders      ADD COLUMN id_new bigint;
ALTER TABLE order_items ADD COLUMN order_id_new bigint;

CREATE FUNCTION orders_sync_id_new() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.id_new := NEW.id; RETURN NEW; END $$;
CREATE TRIGGER orders_sync_id_new BEFORE INSERT OR UPDATE OF id ON orders
FOR EACH ROW EXECUTE FUNCTION orders_sync_id_new();

CREATE FUNCTION order_items_sync_order_id_new() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.order_id_new := NEW.order_id; RETURN NEW; END $$;
CREATE TRIGGER order_items_sync_order_id_new BEFORE INSERT OR UPDATE OF order_id
ON order_items FOR EACH ROW EXECUTE FUNCTION order_items_sync_order_id_new();
```

```pgsql
-- 20261222_02_orders_bigint_indexes.sql   (no transaction: CONCURRENTLY)
CREATE UNIQUE INDEX CONCURRENTLY orders_id_new_key ON orders (id_new);
CREATE UNIQUE INDEX CONCURRENTLY order_items_pkey_new
  ON order_items (order_id_new, product_id);

SET lock_timeout = '3s';
ALTER TABLE orders ADD CONSTRAINT orders_id_new_not_null
  CHECK (id_new IS NOT NULL) NOT VALID;
ALTER TABLE orders VALIDATE CONSTRAINT orders_id_new_not_null;
ALTER TABLE order_items ADD CONSTRAINT order_items_order_id_new_not_null
  CHECK (order_id_new IS NOT NULL) NOT VALID;
ALTER TABLE order_items VALIDATE CONSTRAINT order_items_order_id_new_not_null;
```

The swap is the only step with a strong lock, and every statement in it is metadata-only (no
table scan, no rewrite), so it holds the lock for milliseconds:

```pgsql
-- 20261223_02_orders_bigint_swap.sql
BEGIN;
SET LOCAL lock_timeout = '3s';
LOCK TABLE orders, order_items IN ACCESS EXCLUSIVE MODE;   -- take both locks up front

ALTER TABLE order_items DROP CONSTRAINT order_items_order_id_fkey;
ALTER TABLE order_items DROP CONSTRAINT order_items_pkey;
ALTER TABLE orders      DROP CONSTRAINT orders_pkey;
ALTER TABLE orders      ALTER COLUMN id DROP IDENTITY;
DROP TRIGGER orders_sync_id_new ON orders;
DROP TRIGGER order_items_sync_order_id_new ON order_items;

ALTER TABLE orders      RENAME COLUMN id TO id_old;
ALTER TABLE orders      RENAME COLUMN id_new TO id;
ALTER TABLE order_items RENAME COLUMN order_id TO order_id_old;
ALTER TABLE order_items RENAME COLUMN order_id_new TO order_id;

ALTER TABLE orders      ALTER COLUMN id SET NOT NULL;        -- uses the validated CHECK
ALTER TABLE order_items ALTER COLUMN order_id SET NOT NULL;
ALTER TABLE orders      DROP CONSTRAINT orders_id_new_not_null;
ALTER TABLE order_items DROP CONSTRAINT order_items_order_id_new_not_null;

ALTER TABLE orders ADD CONSTRAINT orders_pkey PRIMARY KEY USING INDEX orders_id_new_key;
ALTER TABLE order_items ADD CONSTRAINT order_items_pkey
  PRIMARY KEY USING INDEX order_items_pkey_new;

ALTER TABLE orders ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY;
SELECT setval(pg_get_serial_sequence('orders', 'id'), (SELECT max(id) FROM orders));

ALTER TABLE order_items ADD CONSTRAINT order_items_order_id_fkey
  FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE CASCADE NOT VALID;
ALTER TABLE orders      ALTER COLUMN id_old DROP NOT NULL;
ALTER TABLE order_items ALTER COLUMN order_id_old DROP NOT NULL;
COMMIT;

-- after the swap, outside the transaction: scans with a weak lock
ALTER TABLE order_items VALIDATE CONSTRAINT order_items_order_id_fkey;
```

`ADD CONSTRAINT ... PRIMARY KEY USING INDEX` turns the index you already built concurrently into
the primary key without building anything. The `setval` is critical: the new identity sequence
starts at 1, and without it the next insert would collide with order 1.

### Simulation

The full project, with a new order arriving during the migration and another after the swap:

```sql
-- Phase 1: expand
ALTER TABLE orders      ADD COLUMN id_new bigint;
ALTER TABLE order_items ADD COLUMN order_id_new bigint;
CREATE FUNCTION orders_sync_id_new() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.id_new := NEW.id; RETURN NEW; END $$;
CREATE TRIGGER orders_sync_id_new BEFORE INSERT OR UPDATE OF id ON orders
FOR EACH ROW EXECUTE FUNCTION orders_sync_id_new();
CREATE FUNCTION order_items_sync_order_id_new() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.order_id_new := NEW.order_id; RETURN NEW; END $$;
CREATE TRIGGER order_items_sync_order_id_new BEFORE INSERT OR UPDATE OF order_id
ON order_items FOR EACH ROW EXECUTE FUNCTION order_items_sync_order_id_new();

-- Phase 2: backfill (one batch is enough for 28 rows), indexes, NOT NULL checks
UPDATE orders SET id_new = id WHERE id_new IS NULL;
UPDATE order_items SET order_id_new = order_id WHERE order_id_new IS NULL;
INSERT INTO orders (customer_id, status, ordered_at)           -- live traffic
VALUES (1, 'pending', '2025-12-10') RETURNING id, id_new;
CREATE UNIQUE INDEX orders_id_new_key ON orders (id_new);  -- CONCURRENTLY in production
CREATE UNIQUE INDEX order_items_pkey_new ON order_items (order_id_new, product_id);
ALTER TABLE orders ADD CONSTRAINT orders_id_new_not_null
  CHECK (id_new IS NOT NULL) NOT VALID;
ALTER TABLE orders VALIDATE CONSTRAINT orders_id_new_not_null;
ALTER TABLE order_items ADD CONSTRAINT order_items_order_id_new_not_null
  CHECK (order_id_new IS NOT NULL) NOT VALID;
ALTER TABLE order_items VALIDATE CONSTRAINT order_items_order_id_new_not_null;

-- Verification before the swap
SELECT (SELECT count(*) FROM orders WHERE id_new IS DISTINCT FROM id) AS orders_bad,
       (SELECT count(*) FROM order_items
        WHERE order_id_new IS DISTINCT FROM order_id) AS items_bad;

-- Phase 3: the swap
BEGIN;
SET LOCAL lock_timeout = '3s';
LOCK TABLE orders, order_items IN ACCESS EXCLUSIVE MODE;
ALTER TABLE order_items DROP CONSTRAINT order_items_order_id_fkey;
ALTER TABLE order_items DROP CONSTRAINT order_items_pkey;
ALTER TABLE orders DROP CONSTRAINT orders_pkey;
ALTER TABLE orders ALTER COLUMN id DROP IDENTITY;
DROP TRIGGER orders_sync_id_new ON orders;
DROP TRIGGER order_items_sync_order_id_new ON order_items;
ALTER TABLE orders RENAME COLUMN id TO id_old;
ALTER TABLE orders RENAME COLUMN id_new TO id;
ALTER TABLE order_items RENAME COLUMN order_id TO order_id_old;
ALTER TABLE order_items RENAME COLUMN order_id_new TO order_id;
ALTER TABLE orders ALTER COLUMN id SET NOT NULL;
ALTER TABLE order_items ALTER COLUMN order_id SET NOT NULL;
ALTER TABLE orders DROP CONSTRAINT orders_id_new_not_null;
ALTER TABLE order_items DROP CONSTRAINT order_items_order_id_new_not_null;
ALTER TABLE orders ADD CONSTRAINT orders_pkey PRIMARY KEY USING INDEX orders_id_new_key;
ALTER TABLE order_items ADD CONSTRAINT order_items_pkey
  PRIMARY KEY USING INDEX order_items_pkey_new;
ALTER TABLE orders ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY;
SELECT setval(pg_get_serial_sequence('orders', 'id'), (SELECT max(id) FROM orders));
ALTER TABLE order_items ADD CONSTRAINT order_items_order_id_fkey
  FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE CASCADE NOT VALID;
ALTER TABLE orders ALTER COLUMN id_old DROP NOT NULL;
ALTER TABLE order_items ALTER COLUMN order_id_old DROP NOT NULL;
COMMIT;
ALTER TABLE order_items VALIDATE CONSTRAINT order_items_order_id_fkey;

-- After the swap: new orders get bigint ids that continue the sequence
INSERT INTO orders (customer_id, status, ordered_at)
VALUES (2, 'pending', '2025-12-11') RETURNING id, id_old;
SELECT table_name, column_name, data_type
FROM information_schema.columns
WHERE (table_name, column_name) IN (('orders', 'id'), ('order_items', 'order_id'))
ORDER BY table_name;
```
```text
COMMIT

ALTER TABLE

 id | id_old 
----+--------
 30 |
(1 row)

 table_name  | column_name | data_type 
-------------+-------------+-----------
 order_items | order_id    | bigint
 orders      | id          | bigint
(2 rows)
```

Order 30 continued the sequence after 29 (the order inserted during the migration), both id
columns are now `bigint`, and every existing order kept its id, so URLs, emails and other systems
that store order ids still work.

### Verification after the swap

```pgsql
-- Every item still points at an existing order (VALIDATE already proved this)
SELECT count(*) FROM order_items oi
LEFT JOIN orders o ON o.id = oi.order_id WHERE o.id IS NULL;
-- The sequence is ahead of the data
SELECT last_value, (SELECT max(id) FROM orders) FROM orders_id_seq;
-- No query still reads the old columns (pg_stat_statements, app logs) before dropping them
```

### Rollback plan

| Phase | Rollback |
|---|---|
| 1–2 | Drop the triggers, indexes and new columns. Nothing depends on them. |
| 3 (inside the swap) | Any error rolls the transaction back completely: PostgreSQL DDL is transactional, so you are back at phase 2. |
| 3 (after commit) | The reverse swap is the same script with names exchanged, as long as `id_old` is kept and synced. Most teams instead roll forward: the new structure is a superset of the old one. |
| 4 | Drop `id_old` and `order_id_old` only after a week or two of clean running. |

:::tip When the table is small, keep it simple
For a table of a few hundred thousand rows, `ALTER TABLE ... ALTER COLUMN id TYPE bigint` (plus
the FK column) may take a second or two. Measure on a production-sized copy: if the lock time is
acceptable in a quiet hour, the one-statement version is less risk than a 4-release project.
For identity columns, also check the sequence: `ALTER SEQUENCE orders_id_seq AS bigint` raises its
maximum.
:::

## Project 3: Split customers into customers and customer_profiles

### The situation

Marketing wants richer profiles (bio, avatar, preferences) and the privacy team wants personal
details separated from login and billing data so they can be protected and deleted
independently. The decision: move `city` and `country` (and future profile fields) into a new
`customer_profiles` table with a one-to-one relationship to `customers`.

### Risks

- Reads that need both tables now need a join; endpoints that forget the join show empty
  profiles.
- During the transition, two copies of `city` exist. If they drift apart, which one is right?
- `country` is `NOT NULL` today. If the new code stops writing it before the column is relaxed,
  every sign-up fails.
- Existing customers must each get exactly one profile row; new customers too.

### The plan

| Phase | Schema change | App change |
|---|---|---|
| 1. Expand | Create `customer_profiles`; trigger copies writes from `customers` | None |
| 2. Backfill | Insert a profile for every existing customer; verify both directions | None |
| 3. Switch reads | None | Read profile fields from `customer_profiles` (join) |
| 4. Switch writes | Relax `NOT NULL` on `customers.country`; reverse the trigger direction or drop it | Write profile fields to `customer_profiles` only |
| 5. Contract | Drop `customers.city`, `customers.country` | None |

### Migration files

```pgsql
-- 20261220_03_customer_profiles_expand.sql
SET lock_timeout = '3s';
CREATE TABLE customer_profiles (
  customer_id int PRIMARY KEY REFERENCES customers (id) ON DELETE CASCADE,
  city        text,
  country     text NOT NULL,
  bio         text,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION customers_copy_to_profile() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO customer_profiles (customer_id, city, country)
  VALUES (NEW.id, NEW.city, NEW.country)
  ON CONFLICT (customer_id) DO UPDATE
    SET city = EXCLUDED.city, country = EXCLUDED.country, updated_at = now();
  RETURN NEW;
END $$;

CREATE TRIGGER customers_copy_to_profile
AFTER INSERT OR UPDATE OF city, country ON customers
FOR EACH ROW EXECUTE FUNCTION customers_copy_to_profile();
```

The backfill uses `INSERT ... SELECT ... ON CONFLICT DO NOTHING` in id ranges: rows that the
trigger already created (customers who signed up or edited their city since release 1) are
skipped, because the trigger's copy is at least as new.

```pgsql
-- backfill job, repeated for id ranges of 10,000
INSERT INTO customer_profiles (customer_id, city, country)
SELECT id, city, country FROM customers
WHERE id > $1 AND id <= $1 + 10000
ON CONFLICT (customer_id) DO NOTHING;
```

### Simulation

```sql
-- Phase 1: expand
CREATE TABLE customer_profiles (
  customer_id int PRIMARY KEY REFERENCES customers (id) ON DELETE CASCADE,
  city        text,
  country     text NOT NULL,
  bio         text
);
CREATE FUNCTION customers_copy_to_profile() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO customer_profiles (customer_id, city, country)
  VALUES (NEW.id, NEW.city, NEW.country)
  ON CONFLICT (customer_id) DO UPDATE SET city = EXCLUDED.city, country = EXCLUDED.country;
  RETURN NEW;
END $$;
CREATE TRIGGER customers_copy_to_profile AFTER INSERT OR UPDATE OF city, country
ON customers FOR EACH ROW EXECUTE FUNCTION customers_copy_to_profile();

-- Live traffic before the backfill reaches these rows
UPDATE customers SET city = 'Pune' WHERE id = 11;                  -- Kiran moved
INSERT INTO customers (name, email, city, country, joined_on)
VALUES ('Mia Novak', 'mia@example.test', 'Zagreb', 'Croatia', '2025-12-01');

-- Phase 2: backfill everyone else
INSERT INTO customer_profiles (customer_id, city, country)
SELECT id, city, country FROM customers
ON CONFLICT (customer_id) DO NOTHING;

-- Verification: every customer has exactly one matching profile, in both directions
SELECT
  (SELECT count(*) FROM customers c
   WHERE NOT EXISTS (SELECT 1 FROM customer_profiles p WHERE p.customer_id = c.id))
     AS customers_without_profile,
  (SELECT count(*) FROM customers c JOIN customer_profiles p ON p.customer_id = c.id
   WHERE (c.city, c.country) IS DISTINCT FROM (p.city, p.country)) AS mismatched,
  (SELECT count(*) FROM customer_profiles) AS profiles;

-- What the switched read path returns
SELECT c.id, c.name, p.city, p.country
FROM customers c JOIN customer_profiles p ON p.customer_id = c.id
WHERE c.id IN (6, 11, 13) ORDER BY c.id;
```
```text
 customers_without_profile | mismatched | profiles 
---------------------------+------------+----------
                         0 |          0 |       13
(1 row)

 id |    name     |  city  | country 
----+-------------+--------+---------
  6 | Fatima Khan |        | India
 11 | Kiran Rao   | Pune   | India
 13 | Mia Novak   | Zagreb | Croatia
(3 rows)
```

Kiran's move (made through the old column) reached the profile through the trigger, Mia got a
profile at sign-up, and Fatima's NULL city came across as NULL. The verification compares the
**pair** `(city, country)` with `IS DISTINCT FROM`, so NULL cities count as matching.

Phase 4 flips the direction: the app writes profiles directly. Before the old columns are
dropped, they must stop being required:

```sql
-- expect: error
CREATE TABLE customer_profiles (
  customer_id int PRIMARY KEY REFERENCES customers (id) ON DELETE CASCADE,
  city text, country text NOT NULL
);
INSERT INTO customer_profiles SELECT id, city, country FROM customers;

-- New code writes the profile and no longer sends country to customers:
INSERT INTO customers (name, email, joined_on)
VALUES ('Leo Park', 'leo@example.test', '2025-12-02');          -- fails: country NOT NULL

-- So release 4's migration relaxes the old column first
ALTER TABLE customers ALTER COLUMN country DROP NOT NULL;
WITH c AS (
  INSERT INTO customers (name, email, joined_on)
  VALUES ('Leo Park', 'leo@example.test', '2025-12-02') RETURNING id
)
INSERT INTO customer_profiles (customer_id, city, country)
SELECT id, 'Seoul', 'South Korea' FROM c;

-- Release 5: contract
ALTER TABLE customers DROP COLUMN city, DROP COLUMN country;
SELECT c.name, p.city, p.country
FROM customers c JOIN customer_profiles p ON p.customer_id = c.id
WHERE c.email = 'leo@example.test';
```
```text
CREATE TABLE

INSERT 0 12

ERROR:  null value in column "country" of relation "customers" violates not-null constraint
DETAIL:  Failing row contains (13, Leo Park, leo@example.test, null, null, 2025-12-02).

ALTER TABLE

INSERT 0 1

ALTER TABLE

   name   | city  |   country   
----------+-------+-------------
 Leo Park | Seoul | South Korea
(1 row)
```

### Rollback plan

| Phase | Rollback |
|---|---|
| 1–2 | Drop the trigger and `customer_profiles`. The old columns are untouched. |
| 3 | Switch reads back (a feature flag makes this a config change, not a deploy). |
| 4 | While the old columns exist, a reverse trigger (profiles → customers) keeps them filled, so reads can go back. Without it, roll forward only. |
| 5 | Irreversible. Take a snapshot or copy `id, city, country` into a backup table first. |

## Project 4: Move to Multi-Tenant with tenant_id and Row-Level Security

### The situation

The shop software is being sold to other shops as a SaaS product. Every shop (a **tenant**)
must see only its own customers and orders. The team chooses the **shared tables with a
`tenant_id` column** model (Volume 2, chapter 8 compared it with schema-per-tenant and
database-per-tenant), enforced by **row-level security** (Volume 3, chapter 10) so that a
forgotten `WHERE tenant_id = ...` cannot leak data. The existing data becomes tenant 1.

### Risks

- **Data leaks between tenants**, the worst possible bug for a SaaS product. A single query
  without a tenant filter shows one shop's customers to another.
- Unique constraints are now wrong: two shops may both have a customer `asha@example.com`.
- Foreign keys can point **across** tenants (an order of tenant 2 referencing a customer of
  tenant 1) unless they include `tenant_id`.
- RLS policies have subtle failure modes: table owners and superusers bypass them, and a setting
  that is empty instead of NULL can raise errors.
- Every index used by tenant-scoped queries should start with `tenant_id`.

### The plan

| Phase | Schema change | App change |
|---|---|---|
| 1. Expand | `tenants` table; `tenant_id` columns with a constant default of 1 (instant in PG 11+); FKs `NOT VALID` then validated | None: old code inserts into tenant 1 by default |
| 2. Constraints | Per-tenant unique indexes (concurrently); composite FKs; tenant-leading indexes | None |
| 3. App context | None | Every transaction runs `set_config('app.tenant_id', $1, true)`; queries add tenant filters |
| 4. Enforce | Default becomes the session tenant; enable RLS with policies; app connects as a non-owner role | None |
| 5. Contract | Drop old global unique constraints and indexes | Onboard tenant 2 |

### Migration files

```pgsql
-- 20261220_04_tenants_expand.sql
SET lock_timeout = '3s';
CREATE TABLE tenants (
  id   int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE
);
INSERT INTO tenants (name) VALUES ('Original Shop');            -- becomes id 1

ALTER TABLE customers ADD COLUMN tenant_id int NOT NULL DEFAULT 1;   -- metadata-only
ALTER TABLE orders    ADD COLUMN tenant_id int NOT NULL DEFAULT 1;
ALTER TABLE customers ADD CONSTRAINT customers_tenant_fk
  FOREIGN KEY (tenant_id) REFERENCES tenants (id) NOT VALID;
ALTER TABLE customers VALIDATE CONSTRAINT customers_tenant_fk;
```

```pgsql
-- 20261221_04_tenant_constraints.sql   (indexes concurrently, outside a transaction)
CREATE UNIQUE INDEX CONCURRENTLY customers_tenant_email_key ON customers (tenant_id, email);
CREATE UNIQUE INDEX CONCURRENTLY customers_tenant_id_key    ON customers (tenant_id, id);
CREATE INDEX CONCURRENTLY orders_tenant_ordered_idx ON orders (tenant_id, ordered_at DESC);

SET lock_timeout = '3s';
ALTER TABLE orders ADD CONSTRAINT order_tenant_fk
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) NOT VALID;
ALTER TABLE orders VALIDATE CONSTRAINT order_tenant_fk;
```

```pgsql
-- 20261223_04_tenant_rls.sql
SET lock_timeout = '3s';
ALTER TABLE customers ALTER COLUMN tenant_id
  SET DEFAULT NULLIF(current_setting('app.tenant_id', true), '')::int;
ALTER TABLE orders ALTER COLUMN tenant_id
  SET DEFAULT NULLIF(current_setting('app.tenant_id', true), '')::int;

ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders    ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON customers
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::int)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::int);
CREATE POLICY tenant_isolation ON orders
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::int)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::int);
```

```pgsql
-- 20261230_04_tenant_contract.sql   (after tenant 2 data must be allowed)
SET lock_timeout = '3s';
ALTER TABLE customers DROP CONSTRAINT customers_email_key;   -- the old global unique email
```

Why `NULLIF(current_setting('app.tenant_id', true), '')`? `current_setting(name, true)` returns
NULL when the setting was never defined in the session, but once a transaction has used
`set_config(..., true)`, the setting reverts to an **empty string**, not NULL, when that
transaction ends. `''::int` raises "invalid input syntax for type integer". The `NULLIF` turns
both cases into NULL, so a connection with no tenant sees **no rows** (fail closed) instead of
erroring. You can see the empty-string behaviour yourself:

```sql
SELECT current_setting('app.tenant_id', true) IS NULL AS null_before_any_use;
BEGIN;
SELECT set_config('app.tenant_id', '2', true);
COMMIT;
SELECT current_setting('app.tenant_id', true) IS NULL AS null_after,
       current_setting('app.tenant_id', true) = ''    AS empty_after;
```
```text
 null_before_any_use 
---------------------
 t
(1 row)

BEGIN

 set_config 
------------
 2
(1 row)

COMMIT

 null_after | empty_after 
------------+-------------
 f          | t
(1 row)
```

### The application side

The app connects as a role that does **not** own the tables (owners bypass RLS unless you add
`ALTER TABLE ... FORCE ROW LEVEL SECURITY`), and sets the tenant at the start of every
transaction, taken from the authenticated session, never from the request body:

```ts
export async function withTenant<T>(tenantId: number, fn: (c: PoolClient) => Promise<T>) {
  return withTransaction(async (c) => {                  // chapter 9's helper
    await c.query("SELECT set_config('app.tenant_id', $1, true)", [String(tenantId)]);
    return fn(c);
  });
}

app.get("/customers", async (req, res) => {
  const rows = await withTenant(req.auth.tenantId, async (c) =>
    (await c.query("SELECT id, name, email FROM customers ORDER BY id LIMIT 50")).rows);
  res.json(rows);   // RLS filters by tenant even though the query has no WHERE
});
```

Because the setting is transaction-local, it works with transaction-mode poolers and cannot leak
to the next request that reuses the connection (chapter 10).

### Simulation

Tenant 1 is the existing shop; tenant 2 signs up. The app role tries to read without a tenant,
reads as tenant 2, tries to write into tenant 1, and tries to attach an order to another
tenant's customer:

```sql
-- expect: error
-- Phases 1-2: tenants, columns, constraints
CREATE TABLE tenants (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text UNIQUE);
INSERT INTO tenants (name) VALUES ('Original Shop'), ('Second Shop');
ALTER TABLE customers ADD COLUMN tenant_id int NOT NULL DEFAULT 1;
ALTER TABLE orders    ADD COLUMN tenant_id int NOT NULL DEFAULT 1;
ALTER TABLE customers ADD CONSTRAINT customers_tenant_fk
  FOREIGN KEY (tenant_id) REFERENCES tenants (id) NOT VALID;
ALTER TABLE customers VALIDATE CONSTRAINT customers_tenant_fk;
CREATE UNIQUE INDEX customers_tenant_email_key ON customers (tenant_id, email);
CREATE UNIQUE INDEX customers_tenant_id_key ON customers (tenant_id, id);
ALTER TABLE orders ADD CONSTRAINT order_tenant_fk
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) NOT VALID;
ALTER TABLE orders VALIDATE CONSTRAINT order_tenant_fk;
ALTER TABLE customers DROP CONSTRAINT customers_email_key;

-- Phase 4: session tenant as default, RLS, a non-owner app role
ALTER TABLE customers ALTER COLUMN tenant_id
  SET DEFAULT NULLIF(current_setting('app.tenant_id', true), '')::int;
ALTER TABLE orders ALTER COLUMN tenant_id
  SET DEFAULT NULLIF(current_setting('app.tenant_id', true), '')::int;
ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders    ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON customers
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::int)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::int);
CREATE POLICY tenant_isolation ON orders
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::int)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::int);
CREATE ROLE shop_app NOLOGIN;
GRANT SELECT, INSERT, UPDATE, DELETE ON customers, orders TO shop_app;

SET ROLE shop_app;
SELECT count(*) AS visible_without_tenant FROM customers;        -- fail closed

BEGIN;                                                          -- a tenant-2 request
SELECT set_config('app.tenant_id', '2', true);
INSERT INTO customers (name, email, country, joined_on)          -- same email as Asha!
VALUES ('Nora Lind', 'asha@example.com', 'Sweden', '2025-12-01') RETURNING id, tenant_id;
SELECT id, name, email, tenant_id FROM customers;               -- only tenant 2 rows
COMMIT;

BEGIN;                                                          -- tenant 2 tries tenant 1
SELECT set_config('app.tenant_id', '2', true);
INSERT INTO customers (name, email, country, joined_on, tenant_id)
VALUES ('Sneaky', 'sneaky@example.test', 'X', '2025-12-01', 1);
ROLLBACK;

BEGIN;                                                          -- tenant 1 request
SELECT set_config('app.tenant_id', '1', true);
SELECT count(*) AS tenant_1_customers FROM customers;
INSERT INTO orders (customer_id, status, ordered_at)            -- Nora is tenant 2's
VALUES (13, 'pending', '2025-12-01');
ROLLBACK;
RESET ROLE;

SELECT tenant_id, count(*) AS customers FROM customers
GROUP BY tenant_id ORDER BY tenant_id;
```
```text
SET

 visible_without_tenant 
------------------------
                      0
(1 row)

BEGIN

 set_config 
------------
 2
(1 row)

 id | tenant_id 
----+-----------
 13 |         2
(1 row)

 id |   name    |      email       | tenant_id 
----+-----------+------------------+-----------
 13 | Nora Lind | asha@example.com |         2
(1 row)

COMMIT

BEGIN

 set_config 
------------
 2
(1 row)

ERROR:  new row violates row-level security policy for table "customers"

ROLLBACK

BEGIN

 set_config 
------------
 1
(1 row)

 tenant_1_customers 
--------------------
                 12
(1 row)

ERROR:  insert or update on table "orders" violates foreign key constraint "order_tenant_fk"
DETAIL:  Key is not present in table "customers".

ROLLBACK

RESET

 tenant_id | customers 
-----------+-----------
         1 |        12
         2 |         1
(2 rows)
```

Each defence did its job:

- Without a tenant, the app role sees **nothing**, so a code path that forgets `withTenant` fails
  visibly in testing instead of leaking.
- Tenant 2 can have a customer with Asha's email, because uniqueness is now per tenant.
- `WITH CHECK` stops tenant 2 from writing a row labelled tenant 1.
- The **composite foreign key** stops tenant 1 from attaching an order to tenant 2's customer 13.
  A plain `customer_id` foreign key would have allowed it, because foreign key checks do not apply
  RLS.

### Verification

```pgsql
-- No rows without a tenant, and every order's customer belongs to the same tenant
SELECT count(*) FROM customers WHERE tenant_id IS NULL;
SELECT count(*) FROM orders o JOIN customers c ON c.id = o.customer_id
WHERE o.tenant_id <> c.tenant_id;
-- Which tables in the schema still lack RLS?
SELECT relname FROM pg_class
WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND NOT relrowsecurity;
```

Add an automated test (chapter 12) that, for every tenant-scoped table, sets tenant A, inserts a
row, switches to tenant B, and asserts the row is invisible and cannot be updated.

### Rollback plan

| Phase | Rollback |
|---|---|
| 1–2 | Drop the new indexes, constraints and columns; existing behaviour is unchanged. |
| 3 | App changes only; roll back the deploy. |
| 4 | `ALTER TABLE ... DISABLE ROW LEVEL SECURITY` is instant and restores full visibility for the app role. Keep the app's own tenant filters (defence in depth) so this is safe. |
| 5 | Once a second tenant exists, there is no going back to global unique emails without data cleanup: treat onboarding tenant 2 as the point of no return. |

## Project 5: Remove a Column Safely

### The situation

`products.added_on` was used by an old "new arrivals" page that no longer exists. It is not
read anywhere in the current code (according to a search). Dropping it simplifies the model and
the API. It is the simplest-sounding change in this chapter, and it still breaks production
regularly.

### Risks

- **Running code still references it.** ORMs that list columns explicitly (Prisma, Drizzle,
  TypeORM, Rails) generate `SELECT ..., "added_on" ...` and `INSERT` statements with it. Old pods
  during a deploy, background workers on an older version, and other services all break the
  moment the column disappears.
- **The database itself depends on it**: views, indexes, triggers, functions, generated
  columns. `DROP COLUMN` fails (or, with `CASCADE`, silently drops a view someone needs).
- **`NOT NULL` without a default.** Code that has "forgotten" the column cannot insert rows while
  it is still required.
- **Irreversible.** The data is gone, and it may be needed for a report nobody told you about.

### The plan

| Phase | Schema change | App change |
|---|---|---|
| 1. Prepare | Relax the column: drop `NOT NULL` (or add a default); back up the data | None |
| 2. Stop using | None | Remove the column from code and ORM models; deploy everywhere |
| 3. Observe | None | Watch `pg_stat_statements` and logs for any query still mentioning it |
| 4. Clean dependencies | Drop or rewrite views, indexes, triggers that use it | None |
| 5. Drop | `ALTER TABLE ... DROP COLUMN` with `lock_timeout` | None |

The order of phases 1 and 2 matters: relax first, then deploy code that no longer sends the
column. Deploying the code first breaks every insert.

### Finding the hidden dependencies

The database knows what depends on a column. Watch `DROP COLUMN` refuse because of a view, then
ask the catalog what depends on it:

```sql
-- expect: error
CREATE VIEW new_arrivals AS
  SELECT id, name, added_on FROM products WHERE added_on >= DATE '2025-01-01';
CREATE INDEX products_added_on_idx ON products (added_on);

ALTER TABLE products DROP COLUMN added_on;

-- Which objects depend on products.added_on?
SELECT DISTINCT
       CASE WHEN d.classid = 'pg_rewrite'::regclass THEN 'view: ' || v.ev_class::regclass
            WHEN d.classid = 'pg_class'::regclass   THEN 'index: ' || d.objid::regclass
       END AS dependent_object
FROM pg_depend d
LEFT JOIN pg_rewrite v ON d.classid = 'pg_rewrite'::regclass AND v.oid = d.objid
WHERE d.refobjid = 'products'::regclass
  AND d.refobjsubid = (SELECT attnum FROM pg_attribute
                       WHERE attrelid = 'products'::regclass AND attname = 'added_on')
  AND d.classid IN ('pg_rewrite'::regclass, 'pg_class'::regclass)
ORDER BY 1;
```
```text
CREATE VIEW

CREATE INDEX

ERROR:  cannot drop column added_on of table products because other objects depend on it
DETAIL:  view new_arrivals depends on column added_on of table products
HINT:  Use DROP ... CASCADE to drop the dependent objects too.

       dependent_object       
------------------------------
 index: products_added_on_idx
 view: new_arrivals
(2 rows)
```

The index is dropped automatically with the column; the view blocks the drop. Functions written
in PL/pgSQL are **not** tracked as dependencies (their body is just text), so also search them:
`SELECT proname FROM pg_proc WHERE prosrc ILIKE '%added_on%'`. And search everything outside the
database: application code, SQL files, BI tool queries, data pipelines, other services' repos.

### The NOT NULL trap

```sql
-- expect: error
-- Phase 2 deployed too early: new code no longer sends added_on
INSERT INTO products (name, category_id, price, stock)
VALUES ('Travel Mug', 3, 19.99, 40);

-- Phase 1 done properly: relax the column first
ALTER TABLE products ALTER COLUMN added_on DROP NOT NULL;
INSERT INTO products (name, category_id, price, stock)
VALUES ('Travel Mug', 3, 19.99, 40) RETURNING id, name, added_on;
```
```text
ERROR:  null value in column "added_on" of relation "products" violates not-null constraint
DETAIL:  Failing row contains (21, Travel Mug, 3, 19.99, 40, null).

ALTER TABLE

 id |    name    | added_on 
----+------------+----------
 22 | Travel Mug |
(1 row)
```

### Migration files and simulation

```sql
-- Phase 1 (release 1): relax and back up
ALTER TABLE products ALTER COLUMN added_on DROP NOT NULL;
CREATE TABLE archive_products_added_on AS
  SELECT id, added_on FROM products;              -- keep for a retention period

-- Phase 2-3 happen in the app and in monitoring.

-- Phase 4-5 (a later release): clean dependencies, then drop with a short lock
SET lock_timeout = '3s';
DROP INDEX IF EXISTS products_added_on_idx;       -- DROP INDEX CONCURRENTLY in production
ALTER TABLE products DROP COLUMN added_on;

SELECT count(*) AS archived_rows FROM archive_products_added_on;
SELECT column_name FROM information_schema.columns
WHERE table_name = 'products' ORDER BY ordinal_position;
```
```text
 archived_rows 
---------------
            20
(1 row)

 column_name 
-------------
 id
 name
 category_id
 price
 stock
(5 rows)
```

`DROP COLUMN` is metadata-only: PostgreSQL marks the column as dropped and ignores its data; the
space is reclaimed as rows are rewritten (updates, `VACUUM FULL`, `pg_repack`). So the drop itself
takes milliseconds, once it gets its lock.

### Rollback plan

| Phase | Rollback |
|---|---|
| 1 | `SET NOT NULL` again (after a `CHECK ... NOT VALID` + `VALIDATE` if the table is big). |
| 2–3 | Redeploy the previous app version; the column still exists and has data. |
| 4 | Recreate the views and indexes from the migration history or a schema dump. |
| 5 | Roll forward: `ADD COLUMN added_on date`, then `UPDATE products p SET added_on = a.added_on FROM archive_products_added_on a WHERE a.id = p.id`. Rows inserted after the drop stay NULL, which is honest. |

:::tip Tell your ORM before you tell the database
Rails has `ignored_columns`; in Prisma and Drizzle you remove the field from the schema file but
must **not** apply the generated `DROP COLUMN` migration in the same release (edit it out, or
generate it in the later release). The ORM must stop referencing the column a full release before
the column disappears.
:::

## A Checklist for Any Migration Project

Before you start:

- [ ] What breaks if this goes wrong, and for whom? Write the risks down.
- [ ] How big is the table (rows, GB, writes per second)? Test the plan on a production-sized copy.
- [ ] Which steps take strong locks? Are they all metadata-only and wrapped in `lock_timeout`?
- [ ] Which steps scan or rewrite? Can they use `CONCURRENTLY`, `NOT VALID` + `VALIDATE`, or a
  batched backfill instead?
- [ ] At every phase, do the current and the previous app version both work?

During:

- [ ] Backfills run in batches with progress logging, pauses, and resumability.
- [ ] Verification queries return zero mismatches before each switch.
- [ ] Monitoring: lock waits, replication lag, error rates, p95 latency.

Before contracting:

- [ ] No query mentions the old structure (`pg_stat_statements`, logs, other services).
- [ ] A backup of anything irreversible exists (snapshot, archive table, PITR window known).
- [ ] The rollback plan for this phase is written down, and someone other than the author
  has read it.

## Practice

:::question Q1. Why does renaming a column with a single `ALTER TABLE ... RENAME COLUMN` break production even though the statement takes milliseconds?
**Answer:** Because the application, not the database, is the slow part to change. During a
rolling deploy, old app instances still send the old column name while new ones send the new
name; whichever name the database has, some instances fail. Other services, workers, views and
reports also break at once. The rename also needs an `ACCESS EXCLUSIVE` lock, which can queue
behind long queries and block all traffic. Expand/contract with a sync trigger keeps both names
working until no code uses the old one.
:::

:::question Q2. In the int → bigint swap, why is `setval(pg_get_serial_sequence('orders', 'id'), max(id))` essential?
**Answer:** `ADD GENERATED ... AS IDENTITY` creates a brand new sequence starting at 1. Without
`setval`, the next insert would get id 1 and fail with a duplicate key (or, worse, collide with
ids other systems already store). Setting it to the current maximum makes the next id continue
after the highest existing one.
:::

:::question Q3. Why build the new unique index with `CREATE UNIQUE INDEX CONCURRENTLY` and then use `ADD CONSTRAINT ... PRIMARY KEY USING INDEX`, instead of `ADD PRIMARY KEY (id_new)`?
**Answer:** `ADD PRIMARY KEY (col)` builds the index while holding a lock that blocks writes for
the whole build, which takes minutes to hours on a large table. Building the index
`CONCURRENTLY` beforehand lets writes continue (it takes longer but does not block), and
`PRIMARY KEY USING INDEX` then just attaches the finished index as the primary key: a
metadata change done in milliseconds inside the swap transaction.
:::

:::question Q4. In the multi-tenant project, what does this return when run by the app role with no tenant set, and why is that the desired behaviour?
```sql
SELECT count(*) FROM customers;
```
**Answer:** `0`. The policy compares `tenant_id` with `NULLIF(current_setting('app.tenant_id',
true), '')::int`, which is NULL when no tenant is set; `tenant_id = NULL` is never true, so RLS
hides every row. Failing closed means a code path that forgets to set the tenant shows nothing
(an obvious bug found in testing) instead of showing every tenant's data (a silent breach).
:::

:::question Q5. Why does the multi-tenant project add a composite foreign key `(tenant_id, customer_id) → customers (tenant_id, id)` when `orders.customer_id → customers.id` already exists?
**Answer:** The single-column foreign key only proves the customer exists somewhere, in any
tenant. Foreign key checks are not filtered by RLS, so an order of tenant 1 could reference a
customer of tenant 2. The composite key proves the customer exists **in the same tenant** as the
order. It requires a unique constraint on `customers (tenant_id, id)`.
:::

:::question Q6. Before dropping `products.added_on`, the team removed it from the ORM model and deployed. Inserts started failing. What did they miss, and what is the correct order?
**Answer:** The column was still `NOT NULL` without a default, and the new code no longer sent a
value, so every insert violated the constraint. Correct order: first relax the column in a
migration (`DROP NOT NULL` or add a default), then deploy code that stops reading and writing it,
observe that nothing references it, remove dependent views and indexes, and drop it last with a
`lock_timeout`.
:::

:::question Q7. Which phase of the customer_profiles split is the "point of no return", and how do you make it less scary?
**Answer:** The contract phase that drops `customers.city` and `customers.country`. Before it,
every step can be undone because the old columns still hold correct data (kept in sync by a
trigger). To make it safer: verify zero mismatches, check `pg_stat_statements` and logs for any
query using the old columns, wait a full release cycle, copy the old values into an archive table
or take a snapshot, and note the PITR window, so a roll-forward restore is possible.
:::

:::question Q8. `DROP COLUMN` returned in 5 ms on a 300 GB table. Did PostgreSQL free 40 GB of disk?
**Answer:** No. `DROP COLUMN` only marks the column as dropped in the catalog; the values stay in
the existing row versions and are ignored. Space is reclaimed gradually as rows are rewritten by
updates, or all at once by `VACUUM FULL` (which takes an exclusive lock and rewrites the table)
or an online tool such as `pg_repack`.
:::

:::exercise Add a required currency column to orders
The shop is going international. Every order needs a `currency` (ISO code such as `EUR`),
required for new orders, and existing orders are all in `USD`. `orders` is busy. Write the
migrations so no step rewrites the table or blocks writes for long, then prove that old-style
inserts (no currency) still work during the transition and that invalid codes are rejected.

**Solution**

```sql
-- expect: error
-- Release 1: constant default makes ADD COLUMN metadata-only (PostgreSQL 11+)
SET lock_timeout = '3s';
ALTER TABLE orders ADD COLUMN currency char(3) NOT NULL DEFAULT 'USD';

-- A format rule, added without a long lock
ALTER TABLE orders ADD CONSTRAINT orders_currency_format
  CHECK (currency ~ '^[A-Z]{3}$') NOT VALID;
ALTER TABLE orders VALIDATE CONSTRAINT orders_currency_format;

-- Old app version (does not know about currency) keeps working
INSERT INTO orders (customer_id, status, ordered_at)
VALUES (1, 'pending', '2025-12-12') RETURNING id, currency;
-- New app version sends it explicitly
INSERT INTO orders (customer_id, status, ordered_at, currency)
VALUES (2, 'pending', '2025-12-12', 'EUR') RETURNING id, currency;
-- Invalid input is refused by the database
INSERT INTO orders (customer_id, status, ordered_at, currency)
VALUES (3, 'pending', '2025-12-12', 'eur');

SELECT currency, count(*) FROM orders GROUP BY currency ORDER BY currency;
```
```text
ALTER TABLE

ALTER TABLE

ALTER TABLE

 id | currency 
----+----------
 29 | USD
(1 row)

 id | currency 
----+----------
 30 | EUR
(1 row)

ERROR:  new row for relation "orders" violates check constraint "orders_currency_format"
DETAIL:  Failing row contains (31, 3, pending, 2025-12-12 00:00:00+00, null, eur).

 currency | count 
----------+-------
 EUR      |     1
 USD      |    29
(2 rows)
```

Existing rows read `USD` from the stored default without being rewritten. Later, once every app
version sends a currency, a follow-up migration can `ALTER COLUMN currency DROP DEFAULT` so a
forgotten currency becomes an error instead of a silent `USD`. A lookup table of currencies with a
foreign key (added `NOT VALID`, then validated) would be the next step if the list must be
controlled.
:::

:::exercise Convert prices from numeric to integer cents
The payments team wants `products.price` (`numeric(10,2)`) replaced by `price_cents bigint` to
avoid decimal handling in JavaScript (chapter 9). Plan it with expand/contract, write the sync
trigger and backfill, and verify on the shop data that no price changed value.

**Solution**

```sql
-- Release 1: expand + sync (old code writes price, new code writes price_cents)
ALTER TABLE products ADD COLUMN price_cents bigint;
CREATE FUNCTION products_sync_price() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.price_cents := COALESCE(NEW.price_cents, round(NEW.price * 100));
    NEW.price       := COALESCE(NEW.price, NEW.price_cents / 100.0);
  ELSIF NEW.price IS DISTINCT FROM OLD.price THEN
    NEW.price_cents := round(NEW.price * 100);
  ELSIF NEW.price_cents IS DISTINCT FROM OLD.price_cents THEN
    NEW.price := NEW.price_cents / 100.0;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER products_sync_price BEFORE INSERT OR UPDATE ON products
FOR EACH ROW EXECUTE FUNCTION products_sync_price();

-- Release 2: backfill (batched in production)
UPDATE products SET price_cents = round(price * 100) WHERE price_cents IS NULL;

-- Live traffic from both versions
UPDATE products SET price = 12.49 WHERE id = 5;          -- old code
UPDATE products SET price_cents = 2599 WHERE id = 6;     -- new code

-- Verification: every row agrees exactly
SELECT count(*) FILTER (WHERE price_cents IS NULL) AS missing,
       count(*) FILTER (WHERE price * 100 <> price_cents) AS mismatched
FROM products;
SELECT id, name, price, price_cents FROM products WHERE id IN (5, 6, 15) ORDER BY id;
```
```text
 missing | mismatched 
---------+------------
       0 |          0
(1 row)

 id |      name      | price | price_cents 
----+----------------+-------+-------------
  5 | USB-C Cable    | 12.49 |        1249
  6 | Wireless Mouse | 25.99 |        2599
 15 | Chef's Knife   | 79.00 |        7900
(3 rows)
```

The trigger keeps both representations exact in both directions; `round(price * 100)` is exact
for two-decimal values, and the `mismatched` check proves it for every row. Next releases:
enforce `NOT NULL` on `price_cents` (CHECK `NOT VALID` → `VALIDATE` → `SET NOT NULL`), switch all
reads and writes to cents, relax `price` (`DROP NOT NULL`, and its `CHECK` moves to `price_cents
>= 0`), then drop the trigger and `price` in a later release.
:::

:::exercise Make customer emails case-insensitively unique
Support found accounts `ben@example.com` and `BEN@example.com` belonging to the same person.
The rule from now on: emails are unique regardless of case. The table is busy and may already
contain case-duplicates. Write the steps: find duplicates, resolve them, build the index without
blocking writes, and prove the rule works.

**Solution**

```sql
-- expect: error
-- Simulate the existing mess
INSERT INTO customers (name, email, country, joined_on)
VALUES ('Ben C.', 'BEN@example.com', 'UK', '2025-08-01');

-- Step 1: find case-duplicates (the index build would fail on these)
SELECT lower(email) AS email_key, array_agg(id ORDER BY id) AS ids
FROM customers GROUP BY lower(email) HAVING count(*) > 1;

-- Step 2: resolve them (really: merge accounts with support; here: rename the newer one)
UPDATE customers SET email = 'duplicate+' || id || '+' || email
WHERE id IN (SELECT id FROM customers c
             WHERE EXISTS (SELECT 1 FROM customers o
                           WHERE lower(o.email) = lower(c.email) AND o.id < c.id));

-- Step 3: build the unique index (CONCURRENTLY in production, outside a transaction)
CREATE UNIQUE INDEX customers_email_lower_key ON customers (lower(email));

-- Step 4: prove it
INSERT INTO customers (name, email, country, joined_on)
VALUES ('Ben Again', 'Ben@Example.com', 'UK', '2025-12-01');
SELECT id, email FROM customers WHERE lower(email) LIKE '%ben@example.com' ORDER BY id;
```
```text
INSERT 0 1

    email_key    |  ids   
-----------------+--------
 ben@example.com | {2,13}
(1 row)

UPDATE 1

CREATE INDEX

ERROR:  duplicate key value violates unique constraint "customers_email_lower_key"
DETAIL:  Key (lower(email))=(ben@example.com) already exists.

 id |            email             
----+------------------------------
  2 | ben@example.com
 13 | duplicate+13+BEN@example.com
(2 rows)
```

The duplicate is found before the index build (which would otherwise fail, and with
`CONCURRENTLY` leave an `INVALID` index behind that you must drop). After the index exists, any
case variant is rejected with `23505`, which the API maps to 409. Lookups must then use
`WHERE lower(email) = lower($1)` so they can use the index (or use the `citext` type, Volume 3,
chapter 2). Finally, drop the old case-sensitive `customers_email_key` in a later release if you
no longer need it.
:::

:::remember
- Every project follows the same shape: risks → expand/contract phases → migration files →
  batched backfill → verification → rollback plan per phase.
- At every phase, the current **and** the previous app version must work with the schema; sync
  triggers bridge old and new columns during the transition.
- Strong locks only for metadata-only steps, always with `lock_timeout` and retries; scans use
  `CONCURRENTLY`, `NOT VALID` + `VALIDATE`, or batched backfills.
- **Rename**: new column + two-way sync trigger + backfill + switch + drop later.
- **int → bigint**: shadow columns, concurrent unique indexes, one short swap transaction with
  `PRIMARY KEY USING INDEX`, a new identity and `setval`, FK re-added `NOT VALID`.
- **Split a table**: new table + copy trigger + `INSERT ... ON CONFLICT DO NOTHING` backfill +
  two-way verification; relax old `NOT NULL`s before the code stops writing them.
- **Multi-tenant**: `tenant_id` with a constant default, per-tenant unique indexes, composite
  foreign keys, RLS with `NULLIF(current_setting(..., true), '')`, a non-owner app role,
  transaction-local tenant settings.
- **Drop a column**: relax it, stop using it, observe, clean dependencies (`pg_depend`, function
  bodies, outside code), archive the data, then drop with `lock_timeout`.
- Verify with "count of mismatches = 0" queries using `IS DISTINCT FROM` before every contract step.
:::
