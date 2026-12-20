# ORMs, Query Builders and Raw SQL

:::goals
- Place raw SQL, query builders (Knex, Kysely) and ORMs (Prisma, Drizzle, TypeORM, Sequelize) on one spectrum and explain their trade-offs
- Write the same real query in every tool and compare type safety
- Recognise the N+1 query problem and fix it with joins, batching, JSON aggregation and DataLoader
- Choose between eager and lazy loading, and understand what `include` and `with` actually run
- See the SQL your ORM sends, both from the app and from PostgreSQL (`pg_stat_statements`)
- Drop down to raw SQL safely in each tool, and run transactions with each one
- Avoid classic ORM traps: lost updates from read-modify-write, over-fetching, counting in JavaScript, one-by-one inserts
:::

You now know how to connect to PostgreSQL and send SQL safely (chapters 9 and 10). Most
TypeScript teams do not write every query as a raw string, though. They use a **query
builder** or an **ORM** that turns TypeScript calls into SQL. These tools save time, add type
safety and make common queries short. They also hide what reaches the database, and that is
where performance problems and surprises come from.

This chapter teaches you to use these tools with your eyes open: what each kind is good at,
what SQL it generates, and how to escape to SQL when the tool gets in the way.

## The Spectrum

:::eli10 Ordering food three ways
You can cook the meal yourself from a recipe (raw SQL): full control, but you do all the work.
You can use a meal kit with pre-measured ingredients and step cards (a query builder): still
cooking, but harder to mess up. Or you can order from a restaurant menu (an ORM): you say
"one pizza" and it arrives, but you cannot easily ask for something that is not on the menu,
and you do not see the kitchen. All three can be the right choice; it depends on the meal.
:::

| Approach | Examples | You write | You get back |
|---|---|---|---|
| **Raw SQL** | `pg`, postgres.js | SQL strings with parameters | Plain row objects |
| **Query builder** | Knex 3, Kysely | Chained TypeScript calls that mirror SQL | Plain row objects |
| **SQL-like ORM** | Drizzle ORM | A schema in TS, then SQL-shaped calls or relational queries | Typed objects |
| **Full ORM** | Prisma 6, TypeORM, Sequelize, MikroORM | A model/schema, then model methods | Typed objects, nested relations |

The left end gives control and transparency; the right end gives convenience and
abstraction. Nothing forces one choice per project: a common, healthy setup is an ORM or
builder for 90% of queries plus raw SQL for the reports, bulk jobs and tricky queries.

```mermaid
flowchart LR
  A["Raw SQL: pg, postgres.js"] --> B["Query builders: Knex, Kysely"]
  B --> C["SQL-like ORM: Drizzle"]
  C --> D["Full ORMs: Prisma, TypeORM, Sequelize"]
```

### What each one is good and bad at

| | Raw SQL | Query builder | ORM |
|---|---|---|---|
| Learning curve | SQL only | SQL plus a thin API | A new API and its rules |
| Every PostgreSQL feature | Yes | Most; raw fragments for the rest | Common ones; raw SQL for the rest |
| Type safety of results | Manual (generics, codegen) | Kysely: excellent; Knex: weak | Prisma, Drizzle: excellent |
| Dynamic queries (optional filters) | String building (careful!) | Natural and safe | Natural |
| Nested relations in one call | You write joins/JSON | You write joins | `include`, `with`, `relations` |
| Seeing the SQL | It is right there | `.compile()` / `.toSQL()` | Logging needed |
| Migrations | Separate tool | Knex has its own; Kysely has a migrator | Built in (chapter 4) |

## One Query, Six Ways

Here is the query we will write in every tool: "the five most recent orders that are paid or
shipped, with the customer's name". In SQL, on the shop database:

```sql
SELECT o.id, o.status, o.ordered_at::date AS day, c.name AS customer
FROM orders o
JOIN customers c ON c.id = o.customer_id
WHERE o.status IN ('paid', 'shipped')
ORDER BY o.ordered_at DESC
LIMIT 5;
```
```text
 id | status  |    day     |   customer    
----+---------+------------+---------------
 27 | paid    | 2025-11-15 | George Miller
 24 | paid    | 2025-10-10 | Asha Patel
 23 | paid    | 2025-09-28 | Ethan Brown
 22 | shipped | 2025-09-05 | Chen Wei
 20 | shipped | 2025-08-02 | Fatima Khan
(5 rows)
```

### Raw SQL with node-postgres

```ts
import { pool } from "./db.js";

type Row = { id: number; status: string; ordered_at: Date; customer: string };

const { rows } = await pool.query<Row>(
  `SELECT o.id, o.status, o.ordered_at, c.name AS customer
   FROM orders o JOIN customers c ON c.id = o.customer_id
   WHERE o.status = ANY($1)
   ORDER BY o.ordered_at DESC
   LIMIT $2`,
  [["paid", "shipped"], 5],
);
```

Clear and fast, but `Row` is a promise you make to TypeScript: rename a column and the
compiler will not notice. Tools such as **pgTyped** and **sqlc** generate types from SQL files
by asking the database; Prisma's **TypedSQL** (below) does the same.

### Knex 3

```ts
import knexFactory from "knex";

const knex = knexFactory({ client: "pg", connection: process.env.DATABASE_URL });

const rows = await knex("orders as o")
  .join("customers as c", "c.id", "o.customer_id")
  .whereIn("o.status", ["paid", "shipped"])
  .orderBy("o.ordered_at", "desc")
  .limit(5)
  .select("o.id", "o.status", "o.ordered_at", "c.name as customer");
```

