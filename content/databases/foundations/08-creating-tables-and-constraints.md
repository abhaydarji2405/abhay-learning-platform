# Creating Tables and Constraints

:::goals
- Create tables with `CREATE TABLE`, choosing column types, defaults and identity columns
- Protect your data with `NOT NULL`, `UNIQUE`, `CHECK`, `PRIMARY KEY` and `FOREIGN KEY` constraints
- Choose the right `ON DELETE` / `ON UPDATE` action (CASCADE, SET NULL, RESTRICT, NO ACTION)
- Name your constraints so error messages explain themselves, and use deferrable constraints
- Change existing tables safely with `ALTER TABLE` and remove them with `DROP TABLE`
- Organise tables into schemas, understand `search_path`, and use temporary tables
- Explain why constraints in the database beat validation that lives only in application code
:::

## From Reading Data to Building Tables

So far you have only **read** data that someone else put into the sample shop database. In
this chapter you become that someone. You will build tables from nothing and, more
importantly, teach them which data to refuse.

SQL commands come in two big families, and you will hear both names a lot:

| Family | Stands for | What it does | Examples |
|---|---|---|---|
| **DDL** | Data Definition Language | Builds and changes the *shape* of the data | `CREATE`, `ALTER`, `DROP` |
| **DML** | Data Manipulation Language | Reads and changes the *data itself* | `SELECT`, `INSERT`, `UPDATE`, `DELETE` |

This chapter is about DDL. The next chapter is about changing data with DML.

:::eli10 A table is a register with rules printed on it
Picture a school register. Before the first day, the teacher draws the columns: *Name*,
*Date of birth*, *Class*. She also writes rules at the top: "every pupil must have a name",
"no two pupils share a roll number", "class must be between 1 and 12". Creating a table is
drawing those columns. Constraints are the rules at the top. The magic of a database is that
it *enforces* the rules: if someone tries to write a pupil without a name, the pen simply
will not write.
:::

## CREATE TABLE: Your First Table

The basic shape is a table name, then a list of columns in brackets. Each column has a
**name** and a **data type** (you met data types in the Data Types chapter), optionally
followed by rules.

```sql
-- db: empty
CREATE TABLE pets (
  name    text,
  species text,
  age     integer
);

INSERT INTO pets (name, species, age) VALUES ('Biscuit', 'dog', 3);
SELECT * FROM pets;
```

```text
CREATE TABLE

INSERT 0 1

  name   | species | age
---------+---------+-----
 Biscuit | dog     |   3
(1 row)
```

`CREATE TABLE` answers with the word `CREATE TABLE` when it works, and `INSERT 0 1` means
"inserted 1 row" (the `0` is a historical leftover you can ignore).

This table works, but it accepts nonsense. Watch:

```sql
-- db: empty
CREATE TABLE pets (
  name    text,
  species text,
  age     integer
);

INSERT INTO pets (name, species, age) VALUES (NULL, '', -40);
INSERT INTO pets (name, species, age) VALUES ('Biscuit', 'dog', 3);
INSERT INTO pets (name, species, age) VALUES ('Biscuit', 'dog', 3);
SELECT * FROM pets;
```

```text
  name   | species | age
---------+---------+-----
         |         | -40
 Biscuit | dog     |   3
 Biscuit | dog     |   3
(3 rows)
```

A pet with no name, an empty species and an age of minus forty, plus the same dog twice. The
database accepted all of it because we never told it the rules. The rest of this chapter is
about writing those rules down.

### Naming rules for tables and columns

- Use **lowercase `snake_case`**: `order_items`, `joined_on`. PostgreSQL folds unquoted names
  to lowercase, so `CREATE TABLE OrderItems` really creates `orderitems`.
- Avoid double-quoted names like `"OrderItems"`. Quoted names keep their case, and then you
  must quote them **forever**: `SELECT * FROM "OrderItems"`. ORMs that generate camelCase
  names cause exactly this pain.
- Avoid reserved words (`user`, `order`, `group`) as names. They work only when quoted. That
  is why the shop uses `orders`, not `order`.
- Pick plural or singular table names and stay consistent. This series uses plural.

:::tip IF NOT EXISTS
`CREATE TABLE IF NOT EXISTS pets (...)` does nothing (with a notice) if a table called `pets`
already exists. It is handy in setup scripts. Be careful: it does **not** check that the
existing table has the same columns. It only checks the name.
:::

## DEFAULT Values

:::eli10 A form that is already filled in
Some forms come with boxes already filled: "Country: India" or "Date: today". You can change
them, but if you leave them alone, the pre-filled value is used. A `DEFAULT` is that
pre-filled value for a column.
:::

When an `INSERT` does not mention a column, PostgreSQL uses the column's default. Without a
`DEFAULT`, the default is `NULL`. A default can be a constant or an expression such as
`now()` or `current_date`.

```sql
-- db: empty
CREATE TABLE tasks (
  title      text,
  done       boolean     DEFAULT false,
  priority   integer     DEFAULT 3,
  created_on date        DEFAULT DATE '2025-01-01'
);

INSERT INTO tasks (title) VALUES ('Water the plants');
INSERT INTO tasks (title, priority) VALUES ('Pay rent', 1);
INSERT INTO tasks (title, done) VALUES ('Old task', DEFAULT);
SELECT * FROM tasks;
```

```text
      title       | done | priority | created_on
------------------+------+----------+------------
 Water the plants | f    |        3 | 2025-01-01
 Pay rent         | f    |        1 | 2025-01-01
 Old task         | f    |        3 | 2025-01-01
(3 rows)
```

The word `DEFAULT` inside `VALUES` means "use the default for this column", which is handy
when you must list a column but want its default value.

:::note Defaults that run at insert time
A default like `created_at timestamptz DEFAULT now()` is evaluated **when each row is
inserted**, not when the table is created. We used a fixed date above only so the output is
the same every time you run it. In real tables, `DEFAULT now()` is the normal choice.
:::

