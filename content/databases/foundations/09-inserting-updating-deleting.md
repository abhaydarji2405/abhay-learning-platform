# Changing Data: INSERT, UPDATE, DELETE and UPSERT

:::goals
- Add rows with single and multi-row `INSERT`, `INSERT … SELECT` and `DEFAULT VALUES`
- Get generated ids and changed rows back in one round trip with `RETURNING`
- Change rows with `UPDATE` (including `UPDATE … FROM` another table) and remove them with `DELETE`, `DELETE … USING` and `TRUNCATE`
- Write race-safe "insert or update" logic with `INSERT … ON CONFLICT` and the `EXCLUDED` row
- Synchronise a table with a batch of changes using `MERGE` (PostgreSQL 15+)
- Build safety habits: run the SELECT first, wrap changes in a transaction, check the row count
:::

## The Big Picture: Four Verbs That Change Data

:::eli10 Pencil, eraser and a careful helper
Think of a table as a notebook. `INSERT` writes a new line. `UPDATE` rubs out part of a line
and writes something new. `DELETE` rubs out whole lines. `UPSERT` is a helper who says: "If
this name is already in the notebook, I'll update that line; if not, I'll add a new one."
The notebook is shared by the whole class, so the helper must be careful that two children
don't add the same name at the same moment.
:::

You already know these four actions from building web apps. They are the **CRUD**
operations, and each one maps to an HTTP method you have used in `fetch`:

| CRUD | SQL | Typical HTTP call |
|---|---|---|
| Create | `INSERT` | `POST /api/customers` |
| Read | `SELECT` | `GET /api/customers/7` |
| Update | `UPDATE` | `PATCH /api/customers/7` |
| Delete | `DELETE` | `DELETE /api/customers/7` |

Every example in this chapter starts from a fresh copy of the shop database, so feel free to
experiment: nothing you break here stays broken.

## INSERT: Adding Rows

### One row

```sql
INSERT INTO customers (name, email, city, country, joined_on)
VALUES ('Mei Lin', 'mei@example.com', 'Singapore', 'Singapore', '2025-03-01');

SELECT id, name, city FROM customers WHERE email = 'mei@example.com';
```

```text
INSERT 0 1

 id |  name   |   city
----+---------+-----------
 13 | Mei Lin | Singapore
(1 row)
```

The list after the table name says which columns you are filling, and `VALUES` gives the
values **in the same order**. `id` is not in the list because it is an identity column:
PostgreSQL hands out the next number (13). `INSERT 0 1` means one row was inserted.

:::warning Always list the columns
`INSERT INTO customers VALUES (…)` without a column list also works, but then the values must
match **every** column in table order. The day someone adds a column or reorders the table,
that statement breaks or, worse, puts values in the wrong columns. Always name the columns.
:::

### Many rows at once

One `INSERT` can add many rows. This is much faster than many single inserts, because the
database does the work in one statement (one network round trip, one transaction).

```sql
INSERT INTO categories (name, parent_id) VALUES
  ('Garden', NULL),
  ('Board Games', NULL),
  ('Tablets', 1);

SELECT id, name, parent_id FROM categories WHERE id > 9 ORDER BY id;
```

```text
INSERT 0 3

 id |    name     | parent_id
----+-------------+-----------
 10 | Garden      |
 11 | Board Games |
 12 | Tablets     |         1
(3 rows)
```

### All or nothing

A single statement is **atomic**: it either fully succeeds or changes nothing at all. If one
row of a multi-row insert breaks a rule, none of the rows are saved.

```sql
-- expect: error
INSERT INTO products (name, category_id, price, stock, added_on) VALUES
  ('Tablet 10',  1, 329.00,  10, '2025-04-01'),
  ('Tablet Pen', 1,  -9.99,  50, '2025-04-01'),   -- breaks CHECK (price >= 0)
  ('Tablet Case', 1, 25.00, 100, '2025-04-01');

SELECT count(*) AS products FROM products;
```

```text
ERROR:  new row for relation "products" violates check constraint "products_price_check"
DETAIL:  Failing row contains (22, Tablet Pen, 1, -9.99, 50, 2025-04-01).

 products
----------
       20
(1 row)
```

Still 20 products: "Tablet 10" was not saved either. You never end up with half a batch.

### RETURNING: get the new row back

When your API creates a customer, the frontend usually needs the new `id`. Instead of
inserting and then running a second query to find the row, add `RETURNING`:

```sql
INSERT INTO products (name, category_id, price, stock, added_on)
VALUES ('Tablet 10', 1, 329.00, 10, '2025-04-01'),
       ('Tablet Case', 6, 25.00, 100, '2025-04-01')
RETURNING id, name, price;
```

```text
 id |    name     | price
----+-------------+--------
 21 | Tablet 10   | 329.00
 22 | Tablet Case |  25.00
(2 rows)
```

