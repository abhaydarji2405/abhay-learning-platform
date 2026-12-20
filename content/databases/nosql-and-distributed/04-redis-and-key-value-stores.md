# Redis and Key-Value Stores

:::goals
- Explain what a key-value store is and why Redis is so fast
- Use Redis strings, hashes, lists, sets, sorted sets, streams, bitmaps, HyperLogLog and JSON
- Set TTLs, choose an eviction policy, and build an LRU cache and a key-value table with expiry
- Apply cache-aside, read-through, write-through and write-behind, and prevent cache stampedes
- Build rate limiters, sessions, leaderboards, queues and distributed locks, and know their limits
- Compare pub/sub with streams, and RDB with AOF persistence
- Describe replication, Sentinel, Redis Cluster hash slots, and the Valkey fork
:::

## What a Key-Value Store Is

:::eli10 A wall of lockers
Picture a school corridor full of lockers. Each locker has a unique number painted on it (the
key), and inside is whatever you put there (the value). If you know the number, you walk straight
to the locker and open it: no searching. But if you want "every locker that contains a blue
jumper", you have to open all of them. A key-value store is a wall of lockers.
:::

A **key-value store** maps unique keys to values. The core operations are `GET key`,
`SET key value` and `DELETE key`. Because every operation names its key, the store can find the
value in constant time with a hash table, and a cluster can route each key to one machine.

**Redis** (REmote DIctionary Server) is the best-known key-value store, and it goes further: its
values are **data structures** (lists, sets, sorted sets, hashes, streams and more), each with
atomic commands. That makes it a Swiss-army knife for caches, counters, queues, leaderboards,
rate limiters and session stores.

Why is Redis so fast?

- **Everything is in memory.** A read never waits for a disk. Typical latency is well under a
  millisecond, mostly network time.
- **Simple, fixed-cost commands.** Most commands are O(1) or O(log n).
- **One thread executes commands.** Each command runs alone, start to finish, so there are no
  locks inside the server and every command is atomic. (Network I/O can use extra threads since
  Redis 6, but command execution stays single-threaded.)

The trade-off: your data must fit in RAM (which costs much more than disk), and durability is
configurable rather than guaranteed by default (see Persistence below).

:::note Redis 8, licensing and Valkey
In 2024 Redis changed its license away from open source (BSD), and the Linux Foundation started
**Valkey**, a fork of Redis 7.2 that stays BSD-licensed; AWS, Google Cloud and others back it.
Redis 8 (2025) added AGPLv3 as a licensing option, so it is open source again, and it folded
formerly separate modules into the core: JSON, the query engine (search and secondary indexes),
time series, probabilistic structures, and a new vector set type. Valkey and Redis remain
compatible for the core commands in this chapter. Managed options include Amazon ElastiCache and
MemoryDB (Valkey or Redis), Google Memorystore, Azure Cache, Redis Cloud and Upstash.
:::

To follow along:

```bash
docker run -d --name redis -p 6379:6379 redis:8
docker exec -it redis redis-cli
```

## Keys and Strings

Keys are binary-safe strings up to 512 MB (keep them short). There are no tables, so teams use
a naming convention with colons: `user:17`, `user:17:cart`, `session:9f3a…`, `rate:login:1.2.3.4`.

The simplest value type is the **string** (any bytes: text, JSON, a number, an image):

```redis
127.0.0.1:6379> SET user:17:name "Asha Patel"
OK
127.0.0.1:6379> GET user:17:name
"Asha Patel"
127.0.0.1:6379> GET user:99:name
(nil)
127.0.0.1:6379> INCR page:home:views
(integer) 1
127.0.0.1:6379> INCRBY page:home:views 10
(integer) 11
127.0.0.1:6379> MSET a 1 b 2
OK
127.0.0.1:6379> MGET a b missing
1) "1"
2) "2"
3) (nil)
```

`INCR` is atomic: a thousand app servers can increment the same counter at the same time and
no update is lost, without any locking in your code. Compare that with the lost-update problem in
SQL (Volume 3, Chapter 6), where a read-modify-write in the application needs care.

`SET` has options that make it a building block for many patterns:

| Option | Meaning |
|---|---|
| `EX seconds` / `PX ms` | Expire after a time |
| `NX` | Only set if the key does **not** exist (create-only) |
| `XX` | Only set if the key **does** exist (update-only) |
| `GET` | Return the old value |
| `KEEPTTL` | Keep the existing expiry |

:::warning Never run KEYS in production
`KEYS user:*` scans every key in one blocking command. With millions of keys, Redis stops
answering everything else for seconds. Use `SCAN 0 MATCH user:* COUNT 100`, which walks the
keyspace in small steps. Better still, design so you never need to list keys: keep an explicit
set of the ids you care about.
:::

## The Data Structures

:::eli10 Different kinds of lockers
Some lockers just hold one thing. Some hold a little filing box with labelled sections (a hash).
Some hold a line of items you add at the ends (a list). Some hold a bag where each thing appears
only once (a set). Some hold a scoreboard that is always sorted (a sorted set). You pick the
locker type that fits what you're storing.
:::

### Hashes: small objects

A **hash** maps fields to values inside one key, like a flat JSON object or a row:

```redis
127.0.0.1:6379> HSET user:17 name "Asha Patel" city "Mumbai" orders 4
(integer) 3
127.0.0.1:6379> HGET user:17 city
"Mumbai"
127.0.0.1:6379> HINCRBY user:17 orders 1
(integer) 5
127.0.0.1:6379> HGETALL user:17
1) "name"
2) "Asha Patel"
3) "city"
4) "Mumbai"
5) "orders"
6) "5"
```

