# NULL and Three-Valued Logic

:::goals
- Explain what NULL means (unknown or missing) and how it differs from 0, an empty string and false
- Show why `= NULL` never matches, and use IS NULL, IS NOT NULL and IS DISTINCT FROM instead
- Work through the TRUE / FALSE / UNKNOWN truth tables and predict what WHERE and CHECK do with UNKNOWN
- Avoid the NOT IN with NULLs trap and rewrite it with NOT EXISTS
- Replace and create NULLs on purpose with COALESCE and NULLIF
- Predict how NULL behaves in arithmetic, concatenation, aggregates, sorting, DISTINCT and unique constraints
- Decide when a column should allow NULL in your own schemas
:::

## What NULL Means

:::eli10 The blank box on a form
Imagine a school form with a box labelled "Favourite colour". Some kids write "blue". One kid
leaves it **blank**. Blank doesn't mean "no colour" and it doesn't mean "the word blank". It
means "we don't know". In a database, that blank box is called **NULL**.
:::

`NULL` is a special marker meaning **"no value here"**. It's used when a value is:

- **Unknown**: the customer has a city, but we don't know it.
- **Missing / not yet set**: the order hasn't shipped, so `shipped_at` has no value yet.
- **Not applicable**: the CEO has no manager, so `manager_id` is empty.

In the shop, Fatima Khan and Ivan Petrov have no city, the Smart Watch has no category, the
CEO has no manager, unshipped orders have no `shipped_at`, and some reviews have no comment.

```sql
SELECT id, name, city
FROM customers
WHERE id IN (5, 6, 7);
```
```text
 id |     name      |   city
----+---------------+----------
  5 | Ethan Brown   | New York
  6 | Fatima Khan   |
  7 | George Miller | Austin
(3 rows)
```

psql shows NULL as an empty cell, which looks exactly like an empty string. (In your own psql
you can make it visible with `\pset null '∅'`, chapter 4.)

### NULL is not 0, not '' and not false

These are all real values. NULL is the absence of a value:

| Value | Meaning |
|---|---|
| `0` | We know the number: it's zero |
| `''` (empty string) | We know the text: it's empty |
| `false` | We know the answer: no |
| `NULL` | We don't know, or there is nothing |

```sql
SELECT NULL IS NULL  AS null_is_null,
       0 IS NULL     AS zero_is_null,
       '' IS NULL    AS empty_is_null,
       false IS NULL AS false_is_null;
```
```text
 null_is_null | zero_is_null | empty_is_null | false_is_null
--------------+--------------+---------------+---------------
 t            | f            | f             | f
(1 row)
```

:::note NULL and JavaScript
A SQL `NULL` arrives in JavaScript as `null` through drivers like node-postgres. There is no
SQL equivalent of `undefined`. When you send `undefined` as a query parameter, most drivers
convert it to `NULL` too, which can hide bugs; it's better to send `null` deliberately.
:::

:::warning Oracle treats '' as NULL
In Oracle Database, an empty string *is* NULL. PostgreSQL, MySQL, SQL Server and SQLite keep
them separate, as the SQL standard says. Remember this if you ever move data from Oracle.
:::

## Why `= NULL` Never Matches

:::eli10 "Is my unknown the same as your unknown?"
Two kids both left the "favourite colour" box blank. Do they have the same favourite colour?
You can't say yes, and you can't say no. The only honest answer is **"I don't know"**. SQL
gives exactly that answer when you compare anything with NULL.
:::

Any comparison involving NULL (`=`, `<>`, `<`, `>`) gives **NULL**, not true or false. Even
`NULL = NULL` is NULL. And `WHERE` only keeps rows where the condition is **true**, so this
query finds nothing, although two customers have no city:

```sql
SELECT name FROM customers WHERE city = NULL;
```
```text
 name
------
(0 rows)
```

Use the special operators **`IS NULL`** and **`IS NOT NULL`**, which always return true or
false:

```sql
SELECT name FROM customers WHERE city IS NULL;
```
```text
    name
-------------
 Fatima Khan
 Ivan Petrov
(2 rows)
```

```sql
SELECT NULL = NULL   AS equals,
       NULL <> NULL  AS not_equals,
       NULL IS NULL  AS is_null,
       5 > NULL      AS greater;
```
```text
 equals | not_equals | is_null | greater
--------+------------+---------+---------
        |            | t       |
(1 row)
```

