# Caching and Data Architecture

:::goals
- Map the caching layers from the browser to the database and the latency each one saves
- Choose an invalidation strategy and avoid the stale-write race that breaks most caches
- Design TTLs with jitter, stale-while-revalidate and negative caching, and stop stampedes
- Apply CQRS: separate write models from read models, including materialized views
- Build an event store in PostgreSQL, rebuild state from events and project read models
- Decide data ownership between microservices and publish data contracts
- Run polyglot persistence on purpose: one source of truth, everything else derived
:::

Chapter 4 introduced Redis and the classic caching patterns (cache-aside, read-through,
write-through, write-behind) and the cache stampede. This chapter zooms out to architecture:
where caches live in a whole system, how to keep them correct, and the bigger patterns for
shaping data flows: CQRS, event sourcing, data ownership between services, and using several
databases without creating chaos.

## The Caching Layers

:::eli10 The fridge, the supermarket and the farm
When you want milk, you check the fridge first (seconds). If it is empty, you go to the
supermarket (minutes). The supermarket gets its milk from a farm (days). Each place closer to
you is faster but holds less and can run out of date. A computer system stacks caches the same
way: the closer to the user, the faster and the staler.
:::

A request can be answered at many points before it reaches the database:

```mermaid
flowchart LR
  U["Browser cache"] --> CDN["CDN edge cache"]
  CDN --> RP["Reverse proxy or API gateway cache"]
  RP --> APP["App server: in-process cache"]
  APP --> R["Distributed cache: Redis or Valkey"]
  R --> DB["PostgreSQL: shared_buffers and OS page cache"]
  DB --> DISK["Disk"]
```

| Layer | Typical latency | Scope | Invalidate by | Good for |
|---|---|---|---|---|
| Browser (HTTP cache) | 0 ms (no request) | One user | `Cache-Control` max-age, `ETag` revalidation | Static assets, per-user API responses |
| CDN edge | 5–30 ms | All users near an edge | TTL (`s-maxage`), purge by URL or tag | Public pages, images, catalogue JSON |
| In-process (LRU map) | ~0.1–1 µs | One app instance | TTL, pub/sub broadcast | Config, feature flags, tiny hot sets |
| Distributed cache (Redis) | 0.2–1 ms in the same zone | All app instances | Delete key, TTL, versioned keys | Sessions, computed objects, counters |
| Database buffer cache | ~0.1 ms + query time | Database server | Automatic | Everything; it is always on |
| Precomputed tables / materialized views | One indexed read | Database | Refresh or incremental update | Expensive aggregates, read models |

The value of a cache depends on its **hit ratio** (the share of requests it can answer).
Effective latency is `hit_ratio × hit_latency + (1 − hit_ratio) × miss_latency`:

```sql
SELECT hit_ratio,
       round(hit_ratio * 0.5 + (1 - hit_ratio) * (0.5 + 20), 2) AS avg_ms,
       round((1 - hit_ratio) * 10000) AS db_queries_per_10k_requests
FROM unnest(ARRAY[0.50, 0.90, 0.99]) AS hit_ratio;
```

```text
 hit_ratio | avg_ms | db_queries_per_10k_requests
-----------+--------+-----------------------------
      0.50 |  10.50 |                        5000
      0.90 |   2.50 |                        1000
      0.99 |   0.70 |                         100
(3 rows)
```

With a 0.5 ms cache lookup in front of a 20 ms query, going from 90% to 99% hits cuts the
database load by 10× and average latency by about 5×. The last few percent of hit ratio are
worth a lot, which is why TTL and key design matter.

:::warning Caches hide capacity problems
At 99% hits, the database only sees 1% of traffic. If the cache is flushed (deploy, restart,
eviction storm), the database suddenly gets 100× its usual load and falls over, which keeps
the cache cold. Size the database to survive at least a partial cold start, warm caches
gradually, and protect the database with single-flight loading and rate limits.
:::

### HTTP and CDN caching in one paragraph

For public data, the cheapest cache is the one that never reaches your servers. Send
`Cache-Control: public, max-age=60, s-maxage=300, stale-while-revalidate=600`: browsers keep
the response for a minute, the CDN for five, and after that the CDN may serve the old copy for
up to ten more minutes while it fetches a fresh one in the background. Tag responses with
surrogate keys (for example `product-8`) so a product update can purge exactly the pages that
show it. For per-user data, use `private` and `ETag` so browsers revalidate cheaply with a
`304 Not Modified`.

## Keeping Caches Correct: Invalidation

