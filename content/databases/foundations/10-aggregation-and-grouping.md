# Aggregation and GROUP BY

:::goals
- Summarise many rows into one value with `COUNT`, `SUM`, `AVG`, `MIN` and `MAX`
- Tell `COUNT(*)`, `COUNT(column)` and `COUNT(DISTINCT column)` apart, and handle NULLs in aggregates
- Group rows with `GROUP BY` (one or many columns, or an expression) and follow the "grouped or aggregated" rule
- Filter groups with `HAVING` and explain exactly how it differs from `WHERE`
- Build conditional counts with `FILTER (WHERE …)` and `CASE`
- Collect values with `string_agg`, `array_agg`, `bool_and` and `bool_or`, ordered inside the aggregate
- Write classic business reports on the shop data: revenue per month, best customers, top products
:::

## From Rows to Answers

Until now every query returned rows that already existed in the table. Real questions are
usually about **summaries**: "How many customers do we have?", "What did we sell in March?",
"Which product earns the most?". Nobody wants 42 order lines; they want one number, or one
number per month.

:::eli10 Counting sweets in jars
Tip a bag of sweets onto the table. "How many sweets?" is one answer for the whole pile:
that is an **aggregate**. Now sort them into piles by colour first, and count each pile:
"red 7, green 4, yellow 9". Sorting into piles is **GROUP BY**. Then you can say "only tell
me about colours with more than 5 sweets": that is **HAVING**.
:::

An **aggregate function** takes many values (one from each row) and returns one value. The
five you will use every day are `COUNT`, `SUM`, `AVG`, `MIN` and `MAX`.

## The Five Everyday Aggregates

```sql
SELECT count(*)              AS products,
       sum(stock)            AS units_in_stock,
       round(avg(price), 2)  AS average_price,
       min(price)            AS cheapest,
       max(price)            AS most_expensive
FROM products;
```

```text
 products | units_in_stock | average_price | cheapest | most_expensive
----------+----------------+---------------+----------+----------------
       20 |           1252 |        243.02 |    12.99 |        1499.00
(1 row)
```

Twenty product rows went in; one summary row came out. Some details worth knowing:

- `MIN` and `MAX` work on anything that can be sorted: numbers, text (alphabetical) and dates.
  `max(name)` is the alphabetically last name; `min(joined_on)` is the earliest date.
- `AVG` of a `numeric` column returns a long `numeric` such as `243.0225000000000000`, so wrap
  it in `round(…, 2)` for display.
- `SUM` of an `integer` column returns `bigint` (so totals do not overflow), and `AVG` of
  integers returns `numeric`, so `avg(stock)` does **not** suffer from integer division.

```sql
SELECT min(joined_on) AS first_customer,
       max(joined_on) AS latest_customer,
       min(name)      AS first_name_alphabetically
FROM customers;
```

```text
 first_customer | latest_customer | first_name_alphabetically
----------------+-----------------+---------------------------
 2024-01-15     | 2025-02-14      | Asha Patel
(1 row)
```

### COUNT(*) vs COUNT(column) vs COUNT(DISTINCT column)

These three look alike and answer different questions:

| Form | Counts |
|---|---|
| `count(*)` | Rows, all of them |
| `count(city)` | Rows where `city` is **not NULL** |
| `count(DISTINCT country)` | Different non-NULL values of `country` |

```sql
SELECT count(*)                AS customers,
       count(city)             AS with_a_city,
       count(DISTINCT country) AS countries
FROM customers;
```

```text
 customers | with_a_city | countries
-----------+-------------+-----------
        12 |          10 |         9
(1 row)
```

Two customers (Fatima Khan and Ivan Petrov) have no city, so `count(city)` is 10. The twelve
customers come from nine different countries.

### Aggregates skip NULLs

Every aggregate except `count(*)` **ignores NULL values**. Usually that is what you want, but
it can surprise you:

```sql
-- db: empty
CREATE TABLE scores (player text, points integer);
INSERT INTO scores VALUES ('Ana', 10), ('Bo', 20), ('Cy', NULL);

SELECT count(*)              AS players,
       count(points)         AS with_points,
       sum(points)           AS total,
       avg(points)           AS avg_ignoring_null,
       sum(points) / count(*) AS avg_if_null_is_zero
FROM scores;
```

