# Subqueries and Set Operations

:::goals
- Put a query inside another query: scalar subqueries, subqueries in `WHERE`, `SELECT` and `FROM`
- Filter with `IN`, `NOT IN`, `EXISTS`, `NOT EXISTS`, `ANY` and `ALL`
- Avoid the `NOT IN` + NULL trap that silently returns no rows
- Write correlated subqueries and explain how they differ from plain ones
- Use derived tables to aggregate in two steps (aggregates of aggregates)
- Combine result sets with `UNION`, `UNION ALL`, `INTERSECT` and `EXCEPT`
- Choose between a JOIN, `EXISTS` and `IN`, putting readability first
:::

## A Question Inside a Question

Some questions need an answer to another question first. "Which products cost more than the
average product?" You cannot write the average as a number in your query, because it
changes whenever prices change. You need to **compute** it inside the query.

:::eli10 Asking a friend first
Your teacher asks: "Who in the class is taller than the average height?" You can't answer
straight away. First you ask a friend to measure everyone and work out the average: 140 cm.
Then you answer the real question: "Everyone taller than 140 cm." The friend's job is a
**subquery**: a small question answered first, whose answer is used inside the big
question.
:::

A **subquery** is a `SELECT` written inside brackets inside another statement. It can appear
almost anywhere a value or a table can: in `WHERE`, in the `SELECT` list, in `FROM`, in
`HAVING`, even inside `INSERT`, `UPDATE` and `DELETE`.

## Scalar Subqueries: One Value

A **scalar** subquery returns exactly one row with one column: a single value. You can use
it anywhere you could write a number or a string.

```sql
SELECT name, price
FROM products
WHERE price > (SELECT avg(price) FROM products)
ORDER BY price DESC;
```

```text
            name             |  price
-----------------------------+---------
 Laptop Pro 14               | 1499.00
 Laptop Air 13               |  999.00
 Phone X                     |  799.00
 Phone Lite                  |  399.00
 Noise-Cancelling Headphones |  249.00
(5 rows)
```

The inner query computes the average (243.02), and the outer query uses it like a constant.
You can also put a scalar subquery in the `SELECT` list, for example to show each product's
difference from the average:

```sql
SELECT name,
       price,
       round(price - (SELECT avg(price) FROM products), 2) AS vs_average
FROM products
WHERE category_id = 5;
```

```text
    name    | price  | vs_average
------------+--------+------------
 Phone X    | 799.00 |     555.98
 Phone Lite | 399.00 |     155.98
(2 rows)
```

Two rules for scalar subqueries:

- **More than one row is an error.** PostgreSQL cannot use a list of values as one value.
- **Zero rows gives NULL.** That is not an error, which can hide bugs.

```sql
-- expect: error
SELECT name FROM products
WHERE price = (SELECT price FROM products WHERE category_id = 7);

SELECT (SELECT name FROM products WHERE price > 5000) AS no_such_product;
```

```text
ERROR:  more than one row returned by a subquery used as an expression

 no_such_product
-----------------

(1 row)
```

## IN and NOT IN: Is It in the List?

A subquery after `IN` may return **many rows** (one column). The condition is true when the
value appears in that list. Which customers have ever ordered a "Phone X"?

```sql
SELECT name
FROM customers
WHERE id IN (
  SELECT o.customer_id
  FROM orders AS o
  JOIN order_items AS oi ON oi.order_id = o.id
  WHERE oi.product_id = 3
)
ORDER BY name;
```

```text
     name
---------------
 Chen Wei
 George Miller
 Hana Sato
(3 rows)
```

George bought Phone X in two different orders, but appears once. That is a big difference
from a join, which would list him once per matching order line. `IN` only asks "is it
there?"; it never multiplies rows. This kind of filter is called a **semi-join**.

`NOT IN` is the opposite: true when the value is **not** in the list.

```sql
SELECT id, name
FROM customers
WHERE id NOT IN (SELECT customer_id FROM orders);
```

```text
 id |    name
----+-------------
  9 | Ivan Petrov
 10 | Julia Rossi
(2 rows)
```

### The NOT IN trap: one NULL ruins everything

