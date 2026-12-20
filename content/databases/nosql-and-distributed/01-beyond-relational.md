# Beyond Relational: Why NoSQL Exists

:::goals
- Explain the real problems that pushed companies beyond a single relational database
- Compare vertical and horizontal scaling and say why joins and transactions get hard across machines
- Contrast schema-on-write with schema-on-read using runnable PostgreSQL examples
- Design from access patterns first and build a "document-shaped" read from relational rows
- Compare ACID and BASE, and describe eventual consistency with a small simulation
- Name the NoSQL families, what each is for, and bust the common myths about them
- Decide when polyglot persistence is worth its cost, and when PostgreSQL alone is enough
:::

## Where This Volume Starts

You now know relational databases deeply. You can model a schema, write window functions, read
an `EXPLAIN` plan, tune PostgreSQL and ship migrations without downtime. So why learn anything
else?

Because at some point you will meet a system that is not one PostgreSQL server. A product page
cached in Redis. A shopping cart in DynamoDB. A search box backed by Elasticsearch. A
recommendation feature on a graph. An AI chat feature that stores embeddings in a vector index.
Each of these exists because a team hit a real limit, or had a real shape of data, that a single
relational database handled badly or expensively.

This chapter is the map for the rest of the volume. It answers three questions:

1. What problems made people build non-relational ("NoSQL") databases?
2. What do you give up, and what do you get, when you leave the relational model?
3. When should you use more than one database on purpose?

:::eli10 One big filing cabinet vs many special boxes
Imagine your school keeps everything in one huge, perfectly organised filing cabinet. Every paper
has a labelled folder, and the librarian checks every paper before it goes in. That cabinet is a
relational database: tidy, strict and trustworthy. Now the school grows to 100,000 students. One
librarian can't keep up, the cabinet is full, and some things (like the lost-and-found box or the
lunch queue) don't fit neatly into folders at all. So the school adds special boxes: a fast "grab
it by name" shelf, a flexible bin where each item can look different, a big map of who is friends
with whom. Each box is great at one job. NoSQL databases are those special boxes.
:::

## The Problems That Started It

"NoSQL" became a popular word around 2009, but the ideas are older. A few large web companies
published papers about systems they had built because their relational setups were not coping:
Google's Bigtable (2006) and Amazon's Dynamo (2007) are the famous two. Open-source projects
followed: Cassandra, MongoDB, Redis, HBase, CouchDB, Riak. The pressures behind them were:

| Pressure | What it looked like | What NoSQL offered |
|---|---|---|
| Write volume | Millions of writes per second from users, sensors, logs | Spread writes over many machines |
| Data size | More data than one server's disk or memory | Split data across nodes automatically |
| Availability | Must keep working when a data centre fails | Replicas in many places, no single leader |
| Changing shapes | Every product team adds fields every week | Store documents with any fields |
| Latency | Sub-millisecond reads for hot data | Keep data in memory, simple lookups |
| Special queries | Friends-of-friends, full-text, similarity | Data structures built for that query |

Notice what is missing from that table: "SQL is slow" or "relational is old". The relational
model is still the best general-purpose way to store business data. NoSQL systems were built
for **specific** workloads, and most of them made deliberate trade-offs to get there.

:::note The name is misleading
"NoSQL" started as a Twitter hashtag for a 2009 meetup. People later reinterpreted it as "Not
Only SQL". Today many NoSQL systems have SQL-like languages (Cassandra's CQL, DynamoDB's PartiQL,
Couchbase's SQL++), and PostgreSQL stores JSON documents. Treat "NoSQL" as "non-relational data
model", not as "no SQL language".
:::

## The Scaling Wall

:::eli10 A bigger truck or more trucks
You run a delivery business with one truck. Business doubles. You can buy a bigger truck
(vertical scaling) or buy a second truck (horizontal scaling). A bigger truck is simple: one
driver, one route. But there is a biggest truck you can buy. More trucks have no limit, but now
the trucks must coordinate: who carries which parcel, and what if two trucks both think they
delivered the same one?
:::

**Vertical scaling** (scale up) means a bigger machine: more CPU cores, more RAM, faster disks.
**Horizontal scaling** (scale out) means more machines sharing the work.

Vertical scaling goes much further than most people think. A single modern server can have
hundreds of cores, terabytes of RAM and fast NVMe disks, and a well-tuned PostgreSQL on it
handles tens of thousands of transactions per second. Read replicas (Volume 3, Chapter 14) add
more read capacity. Most products never outgrow this.

But at some point you meet one of these walls:

- **Write throughput**: one leader handles every write. Replicas help reads, not writes.
- **Storage**: the dataset is bigger than one machine can hold or back up in time.
- **Geography**: users on three continents want low latency, and the speed of light is fixed.
- **Blast radius**: one machine failing should not take down every customer.

Then you split the data across machines. That is called **sharding** or **partitioning** (full
detail in Chapter 11). And as soon as data lives on several machines, two relational
superpowers become expensive:

1. **Joins across machines.** If `orders` lives on server A and `customers` on server B, a join
   must ship rows over the network. With 50 servers, a join may need to talk to all 50.
2. **Transactions across machines.** An ACID transaction touching two servers needs a
   coordination protocol (two-phase commit, Chapter 10). It is slower and it can block when a
   machine or the network fails.

