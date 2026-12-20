# Triggers

:::goals
- Explain what a trigger is and write a trigger function with `NEW`, `OLD` and `TG_OP`
- Choose between `BEFORE`, `AFTER` and `INSTEAD OF`, and between row-level and statement-level triggers
- Build the classic triggers: `updated_at`, an audit log, a validation rule and a summary column
- Use `WHEN` conditions and `UPDATE OF` to fire triggers only when needed
- Process bulk changes efficiently with transition tables
- Predict trigger order, avoid infinite recursion and debug triggers that misbehave
- Know when *not* to use a trigger, and what event triggers do
:::

A trigger is code the database runs **automatically** when data changes. You never call it.
It fires when someone inserts, updates or deletes rows, whether that someone is your API, an
admin in a GUI tool or a migration script. That makes triggers the strongest way to enforce a
rule, and also the easiest way to hide surprising behaviour. This chapter teaches both sides.

## What is a trigger?

:::eli10 The motion-sensor light
A motion-sensor light by the front door turns on by itself whenever someone walks past. Nobody
presses a switch. A trigger is a motion sensor for a table: whenever a row is added, changed or
removed, the database runs your little program by itself.
:::

A trigger has two parts in PostgreSQL:

1. **A trigger function**: a PL/pgSQL function (Chapter 10) that takes no arguments and
   `RETURNS trigger`. It contains the logic.
2. **The trigger itself**: `CREATE TRIGGER` attaches the function to a table and says *when* it
   fires.

```pgsql
CREATE TRIGGER trigger_name
  { BEFORE | AFTER | INSTEAD OF } { INSERT | UPDATE [OF col, …] | DELETE | TRUNCATE } [OR …]
  ON table_name
  [ REFERENCING NEW TABLE AS new_rows OLD TABLE AS old_rows ]
  FOR EACH { ROW | STATEMENT }
  [ WHEN ( condition ) ]
  EXECUTE FUNCTION function_name();
```

Here is the smallest useful trigger: it cleans up an email before every insert or update.

```sql
CREATE FUNCTION normalize_email() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.email := lower(trim(NEW.email));
  RETURN NEW;               -- the (changed) row that will actually be stored
END;
$$;

CREATE TRIGGER customers_normalize_email
  BEFORE INSERT OR UPDATE OF email ON customers
  FOR EACH ROW EXECUTE FUNCTION normalize_email();

INSERT INTO customers (name, email, country, joined_on)
VALUES ('Mira Das', '  Mira.Das@Example.COM ', 'India', '2025-12-01');

UPDATE customers SET email = 'BEN.CARTER@example.com' WHERE id = 2;

SELECT id, name, email FROM customers WHERE id IN (2, 13);
```

```text
 id |    name    |         email
----+------------+------------------------
 13 | Mira Das   | mira.das@example.com
  2 | Ben Carter | ben.carter@example.com
(2 rows)
```

Whatever the client sent, the stored email is clean. The rule lives in one place and no client
can bypass it.

## The building blocks

### BEFORE, AFTER and INSTEAD OF

:::eli10 Before the door, after the door
A guard **before** the door can check your bag, change what you carry in, or send you away. A
guard **after** the door can only write in the logbook that you came in. And a stand-in guard at
a fake door (a view) can walk you to the real door **instead**.
:::

| Timing | Fires | Can change the row? | Typical use |
|---|---|---|---|
| `BEFORE` | Before the row is written (and before constraints are checked) | Yes, by modifying `NEW`; or skip it by returning `NULL` | Defaults, normalizing, validation |
| `AFTER` | After the row is written and constraints passed | No (return value ignored) | Audit logs, summary tables, notifications |
| `INSTEAD OF` | Instead of the operation, on **views** only | Does the real work itself | Making complex views writable |

### Row-level vs statement-level

- `FOR EACH ROW` runs the function once **per affected row**. `NEW` and `OLD` hold that row.
- `FOR EACH STATEMENT` (the default) runs **once per statement**, even if it touched zero or a
  million rows. There is no `NEW`/`OLD`, but transition tables (later) can show all the rows.

