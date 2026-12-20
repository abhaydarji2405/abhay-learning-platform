# Connecting to PostgreSQL from Node.js

:::goals
- Connect to PostgreSQL from Node.js with node-postgres (`pg`), and choose between a `Client` and a `Pool`
- Write connection strings, configure SSL correctly, and keep credentials in environment variables
- Send parameterized queries and explain what `$1` does on the wire
- Handle PostgreSQL types in JavaScript safely: bigint, numeric, date, timestamptz, json
- Run transactions in code with one checked-out client, and retry serialization failures and deadlocks
- Size a connection pool, set timeouts, and shut down gracefully
- Connect from serverless and edge runtimes with poolers and the Neon serverless driver
- Recognise the same ideas in postgres.js
:::

Everything you learned so far ran inside a SQL prompt. A real product sends SQL from an API
server: an Express or Fastify route, a Next.js server action, a background worker. This
chapter is about that pipe between your Node.js code and PostgreSQL: how to open it, how to
send queries through it safely, how values change shape on the way, and how to keep it from
clogging when thousands of requests arrive.

You need Node.js 22 or newer. The examples use ES modules and TypeScript 5, but every line
works in plain JavaScript if you drop the types.

## The Pipe Between Your App and the Database

:::eli10 A phone call to the library
Your app is a person who needs facts from a big library (the database). To ask anything,
they must phone the librarian. Dialling, waiting for an answer and saying "hello, it's me,
here is my password" takes a while. If you hung up after every single question and dialled
again, you would spend most of your day dialling. So offices keep a few phone lines
**always open** and whoever needs the library grabs a free line, asks, and puts the handset
down for the next person. That set of open lines is a **connection pool**.
:::

A PostgreSQL **connection** is a TCP (or Unix socket) connection plus a dedicated server
process on the database machine. Opening one involves a TCP handshake, often a TLS
handshake, authentication (SCRAM password exchange), and PostgreSQL starting (forking) a
backend process. That costs from a few milliseconds on a local network to 50+ ms across
regions. Each open connection also uses memory on the server (several MB per backend), so
PostgreSQL allows a limited number at once (`max_connections`, default 100).

```mermaid
flowchart LR
  R1["Request 1"] --> P["Pool in your Node process"]
  R2["Request 2"] --> P
  R3["Request 3"] --> P
  P -->|"connection 1"| DB["PostgreSQL backend processes"]
  P -->|"connection 2"| DB
```

Two consequences shape everything else in this chapter:

1. **Reuse connections.** Open them once, keep them, share them between requests.
2. **Count them.** Every app instance, worker, cron job and migration runner uses some.
   Their sum must stay below `max_connections`.

## node-postgres: Client and Pool

**node-postgres** (the npm package `pg`, version 8) is the most widely used PostgreSQL
driver for Node.js. Many ORMs and query builders (Knex, Kysely, Drizzle, Prisma's driver
adapter) sit on top of it.

```bash
npm install pg
npm install --save-dev @types/pg
```

### Client: one connection

A `Client` is exactly one connection. You connect, query, and end it yourself:

```ts
import pg from "pg";

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();

const res = await client.query("SELECT id, name FROM customers ORDER BY id LIMIT 3");
console.log(res.rows);     // [{ id: 1, name: 'Asha Patel' }, ...]
console.log(res.rowCount); // 3

await client.end();
```

Use a bare `Client` for scripts that run once (a migration runner, a one-off data fix) and
for long-lived special connections (a `LISTEN` subscriber). Never create one per HTTP
request: you would pay the connection cost on every request and could open thousands at once.

### Pool: shared connections

A `Pool` keeps up to `max` connections open and lends them out:

```ts
// src/db.ts — create the pool ONCE per process and import it everywhere
import pg from "pg";

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,                          // at most 10 connections from this process
  idleTimeoutMillis: 30_000,        // close connections idle for 30 s
  connectionTimeoutMillis: 5_000,   // fail if no connection is free within 5 s
  application_name: "orders-api",   // shows up in pg_stat_activity
  statement_timeout: 10_000,        // server cancels any statement after 10 s
  idle_in_transaction_session_timeout: 30_000,
});

// An idle client can error (database restart, network blip). Without a listener,
// Node treats the 'error' event as unhandled and crashes the process.
pool.on("error", (err) => {
  console.error("Idle PostgreSQL client error", err);
});
```

For a single statement, call `pool.query()`. The pool checks out a connection, runs the
query, and returns the connection automatically:

```ts
import { pool } from "./db.js";

const { rows } = await pool.query(
  "SELECT id, status FROM orders WHERE customer_id = $1 ORDER BY ordered_at",
  [1],
);
```

:::warning pool.query is a different connection each time
`pool.query("BEGIN")`, then `pool.query("UPDATE ...")`, then `pool.query("COMMIT")` can run
on **three different connections**. The `BEGIN` opens a transaction on connection A that
nobody ever commits, the `UPDATE` autocommits on connection B, and connection A goes back to
the pool still "idle in transaction". For anything that needs the same session (transactions,
`SET`, temporary tables, session advisory locks), check out one client with
`pool.connect()`. The transaction section below shows how.
:::

### Connection strings

A connection string (a URL) packs everything into one environment variable:

