# Choosing the Right Database

:::goals
- Use a seven-question framework to describe a workload before naming any product
- Estimate data size, throughput and growth with back-of-the-envelope numbers
- Recognise when PostgreSQL is enough, and the concrete signals that it is not
- Compare database families on data model, queries, consistency and scaling
- Weigh managed against self-hosted, including cost, lock-in and licensing
- Score options with a weighted decision matrix and write down the decision
- Reason through eight product scenarios the way a senior engineer would
:::

You now know relational databases in depth and every major NoSQL family. This chapter turns
that knowledge into decisions. The goal is not to memorise "use X for Y", because products
change every year. The goal is a repeatable way of thinking: describe the workload, find the
hard requirements, check whether the database you already run can do it, and only then look at
something new, with eyes open about what it will cost to operate.

## Start From the Workload, Not the Brand

:::eli10 Choosing a vehicle
To move house you would not ask "what is the coolest vehicle?" You ask: how much stuff, how
far, how many people, how often, what roads, and who can drive it? A bicycle, a car, a van and
a lorry are each the right answer for someone. A lorry is not "better" than a car; it is
better at one job and worse at parking.
:::

Most bad database choices start with a product name: "we should use MongoDB because our data
is JSON", "we need Cassandra because we will be big". Good choices start with a description
of the workload that anyone on the team can check. The same app can have several workloads
(checkout, search, analytics, sessions), and each can have a different best fit.

## A Decision Framework: Seven Questions

| # | Question | What to write down |
|---|---|---|
| 1 | **Data shape** | Entities and relationships; how structured; how much it varies between records |
| 2 | **Access patterns** | The top 10 queries and writes, with frequency; point lookups vs scans vs search vs traversals; read/write ratio |
| 3 | **Consistency and transactions** | Which operations must be exact (money, stock, uniqueness)? Multi-record transactions? Tolerable staleness? |
| 4 | **Scale** | Data size today and in 3 years; peak reads and writes per second; growth rate |
| 5 | **Latency and geography** | p99 targets; where users are; data residency rules |
| 6 | **Team and ecosystem** | What the team knows; drivers, ORMs, hosting and tooling available |
| 7 | **Cost and operations** | Budget; managed vs self-hosted; backups, upgrades, on-call, licensing |

Questions 2 and 3 usually decide the family; questions 6 and 7 usually decide the product.

```mermaid
flowchart TD
  A["Describe the workload"] --> B{"Can our PostgreSQL do it?"}
  B -->|"yes"| C["Use PostgreSQL, measure, revisit at a set trigger"]
  B -->|"no"| D{"What is the hard requirement?"}
  D -->|"scans of billions of rows"| E["Column store: ClickHouse, BigQuery"]
  D -->|"relevance search"| F["Search engine: OpenSearch, Elasticsearch"]
  D -->|"huge write rate, key access"| G["Wide-column or key-value: Cassandra, DynamoDB"]
  D -->|"sub-ms hot data"| H["In-memory: Redis or Valkey"]
  D -->|"multi-region strong writes"| I["Distributed SQL: Spanner, CockroachDB"]
  D -->|"deep graph traversals"| J["Graph: Neo4j"]
```

### Back-of-the-envelope estimates

Numbers cut through opinions. A few minutes of arithmetic tells you whether you are designing
for 50 writes per second or 50,000. The usual formulas:

- **Average rate** = events per day ÷ 86,400. **Peak** = average × a peak factor (3–10× for
  consumer apps with daily cycles, far more for flash sales or live events).
- **Storage** = rows × bytes per row × retention × (1 + index overhead, often 0.5–1.0) ×
  replicas.
- **Working set**: the part of the data touched in a typical hour. If it fits in RAM, almost
  any database is fast.

```sql
-- A food-delivery app: 2 M orders/day, 8 status updates per order, 1 KB per order row
SELECT round(2e6 / 86400)              AS avg_orders_s,
       round(2e6 / 86400 * 6)          AS peak_orders_s,       -- dinner rush 6x
       round(2e6 * 8 / 86400 * 6)      AS peak_updates_s,
       round(2e6 * 365 * 1024 / 1e12, 2)    AS orders_tb_yr,
       round(2e6 * 8 * 365 * 200 / 1e12, 2) AS updates_tb_yr;  -- 200 B per update
```

