# Extensions and the PostgreSQL Ecosystem

:::goals
- Explain what an extension is, how CREATE EXTENSION installs one, and why some need a server restart
- Install, inspect, upgrade and remove extensions, and keep them in their own schema
- Use the everyday contrib extensions: pg_stat_statements, pg_trgm, pgcrypto, citext, hstore, ltree, fuzzystrmatch, earthdistance, amcheck
- Describe what PostGIS, pgvector, TimescaleDB, pg_cron, pg_partman and Citus add, with real syntax
- Query another PostgreSQL server through postgres_fdw
- Choose a managed provider and a design that will not be blocked by a missing extension
:::

## What an Extension Is

:::eli10 Apps on a phone
A new phone can call, text and take photos. When you want maps or a music player, you install
an app, and it plugs into the phone as if it had always been there. PostgreSQL extensions are
apps for the database: new data types, functions, index types and even background workers that
plug into the server and feel like built-in features.
:::

PostgreSQL was designed to be extended. Users can add data types, operators, functions, index
access methods, procedural languages and foreign data wrappers. An **extension** bundles such
objects into one package that you install and remove with one command:

- a **control file** (`pg_trgm.control`): name, default version, whether it is relocatable,
  which extensions it requires, whether it is *trusted*;
- one or more **SQL scripts** (`pg_trgm--1.6.sql`, plus upgrade scripts like
  `pg_trgm--1.5--1.6.sql`) that create the objects;
- often a **shared library** (`pg_trgm.so`) with C code.

The files must be installed on the server's file system first (by a package such as
`postgresql-18-pgvector`, or by your managed provider). Then, per database:

```sql
CREATE EXTENSION ltree;
SELECT extname, extversion, extnamespace::regnamespace AS schema
FROM pg_extension ORDER BY extname;
```

```text
 extname | extversion |   schema
---------+------------+------------
 ltree   | 1.3        | public
 plpgsql | 1.0        | pg_catalog
(2 rows)
```

`plpgsql` is always there: even the PL/pgSQL language is an extension. Useful commands:

| Command | Does |
|---|---|
| `SELECT * FROM pg_available_extensions` | What is installable on this server (files present) |
| `SELECT * FROM pg_extension` (psql `\dx`) | What is installed in this database |
| `CREATE EXTENSION name [SCHEMA s] [VERSION v] [CASCADE]` | Install; `CASCADE` also installs requirements |
| `ALTER EXTENSION name UPDATE [TO v]` | Run upgrade scripts after new files are installed |
| `ALTER EXTENSION name SET SCHEMA s` | Move a relocatable extension |
| `DROP EXTENSION name [CASCADE]` | Remove it (`CASCADE` also drops columns and indexes that use it) |

`CASCADE` on create is handy when one extension needs another:

```sql
CREATE EXTENSION earthdistance CASCADE;
SELECT round((earth_distance(ll_to_earth(19.0760, 72.8777),
                             ll_to_earth(28.6139, 77.2090)) / 1000)::numeric)
       AS mumbai_to_delhi_km;
```

```text
NOTICE:  installing required extension "cube"
CREATE EXTENSION

 mumbai_to_delhi_km
--------------------
               1149
(1 row)
```

:::concept Preloaded libraries and restarts
Most extensions load their library on first use. Some must hook into the server at startup:
they keep shared memory, start background workers or intercept every query. Those must be
listed in `shared_preload_libraries` in `postgresql.conf`, which needs a **server restart**:
`pg_stat_statements`, `auto_explain`, `pg_cron`, `pgaudit`, `timescaledb`, `citus`,
`pg_partman_bgw`. On managed services you change it in a parameter group and reboot. Plan
this before launch: adding `pg_stat_statements` to a busy production server later means a
restart window.
:::

### Who may install extensions

Installing an extension usually needs superuser, because C code runs inside the server with
full access. Since PostgreSQL 13 some extensions are marked **trusted**: any role with `CREATE`
on the database can install them (`pg_trgm`, `citext`, `hstore`, `ltree`, `pgcrypto`,
`btree_gin`, `btree_gist`, `fuzzystrmatch`, `uuid-ossp`, `tablefunc` and others). Managed
services add their own mechanism: an admin role that may install anything on an allow-list.

```sql
CREATE EXTENSION pg_trgm;
CREATE EXTENSION pg_buffercache;
SELECT DISTINCT name, trusted, superuser
FROM pg_available_extension_versions
WHERE name IN ('pg_trgm', 'pg_buffercache')
ORDER BY name;
```

