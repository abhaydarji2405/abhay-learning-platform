# PostgreSQL Data Types in Depth

:::goals
- Use arrays with their operators and functions, and decide when a junction table is the better choice
- Create and evolve enums, and compare them with lookup tables and CHECK constraints
- Build reusable rules with domains and group fields with composite types
- Model periods with range and multirange types and block overlapping bookings with exclusion constraints
- Choose between stored and virtual generated columns (PostgreSQL 18)
- Use citext, inet/cidr, bytea and uuid correctly, and explain how uuid v4 and v7 differ inside
:::

Volume 1 covered the everyday types: integers, numeric, text, booleans, dates and timestamps.
Volume 2 covered jsonb. PostgreSQL has far more. Its type system is one of the main reasons
people choose it: you can make the database itself understand "a time period", "an IP
network" or "an email address that ignores case", and then let constraints and indexes work
on those ideas directly.

This chapter tours the types an expert reaches for, how they are stored, and the traps.

## Arrays

:::eli10 A pencil case inside one desk
Normally each desk in a classroom (a row) holds one thing per drawer (a column). An array is
a pencil case in one drawer: one drawer, many pencils. Handy for a few small things that
belong together. But if you need to ask "which desks have a red pencil?" all the time, a
separate shelf with one pencil per slot (a separate table) is easier to search and keep tidy.
:::

Any type can be made into an array by adding `[]`: `text[]`, `int[]`, `date[]`. Array
indexes start at **1**, not 0 like JavaScript.

```sql
-- db: empty
CREATE TABLE posts (
  id    int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title text NOT NULL,
  tags  text[] NOT NULL DEFAULT '{}'
);
INSERT INTO posts (title, tags) VALUES
  ('Intro to SQL',       ARRAY['sql', 'beginner']),
  ('Window functions',   '{sql,advanced,analytics}'),
  ('React and Postgres', ARRAY['react', 'sql', 'fullstack']),
  ('CSS grid',           '{css}');

SELECT title, tags[1] AS first_tag, cardinality(tags) AS n_tags
FROM posts ORDER BY id;
```

```text
CREATE TABLE

INSERT 0 4

       title        | first_tag | n_tags
--------------------+-----------+--------
 Intro to SQL       | sql       |      2
 Window functions   | sql       |      3
 React and Postgres | react     |      3
 CSS grid           | css       |      1
(4 rows)
```

Both literal styles work: the `ARRAY[...]` constructor (easiest to read in code) and the
string form `'{a,b,c}'`. `cardinality()` counts all elements; `array_length(arr, 1)` counts
the first dimension and returns NULL (not 0) for an empty array, a classic trap.

### Searching arrays

The operators you need most:

| Operator / function | Meaning | Example |
|---|---|---|
| `= ANY(arr)` | value equals some element | `'sql' = ANY(tags)` |
| `@>` | contains all of | `tags @> ARRAY['sql','advanced']` |
| `<@` | is contained by | `tags <@ ARRAY['sql','css','react']` |
| `&&` | overlaps (has any in common) | `tags && ARRAY['css','react']` |
| `\|\|` | concatenate | `tags \|\| 'new'` |
| `unnest(arr)` | one row per element | `SELECT unnest(tags)` |
| `array_agg(x)` | rows into an array | `array_agg(title ORDER BY id)` |

```sql
-- db: empty
CREATE TABLE posts (id int, title text, tags text[]);
INSERT INTO posts VALUES
  (1, 'Intro to SQL', '{sql,beginner}'),
  (2, 'Window functions', '{sql,advanced,analytics}'),
  (3, 'React and Postgres', '{react,sql,fullstack}'),
  (4, 'CSS grid', '{css}');

SELECT title FROM posts WHERE tags @> ARRAY['sql', 'advanced'];
SELECT title FROM posts WHERE tags && ARRAY['css', 'react'] ORDER BY id;

SELECT tag, count(*) AS posts
FROM posts, unnest(tags) AS tag
GROUP BY tag ORDER BY posts DESC, tag LIMIT 3;
```

```text
CREATE TABLE

INSERT 0 4

      title
------------------
 Window functions
(1 row)

       title
--------------------
 React and Postgres
 CSS grid
(2 rows)

    tag    | posts
-----------+-------
 sql       |     3
 advanced  |     1
 analytics |     1
(3 rows)
```

`@>` and `&&` can use a **GIN index** (Chapter 4). `= ANY(tags)` cannot use a GIN index on
`tags`; write `tags @> ARRAY['sql']` instead when the table is large.

:::concept How arrays are stored
An array value is one variable-length datum: a header (number of dimensions, element type,
optional null bitmap) followed by the elements packed together. Large arrays are TOASTed like
any big value (Chapter 1). The consequence: **changing one element rewrites the whole array**
(and the whole row, because of MVCC). Appending to a 10,000-element array 10,000 times writes
50 million elements in total. Arrays are great for small, mostly-read lists; they are a
poor fit for lists that grow without bound.
:::

:::warning When not to use arrays
Use a junction table instead of an array when you need any of these:
- **Foreign keys**: `int[]` of product IDs cannot reference `products`. Deleted products
  leave dangling IDs.