Many NoSQL databases simply refuse to do those two things, or do them only in limited ways.
In return, every operation touches one machine, so the system can grow by adding machines
almost without limit. This is the core trade: **give up cross-partition joins and transactions,
get near-linear horizontal scale.**

```mermaid
flowchart LR
  C["App servers"] -->|"key = user 17"| R["Router"]
  R -->|"hash of key"| S1["Node 1: keys A to F"]
  R -->|"hash of key"| S2["Node 2: keys G to M"]
  R -->|"hash of key"| S3["Node 3: keys N to Z"]
```

The router (or a smart client) looks at the key, picks the node that owns it, and sends the
request there. A request that has the key goes to one node and is fast. A request without the
key ("find all users in Berlin") must ask every node: this is called a **scatter-gather**
query, and it is what NoSQL data modeling tries hard to avoid.

You can see the "route by key" idea in a few lines of JavaScript. This runs on its own:

```js
// Route each key to one of N nodes with a simple string hash.
function hash(str) {
  let h = 0;
  for (const ch of str) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}
const nodes = ["node-1", "node-2", "node-3"];
const nodeFor = (key) => nodes[hash(key) % nodes.length];

for (const key of ["user:17", "user:18", "user:19", "cart:17", "order:9001"]) {
  console.log(key.padEnd(11), "->", nodeFor(key));
}
// A query by city has no key, so it must visit every node:
console.log("users in Berlin -> ask", nodes.join(", "));
```

```text
user:17     -> node-1
user:18     -> node-2
user:19     -> node-3
cart:17     -> node-1
order:9001  -> node-3
users in Berlin -> ask node-1, node-2, node-3
```

:::warning Modulo hashing breaks when you add a node
`hash % 3` sends almost every key somewhere new when you change to `hash % 4`. Real systems use
**consistent hashing** or fixed hash slots so that adding a node moves only a small share of the
keys. Chapter 11 builds consistent hashing step by step.
:::

## Flexible Schemas: Schema-on-Write vs Schema-on-Read

:::eli10 A form vs a shoebox
A school registration form has fixed boxes: name, date of birth, class. If you leave a box empty
or write letters in the "age" box, the office hands it back. That is **schema-on-write**: the
rules are checked when you hand the paper in. A shoebox of notes from parents is different: each
note says whatever the parent wrote. You only find out what is inside when you read it. That is
**schema-on-read**.
:::

A relational database is **schema-on-write**. The table definition says which columns exist,
their types and their constraints. Bad data is rejected at insert time. Every reader can trust
the shape.

A document database such as MongoDB is (by default) **schema-on-read**. Each document can have
different fields. The database stores whatever you give it. The shape is decided by the code
that reads it.

"Schemaless" is a myth. There is always a schema. The only question is **where** it lives: in
the database (enforced once, for everyone), or spread across every piece of code that reads the
data (enforced many times, slightly differently, by different people).

You can try both styles in PostgreSQL. First, schema-on-read: a `jsonb` column accepts any
shape.

```sql
-- db: empty
-- Schema-on-read: one jsonb column, every row can look different.
CREATE TABLE signups (id int PRIMARY KEY, doc jsonb NOT NULL);

INSERT INTO signups VALUES
  (1, '{"email": "a@example.com", "plan": "pro", "seats": 5}'),
  (2, '{"email": "b@example.com", "plan": "free"}'),
  (3, '{"mail": "c@example.com", "plan": "PRO", "seats": "3"}'),
  (4, '{"email": "d@example.com", "plan": "pro", "seats": 2, "referrer": "ads"}');

SELECT id,
       doc->>'email'                 AS email,
       doc->>'plan'                  AS plan,
       coalesce(doc->>'seats', '1')  AS seats
FROM signups
ORDER BY id;
```

```text
 id |     email     | plan | seats
----+---------------+------+-------
  1 | a@example.com | pro  | 5
  2 | b@example.com | free | 1
  3 |               | PRO  | 3
  4 | d@example.com | pro  | 2
(4 rows)
```

Look at row 3. Someone's code wrote `mail` instead of `email`, `PRO` in capitals and `seats` as
a string. The database accepted all of it. Now every reader must handle these cases, forever.
Try to add up the seats and the problem gets louder:

```sql
-- db: empty
-- expect: error
CREATE TABLE signups (id int PRIMARY KEY, doc jsonb NOT NULL);
INSERT INTO signups VALUES
  (1, '{"email": "a@example.com", "plan": "pro", "seats": 5}'),
  (3, '{"mail": "c@example.com", "plan": "PRO", "seats": "3 seats"}');

-- Works only while every "seats" value happens to be a number:
SELECT sum((doc->>'seats')::int) AS total_seats FROM signups;
```

```text
ERROR:  invalid input syntax for type integer: "3 seats"
```

Now the same data with schema-on-write. Columns, types and a `CHECK` constraint reject the bad
row at the door:

```sql
-- db: empty
-- expect: error
CREATE TABLE signups (
  id    int  PRIMARY KEY,
  email text NOT NULL,
  plan  text NOT NULL CHECK (plan IN ('free', 'pro')),
  seats int  NOT NULL DEFAULT 1 CHECK (seats > 0)
);

INSERT INTO signups VALUES (1, 'a@example.com', 'pro', 5);
INSERT INTO signups VALUES (3, 'c@example.com', 'PRO', 3);   -- rejected
SELECT id, email, plan, seats FROM signups;
```

