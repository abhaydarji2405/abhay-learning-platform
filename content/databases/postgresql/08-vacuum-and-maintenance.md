# VACUUM, Bloat and Maintenance

:::goals
- Explain why PostgreSQL leaves dead row versions behind and why that is a feature of MVCC
- Measure dead tuples, table size and update patterns with pg_stat_user_tables
- Choose between VACUUM, VACUUM FULL, pg_repack and REINDEX CONCURRENTLY for a bloated table
- Tune autovacuum globally and per table, and predict when it will run
- Use HOT updates and fillfactor to make busy update workloads cheaper
- Explain transaction ID wraparound and freezing, and monitor how close a database is to it
- Find what is blocking VACUUM: long transactions, idle sessions, replication slots
:::

## Why Dead Rows Exist

:::eli10 The pencil-and-eraser notebook
Imagine a class notebook where everyone writes their scores. To change a score, you are not
allowed to erase it, because someone else might be reading that line right now. So you cross
the old line out and write a new line at the bottom. Readers who started earlier still see the
old line; new readers see the new one. After a while the notebook is full of crossed-out lines.
Once in a while a helper comes along, checks that nobody is still reading the old lines, and
rubs them out so the space can be used again. That helper is VACUUM.
:::

Chapter 6 showed how MVCC works: an `UPDATE` never changes a row in place. It writes a **new
row version** (a new tuple) and marks the old one as deleted by setting its `xmax` to the
updating transaction's ID. A `DELETE` only sets `xmax`. The old version stays on the page so
that transactions with older snapshots can still see it. This is why readers never block
writers.

The price is garbage. Once no running transaction can see an old version any more, it is a
**dead tuple**: it takes space, it makes sequential scans read more pages, and index entries
still point at it. Something has to clean it up. That job is VACUUM.

You can watch this happen. `ctid` is the physical address of a row version (page, item), and
`xmin`/`xmax` are the transaction IDs that created and deleted it.

```sql
CREATE TABLE stock_demo (id int PRIMARY KEY, qty int);
INSERT INTO stock_demo VALUES (1, 10), (2, 20);
SELECT ctid, xmin, xmax, * FROM stock_demo;
UPDATE stock_demo SET qty = 11 WHERE id = 1;
SELECT ctid, xmin, xmax, * FROM stock_demo;
```

```text
 ctid  | xmin | xmax | id | qty
-------+------+------+----+-----
 (0,1) | 664  | 0    |  1 |  10
 (0,2) | 664  | 0    |  2 |  20
(2 rows)

UPDATE 1

 ctid  | xmin | xmax | id | qty
-------+------+------+----+-----
 (0,2) | 664  | 0    |  2 |  20
 (0,3) | 665  | 0    |  1 |  11
(2 rows)
```

Row 1 moved from slot `(0,1)` to slot `(0,3)`. The old version is still in slot 1, invisible
to new queries. The `pageinspect` extension lets you look at the raw page and see it:

```sql
CREATE EXTENSION pageinspect;
CREATE TABLE stock_demo (id int PRIMARY KEY, qty int);
INSERT INTO stock_demo VALUES (1, 10), (2, 20);
UPDATE stock_demo SET qty = 11 WHERE id = 1;
SELECT lp, lp_flags, t_xmin, t_xmax, t_ctid
FROM heap_page_items(get_raw_page('stock_demo', 0));
VACUUM stock_demo;
SELECT lp, lp_flags, t_xmin, t_xmax, t_ctid
FROM heap_page_items(get_raw_page('stock_demo', 0));
```

```text
 lp | lp_flags | t_xmin | t_xmax | t_ctid
----+----------+--------+--------+--------
  1 |        1 | 665    | 666    | (0,3)
  2 |        1 | 665    | 0      | (0,2)
  3 |        1 | 666    | 0      | (0,3)
(3 rows)

VACUUM

 lp | lp_flags | t_xmin | t_xmax | t_ctid
----+----------+--------+--------+--------
  1 |        2 |        |        |
  2 |        1 | 665    | 0      | (0,2)
  3 |        1 | 666    | 0      | (0,3)
(3 rows)
```

Before VACUUM, slot 1 holds the old tuple (`t_xmax` set, `t_ctid` pointing at its newer
version in slot 3). After VACUUM, slot 1 has `lp_flags = 2`, which means **redirect**: the
tuple data is gone and the slot is just a pointer to slot 3. That happened because this was a
HOT update, explained later in this chapter. The space the old tuple used is free again.

:::concept Line pointers and item flags
A heap page starts with an array of **line pointers** (item IDs). Each one is 4 bytes and says
where on the page a tuple lives. Index entries point at line pointers, not at tuple bytes, so a
tuple can move within its page without touching any index. Flags: `1` normal, `2` redirect
(part of a HOT chain), `3` dead (tuple removed but index entries may still point here), `0`
unused (free to reuse). VACUUM's job is to turn dead tuples into dead line pointers, remove the
index entries that point at them, and then mark the line pointers unused.
:::

## Seeing Dead Tuples: pg_stat_user_tables

:::eli10 The school's tally sheet
The school office keeps a tally sheet for each notebook: how many lines were written, crossed
out, and how many are still crossed out waiting for the helper. You do not have to open the
notebook to know it needs cleaning; you read the tally sheet.
:::

The cumulative statistics system counts activity per table. `pg_stat_user_tables` is the view
you will use most:

| Column | Meaning |
|---|---|
| `n_live_tup`, `n_dead_tup` | Estimated live and dead tuples right now |
| `n_tup_ins`, `n_tup_upd`, `n_tup_del` | Rows inserted, updated, deleted since stats reset |
| `n_tup_hot_upd`, `n_tup_newpage_upd` | Updates that were HOT; updates whose new version went to another page (16+) |
| `n_mod_since_analyze`, `n_ins_since_vacuum` | What autovacuum uses to decide when to act |
| `last_vacuum`, `last_autovacuum`, `last_analyze`, `last_autoanalyze` | When each last ran |
| `vacuum_count`, `autovacuum_count` | How many times |
| `total_vacuum_time`, `total_autovacuum_time` | Time spent vacuuming this table (PostgreSQL 18+) |

Statistics are collected in each backend's memory and flushed to shared memory every so often,
so a fresh change may not show yet. `pg_stat_force_next_flush()` (PostgreSQL 15+) forces your
session's numbers out so the example below is exact.