Knex is mature and has its own migrations, but its TypeScript types are loose: the result is
mostly `any`, so typos in column names surface only at runtime.

### Kysely

Kysely is a type-safe query builder. You describe the database as a TypeScript interface
(usually generated with `kysely-codegen` from the real database), and every table name,
column name and result shape is checked by the compiler:

```ts
import { Kysely, PostgresDialect, type Generated } from "kysely";
import pg from "pg";

interface DB {
  customers: { id: Generated<number>; name: string; email: string; city: string | null };
  orders: {
    id: Generated<number>;
    customer_id: number;
    status: "pending" | "paid" | "shipped" | "delivered" | "cancelled";
    ordered_at: Date;
    shipped_at: Date | null;
  };
}

const db = new Kysely<DB>({
  dialect: new PostgresDialect({
    pool: new pg.Pool({ connectionString: process.env.DATABASE_URL }),
  }),
});

const rows = await db
  .selectFrom("orders as o")
  .innerJoin("customers as c", "c.id", "o.customer_id")
  .select(["o.id", "o.status", "o.ordered_at", "c.name as customer"])
  .where("o.status", "in", ["paid", "shipped"])
  .orderBy("o.ordered_at", "desc")
  .limit(5)
  .execute();
// rows: { id: number; status: "pending" | ...; ordered_at: Date; customer: string }[]
```

A misspelled column (`"c.nmae"`) is a compile error. Kysely reads like SQL, so what you write
is very close to what runs.

### Drizzle ORM

Drizzle defines the schema in TypeScript (chapter 4 used the same file for migrations) and
offers two query styles: an SQL-like builder and a relational query API.

```ts
// src/db/schema.ts
import { pgTable, integer, text, date, timestamp } from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";

export const customers = pgTable("customers", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  city: text("city"),
  country: text("country").notNull(),
  joinedOn: date("joined_on").notNull(),
});

export const orders = pgTable("orders", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  customerId: integer("customer_id").notNull().references(() => customers.id),
  status: text("status").notNull(),
  orderedAt: timestamp("ordered_at", { withTimezone: true }).notNull(),
  shippedAt: timestamp("shipped_at", { withTimezone: true }),
});

export const customersRelations = relations(customers, ({ many }) => ({
  orders: many(orders),
}));
export const ordersRelations = relations(orders, ({ one }) => ({
  customer: one(customers, { fields: [orders.customerId], references: [customers.id] }),
}));
```

```ts
import { drizzle } from "drizzle-orm/node-postgres";
import { desc, eq, inArray } from "drizzle-orm";
import pg from "pg";
import * as schema from "./db/schema.js";
import { customers, orders } from "./db/schema.js";

const db = drizzle({ client: new pg.Pool({ connectionString: process.env.DATABASE_URL }),
                     schema });

// 1. SQL-like builder: you write the join
const rows = await db
  .select({ id: orders.id, status: orders.status, orderedAt: orders.orderedAt,
            customer: customers.name })
  .from(orders)
  .innerJoin(customers, eq(customers.id, orders.customerId))
  .where(inArray(orders.status, ["paid", "shipped"]))
  .orderBy(desc(orders.orderedAt))
  .limit(5);

// 2. Relational queries: nested objects, still ONE SQL statement
const nested = await db.query.orders.findMany({
  where: (o, { inArray }) => inArray(o.status, ["paid", "shipped"]),
  orderBy: (o, { desc }) => [desc(o.orderedAt)],
  limit: 5,
  with: { customer: { columns: { name: true } } },
});
// nested[0].customer.name
```

### Prisma 6

Prisma describes models in `schema.prisma` and generates a fully typed client:

```prisma
model Customer {
  id       Int      @id @default(autoincrement())
  name     String
  email    String   @unique
  city     String?
  country  String
  joinedOn DateTime @map("joined_on") @db.Date
  orders   Order[]

  @@map("customers")
}

model Order {
  id         Int       @id @default(autoincrement())
  customerId Int       @map("customer_id")
  status     String
  orderedAt  DateTime  @map("ordered_at") @db.Timestamptz(6)
  shippedAt  DateTime? @map("shipped_at") @db.Timestamptz(6)
  customer   Customer  @relation(fields: [customerId], references: [id])

  @@map("orders")
}
```

```ts
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const rows = await prisma.order.findMany({
  where: { status: { in: ["paid", "shipped"] } },
  orderBy: { orderedAt: "desc" },
  take: 5,
  select: {
    id: true, status: true, orderedAt: true,
    customer: { select: { name: true } },
  },
});
// rows: { id: number; status: string; orderedAt: Date; customer: { name: string } }[]
```

The result type follows your `select` exactly. By default Prisma loads the relation with a
**second query** (`SELECT ... FROM customers WHERE id IN (...)`) and stitches the results in
the client; with the `relationJoins` preview feature and `relationLoadStrategy: "join"` it
uses one SQL statement with a `LATERAL` join and JSON aggregation instead.

:::note Prisma versions
Prisma 6 runs queries through a query engine and can use **driver adapters**
(`@prisma/adapter-pg`, `@prisma/adapter-neon`) to talk through a JavaScript driver such as
`pg`, which is how it runs on serverless and edge platforms. Prisma 7 (released late 2025)
makes the TypeScript query compiler and driver adapters the default and moves configuration
into `prisma.config.ts`. The query API in this chapter is the same in both.
:::

