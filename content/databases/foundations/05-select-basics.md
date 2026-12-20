# Reading Data with SELECT

:::goals
- Write SELECT … FROM queries that choose columns, rename them with aliases and compute expressions
- Explain why `SELECT *` is fine for exploring but risky in application code
- Filter rows with WHERE using comparison operators, AND, OR, NOT and correct operator precedence
- Use IN, BETWEEN, LIKE and ILIKE, including wildcards, escaping and quotes inside strings
- Sort with ORDER BY on several columns, ASC/DESC and NULLS FIRST/LAST
- Page through results with LIMIT/OFFSET and FETCH FIRST … WITH TIES
- Remove duplicates with DISTINCT
- Explain the logical order a query runs in (FROM → WHERE → SELECT → ORDER BY → LIMIT) and use it to fix errors
:::

## Your First SELECT

:::eli10 Asking the librarian for specific pages
A `SELECT` is a polite request to the librarian: "From the **customers** notebook, please
copy out the **name** and **city** of every person." `FROM` says which notebook. The words
after `SELECT` say which facts to copy. The librarian hands you a fresh sheet of paper with
just those facts. The notebook itself is never changed.
:::

`SELECT` is the statement that reads data. It never changes anything, so you can run it as
often as you like. The smallest useful form has two parts:

```sql
SELECT name, city
FROM customers;
```
```text
     name      |   city
---------------+-----------
 Asha Patel    | Mumbai
 Ben Carter    | London
 Chen Wei      | Shanghai
 Diana Lopez   | Madrid
 Ethan Brown   | New York
 Fatima Khan   |
 George Miller | Austin
 Hana Sato     | Tokyo
 Ivan Petrov   |
 Julia Rossi   | Rome
 Kiran Rao     | Bengaluru
 Liam O'Brien  | Dublin
(12 rows)
```

- `SELECT name, city` lists the **columns** you want, separated by commas, in the order you
  want them.
- `FROM customers` names the **table** to read.
- The semicolon ends the statement.

The result is itself a table (remember **closure** from chapter 3): a header row, a dashed
line, the rows, and a row count. Notice that Fatima Khan and Ivan Petrov show an empty city.
That empty-looking value is `NULL`, "unknown", which gets its own chapter (chapter 7).

SQL ignores extra spaces and line breaks, and keywords are case-insensitive. All of these are
the same query:

```text
SELECT name, city FROM customers;
select name, city from customers;
SELECT name,
       city
FROM   customers;
```

This series puts each clause on its own line, which makes longer queries much easier to read.

### SELECT * and why to avoid it in code

`*` means "every column, in table order". It's perfect for a quick look at a table:

```sql
SELECT * FROM categories;
```
```text
 id |      name      | parent_id
----+----------------+-----------
  1 | Electronics    |
  2 | Books          |
  3 | Home & Kitchen |
  4 | Laptops        |         1
  5 | Phones         |         1
  6 | Accessories    |         1
  7 | Programming    |         2
  8 | Fiction        |         2
  9 | Audio          |         6
(9 rows)
```

In **application code**, list the columns explicitly instead:

- **Waste.** You fetch columns you don't use. If someone later adds a big `description` or
  `photo` column, every query suddenly moves far more data.
- **Fragility.** Code that reads columns by position breaks when a column is added or
  reordered.
- **Lost speed.** Some fast query plans (index-only scans, Volume 3) only work when the
  query asks for the columns an index contains.
- **Leaks.** A new `password_hash` column could quietly end up in an API response.

:::tip Explore with *, ship with names
Use `SELECT *` freely in psql or the playground while exploring. Before the query goes into
your app, replace `*` with the columns the code really needs.
:::

### Column aliases

An **alias** renames a column in the result with `AS`. It doesn't change the table, only the
label on the answer sheet. API code often uses aliases to match the names the frontend
expects:

```sql
SELECT name AS product, price AS price_usd
FROM products
WHERE id <= 3;
```
```text
    product    | price_usd
---------------+-----------
 Laptop Pro 14 |   1499.00
 Laptop Air 13 |    999.00
 Phone X       |    799.00
(3 rows)
```

