# Security, Roles and Row-Level Security

:::goals
- Create roles for people and applications, and organise them with group roles and membership
- Grant and revoke privileges on schemas, tables, columns, sequences and functions, including default privileges
- Design a least-privilege setup: an owner role for migrations, an app role for queries, a read-only role for reports
- Isolate tenants with row-level security policies (USING and WITH CHECK) and test them with SET ROLE
- Avoid the classic RLS traps: table owners, superusers, views, empty settings and connection pools
- Configure authentication with pg_hba.conf and SCRAM, require TLS, and choose an encryption-at-rest approach
- Use pgcrypto where it fits and audit who did what with pgaudit and logs
:::

## Roles: Users and Groups Are the Same Thing

:::eli10 Badges at a school
Everyone at a school wears a badge. A student badge opens the classroom and the library. A
teacher badge also opens the staff room. Some badges are not for a person at all: a "science
club" badge is something you add to other badges, so every club member can open the lab. In
PostgreSQL every badge is a **role**. A role that can log in is what you would call a user. A
role that others join is what you would call a group.
:::

PostgreSQL has one concept, the **role**. Attributes decide what it is:

| Attribute | Meaning |
|---|---|
| `LOGIN` | Can connect (a "user"). `CREATE USER` is `CREATE ROLE … LOGIN` |
| `SUPERUSER` | Bypasses every permission check. Only for administrators, never for apps |
| `CREATEDB`, `CREATEROLE` | Can create databases / roles |
| `REPLICATION` | Can start streaming replication |
| `BYPASSRLS` | Ignores row-level security policies |
| `INHERIT` (default) | Automatically uses the privileges of roles it is a member of |
| `CONNECTION LIMIT n`, `VALID UNTIL '…'` | Connection cap, password expiry |

Roles belong to the whole server (the **cluster**), not to one database. Privileges on
objects belong to each database.

```sql
-- expect: error
CREATE ROLE readonly NOLOGIN;                          -- a group
CREATE ROLE report_alice LOGIN PASSWORD 'change-me' IN ROLE readonly;  -- a user in it
GRANT USAGE ON SCHEMA public TO readonly;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO readonly;

SET ROLE report_alice;                                 -- act as her, for testing
SELECT current_user, session_user;
SELECT count(*) FROM orders;
DELETE FROM orders WHERE id = 1;
```

```text
SET

 current_user | session_user
--------------+--------------
 report_alice | postgres
(1 row)

 count
-------
    28
(1 row)

ERROR:  permission denied for table orders
```

`SET ROLE` switches the current role inside your session (your login, `session_user`, stays
the same). It is the best tool for testing permissions, and every example in this chapter uses
it. In the browser you are connected as the superuser `postgres`, so `RESET ROLE` takes you
back.

