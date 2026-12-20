# Sharding and Scaling Databases

:::goals
- Follow a scaling roadmap and know which cheap steps to take before sharding
- Compare vertical and horizontal scaling, and partitioning vs sharding
- Apply range, hash, directory and geo sharding, and simulate them with PostgreSQL partitions
- Explain consistent hashing and virtual nodes with a runnable simulation
- Choose a shard key, spot hot shards, and fix them by splitting keys or isolating tenants
- Handle cross-shard queries, joins, unique constraints, global ids and transactions
- Plan resharding, and compare Citus, Vitess, MongoDB, distributed SQL and managed options
:::

Sharding is the most talked-about scaling technique and the one teams regret most often when
they adopt it too early. It splits your data across many database servers so that no single
server holds everything. It works, it powers the largest apps in the world, and it makes
almost everything else harder: joins, transactions, unique constraints, migrations, backups and
operations. This chapter shows how to postpone it, how to do it well when the time comes, and
which tools do the heavy lifting for you.

## A Scaling Roadmap

:::eli10 A busy restaurant
When a restaurant gets busy, you do not build a second restaurant first. You cook smarter
(better recipes), prepare popular dishes in advance, hire more waiters to take orders, buy a
bigger stove, and only when the kitchen truly cannot fit more cooks do you open a second
kitchen across town. A second kitchen means splitting the menu, the stock and the staff, which
is a lot of new problems.
:::

Take the cheapest step that solves the actual bottleneck. Measure first (Volume 3, chapter 13:
`pg_stat_statements`, CPU, I/O, connections, lock waits).

| Step | What it fixes | Typical gain | Cost and complexity |
|---|---|---|---|
| 1. Fix queries and indexes | Slow queries, sequential scans, N+1 queries | 10–1000× for the worst queries | Low |
| 2. Connection pooling (PgBouncer) | Too many connections, memory per backend | Survive 10× more clients | Low |
| 3. Bigger machine (vertical) | CPU, RAM, IOPS limits | 2–10× | Money, a short failover |
| 4. Caching (chapter 12) | Repeated reads of the same data | Removes 50–95% of reads | Invalidation logic |
| 5. Read replicas (chapter 9) | Read throughput | Near-linear for reads | Replication lag handling |
| 6. Partitioning (Volume 3, chapter 11) | Huge tables, retention, vacuum | Faster maintenance, pruning | Moderate |
| 7. Functional split | Unrelated domains sharing one server | Each domain gets a server | Cross-domain joins disappear |
| 8. Sharding | Write throughput or data size beyond one server | Near-linear for writes | High, permanent |

How far does one server go? On large cloud hardware (64–192 vCPUs, 512 GB–2 TB of RAM, fast
NVMe or provisioned SSD), a well-tuned PostgreSQL commonly handles tens of thousands of write
transactions per second, well over 100,000 simple indexed reads per second, and several
terabytes of data. Many companies with millions of users never outgrow one primary plus
replicas. The real triggers for sharding are usually:

- **Write throughput**: the primary's CPU or WAL volume is saturated by writes, and replicas
  cannot help because every write goes to the primary.
- **Data size**: the working set no longer fits in memory, or the dataset is heading past
  what you can back up, restore and vacuum in acceptable time (a 20 TB restore can take many
  hours, which may break your RTO).
- **Blast radius and isolation**: one huge tenant's workload hurts everyone; one bad migration
  locks the whole business.
- **Data residency**: EU customers' data must stay in the EU.

## Vertical and Horizontal Scaling

**Vertical scaling (scale up)** means a bigger machine: more CPU, RAM, faster disks. It needs
no code changes, keeps transactions and joins simple, and is usually the right first answer.
Limits: there is a biggest machine, prices rise faster than linearly near the top, and one
machine is one failure domain.

**Horizontal scaling (scale out)** means more machines sharing the work. For stateless app
servers it is easy (put them behind a load balancer). For databases it splits into two very
different problems:

- **Scaling reads**: add replicas. Every replica holds all the data.
- **Scaling writes and storage**: split the data, so each machine holds and writes only part of
  it. That is sharding.

:::note Partitioning vs sharding
The words are used loosely. In this series, **partitioning** means splitting a table into
pieces inside one database server (PostgreSQL declarative partitioning). **Sharding** means
the pieces live on different servers, each a separate database. MongoDB, Cassandra and many
papers call shards "partitions", so read documentation with that in mind.
:::

## Sharding Strategies

:::eli10 Splitting a library across buildings
A library is too big for one building. You could put authors A–H in building 1, I–P in
building 2, Q–Z in building 3 (range). Or you could use a magic formula on each book's title
that spreads them evenly, so no building is crowded (hash). Or you could keep a big index card
box at the entrance that says which building each book is in (directory). Or keep French books
in the Paris branch and Japanese books in the Tokyo branch (geo).
:::

Every row has a **shard key** (one or more columns). A routing function maps the shard key to
a shard.

