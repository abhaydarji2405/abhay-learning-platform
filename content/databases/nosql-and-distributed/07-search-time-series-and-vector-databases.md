# Search, Time-Series and Vector Databases

:::goals
- Build an inverted index by hand and explain analyzers, tokenizers and BM25 relevance
- Write Elasticsearch/OpenSearch mappings and bool queries, and keep a search index in sync with a primary database
- Compare PostgreSQL full-text search with a dedicated search engine
- Store and query time-series data with time buckets, rollups, BRIN indexes and partition-based retention
- Explain TimescaleDB hypertables, continuous aggregates and InfluxDB's data model
- Compute cosine, dot-product and Euclidean similarity, and explain HNSW and IVFFlat indexes
- Use pgvector, combine keyword and vector results with hybrid search, and design a RAG retrieval pipeline
:::

## Three Specialists

This chapter covers three families that each answer one kind of question extremely well:

| Family | The question | Examples |
|---|---|---|
| Search engines | "Which documents best match these words?" | Elasticsearch, OpenSearch, Solr, Meilisearch, Typesense |
| Time-series databases | "What happened over time, and how did it trend?" | TimescaleDB, InfluxDB, Prometheus, ClickHouse |
| Vector databases | "What is most similar in meaning to this?" | pgvector, Qdrant, Pinecone, Weaviate, Milvus |

All three are often **derived stores**: copies of data from a primary database, shaped for one
type of query (Chapter 1). And PostgreSQL can do a respectable version of all three, which is why
each section ends with "when to move beyond PostgreSQL".

## Search Engines

:::eli10 The index at the back of a book
To find every page that mentions "volcano" in a science book, you don't read all 400 pages. You
flip to the index at the back: "volcano: pages 12, 87, 203". The index was built once by someone
who read the whole book and wrote down every important word and where it appears. A search engine
builds that index for millions of documents, then also decides which pages are the **best**
matches.
:::

### The inverted index

A normal table maps a document to its words. An **inverted index** maps each word (a **term**) to
the list of documents containing it (a **posting list**), often with positions and counts. A
query looks up each term's posting list and combines them: intersection for AND, union for OR.

This small JavaScript version builds an inverted index over product descriptions and answers an
AND query:

```js
const docs = {
  1: "Wireless noise-cancelling headphones with long battery life",
  2: "Wireless mouse with silent clicks",
  3: "Bluetooth speaker, waterproof, long battery",
  4: "Mechanical keyboard with USB-C cable",
};
const STOP = new Set(["with", "and", "the", "a"]);
const analyze = (text) =>
  text.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t && !STOP.has(t));

const index = new Map();                    // term -> Set of doc ids
for (const [id, text] of Object.entries(docs)) {
  for (const term of analyze(text)) {
    if (!index.has(term)) index.set(term, new Set());
    index.get(term).add(Number(id));
  }
}

function search(query) {
  const lists = analyze(query).map((t) => index.get(t) ?? new Set());
  return [...lists.reduce((acc, s) => new Set([...acc].filter((id) => s.has(id))))];
}

console.log("wireless ->", [...index.get("wireless")]);
console.log("battery  ->", [...index.get("battery")]);
console.log('search "long battery":', search("long battery"));
console.log('search "Wireless MOUSE":', search("Wireless MOUSE"));
```

```text
wireless -> [ 1, 2 ]
battery  -> [ 1, 3 ]
search "long battery": [ 1, 3 ]
search "Wireless MOUSE": [ 2 ]
```

Notice `analyze`: it lowercases, splits on non-letters and drops stop words, and it runs on both
the documents (at index time) and the query (at search time). That is the most important idea in
search: **the same analysis must be applied to both sides**, or "MOUSE" would never match "mouse".

### Analyzers

An **analyzer** turns text into terms in three steps:

1. **Character filters**: strip HTML, map characters (`&` to `and`).
2. **Tokenizer**: split into tokens (on whitespace and punctuation, or language-aware rules).
3. **Token filters**: lowercase, remove stop words, **stem** (`running`, `runs` → `run`), fold
   accents (`café` → `cafe`), add **synonyms** (`tv` ↔ `television`), build **edge n-grams** for
   search-as-you-type (`hea`, `head`, `headp`…).

Choosing analyzers is most of the work of good search: stemming improves recall but can merge
unrelated words, synonyms need care per language, and autocomplete needs its own n-gram field.

### Relevance: TF-IDF and BM25

Finding matching documents is half the job; ranking them is the other half. The classic intuition:

- **Term frequency (TF)**: a document that mentions "battery" three times is probably more about
  batteries than one that mentions it once, with diminishing returns.
- **Inverse document frequency (IDF)**: rare terms matter more. "waterproof" in a query is more
  telling than "with".
- **Length normalisation**: a match in a short title means more than a match in a 5,000-word page.

**BM25** combines these and is the default ranking function in Elasticsearch, OpenSearch, Lucene
and most search engines. For each query term:

```text
score(term, doc) = IDF(term) * tf * (k1 + 1) / (tf + k1 * (1 - b + b * docLen / avgDocLen))
IDF(term)        = ln(1 + (N - n + 0.5) / (n + 0.5))      N = docs, n = docs containing term
defaults: k1 = 1.2 (TF saturation), b = 0.75 (length normalisation)
```

The document's score is the sum over the query terms. Here it is, ranking the four products for
"wireless battery":