```text
 avg_orders_s | peak_orders_s | peak_updates_s | orders_tb_yr | updates_tb_yr
--------------+---------------+----------------+--------------+---------------
           23 |           139 |           1111 |         0.75 |          1.17
(1 row)
```

About 140 orders and 1,100 status writes per second at the dinner peak, and about 2 TB of
new data per year (orders plus their status history). One well-run PostgreSQL primary handles that comfortably. The status
history log might move to partitioned tables or a time-series store later, but nothing here
demands a distributed database.

:::tip Useful numbers to remember
A single NVMe disk does hundreds of thousands of random reads per second. RAM access is about
100 ns, a same-zone network round trip 0.2–0.5 ms, a cross-continent round trip 70–250 ms.
A simple indexed PostgreSQL query takes well under a millisecond inside the server. One day
has 86,400 seconds, so 1 million events per day is only about 12 per second on average.
:::

## When PostgreSQL Is Enough (Most of the Time)

Chapter 1 showed PostgreSQL as a multi-model database. For a new product, the default
recommendation of many experienced engineers is: **start with PostgreSQL, add other stores
when a measured need appears.** One database means one backup strategy, one set of
credentials, real transactions across all your data, and one thing to learn deeply.

| Need | Specialized store | PostgreSQL feature | Good enough until roughly |
|---|---|---|---|
| Flexible documents | MongoDB | `jsonb` + GIN indexes, JSON_TABLE (17+) | Very large document workloads that need automatic sharding |
| Job queue | RabbitMQ, SQS | `FOR UPDATE SKIP LOCKED` tables | Thousands of jobs per second, many consumers |
| Full-text search | OpenSearch, Elasticsearch | `tsvector`, `pg_trgm`, `unaccent` | Heavy relevance tuning, facets at scale, many languages |
| Vector search | Pinecone, Qdrant, Milvus | `pgvector` (HNSW, IVFFlat) | Hundreds of millions of vectors or very high query rates |
| Time series | InfluxDB | Partitioning, BRIN, TimescaleDB | Billions of rows with heavy real-time rollups |
| Graph queries | Neo4j | Recursive CTEs, `ltree` | Deep, unbounded traversals over very connected data |
| Cache / KV | Redis | Unlogged tables, materialized views | Sub-millisecond latency at very high request rates |
| Analytics | ClickHouse, warehouses | Parallel query, materialized views, pg_duckdb | Scans over billions of rows by many users |
| Geospatial | Specialized GIS | PostGIS (the industry standard itself) | Rarely outgrown |

Four of those jobs in one runnable block, on the sample database:

```sql
-- 1. Documents: flexible attributes in jsonb, indexed with GIN
CREATE TABLE product_docs (id int PRIMARY KEY, doc jsonb NOT NULL);
INSERT INTO product_docs
SELECT id, jsonb_build_object('name', name, 'price', price,
       'tags', CASE WHEN price > 200 THEN '["premium"]'::jsonb ELSE '["value"]'::jsonb END)
FROM products;
CREATE INDEX ON product_docs USING gin (doc jsonb_path_ops);

-- 2. Queue: workers claim jobs without blocking each other
CREATE TABLE jobs (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                   kind text, done boolean DEFAULT false);
INSERT INTO jobs (kind) VALUES ('send_email'), ('resize_image'), ('send_email');

-- 3. Search: full-text over product names
CREATE TABLE search_docs AS
SELECT id, to_tsvector('english', name) AS tsv FROM products;
CREATE INDEX ON search_docs USING gin (tsv);

SELECT 'documents' AS job, count(*)::text AS result
FROM product_docs WHERE doc @> '{"tags": ["premium"]}'
UNION ALL
SELECT 'queue', (SELECT id || ':' || kind FROM jobs WHERE NOT done
                 ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1)
UNION ALL
SELECT 'search', string_agg(p.name, ', ')
FROM search_docs s JOIN products p USING (id)
WHERE s.tsv @@ websearch_to_tsquery('english', 'laptop OR phone')
UNION ALL
-- 4. Graph: walk the management chain upwards
SELECT 'graph', (WITH RECURSIVE chain AS (
                   SELECT id, name, manager_id, 0 AS depth FROM employees WHERE id = 6
                   UNION ALL
                   SELECT e.id, e.name, e.manager_id, c.depth + 1
                   FROM employees e JOIN chain c ON e.id = c.manager_id)
                 SELECT string_agg(name, ' -> ' ORDER BY depth) FROM chain);
```

