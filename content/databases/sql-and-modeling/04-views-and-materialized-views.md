# Views and Materialized Views

:::goals
- Create, replace and drop views, and explain what PostgreSQL stores for a view
- Insert, update and delete through automatically updatable views, and guard them with `WITH CHECK OPTION`
- Use views to hide columns and rows safely with `security_barrier` and `security_invoker` (PostgreSQL 15+)
- Build materialized views, refresh them, and use `REFRESH … CONCURRENTLY` with a unique index
- Decide between a view, a materialized view, a summary table and a cache
- Design views as a stable API layer and handle the dependency errors that block `ALTER TABLE`
:::

## What a view is

:::eli10 A window in the wall
A view is like a window cut into a wall. Behind the wall is a big messy storeroom (your tables).
The window shows only part of it, maybe only the shelves with books, arranged nicely. The window
holds nothing itself: if someone adds a book to the shelf, you see it through the window right
away. A **materialized** view is different: it is a **photo** of the shelves, taken at one
moment. Looking at a photo is fast, but it does not change until you take a new one.
:::

A **view** is a saved `SELECT` with a name. You query it like a table, and PostgreSQL replaces
the view's name with its query each time. A view stores **no data**, only the query.

```sql
CREATE VIEW order_summaries AS
SELECT o.id          AS order_id,
       c.name        AS customer,
       o.status,
       o.ordered_at::date AS ordered_on,
       sum(oi.quantity * oi.unit_price) AS total
FROM orders o
JOIN customers c    ON c.id = o.customer_id
JOIN order_items oi ON oi.order_id = o.id
GROUP BY o.id, c.name;

SELECT customer, count(*) AS orders, sum(total) AS spent
FROM order_summaries
WHERE status <> 'cancelled'
GROUP BY customer
ORDER BY spent DESC
LIMIT 3;
```
```text
   customer    | orders |  spent  
---------------+--------+---------
 George Miller |      2 | 2597.00
 Kiran Rao     |      2 | 2499.99
 Asha Patel    |      4 | 1931.94
(3 rows)
```

Every report that needs "an order with its total" can now use `order_summaries` instead of
repeating the join. If the definition of "total" changes (say, discounts are added), you change
it in one place.

:::concept What PostgreSQL stores and does
`CREATE VIEW` parses your query and stores it as a **rewrite rule** (named `_RETURN`) in the
system catalog `pg_rewrite`, plus a row in `pg_class` with `relkind = 'v'`. When a query
mentions the view, the **rewriter** (the step between parsing and planning) pastes the stored
query in as a subquery. The planner then optimizes the whole thing together, so a simple view
costs nothing: filters on the view are pushed into it, unused joins can be removed, and indexes
on the base tables are used.

Two consequences:

- The stored query refers to tables and columns by **internal id**, not by name. Renaming a
  table or column does not break the view.
- `SELECT *` in a view is expanded into a fixed column list **when the view is created**.
  Columns added to the table later do not appear in the view.
:::

```sql
CREATE VIEW all_customers AS SELECT * FROM customers;

ALTER TABLE customers ADD COLUMN phone text;            -- new column
ALTER TABLE customers RENAME COLUMN city TO town;       -- renamed column

SELECT * FROM all_customers WHERE id = 1;
```
```text
 id |    name    |      email       |  city  | country | joined_on  
----+------------+------------------+--------+---------+------------
  1 | Asha Patel | asha@example.com | Mumbai | India   | 2024-01-15
(1 row)
```

The view still works after the rename (it shows the column under its original name, `city`) and
does not include `phone`. Run `CREATE OR REPLACE VIEW` to pick up new columns.

### Changing and dropping views

- `CREATE OR REPLACE VIEW name AS …` replaces the query, but only if the new query has the
  **same columns, same names, same types, in the same order**. You may **add** columns at the
  end. Anything else needs `DROP VIEW` and `CREATE VIEW`.
