# Tables, Keys and the Sample Shop Database

:::goals
- Describe a table precisely: rows, columns, types, and the rules a "good" table follows
- Explain primary keys and foreign keys, and watch the database enforce both
- Recognise one-to-one, one-to-many and many-to-many relationships, and build a junction table
- Get to know the sample shop database used in every chapter: all seven tables and how they connect
- Answer questions like "which customer placed order 4?" by following keys with your eyes, then in SQL
- Explain selection, projection and join, the three core ideas of relational algebra, in plain words
:::

## Tables, Rows and Columns, Properly

:::eli10 The school register again, with stricter rules
A school register has one row per student and one column per fact. Now add strict rules: every
student has a unique roll number, the "date of birth" column only accepts dates, and you can't
write two facts squashed into one box. Those rules are what turn a plain grid into a
**relational table**.
:::

In chapter 1 you met tables, rows and columns. Now let's be precise, because everything else
in this series builds on it.

A **table** stores facts about one kind of thing (customers, products, orders). It has:

- **Columns**, each with a **name** and a **data type**. The type restricts which values are
  allowed: `price` is a number, `joined_on` is a date, `email` is text. Chapter 6 covers the
  types.
- **Rows**, each describing one thing. Every row has a value (or a "no value" marker called
  `NULL`, chapter 7) for every column.

Codd's relational model used mathematical names for the same ideas. You'll see them in books
and documentation, so here is a translation table:

| Everyday SQL word | Formal relational word | Spreadsheet word |
|---|---|---|
| Table | Relation | Sheet |
| Row | Tuple | Row / record |
| Column | Attribute | Column / field |
| Data type | Domain | Cell format |
| Schema (of a table) | Relation schema / heading | Header row |

### The rules of a good table

1. **One table, one kind of thing.** Don't mix customers and products in one table.
2. **One value per cell.** A cell holds one value, not a list like `"Mumbai, Pune"`. (This
   is called being *atomic*, and it is the core of First Normal Form, Volume 2 chapter 6.)
3. **Every column has one type.** No numbers in some rows and words in others.
4. **Every row is uniquely identifiable.** Some column (or set of columns) tells rows apart.
   That's the primary key, next section.
5. **Row order means nothing.** A table is a *set* of rows, not a list. The database may
   return rows in any order unless you ask for one with `ORDER BY` (chapter 5).

:::warning Rows have no built-in order
Beginners often assume rows come back "in the order I inserted them". They often do on a small
fresh table, which makes the bug hard to spot. After updates, deletes or a change of query
plan, the order can change. If order matters, always write `ORDER BY`.
:::

## Primary Keys

:::eli10 Your roll number at school
There might be two students called "Sam Lee" in your school, but each has a different roll
number. When the teacher writes "roll number 17 was absent", there is no confusion about who
that means. A **primary key** is a table's roll number.
:::

A **primary key** (PK) is a column, or a set of columns, whose value is **unique** for every
row and is **never missing**. It is the row's permanent identity. Every table in the shop
database has one. Most use a column called `id` holding a number the database generates
automatically (1, 2, 3, …):

```sql
SELECT id, name, email
FROM customers
WHERE id = 3;
```
```text
 id |   name   |      email
----+----------+------------------
  3 | Chen Wei | chen@example.com
(1 row)
```

Because `id` is the primary key, `WHERE id = 3` is guaranteed to return **at most one row**.
That guarantee is what lets other tables point at a customer safely.

The database **enforces** the rule. Try to create a second row with an existing id, and it
refuses. (The shop tables generate ids automatically and normally refuse hand-written ids, so
this demonstration uses a small table of its own.)

```sql
-- db: empty
-- expect: error
CREATE TABLE students (
  roll_no integer PRIMARY KEY,
  name    text NOT NULL
);
INSERT INTO students VALUES (17, 'Sam Lee');
INSERT INTO students VALUES (17, 'Sam Lee');   -- same roll number again
INSERT INTO students VALUES (18, 'Sam Lee');   -- same name is fine, new key
SELECT * FROM students;
```
```text
CREATE TABLE

INSERT 0 1

ERROR:  duplicate key value violates unique constraint "students_pkey"
DETAIL:  Key (roll_no)=(17) already exists.

INSERT 0 1

 roll_no |  name
---------+---------
      17 | Sam Lee
      18 | Sam Lee
(2 rows)
```

Two students called Sam Lee are fine; two rows with roll number 17 are not.

### Natural keys, surrogate keys and composite keys

- A **natural key** is a real-world value that is already unique: an email address, a
  country code like `IN`, a book's ISBN. It *can* be the primary key.