Three empty cells: each comparison returned NULL. Only `IS NULL` gave a real answer.

### The hidden rows in `<>`

The trap also hides in "not equal". The marketing team asks for "customers not in London":

```sql
SELECT name, city
FROM customers
WHERE city <> 'London';
```
```text
     name      |   city
---------------+-----------
 Asha Patel    | Mumbai
 Chen Wei      | Shanghai
 Diana Lopez   | Madrid
 Ethan Brown   | New York
 George Miller | Austin
 Hana Sato     | Tokyo
 Julia Rossi   | Rome
 Kiran Rao     | Bengaluru
 Liam O'Brien  | Dublin
(9 rows)
```

Nine rows, not eleven. Fatima and Ivan vanished: for them `city <> 'London'` is `NULL <>
'London'`, which is NULL, so `WHERE` dropped them. Maybe that's what you want (we don't know
their city), maybe not. If "not London" should include the unknowns, say so explicitly.

### IS DISTINCT FROM: a NULL-safe comparison

`a IS DISTINCT FROM b` works like `<>`, but treats NULL as a comparable value: two NULLs are
"not distinct", and NULL versus a value is "distinct". It always returns true or false.
`IS NOT DISTINCT FROM` is the NULL-safe version of `=`.

```sql
SELECT name, city
FROM customers
WHERE city IS DISTINCT FROM 'London';
```
```text
     name      |   city
---------------+-----------
 Asha Patel    | Mumbai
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
(11 rows)
```

Eleven rows: everyone except Ben, including the two with unknown cities.

| Expression | a = 1, b = 1 | a = 1, b = 2 | a = 1, b = NULL | a = NULL, b = NULL |
|---|---|---|---|---|
| `a = b` | true | false | NULL | NULL |
| `a <> b` | false | true | NULL | NULL |
| `a IS NOT DISTINCT FROM b` | true | false | false | true |
| `a IS DISTINCT FROM b` | false | true | true | false |

:::tip When to reach for IS DISTINCT FROM
It's ideal for "has this value changed?" checks, for example in an update trigger:
`WHERE old.email IS DISTINCT FROM new.email`. With plain `<>`, a change from NULL to a value
would never be detected.
:::

## Three-Valued Logic: TRUE, FALSE, UNKNOWN

:::eli10 Yes, no, and "dunno"
Most logic has two answers: yes or no. SQL has three: **yes**, **no** and **dunno**. "Is it
raining AND is it cold?" If it's not raining, the answer is no, whatever the temperature. But
if it's raining and you don't know the temperature, the answer is "dunno".
:::

Because comparisons with NULL produce an "unknown" result, SQL's logic has three truth values:
**TRUE**, **FALSE** and **UNKNOWN**. In PostgreSQL, UNKNOWN is represented by a boolean NULL.
The rules follow common sense: a result is only definite when the known parts settle it.

**NOT**

| x | NOT x |
|---|---|
| TRUE | FALSE |
| FALSE | TRUE |
| UNKNOWN | UNKNOWN |

**AND**: false wins. If either side is FALSE, the result is FALSE.

| AND | TRUE | FALSE | UNKNOWN |
|---|---|---|---|
| **TRUE** | TRUE | FALSE | UNKNOWN |
| **FALSE** | FALSE | FALSE | FALSE |
| **UNKNOWN** | UNKNOWN | FALSE | UNKNOWN |

**OR**: true wins. If either side is TRUE, the result is TRUE.

| OR | TRUE | FALSE | UNKNOWN |
|---|---|---|---|
| **TRUE** | TRUE | TRUE | TRUE |
| **FALSE** | TRUE | FALSE | UNKNOWN |
| **UNKNOWN** | TRUE | UNKNOWN | UNKNOWN |

You can generate the whole table in SQL. `coalesce(x::text, 'UNKNOWN')` turns a NULL boolean
into the word UNKNOWN so it's visible (`coalesce` is explained below):

