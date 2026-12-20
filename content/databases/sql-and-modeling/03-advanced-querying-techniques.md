# Advanced Querying Techniques

:::goals
- Use `VALUES` lists as inline tables and `generate_series` to build grids, calendars and test data
- Write `LATERAL` joins for "top N per row" and per-row calculations, and `DISTINCT ON` for "latest one per group"
- Choose between semi-joins (`EXISTS`, `IN`) and anti-joins (`NOT EXISTS`, `LEFT JOIN … IS NULL`) and read how the planner runs them
- Pivot rows into columns with conditional aggregation and with `crosstab` from `tablefunc`
- Produce subtotals and grand totals in one query with `GROUPING SETS`, `ROLLUP`, `CUBE` and `GROUPING()`
- Solve gaps-and-islands, deduplication and "running state" problems
- Replace slow `OFFSET` pagination with keyset (seek) pagination and prove the difference with `EXPLAIN ANALYZE`
:::

This chapter is a toolbox. Each section is a technique that turns a "this needs a script in my
app" problem into a single SQL query. You already know joins, subqueries, CTEs (Chapter 1) and
window functions (Chapter 2); here we combine them.

## VALUES lists as inline tables

:::eli10 A sticky note table
Sometimes you need a tiny table for one question only, like a list of five status names with a
nice label each. Creating a real table for that is like building a bookshelf to hold one sticky
note. `VALUES` lets you write the sticky note right inside the query.
:::

`VALUES` produces rows from literals. Give it an alias and column names and you can join it like
any table:

```sql
SELECT o.status, s.label, count(*) AS orders
FROM orders o
JOIN (VALUES ('pending',   'Waiting for payment', 1),
             ('paid',      'Paid, not shipped',   2),
             ('shipped',   'On the way',          3),
             ('delivered', 'Delivered',           4),
             ('cancelled', 'Cancelled',           5)) AS s (status, label, sort_order)
  ON s.status = o.status
GROUP BY o.status, s.label, s.sort_order
ORDER BY s.sort_order;
```
```text
  status   |        label        | orders 
-----------+---------------------+--------
 pending   | Waiting for payment |      3
 paid      | Paid, not shipped   |      3
 shipped   | On the way          |      3
 delivered | Delivered           |     17
 cancelled | Cancelled           |      2
(5 rows)
```

`VALUES` is perfect for lookups that live in code (labels, sort orders, a list of ids an app
sends), for testing a query against hand-made rows, and for bulk updates:

```sql
UPDATE products AS p
SET price = v.new_price
FROM (VALUES (5, 11.99), (6, 22.00)) AS v (id, new_price)
WHERE p.id = v.id
RETURNING p.id, p.name, p.price;
```
```text
 id |      name      | price 
----+----------------+-------
  5 | USB-C Cable    | 11.99
  6 | Wireless Mouse | 22.00
(2 rows)
```

:::tip Types in VALUES
PostgreSQL infers each column's type from the first row. If that is ambiguous (for example a
NULL or a string that should be a date), cast it: `VALUES (date '2025-01-01', NULL::int)`.
:::

## generate_series tricks

`generate_series(start, stop [, step])` is a set-returning function: it returns many rows. It
works for integers, numerics and timestamps.

### Every month, even the empty ones

Chapter 1 built a calendar with a recursive CTE. `generate_series` is shorter. Combine it with a
`CROSS JOIN` to make a **grid**: every customer × every quarter, so a report shows zeros instead
of missing rows.

```sql
SELECT c.name,
       to_char(q, 'YYYY-"Q"Q') AS quarter,
       count(o.id)             AS orders
FROM customers c
CROSS JOIN generate_series(timestamptz '2025-01-01',
                           timestamptz '2025-10-01',
                           interval '3 months') AS q
LEFT JOIN orders o
  ON o.customer_id = c.id
 AND o.ordered_at >= q AND o.ordered_at < q + interval '3 months'
WHERE c.id IN (1, 9)
GROUP BY c.name, q
ORDER BY c.name, q;
```
```text
    name     | quarter | orders 
-------------+---------+--------
 Asha Patel  | 2025-Q1 |      2
 Asha Patel  | 2025-Q2 |      1
 Asha Patel  | 2025-Q3 |      0
 Asha Patel  | 2025-Q4 |      1
 Ivan Petrov | 2025-Q1 |      0
 Ivan Petrov | 2025-Q2 |      0
 Ivan Petrov | 2025-Q3 |      0
 Ivan Petrov | 2025-Q4 |      0
(8 rows)
```

Ivan Petrov (customer 9) has no orders, yet he still gets four rows of zeros. The pattern is
always: **generate the full set of buckets, then `LEFT JOIN` the facts onto it**.

### Test data in one statement

`generate_series` is also the fastest way to fill a table for experiments, which you will use
for performance work in Volume 3:

```sql
-- db: empty
CREATE TABLE measurements (
  id      integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sensor  text,
  reading numeric(5, 1),
  taken   timestamptz
);

INSERT INTO measurements (sensor, reading, taken)
SELECT 'sensor-' || (g % 3 + 1),
       round((20 + 5 * sin(g / 10.0))::numeric, 1),
       timestamptz '2025-01-01' + g * interval '1 hour'
FROM generate_series(1, 1000) AS g;

SELECT sensor, count(*), min(reading), max(reading)
FROM measurements
GROUP BY sensor
ORDER BY sensor;
```
```text
  sensor  | count | min  | max  
----------+-------+------+------
 sensor-1 |   333 | 15.0 | 25.0
 sensor-2 |   334 | 15.0 | 25.0
 sensor-3 |   333 | 15.0 | 25.0
(3 rows)
```

