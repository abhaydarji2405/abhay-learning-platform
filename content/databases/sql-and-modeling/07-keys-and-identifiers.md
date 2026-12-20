# Keys and Identifiers

:::goals
- Tell super keys, candidate keys, primary keys and alternate keys apart, and enforce every candidate key
- Choose between natural and surrogate keys, and know when a composite key is the right answer
- Use identity columns instead of `serial`, and pick `int` or `bigint` without regret
- Compare UUID v4, UUID v7 (PostgreSQL 18) and ULID, and explain why random keys hurt B-tree indexes
- Separate internal ids from public ids, and expose ids without leaking information
- Generate slugs and human-friendly codes (order numbers, short codes) that are unique and safe
:::

## What a key is

:::eli10 Your seat in the cinema
A cinema ticket says "Row F, Seat 12". That pair points to exactly **one** seat: no other seat
has the same row and number. That is a key: something that picks out exactly one thing. Your
name is not a good key for the cinema, because two people called Sam might come to the same
film.
:::

A **key** is a set of columns whose values identify exactly one row. Volume 1 introduced
primary and foreign keys. Here are the precise words, using `customers` as the example:

| Term | Meaning | In `customers` |
|---|---|---|
| Super key | Any set of columns that is unique | `(id)`, `(email)`, `(id, name)`, `(email, city)` … |
| Candidate key | A **minimal** super key: remove any column and it stops being unique | `(id)` and `(email)` |
| Primary key | The candidate key you choose as the main identity; `NOT NULL`, one per table | `id` |
| Alternate key | Every other candidate key; enforce it with `UNIQUE` | `email` |
| Foreign key | Columns that must match a key in another (or the same) table | `orders.customer_id` |

The rule experts follow: **every candidate key gets a constraint**. Choosing `id` as the primary
key does not make `email` any less unique in the real world. Without `UNIQUE (email)`, the
database will happily store two accounts with the same email, and your login code will pick one
at random.

```sql
SELECT conname, contype, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'customers'::regclass
  AND contype IN ('p', 'u')       -- primary key, unique
ORDER BY contype;
```
```text
       conname       | contype |    definition    
---------------------+---------+------------------
 customers_pkey      | p       | PRIMARY KEY (id)
 customers_email_key | u       | UNIQUE (email)
(2 rows)
```

`p` is the primary key and `u` the unique constraint on the alternate key. Both create a unique
B-tree index behind the scenes. (Remove the `contype` filter and PostgreSQL 18 also lists its
`NOT NULL` constraints, type `n`, which it now records in `pg_constraint` too.)

## Natural keys vs surrogate keys

:::eli10 Your name or your library card number
The library could file you under your **name** (a natural key: it already exists in the real
world) or give you a **card number** (a surrogate key: invented just to identify you). Names
change when people marry, and two people can share one. The card number never changes and is
never shared. That is why libraries give you a card.
:::

A **natural key** comes from the real world: an email, an ISBN, a passport number, a country
code. A **surrogate key** is invented by the database, usually a number or a UUID, and has no
meaning outside it.

| | Natural key | Surrogate key |
|---|---|---|
| Meaning | Has business meaning | None |
| Stability | Can change (emails, names, even "permanent" codes) | Never changes |
| Uniqueness | Often less unique than people think | Guaranteed by the generator |
| Size | Often long text | 4, 8 or 16 bytes |
| Joins and foreign keys | Wider, and changes ripple into every child table | Narrow and stable |
| Readability | Self-explaining in queries | Needs a join to understand |

The danger with natural keys is that "this never changes" and "this is unique" are claims about
the real world, and the real world disagrees. Watch what happens when a natural primary key does
change:

```sql
-- db: empty
CREATE TABLE users (
  email text PRIMARY KEY,
  name  text NOT NULL
);
CREATE TABLE orders (
  id         int PRIMARY KEY,
  user_email text NOT NULL REFERENCES users (email) ON UPDATE CASCADE
);
CREATE TABLE sessions (
  token      text PRIMARY KEY,
  user_email text NOT NULL REFERENCES users (email) ON UPDATE CASCADE
);
INSERT INTO users VALUES ('mia@old-mail.com', 'Mia');
INSERT INTO orders VALUES (1, 'mia@old-mail.com'), (2, 'mia@old-mail.com');
INSERT INTO sessions VALUES ('t-1', 'mia@old-mail.com');

UPDATE users SET email = 'mia@new-mail.com' WHERE email = 'mia@old-mail.com';

SELECT 'orders' AS tbl, user_email FROM orders
UNION ALL
SELECT 'sessions', user_email FROM sessions;
```
```text
   tbl    |    user_email    
----------+------------------
 orders   | mia@new-mail.com
 orders   | mia@new-mail.com
 sessions | mia@new-mail.com
(3 rows)
```

