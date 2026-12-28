# The Production Checklist

:::goals
- Check a Node.js API completely before the launch
- Have all production settings together in one file
- Find problems systematically
- Know how to continue after this course
:::

## Like a pilot

:::eli10 The checklist in the cockpit
A pilot has flown a thousand times. Nevertheless, she reads out the list before each flight: flaps, fuel, doors. Not because she is stupid, but because people forget things, especially when they are in a hurry.
:::

## The server file with everything

This program starts, answers, and ends politely. It brings together the settings of this volume:

```js local
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import express from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import pg from "pg";

const config = {
  port: Number(process.env.PORT ?? 0), host: process.env.HOST ?? "127.0.0.1",
  databaseUrl: process.env.DATABASE_URL, proxies: 1, noticeMs: 50, limitMs: 25_000,
};
if (!config.databaseUrl) throw new Error("DATABASE_URL is missing");                    // fail early

const log = (level, message, extra = {}) => console.log(JSON.stringify({ level, message, ...extra }));       // really: pino
const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10, connectionTimeoutMillis: 2000,
  statement_timeout: 5000, idle_in_transaction_session_timeout: 10_000, maxLifetimeSeconds: 1800, application_name: "shop-api" });
pool.on("error", (e) => log("error", "idle connection lost", { error: e.message }));

let stopping = false;
const app = express();
app.disable("x-powered-by").set("trust proxy", config.proxies);
app.get("/health/live", (req, res) => res.json({ status: "alive" }));
app.get("/health/ready", async (req, res) => {
  if (stopping) return res.status(503).json({ status: "stopping" });
  await pool.query("SELECT 1");
  res.json({ status: "ready" });
});
app.use((req, res, next) => {
  req.id = req.get("X-Request-ID") ?? randomUUID();
  res.set("X-Request-ID", req.id);
  res.on("close", () => log("info", "request", { request_id: req.id, route: req.route?.path, status: res.statusCode }));
  next();
});
app.use(helmet(), rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: "draft-8", legacyHeaders: false }), express.json({ limit: "100kb" }));
app.get("/v1/time", async (req, res) => res.json((await pool.query("SELECT 1 + 1 AS two")).rows[0]));
app.use((req, res) => res.status(404).json({ code: "no_route" }));
app.use((e, req, res, next) => {
  if (res.headersSent) return next(e);
  const status = e.status ?? 500;
  if (status >= 500) log("error", e.message, { request_id: req.id });
  res.status(status).json({ code: status >= 500 ? "internal" : "bad_request", request_id: req.id });
});

const server = app.listen(config.port, config.host, (error) => {
  if (error) { log("fatal", error.message); process.exit(1); }
  log("info", "listening");
});
Object.assign(server, { keepAliveTimeout: 65_000, headersTimeout: 66_000, requestTimeout: 30_000 });

async function shutdown(reason, code = 0) {
  if (stopping) return;
  stopping = true; process.exitCode = code;
  log("info", "stopping", { reason });
  setTimeout(() => process.exit(1), config.limitMs).unref();
  await sleep(config.noticeMs);
  await new Promise((ok) => server.close(ok));
  await pool.end();
  log("info", "stopped cleanly");
}
process.once("SIGTERM", () => shutdown("SIGTERM")).once("SIGINT", () => shutdown("SIGINT"));
process.on("uncaughtException", (e) => { log("fatal", e.message); shutdown("uncaughtException", 1); });

// ---- a small trial
await new Promise((ok) => server.once("listening", ok));
const get = (path, headers) => fetch(`http://127.0.0.1:${server.address().port}${path}`, { headers });
console.log((await get("/health/ready")).status, await (await get("/v1/time", { "X-Request-ID": "r1" })).json(), (await get("/nope", { "X-Request-ID": "r2" })).status);
process.kill(process.pid, "SIGTERM");
```

```text
{"level":"info","message":"listening"}
{"level":"info","message":"request","request_id":"r1","route":"/v1/time","status":200}
{"level":"info","message":"request","request_id":"r2","status":404}
200 { two: 2 } 404
{"level":"info","message":"stopping","reason":"SIGTERM"}
{"level":"info","message":"stopped cleanly"}
```

## The list

**Program**
- [ ] settings are checked at the start, no secrets in the code
- [ ] all inputs with a schema, all answers with selected fields
- [ ] a central error handler, `uncaughtException` ends politely
- [ ] SIGTERM: not ready → wait → close → pool
- [ ] nothing synchronous in requests; long work as a job

**Connections**
- [ ] keep-alive longer than the load balancer
- [ ] a time limit for every foreign call and every query
- [ ] pool × processes × servers below the limit of the database
- [ ] repeating only with safe calls, with random pauses

**Security**
- [ ] owner in every query, tests for "foreign user gets 404"
- [ ] HTTPS, helmet, CORS list, limits per user and login
- [ ] `npm audit` clean, not root, database not public

**Database**
- [ ] migrations in a separate step, fit the old version too
- [ ] indexes for all foreign keys and the frequent queries
- [ ] backup restored at least once

**Operation**
- [ ] logs as JSON with `request_id`, without personal data
- [ ] rate, errors, duration, event loop, pool as a picture
- [ ] alarm that reaches a person, and a page saying what to do
- [ ] at least two copies in two zones
- [ ] going back practised, takes less than five minutes

## If something is wrong

```mermaid
flowchart TD
  A{"Does the app answer /health/live?"} -- no --> B["Is it running? exit code, log, port, firewall"]
  A -- yes --> C{"Errors or slow?"}
  C -- errors --> D["Latest deployment? Then go back. Log by request_id"]
  C -- slow --> E{"Event loop delay high?"}
  E -- yes --> F["CPU profile: what blocks?"]
  E -- no --> G{"Waiting for the pool?"}
  G -- yes --> H["Slow queries, open transactions"]
  G -- no --> I["Trace: which foreign service?"]