```sql
SELECT coalesce(a::text, 'UNKNOWN')         AS a,
       coalesce(b::text, 'UNKNOWN')         AS b,
       coalesce((a AND b)::text, 'UNKNOWN') AS a_and_b,
       coalesce((a OR b)::text, 'UNKNOWN')  AS a_or_b
FROM (VALUES (true), (false), (NULL::boolean)) AS x(a)
CROSS JOIN (VALUES (true), (false), (NULL::boolean)) AS y(b);
```
```text
    a    |    b    | a_and_b | a_or_b
---------+---------+---------+---------
 true    | true    | true    | true
 true    | false   | false   | true
 true    | UNKNOWN | UNKNOWN | true
 false   | true    | false   | true
 false   | false   | false   | false
 false   | UNKNOWN | false   | UNKNOWN
 UNKNOWN | true    | UNKNOWN | true
 UNKNOWN | false   | false   | UNKNOWN
 UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN
(9 rows)
```

### What WHERE, CHECK and CASE do with UNKNOWN

This is the part that matters in practice:

| Clause | Keeps / accepts when the condition is… |
|---|---|
| `WHERE`, `HAVING`, `JOIN … ON` | **TRUE only**. FALSE and UNKNOWN rows are dropped. |
| `CHECK` constraint | **TRUE or UNKNOWN**. Only FALSE is rejected. |
| `CASE WHEN` | **TRUE only** picks the branch; otherwise moves on to the next one. |

The `CHECK` rule surprises people. A constraint like `CHECK (price > 0)` doesn't stop a NULL
price, because `NULL > 0` is UNKNOWN and UNKNOWN passes. That's why columns that must have a
value need `NOT NULL` as well as any `CHECK`:

```sql
-- db: empty
CREATE TABLE items (name text, price numeric CHECK (price > 0));
INSERT INTO items VALUES ('Pen', 2.50);
INSERT INTO items VALUES ('Mystery', NULL);    -- passes the CHECK!
SELECT name, price, price IS NULL AS price_missing FROM items;
```
```text
CREATE TABLE

INSERT 0 1

INSERT 0 1

  name   | price | price_missing
---------+-------+---------------
 Pen     |  2.50 | f
 Mystery |       | t
(2 rows)
```

And here's how `WHERE` treats the three outcomes. "Products that are not in category 6" seems
to be the opposite of "products in category 6", so the two counts should add up to 20:

```sql
SELECT count(*) AS in_cat_6     FROM products WHERE category_id = 6;
SELECT count(*) AS not_in_cat_6 FROM products WHERE NOT (category_id = 6);
```
```text
 in_cat_6
----------
        4
(1 row)

 not_in_cat_6
--------------
           15
(1 row)
```

4 + 15 = 19. The Smart Watch, with a NULL category, is in **neither** group: both conditions
are UNKNOWN for it. **A condition and its NOT don't always cover every row** once NULLs are
involved.

## The NOT IN Trap

:::eli10 "Is your name not on this list?"
A teacher reads a list of names and asks "is your name **not** on this list?". But one name on
the list is smudged and unreadable. Can any kid be sure their name isn't the smudged one? No.
So nobody can honestly say "my name is not on the list". That's exactly what `NOT IN` does
when the list contains a NULL.
:::

`x IN (a, b, c)` means `x = a OR x = b OR x = c`. `x NOT IN (a, b, c)` means
`x <> a AND x <> b AND x <> c`. Now put a NULL in the list:

```sql
SELECT name FROM customers WHERE id NOT IN (1, 2, NULL);
```
```text
 name
------
(0 rows)
```

For customer 5: `5 <> 1` is TRUE, `5 <> 2` is TRUE, `5 <> NULL` is UNKNOWN. TRUE AND TRUE AND
UNKNOWN is **UNKNOWN**, so the row is dropped. Every row is dropped. A single NULL in the list
silently empties the result.

Nobody types `NULL` into a list on purpose. The real danger is a **subquery** that can return
a NULL. The shop owner asks: "which categories have no products directly in them?". This
looks right:

```sql
SELECT name
FROM categories
WHERE id NOT IN (SELECT category_id FROM products);
```
```text
 name
------
(0 rows)
```

Zero rows, which is wrong. Electronics (1) and Books (2) are only parents; no product points at
them directly. But the Smart Watch's `category_id` is NULL, so the subquery's list contains a
NULL and `NOT IN` returns nothing. No error, no warning: just a wrong answer.

