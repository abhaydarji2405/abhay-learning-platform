# Structure and Configuration

:::goals
- Divide a project so that it can grow
- Separate HTTP, rules and database
- Hand in dependencies instead of importing them everywhere
- Start and stop in the right order
:::

## Three layers

:::eli10 The restaurant once more
The waiter talks to the guests. The cook knows the recipes. The storekeeper knows where everything lies. If the waiter cooked and the cook ran to the tables, there would be chaos. Each one does their own job and only talks to the neighbour.
:::

```mermaid
flowchart LR
  R["Routes: HTTP, check input, status codes"] --> S["Service: rules of the business"]
  S --> D["Repository: SQL"]
  D --> P[("Database")]
```

| Layer | Knows | Does not know |
|---|---|---|
| Route | `req`, `res`, status codes | SQL |
| Service | prices, rules, order of steps | HTTP and SQL |
| Repository | tables, SQL | HTTP and rules |

The advantage: you can test the rules without a server and without a database, and use them in a second place as well (job, command line).

For a small thing with three routes, that is too much. Begin simply, and separate when it gets confusing.

## Folders by topic

```text noout
src/
  server.js            starts and stops
  app.js               puts Express together
  config.js            checks the environment
  db.js                creates the pool
  errors.js            AppError and friends
  middleware/          request-id, validate, error-handler
  products/
    routes.js
    service.js
    repository.js
    schemas.js
  orders/
    …
test/
```

Everything about products is in one folder. If you remove the topic, you delete one folder. The opposite (`controllers/`, `services/`, `models/`) tears together what belongs together.

## Handing in instead of fetching

If `service.js` imports the database directly, a test needs a real database. If it gets it handed in, you can give it something else:

```js local
import express, { Router } from "express";
import request from "supertest";

class AppError extends Error { constructor(status, code) { super(code); Object.assign(this, { status, code }); } }

// repository.js – here in memory; the real one contains SQL
const createProductRepo = (rows = [{ id: 1, name: "tea", stock: 3 }]) => ({
  find: async (id) => rows.find((r) => r.id === id) ?? null,
  takeStock: async (id, n) => { const r = rows.find((x) => x.id === id && x.stock >= n); if (r) r.stock -= n; return Boolean(r); },
});

// service.js – only rules
const createOrderService = ({ products, mail }) => ({
  async place({ productId, quantity, email }) {
    if (!(await products.find(productId))) throw new AppError(404, "product_not_found");
    if (!(await products.takeStock(productId, quantity))) throw new AppError(409, "out_of_stock");
    await mail.send(email, "Thank you!");
    return { productId, quantity, status: "placed" };
  },
});

// routes.js – only HTTP
const createOrderRoutes = ({ orders }) => Router().post("/", async (req, res) => res.status(201).json(await orders.place(req.body)));

// app.js – everything is put together in ONE place
function createApp(deps) {
  const app = express().use(express.json());
  app.use("/orders", createOrderRoutes({ orders: createOrderService(deps) }));
  app.use((err, req, res, next) => res.status(err.status ?? 500).json({ code: err.code ?? "internal" }));
  return app;
}

const sent = [];
const app = createApp({ products: createProductRepo(), mail: { send: async (to) => sent.push(to) } });
const order = (quantity) => request(app).post("/orders").send({ productId: 1, quantity, email: "ana@example.com" });
console.log((await order(2)).body, (await order(2)).body, "mails:", sent.length);
```

```text
{ productId: 1, quantity: 2, status: 'placed' } { code: 'out_of_stock' } mails: 1
```

This is called **dependency injection**. You do not need a library, functions with parameters are enough. Notice: `createApp` does not start a server. So tests can use it without a port.

## Configuration

One file reads the environment, checks it, and exports a frozen object. No other file touches `process.env`:

```js norun
// config.js
import { z } from "zod";

const env = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(3000),
  DATABASE_URL: z.string(),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
}).parse(process.env);

export const config = Object.freeze({
  isProduction: env.NODE_ENV === "production",
  port: env.PORT, databaseUrl: env.DATABASE_URL, logLevel: env.LOG_LEVEL,
});
```

Rules (from the well-known *twelve-factor app*):

- The same program in all places, only the environment is different.
- Secrets never in the code and never in the log.
- Do not ask `if (NODE_ENV === "production")` all over the code, but use named switches: `config.sendRealMails`.

`NODE_ENV=production` matters all the same: Express caches templates and sends shorter errors, and many packages become faster.

## Starting and stopping

```js local
import { createServer } from "node:http";
import { once } from "node:events";

async function start({ log = console.log } = {}) {
  const db = { query: async () => 1, end: async () => log("4. database pool closed") };
  await db.query("SELECT 1");                                          // fail at the start, not with the first user
  log("1. database reachable");
  const server = createServer((req, res) => setTimeout(() => res.end("done"), 30)).listen(0);
  await once(server, "listening");
  log("2. server is listening");

  let stopping;
  const stop = () => (stopping ??= (async () => {
    const force = setTimeout(() => process.exit(1), 25_000).unref();   // if something hangs
    await new Promise((ok) => server.close(ok));                       // accept nothing new, wait for running ones
    log("3. all requests finished");
    await db.end();
    clearTimeout(force);
  })());
  return { stop, port: server.address().port };
}

const app = await start();
for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, app.stop);

const running = fetch(`http://localhost:${app.port}`).then((r) => r.text());
await new Promise((ok) => setTimeout(ok, 10));
process.kill(process.pid, "SIGTERM");                                   // the platform wants to stop us
console.log("   the running request still gets:", await running);
```

```text
1. database reachable
2. server is listening
   the running request still gets: done
3. all requests finished
4. database pool closed
```

First what needs others is closed, then what is needed: server before database. Volume 3 adds the load balancer to it.

## Ready-made order: NestJS

**NestJS** is a large framework that prescribes this structure, with classes, modules and decorators, similar to Angular or Spring. Good for big teams that want the same structure everywhere. The price: more to learn and more code around it. The ideas in this chapter are the same.

## Practice

:::question Q1. What does the service layer not know?
**Answer:** HTTP and SQL. It contains only the rules of the business.
:::

:::question Q2. Why does createApp not start the server?
**Answer:** So that tests can use the app without a port, and the start remains in one place.
:::

:::question Q3. What is dependency injection?
**Answer:** A function or class gets what it needs handed in, instead of importing it itself. In tests, you hand in something else.
:::

:::question Q4. Why check the database at the start?
**Answer:** A wrong password or address is noticed immediately during the deployment and not only with the first user.
:::

:::question Q5. In which order do you stop?
**Answer:** First accept nothing new, then finish running requests, then close database and other connections.
:::

:::exercise Which layer?
(a) "Orders above 50 € are free of shipping costs." (b) `ORDER BY created_at DESC`. (c) Answer with 201 and `Location`. (d) "Only the owner may cancel." (e) `limit` must be a number.

**Solution**

(a) Service. (b) Repository. (c) Route. (d) Service (or directly as a condition in the repository's query; the decision that it is so belongs to the service). (e) Route, with a schema.
:::

:::exercise Tidy up
A file `server.js` has 900 lines: routes, SQL, mails and calculations mixed. How do you go about it without breaking everything?

**Solution**

1. First write a few tests from the outside (supertest) for the most important routes. 2. Separate `createApp` and starting. 3. Move one topic into its own folder, with routes and SQL together. 4. Run the tests, deliver. 5. Only then take the SQL and the rules apart. 6. Next topic. Small steps, always working, no big rebuild.
:::

:::remember
- Route (HTTP), service (rules), repository (SQL).
- Folders by topic; begin small.
- Hand in dependencies; `createApp` without a start.
- `config.js` checks the environment once.
- Start: check the database, then listen. Stop: in reverse order.
:::
