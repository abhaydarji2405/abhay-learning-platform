# Functions, Procedures and PL/pgSQL

:::goals
- Write SQL functions with named parameters, default values and overloads
- Return single values, rows and whole tables with `RETURNS TABLE` and `SETOF`
- Mark functions `IMMUTABLE`, `STABLE` or `VOLATILE` correctly and use `STRICT`
- Explain why `SECURITY DEFINER` is dangerous and how to write one safely
- Program in PL/pgSQL: variables, `IF`, `CASE`, loops, `RAISE` and exception handling
- Run one-off scripts with `DO` blocks and build safe dynamic SQL with `format()`
- Write procedures that `COMMIT` in batches and call them with `CALL`
- Decide when logic belongs in the database and when it belongs in your app
:::

So far every piece of SQL you wrote was sent to the database one statement at a time. PostgreSQL
can also **store code**: functions you call inside queries, and procedures you call on their
own. This chapter teaches both, plus PL/pgSQL, PostgreSQL's built-in programming language. It
also teaches restraint: code in the database is powerful, but it is harder to test and deploy
than code in your app.

## Why store code in the database?

:::eli10 The recipe card in the kitchen
Instead of telling the cook every step of your favourite pancake recipe each time you order, you
write it on a card and pin it in the kitchen. Now you just say "pancakes, please, extra syrup".
The cook knows the steps, and every waiter gets the same pancakes.
:::

A database function is a named, reusable piece of logic that lives next to the data:

- **One definition for every client.** The web app, the admin script and the reporting tool all
  compute "order total" the same way.
- **Less network chatter.** A loop that would need 50 round trips from Node.js runs in one call.
- **Building blocks for other features.** Indexes on expressions, CHECK constraints, generated
  columns, triggers (Chapter 11) and row-level security policies all call functions.

## SQL functions

:::eli10 A saved formula
In a spreadsheet you can save a formula and reuse it in any cell. A SQL function is a saved
formula for the database: give it inputs, it gives back an answer.
:::

The simplest function is written in plain SQL. PostgreSQL 14+ supports the SQL-standard
`RETURN` form for one-expression functions:

```sql
CREATE FUNCTION price_with_tax(price numeric, tax_rate numeric DEFAULT 0.20)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
RETURN round(price * (1 + tax_rate), 2);

SELECT name, price,
       price_with_tax(price)                      AS default_tax,
       price_with_tax(price, 0.05)                AS reduced_tax,
       price_with_tax(tax_rate => 0, price => price) AS named_args
FROM products WHERE id IN (1, 5);
```

```text
     name      |  price  | default_tax | reduced_tax | named_args
---------------+---------+-------------+-------------+------------
 Laptop Pro 14 | 1499.00 |     1798.80 |     1573.95 |    1499.00
 USB-C Cable   |   12.99 |       15.59 |       13.64 |      12.99
(2 rows)
```

Parameters have names and types; `DEFAULT` makes trailing parameters optional; **named
notation** (`tax_rate => 0`) lets callers pass arguments in any order, which reads well when a
function has many parameters.

The `RETURN` form also accepts a scalar subquery, which is enough for most lookups:

```sql
CREATE FUNCTION order_total(p_order_id int)
RETURNS numeric
LANGUAGE sql
STABLE
RETURN (SELECT COALESCE(sum(quantity * unit_price), 0)
        FROM order_items
        WHERE order_id = p_order_id);

SELECT id, status, order_total(id) AS total FROM orders WHERE customer_id = 1 ORDER BY id;
```

```text
 id |  status   |  total
----+-----------+---------
  1 | delivered | 1524.98
  4 | delivered |   37.98
 12 | shipped   |  249.00
 24 | paid      |  119.98
(4 rows)
```

For a body with several statements there are two styles. The SQL-standard `BEGIN ATOMIC`
block (PostgreSQL 14+) and the classic string body `AS $$ … $$`. In both, the result of the
last statement is returned. Here are both styles side by side (each with its own name, so
they can live together):

```sql
CREATE FUNCTION order_total_std(p_order_id int) RETURNS numeric
LANGUAGE sql STABLE
BEGIN ATOMIC
  SELECT COALESCE(sum(quantity * unit_price), 0)
  FROM order_items WHERE order_id = p_order_id;
END;

CREATE FUNCTION order_total_str(p_order_id int) RETURNS numeric
LANGUAGE sql STABLE
AS $$
  SELECT COALESCE(sum(quantity * unit_price), 0)
  FROM order_items WHERE order_id = p_order_id;
$$;

SELECT order_total_std(1) AS standard_body, order_total_str(1) AS string_body;
```

