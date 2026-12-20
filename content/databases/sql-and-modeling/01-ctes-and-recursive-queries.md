# CTEs and Recursive Queries

:::goals
- Break a long query into named, readable steps with `WITH` (common table expressions)
- Chain several CTEs into a pipeline where each step builds on the one before
- Predict when PostgreSQL inlines a CTE and when it materializes it, and control it with `MATERIALIZED` / `NOT MATERIALIZED`
- Change data inside a `WITH` (`INSERT`, `UPDATE`, `DELETE … RETURNING`) and know the snapshot rules
- Walk trees and graphs with `WITH RECURSIVE`: org charts, category trees, paths, depth and totals per subtree
- Generate number and date series, and stop runaway recursion with path arrays and the `CYCLE` / `SEARCH` clauses
:::

## Why CTEs exist

:::eli10 Labelled boxes on your desk
Imagine you are baking a cake. You could follow one giant sentence: "mix the flour that you sifted
from the bag after warming the butter that you took out of the fridge…". Nobody can read that.
A good recipe says: **Step 1**, make the batter. **Step 2**, make the icing. **Step 3**, put the
icing on the batter once it is baked. Each step has a name, and later steps just say "use the
batter".

A CTE is a named step. You write "first, work out *this* and call it `batter`", and the rest of
the query uses `batter` like a table.
:::

A **common table expression** (CTE) is a temporary, named result that exists only while one
statement runs. You write it with the `WITH` keyword in front of the main query. In Volume 1 you
wrote **derived tables** (a subquery in `FROM`). A CTE is the same idea, but you give the
subquery a name and move it to the top, so the query reads top to bottom like a recipe.

Here is a question for the sample shop database: *which customers spent more than the average
customer?* First as nested subqueries:

```sql
SELECT name, spent
FROM (
  SELECT c.name, sum(oi.quantity * oi.unit_price) AS spent
  FROM customers c
  JOIN orders o       ON o.customer_id = c.id
  JOIN order_items oi ON oi.order_id = o.id
  WHERE o.status <> 'cancelled'
  GROUP BY c.id, c.name
) AS per_customer
WHERE spent > (
  SELECT avg(spent) FROM (
    SELECT sum(oi.quantity * oi.unit_price) AS spent
    FROM orders o
    JOIN order_items oi ON oi.order_id = o.id
    WHERE o.status <> 'cancelled'
    GROUP BY o.customer_id
  ) AS t
)
ORDER BY spent DESC;
```
```text
     name      |  spent
---------------+---------
 George Miller | 2597.00
 Kiran Rao     | 2499.99
 Asha Patel    | 1931.94
 Ethan Brown   | 1254.99
 Chen Wei      | 1178.00
(5 rows)
```

It works, but the "spend per customer" logic is written twice, and you read it inside out. The
same query with a CTE:

```sql
WITH customer_spend AS (
  SELECT c.id, c.name, sum(oi.quantity * oi.unit_price) AS spent
  FROM customers c
  JOIN orders o       ON o.customer_id = c.id
  JOIN order_items oi ON oi.order_id = o.id
  WHERE o.status <> 'cancelled'
  GROUP BY c.id, c.name
)
SELECT name, spent
FROM customer_spend
WHERE spent > (SELECT avg(spent) FROM customer_spend)
ORDER BY spent DESC;
```
```text
     name      |  spent
---------------+---------
 George Miller | 2597.00
 Kiran Rao     | 2499.99
 Asha Patel    | 1931.94
 Ethan Brown   | 1254.99
 Chen Wei      | 1178.00
(5 rows)
```

Same answer, half the code, and the step has a name that explains itself. That is the main reason
CTEs exist: **readability**. Chapter 13 ("Writing Great SQL") returns to this idea as a general
style tool.

### The syntax and its rules

```pgsql
WITH name [ (column, column, ...) ] AS [ [NOT] MATERIALIZED ] (
  any SELECT, VALUES, INSERT, UPDATE, DELETE or MERGE ... RETURNING
),
next_name AS ( ... can use name ... )
main_statement;   -- SELECT, INSERT, UPDATE, DELETE or MERGE
```

- A CTE lives for **one statement only**. After the semicolon it is gone.
- You can list column names after the CTE name: `WITH t (customer, total) AS (...)`. This
  renames the columns, which is handy when the inner query has unnamed expressions.
- Separate several CTEs with commas. **Write `WITH` only once.**
- A later CTE may use an earlier one. An earlier one cannot use a later one (except with
  `RECURSIVE`, below).
- The main statement can reference any CTE any number of times, or not at all.

## Multiple CTEs as a pipeline

Real reports are a chain of small steps. Each CTE does one job, and the next CTE reads from it,
just like piping commands in a shell or chaining `.map().filter()` in JavaScript.

The business owner asks: *"For each country, how many active customers do we have and what is
our best customer there?"* We define active as "has at least one non-cancelled order".

