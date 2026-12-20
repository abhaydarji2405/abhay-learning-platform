# Table Partitioning

:::goals
- Explain what partitioning is and the problems it solves (and does not solve)
- Create range, list and hash partitioned tables, sub-partitions and a default partition
- Read EXPLAIN output to confirm partition pruning at planning time and at execution time
- Build indexes and constraints on partitioned tables, including the online index recipe
- Attach, detach and drop partitions to load data and enforce retention without big DELETEs
- Decide when partitioning helps, when it hurts, and how to automate partition creation
:::

## What Partitioning Is

:::eli10 One drawer per month
Imagine keeping every receipt your family ever got in one giant box. Finding last March's
receipts means digging through everything, and throwing away receipts from ten years ago means
picking them out one by one. Now imagine a cabinet with one drawer per month. To find March,
you open one drawer. To throw away 2015, you pull out those drawers and empty them in one go.
Partitioning gives a table one drawer per month (or per region, or per group of customers).
:::

A **partitioned table** is a parent table that stores no rows itself. Its rows live in child
tables called **partitions**, and each partition holds the rows whose **partition key** falls
in its range or list. Your application still reads and writes the parent; PostgreSQL routes
inserts to the right partition and skips partitions a query cannot need (**partition
pruning**).

```mermaid
flowchart TD
  A["Application: INSERT and SELECT on events"] --> P["events: partitioned table, no rows"]
  P --> J["events_2025_01: January rows"]
  P --> F["events_2025_02: February rows"]
  P --> M["events_2025_03: March rows"]
  P --> D["events_default: anything else"]
```

Partitioning helps with four concrete problems:

1. **Retention**: dropping a partition is instant and leaves no dead tuples, unlike
   `DELETE FROM events WHERE created_on < …` on 500 million rows.
2. **Queries that filter on the key** read only the relevant partitions.
3. **Maintenance per piece**: VACUUM, index builds and backups of old, unchanging partitions
   are smaller and rarer. Freezing a partition that never changes again happens once.
4. **Very large tables**: a single table is limited to 32 TB with default 8 KB pages; long
   before that, a 2 TB table with 2 TB of indexes is painful to operate.

It does **not** make a well-indexed point lookup faster: an index on a 1-billion-row table is
only a few levels deeper than one on a 10-million-row table.

## Range Partitioning

:::eli10 Drawers labelled with dates
Each drawer has a label "from 1 March up to, but not including, 1 April". A receipt dated
15 March goes in that drawer. Every date belongs in exactly one drawer, with no gaps and no
overlaps.
:::

Range partitioning is the most common kind: by time for events, logs, orders and metrics.
Bounds are **inclusive at the start and exclusive at the end** (`FROM … TO …`), so monthly
partitions line up without gaps.

```sql
-- expect: error
CREATE TABLE events (
  id         bigint GENERATED ALWAYS AS IDENTITY,
  created_on date NOT NULL,
  kind       text NOT NULL,
  PRIMARY KEY (id, created_on)
) PARTITION BY RANGE (created_on);

CREATE TABLE events_2025_01 PARTITION OF events
  FOR VALUES FROM ('2025-01-01') TO ('2025-02-01');
CREATE TABLE events_2025_02 PARTITION OF events
  FOR VALUES FROM ('2025-02-01') TO ('2025-03-01');
CREATE TABLE events_2025_03 PARTITION OF events
  FOR VALUES FROM ('2025-03-01') TO ('2025-04-01');

INSERT INTO events (created_on, kind)
SELECT date '2025-01-01' + (g % 90), (ARRAY['view', 'click', 'buy'])[1 + g % 3]
FROM generate_series(1, 90000) g;

SELECT tableoid::regclass AS partition, count(*), min(created_on), max(created_on)
FROM events GROUP BY 1 ORDER BY 1;

INSERT INTO events (created_on, kind) VALUES ('2025-05-01', 'view');
```

```text
   partition    | count |    min     |    max
----------------+-------+------------+------------
 events_2025_01 | 31000 | 2025-01-01 | 2025-01-31
 events_2025_02 | 28000 | 2025-02-01 | 2025-02-28
 events_2025_03 | 31000 | 2025-03-01 | 2025-03-31
(3 rows)

ERROR:  no partition of relation "events" found for row
DETAIL:  Partition key of the failing row contains (created_on) = (2025-05-01).
```

`tableoid::regclass` shows which partition each row physically lives in. A row with no
matching partition is rejected, which is often what you want (it catches bad dates) but means
**partitions must exist before data arrives**. Automate their creation (see the end of this
chapter).

:::warning The primary key must include the partition key
PostgreSQL has no global indexes: each partition has its own indexes. A unique constraint can
only be guaranteed if every possible duplicate would land in the same partition, so **primary
keys and unique constraints must include all partition key columns**. That is why the example
uses `PRIMARY KEY (id, created_on)`. Uniqueness of `id` alone is then only guaranteed by the
identity sequence, not by a constraint. If you need a globally unique business key (an order
number), enforce it in a separate non-partitioned lookup table.
:::

## Partition Pruning

:::eli10 Only opening the right drawer
If someone asks "how many receipts from 14 February?", you do not open every drawer. You look
at the labels and open only February. The database reads the partition labels the same way
before it reads any rows.
:::