```text
 standard_body | string_body
---------------+-------------
       1524.98 |     1524.98
(1 row)
```

:::tip Prefer SQL-standard bodies for SQL functions
A `RETURN …` or `BEGIN ATOMIC` body is parsed when the function is created, so a typo in a
column name fails immediately, and PostgreSQL records the dependency: you cannot drop the
`order_items` table while the function uses it. A `$$` string body is only checked when the
function runs, and dropping a table it uses breaks it silently.
:::

### Overloading, replacing and dropping

Functions are identified by **name plus argument types**. `order_total(int)` and
`order_total(int, boolean)` are two different functions (overloading). This matters when you
change a function:

- `CREATE OR REPLACE FUNCTION` can change the body but not the return type or argument types.
- Adding a parameter creates a *new overload*, and the old one stays. Drop it explicitly with its
  signature: `DROP FUNCTION order_total(int);`.

## Functions that return rows and tables

:::eli10 A vending machine that gives a whole tray
Some machines give you one sweet. Others give you a whole tray of sweets at once. A function can
return one value, or a whole tray of rows that you can treat like a table.
:::

There are three ways to return many rows:

| Declaration | Returns |
|---|---|
| `RETURNS SETOF products` | Rows shaped like an existing table |
| `RETURNS TABLE (id int, total numeric)` | Rows with columns you define |
| `OUT` parameters + `RETURNS SETOF record` | Same as `RETURNS TABLE`, older style |

A set-returning function goes in the `FROM` clause, so you can filter, join and sort its result:

```sql
CREATE FUNCTION customer_order_summary(p_customer_id int)
RETURNS TABLE (order_id int, status text, items bigint, total numeric)
LANGUAGE sql
STABLE
AS $$
  SELECT o.id, o.status, count(*), sum(oi.quantity * oi.unit_price)
  FROM orders o JOIN order_items oi ON oi.order_id = o.id
  WHERE o.customer_id = p_customer_id
  GROUP BY o.id, o.status
  ORDER BY o.id;
$$;

SELECT * FROM customer_order_summary(2) WHERE total > 50;
```

```text
 order_id |  status   | items | total
----------+-----------+-------+--------
        2 | delivered |     2 |  84.49
        9 | delivered |     2 |  98.96
       19 | delivered |     2 | 208.00
(3 rows)
```

You can also call a set-returning function once per row of another table with `LATERAL`
(Chapter 3), for example "the summary for every customer in London".

:::concept SQL functions can be inlined
When a SQL function is simple enough (one `SELECT`, not `SECURITY DEFINER`, not `STRICT` in some
cases, correct volatility), the planner **inlines** it: it pastes the function body into the
calling query and optimizes the whole thing together. An inlined function costs nothing and can
use indexes on the underlying tables. PL/pgSQL functions are never inlined; to the planner they
are black boxes that return a guessed 1,000 rows (you can change the guess with `ROWS n`).
:::

## Volatility: IMMUTABLE, STABLE, VOLATILE

:::eli10 Three kinds of answers
"What is 2 + 2?" always has the same answer: that's IMMUTABLE. "What is the price of milk in this
shop today?" stays the same during your visit but may change tomorrow: that's STABLE. "Roll a
dice": the answer can change every time you ask: that's VOLATILE.
:::

Every function has a volatility label. It is a **promise** to the planner:

| Label | Promise | Examples | Planner may… |
|---|---|---|---|
| `IMMUTABLE` | Same inputs → same output, forever; reads no tables | `lower()`, `abs()`, `price_with_tax` | Pre-compute it; use it in indexes |
| `STABLE` | Same output within one statement; may read tables | `now()`, `order_total` | Call it once per statement for index lookups |
| `VOLATILE` (default) | Anything can change; may modify data | `random()`, `nextval()`, anything that writes | Call it for every row, every time |

Only `IMMUTABLE` functions can be used in index expressions and generated columns. Many
built-ins you might expect to be immutable are not, because their result depends on settings
such as the time zone:

```sql
-- expect: error
CREATE INDEX ON orders (date_trunc('month', ordered_at));  -- depends on TimeZone
CREATE INDEX ON orders ((ordered_at::date));               -- so does this cast
-- fixing the time zone makes it immutable:
CREATE INDEX ON orders (date_trunc('month', ordered_at AT TIME ZONE 'UTC'));
```

```text
ERROR:  functions in index expression must be marked IMMUTABLE

ERROR:  functions in index expression must be marked IMMUTABLE

CREATE INDEX
```

