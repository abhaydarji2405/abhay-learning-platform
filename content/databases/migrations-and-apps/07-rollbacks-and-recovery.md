# Rollbacks and Recovering from Bad Migrations

:::goals
- Explain why down migrations often cannot undo a change, with concrete examples
- Choose between rolling forward and rolling back, for the code and for the schema
- Prepare for risky changes with backup tables, renames, snapshots and database branches
- Use point-in-time recovery and a side-by-side restore to repair data mistakes
- Diagnose failed and half-applied migrations and bring the database back to a known state
- Fix migration history with each tool's repair command, safely
- Plan irreversible changes with a runbook that has a clear point of no return
:::

## Why Down Migrations Are Often a Lie

:::eli10 Toothpaste and the tube
Squeezing toothpaste out of the tube is easy. Putting it back is, for all practical purposes, impossible. Some database changes are like opening a box: you can close it again. Others are like squeezing toothpaste: the "undo" instruction exists on paper, but it cannot give you back what you had.
:::

Chapter 1 introduced up and down migrations. The promise of a down migration is "if the deploy goes wrong, run down and you are back where you started". In practice that promise breaks in several ways.

**1. Down destroys data written since up.** Up adds a column, users fill it for an hour, then you run down:

```sql
-- up: customers can store a phone number
ALTER TABLE customers ADD COLUMN phone text;

-- an hour of real use
UPDATE customers SET phone = '+91 98' || lpad(id::text, 8, '0') WHERE country = 'India';
SELECT count(phone) AS phones_saved FROM customers;

-- the deploy misbehaves for an unrelated reason; someone runs "down"
ALTER TABLE customers DROP COLUMN phone;
SELECT count(*) AS phone_columns FROM information_schema.columns
WHERE table_name = 'customers' AND column_name = 'phone';
```
```text
 phones_saved
--------------
            3
(1 row)

ALTER TABLE

 phone_columns
---------------
             0
(1 row)
```

The schema is back as it was; the phone numbers customers typed in are gone forever.

**2. Some up migrations lose information.** Change `price` from `numeric(10,2)` to `integer`, and the cents are rounded away. The down migration can change the type back, but it cannot know the old values:

```sql
SELECT name, price FROM products WHERE id IN (5, 6, 9);

-- up: "we only need whole currency units"
ALTER TABLE products ALTER COLUMN price TYPE integer;

-- down: back to numeric... with the cents gone
ALTER TABLE products ALTER COLUMN price TYPE numeric(10, 2);
SELECT name, price FROM products WHERE id IN (5, 6, 9);
```
```text
       name        | price
-------------------+-------
 USB-C Cable       | 12.99
 Wireless Mouse    | 24.50
 Bluetooth Speaker | 59.99
(3 rows)

ALTER TABLE

ALTER TABLE

       name        | price
-------------------+-------
 USB-C Cable       | 13.00
 Wireless Mouse    | 25.00
 Bluetooth Speaker | 60.00
(3 rows)
```

**3. Some operations have no reverse at all.** PostgreSQL cannot remove a value from an enum type:

```sql
-- db: empty
-- expect: error
CREATE TYPE order_status AS ENUM ('pending', 'paid', 'shipped');
ALTER TYPE order_status ADD VALUE 'refunded';

-- the "down" migration someone wrote:
ALTER TYPE order_status DROP VALUE 'refunded';
```
```text
ERROR:  dropping an enum value is not implemented
```

The only real reverse is creating a new type, converting every column, and dropping the old type: a full migration of its own.

**4. Down migrations are almost never tested.** They are written once, run zero times, and executed for the first time during an incident, at the worst possible moment, against production.

**5. Rolling back the schema under running code breaks the code.** If new code is already live and uses the new column, running down while it runs causes errors everywhere. Rollback order would have to be "code first, then schema", which is exactly the hard part.

| Change | Is "down" a real undo? |
|---|---|
| Add table / column / index (no data yet) | Yes |
| Add a constraint | Yes |
| Add column, then users write data | No: down deletes the data |
| Drop column or table | No: the data is gone (unless backed up) |
| Lossy type change (`numeric → integer`, `text → varchar(20)`, `timestamptz → date`) | No |
| Data transformation (merge first + last name, normalise emails) | Usually no |
| Add enum value | No direct reverse |
| Rename | Yes in SQL, but breaks running code either way |