**Fix 1: `NOT EXISTS`** (the recommended way; chapter 12 explains it fully). It asks "is there
any matching product?" for each category, and NULLs never match, so they can't poison it:

```sql
SELECT c.name
FROM categories c
WHERE NOT EXISTS (
  SELECT 1 FROM products p WHERE p.category_id = c.id
);
```
```text
    name
-------------
 Electronics
 Books
(2 rows)
```

**Fix 2:** filter the NULLs out of the subquery:
`WHERE id NOT IN (SELECT category_id FROM products WHERE category_id IS NOT NULL)`. It works,
but it's easy to forget, and the next person who edits the query may remove it.

:::warning Prefer NOT EXISTS to NOT IN with subqueries
`NOT IN (subquery)` is correct only if the subquery can never return NULL, today and after
every future schema change. `NOT EXISTS` is always correct and PostgreSQL optimises it well
(as an "anti-join"). Plain `IN` doesn't have this problem: `x IN (1, NULL)` is still TRUE when
`x = 1`.
:::

## COALESCE and NULLIF

:::eli10 A spare tyre and an eraser
`COALESCE` is a spare tyre: if the first value is missing, use the next one. `NULLIF` is an
eraser: if a value equals something you don't want, rub it out and leave a blank (NULL).
:::

### COALESCE: the first non-NULL value

`coalesce(a, b, c, …)` returns the first argument that isn't NULL. It's the SQL version of
JavaScript's `a ?? b ?? c`:

```sql
SELECT name,
       coalesce(city, 'Unknown city') AS city
FROM customers
WHERE country IN ('India', 'Bulgaria');
```
```text
    name     |     city
-------------+--------------
 Asha Patel  | Mumbai
 Fatima Khan | Unknown city
 Ivan Petrov | Unknown city
 Kiran Rao   | Bengaluru
(4 rows)
```

Use it for display defaults, and to turn NULLs into a value before arithmetic. For example,
"days to ship, or 'not shipped yet'":

```sql
SELECT id,
       status,
       coalesce((shipped_at - ordered_at)::text, 'not shipped yet') AS shipping_time
FROM orders
WHERE id IN (4, 5, 23, 24);
```
```text
 id |  status   |  shipping_time
----+-----------+-----------------
  4 | delivered | 1 day 15:35:00
  5 | cancelled | not shipped yet
 23 | paid      | not shipped yet
 24 | paid      | not shipped yet
(4 rows)
```

All the arguments must be of compatible types, which is why the interval is cast to text
before it's mixed with the words.

### NULLIF: turn a value into NULL

`nullif(a, b)` returns NULL if `a = b`, otherwise `a`. Its classic use is avoiding division by
zero, since dividing by NULL gives NULL instead of an error:

```sql
-- expect: error
SELECT name, price / stock AS price_per_unit
FROM products
WHERE id IN (3, 4);
```
```text
ERROR:  division by zero
```

```sql
SELECT name, round(price / nullif(stock, 0), 2) AS price_per_unit
FROM products
WHERE id IN (3, 4);
```
```text
    name    | price_per_unit
------------+----------------
 Phone X    |          19.98
 Phone Lite |
(2 rows)
```

Phone Lite has 0 in stock, so `nullif(stock, 0)` is NULL and the division quietly gives NULL.
It's also handy for treating empty strings as missing: `nullif(trim(city), '')`.

## NULL Everywhere Else

### Arithmetic and text

Almost every operator returns NULL if any input is NULL ("unknown plus one is still unknown"):

```sql
SELECT 1 + NULL                        AS plus,
       NULL * 0                        AS times_zero,
       'Mumbai' || NULL                AS concat_operator,
       concat('Mumbai', NULL, '!')     AS concat_function,
       concat_ws(', ', 'Mumbai', NULL, 'India') AS concat_ws;
```
```text
 plus | times_zero | concat_operator | concat_function |   concat_ws
------+------------+-----------------+-----------------+---------------
      |            |                 | Mumbai!         | Mumbai, India
(1 row)
```

Even `NULL * 0` is NULL. The `||` operator returns NULL if any part is NULL, which can blank
out a whole label. The functions `concat()` and `concat_ws()` (concatenate with separator)
**skip** NULLs, which is usually what you want for display text:

```sql
SELECT name || ' from ' || city            AS with_operator,
       concat(name, ' from ', city)        AS with_concat,
       concat_ws(', ', name, city, country) AS address_line
FROM customers
WHERE id IN (5, 6);
```
```text
       with_operator       |        with_concat        |        address_line
---------------------------+---------------------------+----------------------------
 Ethan Brown from New York | Ethan Brown from New York | Ethan Brown, New York, USA
                           | Fatima Khan from          | Fatima Khan, India
(2 rows)
```

### Aggregates ignore NULLs

**Aggregate** functions summarise many rows into one value (chapter 10 covers them fully). All
of them except `count(*)` **skip NULLs**:

```sql
SELECT count(*)         AS all_reviews,
       count(comment)   AS with_comment,
       count(*) - count(comment) AS without_comment
FROM reviews;
```
```text
 all_reviews | with_comment | without_comment
-------------+--------------+-----------------
          18 |           15 |               3
(1 row)
```

`count(*)` counts rows. `count(column)` counts non-NULL values in that column. That difference
is a feature: it's the easiest way to count how many values are filled in.

`avg`, `sum`, `min` and `max` also skip NULLs, which changes averages:

```sql
-- db: empty
CREATE TABLE scores (student text, score int);
INSERT INTO scores VALUES ('A', 10), ('B', 20), ('C', NULL);

SELECT avg(score)              AS avg_ignoring_null,
       avg(coalesce(score, 0)) AS avg_null_as_zero,
       sum(score)              AS total,
       sum(score) FILTER (WHERE student = 'C') AS total_for_c
FROM scores;
```
```text
CREATE TABLE

INSERT 0 3

  avg_ignoring_null  |  avg_null_as_zero   | total | total_for_c
---------------------+---------------------+-------+-------------
 15.0000000000000000 | 10.0000000000000000 |    30 |
(1 row)
```

Student C's missing score is ignored by `avg` (15, from two scores), while treating it as zero
gives 10. Which is right depends on what NULL *means* here: "didn't take the test" or "scored
nothing"? And the sum of **no** non-NULL values is NULL, not 0. Wrap it in
`coalesce(sum(x), 0)` when a report should show 0.

### Sorting

Chapter 5 showed this already: PostgreSQL sorts NULL as **larger than any value**, so NULLs come
last with `ASC` and first with `DESC`. Override with `NULLS FIRST` or `NULLS LAST`:

```sql
SELECT id, status, shipped_at
FROM orders
WHERE id IN (3, 5, 22, 23)
ORDER BY shipped_at DESC NULLS LAST;
```
```text
 id |  status   |       shipped_at
----+-----------+------------------------
 22 | shipped   | 2025-09-07 08:20:00+00
  3 | delivered | 2025-01-22 16:30:00+00
  5 | cancelled |
 23 | paid      |
(4 rows)
```

### DISTINCT and GROUP BY treat NULLs as one group

For grouping and removing duplicates, SQL treats all NULLs as **equal**, so they collapse into
one group. (Yes, this is inconsistent with `NULL = NULL` being UNKNOWN; the standard chose what
is useful.)

```sql
SELECT DISTINCT city
FROM customers
WHERE country = 'India' OR city IS NULL;
```
```text
   city
-----------

 Bengaluru
 Mumbai
(3 rows)
```

Two customers without a city, one NULL row in the result.

### Unique constraints allow many NULLs

A `UNIQUE` constraint rejects duplicate values, but by default **NULLs are not considered
equal**, so any number of rows may have NULL in a unique column. That's usually what you want
(many users without a phone number). Since **PostgreSQL 15** you can choose the other
behaviour with `NULLS NOT DISTINCT`:

```sql
-- db: empty
-- expect: error
CREATE TABLE users_a (phone text UNIQUE);
INSERT INTO users_a VALUES (NULL), (NULL), (NULL);    -- fine: NULLs are distinct
SELECT count(*) AS users_a_rows FROM users_a;

CREATE TABLE users_b (phone text UNIQUE NULLS NOT DISTINCT);
INSERT INTO users_b VALUES (NULL);
INSERT INTO users_b VALUES (NULL);                    -- refused: only one NULL allowed
```
```text
CREATE TABLE

INSERT 0 3

 users_a_rows
--------------
            3
(1 row)

CREATE TABLE

INSERT 0 1

ERROR:  duplicate key value violates unique constraint "users_b_phone_key"
DETAIL:  Key (phone)=(null) already exists.
```

