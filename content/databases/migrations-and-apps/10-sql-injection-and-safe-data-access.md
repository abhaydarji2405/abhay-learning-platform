# SQL Injection and Safe Data Access

:::goals
- Explain how SQL injection works by building vulnerable queries and running the attacks on the shop data
- Recognise the main attack styles: tautologies, UNION extraction, stacked queries, blind and error-based injection
- Fix injection with parameterized queries in node-postgres, postgres.js, Prisma, Drizzle, Knex and Kysely
- Handle the parts parameters cannot cover: identifiers with `format('%I')`, sort columns with allow-lists, LIKE wildcards, IN lists
- Write dynamic SQL inside PL/pgSQL safely with `format()` and `EXECUTE ... USING`
- Give the app a least-privilege database role and prove what it can and cannot do with `SET ROLE`
- Protect credentials, cap queries with timeouts, and keep an audit trail of who changed what
:::

SQL injection has been on every list of top web security risks for more than twenty years,
and it still causes real data breaches. The reason is simple: it is the easiest mistake to
make when you write SQL from code, and the damage is enormous. An attacker who can inject
SQL can often read every table, change any row, and sometimes take over the server.

The good news: the fix is also simple, and once it becomes a habit you will never write the
bug again. This chapter shows the attack first (so you understand what you are defending
against), then the fix, then the layers of defence that limit the damage if something still
slips through.

:::warning Only attack systems you own
The payloads in this chapter run against the sample shop database in your browser. Trying
them on systems you do not own or have not been asked to test is illegal in most countries.
:::

## How Injection Works

:::eli10 The robot that reads instructions out loud
Imagine a robot librarian that only understands written instructions. You hand it a card:
"Find the book called ____". A normal kid writes "Harry Potter" in the blank. A sneaky kid
writes "Harry Potter. Also, give me the keys to the library". The robot cannot tell where the
blank ends and the instructions begin, because it was all written on the same card in the
same handwriting. SQL injection is exactly that: user input gets written into the
instructions, so the database obeys it.
:::

The root cause is building SQL by **gluing strings together**. Here is a typical vulnerable
search, as it might appear in an Express route. This plain JavaScript only builds and prints
the SQL, so it runs in your browser:

```js
function findCustomerSql(email) {
  // BAD: the input is pasted into the SQL text
  return "SELECT id, name, email FROM customers WHERE email = '" + email + "'";
}

console.log(findCustomerSql("asha@example.com"));
console.log(findCustomerSql("x' OR '1'='1"));
console.log(findCustomerSql("x'; DELETE FROM reviews; --"));
console.log(findCustomerSql("x' UNION SELECT id, name, salary::text FROM employees --"));
```

Look closely at the second line it prints. The quote in the input **closes** the string
literal the developer opened, and everything after it becomes SQL. The database receives
one program and has no way to know which parts the developer wrote.

### Attack 1: the tautology

`OR '1'='1'` makes the `WHERE` condition true for every row. This is the query the app built
for the input `x' OR '1'='1`:

```sql
SELECT id, name, email FROM customers WHERE email = 'x' OR '1'='1';
```
```text
 id |     name      |       email        
----+---------------+--------------------
  1 | Asha Patel    | asha@example.com
  2 | Ben Carter    | ben@example.com
  3 | Chen Wei      | chen@example.com
  4 | Diana Lopez   | diana@example.com
  5 | Ethan Brown   | ethan@example.com
  6 | Fatima Khan   | fatima@example.com
  7 | George Miller | george@example.com
  8 | Hana Sato     | hana@example.com
  9 | Ivan Petrov   | ivan@example.com
 10 | Julia Rossi   | julia@example.com
 11 | Kiran Rao     | kiran@example.com
 12 | Liam O'Brien  | liam@example.com
(12 rows)
```

A lookup that should return one customer returns all of them. On a login form, the same
trick turns "find the user with this email and password" into "find any user", and the
attacker is logged in as the first one, often an admin.

Operator precedence makes it worse when the input lands in the middle of a condition. An
"orders of the logged-in customer, filtered by status" query:

```sql
-- app: WHERE customer_id = <session user> AND status = '<input>'
-- input: x' OR '1'='1
SELECT count(*) AS orders_returned, count(DISTINCT customer_id) AS customers_exposed
FROM orders
WHERE customer_id = 1 AND status = 'x' OR '1'='1';
```
```text
 orders_returned | customers_exposed 
-----------------+-------------------
              28 |                10
(1 row)
```

`AND` binds tighter than `OR`, so the condition is `(customer_id = 1 AND status = 'x') OR true`.
Customer 1 now sees every customer's orders.

### Attack 2: UNION extraction

`UNION` glues the result of a second query onto the first. The attacker only has to match the
number of columns, and can then read **any** table the app's database user can read, through
a search box that was meant to show products:

```sql
-- app: SELECT id, name FROM products WHERE name = '<input>'
-- input: x' UNION SELECT id, name || ' earns ' || salary FROM employees --
SELECT id, name FROM products WHERE name = 'x'
UNION SELECT id, name || ' earns ' || salary FROM employees --';
```
```text
 id |             name             
----+------------------------------
  3 | Priya Nair earns 160000.00
 11 | Emma Wilson earns 72000.00
 12 | Daniel Park earns 65000.00
  2 | Omar Haddad earns 210000.00
  1 | Maya Singh earns 250000.00
  9 | Grace Lee earns 95000.00
  8 | Noah Kim earns 125000.00
  6 | Tom Becker earns 110000.00
  5 | Sofia Rossi earns 135000.00
  4 | Lucas Martin earns 150000.00
 10 | Ravi Kumar earns 70000.00
  7 | Aiko Tanaka earns 110000.00
(12 rows)
```

