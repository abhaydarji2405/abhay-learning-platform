# Redis: Cache, Limits and Sessions

:::goals
- Explain what Redis is good for
- Build a cache with an expiry time
- Limit the number of requests
- Store sessions and use locks
- Avoid the usual cache problems
:::

## The memory next to the desk

:::eli10 The sticky note
You need a phone number ten times a day. It stands in a thick folder in the cellar. After the first time, you write it on a sticky note on your screen. That is much quicker. But if the number changes, your note is wrong. So you throw it away every evening.
:::

**Redis** keeps data in memory. An answer takes less than a millisecond. It knows more than text: numbers, lists, sets, sorted sets, hashes, streams.

Redis is an addition, not your main database. Ask for everything you put in: "What happens if this is suddenly gone?" The answer should be "it gets a bit slower".

```python norun
from redis.asyncio import Redis

redis = Redis.from_url(settings.redis_url, decode_responses=True)    # one for the app
```

In this chapter, `fakeredis` stands in for the server, with the same commands:

```python local
import asyncio
from fakeredis.aioredis import FakeRedis

async def main():
    r = FakeRedis(decode_responses=True)
    await r.set("greeting", "hello", ex=60)          # gone after 60 seconds
    print(await r.get("greeting"), await r.ttl("greeting"), await r.get("nothing"))
    print(await r.incr("visits"), await r.incr("visits"))
    await r.hset("user:7", mapping={"name": "Ana", "city": "Rome"})
    print(await r.hgetall("user:7"))
    await r.zadd("scores", {"ana": 50, "bo": 80, "cy": 65})
    print(await r.zrevrange("scores", 0, 1, withscores=True))

asyncio.run(main())
```

```text
hello 60 None
1 2
{'name': 'Ana', 'city': 'Rome'}
[('bo', 80.0), ('cy', 65.0)]
```

Name your keys with a system: `shop:product:7:v1`. Then you know what belongs to what.

## Cache-aside

```mermaid
flowchart TD
  A["Request for product 7"] --> B{"In the cache?"}
  B -- hit --> C["Answer in 1 ms"]
  B -- miss --> D["Ask the database, 30 ms"]
  D --> E["Store it for 60 s"]
  E --> F["Answer"]
```

```python local
import asyncio
from collections.abc import Awaitable, Callable
from fakeredis.aioredis import FakeRedis
from pydantic import BaseModel

class Product(BaseModel):
    id: int
    name: str

async def cached[T: BaseModel](redis, key: str, model: type[T], seconds: int,
                               load: Callable[[], Awaitable[T]]) -> T:
    if (text := await redis.get(key)) is not None:
        return model.model_validate_json(text)
    value = await load()
    await redis.set(key, value.model_dump_json(), ex=seconds)
    return value

async def main():
    redis = FakeRedis(decode_responses=True)
    queries = 0

    async def from_database():
        nonlocal queries
        queries += 1
        return Product(id=7, name="Tea")

    for _ in range(3):
        p = await cached(redis, "product:7:v1", Product, 60, from_database)
    await redis.delete("product:7:v1")                    # after a change
    await cached(redis, "product:7:v1", Product, 60, from_database)
    print(p, "database asked:", queries)

asyncio.run(main())
```

```text
id=7 name='Tea' database asked: 2
```

When a product changes: first save to the database, then **delete** the key. Deleting is safer than writing the new value, because two writers can overtake each other.

:::warning Three cache problems
- **Old data.** Always set an expiry time, even if you also delete keys. Then a mistake repairs itself.
- **Stampede.** A popular key expires, and 1,000 requests ask the database at the same moment. Let only one of them load it (a lock), and add some chance to the expiry time.
- **Private data under a common key.** `cache["/me"]` for everybody shows Ana's data to Bo. The user must be part of the key.
:::

What is worth caching? Things that are read often, change rarely, and are expensive. Measure first: a good index is often enough.

## Rate limiting

:::eli10 The roller coaster
Only 20 people per minute can ride. At the entrance somebody counts. Number 21 has to wait for the next minute.
:::

```python local
import asyncio
from fakeredis.aioredis import FakeRedis
from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.testclient import TestClient

redis = FakeRedis(decode_responses=True)

class RateLimit:
    def __init__(self, times: int, seconds: int):
        self.times, self.seconds = times, seconds

    async def __call__(self, request: Request, response: Response):
        who = request.headers.get("x-api-key") or request.client.host
        key = f"limit:{request.scope['route'].path}:{who}"
        async with redis.pipeline(transaction=True) as p:
            count, _, ttl = await p.incr(key).expire(key, self.seconds, nx=True).ttl(key).execute()
        headers = {"RateLimit-Limit": str(self.times),
                   "RateLimit-Remaining": str(max(0, self.times - count))}
        if count > self.times:
            raise HTTPException(429, "too many requests", headers | {"Retry-After": str(ttl)})
        response.headers.update(headers)

app = FastAPI()

@app.get("/search", dependencies=[Depends(RateLimit(times=2, seconds=60))])
async def search():
    return "results"

with TestClient(app) as client:
    for _ in range(3):
        r = client.get("/search")
        print(r.status_code, r.headers["ratelimit-remaining"], r.headers.get("retry-after"))
```

