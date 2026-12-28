# Logs, Metrics and Traces

:::goals
- See from the outside what is going on inside
- Write structured logs with a request ID
- Measure requests, errors, duration and the event loop
- Build alarms that mean something
:::

## Three windows

:::eli10 The car
The dashboard shows speed and petrol: those are **metrics**. The logbook says "14:03, tank filled in Bonn": those are **logs**. The recorded route on the map shows where you lost time: that is a **trace**. You need the dashboard to notice something, the route to find the place, and the logbook to understand the reason.
:::

| | Answers | Costs |
|---|---|---|
| **Metrics** | Is something wrong? Since when? How much? | little |
| **Traces** | Where in the chain? | medium, take samples |
| **Logs** | What exactly happened? | much with a lot of traffic |

## Logs

One line of JSON per event, to the standard output. The platform collects them.

```js local
import { AsyncLocalStorage } from "node:async_hooks";
import express from "express";
import pino from "pino";
import request from "supertest";

const context = new AsyncLocalStorage();
const log = pino({
  level: process.env.LOG_LEVEL ?? "info",
  base: { service: "shop-api", version: "1.4.0" },
  timestamp: false,                                                          // only so that the example always looks the same
  formatters: { level: (label) => ({ level: label }) },
  redact: { paths: ["password", "*.password", "headers.authorization", "headers.cookie"], censor: "[hidden]" },
  mixin: () => ({ ...context.getStore() }),                                  // a copy, pino changes it; request ID in EVERY line
}, pino.destination({ sync: true }));

const app = express();
app.use((req, res, next) => {
  const store = { request_id: req.get("X-Request-ID") ?? crypto.randomUUID() };
  const start = performance.now();
  res.on("close", () => context.run(store, () => log[res.statusCode >= 500 ? "error" : "info"]({
    method: req.method, route: (req.baseUrl + (req.route?.path ?? "")) || "none", status: res.statusCode,
    aborted: !res.writableFinished || undefined, fast: performance.now() - start < 1000,
  }, "request")));
  context.run(store, next);
});
async function pay(user) { log.info({ user: user.id, customer: user }, "payment started"); }       // knows nothing about req
app.post("/orders/:id/pay", async (req, res) => { await pay({ id: 7, city: "Bonn", password: "secret" }); res.sendStatus(204); });

await request(app).post("/orders/15/pay").set("X-Request-ID", "r-81");
```

```text
{"level":"info","service":"shop-api","version":"1.4.0","request_id":"r-81","user":7,"customer":{"id":7,"city":"Bonn","password":"[hidden]"},"msg":"payment started"}
{"level":"info","service":"shop-api","version":"1.4.0","request_id":"r-81","method":"POST","route":"/orders/:id/pay","status":204,"fast":true,"msg":"request"}
```

- Both lines carry `r-81`, although `pay` knows nothing about the request. **AsyncLocalStorage** carries the value along.
- Log the **pattern** `/orders/:id/pay`, not `/orders/15/pay`. Otherwise every ID is its own group.
- Never: passwords, tokens, complete card numbers, whole bodies.
- Levels: `error` (somebody has to look), `warn` (strange), `info` (important steps), `debug` (off in production).
- pino writes quickly. `console.log` with large objects can block the event loop.

## Metrics

With `prom-client`, your app offers numbers under `/metrics`, and **Prometheus** fetches them. For APIs, four are enough to begin with (RED plus saturation):

```js norun
import client from "prom-client";
client.collectDefaultMetrics();                                   // memory, CPU, garbage collection, event loop

const duration = new client.Histogram({
  name: "http_request_duration_seconds", help: "Duration of requests",
  labelNames: ["method", "route", "status"], buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
});
new client.Gauge({ name: "db_pool_waiting", help: "Waiting for a connection", collect() { this.set(pool.waitingCount); } });

app.use((req, res, next) => {
  const end = duration.startTimer();
  res.on("close", () => end({ method: req.method, route: req.route?.path ?? "none", status: res.statusCode }));
  next();
});
```

Offer `/metrics` on a separate internal port, not publicly.

:::warning Labels with many values
Each combination of labels is a separate series. With the user ID as a label, you get millions, and the metrics system collapses. Only labels with few values.
:::

### Percentiles instead of averages

```js
const times = [...Array(97).fill(20), 1500, 1800, 2000];
const percentile = (list, p) => list.toSorted((a, b) => a - b)[Math.ceil(list.length * p) - 1];
console.log("average", times.reduce((a, b) => a + b) / times.length, "p50", percentile(times, 0.5), "p95", percentile(times, 0.95), "p99", percentile(times, 0.99));
```