`RETURNING` works on `INSERT`, `UPDATE`, `DELETE` and `MERGE`, and it can return any
expression, not only columns. It is one of PostgreSQL's most useful features for
application code:

```js
import pg from "pg";
const pool = new pg.Pool();

const { rows } = await pool.query(
  `INSERT INTO customers (name, email, country, joined_on)
   VALUES ($1, $2, $3, current_date)
   RETURNING id`,
  ["Mei Lin", "mei@example.com", "Singapore"]
);
console.log(rows[0].id); // the new customer's id, no second query needed
```

The `$1, $2, $3` placeholders send the values separately from the SQL text. Never build SQL
by gluing user input into a string; Volume 4 shows how that leads to SQL injection.

### Defaults: DEFAULT and DEFAULT VALUES

Columns you leave out get their `DEFAULT` (or NULL). You can also ask for the default
explicitly with the keyword `DEFAULT`, and if **every** column has a default, insert a whole
row with `DEFAULT VALUES`:

```sql
-- db: empty
CREATE TABLE visits (
  id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  page      text NOT NULL DEFAULT '/',
  logged_in boolean NOT NULL DEFAULT false
);

INSERT INTO visits DEFAULT VALUES;
INSERT INTO visits (page, logged_in) VALUES ('/cart', DEFAULT);
INSERT INTO visits (page, logged_in) VALUES ('/account', true);
SELECT * FROM visits;
```

```text
 id |   page   | logged_in
----+----------+-----------
  1 | /        | f
  2 | /cart    | f
  3 | /account | t
(3 rows)
```

### INSERT … SELECT: copy rows from a query

Instead of `VALUES`, an `INSERT` can take its rows from any `SELECT`. This is how you copy,
archive and transform data inside the database without sending it to your app and back.

```sql
CREATE TABLE cancelled_orders_archive (
  order_id    integer PRIMARY KEY,
  customer_id integer NOT NULL,
  ordered_at  timestamptz NOT NULL
);

INSERT INTO cancelled_orders_archive (order_id, customer_id, ordered_at)
SELECT id, customer_id, ordered_at
FROM orders
WHERE status = 'cancelled';

SELECT * FROM cancelled_orders_archive;
```

```text
INSERT 0 2

 order_id | customer_id |       ordered_at
----------+-------------+------------------------
        5 |           4 | 2025-02-10 11:20:00+00
       17 |           7 | 2025-06-20 21:50:00+00
(2 rows)
```

`INSERT 0 2`: the SELECT found two cancelled orders and both were copied. The columns of the
SELECT are matched to the insert's column list **by position**, not by name.

## UPDATE: Changing Rows

`UPDATE` has three parts: which table, the new values (`SET`), and which rows (`WHERE`).

```sql
UPDATE products
SET price = 899.00
WHERE id = 2
RETURNING id, name, price;
```

```text
 id |     name      | price
----+---------------+--------
  2 | Laptop Air 13 | 899.00
(1 row)
```

### Expressions and several columns

The new value can be any expression, and it can use the row's **current** values. Selling
two "Phone X" units means "stock minus two", whatever stock is now:

```sql
UPDATE products
SET stock = stock - 2
WHERE id = 3
RETURNING name, stock;
```

```text
  name   | stock
---------+-------
 Phone X |    38
(1 row)
```

Change several columns by separating them with commas. Here order 23 ships:

```sql
UPDATE orders
SET status = 'shipped',
    shipped_at = '2025-10-01 09:00+00'
WHERE id = 23
RETURNING id, status, shipped_at;
```

```text
 id | status  |       shipped_at
----+---------+------------------------
 23 | shipped | 2025-10-01 09:00:00+00
(1 row)
```

:::concept Every SET expression sees the old row
Inside one `UPDATE`, all expressions on the right of `=` read the row **as it was before the
update**. So `SET a = b, b = a` really swaps the two values, which would not work with two
lines of JavaScript (`a = b; b = a;`).

```sql
-- db: empty
CREATE TABLE pairs (a integer, b integer);
INSERT INTO pairs VALUES (1, 2);
UPDATE pairs SET a = b, b = a;
SELECT * FROM pairs;
```

```text
 a | b
---+---
 2 | 1
(1 row)
```
:::

### Seeing old and new values (PostgreSQL 18+)

Since PostgreSQL 18, `RETURNING` can show the row **before** and **after** the change with
`old.` and `new.`. Perfect for an audit message such as "price changed from X to Y":

```sql
UPDATE products
SET price = round(price * 1.10, 2)
WHERE category_id = 7
RETURNING name, old.price AS old_price, new.price AS new_price;
```

```text
           name            | old_price | new_price
---------------------------+-----------+-----------
 Learning SQL Step by Step |     39.99 |     43.99
 The Database Handbook     |     54.00 |     59.40
 JavaScript in Depth       |     44.50 |     48.95
(3 rows)
```

On older versions, plain `RETURNING` gives only the new values.

### UPDATE … FROM: using another table