```sql
CREATE TABLE t (id int PRIMARY KEY, v text);
INSERT INTO t SELECT g, 'x' FROM generate_series(1, 10000) g;
UPDATE t SET v = 'y' WHERE id <= 3000;
DELETE FROM t WHERE id > 9000;
SELECT pg_stat_force_next_flush();
SELECT relname, n_live_tup, n_dead_tup, n_tup_upd, n_tup_del
FROM pg_stat_user_tables WHERE relname = 't';
VACUUM t;
SELECT pg_stat_force_next_flush();
SELECT relname, n_live_tup, n_dead_tup, vacuum_count
FROM pg_stat_user_tables WHERE relname = 't';
```

The two stats queries print:

```text
 relname | n_live_tup | n_dead_tup | n_tup_upd | n_tup_del
---------+------------+------------+-----------+-----------
 t       |       9000 |       4000 |      3000 |      1000
(1 row)

 relname | n_live_tup | n_dead_tup | vacuum_count
---------+------------+------------+--------------
 t       |       9000 |          0 |            1
(1 row)
```

3,000 updates plus 1,000 deletes left 4,000 dead tuples. One VACUUM cleared them.

## What VACUUM Actually Does

:::eli10 Cleaning the notebook without reprinting it
The helper rubs out crossed-out lines so new lines can be written in those gaps. The notebook
keeps the same number of pages. Only if the last pages are completely empty does the helper
tear them off. Reprinting the whole notebook to make it thinner is a different, much bigger
job (VACUUM FULL), and nobody can use the notebook while it happens.
:::

A plain `VACUUM` (and autovacuum, which runs the same code) does this for each table:

1. **Scans the heap**, skipping pages the visibility map says are already all-visible.
2. **Prunes** dead tuples and collects their item IDs in memory.
3. **Removes index entries** that point at those item IDs (one pass over every index).
4. **Marks the line pointers unused** so new tuples can reuse the space, and records free
   space in the **free space map** (FSM) so inserts can find it.
5. **Sets visibility map bits**: all-visible (enables index-only scans and lets future vacuums
   skip the page) and all-frozen (see wraparound below).
6. **Freezes** old tuples and advances the table's `relfrozenxid`.
7. **Truncates** empty pages at the end of the file, if it can get a brief exclusive lock.
8. Updates `reltuples`/`relpages` in `pg_class` and the stats views.

It takes a `SHARE UPDATE EXCLUSIVE` lock: reads and writes continue normally; only DDL and
another VACUUM on the same table must wait. Its key property: **it does not give space back to
the operating system** (except trailing empty pages). The file stays the same size; the free
space inside it is reused by future rows.

```sql
CREATE TABLE logs (id int PRIMARY KEY, msg text);
INSERT INTO logs SELECT g, repeat('x', 100) FROM generate_series(1, 100000) g;
SELECT pg_size_pretty(pg_table_size('logs')) AS table_size,
       pg_size_pretty(pg_indexes_size('logs')) AS index_size;
DELETE FROM logs WHERE id % 10 <> 0;     -- 90% of rows, spread over every page
VACUUM logs;
SELECT pg_size_pretty(pg_table_size('logs')) AS table_size,
       pg_size_pretty(pg_indexes_size('logs')) AS index_size;
VACUUM FULL logs;
SELECT pg_size_pretty(pg_table_size('logs')) AS table_size,
       pg_size_pretty(pg_indexes_size('logs')) AS index_size;
```

```text
CREATE TABLE

INSERT 0 100000

 table_size | index_size
------------+------------
 14 MB      | 2208 kB
(1 row)

DELETE 90000

VACUUM

 table_size | index_size
------------+------------
 14 MB      | 2208 kB
(1 row)

VACUUM

 table_size | index_size
------------+------------
 1392 kB    | 240 kB
(1 row)
```

After deleting 90% of the rows and running `VACUUM`, the table is still 14 MB: every page
still holds a few live rows, so no page can be dropped. The space is reusable, but the file did
not shrink. `VACUUM FULL` rewrote the table and its indexes into new, compact files: 1.4 MB.

Trailing pages are different. When the deleted rows sit at the end of the file, plain VACUUM
can truncate:

```sql
CREATE TABLE logs (id int PRIMARY KEY, msg text);
INSERT INTO logs SELECT g, repeat('x', 100) FROM generate_series(1, 100000) g;
DELETE FROM logs WHERE id > 50000;       -- the second half of the file
VACUUM logs;
SELECT pg_size_pretty(pg_table_size('logs')) AS table_size;
```

```text
 table_size
------------
 6944 kB
(1 row)
```

### Reading VACUUM VERBOSE

`VACUUM (VERBOSE)` prints a report per table. Run it on the `t` table from the stats example
and you get something like this (the numbers that depend on transaction IDs and timing will
differ on your machine):

```text
INFO:  vacuuming "postgres.public.t"
INFO:  finished vacuuming "postgres.public.t": index scans: 1
pages: 0 removed, 58 remain, 58 scanned (100.00% of total), 0 eagerly scanned
tuples: 1000 removed, 9000 remain, 0 are dead but not yet removable
removable cutoff: 667, which was 0 XIDs old when operation ended
new relfrozenxid: 664, which is 1 XIDs ahead of previous value
frozen: 0 pages from table (0.00% of total) had 0 tuples frozen
visibility map: 58 pages set all-visible, 17 pages set all-frozen (0 were all-visible)
index scan needed: 20 pages from table (34.48% of total) had 4000 dead item identifiers …
index "t_pkey": pages: 39 in total, 2 newly deleted, 2 currently deleted, 0 reusable
buffer usage: 214 hits, 0 reads, 4 dirtied
WAL usage: 95 records, 4 full page images, 64942 bytes, ...
```

The lines to read first:

- **`tuples: … 0 are dead but not yet removable`**: if this number is large, something is
  holding back the cleanup horizon (see "What blocks VACUUM" below). VACUUM ran but could not
  do its job.
- **`removable cutoff`**: the oldest transaction ID still visible to someone. Tuples deleted
  after it must stay.
- **`index scans: 1`**: how many passes over the indexes were needed. More than 1 means the
  dead-tuple list did not fit in `maintenance_work_mem` and VACUUM had to stop, clean the
  indexes, and continue. Rare since PostgreSQL 17's compact dead-tuple storage.
- **`eagerly scanned`** (PostgreSQL 18+): all-visible pages that normal VACUUM visited early
  to freeze them, which spreads freezing work out instead of saving it for one huge
  anti-wraparound vacuum.

