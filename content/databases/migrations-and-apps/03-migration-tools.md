# Migration Tools Compared

:::goals
- Recognise the main migration tools for Node.js, the JVM, Go, Python, Ruby and plain SQL
- Read and write a migration file and run the key commands for each tool
- Look inside each tool's history table and answer "what is applied and what failed?" in SQL
- Compare tools on SQL vs DSL, declarative vs versioned, down migrations, locking and linting
- Choose a tool for a given team, stack and risk level, and explain the trade-offs
:::

## The Same Job, Many Toolboxes

:::eli10 Different brands of the same toolbox
Every hardware shop sells screwdrivers. Some have a rubber grip, some are electric, some come in a set of forty. They all turn screws. Migration tools are the same: every one of them applies numbered changes and records them in a history table (Chapter 1 and 2). They differ in the handle: the language you write in, how they name files, and the extra features they bundle.
:::

You already know the core loop from Chapter 2: lock, read history, list files, apply pending ones, record. In this chapter you see what that loop looks like in the tools you will actually meet. For each one you get:

- what a migration **file** looks like,
- the **commands** you run day to day,
- its **history table**, so you can inspect it with SQL,
- **strengths and weaknesses**.

The tools fall into four groups:

| Group | Tools | You write |
|---|---|---|
| Node.js SQL-first runners | node-pg-migrate, Knex, Kysely, dbmate | SQL or a JS/TS builder, versioned |
| Node.js ORMs with schema files | Prisma Migrate, Drizzle Kit, TypeORM, Sequelize | A schema model; the tool generates migrations (Chapter 4) |
| Language-neutral tools | Flyway, Liquibase, Atlas, golang-migrate, sqitch | SQL (or XML/YAML/HCL), run from a CLI or Docker |
| Framework built-ins | Rails Active Record, Django, Alembic (SQLAlchemy), Laravel | Code in the framework's language |

The same example runs through the whole chapter: **add an optional `phone` column to `customers`**, with a way back.

## Node.js SQL-First Runners

### node-pg-migrate

A PostgreSQL-only runner for Node.js. Migrations are JavaScript or TypeScript files that call a builder (`pgm`), or plain SQL files. Version 7 needs Node.js 18+ and node-postgres.

```bash
npm install --save-dev node-pg-migrate pg
npx node-pg-migrate create add-customers-phone
```

This creates a file in `migrations/` whose name starts with a millisecond timestamp. You fill in `up` and `down`:

```js norun
// migrations/1773137700000_add-customers-phone.js
/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

/** @param pgm {import('node-pg-migrate').MigrationBuilder} */
exports.up = (pgm) => {
  pgm.addColumn("customers", { phone: { type: "text" } });
  pgm.addConstraint("customers", "customers_phone_format_check", {
    check: "phone IS NULL OR phone ~ '^\\+[0-9]{7,15}$'",
  });
};

/** @param pgm {import('node-pg-migrate').MigrationBuilder} */
exports.down = (pgm) => {
  pgm.dropColumn("customers", "phone"); // also drops the constraint on it
};
```

Prefer plain SQL? `npx node-pg-migrate create add-customers-phone --migration-file-language sql` creates a `.sql` file with two marked sections:

```pgsql
-- Up Migration
ALTER TABLE customers ADD COLUMN phone text;

-- Down Migration
ALTER TABLE customers DROP COLUMN phone;
```

Day-to-day commands (the connection comes from `DATABASE_URL`):

```bash
npx node-pg-migrate up          # apply all pending migrations
npx node-pg-migrate down        # undo the last one
npx node-pg-migrate redo        # down + up of the last one (handy while developing)
npx node-pg-migrate up --dry-run   # print the SQL, do not run it
```

- **History table:** `pgmigrations` (`id`, `name`, `run_on`).
- **Locking:** a PostgreSQL advisory lock.
- **Non-transactional:** call `pgm.noTransaction()` at the top of `up` (for `CREATE INDEX CONCURRENTLY`; `pgm.addIndex(..., { concurrently: true })` builds it).
- **Strengths:** PostgreSQL-native (enums, extensions, policies, functions all have builder helpers), small, honest SQL.
- **Weaknesses:** PostgreSQL only; no schema diffing; you write every change yourself.

### Knex

Knex is a SQL query builder for many databases (PostgreSQL, MySQL, SQLite, SQL Server) with a migration system built in. Version 3 is current.

```bash
npm install knex pg
npx knex init                                  # creates knexfile.js
npx knex migrate:make add_customers_phone
```

```js norun
// knexfile.js
module.exports = {
  development: {
    client: "pg",
    connection: process.env.DATABASE_URL,
    migrations: { directory: "./db/migrations", tableName: "knex_migrations" },
    seeds: { directory: "./db/seeds" },
  },
};
```