| Strategy | Routing | Strengths | Weaknesses |
|---|---|---|---|
| Range | Key ranges per shard (ids 1–1M, 1M–2M…) | Range scans stay on few shards; easy splits | Hot spots on increasing keys (time, ids) |
| Hash | `hash(key) mod shards` or a hash ring | Even spread of keys and load | Range queries hit every shard; resharding moves data |
| Directory | Lookup table: key → shard | Full control, move one tenant at a time | Extra lookup; the directory must be fast and highly available |
| Geo | Region of the user or tenant | Data residency, low latency | Uneven sizes; users who move or travel |

### Hash sharding, simulated with PostgreSQL partitions

PostgreSQL's hash partitioning uses the same idea as hash sharding, just on one server. Each
partition below stands in for a shard. The planner's **partition pruning** is the equivalent
of a shard router: a query that includes the shard key touches one shard; a query that does
not must ask all of them (scatter-gather).

```sql
-- Four "shards" as hash partitions of one table (one server, same idea)
CREATE TABLE orders_sharded (
  customer_id int  NOT NULL,
  order_id    int  NOT NULL,
  status      text NOT NULL,
  total       numeric(10,2),
  PRIMARY KEY (customer_id, order_id)
) PARTITION BY HASH (customer_id);
CREATE TABLE orders_s0 PARTITION OF orders_sharded FOR VALUES WITH (MODULUS 4, REMAINDER 0);
CREATE TABLE orders_s1 PARTITION OF orders_sharded FOR VALUES WITH (MODULUS 4, REMAINDER 1);
CREATE TABLE orders_s2 PARTITION OF orders_sharded FOR VALUES WITH (MODULUS 4, REMAINDER 2);
CREATE TABLE orders_s3 PARTITION OF orders_sharded FOR VALUES WITH (MODULUS 4, REMAINDER 3);

INSERT INTO orders_sharded
SELECT o.customer_id, o.id, o.status, sum(oi.quantity * oi.unit_price)
FROM orders o JOIN order_items oi ON oi.order_id = o.id
GROUP BY o.customer_id, o.id, o.status;

SELECT tableoid::regclass AS shard, count(*) AS orders,
       array_agg(DISTINCT customer_id) AS customers
FROM orders_sharded GROUP BY 1 ORDER BY 1;

EXPLAIN (COSTS OFF) SELECT * FROM orders_sharded WHERE customer_id = 5;
EXPLAIN (COSTS OFF) SELECT * FROM orders_sharded WHERE status = 'pending';
```

```text
   shard   | orders | customers
-----------+--------+------------
 orders_s0 |      6 | {1,12}
 orders_s1 |     11 | {3,5,8,11}
 orders_s2 |      3 | {2}
 orders_s3 |      8 | {4,6,7}
(4 rows)

                  QUERY PLAN
----------------------------------------------
 Bitmap Heap Scan on orders_s1 orders_sharded
   Recheck Cond: (customer_id = 5)
   ->  Bitmap Index Scan on orders_s1_pkey
         Index Cond: (customer_id = 5)
(4 rows)

                  QUERY PLAN
----------------------------------------------
 Append
   ->  Seq Scan on orders_s0 orders_sharded_1
         Filter: (status = 'pending'::text)
   ->  Seq Scan on orders_s1 orders_sharded_2
         Filter: (status = 'pending'::text)
   ->  Seq Scan on orders_s2 orders_sharded_3
         Filter: (status = 'pending'::text)
   ->  Seq Scan on orders_s3 orders_sharded_4
         Filter: (status = 'pending'::text)
(9 rows)
```

Three lessons hide in this small output:

1. **All orders of one customer live together.** "Show my orders" is a single-shard query.
2. **Hashing spreads keys, not load.** Shard 1 has 11 orders and shard 2 has 3. With 12
   customers that is just chance; with millions of keys the counts even out, but a few very
   active keys can still overload one shard.
3. **Queries without the shard key fan out.** "All pending orders" scans every shard. In a
   real cluster that means a network call to every server, and the slowest one decides your
   latency.

The primary key had to include `customer_id`. PostgreSQL requires unique constraints on a
partitioned table to include the partition key, for the same reason a sharded database does:
each shard can only check uniqueness within itself.

### Routing in the application

Without a sharding layer, the application computes the shard itself. A stable hash, reduced
modulo the number of shards:

```sql
SELECT k AS key,
       (hashtext(k)::bigint & 2147483647) % 4 AS shard
FROM unnest(ARRAY['customer:1', 'customer:2', 'customer:3',
                  'customer:4', 'customer:5', 'customer:6']) AS k;
```

```text
    key     | shard
------------+-------
 customer:1 |     0
 customer:2 |     1
 customer:3 |     0
 customer:4 |     2
 customer:5 |     3
 customer:6 |     2
(6 rows)
```

:::warning Two hashing traps
`abs(hashtext(k)) % n` looks natural but fails for the one key whose hash is −2,147,483,648:
`abs()` of the smallest 32-bit integer overflows with an error. Masking the sign bit
(`& 2147483647`) avoids that. Second, `hashtext` is an internal PostgreSQL function whose
output is not documented as stable across major versions or identical to any library in your
app. For real routing, pick a documented hash (Murmur3, xxHash, SipHash) implemented the same
way in every service, and never change it without a migration plan.
:::