```sql
WITH valid_orders AS (            -- step 1: drop cancelled orders
  SELECT id, customer_id
  FROM orders
  WHERE status <> 'cancelled'
),
order_totals AS (                 -- step 2: money per order
  SELECT vo.customer_id, sum(oi.quantity * oi.unit_price) AS total
  FROM valid_orders vo
  JOIN order_items oi ON oi.order_id = vo.id
  GROUP BY vo.id, vo.customer_id
),
customer_totals AS (              -- step 3: money per customer
  SELECT c.country, c.name, sum(ot.total) AS spent
  FROM order_totals ot
  JOIN customers c ON c.id = ot.customer_id
  GROUP BY c.id, c.country, c.name
)
SELECT country,
       count(*)                                   AS active_customers,
       (array_agg(name ORDER BY spent DESC))[1]   AS best_customer,
       max(spent)                                 AS best_spend
FROM customer_totals                              -- step 4: per country
GROUP BY country
ORDER BY best_spend DESC;
```
```text
 country | active_customers | best_customer | best_spend
---------+------------------+---------------+------------
 USA     |                2 | George Miller |    2597.00
 India   |                3 | Kiran Rao     |    2499.99
 China   |                1 | Chen Wei      |    1178.00
 Japan   |                1 | Hana Sato     |     949.45
 UK      |                1 | Ben Carter    |     391.45
 Spain   |                1 | Diana Lopez   |     347.99
 Ireland |                1 | Liam O'Brien  |     135.50
(7 rows)
```

You can debug a pipeline step by step: replace the final `SELECT` with `SELECT * FROM
order_totals` and look at the middle result. This is the single most useful habit for writing
long SQL.

:::tip Name CTEs like variables
Name each CTE for **what it contains**, not what it does: `valid_orders`, `customer_totals`,
`monthly_revenue`. Avoid `t1`, `tmp`, `data`. A reader should understand the main query from the
CTE names alone.
:::

### CTE, subquery, view or temporary table?

| Tool | Lives for | Reusable by other queries | Good for |
|---|---|---|---|
| Subquery / derived table | One spot in one query | No | Small, used once |
| CTE | One statement | No | Readable steps, recursion, data-modifying pipelines |
| View | Until dropped | Yes | A shared, named query (Chapter 4) |
| Temporary table | Until the session ends | Yes, in that session | Big intermediate results you query many times, with indexes |

## How the planner treats CTEs

:::eli10 A photocopy or a reference?
When a teacher says "use the list from page 12", you can either **photocopy** page 12 and work
from the copy, or just **flip back** to page 12 each time. Photocopying costs time up front but
is fast to reuse. Flipping back is free if you only need it once, and you can look at just the
line you need.

PostgreSQL makes the same choice for every CTE: **materialize** it (compute the whole result
once, keep a copy) or **inline** it (paste the CTE's query into the main query, as if you had
written a subquery, and optimize everything together).
:::

The rules since **PostgreSQL 12**:

| Situation | Default |
|---|---|
| Plain `SELECT` CTE, referenced **once**, no side effects | Inlined (merged into the main query) |
| Referenced **two or more** times | Materialized (computed once) |
| `WITH RECURSIVE` CTE | Always materialized |
| Data-modifying CTE (`INSERT`/`UPDATE`/`DELETE`/`MERGE`) | Always materialized, always run once |
| Contains volatile functions such as `random()` or `nextval()` | Materialized |

Before PostgreSQL 12, **every** CTE was materialized. People called CTEs an "optimization
fence": a filter in the main query could never be pushed down into the CTE. Old blog posts that
say "CTEs are slow in PostgreSQL" describe that behaviour.

You can see the difference with `EXPLAIN` (Volume 3 teaches plan reading in depth). Here the CTE
is used once, so the planner inlines it and combines both filters into one scan:

```sql
EXPLAIN (COSTS OFF)
WITH paid AS (
  SELECT * FROM orders WHERE status = 'paid'
)
SELECT * FROM paid WHERE customer_id = 5;
```
```text
                        QUERY PLAN
-----------------------------------------------------------
 Seq Scan on orders
   Filter: ((status = 'paid'::text) AND (customer_id = 5))
(2 rows)
```

Add `MATERIALIZED` and the CTE is computed on its own first. The outer filter now runs over the
stored copy (`CTE Scan`):

```sql
EXPLAIN (COSTS OFF)
WITH paid AS MATERIALIZED (
  SELECT * FROM orders WHERE status = 'paid'
)
SELECT * FROM paid WHERE customer_id = 5;
```
```text
                QUERY PLAN
-------------------------------------------
 CTE Scan on paid
   Filter: (customer_id = 5)
   CTE paid
     ->  Seq Scan on orders
           Filter: (status = 'paid'::text)
(5 rows)
```

On a 28-row table nobody cares. On a 50-million-row table with an index on `customer_id`, the
first plan can use the index and read a handful of rows; the second must first collect every
paid order.

### When to force each option

- **`NOT MATERIALIZED`** when a CTE is referenced twice but each use filters it differently. Each
  reference gets inlined, so each can use an index. The cost: the CTE's work may run twice.
- **`MATERIALIZED`** when the CTE is expensive and the planner keeps re-running it, or when you
  *want* a fence, for example to stop the planner from choosing a bad plan by pushing a
  condition into a complicated subquery. It also guarantees a function with side effects is
  called once per row.

```sql
EXPLAIN (COSTS OFF)
WITH paid AS NOT MATERIALIZED (
  SELECT * FROM orders WHERE status = 'paid'
)
SELECT a.id, b.id
FROM paid a
JOIN paid b ON b.customer_id = a.customer_id AND b.id > a.id;
```
```text
                        QUERY PLAN
----------------------------------------------------------
 Hash Join
   Hash Cond: (orders.customer_id = orders_1.customer_id)
   Join Filter: (orders_1.id > orders.id)
   ->  Seq Scan on orders
         Filter: (status = 'paid'::text)
   ->  Hash
         ->  Seq Scan on orders orders_1
               Filter: (status = 'paid'::text)
(8 rows)
```