- A **surrogate key** is a made-up value with no meaning outside the database, like the
  auto-generated `id`. Surrogate keys never need to change, even if a customer changes their
  email, so most tables use them as the primary key and keep natural keys as extra `UNIQUE`
  columns. The shop does exactly this: `customers.id` is the key, `customers.email` is unique.
- A **composite key** is made of two or more columns together. In `order_items`, the key is
  `(order_id, product_id)`: the same product can appear in many orders, and an order has many
  products, but each product appears at most **once per order**.

Volume 2, chapter 7 goes much deeper (bigint vs integer, UUIDs, public ids).

## Foreign Keys and Relationships

:::eli10 "See page 12"
In a recipe book, a recipe might say "make the tomato sauce from page 12" instead of
repeating the sauce recipe. That note is a **reference**. If someone tore out page 12, the
note would point at nothing. A **foreign key** is a reference from one table to another, and
the database makes sure the page it points to really exists.
:::

A **foreign key** (FK) is a column whose value must match a primary key (or unique column) in
another table, or in the same table. In the shop, every order has a `customer_id` that must
match some `customers.id`:

```sql
SELECT id, customer_id, status
FROM orders
WHERE id = 4;
```
```text
 id | customer_id |  status
----+-------------+-----------
  4 |           1 | delivered
(1 row)
```

Order 4 says "customer 1". It doesn't repeat Asha's name, email and city; it just points at
her row. This has big benefits:

- **No duplication.** If Asha changes her email, you update one row, and all her orders "see"
  the new email.
- **Integrity.** The database refuses an order for a customer who doesn't exist:

```sql
-- expect: error
INSERT INTO orders (customer_id, status, ordered_at)
VALUES (99, 'pending', '2025-12-01 10:00+00');
```

PostgreSQL replies (the long first line is wrapped here to fit the page):

```text
ERROR:  insert or update on table "orders" violates foreign key constraint
        "orders_customer_id_fkey"
DETAIL:  Key (customer_id)=(99) is not present in table "customers".
```

It also refuses the reverse: deleting a customer who still has orders, because that would
leave orders pointing at nothing (an **orphan**):

```sql
-- expect: error
DELETE FROM customers WHERE id = 1;
```

The reply (wrapped to fit the page):

```text
ERROR:  update or delete on table "customers" violates foreign key constraint
        "orders_customer_id_fkey" on table "orders"
DETAIL:  Key (id)=(1) is still referenced from table "orders".
```

You can choose other behaviours, such as deleting the orders automatically (`ON DELETE
CASCADE`, which the shop uses between `orders` and `order_items`). Chapter 8 covers these
options.

:::note The words "parent" and "child"
The table being pointed **at** (customers) is the **parent** or *referenced* table. The table
holding the foreign key (orders) is the **child** or *referencing* table. Children point to
parents, never the other way round.
:::

### One-to-many (1:N)

The most common relationship. One customer has **many** orders; each order belongs to
exactly **one** customer. The foreign key always lives on the "many" side (orders).

```text
customers                     orders
+----+-------------+          +----+-------------+-----------+
| id | name        |          | id | customer_id | status    |
+----+-------------+          +----+-------------+-----------+
|  1 | Asha Patel  | <------- |  1 |           1 | delivered |
|    |             | <------- |  4 |           1 | delivered |
|    |             | <------- | 12 |           1 | shipped   |
|  2 | Ben Carter  | <------- |  2 |           2 | delivered |
+----+-------------+          +----+-------------+-----------+
```

Other one-to-many pairs in the shop: a category has many products; a product has many
reviews; an order has many order items.

### Many-to-many (N:M) and junction tables

:::eli10 The class sign-up sheet
A student can join many clubs, and a club has many students. You can't write "all my clubs"
in one box on the student's row (one value per cell!), and you can't write "all my students"
on the club's row either. So the school keeps a separate sign-up sheet where each line says
"student X is in club Y". That sheet is a **junction table**.
:::

An order can contain many products, and a product can appear in many orders. You can't store
that with a single foreign key on either side. The answer is a third table, a **junction
table** (also called a *join table*, *link table* or *associative table*), with one foreign
key to each side. In the shop it is `order_items`:

```sql
SELECT order_id, product_id, quantity, unit_price
FROM order_items
WHERE order_id = 6;
```
```text
 order_id | product_id | quantity | unit_price
----------+------------+----------+------------
        6 |          2 |        1 |     999.00
        6 |          6 |        1 |      24.50
        6 |          7 |        1 |      89.00
(3 rows)
```