```js norun
// db/migrations/20260310101500_add_customers_phone.js
/** @param {import('knex').Knex} knex */
exports.up = function (knex) {
  return knex.schema.alterTable("customers", (table) => {
    table.text("phone");
  });
};

/** @param {import('knex').Knex} knex */
exports.down = function (knex) {
  return knex.schema.alterTable("customers", (table) => {
    table.dropColumn("phone");
  });
};

// For CREATE INDEX CONCURRENTLY in another file:
// exports.config = { transaction: false };
// exports.up = (knex) => knex.raw("CREATE INDEX CONCURRENTLY ...");
```

```bash
npx knex migrate:latest      # apply all pending, as one new "batch"
npx knex migrate:rollback    # undo the whole last batch
npx knex migrate:up          # apply only the next one
npx knex migrate:down        # undo only the last one
npx knex migrate:list        # completed and pending
npx knex seed:run            # run seed files (never in production)
```

The **batch** idea is unique to Knex: every `migrate:latest` gives the migrations it applies the same batch number, and `migrate:rollback` undoes the whole batch. Here is the shape of its history table and the question "what would `migrate:rollback` undo?":

```sql
-- db: empty
CREATE TABLE knex_migrations (
  id             serial PRIMARY KEY,
  name           varchar(255),
  batch          integer,
  migration_time timestamptz
);
INSERT INTO knex_migrations (name, batch, migration_time) VALUES
  ('20260301090000_create_customers.js',     1, '2026-03-01 09:05+00'),
  ('20260302143000_create_orders.js',        1, '2026-03-01 09:05+00'),
  ('20260310101500_add_customers_phone.js',  2, '2026-03-10 11:00+00'),
  ('20260310120000_index_orders_status.js',  2, '2026-03-10 11:00+00');

-- migrate:rollback undoes the latest batch, newest first
SELECT name FROM knex_migrations
WHERE batch = (SELECT max(batch) FROM knex_migrations)
ORDER BY id DESC;
```
```text
                 name
---------------------------------------
 20260310120000_index_orders_status.js
 20260310101500_add_customers_phone.js
(2 rows)
```

- **History tables:** `knex_migrations` and `knex_migrations_lock` (a table-based lock; `npx knex migrate:unlock` clears a stuck lock).
- **Strengths:** many databases, mature, seeds included, `knex.raw()` for anything the builder lacks.
- **Weaknesses:** the schema builder hides PostgreSQL features; TypeScript types for queries are weak; no diffing.

### Kysely

Kysely is a type-safe SQL query builder for TypeScript. It ships a small `Migrator` that you call from your own script (or through the `kysely-ctl` CLI).

```ts
// db/migrations/2026_03_10_add_customers_phone.ts
import { Kysely, sql } from "kysely";

export async function up(db: Kysely<any>): Promise<void> {
  await db.schema.alterTable("customers").addColumn("phone", "text").execute();
  await sql`COMMENT ON COLUMN customers.phone IS 'E.164 format'`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.alterTable("customers").dropColumn("phone").execute();
}
```

```ts
// scripts/migrate.ts
import { promises as fs } from "node:fs";
import path from "node:path";
import pg from "pg";
import { FileMigrationProvider, Kysely, Migrator, PostgresDialect } from "kysely";

const db = new Kysely<any>({
  dialect: new PostgresDialect({
    pool: new pg.Pool({ connectionString: process.env.DATABASE_URL }),
  }),
});

const migrator = new Migrator({
  db,
  provider: new FileMigrationProvider({
    fs,
    path,
    migrationFolder: path.join(import.meta.dirname, "../db/migrations"),
  }),
});

const { error, results } = await migrator.migrateToLatest();
for (const r of results ?? []) console.log(`${r.status}: ${r.migrationName}`);
await db.destroy();
if (error) {
  console.error(error);
  process.exit(1);
}
```

- **History tables:** `kysely_migration` and `kysely_migration_lock`. On PostgreSQL the migrator takes an advisory lock and runs pending migrations inside a transaction. Migrations are ordered by **file name**, so pick a sortable prefix.
- **Strengths:** fully typed TypeScript; you own the runner; pairs well with `kysely-codegen` (types generated from the database).
- **Weaknesses:** minimal features; no diffing; the builder covers common DDL only (use `sql` for the rest).

### dbmate

A single binary (written in Go, also on npm as `dbmate`) for plain SQL migrations. One file holds both directions:

```pgsql
-- db/migrations/20260310101500_add_customers_phone.sql
-- migrate:up
ALTER TABLE customers ADD COLUMN phone text;

-- migrate:down
ALTER TABLE customers DROP COLUMN phone;
```

```bash
npx dbmate new add_customers_phone   # create a file
npx dbmate up                        # create the database if needed, then migrate
npx dbmate rollback                  # undo the last migration
```

It also writes a `db/schema.sql` dump after each migration, which makes schema changes visible in code review. Add `-- migrate:up transaction:false` for non-transactional statements.

## Node.js ORMs with Schema Files

These tools start from a **model of the schema** written in their own language and generate SQL migrations from it (the hybrid approach of Chapter 1). Prisma and Drizzle get a full chapter next; here is the short version so you can compare.

### Prisma Migrate