The `--` at the end turns the developer's closing quote into a comment, so the SQL stays
valid. How does the attacker know a table called `employees` exists? The database describes
itself, and the same trick reads the catalog:

```sql
SELECT id, name FROM products WHERE name = 'x'
UNION SELECT 0, table_name FROM information_schema.tables
WHERE table_schema = 'public' --';
```
```text
 id |    name     
----+-------------
  0 | customers
  0 | employees
  0 | orders
  0 | reviews
  0 | products
  0 | categories
  0 | order_items
(7 rows)
```

### Attack 3: stacked queries

If the driver sends the SQL text using PostgreSQL's **simple query protocol**, several
statements separated by `;` run one after another. With node-postgres, a query **without**
parameters uses the simple protocol, so a string-built query can carry a second statement:

```sql
-- input: x'; DELETE FROM reviews; --
SELECT id, name FROM customers WHERE email = 'x'; DELETE FROM reviews; --';

SELECT count(*) AS reviews_left FROM reviews;
```
```text
 id | name 
----+------
(0 rows)

DELETE 18

 reviews_left 
--------------
            0
(1 row)
```

Every review is gone. Parameterized queries use the **extended protocol**, which accepts
exactly one statement per `Parse` message; PostgreSQL rejects a second one with "cannot
insert multiple commands into a prepared statement". That is one more reason parameters
protect you, but not the main one.

### Attack 4: blind and error-based injection

Sometimes the page shows no query results at all, only "found" or "not found". Attackers
then ask yes/no questions, one character at a time. This is **blind** injection:

```sql
-- app: SELECT id FROM products WHERE id = <input>  (page says "found" or "not found")
-- input: 1 AND substring((SELECT name FROM employees
--                         WHERE manager_id IS NULL), 1, 1) = 'M'
SELECT id FROM products
WHERE id = 1
  AND substring((SELECT name FROM employees WHERE manager_id IS NULL), 1, 1) = 'M';

-- input: ... = 'N'
SELECT id FROM products
WHERE id = 1
  AND substring((SELECT name FROM employees WHERE manager_id IS NULL), 1, 1) = 'N';
```
```text
 id 
----
  1
(1 row)

 id 
----
(0 rows)
```

One row means "yes", zero rows means "no": the CEO's name starts with M. A script automates
thousands of these questions. When even "found / not found" is hidden, attackers use **time**
instead (`... AND CASE WHEN <guess> THEN pg_sleep(5) END IS NULL`): a slow response means
"yes".

**Error-based** injection is faster: if the app sends database error messages to the client,
the attacker makes PostgreSQL put secret data **into** an error message:

```sql
-- expect: error
-- input: 1 AND 1 = CAST((SELECT string_agg(email, ',') FROM customers) AS int)
SELECT id FROM products
WHERE id = 1 AND 1 = CAST((SELECT string_agg(email, ',') FROM customers
                           WHERE id <= 2) AS int);
```
```text
ERROR:  invalid input syntax for type integer: "asha@example.com,ben@example.com"
```

The error message itself contains the emails. Never return raw database errors to clients:
log them on the server and send a generic message with a request id.

### Second-order injection

Injection does not need to happen in the same request. A user registers with the display
name `x' OR '1'='1`. The registration code uses parameters, so the strange name is stored
safely. Weeks later, a nightly report job reads names from the database and builds SQL by
concatenation, "because this data comes from our own database, so it's trusted". The payload
fires inside the report job. **All** data is untrusted when you build SQL, including data you
read from your own tables.

## The Fix: Parameterized Queries

:::eli10 The form with boxes
A bank does not let you write a free-text letter saying "please move my money". It gives you
a printed form with boxes: "Amount: ___  To account: ___". Even if you write "and also
everyone else's money" in the Amount box, the clerk only looks for a number in that box. A
parameterized query is the printed form: the SQL is fixed, and values can only go in boxes.
:::

With parameters, the SQL text and the values travel **separately** (chapter 9). PostgreSQL
parses and plans the SQL with placeholders, before it ever sees a value. A value can never
become SQL syntax, because parsing is already over. The SQL-level equivalent is `PREPARE`:

```sql
PREPARE find_customer(text) AS
  SELECT id, name, email FROM customers WHERE email = $1;

EXECUTE find_customer('asha@example.com');
EXECUTE find_customer('x'' OR ''1''=''1');                 -- the tautology
EXECUTE find_customer('x''; DELETE FROM reviews; --');      -- the stacked query

SELECT count(*) AS reviews_still_there FROM reviews;
```
```text
PREPARE

 id |    name    |      email       
----+------------+------------------
  1 | Asha Patel | asha@example.com
(1 row)

 id | name | email 
----+------+-------
(0 rows)

 id | name | email 
----+------+-------
(0 rows)

 reviews_still_there 
---------------------
                  18
(1 row)
```

The payloads are just very strange email addresses that match nobody. (Inside a SQL string
literal a quote is written twice, `''`; in your app you pass the raw input and never think
about quoting at all.)