Both references became plain scans of `orders`: the CTE text was pasted in twice.

:::warning A CTE is not a cache between statements
Materializing keeps the result only until the statement finishes. If two different queries in
your app need the same expensive result, use a temporary table, a materialized view (Chapter 4)
or an application cache, not a CTE.
:::

:::concept What materializing really costs
A materialized CTE is stored in a **tuplestore**: in memory up to `work_mem`, then spilled to a
temporary file. It has **no indexes** and, in older versions, almost no statistics, so the
planner guesses row counts for anything reading from it. PostgreSQL 17 improved this by passing
column statistics and sort order from a materialized CTE up to the outer query, which gives
better estimates. Still, if you join a big materialized CTE to something else, expect a hash
join or a nested loop over a full scan of the tuplestore, never an index lookup into it.
:::

## Data-modifying CTEs

:::eli10 One trip to the post office
You have a parcel to send and a letter to post. You could go to the post office twice, or go
once and do both. A data-modifying CTE lets one SQL statement delete rows from one place and
insert them somewhere else, in a single trip, so there is never a moment where the parcel is in
neither place.
:::

PostgreSQL lets `INSERT`, `UPDATE`, `DELETE` and `MERGE` (PostgreSQL 17+ for `MERGE … RETURNING`)
appear inside `WITH`. With `RETURNING`, their changed rows become the CTE's result, which the
next step can read.

### Move rows in one statement

Archive cancelled orders: delete them from `orders` and copy them into `orders_archive`, all or
nothing.

```sql
CREATE TABLE orders_archive (LIKE orders);

WITH moved AS (
  DELETE FROM orders
  WHERE status = 'cancelled'
  RETURNING *
)
INSERT INTO orders_archive
SELECT * FROM moved;

SELECT id, customer_id, status FROM orders_archive;
SELECT count(*) AS left_in_orders FROM orders WHERE status = 'cancelled';
```
```text
CREATE TABLE

INSERT 0 2

 id | customer_id |  status
----+-------------+-----------
  5 |           4 | cancelled
 17 |           7 | cancelled
(2 rows)

 left_in_orders
----------------
              0
(1 row)
```

Because it is one statement, it is atomic even without `BEGIN`/`COMMIT`: either both the delete
and the insert happen, or neither does. (The `order_items` of those orders were removed by the
`ON DELETE CASCADE` foreign key.)

### Change data and log it

Raise the price of every Programming book by 10% and write an audit row for each change:

```sql
CREATE TABLE price_log (
  product_id integer,
  old_price  numeric(10, 2),
  new_price  numeric(10, 2)
);

WITH prev AS (
  SELECT id, price FROM products WHERE category_id = 7
),
changed AS (
  UPDATE products p
  SET price = round(p.price * 1.10, 2)
  FROM prev
  WHERE p.id = prev.id
  RETURNING p.id, prev.price AS old_price, p.price AS new_price
)
INSERT INTO price_log
SELECT * FROM changed
RETURNING *;
```
```text
 product_id | old_price | new_price
------------+-----------+-----------
         10 |     39.99 |     43.99
         11 |     54.00 |     59.40
         12 |     44.50 |     48.95
(3 rows)
```

Note the trick for the old value: `RETURNING` only shows the **new** row in PostgreSQL 17 and
earlier, so we read the old prices in a first CTE (`prev`) and joined them in. PostgreSQL 18
adds `RETURNING old.price, new.price` directly, which makes this simpler. (That is also why the
CTE is not called `old`: in PostgreSQL 18 `old` and `new` have a special meaning in
`RETURNING`.)

### Insert a parent and its children together

From an app, creating an order with its items normally needs two round trips: insert the order,
read its new `id`, then insert the items. A CTE does it in one:

```sql
WITH new_order AS (
  INSERT INTO orders (customer_id, status, ordered_at)
  VALUES (10, 'pending', '2025-12-01 09:00+00')
  RETURNING id
)
INSERT INTO order_items (order_id, product_id, quantity, unit_price)
SELECT new_order.id, item.product_id, item.quantity, p.price
FROM new_order
CROSS JOIN (VALUES (5, 2), (12, 1)) AS item (product_id, quantity)
JOIN products p ON p.id = item.product_id
RETURNING order_id, product_id, quantity, unit_price;
```
```text
 order_id | product_id | quantity | unit_price
----------+------------+----------+------------
       29 |          5 |        2 |      12.99
       29 |         12 |        1 |      44.50
(2 rows)
```

### The snapshot rule

:::concept All parts see the same "before" picture
Every sub-statement in a `WITH` runs against **the same snapshot**: the data as it was when the
statement started. They run concurrently, in no guaranteed order, and **cannot see each other's
changes to the tables**. The only way for one part to see what another part changed is through
`RETURNING`.
:::

```sql
WITH upd AS (
  UPDATE products SET stock = 0 WHERE id = 1
  RETURNING stock
)
SELECT (SELECT stock FROM products WHERE id = 1) AS main_query_sees,
       (SELECT stock FROM upd)                   AS returning_says;

SELECT stock AS after_statement FROM products WHERE id = 1;
```
```text
 main_query_sees | returning_says
-----------------+----------------
              12 |              0
(1 row)

 after_statement
-----------------
               0
(1 row)
```