```prisma
// prisma/schema.prisma
model Customer {
  id    Int     @id @default(autoincrement())
  name  String
  email String  @unique
  phone String?

  @@map("customers")
}
```

```bash
npx prisma migrate dev --name add_customers_phone   # dev: diff, write SQL, apply
npx prisma migrate deploy                           # CI/production: apply pending only
```

```text
prisma/migrations/
├── 20260310101500_add_customers_phone/
│   └── migration.sql
└── migration_lock.toml
```

- **History table:** `_prisma_migrations` (stores a SHA-256 checksum, start and finish times, and logs of failures).
- **Strengths:** excellent developer experience, generated typed client, plain SQL migration files you can edit.
- **Weaknesses:** no down migrations; needs a "shadow database" in development; some PostgreSQL features must be added by hand in SQL.

### Drizzle Kit

```ts
// src/db/schema.ts
import { integer, pgTable, text } from "drizzle-orm/pg-core";

export const customers = pgTable("customers", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  name: text().notNull(),
  email: text().notNull().unique(),
  phone: text(),
});
```

```bash
npx drizzle-kit generate --name add_customers_phone   # write SQL from the TS schema
npx drizzle-kit migrate                               # apply pending migrations
```

- **History table:** `drizzle.__drizzle_migrations` (a hash and a timestamp per migration).
- **Strengths:** schema is plain TypeScript; asks you about renames instead of guessing; SQL-like query API.
- **Weaknesses:** younger tool, no down migrations, and `drizzle-kit push` is tempting but dangerous in production (Chapter 4).

### TypeORM

TypeORM models tables as decorated classes. It can generate a migration class by diffing the entities against the database.

```bash
npx typeorm-ts-node-commonjs migration:generate src/migrations/AddCustomersPhone \
  -d src/data-source.ts
npx typeorm-ts-node-commonjs migration:run -d src/data-source.ts
npx typeorm-ts-node-commonjs migration:revert -d src/data-source.ts
```

```ts
// src/migrations/1773137700000-AddCustomersPhone.ts
import { MigrationInterface, QueryRunner } from "typeorm";

export class AddCustomersPhone1773137700000 implements MigrationInterface {
  name = "AddCustomersPhone1773137700000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "customers" ADD "phone" text`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "customers" DROP COLUMN "phone"`);
  }
}
```

- **History table:** `migrations` (`id`, `timestamp`, `name`).
- **Strengths:** generated up *and* down; familiar to developers from Java/C# ORMs.
- **Weaknesses:** the `synchronize: true` option silently alters the schema on app start (never use it outside throwaway local databases); slower release pace than newer tools.

### Sequelize

```bash
npx sequelize-cli migration:generate --name add-customers-phone
npx sequelize-cli db:migrate
npx sequelize-cli db:migrate:undo
```

```js norun
// migrations/20260310101500-add-customers-phone.js
"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn("customers", "phone", { type: Sequelize.TEXT });
  },
  async down(queryInterface) {
    await queryInterface.removeColumn("customers", "phone");
  },
};
```

- **History table:** `SequelizeMeta` (just the file names).
- **Strengths:** long-lived, many databases, lots of existing projects.
- **Weaknesses:** migrations are written by hand (models and migrations can drift apart); weak TypeScript story; migrations do not run in a transaction unless you open one yourself.

## Language-Neutral Tools

These tools do not care what your application is written in. They are popular in companies with services in several languages, and with DBAs.

### Flyway

Flyway (Java-based, run as a CLI or Docker image; version 11 is current) is the classic "folder of SQL files" tool. The file name *is* the metadata:

```text
sql/
├── V1__create_customers.sql          versioned: runs once, in order
├── V2__create_orders.sql
├── V3__add_customers_phone.sql
└── R__paid_orders_view.sql           repeatable: re-runs whenever its checksum changes
```

`V<version>__<description>.sql` (two underscores). Repeatable `R__` files suit views, functions and grants: edit the file and Flyway re-applies it after the versioned ones. Undo files (`U3__...`) exist only in the paid editions.

```bash
export FLYWAY_URL=jdbc:postgresql://localhost:5432/shop
export FLYWAY_USER=app
export FLYWAY_PASSWORD=secret
flyway -locations=filesystem:sql info       # status of every migration
flyway -locations=filesystem:sql migrate    # apply pending
flyway -locations=filesystem:sql validate   # do checksums still match the files?
flyway repair                               # fix history after a failure (Chapter 7)

# Or without installing Java:
docker run --rm -v "$PWD/sql:/flyway/sql" flyway/flyway:11 \
  -url=jdbc:postgresql://host.docker.internal:5432/shop -user=app -password=secret migrate
```

Flyway's history table has a rich shape. Here is a simplified copy with a failed migration in it, and the query behind `flyway info`:

```sql
-- db: empty
CREATE TABLE flyway_schema_history (
  installed_rank integer PRIMARY KEY,
  version        varchar(50),
  description    varchar(200) NOT NULL,
  type           varchar(20) NOT NULL,
  script         varchar(1000) NOT NULL,
  checksum       integer,
  installed_on   timestamp NOT NULL DEFAULT now(),
  execution_time integer NOT NULL,
  success        boolean NOT NULL
);
INSERT INTO flyway_schema_history
  (installed_rank, version, description, type, script, checksum, execution_time, success)
VALUES
  (1, '1', 'create customers', 'SQL', 'V1__create_customers.sql', -1450231, 21, true),
  (2, '2', 'create orders', 'SQL', 'V2__create_orders.sql', 88123901, 17, true),
  (3, NULL, 'paid orders view', 'SQL', 'R__paid_orders_view.sql', 5521, 4, true),
  (4, '3', 'add customers phone', 'SQL', 'V3__add_customers_phone.sql', 7310, 2, false);

SELECT installed_rank AS rank, coalesce(version, 'R') AS version, description,
       CASE WHEN success THEN 'Success' ELSE 'FAILED' END AS state
FROM flyway_schema_history ORDER BY installed_rank;
```
```text
 rank | version |     description     |  state
------+---------+---------------------+---------
    1 | 1       | create customers    | Success
    2 | 2       | create orders       | Success
    3 | R       | paid orders view    | Success
    4 | 3       | add customers phone | FAILED
(4 rows)
```

A `FAILED` row blocks further `migrate` runs until a human fixes the database and runs `flyway repair` (which removes failed rows and realigns checksums). On PostgreSQL the failed migration's changes were rolled back by the transaction, so usually you only fix the file and repair.

- **Strengths:** plain SQL, any language stack, very mature, good for teams with DBAs, callbacks (`beforeMigrate.sql`), placeholders.
- **Weaknesses:** Java runtime (or Docker); undo, dry-run scripts and some checks are paid features; no diffing in the free edition.

### Liquibase

Liquibase (version 4) organises changes into **changesets** inside a **changelog**. Each changeset is identified by `id` + `author` + file path, not by a version number. You can write changesets in XML, YAML, JSON, or "formatted SQL":

```pgsql
--liquibase formatted sql

--changeset shop-team:add-customers-phone
ALTER TABLE customers ADD COLUMN phone text;
--rollback ALTER TABLE customers DROP COLUMN phone;

--changeset shop-team:index-orders-status runInTransaction:false
CREATE INDEX CONCURRENTLY orders_status_idx ON orders (status);
--rollback DROP INDEX CONCURRENTLY orders_status_idx;
```

The same first change in YAML uses database-neutral "change types", which Liquibase turns into the right SQL for each database (and knows how to roll back automatically):

```yaml
databaseChangeLog:
  - changeSet:
      id: add-customers-phone
      author: shop-team
      changes:
        - addColumn:
            tableName: customers
            columns:
              - column:
                  name: phone
                  type: text
```

```bash
# liquibase.properties holds changeLogFile, url, username, password
liquibase status --verbose      # which changesets are pending
liquibase update-sql            # print the SQL that update would run
liquibase update                # apply pending changesets
liquibase rollback-count --count=1   # undo the last changeset using its rollback
liquibase release-locks         # clear a stuck databasechangeloglock row
```

- **History tables:** `databasechangelog` (one row per changeset with an MD5 checksum) and `databasechangeloglock`.
- **Strengths:** database-neutral change types, explicit rollbacks, preconditions ("only run if this column does not exist"), contexts and labels to target environments, strong enterprise features.
- **Weaknesses:** verbose; XML/YAML hides the real SQL from reviewers; changeset identity by id + author + path surprises people who move files.

### Atlas

Atlas (written in Go) is a modern **declarative** tool, often described as "Terraform for databases". You describe the desired schema in SQL or in Atlas's HCL language, and Atlas computes the diff. It supports both pure declarative applies and generated versioned migrations.

```pgsql
-- schema.sql: the desired state
CREATE TABLE customers (
  id    integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name  text NOT NULL,
  email text NOT NULL UNIQUE,
  phone text
);
```

```bash
# Declarative: show the plan, ask for approval, apply
atlas schema apply \
  --url "postgres://app:secret@localhost:5432/shop?sslmode=disable" \
  --to "file://schema.sql" \
  --dev-url "docker://postgres/18/dev"

# Versioned: generate a migration file from the diff, then apply it like any tool
atlas migrate diff add_customers_phone \
  --dir "file://migrations" --to "file://schema.sql" --dev-url "docker://postgres/18/dev"
atlas migrate apply --dir "file://migrations" \
  --url "postgres://app:secret@localhost:5432/shop?sslmode=disable"
atlas migrate lint --dir "file://migrations" --dev-url "docker://postgres/18/dev" --latest 1
```

The `--dev-url` is a throwaway database (here started in Docker) that Atlas uses to normalise and check schemas, the same role as Prisma's shadow database. The migrations folder carries an `atlas.sum` file: a checksum of every file, so a migration edited or added out of order fails integrity checks.

- **History table:** `atlas_schema_revisions` (in its own schema).
- **Strengths:** real diffing for PostgreSQL features, migration linting (destructive changes, table locks, data-dependent changes), works with any language, can read schemas from ORMs.
- **Weaknesses:** newer; some advanced features need a paid plan or login; declarative apply to production needs discipline (always review the plan).