### TypeORM and Sequelize

The older, class-based ORMs are still common in existing codebases:

```ts
// TypeORM: entities are classes with decorators
const rows = await dataSource.getRepository(Order).find({
  where: { status: In(["paid", "shipped"]) },
  order: { orderedAt: "DESC" },
  take: 5,
  relations: { customer: true },
});

// Sequelize: models defined with Model.init / define
const rows2 = await Order.findAll({
  where: { status: ["paid", "shipped"] },
  order: [["orderedAt", "DESC"]],
  limit: 5,
  include: [{ model: Customer, attributes: ["name"] }],
});
```

Both work, but their TypeScript support is weaker than Prisma's, Drizzle's or Kysely's, and
both have had long gaps between major releases. For new projects most teams pick Prisma,
Drizzle or Kysely.

## How Builders Turn Calls into SQL

:::eli10 A Lego instruction booklet
A query builder is like a Lego instruction booklet that you assemble page by page: "add a
WHERE brick", "add an ORDER BY brick". At the end, it hands you the finished model: one SQL
string plus a separate bag of values. It never melts the values into the bricks.
:::

Under the hood, every builder collects pieces and then **compiles** them into SQL text with
`$1`, `$2` placeholders plus an array of values, exactly what you would pass to `pg`. This
tiny builder in plain JavaScript (it runs in the browser) shows the idea:

```js
function select(table) {
  const state = { table, cols: ["*"], wheres: [], params: [], order: null, limit: null };
  const api = {
    columns(...cols) { state.cols = cols; return api; },
    where(col, op, value) {
      if (!["=", "<", ">", "<=", ">=", "<>"].includes(op)) throw new Error("bad operator");
      state.params.push(value);
      state.wheres.push(`${col} ${op} $${state.params.length}`);
      return api;
    },
    orderBy(col, dir = "asc") {
      state.order = `${col} ${dir === "desc" ? "DESC" : "ASC"}`;
      return api;
    },
    limit(n) { state.params.push(n); state.limit = `$${state.params.length}`; return api; },
    compile() {
      let sql = `SELECT ${state.cols.join(", ")} FROM ${state.table}`;
      if (state.wheres.length) sql += ` WHERE ${state.wheres.join(" AND ")}`;
      if (state.order) sql += ` ORDER BY ${state.order}`;
      if (state.limit) sql += ` LIMIT ${state.limit}`;
      return { sql, parameters: state.params };
    },
  };
  return api;
}

const q = select("orders").columns("id", "status")
  .where("customer_id", "=", 1).where("status", "<>", "cancelled")
  .orderBy("ordered_at", "desc").limit(5);
console.log(q.compile());
```

(Real builders also quote identifiers and validate them against your schema types; this toy
trusts its column names, so never feed it user input as a column.)

This is why query builders are great for **dynamic** queries, such as a search page with
optional filters: you add `.where()` calls in `if` statements and the builder keeps numbering
the parameters for you. Doing the same with string templates is how injection bugs and
off-by-one `$3` mistakes happen.

```ts
// Kysely: optional filters without string building
let q = db.selectFrom("orders").select(["id", "status", "ordered_at"]);
if (filters.status) q = q.where("status", "=", filters.status);
if (filters.customerId) q = q.where("customer_id", "=", filters.customerId);
if (filters.from) q = q.where("ordered_at", ">=", filters.from);
const rows = await q.orderBy("ordered_at", "desc").limit(50).execute();
```

## The N+1 Query Problem

:::eli10 One trip per item on the shopping list
Your mum gives you a list: "milk, bread, eggs, apples, cheese". You walk to the shop, buy milk,
walk home. Walk to the shop, buy bread, walk home. Five items, five round trips, plus the trip
to fetch the list. Each trip is short, but together they take all afternoon. The smart way:
one trip with the whole list. N+1 queries are those silly round trips between your app and the
database.
:::

The **N+1 problem**: you run 1 query to get a list of N things, then 1 more query **per
thing** to get related data. It looks innocent in code, especially with ORMs, because the
loop does not look like database access:

```ts
// 1 query for customers …
const customers = await prisma.customer.findMany();
for (const c of customers) {
  // … plus 1 query per customer = N+1 queries in total
  const orders = await prisma.order.findMany({ where: { customerId: c.id } });
  console.log(c.name, orders.length);
}
```

With 12 customers that is 13 queries; with 5,000 it is 5,001. Each query might take only
0.3 ms inside PostgreSQL, but each **round trip** adds network latency (0.5 ms in the same data
center, 20 to 100 ms across regions) plus driver and pool overhead. A simulation in plain
JavaScript shows how the numbers grow:

```js
const ROUND_TRIP_MS = 2;     // network + driver overhead per query
const DB_WORK_MS = 0.3;      // time PostgreSQL spends per small query

function estimate(customers) {
  const nPlusOne = (1 + customers) * (ROUND_TRIP_MS + DB_WORK_MS);
  const batched = 2 * ROUND_TRIP_MS + DB_WORK_MS * 2 + customers * 0.01; // 2 queries
  return { customers, nPlusOneQueries: 1 + customers, nPlusOneMs: Math.round(nPlusOne),
           batchedQueries: 2, batchedMs: Math.round(batched) };
}

for (const n of [12, 100, 1000, 5000]) console.log(estimate(n));
```

