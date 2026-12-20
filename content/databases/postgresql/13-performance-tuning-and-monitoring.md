# Performance Tuning and Monitoring

:::goals
- Set the memory, planner, WAL and connection settings that matter, with sizing rules you can defend
- Find the queries that cost the most with pg_stat_statements, and log slow queries and their plans
- Explain why more connections make PostgreSQL slower, and configure PgBouncer pool modes correctly
- Spot missing and unused indexes from the statistics views
- Build a monitoring dashboard: connections, throughput, cache hit ratio, replication lag, bloat, long transactions
- Follow a repeatable tuning workflow instead of changing settings at random
:::

## The Tuning Mindset

:::eli10 Fixing a slow school canteen
If the canteen queue is slow, buying a bigger fridge rarely helps. First you watch: which dish
takes longest to serve? Usually one dish (one slow query) causes most of the waiting, and
fixing how that dish is made helps far more than any new equipment. Settings are the
equipment; queries are the recipes. Fix recipes first.
:::

Performance work in PostgreSQL has a clear order of impact:

1. **Queries and indexes** (Chapters 3–5): a missing index or a bad query plan can be 1,000×
   slower. Nothing else comes close.
2. **Schema and data design**: row width, data types, partitioning, denormalized read models.
3. **Connection management**: pooling, short transactions.
4. **Configuration**: memory, planner costs, WAL and checkpoints. Usually a 10–50% gain once the
   defaults are replaced with sensible values; rarely more.
5. **Hardware**: more RAM, faster disks, more CPUs.

The workflow is always: **measure → find the biggest cost → change one thing → measure again.**
This chapter gives you the measuring tools and the settings worth knowing.

## Key Settings

:::eli10 The kitchen's equipment list
A kitchen has a big shared fridge (shared memory), a small cutting board for each cook (memory
per operation), a list of how far away each cupboard is (planner costs) and a rule for how often
to write the recipe book to the safe (checkpoints). Getting the sizes roughly right matters;
getting them perfect does not.
:::

You can read any setting with `SHOW` or from `pg_settings`, which also tells you its unit and
how it can be changed (`context`):

```sql
SELECT name, setting, unit, context
FROM pg_settings
WHERE name IN ('shared_buffers', 'work_mem', 'maintenance_work_mem',
               'effective_cache_size', 'max_connections', 'random_page_cost',
               'max_wal_size', 'checkpoint_timeout')
ORDER BY name;
```

```text
         name         | setting | unit |  context
----------------------+---------+------+------------
 checkpoint_timeout   | 300     | s    | sighup
 effective_cache_size | 524288  | 8kB  | user
 maintenance_work_mem | 65536   | kB   | user
 max_connections      | 100     |      | postmaster
 max_wal_size         | 1024    | MB   | sighup
 random_page_cost     | 4       |      | user
 shared_buffers       | 16384   | 8kB  | postmaster
 work_mem             | 4096    | kB   | user
(8 rows)
```

`context` tells you what a change needs: `postmaster` = server restart, `sighup` = reload
(`SELECT pg_reload_conf()`), `user` = can be set per session, per role or per database with
`SET`, `ALTER ROLE … SET` or `ALTER DATABASE … SET`. `shared_buffers = 16384` with unit `8kB`
means 128 MB.

### Memory

| Setting | What it is | Starting point (dedicated server) |
|---|---|---|
| `shared_buffers` | PostgreSQL's own page cache, shared by all sessions | 25% of RAM (8 GB on a 32 GB server) |
| `effective_cache_size` | A *hint* to the planner: shared_buffers + OS cache. Allocates nothing | 50–75% of RAM |
| `work_mem` | Memory per sort, hash or bitmap operation, **per plan node, per process** | 16–64 MB; raise per session for reports |
| `hash_mem_multiplier` | Hash tables may use work_mem × this (default 2.0) | Keep 2.0 |
| `maintenance_work_mem` | For VACUUM, CREATE INDEX, ALTER TABLE ADD FOREIGN KEY | 1–2 GB |
| `autovacuum_work_mem` | Per autovacuum worker; -1 means use maintenance_work_mem | Set if workers × maintenance_work_mem is too much |

Why only 25% for `shared_buffers`? PostgreSQL reads files through the operating system, which
keeps its own cache of recently read file pages. The two caches together hold your hot data.
Very large `shared_buffers` values double-cache data and make checkpoints heavier; 25–40% is the
usual sweet spot. Managed services pick a value for you based on instance size.

:::warning work_mem multiplies
`work_mem` is not per connection. A complex query can have five sort and hash nodes, each
allowed `work_mem` (hash nodes twice that), and parallel workers each get their own. With 200
connections × 3 nodes × 64 MB you could ask for 38 GB. Keep the global value moderate and raise
it only where needed: `ALTER ROLE reporting SET work_mem = '256MB'`, or `SET LOCAL work_mem`
inside one transaction.
:::