### golang-migrate

A small CLI and Go library, very common in Go services but usable anywhere.

```bash
migrate create -ext sql -dir db/migrations -seq add_customers_phone
```
```text
db/migrations/000003_add_customers_phone.up.sql
db/migrations/000003_add_customers_phone.down.sql
```

```bash
export DATABASE_URL="postgres://app:secret@localhost:5432/shop?sslmode=disable"
migrate -path db/migrations -database "$DATABASE_URL" up        # apply all
migrate -path db/migrations -database "$DATABASE_URL" down 1    # undo one
migrate -path db/migrations -database "$DATABASE_URL" version   # current version
migrate -path db/migrations -database "$DATABASE_URL" force 2   # set version, clear dirty
```

golang-migrate keeps only **one row**: the current version and a `dirty` flag. It sends each file to PostgreSQL as written. It marks the version **dirty before** running a file and clears the flag only after success, so if a file fails, the version stays dirty and every later run refuses to start. (By default PostgreSQL runs a multi-statement string as one implicit transaction, so the SQL itself was usually rolled back; with the `x-multi-statement` option, statements run one by one and a failure can leave some of them applied. Adding an explicit `BEGIN; ... COMMIT;` in the file makes the intent clear.)

```sql
-- db: empty
CREATE TABLE schema_migrations (
  version bigint NOT NULL PRIMARY KEY,
  dirty   boolean NOT NULL
);
-- migration 3 started, then failed: version 3, dirty
INSERT INTO schema_migrations VALUES (3, true);
SELECT version, dirty FROM schema_migrations;

-- After fixing the database by hand: "migrate force 2" does the equivalent of
UPDATE schema_migrations SET version = 2, dirty = false;
SELECT version, dirty FROM schema_migrations;
```
```text
 version | dirty
---------+-------
       3 | t
(1 row)

UPDATE 1

 version | dirty
---------+-------
       2 | f
(1 row)
```

`force` does **not** run or undo any SQL. It only rewrites the bookkeeping, so you must first make the database really match version 2 (Chapter 7).

- **Strengths:** tiny, fast, many database drivers, simple mental model, easy in Docker (`migrate/migrate` image).
- **Weaknesses:** no checksums, so edited files go unnoticed; dirty state needs manual care; no transaction management of its own.

### sqitch

sqitch takes a different view: no version numbers. Changes are named and listed in a **plan file**, and each change declares what it **requires**. Every change has three scripts: deploy, revert and **verify**.

```bash
sqitch init shop --engine pg
sqitch add add_customers_phone --requires create_customers -n "Customers get a phone"
sqitch deploy db:pg://app@localhost/shop
sqitch verify db:pg://app@localhost/shop
sqitch revert --to @HEAD^ db:pg://app@localhost/shop
```

```text
deploy/add_customers_phone.sql   ALTER TABLE customers ADD COLUMN phone text;
revert/add_customers_phone.sql   ALTER TABLE customers DROP COLUMN phone;
verify/add_customers_phone.sql   SELECT phone FROM customers WHERE false;
```

- **History tables:** a `sqitch` schema (`sqitch.changes`, `sqitch.events`, `sqitch.tags`, ...).
- **Strengths:** explicit dependencies, verify scripts, works well for databases with lots of functions and views.
- **Weaknesses:** smaller community; Perl-based install; the plan file is one more thing to merge.

## Framework Built-ins

If you use one of these frameworks, you almost always use its own migration system.

### Rails (Active Record)

```bash
bin/rails generate migration AddPhoneToCustomers phone:string
bin/rails db:migrate
bin/rails db:rollback
bin/rails db:migrate:status
```

```ruby
# db/migrate/20260310101500_add_phone_to_customers.rb
class AddPhoneToCustomers < ActiveRecord::Migration[8.0]
  def change
    add_column :customers, :phone, :string
  end
end
```

A `change` method is reversible automatically for operations Rails knows how to invert. Rails keeps `schema_migrations` (versions only) and writes `db/schema.rb` or `db/structure.sql` after each run. Many of the best practices in Chapter 5 came from Rails teams (the `strong_migrations` gem flags unsafe operations).

### Django

```bash
python manage.py makemigrations shop      # diff models -> new migration file
python manage.py sqlmigrate shop 0003     # show the SQL it will run
python manage.py migrate                  # apply
```

```python
# shop/migrations/0003_customer_phone.py
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("shop", "0002_order")]

    operations = [
        migrations.AddField(
            model_name="customer",
            name="phone",
            field=models.CharField(max_length=20, null=True, blank=True),
        ),
    ]
```

Django migrations form a **dependency graph** (each file lists its parents), stored in `django_migrations`. On PostgreSQL each migration runs in a transaction unless it sets `atomic = False`.

### Alembic (Python, SQLAlchemy)

