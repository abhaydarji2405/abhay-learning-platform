# Data Types

:::goals
- Explain why every column has a type and what goes wrong with the wrong one
- Choose between smallint, integer and bigint, and between numeric and real/double precision for money
- Use identity columns instead of the legacy serial, and understand gaps in generated ids
- Pick text, varchar(n) or char(n) and boolean correctly
- Store moments in time with timestamptz, do date and interval arithmetic, and handle time zones
- Get a first look at uuid (including uuidv7 in PostgreSQL 18), jsonb, arrays and enums
- Convert between types with `::` and CAST, and predict what happens on overflow or bad input
:::

## Why Types Matter

:::eli10 The right container for each thing
You keep eggs in an egg box, milk in a bottle and cereal in a box. Put milk in the egg box and
you get a mess. A database column's **data type** is its container shape: a number column
only accepts numbers, a date column only accepts real dates. The database refuses anything
that doesn't fit, so the mess never happens.
:::

Every column in PostgreSQL has exactly one **data type**. The type decides:

1. **Which values are allowed.** A `date` column refuses `'2025-02-30'`; an `integer` column
   refuses `'twelve'`. Types are your first line of defence against bad data.
2. **How values behave.** Numbers add, dates subtract into days, text concatenates. Sorting
   follows the type: as numbers, 9 comes before 10; as text, `'10'` comes before `'9'`.
3. **How much space they take** on disk and in memory, which affects speed at scale.

Here is the sorting difference, using a `VALUES` list (a small inline table you can type
directly into a query):

```sql
SELECT n AS as_text FROM (VALUES ('9'), ('10'), ('100')) AS t(n) ORDER BY n;
SELECT n AS as_number FROM (VALUES (9), (10), (100)) AS t(n) ORDER BY n;
```
```text
 as_text
---------
 10
 100
 9
(3 rows)

 as_number
-----------
         9
        10
       100
(3 rows)
```

As text, `'10'` sorts before `'9'` because the character `1` comes before `9`. That's why
storing numbers or dates in text columns causes endless bugs.

You can ask any value for its type with `pg_typeof()`:

```sql
SELECT pg_typeof(42)          AS a,
       pg_typeof(3000000000)  AS b,
       pg_typeof(42.5)        AS c,
       pg_typeof(true)        AS d,
       pg_typeof(now())       AS e;
```
```text
    a    |   b    |    c    |    d    |            e
---------+--------+---------+---------+--------------------------
 integer | bigint | numeric | boolean | timestamp with time zone
(1 row)
```

PostgreSQL picked `integer` for 42, but `bigint` for three billion because it doesn't fit in
an integer. Let's look at each family.

## Whole Numbers: smallint, integer, bigint

:::eli10 Cups, jugs and buckets
A cup, a jug and a bucket all hold water; they just hold different amounts. `smallint`,
`integer` and `bigint` all hold whole numbers, in different sizes. Pour too much into a cup
and it overflows; PostgreSQL refuses instead of spilling.
:::

| Type | Size | Range | Typical use |
|---|---|---|---|
| `smallint` (int2) | 2 bytes | −32,768 to 32,767 | Ratings, small counters (the shop's `reviews.rating`) |
| `integer` (int, int4) | 4 bytes | about ±2.1 billion | Quantities, stock, most ids in small apps |
| `bigint` (int8) | 8 bytes | about ±9.2 quintillion | Ids in big tables, counters, money in cents |

Go past the range and PostgreSQL raises an error instead of silently wrapping around (which
is what happens in C and some other languages):

```sql
-- expect: error
SELECT 2147483647 + 1;                  -- integer + integer
SELECT 2147483647::bigint + 1;          -- bigint has room
```
```text
ERROR:  integer out of range

  ?column?
------------
 2147483648
(1 row)
```

:::warning Primary keys that run out
An `integer` id overflows after about 2.1 billion rows (or inserts, because failed inserts
also use up numbers). Busy tables (events, logs, messages) have hit this in production, and
converting a huge table's key from `integer` to `bigint` is a painful migration (Volume 4,
chapter 14 walks through it). For new tables that could grow large, use `bigint` ids from
day one. The extra 4 bytes per row are cheap insurance.
:::

:::note JavaScript and bigint
A JavaScript `Number` can represent whole numbers exactly only up to 2^53 − 1
(9,007,199,254,740,991). A PostgreSQL `bigint` goes much higher, so the node-postgres driver
returns `bigint` and `numeric` values as **strings** by default to avoid silently losing
digits. Volume 4, chapter 9 shows how to configure this.
:::

## Decimals: numeric vs real and double precision

