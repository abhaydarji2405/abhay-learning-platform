# Why Schema Migrations Exist

:::goals
- Explain why a database schema needs version control just like application code
- Describe what a migration file is, how versions are ordered and what the history table records
- Simulate a migration history table in SQL and find which migrations are still pending
- Write matching up and down migrations and know when a down migration makes sense
- Tell seeds, reference data and migrations apart, and keep each in the right place
- Compare state-based (declarative diff) and change-based (imperative) migrations
- Walk through the full lifecycle of a migration from a laptop to production
:::

## The Problem: One Schema, Many Copies

:::eli10 The class notebook
Imagine your whole class shares one notebook layout. Every page must have the same columns: name, date, homework. One day the teacher says "add a column for the grade". If each kid draws the new column by hand, some will put it on the left, some on the right, some will forget. Next week the teacher says "rename homework to task", and now nobody's notebook matches anybody else's. What the class needs is a numbered list of changes on the board: "Change 1: add grade column on the right. Change 2: rename homework to task." Every kid applies the changes they have not done yet, in order. Then every notebook ends up the same.
:::

In Volumes 1 and 2 you created tables with `CREATE TABLE` and changed them with `ALTER TABLE`. You typed the commands, they ran, done. That works when there is one database and one person.

A real product has many copies of the same database:

- Every developer has a local database (often in Docker).
- CI creates a fresh database for every test run.
- There is a staging (or preview) database for testing before release.
- There is production, the one with real customers' data.
- Sometimes there are more: a demo database, one database per customer, one per pull request.

All of them must have **the same schema** (the same tables, columns, types, constraints and indexes) at the moment the matching application code runs against them. And the schema changes all the time: a new feature needs a new column, a bug fix needs a new constraint, a slow page needs a new index.

So you have a coordination problem:

| Question | Without a system |
|---|---|
| "Which changes has production got?" | Somebody remembers. Or nobody does. |
| "I pulled main and the app crashes" | A teammate added a column and you did not |
| "Staging works, production fails" | Somebody ran a fix on staging by hand |
| "Can we rebuild the database from scratch?" | Only from a dump of unknown age |
| "Who changed this column and why?" | No history at all |

The classic bad answers are "send each other SQL snippets in chat" and "copy a dump of the production schema around". Both fail the same way: there is no record of **which changes were applied where**, and no guaranteed **order**.

:::note What application developers already know
You already solved this problem for code. Git gives every change a place in history, and everybody can move to the same version. Schema migrations bring that idea to the database. The difference is that a database is not just code: it holds data that must survive every change. You cannot "check out" an old database version the way you check out an old commit.
:::

## What a Migration Is

:::eli10 Lego building steps
A Lego instruction booklet does not show you only the finished castle. It shows step 1, step 2, step 3. If you stopped at step 12 yesterday, today you continue from step 13. You never redo step 5, and you never skip to step 20. Migrations are the numbered building steps for your database.
:::

A **migration** is a small file that describes **one change** to the schema, plus a version that says where it goes in the order. A folder of migrations is the full recipe for building your schema from nothing:

```text
db/migrations/
├── 20260301090000_create_customers.sql
├── 20260302143000_create_orders.sql
├── 20260310101500_add_customers_phone.sql
└── 20260315170000_index_orders_customer_id.sql
```

Three ideas make this work:

1. **Ordered versions.** Every file has a version that sorts in the right order: a timestamp (`20260310101500`) or a counter (`0003`). Tools apply files in version order.
2. **Apply once.** Each migration runs **exactly once** per database. Running `CREATE TABLE orders` twice would fail, and running "add 10% to every price" twice would be a disaster.
3. **A history table inside the database.** The database itself remembers which versions it has. This is the key trick: the record of "what was applied here" lives next to the data it describes, so it is always correct for *that* copy.

A migration tool does very little, conceptually:

```text
1. Read the migration files from the folder, sorted by version.
2. Read the history table: which versions are already applied?
3. For every file not yet applied, in order:
     run its SQL, then insert a row into the history table.
4. Stop at the first failure.
```

You will build exactly this, in SQL and Node, in the next chapter. Here is a first taste that runs right in the browser. Each "migration" is a block of SQL, and after each one we record it in a history table called `schema_migrations`:

```sql
-- db: empty
-- The history table: one row per applied migration
CREATE TABLE schema_migrations (
  version    text PRIMARY KEY,
  name       text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);

-- Migration 001: create customers
CREATE TABLE customers (
  id    integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name  text NOT NULL,
  email text NOT NULL UNIQUE
);
INSERT INTO schema_migrations (version, name) VALUES ('001', 'create_customers');

-- Migration 002: create orders
CREATE TABLE orders (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id integer NOT NULL REFERENCES customers (id),
  total       numeric(10, 2) NOT NULL
);
INSERT INTO schema_migrations (version, name) VALUES ('002', 'create_orders');

-- Migration 003: customers get an optional phone number
ALTER TABLE customers ADD COLUMN phone text;
INSERT INTO schema_migrations (version, name) VALUES ('003', 'add_customers_phone');

SELECT version, name FROM schema_migrations ORDER BY version;
```
```text
 version |        name
---------+---------------------
 001     | create_customers
 002     | create_orders
 003     | add_customers_phone
(3 rows)
```

A brand new database, run through all three files, ends up with exactly the schema that everybody else has. An old database that already has `001` and `002` only needs `003`.

### Finding the pending migrations

The most important question a migration tool answers is "which files are not applied yet?". It is a plain anti-join (Volume 1) between the files on disk and the history table. Here the files on disk are a `VALUES` list, and the database has only applied the first two:

```sql
-- db: empty
CREATE TABLE schema_migrations (version text PRIMARY KEY, name text NOT NULL);
INSERT INTO schema_migrations VALUES ('001', 'create_customers'), ('002', 'create_orders');

-- The files a developer has in db/migrations after pulling main
WITH files (version, name) AS (
  VALUES ('001', 'create_customers'),
         ('002', 'create_orders'),
         ('003', 'add_customers_phone'),
         ('004', 'index_orders_customer_id')
)
SELECT f.version, f.name AS pending
FROM files f
LEFT JOIN schema_migrations m USING (version)
WHERE m.version IS NULL
ORDER BY f.version;
```
```text
 version |         pending
---------+--------------------------
 003     | add_customers_phone
 004     | index_orders_customer_id
(2 rows)
```

The reverse check matters too: a row in the history table with **no file** means somebody applied a migration that is not in your branch (or deleted a file). Good tools refuse to continue and tell you.

```sql
-- db: empty
CREATE TABLE schema_migrations (version text PRIMARY KEY, name text NOT NULL);
INSERT INTO schema_migrations VALUES
  ('001', 'create_customers'), ('002', 'create_orders'), ('003', 'add_loyalty_points');

WITH files (version) AS (VALUES ('001'), ('002'))
SELECT m.version, m.name AS applied_but_missing_file
FROM schema_migrations m
WHERE NOT EXISTS (SELECT 1 FROM files f WHERE f.version = m.version);
```
```text
 version | applied_but_missing_file
---------+--------------------------
 003     | add_loyalty_points
(1 row)
```

## The Migration History Table

:::eli10 The stamp card
At a café you get a stamp card. Each stamp proves one coffee was bought. The barista does not need to remember you: the card says it all. The history table is the database's stamp card: one stamp per migration, and every tool trusts the card.
:::

Every tool keeps a history table, but they name and shape it differently. You will meet these names when you look inside real databases:

| Tool | History table | Notable columns |
|---|---|---|
| Prisma Migrate | `_prisma_migrations` | `migration_name`, `checksum`, `finished_at`, `rolled_back_at` |
| Drizzle Kit | `drizzle.__drizzle_migrations` | `hash`, `created_at` |
| Knex | `knex_migrations` (+ `knex_migrations_lock`) | `name`, `batch`, `migration_time` |
| node-pg-migrate | `pgmigrations` | `name`, `run_on` |
| Flyway | `flyway_schema_history` | `version`, `checksum`, `success`, `execution_time` |
| Liquibase | `databasechangelog` (+ `databasechangeloglock`) | `id`, `author`, `md5sum` |
| golang-migrate | `schema_migrations` | `version`, `dirty` (only the latest version) |
| Alembic (Python) | `alembic_version` | `version_num` (only the current head) |
| Rails / Django | `schema_migrations` / `django_migrations` | version or app + name |

Most tools store more than "version + name". A realistic history table looks like this:

```sql
-- db: empty
CREATE TABLE schema_migrations (
  version        text PRIMARY KEY,           -- sortable, unique
  name           text NOT NULL,              -- human-readable description
  checksum       text NOT NULL,              -- hash of the file contents
  applied_at     timestamptz NOT NULL DEFAULT now(),
  execution_ms   integer,                    -- how long it took
  success        boolean NOT NULL DEFAULT true
);

INSERT INTO schema_migrations (version, name, checksum, execution_ms) VALUES
  ('20260301090000', 'create_customers',
   md5('CREATE TABLE customers (id int PRIMARY KEY, name text NOT NULL);'), 14),
  ('20260302143000', 'create_orders',
   md5('CREATE TABLE orders (id int PRIMARY KEY, customer_id int NOT NULL);'), 9);

SELECT version, name, left(checksum, 12) AS checksum, execution_ms
FROM schema_migrations ORDER BY version;
```
```text
    version     |       name       |   checksum   | execution_ms
----------------+------------------+--------------+--------------
 20260301090000 | create_customers | 4a79e335d56b |           14
 20260302143000 | create_orders    | 09ebd81c9007 |            9
(2 rows)
```

What each extra column buys you:

- **checksum**: if somebody edits a file *after* it ran somewhere, the hash of the file no longer matches the stored hash. The tool stops with a "checksum mismatch" error instead of silently letting environments drift apart.
- **applied_at / execution_ms**: an audit trail. "When did this column appear in production?" becomes a query. Slow migrations stand out.
- **success / dirty / finished_at**: a migration that crashed half way is marked, so the next run refuses to continue until a human looks (Chapter 7).

