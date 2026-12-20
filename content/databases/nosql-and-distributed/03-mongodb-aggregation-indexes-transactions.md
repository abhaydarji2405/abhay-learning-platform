# MongoDB Aggregation, Indexes and Transactions

:::goals
- Build aggregation pipelines with `$match`, `$group`, `$project`, `$unwind`, `$lookup` and `$facet`
- Translate every pipeline stage to its SQL equivalent and run the SQL version yourself
- Create single, compound, multikey, text, TTL, unique and partial indexes
- Read `explain()` output and order compound index fields with the ESR rule
- Use multi-document transactions correctly and know what they cost
- Choose read concerns, write concerns and read preferences for each operation
- Explain how replica sets elect a primary and how sharding routes queries by shard key
:::

## The Aggregation Pipeline

:::eli10 A factory conveyor belt
Picture a conveyor belt with workers standing along it. The first worker throws away boxes that
are not red. The next one opens each box and takes out the toys. The next one sorts toys into
piles by colour and counts each pile. At the end of the belt you get a small list of answers.
Each worker does one simple job and passes the result on. That belt is MongoDB's aggregation
pipeline, and each worker is a **stage**.
:::

`find()` filters and shapes documents. Anything more (grouping, joining, reshaping, totals)
uses **`aggregate()`** with a pipeline: an array of stages. Documents flow through the stages in
order; each stage's output is the next stage's input.

```mermaid
flowchart LR
  A["orders collection"] -->|"all documents"| M["$match: not cancelled"]
  M -->|"fewer documents"| U["$unwind: one per item"]
  U -->|"item documents"| G["$group: by customer"]
  G -->|"one per customer"| S["$sort: revenue desc"]
  S -->|"sorted"| L["$limit: 3"]
```

For the examples, imagine the shop's orders stored the MongoDB way: one document per order with
the customer's name copied in (extended reference) and the items embedded:

```mongosh
{
  _id: 1,
  customer: { _id: 1, name: "Asha Patel", country: "India" },
  status: "delivered",
  orderedAt: ISODate("2025-01-05T10:15:00Z"),
  items: [
    { productId: 1, name: "Laptop Pro 14", qty: 1, price: NumberDecimal("1499.00") },
    { productId: 5, name: "USB-C Cable", qty: 2, price: NumberDecimal("12.99") }
  ]
}
```

### A first pipeline: best customers

```mongosh
db.orders.aggregate([
  { $match: { status: { $ne: "cancelled" } } },
  { $unwind: "$items" },
  { $group: {
      _id: "$customer.name",
      revenue: { $sum: { $multiply: ["$items.qty", "$items.price"] } },
      orders: { $addToSet: "$_id" }
  } },
  { $project: { _id: 0, name: "$_id", revenue: 1, orders: { $size: "$orders" } } },
  { $sort: { revenue: -1 } },
  { $limit: 3 }
])
```

```text
[
  { revenue: Decimal128('2597.00'), name: 'George Miller', orders: 2 },
  { revenue: Decimal128('2499.99'), name: 'Kiran Rao', orders: 2 },
  { revenue: Decimal128('1931.94'), name: 'Asha Patel', orders: 4 }
]
```

The output above is what this pipeline returns for the shop data (computed from the same rows
as the SQL below; field order in the shell may differ). Reading it stage by stage:

- `$match` keeps orders whose status is not `cancelled`. It is the `WHERE`.
- `$unwind: "$items"` turns one order with three items into three documents, each with a
  single `items` object. It is like joining an order to its lines.
- `$group` collects documents with the same `_id` expression and computes **accumulators**:
  `$sum`, `$avg`, `$min`, `$max`, `$push` (collect into an array), `$addToSet` (array without
  duplicates), `$first`, `$last`, `$count`. Field paths in expressions start with `$`.
- `$project` reshapes: keep, drop, rename or compute fields. `$set` (alias `$addFields`) adds
  fields while keeping the rest; `$unset` removes fields.
- `$sort` and `$limit` work as in SQL.

The same report in SQL on the relational shop tables:

```sql
SELECT c.name,
       sum(oi.quantity * oi.unit_price) AS revenue,
       count(DISTINCT o.id)             AS orders
FROM orders o
JOIN customers c    ON c.id = o.customer_id
JOIN order_items oi ON oi.order_id = o.id
WHERE o.status <> 'cancelled'
GROUP BY c.id, c.name
ORDER BY revenue DESC
LIMIT 3;
```

```text
     name      | revenue | orders
---------------+---------+--------
 George Miller | 2597.00 |      2
 Kiran Rao     | 2499.99 |      2
 Asha Patel    | 1931.94 |      4
(3 rows)
```

### Stages and their SQL twins