## Consistent Hashing

:::eli10 Seats around a round table
Put the servers at seats around a round table, and drop each key somewhere on the table edge.
A key belongs to the next server clockwise. When a new server sits down, it only takes the
keys between itself and its neighbour. Everybody else keeps their keys. With plain "divide and
take the remainder", adding one server reshuffles almost everything.
:::

With `shard = hash(key) % N`, changing N changes the answer for most keys. Going from 4 to 5
shards moves about 80% of keys, which means copying 80% of your data:

```sql
SELECT round(100.0 * count(*) FILTER (
         WHERE (hashtext('user:' || i)::bigint & 2147483647) % 4
            <> (hashtext('user:' || i)::bigint & 2147483647) % 5) / count(*), 1)
       AS pct_keys_moved
FROM generate_series(1, 100000) AS i;
```

```text
 pct_keys_moved
----------------
           80.0
(1 row)
```

**Consistent hashing** places servers and keys on the same circular hash space (the ring). A
key belongs to the first server at or after its position, going clockwise. Adding a server
only takes over keys from its clockwise neighbour, so roughly 1/N of keys move. With one point
per server, the arcs between points are random and very uneven, so real systems give each
server many **virtual nodes** (vnodes): 100–256 points per server, which averages out the arc
lengths and lets a bigger server take more points.

```js
// FNV-1a with extra mixing: a small, deterministic 32-bit string hash
function hash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  return (h ^ (h >>> 13)) >>> 0;
}

function buildRing(nodes, vnodes) {
  const ring = [];
  for (const n of nodes)
    for (let v = 0; v < vnodes; v++) ring.push({ point: hash(`${n}#${v}`), node: n });
  return ring.sort((a, b) => a.point - b.point);
}
function lookup(ring, key) {                      // first point clockwise from the key
  const h = hash(key);
  let lo = 0, hi = ring.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ring[mid].point < h) lo = mid + 1; else hi = mid;
  }
  return ring[lo % ring.length].node;
}

const keys = Array.from({ length: 100000 }, (_, i) => `user:${i}`);
const four = ["db1", "db2", "db3", "db4"];
const five = [...four, "db5"];

// 1. Plain modulo: shard = hash(key) % N
const movedMod = keys.filter((k) => hash(k) % 4 !== hash(k) % 5).length;
console.log(`mod-N, 4 -> 5 servers: ${(movedMod / 1000).toFixed(1)}% of keys move`);

// 2. Consistent hashing, with 1 and with 200 virtual nodes per server
for (const vnodes of [1, 200]) {
  const before = buildRing(four, vnodes), after = buildRing(five, vnodes);
  const moved = keys.filter((k) => lookup(before, k) !== lookup(after, k)).length;
  const load = {};
  for (const k of keys) {
    const n = lookup(after, k);
    load[n] = (load[n] ?? 0) + 1;
  }
  const shares = five.map((n) => `${n}=${((load[n] ?? 0) / 1000).toFixed(1)}%`);
  console.log(`ring, ${vnodes} vnode(s): ${(moved / 1000).toFixed(1)}% of keys move`);
  console.log(`  load after: ${shares.join(" ")}`);
}
```

```text
mod-N, 4 -> 5 servers: 80.0% of keys move
ring, 1 vnode(s): 5.0% of keys move
  load after: db1=77.5% db2=7.9% db3=4.6% db4=5.0% db5=5.0%
ring, 200 vnode(s): 20.4% of keys move
  load after: db1=19.1% db2=20.4% db3=21.1% db4=18.9% db5=20.4%
```

With one point per server, very few keys move, but only because the ring is badly unbalanced:
db1 owns 77.5% of the keys. With 200 virtual nodes, about 20% of keys move (the ideal for
4 → 5 is exactly 1/5) and every server holds close to 20%.

How real systems do it:

| System | Approach |
|---|---|
| Cassandra, ScyllaDB | Token ring with vnodes (Cassandra 4+ defaults to 16 tokens per node with a smarter allocation algorithm) |
| Amazon DynamoDB | Hash of the partition key into partitions that split automatically as data or traffic grows |
| Redis Cluster / Valkey | 16,384 fixed **hash slots** (`CRC16(key) mod 16384`); slots are assigned to nodes and moved individually |
| Vitess | Hash of the sharding key → 64-bit keyspace id; each shard owns a keyspace-id range |
| Citus | Hash of the distribution column into 32 shards by default, placed on worker nodes |
| MongoDB | Ranged or hashed shard keys; data split into chunks (ranges) that the balancer moves |

Notice the common trick in Redis, Vitess and Citus: **many fixed logical slots, few physical
servers**. The key-to-slot mapping never changes; only the slot-to-server map does. Adding a
server means moving some whole slots, which is simple to reason about. Alternatives you may
see: **rendezvous (highest random weight) hashing** and Google's **jump consistent hash**,
which need no ring at all.

### Logical shards and a directory

You can build the slot idea yourself with a small directory table: keys hash into 16 logical
shards, and a `shard_map` table says which server holds each logical shard. Adding a fifth
server means changing three rows:

```sql
-- 16 logical shards mapped onto 4 physical servers
CREATE TABLE shard_map (logical_shard int PRIMARY KEY, server text NOT NULL);
INSERT INTO shard_map
SELECT s, 'db' || (s % 4 + 1) FROM generate_series(0, 15) AS s;