```text
postgres://USER:PASSWORD@HOST:PORT/DATABASE?option=value&option=value

postgres://app:s3cret@db.internal:5432/shop
postgresql://app:s3cret@db.example.com/shop?sslmode=verify-full
postgres://app@/shop?host=/var/run/postgresql          (Unix socket)
```

Special characters in the password (`@`, `:`, `/`, `#`, `%`) must be **percent-encoded**,
or the URL parser reads them as separators. JavaScript's `URL` class shows how a driver
splits one (this runs in your browser):

```js
const password = "p@ss:w/rd#1";
const url = `postgres://app:${encodeURIComponent(password)}@db.example.com:5432/shop` +
  "?sslmode=verify-full&application_name=orders-api";

const u = new URL(url);
console.log(url);
console.log({
  user: u.username,
  password: decodeURIComponent(u.password),
  host: u.hostname,
  port: u.port,
  database: u.pathname.slice(1),
  sslmode: u.searchParams.get("sslmode"),
});
```

### Environment variables, not code

Credentials never belong in source code. Read them from the environment, and load a local
`.env` file during development with Node's built-in flag (Node 20.6+), no package needed:

```bash
# .env  (listed in .gitignore, never committed)
DATABASE_URL=postgres://app:app@localhost:5432/shop

node --env-file=.env src/server.js
```

If you pass no configuration at all, `pg` also reads the standard libpq variables `PGHOST`,
`PGPORT`, `PGUSER`, `PGPASSWORD` and `PGDATABASE`, the same ones `psql` uses. In
production, inject variables from your platform's secret store (chapter 10 covers secrets).

Validate configuration at start-up so a missing variable fails loudly, not on the first
request:

```ts
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
```

### SSL/TLS

Any connection that leaves a private network must be encrypted, and the client must check
the server's certificate; otherwise an attacker in the middle can read or change traffic.

```ts
import fs from "node:fs";
import pg from "pg";

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: {
    // The certificate authority that signed the server certificate,
    // e.g. your cloud provider's CA bundle downloaded at build time.
    ca: fs.readFileSync("/etc/ssl/certs/db-ca.pem", "utf8"),
    rejectUnauthorized: true, // the default when ssl is an object; never set it to false
  },
});
```

Managed providers whose certificates chain to a public CA (Neon, Supabase, many others)
work with `ssl: true` or `?sslmode=verify-full`, because Node already trusts public CAs.

:::warning `rejectUnauthorized: false` turns off the check
Many tutorials "fix" a certificate error with `ssl: { rejectUnauthorized: false }`. That
keeps the traffic encrypted but accepts **any** certificate, including an attacker's. Fix
the cause instead: provide the right `ca`, or use the hostname the certificate was issued for.
:::

:::note sslmode in node-postgres
libpq (used by `psql`) has modes such as `require` (encrypt, but do not check the
certificate) and `verify-full` (encrypt and check). Recent `pg` 8 versions treat `prefer`,
`require` and `verify-ca` in a connection string as **`verify-full`** and print a security
warning saying the meaning will change in the next major version. Write
`sslmode=verify-full` explicitly so the behaviour is clear today and after upgrades.
:::

## Parameterized Queries

:::eli10 Filling in a form
When you post a parcel, you do not write your own instructions to the postal worker in free
text; you fill in a printed form with boxes: "Name: ___ Address: ___". Whatever you write in
a box is treated as a name or an address, never as an instruction to the post office. A
parameterized query is that form: the SQL is printed once, and your values go in the boxes.
:::

Always pass values as **parameters** (`$1`, `$2`, …) with a separate array. Never glue them
into the SQL string:

```ts
// Correct: the SQL text is fixed, the value travels separately
const { rows } = await pool.query(
  "SELECT id, name FROM customers WHERE email = $1",
  [email],
);

// Wrong: user input becomes part of the SQL program (chapter 10 shows the attacks)
await pool.query(`SELECT id, name FROM customers WHERE email = '${email}'`);
```

Parameters are numbered from 1 and can be reused (`WHERE a = $1 OR b = $1`). They stand for
**values** only: you cannot use one for a table name, a column name or `ASC`/`DESC`
(chapter 10 shows the safe way to handle those).

### What happens on the wire

With parameters, `pg` uses PostgreSQL's **extended query protocol**: it sends a `Parse`
message with the SQL text (containing `$1`), then a `Bind` message with the values, then
`Execute`. The server parses the SQL **before** it sees any value, so a value can never change
the structure of the query. You can watch the same idea in plain SQL with `PREPARE` and
`EXECUTE`:

```sql
PREPARE orders_of(int) AS
  SELECT id, status, ordered_at::date AS day
  FROM orders
  WHERE customer_id = $1
  ORDER BY ordered_at;

EXECUTE orders_of(1);

SELECT name, parameter_types FROM pg_prepared_statements;
```
```text
 id |  status   |    day     
----+-----------+------------
  1 | delivered | 2025-01-05
  4 | delivered | 2025-02-02
 12 | shipped   | 2025-05-03
 24 | paid      | 2025-10-10
(4 rows)

   name    | parameter_types 
-----------+-----------------
 orders_of | {integer}