| Stage | What it does | SQL equivalent |
|---|---|---|
| `$match` | Filter documents | `WHERE` (or `HAVING` after `$group`) |
| `$project`, `$set`, `$unset` | Reshape, compute fields | `SELECT` list |
| `$group` | Group and aggregate | `GROUP BY` + aggregates |
| `$sort`, `$limit`, `$skip` | Order and page | `ORDER BY`, `LIMIT`, `OFFSET` |
| `$unwind` | One document per array element | `CROSS JOIN LATERAL jsonb_array_elements(...)` |
| `$lookup` | Join another collection | `LEFT JOIN` + aggregate into an array |
| `$facet` | Several sub-pipelines over the same input | Several aggregate subqueries in one `SELECT` |
| `$bucket`, `$bucketAuto` | Group into ranges | `width_bucket()` or `CASE` + `GROUP BY` |
| `$count` | Count documents | `SELECT count(*)` |
| `$setWindowFields` | Window functions (MongoDB 5.0+) | `OVER (PARTITION BY … ORDER BY …)` |
| `$out`, `$merge` | Write results to a collection | `CREATE TABLE AS`, `INSERT … ON CONFLICT` |

### $unwind and $group on documents, in SQL

To feel what `$unwind` does, store orders as documents in PostgreSQL and unwind the `items`
array with `jsonb_array_elements`. This is a faithful translation of a pipeline that finds the
best-selling products:

```sql
-- Build an "orders" collection of documents from the shop tables
CREATE TABLE order_docs AS
SELECT jsonb_build_object(
         '_id', o.id, 'status', o.status,
         'items', jsonb_agg(jsonb_build_object('name', p.name, 'qty', oi.quantity))
       ) AS doc
FROM orders o
JOIN order_items oi ON oi.order_id = o.id
JOIN products p     ON p.id = oi.product_id
GROUP BY o.id;

-- { $match: { status: { $ne: "cancelled" } } },
-- { $unwind: "$items" },
-- { $group: { _id: "$items.name", units: { $sum: "$items.qty" } } },
-- { $sort: { units: -1, _id: 1 } }, { $limit: 3 }
SELECT item->>'name' AS _id, sum((item->>'qty')::int) AS units
FROM order_docs
CROSS JOIN LATERAL jsonb_array_elements(doc->'items') AS item
WHERE doc->>'status' <> 'cancelled'
GROUP BY item->>'name'
ORDER BY units DESC, _id
LIMIT 3;
```

```text
            _id            | units
---------------------------+-------
 USB-C Cable               |    10
 Bluetooth Speaker         |     4
 Learning SQL Step by Step |     4
(3 rows)
```

### $lookup: joins when you need them

`$lookup` performs a left outer join to another collection in the same database and puts the
matches into an **array** field:

```mongosh
db.customers.aggregate([
  { $match: { country: "India" } },
  { $lookup: {
      from: "orders",
      localField: "_id",
      foreignField: "customer._id",
      as: "orders"
  } },
  { $project: { _id: 0, name: 1, orderCount: { $size: "$orders" } } },
  { $sort: { orderCount: -1 } }
])
```

The pipeline form of `$lookup` lets you filter, sort and project inside the join, which keeps
the embedded array small:

```mongosh
{ $lookup: {
    from: "orders",
    localField: "_id",
    foreignField: "customer._id",
    pipeline: [
      { $match: { status: "delivered" } },
      { $project: { _id: 1, orderedAt: 1 } }
    ],
    as: "deliveredOrders"
} }
```

In SQL, a `$lookup` that builds an array is a `LEFT JOIN` plus `jsonb_agg` (or a correlated
subquery):

```sql
SELECT c.name,
       count(o.id) AS order_count,
       coalesce(jsonb_agg(o.id ORDER BY o.id) FILTER (WHERE o.id IS NOT NULL), '[]')
         AS order_ids
FROM customers c
LEFT JOIN orders o ON o.customer_id = c.id
WHERE c.country = 'India'
GROUP BY c.id, c.name
ORDER BY order_count DESC, c.name;
```

```text
    name     | order_count |   order_ids
-------------+-------------+----------------
 Asha Patel  |           4 | [1, 4, 12, 24]
 Fatima Khan |           2 | [7, 20]
 Kiran Rao   |           2 | [13, 21]
(3 rows)
```

:::warning $lookup is not a free JOIN
`$lookup` runs the inner lookup once per input document. Without an index on the foreign field
(`customer._id` in `orders`) each lookup is a collection scan, and with large inputs it gets slow
fast. In a sharded cluster, joining against a sharded collection is supported (MongoDB 5.1+) but
costs network round trips. If a pipeline needs `$lookup` on its hot path, ask whether the data
should be embedded or copied instead (Chapter 2).
:::

### $facet: several answers in one pass

`$facet` runs several sub-pipelines on the same input and returns one document with an array per
facet. It is how search pages get "results + counts by category + counts by price range" in one
round trip.

```mongosh
db.products.aggregate([
  { $facet: {
      byPriceRange: [
        { $bucket: { groupBy: "$price", boundaries: [0, 50, 200, 1000, 100000],
                     default: "other", output: { count: { $sum: 1 } } } }
      ],
      outOfStock: [ { $match: { stock: 0 } }, { $count: "count" } ],
      priciest:   [ { $sort: { price: -1 } }, { $limit: 1 }, { $project: { name: 1 } } ]
  } }
])
```

