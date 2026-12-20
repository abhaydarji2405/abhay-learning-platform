# EXPLAIN and the Query Planner

:::goals
- Read an execution plan as a tree, bottom up, and explain cost, rows, width, actual time and loops
- Use EXPLAIN, EXPLAIN ANALYZE and BUFFERS safely, and choose the right options
- Recognise every scan type (sequential, index, index-only, bitmap) and know when the planner picks each
- Explain the three join algorithms (nested loop, hash, merge), sorts, aggregates and how work_mem affects them
- Calculate a plan's cost by hand from the planner's cost constants
- Read table statistics in pg_stats, explain how row estimates are made, and fix bad estimates with ANALYZE and extended statistics
- Follow a repeatable workflow to diagnose and fix a slow query, with before and after plans
:::

SQL is **declarative**: you say *what* you want, not *how* to get it. Somebody has to decide
the "how": which index, which join order, which algorithm. In PostgreSQL that somebody is the
**planner** (also called the optimizer). `EXPLAIN` shows you its decision. Reading plans is the
most important practical skill in this volume: every performance problem you will meet ends
with "and then I looked at the plan".

## What a plan is

:::eli10 A recipe card for your question
You ask the kitchen for "a sandwich with the cheapest cheese we have". The head chef writes a
recipe card: "1. Go through the cheese shelf. 2. Pick the cheapest. 3. Get bread. 4. Put them
together." The card is a plan. EXPLAIN shows you the card without cooking. EXPLAIN ANALYZE
cooks the dish, with a stopwatch on every step.
:::

A plan is a **tree of nodes**. Each node does one job (scan a table, join two inputs, sort,
aggregate) and passes rows up to its parent. The top node returns the final rows to you.

```sql
EXPLAIN
SELECT c.name, count(*) AS orders
FROM customers c JOIN orders o ON o.customer_id = c.id
WHERE o.status = 'delivered'
GROUP BY c.name
ORDER BY orders DESC;
```

```text
                                     QUERY PLAN
-------------------------------------------------------------------------------------
 Sort  (cost=3.10..3.13 rows=12 width=19)
   Sort Key: (count(*)) DESC
   ->  HashAggregate  (cost=2.76..2.88 rows=12 width=19)
         Group Key: c.name
         ->  Hash Join  (cost=1.27..2.68 rows=17 width=11)
               Hash Cond: (o.customer_id = c.id)
               ->  Seq Scan on orders o  (cost=0.00..1.35 rows=17 width=4)
                     Filter: (status = 'delivered'::text)
               ->  Hash  (cost=1.12..1.12 rows=12 width=15)
                     ->  Seq Scan on customers c  (cost=0.00..1.12 rows=12 width=15)
(10 rows)
```

How to read it:

- **Indentation is the tree.** A line starting with `->` is a child of the nearest less
  indented line above it. Here: Sort ← HashAggregate ← Hash Join ← (Seq Scan on orders, Hash
  ← Seq Scan on customers).
- **Read from the innermost (deepest) nodes outward.** Execution starts at the leaves: scan
  customers and build a hash table; scan orders and probe the hash table; group; sort.
- Detail lines without `->` (`Filter:`, `Hash Cond:`, `Sort Key:`) belong to the node above
  them.

Each node shows four estimates: `(cost=startup..total rows=N width=W)`.

| Field | Meaning |
|---|---|
| startup cost | Cost before the first row can be returned (a Sort must read all input first) |
| total cost | Cost to return all rows |
| rows | Estimated number of rows this node outputs |
| width | Estimated average row size in bytes |

**Cost** is in abstract units, not milliseconds (see "The cost model" below). Costs are
cumulative: a parent's cost includes its children's.

## EXPLAIN ANALYZE: running the query

`EXPLAIN` only plans. `EXPLAIN ANALYZE` **runs the query** and adds what really happened:

```sql
EXPLAIN (ANALYZE, BUFFERS)
SELECT name, price FROM products WHERE price > 500 ORDER BY price DESC;
```

The output from one run (your times will differ):

```text
                                                 QUERY PLAN
------------------------------------------------------------------------------------------------------------
 Sort  (cost=1.27..1.28 rows=3 width=20) (actual time=0.070..0.075 rows=3.00 loops=1)
   Sort Key: price DESC
   Sort Method: quicksort  Memory: 25kB
   Buffers: shared hit=3 read=1 dirtied=1
   ->  Seq Scan on products  (cost=0.00..1.25 rows=3 width=20) (actual time=0.025..0.033 rows=3.00 loops=1)
         Filter: (price > '500'::numeric)
         Rows Removed by Filter: 17
         Buffers: shared read=1 dirtied=1
 Planning:
   Buffers: shared hit=43 read=6 dirtied=1
 Planning Time: 0.223 ms
 Execution Time: 0.103 ms
(12 rows)
```

- `actual time=first..last`: milliseconds until the first row and until the last row, **per
  loop**.
- `rows=`: actual rows output, **per loop** (PostgreSQL 18 shows decimals, because it is an
  average across loops).
- `loops=`: how many times this node ran. A node inside a nested loop can run thousands of
  times; multiply time and rows by loops to get the total.
- `Buffers:` counts pages. `shared hit` = found in shared_buffers; `read` = read from the
  OS (maybe from the OS cache, maybe from disk); `dirtied` = pages this query changed (here
  the first read set hint bits, as explained in Chapter 1); `written` = pages it had to
  write out itself. `temp read/written` means it spilled to temporary files.
- `Rows Removed by Filter`: rows read and thrown away, a key hint that an index might help.
- `Planning Time` and `Execution Time`: the totals. Execution time does not include sending
  rows to the client (use the `SERIALIZE` option, PostgreSQL 17+, to include the cost of
  converting them to text).

:::warning EXPLAIN ANALYZE really executes the statement
`EXPLAIN ANALYZE DELETE FROM orders` deletes the orders. To analyze a data-changing statement
safely, wrap it in a transaction and roll back:

```pgsql
BEGIN;
EXPLAIN (ANALYZE, BUFFERS) UPDATE products SET price = price * 1.1 WHERE category_id = 2;
ROLLBACK;
```

Also remember that EXPLAIN ANALYZE of a 10-minute query takes 10 minutes. For those, start
with plain EXPLAIN.
:::