```text
      name      | trusted | superuser
----------------+---------+-----------
 pg_buffercache | f       | t
 pg_trgm        | t       | t
(2 rows)
```

:::tip Install extensions into their own schema
`CREATE SCHEMA extensions; CREATE EXTENSION pg_trgm SCHEMA extensions;` keeps dozens of
extension functions out of your `public` schema, so schema diffs and dumps stay clean and name
clashes with your own functions are impossible. Add the schema to `search_path` (for example
`ALTER DATABASE shop SET search_path = public, extensions`) or schema-qualify calls. Supabase
uses exactly this layout.
:::

```sql
CREATE SCHEMA extensions;
CREATE EXTENSION pg_trgm SCHEMA extensions;
SELECT extensions.similarity('postgres', 'postgers') AS sim;
SET search_path = public, extensions;
SELECT similarity('postgres', 'postgers') AS sim_via_search_path;
```

```text
    sim
-----------
 0.3846154
(1 row)

SET

 sim_via_search_path
---------------------
           0.3846154
(1 row)
```

## The Everyday Contrib Extensions

:::eli10 The apps that come with the phone
Some apps are made by the phone company and come in the box, you just switch them on. The
**contrib** extensions are like that: written and tested by the PostgreSQL project, shipped with
every normal installation, and supported almost everywhere.
:::

These ship with PostgreSQL itself (the `contrib` directory). You have met several already:

| Extension | What it adds | Covered in |
|---|---|---|
| `pg_stat_statements` | Statistics per normalized query: calls, total and mean time, rows, buffers | Chapter 13 |
| `pg_trgm` | Trigram similarity, fuzzy search, index support for `LIKE '%…%'` | Chapters 4 and 9 |
| `pgcrypto` | Hashing, encryption, bcrypt, random bytes | Chapter 10 |
| `uuid-ossp` | UUID generators (v1, v3, v4, v5) | Volume 1, Chapter 6 |
| `btree_gist`, `btree_gin` | B-tree operators inside GiST/GIN (exclusion constraints, mixed indexes) | Chapter 4 |
| `pageinspect`, `pg_visibility` | Look at raw pages and the visibility map | Chapter 8 |
| `pg_buffercache` | What is currently in shared buffers | Chapter 13 |
| `amcheck` | Verify B-tree indexes and heap pages for corruption | below |
| `auto_explain` | Log the plans of slow queries | Chapter 13 |
| `postgres_fdw`, `file_fdw` | Query other PostgreSQL servers / CSV files as tables | below |
| `tablefunc` | `crosstab` pivots | Volume 2, Chapter 3 |

:::note You may not need uuid-ossp any more
`gen_random_uuid()` (UUID v4) is built in since PostgreSQL 13, and PostgreSQL 18 adds
`uuidv7()`, the time-ordered UUID that is much friendlier to B-tree indexes (Volume 2,
Chapter 7). Install `uuid-ossp` only for v1, v3 or v5.
:::

### citext: case-insensitive text

Email addresses should be unique regardless of case. With `text` you need `lower()`
everywhere (and a unique index on `lower(email)`). `citext` compares case-insensitively by
itself:

```sql
-- expect: error
CREATE EXTENSION citext;
CREATE TABLE users (id int GENERATED ALWAYS AS IDENTITY, email citext UNIQUE);
INSERT INTO users (email) VALUES ('Asha@Example.com');
INSERT INTO users (email) VALUES ('asha@example.com');
SELECT id, email FROM users WHERE email = 'ASHA@EXAMPLE.COM';
```

```text
ERROR:  duplicate key value violates unique constraint "users_email_key"
DETAIL:  Key (email)=(asha@example.com) already exists.

 id |      email
----+------------------
  1 | Asha@Example.com
(1 row)
```

The original spelling is preserved; only comparisons ignore case. The modern alternative is a
**nondeterministic ICU collation** (PostgreSQL 12+): `CREATE COLLATION ci (provider = icu,
locale = 'und-u-ks-level2', deterministic = false)` and `email text COLLATE ci`. It also handles
accents if you want, but `LIKE` on nondeterministic collations only works from PostgreSQL 18.

### hstore: flat key/value pairs

`hstore` stores string keys and string values in one column. It predates `jsonb`, which does
everything it does plus nesting and types. You will meet it in older schemas:

```sql
CREATE EXTENSION hstore;
SELECT 'color=>red, size=>XL'::hstore -> 'size' AS size,
       akeys('color=>red, size=>XL'::hstore)      AS keys,
       hstore_to_jsonb('color=>red, size=>XL'::hstore) AS as_jsonb;
```

