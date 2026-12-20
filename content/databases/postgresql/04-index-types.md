# Index Types: Hash, GIN, GiST, SP-GiST, BRIN

:::goals
- List PostgreSQL's index access methods and the kind of question each one answers
- Use Hash indexes for equality on long keys and know their limits
- Index jsonb, arrays and text search with GIN, and choose between jsonb_ops and jsonb_path_ops
- Speed up `LIKE '%term%'`, `ILIKE` and typo-tolerant search with pg_trgm
- Use GiST and SP-GiST for ranges, geometry, nearest-neighbour search and exclusion constraints (with btree_gist)
- Index huge append-only tables with tiny BRIN indexes, and recognise when BRIN fails
- Pick the right index type with a decision table
:::

Chapter 3 was all about the B-tree. It answers "equal to", "less than", "between" and "sorted
by" for any type that can be sorted. But many questions are not like that: "which documents
*contain* this key?", "which bookings *overlap* this one?", "which shops are *nearest* to
me?", "which names look *similar* to this typo?". PostgreSQL has a family of index types,
called **access methods**, for those.

```sql
-- db: empty
SELECT amname FROM pg_am WHERE amtype = 'i' ORDER BY amname;
```

```text
 amname
--------
 brin
 btree
 gin
 gist
 hash
 spgist
(6 rows)
```

You choose one with `CREATE INDEX … USING method (…)`. Each method supports certain
**operators** through **operator classes** (opclasses): for example the GIN opclass
`jsonb_path_ops` supports `@>` on jsonb. An index is only used for a query if the query's
operator belongs to the index's opclass. That single rule explains most "why is my GIN index
not used" questions.

## Hash indexes

:::eli10 A coat check
At a coat check you get ticket number 417. To get your coat back, the attendant goes straight
to hook 417. Super fast, but only if you know the *exact* ticket. You cannot ask for "all
coats between 400 and 450", because hooks are not arranged by anything meaningful.
:::

A **hash index** stores a 4-byte hash code of each value, not the value itself, in buckets.
It supports **only `=`**. No ranges, no sorting, no uniqueness constraints, no multicolumn
indexes. Its advantage: the index entry size does not depend on the key size, so for long
keys (URLs, long tokens) it is much smaller than a B-tree:

```sql
-- db: empty
CREATE TABLE links AS
SELECT g AS id,
       'https://example.com/articles/' || md5(g::text) || '/' || md5((g * 3)::text) AS url
FROM generate_series(1, 100000) AS g;
CREATE INDEX links_url_btree ON links USING btree (url);
CREATE INDEX links_url_hash  ON links USING hash (url);

SELECT indexrelname, pg_size_pretty(pg_relation_size(indexrelid)) AS size
FROM pg_stat_user_indexes ORDER BY indexrelname;

DROP INDEX links_url_btree;
ANALYZE links;
EXPLAIN (COSTS OFF) SELECT id FROM links WHERE url = 'https://example.com/x';
EXPLAIN (COSTS OFF) SELECT id FROM links WHERE url > 'https://example.com/z';
```

```text
SELECT 100000

CREATE INDEX

CREATE INDEX

  indexrelname   |  size
-----------------+---------
 links_url_btree | 12 MB
 links_url_hash  | 4112 kB
(2 rows)

DROP INDEX

ANALYZE

                     QUERY PLAN
-----------------------------------------------------
 Index Scan using links_url_hash on links
   Index Cond: (url = 'https://example.com/x'::text)
(2 rows)

                   QUERY PLAN
-------------------------------------------------
 Seq Scan on links
   Filter: (url > 'https://example.com/z'::text)
(2 rows)
```

The hash index is a third of the B-tree's size and serves the equality lookup, but the range
query falls back to a sequential scan.

:::note Hash index history
Before PostgreSQL 10, hash indexes were not written to the WAL: they were not crash-safe
and not replicated, so everyone was told "never use them". Since PostgreSQL 10 they are
WAL-logged and safe. They are still a niche choice: a B-tree is almost as fast for equality,
supports everything else, and can enforce uniqueness. Consider hash only for big tables with
long keys queried by exact match.
:::

## GIN: the inverted index

:::eli10 The index in a cookbook
A cookbook's index lists ingredients, and for each ingredient, every recipe that uses it:
"garlic: pages 12, 40, 77, 103". One recipe appears under many ingredients. To find recipes
with garlic **and** lemon, you take both page lists and keep the pages that appear in both.
That is GIN: an index from *each element* to *the rows that contain it*.
:::

**GIN** (Generalized Inverted Index) is for values that contain many parts: the keys of a
jsonb document, the elements of an array, the words of a text document. For each part
("key") GIN stores a sorted list of the ctids of rows that contain it (a **posting list**,
or a posting tree when the list is long). A query like "contains A and B" looks up both
posting lists and intersects them.