:::eli10 A ruler vs a guess
`numeric` is like counting coins: 0.10 plus 0.20 is exactly 0.30, every time. `real` and
`double precision` are like measuring with a slightly wobbly ruler: incredibly fast and good
enough for science, but sometimes a hair off. For money you want coins, not wobbly rulers.
:::

| Type | Exact? | Size | Use it for |
|---|---|---|---|
| `numeric(p, s)` (also `decimal`) | Yes | variable | Money, quantities that must add up exactly |
| `real` (float4) | No, ~6 digits | 4 bytes | Rarely; sensor readings where precision is low anyway |
| `double precision` (float8) | No, ~15 digits | 8 bytes | Scientific data, coordinates, statistics, ML scores |

`real` and `double precision` are **floating-point** types, the same IEEE 754 format as a
JavaScript `Number`. They store numbers in binary, and most decimal fractions (like 0.1) have
no exact binary form. You know this bug from JavaScript (`0.1 + 0.2 === 0.30000000000000004`):

```sql
SELECT 0.1::float8 + 0.2::float8        AS float_sum,
       0.1::float8 + 0.2::float8 = 0.3  AS float_equal,
       0.1 + 0.2                        AS numeric_sum,
       0.1 + 0.2 = 0.3                  AS numeric_equal;
```
```text
      float_sum      | float_equal | numeric_sum | numeric_equal
---------------------+-------------+-------------+---------------
 0.30000000000000004 | f           |         0.3 | t
(1 row)
```

A plain literal like `0.1` is `numeric` in PostgreSQL, so the second pair is exact. The `::`
syntax converts a value to another type; it's explained under "Casting" below.

### numeric(precision, scale)

`numeric(p, s)` stores up to **p** significant digits in total, **s** of them after the
decimal point. The shop's `products.price` is `numeric(10, 2)`: up to 99,999,999.99. Extra
decimals are **rounded** on the way in, and values that are too large are **refused**:

```sql
-- expect: error
SELECT 12.345::numeric(10, 2)       AS rounded;
SELECT 123456789.00::numeric(10, 2) AS too_big;
```
```text
 rounded
---------
   12.35
(1 row)

ERROR:  numeric field overflow
DETAIL:  A field with precision 10, scale 2 must round to an absolute value less than 10^8.
```

Plain `numeric` with no precision accepts any size and any number of decimals (up to very
large limits), which is handy for intermediate calculations.

### Rounding differences

`round()` behaves differently by type, which surprises people:

```sql
SELECT round(2.5)          AS numeric_2_5,
       round(2.5::float8)  AS float_2_5,
       round(3.5::float8)  AS float_3_5;
```
```text
 numeric_2_5 | float_2_5 | float_3_5
-------------+-----------+-----------
           3 |         2 |         4
(1 row)
```

`numeric` rounds halves **away from zero** (2.5 → 3). `double precision` rounds halves **to
the nearest even number** (2.5 → 2, 3.5 → 4), called *banker's rounding*. For invoices, use
`numeric` so the rounding rule is the one accountants expect.

:::tip How to store money
Use `numeric(12, 2)` (or more digits if needed), or store an integer number of the smallest
unit (`bigint` cents) and format it in the app. Never use `real` or `double precision` for
money. Avoid PostgreSQL's `money` type too: its formatting depends on a server locale setting
and it doesn't store the currency. If you handle several currencies, add a `currency` column
(`'USD'`, `'EUR'`). Volume 2, chapter 8 covers money patterns.
:::

## Auto-Generated Ids: Identity vs serial

:::eli10 The ticket machine at the deli
At a deli counter you pull a numbered ticket: 41, 42, 43. The machine never gives the same
number twice. If someone pulls a ticket and walks away, that number is simply skipped. A
database **sequence** is that ticket machine, and identity columns use it to number new rows.
:::

Every table in the shop has `id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY`. An
**identity column** asks PostgreSQL to fill in the next number automatically. Under the hood
it uses a **sequence**, a special counter object that hands out increasing numbers.

```sql
-- db: empty
CREATE TABLE tickets (
  id    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  topic text NOT NULL
);
INSERT INTO tickets (topic) VALUES ('Login broken'), ('Refund please');
SELECT * FROM tickets;
```
```text
CREATE TABLE

INSERT 0 2

 id |     topic
----+---------------
  1 | Login broken
  2 | Refund please
(2 rows)
```

There are two flavours:

- `GENERATED ALWAYS AS IDENTITY`: PostgreSQL always chooses the value. Supplying your own
  value is an error unless you write `OVERRIDING SYSTEM VALUE` (useful when importing data).