:::warning Never edit a migration that has run somewhere else
Once a migration is merged and applied to any shared database (staging, production, a teammate's laptop), treat it as **read-only**. Need a change? Write a new migration. Editing the old file means some databases ran the old version and some will run the new version: two different schemas with the same history. Checksums exist to catch exactly this.
:::

### Timestamps or counters for versions?

| Version style | Example | Good | Bad |
|---|---|---|---|
| Counter | `0007_add_phone.sql` | Short, easy to read | Two branches both create `0007` and collide |
| Timestamp | `20260310101500_add_phone.sql` | Branches rarely collide | Long; order follows creation time, not merge time |

Most modern tools (Prisma, Drizzle, Knex, node-pg-migrate, Rails) use timestamps. Flyway uses `V1__`, `V2__` by default but accepts any sortable version such as `V20260310101500__`. Chapter 8 covers what to do when two branches add migrations at the same time.

## Up and Down Migrations

:::eli10 Doing and undoing
"Up" is the instruction to build something: "put a shelf on the wall". "Down" is the instruction to undo it: "take the shelf off the wall". Taking the shelf down is easy. But if the instruction was "paint the wall blue", the undo instruction cannot bring back the exact old paint. Some steps can be undone; some cannot.
:::

Many tools let a migration have two halves:

- **up**: apply the change (`ALTER TABLE customers ADD COLUMN phone text`).
- **down**: reverse it (`ALTER TABLE customers DROP COLUMN phone`).

With plain SQL files the two halves usually live in two files, or in one file split by a marker comment:

```text
db/migrations/
├── 20260310101500_add_customers_phone.up.sql
└── 20260310101500_add_customers_phone.down.sql
```

```pgsql
-- 20260310101500_add_customers_phone.up.sql
ALTER TABLE customers ADD COLUMN phone text;

-- 20260310101500_add_customers_phone.down.sql
ALTER TABLE customers DROP COLUMN phone;
```

Here is the up/down pair run against the sample shop database. After "up" the column exists; after "down" it is gone again:

```sql
-- up
ALTER TABLE customers ADD COLUMN phone text;
SELECT count(*) AS phone_columns FROM information_schema.columns
WHERE table_name = 'customers' AND column_name = 'phone';

-- down
ALTER TABLE customers DROP COLUMN phone;
SELECT count(*) AS phone_columns FROM information_schema.columns
WHERE table_name = 'customers' AND column_name = 'phone';
```
```text
ALTER TABLE

 phone_columns
---------------
             1
(1 row)

ALTER TABLE

 phone_columns
---------------
             0
(1 row)
```

That pair is perfectly reversible because the new column held no data yet. Now look at a migration whose "down" cannot bring the past back:

```sql
-- up: we decided city should never be empty
UPDATE customers SET city = 'Unknown' WHERE city IS NULL;
ALTER TABLE customers ALTER COLUMN city SET NOT NULL;

-- down: drop NOT NULL... but which rows used to be NULL?
ALTER TABLE customers ALTER COLUMN city DROP NOT NULL;
SELECT name, city FROM customers WHERE city IS NULL OR city = 'Unknown';
```
```text
    name     |  city
-------------+---------
 Fatima Khan | Unknown
 Ivan Petrov | Unknown
(2 rows)
```

After "down" the constraint is gone, but Fatima Khan and Ivan Petrov still say `Unknown`. The real old value (NULL) is lost, and so is the knowledge of *which* rows were NULL. The down migration restored the **schema** but not the **data**. This is why many teams treat down migrations with suspicion; Chapter 7 is all about it.

:::tip Write down migrations for fast local feedback
Even if you never run them in production, down migrations are handy on your laptop: apply, test, roll back, tweak, apply again. Some tools (Prisma, Drizzle) skip down files entirely and let you reset the local database instead. Both approaches are fine. What matters in production is a *tested recovery plan*, not a down file.
:::

## Seeds, Reference Data and Migrations

:::eli10 The house and the furniture
Migrations build the house: walls, rooms, doors. Seeds bring in furniture so you can try living in it: a sofa, a table, some fake family photos. Some things are part of the house even though they look like furniture: the kitchen sink is built in. Reference data is the kitchen sink: the app cannot work without it.
:::

Three kinds of "data in the repo" get confused all the time:

| Kind | Example | Where it belongs | Runs in production? |
|---|---|---|---|
| Schema change | `ADD COLUMN phone` | Migration | Yes, exactly once |
| Reference data | Order statuses, countries, plan tiers, permission names | Migration (or idempotent seed that runs every deploy) | Yes |
| Seed / demo data | Ten fake customers, a test admin user | Seed script | **Never** |

Reference data is data the **code depends on**: a `CHECK` constraint lists the statuses, a join to `plans` expects a `free` row. If it is missing, the app breaks, so it must be in every environment, including production. Put it in a migration, or in a seed that is **idempotent** (safe to run again and again):

```sql
-- db: empty
CREATE TABLE order_statuses (code text PRIMARY KEY, label text NOT NULL);

-- An idempotent reference-data seed: run it twice, nothing breaks
INSERT INTO order_statuses (code, label) VALUES
  ('pending', 'Pending'), ('paid', 'Paid'), ('shipped', 'Shipped')
ON CONFLICT (code) DO UPDATE SET label = EXCLUDED.label;

INSERT INTO order_statuses (code, label) VALUES
  ('pending', 'Pending'), ('paid', 'Paid'), ('shipped', 'Shipped'),
  ('delivered', 'Delivered')
ON CONFLICT (code) DO UPDATE SET label = EXCLUDED.label;

SELECT * FROM order_statuses ORDER BY code;
```
```text
   code    |   label
-----------+-----------
 delivered | Delivered
 paid      | Paid
 pending   | Pending
 shipped   | Shipped
(4 rows)
```

Demo data is different. It must never reach production, it changes often, and it is usually generated by a script (`npm run db:seed`) that uses the app's own code or factories. Keep it out of the migrations folder.

:::warning A seed is not a migration
A classic accident: someone puts `INSERT INTO users ... 'admin@example.com', 'password123'` in a migration "just for local testing". Migrations run everywhere, so now production has a known admin password. Seeds live in a separate folder and are only run where you choose.
:::

## State-Based vs Change-Based Migrations

:::eli10 Destination or directions
There are two ways to tell a taxi where to go. You can give the **destination** ("take me to the station") and let the driver work out the turns. Or you can give **directions** ("left, then second right, then straight on"). Declarative migrations give the destination: "here is how the schema should look". Imperative migrations give directions: "add this column, then create that index".
:::

### Change-based (imperative, versioned)

You write each step by hand. The files are the source of truth, and the schema is whatever you get by running them all in order. Flyway, Knex, node-pg-migrate, golang-migrate, Liquibase and Rails work this way.

```pgsql
-- V3__add_customers_phone.sql   (Flyway naming)
ALTER TABLE customers ADD COLUMN phone text;
```

- **Good**: you control every statement, including the order, lock-friendly tricks (Chapter 5) and data fixes. What you review is exactly what runs.
- **Bad**: nothing tells you the *current* full shape of a table; you read many files or ask the database. Easy to forget a step.

### State-based (declarative)

You describe the **desired schema** in one place: a `schema.prisma` file, a Drizzle TypeScript schema, an Atlas HCL or SQL file. A tool compares the desired state with the real database and **computes** the SQL to get from one to the other: a *diff*.

```prisma
// schema.prisma: the desired state
model Customer {
  id    Int     @id @default(autoincrement())
  name  String
  email String  @unique
  phone String?
}
```

- **Good**: one readable file shows the whole schema. No hand-written ALTER statements for simple changes.
- **Bad**: a diff tool only sees *before* and *after*. It cannot know your intent.

The classic failure is a **rename**. You rename `phone` to `mobile` in the desired state. The diff sees "a column called `phone` disappeared and a column called `mobile` appeared", and the honest SQL for that is a drop plus an add, which **deletes every phone number**. You can see the problem with a tiny "diff engine" written in SQL. It compares the desired columns with what `information_schema` says the database has:

```sql
ALTER TABLE customers ADD COLUMN phone text;

-- Desired state after the developer renamed phone -> mobile in the schema file
WITH desired (column_name) AS (
  VALUES ('id'), ('name'), ('email'), ('city'), ('country'), ('joined_on'), ('mobile')
),
actual AS (
  SELECT column_name::text FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'customers'
)
SELECT 'ALTER TABLE customers DROP COLUMN ' || column_name || ';' AS generated_sql
FROM actual WHERE column_name NOT IN (SELECT column_name FROM desired)
UNION ALL
SELECT 'ALTER TABLE customers ADD COLUMN ' || column_name || ' text;'
FROM desired WHERE column_name NOT IN (SELECT column_name FROM actual);
```
```text
                 generated_sql
-----------------------------------------------
 ALTER TABLE customers DROP COLUMN phone;
 ALTER TABLE customers ADD COLUMN mobile text;
(2 rows)
```

Real diff tools are much smarter than this, but the core limitation is the same. drizzle-kit **asks** you interactively ("is `mobile` a new column or a rename of `phone`?"). Prisma generates a drop + add and you must edit the SQL to `RENAME COLUMN` before applying it. Atlas has a linter that flags destructive changes. In every case a **human must review the generated SQL**.

### The hybrid most teams use

The popular TypeScript tools combine both ideas:

```mermaid
flowchart LR
  A["Edit desired schema file"] -->|"tool diffs"| B["Generated SQL migration file"]
  B -->|"human reviews and edits"| C["Committed migration"]
  C -->|"applied in order"| D["Every database"]
```

You edit the declarative schema, the tool **generates a versioned SQL migration**, you review and maybe edit it, and from then on it is an ordinary change-based migration: applied once, in order, recorded in history. Prisma Migrate (`prisma migrate dev`), Drizzle Kit (`drizzle-kit generate`) and Atlas versioned mode all work like this. Chapter 4 covers Prisma and Drizzle in detail.

| | Change-based | State-based (pure) | Hybrid (generate then apply) |
|---|---|---|---|
| Source of truth | Migration files | Schema file | Both, kept in sync |
| Who writes ALTER | You | The tool, at deploy time | The tool, at dev time; you review |
| Renames, data fixes | Easy | Risky | You edit the generated file |
| Examples | Flyway, Knex, node-pg-migrate | `drizzle-kit push`, `atlas schema apply` | Prisma Migrate, `drizzle-kit generate`, Atlas versioned |

:::warning Pure state-based deploys to production are risky
Commands that diff and apply in one step (`drizzle-kit push`, `prisma db push`, `atlas schema apply` without review) are fantastic for prototypes and local work. Pointed at production, they can drop a column you renamed, and the SQL was never reviewed or recorded. Use the generate-review-apply flow for any database whose data you care about.
:::

## The Migration Lifecycle: Laptop to Production

:::eli10 A new rule at school
A new school rule is written by one teacher, checked by the head teacher, tried in one classroom, and only then announced to the whole school. Nobody shouts a new rule straight at the assembly. A migration follows the same path: written, checked, tried on test copies, then used for real.
:::

```mermaid
flowchart TD
  A["1. Write migration on a branch"] --> B["2. Apply to local database"]
  B --> C["3. Run app and tests locally"]
  C --> D["4. Open pull request"]
  D --> E["5. CI applies ALL migrations to a fresh database"]
  E --> F["6. Code review of the SQL"]
  F --> G["7. Merge and deploy to staging"]
  G --> H["8. Migrate production"]
  H --> I["9. Deploy app code"]
  I --> J["10. Monitor errors, locks, latency"]
```

Step by step:

1. **Write** the migration on a feature branch, with a clear name (`add_customers_phone`).
2. **Apply locally** with the tool (`npx prisma migrate dev`, `npx knex migrate:latest`, `flyway migrate`). Look at the resulting schema.
3. **Test locally**: the app, the tests, and ideally the down migration or a reset.
4. **Open a pull request** that contains both the migration and the code that uses it.
5. **CI** starts an empty PostgreSQL, applies every migration from the first one, and runs the test suite. This proves the folder still builds a working schema from zero. It can also lint for dangerous statements (Chapter 8).
6. **Review**: a teammate reads the SQL. Will it lock a big table? Is it reversible? Does it delete data?
7. **Staging**: the merged migration runs against a database that looks like production.
8. **Production**: the deploy pipeline runs the migration command (`prisma migrate deploy`, `flyway migrate`). It applies only pending migrations, in order, and records them.
9. **App deploy**: the new code goes out. The order of steps 8 and 9 matters a lot; Chapter 5 explains how to make both orders safe.
10. **Monitor**: watch error rates, lock waits and slow queries during and after the change.

The golden rules that keep this working:

- **The same migration files, in the same order, everywhere.** Production must never get a change that did not first go through the folder.
- **No manual schema changes on shared databases.** A hotfix applied by hand in production causes *drift*: the real schema no longer matches the files. If you must act in an emergency, write the migration right afterwards and mark it as applied (Chapter 7 shows how).
- **Never edit or delete a merged migration.** Add a new one instead.
- **Migrations are code.** They are reviewed, tested and versioned with the app.

### What the repository looks like

```text
my-shop-api/
├── db/
│   ├── migrations/          # versioned schema changes, applied once each
│   │   ├── 20260301090000_create_customers.sql
│   │   ├── 20260302143000_create_orders.sql
│   │   └── 20260310101500_add_customers_phone.sql
│   ├── seeds/               # demo and test data, never run in production
│   │   └── dev.sql
│   └── schema.sql           # optional: a dump of the current schema for reading
├── src/
└── package.json             # "db:migrate", "db:seed", "db:reset" scripts
```

A `schema.sql` dump (generated by `pg_dump --schema-only` after migrating) is a nice extra: reviewers see the full shape of every table in one diff. Rails does this automatically with `db/structure.sql`. It is **generated**, never edited by hand.

:::concept Why the database, not the code, remembers what is applied
You might wonder why tools do not keep the "applied" list in a file in the repo. The answer: there is one repo but many databases. Production, staging and your laptop are at different points in history at the same moment. Only the database itself can say what *it* has. Keeping the history table inside the same database, and updating it in the **same transaction** as the schema change (PostgreSQL allows DDL in transactions, Chapter 2), means the record and the reality can never disagree, even if the process crashes.
:::

## Common Gotchas

- **"It worked on my machine."** Your local database was built by applying migrations one at a time over months, plus a few manual tweaks. CI builds from zero. Always let CI build from an empty database so hidden dependencies on manual changes show up.
- **Environment-specific migrations.** "Only run this in production" logic inside a migration means environments differ on purpose. Avoid it; use configuration or a separate data task.
- **Long migrations inside a deploy.** A migration that rewrites a 50 GB table can hold a lock for minutes and block the whole site. Chapter 5 covers safe recipes; Volume 3 Chapter 7 covers the locks themselves.
- **Mixing schema and data in one giant file.** A migration that adds a column *and* updates 10 million rows *and* adds a constraint is hard to review and impossible to retry cleanly. Split it (Chapter 6).
- **Squashing too early.** Some teams squash old migrations into one baseline file. Do it only when *every* environment has applied all the squashed files; otherwise those databases cannot move forward.

:::tip Name migrations by intent
`20260310101500_add_customers_phone` is good. `20260310101500_update` or `migration_final_v2` is not. The name ends up in the history table forever and should answer "what does this change?" without opening the file.
:::

## Practice

:::question Q1. Why can't a team simply share a dump of the production schema instead of using migrations?
**Answer:** A dump is a snapshot of one moment. It cannot tell you which changes another database already has, it cannot be applied on top of a database that holds data, and it carries no order or history. Migrations are ordered, apply-once steps, and the history table inside each database records exactly which steps it has, so every copy can be brought to the same version without losing data.
:::

:::question Q2. Where does the "which migrations are applied" information live, and why there?
**Answer:** In a history table inside each database (`_prisma_migrations`, `flyway_schema_history`, `knex_migrations`, ...). There is one repo but many databases at different versions, so only each database can know its own state. Updating the history row in the same transaction as the schema change keeps the record and reality in sync.
:::

:::question Q3. What does this query return?
```sql
-- db: empty
CREATE TABLE schema_migrations (version text PRIMARY KEY);
INSERT INTO schema_migrations VALUES ('001'), ('002'), ('004');

WITH files (version) AS (VALUES ('001'), ('002'), ('003'), ('004'), ('005'))
SELECT string_agg(f.version, ', ' ORDER BY f.version) AS pending
FROM files f
WHERE f.version NOT IN (SELECT version FROM schema_migrations);
```
```text
 pending
----------
 003, 005
(1 row)
```
**Answer:** `003, 005`. Note that `003` is pending even though `004` was applied, which means migrations ran out of order (often from two branches merging). Many tools refuse to apply `003` in this situation unless you allow out-of-order migrations, because `003` was written against a schema that did not have `004` yet.
:::

:::question Q4. A teammate edited migration `0005` after it ran on staging, to fix a typo in a column name. What goes wrong?
**Answer:** Staging has the column with the typo; any fresh database (CI, a new laptop, a new environment) gets the fixed name. Two databases with the same history now have different schemas. A tool with checksums detects the mismatch on staging and stops. The right fix is a new migration `0006` that renames the column, so every database follows the same path.
:::

:::question Q5. Which of these belong in a migration, and which in a seed? (a) a `plans` table row `free` that signup code requires, (b) 50 fake products for local development, (c) an index on `orders.customer_id`.
**Answer:** (a) is reference data the code depends on, so it goes in a migration (or an idempotent seed run on every deploy). (b) is demo data: a seed script that never runs in production. (c) is a schema change: a migration.
:::

:::question Q6. Why do declarative (diff-based) tools struggle with renames?
**Answer:** They only compare the old state with the new state. A renamed column looks exactly like "one column removed, one column added", and the literal SQL for that is `DROP COLUMN` + `ADD COLUMN`, which loses the data. The tool cannot know the intent unless it asks (drizzle-kit does) or a human edits the generated SQL into `RENAME COLUMN` (Prisma's workflow).
:::

:::question Q7. Is a down migration that drops a column the exact reverse of an up migration that added it?
**Answer:** Only if no data was written to that column in between. Once the column holds data, "down" deletes that data. Schema can usually be reversed; data often cannot. That is why recovery plans rely on backups and roll-forward fixes more than on down files (Chapter 7).
:::

:::exercise Pending and unknown migrations report
Your deploy script must print two lists before it migrates production: migrations in the folder that are not applied yet, and migrations in the database's history that have no file in the folder (a sign that the wrong branch is being deployed). The folder contains versions `001` to `005`. Production history contains `001`, `002`, `003` and `007`.

Write one query that returns each version with a `state` of `pending` or `unknown_in_db`.

**Solution**

```sql
-- db: empty
CREATE TABLE schema_migrations (version text PRIMARY KEY);
INSERT INTO schema_migrations VALUES ('001'), ('002'), ('003'), ('007');

WITH files (version) AS (VALUES ('001'), ('002'), ('003'), ('004'), ('005'))
SELECT coalesce(f.version, m.version) AS version,
       CASE WHEN m.version IS NULL THEN 'pending' ELSE 'unknown_in_db' END AS state
FROM files f
FULL JOIN schema_migrations m ON m.version = f.version
WHERE f.version IS NULL OR m.version IS NULL
ORDER BY version;
```
```text
 version |     state
---------+---------------
 004     | pending
 005     | pending
 007     | unknown_in_db
(3 rows)
```

A `FULL JOIN` keeps rows from both sides; the rows where one side is NULL are exactly the mismatches. A real tool would refuse to deploy because of `007`.
:::

:::exercise Write an up and a down migration
Product wants an optional `discount_pct` on products, a whole number from 0 to 90. Write the up migration (add the column with a `CHECK`) and the down migration, run both, and prove the schema returns to its original state by counting the columns of `products` before and after.

**Solution**

```sql
SELECT count(*) AS columns_before FROM information_schema.columns
WHERE table_name = 'products';

-- up
ALTER TABLE products
  ADD COLUMN discount_pct integer CHECK (discount_pct BETWEEN 0 AND 90);
SELECT count(*) AS columns_after_up FROM information_schema.columns
WHERE table_name = 'products';

-- down (dropping the column also drops its CHECK constraint)
ALTER TABLE products DROP COLUMN discount_pct;
SELECT count(*) AS columns_after_down FROM information_schema.columns
WHERE table_name = 'products';
```
```text
 columns_before
----------------
              6
(1 row)

ALTER TABLE

 columns_after_up
------------------
                7
(1 row)

ALTER TABLE

 columns_after_down
--------------------
                  6
(1 row)
```

The pair is reversible because the column is new and empty. If customers' discounts had been stored in it, the down migration would delete them, so in production you would rather leave an unused column in place than run this down migration.
:::

:::exercise Make a reference-data seed idempotent
The team keeps loyalty tiers in a `loyalty_tiers` table (`code`, `min_points`). The seed runs on every deploy, and the business has just changed the `gold` threshold from 1000 to 800 and added `platinum` at 2500. Write a seed that can run any number of times and always leaves the table matching the latest values. Run it twice to prove it.

**Solution**

```sql
-- db: empty
CREATE TABLE loyalty_tiers (code text PRIMARY KEY, min_points integer NOT NULL);
INSERT INTO loyalty_tiers VALUES ('silver', 0), ('gold', 1000);

-- The seed (run twice on purpose)
INSERT INTO loyalty_tiers (code, min_points) VALUES
  ('silver', 0), ('gold', 800), ('platinum', 2500)
ON CONFLICT (code) DO UPDATE SET min_points = EXCLUDED.min_points;

INSERT INTO loyalty_tiers (code, min_points) VALUES
  ('silver', 0), ('gold', 800), ('platinum', 2500)
ON CONFLICT (code) DO UPDATE SET min_points = EXCLUDED.min_points;

SELECT * FROM loyalty_tiers ORDER BY min_points;
```
```text
   code   | min_points
----------+------------
 silver   |          0
 gold     |        800
 platinum |       2500
(3 rows)
```

`ON CONFLICT ... DO UPDATE` turns the insert into an "upsert": new codes are inserted and existing ones are updated. Running it again changes nothing, which is what idempotent means.
:::

:::exercise Choose the approach
Three teams describe their situation. For each, choose change-based, pure state-based, or hybrid, and say why. (a) A two-person startup prototyping fast, wiping the database often. (b) A bank whose DBAs must approve every statement that runs in production. (c) A TypeScript team that wants type-safe models and reviewable SQL.

**Solution**

(a) Pure state-based (`drizzle-kit push` or `prisma db push`) is fine while there is no data worth keeping; switch to generated migrations before the first real users. (b) Change-based (Flyway or Liquibase with hand-written SQL): every statement is explicit, reviewed and recorded. (c) Hybrid: Prisma Migrate or Drizzle Kit `generate`, which produce SQL files from the TypeScript or Prisma schema that the team reviews and commits.
:::

:::remember
- A migration is one ordered, apply-once change to the schema; the folder of migrations rebuilds the schema from nothing.
- Each database records its own applied migrations in a history table, so every copy can be brought to the same version.
- Finding pending migrations is an anti-join between the files and the history table.
- Never edit a migration after it has run on a shared database; write a new one. Checksums catch edits.
- Down migrations can restore schema but rarely data; treat them as a development convenience, not a safety net.
- Migrations hold schema changes and required reference data; demo data belongs in seeds that never run in production.
- State-based tools diff a desired schema; change-based tools run your steps. Most TypeScript teams use the hybrid: generate, review, commit, apply.
- The lifecycle is always the same: write, apply locally, CI from zero, review, staging, production, monitor.
:::
