# Joins

:::goals
- Explain why data is split across tables and how a join puts it back together
- Write `INNER JOIN`, `LEFT JOIN`, `RIGHT JOIN`, `FULL OUTER JOIN` and `CROSS JOIN`, and predict their row counts
- Choose between `ON` and `USING`, and explain why `NATURAL JOIN` is dangerous
- Join three or more tables, and join a table to itself (employees and their managers)
- Place conditions correctly: `ON` vs `WHERE` with outer joins
- Find missing rows with an anti-join (`LEFT JOIN … WHERE … IS NULL`)
- Recognise fan-out, where joins duplicate rows and inflate totals, and fix it
- Think about joins as row matching instead of Venn diagrams
:::

## Why Joins Exist

In the Tables and Keys chapter you saw that the shop keeps customers, orders and products in
separate tables, linked by ids. An order row does not contain the customer's name; it
contains `customer_id = 3`. This avoids repeating Chen Wei's name, email and city on every
one of his orders (and having to fix all copies when he moves). The price is that to answer
"show each order with the customer's name", you must **combine** two tables again. That is a
**join**.

:::eli10 Matching two lists by a number
Your teacher has two lists. List A is the class register: roll number and name. List B is
today's lunch orders: roll number and meal. To make labels that say "Asha: pasta", you go
down list B, and for each order you find the same roll number in list A and copy the name.
That matching-by-number is exactly what a join does. If a child on the register ordered no
lunch, or a lunch order has a roll number nobody has, you must decide what to do with them:
that decision is the difference between the join types.
:::

## INNER JOIN: Only Matching Pairs

Let's use two tiny tables so we can see every row.

```sql
-- db: empty
CREATE TABLE students (roll integer PRIMARY KEY, name text NOT NULL);
CREATE TABLE lunches  (roll integer, meal text NOT NULL);

INSERT INTO students VALUES (1, 'Asha'), (2, 'Ben'), (3, 'Chen');
INSERT INTO lunches  VALUES (1, 'pasta'), (1, 'salad'), (3, 'soup'), (9, 'pizza');

SELECT s.name, l.meal
FROM students AS s
INNER JOIN lunches AS l ON l.roll = s.roll
ORDER BY s.name, l.meal;
```

```text
 name | meal
------+-------
 Asha | pasta
 Asha | salad
 Chen | soup
(3 rows)
```

Read the join as row matching:

```text
 students              lunches                  result (INNER JOIN)
 roll | name           roll | meal              name | meal
 -----+------          -----+-------            -----+------
    1 | Asha  <------>    1 | pasta     ---->   Asha | pasta
          \------->       1 | salad     ---->   Asha | salad
    2 | Ben                                     (Ben has no lunch: dropped)
    3 | Chen  <------>    3 | soup      ---->   Chen | soup
                          9 | pizza             (roll 9 matches nobody: dropped)
```

Three things to notice:

1. **Asha appears twice.** She matched two lunch rows, so she is in two result rows. A join
   produces one row per **matching pair**, not one row per student.
2. **Ben disappears.** He has no matching lunch, and an inner join keeps only pairs.
3. **The pizza disappears.** Roll 9 matches no student.

`JOIN` on its own means `INNER JOIN`. The condition after `ON` can be any true/false
expression, but almost always it compares a foreign key with the primary key it points to.

:::concept What a join means, precisely
Logically, a join builds **every possible pair** of rows from the two tables (here 3 × 4 =
12 pairs) and keeps the pairs where the `ON` condition is true. The database does not really
build all pairs (that would be terribly slow on big tables); it uses smart algorithms that
give the same answer, as you will see at the end of this chapter. But "all pairs, then
filter" is the definition, and it predicts every result correctly.
:::

Now the real shop. Each order with its customer's name:

```sql
SELECT o.id AS order_id, c.name, o.status
FROM orders AS o
JOIN customers AS c ON c.id = o.customer_id
ORDER BY o.id
LIMIT 5;
```

```text
 order_id |    name     |  status
----------+-------------+-----------
        1 | Asha Patel  | delivered
        2 | Ben Carter  | delivered
        3 | Chen Wei    | delivered
        4 | Asha Patel  | delivered
        5 | Diana Lopez | cancelled
(5 rows)
```

### Aliases and qualified column names

`orders AS o` gives the table a short **alias**, so you can write `o.id` instead of
`orders.id`. Once two tables are involved, column names can clash: both tables have an `id`
column. Writing `id` alone is ambiguous, and PostgreSQL says so:

```sql
-- expect: error
SELECT id, name
FROM orders AS o
JOIN customers AS c ON c.id = o.customer_id;
```

```text
ERROR:  column reference "id" is ambiguous
```

:::tip Qualify every column in a join
Even when a name is unique today (`status` exists only in `orders`), write `o.status`. When
someone later adds a `status` column to `customers`, your query keeps working instead of
breaking with "ambiguous". It also tells readers where each column comes from.
:::

## USING, ON and NATURAL JOIN

When the joining columns have the **same name** in both tables, `USING` is a shorter way to
write the condition. `JOIN lunches USING (roll)` means `ON lunches.roll = students.roll`, and
the result has a single `roll` column instead of two.

```sql
-- db: empty
CREATE TABLE students (roll integer PRIMARY KEY, name text NOT NULL);
CREATE TABLE lunches  (roll integer, meal text NOT NULL);
INSERT INTO students VALUES (1, 'Asha'), (2, 'Ben'), (3, 'Chen');
INSERT INTO lunches  VALUES (1, 'pasta'), (1, 'salad'), (3, 'soup'), (9, 'pizza');

SELECT roll, name, meal
FROM students
JOIN lunches USING (roll)
ORDER BY roll, meal;
```

```text
 roll | name | meal
------+------+-------
    1 | Asha | pasta
    1 | Asha | salad
    3 | Chen | soup
(3 rows)
```

`USING` works when you name foreign keys like the primary key (`roll` and `roll`). The shop
names them `id` and `customer_id`, so it uses `ON`. Both are fine; `ON` is more flexible
(different names, extra conditions, non-equality comparisons).

`NATURAL JOIN` goes one step further: it joins on **every column the two tables share by
name**, without you listing them. That sounds convenient and is a trap:

```sql
SELECT c.id, c.name, o.id AS order_id, o.customer_id
FROM customers AS c
NATURAL JOIN orders AS o
ORDER BY c.id
LIMIT 4;
```

```text
 id |    name     | order_id | customer_id
----+-------------+----------+-------------
  1 | Asha Patel  |        1 |           1
  2 | Ben Carter  |        2 |           2
  3 | Chen Wei    |        3 |           3
  4 | Diana Lopez |        4 |           1
(4 rows)
```

`customers` and `orders` share exactly one column name: `id`. So `NATURAL JOIN` matched
**customer id with order id**. Diana Lopez (customer 4) now "owns" order 4, which really
belongs to customer 1. No error, just wrong answers. Worse, adding a column later (say both
tables get `created_at`) silently changes every `NATURAL JOIN` that touches them. Never use
`NATURAL JOIN` in real code; always say what you join on.

## LEFT JOIN: Keep Everything on the Left

An inner join drops rows without a match. Often you want to keep them: "list **all**
customers with their orders, including customers who have not ordered yet". A `LEFT JOIN`
(full name `LEFT OUTER JOIN`) keeps every row of the **left** table (the one written first).
When there is no match, the right table's columns are filled with NULL.

```sql
-- db: empty
CREATE TABLE students (roll integer PRIMARY KEY, name text NOT NULL);
CREATE TABLE lunches  (roll integer, meal text NOT NULL);
INSERT INTO students VALUES (1, 'Asha'), (2, 'Ben'), (3, 'Chen');
INSERT INTO lunches  VALUES (1, 'pasta'), (1, 'salad'), (3, 'soup'), (9, 'pizza');

SELECT s.name, l.meal
FROM students AS s
LEFT JOIN lunches AS l ON l.roll = s.roll
ORDER BY s.name, l.meal;
```

```text
 name | meal
------+-------
 Asha | pasta
 Asha | salad
 Ben  |
 Chen | soup
(4 rows)
```

Ben is back, with `meal` NULL. The pizza is still missing: it is on the right side, and a
left join only protects the left.

In the shop, customers 9 (Ivan Petrov) and 10 (Julia Rossi) have never ordered. Counting
orders per customer **including zero** needs a left join, and a careful `count`:

```sql
SELECT c.name,
       count(*)    AS count_star_wrong,
       count(o.id) AS orders
FROM customers AS c
LEFT JOIN orders AS o ON o.customer_id = c.id
GROUP BY c.id
ORDER BY orders, c.name
LIMIT 4;
```

```text
    name     | count_star_wrong | orders
-------------+------------------+--------
 Ivan Petrov |                1 |      0
 Julia Rossi |                1 |      0
 Fatima Khan |                2 |      2
 Kiran Rao   |                2 |      2
(4 rows)
```