Order 6 contains products 2, 6 and 7. Product 2 appears in other orders too. Notice that the
junction table also stores facts about the *pairing* itself: how many were bought
(`quantity`) and at what price (`unit_price`). Junction tables with their own columns are very
common.

`reviews` is another many-to-many link: customers review many products and products get many
reviews. Each review row links one customer to one product and adds a rating and a comment.

### One-to-one (1:1)

Each row on one side matches at most one row on the other. It is less common, used to split
rarely needed or sensitive columns into their own table. The trick: the child's foreign key
is **also** its primary key (or is unique), so each parent can appear only once.

```sql
-- db: empty
-- expect: error
CREATE TABLE users (
  id    integer PRIMARY KEY,
  email text NOT NULL UNIQUE
);
CREATE TABLE user_profiles (
  user_id integer PRIMARY KEY REFERENCES users (id),  -- FK and PK at once
  bio     text
);
INSERT INTO users VALUES (1, 'asha@example.com');
INSERT INTO user_profiles VALUES (1, 'Loves databases');
INSERT INTO user_profiles VALUES (1, 'A second profile?');  -- refused: one per user
```
```text
CREATE TABLE

CREATE TABLE

INSERT 0 1

INSERT 0 1

ERROR:  duplicate key value violates unique constraint "user_profiles_pkey"
DETAIL:  Key (user_id)=(1) already exists.
```

### Self-referencing relationships

A foreign key can point at its **own** table. In the shop, `categories.parent_id` points to
another category (Laptops sits inside Electronics), and `employees.manager_id` points to
another employee. This is how trees and hierarchies are stored. Volume 2 shows how to walk
them with recursive queries.

| Relationship | Shop example | How it's stored |
|---|---|---|
| One-to-many | customer → orders | FK `orders.customer_id` on the many side |
| Many-to-many | orders ↔ products | junction table `order_items` with two FKs |
| One-to-one | user → profile (example above) | FK that is also the PK or unique |
| Self-reference | category → parent category | FK `categories.parent_id` to the same table |

## Meet the Sample Shop Database

Every example in this series uses the same small online shop, called `shop`. It's tiny (fewer
than 150 rows in total) so you can see everything, but it has all the shapes real databases
have. On the Learning Lab website every `sql` box starts from a fresh copy of it, so you can't
break anything. Experiment freely.

:::eli10 A tiny online shop
Our shop sells laptops, phones, books and kitchen things. **Customers** sign up and place
**orders**. Each order has **order items** (which **products**, how many, at what price).
Products sit in **categories**. Customers write **reviews**. And the shop's staff are listed
in **employees**.
:::

```mermaid
erDiagram
  CUSTOMERS ||--o{ ORDERS : "places"
  ORDERS ||--|{ ORDER_ITEMS : "contains"
  PRODUCTS ||--o{ ORDER_ITEMS : "appears in"
  CATEGORIES ||--o{ PRODUCTS : "groups"
  CATEGORIES |o--o{ CATEGORIES : "is parent of"
  CUSTOMERS ||--o{ REVIEWS : "writes"
  PRODUCTS ||--o{ REVIEWS : "receives"
  EMPLOYEES |o--o{ EMPLOYEES : "manages"
  CUSTOMERS {
    int id PK
    text name
    text email
    text city
    text country
    date joined_on
  }
  ORDERS {
    int id PK
    int customer_id FK
    text status
    timestamptz ordered_at
    timestamptz shipped_at
  }
  ORDER_ITEMS {
    int order_id PK
    int product_id PK
    int quantity
    numeric unit_price
  }
  PRODUCTS {
    int id PK
    text name
    int category_id FK
    numeric price
    int stock
    date added_on
  }
  CATEGORIES {
    int id PK
    text name
    int parent_id FK
  }
  REVIEWS {
    int id PK
    int product_id FK
    int customer_id FK
    smallint rating
    text comment
    timestamptz created_at
  }
  EMPLOYEES {
    int id PK
    text name
    text title
    text department
    int manager_id FK
    numeric salary
    date hired_on
  }
```

