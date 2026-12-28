# PostgreSQL with pg

:::goals
- Connect with a pool and run safe queries
- Write transactions correctly
- Turn database errors into useful answers
- Know the traps with numbers and dates
:::

## Pool and first query

:::eli10 The bicycle stand
In front of the library, there is a stand with ten bicycles. Whoever needs one takes it, rides, and puts it back. Nobody buys a new bicycle for each trip. The pool is this stand with connections to the database.
:::

```bash
npm install pg
```

```js local
import pg from "pg";

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,          // postgres://user:password@host:5432/shop
  max: 10,
  connectionTimeoutMillis: 5_000,                      // waiting for a free connection
  idleTimeoutMillis: 30_000,
  maxLifetimeSeconds: 1800,
  statement_timeout: 10_000,
  application_name: "shop-api",
});
pool.on("error", (e) => console.error("idle connection failed:", e.message));       // do not forget!

const { rows, rowCount } = await pool.query("SELECT $1::int + $2::int AS sum", [40, 2]);
console.log(rows, rowCount);
await pool.end();
```

```text
[ { sum: 42 } ] 1
```

**One** pool per process, created in `db.js` and handed to everybody. Without the `error` listener, your program ends when the database closes an idle connection.

## Values are always parameters

```js norun
await pool.query("SELECT * FROM users WHERE email = $1", [email]);          // right
await pool.query(`SELECT * FROM users WHERE email = '${email}'`);           // SQL injection!
```

Lists: `WHERE id = ANY($1)` with `[[1, 2, 3]]`. `IN ($1)` does not work with a list. Names of columns cannot be parameters; take them from a fixed list.

## A repository

```js local
import pg from "pg";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });       // max 1 only because of the temporary table
await pool.query(`CREATE TEMP TABLE products (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL UNIQUE,
  price_cents int NOT NULL CHECK (price_cents > 0), stock int NOT NULL DEFAULT 0 CHECK (stock >= 0), created_at timestamptz NOT NULL DEFAULT now())`);

const COLUMNS = `id, name, price_cents AS "priceCents", stock`;
const createProductRepo = (db) => ({
  async find(id) { return (await db.query(`SELECT ${COLUMNS} FROM products WHERE id = $1`, [id])).rows[0] ?? null; },
  async create({ name, priceCents }) {
    return (await db.query(`INSERT INTO products (name, price_cents) VALUES ($1, $2) RETURNING ${COLUMNS}`, [name, priceCents])).rows[0];
  },
  async createMany(list) {                                          // ONE query for many rows
    const { rowCount } = await db.query(`INSERT INTO products (name, price_cents) SELECT * FROM unnest($1::text[], $2::int[])`,
      [list.map((p) => p.name), list.map((p) => p.priceCents)]);
    return rowCount;
  },
  async update(id, changes) {                                       // only fields that were sent
    const allowed = { name: "name", priceCents: "price_cents", stock: "stock" };
    const fields = Object.keys(changes).filter((k) => Object.hasOwn(allowed, k));
    if (!fields.length) return this.find(id);
    const set = fields.map((k, i) => `${allowed[k]} = $${i + 2}`).join(", ");
    return (await db.query(`UPDATE products SET ${set} WHERE id = $1 RETURNING ${COLUMNS}`, [id, ...fields.map((k) => changes[k])])).rows[0] ?? null;
  },
  async list({ after = 0, limit = 20 } = {}) {
    const { rows } = await db.query(`SELECT ${COLUMNS} FROM products WHERE id > $1 ORDER BY id LIMIT $2`, [after, limit + 1]);
    return { items: rows.slice(0, limit), next: rows.length > limit ? rows[limit - 1].id : null };
  },
});

const repo = createProductRepo(pool);
console.log(await repo.create({ name: "tea", priceCents: 450 }));
console.log(await repo.createMany([{ name: "mug", priceCents: 900 }, { name: "pot", priceCents: 2500 }]), "more");
console.log(await repo.update(1, { stock: 5, hacker: "x" }), await repo.find(99));
console.log(await repo.list({ limit: 2 }));
await pool.end();
```

```text
{ id: '1', name: 'tea', priceCents: 450, stock: 0 }
2 more
{ id: '1', name: 'tea', priceCents: 450, stock: 5 } null
{
  items: [
    { id: '1', name: 'tea', priceCents: 450, stock: 5 },
    { id: '2', name: 'mug', priceCents: 900, stock: 0 }
  ],
  next: '2'
}
```

:::note Why is the ID a text?
`bigint` can be bigger than JavaScript's exact numbers. So `pg` returns it as text, and the same goes for `numeric`. For IDs, that is good. For counts, write `count(*)::int`.
:::

## Transactions

All commands of a transaction must run over **the same** connection. So borrow one with `connect()`:

```js local
import pg from "pg";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });

async function withTransaction(pool, work, { attempts = 3 } = {}) {
  for (let n = 1; ; n++) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      if (n < attempts && ["40001", "40P01"].includes(error.code)) continue;      // conflict or deadlock: again
      throw error;
    } finally {
      client.release();                                                           // ALWAYS give it back
    }
  }
}

await pool.query("CREATE TEMP TABLE products (id int PRIMARY KEY, stock int NOT NULL); CREATE TEMP TABLE orders (id serial PRIMARY KEY, product_id int, quantity int)");
await pool.query("INSERT INTO products VALUES (1, 3)");

const order = (productId, quantity) => withTransaction(pool, async (tx) => {
  const { rows: [o] } = await tx.query("INSERT INTO orders (product_id, quantity) VALUES ($1, $2) RETURNING id", [productId, quantity]);
  const { rowCount } = await tx.query("UPDATE products SET stock = stock - $2 WHERE id = $1 AND stock >= $2", [productId, quantity]);
  if (!rowCount) throw new Error("out_of_stock");                                 // rolls back the order as well
  return o.id;
});

console.log("order", await order(1, 2));
try { await order(1, 2); } catch (e) { console.log(e.message); }
console.log((await pool.query("SELECT (SELECT stock FROM products), (SELECT count(*)::int FROM orders) AS orders")).rows[0]);
await pool.end();
```