Hashes are memory-efficient for small objects and let you update one field without rewriting the
whole value (unlike a JSON string). Redis 7.4 added per-field expiry (`HEXPIRE`), useful for things
like per-device tokens inside one user hash.

### Lists: queues and recent items

A **list** is a linked sequence of strings; you push and pop at either end in O(1):

```redis
127.0.0.1:6379> LPUSH recent:user:17 "product:3" "product:7" "product:1"
(integer) 3
127.0.0.1:6379> LRANGE recent:user:17 0 -1
1) "product:1"
2) "product:7"
3) "product:3"
127.0.0.1:6379> LTRIM recent:user:17 0 1
OK
127.0.0.1:6379> LRANGE recent:user:17 0 -1
1) "product:1"
2) "product:7"
```

`LPUSH` + `LTRIM` keeps a capped "recently viewed" list. `RPUSH` + `BLPOP` makes a simple work
queue: workers block until an item arrives. `LMOVE` (or `BLMOVE`) atomically moves an item to a
"processing" list so a crashed worker's job is not lost. For serious queues, prefer streams.

### Sets: unique members

```redis
127.0.0.1:6379> SADD product:3:viewers 17 42 17 8
(integer) 3
127.0.0.1:6379> SISMEMBER product:3:viewers 42
(integer) 1
127.0.0.1:6379> SADD product:7:viewers 42 8 99
(integer) 3
127.0.0.1:6379> SINTER product:3:viewers product:7:viewers
1) "8"
2) "42"
127.0.0.1:6379> SCARD product:3:viewers
(integer) 3
```

Note that the duplicate `17` was ignored (3 added, not 4). Sets are for tags, "who liked this",
unique visitors per day (for small counts), and fast membership checks. `SINTER`, `SUNION` and
`SDIFF` do set algebra on the server. Members come back in no particular order.

### Sorted sets: leaderboards and rankings

A **sorted set** is a set where every member has a numeric **score**, always kept in order. It is
implemented with a skip list plus a hash table, so adds, updates and rank lookups are O(log n):

```redis
127.0.0.1:6379> ZADD game:leaderboard 320 "asha" 410 "ben" 290 "chen"
(integer) 3
127.0.0.1:6379> ZINCRBY game:leaderboard 150 "chen"
"440"
127.0.0.1:6379> ZRANGE game:leaderboard 0 2 REV WITHSCORES
1) "chen"
2) "440"
3) "ben"
4) "410"
5) "asha"
6) "320"
127.0.0.1:6379> ZREVRANK game:leaderboard "asha"
(integer) 2
127.0.0.1:6379> ZRANGE game:leaderboard 300 420 BYSCORE
1) "asha"
2) "ben"
```

Ranks start at 0, so `ZREVRANK` 2 means third place. Sorted sets also power priority queues
(score = priority or due time), time-ordered indexes (score = timestamp) and sliding-window rate
limiters (below). In SQL, the leaderboard is a window function:

```sql
-- db: empty
CREATE TABLE leaderboard (player text PRIMARY KEY, score int NOT NULL);
INSERT INTO leaderboard VALUES ('asha', 320), ('ben', 410), ('chen', 290);
-- ZINCRBY game:leaderboard 150 "chen"
UPDATE leaderboard SET score = score + 150 WHERE player = 'chen';
-- ZRANGE ... REV WITHSCORES with ranks
SELECT rank() OVER (ORDER BY score DESC) - 1 AS zrevrank, player, score
FROM leaderboard
ORDER BY score DESC;
```

```text
 zrevrank | player | score
----------+--------+-------
        0 | chen   |   440
        1 | ben    |   410
        2 | asha   |   320
(3 rows)
```

The SQL version is fine for thousands of players. For millions of players with constant score
updates and "what is my rank?" lookups, computing `rank()` over the whole table on every request
gets expensive, while a sorted set answers in O(log n).

### Streams: durable event logs

A **stream** (Redis 5+) is an append-only log of entries with auto-generated, time-based ids. Unlike
pub/sub, entries are stored, can be re-read, and can be shared by **consumer groups** where each
entry goes to one consumer and must be acknowledged:

```redis
127.0.0.1:6379> XADD orders:events * type "order_paid" orderId "9001"
"1748772000000-0"
127.0.0.1:6379> XGROUP CREATE orders:events emailers 0
OK
127.0.0.1:6379> XREADGROUP GROUP emailers worker-1 COUNT 10 STREAMS orders:events >
1) 1) "orders:events"
   2) 1) 1) "1748772000000-0"
         2) 1) "type"
            2) "order_paid"
            3) "orderId"
            4) "9001"
127.0.0.1:6379> XACK orders:events emailers 1748772000000-0
(integer) 1
```

(The ids shown are illustrative; yours will be based on the current time.) Entries delivered but
not yet acknowledged sit in a **pending entries list**; `XAUTOCLAIM` lets another consumer take
over entries from a crashed worker. This gives **at-least-once** delivery, so consumers must be
idempotent (Chapter 10). Cap the stream with `XADD ... MAXLEN ~ 100000` so it does not grow
forever.

### Bitmaps, HyperLogLog and JSON

**Bitmaps** treat a string as an array of bits. One bit per user id per day answers "did user N
log in today?" and `BITCOUNT` counts active users. 10 million users cost about 1.2 MB per day.

```redis
127.0.0.1:6379> SETBIT active:2025-06-01 17 1
(integer) 0
127.0.0.1:6379> SETBIT active:2025-06-01 42 1
(integer) 0
127.0.0.1:6379> BITCOUNT active:2025-06-01
(integer) 2
```