`ON UPDATE CASCADE` kept everything consistent, but one changed email rewrote rows in **every**
table that references it, under locks, inside your transaction. With millions of orders that is a
long, heavy write for a profile edit. And any system outside the database (logs, analytics, a
payment provider) still has the old email. With a surrogate key the email is just a column, and
changing it touches one row.

**When natural keys are fine:** small, truly stable code lists owned by a standard body, such as
ISO country codes (`'IN'`, `'GB'`), currency codes (`'USD'`), language codes. They make data
readable (`currency = 'EUR'` instead of `currency_id = 3`) and they do not change in practice.
Lookup tables like these are a good place for a `text` primary key.

:::tip The common, sane default
Give every entity table a surrogate primary key (`bigint` identity or UUID), and put `UNIQUE`
constraints on its natural keys. You get stable, narrow foreign keys **and** the business rules
enforced. Use natural primary keys for standard code lists, and composite keys for pure junction
tables.
:::

## Composite keys

A **composite key** uses several columns together. They are the natural choice for:

- **Junction tables**: `order_items (order_id, product_id)`, `course_instructors (course_id,
  instructor_id)`. The pair *is* the identity, and the key also prevents duplicates.
- **Weak entities** identified within a parent (Chapter 5).
- **Multi-tenant tables**, where including `tenant_id` in keys lets the database prevent
  cross-tenant references:

```sql
-- db: empty
-- expect: error
CREATE TABLE tenants  (id int PRIMARY KEY, name text NOT NULL);
CREATE TABLE projects (
  tenant_id int NOT NULL REFERENCES tenants (id),
  id        int GENERATED ALWAYS AS IDENTITY,
  name      text NOT NULL,
  PRIMARY KEY (tenant_id, id)
);
CREATE TABLE tasks (
  tenant_id  int NOT NULL,
  id         int GENERATED ALWAYS AS IDENTITY,
  project_id int NOT NULL,
  title      text NOT NULL,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES projects (tenant_id, id)
);
INSERT INTO tenants VALUES (1, 'Acme'), (2, 'Globex');
INSERT INTO projects (tenant_id, name) VALUES (1, 'Website'), (2, 'Mobile app');

INSERT INTO tasks (tenant_id, project_id, title) VALUES (1, 1, 'Fix footer');  -- OK
INSERT INTO tasks (tenant_id, project_id, title) VALUES (1, 2, 'Sneaky task'); -- Globex's
```
```text
INSERT 0 1

ERROR:  insert or update on table "tasks" violates foreign key constraint "tasks_tenant_id_project_id_fkey"
DETAIL:  Key (tenant_id, project_id)=(1, 2) is not present in table "projects".
```

The diagram shows the idea: the tenant id is part of every key, so every relationship line
carries it.

```mermaid
erDiagram
  TENANTS ||--o{ PROJECTS : "owns"
  PROJECTS ||--o{ TASKS : "contains"
  PROJECTS {
    int tenant_id PK
    int id PK
    text name
  }
  TASKS {
    int tenant_id PK
    int id PK
    int project_id FK
    text title
  }
```

A plain `project_id REFERENCES projects (id)` would accept the second task: project 2 exists, just
in the wrong tenant. Carrying `tenant_id` in the foreign key turns a whole class of data-leak bugs
into constraint errors. (Chapter 8 compares multi-tenancy designs; Volume 3 adds row-level
security on top.)

The costs of composite keys: every child table must carry all key columns, joins need all of them
(`ON a.tenant_id = b.tenant_id AND a.project_id = b.id`), and ORMs and URLs handle single-column
keys more easily. A common middle ground is a surrogate `id` primary key **plus** `UNIQUE
(tenant_id, id)` so that composite foreign keys are still possible.

## Generating numbers: serial vs identity

:::eli10 The ticket machine at the deli
At the deli counter you pull a numbered ticket: 41, 42, 43. The machine never gives the same
number twice, even if someone takes a ticket and walks away without buying anything (so some
numbers are never called). A **sequence** is that ticket machine inside PostgreSQL.
:::

A **sequence** is a database object that hands out increasing numbers with `nextval()`. Two ways
attach one to a column:

```pgsql
-- old way (PostgreSQL-specific, still common in older schemas and tutorials)
id serial PRIMARY KEY            -- integer + sequence + DEFAULT nextval(...)
id bigserial PRIMARY KEY

-- modern way (SQL standard, PostgreSQL 10+)
id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY
id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY
```

