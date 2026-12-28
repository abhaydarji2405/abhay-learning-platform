# Project: A Complete Shop API

:::goals
- Put together everything from this volume
- Read a program with a clear structure
- Prove with a test that nothing is sold twice
:::

:::eli10 The model railway
So far you have built rails, points, a station and signals separately. Now you put them together on a board, and the train runs. Only now do you see whether everything fits together.
:::

## What it can do

| Route | Who | Special |
|---|---|---|
| `GET /v1/products` | everybody | cursor, cache header |
| `POST /v1/products` | admin | unique name → 409 |
| `POST /v1/orders` | logged in | transaction, stock, idempotency key |
| `GET /v1/orders`, `/:id` | owner | foreign ones: 404 |
| `POST /v1/orders/:id/cancel` | owner | only while `new`, returns the stock |
| `GET /health/live`, `/ready` | platform | |

```mermaid
erDiagram
  USERS ||--o{ ORDERS : places
  ORDERS ||--|{ ORDER_ITEMS : contains
  PRODUCTS ||--o{ ORDER_ITEMS : ""
  USERS ||--o{ IDEMPOTENCY_KEYS : ""
```

## The program

It runs with a real PostgreSQL. All parts stand here in one file, so that you can read them in one go; the comments show into which file they belong.

```js local
import { createHash } from "node:crypto";
import express, { Router } from "express";
import helmet from "helmet";
import pg from "pg";
import request from "supertest";
import { z } from "zod";

// ───── migrations/0001_init.sql
const SCHEMA = `
  CREATE TABLE products (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL CONSTRAINT products_name_key UNIQUE,
    price_cents int NOT NULL CHECK (price_cents > 0), stock int NOT NULL CONSTRAINT products_stock_check CHECK (stock >= 0));
  CREATE TABLE orders (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, user_id bigint NOT NULL,
    status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'paid', 'cancelled')), total_cents bigint NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
  CREATE INDEX orders_user_id_idx ON orders (user_id, id DESC);
  CREATE TABLE order_items (order_id bigint REFERENCES orders ON DELETE CASCADE, product_id bigint REFERENCES products,
    name text NOT NULL, unit_cents int NOT NULL, quantity int NOT NULL CHECK (quantity > 0), PRIMARY KEY (order_id, product_id));
  CREATE INDEX order_items_product_id_idx ON order_items (product_id);
  CREATE TABLE idempotency_keys (user_id bigint, key text, hash text NOT NULL, order_id bigint REFERENCES orders ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, key));`;

// ───── errors.js
class ApiError extends Error {
  constructor(status, code, extra = {}) { super(code); Object.assign(this, { status, code, extra }); }
}

// ───── db.js
async function inTransaction(pool, work) {
  const tx = await pool.connect();
  try { await tx.query("BEGIN"); const r = await work(tx); await tx.query("COMMIT"); return r; }
  catch (e) { await tx.query("ROLLBACK").catch(() => {}); throw e; }
  finally { tx.release(); }
}

// ───── products/repository.js
const products = (db) => ({
  list: async (after, limit) => (await db.query(`SELECT id, name, price_cents, stock > 0 AS available FROM products WHERE id > $1 ORDER BY id LIMIT $2`, [after, limit])).rows,
  create: async (p) => (await db.query(`INSERT INTO products (name, price_cents, stock) VALUES ($1, $2, $3) RETURNING id, name, price_cents, stock`, [p.name, p.price_cents, p.stock])).rows[0],
});

// ───── orders/service.js
const orderService = (pool) => ({
  place: (userId, items, key) => inTransaction(pool, async (tx) => {
    const sorted = items.toSorted((a, b) => a.product_id - b.product_id);                 // same order of locks: no deadlock
    const hash = createHash("sha256").update(JSON.stringify(sorted)).digest("hex");
    const first = await tx.query(`INSERT INTO idempotency_keys (user_id, key, hash) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [userId, key, hash]);
    if (!first.rowCount) {                                                                // we have seen this key
      const { rows: [old] } = await tx.query(`SELECT hash, order_id FROM idempotency_keys WHERE user_id = $1 AND key = $2`, [userId, key]);
      if (old.hash !== hash) throw new ApiError(422, "key_used_for_other_request");
      return { order: await find(tx, userId, old.order_id), replayed: true };
    }
    const lines = [];
    for (const { product_id, quantity } of sorted) {
      const { rows: [p] } = await tx.query(`UPDATE products SET stock = stock - $2 WHERE id = $1 AND stock >= $2 RETURNING id, name, price_cents`, [product_id, quantity]);
      if (!p) throw new ApiError(409, "out_of_stock", { product_id });                    // everything is rolled back
      lines.push({ ...p, quantity });
    }
    const total = lines.reduce((s, l) => s + l.price_cents * l.quantity, 0);
    const { rows: [{ id }] } = await tx.query(`INSERT INTO orders (user_id, total_cents) VALUES ($1, $2) RETURNING id`, [userId, total]);
    await tx.query(`INSERT INTO order_items SELECT $1, * FROM unnest($2::bigint[], $3::text[], $4::int[], $5::int[])`,
      [id, lines.map((l) => l.id), lines.map((l) => l.name), lines.map((l) => l.price_cents), lines.map((l) => l.quantity)]);
    await tx.query(`UPDATE idempotency_keys SET order_id = $3 WHERE user_id = $1 AND key = $2`, [userId, key, id]);
    return { order: await find(tx, userId, id), replayed: false };
  }),
  find: (userId, id) => find(pool, userId, id),
  cancel: (userId, id) => inTransaction(pool, async (tx) => {
    const { rowCount } = await tx.query(`UPDATE orders SET status = 'cancelled' WHERE id = $1 AND user_id = $2 AND status = 'new'`, [id, userId]);
    const order = await find(tx, userId, id);                                             // 404 if foreign
    if (!rowCount) throw new ApiError(409, "cannot_cancel", { status_now: order.status });
    await tx.query(`UPDATE products p SET stock = stock + i.quantity FROM order_items i WHERE i.order_id = $1 AND p.id = i.product_id`, [id]);
    return order;
  }),
});
async function find(db, userId, id) {
  const { rows: [order] } = await db.query(`SELECT o.id, o.status, o.total_cents::int, (SELECT json_agg(json_build_object('name', name, 'quantity', quantity) ORDER BY product_id)
    FROM order_items WHERE order_id = o.id) AS items FROM orders o WHERE o.id = $1 AND o.user_id = $2`, [id, userId]);
  if (!order) throw new ApiError(404, "order_not_found");
  return order;
}

