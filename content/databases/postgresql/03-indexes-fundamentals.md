# Indexes Fundamentals

:::goals
- Explain what an index is and how a B-tree finds one row among millions in a few page reads
- Measure the cost an index adds to every INSERT, UPDATE and DELETE
- Design multicolumn indexes with the right column order and explain the leftmost-prefix rule and PostgreSQL 18 skip scan
- Use unique, partial, expression and covering (INCLUDE) indexes
- Get index-only scans and explain the role of the visibility map
- Recognise the common reasons an index is not used
- Find unused, duplicate and missing indexes with the statistics views
:::

Indexes are the single biggest performance tool you have. A missing index turns a 1 ms query
into a 2-second one; too many indexes slow every write and waste memory. This chapter covers
the default index type, the **B-tree**, and every way of shaping it. Chapter 4 covers the
other index types, and Chapter 5 teaches you to read the plans that show whether an index is
used.

## Our test table

The sample shop database is tiny: every table fits in one page, so PostgreSQL never needs an
index there. To see real effects we need volume. Most examples in this chapter build a
support-ticket table with 200,000 rows. The data is generated from the row number `g`, so it
is the same every time you run it:

```sql
-- db: empty
CREATE TABLE tickets AS
SELECT g AS id,
       1 + (g * 7919) % 5000 AS customer_id,
       CASE WHEN g % 50 = 0 THEN 'open'
            WHEN g % 10 = 0 THEN 'pending'
            ELSE 'closed' END AS status,
       'user' || g || '@example.com' AS email,
       timestamptz '2025-01-01' + g * interval '2 minutes' AS created_at,
       repeat('x', 40) AS note
FROM generate_series(1, 200000) AS g;
VACUUM ANALYZE tickets;

SELECT status, count(*) FROM tickets GROUP BY status ORDER BY count(*);
SELECT relpages, reltuples, pg_size_pretty(pg_relation_size('tickets')) AS size
FROM pg_class WHERE relname = 'tickets';
```

```text
SELECT 200000

VACUUM

 status  | count
---------+--------
 open    |   4000
 pending |  16000
 closed  | 180000
(3 rows)

 relpages | reltuples | size
----------+-----------+-------
     3136 |    200000 | 25 MB
(1 row)
```

About 5,000 customers, 2% of tickets open, 8% pending, 90% closed, one ticket every two
minutes through most of 2025. The table is 3,136 pages (about 25 MB).

:::note VACUUM ANALYZE in examples
On a real server, autovacuum would analyze and vacuum a freshly loaded table for you within
a minute or so. The browser database has no background workers, so the examples run
`VACUUM ANALYZE` by hand. Chapter 8 explains both commands.
:::

## What an index is

:::eli10 The index at the back of a book
To find "photosynthesis" in a 600-page biology book you could read every page (slow), or
turn to the index at the back: the words are in alphabetical order, so you find the word
quickly, and it tells you "pages 112, 340". An index in a database is the same thing: a
separate, sorted list of values, each with the address of the row that holds it.
:::

Without an index, the only way to find `email = 'user4242@example.com'` is a **sequential
scan**: read all 3,136 pages and test every row. Let's measure it with `EXPLAIN ANALYZE`
(Chapter 5 explains every line; for now look at the scan type, the `Buffers` line and the
`Execution Time`):

```sql
-- db: empty
CREATE TABLE tickets AS
SELECT g AS id, 1 + (g * 7919) % 5000 AS customer_id,
       'user' || g || '@example.com' AS email, repeat('x', 40) AS note
FROM generate_series(1, 200000) AS g;
VACUUM ANALYZE tickets;

EXPLAIN (ANALYZE, COSTS OFF) SELECT id FROM tickets WHERE email = 'user4242@example.com';

CREATE INDEX tickets_email_idx ON tickets (email);

EXPLAIN (ANALYZE, COSTS OFF) SELECT id FROM tickets WHERE email = 'user4242@example.com';
```

On one run the output looked like this (your timings will differ):

```text
SELECT 200000

VACUUM

                            QUERY PLAN
------------------------------------------------------------------
 Seq Scan on tickets (actual time=0.269..7.859 rows=1.00 loops=1)
   Filter: (email = 'user4242@example.com'::text)
   Rows Removed by Filter: 199999
   Buffers: shared hit=2304 read=192
 Planning:
   Buffers: shared hit=16
 Planning Time: 0.049 ms
 Execution Time: 7.895 ms
(8 rows)

CREATE INDEX

                                         QUERY PLAN
--------------------------------------------------------------------------------------------
 Index Scan using tickets_email_idx on tickets (actual time=0.013..0.014 rows=1.00 loops=1)
   Index Cond: (email = 'user4242@example.com'::text)
   Index Searches: 1
   Buffers: shared hit=1 read=3
 Planning:
   Buffers: shared hit=16 read=1
 Planning Time: 0.086 ms
 Execution Time: 0.027 ms
(8 rows)
```

The sequential scan touched every page (about 2,500 for this narrower table) and threw away
199,999 rows to return one. The index scan touched **4 pages**: three index levels and one table page. The time
dropped by two orders of magnitude. With 200 million rows the scan would take about 1,000
times longer, but the index lookup would only need one or two more page reads.

## How a B-tree works

:::eli10 A tree of signposts
Picture a giant library. At the entrance a signpost says "A–F left, G–M middle, N–Z right".
In the middle hall another signpost splits G–M into smaller ranges. After two or three
signposts you are at the right shelf, and the books on each shelf are in order. Even a
library with a billion books needs only a few signposts.
:::