### What the function can see

| Variable | Meaning |
|---|---|
| `NEW` | The new row (`INSERT`, `UPDATE`); `NULL` for `DELETE` |
| `OLD` | The old row (`UPDATE`, `DELETE`); `NULL` for `INSERT` |
| `TG_OP` | `'INSERT'`, `'UPDATE'`, `'DELETE'` or `'TRUNCATE'` |
| `TG_WHEN` / `TG_LEVEL` | `'BEFORE'`/`'AFTER'`/`'INSTEAD OF'` and `'ROW'`/`'STATEMENT'` |
| `TG_TABLE_NAME`, `TG_TABLE_SCHEMA` | Which table fired it |
| `TG_NAME` | The trigger's name |
| `TG_ARGV[]` | Constant arguments given in `CREATE TRIGGER … EXECUTE FUNCTION f('x')` |

### What a row-level BEFORE trigger returns

- `RETURN NEW;` (possibly modified) → the operation continues with that row.
- `RETURN NULL;` → the operation is **silently skipped** for this row, and later triggers for it
  do not fire.
- For `DELETE`, return `OLD` to proceed (there is no `NEW`).
- `RAISE EXCEPTION` → the whole statement fails and is rolled back.

:::warning Forgetting RETURN NEW
A `BEFORE` row trigger that ends with `RETURN NULL` (or returns `NEW` on `DELETE`, which is
`NULL`) quietly cancels the operation: the `INSERT` reports `INSERT 0 0` and no error. If rows
mysteriously don't appear, check the return value of every `BEFORE` trigger on the table.
:::

## Pattern 1: the updated_at column

:::eli10 The "last changed" sticker
Every time you change a page in your notebook, you put a fresh date sticker on it. You never
forget, because a little robot does it for you every time you lift the pen.
:::

This is the most common trigger in the world. Apps want to know when a row last changed, and
relying on every developer to set `updated_at = now()` in every `UPDATE` never works.

```sql
-- db: empty
CREATE TABLE notes (
  id         int  GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  body       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER notes_set_updated_at
  BEFORE UPDATE ON notes
  FOR EACH ROW
  WHEN (OLD.* IS DISTINCT FROM NEW.*)      -- skip no-op updates
  EXECUTE FUNCTION set_updated_at();

INSERT INTO notes (body, created_at, updated_at) VALUES
  ('buy milk',  '2025-01-01', '2025-01-01'),
  ('call mum',  '2025-01-01', '2025-01-01');

UPDATE notes SET body = 'buy oat milk' WHERE id = 1;   -- a real change
UPDATE notes SET body = 'call mum'     WHERE id = 2;   -- same value: no-op

SELECT id, body, updated_at > '2025-06-01' AS was_touched FROM notes ORDER BY id;
```

```text
 id |     body     | was_touched
----+--------------+-------------
  1 | buy oat milk | t
  2 | call mum     | f
(2 rows)
```

The `WHEN` clause is evaluated before the function is even called, which is cheaper than an
`IF` inside it. Here it means "only when something actually changed", so re-saving an unchanged
form does not bump the timestamp. One generic function serves every table that has an
`updated_at` column; you attach a trigger per table.

:::tip now() is the transaction's start time
`now()` returns the same value for the whole transaction, so every row changed in one transaction
gets the same `updated_at`. That is usually what you want. Use `clock_timestamp()` if you need the
real wall-clock time of each row. PostgreSQL also ships a tiny `moddatetime` extension that does
exactly this job without writing a function.
:::

## Pattern 2: the audit log

:::eli10 The security camera
A shop camera doesn't stop anyone. It just records who came in, what they took and when, so
that later you can rewind and see exactly what happened.
:::

Chapter 8 introduced history tables. Here is the generic **audit log**: one table records every
insert, update and delete on any table you attach it to, with the old and new row as `jsonb`.

