# Caching and Rate Limits

:::goals
- Tell clients and proxies how long an answer is good
- Use ETag, Vary and private correctly
- Compare the ways to limit requests
- Write a good client that respects limits
:::

## Caching: the fastest request is none

:::eli10 The weather on the fridge
Mum looks up the weather in the morning and writes it on a note on the fridge. All day, everybody reads the note. Nobody has to look it up again. But tomorrow the note is old. So it says: "good until this evening".
:::

```mermaid
flowchart LR
  B["Browser or app: private cache"] --> C["CDN: shared cache"] --> S["Server"]
```

The server decides with one header:

```http
Cache-Control: public, max-age=300, stale-while-revalidate=60
```

| Word | Meaning |
|---|---|
| `max-age=300` | good for 300 seconds |
| `s-maxage=3600` | another time for shared caches (CDN) |
| `public` | everybody may keep it |
| `private` | only the browser of this user |
| `no-cache` | may be kept, but ask before **each** use |
| `no-store` | do not keep at all |
| `immutable` | never changes, do not even ask |
| `stale-while-revalidate=60` | for 60 s give the old one and fetch the new one meanwhile |
| `stale-if-error=600` | if the server is down, better old than nothing |

`no-cache` is the most misleading name in HTTP: it does **not** forbid caching.

## Asking "is it still right?"

```mermaid
sequenceDiagram
  participant C as Client
  participant S as Server
  C->>S: GET /products/7
  S-->>C: 200, ETag "v5", 2 KB
  Note over C: later, max-age is over
  C->>S: GET /products/7, If-None-Match "v5"
  S-->>C: 304 Not Modified, 0 KB
```

A small cache that understands the rules:

```js
class HttpCache {
  #store = new Map();
  constructor(fetcher, clock) { this.fetcher = fetcher; this.clock = clock; }

  async get(url) {
    const hit = this.#store.get(url);
    if (hit && this.clock() < hit.until) return ["from cache", hit.body];
    const answer = await this.fetcher(url, hit ? { "if-none-match": hit.etag } : {});
    const maxAge = Number(/max-age=(\d+)/.exec(answer.cacheControl)?.[1] ?? 0);
    const entry = answer.status === 304 ? { ...hit } : { body: answer.body, etag: answer.etag };
    entry.until = this.clock() + maxAge * 1000;
    if (!/no-store/.test(answer.cacheControl)) this.#store.set(url, entry);
    return [`server said ${answer.status}`, entry.body];
  }
}

let now = 0, version = 5;
const server = async (url, headers) => {
  const etag = `"v${version}"`, cacheControl = "public, max-age=60";
  return headers["if-none-match"] === etag ? { status: 304, etag, cacheControl } : { status: 200, etag, cacheControl, body: `tea ${version}` };
};
const cache = new HttpCache(server, () => now);
console.log(await cache.get("/products/7"));
now = 30_000; console.log(await cache.get("/products/7"));
now = 70_000; console.log(await cache.get("/products/7"));
version = 6; now = 200_000; console.log(await cache.get("/products/7"));
```

```text
[ 'server said 200', 'tea 5' ]
[ 'from cache', 'tea 5' ]
[ 'server said 304', 'tea 5' ]
[ 'server said 200', 'tea 6' ]
```

## Vary and private

A shared cache stores by address. If the answer depends on something else, tell it: `Vary: Accept-Language, Accept-Encoding`. Otherwise a French person gets the German page.

If the answer depends on the **user**, then `private` or `no-store`. There have been real accidents in which a CDN showed customers the accounts of others. By the standard, shared caches do not store answers to requests with `Authorization`, unless you allow it with `public` or `s-maxage`. But many CDNs can be configured differently.

## What to choose

| Answer | Header |
|---|---|
| file with a hash in its name | `public, max-age=31536000, immutable` |
| list of countries | `public, max-age=86400` |
| product page | `public, max-age=60, stale-while-revalidate=300` + `ETag` |
| my profile | `private, no-cache` + `ETag` |
| account balance, tokens | `no-store` |
| POST answers, errors | `no-store` |

## Limits: enough for everybody

:::eli10 The drinking fountain
In the break, everybody wants to drink. If one child stays at the fountain for ten minutes, all others are thirsty. So the rule is: three sips, then the next one.
:::

Limits protect against mistakes in clients (endless loops), attackers and too high costs. They make sure that one customer does not slow down all others.

### The methods

| Method | Idea | |
|---|---|---|
| Fixed window | 100 per full minute | easy, but 200 are possible around the full minute |
| Sliding window | 100 in the **last** 60 seconds | exact, a bit more work |
| **Token bucket** | a bucket is refilled steadily; each call takes one | allows short peaks; most used |
| Concurrency | at most 5 at the same time | for expensive calls |