- **Attributes per element**: "tag added on" or "quantity" need their own columns.
- **Frequent edits to single elements**, or unbounded growth.
- **Queries from the other side** ("all posts with tag X, sorted by tag popularity") at scale.
Volume 2 (normalization) explains why. Arrays shine for small fixed lists: a few tags,
phone numbers, feature flags, and as a *working* type inside queries (`array_agg`, `ANY`).
:::

:::tip Arrays as parameters from JavaScript
node-postgres turns a JavaScript array into a PostgreSQL array, so the safe way to filter by
a list is `WHERE id = ANY($1)` with `[3, 7, 9]` as the parameter. It is one parameter, no
matter how long the list, which also keeps prepared-statement plans reusable. Building
`IN (3, 7, 9)` strings by hand risks SQL injection (Volume 4).
:::

## Enums

:::eli10 A multiple-choice question
An enum is a multiple-choice question with fixed answers: "small, medium, large". Nobody can
write "huge" or "smal" by mistake. And the answers have a built-in order, so "small" comes
before "large" even though "l" comes before "s" in the alphabet.
:::

```sql
-- db: empty
CREATE TYPE shirt_size AS ENUM ('small', 'medium', 'large');
CREATE TABLE shirts (id int, size shirt_size NOT NULL);
INSERT INTO shirts VALUES (1, 'large'), (2, 'small'), (3, 'medium');

SELECT id, size FROM shirts ORDER BY size;
SELECT enum_range(NULL::shirt_size) AS all_values;
SELECT count(*) FROM shirts WHERE size > 'small';
```

```text
CREATE TYPE

CREATE TABLE

INSERT 0 3

 id |  size
----+--------
  2 | small
  3 | medium
  1 | large
(3 rows)

      all_values
----------------------
 {small,medium,large}
(1 row)

 count
-------
     2
(1 row)
```

Enums sort by **declaration order**, not alphabetically, and comparisons like `> 'small'`
follow that order. Each value is stored in **4 bytes** (an OID pointing into `pg_enum`),
no matter how long its label is. A wrong value is rejected:

```sql
-- db: empty
-- expect: error
CREATE TYPE shirt_size AS ENUM ('small', 'medium', 'large');
SELECT 'huge'::shirt_size;
```

```text
CREATE TYPE

ERROR:  invalid input value for enum shirt_size: "huge"
```

### Changing an enum

- **Add a value**: `ALTER TYPE shirt_size ADD VALUE 'xlarge' AFTER 'large';` Cheap: no table
  rewrite. Since PostgreSQL 12 it can run inside a transaction block, but the new value cannot
  be *used* until that transaction commits.
- **Rename a value**: `ALTER TYPE shirt_size RENAME VALUE 'medium' TO 'regular';`
  (PostgreSQL 10+). Instant.
- **Remove or reorder a value**: not supported. You must create a new type, convert the
  column (`ALTER COLUMN … TYPE new_type USING size::text::new_type`, which rewrites the table
  and locks it), then drop the old type.

```sql
-- db: empty
-- expect: error
CREATE TYPE shirt_size AS ENUM ('small', 'medium', 'large');
BEGIN;
ALTER TYPE shirt_size ADD VALUE 'xlarge' AFTER 'large';
SELECT 'xlarge'::shirt_size;
ROLLBACK;
```

```text
CREATE TYPE

BEGIN

ALTER TYPE

ERROR:  unsafe use of new value "xlarge" of enum type shirt_size
HINT:  New enum values must be committed before they can be used.

ROLLBACK
```

### Enum vs lookup table vs CHECK

| | Enum | CHECK (status IN (…)) | Lookup table + FK |
|---|---|---|---|
| Storage | 4 bytes | the text itself | an integer or text key |
| Custom order | yes, built in | no | add a `sort_order` column |
| Add a value | `ALTER TYPE` (DDL) | change constraint (DDL) | `INSERT` (data) |
| Remove a value | painful | easy | easy (`DELETE`, FK protects) |
| Extra data per value (label, colour) | no | no | yes |

:::tip A rule of thumb
Use an enum for small, **stable** sets that are part of the program's logic (order status,
day of week). Use a CHECK constraint on text when you want it simple and easy to change. Use
a lookup table when non-developers manage the values or each value needs extra data. ORMs
and migration tools handle all three, but enum changes are the most likely to surprise you
in a migration (Volume 4).
:::

## Domains

:::eli10 A type with house rules
A domain is like saying "a *school grade* is a number, but only from 1 to 12". You write the
rule once, give it a name, and every column that uses the name follows the rule
automatically. Change the rule in one place and every column gets it.
:::

A **domain** is an existing type plus constraints (CHECK, NOT NULL, DEFAULT):

```sql
-- db: empty
CREATE DOMAIN email AS text
  CHECK (VALUE ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$');
CREATE DOMAIN positive_price AS numeric(10,2)
  CHECK (VALUE > 0);

CREATE TABLE sellers (id int, contact email NOT NULL);
CREATE TABLE listings (id int, seller_id int, price positive_price NOT NULL);

INSERT INTO sellers VALUES (1, 'ana@example.com');
INSERT INTO listings VALUES (1, 1, 19.99);
SELECT s.contact, l.price FROM sellers s JOIN listings l ON l.seller_id = s.id;
```

