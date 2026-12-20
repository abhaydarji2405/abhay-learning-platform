# Testing with Databases

:::goals
- Decide which tests need a real database and why mocking the database hides real bugs
- Run a real PostgreSQL in tests with Docker, Testcontainers or PGlite, wired into Vitest
- Isolate tests from each other with transaction rollback, truncation, template databases or per-worker databases
- Build test data with factories and fixtures that stay readable and deterministic
- Test constraints, triggers and business rules, including expected failures inside a test transaction
- Test migrations against realistic data, and catch performance regressions with plan checks
- Make database tests fast enough to run on every save and in CI
:::

Your app's most important logic often lives where code meets the database: a query that must
return the right customers, a unique constraint that stops double bookings, a trigger that
writes an audit row, a migration that must not lose data. Unit tests with a fake database
cannot check any of that. This chapter shows how to test against **real PostgreSQL**, keep the
tests isolated and fast, and test the database-side rules themselves.

The tools: Vitest (the test runner most TypeScript projects use today), Testcontainers for
disposable PostgreSQL containers, PGlite for in-process PostgreSQL, and plain SQL for testing
inside the database.

## What to Test with a Real Database

:::eli10 Practising swimming on the carpet
You can practise the arm movements of swimming lying on your bedroom carpet. It is useful: you
learn the motions. But you only find out whether you can swim when you get into a real pool,
with real water that pushes back. Mocking the database is swimming on the carpet. Integration
tests jump into the pool.
:::

The classic **test pyramid** has many fast unit tests at the bottom, fewer integration tests in
the middle, and a few end-to-end tests on top. For code that talks to a database, it helps to
be precise about what each level means:

| Level | What runs | Database | Good for |
|---|---|---|---|
| Unit | One function, no I/O | None (pure logic) | Price calculations, validation, formatting |
| Integration | Repository/service code + SQL | **Real PostgreSQL** | Queries, constraints, transactions, migrations |
| End-to-end | The whole app over HTTP or a browser | Real PostgreSQL | Critical user flows |

A mock of `pool.query` that returns `[{ id: 1 }]` tests that your code calls a function, not
that the SQL is right. It will happily pass when:

- the SQL has a typo or references a column a migration renamed
- the `WHERE` clause returns too many rows (a missing tenant filter!)
- a unique constraint would reject the insert
- a transaction commits half its work on error
- a JSON or date value comes back as a different type than the mock pretended (chapter 9)

So the rule most experienced teams follow: **keep business logic in pure functions and unit
test it; test everything that touches SQL against a real PostgreSQL of the same major version
as production.**

```mermaid
flowchart TD
  U["Unit tests: pure functions, no database"] --> I["Integration tests on real PostgreSQL"]
  I --> E["End-to-end tests: HTTP or browser, real stack"]
  I --> M["Migration tests: apply all, then data checks"]
  I --> S["SQL tests: constraints, triggers, policies"]
```

## Getting a Real PostgreSQL in Tests

There are four common ways, from most production-like to most convenient.

### Option 1: Docker Compose, started once

A `compose.yaml` that developers start once and leave running:

```yaml
# compose.yaml
services:
  db-test:
    image: postgres:18-alpine
    environment:
      POSTGRES_USER: test
      POSTGRES_PASSWORD: test
      POSTGRES_DB: app_test
    ports: ["54329:5432"]
    # Durability settings OFF: safe for throwaway test data, much faster
    command: ["postgres", "-c", "fsync=off", "-c", "synchronous_commit=off",
              "-c", "full_page_writes=off"]
    tmpfs:
      - /var/lib/postgresql          # keep the data directory in RAM
```

Simple and fast, but tests depend on something being started first, and the port and version
are set by convention rather than by the test code.

:::note The data directory moved in the postgres:18 image
From the PostgreSQL 18 Docker images onward, the data directory is
`/var/lib/postgresql/18/docker` and the declared volume is `/var/lib/postgresql`. Mount tmpfs
or volumes at `/var/lib/postgresql`, not at the old `/var/lib/postgresql/data` path.
:::

### Option 2: Testcontainers

**Testcontainers** starts a fresh container from your test code, waits until PostgreSQL is
ready, gives you its random port, and removes it at the end. The only requirement is a Docker
(or compatible) runtime. With Vitest, start it once in a **global setup** file, run the
migrations there, and hand the connection URL to tests with `provide`/`inject`:

```ts
// test/global-setup.ts
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import type { TestProject } from "vitest/node";
import { migrate } from "../src/db/migrate.js";    // your runner (chapter 2) or tool

export default async function setup(project: TestProject) {
  const container = await new PostgreSqlContainer("postgres:18-alpine")
    .withDatabase("app_test")
    .withCommand(["postgres", "-c", "fsync=off", "-c", "synchronous_commit=off",
                  "-c", "full_page_writes=off"])
    .withTmpFs({ "/var/lib/postgresql": "rw" })
    .start();

  const url = container.getConnectionUri();
  await migrate(url);                 // run all migrations ONCE for the whole test run
  project.provide("databaseUrl", url);

  return async () => {
    await container.stop();
  };
}

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}
```

```ts
// vitest.config.ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: ["./test/global-setup.ts"],
    setupFiles: ["./test/setup-db.ts"],
    testTimeout: 20_000,
  },
});
```

