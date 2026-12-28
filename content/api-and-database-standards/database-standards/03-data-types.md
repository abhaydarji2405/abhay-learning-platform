# Data Types

:::goals
- Choose the right type for each kind of data
- Avoid the classic mistakes with money, time and text
- Know when JSON is a good idea
- Compare PostgreSQL, MySQL and SQLite
:::

## The type is the first rule

:::eli10 The shape sorter
A toy box has holes: a round one, a square one, a star. A square block does not go into the round hole. In the same way, a column `date` does not let "next Tuesday" or 31 February in. Nobody has to check it afterwards.
:::

```sql
-- expect: error
SELECT '2026-02-31'::date;
```

```text
ERROR:  date/time field value out of range: "2026-02-31"
```

If you stored it as text, the wrong value would lie in the database for years.

## The table for every day

| Data | Take | Not |
|---|---|---|
| ID | `bigint` identity or `uuid` | `int` for big tables |
| short or long text | `text`, with a `CHECK` for the length | `char(n)` |
| whole number | `integer`, `bigint` | `numeric` |
| money | `numeric(12,2)` or cents in `bigint` | `float`, `money` |
| measurements | `double precision` | |
| moment | `timestamptz` | `timestamp`, text |
| day | `date` | `timestamptz` |
| duration | `interval` or seconds | |
| yes/no | `boolean` | `'Y'`, `0/1` |
| fixed values | `text` + `CHECK`, or `enum`, or an own table | numbers without explanation |
| free structure | `jsonb` | `json`, text |
| IP address | `inet` | text |
| files | path or key of the object store | `bytea` for big files |

## Numbers

```sql
SELECT 0.1::float8 + 0.2::float8 AS float, 0.1::numeric + 0.2::numeric AS exact,
       to_char(2147483647, 'FM9,999,999,999') AS largest_integer;
```

```text
        float        | exact | largest_integer
---------------------+-------+-----------------
 0.30000000000000004 |   0.3 | 2,147,483,647
(1 row)
```

`integer` ends at about 2.1 billion. Tables for events reach this in real life, and then **nothing** can be inserted any more. `bigint` costs four more bytes and is enough for ever.

## Text

In PostgreSQL, `text` and `varchar(n)` are equally fast. `varchar(50)` is a rule that is annoying to change later. Better:

```sql
-- db: empty
-- expect: error
CREATE TABLE people (
  name  text NOT NULL CONSTRAINT people_name_length_check CHECK (length(name) BETWEEN 1 AND 100),
  email text NOT NULL
);
CREATE UNIQUE INDEX people_email_lower_key ON people (lower(email));
INSERT INTO people VALUES ('Ana', 'Ana@example.com');
INSERT INTO people VALUES ('Ana 2', 'ana@example.com');
```

```text
ERROR:  duplicate key value violates unique constraint "people_email_lower_key"
DETAIL:  Key (lower(email))=(ana@example.com) already exists.
```

The unique index on `lower(email)` prevents two accounts that differ only in upper and lower case. Without a limit for the length, somebody will one day store 50 MB in `name`.

In MySQL, `VARCHAR(255)` is normal, and `TEXT` has restrictions (for example with indexes).

## Time

:::eli10 One clock for all
A pilot flies from Tokyo to Paris. If everybody noted their local time, the plane would seem to land before the start. So all pilots use the same clock (UTC). Only on the wall at the airport is the local time shown.
:::

`timestamptz` stores a **moment**. It does *not* store a time zone, but converts to UTC when writing, and to the zone of the session when reading:

```sql
SET TimeZone = 'Europe/Berlin';
SELECT timestamptz '2026-07-01 12:00:00+00' AS moment,
       timestamp   '2026-07-01 12:00:00+00' AS "zone is thrown away";
SELECT timestamptz '2026-07-01 12:00:00+00' AT TIME ZONE 'Asia/Tokyo' AS tokyo;
```

```text
         moment         | zone is thrown away
------------------------+---------------------
 2026-07-01 14:00:00+02 | 2026-07-01 12:00:00
(1 row)

        tokyo
---------------------
 2026-07-01 21:00:00
(1 row)
```

`timestamp` without zone silently ignores the `+00`. That leads to errors of one or two hours, which nobody can explain later. Use it only for "clock on the wall" times, together with a column for the zone:

```sql norun
starts_local timestamp NOT NULL,       -- 2027-06-01 20:00
time_zone    text      NOT NULL        -- 'Europe/Berlin'
```

For **periods**, PostgreSQL has range types (`tstzrange`), which can even forbid overlaps (chapter 7).

## Fixed values