```text
order 1
out_of_stock
{ stock: 1, orders: 1 }
```

:::warning Never pool.query("BEGIN")
`pool.query` takes **any** free connection for each command. `BEGIN` would run on one and the `UPDATE` on another. Always hand `client` (here `tx`) into the functions.
:::

And do nothing slow inside: no HTTP call, no mail.

## Translating errors

```js local
import pg from "pg";
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });          // one single connection
await db.connect();
await db.query(`CREATE TEMP TABLE users (id serial PRIMARY KEY, email text NOT NULL CONSTRAINT users_email_key UNIQUE, age int CONSTRAINT users_age_check CHECK (age >= 0))`);

const KNOWN = { users_email_key: [409, "email_taken"], users_age_check: [422, "invalid_age"] };
function translate(error) {
  if (error.constraint in KNOWN) return KNOWN[error.constraint];
  if (error.code === "23503") return [409, "still_referenced"];                 // foreign key
  if (error.code === "57014") return [503, "too_slow"];                         // statement_timeout
  if (error.code === "22P02") return [422, "invalid_value"];                    // e.g. text instead of a number
  return [500, "internal"];
}

for (const [email, age] of [["ana@example.com", 30], ["ana@example.com", 31], ["bo@example.com", -1], ["cy@example.com", "old"]])
  try { await db.query("INSERT INTO users (email, age) VALUES ($1, $2)", [email, age]); console.log("stored"); }
  catch (e) { console.log(e.code, translate(e)); }
await db.end();
```

```text
stored
23505 [ 409, 'email_taken' ]
23514 [ 422, 'invalid_age' ]
22P02 [ 422, 'invalid_value' ]
```

Do not ask first "Is the e-mail free?" and then store. In between, somebody else can be faster. Store, and translate the error.

## Large results

Millions of rows do not fit into memory. With `pg-query-stream` or `pg-cursor`, they come as a stream. `COPY` (`pg-copy-streams`) is the fastest way for imports and exports:

```js norun
import QueryStream from "pg-query-stream";
const client = await pool.connect();
try { await pipeline(client.query(new QueryStream("SELECT * FROM orders")), toCsv, res); }
finally { client.release(); }
```

## Traps

| Trap | Solution |
|---|---|
| `date` becomes a `Date` at midnight **local** time and slips by a day | `pg.types.setTypeParser(1082, (s) => s)`: keep it as text |
| `numeric` and `bigint` are text | on purpose; use cents as `int`, or convert knowingly |
| an array for `jsonb` is stored as a PostgreSQL array | `JSON.stringify(list)` |
| too many `Promise.all` queries on one `client` | they run one after the other; on `pool` they take many connections |

Another good driver: **postgres** (postgres.js) with ``sql`SELECT … WHERE id = ${id}` ``. There, the values in a tagged template automatically become parameters.

## Practice

:::question Q1. Why a pool?
**Answer:** Opening a connection is expensive. The pool keeps some open, lends them out, and limits their number.
:::

:::question Q2. Why must a transaction not run over pool.query?
**Answer:** Each call can take a different connection. `BEGIN` only applies to the one on which it was sent.
:::

:::question Q3. What happens without client.release() in finally?
**Answer:** After an error, the connection never comes back. After ten errors, the pool is empty, and everything hangs.
:::

:::question Q4. Why does pg return bigint as text?
**Answer:** Large values cannot be represented exactly as a JavaScript number.
:::

:::question Q5. How do you find out that an e-mail is already taken?
**Answer:** By the error with the code 23505 and the name of the constraint when storing, not by asking before.
:::

:::exercise N+1
```js norun
const { rows: orders } = await pool.query("SELECT * FROM orders LIMIT 50");
for (const o of orders) o.items = (await pool.query("SELECT * FROM order_items WHERE order_id = $1", [o.id])).rows;
```
Make two queries out of 51, and one.

**Solution**

```js norun
// two queries
const ids = orders.map((o) => o.id);
const { rows: items } = await pool.query("SELECT * FROM order_items WHERE order_id = ANY($1)", [ids]);
const byOrder = Map.groupBy(items, (i) => i.order_id);
for (const o of orders) o.items = byOrder.get(o.id) ?? [];

// one query
await pool.query(`SELECT o.*, coalesce(json_agg(i) FILTER (WHERE i.order_id IS NOT NULL), '[]') AS items
  FROM (SELECT * FROM orders ORDER BY id DESC LIMIT 50) o LEFT JOIN order_items i ON i.order_id = o.id
  GROUP BY o.id, o.customer_id, o.status ORDER BY o.id DESC`);
```
:::

:::exercise Protect against a hanging database
Which settings make sure that a user never waits longer than about 10 seconds?

**Solution**

`connectionTimeoutMillis: 3000` (waiting for a free connection), `statement_timeout: 5000` (the server stops the query), `query_timeout: 6000` (the client gives up if the server does not answer at all), `idle_in_transaction_session_timeout: 10000`. In addition, a time limit for the whole request. Every limit is a bit shorter than the next outer one.
:::

:::remember
- One pool per process, with an `error` listener and time limits.
- Values as `$1`; lists with `= ANY($1)`.
- Transaction: `connect`, `BEGIN`, `COMMIT`/`ROLLBACK`, `release` in `finally`.
- Translate errors by `code` and `constraint`.
- One query for many rows: `unnest`, `ANY`, `json_agg`.
:::