```js
const docs = {
  1: "wireless noise cancelling headphones long battery life",
  2: "wireless mouse silent clicks",
  3: "bluetooth speaker waterproof long battery",
  4: "mechanical keyboard usb c cable",
};
const tokens = Object.fromEntries(
  Object.entries(docs).map(([id, t]) => [id, t.split(" ")]));
const N = Object.keys(tokens).length;
const avgLen = Object.values(tokens).reduce((s, t) => s + t.length, 0) / N;
const k1 = 1.2, b = 0.75;

function bm25(query) {
  const scores = [];
  for (const [id, terms] of Object.entries(tokens)) {
    let score = 0;
    for (const q of query.split(" ")) {
      const n = Object.values(tokens).filter((t) => t.includes(q)).length;
      const tf = terms.filter((t) => t === q).length;
      if (!tf) continue;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      score += idf * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * terms.length / avgLen));
    }
    if (score > 0) scores.push({ id: Number(id), score: Number(score.toFixed(3)) });
  }
  return scores.sort((x, y) => y.score - x.score);
}
console.log(bm25("wireless battery"));
console.log(bm25("waterproof"));
```

```text
[
  { id: 1, score: 1.22 },
  { id: 2, score: 0.768 },
  { id: 3, score: 0.707 }
]
[ { id: 3, score: 1.228 } ]
```

Document 1 matches both words and wins. Documents 2 and 3 each match one word; the shorter
document scores higher for an equally rare word.

### Elasticsearch and OpenSearch basics

**Elasticsearch** and **OpenSearch** are distributed search engines built on Apache Lucene, with
a JSON REST API. OpenSearch is the Apache-2.0-licensed fork created in 2021 after Elasticsearch's
license change (Elasticsearch later added the AGPL as an option); the two still share most core
concepts and query syntax.

- An **index** holds JSON **documents**; it is split into **shards** (each a Lucene index) with
  **replica** copies, spread over the cluster nodes.
- A **mapping** declares field types. The key distinction: **`text`** fields are analyzed for
  full-text search; **`keyword`** fields are stored as exact values for filtering, sorting and
  aggregations.
- Search is **near real-time**: new documents become searchable after a **refresh**, every second
  by default.

```json
PUT /products
{
  "settings": { "number_of_shards": 1, "number_of_replicas": 1 },
  "mappings": {
    "properties": {
      "name":     { "type": "text", "analyzer": "english",
                    "fields": { "raw": { "type": "keyword" } } },
      "category": { "type": "keyword" },
      "price":    { "type": "scaled_float", "scaling_factor": 100 },
      "inStock":  { "type": "boolean" },
      "addedOn":  { "type": "date" }
    }
  }
}
```

(The `PUT /products` line is the HTTP method and path; the body is JSON.) The `name.raw`
sub-field keeps an exact copy for sorting while `name` is analyzed for search. A typical query
combines relevance with filters in a **`bool`** query:

```json
GET /products/_search
{
  "query": {
    "bool": {
      "must": [
        { "match": { "name": { "query": "wireless headphones", "fuzziness": "AUTO" } } }
      ],
      "filter":   [ { "term": { "inStock": true } },
                    { "range": { "price": { "lte": 300 } } } ],
      "should":   [ { "term": { "category": "Audio" } } ],
      "must_not": [ { "term": { "category": "Refurbished" } } ]
    }
  },
  "aggs": { "by_category": { "terms": { "field": "category" } } },
  "size": 10
}
```

| Clause | Must match? | Affects score? |
|---|---|---|
| `must` | Yes | Yes |
| `filter` | Yes | No (and results are cacheable) |
| `should` | No (boosts matches) | Yes |
| `must_not` | Must **not** match | No |

An illustrative, shortened response:

```text
{
  "hits": {
    "total": { "value": 2, "relation": "eq" },
    "hits": [
      { "_id": "8", "_score": 3.71,
        "_source": { "name": "Noise-Cancelling Headphones", ... } },
      { "_id": "6", "_score": 1.12, "_source": { "name": "Wireless Mouse", ... } }
    ]
  },
  "aggregations": {
    "by_category": { "buckets": [ { "key": "Audio", "doc_count": 1 },
                                  { "key": "Accessories", "doc_count": 1 } ] }
  }
}
```

The `aggs` part returns **facet counts** in the same request: the "Audio (1), Accessories (1)"
filters you see beside search results. `fuzziness: "AUTO"` tolerates typos ("hedphones").

### Full-text search in PostgreSQL

PostgreSQL's full-text search (Volume 3, Chapter 9) is a real inverted index: a `tsvector` is the
analyzed document, a `tsquery` is the analyzed query, and a GIN index maps lexemes to rows.

```sql
SELECT name,
       to_tsvector('english', name) AS terms,
       round(ts_rank(to_tsvector('english', name), q)::numeric, 3) AS rank
FROM products, websearch_to_tsquery('english', 'wireless OR cable') AS q
WHERE to_tsvector('english', name) @@ q
ORDER BY rank DESC, name;
```

```text
      name      |              terms               | rank
----------------+----------------------------------+-------
 USB-C Cable    | 'c':3 'cabl':4 'usb':2 'usb-c':1 | 0.030
 Wireless Mouse | 'mous':2 'wireless':1            | 0.030
(2 rows)
```

You can even look inside the idea of an inverted index with plain SQL: split every product name
into lowercase terms and aggregate the product ids per term. Each row is a posting list:

```sql
SELECT term, array_agg(DISTINCT id ORDER BY id) AS posting_list
FROM products, regexp_split_to_table(lower(name), '[^a-z0-9]+') AS term
WHERE term <> ''
GROUP BY term
HAVING count(DISTINCT id) > 1
ORDER BY term;
```

```text
  term  | posting_list
--------+--------------
 laptop | {1,2}
 phone  | {3,4}
 the    | {11,13}
(3 rows)
```

Only terms shared by two or more products are shown. Without stop-word removal, even "the" gets a
posting list, which is why analyzers drop such words. Typo tolerance comes from `pg_trgm`: similarity on character trigrams finds "hedphones":

```sql
CREATE EXTENSION IF NOT EXISTS pg_trgm;
SELECT name, round(word_similarity('hedphones', name)::numeric, 2) AS score
FROM products
WHERE 'hedphones' <% name
ORDER BY score DESC;
```