```sql
CREATE TABLE audit_log (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  table_name text        NOT NULL,
  op         text        NOT NULL,
  row_id     text,
  old_row    jsonb,
  new_row    jsonb,
  changed_by text        NOT NULL DEFAULT current_user,
  changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION audit_row() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO audit_log (table_name, op, row_id, old_row, new_row)
  VALUES (TG_TABLE_NAME, TG_OP,
          COALESCE(NEW.id, OLD.id)::text,
          CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END,
          CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END);
  RETURN NULL;              -- AFTER trigger: the return value is ignored
END;
$$;

CREATE TRIGGER products_audit
  AFTER INSERT OR UPDATE OR DELETE ON products
  FOR EACH ROW EXECUTE FUNCTION audit_row();

UPDATE products SET price = 1399.00, stock = 10 WHERE id = 1;
DELETE FROM products WHERE id = 20;

-- which fields changed? compare old and new key by key
SELECT a.id, a.op, a.row_id, a.changed_by, n.key AS field,
       a.old_row -> n.key AS old_value, n.value AS new_value
FROM audit_log a
LEFT JOIN LATERAL jsonb_each(a.new_row) n ON a.old_row -> n.key IS DISTINCT FROM n.value
ORDER BY a.id, field;
```

```text
 id |   op   | row_id | changed_by | field | old_value | new_value
----+--------+--------+------------+-------+-----------+-----------
  1 | UPDATE | 1      | postgres   | price | 1499.00   | 1399.00
  1 | UPDATE | 1      | postgres   | stock | 12        | 10
  2 | DELETE | 20     | postgres   |       |           |
(3 rows)
```

The update produced one audit row, and the query shows exactly which two fields changed. The
delete stored the whole old row, so "Smart Watch" can be restored if needed.

:::concept Why AFTER for audits
An `AFTER` row trigger runs only once the row change succeeded and passed its constraints, so
the log never records changes that did not happen. And because the trigger runs **inside the same
transaction**, if the transaction rolls back, the audit rows disappear with it. The log is always
consistent with the data. For high-volume tables, the extension `pgaudit` (Volume 3, Chapter 10)
or change data capture from the WAL (Volume 5) can audit without per-row trigger cost.
:::

## Pattern 3: validation rules

Constraints should be your first tool (Volume 1, Chapter 8). But some rules compare the **old and
new** values, or look at other tables, and a CHECK constraint can do neither. A classic example:
order status may only move forward.

```sql
-- expect: error
CREATE FUNCTION check_status_transition() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  allowed jsonb := '{
    "pending":   ["paid", "cancelled"],
    "paid":      ["shipped", "cancelled"],
    "shipped":   ["delivered"],
    "delivered": [],
    "cancelled": []
  }';
BEGIN
  IF NOT (allowed -> OLD.status) ? NEW.status THEN
    RAISE EXCEPTION 'order %: cannot change status from % to %',
      OLD.id, OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER orders_status_transition
  BEFORE UPDATE OF status ON orders
  FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION check_status_transition();

UPDATE orders SET status = 'paid'    WHERE id = 25;   -- pending → paid: fine
UPDATE orders SET status = 'pending' WHERE id = 1;    -- delivered → pending: refused
SELECT id, status FROM orders WHERE id IN (1, 25) ORDER BY id;
```

```text
ERROR:  order 1: cannot change status from delivered to pending

 id |  status
----+-----------
  1 | delivered
 25 | paid
(2 rows)
```

`UPDATE OF status` makes the trigger fire only when the `status` column appears in the `SET`
list, and `WHEN (… IS DISTINCT FROM …)` narrows it to real changes. Those two clauses keep the
trigger off the hot path of unrelated updates.

:::warning Triggers cannot see concurrent transactions
A validation trigger that checks *other rows* ("no more than 3 active orders per customer") can
be fooled by two transactions running at the same time: each sees only its own new row and both
pass. Use constraints (unique, exclusion) where possible, or row locks / serializable isolation
(Volume 3, Chapters 6 and 7) for cross-row rules.
:::

## Pattern 4: maintaining a summary column

:::eli10 The scoreboard
Instead of recounting every goal from the whole season each time someone asks the score, the
scoreboard adds one every time a goal is scored. Reading the score is instant.
:::

Showing "4.5 stars (2 reviews)" on every product card means aggregating reviews on every page
view. A trigger can keep a pre-computed count and average on the product row instead:

```sql
ALTER TABLE products
  ADD COLUMN review_count int NOT NULL DEFAULT 0,
  ADD COLUMN rating_sum   int NOT NULL DEFAULT 0;

UPDATE products p SET review_count = r.n, rating_sum = r.s
FROM (SELECT product_id, count(*) AS n, sum(rating) AS s FROM reviews GROUP BY product_id) r
WHERE r.product_id = p.id;                     -- backfill existing data once

CREATE FUNCTION maintain_review_stats() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    UPDATE products
    SET review_count = review_count - 1, rating_sum = rating_sum - OLD.rating
    WHERE id = OLD.product_id;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    UPDATE products
    SET review_count = review_count + 1, rating_sum = rating_sum + NEW.rating
    WHERE id = NEW.product_id;
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER reviews_stats
  AFTER INSERT OR UPDATE OF rating, product_id OR DELETE ON reviews
  FOR EACH ROW EXECUTE FUNCTION maintain_review_stats();

INSERT INTO reviews (product_id, customer_id, rating, created_at)
VALUES (16, 3, 2, '2025-12-01');
UPDATE reviews SET rating = 5 WHERE product_id = 16 AND customer_id = 3;

SELECT name, review_count,
       round(rating_sum::numeric / NULLIF(review_count, 0), 2) AS avg_rating
FROM products WHERE id = 16;

-- verify the cached numbers still match the real ones
SELECT count(*) AS mismatches
FROM products p
WHERE review_count <> (SELECT count(*) FROM reviews r WHERE r.product_id = p.id);
```

```text
      name      | review_count | avg_rating
----------------+--------------+------------
 Coffee Grinder |            2 |       5.00
(1 row)

 mismatches
------------
          0
(1 row)
```

Storing the **sum** rather than the average lets each change adjust the numbers with simple
arithmetic. An update that moves a review to another product is handled as "remove from old,
add to new".

:::concept The hidden cost: hot rows
Every new review now also updates one `products` row, and that row stays **locked** until the
transaction commits. If thousands of users review the same popular product at once, they queue
behind each other on that one row. For very hot counters, append to a small "deltas" table and
fold it into the summary periodically, or accept a slightly stale number from a materialized view
(Chapter 4). Always keep a verification query like the one above, because caches drift when
triggers are disabled during bulk loads.
:::

## Statement-level triggers and transition tables

A row-level trigger on a 100,000-row `UPDATE` runs 100,000 times. A **statement-level** trigger
with **transition tables** (PostgreSQL 10+) runs once and sees all the changed rows as two
read-only tables, so it can do its work in one set-based query:

```sql
CREATE TABLE price_changes (
  product_id int, old_price numeric, new_price numeric, batch_size int
);

CREATE FUNCTION log_price_changes() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO price_changes
  SELECT n.id, o.price, n.price, (SELECT count(*) FROM new_rows)
  FROM new_rows n JOIN old_rows o ON o.id = n.id
  WHERE n.price IS DISTINCT FROM o.price;
  RAISE NOTICE 'one trigger call for % changed rows', (SELECT count(*) FROM new_rows);
  RETURN NULL;
END;
$$;

CREATE TRIGGER products_price_log
  AFTER UPDATE ON products
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION log_price_changes();

-- 10% off accessories
UPDATE products SET price = round(price * 0.9, 2) WHERE category_id = 6;
SELECT * FROM price_changes ORDER BY product_id;
```

```text
NOTICE:  one trigger call for 4 changed rows
UPDATE 4

 product_id | old_price | new_price | batch_size
------------+-----------+-----------+------------
          5 |     12.99 |     11.69 |          4
          6 |     24.50 |     22.05 |          4
          7 |     89.00 |     80.10 |          4
         19 |     69.00 |     62.10 |          4
(4 rows)
```

One trigger call handled all four rows with a join. Transition tables are the right tool for
auditing and summary maintenance on tables that receive bulk updates.

## INSTEAD OF triggers: writable views