| Data | Opclass | Operators served |
|---|---|---|
| jsonb | `jsonb_ops` (default) | `@>`, `?`, `?\|`, `?&`, `@?`, `@@` |
| jsonb | `jsonb_path_ops` | `@>`, `@?`, `@@` (smaller, faster for `@>`) |
| arrays | `array_ops` (default) | `@>`, `<@`, `&&`, `=` |
| tsvector | `tsvector_ops` | `@@` (full-text search, Chapter 9) |
| text | `gin_trgm_ops` (pg_trgm) | `LIKE`, `ILIKE`, `~`, `%` (below) |

### GIN on jsonb

```sql
-- db: empty
CREATE TABLE events AS
SELECT g AS id,
       jsonb_build_object(
         'type',    (ARRAY['click', 'view', 'buy', 'signup'])[1 + g % 4],
         'country', (ARRAY['DE', 'IN', 'US', 'BR', 'JP'])[1 + g % 5],
         'tags',    jsonb_build_array('t' || (g % 50), 't' || (g % 7))) AS body
FROM generate_series(1, 100000) AS g;

CREATE INDEX events_body_ops  ON events USING gin (body);
CREATE INDEX events_body_path ON events USING gin (body jsonb_path_ops);
ANALYZE events;

SELECT indexrelname, pg_size_pretty(pg_relation_size(indexrelid)) AS size
FROM pg_stat_user_indexes ORDER BY indexrelname;

EXPLAIN (COSTS OFF)
SELECT count(*) FROM events WHERE body @> '{"type": "buy", "country": "JP"}';

SELECT count(*) FROM events WHERE body @> '{"type": "buy", "country": "JP"}';
```

```text
SELECT 100000

CREATE INDEX

CREATE INDEX

ANALYZE

   indexrelname   |  size
------------------+---------
 events_body_ops  | 1264 kB
 events_body_path | 904 kB
(2 rows)

                                  QUERY PLAN
-------------------------------------------------------------------------------
 Aggregate
   ->  Bitmap Heap Scan on events
         Recheck Cond: (body @> '{"type": "buy", "country": "JP"}'::jsonb)
         ->  Bitmap Index Scan on events_body_path
               Index Cond: (body @> '{"type": "buy", "country": "JP"}'::jsonb)
(5 rows)

 count
-------
  5000
(1 row)
```

The planner picked the smaller `jsonb_path_ops` index for `@>`. Notice the plan shape:
GIN always produces a **Bitmap Index Scan** followed by a **Bitmap Heap Scan** with a
**Recheck Cond**. GIN cannot return rows in order and may be lossy, so the heap rows are
checked again.

:::concept jsonb_ops vs jsonb_path_ops
`jsonb_ops` indexes every key and every value separately ("type", "buy", "country", "JP" are
four index keys). It can answer "does the key `country` exist?" (`?`). `jsonb_path_ops`
indexes a **hash of each full path to a value** ("type→buy", "country→JP"), so it is
smaller and more precise for containment (`@>`), but it cannot answer key-existence
questions (`?`). If your queries are all `@>`, use `jsonb_path_ops`. If you always query one
field, a **B-tree expression index** on `(body->>'country')` is smaller and faster still,
and supports ranges and sorting.
:::

:::warning GIN is not used when the condition matches most rows
`WHERE body ? 'country'` matches all 100,000 documents here, so the planner does a
sequential scan even with `jsonb_ops`. Like any index, GIN helps only when the condition is
selective.
:::

### GIN on arrays

```sql
-- db: empty
CREATE TABLE articles AS
SELECT g AS id, ARRAY['tag' || (g % 100), 'tag' || (g % 13), 'tag' || (g % 7)] AS tags
FROM generate_series(1, 100000) AS g;
CREATE INDEX articles_tags_gin ON articles USING gin (tags);
ANALYZE articles;

EXPLAIN (COSTS OFF) SELECT count(*) FROM articles WHERE tags @> ARRAY['tag42', 'tag5'];
EXPLAIN (COSTS OFF) SELECT count(*) FROM articles WHERE 'tag42' = ANY (tags);
```

```text
SELECT 100000

CREATE INDEX

ANALYZE

                         QUERY PLAN
------------------------------------------------------------
 Aggregate
   ->  Bitmap Heap Scan on articles
         Recheck Cond: (tags @> '{tag42,tag5}'::text[])
         ->  Bitmap Index Scan on articles_tags_gin
               Index Cond: (tags @> '{tag42,tag5}'::text[])
(5 rows)

                  QUERY PLAN
----------------------------------------------
 Aggregate
   ->  Seq Scan on articles
         Filter: ('tag42'::text = ANY (tags))
(3 rows)
```

As Chapter 2 warned: `@>` uses the GIN index, `= ANY(tags)` cannot. Same meaning, different
operator, different plan.

:::concept The cost of GIN: writes and the pending list
Inserting one row with 30 array elements or 30 jsonb keys means 30 index insertions. To make
writes cheaper GIN has **fastupdate** (on by default): new entries go to an unsorted
**pending list** first and are merged into the main structure in bulk by VACUUM, autovacuum,
or when the list exceeds `gin_pending_list_limit` (4 MB). The catch: searches must also scan
the pending list, and the occasional insert that triggers a merge is slow. For tables with
steady heavy writes and latency-sensitive inserts, consider `WITH (fastupdate = off)`.
:::