:::warning Never lie about volatility
Marking a function `IMMUTABLE` when it reads a table (or depends on a setting) is accepted
without complaint, and leads to wrong answers: indexes built on old results, cached values that
never update. Use the *least strict* label that is true. When unsure, leave the default
`VOLATILE` and measure before optimizing.
:::

### STRICT and other options

- `STRICT` (also written `RETURNS NULL ON NULL INPUT`): if any argument is `NULL`, PostgreSQL
  returns `NULL` without running the body. Handy and fast for "NULL in, NULL out" functions.
- `PARALLEL SAFE`: the function can run in parallel query workers. Most pure functions are.
- `COST n` and `ROWS n`: hints for the planner about how expensive a function is and how many
  rows a set-returning function produces.
- `SET search_path = …` or `SET work_mem = …`: settings applied only while the function runs.

## PL/pgSQL: a programming language in the database

:::eli10 From a formula to a real recipe
A SQL function is like one formula. PL/pgSQL is a full recipe with steps: "if the batter is too
thick, add milk; repeat until smooth; if the pan catches fire, shout for help". It has variables,
decisions, loops and error handling.
:::

PL/pgSQL is PostgreSQL's procedural language, always installed. A function body is a **block**:

```pgsql
CREATE FUNCTION name(params) RETURNS type LANGUAGE plpgsql AS $$
DECLARE
  -- variables
BEGIN
  -- statements
EXCEPTION
  WHEN some_error THEN
    -- handle it (optional section)
END;
$$;
```

### Variables, SELECT INTO and IF

```sql
CREATE FUNCTION stock_status(p_product_id int)
RETURNS text
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_name  products.name%TYPE;      -- same type as the column
  v_stock int;
BEGIN
  SELECT name, stock INTO v_name, v_stock FROM products WHERE id = p_product_id;

  IF NOT FOUND THEN
    RETURN 'no such product';
  ELSIF v_stock = 0 THEN
    RETURN v_name || ': sold out';
  ELSIF v_stock < 20 THEN
    RETURN v_name || ': only ' || v_stock || ' left';
  ELSE
    RETURN v_name || ': in stock';
  END IF;
END;
$$;

SELECT stock_status(id) FROM (VALUES (1), (4), (5), (99)) AS t(id);
```

```text
        stock_status
-----------------------------
 Laptop Pro 14: only 12 left
 Phone Lite: sold out
 USB-C Cable: in stock
 no such product
(4 rows)
```

Things to notice:

- `%TYPE` declares a variable with the same type as a column, so it follows schema changes.
  `%ROWTYPE` (or `record`) holds a whole row.
- `SELECT … INTO` stores the first row's values in variables. The special variable `FOUND` tells
  you whether a row was found. Write `SELECT … INTO STRICT` to raise an error unless *exactly
  one* row comes back.
- Prefix variables and parameters (`v_`, `p_`) so they never clash with column names. A variable
  named `stock` inside a query on `products` is ambiguous, and PostgreSQL raises an error.

### CASE and loops

PL/pgSQL has every loop you know from JavaScript:

| PL/pgSQL | JavaScript equivalent |
|---|---|
| `LOOP … EXIT WHEN cond; END LOOP` | `while (true) { if (cond) break; }` |
| `WHILE cond LOOP … END LOOP` | `while (cond) { }` |
| `FOR i IN 1..10 LOOP … END LOOP` | `for (let i = 1; i <= 10; i++)` |
| `FOR rec IN SELECT … LOOP … END LOOP` | `for (const rec of rows)` |
| `FOREACH x IN ARRAY arr LOOP … END LOOP` | `for (const x of arr)` |
| `CONTINUE WHEN cond` | `if (cond) continue;` |

A **DO block** runs an anonymous piece of PL/pgSQL once, without creating a function. It is
perfect for trying things out and for one-off scripts:

```sql
DO $$
DECLARE
  rec   record;
  label text;
BEGIN
  FOR rec IN SELECT name, price FROM products WHERE category_id = 7 ORDER BY price LOOP
    label := CASE
               WHEN rec.price < 40 THEN 'budget'
               WHEN rec.price < 50 THEN 'standard'
               ELSE 'premium'
             END;
    RAISE NOTICE '% costs % (%)', rec.name, rec.price, label;
  END LOOP;
END;
$$;
```

```text
NOTICE:  Learning SQL Step by Step costs 39.99 (budget)
NOTICE:  JavaScript in Depth costs 44.50 (standard)
NOTICE:  The Database Handbook costs 54.00 (premium)
DO
```