Inside the statement, the main query still reads the old stock (12). After the statement, the
change is visible. Three more rules follow:

- A data-modifying CTE **always runs to completion exactly once**, even if the main query never
  reads it, or reads only part of it with `LIMIT`.
- Do **not** modify the same row twice in one statement (for example, two `UPDATE` CTEs on the
  same row). Only one change wins, and which one is not defined. A `DELETE` plus `UPDATE` of the
  same row is just as unpredictable.
- Data-modifying CTEs must be at the **top level** of the statement, not inside a subquery.

:::warning Triggers and foreign keys still fire
A CTE does not skip any rules. Constraints, triggers and `ON DELETE` actions behave exactly as
if you had run the statements separately. Deferred constraint checks and `AFTER` triggers run at
the end of the whole statement.
:::

## WITH RECURSIVE

:::eli10 Asking down the chain
The headteacher wants to know everyone in the "maths family" of the school. She asks the head of
maths, "who works for you?" and writes down the names. Then she asks **each of those people**
the same question and writes down the new names. She repeats this until nobody has anyone new to
name. That is recursion: start with a first group, repeat the same step on the newest names, stop
when the step finds nothing new.
:::

A recursive CTE has two parts joined by `UNION ALL` (or `UNION`):

```pgsql
WITH RECURSIVE name AS (
  anchor query            -- runs once: the starting rows
  UNION ALL
  recursive query         -- refers to "name": runs again and again on the newest rows
)
SELECT ... FROM name;
```

The keyword `RECURSIVE` goes after `WITH` once, even if only one of several CTEs is recursive.

### The smallest example: counting

```sql
WITH RECURSIVE counter (n) AS (
  SELECT 1            -- anchor
  UNION ALL
  SELECT n + 1        -- recursive step
  FROM counter
  WHERE n < 5         -- stop condition
)
SELECT n FROM counter;
```
```text
 n
---
 1
 2
 3
 4
 5
(5 rows)
```

:::concept How PostgreSQL actually runs it (the working table)
Despite the name, PostgreSQL does not call anything recursively. It **iterates**:

1. Run the anchor. Put its rows in the **result** and in a **working table**.
2. Run the recursive query with `counter` meaning **only the working table** (the rows found in
   the last round, not all rows so far).
3. The new rows go into the result and become the next working table. (With `UNION`, rows
   already seen are thrown away first.)
4. Repeat step 2 until a round produces **zero rows**.

```text
 round   working table   new rows   result so far
 anchor  -               {1}        {1}
 1       {1}             {2}        {1,2}
 2       {2}             {3}        {1,2,3}
 3       {3}             {4}        {1,2,3,4}
 4       {4}             {5}        {1,2,3,4,5}
 5       {5}             {}         stop (5 < 5 is false)
```

This explains the rules: the recursive part can see only last round's rows, so it may reference
the CTE **only once**, and not inside an aggregate, a subquery, or the nullable side of an outer
join.
:::

### Date series with a recursive CTE

PostgreSQL has `generate_series`, which is the usual tool, but the recursive version shows the
pattern and works in other databases too. A monthly revenue report must show **every** month of
2025, including December, which had no orders:

```sql
WITH RECURSIVE months (month) AS (
  SELECT date '2025-01-01'
  UNION ALL
  SELECT (month + interval '1 month')::date
  FROM months
  WHERE month < date '2025-12-01'
)
SELECT to_char(m.month, 'YYYY-MM') AS month,
       count(o.id)                AS orders
FROM months m
LEFT JOIN orders o
  ON o.ordered_at >= m.month
 AND o.ordered_at <  m.month + interval '1 month'
GROUP BY m.month
ORDER BY m.month;
```
```text
  month  | orders
---------+--------
 2025-01 |      3
 2025-02 |      3
 2025-03 |      3
 2025-04 |      2
 2025-05 |      3
 2025-06 |      3
 2025-07 |      2
 2025-08 |      2
 2025-09 |      2
 2025-10 |      2
 2025-11 |      3
 2025-12 |      0
(12 rows)
```

The `LEFT JOIN` keeps months with no match, and `count(o.id)` counts only real orders, so
December shows 0 instead of disappearing.

### Org chart: walking down a tree

The `employees` table is a **tree stored as an adjacency list**: each row points to its parent
through `manager_id`. Maya Singh (CEO) has no manager. Let's list everyone with their level and
the path from the top:

```sql
WITH RECURSIVE org AS (
  SELECT id, name, 1 AS depth, name AS path
  FROM employees
  WHERE manager_id IS NULL                       -- anchor: the CEO
  UNION ALL
  SELECT e.id, e.name, org.depth + 1,
         org.path || ' > ' || e.name
  FROM employees e
  JOIN org ON e.manager_id = org.id              -- children of last round
)
SELECT depth, name, path
FROM org
ORDER BY path;
```
```text
 depth |     name     |                         path                          
-------+--------------+-------------------------------------------------------
     1 | Maya Singh   | Maya Singh
     2 | Daniel Park  | Maya Singh > Daniel Park
     2 | Omar Haddad  | Maya Singh > Omar Haddad
     3 | Lucas Martin | Maya Singh > Omar Haddad > Lucas Martin
     4 | Aiko Tanaka  | Maya Singh > Omar Haddad > Lucas Martin > Aiko Tanaka
     4 | Sofia Rossi  | Maya Singh > Omar Haddad > Lucas Martin > Sofia Rossi
     4 | Tom Becker   | Maya Singh > Omar Haddad > Lucas Martin > Tom Becker
     3 | Noah Kim     | Maya Singh > Omar Haddad > Noah Kim
     2 | Priya Nair   | Maya Singh > Priya Nair
     3 | Grace Lee    | Maya Singh > Priya Nair > Grace Lee
     4 | Emma Wilson  | Maya Singh > Priya Nair > Grace Lee > Emma Wilson
     4 | Ravi Kumar   | Maya Singh > Priya Nair > Grace Lee > Ravi Kumar
(12 rows)
```

