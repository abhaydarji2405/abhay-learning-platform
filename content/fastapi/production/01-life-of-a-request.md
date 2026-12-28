# The Life of a Request in Production

:::goals
- Follow a request from the browser to the database and back
- Explain DNS, TCP, TLS, load balancer and reverse proxy
- Know what each station adds and what can go wrong there
- Read time in milliseconds
:::

## The whole way

:::eli10 A letter to a big company
You write a letter. First you look up the address (DNS). The postman brings it to the gate, where a guard checks the seal (TLS). The reception decides which office has time (load balancer). The secretary opens the envelope and puts it on the right desk (reverse proxy). A clerk works on it (your code) and asks the archive (database). The answer takes the same way back.
:::

```mermaid
flowchart LR
  B["Browser"] -- 1. DNS --> D["api.shop.example is 203.0.113.10"]
  B -- 2. TCP and TLS --> L["Load balancer"]
  L -- 3. chooses a server --> N["Nginx or Caddy"]
  N -- 4. HTTP on localhost --> U["Uvicorn worker"]
  U -- 5. ASGI --> F["FastAPI: your code"]
  F -- 6. a connection from the pool --> P[("PostgreSQL")]
  F -- 7. --> R[("Redis")]
```

On a small server, load balancer and Nginx are the same program. At a cloud provider, the load balancer is a service that you rent.

## Station by station

**1. DNS** turns the name into an address. The answer is kept for some time (TTL). If you move your server, old answers stay in use until the TTL has run out. So lower it to 60 seconds a day before the move.

**2. TCP** opens the line with one round trip. **TLS** checks the certificate and agrees on a key, one more round trip. After that, everything is encrypted. The line stays open for further requests (*keep-alive*), so only the first one is expensive.

**3. The load balancer** knows several servers. It asks each one regularly "are you healthy?" and sends requests only to those that say yes.

**4. The reverse proxy** ends TLS, limits sizes, compresses, delivers files, and protects your app from slow clients: it collects the complete request before it bothers your app.

**5. Uvicorn** reads HTTP and calls your app. It takes the next request while the others wait for the database.

**6. The pool** lends a connection. If all are busy, your request waits here. This is a frequent and invisible place for waiting.

## Where does the time go?

| Step | Typical |
|---|---|
| light in a cable, Frankfurt → New York and back | 80 ms |
| in the same city | 2–5 ms |
| between two servers in one data centre | 0.5 ms |
| new TCP + TLS connection | 2 round trips |
| simple query with an index | 1 ms |
| query without an index, a million rows | 100 ms and more |
| your Python code | 1–5 ms |

```python
def total(round_trip, new_connection, queries, query_ms, code_ms=3, inside=0.5):
    network = round_trip * (3 if new_connection else 1)
    return network + code_ms + queries * (query_ms + inside)

print("near, few queries  ", total(5, False, 2, 1), "ms")
print("far, new connection", total(80, True, 2, 1), "ms")
print("N+1 with 200 queries", total(5, False, 201, 1), "ms")
```

```text
near, few queries   11.0 ms
far, new connection 246.0 ms
N+1 with 200 queries 309.5 ms
```

Two lessons: be close to your users, and ask the database rarely.

## Who is the client really?

Your app sees a connection from Nginx, not from the user. So Nginx writes the real facts into headers:

```text noout
X-Forwarded-For: 198.51.100.7
X-Forwarded-Proto: https
```

Uvicorn uses them only if you allow it: `fastapi run --proxy-headers`, plus `--forwarded-allow-ips` with the address of the proxy. Without it, `request.client.host` is the proxy, your rate limit counts all users as one, and redirects lead to `http://`.

:::warning Do not trust these headers from everybody
Anybody can send `X-Forwarded-For: 1.2.3.4`. Only your own proxy may set it, and your app must not be reachable past the proxy.
:::

## What the codes in the middle mean

| Code | Who says it | Meaning |
|---|---|---|
| 413 | proxy | body too big (`client_max_body_size`) |
| 499 | Nginx log | the client gave up |
| 502 Bad Gateway | proxy | your app is not running or crashed |
| 503 | load balancer | no healthy server |
| 504 Gateway Timeout | proxy | your app did not answer in time |

If you get a 502, do not search in your routes first. Ask: is the process running? Is it listening on the right port?

## The clocks must fit

Each station has a time limit. From outside to inside they should get **shorter**:

```mermaid
flowchart LR
  A["Browser: 60 s"] --> B["Load balancer: 60 s"] --> C["Proxy: 30 s"] --> D["App: 20 s"] --> E["Query: 5 s"]
```

Otherwise the outside gives up while the inside goes on working for nobody. For **keep-alive** it is the other way round: the app must keep idle connections open **longer** than the proxy. Uvicorn closes them after 5 seconds, and an AWS load balancer keeps them for 60. Then the balancer sometimes uses a line that was just closed, and users see a rare 502. Start with `--timeout-keep-alive 75`.

## Practice

:::question Q1. What does a reverse proxy do for your app?
**Answer:** It ends TLS, limits and collects requests, delivers files, compresses, and passes requests on. Slow clients keep only the proxy busy.
:::

:::question Q2. What is the difference between 502 and 504?
**Answer:** 502: the proxy got no usable answer, usually because the app is not running. 504: the app is there but took too long.
:::

:::question Q3. Why is the first request slower than the next ones?
**Answer:** DNS, TCP and TLS are needed only once. After that, the connection is reused.
:::

:::question Q4. All users share one rate limit. What is probably wrong?
**Answer:** The app sees only the address of the proxy. Switch on the proxy headers for exactly this proxy.
:::

:::question Q5. Why should inner time limits be shorter than outer ones?
**Answer:** So that the inner part gives up first and can send a clear error. Otherwise it works on for a client who has long gone.
:::

:::exercise Search for the slow place
The browser shows 900 ms for a request. The log of the app says 40 ms. Where do you look?

**Solution**

Between them: new connections each time (DNS, TLS), a long way to the server, a big answer over a slow line, waiting in front of the app because all workers are busy, or a slow proxy. The browser's network view divides the time into DNS, connecting, waiting and loading. The log of the proxy shows `$request_time` and `$upstream_response_time` next to each other.
:::

:::exercise Draw your own app
Draw the stations for an app that you use, and write down for each: what happens if it fails?

**Solution**

An example: DNS fails → nobody finds the app (choose a good provider). Load balancer → nothing works (the provider runs it twice). One app server → the others take over. Database → everything stops (a standby copy, chapter 10). Redis → slower, but it works, if you planned for it. Each station without a second one is a *single point of failure*. You do not have to remove all of them, but you should know them.
:::

:::remember
- DNS → TCP/TLS → load balancer → proxy → Uvicorn → your code → pool → database.
- Few round trips and few queries make an API fast.
- 502: app is gone. 504: app is too slow. 503: nobody is healthy.
- The real client address comes from headers of your own proxy only.
- Time limits get shorter towards the inside; keep-alive of the app is longer than that of the proxy.
:::