`AS` is optional (`SELECT name product` also works), but writing it makes intent clear and
avoids confusion. Unquoted names are folded to lowercase. If you want spaces or capitals in an
alias, wrap it in **double quotes**:

```sql
SELECT name AS "Product Name", stock AS "In Stock"
FROM products
WHERE id = 1;
```
```text
 Product Name  | In Stock
---------------+----------
 Laptop Pro 14 |       12
(1 row)
```

:::warning Double quotes vs single quotes
In SQL, **single quotes** make a text value: `'Mumbai'`. **Double quotes** make a name (an
identifier): `"Product Name"`. Mixing them up is the most common beginner error.
`WHERE city = "Mumbai"` fails because PostgreSQL looks for a *column* called Mumbai.
:::

### Expressions: computing new columns

The `SELECT` list can contain **expressions**, not just column names. PostgreSQL computes
them for every row:

```sql
SELECT name,
       price,
       stock,
       price * stock            AS stock_value,
       round(price * 0.9, 2)    AS sale_price,
       upper(name)              AS shouting
FROM products
WHERE id <= 4;
```
```text
     name      |  price  | stock | stock_value | sale_price |   shouting
---------------+---------+-------+-------------+------------+---------------
 Laptop Pro 14 | 1499.00 |    12 |    17988.00 |    1349.10 | LAPTOP PRO 14
 Laptop Air 13 |  999.00 |    25 |    24975.00 |     899.10 | LAPTOP AIR 13
 Phone X       |  799.00 |    40 |    31960.00 |     719.10 | PHONE X
 Phone Lite    |  399.00 |     0 |        0.00 |     359.10 | PHONE LITE
(4 rows)
```

Useful pieces to start with:

| Expression | Meaning | Example |
|---|---|---|
| `+ - * /` | Arithmetic | `price * stock` |
| `%` | Remainder | `id % 2` (0 for even ids) |
| `\|\|` | Join text together (concatenate) | `name \|\| ' (' \|\| country \|\| ')'` |
| `round(x, n)` | Round to n decimal places | `round(price * 0.9, 2)` |
| `upper(t)`, `lower(t)`, `length(t)` | Text functions | `lower(email)` |

You can even run `SELECT` with no table at all, which makes it a handy calculator:

```sql
SELECT 7 * 6           AS answer,
       'Hello, ' || 'SQL' AS greeting,
       7 / 2           AS int_division,
       7 / 2.0         AS dec;
```
```text
 answer |  greeting  | int_division |        dec
--------+------------+--------------+--------------------
     42 | Hello, SQL |            3 | 3.5000000000000000
(1 row)
```

:::warning Integer division
`7 / 2` is `3`, not `3.5`. When both sides are whole numbers (integers), PostgreSQL does
integer division and throws away the remainder, like `Math.trunc(7 / 2)` in JavaScript. Make
one side a decimal (`7 / 2.0` or `7::numeric / 2`) to keep the fraction. Chapter 6 explains
types and casting.
:::

## Filtering Rows with WHERE

:::eli10 A sieve for rows
Pour all the rows through a sieve. `WHERE` is the shape of the holes: only rows that make the
condition **true** fall through into your result. Everything else stays behind.
:::

`WHERE` keeps only the rows for which a condition is true. It comes after `FROM`:

```sql
SELECT name, country
FROM customers
WHERE country = 'India';
```
```text
    name     | country
-------------+---------
 Asha Patel  | India
 Fatima Khan | India
 Kiran Rao   | India
(3 rows)
```

### Comparison operators

| Operator | Meaning | Example |
|---|---|---|
| `=` | Equal (one `=`, not `==` or `===`) | `status = 'paid'` |
| `<>` or `!=` | Not equal | `status <> 'cancelled'` |
| `<`, `>` | Less than, greater than | `price > 100` |
| `<=`, `>=` | Less or equal, greater or equal | `stock <= 20` |

They work on numbers, text and dates. Dates and timestamps are written as text in ISO format
(`'2025-01-01'`) and PostgreSQL converts them:

```sql
SELECT name, joined_on
FROM customers
WHERE joined_on >= '2024-09-01';
```
```text
     name     | joined_on
--------------+------------
 Ivan Petrov  | 2024-09-30
 Julia Rossi  | 2024-11-12
 Kiran Rao    | 2025-01-08
 Liam O'Brien | 2025-02-14
(4 rows)
```

