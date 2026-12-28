# Migrations

:::goals
- Change tables with numbered, tested steps
- Change without a break while users work
- Know which commands block
- Fill large amounts of data safely
:::

## A diary of changes

:::eli10 Building instructions
You build a castle out of bricks. If you write down each step ("Step 14: put a flag on the left tower"), your friend can build exactly the same castle, and you know at which step you are. If you simply build on, nobody can do it a second time.
:::

A **migration** is a numbered file with a change. The database itself notes in a table which ones have already been done.

```text noout
migrations/
  0001_create_customers.sql
  0002_create_orders.sql
  0003_orders_add_delivery_date.sql
```

The rules:

1. Every change goes through a migration, never by hand.
2. They are in Git, together with the code that needs them.
3. A migration that has run somewhere is **never** changed. Mistake? Write a new one.
4. Small steps: one topic for each file.
5. They run automatically, exactly once, before the new program version starts.

A mini tool shows that there is no magic behind it:

```python
import sqlite3

MIGRATIONS = {
    1: "CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL)",
    2: "ALTER TABLE customers ADD COLUMN email TEXT",
}

def migrate(db):
    db.execute("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY)")
    done = {v for (v,) in db.execute("SELECT version FROM schema_migrations")}
    for version in sorted(MIGRATIONS.keys() - done):
        with db:
            db.execute(MIGRATIONS[version])
            db.execute("INSERT INTO schema_migrations VALUES (?)", (version,))
        print("applied", version)

db = sqlite3.connect(":memory:")
migrate(db)
migrate(db)
print([c[1] for c in db.execute("PRAGMA table_info(customers)")])
```

```text
applied 1
applied 2
['id', 'name', 'email']
```

Real tools: Alembic (Python), Prisma, Drizzle and node-pg-migrate (Node.js), Flyway and Liquibase (Java), Atlas, golang-migrate, dbmate.

## Changing while people are working

:::eli10 A new bridge
The old bridge is too narrow. You do not tear it down first. You build the new one next to it, open it, wait until everybody uses it, and only then remove the old one.
:::

During a deployment, old and new program versions run at the same time. So the database must fit **both**:

```mermaid
flowchart LR
  A["1. Expand: add the new thing"] --> B["2. Program writes both"]
  B --> C["3. Fill old rows"]
  C --> D["4. Program reads the new one"]
  D --> E["5. Contract: remove the old thing"]
```

Example: `name` becomes `full_name`. With a simple `RENAME`, all old servers would immediately fail. The five steps take several deployments, sometimes over weeks, and nobody notices anything.

## What blocks?

`ALTER TABLE` takes a lock that keeps everybody out, even readers. That is usually only for milliseconds, but some commands hold it for minutes:

| Command (PostgreSQL) | Dangerous? | Better |
|---|---|---|
| add a column, also with a fixed default | no | |
| `CREATE INDEX` | blocks writing | `CREATE INDEX CONCURRENTLY` |
| foreign key, `CHECK` | checks everything | `NOT VALID`, then `VALIDATE` |
| `SET NOT NULL` | reads everything | first `CHECK (… IS NOT NULL) NOT VALID`, validate, then set |
| change a type (`int` → `bigint`) | rewrites the table | new column, copy, switch |
| delete a column | no, but old programs fail | first remove it from the code |
| `VACUUM FULL`, `CLUSTER` | blocks everything | `pg_repack` |

And the trap that surprises everybody: even a **quick** `ALTER TABLE` must wait until running queries on the table have ended. While it waits, all later ones queue up **behind it**. A single long report can thus stop the whole app. Protection:

```sql
SET lock_timeout = '2s';
ALTER TABLE products ADD COLUMN weight_grams int;
SELECT column_name, is_nullable FROM information_schema.columns
WHERE table_name = 'products' AND column_name = 'weight_grams';
```

```text
 column_name  | is_nullable
--------------+-------------
 weight_grams | YES
(1 row)
```

If the lock does not come within two seconds, the migration gives up, and you try again a little later.

## Filling a lot of data

`UPDATE big_table SET x = …` for 50 million rows: a long transaction, all rows locked, disk full. Do it in portions:

```sql
-- db: empty
CREATE TABLE users (id int PRIMARY KEY, name text, full_name text);
INSERT INTO users SELECT n, 'user ' || n FROM generate_series(1, 25000) n;

CREATE PROCEDURE backfill(batch int) LANGUAGE plpgsql AS $$
DECLARE last int := 0; n int; rounds int := 0;
BEGIN
  LOOP
    WITH part AS (SELECT id FROM users WHERE id > last AND full_name IS NULL ORDER BY id LIMIT batch),
         done AS (UPDATE users u SET full_name = u.name FROM part WHERE u.id = part.id RETURNING u.id)
    SELECT count(*), max(id) INTO n, last FROM done;
    EXIT WHEN n = 0;
    rounds := rounds + 1;
    COMMIT;                               -- release the locks after each portion
  END LOOP;
  RAISE NOTICE '% portions', rounds;
END $$;
CALL backfill(10000);
SELECT count(*) AS missing FROM users WHERE full_name IS NULL;
```

```text
NOTICE:  3 portions
CALL

 missing
---------
       0
(1 row)
```

In practice, do this in a script outside the migration, with a short pause between the portions. It must be able to stop and continue at any time.

## Back?

Going back sounds good, but a deleted column cannot be restored by a "down" migration: the data is gone. In production, most teams therefore go **forward**: a new migration repairs it. The safety comes from the expand-contract method: the old program version still works at any time.

Before something dangerous: a backup that can be restored, and a test on a copy with the real amount of data. A migration that takes 0.1 seconds on your computer may take an hour with 200 million rows.

## In CI

1. Build an empty database, run all migrations: do they work from the beginning?
2. Compare the result with the models in the code: is something missing?
3. A linter for dangerous commands (*Squawk*, *strong_migrations*, Atlas).
4. Only one end: two developers must not have created number 0042 at the same time.

## Practice

:::question Q1. Why may you not change a migration that has already run?
**Answer:** The database has noted it as done and will not run it again. New databases would look different from old ones.
:::

:::question Q2. Which steps does expand and contract have?
**Answer:** Add the new thing, write both, fill old rows, read the new one, remove the old one.
:::

:::question Q3. Why can a quick ALTER TABLE stop the app?
**Answer:** It waits for running queries on the table, and everybody else queues up behind it. Set a `lock_timeout`.
:::

:::question Q4. Why fill large tables in portions?
**Answer:** Each portion is a short transaction. Locks are released quickly, and an interruption loses little.
:::

:::question Q5. Is adding a column with a default value dangerous?
**Answer:** Not in modern PostgreSQL (since version 11), if the value is fixed: the table is not rewritten.
:::

:::exercise Plan it
`orders.customer_email` (text) is to become `orders.customer_id` (foreign key). 80 million rows, without a break. Write the steps.

**Solution**

1. `ADD COLUMN customer_id bigint` (empty). 2. `CREATE INDEX CONCURRENTLY` on it. 3. Deploy: the program writes both columns. 4. Fill the old rows in portions; list e-mails without a customer and solve them. 5. Foreign key `NOT VALID`, then `VALIDATE`. 6. `CHECK (customer_id IS NOT NULL) NOT VALID`, `VALIDATE`, `SET NOT NULL`. 7. Deploy: the program reads only `customer_id`. 8. Deploy: no longer writes `customer_email`. 9. Weeks later: `DROP COLUMN customer_email`.
:::

:::exercise An emergency
A migration has been hanging for three minutes, and the website does not answer. What do you do?

**Solution**

1. In `pg_stat_activity`, find the waiting `ALTER TABLE` and end it with `pg_cancel_backend(pid)`: the queue behind it immediately moves on. 2. With `pg_blocking_pids(pid)`, find out what it was waiting for: usually a long report or a forgotten transaction. 3. End that one or wait. 4. Run the migration again with `lock_timeout`. 5. From then on, set `lock_timeout` for all migrations as the default.
:::

:::remember
- Numbered files in Git, never changed afterwards, applied automatically.
- Expand → write both → fill → read new → contract.
- `CONCURRENTLY`, `NOT VALID`, `lock_timeout`.
- Large amounts in portions, outside the migration.
- Forward instead of back; test on realistic amounts.
:::
