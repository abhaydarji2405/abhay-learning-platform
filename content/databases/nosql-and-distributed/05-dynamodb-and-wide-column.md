# DynamoDB, Cassandra and Wide-Column Design

:::goals
- Explain DynamoDB tables, items, partition keys, sort keys and item collections
- Read and write items with the AWS SDK v3 for JavaScript, including queries, conditional writes and transactions
- Choose between GSIs and LSIs, on-demand and provisioned capacity, and use TTL and streams
- Design a single table from a list of access patterns, and practise the same layout in PostgreSQL
- Model Cassandra and ScyllaDB tables with partition keys and clustering columns, query first
- Tune consistency with replication factor and quorums, and explain LSM trees, compaction and tombstones
- Spot hot partitions and fix them with better keys and write sharding
:::

## Two Databases Built for Scale

DynamoDB and Cassandra both come from the same idea: Amazon's 2007 **Dynamo** paper, which
described a key-value store that stays available and fast at huge scale by spreading data across
many machines by key. Cassandra (open-sourced by Facebook in 2008) combined Dynamo's distribution
with Google Bigtable's data model of partitions and sorted rows. Amazon DynamoDB (2012) is a fully
managed service with its own design that keeps the key-based, partitioned approach.

Both reward the same discipline: **know your access patterns, choose keys that spread load
evenly, and store data in the shape each query needs.** Both punish ad-hoc queries.

:::eli10 A giant warehouse with numbered aisles
Imagine a warehouse so big it is split across many buildings. Every box has an aisle number
(the partition key) and a position on the shelf (the sort key). The aisle number tells the
workers which building and which aisle to walk to; inside the aisle, boxes are lined up in
order, so "all boxes in aisle 17 from position 100 to 200" is quick. But "all red boxes in the
warehouse" means walking every aisle in every building. These databases are that warehouse.
:::

## DynamoDB Basics

**Amazon DynamoDB** is a serverless key-value and document database. There are no servers to
manage, it scales from zero to millions of requests per second, and a well-designed key lookup
takes single-digit milliseconds at any size.

- A **table** holds **items** (rows). An item is a set of **attributes** and can be up to
  **400 KB**.
- Every item must have the table's **primary key**. Other attributes are free-form: items in one
  table can have different attributes.
- The primary key is either:
  - a **partition key** alone (simple key): `userId`, or
  - a **partition key + sort key** (composite key): `customerId` + `orderDate`.

DynamoDB hashes the partition key to decide which **physical partition** (storage node) holds
the item. All items with the same partition key form an **item collection**, stored together and
**sorted by sort key**. That gives you exactly two efficient ways to read:

1. **GetItem**: one item by its full primary key.
2. **Query**: items in **one** item collection (partition key equality), optionally narrowed by a
   sort key condition (`=`, `<`, `<=`, `>`, `>=`, `BETWEEN`, `begins_with`), in sort order.

Everything else is a **Scan**: reading the whole table. Scans are slow and expensive on large
tables and are for exports and one-off jobs only.

```mermaid
flowchart LR
  Q["Query PK = CUSTOMER#1"] -->|"hash of partition key"| P2["Partition 2"]
  P1["Partition 1"] --- P2
  P2 --- P3["Partition 3"]
  P2 -->|"sorted by SK"| IC["Item collection: PROFILE, ORDER#2025-01-05, ORDER#2025-02-02"]
```

### The item format

The low-level API describes each attribute with a type tag. This is "DynamoDB JSON":

```json
{
  "PK":        { "S": "CUSTOMER#1" },
  "SK":        { "S": "PROFILE" },
  "name":      { "S": "Asha Patel" },
  "city":      { "S": "Mumbai" },
  "orders":    { "N": "4" },
  "vip":       { "BOOL": true },
  "tags":      { "SS": ["early-adopter", "newsletter"] },
  "address":   { "M": { "line1": { "S": "12 Sea View Rd" }, "zip": { "S": "400001" } } },
  "lastViews": { "L": [ { "N": "3" }, { "N": "7" } ] }
}
```

| Tag | Type | Note |
|---|---|---|
| `S`, `N`, `B` | String, Number, Binary | Numbers are sent as strings and stored exactly (up to 38 digits) |
| `BOOL`, `NULL` | Boolean, null | |
| `M`, `L` | Map, List | Nested documents and arrays |
| `SS`, `NS`, `BS` | String/Number/Binary sets | Unique, unordered values |

You rarely write this by hand. The **DynamoDB Document Client** in the AWS SDK v3
(`@aws-sdk/lib-dynamodb`) converts plain JavaScript objects to and from this format.

### Reading and writing with the AWS SDK v3

```ts
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient, PutCommand, GetCommand, QueryCommand, UpdateCommand,
} from "@aws-sdk/lib-dynamodb";

const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: "eu-west-1" }));
const TableName = "shop";

// PutItem: create or replace
await doc.send(new PutCommand({
  TableName,
  Item: { PK: "CUSTOMER#1", SK: "PROFILE", name: "Asha Patel", city: "Mumbai", orders: 4 },
}));

// GetItem: one item by full key
const { Item } = await doc.send(new GetCommand({
  TableName,
  Key: { PK: "CUSTOMER#1", SK: "PROFILE" },
}));

// Query: newest 10 orders for a customer (one item collection, sort key prefix)
const { Items, LastEvaluatedKey } = await doc.send(new QueryCommand({
  TableName,
  KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
  ExpressionAttributeValues: { ":pk": "CUSTOMER#1", ":prefix": "ORDER#" },
  ScanIndexForward: false,        // descending by sort key
  Limit: 10,
}));

// UpdateItem: atomic counter, and return the new value
const { Attributes } = await doc.send(new UpdateCommand({
  TableName,
  Key: { PK: "CUSTOMER#1", SK: "PROFILE" },
  UpdateExpression: "SET orders = orders + :one, lastOrderAt = :now",
  ExpressionAttributeValues: { ":one": 1, ":now": "2025-10-10T08:20:00Z" },
  ReturnValues: "UPDATED_NEW",
}));
```