```text
            name             | score
-----------------------------+-------
 Noise-Cancelling Headphones |  0.62
(1 row)
```

| Need | PostgreSQL FTS + pg_trgm | Dedicated search engine |
|---|---|---|
| Keyword search with stemming, ranking | Yes | Yes |
| Typo tolerance, autocomplete | Workable (`pg_trgm`, prefix queries) | Built in, tunable |
| BM25 relevance tuning, boosting, synonyms per field | Limited (`ts_rank` is not BM25) | Rich |
| Facet counts on large result sets | Slow-ish (`GROUP BY` over matches) | Fast aggregations |
| Transactional consistency with your data | Yes, same transaction | No, eventually consistent copy |
| Scale | Millions of docs on one node | Billions across a cluster |
| Operations | Nothing new | Another cluster to run |

:::note BM25 inside PostgreSQL
Extensions such as ParadeDB's `pg_search` and VectorChord's BM25 bring Lucene-style BM25 ranking
into PostgreSQL. They are worth evaluating when FTS ranking is the main gap and you want to avoid
running a separate search cluster.
:::

### Keeping a search index in sync

The search index is a **copy**. The primary database stays the source of truth, and the copy must
follow it reliably.

```mermaid
flowchart LR
  APP["App"] -->|"write, plus outbox row, one transaction"| PG["PostgreSQL"]
  PG -->|"WAL via Debezium or outbox poller"| K["Kafka or queue"]
  K -->|"index or delete document"| IDX["Indexer worker"]
  IDX -->|"bulk API"| ES["OpenSearch"]
  APP -->|"search queries"| ES
  APP -->|"load full record by id"| PG
```