```text
ERROR:  new row for relation "signups" violates check constraint "signups_plan_check"
DETAIL:  Failing row contains (3, c@example.com, PRO, 3).

 id |     email     | plan | seats
----+---------------+------+-------
  1 | a@example.com | pro  |     5
(1 row)
```

The rejected insert is annoying at write time, and that is the point: the bug is found by the
developer who wrote it, not by an analyst six months later.

:::concept Schema flexibility is about migrations, not about having no rules
The real benefit of schema-on-read is that you can **deploy new fields without a migration**.
Old documents keep the old shape, new documents get the new shape, and the code handles both.
This is the same "expand and contract" idea from Volume 4, Chapter 5, done lazily inside the
application instead of in the database. It is useful when shapes change very often or truly vary
(product attributes, event payloads, form builders). It is harmful when the data is core
business data that many teams read, because every reader must re-implement the rules.

Modern document databases let you add rules back: MongoDB has `$jsonSchema` validation
(Chapter 2), and PostgreSQL lets you put `CHECK` constraints on `jsonb` columns. The industry
has moved toward "flexible, but validated".
:::

You can mix both in PostgreSQL: strict columns for the fields everyone relies on, plus a `jsonb`
column for the long tail, with a check on the parts you care about.

```sql
-- db: empty
-- expect: error
CREATE TABLE signups (
  id      int  PRIMARY KEY,
  email   text NOT NULL,
  plan    text NOT NULL CHECK (plan IN ('free', 'pro')),
  extras  jsonb NOT NULL DEFAULT '{}'
          CHECK (jsonb_typeof(extras) = 'object')
          CHECK (NOT extras ? 'seats' OR jsonb_typeof(extras->'seats') = 'number')
);

INSERT INTO signups VALUES (1, 'a@example.com', 'pro', '{"seats": 5, "referrer": "ads"}');
INSERT INTO signups VALUES (2, 'b@example.com', 'free', '{"theme": "dark"}');
INSERT INTO signups VALUES (3, 'c@example.com', 'pro', '{"seats": "3"}');   -- rejected
SELECT id, plan, extras FROM signups ORDER BY id;
```

```text
ERROR:  new row for relation "signups" violates check constraint "signups_extras_check1"
DETAIL:  Failing row contains (3, c@example.com, pro, {"seats": "3"}).

 id | plan |             extras
----+------+---------------------------------
  1 | pro  | {"seats": 5, "referrer": "ads"}
  2 | free | {"theme": "dark"}
(2 rows)
```

:::tip The hybrid pattern
"Typed columns for what you filter, join and constrain on; `jsonb` for the rest" is one of the
most useful patterns in modern PostgreSQL. It gives you most of the flexibility people want
from a document store without giving up constraints and joins. Volume 2, Chapter 9 covers the
JSON operators.
:::

## Access-Pattern-First Design

:::eli10 Packing a lunchbox the night before
If you know you will eat a sandwich, an apple and juice at 12 o'clock, you pack them together in
one lunchbox. At lunchtime you open one box and you are done. You don't keep the bread in the
kitchen, the apple in the garden and the juice at a shop and fetch each one when hungry. NoSQL
design is packing the lunchbox: you know what you will ask for, so you store it together.
:::

Relational design is **data-first**. You model the entities and their relationships, normalize
(Volume 2, Chapter 6), and then write any query you like later. The database's job is to answer
questions nobody planned for, using joins.

Most NoSQL design is **query-first** (access-pattern-first). You list the questions the app
will ask, with their frequency and latency targets, then shape the data so each question is one
cheap lookup, usually by key. Data that is read together is stored together, even if that means
copying it.

| | Relational (data-first) | NoSQL (query-first) |
|---|---|---|
| Start with | Entities and relationships | A list of access patterns |
| Duplication | Avoid it (normalize) | Accept it (denormalize) |
| New question later | Write a new query | Often needs a new copy or index of the data |
| Joins | At read time, by the database | At write time, by your code (store it joined) |
| Strength | Flexibility of questions | Predictable speed at any scale |

Here is the difference with the sample shop database. The "order page" needs the order, the
customer's name and the items with product names. Relationally, that is a join across four
tables at read time:

```sql
SELECT o.id, o.status, c.name AS customer, p.name AS product, oi.quantity, oi.unit_price
FROM orders o
JOIN customers c   ON c.id = o.customer_id
JOIN order_items oi ON oi.order_id = o.id
JOIN products p    ON p.id = oi.product_id
WHERE o.id = 6
ORDER BY p.name;
```

```text
 id |  status   |  customer   |       product       | quantity | unit_price
----+-----------+-------------+---------------------+----------+------------
  6 | delivered | Ethan Brown | Laptop Air 13       |        1 |     999.00
  6 | delivered | Ethan Brown | Mechanical Keyboard |        1 |      89.00
  6 | delivered | Ethan Brown | Wireless Mouse      |        1 |      24.50
(3 rows)
```

A document database would store that page as **one document**, already joined. You can build
the exact document PostgreSQL would hand to an API, which is also what you would insert into
MongoDB:

```sql
SELECT jsonb_pretty(jsonb_build_object(
  '_id', o.id,
  'status', o.status,
  'customer', jsonb_build_object('id', c.id, 'name', c.name),
  'items', (SELECT jsonb_agg(jsonb_build_object(
                     'productId', p.id, 'name', p.name,
                     'qty', oi.quantity, 'price', oi.unit_price) ORDER BY p.id)
            FROM order_items oi JOIN products p ON p.id = oi.product_id
            WHERE oi.order_id = o.id)
)) AS order_doc
FROM orders o JOIN customers c ON c.id = o.customer_id
WHERE o.id = 6;
```

```text
                 order_doc
--------------------------------------------
 {
     "_id": 6,
     "items": [
         {
             "qty": 1,
             "name": "Laptop Air 13",
             "price": 999.00,
             "productId": 2
         },
         {
             "qty": 1,
             "name": "Wireless Mouse",
             "price": 24.50,
             "productId": 6
         },
         {
             "qty": 1,
             "name": "Mechanical Keyboard",
             "price": 89.00,
             "productId": 7
         }
     ],
     "status": "delivered",
     "customer": {
         "id": 5,
         "name": "Ethan Brown"
     }
 }
(1 row)
```

Two things to notice:

- The customer's **name** is copied into the order. If Ethan changes his name, old orders keep
  the old one. For an order that is actually correct (it is what the receipt said). For other
  data, copies must be updated, and that is now your code's job.
- The product name and price are copied too. This is the **extended reference** pattern
  (Chapter 2): copy the few fields you display, keep the id to fetch the rest.

:::warning Query-first design punishes unplanned questions
If the business later asks "how many Wireless Mice did we sell in Spain last quarter?", a
relational database answers with one query. A key-value or wide-column design built only for
"get order by id" may need a full scan, a new index, or a data pipeline into an analytics store
(Chapter 8). Before choosing a query-first database, ask: how well do we really know our access
patterns, and how often will they change?
:::

## ACID vs BASE

:::eli10 The bank and the noticeboard
When you move money at a bank, it is all-or-nothing and instant: the money leaves one account
and arrives in the other, and everyone sees the same balance. That is ACID. Now think of a school
noticeboard in every building. When the head teacher changes the lunch time, a helper walks
around updating each board. For a few minutes, building A says 12:00 and building B still says
12:30. Eventually all boards agree. That is BASE.
:::

You met **ACID** in Volume 2, Chapter 12: Atomicity, Consistency, Isolation, Durability. The
NoSQL movement popularised a contrasting acronym, **BASE**:

- **Basically Available**: the system answers requests even when some nodes fail, possibly with
  stale data.
- **Soft state**: the data on a replica may change without new writes, as updates from other
  replicas arrive.
- **Eventually consistent**: if writes stop, all replicas converge to the same value after some
  time.

| | ACID | BASE |
|---|---|---|
| Priority | Correctness first | Availability and scale first |
| After a write | Every reader sees it (with the right isolation) | Some readers may see old data for a while |
| During a network split | May refuse requests to stay correct | Keeps answering, fixes conflicts later |
| Typical home | PostgreSQL, MySQL, distributed SQL | Dynamo-style stores, Cassandra, DNS, caches |
| App complexity | Lower: the database protects you | Higher: the app handles stale reads and conflicts |

Eventual consistency comes from **asynchronous replication**: the leader confirms your write,
then copies it to replicas in the background. A read sent to a replica before the copy arrives
returns the old value. This simulation shows it, step by step:

```js
// Eventual consistency: a leader and two replicas with replication delay.
const leader = { name: "leader", data: { lunch: "12:30" } };
const replicas = [
  { name: "replica-A", data: { lunch: "12:30" }, delay: 2 },
  { name: "replica-B", data: { lunch: "12:30" }, delay: 4 },
];
const inbox = []; // pending replication messages: { replica, key, value, arrivesAt }

function write(t, key, value) {
  leader.data[key] = value;
  for (const r of replicas) inbox.push({ r, key, value, arrivesAt: t + r.delay });
  console.log(`t=${t} write ${key}=${value} on leader (acknowledged now)`);
}
function tick(t) {
  for (const m of inbox.filter((m) => m.arrivesAt === t)) m.r.data[m.key] = m.value;
  const view = [leader, ...replicas].map((n) => `${n.name}:${n.data.lunch}`).join("  ");
  console.log(`t=${t} ${view}`);
}

write(0, "lunch", "12:00");
for (let t = 1; t <= 5; t++) tick(t);
```

```text
t=0 write lunch=12:00 on leader (acknowledged now)
t=1 leader:12:00  replica-A:12:30  replica-B:12:30
t=2 leader:12:00  replica-A:12:00  replica-B:12:30
t=3 leader:12:00  replica-A:12:00  replica-B:12:30
t=4 leader:12:00  replica-A:12:00  replica-B:12:00
t=5 leader:12:00  replica-A:12:00  replica-B:12:00
```

Between t=1 and t=3, the answer depends on which node you ask. If a user saves their profile and
the next page reads from replica B, they see their old profile and think the save failed. That
specific problem is called a **read-your-writes** violation; Chapter 9 covers it and the fixes.