### Useful options

| Option | What it adds |
|---|---|
| `ANALYZE` | Run it; actual times, rows, loops |
| `BUFFERS` | Page hits, reads, dirtied, written (on by default with ANALYZE in PostgreSQL 18+) |
| `VERBOSE` | Output column lists, schema-qualified names, worker details |
| `SETTINGS` | Planner-related settings that differ from the defaults |
| `WAL` | WAL records and bytes generated (for writes) |
| `COSTS OFF` | Hide estimates: easier to read, and stable for documentation |
| `TIMING OFF` | Keep row counts but skip per-node timing (cheaper on slow clocks) |
| `SUMMARY OFF` | Hide planning/execution time lines |
| `MEMORY` | PostgreSQL 17+: memory used by the planner |
| `SERIALIZE` | PostgreSQL 17+: include the cost of converting rows for the client |
| `FORMAT JSON` | Machine-readable, for tools like explain visualisers |

Many examples in this chapter use `COSTS OFF, TIMING OFF, SUMMARY OFF` so the output is short
and stable. In real work, keep everything on.

:::tip Visualisers
Long plans are easier in a visualiser. Paste the text (or JSON) output into a plan viewer
such as explain.depesz.com or explain.dalibo.com: they highlight the slowest nodes and the
worst row estimates. The skill is the same: find where the time goes and where the estimates
are wrong.
:::

## Scan types

:::eli10 Four ways to find books
To find books in a library you can (1) walk every shelf, (2) use the catalogue and fetch each
book one by one, (3) answer from the catalogue cards alone without fetching books, or (4) first
collect a list of all the shelf numbers from the catalogue, sort it, and then walk the shelves
in order, picking up all your books in one trip.
:::

| Node | What it does | Chosen when |
|---|---|---|
| **Seq Scan** | Reads every page of the table in order | Many rows match, the table is small, or no index fits |
| **Index Scan** | Walks the index, fetches each matching heap tuple | Few rows match, or the index order is needed (ORDER BY … LIMIT) |
| **Index Only Scan** | Answers from the index; heap only for pages not all-visible | All needed columns are in the index and the table is well vacuumed |
| **Bitmap Index Scan + Bitmap Heap Scan** | Collects matching ctids into a bitmap, then reads heap pages in physical order | A medium number of rows; combining indexes (BitmapAnd / BitmapOr); GIN and BRIN |

All four on one table, choosing different selectivities:

```sql
-- db: empty
CREATE TABLE scans AS
SELECT g AS id, g % 1000 AS bucket, md5(g::text) AS label
FROM generate_series(1, 100000) AS g;
CREATE INDEX scans_id_idx ON scans (id);
CREATE INDEX scans_bucket_idx ON scans (bucket);
VACUUM ANALYZE scans;

EXPLAIN (COSTS OFF) SELECT * FROM scans WHERE bucket < 900;      -- 90% of rows
EXPLAIN (COSTS OFF) SELECT * FROM scans WHERE id = 42;            -- one row
EXPLAIN (COSTS OFF) SELECT id FROM scans WHERE id BETWEEN 1 AND 50; -- index has all columns
EXPLAIN (COSTS OFF) SELECT * FROM scans WHERE bucket = 7;         -- 100 rows, spread out
```

```text
SELECT 100000

CREATE INDEX

CREATE INDEX

VACUUM

        QUERY PLAN
--------------------------
 Seq Scan on scans
   Filter: (bucket < 900)
(2 rows)

               QUERY PLAN
----------------------------------------
 Index Scan using scans_id_idx on scans
   Index Cond: (id = 42)
(2 rows)

                 QUERY PLAN
---------------------------------------------
 Index Only Scan using scans_id_idx on scans
   Index Cond: ((id >= 1) AND (id <= 50))
(2 rows)

                 QUERY PLAN
---------------------------------------------
 Bitmap Heap Scan on scans
   Recheck Cond: (bucket = 7)
   ->  Bitmap Index Scan on scans_bucket_idx
         Index Cond: (bucket = 7)
(4 rows)
```

The last one is interesting. 100 rows with `bucket = 7` are scattered across the table
(every 1,000th row), so fetching them in index order would jump around. The bitmap scan sorts
the locations first and reads each heap page once, in physical order.

:::concept Bitmap scans in depth
A **Bitmap Index Scan** produces a bitmap with one bit per heap tuple (or, if it would not fit
in work_mem, one bit per *page*: a **lossy** bitmap). Bitmaps from several indexes can be
combined with **BitmapAnd** / **BitmapOr**, which is how PostgreSQL uses two single-column
indexes for `WHERE a = 1 AND b = 2`. The **Bitmap Heap Scan** then visits the pages in order.
For lossy pages it must recheck every tuple on the page, reported as `Rows Removed by Index
Recheck` and `Heap Blocks: lossy=N`. The price of bitmap scans: the output is not in index
order, so they cannot provide ORDER BY for free.
:::

:::note Parallel query
On a real server a big sequential scan often appears as `Gather` → `Parallel Seq Scan` with
`Workers Planned: 2`: several processes scan parts of the table and a leader gathers the rows.
Aggregates become `Partial Aggregate` → `Gather` → `Finalize Aggregate`. Settings:
`max_parallel_workers_per_gather` (default 2) and `min_parallel_table_scan_size`. The browser
database is a single process, so you will not see parallel plans in these examples.
:::

## Join algorithms

:::eli10 Three ways to match socks
You have a pile of left socks and a pile of right socks. (1) **Nested loop**: pick a left
sock, search the right pile for its partner, repeat. Fine if one pile is tiny or the right
pile is perfectly organised. (2) **Hash join**: put all right socks in labelled bins by colour,
then for each left sock go straight to its bin. (3) **Merge join**: sort both piles by colour,
then walk down both piles side by side.
:::

| Algorithm | How | Good when | Startup |
|---|---|---|---|
| **Nested Loop** | For each outer row, look up matching inner rows (ideally with an index) | Outer side is small; inner side has an index on the join key | Instant |
| **Hash Join** | Build a hash table on the smaller input, probe it with each row of the other | Larger inputs, equality joins, no useful index | Must build the hash first |
| **Merge Join** | Both inputs sorted on the key; walk both in step | Both inputs already sorted (indexes) or very large | Must sort (unless indexes) |