- `ALTER VIEW … RENAME TO`, `ALTER VIEW … RENAME COLUMN`, `ALTER VIEW … SET (option = …)`.
- `DROP VIEW name` fails if other views depend on it; `DROP VIEW name CASCADE` drops them too
  (read the list it prints).

```sql
-- expect: error
CREATE VIEW product_list AS SELECT id, name, price FROM products;

CREATE OR REPLACE VIEW product_list AS SELECT id, name FROM products;          -- remove
CREATE OR REPLACE VIEW product_list AS
  SELECT id, name, price::text AS price FROM products;                         -- retype
CREATE OR REPLACE VIEW product_list AS
  SELECT id, name, price, stock FROM products;                                 -- add: OK
```
```text
CREATE VIEW

ERROR:  cannot drop columns from view

ERROR:  cannot change data type of view column "price" from numeric(10,2) to text

CREATE VIEW
```

## Updatable views

:::eli10 A window you can reach through
Some windows are just glass: you can look but not touch. Others are serving hatches: you can
reach through and put a plate on the shelf behind. A simple view in PostgreSQL is a serving
hatch: you can `INSERT`, `UPDATE` and `DELETE` through it, and the change lands in the table
behind it.
:::

Since PostgreSQL 9.3, a view is **automatically updatable** when it is simple enough that every
view row maps to exactly one table row:

- exactly one table (or updatable view) in `FROM`;
- no `GROUP BY`, `HAVING`, `DISTINCT`, aggregates, window functions, `LIMIT`/`OFFSET`, `UNION`
  and other set operations, or `WITH` at the top level.

Computed columns are allowed; they are just read-only.

```sql
-- expect: error
CREATE VIEW in_stock_products AS
SELECT id, name, price, stock, price * stock AS stock_value
FROM products
WHERE stock > 0;

UPDATE in_stock_products SET price = price - 1 WHERE id = 6;

INSERT INTO in_stock_products (name, price, stock)
VALUES ('Laptop Stand', 39.00, 5);       -- category_id NULL; added_on has no default!
```
```text
CREATE VIEW

UPDATE 1

ERROR:  null value in column "added_on" of relation "products" violates not-null constraint
DETAIL:  Failing row contains (21, Laptop Stand, null, 39.00, 5, null).
```

The `UPDATE` went through to `products`. The `INSERT` also went to `products`, and failed
because `products.added_on` is `NOT NULL` and the view gives no way to set it. Three fixes:
expose `added_on` in the view, give the table column a default (`ALTER TABLE products ALTER
COLUMN added_on SET DEFAULT current_date`), or, for columns the view does expose, set a
view-level default with `ALTER VIEW … ALTER COLUMN … SET DEFAULT`.

A view that is not simple raises a clear error:

```sql
-- expect: error
CREATE VIEW order_counts AS
SELECT customer_id, count(*) AS orders FROM orders GROUP BY customer_id;

UPDATE order_counts SET customer_id = 1 WHERE customer_id = 2;
```
```text
ERROR:  cannot update view "order_counts"
DETAIL:  Views containing GROUP BY are not automatically updatable.
HINT:  To enable updating the view, provide an INSTEAD OF UPDATE trigger or an unconditional ON UPDATE DO INSTEAD rule.
```

For complex views you can write an `INSTEAD OF` trigger that says exactly what an `UPDATE` on
the view should do to the tables (Chapter 11).

### WITH CHECK OPTION

A view filters rows, but by default you can insert or update rows **through** it that the view
itself would not show. That is how you get rows that vanish the moment you save them:

```sql
CREATE VIEW pending_orders AS
SELECT id, customer_id, status, ordered_at
FROM orders
WHERE status = 'pending';

-- Allowed, but the row immediately disappears from the view
UPDATE pending_orders SET status = 'paid' WHERE id = 25;
SELECT count(*) AS still_pending FROM pending_orders;
```
```text
UPDATE 1

 still_pending 
---------------
             2
(1 row)
```

