# Built-in Functions and Expressions

:::goals
- Write `CASE` expressions (simple and searched) and use `GREATEST` / `LEAST`
- Clean and reshape text with PostgreSQL's string functions, including `format` and regular expressions
- Round and calculate correctly with `round`, `ceil`, `floor`, `trunc`, `mod` and friends, avoiding integer-division traps
- Work with dates and times: `now()` vs `current_date`, `date_trunc`, `extract`, `age`, interval arithmetic, `to_char`
- Build gap-free calendars with `generate_series` for reports
- Convert between types with `::`, `CAST`, `to_char`, `to_number` and `to_date`
- Explain why wrapping an indexed column in a function can make a query slow
:::

## Expressions Everywhere

An **expression** is anything that produces a value: a column (`price`), a constant
(`0.9`), an operator (`price * 0.9`) or a **function call** (`round(price * 0.9, 2)`). You
have already used many. This chapter is a tour of the built-in toolbox you will reach for
every day.

:::eli10 A kitchen full of gadgets
A function is a kitchen gadget. You put something in (an apple), it does one job (peels
it), and something comes out (a peeled apple). `upper('asha')` is a gadget that takes a word
and gives it back in capital letters. You can chain gadgets: peel, then slice, then
squeeze: `round(avg(price), 2)`. PostgreSQL ships hundreds of gadgets, and you only need to
know where the drawer is.
:::

Expressions work almost everywhere in SQL: in the `SELECT` list, `WHERE`, `ORDER BY`,
`GROUP BY`, `HAVING`, `UPDATE … SET`, `DEFAULT` values and `CHECK` constraints. You can
test any expression without a table, which is the fastest way to learn a function:

```sql
SELECT upper('asha') AS shout, 7 * 6 AS answer, round(2.71828, 2) AS e_ish;
```

```text
 shout | answer | e_ish
-------+--------+-------
 ASHA  |     42 |  2.72
(1 row)
```

:::tip Finding functions
PostgreSQL's documentation has a chapter called "Functions and Operators" with every function
grouped by type. In psql, `\df *trim*` lists functions whose names contain "trim". Most
functions return NULL when an input is NULL, so NULL-handling from the NULL chapter applies
to nearly everything here.
:::

## CASE: If/Else Inside a Query

`CASE` is SQL's if/else. It comes in two forms.

The **searched** form checks conditions in order and returns the result of the first one that
is true, like an `if … else if … else` chain:

```sql
SELECT name,
       price,
       CASE
         WHEN price >= 500 THEN 'premium'
         WHEN price >= 50  THEN 'standard'
         ELSE 'budget'
       END AS price_band
FROM products
WHERE category_id IN (5, 6)
ORDER BY price DESC;
```

```text
        name         | price  | price_band
---------------------+--------+------------
 Phone X             | 799.00 | premium
 Phone Lite          | 399.00 | standard
 Mechanical Keyboard |  89.00 | standard
 Webcam HD           |  69.00 | standard
 Wireless Mouse      |  24.50 | budget
 USB-C Cable         |  12.99 | budget
(6 rows)
```

The **simple** form compares one expression with a list of values, like a JavaScript
`switch`:

```sql
SELECT id,
       status,
       CASE status
         WHEN 'pending'   THEN 'Waiting for payment'
         WHEN 'paid'      THEN 'Being packed'
         WHEN 'shipped'   THEN 'On the way'
         WHEN 'delivered' THEN 'Delivered'
         ELSE 'Cancelled'
       END AS customer_message
FROM orders
WHERE id IN (5, 12, 23, 25, 26);
```

```text
 id |  status   |  customer_message
----+-----------+---------------------
  5 | cancelled | Cancelled
 12 | shipped   | On the way
 23 | paid      | Being packed
 25 | pending   | Waiting for payment
 26 | pending   | Waiting for payment
(5 rows)
```

Rules worth knowing:

- Conditions are tested **in order**; the first true one wins, so put narrow conditions
  first (`>= 500` before `>= 50`).
- With no `ELSE` and no match, the result is **NULL**.
- All branches must return compatible types. `CASE WHEN x THEN 1 ELSE 'none' END` fails;
  return `'1'` or NULL instead.
- `CASE` works anywhere an expression does. A favourite trick is a **custom sort order**:

```sql
SELECT id, status
FROM orders
WHERE customer_id = 1
ORDER BY CASE status
           WHEN 'pending'   THEN 1
           WHEN 'paid'      THEN 2
           WHEN 'shipped'   THEN 3
           ELSE 4
         END,
         id;
```

```text
 id |  status
----+-----------
 24 | paid
 12 | shipped
  1 | delivered
  4 | delivered
(4 rows)
```