Simple views are automatically updatable (Chapter 4), but a view with a join is not. An
`INSTEAD OF` trigger tells PostgreSQL what an insert into the view really means:

```sql
CREATE VIEW product_catalog AS
SELECT p.id, p.name, p.price, c.name AS category
FROM products p LEFT JOIN categories c ON c.id = p.category_id;

CREATE FUNCTION product_catalog_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_cat_id int;
BEGIN
  SELECT id INTO v_cat_id FROM categories WHERE name = NEW.category;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unknown category "%"', NEW.category;
  END IF;
  INSERT INTO products (name, category_id, price, stock, added_on)
  VALUES (NEW.name, v_cat_id, NEW.price, 0, '2025-12-01')
  RETURNING id INTO NEW.id;
  RETURN NEW;
END;
$$;

CREATE TRIGGER product_catalog_ins
  INSTEAD OF INSERT ON product_catalog
  FOR EACH ROW EXECUTE FUNCTION product_catalog_insert();

INSERT INTO product_catalog (name, price, category)
VALUES ('Standing Desk', 349.00, 'Home & Kitchen')
RETURNING *;
```

```text
 id |     name      | price  |    category
----+---------------+--------+----------------
 21 | Standing Desk | 349.00 | Home & Kitchen
(1 row)
```

The client writes to the view in the shape it reads from it; the trigger translates the category
name into a foreign key. Returning the modified `NEW` makes `RETURNING` work.

## Trigger order and recursion

### Order

When several triggers fire for the same event and timing, PostgreSQL runs them in **alphabetical
order of their names**. Each `BEFORE` row trigger receives the `NEW` row as changed by the
previous one. Teams often prefix names (`a10_normalize`, `a20_validate`) to make the order
explicit:

```sql
-- db: empty
CREATE TABLE t (v text);
CREATE FUNCTION append_tag() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.v := NEW.v || ' > ' || TG_NAME;
  RETURN NEW;
END;
$$;
CREATE TRIGGER b_second BEFORE INSERT ON t FOR EACH ROW EXECUTE FUNCTION append_tag();
CREATE TRIGGER a_first  BEFORE INSERT ON t FOR EACH ROW EXECUTE FUNCTION append_tag();
CREATE TRIGGER c_third  BEFORE INSERT ON t FOR EACH ROW EXECUTE FUNCTION append_tag();
INSERT INTO t VALUES ('start');
SELECT v FROM t;
```

```text
                  v
--------------------------------------
 start > a_first > b_second > c_third
(1 row)
```

The full order for one row is: `BEFORE STATEMENT` → `BEFORE ROW` triggers (alphabetical) → the
row is written and constraints checked → `AFTER ROW` triggers (queued, run at the end of the
statement) → `AFTER STATEMENT`.

### Recursion

A trigger that updates its own table fires itself again. Without a guard, it loops until
PostgreSQL stops it with "stack depth limit exceeded". `pg_trigger_depth()` tells you how deeply
nested the current trigger is (1 for a trigger fired by a normal statement):

```sql
-- db: empty
CREATE TABLE counters (id int PRIMARY KEY, n int, touched int DEFAULT 0);
INSERT INTO counters VALUES (1, 0);

CREATE FUNCTION bump_touched() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE NOTICE 'trigger depth %', pg_trigger_depth();
  UPDATE counters SET touched = touched + 1 WHERE id = NEW.id;  -- fires the trigger again
  RETURN NULL;
END;
$$;

CREATE TRIGGER counters_touch AFTER UPDATE ON counters
  FOR EACH ROW
  WHEN (pg_trigger_depth() < 1)           -- guard: only for updates made by users
  EXECUTE FUNCTION bump_touched();

UPDATE counters SET n = n + 1 WHERE id = 1;
SELECT * FROM counters;
```

```text
NOTICE:  trigger depth 1
UPDATE 1

 id | n | touched
----+---+---------
  1 | 1 |       1
(1 row)
```

The guard stops the second level. Better still, design triggers so they don't need it: change
the row in a `BEFORE` trigger by modifying `NEW` (no extra `UPDATE`), or narrow the trigger
with `UPDATE OF column` so its own update of a different column does not fire it.