That worked because `orders.customer_id` is `NOT NULL`. Now try the same idea on a column
that contains a NULL. Which categories have no products directly in them? The answer should
be Electronics and Books (from the Joins chapter).

```sql
SELECT id, name
FROM categories
WHERE id NOT IN (SELECT category_id FROM products);
```

```text
 id | name
----+------
(0 rows)
```

**Zero rows**, and no error. The Smart Watch has `category_id` NULL, so the list contains a
NULL. Remember three-valued logic from the NULL chapter:

```text
 1 NOT IN (4, 5, 6, NULL)
 = 1 <> 4  AND  1 <> 5  AND  1 <> 6  AND  1 <> NULL
 = TRUE    AND  TRUE    AND  TRUE    AND  UNKNOWN
 = UNKNOWN            -> the row is not returned
```

Because 1 might equal the unknown value, PostgreSQL cannot say it is "not in" the list. For
**every** category the answer is unknown, so nothing comes back. The query looks right, it
runs, and it is silently wrong the day a single NULL appears in the column.

:::warning Prefer NOT EXISTS over NOT IN with a subquery
`NOT IN (subquery)` is only safe if the subquery can never return NULL. You could add
`WHERE category_id IS NOT NULL` inside it, but the robust habit is to use `NOT EXISTS`
(next section), which has no NULL trap and is usually just as fast or faster. `NOT IN` with
a short literal list you control, like `status NOT IN ('cancelled', 'pending')`, is fine.
:::

## EXISTS and NOT EXISTS: Is There at Least One?

`EXISTS (subquery)` is true if the subquery returns **at least one row**, and false if it
returns none. It does not care what the rows contain, which is why people write `SELECT 1`
inside.

```sql
SELECT c.id, c.name
FROM categories AS c
WHERE NOT EXISTS (
  SELECT 1
  FROM products AS p
  WHERE p.category_id = c.id
);
```

```text
 id |    name
----+-------------
  1 | Electronics
  2 | Books
(2 rows)
```

The right answer. For each category `c`, the subquery looks for a product whose
`category_id` equals `c.id`. For Electronics there is none, so `NOT EXISTS` is true. The
Smart Watch's NULL never equals any `c.id`, so it simply never matches and cannot poison the
result.

`EXISTS` answers "which customers have written at least one review?" without duplicates:

```sql
SELECT c.name
FROM customers AS c
WHERE EXISTS (SELECT 1 FROM reviews AS r WHERE r.customer_id = c.id)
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

Notice the subquery mentions `c.id`, a column from the **outer** query. That makes it a
correlated subquery, the next topic.

## Correlated Subqueries

A subquery that refers to a column of the outer query is **correlated**. Conceptually it is
run once **for each row** of the outer query, with that row's values plugged in. The
`EXISTS` examples above were correlated. Here is a correlated scalar subquery: each
product's most recent order date.

```sql
SELECT p.name,
       (SELECT max(o.ordered_at)::date
        FROM order_items AS oi
        JOIN orders AS o ON o.id = oi.order_id
        WHERE oi.product_id = p.id) AS last_ordered
FROM products AS p
WHERE p.category_id = 6
ORDER BY p.name;
```

```text
        name         | last_ordered
---------------------+--------------
 Mechanical Keyboard | 2025-08-19
 USB-C Cable         | 2025-11-28
 Webcam HD           |
 Wireless Mouse      | 2025-11-28
(4 rows)
```

For each product row, the inner query finds that product's order lines. Webcam HD has none,
so its subquery returns NULL.

A classic use is comparing a row with **its own group**. Which products cost more than the
average of their own category?

```sql
SELECT p.name, p.category_id, p.price
FROM products AS p
WHERE p.price > (
  SELECT avg(p2.price)
  FROM products AS p2
  WHERE p2.category_id = p.category_id
)
ORDER BY p.category_id, p.price DESC;
```

```text
            name             | category_id |  price