**HyperLogLog** counts distinct items approximately in at most 12 KB, whatever the count, with a
standard error of 0.81%. Perfect for "unique visitors" when exactness does not matter:

```redis
127.0.0.1:6379> PFADD visitors:2025-06-01 "u17" "u42" "u17" "u8"
(integer) 1
127.0.0.1:6379> PFCOUNT visitors:2025-06-01
(integer) 3
```

**JSON** (built into Redis 8; a module before) stores a JSON document under a key and lets you
read and update paths atomically:

```redis
127.0.0.1:6379> JSON.SET cart:17 $ '{"items":[{"sku":"p7","qty":1}],"total":89}'
OK
127.0.0.1:6379> JSON.NUMINCRBY cart:17 $.items[0].qty 2
"[3]"
127.0.0.1:6379> JSON.GET cart:17 $.items[0]
"[{\"sku\":\"p7\",\"qty\":3}]"
```

Redis also has geospatial commands (`GEOADD`, `GEOSEARCH`), and Redis 8 adds vector sets for
similarity search (Chapter 7 covers vector search).

| Structure | Think of it as | Classic uses |
|---|---|---|
| String | One value | Cache entries, counters, flags, locks |
| Hash | A small object | Sessions, user profiles, per-entity counters |
| List | A deque | Recent items, simple queues |
| Set | Unique bag | Tags, likes, membership |
| Sorted set | Ordered scoreboard | Leaderboards, priority queues, time indexes, rate limits |
| Stream | Append-only log | Event streams, durable queues with consumer groups |
| Bitmap | Bit array | Daily active flags, feature flags per user id |
| HyperLogLog | Approximate counter | Unique visitors |
| JSON | Document | Nested objects updated by path |

## Expiry and Eviction

:::eli10 Milk with a date on it
Some things in the fridge have a "use by" date. When the date passes, you throw them out. But
when the fridge is simply full, you also have to throw something out to make room, usually the
thing nobody has touched for longest. Redis does both: it throws out expired keys, and when memory
is full it evicts keys by a rule you choose.
:::

Any key can have a **time to live** (TTL):

```redis
127.0.0.1:6379> SET otp:17 "482913" EX 300
OK
127.0.0.1:6379> TTL otp:17
(integer) 300
127.0.0.1:6379> EXPIRE user:17:name 3600
(integer) 1
127.0.0.1:6379> PERSIST user:17:name
(integer) 1
127.0.0.1:6379> TTL user:17:name
(integer) -1
127.0.0.1:6379> TTL nothing-here
(integer) -2
```

`TTL` returns `-1` for a key with no expiry and `-2` for a missing key. Redis removes expired keys
in two ways: **lazily** (a key is checked when accessed) and **actively** (a background cycle
samples keys with TTLs and deletes the expired ones). Expired keys can therefore occupy memory for
a short while, but they are never returned.

When memory reaches `maxmemory`, the **eviction policy** decides what happens:

| Policy | Evicts | Use for |
|---|---|---|
| `noeviction` (default) | Nothing; writes fail with an error | Redis as a primary store or queue |
| `allkeys-lru` | Least recently used key | General caches |
| `allkeys-lfu` | Least frequently used key | Caches with stable hot keys |
| `volatile-lru` / `volatile-lfu` | LRU / LFU among keys **with** a TTL | Mixed cache + persistent keys |
| `volatile-ttl` | Keys closest to expiring | Short-lived data |
| `allkeys-random` / `volatile-random` | Random | Rarely the best choice |

Redis's LRU is **approximated**: it samples a few keys and evicts the oldest among them, which is
cheap and close to true LRU. Here is what an exact LRU cache does, in plain JavaScript. A `Map`
remembers insertion order, so re-inserting a key on access moves it to the "newest" end:

```js
class LRUCache {
  constructor(capacity) { this.capacity = capacity; this.map = new Map(); }
  get(key) {
    if (!this.map.has(key)) return undefined;
    const value = this.map.get(key);
    this.map.delete(key);          // move to the newest end
    this.map.set(key, value);
    return value;
  }
  set(key, value) {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, value);
    if (this.map.size > this.capacity) {
      const oldest = this.map.keys().next().value;   // first key = least recently used
      this.map.delete(oldest);
      console.log(`evict ${oldest}`);
    }
  }
}

const cache = new LRUCache(3);
cache.set("product:1", "Laptop Pro 14");
cache.set("product:3", "Phone X");
cache.set("product:5", "USB-C Cable");
cache.get("product:1");                 // product:1 is now the most recent
cache.set("product:7", "Mechanical Keyboard");
console.log([...cache.map.keys()]);
```

```text
evict product:3
[ 'product:5', 'product:1', 'product:7' ]
```

Product 3 was evicted, not product 1, because reading product 1 made it recent again.

### A key-value table with TTL in PostgreSQL

You can model a cache in PostgreSQL with a key, a value and an `expires_at` column. An `UNLOGGED`
table skips the WAL, which makes writes faster, at the cost of being emptied after a crash: an
acceptable deal for a cache.

```sql
-- db: empty
CREATE UNLOGGED TABLE kv (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  expires_at timestamptz
);

-- SET key value EX seconds  (an upsert)
INSERT INTO kv VALUES
  ('product:7', '{"name": "Mechanical Keyboard"}', now() + interval '5 minutes'),
  ('otp:17',    '"482913"',                       now() - interval '1 second'),
  ('flag:dark', 'true',                           NULL)
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, expires_at = EXCLUDED.expires_at;

-- GET key: never return expired values (the lazy check)
SELECT key, value FROM kv
WHERE key IN ('product:7', 'otp:17', 'flag:dark')
  AND (expires_at IS NULL OR expires_at > now())
ORDER BY key;

-- The active cleanup a scheduler (cron, pg_cron) would run
DELETE FROM kv WHERE expires_at <= now();
SELECT count(*) AS keys_left FROM kv;
```

