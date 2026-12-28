# Middleware, CORS and Lifespan

:::goals
- Write middleware that sees every request
- Explain CORS and set it up correctly
- Open and close resources at the start and end of the app
- Know the order in which everything runs
:::

## Middleware

:::eli10 The door of the building
Everybody who enters an office building passes the reception, and again on the way out. The reception notes the time, hands out a badge and sends some people away. It does not care which office you want to visit.
:::

```python local
import time
import uuid
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient

app = FastAPI()

@app.middleware("http")
async def add_id_and_time(request: Request, call_next):
    request_id = request.headers.get("x-request-id") or uuid.uuid4().hex
    request.state.request_id = request_id           # routes can read it
    start = time.perf_counter()
    response = await call_next(request)             # everything else happens here
    ms = (time.perf_counter() - start) * 1000
    response.headers["X-Request-ID"] = request_id
    response.headers["Server-Timing"] = f"app;dur={ms:.1f}"
    return response

@app.get("/")
def home(request: Request):
    return request.state.request_id

r = TestClient(app).get("/", headers={"X-Request-ID": "abc"})
print(r.json(), r.headers["x-request-id"], "server-timing" in r.headers)
```

```text
abc abc True
```

```mermaid
flowchart LR
  C["Client"] --> M1["Middleware added last"]
  M1 --> M2["Middleware added first"]
  M2 --> D["Dependencies"]
  D --> R["Route"]
  R --> M2b["back through the first"]
  M2b --> M1b["back through the last"]
  M1b --> C
```

The middleware that you add **last** is the outermost one. Use middleware for things that concern *all* requests: IDs, times, compression, security headers. Use dependencies for things that only some routes need, because they can return values and appear in the documentation.

Ready-made ones:

```python norun
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware

app.add_middleware(GZipMiddleware, minimum_size=1000)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["api.example.com"])
```

## CORS

:::eli10 The strict doorman in the browser
Your browser has a doorman. A page of cat.example wants to fetch something from bank.example. The doorman asks the bank: "May the page of cat.example read this?" Only if the bank says yes, the page gets the answer. The doorman works in the browser. Somebody without a browser does not meet him.
:::

The **origin** is protocol + host + port. `http://localhost:5173` and `http://localhost:8000` are different origins. A web page may not simply read answers from another origin. The API must allow it with headers. That is **CORS** (cross-origin resource sharing).

```python local
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.testclient import TestClient

app = FastAPI()
app.add_middleware(
    CORSMiddleware,
    allow_origins=["https://shop.example", "http://localhost:5173"],
    allow_methods=["GET", "POST", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type"],
    allow_credentials=True,                       # cookies may be sent
    max_age=600,
)

@app.get("/")
def home():
    return "ok"

client = TestClient(app)
for origin in ["https://shop.example", "https://evil.example"]:
    r = client.get("/", headers={"Origin": origin})
    print(origin, "->", r.headers.get("access-control-allow-origin"))
r = client.options("/", headers={"Origin": "https://shop.example",
                                 "Access-Control-Request-Method": "DELETE"})
print(r.status_code, r.headers["access-control-allow-methods"])
```

```text
https://shop.example -> https://shop.example
https://evil.example -> None
200 GET, POST, PATCH, DELETE
```

For anything but simple requests, the browser first sends an `OPTIONS` request and asks for permission. This is the **preflight**.

```mermaid
sequenceDiagram
  participant P as Page on shop.example
  participant B as Browser
  participant A as API
  P->>B: fetch DELETE /orders/7
  B->>A: OPTIONS, may shop.example use DELETE?
  A-->>B: yes, for 600 seconds
  B->>A: DELETE /orders/7
  A-->>B: 204
  B-->>P: here is the answer
```

:::warning CORS is not a login
CORS only tells browsers what pages may read. curl, scripts and other servers ignore it. Every route still has to check who is asking. And do not write `allow_origins=["*"]` just to make the error go away; list your own pages.
:::