- `GENERATED BY DEFAULT AS IDENTITY`: PostgreSQL chooses the value only if you don't supply
  one.

```sql
-- db: empty
-- expect: error
CREATE TABLE tickets (
  id    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  topic text NOT NULL
);
INSERT INTO tickets (id, topic) VALUES (100, 'Manual id');
INSERT INTO tickets (id, topic) OVERRIDING SYSTEM VALUE VALUES (100, 'Imported');
SELECT * FROM tickets;
```
```text
CREATE TABLE

ERROR:  cannot insert a non-DEFAULT value into column "id"
DETAIL:  Column "id" is an identity column defined as GENERATED ALWAYS.
HINT:  Use OVERRIDING SYSTEM VALUE to override.

INSERT 0 1

 id  |  topic
-----+----------
 100 | Imported
(1 row)
```

### serial is the legacy way

Older tutorials and schemas use `serial` (or `bigserial`):

```pgsql
CREATE TABLE old_style (id serial PRIMARY KEY, topic text);
```

`serial` isn't a real type. It's a shortcut that creates an `integer` column, a separate
sequence and a default of `nextval('old_style_id_seq')`. It works, but identity columns
(PostgreSQL 10+) are the SQL standard, block accidental manual ids with `ALWAYS`, and keep the
sequence tied cleanly to the column when copying or dropping tables. **Use identity for new
tables.**

### Gaps are normal

Sequences never go backwards, even when a transaction is rolled back. The number was handed
out; it isn't returned:

```sql
-- db: empty
CREATE TABLE tickets (
  id    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  topic text NOT NULL
);
INSERT INTO tickets (topic) VALUES ('first');
BEGIN;
INSERT INTO tickets (topic) VALUES ('rolled back');
ROLLBACK;
INSERT INTO tickets (topic) VALUES ('third');
SELECT * FROM tickets;
```
```text
CREATE TABLE

INSERT 0 1

BEGIN

INSERT 0 1

ROLLBACK

INSERT 0 1

 id | topic
----+-------
  1 | first
  3 | third
(2 rows)
```

Id 2 is gone forever. This is by design: making sequences gap-free would force every insert
to wait for the previous transaction to finish. **Never rely on ids being consecutive**, and
never use them as invoice numbers if your country's law requires gap-free invoice numbering.

## Text: text, varchar(n), char(n)

:::eli10 A notebook line, a form box and a stencil
`text` is a line in a notebook: write as much as you like. `varchar(20)` is a box on a form
with room for 20 letters; write more and the clerk hands the form back. `char(5)` is a
stencil with exactly 5 slots; short words get padded with blank spaces.
:::

| Type | Meaning | Recommendation |
|---|---|---|
| `text` | Any length | The default choice in PostgreSQL |
| `varchar(n)` (character varying) | At most n characters; longer is an error | Use when a hard limit is a real business rule |
| `char(n)` (character) | Exactly n characters, padded with spaces | Avoid; legacy |