## Roll Forward vs Roll Back

:::eli10 A wrong turn in the car
You take a wrong turn. You could reverse all the way back down the road, against the traffic. Or you could drive forward to the next roundabout and come back the right way. Reversing feels like "undo", but driving forward is usually safer.
:::

- **Roll back** means returning to the previous state: deploy the previous code, and maybe run down migrations.
- **Roll forward** means fixing the problem with a **new** change: a hotfix in code and/or a new corrective migration.

Most experienced teams follow these rules:

1. **Roll back code, roll forward schema.** Because every migration is backward compatible (Chapter 5: the old code works with the new schema), you can always redeploy the previous app version without touching the database. The schema stays; nobody runs down in production.
2. **Fix bad schema changes with a new migration.** A wrong index, a wrong default, a constraint that is too strict: write migration `N+1` that corrects it, ship it through the normal pipeline.
3. **Restore data from backups, not from down files.** If data was lost or damaged, recover it from a backup copy (below), then merge it back.

```mermaid
flowchart TD
  A["Problem after deploy"] --> B["Is it the code or the schema?"]
  B -->|"code bug"| C["Redeploy previous app version"]
  B -->|"schema problem"| D["Is data lost or damaged?"]
  D -->|"no"| E["Roll forward: corrective migration"]
  D -->|"yes"| F["Stop the damage, restore data from backup"]
  F --> G["Merge restored data, then corrective migration"]
  C --> H["Old code works with new schema? It must, by design"]
```

When is running a down migration in production acceptable? When the migration only **added** something, no data has been written to it, and the code using it is already rolled back. Even then, a corrective forward migration (`DROP INDEX ...` as migration `N+1`) is usually cleaner, because the history table stays an honest record of what happened.

## Preparing for Risky Changes

:::eli10 Photocopy before you write on it
Before you write all over an important form, you photocopy it. If you make a mess, you start again from the copy. Before a risky migration, you make a copy of the data you might destroy.
:::

The best recovery is the one you prepared before the change. Pick the lightest tool that covers the risk.

### Keep a backup copy of what you are about to destroy

Before dropping a column or overwriting values, copy them into a side table in the same database. It is fast, needs no special access, and makes undo a simple SQL statement:

```sql
-- Before the risky migration: save exactly what will be destroyed
CREATE TABLE backup_20260310_customers_city AS
SELECT id, city FROM customers;

-- The risky migration
ALTER TABLE customers DROP COLUMN city;

-- Oops: a report still needs city. Recover it:
ALTER TABLE customers ADD COLUMN city text;
UPDATE customers c SET city = b.city
FROM backup_20260310_customers_city b
WHERE b.id = c.id;

SELECT name, city FROM customers ORDER BY id LIMIT 4;
```
```text
    name     |   city
-------------+----------
 Asha Patel  | Mumbai
 Ben Carter  | London
 Chen Wei    | Shanghai
 Diana Lopez | Madrid
(4 rows)
```

Put a date in the name, record it in the migration's description, and drop the backup table in a later migration once you are confident (a week, a month: whatever your team agrees).

### Rename before you drop

For whole tables, a rename is an instant, reversible "soft delete":

```sql
-- Release N: the table is no longer used by code. Instead of DROP:
ALTER TABLE reviews RENAME TO zz_drop_after_20260410_reviews;

-- If something breaks, undo is instant:
ALTER TABLE zz_drop_after_20260410_reviews RENAME TO reviews;
SELECT count(*) AS reviews_back FROM reviews;
```
```text
 reviews_back
--------------
           18
(1 row)
```

If nothing complains during the waiting period, a later migration drops the renamed table. Anything still using the old name fails loudly and early with "relation does not exist", which is exactly the signal you want while undo is still one statement.

### Dump the affected tables

For larger tables, or when you want the copy outside the database, dump just the tables the migration touches (shown, not run here):

