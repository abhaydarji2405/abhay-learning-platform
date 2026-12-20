# Writing Great SQL

:::goals
- Format SQL so that a teammate can read and review it in seconds
- Name tables, columns, constraints and indexes with consistent, quote-free conventions
- Document schemas with comments and `COMMENT ON`
- Spot and fix the classic anti-patterns: `SELECT *`, functions on indexed columns, OR chains, implicit casts, `NOT IN` with NULLs, `COUNT(*)` for existence
- Break big queries into readable, named steps with CTEs
- Test queries against small, known data sets and verify results with `EXCEPT`
- Read PostgreSQL error messages and fix the most common ones quickly
- Review any query with a practical checklist
:::

You can now write almost any query. This chapter is about writing them **well**: SQL that is
easy to read, hard to misunderstand, friendly to the query planner and correct on the edge cases.
None of it is new syntax. It is the craft that separates "it works on my machine" from SQL you
are proud to put in a code review.

## Why style matters

:::eli10 Neat handwriting
Two students write the same correct answer. One writes neatly, in clear steps. The other
scribbles everything on one line. The teacher can check the neat one in ten seconds and has to
squint at the scribble for five minutes, and might mark it wrong by mistake.
:::

SQL is read far more often than it is written: in code review, while debugging an incident at
2 a.m., when a new teammate changes a report a year later. The database does not care how your
query looks. People do. Here is the same query twice. Both run and return the same rows:

```sql
select c.name,count(*) n,sum(oi.quantity*oi.unit_price) s from customers c,orders o,
order_items oi where c.id=o.customer_id and o.id=oi.order_id and o.status<>'cancelled'
group by c.name having sum(oi.quantity*oi.unit_price)>500 order by 3 desc;
```

```sql
SELECT
  c.name,
  count(DISTINCT o.id)                AS orders,
  sum(oi.quantity * oi.unit_price)    AS revenue
FROM customers AS c
JOIN orders AS o       ON o.customer_id = c.id
JOIN order_items AS oi ON oi.order_id = o.id
WHERE o.status <> 'cancelled'
GROUP BY c.name
HAVING sum(oi.quantity * oi.unit_price) > 500
ORDER BY revenue DESC;
```

```text
     name      | orders | revenue
---------------+--------+---------
 George Miller |      2 | 2597.00
 Kiran Rao     |      2 | 2499.99
 Asha Patel    |      4 | 1931.94
 Ethan Brown   |      3 | 1254.99
 Chen Wei      |      3 | 1178.00
 Hana Sato     |      3 |  949.45
(6 rows)
```

The second version also fixed a bug the first one hid: `count(*)` counted **order lines**, not
orders. Clear formatting makes mistakes visible.

## Formatting rules that work

There is no single official SQL style, but teams that write great SQL agree on most of this:

1. **One clause per line**: `SELECT`, `FROM`, each `JOIN`, `WHERE`, `GROUP BY`, `HAVING`,
   `ORDER BY`, `LIMIT` each start a new line at the same indentation.
2. **One selected column per line** when there are more than two or three, so diffs show exactly
   which column changed.
3. **Explicit `JOIN … ON`**, never comma joins with the condition in `WHERE`. A comma join with a
   forgotten condition silently becomes a cross join that multiplies rows.
4. **Meaningful aliases**: `c` for customers and `oi` for order items is fine in a short query;
   `t1`, `t2`, `a`, `b` are not. Write `AS` for column aliases so they stand out.
5. **Qualify every column** in a query with more than one table (`o.status`, not `status`). It
   prevents "ambiguous column" errors when someone later adds a column with the same name.
6. **Keywords in one case**: uppercase keywords (`SELECT`, `JOIN`) with lowercase names is the
   most common convention and the one this series uses. Lowercase everything is also fine. Mixing
   is not.
7. **Name columns in `ORDER BY` and `GROUP BY`**, not positions (`ORDER BY 3`). Positions break
   silently when someone adds a column to the `SELECT` list.