**B-tree** (balanced tree) is the default index type: `CREATE INDEX` without `USING` makes
one. Its structure:

```text
                          [ root page ]
                 keys: 1 | 5000 | 10000 | ...
                  /         |          \
        [ internal page ] [ internal page ] ...
          keys: ...          keys: ...
           /     \              /     \
   [ leaf ] <-> [ leaf ] <-> [ leaf ] <-> [ leaf ]     leaves are linked both ways
   (key, ctid)  (key, ctid)  (key, ctid)  ...         sorted by key
```

- Every page is an 8 kB page, like table pages.
- **Leaf pages** hold `(key, ctid)` entries in sorted order. The ctid is the row's address
  in the table (Chapter 1).
- **Internal pages** hold separator keys and pointers to the pages below.
- The tree is **balanced**: every leaf is at the same depth.
- Leaves are **linked** to their neighbours, so a range query (`BETWEEN`, `>`, `ORDER BY …
  LIMIT`) finds the first key and then walks sideways.

Because one page holds hundreds of entries (the **fan-out**), the tree stays shallow. You can
see the shape with `pageinspect`:

```sql
-- db: empty
CREATE EXTENSION pageinspect;
CREATE TABLE nums AS SELECT g AS id FROM generate_series(1, 200000) AS g;
CREATE INDEX nums_id_idx ON nums (id);

SELECT level AS root_level, root FROM bt_metap('nums_id_idx');
SELECT pg_relation_size('nums_id_idx') / 8192 AS index_pages;
SELECT type, live_items, avg_item_size, btpo_level
FROM bt_page_stats('nums_id_idx', 100);
```

```text
CREATE EXTENSION

SELECT 200000

CREATE INDEX

 root_level | root
------------+------
          2 |  290
(1 row)

 index_pages
-------------
         551
(1 row)

 type | live_items | avg_item_size | btpo_level
------+------------+---------------+------------
 l    |        367 |            16 |          0
(1 row)
```

The root is at level 2, so the tree has three levels: the root, one level of internal pages,
and the leaves (level 0). A leaf page
(type `l`, level 0) holds hundreds of 16-byte entries (8-byte header plus 4-byte integer,
aligned, plus its line pointer). With roughly 400 entries per page, three levels hold
400³ = 64 million keys and four levels hold 25 billion. That is why a B-tree lookup is
"logarithmic": doubling the table size adds almost nothing.

:::concept B-tree details worth knowing
- **Page splits.** When a leaf is full, PostgreSQL splits it into two half-full pages and
  adds a separator to the parent. Inserting increasing keys (identity, timestamps, UUID v7)
  always splits the right-most page and leaves the others packed; random keys (UUID v4)
  split pages all over the tree and leave them about 70% full.
- **Fillfactor.** B-tree leaves are filled to 90% on `CREATE INDEX` (`fillfactor = 90`),
  leaving room for later inserts.
- **Deduplication** (PostgreSQL 13+). Duplicate keys are stored once with a list of ctids
  (a "posting list"), so an index on a low-cardinality column is much smaller than before.
- **Bottom-up deletion** (PostgreSQL 14+). Before splitting a page, PostgreSQL removes index
  entries that point to dead row versions, which limits bloat from frequent updates.
- **Index entries carry no visibility information.** An index does not know whether the
  row it points to is visible to your transaction; only the heap tuple's xmin/xmax (or the
  visibility map) can tell. This is why index-only scans need the visibility map (below).
:::

## Indexes are not free: the write cost

:::eli10 Every new book needs index cards
When the library buys a new book, the librarian must also write a card for every catalogue:
by title, by author, by subject. Three catalogues mean three cards for every new book.
Finding books gets faster; adding books gets slower.
:::

Every index must be updated on every INSERT, on every DELETE (eventually, by VACUUM), and on
every UPDATE that cannot use a HOT update (Chapter 8). Measure it by counting WAL bytes for
20,000 inserts into a table with no indexes and one with four:

```sql
-- db: empty
CREATE TABLE no_idx   (id int, email text, created_at timestamptz, score int);
CREATE TABLE four_idx (id int PRIMARY KEY, email text, created_at timestamptz, score int);
CREATE INDEX ON four_idx (email);
CREATE INDEX ON four_idx (created_at);
CREATE INDEX ON four_idx (score);

SELECT set_config('demo.a', pg_current_wal_lsn()::text, false) IS NOT NULL AS ok;
INSERT INTO no_idx
SELECT g, 'u' || g || '@x.com', timestamptz '2025-01-01' + g * interval '1 min', g % 1000
FROM generate_series(1, 20000) g;
SELECT set_config('demo.b', pg_current_wal_lsn()::text, false) IS NOT NULL AS ok;
INSERT INTO four_idx
SELECT g, 'u' || g || '@x.com', timestamptz '2025-01-01' + g * interval '1 min', g % 1000
FROM generate_series(1, 20000) g;

SELECT pg_size_pretty(pg_wal_lsn_diff(current_setting('demo.b')::pg_lsn,
                                      current_setting('demo.a')::pg_lsn)) AS wal_no_idx,
       pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(),
                                      current_setting('demo.b')::pg_lsn)) AS wal_four_idx,
       pg_size_pretty(pg_table_size('four_idx'))   AS table_size,
       pg_size_pretty(pg_indexes_size('four_idx')) AS all_index_size;
```

```text
CREATE TABLE

CREATE TABLE

CREATE INDEX

CREATE INDEX

CREATE INDEX

 ok
----
 t
(1 row)

INSERT 0 20000

 ok
----
 t
(1 row)

INSERT 0 20000

 wal_no_idx | wal_four_idx | table_size | all_index_size
------------+--------------+------------+----------------
 1802 kB    | 7653 kB      | 1288 kB    | 2200 kB
(1 row)
```