`RAISE NOTICE` prints a message (`%` placeholders are filled in order), like `console.log`. A
`DO` block cannot take parameters or return a value.

### Returning sets from PL/pgSQL

Inside a `RETURNS TABLE` or `SETOF` function, `RETURN NEXT` adds one row and `RETURN QUERY` adds
all rows of a query. The function finishes with a plain `RETURN` (or by reaching the end):

```sql
CREATE FUNCTION price_ladder(p_start numeric, p_steps int, p_pct numeric)
RETURNS TABLE (step int, price numeric)
LANGUAGE plpgsql
IMMUTABLE
AS $$
BEGIN
  price := p_start;
  FOR i IN 1..p_steps LOOP
    step := i;
    RETURN NEXT;                        -- emit the current values of step and price
    price := round(price * (1 - p_pct / 100), 2);
  END LOOP;
END;
$$;

SELECT * FROM price_ladder(1499, 4, 10);
```

```text
 step |  price
------+---------
    1 |    1499
    2 | 1349.10
    3 | 1214.19
    4 | 1092.77
(4 rows)
```

The output columns of `RETURNS TABLE` act as variables; `RETURN NEXT` with no argument emits
their current values.

## Errors: RAISE and EXCEPTION blocks

:::eli10 Pulling the fire alarm
When something goes really wrong, you pull the fire alarm. Everybody stops what they are doing
and leaves the building, and nothing half-finished is left behind. `RAISE EXCEPTION` is the fire
alarm: the statement stops, and everything it changed is undone.
:::

`RAISE` has levels: `DEBUG`, `LOG`, `INFO`, `NOTICE`, `WARNING` only print messages;
`EXCEPTION` (the default) aborts the statement and rolls back its changes. You can attach a
SQLSTATE code, a detail line and a hint, which your application can read (node-postgres exposes
them as `err.code`, `err.detail`, `err.hint`):

```sql
-- expect: error
CREATE FUNCTION take_stock(p_product_id int, p_qty int) RETURNS int
LANGUAGE plpgsql AS $$
DECLARE
  v_stock int;
BEGIN
  SELECT stock INTO v_stock FROM products WHERE id = p_product_id FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'product % does not exist', p_product_id
      USING ERRCODE = 'no_data_found';
  END IF;
  IF v_stock < p_qty THEN
    RAISE EXCEPTION 'not enough stock for product %', p_product_id
      USING ERRCODE = 'check_violation',
            DETAIL  = format('requested %s, only %s available', p_qty, v_stock),
            HINT    = 'Reduce the quantity or restock first.';
  END IF;

  UPDATE products SET stock = stock - p_qty WHERE id = p_product_id;
  RETURN v_stock - p_qty;
END;
$$;

SELECT take_stock(16, 5) AS left_after;   -- Coffee Grinder: 20 in stock
SELECT take_stock(16, 50);                -- too many
SELECT take_stock(99, 1);
SELECT stock FROM products WHERE id = 16;
```

```text
 left_after
------------
         15
(1 row)

ERROR:  not enough stock for product 16
DETAIL:  requested 50, only 15 available
HINT:  Reduce the quantity or restock first.

ERROR:  product 99 does not exist

 stock
-------
    15
(1 row)
```

The application receives a clear message, a machine-readable code, the detail and the hint.
`FOR UPDATE` locks the product row while the function decides, so two checkouts cannot both read
"20 left" and oversell (Volume 3, Chapter 7 covers row locks). The table's own
`CHECK (stock >= 0)` stays as a backstop: constraints first, friendly messages second.

When an exception is raised, everything the current statement did so far is rolled back, not
just the last line. The checkout exercise at the end of this chapter shows this with an order
that fails halfway through.

### Catching errors

An `EXCEPTION` section catches errors from its block, like `try/catch`. Conditions are named
(`unique_violation`, `division_by_zero`, `check_violation`, `others`), and `SQLSTATE` and
`SQLERRM` hold the code and message:

```sql
CREATE TABLE signups (email text PRIMARY KEY);
CREATE FUNCTION try_signup(p_email text) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO signups VALUES (lower(p_email));
  RETURN 'welcome ' || p_email;
EXCEPTION
  WHEN unique_violation THEN
    RETURN 'already registered: ' || p_email;
  WHEN others THEN
    RETURN 'failed (' || SQLSTATE || '): ' || SQLERRM;
END;
$$;

SELECT try_signup('asha@example.com') AS r
UNION ALL SELECT try_signup('ASHA@example.com')
UNION ALL SELECT try_signup(NULL);
```