## pg_trgm: fast LIKE '%term%' and fuzzy search

:::eli10 Cutting words into three-letter pieces
Cut "postgres" into overlapping three-letter pieces: "pos", "ost", "stg", "tgr", "gre", "res".
Two words that share most of their pieces are probably similar, even with a typo. And a word
that contains "gres" must contain the pieces "gre" and "res", so you only need to look at
rows that have both pieces.
:::

A B-tree can serve `LIKE 'abc%'` (a prefix) but never `LIKE '%abc%'`: the match can start
anywhere. The `pg_trgm` extension splits text into **trigrams** (three-character pieces) and
provides GIN and GiST opclasses on them:

```sql
-- db: empty
CREATE EXTENSION pg_trgm;
SELECT show_trgm('Postgres');
SELECT similarity('postgres', 'postgress') AS sim, 'postgres' % 'postgress' AS similar;
```

```text
CREATE EXTENSION

                  show_trgm
---------------------------------------------
 {"  p"," po","es ",gre,ost,pos,res,stg,tgr}
(1 row)

    sim     | similar
------------+---------
 0.72727275 | t
(1 row)
```

Words are lower-cased and padded with spaces, so the start and end of each word become
trigrams too. `similarity` is the share of trigrams in common (0 to 1), and `%` is true when
it is above `pg_trgm.similarity_threshold` (0.3 by default).

### Substring search on 100,000 product names

```sql
-- db: empty
CREATE EXTENSION pg_trgm;
CREATE TABLE catalog AS
SELECT g AS id,
       (ARRAY['Red', 'Blue', 'Green', 'Black', 'Silver'])[1 + g % 5] || ' ' ||
       (ARRAY['Wireless', 'Smart', 'Ultra', 'Mini', 'Pro'])[1 + (g / 5) % 5] || ' ' ||
       (ARRAY['Headphones', 'Keyboard', 'Monitor', 'Speaker', 'Charger',
              'Webcam'])[1 + (g / 25) % 6] || ' ' || g AS name
FROM generate_series(1, 100000) AS g;
CREATE INDEX catalog_name_trgm ON catalog USING gin (name gin_trgm_ops);
ANALYZE catalog;

EXPLAIN (COSTS OFF) SELECT id, name FROM catalog WHERE name ILIKE '%mini keyb%421%';
SELECT id, name FROM catalog WHERE name ILIKE '%mini keyb%421%' ORDER BY id;
```

```text
CREATE EXTENSION

SELECT 100000

CREATE INDEX

ANALYZE

                       QUERY PLAN
--------------------------------------------------------
 Bitmap Heap Scan on catalog
   Recheck Cond: (name ~~* '%mini keyb%421%'::text)
   ->  Bitmap Index Scan on catalog_name_trgm
         Index Cond: (name ~~* '%mini keyb%421%'::text)
(4 rows)

  id   |            name
-------+----------------------------
 42190 | Red Mini Keyboard 42190
 42191 | Blue Mini Keyboard 42191
 42192 | Green Mini Keyboard 42192
 42193 | Black Mini Keyboard 42193
 42194 | Silver Mini Keyboard 42194
(5 rows)
```

The same index serves `LIKE`, `ILIKE` and regular expressions (`~`, `~*`). The search
string needs at least one full trigram (three characters in a row); `'%ab%'` cannot use it.

### Typo-tolerant search

The `%` operator and the `<->` distance operator (1 − similarity) find near matches. GiST
trigram indexes can even return the closest matches **in order** (`ORDER BY name <-> 'term'`),
which GIN cannot:

```sql
-- db: empty
CREATE EXTENSION pg_trgm;
CREATE TABLE cities (name text);
INSERT INTO cities VALUES ('Amsterdam'), ('Rotterdam'), ('Hamburg'), ('Barcelona'),
  ('Birmingham'), ('Bremen'), ('Berlin'), ('Bern'), ('Bergen'), ('Lisbon');
CREATE INDEX cities_name_trgm_gist ON cities USING gist (name gist_trgm_ops);

SELECT name, round(similarity(name, 'Berlinn')::numeric, 2) AS sim
FROM cities
WHERE name % 'Berlinn'
ORDER BY name <-> 'Berlinn'
LIMIT 3;
```

```text
CREATE EXTENSION

CREATE TABLE

INSERT 0 10

CREATE INDEX

  name  | sim
--------+------
 Berlin | 0.67
 Bern   | 0.30
(2 rows)
```

:::tip GIN or GiST for trigrams?
GIN trigram indexes are faster to search and best for `LIKE`/`ILIKE`/regex filters. GiST
trigram indexes are smaller to update and support ordering by distance (`<->`) for "did you
mean …?" features. Many apps use GIN for search boxes. For accent-insensitive search
combine with `unaccent` (Chapter 9), and for real full-text relevance use `tsvector`.
:::

## GiST: the generalised search tree

:::eli10 Boxes inside boxes
Imagine sorting toys into boxes. Each big box has a label like "everything in here is
between the kitchen and the garden". Inside are smaller boxes with narrower labels. To find
toys near the swing, you only open the boxes whose label area includes the swing. Boxes may
overlap a little, which is fine: you open a few extra boxes.
:::