-----------------------------+-------------+---------
 Coffee Grinder              |           3 |  129.00
 Chef's Knife                |           3 |   79.00
 Laptop Pro 14               |           4 | 1499.00
 Phone X                     |           5 |  799.00
 Mechanical Keyboard         |           6 |   89.00
 Webcam HD                   |           6 |   69.00
 The Database Handbook       |           7 |   54.00
 The Silent Harbor           |           8 |   18.99
 Noise-Cancelling Headphones |           9 |  249.00
(9 rows)
```

The same table appears twice, so the inner copy needs its own alias (`p2`). The condition
`p2.category_id = p.category_id` ties the inner average to the outer row's category.

:::concept How PostgreSQL really runs correlated subqueries
"Once per outer row" is the meaning, not necessarily the method. The planner rewrites many
`EXISTS`, `NOT EXISTS` and `IN` subqueries into **semi-joins** and **anti-joins**, using the
same hash and merge algorithms as normal joins:

```sql
EXPLAIN (COSTS OFF)
SELECT c.id
FROM customers AS c
WHERE NOT EXISTS (SELECT 1 FROM orders AS o WHERE o.customer_id = c.id);
```

```text
             QUERY PLAN
-------------------------------------
 Hash Anti Join
   Hash Cond: (c.id = o.customer_id)
   ->  Seq Scan on customers c
   ->  Hash
         ->  Seq Scan on orders o
(5 rows)
```

"Hash Anti Join": one pass over each table, not one subquery per customer. Correlated
**scalar** subqueries in the `SELECT` list are often not rewritten, so they really do run
once per row (as a "SubPlan"). On 20 products that is nothing; on a million rows with no
index on the inner table it can be very slow. In that case, rewrite it as a join to a
derived table (later in this chapter) or a `LATERAL` join (Volume 2).
:::

## ANY and ALL

`ANY` and `ALL` compare a value with **every** value a subquery returns, using any operator
(`=`, `<`, `>`, `<>` and so on).

- `x > ANY (subquery)`: true if `x` is greater than **at least one** value.
- `x > ALL (subquery)`: true if `x` is greater than **every** value.
- `x = ANY (subquery)` means exactly the same as `x IN (subquery)`.

Which products are more expensive than every product in the Audio category (9)?

```sql
SELECT name, price
FROM products
WHERE price > ALL (SELECT price FROM products WHERE category_id = 9)
ORDER BY price DESC;
```

```text
     name      |  price
---------------+---------
 Laptop Pro 14 | 1499.00
 Laptop Air 13 |  999.00
 Phone X       |  799.00
 Phone Lite    |  399.00
(4 rows)
```

The most expensive audio product costs 249.00, so this is the same as
`price > (SELECT max(price) …)`, which many people find clearer.

:::warning ALL on an empty list is true
`x > ALL (empty set)` is **true** for every `x` ("greater than all of none" holds trivially),
and `x > ANY (empty set)` is false. If a filter subquery can return no rows, `ALL` will let
every row through. And like `NOT IN`, `ALL` becomes unknown if the list contains a NULL and
no value makes it false.
:::

`= ANY` is very common with **arrays**, especially from application code. Instead of
building `IN ($1, $2, $3, …)` with a changing number of placeholders, send one array:

```js
import pg from "pg";
const pool = new pg.Pool();

const ids = [3, 8, 12]; // from the shopping cart
const { rows } = await pool.query(
  "SELECT id, name, price FROM products WHERE id = ANY($1)",
  [ids] // node-postgres sends a JavaScript array as a PostgreSQL array
);
console.log(rows);
```

```sql
SELECT id, name, price FROM products WHERE id = ANY (ARRAY[3, 8, 12]) ORDER BY id;
```

```text
 id |            name             | price
----+-----------------------------+--------
  3 | Phone X                     | 799.00
  8 | Noise-Cancelling Headphones | 249.00
 12 | JavaScript in Depth         |  44.50
(3 rows)
```

## Derived Tables: A Subquery in FROM

A subquery in the `FROM` clause produces a temporary result that the outer query treats like
a table. It is called a **derived table**, and it **must have an alias**.

Derived tables let you aggregate in two steps. "What is the average number of orders per
customer, among customers who ordered?" First count orders per customer, then average those
counts:

```sql
SELECT round(avg(order_count), 2) AS avg_orders_per_customer,
       max(order_count)           AS most_orders