```text
 size |     keys     |            as_jsonb
------+--------------+--------------------------------
 XL   | {size,color} | {"size": "XL", "color": "red"}
(1 row)
```

### ltree: paths for trees

`ltree` stores a path such as `electronics.accessories.audio` and has operators for "is
descendant of", pattern matching, and GiST indexes that make subtree queries fast (Volume 2,
Chapter 8 compared it with other tree designs). Here are the shop's categories as ltree paths:

```sql
CREATE EXTENSION ltree;
CREATE TABLE category_paths AS
WITH RECURSIVE tree AS (
  SELECT id, name,
         text2ltree(regexp_replace(lower(name), '[^a-z0-9]+', '_', 'g')) AS path
  FROM categories WHERE parent_id IS NULL
  UNION ALL
  SELECT c.id, c.name, t.path || regexp_replace(lower(c.name), '[^a-z0-9]+', '_', 'g')
  FROM categories c JOIN tree t ON c.parent_id = t.id
)
SELECT id, name, path FROM tree;
CREATE INDEX ON category_paths USING gist (path);
SELECT id, path, nlevel(path) AS depth FROM category_paths ORDER BY path;
SELECT name FROM category_paths WHERE path <@ 'electronics.accessories' ORDER BY path;
SELECT name FROM category_paths WHERE path ~ '*.programming|fiction' ORDER BY name;
```

```text
 id |             path              | depth
----+-------------------------------+-------
  2 | books                         |     1
  8 | books.fiction                 |     2
  7 | books.programming             |     2
  1 | electronics                   |     1
  6 | electronics.accessories       |     2
  9 | electronics.accessories.audio |     3
  4 | electronics.laptops           |     2
  5 | electronics.phones            |     2
  3 | home_kitchen                  |     1
(9 rows)

    name
-------------
 Accessories
 Audio
(2 rows)

    name
-------------
 Fiction
 Programming
(2 rows)
```

`<@` means "is a descendant of (or equal to)", and `~` matches an `lquery` pattern where `*`
is any number of labels and `|` means "or".

### fuzzystrmatch: edit distance and sounds-alike

```sql
CREATE EXTENSION fuzzystrmatch;
SELECT levenshtein('kitten', 'sitting')   AS edits,
       soundex('Robert') = soundex('Rupert') AS same_soundex,
       dmetaphone('Smith')   AS smith,
       dmetaphone('Schmidt') AS schmidt;
```

```text
 edits | same_soundex | smith | schmidt
-------+--------------+-------+---------
     3 | t            | SM0   | XMT
(1 row)
```

`levenshtein` counts single-character edits (3 here). `soundex`, `metaphone` and
`dmetaphone` encode how English names sound; PostgreSQL 16 added `daitch_mokotoff` for
Slavic and Germanic names. For general typo tolerance, `pg_trgm` (Chapter 9) is usually the
better tool because it has index support.

### amcheck: is my data corrupted?

Storage faults, bad memory, or a glibc upgrade that changed collation order can silently
corrupt indexes. `amcheck` verifies them without locking out writes:

```sql
CREATE EXTENSION amcheck;
SELECT bt_index_check('orders_pkey'::regclass, true) AS checked;   -- true: also check heap
SELECT count(*) AS heap_problems FROM verify_heapam('orders');
```

```text
 checked
---------

(1 row)

 heap_problems
---------------
             0
(1 row)
```

An empty result means no problems found; corruption raises an error or returns rows. The
`pg_amcheck` command-line tool runs these checks across a whole database, which is a good
habit after hardware incidents and operating system upgrades.

## The Big Ecosystem Extensions

:::eli10 Apps made by other companies
Beyond the apps in the box, other companies make big, powerful apps: maps, music, video
editing. They are not part of the phone, but they are so popular that many people choose a phone
because it runs them. PostGIS, pgvector and TimescaleDB are like that for PostgreSQL.
:::

These are separate projects with their own releases. None of them runs in the browser, so the
examples below are shown with their typical output.

### PostGIS: geospatial data

PostGIS adds `geometry` (flat coordinates) and `geography` (points on the round Earth, distances
in meters) types, hundreds of `ST_*` functions, GiST/SP-GiST indexing, and raster and
topology support. It is the reference implementation for spatial SQL; many GIS tools speak to it
directly.