An illustrative result of that `Query`:

```text
Items: [
  { PK: 'CUSTOMER#1', SK: 'ORDER#2025-10-10#24', status: 'paid', total: 119.98 },
  { PK: 'CUSTOMER#1', SK: 'ORDER#2025-05-03#12', status: 'shipped', total: 249 },
  { PK: 'CUSTOMER#1', SK: 'ORDER#2025-02-02#4', status: 'delivered', total: 37.98 },
  { PK: 'CUSTOMER#1', SK: 'ORDER#2025-01-05#1', status: 'delivered', total: 1524.98 }
]
LastEvaluatedKey: undefined
```

Expressions to know:

- **KeyConditionExpression**: which items to read (partition key equality, optional sort key
  condition). Decides the cost.
- **FilterExpression**: drops items **after** they are read. You still pay for everything read,
  so a filter that discards 99% of items is a modeling smell.
- **ProjectionExpression**: which attributes to return.
- **UpdateExpression**: `SET`, `REMOVE`, `ADD` (numbers and sets), `DELETE` (from sets).
- **ConditionExpression**: makes a write conditional (below).
- Reserved words (`status`, `name`, `date`, …) must be aliased with `ExpressionAttributeNames`
  (`"#s": "status"`).

:::warning Pagination is not optional
A `Query` or `Scan` returns at most **1 MB** of data per call (before any filter is applied). If
`LastEvaluatedKey` is present, there is more: pass it as `ExclusiveStartKey` in the next call. A
common bug is reading only the first page and silently missing data. `Limit` caps the number of
items **evaluated**, not the number returned after filtering.
:::

### Read consistency

Reads are **eventually consistent** by default: a read right after a write may return the old
value for a short time (usually well under a second), because each partition has three replicas
across availability zones and the read may hit one that hasn't caught up. Set
`ConsistentRead: true` for a **strongly consistent** read from the leader replica; it costs
twice as much and is not available on global secondary indexes.

### Capacity modes

| Mode | You pay for | Good for |
|---|---|---|
| **On-demand** | Each request (read and write request units) | Unknown, spiky or new workloads; the usual default today |
| **Provisioned** | A fixed number of RCUs and WCUs per second, optionally auto-scaled | Steady, predictable traffic where it is cheaper |

One **RCU** is one strongly consistent read per second of an item up to 4 KB (or two eventually
consistent reads). One **WCU** is one write per second of an item up to 1 KB. A 3.5 KB item costs
4 WCUs to write. Small items are cheap; large items are expensive on every write, which is a
reason to split rarely-changed big attributes from frequently-updated small ones.

Regardless of mode, a single partition supports roughly **3,000 read units and 1,000 write
units per second**. DynamoDB splits busy partitions automatically and has adaptive capacity, but a
**single partition key value** that receives more traffic than one partition can serve will be
throttled. That is the hot partition problem, covered at the end of this chapter.

### Conditional writes and transactions

A **condition expression** makes a write succeed only if the item is in an expected state. This is
how you get uniqueness and optimistic locking without locks:

```ts
import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { PutCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";

// Create only if it does not exist (like INSERT without ON CONFLICT)
await doc.send(new PutCommand({
  TableName,
  Item: { PK: "EMAIL#asha@example.com", SK: "EMAIL", customerId: 1 },
  ConditionExpression: "attribute_not_exists(PK)",
}));

// Optimistic locking with a version number
try {
  await doc.send(new UpdateCommand({
    TableName,
    Key: { PK: "PRODUCT#7", SK: "PRODUCT" },
    UpdateExpression: "SET stock = stock - :q, version = version + :one",
    ConditionExpression: "version = :v AND stock >= :q",
    ExpressionAttributeValues: { ":q": 1, ":one": 1, ":v": 12 },
  }));
} catch (e) {
  if (e instanceof ConditionalCheckFailedException) {
    // someone changed it first, or it's out of stock: reload and retry or fail
  } else throw e;
}
```

**Transactions** (`TransactWriteItems`, `TransactGetItems`) group up to **100** actions across
items and tables into one all-or-nothing operation, with condition checks. They cost twice the
normal capacity. A classic use: enforce a unique email by writing the user item and an
`EMAIL#…` item in one transaction, each with `attribute_not_exists(PK)`.

```ts
import { TransactWriteCommand } from "@aws-sdk/lib-dynamodb";

await doc.send(new TransactWriteCommand({
  TransactItems: [
    { Put: {
        TableName,
        Item: { PK: "CUSTOMER#13", SK: "PROFILE", email: "new@example.com" },
        ConditionExpression: "attribute_not_exists(PK)",
    } },
    { Put: {
        TableName,
        Item: { PK: "EMAIL#new@example.com", SK: "EMAIL", customerId: 13 },
        ConditionExpression: "attribute_not_exists(PK)",
    } },
  ],
}));
```

### Secondary indexes: GSI and LSI