The same rows cost about **four times the WAL** with four indexes, and the indexes take more
space than the table itself. Every index also competes for space in shared_buffers.

:::tip Index for your queries, not your columns
Do not add an index "just in case" on every column. Add one when a real, frequent query
needs it, and verify with EXPLAIN that it is used. A write-heavy table (events, logs) may
deserve one or two indexes; a read-heavy lookup table may deserve several.
:::

## Multicolumn indexes and column order

:::eli10 A phone book
A phone book is sorted by **last name, then first name**. Finding "Smith, Anna" is easy.
Finding every "Smith" is easy. But finding everybody called "Anna" (any last name) is hard:
the Annas are scattered through the whole book. The order of the sorting keys matters.
:::

An index on `(a, b)` is sorted by `a`, and by `b` *within* each `a`. That gives the
**leftmost-prefix rule**: the index serves conditions on `a`, or on `a` and `b`, but is much
less useful for conditions on `b` alone.

```sql
-- db: empty
CREATE TABLE readings AS
SELECT g AS id, g % 100 AS sensor_id,
       timestamptz '2025-01-01' + g * interval '1 min' AS taken_at
FROM generate_series(1, 100000) AS g;
CREATE INDEX readings_sensor_time_idx ON readings (sensor_id, taken_at);
ANALYZE readings;

-- 1. equality on the first column + ORDER BY the second: perfect fit, no sort needed
EXPLAIN (COSTS OFF)
SELECT * FROM readings WHERE sensor_id = 5 ORDER BY taken_at DESC LIMIT 10;

-- 2. a range on the second column only, ordered by it: the index order is useless
EXPLAIN (COSTS OFF)
SELECT * FROM readings WHERE taken_at > '2025-02-01' ORDER BY taken_at LIMIT 10;
```

```text
SELECT 100000

CREATE INDEX

ANALYZE

                              QUERY PLAN
----------------------------------------------------------------------
 Limit
   ->  Index Scan Backward using readings_sensor_time_idx on readings
         Index Cond: (sensor_id = 5)
(3 rows)

                                      QUERY PLAN
---------------------------------------------------------------------------------------
 Limit
   ->  Sort
         Sort Key: taken_at
         ->  Seq Scan on readings
               Filter: (taken_at > '2025-02-01 00:00:00+00'::timestamp with time zone)
(5 rows)
```

Query 1 walks the index backwards inside `sensor_id = 5` and stops after 10 entries: no
sorting at all. Query 2 cannot use the index order, because across all sensors the index is
not sorted by time, so PostgreSQL scans and sorts.

### Equality first, range last

For `WHERE a = ? AND b > ?`, put the **equality column first**. The index then jumps to
`a = ?` and reads one contiguous run of `b` values. With `(b, a)` it would read every entry
with `b > ?` and filter out most of them. The rule of thumb for column order:

1. Columns compared with `=` (most selective first if you have to choose).
2. Then the column used for a range (`<`, `>`, `BETWEEN`) **or** for `ORDER BY`.
3. Only one range column can be used efficiently; columns after it only filter.

### Skip scan (PostgreSQL 18)

Before PostgreSQL 18, a condition on only the second column (`taken_at = …`) could at best
scan the *whole* index. PostgreSQL 18 adds **skip scan**: if the first column has few
distinct values, the B-tree does one small search per distinct value of the first column:

```sql
-- db: empty
CREATE TABLE readings AS
SELECT g AS id, g % 100 AS sensor_id,
       timestamptz '2025-01-01' + g * interval '1 min' AS taken_at
FROM generate_series(1, 100000) AS g;
CREATE INDEX readings_sensor_time_idx ON readings (sensor_id, taken_at);
VACUUM ANALYZE readings;

EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
SELECT * FROM readings WHERE taken_at = '2025-02-01 00:00+00';
```

```text
SELECT 100000

CREATE INDEX

VACUUM

                                    QUERY PLAN
----------------------------------------------------------------------------------
 Index Scan using readings_sensor_time_idx on readings (actual rows=1.00 loops=1)
   Index Cond: (taken_at = '2025-02-01 00:00:00+00'::timestamp with time zone)
   Index Searches: 102
(3 rows)
```

`Index Searches: 102` means it jumped into the index about once per distinct `sensor_id`
(there are 100), plus a couple of extra probes, instead of reading all 100,000 entries. Skip scan is a nice
safety net, but it only helps when the leading column has few distinct values; an index
whose first column is the one you filter on is still the better design.

## Unique indexes

A **unique index** guarantees no two rows have the same key. `PRIMARY KEY` and `UNIQUE`
constraints are implemented by creating a unique B-tree index. Prefer declaring the
**constraint** (it documents intent and can be the target of a foreign key); create a bare
unique index when you need something constraints cannot express, such as a partial or
expression unique index (below).

:::concept NULLs in unique indexes
By default NULLs are *distinct* from each other, so a unique column can hold many NULLs. Since
PostgreSQL 15 you can write `UNIQUE NULLS NOT DISTINCT` to allow at most one NULL. Unique
checks happen at insert time against the index, including rows from transactions that have
not committed yet: a second transaction inserting the same key **waits** to see whether the
first commits (Chapter 7).
:::

## Partial indexes

:::eli10 An index of only the overdue books
The librarian rarely cares about the 100,000 books on the shelves, only the 200 that are
overdue. So she keeps a tiny notebook listing just the overdue ones. It is small, quick to
read and quick to update.
:::

