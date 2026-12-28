# Constraints: Rules in the Database

:::goals
- Protect data with NOT NULL, UNIQUE, CHECK and foreign keys
- Forbid overlaps with EXCLUDE
- Decide what belongs in the database and what in the app
- Add rules to big tables without stopping everything
:::

## The last guard

:::eli10 The height sign at the roller coaster
There is a guard at the entrance of the park, one at the queue, and a sign directly at the roller coaster: "You must be this tall". The guards could be asleep. The sign is always there, for everybody, no matter through which entrance they came.
:::

Apps change, several programs write to the same database, somebody corrects something by hand. The rules in the database apply to **all** of them. Data often live longer than the program: 20 years are not rare.

```mermaid
flowchart LR
  A["App"] --> D
  B["Admin with a script"] --> D
  C["Import at night"] --> D
  D{"Rules of the table"} -- fits --> E[("Data")]
  D -- does not fit --> F["Error"]
```

## The six rules

```sql
-- db: empty
CREATE TABLE products (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,                 -- 1. key
  sku         text NOT NULL UNIQUE,                                         -- 2. + 3.
  name        text NOT NULL,
  price       numeric(10, 2) NOT NULL,
  sale_price  numeric(10, 2),
  status      text NOT NULL DEFAULT 'draft',                                -- 4. default
  CONSTRAINT products_name_check    CHECK (length(trim(name)) > 0),         -- 5. check
  CONSTRAINT products_price_check   CHECK (price >= 0),
  CONSTRAINT products_sale_check    CHECK (sale_price < price),
  CONSTRAINT products_status_check  CHECK (status IN ('draft', 'active', 'archived'))
);                                                                          -- 6. foreign keys: chapter 4
INSERT INTO products (sku, name, price) VALUES ('T-1', 'Tea', 4.50) RETURNING id, status, sale_price;

DO $$ DECLARE v text; BEGIN
  FOREACH v IN ARRAY ARRAY['''T-1'', ''Cup'', 5, 4', '''T-2'', '' '', 5, 4', '''T-3'', ''Cup'', 5, 6', '''T-4'', ''Cup'', NULL, NULL'] LOOP
    BEGIN
      EXECUTE 'INSERT INTO products (sku, name, price, sale_price) VALUES (' || v || ')';
    EXCEPTION WHEN integrity_constraint_violation THEN RAISE NOTICE '% -> %', v, SQLERRM;
    END;
  END LOOP;
END $$;
```

```text
 id | status | sale_price
----+--------+------------
  1 | draft  |
(1 row)

NOTICE:  'T-1', 'Cup', 5, 4 -> duplicate key value violates unique constraint "products_sku_key"
NOTICE:  'T-2', ' ', 5, 4 -> new row for relation "products" violates check constraint "products_name_check"
NOTICE:  'T-3', 'Cup', 5, 6 -> new row for relation "products" violates check constraint "products_sale_check"
NOTICE:  'T-4', 'Cup', NULL, NULL -> null value in column "price" of relation "products" violates not-null constraint
DO
```

:::warning NULL slips through
`CHECK (sale_price < price)` is satisfied if `sale_price` is empty, because the comparison gives "unknown", and only "false" is refused. Here, that is right. Where it is not, add `NOT NULL`.
:::

**NOT NULL is the default.** Ask for each column: can this really be unknown? If not, write it. Every unnecessary `NULL` makes queries more complicated.

## UNIQUE with conditions

"Each customer has only **one** main address", "an e-mail only once among the active ones":

```sql
-- db: empty
CREATE TABLE addresses (id int, customer_id int NOT NULL, is_main boolean NOT NULL);
CREATE UNIQUE INDEX addresses_one_main_key ON addresses (customer_id) WHERE is_main;
INSERT INTO addresses VALUES (1, 7, true), (2, 7, false), (3, 7, false);
SELECT count(*) FROM addresses;
```

```text
 count
-------
     3
(1 row)
```

Several `false` are allowed, a second `true` is not.

Attention: in a `UNIQUE` column, several `NULL` are allowed, because unknown is not equal to unknown. If you do not want that: `UNIQUE NULLS NOT DISTINCT`.

## No overlaps

A room must not be booked twice at the same time. In the app, this is hard, because two requests may check at the same moment. In PostgreSQL, it is one rule:

```sql
-- db: empty
-- expect: error
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE TABLE bookings (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  room_id int NOT NULL,
  period tstzrange NOT NULL,
  CONSTRAINT bookings_no_overlap EXCLUDE USING gist (room_id WITH =, period WITH &&)
);
INSERT INTO bookings (room_id, period) VALUES
  (1, '[2026-05-01 10:00, 2026-05-01 11:00)'),
  (1, '[2026-05-01 11:00, 2026-05-01 12:00)');
INSERT INTO bookings (room_id, period) VALUES (1, '[2026-05-01 10:30, 2026-05-01 11:30)');
```

```text
ERROR:  conflicting key value violates exclusion constraint "bookings_no_overlap"
DETAIL:  Key (room_id, period)=(1, ["2026-05-01 10:30:00+00","2026-05-01 11:30:00+00")) conflicts with existing key (room_id, period)=(1, ["2026-05-01 10:00:00+00","2026-05-01 11:00:00+00")).
```

`[` means "with", `)` means "without". So one booking can end at 11:00 and the next one can start then. Since PostgreSQL 18, there is a shorter form for keys: `PRIMARY KEY (room_id, period WITHOUT OVERLAPS)`.

