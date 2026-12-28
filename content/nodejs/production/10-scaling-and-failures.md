# Scaling and Failures

:::goals
- Grow from one server to many
- Know what breaks at which size
- Survive the failure of single parts
- Design with few, simple parts
:::

## From one to many

:::eli10 The lemonade stand
In summer, more and more children come. First you buy a larger jug (larger server). Then a second stand opens (several servers), and a sign shows where there is less of a queue (load balancer). But everybody fetches lemons from the same crate (database). Sooner or later, the crate is the bottleneck.
:::

```mermaid
flowchart TD
  U["Users"] --> C["CDN: pictures, scripts, public answers"]
  C --> L["Load balancer"]
  L --> A1["Node.js"]
  L --> A2["Node.js"]
  L --> A3["Node.js"]
  A1 & A2 & A3 --> R[("Redis: cache, sessions, limits")]
  A1 & A2 & A3 --> P["PgBouncer"] --> D[("PostgreSQL primary")]
  D --> S1[("Read replica")]
  D --> S2[("Standby in another zone")]
  A1 -- jobs --> Q[("Queue")] --> W["Workers"]
```

| Users at the same time | Usually enough |
|---|---|
| up to ~1,000 | one server with everything |
| ~10,000 | 2–3 app servers, managed database, Redis, CDN |
| ~100,000 | autoscaling, read replicas, workers, much caching |
| more | divide data, several regions, own teams |

The numbers are rough. A calm API with 100 requests per second does not need Kubernetes.

## Stateless

For the load balancer to send each request to any process, nobody may remember anything:

| Not in the process | But in |
|---|---|
| sessions | Redis, database |
| uploads on the disk | S3 |
| cache that must be consistent | Redis |
| timers for tasks | queue with a schedule |
| WebSocket rooms | Redis pub/sub |

Test: switch off any process at any moment. Nobody may notice anything.

## Growing automatically

Not by CPU alone: with Node.js, waiting processes need little CPU. Better: requests per process or event loop utilization. With workers: the age of the oldest job.

- At least **2** copies, in two zones.
- Grow quickly, shrink slowly.
- Set an upper limit, or the database (connections!) and the bill will burst.

## Reading from copies

Read replicas run a little behind, typically by milliseconds, sometimes seconds. Whoever has just written something wants to see it:

```js
class Router {
  #lastWrite = new Map();
  constructor({ primary, replicas, wait = 5000, now = Date.now }) { Object.assign(this, { primary, replicas, wait, now, next: 0 }); }
  write(user) { this.#lastWrite.set(user, this.now()); return this.primary; }
  read(user) {
    if (this.now() - (this.#lastWrite.get(user) ?? -Infinity) < this.wait) return this.primary;       // reads their own writing
    return this.replicas[this.next++ % this.replicas.length];
  }
}
let time = 0;
const db = new Router({ primary: "primary", replicas: ["copy1", "copy2"], now: () => time });
console.log(db.read("ana"), db.read("bo"), db.write("ana"), db.read("ana"), db.read("bo"));
time = 6000;
console.log(db.read("ana"));
```

```text
copy1 copy2 primary primary copy1
copy2
```

With several servers, the time of the last write belongs in the cookie or in Redis.

## Everything fails sometimes

| Failure | Without protection | With protection |
|---|---|---|
| foreign service slow | all requests hang | time limit, circuit breaker, substitute answer |
| Redis down | everything 500 | go on without a cache |
| one app server gone | some errors | others take over |
| database primary gone | everything down | standby takes over (30–120 s), repeat |
| flood of requests | everybody gets slow | refuse some early |
| a zone fails | all down | parts in two zones |

**Fallback**: better an incomplete page than none. If the recommendations do not answer within 300 ms, show bestsellers.