Text comparison is **case-sensitive** and compares character by character:
`'india' = 'India'` is false. `<` and `>` on text follow alphabetical order according to the
database's **collation** (its sorting rules), which is why `'Zebra' > 'Apple'` is true.

### AND, OR, NOT

Combine conditions with logical operators, just like `&&`, `||` and `!` in JavaScript, but
spelled as words:

```sql
SELECT name, price, stock
FROM products
WHERE price < 50 AND stock > 100;
```
```text
       name        | price | stock
-------------------+-------+-------
 USB-C Cable       | 12.99 |   300
 Wireless Mouse    | 24.50 |   150
 The Silent Harbor | 18.99 |   120
(3 rows)
```

```sql
SELECT id, status
FROM orders
WHERE status = 'pending' OR status = 'paid';
```
```text
 id | status
----+---------
 23 | paid
 24 | paid
 25 | pending
 26 | pending
 27 | paid
 28 | pending
(6 rows)
```

```sql
SELECT name, country
FROM customers
WHERE NOT country = 'India' AND id <= 4;
```
```text
    name     | country
-------------+---------
 Ben Carter  | UK
 Chen Wei    | China
 Diana Lopez | Spain
(3 rows)
```

### Operator precedence: the AND-before-OR trap

:::eli10 Times before plus
In maths, `2 + 3 × 4` is 14, not 20, because you multiply first. SQL has the same kind of
rule for logic: `NOT` first, then `AND`, then `OR`. If you forget, your sieve has the wrong
holes.
:::

The order is: comparisons first, then **NOT**, then **AND**, then **OR**. Suppose the
marketing team wants "customers from India or the UK who joined in 2025". This looks right
but is wrong:

```sql
SELECT name, country, joined_on
FROM customers
WHERE country = 'India' OR country = 'UK' AND joined_on >= '2025-01-01';
```
```text
    name     | country | joined_on
-------------+---------+------------
 Asha Patel  | India   | 2024-01-15
 Fatima Khan | India   | 2024-05-19
 Kiran Rao   | India   | 2025-01-08
(3 rows)
```

Because `AND` binds tighter, PostgreSQL read it as `India OR (UK AND joined in 2025)`. Every
Indian customer came back, whenever they joined, and Ben from the UK (who joined in 2024)
didn't. Parentheses fix it:

```sql
SELECT name, country, joined_on
FROM customers
WHERE (country = 'India' OR country = 'UK') AND joined_on >= '2025-01-01';
```
```text
   name    | country | joined_on
-----------+---------+------------
 Kiran Rao | India   | 2025-01-08
(1 row)
```

:::tip Always bracket mixed AND/OR
Whenever a `WHERE` has both `AND` and `OR`, add parentheses even if you know the rules. It
costs nothing and saves the next reader (often you) from a subtle bug.
:::

## IN, BETWEEN and LIKE

### IN: matches any value in a list

`IN (...)` is a short way to write several `OR … =` checks:

```sql
SELECT id, customer_id, status
FROM orders
WHERE status IN ('pending', 'paid')
ORDER BY id;
```
```text
 id | customer_id | status
----+-------------+---------
 23 |           5 | paid
 24 |           1 | paid
 25 |          12 | pending
 26 |           4 | pending
 27 |           7 | paid
 28 |           8 | pending
(6 rows)
```

`NOT IN` keeps rows that match none of the values. Be careful: if the list contains a `NULL`,
`NOT IN` returns **no rows at all**. That surprising trap is explained in chapter 7.

### BETWEEN: a range, both ends included

`x BETWEEN a AND b` means `x >= a AND x <= b`. Both ends are **included**:

```sql
SELECT name, price
FROM products
WHERE price BETWEEN 39.99 AND 54.00
ORDER BY price;
```
```text
           name            | price
---------------------------+-------
 Learning SQL Step by Step | 39.99
 JavaScript in Depth       | 44.50
 Cast Iron Pan             | 45.00
 The Database Handbook     | 54.00
(4 rows)
```

Both 39.99 and 54.00 made it in because the ends are inclusive.