A typical trap: your route crashes with 500, and the browser reports a CORS error, because the error page has no CORS headers. Look into the log of the server first.

## Lifespan: start and end

```python local
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient

log = []

@asynccontextmanager
async def lifespan(app: FastAPI):
    log.append("start: open the pool")
    app.state.pool = {"size": 5}
    yield                                    # the app is running
    log.append("end: close the pool")

app = FastAPI(lifespan=lifespan)

@app.get("/")
def home(request: Request):
    return request.app.state.pool

with TestClient(app) as client:
    print(client.get("/").json())
print(log)
```

```text
{'size': 5}
['start: open the pool', 'end: close the pool']
```

Before `yield`, the server does not accept requests yet. After it, no new ones come in. Typical content: connection pools, an HTTP client, loading a model, a first check of the settings.

`@app.on_event("startup")` in older code does the same and is deprecated. Newer projects can use dependencies with `scope="lifespan"` (chapter 7).

:::note Several workers
With four worker processes, the lifespan runs four times, once in each. Database migrations do not belong here: four processes would run them at the same time. Run them as a separate step before the start.
:::

## Practice

:::question Q1. Middleware or dependency for "only logged-in users"?
**Answer:** A dependency. Not all routes need it (login, health), it can hand over the user, and it appears in the documentation.
:::

:::question Q2. What is an origin?
**Answer:** Protocol, host and port together. If one of them differs, it is another origin.
:::

:::question Q3. Does CORS protect the API against attackers with curl?
**Answer:** No. Only browsers check it. Protection comes from authentication and authorization.
:::

:::question Q4. What is a preflight?
**Answer:** An `OPTIONS` request that the browser sends before the real one, to ask whether method and headers are allowed.
:::

:::question Q5. Where do you open a connection pool?
**Answer:** In the lifespan of the app, before `yield`, and you close it after that. Opening one for each request would be slow.
:::

:::exercise Security headers
Write middleware that sets `X-Content-Type-Options: nosniff` and `Strict-Transport-Security`, but does not overwrite headers that a route has set itself.

**Solution**

```python local
from fastapi import FastAPI, Response
from fastapi.testclient import TestClient

HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Strict-Transport-Security": "max-age=31536000",
}
app = FastAPI()

@app.middleware("http")
async def security_headers(request, call_next):
    response = await call_next(request)
    for name, value in HEADERS.items():
        response.headers.setdefault(name, value)
    return response

@app.get("/special")
def special(response: Response):
    response.headers["Strict-Transport-Security"] = "max-age=0"

r = TestClient(app).get("/special")
print(r.headers["x-content-type-options"], r.headers["strict-transport-security"])
```

```text
nosniff max-age=0
```
:::

:::exercise Maintenance mode
If `app.state.maintenance` is true, all requests get 503 with `Retry-After`, except `/health`.

**Solution**

```python local
from fastapi import FastAPI
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient

app = FastAPI()
app.state.maintenance = False

@app.middleware("http")
async def maintenance(request, call_next):
    if app.state.maintenance and request.url.path != "/health":
        return JSONResponse({"detail": "back soon"}, 503, headers={"Retry-After": "120"})
    return await call_next(request)

@app.get("/health")
def health(): return "ok"

@app.get("/")
def home(): return "shop"

client = TestClient(app)
app.state.maintenance = True
r = client.get("/")
print(r.status_code, r.headers["retry-after"], client.get("/health").status_code)
```

```text
503 120 200
```

The middleware answers itself and never calls `call_next`, so the route does not run. With several processes, the switch must be stored in a common place, for example in Redis.
:::

:::remember
- Middleware sees every request; the last one added is the outermost.
- CORS: list your own pages. It is a rule for browsers, not a protection of the API.
- A "CORS error" is often a hidden 500.
- `lifespan` opens pools and closes them.
- With several workers, it runs once in each.
:::