```text
 players | with_points | total |  avg_ignoring_null  | avg_if_null_is_zero
---------+-------------+-------+---------------------+---------------------
       3 |           2 |    30 | 15.0000000000000000 |                  10
(1 row)
```

`avg(points)` is 15 (30 divided by the 2 known scores), not 10. If a NULL should count as
zero, say so: `avg(coalesce(points, 0))`. (Also notice `sum(points) / count(*)` divides two
integers, so it truncates: a reminder to use `avg` or cast to `numeric`.)

:::warning SUM of no rows is NULL, not 0
When no rows match, `count(*)` returns 0, but `sum`, `avg`, `min` and `max` return **NULL**.
Your JavaScript then receives `null` where it expected a number. Wrap totals in `coalesce`:
:::

```sql
SELECT count(*)                AS how_many,
       sum(price)              AS raw_sum,
       coalesce(sum(price), 0) AS safe_sum
FROM products
WHERE price > 5000;
```

```text
 how_many | raw_sum | safe_sum
----------+---------+----------
        0 |         |        0
(1 row)
```

## GROUP BY: One Answer Per Group

An aggregate on its own gives one answer for the whole table. `GROUP BY` splits the rows
into groups first and gives one answer **per group**. How many customers live in each
country?

```sql
SELECT country, count(*) AS customers
FROM customers
GROUP BY country
ORDER BY customers DESC, country;
```

```text
 country  | customers
----------+-----------
 India    |         3
 USA      |         2
 Bulgaria |         1
 China    |         1
 Ireland  |         1
 Italy    |         1
 Japan    |         1
 Spain    |         1
 UK       |         1
(9 rows)
```

Here is what happens, step by step:

```text
 customers rows            GROUP BY country           one row per group
 ------------------        ------------------         ------------------
 Asha     India     -->    India:  Asha, Fatima, -->  India     3
 Fatima   India               Kiran
 Kiran    India            USA:    Ethan, George -->  USA       2
 Ethan    USA              UK:     Ben           -->  UK        1
 George   USA              ...                        ...
 Ben      UK
 ...
```

How many orders are in each status?

```sql
SELECT status, count(*) AS orders
FROM orders
GROUP BY status
ORDER BY orders DESC;
```

```text
  status   | orders
-----------+--------
 delivered |     17
 paid      |      3
 pending   |      3
 shipped   |      3
 cancelled |      2
(5 rows)
```

### The golden rule: grouped or aggregated

After grouping, each output row stands for a whole group. So every column in `SELECT` must
be either **in the `GROUP BY`** (the same for the whole group) or **inside an aggregate**
(summarised over the group). Anything else is ambiguous: if you group by country, which of
India's three customer names should appear?

```sql
-- expect: error
SELECT country, name, count(*)
FROM customers
GROUP BY country;
```

```text
ERROR:  column "customers.name" must appear in the GROUP BY clause or be used in an aggregate function
```

PostgreSQL refuses to guess. Either add `name` to the `GROUP BY` (then each group is one
person, which is pointless here) or aggregate it, for example with `min(name)` or
`string_agg(name, ', ')` (shown later in this chapter).

:::concept The primary key exception
If you `GROUP BY` a table's **primary key**, PostgreSQL knows every other column of that row
is the same within the group (each group is exactly one row of that table). So it lets you
select those columns without listing them. This is called **functional dependency**:

```sql
SELECT c.id, c.name, c.city, count(*) AS orders
FROM customers AS c
JOIN orders AS o ON o.customer_id = c.id
GROUP BY c.id
ORDER BY orders DESC, c.id
LIMIT 3;
```

```text
 id |    name    |   city   | orders
----+------------+----------+--------
  1 | Asha Patel | Mumbai   |      4
  2 | Ben Carter | London   |      3
  3 | Chen Wei   | Shanghai |      3
(3 rows)
```

