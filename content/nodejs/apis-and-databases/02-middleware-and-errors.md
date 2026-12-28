# Middleware and Errors

:::goals
- Explain middleware and write your own
- Put things into the right order
- Handle all errors in one place
- Use the most important ready-made ones
:::

## The stations on the way

:::eli10 The airport
Before you get into the plane, you go through stations: ticket, luggage, security check. Each station can let you through or send you back. The pilot does not have to do all that himself. In Express, these stations are called middleware.
:::

```mermaid
flowchart LR
  A["Request"] --> B["Request ID"] --> C["Log"] --> D["Security headers"] --> E["Read JSON"] --> F["Login"] --> G["Route"] --> H["Answer"]
  F -. "not logged in" .-> X["401"]
  G -. "error" .-> Y["Error handler"] --> H
```

A middleware is a function with three parameters. It can look, change, answer, or pass on with `next()`:

```js local
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";

const log = [];
const requestId = (req, res, next) => {
  req.id = req.get("X-Request-ID") ?? randomUUID();
  res.set("X-Request-ID", req.id);
  next();
};
const accessLog = (req, res, next) => {
  const start = performance.now();
  res.on("finish", () => log.push(`${req.id} ${req.method} ${req.originalUrl} ${res.statusCode} fast: ${performance.now() - start < 1000}`));
  next();
};
const onlyFor = (...roles) => (req, res, next) =>              // with settings: a function that returns one
  roles.includes(req.get("X-Role")) ? next() : res.status(403).json({ code: "forbidden" });

const app = express();
app.use(requestId, accessLog);
app.get("/", (req, res) => res.json("hi"));
app.delete("/users/:id", onlyFor("admin"), (req, res) => res.sendStatus(204));

const api = request(app);
await api.get("/").set("X-Request-ID", "r1");
await api.delete("/users/3").set("X-Request-ID", "r2");
await api.delete("/users/3").set("X-Request-ID", "r3").set("X-Role", "admin");
console.log(log.join("\n"));
```

```text
r1 GET / 200 fast: true
r2 DELETE /users/3 403 fast: true
r3 DELETE /users/3 204 fast: true
```

- `app.use(fn)`: for all. `app.use("/admin", fn)`: only below this path. `app.get(path, fn, route)`: only for this route.
- Whoever neither answers nor calls `next()` lets the client hang.
- The log is only written with `finish`, when status and time are known.

## The order

The code runs from top to bottom. A good order:

```js norun
app.disable("x-powered-by");
app.set("trust proxy", 1);                    // exactly one proxy in front of us
app.use(requestId);
app.use(accessLog);
app.use(helmet());                            // security headers
app.use(cors({ origin: config.allowedOrigins, credentials: true }));
app.use(rateLimit({ … }));                    // before reading the body
app.use(express.json({ limit: "100kb" }));
app.use(session);                             // who is it?
app.use("/v1", routes);
app.use(notFound);
app.use(errorHandler);                        // the very last one
```

If `express.json()` stood after the routes, `req.body` would be empty. If the error handler were not at the end, it would miss errors.

## All errors in one place

An error handler has **four** parameters. By that, Express recognises it:

```js local
import express from "express";
import request from "supertest";

class ApiError extends Error {
  constructor(status, code, detail, extra) { super(detail); Object.assign(this, { status, code, extra }); }
}

const app = express();
app.use(express.json({ limit: "1kb" }));
app.post("/orders", async (req, res) => {
  if (req.body.quantity > 5) throw new ApiError(409, "out_of_stock", "Only 5 are left", { available: 5 });
  if (req.body.quantity === 0) null.boom;                                    // a bug
  res.status(201).json({ id: 1 });
});

app.use((req, res) => { throw new ApiError(404, "not_found", `${req.path} does not exist`); });
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);                                     // too late: break off
  let { status = 500, code = "internal", message, extra } = err;
  if (err.type === "entity.parse.failed") code = "invalid_json";
  if (err.type === "entity.too.large") code = "too_large";
  if (status >= 500) { console.log("LOG:", err.name, err.message); message = "Unexpected error"; }
  res.status(status).type("application/problem+json").send(JSON.stringify({ status, code, detail: message, ...extra }));
});

const api = request(app);
const show = async (r) => { const x = await r; console.log(x.status, x.text.slice(0, 110)); };
await show(api.post("/orders").send({ quantity: 9 }));
await show(api.post("/orders").send({ quantity: 0 }));
await show(api.post("/orders").type("json").send("{oops"));
await show(api.post("/orders").send({ text: "x".repeat(2000) }));
await show(api.get("/nothing"));
```