8. **Let a formatter do it.** `pgFormatter`, `sql-formatter` (in Prettier via a plugin) or
   SQLFluff (which also lints) keep a whole team consistent automatically.

:::tip Leading or trailing commas?
Some teams put commas at the start of lines (`, revenue`) so that adding or commenting out the
last column touches one line. Others find trailing commas more natural. Either is fine; pick one
per project and let the formatter enforce it.
:::

## Naming conventions

:::eli10 Labels on storage boxes
If every box in the garage is labelled the same way, "kitchen: plates", "kitchen: cups", anyone
can find things. If one says "Kitchen Stuff!!", another "plates?" and another "box 7", nobody can.
:::

### Use snake_case and avoid quotes

PostgreSQL **folds unquoted identifiers to lowercase**. `CREATE TABLE Users` creates `users`.
If you quote a name (`"firstName"`), it keeps its case, and from then on you must quote it
**every time**:

```sql
-- db: empty
-- expect: error
CREATE TABLE "AppUsers" ("firstName" text, last_name text);
INSERT INTO "AppUsers" VALUES ('Asha', 'Patel');

SELECT firstName FROM "AppUsers";         -- folded to firstname: not found
SELECT "firstName", last_name FROM "AppUsers";
```

```text
ERROR:  column "firstname" does not exist
HINT:  Perhaps you meant to reference the column "AppUsers.firstName".

 firstName | last_name
-----------+-----------
 Asha      | Patel
(1 row)
```

JavaScript developers often want `camelCase` columns to match their objects. Don't put that in the
database. Use `snake_case` in SQL and map names in the application layer (most ORMs and query
builders have a setting for it, such as Prisma's `@map` or Drizzle's `casing: "snake_case"`).

### A naming cheat sheet

| Thing | Convention | Examples |
|---|---|---|
| Tables | `snake_case`, plural *or* singular, consistently | `customers`, `order_items` |
| Primary key | `id` | `customers.id` |
| Foreign key | `<singular referenced table>_id` | `orders.customer_id` |
| Booleans | `is_`, `has_`, `can_` prefix | `is_active`, `has_shipped` |
| Timestamps | `_at` suffix, `timestamptz` | `created_at`, `shipped_at` |
| Dates | `_on` suffix (or `_date`) | `joined_on`, `hired_on` |
| Amounts | Unit in the name if ambiguous | `price`, `weight_kg`, `duration_ms` |
| Constraints and indexes | `<table>_<columns>_<kind>` | `orders_customer_id_fkey`, `customers_email_key`, `orders_ordered_at_idx` |

