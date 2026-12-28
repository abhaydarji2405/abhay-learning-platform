# Standard Columns and Patterns

:::goals
- Use a proven template for new tables
- Record who changed what and when
- Decide between deleting and marking as deleted
- Keep the data of many customers apart
- Know patterns for status, history, settings and queues
:::

## The template

:::eli10 The first page of every notebook
On the first page of every school notebook: name, class, subject, year. You do not think about it again each time. Good tables also have such a first page.
:::

```sql
-- db: empty
CREATE FUNCTION set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END $$;

CREATE TABLE projects (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  public_id  uuid NOT NULL DEFAULT uuidv7() UNIQUE,
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  version    int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by bigint
);
CREATE TRIGGER projects_set_updated_at BEFORE UPDATE ON projects
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

INSERT INTO projects (name) VALUES ('Garden');
UPDATE projects SET name = 'Big garden' WHERE id = 1;
SELECT name, updated_at > created_at AS changed_later FROM projects;
```

```text
    name    | changed_later
------------+---------------
 Big garden | t
(1 row)
```

- `created_at` and `updated_at` almost always pay off: for support, for "only what is new since yesterday", for searching errors.
- The trigger also works if somebody changes data by hand.
- `public_id` for the outside, `id` for joins inside.
- `version` for optimistic locking, only where people edit.

Not every table needs everything. A linking table needs neither `id` nor `version`.

## Really delete?

**Hard delete**: the row is gone. **Soft delete**: the row gets `deleted_at`.

```sql
-- db: empty
CREATE TABLE notes (id int PRIMARY KEY, owner_id int NOT NULL, slug text NOT NULL, deleted_at timestamptz);
CREATE UNIQUE INDEX notes_slug_key ON notes (owner_id, slug) WHERE deleted_at IS NULL;
CREATE VIEW active_notes AS SELECT * FROM notes WHERE deleted_at IS NULL;

INSERT INTO notes VALUES (1, 7, 'todo'), (2, 7, 'ideas');
UPDATE notes SET deleted_at = now() WHERE id = 1;
INSERT INTO notes VALUES (3, 7, 'todo');                 -- the name is free again
SELECT id, slug FROM active_notes ORDER BY id;
```

```text
 id | slug
----+-------
  2 | ideas
  3 | todo
(2 rows)
```

| Good for | Bad |
|---|---|
| a "waste-paper basket" with undo | every query needs `deleted_at IS NULL`; one is forgotten |
| things that others refer to | tables grow for ever |
| | personal data must really be deleted by law |

The middle way: soft delete for 30 days, then a job deletes it really. Or move it to an **archive table**. Do not make soft delete the default for everything.

## Who changed what?

An **audit log** answers "Who set the price to 0?"

```sql
CREATE TABLE audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  table_name text NOT NULL, row_id bigint NOT NULL, action text NOT NULL,
  changed jsonb NOT NULL, actor text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO audit_log (table_name, row_id, action, changed, actor)
  SELECT TG_TABLE_NAME, NEW.id, TG_OP,
         jsonb_object_agg(n.key, jsonb_build_array(o.value, n.value)),
         coalesce(current_setting('app.actor', true), 'unknown')
  FROM jsonb_each(to_jsonb(NEW)) n JOIN jsonb_each(to_jsonb(OLD)) o USING (key)
  WHERE n.value IS DISTINCT FROM o.value
  HAVING count(*) > 0;
  RETURN NEW;
END $$;
CREATE TRIGGER products_audit AFTER UPDATE ON products FOR EACH ROW EXECUTE FUNCTION audit();

BEGIN;
SET LOCAL app.actor = 'ana';
UPDATE products SET price = 0, stock = 5 WHERE id = 1;
COMMIT;
SELECT table_name, row_id, actor, changed FROM audit_log;
```

```text
 table_name | row_id | actor |                   changed
------------+--------+-------+----------------------------------------------
 products   |      1 | ana   | {"price": [1499.00, 0.00], "stock": [12, 5]}
(1 row)
```

The app sets `app.actor` at the start of each transaction. The log contains only the changed fields, with old and new values. Nobody except the owner may change or delete in it.

## Status as a machine

An order goes through `new → paid → shipped → delivered`. Write down the allowed steps, and put the current step into the condition:

```mermaid
stateDiagram-v2
  [*] --> new
  new --> paid
  new --> cancelled
  paid --> shipped
  paid --> refunded
  shipped --> delivered
```

```sql
UPDATE orders SET status = 'shipped', shipped_at = now()
WHERE id = 12 AND status = 'paid'
RETURNING id, status;
```

```text
 id | status
----+--------
(0 rows)
```

If no row comes back, the order was not in the state `paid`. Additional tip: a table `order_status_changes (order_id, status, at, actor)` keeps the whole way.