```text
409 {"status":409,"code":"out_of_stock","detail":"Only 5 are left","available":5}
LOG: TypeError Cannot read properties of null (reading 'boom')
500 {"status":500,"code":"internal","detail":"Unexpected error"}
400 {"status":400,"code":"invalid_json","detail":"Expected property name or '}' in JSON at position 1 (line 1 colu
413 {"status":413,"code":"too_large","detail":"request entity too large"}
404 {"status":404,"code":"not_found","detail":"/nothing does not exist"}
```

The routes only throw. They do not know how an error looks from the outside. With a bug, the client gets a general sentence, and the details stand only in the log.

:::warning Errors outside of the request
Errors in `setTimeout` or in events are **not** caught by Express, because they no longer belong to the route. They end the program. Use `await` instead of callbacks, then this does not happen.
:::

## Keeping data for the whole request

`res.locals` is an object for one request. If deeper functions (database, log) need the request ID, without passing it on through all parameters, use `AsyncLocalStorage`:

```js
import { AsyncLocalStorage } from "node:async_hooks";
import { setTimeout as sleep } from "node:timers/promises";

const context = new AsyncLocalStorage();
const log = (text) => console.log(`[${context.getStore()?.requestId ?? "-"}] ${text}`);

async function loadOrder() { await sleep(1); log("order loaded"); }        // knows nothing about the request

await Promise.all(["r1", "r2"].map((requestId) => context.run({ requestId }, async () => { log("start"); await loadOrder(); })));
log("outside");
```

```text
[r1] start
[r2] start
[r1] order loaded
[r2] order loaded
[-] outside
```

As a middleware: `app.use((req, res, next) => context.run({ requestId: req.id }, next))`.

## Ready-made ones

| Package | For |
|---|---|
| `helmet` | security headers |
| `cors` | permissions for foreign websites |
| `express-rate-limit` | limits |
| `pino-http` | access log as JSON |
| `compression` | gzip and brotli (or in the proxy) |
| `multer` | file uploads |
| `cookie-parser` | cookies |
| `express-session` | sessions |

```js local
import express from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import request from "supertest";

const app = express();
app.use(helmet());
app.use(rateLimit({ windowMs: 60_000, limit: 2, standardHeaders: "draft-8", legacyHeaders: false, validate: false }));
app.get("/", (req, res) => res.json("ok"));

const api = request(app);
for (let i = 0; i < 3; i++) {
  const r = await api.get("/");
  console.log(r.status, r.headers["x-content-type-options"], "| retry-after:", r.headers["retry-after"] ?? "-");
}
```

```text
200 nosniff | retry-after: -
200 nosniff | retry-after: -
429 nosniff | retry-after: 60
```

With several processes, the rate limit needs a common store (`rate-limit-redis`).

## Practice

:::question Q1. What can a middleware do?
**Answer:** Read and change request and response, answer itself, or pass on with `next()`.
:::

:::question Q2. How does Express recognise an error handler?
**Answer:** By the four parameters `(err, req, res, next)`. Also if you do not use one of them, it must be there.
:::

:::question Q3. Why does the error handler stand at the very end?
**Answer:** Errors go to the next error handler below. Everything that comes after it would not be covered.
:::

:::question Q4. What is AsyncLocalStorage good for?
**Answer:** Data such as the request ID are available everywhere in the same request, also after `await`, without passing them through all functions.
:::

:::question Q5. Why check res.headersSent?
**Answer:** If a part of the answer has already been sent, you can no longer change the status. Then only breaking off the connection is left.
:::

:::exercise Only JSON, please
Write a middleware that refuses POST, PUT and PATCH without `application/json` with 415.

**Solution**

```js local
import express from "express";
import request from "supertest";

const requireJson = (req, res, next) =>
  ["POST", "PUT", "PATCH"].includes(req.method) && !req.is("application/json") ? res.status(415).json({ code: "send_json" }) : next();

const app = express().use(requireJson).use(express.json());
app.post("/", (req, res) => res.json(req.body));
console.log((await request(app).post("/").send({ a: 1 })).status, (await request(app).post("/").type("text").send("a")).status);
```

```text
200 415
```

In passing, this protects against some CSRF attacks, because an HTML form cannot send `application/json`.
:::

:::exercise What is wrong here?
```js norun
app.use((err, req, res) => res.status(500).json({ error: err.stack }));
app.use("/v1", routes);
app.use(express.json());
```

**Solution**

1. Only three parameters: Express takes it for a normal middleware, and `err` is the request. 2. It stands before the routes and would not get their errors. 3. `err.stack` reveals the inside. 4. `express.json()` comes after the routes, so `req.body` is `undefined` there.
:::

:::remember
- Middleware = stations; answer or `next()`.
- Order: ID, log, headers, limits, body, login, routes, 404, errors.
- One error handler with four parameters at the end; routes only throw.
- Details into the log, a code to the client.
- `AsyncLocalStorage` carries the request ID everywhere.
:::