Ordering by `path` gives a rough "tree order", but it compares text character by character, so
spaces, separators and mixed case can put rows in odd places. PostgreSQL 14 added a cleaner tool.

### SEARCH DEPTH FIRST and BREADTH FIRST (PostgreSQL 14+)

The `SEARCH` clause adds an ordering column for you:

```sql
WITH RECURSIVE org AS (
  SELECT id, name, title, 1 AS depth
  FROM employees
  WHERE manager_id IS NULL
  UNION ALL
  SELECT e.id, e.name, e.title, org.depth + 1
  FROM employees e
  JOIN org ON e.manager_id = org.id
) SEARCH DEPTH FIRST BY name SET tree_order
SELECT repeat('    ', depth - 1) || name AS employee, title
FROM org
ORDER BY tree_order;
```
```text
        employee         |        title
-------------------------+---------------------
 Maya Singh              | CEO
     Daniel Park         | Support Specialist
     Omar Haddad         | CTO
         Lucas Martin    | Engineering Manager
             Aiko Tanaka | Engineer
             Sofia Rossi | Senior Engineer
             Tom Becker  | Engineer
         Noah Kim        | Data Engineer
     Priya Nair          | Head of Sales
         Grace Lee       | Sales Lead
             Emma Wilson | Sales Rep
             Ravi Kumar  | Sales Rep
(12 rows)
```

`DEPTH FIRST BY name` means: go all the way down one branch before the next, visiting siblings
in name order. Behind the scenes `tree_order` is an array of the names along the path.
`BREADTH FIRST` lists level 1, then all of level 2, then level 3: useful for "show me the
nearest results first".

### Walking up: the chain of command

Recursion works upward too. Start from one employee and follow `manager_id` until it is NULL:

```sql
WITH RECURSIVE chain AS (
  SELECT id, name, title, manager_id, 0 AS steps_up
  FROM employees
  WHERE name = 'Aiko Tanaka'
  UNION ALL
  SELECT m.id, m.name, m.title, m.manager_id, chain.steps_up + 1
  FROM employees m
  JOIN chain ON m.id = chain.manager_id
)
SELECT steps_up, name, title FROM chain ORDER BY steps_up;
```
```text
 steps_up |     name     |        title
----------+--------------+---------------------
        0 | Aiko Tanaka  | Engineer
        1 | Lucas Martin | Engineering Manager
        2 | Omar Haddad  | CTO
        3 | Maya Singh   | CEO
(4 rows)
```

### Totals per subtree

A classic question: *for each manager, how many people are in their whole team (direct and
indirect), and what is the team's total salary?* The trick is to make the recursion produce
**(ancestor, descendant)** pairs: every employee paired with every person above them, including
themselves.

```sql
WITH RECURSIVE pairs AS (
  SELECT id AS ancestor_id, id AS descendant_id
  FROM employees                                  -- everyone is their own ancestor
  UNION ALL
  SELECT p.ancestor_id, e.id
  FROM pairs p
  JOIN employees e ON e.manager_id = p.descendant_id
)
SELECT a.name,
       count(*) - 1        AS team_size,          -- minus themselves
       sum(d.salary)       AS team_salary_incl_self
FROM pairs p
JOIN employees a ON a.id = p.ancestor_id
JOIN employees d ON d.id = p.descendant_id
GROUP BY a.id, a.name
HAVING count(*) > 1
ORDER BY team_size DESC, a.name;
```
```text
     name     | team_size | team_salary_incl_self
--------------+-----------+-----------------------
 Maya Singh   |        11 |            1552000.00
 Omar Haddad  |         5 |             840000.00
 Lucas Martin |         3 |             505000.00
 Priya Nair   |         3 |             397000.00
 Grace Lee    |         2 |             237000.00
(5 rows)
```

The aggregate happens **outside** the recursive CTE, which is where it must be. Those pairs are
exactly what a **closure table** stores permanently; Chapter 8 compares that design with the
adjacency list used here.

### Category tree with full paths and rolled-up counts

The `categories` table is another tree (Audio sits under Accessories, which sits under
Electronics). Show each category's full path and how many products it holds **including all of
its subcategories**:

```sql
WITH RECURSIVE tree AS (
  SELECT id, name, id AS root_id, name AS path
  FROM categories
  WHERE parent_id IS NULL
  UNION ALL
  SELECT c.id, c.name, t.root_id, t.path || ' > ' || c.name
  FROM categories c
  JOIN tree t ON c.parent_id = t.id
),
subtree AS (                -- every category paired with itself and all descendants
  SELECT id AS top_id, id AS cat_id FROM categories
  UNION ALL
  SELECT s.top_id, c.id
  FROM subtree s
  JOIN categories c ON c.parent_id = s.cat_id
)
SELECT t.path,
       count(p.id) AS products_incl_children
FROM tree t
JOIN subtree s   ON s.top_id = t.id
LEFT JOIN products p ON p.category_id = s.cat_id
GROUP BY t.path
ORDER BY t.path;
```
```text
               path                | products_incl_children
-----------------------------------+------------------------
 Books                             |                      5
 Books > Fiction                   |                      2
 Books > Programming               |                      3
 Electronics                       |                     10
 Electronics > Accessories         |                      6
 Electronics > Accessories > Audio |                      2
 Electronics > Laptops             |                      2
 Electronics > Phones              |                      2
 Home & Kitchen                    |                      4
(9 rows)
```

Note that `subtree` is recursive and appears in a `WITH RECURSIVE` list after `tree`. That is fine.
`RECURSIVE` is written once and allows any CTE in the list to refer to itself.

## Cycles: when the tree is really a graph

:::eli10 Going round in circles
Follow the signs: "To the park → turn left", "To the shop → turn left", "To the park → turn
left"… If the signs form a loop, you walk forever. Trees never loop (nobody is their own
grandparent), but **graphs** can: flights between cities, friendships, web page links. A
recursive query over a graph needs to remember where it has already been.
:::

Let's build a small flight network that contains a loop (London → Paris → Rome → London):

```sql
-- db: empty
CREATE TABLE flights (src text, dst text, hours numeric);
INSERT INTO flights VALUES
  ('London', 'Paris', 1.25), ('Paris', 'Rome', 2.0),
  ('Rome', 'London', 2.5),   ('Paris', 'Berlin', 1.75),
  ('Berlin', 'Warsaw', 1.5);

-- Every route starting in London, never visiting a city twice
WITH RECURSIVE routes AS (
  SELECT dst AS city, ARRAY['London', dst] AS path, hours AS total_hours
  FROM flights
  WHERE src = 'London'
  UNION ALL
  SELECT f.dst, r.path || f.dst, r.total_hours + f.hours
  FROM routes r
  JOIN flights f ON f.src = r.city
  WHERE f.dst <> ALL (r.path)          -- skip cities already on this path
)
SELECT array_to_string(path, ' -> ') AS route, total_hours
FROM routes
ORDER BY total_hours;
```
```text
                route                | total_hours
-------------------------------------+-------------
 London -> Paris                     |        1.25
 London -> Paris -> Berlin           |        3.00
 London -> Paris -> Rome             |        3.25
 London -> Paris -> Berlin -> Warsaw |        4.50
(4 rows)
```

The **path array** is the classic manual cycle guard: before stepping to a city, check it is not
already in the path. Without that `WHERE`, London → Paris → Rome → London → Paris… would loop
until memory runs out.

### The CYCLE clause (PostgreSQL 14+)

The SQL standard's `CYCLE` clause does the bookkeeping for you. It adds a boolean column that
turns true when a row repeats, and a path column, and stops following a row once it is marked:

```sql
-- db: empty
CREATE TABLE flights (src text, dst text);
INSERT INTO flights VALUES
  ('London', 'Paris'), ('Paris', 'Rome'), ('Rome', 'London'),
  ('Paris', 'Berlin'), ('Berlin', 'Warsaw');

WITH RECURSIVE reach AS (
  SELECT src, dst FROM flights WHERE src = 'London'
  UNION ALL
  SELECT f.src, f.dst
  FROM reach r
  JOIN flights f ON f.src = r.dst
) CYCLE dst SET is_cycle USING visited
SELECT src, dst, is_cycle FROM reach;
```
```text
  src   |  dst   | is_cycle
--------+--------+----------
 London | Paris  | f
 Paris  | Rome   | f
 Paris  | Berlin | f
 Rome   | London | f
 Berlin | Warsaw | f
 London | Paris  | t
(6 rows)
```

The `visited` column records the destinations seen on each route: Paris, Rome, London… When
Paris shows up a second time (London → Paris → Rome → London → Paris), that row is returned with
`is_cycle = true` and the recursion stops following it. Add `WHERE NOT is_cycle` in the outer query to hide it.
`CYCLE` can list several columns (`CYCLE src, dst`) when a single column does not identify a
node.

### UNION instead of UNION ALL

With `UNION`, each round throws away rows that are **exactly equal** to rows already found. In
the flights example that only helps if the rows carry no growing data: as soon as a row has a
path or a running total, every row is unique and `UNION` stops nothing. Use `UNION` for plain
"which nodes can I reach?" questions, and path arrays or `CYCLE` when you carry a path.

## Safety, limits and performance

:::warning Runaway recursion
A recursive CTE with a missing or wrong stop condition never ends and grows until it hits
memory, disk or a timeout. Defend in three layers:

1. A real stop condition (`WHERE n < 5`, a path check, or `CYCLE`).
2. A depth limit as a seatbelt: carry a `depth` column and add `WHERE depth < 50`.
3. A `statement_timeout` for the session or role in production (Volume 3).
:::

A `LIMIT` in the outer query can also stop a `UNION ALL` recursion early, because PostgreSQL
only computes as many rows as the outer query pulls. This is handy for quick tests, but it is
an implementation detail, so do not rely on it as your only stop condition.

