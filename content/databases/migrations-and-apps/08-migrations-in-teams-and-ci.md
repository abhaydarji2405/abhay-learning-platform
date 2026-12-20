# Migrations in Teams and CI/CD

:::goals
- Explain why two branches can create conflicting migrations, and fix the conflict by rebasing your migration
- Detect pending, out-of-order, missing and edited migrations with plain SQL on the history table
- Build a CI pipeline that applies every migration to a fresh PostgreSQL, checks for schema drift and lints with squawk
- Write SQL "schema health" checks (missing primary keys, unindexed foreign keys, int ids) that run in CI
- Choose where migrations run in a deployment: a pipeline step, a Kubernetes Job, a Helm hook, never a serverless cold start
- Keep many app instances from migrating at the same time with an advisory lock
- Create a preview database per pull request with Neon branching
- Seed test and demo data idempotently, and refuse to seed production
:::

Chapters 1 to 7 taught you what a migration is, how to write one, which tools exist, how to
change a busy table without downtime, how to move data, and how to recover when things go
wrong. All of that assumed one person, one laptop, one database. Real teams have ten people,
five branches open at once, a CI server, a staging database, preview environments, and a
production database that must never be surprised.

This chapter is about the **process** around migrations: how a team writes them without
stepping on each other, how robots check them, and how they reach production.

## One Schema, Many Hands

:::eli10 The class diary
Imagine a class diary where every student may add a page. Asha writes "Page 12: we got a
hamster". On the same afternoon, Ben, at home, also writes "Page 12: the hamster's name is
Biscuit". When both bring their pages to school, there are two page 12s. Worse, Ben's page
talks about a hamster that, in his copy of the diary, nobody has introduced yet. The teacher
needs rules: who numbers pages, what happens when two pages collide, and who checks a page
before it is glued in.
:::

A migration history is that diary. Every migration assumes the database already looks like
"all the earlier migrations, applied in order". When two developers branch from the same
commit and each add a migration, three different problems can appear:

| Problem | Example | Who notices |
|---|---|---|
| **Name or number clash** | Both create `0042_...sql` | Git (sometimes), the tool (sometimes) |
| **Order surprise** | Asha's `20261201` merges after Ben's `20261203` was deployed | The tool, if it checks order |
| **Logical conflict** | Asha renames `city` to `town`; Ben adds an index on `city` | Nobody, until production fails |

The first two are bookkeeping. The third is the dangerous one: each migration is correct on
its own branch, and the combination is broken.

### Sequential numbers vs timestamps

Tools name migrations in one of two ways:

- **Sequential numbers** (`0001_init.sql`, `0002_add_orders.sql`), used by Drizzle Kit and
  many hand-rolled runners. Clashes are loud: two `0042` files is an obvious conflict, and a
  merge-conflict in a journal file (Drizzle's `meta/_journal.json`) forces someone to look.
- **Timestamps** (`20261201093000_add_orders`), used by Prisma, Knex, node-pg-migrate,
  Rails. Two developers almost never pick the same name, so files merge silently. The order
  problem remains: a migration created on Monday can be merged on Friday, after newer ones
  already reached production.

Neither is "better". Numbers make conflicts visible; timestamps make them rarer but quieter.
Both need a CI check, which you will build below.

### Rebasing a migration

When your branch is behind `main` and `main` gained new migrations, the clean fix is to make
your migration the **newest** one again, exactly like rebasing commits:

```bash
git fetch origin
git rebase origin/main

# Prisma: throw away your generated migration and create it again on top of main
rm -r prisma/migrations/20261201093000_add_loyalty_points
npx prisma migrate dev --name add_loyalty_points

# Drizzle: take main's _journal.json, delete your SQL file and snapshot,
# then generate again so the snapshot chain is correct
git checkout --ours drizzle/meta/_journal.json   # during a rebase, "ours" = main
npx drizzle-kit generate --name add_loyalty_points
npx drizzle-kit check
```

Regenerating (instead of renaming the file) matters for tools that store a **snapshot** of
the schema next to each migration (Drizzle) or compare against a shadow database (Prisma):
the new migration is computed from the schema that now includes your teammates' changes.

:::warning Never edit a migration that has run somewhere shared
Once a migration has been applied to staging or production, its file is history. Editing it
changes nothing in those databases (the tool thinks it already ran), but a fresh database
built from the files now differs from production. Most tools store a **checksum** of each
file and refuse to continue when it changes (Prisma, Flyway, Knex with validation,
node-pg-migrate with `--check-order`). If a shipped migration was wrong, write a **new**
migration that fixes it (chapter 7).
:::

### Seeing the history problems in SQL

Every tool keeps a history table (chapter 1). With that table and the list of files in the
repository, four questions answer almost every "what state is this database in?" debate.
Here the files in the repo are a `VALUES` list and the checksum is an `md5` of the file
content, just as the tiny runner in chapter 2 did:

```sql
-- db: empty
CREATE TABLE schema_migrations (
  version    text PRIMARY KEY,
  name       text NOT NULL,
  checksum   text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);
-- What production says it has applied
INSERT INTO schema_migrations (version, name, checksum) VALUES
  ('20261110', 'init',            md5('create table customers ...')),
  ('20261118', 'add_orders',      md5('create table orders ...')),
  ('20261203', 'add_reviews',     md5('create table reviews ...')),
  ('20261205', 'drop_temp_table', md5('drop table temp_import'));

-- What the repository on main contains right now
CREATE TEMP TABLE repo_files (version text, name text, body text);
INSERT INTO repo_files VALUES
  ('20261110', 'init',               'create table customers ...'),
  ('20261118', 'add_orders',         'create table orders (id bigint ...'),  -- edited!
  ('20261201', 'add_loyalty_points', 'alter table customers add ...'),       -- merged late
  ('20261203', 'add_reviews',        'create table reviews ...'),
  ('20261210', 'add_wishlist',       'create table wishlist ...');

SELECT f.version, f.name,
       CASE
         WHEN m.version IS NULL AND f.version < (SELECT max(version) FROM schema_migrations)
           THEN 'pending, OUT OF ORDER'
         WHEN m.version IS NULL THEN 'pending'
         WHEN m.checksum <> md5(f.body) THEN 'EDITED after it ran'
         ELSE 'applied'
       END AS state
FROM repo_files f
LEFT JOIN schema_migrations m USING (version)
UNION ALL
SELECT m.version, m.name, 'applied but MISSING from repo'
FROM schema_migrations m
WHERE NOT EXISTS (SELECT 1 FROM repo_files f WHERE f.version = m.version)
ORDER BY version;
```
```text
 version  |        name        |             state             
----------+--------------------+-------------------------------
 20261110 | init               | applied
 20261118 | add_orders         | EDITED after it ran
 20261201 | add_loyalty_points | pending, OUT OF ORDER
 20261203 | add_reviews        | applied
 20261205 | drop_temp_table    | applied but MISSING from repo
 20261210 | add_wishlist       | pending
(6 rows)
```

Each state has a standard response:

- **pending**: normal. The next deploy applies it.
- **pending, out of order**: someone's old branch merged late. Most tools refuse by default
  (node-pg-migrate's order check, Flyway without `outOfOrder`). Prisma applies it but warns.
  Either rebase it to a new timestamp (if it has not run anywhere shared) or allow it
  explicitly after checking it does not depend on anything newer.
- **edited after it ran**: revert the edit and write a new migration.
- **applied but missing from repo**: a migration ran from a branch that was later
  abandoned, or someone deleted a file. The database has a change the code does not know
  about. Find out what it did, then either restore the file or write a migration that undoes
  it and remove the history row on purpose (chapter 7 covers fixing history).

:::tip Make the logical conflicts visible
Bookkeeping checks cannot find "Asha renamed the column Ben indexes". Two habits catch most of
them: (1) CI applies **all** migrations of the merged result to a fresh database (an index on
a renamed column fails right there), and (2) a required reviewer for the migrations folder,
who reads every migration PR with the current schema in mind.
:::

## CI: Let the Robots Check Every Migration

:::eli10 The spell checker for your diary
Before a page is glued into the class diary, a helper reads it: "Is the page number right? Did
you use any banned words? Does it make sense after the pages before it?" The helper is boring
and never tired, so it catches the silly mistakes, and the teacher only has to think about the
interesting ones. CI is that helper for migrations.
:::

A good migration pipeline runs on every pull request and checks five things:

1. **Apply from zero.** Create an empty PostgreSQL (same major version as production), run
   every migration in order. If any fails, the PR fails.
2. **Drift.** The schema you get from the migrations equals the schema your code or ORM
   expects (no forgotten `migrate dev`, no hand-made change).
3. **Lint.** A linter flags operations that lock or rewrite busy tables.
4. **History rules.** No edited or deleted migrations; new migrations are newer than `main`.
5. **Tests.** Your integration tests run against the migrated database (chapter 12).

```mermaid
flowchart LR
  PR["Pull request"] --> A["Apply all migrations to fresh Postgres"]
  A --> D["Drift check"]
  A --> L["Lint with squawk"]
  A --> H["History rules"]
  D --> T["Integration tests"]
  L --> T
  H --> T
  T --> R["Required review by migration owner"]
  R --> M["Merge to main"]
```

### A complete GitHub Actions workflow

This workflow uses a PostgreSQL 18 **service container**: GitHub starts it next to the job and
it is reachable on `localhost:5432`. The `npm run db:migrate` script is whatever your tool
uses (`prisma migrate deploy`, `drizzle-kit migrate`, `node-pg-migrate up`, `knex migrate:latest`).

```yaml
# .github/workflows/migrations.yml
name: migrations

on:
  pull_request:
    paths:
      - "migrations/**"
      - "prisma/**"
      - "src/db/**"
      - ".github/workflows/migrations.yml"

jobs:
  migrate:
    runs-on: ubuntu-latest
    services:
      postgres:
        image: postgres:18
        env:
          POSTGRES_USER: app
          POSTGRES_PASSWORD: app
          POSTGRES_DB: app_test
        ports: ["5432:5432"]
        options: >-
          --health-cmd "pg_isready -U app"
          --health-interval 5s
          --health-timeout 5s
          --health-retries 10
    env:
      DATABASE_URL: postgres://app:app@localhost:5432/app_test
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0          # we need main's history for the rules below
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci

      - name: Apply every migration to an empty database
        run: npm run db:migrate

      - name: Apply them again (must be a no-op)
        run: npm run db:migrate

      - name: Schema health checks
        run: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f ci/schema-checks.sql

      - name: Integration tests
        run: npm test
```

Running the migrate command twice is a cheap trick with a big payoff: it proves the tool
recorded everything in its history table and that nothing is applied twice.

### Drift detection

**Drift** means "the real schema differs from what the migrations say it should be". It has
two flavours:

- **Code drift**: a developer changed `schema.prisma` or the Drizzle `schema.ts` but forgot
  to generate a migration. The app expects a column no migration creates.
- **Database drift**: someone ran `ALTER TABLE` by hand on staging or production. The
  database has something no migration created.

For code drift, ask your tool to compare the migrations with the schema file:

```bash
# Prisma 6: compare "all migrations applied" with schema.prisma; exit code 2 = difference
npx prisma migrate diff \
  --from-migrations prisma/migrations \
  --to-schema-datamodel prisma/schema.prisma \
  --shadow-database-url "$SHADOW_DATABASE_URL" \
  --exit-code

# Drizzle: generate would create a new migration if schema.ts changed; fail if it did
npx drizzle-kit generate --name ci_drift_probe
if [ -n "$(git status --porcelain drizzle/)" ]; then
  echo "schema.ts changed without a migration: run drizzle-kit generate"; exit 1
fi
npx drizzle-kit check     # also catches broken snapshot chains after merges
```

For database drift, compare a schema-only dump of the real database with a dump of a fresh
database built from the migrations:

```bash
# Build the "expected" schema from migrations (CI database), and dump the real one read-only
pg_dump --schema-only --no-owner --no-privileges "$DATABASE_URL"     > expected.sql
pg_dump --schema-only --no-owner --no-privileges "$STAGING_RO_URL"   > actual.sql
diff -u expected.sql actual.sql && echo "No drift"
```

Raw dumps are noisy (ordering, comments, version headers). Dedicated tools compare schemas
semantically: `prisma migrate diff --from-url ... --to-migrations ...`, Atlas
(`atlas schema diff`), or Liquibase `diff`. Run the database-drift job on a schedule (say,
nightly against staging and production with a read-only user), not on every PR.

:::note Prisma's shadow database
`prisma migrate dev` and `migrate diff --from-migrations` replay your migrations into a
temporary **shadow database** to learn what they produce. In CI, point
`SHADOW_DATABASE_URL` at a second database on the same service container (create it in a
step with `createdb`). Never point it at a real database: Prisma wipes it.
:::

### Linting with squawk

**squawk** is a linter for PostgreSQL migrations. It parses your `.sql` files with
PostgreSQL's real parser and warns about operations known to cause outages. Rules you will
meet often:

| Rule | What it catches | Safer pattern (chapter 5) |
|---|---|---|
| `require-concurrent-index-creation` | `CREATE INDEX` without `CONCURRENTLY` blocks writes | `CREATE INDEX CONCURRENTLY` |
| `constraint-missing-not-valid` | Adding a FK/CHECK scans the table under lock | `ADD ... NOT VALID`, then `VALIDATE` |
| `adding-required-field` | `ADD COLUMN ... NOT NULL` without default fails or locks | Add nullable, backfill, then enforce |
| `changing-column-type` | Most type changes rewrite the table | New column + backfill + swap |
| `renaming-column`, `renaming-table` | Old app code breaks instantly | Expand and contract |
| `ban-drop-column`, `ban-drop-table` | Irreversible data loss | Stop using it first, drop later |
| `prefer-bigint-over-int`, `prefer-identity`, `prefer-timestamptz` | Types you will regret | `bigint`, identity, `timestamptz` |
| `require-timeout-settings` | No `lock_timeout` before risky DDL | `SET lock_timeout = '5s';` |

Install it from npm and run it only on the migrations a PR adds:

```bash
npm install --global squawk-cli

# Lint only the migration files this PR changed
git diff --name-only --diff-filter=A origin/main...HEAD -- 'migrations/*.sql' \
  | xargs --no-run-if-empty squawk
```

A small config file sets the target version and turns off rules that do not fit your team:

```toml
# .squawk.toml
pg_version = "18.0"
assume_in_transaction = true        # our runner wraps each migration in BEGIN/COMMIT
excluded_rules = ["prefer-robust-stmts"]
```

When a flagged operation is fine (an index on a brand-new, empty table does not need
`CONCURRENTLY`), recent squawk versions let you silence one rule on one statement with a
comment such as `-- squawk-ignore require-concurrent-index-creation`. Make the comment
explain *why*, so the reviewer can agree.

:::tip Lint the SQL your ORM generates
Prisma, Drizzle and TypeORM all write plain `.sql` migration files. Squawk does not care who
wrote the SQL. Point it at `prisma/migrations/*/migration.sql` or `drizzle/*.sql` and you get
the same protection as hand-written migrations.
:::

### Schema health checks in SQL

Linters read migration files. Some rules are easier to check on the **result**: the schema
after all migrations ran. PostgreSQL describes itself in its system catalogs, so a few
queries in `ci/schema-checks.sql` can fail the build. Here is the "foreign key without an
index" check on the sample shop database (unindexed foreign keys make deletes on the parent
table and joins slow):

```sql
SELECT c.conrelid::regclass AS table_name,
       a.attname            AS fk_column,
       c.confrelid::regclass AS references
FROM pg_constraint c
JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
WHERE c.contype = 'f'
  AND NOT EXISTS (
        SELECT 1 FROM pg_index i
        WHERE i.indrelid = c.conrelid AND i.indkey[0] = c.conkey[1])
ORDER BY 1, 2;
```
```text
 table_name  |  fk_column  | references 
-------------+-------------+------------
 categories  | parent_id   | categories
 products    | category_id | categories
 orders      | customer_id | customers
 order_items | product_id  | products
 reviews     | customer_id | customers
 reviews     | product_id  | products
 employees   | manager_id  | employees
(7 rows)
```

`order_items.order_id` is missing from the list because it is the first column of the primary
key, so that index already serves it. Everything else would need an index in a real app.
(The check looks at single-column foreign keys and the first index column, which covers the
common case.)

Two more checks: tables without a primary key, and `integer` identity columns that will
overflow at 2,147,483,647 (chapter 14 converts one to `bigint`):

```sql
CREATE TABLE import_log (line text);          -- a careless table, for the demo

SELECT 'no primary key' AS problem, c.oid::regclass::text AS object
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind = 'r' AND n.nspname = 'public'
  AND NOT EXISTS (SELECT 1 FROM pg_constraint p
                  WHERE p.conrelid = c.oid AND p.contype = 'p')
UNION ALL
SELECT 'int identity, prefer bigint', table_name || '.' || column_name
FROM information_schema.columns
WHERE table_schema = 'public' AND is_identity = 'YES' AND data_type = 'integer'
ORDER BY 1, 2;
```
```text
           problem           |    object     
-----------------------------+---------------
 int identity, prefer bigint | categories.id
 int identity, prefer bigint | customers.id
 int identity, prefer bigint | employees.id
 int identity, prefer bigint | orders.id
 int identity, prefer bigint | products.id
 int identity, prefer bigint | reviews.id
 no primary key              | import_log
(7 rows)
```

To make CI fail, wrap a check in a `DO` block that raises an error when it finds rows. With
`psql -v ON_ERROR_STOP=1` the error stops the script and turns the job red:

```sql
-- expect: error
CREATE TABLE import_log (line text);

DO $$
DECLARE bad text;
BEGIN
  SELECT string_agg(c.oid::regclass::text, ', ') INTO bad
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind = 'r' AND n.nspname = 'public'
    AND NOT EXISTS (SELECT 1 FROM pg_constraint p
                    WHERE p.conrelid = c.oid AND p.contype = 'p');
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'tables without a primary key: %', bad;
  END IF;
END $$;
```
```text
CREATE TABLE

ERROR:  tables without a primary key: import_log
```

:::tip Start with warnings, then tighten
A legacy schema fails every check on day one. Record today's violations in an allow-list
(`AND c.oid::regclass::text NOT IN ('legacy_table', ...)`) so CI only fails on **new**
problems. Shrink the list over time.
:::

### History rules in CI

The last two automated checks protect the history itself: shipped migrations never change,
and new ones are always newer than everything on `main`.

```bash
#!/usr/bin/env bash
# ci/check-migration-history.sh
set -euo pipefail
base=origin/main

# 1. Shipped migrations are immutable: no modified, deleted or renamed files
changed=$(git diff --name-only --diff-filter=MDR "$base"...HEAD -- migrations/)
if [ -n "$changed" ]; then
  echo "These migrations already exist on main and must not change:"
  echo "$changed"
  exit 1
fi

# 2. New migrations must sort after the newest migration on main
newest_on_main=$(git ls-tree --name-only "$base" migrations/ | sort | tail -n 1)
for f in $(git diff --name-only --diff-filter=A "$base"...HEAD -- migrations/); do
  if [[ "$f" < "$newest_on_main" || "$f" == "$newest_on_main" ]]; then
    echo "$f is older than $newest_on_main on main. Rebase and regenerate it."
    exit 1
  fi
done
echo "Migration history OK"
```

### Required review

Robots catch patterns; people catch intent. Make a migration owner (or a small group) a
required reviewer for the migrations folder with a `CODEOWNERS` file and branch protection:

```text
# .github/CODEOWNERS
/migrations/          @your-org/database-reviewers
/prisma/migrations/   @your-org/database-reviewers
/drizzle/             @your-org/database-reviewers
```

A reviewer's checklist (chapter 2 has the full one): Does it lock a busy table? Is it
expand or contract, and is the app code for that phase already deployed? Is there a
`lock_timeout`? Does it need `CONCURRENTLY` (and therefore no transaction)? Is the data
change batched? What is the rollback or roll-forward plan?

## Running Migrations in Deployment Pipelines

:::eli10 Moving the furniture before the guests arrive
If you are rearranging the living room for a party, you move the sofa **before** the guests
come in, not while they are sitting on it. And you do it once, with one person in charge,
not with every guest grabbing a corner. Migrations in a deploy are the same: one runner,
at the right moment, before the new code needs the new room.
:::

### Before or after the app deploy?

Chapter 5 introduced expand and contract. In a pipeline, that becomes a simple rule:

- **Expand migrations** (add table, add nullable column, add index) run **before** the new
  app version is deployed. The old app ignores the new things; the new app needs them.
- **Contract migrations** (drop column, drop old table, add a constraint the old code would
  violate) run **after** every instance of the old app is gone, usually in a **later
  release**.

```mermaid
flowchart LR
  B["Build and test image"] --> E["Run expand migrations"]
  E --> D["Roll out new app version"]
  D --> V["Verify health and metrics"]
  V --> N["Next release: contract migrations"]
```

Most teams therefore run "pending migrations" as a step **before** the rollout and simply
never put contract changes in the same release as the code change that stops using the
column.

### Where the migration step runs

| Where | How | Good | Watch out |
|---|---|---|---|
| CI/CD pipeline step | A job with DB credentials runs `migrate deploy` | Simple, one runner, logs in CI | CI needs network access to the DB |
| Kubernetes Job | A one-off Job using the app image | Runs inside the cluster network | Must finish before the rollout starts |
| Helm / Argo CD hook | Job annotated as pre-upgrade / PreSync | Ordering handled by the tool | Failed hooks block deploys (that is good) |
| initContainer | Each pod migrates on start | Zero extra setup | Every pod runs it; needs a lock; slow starts |
| App start-up code | `await migrate()` in `main()` | Easy for one instance | Races with many instances; ties boot to DDL |
| Serverless function | On cold start | Avoid | Hundreds of concurrent cold starts, timeouts |

A Helm pre-upgrade hook is a common, solid choice on Kubernetes:

```yaml
# templates/migrate-job.yaml
apiVersion: batch/v1
kind: Job
metadata:
  name: {{ .Release.Name }}-migrate-{{ .Release.Revision }}
  annotations:
    "helm.sh/hook": pre-install,pre-upgrade
    "helm.sh/hook-weight": "-5"
    "helm.sh/hook-delete-policy": before-hook-creation,hook-succeeded
spec:
  backoffLimit: 0                 # do not retry a failed migration automatically
  activeDeadlineSeconds: 900
  template:
    spec:
      restartPolicy: Never
      containers:
        - name: migrate
          image: "{{ .Values.image.repository }}:{{ .Values.image.tag }}"
          command: ["npx", "prisma", "migrate", "deploy"]
          envFrom:
            - secretRef:
                name: app-migrator-db     # the owner role, not the app role
```

With Argo CD the same Job uses `argocd.argoproj.io/hook: PreSync`. `backoffLimit: 0`
matters: a migration that failed half-way should be looked at by a person (chapter 7), not
retried blindly.

:::warning Serverless and migrations
Never run migrations from inside a Lambda, a Vercel function or an edge function at
start-up. A traffic spike creates hundreds of cold starts, all trying to migrate, each with
a short timeout. Run migrations from the pipeline (a GitHub Actions job, a build step that
targets the right database) and deploy the functions afterwards. On Vercel-style platforms,
be careful with migrations inside the **build command**: preview builds must point at a
preview database, never production.
:::

### Many instances, one migrator: advisory locks

Even with a single pipeline step, two deploys can overlap (someone re-runs a job, two merges
land a minute apart). Good tools take a lock before migrating: Prisma Migrate and
node-pg-migrate use a PostgreSQL **advisory lock**, Knex uses a lock table, Flyway and
Liquibase have their own lock. If your tool or script does not, add one.

An advisory lock is a lock on a number that means whatever your application decides. It
blocks nothing else in the database. Chapter 2 built a runner with one; here is what it
looks like from the database side:

```sql
SET lock_timeout = '10s';
SELECT pg_try_advisory_lock(hashtext('schema-migrations')) AS got_lock;

SELECT locktype, mode, granted
FROM pg_locks
WHERE locktype = 'advisory';

SELECT pg_advisory_unlock(hashtext('schema-migrations')) AS released;
```
```text
SET

 got_lock 
----------
 t
(1 row)

 locktype |     mode      | granted 
----------+---------------+---------
 advisory | ExclusiveLock | t
(1 row)

 released 
----------
 t
(1 row)
```

A second session calling `pg_try_advisory_lock` with the same number at the same time would
get `f` and could exit politely ("another migration is running"). A session using
`pg_advisory_lock` (without `try`) waits instead. Session-level advisory locks are released
automatically when the connection closes, so a crashed migrator cannot leave the lock
stuck forever.

```text
 Deploy A (migrator)                  | Deploy B (migrator)
--------------------------------------+--------------------------------------
 SELECT pg_try_advisory_lock(42); → t |
 -- applies 20261210_add_wishlist ... |
                                      | SELECT pg_try_advisory_lock(42); → f
                                      | -- logs "migration in progress", exits 0
 SELECT pg_advisory_unlock(42);       |
```

A wrapper for any migration command, using node-pg-migrate's programmatic API as the example:

```ts
// scripts/migrate.ts  (run with: node --env-file=.env scripts/migrate.ts)
import pg from "pg";
import { runner } from "node-pg-migrate";

const LOCK_KEY = 727_001; // any constant your team agrees on
const client = new pg.Client({ connectionString: process.env.MIGRATOR_DATABASE_URL });
await client.connect();
try {
  await client.query("SET lock_timeout = '5s'");
  await client.query("SET statement_timeout = '15min'");
  const { rows } = await client.query<{ ok: boolean }>(
    "SELECT pg_try_advisory_lock($1) AS ok", [LOCK_KEY]);
  if (!rows[0].ok) {
    console.log("Another migration is running. Nothing to do.");
    process.exit(0);
  }
  await runner({ dbClient: client, dir: "migrations", direction: "up",
                 migrationsTable: "pgmigrations", checkOrder: true, log: console.log });
} finally {
  await client.end(); // closing the session releases the advisory lock
}
```

:::concept lock_timeout is part of every pipeline
The advisory lock stops two migrators fighting each other. `lock_timeout` stops one migrator
from fighting your **users**. Without it, an `ALTER TABLE` waiting behind a long query
queues every later query on that table behind itself, and the site freezes (chapter 5). Set
it in the migrator's session (or per role: `ALTER ROLE migrator SET lock_timeout = '5s'`)
and let the pipeline retry later if it times out.
:::

### Credentials: the migrator is not the app

Migrations need `CREATE`, `ALTER` and `DROP`. The running app needs only `SELECT`, `INSERT`,
`UPDATE`, `DELETE` on its tables. Use two roles: a **migrator/owner** role whose password
only the pipeline knows, and an **app** role used by the servers. Chapter 10 shows the
GRANTs; chapter 14's multi-tenant project needs this split for row-level security to work.

## Preview Databases per Pull Request

:::eli10 Each kid gets a photocopy
The teacher will not let every student scribble in the real class diary to "try an idea".
Instead she makes a photocopy for each one. They can glue, cut and draw on their copy, show
it to the class, and throw it away when they are done. A preview database is a photocopy of
the real database, one per pull request.
:::

A **preview environment** is a temporary deploy of a pull request (Vercel, Netlify, Render
and Fly all offer them). It needs a database. Sharing one staging database between all
previews fails quickly: PR 12 adds a column, PR 15 drops a table, and both previews break.

Options, from simplest to slickest:

1. **A schema per PR** on a shared dev server: `CREATE SCHEMA pr_123`, set `search_path`,
   run migrations into it. Cheap, but extensions and roles are shared.
2. **A database per PR** on a dev server: `CREATE DATABASE pr_123 TEMPLATE app_template`.
   Copying from a template database is fast because PostgreSQL copies files.
3. **Database branching** (Neon, Supabase branching, Xata): a copy-on-write clone of a whole
   database, made in about a second regardless of size, with its own connection string.

Neon's branches work like Git branches for data: a branch starts as a pointer to the
parent's storage and only stores the pages you change. A workflow that gives every PR its
own branch, migrates it and deletes it when the PR closes:

```yaml
# .github/workflows/preview-db.yml
name: preview-db
on:
  pull_request:
    types: [opened, reopened, synchronize, closed]

env:
  NEON_API_KEY: ${{ secrets.NEON_API_KEY }}
  NEON_PROJECT_ID: ${{ vars.NEON_PROJECT_ID }}
  BRANCH: preview/pr-${{ github.event.number }}

jobs:
  create-and-migrate:
    if: github.event.action != 'closed'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: npm }
      - run: npm ci
      - name: Create the branch if it does not exist (parent = a masked staging copy)
        run: |
          npx neonctl branches get "$BRANCH" --project-id "$NEON_PROJECT_ID" \
              >/dev/null 2>&1 \
            || npx neonctl branches create --project-id "$NEON_PROJECT_ID" \
                 --name "$BRANCH" --parent staging-masked
      - name: Migrate the preview branch
        run: |
          export DATABASE_URL=$(npx neonctl connection-string "$BRANCH" \
            --project-id "$NEON_PROJECT_ID")
          npm run db:migrate
          npm run db:seed:demo

  delete:
    if: github.event.action == 'closed'
    runs-on: ubuntu-latest
    steps:
      - run: npx neonctl branches delete "$BRANCH" --project-id "$NEON_PROJECT_ID"
```

The app's preview deploy then reads the branch's connection string (many platforms have a
Neon integration that injects it; otherwise pass it as an environment variable in the same
workflow). Neon also publishes ready-made GitHub Actions for creating and deleting branches;
the CLI version above shows what they do.

:::warning A copy of production is a copy of your users
Branching from production gives previews real customer emails, addresses and payment data,
readable by anyone who can open a preview link or a CI log. Branch from a **masked** copy
instead: a branch where a scheduled job has replaced personal data with fake values (next
section), or a branch built only from migrations plus synthetic seed data.
:::

## Seeding Test and Demo Data Safely

:::eli10 Toy food in the play kitchen
A play kitchen comes with plastic apples and bread so kids can practise cooking. Nobody puts
plastic apples in the real fridge. Seed data is the plastic food: useful in the play kitchen
(your laptop, tests, previews), dangerous if it ends up in the real one (production).
:::

Three kinds of data get confused:

| Kind | Example | Where it lives |
|---|---|---|
| **Reference data** the app needs everywhere | Countries, order statuses, permission names | In a **migration** (it is part of the schema's meaning) |
| **Test fixtures** | "a customer with two cancelled orders" | In the test code (chapter 12) |
| **Demo / dev seed data** | 50 fake customers, 200 orders | A seed script, never run in production |

### Rule 1: seeds are idempotent

A seed may run many times (every `migrate reset`, every preview deploy). Make it safe to
repeat with `ON CONFLICT` on a natural unique key:

```sql
INSERT INTO customers (name, email, city, country, joined_on) VALUES
  ('Demo Shopper', 'demo.shopper@example.test', 'Lisbon', 'Portugal', '2025-01-01'),
  ('Demo Admin',   'demo.admin@example.test',   'Oslo',   'Norway',   '2025-01-01')
ON CONFLICT (email) DO NOTHING;

-- run the very same seed a second time
INSERT INTO customers (name, email, city, country, joined_on) VALUES
  ('Demo Shopper', 'demo.shopper@example.test', 'Lisbon', 'Portugal', '2025-01-01'),
  ('Demo Admin',   'demo.admin@example.test',   'Oslo',   'Norway',   '2025-01-01')
ON CONFLICT (email) DO NOTHING;

SELECT count(*) FILTER (WHERE email LIKE '%@example.test') AS demo_customers,
       count(*) AS all_customers
FROM customers;
```
```text
INSERT 0 2

INSERT 0 0

 demo_customers | all_customers 
----------------+---------------
              2 |            14
(1 row)
```

The second run inserted 0 rows. Use the reserved `.test` or `example.com` domains for fake
emails so no real person ever receives a message from a demo environment.

### Rule 2: seeds refuse to run in production

Belt and braces: the seed script checks an environment variable, **and** the database
itself carries a marker the seed checks. A custom setting stored on the production database
(`ALTER DATABASE app SET app.env = 'production'`) is a good marker because it travels with
the database, not with whoever runs the script. Here the `SET` simulates that marker:

```sql
-- expect: error
SET app.env = 'production';      -- in real life: ALTER DATABASE ... SET app.env = ...

DO $$
BEGIN
  IF current_setting('app.env', true) = 'production' THEN
    RAISE EXCEPTION 'Refusing to load demo seed data into production';
  END IF;
  INSERT INTO customers (name, email, country, joined_on)
  VALUES ('Demo Shopper', 'demo.shopper@example.test', 'Portugal', current_date);
END $$;

SELECT count(*) AS demo_rows FROM customers WHERE email LIKE '%@example.test';
```
```text
SET

ERROR:  Refusing to load demo seed data into production

 demo_rows 
-----------
         0
(1 row)
```

`current_setting(name, true)` returns NULL instead of an error when the setting does not
exist, so the same seed works on a laptop where nobody set `app.env`.

The application side, as a Prisma seed (Prisma runs it after `migrate dev` and
`migrate reset`, and on `prisma db seed`):

```ts
// prisma/seed.ts
import { PrismaClient } from "@prisma/client";

if (process.env.NODE_ENV === "production" || process.env.APP_ENV === "production") {
  throw new Error("Refusing to seed a production environment");
}

const prisma = new PrismaClient();

async function main() {
  for (let i = 1; i <= 50; i++) {
    await prisma.customer.upsert({
      where: { email: `shopper${i}@example.test` },
      update: {},
      create: { name: `Shopper ${i}`, email: `shopper${i}@example.test`,
                country: "Testland", joinedOn: new Date("2025-01-01") },
    });
  }
}

main().finally(() => prisma.$disconnect());
```

### Rule 3: lots of fake data comes from SQL, not loops

For a realistic demo or a performance test you may want thousands of rows. One
`INSERT ... SELECT` with `generate_series` is much faster than a loop in Node:

```sql
INSERT INTO customers (name, email, city, country, joined_on)
SELECT 'Shopper ' || g,
       'shopper' || g || '@example.test',
       (ARRAY['Lisbon', 'Oslo', 'Lima', 'Pune'])[1 + g % 4],
       'Testland',
       DATE '2025-01-01' + (g % 365)
FROM generate_series(1, 5000) AS g;

SELECT city, count(*) FROM customers
WHERE email LIKE '%@example.test'
GROUP BY city ORDER BY city;
```
```text
  city  | count 
--------+-------
 Lima   |  1250
 Lisbon |  1250
 Oslo   |  1250
 Pune   |  1250
(4 rows)
```

### Rule 4: masked copies, not raw copies

When previews or staging need production-shaped data, mask it in a pipeline that runs on a
restored copy, before anybody else can connect. Keep ids (so relationships still work),
replace anything personal:

```sql
UPDATE customers
SET name  = 'Customer ' || id,
    email = 'customer' || id || '@example.test',
    city  = CASE WHEN city IS NULL THEN NULL ELSE 'City ' || (id % 5) END;

UPDATE reviews SET comment = 'Masked review text' WHERE comment IS NOT NULL;

SELECT id, name, email, city FROM customers ORDER BY id LIMIT 4;
```
```text
 id |    name    |         email          |  city  
----+------------+------------------------+--------
  1 | Customer 1 | customer1@example.test | City 1
  2 | Customer 2 | customer2@example.test | City 2
  3 | Customer 3 | customer3@example.test | City 3
  4 | Customer 4 | customer4@example.test | City 4
(4 rows)
```

Real masking pipelines also handle free-text columns (support notes, addresses), JSON
blobs, file storage keys and audit logs. Tools such as PostgreSQL Anonymizer
(`anon` extension), Neon's data anonymization, or a reviewed SQL script like the one above
can do the work. The important part is that the **unmasked** copy never becomes a branch
parent.

## Putting It Together: A Team Workflow

Here is a complete, boring-in-a-good-way workflow that most teams can adopt:

1. A developer changes the schema and generates (or writes) one migration per logical change.
2. They open a PR. CI applies all migrations to a fresh PostgreSQL 18, runs them twice,
   checks drift, lints new files with squawk, checks history rules, runs schema health
   checks and integration tests.
3. A preview environment gets its own database branch, migrated and seeded with demo data.
4. A database reviewer approves: lock impact, expand vs contract, rollback plan.
5. Merge. The deploy pipeline runs `migrate deploy` once, with an advisory lock and
   `lock_timeout`, using the migrator role. Then it rolls out the app.
6. Contract migrations wait for a later release, after every old instance is gone.
7. A nightly job compares staging and production schemas with the migrations (drift).

:::tip Keep migrations small and frequent
Ten small migrations over a week are easier to review, lint, deploy and undo than one giant
migration at the end of a project. Small migrations also make conflicts between branches
rarer, because each branch lives for a shorter time.
:::

## Practice

:::question Q1. Two developers branch from main and each run `prisma migrate dev`. Both PRs pass CI on their own. What can still go wrong after both merge, and which CI check catches it?
**Answer:** The migrations can conflict **logically**: for example one renames a column and
the other adds an index on the old name, or both add a column with the same name. Each PR's
CI ran on a database without the other's change. The check that catches it is applying
**all migrations of the merged result** to a fresh database, which happens when CI runs on
`main` after the merge (or on a merge queue before it). A merge queue that tests the
combination before merging prevents the broken state from reaching `main` at all.
:::

:::question Q2. Why should you regenerate a Drizzle or Prisma migration after rebasing, instead of just renaming the file to a newer timestamp?
**Answer:** These tools compute the migration from the difference between the previous state
and your schema. Drizzle stores a snapshot JSON for every migration and chains them; Prisma
replays history into a shadow database. After teammates' migrations land, the "previous
state" changed. Regenerating computes your migration against the real new baseline and
keeps snapshots consistent. Renaming keeps SQL that may assume an older schema and leaves a
broken snapshot chain.
:::

:::question Q3. What does the history-check query in this chapter return for a migration that is in `schema_migrations` but whose file has a different md5 than the stored checksum?
**Answer:** It returns the state `EDITED after it ran`. The `LEFT JOIN` finds the history row
(so it is not pending), and `m.checksum <> md5(f.body)` is true. The fix is to revert the
edit and write a new migration, because the databases that already ran the old version will
never run the edited one.
:::

:::question Q4. Why is running migrations in a Kubernetes initContainer riskier than a pre-upgrade Job?
**Answer:** Every pod runs its initContainers, so a rollout of 10 replicas starts 10
migrators at once; without a lock they race. Pods also restart for unrelated reasons and
re-run the migrator, and a slow migration delays every pod start, possibly past readiness
timeouts. A single pre-upgrade Job runs once, before the rollout, and a failure stops the
deploy cleanly.
:::

:::question Q5. A session runs `SELECT pg_try_advisory_lock(42)` and then the process crashes without calling `pg_advisory_unlock`. Is the lock stuck?
**Answer:** No. Session-level advisory locks belong to the database connection. When the
connection ends (the process dies, the TCP connection drops and the server notices), the
server releases all its locks. That is why advisory locks are a good fit for migrators. A
pooled connection that stays open is the exception: never take session-level advisory locks
through a transaction-mode pooler such as PgBouncer, because the lock stays on a connection
other clients reuse.
:::

:::question Q6. Should the list of order statuses (`pending`, `paid`, …) be created by a seed script or by a migration?
**Answer:** By a migration. The app cannot work without it in any environment, including
production, so it is part of the schema's meaning (often a lookup table plus foreign key, or
a CHECK constraint). Seeds are optional data for development, tests and demos and must never
be required for production to function.
:::

:::question Q7. What does squawk's `constraint-missing-not-valid` rule warn about, and what is the safe pattern?
**Answer:** Adding a foreign key or CHECK constraint normally scans the whole table to prove
existing rows satisfy it, while holding a lock that blocks writes (for a foreign key, on both
tables). The safe pattern is `ALTER TABLE ... ADD CONSTRAINT ... NOT VALID` (fast, only new
rows are checked) followed by `ALTER TABLE ... VALIDATE CONSTRAINT ...` in a separate step,
which scans with a weaker lock that allows reads and writes (chapter 5).
:::

:::question Q8. Your preview workflow branches from production. A colleague says "it's fine, previews need a password". Give two reasons it is still a problem.
**Answer:** (1) Personal data leaks wider than intended: preview URLs get shared, CI logs and
error trackers capture rows, and more people have access to previews than to production.
This can breach privacy laws and contracts. (2) Previews may run code that sends emails or
webhooks to real customers from seed scripts or background jobs. Use a masked branch or
synthetic data instead.
:::

:::exercise Out-of-order migration report
The platform team wants a nightly report for staging: which repository migrations are
pending, which are pending **and** older than the newest applied one, and which applied
migrations no longer exist in the repository. Using a `schema_migrations(version, name)`
table and a `repo_files(version, name)` list, write one query that returns
`version, name, state`.

**Solution**

```sql
-- db: empty
CREATE TABLE schema_migrations (version text PRIMARY KEY, name text NOT NULL);
INSERT INTO schema_migrations VALUES
  ('001', 'init'), ('002', 'orders'), ('004', 'reviews'), ('005', 'experiment');
CREATE TEMP TABLE repo_files (version text, name text);
INSERT INTO repo_files VALUES
  ('001', 'init'), ('002', 'orders'), ('003', 'loyalty'), ('004', 'reviews'),
  ('006', 'wishlist');

WITH newest AS (SELECT max(version) AS v FROM schema_migrations)
SELECT f.version, f.name,
       CASE WHEN f.version < newest.v THEN 'pending, out of order'
            ELSE 'pending' END AS state
FROM repo_files f CROSS JOIN newest
WHERE NOT EXISTS (SELECT 1 FROM schema_migrations m WHERE m.version = f.version)
UNION ALL
SELECT m.version, m.name, 'applied, missing from repo'
FROM schema_migrations m
WHERE NOT EXISTS (SELECT 1 FROM repo_files f WHERE f.version = m.version)
ORDER BY version;
```
```text
 version |    name    |           state            
---------+------------+----------------------------
 003     | loyalty    | pending, out of order
 005     | experiment | applied, missing from repo
 006     | wishlist   | pending
(3 rows)
```

`003` was merged late (older than the applied `005`), `005` came from an abandoned branch,
and `006` is a normal pending migration. Text versions compare correctly here because they
have the same width; timestamps like `20261201093000` have the same property.
:::

:::exercise A CI gate for unindexed foreign keys
Your team keeps forgetting indexes on new foreign keys. Write a check for
`ci/schema-checks.sql` that **fails** (raises an error) when any single-column foreign key
in the `public` schema has no index starting with that column, and lists the offenders in
the message. Then add the missing index for `orders.customer_id` and show the remaining
offenders.

**Solution**

```sql
-- expect: error
CREATE INDEX orders_customer_id_idx ON orders (customer_id);

DO $$
DECLARE offenders text;
BEGIN
  SELECT string_agg(format('%s.%s', c.conrelid::regclass, a.attname), E'\n  '
                    ORDER BY c.conrelid::regclass::text, a.attname)
  INTO offenders
  FROM pg_constraint c
  JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
  WHERE c.contype = 'f' AND cardinality(c.conkey) = 1
    AND NOT EXISTS (SELECT 1 FROM pg_index i
                    WHERE i.indrelid = c.conrelid AND i.indkey[0] = c.conkey[1]);
  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION E'foreign keys without an index:\n  %', offenders;
  END IF;
END $$;
```
```text
CREATE INDEX

ERROR:  foreign keys without an index:
  categories.parent_id
  employees.manager_id
  order_items.product_id
  products.category_id
  reviews.customer_id
  reviews.product_id
```

`orders.customer_id` no longer appears. Running this with `psql -v ON_ERROR_STOP=1` makes
the CI step fail until every listed column has an index (or is on an agreed allow-list).
:::

:::exercise Design the deploy pipeline for a column removal
The team wants to remove `customers.city` (replaced by a new `addresses` table). The app
runs as 6 Kubernetes pods; migrations run as a Helm pre-upgrade Job. Write the sequence of
releases and say, for each, which migration runs and which app change ships.

**Solution**

```text
Release 1  (expand)
  pre-upgrade Job : CREATE TABLE addresses ...; backfill from customers.city (batched)
  app             : writes BOTH customers.city and addresses; reads customers.city

Release 2  (switch reads)
  pre-upgrade Job : none (or a verification query that fails if counts differ)
  app             : reads addresses; still writes both (Release 1 stays a safe rollback)

Release 3  (stop writing the old column)
  pre-upgrade Job : ALTER TABLE customers ALTER COLUMN city DROP NOT NULL (if it had one)
  app             : no longer reads or writes customers.city; ORM model drops the field

Release 4  (contract, days later)
  pre-upgrade Job : SET lock_timeout = '5s'; ALTER TABLE customers DROP COLUMN city;
  app             : unchanged
```

Each release can be rolled back to the previous one without breaking, because the schema
always supports both the old and the new app version. The destructive `DROP COLUMN` runs
only when no running code mentions the column, with `lock_timeout` so it cannot freeze the
table. Chapter 14 walks through this project in full.
:::

:::exercise Make a seed script safe and repeatable
A demo seed inserts five products every time it runs, so preview databases slowly fill with
duplicates, and once someone ran it against production. Rewrite it so that it (a) refuses
to run when the database is marked as production, (b) can run any number of times without
creating duplicates. Products have no unique key on `name`; add one that only covers demo
rows.

**Solution**

```sql
CREATE UNIQUE INDEX products_demo_name_key ON products (name)
  WHERE name LIKE 'Demo %';

DO $$
BEGIN
  IF current_setting('app.env', true) = 'production' THEN
    RAISE EXCEPTION 'Refusing to seed production';
  END IF;
END $$;

INSERT INTO products (name, price, stock, added_on)
SELECT 'Demo Product ' || g, 10 * g, 100, DATE '2025-01-01'
FROM generate_series(1, 5) AS g
ON CONFLICT (name) WHERE name LIKE 'Demo %' DO NOTHING;

-- second run: no new rows
INSERT INTO products (name, price, stock, added_on)
SELECT 'Demo Product ' || g, 10 * g, 100, DATE '2025-01-01'
FROM generate_series(1, 5) AS g
ON CONFLICT (name) WHERE name LIKE 'Demo %' DO NOTHING;

SELECT count(*) AS demo_products FROM products WHERE name LIKE 'Demo %';
```
```text
INSERT 0 5

INSERT 0 0

 demo_products 
---------------
             5
(1 row)
```

The partial unique index gives `ON CONFLICT` something to detect without forcing real
product names to be unique. The `ON CONFLICT (name) WHERE ...` clause must repeat the
index's predicate so PostgreSQL can pick that index. In a real repo the index would be
created by the seed's own setup step on non-production databases only.
:::

:::remember
- A migration history is a shared diary: number clashes and order surprises are bookkeeping,
  but **logical conflicts** between branches are only caught by applying all migrations of
  the merged code to a fresh database.
- After rebasing, **regenerate** your migration so it sits on top of main; never edit a
  migration that has run on a shared database.
- CI for migrations: apply from zero (twice), check drift, lint with squawk, enforce history
  rules, run schema health checks in SQL, run integration tests, require a reviewer.
- Expand migrations run **before** the app rollout; contract migrations run in a **later**
  release after old instances are gone.
- Run migrations once per deploy from a pipeline step or a pre-upgrade Job, with an
  **advisory lock**, a `lock_timeout` and the migrator role. Never from serverless cold starts.
- Give each pull request its own database (schema, template database, or a Neon branch),
  built from a **masked** or synthetic source, never raw production.
- Reference data belongs in migrations; demo data belongs in idempotent seeds that refuse to
  run in production.
:::