Often the new values live in another table: a supplier's price list, an import file you
loaded, a lookup table. PostgreSQL's `UPDATE … FROM` joins the target table to other tables
and uses the matches:

```sql
UPDATE products AS p
SET price = v.new_price
FROM (VALUES (5, 11.99), (6, 22.00), (9, 54.99)) AS v (product_id, new_price)
WHERE p.id = v.product_id
RETURNING p.id, p.name, p.price;
```

```text
 id |       name        | price
----+-------------------+-------
  5 | USB-C Cable       | 11.99
  6 | Wireless Mouse    | 22.00
  9 | Bluetooth Speaker | 54.99
(3 rows)
```

`VALUES (…), (…) AS v (product_id, new_price)` is a tiny inline table with named columns.
The `WHERE` clause links it to `products`. You can join real tables the same way. Give every
Fiction book a 10% discount (the category name lives in `categories`):

```sql
UPDATE products AS p
SET price = round(p.price * 0.90, 2)
FROM categories AS c
WHERE c.id = p.category_id
  AND c.name = 'Fiction'
RETURNING p.name, p.price;
```

```text
       name        | price
-------------------+-------
 The Silent Harbor | 17.09
 Stars Over Lisbon | 13.95
(2 rows)
```

:::warning UPDATE … FROM with several matches
If a target row matches **more than one** row in the `FROM` tables, PostgreSQL updates it
only once, using **one of the matches, chosen unpredictably**. No error is raised. Make sure
the join matches at most one source row per target row (for example, join on a unique
column). The same logic could be written with a subquery:
`SET price = (SELECT new_price FROM price_list WHERE price_list.id = products.id)`, but be
careful: rows with no match then get `NULL`. Subqueries are covered in their own chapter.
:::

### The most dangerous query in SQL

```sql
BEGIN;
UPDATE products SET price = 0;      -- forgot the WHERE!
ROLLBACK;                            -- saved by the transaction

SELECT min(price), max(price) FROM products;
```

```text
BEGIN

UPDATE 20

ROLLBACK

  min  |   max
-------+---------
 12.99 | 1499.00
(1 row)
```

`UPDATE 20` means **every** product was set to zero. Without a `WHERE`, `UPDATE` and
`DELETE` touch every row in the table. Here a transaction saved us: `BEGIN` started it and
`ROLLBACK` threw all its changes away. The safety habits section at the end of this chapter
turns that into a routine.

## DELETE: Removing Rows

`DELETE FROM table WHERE condition` removes the matching rows. Like `UPDATE`, it works on
every row when there is no `WHERE`.

```sql
DELETE FROM reviews
WHERE rating <= 2
RETURNING id, product_id, rating, comment;
```

```text
 id | product_id | rating |          comment
----+------------+--------+---------------------------
 10 |          3 |      2 | Screen cracked in a week.
(1 row)
```

Foreign keys still protect you. A product that appears in orders cannot be deleted, because
the `order_items` rows would point to nothing:

```sql
-- expect: error
DELETE FROM products WHERE id = 1;
```

```text
ERROR:  update or delete on table "products" violates foreign key constraint "order_items_product_id_fkey" on table "order_items"
DETAIL:  Key (id)=(1) is still referenced from table "order_items".
```

But a product that was never ordered (and never reviewed) can go:

```sql
DELETE FROM products WHERE id = 20 RETURNING id, name;
```

```text
 id |    name
----+-------------
 20 | Smart Watch
(1 row)
```

### DELETE … USING: deleting based on another table

`DELETE … USING` is the delete version of `UPDATE … FROM`. Remove all order lines that
belong to cancelled orders:

```sql
DELETE FROM order_items AS oi
USING orders AS o
WHERE o.id = oi.order_id
  AND o.status = 'cancelled'
RETURNING oi.order_id, oi.product_id;
```

```text
 order_id | product_id
----------+------------
        5 |         16
       17 |          1
(2 rows)
```

### TRUNCATE: empty a whole table, fast

`TRUNCATE` removes **all** rows from a table. It does not look at rows one by one; it
throws away the table's storage and starts fresh, so it is almost instant even for huge
tables.

```sql
TRUNCATE reviews RESTART IDENTITY;
INSERT INTO reviews (product_id, customer_id, rating, created_at)
VALUES (1, 2, 5, '2025-12-01 10:00+00')
RETURNING id, product_id, rating;
```

```text
 id | product_id | rating
----+------------+--------
  1 |          1 |      5
(1 row)
```

`RESTART IDENTITY` resets the id counter, so the next review is number 1 again. If another
table has a foreign key pointing at the table, PostgreSQL refuses unless you truncate both
or add `CASCADE`:

```sql
-- expect: error
TRUNCATE orders;
```

```text
ERROR:  cannot truncate a table referenced in a foreign key constraint
DETAIL:  Table "order_items" references "orders".
HINT:  Truncate table "order_items" at the same time, or use TRUNCATE ... CASCADE.
```