**Plural or singular?** Both camps have good arguments ("a table holds many customers" vs "each
row is a customer"). The shop database uses plural. What matters is that a project never mixes
`customer` and `orders`.

**Avoid reserved words** as names: `user`, `order`, `group`, `table`, `select`, `default`. They
need quoting forever. `app_user`, `orders` and `user_group` cost nothing:

```sql
-- db: empty
-- expect: error
CREATE TABLE user (id int);
CREATE TABLE app_user (id int);
```

```text
ERROR:  syntax error at or near "user"

CREATE TABLE
```

### Comments and COMMENT ON

Comment the **why**, not the what. `-- join orders` adds nothing; `-- cancelled orders never
count towards loyalty tiers (decided with finance, 2025-03)` saves the next person a meeting.
SQL has line comments (`-- …`) and block comments (`/* … */`).

For the schema itself, `COMMENT ON` stores documentation **inside the database**, where psql
(`\d+`), GUI tools and documentation generators show it:

```sql
COMMENT ON TABLE order_items IS
  'One line per product in an order. Prices are frozen at checkout.';
COMMENT ON COLUMN order_items.unit_price IS
  'Price actually paid per unit; may differ from products.price';

SELECT obj_description('order_items'::regclass, 'pg_class') AS table_comment;
SELECT col_description('order_items'::regclass, 4) AS unit_price_comment;
```

```text
                          table_comment
------------------------------------------------------------------
 One line per product in an order. Prices are frozen at checkout.
(1 row)

                      unit_price_comment
--------------------------------------------------------------
 Price actually paid per unit; may differ from products.price
(1 row)
```

## Anti-patterns and their fixes

:::eli10 Bad habits that look harmless
Some habits look fine until they bite: running down the stairs with your shoelaces untied works
nine times out of ten. These SQL habits work in development with 20 rows and fall over in
production with 20 million.
:::

### 1. SELECT * in application code

`SELECT *` is great for exploring in psql. In application code it causes problems:

- It fetches columns you don't need (sometimes huge `text` or `jsonb` values), wasting I/O,
  memory and network.
- It prevents **index-only scans**, which can answer a query from an index alone when every
  selected column is in it.
- The result changes shape when someone adds, drops or reorders columns, which breaks code that
  reads columns by position and leaks new (perhaps sensitive) columns into API responses.

**Fix:** list the columns you need. `SELECT id, name, price FROM products`.

### 2. Functions on indexed columns

An index on `ordered_at` stores values of `ordered_at`. It cannot answer questions about
`extract(year FROM ordered_at)`, because that is a different value. Wrapping an indexed column in a
function (or doing arithmetic on it) usually makes the index useless. A condition the index can
use is called **sargable** ("search-argument-able").

The demo below turns off sequential scans so that PostgreSQL uses an index whenever it **can**
(on 20 rows it would read the whole table anyway). Watch which query can use the index:

```sql
CREATE INDEX products_added_on_idx ON products (added_on);
SET enable_seqscan = off;      -- demo only: "use an index if at all possible"

EXPLAIN (COSTS OFF)
SELECT name FROM products WHERE extract(year FROM added_on) = 2024;      -- not sargable

EXPLAIN (COSTS OFF)
SELECT name FROM products
WHERE added_on >= '2024-01-01' AND added_on < '2025-01-01';               -- sargable
```

```text
                        QUERY PLAN
-----------------------------------------------------------
 Seq Scan on products
   Disabled: true
   Filter: (EXTRACT(year FROM added_on) = '2024'::numeric)
(3 rows)

                                      QUERY PLAN
--------------------------------------------------------------------------------------
 Index Scan using products_added_on_idx on products
   Index Cond: ((added_on >= '2024-01-01'::date) AND (added_on < '2025-01-01'::date))
(2 rows)
```

The first plan still scans the whole table ("Disabled: true" means the planner had no other
option). The second uses the index.

**Fixes:**

- Rewrite as a **range on the raw column**: `added_on >= '2024-01-01' AND added_on <
  '2025-01-01'`. Prefer half-open ranges (`>=` and `<`) over `BETWEEN`, which includes the end and
  is a classic off-by-one bug with timestamps (`BETWEEN '2025-03-01' AND '2025-03-31'` misses
  everything after midnight on the 31st).
- Or, if you always query by the expression, create an **expression index** on exactly that
  expression: `CREATE INDEX ON customers (lower(email))` makes `WHERE lower(email) = $1` sargable.
- Move arithmetic to the other side: `WHERE price > 100 / 1.2`, not `WHERE price * 1.2 > 100`.

### 3. Long OR chains

```pgsql
-- hard to read, easy to break when mixing AND and OR
WHERE status = 'pending' OR status = 'paid' OR status = 'shipped'

-- clearer and the planner handles it as one index-friendly condition
WHERE status IN ('pending', 'paid', 'shipped')
-- from application code, pass one array parameter
WHERE status = ANY($1::text[])
```

`OR` across **different** columns (`WHERE email = $1 OR phone = $2`) is harder for the planner.
PostgreSQL can combine two indexes with a `BitmapOr`, but if that is still slow, rewriting as a
`UNION` of two simple queries is a reliable fix.

And remember precedence: `AND` binds tighter than `OR`. `WHERE country = 'India' OR country = 'UK'
AND status = 'paid'` means `India OR (UK AND paid)`. Use `IN` or parentheses.

### 4. Implicit casts on the column side

When a comparison mixes types, PostgreSQL casts one side. If it has to cast the **column**, the
index on the column cannot be used:

```sql
SET enable_seqscan = off;

EXPLAIN (COSTS OFF) SELECT name FROM products WHERE id = 5.0;   -- numeric literal
EXPLAIN (COSTS OFF) SELECT name FROM products WHERE id = 5;     -- integer literal
```

```text
           QUERY PLAN
---------------------------------
 Seq Scan on products
   Disabled: true
   Filter: ((id)::numeric = 5.0)
(3 rows)

                 QUERY PLAN
--------------------------------------------
 Index Scan using products_pkey on products
   Index Cond: (id = 5)
(2 rows)
```

`id = 5.0` casts every `id` to `numeric`, so the primary key index is ignored. The same happens
when an application sends a parameter with the wrong type (a JavaScript number that a driver
marks as `numeric`, or a `text` parameter compared to a `uuid` column cast to text). **Fix:** make
literals and parameters match the column type (`$1::int`), and never cast the column.

### 5. NOT IN with a subquery that can return NULL

Volume 1, Chapter 7 explained the trap; it is worth repeating because it returns **wrong results
without an error**. If the subquery returns even one `NULL`, `NOT IN` returns no rows at all:

```sql
-- products that are not featured (the list contains a NULL by mistake)
CREATE TABLE featured (product_id int);
INSERT INTO featured VALUES (1), (3), (NULL);

SELECT count(*) AS not_in_result
FROM products WHERE id NOT IN (SELECT product_id FROM featured);

SELECT count(*) AS not_exists_result
FROM products p WHERE NOT EXISTS (SELECT 1 FROM featured f WHERE f.product_id = p.id);
```

```text
 not_in_result
---------------
             0
(1 row)

 not_exists_result
-------------------
                18
(1 row)
```

`id NOT IN (1, 3, NULL)` means `id <> 1 AND id <> 3 AND id <> NULL`, and `id <> NULL` is
unknown, so no row qualifies. **Fix:** use `NOT EXISTS` (or a `LEFT JOIN … IS NULL` anti-join),
which is NULL-safe and plans just as well.

### 6. COUNT(*) to check existence

```pgsql
-- counts every matching row, even if there are millions, then compares
SELECT count(*) > 0 FROM orders WHERE customer_id = 7;

-- stops at the first match
SELECT EXISTS (SELECT 1 FROM orders WHERE customer_id = 7);
```

In JavaScript terms: `array.filter(fn).length > 0` versus `array.some(fn)`. Use `EXISTS` for
yes/no questions, `LIMIT 1` when you want one example row.

### More anti-patterns, briefly

| Anti-pattern | Why it hurts | Better |
|---|---|---|
| `SELECT DISTINCT` to remove duplicates from a join | Hides a fan-out bug; sorts all rows | Fix the join, or use `EXISTS` |
| `UNION` when duplicates are impossible | Sorts/hashes to remove duplicates | `UNION ALL` |
| `OFFSET 100000` for deep pages | Reads and discards 100,000 rows | Keyset pagination (Chapter 3) |
| Filtering non-aggregates in `HAVING` | Groups rows that are then thrown away | Move the condition to `WHERE` |
| `WHERE col LIKE '%term%'` on big tables | Cannot use a B-tree index | `pg_trgm` or full-text search (Volume 3) |
| Correlated subquery per row in `SELECT` for big results | Runs once per row | Join or `LATERAL` with aggregation |
| `float` for money | Rounding errors | `numeric` (Chapter 8) |
| Building SQL with string concatenation | SQL injection | Parameters (Volume 4) |

## Readable decomposition with CTEs

:::eli10 Building with Lego, one bag at a time
A big Lego set comes in numbered bags. You build bag 1, then bag 2 on top of it. If something is
wrong, you know which bag to check. One giant pile of bricks would be much harder.
:::

A complex question is easier to write, read and debug as a sequence of **named steps**. CTEs
(Chapter 1) are perfect for this. Suppose the business asks: "For each country, what share of
revenue comes from loyal customers (customers with 3 or more non-cancelled orders)?"

```sql
WITH valid_orders AS (              -- step 1: the orders that count
  SELECT id, customer_id
  FROM orders
  WHERE status <> 'cancelled'
),
order_revenue AS (                  -- step 2: revenue per order
  SELECT o.id, o.customer_id, sum(oi.quantity * oi.unit_price) AS revenue
  FROM valid_orders AS o
  JOIN order_items AS oi ON oi.order_id = o.id
  GROUP BY o.id, o.customer_id
),
customer_stats AS (                 -- step 3: per customer, with a loyalty flag
  SELECT customer_id, count(*) AS orders, sum(revenue) AS revenue,
         count(*) >= 3 AS is_loyal
  FROM order_revenue
  GROUP BY customer_id
)
SELECT c.country,                   -- step 4: per country
       sum(s.revenue)                                     AS revenue,
       round(100 * COALESCE(sum(s.revenue) FILTER (WHERE s.is_loyal), 0)
                 / sum(s.revenue), 1)                     AS loyal_share_pct
FROM customer_stats AS s
JOIN customers AS c ON c.id = s.customer_id
GROUP BY c.country
ORDER BY revenue DESC;
```

```text
 country | revenue | loyal_share_pct
---------+---------+-----------------
 India   | 4680.91 |            41.3
 USA     | 3851.99 |            32.6
 China   | 1178.00 |           100.0
 Japan   |  949.45 |           100.0
 UK      |  391.45 |           100.0
 Spain   |  347.99 |             0.0
 Ireland |  135.50 |             0.0
(7 rows)
```

Each step has one job and a name that explains it. While developing, you can end the query with
`SELECT * FROM customer_stats` to check an intermediate step. Since PostgreSQL 12, simple CTEs
referenced once are inlined, so this style costs nothing in performance.

## Testing queries with known data

:::eli10 Checking your calculator
Before you trust a new calculator, you type 2 + 2 and check it says 4. Before you trust a query on
millions of rows, try it on a few rows where you already know the right answer.
:::

A query that runs without errors is not necessarily correct. Professionals test queries like code:

1. **Build a tiny data set with a `VALUES` list**, including the awkward cases: NULLs, ties,
   duplicates, empty groups, boundary dates.
2. **Write down the expected answer before running the query.**
3. **Compare automatically** with `EXCEPT` in both directions: if both return nothing, the result
   matches exactly.

Here we test the "loyal customer" logic on hand-made data, including a customer whose third order
was cancelled (they must **not** count as loyal):

```sql
WITH test_orders (id, customer_id, status) AS (
  VALUES (1, 100, 'paid'), (2, 100, 'paid'), (3, 100, 'shipped'),   -- loyal
         (4, 200, 'paid'), (5, 200, 'paid'), (6, 200, 'cancelled'), -- only 2 count
         (7, 300, 'pending')                                        -- single order
),
actual AS (
  SELECT customer_id, count(*) >= 3 AS is_loyal
  FROM test_orders WHERE status <> 'cancelled'
  GROUP BY customer_id
),
expected (customer_id, is_loyal) AS (
  VALUES (100, true), (200, false), (300, false)
)
SELECT 'missing' AS problem, * FROM (SELECT * FROM expected EXCEPT SELECT * FROM actual) m
UNION ALL
SELECT 'unexpected', * FROM (SELECT * FROM actual EXCEPT SELECT * FROM expected) u;
```

```text
 problem | customer_id | is_loyal
---------+-------------+----------
(0 rows)
```

Zero rows means the logic is right. Change `status <> 'cancelled'` to `true` and the test prints
the two rows that differ. In a real project, such tests run against a real PostgreSQL in your test
suite (Volume 4, Chapter 12), and a `DO` block with `ASSERT` can fail loudly:

```sql
DO $$
BEGIN
  ASSERT (SELECT count(*) FROM orders WHERE status = 'cancelled') = 2,
         'expected exactly 2 cancelled orders in the sample data';
  ASSERT NOT EXISTS (SELECT 1 FROM order_items WHERE quantity <= 0),
         'order lines must have a positive quantity';
  RAISE NOTICE 'all checks passed';
END;
$$;
```

```text
NOTICE:  all checks passed
DO
```

## Reading error messages

:::eli10 The error is a helpful note, not a scolding
When the database refuses your query, it leaves a note saying what was wrong and often where and
how to fix it. Reading the whole note carefully is faster than guessing.
:::

A PostgreSQL error has several parts: the **message**, often a **DETAIL** (the specific row or
value), a **HINT** (a suggestion), and in psql a **LINE** with a caret `^` pointing at the
position:

```psql
shop=# SELECT nme FROM customers;
ERROR:  column "nme" does not exist
LINE 1: SELECT nme FROM customers;
               ^
HINT:  Perhaps you meant to reference the column "customers.name".
```

Every error also has a five-character **SQLSTATE** code (`42703` for undefined column, `23505` for
unique violation) that applications should check instead of matching message text. These are the
errors you will meet most often:

```sql
-- expect: error
SELECT country, name, count(*) FROM customers GROUP BY country;
SELECT id FROM orders JOIN customers ON customers.id = orders.customer_id;
SELECT (SELECT id FROM orders WHERE customer_id = 1) AS one_order;
SELECT 'abc'::int;
SELECT name FROM products WHERE price > 'cheap';
```

```text
ERROR:  column "customers.name" must appear in the GROUP BY clause or be used in an aggregate function

ERROR:  column reference "id" is ambiguous

ERROR:  more than one row returned by a subquery used as an expression

ERROR:  invalid input syntax for type integer: "abc"

ERROR:  invalid input syntax for type numeric: "cheap"
```

| Error | What it means | Usual fix |
|---|---|---|
| `must appear in the GROUP BY clause or be used in an aggregate function` | A selected column has many values per group | Group by it, aggregate it, or group by the primary key |
| `column reference "id" is ambiguous` | Two joined tables have that column | Qualify it: `orders.id` |
| `more than one row returned by a subquery used as an expression` | A scalar subquery returned several rows | Add a condition, `LIMIT 1` with `ORDER BY`, or use `IN`/`EXISTS` |
| `invalid input syntax for type …` | A value cannot be converted | Fix the data or the cast; validate input |
| `syntax error at or near "…"` | The parser got lost just before that word | Look at the token *before*: a missing comma, a reserved word, an extra comma |
| `operator does not exist: text = integer` | Comparing incompatible types | Cast the value (not the column) |
| `current transaction is aborted` | An earlier statement failed | Find the *first* error, then `ROLLBACK` (Chapter 12) |

## A query review checklist

Use this before you merge any non-trivial query:

**Correctness**

- Does every join have the right condition, and can any join **multiply rows** (fan-out) before
  an aggregate?
- Are **NULLs** handled: `NOT IN` subqueries, `COUNT(col)` vs `COUNT(*)`, `=` vs `IS NOT DISTINCT
  FROM`, outer-join columns in `WHERE`?
- Are **date ranges half-open** and in the right time zone?
- Is the **sort order deterministic** (a unique tiebreaker like `id`) when paginating or picking
  "the latest"?
- Are cancelled, deleted or test rows excluded where they should be?

**Clarity**

- Explicit column list, explicit `JOIN … ON`, qualified columns, meaningful aliases?
- Complex logic split into named CTE steps, with a comment explaining any business rule?

**Performance**

- Are filter conditions **sargable** (no functions or casts on indexed columns)?
- Is there an index for the main filter and join columns, and did you look at `EXPLAIN` on
  realistic data (Volume 3, Chapter 5)?
- `EXISTS` for existence, `UNION ALL` where possible, keyset pagination for deep pages?

**Safety**

- Values passed as **parameters**, never concatenated?
- Writes (`UPDATE`/`DELETE`) have a `WHERE`, were tried as a `SELECT` first, and run in a
  transaction?

## Practice

:::question Q1. Why is `WHERE date_trunc('day', ordered_at) = '2025-03-09'` slow on a big table with an index on `ordered_at`, and how do you rewrite it?
**Answer:** The function is applied to the column, so the index on raw `ordered_at` values cannot be
used and every row is computed and checked. Rewrite as a half-open range on the raw column:
`WHERE ordered_at >= '2025-03-09' AND ordered_at < '2025-03-10'`.
:::

:::question Q2. What does this return, if `featured` contains the values 1, 3 and NULL?
```pgsql
SELECT count(*) FROM products WHERE id NOT IN (SELECT product_id FROM featured);
```

**Answer:** `0`. `NOT IN` against a list containing `NULL` is never true (it is false or unknown
for every row). `NOT EXISTS` would return the 18 products not in the list.
:::

:::question Q3. A column was created as `"createdAt"`. What happens with `SELECT createdAt FROM events`?
**Answer:** An error: `column "createdat" does not exist`. Unquoted identifiers are folded to
lowercase, but the column's real name is the case-sensitive `createdAt`, so it must be quoted every
time. That is why columns should be `snake_case` (`created_at`).
:::

:::question Q4. Why prefer `EXISTS (SELECT 1 FROM orders WHERE customer_id = 7)` over `SELECT count(*) > 0 FROM orders WHERE customer_id = 7`?
**Answer:** `EXISTS` stops at the first matching row; `count(*)` must find and count all matching
rows before comparing. The answers are the same but `EXISTS` does less work and states the intent
clearly.
:::

:::question Q5. What is wrong with `ORDER BY 2 DESC` in production code?
**Answer:** It sorts by the second item of the `SELECT` list. If someone adds or reorders columns,
the query silently sorts by a different column. Use the column name or alias.
:::

:::question Q6. Why can `WHERE id = 5.0` ignore the primary key index on an integer `id`?
**Answer:** `5.0` is `numeric`, and there is no integer = numeric operator for the index, so
PostgreSQL casts every `id` to `numeric` to compare. A cast on the column side makes the index
unusable. Use `5` or `$1::int`.
:::

:::question Q7. A report uses `SELECT DISTINCT c.name … FROM customers c JOIN orders o …` to list customers who ordered. What's a better way and why?
**Answer:** `SELECT c.name FROM customers c WHERE EXISTS (SELECT 1 FROM orders o WHERE
o.customer_id = c.id)`. It expresses the question ("customers with at least one order") directly,
does not create and then remove duplicates, and will not hide fan-out bugs if the query grows. (It
also keeps two different customers with the same name, which `DISTINCT c.name` would merge.)
:::

:::question Q8. What does the HINT in `column "nme" does not exist … HINT: Perhaps you meant to reference the column "customers.name"` tell you?
**Answer:** PostgreSQL found a column with a similar name and suggests it: here it is a typo.
Always read the `DETAIL` and `HINT` lines; they often contain the fix.
:::

:::exercise Clean up a messy report
A teammate wrote this query for "customers from India and their number of delivered orders in
2025". It runs, but it is hard to read, uses a non-sargable date filter, mixes `AND`/`OR` without
parentheses and counts the wrong thing. Rewrite it properly.

```pgsql
select * , (select count(*) from orders where customer_id=customers.id and
status='delivered' and extract(year from ordered_at)=2025) from customers
where country='India' or country='india' and joined_on is not null order by 7 desc
```

**Solution**

```sql
SELECT
  c.id,
  c.name,
  count(o.id) AS delivered_orders_2025
FROM customers AS c
LEFT JOIN orders AS o
       ON o.customer_id = c.id
      AND o.status = 'delivered'
      AND o.ordered_at >= '2025-01-01'
      AND o.ordered_at <  '2026-01-01'
WHERE c.country = 'India'
GROUP BY c.id, c.name
ORDER BY delivered_orders_2025 DESC, c.id;
```

```text
 id |    name     | delivered_orders_2025
----+-------------+-----------------------
  1 | Asha Patel  |                     2
 11 | Kiran Rao   |                     2
  6 | Fatima Khan |                     1
(3 rows)
```

Explicit columns instead of `*`; a `LEFT JOIN` with the order conditions in `ON` so customers
with zero orders still appear (with `count(o.id)` = 0); a half-open, sargable date range; no
ambiguous `OR` (the original `country='India' or country='india' and …` grouped as
`India OR (india AND …)`); and an `ORDER BY` with a name and a deterministic tiebreaker.
:::

:::exercise Prove a query with a test
The finance team defines "average order value" (AOV) as total revenue of non-cancelled orders
divided by the number of non-cancelled orders **that have at least one item**. Write the AOV query
against a test `VALUES` data set that includes a cancelled order and an order without items, state
the expected answer, and check it.

**Solution**

```sql
WITH test_orders (id, status) AS (
  VALUES (1, 'paid'), (2, 'delivered'), (3, 'cancelled'), (4, 'pending')
),
test_items (order_id, quantity, unit_price) AS (
  VALUES (1, 2, 10.00), (1, 1, 30.00),   -- order 1: 50
         (2, 1, 100.00),                 -- order 2: 100
         (3, 5, 20.00)                   -- cancelled: ignored
                                         -- order 4 has no items: ignored
),
per_order AS (
  SELECT o.id, sum(i.quantity * i.unit_price) AS total
  FROM test_orders AS o
  JOIN test_items AS i ON i.order_id = o.id     -- inner join drops itemless orders
  WHERE o.status <> 'cancelled'
  GROUP BY o.id
)
SELECT round(avg(total), 2) AS aov,
       round(avg(total), 2) = 75.00 AS matches_expected
FROM per_order;
```

```text
  aov  | matches_expected
-------+------------------
 75.00 | t
(1 row)
```

Expected: (50 + 100) / 2 = 75.00. The test data deliberately includes the two traps in the
definition. Once the logic passes, replace the `VALUES` lists with the real `orders` and
`order_items` tables.
:::

:::exercise Make it sargable
The support dashboard looks up customers by email, case-insensitively, with
`WHERE lower(email) = lower($1)`, and it is slow on the production table. Create the index that
makes this exact query able to use an index, and prove it with `EXPLAIN` on the sample database
(turn off sequential scans for the demo).

**Solution**

```sql
SET enable_seqscan = off;

EXPLAIN (COSTS OFF)
SELECT id, name FROM customers WHERE lower(email) = lower('Asha@Example.com');

CREATE INDEX customers_lower_email_idx ON customers (lower(email));

EXPLAIN (COSTS OFF)
SELECT id, name FROM customers WHERE lower(email) = lower('Asha@Example.com');
```

```text
                     QUERY PLAN
-----------------------------------------------------
 Seq Scan on customers
   Disabled: true
   Filter: (lower(email) = 'asha@example.com'::text)
(3 rows)

CREATE INDEX

                       QUERY PLAN
---------------------------------------------------------
 Index Scan using customers_lower_email_idx on customers
   Index Cond: (lower(email) = 'asha@example.com'::text)
(2 rows)
```

Before the index, the existing unique index on `email` cannot help, because it stores the
original values, not `lower(email)`. The expression index stores exactly what the query searches
for. Make it `UNIQUE` too, and two accounts can never differ only by letter case. (The `citext`
type, Volume 3, Chapter 2, is an alternative.)
:::

:::remember
- Format for humans: one clause per line, explicit `JOIN … ON`, qualified columns, meaningful
  aliases, names instead of positions; let a formatter enforce it.
- Use unquoted `snake_case` names, avoid reserved words, follow `_id`, `_at`, `is_` conventions,
  and document with `COMMENT ON`.
- List columns instead of `SELECT *` in code.
- Keep conditions sargable: no functions or casts on indexed columns; half-open ranges; expression
  indexes when needed.
- Prefer `IN`/`ANY` to OR chains, `NOT EXISTS` to `NOT IN`, `EXISTS` to `COUNT(*) > 0`,
  `UNION ALL` to `UNION`.
- Split complex queries into named CTE steps and test them on tiny known data with `EXCEPT`.
- Read the whole error: message, DETAIL, HINT, position and SQLSTATE.
:::