:::concept ACID and BASE are ends of a dial, not two teams
Real systems mix both. PostgreSQL with async read replicas is ACID on the leader and eventually
consistent on the replicas. MongoDB (since 4.0) has multi-document ACID transactions and lets
you choose read and write concerns per operation. DynamoDB offers eventually consistent reads by
default and strongly consistent reads for twice the cost, plus transactions. Cassandra lets you
choose a consistency level per query (`ONE`, `QUORUM`, `ALL`). The expert question is never
"ACID or BASE?" but "**which operations need which guarantee, and what does each cost?**"
:::

:::warning The "C" in ACID is not the "C" in CAP
ACID's Consistency means "transactions keep the data valid according to your rules" (constraints,
invariants). The C in the CAP theorem (Chapter 10) means "every read sees the latest write"
(linearizability). Same letter, different idea. Keep them apart, or every distributed-systems
discussion gets confusing.
:::

## The NoSQL Families

Volume 1, Chapter 2 gave you the landscape. Here is the recap with the one question each family
answers best, and the chapter in this volume that goes deep.

| Family | Data looks like | Best at | Examples | Chapter |
|---|---|---|---|---|
| Key-value | `key → value` | Get/put by key, very fast | Redis, Valkey, DynamoDB, Memcached | 4, 5 |
| Document | JSON-like documents in collections | Aggregates read and written together | MongoDB, Firestore, Couchbase | 2, 3 |
| Wide-column | Partitions of sorted rows | Huge write volume, known queries | Cassandra, ScyllaDB, Bigtable, HBase | 5 |
| Graph | Nodes and relationships | Many-hop relationship queries | Neo4j, Amazon Neptune, Memgraph | 6 |
| Search | Inverted index over text | Relevance-ranked text search | Elasticsearch, OpenSearch, Meilisearch | 7 |
| Time-series | Timestamped measurements | Append-heavy metrics, rollups | TimescaleDB, InfluxDB, Prometheus | 7 |
| Vector | Arrays of floats (embeddings) | "Find similar" for AI features | pgvector, Qdrant, Pinecone, Milvus | 7 |
| Columnar analytics | Columns stored separately | Scanning and aggregating billions of rows | ClickHouse, BigQuery, DuckDB | 8 |

Here is a taste of each data model, all storing "user 17, named Asha, who follows user 42":

```redis
127.0.0.1:6379> HSET user:17 name "Asha" city "Mumbai"
(integer) 2
127.0.0.1:6379> SADD following:17 42
(integer) 1
```

```mongosh
db.users.insertOne({ _id: 17, name: "Asha", city: "Mumbai", following: [42] })
```

```text
-- Cassandra (CQL): a partition per user, rows sorted by who they follow
CREATE TABLE following (user_id int, follows_id int, followed_at timestamp,
                        PRIMARY KEY ((user_id), follows_id));
INSERT INTO following (user_id, follows_id, followed_at)
VALUES (17, 42, toTimestamp(now()));
```

```cypher
MERGE (a:User {id: 17}) SET a.name = "Asha", a.city = "Mumbai"
MERGE (b:User {id: 42})
MERGE (a)-[:FOLLOWS]->(b)
```

The same fact, four shapes. Each shape makes a different question cheap: Redis answers "is 17
following 42?" in microseconds, MongoDB returns the whole profile in one read, Cassandra lists
everyone 17 follows from one partition, and Neo4j answers "who do my follows follow?" by walking
pointers.

## Myths That Cost Teams Money

:::eli10 Playground rumours
"The new slide is the fastest in the world!" Maybe. But only if you go down it alone, on a dry
day, sitting the right way. Database rumours are like that: each one is true in some situation
and false in most others.
:::

**Myth 1: "NoSQL is faster than SQL."** A key lookup in Redis is faster than a PostgreSQL query
over the network, mostly because Redis keeps everything in memory and does less work. But a
primary-key lookup in PostgreSQL is also just an index lookup that touches a few pages:

```sql
EXPLAIN (COSTS OFF) SELECT name, price FROM products WHERE id = 7;
```

```text
      QUERY PLAN
----------------------
 Seq Scan on products
   Filter: (id = 7)
(2 rows)
```

On tiny tables the planner may choose a sequential scan, as it did here: reading one page is
cheaper than an index lookup. On a large table the same query becomes an `Index Scan using
products_pkey`, which is also a key-value lookup. The speed of NoSQL systems comes from **what
they don't do**: no joins, fewer guarantees, data pre-shaped for the query. If you shape your
relational data the same way, it is fast too. If you use a document database for a heavily
relational workload, it gets slow, because your code now does the joins over the network.

**Myth 2: "SQL databases can't scale."** Single PostgreSQL and MySQL servers run very large
products. Sharding middleware (Citus, Vitess) scales them out; distributed SQL databases
(CockroachDB, Spanner, YugabyteDB) give SQL and ACID across many nodes (Chapters 10 and 11).
The honest version: scaling relational writes **past one machine** needs more engineering, and
NoSQL databases build that engineering in.

**Myth 3: "NoSQL means no schema."** As you saw, there is always a schema; only its location
changes. Teams without explicit validation end up with five shapes of "user" and defensive code
everywhere.

**Myth 4: "NoSQL can't do transactions."** MongoDB has multi-document ACID transactions
(Chapter 3). DynamoDB has `TransactWriteItems` for up to 100 items. Redis has `MULTI`/`EXEC` and
Lua scripts. They are usually more limited or more expensive than in PostgreSQL, but they exist.

