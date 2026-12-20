# Window Functions

:::goals
- Explain how a window function differs from `GROUP BY`: it calculates across rows but keeps every row
- Write `OVER (PARTITION BY … ORDER BY …)` and know where window functions run in a query
- Rank rows with `ROW_NUMBER`, `RANK`, `DENSE_RANK`, `NTILE`, `PERCENT_RANK` and `CUME_DIST`, and break ties on purpose
- Compare rows with `LAG`, `LEAD`, `FIRST_VALUE`, `LAST_VALUE` and `NTH_VALUE`
- Build running totals, moving averages, percent-of-total and month-over-month growth
- Control frames with `ROWS`, `RANGE` and `GROUPS`, and avoid the default-frame and `LAST_VALUE` traps
- Solve top-N per group and reuse window definitions with the `WINDOW` clause
:::

## What a window function is

:::eli10 The class photo
After a race, the teacher could write one line on the board: "Class average: 9.4 seconds". That
is `GROUP BY`: the whole class squashed into one number, and you cannot see any child any more.

Or every child could hold a little card in the class photo that says "my time: 8.9 s, class
average: 9.4 s, I came 3rd". Every child is still in the photo, and each card also shows
something worked out from **the whole group**. That card is a window function.
:::

A **window function** computes a value for each row using a set of related rows (the row's
**window**), without collapsing those rows into one. You turn any aggregate into a window
function, and there are special window-only functions such as `row_number()` and `lag()`. The
marker is the `OVER` clause.

Compare the two styles on the order lines of order 6:

```sql
-- GROUP BY: one row per order, details lost
SELECT order_id, sum(quantity * unit_price) AS order_total
FROM order_items
WHERE order_id = 6
GROUP BY order_id;

-- Window: every line kept, the order total added to each
SELECT order_id, product_id, quantity * unit_price AS line_total,
       sum(quantity * unit_price) OVER (PARTITION BY order_id) AS order_total
FROM order_items
WHERE order_id = 6;
```
```text
 order_id | order_total 
----------+-------------
        6 |     1112.50
(1 row)

 order_id | product_id | line_total | order_total 
----------+------------+------------+-------------
        6 |          2 |     999.00 |     1112.50
        6 |          6 |      24.50 |     1112.50
        6 |          7 |      89.00 |     1112.50
(3 rows)
```

Now each line can be compared with its order, for example "what share of the order is this
line?", without a self-join or a subquery.

## The anatomy of OVER

```pgsql
function_name(args) OVER (
  PARTITION BY expr, ...      -- split rows into groups (optional)
  ORDER BY expr, ...          -- order rows inside each group (optional)
  frame_clause                -- which rows around the current one count (optional)
)
```

- **`PARTITION BY`** is like `GROUP BY` without the squashing: the function restarts for each
  partition. No `PARTITION BY` means the whole result is one partition.
- **`ORDER BY`** sorts rows inside each partition. Ranking functions and `lag`/`lead` need it.
  For aggregates it also changes the meaning, from "whole partition" to "running so far" (more
  on that below, it is the number-one surprise).
- **The frame** narrows the window to rows near the current row: "the previous 2 rows and this
  one", for moving averages.
- `OVER ()` with nothing inside means "all rows of the result".

### Where window functions run

Window functions are computed **after** `FROM`, `WHERE`, `GROUP BY` and `HAVING`, and **before**
`DISTINCT`, the final `ORDER BY` and `LIMIT`:

```text
FROM → WHERE → GROUP BY → HAVING → window functions → SELECT list
     → DISTINCT → ORDER BY → LIMIT
```

Two consequences you will hit:

1. You **cannot** use a window function in `WHERE` (it does not exist yet). Wrap the query in a
   CTE or subquery and filter outside.
2. You **can** use a window function over the result of `GROUP BY`, even wrapping an aggregate:
   `sum(sum(x)) OVER ()` is legal and useful.

```sql
-- expect: error
SELECT name, salary, rank() OVER (ORDER BY salary DESC) AS r
FROM employees
WHERE rank() OVER (ORDER BY salary DESC) <= 3;
```
```text
ERROR:  window functions are not allowed in WHERE
```

The fix is a CTE:

```sql
WITH ranked AS (
  SELECT name, salary, rank() OVER (ORDER BY salary DESC) AS r
  FROM employees
)
SELECT name, salary, r FROM ranked WHERE r <= 3;
```
```text
    name     |  salary   | r 
-------------+-----------+---
 Maya Singh  | 250000.00 | 1
 Omar Haddad | 210000.00 | 2
 Priya Nair  | 160000.00 | 3
(3 rows)
```

:::note No QUALIFY in PostgreSQL
Snowflake, BigQuery, DuckDB and others have a `QUALIFY` clause that filters on window results
directly. PostgreSQL (up to 18) does not, so the CTE pattern is the standard way.
:::

## Ranking functions

:::eli10 Medals on sports day
Three ways to hand out places when two runners tie for second. **ROW_NUMBER** gives everyone a
different number anyway (someone gets 2nd and someone 3rd, chosen by the judge). **RANK** gives
both 2nd, and the next runner is 4th (no 3rd place). **DENSE_RANK** gives both 2nd and the next
runner is 3rd (no gaps).
:::

Tom Becker and Aiko Tanaka both earn 110,000:

```sql
SELECT name, salary,
       row_number() OVER (ORDER BY salary DESC)  AS row_number,
       rank()       OVER (ORDER BY salary DESC)  AS rank,
       dense_rank() OVER (ORDER BY salary DESC)  AS dense_rank
FROM employees
ORDER BY salary DESC, name
LIMIT 10;
```
```text
     name     |  salary   | row_number | rank | dense_rank 
--------------+-----------+------------+------+------------
 Maya Singh   | 250000.00 |          1 |    1 |          1
 Omar Haddad  | 210000.00 |          2 |    2 |          2
 Priya Nair   | 160000.00 |          3 |    3 |          3
 Lucas Martin | 150000.00 |          4 |    4 |          4
 Sofia Rossi  | 135000.00 |          5 |    5 |          5
 Noah Kim     | 125000.00 |          6 |    6 |          6
 Aiko Tanaka  | 110000.00 |          7 |    7 |          7
 Tom Becker   | 110000.00 |          8 |    7 |          7
 Grace Lee    |  95000.00 |          9 |    9 |          8
 Emma Wilson  |  72000.00 |         10 |   10 |          9
(10 rows)
```

| Function | Ties get | Gaps after ties | Typical use |
|---|---|---|---|
| `row_number()` | Different numbers | No | Pagination, dedup, "pick exactly one" |
| `rank()` | Same number | Yes (1, 2, 2, 4) | Sports-style ranking |
| `dense_rank()` | Same number | No (1, 2, 2, 3) | "Top 3 distinct salary levels" |

:::warning ROW_NUMBER with ties is random
Which of Tom and Aiko gets 7 and which gets 8 is **not defined**: it depends on the physical
order rows happened to be read. It can change after an `UPDATE`, a `VACUUM` or a different plan.
Whenever you use `row_number()` and the result matters (pagination, deduplication), add a
unique tiebreaker: `ORDER BY salary DESC, id`.
:::

### NTILE, PERCENT_RANK and CUME_DIST

- `ntile(n)` splits the ordered rows into *n* buckets as equal as possible (1 to *n*). Use it for
  quartiles ("which quarter of customers by spend?").
- `percent_rank()` is `(rank − 1) / (rows − 1)`: 0 for the first row, 1 for the last.
- `cume_dist()` is "fraction of rows at or before this one, including ties": always above 0,
  last row is 1.

```sql
SELECT name, salary,
       ntile(4)                                     OVER w AS quartile,
       round(percent_rank() OVER w::numeric, 2)  AS pct_rank,
       round(cume_dist()    OVER w::numeric, 2)  AS cume_dist
FROM employees
WINDOW w AS (ORDER BY salary)
ORDER BY salary;
```
```text
     name     |  salary   | quartile | pct_rank | cume_dist 
--------------+-----------+----------+----------+-----------
 Daniel Park  |  65000.00 |        1 |     0.00 |      0.08
 Ravi Kumar   |  70000.00 |        1 |     0.09 |      0.17
 Emma Wilson  |  72000.00 |        1 |     0.18 |      0.25
 Grace Lee    |  95000.00 |        2 |     0.27 |      0.33
 Aiko Tanaka  | 110000.00 |        2 |     0.36 |      0.50
 Tom Becker   | 110000.00 |        2 |     0.36 |      0.50
 Noah Kim     | 125000.00 |        3 |     0.55 |      0.58
 Sofia Rossi  | 135000.00 |        3 |     0.64 |      0.67
 Lucas Martin | 150000.00 |        3 |     0.73 |      0.75
 Priya Nair   | 160000.00 |        4 |     0.82 |      0.83
 Omar Haddad  | 210000.00 |        4 |     0.91 |      0.92
 Maya Singh   | 250000.00 |        4 |     1.00 |      1.00
(12 rows)
```

Look at the tie: Aiko and Tom have the same `percent_rank` and `cume_dist` (peers are treated
alike). `ntile` ignores ties completely: it just deals 12 rows into 4 piles of 3. Here the tied
pair happens to land in the same quartile, but a tie that straddles a bucket boundary is split
arbitrarily, so do not use `ntile` when "equal values must get the same bucket" matters. The
`WINDOW w AS (...)` clause names a window once so several functions can share it; more on that
later.

## Top-N per group

The most common window question of all: *"the top N of something within each group"*. Example:
the two best-paid people in each department.

```sql
WITH ranked AS (
  SELECT department, name, salary,
         row_number() OVER (PARTITION BY department
                            ORDER BY salary DESC, id) AS rn
  FROM employees
)
SELECT department, name, salary
FROM ranked
WHERE rn <= 2
ORDER BY department, rn;
```
```text
 department  |     name     |  salary   
-------------+--------------+-----------
 Engineering | Omar Haddad  | 210000.00
 Engineering | Lucas Martin | 150000.00
 Management  | Maya Singh   | 250000.00
 Sales       | Priya Nair   | 160000.00
 Sales       | Grace Lee    |  95000.00
 Support     | Daniel Park  |  65000.00
(6 rows)
```

Swap `row_number()` for `rank()` or `dense_rank()` to decide how ties behave: with `rank()`, a
department with a tie for 2nd place would return three people.

A business version: the best-selling product (by revenue) in each category. Here the
window runs over the result of `GROUP BY`:

```sql
WITH product_revenue AS (
  SELECT c.name AS category, p.name AS product,
         sum(oi.quantity * oi.unit_price) AS revenue
  FROM order_items oi
  JOIN orders o     ON o.id = oi.order_id AND o.status <> 'cancelled'
  JOIN products p   ON p.id = oi.product_id
  JOIN categories c ON c.id = p.category_id
  GROUP BY c.name, p.name
)
SELECT category, product, revenue
FROM (
  SELECT *, rank() OVER (PARTITION BY category ORDER BY revenue DESC) AS r
  FROM product_revenue
) t
WHERE r = 1
ORDER BY revenue DESC;
```
```text
    category    |           product           | revenue 
----------------+-----------------------------+---------
 Phones         | Phone X                     | 3176.00
 Laptops        | Laptop Pro 14               | 2948.00
 Audio          | Noise-Cancelling Headphones |  737.00
 Accessories    | Mechanical Keyboard         |  263.00
 Programming    | The Database Handbook       |  162.00
 Home & Kitchen | Chef's Knife                |  158.00
 Fiction        | Stars Over Lisbon           |   62.00
(7 rows)
```

:::tip Other ways to do top-N per group
For "top **1** per group", PostgreSQL's `DISTINCT ON` is shorter. For "top N per group" when
each group is large and indexed, a `LATERAL` join with `LIMIT` can be much faster because it
reads only N rows per group from an index. Both are in Chapter 3.
:::

## Aggregates as window functions

Every aggregate (`sum`, `avg`, `count`, `min`, `max`, `string_agg`, `bool_and`, …) becomes a
window function when you add `OVER`.

### Compare each row with its group

```sql
SELECT name, department, salary,
       round(avg(salary) OVER (PARTITION BY department), 0) AS dept_avg,
       salary - round(avg(salary) OVER (PARTITION BY department), 0) AS diff
FROM employees
WHERE department IN ('Engineering', 'Sales')
ORDER BY department, salary DESC;
```
```text
     name     | department  |  salary   | dept_avg |   diff    
--------------+-------------+-----------+----------+-----------
 Omar Haddad  | Engineering | 210000.00 |   140000 |  70000.00
 Lucas Martin | Engineering | 150000.00 |   140000 |  10000.00
 Sofia Rossi  | Engineering | 135000.00 |   140000 |  -5000.00
 Noah Kim     | Engineering | 125000.00 |   140000 | -15000.00
 Tom Becker   | Engineering | 110000.00 |   140000 | -30000.00
 Aiko Tanaka  | Engineering | 110000.00 |   140000 | -30000.00
 Priya Nair   | Sales       | 160000.00 |    99250 |  60750.00
 Grace Lee    | Sales       |  95000.00 |    99250 |  -4250.00
 Emma Wilson  | Sales       |  72000.00 |    99250 | -27250.00
 Ravi Kumar   | Sales       |  70000.00 |    99250 | -29250.00
(10 rows)
```

### Percent of total

Window over a grouped result: each category's share of all revenue. `sum(sum(...)) OVER ()`
reads as "the sum, across all result rows, of each row's sum".

```sql
SELECT c.name AS category,
       sum(oi.quantity * oi.unit_price) AS revenue,
       round(100 * sum(oi.quantity * oi.unit_price)
                 / sum(sum(oi.quantity * oi.unit_price)) OVER (), 1) AS pct
FROM order_items oi
JOIN orders o     ON o.id = oi.order_id AND o.status <> 'cancelled'
JOIN products p   ON p.id = oi.product_id
JOIN categories c ON c.id = p.category_id
GROUP BY c.name
ORDER BY revenue DESC;
```
```text
    category    | revenue | pct  
----------------+---------+------
 Laptops        | 5895.00 | 51.1
 Phones         | 3176.00 | 27.5
 Audio          |  976.96 |  8.5
 Accessories    |  490.90 |  4.3
 Programming    |  455.46 |  3.9
 Home & Kitchen |  422.00 |  3.7
 Fiction        |  118.97 |  1.0
(7 rows)
```

Aggregate window functions also accept `FILTER`: `count(*) FILTER (WHERE status = 'paid') OVER
(PARTITION BY customer_id)` counts only paid orders per customer, on every row.

## Running totals and the default frame trap

Add `ORDER BY` inside `OVER` to an aggregate and it becomes **cumulative**:

```sql
SELECT id, ordered_at::date AS day, status,
       count(*) OVER (ORDER BY ordered_at) AS orders_so_far
FROM orders
WHERE ordered_at < '2025-03-01'
ORDER BY ordered_at;
```
```text
 id |    day     |  status   | orders_so_far 
----+------------+-----------+---------------
  1 | 2025-01-05 | delivered |             1
  2 | 2025-01-12 | delivered |             2
  3 | 2025-01-20 | delivered |             3
  4 | 2025-02-02 | delivered |             4
  5 | 2025-02-10 | cancelled |             5
  6 | 2025-02-14 | delivered |             6
(6 rows)
```

Why? Because when `OVER` has an `ORDER BY` and no frame clause, PostgreSQL uses the **default
frame**:

```pgsql
RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
```

"From the first row of the partition up to the current row". Without `ORDER BY`, the default
frame is the whole partition. So far so good. The trap is the word **RANGE**.