## The costs, and debugging pain

Triggers are powerful, which is exactly why senior engineers use them sparingly.

- **Invisible behaviour.** A developer reading `UPDATE orders SET status = 'paid'` in the app
  cannot see that it also writes two audit rows, updates a summary and can raise an error. Name
  triggers clearly, document them, and list them with `\dS table` in psql or by querying
  `pg_trigger`.
- **Performance.** Row-level triggers add work to every row, which hurts bulk loads and
  migrations. A 10-million-row backfill with an audit trigger writes 10 million audit rows.
- **Order and coupling.** Several triggers on one table, some calling functions that update other
  tables with their own triggers, become a chain reaction nobody can predict.
- **Bypasses.** `TRUNCATE` does not fire `DELETE` triggers (it has its own `TRUNCATE` event),
  and an admin can disable triggers with `ALTER TABLE … DISABLE TRIGGER` or by setting
  `session_replication_role = replica` (used by replication and some restore tools).
- **Debugging.** Use `RAISE NOTICE` (or `RAISE DEBUG` with `client_min_messages`) inside trigger
  functions while developing, and test them like any other code (Volume 4, Chapter 12).

```sql
-- a built-in trigger function that skips UPDATEs which change nothing
CREATE TRIGGER z_skip_noop_updates BEFORE UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION suppress_redundant_updates_trigger();

SELECT tgname AS trigger, tgrelid::regclass AS on_table, tgenabled AS enabled
FROM pg_trigger
WHERE NOT tgisinternal AND tgrelid = 'orders'::regclass;

UPDATE orders SET status = status WHERE id = 1;     -- nothing changes: row skipped
```

```text
       trigger       | on_table | enabled
---------------------+----------+---------
 z_skip_noop_updates | orders   | O
(1 row)

UPDATE 0
```

`tgenabled = 'O'` means the trigger is enabled in normal ("origin") mode. Foreign keys are
implemented with internal triggers, and `NOT tgisinternal` hides them. The built-in
`suppress_redundant_updates_trigger()` is worth knowing: it makes no-op updates report
`UPDATE 0` and avoids writing a new row version for them (name it so it runs last).

:::tip Good and bad trigger jobs
Good: `updated_at`, audit logs, enforcing invariants that constraints cannot express,
maintaining derived data inside the database. Bad: sending emails, calling HTTP APIs or other
slow side effects (they run inside the transaction and cannot be rolled back; use an outbox table
and a worker instead, Volume 4, Chapter 13), and complex business workflows that belong in
application code.
:::

## Constraint triggers and event triggers (briefly)

**Constraint triggers** (`CREATE CONSTRAINT TRIGGER … DEFERRABLE INITIALLY DEFERRED`) are `AFTER`
row triggers that can be postponed until `COMMIT`. They suit rules that are only true at the end
of a transaction, such as "every order must have at least one item": you insert the order and
its items, and the check runs once at commit.

**Event triggers** fire on schema changes instead of data changes: `ddl_command_start`,
`ddl_command_end`, `sql_drop`, `table_rewrite` and (PostgreSQL 17+) `login`. They are used to log
DDL, block dangerous commands in production or keep extensions' metadata in sync. Creating them
requires superuser rights.

```sql
CREATE FUNCTION log_ddl() RETURNS event_trigger
LANGUAGE plpgsql AS $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT * FROM pg_event_trigger_ddl_commands() LOOP
    RAISE NOTICE 'DDL: % on %', r.command_tag, r.object_identity;
  END LOOP;
END;
$$;

CREATE EVENT TRIGGER ddl_logger ON ddl_command_end EXECUTE FUNCTION log_ddl();

CREATE TABLE coupons (code text PRIMARY KEY);
ALTER TABLE coupons ADD COLUMN percent int;
```

```text
NOTICE:  DDL: CREATE TABLE on public.coupons
NOTICE:  DDL: CREATE INDEX on public.coupons_pkey
CREATE TABLE

NOTICE:  DDL: ALTER TABLE on public.coupons
ALTER TABLE
```

## Practice