:::note VACUUM options worth knowing
`VACUUM (VERBOSE, ANALYZE) t` also refreshes planner statistics. `(PARALLEL 4)` cleans
indexes with parallel workers (13+, manual VACUUM only). `(INDEX_CLEANUP OFF)` skips index
cleanup in an emergency (14+). `(BUFFER_USAGE_LIMIT '256MB')` lets one VACUUM use more shared
buffers (16+). `(TRUNCATE false)` skips the end-of-file truncation, which needs a brief
ACCESS EXCLUSIVE lock that can stall a busy standby. `(SKIP_LOCKED)` skips tables it cannot
lock right away. `VACUUM ONLY parent` (18+) vacuums a partitioned parent without its
partitions.
:::

## VACUUM FULL, CLUSTER and pg_repack

:::eli10 Moving to a new, thinner notebook
VACUUM FULL copies every live line into a brand-new notebook, then throws the old one away.
The new one is thin and tidy. But while copying, the old notebook is locked in a drawer:
nobody can read it or write in it.
:::

`VACUUM FULL` writes a complete new copy of the table and rebuilds every index. It needs:

- An **`ACCESS EXCLUSIVE` lock** for the whole run. Every `SELECT` on the table waits.
- **Extra disk space** for the new copy (up to the size of the live data plus indexes).

`CLUSTER table USING index` is the same rewrite, but it also sorts rows by the index. Both are
fine on a small table or in a maintenance window. On a busy 200 GB table they are an outage.

For online compaction, use an extension that builds a new copy in the background while the old
table stays in use, then swaps them with a very short lock:

| Tool | How it works | Notes |
|---|---|---|
| `pg_repack` | Copies rows to a new table, replays changes captured by a trigger, swaps | Most widely available on managed services; needs a primary key or unique index |
| `pg_squeeze` | Same idea, but reads changes through logical decoding | Can be scheduled from inside the database |
| `REINDEX CONCURRENTLY` | Builds a fresh copy of an index without blocking writes (12+) | For index bloat only |

```bash
# pg_repack runs as a client program against a database that has the extension
pg_repack --host=db.internal --dbname=shop --table=public.order_events --jobs=2
```

:::warning Do not schedule VACUUM FULL "just in case"
A healthy table always has some free space inside it: that is where the next updates land.
Shrinking it with VACUUM FULL means the next week of updates must extend the file again.
Compact only when bloat is large (for example more than 30–50% wasted space) and is not
coming back, such as after a one-off mass delete.
:::

## Autovacuum

:::eli10 A cleaning robot on a timer
Nobody wants to remember to clean the notebook. So the school has a robot that wakes up every
minute, looks at each notebook's tally sheet, and cleans the ones with too many crossed-out
lines. You can tell the robot to check some notebooks more often, or to work faster.
:::

Autovacuum is a launcher process plus a pool of worker processes. The launcher wakes every
`autovacuum_naptime` (1 minute) and starts workers (up to `autovacuum_max_workers`, default 3)
for tables that need work. A table is vacuumed when:

```text
n_dead_tup > min(autovacuum_vacuum_threshold
                 + autovacuum_vacuum_scale_factor * reltuples,
                 autovacuum_vacuum_max_threshold)            -- the cap is PostgreSQL 18+
```

With the defaults (50 + 0.2 × rows), a table is vacuumed when about 20% of it is dead. Two
more triggers exist: **inserts** (13+): `n_ins_since_vacuum > 1000 + 0.2 × reltuples`, so
insert-only tables still get their visibility map set and get frozen; and **analyze**:
`n_mod_since_analyze > 50 + 0.1 × reltuples`.

You can see the settings:

```sql
SELECT name, setting, unit
FROM pg_settings
WHERE name IN ('autovacuum', 'autovacuum_naptime', 'autovacuum_max_workers',
               'autovacuum_vacuum_threshold', 'autovacuum_vacuum_scale_factor',
               'autovacuum_vacuum_insert_scale_factor', 'autovacuum_analyze_scale_factor',
               'autovacuum_vacuum_cost_delay', 'autovacuum_vacuum_cost_limit',
               'autovacuum_freeze_max_age')
ORDER BY name;
```

```text
                 name                  |  setting  | unit
---------------------------------------+-----------+------
 autovacuum                            | on        |
 autovacuum_analyze_scale_factor       | 0.1       |
 autovacuum_freeze_max_age             | 200000000 |
 autovacuum_max_workers                | 3         |
 autovacuum_naptime                    | 60        | s
 autovacuum_vacuum_cost_delay          | 2         | ms
 autovacuum_vacuum_cost_limit          | -1        |
 autovacuum_vacuum_insert_scale_factor | 0.2       |
 autovacuum_vacuum_scale_factor        | 0.2       |
 autovacuum_vacuum_threshold           | 50        |
(10 rows)
```

`autovacuum_vacuum_cost_limit = -1` means "use `vacuum_cost_limit`" (200). Autovacuum
counts the cost of the pages it touches and sleeps `cost_delay` (2 ms) every time it reaches
the limit. That throttling protects your disks, but on modern SSDs the defaults are often too
gentle for big, busy tables.

### Predicting when autovacuum will run

This query computes each table's trigger point and how close it is:

```sql
CREATE TABLE sessions (id int PRIMARY KEY, seen_at timestamptz);
INSERT INTO sessions SELECT g, '2025-01-01' FROM generate_series(1, 20000) g;
ANALYZE sessions;
UPDATE sessions SET seen_at = '2025-01-02' WHERE id <= 2500;
SELECT pg_stat_force_next_flush();
SELECT s.relname, s.n_dead_tup,
       round(current_setting('autovacuum_vacuum_threshold')::int
             + current_setting('autovacuum_vacuum_scale_factor')::numeric
               * c.reltuples) AS vacuum_at,
       s.last_autovacuum
FROM pg_stat_user_tables s JOIN pg_class c ON c.oid = s.relid
WHERE s.relname = 'sessions';
```

```text
 relname  | n_dead_tup | vacuum_at | last_autovacuum
----------+------------+-----------+-----------------
 sessions |       2500 |      4050 |
(1 row)
```

2,500 dead tuples, trigger at 4,050: autovacuum will leave this table alone for now. On a
50-million-row table the same formula waits for 10 million dead tuples, which is why big
tables need per-table settings.

### Per-table tuning

Storage parameters override the global settings for one table:

```sql
CREATE TABLE order_events (id bigint PRIMARY KEY, payload text);
ALTER TABLE order_events SET (
  autovacuum_vacuum_scale_factor = 0.01,   -- vacuum at 1% dead instead of 20%
  autovacuum_vacuum_threshold    = 1000,
  autovacuum_analyze_scale_factor = 0.02,
  autovacuum_vacuum_cost_delay   = 0       -- do not throttle this table
);
SELECT unnest(reloptions) AS option FROM pg_class WHERE relname = 'order_events';
```

```text
                option
--------------------------------------
 autovacuum_vacuum_scale_factor=0.01
 autovacuum_vacuum_threshold=1000
 autovacuum_analyze_scale_factor=0.02
 autovacuum_vacuum_cost_delay=0
(4 rows)
```

A practical global starting point for an SSD-backed production server, set in
`postgresql.conf` or your provider's parameter group (not runnable in the browser):

```pgsql
-- postgresql.conf (or ALTER SYSTEM SET ... then SELECT pg_reload_conf())
autovacuum_max_workers = 5              -- PostgreSQL 18: change with a reload, up to
autovacuum_worker_slots = 16            --   autovacuum_worker_slots (needs a restart)
autovacuum_vacuum_cost_limit = 2000     -- let workers do 10x more work between naps
autovacuum_vacuum_scale_factor = 0.05
autovacuum_vacuum_insert_scale_factor = 0.05
autovacuum_vacuum_max_threshold = 5000000   -- PostgreSQL 18+: cap for huge tables
maintenance_work_mem = '1GB'            -- or set autovacuum_work_mem separately
log_autovacuum_min_duration = '10s'     -- log every autovacuum run longer than 10 s
```

:::warning Never turn autovacuum off
`autovacuum = off` does not stop wraparound protection (anti-wraparound vacuums still run),
but it does stop normal cleanup and statistics. Tables bloat, plans go bad, and eventually a
forced vacuum runs at the worst time. If autovacuum causes load, make it *more* aggressive on
the busy tables so each run is smaller, not less frequent.
:::

:::concept Autovacuum gives way, except when it cannot
A normal autovacuum worker cancels itself if another session wants a conflicting lock (for
example `ALTER TABLE`), and you see "canceling autovacuum task" in the log. A vacuum started
**to prevent wraparound** does not give way. If a migration then queues behind it for an
`ACCESS EXCLUSIVE` lock, every query on that table queues behind the migration. This is a
classic outage pattern; Volume 4 covers `lock_timeout` for migrations.
:::

## HOT Updates and fillfactor

:::eli10 Writing the new line on the same page
If you cross out a line and there is still room on the same page, you write the new line right
there and draw a little arrow from the old line to the new one. The class index at the back of
the notebook still says "page 7", and it is still right, so nobody has to fix the index. If the
page is full, the new line goes on another page and the index must get a new entry too.
:::

An ordinary update creates a new tuple *and* a new entry in every index on the table, even if
the indexed columns did not change. A **HOT update** (Heap-Only Tuple) avoids the index work.
It happens when both are true:

1. **No indexed column changed** (columns used by any index, including partial-index
   predicates and expression indexes). PostgreSQL 16+ ignores BRIN-only columns for this rule.
2. **The new version fits on the same page** as the old one.

The old tuple points to the new one (a HOT chain). Indexes keep pointing at the first line
pointer, and readers follow the chain. Later, page pruning (done during normal reads and
writes, not only by VACUUM) removes the dead members of the chain and leaves a redirect,
exactly as in the `pageinspect` example above.

`fillfactor` controls rule 2. It is the percentage of each page that inserts may fill
(default 100 for tables). Leaving room lets updates stay on the page:

```sql
CREATE TABLE counters_full (id int PRIMARY KEY, hits int NOT NULL, label text)
  WITH (fillfactor = 100);
CREATE TABLE counters_ff80 (id int PRIMARY KEY, hits int NOT NULL, label text)
  WITH (fillfactor = 80);
INSERT INTO counters_full SELECT g, 0, 'item ' || g FROM generate_series(1, 5000) g;
INSERT INTO counters_ff80 SELECT g, 0, 'item ' || g FROM generate_series(1, 5000) g;
UPDATE counters_full SET hits = hits + 1 WHERE id % 10 = 0;
UPDATE counters_ff80 SET hits = hits + 1 WHERE id % 10 = 0;
SELECT pg_stat_force_next_flush();
SELECT relname, n_tup_upd, n_tup_hot_upd, n_tup_newpage_upd,
       pg_relation_size(relid) AS bytes
FROM pg_stat_user_tables WHERE relname LIKE 'counters%' ORDER BY relname;
```

```text
    relname    | n_tup_upd | n_tup_hot_upd | n_tup_newpage_upd | bytes
---------------+-----------+---------------+-------------------+--------
 counters_ff80 |       500 |           500 |                 0 | 327680
 counters_full |       500 |             0 |               500 | 286720
(2 rows)
```

With pages packed full, none of the 500 updates were HOT: every new version went to another
page and every index got a new entry. With 20% free space, all 500 were HOT. The cost is a
table about 14% larger.

Now change an indexed column and HOT is impossible regardless of free space:

```sql
CREATE TABLE counters (id int PRIMARY KEY, hits int NOT NULL, label text)
  WITH (fillfactor = 80);
CREATE INDEX ON counters (hits);          -- now hits is an indexed column
INSERT INTO counters SELECT g, 0, 'item ' || g FROM generate_series(1, 5000) g;
UPDATE counters SET hits = hits + 1 WHERE id % 10 = 0;
SELECT pg_stat_force_next_flush();
SELECT n_tup_upd, n_tup_hot_upd FROM pg_stat_user_tables WHERE relname = 'counters';
```

```text
 n_tup_upd | n_tup_hot_upd
-----------+---------------
       500 |             0
(1 row)
```

:::tip Use the HOT ratio as a design signal
`n_tup_hot_upd::numeric / nullif(n_tup_upd, 0)` per table tells you how many updates avoid
index maintenance. For tables updated constantly (counters, `last_seen_at`, status columns),
aim high: lower the fillfactor to 70–90, and question every index that covers a frequently
updated column. An index on `updated_at` is a common HOT killer.
:::

## Index Bloat and REINDEX

:::eli10 An index card box with empty slots
The index is a box of cards in alphabetical order. When rows die, their cards are thrown away,
but the dividers and half-empty sections stay. New cards can only go in the right
alphabetical place, so the gaps in the "A" section do not help when you add a "Z" card.
:::