:::warning BETWEEN and timestamps
`ordered_at BETWEEN '2025-03-01' AND '2025-03-31'` misses almost all of 31 March, because
`'2025-03-31'` means midnight at the *start* of that day. For time ranges, use a half-open
range instead: `ordered_at >= '2025-03-01' AND ordered_at < '2025-04-01'`. It's correct for
any precision and never double-counts the boundary.
:::

```sql
SELECT id, ordered_at
FROM orders
WHERE ordered_at >= '2025-03-01' AND ordered_at < '2025-04-01';
```
```text
 id |       ordered_at
----+------------------------
  7 | 2025-03-01 08:30:00+00
  8 | 2025-03-09 16:10:00+00
  9 | 2025-03-18 12:00:00+00
(3 rows)
```

### LIKE and ILIKE: pattern matching on text

`LIKE` compares text with a **pattern** that can contain two wildcards:

| Wildcard | Matches | Pattern example | Matches |
|---|---|---|---|
| `%` | Any number of characters, including none | `'Laptop%'` | Laptop Pro 14, Laptop Air 13 |
| `_` | Exactly one character | `'_hone%'` | Phone X, Phone Lite |

```sql
SELECT name
FROM products
WHERE name LIKE '%Phone%';
```
```text
    name
------------
 Phone X
 Phone Lite
(2 rows)
```

"Noise-Cancelling Headphones" contains "phone" with a lowercase p, so `LIKE '%Phone%'` (which
is case-sensitive) skipped it. **`ILIKE`** is PostgreSQL's case-insensitive version:

```sql
SELECT name
FROM products
WHERE name ILIKE '%phone%';
```
```text
            name
-----------------------------
 Phone X
 Phone Lite
 Noise-Cancelling Headphones
(3 rows)
```

`NOT LIKE` and `NOT ILIKE` keep the rows that don't match.

:::note ILIKE is PostgreSQL-only
`ILIKE` isn't in the SQL standard. The portable way is `lower(name) LIKE '%phone%'`. In
MySQL, `LIKE` is already case-insensitive with most default settings, which surprises people
moving between the two.
:::

### Escaping: quotes, % and _

**A single quote inside text** is written as two single quotes. The sample data has
"Liam O'Brien" and "Chef's Knife":

```sql
SELECT id, name
FROM customers
WHERE name = 'Liam O''Brien';
```
```text
 id |     name
----+--------------
 12 | Liam O'Brien
(1 row)
```

**A literal `%` or `_` in a pattern** needs an escape character, because otherwise they are
wildcards. In PostgreSQL the default escape character is the backslash; you can choose your
own with `ESCAPE`:

```sql
-- db: empty
CREATE TABLE codes (code text);
INSERT INTO codes VALUES ('SALE_10'), ('SALE10'), ('100%'), ('1000');

SELECT code FROM codes WHERE code LIKE 'SALE\_%';    -- an actual underscore
SELECT code FROM codes WHERE code LIKE '100!%' ESCAPE '!';  -- an actual percent sign
```
```text
CREATE TABLE

INSERT 0 4

  code
---------
 SALE_10
(1 row)

 code
------
 100%
(1 row)
```

Without the escape, `'SALE_%'` would match both `SALE_10` and `SALE10`, and `'100%'` would
match `1000` too.

:::warning Never build SQL by gluing user input into strings
If your API does ``"WHERE name = '" + userInput + "'"``, a user who types `x' OR '1'='1`
changes your query. This is **SQL injection**, one of the most damaging security bugs.
Always pass values as **parameters** (`WHERE name = $1`), which your database driver sends
separately from the SQL text. Volume 4, chapter 10 covers it in depth.
:::

## Sorting with ORDER BY

:::eli10 Lining up for a photo
Without instructions, kids stand in any order for the class photo. "Tallest at the back,
and if two are the same height, alphabetical by name" is an **ORDER BY** with two columns.
:::

Without `ORDER BY`, rows come back in whatever order is convenient for the database (chapter
3 warned you). `ORDER BY` sorts the result. The default is ascending (`ASC`: smallest first,
A to Z, oldest first); add `DESC` for descending:

```sql
SELECT name, price
FROM products
ORDER BY price DESC
LIMIT 5;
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

### Several sort columns

List several columns, each with its own direction. The second column only matters when the
first is equal (a tie-breaker):

```sql
SELECT name, department, salary
FROM employees
ORDER BY department ASC, salary DESC;
```
```text
     name     | department  |  salary
--------------+-------------+-----------
 Omar Haddad  | Engineering | 210000.00
 Lucas Martin | Engineering | 150000.00
 Sofia Rossi  | Engineering | 135000.00
 Noah Kim     | Engineering | 125000.00
 Aiko Tanaka  | Engineering | 110000.00
 Tom Becker   | Engineering | 110000.00
 Maya Singh   | Management  | 250000.00
 Priya Nair   | Sales       | 160000.00
 Grace Lee    | Sales       |  95000.00
 Emma Wilson  | Sales       |  72000.00
 Ravi Kumar   | Sales       |  70000.00
 Daniel Park  | Support     |  65000.00
(12 rows)
```

Departments come A to Z, and inside each department the highest salary comes first. Tom
Becker and Aiko Tanaka tie at 110,000; their order is **not guaranteed** because nothing
breaks the tie. Add a final unique column to make the order fully predictable:
`ORDER BY department, salary DESC, id`.

You can sort by an alias or an expression, and you can sort by columns you don't display:

```sql
SELECT name, price * stock AS stock_value
FROM products
ORDER BY stock_value DESC
LIMIT 3;
```
```text
     name      | stock_value
---------------+-------------
 Phone X       |    31960.00
 Laptop Air 13 |    24975.00
 Laptop Pro 14 |    17988.00
(3 rows)
```

:::note ORDER BY 2
You may see `ORDER BY 2`, which means "sort by the second column of the SELECT list". It
works, but it silently changes meaning when someone edits the column list. Prefer names.
:::

### NULLS FIRST and NULLS LAST

Where do `NULL` values go in a sort? PostgreSQL treats `NULL` as **larger than every value**:
they come **last** in ascending order and **first** in descending order. You can override it:

```sql
SELECT name, city
FROM customers
WHERE id IN (1, 2, 6, 9)
ORDER BY city NULLS FIRST;
```
```text
    name     |  city
-------------+--------
 Fatima Khan |
 Ivan Petrov |
 Ben Carter  | London
 Asha Patel  | Mumbai
(4 rows)
```

:::warning Databases disagree about NULL ordering
PostgreSQL and Oracle sort NULLs as largest; MySQL, SQLite and SQL Server sort them as
smallest. If the position matters, write `NULLS FIRST` or `NULLS LAST` explicitly. (MySQL
doesn't support that syntax; there you sort by `city IS NULL` first.)
:::

## LIMIT, OFFSET and FETCH FIRST

`LIMIT n` returns at most n rows. `OFFSET m` skips the first m rows. Together they make simple
**pagination** ("page 2, 5 per page"):

```sql
SELECT id, name
FROM products
ORDER BY id
LIMIT 5 OFFSET 5;
```
```text
 id |            name
----+-----------------------------
  6 | Wireless Mouse
  7 | Mechanical Keyboard
  8 | Noise-Cancelling Headphones
  9 | Bluetooth Speaker
 10 | Learning SQL Step by Step
(5 rows)
```

Page number p (starting at 1) with page size n is `LIMIT n OFFSET (p - 1) * n`.

The SQL standard spelling is `FETCH FIRST`. It does the same job and adds a useful option,
**WITH TIES** (PostgreSQL 13+), which includes any extra rows that tie with the last one:

```sql
SELECT name, salary
FROM employees
ORDER BY salary DESC
OFFSET 5 ROWS
FETCH FIRST 2 ROWS WITH TIES;
```
```text
    name     |  salary
-------------+-----------
 Noah Kim    | 125000.00
 Aiko Tanaka | 110000.00
 Tom Becker  | 110000.00