PostgreSQL can show you the pattern too. With `pg_stat_statements` enabled (Volume 3,
chapter 13), N+1 queries appear as **one** normalized statement with a huge `calls` count:

```sql
CREATE EXTENSION pg_stat_statements;
SELECT pg_stat_statements_reset() IS NOT NULL AS reset;

-- what an N+1 loop sends, one statement per customer
SELECT id, status FROM orders WHERE customer_id = 1;
SELECT id, status FROM orders WHERE customer_id = 2;
SELECT id, status FROM orders WHERE customer_id = 3;
SELECT id, status FROM orders WHERE customer_id = 4;

SELECT calls, rows, query
FROM pg_stat_statements
WHERE query LIKE '%FROM orders WHERE customer_id%' AND query NOT LIKE '%pg_stat%';
```
```text
 calls | rows |                        query                         
-------+------+------------------------------------------------------
     4 |   13 | SELECT id, status FROM orders WHERE customer_id = $1
(1 row)
```

PostgreSQL replaced the constant with `$1` and counted 4 calls. In production, a query with
millions of calls and tiny `rows` per call is the classic N+1 fingerprint.

### Fix 1: one join

If you need flat rows, join:

```sql
SELECT c.name, count(o.id) AS orders
FROM customers c
LEFT JOIN orders o ON o.customer_id = c.id
GROUP BY c.id, c.name
ORDER BY c.id
LIMIT 5;
```
```text
    name     | orders 
-------------+--------
 Asha Patel  |      4
 Ben Carter  |      3
 Chen Wei    |      3
 Diana Lopez |      3
 Ethan Brown |      3
(5 rows)
```

### Fix 2: batch with = ANY

If you need the related rows themselves, fetch all of them in **one** second query and group
them in JavaScript. This is what Prisma's `include` does by default, what DataLoader does, and
what you should do by hand with raw SQL:

```sql
-- query 1: the page of customers (ids 1, 2, 3)
-- query 2: all their orders in one go
SELECT customer_id, id, status
FROM orders
WHERE customer_id = ANY(ARRAY[1, 2, 3])
ORDER BY customer_id, id;
```
```text
 customer_id | id |  status   
-------------+----+-----------
           1 |  1 | delivered
           1 |  4 | delivered
           1 | 12 | shipped
           1 | 24 | paid
           2 |  2 | delivered
           2 |  9 | delivered
           2 | 19 | delivered
           3 |  3 | delivered
           3 | 11 | delivered
           3 | 22 | shipped
(10 rows)
```

```ts
const { rows: customers } = await pool.query(
  "SELECT id, name FROM customers ORDER BY id LIMIT 20");
const { rows: orders } = await pool.query(
  "SELECT customer_id, id, status FROM orders WHERE customer_id = ANY($1) ORDER BY id",
  [customers.map((c) => c.id)]);

const byCustomer = Map.groupBy(orders, (o) => o.customer_id); // Node 21+
const result = customers.map((c) => ({ ...c, orders: byCustomer.get(c.id) ?? [] }));
```

Two queries, no matter how many customers.

### Fix 3: let PostgreSQL build the nested JSON

PostgreSQL can return the nested shape your API needs in **one** query with a `LATERAL`
subquery and `jsonb_agg` (or `json_agg`). This is what Drizzle's relational queries and Prisma's
`relationLoadStrategy: "join"` generate:

```sql
SELECT c.id, c.name, COALESCE(o.orders, '[]') AS orders
FROM customers c
LEFT JOIN LATERAL (
  SELECT jsonb_agg(jsonb_build_object('id', id, 'status', status) ORDER BY id) AS orders
  FROM orders
  WHERE orders.customer_id = c.id
) o ON true
WHERE c.id IN (9, 12)
ORDER BY c.id;
```
```text
 id |     name     |                                orders                                
----+--------------+----------------------------------------------------------------------
  9 | Ivan Petrov  | []
 12 | Liam O'Brien | [{"id": 15, "status": "delivered"}, {"id": 25, "status": "pending"}]
(2 rows)
```

Ivan Petrov (9) has no orders, so he gets `[]` instead of disappearing. `pg` parses the
`jsonb` column into a JavaScript array automatically.

### Fix 4: DataLoader for GraphQL and component-style code