| | `DELETE` | `TRUNCATE` |
|---|---|---|
| Removes | Rows matching `WHERE` (or all) | Always all rows |
| Speed on big tables | Row by row, slow | Near instant |
| `RETURNING`, row triggers | Yes | No |
| Resets identity | No | With `RESTART IDENTITY` |
| Inside a transaction | Can roll back | Can roll back (in PostgreSQL) |

Use `TRUNCATE` for staging tables, test databases and "start over" jobs. Use `DELETE` for
everything else.

:::concept Under the hood: UPDATE and DELETE do not erase in place
PostgreSQL never overwrites a row where it sits. An `UPDATE` writes a **new version** of the
row and marks the old version as dead; a `DELETE` just marks the row as dead. The dead
versions stay on disk until a background process called **VACUUM** cleans them up. This
design (called MVCC, multi-version concurrency control) lets readers keep reading the old
version while a writer works, with no waiting. The side effect: updating every row in a
big table temporarily doubles its size. Volume 3 covers MVCC and VACUUM in depth.
:::

## UPSERT: INSERT … ON CONFLICT

:::eli10 "Add to cart"
When you press "Add to cart" on a product that is already in your cart, the shop does not add
a second line; it increases the quantity of the existing line. That is an **upsert**:
*update* if it is there, *insert* if it is not.
:::

The naive way is two steps in application code: `SELECT` to check whether the row exists,
then `INSERT` or `UPDATE`. That has a race condition. Two requests check at the same moment,
both see "not there", and both insert: you get a duplicate or a unique-violation error.

PostgreSQL's `INSERT … ON CONFLICT` does the check and the action as one atomic step. It
needs a `UNIQUE` constraint or primary key to define what "already there" means. Let's build
a cart where `(user_id, product_id)` is the primary key:

```sql
-- db: empty
CREATE TABLE cart_items (
  user_id    integer NOT NULL,
  product_id integer NOT NULL,
  quantity   integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (user_id, product_id)
);
INSERT INTO cart_items VALUES (1, 10, 1);

-- Add product 10 again (already in the cart) and product 11 (new)
INSERT INTO cart_items (user_id, product_id, quantity)
VALUES (1, 10, 2), (1, 11, 1)
ON CONFLICT (user_id, product_id)
DO UPDATE SET quantity = cart_items.quantity + EXCLUDED.quantity;

SELECT * FROM cart_items ORDER BY product_id;
```

```text
 user_id | product_id | quantity
---------+------------+----------
       1 |         10 |        3
       1 |         11 |        1
(2 rows)
```

Read it piece by piece:

- `ON CONFLICT (user_id, product_id)` is the **conflict target**: the columns of the unique
  constraint to watch. (You may also name the constraint: `ON CONFLICT ON CONSTRAINT
  cart_items_pkey`.)
- `DO UPDATE SET …` runs instead of the insert, on the **existing** row.
- `EXCLUDED` is a special name for the row you **tried** to insert. `EXCLUDED.quantity` is
  2, and `cart_items.quantity` is the existing 1, so the result is 3.

### DO NOTHING: insert if new, otherwise skip

`ON CONFLICT DO NOTHING` silently skips rows that would be duplicates. It is perfect for
"subscribe this email to the newsletter" or "mark this notification as seen":

```sql
INSERT INTO customers (name, email, country, joined_on) VALUES
  ('Asha Patel', 'asha@example.com', 'India', '2025-06-01'),   -- email exists
  ('Noor Aziz',  'noor@example.com', 'UAE',   '2025-06-01')    -- new
ON CONFLICT (email) DO NOTHING
RETURNING id, name;
```

```text
 id |   name
----+-----------
 14 | Noor Aziz
(1 row)
```

Only the new row is returned: skipped rows produce no `RETURNING` output. `INSERT 0 1` (not
2) confirms one row was actually written. Notice Noor got id 14, not 13: the skipped
Asha row had already used up 13 (more on that in the gotchas below).

### Conditional updates and "was it inserted?"

`DO UPDATE` accepts a `WHERE` so you can update only when it makes sense, for example only if
the incoming price is newer. With PostgreSQL 18's `old` row in `RETURNING`, you can also tell
inserted rows from updated ones: for an inserted row there is no old version, so `old.sku`
is NULL.

```sql
-- db: empty
CREATE TABLE supplier_prices (
  sku        text PRIMARY KEY,
  price      numeric(10, 2) NOT NULL,
  updated_on date NOT NULL
);
INSERT INTO supplier_prices VALUES
  ('A-1', 10.00, '2025-05-01'),
  ('B-2', 20.00, '2025-05-01');

INSERT INTO supplier_prices (sku, price, updated_on) VALUES
  ('A-1', 11.00, '2025-06-01'),     -- newer: should update
  ('B-2', 18.00, '2025-04-01'),     -- older: should be ignored
  ('C-3', 30.00, '2025-06-01')      -- new: should insert
ON CONFLICT (sku) DO UPDATE
  SET price = EXCLUDED.price, updated_on = EXCLUDED.updated_on
  WHERE EXCLUDED.updated_on > supplier_prices.updated_on
RETURNING sku, price, (old.sku IS NULL) AS inserted;

SELECT * FROM supplier_prices ORDER BY sku;
```