Prefer **identity columns**. The reason is what happens when someone inserts an id by hand:

```sql
-- db: empty
-- expect: error
CREATE TABLE legacy (id serial PRIMARY KEY, name text);
INSERT INTO legacy (id, name) VALUES (1, 'imported'), (2, 'imported');  -- manual ids
INSERT INTO legacy (name) VALUES ('new row');                           -- sequence says 1
```
```text
ERROR:  duplicate key value violates unique constraint "legacy_pkey"
DETAIL:  Key (id)=(1) already exists.
```

With `serial`, the sequence does not know about manually inserted ids, so the next automatic
insert collides. This bites after every data import. With `GENERATED ALWAYS`, the manual insert is
refused up front:

```sql
-- db: empty
-- expect: error
CREATE TABLE modern (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text);
INSERT INTO modern (id, name) VALUES (1, 'imported');
INSERT INTO modern (id, name) OVERRIDING SYSTEM VALUE VALUES (1, 'imported on purpose');
SELECT id, name FROM modern;
```
```text
ERROR:  cannot insert a non-DEFAULT value into column "id"
DETAIL:  Column "id" is an identity column defined as GENERATED ALWAYS.
HINT:  Use OVERRIDING SYSTEM VALUE to override.

INSERT 0 1

 id |        name         
----+---------------------
  1 | imported on purpose
(1 row)
```

`OVERRIDING SYSTEM VALUE` is the explicit escape hatch for imports. Afterwards, move the sequence
past the imported values: `SELECT setval(pg_get_serial_sequence('modern', 'id'), (SELECT max(id)
FROM modern))`.

| | `serial` | `GENERATED BY DEFAULT AS IDENTITY` | `GENERATED ALWAYS AS IDENTITY` |
|---|---|---|---|
| Standard SQL | No | Yes | Yes |
| Manual id allowed | Yes, silently | Yes, silently | Only with `OVERRIDING SYSTEM VALUE` |
| Sequence tied to column | Loosely (separate object, `OWNED BY`) | Yes | Yes |
| Copied by `CREATE TABLE … (LIKE … INCLUDING ALL)` | Shares the same sequence (surprise) | New sequence | New sequence |

### Gaps are normal

Sequences are **not transactional**. A number handed out is never given back, even if the
transaction rolls back, so ids have gaps:

```sql
-- db: empty
CREATE TABLE tickets (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, note text);
INSERT INTO tickets (note) VALUES ('first');

BEGIN;
INSERT INTO tickets (note) VALUES ('rolled back');
ROLLBACK;

INSERT INTO tickets (note) VALUES ('third');
SELECT id, note FROM tickets ORDER BY id;
```
```text
 id | note  
----+-------
  1 | first
  3 | third
(2 rows)
```

That is a feature: making sequences transactional would force every inserting transaction to wait
for the previous one to commit. Gaps also come from failed inserts, `INSERT … ON CONFLICT` (which
consumes a number even when it does nothing), and crashes. If the business needs **gap-free**
numbers (some countries require it for invoices), generate them separately, for example from a
counter row updated inside the same transaction, and accept that invoice creation is then
serialized.

:::warning Do not use ids as "row number" or "creation order"
Gaps, manual inserts, bulk loads and parallel transactions mean `id` order is only roughly
creation order, and `max(id)` is not the row count. Use a `created_at` column for time and
`count(*)` for counts.
:::

## int or bigint?

| Type | Bytes | Max value | At 1,000 inserts per second, runs out in |
|---|---|---|---|
| `integer` | 4 | 2,147,483,647 | about 68 years… or much sooner (see below) |
| `bigint` | 8 | 9,223,372,036,854,775,807 | about 292 million years |

```sql
-- expect: error
SELECT 2147483647::integer + 1;
```
```text
ERROR:  integer out of range
```

68 years sounds safe, but sequences burn numbers on rollbacks, failed inserts and upserts, and
event-style tables (logs, clicks, messages) grow far faster than 1,000 rows per second at scale.
Running out means a production outage: every insert fails, and widening the column on a large
table requires rewriting it under a heavy lock (Volume 4 shows how to do it online, and it is not
fun).

The saving from `integer` is smaller than it looks: 4 bytes per row per key column. Because of
alignment padding, an `integer` next to a `bigint` or `timestamptz` often occupies 8 bytes anyway.

:::tip Rule of thumb
Use `bigint` for primary keys and their foreign keys by default. Use `integer` (or even
`smallint`) for small lookup tables that will never have more than a few thousand rows. Whatever
you choose, the foreign key column must have **the same type** as the key it references.
:::