(1 row)
```

By default `pg` uses an **unnamed** prepared statement that lives only for that one query.
If you give a query a `name`, `pg` prepares it once per connection and reuses the plan:

```ts
const res = await pool.query({
  name: "orders-of-customer",
  text: "SELECT id, status FROM orders WHERE customer_id = $1",
  values: [customerId],
});
```

Named statements save parse and plan time for very hot queries, but they live on a specific
connection, which matters with transaction poolers (see the serverless section).

### Typing results in TypeScript

`query` is generic over the row type. The driver does not check it: it is a promise you make
to the compiler, so keep it honest (or validate rows with a schema library such as Zod for
data from outside your control).

```ts
type OrderRow = { id: number; status: string; ordered_at: Date };

const { rows } = await pool.query<OrderRow>(
  "SELECT id, status, ordered_at FROM orders WHERE customer_id = $1",
  [1],
);
rows[0].ordered_at.toISOString(); // typed as Date
```

## Types: What Comes Back to JavaScript

:::eli10 Money in a different country
When you travel, your money is exchanged at the border. Most coins convert cleanly. But
some do not have an exact match, so the exchange office gives you a note that says "this is
worth 9007199254740993 cents" instead of coins, because their coins cannot represent that
amount exactly. node-postgres does the same with some database types: when JavaScript has
no exact match, it hands you a **string**.
:::

PostgreSQL sends each value as text along with a type id (an **OID**). `pg` looks up a parser
for that OID. The defaults:

```sql
SELECT oid, typname
FROM pg_type
WHERE typname IN ('bool', 'int4', 'int8', 'numeric', 'text', 'json', 'jsonb',
                  'date', 'timestamp', 'timestamptz')
ORDER BY oid;
```
```text
 oid  |   typname   
------+-------------
   16 | bool
   20 | int8
   23 | int4
   25 | text
  114 | json
 1082 | date
 1114 | timestamp
 1184 | timestamptz
 1700 | numeric
 3802 | jsonb
(10 rows)
```

| PostgreSQL type | Default JS value | Why |
|---|---|---|
| `smallint`, `integer`, `real`, `double precision` | `number` | Fits exactly in a JS number |
| `bigint` (int8), e.g. `count(*)` | **`string`** | Can exceed 2^53 − 1 |
| `numeric` / `decimal`, e.g. `price`, `sum(price)` | **`string`** | Exact decimals; JS floats are not |
| `boolean` | `boolean` | |
| `text`, `varchar`, `uuid` | `string` | |
| `json`, `jsonb` | parsed object | `JSON.parse` |
| `timestamptz`, `timestamp` | `Date` | `timestamp` is read as **local** time |
| `date` | `Date` at local midnight | A common source of off-by-one-day bugs |
| arrays (`int[]`, `text[]`) | JS arrays | |

### bigint and count(*) come back as strings

`count(*)` and `sum()` of integers return `bigint`, and `sum`/`avg` of `numeric` return
`numeric`:

```sql
SELECT count(*)              AS n,          pg_typeof(count(*))   AS n_type,
       sum(stock)            AS units,      pg_typeof(sum(stock)) AS units_type,
       round(avg(price), 2)  AS avg_price,  pg_typeof(avg(price)) AS avg_type
FROM products;
```
```text
 n  | n_type | units | units_type | avg_price | avg_type 
----+--------+-------+------------+-----------+----------
 20 | bigint |  1252 | bigint     |    243.02 | numeric
(1 row)
```

So `res.rows[0].n` is the string `"20"`, and `n + 1` gives `"201"`. Why not convert to a
number automatically? Because a JavaScript `number` is a 64-bit float and loses precision
above 2^53 − 1, while `bigint` goes to 2^63 − 1. Run this in your browser:

```js
console.log(Number.MAX_SAFE_INTEGER);          // 9007199254740991
console.log(Number("9007199254740993"));       // not what the database stored
console.log(BigInt("9007199254740993"));       // exact
console.log(0.1 + 0.2);                        // floats are not exact decimals
console.log((10n ** 18n + 1n).toString());     // BigInt arithmetic stays exact
```

Your choices, per type:

```ts
import pg from "pg";

// bigint → BigInt (exact, but JSON.stringify cannot serialize BigInt without help)
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => BigInt(v));

// or bigint → number when you KNOW values stay small (ids under 2^53, counts)
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number.parseInt(v, 10));

// numeric: keep the default string and use a decimal library for money math,
// or store money as integer cents (bigint) and avoid numeric in JS altogether.

// date (no time): keep it as the plain 'YYYY-MM-DD' string instead of a Date
pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v);
```

You can also cast in SQL for one query: `SELECT count(*)::int AS n` returns a JS number.

:::warning The date that moves by a day
`date` has no time and no time zone. By default `pg` turns `'2025-03-01'` into a `Date` at
**midnight local time** of the Node process. On a server running in UTC+5:30, that instant is
`2025-02-28T18:30:00.000Z`; call `.toISOString().slice(0, 10)` and you get the wrong day.
Keep dates as strings (the parser above), or make sure every server runs with `TZ=UTC`.
:::

### timestamptz is an instant

`timestamptz` stores an absolute moment. The text the server prints depends on the session's
`TimeZone`, but the moment is the same, and `pg` parses the offset correctly into a `Date`:

```sql
SELECT ordered_at FROM orders WHERE id = 1;
SET TIME ZONE 'Asia/Kolkata';
SELECT ordered_at FROM orders WHERE id = 1;
```
```text
       ordered_at       