**GiST** (Generalized Search Tree) is a balanced tree like a B-tree, but each internal entry
holds a **predicate that covers everything below it**, typically a bounding box (for
geometry) or a bounding range. A search descends into every child whose predicate *might*
match. It is a framework: each opclass defines what the predicates are. GiST supports:

- **Ranges**: `&&` (overlaps), `@>` (contains), `<<`, `>>`, `-|-` on range types.
- **Geometry**: `point`, `box`, `polygon`, `circle`, and PostGIS types (Chapter 12).
- **Nearest-neighbour (KNN) search**: `ORDER BY location <-> point(…) LIMIT k`.
- **Exclusion constraints** (Chapter 2), including mixed with plain columns via
  `btree_gist`.
- Full-text (`tsvector`), trigrams, `inet`/`cidr` (`inet_ops`), `ltree`.

### Nearest neighbours

```sql
-- db: empty
CREATE TABLE shops AS
SELECT g AS id, 'Shop ' || g AS name,
       point((g * 7919 % 100003) / 1000.0, (g * 6007 % 100019) / 1000.0) AS loc
FROM generate_series(1, 100000) AS g;
CREATE INDEX shops_loc_gist ON shops USING gist (loc);
VACUUM ANALYZE shops;

EXPLAIN (COSTS OFF)
SELECT name FROM shops ORDER BY loc <-> point(50, 50) LIMIT 3;

SELECT name, loc, round((loc <-> point(50, 50))::numeric, 3) AS distance
FROM shops ORDER BY loc <-> point(50, 50) LIMIT 3;
```

```text
SELECT 100000

CREATE INDEX

VACUUM

                   QUERY PLAN
------------------------------------------------
 Limit
   ->  Index Scan using shops_loc_gist on shops
         Order By: (loc <-> '(50,50)'::point)
(3 rows)

    name    |       loc       | distance
------------+-----------------+----------
 Shop 75801 | (50.113,50.119) |    0.164
 Shop 17408 | (49.818,50.001) |    0.182
 Shop 59700 | (50.119,49.785) |    0.246
(3 rows)
```

`Order By: (loc <-> …)` inside the Index Scan means the index itself returns rows in
distance order, so PostgreSQL reads only a handful of index pages instead of computing the
distance to all 100,000 shops and sorting. For real latitude/longitude on the Earth, use
PostGIS `geography` with a GiST index; the idea is the same.

### Ranges with GiST

```sql
-- db: empty
CREATE TABLE reservations AS
SELECT g AS id,
       tstzrange(timestamptz '2025-01-01' + g * interval '20 minutes',
                 timestamptz '2025-01-01' + g * interval '20 minutes' + interval '1 hour')
         AS during
FROM generate_series(1, 100000) AS g;
CREATE INDEX reservations_during_gist ON reservations USING gist (during);
ANALYZE reservations;

EXPLAIN (COSTS OFF)
SELECT id FROM reservations
WHERE during && tstzrange('2025-03-01 12:00+00', '2025-03-01 13:00+00');
```

```text
SELECT 100000

CREATE INDEX

ANALYZE

                                            QUERY PLAN
--------------------------------------------------------------------------------------------------
 Bitmap Heap Scan on reservations
   Recheck Cond: (during && '["2025-03-01 12:00:00+00","2025-03-01 13:00:00+00")'::tstzrange)
   ->  Bitmap Index Scan on reservations_during_gist
         Index Cond: (during && '["2025-03-01 12:00:00+00","2025-03-01 13:00:00+00")'::tstzrange)
(4 rows)
```

A B-tree cannot answer "overlaps" efficiently, because overlap depends on both bounds.
GiST can.

### btree_gist and exclusion constraints

GiST has no built-in opclasses for plain scalar types like `int` or `text`. The
`btree_gist` extension adds them, so one GiST index can combine `room_id WITH =` and
`during WITH &&`. That is exactly what an exclusion constraint for "no double booking"
needs (Chapter 2 showed the full example):

```sql
-- db: empty
-- expect: error
CREATE EXTENSION btree_gist;
CREATE TABLE desk_bookings (
  desk_id int,
  during  tstzrange,
  EXCLUDE USING gist (desk_id WITH =, during WITH &&)
);
INSERT INTO desk_bookings VALUES (1, '[2026-02-02 09:00+00, 2026-02-02 12:00+00)');
INSERT INTO desk_bookings VALUES (2, '[2026-02-02 09:00+00, 2026-02-02 12:00+00)');
INSERT INTO desk_bookings VALUES (1, '[2026-02-02 11:00+00, 2026-02-02 13:00+00)');
```

```text
CREATE EXTENSION

CREATE TABLE

INSERT 0 1

INSERT 0 1

ERROR:  conflicting key value violates exclusion constraint "desk_bookings_desk_id_during_excl"
DETAIL:  Key (desk_id, during)=(1, ["2026-02-02 11:00:00+00","2026-02-02 13:00:00+00")) conflicts with existing key (desk_id, during)=(1, ["2026-02-02 09:00:00+00","2026-02-02 12:00:00+00")).
```