The base table answers queries by its own key. To query by something else, add an index:

| | Global secondary index (GSI) | Local secondary index (LSI) |
|---|---|---|
| Key | Any partition key and sort key | **Same** partition key, different sort key |
| Created | Any time | Only when the table is created |
| Consistency | Eventually consistent only | Strong or eventual |
| Capacity | Its own (writes to the table are copied to it) | Shares the table's |
| Limits | Up to 20 per table | Up to 5; item collection limited to 10 GB |

A GSI is really a second, automatically maintained copy of the data, keyed differently, kept up to
date asynchronously. Two powerful tricks:

- **Sparse indexes**: only items that **have** the index key attributes appear in the index. Put a
  `GSI1PK = "OPEN"` attribute only on open support tickets, and the index contains only open
  tickets: tiny and fast. Remove the attribute when the ticket closes.
- **Overloaded indexes**: in single-table design, one GSI with generic attribute names
  (`GSI1PK`, `GSI1SK`) serves several access patterns for different item types.

### TTL and streams

**TTL**: pick an attribute holding an expiry time in **epoch seconds**. DynamoDB deletes expired
items in the background at no cost, typically within a few days of expiry (not instantly), so
queries should still filter out items whose TTL has passed. Use it for sessions, carts,
idempotency keys and old events.

**DynamoDB Streams**: an ordered, 24-hour log of every item change (new and old images). A Lambda
function or consumer reads it to update aggregates, sync a search index or a warehouse, send
notifications, or replicate. It is DynamoDB's built-in **change data capture**, and the safe way to
avoid dual writes (Chapter 1). Global tables use it to replicate across regions.

## Single-Table Design

:::eli10 One drawer with smart labels
Instead of a separate drawer for customers, orders and order items, you keep everything for one
customer in one labelled section of a single drawer: their profile card at the front, then their
orders in date order. When you want "Asha and her recent orders", you pull out one section and
you're done. The labels are carefully chosen so every question you need to ask is "open one
section and read from the front or the back".
:::

DynamoDB has no joins. If the app needs "a customer and their latest orders" in one fast request,
those items must live in the **same item collection**. **Single-table design** stores several
entity types in one table, with generic key attributes (`PK`, `SK`) whose values are built from
prefixes like `CUSTOMER#1` and `ORDER#2025-01-05#1`, so related items sort next to each other.

### Step 1: list the access patterns

For a slice of the shop:

| # | Access pattern | Frequency |
|---|---|---|
| A1 | Get a customer profile | Very high |
| A2 | Get a customer's orders, newest first | High |
| A3 | Get one order with all its items | High |
| A4 | Find a customer by email (and keep emails unique) | Medium (login) |
| A5 | List orders by status, oldest first (for the warehouse team) | Medium |

### Step 2: design keys so each pattern is one request

| Entity | PK | SK | GSI1PK | GSI1SK |
|---|---|---|---|---|
| Customer | `CUSTOMER#<id>` | `PROFILE` | | |
| Order (summary) | `CUSTOMER#<id>` | `ORDER#<date>#<orderId>` | `STATUS#<status>` | `<date>#<orderId>` |
| Order item | `ORDER#<orderId>` | `ITEM#<productId>` | | |
| Order header copy | `ORDER#<orderId>` | `HEADER` | | |
| Email lookup | `EMAIL#<email>` | `EMAIL` | | |

| Pattern | Request |
|---|---|
| A1 | `GetItem PK=CUSTOMER#1, SK=PROFILE` |
| A2 | `Query PK=CUSTOMER#1 AND begins_with(SK, "ORDER#")`, descending |
| A3 | `Query PK=ORDER#6` (returns the header and every item) |
| A4 | `GetItem PK=EMAIL#asha@example.com, SK=EMAIL` |
| A5 | `Query GSI1 where GSI1PK=STATUS#pending`, ascending |

Dates in the sort key are ISO strings, so string order equals time order. The order id after the
date keeps keys unique when two orders share a timestamp.

### Step 3: try it in PostgreSQL

The layout is easy to simulate: one table with `pk`, `sk`, the GSI attributes and a `jsonb` bag
for the rest. A `PRIMARY KEY (pk, sk)` plays the role of the item collection index, and a second
index plays GSI1. This builds the single table from the shop data:

```sql
CREATE TABLE shop_items (
  pk     text NOT NULL,
  sk     text NOT NULL,
  gsi1pk text,
  gsi1sk text,
  data   jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY (pk, sk)
);
CREATE INDEX gsi1 ON shop_items (gsi1pk, gsi1sk) WHERE gsi1pk IS NOT NULL;  -- sparse

INSERT INTO shop_items (pk, sk, data)
SELECT 'CUSTOMER#' || id, 'PROFILE', jsonb_build_object('name', name, 'city', city)
FROM customers;

INSERT INTO shop_items (pk, sk, data)
SELECT 'EMAIL#' || email, 'EMAIL', jsonb_build_object('customerId', id) FROM customers;

INSERT INTO shop_items (pk, sk, gsi1pk, gsi1sk, data)
SELECT 'CUSTOMER#' || o.customer_id,
       'ORDER#' || to_char(o.ordered_at, 'YYYY-MM-DD') || '#' || o.id,
       'STATUS#' || o.status,
       to_char(o.ordered_at, 'YYYY-MM-DD') || '#' || o.id,
       jsonb_build_object('status', o.status,
                          'total', (SELECT sum(quantity * unit_price)
                                    FROM order_items WHERE order_id = o.id))
FROM orders o;

INSERT INTO shop_items (pk, sk, data)
SELECT 'ORDER#' || oi.order_id, 'ITEM#' || oi.product_id,
       jsonb_build_object('name', p.name, 'qty', oi.quantity, 'price', oi.unit_price)
FROM order_items oi JOIN products p ON p.id = oi.product_id;

-- A2: Query PK = CUSTOMER#1 AND begins_with(SK, 'ORDER#'), ScanIndexForward = false
SELECT pk, sk, data->>'status' AS status, data->'total' AS total
FROM shop_items
WHERE pk = 'CUSTOMER#1' AND starts_with(sk, 'ORDER#')
ORDER BY sk DESC;
```

