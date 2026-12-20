# Normalization and Denormalization

:::goals
- Spot update, insert and delete anomalies in a badly designed table
- Explain functional dependencies in plain words, find them in a table, and test them with SQL
- Bring a table to 1NF, 2NF, 3NF and BCNF step by step, and describe 4NF and 5NF
- Check that a decomposition is lossless by joining the pieces back together
- Tell real redundancy apart from historical facts that only look duplicated
- Denormalize on purpose for read speed, and keep the copies consistent with generated columns, triggers, materialized views and reconciliation queries
:::

## Why normalize at all

:::eli10 The friend's phone number on every page
Imagine a notebook where every page is about one party you went to, and on each page you write
the names **and phone numbers** of the friends who came. Your friend Sam came to ten parties, so
Sam's number is written ten times. One day Sam gets a new number. Now you have to find and fix
ten pages. Miss one, and your notebook says two different things about the same person.

The fix is obvious: keep **one** address book page per friend, and on the party pages just write
the names. Each fact lives in exactly one place. That is normalization.
:::

**Normalization** is the process of organizing tables so that **each fact is stored once**.
It was formalized by Edgar Codd (who invented the relational model) in the early 1970s as a
series of **normal forms**: rules a table can satisfy, each stricter than the last. You do not
need the math to use them. You need to recognise the smell of duplication and know how to split
a table so the smell goes away.

## The bad table and its anomalies

Here is a table someone made by exporting a spreadsheet: one row per order line, with
everything about the order, the customer and the product copied in.

```sql
-- db: empty
CREATE TABLE order_sheet (
  order_id       int,
  ordered_on     date,
  customer_email text,
  customer_name  text,
  customer_city  text,
  sku            text,
  product_name   text,
  category       text,
  quantity       int,
  PRIMARY KEY (order_id, sku)
);

INSERT INTO order_sheet VALUES
  (1, '2025-01-05', 'asha@example.com', 'Asha Patel', 'Mumbai',
      'LP14', 'Laptop Pro 14', 'Laptops', 1),
  (1, '2025-01-05', 'asha@example.com', 'Asha Patel', 'Mumbai',
      'USBC', 'USB-C Cable', 'Accessories', 2),
  (2, '2025-01-12', 'ben@example.com', 'Ben Carter', 'London',
      'SQL1', 'Learning SQL', 'Books', 1),
  (3, '2025-02-02', 'asha@example.com', 'Asha Patel', 'Mumbai',
      'USBC', 'USB-C Cable', 'Accessories', 1),
  (4, '2025-02-10', 'chen@example.com', 'Chen Wei', 'Shanghai',
      'PHX', 'Phone X', 'Phones', 1);

SELECT order_id, customer_email, customer_city, sku, product_name FROM order_sheet;
```
```text
 order_id |  customer_email  | customer_city | sku  | product_name  
----------+------------------+---------------+------+---------------
        1 | asha@example.com | Mumbai        | LP14 | Laptop Pro 14
        1 | asha@example.com | Mumbai        | USBC | USB-C Cable
        2 | ben@example.com  | London        | SQL1 | Learning SQL
        3 | asha@example.com | Mumbai        | USBC | USB-C Cable
        4 | chen@example.com | Shanghai      | PHX  | Phone X
(5 rows)
```

It looks harmless, and for a one-off export it is. As the **main** storage for an application it
causes three kinds of bugs, called **anomalies**.

### Update anomaly

Asha moves from Mumbai to Pune. Her city is stored in three rows. An app that updates "the
customer's row for her latest order" changes one:

```sql
-- db: empty
CREATE TABLE order_sheet (order_id int, customer_email text, customer_city text,
                          sku text, PRIMARY KEY (order_id, sku));
INSERT INTO order_sheet VALUES
  (1, 'asha@example.com', 'Mumbai', 'LP14'), (1, 'asha@example.com', 'Mumbai', 'USBC'),
  (2, 'ben@example.com',  'London', 'SQL1'), (3, 'asha@example.com', 'Mumbai', 'USBC');

UPDATE order_sheet SET customer_city = 'Pune' WHERE order_id = 3;

SELECT customer_email, array_agg(DISTINCT customer_city) AS cities
FROM order_sheet
GROUP BY customer_email;
```
```text
  customer_email  |    cities     
------------------+---------------
 asha@example.com | {Mumbai,Pune}
 ben@example.com  | {London}
(2 rows)
```

The database now says Asha lives in two cities at once. Which one is true? Nobody knows. An
**update anomaly** happens when one real-world change must be applied to many rows, and missing
any of them leaves the data contradicting itself.

### Insert anomaly

The shop adds a new product, "Webcam HD", that nobody has bought yet. Where does it go? Every row
needs an `order_id` (it is part of the primary key), and there is no order:

```sql
-- db: empty
-- expect: error
CREATE TABLE order_sheet (order_id int, sku text, product_name text, category text,
                          PRIMARY KEY (order_id, sku));

INSERT INTO order_sheet (sku, product_name, category)
VALUES ('CAM1', 'Webcam HD', 'Accessories');
```
```text
ERROR:  null value in column "order_id" of relation "order_sheet" violates not-null constraint
DETAIL:  Failing row contains (null, CAM1, Webcam HD, Accessories).
```

An **insert anomaly** happens when you cannot record one fact (a product exists) without
inventing another fact (an order) that is not true.

### Delete anomaly

Order 4 is Chen's only order, and the only order containing Phone X. Chen cancels it and we
delete its rows:

```sql
-- db: empty
CREATE TABLE order_sheet (order_id int, customer_email text, sku text, product_name text,
                          category text, PRIMARY KEY (order_id, sku));
INSERT INTO order_sheet VALUES
  (1, 'asha@example.com', 'LP14', 'Laptop Pro 14', 'Laptops'),
  (4, 'chen@example.com', 'PHX',  'Phone X',       'Phones');

DELETE FROM order_sheet WHERE order_id = 4;

SELECT count(*) FILTER (WHERE customer_email = 'chen@example.com') AS chen_rows,
       count(*) FILTER (WHERE sku = 'PHX')                         AS phone_x_rows
FROM order_sheet;
```
```text
 chen_rows | phone_x_rows 
-----------+--------------
         0 |            0
(1 row)
```

We wanted to delete an order. We also lost the customer Chen, the product Phone X, and the fact
that a "Phones" category exists. A **delete anomaly** happens when removing one fact removes
other, unrelated facts with it.

All three anomalies have the same cause: **one table stores facts about several different
things** (orders, customers, products), so the facts are tied together when they should be
independent.

## Functional dependencies in plain words

:::eli10 If you know this, you know that
If I tell you a car's number plate, you can tell me its colour: the plate **decides** the colour.
But if I tell you "red", you cannot tell me the plate. In database words: colour **depends on**
the plate. Normalization is just about noticing which column decides which, and making sure the
deciding column is the key of the table where the decided column lives.
:::

A **functional dependency** (FD) `X → Y` means: **any two rows with the same X must have the same
Y**. X *determines* Y. In `order_sheet`:

```text
customer_email   → customer_name, customer_city   (an email is one customer)
sku              → product_name, category          (a SKU is one product)
order_id         → ordered_on, customer_email      (one date, one customer per order)
(order_id, sku)  → quantity                        (quantity is per line)
```

Functional dependencies come from **business rules**, not from data. The data can only
**disprove** one: if two rows share an email but have different names, `email → name` is false
(or the data is dirty). You can test that with a query:

```sql
SELECT customer_id, count(DISTINCT status) AS statuses
FROM orders
GROUP BY customer_id
HAVING count(DISTINCT status) > 1
LIMIT 3;
```
```text
 customer_id | statuses 
-------------+----------
           1 |        3
           3 |        2
           4 |        3
(3 rows)
```

Customers have orders in several statuses, so `customer_id → status` does **not** hold in
`orders`: status is a fact about the order, not the customer. A query returning zero rows for a
candidate FD means "consistent so far", not "proven".

A few more words you will need:

- A **candidate key** is a minimal set of columns that determines every other column. `(order_id,
  sku)` is the candidate key of `order_sheet`. A table may have several candidate keys (customers:
  `id` and `email`). The one you pick as `PRIMARY KEY` is the primary key; the rest are
  alternate keys (Chapter 7).
- A **prime attribute** is a column that is part of some candidate key.
- A **determinant** is the left side of an FD (the "deciding" columns).

:::concept PostgreSQL knows about functional dependencies
Since PostgreSQL 9.1, the planner recognises one kind of FD: a table's **primary key**
determines all its columns. That is why the query below is legal, even though `c.name` and
`c.city` are not in `GROUP BY`.

Grouping by `c.id` (the primary key) means each group has exactly one name and city, so
PostgreSQL allows selecting them. It only works for primary keys (not unique constraints), and
only for the table whose key you grouped by.
:::

```sql
SELECT c.id, c.name, c.city, count(o.id) AS orders
FROM customers c
LEFT JOIN orders o ON o.customer_id = c.id
GROUP BY c.id
ORDER BY orders DESC, c.id
LIMIT 3;
```
```text
 id |    name    |   city   | orders 
----+------------+----------+--------
  1 | Asha Patel | Mumbai   |      4
  2 | Ben Carter | London   |      3
  3 | Chen Wei   | Shanghai |      3
(3 rows)
```

## First normal form (1NF)

:::eli10 One thing per box
On a form, each box holds one answer. If the "phone" box says "555-1234, 555-9876 (work)", it is
no longer one answer; it is a little list that someone will have to cut apart with scissors
every time they read it.
:::

A table is in **1NF** when:

- every column holds a single (atomic) value: no comma lists, no "value1; value2";
- there are no **repeating groups** of columns (`phone1`, `phone2`, `phone3`);
- every row is unique (there is a key).

The most common 1NF violation in the wild is a list in a text column:

```sql
-- db: empty
CREATE TABLE articles (id int PRIMARY KEY, title text, tags text);
INSERT INTO articles VALUES
  (1, 'Intro to SQL',    'sql, beginner'),
  (2, 'Window Functions','sql,advanced, analytics'),
  (3, 'CSS Grid',        'css, Beginner');

-- "find beginner articles" needs string surgery, and still gets it wrong
SELECT id, title FROM articles WHERE tags LIKE '%beginner%';
```
```text
 id |    title     
----+--------------
  1 | Intro to SQL
(1 row)
```

The `LIKE` missed "Beginner" (capital B), and would match a tag like "not-for-beginners". You
cannot index it well, count articles per tag cleanly, or stop typos. The 1NF fix is a separate
table with one row per value:

```sql
-- db: empty
CREATE TABLE articles (id int PRIMARY KEY, title text NOT NULL);
CREATE TABLE article_tags (
  article_id int REFERENCES articles (id) ON DELETE CASCADE,
  tag        text NOT NULL CHECK (tag = lower(trim(tag))),
  PRIMARY KEY (article_id, tag)
);
INSERT INTO articles VALUES (1, 'Intro to SQL'), (2, 'Window Functions'), (3, 'CSS Grid');
INSERT INTO article_tags VALUES
  (1, 'sql'), (1, 'beginner'), (2, 'sql'), (2, 'advanced'), (2, 'analytics'),
  (3, 'css'), (3, 'beginner');

SELECT tag, count(*) AS articles
FROM article_tags
GROUP BY tag
ORDER BY articles DESC, tag;
```
```text
    tag    | articles 
-----------+----------
 beginner  |        2
 sql       |        2
 advanced  |        1
 analytics |        1
 css       |        1
(5 rows)
```