```text
CREATE DOMAIN

CREATE DOMAIN

CREATE TABLE

CREATE TABLE

INSERT 0 1

INSERT 0 1

     contact     | price
-----------------+-------
 ana@example.com | 19.99
(1 row)
```

Now try bad data:

```sql
-- db: empty
-- expect: error
CREATE DOMAIN email AS text CHECK (VALUE ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$');
CREATE TABLE sellers (id int, contact email NOT NULL);
INSERT INTO sellers VALUES (2, 'not-an-email');
```

```text
CREATE DOMAIN

CREATE TABLE

ERROR:  value for domain email violates check constraint "email_check"
```

:::concept Domains under the hood
A domain is a row in `pg_type` with `typtype = 'd'` that points to its base type. Values are
stored exactly like the base type (no extra bytes). The check runs whenever a value is cast
to the domain: on INSERT, UPDATE, function arguments and casts. To change a rule on a
populated database: `ALTER DOMAIN email ADD CONSTRAINT … NOT VALID` (new data only), then
`ALTER DOMAIN email VALIDATE CONSTRAINT …` to check old rows. Two cautions: put `NOT NULL`
on the column, not the domain (a domain's NOT NULL is not enforced in some cases, such as
outer joins producing NULLs); and keep the regex simple, because real email validation
belongs in the app (send a confirmation email).
:::

## Composite types

:::eli10 A labelled lunch box
A composite type is a lunch box with labelled compartments: sandwich, fruit, drink. You can
pass the whole box around as one thing, or open one compartment.
:::

A **composite type** is a named list of fields, like a TypeScript object type. Every table
also automatically has a composite type with the same name as the table (its row type).

```sql
-- db: empty
CREATE TYPE address AS (street text, city text, postcode text);

CREATE TABLE warehouses (id int, name text, location address);
INSERT INTO warehouses VALUES
  (1, 'North hub', ROW('1 Long Road', 'Leeds', 'LS1 4AB')),
  (2, 'South hub', ('22 Quay St', 'Bristol', 'BS1 5TT'));

SELECT name, (location).city, (location).postcode FROM warehouses ORDER BY id;
SELECT (w.location).* FROM warehouses w WHERE w.id = 2;
```

```text
CREATE TYPE

CREATE TABLE

INSERT 0 2

   name    |  city   | postcode
-----------+---------+----------
 North hub | Leeds   | LS1 4AB
 South hub | Bristol | BS1 5TT
(2 rows)

   street   |  city   | postcode
------------+---------+----------
 22 Quay St | Bristol | BS1 5TT
(1 row)
```

Note the parentheses in `(location).city`: without them PostgreSQL would think `location` is
a table name. `(location).*` expands every field into its own column.

The row type of a table is useful in PL/pgSQL (`DECLARE p products;`) and for returning
whole rows from functions:

```sql
SELECT p FROM products p WHERE p.id = 1;
SELECT (p).name, (p).price FROM (SELECT p FROM products p WHERE id = 1) AS t;
```

```text
                      p
---------------------------------------------
 (1,"Laptop Pro 14",4,1499.00,12,2024-01-10)
(1 row)

     name      |  price
---------------+---------
 Laptop Pro 14 | 1499.00
(1 row)
```

:::warning Composite columns are rarely worth it in tables
Columns of a composite type are hard to index (you index an expression such as
`((location).city)`), cannot have foreign keys on their fields, and are awkward for ORMs.
For addresses, plain columns or a separate `addresses` table are usually better. Composite
types shine as **function return types** and inside PL/pgSQL.
:::

## Range types

:::eli10 A bar on a calendar
A booking is not one moment; it is a bar on a calendar from "check-in" to "check-out". A
range type stores the whole bar as one value. Then you can ask easy questions: "does this
bar cover Tuesday?", "do these two bars overlap?", "what is the gap between them?"
:::

A **range** has a lower bound and an upper bound, each **inclusive** `[ ]` or **exclusive**
`( )`. Built-in range types:

| Type | Of | Example |
|---|---|---|
| `int4range`, `int8range` | integer, bigint | `'[1,10)'` |
| `numrange` | numeric | `'[1.5,2.5]'` |
| `daterange` | date | `'[2026-01-01,2026-02-01)'` |
| `tsrange`, `tstzrange` | timestamp, timestamptz | `'[2026-01-10 09:00+00,2026-01-10 10:00+00)'` |

Discrete ranges (integers, dates) are stored in a **canonical form** `[lower, upper)`:

```sql
-- db: empty
SELECT '[1,5]'::int4range AS a, '(1,5)'::int4range AS b,
       daterange('2026-03-01', '2026-03-31', '[]') AS march;
```

```text
   a   |   b   |          march
-------+-------+-------------------------
 [1,6) | [2,5) | [2026-03-01,2026-04-01)
(1 row)
```

`[1,5]` and `[1,6)` are the same set of integers, so PostgreSQL stores the second form. The
**half-open** `[start, end)` convention is the one to use for time: a booking from 09:00 to
10:00 and another from 10:00 to 11:00 touch but do not overlap.

### Range operators