```pgsql
CREATE EXTENSION postgis;
CREATE TABLE stores (
  id       int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name     text NOT NULL,
  location geography(Point, 4326) NOT NULL          -- WGS 84 longitude/latitude
);
CREATE INDEX stores_location_idx ON stores USING gist (location);
INSERT INTO stores (name, location) VALUES
  ('Bandra',  ST_MakePoint(72.8347, 19.0596)::geography),
  ('Andheri', ST_MakePoint(72.8697, 19.1136)::geography),
  ('Pune',    ST_MakePoint(73.8567, 18.5204)::geography);

-- Stores within 15 km of a customer, nearest first
SELECT name, round(ST_Distance(location, me) / 1000, 1) AS km
FROM stores, ST_MakePoint(72.8777, 19.0760)::geography AS me
WHERE ST_DWithin(location, me, 15000)
ORDER BY location <-> me;
```

On a server with PostGIS this returns the two Mumbai stores, nearest first (Pune is about
120 km away and is filtered out by the index):

```text
  name   | km
---------+-----
 Andheri | 4.3
 Bandra  | 4.9
(2 rows)
```

Two details matter in real code: points are **(longitude, latitude)**, the opposite of how
people usually say them, and `ST_DWithin` (not `ST_Distance(…) < x`) is what uses the index.
`ORDER BY location <-> me` sorts by distance using the GiST index too.

:::tip Distance without PostGIS
For "nearest store" on a few thousand points, the contrib `earthdistance` extension (used
above) with a GiST index on `ll_to_earth(lat, lon)` is enough and runs everywhere. Reach for
PostGIS when you need polygons (delivery zones, "which city is this point in?"), routing
(pgRouting), or accurate geodesic calculations.
:::

### pgvector: embeddings and similarity search

AI applications turn text, images or products into **embeddings**: arrays of hundreds or
thousands of numbers where similar things are close together. pgvector adds a `vector(n)` type,
distance operators and approximate nearest-neighbour (ANN) indexes, so you can store
embeddings next to the rows they describe and filter with normal SQL:

```pgsql
CREATE EXTENSION vector;
CREATE TABLE help_chunks (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  article_id int NOT NULL,
  content   text NOT NULL,
  embedding vector(1536) NOT NULL        -- size must match your embedding model
);
-- HNSW: best recall/speed trade-off; build after loading if you can
CREATE INDEX ON help_chunks USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

-- $1 is the embedding of the user's question, computed by your app
SET hnsw.ef_search = 100;                  -- higher = better recall, slower
SELECT id, article_id, left(content, 60) AS preview,
       round((embedding <=> $1)::numeric, 3) AS cosine_distance
FROM help_chunks
ORDER BY embedding <=> $1
LIMIT 5;
```

| Operator | Distance | Operator class for indexes |
|---|---|---|
| `<->` | Euclidean (L2) | `vector_l2_ops` |
| `<=>` | Cosine distance (1 − cosine similarity) | `vector_cosine_ops` |
| `<#>` | Negative inner product | `vector_ip_ops` |
| `<+>` | Manhattan (L1), pgvector 0.7+ | `vector_l1_ops` |

What an expert needs to know about pgvector:

- **HNSW vs IVFFlat**: HNSW (a layered graph) has better speed and recall and needs no training
  data, but builds slower and uses more memory. IVFFlat clusters vectors into `lists` and
  searches `ivfflat.probes` of them; it builds fast but must be created after data is loaded.
- **ANN is approximate**: results can miss true neighbours. Measure recall against an exact
  search (`SET enable_indexscan = off`) on a sample.
- **Filtering**: `WHERE tenant_id = 7 ORDER BY embedding <=> $1 LIMIT 5` can return fewer than 5
  rows, because the index returns the nearest candidates first and the filter removes them.
  pgvector 0.8 added **iterative index scans** (`SET hnsw.iterative_scan = relaxed_order`) that
  keep searching until enough rows pass the filter. Partitioning by tenant or partial indexes
  also help.
- **Size**: 1536 float4 dimensions is 6 KB per row. `halfvec` (16-bit floats) halves it with
  little recall loss; binary quantization (`bit` type) shrinks it further for a re-ranking
  pipeline. HNSW indexes on `vector` support up to 2,000 dimensions (4,000 for `halfvec`).
- **Hybrid search** (combining full-text rank from Chapter 9 with vector similarity, for example
  with reciprocal rank fusion) usually beats either alone for retrieval-augmented generation
  (RAG). Volume 5, Chapter 7 compares pgvector with dedicated vector databases.

### TimescaleDB: time-series on PostgreSQL

TimescaleDB turns a table into a **hypertable**: automatically partitioned by time into chunks
(Chapter 11 did the same by hand), with columnar compression, continuous aggregates
(incrementally refreshed materialized views) and retention policies:

```pgsql
CREATE EXTENSION timescaledb;           -- needs shared_preload_libraries = 'timescaledb'
CREATE TABLE readings (
  ts        timestamptz NOT NULL,
  device_id int NOT NULL,
  value     double precision
);
SELECT create_hypertable('readings', by_range('ts', INTERVAL '1 day'));

-- Hourly averages, kept up to date incrementally
CREATE MATERIALIZED VIEW readings_hourly WITH (timescaledb.continuous) AS
SELECT time_bucket('1 hour', ts) AS bucket, device_id, avg(value) AS avg_value
FROM readings GROUP BY bucket, device_id;
SELECT add_continuous_aggregate_policy('readings_hourly',
  start_offset => INTERVAL '3 hours', end_offset => INTERVAL '1 hour',
  schedule_interval => INTERVAL '30 minutes');

-- Compress chunks older than 7 days (often 90%+ smaller), drop data after 1 year
ALTER TABLE readings SET (timescaledb.compress,
                          timescaledb.compress_segmentby = 'device_id');
SELECT add_compression_policy('readings', INTERVAL '7 days');
SELECT add_retention_policy('readings', INTERVAL '1 year');
```

Recent TimescaleDB versions also call compression the "columnstore"
(`add_columnstore_policy`); both names work. Licensing matters: the core is Apache 2.0, but
compression, continuous aggregates and policies are under the Timescale License, which lets you
use them in your own product but not offer TimescaleDB as a service. That is why most cloud
providers other than Timescale's own offer only the Apache subset, or none.

### pg_cron: scheduled jobs inside the database

```pgsql
-- postgresql.conf: shared_preload_libraries = 'pg_cron'; cron.database_name = 'shop'
CREATE EXTENSION pg_cron;
SELECT cron.schedule('purge-sessions', '*/10 * * * *',
                     $$DELETE FROM sessions WHERE expires_at < now()$$);
SELECT cron.schedule('nightly-analyze', '0 3 * * *', 'ANALYZE order_events');
SELECT cron.schedule('partitions', '0 1 * * *', $$SELECT ensure_month_partition(
                     (now() + interval '2 months')::date)$$);

SELECT jobid, jobname, schedule FROM cron.job ORDER BY jobid;
SELECT jobid, status, return_message, start_time
FROM cron.job_run_details ORDER BY start_time DESC LIMIT 5;
SELECT cron.unschedule('purge-sessions');
```

Schedules use standard cron syntax in UTC (configurable with `cron.timezone`), and pg_cron also
accepts `'30 seconds'` style intervals. It is the simplest way to run maintenance close to the
data; heavier business jobs usually belong in your application's job system.

### pg_partman, Citus and friends

- **pg_partman** automates creating and retiring partitions (Chapter 11 showed its setup).
- **Citus** distributes tables across many PostgreSQL nodes by a distribution column
  (`SELECT create_distributed_table('events', 'tenant_id')`), with reference tables copied to
  every node and parallel distributed queries. It is open source and is also offered as a
  managed service. Volume 5, Chapter 11 covers when sharding is worth it.
- **pg_repack** and **pg_squeeze**: online table compaction (Chapter 8).
- **pgaudit**: audit logging (Chapter 10).
- **hypopg**: hypothetical indexes, so `EXPLAIN` can show whether an index *would* be used before
  you build it.
- **pg_hint_plan**: planner hints in comments, an escape hatch when you cannot fix statistics.
- **pg_ivm** (incremental view maintenance), **pgmq** (message queue),
  **pg_search** (BM25 full-text search): newer extensions worth knowing exist.

## Foreign Data Wrappers: postgres_fdw

:::eli10 A window into the neighbour's house
Instead of copying the neighbour's bookshelf into your house, you get a window that looks
straight at it. When you ask "what books are on that shelf?", you see the real shelf, live.
A foreign table is a window into a table that lives on another server.
:::

The SQL/MED standard lets PostgreSQL present external data as **foreign tables**. The wrapper
does the talking: `postgres_fdw` for other PostgreSQL servers (contrib), `file_fdw` for CSV
files (contrib), and third-party wrappers for MySQL, SQL Server, Oracle, MongoDB, Parquet files,
S3 and more.