:::note What about PostgreSQL arrays and jsonb?
PostgreSQL has real array and `jsonb` types, which are atomic from the database's point of view
and can be indexed (GIN indexes, Volume 3). A `text[]` of tags is a reasonable choice when tags
are just labels you filter by and never attach data to. Once a value needs its own attributes
(a tag's description, who added it) or foreign keys, use a table. Chapters 8 and 9 discuss when
arrays and `jsonb` are the right tool.
:::

## Second normal form (2NF)

:::eli10 Facts about half the key
A school register is keyed by **(student, class)**: one row for each student in each class. The
student's grade in that class belongs there. But the student's **birthday** depends only on the
student, not on the class, so writing it in every class row repeats it for no reason.
:::

A table is in **2NF** when it is in 1NF and **no non-key column depends on only part of a
composite key**. (A table with a single-column key is automatically in 2NF.)

Back to `order_sheet`, keyed by `(order_id, sku)`:

```text
(order_id, sku) → quantity                              full dependency: OK
order_id        → ordered_on, customer_email, ...       partial: depends on half the key
sku             → product_name, category                partial: depends on the other half
```

Fix: move each partial dependency into a table keyed by the part it depends on.

```text
orders      (order_id PK, ordered_on, customer_email, customer_name, customer_city)
products    (sku PK, product_name, category)
order_lines (order_id, sku, quantity)    PK (order_id, sku)
```

Now a new product can be inserted without an order (insert anomaly fixed), and deleting an order
keeps the product (half of the delete anomaly fixed). But `orders` still repeats Asha's name and
city in every one of her orders. That is the next form's job.

## Third normal form (3NF)

:::eli10 Facts about a fact
Your class list says: student, their form tutor, and **the tutor's room number**. The room
number is not really about the student; it is about the tutor. If the tutor changes rooms, you
must fix every student's row. The room depends on the tutor, who depends on the student: a chain.
:::

A table is in **3NF** when it is in 2NF and **no non-key column depends on another non-key
column** (no **transitive** dependency `key → A → B`).

In our `orders` table:

```text
order_id → customer_email → customer_name, customer_city
```

Name and city depend on the order only **through** the customer. Move them out:

```text
customers   (customer_email PK, customer_name, customer_city)
orders      (order_id PK, ordered_on, customer_email FK)
products    (sku PK, product_name, category)
order_lines (order_id FK, sku FK, quantity)   PK (order_id, sku)
```

As a diagram, the 3NF design is the familiar shape of the shop database:

```mermaid
erDiagram
  CUSTOMERS ||--o{ ORDERS : "places"
  ORDERS ||--|{ ORDER_LINES : "contains"
  PRODUCTS ||--o{ ORDER_LINES : "appears in"
  CUSTOMERS {
    text customer_email PK
    text customer_name
    text customer_city
  }
  ORDERS {
    int order_id PK
    date ordered_on
    text customer_email FK
  }
  ORDER_LINES {
    int order_id PK
    text sku PK
    int quantity
  }
  PRODUCTS {
    text sku PK
    text product_name
    text category
  }
```

Each table is now about one thing. The famous summary (attributed to Bill Kent): every non-key
column must provide a fact about **the key, the whole key, and nothing but the key**. "The key"
is 1NF, "the whole key" is 2NF, "nothing but the key" is 3NF.

### Proving the split lost nothing

A decomposition is **lossless** if joining the pieces gives back exactly the original rows: no
rows missing, no extra rows invented. You can check it with `EXCEPT` in both directions:

```sql
-- db: empty
CREATE TABLE order_sheet (order_id int, ordered_on date, customer_email text,
  customer_name text, customer_city text, sku text, product_name text, category text,
  quantity int, PRIMARY KEY (order_id, sku));
INSERT INTO order_sheet VALUES
  (1, '2025-01-05', 'asha@example.com', 'Asha Patel', 'Mumbai', 'LP14', 'Laptop Pro 14',
   'Laptops', 1),
  (1, '2025-01-05', 'asha@example.com', 'Asha Patel', 'Mumbai', 'USBC', 'USB-C Cable',
   'Accessories', 2),
  (2, '2025-01-12', 'ben@example.com', 'Ben Carter', 'London', 'SQL1', 'Learning SQL',
   'Books', 1),
  (3, '2025-02-02', 'asha@example.com', 'Asha Patel', 'Mumbai', 'USBC', 'USB-C Cable',
   'Accessories', 1);

-- split into 3NF tables, straight from the data
CREATE TABLE customers AS
  SELECT DISTINCT customer_email, customer_name, customer_city FROM order_sheet;
CREATE TABLE orders AS
  SELECT DISTINCT order_id, ordered_on, customer_email FROM order_sheet;
CREATE TABLE products AS
  SELECT DISTINCT sku, product_name, category FROM order_sheet;
CREATE TABLE order_lines AS
  SELECT order_id, sku, quantity FROM order_sheet;

-- join back and compare both ways
WITH rejoined AS (
  SELECT o.order_id, o.ordered_on, c.customer_email, c.customer_name, c.customer_city,
         p.sku, p.product_name, p.category, l.quantity
  FROM order_lines l
  JOIN orders o    USING (order_id)
  JOIN customers c USING (customer_email)
  JOIN products p  USING (sku)
)
SELECT (SELECT count(*) FROM (SELECT * FROM order_sheet EXCEPT SELECT * FROM rejoined) a)
         AS missing_rows,
       (SELECT count(*) FROM (SELECT * FROM rejoined EXCEPT SELECT * FROM order_sheet) b)
         AS extra_rows,
       (SELECT count(*) FROM customers) AS customers,
       (SELECT count(*) FROM products)  AS products;
```
```text
 missing_rows | extra_rows | customers | products 
--------------+------------+-----------+----------
            0 |          0 |         2 |        3
(1 row)
```

Zero missing, zero extra: lossless. Asha is now stored once instead of three times. The rule
that guarantees this: split a table on an FD `X → Y` into `(X, Y)` and `(X, everything else)`,
where X becomes the key of the first table. Splitting on columns that are **not** a determinant
(for example, splitting order lines and customers on `customer_city`) invents false rows when you
join back, which is exactly what the `extra_rows` check would catch.

:::tip The SELECT DISTINCT split is also a data-quality test
If `SELECT DISTINCT customer_email, customer_name, customer_city` returns **two** rows for one
email, your FD does not hold in the data: someone has dirty rows. Find and fix them before
adding the `PRIMARY KEY`, or the migration will fail halfway.
:::

## Boyce-Codd normal form (BCNF)

3NF has a loophole: it only restricts dependencies that determine **non-key** columns. **BCNF**
closes it: **every determinant must be a candidate key**. Most 3NF tables are already BCNF; the
exceptions involve overlapping composite candidate keys.

The classic example. A tutoring centre has a rule: **each tutor teaches exactly one subject**,
and **each student has one tutor per subject**.

```sql
-- db: empty
CREATE TABLE tutoring (
  student text,
  subject text,
  tutor   text,
  PRIMARY KEY (student, subject)          -- (student, subject) → tutor
);
INSERT INTO tutoring VALUES
  ('Ana', 'Maths',   'Mr Rao'),
  ('Ben', 'Maths',   'Mr Rao'),
  ('Ana', 'Physics', 'Ms Ito'),
  ('Cara','Maths',   'Ms Diaz');

-- tutor → subject also holds, but tutor is not a key: nothing stops this
UPDATE tutoring SET subject = 'Chemistry' WHERE student = 'Ben' AND subject = 'Maths';

SELECT tutor, array_agg(DISTINCT subject) AS subjects
FROM tutoring GROUP BY tutor ORDER BY tutor;
```
```text
  tutor  |     subjects      
---------+-------------------
 Mr Rao  | {Chemistry,Maths}
 Ms Diaz | {Maths}
 Ms Ito  | {Physics}
(3 rows)
```

The table is in 3NF (every column is prime: `subject` is part of the candidate key `(student,
subject)`, and `(student, tutor)` is another candidate key). But the FD `tutor → subject` has a
determinant, `tutor`, that is not a candidate key, so Mr Rao can be recorded as teaching two
subjects. BCNF decomposition:

```text
tutors           (tutor PK, subject)               tutor → subject, now enforced by the PK
student_tutors   (student, tutor)  PK (student, tutor)
```

:::warning BCNF can lose a rule
After the split, the original rule "a student has only one tutor **per subject**" spans two
tables, and no simple constraint enforces it: Ana could be given two Maths tutors. This is the
known trade-off: a BCNF decomposition is always lossless but not always **dependency
preserving**. 3NF always can be. In practice you either accept 3NF for that table, or enforce
the lost rule with a trigger or a constraint on a joined, denormalized key (copying `subject`
into `student_tutors` with a composite foreign key to `tutors (tutor, subject)`).
:::

## 4NF and 5NF, briefly

These deal with tables where all columns form the key.

**4NF** removes **multi-valued dependencies**: two independent lists stored in one table. A
teacher has a set of skills and, separately, a set of languages:

```sql
-- db: empty
CREATE TABLE teacher_skill_language (
  teacher text, skill text, language text,
  PRIMARY KEY (teacher, skill, language)
);
INSERT INTO teacher_skill_language VALUES
  ('Mo', 'SQL', 'English'), ('Mo', 'SQL', 'Hindi'),
  ('Mo', 'Python', 'English'), ('Mo', 'Python', 'Hindi');

-- Mo learns Spanish: one fact needs one row per skill
INSERT INTO teacher_skill_language VALUES
  ('Mo', 'SQL', 'Spanish'), ('Mo', 'Python', 'Spanish');

SELECT count(*) AS rows_for_2_skills_and_3_languages FROM teacher_skill_language;
```
```text
 rows_for_2_skills_and_3_languages 
-----------------------------------
                                 6
(1 row)
```

2 skills × 3 languages = 6 rows, and adding a fourth skill needs 3 more. Skills and languages are
independent, so split them: `teacher_skills (teacher, skill)` and `teacher_languages (teacher,
language)`: 2 + 3 = 5 rows, and each new fact is one row.

**5NF** (project-join normal form) deals with rare cases where a table can only be rebuilt by
joining **three or more** smaller tables, typically a three-way relationship like "supplier S
supplies part P to project J" under a business rule that makes it decomposable. If you meet one,
model the pairwise relationships and check with the lossless-join test above. Most engineers go
a whole career without needing 5NF by name.

| Form | Rule in plain words | Typical violation |
|---|---|---|
| 1NF | One value per cell, no repeating groups | `tags = 'a, b, c'`, `phone1/phone2` |
| 2NF | No column depends on part of a composite key | Product name in an order-lines table |
| 3NF | No column depends on another non-key column | Customer city in an orders table |
| BCNF | Every determinant is a candidate key | `tutor → subject` in (student, subject, tutor) |
| 4NF | No independent multi-valued facts in one table | Skills × languages |
| 5NF | No join dependencies beyond the keys | Rare three-way relationships |

## Redundancy that is not redundancy

Before you "fix" a duplicated value, ask: **is it the same fact?**

The shop's `order_items.unit_price` looks like a copy of `products.price`. It is not. It records
**what the customer paid at the time**, which is a different fact:

```sql
SELECT p.name, p.price AS price_today, oi.order_id, oi.unit_price AS price_paid
FROM order_items oi
JOIN products p ON p.id = oi.product_id
WHERE oi.unit_price <> p.price
ORDER BY p.name, oi.order_id;
```
```text
            name             | price_today | order_id | price_paid 
-----------------------------+-------------+----------+------------
 Laptop Air 13               |      999.00 |       13 |     949.00
 Laptop Pro 14               |     1499.00 |       21 |    1449.00
 Mechanical Keyboard         |       89.00 |       11 |      85.00
 Noise-Cancelling Headphones |      249.00 |       26 |     239.00
 Phone X                     |      799.00 |       18 |     779.00
(5 rows)
```

If `order_items` referenced `products.price` instead, every price change would silently rewrite
old invoices. The same holds for an order's shipping address (the address **on that order**, not
the customer's current address), a tax rate on an invoice, or a user's name on a signed contract.
These are **snapshots**, and they belong in the table that describes the event.

:::tip The question that settles it
"If the source value changes tomorrow, should this row change too?" Yes → it is a copy; normalize
it away (or treat it as deliberate denormalization). No → it is a separate historical fact; keep
it.
:::

## Denormalization: breaking the rules on purpose

:::eli10 The shortcut path
The proper road to school goes around the park. Kids wear a shortcut path across the grass
because it is faster. Denormalization is building that shortcut deliberately: you store a fact
twice so that reading it is faster, and you accept the job of keeping both copies in sync.
:::

**Normalize first, denormalize when you measure a need.** Good reasons:

- A hot read path does the same expensive join or aggregate thousands of times per second.
- Reports and dashboards scan huge amounts of data (often better served by a separate analytics
  store, Volume 5).
- A value must be available without a join for an index or a constraint (sorting a product list
  by average rating).

Common techniques, from safest to riskiest:

| Technique | Kept in sync by | Freshness |
|---|---|---|
| Generated column (same row) | The database, automatically | Always |
| Materialized view (Chapter 4) | `REFRESH` | As of last refresh |
| Cached aggregate or copied column, maintained by triggers (Chapter 11) | The database, in the same transaction | Always, if triggers are correct |
| Copied column maintained by application code | Your code, in a transaction | Until someone writes a path that forgets |
| Copies in another system (cache, search index) | Async jobs, CDC (Volume 5) | Eventually |

### Same-row derived values: generated columns

When the derived value depends only on columns of the **same row**, a generated column is free of
consistency risk:

```sql
-- db: empty
CREATE TABLE invoice_lines (
  id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  quantity   int NOT NULL,
  unit_price numeric(10, 2) NOT NULL,
  line_total numeric(12, 2) GENERATED ALWAYS AS (quantity * unit_price) STORED
);
INSERT INTO invoice_lines (quantity, unit_price) VALUES (3, 9.99), (1, 120.00);
UPDATE invoice_lines SET quantity = 4 WHERE id = 1;
SELECT * FROM invoice_lines ORDER BY id;
```
```text
 id | quantity | unit_price | line_total 
----+----------+------------+------------
  1 |        4 |       9.99 |      39.96
  2 |        1 |     120.00 |     120.00
(2 rows)
```

You cannot write `line_total` directly; it is recomputed on every insert and update. PostgreSQL 18
also adds `VIRTUAL` generated columns (computed when read, not stored), and makes them the
default when you omit the keyword.

### Cross-table copies: a cached counter with a trigger

Showing "4.5 stars (12 reviews)" on every product card means aggregating `reviews` for every card.
Store the summary on the product and maintain it in the same transaction as each review change:

```sql
ALTER TABLE products
  ADD COLUMN review_count int NOT NULL DEFAULT 0,
  ADD COLUMN rating_sum   int NOT NULL DEFAULT 0;

-- backfill from the source of truth
UPDATE products p
SET review_count = s.n, rating_sum = s.total
FROM (SELECT product_id, count(*) AS n, sum(rating) AS total
      FROM reviews GROUP BY product_id) s
WHERE s.product_id = p.id;

CREATE FUNCTION reviews_sync() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    UPDATE products
    SET review_count = review_count + 1, rating_sum = rating_sum + NEW.rating
    WHERE id = NEW.product_id;
  END IF;
  IF TG_OP IN ('DELETE', 'UPDATE') THEN
    UPDATE products
    SET review_count = review_count - 1, rating_sum = rating_sum - OLD.rating
    WHERE id = OLD.product_id;
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER reviews_sync AFTER INSERT OR UPDATE OR DELETE ON reviews
FOR EACH ROW EXECUTE FUNCTION reviews_sync();

INSERT INTO reviews (product_id, customer_id, rating, created_at)
VALUES (1, 4, 3, '2025-09-01 10:00+00');

SELECT name, review_count, round(rating_sum::numeric / review_count, 2) AS avg_rating
FROM products WHERE id = 1;
```
```text
     name      | review_count | avg_rating 
---------------+--------------+------------
 Laptop Pro 14 |            3 |       4.00
(1 row)
```

Storing the sum and the count (rather than the average) lets each change be applied with simple
addition. Chapter 11 covers triggers properly, including their costs: every review write now
also updates and locks a product row, which can become a hot spot for very popular products.

### Detecting drift: the reconciliation query

Every copy can drift: a bulk import that disabled triggers, a bug, a manual fix in production.
Write the query that compares the copy with the source of truth, and run it on a schedule:

```sql
ALTER TABLE products ADD COLUMN review_count int NOT NULL DEFAULT 0;
UPDATE products p SET review_count = s.n
FROM (SELECT product_id, count(*) AS n FROM reviews GROUP BY product_id) s
WHERE s.product_id = p.id;

UPDATE products SET review_count = 99 WHERE id = 7;      -- simulate a bug

SELECT p.id, p.name, p.review_count AS stored,
       count(r.id) AS actual
FROM products p
LEFT JOIN reviews r ON r.product_id = p.id
GROUP BY p.id
HAVING p.review_count <> count(r.id);
```
```text
 id |        name         | stored | actual 
----+---------------------+--------+--------
  7 | Mechanical Keyboard |     99 |      2
(1 row)
```

Zero rows means healthy. Anything else is a bug report, and the same query (turned into an
`UPDATE … FROM`) is the repair script.

:::warning Denormalization checklist
Before adding a copy, write down: **who updates it** (trigger, app, job), **when** (same
transaction or later), **how stale it may be**, **how you detect drift** (the reconciliation
query) and **how you rebuild it** from the source of truth. If you cannot answer all five, do
not denormalize yet; add an index or a materialized view first.
:::

## Practice

:::question Q1. Name the three anomalies and give a one-line example of each.
**Answer:** **Update**: a customer's city is stored on every order, and changing it in only some
rows leaves contradictions. **Insert**: you cannot add a product until someone orders it,
because every row needs an order id. **Delete**: deleting a customer's only order also deletes
the only record of that customer.
:::

:::question Q2. What does the functional dependency `isbn → title` mean, and can a query prove it?
**Answer:** Any two rows with the same ISBN must have the same title. A query can only disprove
it (find an ISBN with two titles). FDs come from business rules; enforce them by making the
determinant (`isbn`) the key of the table that holds `title`.
:::

:::question Q3. A table `enrollments (student_id, course_id, grade, student_name)` has primary key `(student_id, course_id)`. Which normal form does it violate, and how do you fix it?
**Answer:** 2NF: `student_name` depends only on `student_id`, part of the composite key. Move it
to `students (student_id PK, student_name)` and keep `enrollments (student_id, course_id, grade)`.
:::

:::question Q4. A table `employees (id PK, department_id, department_name)`. Which normal form is violated?
**Answer:** 3NF: `id → department_id → department_name` is a transitive dependency.
`department_name` describes the department, not the employee. Move it to `departments
(id PK, name)`.
:::

:::question Q5. Why is `order_items.unit_price` not a violation of normalization even though products have a price?
**Answer:** It is a different fact: the price paid at the time of the order, which must not change
when the catalogue price changes later. Normalization removes duplicate copies of the **same**
fact; historical snapshots are separate facts.
:::

:::question Q6. What does this return?
```sql
SELECT count(*) FROM (
  SELECT DISTINCT country FROM customers
) t;
```

**Answer:** 9. The 12 customers live in 9 distinct countries (three in India, two in the USA). In a
normalized design you might expect a `countries` table with 9 rows; the query shows how
`SELECT DISTINCT` on a column reveals the candidate rows of such a table.
:::

:::question Q7. When is it reasonable to denormalize, and what must you add when you do?
**Answer:** When measurements show a hot read path or report is too slow with joins/aggregates
and an index or a materialized view is not enough. Along with the copy you must define who keeps
it updated and when, how stale it may be, a reconciliation query that detects drift, and a way
to rebuild it from the source of truth.
:::

:::exercise Normalize a gym sign-up sheet
A gym tracks classes in one table:

`class_bookings (member_email, member_name, member_phone, class_code, class_title, instructor,
instructor_phone, class_day, booked_at)` with key `(member_email, class_code)`.

Rules: a member has one name and phone; a class has one title, one instructor and one day; an
instructor has one phone. List the FDs, name the violations, design 3NF tables, and prove the
decomposition is lossless on sample data.

**Solution**

FDs: `member_email → member_name, member_phone` (partial, violates 2NF), `class_code →
class_title, instructor, class_day` (partial, violates 2NF), `instructor → instructor_phone`
(transitive via class_code, violates 3NF), `(member_email, class_code) → booked_at` (fine).

```sql
-- db: empty
CREATE TABLE class_bookings (member_email text, member_name text, member_phone text,
  class_code text, class_title text, instructor text, instructor_phone text,
  class_day text, booked_at date, PRIMARY KEY (member_email, class_code));
INSERT INTO class_bookings VALUES
  ('ana@x.com', 'Ana', '111', 'YOGA1', 'Morning Yoga', 'Lee', '900', 'Mon', '2025-03-01'),
  ('ana@x.com', 'Ana', '111', 'SPIN2', 'Spin Blast',   'Kim', '901', 'Wed', '2025-03-02'),
  ('bo@x.com',  'Bo',  '222', 'YOGA1', 'Morning Yoga', 'Lee', '900', 'Mon', '2025-03-03');

CREATE TABLE members     AS SELECT DISTINCT member_email, member_name, member_phone
                            FROM class_bookings;
CREATE TABLE instructors AS SELECT DISTINCT instructor, instructor_phone
                            FROM class_bookings;
CREATE TABLE classes     AS SELECT DISTINCT class_code, class_title, instructor, class_day
                            FROM class_bookings;
CREATE TABLE bookings    AS SELECT member_email, class_code, booked_at
                            FROM class_bookings;

WITH rejoined AS (
  SELECT b.member_email, m.member_name, m.member_phone, b.class_code, c.class_title,
         c.instructor, i.instructor_phone, c.class_day, b.booked_at
  FROM bookings b
  JOIN members m     USING (member_email)
  JOIN classes c     USING (class_code)
  JOIN instructors i USING (instructor)
)
SELECT (SELECT count(*) FROM (TABLE class_bookings EXCEPT TABLE rejoined) x) AS missing,
       (SELECT count(*) FROM (TABLE rejoined EXCEPT TABLE class_bookings) y) AS extra;
```
```text
 missing | extra 
---------+-------
       0 |     0
(1 row)
```

Four tables, each about one thing: members, instructors, classes (with a foreign key to
instructors) and bookings (the junction between members and classes). `TABLE x` is shorthand
for `SELECT * FROM x`. In a real migration you would then add primary keys and foreign keys to
the new tables.
:::

:::exercise Find dirty data before normalizing
Before splitting `order_sheet`, the team wants to know whether the FD `customer_email →
customer_name, customer_city` actually holds in the data. Write a query that lists every email
with conflicting values and shows the conflicting values.

**Solution**

```sql
-- db: empty
CREATE TABLE order_sheet (order_id int, customer_email text, customer_name text,
                          customer_city text);
INSERT INTO order_sheet VALUES
  (1, 'asha@example.com', 'Asha Patel', 'Mumbai'),
  (2, 'asha@example.com', 'Asha Patel', 'Pune'),
  (3, 'ben@example.com',  'Ben Carter', 'London'),
  (4, 'ben@example.com',  'Benjamin Carter', 'London'),
  (5, 'chen@example.com', 'Chen Wei', 'Shanghai');

SELECT customer_email,
       array_agg(DISTINCT customer_name) AS names,
       array_agg(DISTINCT customer_city) AS cities
FROM order_sheet
GROUP BY customer_email
HAVING count(DISTINCT customer_name) > 1
    OR count(DISTINCT customer_city) > 1
ORDER BY customer_email;
```
```text
  customer_email  |              names               |    cities     
------------------+----------------------------------+---------------
 asha@example.com | {"Asha Patel"}                   | {Mumbai,Pune}
 ben@example.com  | {"Ben Carter","Benjamin Carter"} | {London}
(2 rows)
```

Each result row is a decision for the business: which name and city are correct? Often the rule
is "take the value from the most recent order" (a `DISTINCT ON (customer_email) … ORDER BY
customer_email, order_id DESC` from Chapter 3). Settle this **before** creating the `customers`
table with `customer_email` as its key.
:::

:::exercise Keep a denormalized order total honest
The orders list page shows each order's total, and the team added `orders.total` to avoid
summing `order_items` for every row. Write (a) the backfill, (b) a reconciliation query, and
(c) show that the reconciliation catches a manual change to an order line.

**Solution**

```sql
ALTER TABLE orders ADD COLUMN total numeric(12, 2);

-- (a) backfill from the source of truth
UPDATE orders o SET total = s.sum
FROM (SELECT order_id, sum(quantity * unit_price) AS sum
      FROM order_items GROUP BY order_id) s
WHERE s.order_id = o.id;

-- someone edits a line directly, bypassing the code that maintains orders.total
UPDATE order_items SET quantity = 3 WHERE order_id = 1 AND product_id = 5;

-- (b) reconciliation: stored vs actual
SELECT o.id, o.total AS stored, sum(oi.quantity * oi.unit_price) AS actual
FROM orders o
JOIN order_items oi ON oi.order_id = o.id
GROUP BY o.id
HAVING o.total IS DISTINCT FROM sum(oi.quantity * oi.unit_price);
```
```text
 id | stored  | actual  
----+---------+---------
  1 | 1524.98 | 1537.97
(1 row)
```

(c) The reconciliation finds order 1, whose stored total no longer matches its lines.
`IS DISTINCT FROM` also catches NULL totals that were never filled in. In production, run this
on a schedule, alert on any rows, and fix the root cause (for example, maintain the total with a
trigger on `order_items`, Chapter 11).
:::

:::remember
- Normalization stores each fact once; its goal is to prevent update, insert and delete anomalies.
- A functional dependency `X → Y` means X decides Y; FDs come from business rules, and data can
  only disprove them.
- 1NF: one value per cell. 2NF: no dependency on part of a composite key. 3NF: no dependency on a
  non-key column. "The key, the whole key, and nothing but the key."
- BCNF: every determinant is a candidate key; it can cost you a rule that no longer fits in one
  table. 4NF splits independent lists; 5NF is rare.
- Split on a determinant and check losslessness with `EXCEPT` both ways.
- Historical snapshots (price paid, address on an order) are separate facts, not redundancy.
- Denormalize only after measuring, prefer generated columns and materialized views, and always
  pair a copy with a sync mechanism, a reconciliation query and a rebuild path.
:::
