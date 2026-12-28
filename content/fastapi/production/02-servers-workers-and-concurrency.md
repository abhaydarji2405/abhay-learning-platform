# Servers, Workers and Concurrency

:::goals
- Start the app correctly for production
- Explain workers, threads and the event loop
- Calculate how many workers you need
- Let the server stop without losing requests
:::

## From dev to run

```bash
fastapi dev  app/main.py                      # your computer: reload, 127.0.0.1
fastapi run  app/main.py --workers 4          # production: 0.0.0.0, no reload
uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 4      # the same, all options
```

`0.0.0.0` means: accept connections on all networks of this computer. In a container that is necessary. On a server directly on the internet, listen on `127.0.0.1` and let the proxy in front do the talking.

## Workers

:::eli10 Cash desks
One cashier can chat with several customers while they look for their purse (async). But if one customer has a full trolley (calculation), all others wait. So the supermarket opens more cash desks. Each desk has its own cashier and its own till.
:::

A **worker** is a complete process with its own memory, its own event loop and its own GIL. Four workers can calculate on four cores.

```mermaid
flowchart TD
  M["Main process: opens the port, watches"] --> W1["Worker 1: loop + 40 threads + pool"]
  M --> W2["Worker 2: loop + 40 threads + pool"]
  M --> W3["Worker 3"]
  M --> W4["Worker 4"]
```

What follows from it:

- A global variable exists **four times**. Counters, caches and WebSocket rooms do not fit together. Use Redis or the database.
- The lifespan runs four times.
- Each worker has its own connection pool: 4 workers × 10 connections = 40.
- Each needs memory: often 80 to 200 MB.

## How many?

Start with **one worker for each CPU core**, then measure. In Kubernetes or ECS: **one worker for each container**, and more containers. The platform then restarts, counts and scales them; a second manager inside the container only disturbs.

The old formula "2 × cores + 1" comes from the time of sync workers. Async workers need fewer.

```python
def capacity(workers, cpu_ms, wait_ms, limit_in_worker):
    by_cpu = workers * 1000 / cpu_ms                               # one core, one thing at a time
    by_waiting = workers * limit_in_worker * 1000 / (cpu_ms + wait_ms)
    return round(min(by_cpu, by_waiting))

print("fast queries, pool of 10  :", capacity(4, 4, 6, 10), "requests/s")
print("slow partner, pool of 10  :", capacity(4, 4, 500, 10), "requests/s")
print("slow partner, 200 at once :", capacity(4, 4, 500, 200), "requests/s")
```

```text
fast queries, pool of 10  : 1000 requests/s
slow partner, pool of 10  : 79 requests/s
slow partner, 200 at once : 1000 requests/s
```

In the first line, the processor is the limit: more workers help. In the second one, it is the waiting: more connections at the same time help, more cores do not.

## def routes and their threads

Routes with `def` run in a pool of 40 threads in each worker. If each waits 500 ms for a partner, a worker does 80 requests per second, and request 41 has to wait. You can raise the number, but the better way is `async` with an async library.

## Protect yourself against too much

A server that accepts everything gets slower and slower until nobody gets an answer. It is better to refuse some:

```bash
uvicorn app.main:app --limit-concurrency 200 --backlog 512
```

Request 201 gets a 503 at once, and the load balancer tries another server. With `Depends(…, max_concurrency=5)`, FastAPI can also protect a single expensive thing:

```python local
import asyncio
from typing import Annotated
import httpx
from fastapi import Depends, FastAPI

running = peak = 0

async def report_engine():
    global running, peak
    running += 1
    peak = max(peak, running)
    yield "engine"
    running -= 1

Engine = Annotated[str, Depends(report_engine, max_concurrency=2)]
app = FastAPI()

@app.get("/report")
async def report(engine: Engine):
    await asyncio.sleep(0.01)
    return "done"

async def main():
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app), base_url="http://t") as c:
        answers = await asyncio.gather(*(c.get("/report") for _ in range(8)))
    print([r.status_code for r in answers], "at most at once:", peak)

asyncio.run(main())
```

```text
[200, 200, 200, 200, 200, 200, 200, 200] at most at once: 2
```

## Graceful shutdown

:::eli10 Closing time
A good shop does not switch off the light at six and throw everybody out. It locks the entrance, serves the customers who are inside, and then the staff goes home.
:::

```mermaid
sequenceDiagram
  participant P as Platform
  participant L as Load balancer
  participant U as Uvicorn
  P->>L: send no new requests to this server
  P->>U: SIGTERM
  U->>U: accept nothing new
  U->>U: finish running requests, up to 30 s
  U->>U: lifespan: close the pools
  U-->>P: finished
  Note over P,U: if it takes too long: SIGKILL, everything is cut off
```

```bash
uvicorn app.main:app --timeout-graceful-shutdown 25
```

This value must be smaller than the patience of the platform (Docker: 10 s by default, Kubernetes and ECS: 30 s). The load balancer needs a few seconds to notice that a server is leaving. So wait a moment before you stop, for example with a `preStop` hook with `sleep 5` in Kubernetes.

Open streams and WebSockets never end by themselves. They are cut off after the limit, and clients must connect again.

## Memory that grows

`--limit-max-requests 10000` restarts a worker after this many requests. That hides a memory leak, so use it as a safety net and search for the reason (Python volume 3, chapter 10).

## Practice

:::question Q1. What is a worker?
**Answer:** A separate process with its own event loop, memory and connection pool. Several workers use several cores.
:::

:::question Q2. Four workers, and each has pool_size=10 and max_overflow=5. How many connections at most?
**Answer:** 4 × 15 = 60. The database has to allow them.
:::

:::question Q3. Why is a counter in a global variable wrong with several workers?
**Answer:** Each worker has its own copy and sees only its own requests.
:::

:::question Q4. The processor is at 15 %, but requests are slow. Do more cores help?
**Answer:** No. The app waits: for the database, a free connection, a partner or a thread. Find out what for.
:::

:::question Q5. What does SIGTERM mean for a server?
**Answer:** "Please stop." It accepts nothing new, finishes running requests, closes its connections, and ends. After a time limit, SIGKILL ends it by force.
:::

:::exercise Choose the number
A server has 4 cores and 8 GB of memory. A worker needs 300 MB, and the database allows this app 80 connections. How many workers, and which pool?

**Solution**

Four workers, one for each core. Memory: 4 × 300 MB = 1.2 GB, fine. Connections: 80 / 4 = 20 for each at most, but during a deployment the old and the new version run at the same time, so only half: `pool_size=5, max_overflow=5` gives 40 for one version, 80 for two.
:::

:::exercise Measure it
How would you find out how many requests per second your API can handle?

**Solution**

Use a load tool such as `k6`, `oha` or `locust` from **another** computer, against a system like production with realistic data. Raise the load step by step: 50, 100, 200 … requests per second. Watch the 95th percentile of the response time and the errors. The limit is where the time suddenly rises. At this moment look at processor, pool and database: one of them is full. For example: `oha -z 60s -q 200 https://staging.example/v1/products`.
:::

:::remember
- `fastapi run`, never `dev`, in production.
- One worker for each core, or one for each container.
- Workers share nothing: use Redis or the database.
- Refuse early with 503 instead of becoming slow for everybody.
- SIGTERM: finish what is running, then go.
:::