How to read the lines (this is **crow's-foot notation**, Volume 2 chapter 5): `||` means
"exactly one", `o{` means "zero or more", `|{` means "one or more", and `|o` means "zero or
one". So `CUSTOMERS ||--o{ ORDERS` reads "each order has exactly one customer; a customer has
zero or more orders".

Here are the row counts:

```sql
SELECT 'customers' AS table_name, count(*) AS rows FROM customers
UNION ALL SELECT 'categories',  count(*) FROM categories
UNION ALL SELECT 'products',    count(*) FROM products
UNION ALL SELECT 'orders',      count(*) FROM orders
UNION ALL SELECT 'order_items', count(*) FROM order_items
UNION ALL SELECT 'reviews',     count(*) FROM reviews
UNION ALL SELECT 'employees',   count(*) FROM employees;
```
```text
 table_name  | rows
-------------+------
 customers   |   12
 categories  |    9
 products    |   20
 orders      |   28
 order_items |   42
 reviews     |   18
 employees   |   12
(7 rows)
```

Every `id` column is generated automatically, numbered from 1 in the order rows were added.
Now let's visit each table.

### customers

People who signed up. `email` must be unique. `city` is optional: two customers didn't give
one.

| Column | Type | Meaning |
|---|---|---|
| `id` | integer, PK | Customer number |
| `name` | text | Full name |
| `email` | text, unique | Login email |
| `city` | text, may be NULL | City (missing for Fatima Khan and Ivan Petrov) |
| `country` | text | Country |
| `joined_on` | date | Sign-up date |

```sql
SELECT * FROM customers;
```
```text
 id |     name      |       email        |   city    | country  | joined_on
----+---------------+--------------------+-----------+----------+------------
  1 | Asha Patel    | asha@example.com   | Mumbai    | India    | 2024-01-15
  2 | Ben Carter    | ben@example.com    | London    | UK       | 2024-02-03
  3 | Chen Wei      | chen@example.com   | Shanghai  | China    | 2024-02-20
  4 | Diana Lopez   | diana@example.com  | Madrid    | Spain    | 2024-03-11
  5 | Ethan Brown   | ethan@example.com  | New York  | USA      | 2024-04-02
  6 | Fatima Khan   | fatima@example.com |           | India    | 2024-05-19
  7 | George Miller | george@example.com | Austin    | USA      | 2024-06-07
  8 | Hana Sato     | hana@example.com   | Tokyo     | Japan    | 2024-07-23
  9 | Ivan Petrov   | ivan@example.com   |           | Bulgaria | 2024-09-30
 10 | Julia Rossi   | julia@example.com  | Rome      | Italy    | 2024-11-12
 11 | Kiran Rao     | kiran@example.com  | Bengaluru | India    | 2025-01-08
 12 | Liam O'Brien  | liam@example.com   | Dublin    | Ireland  | 2025-02-14
(12 rows)
```

### categories

A small tree: three top-level categories, some with children. `parent_id` points to the
parent category and is `NULL` for top-level ones.

```sql
SELECT * FROM categories;
```
```text
 id |      name      | parent_id
----+----------------+-----------
  1 | Electronics    |
  2 | Books          |
  3 | Home & Kitchen |
  4 | Laptops        |         1
  5 | Phones         |         1
  6 | Accessories    |         1
  7 | Programming    |         2
  8 | Fiction        |         2
  9 | Audio          |         6
(9 rows)
```

Drawn as a tree:

```text
Electronics (1)                 Books (2)              Home & Kitchen (3)
├── Laptops (4)                 ├── Programming (7)
├── Phones (5)                  └── Fiction (8)
└── Accessories (6)
    └── Audio (9)
```

### products

What the shop sells. `price` is today's price. `category_id` points to `categories` and is
`NULL` for the Smart Watch (not categorised yet). `stock` is how many are in the warehouse.

| Column | Type | Meaning |
|---|---|---|
| `id` | integer, PK | Product number |
| `name` | text | Product name |
| `category_id` | integer, FK → categories, may be NULL | Category |
| `price` | numeric(10,2), never negative | Current price |
| `stock` | integer, never negative | Units in stock (0 for Phone Lite and Desk Lamp) |
| `added_on` | date | When it was added to the catalogue |

```sql
SELECT id, name, category_id, price, stock
FROM products
ORDER BY id;
```
```text
 id |            name             | category_id |  price  | stock
----+-----------------------------+-------------+---------+-------
  1 | Laptop Pro 14               |           4 | 1499.00 |    12
  2 | Laptop Air 13               |           4 |  999.00 |    25
  3 | Phone X                     |           5 |  799.00 |    40
  4 | Phone Lite                  |           5 |  399.00 |     0
  5 | USB-C Cable                 |           6 |   12.99 |   300
  6 | Wireless Mouse              |           6 |   24.50 |   150
  7 | Mechanical Keyboard         |           6 |   89.00 |    60
  8 | Noise-Cancelling Headphones |           9 |  249.00 |    30
  9 | Bluetooth Speaker           |           9 |   59.99 |    80
 10 | Learning SQL Step by Step   |           7 |   39.99 |   100
 11 | The Database Handbook       |           7 |   54.00 |    45
 12 | JavaScript in Depth         |           7 |   44.50 |    70
 13 | The Silent Harbor           |           8 |   18.99 |   120
 14 | Stars Over Lisbon           |           8 |   15.50 |    90
 15 | Chef's Knife                |           3 |   79.00 |    35
 16 | Coffee Grinder              |           3 |  129.00 |    20
 17 | Cast Iron Pan               |           3 |   45.00 |    50
 18 | Desk Lamp                   |           3 |   34.99 |     0
 19 | Webcam HD                   |           6 |   69.00 |    15
 20 | Smart Watch                 |             |  199.00 |    10
(20 rows)
```

### orders

One row per checkout. `status` must be one of `pending`, `paid`, `shipped`, `delivered` or
`cancelled`. `ordered_at` is a timestamp with time zone (all in 2025, shown in UTC).
`shipped_at` stays `NULL` until the order ships.

```sql
SELECT id, customer_id, status, ordered_at, shipped_at
FROM orders
WHERE id <= 8;
```
```text
 id | customer_id |  status   |       ordered_at       |       shipped_at
----+-------------+-----------+------------------------+------------------------
  1 |           1 | delivered | 2025-01-05 10:15:00+00 | 2025-01-07 09:00:00+00
  2 |           2 | delivered | 2025-01-12 14:30:00+00 | 2025-01-14 11:00:00+00
  3 |           3 | delivered | 2025-01-20 09:00:00+00 | 2025-01-22 16:30:00+00
  4 |           1 | delivered | 2025-02-02 18:45:00+00 | 2025-02-04 10:20:00+00
  5 |           4 | cancelled | 2025-02-10 11:20:00+00 |
  6 |           5 | delivered | 2025-02-14 20:05:00+00 | 2025-02-16 08:45:00+00
  7 |           6 | delivered | 2025-03-01 08:30:00+00 | 2025-03-03 12:10:00+00
  8 |           7 | delivered | 2025-03-09 16:10:00+00 | 2025-03-11 09:30:00+00
(8 rows)
```

That's the first 8 of 28 orders. Run `SELECT * FROM orders;` on the website to see them all.

### order_items

The junction table between orders and products. Its primary key is `(order_id, product_id)`.
`unit_price` is the price actually paid, which is sometimes below today's price (there were
sales). If an order is deleted, its items are deleted with it (`ON DELETE CASCADE`).