```pgsql
CREATE EXTENSION postgres_fdw;
CREATE SERVER billing_srv FOREIGN DATA WRAPPER postgres_fdw
  OPTIONS (host 'billing-db.internal', port '5432', dbname 'billing', fetch_size '1000');
CREATE USER MAPPING FOR app_user SERVER billing_srv
  OPTIONS (user 'billing_reader', password 'from-your-secret-store');
CREATE SCHEMA billing;
IMPORT FOREIGN SCHEMA public LIMIT TO (invoices, payments)
  FROM SERVER billing_srv INTO billing;

-- Join local customers with remote invoices
EXPLAIN (VERBOSE, COSTS OFF)
SELECT c.name, sum(i.amount)
FROM customers c
JOIN billing.invoices i ON i.customer_id = c.id
WHERE i.issued_on >= '2025-01-01'
GROUP BY c.name;
```

A typical plan shows what is sent to the remote server:

```text
 HashAggregate
   Output: c.name, sum(i.amount)
   Group Key: c.name
   ->  Hash Join
         Hash Cond: (i.customer_id = c.id)
         ->  Foreign Scan on billing.invoices i
               Output: i.customer_id, i.amount
               Remote SQL: SELECT customer_id, amount FROM public.invoices
                           WHERE ((issued_on >= '2025-01-01'::date))
         ->  Hash
               ->  Seq Scan on public.customers c
```

Read the **Remote SQL** line: the `WHERE` filter was pushed down, so only matching invoices
cross the network. postgres_fdw can also push down joins between tables on the same remote
server, aggregates, `ORDER BY` and `LIMIT`. Set `use_remote_estimate 'true'` on the server
when the planner's guesses about remote tables are bad.

:::warning FDWs are not a replacement for an architecture
Foreign tables are perfect for occasional reporting, one-off migrations (`INSERT INTO local
SELECT * FROM foreign`) and gradual service extraction. They are a poor foundation for hot
request paths: every query pays network latency, and a remote server outage breaks local
queries. For continuous data sharing use logical replication (Chapter 14) or change data
capture.
:::

## Choosing a Provider by Its Extensions

:::eli10 Check the phone runs your apps first
If your whole job depends on one app, you check that a phone supports it before you buy the
phone. If your product depends on PostGIS or pgvector, check that a database provider supports
it before you sign up.
:::

Managed PostgreSQL services (Amazon RDS and Aurora, Google Cloud SQL and AlloyDB, Azure Database
for PostgreSQL, Supabase, Neon, Crunchy Bridge, Timescale and others) do not let you install
arbitrary C extensions, because they would run with full access to the host. Each publishes an
allow-list per PostgreSQL version. Contrib extensions, PostGIS, pgvector, pg_cron and
pg_partman are widely available; TimescaleDB's licensed features and Citus are available on
fewer platforms.

How to check, concretely:

```pgsql
-- On any server: what can be installed here, and which version?
SELECT name, default_version FROM pg_available_extensions
WHERE name IN ('vector', 'postgis', 'pg_cron', 'pg_partman', 'timescaledb', 'citus')
ORDER BY name;

-- Amazon RDS / Aurora list their allow-list in a setting
SHOW rds.extensions;
-- Azure Database for PostgreSQL: allow an extension first (server parameter)
--   azure.extensions = 'VECTOR,PG_TRGM,PG_CRON'
```

A checklist before choosing a platform or adding an extension to your design:

1. Is the extension on the provider's list **for the PostgreSQL major version you will run**?
2. Which **extension version**? pgvector 0.5 and 0.8 differ a lot (HNSW, iterative scans).
3. Does it need `shared_preload_libraries` and does the provider let you set it?
4. Can you **upgrade** it yourself (`ALTER EXTENSION … UPDATE`), and what happens to it during a
   major-version upgrade?
5. Does it work with the provider's **replicas, backups and branching** features?
6. Is there an **exit path**: could you move to another provider or self-hosting with the same
   extension?

:::tip Prefer boring extensions
Every extension is code you depend on for upgrades, security fixes and portability. Contrib
extensions are maintained with PostgreSQL itself and available everywhere. Use a big
third-party extension when it is clearly the best tool (PostGIS for spatial, pgvector for
embeddings next to relational data), and avoid small, unmaintained ones for core features.
:::

### Writing your own extension

You can package your own SQL functions as an extension: a control file and an SQL script in the
server's `extension` directory, installed with `CREATE EXTENSION`. For C, the PGXS build system
compiles against the server headers; for Rust, the **pgrx** framework generates the glue and
is now a popular way to write new extensions. On managed services where you cannot install
files, **pg_tle** (Trusted Language Extensions) lets you install extensions written in trusted
languages such as PL/pgSQL or JavaScript (PL/v8) through SQL.