Use deterministic expressions (like `g % 3` and `sin(g)`) instead of `random()` when you want
the same data every run.

## LATERAL joins

:::eli10 A helper who visits each row
A normal join is like matching two finished lists side by side. A `LATERAL` join sends a helper
to **each row** of the left list with a little job: "for this customer, go and fetch their two
latest orders". The helper's job can use that row's values, which a normal subquery in `FROM`
is not allowed to do.
:::

A subquery in `FROM` normally cannot refer to tables listed before it. Add `LATERAL` and it can:
it runs once per left row, like a `forEach` in JavaScript, and its rows are joined to that row.

### Top N per row

The two most recent orders of each customer:

```sql
SELECT c.name, recent.id AS order_id, recent.ordered_at::date AS day
FROM customers c
CROSS JOIN LATERAL (
  SELECT o.id, o.ordered_at
  FROM orders o
  WHERE o.customer_id = c.id          -- uses the outer row!
  ORDER BY o.ordered_at DESC
  LIMIT 2
) AS recent
WHERE c.country = 'India'
ORDER BY c.name, recent.ordered_at DESC;
```
```text
    name     | order_id |    day     
-------------+----------+------------
 Asha Patel  |       24 | 2025-10-10
 Asha Patel  |       12 | 2025-05-03
 Fatima Khan |       20 | 2025-08-02
 Fatima Khan |        7 | 2025-03-01
 Kiran Rao   |       21 | 2025-08-19
 Kiran Rao   |       13 | 2025-05-10
(6 rows)
```

`CROSS JOIN LATERAL` drops customers for whom the subquery returns nothing (like an inner join).
To keep them, use `LEFT JOIN LATERAL (...) ON true`:

```sql
SELECT c.name, recent.id AS latest_order
FROM customers c
LEFT JOIN LATERAL (
  SELECT o.id FROM orders o
  WHERE o.customer_id = c.id
  ORDER BY o.ordered_at DESC
  LIMIT 1
) AS recent ON true
WHERE c.id IN (8, 9, 10);
```
```text
    name     | latest_order 
-------------+--------------
 Hana Sato   |           28
 Ivan Petrov |
 Julia Rossi |
(3 rows)
```

:::concept Why LATERAL can beat window functions for top-N
The window-function version of top-N (Chapter 2) ranks **every** order and then throws most
away. The `LATERAL` version, with an index on `orders (customer_id, ordered_at DESC)`, does one
tiny index lookup per customer and stops after `LIMIT` rows: a **nested loop** whose inner side
reads 2 index entries. When there are few groups with many rows each (100 customers, 10 million
orders), `LATERAL` wins by orders of magnitude. When you need nearly all rows anyway, the window
version's single sort is usually cheaper.
:::

### Per-row calculations you can reuse

`LATERAL` also lets you name an expression once and use it in `SELECT`, `WHERE` and `ORDER BY`,
instead of repeating a long formula:

```sql
SELECT p.name, p.price, calc.price_with_tax, calc.band
FROM products p
CROSS JOIN LATERAL (
  SELECT round(p.price * 1.20, 2) AS price_with_tax,
         CASE WHEN p.price >= 500 THEN 'premium'
              WHEN p.price >= 50  THEN 'mid'
              ELSE 'budget' END   AS band
) AS calc
WHERE calc.band = 'premium'
ORDER BY calc.price_with_tax DESC;
```
```text
     name      |  price  | price_with_tax |  band   
---------------+---------+----------------+---------
 Laptop Pro 14 | 1499.00 |        1798.80 | premium
 Laptop Air 13 |  999.00 |        1198.80 | premium
 Phone X       |  799.00 |         958.80 | premium
(3 rows)
```

Set-returning functions in `FROM` are implicitly lateral, so `FROM orders o,
generate_series(1, 3)` or `FROM t, unnest(t.tags)` can use earlier columns without writing the
keyword.

## DISTINCT ON: one row per group

PostgreSQL's `DISTINCT ON (expr)` keeps the **first row** of each group of equal `expr` values,
where "first" is decided by `ORDER BY`. It is the shortest answer to "the latest X per Y":

```sql
SELECT DISTINCT ON (customer_id)
       customer_id, id AS latest_order, ordered_at::date AS day, status
FROM orders
ORDER BY customer_id, ordered_at DESC
LIMIT 5;
```
```text
 customer_id | latest_order |    day     |  status   
-------------+--------------+------------+-----------
           1 |           24 | 2025-10-10 | paid
           2 |           19 | 2025-07-15 | delivered
           3 |           22 | 2025-09-05 | shipped
           4 |           26 | 2025-11-03 | pending
           5 |           23 | 2025-09-28 | paid
(5 rows)
```

Rules:

- The `ORDER BY` must **start with** the `DISTINCT ON` expressions, in the same order. The
  remaining `ORDER BY` columns pick which row wins.
- Without a deterministic tiebreaker the winner among ties is arbitrary; add `id DESC` if two
  rows could share the timestamp.
- To order the final result differently (say, by date), wrap it in a subquery and sort outside.

`DISTINCT ON` is PostgreSQL-only. The portable equivalent is `row_number()` in a CTE.

| Need | Best tool |
|---|---|
| Exactly 1 row per group | `DISTINCT ON` (short) or `row_number() = 1` (portable) |
| N rows per group, groups small | `row_number() <= N` |
| N rows per group, few groups, big indexed tables | `LATERAL … LIMIT N` |

## Semi-joins and anti-joins