## NOT NULL: This Box Must Be Filled In

By default every column allows `NULL` ("unknown", as you saw in the NULL chapter). `NOT NULL`
says "a value is required".

```sql
-- db: empty
-- expect: error
CREATE TABLE pets (
  name    text NOT NULL,
  species text NOT NULL
);

INSERT INTO pets (name, species) VALUES (NULL, 'cat');
INSERT INTO pets (species) VALUES ('cat');
SELECT count(*) FROM pets;
```

```text
CREATE TABLE

ERROR:  null value in column "name" of relation "pets" violates not-null constraint
DETAIL:  Failing row contains (null, cat).

ERROR:  null value in column "name" of relation "pets" violates not-null constraint
DETAIL:  Failing row contains (null, cat).

 count
-------
     0
(1 row)
```

Both inserts fail. The second is interesting: we did not mention `name`, so its default
(`NULL`) was used, and `NOT NULL` refused it.

:::tip Make NOT NULL your default habit
Start every column as `NOT NULL` and remove it only when you have a real reason for the value
to be unknown ("the customer has not told us their city"). Nullable columns spread
three-valued logic into every query that touches them. In the shop data, only a few columns
allow NULL on purpose: `customers.city`, `products.category_id`, `orders.shipped_at`,
`reviews.comment` and `employees.manager_id`.
:::

## Identity Columns: Numbering Rows Automatically

Most tables need an id: a number that names each row forever. You do not want to invent
those numbers yourself. An **identity column** asks PostgreSQL to hand out the next number
automatically.

:::eli10 The ticket machine at the deli counter
At a deli counter you pull a ticket: 41, 42, 43. Nobody chooses their own number and no two
people get the same one. If someone pulls ticket 44 and walks away, 44 is simply skipped.
An identity column is that ticket machine for rows.
:::

```sql
-- db: empty
CREATE TABLE members (
  id   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL
);

INSERT INTO members (name) VALUES ('Asha'), ('Ben'), ('Chen');
SELECT * FROM members;
```

```text
 id | name
----+------
  1 | Asha
  2 | Ben
  3 | Chen
(3 rows)
```

There are two flavours:

| Syntax | Can you supply your own id? |
|---|---|
| `GENERATED ALWAYS AS IDENTITY` | No (an error), unless you write `OVERRIDING SYSTEM VALUE` |
| `GENERATED BY DEFAULT AS IDENTITY` | Yes, your value wins; the counter is used only when you leave it out |

```sql
-- db: empty
-- expect: error
CREATE TABLE members (
  id   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL
);

INSERT INTO members (id, name) VALUES (100, 'Dev');
INSERT INTO members (id, name) OVERRIDING SYSTEM VALUE VALUES (100, 'Dev');
SELECT * FROM members;
```

```text
CREATE TABLE

ERROR:  cannot insert a non-DEFAULT value into column "id"
DETAIL:  Column "id" is an identity column defined as GENERATED ALWAYS.
HINT:  Use OVERRIDING SYSTEM VALUE to override.

INSERT 0 1

 id  | name
-----+------
 100 | Dev
(1 row)
```

Prefer `ALWAYS`: it stops application code from accidentally inventing ids. Use the
override only for special jobs such as copying data from an old system.

:::concept Under the hood: sequences, gaps and serial
An identity column is backed by a **sequence**, a tiny counter object inside the database.
Each insert calls "give me the next value". Sequences never go backwards and never wait for
your transaction to finish, so **gaps are normal**: if an insert fails or a transaction
rolls back, its number is used up anyway. Never rely on ids being gap-free (for invoice
numbers that must be gap-free, you need a different design).

Older tutorials use `serial` (`id serial PRIMARY KEY`). It is a legacy shortcut that creates
a sequence and a default. Identity columns (PostgreSQL 10+) are the SQL-standard
replacement: they handle permissions and copying tables better. Use identity in new code.
For tables that may grow past about 2.1 billion rows, use `bigint` instead of `integer`.
UUIDs are the other common choice for ids; Volume 2 compares them in depth.
:::

## PRIMARY KEY: The Row's Unique Name

A **primary key** is the column (or set of columns) that identifies each row. In PostgreSQL
it means two things at once: `NOT NULL` and `UNIQUE`. A table can have only one primary key,
and PostgreSQL builds an index for it automatically so lookups by id are fast.

```sql
-- db: empty
-- expect: error
CREATE TABLE countries (
  code char(2) PRIMARY KEY,
  name text NOT NULL
);

INSERT INTO countries VALUES ('IN', 'India'), ('JP', 'Japan');
INSERT INTO countries VALUES ('IN', 'Indonesia');
INSERT INTO countries VALUES (NULL, 'Nowhere');
```

```text
ERROR:  duplicate key value violates unique constraint "countries_pkey"
DETAIL:  Key (code)=(IN) already exists.

ERROR:  null value in column "code" of relation "countries" violates not-null constraint
DETAIL:  Failing row contains (null, Nowhere).
```

Notice the error message names the constraint: `countries_pkey`. PostgreSQL invented that
name for us. You will learn to choose your own names shortly.

### Composite primary keys

Sometimes no single column is unique, but a *combination* is. The shop's `order_items`
table uses `PRIMARY KEY (order_id, product_id)`: an order can contain many products and a
product can appear in many orders, but one product appears at most once per order. When the
key covers several columns, it is written as a separate line in the table definition
(a **table constraint**) instead of next to one column (a **column constraint**).

```sql
-- db: empty
-- expect: error
CREATE TABLE enrolments (
  student_id integer,
  course_id  integer,
  PRIMARY KEY (student_id, course_id)
);

INSERT INTO enrolments VALUES (1, 10), (1, 11), (2, 10);
INSERT INTO enrolments VALUES (1, 10);
```