```text
    job    |                         result
-----------+---------------------------------------------------------
 documents | 5
 queue     | 1:send_email
 search    | Laptop Pro 14, Laptop Air 13, Phone X, Phone Lite
 graph     | Tom Becker -> Lucas Martin -> Omar Haddad -> Maya Singh
(4 rows)
```

### Signals that you have outgrown it

Move a workload out of PostgreSQL when you see evidence like this, not because of a blog post:

- **Write throughput**: the primary's CPU or WAL rate is saturated by writes after query
  tuning and batching, and the curve keeps rising (chapter 11).
- **Analytics hurting OLTP**: reports cause latency spikes, replica conflicts or vacuum
  problems, and materialized views cannot keep up (chapter 8).
- **Search quality**: product needs typo tolerance, synonyms, per-field boosting, facets and
  "did you mean" that `tsvector` and `pg_trgm` make painful (chapter 7).
- **Latency floor**: you need consistent sub-millisecond reads at hundreds of thousands per
  second (Redis, chapter 4).
- **Geography**: users on several continents need low-latency writes with strong consistency
  (chapter 10), or data must stay in specific regions.
- **Operational limits**: a single dataset so large that backups, restores and major upgrades
  take longer than your recovery objectives allow.

Each signal points to moving **one workload**, not to replacing PostgreSQL everywhere.

## Comparing the Families

:::eli10 Different kinds of containers
A filing cabinet (relational) keeps everything in labelled folders and can cross-reference
anything. A box of index cards (key-value) is unbeatable when you know the card's name. A
binder of complete forms (documents) keeps each thing together. A huge ledger split across
many shelves (wide-column) can take endless new lines. A string-and-pins board (graph) shows
connections. A spreadsheet with one column per sheet (columnar) adds up a column in a flash.
:::

| Family | Examples | Data model | Best at | Weak at |
|---|---|---|---|---|
| Relational | PostgreSQL, MySQL, SQL Server, Oracle | Tables, rows, joins | Integrity, ad-hoc queries, transactions | Huge write scale-out (without extra tooling) |
| Document | MongoDB, Couchbase, Firestore, DocumentDB | JSON-like documents | Aggregates read and written as a unit, evolving shapes | Many-to-many joins, cross-document constraints |
| Key-value / in-memory | Redis, Valkey, Memcached, DynamoDB (as KV) | Key → value or structure | Sub-ms lookups, counters, sessions, queues | Querying by anything except the key |
| Wide-column | Cassandra, ScyllaDB, Bigtable, HBase | Partitions of sorted rows | Massive write rates, known query patterns, multi-region | Ad-hoc queries, joins, transactions |
| Graph | Neo4j, Amazon Neptune, Memgraph | Nodes and relationships | Multi-hop traversals, path finding | Bulk aggregation, simple CRUD at scale |
| Search | OpenSearch, Elasticsearch, Typesense, Meilisearch | Inverted index over documents | Relevance, fuzzy text, facets | Being the source of truth, transactions |
| Time-series | TimescaleDB, InfluxDB, Prometheus | Timestamped points | Append-heavy metrics, downsampling, retention | Updates, relational queries (except TimescaleDB) |
| Columnar / OLAP | ClickHouse, BigQuery, Snowflake, Redshift, DuckDB | Column-stored tables | Scans and aggregates over billions of rows | Point updates, high-rate single-row writes |
| Vector | pgvector, Pinecone, Qdrant, Weaviate, Milvus | Embeddings + metadata | Similarity search for AI features | Exact queries, transactions (dedicated stores) |
| Distributed SQL | Spanner, CockroachDB, YugabyteDB, TiDB | Tables, sharded and replicated | SQL + strong consistency across nodes and regions | Single-row latency, cost, some features |

How they compare on the questions that usually decide:

| Family | Ad-hoc queries and joins | Multi-record transactions | Default consistency | Horizontal write scaling |
|---|---|---|---|---|
| Relational (single primary) | Excellent | Full ACID | Strong on primary | Manual (sharding, Citus) |
| Document (MongoDB) | Good within collections; `$lookup` | Yes (since 4.0; best kept small) | Strong on primary | Built in (shard key) |
| Key-value (DynamoDB) | Key and index only | Limited (`TransactWriteItems`, up to 100 items) | Eventual reads by default | Automatic |
| Wide-column (Cassandra) | Partition key only | Lightweight transactions per partition | Tunable | Built in, linear |
| Graph (Neo4j) | Excellent for traversals | Full ACID | Strong (cluster: causal) | Limited |
| Columnar (ClickHouse) | Excellent for analytics | Limited | Eventual merges | Built in (sharded clusters) |
| Distributed SQL | Excellent | Full ACID, serializable | Strong | Automatic |

## Managed vs Self-Hosted

| | Managed service | Self-hosted |
|---|---|---|
| Examples | Amazon RDS and Aurora, Cloud SQL and AlloyDB, Azure Database for PostgreSQL, Neon, Supabase, MongoDB Atlas, DynamoDB, ElastiCache, ClickHouse Cloud | VMs or Kubernetes with operators (CloudNativePG, Crunchy PGO, Zalando), bare metal |
| You get | Backups, point-in-time recovery, failover, patching, monitoring out of the box | Full control: any extension, any version, any tuning, lower raw cost |
| You give up | Some control (superuser, extensions, versions), higher price per GB/CPU, egress fees | Your team owns backups, upgrades, failover, security, 3 a.m. pages |
| Best when | The team is small or the database is not your product | You have database specialists, special needs, or very large fleets where savings pay for staff |

Things to check before committing to a managed service:

- **Extensions and versions**: is `pgvector`, PostGIS, `pg_cron` or the new major version
  available? How fast do they ship new PostgreSQL releases?
- **Lock-in**: Aurora, AlloyDB, DynamoDB, Spanner and Cosmos DB have proprietary storage or
  APIs. That can be fine, but plan your exit cost. Plain PostgreSQL or MySQL services are easy
  to leave with `pg_dump` or logical replication.
- **Serverless pricing**: scale-to-zero (Neon, Aurora Serverless v2, DynamoDB on-demand) is
  wonderful for spiky and development workloads and can be expensive for steady high load.
  Watch cold starts and connection limits from serverless functions.
- **Hidden costs**: cross-zone and cross-region data transfer, provisioned IOPS, backup storage
  beyond the free allowance, read replicas, and per-request pricing at high volume.

:::note Licences changed a lot recently
Several popular databases moved away from classic open-source licences: MongoDB uses the SSPL;
Redis switched to source-available licences in 2024 (which led to the BSD-licensed fork Valkey
under the Linux Foundation) and added an AGPLv3 option with Redis 8; Elasticsearch added an
AGPL option in 2024 alongside the community fork OpenSearch; CockroachDB moved to a single
enterprise licence with a free tier for smaller companies. PostgreSQL, MySQL Community,
SQLite, DuckDB, ClickHouse, Cassandra and Valkey remain under permissive or classic open-source
licences. Check the licence if you plan to offer the database as part of a hosted product.
:::

## Scoring Options with a Weighted Decision Matrix

When several options are plausible, write the decision down. A weighted matrix forces the team
to agree on **what matters** before arguing about **which product**. Weights come from the
workload description; scores come from a short spike (a prototype with realistic data) rather
than from marketing pages.

Here is a matrix for an IoT telemetry product (the third case study below):

```sql
-- Weights reflect what matters for THIS product (they sum to 100)
CREATE TABLE criteria (name text PRIMARY KEY, weight int NOT NULL);
INSERT INTO criteria VALUES
  ('flexibility', 25), ('writes', 20), ('operations', 20), ('skills', 15), ('cost', 20);

-- Scores 1 (poor) to 5 (great), agreed by the team after a short spike
CREATE TABLE scores_wide (option text, flex int, writes int, ops int, skills int, cost int);
INSERT INTO scores_wide VALUES
  ('PostgreSQL + TimescaleDB', 5, 3, 4, 5, 4),
  ('ClickHouse',               4, 5, 3, 3, 4),
  ('Cassandra',                2, 5, 2, 1, 3),
  ('DynamoDB',                 2, 5, 5, 2, 2);

-- Unpivot to one row per (option, criterion), then weight and sum
SELECT w.option,
       sum(s.score * c.weight) AS weighted,
       round(sum(s.score * c.weight) / 5.0, 1) AS pct_of_max,
       string_agg(c.name, ', ' ORDER BY c.weight DESC) FILTER (WHERE s.score <= 2)
         AS weak_spots
FROM scores_wide w
CROSS JOIN LATERAL (VALUES ('flexibility', w.flex), ('writes', w.writes),
                           ('operations', w.ops), ('skills', w.skills),
                           ('cost', w.cost)) AS s(criterion, score)
JOIN criteria c ON c.name = s.criterion
GROUP BY w.option
ORDER BY weighted DESC;
```