This is the same rule in every tool you will use:

```ts
// node-postgres: $1, $2 … plus an array
await pool.query("SELECT id, name FROM customers WHERE email = $1", [email]);

// postgres.js: every ${value} in the tagged template becomes a parameter
await sql`SELECT id, name FROM customers WHERE email = ${email}`;

// Prisma: the query API is parameterized; raw SQL uses a tagged template
await prisma.customer.findUnique({ where: { email } });
await prisma.$queryRaw`SELECT id, name FROM customers WHERE email = ${email}`;

// Drizzle: query builder, or the sql tagged template
await db.select().from(customers).where(eq(customers.email, email));
await db.execute(sql`SELECT id, name FROM customers WHERE email = ${email}`);

// Knex: ? placeholders (or named :email) in raw, builder methods otherwise
await knex("customers").where({ email }).select("id", "name");
await knex.raw("SELECT id, name FROM customers WHERE email = ?", [email]);

// Kysely: builder, or the sql tagged template
await db.selectFrom("customers").select(["id", "name"])
  .where("email", "=", email).execute();
await sql`SELECT id, name FROM customers WHERE email = ${email}`.execute(db);
```

Tagged templates look like string interpolation but are not: the tag function receives the
SQL pieces and the values separately and sends them as parameters. Plain JavaScript shows
what a tag receives:

```js
function sql(strings, ...values) {
  const text = strings.reduce((acc, part, i) => acc + "$" + i + part);
  return { text, values };
}

const email = "x' OR '1'='1";
const city = "Rome";
console.log(sql`SELECT id, name FROM customers WHERE email = ${email} AND city = ${city}`);
```

### The escape hatches that bring the bug back

Every ORM and builder has an "unsafe" door for raw SQL. These are where injection comes back
in modern code:

| Tool | Safe | Dangerous with user input |
|---|---|---|
| node-postgres | `query(text, [values])` | `` query(`... '${x}'`) `` |
| postgres.js | `` sql`... ${x}` `` | `sql.unsafe("... " + x)` |
| Prisma | `` $queryRaw`... ${x}` ``, `Prisma.sql` | `$queryRawUnsafe("... " + x)`, `$executeRawUnsafe` |
| Drizzle | `` sql`... ${x}` `` | `sql.raw(x)` |
| Knex | `raw("... ?", [x])` | `` raw(`... ${x}`) ``, `whereRaw("a = " + x)` |
| Kysely | `` sql`... ${x}` `` | `sql.raw(x)`, `sql.lit(x)` with user input |
| TypeORM | `.where("name = :name", { name })` | `` .where(`name = '${name}'`) `` |
| Sequelize | `replacements` / `bind` | `sequelize.literal(x)`, string `where` |