### Quick reference

| Situation | NULL behaves like… |
|---|---|
| `=`, `<>`, `<`, `>` | Result is NULL (UNKNOWN) |
| `WHERE`, `ON`, `HAVING` | Row dropped (only TRUE passes) |
| `CHECK` | Passes (only FALSE fails) |
| `+ - * /`, `\|\|`, most functions | Result is NULL |
| `concat()`, `concat_ws()` | Skipped |
| `count(*)` | Counted |
| `count(col)`, `sum`, `avg`, `min`, `max` | Skipped; sum/avg of nothing is NULL |
| `ORDER BY` | Largest: last in ASC, first in DESC |
| `DISTINCT`, `GROUP BY` | All NULLs form one group |
| `UNIQUE` | Many NULLs allowed (unless `NULLS NOT DISTINCT`) |
| `NOT IN (… NULL …)` | Returns no rows |

## When to Allow NULL in Your Schema

:::eli10 Only leave a box optional if "blank" really makes sense
On a form, "Name" should be required, because everyone has one. "Middle name" can be
optional, because many people don't have one. Decide box by box whether blank is a real
answer.
:::

Every column allows NULL unless you say `NOT NULL`. That default is backwards for most
columns. Good practice:

1. **Make columns `NOT NULL` by default**, and allow NULL only when "no value" is a real,
   meaningful state. Most bugs with NULL come from columns that were nullable by accident.
2. **NULL should have one clear meaning per column**, ideally documented. In the shop,
   `orders.shipped_at IS NULL` means "not shipped yet". If NULL could mean "not shipped" *or*
   "we lost the tracking data", the column can't answer either question.
3. **Use a default instead of NULL** when there's a natural one: `stock integer NOT NULL
   DEFAULT 0`, `is_active boolean NOT NULL DEFAULT true`, `tags text[] NOT NULL DEFAULT '{}'`.
4. **Avoid nullable booleans.** A boolean that can be true, false or NULL is a three-state
   value pretending to be a yes/no. Use `NOT NULL` with a default, or a status column with
   named states.
5. **Pick one representation for "nothing"** in text columns: NULL or `''`, not both. A
   `CHECK (city <> '')` constraint stops empty strings sneaking in beside NULLs.
6. **Optional relationships are a fine use of NULL.** `products.category_id` NULL means
   "uncategorised", and `employees.manager_id` NULL means "has no manager". The foreign key
   still checks every non-NULL value.

Here's how the shop's columns line up:

```sql
SELECT table_name, column_name
FROM information_schema.columns
WHERE table_schema = 'public' AND is_nullable = 'YES'
ORDER BY table_name, column_name;
```
```text
 table_name | column_name
------------+-------------
 categories | parent_id
 customers  | city
 employees  | manager_id
 orders     | shipped_at
 products   | category_id
 reviews    | comment