------------------------
 2025-01-05 10:15:00+00
(1 row)

SET

        ordered_at         
---------------------------
 2025-01-05 15:45:00+05:30
(1 row)
```

`timestamp` (without time zone) has no offset, so `pg` must guess and assumes the **Node
process's** local time zone. One more reason to use `timestamptz` everywhere (Volume 1,
chapter 6). When you send a JS `Date` as a parameter, `pg` serializes it with its UTC offset,
so it round-trips correctly into `timestamptz`.

## Transactions in Code

:::eli10 One phone line for the whole conversation
If you ring the bank to move money, you want the **same** person on the line from "take 100
from savings" to "put 100 in checking" to "done". If every sentence went to a different
clerk, one might take the money and nobody would put it back. In code, a transaction must
use one connection from `BEGIN` to `COMMIT`.
:::

The pattern: check out one client, `BEGIN`, run the statements, `COMMIT`; on any error,
`ROLLBACK`; always `release()` the client back to the pool.

```ts
import type { PoolClient } from "pg";
import { pool } from "./db.js";

export async function withTransaction<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {}); // the connection may already be broken
    throw err;
  } finally {
    client.release();
  }
}

// Usage: place an order and decrement stock atomically
const orderId = await withTransaction(async (c) => {
  const { rows } = await c.query<{ id: number }>(
    `INSERT INTO orders (customer_id, status, ordered_at)
     VALUES ($1, 'pending', now()) RETURNING id`,
    [customerId],
  );
  const upd = await c.query(
    "UPDATE products SET stock = stock - $2 WHERE id = $1 AND stock >= $2",
    [productId, quantity],
  );
  if (upd.rowCount === 0) throw new Error("Out of stock"); // → ROLLBACK
  await c.query(
    `INSERT INTO order_items (order_id, product_id, quantity, unit_price)
     SELECT $1, id, $3, price FROM products WHERE id = $2`,
    [rows[0].id, productId, quantity],
  );
  return rows[0].id;
});
```

Why is `ROLLBACK` in the `catch` block not optional? Because after any error inside a
transaction, PostgreSQL refuses every further command on that connection until the
transaction ends:

```sql
-- expect: error
BEGIN;
INSERT INTO customers (name, email, country, joined_on)
VALUES ('Copy Cat', 'asha@example.com', 'India', '2025-06-01');  -- duplicate email
SELECT count(*) FROM customers;   -- refused
ROLLBACK;
SELECT count(*) FROM customers;   -- works again
```
```text
BEGIN

ERROR:  duplicate key value violates unique constraint "customers_email_key"
DETAIL:  Key (email)=(asha@example.com) already exists.

ERROR:  current transaction is aborted, commands ignored until end of transaction block

ROLLBACK

 count 
-------
    12
(1 row)
```

If your code released that client without `ROLLBACK`, the next request to borrow it would
get "current transaction is aborted" for a query it never sent. If the connection itself is
broken, pass the error to `release(err)`: the pool then destroys that client instead of
reusing it.

:::tip Keep transactions short and free of slow calls
Never `await fetch()` to a payment provider or send an email **inside** a transaction. While
the transaction is open it holds row locks and a connection, and an "idle in transaction"
session blocks VACUUM from cleaning up. Do the slow external work before or after, and use
the outbox pattern (chapter 13) for "commit, then notify".
:::

### Reading error codes

Every PostgreSQL error carries a five-character **SQLSTATE** code. `pg` exposes it as
`err.code`, plus `err.constraint`, `err.detail`, `err.table` and more. Here is the code for a
duplicate key, caught in PL/pgSQL:

```sql
DO $$
DECLARE c text;
BEGIN
  INSERT INTO customers (name, email, country, joined_on)
  VALUES ('Copy Cat', 'asha@example.com', 'India', '2025-06-01');
EXCEPTION WHEN unique_violation THEN
  GET STACKED DIAGNOSTICS c = CONSTRAINT_NAME;
  RAISE NOTICE 'code=% constraint=%', SQLSTATE, c;
END $$;
```
```text
NOTICE:  code=23505 constraint=customers_email_key
DO
```

In the app, map well-known codes to HTTP responses and let everything else become a 500:

```ts
import pg from "pg";

try {
  await pool.query(
    "INSERT INTO customers (name, email, country, joined_on) VALUES ($1, $2, $3, $4)",
    [name, email, country, joinedOn],
  );
} catch (err) {
  if (err instanceof pg.DatabaseError) {
    if (err.code === "23505" && err.constraint === "customers_email_key") {
      return reply.code(409).send({ error: "Email already registered" });
    }
    if (err.code === "23503") return reply.code(422).send({ error: "Unknown reference" });
  }
  throw err;
}
```

| SQLSTATE | Name | Typical app response |
|---|---|---|
| `23505` | unique_violation | 409 Conflict |
| `23503` | foreign_key_violation | 422 or 409 |
| `23502` / `23514` | not_null / check violation | 422 (your validation missed it) |
| `40001` | serialization_failure | Retry the whole transaction |
| `40P01` | deadlock_detected | Retry the whole transaction |
| `57014` | query_canceled (statement_timeout) | 503 or 504, log it |
| `53300` | too_many_connections | 503, fix pool sizing |

### Retrying serialization failures and deadlocks

At `SERIALIZABLE` or `REPEATABLE READ` isolation (Volume 3, chapter 6), PostgreSQL may abort a
transaction with `40001` to protect correctness. Deadlocks (`40P01`) abort one victim. Both
are safe to retry **from the beginning**, because the failed attempt was rolled back
completely:

```ts
const RETRYABLE = new Set(["40001", "40P01"]);