| Operator | Meaning |
|---|---|
| `@>` | range contains a value or range |
| `&&` | overlaps |
| `-\|-` | adjacent (touch without overlapping) |
| `<<`, `>>` | strictly left of, strictly right of |
| `*`, `+`, `-` | intersection, union, difference |
| `lower()`, `upper()`, `isempty()`, `upper_inf()` | parts of a range |

```sql
-- db: empty
CREATE TABLE stays (guest text, nights daterange);
INSERT INTO stays VALUES
  ('Ana',  '[2026-07-01,2026-07-05)'),
  ('Ben',  '[2026-07-05,2026-07-08)'),
  ('Chen', '[2026-07-03,2026-07-10)');

SELECT guest FROM stays WHERE nights @> date '2026-07-04' ORDER BY guest;

SELECT a.guest, b.guest AS clashes_with, a.nights * b.nights AS shared_nights
FROM stays a JOIN stays b ON a.guest < b.guest AND a.nights && b.nights
ORDER BY 1, 2;

SELECT upper(nights) - lower(nights) AS length_in_nights, guest
FROM stays ORDER BY guest;
```

```text
CREATE TABLE

INSERT 0 3

 guest
-------
 Ana
 Chen
(2 rows)

 guest | clashes_with |      shared_nights
-------+--------------+-------------------------
 Ana   | Chen         | [2026-07-03,2026-07-05)
 Ben   | Chen         | [2026-07-05,2026-07-08)
(2 rows)

 length_in_nights | guest
------------------+-------
                4 | Ana
                3 | Ben
                7 | Chen
(3 rows)
```

Ana and Ben do **not** clash: Ana leaves on the 5th and Ben arrives on the 5th. With
half-open ranges this just works.

### Multiranges

PostgreSQL 14 added **multiranges**: a sorted set of non-overlapping ranges, such as "the
days this room is busy". `range_agg` merges ranges into one:

```sql
-- db: empty
SELECT range_agg(r) AS busy
FROM (VALUES (int4range(1, 5)), (int4range(3, 8)), (int4range(10, 12))) AS v(r);

SELECT datemultirange(daterange('2026-07-01', '2026-07-31'))
       - datemultirange(daterange('2026-07-10', '2026-07-15')) AS free_days;
```

```text
      busy
-----------------
 {[1,8),[10,12)}
(1 row)

                     free_days
---------------------------------------------------
 {[2026-07-01,2026-07-10),[2026-07-15,2026-07-31)}
(1 row)
```

### Exclusion constraints: no double booking

A UNIQUE constraint says "no two rows are *equal*". An **exclusion constraint** generalises
it: "no two rows may satisfy this operator together". With `&&` it means "no two rows
overlap". To combine equality on a plain column (`room`) with range overlap in one index you
need the `btree_gist` extension (Chapter 4 explains GiST):

```sql
-- db: empty
-- expect: error
CREATE EXTENSION btree_gist;

CREATE TABLE bookings (
  id     int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  room   text NOT NULL,
  during tstzrange NOT NULL,
  EXCLUDE USING gist (room WITH =, during WITH &&)
);

INSERT INTO bookings (room, during) VALUES
  ('Blue', '[2026-01-10 09:00+00, 2026-01-10 10:00+00)'),
  ('Blue', '[2026-01-10 10:00+00, 2026-01-10 11:00+00)'),
  ('Red',  '[2026-01-10 09:30+00, 2026-01-10 10:30+00)');

INSERT INTO bookings (room, during) VALUES
  ('Blue', '[2026-01-10 09:30+00, 2026-01-10 10:30+00)');

SELECT room, during FROM bookings ORDER BY room, during;
```

```text
CREATE EXTENSION

CREATE TABLE

INSERT 0 3

ERROR:  conflicting key value violates exclusion constraint "bookings_room_during_excl"
DETAIL:  Key (room, during)=(Blue, ["2026-01-10 09:30:00+00","2026-01-10 10:30:00+00")) conflicts with existing key (room, during)=(Blue, ["2026-01-10 09:00:00+00","2026-01-10 10:00:00+00")).

 room |                       during
------+-----------------------------------------------------
 Blue | ["2026-01-10 09:00:00+00","2026-01-10 10:00:00+00")
 Blue | ["2026-01-10 10:00:00+00","2026-01-10 11:00:00+00")
 Red  | ["2026-01-10 09:30:00+00","2026-01-10 10:30:00+00")
(3 rows)
```

The database itself now guarantees no overlapping bookings, even with many app servers
inserting at the same moment. Application-level checks ("SELECT for overlaps, then INSERT")
cannot guarantee that without extra locking (Chapters 6 and 7 show why).

:::note PostgreSQL 18: temporal keys with WITHOUT OVERLAPS
PostgreSQL 18 adds SQL-standard **temporal constraints**. `PRIMARY KEY (room, during
WITHOUT OVERLAPS)` or `UNIQUE (…, … WITHOUT OVERLAPS)` creates the same kind of GiST
exclusion constraint for you, and foreign keys can use `PERIOD` to require that a child
row's period is covered by the parent's periods. It still needs `btree_gist` for the
non-range columns.
:::