A **partial index** has a `WHERE` clause and indexes only matching rows. Only 2% of tickets
are open, and the support dashboard asks about open tickets all day:

```sql
-- db: empty
CREATE TABLE tickets AS
SELECT g AS id,
       CASE WHEN g % 50 = 0 THEN 'open' WHEN g % 10 = 0 THEN 'pending'
            ELSE 'closed' END AS status,
       timestamptz '2025-01-01' + g * interval '2 minutes' AS created_at
FROM generate_series(1, 200000) AS g;

CREATE INDEX tickets_created_idx ON tickets (created_at);
CREATE INDEX tickets_open_created_idx ON tickets (created_at) WHERE status = 'open';
ANALYZE tickets;

SELECT indexrelname, pg_size_pretty(pg_relation_size(indexrelid)) AS size
FROM pg_stat_user_indexes ORDER BY indexrelname;

EXPLAIN (COSTS OFF)
SELECT id FROM tickets WHERE status = 'open' ORDER BY created_at LIMIT 20;
```

```text
SELECT 200000

CREATE INDEX

CREATE INDEX

ANALYZE

       indexrelname       |  size
--------------------------+---------
 tickets_created_idx      | 4408 kB
 tickets_open_created_idx | 104 kB
(2 rows)

                         QUERY PLAN
------------------------------------------------------------
 Limit
   ->  Index Scan using tickets_open_created_idx on tickets
(2 rows)
```

The partial index is **40 times smaller** (104 kB vs 4.4 MB), and the planner uses it,
because the query's `WHERE status = 'open'` matches the index predicate. The condition does
not even appear as a filter: every entry in the index already satisfies it.

The planner uses a partial index only if it can **prove** the query's WHERE implies the
index's WHERE. `status = 'open'` works; `status = $1` in a generic prepared plan does not
(the value is unknown at planning time). Classic uses:

- `WHERE deleted_at IS NULL` for soft-deleted tables (Volume 2).
- `WHERE status IN ('queued', 'running')` for job queues (Chapter 7).
- **Partial unique indexes** for rules like "one active subscription per user":

```sql
-- db: empty
-- expect: error
CREATE TABLE subscriptions (id int, user_id int, status text);
CREATE UNIQUE INDEX one_active_sub ON subscriptions (user_id) WHERE status = 'active';

INSERT INTO subscriptions VALUES (1, 7, 'cancelled'), (2, 7, 'cancelled'), (3, 7, 'active');
INSERT INTO subscriptions VALUES (4, 7, 'active');
```

```text
CREATE TABLE

CREATE INDEX

INSERT 0 3

ERROR:  duplicate key value violates unique constraint "one_active_sub"
DETAIL:  Key (user_id)=(7) already exists.
```

## Expression indexes

:::eli10 An index of names in lower case
If people search the phone book in random capitals ("SMITH", "smith"), the librarian makes a
second book where every name is written in lower case, and searches always use that one. The
index stores the *result of a formula*, not the raw value.
:::

An index can store the result of an expression. The query must use **the same expression**:

```sql
-- db: empty
CREATE TABLE tickets AS
SELECT g AS id, 'User' || g || '@Example.com' AS email
FROM generate_series(1, 200000) AS g;
CREATE INDEX tickets_email_lower_idx ON tickets (lower(email));
ANALYZE tickets;

EXPLAIN (COSTS OFF) SELECT id FROM tickets WHERE lower(email) = 'user77@example.com';
EXPLAIN (COSTS OFF) SELECT id FROM tickets WHERE email = 'User77@Example.com';
```

```text
SELECT 200000

CREATE INDEX

ANALYZE

                        QUERY PLAN
-----------------------------------------------------------
 Index Scan using tickets_email_lower_idx on tickets
   Index Cond: (lower(email) = 'user77@example.com'::text)
(2 rows)

                   QUERY PLAN
------------------------------------------------
 Seq Scan on tickets
   Filter: (email = 'User77@Example.com'::text)
(2 rows)
```

The first query uses the index; the second compares the raw column, which is not indexed.
Expression indexes need **immutable** functions (same rules as generated columns, Chapter 2).
PostgreSQL also keeps statistics on the indexed expression after ANALYZE, which improves row
estimates for queries that use it. Other typical expressions: `(data->>'customer_id')` on
jsonb, `date_trunc('day', created_at AT TIME ZONE 'UTC')`, `(a + b)`.

## Covering indexes and index-only scans

:::eli10 Answering from the index card
If the index card says "photosynthesis, page 112, chapter 4" and your question is "which
chapter mentions photosynthesis?", you do not need to open the book at all: the card already
has the answer. That is an index-only scan.
:::

Normally an index scan finds the ctid in the index, then visits the table page to fetch the
row (the "heap fetch"). If every column the query needs is in the index, PostgreSQL can do an
**index-only scan** and skip the table, *if* it knows the row is visible.

`INCLUDE` adds non-key columns to the leaf entries: they are carried along for index-only
scans but are not part of the sort order or the uniqueness check:

```sql
-- db: empty
CREATE TABLE tickets AS
SELECT g AS id, 1 + (g * 7919) % 5000 AS customer_id,
       CASE WHEN g % 50 = 0 THEN 'open' ELSE 'closed' END AS status,
       repeat('x', 40) AS note
FROM generate_series(1, 200000) AS g;
CREATE INDEX tickets_cust_idx ON tickets (customer_id) INCLUDE (status);
VACUUM ANALYZE tickets;

EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
SELECT customer_id, status FROM tickets WHERE customer_id BETWEEN 100 AND 110;

UPDATE tickets SET note = 'edited' WHERE customer_id = 105;

EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
SELECT customer_id, status FROM tickets WHERE customer_id BETWEEN 100 AND 110;
```