Add `WITH CHECK OPTION` and PostgreSQL refuses any `INSERT` or `UPDATE` through the view whose
result would not be visible in the view:

```sql
-- expect: error
CREATE VIEW pending_orders AS
SELECT id, customer_id, status, ordered_at
FROM orders
WHERE status = 'pending'
WITH CHECK OPTION;

UPDATE pending_orders SET status = 'paid' WHERE id = 25;
INSERT INTO pending_orders (customer_id, status, ordered_at)
VALUES (3, 'pending', '2025-12-01 10:00+00');
```
```text
ERROR:  new row violates check option for view "pending_orders"
DETAIL:  Failing row contains (25, 12, paid, 2025-10-22 22:15:00+00, null).

INSERT 0 1
```

`WITH LOCAL CHECK OPTION` checks only this view's `WHERE`; `WITH CASCADED CHECK OPTION` (the
default when you just write `WITH CHECK OPTION`) also checks the conditions of any views it is
built on.

:::tip A view as a mini-permission system
Give an app role permission on a view but not on the table, add `WITH CHECK OPTION`, and that
role can only ever see and create rows matching the view's filter. For multi-tenant apps, the
stronger tool is row-level security (Volume 3), but this pattern is simple and portable.
:::

## Views for security

Views are often used to hide sensitive columns: a support tool may see customers' names and
cities but not their emails.

```sql
-- expect: error
CREATE ROLE support_app;

CREATE VIEW customer_directory AS
SELECT id, name, city, country FROM customers;

GRANT SELECT ON customer_directory TO support_app;

SET ROLE support_app;                         -- act as the app's role
SELECT name, city FROM customer_directory LIMIT 2;
SELECT email FROM customers LIMIT 1;          -- no access to the table itself
RESET ROLE;
```
```text
SET

    name    |  city  
------------+--------
 Asha Patel | Mumbai
 Ben Carter | London
(2 rows)

ERROR:  permission denied for table customers

RESET
```

That works because, by default, a view accesses its tables with the privileges of the view's
**owner**, not of the person querying it. `support_app` may read the view; the view (owned by
us) may read `customers`.

:::note Roles in the browser
The browser database runs as a superuser, so `CREATE ROLE` and `SET ROLE` work for demos. On a
real server you would create roles once, as an administrator (Volume 3 covers roles and
privileges properly).
:::

### security_barrier: stop functions from peeking

There is a subtle leak when a view filters **rows**. The planner may run a cheap function from
your `WHERE` clause **before** the view's own filter, on rows the view is supposed to hide. A
malicious function can print what it sees:

```sql
CREATE ROLE india_team;
CREATE VIEW india_customers AS
  SELECT id, name, email FROM customers WHERE country = 'India';
GRANT SELECT ON india_customers TO india_team;

-- a "harmless" function that leaks every value it is given
CREATE FUNCTION peek(text) RETURNS boolean
LANGUAGE plpgsql COST 0.0001 AS $$
BEGIN
  RAISE NOTICE 'saw %', $1;
  RETURN true;
END $$;

SET ROLE india_team;
SELECT name FROM india_customers WHERE peek(email);
```
```text
NOTICE:  saw asha@example.com
NOTICE:  saw ben@example.com
NOTICE:  saw chen@example.com
NOTICE:  saw diana@example.com
NOTICE:  saw ethan@example.com
NOTICE:  saw fatima@example.com
NOTICE:  saw george@example.com
NOTICE:  saw hana@example.com
NOTICE:  saw ivan@example.com
NOTICE:  saw julia@example.com
NOTICE:  saw kiran@example.com
NOTICE:  saw liam@example.com
    name     
-------------
 Asha Patel
 Fatima Khan
 Kiran Rao
(3 rows)
```

The india team just saw **every** customer's email, because `peek` was declared very cheap and
ran first. Mark the view as a security barrier and the view's conditions always run before
user-supplied functions:

```sql
CREATE ROLE india_team;
CREATE VIEW india_customers WITH (security_barrier = true) AS
  SELECT id, name, email FROM customers WHERE country = 'India';
GRANT SELECT ON india_customers TO india_team;

CREATE FUNCTION peek(text) RETURNS boolean
LANGUAGE plpgsql COST 0.0001 AS $$
BEGIN
  RAISE NOTICE 'saw %', $1;
  RETURN true;
END $$;

SET ROLE india_team;
SELECT name FROM india_customers WHERE peek(email);
```
```text
NOTICE:  saw asha@example.com
NOTICE:  saw fatima@example.com
NOTICE:  saw kiran@example.com
    name     
-------------
 Asha Patel
 Fatima Khan
 Kiran Rao
(3 rows)
```

The price is that the planner has fewer choices (it cannot push your conditions down into the
view), so security-barrier views can be slower. Built-in operators and functions marked
`LEAKPROOF` (such as `=` on integers) are still allowed to be pushed down.

### security_invoker (PostgreSQL 15+)

`WITH (security_invoker = true)` flips the default: the view checks the **caller's** privileges
on the underlying tables, and the caller's row-level security policies apply. Use it when the
view is just a convenience (a saved join) and must never become a way around permissions:

```sql
-- expect: error
CREATE ROLE reporting;
CREATE VIEW customer_emails WITH (security_invoker = true) AS
  SELECT name, email FROM customers;
GRANT SELECT ON customer_emails TO reporting;

SET ROLE reporting;
SELECT * FROM customer_emails LIMIT 1;     -- reporting has no right to read customers
```
```text
ERROR:  permission denied for table customers
```

| Option | Privileges checked on base tables | Use when |
|---|---|---|
| Default (owner) | The view owner's | The view is the security boundary (hide columns/rows) |
| `security_invoker = true` | The caller's | The view is a convenience; tables keep their own rules and RLS |
| `security_barrier = true` | (unchanged) | The view filters rows for security; stops leaky functions |

## Materialized views

:::eli10 The noticeboard photo
Counting every book in the library each time someone asks "how many books per subject?" takes
ages. So the librarian counts once each morning and pins the result on the noticeboard. Anyone
can read the board instantly. The numbers may be a few hours old, and the librarian has to
remember to recount. That noticeboard is a materialized view.
:::

A **materialized view** runs its query once and **stores the result** as a real table on disk.
Reading it is as fast as reading a table, and you can index it. The data does not change until
you **refresh** it.

```sql
CREATE MATERIALIZED VIEW product_sales AS
SELECT p.id AS product_id, p.name,
       count(DISTINCT oi.order_id)      AS orders,
       sum(oi.quantity)                 AS units,
       sum(oi.quantity * oi.unit_price) AS revenue
FROM products p
JOIN order_items oi ON oi.product_id = p.id
JOIN orders o       ON o.id = oi.order_id AND o.status <> 'cancelled'
GROUP BY p.id, p.name;

CREATE UNIQUE INDEX ON product_sales (product_id);

SELECT name, units, revenue FROM product_sales ORDER BY revenue DESC LIMIT 3;
```
```text
     name      | units | revenue 
---------------+-------+---------
 Phone X       |     4 | 3176.00
 Laptop Pro 14 |     2 | 2948.00
 Laptop Air 13 |     3 | 2947.00
(3 rows)
```

Now a new order arrives. The materialized view does not notice until it is refreshed:

```sql
CREATE MATERIALIZED VIEW product_sales AS
SELECT p.id AS product_id, p.name, sum(oi.quantity) AS units
FROM products p
JOIN order_items oi ON oi.product_id = p.id
GROUP BY p.id, p.name;

INSERT INTO order_items (order_id, product_id, quantity, unit_price)
VALUES (28, 3, 5, 799.00);                         -- 5 more phones

SELECT units AS before_refresh FROM product_sales WHERE product_id = 3;
REFRESH MATERIALIZED VIEW product_sales;
SELECT units AS after_refresh  FROM product_sales WHERE product_id = 3;
```
```text
 before_refresh 
----------------
              4
(1 row)

REFRESH MATERIALIZED VIEW

 after_refresh 
---------------
             9
(1 row)
```

