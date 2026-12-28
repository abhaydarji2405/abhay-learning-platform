# Indexes

:::goals
- Explain how an index works
- Decide which indexes a table needs
- Choose the order of columns
- Find missing and useless ones
:::

## The list at the end of the book

:::eli10 Looking for "dragon"
You look for "dragon" in a thick book. Without a list, you turn 500 pages. With the list of words at the end, you find: "dragon: page 212". The list is sorted, so you find the word quickly. But whoever writes a new page must also change the list.
:::

```mermaid
flowchart TD
  R["Root: up to 500 | up to 1000"] --> A["1 … 250 | 251 … 500"]
  R --> B["501 … 750 | 751 … 1000"]
  A --> L1["Leaf: 251, 252, … with the place of the row"]
  B --> L2["Leaf: 751, 752, …"]
```

The usual index is a **B-tree**: sorted, flat, wide. For a hundred million rows, it has only about four or five levels. Reading four pages instead of a million: that is the whole trick.

```sql
-- db: empty
CREATE TABLE events (id int GENERATED ALWAYS AS IDENTITY, user_id int, kind text, created_at timestamptz);
INSERT INTO events (user_id, kind, created_at)
SELECT n % 5000, (ARRAY['view','view','view','buy'])[1 + n % 4], timestamptz '2026-01-01' + n * interval '1 minute'
FROM generate_series(1, 200000) n;
ANALYZE events;

EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF) SELECT * FROM events WHERE user_id = 42;
CREATE INDEX events_user_id_idx ON events (user_id);
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF) SELECT * FROM events WHERE user_id = 42;
```

```text
                   QUERY PLAN
------------------------------------------------
 Seq Scan on events (actual rows=40.00 loops=1)
   Filter: (user_id = 42)
   Rows Removed by Filter: 199960
(3 rows)

                                QUERY PLAN
---------------------------------------------------------------------------
 Bitmap Heap Scan on events (actual rows=40.00 loops=1)
   Recheck Cond: (user_id = 42)
   Heap Blocks: exact=40
   ->  Bitmap Index Scan on events_user_id_idx (actual rows=40.00 loops=1)
         Index Cond: (user_id = 42)
         Index Searches: 1
(6 rows)
```

`Seq Scan` with "Rows Removed by Filter: 199960" means: 200,000 rows read, 40 needed.

## Which ones do you need?

1. Primary key and `UNIQUE`: exist automatically.
2. **Every foreign key.**
3. Columns that are often used in `WHERE`, together.
4. The column of `ORDER BY … LIMIT`.

And **not**: for each column "just in case". Every index costs space and slows down each insert. Also useless: columns with only a few different values (`is_active`), if most rows have the value you are looking for.

## Several columns

:::eli10 The phone book
A phone book is sorted by surname, and then by first name. "All Smiths" is easy. "Smith, Anna" even easier. But "all Annas"? Then you have to read the whole book.
:::

The rule for the order: **first the columns with `=`, then the one for the range or the order.**

```sql
-- db: empty
CREATE TABLE orders (id int GENERATED ALWAYS AS IDENTITY, customer_id int, status text, created_at timestamptz);
INSERT INTO orders (customer_id, status, created_at)
SELECT n % 1000, (ARRAY['paid','open'])[1 + n % 2], timestamptz '2026-01-01' + n * interval '1 minute'
FROM generate_series(1, 100000) n;
CREATE INDEX orders_customer_id_created_at_idx ON orders (customer_id, created_at DESC);
ANALYZE orders;

EXPLAIN (COSTS OFF) SELECT * FROM orders WHERE customer_id = 7 ORDER BY created_at DESC LIMIT 10;
```

```text
                             QUERY PLAN
--------------------------------------------------------------------
 Limit
   ->  Index Scan using orders_customer_id_created_at_idx on orders
         Index Cond: (customer_id = 7)
(3 rows)
```

No sorting (`Sort` is missing): the ten newest stand next to each other in the index. That is the best index for the most frequent query of all apps: "my latest things". It also serves queries only on `customer_id`; an additional index for that is superfluous.

## Special forms

| Form | Example | For |
|---|---|---|
| **Partial** | `… ON jobs (created_at) WHERE status = 'open'` | a small part of a big table |
| **Expression** | `… ON users (lower(email))` | searches with a function |
| **Covering** | `… (customer_id) INCLUDE (total)` | the answer directly from the index |
| **GIN** | `… USING gin (tags)` | arrays, `jsonb`, full text |
| **GiST** | `… USING gist (period)` | ranges, places |
| **BRIN** | `… USING brin (created_at)` | giant tables sorted by time; tiny |
| **HNSW** (pgvector) | `… USING hnsw (embedding vector_cosine_ops)` | similar meaning |