```sql
WITH RECURSIVE forever (n) AS (
  SELECT 1
  UNION ALL
  SELECT n + 1 FROM forever          -- no stop condition at all!
)
SELECT n FROM forever LIMIT 3;
```
```text
 n
---
 1
 2
 3
(3 rows)
```

The recursive part has rules. Here is the error you get when you try to aggregate inside it:

```sql
-- expect: error
WITH RECURSIVE bad AS (
  SELECT id, 1 AS depth FROM employees WHERE manager_id IS NULL
  UNION ALL
  SELECT e.id, max(bad.depth) + 1
  FROM employees e JOIN bad ON e.manager_id = bad.id
  GROUP BY e.id
)
SELECT * FROM bad;
```
```text
ERROR:  aggregate functions are not allowed in a recursive query's recursive term
```

:::concept Performance of recursive queries
Each round is a join between the working table and the base table. For a tree of depth *d*,
PostgreSQL runs *d* rounds, and each round should find children quickly. So:

- **Index the parent column** (`employees (manager_id)`, `categories (parent_id)`). Without it,
  each round scans the whole table: fine at 12 rows, painful at 10 million.
- The planner estimates recursive CTE row counts poorly (it guesses about ten times the anchor's
  rows), so joins after the CTE may get odd plans. Materializing the result into a temporary
  table and running `ANALYZE` is a valid fix for very large reports.
- For deep or huge hierarchies read all the time, consider storing the hierarchy differently:
  materialized paths, `ltree` or a closure table (Chapter 8). For heavy graph analysis, a graph
  database can be a better fit (Volume 5).
:::

:::tip Recursive CTE checklist
Anchor returns the starting rows · recursive part joins the CTE **once** to the base table ·
there is a stop condition · there is a cycle guard if the data is a graph · aggregation happens
outside · the parent column is indexed.
:::

## Practice

:::question Q1. What is the main difference between a CTE and a view?
**Answer:** A CTE exists only for the one statement it is written in. A view is a saved object
in the database that any later query can use until it is dropped. Both are named queries, and
neither stores data (unless it is a materialized CTE during the statement, or a materialized
view).
:::

:::question Q2. In PostgreSQL 16, is this CTE inlined or materialized? `WITH t AS (SELECT * FROM orders) SELECT * FROM t a JOIN t b ON a.id = b.id`
**Answer:** Materialized. It is referenced twice and has no `NOT MATERIALIZED` keyword, so
PostgreSQL computes it once and scans the stored result for both references. Writing `AS NOT
MATERIALIZED` would inline it twice.
:::

:::question Q3. What does this query return?
```sql
WITH RECURSIVE t (n) AS (
  SELECT 10
  UNION ALL
  SELECT n - 3 FROM t WHERE n > 1
)
SELECT string_agg(n::text, ',') AS seq FROM t;
```

**Answer:** `10,7,4,1`. The anchor gives 10. Each round subtracts 3 while the previous value is
above 1: 10 → 7 → 4 → 1. With n = 1 the condition `n > 1` is false, the round returns no rows,
and the recursion stops.
:::

:::question Q4. In a data-modifying CTE, the CTE runs `UPDATE products SET stock = 0 WHERE id = 3` and the main query runs `SELECT stock FROM products WHERE id = 3`. What does the main query see, and why?
**Answer:** The **old** stock (40). All parts of the statement use the same snapshot taken when
the statement started, so the main query cannot see the CTE's change. To get the new value,
read it from the CTE's `RETURNING` output instead.
:::

:::question Q5. Why can the recursive part of a recursive CTE refer to the CTE only once, and not inside an aggregate?
**Answer:** Because in each round the CTE name means only the **working table** (the rows found
in the previous round), not the full result. An aggregate or a second reference would see a
partial, changing set of rows, so the result would depend on the order of rounds and make no
sense. Aggregate in the outer query after the recursion has finished.
:::

:::question Q6. Your recursive query over a "follows" table (user A follows user B) never finishes. What is the likely cause and two ways to fix it?
**Answer:** The data is a graph with cycles (A follows B, B follows A), so the recursion keeps
revisiting the same users. Fix it with a path array (`WHERE NOT next_id = ANY(path)`) or the
`CYCLE` clause (PostgreSQL 14+). Add a depth limit as a seatbelt, and `UNION` instead of `UNION
ALL` if you only need the set of reachable users and carry no path.
:::

:::question Q7. Old advice says "never use CTEs in PostgreSQL, they are optimization fences". Is that still true?
**Answer:** Not since PostgreSQL 12. A side-effect-free CTE referenced once is now inlined and
optimized together with the main query, exactly like a subquery. It is still materialized when
referenced more than once, when recursive, when it modifies data, or when you write
`MATERIALIZED`, so the fence still exists when you ask for it.
:::

:::exercise Reporting line for the sales team
The head of sales wants a list of everyone in her organisation (Priya Nair and everyone below
her, at any depth), with each person's depth below Priya (Priya = 0) and their direct manager's
name. Sort it so each manager appears right before their team.

**Solution**