```bash
pg_dump "$DATABASE_URL" --format=custom --table=public.customers \
  --file=pre-0042-customers.dump

# Later, restore into a side table or a scratch database to compare or merge
pg_restore --dbname="$SCRATCH_URL" --no-owner pre-0042-customers.dump
```

### Snapshots and branches

Managed platforms can copy a whole database before a change:

```bash
# AWS RDS: a manual snapshot (restores create a NEW instance)
aws rds create-db-snapshot \
  --db-instance-identifier shop-prod \
  --db-snapshot-identifier shop-prod-pre-0042

# Neon: an instant copy-on-write branch of production
neonctl branches create --name pre-0042 --project-id "$NEON_PROJECT_ID"
```

Snapshots are cheap insurance before big changes. Remember their limits: restoring a snapshot replaces **everything**, including good writes that happened after it, so they are usually used to restore *to the side* and copy data back (below), not to overwrite production. Neon-style branches are also excellent for **rehearsing** a migration on a full copy of production data before running it for real.

### Rehearse on a copy

The best preparation for a risky migration is running it on a recent copy of production (restored backup, branch, or anonymised clone) and measuring: how long it takes, which locks it takes, how much WAL it writes, whether the backfill finishes. Surprises in rehearsal are free; surprises in production are incidents.

## Recovering Data with Point-in-Time Recovery

:::eli10 A time machine with a notebook
Imagine the database keeps a diary of every single change, in order, with the time. If you also have a photo of the database from last night, you can rebuild it as it was at any minute since: start from the photo and replay the diary up to 10:14, then stop. That is point-in-time recovery.
:::

PostgreSQL's **point-in-time recovery (PITR)** combines a **base backup** (a physical copy of the data directory) with the archived **write-ahead log** (WAL), which records every change. Restoring the base backup and replaying WAL up to a chosen moment rebuilds the database exactly as it was at that moment. Volume 3 Chapter 14 covers the setup; managed services (RDS, Cloud SQL, Azure, Neon, Supabase) offer it as a button or an API call.

The recovery target is set in `postgresql.conf` on the **new** server, with an empty `recovery.signal` file in the data directory (PostgreSQL 12+):

```pgsql
-- postgresql.conf on the restore server (shown, not run)
restore_command = 'cp /mnt/wal-archive/%f %p'
recovery_target_time = '2026-03-10 10:14:00+00'   -- one minute before the bad migration
recovery_target_action = 'promote'
```

The crucial idea: **restore to the side, never over production.** Between the bad migration and the moment you noticed, customers kept placing orders and updating profiles. Rewinding all of production to 10:14 would destroy those good writes. Instead:

1. Restore a **new** server to just before the bad change.
2. Copy the damaged table (or just the affected rows) from it into production as a separate table (`restored_customers`).
3. **Merge** carefully: put back the old values only where the bad migration damaged them and nobody has changed the row since.

```mermaid
sequenceDiagram
  participant P as Production
  participant R as Restored copy at 10:14
  P->>P: 10:15 bad migration damages emails
  P->>P: 10:15 to 11:00 normal writes continue
  R->>R: restore base backup, replay WAL to 10:14
  R->>P: copy customers id and email as restored_customers
  P->>P: merge rows damaged and untouched since 10:15
```

Here is the merge step, simulated in one database. A bad migration lowercased and truncated emails at 10:15; one customer has legitimately changed their email since; the restored copy holds the values from 10:14:

```sql
ALTER TABLE customers ADD COLUMN updated_at timestamptz NOT NULL
  DEFAULT '2026-03-01 00:00+00';

-- The restored copy from the side server (values as of 10:14)
CREATE TABLE restored_customers AS SELECT id, email FROM customers;

-- 10:15 the bad migration damages every email
UPDATE customers SET email = left(email, 3) || '@x';

-- 10:40 a customer legitimately changes their email in the app
UPDATE customers SET email = 'ben.new@example.com', updated_at = '2026-03-10 10:40+00'
WHERE id = 2;

-- The merge: restore only rows damaged by the migration and untouched since
BEGIN;
UPDATE customers c
SET email = r.email
FROM restored_customers r
WHERE r.id = c.id
  AND c.updated_at < '2026-03-10 10:15+00'      -- nobody changed it after the incident
  AND c.email IS DISTINCT FROM r.email;
SELECT id, email FROM customers WHERE id <= 4 ORDER BY id;
COMMIT;
```
```text
UPDATE 11

 id |        email
----+---------------------
  1 | asha@example.com
  2 | ben.new@example.com
  3 | chen@example.com
  4 | diana@example.com
(4 rows)

COMMIT
```