-- Stable key -> logical shard (mask the sign bit instead of abs())
CREATE FUNCTION logical_shard(key text) RETURNS int
LANGUAGE sql IMMUTABLE AS $$ SELECT ((hashtext(key)::bigint & 2147483647) % 16)::int $$;

-- 10,000 customer keys and where they live today
CREATE TABLE placement AS
SELECT 'customer:' || i AS key, logical_shard('customer:' || i) AS ls
FROM generate_series(1, 10000) AS i;
CREATE TABLE before_move AS
SELECT p.key, m.server FROM placement p JOIN shard_map m ON m.logical_shard = p.ls;

-- Add a fifth server: move three of the sixteen logical shards to it
UPDATE shard_map SET server = 'db5' WHERE logical_shard IN (3, 8, 13);

SELECT m.server, count(*) AS keys_now,
       count(*) FILTER (WHERE b.server <> m.server) AS arrived
FROM placement p
JOIN shard_map m ON m.logical_shard = p.ls
JOIN before_move b ON b.key = p.key
GROUP BY m.server ORDER BY m.server;
```

```text
 server | keys_now | arrived
--------+----------+---------
 db1    |     1846 |       0
 db2    |     1882 |       0
 db3    |     2485 |       0
 db4    |     1913 |       0
 db5    |     1874 |    1874
(5 rows)
```

Only the keys in the three moved logical shards changed servers. db3 still holds four logical
shards, so it carries more keys than the others; the next rebalance would move one of them.
Pick the number of logical shards generously up front (hundreds to a few thousand), because
changing *that* number is a full reshuffle.

## Choosing a Shard Key

The shard key is the most important and least reversible decision in a sharded design. A good
shard key:

1. **Appears in almost every query**, so most queries hit one shard.
2. **Keeps transactions on one shard**: rows that change together share the key.
3. **Has high cardinality**: many more distinct values than shards (millions, not dozens).
4. **Spreads load evenly**: no single value gets a large share of reads or writes.
5. **Never changes**: changing a row's shard key means moving it between servers.

| Product | Good shard key | Why | Avoid |
|---|---|---|---|
| Multi-tenant SaaS | `tenant_id` | Every query is tenant-scoped; joins stay local | `user_id` (tenant data scattered) |
| Social app | `user_id` | Profile, posts and settings of a user together | `created_at` (all writes on the newest shard) |
| Chat | `conversation_id` | Messages of a chat ordered on one shard | `message_id` (a chat spread everywhere) |
| IoT metrics | `device_id` (+ time bucket) | Writes spread over devices; time scans per device | `timestamp` alone |
| E-commerce orders | `customer_id` | "My orders" is single-shard | `status` (5 values, very skewed) |

:::warning The monotonically increasing key
Range sharding on an auto-increment id or a timestamp sends every new row to the last shard.
That one shard takes 100% of the writes while the others sit idle. Either hash the key, or put
a high-cardinality column first (`device_id, ts`). The same applies to DynamoDB partition keys,
Bigtable/HBase row keys and Cassandra partition keys.
:::

### Hot shards and the celebrity problem

Even a good key can have a few values that are far hotter than the rest: one enterprise tenant
with half the traffic, one celebrity whose posts get millions of likes, one flash-sale product.
Fixes, from simplest:

- **Cache** the hot reads (chapter 12); most hot keys are read-hot, not write-hot.
- **Isolate big tenants**: a directory entry pins tenant 42 to its own dedicated shard.
- **Split the hot key**: write to one of k sub-keys (`post:1#0` … `post:1#15`) and sum them
  when reading. Writes spread over k shards, reads cost k lookups (or a cached total).
- **Buffer and batch** counters in memory or Redis and flush them periodically.

The block below sends half of 10,000 like-writes to one celebrity post and compares the load
per shard with and without splitting that one key into 16 sub-keys:

```sql
-- 10,000 "like" writes: every second one goes to the same celebrity post (post 1)
CREATE TABLE writes AS
SELECT i, CASE WHEN i % 2 = 0 THEN 1 ELSE 2 + i % 997 END AS post_id
FROM generate_series(1, 10000) AS i;

CREATE FUNCTION shard_of(key text) RETURNS int
LANGUAGE sql IMMUTABLE AS $$ SELECT ((hashtext(key)::bigint & 2147483647) % 4)::int $$;

-- Key used for each write: plain, or the hot key split into 16 sub-keys
CREATE TABLE routed AS
SELECT i, shard_of('post:' || post_id) AS plain_shard,
       shard_of(CASE WHEN post_id = 1 THEN 'post:1#' || (i / 2 % 16)
                     ELSE 'post:' || post_id END) AS split_shard
FROM writes;

SELECT s AS shard,
       (SELECT count(*) FROM routed WHERE plain_shard = s) AS plain_key,
       (SELECT count(*) FROM routed WHERE split_shard = s) AS split_key
FROM generate_series(0, 3) AS s;
```