In PostgreSQL, `text` and `varchar(n)` are stored **the same way** and are equally fast. The
only difference is the length check. (This is different from some other databases, where
`varchar(255)` was a performance habit. In PostgreSQL it's just an arbitrary limit.)

```sql
-- db: empty
-- expect: error
CREATE TABLE users (username varchar(8), bio text);
INSERT INTO users VALUES ('asha', 'Loves databases and long walks.');
INSERT INTO users VALUES ('asha_patel_99', 'Too long a username');
SELECT * FROM users;
```
```text
CREATE TABLE

INSERT 0 1

ERROR:  value too long for type character varying(8)

 username |               bio
----------+---------------------------------
 asha     | Loves databases and long walks.
(1 row)
```

:::warning Casting to varchar(n) truncates silently
Inserting a too-long value is an error, but an **explicit cast** cuts the text off without
complaint: `SELECT 'abcdef'::varchar(3)` returns `abc`. The SQL standard requires this. Be
careful when you see such casts in data-import code.
:::

`char(n)` pads with spaces, and the padding is ignored in comparisons and dropped when the
value is turned into text, which leads to confusing results:

```sql
SELECT 'x'::char(5) || '|'            AS concatenated,
       length('x'::char(5))          AS length,
       'x'::char(5) = 'x    '::char(5) AS equal;
```
```text
 concatenated | length | equal
--------------+--------+-------
 x|           |      1 | t
(1 row)
```

:::tip Prefer text plus a CHECK
If you need a length rule, `text` with a constraint is more flexible:
`username text NOT NULL CHECK (length(username) BETWEEN 3 AND 30)`. You can change a CHECK
without rewriting the table, and it can express minimums too. Chapter 8 covers constraints.
:::

All text in PostgreSQL is stored in the database's **encoding**, almost always UTF-8, so
emoji and every human language just work. `length()` counts characters, not bytes;
`octet_length()` counts bytes.

## boolean

`boolean` holds `true`, `false` or `NULL` (unknown). PostgreSQL accepts several spellings on
input, and psql displays the result as `t` or `f`:

```sql
SELECT 'yes'::boolean AS a, 'off'::boolean AS b, 't'::boolean AS c, 1::boolean AS d;
```
```text
 a | b | c | d
---+---+---+---
 t | f | t | t
(1 row)
```

In a `WHERE` you can use a boolean column directly: `WHERE is_active` rather than
`WHERE is_active = true`. Use a boolean for genuine yes/no facts. If a "flag" might one day
have a third state (`pending`, `approved`, `rejected`), use a text column with a check or an
enum instead.

## Dates and Times

:::eli10 A calendar, a clock and a photo of the moment
A **date** is a square on a calendar (5 January). A **time** is a position on a clock (10:15).
A **timestamptz** is a photo of one exact moment in history that everyone on Earth agrees on,
even if their clocks show different hours: when it was 10:15 in London, it was 15:45 in
Mumbai. Same moment, different wall clocks.
:::

| Type | Example | Notes |
|---|---|---|
| `date` | `2025-01-05` | A calendar day, no time |
| `time` | `10:15:00` | Time of day, no date (e.g. opening hours) |
| `timestamp` (without time zone) | `2025-01-05 10:15:00` | Date and time with **no zone**: ambiguous |
| `timestamptz` (with time zone) | `2025-01-05 10:15:00+00` | An exact moment in time. **Use this.** |
| `interval` | `2 days 03:00:00` | A length of time |

### timestamptz: always use it for moments

Despite the name, `timestamptz` does **not** store a time zone. It stores an exact moment as
UTC (microseconds since 2000-01-01 UTC). On input, PostgreSQL converts from whatever zone you
specify to UTC. On output, it converts to the session's `TimeZone` setting. Watch the same
order display differently when the session time zone changes:

```sql
SELECT id, ordered_at FROM orders WHERE id = 1;

SET TimeZone = 'Asia/Kolkata';
SELECT id, ordered_at FROM orders WHERE id = 1;

SET TimeZone = 'America/New_York';
SELECT id, ordered_at FROM orders WHERE id = 1;
```
```text
 id |       ordered_at
----+------------------------
  1 | 2025-01-05 10:15:00+00
(1 row)

SET

 id |        ordered_at
----+---------------------------
  1 | 2025-01-05 15:45:00+05:30
(1 row)

SET

 id |       ordered_at
----+------------------------
  1 | 2025-01-05 05:15:00-05
(1 row)
```

Three displays, one moment. Comparisons and arithmetic are always correct, whatever zone
users are in. `AT TIME ZONE` converts a moment to a local wall-clock time for display:

```sql
SELECT ordered_at,
       ordered_at AT TIME ZONE 'Asia/Tokyo' AS tokyo_wall_clock
FROM orders
WHERE id = 1;
```
```text
       ordered_at       |  tokyo_wall_clock
------------------------+---------------------
 2025-01-05 10:15:00+00 | 2025-01-05 19:15:00
(1 row)
```

:::warning Why plain timestamp is a trap
`timestamp` without time zone stores "2025-01-05 10:15" with no idea *where*. Was that 10:15
in London or in New York? Five hours apart. If your servers, database and users sit in
different zones (they will), you'll get orders "in the future", reports off by hours, and
bugs twice a year when daylight saving time changes. Store moments as `timestamptz`, keep
servers on UTC, and convert to local time only for display. Use plain `timestamp` only for
"wall clock" values that truly have no zone, such as "the shop opens at 09:00 local time
wherever it is".
:::

:::tip Use IANA zone names
Write `'Europe/London'` or `'America/New_York'`, not abbreviations like `'EST'` or offsets
like `'+05:30'`. Named zones know their daylight saving rules; offsets and abbreviations
don't (and some abbreviations mean different things in different countries).
:::

### Date and interval arithmetic

```sql
SELECT date '2025-03-01' - date '2025-02-01'           AS days_between,
       date '2025-01-05' + 7                           AS week_later,
       date '2025-01-31' + interval '1 month'          AS month_later,
       timestamptz '2025-01-07 09:00+00'
         - timestamptz '2025-01-05 10:15+00'           AS took;
```
```text
 days_between | week_later |     month_later     |      took
--------------+------------+---------------------+----------------
           28 | 2025-01-12 | 2025-02-28 00:00:00 | 1 day 22:45:00
(1 row)
```

- `date - date` gives a whole number of **days**.
- `date + integer` adds days.
- `+ interval '1 month'` follows the calendar: 31 January plus one month is **28 February**
  (there is no 31 February), and the result becomes a `timestamp`.
- `timestamptz - timestamptz` gives an `interval`.

Here's a real question: how long did each delivered order in January take to ship?

```sql
SELECT id, shipped_at - ordered_at AS time_to_ship
FROM orders
WHERE ordered_at >= '2025-01-01' AND ordered_at < '2025-02-01'
ORDER BY id;
```
```text
 id |  time_to_ship
----+-----------------
  1 | 1 day 22:45:00
  2 | 1 day 20:30:00
  3 | 2 days 07:30:00
(3 rows)
```

Chapter 13 covers date functions such as `date_trunc`, `extract`, `age` and `to_char`.

:::note now() is the transaction's start time
`now()` (and `current_timestamp`) return the time the **transaction** started, so every row
inserted in one transaction gets the same timestamp. `clock_timestamp()` returns the actual
current time and changes even within a statement. `current_date` is today's date in the
session's time zone.
:::

## A First Look at Special Types

PostgreSQL has many more types. These four come up early, so here's a preview of each.

### uuid

A **UUID** (universally unique identifier) is a 128-bit value written as 32 hex digits, like
`3f6c1b2e-8a4d-4b6f-9c1e-2d7a5b8e0f13`. Anyone can generate one, anywhere, without asking the
database, and collisions are practically impossible. That makes UUIDs popular for public ids
(they don't reveal how many orders you have) and for ids created on clients or in several
systems.

- `gen_random_uuid()` (PostgreSQL 13+) makes a **version 4** UUID: completely random.
- `uuidv7()` (PostgreSQL 18+) makes a **version 7** UUID: the first 48 bits are a timestamp,
  so new values sort roughly in creation order. That keeps B-tree indexes compact and fast,
  because new rows land at the end of the index instead of at random places.

Generated values are different every time, so this example shows each UUID's version number
instead (`uuid_extract_version()` needs PostgreSQL 17+):

```sql
SELECT uuid_extract_version(gen_random_uuid()) AS random_version,
       uuid_extract_version(uuidv7())          AS time_ordered_version,
       pg_column_size(uuidv7())                AS bytes;
```
```text
 random_version | time_ordered_version | bytes
----------------+----------------------+-------
              4 |                    7 |    16
(1 row)
```

A `uuid` column stores 16 bytes, far less than the 36-character text form. Always use the
`uuid` type, never `text`, for UUIDs. Volume 2, chapter 7 compares integer, UUID v4, UUID v7
and other id strategies.

### json and jsonb

`jsonb` stores JSON documents in a parsed binary form that can be queried and indexed. (`json`
stores the original text exactly, including spaces and duplicate keys; it's rarely what you
want.)

```sql
SELECT '{"size": "M", "colors": ["red", "blue"]}'::jsonb ->> 'size'        AS size,
       '{"size": "M", "colors": ["red", "blue"]}'::jsonb -> 'colors' -> 0  AS first_color;
```
```text
 size | first_color
------+-------------
 M    | "red"
(1 row)
```

`->` returns JSON, `->>` returns text. Volume 2, chapter 9 covers jsonb properly, including
when a JSON column is the right choice and when proper columns are better.

### Arrays

Any type can be an array: `text[]`, `integer[]`. PostgreSQL arrays are **1-based**, unlike
JavaScript:

```sql
SELECT (ARRAY['sql', 'postgres', 'beginner'])[1]        AS first_tag,
       array_length(ARRAY['sql', 'postgres', 'beginner'], 1) AS tag_count,
       'postgres' = ANY (ARRAY['sql', 'postgres'])          AS has_postgres;
```
```text
 first_tag | tag_count | has_postgres
-----------+-----------+--------------
 sql       |         3 | t
(1 row)
```

Arrays are handy for small lists like tags, but a separate table is usually better when the
items need their own data or need to be joined. Volume 3, chapter 2 discusses when to use them.

### Enums

An **enum** is a type with a fixed list of allowed values, stored compactly and sorted in the
order you declared them:

```sql
-- db: empty
-- expect: error
CREATE TYPE mood AS ENUM ('sad', 'ok', 'happy');
CREATE TABLE check_ins (person text, feeling mood);
INSERT INTO check_ins VALUES ('Asha', 'happy'), ('Ben', 'sad'), ('Chen', 'ok');
SELECT person, feeling FROM check_ins ORDER BY feeling;
INSERT INTO check_ins VALUES ('Diana', 'grumpy');
```
```text
CREATE TYPE

CREATE TABLE

INSERT 0 3

 person | feeling
--------+---------
 Ben    | sad
 Chen   | ok
 Asha   | happy
(3 rows)

ERROR:  invalid input value for enum mood: "grumpy"
```

Adding values to an enum is easy (`ALTER TYPE mood ADD VALUE 'grumpy'`), but removing or
renaming them is awkward. The shop uses a `text` column with a `CHECK` for `orders.status`
instead, which is easier to change. Volume 2, chapter 8 compares enums, check constraints and
lookup tables.

### Other types worth knowing exist

| Type | Holds | Example |
|---|---|---|
| `bytea` | Raw bytes | Small binary blobs (store big files outside the database) |
| `inet`, `cidr` | IP addresses and networks | `'192.168.1.10'::inet` |
| `int4range`, `tstzrange`, … | Ranges of values | Booking periods (Volume 3, chapter 2) |
| `citext` (extension) | Case-insensitive text | Emails |
| `tsvector` | Searchable text | Full-text search (Volume 3, chapter 9) |

## Casting: Converting Between Types

:::eli10 Pouring into a different container
Casting is pouring a value from one container into another: the text `'42'` into a number
cup. If it fits, great. If you try to pour `'forty-two'` into a number cup, PostgreSQL stops
you with an error instead of guessing.
:::

There are two ways to write a conversion:

- `value::type`: PostgreSQL's short form, used everywhere in practice.
- `CAST(value AS type)`: the SQL standard form, works in every database.

```sql
SELECT '42'::integer + 1                 AS from_text,
       CAST('2025-06-01' AS date) + 1    AS next_day,
       10 / 4                            AS int_division,
       10::numeric / 4                   AS exact_division,
       round(10::numeric / 3, 2)         AS rounded,
       42::text || ' apples'             AS to_text;
```
```text
 from_text |  next_day  | int_division |   exact_division   | rounded |  to_text
-----------+------------+--------------+--------------------+---------+-----------
        43 | 2025-06-02 |            2 | 2.5000000000000000 |    3.33 | 42 apples
(1 row)
```

Bad input produces a clear error rather than a silent wrong value:

```sql
-- expect: error
SELECT 'forty-two'::integer;
SELECT '2025-02-30'::date;
SELECT 'maybe'::boolean;
```
```text
ERROR:  invalid input syntax for type integer: "forty-two"

ERROR:  date/time field value out of range: "2025-02-30"

ERROR:  invalid input syntax for type boolean: "maybe"
```

:::concept Implicit casts and why '42' = 42 works
PostgreSQL also converts types **implicitly** when it's safe. A quoted literal such as
`'2025-01-01'` starts with type `unknown` and becomes whatever the context needs: a date when
compared with a date column, an integer when compared with an integer column. That's why
`WHERE joined_on >= '2024-09-01'` works without a cast. Numbers are promoted along a safe path
(`smallint` → `integer` → `bigint` → `numeric` → `double precision`), so `integer + numeric`
gives `numeric`.

PostgreSQL deliberately refuses risky implicit casts. `SELECT 1 + true` is an error, and
comparing an `integer` **column** with a `text` **column** needs an explicit cast. That
strictness (MySQL is much looser) catches real bugs. One performance gotcha: casting a
column inside `WHERE` (`WHERE id::text = '5'`) stops PostgreSQL from using a normal index on
`id`. Cast the constant instead (`WHERE id = '5'::int`), or better, pass the right type from
your app.
:::

## Choosing the Right Type

| You're storing | Use | Avoid |
|---|---|---|
| Ids in a table that may grow large | `bigint GENERATED ALWAYS AS IDENTITY` (or `uuid`) | `serial`, `integer` if it might exceed 2 billion |
| Counts, quantities | `integer` | `text`, `numeric` |
| Money | `numeric(12,2)` or `bigint` cents | `real`, `double precision`, `money` |
| Measurements, scores | `double precision` | `numeric` when speed matters more than exactness |
| Names, emails, descriptions | `text` (with CHECK for limits) | `char(n)`, arbitrary `varchar(255)` |
| Yes/no | `boolean` | `'Y'`/`'N'` text, `0`/`1` integers |
| A calendar day (birthday) | `date` | `timestamp`, `text` |
| A moment (created, paid, shipped) | `timestamptz` | `timestamp`, `text`, Unix seconds in `integer` |
| A duration | `interval` | an integer of unclear unit |
| A fixed small set of states | `text` + `CHECK`, or an enum | free text with no rule |
| Flexible extra attributes | `jsonb` | `json`, comma-separated `text` |

:::concept How much space each type takes
`pg_column_size()` shows how many bytes a value needs:

| Value | Bytes |
|---|---|
| `smallint` / `integer` / `bigint` | 2 / 4 / 8 |
| `uuid` | 16 |
| `timestamptz`, `double precision` | 8 |
| `date` | 4 |
| `text` 'hello' | 9 (5 characters + a small length header) |
| `numeric` 1.5 | about 8 to 10, growing with the number of digits |

PostgreSQL also **aligns** values to 2-, 4- or 8-byte boundaries inside a row, so column
order can add invisible padding (a `boolean` followed by a `bigint` wastes 7 bytes per row).
On a table with a billion rows, choosing `integer` over `bigint`, or ordering columns from
widest to narrowest, saves real gigabytes. Long text and jsonb values (over about 2 KB) are
compressed and moved out of the main table automatically by a mechanism called **TOAST**.
Volume 3, chapter 1 explains the storage layout.
:::

## Practice

:::question Q1. Why is double precision a bad choice for a price column?
**Answer:** It's a binary floating-point type, so many decimal values (like 0.10) can't be
stored exactly. Sums drift (`0.1 + 0.2` gives `0.30000000000000004`), equality checks fail,
and rounding uses banker's rounding. Money needs exact arithmetic: use `numeric(p, s)` or
integer cents.
:::

:::question Q2. What does this return?
```sql
SELECT 7 / 2 AS a, 7 / 2.0 AS b, 7::numeric / 2 AS c;
```
**Answer:** `a = 3` (integer division drops the remainder), `b = 3.5000000000000000` and
`c = 3.5000000000000000` (numeric division keeps the fraction, with PostgreSQL's default
number of decimal places for division).
:::

:::question Q3. What's the difference between timestamp and timestamptz?
**Answer:** `timestamptz` represents an exact moment: input is converted to UTC and output is
shown in the session's time zone, so it's always unambiguous. `timestamp` (without time zone)
stores a date and time with no zone, so nobody knows which moment it means. Use
`timestamptz` for anything that happened at a point in time.
:::

:::question Q4. After inserting row 1, a transaction inserts a row and rolls back, then another row is inserted. What is its identity value?
**Answer:** `3`. The rolled-back insert already took value 2 from the sequence, and sequences
never give numbers back. Gaps in identity columns are normal and expected.
:::

:::question Q5. Is varchar(255) faster than text in PostgreSQL?
**Answer:** No. In PostgreSQL `text` and `varchar(n)` use the same storage and have the same
speed. `varchar(n)` only adds a maximum-length check. Use `text`, and add a `CHECK` when you
have a real business rule for length.
:::

:::question Q6. What does this return, and why?
```sql
SELECT date '2025-01-31' + interval '1 month';
```
**Answer:** `2025-02-28 00:00:00`. Adding a month moves to the same day number in the next
month; February has no 31st, so PostgreSQL clamps to the last day of February. The result is a
`timestamp` because adding an `interval` to a `date` produces one.
:::

:::question Q7. Why does uuidv7 work better than gen_random_uuid for a primary key on a big table?
**Answer:** UUID v7 values begin with a timestamp, so new values are larger than older ones
and are added at the end of the B-tree index. Random v4 values land at random places, which
spreads writes across the whole index, causes page splits and makes the index bigger and less
cache-friendly. `uuidv7()` needs PostgreSQL 18+.
:::

:::question Q8. Which of these succeed and which fail?
```sql
-- expect: error
SELECT '12'::int;
SELECT '12.5'::int;
SELECT 12.5::int;
SELECT 'abc'::varchar(2);
```
**Answer:** `'12'::int` → 12. `'12.5'::int` **fails** (`invalid input syntax for type
integer`), because the text isn't a valid integer. `12.5::int` → 13, because converting a
numeric value to integer rounds. `'abc'::varchar(2)` → `ab`, silently truncated by the
explicit cast.
:::

:::exercise Design the columns for a bookings table
A small hotel needs a `bookings` table: a booking id (the table may grow large), guest email,
number of guests (1 to 6), nightly rate in euros, check-in and check-out dates, whether
breakfast is included, and the exact moment the booking was made. Write `CREATE TABLE` with
sensible types, insert one booking, and show the number of nights and the total price.

**Solution**

```sql
-- db: empty
CREATE TABLE bookings (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  guest_email text NOT NULL,
  guests      smallint NOT NULL CHECK (guests BETWEEN 1 AND 6),
  nightly_eur numeric(8, 2) NOT NULL,
  check_in    date NOT NULL,
  check_out   date NOT NULL,
  breakfast   boolean NOT NULL DEFAULT false,
  booked_at   timestamptz NOT NULL DEFAULT now()
);
INSERT INTO bookings (guest_email, guests, nightly_eur, check_in, check_out, breakfast)
VALUES ('asha@example.com', 2, 129.50, '2025-07-10', '2025-07-14', true);

SELECT guest_email,
       check_out - check_in                 AS nights,
       (check_out - check_in) * nightly_eur AS total_eur,
       breakfast
FROM bookings;
```
```text
CREATE TABLE

INSERT 0 1

   guest_email    | nights | total_eur | breakfast
------------------+--------+-----------+-----------
 asha@example.com |      4 |    518.00 | t
(1 row)
```

`bigint` identity for a growing table, `smallint` with a CHECK for a small count, exact
`numeric` for money, `date` for calendar days (so `check_out - check_in` gives whole nights),
`boolean` for yes/no and `timestamptz` for the booking moment. `booked_at` isn't shown because
its value changes every run.
:::

:::exercise Find the time-zone bug
A teammate stored event start times in a `timestamp` column. An event at "2025-03-30 09:00"
is shown to users in London and in Tokyo, and both see 09:00. Show, with `timestamptz`, what
each user *should* see if the organiser meant 09:00 London time, and explain the fix.

**Solution**

```sql
SELECT timestamptz '2025-03-30 09:00 Europe/London'
         AT TIME ZONE 'Europe/London' AS london_sees,
       timestamptz '2025-03-30 09:00 Europe/London'
         AT TIME ZONE 'Asia/Tokyo'    AS tokyo_sees;
```
```text
     london_sees     |     tokyo_sees
---------------------+---------------------
 2025-03-30 09:00:00 | 2025-03-30 17:00:00
(1 row)
```

On 30 March 2025 the UK had just switched to summer time (UTC+1), so 09:00 in London was
08:00 UTC and 17:00 in Tokyo. A plain `timestamp` can't know any of this. The fix: change
the column to `timestamptz`, store the moment including its zone, and convert to each
viewer's zone only for display.
:::

:::exercise Investigate the shop's types
You've joined the shop team and want to know exactly which types the `orders` and
`order_items` columns use, including precision. Query the catalog to list table, column, type
and numeric precision/scale.

**Solution**

```sql
SELECT table_name, column_name, data_type, numeric_precision, numeric_scale
FROM information_schema.columns
WHERE table_name IN ('orders', 'order_items')
ORDER BY table_name, ordinal_position;
```
```text
 table_name  | column_name |        data_type         | numeric_precision | numeric_scale
-------------+-------------+--------------------------+-------------------+---------------
 order_items | order_id    | integer                  |                32 |             0
 order_items | product_id  | integer                  |                32 |             0
 order_items | quantity    | integer                  |                32 |             0
 order_items | unit_price  | numeric                  |                10 |             2
 orders      | id          | integer                  |                32 |             0
 orders      | customer_id | integer                  |                32 |             0
 orders      | status      | text                     |                   |
 orders      | ordered_at  | timestamp with time zone |                   |
 orders      | shipped_at  | timestamp with time zone |                   |
(9 rows)
```

The prices are `numeric(10, 2)`, timestamps are `timestamp with time zone` (the long name for
`timestamptz`), and ids are 32-bit `integer` (precision 32 bits). For a real, growing shop
you might argue for `bigint` ids from the start.
:::

:::remember
- Every column has one type; types reject bad data, define behaviour (sorting, arithmetic) and decide storage size.
- smallint, integer, bigint hold whole numbers of 2, 4, 8 bytes; overflow is an error. Use bigint for ids that may grow large.
- numeric is exact (money); real and double precision are fast but approximate floats. Store money as numeric or integer cents.
- Use identity columns (GENERATED ALWAYS AS IDENTITY), not serial; gaps in ids are normal.
- text and varchar(n) perform the same; avoid char(n); explicit casts to varchar(n) truncate silently.
- Store moments as timestamptz (UTC inside, shown in the session time zone); date - date gives days; adding intervals follows the calendar.
- uuid: gen_random_uuid() is v4 random, uuidv7() (PostgreSQL 18+) is time-ordered and index-friendly. jsonb, arrays and enums each have their place.
- Cast with `::` or CAST; bad input fails loudly; avoid casting columns inside WHERE.
:::