B-tree indexes bloat differently from tables. VACUUM removes dead index entries, but a
B-tree page is only recycled when it becomes **completely empty**. A page that is 10% full
stays in the index forever. Patterns like "delete most old rows but keep a few" leave many
sparse pages. PostgreSQL 13's **deduplication** and 14's **bottom-up index deletion** reduce
this a lot, but long-lived busy indexes can still grow well beyond their ideal size.

The fix is to rebuild. `REINDEX` takes a lock that blocks writes; `REINDEX CONCURRENTLY`
(PostgreSQL 12+) builds a new index alongside, then swaps:

```sql
CREATE TABLE logs (id int PRIMARY KEY, msg text);
INSERT INTO logs SELECT g, 'x' FROM generate_series(1, 100000) g;
DELETE FROM logs WHERE id % 50 <> 0;
VACUUM logs;
SELECT pg_size_pretty(pg_relation_size('logs_pkey')) AS index_before;
REINDEX INDEX CONCURRENTLY logs_pkey;
SELECT pg_size_pretty(pg_relation_size('logs_pkey')) AS index_after;
```

```text
CREATE TABLE

INSERT 0 100000

DELETE 98000

VACUUM

 index_before
--------------
 2208 kB
(1 row)

REINDEX

 index_after
-------------
 64 kB
(1 row)
```

:::warning REINDEX CONCURRENTLY can leave an invalid index
It cannot run inside a transaction block, and if it fails or is cancelled it leaves an invalid
index named like `logs_pkey_ccnew`. It still slows down writes and is not used by queries.
Find leftovers with `SELECT indexrelid::regclass FROM pg_index WHERE NOT indisvalid;` and drop
them with `DROP INDEX CONCURRENTLY`.
:::

To *measure* bloat precisely, the `pgstattuple` extension reads every page and reports
`dead_tuple_percent` and `free_percent` (for tables) or `avg_leaf_density` (for indexes via
`pgstatindex`). It is available on most managed services but not in the browser:

```pgsql
CREATE EXTENSION pgstattuple;
SELECT table_len, tuple_percent, dead_tuple_percent, free_percent
FROM pgstattuple('public.order_events');
SELECT avg_leaf_density, leaf_fragmentation FROM pgstatindex('order_events_pkey');
-- pgstattuple_approx() is much faster on big tables (uses the visibility map)
```

A fresh B-tree has an `avg_leaf_density` around 90%. Below about 50% is a good candidate for
`REINDEX CONCURRENTLY`.

## ANALYZE: Keeping Statistics Fresh

:::eli10 The librarian's quick survey
Before deciding the fastest way to find books, the librarian walks the shelves with a
clipboard and notes roughly how many books there are and which authors are common. She does
not count every book, only a sample. If she has not surveyed for months, her guesses are
wrong and she picks slow routes.
:::

`ANALYZE` samples rows (300 × `default_statistics_target`, so 30,000 rows by default) and
stores per-column statistics in `pg_statistic` (readable through `pg_stats`). Chapter 5
explained how the planner uses them. For maintenance, remember three things:

- Autoanalyze runs when about 10% of a table has changed. Tables that grow steadily by date
  often have stale statistics for the newest values: queries for "today" are estimated at 1 row.
  Lower `autovacuum_analyze_scale_factor` for such tables.
- After a bulk load or a big `UPDATE`, run `ANALYZE table` yourself before the next query.
- After `pg_upgrade`, statistics are empty until analyzed. PostgreSQL 18's `pg_upgrade`
  keeps most planner statistics, which removes most of the "slow after upgrade" window;
  on older versions run `vacuumdb --all --analyze-in-stages`.

```sql
CREATE TABLE readings (id int, sensor text);
INSERT INTO readings SELECT g, 'sensor-' || (g % 4) FROM generate_series(1, 10000) g;
SELECT pg_stat_force_next_flush();
SELECT n_mod_since_analyze, last_analyze
FROM pg_stat_user_tables WHERE relname = 'readings';
ANALYZE readings;
SELECT pg_stat_force_next_flush();
SELECT n_mod_since_analyze, analyze_count
FROM pg_stat_user_tables WHERE relname = 'readings';
SELECT attname, n_distinct, most_common_vals FROM pg_stats
WHERE tablename = 'readings' AND attname = 'sensor';
```

The interesting results:

```text
 n_mod_since_analyze | last_analyze
---------------------+--------------
               10000 |
(1 row)

 n_mod_since_analyze | analyze_count
---------------------+---------------
                   0 |             1
(1 row)

 attname | n_distinct |           most_common_vals
---------+------------+---------------------------------------
 sensor  |          4 | {sensor-0,sensor-1,sensor-2,sensor-3}
(1 row)
```

## Transaction ID Wraparound and Freezing

:::eli10 A ticket machine that only prints numbers up to 4 billion
Every change in PostgreSQL gets a ticket number from a machine. To decide "did this happen
before me?", PostgreSQL compares ticket numbers. But the machine only has 4 billion numbers,
then it starts again from the beginning. So PostgreSQL treats numbers as a circle: the 2
billion numbers behind you are "the past", the 2 billion ahead are "the future". A row whose
ticket is too old would suddenly look like it is from the future and vanish. To stop that,
VACUUM stamps old rows with a special "frozen: older than everyone" mark before their number
gets too far behind.
:::

Transaction IDs (XIDs) are 32-bit. Comparisons use modulo-2³² arithmetic, so each XID sees
about 2.1 billion IDs as older and 2.1 billion as newer. If a tuple's `xmin` falls more than
2.1 billion transactions behind the current XID, it would flip to "in the future" and become
invisible: silent data loss. PostgreSQL prevents that with **freezing**: VACUUM marks tuples
whose `xmin` is old enough as frozen (a bit in the tuple header), meaning "visible to every
transaction, forever".

Each table records `relfrozenxid`: every tuple older than this is frozen. Each database
records `datfrozenxid`, the minimum over its tables. `age()` tells you how far behind they are:

```sql
SELECT datname, age(datfrozenxid) AS xid_age FROM pg_database ORDER BY datname;
SELECT c.oid::regclass AS table_name, age(c.relfrozenxid) AS xid_age,
       pg_size_pretty(pg_table_size(c.oid)) AS size
FROM pg_class c
WHERE c.relkind IN ('r', 'm', 't') AND c.relnamespace = 'public'::regnamespace
ORDER BY age(c.relfrozenxid) DESC
LIMIT 3;
```