`count(*)` counts rows, and Ivan has one row (the one with NULLs), so it says 1. `count(o.id)`
counts non-NULL order ids, so it correctly says 0. After a `LEFT JOIN`, count a column from
the right table, preferably its primary key.

## RIGHT JOIN and FULL OUTER JOIN

`RIGHT JOIN` is the mirror image: keep every row of the **right** table. `A RIGHT JOIN B` is
the same as `B LEFT JOIN A`. Most people always write `LEFT JOIN` and put the "keep all"
table first, because queries read more easily from left to right.

`FULL OUTER JOIN` (or `FULL JOIN`) keeps unmatched rows from **both** sides:

```sql
-- db: empty
CREATE TABLE students (roll integer PRIMARY KEY, name text NOT NULL);
CREATE TABLE lunches  (roll integer, meal text NOT NULL);
INSERT INTO students VALUES (1, 'Asha'), (2, 'Ben'), (3, 'Chen');
INSERT INTO lunches  VALUES (1, 'pasta'), (1, 'salad'), (3, 'soup'), (9, 'pizza');

SELECT s.roll AS student_roll, s.name, l.roll AS lunch_roll, l.meal
FROM students AS s
FULL JOIN lunches AS l ON l.roll = s.roll
ORDER BY coalesce(s.roll, l.roll), l.meal;
```

```text
 student_roll | name | lunch_roll | meal
--------------+------+------------+-------
            1 | Asha |          1 | pasta
            1 | Asha |          1 | salad
            2 | Ben  |            |
            3 | Chen |          3 | soup
              |      |          9 | pizza
(5 rows)
```

