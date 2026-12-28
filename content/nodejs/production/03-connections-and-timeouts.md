# Connections and Timeouts

:::goals
- Understand which connections exist in production
- Set keep-alive so that no 502 appears
- Calculate the size of the pool
- Give every wait a limit
:::

## All these connections

:::eli10 Telephone lines
A company has lines to its customers and lines to its suppliers. If all lines to a supplier are busy, the staff wait, and soon all customers wait as well. So you need enough lines, but not more than the supplier can answer, and nobody may stay on the phone for ever.
:::

```mermaid
flowchart LR
  B["10,000 browsers"] -- "keep-alive 60 s" --> LB["Load balancer"]
  LB -- "a few hundred, reused" --> N1["Node 1, pool 10"]
  LB --> N2["Node 2, pool 10"]
  N1 --> PG[("PostgreSQL, max 100")]
  N2 --> PG
  N1 -- "fetch with keep-alive" --> X["Payment service"]
```

## Incoming: keep-alive

The load balancer keeps connections to Node.js open and reuses them. Now the important rule: **Node.js must keep them open longer than the load balancer does.** Otherwise Node.js closes at the very moment when the load balancer sends a request, and the user sees a 502 from time to time.

```js norun
const server = app.listen(3000, "0.0.0.0");
server.keepAliveTimeout = 65_000;      // load balancer: 60 s
server.headersTimeout = 66_000;        // a bit more
server.requestTimeout = 30_000;        // the whole request must have arrived by then
server.maxRequestsPerSocket = 0;       // unlimited
```

```js
import { createServer } from "node:http";
const server = createServer();
console.log({ keepAlive: server.keepAliveTimeout, headers: server.headersTimeout, request: server.requestTimeout, timeout: server.timeout });
```

```text
{ keepAlive: 5000, headers: 60000, request: 300000, timeout: 0 }
```

The default for keep-alive is only a few seconds, which is right for direct access but too short behind an AWS load balancer (60 s idle timeout).

`headersTimeout` and `requestTimeout` protect against attackers who send their request extremely slowly (*Slowloris*).

## Outgoing: fetch

`fetch` reuses connections by itself. But by default, it waits for a very long time. So always:

```js
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";

let calls = 0;
const service = createServer(async (req, res) => { if (++calls < 3) { res.writeHead(503).end(); return; } if (req.url === "/slow") await sleep(500); res.end("paid"); }).listen(0);
await new Promise((ok) => service.on("listening", ok));
const base = `http://localhost:${service.address().port}`;

async function call(url, { timeout = 2000, tries = 3, signal, ...options } = {}) {
  for (let n = 1; ; n++) {
    const limit = AbortSignal.timeout(timeout);
    try {
      const r = await fetch(url, { ...options, signal: signal ? AbortSignal.any([signal, limit]) : limit });
      if (![502, 503, 504, 429].includes(r.status) || n === tries) return r;
      await r.body?.cancel();                                           // gives the connection back
    } catch (e) {
      if (signal?.aborted || n === tries) throw e;
    }
    await sleep(Math.random() * 50 * 2 ** n);                           // wait longer and longer, by chance
  }
}

console.log(await (await call(`${base}/`)).text(), "after", calls, "calls");
try { await call(`${base}/slow`, { timeout: 50, tries: 2 }); } catch (e) { console.log(e.name); }
service.closeAllConnections(); service.close();
```

```text
paid after 3 calls
TimeoutError
```

- Repeat only if it is safe: `GET`, `PUT`, `DELETE`, or `POST` with an idempotency key.
- **Read or cancel** the body of each answer, otherwise the connection stays busy.
- Repeat only at **one** level. If three layers each repeat three times, one failure becomes 27 calls.

## The database pool

The database can only serve a limited number of connections, and each costs memory. More is not faster:

```text noout
connections = processes per server × servers × pool size     (+ workers, migrations, people)
                      4            ×    3    ×    10      = 120   → too many for max_connections = 100