```sql
WITH RECURSIVE sales_org AS (
  SELECT id, name, manager_id, 0 AS depth
  FROM employees
  WHERE name = 'Priya Nair'
  UNION ALL
  SELECT e.id, e.name, e.manager_id, s.depth + 1
  FROM employees e
  JOIN sales_org s ON e.manager_id = s.id
) SEARCH DEPTH FIRST BY name SET ord
SELECT s.depth, s.name, m.name AS manager
FROM sales_org s
LEFT JOIN employees m ON m.id = s.manager_id
ORDER BY s.ord;
```
```text
 depth |    name     |  manager
-------+-------------+------------
     0 | Priya Nair  | Maya Singh
     1 | Grace Lee   | Priya Nair
     2 | Emma Wilson | Grace Lee
     2 | Ravi Kumar  | Grace Lee
(4 rows)
```

The anchor is Priya instead of the CEO, so only her subtree is walked. The manager's name is
joined **after** the recursion (the outer query), which keeps the recursive part simple.
`SEARCH DEPTH FIRST` gives the "manager before team" order.
:::

:::exercise Breadcrumbs for every product
The website shows a breadcrumb above each product page, like `Electronics > Accessories > Audio >
Bluetooth Speaker`. Build that breadcrumb for every product that has a category, walking **up**
the category tree from the product's own category.

**Solution**

```sql
WITH RECURSIVE up AS (
  SELECT p.id AS product_id, p.name AS product, c.parent_id,
         c.name::text AS crumbs
  FROM products p
  JOIN categories c ON c.id = p.category_id
  UNION ALL
  SELECT up.product_id, up.product, c.parent_id,
         c.name || ' > ' || up.crumbs
  FROM up
  JOIN categories c ON c.id = up.parent_id
)
SELECT crumbs || ' > ' || product AS breadcrumb
FROM up
WHERE parent_id IS NULL                -- keep only the row that reached the root
  AND product_id IN (1, 8, 10, 15)       -- a few examples
ORDER BY product_id;
```
```text
                           breadcrumb                            
-----------------------------------------------------------------
 Electronics > Laptops > Laptop Pro 14
 Electronics > Accessories > Audio > Noise-Cancelling Headphones
 Books > Programming > Learning SQL Step by Step
 Home & Kitchen > Chef's Knife
(4 rows)
```

Each round prepends the parent's name and moves one level up. Many rows are produced per product
(one per level), so the outer `WHERE parent_id IS NULL` keeps only the final, complete one. The
Smart Watch has no category and is skipped by the inner join in the anchor.
:::

:::exercise Archive old reviews safely
The team wants to move all reviews created before 2025-03-01 into a `reviews_archive` table and
report how many rows were moved per customer, all in a single statement.

**Solution**

```sql
CREATE TABLE reviews_archive (LIKE reviews);

WITH moved AS (
  DELETE FROM reviews
  WHERE created_at < '2025-03-01'
  RETURNING *
),
archived AS (
  INSERT INTO reviews_archive
  SELECT * FROM moved
  RETURNING customer_id
)
SELECT customer_id, count(*) AS moved
FROM archived
GROUP BY customer_id
ORDER BY moved DESC, customer_id;
```
```text
CREATE TABLE

 customer_id | moved 
-------------+-------
           1 |     3
           3 |     2
           2 |     1
(3 rows)
```

The `DELETE` returns the removed rows, the `INSERT` copies them and returns their customer ids,
and the final `SELECT` summarises what happened. Everything is one atomic statement: if the
insert failed, the delete would be undone too.
:::

:::exercise Fill the calendar gaps
Marketing wants daily order counts for 4 to 13 January 2025, with a row for every
day even when there were no orders. Write it with a recursive CTE (no `generate_series`).

**Solution**

```sql
WITH RECURSIVE days (day) AS (
  SELECT date '2025-01-04'
  UNION ALL
  SELECT day + 1 FROM days WHERE day < date '2025-01-13'
)
SELECT d.day, count(o.id) AS orders
FROM days d
LEFT JOIN orders o ON o.ordered_at::date = d.day
GROUP BY d.day
ORDER BY d.day;
```
```text
    day     | orders 
------------+--------
 2025-01-04 |      0
 2025-01-05 |      1
 2025-01-06 |      0
 2025-01-07 |      0
 2025-01-08 |      0
 2025-01-09 |      0
 2025-01-10 |      0
 2025-01-11 |      0
 2025-01-12 |      1
 2025-01-13 |      0
(10 rows)
```

`date + integer` adds days. The `LEFT JOIN` keeps empty days. In real code prefer the range
condition from the monthly example (`ordered_at >= day AND ordered_at < day + 1`), because
casting the column with `::date` stops an index on `ordered_at` from being used.
:::

:::remember
- A CTE (`WITH name AS (...)`) is a named step that lives for one statement; use it to make
  long queries read top to bottom.
- Several CTEs form a pipeline; debug by selecting from a middle step.
- Since PostgreSQL 12, a plain CTE used once is inlined; used twice, recursive, data-modifying or
  volatile means materialized. Override with `MATERIALIZED` / `NOT MATERIALIZED`.
- Data-modifying CTEs with `RETURNING` move or log rows atomically in one statement; all parts
  share one snapshot and see each other's changes only through `RETURNING`.
- `WITH RECURSIVE` = anchor `UNION ALL` recursive step; PostgreSQL iterates on a working table
  until a round returns no rows.
- Walk trees down (children) or up (parents); build paths, depths and (ancestor, descendant)
  pairs, and aggregate outside the recursion.
- Graphs can loop: guard with path arrays or `CYCLE`, order with `SEARCH`, and add a depth
  limit.
- Index the parent column; switch to closure tables or `ltree` when hierarchies get huge.
:::