Testcontainers is the most self-contained option: the test suite declares its own database,
version and settings, and works the same on a laptop and in CI.

### Option 3: CI service containers

In GitHub Actions you can also declare PostgreSQL as a **service** (chapter 8 showed one) and
point `DATABASE_URL` at it. Service containers cannot override the container command, so you
cannot turn off `fsync` there; Testcontainers (which works inside GitHub's Ubuntu runners) or a
`docker run` step with the flags above gives you the faster setup.

### Option 4: PGlite, PostgreSQL in-process

**PGlite** is PostgreSQL compiled to WebAssembly. It runs inside your Node process (or a
browser: the runnable examples in this book use it), starts in well under a second, and needs
no Docker:

```ts
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "../src/db/schema.js";

export async function createTestDb() {
  const client = new PGlite();                  // in-memory, a fresh database each time
  const db = drizzle({ client, schema });
  await migrate(db, { migrationsFolder: "./drizzle" });
  return { db, client };
}
```

The trade-offs: PGlite is a single connection (no concurrency tests, no pooling behaviour), it
supports a fixed set of extensions, and it is not byte-for-byte the server you run in
production. Many teams use it for fast inner-loop tests and run the full suite against a real
server in CI.

| Option | Startup | Production-like | Needs Docker | Parallel-friendly |
|---|---|---|---|---|
| Compose service | Once, manual | Yes | Yes | With per-worker databases |
| Testcontainers | 2–5 s per run | Yes | Yes | Yes |
| CI service | Per job | Yes | Runner provides it | With per-worker databases |
| PGlite | Under 1 s | Close, not identical | No | One instance per test file |

## Isolating Tests from Each Other

:::eli10 Cleaning the whiteboard
Every class uses the same whiteboard. If the maths teacher leaves equations on it, the art
teacher's lesson gets confusing. Either every teacher wipes the board when they leave, or each
class gets its own whiteboard. Tests sharing a database have the same problem: one test's rows
must not change another test's result.
:::

A test that passes alone but fails when run after another test is the worst kind of test: it
costs hours to debug and teaches people to ignore red builds. There are four standard
isolation strategies.

### Strategy 1: a transaction per test, rolled back

Open a transaction before each test, run the test inside it, and **roll back** afterwards.
Everything the test wrote disappears, and it is very fast because nothing is ever committed:

```sql
BEGIN;                                                     -- beforeEach
INSERT INTO customers (name, email, country, joined_on)    -- the test's setup
VALUES ('Test Shopper', 'test.shopper@example.test', 'Testland', '2025-01-01');
SELECT count(*) AS during_test FROM customers;             -- the test's assertion
ROLLBACK;                                                  -- afterEach

SELECT count(*) AS after_test FROM customers;
```
```text
BEGIN

INSERT 0 1

 during_test 
-------------
          13
(1 row)

ROLLBACK

 after_test 
------------
         12
(1 row)
```

In Vitest with node-postgres, the code under test must use the **same client** that holds the
transaction. That is easiest when repository functions take the database handle as a
parameter instead of importing a global pool:

```ts
// src/repositories/customers.ts
import type { Pool, PoolClient } from "pg";

export type Db = Pick<Pool | PoolClient, "query">;

export async function findCustomerByEmail(db: Db, email: string) {
  const { rows } = await db.query(
    "SELECT id, name, email FROM customers WHERE email = $1", [email]);
  return rows[0] ?? null;
}
```

```ts
// test/setup-db.ts  (runs in every test worker)
import pg from "pg";
import { afterAll, afterEach, beforeEach, inject } from "vitest";

export const pool = new pg.Pool({ connectionString: inject("databaseUrl"), max: 2 });
export let tx: pg.PoolClient;

beforeEach(async () => {
  tx = await pool.connect();
  await tx.query("BEGIN");
});

afterEach(async () => {
  await tx.query("ROLLBACK");
  tx.release();
});

afterAll(async () => {
  await pool.end();
});
```

```ts
// test/customers.test.ts
import { describe, expect, it } from "vitest";
import { tx } from "./setup-db.js";
import { findCustomerByEmail } from "../src/repositories/customers.js";

describe("findCustomerByEmail", () => {
  it("finds an existing customer", async () => {
    await tx.query(
      `INSERT INTO customers (name, email, country, joined_on)
       VALUES ('Ana', 'ana@example.test', 'Testland', '2025-01-01')`);
    const c = await findCustomerByEmail(tx, "ana@example.test");
    expect(c?.name).toBe("Ana");
  });

  it("returns null when nobody matches", async () => {
    expect(await findCustomerByEmail(tx, "nobody@example.test")).toBeNull();
  });
});
```

With Drizzle, Kysely or Knex, pass the transaction object (`tx`/`trx`) the same way. Prisma
does not expose a long-lived "transaction per test" handle easily, so Prisma projects usually
use strategy 2 or 4.

### Code under test that opens its own transaction: savepoints

What if `addReview()` itself runs `BEGIN ... COMMIT`? Inside the test's transaction, a second
`BEGIN` only produces a warning, and the inner `COMMIT` would commit the **test's**
transaction. The fix is to make your transaction helper use a **savepoint** when it is already
inside a transaction. Savepoints behave like nested transactions:

```sql
-- expect: error
BEGIN;                                      -- the test's outer transaction
INSERT INTO customers (name, email, country, joined_on)
VALUES ('Outer', 'outer@example.test', 'Testland', '2025-01-01');

SAVEPOINT place_review;                     -- what the app's "BEGIN" becomes
INSERT INTO reviews (product_id, customer_id, rating, created_at)
VALUES (1, 1, 6, '2025-06-01');             -- fails: rating must be 1..5
ROLLBACK TO SAVEPOINT place_review;         -- what the app's "ROLLBACK" becomes

SELECT count(*) AS customers_in_test FROM customers;   -- the outer work is intact
ROLLBACK;
```
```text
BEGIN

INSERT 0 1

SAVEPOINT

ERROR:  new row for relation "reviews" violates check constraint "reviews_rating_check"
DETAIL:  Failing row contains (19, 1, 1, 6, null, 2025-06-01 00:00:00+00).

ROLLBACK

 customers_in_test 
-------------------
                13
(1 row)

ROLLBACK
```

Drizzle, Kysely, Knex, TypeORM and Sequelize all turn a nested transaction call into a
savepoint automatically. With raw `pg`, give your `withTransaction` helper an optional client
and issue `SAVEPOINT` / `RELEASE SAVEPOINT` / `ROLLBACK TO SAVEPOINT` when one is passed in.

The same trick lets a test **expect** a database error and keep going. Without a savepoint, the
error aborts the whole test transaction (chapter 9), and every later statement in the test
fails:

```ts
// test/helpers.ts
import type { PoolClient } from "pg";

export async function expectDbError(
  tx: PoolClient, fn: () => Promise<unknown>, code: string,
) {
  await tx.query("SAVEPOINT expect_error");
  try {
    await fn();
  } catch (err) {
    await tx.query("ROLLBACK TO SAVEPOINT expect_error");
    if ((err as { code?: string }).code !== code) throw err;
    return err;
  }
  throw new Error(`Expected database error ${code}, but the statement succeeded`);
}
```

### What transaction rollback cannot test

Rollback isolation is fast, but some behaviour only happens at **commit** or **across
connections**:

- `DEFERRABLE INITIALLY DEFERRED` constraints are checked at commit, which never happens.
- Code that uses **two connections** (a worker that claims jobs, a `LISTEN` subscriber, two
  concurrent requests) cannot see the uncommitted test data.
- `now()` returns the **same** timestamp for the whole transaction, so "created before /
  after" tests can be misleading (use `clock_timestamp()` in the code, or pass times in).
- **Sequences and identity columns are not rolled back.** Ids keep increasing:

```sql
BEGIN;
INSERT INTO customers (name, email, country, joined_on)
VALUES ('First Try', 'first@example.test', 'Testland', '2025-01-01') RETURNING id;
ROLLBACK;

INSERT INTO customers (name, email, country, joined_on)
VALUES ('Second Try', 'second@example.test', 'Testland', '2025-01-01') RETURNING id;
```
```text
BEGIN

 id 
----
 13
(1 row)

ROLLBACK

 id 
----
 14
(1 row)
```

The rolled-back insert still used up id 13. Tests must never assert specific ids
(`expect(order.id).toBe(1)`); use the id the insert returned.

### Strategy 2: truncate between tests

Let tests commit for real, and empty every table before each test. `TRUNCATE` is much faster
than `DELETE` for whole tables, `RESTART IDENTITY` resets ids, and `CASCADE` follows foreign
keys. Generate the table list from the catalog so new tables are never forgotten:

```sql
DO $$
DECLARE tables text;
BEGIN
  SELECT string_agg(format('%I.%I', schemaname, tablename), ', ')
  INTO tables
  FROM pg_tables
  WHERE schemaname = 'public'
    AND tablename NOT IN ('schema_migrations');   -- keep the migration history!
  EXECUTE 'TRUNCATE ' || tables || ' RESTART IDENTITY CASCADE';
END $$;

SELECT (SELECT count(*) FROM customers) AS customers,
       (SELECT count(*) FROM orders)    AS orders;

INSERT INTO customers (name, email, country, joined_on)
VALUES ('Fresh Start', 'fresh@example.test', 'Testland', '2025-01-01') RETURNING id;
```
```text
DO

 customers | orders 
-----------+--------
         0 |      0
(1 row)

 id 
----
  1
(1 row)
```

Truncation tests real commits, works with any ORM and with code that uses several
connections. It is slower than rollback (each `TRUNCATE` takes an exclusive lock and touches
files), and tests in the same database cannot run in parallel, because one test's truncate
wipes another's data. That is solved by giving each worker its own database.

### Strategy 3: template databases and per-worker databases

PostgreSQL can create a database as a **copy of another** very quickly:
`CREATE DATABASE x TEMPLATE y` copies files instead of replaying SQL. The fastest scalable
setup:

1. In global setup, create `app_template` and run all migrations (and reference data) into it.
2. Each Vitest worker (identified by `VITEST_POOL_ID`) creates `app_test_<id>` from the
   template, and uses it for its test files.
3. Inside a worker, isolate tests with transaction rollback or truncation.

```pgsql
-- global setup, once per run
CREATE DATABASE app_template;
-- ... run migrations against app_template ...

-- per worker (the template must have no open connections while it is copied)
DROP DATABASE IF EXISTS app_test_3;
CREATE DATABASE app_test_3 TEMPLATE app_template;
```

```ts
// test/setup-db.ts (per-worker variant)
import pg from "pg";
import { inject } from "vitest";

const adminUrl = inject("databaseUrl");                  // points at the server
const dbName = `app_test_${process.env.VITEST_POOL_ID ?? "0"}`;

const admin = new pg.Client({ connectionString: adminUrl });
await admin.connect();
await admin.query(`DROP DATABASE IF EXISTS ${dbName}`);  // dbName is ours, not user input
await admin.query(`CREATE DATABASE ${dbName} TEMPLATE app_template`);
await admin.end();

const url = new URL(adminUrl);
url.pathname = `/${dbName}`;
export const pool = new pg.Pool({ connectionString: url.toString(), max: 4 });
```

Copying even a large template takes milliseconds to a second, much faster than running
hundreds of migrations per worker.

### Strategy 4: unique data instead of cleanup

Some teams skip cleanup entirely and make every test create its **own uniquely named** data
(``email: `ana-${randomUUID()}@example.test` ``) and only query for what it created. It works
well for end-to-end tests against a shared staging database, but assertions like "the list has
3 items" break as soon as other tests' data is visible. Use it where the other strategies are
impossible.

| Strategy | Speed | Tests commits | Multi-connection code | Parallel |
|---|---|---|---|---|
| Transaction rollback | Fastest | No | No | Yes, with per-worker DBs |
| Truncate | Medium | Yes | Yes | Per-worker DBs needed |
| Template / per-worker DB | Setup cost once | Yes | Yes | Yes |
| Unique data | Fast | Yes | Yes | Yes, but weaker assertions |

## Test Data: Factories and Fixtures

:::eli10 A cookie cutter with toppings
Instead of shaping every cookie by hand, you use a cookie cutter: every cookie comes out the
right shape, and you only add the toppings that make this one special. A **factory** is a
cookie cutter for test rows: it fills in every required column with a sensible value, and the
test only says what matters for it.
:::

Tests that insert full rows by hand become unreadable and break whenever a new `NOT NULL`
column is added. A **factory** creates a valid row with defaults and accepts overrides:

```ts
// test/factories.ts
import { randomUUID } from "node:crypto";
import type { Db } from "../src/repositories/customers.js";

type CustomerInput = { name: string; email: string; city: string | null;
                       country: string; joinedOn: string };

export async function createCustomer(db: Db, overrides: Partial<CustomerInput> = {}) {
  const c: CustomerInput = {
    name: "Test Customer",
    email: `customer-${randomUUID()}@example.test`,   // unique every time
    city: "Testville",
    country: "Testland",
    joinedOn: "2025-01-01",                             // fixed, not "today"
    ...overrides,
  };
  const { rows } = await db.query(
    `INSERT INTO customers (name, email, city, country, joined_on)
     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [c.name, c.email, c.city, c.country, c.joinedOn]);
  return rows[0];
}