```text
 sku | price | inserted
-----+-------+----------
 A-1 | 11.00 | f
 C-3 | 30.00 | t
(2 rows)

 sku | price | updated_on
-----+-------+------------
 A-1 | 11.00 | 2025-06-01
 B-2 | 20.00 | 2025-05-01
 C-3 | 30.00 | 2025-06-01
(3 rows)
```

`B-2` did not appear in `RETURNING`: the `WHERE` was false, so nothing happened to it.

:::warning ON CONFLICT gotchas
- **A matching unique constraint must exist.** `ON CONFLICT (name)` on a column with no
  unique constraint or unique index fails with "there is no unique or exclusion constraint
  matching the ON CONFLICT specification".
- **The same key twice in one statement fails** with `DO UPDATE`: "ON CONFLICT DO UPDATE
  command cannot affect row a second time". Remove duplicates from the input first.
- **Ids get used up.** The identity value is taken *before* the conflict is detected, so
  every skipped or updated row still burns a number. Ids will have gaps.
- **Other unique constraints still raise errors.** `ON CONFLICT (email)` handles only the
  email constraint; a different unique violation still fails the statement.
:::

```sql
-- db: empty
-- expect: error
CREATE TABLE tags (
  id   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE
);
INSERT INTO tags (name) VALUES ('sql');
INSERT INTO tags (name) VALUES ('sql') ON CONFLICT (name) DO NOTHING;   -- burns id 2
INSERT INTO tags (name) VALUES ('postgres');
INSERT INTO tags (name) VALUES ('x'), ('x')
ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name;
SELECT * FROM tags ORDER BY id;
```

```text
ERROR:  ON CONFLICT DO UPDATE command cannot affect row a second time
HINT:  Ensure that no rows proposed for insertion within the same command have duplicate constrained values.

 id |   name
----+----------
  1 | sql
  3 | postgres
(2 rows)
```

`postgres` got id 3, not 2, and the duplicate `'x'` rows were refused.

## MERGE: Synchronising a Table (PostgreSQL 15+)

:::eli10 Checking a delivery against the shelf list
A delivery truck arrives with a list of products and amounts. The shop worker goes down the
list: "This product is already on our shelf, so add to its stock. This one is brand new,
so make a new shelf label. This one says 'discontinued', so take its label down." `MERGE`
is that worker: it compares a list of incoming rows with a table and decides, row by row,
whether to update, insert, delete or do nothing.
:::

`MERGE` is the SQL-standard command for this. You give it a **target** table, a **source**
(a table, a query or a `VALUES` list), a join condition, and a list of `WHEN` rules:

```sql
MERGE INTO products AS p
USING (VALUES
  ('Phone X',        0.00,  15),     -- exists: add stock
  ('Webcam HD',      0.00,  10),     -- exists: add stock
  ('Tablet 10',    329.00,  20)      -- new: insert it
) AS d (name, price, qty)
ON p.name = d.name
WHEN MATCHED THEN
  UPDATE SET stock = p.stock + d.qty
WHEN NOT MATCHED THEN
  INSERT (name, category_id, price, stock, added_on)
  VALUES (d.name, 1, d.price, d.qty, '2025-12-01')
RETURNING merge_action() AS action, p.id, p.name, p.stock;
```

```text
 action | id |   name    | stock
--------+----+-----------+-------
 UPDATE |  3 | Phone X   |    55
 UPDATE | 19 | Webcam HD |    25
 INSERT | 21 | Tablet 10 |    20
(3 rows)
```

`merge_action()` and `RETURNING` on `MERGE` need PostgreSQL 17+. The rules:

- `WHEN MATCHED [AND condition] THEN UPDATE … | DELETE | DO NOTHING`: the source row found a
  target row.
- `WHEN NOT MATCHED [BY TARGET] [AND condition] THEN INSERT … | DO NOTHING`: the source row
  has no target row.
- `WHEN NOT MATCHED BY SOURCE [AND condition] THEN UPDATE … | DELETE | DO NOTHING`: a target
  row that no source row mentions (PostgreSQL 17+).
- Rules are tried in order; the first one whose condition is true wins.

Here is a full sync of a small price table from a supplier feed: update changed prices,
insert new items, delete items the supplier no longer sells.

