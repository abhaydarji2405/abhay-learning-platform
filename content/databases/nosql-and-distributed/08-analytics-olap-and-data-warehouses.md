# Analytics, OLAP and Data Warehouses

:::goals
- Tell OLTP and OLAP workloads apart and explain why one database struggles to do both
- Explain row storage vs column storage, compression and vectorized execution with real numbers
- Build a star schema (fact and dimension tables) from the shop data and query it with ROLLUP
- Pre-aggregate with rollup tables, GROUPING SETS and materialized views
- Compare ClickHouse, BigQuery, Snowflake, Redshift and DuckDB, and know when each fits
- Describe data lakes and lakehouses: Parquet files, Apache Iceberg tables and catalogs
- Design an ETL or ELT pipeline with change data capture (Debezium), Kafka and dbt
- Keep heavy analytics off the production database without losing fresh data
:::

Everything in Volumes 1–4 was about the database behind an app: insert an order, read a
customer, update stock. That job has a name, **OLTP**. This chapter is about the other job:
answering big questions over all the data, like "revenue per country per month for the last
three years". That job is **OLAP**, and it has its own storage formats, its own schema style
and its own family of databases.

## Two Different Jobs: OLTP and OLAP

:::eli10 The shop till and the year-end report
A shop till handles one customer at a time: scan three items, take the money, print a receipt.
It must be fast and never lose a sale. At the end of the year, the owner asks a different
question: "Which product sold best in each month?" To answer that, someone has to go through
every receipt from the whole year. The till is great at one receipt. It is terrible at reading
a million receipts. You want a different machine for that.
:::

**OLTP** (online transaction processing) runs the app: many small reads and writes, each
touching a few rows found by key. **OLAP** (online analytical processing) answers questions:
few queries, each scanning millions or billions of rows and touching a handful of columns.

| Property | OLTP (the app) | OLAP (analytics) |
|---|---|---|
| Typical query | `WHERE id = 42`, touch 1–100 rows | Scan 10⁶–10¹⁰ rows, aggregate |
| Columns used | Most columns of a row | 3–10 of 50–500 columns |
| Writes | Constant single-row INSERT/UPDATE | Bulk loads, append-mostly |
| Latency goal | 1–10 ms | 100 ms – a few seconds |
| Concurrency | Thousands of queries per second | Tens of queries per second |
| Data size | GB to a few TB, current state | TB to PB, full history |
| Schema style | Normalized (3NF) | Denormalized (star schema, wide tables) |
| Storage | Row-oriented | Column-oriented |

### Why not run analytics on the production database?

You can, for a while. PostgreSQL handles reports on a few million rows very well (Volume 3
showed parallel scans, BRIN and materialized views). Problems start as data and traffic grow:

- **Resource fights.** A 40-second report reads gigabytes, evicts hot pages from
  `shared_buffers`, and uses CPU and I/O that checkout requests need.
- **Long transactions hold back VACUUM.** A query that runs for an hour keeps an old snapshot
  open, so dead tuples from the whole database cannot be cleaned (Volume 3, chapter 8).
- **Wrong storage shape.** A row store reads every column of every row it scans, even when
  the query needs two columns.