The sister extension `btree_gin` does the same for GIN, which is useful for a multicolumn
GIN index such as `(tenant_id, tags)`.

## SP-GiST: space partitioning

:::eli10 Cutting a map into quarters
To find a house on a map, cut the map into four quarters, then cut the right quarter into
four again, and so on, until each piece has only a few houses. Unlike GiST's boxes, these
pieces never overlap. For words, the same trick is a tree of letters: first letter, then
second letter, and so on.
:::

**SP-GiST** (Space-Partitioned GiST) supports *unbalanced*, non-overlapping partitioning
structures: **quadtrees** and **k-d trees** for points, **radix trees** (tries) for text,
and structures for `inet` and ranges. It shines when data partitions naturally and searches
can skip whole regions:

- points (`<@` box, `<->` nearest neighbour, PostgreSQL 12+),
- text prefixes (`^@` "starts with", and `=`),
- `inet`/`cidr` containment,
- ranges.

```sql
-- db: empty
CREATE TABLE tokens AS
SELECT g AS id, md5(g::text) AS token FROM generate_series(1, 100000) AS g;
CREATE INDEX tokens_token_spgist ON tokens USING spgist (token);
ANALYZE tokens;

EXPLAIN (COSTS OFF) SELECT id, token FROM tokens WHERE token ^@ 'beef';
SELECT id, token FROM tokens WHERE token ^@ 'beef' ORDER BY token;
```

```text
SELECT 100000

CREATE INDEX

ANALYZE

                   QUERY PLAN
------------------------------------------------
 Bitmap Heap Scan on tokens
   Recheck Cond: (token ^@ 'beef'::text)
   ->  Bitmap Index Scan on tokens_token_spgist
         Index Cond: (token ^@ 'beef'::text)
(4 rows)

  id   |              token
-------+----------------------------------
 36227 | beef9b74a8201c503948ff6b171d73d4
 71748 | beefc8d6357d5446f074d96dc468e5e5
(2 rows)
```

In practice SP-GiST is the least used of the five. Reach for it when you benchmark it
against GiST on point data or prefix search and it wins (it is often smaller and faster for
points that are not clustered).

## BRIN: tiny indexes for huge, ordered tables

:::eli10 Labels on filing-cabinet drawers
A filing cabinet holds 10 years of invoices, filed in date order. You do not index every
invoice. You just stick a label on each drawer: "Jan–Mar 2019", "Apr–Jun 2019"… To find May
2021 you open only the drawer whose label covers it. The labels take almost no space, but
they only work because the invoices were filed in date order.
:::

**BRIN** (Block Range INdex) stores one small summary per **block range** (128 pages by
default, `pages_per_range`): for the default `minmax` opclass, the minimum and maximum value
in those pages. A query reads the summaries, keeps only the block ranges whose min–max could
contain matches, and scans those pages entirely.

```sql
-- db: empty
CREATE TABLE sensor_log AS
SELECT g AS id, timestamptz '2025-01-01' + g * interval '30 seconds' AS logged_at,
       g % 500 AS device_id
FROM generate_series(1, 200000) AS g;
CREATE INDEX sensor_log_btree ON sensor_log (logged_at);
CREATE INDEX sensor_log_brin  ON sensor_log USING brin (logged_at);

SELECT indexrelname, pg_size_pretty(pg_relation_size(indexrelid)) AS size
FROM pg_stat_user_indexes ORDER BY indexrelname;
```

```text
SELECT 200000

CREATE INDEX

CREATE INDEX

   indexrelname   |  size
------------------+---------
 sensor_log_brin  | 24 kB
 sensor_log_btree | 4408 kB
(2 rows)
```

The BRIN index is **24 kB** against **4.4 MB** for the B-tree: about 180 times smaller. On a
1 TB log table that is the difference between a few MB and hundreds of GB. Now query one
day:

```sql
-- db: empty
CREATE TABLE sensor_log AS
SELECT g AS id, timestamptz '2025-01-01' + g * interval '30 seconds' AS logged_at,
       g % 500 AS device_id
FROM generate_series(1, 200000) AS g;
CREATE INDEX sensor_log_brin ON sensor_log USING brin (logged_at);
VACUUM ANALYZE sensor_log;

EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF)
SELECT count(*) FROM sensor_log
WHERE logged_at >= '2025-02-01' AND logged_at < '2025-02-02';
```

```text
SELECT 200000

CREATE INDEX

VACUUM

                                                                             QUERY PLAN
--------------------------------------------------------------------------------------------------------------------------------------------------------------------
 Aggregate (actual rows=1.00 loops=1)
   Buffers: shared hit=133
   ->  Bitmap Heap Scan on sensor_log (actual rows=2880.00 loops=1)
         Recheck Cond: ((logged_at >= '2025-02-01 00:00:00+00'::timestamp with time zone) AND (logged_at < '2025-02-02 00:00:00+00'::timestamp with time zone))
         Rows Removed by Index Recheck: 17216
         Heap Blocks: lossy=128
         Buffers: shared hit=133
         ->  Bitmap Index Scan on sensor_log_brin (actual rows=1280.00 loops=1)
               Index Cond: ((logged_at >= '2025-02-01 00:00:00+00'::timestamp with time zone) AND (logged_at < '2025-02-02 00:00:00+00'::timestamp with time zone))
               Index Searches: 1
               Buffers: shared hit=5
 Planning:
   Buffers: shared hit=21
(13 rows)
```

