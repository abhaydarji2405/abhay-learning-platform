# Migrations with Prisma and Drizzle

:::goals
- Set up Prisma Migrate and use `migrate dev`, `deploy`, `reset`, `resolve`, `status` and `diff` correctly
- Explain the shadow database and how Prisma detects drift
- Baseline an existing production database so Prisma can manage it
- Edit generated SQL to add renames, check constraints, triggers and other custom SQL
- Set up Drizzle Kit and use `generate`, `migrate`, `push`, `pull` and `check`
- Explain exactly when `push` is dangerous and what to use instead
- Run a team workflow where every generated migration is reviewed as SQL
:::

## Two Popular Hybrids

:::eli10 A drawing and a builder
You draw a picture of the house you want. A builder looks at your drawing and at the real house, and writes a list of jobs: "add a window here, move this door". Before the builder starts, you read the list. If it says "knock down the kitchen" when you only wanted to rename it the "cooking room", you cross that line out. Prisma and Drizzle are builders that read your drawing (the schema file) and write the job list (a SQL migration) for you to check.
:::

Prisma and Drizzle are the two most used TypeScript data tools. Both follow the **hybrid** model from Chapter 1:

```mermaid
flowchart LR
  A["Edit schema file"] --> B["Tool diffs schema vs migration history"]
  B --> C["New SQL migration file"]
  C --> D["You review and maybe edit the SQL"]
  D --> E["Commit"]
  E --> F["deploy or migrate applies it everywhere"]
```