```

| Sign | Often it is |
|---|---|
| exit code 137 | too little memory |
| `ECONNREFUSED` | service not running, wrong host or port |
| `ECONNRESET`, sporadic 502 | keep-alive too short |
| `timeout exceeded when trying to connect` | pool empty |
| `EMFILE` | too many open files or connections: something is not closed |
| `ERR_HTTP_HEADERS_SENT` | answered twice: a `return` is missing |
| memory rises for days | leak: listener, `Map`, timer |

## FastAPI and Node.js side by side

| Topic | FastAPI | Node.js |
|---|---|---|
| Server | Uvicorn | built in |
| Framework | FastAPI | Express, Fastify |
| Schemas | Pydantic | Zod, JSON Schema |
| Database | SQLAlchemy, Alembic | pg, Drizzle, Prisma |
| Jobs | Celery, ARQ | BullMQ, pg-boss |
| Tests | pytest, TestClient | Vitest, supertest |
| Processes | `--workers` | cluster, containers |
| Danger | blocking calls in `async def` | blocking calls everywhere |

The ideas are the same: schemas at the border, short transactions, limits, polite shutdown, measuring.

## How to continue

1. Put the shop API from volume 2 online, with this checklist.
2. Do the course *AWS EC2* and deploy it there.
3. Break something on purpose and find it with logs and metrics.
4. Read the Node.js documentation on `diagnostics_channel` and streams.

## Practice

:::question Q1. Why check settings at the start?
**Answer:** A missing value is noticed during the deployment and not at night, when the first user needs it.
:::

:::question Q2. Why do the health checks stand before the limits and the log?
**Answer:** The load balancer asks every few seconds. That should neither fill the log nor be refused by the limit.
:::

:::question Q3. What does ERR_HTTP_HEADERS_SENT mean?
**Answer:** The code tried to answer a second time, usually because a `return` after `res.json(…)` is missing.
:::

:::question Q4. What do you do first if the errors began right after a deployment?
**Answer:** Go back to the last version. Look for the cause in peace afterwards.
:::

:::question Q5. Which single thing would you check first in a foreign project?
**Answer:** For example: does each route with an ID check the owner, and has somebody already restored the backup? Both are often missing and cause the greatest damage.
:::

:::exercise Your own audit
Take one of your projects and go through the list. Note the three most important gaps and what they cost if they happen.

**Solution**

An example: (1) no backup tested: loss of all data, repair in half a day. (2) no time limit for the payment service: total failure if it is slow, repair in ten minutes. (3) no alarm from outside: customers tell you first, repair in ten minutes. Start with (2) and (3), because they are quick, and plan (1) for this week.
:::

:::exercise Explain it to a child
Explain "graceful shutdown", "pool" and "load balancer" with one sentence each, without technical words.

**Solution**

Shutdown: the shop closes the door, but everybody inside may still pay. Pool: ten hire bicycles in front of the library, which you give back after the trip. Load balancer: the person at the entrance who shows you the shortest queue. If you can explain it so simply, you have understood it.
:::

:::remember
- A list beats memory.
- Check settings at the start, set limits everywhere, end politely.
- With problems: first go back, then search.
- The same ideas apply in every language.
- Build, deploy, break, repair: that is how you learn it.
:::