```js
class TokenBucket {
  constructor(size, perSecond) { Object.assign(this, { size, perSecond, tokens: size, last: 0 }); }

  take(now, cost = 1) {
    this.tokens = Math.min(this.size, this.tokens + (now - this.last) * this.perSecond);
    this.last = now;
    if (this.tokens >= cost) { this.tokens -= cost; return { ok: true, left: Math.floor(this.tokens) }; }
    return { ok: false, retryAfter: Math.ceil((cost - this.tokens) / this.perSecond) };
  }
}

const bucket = new TokenBucket(3, 0.5);           // 3 at once, then one every 2 seconds
for (const second of [0, 0, 0, 0, 1, 2, 10]) console.log(second, bucket.take(second));
```

```text
0 { ok: true, left: 2 }
0 { ok: true, left: 1 }
0 { ok: true, left: 0 }
0 { ok: false, retryAfter: 2 }
1 { ok: false, retryAfter: 1 }
2 { ok: true, left: 0 }
10 { ok: true, left: 2 }
```

`cost` allows a fair price: a search costs 5, a simple read costs 1.

With several servers, the counters must be in one place, usually Redis, and "read, calculate, write" must happen in one step (a Lua script).

### By whom?

By API key or user, if known. By IP address only without login: a whole school may share one address. For login, both: by address **and** by account.

### The answer

```http
HTTP/1.1 429 Too Many Requests
Retry-After: 12
RateLimit-Policy: "default";q=100;w=60
RateLimit: "default";r=0;t=12
```

Send the `RateLimit` headers also with successful answers. Then good clients can slow down in time. (The names come from an IETF draft; many APIs still use `X-RateLimit-Limit`, `-Remaining`, `-Reset`.)

## The good client

```js
async function callWithRetry(call, { attempts = 5, sleep, random = Math.random }) {
  for (let n = 0; ; n++) {
    const r = await call();
    if (![429, 502, 503, 504].includes(r.status) || n === attempts - 1) return r;
    const seconds = r.retryAfter ?? random() * Math.min(30, 2 ** n);
    await sleep(seconds);
  }
}

const answers = [{ status: 429, retryAfter: 2 }, { status: 503 }, { status: 200, body: "tea" }];
const waited = [];
const result = await callWithRetry(async () => answers.shift(), { sleep: async (s) => waited.push(s), random: () => 0.5 });
console.log(result, "waited", waited);
```

```text
{ status: 200, body: 'tea' } waited [ 2, 1 ]
```

## Practice

:::question Q1. What does no-cache mean?
**Answer:** The answer may be stored but must be checked with the server before each use. To forbid storing, use `no-store`.
:::

:::question Q2. What does a 304 say?
**Answer:** "Your copy is still right." It has no body, so it saves data.
:::

:::question Q3. What is Vary for?
**Answer:** It tells caches which request headers change the answer, such as language or compression. For each value, an own copy is kept.
:::

:::question Q4. What is the weakness of a fixed window?
**Answer:** At the change of the window: 100 calls at 11:59:59 and 100 at 12:00:00 are 200 in two seconds.
:::

:::question Q5. Which header must a 429 have?
**Answer:** `Retry-After`: how long the client should wait.
:::

:::exercise Choose the headers
(a) Prices that change once an hour. (b) The cart. (c) A PDF invoice for a customer. (d) Exchange rates that partners fetch every second.

**Solution**

(a) `public, max-age=300, stale-while-revalidate=60` + ETag. (b) `private, no-store`. (c) `private, max-age=3600` or `no-store` on shared computers. (d) `public, max-age=10` and an ETag: with a CDN, only one request every ten seconds reaches your server, no matter how many partners there are.
:::

:::exercise Limits for three plans
Free, Pro and Enterprise. How do you design the limits?

**Solution**

For example per API key: Free 60 per minute, Pro 600, Enterprise 6,000, each as a token bucket with a size of 10 seconds of traffic for peaks. In addition, a daily amount for Free. Expensive addresses cost more tokens. The limits are in the documentation, in the headers, and visible in the customer's account. A mail at 80 % is friendlier than an error at 100 %.
:::

:::remember
- `Cache-Control` says who may keep it and how long; ETag checks it cheaply.
- Personal answers: `private` or `no-store`.
- `Vary` for everything that changes the answer.
- Token bucket: steady refill, short peaks allowed.
- 429 with `Retry-After`; good clients wait, with some chance.
:::
