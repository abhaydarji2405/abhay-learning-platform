# The Database Landscape

:::goals
- Name the main database families and say in one sentence what each is good at
- Recognise how data looks in relational, key-value, document, wide-column and graph stores
- Explain what time-series, search, vector and columnar analytics databases are for
- Tell OLTP from OLAP workloads and in-memory from on-disk databases
- Describe what embedded, distributed SQL and managed cloud databases are
- See how PostgreSQL can imitate several families, with runnable examples
- Use a first decision table to pick a sensible database for a new project
:::

## Why There Are So Many Databases

:::eli10 Different boxes for different toys
At home you don't keep everything in one big box. Books go on a shelf in order, socks go in
a drawer by colour, LEGO goes in a tub with compartments, and photos go in an album sorted by
date. Each container is shaped for how you *use* the things inside. Databases are the same:
each family is shaped for a particular way of storing and finding data.
:::

In chapter 1 you saw what every database does: store data safely and answer questions about
it. But "answer questions" covers very different jobs:

- "Show customer 42's last five orders" (find a few rows fast, millions of times a day).
- "What was the total revenue per country per month for three years?" (scan huge amounts of
  data, but rarely).
- "Who are friends of my friends who also like jazz?" (follow connections).
- "Find products similar to this photo" (compare long lists of numbers).
- "Show the CPU temperature every second for the last week" (append, append, append).

No single design is best at all of these, so different families appeared. This chapter is a
guided tour. You don't need to learn every product; you need a **map**, so that when someone
says "we use DynamoDB" or "put it in Elasticsearch" you know what kind of tool that is.
Volume 5 goes deep into the non-relational families.

```mermaid
flowchart TD
  A["Databases"] --> B["Relational SQL"]
  A --> C["NoSQL"]
  A --> D["Specialised"]
  C --> C1["Key-value"]
  C --> C2["Document"]
  C --> C3["Wide-column"]
  C --> C4["Graph"]
  D --> D1["Time-series"]
  D --> D2["Search"]
  D --> D3["Vector"]
  D --> D4["Columnar analytics"]
```

**NoSQL** means "not only SQL". It is a loose umbrella for databases that don't use the
relational table model as their main way of storing data. It is a marketing word from 2009,
not a precise category.

## Relational Databases

:::eli10 A set of linked spreadsheets with a strict teacher
Imagine several spreadsheets: one lists customers, one lists orders. Each order row says
"customer number 3" instead of copying the customer's whole address. A strict teacher checks
every change: "There is no customer 99, so you cannot add an order for them." That is a
relational database.
:::

A **relational database** stores data in **tables** of rows and columns. Tables are linked by
**values**: an order row stores a `customer_id`, which matches the `id` of a row in the
customers table. You ask questions with **SQL**, and the database guarantees **ACID
transactions** (all-or-nothing changes that survive crashes). The structure (the schema) is
defined up front, which is called **schema-on-write**: data must fit the shape before it is
saved.

| Product | Notes |
|---|---|
| **PostgreSQL** | Open source, feature-rich, very standard. The focus of this series. |
| **MySQL / MariaDB** | Open source, hugely popular for web apps. MariaDB is a community fork of MySQL. |
| **SQLite** | A library, not a server. One file per database. In every phone and browser. |
| **Microsoft SQL Server** | Commercial, strong in enterprise and Windows shops. Also Azure SQL. |
| **Oracle Database** | Commercial, long-time enterprise leader in banks and governments. |