```sql
SELECT order_id, product_id, quantity, unit_price
FROM order_items
WHERE order_id <= 4;
```
```text
 order_id | product_id | quantity | unit_price
----------+------------+----------+------------
        1 |          1 |        1 |    1499.00
        1 |          5 |        2 |      12.99
        2 |         10 |        1 |      39.99
        2 |         12 |        1 |      44.50
        3 |          3 |        1 |     799.00
        3 |          8 |        1 |     249.00
        4 |         13 |        2 |      18.99
(7 rows)
```

### reviews

A customer's rating (1 to 5) of a product, with an optional comment.

```sql
SELECT id, product_id, customer_id, rating, comment
FROM reviews
WHERE id <= 6;
```
```text
 id | product_id | customer_id | rating |              comment
----+------------+-------------+--------+------------------------------------
  1 |          1 |           1 |      5 | Fast and light.
  2 |          5 |           1 |      4 |
  3 |         10 |           2 |      5 | Clear explanations for beginners.
  4 |          3 |           3 |      4 | Great screen, average battery.
  5 |          8 |           3 |      5 | The noise cancelling is excellent.
  6 |         13 |           1 |      3 | Slow start, good ending.
(6 rows)
```

### employees

The shop's staff. `manager_id` points to another employee; the CEO has no manager.

```sql
SELECT id, name, title, department, manager_id, salary
FROM employees;
```
```text
 id |     name     |        title        | department  | manager_id |  salary
----+--------------+---------------------+-------------+------------+-----------
  1 | Maya Singh   | CEO                 | Management  |            | 250000.00
  2 | Omar Haddad  | CTO                 | Engineering |          1 | 210000.00
  3 | Priya Nair   | Head of Sales       | Sales       |          1 | 160000.00
  4 | Lucas Martin | Engineering Manager | Engineering |          2 | 150000.00
  5 | Sofia Rossi  | Senior Engineer     | Engineering |          4 | 135000.00
  6 | Tom Becker   | Engineer            | Engineering |          4 | 110000.00
  7 | Aiko Tanaka  | Engineer            | Engineering |          4 | 110000.00
  8 | Noah Kim     | Data Engineer       | Engineering |          2 | 125000.00
  9 | Grace Lee    | Sales Lead          | Sales       |          3 |  95000.00
 10 | Ravi Kumar   | Sales Rep           | Sales       |          9 |  70000.00
 11 | Emma Wilson  | Sales Rep           | Sales       |          9 |  72000.00
 12 | Daniel Park  | Support Specialist  | Support     |          1 |  65000.00
(12 rows)
```