```sql
-- db: empty
CREATE TABLE jobs (id int GENERATED ALWAYS AS IDENTITY, status text, created_at timestamptz DEFAULT now());
INSERT INTO jobs (status) SELECT CASE WHEN n % 1000 = 0 THEN 'open' ELSE 'done' END FROM generate_series(1, 100000) n;
CREATE INDEX jobs_all_idx ON jobs (created_at);
CREATE INDEX jobs_open_idx ON jobs (created_at) WHERE status = 'open';
SELECT indexrelid::regclass AS index, pg_size_pretty(pg_relation_size(indexrelid)) AS size
FROM pg_index WHERE indrelid = 'jobs'::regclass ORDER BY 1;
```

```text
     index     |  size
---------------+--------
 jobs_all_idx  | 696 kB
 jobs_open_idx | 16 kB
(2 rows)
```

## Why is my index not used?

- **A function on the column**: `WHERE lower(email) = …` needs an index on `lower(email)`. `WHERE date(created_at) = '2026-05-01'` → write a range: `created_at >= '2026-05-01' AND created_at < '2026-05-02'`.
- **`LIKE '%tea'`**: the beginning is missing. Full-text search or trigram index (`pg_trgm`).
- **Another type**: a number is compared with a text.
- **Too many hits**: if half of the table is needed, reading everything is faster. The database is right.
- **Small table**: 100 rows fit on one page. No index is needed.
- **Old statistics**: `ANALYZE`.

## Finding candidates

Missing (many full scans of a big table):

```sql norun
SELECT relname, seq_scan, seq_tup_read, n_live_tup FROM pg_stat_user_tables
WHERE n_live_tup > 10000 ORDER BY seq_tup_read DESC LIMIT 10;
```

Useless (never used; look at the copies of the database as well):

```sql norun
SELECT indexrelname, pg_size_pretty(pg_relation_size(indexrelid)), idx_scan
FROM pg_stat_user_indexes WHERE idx_scan = 0 ORDER BY pg_relation_size(indexrelid) DESC;
```

In production, create and delete with **CONCURRENTLY**, so that nobody has to wait:

```sql norun
CREATE INDEX CONCURRENTLY orders_status_idx ON orders (status);
```

This does not work inside a transaction, and if it fails, an invalid index is left behind that you have to delete.

## Practice

:::question Q1. How does a B-tree index help?
**Answer:** It is sorted and flat. The database goes down a few levels and finds the place of the row, instead of reading the whole table.
:::

:::question Q2. What does each index cost?
**Answer:** Space and time for every insert, change and delete.
:::

:::question Q3. Does an index on (a, b) help with WHERE b = 5?
**Answer:** Usually not. The first column is missing, like looking for a first name in the phone book. (Newer PostgreSQL versions can sometimes jump over `a` if it has few values.)
:::

:::question Q4. In which order do the columns stand for WHERE customer_id = ? ORDER BY created_at DESC?
**Answer:** `(customer_id, created_at DESC)`: first equality, then the order.
:::

:::question Q5. Why is WHERE date(created_at) = … slow?
**Answer:** The index contains `created_at` and not `date(created_at)`. Write it as a range from midnight to midnight.
:::

:::exercise Choose the indexes
Table `messages (id, chat_id, sender_id, text, created_at, read_at)`. Queries: the last 50 of a chat; number of unread ones in a chat; all of a sender (rare, only for support).

**Solution**

`(chat_id, id DESC)` or `(chat_id, created_at DESC)` for the first one. `(chat_id) WHERE read_at IS NULL` for the second one, tiny. For the third one: no index if it happens twice a week and may take ten seconds; with foreign keys to the sender that are deleted, you need `(sender_id)`.
:::

:::exercise Read the plan
```text noout
Limit (actual rows=20)
  -> Sort (actual rows=20)  Sort Method: top-N heapsort
     -> Seq Scan on posts (actual rows=850000)  Filter: (author_id = 5)
        Rows Removed by Filter: 9150000
```
What does it tell you, and what do you do?

**Solution**

For 20 rows, ten million were read and 850,000 sorted. An index `(author_id, created_at DESC)` delivers the 20 directly, without sorting. Create it with `CONCURRENTLY`.
:::

:::remember
- An index is a sorted list with places: fast reading, slower writing.
- Foreign keys, frequent filters, `ORDER BY … LIMIT`.
- First `=`, then range or order.
- Partial, expression, GIN and BRIN for special cases.
- Look at `EXPLAIN ANALYZE`; delete what nobody uses.
:::