```text
 shard | plain_key | split_key
-------+-----------+-----------
     0 |      1318 |      2568
     1 |      6225 |      2162
     2 |      1231 |      2169
     3 |      1226 |      3101
(4 rows)
```

Without splitting, shard 1 takes 62% of all writes. With the hot key split, the busiest shard
takes about 31%. Only split keys you know are hot (a list maintained from metrics); splitting
every key multiplies read costs for nothing.

## Cross-Shard Queries, Joins and Transactions

### Scatter-gather and tail latency

A query without the shard key goes to every shard and the router merges the results
(scatter-gather). Even if each shard is fast, the **slowest** shard sets the response time. If
each shard has a 1% chance of a slow response (its p99), the chance that a fan-out request
hits at least one slow shard grows quickly with the number of shards:

```sql
SELECT n AS shards,
       round((1 - 0.99 ^ n) * 100, 1) AS pct_requests_slowed
FROM unnest(ARRAY[1, 10, 50, 100]) AS n;
```

```text
 shards | pct_requests_slowed
--------+---------------------
      1 |                 1.0
     10 |                 9.6
     50 |                39.5
    100 |                63.4
(4 rows)
```

At 100 shards, almost two out of three fan-out requests wait for a slow shard. Keep fan-out
queries off hot paths, or serve them from somewhere else: a search index, an analytics store
(chapter 8) or a precomputed read model (chapter 12).

### Joins

- **Co-location**: shard related tables by the same key (orders and order_items by
  `customer_id`, everything by `tenant_id`). Joins on that key stay on one shard. Citus calls
  these colocated tables; Vitess achieves it with matching vindexes.
- **Reference tables**: small, rarely changing tables (countries, categories, plans) are copied
  to every shard, so any shard can join to them locally.
- **Denormalize**: copy the few columns you need (product name on the order line).
- **Application-side joins**: fetch from shard A, then batch-fetch from shard B by ids.

### Unique constraints and global secondary indexes

Each shard can only enforce uniqueness for keys it owns. "Email must be unique across all
users", when users are sharded by `user_id`, needs a separate **lookup table** sharded by email
(`email → user_id`), written together with the user (in a distributed transaction, or with a
reserve-then-confirm step). Secondary lookups by a non-shard column need a **global secondary
index**: another table, sharded by that column, usually maintained asynchronously. DynamoDB GSIs
and Vitess lookup vindexes work this way; reads from them can be slightly stale.

### Generating ids without a central sequence

A single sequence on one server becomes a bottleneck and a single point of failure. Options:

| Id type | Size | Sortable by time | Notes |
|---|---|---|---|
| UUID v4 | 128 bits | No | Random; poor B-tree locality |
| UUID v7 | 128 bits | Yes (ms) | `uuidv7()` built into PostgreSQL 18+; good default |
| Snowflake-style | 64 bits | Yes (ms) | Fits in `bigint`; needs a unique worker id per generator |
| Sequence ranges | 64 bits | Roughly | Each server takes blocks of 1,000 ids from a central allocator |

A Snowflake id packs a timestamp, a worker id and a per-millisecond sequence into 64 bits:

```js
// Snowflake-style 64-bit ids: 41 bits of ms, 10 bits of worker, 12 bits of sequence
const EPOCH = 1735689600000n;                 // 2025-01-01T00:00:00Z, a custom epoch
function makeGenerator(workerId) {
  let lastMs = -1n, seq = 0n;
  return (nowMs) => {
    const ms = BigInt(nowMs);
    seq = ms === lastMs ? (seq + 1n) & 4095n : 0n;  // 4,096 ids per ms per worker
    lastMs = ms;                                     // (real code waits if seq wraps)
    return ((ms - EPOCH) << 22n) | (BigInt(workerId) << 12n) | seq;
  };
}
const decode = (id) => ({
  time: new Date(Number((id >> 22n) + EPOCH)).toISOString(),
  worker: Number((id >> 12n) & 1023n),
  seq: Number(id & 4095n),
});

const w7 = makeGenerator(7), w8 = makeGenerator(8);
const t = Date.UTC(2025, 10, 28, 16, 30);     // a fixed time so output is stable
const ids = [w7(t), w7(t), w8(t), w7(t + 1)];
for (const id of ids) console.log(id.toString(), JSON.stringify(decode(id)));
console.log("ascending:", ids.every((id, i) => i === 0 || id > ids[i - 1]));
```

```text
120199525171228672 {"time":"2025-11-28T16:30:00.000Z","worker":7,"seq":0}
120199525171228673 {"time":"2025-11-28T16:30:00.000Z","worker":7,"seq":1}
120199525171232768 {"time":"2025-11-28T16:30:00.000Z","worker":8,"seq":0}
120199525175422976 {"time":"2025-11-28T16:30:00.001Z","worker":7,"seq":0}
ascending: true
```