```text
my_audit/
  my_audit.control        # comment, default_version = '1.0', relocatable = true
  my_audit--1.0.sql       # CREATE FUNCTION ... / CREATE TABLE ...
  my_audit--1.0--1.1.sql  # upgrade script for ALTER EXTENSION my_audit UPDATE
```

## Practice

:::question Q1. What three kinds of files can make up an extension, and what does CREATE EXTENSION actually do?
**Answer:** A control file (metadata), SQL scripts (install and upgrade), and often a shared
library with C code. The files must already be on the server. `CREATE EXTENSION` runs the
install script in the current database and records the extension and its member objects in
`pg_extension` and `pg_depend`, so they can be upgraded or dropped as a unit.
:::

:::question Q2. Why does adding pg_stat_statements to a running server need a restart, while pg_trgm does not?
**Answer:** `pg_stat_statements` allocates shared memory and hooks into query execution at
server start, so it must be listed in `shared_preload_libraries`, which is read only at
startup. `pg_trgm` only adds types, functions and operator classes, loaded on demand.
:::

:::question Q3. What is a trusted extension?
**Answer:** An extension marked `trusted` in its control file (PostgreSQL 13+). A non-superuser
with `CREATE` privilege on the database can install it, because its objects cannot be used to
escalate privileges. Examples: `pg_trgm`, `citext`, `hstore`, `ltree`, `pgcrypto`.
:::

:::question Q4. What does this return?
```pgsql
SELECT 'electronics.accessories.audio'::ltree <@ 'electronics'::ltree,
       nlevel('electronics.accessories.audio'::ltree);
```
**Answer:** `t` and `3`. The path is a descendant of `electronics`, and it has three labels.
:::

:::question Q5. A vector search with WHERE tenant_id = 7 ORDER BY embedding <=> $1 LIMIT 10 sometimes returns only 3 rows. Why, and what can you do?
**Answer:** The HNSW index returns a limited set of nearest candidates (controlled by
`hnsw.ef_search`), and the tenant filter is applied afterwards, removing most of them. Fixes:
enable iterative index scans (pgvector 0.8+, `hnsw.iterative_scan`), raise `ef_search`,
partition or create partial indexes per large tenant, or use an exact scan for small tenants.
:::

:::question Q6. In postgres_fdw's EXPLAIN VERBOSE output, what does the Remote SQL line tell you?
**Answer:** The exact query sent to the remote server. If your filters, joins, aggregates or
`LIMIT` appear in it, they were pushed down and only the needed rows cross the network. If they
are missing, PostgreSQL fetches more rows and filters locally, which can be very slow.
:::

:::question Q7. When would you use citext instead of a unique index on lower(email)?
**Answer:** Both enforce case-insensitive uniqueness. `citext` makes every comparison
case-insensitive automatically, so queries cannot forget `lower()`. A `lower(email)` index needs
no extension but every query must use `lower(email) = lower($1)` to use it. A nondeterministic
ICU collation is a third, extension-free option.
:::

:::exercise Store locator without PostGIS
The shop wants a "nearest pickup point" feature for a handful of locations, and its hosting
provider does not offer PostGIS. Using `earthdistance`, create a `pickup_points` table with
latitude and longitude, index it, and return the two pickup points nearest to a customer at
latitude 19.0760, longitude 72.8777, with distances in kilometres.

**Solution**

```sql
CREATE EXTENSION earthdistance CASCADE;
CREATE TABLE pickup_points (
  id   int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL,
  lat  float8 NOT NULL,
  lon  float8 NOT NULL
);
INSERT INTO pickup_points (name, lat, lon) VALUES
  ('Bandra',  19.0596, 72.8347), ('Andheri', 19.1136, 72.8697),
  ('Thane',   19.2183, 72.9781), ('Pune',    18.5204, 73.8567);
CREATE INDEX pickup_points_earth_idx ON pickup_points USING gist (ll_to_earth(lat, lon));
SELECT name,
       round((earth_distance(ll_to_earth(lat, lon), ll_to_earth(19.0760, 72.8777))
              / 1000)::numeric, 1) AS km
FROM pickup_points
WHERE earth_box(ll_to_earth(19.0760, 72.8777), 20000) @> ll_to_earth(lat, lon)
ORDER BY km
LIMIT 2;
```

```text
  name   | km
---------+-----
 Andheri | 4.3
 Bandra  | 4.9
(2 rows)
```

`earth_box(point, meters)` is a bounding cube that the GiST index can search; it may include a
few points slightly farther than 20 km, which the exact `earth_distance` then sorts out.
Pune (about 120 km away) is excluded by the box without being measured.
:::