Customer 2 keeps the new email they entered at 10:40; everyone else gets their original email back. Without an `updated_at` column (or an audit log) you could not tell these cases apart, which is one more reason to keep one on important tables (Volume 2).

### Transactions are your first safety net for manual fixes

During an incident you will often run fixes by hand. Always do it inside a transaction, check the effect, and only then commit:

```sql
BEGIN;
UPDATE orders SET status = 'cancelled';          -- forgot the WHERE!
SELECT count(*) AS rows_changed FROM orders WHERE status = 'cancelled';
ROLLBACK;                                        -- 28 rows? that is not what we meant
SELECT count(*) AS cancelled_now FROM orders WHERE status = 'cancelled';
```
```text
 rows_changed
--------------
           28
(1 row)

ROLLBACK

 cancelled_now
---------------
             2
(1 row)
```

The count inside the transaction showed 28 instead of the expected 1 or 2, so the change was rolled back and nothing happened. A good habit is to write the expected number down *before* running the `UPDATE`, and compare.

## Failed and Half-Applied Migrations

:::eli10 The half-built Lego model
You stopped building at step 12, but the booklet says you finished step 14. Or it says step 12, but you actually did half of step 13. Before you carry on, you look at the model itself, not the booklet, and work out where you really are.
:::

When a migration fails, there are two things to inspect: the **database** (what really exists) and the **history table** (what the tool believes). Recovery means making them agree, then moving forward.

### Case 1: a transactional migration failed

This is the common, easy case on PostgreSQL. The transaction rolled back, so the schema is unchanged (Chapter 2). The tool may have recorded the failure:

- **Prisma** keeps a row with `finished_at` NULL; `migrate deploy` stops with P3009 until you run `prisma migrate resolve --rolled-back <name>`.
- **Flyway** keeps a row with `success = false`; run `flyway repair` to remove it.
- **golang-migrate** marks the version dirty; run `migrate force <previous version>`.

Then fix the migration and deploy again. Is it acceptable to **edit** the failed migration file? Only if it **never succeeded anywhere** that matters. If it succeeded on staging but failed in production (for example because production has data staging does not), leave it untouched and add a new migration that makes it pass, or you create two histories.

### Case 2: a non-transactional migration stopped half way

`CREATE INDEX CONCURRENTLY`, a multi-step file run statement by statement, a MySQL migration, or a data job: part of the work may be done. Do **not** guess. Check each object the migration was supposed to create:

```sql
-- The migration was meant to: add orders.channel, build an index on it,
-- and add a CHECK constraint. It was killed during the index build.
ALTER TABLE orders ADD COLUMN channel text;

SELECT 'column orders.channel' AS expected_object,
       EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_name = 'orders' AND column_name = 'channel') AS present
UNION ALL
SELECT 'index orders_channel_idx (valid)',
       coalesce((SELECT indisvalid FROM pg_index
                 WHERE indexrelid = to_regclass('orders_channel_idx')), false)
UNION ALL
SELECT 'constraint orders_channel_check',
       EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_channel_check');
```
```text
         expected_object          | present
----------------------------------+---------
 column orders.channel            | t
 index orders_channel_idx (valid) | f
 constraint orders_channel_check  | f
(3 rows)
```

Now you know exactly where you are. Two ways forward:

- **Complete it by hand** (drop any invalid index, run the remaining statements), then mark the migration as applied.
- **Undo the partial work** (drop the column), then mark it as not applied (or rolled back) and let the tool run it again after you fix the cause.

Make the database match one clear state first, then fix the bookkeeping. Never the other way round.

### Case 3: the migration succeeded but was wrong