Here is the relational superpower: combining tables in one question. Which customers
reviewed the "Phone X"? The customer names live in one table and the reviews in another.
(You'll learn `JOIN` in chapter 11; for now, just read the result.)

```sql
SELECT c.name, r.rating, r.comment
FROM reviews r
JOIN customers c ON c.id = r.customer_id
WHERE r.product_id = 3;
```
```text
     name      | rating |            comment
---------------+--------+--------------------------------
 Chen Wei      |      4 | Great screen, average battery.
 George Miller |      2 | Screen cracked in a week.
(2 rows)
```

**Strengths:** flexible questions you didn't plan for, strong consistency, integrity rules,
mature tools, one standard language. **Weaknesses:** a single server has limits (you can
scale far with one big machine and read copies, but writing across many machines is harder),
and changing the schema of huge tables takes care (Volume 4 is all about that).

:::tip The default choice
For a new application with users, orders, payments, bookings or anything business-like,
a relational database (usually PostgreSQL) is the safe default. Pick something else when you
have a specific need it can't meet, not because something else is fashionable.
:::

## Key-Value Stores

:::eli10 A coat check
At a theatre you hand over your coat and get a ticket with a number. Later you give the
ticket back and get exactly your coat. The attendant doesn't care what is in your pockets
and can't answer "how many red coats are here?". It only does one thing: ticket in, coat
out, extremely fast.
:::

A **key-value store** is a giant dictionary, like a JavaScript `Map`. You `SET` a value
under a key and `GET` it back by the same key. The database usually doesn't look inside the
value. Lookups by key are blazing fast (often under a millisecond), and the data spreads
easily across many machines because each key can live anywhere.

```redis
SET session:8f2a "{\"userId\": 1, \"cart\": [5, 6]}" EX 3600
GET session:8f2a
INCR page_views:home
```

That `EX 3600` means "delete this key after 3,600 seconds", a **TTL** (time to live). TTLs
make key-value stores perfect for caches and login sessions.

| Product | Notes |
|---|---|
| **Redis** (and **Valkey**, its open-source fork) | In-memory, rich data structures (lists, sets, sorted sets), used for caching, sessions, rate limits, queues |
| **Amazon DynamoDB** | Fully managed by AWS, key-value plus document features, scales to huge traffic |
| **Memcached** | Simple in-memory cache, older and more basic than Redis |

You can imitate a key-value store in PostgreSQL with a two-column table. The primary key
makes lookups by key fast:

```sql
-- db: empty
CREATE TABLE kv (
  key   text PRIMARY KEY,
  value text NOT NULL
);
INSERT INTO kv VALUES ('theme:user:1', 'dark'), ('lang:user:1', 'en-GB');

SELECT value FROM kv WHERE key = 'theme:user:1';
```
```text
CREATE TABLE

INSERT 0 2

 value
-------
 dark
(1 row)
```

**Strengths:** speed, simplicity, easy horizontal scaling. **Weaknesses:** you can only ask
"give me key X". Questions like "all sessions for users in India" are impossible or slow
unless you design extra keys for them in advance.

## Document Databases

:::eli10 A folder of filled-in forms
Each customer has a paper folder. Inside is one big form with their name, their addresses,
and a list of their orders written right there on the form. To see everything about a
customer you just open one folder. But to answer "which product sold most this month?" you
have to open every folder.
:::

A **document database** stores **documents**, usually JSON-like objects, grouped into
**collections**. One document can hold nested objects and arrays, so data that belongs
together (an order and its items) is stored together. Documents in the same collection
don't need identical fields, which is why people call this **schema-on-read**: the shape is
interpreted when you read, not enforced when you write (though most products now offer
optional validation).

This will feel natural to a JavaScript developer:

```mongosh
db.orders.insertOne({
  customer: { id: 1, name: "Asha Patel" },
  status: "delivered",
  items: [
    { product: "Laptop Pro 14", qty: 1, price: 1499.0 },
    { product: "USB-C Cable", qty: 2, price: 12.99 }
  ]
})
db.orders.find({ "customer.id": 1, status: "delivered" })
```

| Product | Notes |
|---|---|
| **MongoDB** | The best-known document database; BSON (binary JSON) storage, rich queries, aggregation pipeline |
| **Google Firestore** | Managed, real-time sync to mobile and web clients |
| **Couchbase**, **Amazon DocumentDB** | Couchbase adds caching; DocumentDB speaks the MongoDB protocol on AWS |

PostgreSQL has a binary JSON type called `jsonb` (chapter 6 and Volume 2 cover it), so it can
store and query documents too:

```sql
-- db: empty
CREATE TABLE order_docs (id int PRIMARY KEY, doc jsonb NOT NULL);
INSERT INTO order_docs VALUES (1, '{
  "customer": {"id": 1, "name": "Asha Patel"},
  "status": "delivered",
  "items": [{"product": "Laptop Pro 14", "qty": 1},
            {"product": "USB-C Cable",   "qty": 2}]
}');

SELECT doc -> 'customer' ->> 'name'  AS customer,
       jsonb_array_length(doc -> 'items') AS item_count
FROM order_docs
WHERE doc ->> 'status' = 'delivered';
```
```text
CREATE TABLE

INSERT 0 1

  customer  | item_count
------------+------------
 Asha Patel |          2
(1 row)
```

**Strengths:** a natural fit for objects your code already uses, flexible fields, reading a
whole "thing" in one go, good horizontal scaling. **Weaknesses:** data that is shared
between documents (a product's name copied into thousands of orders) gets duplicated and can
go out of date; questions that cut across documents are harder; multi-document transactions
exist in MongoDB but are not the default style.

## Wide-Column Stores

:::eli10 A huge phone book split across many cities
Imagine a phone book so big that each city keeps its own chapter in its own building. You
always say which city first ("look in Mumbai"), then you can flip through that chapter in
alphabetical order very fast. Asking "everyone named Asha in every city" means visiting
every building.
:::

A **wide-column store** (also called a *column-family* store) organises data by a
**partition key** that decides which machine holds the data, then by **clustering columns**
that keep rows sorted inside the partition. Each row can have many columns, and different
rows can have different ones. These systems are built to spread **massive write volumes**
across hundreds of machines with no single point of failure.

```text
Partition key: sensor_id        Clustering: reading_time (newest first)
+-----------+---------------------+-------+----------+
| sensor_id | reading_time        | temp  | humidity |
+-----------+---------------------+-------+----------+
| s-17      | 2025-06-01 10:02:00 | 21.4  | 40       |   <- all s-17 rows live
| s-17      | 2025-06-01 10:01:00 | 21.3  | 41       |      together on the
| s-17      | 2025-06-01 10:00:00 | 21.3  | 41       |      same machines
| s-42      | 2025-06-01 10:02:00 | 18.9  |          |   <- another partition
+-----------+---------------------+-------+----------+
```

| Product | Notes |
|---|---|
| **Apache Cassandra** | Open source, masterless, tunable consistency, very high write throughput |
| **ScyllaDB** | Cassandra-compatible, rewritten in C++ for lower latency |
| **Google Bigtable**, **Apache HBase** | Bigtable started the family (2006 paper); HBase is its open-source cousin |

The query language (CQL for Cassandra) looks like SQL, but you can only filter efficiently by
the partition key and clustering columns. You design one table **per question** you plan to
ask (query-first modeling, covered in Volume 5).

**Strengths:** enormous scale, always-on availability across data centres, fast writes.
**Weaknesses:** no joins, limited ad-hoc queries, you must know your access patterns before
designing, and consistency is usually "eventual" (copies catch up after a short delay).

## Graph Databases

:::eli10 A map of friendships drawn with string
Pin everyone's photo on a board and tie a string between friends. To find "friends of
friends", you just follow the strings out two steps. A graph database stores the strings as
first-class things, so following them is fast even when there are millions.
:::

A **graph database** stores **nodes** (things: people, products, accounts) and
**relationships** (edges) between them, both with properties. Queries describe *patterns* to
walk. Neo4j's language is called **Cypher**; the arrows in the query literally look like the
connections:

```cypher
MATCH (me:Person {name: "Asha"})-[:FRIEND]->()-[:FRIEND]->(fof:Person)
WHERE NOT (me)-[:FRIEND]->(fof) AND fof <> me
RETURN DISTINCT fof.name
```

| Product | Notes |
|---|---|
| **Neo4j** | The best-known graph database, Cypher language |
| **Amazon Neptune**, **Memgraph**, **ArangoDB** | Managed or alternative graph engines |

Relational databases can walk graphs too, with recursive queries (Volume 2, chapter 1). Here
is the management chain from an engineer up to the CEO, walking the `manager_id` links in
the sample `employees` table:

```sql
WITH RECURSIVE chain AS (
  SELECT id, name, title, manager_id FROM employees WHERE name = 'Tom Becker'
  UNION ALL
  SELECT e.id, e.name, e.title, e.manager_id
  FROM employees e JOIN chain c ON e.id = c.manager_id
)
SELECT name, title FROM chain;
```
```text
     name     |        title
--------------+---------------------
 Tom Becker   | Engineer
 Lucas Martin | Engineering Manager
 Omar Haddad  | CTO
 Maya Singh   | CEO
(4 rows)
```

**Strengths:** deep, many-hop relationship questions (recommendations, fraud rings, network
analysis, permissions graphs). **Weaknesses:** less suited to big aggregate reports,
smaller ecosystem, harder to scale across machines.

## Specialised Databases

Some databases are built for one kind of data. They often sit **next to** a main database
rather than replace it.

### Time-series databases

:::eli10 A diary that only ever adds new lines
A weather station writes "10:00, 21 degrees", "10:01, 21 degrees", forever. Nobody goes back
and edits yesterday. You mostly ask "what was the average each hour this week?". A
time-series database is a diary designed for exactly that.
:::

**Time-series** data is a stream of measurements stamped with a time: server metrics, stock
prices, IoT sensors, app events. Time-series databases are optimised for very fast appends,
compressing old data, rolling up (downsampling) into hourly or daily averages, and deleting
data past a retention period.

Products: **TimescaleDB** (a PostgreSQL extension, so it is still SQL), **InfluxDB**,
**Prometheus** (metrics monitoring), **QuestDB**, **Amazon Timestream**.

Plain PostgreSQL handles modest time-series loads well. This generates six readings and
averages them per hour:

```sql
-- db: empty
CREATE TABLE readings (taken_at timestamptz NOT NULL, temp numeric NOT NULL);
INSERT INTO readings
SELECT t, 20 + extract(hour FROM t) - 10 + extract(minute FROM t) / 60
FROM generate_series('2025-06-01 10:00+00'::timestamptz,
                     '2025-06-01 12:30+00', interval '30 minutes') AS t;

SELECT date_trunc('hour', taken_at) AS hour, round(avg(temp), 2) AS avg_temp
FROM readings
GROUP BY 1
ORDER BY 1;
```
```text
CREATE TABLE

INSERT 0 6

          hour          | avg_temp
------------------------+----------
 2025-06-01 10:00:00+00 |    20.25
 2025-06-01 11:00:00+00 |    21.25
 2025-06-01 12:00:00+00 |    22.25
(3 rows)
```

### Search engines

:::eli10 The index at the back of every book in the library, combined
A search engine keeps a giant list: "the word *screen* appears in review 4 and review 10".
When you type a word, it checks the list instead of reading every review, and it ranks the
best matches first, even if you typed "screens" or made a small typo.
:::

**Search engines** build an **inverted index** (word → documents that contain it) and rank
results by relevance. They handle stemming ("running" matches "run"), typos, synonyms,
highlighting and facets ("Brand: 12 results").

Products: **Elasticsearch**, **OpenSearch** (an open-source fork run by AWS), **Meilisearch**,
**Typesense**, **Algolia** (hosted). PostgreSQL has good built-in full-text search (Volume 3,
chapter 9) that is often enough:

```sql
SELECT p.name, r.comment
FROM reviews r
JOIN products p ON p.id = r.product_id
WHERE to_tsvector('english', r.comment) @@ websearch_to_tsquery('english', 'screen');
```
```text
  name   |            comment
---------+--------------------------------
 Phone X | Screen cracked in a week.
 Phone X | Great screen, average battery.
(2 rows)
```

Both rows matched even though one comment says "Screen" with a capital letter. That is the
text-search machinery normalising words for you.

### Vector databases

:::eli10 Points on a map of meaning
Imagine every sentence or picture is turned into a dot on a giant map, where dots with
similar meaning sit close together: "puppy" lands near "dog", far from "spreadsheet". A
vector database is very good at one question: "which dots are closest to this one?"
:::

AI models turn text, images or audio into **embeddings**: lists of hundreds or thousands of
numbers (vectors) that capture meaning. A **vector database** stores them and quickly finds
the **nearest neighbours**, which powers semantic search, recommendations and RAG (giving an
AI model relevant documents before it answers). Exact nearest-neighbour search is slow on
millions of vectors, so they use **approximate** indexes such as HNSW.

Products: **pgvector** (a PostgreSQL extension, the most common way to start), **Pinecone**,
**Qdrant**, **Weaviate**, **Milvus**, **Chroma**. pgvector does not run in the browser
playground, so this is shown, not run:

```pgsql
CREATE EXTENSION vector;
CREATE TABLE docs (id bigint PRIMARY KEY, body text, embedding vector(1536));
CREATE INDEX ON docs USING hnsw (embedding vector_cosine_ops);

-- the 5 documents closest in meaning to the question's embedding
SELECT id, body FROM docs ORDER BY embedding <=> $1 LIMIT 5;
```

### Columnar analytics databases

:::eli10 Reading one column of a giant register
To find the average age of every student in the country, you don't need their names or
addresses, just the age column. If the register were stored column by column, you could read
only the ages and skip everything else. That is a columnar database.
:::

Most relational databases are **row stores**: all columns of one row are stored together,
which is perfect for "give me order 42". **Columnar** databases store each column together,
which is perfect for "sum the `amount` column over a billion rows". Similar values sit side
by side, so they compress extremely well, and the engine processes them in batches.

Products: **ClickHouse**, **Google BigQuery**, **Snowflake**, **Amazon Redshift**,
**DuckDB** (embedded, runs on your laptop), **Apache Druid**. These are often called
**data warehouses** when they hold a company's history for reporting.

```text
Row store (PostgreSQL):              Column store (ClickHouse):
page 1: [1, Asha, Mumbai, India]     id:      [1, 2, 3, 4, ...]
page 2: [2, Ben, London, UK]         name:    [Asha, Ben, Chen, Diana, ...]
page 3: [3, Chen, Shanghai, China]   country: [India, UK, China, Spain, ...]
"get customer 2" reads one place     "count per country" reads one column
```

## OLTP vs OLAP

:::eli10 The shop till and the accountant
The **till** at a shop handles one customer at a time, quickly, all day long: scan, pay,
receipt. The **accountant** comes in once a month, takes all the receipts, and works out
totals for the year. The till is OLTP. The accountant is OLAP.
:::

| | OLTP (Online Transaction Processing) | OLAP (Online Analytical Processing) |
|---|---|---|
| Typical question | "Show order 42", "add item to cart" | "Revenue by country per month for 3 years" |
| Rows touched per query | A few | Millions or billions |
| Queries per second | Thousands | A handful |
| Writes | Constant small inserts and updates | Big batch loads |
| Best fit | Row stores: PostgreSQL, MySQL | Column stores: ClickHouse, BigQuery, Snowflake |

Here are both kinds of question on the shop data. First, an OLTP-style lookup of a single
order:

```sql
SELECT id, status, ordered_at FROM orders WHERE id = 4;
```
```text
 id |  status   |       ordered_at
----+-----------+------------------------
  4 | delivered | 2025-02-02 18:45:00+00
(1 row)
```

Now an OLAP-style report: revenue per month for the first four months of 2025 (it reads
every order and order item; you will write queries like this in chapter 10):

```sql
SELECT date_trunc('month', o.ordered_at)::date AS month,
       sum(oi.quantity * oi.unit_price) AS revenue
FROM orders o
JOIN order_items oi ON oi.order_id = o.id
WHERE o.status <> 'cancelled'
GROUP BY 1
ORDER BY 1
LIMIT 4;
```
```text
   month    | revenue
------------+---------
 2025-01-01 | 2657.47
 2025-02-01 | 1150.48
 2025-03-01 | 1865.96
 2025-04-01 |  178.99
(4 rows)
```

On a small shop, PostgreSQL does both happily. At large scale, companies copy data from the
OLTP database into an OLAP warehouse so heavy reports don't slow down checkout. The mix of
both in one system is sometimes called **HTAP** (hybrid).

## More Ways to Classify Databases

### In-memory vs on-disk

An **in-memory** database keeps its working data in RAM, which is roughly a thousand times
faster to reach than an SSD. Redis is the classic example. RAM is expensive and lost when the
power goes, so in-memory databases either accept that (a cache can be rebuilt) or save
snapshots and logs to disk. An **on-disk** database such as PostgreSQL stores data on disk
but caches the hot parts in RAM, so frequently used data is still served from memory.

### Embedded vs client-server

An **embedded** database is a library inside your program: no server, no network, one file.
**SQLite** is the most deployed database on Earth (every phone, every browser, many desktop
apps). **DuckDB** is the analytics version: run SQL over Parquet or CSV files on your laptop.
**PGlite**, which powers this series' playground, is PostgreSQL compiled to WebAssembly.
**Client-server** databases (PostgreSQL, MySQL) run as their own service that many apps share.

### Distributed SQL (NewSQL)

**Distributed SQL** databases keep SQL and ACID transactions but spread the data over many
machines automatically, often across regions, surviving the loss of a whole data centre.
Products: **Google Spanner**, **CockroachDB**, **YugabyteDB**, **TiDB**. Several speak the
PostgreSQL wire protocol, so PostgreSQL skills transfer. They cost more and add latency for
coordination between machines (Volume 5, chapter 10).

### Managed cloud databases

A **managed** database is one a cloud provider runs for you: they handle servers, patches,
backups, replication and failover; you get a connection string. Examples: **Amazon RDS** and
**Aurora**, **Google Cloud SQL** and **AlloyDB**, **Azure Database for PostgreSQL**, and
developer-friendly services like **Neon** and **Supabase** (both PostgreSQL, both with free
tiers). **Serverless** databases go further and scale to zero when idle, charging per use.

:::warning "Managed" does not mean "no work"
A managed service still needs you to design good tables, write efficient queries, add
indexes, plan migrations and watch costs. It removes server administration, not database
engineering.
:::

## Choosing a Database: A First Decision Table

:::eli10 Pick the box by how you'll use the toys
Before buying a box, ask: what am I storing, and how will I look for it later? The answer
picks the box.
:::

| If your main need is... | Start with | Why |
|---|---|---|
| A typical app: users, orders, bookings, payments | **PostgreSQL** | Flexible queries, integrity, transactions, huge ecosystem |
| Caching, sessions, rate limits, leaderboards | **Redis / Valkey** next to your main database | Sub-millisecond key lookups, TTLs |
| Flexible JSON documents, each read as a whole | **MongoDB**, or PostgreSQL `jsonb` | Natural object storage |
| Massive write volume across regions, known queries | **Cassandra / ScyllaDB / DynamoDB** | Linear scaling, high availability |
| Deep relationship questions | **Neo4j**, or recursive SQL at smaller scale | Fast multi-hop traversal |
| Metrics and sensor data | **TimescaleDB**, InfluxDB, Prometheus | Fast appends, rollups, retention |
| Typo-tolerant product search with facets | **Elasticsearch / OpenSearch / Meilisearch** | Relevance ranking |
| AI semantic search | **pgvector**, or Pinecone / Qdrant at very large scale | Nearest-neighbour indexes |
| Company-wide reporting on years of data | **BigQuery / Snowflake / ClickHouse** | Columnar scans and compression |
| Local data inside a mobile or desktop app | **SQLite** | No server, one file |

Three rules of thumb that experienced engineers use:

1. **Start with PostgreSQL** unless you can name a requirement it fails. It covers documents
   (`jsonb`), search, time-series, vectors and geospatial data through features and
   extensions.
2. **Add specialised stores when a real need appears**, not on day one. Each extra database
   is another thing to secure, back up, monitor and keep in sync. Using several databases on
   purpose is called **polyglot persistence**.
3. **Choose by access pattern, not by hype.** Ask: what are the top ten questions my app
   asks, how often, and how much data? Volume 5, chapter 13 turns this into a full framework.

:::concept Why scaling is the real dividing line
A relational database guarantees that a transaction sees a consistent view of *all* the
data. When all the data is on one machine, that is cheap. When data is spread across 100
machines, every cross-machine transaction needs coordination messages, and if the network
splits, the system must choose between refusing some requests (staying consistent) or
answering with possibly stale data (staying available). This trade-off, formalised as the
**CAP theorem**, is why many NoSQL systems gave up joins and multi-row transactions: it let
them scale writes across many machines easily. Distributed SQL systems pay the coordination
cost to keep the guarantees. Volume 5 covers CAP and PACELC honestly.
:::

## Practice

:::question Q1. What does "NoSQL" mean, and is it a precise category?
**Answer:** It means "not only SQL": databases whose main data model isn't relational tables.
It is a loose umbrella covering key-value, document, wide-column and graph stores (and is
sometimes stretched to others). It is not a precise technical category; the families inside
it are very different from each other.
:::

:::question Q2. Why is Redis a good place for login sessions but a poor place for an order history report?
**Answer:** Sessions are looked up by one key (the session id), need very fast reads, and
should expire automatically, which matches Redis's key lookups in memory and TTLs. A report
like "orders per country per month" needs to scan and group many records by their contents,
which a key-value store can't do efficiently. That belongs in a relational or analytics
database.
:::

:::question Q3. What is the difference between OLTP and OLAP?
**Answer:** OLTP handles many small, fast transactions that touch a few rows each (place an
order, update a cart). OLAP handles a few big analytical queries that scan and aggregate
millions of rows (revenue per month for three years). Row stores like PostgreSQL suit OLTP;
column stores like ClickHouse, BigQuery and Snowflake suit OLAP.
:::

:::question Q4. Why do columnar databases make "sum of one column over a billion rows" fast?
**Answer:** They store each column's values together, so the query reads only the one column
it needs instead of every full row. Values of the same type and similar range sit next to
each other, so they compress very well (less to read from disk), and the engine can process
them in tight batches (vectorised execution).
:::

:::question Q5. What does this query return?
```sql
SELECT doc ->> 'status' AS status
FROM (SELECT '{"status": "paid", "items": []}'::jsonb AS doc) AS t;
```
**Answer:** One row with one column `status` containing `paid`. The `->>` operator reads
a key from a `jsonb` document and returns it as text. This is PostgreSQL behaving like a
document database.
:::

:::question Q6. Name an embedded database and explain how it differs from PostgreSQL's usual setup.
**Answer:** SQLite (or DuckDB, or PGlite). An embedded database is a library linked into your
program that stores data in a local file; there is no separate server process and no
network connection. PostgreSQL usually runs as a server that many clients connect to over
the network on port 5432.
:::

:::question Q7. A teammate wants MongoDB, Redis, Elasticsearch and Neo4j for a new to-do app on day one. What would you say?
**Answer:** Start with one database, almost certainly PostgreSQL. Each extra system adds
security, backups, monitoring, data syncing and on-call work. PostgreSQL covers documents
(`jsonb`), full-text search and simple graph queries. Add a specialised store later only
when a measured need appears (for example, Redis once caching is needed).
:::

:::question Q8. What is distributed SQL, and what does it cost?
**Answer:** Databases like Spanner, CockroachDB and YugabyteDB keep SQL and ACID transactions
but automatically spread data over many machines and regions. The cost is extra latency and
complexity: transactions that touch data on several machines need coordination, and the
service is usually more expensive than a single PostgreSQL server.
:::

:::exercise Pick the database
A startup describes five features. For each, choose a database family and give a one-line
reason: (1) user accounts and subscriptions with payments, (2) "users who bought this also
bought…" recommendations over a big purchase network, (3) storing every click event for
yearly product analytics, (4) a "recently viewed" list that can expire after 30 days,
(5) a search box that tolerates typos.

**Solution**

1. **Relational (PostgreSQL):** money needs transactions and integrity rules.
2. **Graph (Neo4j)** at large scale, or recursive SQL / precomputed tables while small:
   it is a multi-hop relationship question.
3. **Columnar warehouse (BigQuery, ClickHouse, Snowflake)**: huge append-only data scanned
   in aggregate.
4. **Key-value (Redis)** with a TTL: fast per-user lookup and automatic expiry.
5. **Search engine (Elasticsearch / OpenSearch / Meilisearch)**, or PostgreSQL full-text
   search plus `pg_trgm` while the catalogue is small.

There is rarely one right answer. A strong answer names the access pattern that drove each
choice.
:::

:::exercise PostgreSQL as a key-value store
Build a tiny cache table in PostgreSQL: each entry has a text key, a text value and an
expiry time. Insert two entries, one already expired, then write the query that returns only
values that are still valid at `2025-06-01 12:00 UTC`.

**Solution**

```sql
-- db: empty
CREATE TABLE cache (
  key        text PRIMARY KEY,
  value      text NOT NULL,
  expires_at timestamptz NOT NULL
);
INSERT INTO cache VALUES
  ('weather:mumbai', '31C sunny', '2025-06-01 13:00+00'),
  ('weather:london', '14C rain',  '2025-06-01 11:00+00');

SELECT key, value
FROM cache
WHERE expires_at > '2025-06-01 12:00+00';
```
```text
CREATE TABLE

INSERT 0 2

      key       |   value
----------------+-----------
 weather:mumbai | 31C sunny
(1 row)
```

The London entry expired at 11:00, so only Mumbai is returned. Redis deletes expired keys
for you; in PostgreSQL you filter them out and clean up with a scheduled `DELETE`.
:::

:::exercise Same question, two shapes
The shop owner asks "how many reviews mention the word 'good'?". Answer it twice on the
sample data: once with a simple pattern match on the `comment` column, and once with
PostgreSQL full-text search. Compare the results.

**Solution**

```sql
SELECT count(*) AS pattern_matches
FROM reviews
WHERE comment ILIKE '%good%';

SELECT count(*) AS fulltext_matches
FROM reviews
WHERE to_tsvector('english', comment) @@ to_tsquery('english', 'good');
```
```text
 pattern_matches
-----------------
               3
(1 row)

 fulltext_matches
------------------
                3
(1 row)
```

Both return 3 here ("good ending", "Good value", "Good exercises"). The difference shows up
on real data: `ILIKE '%good%'` also matches "goodbye" and can't use a normal index, while
full-text search matches whole words, understands word forms and can use a GIN index. This is
the same trade-off that leads big products to a dedicated search engine.
:::

:::remember
- Different database families exist because different questions need different storage shapes.
- Relational (PostgreSQL, MySQL, SQLite, SQL Server, Oracle): tables, SQL, ACID, flexible questions. The sensible default.
- Key-value (Redis, DynamoDB): get and set by key, extremely fast, great for caches and sessions.
- Document (MongoDB, Firestore): JSON-like documents; wide-column (Cassandra, ScyllaDB): massive writes by partition key; graph (Neo4j): relationship walks.
- Specialised: time-series (TimescaleDB, InfluxDB), search (Elasticsearch/OpenSearch), vector (pgvector, Pinecone, Qdrant), columnar analytics (ClickHouse, BigQuery, Snowflake, DuckDB).
- OLTP = many small transactions (row stores); OLAP = few huge scans (column stores).
- Embedded databases run inside your app; managed databases are run for you but still need good design.
- Start with PostgreSQL and add specialised stores only for a real, measured need.
:::