You can see `work_mem` decide between an in-memory sort and a sort that spills to disk:

```sql
CREATE TABLE big (id int PRIMARY KEY, customer_id int, total numeric);
INSERT INTO big SELECT g, g % 5000, g % 997 FROM generate_series(1, 100000) g;
ANALYZE big;
SET work_mem = '64kB';
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
SELECT * FROM big ORDER BY total, id;
SET work_mem = '16MB';
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
SELECT * FROM big ORDER BY total, id;
```

```text
SET

                      QUERY PLAN
-------------------------------------------------------
 Sort (actual rows=100000.00 loops=1)
   Sort Key: total, id
   Sort Method: external merge  Disk: 2312kB
   ->  Seq Scan on big (actual rows=100000.00 loops=1)
(4 rows)

SET

                      QUERY PLAN
-------------------------------------------------------
 Sort (actual rows=100000.00 loops=1)
   Sort Key: total, id
   Sort Method: quicksort  Memory: 6198kB
   ->  Seq Scan on big (actual rows=100000.00 loops=1)
(4 rows)
```

`Sort Method: external merge  Disk: 2312kB` means the sort did not fit and wrote temporary
files. With enough memory it is a `quicksort` in memory. In production, set
`log_temp_files = '10MB'` to log every query that spills more than 10 MB, and check
`temp_files` / `temp_bytes` in `pg_stat_database`.

### Planner cost settings

| Setting | Default | Why change it |
|---|---|---|
| `random_page_cost` | 4.0 | On SSD/NVMe random reads are nearly as cheap as sequential: set **1.1–1.5**, so the planner uses indexes more readily |
| `seq_page_cost` | 1.0 | Leave it; other costs are relative to it |
| `effective_io_concurrency` | 16 (18+) | Concurrent prefetch requests for bitmap heap scans; 200 is common on SSDs |
| `default_statistics_target` | 100 | Raise per column (`ALTER TABLE … ALTER COLUMN … SET STATISTICS 500`) for skewed data |
| `jit` | on | JIT compilation helps long analytical queries but can add 10–100 ms to short ones; many OLTP systems turn it off |

### WAL and checkpoints

Every change is written to the WAL first (Chapter 1). At a **checkpoint**, all dirty pages are
flushed to the data files so old WAL can be recycled. Checkpoints that happen too often cause
write spikes and extra WAL, because the first change to each page after a checkpoint writes the
whole 8 KB page into the WAL (a *full-page image*).

| Setting | Default | Typical production value |
|---|---|---|
| `max_wal_size` | 1 GB | 4–16 GB, so checkpoints are triggered by time, not WAL volume |
| `checkpoint_timeout` | 5 min | 15 min |
| `checkpoint_completion_target` | 0.9 | Keep (spreads writes over 90% of the interval) |
| `wal_compression` | off | `lz4` or `zstd` (15+): smaller full-page images |
| `wal_buffers` | -1 (auto) | Keep auto |
| `synchronous_commit` | on | `off` per transaction for data you can afford to lose (last few hundred ms on a crash), never globally for money |

Check whether checkpoints are triggered by time (good) or by WAL size (raise `max_wal_size`).
Since PostgreSQL 17 these counters live in `pg_stat_checkpointer`:

```pgsql
SELECT num_timed, num_requested, write_time, sync_time, buffers_written
FROM pg_stat_checkpointer;
-- num_requested much larger than num_timed => max_wal_size is too small
```

:::note Asynchronous I/O in PostgreSQL 18
PostgreSQL 18 adds an asynchronous I/O subsystem controlled by `io_method`: `worker` (the new
default, background I/O workers), `io_uring` (Linux, when built with liburing) or `sync` (the
old behaviour). It speeds up sequential scans, bitmap heap scans and VACUUM, especially on
cloud storage with high latency. `io_workers` (default 3) sets the number of workers.
:::

### Connections

`max_connections` (default 100) is the hard limit on server processes for clients. Each
connection is a full operating system process using several MB, plus memory for every query it
runs. Raising it to 2,000 so that every application instance can hold 50 connections is the
most common configuration mistake. The next section explains why, and what to do instead.

A sensible, documented starting `postgresql.conf` for a dedicated 32 GB, 8-core, SSD server
running OLTP traffic:

```pgsql
shared_buffers = '8GB'
effective_cache_size = '24GB'
work_mem = '32MB'
maintenance_work_mem = '2GB'
random_page_cost = 1.1
effective_io_concurrency = 200
max_connections = 200              -- behind PgBouncer
max_wal_size = '8GB'
checkpoint_timeout = '15min'
wal_compression = 'zstd'
max_parallel_workers_per_gather = 2
jit = off                          -- OLTP: avoid JIT start-up cost on short queries
log_min_duration_statement = '500ms'
log_temp_files = '10MB'
log_lock_waits = on
log_checkpoints = on               -- on by default since 15
log_autovacuum_min_duration = '10s'
shared_preload_libraries = 'pg_stat_statements'
```

Tools such as PGTune produce similar starting points from your hardware. Treat them as a
baseline, then adjust using measurements.

## Finding the Worst Queries: pg_stat_statements

:::eli10 A receipt for every dish
Imagine the canteen kept a receipt for every dish it served: how many times, how long each
took in total. At the end of the week you sort the receipts by "total time" and the top three
dishes are where all the waiting comes from. pg_stat_statements is that pile of receipts.
:::

`pg_stat_statements` (Chapter 12) records statistics for every **normalized** query: constants
are replaced by `$1`, `$2`, so `WHERE customer_id = 42` and `WHERE customer_id = 43` are one
entry. It must be in `shared_preload_libraries`; then `CREATE EXTENSION pg_stat_statements` in
the database you query it from.

```sql
CREATE EXTENSION pg_stat_statements;
CREATE TABLE big (id int PRIMARY KEY, customer_id int, total numeric);
INSERT INTO big SELECT g, g % 5000, g % 997 FROM generate_series(1, 100000) g;
SELECT sum(total) FROM big WHERE customer_id = 42;
SELECT sum(total) FROM big WHERE customer_id = 43;
SELECT sum(total) FROM big WHERE customer_id = 44;
SELECT * FROM big WHERE id = 7;
SELECT calls, rows, left(query, 55) AS query
FROM pg_stat_statements
WHERE query LIKE 'SELECT%big%'
ORDER BY calls DESC;
```

```text
 calls | rows |                       query
-------+------+---------------------------------------------------
     3 |    3 | SELECT sum(total) FROM big WHERE customer_id = $1
     1 |    1 | SELECT * FROM big WHERE id = $1
(2 rows)
```

The three `customer_id` queries became one entry with `calls = 3`. The columns you will use:

| Column | Meaning |
|---|---|
| `calls`, `rows` | Executions and total rows returned or affected |
| `total_exec_time`, `mean_exec_time`, `max_exec_time`, `stddev_exec_time` | Execution time in ms |
| `total_plan_time` | Planning time (only if `pg_stat_statements.track_planning = on`) |
| `shared_blks_hit`, `shared_blks_read` | Buffer cache hits and reads from the OS/disk |
| `temp_blks_written` | Spilled to temporary files (raise work_mem or fix the query) |
| `wal_bytes` | WAL generated (heavy writers) |
| `stats_since` (17+) | When this entry started collecting |

The core workflow query: **top statements by total time**. A query that takes 2 ms but runs
10 million times a day costs more than a 30-second report that runs once:

```pgsql
SELECT round(total_exec_time::numeric / 1000, 1)            AS total_s,
       calls,
       round(mean_exec_time::numeric, 2)                     AS mean_ms,
       round(100 * total_exec_time / sum(total_exec_time) OVER (), 1) AS pct,
       round(100.0 * shared_blks_hit
             / nullif(shared_blks_hit + shared_blks_read, 0), 1)       AS hit_pct,
       left(query, 70)                                        AS query
FROM pg_stat_statements
ORDER BY total_exec_time DESC
LIMIT 10;
```

On a production server the result might look like this (your numbers will differ):

```text
 total_s |  calls   | mean_ms | pct  | hit_pct | query
---------+----------+---------+------+---------+--------------------------------------
  9832.4 | 41022361 |    0.24 | 38.1 |   100.0 | SELECT id, status FROM orders WHERE
  5110.9 |     1873 | 2728.73 | 19.8 |    61.4 | SELECT date_trunc($1, o.ordered_at)
  2290.2 |   418002 |    5.48 |  8.9 |    99.2 | UPDATE carts SET updated_at = now()
```

Read it like this: row 1 is cheap per call but 38% of all database time, so shaving it from
0.24 ms to 0.1 ms (an index-only scan, or caching in the app) is a big win. Row 2 is a slow
report reading from disk (61% hit ratio): a candidate for a better index, a materialized view or
a read replica. Row 3 runs half a million times: maybe the app updates `updated_at` on every page
view and could batch it.