41 bits of milliseconds last about 69 years from the custom epoch; 10 worker bits allow 1,024
generators. A clock that jumps backwards can produce duplicates, so real generators refuse to
issue ids until the clock catches up. Ids above 2⁵³ also lose precision as JavaScript numbers,
so send them to browsers as strings.

### Cross-shard transactions

A transaction that changes rows on two shards needs two-phase commit or a saga (chapter 10).
Citus and distributed SQL databases run 2PC for you; Vitess supports it in limited forms; with
hand-rolled sharding you build sagas. The best answer is a shard key that makes such
transactions rare: if transferring money between two users is common, the design must accept
distributed transactions for it, and everything else should stay single-shard.

## Resharding: Changing the Layout Later

:::eli10 Moving house while the family still lives there
Moving to a bigger house is easy if everyone can leave for a day. Moving while the family keeps
cooking and sleeping is hard: you copy each room, keep both houses in sync for a while, then
switch everyone over at once and check nothing was left behind.
:::

You will need to reshard when shards fill up or traffic grows. Doing it online, without
downtime, follows the same shape as the zero-downtime migrations in Volume 4:

```mermaid
flowchart LR
  A["1. Copy: snapshot to new servers"] --> B["2. Catch up: stream changes"]
  B --> C["3. Verify: row counts and checksums per range"]
  C --> D["4. Cut over: pause writes briefly, flip routing"]
  D --> E["5. Clean up: delete moved rows from old shards"]
```

- **Copy and catch up** use the database's own change stream (PostgreSQL logical replication,
  MySQL binlog), so the source keeps serving traffic.
- **Cut over** needs a short write pause (often under a second to a few seconds) for the last
  changes to arrive, then the router switches. Have a reverse replication stream ready so you
  can switch back.
- **Prefer splitting and moving whole logical shards** to rehashing keys.

Tools automate this: Vitess `Reshard` and `MoveTables` workflows, the Citus shard rebalancer
(uses logical replication to move shards online), MongoDB's balancer and `reshardCollection`
(MongoDB 5.0+), DynamoDB's automatic partition splits, Cassandra streaming token ranges to new
nodes, and distributed SQL databases splitting and moving ranges continuously in the
background.

## Tools: Citus, Vitess and Friends

### Citus (PostgreSQL)

Citus is an open-source PostgreSQL extension that turns a group of PostgreSQL servers into one
distributed database. A **coordinator** node holds metadata and plans queries; **worker** nodes
hold shards (ordinary PostgreSQL tables). Your app connects to the coordinator and keeps using
SQL. It is available self-hosted and as Azure Cosmos DB for PostgreSQL.

```pgsql
-- Requires the citus extension and a coordinator with worker nodes
CREATE EXTENSION citus;
SELECT citus_add_node('worker-1', 5432);
SELECT citus_add_node('worker-2', 5432);

-- Shard by customer and co-locate related tables
SELECT create_distributed_table('orders', 'customer_id');
SELECT create_distributed_table('order_items', 'customer_id', colocate_with => 'orders');
SELECT create_reference_table('products');      -- copied to every worker

-- Single-shard: routed to one worker
SELECT * FROM orders WHERE customer_id = 5;
-- Multi-shard: run in parallel on all workers, merged on the coordinator
SELECT status, count(*) FROM orders GROUP BY status;

-- Move shards to balance a newly added worker, online
SELECT citus_rebalance_start();
```

Citus 12 added **schema-based sharding**: each schema (for example one per tenant) becomes a
unit placed on a node, which suits schema-per-tenant SaaS apps with minimal code changes.
Limits to know: the distribution column usually must be part of primary keys and unique
constraints, and some SQL features behave differently across shards.

### Vitess (MySQL)

Vitess, a CNCF project originally built at YouTube, shards MySQL. Applications connect to
**VTGate** (a MySQL-protocol proxy that routes queries), each MySQL instance runs beside a
**VTTablet** agent, and a **VSchema** describes how tables are sharded (**vindexes** map
column values to keyspace ids). It powers very large MySQL deployments and the PlanetScale
service (which now also offers managed PostgreSQL).

```json
{
  "sharded": true,
  "vindexes": { "hash": { "type": "hash" } },
  "tables": {
    "orders":      { "column_vindexes": [{ "column": "customer_id", "name": "hash" }] },
    "order_items": { "column_vindexes": [{ "column": "customer_id", "name": "hash" }] }
  }
}
```

### The landscape