export async function withRetry<T>(fn: () => Promise<T>, attempts = 5): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (!code || !RETRYABLE.has(code) || i >= attempts) throw err;
      const backoff = 2 ** i * 10 + Math.random() * 20; // 20 ms, 40 ms, 80 ms … plus jitter
      await new Promise((r) => setTimeout(r, backoff));
    }
  }
}

await withRetry(() =>
  withTransaction(async (c) => {
    await c.query("SET TRANSACTION ISOLATION LEVEL SERIALIZABLE");
    // ... reads and writes ...
  }),
);
```

Retry the **whole** transaction function, never a single statement, and keep side effects
(emails, HTTP calls) out of it so a retry cannot send them twice.

## Pool Sizing, Timeouts and Shutdown

:::eli10 How many checkout lanes?
A supermarket with one checkout lane has long queues. One with 200 lanes and 10 customers
wastes staff who stand around and get in each other's way. The right number depends on how
many customers arrive and how long each takes to pay. Pools are the same: more connections is
not automatically faster, because the database has only so many CPU cores and disks.
:::

### Counting connections

Start from the database's budget and divide it:

```text
max_connections (e.g. 100)
  − reserved for superusers and admin tools  (e.g. 5)
  − migration runner, cron jobs, BI tools     (e.g. 10)
  = 85 for application servers

8 app instances × pool max 10  = 80   ✓ fits
8 app instances × pool max 20  = 160  ✗ errors: "sorry, too many clients already"
autoscaling to 20 instances × 10 = 200 ✗ the pool size must account for the MAX instances
```

How big should one pool be? **Little's Law** says connections in use = request rate × time
each request holds a connection. If an instance serves 200 queries per second and each takes
5 ms, it keeps about 1 connection busy on average; 10 leaves plenty of headroom for bursts.
Run the numbers in your browser:

```js
function connectionsNeeded(queriesPerSecond, avgQueryMs, headroom = 3) {
  const busy = queriesPerSecond * (avgQueryMs / 1000); // Little's Law
  return { averageBusy: busy, suggestedPoolMax: Math.max(2, Math.ceil(busy * headroom)) };
}

console.log(connectionsNeeded(200, 5));    // a typical CRUD API instance
console.log(connectionsNeeded(500, 40));   // heavier queries: fix the queries first!
```

On the database side, the useful number of **actively running** queries is roughly a small
multiple of CPU cores. Hundreds of connections all running at once make PostgreSQL slower,
not faster: they fight over CPU, memory and locks. When you need many clients (lots of
instances, serverless), put a **pooler** such as PgBouncer in front so many client
connections share a few server connections (Volume 3, chapter 13).

You can see who holds connections from SQL. `application_name` is what makes this view
readable, which is why the pool sets it:

```sql
SET application_name = 'orders-api';

SELECT application_name, state, count(*) AS connections
FROM pg_stat_activity
GROUP BY application_name, state;
```
```text
 application_name | state  | connections 
------------------+--------+-------------
 orders-api       | active |           1
(1 row)
```

On a real server you will see rows such as `orders-api | idle | 9` and
`orders-api | active | 1`. A large number of `idle in transaction` rows means code is
forgetting to commit or release clients.

### Timeouts: the safety belts

| Setting | Where it acts | What it prevents |
|---|---|---|
| `connectionTimeoutMillis` | Pool (client side) | Requests waiting forever when the pool is exhausted |
| `idleTimeoutMillis` | Pool | Holding unused connections forever |
| `maxLifetimeSeconds` | Pool | Very old connections (helps after failovers, DNS changes) |
| `statement_timeout` | Server, per session | Runaway queries; server cancels with error `57014` |
| `idle_in_transaction_session_timeout` | Server | Forgotten open transactions holding locks |
| `lock_timeout` | Server | Waiting forever for a lock (essential for migrations) |
| `query_timeout` | `pg` client side | The client giving up even if the server is unreachable |

`statement_timeout` is the important one. A user-facing API rarely needs a query longer than
a few seconds; anything longer is a bug or an attack (chapter 10). You can set it in the pool
config (as above), per role in the database (`ALTER ROLE app SET statement_timeout = '5s'`),
or for one transaction with `SET LOCAL statement_timeout = '30s'` when a report legitimately
needs longer.

### Graceful shutdown

When your platform stops an instance (a deploy, a scale-down), it sends `SIGTERM` and waits a
few seconds before killing it. Use that time to finish in-flight requests and close
connections cleanly, so PostgreSQL does not log broken connections and transactions are not
cut in half:

```ts
import { createServer } from "node:http";
import { pool } from "./db.js";

const server = createServer(app).listen(3000);

