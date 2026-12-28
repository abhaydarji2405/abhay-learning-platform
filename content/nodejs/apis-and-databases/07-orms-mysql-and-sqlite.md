# ORMs, MySQL and SQLite

:::goals
- Decide between plain SQL, query builder and ORM
- Work with Drizzle and Prisma
- Connect to MySQL
- Use the built-in SQLite
- Manage migrations
:::

## Three ways to the database

:::eli10 Ordering abroad
You are in a restaurant abroad. You can learn the language (SQL). You can use a phrase book that helps you to form correct sentences (query builder). Or you take an interpreter along to whom you say what you want (ORM). The interpreter is comfortable. But if he misunderstands you, it is good to know a bit of the language yourself.
:::

| | Example | Good | Bad |
|---|---|---|---|
| Driver | `pg`, `mysql2` | full control | much writing, no types |
| Query builder | **Drizzle**, Kysely | types, close to SQL | you need to know SQL |
| ORM | **Prisma**, TypeORM, MikroORM | quick, comfortable | some queries are hard to express |

All three send SQL. Whoever does not understand SQL cannot find the reasons for slow queries in any of them.

## Drizzle

Tables are described in code. From them come types, queries and migrations:

```js local
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { and, desc, eq, gte, lt, sql } from "drizzle-orm";
import { bigint, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

const products = pgTable("products", {
  id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  name: text().notNull().unique(),
  priceCents: integer("price_cents").notNull(),
  stock: integer().notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
const db = drizzle(pool);
await db.execute(sql`CREATE TEMP TABLE products (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL UNIQUE,
  price_cents int NOT NULL, stock int NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now())`);

await db.insert(products).values([{ name: "tea", priceCents: 450, stock: 3 }, { name: "mug", priceCents: 900 }, { name: "pot", priceCents: 2500, stock: 1 }]);
const cheap = db.select({ id: products.id, name: products.name }).from(products)
  .where(and(lt(products.priceCents, 1000), gte(products.stock, 1))).orderBy(desc(products.id)).limit(10);
console.log(cheap.toSQL().sql);
console.log(await cheap);

await db.transaction(async (tx) => {
  const [row] = await tx.update(products).set({ stock: sql`${products.stock} - 1` })
    .where(and(eq(products.id, 1), gte(products.stock, 1))).returning({ stock: products.stock });
  if (!row) tx.rollback();
  console.log("left:", row.stock);
});
await pool.end();
```

```text
select "id", "name" from "products" where ("products"."price_cents" < $1 and "products"."stock" >= $2) order by "products"."id" desc limit $3
[ { id: 1, name: 'tea' } ]
left: 2
```

Values become parameters automatically. Migrations: `npx drizzle-kit generate` writes SQL files, which you read, and `npx drizzle-kit migrate` applies them.

## Prisma

A separate file describes the model:

```text noout
datasource db { provider = "postgresql" }

model Product {
  id         BigInt   @id @default(autoincrement())
  name       String   @unique
  priceCents Int      @map("price_cents")
  stock      Int      @default(0)
  items      OrderItem[]
  createdAt  DateTime @default(now()) @map("created_at") @db.Timestamptz
  @@map("products")
}
```

```js norun
const tea = await prisma.product.create({ data: { name: "tea", priceCents: 450 } });

const orders = await prisma.order.findMany({
  where: { customerId: 3, status: "paid" },
  include: { items: { include: { product: true } } },        // loads related things without N+1
  orderBy: { id: "desc" }, take: 21,
});

await prisma.$transaction(async (tx) => {
  const { count } = await tx.product.updateMany({ where: { id: 1, stock: { gte: 2 } }, data: { stock: { decrement: 2 } } });
  if (count === 0) throw new Error("out_of_stock");
  await tx.order.create({ data: { … } });
});

await prisma.$queryRaw`SELECT date_trunc('month', created_at) AS month, sum(total_cents) FROM orders GROUP BY 1`;
```

Migrations: `prisma migrate dev` during development, `prisma migrate deploy` in production. The client is generated from the model with `prisma generate`.

Traps:

- `update` with the condition `stock >= 2` in the `where`: use `updateMany` and look at `count`.
- Create the client **once** per process.
- Look at the SQL during development: `log: ["query"]`.
- `$queryRawUnsafe` with foreign text is an SQL injection. Take the version with the tagged template.

## MySQL

```js norun
import mysql from "mysql2/promise";

const pool = mysql.createPool({
  uri: process.env.MYSQL_URL,                       // mysql://user:password@host:3306/shop
  connectionLimit: 10, maxIdle: 10, idleTimeout: 60_000, enableKeepAlive: true,
  timezone: "Z", charset: "utf8mb4", decimalNumbers: false,
});
const [rows] = await pool.execute("SELECT id, name FROM products WHERE id = ?", [7]);
const [result] = await pool.execute("INSERT INTO products (name, price_cents) VALUES (?, ?)", ["tea", 450]);
console.log(result.insertId, result.affectedRows);
```