```text
[
  {
    byPriceRange: [
      { _id: 0, count: 8 },
      { _id: 50, count: 7 },
      { _id: 200, count: 4 },
      { _id: 1000, count: 1 }
    ],
    outOfStock: [ { count: 2 } ],
    priciest: [ { _id: 1, name: 'Laptop Pro 14' } ]
  }
]
```

The SQL version uses one subquery per facet, wrapped in one JSON object:

```sql
SELECT jsonb_pretty(jsonb_build_object(
  'byPriceRange',
    (SELECT jsonb_agg(jsonb_build_object('_id', lower_bound, 'count', n)
                      ORDER BY lower_bound)
     FROM (SELECT (ARRAY[0, 50, 200, 1000])[width_bucket(price, ARRAY[0, 50, 200, 1000])]
                    AS lower_bound,
                  count(*) AS n
           FROM products GROUP BY 1) b),
  'outOfStock', (SELECT count(*) FROM products WHERE stock = 0),
  'priciest',   (SELECT name FROM products ORDER BY price DESC LIMIT 1)
)) AS facets;
```

```text
              facets
----------------------------------
 {
     "priciest": "Laptop Pro 14",
     "outOfStock": 2,
     "byPriceRange": [
         {
             "_id": 0,
             "count": 8
         },
         {
             "_id": 50,
             "count": 7
         },
         {
             "_id": 200,
             "count": 4
         },
         {
             "_id": 1000,
             "count": 1
         }
     ]
 }
(1 row)
```

### Window functions with $setWindowFields

MongoDB 5.0 added `$setWindowFields`, the equivalent of SQL window functions (Volume 2,
Chapter 2): running totals, ranks, moving averages.

```mongosh
db.orders.aggregate([
  { $match: { status: { $ne: "cancelled" } } },
  { $set: { month: { $dateTrunc: { date: "$orderedAt", unit: "month" } } } },
  { $group: { _id: "$month", orders: { $sum: 1 } } },
  { $setWindowFields: {
      sortBy: { _id: 1 },
      output: { runningOrders: { $sum: "$orders",
                                 window: { documents: ["unbounded", "current"] } } }
  } }
])
```

### Pipeline performance rules

- **Filter first.** Put `$match` (and `$sort` + `$limit`) at the start so they can use indexes.
  Only stages at the beginning of the pipeline, before any reshaping, can use an index.
- **Shrink early.** `$project` away large fields you don't need before `$group` or `$lookup`.
- **Memory.** Each blocking stage (`$group`, `$sort`) has a 100 MB memory limit; beyond it, it
  spills to disk. Since MongoDB 6.0, spilling is allowed by default
  (`allowDiskUseByDefault`), which is slower but no longer fails the query.
- **The optimizer helps.** MongoDB reorders and merges some stages (for example moving a `$match`
  before a `$project` and coalescing `$sort` + `$limit` into a top-k sort). Check with
  `explain()`.
- **Precompute what is read often.** A dashboard that runs a heavy pipeline every second should
  read from a collection maintained by `$merge` on a schedule (a materialized view) or from the
  computed pattern (Chapter 2).

## Indexes

:::eli10 The tabs in the binder
Without tabs, finding one card means flipping through the whole binder. Tabs sorted by name let
you jump straight to "P". You can add more tab sets (by city, by birthday), but every new card
must then be filed behind every tab set, which takes longer.
:::

MongoDB indexes are B-trees, just like PostgreSQL's default index (Volume 3, Chapter 3), and the
same trade-offs apply: faster reads, slower writes, more memory. Every collection has a unique
index on `_id`. A query without a usable index does a **COLLSCAN** (collection scan), the
equivalent of a sequential scan.

```mongosh
db.orders.createIndex({ status: 1 })                         // single field, ascending
db.orders.createIndex({ "customer._id": 1, orderedAt: -1 })  // compound
db.users.createIndex({ email: 1 }, { unique: true })         // unique
db.orders.createIndex(                                        // partial
  { orderedAt: -1 },
  { partialFilterExpression: { status: { $in: ["pending", "paid"] } } }
)
db.orders.getIndexes()
db.orders.dropIndex("status_1")
```

`1` means ascending and `-1` descending. For a single-field index the direction does not matter
(it can be read both ways); in a compound index it matters for sorts that mix directions.

| Index type | Use it for | Notes |
|---|---|---|
| Single field | Equality and range on one field | `{ field: 1 }` |
| Compound | Queries on several fields, and sorts | Field order matters: see ESR below |
| Multikey | Fields holding **arrays** | Created automatically when a field contains an array; one entry per element |
| Text | Simple keyword search | One text index per collection; `$text` queries |
| TTL | Auto-deleting old documents | Single date field + `expireAfterSeconds` |
| Unique | Enforcing uniqueness | Can be compound; also partial |
| Partial | Indexing only some documents | `partialFilterExpression`; smaller and faster |
| Wildcard | Unknown or dynamic field names | `{ "attrs.$**": 1 }` for attribute-style data |
| Hashed | Hashed sharding, equality only | `{ userId: "hashed" }` |
| 2dsphere | Geospatial queries | `$near`, `$geoWithin` |