async function shutdown(signal: string) {
  console.log(`${signal} received, shutting down`);
  server.close();          // stop accepting new requests; in-flight ones finish
  await pool.end();        // waits for checked-out clients to be released, then closes all
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
```

## Serverless and Edge Runtimes

:::eli10 A thousand people each dialling once
A normal office has a few phone lines always open. Serverless is like a festival where a
thousand visitors each pick up their own phone, dial the library once, ask one question and
leave. The library's switchboard has only 100 lines, so most of them hear a busy tone. The
fix is a **switchboard operator** (a pooler) who keeps a few lines open to the library and
passes the visitors' questions through them.
:::

AWS Lambda, Vercel Functions, Cloudflare Workers and similar platforms run many short-lived
copies of your code. Each copy that creates its own pool opens its own connections, and a
traffic spike can mean hundreds of copies. Three tools fix this:

**1. Create the pool outside the handler and keep it tiny.** A warm function instance reuses
module-level variables between invocations, so the connection survives:

```ts
// Lambda handler
import pg from "pg";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });

export const handler = async (event: { customerId: number }) => {
  const { rows } = await pool.query("SELECT id, status FROM orders WHERE customer_id = $1",
    [event.customerId]);
  return rows;
};
```

**2. Connect through a pooler.** PgBouncer, Supabase's Supavisor, Amazon RDS Proxy and Neon's
pooled endpoint (a hostname with `-pooler`) accept thousands of client connections and share
a small number of real ones. In **transaction mode**, a client gets a server connection only
for the duration of a transaction. That breaks session features: `SET` (use `SET LOCAL`
inside a transaction instead), session advisory locks, `LISTEN`, and temporary tables that
outlive a transaction. Named prepared statements used to break too; PgBouncer 1.21+ can track
protocol-level prepared statements when `max_prepared_statements` is set, but check your
pooler before relying on it.

**3. Use an HTTP or WebSocket driver where TCP is not available.** Edge runtimes (Cloudflare
Workers, Vercel Edge) cannot open raw TCP sockets the way `pg` expects. The **Neon serverless
driver** speaks HTTP for one-shot queries and WebSockets for sessions:

```ts
import { neon, Pool } from "@neondatabase/serverless";

// One-shot queries over HTTPS: no connection to manage, great for edge functions
const sql = neon(process.env.DATABASE_URL!);
const rows = await sql`SELECT id, status FROM orders WHERE customer_id = ${customerId}`;

// Interactive transactions need a session: the Pool speaks WebSockets, pg-compatible API
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const client = await pool.connect();
try {
  await client.query("BEGIN");
  await client.query("UPDATE products SET stock = stock - 1 WHERE id = $1", [productId]);
  await client.query("COMMIT");
} finally {
  client.release();
}
```

The tagged template ``sql`...${customerId}` `` is still parameterized: the driver sends the
interpolated values as parameters, not as text pasted into the SQL. Some platforms add
helpers that keep pools healthy between invocations (for example, Vercel's
`attachDatabasePool` from `@vercel/functions`); use them when available.

:::tip Put the database next to the functions
A query across continents costs 100+ ms of network latency, more than most queries take to
run. Deploy functions in the same region as the database, or use read replicas near users
(chapter 13). An edge function in Sydney calling a database in Virginia is slower than a
regular server in Virginia.
:::

## postgres.js in Brief

**postgres.js** (the npm package `postgres`, version 3) is a popular alternative driver with
a tagged-template API. Drizzle and many Bun/Deno projects use it.

```ts
import postgres from "postgres";

const sql = postgres(process.env.DATABASE_URL!, {
  max: 10,                 // pool size
  idle_timeout: 20,        // seconds
  connect_timeout: 10,     // seconds
  transform: postgres.camel,  // order_items.unit_price → unitPrice
  // prepare: false,       // set this behind a transaction-mode pooler
});

// Every ${value} becomes a parameter, never pasted text
const orders = await sql<{ id: number; status: string }[]>`
  SELECT id, status FROM orders WHERE customer_id = ${customerId}
`;

// Transactions: sql.begin checks out one connection, commits, or rolls back on throw
const order = await sql.begin(async (tx) => {
  const [o] = await tx`
    INSERT INTO orders (customer_id, status, ordered_at)
    VALUES (${customerId}, 'pending', now()) RETURNING id`;
  await tx`UPDATE products SET stock = stock - 1 WHERE id = ${productId}`;
  return o;
});

// Helpers for dynamic parts that are safe by construction
const columns = ["id", "name"];
await sql`SELECT ${sql(columns)} FROM customers`;      // identifiers are quoted
await sql`INSERT INTO tags ${sql({ name: "sale" })}`;  // object → (columns) VALUES (...)