Let's see all three. We need a slightly bigger dataset than the shop sample:

```sql
-- db: empty
CREATE TABLE customers AS
SELECT g AS id, 'Customer ' || g AS name,
       (ARRAY['DE', 'FR', 'IN', 'US', 'BR'])[1 + g % 5] AS country
FROM generate_series(1, 5000) AS g;
ALTER TABLE customers ADD PRIMARY KEY (id);
CREATE TABLE orders AS
SELECT g AS id, 1 + (g * 7919) % 5000 AS customer_id,
       ((g * 37) % 50000) / 100.0 AS total
FROM generate_series(1, 30000) AS g;
ALTER TABLE orders ADD PRIMARY KEY (id);
ANALYZE customers;
ANALYZE orders;

-- one order and its customer: nested loop with index lookups
EXPLAIN SELECT c.name, o.total
FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.id = 42;

-- revenue per country: all rows on both sides, hash join
EXPLAIN SELECT c.country, sum(o.total)
FROM orders o JOIN customers c ON c.id = o.customer_id GROUP BY c.country;
```

```text
SELECT 5000

ALTER TABLE

SELECT 30000

ALTER TABLE

ANALYZE

ANALYZE

                                       QUERY PLAN
-----------------------------------------------------------------------------------------
 Nested Loop  (cost=0.57..16.61 rows=1 width=19)
   ->  Index Scan using orders_pkey on orders o  (cost=0.29..8.30 rows=1 width=10)
         Index Cond: (id = 42)
   ->  Index Scan using customers_pkey on customers c  (cost=0.28..8.30 rows=1 width=17)
         Index Cond: (id = o.customer_id)
(5 rows)

                                   QUERY PLAN
---------------------------------------------------------------------------------
 HashAggregate  (cost=865.32..865.38 rows=5 width=35)
   Group Key: c.country
   ->  Hash Join  (cost=144.50..715.32 rows=30000 width=9)
         Hash Cond: (o.customer_id = c.id)
         ->  Seq Scan on orders o  (cost=0.00..492.00 rows=30000 width=10)
         ->  Hash  (cost=82.00..82.00 rows=5000 width=7)
               ->  Seq Scan on customers c  (cost=0.00..82.00 rows=5000 width=7)
(7 rows)
```

In the nested loop, the outer side (orders, one row) runs once, and for that row the inner
Index Scan on customers runs once. If the outer side returned 10,000 rows, the inner scan would
run 10,000 times (`loops=10000` in EXPLAIN ANALYZE). In the hash join, PostgreSQL scans the
smaller table (customers) into a hash table first (that is the `Hash` node), then streams all
30,000 orders past it.

You can forbid algorithms to see the alternatives. With hash and nested loop joins disabled,
the planner falls back to a merge join:

```sql
-- db: empty
CREATE TABLE customers AS
SELECT g AS id, (ARRAY['DE', 'FR', 'IN', 'US', 'BR'])[1 + g % 5] AS country
FROM generate_series(1, 5000) AS g;
ALTER TABLE customers ADD PRIMARY KEY (id);
CREATE TABLE orders AS
SELECT g AS id, 1 + (g * 7919) % 5000 AS customer_id, ((g * 37) % 50000) / 100.0 AS total
FROM generate_series(1, 30000) AS g;
ANALYZE customers;
ANALYZE orders;

SET enable_hashjoin = off;
SET enable_nestloop = off;
EXPLAIN (COSTS OFF) SELECT c.country, sum(o.total)
FROM orders o JOIN customers c ON c.id = o.customer_id GROUP BY c.country;
```

```text
SELECT 5000

ALTER TABLE

SELECT 30000

ANALYZE

ANALYZE

SET

SET

                         QUERY PLAN
------------------------------------------------------------
 HashAggregate
   Group Key: c.country
   ->  Merge Join
         Merge Cond: (c.id = o.customer_id)
         ->  Index Scan using customers_pkey on customers c
         ->  Sort
               Sort Key: o.customer_id
               ->  Seq Scan on orders o
(8 rows)
```

The customers side comes sorted from its primary key index; the orders side must be sorted
explicitly. Merge joins shine when both sides come pre-sorted from indexes, or for very large
joins where a hash table would not fit in memory.

:::concept Join order
For a query joining N tables, the number of possible join orders grows factorially. The
planner searches them exhaustively (dynamic programming) up to `join_collapse_limit` /
`from_collapse_limit` (8 tables); beyond `geqo_threshold` (12 FROM items) it switches to a
genetic algorithm that finds a good, not necessarily the best, order. Row estimates drive the
choice: if the planner thinks a filtered table returns 1 row, it happily puts it on the outer
side of a nested loop; if it really returns 100,000 rows, the inner side runs 100,000 times.
**Most terrible plans are a nested loop built on a bad row estimate.**
:::

## Sorts, aggregates, and work_mem

**Sort** nodes report how they sorted. **work_mem** (default 4 MB) is the memory *each* sort or
hash node may use before spilling to temporary files:

```sql
-- db: empty
CREATE TABLE orders AS
SELECT g AS id, ((g * 37) % 50000) / 100.0 AS total, md5(g::text) AS note
FROM generate_series(1, 30000) AS g;
ANALYZE orders;

SET work_mem = '64kB';
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
SELECT * FROM orders ORDER BY total;

SET work_mem = '16MB';
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
SELECT * FROM orders ORDER BY total;

EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
SELECT * FROM orders ORDER BY total LIMIT 10;
```

```text
SELECT 30000

ANALYZE

SET

                       QUERY PLAN
---------------------------------------------------------
 Sort (actual rows=30000.00 loops=1)
   Sort Key: total
   Sort Method: external merge  Disk: 1624kB
   ->  Seq Scan on orders (actual rows=30000.00 loops=1)
(4 rows)

SET

                       QUERY PLAN
---------------------------------------------------------
 Sort (actual rows=30000.00 loops=1)
   Sort Key: total
   Sort Method: quicksort  Memory: 2644kB
   ->  Seq Scan on orders (actual rows=30000.00 loops=1)
(4 rows)

                          QUERY PLAN
---------------------------------------------------------------
 Limit (actual rows=10.00 loops=1)
   ->  Sort (actual rows=10.00 loops=1)
         Sort Key: total
         Sort Method: top-N heapsort  Memory: 25kB
         ->  Seq Scan on orders (actual rows=30000.00 loops=1)
(5 rows)
```