```text
  datname  | xid_age
-----------+---------
 postgres  |       9
 template0 |       9
 template1 |       9
(3 rows)

 table_name | xid_age | size
------------+---------+-------
 products   |       1 | 16 kB
 customers  |       1 | 16 kB
 categories |       1 | 16 kB
(3 rows)
```

In a fresh browser database the ages are tiny. On a production server that has run for a year
you will see numbers in the tens or hundreds of millions. The settings that matter:

| Setting | Default | What happens |
|---|---|---|
| `vacuum_freeze_min_age` | 50 million | Tuples older than this are frozen when VACUUM visits their page |
| `vacuum_freeze_table_age` | 150 million | Past this, VACUUM becomes **aggressive**: visits every page not marked all-frozen |
| `autovacuum_freeze_max_age` | 200 million | Past this, an anti-wraparound autovacuum is forced, even with autovacuum off |
| `vacuum_failsafe_age` | 1.6 billion | VACUUM drops throttling and skips index cleanup to finish fast (14+) |
| (hard limit) | ~3 million left | PostgreSQL refuses to assign new XIDs: writes fail until you vacuum |

Long before the hard limit, the server logs warnings like
`WARNING: database "shop" must be vacuumed within 39985967 transactions`. If you ever reach
the stop, the error says the database is not accepting commands that assign new transaction
IDs, and the fix is to finish a VACUUM on the oldest tables (in modern versions you can do this
in normal multi-user mode; older guides that say "start in single-user mode" are outdated).

The same mechanism exists for **multixact IDs** (used when several transactions lock the same
row, for example with `FOR SHARE` or foreign key checks): `age(datminmxid)` via
`mxid_age()`, with its own `autovacuum_multixact_freeze_max_age` (400 million).

:::concept Why freezing used to hurt, and what changed
An insert-heavy table with rows that never change would be ignored by autovacuum (no dead
tuples), and then, after 200 million transactions, an anti-wraparound vacuum would have to
read and rewrite *every* page at once: hours of I/O on a big table. Three changes fixed most of
this. The **visibility map's all-frozen bit** (9.6) lets aggressive vacuums skip pages already
frozen. **Insert-triggered autovacuum** (13) visits insert-only tables regularly. **Eager
freezing** (18) lets normal vacuums freeze a capped share of all-visible pages each run
(`vacuum_max_eager_freeze_failure_rate`, default 3%), so the work is spread over many small
runs.
:::

:::warning What actually causes wraparound emergencies
It is almost never "too many transactions". It is a VACUUM that **cannot advance
`relfrozenxid`**: an old open transaction, an abandoned replication slot, a forgotten prepared
transaction, or a table so big and throttled that its vacuum never finishes. Monitor the age
and alert at 500 million (well past the 200 million autovacuum point, far from 2.1 billion).
:::

## What Blocks VACUUM

:::eli10 The reader who never leaves
The helper may only rub out a crossed-out line when *nobody* who might still need it is in the
room. If one student opened the notebook at 9 a.m. and is still sitting there at 5 p.m., the
helper must keep every line crossed out since 9 a.m. The notebook keeps getting fatter even
though the helper works all day.
:::

VACUUM can only remove tuples deleted before the **xmin horizon**: the oldest snapshot anyone
might still use. Four things hold that horizon back:

1. **Long-running or idle-in-transaction sessions.** An application that runs `BEGIN`, then
   waits on an HTTP call, then forgets to commit. `pg_stat_activity.backend_xmin` shows
   it.
2. **Replication slots** that nobody is consuming: their `xmin` / `catalog_xmin` hold the
   horizon (and their `restart_lsn` keeps WAL on disk). Chapter 14 covers slots.
3. **Prepared transactions** (`PREPARE TRANSACTION`) never committed: `pg_prepared_xacts`.
4. **Standbys with `hot_standby_feedback = on`** running long queries.

These queries work on any real server (in the browser there is only one session, so they
return nothing):

```pgsql
-- Oldest transactions and the snapshot they hold
SELECT pid, usename, state, now() - xact_start AS xact_age,
       age(backend_xmin) AS xmin_age, left(query, 60) AS query
FROM pg_stat_activity
WHERE backend_xmin IS NOT NULL
ORDER BY age(backend_xmin) DESC
LIMIT 5;

-- Replication slots holding back cleanup
SELECT slot_name, active, age(xmin) AS xmin_age, age(catalog_xmin) AS catalog_xmin_age
FROM pg_replication_slots;

-- Forgotten two-phase transactions
SELECT gid, prepared, owner FROM pg_prepared_xacts;
```

Example output on a server with a stuck application session:

```text
  pid  | usename | state               |    xact_age     | xmin_age | query
-------+---------+---------------------+-----------------+----------+------------------
 48121 | app     | idle in transaction | 05:12:44.10822  |  9843121 | SELECT * FROM car
 48377 | app     | active              | 00:00:00.003114 |       12 | UPDATE orders SET
```

Session 48121 opened a transaction five hours ago and is sitting idle. Nearly ten million
transactions' worth of dead tuples cannot be removed. Defences:

```pgsql
-- Kill sessions idle inside a transaction for more than 5 minutes
ALTER SYSTEM SET idle_in_transaction_session_timeout = '5min';
-- PostgreSQL 17+: cap the total length of any transaction
ALTER DATABASE shop SET transaction_timeout = '15min';
-- PostgreSQL 18+: invalidate replication slots unused for a day
ALTER SYSTEM SET idle_replication_slot_timeout = '1d';
SELECT pg_reload_conf();
-- Ending one session by hand
SELECT pg_terminate_backend(48121);
```

## A Maintenance Routine and Monitoring

:::eli10 A weekly health check
Doctors do not wait for you to collapse. They check a few numbers often: temperature, blood
pressure, weight. A database has its own few numbers, and if you graph them you see trouble
weeks before it hurts.
:::

Autovacuum does the work; your job is to watch that it keeps up. A dashboard query for the
tables that need attention:

```sql
CREATE TABLE carts (id int PRIMARY KEY, updated_at timestamptz);
INSERT INTO carts SELECT g, '2025-01-01' FROM generate_series(1, 10000) g;
UPDATE carts SET updated_at = '2025-01-02' WHERE id % 3 = 0;
SELECT pg_stat_force_next_flush();
SELECT relname,
       n_live_tup,
       n_dead_tup,
       round(100.0 * n_dead_tup / nullif(n_live_tup + n_dead_tup, 0), 1) AS dead_pct,
       round(100.0 * n_tup_hot_upd / nullif(n_tup_upd, 0), 1)            AS hot_pct,
       coalesce(last_autovacuum, last_vacuum)                             AS last_vacuumed
FROM pg_stat_user_tables
WHERE n_dead_tup > 0
ORDER BY n_dead_tup DESC
LIMIT 5;
```