```bash
alembic revision --autogenerate -m "add customers phone"
alembic upgrade head        # apply all
alembic downgrade -1        # undo one
alembic current             # which revision is the database at?
alembic heads               # more than one head = two branches need a merge
```

```python
"""add customers phone

Revision ID: 3f2a1b4c5d6e
Revises: 9c8b7a6d5e4f
"""
from alembic import op
import sqlalchemy as sa

revision = "3f2a1b4c5d6e"
down_revision = "9c8b7a6d5e4f"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("customers", sa.Column("phone", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("customers", "phone")
```

Alembic links revisions with `down_revision` (a linked list, not timestamps) and stores only the current head in `alembic_version`. When two branches both add a revision on top of the same parent, `alembic heads` shows two heads and `alembic merge` creates a merge revision.

## Looking Inside the History Tables

Whatever the tool, when something goes wrong you end up reading its history table in SQL. A handy first query on an unfamiliar database is "which tool manages this?":

```sql
-- Simulate a database managed by Prisma, then look for known history tables
CREATE TABLE _prisma_migrations (
  id                  varchar(36) PRIMARY KEY,
  checksum            varchar(64) NOT NULL,
  finished_at         timestamptz,
  migration_name      varchar(255) NOT NULL,
  logs                text,
  rolled_back_at      timestamptz,
  started_at          timestamptz NOT NULL DEFAULT now(),
  applied_steps_count integer NOT NULL DEFAULT 0
);

SELECT t AS history_table
FROM unnest(ARRAY['_prisma_migrations', 'drizzle.__drizzle_migrations', 'knex_migrations',
                  'pgmigrations', 'flyway_schema_history', 'databasechangelog',
                  'schema_migrations', 'alembic_version', 'kysely_migration']) AS t
WHERE to_regclass(t) IS NOT NULL;
```
```text
   history_table
--------------------
 _prisma_migrations
(1 row)
```

`to_regclass('name')` returns NULL instead of an error when a table does not exist, which makes it perfect for probing.

Prisma marks a migration that failed half way with `finished_at IS NULL` and `rolled_back_at IS NULL`. `prisma migrate deploy` refuses to continue until you resolve it (Chapter 4 and 7):

```sql
-- db: empty
CREATE TABLE _prisma_migrations (
  id varchar(36) PRIMARY KEY, checksum varchar(64) NOT NULL, finished_at timestamptz,
  migration_name varchar(255) NOT NULL, logs text, rolled_back_at timestamptz,
  started_at timestamptz NOT NULL DEFAULT now(),
  applied_steps_count integer NOT NULL DEFAULT 0
);
INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, logs)
VALUES
  ('a1', 'c0ffee', '2026-03-01 09:05+00', '20260301090000_init', NULL),
  ('b2', 'beef01', NULL, '20260310101500_add_customers_phone',
   'ERROR: column "phone" of relation "customers" already exists');

SELECT migration_name, left(logs, 40) AS error
FROM _prisma_migrations
WHERE finished_at IS NULL AND rolled_back_at IS NULL;
```
```text
           migration_name           |                  error
------------------------------------+------------------------------------------
 20260310101500_add_customers_phone | ERROR: column "phone" of relation "custo
(1 row)
```

## Comparison Table

| Tool | Language / runtime | You write | Diffing | Down | Lock | History table |
|---|---|---|---|---|---|---|
| node-pg-migrate | Node.js | JS/TS builder or SQL | No | Yes | Advisory | `pgmigrations` |
| Knex | Node.js | JS builder | No | Yes | Table | `knex_migrations` |
| Kysely | TypeScript | TS builder | No | Yes | Advisory | `kysely_migration` |
| dbmate | Go binary / npm | SQL | No | Yes | None* | `schema_migrations` |
| Prisma Migrate | Node.js | Prisma schema → SQL | Yes | No | Advisory | `_prisma_migrations` |
| Drizzle Kit | Node.js | TS schema → SQL | Yes | No | None* | `__drizzle_migrations` |
| TypeORM | Node.js | Entities → TS | Yes | Yes | None* | `migrations` |
| Sequelize | Node.js | JS by hand | No | Yes | None | `SequelizeMeta` |
| Flyway | JVM / Docker | SQL | Paid | Paid | Advisory | `flyway_schema_history` |
| Liquibase | JVM / Docker | XML/YAML/SQL | `diff-changelog` | Yes | Table | `databasechangelog` |
| Atlas | Go binary | SQL/HCL → SQL | Yes | Plan-based | Advisory | `atlas_schema_revisions` |
| golang-migrate | Go binary | SQL | No | Yes | Advisory | `schema_migrations` |
| Alembic | Python | Python (autogen) | Yes | Yes | None* | `alembic_version` |
| Rails / Django | Ruby / Python | Framework code | Django yes | Yes | Rails advisory | `schema_migrations` / `django_migrations` |

\* "None" means the tool does not take its own lock; run migrations from **one** place (a single CI job or a Kubernetes Job), or wrap the command with your own advisory lock (Chapter 8). Details change between versions, so check the docs of the version you use.