```sql
-- db: empty
-- expect: error
CREATE EXTENSION btree_gist;
CREATE TABLE room_rates (
  room   text,
  valid  daterange,
  price  numeric(8,2) NOT NULL,
  PRIMARY KEY (room, valid WITHOUT OVERLAPS)
);
INSERT INTO room_rates VALUES ('Blue', '[2026-01-01,2026-04-01)', 120);
INSERT INTO room_rates VALUES ('Blue', '[2026-03-15,2026-06-01)', 140);
```

```text
CREATE EXTENSION

CREATE TABLE

INSERT 0 1

ERROR:  conflicting key value violates exclusion constraint "room_rates_pkey"
DETAIL:  Key (room, valid)=(Blue, [2026-03-15,2026-06-01)) conflicts with existing key (room, valid)=(Blue, [2026-01-01,2026-04-01)).
```

## Generated columns

:::eli10 A calculator column
A generated column is a column the database fills in by itself from other columns, like a
spreadsheet cell with a formula. You never write to it. It is always correct.
:::

A **generated column** is computed from other columns of the same row. There are two kinds:

- **STORED** (PostgreSQL 12+): computed on INSERT/UPDATE and written to disk like a normal
  column. Costs space, free to read, **can be indexed**.
- **VIRTUAL** (PostgreSQL 18+): computed when you read it, takes no space. In PostgreSQL 18
  it is the **default** if you write neither keyword. It cannot be indexed (index the
  expression itself instead).

```sql
-- db: empty
CREATE TABLE line_items (
  id         int GENERATED ALWAYS AS IDENTITY,
  qty        int NOT NULL,
  unit_price numeric(10,2) NOT NULL,
  total      numeric(12,2) GENERATED ALWAYS AS (qty * unit_price) STORED,
  total_vat  numeric(12,2) GENERATED ALWAYS AS (round(qty * unit_price * 1.2, 2)) VIRTUAL
);
INSERT INTO line_items (qty, unit_price) VALUES (3, 9.99), (1, 120.00);
UPDATE line_items SET qty = 2 WHERE id = 2;
SELECT * FROM line_items ORDER BY id;
```

```text
CREATE TABLE

INSERT 0 2

UPDATE 1

 id | qty | unit_price | total  | total_vat
----+-----+------------+--------+-----------
  1 |   3 |       9.99 |  29.97 |     35.96
  2 |   2 |     120.00 | 240.00 |    288.00
(2 rows)
```

Writing to a generated column is an error:

```sql
-- db: empty
-- expect: error
CREATE TABLE t (a int, b int GENERATED ALWAYS AS (a * 2) STORED);
INSERT INTO t (a, b) VALUES (1, 5);
```

```text
CREATE TABLE

ERROR:  cannot insert a non-DEFAULT value into column "b"
DETAIL:  Column "b" is a generated column.
```

:::concept Rules for generation expressions
The expression may only use columns of the same row and **immutable** functions: same input,
same output, forever. So `now()`, `random()`, subqueries and other tables are not allowed,
and neither is `age(birth_date)` (it depends on today). A generated column cannot reference
another generated column. `text || int` is a trap: casting some types to text depends on
settings (DateStyle, TimeZone), so `to_char(ts, …)` on a timestamptz is not immutable.
Typical good uses: totals, normalised search keys (`lower(email)`), a `tsvector` for full-text
search (Chapter 9), extracting a field from jsonb for indexing.
:::

:::tip Stored or virtual?
Choose **stored** when the value is read often, expensive to compute, or must be indexed.
Choose **virtual** when it is cheap and you want zero storage and no rewrite cost on
updates. Adding a stored generated column to a big table rewrites the table; adding a
virtual one is instant.
:::

## citext: case-insensitive text

:::eli10 Names that ignore capitals
To a person, "Ana@Example.com" and "ana@example.com" are the same email. To the plain `text`
type they are different strings. `citext` is text that ignores upper and lower case when
comparing.
:::

The `citext` extension adds a type that compares case-insensitively everywhere: `=`, UNIQUE,
ORDER BY, LIKE.

```sql
-- db: empty
-- expect: error
CREATE EXTENSION citext;
CREATE TABLE accounts (id int, email citext UNIQUE);
INSERT INTO accounts VALUES (1, 'Ana@Example.com');
SELECT id FROM accounts WHERE email = 'ana@example.COM';
INSERT INTO accounts VALUES (2, 'ANA@EXAMPLE.COM');
```

```text
CREATE EXTENSION

CREATE TABLE

INSERT 0 1

 id
----
  1
(1 row)

ERROR:  duplicate key value violates unique constraint "accounts_email_key"
DETAIL:  Key (email)=(ANA@EXAMPLE.COM) already exists.
```

Alternatives you will see:

- A **unique index on an expression**: `CREATE UNIQUE INDEX ON accounts (lower(email));` and
  always query with `WHERE lower(email) = lower($1)`. No extension, but every query must
  remember `lower()` or it cannot use the index (Chapter 3).
- A **nondeterministic ICU collation** (PostgreSQL 12+):
  `CREATE COLLATION ci (provider = icu, locale = 'und-u-ks-level2', deterministic = false);`
  then `email text COLLATE ci`. This is the modern standard approach and also handles
  accents if you want, but `LIKE` on nondeterministic collations only works from PostgreSQL
  18.