You can inspect roles and memberships in the catalogs (psql's `\du` shows the same thing):

```sql
CREATE ROLE readonly NOLOGIN;
CREATE ROLE report_alice LOGIN IN ROLE readonly;
SELECT r.rolname, r.rolcanlogin, r.rolsuper,
       array_agg(g.rolname) FILTER (WHERE g.rolname IS NOT NULL) AS member_of
FROM pg_roles r
LEFT JOIN pg_auth_members m ON m.member = r.oid
LEFT JOIN pg_roles g ON g.oid = m.roleid
WHERE r.rolname IN ('readonly', 'report_alice', 'postgres')
GROUP BY r.rolname, r.rolcanlogin, r.rolsuper
ORDER BY r.rolname;
```

```text
   rolname    | rolcanlogin | rolsuper | member_of
--------------+-------------+----------+------------
 postgres     | t           | t        |
 readonly     | f           | f        |
 report_alice | t           | f        | {readonly}
(3 rows)
```

:::concept Membership options in PostgreSQL 16+
Since PostgreSQL 16, each membership grant has three options: `ADMIN` (can grant the role to
others), `INHERIT` (privileges apply automatically) and `SET` (may `SET ROLE` to it). For
example `GRANT app_owner TO deployer WITH INHERIT FALSE, SET TRUE` lets the deploy user become
the owner role on purpose for migrations, without carrying owner powers in every session. Also
since 16, a `CREATEROLE` role can only manage roles it has `ADMIN` on, which makes delegated
user management much safer than before.
:::

### Predefined roles

PostgreSQL ships roles that bundle common powers, so you do not need superuser for them:

| Role | Grants |
|---|---|
| `pg_read_all_data`, `pg_write_all_data` (14+) | Read / write every table in every schema |
| `pg_monitor` | Read all statistics views and settings (for monitoring agents) |
| `pg_signal_backend` | Cancel or terminate other non-superuser sessions |
| `pg_maintain` (17+) | `VACUUM`, `ANALYZE`, `REINDEX`, `REFRESH MATERIALIZED VIEW`, `CLUSTER` on all tables |
| `pg_checkpoint` (15+), `pg_create_subscription` (16+) | Run `CHECKPOINT`; create logical replication subscriptions |
| `pg_use_reserved_connections` (16+) | Use the slots reserved by `reserved_connections` |
| `pg_signal_autovacuum_worker` (18+) | Cancel autovacuum workers |
| `pg_database_owner` (14+) | Implicitly "whoever owns the current database" |

## Privileges: GRANT and REVOKE

:::eli10 Keys for each door
Having a badge gets you into the building. Inside, each room has its own lock: you may be
allowed into the library to read but not into the office to change the records. GRANT gives a
badge a key to one door for one kind of action; REVOKE takes it back.
:::

Every object has an **owner** (the role that created it) who can do anything with it,
including granting access. Everyone else needs privileges:

| Object | Privileges |
|---|---|
| Database | `CONNECT`, `CREATE` (schemas), `TEMPORARY` |
| Schema | `USAGE` (look inside), `CREATE` (add objects) |
| Table / view | `SELECT`, `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`, `REFERENCES`, `TRIGGER`, `MAINTAIN` (17+) |
| Column | `SELECT`, `INSERT`, `UPDATE`, `REFERENCES` on listed columns |
| Sequence | `USAGE`, `SELECT`, `UPDATE` |
| Function / procedure | `EXECUTE` |

Two layers must both allow access: `USAGE` on the schema *and* the privilege on the table.
`PUBLIC` is a pseudo-role meaning "every role, including future ones".

Column privileges let you hide sensitive columns:

```sql
-- expect: error
CREATE ROLE support NOLOGIN;
GRANT SELECT (id, name, city) ON customers TO support;
SET ROLE support;
SELECT id, name, city FROM customers WHERE id = 1;
SELECT email FROM customers WHERE id = 1;
SELECT * FROM customers WHERE id = 1;
```

```text
SET

 id |    name    |  city
----+------------+--------
  1 | Asha Patel | Mumbai
(1 row)

ERROR:  permission denied for table customers

ERROR:  permission denied for table customers
```

`SELECT *` fails too, because it includes `email`. Column grants work, but they are awkward for
applications; a view that exposes only safe columns is often cleaner (more on views and RLS
below).

You can ask PostgreSQL what a role can do:

```sql
CREATE ROLE support NOLOGIN;
GRANT SELECT ON orders TO support;
SELECT has_table_privilege('support', 'orders', 'SELECT') AS can_select,
       has_table_privilege('support', 'orders', 'DELETE') AS can_delete,
       has_schema_privilege('support', 'public', 'CREATE') AS can_create_in_public;
```

```text
 can_select | can_delete | can_create_in_public
------------+------------+----------------------
 t          | f          | f
(1 row)
```

:::warning Defaults that surprise people
- **`EXECUTE` on functions is granted to `PUBLIC` by default.** Any role can call any new
  function. For sensitive functions, `REVOKE EXECUTE ON FUNCTION f FROM PUBLIC`, or remove it
  globally with `ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC`.
- **The `public` schema**: before PostgreSQL 15 every role could create objects in it. Since 15
  it is owned by `pg_database_owner` and `PUBLIC` only has `USAGE`. Databases upgraded from
  older versions keep the old, open setting until you run
  `REVOKE CREATE ON SCHEMA public FROM PUBLIC`.
- **`CONNECT` on new databases** is granted to `PUBLIC`. Revoke it and grant it per role if
  several applications share one server.
:::

### Default privileges: the "new table" trap

`GRANT SELECT ON ALL TABLES IN SCHEMA public` covers the tables that exist **now**. The table
your next migration creates will not be readable by the reporting role. `ALTER DEFAULT
PRIVILEGES` fixes that for objects that a given role creates in the future:

```sql
-- expect: error
CREATE ROLE app_owner NOLOGIN;
CREATE ROLE readonly NOLOGIN;
GRANT CREATE ON SCHEMA public TO app_owner;
GRANT USAGE ON SCHEMA public TO readonly;

SET ROLE app_owner;
CREATE TABLE before_defaults (id int);
ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA public
  GRANT SELECT ON TABLES TO readonly;
CREATE TABLE after_defaults (id int);
RESET ROLE;

SET ROLE readonly;
SELECT count(*) FROM after_defaults;
SELECT count(*) FROM before_defaults;
```

```text
 count
-------
     0
(1 row)

ERROR:  permission denied for table before_defaults
```

The rule to remember: default privileges are attached to **the role that creates the
objects**. If migrations run as `app_owner`, write `FOR ROLE app_owner`. If someone creates a
table as a different role, the defaults do not apply.

## A Least-Privilege Setup for an Application

:::eli10 Only the keys you need
A pizza delivery driver gets a key to the front gate, not to every flat in the building. If the
key is lost, the damage is small. Your application should connect with a role that can do its
daily work and nothing more.
:::

Most production apps need three roles, plus humans:

```mermaid
flowchart LR
  M["Migrations in CI"] -->|"connects as"| O["app_migrator: LOGIN"]
  O -->|"member of"| OW["app_owner: owns tables"]
  A["API servers"] -->|"connects as"| U["app_user: LOGIN"]
  U -->|"member of"| RW["app_rw: SELECT INSERT UPDATE DELETE"]
  R["BI tool"] -->|"connects as"| RO["report_user: LOGIN"]
  RO -->|"member of"| RD["app_readonly: SELECT"]
```

- **`app_owner`** owns the schema and tables. Migrations run as this role (through a login
  role that is a member). It can run DDL.
- **`app_rw`** can read and write rows but cannot `DROP`, `ALTER` or `TRUNCATE`. The API
  connects through a login role in this group. A SQL injection bug then cannot drop tables.
- **`app_readonly`** can only `SELECT`, ideally on a read replica.

The full setup on a real server (it creates databases and login roles with passwords, so it is
shown rather than run):

```pgsql
-- As an administrator
CREATE ROLE app_owner    NOLOGIN;
CREATE ROLE app_rw       NOLOGIN;
CREATE ROLE app_readonly NOLOGIN;
CREATE ROLE app_migrator LOGIN PASSWORD :'migrator_pw' IN ROLE app_owner;
CREATE ROLE app_user     LOGIN PASSWORD :'app_pw'      IN ROLE app_rw
  CONNECTION LIMIT 200;
CREATE ROLE report_user  LOGIN PASSWORD :'report_pw'   IN ROLE app_readonly;

CREATE DATABASE shop OWNER app_owner;
REVOKE ALL ON DATABASE shop FROM PUBLIC;
GRANT CONNECT ON DATABASE shop TO app_rw, app_readonly;

\c shop
CREATE SCHEMA app AUTHORIZATION app_owner;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO app_rw, app_readonly;

ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA app
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_rw;
ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA app
  GRANT USAGE, SELECT ON SEQUENCES TO app_rw;
ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA app
  GRANT SELECT ON TABLES TO app_readonly;
ALTER DEFAULT PRIVILEGES FOR ROLE app_owner
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- Safety limits for the application role
ALTER ROLE app_user SET statement_timeout = '15s';
ALTER ROLE app_user SET idle_in_transaction_session_timeout = '60s';
ALTER ROLE app_user SET search_path = app;
```

You can run the core of it in the browser to check it behaves:

```sql
-- expect: error
CREATE ROLE app_owner NOLOGIN;
CREATE ROLE app_rw NOLOGIN;
CREATE SCHEMA app AUTHORIZATION app_owner;
GRANT USAGE ON SCHEMA app TO app_rw;
ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA app
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_rw;
SET ROLE app_owner;
CREATE TABLE app.notes (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, body text);
RESET ROLE;
SET ROLE app_rw;
INSERT INTO app.notes (body) VALUES ('hello') RETURNING id;
DROP TABLE app.notes;
TRUNCATE app.notes;
```

```text
 id
----
  1
(1 row)

ERROR:  must be owner of table notes

ERROR:  permission denied for table notes
```

The app role can insert rows (identity columns do not need sequence grants), but it cannot
drop or truncate the table.

:::warning SECURITY DEFINER functions run with the owner's powers
A `SECURITY DEFINER` function runs as its owner, like a setuid program. It is useful for
controlled privilege escalation (for example "reset my own password"), but always pin the
search path, or a caller can create a malicious function with the same name in a schema
earlier in their path: `CREATE FUNCTION … SECURITY DEFINER SET search_path = pg_catalog, app`.
Revoke `EXECUTE` from `PUBLIC` and grant it only to the roles that need it.
:::

## Row-Level Security

:::eli10 One filing cabinet, many families
A building keeps one big filing cabinet with papers for every family. Each family should only
ever see their own folder. Instead of trusting every visitor to only open their own folder, the
cabinet itself checks the family name on your badge and only shows matching folders. Row-level
security makes the table itself do that check, on every query, no matter who wrote the query.
:::

Privileges decide *which tables* a role can touch. **Row-level security (RLS)** decides
*which rows*. It is the database-enforced way to build multi-tenant apps on a shared table
with a `tenant_id` column (Volume 2, Chapter 8 compared the multi-tenancy models). Without RLS,
one forgotten `WHERE tenant_id = $1` in one query leaks every customer's data. With RLS, the
database adds the condition to every query.

The pieces:

- `ALTER TABLE t ENABLE ROW LEVEL SECURITY`: turns RLS on. With no policies, a normal role
  sees **zero rows** (default deny).
- `CREATE POLICY name ON t … USING (expr)`: rows for which `expr` is true are visible
  (and can be updated or deleted).
- `WITH CHECK (expr)`: new or changed rows must satisfy `expr` (for `INSERT` and `UPDATE`).
- How does the policy know the current tenant? Usually a custom setting such as
  `app.tenant_id` that the application sets per transaction, read with `current_setting()`.

```sql
CREATE TABLE invoices (
  id        int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id int NOT NULL,
  customer  text NOT NULL,
  amount    numeric(10,2) NOT NULL
);
INSERT INTO invoices (tenant_id, customer, amount) VALUES
  (1, 'Acme Bakery', 120.00), (1, 'Acme Bakery', 80.50),
  (2, 'Blue Garage', 300.00), (3, 'City Florist', 45.25);
CREATE ROLE app_user NOLOGIN;
GRANT SELECT, INSERT, UPDATE, DELETE ON invoices TO app_user;

ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON invoices
  USING      (tenant_id = nullif(current_setting('app.tenant_id', true), '')::int)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::int);

SET ROLE app_user;
SELECT count(*) AS visible_without_tenant FROM invoices;
BEGIN;
SET LOCAL app.tenant_id = '1';
SELECT * FROM invoices;
UPDATE invoices SET amount = 0 WHERE tenant_id = 2;
COMMIT;
```

```text
SET

 id | tenant_id |  customer   | amount
----+-----------+-------------+--------
  1 |         1 | Acme Bakery | 120.00
  2 |         1 | Acme Bakery |  80.50
(2 rows)

UPDATE 0

COMMIT
```

Notice the `nullif(…, '')` around the setting. `current_setting('app.tenant_id', true)`
returns NULL when the setting was never defined, but once any transaction in the session has
set it (even with `SET LOCAL`, which ends at commit), it returns an **empty string** instead,
and `''::int` raises an error. `nullif` turns both cases into NULL, so "no tenant" always means
"no rows" (Trap 3 below shows the failure).

Without a tenant set, the policy expression is NULL and nothing is visible. With tenant 1,
only tenant 1's invoices exist as far as this role can tell. The `UPDATE` aimed at tenant 2
updated **0 rows**: it did not fail, those rows are simply invisible.

`WITH CHECK` stops writes that would put rows into another tenant:

```sql
-- expect: error
CREATE TABLE invoices (
  id        int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id int NOT NULL,
  customer  text NOT NULL,
  amount    numeric(10,2) NOT NULL
);
INSERT INTO invoices (tenant_id, customer, amount) VALUES
  (1, 'Acme Bakery', 120.00), (2, 'Blue Garage', 300.00);
CREATE ROLE app_user NOLOGIN;
GRANT SELECT, INSERT, UPDATE ON invoices TO app_user;
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON invoices
  USING      (tenant_id = nullif(current_setting('app.tenant_id', true), '')::int)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::int);
SET ROLE app_user;
SET app.tenant_id = '1';
INSERT INTO invoices (tenant_id, customer, amount) VALUES (2, 'Sneaky Ltd', 1);
UPDATE invoices SET tenant_id = 2 WHERE id = 1;
SELECT id, tenant_id, customer FROM invoices;
```

```text
 id | tenant_id |  customer
----+-----------+-------------
  1 |         1 | Acme Bakery
(1 row)
```

:::concept How policies combine
A policy can be for one command (`FOR SELECT`, `FOR INSERT`, `FOR UPDATE`, `FOR DELETE`) or
`FOR ALL` (the default), and for specific roles (`TO app_user`; default `PUBLIC`).
**Permissive** policies (the default) are combined with `OR`: a row is visible if any of them
allows it. **Restrictive** policies (`AS RESTRICTIVE`) are combined with `AND` on top: every
one must pass. A good pattern is one permissive tenant policy plus restrictive policies for
extra rules ("never show soft-deleted rows", "only rows in the user's region"). If you omit
`WITH CHECK`, the `USING` expression is used for both. `UPDATE` checks `USING` on the old row
and `WITH CHECK` on the new one.
:::

```sql
CREATE TABLE invoices (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id int NOT NULL, customer text NOT NULL,
  archived boolean NOT NULL DEFAULT false
);
INSERT INTO invoices (tenant_id, customer, archived) VALUES
  (1, 'Acme Bakery', false), (1, 'Acme Bakery (old)', true), (2, 'Blue Garage', false);
CREATE ROLE app_user NOLOGIN;
GRANT SELECT ON invoices TO app_user;
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON invoices
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::int);
CREATE POLICY hide_archived ON invoices AS RESTRICTIVE
  USING (NOT archived);
SET app.tenant_id = '1';
SET ROLE app_user;
SELECT id, customer FROM invoices;
SELECT policyname, permissive, cmd FROM pg_policies WHERE tablename = 'invoices';
```

```text
 id |  customer
----+-------------
  1 | Acme Bakery
(1 row)

    policyname    | permissive  | cmd
------------------+-------------+-----
 tenant_isolation | PERMISSIVE  | ALL
 hide_archived    | RESTRICTIVE | ALL
(2 rows)
```

## RLS Traps That Leak Data

:::eli10 Holes in the fence
A strong fence with a gate left open protects nothing. RLS is a strong fence, but a few gates
are open by default: the cabinet's owner, the head teacher, and side doors like views. You have
to know where they are.
:::

### Trap 1: owners and superusers bypass RLS

Superusers and roles with `BYPASSRLS` always skip policies. The **table owner** also skips
them, unless you add `FORCE ROW LEVEL SECURITY`. If your app connects as the role that owns the
tables (very common in small projects and ORM tutorials), RLS does nothing:

```sql
CREATE ROLE app_owner NOLOGIN;
CREATE TABLE invoices (id int PRIMARY KEY, tenant_id int NOT NULL);
INSERT INTO invoices VALUES (1, 1), (2, 1), (3, 2), (4, 3);
ALTER TABLE invoices OWNER TO app_owner;
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON invoices
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::int);
SET app.tenant_id = '1';
SET ROLE app_owner;
SELECT count(*) AS owner_sees FROM invoices;
RESET ROLE;
ALTER TABLE invoices FORCE ROW LEVEL SECURITY;
SET ROLE app_owner;
SELECT count(*) AS owner_sees_with_force FROM invoices;
```

```text
 owner_sees
------------
          4
(1 row)

RESET

ALTER TABLE

SET

 owner_sees_with_force
-----------------------
                     2
(1 row)
```

Best practice: the application connects as a role that does **not** own the tables (the
`app_rw` design above), and you still add `FORCE` as a second line of defence.

### Trap 2: views run as their owner

A normal view checks permissions and RLS as **the view's owner**. If a superuser or the table
owner created the view, querying it bypasses the policies. PostgreSQL 15 added
`security_invoker`, which makes the view run with the caller's permissions:

```sql
CREATE TABLE invoices (id int PRIMARY KEY, tenant_id int NOT NULL, amount numeric);
INSERT INTO invoices VALUES (1, 1, 120), (2, 1, 80.5), (3, 2, 300), (4, 3, 45.25);
CREATE ROLE app_user NOLOGIN;
GRANT SELECT ON invoices TO app_user;
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON invoices
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::int);
CREATE VIEW invoice_totals AS
  SELECT tenant_id, sum(amount) AS total FROM invoices GROUP BY tenant_id;
GRANT SELECT ON invoice_totals TO app_user;
SET app.tenant_id = '1';
SET ROLE app_user;
SELECT * FROM invoice_totals ORDER BY tenant_id;     -- leaks every tenant!
RESET ROLE;
ALTER VIEW invoice_totals SET (security_invoker = true);
SET ROLE app_user;
SELECT * FROM invoice_totals ORDER BY tenant_id;     -- now filtered
```

```text
 tenant_id | total
-----------+-------
         1 | 200.5
         2 |   300
         3 | 45.25
(3 rows)

RESET

ALTER VIEW

SET

 tenant_id | total
-----------+-------
         1 | 200.5
(1 row)
```

The same applies to `SECURITY DEFINER` functions and materialized views (which store the rows
their owner could see). Create views with `WITH (security_invoker = true)` on tables that use
RLS.

### Trap 3: the empty-string setting

Once a custom setting has been set in a session, "resetting" it leaves an **empty string**,
not NULL. With a connection pool, the next request on that connection may arrive with
`app.tenant_id = ''`, and `''::int` is an error:

```sql
-- expect: error
CREATE TABLE invoices (id int PRIMARY KEY, tenant_id int NOT NULL);
INSERT INTO invoices VALUES (1, 1), (2, 2);
CREATE ROLE app_user NOLOGIN;
GRANT SELECT ON invoices TO app_user;
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON invoices
  USING (tenant_id = current_setting('app.tenant_id', true)::int);
SET ROLE app_user;
BEGIN;
SET LOCAL app.tenant_id = '1';
SELECT count(*) FROM invoices;
COMMIT;
SELECT current_setting('app.tenant_id', true) = '' AS is_empty_string;
SELECT count(*) FROM invoices;                   -- fails: ''::int
RESET ROLE;
ALTER POLICY tenant_isolation ON invoices
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::int);
SET ROLE app_user;
SELECT count(*) AS after_fix FROM invoices;      -- 0 rows visible, no error
```

```text
SET

 count
-------
     1
(1 row)

COMMIT

 is_empty_string
-----------------
 t
(1 row)

ERROR:  invalid input syntax for type integer: ""

RESET

ALTER POLICY

SET

 after_fix
-----------
         0
(1 row)
```

An error is at least safe (no data leaks), but it breaks requests. The fix, used in every
other policy in this chapter, makes both "never set" and "empty" mean "no rows":
`nullif(current_setting('app.tenant_id', true), '')::int`.

### Trap 4: connection pools and session state

With a pool, a connection serves many users one after another. A plain `SET app.tenant_id`
stays on the connection, so the next request could run as the previous tenant if your code
forgets to set it. Always use **`SET LOCAL`** (or `set_config('app.tenant_id', $1, true)`,
which works as a query parameter) **inside a transaction**: it disappears at `COMMIT` or
`ROLLBACK`. This also works with PgBouncer in transaction mode (Chapter 13).

```js
import pg from "pg";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

// Every tenant-scoped piece of work goes through this helper.
export async function withTenant(tenantId, work) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [String(tenantId)]);
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// const invoices = await withTenant(req.user.tenantId,
//   (c) => c.query("SELECT id, customer, amount FROM invoices ORDER BY id"));
```

### RLS performance

The policy is just an extra `WHERE` condition, so the usual rules apply: **index the column
the policy filters on** (usually `tenant_id`, often as the first column of composite indexes),
and keep the expression cheap. Wrapping the setting lookup in a scalar subquery makes
PostgreSQL evaluate it once per query (an `InitPlan`) instead of potentially once per row,
which matters when the lookup is a function that reads another table:

```sql
CREATE ROLE app_user NOLOGIN;
CREATE TABLE invoices (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id int NOT NULL, amount numeric(10,2) NOT NULL);
INSERT INTO invoices (tenant_id, amount)
SELECT 1 + g % 500, g % 1000 FROM generate_series(1, 100000) g;
CREATE INDEX ON invoices (tenant_id);
ANALYZE invoices;
GRANT SELECT ON invoices TO app_user;
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON invoices
  USING (tenant_id = (SELECT nullif(current_setting('app.tenant_id', true), '')::int));
SET app.tenant_id = '42';
SET ROLE app_user;
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
SELECT count(*), sum(amount) FROM invoices;
```

```text
                                      QUERY PLAN
--------------------------------------------------------------------------------------
 Aggregate (actual rows=1.00 loops=1)
   InitPlan expr_1
     ->  Result (actual rows=1.00 loops=1)
   ->  Bitmap Heap Scan on invoices (actual rows=200.00 loops=1)
         Recheck Cond: (tenant_id = (InitPlan expr_1).col1)
         Heap Blocks: exact=200
         ->  Bitmap Index Scan on invoices_tenant_id_idx (actual rows=200.00 loops=1)
               Index Cond: (tenant_id = (InitPlan expr_1).col1)
               Index Searches: 1
(9 rows)
```

The policy condition became an index condition: only tenant 42's 200 rows are read out of
100,000. (The browser runs a newer PostgreSQL that labels the subquery `InitPlan expr_1`;
PostgreSQL 17 and 18 print `InitPlan 1`.) To see the policy in a plan, run `EXPLAIN` as the
application role: as a superuser, policies are not applied and do not appear.

:::warning Leakproof functions and RLS
PostgreSQL will not push a user's `WHERE` condition below the policy check if the condition
calls a function that might reveal row values through errors (for example a cast that fails
on some rows). Only functions marked `LEAKPROOF` are allowed to run "before" the policy. Most
built-in comparison operators are leakproof, but some (like many text pattern functions) are
not, so a query can be slower under RLS than without it. Check plans as the real role.
:::

:::tip Test RLS like you test code
Write a test that, for every table with RLS, sets tenant A, inserts data, switches to tenant B
and asserts that `SELECT count(*)` is 0 and that cross-tenant `INSERT`s fail. Also assert that
every table that has a `tenant_id` column has RLS enabled: `SELECT relname FROM pg_class WHERE
relkind = 'r' AND NOT relrowsecurity AND oid IN (SELECT attrelid FROM pg_attribute WHERE
attname = 'tenant_id')` must return nothing. Chapter 15 builds such a setup end to end.
:::

## Authentication: pg_hba.conf, Passwords and TLS

:::eli10 The guard at the gate
Before anyone even shows a badge, a guard at the gate checks where they came from and how they
prove who they are: a password, a certificate, a company ID card. pg_hba.conf is the guard's
rulebook.
:::

When a client connects, the server reads **`pg_hba.conf`** (host-based authentication) from
top to bottom and uses the **first line** that matches the connection type, database, user and
client address:

```text
# TYPE   DATABASE   USER          ADDRESS          METHOD
local    all        postgres                       peer
hostssl  shop       app_user      10.0.0.0/16      scram-sha-256
hostssl  shop       report_user   10.0.5.0/24      scram-sha-256
hostssl  all        +dba          10.0.9.0/24      cert
host     all        all           0.0.0.0/0        reject
```

- `local` is a Unix socket; `peer` trusts the operating system user name.
- `hostssl` matches only TLS connections (`host` matches both; `hostnossl` only plain).
- `+dba` means "members of role dba".
- `scram-sha-256` is the password method to use. `md5` is deprecated: PostgreSQL 18 warns when
  you set an MD5 password, and support will be removed. `trust` (no password) is for local
  development only.
- `cert` authenticates with a client TLS certificate. `ldap`, `radius`, `gss` (Kerberos) and,
  new in PostgreSQL 18, `oauth` (OAuth 2.0 bearer tokens via a validator module) connect to
  company identity systems.

Changes need a reload (`SELECT pg_reload_conf()`), and `SELECT * FROM pg_hba_file_rules` shows
how the server parsed the file, including errors. Managed services (RDS, Cloud SQL, Azure,
Neon, Supabase) do not expose the file; you control access with network rules and IAM
authentication instead.

Passwords are stored as SCRAM verifiers, never in plain text. In the browser you can see the
default format and the MD5 deprecation warning:

```sql
CREATE ROLE web LOGIN PASSWORD 'correct horse battery staple';
SELECT rolname, left(rolpassword, 14) AS stored_as FROM pg_authid WHERE rolname = 'web';
SET password_encryption = 'md5';
CREATE ROLE legacy LOGIN PASSWORD 'abc';
```

```text
 rolname |   stored_as
---------+----------------
 web     | SCRAM-SHA-256$
(1 row)

SET

WARNING:  setting an MD5-encrypted password
DETAIL:  MD5 password support is deprecated and will be removed in a future release of PostgreSQL.
HINT:  Refer to the PostgreSQL documentation for details about migrating to another password type.
CREATE ROLE
```

:::warning Passwords in logs
`CREATE ROLE … PASSWORD 'plain text'` can end up in the server log (with `log_statement =
'ddl'`) and in shell history. psql's `\password username` sends an already-hashed verifier, and
most admin tools do the same. Never put database passwords in source code: use your platform's
secret manager and rotate them (Volume 4, Chapter 10).
:::

### TLS in transit

Turn on TLS on the server (`ssl = on`, `ssl_cert_file`, `ssl_key_file`, and
`ssl_min_protocol_version = 'TLSv1.2'` or higher), then make **clients verify the server**:

| `sslmode` | Encrypts | Verifies server | Use |
|---|---|---|---|
| `disable` | No | No | Never in production |
| `prefer` (libpq default) | If possible | No | Protects against nothing active |
| `require` | Yes | No | Encrypted, but a man-in-the-middle can impersonate the server |
| `verify-ca` | Yes | Certificate chain | Good |
| `verify-full` | Yes | Chain and host name | Best: use this |

```bash
psql "postgresql://app_user@db.internal:5432/shop?sslmode=verify-full\
&sslrootcert=/etc/ssl/rds-ca.pem"
# PostgreSQL 17+ clients can skip a round trip with direct TLS negotiation:
psql "host=db.internal dbname=shop user=app_user sslmode=verify-full sslnegotiation=direct"
```

In node-postgres, pass `ssl: { ca: fs.readFileSync("ca.pem", "utf8") }` (which verifies by
default) and never `rejectUnauthorized: false` in production.

## Encryption at Rest and pgcrypto

:::eli10 Locking the diary
TLS protects the letter while the postman carries it. Encryption at rest protects the diary
while it sits on the shelf: if someone steals the whole shelf (a disk or a backup), they cannot
read it.
:::

PostgreSQL itself does not encrypt its data files (community PostgreSQL 18 has no built-in
transparent data encryption). The standard options:

- **Disk or volume encryption**: LUKS, encrypted EBS volumes, cloud KMS. Managed services do
  this by default. Protects against stolen disks and snapshots, not against someone with SQL
  access.
- **Encrypted backups**: backup tools such as pgBackRest encrypt the repository.
- **Column-level encryption** for a few very sensitive fields: encrypt in the application with
  a key from a KMS (best), or in SQL with **pgcrypto**.

```sql
CREATE EXTENSION pgcrypto;
SELECT encode(digest('hello', 'sha256'), 'hex') AS sha256;
SELECT pgp_sym_decrypt(pgp_sym_encrypt('4111 1111 1111 1111', 'k3y'), 'k3y') AS round_trip;
SELECT crypt('s3cret', '$2a$06$abcdefghijklmnopqrstuu') AS bcrypt_hash;
```

```text
                              sha256
------------------------------------------------------------------
 2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824
(1 row)

     round_trip
---------------------
 4111 1111 1111 1111
(1 row)

                         bcrypt_hash
--------------------------------------------------------------
 $2a$06$abcdefghijklmnopqrstuuNOnw6EGKc3988bZtxlqHMps74iVdpdC
(1 row)
```

- `digest()` and `hmac()` give hashes (use `hmac` with a secret for lookups of hashed values).
- `pgp_sym_encrypt`/`pgp_sym_decrypt` encrypt with a passphrase; the output differs every run
  because of a random salt.
- `crypt(password, gen_salt('bf', 12))` makes bcrypt password hashes; checking is
  `stored = crypt(attempt, stored)`. (The example uses a fixed salt only so the output is
  stable.)

:::warning Where does the key live?
`pgp_sym_encrypt(card, 'k3y')` sends the key to the server inside the SQL text, so it can
appear in logs, `pg_stat_statements` and `pg_stat_activity`. Anyone with superuser access sees
both data and key. That is why application-side encryption with a KMS is usually better, and
why most apps should hash user passwords in the application (Argon2id or bcrypt) and never
store card numbers at all (use a payment provider's tokens).
:::

## Auditing: Who Did What

:::eli10 The visitors' book
A school's visitors' book records who came in, when, and which room they visited. If something
goes missing, you can check the book. Auditing is the database's visitors' book.
:::

Three levels, from cheap to detailed:

1. **Server logs**: `log_connections` (PostgreSQL 18 lets you choose which stages, such as
   `'authentication,authorization'`), `log_disconnections`, and `log_statement = 'ddl'` to
   record every schema change. Add `%u %d %r` to `log_line_prefix` for user, database and
   client address.
2. **pgaudit** extension: structured audit lines for chosen statement classes (`read`,
   `write`, `ddl`, `role`) or for specific tables through an auditor role. Required by many
   compliance standards and available on most managed services.
3. **Audit tables with triggers** (Volume 2, Chapter 11): store old and new row values,
   which logs cannot do conveniently.

```pgsql
-- postgresql.conf
shared_preload_libraries = 'pgaudit'
pgaudit.log = 'ddl, role, write'        -- schema changes, grants, and data changes
pgaudit.log_parameter = off             -- do not log bind values (personal data)
log_line_prefix = '%m [%p] %u@%d %r '
```

A resulting log line looks like this:

```text
2025-06-03 10:14:07.221 UTC [48211] app_migrator@shop 10.0.3.7(51544) LOG:  AUDIT:
  SESSION,12,1,DDL,ALTER TABLE,TABLE,app.invoices,ALTER TABLE app.invoices ADD COLUMN ...
```

## Practice

:::question Q1. What is the difference between a user and a group in PostgreSQL?
**Answer:** There is no separate concept: both are roles. A "user" is a role with the `LOGIN`
attribute; a "group" is a role (usually `NOLOGIN`) that other roles are members of. Members
with `INHERIT` automatically get the group's privileges.
:::

:::question Q2. A reporting role has SELECT on all tables, but a table created last week fails with "permission denied". Why, and how do you fix it for good?
**Answer:** `GRANT SELECT ON ALL TABLES IN SCHEMA` only covers tables that existed at the time.
Grant on the new table now, and add `ALTER DEFAULT PRIVILEGES FOR ROLE <the role that runs
migrations> IN SCHEMA … GRANT SELECT ON TABLES TO reporting` so future tables are covered.
:::

:::question Q3. RLS is enabled with a tenant policy, yet the API still sees every tenant's rows. Name three possible causes.
**Answer:** The API connects as the table owner and the table lacks `FORCE ROW LEVEL
SECURITY`; the API role is a superuser or has `BYPASSRLS`; or the queries go through a view (or
`SECURITY DEFINER` function, or materialized view) owned by a privileged role without
`security_invoker = true`.
:::

:::question Q4. What does this return for a role subject to the policy, when app.tenant_id was never set?
```pgsql
CREATE POLICY p ON invoices USING (tenant_id = current_setting('app.tenant_id', true)::int);
SELECT count(*) FROM invoices;
```
**Answer:** `0`. With `missing_ok = true`, `current_setting` returns NULL for a setting that was
never defined, so the condition is NULL (not true) for every row. If the setting had been set
earlier in the session and then reset, it would be `''` and the cast would raise an error, which
is why `nullif(…, '')` is recommended.
:::

:::question Q5. What is the difference between USING and WITH CHECK in a policy?
**Answer:** `USING` filters existing rows: which rows are visible to `SELECT` and which can be
targeted by `UPDATE` and `DELETE`. `WITH CHECK` validates rows being written by `INSERT` and
`UPDATE` (the new version) and raises an error if they fail. Without `WITH CHECK`, the `USING`
expression is used for both.
:::

:::question Q6. Why use SET LOCAL instead of SET for the tenant id in a web app?
**Answer:** With a connection pool, connections are reused by different requests. `SET` stays
on the connection after the request ends, so a later request could run with the previous
tenant. `SET LOCAL` (or `set_config(…, true)`) lasts only until the end of the transaction.
:::

:::question Q7. Which sslmode protects against a man-in-the-middle, and why does require not?
**Answer:** `verify-full` (and to a lesser degree `verify-ca`). `require` encrypts the
connection but does not check the server's certificate, so an attacker who can intercept
traffic can present their own certificate and read everything.
:::

:::exercise Lock down a support role
The support team needs a database role to look up customers and their orders. They must not
see customer emails, must not change any data, and must not see cancelled orders' details
(compliance asked for this).

Using the sample shop database, create a `support` role with: `SELECT` on `customers`
columns `id, name, city, country` only; `SELECT` on `orders`; RLS on `orders` that hides
cancelled orders from `support` while leaving other roles unaffected. Prove each rule with
`SET ROLE`.

**Solution**

```sql
-- expect: error
CREATE ROLE support NOLOGIN;
GRANT SELECT (id, name, city, country) ON customers TO support;
GRANT SELECT ON orders TO support;
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
CREATE POLICY everyone_else ON orders USING (current_user <> 'support');
CREATE POLICY support_no_cancelled ON orders FOR SELECT TO support
  USING (status <> 'cancelled');
SET ROLE support;
SELECT count(*) AS visible_orders FROM orders;
SELECT c.name, count(o.id) AS orders
FROM customers c JOIN orders o ON o.customer_id = c.id
GROUP BY c.name ORDER BY orders DESC, c.name LIMIT 3;
SELECT email FROM customers LIMIT 1;
UPDATE orders SET status = 'paid' WHERE id = 1;
RESET ROLE;
SELECT count(*) AS all_orders FROM orders;
```

```text
 visible_orders
----------------
             26
(1 row)

    name    | orders
------------+--------
 Asha Patel |      4
 Ben Carter |      3
 Chen Wei   |      3
(3 rows)

ERROR:  permission denied for table customers

ERROR:  permission denied for table orders

RESET

 all_orders
------------
         28
(1 row)
```

Support sees 26 of the 28 orders (orders 5 and 17 are cancelled), cannot read `email`, and
cannot update. Enabling RLS affects every non-owner role, so the `everyone_else` policy keeps
other application roles working; in a real system you would scope it `TO app_rw, app_readonly`
instead of comparing `current_user`. The superuser `postgres` bypasses RLS and still counts 28.
:::

:::exercise Multi-tenant projects with RLS
A project-management SaaS stores every customer's projects in one `projects` table with an
`org_id`. Build the table, a non-owner `app_user` role, and a policy that uses
`app.org_id` safely (never set, or empty, means no rows). Show that org 10 sees only its own
projects, cannot insert into org 20, and that a reset setting returns zero rows instead of an
error.

**Solution**

```sql
-- expect: error
CREATE TABLE projects (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id int NOT NULL,
  name text NOT NULL
);
CREATE INDEX ON projects (org_id);
INSERT INTO projects (org_id, name) VALUES
  (10, 'Website redesign'), (10, 'Mobile app'), (20, 'Data warehouse');
CREATE ROLE app_user NOLOGIN;
GRANT SELECT, INSERT, UPDATE, DELETE ON projects TO app_user;
ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE projects FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON projects
  USING      (org_id = (SELECT nullif(current_setting('app.org_id', true), '')::int))
  WITH CHECK (org_id = (SELECT nullif(current_setting('app.org_id', true), '')::int));
SET ROLE app_user;
BEGIN;
SELECT set_config('app.org_id', '10', true);
SELECT id, name FROM projects ORDER BY id;
INSERT INTO projects (org_id, name) VALUES (20, 'Injected');
ROLLBACK;
SELECT count(*) AS after_reset FROM projects;
```

```text
 set_config
------------
 10
(1 row)

 id |       name
----+------------------
  1 | Website redesign
  2 | Mobile app
(2 rows)

ERROR:  new row violates row-level security policy for table "projects"

ROLLBACK

 after_reset
-------------
           0
(1 row)
```

`set_config(…, true)` is the parameter-friendly form of `SET LOCAL`. After `ROLLBACK` the
setting is an empty string, and `nullif` turns it into NULL, so the policy matches nothing
instead of failing. The index on `org_id` lets the policy filter use an index scan.
:::

:::exercise Find tables that forgot RLS
Your security review wants an automated check: list every table in `public` that has a
`tenant_id` column but does not have RLS enabled and forced, plus the number of policies on
it. Create two tenant tables to test it, one protected and one not.

**Solution**

```sql
CREATE TABLE good (id int PRIMARY KEY, tenant_id int NOT NULL);
CREATE TABLE forgotten (id int PRIMARY KEY, tenant_id int NOT NULL);
ALTER TABLE good ENABLE ROW LEVEL SECURITY;
ALTER TABLE good FORCE ROW LEVEL SECURITY;
CREATE POLICY t ON good
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::int);
SELECT c.relname, c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced,
       (SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid) AS policies
FROM pg_class c
JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
WHERE c.relkind IN ('r', 'p')
  AND c.relnamespace = 'public'::regnamespace
  AND NOT (c.relrowsecurity AND c.relforcerowsecurity
           AND EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid))
ORDER BY c.relname;
```

```text
  relname  | rls_enabled | rls_forced | policies
-----------+-------------+------------+----------
 forgotten | f           | f          |        0
(1 row)
```

`relrowsecurity` and `relforcerowsecurity` in `pg_class` record the two `ALTER TABLE`
switches. Run this in CI against a database built from your migrations and fail the build if
it returns rows. `relkind = 'p'` includes partitioned tables (Chapter 11).
:::

:::remember
- Users and groups are both roles; LOGIN makes a user. Test permissions with SET ROLE.
- Access needs schema USAGE plus object privileges; GRANT ON ALL TABLES covers only existing
  tables, so add ALTER DEFAULT PRIVILEGES FOR ROLE <migration role>.
- Watch the defaults: EXECUTE on functions goes to PUBLIC; the public schema was open before
  PostgreSQL 15.
- Least privilege: an owner role for migrations, a non-owner read-write role for the app, a
  read-only role for reports.
- RLS policies add a WHERE to every query: USING filters rows, WITH CHECK validates writes;
  permissive policies OR together, restrictive ones AND.
- Superusers, BYPASSRLS roles, table owners (without FORCE) and owner-run views bypass RLS;
  use security_invoker views (15+).
- Set the tenant with SET LOCAL or set_config(…, true) inside a transaction, guard with nullif,
  and index the tenant column.
- Authenticate with SCRAM (MD5 is deprecated in 18), require TLS with sslmode=verify-full, use
  disk-level encryption at rest, and audit with logs, pgaudit or audit tables.
:::