The differences to PostgreSQL:

| | PostgreSQL | MySQL |
|---|---|---|
| Placeholder | `$1, $2` | `?` |
| New ID | `RETURNING id` | `insertId` |
| Upsert | `ON CONFLICT … DO UPDATE` | `ON DUPLICATE KEY UPDATE` |
| Result | `{ rows }` | `[rows, fields]` |
| Unique error | `23505` | `ER_DUP_ENTRY` |

`execute` uses real prepared statements, `query` puts the values in itself. Prefer `execute`. And set `timezone: "Z"`, otherwise times shift.

## SQLite: built in

SQLite is a single file and needs no server. Good for tools, desktop apps, tests, small websites on one server.

```js
import { Database } from "node:sqlite";

const db = new Database(":memory:");                       // or "shop.db"
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000");
db.exec("CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, stock INTEGER NOT NULL CHECK (stock >= 0)) STRICT");

const insert = db.prepare("INSERT INTO products (name, stock) VALUES (:name, :stock)");
console.log(insert.run({ name: "tea", stock: 3 }));

function transaction(work) {
  db.exec("BEGIN IMMEDIATE");
  try { const r = work(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; }
}
transaction(() => { for (const name of ["mug", "pot"]) insert.run({ name, stock: 1 }); });
try { transaction(() => { insert.run({ name: "cup", stock: 1 }); insert.run({ name: "tea", stock: 1 }); }); } catch (e) { console.log(e.message); }

console.log(db.prepare("SELECT name, stock FROM products ORDER BY id").all().map((r) => ({ ...r })));
db.close();
```

```text
{ changes: 1, lastInsertRowid: 1 }
UNIQUE constraint failed: products.name
[
  { name: 'tea', stock: 3 },
  { name: 'mug', stock: 1 },
  { name: 'pot', stock: 1 }
]
```

"cup" is missing, because its transaction was rolled back.

- `STRICT` makes SQLite check types.
- `WAL` allows reading during writing. There is always only **one** writer.
- The calls are **synchronous**. With small queries (microseconds), that is fine; a query of one second would block everybody.
- It does not fit several servers, because the file lies on one of them. (Extensions such as Turso/libSQL and Litestream help.)

## Migrations

No matter which tool: numbered files in Git, automatically before the start, never changed afterwards, and always such that the **old** version of the program still works (standards course, volume 2, chapter 12). Never use "synchronise automatically" (`db push`, `synchronize: true`) in production.

## Practice

:::question Q1. What is the difference between a query builder and an ORM?
**Answer:** The query builder helps you to write SQL with types. The ORM hides it behind objects and loads related things for you.
:::

:::question Q2. Why must you know SQL even with an ORM?
**Answer:** To find slow queries, choose indexes, and write complicated evaluations. The ORM sends SQL as well.
:::

:::question Q3. How do you get the ID of a new row in MySQL?
**Answer:** From `result.insertId`, because MySQL has no `RETURNING`.
:::

:::question Q4. When is SQLite a good choice?
**Answer:** With one server, a desktop app, tests or tools. Not if several servers write at the same time.
:::

:::question Q5. Why look at generated migrations?
**Answer:** The tool may understand "rename a column" as "delete and create new", and then the data are gone. It also does not know that a table is large.
:::

:::exercise Choose
(a) An internal tool with 20 simple tables, needed quickly. (b) Reports with window functions. (c) A command-line program that remembers things. (d) A shop, team with good knowledge of SQL, TypeScript.

**Solution**

(a) Prisma: quick with standard operations. (b) Plain SQL, or Drizzle/Kysely. (c) `node:sqlite`. (d) Drizzle or Kysely: types and SQL. Mixing is allowed: an ORM for the simple things, plain SQL for reports.
:::

:::exercise Read the SQL
Which SQL does this Drizzle query create? `db.select().from(products).where(eq(products.name, input)).limit(1)`. What happens with `input = "x' OR 1=1"`?

**Solution**

```js local
import { QueryBuilder, integer, pgTable, text } from "drizzle-orm/pg-core";
import { eq } from "drizzle-orm";

const products = pgTable("products", { id: integer(), name: text() });
console.log(new QueryBuilder().select().from(products).where(eq(products.name, "x' OR 1=1")).limit(1).toSQL());
```

```text
{
  sql: 'select "id", "name" from "products" where "products"."name" = $1 limit $2',
  params: [ "x' OR 1=1", 1 ]
}
```

The text goes separately as a parameter. It is simply a strange name that nobody has.
:::

:::remember
- Driver, query builder, ORM: all send SQL.
- Drizzle: tables as code, close to SQL. Prisma: own model, comfortable.
- MySQL: `?`, `insertId`, `utf8mb4`, UTC.
- `node:sqlite`: one file, one writer, synchronous.
- Read generated migrations before you apply them.
:::