## Rules over several rows or tables

`CHECK` only sees its own row. "The sum of all bookings must not be below zero" cannot be written like this. Possibilities:

1. **Redesign**: keep a column `balance` with `CHECK (balance >= 0)` and change it in the same transaction.
2. **Lock**: `SELECT … FOR UPDATE` on the parent row, then check, then write.
3. **Trigger**: a function that runs with every change. Powerful, but invisible; use it sparingly.

## What belongs where?

| Rule | Database | App |
|---|---|---|
| must exist, unique, not negative | **yes** | also, for friendly messages |
| fixed values | yes | yes |
| "end after start" | yes | yes |
| password with 12 characters | no (only the hash is stored) | yes |
| "discount only for loyal customers on Tuesdays" | no, changes often | yes |
| is this mail address real? | no | yes, by sending a mail |

The app checks **early**, for good messages. The database checks **last**, for the truth. The app recognises the name of the constraint and translates it:

```python
MESSAGES = {
    "products_sku_key": ("sku_taken", "This article number is already used."),
    "products_sale_check": ("sale_too_high", "The sale price must be below the price."),
}

def friendly(constraint: str) -> tuple[str, str]:
    return MESSAGES.get(constraint, ("invalid", "The data breaks a rule."))

print(friendly("products_sku_key"), friendly("other"))
```

```text
('sku_taken', 'This article number is already used.') ('invalid', 'The data breaks a rule.')
```

## Adding rules later

For a big table, `ALTER TABLE … ADD CONSTRAINT` checks all rows and blocks everybody meanwhile. In two steps, this does not happen:

```sql
ALTER TABLE products ADD CONSTRAINT products_price_max_check CHECK (price < 100000) NOT VALID;
ALTER TABLE products VALIDATE CONSTRAINT products_price_max_check;
SELECT conname, convalidated FROM pg_constraint WHERE conname = 'products_price_max_check';
```

```text
         conname          | convalidated
--------------------------+--------------
 products_price_max_check | t
(1 row)
```

`NOT VALID`: applies at once to new rows, old ones are not checked yet. `VALIDATE` checks them later, without blocking writing. If old rows break the rule, find and repair them first.

## Practice

:::question Q1. Why rules in the database if the app already checks?
**Answer:** Other programs, scripts and people write too, and two requests can pass a check at the same moment. Only the database sees all changes.
:::

:::question Q2. Is CHECK (price > 0) satisfied for NULL?
**Answer:** Yes, because the result is unknown and not false. If the price must exist, you need `NOT NULL` in addition.
:::

:::question Q3. How do you allow only one main address for each customer?
**Answer:** With a partial unique index: `CREATE UNIQUE INDEX … ON addresses (customer_id) WHERE is_main`.
:::

:::question Q4. How do you prevent double bookings?
**Answer:** With `EXCLUDE USING gist (room_id WITH =, period WITH &&)`: the same room and overlapping periods are forbidden.
:::

:::question Q5. What does NOT VALID do?
**Answer:** The rule applies to new and changed rows at once. The existing ones are checked later with `VALIDATE CONSTRAINT`, without a long lock.
:::

:::exercise Write the rules
Table `coupons`: code (unique without regard to upper and lower case), percent (1 to 100), or a fixed amount, but not both, valid from–to, at most `max_uses` uses.

**Solution**

```sql
-- db: empty
CREATE TABLE coupons (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code text NOT NULL CHECK (code ~ '^[A-Z0-9]{4,20}$'),        -- only upper case: unique is easy
  percent int CHECK (percent BETWEEN 1 AND 100),
  amount_cents int CHECK (amount_cents > 0),
  valid_from timestamptz NOT NULL, valid_until timestamptz NOT NULL,
  max_uses int NOT NULL CHECK (max_uses > 0), uses int NOT NULL DEFAULT 0,
  UNIQUE (code),
  CHECK (num_nonnulls(percent, amount_cents) = 1),
  CHECK (valid_until > valid_from),
  CHECK (uses <= max_uses)
);
INSERT INTO coupons (code, percent, valid_from, valid_until, max_uses) VALUES ('SPRING26', 10, '2026-03-01', '2026-04-01', 1);
UPDATE coupons SET uses = uses + 1 WHERE code = 'SPRING26' AND uses < max_uses RETURNING uses;
UPDATE coupons SET uses = uses + 1 WHERE code = 'SPRING26' AND uses < max_uses RETURNING uses;
```

```text
 uses
------
    1
(1 row)

 uses
------
(0 rows)
```
:::

:::exercise Clean up first
You want `UNIQUE (email)` on a table that already contains duplicates. What are the steps?

**Solution**

1. Find them: `GROUP BY lower(email) HAVING count(*) > 1`. 2. Decide with the business: which account stays? 3. Move orders and so on to the remaining account. 4. Delete or rename the others. 5. `CREATE UNIQUE INDEX CONCURRENTLY`. 6. Find the reason in the app why there were duplicates; otherwise there will be errors from now on.
:::

:::remember
- The database is the last guard and applies to everybody.
- `NOT NULL` is the default; `CHECK` lets `NULL` pass.
- Partial unique indexes and `EXCLUDE` solve difficult rules without races.
- Names for rules, friendly messages in the app.
- Big tables: `NOT VALID`, then `VALIDATE`.
:::