```text
SELECT 200000

CREATE INDEX

VACUUM

                                   QUERY PLAN
--------------------------------------------------------------------------------
 Index Only Scan using tickets_cust_idx on tickets (actual rows=440.00 loops=1)
   Index Cond: ((customer_id >= 100) AND (customer_id <= 110))
   Heap Fetches: 0
   Index Searches: 1
(4 rows)

UPDATE 40

                                   QUERY PLAN
--------------------------------------------------------------------------------
 Index Only Scan using tickets_cust_idx on tickets (actual rows=440.00 loops=1)
   Index Cond: ((customer_id >= 100) AND (customer_id <= 110))
   Heap Fetches: 58
   Index Searches: 1
(4 rows)
```

Right after VACUUM: `Heap Fetches: 0`, the table was never touched. After updating 40 rows,
PostgreSQL had to visit the table for 58 of the 440 entries: every entry whose heap page is no
longer marked all-visible, including the pages that received the new row versions.

:::concept The visibility map makes index-only scans possible
Index entries have no visibility information (xmin/xmax live only in the heap). So how can
PostgreSQL skip the heap? The **visibility map** (the `_vm` fork, Chapter 1) keeps two bits
per heap page; one means **all-visible**: every tuple on the page is visible to every
transaction. VACUUM sets the bit; any change to the page clears it. During an index-only scan,
for each entry PostgreSQL checks the bit for that heap page: set → trust the index; clear →
fetch the heap tuple to check visibility (a heap fetch). So index-only scans work well on
tables that are vacuumed often relative to how often they change. You can see the map with
`pg_visibility_map('tickets')`.
:::

:::tip INCLUDE vs adding a key column
`(customer_id) INCLUDE (status)` and `(customer_id, status)` both allow the index-only scan
above. Use INCLUDE when the extra column is only *returned*, never filtered or sorted on:
it keeps internal pages smaller and, for unique indexes, it lets you add columns without
changing what "unique" means (`UNIQUE (email) INCLUDE (name)`). Do not include large
columns: they bloat every leaf page.
:::

## When an index is not used

:::eli10 Sometimes reading the whole book is faster
If you want every page that contains the word "the", using the index is silly: you would
flip back and forth to almost every page. Reading the book straight through is faster. The
planner makes the same judgement for you.
:::

The planner chooses an index only if it estimates it is **cheaper** (Chapter 5 explains the
cost model). Here are the usual reasons it does not, each shown on the same table:

```sql
-- db: empty
CREATE TABLE tickets AS
SELECT g AS id, 1 + (g * 7919) % 5000 AS customer_id,
       CASE WHEN g % 50 = 0 THEN 'open' WHEN g % 10 = 0 THEN 'pending'
            ELSE 'closed' END AS status,
       timestamptz '2025-01-01' + g * interval '2 minutes' AS created_at
FROM generate_series(1, 200000) AS g;
CREATE INDEX ON tickets (status);
CREATE INDEX ON tickets (customer_id);
CREATE INDEX ON tickets (created_at);
ANALYZE tickets;

-- (a) low selectivity: 90% of rows match
EXPLAIN (COSTS OFF) SELECT id FROM tickets WHERE status = 'closed';
-- (b) a function wraps the indexed column
EXPLAIN (COSTS OFF) SELECT id FROM tickets
WHERE date(created_at AT TIME ZONE 'UTC') = '2025-02-01';
-- (b, fixed) rewrite as a range on the raw column
EXPLAIN (COSTS OFF) SELECT id FROM tickets
WHERE created_at >= '2025-02-01' AND created_at < '2025-02-02';
-- (c) the column is cast to another type
EXPLAIN (COSTS OFF) SELECT id FROM tickets WHERE customer_id::text = '42';
```

```text
SELECT 200000

CREATE INDEX

CREATE INDEX

CREATE INDEX

ANALYZE

             QUERY PLAN
-------------------------------------
 Seq Scan on tickets
   Filter: (status = 'closed'::text)
(2 rows)

                                  QUERY PLAN
------------------------------------------------------------------------------
 Seq Scan on tickets
   Filter: (date((created_at AT TIME ZONE 'UTC'::text)) = '2025-02-01'::date)
(2 rows)

                                                                        QUERY PLAN
----------------------------------------------------------------------------------------------------------------------------------------------------------
 Index Scan using tickets_created_at_idx on tickets
   Index Cond: ((created_at >= '2025-02-01 00:00:00+00'::timestamp with time zone) AND (created_at < '2025-02-02 00:00:00+00'::timestamp with time zone))
(2 rows)

                  QUERY PLAN
----------------------------------------------
 Seq Scan on tickets
   Filter: ((customer_id)::text = '42'::text)
(2 rows)
```

The full list to check when "my index is not used":

| Cause | Example | Fix |
|---|---|---|
| Too many rows match | `status = 'closed'` (90%) | Nothing: a seq scan *is* faster. Maybe a partial index on the rare values |
| Function or arithmetic on the column | `date(created_at) = …`, `price * 1.2 > 100` | Rewrite as a range on the raw column, or add an expression index |
| Type mismatch / cast on the column | `customer_id::text = '42'`, comparing `bigint` to `numeric` | Compare with a value of the column's type |
| Leading wildcard | `email LIKE '%@gmail.com'` | Trigram index (Chapter 4) or a reversed expression index |
| Pattern match with a non-C collation | `LIKE 'user1%'` on `en_US.UTF-8` | Index with `text_pattern_ops`, or a `COLLATE "C"` index |
| Wrong column order | index `(a, b)`, query on `b` | Add an index starting with `b`, or rely on skip scan if `a` has few values |
| Tiny table | the sample shop tables | Nothing: one page is read faster without an index |
| Stale or missing statistics | just bulk-loaded a table | `ANALYZE` (Chapter 5) |
| OR across columns | `a = 1 OR b = 2` | Usually fine (BitmapOr of two indexes), or rewrite as UNION |
| Generic plan with unknown parameter | partial index + `$1` | Use a literal for the partial predicate |