## Network types

:::eli10 Addresses that know their street
An IP address stored as plain text is just letters. Stored as `inet`, PostgreSQL knows it is
an address: it can tell whether it belongs to a network ("is this house on that street?"),
sort addresses in the right order, and store them in fewer bytes.
:::

| Type | Holds | Example |
|---|---|---|
| `inet` | a host address, optionally with its netmask (IPv4 or IPv6) | `'192.168.1.17/24'` |
| `cidr` | a network (host bits must be zero) | `'10.0.0.0/8'` |
| `macaddr`, `macaddr8` | hardware addresses | `'08:00:2b:01:02:03'` |

```sql
-- db: empty
CREATE TABLE blocked_networks (net cidr PRIMARY KEY, reason text);
INSERT INTO blocked_networks VALUES
  ('203.0.113.0/24', 'abuse'), ('198.51.100.0/25', 'spam');

SELECT ip, b.reason
FROM (VALUES ('203.0.113.77'::inet), ('198.51.100.200'), ('192.0.2.1')) AS v(ip)
LEFT JOIN blocked_networks b ON b.net >>= v.ip
ORDER BY ip;

SELECT host('192.168.1.17/24'::inet) AS host, network('192.168.1.17/24'::inet) AS net,
       masklen('192.168.1.17/24'::inet) AS bits, family('::1'::inet) AS ip_version;
```

```text
CREATE TABLE

INSERT 0 2

       ip       | reason
----------------+--------
 192.0.2.1      |
 198.51.100.200 |
 203.0.113.77   | abuse
(3 rows)

     host     |      net       | bits | ip_version
--------------+----------------+------+------------
 192.168.1.17 | 192.168.1.0/24 |   24 |          6
(1 row)
```

`>>=` means "contains or equals". `198.51.100.200` is outside the `/25` (which ends at
`.127`), so it is not blocked. A GiST index with the `inet_ops` operator class makes these
containment lookups fast on large lists.

## bytea: raw bytes

**bytea** stores binary data (bytes, not characters). PostgreSQL shows it in **hex format**
(`\x…`). It is right for small binary values: hashes, encryption keys, signatures, small
thumbnails.

```sql
-- db: empty
SELECT sha256('hello'::bytea) AS digest;
SELECT '\xDEADBEEF'::bytea AS raw, length('\xDEADBEEF'::bytea) AS bytes,
       encode('hi'::bytea, 'base64') AS b64, decode('aGk=', 'base64') AS back;
```

```text
                               digest
--------------------------------------------------------------------
 \x2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824
(1 row)

    raw     | bytes | b64  |  back
------------+-------+------+--------
 \xdeadbeef |     4 | aGk= | \x6869
(1 row)
```

:::warning Do not store big files in the database
A bytea can hold up to 1 GB, but storing user uploads (images, PDFs, video) in table rows
bloats backups, replication and the buffer cache, and every read goes through your database
connection. Store files in object storage (S3, R2, GCS) and keep the **key, size, content
type and a checksum** in a table. Use bytea for small values only (roughly under 1 MB).
:::

## uuid inside out

:::eli10 A name nobody else has
A UUID is a 128-bit "name" so random (or so well built) that two computers on opposite sides
of the world can each invent one and never clash. Version 4 is pure dice rolls. Version 7
starts with the current time, so new names sort after old names, like tickets from a
numbered roll.
:::

A **uuid** is 16 bytes. Stored as `uuid` it takes 16 bytes; stored as `text` it takes 37
(36 characters plus a length byte) and compares more slowly:

```sql
-- db: empty
SELECT pg_column_size(gen_random_uuid())       AS as_uuid,
       pg_column_size(gen_random_uuid()::text) AS as_text,
       uuid_extract_version(gen_random_uuid()) AS v4,
       uuid_extract_version(uuidv7())          AS v7;
```

```text
 as_uuid | as_text | v4 | v7
---------+---------+----+----
      16 |      40 |  4 |  7
(1 row)
```

(`pg_column_size` of a text *value* includes a 4-byte header; inside a table row short
strings use a 1-byte header, so 37 bytes.)

The layout of the two versions you will use:

```text
UUID v4:  xxxxxxxx-xxxx-4xxx-Nxxx-xxxxxxxxxxxx    122 random bits
UUID v7:  tttttttt-tttt-7xxx-Nxxx-xxxxxxxxxxxx    48-bit Unix time in ms, then random bits
          "4"/"7" = version nibble, N = variant (8, 9, a or b)
```

`gen_random_uuid()` (built in since PostgreSQL 13) makes v4. PostgreSQL 18 adds
`uuidv7()` (and `uuidv4()` as an alias), plus `uuid_extract_timestamp()` to read the time
back out of a v7:

```sql
-- db: empty
SELECT uuid_extract_timestamp('019b3a5e-7c40-7a3c-8b1e-2f6d9c0a4e11'::uuid) AS created;
```

```text
          created
----------------------------
 2025-12-20 06:07:09.376+00
(1 row)
```