### Handy facts to remember

These quirks are in the data on purpose, because real data has them, and later chapters use
them to teach:

- Customers 9 (Ivan Petrov) and 10 (Julia Rossi) have **never ordered**.
- Products 4, 18, 19 and 20 have **never been ordered**.
- Orders 5 and 17 are **cancelled**.
- Fatima Khan (6) and Ivan Petrov (9) have **no city** (`NULL`).
- Smart Watch (20) has **no category** (`NULL`).
- Tom Becker and Aiko Tanaka **earn the same salary** (110,000), handy for ranking ties.
- Liam O'Brien and Chef's Knife contain **apostrophes**, handy for learning to escape quotes.
- Some `unit_price` values are **lower than today's price** (sales).

## Reading Data with Your Eyes First

Before writing clever queries, get used to *following keys* by hand. It's exactly what the
database does for you later with joins.

:::eli10 A treasure hunt with clues
Each clue says "go to drawer 3". You open drawer 3 and find another clue: "go to box 1 in the
other cupboard". Following foreign keys is a treasure hunt: each value tells you which row to
look at next.
:::

**Question: which customer placed order 4?**

Step 1: find order 4 and read its `customer_id`.

```sql
SELECT id, customer_id FROM orders WHERE id = 4;
```
```text
 id | customer_id
----+-------------
  4 |           1
(1 row)
```

Step 2: the clue says customer 1. Look up customer 1.

```sql
SELECT id, name, city FROM customers WHERE id = 1;
```
```text
 id |    name    |  city
----+------------+--------
  1 | Asha Patel | Mumbai
(1 row)
```

Answer: **Asha Patel from Mumbai**. You followed the foreign key `orders.customer_id` to the
primary key `customers.id`. A **join** does both steps in one query. You'll learn the syntax
in chapter 11, but you can already read it: "take orders, match each to the customer whose
id equals the order's customer_id, keep order 4":

```sql
SELECT o.id AS order_id, c.name, c.city
FROM orders o
JOIN customers c ON c.id = o.customer_id
WHERE o.id = 4;
```
```text
 order_id |    name    |  city
----------+------------+--------
        4 | Asha Patel | Mumbai
(1 row)
```

**Question: what was in order 4?** Follow `order_items.order_id` to find the lines, then
`order_items.product_id` to find each product:

```sql
SELECT order_id, product_id, quantity FROM order_items WHERE order_id = 4;
SELECT id, name FROM products WHERE id = 13;
```
```text
 order_id | product_id | quantity
----------+------------+----------
        4 |         13 |        2
(1 row)

 id |       name
----+-------------------
 13 | The Silent Harbor
(1 row)
```

Order 4 was two copies of "The Silent Harbor". Two hops: orders → order_items → products.

:::tip Draw before you query
When a question touches several tables, sketch the path first: "customer → orders →
order_items → products". Each arrow is a foreign key. Then write one join per arrow. This
habit makes multi-table queries in later chapters far easier.
:::

## Relational Algebra in Plain Words

:::eli10 Three magic scissors
Imagine three tools for cutting up tables. **Selection** scissors cut out whole *rows* you
want ("only Indian customers"). **Projection** scissors cut out whole *columns* you want
("just names and cities"). **Join** glue sticks two tables together where their values match
("each order next to its customer"). Almost every question can be answered with these.
:::

Codd described the relational model with a small set of operations called **relational
algebra**. Each one takes tables in and gives a table out. You don't need the Greek letters,
but the ideas explain how SQL thinks.

| Operation | Symbol | Plain words | In SQL |
|---|---|---|---|
| Selection | σ (sigma) | Keep only the rows that pass a test | `WHERE` |
| Projection | π (pi) | Keep only some columns | the column list after `SELECT` |
| Join | ⋈ (bowtie) | Combine rows from two tables where values match | `JOIN … ON` |
| Union / Difference | ∪ / − | Rows in either table / in one but not the other | `UNION` / `EXCEPT` |
| Rename | ρ (rho) | Give a table or column a new name | `AS` |

**Selection** keeps rows (customers in India):