Three sort methods:

- **external merge, Disk**: the data did not fit in work_mem, so it was sorted in chunks
  written to temporary files and merged. Much slower.
- **quicksort, Memory**: everything fit in memory.
- **top-N heapsort**: with a LIMIT, PostgreSQL keeps only the best N rows in a small heap. It
  never sorts the whole input.

Other nodes you will meet:

| Node | Meaning |
|---|---|
| **HashAggregate** | GROUP BY using a hash table (can spill to disk in batches, PostgreSQL 13+) |
| **GroupAggregate** | GROUP BY over input already sorted by the group key |
| **Incremental Sort** | Input is sorted by a prefix of the keys; sorts small groups (PostgreSQL 13+) |
| **Memoize** | Caches results of an inner index lookup for repeated keys in a nested loop (PostgreSQL 14+) |
| **Materialize** | Stores a child's output so it can be re-read cheaply |
| **Limit** | Stops pulling rows once it has enough |
| **Unique**, **SetOp**, **Append** | DISTINCT on sorted input, INTERSECT/EXCEPT, UNION ALL and partitions |
| **CTE Scan**, **Subquery Scan** | Reading a materialized CTE or a subquery |
| **InitPlan**, **SubPlan** | A subquery run once, or once per outer row (watch the loops) |

:::warning work_mem multiplies
work_mem is per sort/hash **node**, per process, and parallel workers get their own. A query
with 5 hash joins and 3 sorts can use 8 × work_mem; 200 such queries at once can use
1,600 × work_mem. Raise it carefully: per session or per query (`SET LOCAL work_mem = '64MB'`
inside a transaction) for big reports, not globally to 1 GB. Spills show up as `Disk:` in
plans and as `temp_files` in `pg_stat_database`.
:::

## The cost model

:::eli10 Prices for every action
The planner has a price list: reading the next page in order costs 1 coin, jumping to a random
page costs 4 coins, looking at one row costs a hundredth of a coin. For every possible plan it
adds up the coins and picks the cheapest. It never actually runs the plans to compare them; it
only does the maths.
:::

The planner estimates every plan's cost using a few constants:

| Setting | Default | Cost of |
|---|---|---|
| `seq_page_cost` | 1.0 | reading a page sequentially |
| `random_page_cost` | 4.0 | reading a page at a random position |
| `cpu_tuple_cost` | 0.01 | processing one row |
| `cpu_index_tuple_cost` | 0.005 | processing one index entry |
| `cpu_operator_cost` | 0.0025 | evaluating one operator or function call |

A sequential scan with a filter costs:

```text
  pages × seq_page_cost
+ rows  × cpu_tuple_cost
+ rows  × (operators in the filter) × cpu_operator_cost
```

Check it on a 30,000-row table:

```sql
-- db: empty
CREATE TABLE people AS
SELECT g AS id,
       (ARRAY['Paris', 'Lyon', 'Berlin', 'Munich', 'Madrid', 'Seville'])[1 + g % 6] AS city,
       (ARRAY['FR', 'FR', 'DE', 'DE', 'ES', 'ES'])[1 + g % 6] AS country
FROM generate_series(1, 30000) AS g;
ANALYZE people;

SELECT relpages, reltuples FROM pg_class WHERE relname = 'people';
EXPLAIN SELECT * FROM people;
EXPLAIN SELECT * FROM people WHERE city = 'Paris';
```

```text
SELECT 30000

ANALYZE

 relpages | reltuples
----------+-----------
      192 |     30000
(1 row)

                         QUERY PLAN
-------------------------------------------------------------
 Seq Scan on people  (cost=0.00..492.00 rows=30000 width=13)
(1 row)

                         QUERY PLAN
------------------------------------------------------------
 Seq Scan on people  (cost=0.00..567.00 rows=5000 width=13)
   Filter: (city = 'Paris'::text)
(2 rows)
```

- No filter: 192 pages × 1.0 + 30,000 rows × 0.01 = **492**.
- One `=` filter: 492 + 30,000 × 0.0025 = **567**.

Index scans add random page costs for heap pages (discounted by the column's correlation and
by `effective_cache_size`), so whether an index wins depends on how many rows match and how
scattered they are.

:::tip random_page_cost on SSDs
The default `random_page_cost = 4` dates from spinning disks, where random reads were really
much slower. On SSDs and cloud block storage, setting it to **1.1–1.5** makes the planner
more willing to use indexes and is one of the most common, safest tuning changes (Chapter 13).
:::

## Statistics: how the planner guesses row counts

:::eli10 Guessing from a survey
To guess how many pupils in a big school like football, you do not ask everyone. You ask a
sample of 300 and write down the results: "30% football, 20% chess…". Next time somebody asks,
you answer from your notes. If the school changes a lot and you never redo the survey, your
answers become wrong.
:::

Costs depend on **row estimates**, and row estimates come from **statistics** collected by
`ANALYZE` (run automatically by autovacuum, Chapter 8). ANALYZE reads a random sample of
300 × `default_statistics_target` rows (100 → 30,000 rows) and stores, for each column:

| pg_stats column | Meaning |
|---|---|
| `null_frac` | fraction of NULLs |
| `avg_width` | average width in bytes |
| `n_distinct` | number of distinct values; negative means a fraction of rows (−1 = all unique) |
| `most_common_vals`, `most_common_freqs` | the MCV list and the frequency of each |
| `histogram_bounds` | values splitting the non-MCV rows into equal-sized buckets |
| `correlation` | how closely physical row order follows the column's sort order (−1 to 1) |

```sql
-- db: empty
CREATE TABLE people AS
SELECT g AS id,
       (ARRAY['Paris', 'Lyon', 'Berlin', 'Munich', 'Madrid', 'Seville'])[1 + g % 6] AS city,
       (ARRAY['FR', 'FR', 'DE', 'DE', 'ES', 'ES'])[1 + g % 6] AS country
FROM generate_series(1, 30000) AS g;
ANALYZE people;

SELECT attname, n_distinct, most_common_vals, correlation
FROM pg_stats WHERE tablename = 'people' AND attname IN ('city', 'country')
ORDER BY attname;

SELECT (histogram_bounds::text::int[])[1:5] AS first_bounds
FROM pg_stats WHERE tablename = 'people' AND attname = 'id';
```