```text
200 1 None
200 0 None
429 0 60
```

The counter must be in Redis and not in a Python variable: with four workers, each would count alone, and the limit would be four times as high.

This is a *fixed window*. At the border between two minutes, twice the number can pass. A *sliding window* or *token bucket* is fairer. For login and password reset, use strict limits for each account **and** each address.

## Sessions

```python local
import asyncio
import secrets
from fakeredis.aioredis import FakeRedis

redis = FakeRedis(decode_responses=True)
WEEK = 7 * 24 * 3600

async def login(user_id: int) -> str:
    token = secrets.token_urlsafe(32)              # goes into an httponly cookie
    await redis.set(f"session:{token}", user_id, ex=WEEK)
    return token

async def user_of(token: str) -> int | None:
    user_id = await redis.getex(f"session:{token}", ex=WEEK)    # read and extend
    return int(user_id) if user_id else None

async def main():
    token = await login(7)
    print(await user_of(token), await user_of("guess"))
    await redis.delete(f"session:{token}")         # logout works at once
    print(await user_of(token))

asyncio.run(main())
```

```text
7 None
None
```

## A lock for several servers

"Only one server may send the daily report":

```python norun
async with redis.lock("lock:daily-report", timeout=60, blocking=False):
    await send_report()
```

`timeout` frees the lock if the server crashes. If the work takes longer than that, two may be busy at the same time. For money, use locks of the database.

## If Redis is not there

Decide for each use what happens if Redis does not answer. Cache: go on with the database. Rate limit: usually let the request through. Sessions: 503. Set short time limits: `Redis.from_url(url, socket_timeout=0.5, socket_connect_timeout=0.5)`. A cache must not make the app slower.

Also set a maximum in Redis itself: `maxmemory 1gb` and `maxmemory-policy allkeys-lru` for a pure cache. Then it throws away what has not been used for a long time. For queues and sessions, use another instance with `noeviction`.

## Practice

:::question Q1. What is cache-aside?
**Answer:** The app first looks into the cache. If the value is missing, it loads it from the database and stores it in the cache for next time.
:::

:::question Q2. Why always set an expiry time?
**Answer:** If deleting a key is forgotten or fails, wrong data disappears after some time by itself.
:::

:::question Q3. Why is a counter in a Python variable not enough for rate limits?
**Answer:** Each worker and each server has its own memory. Only a common place counts everything.
:::

:::question Q4. What is a cache stampede?
**Answer:** A popular entry expires, and many requests load the same thing at the same time. A lock or slightly random expiry times help.
:::

:::question Q5. What is the advantage of a session in Redis over a JWT?
**Answer:** It can be ended at once by deleting the key. A JWT is valid until it expires.
:::

:::exercise A scoreboard
Write `add_points(player, n)` and `top(n)` with a sorted set, plus the rank of a player.

**Solution**

```python local
import asyncio
from fakeredis.aioredis import FakeRedis

r = FakeRedis(decode_responses=True)

async def add_points(player, n): return await r.zincrby("board", n, player)
async def top(n): return await r.zrevrange("board", 0, n - 1, withscores=True)
async def rank(player):
    place = await r.zrevrank("board", player)
    return None if place is None else place + 1

async def main():
    for player, n in [("ana", 10), ("bo", 30), ("ana", 25), ("cy", 5)]:
        await add_points(player, n)
    print(await top(2), await rank("cy"), await rank("di"))

asyncio.run(main())
```

```text
[('ana', 35.0), ('bo', 30.0)] 3 None
```

The set is always sorted. With millions of players, this takes less than a millisecond.
:::

:::exercise Protect against the stampede
Change `cached` so that only one request loads the value, and the others wait for a moment.

**Solution**

```python local
import asyncio
from fakeredis.aioredis import FakeRedis

r = FakeRedis(decode_responses=True)
loads = 0

async def load():
    global loads
    loads += 1
    await asyncio.sleep(0.02)
    return "value"

async def cached(key):
    for _ in range(50):
        if (v := await r.get(key)) is not None:
            return v
        if await r.set(f"lock:{key}", "1", nx=True, ex=5):     # only the first one succeeds
            try:
                v = await load()
                await r.set(key, v, ex=60)
                return v
            finally:
                await r.delete(f"lock:{key}")
        await asyncio.sleep(0.01)
    return await load()                                        # do not wait forever

async def main():
    results = await asyncio.gather(*(cached("k") for _ in range(100)))
    print(set(results), "loads:", loads)

asyncio.run(main())
```

```text
{'value'} loads: 1
```

`SET … NX` ("only if it does not exist") is the smallest lock there is.
:::

:::remember
- Redis is fast memory for cache, counters, sessions and locks.
- Cache-aside: look, load, store with an expiry time, delete after changes.
- Common counters for rate limits, with 429 and `Retry-After`.
- Private data needs the user in the key.
- Plan what happens when Redis is down.
:::