FROM (
  SELECT customer_id, count(*) AS order_count
  FROM orders
  GROUP BY customer_id
) AS per_customer;
```

```text
 avg_orders_per_customer | most_orders
-------------------------+-------------
                    2.80 |           4
(1 row)
```

You cannot write `avg(count(*))` directly: aggregates cannot be nested in one level of a
query. The derived table computes the inner aggregate, and the outer query aggregates the
results.

Derived tables can also be joined like any table. You used this in the Joins chapter to avoid
fan-out. Here, each customer's spending compared with the average customer:

```sql
SELECT c.name, t.spent,
       round(t.spent - avg(t.spent) OVER (), 2) AS vs_avg_customer
FROM (
  SELECT o.customer_id, sum(oi.quantity * oi.unit_price) AS spent
  FROM orders AS o
  JOIN order_items AS oi ON oi.order_id = o.id
  WHERE o.status <> 'cancelled'
  GROUP BY o.customer_id
) AS t
JOIN customers AS c ON c.id = t.customer_id
ORDER BY t.spent DESC
LIMIT 3;
```

```text
     name      |  spent  | vs_avg_customer
---------------+---------+-----------------
 George Miller | 2597.00 |         1443.47
 Kiran Rao     | 2499.99 |         1346.46
 Asha Patel    | 1931.94 |          778.41
(3 rows)
```

(`avg(…) OVER ()` is a **window function**: an average over all rows that does not collapse
them into one. Volume 2 has a whole chapter on window functions. You could get the same
number with a scalar subquery that repeats the derived table.)

:::tip Subqueries get hard to read: meet WITH
When subqueries nest two or three levels deep, queries become hard to read from the inside
out. A **CTE** (common table expression) names each step at the top with `WITH name AS
(…)`, so you read the query from top to bottom:

```sql
WITH per_customer AS (
  SELECT customer_id, count(*) AS order_count
  FROM orders
  GROUP BY customer_id
)
SELECT round(avg(order_count), 2) AS avg_orders_per_customer
FROM per_customer;
```

```text
 avg_orders_per_customer
-------------------------
                    2.80
(1 row)
```

Volume 2 starts with CTEs, including recursive ones.
:::

## Subqueries That Change Data

Subqueries also work inside `INSERT`, `UPDATE` and `DELETE`. Delete reviews written by
customers who have never placed an order that was delivered (perhaps fake accounts):

```sql
DELETE FROM reviews AS r
WHERE NOT EXISTS (
  SELECT 1 FROM orders AS o
  WHERE o.customer_id = r.customer_id
    AND o.status = 'delivered'
)
RETURNING r.id, r.customer_id;
```

```text
 id | customer_id
----+-------------
(0 rows)
```

Every reviewer in the shop has a delivered order, so nothing is deleted: `RETURNING` shows
zero rows. Always a good thing to confirm before trusting a cleanup script.

## Set Operations: Combining Whole Results

Joins combine tables **side by side** (more columns). Set operations stack results **on top
of each other** (more rows), or compare them.

:::eli10 Two guest lists
You and your sister each write a party guest list. **UNION** is one combined list with every
name once. **UNION ALL** is just her list stapled under yours, duplicates and all.
**INTERSECT** is the friends you both invited. **EXCEPT** is the friends on your list who
are not on hers.
:::

```mermaid
flowchart LR
  A["Query A rows"] --> U["UNION ALL - A then B"]
  B["Query B rows"] --> U
  U --> D["UNION - remove duplicates"]
  A --> I["INTERSECT - rows in both"]
  B --> I
  A --> E["EXCEPT - rows in A not in B"]
  B --> E
```

### UNION and UNION ALL

A single contact list of everyone in the shop's world, customers and staff:

```sql
SELECT name, 'customer' AS kind FROM customers WHERE country = 'India'
UNION ALL
SELECT name, 'employee' FROM employees WHERE department = 'Sales'
ORDER BY kind, name;
```

```text
    name     |   kind
-------------+----------
 Asha Patel  | customer
 Fatima Khan | customer
 Kiran Rao   | customer
 Emma Wilson | employee
 Grace Lee   | employee
 Priya Nair  | employee
 Ravi Kumar  | employee