```text
 relname | n_live_tup | n_dead_tup | dead_pct | hot_pct | last_vacuumed
---------+------------+------------+----------+---------+---------------
 carts   |      10000 |       3333 |     25.0 |     0.0 |
(1 row)
```

While a vacuum runs you can watch its progress:

```pgsql
SELECT p.pid, p.relid::regclass AS table_name, p.phase,
       round(100.0 * p.heap_blks_scanned / nullif(p.heap_blks_total, 0), 1) AS pct_scanned,
       p.index_vacuum_count, p.delay_time      -- delay_time is PostgreSQL 18+
FROM pg_stat_progress_vacuum p;
```

What to alert on (Chapter 13 builds the full monitoring picture):

| Signal | Query source | Alert when |
|---|---|---|
| Wraparound age | `age(datfrozenxid)` from `pg_database` | > 500 million |
| Oldest transaction | `now() - xact_start` from `pg_stat_activity` | > 15–60 minutes |
| Idle in transaction | `state = 'idle in transaction'` | any session > 5 minutes |
| Dead tuple share | `pg_stat_user_tables` | > 20% on a large table for hours |
| Slot lag | `pg_replication_slots` | inactive slot, or retained WAL growing |
| Autovacuum duration | `log_autovacuum_min_duration` logs | one table's runs keep getting longer |

:::tip The three-step bloat playbook
1. **Stop the cause**: find what holds the horizon back, or why autovacuum never reaches the
   table (check its settings and `last_autovacuum`). Make autovacuum more aggressive there.
2. **Let normal VACUUM reclaim** the space for reuse. Often that is enough: the table stops
   growing.
3. **Compact only if needed**, online: `pg_repack` for the table, `REINDEX CONCURRENTLY` for
   indexes. `VACUUM FULL` only in a maintenance window.
:::

## Practice

:::question Q1. Why does PostgreSQL keep the old version of a row after an UPDATE?
**Answer:** Because of MVCC. Other transactions with older snapshots may still need to see the
old version, so an `UPDATE` writes a new tuple and only marks the old one with `xmax`. Once no
snapshot can see the old version it becomes a dead tuple, and VACUUM (or page pruning) removes
it later.
:::

:::question Q2. A 50 GB table had 80% of its rows deleted and VACUUM ran. How big is the file now?
**Answer:** Still about 50 GB, unless the deleted rows were all at the end of the file. Plain
VACUUM marks the space reusable inside the file and only truncates empty pages at the very end.
To return space to the operating system you need a rewrite: `VACUUM FULL` (blocks everything)
or `pg_repack` (online).
:::

:::question Q3. What does this return on a table with 1,000,000 rows and default settings?
```pgsql
SELECT 50 + 0.2 * 1000000 AS dead_tuples_needed;
```
**Answer:** `200050`. Autovacuum vacuums the table once more than about 200,050 tuples are
dead. On very large tables this is too late, so you lower `autovacuum_vacuum_scale_factor` per
table, or in PostgreSQL 18 rely on `autovacuum_vacuum_max_threshold` (default 100 million) as
a cap.
:::

:::question Q4. Two conditions must hold for an update to be HOT. What are they?
**Answer:** No column used by any index changed (including expression and partial-index
predicate columns; BRIN-only columns do not count from PostgreSQL 16), and the new tuple fits
on the same heap page as the old one. A lower `fillfactor` helps with the second condition.
:::

:::question Q5. VACUUM VERBOSE says "12000000 are dead but not yet removable". What do you check?
**Answer:** Something is holding back the xmin horizon. Check `pg_stat_activity` for old
`backend_xmin` values and sessions that are `idle in transaction`, `pg_replication_slots` for
inactive slots with an old `xmin`/`catalog_xmin`, `pg_prepared_xacts` for forgotten prepared
transactions, and standbys with `hot_standby_feedback` running long queries.
:::

:::question Q6. Why is a table that only ever receives INSERTs still at risk of wraparound trouble?
**Answer:** Its rows never become dead, so before PostgreSQL 13 autovacuum never visited it,
and its rows were never frozen. Eventually `age(relfrozenxid)` reached
`autovacuum_freeze_max_age` and a huge anti-wraparound vacuum had to freeze the whole table.
PostgreSQL 13+ triggers vacuum on inserts too (`autovacuum_vacuum_insert_threshold` and
`_scale_factor`), and 18 adds eager freezing to spread the work.
:::

:::question Q7. What lock does each command take, and can users keep working?
**Answer:** `VACUUM` takes `SHARE UPDATE EXCLUSIVE`: reads and writes continue; only DDL and
other vacuums on that table wait. `VACUUM FULL` and `CLUSTER` take `ACCESS EXCLUSIVE`: even
`SELECT` waits. `REINDEX CONCURRENTLY` blocks neither reads nor writes (only DDL), but cannot
run inside a transaction block.
:::

:::question Q8. What does lp_flags = 2 mean in heap_page_items output?
**Answer:** It is a redirect line pointer: the start of a HOT chain whose original tuple was
pruned away. Indexes still point at this line pointer, and it redirects readers to the current
version on the same page.
:::

:::exercise Find the tables autovacuum is about to visit
The operations team wants a daily report of tables that are close to an autovacuum run, so
they can spot tables that are *always* close but never vacuumed.

Write a query over `pg_stat_user_tables` and `pg_class` that shows each table's dead tuples,
its trigger point (respecting a per-table `autovacuum_vacuum_scale_factor` if one is set in
`reloptions`), and the percentage of the trigger reached. Test it with a table that has a
custom scale factor.

**Solution**

