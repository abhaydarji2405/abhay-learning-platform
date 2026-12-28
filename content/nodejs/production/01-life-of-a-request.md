# The Life of a Request

:::goals
- Follow a request from the click to the database and back
- Know what DNS, TCP, TLS, proxy and pool do
- Measure where the time goes
- Read the errors 502, 503 and 504
:::

## One click, many stations

:::eli10 A letter to the authority
You write a letter. You look up the address (DNS). The postman rings, and somebody opens (TCP). You show each other your identity cards and speak in a secret language (TLS). The receptionist takes the letter and finds a free clerk (proxy). The clerk fetches a file from the archive (database). Then the answer goes back the same way.
:::

```mermaid
sequenceDiagram
  participant B as Browser
  participant D as DNS
  participant P as Load balancer / Nginx
  participant N as Node.js
  participant DB as PostgreSQL
  B->>D: api.shop.example?
  D-->>B: 203.0.113.10
  B->>P: TCP handshake, TLS handshake
  B->>P: GET /v1/orders/7
  P->>N: GET /v1/orders/7 (over an open connection)
  N->>N: middleware, login, validation
  N->>DB: SELECT … (connection from the pool)
  DB-->>N: rows
  N-->>P: 200, JSON
  P-->>B: 200, compressed, encrypted
```

| Station | Typical time | When it is slow |
|---|---|---|
| DNS | 0–50 ms, then from the cache | wrong or far-away name server |
| TCP + TLS | 1–2 journeys, each 10–150 ms | user far away: use a CDN |
| Proxy | < 1 ms | overloaded |
| Node.js code | 1–5 ms | blocked event loop |
| Waiting for the pool | 0 ms | pool too small, slow queries |
| Query | 1–10 ms | missing index, N+1 |
| Transfer | depends on size | huge answers, not compressed |

## Measuring in Node.js

Every request can carry its own times. With the `Server-Timing` header, the browser shows them in its developer tools:

```js local
import express from "express";
import request from "supertest";
import { setTimeout as sleep } from "node:timers/promises";

const app = express();
app.use((req, res, next) => {
  const start = performance.now(), parts = [];
  req.measure = async (name, work) => {
    const t = performance.now();
    try { return await work(); } finally { parts.push(`${name};dur=${(performance.now() - t).toFixed(0)}`); }
  };
  const { writeHead } = res;
  res.writeHead = function (...args) {                             // last moment before the headers go out
    res.setHeader("Server-Timing", [...parts, `total;dur=${(performance.now() - start).toFixed(0)}`].join(", "));
    return writeHead.apply(this, args);
  };
  next();
});
app.get("/orders/7", async (req, res) => {
  await req.measure("auth", () => sleep(5));
  const order = await req.measure("db", async () => { await sleep(30); return { id: 7 }; });
  res.json(order);
});

const { headers } = await request(app).get("/orders/7");
const times = Object.fromEntries(headers["server-timing"].split(", ").map((p) => { const [n, d] = p.split(";dur="); return [n, Number(d)]; }));
console.log(Object.keys(times), "db is the slowest part:", times.db > times.auth, "| sum fits:", times.total >= times.auth + times.db - 2);
```

```text
[ 'auth', 'db', 'total' ] db is the slowest part: true | sum fits: true
```

From outside, `curl` shows the times of the stations:

```bash
curl -o /dev/null -s -w 'dns %{time_namelookup}  tcp %{time_connect}  tls %{time_appconnect}  first byte %{time_starttransfer}  total %{time_total}\n' https://api.shop.example/v1/products
```

```text noout
dns 0.012  tcp 0.034  tls 0.071  first byte 0.098  total 0.099
```

The numbers count from the start. So the server needed 0.098 − 0.071 = 27 ms.

## What Node.js knows about the client

Behind a proxy, the connection comes from the proxy. The real address stands in a header:

```js local
import express from "express";
import request from "supertest";

for (const trust of [false, 1]) {
  const app = express();
  app.set("trust proxy", trust);
  app.get("/", (req, res) => res.json({ ip: req.ip, protocol: req.protocol }));
  const r = await request(app).get("/").set("X-Forwarded-For", "6.6.6.6, 198.51.100.7").set("X-Forwarded-Proto", "https");
  console.log(trust, r.body);
}
```

```text
false { ip: '127.0.0.1', protocol: 'http' }
1 { ip: '198.51.100.7', protocol: 'https' }
```

`trust proxy: 1` means: exactly **one** proxy in front of me is trustworthy. So the last address counts, `198.51.100.7`. The first one (`6.6.6.6`) can be invented by the client. With two proxies (load balancer and Nginx): `2`. Never set `true` if somebody could reach Node.js directly.

## Which station failed?

| Code | Said by | Meaning |
|---|---|---|
| **500** | your app | an unexpected error in the code |
| **502** | proxy | the app is not running, or it broke the connection |
| **503** | proxy or app | no healthy server, or overloaded on purpose |
| **504** | proxy | the app did not answer in time |
| no answer | network | DNS, firewall, server is off |

## Practice

:::question Q1. What does a client need before it can send the first HTTP request?
**Answer:** The address (DNS), a TCP connection and, for HTTPS, the TLS handshake.
:::

:::question Q2. Why is the second request faster?
**Answer:** DNS is cached and the encrypted connection is still open (keep-alive). Several journeys are saved.
:::

:::question Q3. Who sends a 502?
**Answer:** The proxy, because it got no usable answer from the app.
:::

:::question Q4. Why must you not simply trust the first address in X-Forwarded-For?
**Answer:** The client can send this header itself. Only what your own proxies have added is reliable.
:::

:::question Q5. Your code needs 5 ms, but the user waits 400 ms. Where do you look?
**Answer:** Distance (TCP, TLS), size of the answer, waiting for the pool. `curl -w` and `Server-Timing` show which part it is.
:::

:::exercise Read the numbers
`dns 0.004 tcp 0.150 tls 0.460 first byte 0.640 total 2.900`. What do you conclude?

**Solution**

TCP took 146 ms: the user is far away. TLS 310 ms: two journeys. Server: 180 ms minus one journey (~150) = ~30 ms, good. Transfer: 2.26 s: the answer is much too large or not compressed. So: pages instead of everything, compression, a CDN nearby. Making the code faster would bring nothing.
:::

:::exercise Draw your own system
Write down the stations of a request in one of your projects, with an estimate for each. Which would you measure first?

**Solution**

For example: browser → CDN → load balancer → Node.js (2 containers) → Redis → PostgreSQL. Measure from the outside first (`curl -w`), then with `Server-Timing` inside. Most often, the database is the largest part, so begin there.
:::

:::remember
- DNS → TCP → TLS → proxy → Node.js → pool → database and back.
- Measure first, with `curl -w` and `Server-Timing`.
- `trust proxy` = number of your own proxies.
- 502: app gone. 503: no healthy server. 504: too slow.
:::