```text
    key    |              value
-----------+---------------------------------
 flag:dark | true
 product:7 | {"name": "Mechanical Keyboard"}
(2 rows)

DELETE 1

 keys_left
-----------
         2
(1 row)
```

This works well up to thousands of operations per second and gives you transactions with the
rest of your data. Redis wins when you need sub-millisecond latency at very high rates, rich data
structures, or want to keep cache traffic off your primary database.

## Caching Patterns

:::eli10 The notebook next to the encyclopedia
Looking things up in a giant encyclopedia takes ages. So you keep a small notebook next to it.
When someone asks a question, you check the notebook first. If the answer is there, great. If not,
you look it up in the encyclopedia and write it in the notebook for next time. The hard part is
remembering to fix the notebook when the encyclopedia changes.
:::

A cache stores copies of data that is expensive to fetch or compute. Four patterns describe who
talks to the cache and when:

| Pattern | Read path | Write path | Trade-off |
|---|---|---|---|
| **Cache-aside** (lazy loading) | App checks cache; on a miss, reads DB and fills cache | App writes DB, then deletes the cache key | Simple and common; first read is slow; brief staleness possible |
| **Read-through** | App asks the cache; the cache library loads from DB on a miss | As cache-aside | Same as cache-aside, but loading logic lives in one place |
| **Write-through** | Reads hit a warm cache | App writes cache and DB together (synchronously) | Cache always fresh; every write is slower; caches data nobody reads |
| **Write-behind** (write-back) | Reads hit the cache | App writes the cache; DB is updated later in batches | Very fast writes; data loss if the cache dies before flushing |

```mermaid
sequenceDiagram
  participant App
  participant Redis
  participant DB as PostgreSQL
  App->>Redis: GET product:7
  Redis-->>App: nil, a miss
  App->>DB: SELECT ... WHERE id = 7
  DB-->>App: row
  App->>Redis: SET product:7 json EX 300
  Note over App,DB: On update, write DB first, then DEL product:7
```

Cache-aside in Node.js with **ioredis** and node-postgres:

```ts
import Redis from "ioredis";
import pg from "pg";

const redis = new Redis(process.env.REDIS_URL!);
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });

type Product = { id: number; name: string; price: string };

export async function getProduct(id: number): Promise<Product | null> {
  const key = `product:${id}`;
  const cached = await redis.get(key);
  if (cached) return JSON.parse(cached);

  const { rows } = await db.query<Product>(
    "SELECT id, name, price FROM products WHERE id = $1", [id]);
  const product = rows[0] ?? null;
  // Cache misses too (briefly), so a flood of requests for a missing id
  // does not hit the database every time.
  const ttl = product ? 300 + Math.floor(Math.random() * 60) : 30;   // jitter
  await redis.set(key, JSON.stringify(product), "EX", ttl);
  return product;
}

export async function updatePrice(id: number, price: string) {
  await db.query("UPDATE products SET price = $1 WHERE id = $2", [price, id]);
  await redis.del(`product:${id}`);        // invalidate after the DB commit
}
```

:::warning Delete, don't set, on writes
On an update, **delete** the cache key rather than writing the new value into it. If two
requests update the same product at nearly the same time, "write DB then SET cache" can leave the
older value in the cache forever (the requests' cache writes can land in the opposite order to
their DB writes). Deleting means the next reader reloads the truth. A small race remains (a slow
reader can put a stale value back after the delete), which is why every cache entry should still
have a TTL as a safety net.
:::

### Cache stampede

When a hot key expires, hundreds of requests miss at the same moment and all run the same
expensive query: a **cache stampede** (thundering herd). It can knock over the database exactly
when traffic is highest. Fixes:

1. **Single-flight / request coalescing**: only one request recomputes; the others wait for its
   result. Within one process this is a shared promise; across servers, a short Redis lock
   (`SET lock:product:7 token NX PX 5000`) decides who recomputes.
2. **Serve stale while revalidating**: keep the old value a little longer and refresh it in the
   background.
3. **Early probabilistic refresh** (XFetch): each reader, as expiry approaches, has a small chance
   of refreshing early, so one request refreshes before the key actually expires.
4. **TTL jitter**: add randomness to TTLs so many keys set at once do not expire at once.

This simulation shows single-flight inside one process. Ten concurrent requests miss the cache,
but only one database call happens:

```js
let dbCalls = 0;
const cache = new Map();
const inFlight = new Map();          // key -> promise of the value being loaded

async function slowDbQuery(key) {
  dbCalls++;
  await new Promise((r) => setTimeout(r, 50));   // pretend the query takes 50 ms
  return `value of ${key}`;
}

async function getWithSingleFlight(key) {
  if (cache.has(key)) return cache.get(key);
  if (!inFlight.has(key)) {
    const p = slowDbQuery(key)
      .then((v) => { cache.set(key, v); return v; })
      .finally(() => inFlight.delete(key));
    inFlight.set(key, p);
  }
  return inFlight.get(key);          // everyone awaits the same promise
}

const results = await Promise.all(
  Array.from({ length: 10 }, () => getWithSingleFlight("product:7")));
console.log("requests:", results.length, "db calls:", dbCalls);
console.log("all equal:", results.every((r) => r === results[0]));
```