```js
import { setTimeout as sleep } from "node:timers/promises";

async function withFallback(work, limit, fallback) {
  const signal = AbortSignal.timeout(limit);
  try { return await work(signal); } catch { return typeof fallback === "function" ? fallback() : fallback; }
}
const recommendations = (ms) => (signal) => sleep(ms, ["tea for you"], { signal });
console.log(await withFallback(recommendations(10), 100, ["bestseller"]), await withFallback(recommendations(500), 100, ["bestseller"]));
```

```text
[ 'tea for you' ] [ 'bestseller' ]
```

**Refusing early** (*load shedding*): an overloaded server that accepts everything serves nobody. Better to serve 80 % well and send 503 with `Retry-After` to 20 %:

```js local
import express from "express";
import request from "supertest";
import { setTimeout as sleep } from "node:timers/promises";

let running = 0;
const limitTo = (max) => (req, res, next) => {
  if (running >= max && !req.path.startsWith("/health")) return res.status(503).set("Retry-After", "2").json({ code: "overloaded" });
  running++; res.on("close", () => running--); next();
};
const app = express();
app.use(limitTo(3));
app.get("/work", async (req, res) => { await sleep(100); res.send("ok"); });
const server = app.listen(0);
const codes = (await Promise.all(Array.from({ length: 5 }, () => request(server).get("/work")))).map((r) => r.status);
console.log(codes.toSorted(), "still running:", running);
server.close();
```

```text
[ 200, 200, 200, 503, 503 ] still running: 0
```

**Bulkheads**: separate things so that not everything sinks at once. An own small pool for reports, an own queue for mails. Then a slow report cannot take away the connections for orders.

## One service or many?

Start with a **modular monolith**: one program with clear folders per topic. Separate services only pay off with several teams or very different loads. Each cut makes function calls into network calls: slower, and able to fail.

:::note The queue as a shock absorber
If the shop writes "order placed" into a queue, mail, invoice and statistics can be down for an hour without a single order being lost. They simply catch up.
:::

## Practising failure

- Switch off a server during the day. Did anybody notice?
- Stop Redis in the test system.
- Let the database change to the standby.
- Restore a backup and take the time.

Two numbers per system: how much data may be lost at most (**RPO**), and how long may it be down (**RTO**)?

## Practice

:::question Q1. What does stateless mean?
**Answer:** A process remembers nothing that a later request needs. So any process can answer any request.
:::

:::question Q2. What usually becomes the bottleneck first?
**Answer:** The database. App servers can be added easily, but all write to the same database.
:::

:::question Q3. Why does a user not see their own change right after saving?
**Answer:** They read from a copy that is a little behind. Read from the primary for a few seconds after writing.
:::

:::question Q4. Why refuse requests although the server is still running?
**Answer:** Otherwise all become slow and nobody gets an answer. A quick 503 for a few keeps the rest healthy.
:::

:::question Q5. Why is CPU alone a bad signal for scaling Node.js?
**Answer:** Processes that wait for the database use little CPU and are nevertheless busy. Requests or event loop utilization say more.
:::

:::exercise Ticket sale
At 10 o'clock, 200,000 people want 5,000 tickets. Normally you have 50 requests per second. What do you prepare?

**Solution**

The page itself comes from the CDN; start servers beforehand (autoscaling is too slow for a jump); a waiting room that lets in, for example, 500 per minute; reserve seats with a conditional `UPDATE` or `SKIP LOCKED` for 10 minutes; payment after that, with an idempotency key; everything optional (recommendations) switched off; load test the week before; limits per user and address against bots.
:::

:::exercise Chain reaction
The payment service becomes slow (10 s instead of 0.2). Shortly afterwards, even `GET /products` no longer works. Why, and what helps?

**Solution**

Orders hold a database connection while they wait for the payment. The pool empties, and `GET /products` waits for a connection. Solutions: no foreign call inside a transaction; time limit of 3 s; circuit breaker; payment as a job; separate limits for the payment route.
:::

:::remember
- First a larger one, then several stateless ones, then relieve the database.
- Everything shared outside the process.
- Everything fails: limits, fallback, circuit breaker, bulkheads.
- Refuse early instead of collapsing.
- Practise failures before they happen.
:::