```text
                                                r
-------------------------------------------------------------------------------------------------
 welcome asha@example.com
 already registered: ASHA@example.com
 failed (23502): null value in column "email" of relation "signups" violates not-null constraint
(3 rows)
```

:::concept An EXCEPTION block is a savepoint
When a block has an `EXCEPTION` section, PL/pgSQL starts a **subtransaction** (a savepoint,
Chapter 12) on entry. If an error is caught, everything the block did is rolled back to that
savepoint, then the handler runs. This is safe but not free: entering such a block in a loop of
a million rows creates a million subtransactions, which is slow and can cause problems on busy
servers. For "insert unless it exists", prefer `INSERT … ON CONFLICT DO NOTHING` over catching
`unique_violation`.
:::

### Useful diagnostics

- `GET DIAGNOSTICS v_count = ROW_COUNT;` right after a statement gives the number of rows it
  affected.
- `GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;` inside a handler reads the details of
  the caught error.
- `ASSERT v_total >= 0, 'total cannot be negative';` raises an error when the condition is false
  (handy in tests).

## Dynamic SQL with EXECUTE

Sometimes the table or column name is only known at run time, for example a maintenance script
that counts rows in every table. `EXECUTE` runs a SQL string. Build the string with `format()`,
using `%I` for identifiers (quoted safely) and `USING` for values (passed as parameters, never
pasted into the text):

```sql
DO $$
DECLARE
  t text;
  n bigint;
BEGIN
  FOREACH t IN ARRAY ARRAY['customers', 'orders', 'order_items'] LOOP
    EXECUTE format('SELECT count(*) FROM %I WHERE id > $1 OR $1 IS NULL', t)
      INTO n USING NULL::int;
    RAISE NOTICE '% has % rows', t, n;
  END LOOP;
EXCEPTION WHEN undefined_column THEN
  RAISE NOTICE 'table % has no id column', t;
END;
$$;
```

```text
NOTICE:  customers has 12 rows
NOTICE:  orders has 28 rows
NOTICE:  table order_items has no id column
DO
```

`order_items` has a composite key and no `id` column, so the handler caught the error. Note that
the first two notices still printed: messages are not rolled back.

:::warning Dynamic SQL is where SQL injection lives
Never concatenate user input into an `EXECUTE` string (`'... WHERE name = ''' || p_name || ''''`).
Use `format('%I', ident)` for names, `format('%L', value)` only if you must inline a literal, and
preferably `USING` for every value. Volume 4, Chapter 10 shows real injection attacks and their
fixes.
:::

## SECURITY DEFINER: running with someone else's keys

:::eli10 Borrowing the head teacher's key
Normally you can only open rooms your own key opens. A SECURITY DEFINER function is like a
helper who carries the head teacher's key: anyone who asks the helper gets into the head
teacher's rooms. That's useful, but only if the helper is very careful about what they agree to
do.
:::

By default, functions run with the permissions of the **caller** (`SECURITY INVOKER`). A
`SECURITY DEFINER` function runs with the permissions of its **owner**. It is how you give a
low-privilege app role one narrow capability ("record a login") without granting access to the
whole table.

The danger: anyone who can call it gets the owner's power within it. Two classic holes:

1. **search_path hijacking.** If the function says `SELECT … FROM users` without a schema, a
   caller who can create objects may put their own `users` table (or a function named like one
   the body calls) earlier in the search path, and your privileged code uses it.
2. **Too-wide permissions.** New functions are executable by `PUBLIC` (every role) by default.

A safe template (shown, not run, because it needs real roles):

```pgsql
CREATE FUNCTION app.record_login(p_user_id bigint)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp       -- 1. fixed, safe search path
BEGIN ATOMIC
  UPDATE app.users SET last_login_at = now() WHERE id = p_user_id;   -- 2. schema-qualified
END;

REVOKE EXECUTE ON FUNCTION app.record_login(bigint) FROM PUBLIC;     -- 3. not for everyone
GRANT  EXECUTE ON FUNCTION app.record_login(bigint) TO web_app;      -- 4. only who needs it
```

Keep `SECURITY DEFINER` functions tiny, validate every argument, and never build dynamic SQL from
arguments inside them. Volume 3, Chapter 10 covers roles and privileges in full.

## Procedures and CALL

:::eli10 A chore list, not a question
A function answers a question: "what's the total?" A procedure does a chore: "tidy up the
storeroom, and save your progress after every shelf". You don't put a chore in the middle of a
sentence; you just say "go do it".
:::