Full joins are great for **comparing two lists**: data reconciliation ("which rows are only
in the old system, only in the new one, or in both?"). In the shop, a full join between
products and categories, keeping only the unmatched rows, finds a product with no category
and categories with no products directly under them:

```sql
SELECT p.name AS product, c.name AS category
FROM products AS p
FULL JOIN categories AS c ON c.id = p.category_id
WHERE p.id IS NULL OR c.id IS NULL;
```

```text
   product   |  category
-------------+-------------
 Smart Watch |
             | Books
             | Electronics
(3 rows)
```

(Electronics and Books have products only through their sub-categories, such as Laptops and
Fiction.)

## CROSS JOIN: Every Combination

A `CROSS JOIN` has no condition: it pairs **every** row of one table with **every** row of
the other. 3 sizes × 4 colours = 12 T-shirt variants:

```sql
-- db: empty
SELECT s.size, c.colour
FROM (VALUES ('S'), ('M'), ('L')) AS s (size)
CROSS JOIN (VALUES ('red'), ('blue'), ('black'), ('white')) AS c (colour)
ORDER BY s.size DESC, c.colour;
```

```text
 size | colour
------+--------
 S    | black
 S    | blue
 S    | red
 S    | white
 M    | black
 M    | blue
 M    | red
 M    | white
 L    | black
 L    | blue
 L    | red
 L    | white
(12 rows)
```

Cross joins are useful for building grids: every product × every month for a sales report
that must show zeros, or every employee × every training course. They are dangerous by
accident: 10,000 customers × 10,000 products is 100 million rows. If a query suddenly
returns millions of rows, look for a missing or wrong join condition.

:::note Old-style comma joins
You will see `FROM orders o, customers c WHERE c.id = o.customer_id` in older code. The
comma is a cross join, and the `WHERE` turns it into an inner join. It works, but forgetting
the `WHERE` line gives a silent cross join, and outer joins cannot be written this way.
Prefer explicit `JOIN … ON`.
:::

## Joining Three or More Tables

Real questions often follow a chain of foreign keys. "Which products did Asha Patel buy?"
needs four tables:

```mermaid
erDiagram
  CUSTOMERS ||--o{ ORDERS : "places"
  ORDERS ||--|{ ORDER_ITEMS : "contains"
  PRODUCTS ||--o{ ORDER_ITEMS : "appears in"
```

```sql
SELECT o.id AS order_id, o.ordered_at::date AS day, p.name, oi.quantity
FROM customers AS c
JOIN orders AS o       ON o.customer_id = c.id
JOIN order_items AS oi ON oi.order_id = o.id
JOIN products AS p     ON p.id = oi.product_id
WHERE c.name = 'Asha Patel'
ORDER BY o.id, p.name;
```

```text
 order_id |    day     |            name             | quantity
----------+------------+-----------------------------+----------
        1 | 2025-01-05 | Laptop Pro 14               |        1
        1 | 2025-01-05 | USB-C Cable                 |        2
        4 | 2025-02-02 | The Silent Harbor           |        2
       12 | 2025-05-03 | Noise-Cancelling Headphones |        1
       24 | 2025-10-10 | Bluetooth Speaker           |        2
(5 rows)
```

Each `JOIN` adds one more table to the rows built so far. Think of it as walking along the
arrows of the diagram: customers → orders → order_items → products. The order you write
inner joins in does not change the result (the planner reorders them for speed), but writing
them along the path makes the query easy to read.

:::tip Build multi-table joins one table at a time
Start with `FROM customers WHERE name = 'Asha Patel'`, run it, then add the orders join and
run again, then order_items, then products. Check the row count at each step. When a count
jumps unexpectedly, the last join you added is the one to question.
:::

## Self-Joins: A Table Joined to Itself

The `employees` table has a `manager_id` column that points to another row **in the same
table**. To show each employee next to their manager's name, join `employees` to itself,
using two different aliases as if they were two tables:

```sql
SELECT e.name AS employee, e.title, m.name AS manager
FROM employees AS e
LEFT JOIN employees AS m ON m.id = e.manager_id
ORDER BY e.id;
```

```text
   employee   |        title        |   manager
--------------+---------------------+--------------
 Maya Singh   | CEO                 |
 Omar Haddad  | CTO                 | Maya Singh
 Priya Nair   | Head of Sales       | Maya Singh
 Lucas Martin | Engineering Manager | Omar Haddad
 Sofia Rossi  | Senior Engineer     | Lucas Martin
 Tom Becker   | Engineer            | Lucas Martin
 Aiko Tanaka  | Engineer            | Lucas Martin
 Noah Kim     | Data Engineer       | Omar Haddad
 Grace Lee    | Sales Lead          | Priya Nair
 Ravi Kumar   | Sales Rep           | Grace Lee
 Emma Wilson  | Sales Rep           | Grace Lee
 Daniel Park  | Support Specialist  | Maya Singh
(12 rows)
```

`e` plays "the employee" and `m` plays "the manager". It is a `LEFT JOIN` so that Maya Singh,
the CEO (no manager), is not dropped. With an inner join she would vanish.

Self-joins also find **pairs** within a table. Which customers live in the same country?

```sql
SELECT a.name AS customer_a, b.name AS customer_b, a.country
FROM customers AS a
JOIN customers AS b ON b.country = a.country AND a.id < b.id
ORDER BY a.country, a.name, b.name;
```

```text
 customer_a  |  customer_b   | country
-------------+---------------+---------
 Asha Patel  | Fatima Khan   | India
 Asha Patel  | Kiran Rao     | India
 Fatima Khan | Kiran Rao     | India
 Ethan Brown | George Miller | USA
(4 rows)
```

`a.id < b.id` stops a customer from pairing with themselves and lists each pair only once
(without it you would also get "Fatima, Asha" and "Asha, Asha"). Walking more than one level
up the management chain (an employee's manager's manager, and so on) needs a recursive
query; Volume 2 covers `WITH RECURSIVE`.

## ON vs WHERE With Outer Joins

For inner joins, a condition in `ON` and the same condition in `WHERE` give the same result.
For **outer** joins they do not, and this is one of the most common bugs in SQL.

Task: "list every customer with the number of **delivered** orders, including customers with
zero". First attempt, filter in `WHERE`:

```sql
SELECT c.name, count(o.id) AS delivered
FROM customers AS c
LEFT JOIN orders AS o ON o.customer_id = c.id
WHERE o.status = 'delivered'
GROUP BY c.id
ORDER BY delivered, c.name
LIMIT 4;
```

```text
     name      | delivered
---------------+-----------
 Diana Lopez   |         1
 Fatima Khan   |         1
 George Miller |         1
 Liam O'Brien  |         1
(4 rows)
```

No zeros at all: Ivan Petrov and Julia Rossi, who have no orders, have vanished. Why? The
`LEFT JOIN` kept them with NULL order columns, then `WHERE o.status = 'delivered'` asked "is
NULL equal to 'delivered'?", got unknown, and threw their rows away. The same would happen
to a customer whose orders were all pending. A `WHERE` on the right table's columns quietly turns a left
join back into an inner join.

Put the condition in `ON` instead. Then it decides which orders **match**, and customers
without matches are still kept:

```sql
SELECT c.name, count(o.id) AS delivered
FROM customers AS c
LEFT JOIN orders AS o ON o.customer_id = c.id AND o.status = 'delivered'
GROUP BY c.id
ORDER BY delivered, c.name
LIMIT 4;
```

```text
    name     | delivered
-------------+-----------
 Ivan Petrov |         0
 Julia Rossi |         0
 Diana Lopez |         1
 Fatima Khan |         1
(4 rows)
```

The rule:

| Condition is about… | Put it in… |
|---|---|
| Which right-side rows count as a match | `ON` |
| Which final rows to keep (usually left-side columns) | `WHERE` |
| Finding left rows with **no** match | `WHERE right.pk IS NULL` (next section) |

## Anti-Joins: Finding What Is Missing

"Which customers have never ordered?" "Which products have never been sold?" These are
questions about **absence**, and a classic way to answer them is a `LEFT JOIN` followed by
`WHERE right_side.id IS NULL`. Rows that found a match have a real id; rows that found
nothing have NULL. This pattern is called an **anti-join** (keep the rows that do *not*
join).

```sql
SELECT c.id, c.name
FROM customers AS c
LEFT JOIN orders AS o ON o.customer_id = c.id
WHERE o.id IS NULL;
```

```text
 id |    name
----+-------------
  9 | Ivan Petrov
 10 | Julia Rossi
(2 rows)
```

```sql
SELECT p.id, p.name
FROM products AS p
LEFT JOIN order_items AS oi ON oi.product_id = p.id
WHERE oi.order_id IS NULL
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

:::warning Test IS NULL on a column that is never NULL in real rows
Check the right table's primary key or another `NOT NULL` column. If you test a nullable
column (for example `o.shipped_at IS NULL`), real matched rows where that column happens to
be NULL also pass, and you get wrong results that look plausible.
:::

The opposite, "customers who **have** ordered, listed once each", is a **semi-join**. A
plain join would repeat a customer once per order. The next chapter shows the clearest way
to write both: `EXISTS` and `NOT EXISTS`, which PostgreSQL also executes as anti- and
semi-joins internally.

## Fan-Out: When Joins Multiply Rows

You saw that Asha appears once per lunch she ordered. That repetition is correct, but it is
dangerous when you then **add things up**. This effect is called **fan-out**, and it is the
number one cause of wrong numbers in SQL reports.

:::eli10 Counting pocket money twice
Asha has 10 coins and three stickers. You write one line for each (coin pile, sticker)
pair: "10 coins, sticker 1", "10 coins, sticker 2", "10 coins, sticker 3". If you now add up
the coins column, you get 30 coins. She never had 30. The coins were copied once per
sticker.
:::

The report: for each customer, total spent and number of reviews written. Both
`order_items` and `reviews` are "many" sides hanging off the customer. Joining both at once:

```sql
SELECT c.name,
       sum(oi.quantity * oi.unit_price) AS spent_wrong,
       count(r.id)                      AS reviews_wrong
FROM customers AS c
JOIN orders AS o       ON o.customer_id = c.id
JOIN order_items AS oi ON oi.order_id = o.id
LEFT JOIN reviews AS r ON r.customer_id = c.id
WHERE o.status <> 'cancelled'
GROUP BY c.id
ORDER BY c.id
LIMIT 3;
```

```text
    name    | spent_wrong | reviews_wrong
------------+-------------+---------------
 Asha Patel |     5795.82 |            15
 Ben Carter |      782.90 |            12
 Chen Wei   |     3534.00 |            12
(3 rows)
```

Asha really spent 1,931.94 and wrote 3 reviews. The query says 5,795.82 (exactly three times
too much) and 15 reviews. Every one of her 5 order lines was paired with every one of her 3
reviews: 5 × 3 = 15 rows. The sum counted each order line three times, and the count
counted each review five times.

```text
 Asha's 5 order lines  x  Asha's 3 reviews  =  15 joined rows
 sum(line totals) is counted 3 times;  count(reviews) is counted 5 times
```

### The fix: aggregate each branch first, then join

Summarise each "many" table down to **one row per customer** before joining. Here the
summaries are written as subqueries in the `FROM` clause (called **derived tables**; the
next chapter explains them):

```sql
SELECT c.name,
       coalesce(s.spent, 0)   AS spent,
       coalesce(r.reviews, 0) AS reviews
FROM customers AS c
LEFT JOIN (
  SELECT o.customer_id, sum(oi.quantity * oi.unit_price) AS spent
  FROM orders AS o
  JOIN order_items AS oi ON oi.order_id = o.id
  WHERE o.status <> 'cancelled'
  GROUP BY o.customer_id
) AS s ON s.customer_id = c.id
LEFT JOIN (
  SELECT customer_id, count(*) AS reviews
  FROM reviews
  GROUP BY customer_id
) AS r ON r.customer_id = c.id
ORDER BY c.id
LIMIT 3;
```

```text
    name    |  spent  | reviews
------------+---------+---------
 Asha Patel | 1931.94 |       3
 Ben Carter |  391.45 |       2
 Chen Wei   | 1178.00 |       3
(3 rows)
```

Each derived table has exactly one row per customer, so joining them to `customers` cannot
multiply anything.

:::concept Thinking in grain
The **grain** of a result is "what one row stands for": one row per customer, per order, per
order line. Before writing a join, say the grain of each table and of the result you want:

- Joining along a **many-to-one** link (order line → product, order → customer) keeps the
  grain of the "many" side. Safe for sums on that side.
- Joining along a **one-to-many** link (customer → orders) changes the grain to the many
  side. Columns from the "one" side get repeated: never `sum` them now.
- Joining **two different one-to-many** links from the same parent (customer → orders and
  customer → reviews) multiplies them. Always aggregate each branch first.

`count(DISTINCT …)` can fix a **count** that fan-out inflated (that is why the previous
chapter used `count(DISTINCT o.id)`), but it cannot fix a **sum**: two different order
lines may have the same amount, and `sum(DISTINCT …)` would wrongly merge them.
:::

## Better Mental Models Than Venn Diagrams

Many tutorials draw joins as two overlapping circles: inner join is the overlap, left join
is the left circle, and so on. That picture is misleading in three ways:

1. **Venn diagrams are for sets of the same kind of thing.** Customers and orders are
   different things. A join does not find "common elements"; it builds **pairs**.
2. **They cannot show duplication.** In a Venn diagram, the overlap is never bigger than a
   circle. In a join, one customer with five orders becomes five rows, and a careless join
   can produce more rows than both tables together.
3. **They hide the condition.** Joins can match on anything: `ON a.price < b.price`, date
   ranges, `a.id < b.id`. There is no "overlap" in those.

Use the row-matching picture instead: for each row on the left, find the rows on the right
where the condition is true; output one row per pair; and, for outer joins, output a NULL-
padded row for rows that found no partner. Then predict the row count:

| Join | Result rows |
|---|---|
| `CROSS JOIN` | left rows × right rows |
| `INNER JOIN` | number of matching pairs (can be more than either table) |
| `LEFT JOIN` | matching pairs + unmatched left rows (never fewer than left rows) |
| `FULL JOIN` | matching pairs + unmatched left + unmatched right |

## Under the Hood: How PostgreSQL Joins

:::concept Three join algorithms
The planner picks one of three algorithms for each join, based on table sizes, indexes and
statistics:

- **Nested loop**: for each row on one side, look up matches on the other side, ideally with
  an index. Excellent when one side is small ("this one customer's orders").
- **Hash join**: read the smaller table into an in-memory hash table keyed by the join
  column, then stream the bigger table past it. The workhorse for joining large tables on
  `=`.
- **Merge join**: sort both sides by the join key (or read them in order from indexes) and
  walk through them together like a zipper. Good for very large, already-sorted inputs.

```sql
EXPLAIN (COSTS OFF)
SELECT c.name, o.id
FROM customers AS c
JOIN orders AS o ON o.customer_id = c.id;
```

```text
             QUERY PLAN
-------------------------------------
 Hash Join
   Hash Cond: (o.customer_id = c.id)
   ->  Seq Scan on orders o
   ->  Hash
         ->  Seq Scan on customers c
(5 rows)
```

On real-sized tables, an index on the foreign key column (`orders.customer_id`) is what makes
nested-loop lookups fast. PostgreSQL does not create it for you. Volume 3 teaches plan
reading and indexing in depth.
:::

## Practice

:::question Q1. students has 3 rows and lunches has 4. What is the most rows an INNER JOIN can return?
**Answer:** 12, if every student matches every lunch (3 × 4, the same as a cross join). An
inner join returns one row per matching pair, so the result can be bigger than either
table. In the chapter's example it returned 3.
:::

:::question Q2. Why did Ben disappear from the INNER JOIN but appear in the LEFT JOIN?
**Answer:** Ben has no lunch row. An inner join keeps only matching pairs, so he is dropped.
A left join keeps every row of the left table (`students`) and fills the right table's
columns with NULL when there is no match.
:::

:::question Q3. What is wrong with `customers NATURAL JOIN orders` in the shop?
**Answer:** `NATURAL JOIN` joins on every column with the same name. The only shared name is
`id`, so it matches customer id to **order id**, which is meaningless, and it does so
silently. It also changes meaning whenever someone adds a same-named column. Always write
`JOIN … ON o.customer_id = c.id`.
:::

:::question Q4. After customers LEFT JOIN orders, why is count(o.id) better than count(*)?
**Answer:** A customer with no orders still produces one row, with NULL order columns.
`count(*)` counts that row (giving 1), while `count(o.id)` skips the NULL (giving the
correct 0).
:::

:::question Q5. A LEFT JOIN query has `WHERE o.status = 'delivered'`. What happens?
**Answer:** Customers with no matching delivered order have NULL in `o.status`, so the
`WHERE` condition is unknown and those rows are removed. The left join behaves like an inner
join. Move the condition into the `ON` clause to keep all customers.
:::

:::question Q6. How do you find products that have never been ordered using a join?
**Answer:** An anti-join: `products LEFT JOIN order_items ON oi.product_id = p.id WHERE
oi.order_id IS NULL`. Rows without a match have NULL in every `order_items` column; test a
column that is never NULL in real rows, such as part of the primary key.
:::

:::question Q7. Each customer has 4 order lines and 2 reviews. Join both, then sum line totals?
**Answer:** Each order line is paired with each review, giving 4 × 2 = 8 rows per customer,
so the sum of line totals is **doubled** (each line appears twice) and a count of reviews
would be 8 instead of 2. This is fan-out. Aggregate each child table per customer first,
then join the summaries.
:::

:::question Q8. Why does the employees-and-managers self-join use LEFT JOIN?
**Answer:** The CEO has `manager_id` NULL, so she has no matching manager row. An inner join
would drop her from the list; a left join keeps her with a NULL manager.
:::

:::exercise Unsold stock report
The warehouse wants to free shelf space. List every product that has stock but has never
appeared in a **non-cancelled** order, with its category name (show "No category" when it
has none). Sort by the value of stock tied up (`price * stock`), highest first.

**Solution**

```sql
SELECT p.name,
       coalesce(c.name, 'No category') AS category,
       p.stock,
       p.price * p.stock               AS stock_value
FROM products AS p
LEFT JOIN categories AS c ON c.id = p.category_id
LEFT JOIN (
  order_items AS oi
  JOIN orders AS o ON o.id = oi.order_id AND o.status <> 'cancelled'
) ON oi.product_id = p.id
WHERE oi.order_id IS NULL
  AND p.stock > 0
ORDER BY stock_value DESC;
```

```text
    name     |  category   | stock | stock_value
-------------+-------------+-------+-------------
 Smart Watch | No category |    10 |     1990.00
 Webcam HD   | Accessories |    15 |     1035.00
(2 rows)
```

The categories join is a `LEFT JOIN` so the Smart Watch (no category) is kept. The bracketed
join builds "order lines of non-cancelled orders" first, and the anti-join keeps products
with no such line. Webcam HD and Smart Watch were never ordered at all; Phone Lite and Desk
Lamp were not either, but `p.stock > 0` removes them. The cancelled-order rule matters for a
product like the Coffee Grinder: it was in cancelled order 5, and is not listed only because
it also sold in order 19. You could also
write this with `NOT EXISTS`, which the next chapter shows and which many people find easier
to read.
:::

:::exercise Who reports to whom, with team sizes
HR wants a list of every manager (anyone with at least one direct report) showing their
title, how many people report directly to them, and the names of those people in
alphabetical order. Sort by team size, largest first.

**Solution**

```sql
SELECT m.name                                AS manager,
       m.title,
       count(e.id)                           AS direct_reports,
       string_agg(e.name, ', ' ORDER BY e.name) AS team
FROM employees AS m
JOIN employees AS e ON e.manager_id = m.id
GROUP BY m.id
ORDER BY direct_reports DESC, m.name;
```

```text
   manager    |        title        | direct_reports |                 team
--------------+---------------------+----------------+--------------------------------------
 Lucas Martin | Engineering Manager |              3 | Aiko Tanaka, Sofia Rossi, Tom Becker
 Maya Singh   | CEO                 |              3 | Daniel Park, Omar Haddad, Priya Nair
 Grace Lee    | Sales Lead          |              2 | Emma Wilson, Ravi Kumar
 Omar Haddad  | CTO                 |              2 | Lucas Martin, Noah Kim
 Priya Nair   | Head of Sales       |              1 | Grace Lee
(5 rows)
```

This self-join reads "for each manager `m`, find employees `e` whose `manager_id` is `m.id`".
An inner join is right here because we only want people who have reports. Grouping by
`m.id` gives one row per manager.
:::

:::exercise Customer order history with zero-order customers
Customer support wants one row per customer with: their name, country, number of
non-cancelled orders, the date of their latest order, and total spent. Customers with no
orders must appear with 0 orders and 0 spent. Watch out for fan-out.

**Solution**

```sql
SELECT c.name,
       c.country,
       count(DISTINCT o.id)                           AS orders,
       max(o.ordered_at)::date                        AS last_order,
       coalesce(sum(oi.quantity * oi.unit_price), 0)  AS spent
FROM customers AS c
LEFT JOIN orders AS o
       ON o.customer_id = c.id AND o.status <> 'cancelled'
LEFT JOIN order_items AS oi
       ON oi.order_id = o.id
GROUP BY c.id
ORDER BY spent DESC, c.name;
```

```text
     name      | country  | orders | last_order |  spent
---------------+----------+--------+------------+---------
 George Miller | USA      |      2 | 2025-11-15 | 2597.00
 Kiran Rao     | India    |      2 | 2025-08-19 | 2499.99
 Asha Patel    | India    |      4 | 2025-10-10 | 1931.94
 Ethan Brown   | USA      |      3 | 2025-09-28 | 1254.99
 Chen Wei      | China    |      3 | 2025-09-05 | 1178.00
 Hana Sato     | Japan    |      3 | 2025-11-28 |  949.45
 Ben Carter    | UK       |      3 | 2025-07-15 |  391.45
 Diana Lopez   | Spain    |      2 | 2025-11-03 |  347.99
 Fatima Khan   | India    |      2 | 2025-08-02 |  248.98
 Liam O'Brien  | Ireland  |      2 | 2025-10-22 |  135.50
 Ivan Petrov   | Bulgaria |      0 |            |       0
 Julia Rossi   | Italy    |      0 |            |       0
(12 rows)
```

The status filter is in the `ON` clause so customers without non-cancelled orders survive.
There is fan-out from orders to order lines, but it is harmless here: the sum is over the
lines (the right grain for money), the order count uses `count(DISTINCT o.id)`, and `max`
is not affected by repeated values. `coalesce` turns the NULL sum of zero-order customers
into 0.
:::

:::exercise Categories with their parent
The website's menu needs every category with its parent category's name (blank for
top-level categories) and the number of products directly in that category, including
categories with zero products.

**Solution**

```sql
SELECT c.id,
       c.name,
       parent.name  AS parent,
       count(p.id)  AS products
FROM categories AS c
LEFT JOIN categories AS parent ON parent.id = c.parent_id
LEFT JOIN products AS p        ON p.category_id = c.id
GROUP BY c.id, parent.name
ORDER BY c.id;
```

```text
 id |      name      |   parent    | products
----+----------------+-------------+----------
  1 | Electronics    |             |        0
  2 | Books          |             |        0
  3 | Home & Kitchen |             |        4
  4 | Laptops        | Electronics |        2
  5 | Phones         | Electronics |        2
  6 | Accessories    | Electronics |        4
  7 | Programming    | Books       |        3
  8 | Fiction        | Books       |        2
  9 | Audio          | Accessories |        2
(9 rows)
```

Two joins with different purposes: a self-join on `categories` (child to parent) and a join
to `products`. Both are `LEFT JOIN`s, so top-level categories (no parent) and categories with
no direct products stay. `parent.name` must be in the `GROUP BY` because grouping by `c.id`
only covers the columns of `c`, not of the second copy of the table.
:::

:::remember
- A join combines rows from two tables into **pairs** where the `ON` condition is true; one
  row can appear many times.
- `INNER JOIN` keeps matching pairs only; `LEFT JOIN` also keeps unmatched left rows (with
  NULLs); `FULL JOIN` keeps unmatched rows from both sides; `CROSS JOIN` pairs everything.
- Prefer `ON` (or `USING` for same-named columns); never use `NATURAL JOIN`.
- Use aliases and qualify every column. Build multi-table joins one table at a time,
  checking row counts.
- A self-join uses two aliases of the same table (employees and managers, pairs of rows).
- With outer joins, conditions on the right table belong in `ON`; a `WHERE` on them turns
  the join into an inner join.
- Anti-join: `LEFT JOIN … WHERE right.pk IS NULL` finds rows with no match.
- Fan-out: joining one-to-many links repeats rows and inflates sums and counts. Know the
  grain, and aggregate each branch before joining.
:::