**Myth 5: "We'll need NoSQL when we're big, so start with it."** Most products never reach the
scale that needs it, and the ones that do will know far more about their access patterns by
then. Starting with a query-first store before you know your queries is premature optimisation
with a migration bill attached.

**Myth 6: "Relational databases can't handle JSON or flexible data."** PostgreSQL's `jsonb` has
indexing (GIN), containment queries and SQL/JSON path; you saw a hybrid table above.

```sql
-- db: empty
CREATE TABLE products_doc (id int PRIMARY KEY, doc jsonb NOT NULL);
CREATE INDEX products_doc_gin ON products_doc USING gin (doc jsonb_path_ops);

INSERT INTO products_doc VALUES
  (1, '{"name": "Trail Shoe", "tags": ["outdoor", "running"], "specs": {"size": 42}}'),
  (2, '{"name": "Rain Jacket", "tags": ["outdoor"], "specs": {"waterproof": true}}'),
  (3, '{"name": "Desk Mat", "tags": ["office"]}');

-- Containment: documents whose tags include "outdoor" (can use the GIN index)
SELECT id, doc->>'name' AS name
FROM products_doc
WHERE doc @> '{"tags": ["outdoor"]}'
ORDER BY id;
```

```text
 id |    name
----+-------------
  1 | Trail Shoe
  2 | Rain Jacket
(2 rows)
```

## PostgreSQL as a Multi-Model Database

Before adding a new database to your system, check whether PostgreSQL already covers the need
well enough. Today it handles more data models than most people realise:

| Need | PostgreSQL feature | Covered in |
|---|---|---|
| Documents | `jsonb` + GIN indexes, SQL/JSON path, `JSON_TABLE` | Vol 2 Ch 9, Vol 3 Ch 4 |
| Key-value | A table with a primary key; `hstore`; unlogged tables for cache-like data | Ch 4 |
| Hierarchies and graphs | `WITH RECURSIVE`, `ltree`, closure tables | Vol 2 Ch 1, 8; Ch 6 |
| Full-text search | `tsvector`, `tsquery`, ranking, `pg_trgm` | Vol 3 Ch 9 |
| Time-series | Range partitioning, BRIN indexes, TimescaleDB | Vol 3 Ch 11; Ch 7 |
| Vectors | pgvector with HNSW and IVFFlat indexes | Ch 7 |
| Queues | `FOR UPDATE SKIP LOCKED` | Vol 3 Ch 7 |
| Geospatial | PostGIS | Vol 3 Ch 12 |

The advantage of one database is huge and easy to underestimate: one backup strategy, one
security model, one set of skills, and **transactions across all of it**. When your order, its
search document and its embedding live in one PostgreSQL, a single `COMMIT` keeps them in sync.

:::tip "Just use Postgres" is a strong default, not a religion
Start with PostgreSQL. Add a specialised store when you can name the specific limit you hit,
with numbers: "p99 search latency is 900 ms at 40 million documents and relevance tuning needs
features we can't build", or "we need 200,000 writes per second of sensor data". A vague "we
might need to scale" is not a reason.
:::

## Polyglot Persistence

:::eli10 The right container for each food
You don't keep soup in a paper bag or crisps in a jug. A kitchen has a fridge, a freezer, a
bread bin and a fruit bowl, each good for one kind of food. But every extra container is one more
thing to clean, and if you forget what's in the freezer, it goes bad.
:::

**Polyglot persistence** means using several databases in one system on purpose, each for the
job it does best. A typical e-commerce setup:

```mermaid
flowchart LR
  API["API servers"] -->|"orders, payments"| PG["PostgreSQL: source of truth"]
  API -->|"sessions, cache, rate limits"| RD["Redis"]
  API -->|"product search"| ES["OpenSearch"]
  PG -->|"change data capture"| BUS["Event stream"]
  BUS -->|"index products"| ES
  BUS -->|"load facts"| WH["Warehouse: analytics"]
  BUS -->|"invalidate keys"| RD
```

The pattern that keeps this sane:

1. **One source of truth per piece of data.** Orders are owned by PostgreSQL. The copies in
   search and the warehouse are **derived data** that can be rebuilt from the source.
2. **Copies flow one way**, from the source to derived stores, through change data capture or a
   transactional outbox (Chapters 8, 10 and 12), not through "write to both" in app code.
3. **Every derived store tolerates being behind.** Search results may lag by a second; the
   product page reads price from the source of truth before checkout.

:::warning The dual-write trap
"Save to PostgreSQL, then save to Elasticsearch" in the same request handler looks simple and
is broken. If the second write fails, or the process crashes between them, the stores disagree,
and nothing will ever fix it. If you write both in different orders from two requests, they can
disagree permanently even without failures. Use the outbox pattern or change data capture so
the derived store is updated from the source's committed changes.
:::

Every extra database costs you: another system to deploy, upgrade, monitor, back up, secure and
pay for, another failure mode, another consistency gap, and another skill the on-call engineer
must have at 3 a.m. Count that cost honestly.

| Add a specialised store when… | Stay with PostgreSQL when… |
|---|---|
| A measured limit is hit (latency, throughput, size) | The concern is hypothetical |
| The query type is far outside SQL's comfort (relevance, many-hop graphs at scale) | An extension or index covers it well enough |
| The data is derived and can be rebuilt | It would become a second source of truth |
| The team can operate it, or a managed service exists | Nobody owns it operationally |