(6 rows)
```

Only six columns of thirty-seven allow NULL, and each NULL has a clear meaning: unknown city,
top-level category, uncategorised product, no manager, not yet shipped, no comment.

:::concept How PostgreSQL stores NULLs
A NULL takes **no space** in the row's data area. Each row (tuple) has a header, and if any
column in the row is NULL, the header carries a **null bitmap**: one bit per column saying
whether it's NULL. The column's bytes are simply left out. So a wide, mostly-empty table
doesn't waste space on NULLs.

Indexes behave sensibly too: a B-tree index stores NULL entries, so `WHERE shipped_at IS NULL`
can use an index on `shipped_at`. If you only ever look up the NULL rows (say, "unshipped
orders"), a **partial index** (`CREATE INDEX … WHERE shipped_at IS NULL`) stays tiny because
shipped orders aren't in it. Volume 3, chapter 3 covers partial indexes.

The planner also knows how many NULLs each column has (the `null_frac` statistic), which
helps it estimate how many rows a filter like `IS NULL` will return.
:::

## Practice

:::question Q1. What does this return?
```sql
SELECT count(*) FROM customers WHERE city = NULL;
```
**Answer:** `0`. `city = NULL` is UNKNOWN for every row (even rows where the city is NULL), and
`WHERE` keeps only TRUE rows. Use `WHERE city IS NULL` to get the 2 customers without a city.
:::

:::question Q2. What are the values of a, b, c and d?
```sql
SELECT NULL AND false AS a, NULL AND true AS b, NULL OR true AS c, NOT NULL::boolean AS d;
```
**Answer:** `a = false` (false wins in AND), `b = NULL` (unknown, because the unknown part
decides), `c = true` (true wins in OR), `d = NULL` (NOT unknown is still unknown).
:::

:::question Q3. Why can NOT IN with a subquery return no rows at all?
**Answer:** `x NOT IN (list)` means `x <> each item`, combined with AND. If the list contains a
NULL, `x <> NULL` is UNKNOWN, so the whole AND chain can only be FALSE or UNKNOWN, never TRUE.
`WHERE` drops every row. Use `NOT EXISTS`, or make sure the subquery excludes NULLs.
:::

:::question Q4. A column has CHECK (age >= 18). Can a row with age NULL be inserted?
**Answer:** Yes. `NULL >= 18` is UNKNOWN, and a CHECK constraint only rejects FALSE. To require
an age, add `NOT NULL` as well.
:::

:::question Q5. What do these return for the reviews table (18 rows, 3 without a comment)?
```sql
SELECT count(*), count(comment), count(DISTINCT rating) FROM reviews;
```
**Answer:** `18`, `15` and `4`. `count(*)` counts all rows, `count(comment)` skips the 3 NULL
comments, and the ratings used are 2, 3, 4 and 5, so there are 4 distinct values.
:::

:::question Q6. What's the difference between WHERE city <> 'Rome' and WHERE city IS DISTINCT FROM 'Rome'?
**Answer:** `<>` drops rows where `city` is NULL (the comparison is UNKNOWN), so it returns 9
customers. `IS DISTINCT FROM` treats NULL as a comparable value and returns TRUE for NULL
cities, so it returns 11 customers.
:::

:::question Q7. What does this return?
```sql
SELECT coalesce(NULL, NULL, 'third', 'fourth') AS a, nullif(5, 5) AS b, nullif(5, 6) AS c;
```
**Answer:** `a = 'third'` (the first non-NULL argument), `b = NULL` (the two values are equal),
`c = 5` (they differ, so the first value is returned).
:::

:::question Q8. Does a UNIQUE column accept two rows with NULL?
**Answer:** By default, yes: for uniqueness, NULLs are considered distinct from each other. In
PostgreSQL 15+ you can declare `UNIQUE NULLS NOT DISTINCT` to allow at most one NULL.
:::

:::exercise Unshipped orders report
The operations team wants every order that hasn't shipped yet, excluding cancelled orders,
oldest first, with the customer id and status.

**Solution**

```sql
SELECT id, customer_id, status, ordered_at
FROM orders
WHERE shipped_at IS NULL
  AND status <> 'cancelled'
ORDER BY ordered_at;
```
```text
 id | customer_id | status  |       ordered_at
----+-------------+---------+------------------------
 23 |           5 | paid    | 2025-09-28 18:00:00+00
 24 |           1 | paid    | 2025-10-10 08:20:00+00
 25 |          12 | pending | 2025-10-22 22:15:00+00
 26 |           4 | pending | 2025-11-03 10:45:00+00
 27 |           7 | paid    | 2025-11-15 13:05:00+00
 28 |           8 | pending | 2025-11-28 16:30:00+00
(6 rows)
```

`shipped_at IS NULL` finds the unshipped ones (`= NULL` would find nothing). Cancelled orders
also have no `shipped_at`, so the status filter removes them. `status` is `NOT NULL`, so `<>`
is safe here.
:::

:::exercise Fix the broken "uncategorised" query
A teammate wrote this to find categories with no products directly assigned, and it returns
nothing. Explain why, then write two correct versions.

```sql
SELECT name FROM categories WHERE id NOT IN (SELECT category_id FROM products);
```

**Solution**

The subquery returns the Smart Watch's NULL `category_id`. With a NULL in the list, `NOT IN`
can never be TRUE, so every category is filtered out. Two fixes:

```sql
SELECT c.name
FROM categories c
WHERE NOT EXISTS (SELECT 1 FROM products p WHERE p.category_id = c.id)
ORDER BY c.name;