The SQL ran, the tool recorded success, and then you notice it set the wrong default, or a data migration converted values incorrectly. Do not edit history. **Roll forward**: a new migration fixes the schema, and if data was damaged, restore it from a backup table or PITR (above) and merge.

### Case 4: the deploy was killed mid-migration

A pipeline timeout or a pod eviction kills the migration process. On PostgreSQL the server notices the dropped connection and rolls back the open transaction, and advisory locks are released automatically. Table-based locks (Knex, Liquibase) stay set and must be cleared after you confirm nothing is running: `npx knex migrate:unlock` or `liquibase release-locks`. Before retrying, check `pg_stat_activity` that the old backend has really gone; a statement that was waiting on a lock can linger briefly.

## Fixing Migration History

Every tool has a way to edit its bookkeeping **without running SQL**. These commands are powerful and dangerous: they make the tool believe something about the database. Use them only after you have verified the database state by hand.

| Tool | Mark as applied | Mark as not applied / failed cleared | Other |
|---|---|---|---|
| Prisma | `migrate resolve --applied <name>` | `migrate resolve --rolled-back <name>` | `migrate status` |
| Flyway | `migrate -skipExecutingMigrations=true` (edition-dependent) | `repair` (removes failed rows, realigns checksums) | `baseline` |
| Liquibase | `changelog-sync`, `mark-next-changeset-ran` | `rollback-count` (runs rollback SQL) | `clear-checksums`, `release-locks` |
| golang-migrate | `force <version>` | `force <previous version>` | `version` |
| node-pg-migrate | `up --fake` | `down --fake` | `--dry-run` |
| Django | `migrate <app> <name> --fake` | `migrate <app> <previous> --fake` | `showmigrations` |
| Alembic | `stamp <revision>` | `stamp <previous revision>` | `current`, `history` |
| Atlas | `migrate set <version>` | `migrate set <previous version>` | `migrate status` |
| Knex / Drizzle | insert a row into the history table by hand | delete the row by hand | `migrate:unlock` (Knex) |

### A typical case: a hotfix was applied by hand

At 3 a.m. during an incident, someone created a missing index directly in production. The next morning the team writes the proper migration so every environment gets it. When that migration reaches production, it would fail ("relation already exists"). The fix: verify that production really has the same object, then mark the migration as applied there. With a tool like Prisma that is one command; with a plain history table it looks like this:

```sql
CREATE TABLE schema_migrations (version text PRIMARY KEY, name text NOT NULL);
INSERT INTO schema_migrations VALUES ('20260301090000', 'init');

-- 03:00 the hotfix, typed by hand in production
CREATE INDEX orders_customer_id_idx ON orders (customer_id);

-- Next day: migration 20260311090000 contains the same CREATE INDEX.
-- Production check first: does an identical, valid index exist?
SELECT i.indexrelid::regclass AS index_name, i.indrelid::regclass AS on_table,
       pg_get_indexdef(i.indexrelid, 1, true) AS key_column,
       i.indisunique AS is_unique, i.indisvalid AS is_valid
FROM pg_index i
WHERE i.indexrelid = to_regclass('orders_customer_id_idx');

-- Only after the check matches the migration: record it without running it
INSERT INTO schema_migrations VALUES ('20260311090000', 'index_orders_customer_id');
SELECT version, name FROM schema_migrations ORDER BY version;
```
```text
       index_name       | on_table | key_column  | is_unique | is_valid
------------------------+----------+-------------+-----------+----------
 orders_customer_id_idx | orders   | customer_id | f         | t
(1 row)

INSERT 0 1

    version     |           name
----------------+--------------------------
 20260301090000 | init
 20260311090000 | index_orders_customer_id
(2 rows)
```

Compare this with the migration's SQL (`pg_get_indexdef(indexrelid)` prints the full `CREATE INDEX` statement) word for word (same columns, same order, same `WHERE` for partial indexes, same uniqueness). If anything differs, drop the hand-made index (concurrently) and let the migration create the real one instead.