| Option | Model | You get | You give up |
|---|---|---|---|
| Application-level sharding | Your code routes to N PostgreSQL servers | Full control, plain PostgreSQL | Build routing, resharding, cross-shard queries yourself |
| Citus | PostgreSQL extension, coordinator + workers | Distributed SQL on PostgreSQL, parallel analytics | Shard-key rules, coordinator tuning |
| Vitess / PlanetScale | Proxy over sharded MySQL | Proven at huge scale, online resharding | MySQL only, some SQL restrictions |
| MongoDB sharded cluster | `mongos` routers + shard replica sets | Built-in balancer, zone sharding | Document model, shard key choice is critical |
| Cassandra / ScyllaDB / DynamoDB | Partitioned by design | Linear write scaling, multi-region | Query-first modeling, limited joins and transactions |
| CockroachDB / YugabyteDB / Spanner / TiDB | Automatic range sharding + consensus | No manual shards, serializable SQL | Higher per-transaction latency, cost, some PostgreSQL gaps |

:::tip Sharding by tenant is the easy case
If your product is B2B SaaS, `tenant_id` is almost always the shard key, almost every query
already filters by it, and cross-tenant queries are rare (admin reports, which can go to an
analytics store). Add `tenant_id` to every table and every primary key early, even while you
run a single database; it also enables row-level security (Volume 3, chapter 10) and makes a
later move to Citus or per-tenant databases far easier.
:::

## Practice

:::question Q1. Your PostgreSQL primary is at 90% CPU, almost all from reads. Should you shard?
**Answer:** No. Reads are the easy part: first fix the expensive queries and indexes, add
caching, and add read replicas. Sharding is for when writes or data size outgrow one primary.
:::

:::question Q2. Why does range sharding by `created_at` create a hot shard?
**Answer:** New rows always have the newest timestamps, so every insert goes to the shard that
owns the latest range. That shard takes all the writes while older shards only serve reads.
Hashing, or a compound key starting with a high-cardinality column, spreads the writes.
:::

:::question Q3. Roughly what fraction of keys moves when you go from 4 to 5 shards with (a) `hash mod N`, (b) consistent hashing with many virtual nodes?
**Answer:** (a) About 80%: a key stays only if `h mod 4 = h mod 5`. (b) About 20% (1/5): the new
server takes an equal share of keys from the others, and no other keys move.
:::

:::question Q4. What does this query return, and why is the number so round?
```sql
SELECT round(100.0 * count(*) FILTER (
         WHERE (hashtext('k' || i)::bigint & 2147483647) % 2
            <> (hashtext('k' || i)::bigint & 2147483647) % 4) / count(*)) AS pct_moved
FROM generate_series(1, 10000) AS i;
```

**Answer:** It measures how many keys change shard when you go from 2 to 4 shards with
`hash mod N`:

```text
 pct_moved
-----------
        50
(1 row)
```

Doubling is the friendly case of modulo sharding: a key on shard *s* either stays on *s* or
moves to *s + 2*, so exactly the keys with `h mod 4` equal to 2 or 3 move, about half. Each old
shard splits cleanly into two, which is why some teams only ever reshard by doubling.
:::

:::question Q5. Users are sharded by `user_id`. How do you enforce that emails are unique across all shards?
**Answer:** A shard can only check uniqueness among its own rows. Keep a separate lookup table
keyed (and sharded) by email that maps email to user id. Sign-up inserts the email row first
(its unique key rejects duplicates) and then the user row, with a distributed transaction or a
reserve-and-confirm flow that cleans up abandoned reservations.
:::

:::question Q6. A dashboard query fans out to 200 shards and is often slow even though each shard is fast. Why?
**Answer:** Tail latency. The response waits for the slowest of 200 shards. If each shard has
a 1% chance of a slow reply, 1 − 0.99²⁰⁰ ≈ 87% of requests hit at least one slow shard. Serve
such queries from a precomputed or analytics store instead.
:::

:::question Q7. What is a reference table in Citus, and when do you use one?
**Answer:** A small table copied in full to every worker node, such as countries, product
categories or plans. Any shard can join to it locally, so joins between distributed tables and
lookup data never need to cross nodes. Writes are slower because every copy must be updated.
:::

:::question Q8. Why do many systems use thousands of fixed logical shards or slots instead of hashing directly to servers?
**Answer:** The key-to-slot mapping never changes, so a key always stays in the same slot.
Rebalancing only moves whole slots between servers and updates a small map, which is easy to
automate, verify and roll back. Changing the slot count itself would be a full reshuffle, so
it is chosen generously at the start.
:::

:::exercise Find the right shard key
A SaaS invoicing product stores tenants, customers, invoices and invoice lines. The most common
queries are "list a tenant's invoices this month", "show invoice X with its lines" and "total
unpaid per customer of a tenant". Model a single-server version that is ready for sharding by
tenant, and show that a tenant's query hits one hash partition.

**Solution**

```sql
CREATE TABLE invoices (
  tenant_id  int NOT NULL,
  invoice_id bigint NOT NULL,
  customer   text NOT NULL,
  issued_on  date NOT NULL,
  total      numeric(10,2) NOT NULL,
  paid       boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, invoice_id)
) PARTITION BY HASH (tenant_id);
CREATE TABLE invoices_p0 PARTITION OF invoices FOR VALUES WITH (MODULUS 2, REMAINDER 0);
CREATE TABLE invoices_p1 PARTITION OF invoices FOR VALUES WITH (MODULUS 2, REMAINDER 1);

INSERT INTO invoices VALUES
  (1, 1, 'Acme',   '2025-11-03', 1200, false),
  (1, 2, 'Globex', '2025-11-10',  300, true),
  (2, 1, 'Initech','2025-11-12',  950, false);

EXPLAIN (COSTS OFF)
SELECT customer, sum(total) FILTER (WHERE NOT paid) AS unpaid
FROM invoices WHERE tenant_id = 1 GROUP BY customer;
```