:::eli10 Friends who arrive together
Picture children walking into class and the teacher counting "how many are in the room now?".
If two friends walk through the door **holding hands**, the teacher counts them in the same
moment: the count jumps from 3 to 5, and both friends hear "5". With `RANGE`, rows that tie on
the `ORDER BY` value (called **peers**) arrive holding hands. With `ROWS`, the teacher counts
each child one at a time, even friends.
:::

Order lines inside the same order are peers when we sort by `order_id`. Watch the difference:

```sql
SELECT order_id, product_id, quantity * unit_price AS line,
       sum(quantity * unit_price) OVER (ORDER BY order_id) AS range_default,
       sum(quantity * unit_price) OVER (ORDER BY order_id
             ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS rows_frame
FROM order_items
WHERE order_id <= 4
ORDER BY order_id, product_id;
```
```text
 order_id | product_id |  line   | range_default | rows_frame 
----------+------------+---------+---------------+------------
        1 |          1 | 1499.00 |       1524.98 |    1499.00
        1 |          5 |   25.98 |       1524.98 |    1524.98
        2 |         10 |   39.99 |       1609.47 |    1564.97
        2 |         12 |   44.50 |       1609.47 |    1609.47
        3 |          3 |  799.00 |       2657.47 |    2408.47
        3 |          8 |  249.00 |       2657.47 |    2657.47
        4 |         13 |   37.98 |       2695.45 |    2695.45
(7 rows)
```

With the default `RANGE` frame, both lines of order 1 show 1524.98: the running total includes
the peer row that comes "later". With `ROWS`, the total grows line by line. Neither is wrong,
but you must pick on purpose:

- Want "total up to and including **this date**"? `RANGE` (the default) is right; peers share a
  value.
- Want a strictly increasing running total, one row at a time? Use `ROWS` **and** a unique
  `ORDER BY` (add `id` as a tiebreaker). `ROWS` with a non-unique order gives a random split
  between peers, just like `row_number()`.

:::tip Write the frame explicitly
Code reviewers cannot see the default frame. If a running total matters, write
`ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW` (or the short form `ROWS UNBOUNDED
PRECEDING`) and a unique ordering. It is also slightly faster: `ROWS` does not need to look
ahead for peers.
:::

## Frames in depth: ROWS, RANGE and GROUPS

A frame clause has a **mode**, a **start**, an optional **end** and an optional **exclusion**:

```pgsql
{ ROWS | RANGE | GROUPS } BETWEEN frame_start AND frame_end [ EXCLUDE ... ]

-- frame_start / frame_end can be:
UNBOUNDED PRECEDING | n PRECEDING | CURRENT ROW | n FOLLOWING | UNBOUNDED FOLLOWING

-- exclusion (PostgreSQL 11+):
EXCLUDE CURRENT ROW | EXCLUDE GROUP | EXCLUDE TIES | EXCLUDE NO OTHERS
```

| Mode | `n PRECEDING` means | Peers |
|---|---|---|
| `ROWS` | *n* physical rows before | Treated as separate rows |
| `RANGE` | Rows whose `ORDER BY` value is within *n* of the current value (needs one numeric/date `ORDER BY` column) | Always all in or all out |
| `GROUPS` | *n* peer groups before (PostgreSQL 11+) | Counted as one group |

### Moving average with ROWS

A three-month moving average of revenue smooths out bumpy months:

```sql
WITH monthly AS (
  SELECT date_trunc('month', o.ordered_at)::date AS month,
         sum(oi.quantity * oi.unit_price) AS revenue
  FROM orders o
  JOIN order_items oi ON oi.order_id = o.id
  WHERE o.status <> 'cancelled'
  GROUP BY 1
)
SELECT to_char(month, 'YYYY-MM') AS month, revenue,
       round(avg(revenue) OVER (ORDER BY month
             ROWS BETWEEN 2 PRECEDING AND CURRENT ROW), 2) AS moving_avg_3m
FROM monthly
ORDER BY month;
```
```text
  month  | revenue | moving_avg_3m 
---------+---------+---------------
 2025-01 | 2657.47 |       2657.47
 2025-02 | 1150.48 |       1903.98
 2025-03 | 1865.96 |       1891.30
 2025-04 |  178.99 |       1065.14
 2025-05 | 1245.48 |       1096.81
 2025-06 |  197.99 |        540.82
 2025-07 |  987.00 |        810.16
 2025-08 | 1617.98 |        934.32
 2025-09 |  153.00 |        919.33
 2025-10 |  166.48 |        645.82
 2025-11 | 1314.46 |        544.65
(11 rows)
```

January's average covers one month and February's two, because there are no earlier rows. If a
partial window would mislead, blank it out with `CASE WHEN count(*) OVER (same frame) = 3`.

### RANGE with an offset: "the last 30 days", not "the last 3 rows"

`ROWS 2 PRECEDING` counts rows. If a month had no orders at all, that row would be missing and
the "3 months" would silently stretch to 4. `RANGE` with an interval measures by **value**:

```sql
SELECT id, ordered_at::date AS day,
       count(*) OVER (ORDER BY ordered_at
             RANGE BETWEEN interval '30 days' PRECEDING AND CURRENT ROW) AS orders_last_30d
FROM orders
WHERE ordered_at < '2025-05-01'
ORDER BY ordered_at;
```
```text
 id |    day     | orders_last_30d 
----+------------+-----------------
  1 | 2025-01-05 |               1
  2 | 2025-01-12 |               2
  3 | 2025-01-20 |               3
  4 | 2025-02-02 |               4
  5 | 2025-02-10 |               4
  6 | 2025-02-14 |               4
  7 | 2025-03-01 |               4
  8 | 2025-03-09 |               4
  9 | 2025-03-18 |               3
 10 | 2025-04-02 |               3
 11 | 2025-04-15 |               3
(11 rows)
```

Each row counts orders placed in the 30 days up to and including it, however many rows that
is. `RANGE` with an offset needs exactly one `ORDER BY` column of a type you can add and subtract
(numbers, dates, timestamps, intervals).

### GROUPS and EXCLUDE

`GROUPS` counts peer groups. `GROUPS BETWEEN 1 PRECEDING AND CURRENT ROW` means "my peer group
and the one before it". `EXCLUDE CURRENT ROW` drops the row itself from its own frame, which is
the clean way to compare a row with **the others**:

```sql
SELECT name, salary,
       round(avg(salary) OVER (PARTITION BY department
             ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING
             EXCLUDE CURRENT ROW), 0) AS avg_of_colleagues
FROM employees
WHERE department = 'Sales'
ORDER BY salary DESC;
```
```text
    name     |  salary   | avg_of_colleagues 
-------------+-----------+-------------------
 Priya Nair  | 160000.00 |             79000
 Grace Lee   |  95000.00 |            100667
 Emma Wilson |  72000.00 |            108333
 Ravi Kumar  |  70000.00 |            109000
(4 rows)
```

## Looking at other rows: LAG, LEAD and friends

:::eli10 Looking over your shoulder
Standing in a queue, you can look at the person **behind** you (`lag`) or **in front** of you
(`lead`). You can also shout to the very first person in the queue (`first_value`) or the last
one (`last_value`). Nobody has to leave the queue to do this.
:::

- `lag(expr, offset = 1, default = NULL)`: the value from *offset* rows before.
- `lead(expr, offset = 1, default = NULL)`: the value from *offset* rows after.
- `first_value(expr)`, `last_value(expr)`, `nth_value(expr, n)`: values from the **frame**.

`lag` and `lead` ignore the frame and look at the partition. `first_value`, `last_value` and
`nth_value` respect the frame, which leads to the trap below.

### Month-over-month growth

```sql
WITH monthly AS (
  SELECT date_trunc('month', o.ordered_at)::date AS month,
         sum(oi.quantity * oi.unit_price) AS revenue
  FROM orders o
  JOIN order_items oi ON oi.order_id = o.id
  WHERE o.status <> 'cancelled'
  GROUP BY 1
)
SELECT to_char(month, 'YYYY-MM') AS month, revenue,
       lag(revenue) OVER (ORDER BY month) AS prev_month,
       round(100 * (revenue - lag(revenue) OVER (ORDER BY month))
                 / lag(revenue) OVER (ORDER BY month), 1) AS growth_pct
FROM monthly
ORDER BY month
LIMIT 6;
```
```text
  month  | revenue | prev_month | growth_pct 
---------+---------+------------+------------
 2025-01 | 2657.47 |            |
 2025-02 | 1150.48 |    2657.47 |      -56.7
 2025-03 | 1865.96 |    1150.48 |       62.2
 2025-04 |  178.99 |    1865.96 |      -90.4
 2025-05 | 1245.48 |     178.99 |      595.8
 2025-06 |  197.99 |    1245.48 |      -84.1
(6 rows)
```

January has no previous month, so `lag` returns NULL and the growth is NULL, which is honest.
Pass a default (`lag(revenue, 1, 0)`) only when 0 really is the right answer; here it would cause
a division by zero.

### Time between a customer's orders

```sql
SELECT customer_id, id AS order_id, ordered_at::date AS day,
       ordered_at::date
         - lag(ordered_at::date) OVER (PARTITION BY customer_id
                                       ORDER BY ordered_at) AS days_since_prev
FROM orders
WHERE customer_id IN (1, 2)
ORDER BY customer_id, ordered_at;
```
```text
 customer_id | order_id |    day     | days_since_prev 
-------------+----------+------------+-----------------
           1 |        1 | 2025-01-05 |
           1 |        4 | 2025-02-02 |              28
           1 |       12 | 2025-05-03 |              90
           1 |       24 | 2025-10-10 |             160
           2 |        2 | 2025-01-12 |
           2 |        9 | 2025-03-18 |              65
           2 |       19 | 2025-07-15 |             119
(7 rows)
```

`PARTITION BY customer_id` restarts the look-back for each customer, so the first order of each
has no previous one.

### The LAST_VALUE trap