- **History.** OLTP keeps current state ("stock is 12"). Analytics wants history ("stock
  each day for two years"), which you rarely want in the app database.

The usual path is: report on the primary → report on a **read replica** → move analytics to a
**separate analytical store** fed by a pipeline. The rest of this chapter is about that store.

:::warning Reports on a hot standby can be cancelled
A long query on a PostgreSQL streaming replica can conflict with changes replayed from the
primary and fail with "canceling statement due to conflict with recovery". Raising
`max_standby_streaming_delay` lets queries finish but increases lag; `hot_standby_feedback = on`
avoids cancellations but brings back the VACUUM problem on the primary. A replica is a good
first step, not the final answer.
:::

## Row Storage vs Column Storage

:::eli10 One notebook or many lists
Imagine a class register where each line is a whole student: name, age, city, grade. To find
the average grade, you must read every line, including names and cities you do not care about.
Now imagine the teacher keeps a separate list for each thing: one list of names, one of ages,
one of grades. To average the grades, you read only the grades list. That is column storage.
:::

A row store (PostgreSQL, MySQL) keeps all columns of a row next to each other in a page.
A column store keeps each column in its own file or block:

```text
Row store (one 8 KB page holds whole rows)
  [1|Asha |Mumbai |India|...] [2|Ben  |London|UK   |...] [3|Chen |Shanghai|China|...]

Column store (each column stored separately, in the same row order)
  id:      [1, 2, 3, 4, ...]
  name:    [Asha, Ben, Chen, Diana, ...]
  country: [India, UK, China, Spain, ...]
  revenue: [1523.98, 999.00, 89.00, ...]
```

The query `SELECT sum(revenue) FROM sales WHERE country = 'India'` needs two columns. A
column store reads two files and skips the rest. The simulation below counts the bytes for
1,000,000 rows with 8 fixed-width columns, then compresses the country column after sorting
it (warehouses sort data on disk by chosen columns):

```js
// 1,000,000 sales rows, 8 columns of 8 bytes each (a simplified fixed-width layout)
const ROWS = 1_000_000, COLS = 8, BYTES = 8;
const countries = ["India", "USA", "UK", "Japan", "Spain"];
let seed = 42;
const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;

// Build only the two columns the query needs; sort by country like a warehouse would
const country = Array.from({ length: ROWS }, () => countries[Math.floor(rand() * 5)]);
country.sort();
const revenue = Float64Array.from({ length: ROWS }, () => Math.round(rand() * 10000) / 100);

// Query: SELECT sum(revenue) FROM sales WHERE country = 'India'
let sum = 0;
for (let i = 0; i < ROWS; i++) if (country[i] === "India") sum += revenue[i];

const rowStoreBytes = ROWS * COLS * BYTES;          // must read whole rows
const columnStoreBytes = ROWS * 2 * BYTES;          // reads 2 of 8 columns

// Dictionary + run-length encoding of the sorted country column
const dict = [...new Set(country)];
const runs = [];
for (const c of country) {
  const code = dict.indexOf(c);
  const last = runs[runs.length - 1];
  if (last && last.code === code) last.count++;
  else runs.push({ code, count: 1 });
}
const rleBytes = runs.length * (1 + 4);             // 1-byte code + 4-byte run length

console.log("sum for India:", sum.toFixed(2));
console.log("row store reads   :", (rowStoreBytes / 1e6).toFixed(1), "MB");
console.log("column store reads:", (columnStoreBytes / 1e6).toFixed(1), "MB");
console.log("country column raw:", (ROWS * BYTES / 1e6).toFixed(1), "MB");
console.log("country column RLE:", rleBytes, "bytes in", runs.length, "runs");
```

```text
sum for India: 10099212.12
row store reads   : 64.0 MB
column store reads: 16.0 MB
country column raw: 8.0 MB
country column RLE: 25 bytes in 5 runs
```

Two effects stack up. Reading 2 of 8 columns cuts I/O by 4×. Real tables have 50–200 columns,
so the saving is often 20–50×. Then compression shrinks what is left: a sorted column of five
repeated values collapses from 8 MB to 25 bytes.

### Compression tricks column stores use

Values in one column have the same type and often repeat, so they compress far better than
mixed rows. Typical encodings:

| Encoding | Idea | Great for |
|---|---|---|
| Dictionary | Store each distinct value once; the column holds small integer codes | Low-cardinality text: country, status |
| Run-length (RLE) | Store "value × count" | Sorted or clustered columns |
| Delta | Store differences between neighbours | Timestamps, increasing ids |
| Bit-packing | Use only the bits needed (values 0–100 fit in 7 bits) | Small integers, dictionary codes |
| General codecs | LZ4, ZSTD on top of the above | Everything else |

Real-world ratios of 5–10× are common for event data, and 20× or more for very repetitive
columns. Less data on disk means less data to read, which is the main speed win.

:::concept Vectorized execution and late materialization
PostgreSQL's executor processes **one row at a time**: each operator calls the one below it
for the next tuple (the Volcano model). Column engines process **vectors** of 1,000–65,000
values at once: "compare these 2,048 country codes to 3, produce a bitmask; sum the revenues
where the bit is set". Tight loops over arrays use CPU caches well and let the compiler use
SIMD instructions that handle 4–16 values per instruction. DuckDB and ClickHouse are built
this way.

**Late materialization** means the engine keeps working with column vectors and row
positions for as long as possible, and only stitches full rows together at the end, for the
few rows that survive the filters.
:::

### Skipping data: zone maps and sparse indexes

Column stores rarely use B-trees. Instead they keep **min/max statistics per block** (often
called zone maps). If a block's `ordered_at` range is January to March and you ask for
November, the block is skipped without being read. This works best when data is sorted on
the filter column, which is why choosing the sort key (ClickHouse `ORDER BY`, Redshift sort
key, BigQuery clustering, Snowflake clustering key) matters so much. ClickHouse keeps one
sparse index entry per **granule** of 8,192 rows instead of one entry per row. PostgreSQL's
BRIN index (Volume 3, chapter 4) is the same idea inside a row store.

:::warning Column stores are bad at the OLTP job
Updating one row means rewriting parts of many column files. Most column stores turn updates
and deletes into background merges or "delete markers", and they want inserts in **batches**
(thousands of rows, not one at a time). ClickHouse recommends inserting at least ~1,000 rows
per insert, or using async inserts. Looking up one row by id is also slower than in a B-tree.
Use them for analytics, not as the app database.
:::

## Dimensional Modeling: Star and Snowflake Schemas

:::eli10 A receipt and the address book
Each receipt says "customer 7 bought product 3 on 9 March, 2 units, 178 dollars". That line is
a **fact**: something that happened, with numbers you can add up. To understand it, you look
up customer 7 in the address book and product 3 in the catalogue. Those books are
**dimensions**: the who, what, where and when you use to slice the numbers.
:::

Volume 2 taught normalization for OLTP: no duplicated data, many small tables. Analytics
flips the priority to **easy and fast reading**. Ralph Kimball's dimensional modeling is the
classic approach:

- **Fact table**: one row per business event at a chosen **grain** ("one row per order
  line"). It holds foreign keys to dimensions and numeric **measures** (quantity, revenue).
  Fact tables are long and narrow, often billions of rows.
- **Dimension tables**: descriptive attributes used to filter and group (product name,
  category, department; customer city, country; date, month, quarter, weekday). They are short
  and wide, and intentionally denormalized: the category name is copied onto every product.
- **Star schema**: one fact table in the middle, dimensions around it, one join per dimension.
- **Snowflake schema**: dimensions are normalized further (product → category → department
  as separate tables). It saves a little space but adds joins, so most teams prefer stars.

```mermaid
erDiagram
  FACT_SALES }o--|| DIM_DATE : "on"
  FACT_SALES }o--|| DIM_PRODUCT : "of"
  FACT_SALES }o--|| DIM_CUSTOMER : "by"
  FACT_SALES {
    date date_key FK
    int product_key FK
    int customer_key FK
    int order_id
    int quantity
    numeric revenue
  }
  DIM_DATE {
    date date_key PK
    int quarter
    text month
    bool is_weekend
  }
  DIM_PRODUCT {
    int product_key PK
    text product
    text category
    text department
  }
  DIM_CUSTOMER {
    int customer_key PK
    text city
    text country
  }
```

### Building a star schema from the shop data

The block below builds a small warehouse in a `dw` schema. The date dimension has one row per
day of 2025. The product dimension flattens the category tree so each product carries both its
category and its top-level department (a recursive CTE walks up the tree). The fact table has
one row per order line, excluding cancelled orders.

```sql
CREATE SCHEMA dw;

CREATE TABLE dw.dim_date AS
SELECT d::date                         AS date_key,
       extract(year FROM d)::int       AS year,
       extract(quarter FROM d)::int    AS quarter,
       to_char(d, 'YYYY-MM')           AS month,
       to_char(d, 'Dy')                AS weekday,
       extract(isodow FROM d) IN (6,7) AS is_weekend
FROM generate_series('2025-01-01'::date, '2025-12-31', '1 day') AS d;

CREATE TABLE dw.dim_product AS
SELECT p.id AS product_key, p.name AS product,
       coalesce(c.name, 'Uncategorized') AS category,
       coalesce(top.name, c.name, 'Uncategorized') AS department
FROM products p
LEFT JOIN categories c ON c.id = p.category_id
LEFT JOIN LATERAL (
  WITH RECURSIVE up AS (
    SELECT id, name, parent_id FROM categories WHERE id = c.id
    UNION ALL
    SELECT k.id, k.name, k.parent_id FROM categories k JOIN up ON k.id = up.parent_id)
  SELECT name FROM up WHERE parent_id IS NULL) top ON true;

CREATE TABLE dw.dim_customer AS
SELECT id AS customer_key, name, coalesce(city, 'Unknown') AS city, country
FROM customers;

CREATE TABLE dw.fact_sales AS
SELECT o.ordered_at::date AS date_key, oi.product_id AS product_key,
       o.customer_id AS customer_key, o.id AS order_id,
       oi.quantity, oi.quantity * oi.unit_price AS revenue
FROM orders o JOIN order_items oi ON oi.order_id = o.id
WHERE o.status <> 'cancelled';

SELECT (SELECT count(*) FROM dw.dim_date) AS dates,
       (SELECT count(*) FROM dw.dim_product) AS products,
       (SELECT count(*) FROM dw.dim_customer) AS customers,
       (SELECT count(*) FROM dw.fact_sales) AS sales_rows;
```

```text
 dates | products | customers | sales_rows
-------+----------+-----------+------------
   365 |       20 |        12 |         40
(1 row)
```

Now the payoff. Business questions become "join the fact to the dimensions you need, filter,
group". `ROLLUP` (Volume 2, chapter 3) adds subtotal rows: per quarter and department, per
quarter, and a grand total:

```sql
CREATE SCHEMA dw;
CREATE TABLE dw.dim_date AS
SELECT d::date AS date_key, extract(quarter FROM d)::int AS quarter
FROM generate_series('2025-01-01'::date, '2025-12-31', '1 day') AS d;
CREATE TABLE dw.dim_product AS
SELECT p.id AS product_key, coalesce(parent.name, c.name, 'Uncategorized') AS department
FROM products p
LEFT JOIN categories c ON c.id = p.category_id
LEFT JOIN categories mid ON mid.id = c.parent_id
LEFT JOIN categories parent ON parent.id = coalesce(mid.parent_id, c.parent_id);
CREATE TABLE dw.fact_sales AS
SELECT o.ordered_at::date AS date_key, oi.product_id AS product_key,
       oi.quantity * oi.unit_price AS revenue
FROM orders o JOIN order_items oi ON oi.order_id = o.id
WHERE o.status <> 'cancelled';

SELECT d.quarter, p.department, sum(f.revenue) AS revenue
FROM dw.fact_sales f
JOIN dw.dim_date d ON d.date_key = f.date_key
JOIN dw.dim_product p ON p.product_key = f.product_key
GROUP BY ROLLUP (d.quarter, p.department)
ORDER BY d.quarter NULLS LAST, p.department NULLS LAST;
```

```text
 quarter |   department   | revenue
---------+----------------+----------
       1 | Books          |   122.47
       1 | Electronics    |  5382.44
       1 | Home & Kitchen |   169.00
       1 |                |  5673.91
       2 | Books          |   217.48
       2 | Electronics    |  1404.98
       2 |                |  1622.46
       3 | Books          |   187.98
       3 | Electronics    |  2317.00
       3 | Home & Kitchen |   253.00
       3 |                |  2757.98
       4 | Books          |    46.50
       4 | Electronics    |  1434.44
       4 |                |  1480.94
         |                | 11535.29
(15 rows)
```

The block rebuilds a slimmer version of the warehouse (each runnable block starts from a fresh
database) and finds the department with fixed joins instead of recursion, which works because
the shop tree is at most three levels deep. Rows with an empty department are quarter
subtotals; the last row is the grand total for the year.

### Facts, grain and dimension rules that experts follow

- **Declare the grain first.** "One row per order line" decides everything else. Mixing grains
  (order-level shipping fees on line-level rows) is the most common cause of double counting.
- **Additive, semi-additive, non-additive.** Revenue adds up across every dimension.
  An account balance or stock level is **semi-additive**: you can sum it across products but
  not across days (take the last value per day instead). Ratios such as margin percentage are
  **non-additive**: store the parts (revenue, cost) and divide at query time.
- **Surrogate keys.** Real warehouses give dimension rows their own keys (`product_key`)
  instead of reusing the app's ids, so a product can have several historical versions.
  The example reuses ids to stay short.
- **Slowly changing dimensions (SCD).** When a customer moves from Austin to Dublin, Type 1
  overwrites the city (history lost); Type 2 adds a new dimension row with `valid_from` and
  `valid_to` so old sales stay in Austin. Volume 2, chapter 8 shows the SQL.
- **Conformed dimensions.** Share one `dim_date` and one `dim_customer` across all fact
  tables (sales, returns, support tickets), so numbers from different teams line up.
- **A date dimension is always worth it.** Holidays, fiscal quarters and weekdays become a
  simple join instead of scattered date math in every report.

:::tip One Big Table in column stores
Column stores make joins comparatively expensive and wide tables cheap (unused columns cost
nothing to scan). Many teams therefore publish a final "one big table" (OBT) per subject,
with dimension attributes copied onto every fact row, built from the star schema by a
transformation job. Keep the star as the source of truth and the OBT as a fast serving layer.
:::

## Pre-Aggregation: Rollups, Cubes and Materialized Views

:::eli10 Keeping a running tally
Instead of counting every receipt each time someone asks "how many cables did we sell
today?", the shopkeeper keeps a tally sheet and adds a mark with each sale. Answering takes
one glance. The trick is to update the tally at the moment of the sale.
:::

Even a fast column store gets slow on trillions of rows. The standard trick is to compute
summaries ahead of time at a coarser grain (per day per product instead of per order line).
A dashboard over a 50-row summary loads in milliseconds.

### GROUPING SETS and CUBE

`GROUPING SETS` computes several group-bys in one pass. `CUBE (a, b)` produces every
combination, which is the "OLAP cube" idea in one line. `GROUPING()` tells you which columns
were rolled up, so you can label subtotal rows:

```sql
SELECT CASE WHEN grouping(c.country) = 1 THEN 'ALL' ELSE c.country END AS country,
       CASE WHEN grouping(o.status) = 1 THEN 'ALL' ELSE o.status END AS status,
       count(*) AS orders
FROM orders o JOIN customers c ON c.id = o.customer_id
WHERE c.country IN ('India', 'USA')
GROUP BY CUBE (c.country, o.status)
ORDER BY grouping(c.country), country, grouping(o.status), status;
```

```text
 country |  status   | orders
---------+-----------+--------
 India   | delivered |      5
 India   | paid      |      1
 India   | shipped   |      2
 India   | ALL       |      8
 USA     | cancelled |      1
 USA     | delivered |      3
 USA     | paid      |      2
 USA     | ALL       |      6
 ALL     | cancelled |      1
 ALL     | delivered |      8
 ALL     | paid      |      3
 ALL     | shipped   |      2
 ALL     | ALL       |     14
(13 rows)
```

### A rollup table maintained on insert

ClickHouse's **materialized views** work like insert triggers: every block inserted into a
source table is transformed and appended into a target table, where a `SummingMergeTree` or
`AggregatingMergeTree` engine merges rows with the same key in the background. You can model
the same behaviour in PostgreSQL with a trigger and an upsert that adds to a daily total:

```sql
CREATE TABLE sales_daily (
  day      date,
  product_id int,
  units    bigint  NOT NULL,
  revenue  numeric NOT NULL,
  PRIMARY KEY (day, product_id)
);

CREATE FUNCTION roll_up_item() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO sales_daily AS s (day, product_id, units, revenue)
  SELECT o.ordered_at::date, NEW.product_id, NEW.quantity, NEW.quantity * NEW.unit_price
  FROM orders o WHERE o.id = NEW.order_id
  ON CONFLICT (day, product_id) DO UPDATE
    SET units = s.units + EXCLUDED.units, revenue = s.revenue + EXCLUDED.revenue;
  RETURN NEW;
END $$;

CREATE TRIGGER order_items_rollup AFTER INSERT ON order_items
FOR EACH ROW EXECUTE FUNCTION roll_up_item();

-- Backfill once from history, then new rows flow in automatically
INSERT INTO sales_daily
SELECT o.ordered_at::date, oi.product_id, sum(oi.quantity), sum(oi.quantity * oi.unit_price)
FROM orders o JOIN order_items oi ON oi.order_id = o.id
GROUP BY 1, 2;

INSERT INTO orders (customer_id, status, ordered_at)
VALUES (3, 'paid', '2025-11-28 18:00+00');
INSERT INTO order_items (order_id, product_id, quantity, unit_price)
VALUES (29, 5, 4, 12.99);

SELECT day, product_id, units, revenue FROM sales_daily
WHERE day = '2025-11-28' ORDER BY product_id;
```

```text
    day     | product_id | units | revenue
------------+------------+-------+---------
 2025-11-28 |          5 |     8 |  103.92
 2025-11-28 |          6 |     1 |   24.50
(2 rows)
```

Order 28 already had 4 USB-C cables on 28 November; the new order added 4 more, and the
trigger merged them into one row with 8 units. This example counts every ordered unit,
including cancelled orders; a real rollup would also handle status changes.

:::warning Trigger rollups on a busy OLTP table
Every insert now also updates a hot summary row. Many concurrent orders for the same product
on the same day queue up on that row's lock. That is fine for the shop, not for 5,000 orders
per second. Options: append to a "delta" table and fold it in every minute, use a materialized
view refreshed on a schedule, or move the rollup into the analytics store where merges happen
in the background.
:::

### Materialized views in PostgreSQL

A PostgreSQL materialized view (Volume 2, chapter 4) stores a query's result and recomputes
it on `REFRESH MATERIALIZED VIEW`. It is the simplest pre-aggregation: no triggers, but the
data is only as fresh as the last refresh. With a unique index, `REFRESH ... CONCURRENTLY`
lets readers keep reading during the refresh:

```sql
CREATE MATERIALIZED VIEW monthly_revenue AS
SELECT date_trunc('month', o.ordered_at)::date AS month,
       sum(oi.quantity * oi.unit_price) AS revenue,
       count(DISTINCT o.id) AS orders
FROM orders o JOIN order_items oi ON oi.order_id = o.id
WHERE o.status <> 'cancelled'
GROUP BY 1;
CREATE UNIQUE INDEX ON monthly_revenue (month);

REFRESH MATERIALIZED VIEW CONCURRENTLY monthly_revenue;
SELECT month, revenue, orders FROM monthly_revenue
WHERE month >= '2025-09-01' ORDER BY month;
```

```text
   month    | revenue | orders
------------+---------+--------
 2025-09-01 |  153.00 |      2
 2025-10-01 |  166.48 |      2
 2025-11-01 | 1314.46 |      3
(3 rows)
```

| Approach | Freshness | Write cost | Good for |
|---|---|---|---|
| Query raw facts every time | Live | None | Small data, ad-hoc analysis |
| Materialized view + scheduled refresh | Minutes to hours old | Full recompute | Dashboards on PostgreSQL |
| Trigger or insert-time rollup | Live | Extra work per insert | Counters, low write rates |
| Analytics engine with incremental aggregates | Seconds | Background merges | High-volume event data |

## The Analytics Engines

:::eli10 Different kitchens for different meals
A home kitchen, a pizza oven and a factory bakery all make food. You would not run a bakery
from a home kitchen or bake one cake in a factory. Analytics databases are similar: some run
on your laptop, some are giant shared services you rent by the minute.
:::

All of these are column stores with vectorized execution. They differ in where they run, how
you pay, and how fresh the data can be.

| Engine | What it is | Pricing model | Sweet spot |
|---|---|---|---|
| **ClickHouse** | Open-source column database (self-host or ClickHouse Cloud) | Servers you run, or cloud compute + storage | Real-time analytics on event streams, sub-second dashboards |
| **BigQuery** | Google's serverless warehouse | Per TiB scanned (on-demand) or reserved slots | Zero-ops SQL over huge datasets on Google Cloud |
| **Snowflake** | Cloud warehouse, storage separate from compute | Credits per second of warehouse time + storage | Enterprise BI, data sharing, many teams |
| **Amazon Redshift** | AWS warehouse (provisioned RA3 or Serverless) | Node hours or RPU hours | AWS-centric BI with S3 and Glue |
| **DuckDB** | In-process analytics engine, like SQLite for OLAP | Free (MotherDuck for a hosted version) | Laptops, notebooks, CI jobs, querying Parquet directly |

### ClickHouse

ClickHouse stores tables in the **MergeTree** family of engines. Inserts create immutable
"parts", sorted by the table's `ORDER BY` key, and background merges combine parts. The
sparse primary index plus per-column compression lets one server scan billions of rows per
second for simple aggregations.

```clickhouse
CREATE TABLE events
(
    event_time  DateTime64(3),
    user_id     UInt64,
    event_type  LowCardinality(String),
    country     LowCardinality(String),
    revenue     Decimal(10, 2)
)
ENGINE = MergeTree
PARTITION BY toYYYYMM(event_time)
ORDER BY (event_type, country, event_time)
TTL event_time + INTERVAL 13 MONTH;

-- Incremental rollup: every insert into events also feeds events_daily
CREATE MATERIALIZED VIEW events_daily_mv TO events_daily AS
SELECT toDate(event_time) AS day, event_type, count() AS events, sum(revenue) AS revenue
FROM events GROUP BY day, event_type;
```

Things to know: `LowCardinality` is dictionary encoding; `ORDER BY` is the most important
performance decision (put low-cardinality filter columns first); `ReplacingMergeTree`
deduplicates by key during merges (eventually, so add `FINAL` or `argMax` when you need exact
answers); updates and deletes are heavier operations than in PostgreSQL. Similar real-time
engines include **Apache Druid**, **Apache Pinot** and **StarRocks**.

### BigQuery

BigQuery is fully serverless: no clusters to size. You load data or point it at files in
Cloud Storage, and Google runs your query on thousands of workers (the Dremel engine) over a
columnar format. On-demand pricing charges by bytes scanned (about 6.25 USD per TiB in US
regions at the time of writing; check current prices), so the habits that matter are:
select only the columns you need, **partition** tables by date, **cluster** them by common
filters, and set a maximum-bytes-billed limit on queries.

```bigquery
CREATE TABLE shop.events
PARTITION BY DATE(event_time)
CLUSTER BY event_type, country
AS SELECT * FROM shop.raw_events;

-- Scans only one day's partition and two columns
SELECT country, SUM(revenue) FROM shop.events
WHERE DATE(event_time) = '2025-11-28' AND event_type = 'purchase'
GROUP BY country;
```

### Snowflake

Snowflake separates **storage** (compressed **micro-partitions** of roughly 50–500 MB
uncompressed, in cloud object storage) from **compute** (virtual warehouses sized XS to 6XL
that start in seconds and suspend when idle). Different teams get different warehouses over
the same data, so a heavy data-science job does not slow the finance dashboard. Extras that
teams rely on: Time Travel (query a table as of an earlier time), zero-copy clones for test
environments, secure data sharing between accounts, and support for Iceberg tables.

### Amazon Redshift

Redshift is a massively parallel processing (MPP) warehouse that grew from PostgreSQL 8.0's
SQL dialect (it is not PostgreSQL inside today). Data is spread across nodes by a
**distribution style** (KEY, EVEN, ALL or AUTO) and sorted by **sort keys**. RA3 nodes keep
hot data on local SSD and the rest in S3-backed managed storage; Redshift Serverless bills by
usage. Redshift Spectrum queries files in S3 directly.

### DuckDB

DuckDB runs **inside your process**: a Node, Python or command-line program, no server.
It is a vectorized column engine that reads CSV, JSON, Parquet and Iceberg directly, so it is
perfect for "I have 20 GB of Parquet files and a laptop". It also embeds in PostgreSQL through
the `pg_duckdb` extension and runs in the browser through WebAssembly.

```bash
# Query Parquet files on disk without loading them anywhere
duckdb -c "SELECT country, sum(revenue) AS revenue
           FROM 'events/2025-*.parquet'
           GROUP BY country ORDER BY revenue DESC LIMIT 5"
```

:::tip Start small
Most companies do not need a warehouse on day one. A good progression: PostgreSQL reports →
a read replica plus materialized views → DuckDB over nightly Parquet exports → a managed
warehouse (or ClickHouse) once data reaches hundreds of GB or many people run queries.
:::

## Data Lakes and Lakehouses

:::eli10 A warehouse vs a big storage room
A warehouse has shelves, labels and a manager who checks everything that comes in. A storage
room is cheaper and takes anything, but after a year nobody can find anything. A lakehouse is
a storage room with a good catalogue and rules, so you get the cheap space and the order.
:::

A **data lake** stores raw files (JSON, CSV, Parquet) in cheap object storage such as Amazon
S3, Google Cloud Storage or Azure Blob, at around 20–25 USD per TB per month. Any engine can
read the files. Without structure, lakes turn into "data swamps": nobody knows which files
are current, there are no transactions, and schema changes break readers.

**Apache Parquet** is the standard column file format. A Parquet file is split into **row
groups** (often 64–128 MB), each row group stores **column chunks**, and every chunk keeps
min/max statistics, so engines can skip row groups that cannot match a filter.

A **table format** turns a pile of Parquet files into a real table with transactions.
**Apache Iceberg** is the most widely adopted (Delta Lake and Apache Hudi are the others).
Iceberg keeps metadata files that list exactly which data files belong to each **snapshot**:

```mermaid
flowchart TD
  C["Catalog: table name to metadata"] --> M["Metadata: schema, partitions, snapshots"]
  M --> L["Manifest list for snapshot 42"]
  L --> F1["Manifest A: list of data files with stats"]
  L --> F2["Manifest B: list of data files with stats"]
  F1 --> P1["Parquet data files"]
  F2 --> P2["Parquet data files"]
```

A commit writes new files and then atomically swaps the catalog pointer to a new metadata
file. That gives you ACID commits, **time travel** (query snapshot 41), schema evolution
(add or rename columns safely), hidden partitioning (partition by `day(event_time)` without
a separate column), and the same table readable by Spark, Trino, Flink, DuckDB, Snowflake,
BigQuery, Redshift and ClickHouse. Catalogs include the Iceberg REST catalog, Apache Polaris,
AWS Glue, Unity Catalog and Amazon S3 Tables. A **lakehouse** is exactly this combination:
lake storage plus a table format plus engines.

## Getting Data In: ETL, ELT and Change Data Capture

:::eli10 Copying homework without bothering the teacher
You want a copy of the class notes. You could ask the teacher to read everything aloud every
evening (slow and annoying). Better: sit next to the teacher and copy each new line as it is
written. Change data capture is "copy each new line as it is written".
:::

- **ETL** (extract, transform, load): transform data in a separate tool before loading it
  into the warehouse. Common when warehouses were expensive.
- **ELT** (extract, load, transform): load raw data first, then transform it inside the
  warehouse with SQL. This is the modern default because warehouse compute is elastic and the
  raw data stays available for re-processing.

### Change data capture with Debezium

Copying tables with `SELECT * WHERE updated_at > :last_run` every hour misses deletes, misses
rows whose `updated_at` was not set, and hammers the database. **Change data capture (CDC)**
reads the database's own change log instead. For PostgreSQL that is the WAL through
**logical decoding**: you create a publication and a replication slot, and a connector
receives every committed INSERT, UPDATE and DELETE in commit order.

**Debezium** is the standard open-source CDC platform. It runs as a Kafka Connect source
connector (or as Debezium Server for other targets) and publishes one change event per row
change to a Kafka topic per table:

```mermaid
flowchart LR
  PG["PostgreSQL primary"] -->|"WAL, logical decoding"| DBZ["Debezium connector"]
  DBZ -->|"change events"| K["Kafka topics per table"]
  K --> SINK["Sink: ClickHouse, Snowflake, S3 Iceberg"]
  K --> OTHER["Other consumers: search index, cache"]
  SINK --> DBT["dbt models: staging, marts"]
  DBT --> BI["Dashboards"]
```

```json
{
  "op": "u",
  "source": { "table": "orders", "lsn": 24023128, "ts_ms": 1764350000000 },
  "before": { "id": 28, "status": "pending" },
  "after":  { "id": 28, "status": "paid" }
}
```

```pgsql
-- On the source PostgreSQL (needs wal_level = logical and a real server)
CREATE PUBLICATION analytics_pub FOR TABLE orders, order_items, customers;
SELECT pg_create_logical_replication_slot('debezium_shop', 'pgoutput');

-- Watch out: an abandoned slot keeps WAL forever. Monitor retained WAL:
SELECT slot_name, active,
       pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn)) AS retained
FROM pg_replication_slots;
```

:::warning Replication slots can fill your disk
A logical replication slot makes PostgreSQL keep WAL until the consumer confirms it. If
Debezium is down for a weekend on a busy database, WAL piles up until the disk is full and
the primary stops. Alert on retained WAL size, and set `max_slot_wal_keep_size` (PostgreSQL
13+) to cap it, accepting that the slot is invalidated and needs a fresh snapshot if the cap
is hit. PostgreSQL 17+ can also keep logical slots in sync with a physical standby, so CDC
survives a failover.
:::

### Incremental transforms (the dbt way)

**dbt** lets you write each transformation as a `SELECT` in a file. dbt turns them into tables
or views in dependency order (`{{ ref('stg_orders') }}`), runs tests (unique, not null,
relationships), and supports **incremental models** that only process new rows. The core idea
of an incremental model is a watermark. Here it is in plain PostgreSQL: raw JSON events land
untouched, then a transform loads only rows newer than the last processed id:

```sql
-- 1. Landing table: raw events loaded as-is (the "L" before the "T")
CREATE TABLE raw_events (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  payload   jsonb NOT NULL
);
INSERT INTO raw_events (payload) VALUES
  ('{"type":"page_view","user":1,"path":"/","ts":"2025-11-01T10:00:00Z"}'),
  ('{"type":"page_view","user":2,"path":"/p/3","ts":"2025-11-01T10:05:00Z"}'),
  ('{"type":"add_to_cart","user":2,"product":3,"ts":"2025-11-01T10:06:00Z"}'),
  ('{"type":"page_view","user":1,"path":"/p/3","ts":"2025-11-02T09:00:00Z"}');

-- 2. Model table + watermark (how far we have transformed)
CREATE TABLE fct_page_views (
  event_id bigint PRIMARY KEY, user_id int, path text, viewed_at timestamptz);
CREATE TABLE etl_watermark (model text PRIMARY KEY, last_id bigint NOT NULL);
INSERT INTO etl_watermark VALUES ('fct_page_views', 0);

-- 3. Incremental transform: only rows newer than the watermark
WITH batch AS (
  INSERT INTO fct_page_views
  SELECT id, (payload->>'user')::int, payload->>'path', (payload->>'ts')::timestamptz
  FROM raw_events
  WHERE id > (SELECT last_id FROM etl_watermark WHERE model = 'fct_page_views')
    AND payload->>'type' = 'page_view'
  ON CONFLICT (event_id) DO NOTHING
  RETURNING event_id)
UPDATE etl_watermark
SET last_id = (SELECT max(id) FROM raw_events)
WHERE model = 'fct_page_views'
RETURNING last_id, (SELECT count(*) FROM batch) AS rows_loaded;

SELECT path, count(*) AS views, count(DISTINCT user_id) AS users
FROM fct_page_views GROUP BY path ORDER BY views DESC;
```

```text
 last_id | rows_loaded
---------+-------------
       4 |           3
(1 row)

 path | views | users
------+-------+-------
 /p/3 |     2 |     2
 /    |     1 |     1
(2 rows)
```

Running step 3 again loads nothing, because the watermark moved to 4. `ON CONFLICT DO
NOTHING` makes a retried batch harmless, which is the same idempotency idea you will meet
with message consumers in chapter 10.

:::warning Identity watermarks and concurrent writers
Identity values are handed out when a row is inserted, not when its transaction commits. If
transaction A takes id 101 and commits after transaction B commits id 102, a run between the
two commits sets the watermark to 102 and skips 101 forever. Fixes: re-scan a safety margin
(`id > last_id - 1000`) with idempotent inserts, use a commit-ordered source (CDC), or only
process rows older than a few minutes.
:::

### Lambda, Kappa and "streaming warehouses"

Older designs ran a **lambda architecture**: a batch pipeline for correct historical numbers
plus a separate streaming pipeline for recent numbers, merged at query time. Two code paths
for the same logic drift apart. The **kappa architecture** uses one streaming path (Kafka plus
a stream processor such as Apache Flink) and replays the log when logic changes. Today many
teams simply stream CDC events into ClickHouse, Pinot or an Iceberg table every few seconds
and run SQL on top, getting near-real-time numbers from a single path.

## Keeping Analytics Off the Production Database

A summary of the options, from cheapest to most capable:

| Option | Freshness | Effort | Watch out for |
|---|---|---|---|
| Read replica for reports | Seconds | Low | Replica conflicts, same row-store limits |
| Nightly `pg_dump` or `COPY` to Parquet + DuckDB | 1 day | Low | Stale data, full re-copies |
| Managed connector (Fivetran, Airbyte, cloud DMS) | Minutes | Low to medium | Cost per row, schema change handling |
| Debezium CDC → Kafka → warehouse | Seconds | High | Slot monitoring, Kafka operations |
| Native zero-ETL features (for example Aurora to Redshift) | Seconds | Low | Lock-in, feature limits |

Rules that hold everywhere:

1. **Never point a BI tool at the primary** with a superuser account. Give analytics a
   read-only role on a replica or the warehouse, with `statement_timeout`.
2. **Model once, in the warehouse.** Business definitions ("active customer", "net revenue")
   live in version-controlled transformations (dbt), not in 40 dashboards.
3. **Test the data.** Row counts per day, uniqueness of keys, sums that match the source.
   Silent pipeline breaks are worse than loud ones.
4. **Respect privacy.** Copying production data copies personal data. Mask or drop columns
   such as email at the extract step, and apply retention rules to the lake too.

:::note Hybrid databases (HTAP)
Some systems try to do both jobs in one product: TiDB pairs a row store with a columnar
replica (TiFlash), SingleStore mixes rowstore and columnstore tables, and PostgreSQL
extensions such as pg_duckdb or columnar table access methods add column storage to
PostgreSQL. They reduce pipeline work but rarely match a dedicated warehouse at large scale.
They are worth a look when "seconds-fresh analytics without a pipeline" is the main need.
:::

## Practice

:::question Q1. Why does a column store read less data than a row store for `SELECT avg(price) FROM sales`?
**Answer:** A row store must read whole rows (every column) to get the price values. A column
store reads only the price column's blocks, and those blocks compress well because they hold
one type of value. With 40 columns, it reads roughly 1/40 of the bytes before compression.
:::

:::question Q2. Name the fact table and two dimensions in this request: "units sold per store per week".
**Answer:** The fact table is sales (grain: one row per sale line or per product per store per
day) with the measure "units". The dimensions are store and date (week is an attribute of the
date dimension). Product is likely a third dimension for filtering.
:::

:::question Q3. A stock level table has one row per product per day. Can you SUM stock across days?
**Answer:** No. Stock is semi-additive: summing across products on one day is meaningful
(total stock today), but summing across days counts the same items many times. Across time
use the last value of the period, or an average.
:::

:::question Q4. What does this query return, and how many rows?
```sql
SELECT o.status, count(*) AS orders
FROM orders o
GROUP BY ROLLUP (o.status)
ORDER BY o.status NULLS LAST;
```

**Answer:** One row per status with its order count, plus a final grand-total row where
status is NULL, so 6 rows:

```text
  status   | orders
-----------+--------
 cancelled |      2
 delivered |     17
 paid      |      3
 pending   |      3
 shipped   |      3
           |     28
(6 rows)
```
:::

:::question Q5. Why is a long-running report on the primary PostgreSQL bad for the whole database, even if it uses little CPU?
**Answer:** It holds an old snapshot open for its whole runtime. VACUUM cannot remove dead
tuples newer than the oldest open snapshot, so tables and indexes bloat everywhere while it
runs. It also pushes hot OLTP pages out of the buffer cache.
:::

:::question Q6. What problem does Apache Iceberg solve on top of Parquet files in S3?
**Answer:** Plain files have no transactions, no single list of which files make up the
table, and no safe schema changes. Iceberg adds metadata (snapshots, manifests) and an atomic
catalog pointer, giving ACID commits, time travel, schema and partition evolution, and one
table that many engines can read and write consistently.
:::

:::question Q7. Why do warehouses prefer ELT over ETL today?
**Answer:** Warehouse compute is elastic and cheap enough to transform data with SQL after
loading. Keeping the raw data means you can fix a transformation bug and rebuild history, and
transformations live in version-controlled SQL (dbt) that analysts can read.
:::

:::question Q8. Your Debezium connector was stopped for three days and the primary's disk is filling up. Why?
**Answer:** The logical replication slot keeps every WAL segment the connector has not
confirmed. With the consumer stopped, WAL accumulates. Restart the consumer or drop the slot,
cap it with `max_slot_wal_keep_size`, and alert on retained WAL size.
:::

:::exercise Weekend vs weekday revenue
The marketing team wants to know whether weekends matter. Using a star schema built from the
shop data, show revenue and number of order lines for weekend days vs weekdays in 2025
(cancelled orders excluded).

**Solution**

```sql
CREATE TABLE dim_date AS
SELECT d::date AS date_key, extract(isodow FROM d) IN (6, 7) AS is_weekend
FROM generate_series('2025-01-01'::date, '2025-12-31', '1 day') AS d;

CREATE TABLE fact_sales AS
SELECT o.ordered_at::date AS date_key, oi.quantity * oi.unit_price AS revenue
FROM orders o JOIN order_items oi ON oi.order_id = o.id
WHERE o.status <> 'cancelled';

SELECT CASE WHEN d.is_weekend THEN 'weekend' ELSE 'weekday' END AS day_type,
       count(*) AS lines, sum(f.revenue) AS revenue
FROM fact_sales f JOIN dim_date d USING (date_key)
GROUP BY 1 ORDER BY 1;
```

```text
 day_type | lines | revenue
----------+-------+---------
 weekday  |    25 | 5633.87
 weekend  |    15 | 5901.42
(2 rows)
```

The date dimension turns "is this a weekend?" into a plain column. Adding holidays later
means updating one table instead of every report.
:::

:::exercise Country-by-department cube
The finance team wants a table of revenue by customer country and product department, with
subtotals per country, per department, and a grand total, in a single query.

**Solution**

```sql
SELECT coalesce(c.country, 'ALL') AS country,
       coalesce(coalesce(parent.name, cat.name), 'ALL') AS department,
       sum(oi.quantity * oi.unit_price) AS revenue
FROM orders o
JOIN customers c ON c.id = o.customer_id
JOIN order_items oi ON oi.order_id = o.id
JOIN products p ON p.id = oi.product_id
JOIN categories cat ON cat.id = p.category_id
LEFT JOIN categories mid ON mid.id = cat.parent_id
LEFT JOIN categories parent ON parent.id = coalesce(mid.parent_id, cat.parent_id)
WHERE o.status <> 'cancelled' AND c.country IN ('India', 'USA')
GROUP BY CUBE (c.country, coalesce(parent.name, cat.name))
ORDER BY grouping(c.country), 1, grouping(coalesce(parent.name, cat.name)), 2;
```

```text
 country |   department   | revenue
---------+----------------+---------
 India   | Books          |  117.96
 India   | Electronics    | 4393.95
 India   | Home & Kitchen |  169.00
 India   | ALL            | 4680.91
 USA     | Books          |  142.49
 USA     | Electronics    | 3709.50
 USA     | ALL            | 3851.99
 ALL     | Books          |  260.45
 ALL     | Electronics    | 8103.45
 ALL     | Home & Kitchen |  169.00
 ALL     | ALL            | 8532.90
(11 rows)
```

`CUBE` computes all four groupings (country + department, country only, department only,
nothing) in one pass. Using `coalesce(..., 'ALL')` to label subtotals works here because no
real value is NULL; when real NULLs are possible, use `grouping()` as in the earlier example.
:::

:::exercise Design a pipeline for an events dashboard
A product team logs 50 million click events per day (about 300 bytes each as JSON) and wants
a dashboard with numbers no more than one minute old, plus two years of history for ad-hoc
analysis. The app database is PostgreSQL. Sketch the pipeline, estimate storage, and choose
the stores.

**Solution**

Storage: 50 M × 300 B = 15 GB/day raw, about 5.5 TB/year, 11 TB for two years. Columnar
compression of 8–10× brings that to roughly 1.1–1.4 TB, which fits comfortably in
ClickHouse, BigQuery or Snowflake.

Design:

1. The app sends events to Kafka (not to PostgreSQL), about 580 events/second on average,
   with peaks perhaps 5× higher.
2. A ClickHouse table (`MergeTree`, `PARTITION BY toYYYYMM(event_time)`, `ORDER BY
   (event_type, event_time)`) consumes the topic through the Kafka engine or ClickPipes in
   batches every few seconds. A materialized view maintains per-minute rollups for the
   dashboard.
3. Business entities (orders, customers) arrive by Debezium CDC from PostgreSQL so dashboards
   can join clicks to purchases.
4. A daily job also writes Parquet into an Iceberg table on S3 for long-term, cheap history
   and data science, with a 13-month TTL in ClickHouse.

Trade-offs: Kafka and Debezium add operational work; a managed alternative is a cloud
warehouse with streaming ingestion. Freshness of one minute rules out nightly batch jobs.
:::

:::remember
- OLTP serves the app (many tiny queries); OLAP answers questions (few huge scans). Use the
  right store for each once data and traffic grow.
- Column storage reads only the needed columns and compresses them 5–10×; vectorized engines
  process batches of values with SIMD. That is why warehouses are fast at scans.
- Column stores dislike single-row updates and lookups. Insert in batches.
- Dimensional modeling: declare the grain, put measures in fact tables, descriptive
  attributes in denormalized dimension tables, and add a date dimension.
- Pre-aggregate with GROUPING SETS, ROLLUP, CUBE, materialized views or insert-time rollups.
- ClickHouse for real-time analytics, BigQuery and Snowflake for managed warehouses, Redshift
  on AWS, DuckDB on a laptop or in a job.
- Lakehouse = Parquet files in object storage + a table format (Iceberg) + a catalog + engines.
- Prefer ELT with CDC (Debezium) over polling queries; monitor replication slots.
:::