```text
          option          | weighted | pct_of_max |           weak_spots
--------------------------+----------+------------+---------------------------------
 PostgreSQL + TimescaleDB |      420 |       84.0 |
 ClickHouse               |      385 |       77.0 |
 DynamoDB                 |      320 |       64.0 | flexibility, cost, skills
 Cassandra                |      265 |       53.0 | flexibility, operations, skills
(4 rows)
```

The matrix does not make the decision for you. Its value is in the conversation: if someone
believes Cassandra should win, they must argue for different weights or scores, out loud.
Also look at **weak spots**: an option with a 1 on a criterion that can sink the project (no one
can operate it) may be ruled out regardless of its total.

:::tip Write an architecture decision record
Record the decision in a short ADR: context (the workload description and numbers), options
considered, decision, consequences, and a **revisit trigger** ("re-evaluate when writes exceed
5,000/s or data exceeds 5 TB"). Future you, and the next team, will want to know why.
:::

## Case Studies

Each case follows the same shape: the workload, the choice, and the reasoning, including what
was rejected and why.

### 1. An early-stage B2B SaaS (project management)

- **Workload**: tenants, users, projects, tasks, comments, permissions. Heavy relationships,
  strict permissions, lots of filtering and sorting. 2,000 tenants, 50 GB in three years,
  peaks of a few hundred requests per second.
- **Choice**: PostgreSQL (managed), with `tenant_id` on every table and row-level security.
  Redis added later for sessions and rate limiting.
- **Why**: relational data with integrity needs; a small team that benefits from one database;
  scale far below a single server's limit. `tenant_id` everywhere keeps the door open to Citus
  if a few tenants become huge (chapter 11).
- **Rejected**: MongoDB (many-to-many relationships and permissions would mean manual joins and
  duplicated data); microservices with separate databases (too early).

### 2. A mobile game backend with global spikes

- **Workload**: 5 million daily players, profile and inventory read and written by player id,
  bursts of 50,000 requests per second at event launches, then quiet. Leaderboards per event.
- **Choice**: DynamoDB on-demand with a single-table design keyed by player id (chapter 5),
  global tables in two regions; Redis sorted sets for live leaderboards.
- **Why**: every access is by key; traffic is extremely spiky, so automatic scaling and
  pay-per-request beat provisioning for peaks; no operations team.
- **Rejected**: PostgreSQL would work at average load, but sizing for 50,000 writes per second
  bursts means paying for an idle large primary most of the day. Cassandra: too much
  operational work for the team.
- **Risk**: new query patterns ("players by guild and level") need new indexes or a pipeline
  to an analytics store; design access patterns carefully up front.

### 3. IoT fleet telemetry

- **Workload**: 100,000 devices sending a reading every 10 seconds (10,000 rows per second
  sustained), 30 days of raw data, two years of hourly rollups; dashboards per device and per
  fleet; ad-hoc SQL by engineers.
- **Choice**: PostgreSQL with TimescaleDB (hypertables, compression, continuous aggregates),
  scored highest in the matrix above. ClickHouse is the documented alternative if fleet-wide
  ad-hoc analytics become the main use.
- **Why**: 10,000 inserts per second in batches is well within one server's reach; SQL joins
  with device metadata; the team knows PostgreSQL. Raw data: 10,000 × 86,400 × 30 × ~60 bytes
  ≈ 1.5 TB before compression, much less after.
- **Rejected**: Cassandra handles the writes easily but makes fleet-wide queries and joins hard;
  DynamoDB per-write pricing at 26 billion writes per month is high.

### 4. A marketplace catalogue with search

- **Workload**: 20 million listings, sellers update prices and stock constantly; buyers search
  with typos, filters and facets; listing pages must be fast; orders must never oversell.
- **Choice**: PostgreSQL as the source of truth for listings and orders; OpenSearch for search,
  fed by Debezium CDC; Redis and a CDN for listing pages (chapter 12).
- **Why**: search relevance and faceting at this size is what search engines do best, but they
  are not a system of record. CDC keeps the index within seconds of the database without dual
  writes. Stock checks at checkout go to PostgreSQL inside a transaction.
- **Rejected**: searching in PostgreSQL alone (relevance tuning and facets at 20 million rows
  become painful); making OpenSearch the primary store (no transactions, weaker durability
  guarantees).

### 5. Fraud detection over a transaction graph

- **Workload**: detect rings of accounts sharing devices, cards and addresses, up to 4–6 hops,
  in under 200 ms during checkout; analysts explore connections visually.
- **Choice**: keep transactions in PostgreSQL; maintain a graph of accounts, devices, cards and
  addresses in Neo4j (or Amazon Neptune) fed by CDC; precompute risk features into Redis for
  the checkout path.
- **Why**: variable-depth traversals across hubs explode in recursive SQL as data grows; graph
  databases follow relationships by pointer, and analysts benefit from graph tooling
  (chapter 6). The checkout path reads precomputed features so it never waits on deep queries.
- **Rejected**: doing everything in recursive CTEs (fine for 2 hops on modest data, slow for
  6 hops across high-degree nodes).

### 6. A global payments ledger

- **Workload**: double-entry ledger, balances must never be wrong, every write audited, users
  on three continents, regulators require data in specific regions, 3,000 transfers per second
  at peak.
- **Choice**: a distributed SQL database (CockroachDB or Spanner) with regional tables, or
  PostgreSQL per region with each account homed in one region, plus an append-only entries
  table. Some teams use a purpose-built ledger database such as TigerBeetle for the hot path.
- **Why**: correctness first: serializable transactions, no lost writes on failover
  (consensus replication), and per-row region pinning for residency. The latency cost of
  consensus is acceptable for payments.
- **Rejected**: eventually consistent stores (a double spend is unacceptable); single-region
  PostgreSQL with async cross-region replicas (possible data loss on regional failure, though
  it is a valid choice with a clear RPO and simpler operations).

### 7. An AI support assistant (retrieval-augmented generation)

- **Workload**: 2 million help-center chunks with embeddings (1,536 dimensions), tenant
  filtering, hybrid keyword + vector search, 50 queries per second.
- **Choice**: `pgvector` with HNSW indexes in the existing PostgreSQL, combined with full-text
  search for hybrid ranking (chapter 7).
- **Why**: 2 million vectors × 1,536 × 4 bytes ≈ 12 GB, which fits on one server with room for
  the index; filtering by tenant and permissions is plain SQL in the same transaction; no new
  system to secure.
- **Revisit trigger**: hundreds of millions of vectors, very high query rates, or features like
  built-in multi-vector search, where a dedicated store (Qdrant, Weaviate, Milvus, Pinecone)
  earns its place.

### 8. A content-heavy publishing site

- **Workload**: articles, authors, tags; 99.9% reads; traffic spikes 20× when a story goes
  viral; editors need drafts and revisions.
- **Choice**: PostgreSQL (or the CMS's default database) behind aggressive CDN caching with
  purge on publish.
- **Why**: the database is not the bottleneck; caching is the architecture. A viral spike hits
  the CDN, not the database. Revisions fit a relational history table (Volume 2, chapter 8).
- **Rejected**: changing databases to "handle scale" that the CDN already absorbs.

| Case | Main store | Supporting stores | Deciding factor |
|---|---|---|---|
| B2B SaaS | PostgreSQL | Redis later | Relational integrity, small team |
| Mobile game | DynamoDB | Redis | Key access, extreme spikes, no ops team |
| IoT telemetry | PostgreSQL + TimescaleDB | (ClickHouse later) | SQL + time series at moderate scale |
| Marketplace | PostgreSQL | OpenSearch, Redis, CDN | Search relevance without losing a source of truth |
| Fraud graph | PostgreSQL | Neo4j, Redis | Deep traversals off the hot path |
| Payments ledger | CockroachDB or Spanner | Warehouse | Strong consistency across regions |
| AI assistant | PostgreSQL + pgvector | none | Vectors fit; filters and security in SQL |
| Publishing | PostgreSQL | CDN | Caching, not the database, absorbs load |

:::warning Anti-patterns in choosing databases
- **Résumé-driven design**: picking a technology because it is exciting to learn.
- **Benchmark shopping**: vendor benchmarks measure the vendor's best case, not your workload.
- **Planning for imaginary scale**: designing for 1 million writes per second when you have
  100 users trades certain complexity today for uncertain scale later.
- **A different database per microservice "because we can"**: each one multiplies operations.
- **Ignoring the people**: a database nobody on the team can debug at 3 a.m. is a liability.
:::

## Practice

:::question Q1. Which two of the seven questions most often decide the database family, and which two decide the product?
**Answer:** Access patterns and consistency/transaction needs usually decide the family
(relational, key-value, columnar …). Team skills/ecosystem and cost/operations usually decide
the specific product and whether it is managed.
:::

:::question Q2. An app writes 5 million events per day. What is the average write rate, and why is the average not enough?
**Answer:** 5,000,000 ÷ 86,400 ≈ 58 writes per second. Traffic is not flat: daily cycles,
campaigns and bursts can be 5–10× the average or more, so capacity must be planned for the
peak, not the mean.
:::

:::question Q3. Name three signals that a workload should move out of PostgreSQL.
**Answer:** Any three of: writes saturating the primary after tuning; analytics queries hurting
OLTP latency or vacuum; search relevance needs beyond tsvector/pg_trgm; sub-millisecond latency
at very high request rates; multi-region strong-consistency writes or residency rules; backups
and upgrades taking longer than recovery objectives allow.
:::

:::question Q4. What does this query return?
```sql
SELECT round(2e6 * 1536 * 4 / 1024 ^ 3) AS vector_gib;
```

**Answer:** The raw size of 2 million 1,536-dimension float32 embeddings, in GiB:

```text
 vector_gib
------------
         11
(1 row)
```
:::

:::question Q5. Why should the search engine in the marketplace case not be the source of truth?
**Answer:** Search engines are built for relevance and fast retrieval, not for transactions,
constraints or the strongest durability guarantees. Keeping truth in PostgreSQL and feeding the
index by CDC means the index can always be rebuilt, and correctness-critical operations
(checkout, stock) never depend on it.
:::

:::question Q6. What is a revisit trigger in an architecture decision record?
**Answer:** A measurable condition under which the team agrees to re-evaluate the decision, such
as "writes exceed 5,000 per second" or "the vector count passes 100 million". It prevents both
premature migration and forgetting to revisit.
:::

:::question Q7. When is DynamoDB on-demand a better fit than a provisioned PostgreSQL server, even at moderate average load?
**Answer:** When every access is by key and traffic is extremely spiky or unpredictable:
on-demand scales instantly and bills per request, while a PostgreSQL server must be sized (and
paid for) for the peak all day. It also fits teams without database operations staff.
:::

:::question Q8. What is the main risk of choosing a managed service with proprietary storage or APIs?
**Answer:** Lock-in: leaving later may require rewriting data access code and a complex data
migration, and you depend on the vendor's pricing and roadmap. It can still be the right
choice, but the exit cost should be known and accepted.
:::

:::exercise Workload profile for a ride-sharing app
A ride-sharing startup expects 500,000 rides per day at launch, 10 location pings per minute
from each active driver (20,000 drivers active at peak), trip history kept forever, and a
"drivers near me" query on every ride request. Estimate the key numbers with SQL and propose a
data design.

**Solution**

```sql
SELECT round(5e5 / 86400 * 5)          AS peak_rides_per_sec,          -- peak 5x
       round(20000 * 10 / 60.0)        AS location_pings_per_sec,
       round(5e5 * 365 * 2048 / 1e12, 2) AS ride_tb_per_year;          -- 2 KB per ride
```

```text
 peak_rides_per_sec | location_pings_per_sec | ride_tb_per_year
--------------------+------------------------+------------------
                 29 |                   3333 |             0.37
(1 row)
```

About 29 ride requests per second at peak, over 3,300 location pings per second, and under
0.4 TB of ride data per year. Design: rides, payments and users in PostgreSQL (transactions,
history, ~29 writes per second is trivial). Live driver locations are hot, overwritten every
few seconds and only the latest matters: keep them in Redis with geospatial commands
(`GEOADD`, `GEOSEARCH`) with a short TTL per driver, or in PostgreSQL with PostGIS if the team
prefers one system (3,300 small updates per second is feasible but churns the table; an
unlogged table helps). Raw ping history goes to cheap storage (Kafka → object storage or a
time-series table) for analytics.
:::

:::exercise Score two options for a notification service
A team must choose between PostgreSQL and Cassandra for an in-app notification inbox: 30
million users, each with up to 1,000 notifications kept for 90 days; reads are "latest 20 for a
user"; writes peak at 20,000 per second during campaigns; the team knows PostgreSQL well.
Build a weighted matrix with criteria and weights you can justify, and compute the result.

**Solution**

```sql
CREATE TABLE criteria (name text PRIMARY KEY, weight int);
INSERT INTO criteria VALUES
  ('write peaks', 30), ('read pattern fit', 20), ('team skills', 25), ('operations', 25);
CREATE TABLE scores (option text, criterion text, score int);
INSERT INTO scores VALUES
  ('PostgreSQL', 'write peaks', 3),      ('Cassandra', 'write peaks', 5),
  ('PostgreSQL', 'read pattern fit', 4), ('Cassandra', 'read pattern fit', 5),
  ('PostgreSQL', 'team skills', 5),      ('Cassandra', 'team skills', 2),
  ('PostgreSQL', 'operations', 4),       ('Cassandra', 'operations', 2);

SELECT option, sum(score * weight) AS weighted
FROM scores JOIN criteria ON criteria.name = scores.criterion
GROUP BY option ORDER BY weighted DESC;
```

```text
   option   | weighted
------------+----------
 PostgreSQL |      395
 Cassandra  |      350
(2 rows)
```

PostgreSQL wins narrowly because of team skills and operations, but the write-peak score is
its weak spot. Mitigations to validate in a spike: partition the notifications table by day (so
90-day retention is `DROP` of old partitions), batch campaign inserts through a queue to smooth
the 20,000 per second peak, and index `(user_id, created_at DESC)`. Revisit trigger: sustained
writes above what the primary can absorb after batching. If the team had Cassandra experience,
the scores would flip, and a partition key of `user_id` with clustering by time is a textbook
Cassandra model.
:::

:::exercise Write an ADR for analytics
The shop's managers want dashboards over two years of orders, page views (30 million per day)
and marketing data. Today reports run on the PostgreSQL primary and slow down checkout. Write a
short architecture decision record: context with numbers, options, decision, consequences and a
revisit trigger.

**Solution**

- **Context**: 30 M page views/day ≈ 350/s average, ~10 GB/day raw JSON; orders are small
  (MBs per day). Reports scan months of data and currently cause checkout latency spikes and
  long-running snapshots on the primary.
- **Options**: (a) read replica + materialized views; (b) ClickHouse fed by Kafka and Debezium;
  (c) a managed warehouse (BigQuery or Snowflake) fed by a managed CDC connector; (d) nightly
  Parquet export + DuckDB.
- **Decision**: (c) a managed warehouse with a managed connector for orders and direct event
  ingestion for page views, modelled with dbt into a star schema (chapter 8). Reason: no
  operations staff for Kafka/ClickHouse; freshness of 15 minutes is acceptable; analysts already
  know SQL.
- **Consequences**: new monthly cost (budget per TB scanned; partition and cluster tables);
  analytics definitions move into version-controlled dbt models; reports are removed from the
  primary, which gets a read-only role audit.
- **Revisit trigger**: if dashboards need data less than one minute old, or warehouse cost
  exceeds the budget for two consecutive months, evaluate ClickHouse.
:::

:::remember
- Describe the workload first: data shape, access patterns, consistency, scale, latency and
  geography, team, cost and operations. Then pick a family, then a product.
- Do back-of-the-envelope maths: per-day volumes divided by 86,400, times a peak factor;
  storage = rows × bytes × retention × overhead × replicas.
- PostgreSQL covers documents, queues, search, vectors, time series and graphs well enough for
  most products. Move a workload out on measured signals, one workload at a time.
- Each family has a sweet spot and a weak spot; search engines and caches are never the source
  of truth.
- Managed services trade control and money for less operational risk; check extensions, lock-in,
  hidden costs and licences.
- Use a weighted matrix to make trade-offs explicit, and record the decision in an ADR with a
  revisit trigger.
:::