:::eli10 The guest list
A **semi-join** answers "who on my class list has a library card?": you keep a child if at least
one card exists, and you list each child once even if they have three cards. An **anti-join**
answers "who has **no** library card?".
:::

These are not keywords; they are join *types* the planner uses for `EXISTS`, `IN`, `NOT EXISTS`
and friends. Volume 1 showed the syntax. Here is how to pick and what happens inside.

### Semi-join: customers who reviewed something

A plain `JOIN` repeats a customer once per review. `EXISTS` returns each customer once:

```sql
SELECT c.name
FROM customers c
WHERE EXISTS (SELECT 1 FROM reviews r WHERE r.customer_id = c.id)
ORDER BY c.name;
```
```text
     name      
---------------
 Asha Patel
 Ben Carter
 Chen Wei
 Diana Lopez
 Ethan Brown
 Fatima Khan
 George Miller
 Hana Sato
 Kiran Rao
 Liam O'Brien
(10 rows)
```

The planner turns that `EXISTS` into a **Semi Join** node: for each customer it stops looking at
reviews after the first match.

```sql
EXPLAIN (COSTS OFF)
SELECT c.name
FROM customers c
WHERE EXISTS (SELECT 1 FROM reviews r WHERE r.customer_id = c.id);
```
```text
             QUERY PLAN              
-------------------------------------
 Hash Right Semi Join
   Hash Cond: (r.customer_id = c.id)
   ->  Seq Scan on reviews r
   ->  Hash
         ->  Seq Scan on customers c
(5 rows)
```

`IN (SELECT …)` is planned the same way. `JOIN … ` plus `DISTINCT` gives the same rows but does
more work: it builds all the duplicate rows first, then removes them.

### Anti-join: products never ordered

```sql
SELECT p.id, p.name
FROM products p
WHERE NOT EXISTS (SELECT 1 FROM order_items oi WHERE oi.product_id = p.id)
ORDER BY p.id;
```
```text
 id |    name     
----+-------------
  4 | Phone Lite
 18 | Desk Lamp
 19 | Webcam HD
 20 | Smart Watch
(4 rows)
```

| Pattern | NULL-safe | Planned as anti-join | Verdict |
|---|---|---|---|
| `NOT EXISTS (…)` | Yes | Yes | The default choice |
| `LEFT JOIN … WHERE right.id IS NULL` | Yes | Yes | Fine, a bit less readable |
| `NOT IN (SELECT col …)` | **No**: one NULL in `col` returns zero rows | Usually not | Avoid with subqueries |
| `EXCEPT` | Yes | No (set operation) | When comparing whole rows |

:::warning NOT IN and NULL, again
`WHERE id NOT IN (SELECT manager_id FROM employees)` returns **nothing**, because the CEO's
`manager_id` is NULL and `x NOT IN (…, NULL)` is never true (Volume 1, three-valued logic).
`NOT EXISTS` has no such trap and is planned as a proper anti-join, so it is also faster.
:::

## Pivoting rows into columns

:::eli10 Turning the table sideways
Your data is a long list: "January, paid, 3", "January, delivered, 5", … Your manager wants a
grid: months down the side, statuses across the top. Pivoting turns values from one column
into **column headings**.
:::

### Conditional aggregation (portable, recommended)

Use one aggregate per output column with a `FILTER` (or `CASE`) that picks its rows:

```sql
SELECT to_char(ordered_at, 'YYYY-"Q"Q') AS quarter,
       count(*) FILTER (WHERE status = 'delivered') AS delivered,
       count(*) FILTER (WHERE status = 'shipped')   AS shipped,
       count(*) FILTER (WHERE status = 'paid')      AS paid,
       count(*) FILTER (WHERE status = 'pending')   AS pending,
       count(*) FILTER (WHERE status = 'cancelled') AS cancelled,
       count(*)                                     AS total
FROM orders
GROUP BY 1
ORDER BY 1;
```
```text
 quarter | delivered | shipped | paid | pending | cancelled | total 
---------+-----------+---------+------+---------+-----------+-------
 2025-Q1 |         8 |       0 |    0 |       0 |         1 |     9
 2025-Q2 |         6 |       1 |    0 |       0 |         1 |     8
 2025-Q3 |         3 |       2 |    1 |       0 |         0 |     6
 2025-Q4 |         0 |       0 |    2 |       3 |         0 |     5
(4 rows)
```

`FILTER (WHERE …)` is standard SQL and PostgreSQL 9.4+. The older equivalent
`sum(CASE WHEN status = 'paid' THEN 1 ELSE 0 END)` works everywhere.

### crosstab from tablefunc

The `tablefunc` extension's `crosstab(source_sql, category_sql)` does the same from a long
three-column query (row id, category, value):

```sql
CREATE EXTENSION IF NOT EXISTS tablefunc;

SELECT *
FROM crosstab(
  $$ SELECT status, to_char(ordered_at, '"Q"Q'), count(*)::int
     FROM orders GROUP BY 1, 2 ORDER BY 1, 2 $$,
  $$ VALUES ('Q1'), ('Q2'), ('Q3'), ('Q4') $$
) AS ct (status text, q1 int, q2 int, q3 int, q4 int);
```
```text
  status   | q1 | q2 | q3 | q4 
-----------+----+----+----+----
 cancelled |  1 |  1 |    |
 delivered |  8 |  6 |  3 |
 paid      |    |    |  1 |  2
 pending   |    |    |    |  3
 shipped   |    |  1 |  2 |
(5 rows)
```