When a query's `WHERE` clause constrains the partition key, the planner compares the condition
with each partition's bounds and removes partitions that cannot match. EXPLAIN shows only the
survivors:

```sql
CREATE TABLE events (
  id bigint GENERATED ALWAYS AS IDENTITY, created_on date NOT NULL, kind text NOT NULL
) PARTITION BY RANGE (created_on);
CREATE TABLE events_2025_01 PARTITION OF events
  FOR VALUES FROM ('2025-01-01') TO ('2025-02-01');
CREATE TABLE events_2025_02 PARTITION OF events
  FOR VALUES FROM ('2025-02-01') TO ('2025-03-01');
CREATE TABLE events_2025_03 PARTITION OF events
  FOR VALUES FROM ('2025-03-01') TO ('2025-04-01');
INSERT INTO events (created_on, kind)
SELECT date '2025-01-01' + (g % 90), (ARRAY['view', 'click', 'buy'])[1 + g % 3]
FROM generate_series(1, 90000) g;
ANALYZE events;
EXPLAIN (COSTS OFF)
SELECT count(*) FROM events
WHERE created_on >= '2025-02-10' AND created_on < '2025-02-17';
EXPLAIN (COSTS OFF)
SELECT count(*) FROM events WHERE kind = 'buy';
```

```text
                                         QUERY PLAN
--------------------------------------------------------------------------------------------
 Aggregate
   ->  Seq Scan on events_2025_02 events
         Filter: ((created_on >= '2025-02-10'::date) AND (created_on < '2025-02-17'::date))
(3 rows)

                   QUERY PLAN
-------------------------------------------------
 Aggregate
   ->  Append
         ->  Seq Scan on events_2025_01 events_1
               Filter: (kind = 'buy'::text)
         ->  Seq Scan on events_2025_02 events_2
               Filter: (kind = 'buy'::text)
         ->  Seq Scan on events_2025_03 events_3
               Filter: (kind = 'buy'::text)
(8 rows)
```

The first query touches only February. The second does not filter on `created_on`, so it
scans **all** partitions: no worse than one big table, but no better either.

### Pruning at execution time

Sometimes the value is not known when the plan is made: a parameter in a prepared statement
with a generic plan, a value from a subquery, or `now()`. PostgreSQL then prunes when the
query starts (or for each rescan of a nested loop) and reports it as **Subplans Removed**:

```sql
CREATE TABLE events (
  id bigint GENERATED ALWAYS AS IDENTITY, created_on date NOT NULL, kind text NOT NULL
) PARTITION BY RANGE (created_on);
CREATE TABLE events_2025_01 PARTITION OF events
  FOR VALUES FROM ('2025-01-01') TO ('2025-02-01');
CREATE TABLE events_2025_02 PARTITION OF events
  FOR VALUES FROM ('2025-02-01') TO ('2025-03-01');
CREATE TABLE events_2025_03 PARTITION OF events
  FOR VALUES FROM ('2025-03-01') TO ('2025-04-01');
INSERT INTO events (created_on, kind)
SELECT date '2025-01-01' + (g % 90), (ARRAY['view', 'click', 'buy'])[1 + g % 3]
FROM generate_series(1, 90000) g;
ANALYZE events;
PREPARE by_day(date) AS SELECT count(*) FROM events WHERE created_on = $1;
SET plan_cache_mode = force_generic_plan;   -- simulate a reused prepared statement
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
EXECUTE by_day('2025-02-14');
```

```text
                                  QUERY PLAN
-------------------------------------------------------------------------------
 Aggregate (actual rows=1.00 loops=1)
   ->  Append (actual rows=1000.00 loops=1)
         Subplans Removed: 2
         ->  Seq Scan on events_2025_02 events_1 (actual rows=1000.00 loops=1)
               Filter: (created_on = $1)
               Rows Removed by Filter: 27000
(6 rows)
```

The generic plan includes all three partitions, but at execution time two were removed
because `$1` was known by then. ORMs and drivers that use prepared statements rely on this.

:::warning Write conditions the planner can use
Pruning needs a condition directly on the key column, compared with something constant or
stable. These defeat it:

- A function on the column: `WHERE date_trunc('month', created_at) = '2025-02-01'`.
  Write the range instead: `created_at >= '2025-02-01' AND created_at < '2025-03-01'`.
- A cast of the column to another type, or comparing a `timestamptz` key with a `date` in a
  way that needs the session time zone. Partition `timestamptz` data on UTC boundaries and
  compare with `timestamptz` literals.
- An `OR` with a condition on another column.

`enable_partition_pruning` (on by default) turns the feature off for debugging.
:::

## List and Hash Partitioning

:::eli10 Drawers by label or by lottery
List partitioning is like one drawer per country: you decide which labels go in which drawer.
Hash partitioning is like a lottery machine: each receipt's customer number is scrambled into
a drawer number, so the drawers fill up evenly, but you do not choose which customer goes
where.
:::

**List partitioning** puts explicit values into each partition. Good for a small set of known
values: region, country, tenant tier, status.