```text
     pk     |         sk          |  status   |  total
------------+---------------------+-----------+---------
 CUSTOMER#1 | ORDER#2025-10-10#24 | paid      | 119.98
 CUSTOMER#1 | ORDER#2025-05-03#12 | shipped   | 249.00
 CUSTOMER#1 | ORDER#2025-02-02#4  | delivered | 37.98
 CUSTOMER#1 | ORDER#2025-01-05#1  | delivered | 1524.98
(4 rows)
```

Pattern A3, the order with all its items, is a query on one partition key:

```sql
CREATE TABLE shop_items (pk text, sk text, data jsonb, PRIMARY KEY (pk, sk));
INSERT INTO shop_items
SELECT 'ORDER#' || oi.order_id, 'ITEM#' || oi.product_id,
       jsonb_build_object('name', p.name, 'qty', oi.quantity, 'price', oi.unit_price)
FROM order_items oi JOIN products p ON p.id = oi.product_id;

-- A3: Query PK = ORDER#6
SELECT sk, data->>'name' AS name, data->'qty' AS qty, data->'price' AS price
FROM shop_items
WHERE pk = 'ORDER#6'
ORDER BY sk;
```

```text
   sk   |        name         | qty | price
--------+---------------------+-----+--------
 ITEM#2 | Laptop Air 13       | 1   | 999.00
 ITEM#6 | Wireless Mouse      | 1   | 24.50
 ITEM#7 | Mechanical Keyboard | 1   | 89.00
(3 rows)
```

And A5 uses the sparse "GSI": pending orders, oldest first, without touching any other item:

```sql
CREATE TABLE shop_items (pk text, sk text, gsi1pk text, gsi1sk text, data jsonb,
                         PRIMARY KEY (pk, sk));
CREATE INDEX gsi1 ON shop_items (gsi1pk, gsi1sk) WHERE gsi1pk IS NOT NULL;
INSERT INTO shop_items
SELECT 'CUSTOMER#' || customer_id,
       'ORDER#' || to_char(ordered_at, 'YYYY-MM-DD') || '#' || id,
       'STATUS#' || status, to_char(ordered_at, 'YYYY-MM-DD') || '#' || id,
       jsonb_build_object('status', status)
FROM orders;

-- A5: Query GSI1 WHERE GSI1PK = 'STATUS#pending', ascending
SELECT gsi1sk, pk FROM shop_items
WHERE gsi1pk = 'STATUS#pending'
ORDER BY gsi1sk;
```

```text
    gsi1sk     |     pk
---------------+-------------
 2025-10-22#25 | CUSTOMER#12
 2025-11-03#26 | CUSTOMER#4
 2025-11-28#28 | CUSTOMER#8
(3 rows)
```

:::concept Why single-table design works, and when not to use it
Putting a customer and their orders in one item collection lets one `Query` return both, the
"pre-joined" equivalent of a SQL join, at constant cost however large the table grows. You trade
flexibility for predictability: the design is tied to today's access patterns, new patterns may
need a new GSI or a backfill of new key attributes, and the table is hard to read for humans and
analytics tools. Many teams now use single-table design where it pays (entities fetched together
on hot paths) and separate tables for unrelated entities, which also simplifies permissions,
backups and streams. If your access patterns are still changing weekly, or you need ad-hoc
queries, a relational database is the better choice.
:::

:::tip Rules of thumb for DynamoDB keys
- Prefix every key value with its entity type (`CUSTOMER#`, `ORDER#`) so types never collide.
- Use sortable formats in sort keys: ISO dates, zero-padded numbers (`0000042`).
- Design sort keys for range queries you need: `ORDER#2025-06` finds June orders with
  `begins_with`.
- Store derived values you would otherwise compute with a join or aggregation (order totals,
  counts), and keep them updated with conditional writes or streams.
- Export to S3 (and query with Athena, or load into a warehouse) for analytics instead of scanning.
:::

## Cassandra and ScyllaDB

:::eli10 A ring of friends sharing a notebook
Imagine twelve friends standing in a circle. Each friend is responsible for some letters of the
alphabet, and also keeps a backup copy for the two friends next to them. When you want to save a
note about "Mia", you hand it to whoever owns "M" and their neighbours. Nobody is the boss; any
friend can take your note and pass it to the right people. If one friend goes home, the others
still have copies.
:::

**Apache Cassandra** is a distributed wide-column database with **no leader**: every node is
equal, any node can accept reads and writes, and data is replicated to several nodes. It is
built for very high write throughput, multi-datacenter replication and always-on availability.
**ScyllaDB** is a compatible reimplementation in C++ with a shard-per-core architecture for lower
latency on the same hardware. Google **Bigtable** and Apache **HBase** are related wide-column
systems with a leader-per-range design. Cassandra 5.0 (2024) added storage-attached indexes (SAI),
vector search and the unified compaction strategy.