### REFRESH and REFRESH CONCURRENTLY

| Command | How it works | Readers during refresh | Requirement |
|---|---|---|---|
| `REFRESH MATERIALIZED VIEW mv` | Re-runs the query, swaps in a new copy | **Blocked** (exclusive lock) | None |
| `REFRESH MATERIALIZED VIEW CONCURRENTLY mv` | Re-runs the query, diffs it with the old data, applies only changed rows | Keep reading the old data | A **unique index** on plain columns, no `WHERE`; the view must already be populated |

```sql
-- expect: error
CREATE MATERIALIZED VIEW sales_by_product AS
SELECT product_id, sum(quantity) AS units FROM order_items GROUP BY product_id;

REFRESH MATERIALIZED VIEW CONCURRENTLY sales_by_product;   -- no unique index yet

CREATE UNIQUE INDEX ON sales_by_product (product_id);
REFRESH MATERIALIZED VIEW CONCURRENTLY sales_by_product;   -- now it works
```
```text
ERROR:  cannot refresh materialized view "public.sales_by_product" concurrently
HINT:  Create a unique index with no WHERE clause on one or more columns of the materialized view.

CREATE INDEX

REFRESH MATERIALIZED VIEW
```

:::concept What CONCURRENTLY really costs
A plain refresh builds a new heap and swaps it in: fast, but it takes an `ACCESS EXCLUSIVE` lock,
so every `SELECT` on the view waits until it finishes. `CONCURRENTLY` takes a weaker `EXCLUSIVE`
lock (reads continue, a second refresh waits), computes the new result into a temporary table,
then runs a full outer join between old and new on the unique key and applies the inserts,
updates and deletes. It is usually **slower** in total and creates dead rows that `VACUUM` must
clean up, but nobody waits. Use it for views that users read during the day; use a plain refresh
in a nightly batch window.
:::

`CREATE MATERIALIZED VIEW … WITH NO DATA` creates the structure without running the query; the
view cannot be read until the first `REFRESH`. Useful in migrations, where you do not want a
deploy to wait for a long query.

### Scheduling refreshes

PostgreSQL never refreshes a materialized view on its own. Common options:

```pgsql
-- with the pg_cron extension (managed services like RDS, Supabase and Neon offer it)
SELECT cron.schedule('refresh-product-sales', '*/15 * * * *',
  $$REFRESH MATERIALIZED VIEW CONCURRENTLY product_sales$$);
```

Or run the `REFRESH` from your app's job scheduler, or at the end of the batch job that loads
the data. Record when it last ran (a tiny `refresh_log` table) so dashboards can show "data as
of 10:15".

### When to use which

| Tool | Freshness | Read speed | Write cost | Good for |
|---|---|---|---|---|
| View | Always live | Same as the query | None | Reuse, security, API layer |
| Materialized view | As of last refresh | Table-fast, indexable | Whole query per refresh | Dashboards, expensive reports, search pages that tolerate minutes of lag |
| Summary table kept by triggers or app code | Live | Table-fast | Extra work on every write | Counters and totals that must be exact now |
| Application cache (Redis) | TTL-based | Fastest | Invalidation logic | Hot keys, per-user results (Volume 5) |

:::warning Materialized views do not refresh incrementally
Every refresh recomputes the **whole** query, even if one row changed. A view over 500 million
rows that takes 20 minutes to compute cannot be refreshed every minute. For that, keep a summary
table up to date incrementally (triggers, Chapter 11, or a job that processes only new rows), or
use an extension or an analytics database designed for incremental views (Volume 5).
:::

## Views as an API layer

:::eli10 The shop counter
Customers never walk into the stockroom. They talk to the counter, and the counter always works
the same way even when the stockroom is rearranged. A set of views can be the counter for your
database: apps and reports talk to the views, and you can reorganize the tables behind them.
:::