```sql
-- db: empty
CREATE TABLE catalog (sku text PRIMARY KEY, price numeric(8, 2) NOT NULL);
INSERT INTO catalog VALUES ('A', 1.00), ('B', 2.00), ('C', 3.00);

MERGE INTO catalog AS t
USING (VALUES ('A', 1.00), ('B', 2.50), ('D', 4.00)) AS s (sku, price)
ON t.sku = s.sku
WHEN MATCHED AND t.price <> s.price THEN UPDATE SET price = s.price
WHEN MATCHED THEN DO NOTHING
WHEN NOT MATCHED THEN INSERT (sku, price) VALUES (s.sku, s.price)
WHEN NOT MATCHED BY SOURCE THEN DELETE
RETURNING merge_action() AS action, t.sku, t.price;

SELECT * FROM catalog ORDER BY sku;
```

```text
 action | sku | price
--------+-----+-------
 UPDATE | B   |  2.50
 DELETE | C   |  3.00
 INSERT | D   |  4.00
(3 rows)

 sku | price
-----+-------
 A   |  1.00
 B   |  2.50
 D   |  4.00
(3 rows)
```

`A` was unchanged (no row returned), `B` was updated, `D` inserted and `C` deleted because
the feed no longer lists it.

:::concept MERGE vs ON CONFLICT: which one?
They look similar, but they behave differently when many users write at once.

- `INSERT … ON CONFLICT` is designed for **concurrency**. If two sessions insert the same key
  at the same moment, one inserts and the other updates (or skips). It never fails with a
  duplicate-key error on the conflict target.
- `MERGE` decides "matched or not" from what it sees when it runs. If another session inserts
  the same key at the same moment, `MERGE` may try to insert too and fail with a unique
  violation. It is also not limited to unique keys and can delete.

Rule of thumb: use **ON CONFLICT** for single-row upserts from a web request (add to cart,
save settings, count a page view). Use **MERGE** for batch synchronisation (nightly import,
syncing a staging table) where you need several kinds of action and control concurrency
yourself.
:::

## Safety Habits for Changing Data

Changing data is where real damage happens. A wrong `SELECT` shows a wrong answer; a wrong
`UPDATE` destroys information. Senior engineers follow the same routine every time they
change data by hand.

### 1. Write the SELECT first

Write the `WHERE` clause as a `SELECT`, check the rows, and only then change `SELECT …` into
`UPDATE` or `DELETE`. Suppose support asks you to cancel every pending order placed before
November 2025:

```sql
SELECT id, customer_id, status, ordered_at
FROM orders
WHERE status = 'pending'
  AND ordered_at < '2025-11-01';
```

```text
 id | customer_id | status  |       ordered_at
----+-------------+---------+------------------------
 25 |          12 | pending | 2025-10-22 22:15:00+00
(1 row)
```

One row, exactly what was asked. Now reuse the same `WHERE`.

### 2. Use a transaction and check the count

```sql
BEGIN;

UPDATE orders
SET status = 'cancelled'
WHERE status = 'pending'
  AND ordered_at < '2025-11-01'
RETURNING id, status;

-- Expected 1 row. If the count is wrong, run ROLLBACK instead.
COMMIT;
```

```text
BEGIN

 id |  status
----+-----------
 25 | cancelled
(1 row)

COMMIT
```

Inside `BEGIN … COMMIT`, nobody else sees your changes until you commit, and `ROLLBACK`
undoes everything. In psql you can look at the result, run more `SELECT`s to double-check,
and then decide. If the database says `UPDATE 2000` when you expected 1, you roll back
instead of explaining it later.

### 3. More habits

- **Never write `UPDATE` or `DELETE` without `WHERE`** unless you truly mean every row. Some
  teams type the `WHERE` line first.
- **Use the primary key** in the `WHERE` when changing one row (`WHERE id = 23`), not a name
  that might match more rows than you think.
- **Use `RETURNING`** to see exactly what changed, and keep that output as a record.
- **Change big tables in batches** (for example 5,000 rows at a time). One giant `UPDATE`
  holds locks for a long time and creates lots of dead row versions. Volume 4 shows batch
  backfills.
- **Know your backups.** Before a risky manual fix in production, confirm a recent backup
  or snapshot exists (Volume 3).
- **Prefer code over hand edits.** A reviewed migration or script is safer than typing in a
  production psql session at midnight.

:::tip A psql safety net
psql has `\set AUTOCOMMIT off`. With it, every statement you type starts a transaction that
waits for your explicit `COMMIT`. Some engineers put this in their `~/.psqlrc` for
production connections so that nothing is ever saved by accident.
:::

## Practice

:::question Q1. A multi-row INSERT of 100 rows has one row that breaks a CHECK. How many are saved?
**Answer:** None. A single statement is atomic: if any row fails, the whole statement fails
and no rows are inserted.
:::

:::question Q2. What does RETURNING do, and why is it useful in an API?
**Answer:** `RETURNING` makes `INSERT`, `UPDATE`, `DELETE` or `MERGE` send back values from
the rows it changed, such as the generated `id`. An API can create a record and return it
to the frontend in one round trip, without a second `SELECT` (which could even find the
wrong row if other users are inserting at the same time).
:::