:::warning Never "fix" history to make an error go away
`force`, `repair`, `resolve --applied` and `--fake` change only what the tool believes. If you mark a migration as applied when its changes are not really in the database, the next migrations build on a schema that does not exist, and the failure moves somewhere harder to debug. Always: inspect the database, make it match a known state, *then* align the history.
:::

## Irreversible Changes and How to Plan Them

:::eli10 Cutting a cake
Once you cut the cake, it is cut. So before cutting, you check: is everybody here, is it the right cake, is the knife clean? Then you cut once, cleanly. Irreversible database changes deserve the same pause before the cut.
:::

Some changes cannot be undone by any migration: dropping columns or tables, deleting rows, lossy type changes, merging or splitting values, removing enum values, rewriting ids, and anything that triggers external side effects (emails sent, payments made, webhooks fired). You cannot make them reversible. You can make them **safe**:

1. **Make the irreversible step as small and late as possible.** With expand and contract (Chapter 5), all the risky work happens while the old structure still exists. The only irreversible step is the final contract, after everything is verified.
2. **Wait.** Leave days or weeks between "nothing uses this any more" and "drop it". Logs and errors will tell you if you were wrong.
3. **Back up exactly what you destroy**: a backup table, a dump, a snapshot, and confirm that PITR covers the time window.
4. **Rehearse** on a copy of production, and time it.
5. **Write the runbook**, with a clear **point of no return**.
6. **Get a second pair of eyes** to approve the runbook, not just the SQL.

A runbook for dropping the old `customers.city` column after a rename might look like this:

```text
Runbook: contract step for city -> town (migration 20260410090000)
Owner: on-call DB engineer        Reviewer: team lead

Pre-checks (all must pass)
  [ ] No query in pg_stat_statements references customers.city for 14 days
  [ ] All app versions deployed in the last 14 days read and write town only
  [ ] SELECT count(*) FROM customers WHERE town IS DISTINCT FROM city  ->  0
  [ ] Backup table backup_20260410_customers_city created and row count matches
  [ ] Latest base backup < 24 h old; WAL archiving healthy (PITR window covers today)

Steps
  1. Drop sync trigger and function              (reversible: recreate from migration 0031)
  2. --- POINT OF NO RETURN ---
     ALTER TABLE customers DROP COLUMN city;      (lock_timeout 3s, retry 5x)
  3. Verify app error rate and key metrics for 30 minutes

If something goes wrong
  Before step 2: recreate the trigger, stop, investigate.
  After step 2:  ADD COLUMN city text; restore values from the backup table; redeploy
                 the previous release only if it still reads city.
Cleanup: drop backup_20260410_customers_city in migration 20260510090000.
```

### A rollback plan in every pull request

A light version of this belongs in **every** migration pull request, so reviewers know the escape route before approving:

```text
Rollback plan
- Reversible?        Yes: the column is new and nullable; previous app version ignores it.
- Code rollback:     Safe at any time (backward compatible).
- Schema rollback:   Not needed; a forward migration can drop the column if abandoned.
- Data at risk:      None (no existing data is modified).
- Backup taken:      Not required.
```

For an irreversible change, the same template forces the answer: "Not reversible; backup table X; point of no return at step N; approved by Y".

## Practice

:::question Q1. Give three reasons why a down migration may not restore the previous state.
**Answer:** (1) Data written to new structures after the up migration is destroyed by down. (2) Lossy up migrations (type narrowing, data transformations, drops) cannot recreate the lost values. (3) Some operations have no reverse (removing an enum value). Also: down migrations are rarely tested, and running them under live new code causes errors.
:::

:::question Q2. What does "roll back code, roll forward schema" mean, and what makes it possible?
**Answer:** When a deploy goes wrong, you redeploy the previous application version but leave the database schema as it is; schema problems are fixed with a new corrective migration. It works because every migration is designed to be backward compatible (expand and contract), so the old code runs fine against the new schema.
:::

:::question Q3. Why do you restore a point-in-time backup to a separate server instead of over production?
**Answer:** Good writes happened between the bad change and its discovery. Restoring over production would erase them. Restoring to the side lets you copy only the damaged data back and merge it with care, keeping everything written since.
:::