```

A good start: **pool 5–10 per process**, together under 80 % of the maximum. How much throughput does that give?

```js
const pool = 10, queryMs = 5, queriesPerRequest = 3;
const perSecond = (pool * 1000) / (queryMs * queriesPerRequest);
console.log(Math.floor(perSecond), "requests per second with", pool, "connections");
console.log(Math.floor((pool * 1000) / (200 * queriesPerRequest)), "if every query needs 200 ms");
```

```text
666 requests per second with 10 connections
16 if every query needs 200 ms
```

Slow queries empty a pool, not many users. So repair the query first, then think about the size.

With very many processes (serverless, 50 containers), put **PgBouncer** or RDS Proxy in between: thousands of connections in front, a few to the database. In transaction mode, session things (`SET`, `LISTEN`, advisory locks per session) do not work.

Watch `pool.waitingCount`. If it is regularly above 0, something is wrong:

```js local
import pg from "pg";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2, connectionTimeoutMillis: 100 });
const jobs = Array.from({ length: 4 }, () => pool.query("SELECT pg_sleep(0.25)").then(() => "ok", (e) => e.message));
await new Promise((ok) => setTimeout(ok, 60));
console.log({ total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount });
console.log(await Promise.all(jobs));
await pool.end();
```

```text
{ total: 2, idle: 0, waiting: 2 }
[
  'ok',
  'ok',
  'timeout exceeded when trying to connect',
  'timeout exceeded when trying to connect'
]
```

The last two waited at most 100 ms and then got a clear error, instead of hanging for minutes. Translate that into a 503.

:::warning The deadlock with yourself
Inside a transaction (`client`), calling `pool.query` needs a **second** connection. If all ten requests do that at the same time, everybody waits for everybody. Inside a transaction, use only `client`.
:::

## A chain of limits

Each outer limit is longer than the inner one, so that the inner one can still react:

| Place | Example |
|---|---|
| Browser / app | 30 s |
| Load balancer (idle) | 60 s |
| Your request as a whole | 15 s |
| Call of a foreign service | 3 s |
| Query (`statement_timeout`) | 5 s |
| Waiting for a pool connection | 2 s |

A limit for the whole request, handed down as a signal:

```js norun
app.use((req, res, next) => {
  const gone = new AbortController();
  res.on("close", () => { if (!res.writableFinished) gone.abort(new Error("client is gone")); });
  req.signal = AbortSignal.any([gone.signal, AbortSignal.timeout(15_000)]);
  next();
});
// in the route: await call(url, { signal: req.signal })
```

## Practice

:::question Q1. Why must keep-alive in Node.js be longer than in the load balancer?
**Answer:** Otherwise Node.js closes a connection that the load balancer is just about to use, and the user gets a 502.
:::

:::question Q2. What happens to fetch without a time limit?
**Answer:** It can wait for minutes if the other side does not answer. Requests pile up, and your API hangs as well.
:::

:::question Q3. 5 servers, 4 processes each, pool 10. How many connections?
**Answer:** 200. Too many for a normal PostgreSQL with 100. Make the pool smaller or use PgBouncer.
:::

:::question Q4. Why wait a random time before repeating?
**Answer:** So that not all clients come back at the same moment and overload the service again.
:::

:::question Q5. Why is a clear error after 2 seconds better than waiting?
**Answer:** The user gets an answer, memory and connections become free, and you see the problem in the statistics.
:::

:::exercise Sporadic 502
Every few minutes, a user gets a 502. The app logs nothing. AWS load balancer in front, Node.js with default settings. Explain and repair.

**Solution**

The load balancer keeps idle connections for 60 s, Node.js by default closes much earlier. If both happen at the same moment, the request is lost, and your code never sees it. Set `keepAliveTimeout = 65_000` and `headersTimeout = 66_000`.
:::

:::exercise Circuit breaker
Write a function that no longer calls a service for 10 seconds after 3 failures in a row.

**Solution**

```js
function breaker(work, { failures = 3, pause = 10_000, now = Date.now } = {}) {
  let count = 0, until = 0;
  return async (...args) => {
    if (now() < until) throw new Error("circuit open");
    try { const r = await work(...args); count = 0; return r; }
    catch (e) { if (++count >= failures) until = now() + pause; throw e; }
  };
}

let time = 0, healthy = false;
const pay = breaker(async () => { if (!healthy) throw new Error("down"); return "paid"; }, { now: () => time });
for (let i = 0; i < 4; i++) await pay().catch((e) => console.log(e.message));
healthy = true; time = 10_001;
console.log(await pay());
```

```text
down
down
down
circuit open
paid
```

After the pause, one attempt gets through. If it works, everything is normal again; if not, the next pause begins at once. The package `opossum` does this with statistics.
:::

:::remember
- Keep-alive: Node.js longer than the load balancer (65 s / 60 s).
- Every wait has a limit, from the inside to the outside longer.
- Repeat only safe calls, with growing random pauses, at one level.
- Pool × processes × servers < `max_connections`.
- In transactions use only `client`.
:::