```text
requests: 10 db calls: 1
all equal: true
```

:::tip What to cache, and for how long
Cache data that is read far more often than it changes, is expensive to compute, and can be a
little stale: product pages, rendered fragments, permission lookups, results of slow reports.
Pick the TTL from the business answer to "how stale may this be?", not from performance alone.
Don't cache what must always be exact (stock at checkout, account balances); read those from the
source of truth. Chapter 12 covers caching layers across the whole stack.
:::

## Redis Patterns Beyond Caching

### Rate limiting

**Fixed window**: count requests per user per minute with `INCR` and set the expiry on the first
request:

```redis
127.0.0.1:6379> INCR rate:api:user17:202506011015
(integer) 1
127.0.0.1:6379> EXPIRE rate:api:user17:202506011015 60
(integer) 1
```

If the count exceeds the limit, reject with HTTP 429. It is simple, but allows bursts at window
edges (100 requests at 10:15:59 and 100 more at 10:16:00).

**Sliding window log**: store each request's timestamp in a sorted set, remove entries older than
the window with `ZREMRANGEBYSCORE`, and count with `ZCARD`. Exact, but uses memory per request.

**Token bucket**: each user has a bucket that refills at a steady rate up to a maximum; each request
takes one token. It allows short bursts but enforces an average rate. In Redis, a small Lua script
(or Redis Function) reads and updates the bucket atomically. The logic itself is short:

```js
// Token bucket: capacity 5 tokens, refills 1 token per second.
function createBucket(capacity, refillPerSec) {
  return { tokens: capacity, last: 0, capacity, refillPerSec };
}
function allow(bucket, nowSec) {
  const elapsed = nowSec - bucket.last;
  const refilled = bucket.tokens + elapsed * bucket.refillPerSec;
  bucket.tokens = Math.min(bucket.capacity, refilled);
  bucket.last = nowSec;
  if (bucket.tokens >= 1) { bucket.tokens -= 1; return true; }
  return false;
}

const b = createBucket(5, 1);
const requestTimes = [0, 0, 0, 0, 0, 0, 0, 0.5, 1, 1.2, 3, 3, 3];
const log = requestTimes.map((t) => `${t}s:${allow(b, t) ? "ok" : "429"}`);
console.log(log.slice(0, 7).join("  "));
console.log(log.slice(7).join("  "));
```

```text
0s:ok  0s:ok  0s:ok  0s:ok  0s:ok  0s:429  0s:429
0.5s:429  1s:ok  1.2s:429  3s:ok  3s:ok  3s:429
```

The first five requests at t=0 drain the bucket, the next two are rejected, and the bucket refills
by one token per second after that.

:::concept Why atomicity matters for rate limiters
"GET the count, compare, then INCR" from the app is a race: two requests read 99, both decide they
are allowed, both increment. Use operations that read and write in one step: `INCR` (returns the
new value), a `MULTI`/`EXEC` block, or a Lua script. Redis runs a script atomically: no other
command runs in the middle of it, which makes it the standard tool for "read, decide, write"
logic on the server.
:::

### Sessions

Store a session as a hash with a TTL, and refresh the TTL on activity (sliding expiration):

```redis
127.0.0.1:6379> HSET session:9f3ac1 userId 17 role "admin" csrf "k2j4"
(integer) 3
127.0.0.1:6379> EXPIRE session:9f3ac1 1800
(integer) 1
127.0.0.1:6379> HGET session:9f3ac1 userId
"17"
```

Logging out is `DEL session:9f3ac1`, which takes effect immediately (unlike a stateless JWT).
Keep a set `user:17:sessions` of session ids if you need "log out everywhere".

### Distributed locks, and their limits

A lock that several servers respect: `SET` with `NX` (only if absent) and an expiry, using a random
token as the value so only the owner can release it:

```redis
127.0.0.1:6379> SET lock:report:monthly "a1b2c3" NX PX 30000
OK
127.0.0.1:6379> SET lock:report:monthly "z9y8x7" NX PX 30000
(nil)
```

The second caller gets `(nil)`: the lock is taken. Release it with a script that deletes the key
**only if it still holds your token**, otherwise you might delete a lock that expired and was taken
by someone else:

```text
-- unlock.lua: delete the lock only if it still holds our token
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
else
  return 0
end
```

```bash
redis-cli EVAL "$(cat unlock.lua)" 1 lock:report:monthly a1b2c3
# (integer) 1
```

:::warning Redis locks are for efficiency, not correctness
A Redis lock can fail in subtle ways: the holder pauses (garbage collection, a slow network) longer
than the expiry, the lock expires, a second process takes it, and now **two** processes believe they
hold it. Failover can also lose a lock that was not yet replicated. The multi-node **Redlock**
algorithm reduces some risks but is famously debated, because it depends on timing assumptions.
Use Redis locks to avoid duplicate work (two servers generating the same report). When duplicate
execution would corrupt data, protect the data itself: a unique constraint, a conditional update
with a version number, a row lock in PostgreSQL (`SELECT ... FOR UPDATE`), or a **fencing token**
(an increasing number the storage layer checks and rejects if stale).
:::

### Pub/sub vs streams

**Pub/sub** sends a message to every client currently subscribed to a channel:

```redis
127.0.0.1:6379> PUBLISH chat:room:42 "hello"
(integer) 2
```

The reply is the number of subscribers that received it. Pub/sub is **fire-and-forget**: nothing
is stored, and a subscriber that is disconnected misses the message forever. It is good for live
notifications where missing one is fine (typing indicators, "refresh your view" signals, cache
invalidation broadcasts).