:::eli10 The out-of-date menu board
A café changes the price of hot chocolate but forgets to update the menu board. Customers see
the old price until someone notices. Either the board gets wiped every morning (expiry), or
whoever changes a price must also update the board right away (invalidation). Forgetting one
board is the classic bug.
:::

"There are only two hard things in computer science: cache invalidation and naming things."
The strategies:

| Strategy | How | Staleness | Risk |
|---|---|---|---|
| TTL only | Entries expire after N seconds | Up to N seconds | Simple; stale until expiry |
| Delete on write | After the DB commit, delete the cache key | Short race windows | Forgetting a code path; races |
| Write-through | Write the new value to the cache after the DB commit | Short race windows | Caches data nobody reads |
| Versioned keys | Key includes a version: `product:8:v17` | None for readers who know the version | Old keys linger until TTL |
| Event-driven (CDC) | Consume change events (Debezium, chapter 8) and invalidate | Sub-second | Pipeline to operate; catches every writer |

Two rules make every strategy safer: **always set a TTL** (even with explicit invalidation, as
a safety net for bugs), and **invalidate after the database commit**, never before (otherwise a
reader can refill the cache with old data before your transaction commits).

### The stale-set race

Even "delete after commit" has a classic race with cache-aside readers:

```text
 Reader (cache miss)                     | Writer
-----------------------------------------+-----------------------------------------
 GET product:8  -> miss                  |
 SELECT ... -> price 249.00 (old)        |
                                         | UPDATE products SET price = 229.00
                                         | COMMIT
                                         | DEL product:8
 SET product:8 = 249.00  (old!)          |
   -- cache now holds the old price until the TTL expires
```

Fixes used in production:

- **Short TTLs** bound the damage (seconds to minutes for prices and stock).
- **Version checks**: store a version (an `updated_at` or a `version` column) with each cached
  value, and only overwrite a cached entry with a newer version. In Redis this is a small Lua
  script or a `WATCH`/`MULTI` transaction.