```sql
SELECT name, salary,
       first_value(name) OVER w AS top_earner,
       last_value(name)  OVER w AS lowest_earner_wrong,
       last_value(name)  OVER (w ROWS BETWEEN UNBOUNDED PRECEDING
                                      AND UNBOUNDED FOLLOWING) AS lowest_earner
FROM employees
WHERE department = 'Sales'
WINDOW w AS (ORDER BY salary DESC);
```
```text
    name     |  salary   | top_earner | lowest_earner_wrong | lowest_earner 
-------------+-----------+------------+---------------------+---------------
 Priya Nair  | 160000.00 | Priya Nair | Priya Nair          | Ravi Kumar
 Grace Lee   |  95000.00 | Priya Nair | Grace Lee           | Ravi Kumar
 Emma Wilson |  72000.00 | Priya Nair | Emma Wilson         | Ravi Kumar
 Ravi Kumar  |  70000.00 | Priya Nair | Ravi Kumar          | Ravi Kumar
(4 rows)
```

`lowest_earner_wrong` just repeats the current row's name. With an `ORDER BY` and the default
frame, the frame **ends at the current row**, so the "last value of the frame" is the current
row (or its last peer). Extend the frame to `UNBOUNDED FOLLOWING`, or flip the sort and use
`first_value`. `nth_value(name, 2)` has the same issue: on the first row the frame has only one
row, so the second value is NULL.

## The WINDOW clause

When several functions share a window, name it once. A named window can also be **extended**:
`OVER (w ROWS …)` adds a frame to `w`, as above. You may add an `ORDER BY` or frame to a named
window, but not change its `PARTITION BY`.

```sql
SELECT department, name, salary,
       rank()      OVER dept_by_pay AS dept_rank,
       sum(salary) OVER dept        AS dept_total,
       round(100 * salary / sum(salary) OVER dept, 1) AS pct_of_dept
FROM employees
WHERE department IN ('Engineering', 'Sales')
WINDOW dept        AS (PARTITION BY department),
       dept_by_pay AS (dept ORDER BY salary DESC)
ORDER BY department, dept_rank;
```
```text
 department  |     name     |  salary   | dept_rank | dept_total | pct_of_dept 
-------------+--------------+-----------+-----------+------------+-------------
 Engineering | Omar Haddad  | 210000.00 |         1 |  840000.00 |        25.0
 Engineering | Lucas Martin | 150000.00 |         2 |  840000.00 |        17.9
 Engineering | Sofia Rossi  | 135000.00 |         3 |  840000.00 |        16.1
 Engineering | Noah Kim     | 125000.00 |         4 |  840000.00 |        14.9
 Engineering | Aiko Tanaka  | 110000.00 |         5 |  840000.00 |        13.1
 Engineering | Tom Becker   | 110000.00 |         5 |  840000.00 |        13.1
 Sales       | Priya Nair   | 160000.00 |         1 |  397000.00 |        40.3
 Sales       | Grace Lee    |  95000.00 |         2 |  397000.00 |        23.9
 Sales       | Emma Wilson  |  72000.00 |         3 |  397000.00 |        18.1
 Sales       | Ravi Kumar   |  70000.00 |         4 |  397000.00 |        17.6
(10 rows)
```

## Window functions vs GROUP BY

| | `GROUP BY` | Window function |
|---|---|---|
| Rows out | One per group | Same as rows in |
| See detail and group value together | Needs a join back | Yes, on every row |
| Ranking, previous/next row, running totals | No | Yes |
| Filter on the result | `HAVING` | Wrap in a CTE and use `WHERE` |
| Can be combined | Yes: windows run after `GROUP BY` and can wrap aggregates |

## Under the hood

:::concept How PostgreSQL executes windows
The plan node is **WindowAgg**. It needs its input sorted by `PARTITION BY` columns, then `ORDER
BY` columns, so it usually sits on top of a **Sort** (or an index scan that already returns rows
in that order). It walks the sorted rows once, keeping the current partition's frame in a
buffer, and spills that buffer to disk when it is bigger than `work_mem`.

- Windows with the **same** partition and order share one sort and one WindowAgg pass. Different
  windows need extra sorts, so try to reuse one ordering.
- An index on `(department, salary DESC)` can remove the sort for
  `PARTITION BY department ORDER BY salary DESC`.
- **PostgreSQL 15+** recognises `WHERE rn <= 3` on the outer query of a `row_number()`, `rank()`,
  `dense_rank()` or `count()` window and turns it into a **run condition**: WindowAgg stops
  producing rows for a partition once the condition can no longer be true. The top-N pattern got
  much cheaper.
- **PostgreSQL 16+** silently switches ranking functions to the cheaper `ROWS` mode, since their
  result does not depend on the frame.
:::

```sql
EXPLAIN (COSTS OFF)
WITH ranked AS (
  SELECT name, row_number() OVER (ORDER BY salary DESC) AS rn
  FROM employees
)
SELECT name FROM ranked WHERE rn <= 3;
```
```text
                                 QUERY PLAN                                 
----------------------------------------------------------------------------
 Subquery Scan on ranked
   ->  WindowAgg
         Window: w1 AS (ORDER BY employees.salary ROWS UNBOUNDED PRECEDING)
         Run Condition: (row_number() OVER w1 <= 3)
         ->  Sort
               Sort Key: employees.salary DESC
               ->  Seq Scan on employees
(7 rows)
```

`Run Condition` is the PostgreSQL 15 optimization at work, and the `ROWS UNBOUNDED PRECEDING`
in the window line is the PostgreSQL 16 switch to the cheaper frame mode, even though the query
never wrote a frame.