PostgreSQL 11 added **procedures**. They look like functions but differ in important ways:

| | Function | Procedure |
|---|---|---|
| Called with | `SELECT f()` or inside any query | `CALL p()` on its own |
| Returns | A value or rows | Nothing (but `INOUT` parameters can hand values back) |
| `COMMIT` / `ROLLBACK` inside | Not allowed | Allowed (when not called inside an explicit transaction) |
| Typical use | Calculations, lookups, building blocks | Batch jobs, maintenance, multi-step workflows |

The killer feature is **transaction control**. A procedure that processes a million rows can
commit every 1,000 rows, so it does not hold locks for an hour, and a crash loses only the
current batch:

```sql
CREATE TABLE order_archive (LIKE orders);

CREATE PROCEDURE archive_cancelled(p_batch int, INOUT p_moved int DEFAULT 0)
LANGUAGE plpgsql AS $$
DECLARE
  v_n int;
BEGIN
  LOOP
    WITH batch AS (
      DELETE FROM orders
      WHERE id IN (SELECT id FROM orders
                   WHERE status = 'cancelled' ORDER BY id LIMIT p_batch)
      RETURNING *
    )
    INSERT INTO order_archive SELECT * FROM batch;

    GET DIAGNOSTICS v_n = ROW_COUNT;
    EXIT WHEN v_n = 0;
    p_moved := p_moved + v_n;
    COMMIT;                                   -- each batch is saved on its own
    RAISE NOTICE 'moved % so far', p_moved;
  END LOOP;
END;
$$;

CALL archive_cancelled(1);
SELECT id, status FROM order_archive ORDER BY id;
```

```text
NOTICE:  moved 1 so far
NOTICE:  moved 2 so far
 p_moved
---------
       2
(1 row)

 id |  status
----+-----------
  5 | cancelled
 17 | cancelled
(2 rows)
```

`CALL` returned the final value of the `INOUT` parameter as a one-row result. The order items of
the cancelled orders were removed too, thanks to `ON DELETE CASCADE` on `order_items`.

:::warning COMMIT only works at the top level
If the caller already opened a transaction (`BEGIN; CALL archive_cancelled(1);`), or the
procedure is called from inside a function, the `COMMIT` fails with "invalid transaction
termination". Many drivers and ORMs wrap statements in transactions automatically, so call
batch procedures from a plain connection in autocommit mode.
:::

## Set-based beats row-by-row

The most common performance mistake in PL/pgSQL is writing a JavaScript-style loop where one SQL
statement would do:

```pgsql
-- slow: one UPDATE per row, each with its own planning and index lookups
FOR rec IN SELECT id FROM products WHERE category_id = 6 LOOP
  UPDATE products SET price = price * 0.9 WHERE id = rec.id;
END LOOP;

-- fast: one set-based statement
UPDATE products SET price = price * 0.9 WHERE category_id = 6;
```

On 100,000 rows the loop is often 10–100 times slower. SQL is designed to work on whole sets at
once; PL/pgSQL is the glue around those set operations, not a replacement for them. Use loops
for control flow (batches, retries, per-table maintenance), not for row processing.

## Where should the logic live?

:::eli10 The kitchen or the dining room?
Some jobs belong in the kitchen (chopping, cooking) and some in the dining room (choosing from
the menu, chatting with guests). Putting the stove in the dining room makes a mess, and so does
taking orders in the kitchen.
:::

This is one of the oldest arguments in software. A balanced, modern view:

| Good fits for the database | Better in the application |
|---|---|
| Data integrity rules (constraints first, then triggers/functions) | Business workflows that change often |
| Set-based calculations close to the data | Calls to external services (email, payments, HTTP) |
| Reusable building blocks for indexes, policies, views | Complex branching logic and formatting |
| Batch maintenance (archiving, backfills) | Anything that needs rich logging, tracing and feature flags |
| Atomic multi-step operations that must not race | Code your team must unit-test and debug daily |

The costs of database code are mostly about **process**, not speed: it must be deployed through
migrations (Volume 4), versioned, code-reviewed and tested like any other code. Tools help:
`plpgsql_check` lints PL/pgSQL, and pgTAP or a test suite against a real PostgreSQL (Volume 4,
Chapter 12) tests it.

:::tip A practical rule
Use **constraints** for rules about data, **SQL functions** for reusable calculations, and
**PL/pgSQL** only when you need control flow inside the database. Keep the rest in the app.
:::

## Practice