```text
average 72.4 p50 20 p95 20 p99 1800
```

The average (72 ms) describes nobody. **p99 = 1800 ms** says: one of a hundred requests is terribly slow. Whoever loads 30 things per page experiences that all the time.

### The event loop

The most important number that is special to Node.js:

```js
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";

const delay = monitorEventLoopDelay({ resolution: 5 });
delay.enable();
const before = performance.eventLoopUtilization();
await sleep(50);
const end = Date.now() + 200; while (Date.now() < end);              // blocks for 200 ms
await sleep(50);
const { utilization } = performance.eventLoopUtilization(before);
console.log("longest delay over 150 ms:", delay.max / 1e6 > 150, "| busy more than half:", utilization > 0.5);
```

```text
longest delay over 150 ms: true | busy more than half: true
```

- **Delay** p99 over about 50 ms: something blocks (large JSON, regular expression, synchronous call).
- **Utilization** permanently over 0.7–0.8: time for more processes.

## Traces

**OpenTelemetry** is the common standard. It recognises Express, Fastify, `pg`, Redis and `fetch` by itself:

```js norun
// instrumentation.js – start: node --import ./instrumentation.js src/server.js
import { NodeSDK } from "@opentelemetry/sdk-node";
import { getNodeAutoInstrumentations } from "@opentelemetry/auto-instrumentations-node";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";

const sdk = new NodeSDK({ serviceName: "shop-api", traceExporter: new OTLPTraceExporter(), instrumentations: [getNodeAutoInstrumentations()] });
sdk.start();
process.once("SIGTERM", () => sdk.shutdown());
```

```text noout
POST /orders                                   240 ms
├─ middleware login                              3 ms
├─ pg SELECT products                            4 ms
├─ pg SELECT products                            4 ms     ← 25 times: N+1!
├─ …
├─ POST payments.example/charges               110 ms
└─ pg INSERT orders                              5 ms
```

The header `traceparent` carries the ID into the next service, so that you see the whole path in one picture. Tools: Grafana Tempo, Jaeger, Datadog, Honeycomb.

## Alarms

Good alarms have three properties: a **user** notices it, somebody has to do something **now**, and it says **what**.

| Good | Bad |
|---|---|
| more than 2 % 5xx over 5 minutes | CPU at 85 % |
| p95 over 1 s for 10 minutes | a single error |
| the check from outside fails twice | the backup worked |
| disk full in less than 24 hours | |
| oldest job waiting for more than 10 minutes | |

In addition, an error tracker such as **Sentry**: it groups identical errors, shows the place in the TypeScript source, and says since which version they exist.

:::tip Service level objective (SLO)
Decide what is good enough: "99.9 % of requests without 5xx per month." That leaves 43 minutes. As long as something of it is left, you may take risks. If it is used up, stability comes first.
:::

## Practice

:::question Q1. What are metrics, traces and logs for?
**Answer:** Metrics show that something is wrong, traces where, and logs exactly what happened.
:::

:::question Q2. Why the pattern of the route instead of the path?
**Answer:** Otherwise every ID creates its own series or group, and you cannot count anything together.
:::

:::question Q3. What does p95 = 300 ms say?
**Answer:** 95 of 100 requests need at most 300 ms, 5 take longer.
:::

:::question Q4. What does a high event loop delay tell you?
**Answer:** Something synchronous blocks the process. During that time, no other request is served.
:::

:::question Q5. Why is "CPU at 85 %" a bad alarm?
**Answer:** It may be completely normal, and no user notices anything. Better: slow answers or errors.
:::

:::exercise Night shift
At 3 o'clock, the alarm "8 % 5xx since 2:50" rings. In which order do you look?

**Solution**

1. Was there a deployment at 2:50? If yes, go back first and search later. 2. Which routes (metrics)? 3. Dependencies: database, Redis, payment service. 4. A trace of a failed request. 5. The logs for its `request_id`. First stop the damage, then look for the cause, and write a short report the next day.
:::

:::exercise Who logged that?
A customer complains and sends the `request_id` "r-81" from the error message. What must be in place so that this helps?

**Solution**

Every answer contains the ID (header and error body); every log line carries it (`AsyncLocalStorage`); it is passed on to other services and jobs; the logs are collected in one place and can be searched; they are kept long enough, such as 30 days.
:::

:::remember
- JSON logs with a `request_id`, without secrets.
- Rate, errors, duration as percentiles, plus pool and event loop.
- Labels with few values, patterns instead of IDs.
- OpenTelemetry shows the way through all services.
- Alarms only for what users notice.
:::