Read the plan: the BRIN index pointed at one block range (`Heap Blocks: lossy=128`, 128
pages), PostgreSQL read those 128 pages and rechecked every row, discarding 17,216 rows from
the same range to keep 2,880. That is BRIN's trade-off: tiny index, some wasted reading.
Still far better than scanning the whole table.

### When BRIN fails

BRIN works only if the column's values are **correlated with the physical order** of rows.
Append-only tables where rows arrive in time order are perfect. If values are scattered,
every block range has a wide min–max, every range "might match", and BRIN reads the whole
table. The planner knows this through the `correlation` statistic (Chapter 5):

```sql
-- db: empty
CREATE TABLE ordered AS
SELECT g AS id, g AS val FROM generate_series(1, 30000) AS g;
CREATE TABLE shuffled AS
SELECT g AS id, (g * 7919) % 30011 AS val FROM generate_series(1, 30000) AS g;
ANALYZE ordered;
ANALYZE shuffled;

SELECT tablename, round(correlation::numeric, 3) AS correlation
FROM pg_stats WHERE attname = 'val' ORDER BY tablename;
```

```text
SELECT 30000

SELECT 30000

ANALYZE

ANALYZE

 tablename | correlation
-----------+-------------
 ordered   |       1.000
 shuffled  |       0.000
(2 rows)
```

Correlation near 1 (or −1): BRIN works. Near 0: forget BRIN for that column.

:::concept BRIN options
- `pages_per_range` (default 128): smaller ranges mean a bigger but more precise index.
- `minmax_multi_ops` (PostgreSQL 14+): stores several min–max intervals per range, so a few
  outliers (a late-arriving old timestamp) do not ruin a range.
- `bloom_ops` (PostgreSQL 14+): a Bloom filter per range for equality on values that are
  clustered but not sorted, such as a device ID that arrives in bursts.
- New pages at the end of the table are not summarised until VACUUM runs (or immediately
  with `autosummarize = on`, or by calling `brin_summarize_new_values()`). Unsummarised
  ranges are always scanned.
- Updates and deletes that scatter old values across the table erode correlation over time.
:::

## Bloom and the rest

A few more for completeness:

- **bloom** (extension): one index on many columns that answers equality on *any
  combination* of them, approximately (with recheck). Useful for wide tables filtered on
  arbitrary column combinations; rarely better than a couple of well-chosen B-trees.
- **Partial and expression** versions exist for every type: `USING gin ((body->'tags'))`,
  `USING brin (logged_at) WHERE …`.
- **Extensions** add more: pgvector's **HNSW** and **IVFFlat** for embedding similarity
  (Chapter 12 and Volume 5), PostGIS opclasses for GiST/SP-GiST/BRIN.

## Choosing an index type

| Your query | Index | Notes |
|---|---|---|
| `=`, `<`, `>`, `BETWEEN`, `ORDER BY`, `LIKE 'abc%'` on scalar values | B-tree | The default. Unique constraints too |
| Only `=` on very long keys | Hash | Smaller than B-tree; no ranges or uniqueness |
| jsonb contains (`@>`) | GIN `jsonb_path_ops` | `jsonb_ops` if you need `?` key existence |
| One known jsonb field | B-tree on `(body->>'field')` | Smaller, supports ranges and sorting |
| Array contains / overlaps (`@>`, `&&`) | GIN | Write `@>`, not `= ANY` |
| Full-text search (`@@`) | GIN on tsvector | Chapter 9 |
| `LIKE '%term%'`, `ILIKE`, regex | GIN `gin_trgm_ops` | Needs 3+ consecutive characters |
| "Did you mean…?" ordered by similarity | GiST `gist_trgm_ops` | `ORDER BY name <-> 'term'` |
| Range overlap / containment | GiST (or SP-GiST) | Also exclusion constraints |
| No overlaps per key | GiST + `btree_gist` exclusion constraint | Or PostgreSQL 18 `WITHOUT OVERLAPS` |
| Nearest neighbour on points/geometry | GiST (or SP-GiST) | PostGIS for real geography |
| Text prefix (`^@`), IP containment | SP-GiST or B-tree / GiST `inet_ops` | Benchmark |
| Huge append-only table filtered by time or id | BRIN | Needs physical correlation |
| Embeddings similarity | pgvector HNSW / IVFFlat | Not in core PostgreSQL |

## Practice

:::question Q1. Which index types can enforce a UNIQUE constraint?
**Answer:** Only B-tree. Hash, GIN, GiST, SP-GiST and BRIN cannot back a UNIQUE or PRIMARY
KEY constraint. For "no overlapping" rules, use an exclusion constraint, which works with
GiST (and SP-GiST).
:::