## How to Read the Rest of This Volume

The chapters ahead go family by family, then zoom out to distributed systems and architecture:

- **Chapters 2–7**: MongoDB, Redis, DynamoDB and Cassandra, graph, search, time-series and vector
  databases. For each: the data model, real syntax, how to model data for it, and a PostgreSQL
  comparison you can run.
- **Chapters 8–12**: analytics, replication and consistency, CAP and distributed transactions,
  sharding, caching and data architecture.
- **Chapters 13–14**: choosing a database and full system design case studies.

For every system, keep asking the same four questions:

1. What is the **unit of data** (row, document, item, node, vector)?
2. How is data **located** (primary key, partition key, index, traversal, similarity)?
3. What does it **guarantee** (atomicity scope, consistency of reads, durability)?
4. What questions are **expensive** in it?

## Practice

:::question Q1. Name three pressures that pushed large companies to build NoSQL databases.
**Answer:** Any three of: write volume beyond one leader, data size beyond one machine, high
availability across data centres (no single point of failure), rapidly changing or varied data
shapes, very low latency for hot data, and special query types (graph traversal, full-text
relevance, similarity search).
:::

:::question Q2. Why do joins and transactions become expensive once data is sharded?
**Answer:** A join between rows on different machines has to move data over the network and may
need to contact every shard. A transaction across machines needs a coordination protocol such as
two-phase commit, which adds round trips and can block while a participant or the network is
down. Many NoSQL systems avoid both so that each operation touches one partition.
:::

:::question Q3. What is the difference between schema-on-write and schema-on-read? Where does the schema live in each?
**Answer:** Schema-on-write checks structure and rules when data is inserted; the schema lives in
the database (column types, constraints). Schema-on-read accepts any shape and interprets it when
reading; the schema lives in every piece of code that reads the data. There is always a schema;
only its location and enforcement differ.
:::

:::question Q4. What does `SELECT count(*) FROM signups WHERE doc->>'plan' = 'pro'` return for the four schema-on-read signups rows?
**Answer:** `2`. Rows 1 and 4 match. Row 3 has `"PRO"` in capitals, and string comparison is
case-sensitive, so it is silently missed. This is the everyday cost of unvalidated documents.
Run it to check:

```sql
-- db: empty
CREATE TABLE signups (id int PRIMARY KEY, doc jsonb NOT NULL);
INSERT INTO signups VALUES
  (1, '{"email": "a@example.com", "plan": "pro", "seats": 5}'),
  (2, '{"email": "b@example.com", "plan": "free"}'),
  (3, '{"mail": "c@example.com", "plan": "PRO", "seats": "3"}'),
  (4, '{"email": "d@example.com", "plan": "pro", "seats": 2, "referrer": "ads"}');
SELECT count(*) AS pro_signups FROM signups WHERE doc->>'plan' = 'pro';
```

```text
 pro_signups
-------------
           2
(1 row)
```
:::

:::question Q5. Explain BASE in one sentence per letter, and give one system that behaves that way.
**Answer:** Basically Available: the system keeps answering even when some nodes are down.
Soft state: a replica's data can change without new writes as replication catches up.
Eventually consistent: when writes stop, all replicas converge. Examples: Cassandra at
consistency level `ONE`, DynamoDB eventually consistent reads, DNS.
:::

:::question Q6. A teammate says "Let's use MongoDB because NoSQL is faster." What do you ask?
**Answer:** Faster at which operation, for which access pattern, with what data size? NoSQL
systems are fast for the access patterns they were modeled for, mainly because they skip work
(joins, some guarantees). Ask for the list of queries and their latency targets, whether the data
is relational (many joins), and whether PostgreSQL with the right indexes or a `jsonb` column
already meets the target. Speed comes from data shape, not from the label.
:::