:::question Q4. What does this block show in its final query, and why?
```sql
CREATE TABLE backup_prices AS SELECT id, price FROM products;
UPDATE products SET price = round(price);
UPDATE products p SET price = b.price FROM backup_prices b WHERE b.id = p.id;
SELECT count(*) AS prices_changed
FROM products p JOIN backup_prices b USING (id)
WHERE p.price IS DISTINCT FROM b.price;
```
```text
 prices_changed
----------------
              0
(1 row)
```
**Answer:** `0`. The rounding destroyed the cents, but the backup table held the original prices, and the restore `UPDATE ... FROM` put every one of them back. This is the cheapest possible undo for a data change: copy before you modify.
:::

:::question Q5. A `CREATE INDEX CONCURRENTLY` migration was killed. What do you check, and what are your two options?
**Answer:** Check whether the index exists and whether `pg_index.indisvalid` is true, and what the history table says. Either finish by hand (drop the invalid index, create it again concurrently, then mark the migration applied) or undo (drop the invalid index, leave the migration unapplied, fix the cause, rerun it). Make the database consistent first, then align the history.
:::

:::question Q6. What do `prisma migrate resolve --applied`, `flyway repair` and `migrate force` have in common, and what is the main risk?
**Answer:** They only change the tool's history table; they run no schema SQL. The risk is marking something as applied when the database does not really contain those changes (or the reverse), so later migrations run against the wrong schema. Verify the real database state before using them.
:::

:::question Q7. Why is a rename to `zz_drop_after_<date>_<name>` a useful step before dropping a table?
**Answer:** It is instant and fully reversible (rename it back), but anything still using the table fails immediately and loudly. After a waiting period with no failures, a later migration drops it with confidence. A direct `DROP TABLE` gives no such safety window.
:::

:::exercise Undo a bad data migration with a backup table
A migration was supposed to cancel only `pending` orders older than 30 days, but a bug cancelled every order placed in September and October 2025. Luckily the migration saved `id` and `status` of every row it touched into a backup table first. Write the backup step, the buggy update, and the repair, and show the statuses of those orders before, after the bug, and after the repair.

**Solution**

```sql
SELECT id, status FROM orders
WHERE ordered_at >= '2025-09-01' AND ordered_at < '2025-11-01' ORDER BY id;

-- The migration, with its safety copy
CREATE TABLE backup_20260312_orders_status AS
SELECT id, status FROM orders
WHERE ordered_at >= '2025-09-01' AND ordered_at < '2025-11-01';

UPDATE orders SET status = 'cancelled'                 -- the bug: wrong filter
WHERE ordered_at >= '2025-09-01' AND ordered_at < '2025-11-01';
SELECT string_agg(id || ':' || status, ', ' ORDER BY id) AS after_bug FROM orders
WHERE ordered_at >= '2025-09-01' AND ordered_at < '2025-11-01';

-- The repair (a new, forward migration)
UPDATE orders o SET status = b.status
FROM backup_20260312_orders_status b
WHERE b.id = o.id AND o.status IS DISTINCT FROM b.status;

SELECT id, status FROM orders
WHERE ordered_at >= '2025-09-01' AND ordered_at < '2025-11-01' ORDER BY id;
```
```text
 id | status
----+---------
 22 | shipped
 23 | paid
 24 | paid
 25 | pending
(4 rows)

SELECT 4

UPDATE 4

                       after_bug
--------------------------------------------------------
 22:cancelled, 23:cancelled, 24:cancelled, 25:cancelled
(1 row)

UPDATE 4

 id | status
----+---------
 22 | shipped
 23 | paid
 24 | paid
 25 | pending
(4 rows)
```

The bug turned shipped, paid and pending orders into cancelled ones; after the repair the first and last results match. Because the backup was taken inside the migration, the repair needed no restore from a server backup. Ship the repair as a new migration so every environment gets the same fix, and keep the backup table until the next release.
:::

:::exercise Reconcile a half-applied migration
Migration `0042` should (1) create table `gift_cards`, (2) add `orders.gift_card_code`, (3) add a foreign key from it. The deploy log shows it was killed, and the tool runs statements one by one without a transaction. Write a state-check query, then complete the migration by hand and record it in a `schema_migrations` table.