:::question Q2. A query `WHERE data->>'status' = 'shipped'` ignores your GIN index on data. Why, and what are two fixes?
**Answer:** The `->>` operator followed by `=` on text is not an operator in the GIN jsonb
opclasses; GIN serves `@>`, `?` and jsonpath operators. Fix 1: rewrite as
`WHERE data @> '{"status": "shipped"}'`. Fix 2: create a B-tree expression index on
`((data->>'status'))`, which is smaller and also supports ranges and sorting.
:::

:::question Q3. Why does every GIN plan show a Bitmap Heap Scan with "Recheck Cond"?
**Answer:** GIN returns a set of matching ctids, not rows in any order, so PostgreSQL builds
a bitmap of heap pages and visits them. Some GIN searches are lossy (for example trigram
matches, or when the bitmap overflows work_mem and keeps only page numbers), so the original
condition is rechecked on each heap row.
:::

:::question Q4. Your 2 TB `page_views` table is append-only and always filtered by `viewed_at`. A B-tree on viewed_at would be 60 GB. What would you try, and what would you check first?
**Answer:** A BRIN index on `viewed_at`, which would be a few MB. First check that rows are
physically ordered by time: `pg_stats.correlation` for `viewed_at` should be close to 1.
Also check that there are no big backfills of old data that would scatter values (consider
`minmax_multi_ops` if a few outliers exist).
:::

:::question Q5. What does `SELECT show_trgm('cat')` return, and why can `LIKE '%ca%'` not use a trigram index?
**Answer:** `{"  c"," ca","at ",cat}`: the word is padded with two spaces in front and one
behind. `'%ca%'` contains only two consecutive characters, so no complete trigram can be
extracted from the pattern and the index has nothing to search for; PostgreSQL scans the
table instead.
:::

:::question Q6. What does btree_gist add, and when do you need it?
**Answer:** GiST operator classes for ordinary scalar types (int, text, timestamp, uuid …)
using B-tree semantics (`=`, `<`, …). You need it when one GiST index must combine a scalar
equality with a GiST-only operator, typically the exclusion constraint
`EXCLUDE USING gist (room_id WITH =, during WITH &&)` or a PostgreSQL 18 `WITHOUT OVERLAPS`
key.
:::

:::question Q7. When would you choose a hash index over a B-tree?
**Answer:** Rarely: when the column is only ever compared with `=`, the keys are long (URLs,
long tokens), and the table is big enough that index size matters. A hash entry is a fixed
4-byte hash code, so the index can be several times smaller. You give up ranges, sorting,
uniqueness and multicolumn indexes.
:::

:::exercise Product search box
The shop wants a search box where typing any part of a product name (case-insensitive)
finds products, for example "keyb" or "board 42". Using a generated 100,000-row catalog,
create an index that makes `name ILIKE '%…%'` fast, and show with EXPLAIN that it is used.
Then show that a two-letter search cannot use it.

**Solution**

```sql
-- db: empty
CREATE EXTENSION pg_trgm;
CREATE TABLE catalog AS
SELECT g AS id,
       (ARRAY['Mini', 'Pro', 'Ultra'])[1 + g % 3] || ' ' ||
       (ARRAY['Keyboard', 'Mouse', 'Monitor', 'Webcam'])[1 + (g / 3) % 4]
       || ' ' || g AS name
FROM generate_series(1, 100000) AS g;
CREATE INDEX catalog_name_trgm ON catalog USING gin (name gin_trgm_ops);
ANALYZE catalog;

EXPLAIN (COSTS OFF) SELECT id, name FROM catalog WHERE name ILIKE '%board 4242%';
EXPLAIN (COSTS OFF) SELECT id, name FROM catalog WHERE name ILIKE '%ke%';
```

```text
CREATE EXTENSION

SELECT 100000

CREATE INDEX

ANALYZE

                     QUERY PLAN
-----------------------------------------------------
 Bitmap Heap Scan on catalog
   Recheck Cond: (name ~~* '%board 4242%'::text)
   ->  Bitmap Index Scan on catalog_name_trgm
         Index Cond: (name ~~* '%board 4242%'::text)
(4 rows)

            QUERY PLAN
-----------------------------------
 Seq Scan on catalog
   Filter: (name ~~* '%ke%'::text)
(2 rows)
```

`'%board 4242%'` yields several trigrams, so the GIN index narrows the search to a few
candidate rows (then the Recheck confirms them). `'%ke%'` has no complete trigram and
matches about a quarter of the table anyway, so the planner scans. In the app, start
searching after the user has typed three characters.
:::

:::exercise Nearest pickup points
A delivery app needs the five pickup points closest to a customer at coordinates (12.5, 40.0)
among 100,000 points. Write the table, the index and the query so that PostgreSQL does not
compute the distance to every point. Show the plan.

**Solution**