The second argument lists the categories so each value lands in the right column even when a
row has gaps (the one-argument form fills columns left to right and silently shifts values).
You must still spell out the output columns and types in `AS ct (...)`, so a **truly dynamic**
pivot (unknown columns) needs dynamic SQL or, better, pivoting in the application or the
reporting tool. Empty cells are NULL here, while `count(*) FILTER` gives 0.

## GROUPING SETS, ROLLUP and CUBE

:::eli10 The receipt with subtotals
A shop receipt shows each item, then a subtotal per section, then a grand total at the bottom.
Normally that would be three separate `GROUP BY` queries glued with `UNION ALL`. Grouping sets
ask for all of those levels in **one** query.
:::

```sql
SELECT c.country, o.status, count(*) AS orders
FROM orders o
JOIN customers c ON c.id = o.customer_id
WHERE c.country IN ('India', 'USA')
GROUP BY ROLLUP (c.country, o.status)
ORDER BY c.country NULLS LAST, o.status NULLS LAST;
```
```text
 country |  status   | orders 
---------+-----------+--------
 India   | delivered |      5
 India   | paid      |      1
 India   | shipped   |      2
 India   |           |      8
 USA     | cancelled |      1
 USA     | delivered |      3
 USA     | paid      |      2
 USA     |           |      6
         |           |     14
(9 rows)
```

`ROLLUP (country, status)` means these grouping sets: `(country, status)`, `(country)` and `()`.
The rows with NULL `status` are per-country subtotals; the row with both NULL is the grand
total.

| Clause | Grouping sets produced |
|---|---|
| `GROUP BY ROLLUP (a, b)` | `(a, b)`, `(a)`, `()`: hierarchy subtotals |
| `GROUP BY CUBE (a, b)` | `(a, b)`, `(a)`, `(b)`, `()`: every combination |
| `GROUP BY GROUPING SETS ((a), (b))` | Exactly the sets you list |

### Telling subtotal NULLs from real NULLs

A real NULL in the data (a customer with no city) and a "this is a subtotal" NULL look the same.
The `GROUPING(col)` function returns 1 when `col` was rolled up in that row:

```sql
SELECT CASE WHEN GROUPING(c.country) = 1 THEN 'ALL COUNTRIES' ELSE c.country END AS country,
       CASE WHEN GROUPING(c.city) = 1 THEN '(subtotal)'
            ELSE coalesce(c.city, '(no city)') END                      AS city,
       count(*) AS customers
FROM customers c
WHERE c.country IN ('India', 'Bulgaria')
GROUP BY ROLLUP (c.country, c.city)
ORDER BY GROUPING(c.country), c.country, GROUPING(c.city), c.city;
```
```text
    country    |    city    | customers 
---------------+------------+-----------
 Bulgaria      | (no city)  |         1
 Bulgaria      | (subtotal) |         1
 India         | Bengaluru  |         1
 India         | Mumbai     |         1
 India         | (no city)  |         1
 India         | (subtotal) |         3
 ALL COUNTRIES | (subtotal) |         4
(7 rows)
```

`(no city)` is a real NULL from the data (Fatima Khan, Ivan Petrov); `(subtotal)` is a rollup row.

`GROUPING SETS` gives full control, for example two independent breakdowns in one pass:

```sql
SELECT status, to_char(ordered_at, '"Q"Q') AS quarter, count(*)
FROM orders
GROUP BY GROUPING SETS ((status), (to_char(ordered_at, '"Q"Q')))
ORDER BY status NULLS LAST, quarter;
```
```text
  status   | quarter | count 
-----------+---------+-------
 cancelled |         |     2
 delivered |         |    17
 paid      |         |     3
 pending   |         |     3
 shipped   |         |     3
           | Q1      |     9
           | Q2      |     8
           | Q3      |     6
           | Q4      |     5
(9 rows)
```

## Gaps and islands

:::eli10 Stepping stones in a river
Line up the days you practised piano: 1, 2, 3, 7, 8, 12. The runs of days in a row (1–3, 7–8,
12) are **islands**; the missing days between them (4–6, 9–11) are **gaps**. Finding them by
eye is easy. The SQL trick is surprisingly simple once you see it.
:::

### Islands: streaks of consecutive days

The trick: number the rows with `row_number()`. Within a streak, the date and the row number
both go up by 1 each step, so **date minus row number stays constant**. That constant is a
perfect group key.

```sql
-- db: empty
CREATE TABLE practice (day date PRIMARY KEY);
INSERT INTO practice VALUES
  ('2025-03-01'), ('2025-03-02'), ('2025-03-03'),
  ('2025-03-07'), ('2025-03-08'), ('2025-03-12');

SELECT day,
       row_number() OVER (ORDER BY day)       AS rn,
       day - row_number() OVER (ORDER BY day)::int AS island_key
FROM practice
ORDER BY day;
```
```text
    day     | rn | island_key 
------------+----+------------
 2025-03-01 |  1 | 2025-02-28
 2025-03-02 |  2 | 2025-02-28
 2025-03-03 |  3 | 2025-02-28
 2025-03-07 |  4 | 2025-03-03
 2025-03-08 |  5 | 2025-03-03
 2025-03-12 |  6 | 2025-03-06
(6 rows)
```

Then group by the key:

```sql
-- db: empty
CREATE TABLE practice (day date PRIMARY KEY);
INSERT INTO practice VALUES
  ('2025-03-01'), ('2025-03-02'), ('2025-03-03'),
  ('2025-03-07'), ('2025-03-08'), ('2025-03-12');

WITH keyed AS (
  SELECT day, day - row_number() OVER (ORDER BY day)::int AS island_key
  FROM practice
)
SELECT min(day) AS streak_start, max(day) AS streak_end, count(*) AS days
FROM keyed
GROUP BY island_key
ORDER BY streak_start;
```
```text
 streak_start | streak_end | days 
--------------+------------+------
 2025-03-01   | 2025-03-03 |    3
 2025-03-07   | 2025-03-08 |    2
 2025-03-12   | 2025-03-12 |    1
(3 rows)
```