(7 rows)
```

The rules for combining queries:

- Each query must return the **same number of columns**.
- Matching columns must have **compatible types** (text with text, numbers with numbers).
- Column **names** come from the first query (`kind` above).
- `ORDER BY` and `LIMIT` at the end apply to the **whole** combined result.

```sql
-- expect: error
SELECT name FROM customers
UNION
SELECT id FROM employees;
```

```text
ERROR:  UNION types text and integer cannot be matched
```

**`UNION` removes duplicate rows; `UNION ALL` keeps them.** Which countries appear among
customers in January and February orders?

```sql
SELECT c.country FROM orders AS o JOIN customers AS c ON c.id = o.customer_id
WHERE o.ordered_at < '2025-02-01'
UNION
SELECT c.country FROM orders AS o JOIN customers AS c ON c.id = o.customer_id
WHERE o.ordered_at >= '2025-02-01' AND o.ordered_at < '2025-03-01'
ORDER BY country;
```

```text
 country
---------
 China
 India
 Spain
 UK
 USA
(5 rows)
```

:::tip Default to UNION ALL
Removing duplicates means sorting or hashing the whole result, which costs time. When the
pieces cannot overlap (customers vs employees, January vs February), or when you want the
duplicates, use `UNION ALL`. Reach for `UNION` only when you need duplicates removed.
:::

### INTERSECT and EXCEPT

`INTERSECT` returns rows that appear in **both** results. Which products were both ordered
and reviewed?

```sql
SELECT product_id FROM order_items
INTERSECT
SELECT product_id FROM reviews
ORDER BY product_id;
```

```text
 product_id
------------
          1
          2
          3
          5
          7
          8
          9
         10
         11
         12
         13
         16
         17
(13 rows)
```

`EXCEPT` returns rows from the first result that are **not** in the second. Which products
have sold but have no reviews yet (so the shop could ask buyers for one)?

```sql
SELECT product_id FROM order_items
EXCEPT
SELECT product_id FROM reviews
ORDER BY product_id;
```

```text
 product_id
------------
          6
         14
         15
(3 rows)
```

Products 6, 14 and 15 (Wireless Mouse, Stars Over Lisbon and Chef's Knife) have been bought
but never reviewed. Order matters: `A EXCEPT B` is not `B EXCEPT A`.

Like `UNION`, both `INTERSECT` and `EXCEPT` remove duplicates; add `ALL`
(`INTERSECT ALL`, `EXCEPT ALL`) to keep counts of repeated rows.

:::concept Set operations treat NULLs as equal
In a `WHERE`, `NULL = NULL` is unknown. But set operations (and `DISTINCT` and `GROUP BY`)
treat two NULLs as **the same value** for duplicate checking. So `EXCEPT` is a NULL-safe way
to compare two lists, which makes it handy for checking that two queries return identical
results: `(A EXCEPT B)` and `(B EXCEPT A)` should both be empty.

```sql
SELECT city FROM customers WHERE country = 'India'
EXCEPT
SELECT city FROM customers WHERE id IN (6, 11);
```

```text
  city
--------
 Mumbai