```sql
SELECT * FROM customers WHERE country = 'India';
```
```text
 id |    name     |       email        |   city    | country | joined_on
----+-------------+--------------------+-----------+---------+------------
  1 | Asha Patel  | asha@example.com   | Mumbai    | India   | 2024-01-15
  6 | Fatima Khan | fatima@example.com |           | India   | 2024-05-19
 11 | Kiran Rao   | kiran@example.com  | Bengaluru | India   | 2025-01-08
(3 rows)
```

**Projection** keeps columns (only name and city), and still returns every row:

```sql
SELECT name, city FROM customers WHERE id <= 3;
```
```text
    name    |   city
------------+----------
 Asha Patel | Mumbai
 Ben Carter | London
 Chen Wei   | Shanghai
(3 rows)
```

**Selection + projection + join** together: names of customers who placed orders that are
still `pending`:

```sql
SELECT c.name, o.id AS order_id
FROM orders o
JOIN customers c ON c.id = o.customer_id
WHERE o.status = 'pending';
```
```text
     name     | order_id
--------------+----------
 Liam O'Brien |       25
 Diana Lopez  |       26
 Hana Sato    |       28
(3 rows)
```

:::concept Closure: every answer is a table
The key property of relational algebra is **closure**: every operation takes tables and
returns a table. That means you can feed the result of one query into another, as deep as
you like. It's why SQL lets you put a query inside a query (subqueries, chapter 12), name
intermediate results (CTEs, Volume 2) and save a query as a view. It's also why the planner
can rearrange your query: because selection, projection and join obey algebraic laws (for
example, filtering before or after a join gives the same rows), PostgreSQL is free to filter
early and join late, or pick a different join order, as long as the result is the same.

One honest difference: pure relational algebra works with **sets**, so duplicate rows can't
exist. SQL works with **bags** (multisets): a result can contain duplicate rows unless you
remove them with `DISTINCT` (chapter 5). SQL also adds things the pure model doesn't have,
like `NULL` and ordering.
:::

## Practice

:::question Q1. What two rules does a primary key enforce?
**Answer:** Every value is **unique** (no two rows share it) and **never missing** (it can't
be `NULL`). Together they guarantee that the key identifies at most one row, so other tables
can point at that row safely.
:::

:::question Q2. Why does the shop store customer_id in orders instead of the customer's name and email?
**Answer:** To avoid duplication and keep data consistent. The customer's details live in one
row; orders only point at it. If the email changes, one update fixes it everywhere. A foreign
key also guarantees each order belongs to a customer who really exists.
:::

:::question Q3. Which side of a one-to-many relationship holds the foreign key?
**Answer:** The "many" side. Each order has one customer, so `orders` holds `customer_id`. A
customer row can't hold "all my order ids" because a cell holds one value.
:::

:::question Q4. Why is the primary key of order_items (order_id, product_id) and not just order_id?
**Answer:** An order has several items, so `order_id` alone repeats (order 6 has three rows).
The pair is unique: each product appears at most once per order (more copies go into
`quantity`). A composite key enforces exactly that rule.
:::

:::question Q5. What does this return, and what relational operations does it use?
```sql
SELECT name FROM products WHERE category_id = 5;
```
**Answer:** Two rows: `Phone X` and `Phone Lite` (category 5 is Phones). `WHERE
category_id = 5` is a **selection** (keep certain rows) and `SELECT name` is a
**projection** (keep one column).
:::

:::question Q6. Using the sample data, which customer wrote review 4 and about which product?
**Answer:** Review 4 has `customer_id = 3` and `product_id = 3`. Customer 3 is **Chen Wei**,
product 3 is **Phone X**. The comment is "Great screen, average battery." You find it by
following the two foreign keys from `reviews` to `customers` and `products`.
:::

:::question Q7. What happens if you try to delete product 1 (Laptop Pro 14)?
**Answer:** PostgreSQL refuses with a foreign key violation, because rows in `order_items`
(and `reviews`) still reference product 1. Deleting it would leave orphans. You would first
have to delete or change those rows, or the foreign key would need a different `ON DELETE`
action.
:::

:::question Q8. Is "rows come back in the order they were inserted" a safe assumption?
**Answer:** No. A table is an unordered set; the database may return rows in any order unless
the query has `ORDER BY`. Insert order often appears on small, fresh tables, which hides the
bug until updates or a different plan change it.
:::

:::exercise Follow the keys
The support team gets a call about order 13. They need: the customer's name and country,
and the names and quantities of the products in the order. Answer it with simple
single-table queries, following the keys step by step.