```text
SELECT 30000

ANALYZE

 attname | n_distinct |             most_common_vals              | correlation
---------+------------+-------------------------------------------+-------------
 city    |          6 | {Berlin,Lyon,Madrid,Munich,Paris,Seville} |  0.16682777
 country |          3 | {DE,ES,FR}                                |  0.33337778
(2 rows)

     first_bounds
----------------------
 {1,300,600,900,1200}
(1 row)
```

How estimates are made:

- `city = 'Paris'`: Paris is in the MCV list with frequency 1/6, so rows ≈ 30,000 / 6 = 5,000.
- A value not in the MCV list: (1 − sum of MCV freqs − null_frac) / (number of other distinct
  values).
- `id < 3000`: find where 3000 falls in the histogram; the fraction of buckets below it is the
  selectivity.
- Several conditions with AND: by default the planner **multiplies** their selectivities,
  assuming the columns are **independent**.

### When estimates go wrong

That last assumption is a classic source of bad plans. City and country are not independent:
every Paris row is in FR. Watch the estimate:

```sql
-- db: empty
CREATE TABLE people AS
SELECT g AS id,
       (ARRAY['Paris', 'Lyon', 'Berlin', 'Munich', 'Madrid', 'Seville'])[1 + g % 6] AS city,
       (ARRAY['FR', 'FR', 'DE', 'DE', 'ES', 'ES'])[1 + g % 6] AS country
FROM generate_series(1, 30000) AS g;
ANALYZE people;

EXPLAIN SELECT * FROM people WHERE city = 'Paris' AND country = 'FR';

CREATE STATISTICS people_city_country (dependencies, mcv) ON city, country FROM people;
ANALYZE people;

EXPLAIN SELECT * FROM people WHERE city = 'Paris' AND country = 'FR';
```

```text
SELECT 30000

ANALYZE

                          QUERY PLAN
---------------------------------------------------------------
 Seq Scan on people  (cost=0.00..642.00 rows=1667 width=13)
   Filter: ((city = 'Paris'::text) AND (country = 'FR'::text))
(2 rows)

CREATE STATISTICS

ANALYZE

                          QUERY PLAN
---------------------------------------------------------------
 Seq Scan on people  (cost=0.00..642.00 rows=5000 width=13)
   Filter: ((city = 'Paris'::text) AND (country = 'FR'::text))
(2 rows)
```

Without help: 1/6 × 1/3 × 30,000 = 1,667 rows, three times too low. With **extended
statistics** (PostgreSQL 10+; MCV lists since 12) the planner knows that city determines
country and estimates 5,000, which is correct. Three kinds exist:

- `dependencies`: functional dependencies between columns (city → country).
- `ndistinct`: number of distinct *combinations* (improves GROUP BY a, b estimates).
- `mcv`: most common combinations of values.

Other common causes of bad estimates:

| Cause | Symptom | Fix |
|---|---|---|
| Stale statistics after a bulk load or big delete | estimate 1, actual 100,000 | `ANALYZE table` (also in migrations and ETL jobs) |
| Function on a column | `lower(status) = 'x'` estimated at a fixed 0.5% | expression index (it gets its own statistics) or rewrite |
| Correlated columns | AND of related columns underestimated | `CREATE STATISTICS` |
| Skewed data, MCV list too short | rare values mis-estimated | `ALTER TABLE t ALTER COLUMN c SET STATISTICS 1000; ANALYZE t;` |
| Generic plan of a prepared statement | plan good for one value, bad for another | `plan_cache_mode` (Chapter 1) |
| Opaque expressions: complex CTEs, set-returning functions | fixed guesses like 1000 rows | `ROWS` clause on functions, restructure the query |

The stale statistics case is the one you will meet most. Here a job table had only `done`
rows when it was analyzed, then 10,000 `queued` rows arrived:

```sql
-- db: empty
CREATE TABLE jobs (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                   status text NOT NULL, payload text);
INSERT INTO jobs (status, payload)
SELECT 'done', 'job ' || g FROM generate_series(1, 20000) g;
CREATE INDEX jobs_status_idx ON jobs (status);
ANALYZE jobs;
INSERT INTO jobs (status, payload)
SELECT 'queued', 'job ' || g FROM generate_series(1, 10000) g;

EXPLAIN SELECT * FROM jobs WHERE status = 'queued';
ANALYZE jobs;
EXPLAIN SELECT * FROM jobs WHERE status = 'queued';
```

```text
CREATE TABLE

INSERT 0 20000

CREATE INDEX

ANALYZE

INSERT 0 10000

                                 QUERY PLAN
-----------------------------------------------------------------------------
 Index Scan using jobs_status_idx on jobs  (cost=0.29..4.30 rows=1 width=18)
   Index Cond: (status = 'queued'::text)
(2 rows)

ANALYZE

                                    QUERY PLAN
-----------------------------------------------------------------------------------
 Index Scan using jobs_status_idx on jobs  (cost=0.29..278.29 rows=10000 width=18)
   Index Cond: (status = 'queued'::text)
(2 rows)
```

Before the second ANALYZE the planner believes `queued` does not exist (estimate 1 row). In a
join, that wrong "1" would make it choose a nested loop that runs 10,000 times. Autovacuum
would have re-analyzed the table soon after the insert (by default after 10% of rows change,
`autovacuum_analyze_scale_factor = 0.1`), but a query running *right after* a bulk load can
catch the stale numbers. Run `ANALYZE` at the end of every bulk load.

:::concept Spotting a bad estimate in EXPLAIN ANALYZE
Compare `rows=` (estimate) with `actual … rows=` on every node, from the bottom up. A factor of
2–3 is normal. A factor of 10 or more, especially at a low node feeding a join, is where the
plan goes wrong. Fix the *first* (lowest) badly estimated node; the nodes above it usually fix
themselves.
:::

## A slow-query workflow

Here is the workflow to apply every time, shown on a realistic case. The business dashboard
shows revenue per country for the **last day** and the operations team says it is slow.

1. **Capture** the exact query and parameters (from the app logs, `pg_stat_statements` or
   `log_min_duration_statement`, Chapter 13).