export async function createOrder(db: Db, overrides: { customerId?: number; status?: string;
                                                       orderedAt?: string } = {}) {
  const customerId = overrides.customerId ?? (await createCustomer(db)).id;
  const { rows } = await db.query(
    `INSERT INTO orders (customer_id, status, ordered_at)
     VALUES ($1, $2, $3) RETURNING *`,
    [customerId, overrides.status ?? "pending",
     overrides.orderedAt ?? "2025-06-01T10:00:00Z"]);
  return rows[0];
}
```

```ts
it("lists only cancelled orders", async () => {
  const c = await createCustomer(tx);
  await createOrder(tx, { customerId: c.id, status: "cancelled" });
  await createOrder(tx, { customerId: c.id, status: "paid" });

  const rows = await listOrders(tx, { customerId: c.id, status: "cancelled" });
  expect(rows).toHaveLength(1);
});
```

The test states only what matters (one cancelled, one paid order for the same customer).
Libraries such as `@faker-js/faker` generate realistic names and addresses; call
`faker.seed(123)` so values are the same on every run, because random data that changes per run
makes failures hard to reproduce.

**Fixtures** are a fixed, named dataset loaded once (a SQL file or a JSON file), like the shop
database in this book. They are good for read-only tests of reports and complex queries,
where building the data with factories would be long. Keep them small, version them next to the
migrations, and load them into the template database so they cost nothing per test.

## Testing Constraints, Triggers and Rules

Constraints and triggers are code too. They deserve tests, because a migration can drop or
weaken them silently, and they are your last line of defence (Volume 1, chapter 8).

### Testing in TypeScript

```ts
import { expectDbError } from "./helpers.js";