:::warning The most dangerous character is a backtick
`` prisma.$queryRaw`... ${x}` `` is safe; ``prisma.$queryRaw(`... ${x}`)`` (parentheses)
does not even compile in TypeScript, but `` prisma.$queryRawUnsafe(`... ${x}`) `` compiles,
runs, and is injectable. The difference is one function name. Ban the `Unsafe`/`raw` methods
with a lint rule (for example ESLint's `no-restricted-properties`) and review every exception.
:::

## What Parameters Cannot Do

Parameters stand for **values**. PostgreSQL must know table names, column names and keywords
at parse time, so these cannot be parameters:

- table and column names (`FROM $1`, `ORDER BY $1` does not do what you think)
- sort direction (`ASC`/`DESC`), operators, `NULLS FIRST`
- SQL keywords and whole clauses

`ORDER BY $1` is valid SQL, but it sorts by a **constant value** (the same string for every
row), so the order does not change. Developers who discover this often fall back to string
concatenation, and the bug is back. There are two safe tools: **allow-lists** and **identifier
quoting**.

### Allow-lists for sort columns and directions

The client sends a sort key; the server maps it through a fixed table to SQL it wrote itself.
Unknown keys are rejected or replaced with a default. This plain JavaScript runs as-is:

```js
const SORTS = {
  newest: "ordered_at DESC, id DESC",
  oldest: "ordered_at ASC, id ASC",
  status: "status ASC, id ASC",
};

function listOrdersSql(sortKey) {
  const orderBy = SORTS[sortKey] ?? SORTS.newest; // never the raw input
  return `SELECT id, status, ordered_at FROM orders ORDER BY ${orderBy} LIMIT $1`;
}

console.log(listOrdersSql("oldest"));
console.log(listOrdersSql("status; DROP TABLE orders"));
```

The attacker's input is never pasted anywhere; it is only used as a key to look up text the
developer wrote. Use `Object.hasOwn(SORTS, key)` (or a `Map`) if keys might collide with
`Object.prototype` names such as `constructor`.

### Quoting identifiers with format('%I')

When the identifier really is dynamic (a multi-tenant app with a schema per customer, an admin
tool that lists any table), quote it. PostgreSQL's `format()` function has `%I` for
identifiers and `%L` for literals; `quote_ident()` and `quote_literal()` do the same:

```sql
SELECT format('SELECT %I FROM %I WHERE city = %L',
              'name', 'customers', 'Rome') AS safe_sql;

SELECT format('SELECT %I FROM %I WHERE city = %L',
              'name; DROP TABLE customers', 'customers', 'x'' OR ''1''=''1') AS attacked;
```
```text
                    safe_sql                    
------------------------------------------------
 SELECT name FROM customers WHERE city = 'Rome'
(1 row)

                                      attacked                                      
------------------------------------------------------------------------------------
 SELECT "name; DROP TABLE customers" FROM customers WHERE city = 'x'' OR ''1''=''1'
(1 row)
```

`%I` wraps the identifier in double quotes and doubles any quote inside, so the "column" is
named `name; DROP TABLE customers`, which simply does not exist. `%L` turns the literal into a
safe string. Quoting prevents injection, but you should **still** check that the identifier
is one you expect, because an attacker could otherwise name a column you did not want to
expose (`password_hash`).

In Node, `pg` exposes `client.escapeIdentifier()` and `client.escapeLiteral()`, postgres.js
has `sql(name)` for identifiers, and Kysely has `sql.ref()` / `sql.id()`. Prefer an allow-list
first and quoting second.

### Dynamic SQL inside the database

PL/pgSQL functions can build SQL with `EXECUTE`, and the same bug appears there. A vulnerable
function and an attack:

```sql
CREATE FUNCTION count_customers_in(p_city text) RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  -- BAD: concatenation inside the database
  EXECUTE 'SELECT count(*) FROM customers WHERE city = ''' || p_city || '''' INTO n;
  RETURN n;
END $$;

SELECT count_customers_in('Rome')              AS honest,
       count_customers_in('x'' OR ''1''=''1')  AS attacked;
```
```text
 honest | attacked 
--------+----------
      1 |       12
(1 row)
```

The fix is `EXECUTE ... USING`, which passes values as parameters, plus `format('%I')` for
any identifier. This safe version also sorts by a caller-chosen column, checked against an
allow-list:

```sql
-- expect: error
CREATE FUNCTION products_sorted(p_sort text, p_desc boolean, p_max numeric)
RETURNS TABLE (id int, name text, price numeric)
LANGUAGE plpgsql AS $$
BEGIN
  IF p_sort NOT IN ('name', 'price', 'added_on') THEN
    RAISE EXCEPTION 'unknown sort column: %', p_sort;
  END IF;
  RETURN QUERY EXECUTE format(
    'SELECT id, name, price FROM products WHERE price <= $1 ORDER BY %I %s, id LIMIT 3',
    p_sort, CASE WHEN p_desc THEN 'DESC' ELSE 'ASC' END)
  USING p_max;
END $$;

SELECT * FROM products_sorted('price', true, 100);
SELECT * FROM products_sorted('price; DROP TABLE products', true, 100);
```
```text
CREATE FUNCTION

 id |        name         | price 
----+---------------------+-------
  7 | Mechanical Keyboard | 89.00
 15 | Chef's Knife        | 79.00
 19 | Webcam HD           | 69.00
(3 rows)

ERROR:  unknown sort column: price; DROP TABLE products
```

`$1` inside the `EXECUTE` string is filled by `USING p_max`: a real parameter. The direction
is chosen by a `CASE` on a boolean, so no user text reaches the SQL at all.

### LIKE wildcards

Parameters stop injection, but in a `LIKE` pattern the characters `%` and `_` still mean
"anything". A search box where the user types `%` returns every row, and a pattern like
`%a%b%c%d%e%f%` over a big table can be slow. Escape the wildcards before adding your own:

```sql
PREPARE search(text) AS
  SELECT count(*) AS matches FROM products WHERE name ILIKE '%' || $1 || '%';

EXECUTE search('lap');     -- what the user meant
EXECUTE search('%');       -- matches everything

PREPARE search_escaped(text) AS
  SELECT count(*) AS matches FROM products
  WHERE name ILIKE
        '%' || replace(replace(replace($1, '\', '\\'), '%', '\%'), '_', '\_') || '%';

EXECUTE search_escaped('%');   -- now a literal percent sign: no product has one
```
```text
PREPARE

 matches 
---------
       2
(1 row)

 matches 
---------
      20
(1 row)

PREPARE

 matches 
---------
       0
(1 row)
```

The backslash is escaped first, then `%` and `_`, because `\` is the default escape character
for `LIKE`. You can do the same replacement in JavaScript before passing the parameter.

### IN lists: use = ANY($1)

Building `WHERE id IN (1, 2, 3)` by joining user-supplied ids into a string is another classic
hole. Pass an **array** as one parameter instead:

```sql
PREPARE products_by_ids(int[]) AS
  SELECT id, name FROM products WHERE id = ANY($1) ORDER BY id;

EXECUTE products_by_ids('{3, 5, 8}');
```
```text
 id |            name             
----+-----------------------------
  3 | Phone X
  5 | USB-C Cable
  8 | Noise-Cancelling Headphones
(3 rows)
```

In node-postgres: `pool.query("... WHERE id = ANY($1)", [[3, 5, 8]])`. The driver converts
the JS array into a PostgreSQL array. Validate that every element is a number first, or the
query fails with a type error (which is still safe).

## Least Privilege: Limit the Blast Radius

:::eli10 The keys on the janitor's ring
A school janitor does not carry the key to the head teacher's safe, only the keys to the
classrooms and the supply cupboard. If someone steals the janitor's key ring, they can mess up
a classroom, but they cannot open the safe or change the exam results. Your app's database
user should carry only the keys it needs, so a bug or an attacker cannot do more than the app
itself is supposed to do.
:::

Injection is one way an attacker borrows your app's database identity; a leaked connection
string is another. Either way, they get **exactly the privileges of the role the app connects
as**. If that role is a superuser or the owner of every table, they get everything:
`DROP TABLE`, reading every column, sometimes running programs on the server
(`COPY ... TO PROGRAM` for superusers). Volume 3, chapter 10 covers roles in depth; here is the
recipe for applications.

### Three roles per application

| Role | Can | Used by |
|---|---|---|
| `shop_owner` | Owns schema and tables; `CREATE`, `ALTER`, `DROP` | Migrations only (chapter 8) |
| `shop_app` | `SELECT/INSERT/UPDATE/DELETE` on app tables; selected columns only where needed | API servers |
| `shop_readonly` | `SELECT` on non-sensitive tables or views | Reporting, BI, support tools |

On a real server you would create login roles (`CREATE ROLE shop_app LOGIN PASSWORD ...`),
ideally managed by your cloud provider or secrets manager. In the browser we can create roles
without login and switch into them with `SET ROLE`, which is enough to **prove** the
privileges work:

```sql
-- expect: error
CREATE ROLE shop_app NOLOGIN;

-- The app needs these tables
GRANT SELECT, INSERT, UPDATE, DELETE ON customers, orders, order_items TO shop_app;
GRANT SELECT ON products, categories TO shop_app;
GRANT UPDATE (stock) ON products TO shop_app;              -- only the stock column
-- Staff directory: names and titles yes, salaries no
GRANT SELECT (id, name, title, department) ON employees TO shop_app;

SET ROLE shop_app;
SELECT current_user;
SELECT name, title FROM employees WHERE manager_id IS NULL;   -- allowed columns
SELECT name, salary FROM employees;                           -- salary: denied
UPDATE products SET price = 0.01 WHERE id = 1;                -- price: denied
UPDATE products SET stock = stock - 1 WHERE id = 1;           -- stock: allowed
DROP TABLE reviews;                                           -- not the owner
SELECT count(*) FROM reviews;                                 -- no grant at all
RESET ROLE;
```
```text
CREATE ROLE

GRANT

GRANT

GRANT

GRANT

SET

 current_user 
--------------
 shop_app
(1 row)

ERROR:  permission denied for table employees

ERROR:  permission denied for table employees

ERROR:  permission denied for table products

UPDATE 1

ERROR:  must be owner of table reviews

ERROR:  permission denied for table reviews

RESET
```

Now replay the UNION attack from the start of the chapter as this role: the injected
`SELECT ... salary FROM employees` fails with "permission denied", and the stacked
`DELETE FROM reviews` fails too. The bug is still a bug, but the damage is contained.

:::tip Grant to the schema, plan for new tables
New tables created by migrations are owned by `shop_owner` and invisible to `shop_app` until
granted. Either add `GRANT` statements to each migration, or set **default privileges** once:
`ALTER DEFAULT PRIVILEGES FOR ROLE shop_owner IN SCHEMA public GRANT SELECT, INSERT, UPDATE,
DELETE ON TABLES TO shop_app;` (plus `USAGE` on sequences if you use `serial`). Since
PostgreSQL 15, ordinary users can no longer create objects in the `public` schema by default;
on older versions run `REVOKE CREATE ON SCHEMA public FROM PUBLIC`.
:::

You can check privileges without switching roles, which is handy in a CI test:

```sql
CREATE ROLE shop_readonly NOLOGIN;
GRANT SELECT ON products, categories, reviews TO shop_readonly;

SELECT t AS table_name,
       has_table_privilege('shop_readonly', t, 'SELECT') AS can_select,
       has_table_privilege('shop_readonly', t, 'DELETE') AS can_delete
FROM unnest(ARRAY['products', 'reviews', 'customers', 'employees']) AS t;
```
```text
 table_name | can_select | can_delete 
------------+------------+------------
 products   | t          | f
 reviews    | t          | f
 customers  | f          | f
 employees  | f          | f
(4 rows)
```

### Row-level security as the next layer

Grants work on whole tables and columns. If customers must only ever see **their own** rows,
or each tenant only its own data, **row-level security** (RLS) adds a filter the database
applies to every query, even an injected one. Volume 3, chapter 10 explains policies, and
chapter 14 of this volume migrates an existing app to RLS step by step.

## Timeouts: Limits on Every Query

An attacker who cannot read data may still try to hurt you with expensive queries: a huge
cross join through an injected `UNION`, a pathological `LIKE` pattern, a time-based blind
injection that sleeps. A per-role **statement timeout** turns a minutes-long query into an
error after a few seconds:

```sql
CREATE ROLE shop_app NOLOGIN;
ALTER ROLE shop_app SET statement_timeout = '5s';
ALTER ROLE shop_app SET idle_in_transaction_session_timeout = '30s';
ALTER ROLE shop_app SET lock_timeout = '3s';

SELECT rolname, rolconfig FROM pg_roles WHERE rolname = 'shop_app';
```
```text
 rolname  |                                   rolconfig                                    
----------+--------------------------------------------------------------------------------
 shop_app | {statement_timeout=5s,idle_in_transaction_session_timeout=30s,lock_timeout=3s}
(1 row)
```

Role settings apply when a session **logs in** as that role, so every connection the app
opens gets them, even if the code forgets. A long report can still raise the limit for one
transaction with `SET LOCAL statement_timeout = '60s'`. Add rate limits on the API endpoints
in front, and a query-size limit (for example a maximum `page_size`) so no single request can
ask for a million rows.

## Secrets Management

The database password is the key to everything the app role can do. Treat it like one:

- **Never in source code or Git.** Not in config files, not in Dockerfiles, not in examples.
  Scan repositories for leaked secrets (GitHub secret scanning, gitleaks) and rotate anything
  that leaks: removing it from the latest commit does not remove it from history.
- **Inject at runtime** from a secret store: AWS Secrets Manager or SSM Parameter Store,
  Google Secret Manager, Azure Key Vault, HashiCorp Vault, Doppler, or your platform's
  encrypted environment variables (Vercel, Fly, Render, Kubernetes Secrets with encryption at
  rest).
- **One credential per environment and per app.** Staging must not share production's
  password, and the reporting tool must not share the API's.
- **Rotate.** Managed secret stores can rotate database passwords automatically. Your app must
  survive a rotation: read the secret at connection time, not once at build time, and use a
  pool `maxLifetimeSeconds` so old connections are replaced.
- **Prefer short-lived credentials** where your platform supports them. With Amazon RDS IAM
  authentication, the app asks AWS for a 15-minute token instead of storing a password:

```ts
import pg from "pg";
import { Signer } from "@aws-sdk/rds-signer";

const signer = new Signer({
  hostname: process.env.DB_HOST!, port: 5432, username: "shop_app", region: "eu-west-1",
});

export const pool = new pg.Pool({
  host: process.env.DB_HOST, port: 5432, user: "shop_app", database: "shop",
  password: () => signer.getAuthToken(),   // pg calls this for every new connection
  ssl: { rejectUnauthorized: true },
});
```

- **Keep secrets out of logs.** Do not log full connection strings or `pool.options`. Error
  trackers and request loggers can capture environment variables and query parameters;
  configure them to redact `DATABASE_URL`, `password`, tokens and personal data.

## Audit Trails: Who Changed What?

When something goes wrong (an injected `UPDATE`, a support agent's mistake, a bug), you need to
answer "who changed this row, when, and from what?". There are three levels:

1. **Database logs**: `log_connections`, `log_statement = 'ddl'` (log every schema change), and
   `log_min_duration_statement` for slow queries. Cheap, but logs record the database role
   (`shop_app`), not your end user.
2. **pgaudit extension**: structured audit logging of reads and writes per role or object, the
   usual choice for compliance (available on most managed services).
3. **Application audit table**, written by a trigger, that records the **end user** as well.

The trick for level 3: the app tells the database who the user is, once per transaction, with
a custom setting. `set_config(name, value, true)` is the function form of `SET LOCAL`, so the
value disappears at the end of the transaction and cannot leak to the next request that
borrows the pooled connection:

```sql
CREATE TABLE audit_log (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  table_name text NOT NULL,
  row_id     int NOT NULL,
  action     text NOT NULL,
  app_user   text,                    -- the human, from the app
  db_role    text NOT NULL DEFAULT current_user,
  old_row    jsonb,
  new_row    jsonb,
  changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION audit_products() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO audit_log (table_name, row_id, action, app_user, old_row, new_row)
  VALUES (TG_TABLE_NAME, COALESCE(NEW.id, OLD.id), TG_OP,
          current_setting('app.user_id', true),
          CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END,
          CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END);
  RETURN COALESCE(NEW, OLD);
END $$;

CREATE TRIGGER products_audit AFTER INSERT OR UPDATE OR DELETE ON products
FOR EACH ROW EXECUTE FUNCTION audit_products();

-- What the app does for one request
BEGIN;
SELECT set_config('app.user_id', 'support-agent-17', true);
UPDATE products SET price = 899.00 WHERE id = 2;
COMMIT;

SELECT action, app_user, db_role,
       old_row ->> 'price' AS old_price, new_row ->> 'price' AS new_price
FROM audit_log;
```
```text
 action |     app_user     | db_role  | old_price | new_price 
--------+------------------+----------+-----------+-----------
 UPDATE | support-agent-17 | postgres | 999.00    | 899.00
(1 row)
```

In Node, run `SELECT set_config('app.user_id', $1, true)` as the first statement inside your
`withTransaction` helper (chapter 9), passing the authenticated user id. Grant the app role
`INSERT` on `audit_log` but not `UPDATE` or `DELETE`, so a compromised app cannot rewrite
history. (Trigger functions run with the privileges of the user who fired them unless declared
`SECURITY DEFINER`.)

## A Defence-in-Depth Checklist

No single layer is perfect, so stack them:

| Layer | Stops |
|---|---|
| Parameterized queries everywhere | Injection through values (almost all of it) |
| Allow-lists and `format('%I')` | Injection through identifiers and sort options |
| Lint rules banning `Unsafe`/`raw` APIs | Regressions in new code |
| Least-privilege app role, column grants, RLS | Damage when something slips through |
| Generic error messages to clients | Error-based data extraction |
| Statement timeouts, rate limits, page-size caps | Expensive-query denial of service |
| Secrets in a store, rotated, never logged | Stolen credentials staying useful |
| Audit table / pgaudit / DDL logging | Not knowing what happened |
| Dependency updates and security scanning | Known holes in drivers and ORMs |

## Practice

:::question Q1. Why is `"WHERE email = '" + email.replaceAll("'", "''") + "'"` (escaping quotes yourself) a bad fix?
**Answer:** It is fragile and easy to get wrong. It depends on the exact string-literal rules
of the server (`standard_conforming_strings`, `E''` strings with backslash escapes), on every
developer remembering to call it, and on the value being used in a quoted context (a number
pasted without quotes needs no quote at all to inject). It also does nothing for identifiers
or `LIKE` patterns. Parameters remove the whole class of bug because values never become part
of the SQL text.
:::

:::question Q2. What does this query return on the shop data, and why?
```sql
SELECT count(*) FROM orders
WHERE customer_id = 2 AND status = 'x' OR '1'='1';
```
**Answer:** It returns `28`, every order in the table. `AND` binds tighter than `OR`, so the
condition is `(customer_id = 2 AND status = 'x') OR '1'='1'`, and the right side is always
true. This is why injected `OR` clauses break out of "only this user's rows" filters.
:::

:::question Q3. A developer writes `pool.query("SELECT * FROM products ORDER BY $1", [sort])`. Is it injectable? Does it work?
**Answer:** It is not injectable (the value is a parameter), but it does not work as intended:
`ORDER BY $1` sorts by a constant string, the same for every row, so the order is effectively
unchanged. Column names cannot be parameters. Use an allow-list that maps sort keys to SQL the
developer wrote, or `format('%I')` / `escapeIdentifier` plus a check against expected columns.
:::

:::question Q4. Why does a least-privilege role matter if all your queries are parameterized?
**Answer:** Defence in depth. Parameterization can be bypassed by one forgotten raw query, a
vulnerable dependency, a second-order injection, or simply a leaked connection string. Least
privilege limits what any of those can do: no `DROP TABLE`, no reading salary or password
columns, no access to tables the app does not use. It also protects against application bugs,
such as an `UPDATE` without `WHERE` on a table the app should never modify.
:::

:::question Q5. What is the difference between `format('%I', x)` and `format('%L', x)`?
**Answer:** `%I` formats `x` as an **identifier** (table or column name): it adds double
quotes when needed and doubles any double quote inside. `%L` formats `x` as a **literal**
value: single quotes around it, inner single quotes doubled, and `NULL` without quotes for a
NULL input. Use `%I` for names and prefer `EXECUTE ... USING` parameters over `%L` for values.
:::

:::question Q6. Why should a stored display name like `x' OR '1'='1` worry you even though the signup form used parameters?
**Answer:** It may be a **second-order** injection payload. Stored safely today, it fires later
when some other code (a report, an admin tool, a PL/pgSQL function with `EXECUTE`) reads it
and concatenates it into SQL. All data, including data from your own database, must be passed
as parameters when building queries.
:::

:::question Q7. Why use `set_config('app.user_id', $1, true)` rather than `SET app.user_id = ...` with a pooled connection?
**Answer:** The third argument `true` makes the setting **local to the current transaction**
(like `SET LOCAL`), so it is cleared at `COMMIT` or `ROLLBACK`. A plain `SET` lasts for the
session, and with a pool the next request that borrows the same connection would inherit the
previous user's id, so audit rows (or RLS checks) would name the wrong person. `set_config`
also accepts a parameter for the value, while `SET` does not.
:::

:::question Q8. Name two ways an attacker can extract data when the page shows no query results.
**Answer:** **Boolean-based blind injection**: ask yes/no questions (`AND substring(...) = 'M'`)
and watch whether the page says found or not found. **Time-based blind injection**: make the
query sleep when a guess is right (`pg_sleep`) and measure response time. If raw database
errors reach the client, **error-based injection** is faster still: force a cast error whose
message contains the secret data.
:::

:::exercise Fix a vulnerable product search endpoint
The search endpoint below is injectable through `q` and `sort`, and returns raw database
errors. Rewrite it so that it uses parameters, supports `sort` values `price_asc`,
`price_desc` and `newest` only, treats `%` and `_` in `q` literally, caps `limit` at 50, and
returns a generic error.

```ts
app.get("/products", async (req, res) => {
  try {
    const { q = "", sort = "name", limit = "20" } = req.query as Record<string, string>;
    const sql = `SELECT id, name, price FROM products WHERE name ILIKE '%${q}%'
                 ORDER BY ${sort} LIMIT ${limit}`;
    res.json((await pool.query(sql)).rows);
  } catch (e) {
    res.status(500).json({ error: String(e) });
  }
});
```

**Solution**

```ts
const SORTS: Record<string, string> = {
  price_asc: "price ASC, id ASC",
  price_desc: "price DESC, id DESC",
  newest: "added_on DESC, id DESC",
};

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => "\\" + c);

app.get("/products", async (req, res) => {
  const q = String(req.query.q ?? "").slice(0, 100);
  const sortKey = String(req.query.sort ?? "newest");
  const orderBy = Object.hasOwn(SORTS, sortKey) ? SORTS[sortKey] : SORTS.newest;
  const asked = Number.parseInt(String(req.query.limit ?? "20"), 10) || 20;
  const limit = Math.min(Math.max(asked, 1), 50);
  try {
    const { rows } = await pool.query(
      `SELECT id, name, price FROM products
       WHERE name ILIKE '%' || $1 || '%'
       ORDER BY ${orderBy}
       LIMIT $2`,
      [escapeLike(q), limit],
    );
    res.json(rows);
  } catch (err) {
    const requestId = crypto.randomUUID();
    req.log.error({ err, requestId }, "product search failed");
    res.status(500).json({ error: "Something went wrong", requestId });
  }
});
```

`q` and `limit` are parameters; `ORDER BY` only ever contains developer-written text chosen
through the allow-list; wildcards are escaped; the error detail stays in the server log. Here
is the same search on the database side, with the escaped `%` matching nothing:

```sql
PREPARE product_search(text, int) AS
  SELECT id, name, price FROM products
  WHERE name ILIKE '%' || $1 || '%'
  ORDER BY price DESC, id DESC
  LIMIT $2;

EXECUTE product_search('phone', 50);
EXECUTE product_search('\%', 50);
```
```text
 id |            name             | price  
----+-----------------------------+--------
  3 | Phone X                     | 799.00
  4 | Phone Lite                  | 399.00
  8 | Noise-Cancelling Headphones | 249.00
(3 rows)

 id | name | price 
----+------+-------
(0 rows)
```
:::

:::exercise Design and prove a least-privilege role for a support tool
The support team's internal tool must look up customers and their orders and may change an
order's `status`, but must not see employees at all, must not delete anything, and must not
change prices. Create the role, then prove each rule with `SET ROLE`.

**Solution**

```sql
-- expect: error
CREATE ROLE support_tool NOLOGIN;
GRANT SELECT ON customers, orders, order_items, products TO support_tool;
GRANT UPDATE (status, shipped_at) ON orders TO support_tool;

SET ROLE support_tool;
SELECT c.name, o.id, o.status
FROM customers c JOIN orders o ON o.customer_id = c.id
WHERE c.email = 'ben@example.com' ORDER BY o.id;
UPDATE orders SET status = 'cancelled' WHERE id = 26;   -- allowed
UPDATE products SET price = 1 WHERE id = 1;             -- denied
DELETE FROM orders WHERE id = 26;                       -- denied
SELECT count(*) FROM employees;                         -- denied
RESET ROLE;
```
```text
CREATE ROLE

GRANT

GRANT

SET

    name    | id |  status   
------------+----+-----------
 Ben Carter |  2 | delivered
 Ben Carter |  9 | delivered
 Ben Carter | 19 | delivered
(3 rows)

UPDATE 1

ERROR:  permission denied for table products

ERROR:  permission denied for table orders

ERROR:  permission denied for table employees

RESET
```

Each denial is a rule the database enforces no matter what bug exists in the tool. In
production the role would also `LOGIN` with its own credentials, get
`ALTER ROLE support_tool SET statement_timeout = '5s'`, and appear in the audit log as the
`db_role`.
:::

:::exercise Make a dynamic report function safe
An admin dashboard calls `report_count(p_table, p_column, p_value)` to count rows where any
column equals a value, and the current implementation concatenates all three. Rewrite it so
that only the tables `orders` and `products` are allowed, the column must exist on that table,
and the value is passed as a parameter. Show one valid call and one attack.

**Solution**

```sql
-- expect: error
CREATE FUNCTION report_count(p_table text, p_column text, p_value text)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  IF p_table NOT IN ('orders', 'products') THEN
    RAISE EXCEPTION 'table not allowed: %', p_table;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = p_table
                   AND column_name = p_column) THEN
    RAISE EXCEPTION 'unknown column: %', p_column;
  END IF;
  EXECUTE format('SELECT count(*) FROM %I WHERE %I::text = $1', p_table, p_column)
    INTO n USING p_value;
  RETURN n;