2. **Run `EXPLAIN (ANALYZE, BUFFERS)`** on a production-like dataset (a copy, or a replica).
3. **Find the expensive node**: the one where most of the time or buffers go.
4. **Check estimates** against actual rows at and below it.
5. **Form a hypothesis**: missing index, bad estimate, function on a column, sort spilling,
   too many loops.
6. **Apply one change** and re-run the plan.
7. **Verify** the result is the same and the plan is better; **monitor** after deploying.

```sql
-- db: empty
CREATE TABLE customers AS
SELECT g AS id, 'Customer ' || g AS name,
       (ARRAY['DE', 'FR', 'IN', 'US', 'BR'])[1 + g % 5] AS country
FROM generate_series(1, 5000) AS g;
ALTER TABLE customers ADD PRIMARY KEY (id);
CREATE TABLE orders AS
SELECT g AS id, 1 + (g * 7919) % 5000 AS customer_id,
       timestamptz '2025-01-01' + g * interval '2 minutes' AS ordered_at,
       ((g * 37) % 50000) / 100.0 AS total
FROM generate_series(1, 200000) AS g;
ALTER TABLE orders ADD PRIMARY KEY (id);
VACUUM ANALYZE customers, orders;

EXPLAIN (ANALYZE, BUFFERS, COSTS OFF)
SELECT c.country, count(*) AS orders, sum(o.total) AS revenue
FROM orders o JOIN customers c ON c.id = o.customer_id
WHERE o.ordered_at >= '2025-09-01' AND o.ordered_at < '2025-09-02'
GROUP BY c.country ORDER BY revenue DESC;
```

The plan from one run (timings will differ):

```text
SELECT 5000

ALTER TABLE

SELECT 200000

ALTER TABLE

VACUUM

                                                                                  QUERY PLAN
------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
 Sort (actual time=8.323..8.325 rows=5.00 loops=1)
   Sort Key: (sum(o.total)) DESC
   Sort Method: quicksort  Memory: 25kB
   Buffers: shared hit=1312
   ->  GroupAggregate (actual time=8.180..8.321 rows=5.00 loops=1)
         Group Key: c.country
         Buffers: shared hit=1312
         ->  Sort (actual time=8.021..8.076 rows=720.00 loops=1)
               Sort Key: c.country
               Sort Method: quicksort  Memory: 47kB
               Buffers: shared hit=1312
               ->  Hash Join (actual time=6.819..7.869 rows=720.00 loops=1)
                     Hash Cond: (o.customer_id = c.id)
                     Buffers: shared hit=1312
                     ->  Seq Scan on orders o (actual time=5.036..5.920 rows=720.00 loops=1)
                           Filter: ((ordered_at >= '2025-09-01 00:00:00+00'::timestamp with time zone) AND (ordered_at < '2025-09-02 00:00:00+00'::timestamp with time zone))
                           Rows Removed by Filter: 199280
                           Buffers: shared hit=1280
                     ->  Hash (actual time=1.779..1.779 rows=5000.00 loops=1)
                           Buckets: 8192  Batches: 1  Memory Usage: 189kB
                           Buffers: shared hit=32
                           ->  Seq Scan on customers c (actual time=0.003..0.867 rows=5000.00 loops=1)
                                 Buffers: shared hit=32
 Planning:
   Buffers: shared hit=119 read=5
 Planning Time: 0.253 ms
 Execution Time: 8.347 ms
(27 rows)
```

**Diagnosis.** The Seq Scan on orders reads all 1,280 pages (`shared hit=1280`) and throws
away 199,280 rows (`Rows Removed by Filter`) to keep 720. Almost all of the time and buffers
are spent there. Run the same EXPLAIN without `COSTS OFF` and the Seq Scan shows an estimate
of roughly 700–750 rows (the exact number varies a little because ANALYZE samples rows at
random), close to the actual 720. So this is not a statistics problem; there is simply no
index for the date filter.

**Fix.** Add an index on `ordered_at` (in production: `CREATE INDEX CONCURRENTLY`), and run the
same EXPLAIN again:

```sql
-- db: empty
CREATE TABLE customers AS
SELECT g AS id, 'Customer ' || g AS name,
       (ARRAY['DE', 'FR', 'IN', 'US', 'BR'])[1 + g % 5] AS country
FROM generate_series(1, 5000) AS g;
ALTER TABLE customers ADD PRIMARY KEY (id);
CREATE TABLE orders AS
SELECT g AS id, 1 + (g * 7919) % 5000 AS customer_id,
       timestamptz '2025-01-01' + g * interval '2 minutes' AS ordered_at,
       ((g * 37) % 50000) / 100.0 AS total
FROM generate_series(1, 200000) AS g;
ALTER TABLE orders ADD PRIMARY KEY (id);
CREATE INDEX orders_ordered_at_idx ON orders (ordered_at);
VACUUM ANALYZE customers, orders;

EXPLAIN (ANALYZE, BUFFERS, COSTS OFF)
SELECT c.country, count(*) AS orders, sum(o.total) AS revenue
FROM orders o JOIN customers c ON c.id = o.customer_id
WHERE o.ordered_at >= '2025-09-01' AND o.ordered_at < '2025-09-02'
GROUP BY c.country ORDER BY revenue DESC;
```

The new plan from one run:

```text
SELECT 5000

ALTER TABLE

SELECT 200000

ALTER TABLE

CREATE INDEX

VACUUM

                                                                                 QUERY PLAN
----------------------------------------------------------------------------------------------------------------------------------------------------------------------------
 Sort (actual time=1.897..1.899 rows=5.00 loops=1)
   Sort Key: (sum(o.total)) DESC
   Sort Method: quicksort  Memory: 25kB
   Buffers: shared hit=37 read=4
   ->  HashAggregate (actual time=1.891..1.894 rows=5.00 loops=1)
         Group Key: c.country
         Batches: 1  Memory Usage: 32kB
         Buffers: shared hit=37 read=4
         ->  Hash Join (actual time=1.430..1.722 rows=720.00 loops=1)
               Hash Cond: (o.customer_id = c.id)
               Buffers: shared hit=37 read=4
               ->  Index Scan using orders_ordered_at_idx on orders o (actual time=0.017..0.124 rows=720.00 loops=1)
                     Index Cond: ((ordered_at >= '2025-09-01 00:00:00+00'::timestamp with time zone) AND (ordered_at < '2025-09-02 00:00:00+00'::timestamp with time zone))
                     Index Searches: 1
                     Buffers: shared hit=5 read=4
               ->  Hash (actual time=1.409..1.410 rows=5000.00 loops=1)
                     Buckets: 8192  Batches: 1  Memory Usage: 189kB
                     Buffers: shared hit=32
                     ->  Seq Scan on customers c (actual time=0.003..0.652 rows=5000.00 loops=1)
                           Buffers: shared hit=32
 Planning:
   Buffers: shared hit=128 read=5
 Planning Time: 0.216 ms
 Execution Time: 1.924 ms
(24 rows)
```