### Multikey indexes

Index a field that holds an array and MongoDB indexes **each element**, so
`find({ tags: "usb-c" })` uses the index. A compound index can contain at most one array field
per document; indexing `{ tags: 1, sizes: 1 }` fails for a document where both are arrays.
Large arrays make large indexes: another reason to avoid unbounded arrays.

### Text indexes

```mongosh
db.products.createIndex({ name: "text", description: "text" })
db.products.find(
  { $text: { $search: "wireless mouse" } },
  { name: 1, score: { $meta: "textScore" } }
).sort({ score: { $meta: "textScore" } })
```

Text indexes tokenize and stem words, like PostgreSQL's `tsvector` (Volume 3, Chapter 9). They
are fine for basic keyword search. For relevance tuning, typo tolerance, facets and
autocomplete, MongoDB Atlas offers Atlas Search (built on Apache Lucene), and recent 8.x
releases bring search and vector search to self-managed servers in preview. Chapter 7 explains
how search engines work.

### TTL indexes

A TTL index deletes documents automatically after a time. Use it for sessions, verification
codes, temporary carts and logs:

```mongosh
// Delete each session at its own expiresAt time
db.sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })

// Or delete events 30 days after createdAt
db.events.createIndex({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 })
```

A background task checks TTL indexes about **every 60 seconds**, so documents can outlive their
expiry by a minute or more on a busy server. Never rely on a TTL index for security; your
code must still check `expiresAt` when it reads a session. The same idea in PostgreSQL is an
`expires_at` column, a filter on read, and a scheduled `DELETE` (Chapter 4 builds one).

### Reading explain()

```mongosh
db.orders.find({ status: "paid" }).sort({ orderedAt: -1 }).explain("executionStats")
```

A shortened, illustrative result after creating `{ status: 1, orderedAt: -1 }`:

```text
{
  queryPlanner: {
    winningPlan: {
      stage: 'FETCH',
      inputStage: {
        stage: 'IXSCAN',
        keyPattern: { status: 1, orderedAt: -1 },
        indexName: 'status_1_orderedAt_-1',
        direction: 'forward'
      }
    },
    rejectedPlans: []
  },
  executionStats: {
    nReturned: 3,
    executionTimeMillis: 0,
    totalKeysExamined: 3,
    totalDocsExamined: 3
  }
}
```

The numbers to compare are **nReturned**, **totalKeysExamined** and **totalDocsExamined**. In a
perfect plan all three are about equal. If `totalDocsExamined` is 500,000 and `nReturned` is 10,
the index is missing or poorly ordered. Stage names to know: `COLLSCAN` (no index), `IXSCAN`
(index scan), `FETCH` (load documents from index pointers), `SORT` (in-memory sort: often a sign
the index does not match the sort), `PROJECTION_COVERED` (answered from the index alone, like an
index-only scan in PostgreSQL). On MongoDB 7 and 8, many plans run in the slot-based execution
engine and the winning plan appears under a `queryPlan` field, but the same stage names apply.

### The ESR rule for compound indexes

:::eli10 Shelves, then order, then a range
To find "all red books, by publication date, longer than 300 pages" fast, you'd want a shelf for
each colour (equality), books on it already in date order (sort), and then you'd skip the short
ones as you walk along (range). If the shelf were ordered by length instead, you'd have to grab
all the long red books and re-sort them by date by hand.
:::

Order the fields of a compound index as **Equality, Sort, Range** (ESR):

1. **Equality** fields first (`status: "paid"`): they narrow to one contiguous slice of the index.
2. **Sort** fields next (`orderedAt: -1`): inside that slice, entries are already in sort order,
   so no in-memory `SORT` stage is needed.
3. **Range** fields last (`amount: { $gt: 900 }`): filtered while walking the index.

If the range field comes before the sort field, the index returns entries ordered by the range
field, and the database must sort the results itself. The rule is not MongoDB-specific: it
follows from how B-trees work, so you can watch it happen in PostgreSQL:

```sql
-- db: empty
CREATE TABLE payments AS
SELECT g AS id,
       (ARRAY['paid','pending','failed'])[g % 3 + 1] AS status,
       (g * 7919) % 1000 AS amount,
       timestamptz '2025-01-01' + make_interval(mins => g) AS created_at
FROM generate_series(1, 100000) AS g;

-- E, R, S order: equality, range, then sort
CREATE INDEX pay_ers ON payments (status, amount, created_at);
ANALYZE payments;
EXPLAIN (COSTS OFF)
SELECT id FROM payments
WHERE status = 'paid' AND amount > 900
ORDER BY created_at LIMIT 10;

-- E, S, R order
DROP INDEX pay_ers;
CREATE INDEX pay_esr ON payments (status, created_at, amount);
EXPLAIN (COSTS OFF)
SELECT id FROM payments
WHERE status = 'paid' AND amount > 900
ORDER BY created_at LIMIT 10;
```

