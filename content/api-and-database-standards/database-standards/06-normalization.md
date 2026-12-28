# Normalization

:::goals
- See what goes wrong if a fact is stored twice
- Use the first three normal forms in practice
- Decide when double data is allowed
- Repair a bad table step by step
:::

## Every fact once

:::eli10 The new telephone number
Grandma has a new number. If it is only in one book by the phone, you change it once. If it is in the book, on the fridge, in Dad's phone and on a note in the car, you forget one. A year later, somebody calls the wrong number. Normalizing means: every fact stands in exactly one place.
:::

A table as it often comes from a spreadsheet:

```sql
-- db: empty
CREATE TABLE sales (order_no int, customer text, city text, products text, total int);
INSERT INTO sales VALUES
  (1, 'Ana Lima', 'Lisbon', 'Tea, Mug', 1350),
  (2, 'Bo Chen',  'Berlin', 'Tea',       450),
  (3, 'Ana Lima', 'Porto',  'Mug',       900);

SELECT customer, array_agg(DISTINCT city) AS cities FROM sales GROUP BY customer ORDER BY 1;
SELECT count(*) AS sold_tea FROM sales WHERE products LIKE '%Tea%';
```

```text
 customer |     cities
----------+----------------
 Ana Lima | {Lisbon,Porto}
 Bo Chen  | {Berlin}
(2 rows)

 sold_tea
----------
        2
(1 row)
```

Where does Ana live? Nobody knows. Three typical problems (*anomalies*):

- **Change**: Ana moves, and you must change many rows. One is forgotten.
- **Insert**: a new customer without an order cannot be stored.
- **Delete**: if you delete Bo's only order, Bo has disappeared.

And with "Tea, Mug" in one field, you cannot count, sum or set a foreign key. `LIKE '%Tea%'` would also find "Teapot".

## The three steps

**First normal form: one value per field.** No lists in text, no `phone1, phone2, phone3`. Each value gets its own row.

**Second normal form: everything depends on the *whole* key.** With the key `(order_id, product_id)`, the name of the product depends only on `product_id`. So it belongs to `products`.

**Third normal form: nothing depends on something that is not a key.** In `customers (id, zip, city)`, the city depends on the zip code. In `orders`, `customer_city` depends on the customer.

There is a sentence that everybody remembers: every column tells something about **the key, the whole key, and nothing but the key**.

```mermaid
flowchart LR
  A["sales: everything in one table"] --> B["1. one value per field"]
  B --> C["2. parts of the key: own tables"]
  C --> D["3. facts about other facts: own tables"]
```

## The repair

```sql
-- db: empty
CREATE TABLE sales (order_no int, customer text, city text, products text, total int);
INSERT INTO sales VALUES (1, 'Ana Lima', 'Lisbon', 'Tea, Mug', 1350), (2, 'Bo Chen', 'Berlin', 'Tea', 450),
                         (3, 'Ana Lima', 'Porto', 'Mug', 900);

CREATE TABLE customers (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text UNIQUE NOT NULL, city text);
CREATE TABLE products  (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text UNIQUE NOT NULL);
CREATE TABLE orders    (id int PRIMARY KEY, customer_id int NOT NULL REFERENCES customers);
CREATE TABLE order_items (order_id int REFERENCES orders, product_id int REFERENCES products,
                          PRIMARY KEY (order_id, product_id));

-- the newest order decides about the city
INSERT INTO customers (name, city)
SELECT DISTINCT ON (customer) customer, city FROM sales ORDER BY customer, order_no DESC;

INSERT INTO products (name)
SELECT DISTINCT trim(p) FROM sales, unnest(string_to_array(products, ',')) p ORDER BY 1;

INSERT INTO orders SELECT s.order_no, c.id FROM sales s JOIN customers c ON c.name = s.customer;

INSERT INTO order_items
SELECT s.order_no, p.id FROM sales s, unnest(string_to_array(s.products, ',')) x JOIN products p ON p.name = trim(x);

SELECT c.name, c.city, count(DISTINCT o.id) AS orders, count(*) AS items
FROM customers c JOIN orders o ON o.customer_id = c.id JOIN order_items i ON i.order_id = o.id
GROUP BY c.id ORDER BY c.name;
```

```text
   name   |  city  | orders | items
----------+--------+--------+-------
 Ana Lima | Porto  |      2 |     3
 Bo Chen  | Berlin |      1 |     1
(2 rows)
```

The result:

```mermaid
erDiagram
  CUSTOMERS ||--o{ ORDERS : places
  ORDERS ||--|{ ORDER_ITEMS : contains
  PRODUCTS ||--o{ ORDER_ITEMS : ""
```