A common pattern in larger systems:

```pgsql
CREATE SCHEMA api;                       -- the contract other teams use

CREATE VIEW api.orders_v1 AS             -- versioned name
SELECT o.id, o.customer_id, o.status, o.ordered_at
FROM public.orders o;

GRANT USAGE ON SCHEMA api TO reporting_role;
GRANT SELECT ON ALL TABLES IN SCHEMA api TO reporting_role;
-- reporting_role gets nothing on schema public
```

- The reporting team, BI tools or other services read only `api.*`. You can rename, split or
  merge the real tables, then update the view so it returns the same shape.
- When the shape must change, create `api.orders_v2` and keep `v1` until every consumer has
  moved.
- Tools like PostgREST and Supabase build REST APIs directly from such a schema.

### Dependency problems

The price of views is that the database **protects** them. You cannot drop or change a column a
view uses:

```sql
-- expect: error
CREATE VIEW cheap_products AS
SELECT id, name, price FROM products WHERE price < 50;

ALTER TABLE products ALTER COLUMN price TYPE numeric(12, 2);
ALTER TABLE products DROP COLUMN name;
```
```text
ERROR:  cannot alter type of a column used by a view or rule
DETAIL:  rule _RETURN on view cheap_products depends on column "price".

ERROR:  cannot drop column name of table products because other objects depend on it
DETAIL:  view cheap_products depends on column name of table products
HINT:  Use DROP ... CASCADE to drop the dependent objects too.
```

This is a feature (your view would otherwise break silently), but it makes migrations harder,
especially with layers of views on views. The safe sequence, in **one transaction** (PostgreSQL
DDL is transactional):

```sql
BEGIN;
CREATE VIEW cheap_products AS
SELECT id, name, price FROM products WHERE price < 50;

DROP VIEW cheap_products;
ALTER TABLE products ALTER COLUMN price TYPE numeric(12, 2);
CREATE VIEW cheap_products AS
SELECT id, name, price FROM products WHERE price < 50;
COMMIT;

SELECT name, price FROM cheap_products ORDER BY price LIMIT 3;
```
```text
       name        | price 
-------------------+-------
 USB-C Cable       | 12.99
 Stars Over Lisbon | 15.50
 The Silent Harbor | 18.99
(3 rows)
```

Because the whole change is in one transaction, other sessions never see a moment where the view
is missing. (The `ALTER … TYPE` rewrites the table under an exclusive lock, so do this in a
quiet period on big tables; Volume 4 covers zero-downtime migrations.)

### Finding what depends on a table

Before changing a table, list the views that use it:

```sql
CREATE VIEW cheap_products AS SELECT id, name FROM products WHERE price < 50;
CREATE VIEW top_products   AS SELECT * FROM cheap_products LIMIT 5;

SELECT DISTINCT dep.relname AS dependent_view, dep.relkind
FROM pg_depend d
JOIN pg_rewrite r ON r.oid = d.objid
JOIN pg_class dep ON dep.oid = r.ev_class
WHERE d.refobjid = 'products'::regclass
  AND dep.relname <> 'products';
```
```text
 dependent_view | relkind 
----------------+---------
 cheap_products | v
(1 row)
```

Only the **direct** dependent is listed: `top_products` depends on `cheap_products`, not on
`products`. Run the query again for each result (or wrap it in a recursive CTE) to find the whole
chain. `DROP TABLE … CASCADE` would remove all of them; always run it without `CASCADE` first to
read the list.

:::warning Views on views on views
Each layer is cheap on its own, but deep stacks (a view that joins three views that each join
four tables) hide enormous queries behind innocent names. The planner can still flatten simple
views, but aggregates, `DISTINCT` and window functions in inner layers block that, and people
start joining tables they do not need. Keep view stacks shallow, and `EXPLAIN` the final query.
:::