**Streams** store messages, support replay, consumer groups, acknowledgements and recovery of
crashed consumers. Use them when every message must be processed.

| | Pub/sub | Streams |
|---|---|---|
| Stored? | No | Yes (until trimmed) |
| Offline consumers | Miss messages | Catch up from their last id |
| Delivery | At most once | At least once (with `XACK`) |
| Load balancing | Every subscriber gets every message | Consumer groups split the work |

### Transactions and scripts

`MULTI` queues commands and `EXEC` runs them together with no other client's commands in between.
`WATCH key` adds optimistic locking: if the watched key changes before `EXEC`, the transaction is
aborted (`EXEC` returns nil) and you retry.

```redis
127.0.0.1:6379> MULTI
OK
127.0.0.1:6379(TX)> DECRBY stock:p7 1
QUEUED
127.0.0.1:6379(TX)> RPUSH orders:queue "order:9001"
QUEUED
127.0.0.1:6379(TX)> EXEC
1) (integer) 39
2) (integer) 1
```

Unlike SQL transactions, there is **no rollback**: if one command fails at run time (for example
the wrong type), the others still apply. For conditional logic, use a Lua script (`EVAL`) or a
Redis Function (Redis 7+), which run atomically.

## Persistence

:::eli10 A photo and a diary
To remember the state of your toy room, you could take a photo every hour (a snapshot), or write
every change in a diary as it happens ("moved the car to the shelf"). The photo is small and quick
to restore from, but you lose everything since the last photo. The diary loses almost nothing, but
it gets long and takes time to replay.
:::

Redis keeps data in memory, so persistence is about surviving restarts:

| Mode | How | Data loss on crash | Notes |
|---|---|---|---|
| **RDB** snapshots | Fork and write the whole dataset to a file periodically | Everything since the last snapshot (minutes) | Compact, fast restarts, good for backups |
| **AOF** (append-only file) | Log every write command; rewrite/compact in the background | With `appendfsync everysec`: about 1 second | `always` is safest but slow |
| RDB + AOF | Both | About 1 second | Common production setting |
| None | Pure cache | Everything | Fine if the data can be rebuilt |

Even with AOF, a Redis **replica** receives writes asynchronously, so a failover can lose the last
writes. The `WAIT numreplicas timeout` command blocks until that many replicas acknowledged previous
writes, which narrows (but does not close) the gap. Treat Redis as the source of truth only for
data you can afford to lose a second of, or rebuild.

## Replication, Sentinel and Cluster

**Replication**: a primary streams its writes to one or more replicas (asynchronously). Replicas
serve reads and stand by for failover.

**Sentinel**: a set of monitoring processes that watch a primary and its replicas, agree (by
quorum) that the primary is down, promote a replica, and tell clients the new address. It gives
high availability for a single dataset that fits on one machine.

**Redis Cluster**: shards data across several primaries (each with replicas). The keyspace is
divided into **16,384 hash slots**; a key's slot is `CRC16(key) mod 16384`, and each primary owns a
range of slots. Clients cache the slot map; if they ask the wrong node, it replies `MOVED` with the
right address.

```js
// Redis Cluster key slot: CRC16 (XMODEM) of the key, or of its {hash tag}, mod 16384.
function crc16(str) {
  let crc = 0;
  for (const byte of new TextEncoder().encode(str)) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}
function keySlot(key) {
  const open = key.indexOf("{");
  if (open !== -1) {
    const close = key.indexOf("}", open + 1);
    if (close > open + 1) key = key.slice(open + 1, close);   // non-empty hash tag
  }
  return crc16(key) % 16384;
}

const keys = ["foo", "user:17:cart", "user:17:profile",
              "{user:17}:cart", "{user:17}:profile"];
for (const k of keys) {
  console.log(k.padEnd(18), keySlot(k));
}
```

```text
foo                12182
user:17:cart       2078
user:17:profile    5649
{user:17}:cart     4440
{user:17}:profile  4440
```

The first line matches what `CLUSTER KEYSLOT foo` returns on a real cluster. Multi-key commands
(`MGET`, `SINTER`, transactions, Lua scripts touching several keys) only work when all keys are in
the **same slot**. `user:17:cart` and `user:17:profile` land in different slots, but with a **hash
tag** (`{user:17}:cart`, `{user:17}:profile`) only the part inside the braces is hashed, so they
land together and can be used in one transaction. Do not overuse one tag, or you create a hot slot.

```mermaid
flowchart LR
  C["Client with slot map"] -->|"slots 0 to 5460"| A["Primary A"]
  C -->|"slots 5461 to 10922"| B["Primary B"]
  C -->|"slots 10923 to 16383"| D["Primary C"]
  A -->|"async replication"| A2["Replica A"]
  B -->|"async replication"| B2["Replica B"]
  D -->|"async replication"| D2["Replica C"]
```

### Other key-value stores

| Store | Notes |
|---|---|
| Valkey | BSD-licensed Redis fork; drop-in for most uses; default on several clouds |
| Memcached | Older, simpler: strings only, multi-threaded, no persistence; still great for plain caching |
| DragonflyDB, KeyDB | Redis-compatible, multi-threaded engines |
| DynamoDB | Managed, durable key-value and document store at any scale (Chapter 5) |
| etcd, ZooKeeper | Small, strongly consistent stores for configuration and coordination, not for app data |
| RocksDB, LMDB | Embedded key-value engines used inside other databases |

## Practice