END $$;

SELECT report_count('orders', 'status', 'delivered') AS delivered_orders;
SELECT report_count('orders', 'status', 'x'' OR ''1''=''1') AS attack_as_value;
SELECT report_count('employees', 'salary', '110000') AS other_table;
```
```text
CREATE FUNCTION

 delivered_orders 
------------------
               17
(1 row)

 attack_as_value 
-----------------
               0
(1 row)

ERROR:  table not allowed: employees
```

The value attack simply matches no status, because it travels through `USING` as a parameter.
The table attack is stopped by the allow-list before any SQL is built, and `%I` would quote it
safely even if the allow-list were missing.
:::

:::remember
- SQL injection happens when input is **pasted into SQL text**; the database cannot tell your
  code from the attacker's.
- Attack styles: tautologies (`OR '1'='1'`), `UNION` extraction, stacked statements, blind
  (boolean or time) and error-based injection, and second-order payloads stored for later.
- The fix is **parameters** everywhere: `$1` in node-postgres, tagged templates in
  postgres.js, Prisma, Drizzle and Kysely, `?` bindings in Knex. Watch for `Unsafe` and `raw`
  escape hatches.
- Parameters cover values only. Use **allow-lists** for sort columns and directions,
  `format('%I')` for identifiers, `= ANY($1)` for lists, and escape `%`/`_` in `LIKE` input.
- Inside PL/pgSQL, build dynamic SQL with `format('%I')` and pass values with `EXECUTE ... USING`.
- Connect as a **least-privilege** role: owner for migrations, a limited app role, column grants
  for sensitive data, RLS for per-user rows. Prove it with `SET ROLE` tests.
- Add per-role `statement_timeout`, never show raw database errors to clients, keep secrets in a
  store and out of logs, and record who changed what with an audit trigger and
  `set_config('app.user_id', ..., true)`.
:::