`c.name` and `c.city` are allowed because `c.id` is the primary key of `customers`. (The
`JOIN` attaches each customer's orders; the next chapter explains joins fully.) MySQL in its
old default mode let you select *any* ungrouped column and silently picked a random value;
PostgreSQL only allows it when the answer is guaranteed.
:::

### Grouping by several columns

With several columns, a group is each **combination** of values. Customers per country and
city:

```sql
SELECT country, city, count(*) AS customers
FROM customers
WHERE country IN ('India', 'USA')
GROUP BY country, city
ORDER BY country, city;
```

```text
 country |   city    | customers
---------+-----------+-----------
 India   | Bengaluru |         1
 India   | Mumbai    |         1
 India   |           |         1
 USA     | Austin    |         1
 USA     | New York  |         1
(5 rows)
```

Notice the row with an empty city: **NULL forms its own group**. For grouping, all NULLs
are put together (even though `NULL = NULL` is not true in a `WHERE`).

### Grouping by an expression

You can group by a calculation, not only a column. `date_trunc('month', ordered_at)` cuts a
timestamp down to the start of its month (the Functions chapter covers date functions), so
grouping by it gives one row per month:

```sql
SELECT date_trunc('month', ordered_at)::date AS month,
       count(*) AS orders
FROM orders
WHERE ordered_at < '2025-05-01'
GROUP BY date_trunc('month', ordered_at)
ORDER BY month;
```

```text
   month    | orders
------------+--------
 2025-01-01 |      3
 2025-02-01 |      3
 2025-03-01 |      3
 2025-04-01 |      2
(4 rows)
```

:::tip GROUP BY 1, 2 and output names
PostgreSQL also accepts `GROUP BY 1` (the first `SELECT` column) and `GROUP BY month`
(an output alias). Both are handy when exploring. In code that others maintain, many teams
prefer writing the expression or column out, because `GROUP BY 1` silently changes meaning
when someone reorders the `SELECT` list.
:::

## WHERE vs HAVING

Both filter, but at different moments:

- `WHERE` filters **rows**, before grouping. It cannot use aggregates, because the groups do
  not exist yet.
- `HAVING` filters **groups**, after grouping. It usually uses aggregates.

The full logical order of a query (extending the one from the SELECT chapter) is:

```mermaid
flowchart LR
  A["FROM and JOIN"] --> B["WHERE - filter rows"]
  B --> C["GROUP BY - make groups"]
  C --> D["HAVING - filter groups"]
  D --> E["SELECT - compute columns"]
  E --> F["ORDER BY"]
  F --> G["LIMIT"]
```

Which customers placed more than two orders that were not cancelled?

```sql
SELECT customer_id, count(*) AS orders
FROM orders
WHERE status <> 'cancelled'      -- row filter: drop cancelled orders first
GROUP BY customer_id
HAVING count(*) > 2              -- group filter: keep big groups only
ORDER BY orders DESC, customer_id;
```

```text
 customer_id | orders
-------------+--------
           1 |      4
           2 |      3
           3 |      3
           5 |      3
           8 |      3
(5 rows)
```

If you try to put the aggregate in `WHERE`, PostgreSQL explains the problem:

```sql
-- expect: error
SELECT customer_id, count(*)
FROM orders
WHERE count(*) > 2
GROUP BY customer_id;
```

```text
ERROR:  aggregate functions are not allowed in WHERE
```

:::warning HAVING cannot use SELECT aliases
Because `HAVING` runs before `SELECT`, PostgreSQL does not let you write
`HAVING orders > 2` using the alias from the `SELECT` list. Repeat the expression:
`HAVING count(*) > 2`. (`ORDER BY` runs after `SELECT`, so `ORDER BY orders` is fine.)
:::

:::tip Filter early
A condition that does not need an aggregate belongs in `WHERE`, even if `HAVING` would also
work. `WHERE` throws rows away before the expensive grouping step, and it can use indexes.
`HAVING country = 'India'` gives the same answer as `WHERE country = 'India'`, but does more
work to get there.
:::

## Conditional Aggregation: FILTER and CASE

Often you want several different counts in one row: "for each customer, how many orders were
delivered, how many are open, how many were cancelled". PostgreSQL's `FILTER` clause
restricts one aggregate to the rows that match a condition:

```sql
SELECT customer_id,
       count(*)                                         AS total,
       count(*) FILTER (WHERE status = 'delivered')     AS delivered,
       count(*) FILTER (WHERE status IN ('pending', 'paid', 'shipped')) AS open,
       count(*) FILTER (WHERE status = 'cancelled')     AS cancelled
FROM orders
GROUP BY customer_id
ORDER BY total DESC, customer_id
LIMIT 5;
```

```text
 customer_id | total | delivered | open | cancelled
-------------+-------+-----------+------+-----------
           1 |     4 |         2 |    2 |         0
           2 |     3 |         3 |    0 |         0
           3 |     3 |         2 |    1 |         0
           4 |     3 |         1 |    1 |         1
           5 |     3 |         2 |    1 |         0
(5 rows)
```

This turns rows into columns: a small **pivot table**. The portable way (works in every SQL
database) uses `CASE` inside the aggregate. `CASE` returns a value based on a condition; the
Functions chapter covers it fully.

```sql
SELECT count(*) AS orders,
       sum(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled,
       round(100.0 * count(*) FILTER (WHERE status = 'cancelled') / count(*), 1)
         AS cancelled_pct
FROM orders;
```

```text
 orders | cancelled | cancelled_pct
--------+-----------+---------------
     28 |         2 |           7.1
(1 row)
```

`100.0 *` makes the division use decimals instead of whole numbers (2 / 28 in integers would
be 0). `FILTER` works with every aggregate: `sum(quantity) FILTER (WHERE …)`,
`avg(rating) FILTER (WHERE …)`, and so on. It reads more clearly than `CASE`, so prefer it
in PostgreSQL.

## Collecting Values: string_agg, array_agg, bool_and, bool_or

Not every summary is a number. Sometimes you want "all the names in this group".

### string_agg: join values into one string

`string_agg(value, separator)` glues the group's values together, like JavaScript's
`array.join(", ")`. Add `ORDER BY` **inside** the brackets to control the order:

```sql
SELECT country,
       string_agg(name, ', ' ORDER BY name) AS customers
FROM customers
GROUP BY country
HAVING count(*) > 1
ORDER BY country;
```

```text
 country |             customers
---------+------------------------------------
 India   | Asha Patel, Fatima Khan, Kiran Rao
 USA     | Ethan Brown, George Miller
(2 rows)
```

### array_agg: collect values into an array

`array_agg` builds a PostgreSQL array, which node-postgres turns into a real JavaScript
array. `DISTINCT` removes duplicates inside the aggregate:

```sql
SELECT o.customer_id,
       array_agg(DISTINCT oi.product_id ORDER BY oi.product_id) AS products_bought
FROM orders AS o
JOIN order_items AS oi ON oi.order_id = o.id
WHERE o.customer_id IN (1, 2, 3)
GROUP BY o.customer_id
ORDER BY o.customer_id;
```

```text
 customer_id |  products_bought
-------------+-------------------
           1 | {1,5,8,9,13}
           2 | {5,9,10,12,15,16}
           3 | {3,7,8,17}
(3 rows)
```

### bool_and and bool_or: all or any

`bool_and(condition)` is true when the condition is true for **every** row in the group, like
JavaScript's `array.every()`. `bool_or` is true when it is true for **at least one** row,
like `array.some()`.

```sql
SELECT category_id,
       count(*)            AS products,
       bool_and(stock > 0) AS all_in_stock,
       bool_or(stock = 0)  AS any_sold_out
FROM products
WHERE category_id IS NOT NULL
GROUP BY category_id
ORDER BY category_id;
```

```text
 category_id | products | all_in_stock | any_sold_out
-------------+----------+--------------+--------------
           3 |        4 | f            | t
           4 |        2 | t            | f
           5 |        2 | f            | t
           6 |        4 | t            | f
           7 |        3 | t            | f
           8 |        2 | t            | f
           9 |        2 | t            | f
(7 rows)
```

Categories 3 (Home & Kitchen) and 5 (Phones) each have a sold-out product.

:::note JSON aggregates
`json_agg` and `jsonb_agg` collect rows into a JSON array, and `jsonb_object_agg` builds a
JSON object. They are how many APIs return nested data straight from PostgreSQL. Volume 2's
JSON chapter covers them.
:::

## More Aggregates Worth Knowing

### Median, mode and spread

The average can lie. If nine people earn 50,000 and one earns 5,000,000, the average salary
is about 545,000, which describes nobody. The **median** (the middle value when sorted) is
much more honest for skewed data such as salaries, prices and response times.

PostgreSQL computes it with an **ordered-set aggregate**: you say which value you want
(`0.5` means "halfway") and, in `WITHIN GROUP (ORDER BY …)`, how to sort the values.

```sql
SELECT round(avg(salary))                                   AS mean,
       percentile_cont(0.5) WITHIN GROUP (ORDER BY salary) AS median,
       mode() WITHIN GROUP (ORDER BY department)           AS most_common_dept,
       round(stddev(salary))                                AS spread
FROM employees;
```

```text
  mean  | median | most_common_dept | spread
--------+--------+------------------+--------
 129333 | 117500 | Engineering      |  56696
(1 row)
```

The CEO's and CTO's large salaries pull the mean (129,333) well above the median (117,500).

- `percentile_cont(0.5)` gives the median; `0.95` gives the 95th percentile, the number
  engineers use for "p95 latency". `percentile_cont` interpolates between two middle values;
  `percentile_disc` always returns a real value from the data.
- `mode()` returns the most frequent value.
- `stddev` (standard deviation) measures how spread out the values are: small means
  everyone is close to the average.

### GROUP BY without aggregates is DISTINCT

`SELECT country FROM customers GROUP BY country` returns each country once, exactly like
`SELECT DISTINCT country FROM customers`. Use `DISTINCT` when you just want unique values
and `GROUP BY` when you are also computing something per group. They often produce the same
plan inside PostgreSQL.

:::warning DISTINCT is not a fix for wrong joins
If a query returns duplicate rows you did not expect, adding `DISTINCT` hides the symptom
but not the cause, and it costs a sort or hash of the whole result. Usually the real
problem is a join that matches more rows than you thought. Find out why first (next
chapter).
:::

## Classic Reports on the Shop Data

Let's put it together. These are the reports every shop owner asks for. All of them need
information from more than one table, so they use `JOIN … ON …`, which attaches matching
rows from another table (fully explained in the next chapter). For now read
`JOIN order_items AS oi ON oi.order_id = o.id` as "for each order, attach its order lines".

Revenue is the money customers paid: `quantity * unit_price` for each order line. We leave
out cancelled orders.

### Revenue per month

```sql
SELECT date_trunc('month', o.ordered_at)::date   AS month,
       count(DISTINCT o.id)                      AS orders,
       sum(oi.quantity * oi.unit_price)          AS revenue
FROM orders AS o
JOIN order_items AS oi ON oi.order_id = o.id
WHERE o.status <> 'cancelled'
GROUP BY date_trunc('month', o.ordered_at)
ORDER BY month;
```

```text
   month    | orders | revenue
------------+--------+---------
 2025-01-01 |      3 | 2657.47
 2025-02-01 |      2 | 1150.48
 2025-03-01 |      3 | 1865.96
 2025-04-01 |      2 |  178.99
 2025-05-01 |      3 | 1245.48
 2025-06-01 |      2 |  197.99
 2025-07-01 |      2 |  987.00
 2025-08-01 |      2 | 1617.98
 2025-09-01 |      2 |  153.00
 2025-10-01 |      2 |  166.48
 2025-11-01 |      3 | 1314.46
(11 rows)
```

Notice `count(DISTINCT o.id)`, not `count(*)`. After the join there is one row per **order
line**, so `count(*)` would count lines. An order with three lines would be counted three
times. This "join multiplies rows" effect is called **fan-out**, and the Joins chapter
treats it in depth because it silently breaks a lot of reports.

### Best customers

```sql
SELECT c.name,
       count(DISTINCT o.id)              AS orders,
       sum(oi.quantity * oi.unit_price)  AS spent
FROM customers AS c
JOIN orders AS o       ON o.customer_id = c.id
JOIN order_items AS oi ON oi.order_id = o.id
WHERE o.status <> 'cancelled'
GROUP BY c.id
ORDER BY spent DESC
LIMIT 5;
```

```text
     name      | orders |  spent
---------------+--------+---------
 George Miller |      2 | 2597.00
 Kiran Rao     |      2 | 2499.99
 Asha Patel    |      4 | 1931.94
 Ethan Brown   |      3 | 1254.99
 Chen Wei      |      3 | 1178.00
(5 rows)
```

Asha placed the most orders, but George and Kiran spent more: fewer orders, pricier items.

### Top products

```sql
SELECT p.name,
       sum(oi.quantity)                  AS units,
       sum(oi.quantity * oi.unit_price)  AS revenue,
       round(avg(oi.unit_price), 2)      AS avg_price_paid
FROM products AS p
JOIN order_items AS oi ON oi.product_id = p.id
JOIN orders AS o       ON o.id = oi.order_id
WHERE o.status <> 'cancelled'
GROUP BY p.id
ORDER BY revenue DESC
LIMIT 5;
```

```text
            name             | units | revenue | avg_price_paid
-----------------------------+-------+---------+----------------
 Phone X                     |     4 | 3176.00 |         792.33
 Laptop Pro 14               |     2 | 2948.00 |        1474.00
 Laptop Air 13               |     3 | 2947.00 |         982.33
 Noise-Cancelling Headphones |     3 |  737.00 |         245.67
 Mechanical Keyboard         |     3 |  263.00 |          87.67
(5 rows)
```

`avg_price_paid` is lower than the list price for some products, because a few orders were
placed at a discount (`unit_price` stores the price actually paid).

### Average order value

"Average order value" is total revenue divided by the number of orders. Because of fan-out
you cannot just `avg(quantity * unit_price)` (that is the average **line**). Divide the
revenue by the distinct order count:

```sql
SELECT round(sum(oi.quantity * oi.unit_price) / count(DISTINCT o.id), 2)
         AS avg_order_value,
       round(avg(oi.quantity * oi.unit_price), 2) AS avg_line_value_wrong
FROM orders AS o
JOIN order_items AS oi ON oi.order_id = o.id
WHERE o.status <> 'cancelled';
```

```text
 avg_order_value | avg_line_value_wrong
-----------------+----------------------
          443.67 |               288.38
(1 row)
```

The two numbers differ a lot. Always ask "one row per what?" before you aggregate.

## Under the Hood

:::concept How PostgreSQL computes GROUP BY
PostgreSQL has two main strategies, and the planner picks one based on its estimates:

- **HashAggregate**: read the rows once and keep a hash table (like a JavaScript `Map`)
  from group key to running totals. Fast when the number of groups fits in memory
  (`work_mem`).
- **Sort + GroupAggregate**: sort the rows by the group key, then walk through them, closing
  a group each time the key changes. Good when the input is already sorted (for example by an
  index) or when there are too many groups for memory.

Each aggregate keeps a small **state** per group (for `avg`: a running sum and count) and
produces its final value at the end. You can see the choice with `EXPLAIN`:

```sql
EXPLAIN (COSTS OFF)
SELECT status, count(*) FROM orders GROUP BY status;
```

```text
        QUERY PLAN
--------------------------
 HashAggregate
   Group Key: status
   ->  Seq Scan on orders
(3 rows)
```

Volume 3 teaches you to read these plans.
:::

:::warning count(*) on a huge table is not free
Unlike some databases, PostgreSQL does not keep a stored row count for each table. Because
of MVCC (different transactions can see different rows), `SELECT count(*) FROM big_table`
must actually visit rows (or an index). On 100 million rows that takes seconds. For a rough
number on a dashboard, the planner's estimate is instant:
`SELECT reltuples FROM pg_class WHERE relname = 'orders';`.
:::

A few more traps senior engineers watch for:

- **Average of averages is wrong.** The average of three monthly averages is not the yearly
  average unless every month has the same number of rows. Aggregate from the raw rows.
- **Rounding too early.** Round in the final `SELECT`, not inside sums, or the small errors
  add up.
- **`count(column)` after an outer join** counts matches and skips NULLs, which is often
  exactly what you want ("customers with zero orders"). The Joins chapter shows this.
- **Beyond GROUP BY.** Subtotals and grand totals in one query (`ROLLUP`, `GROUPING SETS`)
  and per-row comparisons such as running totals (**window functions**) are in Volume 2.

## Practice

:::question Q1. Customers table: 12 rows, 2 with NULL city. What do count(*) and count(city) return?
**Answer:** `count(*)` returns 12 (all rows) and `count(city)` returns 10 (only rows where
`city` is not NULL).
:::

:::question Q2. What is the difference between WHERE and HAVING?
**Answer:** `WHERE` filters individual rows **before** grouping and cannot use aggregates.
`HAVING` filters whole groups **after** grouping and usually uses aggregates, for example
`HAVING count(*) > 2`. Put any condition that does not need an aggregate in `WHERE`.
:::

:::question Q3. Why does `SELECT country, name, count(*) FROM customers GROUP BY country` fail?
**Answer:** Each output row represents a whole country group, but a group contains several
names, so PostgreSQL cannot know which `name` to show. Every selected column must be in the
`GROUP BY` or inside an aggregate (for example `string_agg(name, ', ')`).
:::

:::question Q4. A scores column holds 10, 20 and NULL. What do avg and sum return?
**Answer:** `sum` returns 30 and `avg` returns 15. Aggregates ignore NULLs, so the average
is 30 / 2. Use `avg(coalesce(points, 0))` if NULL should count as zero (giving 10).
:::

:::question Q5. What does `SELECT sum(price) FROM products WHERE price < 0;` return?
**Answer:** A single row containing NULL. No rows match, and `sum` of no rows is NULL (only
`count` returns 0). Use `coalesce(sum(price), 0)` when your code expects a number.
:::

:::question Q6. Why use count(DISTINCT o.id) instead of count(*) after joining orders to order_items?
**Answer:** The join produces one row per order **line**, so `count(*)` counts lines, and an
order with three lines is counted three times (fan-out). `count(DISTINCT o.id)` counts each
order once.
:::

:::question Q7. How many statuses (cancelled excluded) have at least 3 orders?
**Answer:** Four. The query is `SELECT status, count(*) FROM orders WHERE status <>
'cancelled' GROUP BY status HAVING count(*) >= 3;` and it returns `delivered` (17), `paid` (3), `pending` (3) and `shipped` (3).
`cancelled` is removed by `WHERE` before grouping, and every remaining status has at least 3
orders.
:::

:::question Q8. What do bool_and and bool_or correspond to in JavaScript?
**Answer:** `bool_and(condition)` is like `array.every(…)`: true only if the condition holds
for every row in the group. `bool_or(condition)` is like `array.some(…)`: true if it holds
for at least one row.
:::

:::exercise Review summary for the product team
The product team wants, for every product that has at least two reviews, the number of
reviews, the average rating (one decimal place), the lowest rating, and the date of the
latest review. Sort by average rating, best first.

**Solution**

```sql
SELECT p.name,
       count(*)                                  AS reviews,
       round(avg(r.rating), 1)                   AS avg_rating,
       min(r.rating)                             AS worst,
       max(r.created_at)::date                   AS latest
FROM reviews AS r
JOIN products AS p ON p.id = r.product_id
GROUP BY p.id
HAVING count(*) >= 2
ORDER BY avg_rating DESC, p.name;
```

```text
           name            | reviews | avg_rating | worst |   latest
---------------------------+---------+------------+-------+------------
 Laptop Air 13             |       2 |        4.5 |     4 | 2025-05-20
 Laptop Pro 14             |       2 |        4.5 |     4 | 2025-08-30
 Learning SQL Step by Step |       2 |        4.5 |     4 | 2025-08-15
 Mechanical Keyboard       |       2 |        3.5 |     3 | 2025-04-30
 Phone X                   |       2 |        3.0 |     2 | 2025-03-25
(5 rows)
```

`GROUP BY p.id` makes one group per product (and lets us select `p.name` thanks to the
primary key rule). `HAVING count(*) >= 2` keeps only products with two or more reviews.
`max` works on timestamps too, and `::date` trims the time for display. Ties in the average
are broken by name thanks to the second `ORDER BY` column.
:::

:::exercise Salary report for HR
HR needs one row per department with: the number of employees, the total payroll, the
average salary rounded to whole numbers, and the first names of everyone
in the department in alphabetical order. Only include departments with more than one person.

**Solution**

```sql
SELECT department,
       count(*)                              AS people,
       sum(salary)                           AS payroll,
       round(avg(salary))                    AS avg_salary,
       string_agg(split_part(name, ' ', 1), ', ' ORDER BY name) AS team
FROM employees
GROUP BY department
HAVING count(*) > 1
ORDER BY payroll DESC;
```

```text
 department  | people |  payroll  | avg_salary |                team
-------------+--------+-----------+------------+-------------------------------------
 Engineering |      6 | 840000.00 |     140000 | Aiko, Lucas, Noah, Omar, Sofia, Tom
 Sales       |      4 | 397000.00 |      99250 | Emma, Grace, Priya, Ravi
(2 rows)
```

Management and Support have one person each, so `HAVING` drops them. `round(x)` with no
second argument rounds to a whole number, and `split_part(name, ' ', 1)` takes the text
before the first space (the Functions chapter covers string functions). The `ORDER BY` inside `string_agg` sorts the names
within each department; the outer `ORDER BY` sorts the departments.
:::

:::exercise Order status dashboard per month
The operations dashboard needs, for each month of 2025, the number of orders, how many were
delivered, how many are still open (pending, paid or shipped), and how many were
cancelled. Show only months that had at least one cancellation or open order.

**Solution**

```sql
SELECT to_char(ordered_at, 'YYYY-MM')                    AS month,
       count(*)                                          AS orders,
       count(*) FILTER (WHERE status = 'delivered')      AS delivered,
       count(*) FILTER (WHERE status IN ('pending', 'paid', 'shipped')) AS open,
       count(*) FILTER (WHERE status = 'cancelled')      AS cancelled
FROM orders
GROUP BY to_char(ordered_at, 'YYYY-MM')
HAVING count(*) FILTER (WHERE status <> 'delivered') > 0
ORDER BY month;
```

```text
  month  | orders | delivered | open | cancelled
---------+--------+-----------+------+-----------
 2025-02 |      3 |         2 |    0 |         1
 2025-05 |      3 |         2 |    1 |         0
 2025-06 |      3 |         2 |    0 |         1
 2025-08 |      2 |         1 |    1 |         0
 2025-09 |      2 |         0 |    2 |         0
 2025-10 |      2 |         0 |    2 |         0
 2025-11 |      3 |         0 |    3 |         0
(7 rows)
```

`to_char(ordered_at, 'YYYY-MM')` turns each timestamp into text like `2025-03`, so grouping
by it gives one group per month (the Functions chapter explains `to_char`). `HAVING` can use
`FILTER` too: it keeps months where at least one order is not delivered.
:::

:::exercise Category shopping basket
Marketing wants to know, for each product category, how many units were sold, from how many different orders, and
the list of distinct product names sold, for non-cancelled orders. Show categories with
revenue over 500, highest revenue first.

**Solution**

```sql
SELECT c.name                                       AS category,
       sum(oi.quantity)                             AS units,
       count(DISTINCT oi.order_id)                  AS orders,
       sum(oi.quantity * oi.unit_price)             AS revenue,
       string_agg(DISTINCT p.name, ', ' ORDER BY p.name) AS products
FROM order_items AS oi
JOIN orders AS o     ON o.id = oi.order_id
JOIN products AS p   ON p.id = oi.product_id
JOIN categories AS c ON c.id = p.category_id
WHERE o.status <> 'cancelled'
GROUP BY c.id
HAVING sum(oi.quantity * oi.unit_price) > 500
ORDER BY revenue DESC;
```

```text
 category | units | orders | revenue |                    products
----------+-------+--------+---------+------------------------------------------------
 Laptops  |     5 |      5 | 5895.00 | Laptop Air 13, Laptop Pro 14
 Phones   |     4 |      3 | 3176.00 | Phone X
 Audio    |     7 |      6 |  976.96 | Bluetooth Speaker, Noise-Cancelling Headphones
(3 rows)
```

`string_agg(DISTINCT …)` lists each product once even if it appears in many orders. When you
use `DISTINCT` inside an aggregate, the `ORDER BY` inside it must use the same expression
(`p.name`). Grouping by `c.id` keeps two categories with the same name apart and lets us
select `c.name`.
:::

:::remember
- Aggregates turn many rows into one value: `count`, `sum`, `avg`, `min`, `max`.
- `count(*)` counts rows, `count(col)` counts non-NULL values, `count(DISTINCT col)` counts
  different values. All aggregates except `count(*)` ignore NULLs.
- `sum`/`avg`/`min`/`max` of zero rows return NULL; use `coalesce(sum(x), 0)`.
- `GROUP BY` makes one output row per group; every selected column must be grouped or
  aggregated (grouping by a primary key lets you select that table's other columns).
- `WHERE` filters rows before grouping; `HAVING` filters groups after. Logical order: FROM →
  WHERE → GROUP BY → HAVING → SELECT → ORDER BY → LIMIT.
- `count(*) FILTER (WHERE …)` builds several conditional counts in one pass (pivots).
- `string_agg`, `array_agg`, `bool_and`, `bool_or` summarise non-numeric data; put
  `ORDER BY` inside the brackets to order the collected values.
- After a join, ask "one row per what?": fan-out inflates `count(*)` and sums.
:::