```sql
-- db: empty
CREATE TYPE mood AS ENUM ('sad', 'ok', 'happy');
SELECT 'happy'::mood > 'sad'::mood AS happier;
ALTER TYPE mood ADD VALUE 'excited';
SELECT enum_range(NULL::mood);
```

```text
 happier
---------
 t
(1 row)

       enum_range
------------------------
 {sad,ok,happy,excited}
(1 row)
```

| | Good | Bad |
|---|---|---|
| `text` + `CHECK` | easy to change | text in each row |
| `enum` | small, sorted | removing values is hard |
| own table + foreign key | changeable at run time, with additional data | one more join |

A standard for the start: `text` with `CHECK`. If admins should be able to add values or if there are names and colours for them, take an own table.

## jsonb

Good for data whose form you do not know: settings, answers of other services, attributes of very different products.

```sql
-- db: empty
CREATE TABLE products (id int, name text, attributes jsonb NOT NULL DEFAULT '{}');
INSERT INTO products VALUES
  (1, 'Shirt', '{"size": "M", "color": "red"}'),
  (2, 'Laptop', '{"ram_gb": 32, "color": "grey"}');
CREATE INDEX products_attributes_idx ON products USING gin (attributes);
SELECT name, attributes->>'color' AS color FROM products WHERE attributes @> '{"ram_gb": 32}';
```

```text
  name  | color
--------+-------
 Laptop | grey
(1 row)
```

Bad: putting everything in JSON "to be flexible". You lose types, foreign keys, statistics and simple queries. The rule: whatever you filter, join or need in every row gets a real column.

## The same in other databases

| | PostgreSQL | MySQL 8.4+ | SQLite |
|---|---|---|---|
| Counting ID | `bigint GENERATED ALWAYS AS IDENTITY` | `BIGINT AUTO_INCREMENT` | `INTEGER PRIMARY KEY` |
| Moment | `timestamptz` | `DATETIME(6)` in UTC | text or number |
| Yes/no | `boolean` | `BOOLEAN` (is `TINYINT(1)`) | 0/1 |
| JSON | `jsonb` | `JSON` | text, `jsonb()` |
| UUID | `uuid` | `BINARY(16)` | `BLOB` or text |
| Types are strict | yes | yes, in strict mode | only with `STRICT` tables |

## Practice

:::question Q1. Which type for money?
**Answer:** `numeric(12,2)` or whole cents in `bigint`, plus a column for the currency. Never floating point.
:::

:::question Q2. What does timestamptz store?
**Answer:** A moment in UTC. The original zone is not stored. When reading, it is shown in the zone of the session.
:::

:::question Q3. Why bigint for IDs?
**Answer:** `integer` ends at about 2.1 billion. When it is full, inserting fails, and changing a huge table takes a long time.
:::

:::question Q4. When is jsonb a good choice?
**Answer:** For data with a changing or unknown form that you rarely filter. What you need in every query gets a real column.
:::

:::question Q5. Why not varchar(50) for names?
**Answer:** It brings no speed in PostgreSQL, and there are always longer names. `text` with a named `CHECK` can be changed more easily.
:::

:::exercise Choose the types
For a table `flights`: number of the flight, departure, duration, price, number of free seats, cancelled or not, list of on-board services.

**Solution**

```sql norun
flight_number  text NOT NULL CHECK (flight_number ~ '^[A-Z0-9]{2}[0-9]{1,4}$'),
departs_at     timestamptz NOT NULL,
departure_zone text NOT NULL,                       -- to show the local time
duration_min   integer NOT NULL CHECK (duration_min > 0),
price_cents    bigint NOT NULL, currency char(3) NOT NULL,
free_seats     integer NOT NULL CHECK (free_seats >= 0),
is_cancelled   boolean NOT NULL DEFAULT false,
services       text[] NOT NULL DEFAULT '{}'         -- or an own table, if they are searched
```

`char(3)` is fine here, because currency codes always have exactly three letters.
:::

:::exercise How long will it last?
A table with `integer` IDs gets 3 million rows a day. After how many years is it full?

**Solution**

```sql
SELECT round(2147483647 / 3000000.0 / 365, 1) AS years,
       round(9223372036854775807 / 3000000.0 / 365) AS years_with_bigint;
```

```text
 years | years_with_bigint
-------+-------------------
   2.0 |        8423170810
(1 row)
```

Two years pass faster than you think.
:::

:::remember
- The type is the first and cheapest check.
- Money: `numeric` or cents. Moment: `timestamptz`. Day: `date`. IDs: `bigint` or `uuid`.
- `text` + `CHECK` instead of `varchar(n)`.
- Fixed values: `CHECK`, enum or own table.
- `jsonb` for the unknown, columns for the known.
:::