// ───── middleware/*.js
const TOKENS = { "ana-token": { id: 1, role: "customer" }, "bo-token": { id: 2, role: "customer" }, "admin-token": { id: 9, role: "admin" } };     // chapter 11: real tokens
const user = (req, res, next) => { req.user = TOKENS[req.get("Authorization")?.replace("Bearer ", "")]; next(); };
const needs = (role) => (req, res, next) => next(!req.user ? new ApiError(401, "login_required") : role && req.user.role !== role ? new ApiError(403, "forbidden") : undefined);
const check = (schema, part = "body") => (req, res, next) => {
  const r = schema.safeParse(req[part]);
  if (!r.success) throw new ApiError(422, "validation_failed", { errors: r.error.issues.map((i) => ({ pointer: "/" + i.path.join("/"), detail: i.message })) });
  (req.valid ??= {})[part] = r.data; next();
};
const DB_ERRORS = { products_name_key: [409, "name_taken"] };
const problem = (e, req, res, next) => {
  if (e.constraint in DB_ERRORS) e = new ApiError(...DB_ERRORS[e.constraint]);
  const status = e.status ?? 500;
  if (status >= 500) console.error("LOG", e);
  res.status(status).type("application/problem+json").send(JSON.stringify({ status, code: status < 500 ? (e.code ?? "bad_request") : "internal", ...e.extra }));
};

// ───── app.js
const Id = z.object({ id: z.coerce.number().int().positive() });
const Page = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20), after: z.coerce.number().int().min(0).default(0) });
const NewProduct = z.strictObject({ name: z.string().trim().min(1).max(100), price_cents: z.int().positive(), stock: z.int().min(0) });
const NewOrder = z.strictObject({ items: z.array(z.strictObject({ product_id: z.int().positive(), quantity: z.int().min(1).max(99) })).min(1).max(50)
  .refine((l) => new Set(l.map((i) => i.product_id)).size === l.length, "each product only once") });