**Solution**

```sql
SELECT id, customer_id, status FROM orders WHERE id = 13;
SELECT name, country FROM customers WHERE id = 11;
SELECT product_id, quantity FROM order_items WHERE order_id = 13;
SELECT id, name FROM products WHERE id IN (2, 5);
```
```text
 id | customer_id |  status
----+-------------+-----------
 13 |          11 | delivered
(1 row)

   name    | country
-----------+---------
 Kiran Rao | India
(1 row)

 product_id | quantity
------------+----------
          2 |        1
          5 |        1
(2 rows)

 id |     name
----+---------------
  2 | Laptop Air 13
  5 | USB-C Cable
(2 rows)
```

Order 13 belongs to customer 11, **Kiran Rao** from India, and contains one Laptop Air 13
and one USB-C Cable. Each query used a value from the previous result. In chapter 11 you'll
do this in one query with joins.
:::

:::exercise Design a junction table
A school wants to record which students attend which clubs, and the date each student
joined each club. A student can be in many clubs; a club has many students; a student can't
join the same club twice. Create the three tables, add two students, two clubs and three
memberships, and show that joining the same club twice is refused.

**Solution**

```sql
-- db: empty
-- expect: error
CREATE TABLE students (
  id   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL
);
CREATE TABLE clubs (
  id   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE
);
CREATE TABLE memberships (
  student_id integer REFERENCES students (id),
  club_id    integer REFERENCES clubs (id),
  joined_on  date NOT NULL,
  PRIMARY KEY (student_id, club_id)
);
INSERT INTO students (name) VALUES ('Aarav'), ('Bella');
INSERT INTO clubs (name) VALUES ('Chess'), ('Robotics');
INSERT INTO memberships VALUES (1, 1, '2025-09-01'), (1, 2, '2025-09-03'),
                               (2, 2, '2025-09-05');
INSERT INTO memberships VALUES (1, 1, '2025-10-01');  -- Aarav joins Chess again
SELECT * FROM memberships;
```
```text
CREATE TABLE

CREATE TABLE

CREATE TABLE

INSERT 0 2

INSERT 0 2

INSERT 0 3

ERROR:  duplicate key value violates unique constraint "memberships_pkey"
DETAIL:  Key (student_id, club_id)=(1, 1) already exists.

 student_id | club_id | joined_on
------------+---------+------------
          1 |       1 | 2025-09-01
          1 |       2 | 2025-09-03
          2 |       2 | 2025-09-05
(3 rows)
```

`memberships` is the junction table: one foreign key to each side, a composite primary key
that stops duplicate memberships, and an extra column (`joined_on`) describing the pairing.
:::

:::exercise Spot the relationships
Look at the shop's ER diagram and table descriptions. For each pair, say which relationship
type it is and which column implements it: (a) categories and products, (b) customers and
products through reviews, (c) employees and employees, (d) orders and order_items.

**Solution**

- **(a)** One-to-many: one category has many products. `products.category_id` (nullable, so
  a product may have no category).
- **(b)** Many-to-many: a customer reviews many products, a product gets many reviews.
  `reviews` is the junction table with `customer_id` and `product_id`, plus its own data
  (`rating`, `comment`).
- **(c)** One-to-many self-reference: one manager has many reports.
  `employees.manager_id` points to `employees.id`.
- **(d)** One-to-many: one order has one or more items. `order_items.order_id`, with
  `ON DELETE CASCADE`.

You can check (a) by counting products per category:

```sql
SELECT category_id, count(*) AS products
FROM products
GROUP BY category_id
ORDER BY category_id;
```
```text
 category_id | products
-------------+----------
           3 |        4
           4 |        2
           5 |        2
           6 |        4
           7 |        3
           8 |        2
           9 |        2
             |        1
(8 rows)
```
:::

:::remember
- A table holds one kind of thing: typed columns, one value per cell, and rows with no built-in order.
- A primary key is unique and never missing; it is the row's permanent identity. Surrogate `id` keys are the usual choice, with natural keys kept as UNIQUE columns.
- A foreign key points to a primary key in another (or the same) table, and the database refuses orphans.
- One-to-many: FK on the many side. Many-to-many: a junction table with two FKs, often with extra columns. One-to-one: an FK that is also unique.
- The shop has seven tables: customers, categories, products, orders, order_items, reviews, employees. Learn their shape; every chapter uses them.
- Answer multi-table questions by following keys: order → customer, order → order_items → products. Joins automate this.
- Relational algebra: selection = WHERE, projection = column list, join = JOIN. Every result is itself a table.
:::