### The data model: partitions and clustering columns

You define tables in **CQL** (Cassandra Query Language), which looks like SQL but behaves very
differently. The primary key has two parts:

- The **partition key** decides which nodes store the row (hashed onto the ring).
- **Clustering columns** decide the sort order of rows **inside** the partition.

```text
-- CQL: readings for each sensor, one partition per sensor per day, newest first
CREATE TABLE readings_by_sensor_day (
  sensor_id  text,
  day        date,
  ts         timestamp,
  temp       decimal,
  humidity   decimal,
  PRIMARY KEY ((sensor_id, day), ts)
) WITH CLUSTERING ORDER BY (ts DESC);

INSERT INTO readings_by_sensor_day (sensor_id, day, ts, temp, humidity)
VALUES ('s-42', '2025-06-01', '2025-06-01 10:15:00+0000', 21.4, 40.2);

-- Efficient: one partition, a slice of the clustering order
SELECT ts, temp FROM readings_by_sensor_day
WHERE sensor_id = 's-42' AND day = '2025-06-01'
  AND ts >= '2025-06-01 10:00:00+0000' AND ts < '2025-06-01 11:00:00+0000';
```

`PRIMARY KEY ((sensor_id, day), ts)` means: partition key is the pair `(sensor_id, day)`
(double parentheses), clustering column is `ts`. Adding `day` to the partition key is a
**bucketing** decision: it keeps each partition bounded (one day of one sensor) instead of
growing forever. A good partition stays under roughly 100 MB and 100,000 rows.

Rules that surprise SQL users:

- `WHERE` must specify the **whole partition key** with equality (or `IN`); clustering columns
  can then be filtered left to right, with a range only on the last one used.
- No joins, no subqueries, and `GROUP BY` only on primary key columns.
- A query that would scan many partitions is rejected unless you add `ALLOW FILTERING`, which is
  almost always a mistake in production.
- `INSERT` and `UPDATE` are both **upserts**: writing an existing key overwrites it silently.

### Query-first modeling: one table per query

Because a table can only be queried by its partition key, Cassandra modeling starts from the
queries and creates **one table per query**, duplicating data across them:

```text
-- Q1: a user's orders, newest first
CREATE TABLE orders_by_customer (
  customer_id int, ordered_at timestamp, order_id int, status text, total decimal,
  PRIMARY KEY ((customer_id), ordered_at, order_id)
) WITH CLUSTERING ORDER BY (ordered_at DESC, order_id ASC);

-- Q2: orders in a status, per day (bucketed so a status never becomes one giant partition)
CREATE TABLE orders_by_status_day (
  status text, day date, ordered_at timestamp, order_id int, customer_id int,
  PRIMARY KEY ((status, day), ordered_at, order_id)
);
```

The application writes each order to both tables (a logged `BATCH` keeps them eventually in sync
even if the coordinator crashes partway). This is the same idea as DynamoDB GSIs, done by hand.
You can practise the layout in PostgreSQL: the composite primary key plays the role of partition
key plus clustering columns, and every query must start with the partition key:

```sql
-- db: empty
CREATE TABLE readings_by_sensor_day (
  sensor_id text, day date, ts timestamptz, temp numeric(4,1),
  PRIMARY KEY (sensor_id, day, ts)
);
INSERT INTO readings_by_sensor_day
SELECT 's-' || s, date '2025-06-01' + (h / 24),
       timestamptz '2025-06-01 00:00+00' + make_interval(hours => h),
       round((18 + (s - 40) + (h % 24) / 4.0)::numeric, 1)
FROM generate_series(41, 43) AS s, generate_series(0, 47) AS h;

-- "One partition, a slice of the clustering order"
SELECT ts, temp FROM readings_by_sensor_day
WHERE sensor_id = 's-42' AND day = '2025-06-01'
  AND ts >= '2025-06-01 10:00+00' AND ts < '2025-06-01 13:00+00'
ORDER BY ts DESC;
```

```text
           ts           | temp
------------------------+------
 2025-06-01 12:00:00+00 | 23.0
 2025-06-01 11:00:00+00 | 22.8
 2025-06-01 10:00:00+00 | 22.5
(3 rows)
```

### Tunable consistency

Each piece of data is stored on **RF** (replication factor) nodes, commonly 3 per datacenter.
Every read and write chooses a **consistency level**: how many replicas must respond.

| Level | Replicas that must answer (RF = 3) | Use |
|---|---|---|
| `ONE` | 1 | Fastest; may read stale data |
| `QUORUM` | 2 (a majority across all datacenters) | Strong when used for both reads and writes |
| `LOCAL_QUORUM` | 2 in the local datacenter | The usual choice for multi-DC clusters |
| `ALL` | 3 | Fails if any replica is down |

The key rule: if **R + W > RF**, every read overlaps at least one replica that has the latest
write, so reads see the latest acknowledged write. `QUORUM` writes + `QUORUM` reads (2 + 2 > 3)
satisfy it; `ONE` + `ONE` (1 + 1 = 2) does not. Chapter 9 explains quorums and their edge cases in
depth.

```js
// Which (R, W) combinations guarantee overlap with RF = 3?
const RF = 3;
for (let W = 1; W <= RF; W++) {
  const row = [];
  for (let R = 1; R <= RF; R++) row.push(`R=${R}:${R + W > RF ? "fresh" : "maybe-stale"}`);
  console.log(`W=${W}  ${row.join("  ")}`);
}
```