## UUIDs: v4, v7 and ULID

:::eli10 Numbers anyone can make
A sequence is one ticket machine: everyone must queue at it. A **UUID** is like every person
having their own machine that prints a huge random-looking number, so big that two machines will
practically never print the same one. Phones, browsers and servers can all create ids **without
asking the database first**.
:::

A **UUID** (universally unique identifier) is a 128-bit value written as 32 hex digits, like
`0199f0e6-7a3c-7b5e-9d1a-3f2b6c8e4a10`. PostgreSQL has a native `uuid` type that stores it in 16
bytes (not 36 characters of text). Reasons to use UUIDs:

- Ids can be generated **anywhere**: in the browser for offline-first apps, in several services,
  during imports, before the row reaches the database.
- Merging data from several databases or shards never collides.
- They do not reveal counts or growth (with caveats, below).

### Version 4: random

UUID v4 is 122 random bits. `gen_random_uuid()` has been built in since PostgreSQL 13 (PostgreSQL
18 adds the alias `uuidv4()`):

```sql
SELECT uuid_extract_version(gen_random_uuid()) AS version,
       length(gen_random_uuid()::text)         AS text_length,
       pg_column_size(gen_random_uuid())       AS bytes_stored;
```
```text
 version | text_length | bytes_stored 
---------+-------------+--------------
       4 |          36 |           16
(1 row)
```

### Why random keys hurt B-tree indexes

:::concept Index locality
A primary key index is a B-tree: a sorted structure split into 8 KB pages (Volume 3 explains it
in detail). Where does a new key go?

- **Increasing keys** (identity, UUID v7) always land at the **right edge** of the tree. The
  same few pages stay hot in memory, and when the last page fills up PostgreSQL splits it
  leaving the old page ~90% full (it detects the "rightmost" pattern).
- **Random keys** (UUID v4) land on a **random page** anywhere in the index. With a big index,
  that page is often not in memory, so inserts cause random disk reads. Full pages are split
  50/50, so pages end up ~70% full on average and the index is bigger. Every insert also dirties a
  different page, which means more WAL (write-ahead log) and more work for checkpoints and
  replicas.

On a small table you will not notice. On a table with hundreds of millions of rows whose index no
longer fits in memory, random keys can make inserts several times slower.
:::

You can see the size effect on 100,000 rows:

```sql
CREATE TABLE t_bigint (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, n int);
CREATE TABLE t_v4     (id uuid DEFAULT gen_random_uuid() PRIMARY KEY, n int);
CREATE TABLE t_v7     (id uuid DEFAULT uuidv7() PRIMARY KEY, n int);

INSERT INTO t_bigint (n) SELECT g FROM generate_series(1, 100000) AS g;
INSERT INTO t_v4     (n) SELECT g FROM generate_series(1, 100000) AS g;
INSERT INTO t_v7     (n) SELECT g FROM generate_series(1, 100000) AS g;

SELECT 'bigint identity' AS key_type,
       pg_size_pretty(pg_relation_size('t_bigint_pkey')) AS index_size
UNION ALL SELECT 'uuid v4', pg_size_pretty(pg_relation_size('t_v4_pkey'))
UNION ALL SELECT 'uuid v7', pg_size_pretty(pg_relation_size('t_v7_pkey'));
```

The v4 size changes a little on every run because the keys are random. A typical result:

```text
    key_type     | index_size
-----------------+------------
 bigint identity | 2208 kB
 uuid v4         | 4288 kB
 uuid v7         | 3104 kB
(3 rows)
```

The v7 index is bigger than the `bigint` one only because each key is 16 bytes instead of 8. The
v4 index is about 40% bigger again, purely from half-empty pages caused by random inserts.

### Version 7: time-ordered (PostgreSQL 18+)

UUID v7 (standardized in RFC 9562, 2024) puts a **48-bit Unix timestamp in milliseconds** at the
front, followed by random bits:

```text
 0199f0e6-7a3c - 7b5e-9d1a-3f2b6c8e4a10
 |-----------|   |  |
  48-bit ms      |  random bits (74 of them, plus variant bits)
  timestamp      version = 7
```

So v7 values sort in creation order (roughly; values created in the same millisecond are kept in
order within one session by PostgreSQL), which gives you **identity-like index locality with
UUID-like independence**. PostgreSQL 18 added `uuidv7()`, and PostgreSQL 17 added
`uuid_extract_timestamp()`:

```sql
WITH ids AS (
  SELECT g, uuidv7() AS id FROM generate_series(1, 1000) AS g
)
SELECT bool_and(uuid_extract_version(id) = 7)        AS all_v7,
       count(*) = count(DISTINCT id)                 AS all_unique,
       (array_agg(g ORDER BY id) = array_agg(g ORDER BY g)) AS sorted_by_creation
FROM ids;
```
```text
 all_v7 | all_unique | sorted_by_creation 
--------+------------+--------------------
 t      | t          | t
(1 row)
```

Sorting 1,000 v7 ids gives exactly the order they were generated in. Two things to know:

- The timestamp is **readable** by anyone who sees the id: `uuid_extract_timestamp(id)` tells
  them when the row was created. That is usually harmless (a `created_at` often leaks anyway),
  but think about it for things like "when did this user sign up?".
- On PostgreSQL 13–17, generate v7 in the application (most UUID libraries support it) or with a
  small SQL function; the column type is still `uuid`.

### ULID

A **ULID** has the same idea as UUID v7 (48-bit millisecond timestamp + 80 random bits), but is
usually written as 26 characters of Crockford base32 (`01J9ZQ3V8D6X4K2M7N5P0R8T1W`). It predates
v7 and is popular in JavaScript code. In PostgreSQL, store a ULID in a `uuid` column (same 128
bits) and convert at the edges, or simply use UUID v7, which is now standard and built in.

Here is the v7 layout built by hand in JavaScript, to show there is no magic:

```js
function uuidv7() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const ms = BigInt(Date.now());
  for (let i = 0; i < 6; i++) {
    bytes[i] = Number((ms >> BigInt(8 * (5 - i))) & 0xffn); // 48-bit timestamp, big-endian
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x70; // version 7
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 9562 variant
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-` +
         `${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const a = uuidv7();
const b = uuidv7();
console.log(a);
console.log(b);
console.log("version digit:", a[14]);            // → 7
console.log("first 12 hex = time:", a.slice(0, 8) + a.slice(9, 13));
```

(The printed ids differ on every run.) In real code use a maintained library or the database's
`uuidv7()`; hand-rolled versions usually forget monotonic ordering within one millisecond.

### Choosing

| Key | Size | Index locality | Generated where | Reveals |
|---|---|---|---|---|
| `bigint` identity | 8 B | Excellent | Database only | Count and growth rate |
| UUID v4 | 16 B | Poor (random) | Anywhere | Nothing |
| UUID v7 / ULID | 16 B | Good | Anywhere | Creation time |

:::tip A practical default
`bigint` identity is the simplest and fastest when only the database creates rows. Choose UUID
v7 when ids must be created outside the database (offline clients, many services, merges) or
must not reveal counts. Use UUID v4 when even the creation time must stay secret, and accept the
index cost.
:::

## Internal ids vs public ids

:::eli10 The back-office number and the receipt number
A shop's computer may call your order "row 18,442", but the receipt shows "Order K7M-4QX". The
staff use the internal number; customers see the friendly one. If the receipt showed "order
18,442", a curious customer could guess that the next customer's order is 18,443.
:::

Sequential ids in URLs (`/orders/1043`) leak information and invite guessing:

- **Business intelligence**: sign up twice a week apart and the difference in user ids tells a
  competitor your growth rate.
- **Enumeration**: a script can walk `/invoices/1`, `/invoices/2`, … If authorization has a bug
  anywhere (an **IDOR**, insecure direct object reference), every invoice leaks.

A common design keeps a compact internal key for joins and a separate public id for the outside
world:

```sql
-- db: empty
CREATE TABLE accounts (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,   -- internal: joins, FKs
  public_id  uuid NOT NULL DEFAULT uuidv7() UNIQUE,             -- external: URLs, APIs
  email      text NOT NULL UNIQUE
);
INSERT INTO accounts (email) VALUES ('ana@example.com'), ('ben@example.com');

SELECT id, uuid_extract_version(public_id) AS public_id_version, email
FROM accounts ORDER BY id;
```
```text
 id | public_id_version |      email      
----+-------------------+-----------------
  1 |                 7 | ana@example.com
  2 |                 7 | ben@example.com
(2 rows)
```

The API looks rows up by `public_id` (it has a unique index) and never shows `id`. Internally,
every foreign key stays a narrow `bigint`.

:::warning Unguessable ids are not authorization
A random public id makes guessing hard, but ids leak: in browser history, logs, screenshots,
shared links. Every request must still check that **the current user is allowed** to see that
row (`WHERE public_id = $1 AND account_id = $current_user`). Treat ids as names, never as
passwords. For genuinely secret links (password reset, file sharing), use a separate random
token with an expiry, stored hashed.
:::