```text
                       QUERY PLAN
---------------------------------------------------------
 GroupAggregate
   Group Key: invoices.customer
   ->  Sort
         Sort Key: invoices.customer
         ->  Bitmap Heap Scan on invoices_p0 invoices
               Recheck Cond: (tenant_id = 1)
               ->  Bitmap Index Scan on invoices_p0_pkey
                     Index Cond: (tenant_id = 1)
(8 rows)
```

Every table carries `tenant_id` and has it first in the primary key, so all of a tenant's rows
share a shard and every common query includes the shard key. Invoice lines would use the
primary key `(tenant_id, invoice_id, line_no)` and be co-located with invoices.
:::

:::exercise Plan capacity for a sharded cluster
A messaging product expects 2 billion messages per month, average 1 KB stored per message
including indexes, kept for 2 years, and 20,000 message writes per second at peak. One shard
server should hold at most 2 TB and handle at most 5,000 writes per second at peak with room to
spare. How many shards do you need, and how many logical shards would you create?

**Solution**

```sql
SELECT round((2e9 * 24 * 1024 / 1024 ^ 4)::numeric, 1) AS total_tib,
       ceil(2e9 * 24 * 1024 / 1024 ^ 4 / 2) AS shards_for_storage,
       ceil(20000 / 5000.0)               AS shards_for_writes;
```

```text
 total_tib | shards_for_storage | shards_for_writes
-----------+--------------------+-------------------
      44.7 |                 23 |                 4
(1 row)
```

Storage dominates: about 44.7 TiB needs 23 servers at 2 TB each; writes alone would need only
4. Plan for growth and replicas: start with around 32 physical shards (each with its own
replicas for availability), and create 1,024 or 4,096 logical shards so you can later move to
64 or 128 servers by moving whole logical shards. Shard by `conversation_id` so a chat's
messages stay together and stay ordered.
:::

:::exercise Rescue a hot tenant
One tenant out of 5,000 suddenly generates 40% of all writes and its shard is at 95% CPU while
others idle. Describe an immediate fix and a long-term design, and show the directory change
that pins the tenant to a dedicated server.

**Solution**

```sql
CREATE TABLE tenant_directory (
  tenant_id int PRIMARY KEY,
  server    text NOT NULL,
  dedicated boolean NOT NULL DEFAULT false);
INSERT INTO tenant_directory
SELECT t, 'db' || ((hashtext('tenant:' || t)::bigint & 2147483647) % 8 + 1), false
FROM generate_series(1, 5000) AS t;

-- Tenant 42 is copied to db9 (logical replication, verify), then routing flips:
UPDATE tenant_directory SET server = 'db9', dedicated = true WHERE tenant_id = 42;

SELECT server, count(*) AS tenants, bool_or(dedicated) AS has_dedicated
FROM tenant_directory GROUP BY server ORDER BY server;
```

```text
 server | tenants | has_dedicated
--------+---------+---------------
 db1    |     646 | f
 db2    |     588 | f
 db3    |     599 | f
 db4    |     662 | f
 db5    |     642 | f
 db6    |     629 | f
 db7    |     635 | f
 db8    |     598 | f
 db9    |       1 | t
(9 rows)
```

Immediate: rate-limit or queue the tenant's heaviest operation and cache its hot reads.
Long-term: use directory-based routing so large tenants can be moved to dedicated servers
(copy with logical replication, catch up, flip one directory row, clean up), and charge for it
as an enterprise tier. If a single tenant outgrows one server, shard that tenant's data by a
second key (for example `tenant_id, project_id`).
:::

:::remember
- Shard last: fix queries, pool connections, scale up, cache, add replicas and partition first.
  Shard for write throughput, data size, isolation or residency.
- Range sharding keeps ranges together but creates hot spots on increasing keys; hash sharding
  spreads keys but fans out range queries; directories give control at the cost of a lookup.
- `hash mod N` reshuffles about 80% of keys when N goes from 4 to 5; consistent hashing with
  virtual nodes moves about 1/N. Many fixed logical slots on few servers is the practical form.
- A good shard key is in almost every query, keeps transactions local, has high cardinality,
  spreads load and never changes. For SaaS it is `tenant_id`.
- Fix hot keys with caching, tenant isolation or key splitting with read-time merging.
- Cross-shard queries suffer from tail latency; co-locate related tables, replicate reference
  tables, and keep fan-out queries off hot paths.
- Uniqueness and secondary lookups across shards need lookup tables or global indexes.
- Citus (PostgreSQL), Vitess (MySQL), MongoDB, Cassandra/DynamoDB and distributed SQL each
  automate parts of sharding; know what each makes you give up.
:::