:::question Q1. What is the difference between a function and a procedure in PostgreSQL?
**Answer:** A function returns a value (or rows) and is called inside a query (`SELECT f()`). A
procedure is called on its own with `CALL`, returns nothing except `INOUT` parameters, and can
`COMMIT` or `ROLLBACK` inside its body when called outside an explicit transaction.
:::

:::question Q2. Why can't you build an index on `date_trunc('month', ordered_at)` when `ordered_at` is a timestamptz?
**Answer:** Index expressions may only use `IMMUTABLE` functions. `date_trunc` on a `timestamptz`
depends on the session's `TimeZone` setting, so it is only `STABLE`. Convert to a fixed zone first
(`date_trunc('month', ordered_at AT TIME ZONE 'UTC')`), which is immutable.
:::

:::question Q3. What does this return?
```pgsql
CREATE FUNCTION half(x int) RETURNS int LANGUAGE sql STRICT RETURN x / 2;
SELECT half(7), half(NULL);
```

**Answer:** `3` and `NULL`. Integer division truncates 7 / 2 to 3. Because the function is
`STRICT`, a `NULL` argument returns `NULL` without running the body.
:::

:::question Q4. A PL/pgSQL function has a parameter named `email` and runs `SELECT id FROM customers WHERE email = email`. What goes wrong?
**Answer:** `email` is ambiguous: it could mean the column or the parameter. PL/pgSQL raises a
"column reference is ambiguous" error by default (and in other languages this bug silently
compares the column with itself, matching every row). Prefix parameters (`p_email`) or qualify
them with the function name (`fn_name.email`).
:::

:::question Q5. Why is `SET search_path = pg_catalog, pg_temp` important in a SECURITY DEFINER function?
**Answer:** The function runs with its owner's privileges. Without a fixed search path, a caller
could create a table or function with a matching name in a schema that comes first in their
search path, and the privileged function would use the attacker's object. Fixing the search path
and schema-qualifying names closes that hole.
:::

:::question Q6. What happens to rows inserted earlier in a statement when a PL/pgSQL function it calls raises an uncaught exception?
**Answer:** They are rolled back. An error aborts the whole statement (and, inside an explicit
transaction, puts the transaction into the aborted state). Only messages already sent with
`RAISE NOTICE` remain visible.
:::

:::question Q7. Why is catching `unique_violation` in a loop over many rows a performance smell?
**Answer:** A block with an `EXCEPTION` section creates a subtransaction (savepoint) every time
it is entered. Millions of subtransactions are slow and can hurt the whole server. Use
`INSERT … ON CONFLICT DO NOTHING` (or `DO UPDATE`) instead, which handles duplicates without
exceptions.
:::

:::question Q8. You call a batch procedure that uses COMMIT from your ORM and get "invalid transaction termination". Why?
**Answer:** The ORM (or your code) wrapped the `CALL` in a transaction. Procedures may only
commit when called at the top level in autocommit mode. Call it outside any `BEGIN`, on a plain
connection.
:::

:::exercise Customer lifetime value
The marketing team wants a reusable `customer_ltv(customer_id)` function returning the total the
customer has spent on non-cancelled orders (0 if none), usable in any query. Write it as a SQL
function with the correct volatility, then list the top 3 customers by lifetime value.

**Solution**

```sql
CREATE FUNCTION customer_ltv(p_customer_id int)
RETURNS numeric
LANGUAGE sql
STABLE
RETURN (SELECT COALESCE(sum(oi.quantity * oi.unit_price), 0)
        FROM orders o JOIN order_items oi ON oi.order_id = o.id
        WHERE o.customer_id = p_customer_id AND o.status <> 'cancelled');

SELECT name, customer_ltv(id) AS ltv
FROM customers
ORDER BY ltv DESC
LIMIT 3;
```

```text
     name      |   ltv
---------------+---------
 George Miller | 2597.00
 Kiran Rao     | 2499.99
 Asha Patel    | 1931.94
(3 rows)
```

It reads tables, so it cannot be `IMMUTABLE`; it does not change anything and gives the same
answer within one statement, so `STABLE` is the honest label. For a big report, a single
`GROUP BY` query is faster than calling the function once per customer, but the function is a
convenient, consistent building block.
:::

:::exercise Place an order safely
Checkout needs one database call that places an order for a customer given a `jsonb` array of
`{product_id, quantity}` items. It must refuse the whole order if any product lacks stock, take
stock for every item, record the current price as `unit_price`, and return the new order id.
Write `place_order(p_customer_id int, p_items jsonb)` in PL/pgSQL and test it with one order that
succeeds and one that fails.