```text
                                  QUERY PLAN
------------------------------------------------------------------------------
 Limit
   ->  Sort
         Sort Key: created_at
         ->  Bitmap Heap Scan on payments
               Recheck Cond: ((status = 'paid'::text) AND (amount > 900))
               ->  Bitmap Index Scan on pay_ers
                     Index Cond: ((status = 'paid'::text) AND (amount > 900))
(7 rows)

DROP INDEX

CREATE INDEX

                            QUERY PLAN
------------------------------------------------------------------
 Limit
   ->  Index Scan using pay_esr on payments
         Index Cond: ((status = 'paid'::text) AND (amount > 900))
(3 rows)
```

With the E-R-S index, PostgreSQL finds every matching row and then sorts them (`Sort` node).
With the E-S-R index, it walks the index in `created_at` order, checks `amount` on the way, and
stops after 10 rows: no sort at all. MongoDB's planner behaves the same way, and the
equivalent MongoDB index is `{ status: 1, orderedAt: -1, amount: 1 }`.

:::tip Index checklist for a MongoDB collection
- Index every field used in frequent filters, joins (`$lookup` foreign fields) and sorts.
- Prefer one good compound index over several single-field ones; a compound index on
  `{ a: 1, b: 1 }` also serves queries on `a` alone (the leftmost prefix rule).
- Use partial indexes for "active" subsets, and unique indexes for business rules.
- Watch `$indexStats` for indexes that are never used and drop them.
- Make sure the working set (hot data plus indexes) fits in RAM.
:::

## Transactions

:::eli10 All the cards change, or none do
Changing one card in the binder is always safe: nobody ever sees half a card. But moving a toy
from one child's card to another's needs two cards changed. If you get interrupted after the
first, the toy has vanished. A transaction is a promise: both cards change, or neither does.
:::

**A single-document write is always atomic** in MongoDB, including updates that touch many
fields and nested arrays. Good document design (Chapter 2) puts things that must change together
in one document, so most operations need nothing more.

When an operation must change several documents atomically, use a **multi-document
transaction** (MongoDB 4.0+ on replica sets, 4.2+ on sharded clusters). Transactions need a
replica set or sharded cluster; a standalone server cannot run them. In Node.js:

```ts
import { MongoClient } from "mongodb";

const client = new MongoClient(process.env.MONGODB_URI!);
const db = client.db("shop");

export async function placeOrder(order: { _id: number; productId: number; qty: number }) {
  const session = client.startSession();
  try {
    await session.withTransaction(
      async () => {
        const res = await db.collection("products").updateOne(
          { _id: order.productId, stock: { $gte: order.qty } },
          { $inc: { stock: -order.qty } },
          { session },
        );
        // throwing aborts the transaction
        if (res.matchedCount === 0) throw new Error("Out of stock");
        await db.collection("orders").insertOne({ ...order, status: "paid" }, { session });
      },
      { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } },
    );
  } finally {
    await session.endSession();
  }
}
```

Every operation inside must pass the `session`; an operation without it runs **outside** the
transaction. `withTransaction` commits when the callback finishes, aborts when it throws, and
automatically **retries** the whole callback on `TransientTransactionError` (for example a write
conflict or a primary election) and retries the commit on `UnknownTransactionCommitResult`. So the
callback must be safe to run more than once: no sending emails or calling payment APIs inside it.

:::concept How MongoDB transactions behave
- **Snapshot isolation.** Reads inside a transaction with read concern `snapshot` see a
  consistent point-in-time view, similar to PostgreSQL's Repeatable Read (Volume 3, Chapter 6).
- **Write conflicts fail fast.** If two transactions modify the same document, the second gets a
  `WriteConflict` error and is retried, instead of waiting for a lock like PostgreSQL row locks.
- **Time limit.** By default a transaction is aborted after 60 seconds
  (`transactionLifetimeLimitSeconds`). Keep them short.
- **Cost.** Transactions hold resources and, on sharded clusters, use two-phase commit across
  shards (Chapter 10). They work, but they are slower than single-document writes. MongoDB's own
  advice: model data so that most operations do not need them.
:::

## Read and Write Concerns

:::eli10 How many friends must hear the secret
When you tell a secret to one friend, it's "saved", but if that friend forgets, it's gone. If
you wait until three of your five friends have heard it, it survives even if one or two forget.
A write concern says how many friends must hear it before you walk away. A read concern says
whose version of the story you're willing to believe.
:::

**Write concern** decides when a write is acknowledged:

| Write concern | Acknowledged when | Risk |
|---|---|---|
| `w: 0` | Never (fire and forget) | You never learn about failures |
| `w: 1` | The primary applied it | Lost if the primary dies before replicating (rolled back) |
| `w: "majority"` | A majority of voting members have it | Survives failover. **Default since MongoDB 5.0** |
| `j: true` | Also written to the on-disk journal | Survives a crash of the acknowledging nodes |

**Read concern** decides which data a read may return:

| Read concern | Returns |
|---|---|
| `local` | The node's latest data, which may later be rolled back (default for most reads) |
| `available` | Like local; on sharded clusters may return orphaned documents (fastest) |
| `majority` | Data acknowledged by a majority: will never be rolled back |
| `linearizable` | Majority data, plus confirmation the node is still primary: reads see all prior majority writes |
| `snapshot` | A consistent point-in-time view (transactions and some reads) |

**Read preference** decides which member serves the read: `primary` (default),
`primaryPreferred`, `secondary`, `secondaryPreferred` or `nearest`. Reading from secondaries
spreads load and helps geographically distant users, but those reads can be **stale**, exactly the
replication lag problem from Chapter 1's simulation. To get read-your-writes on secondaries, use a
**causally consistent session**: the driver passes the time of your last write so the secondary
waits until it has caught up.

```ts
const session = client.startSession({ causalConsistency: true });
await users.updateOne({ _id: 17 }, { $set: { name: "Asha P." } }, { session });
const me = await users.findOne(
  { _id: 17 },
  { session, readPreference: "secondaryPreferred", readConcern: { level: "majority" } },
);
// me.name is "Asha P." even if a secondary served the read
```

:::tip Sensible defaults
Keep `w: "majority"` for anything you cannot lose (orders, payments, accounts). Use
`readPreference: "primary"` for reads right after writes and for anything that must be current.
Use secondaries only for reads that tolerate a few seconds of staleness (reports, recommendations,
search pages). Turn on retryable writes (the default in modern drivers) so a write interrupted
by a failover is retried once safely.
:::

## Replica Sets

A **replica set** is a group of `mongod` servers holding the same data: one **primary** that
takes all writes, and **secondaries** that copy the primary's **oplog** (operations log, the
equivalent of PostgreSQL's WAL stream) and apply it. Three members is the usual minimum.

```mermaid
flowchart LR
  APP["App with driver"] -->|"writes and most reads"| P["Primary"]
  P -->|"oplog"| S1["Secondary 1"]
  P -->|"oplog"| S2["Secondary 2"]
  APP -.->|"reads with secondary preference"| S1
  S1 <-->|"heartbeats"| S2
```

Members send heartbeats every two seconds. If the secondaries cannot reach the primary for the
election timeout (10 seconds by default), an eligible secondary calls an **election**; the member
that gets votes from a majority becomes primary. A failover typically completes in about 10–12
seconds, and drivers find the new primary automatically. Writes acknowledged only by the old
primary (`w: 1`) that never reached a majority are **rolled back** when it rejoins: this is why
`w: "majority"` is the default.

Why an odd number of members? Elections need a strict **majority** of voters. With 3 members, 2
can elect a primary while 1 is down. With 4 members you still need 3, so the fourth adds cost
without adding fault tolerance. (An *arbiter* votes without holding data; it is allowed but
discouraged, because it weakens `majority` write guarantees.)

## Sharding

:::eli10 Splitting the binder into several binders
When one binder gets too heavy, you split it into binders A–F, G–M and N–Z and put each on a
different desk. A helper at the door looks at the name on your request and sends you to the right
desk. If you ask "everyone born in May", the helper has to send you to every desk.
:::

A **sharded cluster** spreads a collection over several shards (each shard is itself a replica
set). It has three parts:

- **mongos** routers: the app connects to these; they route each operation.
- **Config servers**: a replica set holding the metadata: which key ranges live on which shard.
- **Shards**: replica sets holding the data.

```mermaid
flowchart LR
  APP["App"] -->|"queries"| R["mongos router"]
  R -->|"metadata"| CFG["Config server replica set"]
  R -->|"shard key range A"| SH1["Shard 1 replica set"]
  R -->|"shard key range B"| SH2["Shard 2 replica set"]
  R -->|"shard key range C"| SH3["Shard 3 replica set"]
```

You choose a **shard key**: one or more fields present in every document. The data is split into
key ranges (historically called chunks), and a balancer moves ranges between shards to keep data
evenly spread.

```mongosh
// enableSharding is optional on MongoDB 6.0+; collections can be sharded directly
sh.enableSharding("shop")
sh.shardCollection("shop.orders", { "customer._id": "hashed" })
```

- **Ranged sharding** keeps nearby key values together: good for range queries, dangerous for
  monotonically increasing keys (timestamps, ObjectIds), because every new insert lands on the
  last range: one hot shard.
- **Hashed sharding** spreads keys evenly; range queries on the key must go to all shards.

A query that includes the shard key is **targeted** to one shard. A query without it is
**scatter-gather** (broadcast to all shards). The shard key decides almost everything about how
well a sharded cluster performs:

| Good shard key property | Why |
|---|---|
| High cardinality | Many distinct values allow many ranges and fine balancing |
| Even frequency | No single value holds a huge share of documents (no "jumbo" ranges) |
| Not monotonically increasing (or hashed) | Inserts spread over shards |
| Present in most queries | Queries are targeted, not broadcast |

Changing your mind used to be very painful. MongoDB 5.0 added `reshardCollection` to change a
shard key online, and MongoDB 8.0 made resharding much faster and added commands to move unsharded
collections between shards. Still, picking the shard key is the most important sharding decision.
Chapter 11 covers sharding strategies in general.