:::question Q1. Why is every single Redis command atomic, and why does that make INCR safe for counters?
**Answer:** Redis executes commands one at a time on a single thread, so a command runs from start
to finish with no other command interleaved. `INCR` reads, adds and writes in one command, so
concurrent increments from many clients are applied one after another and none is lost, with no
locking in the application.
:::

:::question Q2. Which data structure would you use for (a) a live game leaderboard, (b) "users who liked this post", (c) a capped list of a user's last 20 viewed products, (d) unique daily visitors on a huge site?
**Answer:** (a) Sorted set (`ZADD`/`ZINCRBY`, `ZRANGE … REV`, `ZREVRANK`). (b) Set (`SADD`,
`SISMEMBER`, `SCARD`). (c) List with `LPUSH` + `LTRIM 0 19`. (d) HyperLogLog (`PFADD`/`PFCOUNT`):
about 12 KB per day with ~0.81% error; a set would use memory per visitor.
:::

:::question Q3. What do `TTL` replies of `-1` and `-2` mean? How does Redis actually remove expired keys?
**Answer:** `-1`: the key exists but has no expiry. `-2`: the key does not exist. Expired keys are
removed lazily (checked and deleted when accessed) and actively (a background cycle samples keys
with TTLs and deletes expired ones). Expired keys may linger in memory briefly but are never
returned.
:::

:::question Q4. Your Redis cache fills up and starts rejecting writes with an OOM error. What is the likely configuration problem?
**Answer:** The eviction policy is the default `noeviction`, which makes writes fail when
`maxmemory` is reached. For a cache, set `maxmemory-policy allkeys-lru` (or `allkeys-lfu`) so Redis
evicts old keys instead. Keep `noeviction` only when Redis holds data that must not silently
disappear, such as queues.
:::

:::question Q5. In cache-aside, why should an update delete the cache key instead of writing the new value?
**Answer:** With "update DB, then SET cache", two concurrent updates can write the cache in the
opposite order to the database, leaving an old value cached until the TTL expires (or forever
without one). Deleting the key forces the next read to load the current value from the database.
A TTL on every entry remains a safety net for the small races that remain.
:::

:::question Q6. What is a cache stampede and name three ways to prevent one?
**Answer:** When a popular key expires, many concurrent requests miss at once and all hit the
database with the same expensive query, possibly overloading it. Preventions: single-flight
(one request recomputes, others wait, using a shared promise or a short Redis lock), serving stale
data while one request refreshes in the background, probabilistic early refresh before expiry,
and TTL jitter so many keys don't expire together.
:::

:::question Q7. Why is a Redis lock not enough to protect a bank balance update, and what would you use instead?
**Answer:** The lock holder can be paused (GC, network delay) longer than the lock's expiry, or a
failover can lose the lock, so two processes may both think they hold it. For correctness, rely on
the database: a transaction with `SELECT … FOR UPDATE`, a conditional update
(`UPDATE … WHERE balance >= x`), a version column for optimistic locking, or fencing tokens checked
by storage. Use Redis locks only to avoid wasted duplicate work.
:::

:::question Q8. Why do `MGET user:17:cart user:17:profile` fail on Redis Cluster but `MGET {user:17}:cart {user:17}:profile` work?
**Answer:** Multi-key commands require every key to be in the same hash slot. The first two keys
hash (by CRC16 of the whole key) to different slots, usually on different nodes, so the command is
rejected with a CROSSSLOT error. With a hash tag, only `user:17` (the part in braces) is hashed, so
both keys share one slot.
:::

:::exercise Login rate limiter
The security team wants at most 5 failed login attempts per email address per 15 minutes, after
which logins for that email are blocked until the window passes. Write the Redis commands for
recording a failed attempt and checking the limit, explain why it is safe under concurrency, and
then build the same rule in PostgreSQL for a team without Redis.

**Solution**

In Redis, one key per email per window, incremented atomically:

```redis
127.0.0.1:6379> INCR fail:login:asha@example.com
(integer) 1
127.0.0.1:6379> EXPIRE fail:login:asha@example.com 900 NX
(integer) 1
127.0.0.1:6379> GET fail:login:asha@example.com
"1"
```

`INCR` returns the new count atomically, so concurrent failures are all counted. `EXPIRE … NX`
(Redis 7+) sets the 15-minute expiry only when the key has none, so the window starts at the first
failure. Before checking a password, block the login if the count is 5 or more. A successful login
can `DEL` the key.

In PostgreSQL, a table of attempts and a count over the window:

```sql
-- db: empty
CREATE TABLE login_failures (
  email     text        NOT NULL,
  failed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON login_failures (email, failed_at);

INSERT INTO login_failures (email, failed_at)
SELECT 'asha@example.com', now() - make_interval(mins => m)
FROM generate_series(1, 6) AS m;                       -- 6 failures in the last 6 minutes
INSERT INTO login_failures VALUES ('ben@example.com', now() - interval '20 minutes');

SELECT email,
       count(*) FILTER (WHERE failed_at > now() - interval '15 minutes') AS recent,
       count(*) FILTER (WHERE failed_at > now() - interval '15 minutes') >= 5 AS blocked
FROM login_failures
GROUP BY email
ORDER BY email;
```

```text
      email       | recent | blocked
------------------+--------+---------
 asha@example.com |      6 | t
 ben@example.com  |      0 | f
(2 rows)
```

The PostgreSQL version is a sliding window (it counts the last 15 minutes from now), and old rows
need a periodic `DELETE`. It is perfectly adequate for login traffic; Redis is the better fit for
high-volume API rate limiting.
:::