:::question Q1. What is the difference between a BEFORE and an AFTER row trigger?
**Answer:** A `BEFORE` trigger runs before the row is written, can modify `NEW` (changing what is
stored) or return `NULL` to skip the row, and runs before constraints are checked. An `AFTER`
trigger runs once the row has been written and constraints passed; its return value is ignored,
so it is used for side effects such as audit logs and summaries.
:::

:::question Q2. An INSERT reports `INSERT 0 0` with no error, and the row is missing. What is the most likely cause?
**Answer:** A `BEFORE INSERT … FOR EACH ROW` trigger returned `NULL` (often by forgetting
`RETURN NEW`), which silently skips the row.
:::

:::question Q3. Given `CREATE TRIGGER x BEFORE UPDATE OF price ON products …`, does `UPDATE products SET stock = 5 WHERE id = 1` fire it?
**Answer:** No. `UPDATE OF price` fires only when `price` appears in the `SET` list. (It does fire
for `SET price = price`, even though the value did not change; add a `WHEN (OLD.price IS DISTINCT
FROM NEW.price)` clause to skip that.)
:::

:::question Q4. Why do audit logs usually use AFTER triggers in the same transaction?
**Answer:** `AFTER` triggers run only for changes that really happened and passed constraints, and
because they run in the same transaction, a rollback removes the audit rows together with the
data change. The log can never disagree with the data.
:::

:::question Q5. What does this return?
```pgsql
CREATE TABLE t (v text);
-- triggers z_last and a_first both run: NEW.v := NEW.v || TG_NAME || ';'
INSERT INTO t VALUES ('');
SELECT v FROM t;
```

**Answer:** `a_first;z_last;`. Triggers for the same event and timing run in alphabetical order
of their names, and each `BEFORE` trigger receives the row as modified by the previous one.
:::

:::question Q6. When would you use a statement-level trigger with transition tables instead of a row-level trigger?
**Answer:** When statements change many rows at once (bulk updates, imports). The statement-level
trigger runs once and processes all old and new rows with a single set-based query, instead of
running the function once per row.
:::

:::question Q7. Why is sending an email from a trigger a bad idea?
**Answer:** The trigger runs inside the transaction. If the transaction later rolls back, the email
was still sent; if the mail server is slow, every insert waits and holds locks. Write a row to an
outbox table instead and let a background worker send it after commit.
:::

:::question Q8. Does `TRUNCATE orders` fire a `DELETE` trigger on `orders`?
**Answer:** No. `TRUNCATE` does not process rows one by one, so row-level `DELETE` triggers do not
fire. You can attach a separate statement-level `TRUNCATE` trigger if you need to react to it.
:::

:::exercise Stop price changes on discontinued products
The catalogue team marks products as discontinued by setting their stock to 0. They want a rule:
the price of a product with zero stock cannot be changed (it confuses old invoices and price
history). Write a trigger that enforces it, and show that changing Desk Lamp's price (product 18,
stock 0) fails while changing the mouse's price (product 6) works.

**Solution**

```sql
-- expect: error
CREATE FUNCTION freeze_price_when_out_of_stock() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.stock = 0 THEN
    RAISE EXCEPTION 'price of "%" is frozen: product is out of stock', OLD.name
      USING HINT = 'Restock the product before changing its price.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER products_freeze_price
  BEFORE UPDATE OF price ON products
  FOR EACH ROW
  WHEN (OLD.price IS DISTINCT FROM NEW.price)
  EXECUTE FUNCTION freeze_price_when_out_of_stock();

UPDATE products SET price = 29.99 WHERE id = 18;
UPDATE products SET price = 22.00 WHERE id = 6;
SELECT id, name, price FROM products WHERE id IN (6, 18) ORDER BY id;
```

```text
ERROR:  price of "Desk Lamp" is frozen: product is out of stock
HINT:  Restock the product before changing its price.

UPDATE 1

 id |      name      | price
----+----------------+-------
  6 | Wireless Mouse | 22.00
 18 | Desk Lamp      | 34.99
(2 rows)
```

A CHECK constraint cannot do this, because it sees only the new row, not the old values. The
`WHEN` clause keeps the function from running for updates that don't change the price.
:::