Real old data also contains "ana lima" and "Ana  Lima". Cleaning takes longer than creating tables.

## Further normal forms

- **BCNF** is a stricter third one, for tables with several keys that overlap.
- **Fourth**: no two independent lists in one table (languages *and* hobbies of a person: two tables).
- **Fifth and sixth** hardly matter in practice.

If you reach the third one, almost everything is good.

## When is double data allowed?

:::eli10 A copy on the fridge
The number of the pizza service is in the phone book *and* on the fridge, because you need it every Friday. That is fine, as long as everybody knows: the phone book is the original, and the fridge is only a copy.
:::

Doubling on purpose is called **denormalization**. Good reasons:

| Case | Example |
|---|---|
| **History** | the price in the order item (this is not really double) |
| **Counters** | `posts.like_count` instead of counting a million rows |
| **Reports** | daily sums in an own table |
| **Search** | everything about a product in one document of the search engine |

The rules for that:

1. First normalized, then measured, then doubled.
2. One original; the copy can be calculated again at any time.
3. The copy is updated in the same transaction, by a trigger, or by a job, and never "sometimes by hand".
4. Check regularly whether both still fit together.

A materialized view is a copy that the database manages itself:

```sql
CREATE MATERIALIZED VIEW sales_per_product AS
SELECT p.id, p.name, sum(i.quantity) AS sold, sum(i.quantity * i.unit_price) AS revenue
FROM products p JOIN order_items i ON i.product_id = p.id
GROUP BY p.id;
CREATE UNIQUE INDEX ON sales_per_product (id);

SELECT name, sold, revenue FROM sales_per_product ORDER BY revenue DESC LIMIT 3;
REFRESH MATERIALIZED VIEW CONCURRENTLY sales_per_product;
```

```text
     name      | sold | revenue
---------------+------+---------
 Laptop Pro 14 |    3 | 4447.00
 Phone X       |    4 | 3176.00
 Laptop Air 13 |    3 | 2947.00
(3 rows)
```

And columns that can be calculated from others in the same row can be calculated by the database: `total numeric GENERATED ALWAYS AS (quantity * unit_price) STORED`.

## Practice

:::question Q1. Which three problems does double data cause?
**Answer:** Changing in many places, not being able to insert something without something else, and losing facts when deleting.
:::

:::question Q2. What is the first normal form?
**Answer:** Each field contains exactly one value: no lists in text and no numbered columns such as `phone1`, `phone2`.
:::

:::question Q3. What does "the key, the whole key, and nothing but the key" mean?
**Answer:** Each column describes the thing that the primary key names: completely, and not another column that is not a key.
:::

:::question Q4. Is unit_price in order_items a violation?
**Answer:** No. It is the price at the time of the order, another fact than the present price.
:::

:::question Q5. When may you denormalize?
**Answer:** If a measurement shows that it is needed, and it is clear what the original is and how the copy is kept up to date.
:::

:::exercise Which normal form is broken?
(a) `employees (id, name, department, department_phone)` (b) `films (id, title, actors text)` (c) `enrolments (student_id, course_id, course_title, grade)`

**Solution**

(a) Third: the phone number depends on the department. → `departments (id, name, phone)`. (b) First: a list in a text. → `film_actors (film_id, actor_id, role)`. (c) Second: the title depends only on `course_id`. → belongs to `courses`.
:::

:::exercise A counter for likes
`posts.like_count` should be fast and right. Write the two statements for a new like in one transaction, so that a double click counts only once.

**Solution**

```sql
-- db: empty
CREATE TABLE posts (id int PRIMARY KEY, like_count int NOT NULL DEFAULT 0);
CREATE TABLE likes (post_id int, user_id int, PRIMARY KEY (post_id, user_id));
INSERT INTO posts VALUES (1);

WITH new AS (INSERT INTO likes VALUES (1, 7) ON CONFLICT DO NOTHING RETURNING post_id)
UPDATE posts SET like_count = like_count + 1 FROM new WHERE posts.id = new.post_id;
WITH new AS (INSERT INTO likes VALUES (1, 7) ON CONFLICT DO NOTHING RETURNING post_id)
UPDATE posts SET like_count = like_count + 1 FROM new WHERE posts.id = new.post_id;

SELECT like_count, (SELECT count(*) FROM likes) AS real FROM posts;
```

```text
 like_count | real
------------+------
          1 |    1
(1 row)
```

The counter only goes up if a row was really inserted.
:::

:::remember
- Every fact stands in exactly one place.
- One value per field; every column depends on the key, the whole key, and nothing but the key.
- Reach the third normal form, then stop.
- Double data only after measuring, with one original and an automatic copy.
- Contract data is copied on purpose.
:::