(3 rows)
```

We asked for 2 rows but got 3: Tom Becker and Aiko Tanaka tie at 110,000, and it would be
unfair to show one and hide the other. With `LIMIT 2` you'd get only two, and which engineer
appeared would be arbitrary.

:::warning LIMIT without ORDER BY is a random sample
`LIMIT 5` without `ORDER BY` returns "some 5 rows", and which 5 can change between runs. Always
pair `LIMIT` with an `ORDER BY` that ends in a unique column (such as `id`).
:::

:::concept Why big OFFSETs get slow
`OFFSET 100000` doesn't jump to row 100,001. The database must produce and throw away
100,000 rows first, so later pages get slower and slower. Rows inserted while a user pages
also shift everything by one, causing duplicates or skipped rows. Large apps use **keyset
pagination** instead: remember the last row's sort value and ask for
`WHERE id > 1050 ORDER BY id LIMIT 50`. With an index this is instant on any page. Volume 2,
chapter 3 and Volume 4, chapter 13 cover it.
:::

## Removing Duplicates with DISTINCT

:::eli10 One of each sticker
You have a pile of stickers with lots of repeats. `DISTINCT` gives you one of each kind.
:::

`SELECT DISTINCT` removes duplicate rows from the result:

```sql
SELECT DISTINCT country
FROM customers
ORDER BY country;
```
```text
 country
----------
 Bulgaria
 China
 India
 Ireland
 Italy
 Japan
 Spain
 UK
 USA
(9 rows)
```

Twelve customers, nine distinct countries. `DISTINCT` applies to the **whole row** of the
result, not just the first column. With two columns, a row is a duplicate only if both values
match:

```sql
SELECT DISTINCT customer_id, status
FROM orders
WHERE customer_id IN (1, 2)
ORDER BY customer_id, status;
```
```text
 customer_id |  status
-------------+-----------
           1 | delivered
           1 | paid
           1 | shipped
           2 | delivered
(4 rows)
```

Customer 2 has three delivered orders, but `(2, delivered)` appears once. `NULL`s count as
equal to each other for `DISTINCT`, so all missing cities collapse into one `NULL` row.

:::tip DISTINCT is not a fix for duplicate rows from a bad join
If a query returns unexpected duplicates, find out why (often a join that multiplies rows,
chapter 11) instead of adding `DISTINCT` to hide them. `DISTINCT` also costs a sort or a hash
over the whole result.
:::

PostgreSQL also has `DISTINCT ON (…)`, which keeps the first row of each group, for example
"each customer's latest order". You'll meet it in Volume 2, chapter 3.

## The Logical Order of a Query

:::eli10 Writing order vs cooking order
A recipe card might list "serve on a plate" near the top, but you obviously cook first and
plate last. SQL is written `SELECT … FROM … WHERE …`, but the database **thinks** in a
different order: first find the table, then filter, then pick columns, then sort, then cut.
:::

You **write** clauses in this order: `SELECT`, `FROM`, `WHERE`, `ORDER BY`, `LIMIT`. The
database evaluates them **logically** in this order:

```mermaid
flowchart LR
  A["FROM - pick the table"] --> B["WHERE - keep matching rows"]
  B --> C["SELECT - compute columns and aliases"]
  C --> D["DISTINCT - drop duplicates"]
  D --> E["ORDER BY - sort"]
  E --> F["LIMIT and OFFSET - cut"]
```

(`GROUP BY` and `HAVING` slot in between `WHERE` and `SELECT`; you'll meet them in chapter 10.)

This order explains two rules that confuse everyone at first.

**1. You can't use a SELECT alias in WHERE**, because `WHERE` runs before `SELECT` has
created the alias:

```sql
-- expect: error
SELECT name, price * stock AS stock_value
FROM products
WHERE stock_value > 10000;
```
```text
ERROR:  column "stock_value" does not exist
```

Repeat the expression instead (`WHERE price * stock > 10000`), or wrap the query in a
subquery (chapter 12).

**2. You can use an alias in ORDER BY**, because `ORDER BY` runs after `SELECT`. That's why
`ORDER BY stock_value DESC` worked earlier.

It also explains why `LIMIT` is applied **after** sorting: "top 3 by price" sorts everything
first, then keeps three.

:::concept Logical order vs physical execution
The logical order defines what a query **means**. The planner is free to execute it however it
likes as long as the result is the same. With `ORDER BY price DESC LIMIT 3`, PostgreSQL
doesn't fully sort all rows; it keeps only the best three while scanning (a "top-N heapsort").
With an index on `price`, it would read just the first three index entries and stop. You can
see the plan with `EXPLAIN`:
:::

```sql
EXPLAIN SELECT name, price FROM products WHERE stock > 0 ORDER BY price DESC LIMIT 3;
```
```text
                              QUERY PLAN