```sql
CREATE TABLE hot_table (id int PRIMARY KEY, v int)
  WITH (autovacuum_vacuum_scale_factor = 0.01);
INSERT INTO hot_table SELECT g, 0 FROM generate_series(1, 50000) g;
ANALYZE hot_table;
UPDATE hot_table SET v = 1 WHERE id <= 400;
SELECT pg_stat_force_next_flush();
WITH opts AS (
  SELECT c.oid,
         c.reltuples,
         coalesce((SELECT option_value::numeric
                   FROM pg_options_to_table(c.reloptions)
                   WHERE option_name = 'autovacuum_vacuum_scale_factor'),
                  current_setting('autovacuum_vacuum_scale_factor')::numeric) AS sf
  FROM pg_class c
)
SELECT s.relname, s.n_dead_tup,
       round(current_setting('autovacuum_vacuum_threshold')::int + o.sf * o.reltuples)
         AS trigger_at,
       round(100 * s.n_dead_tup
             / (current_setting('autovacuum_vacuum_threshold')::int + o.sf * o.reltuples))
         AS pct_of_trigger
FROM pg_stat_user_tables s JOIN opts o ON o.oid = s.relid
WHERE s.relname = 'hot_table';
```

```text
  relname  | n_dead_tup | trigger_at | pct_of_trigger
-----------+------------+------------+----------------
 hot_table |        400 |        550 |             73
(1 row)
```

`pg_options_to_table()` turns the `reloptions` text array into rows, so you can pick out one
setting and fall back to the global value with `coalesce`. With a 1% scale factor, the
50,000-row table is vacuumed at 550 dead tuples instead of 10,050. Remove the `WHERE` to get
every table.
:::

:::exercise Make a counter table update-friendly
A `page_views` table holds one row per article with a `views` counter that is incremented on
every page load. It has a primary key on `article_id` and an index on `views` (added for a
"most viewed" widget). The team sees heavy write I/O and index growth.

Build the table, run a batch of increments, and measure the HOT ratio. Then redesign it so the
increments become HOT updates, and prove it with the stats.

**Solution**

```sql
CREATE TABLE page_views (article_id int PRIMARY KEY, views bigint NOT NULL DEFAULT 0);
CREATE INDEX page_views_views_idx ON page_views (views);
INSERT INTO page_views SELECT g, 0 FROM generate_series(1, 5000) g;
UPDATE page_views SET views = views + 1 WHERE article_id % 20 = 0;
SELECT pg_stat_force_next_flush();
SELECT 'before' AS run, n_tup_upd, n_tup_hot_upd
FROM pg_stat_user_tables WHERE relname = 'page_views';

DROP INDEX page_views_views_idx;           -- the widget can use a cached top-10 instead
ALTER TABLE page_views SET (fillfactor = 85);
CLUSTER page_views USING page_views_pkey;  -- rewrite once, in id order, with free space
UPDATE page_views SET views = views + 1 WHERE article_id % 20 = 0;
SELECT pg_stat_force_next_flush();
SELECT 'after' AS run, n_tup_upd, n_tup_hot_upd
FROM pg_stat_user_tables WHERE relname = 'page_views';
```

The two stats queries print:

```text
  run   | n_tup_upd | n_tup_hot_upd
--------+-----------+---------------
 before |       250 |             0
(1 row)

  run  | n_tup_upd | n_tup_hot_upd
-------+-----------+---------------
 after |       500 |           250
(1 row)
```

The counters are cumulative, so the second run added 250 updates, and all 250 were HOT. Two
changes did it: the `views` column is no longer indexed (rule 1), and `fillfactor = 85`
leaves room on each page (rule 2). A new fillfactor only affects pages written afterwards,
which is why the table is rewritten once.

Why `CLUSTER` and not `VACUUM FULL`? Try it: with `VACUUM FULL` only about 56 of the 250
updates are HOT. The first (non-HOT) run moved all 250 updated rows to new pages at the end of
the file, and `VACUUM FULL` copies rows in physical order, so those rows stay packed together
on a few pages, and the next round of updates overflows those pages. `CLUSTER` copies in
primary key order and spreads them out again. Physical layout matters for HOT. The "most viewed" widget can be served from a
materialized view refreshed every few minutes, or from a cache.
:::

:::exercise Write the wraparound alert
Your monitoring system runs one SQL query per minute and alerts if it returns any rows. Write a
query that returns every table whose transaction ID age is above a threshold, with its size and
when it was last vacuumed (manual or auto). Use a threshold of 0 to test it in the browser,
then explain what threshold you would use in production.

**Solution**

```sql
SELECT c.oid::regclass AS table_name,
       age(c.relfrozenxid) AS xid_age,
       pg_size_pretty(pg_total_relation_size(c.oid)) AS total_size,
       greatest(s.last_vacuum, s.last_autovacuum) AS last_vacuumed
FROM pg_class c
LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
WHERE c.relkind IN ('r', 'm')
  AND c.relnamespace = 'public'::regnamespace
  AND age(c.relfrozenxid) > 0          -- production: 500000000
ORDER BY age(c.relfrozenxid) DESC
LIMIT 3;
```

```text
 table_name | xid_age | total_size | last_vacuumed
------------+---------+------------+---------------
 orders     |       1 | 32 kB      |
 products   |       1 | 32 kB      |
 reviews    |       1 | 32 kB      |
(3 rows)
```

Use 500 million in production: autovacuum should already have started an anti-wraparound
vacuum at 200 million, so a table past 500 million means that vacuum is failing or too slow,
and you still have about 1.6 billion transactions of room to fix it. Include TOAST tables
(`relkind = 't'`) if you want to be thorough, and alert separately on `mxid_age(relminmxid)`.
:::

:::remember
- UPDATE and DELETE leave dead tuples behind because of MVCC; VACUUM removes them and makes the
  space reusable, but does not shrink the file (except trailing empty pages).
- VACUUM FULL and CLUSTER rewrite the table under an ACCESS EXCLUSIVE lock; use pg_repack or
  REINDEX CONCURRENTLY to compact online.
- Autovacuum triggers at threshold + scale_factor × rows (about 20% dead by default); big or
  busy tables need per-table settings. Never turn autovacuum off.
- HOT updates skip index maintenance when no indexed column changes and the new version fits
  on the page; a lower fillfactor and fewer indexes on hot columns make them common.
- B-tree pages are recycled only when empty; rebuild bloated indexes with REINDEX CONCURRENTLY.
- 32-bit transaction IDs wrap around; freezing prevents data loss. Watch age(datfrozenxid) and
  alert around 500 million.
- Long transactions, idle-in-transaction sessions, stale replication slots and prepared
  transactions block cleanup. Use idle_in_transaction_session_timeout and, in 17+,
  transaction_timeout.
- PostgreSQL 18 adds eager freezing, autovacuum_vacuum_max_threshold, runtime-adjustable
  autovacuum_max_workers and vacuum time columns in pg_stat_user_tables.
:::