## Several customers in one database

SaaS programs serve many companies (**tenants**). Three ways:

| | Separation | Effort | Good for |
|---|---|---|---|
| Column `tenant_id` | in the program | small | thousands of small customers |
| Own schema for each | medium | medium | up to some hundred |
| Own database for each | strong | large | few big customers, strict rules |

With the first way: `tenant_id` in **every** table and first in **every** index. And a safety net in the database, *row-level security*:

```sql
-- db: empty
CREATE TABLE tasks (tenant_id int NOT NULL, id int, title text, PRIMARY KEY (tenant_id, id));
INSERT INTO tasks VALUES (1, 1, 'Water the flowers'), (2, 1, 'Secret of company 2');
ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
CREATE POLICY tasks_tenant ON tasks USING (tenant_id = current_setting('app.tenant')::int);
CREATE ROLE app; GRANT SELECT ON tasks TO app;

SET ROLE app;
SET app.tenant = '1';
SELECT * FROM tasks;                       -- the WHERE was forgotten
```

```text
 tenant_id | id |       title
-----------+----+-------------------
         1 |  1 | Water the flowers
(1 row)
```

The database adds the condition by itself. Even a forgotten `WHERE` shows no foreign data.

## Other proven patterns

- **Settings**: `user_settings (user_id, key, value jsonb, PRIMARY KEY (user_id, key))`, or one `jsonb` column with defaults in the code.
- **Translations**: `product_translations (product_id, language, name, description, PRIMARY KEY (product_id, language))`.
- **Tags**: `tags (id, name UNIQUE)` + `product_tags`. For simple cases `text[]` with a GIN index.
- **Files**: only the key, size, type and checksum in the database; the bytes in the object store.
- **Queue**: `jobs` with `run_at`, `attempts`, `locked_until`, and `SKIP LOCKED`.
- **Outbox**: messages in the same transaction as the change.
- **Time ranges**: `valid_from`, `valid_until` for prices and contracts, with `EXCLUDE` against overlaps.

## Patterns to avoid

- **EAV** (*entity, attribute, value*: a table with "name" and "value" for everything): no types, no rules, ten joins for one row. Use `jsonb`.
- One giant table with 200 columns, most of them empty.
- A table for each month or customer (`orders_2026_05`). Use partitions.
- Comma lists, numbered columns, `-1` or `1900-01-01` as "unknown".

## Practice

:::question Q1. Which columns do almost all tables get?
**Answer:** `id`, `created_at`, `updated_at`. In addition, depending on the case, `public_id`, `version`, `created_by`.
:::

:::question Q2. What is the danger of soft delete?
**Answer:** Every query must leave out the deleted rows. One forgotten condition shows deleted things. In addition, tables grow, and data protection demands real deletion.
:::

:::question Q3. How can a name be used again after a soft delete?
**Answer:** With a partial unique index: `WHERE deleted_at IS NULL`.
:::

:::question Q4. What does row-level security do?
**Answer:** The database adds a condition to every query of a role. So a forgotten `WHERE tenant_id = …` does not show foreign rows.
:::

:::question Q5. Why is EAV a bad idea?
**Answer:** The database can no longer check types, required fields and references, and even simple queries need many joins.
:::

:::exercise Price history
Prices are to apply from–to, without overlaps, and you want to know the price on a certain day. Write table and query.

**Solution**

```sql
-- db: empty
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE TABLE prices (
  product_id int NOT NULL, cents int NOT NULL CHECK (cents >= 0), valid daterange NOT NULL,
  EXCLUDE USING gist (product_id WITH =, valid WITH &&)
);
INSERT INTO prices VALUES (1, 450, '[2026-01-01, 2026-06-01)'), (1, 490, '[2026-06-01,)');
SELECT d::date AS day, cents FROM unnest(ARRAY['2026-05-31', '2026-06-01']::date[]) d
JOIN prices ON product_id = 1 AND valid @> d::date;
```

```text
    day     | cents
------------+-------
 2026-05-31 |   450
 2026-06-01 |   490
(2 rows)
```
:::

:::exercise Choose for a doctor's software
500 practices, strict data protection, each practice has 5 to 50 users. Which kind of separation?

**Solution**

Possible: a shared database with `tenant_id`, row-level security and compound foreign keys, plus encryption of sensitive columns. If the law or contracts demand real separation, or practices want their own backups, then a database for each practice: 500 are possible with good automation for migrations. A clear rule: whoever says "we do not separate, but we will be careful" has already lost.
:::

:::remember
- Template: `id`, `created_at`, `updated_at` with a trigger.
- Soft delete only where undo is needed, with a partial index and a deadline.
- Audit log by trigger, status with allowed steps.
- `tenant_id` everywhere, first in each index, secured with RLS.
- No EAV, no comma lists, no magic values.
:::