:::exercise Find the extension-owned objects
Before upgrading PostgreSQL, the team wants an inventory: every installed extension, its
version, its schema, and how many functions it owns. Install `pg_trgm`, `citext` and
`fuzzystrmatch` and write the inventory query.

**Solution**

```sql
CREATE EXTENSION pg_trgm;
CREATE EXTENSION citext;
CREATE EXTENSION fuzzystrmatch;
SELECT e.extname, e.extversion, e.extnamespace::regnamespace AS schema,
       count(p.oid) AS functions
FROM pg_extension e
LEFT JOIN pg_depend d ON d.refobjid = e.oid AND d.deptype = 'e'
                     AND d.classid = 'pg_proc'::regclass
LEFT JOIN pg_proc p ON p.oid = d.objid
GROUP BY e.extname, e.extversion, e.extnamespace
ORDER BY e.extname;
```

```text
    extname    | extversion |   schema   | functions
---------------+------------+------------+-----------
 citext        | 1.8        | public     |        47
 fuzzystrmatch | 1.2        | public     |        11
 pg_trgm       | 1.6        | public     |        31
 plpgsql       | 1.0        | pg_catalog |         3
(4 rows)
```

`pg_depend` rows with `deptype = 'e'` record that an object is a member of an extension. The
same join with `pg_class` or `pg_type` lists tables and types. Compare the versions with what
the target PostgreSQL version ships, and run `ALTER EXTENSION … UPDATE` after the upgrade.
:::

:::exercise Category breadcrumbs with ltree
The storefront needs breadcrumbs ("Electronics › Accessories › Audio") and a "show everything in
this category, including subcategories" filter. Using ltree paths built from the shop's
`categories`, return every product in the Electronics subtree with its breadcrumb, sorted by
breadcrumb and product name.

**Solution**

```sql
CREATE EXTENSION ltree;
WITH RECURSIVE tree AS (
  SELECT id, name, text2ltree('c' || id) AS path, name AS crumbs
  FROM categories WHERE parent_id IS NULL
  UNION ALL
  SELECT c.id, c.name, t.path || ('c' || c.id), t.crumbs || ' › ' || c.name
  FROM categories c JOIN tree t ON c.parent_id = t.id
)
SELECT t.crumbs, p.name AS product
FROM tree t
JOIN products p ON p.category_id = t.id
WHERE t.path <@ (SELECT path FROM tree WHERE name = 'Electronics')
ORDER BY t.crumbs, p.name;
```

```text
CREATE EXTENSION

              crumbs               |           product
-----------------------------------+-----------------------------
 Electronics › Accessories         | Mechanical Keyboard
 Electronics › Accessories         | USB-C Cable
 Electronics › Accessories         | Webcam HD
 Electronics › Accessories         | Wireless Mouse
 Electronics › Accessories › Audio | Bluetooth Speaker
 Electronics › Accessories › Audio | Noise-Cancelling Headphones
 Electronics › Laptops             | Laptop Air 13
 Electronics › Laptops             | Laptop Pro 14
 Electronics › Phones              | Phone Lite
 Electronics › Phones              | Phone X
(10 rows)
```

Using ids (`c1.c6.c9`) instead of names in the path keeps it stable when a category is renamed;
the breadcrumb text is built separately. In a real schema you would store `path` in a column
with a GiST index, maintained by a trigger, instead of recomputing the tree on every request.
:::

:::remember
- An extension is a control file, SQL scripts and often a C library; CREATE EXTENSION installs it
  per database once the files are on the server.
- Extensions that hook into startup (pg_stat_statements, pg_cron, timescaledb, citus, pgaudit,
  auto_explain) need shared_preload_libraries and a restart: plan them early.
- Trusted extensions (13+) can be installed without superuser; put extensions in their own
  schema.
- Contrib gives you pg_stat_statements, pg_trgm, pgcrypto, citext, ltree, hstore, fuzzystrmatch,
  earthdistance, amcheck and more, everywhere.
- PostGIS is the standard for spatial data; pgvector stores embeddings with HNSW or IVFFlat ANN
  indexes; TimescaleDB adds hypertables, compression and continuous aggregates.
- pg_cron schedules SQL; pg_partman automates partitions; Citus distributes tables.
- postgres_fdw queries remote PostgreSQL tables; check Remote SQL for pushdown, and avoid it on
  hot request paths.
- Choose a managed provider only after checking its extension list and versions for your major
  PostgreSQL version.
:::