:::concept Why v7 is kinder to indexes
A B-tree index keeps keys sorted (Chapter 3). Random v4 values land on random leaf pages, so
inserting into a big table touches pages all over the index: more pages in cache, more page
splits, more WAL from full-page writes. v7 values increase over time, so inserts go to the
right-most leaf page, like an identity column. On large tables this difference is large.
The trade-off: a v7 reveals its creation time, so do not use it where that leaks
information. Volume 2 compared ids in depth.
:::

## Choosing types: a quick checklist

| You need | Use | Avoid |
|---|---|---|
| A small fixed list of labels in code | enum or CHECK | free text |
| A list of related values with no FK or per-item data | array | comma-separated text |
| A reusable validation rule | domain | copy-pasted CHECKs |
| A time period, version validity, age band | range type | two columns without a constraint |
| "No two overlap" | exclusion constraint / WITHOUT OVERLAPS | app-side checks |
| A derived value | generated column | triggers that copy data |
| Case-insensitive identifiers | citext or ICU collation | `lower()` sprinkled everywhere |
| IP addresses and networks | inet / cidr | text |
| Small binary data | bytea | base64 text |
| Distributed or public ids | uuid (v7 for new tables) | uuid as text |

## Practice

:::question Q1. What does this return? `SELECT array_length('{}'::int[], 1), cardinality('{}'::int[])`
**Answer:** `NULL` and `0`. `array_length` returns NULL for an empty array (there is no
first dimension), while `cardinality` returns 0. Code like `WHERE array_length(tags, 1) = 0`
never matches; use `cardinality(tags) = 0` or `tags = '{}'`.
:::

:::question Q2. You want to delete the value 'archived' from an enum used by a 50-million-row table. What are your options?
**Answer:** PostgreSQL cannot drop an enum value. You can (a) create a new enum without the
value, update any rows that use 'archived', and `ALTER COLUMN … TYPE new_enum USING
col::text::new_enum` (a full table rewrite under an ACCESS EXCLUSIVE lock, so plan
downtime or use an expand/contract migration from Volume 4), or (b) leave the value in the
type and forbid it with a CHECK constraint. Many teams switch such columns to text + CHECK
or a lookup table to avoid this in the future.
:::

:::question Q3. Do the ranges `[2026-07-01,2026-07-05)` and `[2026-07-05,2026-07-08)` overlap? Are they adjacent?
**Answer:** They do not overlap (`&&` is false), because the first excludes July 5th. They
are adjacent (`-|-` is true): together they cover a continuous span with no gap. This is why
half-open ranges are the standard for bookings and validity periods.
:::

:::question Q4. Why can't a generated column use `now()` or `age(birth_date)`?
**Answer:** Generation expressions must be immutable: the stored value must stay correct
forever without being recomputed. `now()` changes every transaction, and `age()` depends on
the current date. Compute such values at query time (in a view or the SELECT) instead.
:::

:::question Q5. A UNIQUE constraint and an exclusion constraint `EXCLUDE (code WITH =)` both prevent duplicate codes. What can only the exclusion constraint do?
**Answer:** Use operators other than equality, for example `&&` for overlapping ranges or
`&&` on geometric shapes, and mix them (`room WITH =, during WITH &&`). Exclusion constraints
need an index type that supports the operators (GiST or SP-GiST for overlap). A plain
UNIQUE on a B-tree is faster for simple equality and can be a foreign key target.
:::

:::question Q6. What is stored on disk for a value of an enum type with the label 'awaiting_customer_confirmation'?
**Answer:** 4 bytes: the OID of the enum value in `pg_enum`. The label is stored once in the
catalog. That makes enums compact compared with repeating long text labels.
:::

:::question Q7. Your teammate stores UUIDs in a `varchar(36)` column. What are the costs?
**Answer:** About 37 bytes per value instead of 16 (more than double, in the table and in
every index), slower comparisons (text collation rules instead of 16-byte memcmp), no
validation (any 36 characters fit), and case problems (`'ABC…'` vs `'abc…'` are different
strings). Convert to `uuid` with `ALTER COLUMN id TYPE uuid USING id::uuid`.
:::

:::exercise Meeting rooms without double booking
The office manager keeps getting double-booked rooms. Design a `room_bookings` table where
the **database** refuses any booking that overlaps another booking of the same room, while
back-to-back bookings (one ends at 10:00, the next starts at 10:00) are allowed. Then write
a query that lists the free time for room "Blue" on 2026-01-10 between 08:00 and 18:00.

**Solution**

```sql
-- db: empty
CREATE EXTENSION btree_gist;
CREATE TABLE room_bookings (
  id     int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  room   text NOT NULL,
  during tstzrange NOT NULL CHECK (NOT isempty(during)),
  EXCLUDE USING gist (room WITH =, during WITH &&)
);
INSERT INTO room_bookings (room, during) VALUES
  ('Blue', '[2026-01-10 09:00+00, 2026-01-10 10:00+00)'),
  ('Blue', '[2026-01-10 10:00+00, 2026-01-10 11:30+00)'),
  ('Blue', '[2026-01-10 14:00+00, 2026-01-10 15:00+00)');

SELECT unnest(
  tstzmultirange(tstzrange('2026-01-10 08:00+00', '2026-01-10 18:00+00'))
  - range_agg(during)
) AS free
FROM room_bookings
WHERE room = 'Blue';
```