In GraphQL resolvers (or any code where many independent functions each ask for "orders of
customer X"), you cannot easily restructure the loop. **DataLoader** collects every `load(id)`
call made in the same tick of the event loop, runs **one** batch function, and hands each
caller its own result:

```ts
import DataLoader from "dataloader";
import { pool } from "./db.js";

type Order = { id: number; customer_id: number; status: string };

export function createLoaders() {
  return {
    ordersByCustomer: new DataLoader<number, Order[]>(async (customerIds) => {
      const { rows } = await pool.query<Order>(
        "SELECT id, customer_id, status FROM orders WHERE customer_id = ANY($1)",
        [customerIds as number[]]);
      const grouped = Map.groupBy(rows, (o) => o.customer_id);
      return customerIds.map((id) => grouped.get(id) ?? []); // same order as the input!
    }),
  };
}

// GraphQL resolver: called once per customer, but only ONE SQL query runs per request
type Ctx = { loaders: ReturnType<typeof createLoaders> };
const resolvers = {
  Customer: {
    orders: (customer: { id: number }, _args: unknown, ctx: Ctx) =>
      ctx.loaders.ordersByCustomer.load(customer.id),
  },
};
```

Create the loaders **per request**: DataLoader caches results, and a cache shared between
users would leak one user's data to another and serve stale data.

### Eager vs lazy loading

- **Eager loading** fetches relations up front because you asked: Prisma `include`/`select`,
  Drizzle `with`, TypeORM `relations`, Sequelize `include`. You control the number of queries.
- **Lazy loading** fetches a relation the moment code touches it: TypeORM lazy relations
  (`await order.customer`), Sequelize `order.getCustomer()`, or an Active Record–style
  `customer.orders` property. Convenient, and the number one source of accidental N+1, because
  a loop over 100 objects silently becomes 100 queries.

Prefer eager loading in request handlers, decide explicitly what each endpoint needs, and use
`select` to fetch only those columns.

## Seeing the SQL Your Tool Runs

:::eli10 Ask the waiter to read back your order
When you order at a restaurant, a good waiter repeats it back: "So that's one pizza, no olives,
and a lemonade?" That is how you catch "wait, I said no olives". Logging the SQL your ORM
sends is asking the waiter to read the order back.
:::

Every tool can show its SQL. Turn this on in development, and in production log slow queries
only:

```ts
// Prisma: query events with params and duration
const prisma = new PrismaClient({ log: [{ emit: "event", level: "query" }] });
prisma.$on("query", (e) => console.log(`${e.duration}ms ${e.query} ${e.params}`));

// Drizzle: built-in logger, or inspect one query without running it
const db = drizzle({ client: pool, schema, logger: true });
console.log(db.select().from(orders).where(eq(orders.id, 1)).toSQL());
// { sql: 'select ... from "orders" where "orders"."id" = $1', params: [1] }

// Kysely: compile without running, or a log hook for every query
console.log(db.selectFrom("orders").selectAll().where("id", "=", 1).compile());
const logged = new Kysely<DB>({ dialect, log: ["query", "error"] });

// Knex: toSQL / toNative, or the env var DEBUG=knex:query
console.log(knex("orders").where({ id: 1 }).toSQL().toNative());

// TypeORM: new DataSource({ ..., logging: ["query", "error"] })
// Sequelize: new Sequelize(url, { logging: (sql, ms) => console.log(ms, sql),
//                                 benchmark: true })
```

On the database side, the same three tools from Volume 3 work for every ORM:
`log_min_duration_statement = '200ms'` logs slow statements, `pg_stat_statements` aggregates
all statements by shape (as shown above), and `auto_explain` logs the plans of slow queries.
Copy a logged query into `EXPLAIN (ANALYZE, BUFFERS)` to see why it is slow.

## Escaping to Raw SQL Safely

Sooner or later you need something your tool does not express well: a window function, a
recursive CTE, `DISTINCT ON`, an upsert with a complex `WHERE`, `FOR UPDATE SKIP LOCKED`.
Every tool has a safe door; the rule from chapter 10 still applies: values go through tagged
templates or bindings, never string concatenation.

```ts
// Prisma: tagged template → parameters. Type the result yourself.
const top = await prisma.$queryRaw<{ name: string; revenue: string }[]>`
  SELECT c.name, sum(oi.quantity * oi.unit_price)::text AS revenue
  FROM customers c JOIN orders o ON o.customer_id = c.id
  JOIN order_items oi ON oi.order_id = o.id
  WHERE o.status <> 'cancelled' AND o.ordered_at >= ${since}
  GROUP BY c.id ORDER BY sum(oi.quantity * oi.unit_price) DESC LIMIT ${limit}`;

// Drizzle: sql`` works inside the builder or on its own
const ranked = await db.select({
  id: orders.id,
  rank: sql<number>`row_number() over (partition by ${orders.customerId}
                                       order by ${orders.orderedAt} desc)`.as("rank"),
}).from(orders);

// Kysely: sql`` with typed result
const { rows } = await sql<{ id: number }>`
  SELECT id FROM orders WHERE status = ${status} FOR UPDATE SKIP LOCKED LIMIT 10
`.execute(db);

// Knex: positional ? bindings, ?? for identifiers
await knex.raw("SELECT ?? FROM orders WHERE status = ?", ["id", status]);
```

**Prisma TypedSQL** (a preview feature in Prisma 6) goes one step further: you write a `.sql`
file, `prisma generate --sql` asks the database for its parameter and column types, and you
call it with full typing:

```pgsql
-- prisma/sql/topCustomers.sql
-- @param {DateTime} $1:since
-- @param {Int} $2:limit
SELECT c.name, sum(oi.quantity * oi.unit_price) AS revenue
FROM customers c
JOIN orders o ON o.customer_id = c.id
JOIN order_items oi ON oi.order_id = o.id
WHERE o.status <> 'cancelled' AND o.ordered_at >= $1
GROUP BY c.id
ORDER BY revenue DESC
LIMIT $2;
```

```ts
import { topCustomers } from "@prisma/client/sql";

const rows = await prisma.$queryRawTyped(topCustomers(new Date("2025-01-01"), 5));
// rows: { name: string; revenue: Prisma.Decimal | null }[]
```

## Transactions with Each Tool

Chapter 9 built a transaction helper by hand. Each tool has its own, with the same rule: all
statements inside must use the **transaction object** the callback receives, not the global
client.

```ts
// Prisma: batch (array of independent operations, all-or-nothing) …
await prisma.$transaction([
  prisma.product.update({ where: { id: 1 }, data: { stock: { decrement: 1 } } }),
  prisma.order.create({
    data: { customerId: 1, status: "pending", orderedAt: new Date() },
  }),
]);
// … or interactive, with logic between statements
await prisma.$transaction(async (tx) => {
  const p = await tx.product.findUniqueOrThrow({ where: { id: 1 } });
  if (p.stock < 1) throw new Error("Out of stock");           // → rollback
  await tx.product.update({ where: { id: 1 }, data: { stock: { decrement: 1 } } });
}, { isolationLevel: "Serializable", timeout: 10_000, maxWait: 2_000 });

// Drizzle
await db.transaction(async (tx) => {
  const [p] = await tx.select().from(products).where(eq(products.id, 1)).for("update");
  if (p.stock < 1) tx.rollback();                              // throws, rolls back
  await tx.update(products).set({ stock: sql`${products.stock} - 1` })
    .where(eq(products.id, 1));
}, { isolationLevel: "read committed" });

// Kysely
await db.transaction().setIsolationLevel("serializable").execute(async (trx) => {
  await trx.updateTable("products").set((eb) => ({ stock: eb("stock", "-", 1) }))
    .where("id", "=", 1).execute();
});

// Knex
await knex.transaction(async (trx) => {
  await trx("products").where({ id: 1 }).decrement("stock", 1);
});

// TypeORM
await dataSource.transaction(async (manager) => {
  await manager.decrement(Product, { id: 1 }, "stock", 1);
});

// Sequelize: pass { transaction: t } to EVERY call (or enable CLS)
await sequelize.transaction(async (t) => {
  await Product.decrement("stock", { by: 1, where: { id: 1 }, transaction: t });
});
```

:::warning The forgotten transaction object
Inside `db.transaction(async (tx) => …)`, calling the global `db` or `prisma` instead of `tx`
runs that statement on a **different connection**, outside the transaction. It commits
immediately and is not rolled back on error. With a pool of size 1, it can even deadlock the
app: the transaction holds the only connection while the stray query waits for one. Review
transaction callbacks for any use of the outer client.
:::

Prisma's interactive transactions also have a default `timeout` (5 seconds) after which Prisma
rolls back: another reminder to keep slow work out of transactions.

## Classic ORM Traps

### Trap 1: read-modify-write loses updates

ORMs make it natural to load an object, change a field in JavaScript and save it. Two requests
doing that at the same time overwrite each other: the **lost update** (Volume 3, chapter 6).
Here two "app instances" both read stock 12 for product 1 and each sell one item:

```sql
-- Instance A and instance B both ran: SELECT stock FROM products WHERE id = 1;  → 12
-- Each computes 12 - 1 in JavaScript and saves the object:
UPDATE products SET stock = 11 WHERE id = 1;   -- instance A's save
UPDATE products SET stock = 11 WHERE id = 1;   -- instance B's save
SELECT stock AS after_two_sales_read_modify_write FROM products WHERE id = 1;

-- The atomic version lets the database do the arithmetic on the current value
UPDATE products SET stock = 12 WHERE id = 1;   -- reset for the demo
UPDATE products SET stock = stock - 1 WHERE id = 1;
UPDATE products SET stock = stock - 1 WHERE id = 1;
SELECT stock AS after_two_sales_atomic FROM products WHERE id = 1;
```
```text
UPDATE 1

UPDATE 1

 after_two_sales_read_modify_write 
-----------------------------------
                                11
(1 row)

UPDATE 1

UPDATE 1

UPDATE 1

 after_two_sales_atomic 
------------------------
                     10
(1 row)
```

Two items were sold but stock only dropped by one. Use the atomic forms your tool offers:
Prisma `{ stock: { decrement: 1 } }`, Drizzle ``set({ stock: sql`${products.stock} - 1` })``,
Kysely `eb("stock", "-", 1)`, Knex `.decrement()`. When the new value depends on business logic
in JavaScript, use optimistic locking with a version column (chapter 13) or `SELECT ... FOR
UPDATE` inside a transaction.

### Trap 2: over-fetching

`findMany()` without `select` loads every column, including large `text` and `jsonb` columns
you never show. Over a list endpoint of 100 rows that can be megabytes per request. Select
only what the endpoint returns; it also lets PostgreSQL use index-only scans.

### Trap 3: counting and filtering in JavaScript

`(await prisma.order.findMany({ where: { status: "paid" } })).length` loads every paid order to
count them. Use `prisma.order.count(...)`, `db.$count(...)` in Drizzle, or `SELECT count(*)`.
The same goes for sums, averages, "exists?" checks (`findFirst` with `select: { id: true }`, or
`SELECT EXISTS (...)`) and filtering: let the database do set work.

### Trap 4: inserting one row at a time

Inserting 1,000 rows in a loop is 1,000 round trips. Use the bulk form: Prisma `createMany`,
Drizzle `insert(t).values([...])`, Kysely/Knex `.insert([...])`. With raw `pg`, send columns as
arrays and let `unnest` turn them into rows: one statement, one round trip, and the number of
parameters stays fixed no matter how many rows:

```sql
CREATE TABLE tags (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                   name text UNIQUE NOT NULL, color text NOT NULL);

PREPARE bulk_tags(text[], text[]) AS
  INSERT INTO tags (name, color)
  SELECT * FROM unnest($1::text[], $2::text[])
  ON CONFLICT (name) DO NOTHING;

EXECUTE bulk_tags('{sale,new,gift,clearance}', '{red,green,purple,grey}');

SELECT id, name, color FROM tags ORDER BY id;
```
```text
 id |   name    | color  
----+-----------+--------
  1 | sale      | red
  2 | new       | green
  3 | gift      | purple
  4 | clearance | grey
(4 rows)
```

In Node: `pool.query("INSERT INTO tags (name, color) SELECT * FROM unnest($1::text[], $2::text[])",
[names, colors])`. A multi-row `VALUES ($1, $2), ($3, $4), …` also works but hits PostgreSQL's
limit of 65,535 parameters per statement for very large batches.

## Choosing for Your Project

| Situation | Good fit |
|---|---|
| Team is new to SQL, mostly CRUD, wants guard rails | Prisma |
| Team knows SQL, wants types and SQL-shaped code, serverless/edge | Drizzle or Kysely |
| Existing Knex codebase | Keep Knex; add Kysely for new typed code if wanted |
| Heavy reporting, analytics, complex SQL | Raw SQL (with pgTyped/sqlc/TypedSQL types) next to any of the above |
| Legacy TypeORM/Sequelize app | Keep it; fix N+1 and lost updates; consider migrating gradually |
| Library or very small service | `pg` or postgres.js directly |

Whatever you pick, the database does not care: it receives SQL. Your job is to know what that
SQL is.

## Practice

:::question Q1. What is the main difference between a query builder like Kysely and an ORM like Prisma?
**Answer:** A query builder mirrors SQL: you compose `select`, `join`, `where` calls and get
plain rows back, so you still think in tables and joins. An ORM models your data as entities
with relations: you ask for "orders with their customer" and it decides the SQL, returning
nested objects. ORMs add more convenience (relations, generated types from a schema,
migrations); builders give more control and transparency over the exact SQL.
:::

:::question Q2. A page shows 50 blog posts with their author names, and the logs show 51 queries. What is happening and how do you fix it?
**Answer:** The N+1 problem: one query loads the 50 posts, then the code (often a lazy relation
or a loop) runs one query per post to load its author. Fix it by eager loading the relation
(`include`/`with`/`relations`), which batches authors into one `WHERE id IN (...)` query or a
join, by writing the join yourself, or with a per-request DataLoader in GraphQL resolvers.
:::

:::question Q3. What does this query return for customer 9 (Ivan Petrov), and why the COALESCE?
```sql
SELECT c.name, COALESCE(o.orders, '[]') AS orders
FROM customers c
LEFT JOIN LATERAL (
  SELECT json_agg(id ORDER BY id) AS orders FROM orders WHERE customer_id = c.id
) o ON true
WHERE c.id = 9;
```
**Answer:** One row: `Ivan Petrov | []`. Ivan has no orders, so `json_agg` over zero rows
returns NULL (aggregates other than `count` return NULL on empty input). `COALESCE` turns that
NULL into an empty JSON array so the API returns `[]` rather than `null`. The `LEFT JOIN ...
ON true` keeps customers even when the lateral subquery has nothing to aggregate.
:::

:::question Q4. Why must DataLoader instances be created per request?
**Answer:** DataLoader caches every key it has loaded. A loader shared across requests would
serve stale data after updates and, worse, could return data loaded under one user's
permissions to another user. Per-request loaders still batch all loads within that request,
which is where the N+1 benefit comes from.
:::

:::question Q5. Inside a Drizzle `db.transaction(async (tx) => { ... })` a developer calls `db.insert(...)` instead of `tx.insert(...)`. What happens if the transaction later throws?
**Answer:** The `db.insert` ran on a different pooled connection outside the transaction, so it
autocommitted immediately and is **not** rolled back; the database ends up with a partial
result. With a small pool it can even hang, because the transaction holds a connection while
the stray query waits for another.
:::

:::question Q6. How would you spot an N+1 problem from PostgreSQL alone, without reading app code?
**Answer:** In `pg_stat_statements`, look for a normalized statement such as
`SELECT ... FROM orders WHERE customer_id = $1` with a very large `calls` count, a tiny number
of rows per call, and low time per call but high total time. Logs with
`log_min_duration_statement = 0` on a test environment show the same statement repeated with
different constants in quick succession.
:::

:::question Q7. An ORM model does `product.stock = product.stock - qty; await save(product)`. What can go wrong under concurrency and what are two fixes?
**Answer:** Lost updates: two requests read the same stock, both subtract, and the second save
overwrites the first, so stock is too high and you can oversell. Fixes: an atomic update
(`SET stock = stock - $1 WHERE id = $2 AND stock >= $1`, Prisma `decrement`), or locking:
optimistic (version column checked in the `WHERE`, chapter 13) or pessimistic
(`SELECT ... FOR UPDATE` inside a transaction).
:::

:::question Q8. Why is `prisma.$queryRaw` with a tagged template safe but `prisma.$queryRawUnsafe` with a template string not?
**Answer:** With a tagged template, Prisma receives the SQL fragments and the interpolated
values separately and sends the values as parameters (`$1`, `$2`). `$queryRawUnsafe` receives
one finished string; a JavaScript template literal has already pasted the values in, so any
quote or SQL in them becomes part of the query: classic injection (chapter 10).
:::

:::exercise Kill an N+1 in an order history endpoint
The order history endpoint loads a customer's 20 latest orders and then, for each order,
queries its items with product names. It sends 21 queries per request. Rewrite it so the
database returns each order with a nested `items` array in **one** query, for customer 1.

**Solution**

```sql
SELECT o.id, i.items
FROM orders o
CROSS JOIN LATERAL (
  SELECT jsonb_agg(jsonb_build_object('product', p.name, 'qty', oi.quantity)
                   ORDER BY p.name) AS items
  FROM order_items oi JOIN products p ON p.id = oi.product_id
  WHERE oi.order_id = o.id
) i
WHERE o.customer_id = 1
ORDER BY o.ordered_at DESC
LIMIT 20;
```
```text
 id |                                     items                                      
----+--------------------------------------------------------------------------------
 24 | [{"qty": 2, "product": "Bluetooth Speaker"}]
 12 | [{"qty": 1, "product": "Noise-Cancelling Headphones"}]
  4 | [{"qty": 2, "product": "The Silent Harbor"}]
  1 | [{"qty": 1, "product": "Laptop Pro 14"}, {"qty": 2, "product": "USB-C Cable"}]
(4 rows)
```

In Drizzle this is roughly `db.query.orders.findMany({ where: …, with: { items: { with: {
product: true } } } })`; in Prisma, `include: { items: { include: { product: true } } }` with
`relationLoadStrategy: "join"` (or the default two-to-three batched queries, which is also
fine). The key point: the number of queries no longer grows with the number of orders.
:::

:::exercise Fix a lost update in a "like" counter
A `posts.likes` counter is updated with `post.likes += 1; await repo.save(post)`, and on busy
posts likes go missing. Write the SQL that demonstrates the bug with two simulated requests,
then the atomic fix, and give the Prisma and Drizzle versions of the fix.

**Solution**

```sql
CREATE TABLE posts (id int PRIMARY KEY, likes int NOT NULL DEFAULT 0);
INSERT INTO posts VALUES (1, 100);

-- both requests read likes = 100, then save 101
UPDATE posts SET likes = 101 WHERE id = 1;
UPDATE posts SET likes = 101 WHERE id = 1;
SELECT likes AS buggy FROM posts WHERE id = 1;

UPDATE posts SET likes = 100 WHERE id = 1;
-- atomic: each request increments whatever the current value is
UPDATE posts SET likes = likes + 1 WHERE id = 1 RETURNING likes;
UPDATE posts SET likes = likes + 1 WHERE id = 1 RETURNING likes;
```
```text
CREATE TABLE

INSERT 0 1

UPDATE 1

UPDATE 1

 buggy 
-------
   101
(1 row)

UPDATE 1

 likes 
-------
   101
(1 row)

 likes 
-------
   102
(1 row)
```

```ts
// Prisma
await prisma.post.update({ where: { id }, data: { likes: { increment: 1 } } });
// Drizzle
await db.update(posts).set({ likes: sql`${posts.likes} + 1` }).where(eq(posts.id, id));
```

`RETURNING` gives the app the new value without a second query. Even under heavy concurrency,
each atomic `UPDATE` takes the row lock briefly and works on the latest committed value, so no
like is lost.
:::

:::exercise Bulk import without 10,000 round trips
A nightly job imports product price updates from a CSV (product id, new price) by calling
`prisma.product.update` once per line; it takes 40 minutes. Write one SQL statement that
applies a whole batch from two arrays, show it on the shop data, and outline the Node code.

**Solution**

```sql
PREPARE bulk_prices(int[], numeric[]) AS
  UPDATE products p
  SET price = u.price
  FROM unnest($1::int[], $2::numeric[]) AS u(id, price)
  WHERE p.id = u.id AND p.price IS DISTINCT FROM u.price;

EXECUTE bulk_prices('{1,2,3}', '{1399.00,999.00,749.00}');

SELECT id, name, price FROM products WHERE id IN (1, 2, 3) ORDER BY id;
```
```text
UPDATE 2

 id |     name      |  price  
----+---------------+---------
  1 | Laptop Pro 14 | 1399.00
  2 | Laptop Air 13 |  999.00
  3 | Phone X       |  749.00
(3 rows)
```

Only 2 rows changed: product 2 already cost 999.00, and `IS DISTINCT FROM` skips no-op updates
(no new row version, no trigger noise). In Node, read the CSV in chunks of a few thousand rows
and run `pool.query(sql, [ids, prices])` per chunk, each in its own short transaction, so locks
stay brief and progress is saved as you go (chapter 6 covers batched data migrations).
:::

:::remember
- Raw SQL, query builders and ORMs sit on one spectrum from control to convenience; many good
  codebases use an ORM or builder plus raw SQL for the hard queries.
- Kysely, Drizzle and Prisma give strong TypeScript types; Knex, TypeORM and Sequelize are
  looser. Raw SQL can be typed with codegen (pgTyped, sqlc, Prisma TypedSQL).
- **N+1** = one query for a list plus one per item. Fix it with joins, `= ANY($1)` batching,
  `LATERAL` + `json_agg`, eager loading, or per-request DataLoader.
- Lazy loading hides queries inside property access; prefer explicit eager loading with `select`.
- Always be able to see the SQL: tool logging, `.toSQL()`/`.compile()`, `pg_stat_statements`,
  `log_min_duration_statement`.
- Escape to raw SQL with tagged templates or bindings, never with `Unsafe` methods and string
  building.
- Inside a transaction callback, use the transaction object for every query.
- Avoid read-modify-write (use atomic updates or locking), over-fetching, counting in
  JavaScript, and row-by-row inserts (use bulk inserts or `unnest`).
:::