:::warning Never "fix" the planner with enable_seqscan = off in production
`SET enable_seqscan = off` is a great *diagnostic*: it makes sequential scans look extremely
expensive, so you can see whether an index *could* be used and what it would cost. If the
forced index plan is slower, the planner was right. Turning it off globally hides the real
problem (statistics, query shape, missing index) and makes other queries worse.
:::

## Managing indexes in production

### Too many indexes

Each index costs write time, WAL, disk, backup size, cache space, and planning time. Typical
waste:

- **Unused** indexes (created for a query that no longer exists).
- **Duplicate** indexes: two identical definitions, often one from a constraint and one
  created by hand.
- **Redundant prefixes**: an index on `(a)` when `(a, b)` exists. The `(a, b)` index serves
  queries on `a` alone too (slightly bigger, usually fine). Exception: keep `(a)` if it is
  a unique constraint or much smaller and very hot.

### Finding unused indexes

`pg_stat_user_indexes.idx_scan` counts how many times each index has been used since
statistics were last reset. In the browser we must flush the statistics by hand; on a real
server they are flushed automatically within a second:

```sql
-- db: empty
CREATE TABLE orders_big AS
SELECT g AS id, g % 1000 AS customer_id, g % 7 AS warehouse_id
FROM generate_series(1, 50000) AS g;
CREATE INDEX orders_big_id_idx ON orders_big (id);
CREATE INDEX orders_big_customer_idx ON orders_big (customer_id);
CREATE INDEX orders_big_warehouse_idx ON orders_big (warehouse_id);
ANALYZE orders_big;

SELECT count(*) FROM orders_big WHERE id = 10;
SELECT count(*) FROM orders_big WHERE customer_id = 42;
SELECT count(*) FROM orders_big WHERE customer_id = 43;

SELECT pg_stat_force_next_flush();
SELECT pg_stat_clear_snapshot();

SELECT indexrelname, idx_scan, pg_size_pretty(pg_relation_size(indexrelid)) AS size
FROM pg_stat_user_indexes
WHERE relname = 'orders_big'
ORDER BY idx_scan, indexrelname;
```

The last result is the interesting one:

```text
SELECT 50000

CREATE INDEX

CREATE INDEX

CREATE INDEX

ANALYZE

 count
-------
     1
(1 row)

 count
-------
    50
(1 row)

 count
-------
    50
(1 row)

 pg_stat_force_next_flush
--------------------------

(1 row)

 pg_stat_clear_snapshot
------------------------

(1 row)

       indexrelname       | idx_scan |  size
--------------------------+----------+---------
 orders_big_warehouse_idx |        0 | 360 kB
 orders_big_id_idx        |        1 | 1112 kB
 orders_big_customer_idx  |        2 | 368 kB
(3 rows)
```

`orders_big_warehouse_idx` was never used: a candidate to drop. Before dropping an index in
production, check:

- the statistics period is long enough to include monthly jobs and reports (check
  `stats_reset` in `pg_stat_database`),
- every **replica** too: `idx_scan` is per server, and read replicas run different queries,
- the index does not back a constraint (`pg_constraint.conindid`).

Then drop it with `DROP INDEX CONCURRENTLY` so it does not block writes.

### Finding duplicate indexes

Indexes with the same table, columns, expressions and predicate are duplicates:

```sql
CREATE INDEX customers_email_dup ON customers (email);

SELECT indrelid::regclass AS table_name,
       array_agg(indexrelid::regclass ORDER BY indexrelid) AS same_indexes
FROM pg_index
GROUP BY indrelid, indkey::text, indclass::text,
         coalesce(indexprs::text, ''), coalesce(indpred::text, '')
HAVING count(*) > 1;
```

```text
CREATE INDEX

 table_name |               same_indexes
------------+-------------------------------------------
 customers  | {customers_email_key,customers_email_dup}
(1 row)
```

The hand-made index duplicates the one behind the `UNIQUE` constraint on `email`. Drop the
hand-made one.

### Finding missing indexes

There is no "missing index" view. Clues:

- `pg_stat_user_tables`: a large table with a high `seq_scan` count and huge `seq_tup_read`
  is being scanned repeatedly. Find which queries do it.
- `pg_stat_statements` (Chapter 13): the slowest and most frequent queries; EXPLAIN them.
- Slow query logs (`log_min_duration_statement`) and `auto_explain`.
- **Foreign key columns**: PostgreSQL indexes the *referenced* side (primary key), but not
  the *referencing* column. `order_items.product_id` without an index makes every
  `DELETE FROM products` scan `order_items`, and joins from products to order items slower.

```sql
SELECT c.conrelid::regclass AS table_name, a.attname AS fk_column
FROM pg_constraint c
JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
WHERE c.contype = 'f'
  AND NOT EXISTS (
    SELECT 1 FROM pg_index i
    WHERE i.indrelid = c.conrelid AND i.indkey[0] = c.conkey[1])
ORDER BY 1, 2;
```