(1 row)
```

Mumbai is the only city left. Fatima's NULL city was removed by the NULL in the second
query, as if NULL equalled NULL.
:::

When you mix set operators, `INTERSECT` binds tighter than `UNION` and `EXCEPT` (like `*`
before `+`). Use brackets to make the order obvious:
`(SELECT … UNION SELECT …) EXCEPT SELECT …`.

## Choosing Between JOIN, EXISTS and IN

Often several forms give the same answer. PostgreSQL's planner turns many of them into the
same plan, so choose for **clarity and correctness** first:

| You want… | Best fit | Why |
|---|---|---|
| Columns from both tables | `JOIN` | Only a join puts columns side by side |
| Rows of A that have a match in B | `EXISTS` or `IN` | No duplicates, unlike a join |
| Rows of A with no match in B | `NOT EXISTS` | No NULL trap (unlike `NOT IN`) |
| A short fixed list of values | `IN ('a', 'b')` or `= ANY($1)` | Simple and readable |
| One computed value to compare with | Scalar subquery | Reads like the question |
| Aggregate of an aggregate | Derived table or CTE | Two steps, each clear |
| Stack or compare two result lists | `UNION ALL`, `INTERSECT`, `EXCEPT` | Row-wise combination |

:::warning Do not "fix" a semi-join with DISTINCT
A common beginner pattern is `SELECT DISTINCT c.* FROM customers c JOIN orders o …` to get
"customers who ordered". It works, but it builds every customer-order pair and then removes
the duplicates. `WHERE EXISTS (…)` says what you mean and skips the extra work.
:::

## Practice

:::question Q1. What happens if a scalar subquery returns two rows? And zero rows?
**Answer:** Two rows cause an error: "more than one row returned by a subquery used as an
expression". Zero rows is not an error: the subquery's value is NULL.
:::

:::question Q2. Why does `WHERE id NOT IN (SELECT category_id FROM products)` return nothing?
**Answer:** `products.category_id` contains a NULL (the Smart Watch). `x NOT IN (…, NULL)`
expands to `… AND x <> NULL`, which is unknown, never true, so every row is filtered out. Use
`NOT EXISTS`, or exclude NULLs inside the subquery.
:::

:::question Q3. What makes a subquery correlated?
**Answer:** It refers to a column of the outer query (for example `WHERE p2.category_id =
p.category_id`). Its result depends on the current outer row, so conceptually it is
evaluated once per outer row. A non-correlated subquery can be evaluated once for the whole
query.
:::

:::question Q4. What is the difference between UNION and UNION ALL?
**Answer:** `UNION` removes duplicate rows from the combined result (which requires a sort or
hash); `UNION ALL` keeps every row and is faster. Use `UNION ALL` unless you need duplicates
removed.
:::

:::question Q5. Does `x > ALL (SELECT price FROM products WHERE price > 9999)` pass?
**Answer:** Yes, for every `x`. The subquery returns no rows, and `> ALL` of an empty set is
true. Be careful when a subquery used with `ALL` can be empty.
:::

:::question Q6. Customers JOIN orders lists George twice; `WHERE id IN (…orders…)` lists him once. Why?
**Answer:** A join produces one row per matching pair, so a customer with two orders appears
twice. `IN` (and `EXISTS`) only test whether at least one match exists (a semi-join), so each
customer appears at most once.
:::

:::question Q7. Can you write avg(count(*)) in one query level? What do you do instead?
**Answer:** No: aggregate calls cannot be nested. Compute the inner aggregate in a derived
table (or CTE), for example `SELECT avg(n) FROM (SELECT count(*) AS n FROM orders GROUP BY
customer_id) AS t`.
:::

:::question Q8. In `SELECT name FROM customers UNION SELECT name FROM employees`, where do column names come from?
**Answer:** From the first query. The result has one column called `name`, and an `ORDER BY`
at the end refers to that name or to the column position.
:::

:::exercise Loyal customers with a big basket
Marketing wants the names of customers who have at least one **single order** worth more
than 1,000 (sum of its lines), excluding cancelled orders, listed once each, alphabetically.

**Solution**

```sql
SELECT c.name
FROM customers AS c
WHERE EXISTS (
  SELECT 1
  FROM orders AS o
  JOIN order_items AS oi ON oi.order_id = o.id
  WHERE o.customer_id = c.id
    AND o.status <> 'cancelled'
  GROUP BY o.id
  HAVING sum(oi.quantity * oi.unit_price) > 1000
)
ORDER BY c.name;
```

```text
     name
---------------
 Asha Patel
 Chen Wei
 Ethan Brown
 George Miller
 Kiran Rao