**Verify.** The orders side now reads only a handful of pages through the index instead of
1,280. With only 720 orders left, the planner may also switch the join itself (for example to
a nested loop with index lookups on `customers_pkey`), because the right join algorithm
depends on the row counts. Execution time drops by several times on this small dataset; on a
table with years of data the gap would be thousands of times, because the seq scan grows with
the table while the index scan grows with the size of one day.

**Monitor.** After deploying, check `pg_stat_statements` for the query's mean time, and
`pg_stat_user_indexes` to confirm the new index is used.

:::tip The fix is not always an index
Typical fixes, roughly in the order to consider them: rewrite the predicate so an existing
index can be used (no functions on columns); add or adjust an index (column order, partial,
covering); fix statistics (ANALYZE, extended statistics, higher statistics target); reduce
work (avoid `SELECT *`, filter earlier, paginate with keyset instead of OFFSET); give the
query more memory (`SET LOCAL work_mem`); change the data model (pre-aggregate, materialized
view, partitioning). Changing global planner settings is the last resort.
:::

## Practice

:::question Q1. A node shows `(cost=0.42..8.44 rows=1 width=72) (actual time=0.020..0.021 rows=1.00 loops=5000)`. How many rows did it return in total and roughly how long did it take?
**Answer:** Actual values are per loop: 1 row × 5,000 loops = 5,000 rows, and about 0.021 ms ×
5,000 ≈ 105 ms in total. This is the inner side of a nested loop. Always multiply by loops.
:::

:::question Q2. Why is a Sort node's startup cost almost equal to its total cost, while a Seq Scan's startup cost is 0?
**Answer:** A sort cannot return its first row until it has read and sorted all of its input,
so nearly all its work happens before the first row. A sequential scan can return the first
matching row immediately. Startup cost matters with LIMIT: the planner prefers plans with low
startup cost (such as walking an index in order) when only a few rows are needed.
:::

:::question Q3. What does this tell you? `Sort Method: external merge  Disk: 48200kB`
**Answer:** The sort did not fit in work_mem and spilled about 47 MB to temporary files, which
is much slower than an in-memory sort. Options: raise work_mem for this query (`SET LOCAL
work_mem = '128MB'`), sort fewer or narrower rows (select fewer columns, filter first), or
provide the order from an index so no sort is needed.
:::

:::question Q4. The planner estimates rows=1 for a filter but EXPLAIN ANALYZE shows 80,000 actual rows, and the plan uses a nested loop above it. What happened and what do you try first?
**Answer:** A severe underestimate made the nested loop look cheap; with 80,000 outer rows the
inner side runs 80,000 times. First run `ANALYZE` on the table (stale statistics are the most
common cause). If the estimate is still wrong, look for correlated columns (extended
statistics), functions on columns (expression index or rewrite), or skew (raise the column's
statistics target).
:::

:::question Q5. Compute the estimated cost of `SELECT * FROM t` if t has 1,000 pages and 50,000 rows, with default settings. What if you add `WHERE a > 5 AND b < 3`?
**Answer:** 1,000 × 1.0 + 50,000 × 0.01 = 1,500. With two operators in the filter, add 50,000
× 2 × 0.0025 = 250, total 1,750. The estimated row count changes too, but the scan cost is the
same because every row must still be read and tested.
:::

:::question Q6. Why can a Bitmap Heap Scan not satisfy an ORDER BY on the indexed column, while an Index Scan can?
**Answer:** A Bitmap Heap Scan visits rows in physical (page) order, not index order, so the
output is unsorted and a Sort is needed. An Index Scan returns rows in index order, so `ORDER
BY indexed_col LIMIT n` can stop after n rows without sorting.
:::

:::question Q7. What does `n_distinct = -0.5` mean in pg_stats?
**Answer:** A negative n_distinct is a fraction of the row count: about half as many distinct
values as rows (each value appears about twice on average). PostgreSQL stores it this way when
it expects the number of distinct values to grow with the table. `-1` means every value is
unique.
:::

:::question Q8. You run `EXPLAIN ANALYZE UPDATE accounts SET balance = 0;` to see why it is slow. What went wrong?
**Answer:** EXPLAIN ANALYZE executes the statement, so every balance is now 0 (in autocommit
mode the change is committed). Always wrap data-changing statements in `BEGIN; … ROLLBACK;`
when analyzing them, or use plain EXPLAIN.
:::

:::exercise Find the reason for the estimate
A report filters `WHERE lower(status) = 'queued'` and the plan shows a terrible row estimate.
On a 30,000-row jobs table with 10,000 queued jobs, show the estimate, explain where the
number comes from, then fix the estimate without changing the query.

**Solution**

```sql
-- db: empty
CREATE TABLE jobs AS
SELECT g AS id, CASE WHEN g % 3 = 0 THEN 'QUEUED' ELSE 'DONE' END AS status
FROM generate_series(1, 30000) AS g;
ANALYZE jobs;

EXPLAIN SELECT * FROM jobs WHERE lower(status) = 'queued';

CREATE INDEX jobs_lower_status_idx ON jobs (lower(status));
ANALYZE jobs;

EXPLAIN SELECT * FROM jobs WHERE lower(status) = 'queued';
```