it("rejects ratings outside 1..5", async () => {
  const err = await expectDbError(tx, () =>
    tx.query(`INSERT INTO reviews (product_id, customer_id, rating, created_at)
              VALUES (1, 1, 6, now())`), "23514");
  expect(err).toMatchObject({ constraint: "reviews_rating_check" });
});

it("refuses a second account with the same email", async () => {
  const c = await createCustomer(tx);
  await expectDbError(tx, () => createCustomer(tx, { email: c.email }), "23505");
});
```

### Testing in SQL

You can also write tests as plain SQL scripts that run in CI with `psql -v ON_ERROR_STOP=1`.
A tiny helper procedure that runs a statement and checks it fails with the expected SQLSTATE
turns them into readable checks:

```sql
CREATE PROCEDURE assert_fails(stmt text, expected_state text, label text)
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE stmt;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE = expected_state THEN
      RAISE NOTICE 'ok: %', label;
      RETURN;
    END IF;
    RAISE EXCEPTION 'FAIL: % (got % %)', label, SQLSTATE, SQLERRM;
  END;
  RAISE EXCEPTION 'FAIL: % (statement succeeded)', label;
END $$;

CALL assert_fails($$INSERT INTO reviews (product_id, customer_id, rating, created_at)
                    VALUES (1, 1, 6, now())$$, '23514', 'rating must be 1..5');