----------------------------------------------------------------------
 Limit  (cost=1.48..1.49 rows=3 width=20)
   ->  Sort  (cost=1.48..1.53 rows=18 width=20)
         Sort Key: price DESC
         ->  Seq Scan on products  (cost=0.00..1.25 rows=18 width=20)
               Filter: (stock > 0)
(5 rows)
```

Read it from the bottom up: scan `products` and filter by stock, then sort, then limit. The
plan mirrors the logical order. Volume 3, chapter 5 teaches you to read plans properly.

## Practice

:::question Q1. What does this return?
```sql
SELECT name FROM products WHERE price > 500 ORDER BY price;
```
**Answer:** Three rows in ascending price order: `Phone X` (799.00), `Laptop Air 13`
(999.00), `Laptop Pro 14` (1499.00).
:::

:::question Q2. Why is SELECT * discouraged in application code?
**Answer:** It fetches columns the code doesn't need (more data, slower), breaks code that
depends on column order when the table changes, can prevent index-only scans, and can leak
newly added sensitive columns into responses. List the columns you need instead.
:::

:::question Q3. What's wrong with this query, and how do you fix it?
```sql
-- expect: error
SELECT name FROM customers WHERE city = "London";
```
**Answer:** Double quotes mean an **identifier** (a column name), so PostgreSQL looks for a
column called `London` and fails with `column "London" does not exist`. Text values use
single quotes: `WHERE city = 'London'`.
:::

:::question Q4. Without running it, how many rows does this return, and why?
```sql
SELECT name FROM products WHERE stock = 0 OR price > 1000 AND stock > 100;
```
**Answer:** Two rows: Phone Lite and Desk Lamp. `AND` binds tighter, so it means
`stock = 0 OR (price > 1000 AND stock > 100)`. No product costs over 1000 with more than 100
in stock, so only the two out-of-stock products match.
:::

:::question Q5. Does WHERE price BETWEEN 10 AND 20 include a product that costs exactly 20.00?
**Answer:** Yes. `BETWEEN` is inclusive at both ends; it means `price >= 10 AND price <= 20`.
:::

:::question Q6. Why does this fail, and what are two ways to fix it?
```sql
-- expect: error
SELECT name, price * 0.9 AS sale_price FROM products WHERE sale_price < 20;
```
**Answer:** `WHERE` is evaluated before `SELECT`, so the alias `sale_price` doesn't exist yet
when the filter runs. Fix 1: repeat the expression, `WHERE price * 0.9 < 20`. Fix 2: put the
query in a subquery and filter outside it, `SELECT * FROM (SELECT …) AS t WHERE sale_price < 20`.
:::

:::question Q7. In PostgreSQL, where do NULLs appear with ORDER BY city DESC?
**Answer:** **First.** PostgreSQL treats NULL as larger than any value, so it is last in
ascending order and first in descending order. Add `NULLS LAST` to change that.
:::

:::question Q8. What does SELECT DISTINCT status FROM orders return?
**Answer:** One row per different status present in the table: `cancelled`, `delivered`,
`paid`, `pending` and `shipped` (5 rows, in no guaranteed order unless you add `ORDER BY`).
:::

:::exercise Restock report
The warehouse team needs a list of products with fewer than 30 units in stock, showing name,
stock and price, with the lowest stock first. Products with the same stock should be sorted
by name.

**Solution**

```sql
SELECT name, stock, price
FROM products
WHERE stock < 30
ORDER BY stock, name;
```
```text
      name      | stock |  price
----------------+-------+---------
 Desk Lamp      |     0 |   34.99
 Phone Lite     |     0 |  399.00
 Smart Watch    |    10 |  199.00
 Laptop Pro 14  |    12 | 1499.00
 Webcam HD      |    15 |   69.00
 Coffee Grinder |    20 |  129.00
 Laptop Air 13  |    25 |  999.00