:::question Q7. What is the dual-write problem and what are two ways to avoid it?
**Answer:** Writing the same change to two stores from application code (for example PostgreSQL
then Elasticsearch) can leave them inconsistent forever if one write fails or the process crashes
between them, or if concurrent requests interleave. Avoid it with a transactional outbox (write
the change and an outbox row in one transaction, then publish from the outbox) or change data
capture (stream the source database's committed changes to the derived store).
:::

:::question Q8. What is a scatter-gather query and why do NoSQL designs avoid it?
**Answer:** A query that does not include the partition key, so the router must send it to every
node and merge the answers. Its cost grows with the number of nodes, and its latency is set by
the slowest node. Query-first designs include the key in every frequent query, or maintain a
secondary index or copy keyed by the field being searched.
:::

:::exercise Hybrid table for a product catalogue
A marketplace sells shoes, laptops and books. Every product has a name, price and seller, but the
other attributes differ wildly by category (shoe size, RAM, ISBN). The team wants to filter by
price and seller, and sometimes by attributes. Design a PostgreSQL table that enforces the common
fields, stores the rest flexibly, rejects a non-object attributes value, and supports fast
attribute containment searches. Insert three products and find all products with `"ram_gb": 16`.

**Solution**

```sql
-- db: empty
CREATE TABLE catalog (
  id        int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name      text NOT NULL,
  seller_id int  NOT NULL,
  price     numeric(10,2) NOT NULL CHECK (price >= 0),
  attrs     jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(attrs) = 'object')
);
CREATE INDEX catalog_price ON catalog (price);
CREATE INDEX catalog_attrs ON catalog USING gin (attrs jsonb_path_ops);

INSERT INTO catalog (name, seller_id, price, attrs) VALUES
  ('Trail Shoe', 1, 89.00, '{"size": 42, "color": "blue"}'),
  ('Ultrabook 13', 2, 1199.00, '{"ram_gb": 16, "cpu": "8-core"}'),
  ('SQL Basics', 3, 29.00, '{"isbn": "978-0-00-000000-0"}');

SELECT id, name, price FROM catalog WHERE attrs @> '{"ram_gb": 16}';
```

```text
 id |     name     |  price
----+--------------+---------
  2 | Ultrabook 13 | 1199.00
(1 row)
```

The fields every product has are real columns with types and constraints, so they are always
present and correct. The varying attributes live in `jsonb`, the `CHECK` keeps it an object, and
the `jsonb_path_ops` GIN index makes `@>` containment queries fast as the table grows.
:::

:::exercise Turn rows into a read-optimised document
The mobile team wants a single API call that returns a customer with their last three orders,
each with its item count and total, so the app screen loads with one read. Using the sample shop
database, build that JSON document for customer 1 (Asha Patel). Then write two sentences on what
must happen when an order's status changes if you stored this document in a document database.

**Solution**

```sql
SELECT jsonb_pretty(jsonb_build_object(
  'customerId', c.id,
  'name', c.name,
  'recentOrders', (
    SELECT jsonb_agg(o ORDER BY o.ordered_at DESC)
    FROM (
      SELECT o.id, o.status, o.ordered_at::date AS ordered_at,
             sum(oi.quantity) AS items, sum(oi.quantity * oi.unit_price) AS total
      FROM orders o JOIN order_items oi ON oi.order_id = o.id
      WHERE o.customer_id = c.id
      GROUP BY o.id
      ORDER BY o.ordered_at DESC
      LIMIT 3
    ) o)
)) AS customer_doc
FROM customers c
WHERE c.id = 1;
```

```text
              customer_doc
----------------------------------------
 {
     "name": "Asha Patel",
     "customerId": 1,
     "recentOrders": [
         {
             "id": 24,
             "items": 2,
             "total": 119.98,
             "status": "paid",
             "ordered_at": "2025-10-10"
         },
         {
             "id": 12,
             "items": 1,
             "total": 249.00,
             "status": "shipped",
             "ordered_at": "2025-05-03"
         },
         {
             "id": 4,
             "items": 2,
             "total": 37.98,
             "status": "delivered",
             "ordered_at": "2025-02-02"
         }
     ]
 }
(1 row)
```

If this document were stored (not computed on request), every status change to one of those
orders would also have to update the copy inside the customer document, and a new order would
have to push out the oldest one. That write-time work is the price of the one-read screen, and it
needs an outbox or change stream so the copy never silently drifts.
:::

:::exercise Decide: one database or several?
A startup is building a recipe app. Features: user accounts, recipes with ingredients and steps,
favourites, comments, a search box with typo tolerance, and "recipes similar to this one" using
an AI embedding. Expected size in year one: 50,000 users, 200,000 recipes. The team is three
developers. Propose the data stores, justify each, and name the signal that would make you add a
dedicated search engine later.

**Solution**

Use **one PostgreSQL** for everything in year one:

- Accounts, favourites and comments are relational with constraints: plain tables.
- Recipes: typed columns for title, author and timings; ingredients and steps as child tables or
  a validated `jsonb` column if they are always read with the recipe.
- Search with typo tolerance: full-text search (`tsvector` with weights) plus `pg_trgm` for fuzzy
  matching (Volume 3, Chapter 9). 200,000 recipes is small for this.
- Similar recipes: pgvector with an HNSW index on recipe embeddings (Chapter 7).

Three developers cannot afford to operate four systems, and one database gives transactions,
one backup and one place to look when something breaks. Add a dedicated search engine
(OpenSearch, Meilisearch, Typesense) when there is a measured signal, such as: search p95
latency above target after tuning, a need for relevance features PostgreSQL lacks (synonyms per
language, facet counts at scale, learning-to-rank), or search traffic that starts hurting the
transactional workload. Even then, PostgreSQL stays the source of truth and search is derived.
:::

:::remember
- NoSQL databases were built for specific pressures: write volume, data size, availability,
  changing shapes, latency and special query types, not because SQL is "slow".
- Sharding makes cross-machine joins and transactions expensive; many NoSQL systems trade them
  away for near-linear horizontal scale.
- There is always a schema. Schema-on-write keeps it in the database; schema-on-read spreads it
  across every reader. "Flexible but validated" is the modern middle ground.
- Relational design is data-first; NoSQL design is access-pattern-first: store together what is
  read together, and accept duplication.
- ACID and BASE are ends of a dial. Ask which operations need which guarantee and what it costs.
- Myths to drop: NoSQL is always faster, SQL can't scale, NoSQL has no schema or transactions.
- PostgreSQL covers documents, key-value, search, graphs, time-series and vectors well enough for
  most products. Start there and add stores for measured needs.
- Polyglot persistence works with one source of truth, one-way derived copies (outbox or CDC),
  and an honest count of the operational cost. Never dual-write.
:::