function createApp({ pool }) {
  const orders = orderService(pool), v1 = Router();
  v1.get("/products", check(Page, "query"), async (req, res) => {
    const { limit, after } = req.valid.query, rows = await products(pool).list(after, limit + 1), items = rows.slice(0, limit);
    res.set("Cache-Control", "public, max-age=30").json({ items, next: rows.length > limit ? items.at(-1).id : null });
  });
  v1.post("/products", needs("admin"), check(NewProduct), async (req, res) => res.status(201).json(await products(pool).create(req.valid.body)));
  v1.use("/orders", needs(), (req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
  v1.post("/orders", check(NewOrder), async (req, res) => {
    const key = req.get("Idempotency-Key");
    if (!key || key.length > 100) throw new ApiError(400, "idempotency_key_required");
    const { order, replayed } = await orders.place(req.user.id, req.valid.body.items, key);
    res.status(201).set({ Location: `/v1/orders/${order.id}`, "Idempotent-Replayed": String(replayed) }).json(order);
  });
  v1.get("/orders/:id", check(Id, "params"), async (req, res) => res.json(await orders.find(req.user.id, req.valid.params.id)));
  v1.post("/orders/:id/cancel", check(Id, "params"), async (req, res) => res.json(await orders.cancel(req.user.id, req.valid.params.id)));

  const app = express();
  app.use(helmet(), express.json({ limit: "50kb" }), user);
  app.get("/health/live", (req, res) => res.json({ status: "alive" }));
  app.get("/health/ready", async (req, res) => { await pool.query("SELECT 1"); res.json({ status: "ready" }); });
  app.use("/v1", v1);
  app.use(() => { throw new ApiError(404, "no_route"); });
  app.use(problem);
  return app;
}

// ───── test/shop.test.js
const schema = `shop_${process.pid}`;                                                    // an own schema, so that nothing is disturbed
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 8, options: `-c search_path=${schema}` });
await pool.query(`CREATE SCHEMA ${schema}`);
await pool.query(SCHEMA);
const api = request(createApp({ pool }));
const as = (who, method, path, body, key) => { const r = api[method](path).set("Authorization", `Bearer ${who}-token`); if (key) r.set("Idempotency-Key", key); return r.send(body); };
const show = (name, r) => console.log(name.padEnd(22), r.status, r.text.slice(0, 118));

show("new product", await as("admin", "post", "/v1/products", { name: "Tea", price_cents: 450, stock: 10 }));
show("customer may not", await as("ana", "post", "/v1/products", { name: "X", price_cents: 1, stock: 1 }));
show("name taken", await as("admin", "post", "/v1/products", { name: "Tea", price_cents: 1, stock: 1 }));
const mug = Number((await as("admin", "post", "/v1/products", { name: "Mug", price_cents: 900, stock: 1 })).body.id);
const basket = { items: [{ product_id: mug, quantity: 1 }, { product_id: 1, quantity: 2 }] };
show("order", await as("ana", "post", "/v1/orders", basket, "k1"));
const again = await as("ana", "post", "/v1/orders", basket, "k1");
console.log("same key again         ", again.status, "id", again.body.id, "replayed", again.headers["idempotent-replayed"]);
show("sold out: all rolled b.", await as("bo", "post", "/v1/orders", basket, "k2"));
show("foreign order", await as("bo", "get", `/v1/orders/${again.body.id}`));
show("cancel", await as("ana", "post", `/v1/orders/${again.body.id}/cancel`));
show("cancel twice", await as("ana", "post", `/v1/orders/${again.body.id}/cancel`));
show("list", await api.get("/v1/products?limit=1"));
const rush = await Promise.all(Array.from({ length: 30 }, (_, i) => as("bo", "post", "/v1/orders", { items: [{ product_id: 1, quantity: 1 }] }, `rush-${i}`)));
console.log("30 want 10 teas        ", Object.entries(Object.groupBy(rush, (r) => r.status)).map(([s, l]) => `${l.length} × ${s}`).join(", "),
  "| left:", (await pool.query("SELECT stock FROM products WHERE id = 1")).rows[0].stock);
