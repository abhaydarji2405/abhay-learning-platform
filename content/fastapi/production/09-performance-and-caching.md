# Performance and Caching

:::goals
- Find the slow part of an endpoint
- Make queries fast
- Use HTTP caching with Cache-Control and ETag
- Send less data
- Run a load test
:::

## The usual suspects

:::eli10 The slow kitchen
The food takes long. Is the cook slow? Usually not. The cook runs to the shop for every single egg. Shop once with a list, and dinner is ready twice as fast.
:::

In this order, the reasons for slow APIs are almost always:

1. too many queries (N+1)
2. a query without a fitting index
3. waiting for other services, one after the other
4. waiting for a free connection or thread
5. too much data in the answer
6. your Python code (rare)

## Count the queries

```python local
import contextvars
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import StaticPool, create_engine, event, text

count = contextvars.ContextVar("queries")
engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)

@event.listens_for(engine, "before_cursor_execute")
def on_query(*args):
    if (box := count.get(None)) is not None:
        box.append(1)

app = FastAPI()

@app.middleware("http")
async def query_counter(request, call_next):
    count.set(box := [])
    response = await call_next(request)
    response.headers["X-Queries"] = str(len(box))
    return response

@app.get("/slow")
def slow():
    with engine.connect() as c:
        for n in range(25):
            c.execute(text("SELECT :n"), {"n": n})

print(TestClient(app).get("/slow").headers["x-queries"])
```

```text
25
```

In tests, check it: `assert int(r.headers["x-queries"]) <= 3`. Then an N+1 problem never comes back unnoticed.

## Slow queries

`pg_stat_statements` shows which queries take the most time in total:

```sql norun
SELECT calls, round(mean_exec_time::numeric, 1) AS ms, round(total_exec_time) AS total, query
FROM pg_stat_statements ORDER BY total_exec_time DESC LIMIT 10;
```

A query of 5 ms that runs a million times a day is more important than one of 2 seconds that runs once. Then `EXPLAIN (ANALYZE, BUFFERS)`: look for `Seq Scan` on big tables and for large differences between estimated and real rows. The Databases course has whole chapters about it.

## HTTP caching: the fastest request is none

```mermaid
flowchart LR
  B["Browser cache"] --> C["CDN near the user"] --> R["Redis"] --> D[("Database")]
```

Each station that already has the answer saves the way to the next one.

| Header | Meaning |
|---|---|
| `Cache-Control: public, max-age=300` | everybody may keep it for 5 minutes |
| `Cache-Control: private, max-age=60` | only this browser |
| `Cache-Control: no-store` | nobody keeps it: personal data |
| `s-maxage=3600` | longer for the CDN than for browsers |
| `stale-while-revalidate=60` | send the old one at once and fetch a new one in the background |
| `ETag` | fingerprint; if it is the same: 304 without a body |

```python local
import hashlib
from fastapi import FastAPI, Request, Response
from fastapi.testclient import TestClient

app = FastAPI()

def with_etag(request: Request, body: bytes, cache: str) -> Response:
    tag = f'"{hashlib.sha256(body).hexdigest()[:16]}"'
    headers = {"ETag": tag, "Cache-Control": cache}
    if request.headers.get("if-none-match") == tag:
        return Response(status_code=304, headers=headers)
    return Response(body, media_type="application/json", headers=headers)

@app.get("/catalog")
def catalog(request: Request):
    return with_etag(request, b'["tea", "mug"]', "public, max-age=60, stale-while-revalidate=30")

client = TestClient(app)
first = client.get("/catalog")
second = client.get("/catalog", headers={"If-None-Match": first.headers["etag"]})
print(first.status_code, len(first.content), "|", second.status_code, len(second.content))
```

```text
200 14 | 304 0
```

:::warning Private data and CDNs
If an answer for a logged-in user has `public`, a CDN may give Ana's data to Bo. Use `private` or `no-store` for everything that depends on the user.
:::