```text
SELECT 30000

ANALYZE

                       QUERY PLAN
--------------------------------------------------------
 Seq Scan on jobs  (cost=0.00..642.00 rows=150 width=9)
   Filter: (lower(status) = 'queued'::text)
(2 rows)

CREATE INDEX

ANALYZE

                                        QUERY PLAN
------------------------------------------------------------------------------------------
 Bitmap Heap Scan on jobs  (cost=113.79..455.79 rows=10000 width=9)
   Recheck Cond: (lower(status) = 'queued'::text)
   ->  Bitmap Index Scan on jobs_lower_status_idx  (cost=0.00..111.29 rows=10000 width=0)
         Index Cond: (lower(status) = 'queued'::text)
(4 rows)
```

The planner has no statistics on `lower(status)`, so it uses a fixed default selectivity of
0.5% for equality: 30,000 × 0.005 = 150 rows. An expression index makes ANALYZE collect
statistics on the expression itself, and the estimate becomes 10,000, which is right. With
the correct estimate the planner also correctly prefers a sequential scan: a third of the
table matches. (If you do not want the index, PostgreSQL 14+ also supports
`CREATE STATISTICS … ON (lower(status)) FROM jobs`.)
:::

:::exercise Fix a slow customer lookup
The support tool runs `SELECT id, ordered_at, total FROM orders WHERE customer_id = 1234
ORDER BY ordered_at DESC LIMIT 10` on a 200,000-row orders table. Show the plan before and
after your fix, and explain each change in the plan.

**Solution**

```sql
-- db: empty
CREATE TABLE orders AS
SELECT g AS id, 1 + (g * 7919) % 5000 AS customer_id,
       timestamptz '2025-01-01' + g * interval '2 minutes' AS ordered_at,
       ((g * 37) % 50000) / 100.0 AS total
FROM generate_series(1, 200000) AS g;
VACUUM ANALYZE orders;

EXPLAIN (COSTS OFF)
SELECT id, ordered_at, total FROM orders
WHERE customer_id = 1234 ORDER BY ordered_at DESC LIMIT 10;

CREATE INDEX orders_customer_time_idx ON orders (customer_id, ordered_at DESC);

EXPLAIN (COSTS OFF)
SELECT id, ordered_at, total FROM orders
WHERE customer_id = 1234 ORDER BY ordered_at DESC LIMIT 10;
```

```text
SELECT 200000

VACUUM

                 QUERY PLAN
--------------------------------------------
 Limit
   ->  Sort
         Sort Key: ordered_at DESC
         ->  Seq Scan on orders
               Filter: (customer_id = 1234)
(5 rows)

CREATE INDEX

                        QUERY PLAN
-----------------------------------------------------------
 Limit
   ->  Index Scan using orders_customer_time_idx on orders
         Index Cond: (customer_id = 1234)
(3 rows)
```

Before: a Seq Scan reads all 200,000 rows, filters to the customer's 40 orders, and a top-N
heapsort keeps the 10 newest. After: the composite index jumps straight to customer 1234,
already ordered by `ordered_at DESC`, so the Sort node disappears and the Limit stops after
10 index entries. The work no longer depends on the table size.
:::

:::exercise Correlated columns in a warehouse table
A `shipments` table has `warehouse` and `region` columns where each warehouse belongs to
exactly one region. Queries filter on both and the planner underestimates, leading to nested
loops. Build a 30,000-row example where 10 warehouses map to 2 regions, show the bad estimate
for `warehouse = 'W3' AND region = 'north'`, and fix it with extended statistics.

**Solution**

```sql
-- db: empty
CREATE TABLE shipments AS
SELECT g AS id, 'W' || (g % 10) AS warehouse,
       CASE WHEN g % 10 < 5 THEN 'north' ELSE 'south' END AS region
FROM generate_series(1, 30000) AS g;
ANALYZE shipments;

EXPLAIN SELECT * FROM shipments WHERE warehouse = 'W3' AND region = 'north';

CREATE STATISTICS shipments_wh_region (dependencies) ON warehouse, region FROM shipments;
ANALYZE shipments;

EXPLAIN SELECT * FROM shipments WHERE warehouse = 'W3' AND region = 'north';

SELECT statistics_name, dependencies FROM pg_stats_ext WHERE tablename = 'shipments';
```

```text
SELECT 30000

ANALYZE

                            QUERY PLAN
-------------------------------------------------------------------
 Seq Scan on shipments  (cost=0.00..642.00 rows=1500 width=13)
   Filter: ((warehouse = 'W3'::text) AND (region = 'north'::text))
(2 rows)

CREATE STATISTICS

ANALYZE

                            QUERY PLAN
-------------------------------------------------------------------
 Seq Scan on shipments  (cost=0.00..642.00 rows=3000 width=13)
   Filter: ((warehouse = 'W3'::text) AND (region = 'north'::text))
(2 rows)

   statistics_name   |                        dependencies
---------------------+------------------------------------------------------------
 shipments_wh_region | [{"attributes": [2], "dependency": 3, "degree": 1.000000}]
(1 row)
```

Assuming independence, the planner multiplies 1/10 × 1/2 and expects 1,500 rows; the truth
is 3,000 (every W3 shipment is in the north). The `dependencies` statistic records that
`warehouse` determines `region` with degree 1.0, and the estimate becomes correct. Remember
that extended statistics are only built by ANALYZE.
:::

:::remember
- A plan is a tree; read it **from the innermost nodes outward**, and remember a parent's cost includes its children.
- `EXPLAIN` shows estimates; `EXPLAIN ANALYZE` **runs** the query and shows actual time, rows and **loops** (per-loop values). Wrap writes in `BEGIN … ROLLBACK`.
- `BUFFERS` (default with ANALYZE in PostgreSQL 18) shows pages hit and read: often the clearest measure of work.
- Scans: **Seq**, **Index**, **Index Only**, **Bitmap**. Joins: **Nested Loop** (small outer + index), **Hash** (big unsorted inputs), **Merge** (sorted inputs).
- Sorts and hashes use **work_mem** per node; `Disk:` and `external merge` mean spills.
- Cost = pages × page costs + rows × CPU costs; on SSDs lower `random_page_cost` to about 1.1.
- Row estimates come from **pg_stats** (MCVs, histograms, n_distinct, correlation) gathered by **ANALYZE**; ANDed conditions are assumed independent unless you add **extended statistics**.
- Most bad plans come from **bad row estimates**: compare estimated and actual rows, fix the lowest wrong node first.
- Workflow: capture → EXPLAIN (ANALYZE, BUFFERS) → expensive node → estimates → one change → verify → monitor.
:::