:::exercise Keep an order count on customers
The account page shows "You have placed N orders". Add `order_count` to `customers`, backfill it,
and keep it correct with a trigger on `orders` for inserts and deletes. Prove it with one new
order for Julia Rossi (customer 10) and by deleting order 5.

**Solution**

```sql
ALTER TABLE customers ADD COLUMN order_count int NOT NULL DEFAULT 0;
UPDATE customers c
SET order_count = (SELECT count(*) FROM orders o WHERE o.customer_id = c.id);

CREATE FUNCTION maintain_order_count() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE customers SET order_count = order_count + 1 WHERE id = NEW.customer_id;
  ELSE
    UPDATE customers SET order_count = order_count - 1 WHERE id = OLD.customer_id;
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER orders_count
  AFTER INSERT OR DELETE ON orders
  FOR EACH ROW EXECUTE FUNCTION maintain_order_count();

INSERT INTO orders (customer_id, status, ordered_at) VALUES (10, 'pending', '2025-12-02');
DELETE FROM orders WHERE id = 5;                       -- Diana Lopez's cancelled order

SELECT id, name, order_count FROM customers WHERE id IN (4, 10) ORDER BY id;
```

```text
 id |    name     | order_count
----+-------------+-------------
  4 | Diana Lopez |           2
 10 | Julia Rossi |           1
(2 rows)
```

The backfill handles existing data; the trigger handles every future change from any client. A
complete version would also handle `UPDATE OF customer_id` (moving an order to another customer)
the same way the review example did.
:::

:::exercise Soft delete with an archive table
Chapter 8 suggested archiving deleted rows instead of soft-deleting them. Implement it for
reviews: a `reviews_deleted` table with the same columns plus `deleted_at`, and a trigger that
copies every deleted review into it. Delete all reviews of product 1 and show what was archived.

**Solution**

```sql
CREATE TABLE reviews_deleted (LIKE reviews, deleted_at timestamptz NOT NULL DEFAULT now());

CREATE FUNCTION archive_review() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO reviews_deleted SELECT OLD.*;    -- deleted_at gets its default
  RETURN OLD;                                  -- BEFORE DELETE: return OLD to proceed
END;
$$;

CREATE TRIGGER reviews_archive
  BEFORE DELETE ON reviews
  FOR EACH ROW EXECUTE FUNCTION archive_review();

DELETE FROM reviews WHERE product_id = 1;
SELECT id, product_id, rating, comment FROM reviews_deleted ORDER BY id;
SELECT count(*) AS live_reviews_for_product_1 FROM reviews WHERE product_id = 1;
```

```text
 id | product_id | rating |       comment
----+------------+--------+----------------------
  1 |          1 |      5 | Fast and light.
 18 |          1 |      4 | Pricey but worth it.
(2 rows)

 live_reviews_for_product_1
----------------------------
                          0
(1 row)
```

`SELECT OLD.*` expands the deleted row into the archive's first columns, and `deleted_at` is
filled by its default. Live queries on `reviews` stay simple, and nothing is lost. An `AFTER
DELETE` trigger would work too; `BEFORE` lets you veto the delete if you ever need to.
:::

:::remember
- A trigger = a function `RETURNS trigger` + `CREATE TRIGGER` saying when it fires.
- `BEFORE` row triggers can change `NEW` or skip the row with `RETURN NULL`; `AFTER` triggers are
  for side effects; `INSTEAD OF` makes join views writable.
- Use `UPDATE OF col` and `WHEN (OLD.x IS DISTINCT FROM NEW.x)` so triggers fire only when needed.
- The classic four: `updated_at`, audit log (`to_jsonb(OLD/NEW)`), validation of transitions, and
  summary columns (store sums, not averages).
- Statement-level triggers with transition tables handle bulk changes in one set-based query.
- Same-event triggers run in alphabetical name order; guard recursion with `pg_trigger_depth()`
  or better design.
- Triggers are invisible, per-row and run inside the transaction: never call slow external
  services from them, and keep a query that verifies derived data.
:::