(7 rows)
```

`ORDER BY stock, name` sorts by stock first and uses the name as a tie-breaker, so the two
out-of-stock products come first in alphabetical order.
:::

:::exercise Find the customer by partial email
A support agent remembers only that a customer's email starts with "j" or "k" and that they
live in Europe or Asia (Italy, Ireland, India or Japan). Show name, email and country.

**Solution**

```sql
SELECT name, email, country
FROM customers
WHERE (email LIKE 'j%' OR email LIKE 'k%')
  AND country IN ('Italy', 'Ireland', 'India', 'Japan')
ORDER BY name;
```
```text
    name     |       email       | country
-------------+-------------------+---------
 Julia Rossi | julia@example.com | Italy
 Kiran Rao   | kiran@example.com | India
(2 rows)
```

The parentheses around the two `LIKE` checks are essential: without them `AND` would bind to
the second `LIKE` only and the country filter wouldn't apply to emails starting with "j".
:::

:::exercise Orders page for an admin screen
An admin screen lists orders newest first, 5 per page. Write the query for **page 2**, showing
id, customer_id, status and ordered_at. Then explain what could go wrong with this approach
on a busy shop.

**Solution**

```sql
SELECT id, customer_id, status, ordered_at
FROM orders
ORDER BY ordered_at DESC, id DESC
LIMIT 5 OFFSET 5;
```
```text
 id | customer_id |  status   |       ordered_at
----+-------------+-----------+------------------------
 23 |           5 | paid      | 2025-09-28 18:00:00+00
 22 |           3 | shipped   | 2025-09-05 12:30:00+00
 21 |          11 | delivered | 2025-08-19 14:00:00+00
 20 |           6 | shipped   | 2025-08-02 09:40:00+00
 19 |           2 | delivered | 2025-07-15 17:20:00+00
(5 rows)
```

Page 2 skips the 5 newest orders and shows the next 5. The extra `id DESC` makes the order
fully deterministic even if two orders share a timestamp. On a busy shop, new orders arriving
while the admin reads page 1 push rows down, so page 2 may repeat an order already seen, and
large offsets get slower. Keyset pagination fixes both (Volume 4, chapter 13).
:::

:::exercise Price list with a discount column
Marketing wants every Books-category product (category ids 7 and 8) with its current price
and a "member price" 15% lower, rounded to 2 decimals, most expensive first. Name the columns
`book`, `price` and `member_price`.

**Solution**

```sql
SELECT name AS book,
       price,
       round(price * 0.85, 2) AS member_price
FROM products
WHERE category_id IN (7, 8)
ORDER BY price DESC;
```
```text
           book            | price | member_price
---------------------------+-------+--------------
 The Database Handbook     | 54.00 |        45.90
 JavaScript in Depth       | 44.50 |        37.83
 Learning SQL Step by Step | 39.99 |        33.99
 The Silent Harbor         | 18.99 |        16.14
 Stars Over Lisbon         | 15.50 |        13.18
(5 rows)
```

The expression `round(price * 0.85, 2)` is computed per row. Sorting by `price` works even
though we could also sort by the alias `member_price`, because `ORDER BY` runs after `SELECT`.
:::

:::remember
- `SELECT columns FROM table` reads data without changing it; list columns explicitly in app code instead of `*`.
- Aliases (`AS`) rename result columns; single quotes are text values, double quotes are names.
- `WHERE` keeps rows where the condition is true; precedence is NOT, then AND, then OR, so bracket mixed conditions.
- `IN` matches a list, `BETWEEN` is inclusive at both ends (use half-open ranges for timestamps), `LIKE` uses `%` and `_`, `ILIKE` ignores case.
- Escape a quote by doubling it (`'O''Brien'`); escape wildcards with `\` or `ESCAPE`; never glue user input into SQL.
- `ORDER BY` can sort by several columns, aliases and expressions; add a unique tie-breaker; NULLs sort last ascending in PostgreSQL unless you say NULLS FIRST.
- `LIMIT`/`OFFSET` paginate but need `ORDER BY`; `FETCH FIRST n ROWS WITH TIES` includes ties.
- Logical order: FROM → WHERE → SELECT → DISTINCT → ORDER BY → LIMIT. That's why aliases work in ORDER BY but not in WHERE.
:::