Libraries like Sqids (formerly Hashids) turn integer ids into short strings like `"86Rf07"`. They
are reversible encodings, not encryption: fine for prettier URLs, useless as protection.

## Slugs

A **slug** is the readable part of a URL: `/courses/sql-from-zero`. Slugs make links friendly
and help search engines. Rules for good slugs: lowercase, ASCII, words joined by hyphens, unique
within their scope, and (ideally) stable.

```sql
CREATE EXTENSION IF NOT EXISTS unaccent;

CREATE FUNCTION slugify(input text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT trim(BOTH '-' FROM
           regexp_replace(lower(unaccent(input)), '[^a-z0-9]+', '-', 'g'))
$$;

SELECT name, slugify(name) AS slug
FROM products
WHERE id IN (8, 12, 15, 1);

SELECT slugify('Crème Brûlée: 10 Easy Steps!') AS slug;
```
```text
            name             |            slug             
-----------------------------+-----------------------------
 Laptop Pro 14               | laptop-pro-14
 Noise-Cancelling Headphones | noise-cancelling-headphones
 JavaScript in Depth         | javascript-in-depth
 Chef's Knife                | chef-s-knife
(4 rows)

            slug            
----------------------------
 creme-brulee-10-easy-steps
(1 row)
```

`unaccent` turns "é" into "e"; the regular expression replaces every run of other characters with
one hyphen; `trim` removes hyphens at the ends.

:::warning IMMUTABLE and unaccent
`unaccent()` is marked `STABLE`, not `IMMUTABLE`, because its dictionary could change. Declaring
our wrapper `IMMUTABLE` lets you use it in an index or generated column, which is common, but
technically a promise you are making. The careful version passes the dictionary explicitly:
`unaccent('unaccent', input)`.
:::

Slugs collide ("Intro to SQL" twice). Store them with a `UNIQUE` constraint in their scope and
add a suffix on conflict:

```sql
-- db: empty
CREATE TABLE posts (
  id    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title text NOT NULL,
  slug  text NOT NULL UNIQUE
);
INSERT INTO posts (title, slug) VALUES ('Intro to SQL', 'intro-to-sql');

-- new post with the same title: pick the first free slug
INSERT INTO posts (title, slug)
SELECT 'Intro to SQL', candidate
FROM (SELECT 'intro-to-sql' AS candidate, 1 AS n
      UNION ALL
      SELECT 'intro-to-sql-' || g, g FROM generate_series(2, 50) AS g) c
WHERE NOT EXISTS (SELECT 1 FROM posts p WHERE p.slug = c.candidate)
ORDER BY n
LIMIT 1
RETURNING id, slug;
```
```text
 id |      slug      
----+----------------
  2 | intro-to-sql-2
(1 row)
```

Under concurrency two requests can still pick the same candidate; the `UNIQUE` constraint then
rejects one, and the app retries. Many sites avoid the problem by combining id and slug
(`/posts/1042-intro-to-sql`): the id finds the row, the slug is decoration, and a wrong or old
slug simply redirects to the current one. If slugs are the only identifier and titles can change,
keep a `slug_history` table so old links redirect instead of breaking.

## Human-friendly codes

People read codes aloud on the phone and type them from paper. Good codes are short, avoid
ambiguous characters (0/O, 1/I/L), may include a check digit, and do not reveal more than you want.

**Formatted sequence numbers** are fine when revealing order volume is acceptable:

```sql
SELECT id,
       'ORD-' || to_char(ordered_at, 'YYYY') || '-' || lpad(id::text, 6, '0')
         AS order_number
FROM orders
ORDER BY id
LIMIT 3;
```
```text
 id |  order_number   
----+-----------------
  1 | ORD-2025-000001
  2 | ORD-2025-000002
  3 | ORD-2025-000003
(3 rows)
```

Store such a code in its own `UNIQUE` column (filled at insert time) rather than recomputing it
everywhere, so the format can change later without changing old orders' numbers.

**Crockford base32** encodes numbers with the 32 characters `0-9` and `A-Z` minus `I`, `L`, `O`,
`U`, so codes are short and hard to misread:

```sql
CREATE FUNCTION base32(n bigint) RETURNS text
LANGUAGE plpgsql IMMUTABLE STRICT AS $$
DECLARE
  alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  result text := '';
BEGIN
  LOOP
    result := substr(alphabet, (n % 32)::int + 1, 1) || result;
    n := n / 32;
    EXIT WHEN n = 0;
  END LOOP;
  RETURN result;
END $$;

SELECT n, base32(n) AS code
FROM (VALUES (31), (32), (1043), (2147483647)) AS t (n);
```
```text
     n      |  code   
------------+---------
         31 | Z
         32 | 10
       1043 | 10K
 2147483647 | 1ZZZZZZ
(4 rows)
```

