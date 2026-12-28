# Keys

:::goals
- Explain primary, foreign, natural and compound keys
- Choose between counting numbers and UUIDs
- Decide what happens when something is deleted
- Avoid slow foreign keys
:::

## Every row needs a name

:::eli10 The number on the shirt
There are two boys named Max in a football team. The coach shouts "Max!" and both run. So everybody gets a number on the shirt. It never changes, even if Max gets a new haircut or a new name.
:::

The **primary key** identifies exactly one row. It must be unique, must not be empty, and should **never change**.

**Natural key**: something from real life, for example the e-mail or the ISBN. **Surrogate key**: an invented number that means nothing.

The standard: a surrogate key `id` as the primary key, **plus** a `UNIQUE` rule on the natural one:

```sql
-- db: empty
-- expect: error
CREATE TABLE customers (
  id    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email text NOT NULL UNIQUE
);
INSERT INTO customers (email) VALUES ('ana@example.com'), ('bo@example.com') RETURNING *;
INSERT INTO customers (id, email) VALUES (99, 'cy@example.com');
```

```text
 id |      email
----+-----------------
  1 | ana@example.com
  2 | bo@example.com
(2 rows)

ERROR:  cannot insert a non-DEFAULT value into column "id"
DETAIL:  Column "id" is an identity column defined as GENERATED ALWAYS.
HINT:  Use OVERRIDING SYSTEM VALUE to override.
```

Why not the e-mail itself? People change their e-mail, and then all tables that refer to it would have to be changed. Even "unchangeable" things such as tax numbers and ISBNs contain mistakes that are corrected later.

Exceptions: small lists with standard codes. `countries.code = 'DE'` and `currencies.code = 'EUR'` are good primary keys, short, stable and readable.

`GENERATED ALWAYS AS IDENTITY` is the modern form of `serial` and prevents that somebody inserts their own numbers by mistake.

## Counting number or UUID?

| | `bigint` | UUIDv4 | UUIDv7 |
|---|---|---|---|
| Size | 8 bytes | 16 | 16 |
| Can be guessed | yes | no | hardly |
| Who creates it | the database | anybody | anybody |
| Order in the index | at the end | everywhere (slow) | at the end |
| Several databases, offline apps | difficult | easy | easy |

```mermaid
flowchart TD
  A{"Is the ID visible outside?"} -- no --> B["bigint"]
  A -- yes --> C{"May people see how many there are?"}
  C -- yes --> B
  C -- no --> D["uuid, version 7"]
  A -- "created on the phone or in several systems" --> D
```

Why does the order matter? An index is sorted. New rows with random keys land everywhere, so many pages must be loaded and written. UUIDv7 begins with the time, so new rows stand at the end:

```sql
SELECT uuid_extract_version(uuidv7()) AS version, uuidv7() < uuidv7() AS sorted_by_time;
```

```text
 version | sorted_by_time
---------+----------------
       7 | t
(1 row)
```

(`uuidv7()` exists since PostgreSQL 18.) A frequent mixture: `bigint` inside for joins and an additional `public_id uuid` for the outside.

Gaps in counting numbers are normal: an insert that was rolled back has used its number. If you need numbers **without** gaps (invoices!), you need an own counter table that is locked in the same transaction.

## Foreign keys

A **foreign key** says: this number must exist over there.

```sql
-- expect: error
INSERT INTO orders (customer_id, status, ordered_at) VALUES (9999, 'paid', now());
```

```text
ERROR:  insert or update on table "orders" violates foreign key constraint "orders_customer_id_fkey"
DETAIL:  Key (customer_id)=(9999) is not present in table "customers".
```

Without this rule, sooner or later there are orders without a customer (*orphans*), because of a bug, a forgotten script, two processes at the same time. The app cannot guarantee it, the database can.

## What happens when something is deleted?

| Rule | Effect | Example |
|---|---|---|
| `RESTRICT` / `NO ACTION` | forbidden while something depends on it; the default | customer with orders |
| `CASCADE` | is deleted along | order → its items |
| `SET NULL` | the reference becomes empty | article → deleted editor |