:::warning Two tools, one database: pick one
Never let two migration tools manage the same tables (for example Prisma for some tables and Knex for others). Each tool thinks it owns the schema; Prisma will report the other tool's tables as drift and may suggest dropping them. If you must switch tools, baseline the new tool from the current schema (Chapter 4) and retire the old one completely.
:::

## How to Choose

:::eli10 Picking shoes
Football boots, hiking boots and slippers are all good shoes. The best one depends on where you are walking. A migration tool is the same: the best one depends on your language, your team and how careful you need to be.
:::

```mermaid
flowchart TD
  A["Framework with built-in migrations?"] -->|"yes"| B["Use it: Rails, Django, Alembic"]
  A -->|"no"| C["Using Prisma or Drizzle as the ORM?"]
  C -->|"yes"| D["Use its migrator, review generated SQL"]
  C -->|"no"| E["Many languages or a DBA team?"]
  E -->|"yes"| F["Flyway, Liquibase or Atlas"]
  E -->|"no"| G["Node.js and want plain SQL?"]
  G -->|"yes"| H["node-pg-migrate, dbmate or Knex"]
  G -->|"no"| I["Go service: golang-migrate or Atlas"]
```

Questions that decide it:

1. **What does the rest of the stack use?** The ORM's own migrator keeps models and schema in sync. Fighting your framework costs more than any feature gains.
2. **SQL or a DSL?** Plain SQL is what reviewers, DBAs and PostgreSQL docs speak. Builders and DSLs are portable across databases but hide what actually runs.
3. **Do you want diffing?** Diffing saves typing for simple changes. It never removes the need to review the output.
4. **How risky is your data?** For a high-traffic or regulated system, value linting (Atlas, squawk, strong_migrations), explicit rollbacks (Liquibase) and dry runs (`update-sql`, `--dry-run`).
5. **One database engine or many?** PostgreSQL-only tools (node-pg-migrate) can use every PostgreSQL feature; multi-engine tools aim at the common subset.

:::tip The tool matters less than the habits
Every tool here can ship a migration that locks your biggest table for ten minutes, and every tool can run perfect zero-downtime changes. The habits in Chapters 5 to 8 (small changes, lock timeouts, expand and contract, CI from zero, review) matter far more than the brand.
:::

## Practice

:::question Q1. What do Flyway's `V3__add_phone.sql` and `R__paid_orders_view.sql` files mean?
**Answer:** `V3__` is a versioned migration: it runs once, in version order, and its checksum must never change. `R__` is a repeatable migration: it has no version, runs after the versioned ones, and runs again every time its checksum changes. Repeatables suit views, functions and grants that you redefine with `CREATE OR REPLACE`.
:::

:::question Q2. What does Knex's `migrate:rollback` undo, and how is that different from `migrate:down`?
**Answer:** `migrate:rollback` undoes every migration in the most recent **batch** (all files applied by the last `migrate:latest`), newest first. `migrate:down` undoes only the single most recent migration.
:::

:::question Q3. golang-migrate reports "Dirty database version 5. Fix and force version." What happened, and is `migrate force 5` the fix?
**Answer:** Migration 5 started and failed; golang-migrate marks a version dirty before running it and only clears the flag on success. `force` only rewrites the version row; it runs no SQL. First inspect the database and either finish migration 5 by hand (then `force 5`) or undo its partial changes (then `force 4`), fix the file, and run `up` again.
:::

:::question Q4. What does this query return?
```sql
-- db: empty
CREATE TABLE knex_migrations (id serial PRIMARY KEY, name text, batch int);
INSERT INTO knex_migrations (name, batch) VALUES
  ('a.js', 1), ('b.js', 2), ('c.js', 2), ('d.js', 3);
SELECT count(*) AS undone_by_rollback FROM knex_migrations
WHERE batch = (SELECT max(batch) FROM knex_migrations);
```
```text
 undone_by_rollback
--------------------
                  1
(1 row)
```
**Answer:** `1`: only `d.js` is in the latest batch (3). Running `migrate:rollback` a second time would then undo `b.js` and `c.js` together.
:::

:::question Q5. Why is TypeORM's `synchronize: true` dangerous in production?
**Answer:** On every app start it compares entities with the database and alters the schema to match, with no migration file, no review and no history. A renamed property becomes a dropped column plus a new one, losing data. Use generated migrations and `migration:run` instead.
:::

:::question Q6. Which tools let you write migrations in plain SQL, and why might a team want that?
**Answer:** node-pg-migrate (SQL mode), dbmate, Flyway, golang-migrate, Liquibase (formatted SQL), sqitch, Atlas versioned files, and Prisma/Drizzle (generated SQL you can edit). Plain SQL is exactly what PostgreSQL runs: reviewers and DBAs can judge locks and performance, every PostgreSQL feature is available, and nothing is hidden behind a builder.
:::

:::question Q7. What role does Atlas's `--dev-url` (or Prisma's shadow database) play?
**Answer:** It is a temporary, empty database the tool uses to replay migrations and normalise schemas so it can compute an accurate diff and validate SQL, without touching your real database. That is why these tools need permission to create or use a scratch database in development and CI.
:::