Encoding a sequential id is still guessable (1044 is the next code). For codes that must not be
guessable (gift cards, invite codes), generate **random** values instead, for example 8 random
base32 characters from `gen_random_bytes()` (pgcrypto), store them with a `UNIQUE` constraint,
and retry on the rare collision. 8 characters of base32 give 32⁸ ≈ 1.1 trillion possibilities.

## Practice

:::question Q1. A `products` table has `id` (primary key), `sku` (unique in the business) and `name`. What are its candidate keys, and what constraints should it have?
**Answer:** The candidate keys are `id` and `sku` (assuming names are not unique). `id` is the
primary key; `sku` is an alternate key and needs `UNIQUE (sku)` (and `NOT NULL`). Every candidate
key should be enforced by a constraint.
:::

:::question Q2. Why is an email address usually a poor primary key, even though it is unique?
**Answer:** It changes (people change addresses), it is long, and as a primary key every foreign
key in other tables copies it, so a change must cascade through every child table and every
external system. Use a surrogate key and keep email as a `UNIQUE` alternate key.
:::

:::question Q3. What goes wrong here, and how do identity columns prevent it? `CREATE TABLE t (id serial PRIMARY KEY); INSERT INTO t VALUES (1); INSERT INTO t DEFAULT VALUES;`
**Answer:** The manual insert of id 1 does not advance the sequence, so the `DEFAULT VALUES`
insert gets 1 from the sequence and fails with a duplicate key error. `GENERATED ALWAYS AS
IDENTITY` refuses the manual id unless you write `OVERRIDING SYSTEM VALUE`, which makes the
risk explicit.
:::

:::question Q4. After `BEGIN; INSERT …; ROLLBACK;` the next row gets id 3 instead of 2. Is this a bug?
**Answer:** No. Sequences are non-transactional: a number, once handed out, is never returned,
so concurrent inserts never have to wait for each other. Gaps are normal. If you need gap-free
numbering, use a separate counter updated inside the transaction and accept the serialization.
:::

:::question Q5. Why do UUID v4 primary keys slow down inserts on very large tables, and how does UUID v7 fix it?
**Answer:** v4 values are random, so each insert goes to a random page of the B-tree index: pages
that are often not cached (random I/O), split 50/50 (bloated index), and spread across the index
(more WAL). v7 values start with a timestamp, so new keys go to the right edge of the index like
a sequence, keeping inserts cache-friendly and pages full.
:::

:::question Q6. What does this return?
```sql
SELECT uuid_extract_version('0199f0e6-7a3c-7b5e-9d1a-3f2b6c8e4a10'::uuid) AS v,
       uuid_extract_version('8c2f4f1e-3c1b-4d2a-9f6e-1a2b3c4d5e6f'::uuid) AS w;
```

**Answer:** `v = 7` and `w = 4`. The version is the first hex digit of the third group (`7b5e`
→ 7, `4d2a` → 4).
:::

:::question Q7. Your API uses random UUIDs in URLs. A teammate says "so we don't need to check permissions on GET /invoices/:id any more". What do you answer?
**Answer:** Wrong: ids leak through logs, browser history, shared links and screenshots, so an
unguessable id only makes attacks harder, not impossible. Every request must still verify that the
current user may access that invoice. Use dedicated random, expiring, hashed tokens for links that
are meant to grant access.
:::

:::exercise Design keys for a ticketing system
A support tool stores `tickets` (customers see them in emails as short codes like `TCK-7KQ2`),
`comments` on tickets, and `ticket_tags` (many tags per ticket). Tickets are created only by the
server. Choose primary keys, alternate keys and a public code, and prove the code is unique.

**Solution**

```sql
-- db: empty
-- expect: error
CREATE TABLE tickets (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code       text NOT NULL UNIQUE,
  subject    text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE comments (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ticket_id bigint NOT NULL REFERENCES tickets (id) ON DELETE CASCADE,
  body      text NOT NULL
);
CREATE TABLE ticket_tags (
  ticket_id bigint REFERENCES tickets (id) ON DELETE CASCADE,
  tag       text NOT NULL,
  PRIMARY KEY (ticket_id, tag)
);

INSERT INTO tickets (code, subject) VALUES ('TCK-7KQ2', 'Cannot log in');
INSERT INTO tickets (code, subject) VALUES ('TCK-7KQ2', 'Refund please');   -- collision
```
```text
INSERT 0 1

ERROR:  duplicate key value violates unique constraint "tickets_code_key"
DETAIL:  Key (code)=(TCK-7KQ2) already exists.
```