await sql.end({ timeout: 5 }); // graceful shutdown
```

| | node-postgres (`pg`) | postgres.js |
|---|---|---|
| Style | `query(text, values)` | Tagged templates |
| Prepared statements | Unnamed by default, opt-in names | Prepared and cached by default |
| bigint / numeric | Strings by default | Strings by default (configurable) |
| Ecosystem | Most ORMs and tools support it | Drizzle, Bun, Deno, many newer projects |
| Transactions | `pool.connect()` + BEGIN/COMMIT | `sql.begin(async tx => …)` |

Both are excellent. Pick one per project and wrap it in a small `db` module so the rest of
your code does not care.

:::concept Streaming big results
`pool.query` loads **all** rows into memory. For exports of millions of rows, use a cursor so
rows arrive in chunks: `pg-cursor` or `pg-query-stream` with `pg`, or
``sql`...`.cursor(1000)`` in postgres.js. On the SQL side this is `DECLARE ... CURSOR` and
`FETCH 1000`, inside a transaction.
:::

## Practice

:::question Q1. What is the difference between `pool.query()` and `pool.connect()`, and when must you use the second?
**Answer:** `pool.query()` borrows any free connection for **one** statement and returns it
immediately. `pool.connect()` gives you one client to keep until you call `release()`. You
must use `connect()` whenever several statements need the **same session**: transactions
(`BEGIN` … `COMMIT`), `SET` commands, temporary tables, session advisory locks, `LISTEN`.
:::

:::question Q2. Your API returns `{ "orders": "12" }` instead of `{ "orders": 12 }` for `SELECT count(*) AS orders`. Why, and name two fixes.
**Answer:** `count(*)` returns `bigint`, and `pg` returns `bigint` as a string because it can
exceed `Number.MAX_SAFE_INTEGER`. Fixes: cast in SQL (`count(*)::int`), set a type parser for
INT8 (`Number.parseInt` when you know values are small, or `BigInt` for exactness), or convert
the specific field in code (`Number(row.orders)`).
:::

:::question Q3. What does this code do wrong?
```ts
await pool.query("BEGIN");
await pool.query("UPDATE accounts SET balance = balance - 100 WHERE id = 1");
await pool.query("UPDATE accounts SET balance = balance + 100 WHERE id = 2");
await pool.query("COMMIT");
```
**Answer:** Each `pool.query` can run on a different connection, so there is no single
transaction. The `UPDATE`s may autocommit separately (a crash between them loses 100), the
`BEGIN` may leave some connection idle in a transaction, and the `COMMIT` may hit a
connection with no transaction ("there is no transaction in progress" warning). Use one client
from `pool.connect()` and a `try/catch/finally` with `ROLLBACK` and `release()`.
:::

:::question Q4. After the block below, what does the second `SELECT count(*)` return and why does the first one fail?
```sql
-- expect: error
BEGIN;
INSERT INTO customers (name, email, country, joined_on)
VALUES ('Copy Cat', 'asha@example.com', 'India', '2025-06-01');
SELECT count(*) FROM customers;
ROLLBACK;
SELECT count(*) FROM customers;
```
**Answer:** The `INSERT` fails with a unique violation on `customers_email_key`. That puts the
transaction in the aborted state, so the first `SELECT` fails with "current transaction is
aborted, commands ignored until end of transaction block". After `ROLLBACK`, the session is
normal again and the second `SELECT` returns `12`, the original number of customers.
:::

:::question Q5. Eight instances each have `max: 25`, and PostgreSQL has `max_connections = 100`. What happens under load, and what are two ways to fix it?
**Answer:** Under load the instances try to open up to 200 connections. After about 100 (minus
reserved slots), new connection attempts fail with "sorry, too many clients already"
(`53300`), and requests error out. Fixes: lower `max` so instances × max fits the budget
(including the maximum autoscaled instance count), and/or put a pooler (PgBouncer, RDS Proxy,
Supavisor) in front so many client connections share few server connections. Raising
`max_connections` a lot is usually the wrong fix: memory per backend and contention grow.
:::

:::question Q6. Why can a `date` column read with default `pg` settings show the previous day in your API response?
**Answer:** `pg` parses `date` into a JavaScript `Date` at midnight in the Node process's
**local** time zone. If the server's zone is ahead of UTC, that instant is the previous day
in UTC, and serializing with `toISOString()` or `JSON.stringify` shows the earlier date. Keep
`date` values as strings with a type parser, or run servers with `TZ=UTC`.
:::

:::question Q7. Which settings would you change to run `pg` behind PgBouncer in transaction mode, and what features stop working?
**Answer:** Avoid session state: use `SET LOCAL` inside transactions instead of `SET`, do not
use session advisory locks, `LISTEN/NOTIFY` or temporary tables across transactions, and
avoid named prepared statements unless your PgBouncer (1.21+) has `max_prepared_statements`
configured. Keep the app pool small (the pooler does the multiplexing). With postgres.js, set
`prepare: false` unless the pooler supports prepared statements.
:::

:::question Q8. Is `rejectUnauthorized: false` a reasonable fix for "self-signed certificate in certificate chain"? What should you do instead?
**Answer:** No. It keeps encryption but accepts any certificate, so a man-in-the-middle can
impersonate the database and read credentials and data. Instead, give the driver the right
CA certificate (`ssl: { ca }`), usually the provider's published CA bundle, and connect using
the hostname on the certificate, with `sslmode=verify-full` semantics.
:::

:::exercise Write a safe transaction helper with retries
The orders team keeps hitting deadlocks when two checkouts buy the same two products in
different orders. Write `placeOrder(customerId, items)` that (a) runs in one transaction,
(b) locks product rows in a consistent order, (c) fails cleanly if stock is short, and
(d) retries deadlocks and serialization failures up to 5 times.

**Solution**

```ts
import type { PoolClient } from "pg";
import { pool } from "./db.js";

type Item = { productId: number; quantity: number };
const RETRYABLE = new Set(["40001", "40P01"]);

async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const r = await fn(c);
    await c.query("COMMIT");
    return r;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