:::tip Reset and compare
`SELECT pg_stat_statements_reset()` clears the statistics. Take snapshots (copy the view into a
table with a timestamp every hour) so you can answer "what changed since yesterday's deploy?"
Monitoring products and managed dashboards (Amazon RDS Performance Insights, Cloud SQL Query
Insights, Azure Query Store) are built on this same data. Watch out for queries built with
string concatenation instead of parameters: each different literal list (`IN (1,2,3)` vs
`IN (1,2,3,4)`) becomes its own entry. PostgreSQL 18 merges `IN` lists of different lengths into
one entry, which helps a lot.
:::

### Logging slow queries and their plans

pg_stat_statements tells you *which* queries are slow on average. To catch individual slow
executions with their parameters and plans, use the log:

```pgsql
-- Log every statement slower than 500 ms (with its duration)
ALTER SYSTEM SET log_min_duration_statement = '500ms';
-- Or log a sample of all statements, for traffic analysis
ALTER SYSTEM SET log_min_duration_sample = '50ms';
ALTER SYSTEM SET log_statement_sample_rate = 0.01;

-- auto_explain: also log the plan of slow statements
ALTER SYSTEM SET session_preload_libraries = 'auto_explain';
ALTER SYSTEM SET auto_explain.log_min_duration = '1s';
ALTER SYSTEM SET auto_explain.log_analyze = on;       -- actual rows/loops; adds overhead
ALTER SYSTEM SET auto_explain.log_buffers = on;
ALTER SYSTEM SET auto_explain.log_timing = off;       -- avoid most of the timing overhead
SELECT pg_reload_conf();
```

The log then contains entries like this:

```text
LOG:  duration: 2871.553 ms  plan:
  Query Text: SELECT * FROM orders WHERE customer_ref = $1 ORDER BY ordered_at DESC LIMIT 20
  Limit  (cost=0.43..1290.11 rows=20 width=64) (actual rows=20.00 loops=1)
    Buffers: shared hit=1102 read=40211
    ->  Index Scan Backward using orders_ordered_at_idx on orders ...
          Filter: (customer_ref = '8b31…'::text)
          Rows Removed by Filter: 1840112
```

Here the planner walked the `ordered_at` index backwards hoping to find 20 matching rows
quickly, and had to skip 1.8 million rows. An index on `(customer_ref, ordered_at)` would fix it.
Chapter 5 covers reading such plans; Chapter 15 works through this exact kind of problem.

## Indexes from the Statistics Views

:::eli10 Which doors does anyone use?
A school that tracks every door can tell which doors are always crowded (add another door) and
which doors no one has opened in a year (brick them up; they cost heating money). The statistics
views track how often each table is scanned and each index is used.
:::

`pg_stat_user_tables` counts sequential and index scans per table; `pg_stat_user_indexes`
counts scans per index:

```sql
CREATE TABLE big (id int PRIMARY KEY, customer_id int, total numeric);
INSERT INTO big SELECT g, g % 5000, g % 997 FROM generate_series(1, 100000) g;
CREATE INDEX big_total_idx ON big (total);
ANALYZE big;
SELECT sum(total) FROM big WHERE customer_id = 42;
SELECT sum(total) FROM big WHERE customer_id = 43;
SELECT * FROM big WHERE id = 7;
SELECT pg_stat_force_next_flush();
SELECT relname, seq_scan, seq_tup_read, idx_scan,
       seq_tup_read / greatest(seq_scan, 1) AS avg_rows_per_seq_scan
FROM pg_stat_user_tables WHERE relname = 'big';
SELECT indexrelname, idx_scan, pg_size_pretty(pg_relation_size(indexrelid)) AS size
FROM pg_stat_user_indexes WHERE relname = 'big' ORDER BY indexrelname;
```

```text
 relname | seq_scan | seq_tup_read | idx_scan | avg_rows_per_seq_scan
---------+----------+--------------+----------+-----------------------
 big     |        4 |       300000 |        1 |                 75000
(1 row)

 indexrelname  | idx_scan |  size
---------------+----------+---------
 big_pkey      |        1 | 2208 kB
 big_total_idx |        0 | 2224 kB
(2 rows)
```

- A table with many sequential scans that each read many rows (`avg_rows_per_seq_scan` in the
  tens of thousands) is a **missing-index suspect**. Find the queries in pg_stat_statements.
  (Here the counts also include the scans done by `CREATE INDEX` and `ANALYZE`.)
- An index with `idx_scan = 0` since the last statistics reset is an **unused-index suspect**.
  It slows every write, blocks HOT updates (Chapter 8) and takes space. Before dropping, check
  that it is not backing a constraint (primary key, unique), that stats were not reset recently
  (`stats_reset`), and that it is unused on **replicas** too: each server has its own counters.
  `last_idx_scan` (PostgreSQL 16+) tells you when it was last used.