CALL assert_fails($$INSERT INTO customers (name, email, country, joined_on)
                    VALUES ('Dup', 'asha@example.com', 'India', '2025-01-01')$$,
                  '23505', 'email is unique');
CALL assert_fails($$INSERT INTO order_items (order_id, product_id, quantity, unit_price)
                    VALUES (1, 999, 1, 10)$$, '23503', 'product must exist');
CALL assert_fails($$UPDATE products SET stock = -1 WHERE id = 1$$,
                  '23514', 'stock cannot go negative');
```
```text
CREATE PROCEDURE

NOTICE:  ok: rating must be 1..5
CALL

NOTICE:  ok: email is unique
CALL

NOTICE:  ok: product must exist
CALL

NOTICE:  ok: stock cannot go negative
CALL
```

The inner `BEGIN ... EXCEPTION` block works like a savepoint, so the failed statement is rolled
back and the script continues. (The `$$ ... $$` dollar quotes hold the statement text without
escaping quotes.) The **pgTAP** extension offers a full test framework in the same spirit, with
functions such as `has_table`, `col_not_null`, `throws_ok` and `results_eq`, run with
`pg_prove`:

```pgsql
BEGIN;
SELECT plan(3);
SELECT has_table('orders');
SELECT col_not_null('orders', 'status');
SELECT throws_ok($$UPDATE products SET stock = -1 WHERE id = 1$$, '23514');
SELECT * FROM finish();
ROLLBACK;
```

### Testing a trigger

Business rules in triggers need both a "happy path" and a "rule fires" test. Here is a rule:
customers may only review products they have bought (in an order that was not cancelled).
The trigger and its tests in one script:

```sql
CREATE FUNCTION reviews_require_purchase() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM orders o JOIN order_items oi ON oi.order_id = o.id
    WHERE o.customer_id = NEW.customer_id AND oi.product_id = NEW.product_id
      AND o.status <> 'cancelled') THEN
    RAISE EXCEPTION 'customer % has not bought product %', NEW.customer_id, NEW.product_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER reviews_purchase_check BEFORE INSERT ON reviews
FOR EACH ROW EXECUTE FUNCTION reviews_require_purchase();

-- happy path: customer 1 bought product 1 in order 1
INSERT INTO reviews (product_id, customer_id, rating, created_at)
VALUES (1, 1, 5, '2025-12-01') RETURNING product_id, customer_id, rating;

-- rule fires: customer 9 has no orders at all
DO $$
BEGIN
  INSERT INTO reviews (product_id, customer_id, rating, created_at)
  VALUES (1, 9, 5, '2025-12-01');
  RAISE EXCEPTION 'FAIL: review without purchase was accepted';
EXCEPTION WHEN check_violation THEN
  RAISE NOTICE 'ok: %', SQLERRM;
END $$;
```
```text
CREATE FUNCTION

CREATE TRIGGER

 product_id | customer_id | rating 
------------+-------------+--------
          1 |           1 |      5
(1 row)

NOTICE:  ok: customer 9 has not bought product 1
DO
```

`USING ERRCODE = 'check_violation'` gives the trigger's error a proper SQLSTATE (`23514`), so
the app can map it to a 422 response like any other constraint failure (chapter 9).

## Testing Migrations

Chapter 8 made CI apply every migration to an empty database. That catches broken SQL, but an
empty database hides the most common migration failure: **real data that breaks the
assumption**. Watch a perfectly reasonable migration succeed on an empty table and fail on
production-like data:

```sql
-- expect: error
-- Migration 20261215_city_required.sql, written and tested against an EMPTY database
ALTER TABLE customers ALTER COLUMN city SET NOT NULL;

SELECT id, name, city FROM customers WHERE city IS NULL;
```
```text
ERROR:  column "city" of relation "customers" contains null values

 id |    name     | city 
----+-------------+------
  6 | Fatima Khan |
  9 | Ivan Petrov |