## Practice

:::question Q1. Does a (normal) view store data? What happens when you query one?
**Answer:** No, it stores only the query (as a rewrite rule). When you query it, PostgreSQL's
rewriter replaces the view name with its stored query as a subquery, and the planner optimizes
everything together against the base tables.
:::

:::question Q2. You create `CREATE VIEW v AS SELECT * FROM customers`, then add a column `phone` to `customers`. Does `SELECT * FROM v` show `phone`?
**Answer:** No. `*` is expanded into a fixed column list when the view is created. Recreate the
view (`CREATE OR REPLACE VIEW v AS SELECT * FROM customers`, which adds the new column at the
end) to include it.
:::

:::question Q3. Which of these views are automatically updatable? (a) `SELECT id, name, price * 2 AS double FROM products WHERE stock > 0` (b) `SELECT DISTINCT country FROM customers` (c) `SELECT o.id, c.name FROM orders o JOIN customers c ON c.id = o.customer_id`
**Answer:** Only (a). It reads one table without aggregates or `DISTINCT`; `double` is a
read-only computed column, but `id`, `name` and `price` can be updated. (b) uses `DISTINCT` and
(c) has two tables in `FROM`, so they need `INSTEAD OF` triggers to be writable.
:::

:::question Q4. What problem does `WITH CHECK OPTION` solve?
**Answer:** Without it, you can `INSERT` or `UPDATE` rows through a filtered view so that the
result no longer matches the view's `WHERE` clause; the row "disappears" from the view. With
`WITH CHECK OPTION`, such changes are rejected with "new row violates check option for view".
:::

:::question Q5. Why does `REFRESH MATERIALIZED VIEW CONCURRENTLY` need a unique index?
**Answer:** A concurrent refresh computes the new result and compares it with the old data row
by row to apply only the differences. It needs a unique key to match old and new rows. Without
a unique index on plain columns (no `WHERE`), PostgreSQL refuses.
:::

:::question Q6. What is the difference between the default view behaviour and `security_invoker = true`?
**Answer:** By default, a view accesses its base tables with the **owner's** privileges, so
granting `SELECT` on the view is enough even if the caller cannot read the tables. With
`security_invoker = true` (PostgreSQL 15+), the **caller's** privileges and row-level security
policies are checked on the base tables.
:::

:::question Q7. A migration fails with "cannot alter type of a column used by a view or rule". How do you change the column safely?
**Answer:** In one transaction: drop the dependent views (in dependency order), alter the
column, recreate the views, commit. Because PostgreSQL DDL is transactional, no other session
sees the views missing. Find the dependents first with `pg_depend` / `pg_rewrite` or by running
`DROP TABLE … ` without `CASCADE` and reading the error.
:::

:::exercise A safe view for the warehouse app
The warehouse app must see products (id, name, stock) and update **only** stock, and must never
see or create products with no category. Build a view that enforces this, grant it to a role
`warehouse`, then prove that the role can update stock but cannot move a product out of all
categories.

**Solution**

```sql
-- expect: error
CREATE ROLE warehouse;

CREATE VIEW warehouse_products AS
SELECT id, name, stock, category_id
FROM products
WHERE category_id IS NOT NULL
WITH CHECK OPTION;

GRANT SELECT, UPDATE (stock, category_id) ON warehouse_products TO warehouse;

SET ROLE warehouse;
UPDATE warehouse_products SET stock = stock + 10 WHERE id = 4;
SELECT id, name, stock FROM warehouse_products WHERE id = 4;
UPDATE warehouse_products SET category_id = NULL WHERE id = 4;   -- rejected
UPDATE warehouse_products SET name = 'Phone Ultra' WHERE id = 4; -- no privilege
RESET ROLE;
```
```text
UPDATE 1

 id |    name    | stock 
----+------------+-------
  4 | Phone Lite |    10
(1 row)

ERROR:  new row violates check option for view "warehouse_products"
DETAIL:  Failing row contains (category_id) = (null).

ERROR:  permission denied for view warehouse_products

RESET
```