:::exercise Weekly leaderboard with a user's neighbours
A quiz app shows the top 3 players of the week and, for the current player, the players directly
above and below them. Show the Redis commands, then write the SQL that returns the top 3 and
"Diana's neighbours" from this week's scores: asha 320, ben 410, chen 440, diana 300, ethan 150.

**Solution**

```redis
127.0.0.1:6379> ZADD lb:2025-w23 320 asha 410 ben 440 chen 300 diana 150 ethan
(integer) 5
127.0.0.1:6379> ZRANGE lb:2025-w23 0 2 REV WITHSCORES
1) "chen"
2) "440"
3) "ben"
4) "410"
5) "asha"
6) "320"
127.0.0.1:6379> ZREVRANK lb:2025-w23 diana
(integer) 3
127.0.0.1:6379> ZRANGE lb:2025-w23 2 4 REV WITHSCORES
1) "asha"
2) "320"
3) "diana"
4) "300"
5) "ethan"
6) "150"
127.0.0.1:6379> EXPIRE lb:2025-w23 1209600
(integer) 1
```

Diana's rank is 3 (0-based), so her neighbours are ranks 2 to 4. One key per week plus an expiry
handles the weekly reset. In SQL:

```sql
-- db: empty
CREATE TABLE weekly_scores (player text PRIMARY KEY, score int NOT NULL);
INSERT INTO weekly_scores VALUES
  ('asha', 320), ('ben', 410), ('chen', 440), ('diana', 300), ('ethan', 150);

WITH ranked AS (
  SELECT player, score, row_number() OVER (ORDER BY score DESC) - 1 AS rnk
  FROM weekly_scores
)
SELECT r.rnk, r.player, r.score,
       CASE WHEN r.rnk < 3 THEN 'top 3' ELSE 'neighbour' END AS why
FROM ranked r, (SELECT rnk FROM ranked WHERE player = 'diana') me
WHERE r.rnk < 3 OR r.rnk BETWEEN me.rnk - 1 AND me.rnk + 1
ORDER BY r.rnk;
```

```text
 rnk | player | score |    why
-----+--------+-------+-----------
   0 | chen   |   440 | top 3
   1 | ben    |   410 | top 3
   2 | asha   |   320 | top 3
   3 | diana  |   300 | neighbour
   4 | ethan  |   150 | neighbour
(5 rows)
```

Asha appears once even though she is both in the top 3 and Diana's neighbour. At large scale the
sorted set wins because `ZREVRANK` is O(log n), while the SQL ranks every row per request (unless
you cache it).
:::

:::exercise Cache a slow dashboard query safely
A "sales by category" dashboard query takes 2 seconds and is opened by 500 staff every morning at
9:00. The numbers may be up to 5 minutes old. Design the caching: key name, TTL, how to avoid a
stampede at 9:00, and what happens when the cache is down. Then run the query itself on the shop
data to see what would be cached.

**Solution**

- Key: `dash:sales-by-category:v1` (the `v1` lets you change the shape without clashing with old
  entries).
- TTL: 300 seconds plus jitter, matching the business answer "5 minutes stale is fine".
- Stampede: single-flight with a Redis lock. The first request that misses does
  `SET lock:dash:sales NX PX 10000`, runs the query and fills the cache; others briefly retry the
  cache or get the previous value. Better still, a scheduled job refreshes the key every 4 minutes,
  so users never miss at all (cache warming).
- Cache down: catch Redis errors and fall back to the database with a concurrency limit, and alert.
  The cache must speed things up, never become a single point of failure.

```sql
SELECT coalesce(parent.name, c.name) AS top_category,
       sum(oi.quantity * oi.unit_price) AS revenue
FROM order_items oi
JOIN orders o     ON o.id = oi.order_id AND o.status <> 'cancelled'
JOIN products p   ON p.id = oi.product_id
JOIN categories c ON c.id = p.category_id
LEFT JOIN categories parent ON parent.id = c.parent_id AND parent.parent_id IS NULL
GROUP BY 1
ORDER BY revenue DESC;
```

```text
  top_category  | revenue
----------------+---------
 Electronics    | 9561.90
 Audio          |  976.96
 Books          |  574.43
 Home & Kitchen |  422.00
(4 rows)
```

Audio's parent is Accessories (not a top-level category), so Audio products are reported under
their own name here. A real dashboard would walk the full category tree with `WITH RECURSIVE`
(Volume 2, Chapter 1). Either way, the result is a handful of rows: tiny to cache as one JSON
string.
:::

:::remember
- Redis is an in-memory data structure server: single-threaded command execution makes every
  command atomic and latency sub-millisecond, but data must fit in RAM.
- Pick the structure for the job: strings (cache, counters), hashes (objects), lists (recent items),
  sets (membership), sorted sets (rankings, time indexes), streams (durable events), bitmaps and
  HyperLogLog (compact counting), JSON (documents).
- Every cache key needs a TTL; caches need an eviction policy such as `allkeys-lru`. Never run
  `KEYS` in production.
- Cache-aside is the default pattern: read through the cache, write the database, then delete the
  key. Prevent stampedes with single-flight, stale-while-revalidate and TTL jitter.
- Use atomic operations (`INCR`, `SET NX`, Lua scripts) for rate limiters, counters and locks.
- Redis locks avoid duplicate work; correctness needs database constraints, conditional updates or
  fencing tokens.
- Pub/sub is fire-and-forget; streams with consumer groups give at-least-once processing.
- RDB snapshots lose minutes, AOF about a second; replication is asynchronous. Redis Cluster splits
  keys over 16,384 slots; use hash tags for multi-key operations. Valkey is the BSD-licensed fork.
:::