```text
W=1  R=1:maybe-stale  R=2:maybe-stale  R=3:fresh
W=2  R=1:maybe-stale  R=2:fresh  R=3:fresh
W=3  R=1:fresh  R=2:fresh  R=3:fresh
```

Conflicts are resolved by **last write wins**: each value carries a timestamp, and the newest
timestamp wins when replicas disagree. Clock skew between clients can therefore make an "older"
write win. For compare-and-set operations, Cassandra offers **lightweight transactions**
(`INSERT … IF NOT EXISTS`, `UPDATE … IF col = x`), which use the Paxos consensus protocol and are
several times slower than normal writes.

Replicas are repaired by **read repair** (fixing stale replicas noticed during reads), **hinted
handoff** (a coordinator stores writes for a briefly-down node and replays them later) and
scheduled **anti-entropy repair** (`nodetool repair`), which operators must run regularly.

### Under the hood: LSM trees, compaction and tombstones

:::eli10 Sticky notes and tidying up
Writing in the middle of a printed book is slow. So you write every change on a sticky note and
add it to a pile. When the pile is big, you sort it and staple it into a small booklet. Every so
often, you merge several booklets into one and throw away crossed-out notes. Reading means checking
the newest notes first, then the booklets. That's an LSM tree.
:::

Cassandra (and ScyllaDB, RocksDB, HBase, and DynamoDB's storage in spirit) store data in a
**log-structured merge tree** (LSM tree):

1. A write is appended to a **commit log** on disk (for durability) and inserted into an in-memory
   sorted **memtable**. No disk seek, no read-before-write: this is why writes are so fast.
2. When the memtable is full, it is flushed to disk as an immutable, sorted **SSTable**.
3. A read checks the memtable and then the SSTables that may contain the key, using **Bloom
   filters** to skip files that certainly don't, and merges the versions (newest timestamp wins).
4. **Compaction** merges SSTables in the background, keeping the newest version of each cell and
   dropping deleted data. Strategies: size-tiered (write-heavy), leveled (read-heavy), time-window
   (time-series with TTL), and unified (Cassandra 5.0's adaptive default).

Compare this with PostgreSQL's B-tree and heap storage (Volume 3, Chapter 1), which update pages
in place: B-trees favour reads and in-place updates; LSM trees favour high write rates.

:::warning Tombstones
A delete in an LSM tree cannot erase data in immutable files, so it writes a **tombstone**: a marker
saying "this is deleted". Tombstones are kept for `gc_grace_seconds` (10 days by default) so that
a replica that was down learns about the delete during repair; only then can compaction drop them.
A table used as a queue (insert, read, delete, repeat) fills partitions with tombstones, and reads
that must skip thousands of them become slow or fail. Model queues and frequently-deleted data
differently (time-bucketed partitions dropped whole, or TTLs with time-window compaction), or use a
real queue.
:::

## Hot Partitions

:::eli10 Everyone at one checkout
A supermarket has twenty checkouts. If all the shoppers decide to queue at checkout 3, the shop
is as slow as one checkout, even though nineteen are free. A hot partition is everyone queuing at
the same checkout.
:::

Partitioned databases scale by spreading keys across partitions. A **hot partition** is one key (or
a few) receiving a large share of the traffic, so one partition hits its limits while the rest sit
idle. Typical causes:

- **Low-cardinality partition keys**: `status` (five values), `country`, `true/false`.
- **Time as the partition key**: `PK = 2025-06-01` puts all of today's writes in one partition.
- **Celebrities**: one user, product or tenant that is vastly more popular than the rest.
- **GSIs keyed by a popular value**: a GSI partition key of `STATUS#pending` during a sale.

The fixes:

1. **Choose a high-cardinality key** that matches the access pattern (`userId`, `orderId`,
   `deviceId`).
2. **Bucket by time**: `(sensorId, day)` instead of `sensorId` alone, or `STATUS#pending#2025-06-01`.
3. **Write sharding**: add a suffix to spread one logical key over N partition keys
   (`STATUS#pending#0` … `#9`), and read all N in parallel when querying. A **calculated** suffix
   (a hash of the order id) lets you find a specific item again; a random suffix spreads best but
   needs all shards read.
4. **Cache hot reads** (DAX for DynamoDB, Redis) so they never reach the partition.

This simulation sends 10,000 orders of a busy day to partitions, first keyed by status, then with a
calculated shard suffix:

```js
// Partition load: status as the key vs status + shard suffix.
function hash(str) {
  let h = 2166136261;
  for (const ch of str) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return h;
}
const PARTITIONS = 8;
const statuses = ["pending", "pending", "pending", "pending", "paid", "shipped"]; // skewed
function load(keyFor) {
  const counts = new Array(PARTITIONS).fill(0);
  for (let orderId = 1; orderId <= 10000; orderId++) {
    const status = statuses[orderId % statuses.length];
    counts[hash(keyFor(status, orderId)) % PARTITIONS]++;
  }
  return counts;
}
const plain = load((status) => `STATUS#${status}`);
const sharded = load((status, id) => `STATUS#${status}#${hash(String(id)) % 10}`);
const maxShare = (counts) => (Math.max(...counts) / 100) + "%";
console.log("plain:  ", plain.join(" "), " max share", maxShare(plain));
console.log("sharded:", sharded.join(" "), " max share", maxShare(sharded));
```

```text
plain:   0 0 1667 1666 0 0 0 6667  max share 66.67%
sharded: 1204 1157 969 1140 1644 1013 1183 1690  max share 16.9%
```

With status alone, every order goes to at most three partitions and one of them takes most of
the load. With ten shards per status, the work spreads across all eight partitions. The price:
"list pending orders" now means querying ten keys and merging the results.

## Practice

:::question Q1. What are the only two efficient ways to read from a DynamoDB table, and what is a Scan?
**Answer:** `GetItem` (one item by full primary key) and `Query` (items sharing one partition key,
optionally narrowed and ordered by a sort key condition), on the table or on an index. A `Scan`
reads every item in the table (or index), page by page, and charges for all of it. It is for
exports and rare maintenance jobs, not request paths.
:::

:::question Q2. Why does a FilterExpression not reduce the cost of a Query?
**Answer:** The filter is applied after items are read from the partition. You pay read capacity
for every item the key condition selected, even if the filter discards them, and the 1 MB page
limit is also measured before filtering. If a filter discards most items, the key design is wrong:
add a better sort key or an index.
:::

:::question Q3. GSI or LSI: you need to query orders by status across all customers, and the table already exists. Which do you use and why?
**Answer:** A GSI. The query needs a different partition key (`status`, or better a bucketed or
sharded status key), which only a GSI allows, and LSIs can only be created with the table. Remember
GSI reads are eventually consistent and a raw `status` key would create hot partitions.
:::

:::question Q4. How do you enforce a unique email address in DynamoDB?
**Answer:** Write a separate item whose primary key is the email (`PK = EMAIL#asha@example.com`)
with `ConditionExpression: attribute_not_exists(PK)`, in the same `TransactWriteItems` as the user
item. If the email item already exists, the condition fails and the whole transaction is cancelled.
Changing an email means deleting the old email item and creating the new one in one transaction.
:::

:::question Q5. In CQL, what do `PRIMARY KEY ((a, b), c, d)` and `WITH CLUSTERING ORDER BY (c DESC)` mean?
**Answer:** `(a, b)` is the composite partition key: rows with the same `a` and `b` live in one
partition on the same replicas. `c` and `d` are clustering columns: rows inside the partition are
sorted by `c` (descending, from the clustering order clause) then `d`. Queries must give `a` and `b`
with equality, then can filter `c` (and then `d`) in order.
:::

:::question Q6. With RF = 3, a team writes at `ONE` and reads at `QUORUM`. Are reads guaranteed to see the latest write? What about `QUORUM` writes and `QUORUM` reads?
**Answer:** `ONE` + `QUORUM` gives W + R = 1 + 2 = 3, which is not greater than 3, so a read can
hit two replicas that both missed the write: no guarantee. `QUORUM` + `QUORUM` gives 2 + 2 = 4 > 3,
so every read set overlaps every write set in at least one replica that has the latest write.
:::

:::question Q7. Why are writes in an LSM-tree database fast, and what is the cost on the read side?
**Answer:** A write only appends to the commit log and inserts into the in-memory memtable: no
random disk I/O and no read-before-write. The cost is that a read may need to check the memtable and
several SSTables and merge versions; Bloom filters and compaction keep this manageable, and
compaction uses background I/O.
:::

:::question Q8. What is a tombstone and why does using Cassandra as a queue cause trouble?
**Answer:** A tombstone is a marker written by a delete, because immutable SSTables can't be edited.
Tombstones are kept for `gc_grace_seconds` (10 days by default) so repairs propagate deletes. A queue
table inserts and deletes constantly, so reads of a partition must skip huge numbers of tombstones,
becoming slow or hitting tombstone failure thresholds.
:::

:::exercise Single-table design for a multi-tenant task app
A project-management SaaS has tenants (companies), projects and tasks. Access patterns: (P1) get a
project; (P2) list a project's tasks ordered by due date; (P3) list a user's open tasks across
projects, by due date; (P4) list a tenant's projects. Design PK/SK values for each item type and a
GSI, then simulate P2 and P3 in PostgreSQL with a few rows.

**Solution**

| Item | PK | SK | GSI1PK | GSI1SK |
|---|---|---|---|---|
| Project | `TENANT#<t>` | `PROJECT#<p>` | | |
| Task | `PROJECT#<p>` | `TASK#<due>#<taskId>` | `USER#<assignee>#OPEN` (only while open) | `<due>#<taskId>` |

P1 is `GetItem PK=TENANT#t, SK=PROJECT#p`; P4 is `Query PK=TENANT#t, begins_with(SK, "PROJECT#")`;
P2 is `Query PK=PROJECT#p, begins_with(SK, "TASK#")`; P3 is a query on the sparse GSI1 (closed tasks
drop out when the attribute is removed).

```sql
-- db: empty
CREATE TABLE app_items (pk text, sk text, gsi1pk text, gsi1sk text, data jsonb,
                        PRIMARY KEY (pk, sk));
CREATE INDEX gsi1 ON app_items (gsi1pk, gsi1sk) WHERE gsi1pk IS NOT NULL;

INSERT INTO app_items VALUES
  ('TENANT#acme', 'PROJECT#web', NULL, NULL, '{"name": "Website"}'),
  ('PROJECT#web', 'TASK#2025-06-03#t1', 'USER#maya#OPEN', '2025-06-03#t1',
   '{"title": "Hero"}'),
  ('PROJECT#web', 'TASK#2025-06-01#t2', NULL, NULL, '{"title": "Logo", "done": true}'),
  ('PROJECT#app', 'TASK#2025-06-02#t3', 'USER#maya#OPEN', '2025-06-02#t3',
   '{"title": "Login"}'),
  ('PROJECT#web', 'TASK#2025-06-05#t4', 'USER#tom#OPEN', '2025-06-05#t4',
   '{"title": "Footer"}');

-- P2: tasks of project "web" by due date
SELECT sk, data->>'title' AS title FROM app_items
WHERE pk = 'PROJECT#web' AND starts_with(sk, 'TASK#') ORDER BY sk;

-- P3: Maya's open tasks across projects by due date (sparse GSI)
SELECT gsi1sk, pk, data->>'title' AS title FROM app_items
WHERE gsi1pk = 'USER#maya#OPEN' ORDER BY gsi1sk;
```

```text
         sk         | title
--------------------+--------
 TASK#2025-06-01#t2 | Logo
 TASK#2025-06-03#t1 | Hero
 TASK#2025-06-05#t4 | Footer
(3 rows)

    gsi1sk     |     pk      | title
---------------+-------------+-------
 2025-06-02#t3 | PROJECT#app | Login
 2025-06-03#t1 | PROJECT#web | Hero
(2 rows)
```

The closed task t2 has no GSI attributes, so it never appears in P3, and the GSI holds only open
tasks.
:::

:::exercise Fix a hot partition
A ticketing site stores every purchase in DynamoDB with `PK = EVENT#<eventId>` and
`SK = PURCHASE#<timestamp>#<id>`. When a big concert goes on sale, purchases for that one event
are throttled while the table's total capacity is mostly unused. Explain why, propose a fix, and
show how to read "all purchases for event 77" after the fix.

**Solution**

All purchases for one event share one partition key, so they land in one partition, which can take
only about 1,000 write units per second. The table's total capacity doesn't help because it is spread
across partitions the hot key can't use.

Fix with **write sharding**: `PK = EVENT#77#<n>` where `n = hash(purchaseId) % 20`. Writes now spread
over 20 partition keys (about 20,000 WCU of headroom). To read all purchases, run 20 `Query` calls in
parallel (one per shard) and merge by sort key:

```ts
import { QueryCommand } from "@aws-sdk/lib-dynamodb";

const SHARDS = 20;
const pages = await Promise.all(
  Array.from({ length: SHARDS }, (_, n) =>
    doc.send(new QueryCommand({
      TableName: "tickets",
      KeyConditionExpression: "PK = :pk AND begins_with(SK, :p)",
      ExpressionAttributeValues: { ":pk": `EVENT#77#${n}`, ":p": "PURCHASE#" },
    })),
  ),
);
const purchases = pages
  .flatMap((p) => p.Items ?? [])
  .sort((a, b) => a.SK.localeCompare(b.SK));