:::exercise Diagnose a Flyway history
After a failed deploy, the on-call engineer runs a query on `flyway_schema_history`. Write the query that lists every row that is not successful, plus the highest successfully applied version, so the team knows where the database really stands.

**Solution**

```sql
-- db: empty
CREATE TABLE flyway_schema_history (
  installed_rank int PRIMARY KEY, version varchar(50), description varchar(200),
  script varchar(1000), success boolean NOT NULL
);
INSERT INTO flyway_schema_history VALUES
  (1, '1', 'create customers', 'V1__create_customers.sql', true),
  (2, '2', 'create orders', 'V2__create_orders.sql', true),
  (3, '3', 'add customers phone', 'V3__add_customers_phone.sql', true),
  (4, '4', 'add orders coupon', 'V4__add_orders_coupon.sql', false);

SELECT script AS failed_script,
       (SELECT max(version::int) FROM flyway_schema_history
        WHERE success AND version IS NOT NULL) AS last_good_version
FROM flyway_schema_history
WHERE NOT success;
```
```text
       failed_script       | last_good_version
---------------------------+-------------------
 V4__add_orders_coupon.sql |                 3
(1 row)
```

The database stands at version 3. Because PostgreSQL rolled back V4's transaction, the fix is: correct `V4__add_orders_coupon.sql`, run `flyway repair` to remove the failed row, then `flyway migrate`. (Casting `version` to `int` works here because versions are whole numbers; Flyway itself compares versions part by part, so `1.10` sorts after `1.9`.)
:::

:::exercise Translate one migration into three tools
The team is evaluating tools. Write the "add a `loyalty_points integer NOT NULL DEFAULT 0` column to `customers`" migration, with its reverse, for (a) node-pg-migrate, (b) Liquibase formatted SQL, (c) golang-migrate. Then run the SQL itself to check it works on the shop database.

**Solution**

```js norun
// (a) node-pg-migrate
exports.up = (pgm) => {
  pgm.addColumn("customers", {
    loyalty_points: { type: "integer", notNull: true, default: 0 },
  });
};
exports.down = (pgm) => {
  pgm.dropColumn("customers", "loyalty_points");
};
```

```pgsql
-- (b) Liquibase formatted SQL
--liquibase formatted sql
--changeset shop-team:add-customers-loyalty-points
ALTER TABLE customers ADD COLUMN loyalty_points integer NOT NULL DEFAULT 0;
--rollback ALTER TABLE customers DROP COLUMN loyalty_points;

-- (c) golang-migrate: 000004_add_customers_loyalty_points.up.sql
ALTER TABLE customers ADD COLUMN loyalty_points integer NOT NULL DEFAULT 0;
-- 000004_add_customers_loyalty_points.down.sql
ALTER TABLE customers DROP COLUMN loyalty_points;
```

```sql
ALTER TABLE customers ADD COLUMN loyalty_points integer NOT NULL DEFAULT 0;
SELECT name, loyalty_points FROM customers ORDER BY id LIMIT 3;
```
```text
    name    | loyalty_points
------------+----------------
 Asha Patel |              0
 Ben Carter |              0
 Chen Wei   |              0
(3 rows)
```

All three produce the same SQL. With a constant default, existing rows get `0` instantly on PostgreSQL 11+, without rewriting the table (Chapter 5).
:::

:::exercise Pick a tool for three teams
Recommend a migration tool for each team and give two reasons. (a) A Next.js app already using Prisma for queries. (b) A company with Java, Go and Node.js services sharing a PostgreSQL cluster, with a DBA who reviews every change. (c) A small Node.js API using raw `pg` queries, PostgreSQL only, whose developers like writing SQL.

**Solution**

(a) **Prisma Migrate**: it keeps the Prisma schema, the generated client and the database in sync, and its migration files are plain SQL that can be reviewed and edited. (b) **Flyway** (or Liquibase/Atlas): language-neutral, runs from CI or Docker for every service, plain SQL that the DBA can review, strong history and validation. (c) **node-pg-migrate** in SQL mode (or dbmate): PostgreSQL-native, tiny, plain SQL files, advisory locking, no ORM required.
:::

:::remember
- Every tool does the same core job: ordered changes, applied once, recorded in a history table.
- SQL-first runners (node-pg-migrate, dbmate, Flyway, golang-migrate) show exactly what runs; builders and DSLs (Knex, Liquibase YAML) trade visibility for portability.
- ORM tools (Prisma, Drizzle, TypeORM) generate migrations from models; always review the generated SQL.
- Know your tool's history table: it is where you diagnose failed, dirty or mismatched migrations.
- Locks differ: advisory locks release themselves; table locks (Knex, Liquibase) can get stuck.
- golang-migrate `force`, Flyway `repair` and Prisma `resolve` only fix bookkeeping; the database must be fixed first.
- Use one migration tool per database; switching needs a baseline.
- Choose by stack, team and risk, then invest in habits: small changes, review, CI from zero, safe locking.
:::
