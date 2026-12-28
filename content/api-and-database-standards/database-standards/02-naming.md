# Naming

:::goals
- Give tables, columns, indexes and rules clear names
- Know the traps with upper case and reserved words
- Check names automatically
:::

## Names are for people

:::eli10 Labels on the boxes
Moving house: on one box it says "Kitchen, plates", on another one "Stuff 2". Which one do you open when you are hungry? The computer does not care about names. You and your colleagues read them ten times a day.
:::

There is no law, but these rules are widely used:

| Thing | Rule | Example |
|---|---|---|
| Everything | lower case with `_` | `order_items` |
| Tables | plural | `customers` |
| Columns | singular | `email` |
| Primary key | `id` | `customers.id` |
| Foreign key | singular of the table + `_id` | `customer_id` |
| Linking tables | both names, or better a real word | `enrolments` instead of `students_courses` |
| Yes/no | `is_`, `has_` | `is_active` |
| Moment | `_at` | `created_at`, `paid_at` |
| Day | `_on` or `_date` | `born_on` |
| Amount | with unit | `weight_grams`, `price_cents` |

Singular or plural for tables? Both are common. Decide once.

## Upper case is a trap

PostgreSQL turns names without quotes into lower case:

```sql
-- db: empty
-- expect: error
CREATE TABLE "Customers" (id int);
CREATE TABLE Orders (id int);
SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1;
SELECT * FROM Customers;
```

```text
 table_name
------------
 Customers
 orders
(2 rows)

ERROR:  relation "customers" does not exist
```

`"Customers"` now needs quotes for ever. MySQL depends on the operating system: on Linux, table names are case-sensitive, on macOS they are not. With lower case, all this is no problem.

## Reserved words

`user`, `order`, `group`, `table`, `check`, `end` are SQL words. A table `order` always needs quotes; a table `orders` does not. In PostgreSQL, `SELECT * FROM user` even works, but shows something completely different: the name of the logged-in user.

```sql
SELECT word FROM pg_get_keywords()
WHERE catcode = 'R' AND word IN ('user', 'users', 'order', 'orders', 'group', 'limit', 'name', 'status')
ORDER BY word;
```

```text
 word
-------
 group
 limit
 order
 user
(4 rows)
```

## No abbreviations, no types

- `quantity` instead of `qty`, `description` instead of `descr`.
- Not `tbl_customers` and not `str_name`. The database already knows that it is a table.
- Not `customers.customer_name`: `customers.name` is enough. The exception is `id`: some teams write `customer_id` in all tables, so that joins look the same. That is fine as well.
- No numbers: `phone1`, `phone2`, `phone3` is not a naming problem but a missing table (chapter 6).

## Names for rules and indexes

If you do not give names, the database invents some. They appear in error messages, and you need them for changing things. A fixed pattern helps:

| Kind | Pattern | Example |
|---|---|---|
| Primary key | `<table>_pkey` | `orders_pkey` |
| Unique | `<table>_<columns>_key` | `customers_email_key` |
| Foreign key | `<table>_<column>_fkey` | `orders_customer_id_fkey` |
| Check | `<table>_<meaning>_check` | `orders_total_positive_check` |
| Index | `<table>_<columns>_idx` | `orders_customer_id_created_at_idx` |

```sql
-- db: empty
CREATE TABLE customers (id int PRIMARY KEY, email text UNIQUE);
CREATE TABLE orders (
  id int PRIMARY KEY,
  customer_id int NOT NULL REFERENCES customers (id),
  total int NOT NULL,
  CONSTRAINT orders_total_positive_check CHECK (total > 0)
);
SELECT conname FROM pg_constraint 
WHERE connamespace = 'public'::regnamespace AND contype <> 'n' ORDER BY conname;
```

```text
           conname
-----------------------------
 customers_email_key
 customers_pkey
 orders_customer_id_fkey
 orders_pkey
 orders_total_positive_check
(5 rows)
```

This is the pattern that PostgreSQL uses itself. An app can recognise the name and show a friendly message: `customers_email_key` → "This e-mail is already registered."

Names may have up to 63 characters in PostgreSQL. Longer ones are cut off silently.

## Explain in the database

```sql
-- db: empty
CREATE TABLE subscriptions (id int, status text, renews_on date);
COMMENT ON TABLE subscriptions IS 'One row per customer and plan. Old ones stay.';
COMMENT ON COLUMN subscriptions.renews_on IS 'NULL = cancelled, runs until ends_on';
SELECT a.attname, col_description(a.attrelid, a.attnum)
FROM pg_attribute a WHERE a.attrelid = 'subscriptions'::regclass AND a.attname = 'renews_on';
```

```text
  attname  |           col_description
-----------+--------------------------------------
 renews_on | NULL = cancelled, runs until ends_on
(1 row)
```

Comments are visible in many tools. Write down what cannot be seen from the name: units, special values, reasons.

## Check it automatically

```sql
SELECT table_name || '.' || column_name AS suspicious
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (column_name !~ '^[a-z][a-z0-9_]*$'
       OR (data_type LIKE 'timestamp%' AND column_name !~ '_at$')
       OR (data_type = 'boolean' AND column_name !~ '^(is|has|can)_'));
```

```text
 suspicious
------------
(0 rows)
```

Zero rows: our example shop keeps to the rules. Run such a query in CI after the migrations. Finished linters such as *Squawk* and *SQLFluff* do more.

## Renaming

A bad name in production is expensive to change, because old and new app versions run at the same time. So think for five minutes before you create a table. If you do have to rename: add a new column, write both, move, remove (chapter 12). Or keep the column and put a view with better names in front of it.

## Practice

:::question Q1. Why lower case with underscores?
**Answer:** Without quotes, PostgreSQL turns everything into lower case, and other databases behave differently again. In lower case, the names work everywhere without quotes.
:::

:::question Q2. What is a foreign key to customers called?
**Answer:** `customer_id`: singular of the table plus `_id`.
:::

:::question Q3. What is the problem with a table called user?
**Answer:** It is a reserved word. It always needs quotes, and without them you get the name of the logged-in database user in PostgreSQL.
:::

:::question Q4. Why give names to constraints?
**Answer:** They appear in errors and are needed in migrations. With a pattern, the app can translate them into friendly messages.
:::

:::question Q5. What does created_at tell you that date does not?
**Answer:** What happened (created) and that it is a moment, not a day.
:::

:::exercise Rename
`TBL_USR(UsrID, nm, bday, flag, dt, amt)`: write a better version.

**Solution**

```sql norun
CREATE TABLE users (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name         text NOT NULL,
  born_on      date,
  is_active    boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  credit_cents bigint NOT NULL DEFAULT 0
);
```

You had to guess what `flag`, `dt` and `amt` mean. That is exactly the problem.
:::

:::exercise Missing index names
Write a query that lists all indexes whose name does not begin with the name of their table.

**Solution**

```sql
SELECT tablename, indexname FROM pg_indexes
WHERE schemaname = 'public' AND indexname NOT LIKE tablename || '\_%';
```

```text
 tablename | indexname
-----------+-----------
(0 rows)
```

Nothing found: all are fine here.
:::

:::remember
- Lower case, underscores, whole words.
- Tables plural, foreign keys `<thing>_id`, moments `_at`, amounts with a unit.
- Avoid reserved words.
- Name rules and indexes by a pattern.
- Comments for everything that the name does not say.
:::