await pool.query(`DROP SCHEMA ${schema} CASCADE`);
await pool.end();
```

```text
new product            201 {"id":"1","name":"Tea","price_cents":450,"stock":10}
customer may not       403 {"status":403,"code":"forbidden"}
name taken             409 {"status":409,"code":"name_taken"}
order                  201 {"id":"1","status":"new","total_cents":1800,"items":[{"name":"Tea","quantity":2},{"name":"Mug","quantity":1}]}
same key again          201 id 1 replayed true
sold out: all rolled b. 409 {"status":409,"code":"out_of_stock","product_id":3}
foreign order          404 {"status":404,"code":"order_not_found"}
cancel                 200 {"id":"1","status":"cancelled","total_cents":1800,"items":[{"name":"Tea","quantity":2},{"name":"Mug","quantity":1}]}
cancel twice           409 {"status":409,"code":"cannot_cancel","status_now":"cancelled"}
list                   200 {"items":[{"id":"1","name":"Tea","price_cents":450,"available":true}],"next":"1"}
30 want 10 teas         10 × 201, 20 × 409 | left: 0
```

## Go through it

1. **Idempotency key first**: the insert decides who is the first one. A second request with the same key **waits** at this row until the first one has finished, and then gets the finished order.
2. **Stock with a condition** in the `UPDATE`; articles sorted, so that two orders never lock in opposite directions.
3. **Name and price are copied** into the order.
4. If one article is missing, `ApiError` ends the transaction: no order, no key, no change of stock.
5. The route contains no SQL, and the service knows no status codes except in the error.
6. The mug has the ID 3, not 2: the refused product with the taken name used up number 2. Gaps in IDs are normal, so never guess an ID.
7. Mail and payment are missing on purpose: they belong into jobs **after** the commit.

## How to continue

- Real login from chapter 11, limits from chapter 2, OpenAPI from chapter 10.
- An outbox table for "order placed", and a worker for the mail.
- Split it into files, move the test to Vitest.
- Volume 3 puts it online.

## Practice

:::question Q1. What happens if two requests with the same key arrive at the same time?
**Answer:** The second one waits at the unique row until the first transaction ends. If it was successful, it gets the same order. If it was rolled back, the second one becomes the first.
:::

:::question Q2. Why is the basket sorted by product ID?
**Answer:** So that all transactions lock the rows in the same order. That prevents deadlocks.
:::

:::question Q3. Why does the cancelling return the stock in the same transaction?
**Answer:** Otherwise, after a crash in between, the order would be cancelled but the goods would remain missing.
:::

:::question Q4. Why does the test work with an own schema?
**Answer:** So that several runs do not disturb each other and everything can be deleted at the end with one command.
:::

:::question Q5. Where would you call the payment service?
**Answer:** After the commit of the order with the status `new`, outside a transaction, with an idempotency key. Then a second short transaction sets `paid`.
:::

:::exercise My orders
Add `GET /v1/orders` with a cursor (newest first).

**Solution**

```js norun
v1.get("/orders", check(z.object({ limit: z.coerce.number().int().min(1).max(100).default(20), before: z.coerce.number().int().positive().optional() }), "query"), async (req, res) => {
  const { limit, before = null } = req.valid.query;
  const { rows } = await pool.query(`SELECT id, status, total_cents::int, created_at FROM orders
    WHERE user_id = $1 AND ($2::bigint IS NULL OR id < $2) ORDER BY id DESC LIMIT $3`, [req.user.id, before, limit + 1]);
  const items = rows.slice(0, limit);
  res.json({ items, next: rows.length > limit ? items.at(-1).id : null });
});
```

The index `(user_id, id DESC)` is already there.
:::

:::exercise Clean up
Unpaid orders (`new`) should be cancelled after 30 minutes. Write the job.

**Solution**

```js norun
await inTransaction(pool, async (tx) => {
  const { rows } = await tx.query(`UPDATE orders SET status = 'cancelled' WHERE id IN (
    SELECT id FROM orders WHERE status = 'new' AND created_at < now() - interval '30 minutes'
    ORDER BY id LIMIT 100 FOR UPDATE SKIP LOCKED) RETURNING id`);
  await tx.query(`UPDATE products p SET stock = p.stock + i.n
    FROM (SELECT product_id, sum(quantity) AS n FROM order_items WHERE order_id = ANY($1) GROUP BY 1) i WHERE p.id = i.product_id`, [rows.map((r) => r.id)]);
});
```

The sum per product is important: an `UPDATE … FROM` changes each row only once, even if several orders contain the same product. With `SKIP LOCKED`, several workers can run side by side.
:::

:::remember
- Schema, errors, database, service, middleware, app: each with one job.
- The database decides: unique key, condition, transaction.
- All or nothing, even with 30 at the same time.
- Mail and payment after the commit.
- A test through HTTP proves that everything fits together.
:::