```sql
-- db: empty
CREATE TABLE authors (id int PRIMARY KEY, name text);
CREATE TABLE posts (id int PRIMARY KEY, author_id int REFERENCES authors ON DELETE SET NULL);
CREATE TABLE comments (id int PRIMARY KEY, post_id int NOT NULL REFERENCES posts ON DELETE CASCADE);
INSERT INTO authors VALUES (1, 'Ana');
INSERT INTO posts VALUES (10, 1), (11, 1);
INSERT INTO comments VALUES (100, 10), (101, 10), (102, 11);

DELETE FROM authors WHERE id = 1;
DELETE FROM posts WHERE id = 10;
SELECT p.id AS post, p.author_id, count(c.id) AS comments
FROM posts p LEFT JOIN comments c ON c.post_id = p.id GROUP BY p.id;
```

```text
 post | author_id | comments
------+-----------+----------
   11 |           |        1
(1 row)
```

Use `CASCADE` only for real parts that have no meaning without the whole. A chain of cascades can delete a million rows with a single command. If in doubt, take `RESTRICT`.

:::warning Create the index for foreign keys yourself
PostgreSQL creates an index for the primary key, but **not** for the column that refers to it. Without it, deleting a customer has to search all orders, and the most usual join is slow. MySQL creates it automatically.
:::

This query finds foreign keys without an index:

```sql
SELECT c.conrelid::regclass AS table, a.attname AS column
FROM pg_constraint c
JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
WHERE c.contype = 'f'
  AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.conrelid AND i.indkey[0] = c.conkey[1])
ORDER BY 1, 2;
```

```text
    table    |   column
-------------+-------------
 categories  | parent_id
 products    | category_id
 orders      | customer_id
 order_items | product_id
 reviews     | customer_id
 reviews     | product_id
 employees   | manager_id
(7 rows)
```

So even our example shop could be better.

## Compound keys

Several columns together. Typical for linking tables:

```sql norun
CREATE TABLE order_items (
  order_id   bigint REFERENCES orders ON DELETE CASCADE,
  product_id bigint REFERENCES products,
  quantity   integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (order_id, product_id)          -- each product only once per order
);
```

The order matters: this index finds quickly "all items of an order", but not "all orders with this product". For that, you need a second index on `product_id`.

With several customers in one database (multi-tenant), a compound foreign key protects against mixing: `FOREIGN KEY (tenant_id, project_id) REFERENCES projects (tenant_id, id)`. Then a task of company A can never belong to a project of company B.

## Practice

:::question Q1. Why is an e-mail not a good primary key?
**Answer:** It can change, and then all references must be changed. Use an invented `id` and a unique rule for the e-mail.
:::

:::question Q2. What is the advantage of UUIDv7 over v4?
**Answer:** It begins with the time. New values are at the end of the index, so inserting stays fast.
:::

:::question Q3. What does ON DELETE CASCADE do, and when is it right?
**Answer:** It deletes the dependent rows as well. Right for real parts such as items of an order, wrong for things with their own value.
:::

:::question Q4. Does a foreign key create an index?
**Answer:** In PostgreSQL not on the referring column. You must create it yourself.
:::

:::question Q5. What does PRIMARY KEY (order_id, product_id) prevent?
**Answer:** That the same product is twice in one order. A higher amount belongs into `quantity`.
:::

:::exercise Choose the keys
(a) Countries. (b) Books in a library with several copies. (c) "Likes" on posts. (d) Invoices.

**Solution**

(a) `code char(2)` as the primary key. (b) `books (id, isbn UNIQUE)` and `copies (id, book_id, barcode UNIQUE)`; the copy is borrowed, not the book. (c) `PRIMARY KEY (post_id, user_id)`: a like only once, no own ID needed. (d) `id` internally, plus `number text UNIQUE` from a counter without gaps for each year.
:::

:::exercise What is deleted?
`users → orders → order_items`, `users → sessions`, `users → reviews`. Which rule do you choose for each?

**Solution**

`orders.user_id`: RESTRICT; invoices must be kept by law. Make the user anonymous instead of deleting. `order_items.order_id`: CASCADE. `sessions.user_id`: CASCADE; without the user, they are worthless. `reviews.user_id`: SET NULL and show "former customer", so that the average of the stars stays.
:::

:::remember
- Primary key: unique, never empty, never changes, means nothing.
- Natural keys additionally as `UNIQUE`.
- `bigint` inside, UUIDv7 if visible or created elsewhere.
- Foreign keys always, with a chosen delete rule and an index.
- Compound keys for linking tables; the order counts.
:::