```

(Production code must also follow `LastEvaluatedKey` for each shard.) Choose the shard count from
the peak write rate; for per-event counts, keep a counter item updated through DynamoDB Streams
rather than counting across shards on every request.
:::

:::exercise Model sensor data for Cassandra
A smart-building company has 50,000 sensors, each sending a reading every 10 seconds. The app shows
(Q1) a sensor's readings for a time range within a day, newest first, and (Q2) the latest reading for
each sensor in a building. Design the CQL tables, justify the partition keys (estimate partition
size), and pick a compaction strategy and TTL if raw readings are kept for 30 days.

**Solution**

```text
CREATE TABLE readings_by_sensor_day (
  sensor_id text, day date, ts timestamp, temp decimal, co2 int,
  PRIMARY KEY ((sensor_id, day), ts)
) WITH CLUSTERING ORDER BY (ts DESC)
  AND default_time_to_live = 2592000                -- 30 days
  AND compaction = {'class': 'TimeWindowCompactionStrategy',
                    'compaction_window_unit': 'DAYS', 'compaction_window_size': 1};

CREATE TABLE latest_by_building (
  building_id text, sensor_id text, ts timestamp, temp decimal, co2 int,
  PRIMARY KEY ((building_id), sensor_id)
);
```

Q1 reads one `(sensor_id, day)` partition with a range on `ts`. Partition size: 6 readings per minute
× 1,440 minutes = 8,640 rows per sensor per day, small and bounded. Without `day` in the key, one
partition would grow by 3 million rows a year. Q2: `latest_by_building` is overwritten on every
reading (an upsert per sensor), so each building partition has one row per sensor. Time-window
compaction groups each day's data into its own SSTables, so expired days are dropped as whole files
instead of producing tombstones scattered across old data.
:::

:::remember
- DynamoDB items are found by partition key (which partition) and sort key (order within the item
  collection). GetItem and Query are cheap; Scan is for exports.
- Filters run after reads and don't save capacity; always follow `LastEvaluatedKey` pages.
- Reads are eventually consistent unless `ConsistentRead` is set; GSIs are always eventual.
- Conditional writes give uniqueness and optimistic locking; transactions group up to 100 actions.
- Single-table design pre-joins data into item collections for known access patterns; it trades
  flexibility for constant-time reads.
- Cassandra models one table per query: partition key for distribution, clustering columns for
  order, bucketing to keep partitions bounded.
- R + W > RF gives reads that see the latest acknowledged write; `LOCAL_QUORUM` is the usual
  choice. Conflicts resolve by last write wins.
- LSM trees make writes cheap and need compaction; deletes create tombstones.
- Hot partitions come from low-cardinality or time-based keys and celebrities; fix with better
  keys, time buckets, write sharding and caching.
:::
