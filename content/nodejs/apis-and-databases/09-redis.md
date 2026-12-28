# Redis

:::goals
- Know what Redis is good for
- Use it as a cache with an expiry time
- Limit requests, count and lock
- Avoid the typical mistakes
:::

## Memory for everybody

:::eli10 The whiteboard in the hall
In the hall hangs a whiteboard. Everybody can quickly write something on it, and all others see it at once. For important things, there is the filing cabinet. The board is only for what you need quickly, and if somebody wipes it, no harm is done.
:::

**Redis** keeps data in memory: about 0.2 ms per command, more than 100,000 per second. All your processes see the same data. That is exactly what is missing if you have several servers. (**Valkey** is a free offshoot with the same commands.)

```js local
import Redis from "ioredis";

const redis = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 2, connectTimeout: 3000, commandTimeout: 1000, keyPrefix: `t${process.pid}:` });
redis.on("error", (e) => console.error("redis:", e.message));

await redis.set("greeting", "hello", "EX", 60);                     // expires after 60 seconds
console.log(await redis.get("greeting"), await redis.ttl("greeting"), await redis.get("nothing"));

console.log(await redis.incr("views:7"), await redis.incrby("views:7", 10));                      // counter
await redis.hset("user:7", { name: "Ana", city: "Bonn" });                                        // object
console.log(await redis.hgetall("user:7"));
await redis.zadd("scores", 120, "ana", 95, "bo", 200, "cy");                                       // ranking
console.log(await redis.zrevrange("scores", 0, 1, "WITHSCORES"));
await redis.lpush("recent", "a", "b", "c"); await redis.ltrim("recent", 0, 1);                      // the last two
console.log(await redis.lrange("recent", 0, -1), await redis.sadd("tags", "x", "x", "y"));
redis.disconnect();
```

```text
hello 60 null
1 11
{ name: 'Ana', city: 'Bonn' }
[ 'cy', '200', 'ana', '120' ]
[ 'c', 'b' ] 2
```

Two clients are common: **ioredis** (shown here, also used by BullMQ) and **redis** (the official one).

## Cache

```mermaid
flowchart TD
  A["Request"] --> B{"In Redis?"}
  B -- "yes (hit)" --> C["Answer"]
  B -- "no (miss)" --> D[("Database")]
  D --> E["Store in Redis, 60 s"] --> C
```

```js local
import Redis from "ioredis";
const redis = new Redis(process.env.REDIS_URL, { keyPrefix: `t${process.pid}:` });

const running = new Map();
async function cached(key, seconds, load) {
  try { const hit = await redis.get(key); if (hit !== null) return JSON.parse(hit); }
  catch (e) { console.error("cache is down, going on without it"); }
  if (running.has(key)) return running.get(key);                        // somebody is already loading: wait for them
  const promise = load().then(async (value) => {
    const spread = Math.round(seconds * (0.9 + Math.random() * 0.2));   // do not let everything expire together
    await redis.set(key, JSON.stringify(value), "EX", spread).catch(() => {});
    return value;
  }).finally(() => running.delete(key));
  running.set(key, promise);
  return promise;
}

let queries = 0;
const loadProduct = async () => { queries++; return { id: 7, name: "tea" }; };
const results = await Promise.all(Array.from({ length: 5 }, () => cached("product:7", 60, loadProduct)));
await cached("product:7", 60, loadProduct);
console.log(results.length, "answers,", queries, "query");

await redis.del("product:7");                                            // after a change: delete, do not overwrite
await cached("product:7", 60, loadProduct);
console.log(queries);
redis.disconnect();
```

```text
5 answers, 1 query
2
```

The rules:

1. **Always an expiry time.** Without it, memory fills up, and mistakes stay for ever.
2. After a change in the database: **delete** the key.
3. If Redis is down, the app must go on (more slowly).
4. Many requests for the same missing key: load only once (`running`).
5. Never cache what must be right (stock when buying, balances).

## Limiting requests

"Read, calculate, write" from several servers is a race. A small **Lua script** runs in Redis in one step:

```js local
import Redis from "ioredis";
const redis = new Redis(process.env.REDIS_URL, { keyPrefix: `t${process.pid}:` });

redis.defineCommand("hit", { numberOfKeys: 1, lua: `
  local n = redis.call('INCR', KEYS[1])
  if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
  return {n, redis.call('TTL', KEYS[1])}` });

async function allow(who, limit, seconds) {
  const [count, ttl] = await redis.hit(`rate:${who}`, seconds);
  return { ok: count <= limit, left: Math.max(0, limit - count), retryAfter: count > limit ? ttl : 0 };
}
for (let i = 0; i < 4; i++) console.log(await allow("ana", 3, 60));
redis.disconnect();
```