SELECT name
FROM categories
WHERE id NOT IN (SELECT category_id FROM products WHERE category_id IS NOT NULL)
ORDER BY name;
```
```text
    name
-------------
 Books
 Electronics
(2 rows)

    name
-------------
 Books
 Electronics
(2 rows)
```

Both return Books and Electronics, the two parent categories that only contain
subcategories. `NOT EXISTS` is the safer habit because it doesn't depend on remembering the
`IS NOT NULL` filter.
:::

:::exercise A friendly customer directory
Support wants a one-column directory line for every customer: `Name (City, Country)`, or
`Name (Country)` when the city is unknown. Order by name.

**Solution**

```sql
SELECT name || ' (' || concat_ws(', ', city, country) || ')' AS directory_line
FROM customers
ORDER BY name;
```
```text
         directory_line
--------------------------------
 Asha Patel (Mumbai, India)
 Ben Carter (London, UK)
 Chen Wei (Shanghai, China)
 Diana Lopez (Madrid, Spain)
 Ethan Brown (New York, USA)
 Fatima Khan (India)
 George Miller (Austin, USA)
 Hana Sato (Tokyo, Japan)
 Ivan Petrov (Bulgaria)
 Julia Rossi (Rome, Italy)
 Kiran Rao (Bengaluru, India)
 Liam O'Brien (Dublin, Ireland)
(12 rows)
```

`concat_ws(', ', city, country)` skips a NULL city, so there's no dangling comma. Using `||`
around `city` directly would have turned Fatima's and Ivan's whole line into NULL. An
alternative is `coalesce(city || ', ', '') || country`.
:::

:::exercise Average rating, honestly
Product managers want, for products 1, 2, 3 and 4: the number of reviews, the average rating
rounded to one decimal, and a label "no reviews" when there are none. Products without reviews
must still appear. (This uses a `LEFT JOIN` and `GROUP BY`, which you'll learn properly in
chapters 10 and 11; focus on how the NULLs are handled.)

**Solution**

```sql
SELECT p.id,
       p.name,
       count(r.id)                                   AS reviews,
       coalesce(round(avg(r.rating), 1)::text, 'no reviews') AS avg_rating
FROM products p
LEFT JOIN reviews r ON r.product_id = p.id
WHERE p.id IN (1, 2, 3, 4)
GROUP BY p.id, p.name
ORDER BY p.id;
```
```text
 id |     name      | reviews | avg_rating
----+---------------+---------+------------
  1 | Laptop Pro 14 |       2 | 4.5
  2 | Laptop Air 13 |       2 | 4.5
  3 | Phone X       |       2 | 3.0
  4 | Phone Lite    |       0 | no reviews
(4 rows)
```

For Phone Lite, the `LEFT JOIN` produces one row with NULL review columns. `count(r.id)` skips
that NULL and returns 0 (whereas `count(*)` would wrongly say 1), and `avg` of no values is
NULL, which `coalesce` turns into a friendly label.
:::

:::remember
- NULL means "no value": unknown, missing or not applicable. It is not 0, not '' and not false.
- Any comparison with NULL gives UNKNOWN, so `= NULL` never matches. Use IS NULL, IS NOT NULL, and IS [NOT] DISTINCT FROM for NULL-safe comparisons.
- SQL uses three-valued logic: FALSE wins in AND, TRUE wins in OR, NOT UNKNOWN is UNKNOWN.
- WHERE keeps only TRUE rows; CHECK rejects only FALSE, so add NOT NULL when a value is required.
- NOT IN with a NULL in the list returns nothing; prefer NOT EXISTS with subqueries.
- COALESCE picks the first non-NULL value; NULLIF turns a chosen value into NULL (great for avoiding division by zero).
- NULL spreads through arithmetic and `||`; concat/concat_ws skip it; aggregates except count(*) ignore it; sum of nothing is NULL.
- NULLs sort last ascending in PostgreSQL, group together in DISTINCT/GROUP BY, and don't clash in UNIQUE (unless NULLS NOT DISTINCT).
- Make columns NOT NULL by default; allow NULL only where "no value" has one clear meaning.
:::