:::question Q3. A row has a = 5, b = 7. What does `SET a = a + b, b = a` leave?
**Answer:** `a = 12, b = 5`. Every expression in `SET` reads the old row: `a + b` is
`5 + 7 = 12`, and `b = a` uses the old `a`, which is 5.
:::

:::question Q4. In `INSERT … ON CONFLICT (sku) DO UPDATE SET price = EXCLUDED.price`, what is EXCLUDED?
**Answer:** `EXCLUDED` is the row you tried to insert, the one that was "excluded" because of
the conflict. The table name (`products.price`, for example) refers to the existing row. So
`SET price = EXCLUDED.price` overwrites the stored price with the incoming one.
:::

:::question Q5. Why is "SELECT to check, then INSERT" a bug in a busy app, and what fixes it?
**Answer:** Two requests can run the `SELECT` at the same moment, both find nothing, and both
insert, creating duplicates (or one fails with a unique violation). The fix is a `UNIQUE`
constraint plus `INSERT … ON CONFLICT`, which checks and writes in one atomic step.
:::

:::question Q6. DELETE FROM logs; vs TRUNCATE logs;: name three differences.
**Answer:** `TRUNCATE` (1) always removes all rows and cannot take a `WHERE`, (2) is near
instant because it does not visit rows one by one, and (3) does not fire row-level triggers
or support `RETURNING`. It can also reset identity counters with `RESTART IDENTITY` and needs
`CASCADE` (or listing the child tables) when other tables reference it. Both can be rolled
back inside a transaction in PostgreSQL.
:::

:::question Q7. When would you choose MERGE over INSERT … ON CONFLICT?
**Answer:** For batch synchronisation where you need several actions in one statement:
update matched rows, insert new ones, delete target rows missing from the source (`WHEN NOT
MATCHED BY SOURCE`, PostgreSQL 17+), or match on something that is not a unique key. For
concurrent single-row upserts from web requests, `ON CONFLICT` is safer because `MERGE` can
still fail with a unique violation when two sessions insert the same key at once.
:::

:::question Q8. An UPDATE … FROM matches one product to three price-list rows. What happens?
**Answer:** The product is updated once, using one of the three matching rows, chosen
unpredictably, and no error is raised. Make sure the source has at most one row per target
row (join on a unique column, or remove duplicates first).
:::

:::exercise Restock after a delivery
The warehouse received a delivery: 10 more "Phone Lite" (product 4), 25 more "Desk Lamp"
(product 18) and 5 more "Laptop Pro 14" (product 1). Both Phone Lite and Desk Lamp are
currently out of stock. Update the stock in one statement and return each product's name with
its old and new stock.

**Solution**

```sql
UPDATE products AS p
SET stock = p.stock + d.qty
FROM (VALUES (4, 10), (18, 25), (1, 5)) AS d (product_id, qty)
WHERE p.id = d.product_id
RETURNING p.name, old.stock AS old_stock, new.stock AS new_stock;
```

```text
     name      | old_stock | new_stock
---------------+-----------+-----------
 Laptop Pro 14 |        12 |        17
 Phone Lite    |         0 |        10
 Desk Lamp     |         0 |        25
(3 rows)
```

`UPDATE … FROM` joins `products` with an inline `VALUES` table, so one statement applies the
whole delivery atomically. `stock = p.stock + d.qty` adds to the current value instead of
overwriting it. The `old.`/`new.` syntax needs PostgreSQL 18; on older versions return just
`p.stock`.
:::

:::exercise Clean up abandoned pending orders
The business owner wants every order that is still `pending` deleted, together with its
order lines, and a list of what was removed. Do it safely: look first, then delete in a
transaction. Remember that `order_items` uses `ON DELETE CASCADE`.

**Solution**

```sql
SELECT o.id, o.customer_id, count(oi.product_id) AS lines
FROM orders AS o
LEFT JOIN order_items AS oi ON oi.order_id = o.id
WHERE o.status = 'pending'
GROUP BY o.id
ORDER BY o.id;

BEGIN;
DELETE FROM orders WHERE status = 'pending' RETURNING id, customer_id;
SELECT count(*) AS lines_left_for_pending FROM order_items
WHERE order_id IN (25, 26, 28);
COMMIT;
```

```text
 id | customer_id | lines
----+-------------+-------
 25 |          12 |     1
 26 |           4 |     1
 28 |           8 |     2
(3 rows)

BEGIN

 id | customer_id
----+-------------
 25 |          12
 26 |           4
 28 |           8
(3 rows)

 lines_left_for_pending
------------------------
                      0
(1 row)

COMMIT
```

The first query (it uses `GROUP BY` and `LEFT JOIN`, explained in the next two chapters)
shows three pending orders with four lines in total. The `DELETE` removes the three orders,
and the cascade removes their lines automatically, which the count proves before we commit.
:::