For data with duplicates per day, use `dense_rank()` instead of `row_number()`, or deduplicate
first. Add `PARTITION BY user_id` to find streaks per user.

### Gaps: missing numbers

Invoice numbers must have no holes (auditors ask). `lead()` compares each number with the next:

```sql
-- db: empty
CREATE TABLE invoices (invoice_no integer PRIMARY KEY);
INSERT INTO invoices VALUES (1001), (1002), (1003), (1006), (1007), (1010);

SELECT invoice_no + 1      AS gap_start,
       next_no - 1         AS gap_end
FROM (
  SELECT invoice_no, lead(invoice_no) OVER (ORDER BY invoice_no) AS next_no
  FROM invoices
) t
WHERE next_no - invoice_no > 1;
```
```text
 gap_start | gap_end 
-----------+---------
      1004 |    1005
      1008 |    1009
(2 rows)
```

An alternative is an anti-join against `generate_series(min, max)`, which lists every missing
number one by one.

### Islands of a changing value

A related classic: compress a log of statuses into periods where the status stayed the same.
Flag each row where the value changes, then a running `sum` of the flags numbers the islands:

```sql
-- db: empty
CREATE TABLE server_status (checked_at timestamptz, status text);
INSERT INTO server_status VALUES
  ('2025-05-01 10:00+00', 'up'),   ('2025-05-01 10:05+00', 'up'),
  ('2025-05-01 10:10+00', 'down'), ('2025-05-01 10:15+00', 'down'),
  ('2025-05-01 10:20+00', 'up'),   ('2025-05-01 10:25+00', 'up');

WITH flagged AS (
  SELECT *, CASE WHEN status = lag(status) OVER (ORDER BY checked_at)
                 THEN 0 ELSE 1 END AS changed
  FROM server_status
),
numbered AS (
  SELECT *, sum(changed) OVER (ORDER BY checked_at) AS period
  FROM flagged
)
SELECT period, status,
       min(checked_at)::time AS from_time, max(checked_at)::time AS to_time
FROM numbered
GROUP BY period, status
ORDER BY period;
```
```text
 period | status | from_time | to_time  
--------+--------+-----------+----------
      1 | up     | 10:00:00  | 10:05:00
      2 | down   | 10:10:00  | 10:15:00
      3 | up     | 10:20:00  | 10:25:00
(3 rows)
```

## Deduplication

Duplicates sneak in through double-clicked buttons, retried API calls and imports. The recipe:
**find** them, **choose a survivor**, **delete the rest**, then **add a constraint** so it never
happens again.

```sql
-- db: empty
CREATE TABLE signups (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email      text,
  created_at timestamptz
);
INSERT INTO signups (email, created_at) VALUES
  ('ana@example.com',  '2025-01-01 10:00+00'),
  ('ANA@example.com',  '2025-01-01 10:00+00'),   -- same person, different case
  ('ben@example.com',  '2025-01-02 09:00+00'),
  ('cara@example.com', '2025-01-03 12:00+00'),
  ('cara@example.com', '2025-01-05 08:00+00');

-- 1. find
SELECT lower(email) AS email, count(*), array_agg(id ORDER BY id) AS ids
FROM signups
GROUP BY lower(email)
HAVING count(*) > 1;

-- 2 + 3. keep the oldest row per email, delete the rest
WITH ranked AS (
  SELECT id, row_number() OVER (PARTITION BY lower(email)
                                ORDER BY created_at, id) AS rn
  FROM signups
)
DELETE FROM signups s
USING ranked r
WHERE s.id = r.id AND r.rn > 1
RETURNING s.id, s.email;

-- 4. prevent it
CREATE UNIQUE INDEX signups_email_unique ON signups (lower(email));
SELECT id, email FROM signups ORDER BY id;
```
```text
      email       | count |  ids  
------------------+-------+-------
 ana@example.com  |     2 | {1,2}
 cara@example.com |     2 | {4,5}
(2 rows)

 id |      email       
----+------------------
  2 | ANA@example.com
  5 | cara@example.com
(2 rows)

CREATE INDEX

 id |      email       
----+------------------
  1 | ana@example.com
  3 | ben@example.com
  4 | cara@example.com
(3 rows)
```

When the table has
**no** primary key at all (a raw import), use the system column `ctid` (the row's physical
location) as a temporary identity: `PARTITION BY … ORDER BY ctid` and `WHERE s.ctid = r.ctid`.
Do it in one statement, since `ctid` changes when a row is updated.

:::tip Deduplicate, then constrain
Deleting duplicates without adding a unique constraint (or a unique expression index like
`lower(email)`) is mopping the floor with the tap still running. In an app, make writes
idempotent with `INSERT … ON CONFLICT` (Volume 1).
:::

## Running state

Window functions handle running state that is a simple sum: a stock balance is the running
`sum` of movements.