```text
 table_name  |  fk_column
-------------+-------------
 categories  | parent_id
 products    | category_id
 orders      | customer_id
 order_items | product_id
 reviews     | customer_id
 reviews     | product_id
 employees   | manager_id
(7 rows)
```

In the shop data these are harmless (tiny tables). On a large production table each of
them deserves a look. `order_items.order_id` is missing from the list because it is the
first column of the primary key `(order_id, product_id)`.

### Creating indexes without downtime

A plain `CREATE INDEX` takes a SHARE lock: reads continue, but **all writes to the table
wait** until the build finishes, which can be minutes or hours on a big table. In
production use:

```pgsql
CREATE INDEX CONCURRENTLY tickets_customer_idx ON tickets (customer_id);
```

It builds the index in several passes while allowing writes. It takes longer, cannot run
inside a transaction block, and if it fails it leaves an **INVALID** index behind that you
must drop and recreate (`SELECT indexrelid::regclass FROM pg_index WHERE NOT indisvalid`).
Volume 4 covers it inside migrations; `REINDEX CONCURRENTLY` (Chapter 8) rebuilds a bloated
index the same way.

## Practice

:::question Q1. A B-tree leaf page holds about 400 entries. Roughly how many levels does an index on 100 million rows need?
**Answer:** About four. 400² = 160,000 (two levels), 400³ = 64 million (three levels), 400⁴ =
25.6 billion (four levels). So a lookup reads around four index pages plus one table page,
and most upper pages are cached. That is why B-tree lookups stay fast as tables grow.
:::

:::question Q2. You have an index on (country, city, created_at). Which of these WHERE clauses can use it efficiently: (a) country = 'DE' AND city = 'Berlin', (b) city = 'Berlin', (c) country = 'DE' AND created_at > '2025-01-01', (d) country = 'DE' AND city = 'Berlin' ORDER BY created_at DESC LIMIT 20?
**Answer:** (a) yes, a prefix of the index. (b) not efficiently: `city` is not a leading
column; PostgreSQL 18 skip scan may help if `country` has few distinct values. (c) partly:
the index narrows to `country = 'DE'`, but `created_at` is checked against every DE entry
because `city` sits between them. (d) perfectly: equality on the first two columns, then
the index order provides the sort, and the scan stops after 20 entries.
:::

:::question Q3. Why does `WHERE created_at::date = '2025-02-01'` ignore an index on created_at, and how do you fix it without a new index?
**Answer:** The index stores raw `created_at` values; the query compares the result of a
cast, which the B-tree cannot search. Rewrite it as a half-open range on the raw column:
`WHERE created_at >= '2025-02-01' AND created_at < '2025-02-02'`. (For timestamptz, also be
clear about which time zone defines "the day".)
:::

:::question Q4. An index-only scan shows `Heap Fetches: 9500` out of 10,000 rows. What does that mean and what would you do?
**Answer:** For 95% of entries PostgreSQL had to visit the heap because their pages were not
marked all-visible in the visibility map. The table changes faster than VACUUM processes
it. Run VACUUM (and tune autovacuum to vacuum this table more often, Chapter 8); after that,
heap fetches drop and the index-only scan gets its benefit.
:::

:::question Q5. What does this create, and which rows does it allow? `CREATE UNIQUE INDEX ON coupons (code) WHERE redeemed_at IS NULL;`
**Answer:** A partial unique index: among *unredeemed* coupons, each code must be unique.
Redeemed coupons are not in the index, so any number of redeemed coupons can share a code
(and with an unredeemed one). It enforces "only one live coupon per code".
:::

:::question Q6. Your table has an index on (user_id) and another on (user_id, created_at). Should you drop one?
**Answer:** Usually drop `(user_id)`: the two-column index serves `user_id` lookups too (its
first column), so the single-column index only costs writes and space. Keep it if it backs a
constraint, or if measurements show the smaller index matters for a very hot query.
:::

:::question Q7. Why can't an index entry tell PostgreSQL whether the row is visible to your transaction?
**Answer:** Visibility information (xmin, xmax) lives only in the heap tuple header. Index
entries store only the key and the ctid, so an index can point to dead or not-yet-committed
row versions. PostgreSQL checks visibility in the heap, or skips that check for pages the
visibility map marks all-visible (index-only scans).
:::

:::exercise Speed up the customer's ticket page
The support app shows a customer's 20 newest tickets: `SELECT id, status, created_at FROM
tickets WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 20`. It is slow. Design the
best index, create it, and show with EXPLAIN that the query needs no sort and stops early.

**Solution**

```sql
-- db: empty
CREATE TABLE tickets AS
SELECT g AS id, 1 + (g * 7919) % 5000 AS customer_id,
       CASE WHEN g % 50 = 0 THEN 'open' ELSE 'closed' END AS status,
       timestamptz '2025-01-01' + g * interval '2 minutes' AS created_at
FROM generate_series(1, 200000) AS g;
CREATE INDEX tickets_customer_created_idx ON tickets (customer_id, created_at DESC);
ANALYZE tickets;

EXPLAIN (COSTS OFF)
SELECT id, status, created_at FROM tickets
WHERE customer_id = 42 ORDER BY created_at DESC LIMIT 20;
```

```text
SELECT 200000

CREATE INDEX

ANALYZE

                           QUERY PLAN
----------------------------------------------------------------
 Limit
   ->  Index Scan using tickets_customer_created_idx on tickets
         Index Cond: (customer_id = 42)