- **Never dual-write** from request handlers (Chapter 1). Use change data capture (Debezium reads
  PostgreSQL's WAL through logical replication) or a transactional outbox (Chapter 10).
- **Make indexing idempotent** and order-safe: index by primary key, and use the row's version or
  `updated_at` as an external version so an old event arriving late can't overwrite newer data.
- **Reindex without downtime** using an alias: build `products_v2` in the background, then
  atomically point the `products` alias from `products_v1` to `products_v2`.
- **Denormalize** into the search document what you search and filter on (category name, brand,
  average rating), because search engines don't join.
- **Show truth on the detail page**: search results may be a second old; the product page and
  checkout read price and stock from the primary database.

## Time-Series Databases

:::eli10 A weather diary
Imagine writing down the temperature outside every ten seconds, all year. You never go back and
change old entries; you only add new ones at the end. Nobody wants to read every entry; they ask
"what was the average each hour yesterday?" or "how hot did it get last week?". And after a year,
you might throw away the ten-second entries and keep only daily averages. That diary is
time-series data.
:::

**Time-series data** is a sequence of measurements with timestamps: server metrics, IoT sensor
readings, stock prices, app events, energy usage. It has a distinctive shape:

- **Append-mostly**: new rows arrive in time order; old rows are rarely updated.
- **High volume**: thousands to millions of points per second.
- **Range queries and aggregates**: "the last hour", "per 5 minutes", "max per day".
- **Recent data is hot**: queries mostly touch the last hours or days.
- **Retention**: raw data is kept for a while, then downsampled or deleted.

Time-series databases exploit this with time partitioning, columnar compression (timestamps and
slowly changing values compress extremely well), built-in time bucketing, rollups and automatic
retention.

### Time-series in plain PostgreSQL

You can go a long way with features you already know. This generates 14 days of CPU samples for
three hosts every 10 seconds (120,960 rows), compares a B-tree with a **BRIN** index on time
(Volume 3, Chapter 4), and downsamples a two-hour window into hourly buckets with `date_bin`:

```sql
-- db: empty
CREATE TABLE metrics AS
SELECT timestamptz '2025-06-01 00:00+00' + make_interval(secs => g * 10) AS at,
       'host-' || (g % 3 + 1) AS host,
       round((35 + 30 * sin(g / 500.0) + (g % 3) * 8 + (g % 7))::numeric, 1) AS cpu
FROM generate_series(0, 120959) AS g;
CREATE INDEX metrics_at_btree ON metrics (at);
CREATE INDEX metrics_at_brin  ON metrics USING brin (at);

SELECT indexrelname AS index, pg_size_pretty(pg_relation_size(indexrelid)) AS size
FROM pg_stat_user_indexes WHERE relname = 'metrics' ORDER BY 1;

SELECT date_bin('1 hour', at, timestamptz '2025-06-01') AS hour, host,
       round(avg(cpu), 1) AS avg_cpu, max(cpu) AS max_cpu, count(*) AS samples
FROM metrics
WHERE at >= '2025-06-03 09:00+00' AND at < '2025-06-03 11:00+00'
GROUP BY 1, 2
ORDER BY 1, 2;
```

```text
      index       |  size
------------------+---------
 metrics_at_brin  | 24 kB
 metrics_at_btree | 2680 kB
(2 rows)

          hour          |  host  | avg_cpu | max_cpu | samples
------------------------+--------+---------+---------+---------
 2025-06-03 09:00:00+00 | host-1 |    22.5 |    34.9 |     120
 2025-06-03 09:00:00+00 | host-2 |    30.5 |    42.5 |     120
 2025-06-03 09:00:00+00 | host-3 |    38.4 |    50.1 |     120
 2025-06-03 10:00:00+00 | host-1 |     9.9 |    17.1 |     120
 2025-06-03 10:00:00+00 | host-2 |    17.9 |    24.9 |     120
 2025-06-03 10:00:00+00 | host-3 |    25.9 |    32.6 |     120
(6 rows)
```

The BRIN index is about a hundred times smaller than the B-tree because it stores only the min and
max timestamp per block range, which works perfectly when rows arrive in time order. Each hourly
bucket summarises 120 raw samples (one host's sample every 30 seconds in this generated data).

**Rollups** store those summaries permanently so dashboards never scan raw data:

```sql
-- db: empty
CREATE TABLE metrics AS
SELECT timestamptz '2025-06-01 00:00+00' + make_interval(secs => g * 10) AS at,
       'host-' || (g % 3 + 1) AS host,
       round((35 + 30 * sin(g / 500.0) + (g % 3) * 8 + (g % 7))::numeric, 1) AS cpu
FROM generate_series(0, 120959) AS g;

CREATE TABLE metrics_daily (
  day date, host text, avg_cpu numeric, p95_cpu numeric, samples int,
  PRIMARY KEY (day, host)
);
INSERT INTO metrics_daily
SELECT at::date, host, round(avg(cpu), 1),
       percentile_cont(0.95) WITHIN GROUP (ORDER BY cpu), count(*)
FROM metrics
GROUP BY 1, 2;

SELECT count(*) AS raw_rows, (SELECT count(*) FROM metrics_daily) AS rollup_rows
FROM metrics;
SELECT * FROM metrics_daily WHERE host = 'host-2' ORDER BY day LIMIT 3;
```

```text
 raw_rows | rollup_rows
----------+-------------
   120960 |          42
(1 row)

    day     |  host  | avg_cpu | p95_cpu | samples
------------+--------+---------+---------+---------
 2025-06-01 | host-2 |    47.7 |    76.2 |    2880
 2025-06-02 | host-2 |    47.7 |    76.2 |    2880
 2025-06-03 | host-2 |    44.3 |    75.9 |    2880
(3 rows)
```

**Retention** with partitioning: partition by time range, and drop whole partitions when they age
out. Dropping a partition is instant and leaves no dead rows to vacuum, unlike
`DELETE … WHERE at < …` (Volume 3, Chapter 11):

```sql
-- db: empty
CREATE TABLE events (at timestamptz NOT NULL, kind text) PARTITION BY RANGE (at);
CREATE TABLE events_2025_06_01 PARTITION OF events
  FOR VALUES FROM ('2025-06-01') TO ('2025-06-02');
CREATE TABLE events_2025_06_02 PARTITION OF events
  FOR VALUES FROM ('2025-06-02') TO ('2025-06-03');
CREATE TABLE events_2025_06_03 PARTITION OF events
  FOR VALUES FROM ('2025-06-03') TO ('2025-06-04');
INSERT INTO events
SELECT timestamptz '2025-06-01 00:00+00' + make_interval(mins => g), 'click'
FROM generate_series(0, 3 * 1440 - 1) AS g;

-- Retention: keep two days
DROP TABLE events_2025_06_01;
SELECT tableoid::regclass AS partition, count(*) FROM events GROUP BY 1 ORDER BY 1;
```

```text
     partition     | count
-------------------+-------
 events_2025_06_02 |  1440
 events_2025_06_03 |  1440
(2 rows)
```

### TimescaleDB

**TimescaleDB** is a PostgreSQL extension (from the company now called TigerData) that automates
all of the above. You keep SQL, joins and your existing tools.

```pgsql
CREATE EXTENSION IF NOT EXISTS timescaledb;

CREATE TABLE metrics (at timestamptz NOT NULL, host text NOT NULL, cpu double precision);
-- A hypertable: automatically partitioned into time "chunks"
SELECT create_hypertable('metrics', by_range('at', INTERVAL '1 day'));

-- time_bucket: like date_bin, with extras such as time zones and gap filling
SELECT time_bucket('5 minutes', at) AS bucket, host, avg(cpu)
FROM metrics
WHERE at > now() - INTERVAL '1 hour'
GROUP BY bucket, host
ORDER BY bucket;

-- Continuous aggregate: an incrementally refreshed materialized view of hourly rollups
CREATE MATERIALIZED VIEW metrics_hourly WITH (timescaledb.continuous) AS
SELECT time_bucket('1 hour', at) AS hour, host, avg(cpu) AS avg_cpu, max(cpu) AS max_cpu
FROM metrics GROUP BY hour, host;

SELECT add_continuous_aggregate_policy('metrics_hourly',
  start_offset => INTERVAL '3 hours', end_offset => INTERVAL '1 hour',
  schedule_interval => INTERVAL '30 minutes');

-- Compress chunks older than 7 days into columnar form; drop raw data after 90 days
ALTER TABLE metrics SET (timescaledb.compress, timescaledb.compress_segmentby = 'host');
SELECT add_compression_policy('metrics', INTERVAL '7 days');
SELECT add_retention_policy('metrics', INTERVAL '90 days');
```

Continuous aggregates refresh only the time ranges that changed, so hourly dashboards stay fast
without recomputing history. Compressed (columnstore) chunks commonly shrink data by 90% or more.
Recent TimescaleDB releases describe compression as the "columnstore", with equivalent
`add_columnstore_policy` functions; the older names still work.

### InfluxDB and Prometheus concepts

**InfluxDB** is a purpose-built time-series database. Its data model:

- **Measurement**: like a table (`cpu`).
- **Tags**: indexed string metadata used to filter and group (`host=web-1,region=eu`).
- **Fields**: the measured values, not indexed (`usage=42.5`).
- **Timestamp**.

Data is written in **line protocol**:

```text
cpu,host=web-1,region=eu usage=42.5,temp=61 1748772000000000000
cpu,host=web-2,region=eu usage=17.0,temp=55 1748772000000000000
```

InfluxDB 3 (generally available in 2025) is rebuilt on Apache Arrow, DataFusion and Parquet, and
supports SQL queries alongside InfluxQL.

**Prometheus** is the standard for infrastructure and application **metrics**: it **pulls**
(scrapes) metrics from your services every few seconds, stores them as time series identified by a
metric name and labels (`http_requests_total{method="GET",status="500"}`), and queries them with
**PromQL**, for example `rate(http_requests_total{status="500"}[5m])` for the per-second error rate
over five minutes. It powers alerting and Grafana dashboards.

:::warning Cardinality is the time-series killer
Every unique combination of tags or labels is a separate series with its own index entries. Tags
such as `host` (hundreds of values) are fine. Putting `userId`, `requestId` or a full URL with ids
into tags creates millions of series, and memory and index size explode. Keep high-cardinality
values in fields (or in logs and traces), not in tags or labels.
:::

| Choose | When |
|---|---|
| PostgreSQL + partitioning + BRIN | Moderate volume, time-series next to relational data |
| TimescaleDB | Large volume, want SQL and joins, automatic rollups, compression, retention |
| Prometheus | Infrastructure and service metrics with alerting |
| InfluxDB | Dedicated metrics/IoT platform, high ingest, simple data model |
| ClickHouse | Huge event volumes and analytics over them (Chapter 8) |

## Vector Databases

:::eli10 A map of meanings
Imagine a giant map where every word, sentence or picture has its own spot, and things that mean
similar things are placed close together: "puppy" is right next to "dog", near "kitten", and far
from "tax return". To find things similar to "my dog won't stop barking", you put a pin where that
sentence belongs and look at what's nearby. A vector database stores those map positions and is
very fast at "what's nearby?".
:::

### Embeddings

An **embedding** is a list of numbers (a **vector**) produced by a machine-learning model, such
that items with similar meaning get vectors that point in similar directions. Text embedding
models output vectors with hundreds or thousands of dimensions (384, 768, 1024, 1536 and 3072 are
common). Images, audio and products can be embedded too.

Embeddings power **semantic search** ("cheap laptop for students" finds "budget notebook"),
recommendations ("similar products"), deduplication, clustering, and **retrieval-augmented
generation** (RAG) for AI assistants.

### Measuring similarity

Three measures are used, and you must use the one your embedding model was trained for:

| Measure | Formula (a, b vectors) | Meaning | pgvector operator |
|---|---|---|---|
| Euclidean (L2) distance | sqrt(Σ (aᵢ - bᵢ)²) | Straight-line distance; smaller = closer | `<->` |
| Dot product | Σ aᵢ·bᵢ | Larger = more similar (depends on length too) | `<#>` (negative inner product) |
| Cosine similarity | a·b / (‖a‖·‖b‖) | Angle only, from -1 to 1; larger = more similar | `<=>` is cosine **distance** = 1 - similarity |

If vectors are **normalised** to length 1 (many models do this), cosine similarity equals the dot
product, and ranking by L2 distance gives the same order too.

You can compute cosine similarity in plain SQL with `unnest` over two arrays. These toy products
have 4-dimensional "embeddings" whose dimensions loosely mean *tech*, *audio*, *books*, *kitchen*
(real embeddings have no human-readable dimensions):

```sql
-- db: empty
CREATE TABLE items (id int PRIMARY KEY, name text, emb float8[]);
INSERT INTO items VALUES
  (1, 'Noise-Cancelling Headphones', '{0.7, 0.9, 0.0, 0.0}'),
  (2, 'Bluetooth Speaker',           '{0.6, 0.8, 0.0, 0.1}'),
  (3, 'Laptop Pro 14',               '{1.0, 0.2, 0.1, 0.0}'),
  (4, 'Learning SQL Step by Step',   '{0.3, 0.0, 1.0, 0.0}'),
  (5, 'Coffee Grinder',              '{0.2, 0.1, 0.0, 1.0}');

CREATE FUNCTION cosine(a float8[], b float8[]) RETURNS float8
LANGUAGE sql IMMUTABLE AS $$
  SELECT sum(x * y) / (sqrt(sum(x * x)) * sqrt(sum(y * y))) FROM unnest(a, b) AS t(x, y)
$$;

-- "Items similar to the headphones", by cosine similarity and by L2 distance
SELECT b.name,
       round(cosine(a.emb, b.emb)::numeric, 3) AS cosine_sim,
       round(sqrt((SELECT sum((x - y) ^ 2)
                   FROM unnest(a.emb, b.emb) AS t(x, y)))::numeric, 3) AS l2_distance
FROM items a JOIN items b ON b.id <> a.id
WHERE a.id = 1
ORDER BY cosine_sim DESC;
```

```text
           name            | cosine_sim | l2_distance
---------------------------+------------+-------------
 Bluetooth Speaker         |      0.995 |       0.173
 Laptop Pro 14             |      0.753 |       0.768
 Coffee Grinder            |      0.197 |       1.375
 Learning SQL Step by Step |      0.176 |       1.404
(4 rows)
```

The speaker is nearest to the headphones, and the coffee grinder and the SQL book are farthest, by
both measures.
This is **exact** nearest-neighbour search: compare the query with every row. It costs
O(rows × dimensions); with 10 million vectors of 1,536 dimensions, that is 15 billion
multiplications per query. That is why vector databases use approximate indexes.

### Approximate nearest neighbour (ANN) indexes

An **ANN index** finds *almost* the exact top results much faster. The trade-off is measured as
**recall**: the share of the true top-k results the index returns (0.95 recall means 95 of the
true top 100 were found).

**HNSW** (Hierarchical Navigable Small World) builds a layered graph: each vector is linked to its
nearest neighbours, and upper layers hold fewer nodes with long-distance links, like express lanes.
A search enters at the top, greedily moves toward the query, and descends layer by layer.

- Fast queries with high recall; supports inserts without retraining.
- Uses more memory; slower to build. Parameters: `m` (links per node), `ef_construction` (build
  quality), `ef_search` (query-time breadth: higher = better recall, slower).

**IVFFlat** (inverted file) clusters the vectors into `lists` (with k-means) and, at query time,
searches only the `probes` nearest clusters.

- Faster to build, less memory; needs data present before building (to train the clusters), and
  recall drops if the data distribution drifts.

Memory is often the real constraint: 10 million × 1,536 dimensions × 4 bytes is about 61 GB of raw
vectors before any index. **Quantization** shrinks it: half-precision floats (2 bytes), int8, or
binary quantization (1 bit per dimension) with re-ranking of the top candidates on full vectors.

### pgvector

**pgvector** adds a `vector` type, distance operators and HNSW/IVFFlat indexes to PostgreSQL. It
doesn't run in this book's browser database, so these examples are shown rather than run:

```pgsql
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE doc_chunks (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id  int NOT NULL,
  doc_id     int NOT NULL,
  content    text NOT NULL,
  embedding  vector(1536) NOT NULL     -- dimension must match the embedding model
);

CREATE INDEX ON doc_chunks USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

-- Top 5 chunks closest to a query embedding ($1) for one tenant
SET hnsw.ef_search = 100;
SELECT id, doc_id, content, 1 - (embedding <=> $1) AS cosine_similarity
FROM doc_chunks
WHERE tenant_id = 42
ORDER BY embedding <=> $1
LIMIT 5;
```

Points that matter in practice:

- Match the **operator class** to the distance you order by: `vector_cosine_ops` with `<=>`,
  `vector_l2_ops` with `<->`, `vector_ip_ops` with `<#>`. Otherwise the index is not used.
- The query must be `ORDER BY embedding <op> $1 LIMIT k` for the index to apply.
- **Filtering** (`WHERE tenant_id = 42`) interacts with ANN: the index returns the nearest
  candidates first, and the filter may discard most of them, returning fewer than k rows.
  pgvector 0.8 added **iterative index scans** (`SET hnsw.iterative_scan = relaxed_order`) that
  keep scanning until enough rows pass the filter. Partial indexes or partitions per large tenant
  also help.
- `halfvec` (half precision) halves storage and index size with little recall loss; `bit` and
  `sparsevec` types cover binary and sparse vectors.

### pgvector or a dedicated vector database?

| Choose pgvector when… | Choose a dedicated store (Qdrant, Pinecone, Weaviate, Milvus) when… |
|---|---|
| Up to tens of millions of vectors | Hundreds of millions to billions of vectors |
| You want vectors next to relational data, with joins, transactions and one backup | Vector search is a standalone service used by many apps |
| Filtering by tenant, permissions or category matters and fits SQL | You need advanced features: built-in quantization, multi-vector, distributed sharding, serverless scaling |
| The team already runs PostgreSQL | The team can operate (or pay for) another system |

Search engines (Elasticsearch, OpenSearch), MongoDB Atlas, Redis 8 (vector sets) and Cassandra 5
all offer vector search too, so "add vectors to the store you already run" is often the first
option to check.

### Hybrid search

Keyword search and vector search fail differently. Keyword search misses synonyms and paraphrases
("budget notebook" vs "cheap laptop"). Vector search can miss exact terms: product codes, names,
error messages ("ERR_CONN_RESET"). **Hybrid search** runs both and merges the results.

The most common merge is **Reciprocal Rank Fusion (RRF)**: each result scores `1 / (k + rank)` in
each list it appears in (k is usually 60), and the scores are summed. It needs only ranks, not
comparable scores, which is convenient because BM25 scores and cosine similarities live on
different scales. Here, a keyword ranking from full-text search and a vector ranking from cosine
similarity are fused in one SQL query:

```sql
-- db: empty
CREATE TABLE items (id int PRIMARY KEY, name text, emb float8[]);
INSERT INTO items VALUES
  (1, 'Noise-Cancelling Headphones', '{0.7, 0.9, 0.0, 0.0}'),
  (2, 'Bluetooth Speaker',           '{0.6, 0.8, 0.0, 0.1}'),
  (3, 'Wireless Mouse',              '{0.9, 0.1, 0.0, 0.0}'),
  (4, 'Wireless Earbuds',            '{0.6, 0.9, 0.0, 0.0}'),
  (5, 'Coffee Grinder',              '{0.2, 0.1, 0.0, 1.0}');
CREATE FUNCTION cosine(a float8[], b float8[]) RETURNS float8 LANGUAGE sql IMMUTABLE AS
  $$ SELECT sum(x * y) / (sqrt(sum(x * x)) * sqrt(sum(y * y))) FROM unnest(a, b) t(x, y) $$;

-- Query: text "wireless audio", query embedding {0.6, 0.9, 0.0, 0.0}
WITH keyword AS (
  SELECT id, rank() OVER (ORDER BY ts_rank(to_tsvector('english', name),
                          websearch_to_tsquery('english', 'wireless OR audio')) DESC) AS r
  FROM items
  WHERE to_tsvector('english', name) @@ websearch_to_tsquery('english', 'wireless OR audio')
), semantic AS (
  SELECT id, rank() OVER (ORDER BY cosine(emb, '{0.6, 0.9, 0.0, 0.0}') DESC) AS r
  FROM items
  ORDER BY r LIMIT 3
)
SELECT i.name, k.r AS keyword_rank, s.r AS vector_rank,
       round((coalesce(1.0 / (60 + k.r), 0) + coalesce(1.0 / (60 + s.r), 0))::numeric, 4)
         AS rrf_score
FROM items i
LEFT JOIN keyword k  ON k.id = i.id
LEFT JOIN semantic s ON s.id = i.id
WHERE k.id IS NOT NULL OR s.id IS NOT NULL
ORDER BY rrf_score DESC, i.name;
```

```text
            name             | keyword_rank | vector_rank | rrf_score
-----------------------------+--------------+-------------+-----------
 Wireless Earbuds            |            1 |           1 |    0.0328
 Wireless Mouse              |            1 |             |    0.0164
 Noise-Cancelling Headphones |              |           2 |    0.0161
 Bluetooth Speaker           |              |           3 |    0.0159
(4 rows)
```

"Wireless Earbuds" wins because both methods rank it highly. The mouse is found only by keyword,
and the headphones and speaker only by meaning. Hybrid search returns all of them in a sensible
order.

### Retrieval-augmented generation (RAG)

**RAG** grounds an AI model's answer in your own documents: retrieve the most relevant chunks,
then pass them to the model with the question.

```mermaid
sequenceDiagram
  participant U as User
  participant API as App API
  participant EMB as Embedding model
  participant DB as PostgreSQL with pgvector
  participant LLM as Language model
  U->>API: How do I reset my API key?
  API->>EMB: embed the question
  EMB-->>API: query vector
  API->>DB: hybrid search, filtered by tenant and permissions
  DB-->>API: top 5 chunks with sources
  API->>LLM: question plus retrieved chunks
  LLM-->>API: answer citing the chunks
  API-->>U: answer with source links
```

The database parts are where RAG systems succeed or fail:

- **Chunking**: split documents into passages (a few hundred tokens, with some overlap), and keep
  the document id, title, section and URL with each chunk for citations.
- **Re-embedding**: store which model produced each vector; changing models means re-embedding
  everything (vectors from different models are not comparable).
- **Freshness**: when a document changes or is deleted, update or delete its chunks, using the same
  CDC/outbox discipline as a search index.
- **Permissions**: filter by tenant and access rights **inside** the retrieval query. Never
  retrieve first and filter afterwards in the prompt: a chunk the user may not see must never reach
  the model.
- **Quality**: combine hybrid search with a **re-ranker** model on the top 20–50 candidates, and
  measure retrieval quality (recall@k on a set of real questions with known answers) before tuning
  the prompt.

## Practice

:::question Q1. What is an inverted index, and why must the same analyzer run at index time and query time?
**Answer:** A map from each term to the list of documents (and positions) containing it, so a query
looks up a few posting lists instead of scanning every document. The terms in the index were
produced by the analyzer (lowercasing, stemming, stop words); if queries were analyzed differently,
"Running Shoes" might be searched as `Running` while the index holds `run`, and nothing would match.
:::

:::question Q2. In Elasticsearch, what is the difference between a `text` and a `keyword` field, and between `must` and `filter`?
**Answer:** `text` is analyzed into terms for full-text matching; `keyword` stores the exact value
for filtering, sorting and aggregations. In a `bool` query, both `must` and `filter` clauses must
match, but only `must` contributes to the relevance score; `filter` doesn't score and its results
can be cached, so use it for yes/no conditions such as status, price range or tenant.
:::

:::question Q3. What do the IDF part and the `b` parameter of BM25 do?
**Answer:** IDF gives rare terms more weight than common ones, so matching "waterproof" counts more
than matching "with". `b` (default 0.75) controls length normalisation: how much a long document is
penalised compared with a short one for the same term frequency. `b = 0` ignores length; `b = 1`
normalises fully.
:::

:::question Q4. Why is a BRIN index so much smaller than a B-tree on a time column, and when does it stop working well?
**Answer:** BRIN stores only a summary (min and max) per range of table blocks instead of one entry
per row. It works when the column's values correlate with physical row order, as with append-only
time-series data. If rows are inserted out of time order or updated so that old blocks hold new
timestamps, block ranges overlap and the index can no longer skip much.
:::

:::question Q5. Why should time-series retention drop partitions instead of running DELETE?
**Answer:** `DROP TABLE` on an old partition (or a TimescaleDB chunk) is a quick metadata
operation that frees the space immediately. A large `DELETE` writes a dead version of every row,
generates WAL, needs vacuuming afterwards and can bloat the table and its indexes.
:::

:::question Q6. Your vector embeddings are normalised to length 1. How do cosine similarity, dot product and L2 distance rankings compare?
**Answer:** They give the same ordering. For unit vectors, cosine similarity equals the dot product,
and squared L2 distance equals 2 - 2 × cosine, so the closest by L2 is the most similar by cosine.
You can then use the cheapest operator (inner product), as long as the index uses the matching
operator class.
:::

:::question Q7. What is recall in ANN search, and which HNSW setting trades speed for recall at query time?
**Answer:** Recall is the fraction of the true nearest neighbours (from exact search) that the
approximate index returns. In HNSW, `ef_search` (in pgvector `hnsw.ef_search`) sets how many
candidates the search keeps exploring: higher values raise recall and cost more time per query.
:::

:::question Q8. Why is hybrid search often better than vector search alone for RAG, and how does RRF merge results?
**Answer:** Vector search captures meaning but can miss exact tokens such as product codes, names
and error strings; keyword search catches those but misses paraphrases. Hybrid search runs both.
Reciprocal Rank Fusion gives each document `1 / (k + rank)` from each list it appears in (k ≈ 60) and
sums them, so items ranked well by both float to the top, without needing to compare raw scores
from different systems.
:::

:::exercise Product search with typo tolerance in PostgreSQL
The shop wants a search box that ranks products by relevance, tolerates small typos, and returns
at most 5 results. Users type queries such as "keybord" and "wireless". Write a single query that
uses full-text search when it matches and falls back to trigram similarity for typos, and run it for
"keybord".

**Solution**

```sql
CREATE EXTENSION IF NOT EXISTS pg_trgm;

WITH q AS (SELECT 'keybord'::text AS term),
fts AS (
  SELECT p.id, p.name,
         ts_rank(to_tsvector('english', p.name), websearch_to_tsquery('english', q.term))
           + 1.0 AS score                                  -- exact matches rank first
  FROM products p, q
  WHERE to_tsvector('english', p.name) @@ websearch_to_tsquery('english', q.term)
),
fuzzy AS (
  SELECT p.id, p.name, word_similarity(q.term, p.name) AS score
  FROM products p, q
  WHERE q.term <% p.name
)
SELECT name, round(max(score)::numeric, 3) AS score
FROM (SELECT * FROM fts UNION ALL SELECT * FROM fuzzy) hits
GROUP BY name
ORDER BY score DESC, name
LIMIT 5;
```

```text
        name         | score
---------------------+-------
 Mechanical Keyboard | 0.625
(1 row)
```

Full-text search finds nothing for "keybord", but trigram word similarity matches "Keyboard". For
"wireless", the FTS branch would match and rank above any fuzzy hits thanks to the `+ 1.0`. In
production, store the `tsvector` in a generated column with a GIN index and add a trigram GIN index
on `name`.
:::

:::exercise Sensor dashboard rollups
An energy company stores a meter reading every minute per meter. The dashboard shows (1) the last
24 hours at 15-minute resolution, and (2) the last year at daily resolution. Raw data must be kept
for 30 days. Design the storage in PostgreSQL (or TimescaleDB) and write the 15-minute bucket query
on generated data for one meter over two hours.

**Solution**

Design: a raw `readings` table partitioned by day (or a TimescaleDB hypertable) with a BRIN or
`(meter_id, at)` index; a `readings_15m` rollup kept for 13 months and a `readings_daily` rollup
kept forever, both maintained by a scheduled job (or continuous aggregates); retention drops raw
partitions older than 30 days.

```sql
-- db: empty
CREATE TABLE readings AS
SELECT 'meter-7' AS meter_id,
       timestamptz '2025-06-01 08:00+00' + make_interval(mins => m) AS at,
       round((1.5 + (m % 15) * 0.1 + (m / 30) * 0.25)::numeric, 2) AS kwh
FROM generate_series(0, 119) AS m;

SELECT date_bin('15 minutes', at, timestamptz '2025-06-01') AS bucket,
       sum(kwh) AS kwh, count(*) AS readings
FROM readings
WHERE meter_id = 'meter-7'
GROUP BY 1
ORDER BY 1;
```

```text
         bucket         |  kwh  | readings
------------------------+-------+----------
 2025-06-01 08:00:00+00 | 33.00 |       15
 2025-06-01 08:15:00+00 | 33.00 |       15
 2025-06-01 08:30:00+00 | 36.75 |       15
 2025-06-01 08:45:00+00 | 36.75 |       15
 2025-06-01 09:00:00+00 | 40.50 |       15
 2025-06-01 09:15:00+00 | 40.50 |       15
 2025-06-01 09:30:00+00 | 44.25 |       15
 2025-06-01 09:45:00+00 | 44.25 |       15
(8 rows)
```

Each 15-minute bucket sums 15 one-minute readings. The dashboard reads the rollup tables, so the
yearly view scans 365 rows per meter instead of 525,600.
:::

:::exercise Design a RAG retrieval schema for a multi-tenant help centre
A SaaS company wants an AI assistant that answers questions from each customer's own help articles.
Articles are edited often; some are visible only to admins. Design the PostgreSQL tables (with
pgvector), the retrieval query, and the update process. State two things that must never happen.

**Solution**

```pgsql
CREATE TABLE articles (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id   int  NOT NULL,
  title       text NOT NULL,
  body        text NOT NULL,
  audience    text NOT NULL CHECK (audience IN ('everyone', 'admins')),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE article_chunks (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  article_id  bigint NOT NULL REFERENCES articles ON DELETE CASCADE,
  tenant_id   int  NOT NULL,
  audience    text NOT NULL,
  chunk_no    int  NOT NULL,
  content     text NOT NULL,
  tsv         tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
  embedding   vector(1024) NOT NULL,
  model       text NOT NULL,                    -- which embedding model produced it
  UNIQUE (article_id, chunk_no)
);
CREATE INDEX ON article_chunks USING hnsw (embedding vector_cosine_ops);
CREATE INDEX ON article_chunks USING gin (tsv);
CREATE INDEX ON article_chunks (tenant_id, audience);

-- Retrieval: vector candidates restricted to what this user may see
SELECT id, article_id, content
FROM article_chunks
WHERE tenant_id = $1
  AND audience = ANY ($2)                       -- {'everyone'} or {'everyone','admins'}
ORDER BY embedding <=> $3
LIMIT 20;
```

Run a keyword query on `tsv` with the same filters, fuse both lists with RRF, re-rank the top 20 and
send the best 5 to the model with article titles for citations. Turn on row-level security on
`tenant_id` (Volume 3, Chapter 10) as a second line of defence. Updates: when an article is saved,
an outbox event triggers a worker that re-chunks and re-embeds it, replacing its chunks in one
transaction; deleting an article cascades to its chunks. Things that must never happen: a chunk
from another tenant (or an admin-only chunk for a normal user) reaching the model, because filtering
happens inside the query, not after; and vectors from two different embedding models being compared,
which is why `model` is stored and a model change triggers a full re-embed.
:::

:::remember
- Search engines are built on inverted indexes; analyzers must process documents and queries the
  same way. BM25 ranks by term frequency, rarity and document length.
- Elasticsearch/OpenSearch: `text` vs `keyword` fields, `bool` queries with `must`/`filter`/`should`,
  aggregations for facets, near-real-time refresh.
- PostgreSQL FTS + `pg_trgm` covers many search boxes; move to a search engine for advanced
  relevance, facets at scale or very large corpora.
- Keep search and vector indexes in sync through CDC or an outbox, idempotently, with alias-based
  reindexing; the primary database stays the source of truth.
- Time-series data is append-mostly and range-queried: partition by time, use BRIN, roll up into
  summary tables, and drop old partitions for retention. TimescaleDB automates this.
- Watch tag/label cardinality in InfluxDB and Prometheus.
- Embeddings place similar meanings close together; compare with cosine, dot product or L2 as the
  model expects. ANN indexes (HNSW, IVFFlat) trade a little recall for huge speedups.
- pgvector is enough for most apps; filter inside the query, match operator classes, consider
  `halfvec`. Hybrid search with RRF beats either method alone, and RAG quality depends on chunking,
  freshness, permissions and re-ranking.
:::