```sql
-- db: empty
CREATE TABLE stock_moves (id int PRIMARY KEY, moved_on date, qty int);
INSERT INTO stock_moves VALUES
  (1, '2025-01-01',  10), (2, '2025-01-02', -4), (3, '2025-01-03', -8),
  (4, '2025-01-04',   5), (5, '2025-01-05', -2);

SELECT id, moved_on, qty,
       sum(qty) OVER (ORDER BY moved_on, id ROWS UNBOUNDED PRECEDING) AS balance
FROM stock_moves
ORDER BY id;
```
```text
 id |  moved_on  | qty | balance 
----+------------+-----+---------
  1 | 2025-01-01 |  10 |      10
  2 | 2025-01-02 |  -4 |       6
  3 | 2025-01-03 |  -8 |      -2
  4 | 2025-01-04 |   5 |       3
  5 | 2025-01-05 |  -2 |       1
(5 rows)
```

The balance went negative on day 3, which is impossible in a warehouse. Suppose the rule is
"you cannot ship more than you have; a shipment larger than the stock empties it to zero". Now
each row depends on the **previous result**, not just the previous input, and no window function
can express that. A recursive CTE walking the rows in order can:

```sql
-- db: empty
CREATE TABLE stock_moves (id int PRIMARY KEY, moved_on date, qty int);
INSERT INTO stock_moves VALUES
  (1, '2025-01-01',  10), (2, '2025-01-02', -4), (3, '2025-01-03', -8),
  (4, '2025-01-04',   5), (5, '2025-01-05', -2);

WITH RECURSIVE ordered AS (
  SELECT *, row_number() OVER (ORDER BY moved_on, id) AS step FROM stock_moves
),
walk AS (
  SELECT step, id, qty, greatest(qty, 0) AS balance
  FROM ordered WHERE step = 1
  UNION ALL
  SELECT o.step, o.id, o.qty, greatest(w.balance + o.qty, 0)
  FROM walk w
  JOIN ordered o ON o.step = w.step + 1
)
SELECT id, qty, balance FROM walk ORDER BY step;
```
```text
 id | qty | balance 
----+-----+---------
  1 |  10 |      10
  2 |  -4 |       6
  3 |  -8 |       0
  4 |   5 |       5
  5 |  -2 |       3
(5 rows)
```

This walks one row per round, so it is fine for thousands of rows per entity, not for millions.
For heavy cases compute the state in the application or in a PL/pgSQL loop (Chapter 10), or
store the running balance on each row as it is written.

## Keyset pagination vs OFFSET

:::eli10 The bookmark
`OFFSET 50000` is like finding page 2,001 of a book by counting every page from the start, every
single time. Keyset pagination is a **bookmark**: you remember the last thing you read and open
the book right there.
:::

The usual pagination is `ORDER BY … LIMIT 20 OFFSET n`. It is simple, but PostgreSQL must
produce and throw away the first *n* rows on every request, so page 2,500 costs 2,500 times more
than page 1. Rows inserted or deleted between requests also shift pages, so users see
duplicates or miss rows.

**Keyset pagination** (also called the seek method) uses the last row of the previous page as
the starting point: "give me 20 rows that come **after** (price 49.99, id 50000)". With an index
on the sort columns, every page costs the same.

Let's prove it on a 100,000-row catalogue. `EXPLAIN (ANALYZE …)` runs the query and shows the
real row counts each step produced:

```sql
CREATE TABLE catalog (
  id    integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name  text NOT NULL,
  price numeric(8, 2) NOT NULL
);
INSERT INTO catalog (name, price)
SELECT 'Item ' || g, (g * 7919 % 10000) / 100.0
FROM generate_series(1, 100000) AS g;
CREATE INDEX catalog_price_id ON catalog (price, id);
ANALYZE catalog;

EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
SELECT id, name, price FROM catalog
ORDER BY price, id
LIMIT 20 OFFSET 50000;
```
```text
                                    QUERY PLAN                                     
-----------------------------------------------------------------------------------
 Limit (actual rows=20.00 loops=1)
   ->  Index Scan using catalog_price_id on catalog (actual rows=50020.00 loops=1)
         Index Searches: 1
(3 rows)
```

The index scan produced **50,020** rows to return 20. Now the keyset version, where the app
passes the last `(price, id)` it showed:

```sql
CREATE TABLE catalog (
  id    integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name  text NOT NULL,
  price numeric(8, 2) NOT NULL
);
INSERT INTO catalog (name, price)
SELECT 'Item ' || g, (g * 7919 % 10000) / 100.0
FROM generate_series(1, 100000) AS g;
CREATE INDEX catalog_price_id ON catalog (price, id);
ANALYZE catalog;

EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
SELECT id, name, price FROM catalog
WHERE (price, id) > (49.99, 50000)
ORDER BY price, id
LIMIT 20;
```
```text
                                   QUERY PLAN                                   
--------------------------------------------------------------------------------
 Limit (actual rows=20.00 loops=1)
   ->  Index Scan using catalog_price_id on catalog (actual rows=20.00 loops=1)
         Index Cond: (ROW(price, id) > ROW(49.99, 50000))
         Index Searches: 1
(4 rows)
```

20 rows read for 20 rows returned, on page 1 or page 5,000.

:::concept Why the row comparison matters
`(price, id) > (49.99, 50000)` is a **row value comparison**: true when `price > 49.99`, or
`price = 49.99 AND id > 50000`. It matches the index order exactly, so PostgreSQL turns it into
a single index range (`Index Cond: (ROW(price, id) > ROW(…))`). Writing it as `price >= 49.99
AND id > 50000` is **wrong** (it skips rows with a higher price and a smaller id). Writing the
full `OR` form is correct but older planners may not use the index as well.

The tiebreaker column (`id`) is essential: prices repeat, and without a unique last column the
"bookmark" is ambiguous, so rows can be skipped or repeated.
:::

Trade-offs to explain to your team:

| | OFFSET | Keyset |
|---|---|---|
| Cost of page *n* | Grows with *n* | Constant |
| Jump to page 37 | Easy | Not directly (only next/previous) |
| Stable when rows are added | No, rows shift | Yes |
| Sort must be unique | Should be | Must be (add `id`) |
| Fits | Admin tables, small data | Infinite scroll, APIs, big tables |

For a "Previous" button, flip the comparison and the sort (`< (…) ORDER BY price DESC, id DESC
LIMIT 20`) and reverse the rows in the app. APIs usually encode the last `(price, id)` into an
opaque **cursor** string so clients do not depend on it.

## Practice

:::question Q1. What is the difference between `CROSS JOIN LATERAL (…)` and `LEFT JOIN LATERAL (…) ON true`?
**Answer:** Both run the subquery once per left row. `CROSS JOIN LATERAL` drops left rows for
which the subquery returns no rows (like an inner join). `LEFT JOIN LATERAL … ON true` keeps them,
with NULLs in the subquery's columns.
:::

:::question Q2. Why does this fail, and how do you fix it? `SELECT DISTINCT ON (customer_id) * FROM orders ORDER BY ordered_at DESC;`
**Answer:** The `ORDER BY` must start with the `DISTINCT ON` expressions. PostgreSQL raises
"SELECT DISTINCT ON expressions must match initial ORDER BY expressions". Write `ORDER BY
customer_id, ordered_at DESC`. To sort the final result by date, wrap it in a subquery.
:::

:::question Q3. What grouping sets does `GROUP BY CUBE (a, b, c)` produce, and how many?
**Answer:** Every subset of `{a, b, c}`: (a,b,c), (a,b), (a,c), (b,c), (a), (b), (c) and ():
2³ = 8 grouping sets. `ROLLUP (a, b, c)` would produce only the 4 "prefix" sets: (a,b,c), (a,b),
(a) and ().
:::

:::question Q4. In a ROLLUP result, how can you tell a subtotal row from a row whose data really is NULL?
**Answer:** Use `GROUPING(col)`. It returns 1 when the column was aggregated away in that row
(a subtotal) and 0 when the NULL came from the data.
:::

:::question Q5. What does this query return?
```sql
SELECT d - row_number() OVER (ORDER BY d)::int AS k, count(*) OVER () AS n
FROM (VALUES (date '2025-01-10'), (date '2025-01-11'), (date '2025-01-13')) AS t (d)
ORDER BY d;
```

**Answer:** Three rows: `k` is 2025-01-09, 2025-01-09, 2025-01-10, and `n` is 3 on every row.
The first two dates are consecutive so they share the island key; the 13th starts a new island.
:::

:::question Q6. Why is `NOT EXISTS` preferred over `NOT IN (subquery)` for anti-joins?
**Answer:** `NOT IN` returns no rows at all if the subquery yields a single NULL (three-valued
logic), and it is often not planned as an anti-join. `NOT EXISTS` has no NULL trap and becomes
an efficient Anti Join.
:::

:::question Q7. A product list sorted by `created_at` uses keyset pagination with `WHERE created_at < $last ORDER BY created_at DESC LIMIT 20`. Users report missing products. What is wrong?
**Answer:** `created_at` is not unique. When several products share the last timestamp of a
page, those not shown are skipped by `created_at < $last`. Add a unique tiebreaker to both the
sort and the condition: `WHERE (created_at, id) < ($last_ts, $last_id) ORDER BY created_at DESC,
id DESC`, with an index on `(created_at, id)`.
:::

:::exercise Latest review per product
The product team wants, for every product that has reviews, the most recent review's rating
and comment, plus how many reviews the product has in total.

**Solution**

```sql
SELECT p.name, latest.rating, latest.comment, stats.reviews
FROM products p
JOIN LATERAL (
  SELECT r.rating, r.comment
  FROM reviews r
  WHERE r.product_id = p.id
  ORDER BY r.created_at DESC, r.id DESC
  LIMIT 1
) AS latest ON true
CROSS JOIN LATERAL (
  SELECT count(*) AS reviews FROM reviews r WHERE r.product_id = p.id
) AS stats
WHERE stats.reviews > 1
ORDER BY stats.reviews DESC, p.name;
```
```text
           name            | rating |          comment          | reviews 
---------------------------+--------+---------------------------+---------
 Laptop Air 13             |      4 | Good value on sale.       |       2
 Laptop Pro 14             |      4 | Pricey but worth it.      |       2
 Learning SQL Step by Step |      4 | Good exercises.           |       2
 Mechanical Keyboard       |      3 | Too loud for the office.  |       2
 Phone X                   |      2 | Screen cracked in a week. |       2
(5 rows)
```

The first `LATERAL` fetches one row per product (and the inner join drops products without
reviews); the second computes a per-product count. `DISTINCT ON (product_id)` plus a window
`count(*) OVER (PARTITION BY product_id)` would also work.
:::

:::exercise Revenue report with subtotals
Finance wants revenue (non-cancelled orders) by top-level category and month for Q1 2025, with a
subtotal per category and a grand total, all in one result. Use the parent category name
(Electronics, Books, Home & Kitchen); remember Audio sits two levels down.

**Solution**