```sql
CREATE TABLE sales (
  id int GENERATED ALWAYS AS IDENTITY,
  region text NOT NULL,
  amount numeric(10,2) NOT NULL
) PARTITION BY LIST (region);
CREATE TABLE sales_europe PARTITION OF sales FOR VALUES IN ('UK', 'Ireland', 'Spain');
CREATE TABLE sales_asia   PARTITION OF sales FOR VALUES IN ('India', 'Japan', 'China');
CREATE TABLE sales_other  PARTITION OF sales DEFAULT;
INSERT INTO sales (region, amount)
SELECT c.country, sum(oi.quantity * oi.unit_price)
FROM customers c
JOIN orders o ON o.customer_id = c.id
JOIN order_items oi ON oi.order_id = o.id
GROUP BY c.country;
SELECT tableoid::regclass AS partition, region, amount
FROM sales ORDER BY partition, region;
```

```text
  partition   | region  | amount
--------------+---------+---------
 sales_europe | Ireland |  135.50
 sales_europe | Spain   |  476.99
 sales_europe | UK      |  391.45
 sales_asia   | China   | 1178.00
 sales_asia   | India   | 4680.91
 sales_asia   | Japan   |  949.45
 sales_other  | USA     | 5350.99
(7 rows)
```

The sales were copied from the shop data, grouped by customer country. Countries without a
listed partition went to the **default partition**.