```text
ERROR:  duplicate key value violates unique constraint "enrolments_pkey"
DETAIL:  Key (student_id, course_id)=(1, 10) already exists.
```

## UNIQUE: No Duplicates Allowed

`UNIQUE` says no two rows may have the same value in this column (or combination of
columns). Unlike a primary key, a table can have many unique constraints, and the columns
may allow `NULL`. The shop's `customers.email` is `UNIQUE`: two accounts cannot share an
email.

```sql
-- expect: error
INSERT INTO customers (name, email, country, joined_on)
VALUES ('Asha Again', 'asha@example.com', 'India', '2025-03-01');
```

```text
ERROR:  duplicate key value violates unique constraint "customers_email_key"
DETAIL:  Key (email)=(asha@example.com) already exists.
```

A multi-column unique constraint works like a composite key: `UNIQUE (room, starts_at)`
means "one booking per room per start time", while the same room at another time is fine.

:::warning UNIQUE allows many NULLs (by default)
NULL means "unknown", and two unknowns are not considered equal. So a `UNIQUE` column happily
stores many rows with `NULL`. If you want at most one NULL, PostgreSQL 15+ lets you write
`UNIQUE NULLS NOT DISTINCT`.
:::

```sql
-- db: empty
-- expect: error
CREATE TABLE badges (
  holder text,
  code   text UNIQUE,
  code2  text UNIQUE NULLS NOT DISTINCT
);

INSERT INTO badges VALUES ('a', NULL, 'x'), ('b', NULL, 'y');   -- fine: two NULL codes
INSERT INTO badges VALUES ('c', 'z', NULL), ('d', 'w', NULL);   -- fails: two NULL code2
SELECT * FROM badges;
```

```text
ERROR:  duplicate key value violates unique constraint "badges_code2_key"
DETAIL:  Key (code2)=(null) already exists.

 holder | code | code2
--------+------+-------
 a      |      | x
 b      |      | y
(2 rows)
```

:::tip Case-insensitive uniqueness
`UNIQUE (email)` treats `Asha@Example.com` and `asha@example.com` as different values. To
stop that, store emails in lowercase, or create a unique **index** on an expression:
`CREATE UNIQUE INDEX ON customers (lower(email));`. Indexes get their own chapters in
Volume 3; the `citext` (case-insensitive text) type is another option.
:::

## CHECK: Your Own Rules

A `CHECK` constraint is a yes/no condition every row must pass. You write it like a `WHERE`
condition. The shop uses `CHECK (price >= 0)` on products and `CHECK (rating BETWEEN 1 AND 5)`
on reviews.

```sql
-- expect: error
INSERT INTO products (name, category_id, price, stock, added_on)
VALUES ('Free Money Machine', 1, -5.00, 1, '2025-01-01');
```

```text
ERROR:  new row for relation "products" violates check constraint "products_price_check"
DETAIL:  Failing row contains (21, Free Money Machine, 1, -5.00, 1, 2025-01-01).
```

A check can mention several columns. Then it is written as a table constraint:

```sql
-- db: empty
-- expect: error
CREATE TABLE events (
  title     text NOT NULL CHECK (length(title) BETWEEN 3 AND 100),
  starts_on date NOT NULL,
  ends_on   date NOT NULL,
  seats     integer NOT NULL CHECK (seats > 0),
  CHECK (ends_on >= starts_on)
);

INSERT INTO events VALUES ('Workshop', '2025-05-02', '2025-05-01', 20);
INSERT INTO events VALUES ('Workshop', '2025-05-01', '2025-05-02', 20);
SELECT title, seats FROM events;
```

```text
ERROR:  new row for relation "events" violates check constraint "events_check"
DETAIL:  Failing row contains (Workshop, 2025-05-02, 2025-05-01, 20).

INSERT 0 1

  title   | seats
----------+-------
 Workshop |    20
(1 row)
```

:::warning A CHECK passes when the answer is NULL
A check only rejects a row when the condition is **false**. If it is **unknown** (because a
value is NULL), the row is accepted. So `CHECK (age >= 0)` on a nullable `age` column
lets `NULL` through. Add `NOT NULL` if the value is required. This is three-valued logic from
the NULL chapter, showing up in your schema.
:::

```sql
-- db: empty
CREATE TABLE people (name text, age integer CHECK (age >= 0));
INSERT INTO people VALUES ('Mystery', NULL);
SELECT * FROM people;
```

```text
  name   | age
---------+-----
 Mystery |
(1 row)
```