**Solution**

```sql
CREATE TABLE schema_migrations (version text PRIMARY KEY);
INSERT INTO schema_migrations VALUES ('0041');
-- What actually ran before the kill:
CREATE TABLE gift_cards (code text PRIMARY KEY, balance numeric(10, 2) NOT NULL);

-- 1. State check
SELECT to_regclass('gift_cards') IS NOT NULL AS has_table,
       EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_name = 'orders'
                 AND column_name = 'gift_card_code') AS has_column,
       EXISTS (SELECT 1 FROM pg_constraint
               WHERE conname = 'orders_gift_card_code_fkey') AS has_fk,
       EXISTS (SELECT 1 FROM schema_migrations WHERE version = '0042') AS recorded;

-- 2. Complete the remaining steps and record, in one transaction
BEGIN;
ALTER TABLE orders ADD COLUMN gift_card_code text;
ALTER TABLE orders ADD CONSTRAINT orders_gift_card_code_fkey
  FOREIGN KEY (gift_card_code) REFERENCES gift_cards (code);
INSERT INTO schema_migrations VALUES ('0042');
COMMIT;

SELECT version FROM schema_migrations ORDER BY version;
```
```text
CREATE TABLE

INSERT 0 1

CREATE TABLE

 has_table | has_column | has_fk | recorded
-----------+------------+--------+----------
 t         | f          | f      | f
(1 row)

BEGIN

ALTER TABLE

ALTER TABLE

INSERT 0 1

COMMIT

 version
---------
 0041
 0042
(2 rows)
```

The check showed only step 1 had run. Steps 2 and 3 plus the history row went in one transaction, so the database and the history now agree. Lesson for next time: run multi-step migrations in a transaction so a kill leaves nothing half done.
:::

:::exercise Write a rollback plan
Your pull request adds migration `20260415090000_split_customer_name`, which adds `first_name` and `last_name`, backfills them from `name`, and (in a later release) will drop `name`. Write the rollback plan for this pull request and for the later contract release, then run the backfill and show the check that must pass before the contract step.

**Solution**

```text
PR 1 (expand + backfill)
- Reversible?      Yes. New nullable columns; name is untouched; old code unaffected.
- Code rollback:   Safe at any time.
- Data at risk:    None (name is the source of truth until the contract release).
PR 2 (contract: drop name)
- Reversible?      No. Point of no return = DROP COLUMN name.
- Pre-checks:      mismatch query returns 0; no code reads name for 14 days.
- Backup:          backup_<date>_customers_name (id, name) created in the same migration.
- Recovery:        re-add name, fill from backup table.
```

```sql
ALTER TABLE customers ADD COLUMN first_name text, ADD COLUMN last_name text;
UPDATE customers
SET first_name = split_part(name, ' ', 1),
    last_name  = substr(name, length(split_part(name, ' ', 1)) + 2);

-- Must return 0 before the contract release
SELECT count(*) AS mismatches FROM customers
WHERE name IS DISTINCT FROM first_name || ' ' || last_name;
```
```text
 mismatches
------------
          0
(1 row)
```

Zero mismatches for the sample names. Real names are messier (single names, several surnames, prefixes), which is exactly why this check must run, and why the backup of `name` is kept after the drop.
:::

:::remember
- Down migrations restore schema at best, never data written or destroyed in between; many changes have no true reverse.
- Default to rolling back code and rolling forward schema; it works because migrations are backward compatible.
- Before risky changes, save what you will destroy: backup tables, renames instead of drops, dumps, snapshots or branches.
- Point-in-time recovery restores to the side; merge back only damaged rows that nobody changed since.
- Run manual fixes inside a transaction and check row counts before committing.
- For a failed migration, inspect the real database first, make it match a known state, then fix the history.
- Repair commands (`resolve`, `repair`, `force`, `--fake`, `stamp`) change bookkeeping only; never use them to hide an error.
- Plan irreversible changes with expand and contract, a waiting period, backups, rehearsal and a runbook with a clear point of no return.
:::