Server-only creation means `bigint` identity is enough for internal keys. The customer-facing
`code` is a separate alternate key with `UNIQUE`; generate it randomly (as described above) and
retry on the rare collision the constraint reports. `ticket_tags` is a pure junction table, so
its composite key `(ticket_id, tag)` both identifies rows and prevents duplicate tags. Comments
get their own surrogate key because nothing natural identifies them.
:::

:::exercise Stop cross-tenant references
In a multi-tenant invoicing app, `invoices` belong to a `tenant_id` and reference a `customer`.
A bug once attached a customer from tenant 2 to an invoice of tenant 1. Redesign the keys so the
database makes this impossible, while keeping a single-column surrogate key on each table.

**Solution**

```sql
-- db: empty
-- expect: error
CREATE TABLE tenants (id bigint PRIMARY KEY);
CREATE TABLE customers (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id bigint NOT NULL REFERENCES tenants (id),
  name      text NOT NULL,
  UNIQUE (tenant_id, id)                        -- target for composite FKs
);
CREATE TABLE invoices (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id   bigint NOT NULL REFERENCES tenants (id),
  customer_id bigint NOT NULL,
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id)
);
INSERT INTO tenants VALUES (1), (2);
INSERT INTO customers (tenant_id, name) VALUES (1, 'Ana Ltd'), (2, 'Bo Inc');

INSERT INTO invoices (tenant_id, customer_id) VALUES (1, 1);   -- same tenant: OK
INSERT INTO invoices (tenant_id, customer_id) VALUES (1, 2);   -- customer 2 is tenant 2's
```
```text
INSERT 0 1

ERROR:  insert or update on table "invoices" violates foreign key constraint "invoices_tenant_id_customer_id_fkey"
DETAIL:  Key (tenant_id, customer_id)=(1, 2) is not present in table "customers".
```

`UNIQUE (tenant_id, id)` looks redundant (id alone is unique), but it gives the composite foreign
key something to reference. Now an invoice and its customer must share a tenant, enforced by the
database instead of by every query remembering to check.
:::

:::exercise Migrate URLs from ids to slugs without breaking links
The blog's URLs are `/posts/42`. Marketing wants `/posts/42-intro-to-sql`, and old links must keep
working when a title (and so its slug) changes. Design the columns and write the lookup query the
web server runs for `/posts/42-anything`.

**Solution**

```sql
-- db: empty
CREATE TABLE posts (
  id    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title text NOT NULL,
  slug  text NOT NULL
);
INSERT INTO posts (title, slug) VALUES ('Intro to SQL', 'intro-to-sql');
UPDATE posts SET title = 'SQL for Beginners', slug = 'sql-for-beginners' WHERE id = 1;

-- request path: /posts/1-intro-to-sql  (an old link)
SELECT id, slug,
       slug <> 'intro-to-sql' AS should_redirect,
       '/posts/' || id || '-' || slug AS canonical_url
FROM posts
WHERE id = split_part('1-intro-to-sql', '-', 1)::bigint;
```
```text
 id |       slug        | should_redirect |       canonical_url        
----+-------------------+-----------------+----------------------------
  1 | sql-for-beginners | t               | /posts/1-sql-for-beginners
(1 row)
```

The id at the start of the path is the real key; the slug is only decoration and need not be
unique. If the requested slug differs from the current one, the server answers with a permanent
redirect (HTTP 301) to the canonical URL, so old links and search engines follow along.
:::

:::remember
- Every candidate key deserves a constraint: one becomes the `PRIMARY KEY`, the others get
  `UNIQUE`.
- Surrogate primary keys with `UNIQUE` natural keys are the sane default; natural primary keys
  suit standard code lists; composite keys suit junction tables and tenant-safe foreign keys.
- Use `GENERATED ALWAYS AS IDENTITY`, not `serial`; sequences have gaps by design.
- Default to `bigint` keys; running out of `integer` is an outage.
- UUID v4 is random and hurts index locality; UUID v7 (PostgreSQL 18 `uuidv7()`) and ULID are
  time-ordered and index-friendly but reveal creation time.
- Keep internal ids for joins and separate public ids or codes for URLs and customers.
- Unguessable ids are not authorization: check permissions on every request.
- Slugs: lowercase ASCII with hyphens, unique in scope or paired with the id, with redirects for
  old values. Human codes: short, unambiguous alphabet, random when they must not be guessed.
:::