```sql
-- db: empty
CREATE TABLE pickup_points AS
SELECT g AS id,
       point((g * 7919 % 100003) / 1000.0, (g * 6007 % 100019) / 1000.0) AS loc
FROM generate_series(1, 100000) AS g;
CREATE INDEX pickup_points_loc_gist ON pickup_points USING gist (loc);
ANALYZE pickup_points;

EXPLAIN (COSTS OFF)
SELECT id FROM pickup_points ORDER BY loc <-> point(12.5, 40.0) LIMIT 5;

SELECT id, round((loc <-> point(12.5, 40.0))::numeric, 3) AS distance
FROM pickup_points ORDER BY loc <-> point(12.5, 40.0) LIMIT 5;
```

```text
SELECT 100000

CREATE INDEX

ANALYZE

                           QUERY PLAN
----------------------------------------------------------------
 Limit
   ->  Index Scan using pickup_points_loc_gist on pickup_points
         Order By: (loc <-> '(12.5,40)'::point)
(3 rows)

  id   | distance
-------+----------
 61097 |    0.133
  2704 |    0.224
 95913 |    0.243
 18805 |    0.252
 77198 |    0.326
(5 rows)
```

The GiST index returns points in distance order (`Order By` inside the Index Scan), and the
Limit stops after five. Without the index PostgreSQL would compute 100,000 distances and
sort them. On a real map, use PostGIS `geography(Point)` and `ORDER BY geog <-> $1` in the
same way, because Euclidean distance on latitude/longitude is wrong over large areas.
:::

:::exercise Index a huge log table cheaply
An `access_log` table receives rows in time order and is queried by time window ("all
requests between 10:00 and 10:05"). Build it with 200,000 rows, compare the sizes of a
B-tree and a BRIN index on the timestamp, and run a five-minute window query using only the
BRIN index. Then explain what would happen if the rows had been inserted in random order.

**Solution**

```sql
-- db: empty
CREATE TABLE access_log AS
SELECT g AS id, timestamptz '2025-06-01' + g * interval '1 second' AS at,
       '/page/' || (g % 300) AS path
FROM generate_series(1, 200000) AS g;
CREATE INDEX access_log_at_btree ON access_log (at);
CREATE INDEX access_log_at_brin  ON access_log USING brin (at) WITH (pages_per_range = 32);

SELECT indexrelname, pg_size_pretty(pg_relation_size(indexrelid)) AS size
FROM pg_stat_user_indexes ORDER BY indexrelname;

DROP INDEX access_log_at_btree;
VACUUM ANALYZE access_log;
EXPLAIN (COSTS OFF)
SELECT count(*) FROM access_log
WHERE at >= '2025-06-01 10:00+00' AND at < '2025-06-01 10:05+00';
SELECT count(*) FROM access_log
WHERE at >= '2025-06-01 10:00+00' AND at < '2025-06-01 10:05+00';
```

```text
SELECT 200000

CREATE INDEX

CREATE INDEX

    indexrelname     |  size
---------------------+---------
 access_log_at_brin  | 24 kB
 access_log_at_btree | 4408 kB
(2 rows)

DROP INDEX

VACUUM

                                                                      QUERY PLAN
------------------------------------------------------------------------------------------------------------------------------------------------------
 Aggregate
   ->  Bitmap Heap Scan on access_log
         Recheck Cond: ((at >= '2025-06-01 10:00:00+00'::timestamp with time zone) AND (at < '2025-06-01 10:05:00+00'::timestamp with time zone))
         ->  Bitmap Index Scan on access_log_at_brin
               Index Cond: ((at >= '2025-06-01 10:00:00+00'::timestamp with time zone) AND (at < '2025-06-01 10:05:00+00'::timestamp with time zone))
(5 rows)

 count
-------
   300
(1 row)
```

With `pages_per_range = 32` the BRIN index is still tiny but each matching range is only 32
pages, so less is read per query. If rows arrived in random time order, every block range
would contain both old and new timestamps, every range would match every window, and the
"index scan" would read the whole table plus the index: worse than a plain sequential scan.
The planner would see a correlation near 0 and would not choose BRIN.
:::

:::remember
- PostgreSQL has six index access methods: **B-tree, Hash, GIN, GiST, SP-GiST, BRIN**; an index is used only if the query's **operator** is in the index's **operator class**.
- **Hash**: equality only, small for long keys, crash-safe since PostgreSQL 10; no uniqueness.
- **GIN** is an inverted index for things with parts: jsonb (`jsonb_path_ops` for `@>`), arrays (`@>`, `&&`), full text, trigrams. Writes are costly; the pending list helps.
- **pg_trgm** makes `LIKE '%term%'`, `ILIKE` and regex indexable (GIN) and powers similarity search ordered by distance (GiST).
- **GiST** handles overlap, containment and nearest-neighbour search for ranges and geometry, and powers **exclusion constraints** (with **btree_gist** for scalar columns).
- **SP-GiST** partitions space without overlap: quadtrees, k-d trees, radix trees for points, prefixes and IPs.
- **BRIN** stores min/max per block range: tiny and great for huge append-only tables, useless when values are not physically correlated.
- When in doubt: B-tree. Choose another type because a query's operator needs it, and confirm with EXPLAIN.
:::