**Hash partitioning** spreads rows evenly by a hash of the key. Use it when there is no
natural range or list but you want smaller pieces (to spread write load, or to keep each
partition's indexes small). Queries with `key = value` prune to one partition; range queries
cannot prune.

```sql
CREATE TABLE carts (id int, customer_id int NOT NULL) PARTITION BY HASH (customer_id);
CREATE TABLE carts_p0 PARTITION OF carts FOR VALUES WITH (MODULUS 4, REMAINDER 0);
CREATE TABLE carts_p1 PARTITION OF carts FOR VALUES WITH (MODULUS 4, REMAINDER 1);
CREATE TABLE carts_p2 PARTITION OF carts FOR VALUES WITH (MODULUS 4, REMAINDER 2);
CREATE TABLE carts_p3 PARTITION OF carts FOR VALUES WITH (MODULUS 4, REMAINDER 3);
INSERT INTO carts SELECT g, g % 1000 FROM generate_series(1, 100000) g;
SELECT tableoid::regclass AS partition, count(*) FROM carts GROUP BY 1 ORDER BY 1;
EXPLAIN (COSTS OFF) SELECT * FROM carts WHERE customer_id = 42;
```

```text
 partition | count
-----------+-------
 carts_p0  | 25900
 carts_p1  | 23400
 carts_p2  | 27600
 carts_p3  | 23100
(4 rows)

          QUERY PLAN
------------------------------
 Seq Scan on carts_p2 carts
   Filter: (customer_id = 42)
(2 rows)
```

:::note Changing the number of hash partitions
Going from 4 to 8 hash partitions means moving about half the rows, because the remainder of
each key changes. You can split one partition at a time (detach `MODULUS 4, REMAINDER 0`, create
`MODULUS 8, REMAINDER 0` and `MODULUS 8, REMAINDER 4`, then move its rows), but it is real work.
Pick a generous count up front (16 or 32 for a big table). PostgreSQL 18 has no built-in
`SPLIT PARTITION` or `MERGE PARTITIONS` command.
:::

### Sub-partitioning

A partition can itself be partitioned: for example by month, then each month by hash of
tenant. It is rarely needed; every level multiplies the number of tables to manage.

```pgsql
CREATE TABLE metrics (tenant_id int NOT NULL, ts timestamptz NOT NULL, value float8)
  PARTITION BY RANGE (ts);
CREATE TABLE metrics_2025_06 PARTITION OF metrics
  FOR VALUES FROM ('2025-06-01 00:00+00') TO ('2025-07-01 00:00+00')
  PARTITION BY HASH (tenant_id);
CREATE TABLE metrics_2025_06_h0 PARTITION OF metrics_2025_06
  FOR VALUES WITH (MODULUS 2, REMAINDER 0);
CREATE TABLE metrics_2025_06_h1 PARTITION OF metrics_2025_06
  FOR VALUES WITH (MODULUS 2, REMAINDER 1);
```

### The default partition and its trap

A default partition catches rows that match no other partition, so inserts never fail. The
catch: when you later add a partition, PostgreSQL must check that the default partition holds
no rows that belong in the new one. If it does, the command fails; if it does not, the check
still scans the whole default partition under a lock:

```sql
-- expect: error
CREATE TABLE events (id int, created_on date NOT NULL) PARTITION BY RANGE (created_on);
CREATE TABLE events_2025_01 PARTITION OF events
  FOR VALUES FROM ('2025-01-01') TO ('2025-02-01');
CREATE TABLE events_default PARTITION OF events DEFAULT;
INSERT INTO events VALUES (1, '2025-01-10'), (2, '2025-02-10');
SELECT tableoid::regclass AS partition, * FROM events ORDER BY id;
CREATE TABLE events_2025_02 PARTITION OF events
  FOR VALUES FROM ('2025-02-01') TO ('2025-03-01');
```

```text
   partition    | id | created_on
----------------+----+------------
 events_2025_01 |  1 | 2025-01-10
 events_default |  2 | 2025-02-10
(2 rows)

ERROR:  updated partition constraint for default partition "events_default" would be violated by some row
```

To fix it you would move February's rows out of the default partition in a transaction first.
For time-based data, many teams prefer **no default partition** plus monitoring that future
partitions exist: a failed insert is loud, while a default partition silently filling up is not.

## Indexes and Constraints

:::eli10 One index card box per drawer
Each drawer gets its own little index card box. When you say "make an index for the whole
cabinet", PostgreSQL makes one box per drawer and remembers that they belong together.
:::

An index created on the partitioned parent is a **partitioned index**: PostgreSQL creates a
matching index on every existing partition and on every partition added later.

```sql
CREATE TABLE events (id int, created_on date NOT NULL, kind text NOT NULL)
  PARTITION BY RANGE (created_on);
CREATE TABLE events_2025_01 PARTITION OF events
  FOR VALUES FROM ('2025-01-01') TO ('2025-02-01');
CREATE TABLE events_2025_02 PARTITION OF events
  FOR VALUES FROM ('2025-02-01') TO ('2025-03-01');
CREATE INDEX events_kind_idx ON events (kind);
CREATE TABLE events_2025_03 PARTITION OF events
  FOR VALUES FROM ('2025-03-01') TO ('2025-04-01');
SELECT tablename, indexname FROM pg_indexes
WHERE tablename LIKE 'events%' ORDER BY tablename;
```

```text
   tablename    |        indexname
----------------+-------------------------
 events         | events_kind_idx
 events_2025_01 | events_2025_01_kind_idx
 events_2025_02 | events_2025_02_kind_idx
 events_2025_03 | events_2025_03_kind_idx
(4 rows)
```

`CREATE INDEX` on a partitioned table cannot use `CONCURRENTLY`, and a plain `CREATE INDEX`
blocks writes to every partition while it builds. On a large live table use this online recipe
instead:

```sql
CREATE TABLE events (id int, created_on date NOT NULL, kind text NOT NULL)
  PARTITION BY RANGE (created_on);
CREATE TABLE events_2025_01 PARTITION OF events
  FOR VALUES FROM ('2025-01-01') TO ('2025-02-01');
CREATE TABLE events_2025_02 PARTITION OF events
  FOR VALUES FROM ('2025-02-01') TO ('2025-03-01');

-- 1. An empty, invalid index on the parent only (instant)
CREATE INDEX events_kind_idx ON ONLY events (kind);
SELECT indexrelid::regclass AS index, indisvalid FROM pg_index
WHERE indrelid = 'events'::regclass;

-- 2. Build each partition's index without blocking writes
CREATE INDEX CONCURRENTLY events_2025_01_kind_idx ON events_2025_01 (kind);
CREATE INDEX CONCURRENTLY events_2025_02_kind_idx ON events_2025_02 (kind);

-- 3. Attach them; when every partition has one, the parent index becomes valid
ALTER INDEX events_kind_idx ATTACH PARTITION events_2025_01_kind_idx;
ALTER INDEX events_kind_idx ATTACH PARTITION events_2025_02_kind_idx;
SELECT indexrelid::regclass AS index, indisvalid FROM pg_index
WHERE indrelid = 'events'::regclass;
```

The two checks print:

```text
      index      | indisvalid
-----------------+------------
 events_kind_idx | f
(1 row)

      index      | indisvalid
-----------------+------------
 events_kind_idx | t
(1 row)
```

Other constraint rules:

- `CHECK` and `NOT NULL` constraints on the parent apply to every partition.
- **Foreign keys from** a partitioned table work like on any table. **Foreign keys to** a
  partitioned table are supported since PostgreSQL 12 (the referenced key must be unique, so it
  must include the partition key).
- Since PostgreSQL 11, an `UPDATE` that changes the partition key moves the row to the right
  partition (internally a delete plus insert).
- `BEFORE` row triggers and statement triggers defined on the parent are cloned to partitions.

## Attaching, Detaching and Dropping Partitions

:::eli10 Swapping drawers in and out
You can prepare a full drawer on your desk, check it, then slide it into the cabinet. You can
pull an old drawer out and put it in the basement, or empty it into the bin. None of that
disturbs the other drawers.
:::

### Retention by dropping partitions

Compare the two ways to remove January's data:

```sql
CREATE TABLE events (id int, created_on date NOT NULL, payload text)
  PARTITION BY RANGE (created_on);
CREATE TABLE events_2025_01 PARTITION OF events
  FOR VALUES FROM ('2025-01-01') TO ('2025-02-01');
CREATE TABLE events_2025_02 PARTITION OF events
  FOR VALUES FROM ('2025-02-01') TO ('2025-03-01');
INSERT INTO events
SELECT g, date '2025-01-01' + (g % 59), repeat('x', 50) FROM generate_series(1, 59000) g;

-- The slow way: delete rows (scans, writes WAL for every row, leaves dead tuples)
DELETE FROM events WHERE created_on < '2025-02-01';
SELECT pg_stat_force_next_flush();
SELECT relname, n_live_tup, n_dead_tup FROM pg_stat_user_tables
WHERE relname = 'events_2025_01';

-- The fast way: drop the whole partition (a metadata change, instant)
DROP TABLE events_2025_01;
SELECT inhrelid::regclass AS remaining_partition FROM pg_inherits
WHERE inhparent = 'events'::regclass;
```

The stats query and the final query print:

```text
    relname     | n_live_tup | n_dead_tup
----------------+------------+------------
 events_2025_01 |          0 |      31000
(1 row)

 remaining_partition
---------------------
 events_2025_02
(1 row)
```

The `DELETE` left 31,000 dead tuples for VACUUM (Chapter 8) and wrote every deleted row to the
WAL. `DROP TABLE` on the partition removed the files in one step. To archive before dropping,
**detach** first: the partition becomes a normal table you can dump, copy to cold storage, or
keep for a while.

```pgsql
-- Brief lock only; queries on other partitions keep running (PostgreSQL 14+).
-- Cannot run inside a transaction block.
ALTER TABLE events DETACH PARTITION events_2025_01 CONCURRENTLY;
-- events_2025_01 is now a standalone table
\copy events_2025_01 TO 'events_2025_01.csv' CSV
DROP TABLE events_2025_01;
```

Without `CONCURRENTLY`, `DETACH PARTITION` takes an `ACCESS EXCLUSIVE` lock on the parent,
which blocks every query on the whole table while it waits for running queries to finish.

### Loading data by attaching a partition

To bulk-load a month of data without touching the live table, build the partition as a
separate table, load and index it, then attach it. Add a `CHECK` constraint matching the bounds
first: `ATTACH PARTITION` then skips the full validation scan, and the attach takes only a
`SHARE UPDATE EXCLUSIVE` lock on the parent (PostgreSQL 12+), so reads and writes continue.

```sql
CREATE TABLE events (id int, created_on date NOT NULL, kind text NOT NULL)
  PARTITION BY RANGE (created_on);
CREATE TABLE events_2025_03 PARTITION OF events
  FOR VALUES FROM ('2025-03-01') TO ('2025-04-01');

CREATE TABLE events_2025_04 (LIKE events INCLUDING DEFAULTS INCLUDING CONSTRAINTS);
INSERT INTO events_2025_04
SELECT g, date '2025-04-01' + (g % 30), 'view' FROM generate_series(1, 30000) g;
ALTER TABLE events_2025_04 ADD CONSTRAINT events_2025_04_bounds
  CHECK (created_on >= '2025-04-01' AND created_on < '2025-05-01');
ALTER TABLE events ATTACH PARTITION events_2025_04
  FOR VALUES FROM ('2025-04-01') TO ('2025-05-01');
ALTER TABLE events_2025_04 DROP CONSTRAINT events_2025_04_bounds;   -- now redundant
SELECT relid, parentrelid, isleaf, level FROM pg_partition_tree('events');
```

```text
     relid      | parentrelid | isleaf | level
----------------+-------------+--------+-------
 events         |             | f      |     0
 events_2025_03 | events      | t      |     1
 events_2025_04 | events      | t      |     1
(3 rows)
```

`pg_partition_tree()`, `pg_partition_root()` and `pg_partition_ancestors()` are the
functions to inspect a hierarchy (psql's `\d+ events` lists the partitions and bounds too).

## When Partitioning Helps and When It Hurts

:::eli10 Too many drawers
Twelve drawers for a year of receipts is handy. Ten thousand tiny drawers, one per hour, means
you spend all day reading labels. And if you keep asking questions that are not about dates
("all receipts from the bakery"), the date drawers do not help at all.
:::

| Good fit | Poor fit |
|---|---|
| Append-mostly data with a time key: events, logs, metrics, audit trails | A table of 5 million customers that fits comfortably in memory |
| Retention rules ("keep 13 months") | Most queries do not filter on the partition key |
| Queries almost always filter by the key (last 7 days, one tenant) | You need unique constraints on columns that exclude the key |
| Table is hundreds of GB and growing; VACUUM and index builds take hours | You would need thousands of partitions to get small pieces |

The costs to keep in mind:

- **Planning overhead**: the planner must consider every partition that survives pruning, and
  locks them. Queries that cannot prune get slower as the partition count grows. Each release
  has reduced this, but keep counts in the hundreds, not tens of thousands. Monthly or weekly
  ranges are usually enough; daily partitions suit very high volumes only.
- **No global indexes**, so lookups by a non-key column (`WHERE id = 123` on a table
  partitioned by date) probe every partition's index. Include the key in queries when you can
  (`WHERE id = 123 AND created_on = '2025-02-14'`), or keep a small lookup table.
- **More objects to manage**: partitions must be created ahead of time, and every DDL change
  touches all of them.
- **Partition-wise joins and aggregates** (joining two tables partitioned the same way,
  partition by partition) are off by default: `enable_partitionwise_join` and
  `enable_partitionwise_aggregate`. Turn them on when both sides share a partitioning scheme.

:::tip Choose the key from the queries and the retention rule
The partition key should be the column that (1) almost every important query filters on and
(2) your retention or archiving rule uses. For events that is the timestamp. For a multi-tenant
system with a few very large tenants, list partitioning by tenant tier or hash partitioning by
`tenant_id` can isolate the heavy ones. Volume 5, Chapter 11 compares partitioning with
sharding across servers.
:::

### Automating partition creation

Partitions must exist before rows arrive. Options:

- **pg_partman** (extension): creates future partitions and drops or detaches old ones
  according to a configuration, run by its background worker or `pg_cron`. The most common
  choice; available on most managed services.
- **A scheduled job** you write: a function that creates next month's partition if missing,
  called by `pg_cron`, Kubernetes CronJob or your app's scheduler.
- **TimescaleDB** hypertables do this automatically for time-series data (Chapter 12).

```pgsql
-- pg_partman 5.x: keep 4 months ahead, drop partitions older than 13 months
CREATE EXTENSION pg_partman SCHEMA partman;
SELECT partman.create_parent(
  p_parent_table := 'public.events',
  p_control      := 'created_on',
  p_interval     := '1 month',
  p_premake      := 4
);
UPDATE partman.part_config
SET retention = '13 months', retention_keep_table = false
WHERE parent_table = 'public.events';
-- then run partman.run_maintenance_proc() regularly, e.g. hourly with pg_cron
```

A do-it-yourself version is short enough to understand fully, and it runs in the browser:

```sql
CREATE TABLE events (id int, created_on date NOT NULL) PARTITION BY RANGE (created_on);

CREATE FUNCTION ensure_month_partition(p_month date) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  start_d date := date_trunc('month', p_month)::date;
  name    text := format('events_%s', to_char(start_d, 'YYYY_MM'));
BEGIN
  IF to_regclass(name) IS NULL THEN
    EXECUTE format('CREATE TABLE %I PARTITION OF events FOR VALUES FROM (%L) TO (%L)',
                   name, start_d, (start_d + interval '1 month')::date);
    RETURN 'created ' || name;
  END IF;
  RETURN 'exists ' || name;
END $$;

SELECT ensure_month_partition(d::date)
FROM generate_series(date '2025-01-01', date '2025-03-01', interval '1 month') AS d;
SELECT ensure_month_partition('2025-02-15');
```

```text
 ensure_month_partition
------------------------
 created events_2025_01
 created events_2025_02
 created events_2025_03
(3 rows)

 ensure_month_partition
------------------------
 exists events_2025_02
(1 row)
```

`format()` with `%I` (identifier) and `%L` (literal) builds safe dynamic SQL. Schedule it to
run daily for the next few months, and alert if the newest partition is less than, say, 30 days
ahead.

### Migrating an existing big table

You cannot `ALTER TABLE … PARTITION BY` an existing table. The usual approaches:

1. **Attach the old table as the first partition**: create the new partitioned table, attach
   the existing table as a partition covering everything up to now (with a `CHECK` constraint
   prepared beforehand to avoid a long validation), and create new partitions for the future.
   Old data stays in one big partition and ages out.
2. **Copy in batches** into a new partitioned table while the application writes to both,
   then switch over (Volume 4, Chapters 5 and 6 cover dual writes and backfills).

Chapter 15 walks through approach 1 as a full project.

## Practice

:::question Q1. A partitioned table's parent holds how many rows?
**Answer:** None. The parent of a declaratively partitioned table has no storage of its own;
every row lives in exactly one leaf partition. Queries and inserts on the parent are routed to
partitions.
:::

:::question Q2. Why must a primary key on a partitioned table include the partition key?
**Answer:** There are no global indexes in PostgreSQL; each partition's index only knows its
own rows. If the key includes the partition column, two equal keys would always be routed to
the same partition, where its local unique index can catch the duplicate.
:::

:::question Q3. Which of these queries can prune partitions of a table partitioned by RANGE (created_at)?
```pgsql
-- a
SELECT * FROM events WHERE created_at >= '2025-02-01' AND created_at < '2025-03-01';
-- b
SELECT * FROM events WHERE date_trunc('month', created_at) = '2025-02-01';
-- c
SELECT * FROM events WHERE created_at >= now() - interval '1 day';
```
**Answer:** (a) prunes at planning time. (b) cannot prune, because the column is wrapped in a
function. (c) prunes at execution time, because `now()` is stable: known when the query starts
but not when it is planned. EXPLAIN ANALYZE shows "Subplans Removed".
:::

:::question Q4. What is the risk of a default partition on a time-partitioned table?
**Answer:** If partitions are not created in time, rows silently pile up in the default
partition. Creating the missing partition later fails if the default holds matching rows, and
even when it succeeds it must scan the default partition under lock. Many teams skip the
default and monitor that future partitions exist.
:::

:::question Q5. Why is dropping a partition better than DELETE for retention?
**Answer:** `DROP TABLE partition` (or `DETACH` then drop) is a quick catalog change that
removes the files. `DELETE` must find every row, write WAL for each, leave dead tuples that
VACUUM must clean, and bloat the indexes.
:::

:::question Q6. How do you add an index to a large partitioned table without blocking writes?
**Answer:** `CREATE INDEX … ON ONLY parent` (creates an invalid parent index instantly), then
`CREATE INDEX CONCURRENTLY` on each partition, then `ALTER INDEX parent_idx ATTACH PARTITION
child_idx` for each. Once every partition's index is attached, the parent index becomes valid.
:::

:::question Q7. A table partitioned by month is queried mostly by customer_id with no date filter. What happens, and what would you consider?
**Answer:** Every query scans or probes every partition, so it is slower than an unpartitioned
table with a good index, and gets worse as months accumulate. Either add a date filter to
queries where possible, reconsider the partition key (hash by `customer_id` if retention by
date is not required), or do not partition at all.
:::

:::exercise Partition order history by month
The shop's analytics team keeps a copy of order data for reporting. They want it partitioned by
month so old months can be archived. Create `order_history` partitioned by range on
`ordered_on` (a `date`), with partitions for the first three months of 2025 and a default
partition, copy the shop's orders into it, show how many rows landed in each partition, and
prove that a query for February only reads February.

**Solution**

```sql
CREATE TABLE order_history (
  order_id   int NOT NULL,
  ordered_on date NOT NULL,
  status     text NOT NULL,
  PRIMARY KEY (order_id, ordered_on)
) PARTITION BY RANGE (ordered_on);
CREATE TABLE order_history_2025_01 PARTITION OF order_history
  FOR VALUES FROM ('2025-01-01') TO ('2025-02-01');
CREATE TABLE order_history_2025_02 PARTITION OF order_history
  FOR VALUES FROM ('2025-02-01') TO ('2025-03-01');
CREATE TABLE order_history_2025_03 PARTITION OF order_history
  FOR VALUES FROM ('2025-03-01') TO ('2025-04-01');
CREATE TABLE order_history_rest PARTITION OF order_history DEFAULT;
INSERT INTO order_history
SELECT id, (ordered_at AT TIME ZONE 'UTC')::date, status FROM orders;
SELECT tableoid::regclass AS partition, count(*) FROM order_history GROUP BY 1 ORDER BY 1;
EXPLAIN (COSTS OFF)
SELECT status, count(*) FROM order_history
WHERE ordered_on >= '2025-02-01' AND ordered_on < '2025-03-01'
GROUP BY status;
```

```text
       partition       | count
-----------------------+-------
 order_history_2025_01 |     3
 order_history_2025_02 |     3
 order_history_2025_03 |     3
 order_history_rest    |    19
(4 rows)

                                                 QUERY PLAN
------------------------------------------------------------------------------------------------------------
 GroupAggregate
   Group Key: order_history.status
   ->  Sort
         Sort Key: order_history.status
         ->  Bitmap Heap Scan on order_history_2025_02 order_history
               Recheck Cond: ((ordered_on >= '2025-02-01'::date) AND (ordered_on < '2025-03-01'::date))
               ->  Bitmap Index Scan on order_history_2025_02_pkey
                     Index Cond: ((ordered_on >= '2025-02-01'::date) AND (ordered_on < '2025-03-01'::date))
(8 rows)
```

The orders were placed in UTC, so the conversion uses `AT TIME ZONE 'UTC'` before casting to
`date`; otherwise orders near midnight could land in the wrong month depending on the session
time zone. The plan touches only `order_history_2025_02`. The default partition holds the
orders from April onwards, which tells you partitions are missing.
:::

:::exercise Retention job
Product logs must be kept for exactly two full months. Write a function `drop_old_partitions(
p_table text, p_keep_months int)` that drops every partition of a monthly range-partitioned
table whose upper bound is older than the start of the month `p_keep_months` months before a
given reference date. Test it on a table with partitions for January to April 2025, keeping
two months relative to `2025-04-15`.

**Solution**

```sql
CREATE TABLE logs (id int, created_on date NOT NULL) PARTITION BY RANGE (created_on);
CREATE TABLE logs_2025_01 PARTITION OF logs
  FOR VALUES FROM ('2025-01-01') TO ('2025-02-01');
CREATE TABLE logs_2025_02 PARTITION OF logs
  FOR VALUES FROM ('2025-02-01') TO ('2025-03-01');
CREATE TABLE logs_2025_03 PARTITION OF logs
  FOR VALUES FROM ('2025-03-01') TO ('2025-04-01');
CREATE TABLE logs_2025_04 PARTITION OF logs
  FOR VALUES FROM ('2025-04-01') TO ('2025-05-01');

CREATE FUNCTION drop_old_partitions(p_table regclass, p_keep_months int, p_today date)
RETURNS SETOF text LANGUAGE plpgsql AS $$
DECLARE
  cutoff date := (date_trunc('month', p_today)
                  - make_interval(months => p_keep_months))::date;
  part   record;
  upper_bound date;
BEGIN
  FOR part IN
    SELECT c.oid::regclass::text AS name, pg_get_expr(c.relpartbound, c.oid) AS bound
    FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
    WHERE i.inhparent = p_table
  LOOP
    CONTINUE WHEN part.bound = 'DEFAULT';
    upper_bound := substring(part.bound FROM 'TO \(''([0-9-]+)''\)')::date;
    IF upper_bound <= cutoff THEN
      EXECUTE format('DROP TABLE %s', part.name);
      RETURN NEXT 'dropped ' || part.name;
    END IF;
  END LOOP;
END $$;

SELECT drop_old_partitions('logs', 2, '2025-04-15');
SELECT inhrelid::regclass AS kept FROM pg_inherits
WHERE inhparent = 'logs'::regclass ORDER BY 1;
```

```text
 drop_old_partitions
----------------------
 dropped logs_2025_01
(1 row)

     kept
--------------
 logs_2025_02
 logs_2025_03
 logs_2025_04
(3 rows)
```

The cutoff is 1 February 2025 (start of April minus two months), so January (upper bound
1 February) is dropped and February, March and April remain. `pg_get_expr(relpartbound, …)`
returns text like `FOR VALUES FROM ('2025-01-01') TO ('2025-02-01')`, and a regular expression
extracts the upper bound. In production, detach `CONCURRENTLY` and archive before dropping, and
log what the job did.
:::

:::exercise Spot the queries that cannot prune
A teammate wrote three dashboard queries against a table `visits` partitioned by range on
`visited_on date`. Recreate a small version of the table with three monthly partitions, run
`EXPLAIN` for each query below, and rewrite the ones that scan every partition.

1. `WHERE extract(month FROM visited_on) = 2`
2. `WHERE visited_on::text LIKE '2025-02%'`
3. `WHERE visited_on BETWEEN '2025-02-01' AND '2025-02-28'`

**Solution**

```sql
CREATE TABLE visits (id int, visited_on date NOT NULL) PARTITION BY RANGE (visited_on);
CREATE TABLE visits_2025_01 PARTITION OF visits
  FOR VALUES FROM ('2025-01-01') TO ('2025-02-01');
CREATE TABLE visits_2025_02 PARTITION OF visits
  FOR VALUES FROM ('2025-02-01') TO ('2025-03-01');
CREATE TABLE visits_2025_03 PARTITION OF visits
  FOR VALUES FROM ('2025-03-01') TO ('2025-04-01');
EXPLAIN (COSTS OFF) SELECT count(*) FROM visits WHERE extract(month FROM visited_on) = 2;
EXPLAIN (COSTS OFF) SELECT count(*) FROM visits WHERE visited_on::text LIKE '2025-02%';
EXPLAIN (COSTS OFF) SELECT count(*) FROM visits
WHERE visited_on BETWEEN '2025-02-01' AND '2025-02-28';
EXPLAIN (COSTS OFF) SELECT count(*) FROM visits                -- the rewrite
WHERE visited_on >= '2025-02-01' AND visited_on < '2025-03-01';
```

```text
                              QUERY PLAN
-----------------------------------------------------------------------
 Aggregate
   ->  Append
         ->  Seq Scan on visits_2025_01 visits_1
               Filter: (EXTRACT(month FROM visited_on) = '2'::numeric)
         ->  Seq Scan on visits_2025_02 visits_2
               Filter: (EXTRACT(month FROM visited_on) = '2'::numeric)
         ->  Seq Scan on visits_2025_03 visits_3
               Filter: (EXTRACT(month FROM visited_on) = '2'::numeric)
(8 rows)

                           QUERY PLAN
----------------------------------------------------------------
 Aggregate
   ->  Append
         ->  Seq Scan on visits_2025_01 visits_1
               Filter: ((visited_on)::text ~~ '2025-02%'::text)
         ->  Seq Scan on visits_2025_02 visits_2
               Filter: ((visited_on)::text ~~ '2025-02%'::text)
         ->  Seq Scan on visits_2025_03 visits_3
               Filter: ((visited_on)::text ~~ '2025-02%'::text)
(8 rows)

                                         QUERY PLAN
---------------------------------------------------------------------------------------------
 Aggregate
   ->  Seq Scan on visits_2025_02 visits
         Filter: ((visited_on >= '2025-02-01'::date) AND (visited_on <= '2025-02-28'::date))
(3 rows)

                                         QUERY PLAN
--------------------------------------------------------------------------------------------
 Aggregate
   ->  Seq Scan on visits_2025_02 visits
         Filter: ((visited_on >= '2025-02-01'::date) AND (visited_on < '2025-03-01'::date))
(3 rows)
```

Queries 1 and 2 wrap the key in a function or cast, so the planner cannot compare them with the
partition bounds and scans all three partitions. Query 3 prunes correctly, but `BETWEEN` with an
end date is fragile (it breaks for timestamps and leap years). The rewrite for all three is the
half-open range shown last: `>= first day AND < first day of next month`.
:::

:::remember
- A partitioned table is a routing parent; rows live in partitions chosen by the partition key.
- Range partitioning suits time data, list suits known categories, hash spreads rows evenly;
  bounds are FROM inclusive, TO exclusive.
- Pruning skips partitions at planning time (constants) or execution time (parameters, now());
  it needs plain conditions on the key column.
- Primary keys and unique constraints must include the partition key; there are no global
  indexes.
- Build indexes online with CREATE INDEX ON ONLY, CONCURRENTLY per partition, then ATTACH.
- Retention is DROP or DETACH … CONCURRENTLY of old partitions, never a giant DELETE.
- Attach pre-loaded tables with a matching CHECK constraint to skip the validation scan.
- Partition only when queries and retention use the key; keep partition counts in the
  hundreds; automate creation with pg_partman, pg_cron or your own scheduled function.
:::