```pgsql
-- Unused, non-unique indexes, biggest first
SELECT s.relname AS table_name, s.indexrelname AS index_name,
       pg_size_pretty(pg_relation_size(s.indexrelid)) AS size, s.last_idx_scan
FROM pg_stat_user_indexes s
JOIN pg_index i ON i.indexrelid = s.indexrelid
WHERE s.idx_scan = 0 AND NOT i.indisunique AND NOT i.indisprimary
ORDER BY pg_relation_size(s.indexrelid) DESC;
```

## Connection Pooling

:::eli10 Too many cooks
A kitchen with 8 stoves cooks fastest with about 8 to 16 cooks. Put 500 cooks in it and they
spend all their time bumping into each other and waiting for a stove; fewer meals come out, not
more. A connection pooler is the door manager: it lets in only as many cooks as the kitchen can
use, and the others wait outside for a moment.
:::

Each PostgreSQL connection is a process. Thousands of them cost memory (several MB each, more
with big catalogs and prepared statements), CPU for context switching, and contention on shared
structures such as the lock manager and snapshot computation. Throughput peaks at a fairly small
number of **active** connections, roughly 2–4 × CPU cores for typical OLTP, and then falls.

Meanwhile, modern apps open many connections: 30 Node.js containers × a pool of 20 = 600, and
serverless functions can open one per invocation. The answer is a **connection pooler** between
the app and the database:

```mermaid
flowchart LR
  A1["API instance 1: pool of 20"] --> P["PgBouncer: 1000 client connections"]
  A2["API instance 2: pool of 20"] --> P
  A3["Serverless functions"] --> P
  P -->|"about 40 server connections"| DB["PostgreSQL: max_connections 200"]
```

**PgBouncer** is the standard. Its pool mode decides when a server connection is returned to
the pool:

| Mode | Server connection is held for | Works with |
|---|---|---|
| `session` | The whole client session | Everything, but little pooling benefit |
| `transaction` | One transaction | Most apps. Session state (SET, advisory locks, LISTEN, temp tables) does not survive between transactions |
| `statement` | One statement | Autocommit only; no multi-statement transactions |

```pgsql
; pgbouncer.ini
[databases]
shop = host=10.0.1.5 port=5432 dbname=shop

[pgbouncer]
listen_port = 6432
auth_type = scram-sha-256
pool_mode = transaction
max_client_conn = 2000          ; clients PgBouncer accepts
default_pool_size = 40          ; server connections per database/user pair
reserve_pool_size = 10
server_idle_timeout = 300
max_prepared_statements = 200   ; PgBouncer 1.21+: protocol-level prepared statements
```

:::warning Transaction mode rules for application code
In transaction mode, consecutive transactions from one client may run on different server
connections. So: use `SET LOCAL` instead of `SET` (the RLS helper in Chapter 10 does this), take
advisory locks with the `pg_advisory_xact_lock` variants, do not rely on `LISTEN/NOTIFY` or
session temp tables through the pooler, and enable `max_prepared_statements` (PgBouncer 1.21+)
if your driver uses named prepared statements. Run migrations through a direct connection, not
the pooler.
:::

Other options: managed poolers (Amazon RDS Proxy, Supabase Supavisor, Neon's built-in PgBouncer,
Azure's built-in PgBouncer), **PgCat** and **Odyssey** (multi-threaded poolers with load
balancing), and the application's own pool (node-postgres `Pool`). Size the app pools so that
`instances × pool size` is at most what the pooler accepts, and the pooler's server pool fits
the database. Volume 4, Chapter 9 covers pools in Node.js and serverless.

### Caching

The fastest query is the one you do not send. Once queries are efficient, a cache in front of
hot, rarely changing data (product catalog, configuration, rendered pages) removes load
entirely: in the app's memory, in Redis (Volume 5, Chapter 4), or at the CDN. Materialized views
(Volume 2, Chapter 4) are a cache inside the database for expensive aggregates. Every cache
needs an invalidation story; Volume 5, Chapter 12 covers the patterns.

## Monitoring and Alerting

:::eli10 The car dashboard
A car dashboard shows only a few dials: speed, fuel, engine temperature, and warning lights. You
glance at it while driving, and a red light tells you to stop before the engine breaks. A
database dashboard is the same: a handful of graphs and a few alarms.
:::