- **Leases**: on a miss the cache hands out a token; a delete invalidates outstanding tokens,
  so the late `SET` from the slow reader is rejected (described in Facebook's memcache paper).
- **Delayed double delete**: delete again a second or two after the write. Cheap but
  probabilistic.

Here is the version check, using a table to stand in for the cache:

```sql
-- A cache entry remembers which version of the row it holds
CREATE TABLE cache (key text PRIMARY KEY, value jsonb NOT NULL, version bigint NOT NULL);

CREATE FUNCTION cache_set(k text, v jsonb, ver bigint) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO cache AS c VALUES (k, v, ver)
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, version = EXCLUDED.version
    WHERE EXCLUDED.version > c.version;          -- never go backwards
  RETURN CASE WHEN FOUND THEN 'stored v' || ver ELSE 'rejected stale v' || ver END;
END $$;

-- The writer commits price 229.00 as version 2 and refreshes the cache ...
SELECT cache_set('product:8', '{"price": 229.00}', 2) AS writer;
-- ... then the slow reader finally tries to store what it read earlier (version 1)
SELECT cache_set('product:8', '{"price": 249.00}', 1) AS slow_reader;
SELECT key, value, version FROM cache;
```

```text
  writer
-----------
 stored v2
(1 row)

    slow_reader
-------------------
 rejected stale v1
(1 row)

    key    |       value       | version
-----------+-------------------+---------
 product:8 | {"price": 229.00} |       2
(1 row)
```

## Designing TTLs and Surviving Expiry

A TTL is a business decision: **how stale may this be, and what does a miss cost?**

| Data | Change rate | Staleness OK | Suggested approach |
|---|---|---|---|
| Product description, images | Rare | Minutes to hours | CDN + long TTL + purge on edit |
| Price, stock shown on listing pages | Frequent | Seconds | Short TTL (10–60 s); exact check at checkout |
| User session | Per login | None (security) | Redis with TTL = session timeout, delete on logout |
| Feature flags, config | Rare | Seconds | In-process cache, 10–30 s TTL or push updates |
| "User not found" results | Rare | Seconds | Negative caching with a short TTL |
| Expensive report | Daily | Hours | Precompute into a table; cache the result |

Techniques that matter at scale:

- **Jitter**: if 50,000 keys are cached at the same moment with the same TTL, they all expire
  together and hit the database together. Add ±10% randomness to each TTL.
- **Single-flight (request coalescing)**: when a hot key misses, only one request loads it;
  the others wait for that result instead of all querying the database.
- **Stale-while-revalidate / soft TTL**: keep serving the old value for a short grace period
  while one background task refreshes it. Users never wait for a miss on hot keys.
- **Negative caching**: cache "not found" briefly, so bots requesting random ids do not reach
  the database every time.
- **Early refresh**: refresh hot keys shortly before expiry (probabilistic early expiration).

The simulation fires 1,000 simultaneous requests at an expired key, with and without
single-flight, then shows jittered TTLs:

```js
// 1,000 requests arrive at once for a key whose cache entry just expired.
let dbCalls = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function loadFromDb(key) {          // a 50 ms query
  dbCalls++;
  await sleep(50);
  return `value of ${key}`;
}

function naiveCache() {
  const cache = new Map();
  return async (key) => {
    if (cache.has(key)) return cache.get(key);
    const v = await loadFromDb(key);      // every miss goes to the database
    cache.set(key, v);
    return v;
  };
}
function singleFlightCache() {
  const cache = new Map(), inFlight = new Map();
  return async (key) => {
    if (cache.has(key)) return cache.get(key);
    if (!inFlight.has(key)) {             // the first miss starts the load ...
      inFlight.set(key, loadFromDb(key).then((v) => {
        cache.set(key, v);
        inFlight.delete(key);
        return v;
      }));
    }
    return inFlight.get(key);             // ... everyone else awaits the same promise
  };
}

async function burst(name, get) {
  dbCalls = 0;
  await Promise.all(Array.from({ length: 1000 }, () => get("product:8")));
  console.log(`${name}: 1000 requests -> ${dbCalls} database queries`);
}

async function main() {
  await burst("naive cache-aside", naiveCache());
  await burst("single-flight    ", singleFlightCache());

  // TTL jitter: spread the expiry of keys cached at the same moment
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const ttls = Array.from({ length: 5 }, () => Math.round(300 * (0.9 + 0.2 * rand())));
  console.log("TTLs with +/-10% jitter:", ttls.join(", "), "seconds");
}
main();
```

```text
naive cache-aside: 1000 requests -> 1000 database queries
single-flight    : 1000 requests -> 1 database queries
TTLs with +/-10% jitter: 270, 325, 287, 283, 314 seconds
```

The in-process version above coalesces requests within one app instance. With 50 instances
you still get up to 50 queries; for cross-instance coalescing, use a short Redis lock
(`SET key:lock 1 NX PX 5000`) so one instance refreshes while others serve stale data.

:::tip What not to cache
Do not cache what is cheap to compute or rarely re-read, data that must be exact at the moment
of use (stock at checkout, account balance before a transfer), or per-user data that explodes
the key space. Every cache adds a consistency problem; add one when measurements show a hot,
expensive, repeatable read.
:::

## CQRS: Separate Models for Writing and Reading

:::eli10 The kitchen and the menu board
In a restaurant, the kitchen works from order tickets: precise, one dish at a time, checked
carefully. The menu board on the wall is a different thing: big, simple, made for reading at a
glance. Nobody cooks from the menu board, and nobody reads the kitchen tickets to decide what
to order. Each is shaped for its job.
:::

**CQRS** (command query responsibility segregation) splits the model you **write** to from the
models you **read** from:

- **Commands** (place order, change price) go to a **write model**: normalized tables with
  constraints and transactions, designed for correctness (everything you learned in Volume 2).
- **Queries** read from one or more **read models**: denormalized, precomputed, shaped exactly
  like the screen or API that uses them (a product page document, a customer dashboard row,
  a search index).
- Read models are **derived**: updated from the write model (synchronously in the same
  transaction, or asynchronously via events or CDC) and can be rebuilt from scratch.

```mermaid
flowchart LR
  C["Commands: place order, update price"] --> W["Write model: normalized tables"]
  W -->|"same transaction, trigger or refresh"| RM1["Read model: materialized view"]
  W -->|"events or CDC, async"| RM2["Read model: search index"]
  W -->|"events or CDC, async"| RM3["Read model: Redis leaderboard"]
  Q["Queries: product page, search, dashboard"] --> RM1
  Q --> RM2
  Q --> RM3
```

The simplest read model lives in the same database. This materialized view precomputes the
whole product page as a JSON document, one row per product, so the API does a single
primary-key lookup instead of four joins and two aggregates:

```sql
CREATE MATERIALIZED VIEW product_page AS
SELECT p.id,
       jsonb_build_object(
         'name',     p.name,
         'price',    p.price,
         'category', c.name,
         'in_stock', p.stock > 0,
         'rating',   (SELECT round(avg(rating), 1) FROM reviews r
                      WHERE r.product_id = p.id),
         'reviews',  (SELECT count(*) FROM reviews r WHERE r.product_id = p.id),
         'sold',     (SELECT coalesce(sum(quantity), 0) FROM order_items oi
                      WHERE oi.product_id = p.id)
       ) AS doc
FROM products p LEFT JOIN categories c ON c.id = p.category_id;
CREATE UNIQUE INDEX ON product_page (id);

SELECT d.key, d.value
FROM product_page, jsonb_each(doc) AS d
WHERE id = 8;
```

```text
   key    |             value
----------+-------------------------------
 name     | "Noise-Cancelling Headphones"
 sold     | 3
 price    | 249.00
 rating   | 5.0
 reviews  | 1
 category | "Audio"
 in_stock | true
(7 rows)
```

After a write (a new review, a price change) the view is refreshed, on a schedule or by a job
reacting to the change, with `REFRESH MATERIALIZED VIEW CONCURRENTLY product_page`. For
per-row freshness, maintain a regular table with triggers or from events instead.

When CQRS pays off:

- Reads and writes have very different shapes or volumes (100 reads per write is common).
- Several very different read views of the same data exist (page, search, analytics, feed).
- Reads need a different store (full-text search, graph, cache) than writes.

When it does not: a CRUD admin screen that reads back what it writes. CQRS with asynchronous
read models adds eventual consistency (read-your-writes problems from chapter 9) and moving
parts. Many systems use it only for the two or three hottest screens.

## Event Sourcing

:::eli10 The bank statement and the chess game
Your bank does not just remember "balance: 120". It keeps every deposit and withdrawal, and the
balance is what you get by adding them up. A chess game can be written as a list of moves; from
the moves you can rebuild the board at any point. Event sourcing stores the list of moves, not
just the board.
:::

In a normal (state-oriented) database, an `UPDATE` overwrites the old value. In **event
sourcing**, the source of truth is an **append-only log of events**: facts in the past tense
(`ItemAdded`, `ItemRemoved`, `CheckedOut`). Current state is derived by **replaying** the events
of an entity (an **aggregate**, stored as one **stream**) in order.

Why teams use it:

- **Complete audit trail** by construction (finance, healthcare, logistics, compliance).
- **Time travel**: rebuild the state as of any moment ("what did the cart contain at 10:03?").
- **New read models from old data**: a new projection can be built by replaying history.
- **Natural fit for events between services**: the events already exist.

### An event store in PostgreSQL

The primary key `(stream_id, version)` gives **optimistic concurrency**: two writers that both
read version 3 and try to append version 4 cannot both succeed. Replaying a stream is a
**fold** (state = apply(state, event) for each event in order), and in SQL a fold is exactly a
custom aggregate:

```sql
CREATE TABLE events (
  stream_id   text  NOT NULL,          -- one stream per aggregate: 'cart-1'
  version     int   NOT NULL,          -- 1, 2, 3 ... within the stream
  event_type  text  NOT NULL,
  data        jsonb NOT NULL DEFAULT '{}',
  global_seq  bigint GENERATED ALWAYS AS IDENTITY,   -- order across all streams
  PRIMARY KEY (stream_id, version)     -- optimistic concurrency for free
);
INSERT INTO events (stream_id, version, event_type, data) VALUES
  ('cart-1', 1, 'CartCreated', '{"customer_id": 3}'),
  ('cart-1', 2, 'ItemAdded',   '{"product_id": 5, "qty": 2, "price": 12.99}'),
  ('cart-1', 3, 'ItemAdded',   '{"product_id": 8, "qty": 1, "price": 249.00}'),
  ('cart-2', 1, 'CartCreated', '{"customer_id": 8}'),
  ('cart-1', 4, 'ItemRemoved', '{"product_id": 5}'),
  ('cart-2', 2, 'ItemAdded',   '{"product_id": 10, "qty": 3, "price": 39.99}'),
  ('cart-1', 5, 'ItemAdded',   '{"product_id": 7, "qty": 1, "price": 89.00}'),
  ('cart-1', 6, 'CheckedOut',  '{}');

-- How one event changes the state: a pure function (state, event) -> new state
CREATE FUNCTION apply_cart_event(state jsonb, e events) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE e.event_type
    WHEN 'CartCreated' THEN jsonb_build_object(
         'customer_id', e.data->'customer_id', 'status', 'open', 'items', '{}'::jsonb)
    WHEN 'ItemAdded' THEN jsonb_set(state, ARRAY['items', e.data->>'product_id'],
         jsonb_build_object('qty', coalesce((state #>> ARRAY['items', e.data->>'product_id',
                            'qty'])::int, 0) + (e.data->>'qty')::int,
                            'price', e.data->'price'))
    WHEN 'ItemRemoved' THEN jsonb_set(state, '{items}',
         (state->'items') - (e.data->>'product_id'))
    WHEN 'CheckedOut' THEN jsonb_set(state, '{status}', '"checked_out"')
    ELSE state END
$$;
-- Replaying = folding events in order. An aggregate is exactly a fold.
CREATE AGGREGATE cart_fold(events) (
  SFUNC = apply_cart_event, STYPE = jsonb, INITCOND = '{}');

-- A read model (projection) for the "open carts" admin screen
CREATE MATERIALIZED VIEW cart_summary AS
SELECT stream_id, (state->>'customer_id')::int AS customer_id, state->>'status' AS status,
       (SELECT sum((v->>'qty')::int * (v->>'price')::numeric)
        FROM jsonb_each(state->'items') AS x(k, v)) AS total
FROM (SELECT stream_id, cart_fold(e ORDER BY version) AS state
      FROM events e GROUP BY stream_id) AS s;

-- Current state of every cart, rebuilt from scratch
SELECT s.stream_id, s.state->>'status' AS status,
       i.key AS product_id, i.value->>'qty' AS qty, i.value->>'price' AS price
FROM (SELECT stream_id, cart_fold(e ORDER BY version) AS state
      FROM events e GROUP BY stream_id) AS s,
     jsonb_each(s.state->'items') AS i
ORDER BY 1, 3;

-- Time travel: cart-1 as it was after version 3
SELECT cart_fold(e ORDER BY version)->'items' AS items_at_v3
FROM events e WHERE stream_id = 'cart-1' AND version <= 3;

SELECT * FROM cart_summary ORDER BY stream_id;
```

```text
 stream_id |   status    | product_id | qty | price
-----------+-------------+------------+-----+--------
 cart-1    | checked_out | 7          | 1   | 89.00
 cart-1    | checked_out | 8          | 1   | 249.00
 cart-2    | open        | 10         | 3   | 39.99
(3 rows)

                             items_at_v3
---------------------------------------------------------------------
 {"5": {"qty": 2, "price": 12.99}, "8": {"qty": 1, "price": 249.00}}
(1 row)

 stream_id | customer_id |   status    | total
-----------+-------------+-------------+--------
 cart-1    |           3 | checked_out | 338.00
 cart-2    |           8 | open        | 119.97
(2 rows)
```

Product 5 was added and later removed, so it is gone from the current state, but the time-travel
query still sees it at version 3. Nothing was ever overwritten.

Optimistic concurrency in action: two requests loaded cart-1 at version 1 and both append
version 2. The second insert fails, and that request must reload the stream, re-check its
business rules and retry:

```sql
-- expect: error
CREATE TABLE events (
  stream_id text NOT NULL, version int NOT NULL, event_type text NOT NULL,
  data jsonb NOT NULL DEFAULT '{}', PRIMARY KEY (stream_id, version));
INSERT INTO events VALUES ('cart-1', 1, 'CartCreated', '{"customer_id": 3}');

-- Two requests both loaded cart-1 at version 1 and both try to append version 2
INSERT INTO events VALUES ('cart-1', 2, 'ItemAdded', '{"product_id": 5, "qty": 1}');
INSERT INTO events VALUES ('cart-1', 2, 'CheckedOut', '{}');

SELECT version, event_type FROM events ORDER BY version;
```

```text
INSERT 0 1

ERROR:  duplicate key value violates unique constraint "events_pkey"
DETAIL:  Key (stream_id, version)=(cart-1, 2) already exists.

 version | event_type
---------+-------------
       1 | CartCreated
       2 | ItemAdded
(2 rows)
```

### Projections, snapshots and the hard parts

- **Projections** consume events (in `global_seq` order) and update read models: tables,
  search indexes, caches. Each projection stores the last position it processed, so it can
  resume, and can be **rebuilt** by resetting the position and replaying everything. This is
  CQRS with events as the bridge.
- **Snapshots**: a stream with 50,000 events is slow to replay. Store the folded state every N
  events (`snapshot at version 50,000`) and replay only newer events.
- **Event versioning**: events are stored forever, but their shape changes. Never edit stored
  events; add new event types or versions, and **upcast** old shapes to the new one when
  reading.
- **Personal data and deletion**: an immutable log conflicts with "delete my data" (GDPR).
  Keep personal data out of events (store a reference), or encrypt it with a per-user key and
  delete the key (**crypto-shredding**).
- **Global ordering pitfall**: like identity watermarks in chapter 8, `global_seq` values can
  commit out of order under concurrency, so a projection reading "everything after 1,000" can
  skip a late-committing 999. Robust projections use a commit-ordered feed (logical decoding)
  or only read positions older than the oldest in-flight transaction.

Tools: Kurrent (formerly EventStoreDB) is a dedicated event store; Marten (.NET) and several
Node libraries build event stores on PostgreSQL much like the example above; Axon is common in
Java. Kafka is often used to *distribute* events, but it lacks per-stream optimistic
concurrency, so it is a poor *source of truth* for aggregates.

:::warning Event sourcing is not a default
It brings permanent costs: every read path needs projections, schema changes become event
versioning, debugging means reading event histories, and eventual consistency between writes
and read models is the norm. Use it for domains where history is the product (ledgers, order
lifecycles, compliance) and keep ordinary CRUD tables for the rest. An `audit_log` table
filled by triggers (Volume 2, chapter 11) gives much of the audit value at a fraction of the
cost.
:::

## Microservices and Data Ownership

:::eli10 Every family keeps its own fridge
In a block of flats, if all families shared one fridge, anyone could move or eat anything and
nobody would know whose milk is whose. So each family has its own fridge. If you need sugar
from your neighbour, you knock and ask; you do not open their fridge. Services owning their own
data work the same way.
:::

In a microservice architecture, each service **owns** its data: only the Orders service writes
(and normally reads) the orders tables. Other services ask through its API or listen to its
events. This is **database per service**. It does not require a separate database server per
service; separate schemas or databases on a shared cluster with separate credentials is a
common, cheaper start.

Why not a shared database? Because the schema becomes a hidden API: any team's migration can
break other teams' queries, nobody can refactor their tables, and one service's heavy query
slows everyone. The shared database is the most common way microservices turn into a
"distributed monolith".

How a service gets data it does not own:

| Approach | How | Consistency | Coupling |
|---|---|---|---|
| Synchronous API call | Shipping calls `GET /orders/29` | Fresh | Runtime: if Orders is down, Shipping fails |
| Event-carried state transfer | Orders publishes `OrderPaid` with the needed fields; Shipping keeps a local copy | Eventual | Low at runtime; schema coupling through events |
| CDC of the owner's tables | Debezium streams the orders table | Eventual | Exposes internal schema: prefer the outbox |
| Analytics store | All services feed the warehouse (chapter 8) | Minutes | For reports, not for request paths |

```mermaid
flowchart LR
  O["Orders service"] --> ODB["Orders DB"]
  P["Payments service"] --> PDB["Payments DB"]
  S["Shipping service"] --> SDB["Shipping DB with local copy of order addresses"]
  O -->|"outbox events: OrderPaid"| K["Kafka"]
  P -->|"outbox events: PaymentCaptured"| K
  K --> S
  K --> WH["Warehouse for reporting"]
```

Cross-service workflows use sagas and the outbox/inbox patterns from chapter 10. Cross-service
reports go to the warehouse, never through 12 API calls in a loop.

### Data contracts

Once other teams consume your events or tables, their shape is an **API**. A **data contract**
makes that explicit: the schema (fields, types, nullability, meaning), the owner, the
compatibility promise, freshness and quality expectations.

- Publish event schemas in a **schema registry** (Confluent Schema Registry, AWS Glue Schema
  Registry, Apicurio) as Avro, Protobuf or JSON Schema. Producers cannot publish data that
  breaks the registered compatibility mode.
- **Compatibility modes**: *backward* (new consumers can read old data: you may add optional
  fields, delete fields), *forward* (old consumers can read new data), *full* (both). Adding an
  optional field with a default is safe in all modes; renaming or changing a type is not.
- Version breaking changes as a new event type or topic (`OrderPaid.v2`) and run both until
  consumers migrate: the expand and contract pattern from Volume 4, applied to events.
- Add contract checks to CI, just like migration linting.

```json
{
  "type": "record",
  "name": "OrderPaid",
  "namespace": "shop.orders.v1",
  "fields": [
    { "name": "order_id",    "type": "long" },
    { "name": "customer_id", "type": "long" },
    { "name": "total",       "type": { "type": "bytes", "logicalType": "decimal",
                                       "precision": 10, "scale": 2 } },
    { "name": "currency",    "type": "string", "default": "USD" }
  ]
}
```

## Polyglot Persistence in Practice

Chapter 1 introduced polyglot persistence: using several databases on purpose. Here is what a
mature, mid-sized e-commerce platform might run, and how data flows between the stores:

```mermaid
flowchart LR
  API["API services"] -->|"writes, transactions"| PG["PostgreSQL: source of truth"]
  API -->|"sessions, rate limits, cache"| RD["Redis or Valkey"]
  PG -->|"Debezium CDC to Kafka"| K["Kafka"]
  K --> OS["OpenSearch: product search"]
  K --> CH["ClickHouse: analytics"]
  K --> INV["Cache invalidation worker"]
  INV --> RD
  API -->|"search queries"| OS
  API -->|"images, exports"| S3["Object storage"]
```

Rules that keep this sane:

1. **One source of truth per fact.** Prices live in PostgreSQL. OpenSearch and Redis hold
   *copies*. If they disagree, PostgreSQL wins.
2. **Every derived store is rebuildable.** You must be able to drop the search index and
   rebuild it from the source (a backfill job plus the CDC stream). Test that regularly.
3. **Prefer one change stream** (CDC or outbox) feeding all derived stores, over application
   code writing to four systems (dual writes, chapter 10).
4. **Count the operating cost** of each new database: backups, upgrades, monitoring, security
   reviews, on-call knowledge, local development setup. Each one should earn its place with a
   capability PostgreSQL cannot reasonably provide (chapter 13).
5. **Measure the lag** of every derived store and show it on a dashboard. "Search is 40 minutes
   behind" should page someone before customers notice.

## Practice

:::question Q1. 1 ms cache, 30 ms query, 95% hits: what is the average latency?
**Answer:** 0.95 × 1 + 0.05 × (1 + 30) = 0.95 + 1.55 = 2.5 ms. Hits cost only the lookup;
misses cost the lookup plus the query.
:::

:::question Q2. Why should you delete a cache key after the database commit and not before?
**Answer:** If you delete before committing, a concurrent reader can miss, read the old
committed value from the database (your change is not visible yet) and put it back into the
cache. After your commit, the cache holds stale data until the TTL expires.
:::

:::question Q3. What problem does TTL jitter solve?
**Answer:** Keys cached at the same moment with the same TTL expire at the same moment, so a
burst of misses hits the database together (a synchronized stampede). Randomizing each TTL by a
small percentage spreads the expiries and the reload load over time.
:::

:::question Q4. What does this query return?
```sql
SELECT round(0.99 * 0.3 + 0.01 * (0.3 + 12), 3) AS avg_ms;
```

**Answer:** The average latency for a 99% hit ratio with a 0.3 ms cache and a 12 ms query:

```text
 avg_ms
--------
  0.420
(1 row)
```
:::

:::question Q5. What is the difference between CQRS and event sourcing?
**Answer:** CQRS separates the write model from read models; the write model can be ordinary
tables. Event sourcing stores state as an append-only log of events. They are often combined
(events feed the read models), but each can be used without the other.
:::

:::question Q6. In the event store, why is `PRIMARY KEY (stream_id, version)` important?
**Answer:** It gives optimistic concurrency. A writer appends with the next expected version;
if another writer already appended that version, the unique key rejects the insert, so two
decisions made on the same old state cannot both be recorded. The loser reloads and retries.
:::

:::question Q7. Why is a shared database between microservices considered an anti-pattern?
**Answer:** The tables become an undocumented API shared by all services. Any schema change can
break other teams, nobody can safely refactor, and one service's load affects all others. Each
service should own its data and expose it through APIs or events.
:::

:::question Q8. Add an optional field, rename a field, or change int to string: which is safe?
**Answer:** Only adding an optional field with a default is safe for both old and new
consumers. Renaming breaks readers that look for the old name; changing the type breaks
readers that expect the old type. Both need a new version of the event.
:::

:::exercise Customer dashboard read model
The account page shows, for each customer, the number of orders, total spent (excluding
cancelled orders), the date of the last order and their favourite product category. It is the
most-viewed page and currently runs four queries. Build a read model that answers it with one
indexed lookup, and show the row for customer 1.

**Solution**

```sql
CREATE MATERIALIZED VIEW customer_dashboard AS
SELECT c.id AS customer_id,
       count(DISTINCT o.id) FILTER (WHERE o.status <> 'cancelled') AS orders,
       coalesce(sum(oi.quantity * oi.unit_price)
                FILTER (WHERE o.status <> 'cancelled'), 0) AS total_spent,
       max(o.ordered_at)::date AS last_order,
       mode() WITHIN GROUP (ORDER BY cat.name) AS favourite_category
FROM customers c
LEFT JOIN orders o ON o.customer_id = c.id
LEFT JOIN order_items oi ON oi.order_id = o.id
LEFT JOIN products p ON p.id = oi.product_id
LEFT JOIN categories cat ON cat.id = p.category_id
GROUP BY c.id;
CREATE UNIQUE INDEX ON customer_dashboard (customer_id);

SELECT * FROM customer_dashboard WHERE customer_id = 1;
```

```text
 customer_id | orders | total_spent | last_order | favourite_category
-------------+--------+-------------+------------+--------------------
           1 |      4 |     1931.94 | 2025-10-10 | Audio
(1 row)
```

`mode()` returns the most frequent category among the customer's order lines. Refresh the view
concurrently every few minutes, or after order changes via a job queue. If customers must see
their new order instantly, show the fresh order from the write model at the top of the page
(read-your-writes) and let the summary catch up.
:::

:::exercise Event-sourced bank account
A small fintech wants accounts as event streams: `Opened`, `Deposited`, `Withdrawn`. Store the
events, compute each account's balance by replaying them, and find the balance of account
`acc-1` as of the end of its third event.

**Solution**

```sql
CREATE TABLE account_events (
  stream_id text, version int, event_type text, amount numeric(12,2),
  PRIMARY KEY (stream_id, version));
INSERT INTO account_events VALUES
  ('acc-1', 1, 'Opened', 0), ('acc-1', 2, 'Deposited', 500),
  ('acc-1', 3, 'Withdrawn', 120), ('acc-1', 4, 'Deposited', 75),
  ('acc-2', 1, 'Opened', 0), ('acc-2', 2, 'Deposited', 40);

SELECT stream_id,
       sum(CASE event_type WHEN 'Deposited' THEN amount
                           WHEN 'Withdrawn' THEN -amount ELSE 0 END) AS balance,
       max(version) AS version
FROM account_events GROUP BY stream_id ORDER BY stream_id;

SELECT sum(CASE event_type WHEN 'Deposited' THEN amount
                           WHEN 'Withdrawn' THEN -amount ELSE 0 END) AS balance_at_v3
FROM account_events WHERE stream_id = 'acc-1' AND version <= 3;
```

```text
 stream_id | balance | version
-----------+---------+---------
 acc-1     |  455.00 |       4
 acc-2     |   40.00 |       2
(2 rows)

 balance_at_v3
---------------
        380.00
(1 row)
```

A withdrawal command would load the stream, check that the balance covers the amount, and
append `Withdrawn` with version = last version + 1. If a concurrent withdrawal already took
that version, the insert fails and the command re-checks the balance, so the account can never
be overdrawn by a race.
:::

:::exercise Design cache invalidation for a product catalogue
A shop has 2 million products, 30,000 page views per second, and about 50 price or stock
updates per second from several services (admin tool, warehouse sync, pricing engine). Pages
show price and stock; checkout must never use a stale price. Design the caching and
invalidation.

**Solution**

- **CDN** caches product pages for 60 s with `stale-while-revalidate`, tagged with
  `product-<id>`; most traffic never reaches the origin.
- **Redis** holds product documents keyed `product:<id>` with a 5-minute TTL plus ±10% jitter,
  storing the row's `version` with the value; writes only replace older versions.
- **Invalidation** is driven by CDC, not by each service: Debezium streams `products` changes
  to Kafka; one worker deletes or refreshes `product:<id>` in Redis and purges the CDN tag. That
  catches every writer, including ones added later.
- **Checkout** reads price and stock from PostgreSQL inside the order transaction (with a
  conditional stock update), never from the cache.
- **Stampede protection**: single-flight per instance plus a short Redis lock per key for
  refreshes. Expected invalidation load: 50 updates/s → 50 deletes/s and 50 purges/s, trivial
  for Redis and within typical CDN purge limits (batch them if needed).
:::

:::remember
- Caches stack from browser to CDN to app to Redis to the database; closer is faster and
  staler. Hit ratio drives the benefit, and the last few percent matter most.
- Always set a TTL, invalidate after commit, and guard against the stale-set race with
  versions or leases. CDC-driven invalidation catches every writer.
- Design TTLs from staleness tolerance; add jitter, single-flight, stale-while-revalidate and
  negative caching. Never trust a cache for checkout-grade correctness.
- CQRS: normalized write model, denormalized read models (materialized views, tables, search
  indexes) that can always be rebuilt.
- Event sourcing stores facts as an append-only log; state is a fold over events, with time
  travel and audit built in. `(stream_id, version)` gives optimistic concurrency.
- Event sourcing costs projections, versioning and eventual consistency; use it where history
  is the product.
- Each service owns its data; share through APIs, events (outbox) and the warehouse, with data
  contracts and schema compatibility rules.
- Polyglot persistence works with one source of truth per fact and rebuildable derived stores.
:::
