# async def or def?

:::goals
- Know what FastAPI does with both kinds of functions
- Choose correctly for each route
- Recognise the mistake that stops the whole server
- Start tasks in the background
:::

## Two ways to serve

:::eli10 Two restaurants
In the first restaurant, one very quick waiter serves all tables and never stands still (`async def`). In the second, there are forty waiters, and each stays with one table until everything is done (`def`). Both work. It gets bad only if the one quick waiter sits down for a chat: then the whole restaurant stands still.
:::

```mermaid
flowchart TD
  R["Request"] --> Q{"How is the route written?"}
  Q -- async def --> L["runs directly in the event loop"]
  Q -- def --> T["runs in one of 40 threads"]
  L --> W["await: the loop serves others in the meantime"]
  T --> X["may block: only this thread waits"]
```

So both are fine, if you follow one rule:

| Your code does this | Write |
|---|---|
| only libraries with `await` (asyncpg, httpx.AsyncClient, redis.asyncio) | `async def` |
| libraries that block (psycopg without async, requests, boto3) | `def` |
| only a little calculation | either |
| both at once | `async def`, and the blocking part with `run_in_threadpool` |

**If you are not sure, write `def`.** It is never catastrophic.

## See the difference

```python local
import asyncio
import time
import httpx
from fastapi import FastAPI

app = FastAPI()

@app.get("/good-async")
async def good_async():
    await asyncio.sleep(0.1)

@app.get("/good-def")
def good_def():
    time.sleep(0.1)

@app.get("/bad")
async def bad():
    time.sleep(0.1)               # blocks the only thread

async def main():
    transport = httpx.ASGITransport(app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        for url in ["/good-async", "/good-def", "/bad"]:
            start = time.perf_counter()
            await asyncio.gather(*(client.get(url) for _ in range(5)))
            print(f"{url:<12} 5 requests in about {time.perf_counter() - start:.1f} s")

asyncio.run(main())
```

```text
/good-async  5 requests in about 0.1 s
/good-def    5 requests in about 0.1 s
/bad         5 requests in about 0.5 s
```

With `/bad`, five users wait one after the other. With 200 users, the last one waits 20 seconds, and `/health` does not answer either, so that the server looks dead.

:::warning Hidden blockers
`requests.get`, `time.sleep`, normal `open().read()` for big files, `subprocess.run`, password hashing (100 ms of pure calculation!), pandas, resizing pictures. None of them belongs directly into an `async def`.
:::

## Mix both

```python local
import time
import threading
from fastapi import FastAPI
from fastapi.concurrency import run_in_threadpool
from fastapi.testclient import TestClient

def old_library(n):
    time.sleep(0.01)
    return n * 2, threading.current_thread() is threading.main_thread()

app = FastAPI()

@app.get("/")
async def home():
    value, in_main = await run_in_threadpool(old_library, 21)
    return {"value": value, "in_main_thread": in_main}

print(TestClient(app).get("/").json())
```

```text
{'value': 42, 'in_main_thread': False}
```

The pool has 40 threads for each process. If all are busy, the next request waits. For slow things such as reports, a queue with workers is the better place (volume 2).

## Several things at the same time

A page needs profile, orders and weather. With async, ask for all of them together:

```python local
import asyncio
import time
from fastapi import FastAPI
from fastapi.testclient import TestClient

async def load(what, seconds):
    await asyncio.sleep(seconds)
    return what

app = FastAPI()

@app.get("/dashboard")
async def dashboard():
    async with asyncio.TaskGroup() as g:
        profile = g.create_task(load("profile", 0.05))
        orders = g.create_task(load("orders", 0.05))
    return [profile.result(), orders.result()]

client = TestClient(app)
start = time.perf_counter()
print(client.get("/dashboard").json(), "under 90 ms:", time.perf_counter() - start < 0.09)
```

```text
['profile', 'orders'] under 90 ms: True
```

:::note One session, one task
A database session or connection can only do one thing at a time. If you want parallel queries, each task needs its own.
:::

## After the answer: BackgroundTasks

```python local
from fastapi import BackgroundTasks, FastAPI
from fastapi.testclient import TestClient

log = []

def send_mail(to: str):
    log.append(f"mail to {to}")

app = FastAPI()

@app.post("/signup", status_code=202)
def signup(email: str, tasks: BackgroundTasks):
    tasks.add_task(send_mail, email)
    log.append("answer ready")
    return {"status": "check your inbox"}

TestClient(app).post("/signup?email=ana@example.com")
print(log)
```

```text
['answer ready', 'mail to ana@example.com']
```

The user does not wait for the mail server. But: the task lives in the memory of this process. If the server stops, it is lost, and nobody repeats it. That is fine for small things that may get lost. Payments, invoices and long work belong into a real queue.

## Practice

:::question Q1. What does FastAPI do with a route written with def?
**Answer:** It runs it in a thread of a pool, so that the event loop stays free.
:::

:::question Q2. Why is time.sleep in an async def so harmful?
**Answer:** It holds the only thread of the event loop. No other request is served during this time.
:::

:::question Q3. Your database library has no await. How do you write the route?
**Answer:** With `def`. Or `async def` with `await run_in_threadpool(…)` around the call.
:::

:::question Q4. Is async def always faster?
**Answer:** No. A single request is not faster. Async pays off when many requests wait at the same time. For calculations it brings nothing.
:::

:::question Q5. When are BackgroundTasks not enough?
**Answer:** If the work must not be lost, takes long, or should be repeated after an error. Then you need a queue with workers.
:::

:::exercise Find the mistake
```python norun
@app.post("/login")
async def login(data: Login):
    user = await find_user(data.email)
    if not password_hash.verify(data.password, user.hash):
        raise HTTPException(401)
    return create_token(user)
```

**Solution**

Two problems. `verify` calculates for about 100 ms and blocks the loop. Put it in a thread: `await run_in_threadpool(password_hash.verify, data.password, user.hash)`. And `user` may be `None` if the email is unknown: that would be a 500. (There should also be the same answer after the same time for "unknown email" and "wrong password"; see the chapter on authentication.)
:::

:::exercise A time limit for another service
A route asks a slow partner. After 100 ms it should answer 504.

**Solution**

```python local
import asyncio
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

async def partner(seconds: float):
    await asyncio.sleep(seconds)
    return "data"

app = FastAPI()

@app.get("/partner")
async def ask(seconds: float):
    try:
        async with asyncio.timeout(0.1):
            return await partner(seconds)
    except TimeoutError:
        raise HTTPException(504, "the partner is too slow") from None

client = TestClient(app)
print(client.get("/partner?seconds=0.01").json(), client.get("/partner?seconds=5").json())
```

```text
data {'detail': 'the partner is too slow'}
```
:::

:::remember
- `async def` runs in the loop, `def` in a thread.
- Never block in `async def`. In doubt, write `def`.
- `run_in_threadpool` for blocking calls in async code.
- `TaskGroup` for several waits at the same time.
- `BackgroundTasks` only for small things that may get lost.
:::