(5 rows)
```

The subquery groups each customer's orders and keeps only orders over 1,000. `EXISTS` asks
whether any such order exists, so each customer appears once no matter how many big orders
they placed. A subquery inside `EXISTS` can use `GROUP BY` and `HAVING` like any query.
:::

:::exercise Products that beat their category
The merchandising team wants every product that has sold **more units** than the average
units sold per product in its category (count only non-cancelled orders and only products
that sold at least once). Show the product, its category and its units.

**Solution**

```sql
SELECT s.name, s.category_id, s.units
FROM (
  SELECT p.id, p.name, p.category_id, sum(oi.quantity) AS units
  FROM products AS p
  JOIN order_items AS oi ON oi.product_id = p.id
  JOIN orders AS o       ON o.id = oi.order_id
  WHERE o.status <> 'cancelled'
  GROUP BY p.id
) AS s
WHERE s.units > (
  SELECT avg(s2.units)
  FROM (
    SELECT p.category_id, sum(oi.quantity) AS units
    FROM products AS p
    JOIN order_items AS oi ON oi.product_id = p.id
    JOIN orders AS o       ON o.id = oi.order_id
    WHERE o.status <> 'cancelled'
    GROUP BY p.id
  ) AS s2
  WHERE s2.category_id = s.category_id
)
ORDER BY s.category_id, s.units DESC;
```

```text
           name            | category_id | units
---------------------------+-------------+-------
 Cast Iron Pan             |           3 |     3
 Laptop Air 13             |           4 |     3
 USB-C Cable               |           6 |    10
 Learning SQL Step by Step |           7 |     4
 Stars Over Lisbon         |           8 |     4
 Bluetooth Speaker         |           9 |     4
(6 rows)
```

The derived table `s` gives units per product. The correlated scalar subquery computes the
average units per product for the same category, from an identical derived table. Writing
the same subquery twice is clumsy: in Volume 2 a CTE (`WITH units AS (…)`) or a window
function (`avg(units) OVER (PARTITION BY category_id)`) makes this much shorter.
:::

:::exercise Data reconciliation with EXCEPT
Finance keeps its own list of "paid or later" order ids and suspects it is out of date. Their
list is: 1, 2, 3, 4, 6, 7, 8, 23, 24, 27, 30. Find (a) ids on the finance list that are not
in the shop as paid, shipped or delivered orders, and (b) such shop orders that finance does
not have, between ids 1 and 10.

**Solution**

```sql
SELECT 'only in finance' AS problem, id
FROM (
  SELECT unnest(ARRAY[1, 2, 3, 4, 6, 7, 8, 23, 24, 27, 30]) AS id
  EXCEPT
  SELECT id FROM orders WHERE status IN ('paid', 'shipped', 'delivered')
) AS a
UNION ALL
SELECT 'missing from finance', id
FROM (
  SELECT id FROM orders
  WHERE status IN ('paid', 'shipped', 'delivered') AND id BETWEEN 1 AND 10
  EXCEPT
  SELECT unnest(ARRAY[1, 2, 3, 4, 6, 7, 8, 23, 24, 27, 30])
) AS b
ORDER BY problem, id;
```

```text
       problem        | id
----------------------+----
 missing from finance |  9
 missing from finance | 10
 only in finance      | 30
(3 rows)
```

`unnest(ARRAY[…])` turns an array into rows, so the finance list behaves like a one-column
table. Each `EXCEPT` finds one direction of difference, and `UNION ALL` stacks the two
reports with a label. Order 30 does not exist at all; orders 9 and 10 are delivered but
missing from finance's list.
:::

:::remember
- A subquery is a `SELECT` inside another statement; it can be a value (scalar), a list
  (`IN`, `ANY`, `ALL`), a yes/no test (`EXISTS`) or a table (derived table in `FROM`).
- Scalar subqueries must return at most one row; zero rows means NULL.
- `IN`/`EXISTS` are semi-joins: they filter without duplicating rows.
- `NOT IN (subquery)` returns nothing if the subquery yields a NULL; prefer `NOT EXISTS`.
- Correlated subqueries refer to the outer row; PostgreSQL often turns `EXISTS`/`IN` into
  efficient semi- and anti-joins, but scalar subqueries in `SELECT` may run once per row.
- `x = ANY(array)` is the clean way to pass a list of ids from application code.
- Derived tables (and CTEs) let you aggregate in steps, such as an average of counts.
- `UNION ALL` stacks results; `UNION`, `INTERSECT` and `EXCEPT` remove duplicates and treat
  NULLs as equal. Queries must have matching column counts and types.
:::