:::concept What a CHECK cannot do
A check looks at **one row at a time**. It cannot look at other rows ("no more than 30
students per class") or other tables ("the product must be in stock"). Those rules need a
unique constraint, a foreign key, an exclusion constraint (Volume 3), a trigger (Volume 2) or
a transaction in your application. Also keep checks **immutable**: a check that calls
`now()` gives different answers on different days, and PostgreSQL only re-checks a row when
that row changes.
:::

## FOREIGN KEY: Links That Cannot Break

:::eli10 A library card must belong to a real member
A library will not lend a book to card number 999 if no member has card 999. And it will not
delete a member's record while they still have books out. A **foreign key** is that rule
between two tables: a value in one table must exist in another table.
:::

A **foreign key** (FK) says "this column's value must match a primary key (or unique) value
in another table". The table that points is the **child** (or *referencing* table); the
table pointed to is the **parent** (or *referenced* table). In the shop, `orders.customer_id`
`REFERENCES customers (id)`: every order must belong to a real customer.

```mermaid
flowchart LR
  A["orders - child"] -->|"customer_id must exist in"| B["customers - parent"]
  C["order_items - child"] -->|"order_id must exist in"| D["orders - parent"]
```

The database protects the link from **both** sides:

```sql
-- expect: error
-- 1) A child row that points to nobody is refused
INSERT INTO orders (customer_id, status, ordered_at) VALUES (999, 'pending', now());

-- 2) A parent row that still has children cannot be deleted
DELETE FROM customers WHERE id = 1;
```

```text
ERROR:  insert or update on table "orders" violates foreign key constraint "orders_customer_id_fkey"
DETAIL:  Key (customer_id)=(999) is not present in table "customers".

ERROR:  update or delete on table "customers" violates foreign key constraint "orders_customer_id_fkey" on table "orders"
DETAIL:  Key (id)=(1) is still referenced from table "orders".
```

A NULL in a foreign key column is allowed (unless the column is `NOT NULL`) and means "not
linked to anything". That is how the "Smart Watch" product has no category.

### ON DELETE and ON UPDATE actions

What should happen to children when their parent is deleted (or its key changes)? You choose
with `ON DELETE` and `ON UPDATE`:

| Action | When the parent row is deleted… | Typical use |
|---|---|---|
| `NO ACTION` (default) | Refuse, if children still exist (checked at end of statement) | Most links |
| `RESTRICT` | Refuse, immediately, even if the constraint is deferred | Same, stricter |
| `CASCADE` | Delete the children too | Parts that cannot live alone |
| `SET NULL` | Set the child's FK column to NULL | Optional links |
| `SET DEFAULT` | Set the child's FK column to its default | Rare |

The shop uses `CASCADE` from `order_items` to `orders`: an order line makes no sense without
its order, so deleting an order deletes its lines.

```sql
SELECT count(*) AS lines_before FROM order_items WHERE order_id = 1;
DELETE FROM orders WHERE id = 1;
SELECT count(*) AS lines_after FROM order_items WHERE order_id = 1;
```

```text
 lines_before
--------------
            2
(1 row)

DELETE 1

 lines_after
-------------
           0
(1 row)
```

Here is `SET NULL` for an optional link: when a team is deleted, its players stay but become
team-less.

```sql
-- db: empty
CREATE TABLE teams (
  id   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL
);
CREATE TABLE players (
  id      integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name    text NOT NULL,
  team_id integer REFERENCES teams (id) ON DELETE SET NULL
);

INSERT INTO teams (name) VALUES ('Red'), ('Blue');
INSERT INTO players (name, team_id) VALUES ('Ana', 1), ('Bo', 1), ('Cy', 2);
DELETE FROM teams WHERE name = 'Red';
SELECT * FROM players ORDER BY id;
```

```text
 id | name | team_id
----+------+---------
  1 | Ana  |
  2 | Bo   |
  3 | Cy   |       2
(3 rows)
```

:::warning CASCADE can delete far more than you expect
Cascades chain. If `customers → orders` were also `ON DELETE CASCADE`, deleting one customer
would silently delete their orders, which deletes their order items. Use `CASCADE` only for
true "part of" relationships. For business records (customers, orders, invoices) prefer the
default and handle deletion on purpose, often as a "soft delete" (Volume 2).
:::

`ON UPDATE` works the same way for changes to the parent's key. With identity ids that never
change, you rarely need it. It matters for natural keys like country codes:
`REFERENCES countries (code) ON UPDATE CASCADE` follows a renamed code into every child row.

:::concept Under the hood: foreign keys need an index on the child side
PostgreSQL automatically indexes the **parent** side (it must be a primary key or unique).
It does **not** index the **child** column. When you delete a customer, PostgreSQL must
search `orders` for rows with that `customer_id`. Without an index on `orders.customer_id`,
that is a full scan of `orders` for every deleted customer. Joins on the FK need the same
index. Rule of thumb: create an index on every foreign key column of a big table
(`CREATE INDEX ON orders (customer_id);`). Volume 3 explains why in detail.
:::

## Naming Your Constraints

Every constraint has a name. If you do not give one, PostgreSQL makes one up:
`products_price_check`, `orders_customer_id_fkey`, `customers_email_key`. Those are okay, but
your own names can carry meaning, and they appear in every error message your application
receives.

```sql
-- db: empty
-- expect: error
CREATE TABLE accounts (
  id      integer GENERATED ALWAYS AS IDENTITY,
  email   text NOT NULL,
  balance numeric(12, 2) NOT NULL DEFAULT 0,
  CONSTRAINT accounts_pk PRIMARY KEY (id),
  CONSTRAINT accounts_email_unique UNIQUE (email),
  CONSTRAINT accounts_no_overdraft CHECK (balance >= 0)
);

INSERT INTO accounts (email, balance) VALUES ('x@example.com', -10);
```

```text
ERROR:  new row for relation "accounts" violates check constraint "accounts_no_overdraft"
DETAIL:  Failing row contains (1, x@example.com, -10.00).
```

`accounts_no_overdraft` tells a developer reading the logs exactly which rule broke.
A common pattern is `table_column_kind`: `orders_customer_id_fk`, `users_email_unique`,
`events_dates_check`.

Applications use these names and error codes to show friendly messages. Every PostgreSQL error
has a five-character **SQLSTATE** code. The ones you will meet most:

| Code | Name | Meaning |
|---|---|---|
| `23502` | not_null_violation | A required value was missing |
| `23503` | foreign_key_violation | A link points to nothing, or a parent still has children |
| `23505` | unique_violation | A duplicate value |
| `23514` | check_violation | A CHECK condition was false |

In Node.js with the `pg` driver (Volume 4), the error object carries both:

```js
import pg from "pg";
const pool = new pg.Pool();

try {
  await pool.query("INSERT INTO accounts (email) VALUES ($1)", ["x@example.com"]);
} catch (err) {
  if (err.code === "23505" && err.constraint === "accounts_email_unique") {
    console.log("That email is already registered."); // friendly message for the form
  } else {
    throw err;
  }
}
```

## Deferrable Constraints (A First Look)

Normally a constraint is checked straight after each statement. Sometimes you need to break a
rule *for a moment* inside a transaction and fix it before you finish. (A **transaction** is
a group of statements that succeed or fail together, between `BEGIN` and `COMMIT`; Volume 2
covers them fully.)

:::eli10 Swapping two seats
Two friends want to swap seats 1 and 2 in a theatre where every seat may hold only one
person. If Ana moves to seat 2 first, for a moment two people are in seat 2. That breaks the
rule, even though after Bo moves to seat 1 everything is fine again. A **deferrable**
constraint says "check the rule when the swap is complete, not in the middle".
:::

```sql
-- db: empty
CREATE TABLE seats (
  person text PRIMARY KEY,
  seat   integer NOT NULL,
  CONSTRAINT seats_seat_unique UNIQUE (seat) DEFERRABLE INITIALLY DEFERRED
);
INSERT INTO seats VALUES ('Ana', 1), ('Bo', 2);

BEGIN;
UPDATE seats SET seat = 2 WHERE person = 'Ana';   -- two people in seat 2 for a moment
UPDATE seats SET seat = 1 WHERE person = 'Bo';
COMMIT;                                            -- the check runs here, and passes

SELECT * FROM seats ORDER BY seat;
```

```text
 person | seat
--------+------
 Bo     |    1
 Ana    |    2
(2 rows)
```

Without `DEFERRABLE`, the first `UPDATE` would fail at once. The options are:

- `NOT DEFERRABLE` (the default): checked after every statement. Fastest.
- `DEFERRABLE INITIALLY IMMEDIATE`: checked after every statement, but a transaction may
  postpone it with `SET CONSTRAINTS seats_seat_unique DEFERRED;`.
- `DEFERRABLE INITIALLY DEFERRED`: checked at `COMMIT` unless told otherwise.

Only `UNIQUE`, `PRIMARY KEY`, `FOREIGN KEY` and `EXCLUDE` constraints can be deferrable.
`NOT NULL` and `CHECK` are always immediate. Deferred foreign keys are the classic way to
insert two rows that point at each other (a circular reference) in one transaction.

## ALTER TABLE: Changing a Table That Already Exists

Real tables evolve. A new feature needs a column, a column needs a better name, a rule
needs adding. `ALTER TABLE` does all of that without recreating the table.

```sql
-- db: empty
CREATE TABLE books (
  id    integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title text NOT NULL,
  pages text
);
INSERT INTO books (title, pages) VALUES ('Dune', '412'), ('Emma', '474');

ALTER TABLE books ADD COLUMN author text;               -- NULL for the old rows
ALTER TABLE books ADD COLUMN in_stock boolean NOT NULL DEFAULT true;
ALTER TABLE books RENAME COLUMN title TO book_title;
ALTER TABLE books ALTER COLUMN pages TYPE integer USING pages::integer;
ALTER TABLE books ADD CONSTRAINT books_pages_positive CHECK (pages > 0);
ALTER TABLE books DROP COLUMN author;

SELECT * FROM books ORDER BY id;
```

```text
 id | book_title | pages | in_stock
----+------------+-------+----------
  1 | Dune       |   412 | t
  2 | Emma       |   474 | t
(2 rows)
```

The common `ALTER TABLE` actions:

| Goal | Command |
|---|---|
| Add a column | `ADD COLUMN name type [constraints]` |
| Remove a column | `DROP COLUMN name` |
| Rename a column / table | `RENAME COLUMN a TO b` / `RENAME TO new_name` |
| Change a type | `ALTER COLUMN c TYPE t USING expression` |
| Add / remove a default | `ALTER COLUMN c SET DEFAULT v` / `DROP DEFAULT` |
| Require / allow NULL | `ALTER COLUMN c SET NOT NULL` / `DROP NOT NULL` |
| Add / remove a constraint | `ADD CONSTRAINT name …` / `DROP CONSTRAINT name` |

Adding a constraint checks **all existing rows**. If any row breaks the rule, the `ALTER`
fails and nothing changes:

```sql
-- expect: error
ALTER TABLE customers ALTER COLUMN city SET NOT NULL;
ALTER TABLE products ADD CONSTRAINT products_in_stock CHECK (stock > 0);
```

```text
ERROR:  column "city" of relation "customers" contains null values

ERROR:  check constraint "products_in_stock" of relation "products" is violated by some row
```

Two customers have no city and two products have zero stock, so both rules are refused.
Fix the data first, or decide the rule is wrong.

:::warning ALTER TABLE on a busy production table
Many `ALTER TABLE` forms take a strong lock: while they run, nobody can read or write the
table. On a small table that is milliseconds. On a table with 100 million rows, changing a
column type rewrites every row and can block your site for minutes. Adding a constraint with
`NOT VALID` and then running `VALIDATE CONSTRAINT` separately avoids most of the pain. Volume
4 is all about doing these changes safely ("zero-downtime migrations").
:::

## DROP TABLE: Removing a Table

`DROP TABLE name;` deletes the table, its data, its indexes and its constraints. There is no
undo (outside a transaction). `DROP TABLE IF EXISTS name;` does not complain when the table
is missing.

PostgreSQL refuses to drop a table that other tables depend on:

```sql
-- expect: error
DROP TABLE customers;
```

```text
ERROR:  cannot drop table customers because other objects depend on it
DETAIL:  constraint orders_customer_id_fkey on table orders depends on table customers
constraint reviews_customer_id_fkey on table reviews depends on table customers
HINT:  Use DROP ... CASCADE to drop the dependent objects too.
```

`DROP TABLE customers CASCADE;` would work, by removing the foreign key **constraints** on
`orders` and `reviews` (not their rows). That leaves orphaned data with no protection, so read
the `DETAIL` lines before you ever add `CASCADE`.

:::tip Transactional DDL is a superpower
In PostgreSQL, `CREATE`, `ALTER` and `DROP` can run inside a transaction and be rolled back.
`BEGIN; DROP TABLE reviews; ROLLBACK;` leaves `reviews` exactly as it was. Many other
databases (MySQL, Oracle) commit DDL immediately. This makes PostgreSQL migrations much
safer, as Volume 4 shows.
:::

```sql
BEGIN;
DROP TABLE reviews;
ROLLBACK;
SELECT count(*) AS reviews_still_here FROM reviews;
```

```text
 reviews_still_here
--------------------
                 18
(1 row)
```

## Schemas and search_path

:::eli10 Folders for tables
Your computer would be a mess if every file lived on the desktop. Folders let you have
`work/report.txt` and `school/report.txt` side by side. A **schema** is a folder for tables
inside one database.
:::

A PostgreSQL **database** contains **schemas**, and schemas contain tables (plus views,
functions and other objects). Every new database has a schema called `public`, and that is
where the shop tables live. You can make more:

```sql
CREATE SCHEMA billing;

CREATE TABLE billing.invoices (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id integer NOT NULL REFERENCES public.customers (id),
  total       numeric(10, 2) NOT NULL CHECK (total >= 0)
);

INSERT INTO billing.invoices (customer_id, total) VALUES (1, 1524.98);
SELECT i.id, c.name, i.total
FROM billing.invoices AS i
JOIN customers AS c ON c.id = i.customer_id;
```

```text
 id |    name    |  total
----+------------+---------
  1 | Asha Patel | 1524.98
(1 row)
```

(The `JOIN` at the end combines rows from two tables; the Joins chapter explains it.)
`billing.invoices` is a **qualified name**: schema, dot, table. When you write an unqualified
name like `customers`, PostgreSQL searches the schemas listed in **`search_path`**, in order,
and uses the first match:

```sql
CREATE SCHEMA billing;
CREATE TABLE billing.invoices (id integer, total numeric);
INSERT INTO billing.invoices VALUES (1, 99.50);

SHOW search_path;
SET search_path = billing, public;
SELECT * FROM invoices;          -- found in billing
SELECT count(*) FROM customers;  -- still found in public
```

```text
 search_path
-------------
 public
(1 row)

SET

 id | total
----+-------
  1 | 99.50
(1 row)

 count
-------
    12
(1 row)
```

Schemas are useful for grouping a large app (`billing`, `auth`, `analytics`), for giving
different teams different permissions (Volume 3), and for some multi-tenant designs
(Volume 2). Small apps usually live happily in `public`.

:::note Where the system tables live
PostgreSQL's own catalog tables live in a schema called `pg_catalog`, which is always
searched. The SQL-standard `information_schema` offers a portable view of the same facts.
For example, `SELECT column_name, data_type FROM information_schema.columns WHERE
table_name = 'products';` lists a table's columns. GUI tools and the psql `\d` command use
these catalogs.
:::

## Temporary Tables

A **temporary table** exists only for your current session (your connection). It is
invisible to other connections and is dropped automatically when you disconnect. It is a
scratch pad for multi-step work: load rows, clean them, then copy the result into a real
table.

```sql
CREATE TEMP TABLE big_spenders AS
SELECT o.customer_id, sum(oi.quantity * oi.unit_price) AS spent
FROM orders AS o
JOIN order_items AS oi ON oi.order_id = o.id
WHERE o.status <> 'cancelled'
GROUP BY o.customer_id;

SELECT * FROM big_spenders WHERE spent > 1500 ORDER BY spent DESC;
```

```text
 customer_id |  spent
-------------+---------
           7 | 2597.00
          11 | 2499.99
           1 | 1931.94
(3 rows)
```

(`GROUP BY` and `sum` come in the Aggregation chapter. Here, the point is that
`CREATE TABLE … AS SELECT` builds a new table from a query result.)

Useful details:

- `ON COMMIT DROP` drops the temp table at the end of the transaction; `ON COMMIT DELETE
  ROWS` empties it.
- Temp tables live in a private schema (`pg_temp_N`) that is searched **first**, so a temp
  table called `customers` hides the real one for your session. Avoid reusing real names.
- They skip the write-ahead log, so they are faster to fill, but they are not crash-safe.
- With connection poolers (Volume 3), "your session" may be shared or swapped between
  requests, so temp tables in web apps need care.

## Constraints Are Your Safety Net

:::eli10 The guard at the door
Your app's form checks are like a polite sign that says "please wipe your feet". Database
constraints are the guard at the door who physically stops muddy boots. Signs help most
people. The guard stops everyone, every time, including the people who never saw the sign.
:::

Frontend developers already validate input in forms, and backend code validates it again.
Why repeat the rules in the database?

1. **Many doors.** Data arrives from your API, an admin script, a data import, a second
   service written by another team, and a developer running SQL by hand. Only the database
   sees every write.
2. **Race conditions.** Code that does "check if the email exists, then insert" can be beaten
   by two requests arriving at the same millisecond: both checks pass, both insert. A
   `UNIQUE` constraint is checked atomically inside the database, so the second insert fails.
3. **Bugs happen.** A refactor removes a validation line. The constraint still holds.
4. **Constraints document the model.** Reading `CHECK (rating BETWEEN 1 AND 5)` tells a new
   teammate a fact that otherwise hides in some validation file.
5. **The planner uses them.** A unique constraint tells PostgreSQL that a lookup returns at
   most one row, and lets it skip a `LEFT JOIN` whose columns you never use, because the
   join cannot add or remove rows.

Keep validation in the app too, for friendly, early messages. Treat the database constraints
as the final, unbreakable layer. Bad data that gets in is expensive: it breaks reports,
crashes code that assumed "every order has a customer", and is painful to clean.

Here is a well-protected table that uses most of this chapter:

```sql
-- db: empty
CREATE TABLE gym_members (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email      text NOT NULL,
  full_name  text NOT NULL CHECK (length(trim(full_name)) > 0),
  plan       text NOT NULL DEFAULT 'basic' CHECK (plan IN ('basic', 'plus', 'pro')),
  monthly_fee numeric(6, 2) NOT NULL CHECK (monthly_fee >= 0),
  starts_on  date NOT NULL,
  ends_on    date,
  CONSTRAINT gym_members_email_unique UNIQUE (email),
  CONSTRAINT gym_members_dates_check CHECK (ends_on IS NULL OR ends_on > starts_on)
);

INSERT INTO gym_members (email, full_name, monthly_fee, starts_on)
VALUES ('ana@example.com', 'Ana Silva', 29.00, '2025-01-01');

SELECT id, email, plan, monthly_fee, ends_on FROM gym_members;
```

```text
 id |      email      | plan  | monthly_fee | ends_on
----+-----------------+-------+-------------+---------
  1 | ana@example.com | basic |       29.00 |
(1 row)
```

:::tip Use CHECK with IN for small fixed lists
`CHECK (plan IN ('basic', 'plus', 'pro'))` is a simple way to limit a column to a few values.
The shop uses the same trick for `orders.status`. Alternatives are a lookup table with a
foreign key (easy to add values, can hold extra info) and PostgreSQL `ENUM` types. Volume 2
compares the three.
:::

## Practice

:::question Q1. What does PRIMARY KEY combine, and how many can a table have?
**Answer:** A primary key is `NOT NULL` plus `UNIQUE` (and PostgreSQL creates an index for
it). A table has at most **one** primary key, though that key can span several columns (a
composite key such as `PRIMARY KEY (order_id, product_id)`).
:::

:::question Q2. Can a NULL pass `age integer CHECK (age >= 18)`?
**Answer:** Yes. `NULL >= 18` is unknown, and a check only rejects rows when the condition is
false. Add `NOT NULL` if age is required.
:::

:::question Q3. Column `code` is `text UNIQUE`. Do the rows NULL, NULL, 'A' and 'a' all fit?
**Answer:** Yes, all four rows are inserted. Plain `UNIQUE` allows any number of NULLs (two
unknowns are not equal), and `'A'` and `'a'` are different strings. Use `UNIQUE NULLS NOT
DISTINCT` (PostgreSQL 15+) to allow only one NULL, and a unique index on `lower(code)` for
case-insensitive uniqueness.
:::

:::question Q4. What is the difference between ON DELETE CASCADE and ON DELETE SET NULL?
**Answer:** When a parent row is deleted, `CASCADE` deletes the child rows too, while
`SET NULL` keeps the child rows and sets their foreign key column to NULL (the column must
allow NULL). Use CASCADE for parts that cannot exist alone (order lines); SET NULL for
optional links (a player whose team was disbanded).
:::

:::question Q5. Why can't the shop make `customers.city` NOT NULL right now?
**Answer:** `ALTER TABLE customers ALTER COLUMN city SET NOT NULL;` fails because adding a
constraint checks every existing row. Customers 6 (Fatima Khan) and 9
(Ivan Petrov) have a NULL city, so the new rule would already be broken. You must fill in
those values (or keep the column nullable) first.
:::

:::question Q6. GENERATED ALWAYS vs GENERATED BY DEFAULT: what is the difference?
**Answer:** With `GENERATED ALWAYS AS IDENTITY`, supplying your own id is an error unless
you write `OVERRIDING SYSTEM VALUE`. With `GENERATED BY DEFAULT AS IDENTITY`, a supplied id
is accepted and the sequence is used only when you omit the column. `ALWAYS` is safer
because applications cannot invent ids by mistake (which can later collide with the
sequence).
:::

:::question Q7. The app already checks for duplicate usernames. Why add UNIQUE?
**Answer:** Suppose the app runs "does this username exist?" before inserting. Two requests
can run the check at the same moment, both see "free", and both
insert. Only a constraint enforced inside the database is atomic. Other writers (scripts,
imports, other services) also skip your app's check. Keep the app check for a friendly
message, and rely on the constraint for correctness, catching error `23505`.
:::

:::question Q8. Which `targets` table does an unqualified name find?
**Answer:** Say you run `SET search_path = sales, public;` and both schemas contain a
`targets` table. `SELECT * FROM targets` reads `sales.targets`, because `sales` comes first in the search path. To read the
other one, qualify it: `public.targets`. (A temporary table with that name would win over
both, because the temp schema is searched first.)
:::

:::exercise Build a safe library catalogue
The local library is replacing its spreadsheet. They need two tables:

- `authors`: an id, a name (required, not blank), a country (optional).
- `books`: an id, an ISBN (required, unique, exactly 13 characters), a title (required), the
  author (required, must be a real author; an author with books cannot be deleted), the
  year published (between 1450 and 2100), and copies owned (zero or more, default 1).

Write the `CREATE TABLE` statements with named constraints, insert two authors and three
books, then prove that a book with an unknown author and a book with a duplicate ISBN are
both refused.

**Solution**

```sql
-- db: empty
-- expect: error
CREATE TABLE authors (
  id      integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name    text NOT NULL CONSTRAINT authors_name_not_blank CHECK (trim(name) <> ''),
  country text
);

CREATE TABLE books (
  id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  isbn      char(13) NOT NULL,
  title     text NOT NULL,
  author_id integer NOT NULL,
  published smallint CONSTRAINT books_year_range CHECK (published BETWEEN 1450 AND 2100),
  copies    integer NOT NULL DEFAULT 1 CONSTRAINT books_copies_not_negative
            CHECK (copies >= 0),
  CONSTRAINT books_isbn_unique UNIQUE (isbn),
  CONSTRAINT books_isbn_length CHECK (length(isbn) = 13),
  CONSTRAINT books_author_fk FOREIGN KEY (author_id) REFERENCES authors (id)
);

INSERT INTO authors (name, country)
VALUES ('Mary Shelley', 'UK'), ('Jules Verne', 'France');
INSERT INTO books (isbn, title, author_id, published) VALUES
  ('9780141439471', 'Frankenstein', 1, 1818),
  ('9780140449068', 'Twenty Thousand Leagues', 2, 1870),
  ('9780199552597', 'Around the World in Eighty Days', 2, 1872);

INSERT INTO books (isbn, title, author_id) VALUES ('9780000000001', 'Ghost', 99);
INSERT INTO books (isbn, title, author_id) VALUES ('9780141439471', 'Copy', 1);
SELECT count(*) AS books FROM books;
```

```text
ERROR:  insert or update on table "books" violates foreign key constraint "books_author_fk"
DETAIL:  Key (author_id)=(99) is not present in table "authors".

ERROR:  duplicate key value violates unique constraint "books_isbn_unique"
DETAIL:  Key (isbn)=(9780141439471) already exists.

 books
-------
     3
(1 row)
```

The foreign key `books_author_fk` uses the default `NO ACTION`, so deleting an author who
still has books is refused. `NOT NULL` on `author_id` makes the link required (a foreign key
alone allows NULL). `char(13)` pads short values with spaces, so the length check matters;
many teams prefer `text` plus `CHECK (isbn ~ '^[0-9]{13}$')`, which also rejects letters.
:::

:::exercise Evolve the shop's products table
The product team wants three changes to the sample shop's `products` table:

1. A new required column `sku` (stock-keeping unit, a product code). Existing products
   should get the code `'SKU-' || id`.
2. SKUs must be unique.
3. A product's price must be below 10,000.

Write the `ALTER TABLE` statements (in a transaction) and show the first three products.

**Solution**

```sql
BEGIN;
ALTER TABLE products ADD COLUMN sku text;
UPDATE products SET sku = 'SKU-' || id;
ALTER TABLE products ALTER COLUMN sku SET NOT NULL;
ALTER TABLE products ADD CONSTRAINT products_sku_unique UNIQUE (sku);
ALTER TABLE products ADD CONSTRAINT products_price_below_10k CHECK (price < 10000);
COMMIT;

SELECT id, sku, name, price FROM products ORDER BY id LIMIT 3;
```

```text
 id |  sku  |     name      |  price
----+-------+---------------+---------
  1 | SKU-1 | Laptop Pro 14 | 1499.00
  2 | SKU-2 | Laptop Air 13 |  999.00
  3 | SKU-3 | Phone X       |  799.00
(3 rows)
```

You cannot add a `NOT NULL` column without a default to a table that has rows (the old rows
would be NULL). So the column is added as nullable, filled with an `UPDATE` (the next
chapter), and only then made `NOT NULL`. This "add, backfill, then enforce" pattern is the
heart of safe migrations in Volume 4. Wrapping it in a transaction means that if any step
fails, none of the changes stay.
:::

:::exercise Choose the delete behaviour
A project-management app has `projects`, `tasks` (each task belongs to one project) and
`users`. Each task may have an `assignee_id` pointing to a user. The rules are:

- Deleting a project deletes its tasks.
- Deleting a user keeps their tasks but leaves them unassigned.

Create the three tables, add sample rows, delete one project and one user, and show what
remains.

**Solution**

```sql
-- db: empty
CREATE TABLE users (
  id   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL
);
CREATE TABLE projects (
  id   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL
);
CREATE TABLE tasks (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id  integer NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  assignee_id integer REFERENCES users (id) ON DELETE SET NULL,
  title       text NOT NULL
);

INSERT INTO users (name) VALUES ('Ana'), ('Bo');
INSERT INTO projects (name) VALUES ('Website'), ('Mobile app');
INSERT INTO tasks (project_id, assignee_id, title) VALUES
  (1, 1, 'Design home page'), (1, 2, 'Write copy'),
  (2, 1, 'Login screen'),     (2, 2, 'Push notifications');

DELETE FROM projects WHERE name = 'Website';
DELETE FROM users WHERE name = 'Bo';
SELECT id, project_id, assignee_id, title FROM tasks ORDER BY id;
```

```text
 id | project_id | assignee_id |       title
----+------------+-------------+--------------------
  3 |          2 |           1 | Login screen
  4 |          2 |             | Push notifications
(2 rows)
```

Deleting "Website" cascaded to tasks 1 and 2. Deleting Bo set task 4's `assignee_id` to
NULL. `project_id` is `NOT NULL` (a task must belong to a project) while `assignee_id`
allows NULL (a task may be unassigned): the nullability of each FK column matches its delete
rule.
:::

:::remember
- `CREATE TABLE` defines columns and types; constraints are the rules the database enforces
  on every write, from every source.
- Make columns `NOT NULL` by default; add `DEFAULT` for sensible pre-filled values.
- Use `GENERATED ALWAYS AS IDENTITY` for numeric ids (not legacy `serial`); expect gaps.
- `PRIMARY KEY` = NOT NULL + UNIQUE, one per table; `UNIQUE` allows many NULLs unless you use
  `NULLS NOT DISTINCT` (PostgreSQL 15+).
- `CHECK` rejects only **false**, not unknown, and looks at one row at a time.
- Foreign keys protect links from both sides; choose `NO ACTION`/`RESTRICT`, `CASCADE` or
  `SET NULL` deliberately, and index the child column.
- Name constraints (`accounts_no_overdraft`) so errors explain themselves; apps can
  react to SQLSTATE codes like `23505`.
- `ALTER TABLE` validates existing rows; on big tables it can lock, so learn the safe recipes
  in Volume 4. PostgreSQL DDL can be rolled back inside a transaction.
- Schemas are folders for tables; unqualified names are resolved through `search_path`.
  Temporary tables live only for your session.
:::