:::warning Window functions and LIMIT
A window is computed over all rows that reach it, before `LIMIT`. `SELECT …, count(*) OVER ()
AS total FROM big_table LIMIT 20` is a popular way to get "page plus total count" in one query,
but it still processes every matching row. On big tables that is exactly the cost you were
trying to avoid; Chapter 3's keyset pagination discusses alternatives.
:::

## Practice

:::question Q1. What is the key difference between `sum(x) OVER (PARTITION BY g)` and `sum(x) ... GROUP BY g`?
**Answer:** Both compute a sum per group `g`, but `GROUP BY` returns one row per group and hides
the detail rows, while the window version returns every input row with its group's sum attached.
:::

:::question Q2. Salaries are 100, 90, 90, 80. What do `row_number`, `rank` and `dense_rank` (ordered by salary descending) give for the row with 80?
**Answer:** `row_number` = 4, `rank` = 4 (two rows tie at 2, so 3 is skipped), `dense_rank` = 3
(no gaps).
:::

:::question Q3. Why can't you write `WHERE row_number() OVER (...) = 1`?
**Answer:** Window functions run after `WHERE` (and after `GROUP BY`/`HAVING`), so the value does
not exist yet when rows are filtered. Compute it in a CTE or subquery and filter in the outer
query. PostgreSQL has no `QUALIFY` clause.
:::

:::question Q4. What does this return for the second row, and why?
```sql
SELECT v, sum(v) OVER (ORDER BY v) AS s
FROM (VALUES (1), (2), (2), (5)) AS t (v)
ORDER BY v;
```

**Answer:** `s = 5` for both rows with `v = 2`. The default frame is `RANGE UNBOUNDED PRECEDING`,
and the two 2s are peers, so each sees 1 + 2 + 2 = 5. The full result is 1, 5, 5, 10. With
`ROWS UNBOUNDED PRECEDING` it would be 1, 3, 5, 10.
:::

:::question Q5. `last_value(price) OVER (ORDER BY price)` returns the current row's price on every row. Why, and what are two fixes?
**Answer:** With `ORDER BY` and no frame, the frame ends at the current row (and its peers), so
the last value in the frame is the current row. Fix it with `ROWS BETWEEN UNBOUNDED PRECEDING
AND UNBOUNDED FOLLOWING`, or use `first_value(price) OVER (ORDER BY price DESC)`.
:::

:::question Q6. When would you choose `RANGE BETWEEN interval '7 days' PRECEDING AND CURRENT ROW` over `ROWS BETWEEN 6 PRECEDING AND CURRENT ROW` for a daily metric?
**Answer:** When days can be missing (no row for a day with no activity) or there can be several
rows per day. `ROWS 6 PRECEDING` counts seven rows, whatever dates they have; the `RANGE`
interval version always covers a true 7-day window by date value.
:::

:::question Q7. Is `sum(sum(amount)) OVER ()` valid SQL? What does it compute?
**Answer:** Yes. The inner `sum(amount)` is the normal `GROUP BY` aggregate (one value per
group). The outer `sum(...) OVER ()` is a window over all grouped rows, so it adds up all the
group totals: the grand total, shown on every row. Dividing the two gives percent of total.
:::

:::exercise Best customer per country
Marketing wants to send a thank-you gift to the single biggest spender in each country (orders
not cancelled). If two customers tie, pick the one who joined earlier. Return country, customer
name and amount spent.

**Solution**

```sql
WITH spend AS (
  SELECT c.country, c.name, c.joined_on,
         sum(oi.quantity * oi.unit_price) AS spent
  FROM customers c
  JOIN orders o       ON o.customer_id = c.id AND o.status <> 'cancelled'
  JOIN order_items oi ON oi.order_id = o.id
  GROUP BY c.id, c.country, c.name, c.joined_on
),
ranked AS (
  SELECT *, row_number() OVER (PARTITION BY country
                               ORDER BY spent DESC, joined_on) AS rn
  FROM spend
)
SELECT country, name, spent
FROM ranked
WHERE rn = 1
ORDER BY spent DESC;
```
```text
 country |     name      |  spent  
---------+---------------+---------
 USA     | George Miller | 2597.00
 India   | Kiran Rao     | 2499.99
 China   | Chen Wei      | 1178.00
 Japan   | Hana Sato     |  949.45
 UK      | Ben Carter    |  391.45
 Spain   | Diana Lopez   |  347.99
 Ireland | Liam O'Brien  |  135.50
(7 rows)
```

`row_number()` guarantees exactly one row per country, and the tiebreaker `joined_on` makes the
choice deterministic and matches the business rule.
:::

:::exercise Running revenue for the year
Finance wants a list of non-cancelled orders in date order with each order's total and the
cumulative revenue for the year so far, plus each order's share of the year's total. Show the
first five orders.

**Solution**