(2 rows)
```

Two real customers have no city. The fix is a data step first (chapter 6) and a test that
proves the migration works on data with these edge cases. A **data migration test** follows
four steps:

1. Migrate a fresh database **up to the migration before** the one under test.
2. Insert data in the **old** shape, including the awkward cases (NULLs, duplicates, very long
   strings, deleted parents).
3. Apply the migration under test.
4. Assert the new shape and the transformed data.

```sql
-- 1. the state before the migration is the shop schema
-- 2. old-shape edge cases are already there: customers 6 and 9 have NULL city
-- 3. the migration under test, done properly:
UPDATE customers SET city = 'Unknown' WHERE city IS NULL;
ALTER TABLE customers ALTER COLUMN city SET NOT NULL;
-- 4. assertions
DO $$
BEGIN
  ASSERT (SELECT count(*) FROM customers WHERE city IS NULL) = 0, 'no NULL cities';
  ASSERT (SELECT count(*) FROM customers WHERE city = 'Unknown') = 2, 'two backfilled';
  ASSERT (SELECT attnotnull FROM pg_attribute
          WHERE attrelid = 'customers'::regclass AND attname = 'city'), 'NOT NULL set';
  RAISE NOTICE 'migration test passed';
END $$;
```
```text
NOTICE:  migration test passed
DO
```

`ASSERT condition, message` raises an error when the condition is false (assertions are on by
default; `plpgsql.check_asserts` turns them off). In TypeScript the same test drives your
migration tool with a target version:

```ts
it("20261215_city_required backfills NULL cities", async () => {
  const db = await freshDatabase();                       // from the template, empty
  await migrateTo(db, "20261214_previous");               // step 1
  await db.query(
    `INSERT INTO customers (name, email, city, country, joined_on)
     VALUES ('No City', 'nocity@example.test', NULL, 'Testland', '2025-01-01')`);
  await migrateTo(db, "20261215_city_required");          // step 3
  const { rows } = await db.query("SELECT city FROM customers WHERE email = $1",
    ["nocity@example.test"]);
  expect(rows[0].city).toBe("Unknown");                   // step 4
});
```

Other migration tests worth having:

- **Schema snapshot**: after all migrations, `pg_dump --schema-only` should match a committed
  `schema.sql` (reviewers then see the full effect of a migration in the diff).
- **Up, down, up** (if your tool has down migrations): proves the down migration really
  restores a state the up migration can apply to again (chapter 7 explains why downs are often
  untrustworthy otherwise).
- **Old app against new schema**: in expand/contract, run the previous release's integration
  tests against the newly migrated schema to prove the expand step is backward compatible
  (chapter 5).

## Catching Performance Regressions

A query that is fast on 20 test rows may be slow on 20 million. You cannot test production
speed in CI, but you **can** check that a critical query uses an index on a realistic amount
of data. Assert loosely (not the exact plan, which the planner may change) by checking that the
plan contains no sequential scan on the big table:

```sql
CREATE TABLE events (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id int NOT NULL,
  kind        text NOT NULL,
  created_at  timestamptz NOT NULL
);
INSERT INTO events (customer_id, kind, created_at)
SELECT g % 5000, 'view', TIMESTAMPTZ '2025-01-01' + g * interval '1 minute'
FROM generate_series(1, 100000) AS g;
CREATE INDEX events_customer_created_idx ON events (customer_id, created_at);
ANALYZE events;

DO $$
DECLARE plan text;
BEGIN
  EXECUTE 'EXPLAIN (FORMAT JSON) SELECT * FROM events
           WHERE customer_id = 42 ORDER BY created_at DESC LIMIT 20' INTO plan;
  IF plan LIKE '%"Seq Scan"%' THEN
    RAISE EXCEPTION 'recent-events query does a sequential scan: %', plan;
  END IF;
  RAISE NOTICE 'ok: recent-events query uses an index';
END $$;

EXPLAIN (COSTS OFF)
SELECT * FROM events WHERE customer_id = 42 ORDER BY created_at DESC LIMIT 20;
```
```text
NOTICE:  ok: recent-events query uses an index
DO

                             QUERY PLAN                             
--------------------------------------------------------------------
 Limit
   ->  Sort
         Sort Key: created_at DESC
         ->  Bitmap Heap Scan on events
               Recheck Cond: (customer_id = 42)
               ->  Bitmap Index Scan on events_customer_created_idx
                     Index Cond: (customer_id = 42)
(7 rows)
```

Notice the planner chose a bitmap scan plus sort rather than a plain index scan: with 20
matching rows that is perfectly fine, and a test that demanded "Index Scan" exactly would have
failed for no good reason. Keep such tests few, for the queries that matter, and remember that
the real verification is monitoring production with `pg_stat_statements` (Volume 3,
chapter 13).

## Making Database Tests Fast

A slow suite is a suite nobody runs. Typical numbers: a well-set-up suite runs hundreds of
database tests in a few seconds. Checklist:

- **Start PostgreSQL once per run**, not per test file (global setup).
- **Migrate once** into a template; copy the template per worker.
- **Turn off durability** in test servers: `fsync=off`, `synchronous_commit=off`,
  `full_page_writes=off`, data directory on tmpfs. Never do this on a server whose data you
  care about.
- **Prefer transaction rollback** inside a worker; truncate only where needed.
- **Run workers in parallel**, each with its own database (`VITEST_POOL_ID`).
- **Keep fixtures small** and factories lean; create only the rows each test needs.
- **Reuse containers locally**: Testcontainers' reuse mode (`.withReuse()` plus
  `TESTCONTAINERS_REUSE_ENABLE=true`) keeps the container between runs on your laptop.
- **Use PGlite** for the fastest inner loop where its limits do not matter.

A CI job that ties it together:

```yaml
# .github/workflows/test.yml
name: test
on: [push, pull_request]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: npm }
      - run: npm ci
      - name: Unit and integration tests (Testcontainers starts postgres:18-alpine)
        run: npx vitest run --reporter=default
      - name: SQL tests (constraints, triggers, migration checks)
        run: npm run test:sql      # psql -v ON_ERROR_STOP=1 -f test/sql/*.sql
