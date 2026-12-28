# The Database Review Checklist

:::goals
- Check a design in fifteen minutes
- Let the database check itself with queries
- Review a complete example
:::

:::eli10 The bicycle check
Before a trip: brakes, light, tyres, bell. It takes two minutes, always the same four things. And it is much nicer than finding out about the brakes on the way downhill.
:::

## The list

**Structure**
- [ ] Each table describes one kind of thing, and the name says which
- [ ] Every fact in one place; doubles are intended and written down
- [ ] No lists in text, no numbered columns
- [ ] Every relationship: how many at least, how many at most?

**Columns**
- [ ] Money exact, with currency; moments `timestamptz`; days `date`
- [ ] `NOT NULL`, unless there is a reason
- [ ] Units in the names; `_at`, `_id`, `is_`
- [ ] IDs `bigint` or `uuid`

**Rules**
- [ ] Primary key everywhere
- [ ] Foreign keys with a chosen delete rule **and** an index
- [ ] `UNIQUE` for natural keys, `CHECK` for ranges and values
- [ ] What happens if two do it at the same time?

**Speed**
- [ ] The five most frequent queries are written down and have indexes
- [ ] Lists with limit and cursor
- [ ] How many rows in one year? In five?

**Running it**
- [ ] Migration is small, tested and does not block
- [ ] Rights for app, reports, migrations
- [ ] Personal data: why, how long, how is it deleted?
- [ ] Backup restored, time limits set

## The database checks itself

Tables without a primary key:

```sql
SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'r'
  AND NOT EXISTS (SELECT 1 FROM pg_constraint p WHERE p.conrelid = c.oid AND p.contype = 'p');
```

```text
 relname
---------
(0 rows)
```

Dangerous types:

```sql
-- db: empty
CREATE TABLE bad (id int PRIMARY KEY, price real, created timestamp, code char(10), info json);
CREATE TABLE good (id bigint PRIMARY KEY, price numeric(10,2), created_at timestamptz, info jsonb);

SELECT table_name, column_name, data_type,
  CASE data_type WHEN 'real' THEN 'inexact: numeric?' WHEN 'double precision' THEN 'inexact: numeric?'
    WHEN 'timestamp without time zone' THEN 'timestamptz' WHEN 'character' THEN 'text'
    WHEN 'json' THEN 'jsonb' WHEN 'integer' THEN 'bigint for keys?' END AS better
FROM information_schema.columns
WHERE table_schema = 'public'
  AND data_type IN ('real', 'double precision', 'timestamp without time zone', 'character', 'json', 'integer')
ORDER BY 1, ordinal_position;
```

```text
 table_name | column_name |          data_type          |      better
------------+-------------+-----------------------------+-------------------
 bad        | id          | integer                     | bigint for keys?
 bad        | price       | real                        | inexact: numeric?
 bad        | created     | timestamp without time zone | timestamptz
 bad        | code        | character                   | text
 bad        | info        | json                        | jsonb
(5 rows)
```

Run such queries in a test after the migrations. Then the reviewer can think about the meaning and does not have to look for commas.

## A review with an example

Somebody proposes this for a booking app:

```sql norun
CREATE TABLE booking (
  id serial,
  user varchar(50),
  room varchar(20),
  start timestamp,
  end timestamp,
  price float,
  extras varchar(255),        -- 'breakfast,parking'
  status int                  -- 1 = ok, 2 = cancelled
);
```

How many problems do you find? At least twelve:

1. No primary key (`serial` alone is not one). 2. `user` and `end` are reserved words. 3. `user` and `room` are texts instead of foreign keys. 4. `timestamp` without a zone. 5. Everything may be empty. 6. `float` for money. 7. No currency. 8. A list in `extras`. 9. `status` as a number. 10. No `CHECK (end > start)`. 11. Double bookings are possible. 12. No `created_at`. And no indexes.

Better:

```sql
-- db: empty
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE TABLE users (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL);
CREATE TABLE rooms (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL UNIQUE);
CREATE TABLE extras (code text PRIMARY KEY, name text NOT NULL, price_cents int NOT NULL CHECK (price_cents >= 0));

CREATE TABLE bookings (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     bigint NOT NULL REFERENCES users,
  room_id     bigint NOT NULL REFERENCES rooms,
  stay        daterange NOT NULL CHECK (NOT isempty(stay) AND lower(stay) IS NOT NULL AND upper(stay) IS NOT NULL),
  price_cents bigint NOT NULL CHECK (price_cents >= 0),
  currency    char(3) NOT NULL DEFAULT 'EUR',
  status      text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'cancelled')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bookings_no_overlap EXCLUDE USING gist (room_id WITH =, stay WITH &&) WHERE (status = 'confirmed')
);
CREATE INDEX bookings_user_id_idx ON bookings (user_id, id DESC);
CREATE TABLE booking_extras (
  booking_id bigint REFERENCES bookings ON DELETE CASCADE, extra_code text REFERENCES extras,
  price_cents int NOT NULL, PRIMARY KEY (booking_id, extra_code)
);

INSERT INTO users (name) VALUES ('Ana'), ('Bo');
INSERT INTO rooms (name) VALUES ('Sea view');
INSERT INTO bookings (user_id, room_id, stay, price_cents) VALUES (1, 1, '[2026-07-01, 2026-07-05)', 40000);
UPDATE bookings SET status = 'cancelled' WHERE id = 1;
INSERT INTO bookings (user_id, room_id, stay, price_cents) VALUES (2, 1, '[2026-07-03, 2026-07-06)', 30000);
SELECT b.id, u.name, b.stay, upper(b.stay) - lower(b.stay) AS nights, b.status
FROM bookings b JOIN users u ON u.id = b.user_id ORDER BY b.id;
```

```text
 id | name |          stay           | nights |  status
----+------+-------------------------+--------+-----------
  1 | Ana  | [2026-07-01,2026-07-05) |      4 | cancelled
  2 | Bo   | [2026-07-03,2026-07-06) |      3 | confirmed
(2 rows)
```

```mermaid
erDiagram
  USERS ||--o{ BOOKINGS : makes
  ROOMS ||--o{ BOOKINGS : ""
  BOOKINGS ||--o{ BOOKING_EXTRAS : ""
  EXTRAS ||--o{ BOOKING_EXTRAS : ""
```

After cancelling, the room is free again, because the rule only counts confirmed bookings. The price of the extra is copied, because it belongs to the contract.

## How to review well

- Ask first: *which questions should the data answer?* Then look at the tables.
- Say why: "`float` loses cents, see chapter 3" instead of "wrong".
- Tell apart: must (money, races, data protection) and nice to have (names).
- Go through a day in the life of the app: create, change, cancel, delete, report.

## Practice

:::question Q1. Which question finds most races?
**Answer:** "What happens if two people do this at the same moment?"
:::

:::question Q2. Why write down the most frequent queries during the design?
**Answer:** They decide about indexes and sometimes about the structure. A design that is beautiful but does not answer the questions quickly is useless.
:::

:::question Q3. Which points can be checked automatically?
**Answer:** Missing primary keys, foreign keys without an index, dangerous types, names, blocking migrations.
:::

:::question Q4. Why does the overlap rule have WHERE (status = 'confirmed')?
**Answer:** Cancelled bookings should no longer block the room.
:::

:::question Q5. What should come first in a review?
**Answer:** The meaning: do the tables fit the task? After that, rules and races, then speed, and names last.
:::

:::exercise Review this
```sql norun
CREATE TABLE messages (
  id uuid DEFAULT gen_random_uuid(), "from" text, "to" text[], body text,
  read boolean, sent_at text, attachments jsonb
);
```

**Solution**

No primary key; UUIDv4 as an ID in a table that grows quickly (better `uuidv7()` or `bigint`); reserved words; `from` and `to` without foreign keys; `to` as a list makes "read" impossible, because each receiver reads on their own → table `message_recipients (message_id, user_id, read_at)`; `sent_at` as text; everything may be empty; `body` without a limit; attachments: own table with key, size and type; no index for "my newest messages": `(user_id, message_id DESC)` in `message_recipients`.
:::

:::exercise Your own list
Take a table from a project of yours and go through the list. Write the migration that repairs the most important gap.

**Solution**

An example: a foreign key without an index. `CREATE INDEX CONCURRENTLY orders_customer_id_idx ON orders (customer_id);`. Or an e-mail without a unique rule: search for duplicates first, then `CREATE UNIQUE INDEX CONCURRENTLY`. Start with what can damage data, then with what is slow, and then with what is ugly.
:::

:::remember
- Meaning, columns, rules, speed, running it: always in this order.
- "Two at the same time?" and "how many in five years?"
- Let queries in CI check what can be checked.
- A good review explains the reason.
- Repair first what can damage data.
:::