**Solution**

```sql
-- expect: error
CREATE FUNCTION place_order(p_customer_id int, p_items jsonb) RETURNS int
LANGUAGE plpgsql AS $$
DECLARE
  v_order_id int;
  item       record;
  v_price    numeric;
BEGIN
  INSERT INTO orders (customer_id, status, ordered_at)
  VALUES (p_customer_id, 'pending', '2025-12-01 09:00+00')
  RETURNING id INTO v_order_id;

  FOR item IN
    SELECT * FROM jsonb_to_recordset(p_items) AS x(product_id int, quantity int)
  LOOP
    UPDATE products SET stock = stock - item.quantity
    WHERE id = item.product_id AND stock >= item.quantity
    RETURNING price INTO v_price;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'product % is unknown or has fewer than % in stock',
        item.product_id, item.quantity USING ERRCODE = 'check_violation';
    END IF;

    INSERT INTO order_items (order_id, product_id, quantity, unit_price)
    VALUES (v_order_id, item.product_id, item.quantity, v_price);
  END LOOP;
  RETURN v_order_id;
END;
$$;

SELECT place_order(10, '[{"product_id": 7, "quantity": 1},
                        {"product_id": 5, "quantity": 2}]');
SELECT place_order(10, '[{"product_id": 6, "quantity": 1},
                        {"product_id": 4, "quantity": 1}]');
SELECT o.id, oi.product_id, oi.quantity, oi.unit_price
FROM orders o JOIN order_items oi ON oi.order_id = o.id
WHERE o.customer_id = 10 ORDER BY oi.product_id;
SELECT stock FROM products WHERE id = 6;      -- the mouse was not taken by the failed order
```

```text
 place_order
-------------
          29
(1 row)

ERROR:  product 4 is unknown or has fewer than 1 in stock

 id | product_id | quantity | unit_price
----+------------+----------+------------
 29 |          5 |        2 |      12.99
 29 |          7 |        1 |      89.00
(2 rows)

 stock
-------
   150
(1 row)
```

The `UPDATE … WHERE stock >= quantity` checks and takes stock in one atomic step, so two
simultaneous checkouts cannot both take the last item. When product 4 (sold out) fails, the
exception rolls back the whole call, including the new order row and the mouse already taken.
:::

:::exercise Row counts report
The operations team wants a quick health check: a function `table_sizes()` returning each table
name in the `public` schema with its exact row count, largest first. Write it in PL/pgSQL with
safe dynamic SQL.

**Solution**

```sql
CREATE FUNCTION table_sizes()
RETURNS TABLE (table_name text, row_count bigint)
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
  FOR table_name IN
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename
  LOOP
    EXECUTE format('SELECT count(*) FROM public.%I', table_name) INTO row_count;
    RETURN NEXT;
  END LOOP;
END;
$$;

SELECT * FROM table_sizes() ORDER BY row_count DESC, table_name;
```

```text
 table_name  | row_count
-------------+-----------
 order_items |        42
 orders      |        28
 products    |        20
 reviews     |        18
 customers   |        12
 employees   |        12
 categories  |         9
(7 rows)
```

`%I` quotes the table name safely (a table called `Order Items` would become `"Order Items"`).
The `RETURNS TABLE` columns double as loop and result variables. On big tables, exact counts are
slow; Volume 3 shows the fast estimate in `pg_class.reltuples`.
:::

:::remember
- SQL functions (`LANGUAGE sql`, `RETURN` or `BEGIN ATOMIC`) are simple, checked at creation and
  can be inlined by the planner.
- Use `RETURNS TABLE` or `SETOF` for functions you query in `FROM`.
- Volatility is a promise: `IMMUTABLE` (pure, indexable), `STABLE` (reads, no writes),
  `VOLATILE` (default). Never overstate it.
- PL/pgSQL adds variables, `IF`/`CASE`, loops, `RAISE` and `EXCEPTION` blocks; prefix variables
  to avoid clashes with column names.
- An uncaught exception rolls back the whole statement; an `EXCEPTION` block is a savepoint with
  a real cost.
- Build dynamic SQL with `format('%I')` and `USING`, never string concatenation.
- `SECURITY DEFINER` needs a fixed `search_path`, schema-qualified names and `REVOKE … FROM PUBLIC`.
- Procedures (`CALL`) can `COMMIT` per batch, but only at the top level in autocommit mode.
- Prefer one set-based statement over a row-by-row loop.
:::