```

## Practice

:::question Q1. A repository test mocks `pool.query` to return `[{ id: 1, name: "Ana" }]`. Name three real bugs this test cannot catch.
**Answer:** (1) SQL errors: a typo, a renamed column, a missing join. (2) Wrong results: a
`WHERE` clause that returns too many rows, such as a missing tenant or customer filter.
(3) Database rules: a unique, foreign key or check constraint that rejects the data. Also type
surprises (bigint as string, date shifts), and transaction behaviour on errors.
:::

:::question Q2. Why do tests that use transaction rollback need the code under test to receive the database handle as a parameter?
**Answer:** The rollback only undoes work done on the **same connection** inside that
transaction. If the code imports a global pool, its queries run on other connections: they
autocommit (leaking data into later tests) and cannot see the test's uncommitted setup rows.
Passing the client (or ORM transaction object) in makes everything run inside the test's
transaction.
:::

:::question Q3. What ids do the two inserts return?
```sql
BEGIN;
INSERT INTO customers (name, email, country, joined_on)
VALUES ('A', 'a@example.test', 'X', '2025-01-01') RETURNING id;
ROLLBACK;
INSERT INTO customers (name, email, country, joined_on)
VALUES ('B', 'b@example.test', 'X', '2025-01-01') RETURNING id;
```
**Answer:** `13` and then `14`. Identity columns use sequences, and sequence increments are
never rolled back (that would force every transaction to wait for others to finish before
taking a number). The shop has 12 customers, so the first insert takes 13; it is rolled back,
but 13 is used up and the second insert gets 14. Never assert specific ids in tests.
:::

:::question Q4. When is truncating between tests better than rolling back a transaction?
**Answer:** When the behaviour under test needs real commits or several connections:
deferred constraints checked at commit, background workers or job claimers on other
connections, `LISTEN/NOTIFY`, code that manages its own transactions in ways savepoints cannot
emulate, or ORMs (such as Prisma) that do not let you inject a long-lived transaction.
:::

:::question Q5. Why should a migration test insert "old-shape" data before applying the migration?
**Answer:** Most migration failures come from existing data, not from the SQL syntax: NULLs in
a column that becomes `NOT NULL`, duplicates that block a new unique index, values that do not
cast to a new type, orphans that violate a new foreign key. An empty database applies these
migrations successfully and hides the problem until production. Inserting realistic and edge
case rows, then asserting the result, proves the migration and its backfill work.
:::

:::question Q6. What does `fsync=off` do, and why is it acceptable in tests but never in production?
**Answer:** It tells PostgreSQL not to force writes to physical disk, so commits return without
waiting for the storage device. It makes writes much faster, but after a crash or power loss the
database can be corrupted and lose committed data. Test databases are thrown away anyway, so
the risk does not matter there; production data must survive crashes.
:::

:::question Q7. A test expects an insert to fail with a unique violation, and the next line of the test (a SELECT) fails with "current transaction is aborted". Why, and how do you fix it?
**Answer:** The test runs inside a transaction (rollback isolation). The expected error put the
whole transaction into the aborted state, so every later statement is refused. Wrap the
expected failure in a savepoint: `SAVEPOINT x`, run the statement, and on error
`ROLLBACK TO SAVEPOINT x`. The `expectDbError` helper in this chapter does exactly that.
:::

:::question Q8. Why is asserting "the plan contains Index Scan" a fragile performance test, and what is a sturdier check?
**Answer:** The planner chooses between index scans, bitmap scans, index-only scans and others
based on statistics and data volume, so a perfectly good plan may not contain the words
"Index Scan" (this chapter's example used a bitmap scan). A sturdier check asserts the absence
of the bad pattern (no `Seq Scan` on the large table) on realistic data volumes, and leaves
exact plans to monitoring.
:::

:::exercise Write SQL tests for the order rules
The orders team wants a SQL test script for CI that proves: (a) an order status outside the
allowed list is rejected, (b) an order item needs an existing order, (c) quantity must be
positive, (d) deleting an order deletes its items (`ON DELETE CASCADE`). Write it with the
`assert_fails` procedure from this chapter and an `ASSERT` for (d).

**Solution**

```sql
CREATE PROCEDURE assert_fails(stmt text, expected_state text, label text)
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE stmt;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE = expected_state THEN RAISE NOTICE 'ok: %', label; RETURN; END IF;
    RAISE EXCEPTION 'FAIL: % (got % %)', label, SQLSTATE, SQLERRM;
  END;
  RAISE EXCEPTION 'FAIL: % (statement succeeded)', label;
END $$;

CALL assert_fails($$UPDATE orders SET status = 'lost' WHERE id = 1$$,
                  '23514', 'status must be in the allowed list');