:::warning Don't shard too early
A sharded cluster is several replica sets, a config replica set and routers: much more to run,
monitor and back up. Many workloads fit comfortably on one well-sized replica set with good
indexes. Shard when data size, write throughput or working set clearly exceed one replica set.
:::

## Practice

:::question Q1. In a pipeline, what is the difference between `$project` and `$set`?
**Answer:** `$project` outputs only the fields you list (plus `_id` unless excluded), so it is a
full reshape, like a `SELECT` list. `$set` (alias `$addFields`) adds or overwrites the listed
fields and keeps all other fields. Use `$set` to add computed fields, `$project` to trim
documents down.
:::

:::question Q2. An order document has 3 items. How many documents leave `{ $unwind: "$items" }`, and what does an order with an empty `items` array produce?
**Answer:** Three documents, each a copy of the order with `items` set to one element. An order
with an empty (or missing) array produces no documents at all, so it disappears from later stages.
Use `{ $unwind: { path: "$items", preserveNullAndEmptyArrays: true } }` to keep it, which is like
choosing a `LEFT JOIN` instead of an inner join.
:::

:::question Q3. Why should `$match` come as early as possible in a pipeline?
**Answer:** Stages at the start of a pipeline can use indexes; once documents are reshaped
(`$project`, `$group`, `$unwind`), indexes no longer apply. An early `$match` also shrinks the
number of documents every later stage must process, saving CPU and memory (and avoiding the 100 MB
per-stage limit that triggers disk spilling).
:::

:::question Q4. A query `find({ status: "paid", amount: { $gt: 100 } }).sort({ createdAt: -1 })` is slow and explain shows a SORT stage. Which compound index fixes it?
**Answer:** `{ status: 1, createdAt: -1, amount: 1 }`, following ESR: equality (`status`), then
sort (`createdAt`), then range (`amount`). The index delivers documents already in `createdAt`
order inside the `status` slice, so the in-memory SORT disappears, and `amount` is filtered from
the index keys.
:::

:::question Q5. What do `nReturned`, `totalKeysExamined` and `totalDocsExamined` tell you?
**Answer:** `nReturned` is how many documents the query returned. `totalKeysExamined` is how many
index entries were scanned. `totalDocsExamined` is how many documents were loaded. In an efficient
query the three are close. A large `totalDocsExamined` with a small `nReturned` means the index is
missing or not selective; `totalDocsExamined: 0` means a covered query answered from the index.
:::

:::question Q6. Why can a write acknowledged with `w: 1` be lost, and which write concern prevents that?
**Answer:** With `w: 1`, only the primary has applied the write when it is acknowledged. If the
primary fails before any secondary copies it, a secondary becomes primary without that write, and
when the old primary rejoins its unreplicated writes are rolled back. `w: "majority"` waits until a
majority of voting members have the write, and a new primary is always elected from members
holding majority-committed data, so the write survives.
:::

:::question Q7. Why must the callback passed to `session.withTransaction` be safe to run twice?
**Answer:** The driver automatically retries the whole callback on transient errors (write
conflicts, elections) and retries the commit when its result is unknown. Any side effect outside
the database (sending an email, charging a card) could therefore happen more than once. Do those
after the transaction commits, ideally through an outbox (Chapter 10).
:::

:::question Q8. Why is a timestamp or ObjectId a poor ranged shard key, and what are two alternatives?
**Answer:** Both increase monotonically, so every new document belongs to the highest range,
which lives on one shard: all inserts hit that shard while the others sit idle. Alternatives: a
hashed shard key on that field (spreads inserts, loses efficient range queries on it), or a
compound key that starts with a well-distributed field that queries include, such as
`{ customerId: 1, createdAt: 1 }`.
:::

:::exercise Monthly revenue report, two ways
The finance team wants revenue per month for 2025 (excluding cancelled orders) with a running
total. Write the MongoDB aggregation pipeline for the document model in this chapter, then write
and run the SQL version on the sample shop database.

**Solution**

```mongosh
db.orders.aggregate([
  { $match: { status: { $ne: "cancelled" } } },
  { $unwind: "$items" },
  { $group: {
      _id: { $dateTrunc: { date: "$orderedAt", unit: "month" } },
      revenue: { $sum: { $multiply: ["$items.qty", "$items.price"] } }
  } },
  { $sort: { _id: 1 } },
  { $setWindowFields: {
      sortBy: { _id: 1 },
      output: { runningTotal: { $sum: "$revenue",
                                window: { documents: ["unbounded", "current"] } } }
  } }
])
```

```sql
SELECT to_char(date_trunc('month', o.ordered_at), 'YYYY-MM') AS month,
       sum(oi.quantity * oi.unit_price) AS revenue,
       sum(sum(oi.quantity * oi.unit_price))
         OVER (ORDER BY date_trunc('month', o.ordered_at)) AS running_total
FROM orders o JOIN order_items oi ON oi.order_id = o.id
WHERE o.status <> 'cancelled'
GROUP BY date_trunc('month', o.ordered_at)
ORDER BY month;
```