:::exercise Count product page views with an upsert
The product team wants a daily page-view counter. Each time someone opens a product page, the
API runs one statement that adds 1 to that product's count for that day, creating the row if
it does not exist yet. Create the table and simulate four page views (product 3 twice on
1 December, product 3 once on 2 December, product 8 once on 1 December).

**Solution**

```sql
CREATE TABLE product_views (
  product_id integer NOT NULL REFERENCES products (id),
  day        date    NOT NULL,
  views      integer NOT NULL DEFAULT 1,
  PRIMARY KEY (product_id, day)
);

INSERT INTO product_views (product_id, day) VALUES (3, '2025-12-01')
ON CONFLICT (product_id, day) DO UPDATE SET views = product_views.views + 1;
INSERT INTO product_views (product_id, day) VALUES (3, '2025-12-01')
ON CONFLICT (product_id, day) DO UPDATE SET views = product_views.views + 1;
INSERT INTO product_views (product_id, day) VALUES (3, '2025-12-02')
ON CONFLICT (product_id, day) DO UPDATE SET views = product_views.views + 1;
INSERT INTO product_views (product_id, day) VALUES (8, '2025-12-01')
ON CONFLICT (product_id, day) DO UPDATE SET views = product_views.views + 1;

SELECT p.name, v.day, v.views
FROM product_views AS v
JOIN products AS p ON p.id = v.product_id
ORDER BY v.day, p.name;
```

```text
            name             |    day     | views
-----------------------------+------------+-------
 Noise-Cancelling Headphones | 2025-12-01 |     1
 Phone X                     | 2025-12-01 |     2
 Phone X                     | 2025-12-02 |     1
(3 rows)
```

The primary key `(product_id, day)` defines "the same counter". The first view of a day
inserts a row with the default `views = 1`; every later view hits the conflict and adds 1.
Because the check and the write are one atomic statement, two simultaneous page views can
never create two rows or lose a count.
:::

:::exercise Merge a staff update file
HR sends a small file of employee changes: Ravi Kumar (id 10) gets a salary of 76,000, Emma
Wilson (id 11) leaves the company, and a new Sales Rep, "Leo Grant", joins under Grace Lee
(id 9) at 68,000 on 2025-12-01. Apply all three changes with one `MERGE`. Each source row
has an `action` column: `'update'`, `'leave'` or `'join'`.

**Solution**

```sql
MERGE INTO employees AS e
USING (VALUES
  (10,   'Ravi Kumar', 76000, 'update'),
  (11,   'Emma Wilson', NULL, 'leave'),
  (NULL, 'Leo Grant',  68000, 'join')
) AS s (id, name, salary, action)
ON e.id = s.id
WHEN MATCHED AND s.action = 'leave' THEN
  DELETE
WHEN MATCHED AND s.action = 'update' THEN
  UPDATE SET salary = s.salary
WHEN NOT MATCHED AND s.action = 'join' THEN
  INSERT (name, title, department, manager_id, salary, hired_on)
  VALUES (s.name, 'Sales Rep', 'Sales', 9, s.salary, '2025-12-01')
RETURNING merge_action() AS action, e.id, e.name, e.salary;
```

```text
 action | id |    name     |  salary
--------+----+-------------+----------
 UPDATE | 10 | Ravi Kumar  | 76000.00
 DELETE | 11 | Emma Wilson | 72000.00
 INSERT | 13 | Leo Grant   | 68000.00
(3 rows)
```

The `NULL` id never matches (`NULL = anything` is unknown), so Leo's row falls into `WHEN NOT
MATCHED`, and the identity column gives him id 13. The `AND s.action = …` conditions pick the
right rule for each matched row. Emma could be deleted because no employee lists her as
their manager; if someone did, the self-referencing foreign key would refuse the delete.
:::

:::remember
- `INSERT` adds rows; always list the columns; multi-row inserts are faster and atomic.
- `RETURNING` gives back generated ids and changed rows in the same round trip, and in
  PostgreSQL 18+ `old.` and `new.` show before and after values.
- `UPDATE … SET … WHERE` changes rows; every `SET` expression sees the old row;
  `UPDATE … FROM` and `DELETE … USING` bring in other tables (watch for multiple matches).
- No `WHERE` means every row. Write the `SELECT` first, use `BEGIN`/`ROLLBACK`, and check the
  row count before `COMMIT`.
- `TRUNCATE` empties a whole table almost instantly; it needs `CASCADE` when referenced and can
  reset identities.
- `INSERT … ON CONFLICT … DO NOTHING / DO UPDATE` is the race-safe upsert; it needs a unique
  constraint, and `EXCLUDED` is the row you tried to insert.
- `MERGE` (PostgreSQL 15+) synchronises a table with a source using `WHEN MATCHED / NOT
  MATCHED` rules; prefer `ON CONFLICT` for concurrent single-row upserts.
- PostgreSQL writes new row versions instead of overwriting; dead versions are cleaned up by
  VACUUM later.
:::