```sql
WITH order_totals AS (
  SELECT o.id, o.ordered_at::date AS day, sum(oi.quantity * oi.unit_price) AS total
  FROM orders o
  JOIN order_items oi ON oi.order_id = o.id
  WHERE o.status <> 'cancelled'
  GROUP BY o.id
)
SELECT id, day, total,
       sum(total) OVER (ORDER BY day, id ROWS UNBOUNDED PRECEDING) AS running,
       round(100 * total / sum(total) OVER (), 2) AS pct_of_year
FROM order_totals
ORDER BY day, id
LIMIT 5;
```
```text
 id |    day     |  total  | running | pct_of_year 
----+------------+---------+---------+-------------
  1 | 2025-01-05 | 1524.98 | 1524.98 |       13.22
  2 | 2025-01-12 |   84.49 | 1609.47 |        0.73
  3 | 2025-01-20 | 1048.00 | 2657.47 |        9.09
  4 | 2025-02-02 |   37.98 | 2695.45 |        0.33
  6 | 2025-02-14 | 1112.50 | 3807.95 |        9.64
(5 rows)
```

The running total uses `ROWS` with a unique ordering (`day, id`), so it increases one order at a
time even when two orders share a day. `sum(total) OVER ()` is computed over all rows before the
`LIMIT`, so the percentage is of the whole year, not of the five rows shown.
:::

:::exercise Spot price drops
The pricing team suspects that some products were sold at different prices over time. For each
order line, show the product, the order date, the unit price paid, the price paid in that
product's previous sale, and flag lines where the price went down. Show only products that were
sold more than once.

**Solution**

```sql
WITH sales AS (
  SELECT p.name, o.ordered_at::date AS day, oi.unit_price,
         lag(oi.unit_price) OVER (PARTITION BY oi.product_id
                                  ORDER BY o.ordered_at) AS prev_price,
         count(*) OVER (PARTITION BY oi.product_id) AS times_sold
  FROM order_items oi
  JOIN orders o   ON o.id = oi.order_id
  JOIN products p ON p.id = oi.product_id
)
SELECT name, day, unit_price, prev_price,
       unit_price < prev_price AS dropped
FROM sales
WHERE times_sold > 1 AND name LIKE 'Laptop%'
ORDER BY name, day;
```
```text
     name      |    day     | unit_price | prev_price | dropped 
---------------+------------+------------+------------+---------
 Laptop Air 13 | 2025-02-14 |     999.00 |            |
 Laptop Air 13 | 2025-05-10 |     949.00 |     999.00 | t
 Laptop Air 13 | 2025-11-15 |     999.00 |     949.00 | f
 Laptop Pro 14 | 2025-01-05 |    1499.00 |            |
 Laptop Pro 14 | 2025-06-20 |    1499.00 |    1499.00 | f
 Laptop Pro 14 | 2025-08-19 |    1449.00 |    1499.00 | t
(6 rows)
```

`lag` looks at the previous sale of the **same** product thanks to `PARTITION BY product_id`.
The `count(*) OVER (PARTITION BY …)` adds "times sold" to every row, so the outer query can
filter on it. (We show only laptops to keep the output short; remove the `LIKE` to see all.)
:::

:::exercise Salary bands
HR wants every employee placed into one of three pay bands (1 = top third) across the company,
together with the gap between their salary and the next higher salary.

**Solution**

```sql
SELECT name, salary,
       ntile(3) OVER (ORDER BY salary DESC, id) AS band,
       lag(salary) OVER (ORDER BY salary DESC, id) - salary AS gap_to_next_higher
FROM employees
ORDER BY salary DESC, id;
```
```text
     name     |  salary   | band | gap_to_next_higher 
--------------+-----------+------+--------------------
 Maya Singh   | 250000.00 |    1 |
 Omar Haddad  | 210000.00 |    1 |           40000.00
 Priya Nair   | 160000.00 |    1 |           50000.00
 Lucas Martin | 150000.00 |    1 |           10000.00
 Sofia Rossi  | 135000.00 |    2 |           15000.00
 Noah Kim     | 125000.00 |    2 |           10000.00
 Tom Becker   | 110000.00 |    2 |           15000.00
 Aiko Tanaka  | 110000.00 |    2 |               0.00
 Grace Lee    |  95000.00 |    3 |           15000.00
 Emma Wilson  |  72000.00 |    3 |           23000.00
 Ravi Kumar   |  70000.00 |    3 |            2000.00
 Daniel Park  |  65000.00 |    3 |            5000.00
(12 rows)
```

`ntile(3)` splits 12 rows into three bands of 4. `lag` in the same descending order looks at the
person just above. The tie between Tom and Aiko shows a gap of 0, and the `id` tiebreaker keeps
the order stable.
:::

:::remember
- A window function computes over related rows but keeps every row; the `OVER` clause makes it.
- `PARTITION BY` restarts the calculation per group; `ORDER BY` sorts inside it and turns
  aggregates into running totals.
- Windows run after `WHERE`/`GROUP BY`/`HAVING`: filter on them in an outer query.
- `row_number` (unique), `rank` (ties, gaps), `dense_rank` (ties, no gaps); always add a unique
  tiebreaker when the choice matters.
- `lag`/`lead` look at neighbouring rows of the partition; `first_value`/`last_value`/`nth_value`
  look inside the frame.
- Default frame with `ORDER BY` is `RANGE UNBOUNDED PRECEDING … CURRENT ROW`: peers share values,
  and `last_value` returns the current row. Write frames explicitly.
- `ROWS` counts rows, `RANGE` measures values (intervals for time windows), `GROUPS` counts peer
  groups; `EXCLUDE CURRENT ROW` compares a row with the others.
- Top-N per group = rank in a CTE, filter outside; PostgreSQL 15+ stops early with a run
  condition.
:::