export async function placeOrder(customerId: number, items: Item[]) {
  // Sorting by product id means every checkout locks rows in the same order: no cycles
  const sorted = [...items].sort((a, b) => a.productId - b.productId);
  for (let attempt = 1; ; attempt++) {
    try {
      return await tx(async (c) => {
        const ids = sorted.map((i) => i.productId);
        type P = { id: number; price: string; stock: number };
        const { rows: products } = await c.query<P>(
          "SELECT id, price, stock FROM products WHERE id = ANY($1) ORDER BY id FOR UPDATE",
          [ids],
        );
        for (const item of sorted) {
          const p = products.find((x) => x.id === item.productId);
          if (!p || p.stock < item.quantity) {
            throw new Error(`Out of stock: ${item.productId}`);
          }
        }
        const { rows } = await c.query<{ id: number }>(
          `INSERT INTO orders (customer_id, status, ordered_at)
           VALUES ($1, 'pending', now()) RETURNING id`, [customerId]);
        for (const item of sorted) {
          await c.query("UPDATE products SET stock = stock - $2 WHERE id = $1",
            [item.productId, item.quantity]);
          await c.query(
            `INSERT INTO order_items (order_id, product_id, quantity, unit_price)
             SELECT $1, id, $3, price FROM products WHERE id = $2`,
            [rows[0].id, item.productId, item.quantity]);
        }
        return rows[0].id;
      });
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (!code || !RETRYABLE.has(code) || attempt >= 5) throw e;
      await new Promise((r) => setTimeout(r, 2 ** attempt * 10 + Math.random() * 20));
    }
  }
}
```

`FOR UPDATE` with `ORDER BY id` locks the product rows in id order, which removes the cause
of the deadlock; the retry loop handles any that remain. The out-of-stock check throws a
normal error, which rolls back and is **not** retried. The database side of the lock is the
same `SELECT ... FOR UPDATE` you met in Volume 3, chapter 7.
:::

:::exercise Fix the type surprises in a report endpoint
A report endpoint runs the query below and the frontend shows `"20"` products, a total
value of `"123942.00"`, and sorts revenue as text. Rewrite the query so the driver returns
JS numbers where that is safe, and keep money exact for the frontend to format.

**Solution**

```sql
SELECT count(*)::int                       AS product_count,
       sum(stock)::int                     AS units_in_stock,
       sum(price * stock)::text            AS stock_value_exact,
       round(sum(price * stock) * 100)::bigint::text AS stock_value_cents
FROM products;
```
```text
 product_count | units_in_stock | stock_value_exact | stock_value_cents 
---------------+----------------+-------------------+-------------------
            20 |           1252 | 123942.00         | 12394200
(1 row)
```

Counts fit in `int`, so casting gives JS numbers. Money stays exact: send it as a string
(the frontend formats it with `Intl.NumberFormat`) or as integer cents. Do not cast money
to `float8` just to get a number; you would reintroduce rounding errors. If you prefer
`number` for cents, a cents value below 2^53 is exact, so `::bigint` plus an INT8 parser that
uses `Number` is fine for amounts up to about 90 trillion.
:::

:::exercise Make a Lambda function connection-safe
A Lambda function creates `new pg.Pool()` inside the handler with default settings. During a
sale, the database hits "too many clients". Rewrite it and list the infrastructure changes.

**Solution**

```ts
import pg from "pg";

// Module scope: reused across invocations of a warm instance
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL, // points at RDS Proxy / PgBouncer / -pooler
  max: 1,                         // one request at a time per Lambda instance
  idleTimeoutMillis: 60_000,
  connectionTimeoutMillis: 3_000,
  statement_timeout: 5_000,
  application_name: "checkout-lambda",
});

export const handler = async (event: { orderId: number }) => {
  const { rows } = await pool.query(
    "SELECT id, status FROM orders WHERE id = $1", [event.orderId]);
  return rows[0] ?? null;
};
```

Infrastructure: (1) route connections through a pooler in transaction mode (RDS Proxy, or
PgBouncer/Supavisor/Neon pooled endpoint); (2) cap concurrency with reserved concurrency so
instances × 1 stays within the pooler's client limit; (3) avoid session features (`SET`,
session advisory locks) or use `SET LOCAL` in transactions. The pool lives outside the
handler, so each instance opens one connection once instead of one per invocation.
:::

:::remember
- A connection is expensive (handshakes, auth, a server process); a **pool** opens a few once
  and shares them. Create one pool per process, at module level.
- `pool.query()` is for single statements; transactions need **one** client from
  `pool.connect()` with `BEGIN`, `COMMIT`, `ROLLBACK` in `catch`, and `release()` in `finally`.
- Always use parameters (`$1`); the server parses SQL before it sees values. Parameters are for
  values only, never identifiers.
- `bigint` and `numeric` arrive as **strings** on purpose; `date` arrives as a local-midnight
  `Date`. Decide per type: cast, set a parser, or keep strings.
- Keep credentials in environment variables; use `sslmode=verify-full` semantics and never
  `rejectUnauthorized: false`.
- Sum of all pools must fit under `max_connections`; use poolers for many instances and
  serverless. Set `statement_timeout`, `idle_in_transaction_session_timeout`, and
  `connectionTimeoutMillis`.
- Retry whole transactions on `40001` and `40P01`; map `23505` to 409.
- Close the pool on `SIGTERM` for clean deploys.
:::