Graph these continuously (Prometheus with `postgres_exporter`, Datadog, Grafana Cloud, pganalyze,
or your provider's built-in monitoring), and alert on the ones marked:

| Metric | Where it comes from | Alert when |
|---|---|---|
| Connections by state | `pg_stat_activity` grouped by `state` | total > 80% of `max_connections` |
| Transactions per second | `xact_commit + xact_rollback` delta in `pg_stat_database` | sudden drop or spike |
| Rollback ratio, deadlocks | `xact_rollback`, `deadlocks` in `pg_stat_database` | rising trend |
| Cache hit ratio | `blks_hit / (blks_hit + blks_read)` | OLTP falls below ~99% |
| Query latency | pg_stat_statements mean/percentiles, or app-side metrics | p95 over target |
| Long-running transactions | `now() - xact_start` in `pg_stat_activity` | > 5–15 min |
| Idle in transaction | `state = 'idle in transaction'` | any older than a few minutes |
| Lock waits | `wait_event_type = 'Lock'` in `pg_stat_activity` | waits > 30 s |
| Replication lag | `pg_stat_replication` (Chapter 14) | > your RPO / read-staleness budget |
| Replication slots | `pg_replication_slots` retained WAL | inactive slot or WAL growing |
| Transaction ID age | `age(datfrozenxid)` (Chapter 8) | > 500 million |
| Dead tuples, bloat | `pg_stat_user_tables` | large tables > 20% dead for hours |
| Disk space | OS / provider metrics | > 80% full, or growing fast |
| Checkpoints, temp files | `pg_stat_checkpointer`, `pg_stat_database.temp_bytes` | requested checkpoints, rising temp usage |

The cache hit ratio from `pg_stat_database` (counters since the last reset):

```sql
SELECT datname, blks_hit, blks_read,
       round(100.0 * blks_hit / nullif(blks_hit + blks_read, 0), 2) AS hit_pct,
       xact_commit, xact_rollback, deadlocks, temp_files
FROM pg_stat_database
WHERE datname = current_database();
```

The browser database is brand new, so its numbers are small and change with every query you
run; on a production OLTP server you want `hit_pct` above 99%. PostgreSQL 16 added `pg_stat_io`,
which breaks I/O down by backend type and context (normal queries, VACUUM, bulk reads), so you
can see *who* is doing the reading.

### What is running right now: pg_stat_activity

```pgsql
SELECT pid, usename, application_name, state,
       now() - xact_start  AS xact_age,
       now() - query_start AS query_age,
       wait_event_type, wait_event,
       left(query, 60) AS query
FROM pg_stat_activity
WHERE backend_type = 'client backend' AND state <> 'idle'
ORDER BY xact_start NULLS LAST;
```

Example output during an incident:

```text
  pid  | usename | state               | xact_age | wait_event_type | query
-------+---------+---------------------+----------+-----------------+--------------------
 51022 | app     | idle in transaction | 00:41:10 | Client          | SELECT * FROM invoi
 51388 | migrate | active              | 00:02:03 | Lock            | ALTER TABLE invoice
 51401 | app     | active              | 00:01:58 | Lock            | SELECT id FROM invo
```

A session has sat idle inside a transaction for 41 minutes holding a lock on `invoices`; a
migration waits for it; and every new query on `invoices` now queues behind the migration.
`pg_blocking_pids(pid)` shows who blocks whom (Chapter 7). The immediate fix is
`SELECT pg_terminate_backend(51022)`; the lasting fixes are `idle_in_transaction_session_timeout`
and `lock_timeout` on migrations.

### Timeouts as guard rails

```pgsql
ALTER ROLE app_user SET statement_timeout = '15s';                 -- kill runaway queries
ALTER ROLE app_user SET idle_in_transaction_session_timeout = '60s';
ALTER ROLE app_user SET lock_timeout = '5s';                       -- fail fast on locks
ALTER DATABASE shop SET transaction_timeout = '5min';              -- PostgreSQL 17+
ALTER ROLE reporting SET statement_timeout = '10min';              -- reports get longer
```

A query hitting the limit fails with `ERROR: canceling statement due to statement timeout`.
That is the point: one bad query fails instead of exhausting the connection pool and taking the
whole site down. (The browser database runs in a single process without timers, so these
settings cannot be demonstrated there.)

## A Repeatable Tuning Workflow

:::eli10 A doctor's checklist
A good doctor does not guess. They ask where it hurts, measure, try one treatment, and check
again. Tuning a database works the same way.
:::

1. **Define the symptom with numbers**: "p95 of the orders API went from 80 ms to 900 ms after
   Tuesday", not "the database is slow".
2. **Check the server**: CPU, memory, disk I/O and space, connections. Is it saturated or idle?
   An idle database with slow requests points at locks, the network or the app.
3. **Find the top queries** in pg_stat_statements by total time, and compare with an earlier
   snapshot.
4. **Explain** the worst one with `EXPLAIN (ANALYZE, BUFFERS)` on realistic parameters. Look for
   bad estimates, sequential scans on big tables, filters removing many rows, spills to disk.
5. **Fix the cause**: an index, a rewritten query, fresh or extended statistics, a smaller
   result, caching, or a schema change. Settings only when the evidence points at them (temp
   files → work_mem; requested checkpoints → max_wal_size).
6. **Verify**: same EXPLAIN, same metric. Keep the before/after in the pull request.
7. **Prevent**: add the query to a performance test, an alert, or a lint rule.

## Practice

:::question Q1. Why is shared_buffers usually set to about 25% of RAM rather than 80%?
**Answer:** PostgreSQL also benefits from the operating system's file cache, which holds data
pages too. A huge shared_buffers double-caches data, leaves less memory for work_mem and the OS,
and makes checkpoints heavier. 25–40% plus a correct effective_cache_size is the usual balance.
:::

:::question Q2. What does effective_cache_size allocate?
**Answer:** Nothing. It is only an estimate given to the planner of how much data is likely to
be cached (shared_buffers plus OS cache). A higher value makes index scans look cheaper.
:::

:::question Q3. A query plan shows "Sort Method: external merge Disk: 850MB". What does it mean and what are your options?
**Answer:** The sort did not fit in work_mem and spilled to temporary files. Options: avoid the
sort (an index that returns rows in the needed order, or a smaller result), raise work_mem for
this session or role (`SET LOCAL work_mem = '1GB'`), or reduce the data sorted. Avoid raising
the global work_mem a lot, because it applies per node per process.
:::

:::question Q4. In pg_stat_statements, query A has mean_exec_time 0.3 ms and calls 50,000,000; query B has mean 4,000 ms and calls 500. Which costs more database time?
**Answer:** A: 0.3 ms × 50,000,000 = 15,000 s. B: 4,000 ms × 500 = 2,000 s. Sorting by
total_exec_time shows A as the bigger target, even though B looks scarier per call.
:::

:::question Q5. Why can raising max_connections from 200 to 2000 make an app slower?
**Answer:** Each connection is a process with its own memory; thousands of active ones compete
for CPU, locks and snapshot computation, so throughput drops after a modest number of active
connections. Memory per connection (including work_mem per query) can also exhaust RAM. A pooler
keeps the number of server connections near the optimum while accepting many clients.
:::

:::question Q6. Which features break behind PgBouncer in transaction mode?
**Answer:** Anything that depends on session state across transactions: `SET` (use `SET LOCAL`),
session-level advisory locks, `LISTEN/NOTIFY`, temporary tables used across transactions,
`WITH HOLD` cursors, and named prepared statements unless PgBouncer 1.21+ with
`max_prepared_statements` is used.
:::

:::question Q7. An index shows idx_scan = 0. List three checks before dropping it.
**Answer:** It is not a primary key or unique index (or backing a constraint); statistics were
not reset recently (check `stats_reset`); it is unused on every replica too, since counters are
per server. Also check `last_idx_scan` (16+) and whether it serves rare but important jobs such
as month-end reports.
:::

:::exercise Find the hungriest query family
The shop's dashboard runs a revenue-per-customer query with a different customer each time, plus
a product lookup. Using pg_stat_statements in the browser, run the customer query for customers
1 to 5 and the product lookup twice, then list the normalized statements with calls and rows,
most-called first.

**Solution**

```sql
CREATE EXTENSION pg_stat_statements;
SELECT sum(oi.quantity * oi.unit_price) FROM orders o
JOIN order_items oi ON oi.order_id = o.id WHERE o.customer_id = 1;
SELECT sum(oi.quantity * oi.unit_price) FROM orders o
JOIN order_items oi ON oi.order_id = o.id WHERE o.customer_id = 2;
SELECT sum(oi.quantity * oi.unit_price) FROM orders o
JOIN order_items oi ON oi.order_id = o.id WHERE o.customer_id = 3;
SELECT sum(oi.quantity * oi.unit_price) FROM orders o
JOIN order_items oi ON oi.order_id = o.id WHERE o.customer_id = 4;
SELECT sum(oi.quantity * oi.unit_price) FROM orders o
JOIN order_items oi ON oi.order_id = o.id WHERE o.customer_id = 5;
SELECT name, price FROM products WHERE id = 3;
SELECT name, price FROM products WHERE id = 9;
SELECT calls, rows, regexp_replace(left(query, 60), '\s+', ' ', 'g') AS query
FROM pg_stat_statements
WHERE query LIKE 'SELECT sum%' OR query LIKE 'SELECT name, price%'
ORDER BY calls DESC;
```

```text
 calls | rows |                            query
-------+------+--------------------------------------------------------------
     5 |    5 | SELECT sum(oi.quantity * oi.unit_price) FROM orders o JOIN o
     2 |    2 | SELECT name, price FROM products WHERE id = $1
(2 rows)
```

Five executions with different customer ids collapsed into one entry with `$1`. On a real
server you would add `total_exec_time` and `mean_exec_time` and sort by total time; in the
browser those timings are tiny and change on every run, so the example sorts by calls.
:::

:::exercise Make a report query stop spilling
A monthly report sorts 100,000 rows and the plan shows an external merge sort. The team does
not want to raise work_mem for the whole server. Reproduce the spill with `work_mem = '64kB'`,
then fix it for this one transaction only and prove the setting is gone afterwards.

**Solution**

```sql
CREATE TABLE report_rows (id int, region int, amount numeric);
INSERT INTO report_rows SELECT g, g % 50, g % 1000 FROM generate_series(1, 100000) g;
ANALYZE report_rows;
SET work_mem = '64kB';
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
SELECT * FROM report_rows ORDER BY amount DESC, id;
BEGIN;
SET LOCAL work_mem = '32MB';
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
SELECT * FROM report_rows ORDER BY amount DESC, id;
COMMIT;
SHOW work_mem;
```

```text
                          QUERY PLAN
---------------------------------------------------------------
 Sort (actual rows=100000.00 loops=1)
   Sort Key: amount DESC, id
   Sort Method: external merge  Disk: 2312kB
   ->  Seq Scan on report_rows (actual rows=100000.00 loops=1)
(4 rows)

BEGIN

SET

                          QUERY PLAN
---------------------------------------------------------------
 Sort (actual rows=100000.00 loops=1)
   Sort Key: amount DESC, id
   Sort Method: quicksort  Memory: 6198kB
   ->  Seq Scan on report_rows (actual rows=100000.00 loops=1)
(4 rows)

COMMIT

 work_mem
----------
 64kB
(1 row)
```

`SET LOCAL` lasts until the end of the transaction, so only the report gets 32 MB, and the
session is back to `64kB` afterwards. For a reporting role you could instead use
`ALTER ROLE reporting SET work_mem = '256MB'`.
:::

:::exercise Missing or unused?
The statistics views say: table `events` has `seq_scan = 48,210`, `seq_tup_read = 96,420,000,000`
and `n_live_tup = 2,000,000`; its index `events_payload_idx` has `idx_scan = 0`, 3 GB, last
stats reset 90 days ago, and the database has two read replicas. Work out the average rows read
per sequential scan, say what you would do next for each finding, and write the SQL that ranks
tables by rows read through sequential scans.

**Solution**

The average is 96,420,000,000 / 48,210 = 2,000,000 rows per scan: every sequential scan reads the
whole table, about 48,000 times. Next step: find the queries (pg_stat_statements, filtered on
`events`), EXPLAIN them, and add the index they need. For `events_payload_idx`: check it on both
replicas, check it is not unique or backing a constraint, then drop it with
`DROP INDEX CONCURRENTLY` (keep its definition in the migration so you can recreate it).

```sql
CREATE TABLE events (id int PRIMARY KEY, kind text);
INSERT INTO events SELECT g, 'k' || (g % 10) FROM generate_series(1, 50000) g;
SELECT count(*) FROM events WHERE kind = 'k3';
SELECT count(*) FROM events WHERE kind = 'k4';
SELECT pg_stat_force_next_flush();
SELECT relname, seq_scan, seq_tup_read,
       seq_tup_read / greatest(seq_scan, 1) AS avg_rows_per_scan,
       n_live_tup
FROM pg_stat_user_tables
WHERE seq_scan > 0
ORDER BY seq_tup_read DESC
LIMIT 5;
```

```text
 relname | seq_scan | seq_tup_read | avg_rows_per_scan | n_live_tup
---------+----------+--------------+-------------------+------------
 events  |        3 |       100000 |             33333 |      50000
(1 row)
```

Ranking by `seq_tup_read` finds the tables where sequential scanning does the most work. A table
of 50 rows scanned a million times does not matter; a table of millions scanned constantly does.
:::

:::remember
- Fix queries and indexes first; configuration gives tens of percent, a missing index gives
  orders of magnitude.
- Start with shared_buffers ≈ 25% of RAM, effective_cache_size ≈ 50–75%, moderate work_mem
  (it multiplies per node and per process), random_page_cost ≈ 1.1 on SSDs, larger max_wal_size.
- pg_stat_statements groups queries by shape; sort by total_exec_time to find where time goes.
- Log slow statements with log_min_duration_statement and their plans with auto_explain.
- Many sequential scans reading many rows suggest a missing index; idx_scan = 0 suggests an
  unused one, but check replicas and constraints first.
- Keep active connections near 2–4 × cores; put PgBouncer (transaction mode) in front, and use
  SET LOCAL and transaction-level advisory locks behind it.
- Graph connections, TPS, cache hit ratio, latency, long and idle transactions, lock waits,
  replication lag, slots, XID age, bloat and disk; set timeouts as guard rails.
- Tune in a loop: measure, change one thing, verify, prevent.
:::