```text
  month  | revenue | running_total
---------+---------+---------------
 2025-01 | 2657.47 |       2657.47
 2025-02 | 1150.48 |       3807.95
 2025-03 | 1865.96 |       5673.91
 2025-04 |  178.99 |       5852.90
 2025-05 | 1245.48 |       7098.38
 2025-06 |  197.99 |       7296.37
 2025-07 |  987.00 |       8283.37
 2025-08 | 1617.98 |       9901.35
 2025-09 |  153.00 |      10054.35
 2025-10 |  166.48 |      10220.83
 2025-11 | 1314.46 |      11535.29
(11 rows)
```

`$group` by `$dateTrunc` is `GROUP BY date_trunc`, and `$setWindowFields` with a
`["unbounded", "current"]` window is `sum(...) OVER (ORDER BY ...)`. Both systems compute the
running total after grouping.
:::

:::exercise Design indexes for an order history screen
The app has three frequent queries on `orders`: (1) a customer's orders, newest first, 20 per
page; (2) all `pending` orders older than 15 minutes for a cleanup job; (3) look up an order by
its public order number (unique, like `"ORD-2025-000123"`). Write the `createIndex` commands and
explain each choice.

**Solution**

```mongosh
// (1) equality on customer, then sort on orderedAt (ESR without a range)
db.orders.createIndex({ "customer._id": 1, orderedAt: -1 })

// (2) partial index: only pending orders are indexed, so it stays tiny
db.orders.createIndex(
  { orderedAt: 1 },
  { partialFilterExpression: { status: "pending" }, name: "pending_by_time" }
)
// query must include the partial filter to use it:
// db.orders.find({ status: "pending", orderedAt: { $lt: cutoff } })

// (3) unique lookup key
db.orders.createIndex({ orderNumber: 1 }, { unique: true })
```

Query 1 gets a targeted index slice already in date order, so pagination needs no sort (use a
keyset cursor on `orderedAt` rather than `skip`, as in Volume 4, Chapter 13). Query 2's partial
index contains only the few pending orders instead of every order ever placed. Query 3's unique
index both speeds up the lookup and guarantees no two orders share a number.
:::

:::exercise Transfer stock between warehouses safely
Stock is stored as one document per product per warehouse:
`{ _id: "p7:berlin", productId: 7, warehouse: "berlin", qty: 40 }`. Write a Node.js function
that moves `n` units from one warehouse to another atomically, fails cleanly when there is not
enough stock, and survives retries. Then describe a design that avoids the transaction entirely.

**Solution**

```ts
import { MongoClient } from "mongodb";

const client = new MongoClient(process.env.MONGODB_URI!);
const stock = client.db("shop").collection<{ _id: string; qty: number }>("stock");

export async function moveStock(productId: number, from: string, to: string, n: number) {
  await client.withSession((session) =>
    session.withTransaction(async () => {
      const taken = await stock.updateOne(
        { _id: `p${productId}:${from}`, qty: { $gte: n } },
        { $inc: { qty: -n } },
        { session },
      );
      if (taken.matchedCount === 0) throw new Error("Not enough stock");
      await stock.updateOne(
        { _id: `p${productId}:${to}` },
        { $inc: { qty: n } },
        { session, upsert: true },
      );
    }),
  );
}
```

The guarded `$inc` (`qty: { $gte: n }`) prevents negative stock, throwing aborts the
transaction, and both updates commit together or not at all. The callback has no external side
effects, so automatic retries are safe. To avoid a transaction, store all warehouses for a
product in **one document**, `{ _id: 7, qty: { berlin: 40, madrid: 10 } }`, and move stock with a
single atomic update:
`updateOne({ _id: 7, "qty.berlin": { $gte: n } }, { $inc: { "qty.berlin": -n, "qty.madrid": n } })`.
That works because the set of warehouses per product is small and bounded.
:::

:::remember
- The aggregation pipeline is a list of stages; each maps to SQL: `$match` = WHERE, `$group` =
  GROUP BY, `$project` = SELECT list, `$unwind` = lateral unnest, `$lookup` = LEFT JOIN into an
  array, `$facet` = several subqueries, `$setWindowFields` = window functions.
- Put `$match`, `$sort` and `$limit` first so indexes apply; shrink documents early.
- MongoDB indexes are B-trees: single, compound, multikey (arrays), text, TTL, unique, partial,
  wildcard, hashed and geo.
- Read `explain("executionStats")`: keys examined ≈ docs examined ≈ returned is the goal.
- Order compound index fields Equality, Sort, Range; the same B-tree logic applies in PostgreSQL.
- Single-document writes are atomic; multi-document transactions exist but are slower; keep them
  short and their callbacks retry-safe.
- `w: "majority"` (the default) survives failover; `w: 1` can be rolled back. Secondary reads can
  be stale unless you use causal consistency.
- Replica sets elect a primary by majority; sharding routes by shard key. Choose a high-cardinality,
  evenly distributed, non-monotonic key that your queries include.
:::