## Send less

- Pages with a limit instead of everything.
- Only needed fields; a short form for lists and a long one for details.
- Compression (`GZipMiddleware` or in the proxy) makes JSON five to ten times smaller.
- Pictures through a CDN, not through your API.

Pydantic writes JSON in Rust. If you return a model whose type is also the return type, FastAPI does it in one step, and a special JSON library is not needed.

## At the same time instead of one after the other

```python
import asyncio
import time

async def call(ms):
    await asyncio.sleep(ms / 1000)

async def main():
    t0 = time.perf_counter()
    for ms in (30, 40, 50):
        await call(ms)
    t1 = time.perf_counter()
    async with asyncio.TaskGroup() as g:
        for ms in (30, 40, 50):
            g.create_task(call(ms))
    t2 = time.perf_counter()
    print("one after the other > 115 ms:", t1 - t0 > 0.115, "| together < 90 ms:", t2 - t1 < 0.09)

asyncio.run(main())
```

```text
one after the other > 115 ms: True | together < 90 ms: True
```

## Prepare instead of calculating

Is the "bestseller of the month" calculated at each request? Calculate it every ten minutes in a job and store the result: in Redis, or as a *materialized view* in PostgreSQL. Reading then takes 1 ms.

## Load test

A script for **k6**:

```js norun
import http from "k6/http";
import { check } from "k6";

export const options = {
  stages: [
    { duration: "1m", target: 50 },
    { duration: "3m", target: 200 },
    { duration: "1m", target: 0 },
  ],
  thresholds: { http_req_duration: ["p(95)<300"], http_req_failed: ["rate<0.01"] },
};

export default function () {
  const r = http.get("https://staging.shop.example/v1/products?limit=20");
  check(r, { "status 200": (r) => r.status === 200 });
}
```

Test a system that is like production and has as much data. An empty database is always fast. Never test the production of others.

## Practice

:::question Q1. What is the most frequent reason for a slow endpoint?
**Answer:** Too many database queries, usually the N+1 problem. Count the queries for each request.
:::

:::question Q2. What is the difference between no-store and private?
**Answer:** `no-store`: nobody may keep the answer. `private`: the user's browser may, but not a CDN or proxy.
:::

:::question Q3. What does a 304 save?
**Answer:** The body. The client uses its copy. If the server gets the ETag from a version number, it also saves the expensive query.
:::

:::question Q4. Which query do you improve first: 5 ms × 1,000,000 or 2 s × 10?
**Answer:** The first one. In total it takes 5,000 seconds a day, the second one 20.
:::

:::question Q5. Why must a load test have realistic data?
**Answer:** With few rows, every query is fast, even without an index. Problems appear only with real amounts.
:::

:::exercise From 2 seconds to 100 ms
An overview page loads 50 orders (1 query), the customer of each (50 queries), the exchange rate from a service (300 ms), and the number of all orders (`count(*)` over 20 million rows, 900 ms). What do you do?

**Solution**

1. Load customers with a JOIN or `selectinload`: 51 queries become 1 or 2. 2. Keep the exchange rate in the cache for an hour. 3. Leave out the total, or show an estimate (`reltuples`) or "more than 1,000"; use a cursor for the pages. 4. An index for the order and the filter. What remains is two or three small queries.
:::

:::exercise Which header?
(a) A product picture whose name contains a hash. (b) `/me`. (c) A list of countries. (d) The news page.

**Solution**

(a) `public, max-age=31536000, immutable`: with a new content, the name changes. (b) `private, no-store`. (c) `public, max-age=86400`. (d) `public, max-age=30, stale-while-revalidate=300` plus an ETag.
:::

:::remember
- Measure; then look at queries, indexes, waiting and size.
- Test the number of queries.
- `Cache-Control` and `ETag` save whole requests; personal data is `private` or `no-store`.
- Do independent waits at the same time.
- Load tests need real amounts of data.
:::