```text
{ ok: true, left: 2, retryAfter: 0 }
{ ok: true, left: 1, retryAfter: 0 }
{ ok: true, left: 0, retryAfter: 0 }
{ ok: false, left: 0, retryAfter: 60 }
```

Why a script? If the program crashed between `INCR` and `EXPIRE`, the counter would remain for ever, and the user would be locked out for ever.

## A lock

Only one process may create the daily report:

```js local
import { randomUUID } from "node:crypto";
import Redis from "ioredis";
const redis = new Redis(process.env.REDIS_URL, { keyPrefix: `t${process.pid}:` });

async function withLock(name, seconds, work) {
  const me = randomUUID();
  if ((await redis.set(`lock:${name}`, me, "EX", seconds, "NX")) !== "OK") return "somebody else is doing it";
  try { return await work(); }
  finally {                                                             // only remove MY lock
    await redis.eval("if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end", 1, `lock:${name}`, me);
  }
}
const report = () => new Promise((ok) => setTimeout(ok, 20, "report created"));
console.log(await Promise.all([withLock("report", 30, report), withLock("report", 30, report)]));
redis.disconnect();
```

```text
[ 'report created', 'somebody else is doing it' ]
```

This prevents double work, but it is no absolute guarantee: if the work takes longer than the expiry time, a second one begins. If it must never happen twice, let a `UNIQUE` rule in the database decide.

## Sessions, messages, queues

- **Sessions**: `session:<id>` as JSON with an expiry time. All servers know the user, and logging out is `DEL`.
- **Pub/sub**: messages to all processes, for example for WebSockets (chapter 12). Whoever is not listening misses them.
- **Queues**: the package **BullMQ** builds on Redis (chapter 12).

## Good to know

| Mistake | Better |
|---|---|
| `KEYS *` in production blocks everything | `SCAN` |
| a hundred commands one after the other | `pipeline()`: all at once |
| values of 10 MB | small values; big things into the object store |
| memory full | set `maxmemory` and `maxmemory-policy` (`allkeys-lru` for a cache, `noeviction` for queues) |
| cache and queue in the same Redis | two instances: they need different rules |
| Redis open on the internet | private network, password, TLS |

```js local
import Redis from "ioredis";
const redis = new Redis(process.env.REDIS_URL, { keyPrefix: `t${process.pid}:` });
const pipe = redis.pipeline();
for (let i = 0; i < 100; i++) pipe.set(`p:${i}`, i, "EX", 30);
const answers = await pipe.exec();
console.log(answers.length, "commands, one round trip, errors:", answers.filter(([error]) => error).length);
redis.disconnect();
```

```text
100 commands, one round trip, errors: 0
```

## Practice

:::question Q1. What is Redis especially good for?
**Answer:** For fast, short-lived data that several processes share: cache, sessions, counters, limits, queues.
:::

:::question Q2. Why should every cache key have an expiry time?
**Answer:** Otherwise memory fills up, and a wrong or old value would stay for ever.
:::

:::question Q3. What do you do with the cache if a product is changed?
**Answer:** Delete the key after the commit in the database. The next request loads it anew.
:::

:::question Q4. What is a cache stampede?
**Answer:** A popular key expires, and hundreds of requests ask the database at the same moment. Load only once and scatter the expiry times.
:::

:::question Q5. Why does releasing a lock check the value?
**Answer:** The own lock may have expired, and somebody else has it now. Without the check, you would delete theirs.
:::

:::exercise Who is online?
Show how many users have been active in the last 5 minutes, with a sorted set.

**Solution**

```js local
import Redis from "ioredis";
const redis = new Redis(process.env.REDIS_URL, { keyPrefix: `t${process.pid}:` });

const seen = (user, now) => redis.zadd("online", now, user);
async function online(now) {
  await redis.zremrangebyscore("online", 0, now - 300);
  return redis.zcard("online");
}
await seen("ana", 1000); await seen("bo", 1200); await seen("ana", 1250);
console.log(await online(1260), await online(1520));
redis.disconnect();
```

```text
2 1
```

The score is the time. Each user appears only once, with their latest time.
:::

:::exercise Is this safe?
```js norun
const stock = Number(await redis.get("stock:7"));
if (stock > 0) { await redis.set("stock:7", stock - 1); await createOrder(); }
```

**Solution**

No: two requests read the same value (lost update), and if Redis restarts, the number may be gone. Stock belongs in the database: `UPDATE … SET stock = stock - 1 WHERE id = 7 AND stock > 0`. If Redis is really to protect against a rush, then `DECR` in one step and the database as the truth behind it.
:::

:::remember
- Fast, shared, short-lived; the truth stays in the database.
- Cache: expiry time, delete after changes, go on without it.
- Several steps in one: Lua script.
- Locks with `NX`, expiry time and your own value.
- `pipeline` for many commands, never `KEYS *`.
:::