```sql
WITH RECURSIVE top AS (               -- map every category to its top-level ancestor
  SELECT id, name AS top_name FROM categories WHERE parent_id IS NULL
  UNION ALL
  SELECT c.id, t.top_name FROM categories c JOIN top t ON c.parent_id = t.id
)
SELECT CASE WHEN GROUPING(t.top_name) = 1 THEN 'TOTAL' ELSE t.top_name END AS category,
       CASE WHEN GROUPING(to_char(o.ordered_at, 'YYYY-MM')) = 1 THEN 'all'
            ELSE to_char(o.ordered_at, 'YYYY-MM') END                     AS month,
       sum(oi.quantity * oi.unit_price) AS revenue
FROM order_items oi
JOIN orders o   ON o.id = oi.order_id AND o.status <> 'cancelled'
JOIN products p ON p.id = oi.product_id
JOIN top t      ON t.id = p.category_id
WHERE o.ordered_at < '2025-04-01'
GROUP BY ROLLUP (t.top_name, to_char(o.ordered_at, 'YYYY-MM'))
ORDER BY GROUPING(t.top_name), t.top_name, month;
```
```text
    category    |  month  | revenue 
----------------+---------+---------
 Books          | 2025-01 |   84.49
 Books          | 2025-02 |   37.98
 Books          | all     |  122.47
 Electronics    | 2025-01 | 2572.98
 Electronics    | 2025-02 | 1112.50
 Electronics    | 2025-03 | 1696.96
 Electronics    | all     | 5382.44
 Home & Kitchen | 2025-03 |  169.00
 Home & Kitchen | all     |  169.00
 TOTAL          | all     | 5673.91
(10 rows)
```

A recursive CTE (Chapter 1) maps each category to its root, `ROLLUP` adds the subtotal and total
rows, and `GROUPING()` labels them. Sorting by `GROUPING(t.top_name)` puts the grand total last.
:::

:::exercise Login streaks per user
A habit-tracking app stores one row per user per active day. Find each user's longest streak of
consecutive active days.

**Solution**

```sql
-- db: empty
CREATE TABLE activity (user_id int, day date, PRIMARY KEY (user_id, day));
INSERT INTO activity VALUES
  (1, '2025-04-01'), (1, '2025-04-02'), (1, '2025-04-03'), (1, '2025-04-05'),
  (2, '2025-04-01'), (2, '2025-04-03'), (2, '2025-04-04'), (2, '2025-04-05'),
  (2, '2025-04-06'), (3, '2025-04-02');

WITH keyed AS (
  SELECT user_id, day,
         day - row_number() OVER (PARTITION BY user_id ORDER BY day)::int AS k
  FROM activity
),
streaks AS (
  SELECT user_id, min(day) AS from_day, max(day) AS to_day, count(*) AS days
  FROM keyed
  GROUP BY user_id, k
)
SELECT DISTINCT ON (user_id) user_id, from_day, to_day, days
FROM streaks
ORDER BY user_id, days DESC, from_day;
```
```text
 user_id |  from_day  |   to_day   | days 
---------+------------+------------+------
       1 | 2025-04-01 | 2025-04-03 |    3
       2 | 2025-04-03 | 2025-04-06 |    4
       3 | 2025-04-02 | 2025-04-02 |    1
(3 rows)
```

`PARTITION BY user_id` runs the island trick separately per user, the second CTE turns islands
into streaks, and `DISTINCT ON` keeps the longest per user (earliest one on a tie).
:::

:::exercise Paginate the order history API
The mobile app shows a customer's orders newest first, 2 per page (tiny pages so you can see the
effect). Write the first-page query and the "next page" query for customer 1, given that the
last order on page 1 had `ordered_at = 2025-05-03 10:00+00` and `id = 12`.

**Solution**

```sql
-- page 1
SELECT id, ordered_at
FROM orders
WHERE customer_id = 1
ORDER BY ordered_at DESC, id DESC
LIMIT 2;

-- page 2: everything strictly "after" the last row shown, in the same order
SELECT id, ordered_at
FROM orders
WHERE customer_id = 1
  AND (ordered_at, id) < ('2025-05-03 10:00+00', 12)
ORDER BY ordered_at DESC, id DESC
LIMIT 2;
```
```text
 id |       ordered_at       
----+------------------------
 24 | 2025-10-10 08:20:00+00
 12 | 2025-05-03 10:00:00+00
(2 rows)

 id |       ordered_at       
----+------------------------
  4 | 2025-02-02 18:45:00+00
  1 | 2025-01-05 10:15:00+00
(2 rows)
```

Because the sort is descending, "after" means `<`. The same index, `orders (customer_id,
ordered_at DESC, id DESC)`, serves every page with a single range scan.
:::

:::remember
- `VALUES` makes inline tables for lookups, tests and bulk updates; `generate_series` makes
  numbers, calendars, grids and test data. Generate buckets, then `LEFT JOIN` facts.
- `LATERAL` runs a subquery per row: top-N per row, reusable per-row calculations. Use
  `LEFT JOIN LATERAL … ON true` to keep rows with no match.
- `DISTINCT ON (key) … ORDER BY key, tiebreakers` keeps one row per group (PostgreSQL only).
- Semi-joins (`EXISTS`, `IN`) and anti-joins (`NOT EXISTS`) are planned as special joins; avoid
  `NOT IN` with subqueries.
- Pivot with `count(*) FILTER (WHERE …)` per column; `crosstab` needs fixed output columns.
- `ROLLUP`, `CUBE` and `GROUPING SETS` give subtotals in one pass; `GROUPING()` labels them.
- Gaps and islands: `value − row_number()` is constant inside a run; a running sum of "changed"
  flags numbers periods.
- Deduplicate with `row_number()` + `DELETE … USING`, then add a unique constraint.
- Keyset pagination with a unique row comparison `(col, id) > (…)` costs the same on every page;
  `OFFSET` gets slower with every page.
:::