| | Prisma | Drizzle |
|---|---|---|
| Schema lives in | `schema.prisma` (Prisma's own language) | TypeScript files (`pgTable(...)`) |
| Generate migration | `prisma migrate dev` | `drizzle-kit generate` |
| Apply in production | `prisma migrate deploy` | `drizzle-kit migrate` or `migrate()` in code |
| Prototype without files | `prisma db push` | `drizzle-kit push` |
| Read an existing database | `prisma db pull` | `drizzle-kit pull` |
| History table | `_prisma_migrations` | `drizzle.__drizzle_migrations` |
| Down migrations | No | No |

Versions used here: Prisma 6 and Drizzle ORM 0.4x with the current drizzle-kit.

## Prisma Migrate

### Setup

```bash
npm install --save-dev prisma
npm install @prisma/client
npx prisma init --datasource-provider postgresql
```

This creates `prisma/schema.prisma` and a `.env` file with `DATABASE_URL`. A schema for a small shop:

```prisma
// prisma/schema.prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Customer {
  id       Int      @id @default(autoincrement())
  name     String
  email    String   @unique
  joinedOn DateTime @default(now()) @map("joined_on") @db.Date
  orders   Order[]

  @@map("customers")
}

model Order {
  id         Int      @id @default(autoincrement())
  customerId Int      @map("customer_id")
  status     String   @default("pending")
  orderedAt  DateTime @default(now()) @map("ordered_at") @db.Timestamptz
  customer   Customer @relation(fields: [customerId], references: [id])

  @@index([customerId])
  @@map("orders")
}
```

`@map` and `@@map` keep `snake_case` names in the database while your TypeScript uses `camelCase`. Do this from day one: renaming tables later is a migration of its own.

### `migrate dev`: the development command

```bash
npx prisma migrate dev --name init
```

`migrate dev` does a lot in one go:

1. Creates a temporary **shadow database** and replays every existing migration into it.
2. Compares the result with your **real development database** to detect drift (changes made outside migrations).
3. Diffs the replayed schema against `schema.prisma` and writes a new `migration.sql`.
4. Applies the new migration to your development database and records it in `_prisma_migrations`.
5. Runs `prisma generate` so the typed client matches.

The result on disk:

```text
prisma/
├── schema.prisma
└── migrations/
    ├── migration_lock.toml          # provider = "postgresql"; do not edit
    └── 20260301090000_init/
        └── migration.sql
```

The generated SQL is ordinary PostgreSQL with Prisma's comments:

```pgsql
-- CreateTable
CREATE TABLE "customers" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "joined_on" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "orders" (
    "id" SERIAL NOT NULL,
    "customer_id" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "ordered_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "customers_email_key" ON "customers"("email");

-- CreateIndex
CREATE INDEX "orders_customer_id_idx" ON "orders"("customer_id");

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_customer_id_fkey"
  FOREIGN KEY ("customer_id") REFERENCES "customers"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
```

Notice that `@default(autoincrement())` becomes `SERIAL`, not an identity column, and that Prisma names every constraint and index explicitly (good, as Chapter 2 recommended).

:::warning migrate dev can wipe your database
If `migrate dev` finds drift, or a migration that was edited after being applied, it says "We need to reset the database. All data will be lost" and asks to drop everything and replay. That is fine on your laptop and a disaster anywhere else. **Never point `migrate dev` at staging or production.** Those environments only ever get `migrate deploy`.
:::

### The shadow database

The shadow database is a scratch database that `migrate dev` creates, uses and drops on every run. Replaying all migrations into an empty database is the only reliable way to know what schema the migration files *really* produce.

- By default Prisma creates it on the same server, which needs permission to `CREATE DATABASE`.
- Many hosted databases do not allow that. Then you point Prisma at a separate empty database you own: `shadowDatabaseUrl = env("SHADOW_DATABASE_URL")` in the `datasource` block.
- `migrate deploy` never uses a shadow database. Production needs no extra permissions beyond running DDL.

### `migrate deploy`, `status` and `reset`

```bash
npx prisma migrate deploy   # CI and production: apply pending migrations, nothing else
npx prisma migrate status   # which migrations are applied, pending, or failed
npx prisma migrate reset    # dev only: drop the database, replay all, run the seed
```

`migrate deploy` is deliberately simple: it takes an advisory lock, applies pending migrations in order, records them, and stops at the first failure. It never generates SQL, never resets and never asks questions, which is exactly what you want in a pipeline.

### Editing the generated SQL

Use `--create-only` to generate the file **without applying it**, so you can edit it first:

```bash
npx prisma migrate dev --name rename_phone_to_mobile --create-only
```

You will need this for three kinds of change.

**1. Renames.** You rename `phone` to `mobile` in the schema. Prisma cannot know it is a rename and generates:

```pgsql
/*
  Warnings:

  - You are about to drop the column `phone` on the `customers` table. All the data
    in the column will be lost.

*/
-- AlterTable
ALTER TABLE "customers" DROP COLUMN "phone",
ADD COLUMN     "mobile" TEXT;
```

Run both versions against the sample shop data and see the difference:

```sql
-- Setup: customers already have phone numbers
ALTER TABLE customers ADD COLUMN phone text;
UPDATE customers SET phone = '+4420' || lpad(id::text, 7, '0');

-- What Prisma generated (drop + add)
BEGIN;
ALTER TABLE customers DROP COLUMN phone, ADD COLUMN mobile text;
SELECT count(mobile) AS numbers_kept_by_generated_sql FROM customers;
ROLLBACK;

-- What you edit it to (rename)
ALTER TABLE customers RENAME COLUMN phone TO mobile;
SELECT count(mobile) AS numbers_kept_by_edited_sql FROM customers;
```
```text
ALTER TABLE

UPDATE 12

BEGIN

ALTER TABLE

 numbers_kept_by_generated_sql
-------------------------------
                             0
(1 row)

ROLLBACK

ALTER TABLE

 numbers_kept_by_edited_sql
----------------------------
                         12
(1 row)
```

The generated SQL would have destroyed all twelve phone numbers. The edited `RENAME COLUMN` keeps them and is instant. (On a live system even a rename needs care, because running app code still uses the old name: Chapter 5.) After editing, run `npx prisma migrate dev` again to apply it; Prisma sees that the result matches the schema.

**2. Things the Prisma schema cannot express.** `CHECK` constraints, triggers, row-level security policies, partial or expression indexes beyond what Prisma supports, extensions' special features, `GENERATED ... STORED` columns. Write them as SQL in a migration created with `--create-only` (or an empty migration):

```pgsql
-- prisma/migrations/20260312090000_orders_status_check/migration.sql
ALTER TABLE "orders"
  ADD CONSTRAINT "orders_status_check"
  CHECK ("status" IN ('pending', 'paid', 'shipped', 'delivered', 'cancelled'));
```

Prisma ignores objects it does not model, so a later diff will not try to drop the check constraint. (It does try to drop unknown *indexes* and *columns*; keep those in the schema.)

**3. Safer operations.** Turn a `CREATE INDEX` into `CREATE INDEX CONCURRENTLY`, add `SET lock_timeout`, or split a risky change into several migrations (Chapter 5). `CREATE INDEX CONCURRENTLY` must be the **only statement** in its `migration.sql`, because a multi-statement script runs as one implicit transaction on PostgreSQL.

### Seeding

Prisma 6 runs a seed script on `migrate reset` and on `npx prisma db seed`. Configure it in `package.json`:

```json
{
  "prisma": {
    "seed": "tsx prisma/seed.ts"
  }
}
```

```ts
// prisma/seed.ts
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

await prisma.customer.upsert({
  where: { email: "demo@example.com" },
  update: {},
  create: { name: "Demo Customer", email: "demo@example.com" },
});

await prisma.$disconnect();
```

`upsert` keeps the seed idempotent. Remember Chapter 1: seed data is for development and tests, not production.

### Drift and `migrate diff`

**Drift** means the real database no longer matches what the migration history says it should be: someone ran `ALTER TABLE` by hand, or a migration was edited after it ran. `migrate dev` detects drift on your laptop. For other environments use `migrate diff`, which compares any two "schema sources" and can print SQL:

```bash
# Is production different from what the migrations produce?
npx prisma migrate diff \
  --from-migrations prisma/migrations \
  --to-url "$PRODUCTION_DATABASE_URL" \
  --shadow-database-url "$SHADOW_DATABASE_URL" \
  --exit-code
# exit code 0 = no difference, 2 = there is a difference (1 = error)

# In CI: did someone change schema.prisma without creating a migration?
npx prisma migrate diff \
  --from-migrations prisma/migrations \
  --to-schema-datamodel prisma/schema.prisma \
  --shadow-database-url "$SHADOW_DATABASE_URL" \
  --exit-code
```

You can do a simple drift check yourself in SQL. Here an expected column list (what the migrations create) is compared with the live catalog after someone added a column by hand:

```sql
-- Someone "quickly" added a column in production, outside any migration
ALTER TABLE products ADD COLUMN warehouse text;

WITH expected (column_name) AS (
  VALUES ('id'), ('name'), ('category_id'), ('price'), ('stock'), ('added_on')
)
SELECT c.column_name AS drift_column, c.data_type
FROM information_schema.columns c
WHERE c.table_schema = 'public' AND c.table_name = 'products'
  AND c.column_name NOT IN (SELECT column_name FROM expected);
```
```text
 drift_column | data_type
--------------+-----------
 warehouse    | text
(1 row)
```

### Baselining an existing database

You have a production database that was created years ago without Prisma (or with another tool). You want Prisma to manage it from now on, without re-running `CREATE TABLE` on tables that already exist. This is called **baselining**.

```bash
# 1. Make schema.prisma match the real database
npx prisma db pull

# 2. Write a "0_init" migration containing the current schema
mkdir -p prisma/migrations/0_init
npx prisma migrate diff \
  --from-empty \
  --to-schema-datamodel prisma/schema.prisma \
  --script > prisma/migrations/0_init/migration.sql

# 3. Tell each existing database that 0_init is already applied (runs no SQL)
npx prisma migrate resolve --applied 0_init

# 4. From now on, normal workflow
npx prisma migrate dev --name add_customers_phone     # laptop
npx prisma migrate deploy                             # production
```

A brand-new database (CI, a new developer) runs `0_init` for real and gets the full schema. An existing database skips it because step 3 recorded it. This is what `migrate resolve --applied` does under the hood:

```sql
-- db: empty
CREATE TABLE _prisma_migrations (
  id varchar(36) PRIMARY KEY, checksum varchar(64) NOT NULL, finished_at timestamptz,
  migration_name varchar(255) NOT NULL, logs text, rolled_back_at timestamptz,
  started_at timestamptz NOT NULL DEFAULT now(),
  applied_steps_count integer NOT NULL DEFAULT 0
);

-- "prisma migrate resolve --applied 0_init": record it as finished, run nothing
INSERT INTO _prisma_migrations (id, checksum, migration_name, finished_at,
                                applied_steps_count)
VALUES ('6f1c', 'sha256-of-0_init', '0_init', now(), 0);

SELECT migration_name, finished_at IS NOT NULL AS finished, applied_steps_count
FROM _prisma_migrations;
```
```text
 migration_name | finished | applied_steps_count
----------------+----------+---------------------
 0_init         | t        |                   0
(1 row)
```

### Failed migrations and `migrate resolve`

When a migration fails in production, `migrate deploy` stops and records the failure (`finished_at` stays NULL and the error goes into `logs`). Every later `deploy` stops with error **P3009** ("migrate found failed migrations in the target database") until you resolve it:

```bash
npx prisma migrate status
# Following migration have failed: 20260310101500_add_customers_phone

# Case A: the migration's changes were rolled back (usual on PostgreSQL).
#   Fix migration.sql, then mark the failed attempt as rolled back and deploy again:
npx prisma migrate resolve --rolled-back 20260310101500_add_customers_phone
npx prisma migrate deploy

# Case B: you finished the change by hand. Mark it applied:
npx prisma migrate resolve --applied 20260310101500_add_customers_phone
```

`resolve` only edits `_prisma_migrations`. It never runs SQL. Chapter 7 covers how to decide between A and B safely.

:::note Prisma and connection poolers
Migrations need a **direct** connection (for advisory locks and long DDL), while the app often connects through a pooler such as PgBouncer or a provider's pooled URL. Prisma 6 supports `directUrl = env("DIRECT_URL")` in the `datasource` block: the CLI uses `directUrl` for migrations and the app uses `url`. Prisma 6.6+ also offers an optional `prisma.config.ts` file for CLI configuration.
:::

## Drizzle Kit

### Setup

```bash
npm install drizzle-orm pg
npm install --save-dev drizzle-kit @types/pg
```

```ts
// drizzle.config.ts
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url: process.env.DATABASE_URL! },
  strict: true, // push asks for confirmation of every statement
  verbose: true, // print SQL statements
});
```

```ts
// src/db/schema.ts
import { index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const customers = pgTable("customers", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  name: text().notNull(),
  email: text().notNull().unique(),
});

export const orders = pgTable(
  "orders",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    customerId: integer("customer_id")
      .notNull()
      .references(() => customers.id),
    status: text().notNull().default("pending"),
    orderedAt: timestamp("ordered_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("orders_customer_id_idx").on(t.customerId)],
);
```

The schema is plain TypeScript, so the types your queries use come straight from it with no generate step.

### `drizzle-kit generate` and `migrate`

```bash
npx drizzle-kit generate --name init
npx drizzle-kit migrate
```

`generate` compares your TypeScript schema with the **last snapshot** stored in the `meta` folder (not with a live database, so no shadow database is needed) and writes SQL:

```text
drizzle/
├── 0000_init.sql
├── 0001_add_customers_phone.sql
└── meta/
    ├── _journal.json          # ordered list of migrations with timestamps
    ├── 0000_snapshot.json     # full schema after 0000
    └── 0001_snapshot.json     # full schema after 0001
```

Without `--name` the files get random names such as `0001_brave_wolverine.sql`. The SQL separates statements with a marker comment:

```pgsql
-- drizzle/0001_add_customers_phone.sql
ALTER TABLE "customers" ADD COLUMN "phone" text;--> statement-breakpoint
CREATE INDEX "customers_phone_idx" ON "customers" USING btree ("phone");
```

`drizzle-kit migrate` applies pending files and records them. You can also migrate from application code, for example in a deploy script:

```ts
// scripts/migrate.ts
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

const db = drizzle(process.env.DATABASE_URL!);
await migrate(db, { migrationsFolder: "./drizzle" });
await db.$client.end();
```

On PostgreSQL this runs **all pending migrations in one transaction**, which is great for all-or-nothing deploys but means `CREATE INDEX CONCURRENTLY` cannot be used through it. Build concurrent indexes in a separate step (a script or a tool that supports non-transactional migrations).

### Renames: Drizzle asks

When `generate` sees a column disappear and another appear in the same table, it stops and asks instead of guessing:

```text
Is mobile column in customers table created or renamed from another column?
❯ + mobile          create column
  ~ phone › mobile  rename column
```

Choose "rename" and the file contains `ALTER TABLE "customers" RENAME COLUMN "phone" TO "mobile";`. This interactive prompt is why `generate` must be run by a person, not in CI.

### Custom SQL migrations

For anything the TypeScript schema cannot express, create an empty migration and write SQL yourself:

```bash
npx drizzle-kit generate --custom --name orders_status_check
```

```pgsql
-- drizzle/0002_orders_status_check.sql
ALTER TABLE "orders"
  ADD CONSTRAINT "orders_status_check"
  CHECK ("status" IN ('pending', 'paid', 'shipped', 'delivered', 'cancelled'));
```

Recent Drizzle versions can also declare check constraints in the schema with `check()` from `drizzle-orm/pg-core`; custom migrations remain the escape hatch for triggers, policies, functions and data fixes.

### How Drizzle decides what is pending

Drizzle's history table stores a **hash** and the migration's **timestamp** (`created_at`, taken from `when` in `_journal.json`). The migrator applies a migration only if its timestamp is **later than the last applied one**. That has a surprising effect when two branches create migrations at the same time:

```sql
-- db: empty
CREATE SCHEMA drizzle;
CREATE TABLE drizzle.__drizzle_migrations (
  id serial PRIMARY KEY, hash text NOT NULL, created_at bigint
);
-- Production has applied 0000 and Bob's 0002 (merged first, created later)
INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES
  ('h0000', 1772300000000), ('h0002', 1773200000000);

-- The journal after Alice's branch is merged: her 0001 was created BEFORE Bob's 0002
WITH journal (tag, hash, created_at) AS (
  VALUES ('0000_init', 'h0000', 1772300000000),
         ('0001_alice_add_phone', 'h0001', 1773100000000),
         ('0002_bob_add_coupon', 'h0002', 1773200000000)
)
SELECT tag,
       EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations m
               WHERE m.hash = journal.hash) AS really_applied,
       CASE WHEN created_at > (SELECT max(created_at) FROM drizzle.__drizzle_migrations)
            THEN 'will apply' ELSE 'treated as done' END AS migrator_decision
FROM journal ORDER BY created_at;
```
```text
         tag          | really_applied | migrator_decision
----------------------+----------------+-------------------
 0000_init            | t              | treated as done
 0001_alice_add_phone | f              | treated as done
 0002_bob_add_coupon  | t              | treated as done
(3 rows)
```

Alice's migration was **never applied** but is treated as done because its timestamp is older than Bob's. The fix is a team rule: after merging main into your branch, **delete your un-merged migration and regenerate it** so it comes last (Chapter 8 covers this for every tool). `drizzle-kit check` validates the snapshot chain and catches many of these conflicts in CI.

### `drizzle-kit push`: fast and dangerous

```bash
npx drizzle-kit push
```

`push` diffs your TypeScript schema against the **live database** and applies the changes immediately. No migration file, no history row, no review. It is wonderful for prototyping and for local databases you can throw away.

It is dangerous anywhere data matters:

- **Renames** become drop + add if someone answers the prompt wrong, or if `--force` auto-approves data-loss statements.
- **No record** of what ran: other environments cannot replay it, and nobody can review it.
- **Lock-heavy SQL**: `push` runs plain `ALTER TABLE` and `CREATE INDEX` with no `lock_timeout` or `CONCURRENTLY`.
- **Unknown objects**: tables created by hand or by another tool may be proposed for dropping.

Here is what a careless "push" of a schema that no longer lists `stock` would do to the shop:

```sql
SELECT sum(stock) AS units_in_stock_before FROM products;

-- push: "column stock is missing from the schema, drop it?"  (answered yes)
ALTER TABLE products DROP COLUMN stock;

SELECT count(*) AS stock_columns_left FROM information_schema.columns
WHERE table_name = 'products' AND column_name = 'stock';
```
```text
 units_in_stock_before
-----------------------
                  1252
(1 row)

ALTER TABLE

 stock_columns_left
--------------------
                  0
(1 row)
```

Every stock count is gone, and nothing in the repository shows it happened. With `generate`, that `DROP COLUMN` would have been a line in a pull request for someone to question.

:::tip Use push only where you could recreate everything
A good rule: `push` is allowed on databases you could recreate from scratch in a minute (your laptop, a throwaway preview). Everything else gets `generate` + review + `migrate`. Many teams start a project with `push` and switch to `generate` the week real users arrive.
:::

### `drizzle-kit pull`: adopting an existing database

```bash
npx drizzle-kit pull
```

`pull` introspects the live database and writes `schema.ts` (and `relations.ts`) for you, plus a first migration file containing the current schema **commented out**. Commented out on purpose: the tables already exist in this database. Running `drizzle-kit migrate` then records that first migration as applied while changing nothing, which is Drizzle's way of baselining. New databases need the real SQL, so many teams uncomment it, and mark it as applied in existing databases by inserting its row into `drizzle.__drizzle_migrations` before the first `migrate`.

## Team Workflow for Generated Migrations

:::eli10 Homework that the teacher checks
A calculator gives you the answer, but the teacher still wants to see your working. Generated migrations are the calculator's answer: usually right, but somebody has to check the working before it counts.
:::

A workflow that works for Prisma and Drizzle alike:

1. **Change the schema file** on a feature branch.
2. **Generate** the migration (`prisma migrate dev --create-only` or `drizzle-kit generate --name ...`).
3. **Read the SQL.** Look for `DROP`, type changes, new `NOT NULL` columns without defaults, indexes created without `CONCURRENTLY` on big tables.
4. **Edit** if needed: renames, safer locking, splitting into expand/contract steps (Chapter 5).
5. **Apply locally**, run the app and tests.
6. **Commit the schema change and the migration together** in the same pull request.
7. **CI** applies all migrations to an empty database, checks that schema and migrations agree, and runs tests.
8. **Production** runs only `prisma migrate deploy` or `drizzle-kit migrate` (or `migrate()` in a deploy step), never `dev`, `push` or `reset`.

The commands that belong in each place:

| Place | Prisma | Drizzle |
|---|---|---|
| Laptop | `migrate dev`, `migrate reset`, `db push` (prototypes) | `generate`, `migrate`, `push` (prototypes) |
| CI | `migrate deploy` on a fresh DB, `migrate diff --exit-code` | `migrate` on a fresh DB, `check` |
| Staging / production | `migrate deploy`, `migrate status`, `migrate resolve` (incidents) | `migrate` (or `migrate()` in code) |
| Never in production | `migrate dev`, `migrate reset`, `db push` | `push` |

:::warning Do not hand-edit migration files after they are merged
Both tools checksum or hash migration files. Prisma reports "migration was modified after it was applied" and `migrate dev` offers to reset your database. Drizzle stores hashes too. Fix mistakes with a **new** migration.
:::

A reviewer's quick checklist for generated SQL:

- Is there any `DROP COLUMN`, `DROP TABLE` or `DROP ... CASCADE`? Is it intended, and is the data backed up?
- Is a rename shown as drop + add?
- Does an `ALTER COLUMN ... TYPE` rewrite a large table?
- Does a new `NOT NULL` column have a default, or will it fail on existing rows?
- Will `CREATE INDEX` block writes on a big table?
- Does the migration still match the code that ships with it, before and after deploy?

## Practice

:::question Q1. What is the difference between `prisma migrate dev` and `prisma migrate deploy`?
**Answer:** `migrate dev` is for development: it uses a shadow database, detects drift, generates new migrations from `schema.prisma`, applies them, regenerates the client and may offer to reset the database. `migrate deploy` is for CI and production: it only applies pending migration files in order and records them; it never generates SQL, never resets and needs no shadow database.
:::

:::question Q2. Why does Prisma need a shadow database, and when do you have to configure one yourself?
**Answer:** To know what schema the migration files really produce, Prisma replays them into an empty scratch database and compares; that is how it detects drift and computes the next migration. It creates one automatically if the user can `CREATE DATABASE`. On hosted databases that forbid that, you set `shadowDatabaseUrl` to a separate empty database.
:::

:::question Q3. What does `prisma migrate resolve --applied 0_init` do to the database schema?
**Answer:** Nothing to the schema. It only inserts a row into `_prisma_migrations` marking `0_init` as applied, so `migrate deploy` will not try to run it. That is how an existing database is baselined.
:::

:::question Q4. Why is `drizzle-kit push` risky in production?
**Answer:** It applies a diff straight to the live database with no migration file, no history and no review. Renames can turn into drop + add, objects not in the schema may be dropped, and the SQL uses plain locking DDL. Other environments cannot replay what happened.
:::

:::question Q5. In the Drizzle journal example, why was Alice's migration skipped?
**Answer:** Drizzle's migrator applies only migrations whose timestamp is later than the last applied migration's timestamp. Alice's migration was created before Bob's, but merged after Bob's was already applied in production, so its timestamp was "in the past" and it was treated as done. Regenerating it after merging main gives it a newer timestamp.
:::

:::question Q6. Why must `CREATE INDEX CONCURRENTLY` be alone in a Prisma `migration.sql`, and why can't it run through Drizzle's `migrate()`?
**Answer:** It cannot run inside a transaction. A multi-statement Prisma migration runs as one implicit transaction on PostgreSQL, so the statement must be the only one in its file. Drizzle's PostgreSQL migrator wraps all pending migrations in an explicit transaction, so concurrent index builds need a separate, non-transactional step.
:::

:::question Q7. What does this block return, and what does it tell you about generated rename SQL?
```sql
ALTER TABLE products ADD COLUMN sku text;
UPDATE products SET sku = 'SKU-' || id;
ALTER TABLE products DROP COLUMN sku, ADD COLUMN product_code text;
SELECT count(product_code) AS codes FROM products;
```
```text
 codes
-------
     0
(1 row)
```
**Answer:** `0`. The generated "rename" (drop + add) produced an empty new column and threw away all 20 SKUs. The correct migration is `ALTER TABLE products RENAME COLUMN sku TO product_code;`.
:::

:::exercise Fix a generated migration
A developer renamed the Prisma field `stock` to `quantityOnHand` (mapped to `quantity_on_hand`) and Prisma generated:

```pgsql
ALTER TABLE "products" DROP COLUMN "stock",
ADD COLUMN     "quantity_on_hand" INTEGER NOT NULL DEFAULT 0;
```

Rewrite it so no data is lost and the default and check constraint survive, then prove it on the shop data by comparing the total stock before and after.

**Solution**

```sql
SELECT sum(stock) AS total_before FROM products;

ALTER TABLE products RENAME COLUMN stock TO quantity_on_hand;

SELECT sum(quantity_on_hand) AS total_after,
       (SELECT column_default FROM information_schema.columns
        WHERE table_name = 'products' AND column_name = 'quantity_on_hand') AS default_value
FROM products;
```
```text
 total_before
--------------
         1252
(1 row)

ALTER TABLE

 total_after | default_value
-------------+---------------
        1252 | 0
(1 row)
```

`RENAME COLUMN` keeps the data, the default and the `CHECK (stock >= 0)` constraint (PostgreSQL rewrites the constraint to use the new name). Generate with `--create-only`, replace the SQL, then apply. For a live system you would still roll this out with expand and contract (Chapter 5) so old code using `stock` keeps working during the deploy.
:::

:::exercise Baseline a legacy database
The shop database was built by hand years ago. The team adopts Prisma. Write the exact sequence of commands to (a) generate `schema.prisma` from the database, (b) create a `0_init` migration from it, (c) mark it applied in production and staging, (d) add a first real migration. Then explain what happens when a new developer runs `prisma migrate dev` on an empty laptop database.

**Solution**

```bash
npx prisma db pull                                       # (a)
mkdir -p prisma/migrations/0_init                        # (b)
npx prisma migrate diff --from-empty \
  --to-schema-datamodel prisma/schema.prisma \
  --script > prisma/migrations/0_init/migration.sql
DATABASE_URL=$PROD_URL    npx prisma migrate resolve --applied 0_init   # (c)
DATABASE_URL=$STAGING_URL npx prisma migrate resolve --applied 0_init
npx prisma migrate dev --name add_customers_phone        # (d)
```

On the new laptop, `migrate dev` finds an empty database, applies `0_init` for real (creating every table), then applies `add_customers_phone`. Production and staging skip `0_init` because it is recorded as applied, and `migrate deploy` applies only `add_customers_phone`. Review `0_init/migration.sql` carefully: anything Prisma cannot model (check constraints, triggers, policies) must be added to it by hand, or new databases will differ from production.
:::

:::exercise Detect a Drizzle ordering problem in CI
Write a SQL check that the deploy pipeline can run before `drizzle-kit migrate`: given the journal entries (as a `VALUES` list) and the history table, list every journal entry that is **not** in the history (by hash) but has a timestamp **older** than the newest applied migration. Those are migrations the migrator would silently skip.

**Solution**

```sql
-- db: empty
CREATE SCHEMA drizzle;
CREATE TABLE drizzle.__drizzle_migrations (
  id serial PRIMARY KEY, hash text NOT NULL, created_at bigint
);
INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES
  ('h0000', 1772300000000), ('h0002', 1773200000000);

WITH journal (tag, hash, created_at) AS (
  VALUES ('0000_init', 'h0000', 1772300000000),
         ('0001_add_phone', 'h0001', 1773100000000),
         ('0002_add_coupon', 'h0002', 1773200000000),
         ('0003_add_notes', 'h0003', 1773300000000)
)
SELECT j.tag AS would_be_skipped
FROM journal j
WHERE NOT EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations m WHERE m.hash = j.hash)
  AND j.created_at <= (SELECT max(created_at) FROM drizzle.__drizzle_migrations);
```
```text
 would_be_skipped
------------------
 0001_add_phone
(1 row)
```

`0003_add_notes` is pending and will apply normally; `0001_add_phone` will be skipped. The pipeline should fail with a clear message so the author regenerates the migration on top of main.
:::

:::remember
- Prisma and Drizzle generate SQL migrations from a schema file; you review, edit and commit that SQL.
- `prisma migrate dev` and `drizzle-kit generate` are for laptops; production runs only `prisma migrate deploy` or `drizzle-kit migrate`.
- Prisma's shadow database replays migrations to detect drift and compute diffs; `migrate dev` may reset the database, so never point it at shared environments.
- Renames generated as drop + add destroy data: Prisma needs `--create-only` and an edit; Drizzle asks you.
- Put what the schema cannot express (checks, triggers, policies, concurrent indexes) in hand-written SQL migrations.
- Baseline existing databases: Prisma with `migrate diff --from-empty` + `migrate resolve --applied`; Drizzle with `pull`.
- `push` is for throwaway databases only.
- Drizzle applies migrations by timestamp order against the last applied one; regenerate branch migrations after merging main.
:::