(3 rows)
```

Equality column first, sort column second. The index delivers rows already in the requested
order, so there is no Sort node and the Limit stops the scan after 20 entries. (`DESC` in the
index is optional here: a B-tree can be read backwards. It matters for mixed orders such as
`ORDER BY a ASC, b DESC`.) Adding `INCLUDE (status)` would even allow an index-only scan.
:::

:::exercise The open-tickets dashboard
The dashboard counts open tickets per customer and lists the oldest open ones. Only 2% of
tickets are open. Create the smallest index that serves `SELECT id, customer_id, created_at
FROM tickets WHERE status = 'open' ORDER BY created_at LIMIT 50`, and compare its size with a
full index on `(status, created_at)`.

**Solution**

```sql
-- db: empty
CREATE TABLE tickets AS
SELECT g AS id, 1 + (g * 7919) % 5000 AS customer_id,
       CASE WHEN g % 50 = 0 THEN 'open' ELSE 'closed' END AS status,
       timestamptz '2025-01-01' + g * interval '2 minutes' AS created_at
FROM generate_series(1, 200000) AS g;
CREATE INDEX full_idx    ON tickets (status, created_at);
CREATE INDEX partial_idx ON tickets (created_at) INCLUDE (customer_id)
  WHERE status = 'open';
VACUUM ANALYZE tickets;

SELECT indexrelname, pg_size_pretty(pg_relation_size(indexrelid)) AS size
FROM pg_stat_user_indexes ORDER BY indexrelname;

EXPLAIN (COSTS OFF)
SELECT id, customer_id, created_at FROM tickets
WHERE status = 'open' ORDER BY created_at LIMIT 50;
```

```text
SELECT 200000

CREATE INDEX

CREATE INDEX

VACUUM

 indexrelname |  size
--------------+---------
 full_idx     | 6184 kB
 partial_idx  | 144 kB
(2 rows)

                  QUERY PLAN
-----------------------------------------------
 Limit
   ->  Index Scan using partial_idx on tickets
(2 rows)
```

The partial index holds only the 4,000 open tickets, so it is a small fraction of the full
index, and the planner picks it. Because `id` is not in the index, it is an index scan
rather than index-only; add `id` to INCLUDE if this query is very hot. When a ticket is
closed, its entry disappears from the partial index's live data (the UPDATE writes a new
row version that no longer matches the predicate).
:::

:::exercise Clean up the index list
A teammate created indexes over the years on a `payments` table: `(id)` (the primary key),
`(customer_id)`, `(customer_id, created_at)`, a second identical `(customer_id)` index,
`(lower(reference))` and `(status)` where 99% of rows are 'settled'. Recreate the situation,
then write a query that lists exact duplicates and indexes whose columns are a leading prefix
of another index on the same table. Decide what to drop.

**Solution**

```sql
-- db: empty
CREATE TABLE payments (id int PRIMARY KEY, customer_id int, created_at timestamptz,
                       reference text, status text);
CREATE INDEX pay_cust_a      ON payments (customer_id);
CREATE INDEX pay_cust_b      ON payments (customer_id);
CREATE INDEX pay_cust_time   ON payments (customer_id, created_at);
CREATE INDEX pay_ref_lower   ON payments (lower(reference));
CREATE INDEX pay_status      ON payments (status);

SELECT a.indexrelid::regclass AS candidate, b.indexrelid::regclass AS covered_by
FROM pg_index a
JOIN pg_index b ON a.indrelid = b.indrelid AND a.indexrelid <> b.indexrelid
WHERE a.indrelid = 'payments'::regclass
  AND a.indexprs IS NULL AND b.indexprs IS NULL
  AND a.indpred IS NULL AND b.indpred IS NULL
  AND NOT a.indisunique
  AND (b.indkey::text = a.indkey::text OR b.indkey::text LIKE a.indkey::text || ' %')
  AND (b.indkey::text <> a.indkey::text OR a.indexrelid > b.indexrelid)
ORDER BY 1, 2;
```

```text
CREATE TABLE

CREATE INDEX

CREATE INDEX

CREATE INDEX

CREATE INDEX

CREATE INDEX

 candidate  |  covered_by
------------+---------------
 pay_cust_a | pay_cust_time
 pay_cust_b | pay_cust_a
 pay_cust_b | pay_cust_time
(3 rows)
```

`indkey` lists column numbers separated by spaces (`2`, `2 3`), so "is a prefix" becomes a
string test. `pay_cust_b` duplicates `pay_cust_a`, and both single-column indexes are covered
by `pay_cust_time`: drop `pay_cust_a` and `pay_cust_b`. Unique indexes are excluded because
they enforce rules. `pay_status` is not caught by this query but is almost useless (99% of
rows share one value); replace it with a partial index on the rare statuses if queries need
them. Check `idx_scan` on every server before dropping, and drop with `DROP INDEX
CONCURRENTLY`.
:::

:::remember
- An index is a separate sorted structure of `(key, ctid)`; a **B-tree** finds a key in a few page reads because its fan-out is hundreds of entries per page.
- Every index slows writes and adds WAL, disk and cache pressure; index for real, frequent queries.
- In a multicolumn index, put **equality columns first, then one range or ORDER BY column**; the leftmost-prefix rule applies (PostgreSQL 18 **skip scan** softens it when the first column has few values).
- **Partial** indexes index only matching rows (small, great for rare values and conditional uniqueness); **expression** indexes need the same expression in the query.
- **INCLUDE** columns enable **index-only scans**, which depend on the **visibility map** (keep the table vacuumed).
- Indexes are skipped when many rows match, when the column is wrapped in a function or cast, for leading wildcards, and with stale statistics.
- Find unused indexes with `pg_stat_user_indexes.idx_scan` (on every server), duplicates via `pg_index`, and check foreign key columns for missing indexes.
- In production create and drop indexes with **CONCURRENTLY**.
:::