Alphabetical order would put "delivered" first. The `CASE` puts orders that need attention at
the top.

### GREATEST and LEAST

`GREATEST(a, b, …)` returns the largest of its arguments and `LEAST` the smallest. Unlike
`max` and `min`, which work **down** a column across rows, these work **across** values in
one row. A common use is clamping a value into a range:

```sql
SELECT name,
       stock,
       LEAST(stock, 50)              AS shown_stock,     -- "50+" display cap
       GREATEST(stock - 20, 0)       AS spare_after_20   -- never negative
FROM products
WHERE id IN (1, 4, 5, 6);
```

```text
      name      | stock | shown_stock | spare_after_20
----------------+-------+-------------+----------------
 Laptop Pro 14  |    12 |          12 |              0
 Phone Lite     |     0 |           0 |              0
 USB-C Cable    |   300 |          50 |            280
 Wireless Mouse |   150 |          50 |            130
(4 rows)
```

:::note GREATEST ignores NULLs in PostgreSQL
In PostgreSQL, `GREATEST(1, NULL, 3)` is 3: NULL arguments are skipped, and the result is
NULL only if all arguments are NULL. Some other databases (MySQL, Oracle) return NULL if any
argument is NULL. Keep that in mind when porting SQL.
:::

## String Functions

Text arrives messy: extra spaces, mixed case, data packed into one field. These functions
clean it up. Here are the most useful ones, each with a tiny example:

| Function | Example | Result |
|---|---|---|
| `length(s)` | `length('café')` | `4` (characters) |
| `lower(s)`, `upper(s)` | `upper('sql')` | `SQL` |
| `initcap(s)` | `initcap('liam o''brien')` | `Liam O'Brien` |
| `trim(s)` | `trim('  hi  ')` | `hi` |
| `left(s, n)`, `right(s, n)` | `left('Laptop', 3)` | `Lap` |
| `substring(s from a for n)` | `substring('Laptop' from 2 for 3)` | `apt` |
| `position(x in s)` | `position('@' in 'a@b.com')` | `2` |
| `replace(s, from, to)` | `replace('a-b-c', '-', '/')` | `a/b/c` |
| `split_part(s, sep, n)` | `split_part('a@b.com', '@', 2)` | `b.com` |
| `lpad(s, n, fill)` | `lpad('42', 5, '0')` | `00042` |
| `repeat(s, n)`, `reverse(s)` | `repeat('ab', 3)` | `ababab` |

Let's use several on the customers table. Split each email into the part before and after
the `@`:

```sql
SELECT name,
       upper(left(name, 1))            AS initial,
       split_part(email, '@', 1)       AS username,
       split_part(email, '@', 2)       AS domain,
       length(name)                    AS name_length
FROM customers
WHERE id <= 4;
```

```text
    name     | initial | username |   domain    | name_length
-------------+---------+----------+-------------+-------------
 Asha Patel  | A       | asha     | example.com |          10
 Ben Carter  | B       | ben      | example.com |          10
 Chen Wei    | C       | chen     | example.com |           8
 Diana Lopez | D       | diana    | example.com |          11
(4 rows)
```

`split_part` with a negative position counts from the end (PostgreSQL 14+):
`split_part('a.b.c', '.', -1)` is `c`.

:::concept Characters vs bytes
PostgreSQL stores text as UTF-8, where letters like "é" take 2 bytes and emoji take 4.
`length()` (also `char_length`) counts **characters**; `octet_length()` counts **bytes**.
`length('café')` is 4 but `octet_length('café')` is 5. Byte counts matter for storage limits
and network sizes; character counts matter for "max 20 characters" rules. JavaScript's
`'café'.length` counts UTF-16 code units, which agrees here but not for emoji.
:::

### Joining strings: || vs concat vs format

There are three ways to build a string, and they treat NULL differently:

```sql
SELECT name,
       name || ' in ' || city          AS with_pipes,
       concat(name, ' in ', city)      AS with_concat,
       concat_ws(', ', city, country)  AS with_ws
FROM customers
WHERE id IN (5, 6);
```

```text
    name     |       with_pipes        |       with_concat       |    with_ws
-------------+-------------------------+-------------------------+---------------
 Ethan Brown | Ethan Brown in New York | Ethan Brown in New York | New York, USA
 Fatima Khan |                         | Fatima Khan in          | India
(2 rows)
```

- `||` follows the NULL rule: anything `|| NULL` is NULL, so Fatima's whole label vanished.
- `concat()` treats NULL as an empty string.
- `concat_ws(separator, …)` ("with separator") skips NULLs entirely, so you do not get a
  dangling ", ". Great for addresses.

`format()` works like a template, similar to JavaScript template literals. `%s` inserts a
value as text, `%I` quotes an **identifier** (table or column name) safely and `%L` quotes a
**literal** value safely:

```sql
SELECT format('Hi %s, your order #%s is %s.', c.name, o.id, o.status) AS message,
       format('%L', c.name) AS as_sql_literal
FROM orders AS o
JOIN customers AS c ON c.id = o.customer_id
WHERE o.id = 15;
```

```text
                    message                    | as_sql_literal
-----------------------------------------------+-----------------
 Hi Liam O'Brien, your order #15 is delivered. | 'Liam O''Brien'
(1 row)
```

`%L` doubled the apostrophe in O'Brien, producing a valid SQL string. That matters when
generating SQL inside the database (Volume 2's PL/pgSQL chapter). From application code you
use parameters instead (Volume 4).

### Regular expressions

A **regular expression** (regex) is a pattern language for text, the same idea as
JavaScript's `/\d+/`. PostgreSQL supports POSIX regular expressions:

| Tool | What it does |
|---|---|
| `s ~ 'pattern'` | true if the pattern matches (`~*` ignores case, `!~` negates) |
| `regexp_replace(s, pattern, replacement, 'g')` | replace matches (`'g'` = all) |
| `regexp_match(s, pattern)` | first match's captured groups, as an array |
| `regexp_count(s, pattern)`, `regexp_like(s, pattern)` | count / test (PostgreSQL 15+) |
| `regexp_split_to_table(s, pattern)` | split into rows |

Turn product names into URL **slugs** (lowercase words joined by dashes):

```sql
SELECT name,
       trim(both '-' FROM
            regexp_replace(lower(name), '[^a-z0-9]+', '-', 'g')) AS slug
FROM products
WHERE id IN (8, 10, 15);
```

```text
            name             |            slug
-----------------------------+-----------------------------
 Noise-Cancelling Headphones | noise-cancelling-headphones
 Learning SQL Step by Step   | learning-sql-step-by-step
 Chef's Knife                | chef-s-knife
(3 rows)
```

`[^a-z0-9]+` means "one or more characters that are not a lowercase letter or digit"; each
run becomes a single dash. `trim(both '-' FROM …)` removes dashes at the ends.

Extract the parts of a code with capture groups (the bracketed parts of the pattern):

```sql
SELECT regexp_match('Invoice INV-2025-00042', '([A-Z]+)-(\d{4})-(\d+)') AS parts,
       (regexp_match('Invoice INV-2025-00042', '-(\d+)$'))[1]::int AS number;
```

```text
      parts       | number
------------------+--------
 {INV,2025,00042} |     42
(1 row)
```

`regexp_match` returns an array (`{INV,2025,00042}`); `[1]` takes the first element
(PostgreSQL arrays start at 1, not 0).

:::tip LIKE first, regex when needed
For simple "starts with" or "contains" checks, `LIKE` (from the SELECT chapter) is simpler
and can use indexes more easily. Use regular expressions when you need character classes,
repetition or capture groups.
:::

## Number Functions

| Function | Example | Result |
|---|---|---|
| `round(x, n)` | `round(12.345, 2)` | `12.35` |
| `ceil(x)` / `floor(x)` | `ceil(4.1)` / `floor(4.9)` | `5` / `4` |
| `trunc(x, n)` | `trunc(12.349, 2)` | `12.34` (cuts, no rounding) |
| `mod(a, b)` or `a % b` | `mod(17, 5)` | `2` |
| `abs(x)` | `abs(-3)` | `3` |
| `power(a, b)`, `sqrt(x)` | `power(2, 10)` | `1024` |
| `random()` | `random()` | a value from 0 to 1, different each time |

```sql
SELECT 7 / 2               AS int_div,
       7 % 2               AS remainder,
       round(7 / 2.0, 2)   AS dec_div,
       7::numeric / 2 > 3  AS cast_works,
       ceil(-2.2)          AS ceil_neg,
       floor(-2.7)         AS floor_neg,
       trunc(-2.7)         AS trunc_neg;
```

```text
 int_div | remainder | dec_div | cast_works | ceil_neg | floor_neg | trunc_neg
---------+-----------+---------+------------+----------+-----------+-----------
       3 |         1 |    3.50 | t          |       -2 |        -3 |        -2
(1 row)
```

:::warning Integer division truncates
`7 / 2` is `3`, because both sides are integers and the result is an integer (the fraction
is thrown away, toward zero). This bites in percentages: `count_cancelled / count_all * 100`
is 0 whenever the count is smaller. Make one side decimal first: `100.0 * a / b` or
`a::numeric / b`. JavaScript has no integer type, so this surprises JS developers.
:::

### Rounding: numeric vs floating point

```sql
SELECT round(2.5)          AS numeric_2_5,
       round(-2.5)         AS numeric_neg_2_5,
       round(2.5::float8)  AS float_2_5,
       round(3.5::float8)  AS float_3_5;
```

```text
 numeric_2_5 | numeric_neg_2_5 | float_2_5 | float_3_5
-------------+-----------------+-----------+-----------
           3 |              -3 |         2 |         4
(1 row)
```

For `numeric`, `round` goes "half away from zero" (2.5 → 3), like school maths. For
floating-point types (`real`, `double precision`), it uses "round half to even", also known
as banker's rounding (2.5 → 2, 3.5 → 4). One more reason to store money as `numeric`, as the
Data Types chapter advised. Also: round only for display, at the end. Summing rounded values
gives a different total than rounding the sum.

### Division by zero

```sql
-- expect: error
SELECT 10 / 0;
SELECT 10 / NULLIF(0, 0) AS safe_division;
```

```text
ERROR:  division by zero

 safe_division
---------------

(1 row)
```

`NULLIF(x, 0)` turns a zero divisor into NULL, so the division returns NULL instead of
failing. Use it in every ratio where the bottom can be zero, such as "conversion rate =
orders / visits".

:::note random() in examples
`random()` returns a different value every call, so its output differs on every run. Use it
for test data (`generate_series` plus `random()`) or sampling (`ORDER BY random() LIMIT 5`,
fine for small tables only). `setseed(0.42)` makes the sequence repeatable within a session.
:::

## Dates and Times

Dates power most business questions: "this month", "last 7 days", "how long did shipping
take?". The sample data's timestamps are `timestamptz` and the session time zone is UTC.

### What time is it?

| Expression | Returns | Notes |
|---|---|---|
| `now()` / `current_timestamp` | `timestamptz` | Start time of the **current transaction** |
| `current_date` | `date` | Today's date in the session time zone |
| `clock_timestamp()` | `timestamptz` | The real time, changes during a statement |
| `localtimestamp` | `timestamp` | Without time zone; rarely what you want |

`now()` stays **the same for the whole transaction**. If a transaction inserts 1,000 rows
with `DEFAULT now()`, they all get the identical time, which is usually what you want
("these rows were created together"). Outputs of these functions change on every run, so
this chapter's examples use fixed timestamps.

### date_trunc: cut a timestamp down

`date_trunc(unit, value)` rounds down to the start of a unit: `'year'`, `'quarter'`,
`'month'`, `'week'` (Mondays), `'day'`, `'hour'`, `'minute'`. It is the basis of every
"per month" report:

```sql
SELECT date_trunc('month', ts) AS month,
       date_trunc('week',  ts) AS week_starting,
       date_trunc('hour',  ts) AS hour
FROM (SELECT timestamptz '2025-03-12 15:47:30+00' AS ts) AS t;
```

```text
         month          |     week_starting      |          hour
------------------------+------------------------+------------------------
 2025-03-01 00:00:00+00 | 2025-03-10 00:00:00+00 | 2025-03-12 15:00:00+00
(1 row)
```

### extract: pull out one part

`extract(field FROM value)` returns a number: `year`, `month`, `day`, `hour`, `dow` (day of
week, Sunday = 0), `isodow` (Monday = 1 … Sunday = 7), `quarter`, `week`, `epoch` (seconds
since 1970). Which weekday do customers order on?

```sql
SELECT extract(isodow FROM ordered_at)    AS iso_day,
       to_char(ordered_at, 'Dy')          AS day_name,
       count(*)                           AS orders
FROM orders
GROUP BY 1, 2
ORDER BY 1;
```

```text
 iso_day | day_name | orders
---------+----------+--------
       1 | Mon      |      3
       2 | Tue      |      4
       3 | Wed      |      3
       4 | Thu      |      1
       5 | Fri      |      6
       6 | Sat      |      5
       7 | Sun      |      6
(7 rows)
```

### Interval arithmetic

An **interval** is a length of time: `interval '2 days'`, `interval '3 hours 30 minutes'`,
`interval '1 month'`. You can add intervals to dates and timestamps and subtract timestamps
from each other:

```sql
SELECT id,
       ordered_at,
       shipped_at - ordered_at                  AS time_to_ship,
       ordered_at + interval '30 days'          AS return_deadline
FROM orders
WHERE id IN (1, 2, 3);
```

```text
 id |       ordered_at       |  time_to_ship   |    return_deadline
----+------------------------+-----------------+------------------------
  1 | 2025-01-05 10:15:00+00 | 1 day 22:45:00  | 2025-02-04 10:15:00+00
  2 | 2025-01-12 14:30:00+00 | 1 day 20:30:00  | 2025-02-11 14:30:00+00
  3 | 2025-01-20 09:00:00+00 | 2 days 07:30:00 | 2025-02-19 09:00:00+00
(3 rows)
```

The rules:

- `timestamp - timestamp` = `interval` (`1 day 22:45:00`).
- `date - date` = an **integer** number of days.
- `date + integer` = a date (`current_date + 7` is a week from today).
- `timestamp ± interval` = `timestamp`.

Average shipping time across all shipped orders, in hours:

```sql
SELECT avg(shipped_at - ordered_at) AS avg_interval,
       round(extract(epoch FROM avg(shipped_at - ordered_at)) / 3600, 1) AS avg_hours
FROM orders
WHERE shipped_at IS NOT NULL;
```

```text
  avg_interval  | avg_hours
----------------+-----------
 1 day 22:20:42 |      46.3
(1 row)
```

`extract(epoch FROM interval)` converts an interval to seconds, and dividing by 3600 gives
hours: the standard way to turn an interval into a plain number.

:::warning Month arithmetic is calendar arithmetic
`interval '1 month'` is not 30 days. January 31 plus one month is February 28 (the last
valid day), and February 28 plus one month is March 28. So adding a month twice is not the
same as adding two months once. Also, adding `interval '1 day'` to a `timestamptz` across a
daylight-saving change keeps the same clock time, while `interval '24 hours'` keeps the same
duration. Billing and subscription code must decide which one it means.
:::

```sql
SELECT date '2025-01-31' + interval '1 month'                       AS one_month,
       date '2025-01-31' + interval '1 month' + interval '1 month'  AS month_twice,
       date '2025-01-31' + interval '2 months'                      AS two_months;
```

```text
      one_month      |     month_twice     |     two_months
---------------------+---------------------+---------------------
 2025-02-28 00:00:00 | 2025-03-28 00:00:00 | 2025-03-31 00:00:00
(1 row)
```

### age: human-friendly differences

`age(later, earlier)` returns an interval in years, months and days, the way people describe
ages and tenures:

```sql
SELECT name,
       hired_on,
       age(date '2025-12-31', hired_on) AS tenure_at_year_end,
       extract(year FROM age(date '2025-12-31', hired_on)) AS full_years
FROM employees
WHERE id IN (1, 6, 12);
```

```text
    name     |  hired_on  |   tenure_at_year_end   | full_years
-------------+------------+------------------------+------------
 Maya Singh  | 2018-03-01 | 7 years 9 mons 30 days |          7
 Tom Becker  | 2021-05-03 | 4 years 7 mons 28 days |          4
 Daniel Park | 2024-02-19 | 1 year 10 mons 12 days |          1
(3 rows)
```

(`age(x)` with one argument measures from today's date, so its result changes every day.)

### to_char: format dates (and numbers) for humans

`to_char(value, pattern)` turns a date, timestamp or number into formatted text. Common date
patterns: `YYYY` year, `MM` month number, `Mon` / `Month` month name, `DD` day, `Dy` / `Day`
weekday name, `HH24` hour, `MI` minutes. The `FM` prefix removes padding spaces.

```sql
SELECT id,
       to_char(ordered_at, 'YYYY-MM-DD HH24:MI')   AS iso_style,
       to_char(ordered_at, 'FMDay, FMDD Mon YYYY') AS friendly,
       to_char(ordered_at, 'YYYY-"Q"Q')            AS quarter
FROM orders
WHERE id IN (1, 8, 22);
```

```text
 id |    iso_style     |      friendly      | quarter
----+------------------+--------------------+---------
  1 | 2025-01-05 10:15 | Sunday, 5 Jan 2025 | 2025-Q1
  8 | 2025-03-09 16:10 | Sunday, 9 Mar 2025 | 2025-Q1
 22 | 2025-09-05 12:30 | Friday, 5 Sep 2025 | 2025-Q3
(3 rows)
```

Text in double quotes (`"Q"`) is printed as-is. For numbers, `9` is a digit, `0` a digit that
is always shown, `,` a thousands separator and `.` the decimal point:

```sql
SELECT name,
       to_char(price, 'FM999,990.00')  AS price_text,
       to_char(stock, 'FM00000')       AS stock_code
FROM products
WHERE id IN (1, 5);
```

```text
     name      | price_text | stock_code
---------------+------------+------------
 Laptop Pro 14 | 1,499.00   | 00012
 USB-C Cable   | 12.99      | 00300
(2 rows)
```

:::tip Format in the app, not in SQL (usually)
`to_char` is perfect for CSV exports and reports generated by SQL. For a web API, return raw
values (`numeric`, ISO timestamps) and format them in the frontend with `Intl.NumberFormat`
and `Intl.DateTimeFormat`, so each user sees their own locale and time zone.
:::

### generate_series: calendars with no gaps

The revenue-per-month report in the Aggregation chapter only shows months that **had**
orders. A chart needs every month, with zeros. `generate_series(start, stop, step)` produces
a row for every step, and with dates it builds a calendar you can `LEFT JOIN` to:

```sql
SELECT to_char(m.month, 'YYYY-MM')                     AS month,
       count(o.id)                                     AS orders
FROM generate_series(date '2025-09-01', date '2026-01-01', interval '1 month') AS m (month)
LEFT JOIN orders AS o
       ON o.ordered_at >= m.month
      AND o.ordered_at <  m.month + interval '1 month'
GROUP BY m.month
ORDER BY m.month;
```

```text
  month  | orders
---------+--------
 2025-09 |      2
 2025-10 |      2
 2025-11 |      3
 2025-12 |      0
 2026-01 |      0
(5 rows)
```

December 2025 and January 2026 appear with 0 instead of being missing. Notice the join
condition uses a **range** (`>=` start and `<` next start) instead of
`date_trunc('month', o.ordered_at) = m.month`. Both give the same answer, but the range
version can use an index on `ordered_at`, as the next section explains.

### Time zones in one paragraph

A `timestamptz` stores an absolute moment (internally in UTC) and displays it in the
session's `TimeZone`. `AT TIME ZONE` converts for display or for "local day" logic:

```sql
SELECT ordered_at,
       ordered_at AT TIME ZONE 'Asia/Kolkata'     AS in_india,
       ordered_at AT TIME ZONE 'America/New_York' AS in_new_york
FROM orders
WHERE id = 25;
```

```text
       ordered_at       |      in_india       |     in_new_york
------------------------+---------------------+---------------------
 2025-10-22 22:15:00+00 | 2025-10-23 03:45:00 | 2025-10-22 18:15:00
(1 row)
```

Order 25 was placed late on 22 October in UTC, which was already 23 October in India. A
"orders per day" report must decide whose day it means. Volume 3 and the Data Types chapter
go deeper.

## Type Conversion

Sometimes a value has the wrong type: a number stored as text in an import, a date typed by
a user. You convert (**cast**) with `::type` (PostgreSQL style) or `CAST(value AS type)`
(SQL standard). They are identical.

```sql
SELECT '42'::integer + 1                 AS from_text,
       CAST('2025-03-01' AS date) + 30   AS date_plus_30,
       12.7::integer                     AS rounded_int,
       (7::numeric / 2)                  AS exact,
       true::text || '!'                 AS bool_text;
```

```text
 from_text | date_plus_30 | rounded_int |       exact        | bool_text
-----------+--------------+-------------+--------------------+-----------
        43 | 2025-03-31   |          13 | 3.5000000000000000 | true!
(1 row)
```

Note that casting `12.7` to `integer` **rounds** (to 13), it does not truncate. A value that
cannot be converted raises an error:

```sql
-- expect: error
SELECT 'abc'::integer;
SELECT '2025-02-30'::date;
```

```text
ERROR:  invalid input syntax for type integer: "abc"

ERROR:  date/time field value out of range: "2025-02-30"
```

For text in a specific format, use the formatting functions, which take a pattern like
`to_char` does:

```sql
SELECT to_date('09/03/2025', 'DD/MM/YYYY')               AS a_date,
       to_timestamp('2025-03-09 16:10', 'YYYY-MM-DD HH24:MI') AS a_timestamp,
       to_number('1,234.50', '9G999D99')                 AS a_number;
```

```text
   a_date   |      a_timestamp       | a_number
------------+------------------------+----------
 2025-03-09 | 2025-03-09 16:10:00+00 |  1234.50
(1 row)
```

`'09/03/2025'::date` would depend on the `DateStyle` setting (is it 9 March or 3 September?).
An explicit pattern removes the guesswork, so always use `to_date` with a pattern for
user-supplied or imported dates.

## Under the Hood: Functions and Indexes

:::concept Keep indexed columns bare in WHERE
An index on `orders.ordered_at` is like a sorted list of timestamps. A condition such as
`ordered_at >= '2025-03-01' AND ordered_at < '2025-04-01'` can jump straight to the right
part of that list. But `WHERE date_trunc('month', ordered_at) = '2025-03-01'` asks about
the **result of a function**, which the index does not store, so PostgreSQL must compute it
for every row. The same goes for `WHERE lower(email) = 'asha@example.com'` and
`WHERE price * 1.2 > 100`.

Two fixes:

1. **Rewrite** so the column stands alone: use a date range instead of `date_trunc`, or
   `price > 100 / 1.2` instead of `price * 1.2 > 100`.
2. **Index the expression** itself: `CREATE INDEX ON customers (lower(email));`. Then
   `WHERE lower(email) = …` can use it. Expression indexes need **immutable** functions
   (same input, same output, forever), which is why `now()` cannot be in one.

PostgreSQL labels every function's **volatility**: `IMMUTABLE` (`lower`, `abs`), `STABLE`
(same result within a statement, like `now()`), or `VOLATILE` (`random()`,
`clock_timestamp()`). The planner uses these labels to decide what it may pre-compute.
Volume 3 covers indexes; Volume 2 covers writing your own functions.
:::

## Practice

:::question Q1. What does a CASE expression return when no WHEN matches and there is no ELSE?
**Answer:** NULL. Add an `ELSE` branch if you need a default value.
:::

:::question Q2. What do 'Ivan' || NULL, concat('Ivan', NULL) and concat_ws(', ', 'Ivan', NULL) return?
**Answer:** `'Ivan' || NULL` is NULL (the NULL rule). `concat('Ivan', NULL)` is `'Ivan'`
(NULL treated as empty). `concat_ws(', ', 'Ivan', NULL)` is `'Ivan'`: NULLs are skipped, so
there is no dangling separator.
:::

:::question Q3. Why is `SELECT 3 / 4 * 100` zero, and how do you fix it?
**Answer:** `3 / 4` divides two integers, giving the integer 0 (the fraction is dropped), and
`0 * 100` is 0. Make one operand decimal first: `100.0 * 3 / 4` or `3::numeric / 4 * 100`,
which gives 75.
:::

:::question Q4. What is the difference between now() and clock_timestamp()?
**Answer:** `now()` (same as `current_timestamp`) returns the start time of the current
transaction and stays constant throughout it. `clock_timestamp()` returns the actual current
time and changes even within a single statement. Use `now()` for "created at" values and
`clock_timestamp()` for measuring elapsed time.
:::

:::question Q5. What is date '2025-03-10' - date '2025-03-01', and what type is it?
**Answer:** `9`, an `integer` number of days. Subtracting two `timestamp`/`timestamptz`
values gives an `interval` instead.
:::

:::question Q6. What does GREATEST(5, NULL, 2) return in PostgreSQL?
**Answer:** 5. PostgreSQL's `GREATEST` and `LEAST` ignore NULL arguments and return NULL only
when every argument is NULL. Some other databases return NULL if any argument is NULL.
:::

:::question Q7. Why can `WHERE date_trunc('day', ordered_at) = '2025-03-09'` be slow on a big table?
**Answer:** An index on `ordered_at` stores the raw timestamps, not the result of
`date_trunc`, so PostgreSQL cannot use it and must evaluate the function on every row.
Rewrite it as a range: `ordered_at >= '2025-03-09' AND ordered_at < '2025-03-10'`, or create
an expression index.
:::

:::question Q8. What does round(2.5) return for numeric, and for double precision?
**Answer:** For `numeric`, 3 (half away from zero). For `double precision`, 2 (round half to
even, "banker's rounding"). That difference is one reason to keep money in `numeric`.
:::

:::exercise Customer directory cleanup
The CRM team wants a tidy customer directory: the name in capitals, the email domain, the
location as "City, Country" (just the country when the city is unknown), the number of whole
months between joining and 2025-12-31, and a membership label: "founding" for customers who
joined before March 2024, "veteran" for the rest who joined in 2024, and "new" otherwise.

**Solution**

```sql
SELECT upper(name)                                   AS name,
       split_part(email, '@', 2)                     AS domain,
       concat_ws(', ', city, country)                AS location,
       extract(year FROM age(date '2025-12-31', joined_on)) * 12
         + extract(month FROM age(date '2025-12-31', joined_on)) AS months,
       CASE
         WHEN joined_on < date '2024-03-01' THEN 'founding'
         WHEN joined_on < date '2025-01-01' THEN 'veteran'
         ELSE 'new'
       END                                           AS label
FROM customers
ORDER BY joined_on
LIMIT 7;
```

```text
     name      |   domain    |    location     | months |  label
---------------+-------------+-----------------+--------+----------
 ASHA PATEL    | example.com | Mumbai, India   |     23 | founding
 BEN CARTER    | example.com | London, UK      |     22 | founding
 CHEN WEI      | example.com | Shanghai, China |     22 | founding
 DIANA LOPEZ   | example.com | Madrid, Spain   |     21 | veteran
 ETHAN BROWN   | example.com | New York, USA   |     20 | veteran
 FATIMA KHAN   | example.com | India           |     19 | veteran
 GEORGE MILLER | example.com | Austin, USA     |     18 | veteran
(7 rows)
```

`concat_ws` skips Fatima's NULL city, so her location is simply "India" with no stray comma.
`age` returns years, months and days; years × 12 + months gives whole months. The `CASE`
tests the earliest cutoff first, because the first true branch wins.
:::

:::exercise Shipping performance report
Operations wants, for each month in which orders shipped, the number of shipped orders, the
average time from order to shipment in hours (one decimal), the slowest shipment as an
interval, and the share of orders shipped within 48 hours as a percentage.

**Solution**

```sql
SELECT to_char(date_trunc('month', shipped_at), 'YYYY-MM')            AS month,
       count(*)                                                       AS shipped,
       round(extract(epoch FROM avg(shipped_at - ordered_at)) / 3600, 1) AS avg_hours,
       max(shipped_at - ordered_at)                                   AS slowest,
       round(100.0 * count(*) FILTER (
               WHERE shipped_at - ordered_at <= interval '48 hours') / count(*), 0)
                                                                      AS pct_within_48h
FROM orders
WHERE shipped_at IS NOT NULL
GROUP BY date_trunc('month', shipped_at)
ORDER BY 1
LIMIT 6;
```

```text
  month  | shipped | avg_hours |     slowest     | pct_within_48h
---------+---------+-----------+-----------------+----------------
 2025-01 |       3 |      48.9 | 2 days 07:30:00 |             67
 2025-02 |       2 |      38.1 | 1 day 15:35:00  |            100
 2025-03 |       3 |      47.7 | 2 days 03:40:00 |             33
 2025-04 |       2 |      47.0 | 2 days 02:15:00 |             50
 2025-05 |       3 |      48.2 | 2 days 05:40:00 |             33
 2025-06 |       2 |      45.8 | 2 days 01:20:00 |             50
(6 rows)
```

Subtracting timestamps gives intervals, which `avg` and `max` handle directly. `extract(epoch
…) / 3600` turns the average interval into hours. Intervals can be compared with `<=`, so the
`FILTER` counts orders shipped within 48 hours, and `100.0 *` avoids integer division.
:::

:::exercise Weekly sales calendar with zeros
The owner wants a week-by-week view of revenue (non-cancelled orders) for the 6 weeks
starting Monday 2025-06-02, including weeks with no sales, showing the week's start date as
"02 Jun", the number of orders and the revenue formatted with two decimals.

**Solution**

```sql
SELECT to_char(w.week, 'DD Mon')                          AS week_of,
       count(DISTINCT o.id)                               AS orders,
       to_char(coalesce(sum(oi.quantity * oi.unit_price), 0), 'FM99,990.00') AS revenue
FROM generate_series(date '2025-06-02', date '2025-07-07', interval '1 week') AS w (week)
LEFT JOIN orders AS o
       ON o.ordered_at >= w.week
      AND o.ordered_at <  w.week + interval '1 week'
      AND o.status <> 'cancelled'
LEFT JOIN order_items AS oi ON oi.order_id = o.id
GROUP BY w.week
ORDER BY w.week;
```

```text
 week_of | orders | revenue
---------+--------+---------
 02 Jun  |      0 | 0.00
 09 Jun  |      1 | 108.99
 16 Jun  |      0 | 0.00
 23 Jun  |      0 | 0.00
 30 Jun  |      1 | 779.00
 07 Jul  |      0 | 0.00
(6 rows)
```

`generate_series` builds the six Mondays. The `LEFT JOIN` keeps weeks without orders, the
status filter sits in `ON` (not `WHERE`) so it does not remove empty weeks, and `coalesce`
turns a NULL sum into 0 before `to_char` formats it.
:::

:::remember
- Expressions and functions work in `SELECT`, `WHERE`, `ORDER BY`, `GROUP BY`, `SET`,
  `DEFAULT` and `CHECK`; most return NULL when given NULL.
- `CASE` is SQL's if/else: first true branch wins; no `ELSE` means NULL. It also builds
  custom sort orders. `GREATEST`/`LEAST` compare values across a row (and skip NULLs).
- Text: `lower`/`upper`, `trim`, `split_part`, `replace`, `left`, `format`; `||` returns NULL
  with a NULL, `concat_ws` skips NULLs; regex with `~`, `regexp_replace`, `regexp_match`.
- Numbers: integer division truncates (`7 / 2 = 3`); use `100.0 *` or `::numeric`. `numeric`
  rounds half away from zero; floats round half to even. Guard ratios with `NULLIF(x, 0)`.
- Dates: `now()` is fixed per transaction; `date_trunc` and `extract` power reports;
  `timestamp - timestamp` is an interval, `date - date` is days; month maths is calendar
  maths.
- `generate_series` + `LEFT JOIN` gives gap-free calendars for charts.
- Cast with `::` or `CAST`; parse user input with `to_date`/`to_number` and explicit patterns;
  format output with `to_char` (or better, in the frontend).
- Keep indexed columns bare in `WHERE` (use ranges), or index the expression.
:::