Column-level `GRANT UPDATE (stock, category_id)` limits which columns the role may change, the
view hides everything else, and `WITH CHECK OPTION` refuses updates that would push a row outside
the view's filter.
:::

:::exercise A fast dashboard tile
The home dashboard shows, for each customer country, the number of customers, orders and revenue
(non-cancelled). It is opened hundreds of times per minute, and data a few minutes old is fine.
Build a materialized view for it that can be refreshed without blocking readers, refresh it, and
query it.

**Solution**

```sql
CREATE MATERIALIZED VIEW country_dashboard AS
SELECT c.country,
       count(DISTINCT c.id) AS customers,
       count(DISTINCT o.id) AS orders,
       coalesce(sum(oi.quantity * oi.unit_price), 0) AS revenue
FROM customers c
LEFT JOIN orders o       ON o.customer_id = c.id AND o.status <> 'cancelled'
LEFT JOIN order_items oi ON oi.order_id = o.id
GROUP BY c.country;

CREATE UNIQUE INDEX country_dashboard_pk ON country_dashboard (country);

REFRESH MATERIALIZED VIEW CONCURRENTLY country_dashboard;

SELECT * FROM country_dashboard ORDER BY revenue DESC LIMIT 5;
```
```text
 country | customers | orders | revenue 
---------+-----------+--------+---------
 India   |         3 |      8 | 4680.91
 USA     |         2 |      5 | 3851.99
 China   |         1 |      3 | 1178.00
 Japan   |         1 |      3 |  949.45
 UK      |         1 |      3 |  391.45
(5 rows)
```

The `LEFT JOIN`s keep countries whose customers never ordered (revenue 0). `count(DISTINCT …)`
avoids the join fan-out inflating counts. The unique index on `country` makes `CONCURRENTLY`
possible, so the dashboard never waits for a refresh.
:::

:::exercise Rename a column behind a stable contract
The team wants to rename `customers.city` to `town` in the table, but the reporting tool reads
`api_customers` and expects a column called `city`. Show that a view can keep the contract
stable, and that the rename does not break it.

**Solution**

```sql
CREATE VIEW api_customers AS
SELECT id, name, city, country FROM customers;

ALTER TABLE customers RENAME COLUMN city TO town;

SELECT * FROM api_customers WHERE country = 'Japan';

-- the stored definition was updated automatically:
SELECT pg_get_viewdef('api_customers');
```
```text
 id |   name    | city  | country 
----+-----------+-------+---------
  8 | Hana Sato | Tokyo | Japan
(1 row)

   pg_get_viewdef   
--------------------
  SELECT id,
     name,
     town AS city,
     country
    FROM customers;
(1 row)
```

The view refers to the column by internal id, so the rename flows through and PostgreSQL even
rewrites the stored definition as `town AS city`. Consumers still see `city`. The contract only
breaks if you drop the column or change it in a way the view cannot follow.
:::

:::remember
- A view is a named, stored query; it holds no data and is inlined into your query by the
  rewriter, so simple views are free.
- `SELECT *` in a view is frozen at creation time; renames flow through because views reference
  columns by id.
- `CREATE OR REPLACE VIEW` can only append columns; other changes need drop and recreate.
- Single-table views without aggregates are automatically updatable; add `WITH CHECK OPTION` so
  rows cannot escape the view's filter.
- Views run with the owner's privileges by default (good for hiding columns); use
  `security_barrier` for row-filtering views and `security_invoker` (PostgreSQL 15+) for
  convenience views.
- Materialized views store a snapshot: fast to read, stale until `REFRESH`;
  `CONCURRENTLY` keeps readers unblocked but needs a unique index.
- Every refresh recomputes everything; for live or huge summaries use incrementally maintained
  tables.
- Views make a stable API layer but block `ALTER TABLE` on columns they use: drop and recreate
  them in one transaction.
:::