CALL assert_fails($$INSERT INTO order_items VALUES (9999, 1, 1, 10)$$,
                  '23503', 'item needs an existing order');
CALL assert_fails($$UPDATE order_items SET quantity = 0 WHERE order_id = 1$$,
                  '23514', 'quantity must be positive');

DO $$
BEGIN
  DELETE FROM orders WHERE id = 1;
  ASSERT NOT EXISTS (SELECT 1 FROM order_items WHERE order_id = 1),
         'items of a deleted order must be gone';
  RAISE NOTICE 'ok: deleting an order cascades to its items';
END $$;
```
```text
CREATE PROCEDURE

NOTICE:  ok: status must be in the allowed list
CALL

NOTICE:  ok: item needs an existing order
CALL

NOTICE:  ok: quantity must be positive
CALL

NOTICE:  ok: deleting an order cascades to its items
DO
```

Run the file with `psql -v ON_ERROR_STOP=1 -f test/sql/orders.sql` against a freshly migrated
database in a transaction you roll back at the end (or a throwaway database). Any `FAIL`
raises an error and turns the CI step red.
:::

:::exercise Test a data migration that splits a column
A migration replaces `customers.name` with `first_name` and `last_name`. Write a migration test
in SQL: use the shop data as the "old shape" (it includes `Liam O'Brien`), add one awkward row
with a single-word name, run the migration, and assert that no row lost data.

**Solution**

```sql
-- old-shape edge case
INSERT INTO customers (name, email, country, joined_on)
VALUES ('Madonna', 'madonna@example.test', 'Testland', '2025-01-01');

-- the migration under test (expand step: new columns, backfill)
ALTER TABLE customers ADD COLUMN first_name text, ADD COLUMN last_name text;
UPDATE customers
SET first_name = split_part(name, ' ', 1),
    last_name  = NULLIF(substr(name, length(split_part(name, ' ', 1)) + 2), '');

-- assertions
DO $$
BEGIN
  ASSERT NOT EXISTS (SELECT 1 FROM customers WHERE first_name IS NULL), 'first_name set';
  ASSERT NOT EXISTS (
    SELECT 1 FROM customers
    WHERE concat_ws(' ', first_name, last_name) <> name), 'names round-trip';
  RAISE NOTICE 'ok: % customers split without loss', (SELECT count(*) FROM customers);
END $$;

SELECT name, first_name, last_name FROM customers
WHERE id IN (12, 13) ORDER BY id;
```
```text
NOTICE:  ok: 13 customers split without loss
DO

     name     | first_name | last_name 
--------------+------------+-----------
 Liam O'Brien | Liam       | O'Brien
 Madonna      | Madonna    |
(2 rows)
```

The round-trip assertion (`concat_ws` of the parts equals the original) is the key: it proves
no data was lost for **any** row, including the apostrophe and the single-word name, without
listing each case by hand. A real migration would keep `name` until the contract step
(chapter 5).
:::

:::exercise Design the test setup for a growing team
A team of eight runs 600 integration tests. Today they share one local database, truncate
everything before each test, and run serially: the suite takes 9 minutes and fails randomly
when two developers run it against the shared staging database. Propose a setup that is
isolated, parallel and fast, and list the pieces.

**Solution**

```text
1. Testcontainers in Vitest globalSetup: one postgres:18-alpine container per test run,
   started with fsync=off, synchronous_commit=off, full_page_writes=off, tmpfs data dir.
2. Global setup runs all migrations + small reference fixtures into app_template, once.
3. Each Vitest worker creates app_test_<VITEST_POOL_ID> FROM TEMPLATE app_template.
4. Inside a worker: transaction-per-test (BEGIN in beforeEach, ROLLBACK in afterEach);
   repositories take the db handle as a parameter; nested transactions use savepoints.
5. The few tests that need commits or two connections (job worker, LISTEN) live in a
   separate file that truncates its worker database instead of rolling back.
6. Factories with unique emails and fixed dates; no test asserts specific ids.
7. No test ever points at staging. CI runs the same command as laptops.
```

With 4 to 8 workers, rollback isolation and one migration run, suites like this typically drop
from minutes to well under a minute, and random failures disappear because no two tests share
data.
:::

:::remember
- Unit test pure logic; test anything that touches SQL against **real PostgreSQL** of the
  production major version. Mocks of the database hide SQL, constraint and type bugs.
- Get PostgreSQL with Testcontainers (self-contained), a Compose service, CI services, or PGlite
  (in-process, fastest, not identical to a server).
- Isolate tests with **transaction rollback** (fastest; pass the client in; savepoints for
  nested transactions and expected errors), **truncate** (real commits), or **template /
  per-worker databases** (parallel).
- Sequences are not rolled back: never assert specific ids. `now()` is fixed per transaction.
- Factories fill required columns with defaults and accept overrides; keep data deterministic.
- Test constraints and triggers explicitly: in TypeScript with SQLSTATE checks, or in SQL with
  an `assert_fails` helper, `ASSERT`, or pgTAP.
- Test migrations with **old-shape, edge-case data** and assert the result; add schema
  snapshots and backward-compatibility checks.
- Make it fast: one container, migrate once, copy templates, durability off, parallel workers.
:::