```text
CREATE EXTENSION

CREATE TABLE

INSERT 0 3

                        free
-----------------------------------------------------
 ["2026-01-10 08:00:00+00","2026-01-10 09:00:00+00")
 ["2026-01-10 11:30:00+00","2026-01-10 14:00:00+00")
 ["2026-01-10 15:00:00+00","2026-01-10 18:00:00+00")
(3 rows)
```

The exclusion constraint makes overlaps impossible no matter how many app servers insert at
once. The free-time query subtracts the multirange of bookings from the working day, and
`unnest` turns the resulting multirange into one row per free slot. Note how the two
back-to-back morning bookings merged into one busy block.
:::

:::exercise A validated, case-insensitive signup table
The product team wants signups where an email can be registered only once regardless of
case, the country code is always two upper-case letters, and a display handle is derived
automatically as the part of the email before `@`. Build it with a domain, citext and a
generated column, and show that `Bob@Mail.com` cannot sign up after `bob@mail.com`.

**Solution**

```sql
-- db: empty
-- expect: error
CREATE EXTENSION citext;
CREATE DOMAIN country_code AS text CHECK (VALUE ~ '^[A-Z]{2}$');

CREATE TABLE signups (
  id      int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email   citext NOT NULL UNIQUE,
  country country_code NOT NULL,
  handle  text GENERATED ALWAYS AS (split_part(email::text, '@', 1)) STORED
);

INSERT INTO signups (email, country) VALUES ('bob@mail.com', 'GB');
SELECT id, email, country, handle FROM signups;
INSERT INTO signups (email, country) VALUES ('Bob@Mail.com', 'GB');
INSERT INTO signups (email, country) VALUES ('amy@mail.com', 'gb');
```

```text
CREATE EXTENSION

CREATE DOMAIN

CREATE TABLE

INSERT 0 1

 id |    email     | country | handle
----+--------------+---------+--------
  1 | bob@mail.com | GB      | bob
(1 row)

ERROR:  duplicate key value violates unique constraint "signups_email_key"
DETAIL:  Key (email)=(Bob@Mail.com) already exists.

ERROR:  value for domain country_code violates check constraint "country_code_check"
```

The citext UNIQUE constraint rejects the second email, and the domain rejects the lower-case
country code. The handle is filled in by the database. (`email::text` makes the expression
use the plain text version of `split_part`.)
:::

:::exercise Price history with ranges
Finance wants the price of each product to be known for any past date, with no gaps or
overlaps per product. Create a `price_history` table using a `daterange` for validity and
an exclusion constraint, load two prices for product 1 (99.00 until 2026-03-01, then
109.00 with no end date), and write a query that returns the price of product 1 on
2026-02-15 and on 2026-05-01.

**Solution**

```sql
-- db: empty
CREATE EXTENSION btree_gist;
CREATE TABLE price_history (
  product_id int NOT NULL,
  valid      daterange NOT NULL,
  price      numeric(10,2) NOT NULL,
  EXCLUDE USING gist (product_id WITH =, valid WITH &&)
);
INSERT INTO price_history VALUES
  (1, '[2025-01-01,2026-03-01)', 99.00),
  (1, '[2026-03-01,)', 109.00);

SELECT d AS on_date, price
FROM (VALUES (date '2026-02-15'), (date '2026-05-01')) AS v(d)
JOIN price_history ph ON ph.product_id = 1 AND ph.valid @> v.d
ORDER BY d;
```

```text
CREATE EXTENSION

CREATE TABLE

INSERT 0 2

  on_date   | price
------------+--------
 2026-02-15 |  99.00
 2026-05-01 | 109.00
(2 rows)
```

`'[2026-03-01,)'` has no upper bound: it is valid forever until a new row closes it (an
UPDATE that sets `valid = daterange(lower(valid), '2026-09-01')` before inserting the next
price). The exclusion constraint prevents overlaps; preventing *gaps* needs an extra check
(a trigger, or PostgreSQL 18 temporal foreign keys from the referencing side).
:::

:::remember
- **Arrays** are 1-based single values; search them with `@>`, `&&`, `= ANY`; prefer junction tables when you need FKs, per-item data or unbounded growth.
- **Enums** are 4 bytes, ordered by declaration, easy to add to, impossible to remove from without a rewrite.
- **Domains** give a type a reusable rule; **composite types** group fields and are best as function results.
- **Range types** model periods; use half-open `[start, end)`; **multiranges** (PG 14+) hold sets of ranges.
- **Exclusion constraints** (with `btree_gist`) or PostgreSQL 18 `WITHOUT OVERLAPS` keys make overlaps impossible at the database level.
- **Generated columns**: STORED (indexable, uses space) or VIRTUAL (PG 18 default, computed on read); expressions must be immutable.
- Use **citext** or a nondeterministic ICU collation for case-insensitive identifiers, **inet/cidr** for IPs, **bytea** only for small binaries.
- A **uuid** is 16 bytes; store it as `uuid`, and prefer **v7** (`uuidv7()`, PG 18) for index-friendly inserts.
:::
