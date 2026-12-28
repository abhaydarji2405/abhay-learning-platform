# Creating a Database and Connecting to It

:::goals
- Explain server, database, schema and table
- Create a database with the right owner and rights
- Read a connection string
- Follow a connection step by step
:::

## Four boxes inside each other

:::eli10 A town of books
The **server** is a library building. Inside there are several rooms: the **databases**. In each room there are shelves: the **schemas**. On the shelves stand folders: the **tables**. And a table has rows, like the lines on a page. To read a line, you must first get into the building, then into the right room.
:::

```mermaid
flowchart LR
  S["Server: db.shop.example, port 5432"] --> D1["Database shop"]
  S --> D2["Database shop_test"]
  D1 --> A["Schema public"]
  D1 --> B["Schema billing"]
  A --> T1["Table products"]
  A --> T2["Table orders"]
```

- One application = usually one database.
- Development, test and production are **different servers**, or at least different databases. Never test on production.
- Schemas put order into big databases (`billing.invoices`). Small ones only use `public`.
- In MySQL, "schema" and "database" are the same thing. SQLite is a single file without a server.

This book uses PostgreSQL. Nearly everything is the same elsewhere; differences are mentioned.

## Creating it properly

Do it once with a script, not with clicks, so that you can repeat it:

```sql norun
-- as the administrator, once
CREATE ROLE shop_owner NOLOGIN;                              -- owns all tables
CREATE ROLE shop_migrate LOGIN PASSWORD '…' IN ROLE shop_owner;   -- may change tables
CREATE ROLE shop_app     LOGIN PASSWORD '…' CONNECTION LIMIT 60;  -- may read and write rows
CREATE ROLE shop_read    LOGIN PASSWORD '…' CONNECTION LIMIT 5;   -- may only read

CREATE DATABASE shop OWNER shop_owner ENCODING 'UTF8' TEMPLATE template0;
REVOKE CONNECT ON DATABASE shop FROM PUBLIC;
GRANT  CONNECT ON DATABASE shop TO shop_migrate, shop_app, shop_read;
```

Why so many users? If somebody breaks into the app, they can read and write rows, but not delete tables. And whoever makes statistics cannot change anything by mistake.

Three decisions at the beginning, because they are hard to change later:

| Decision | Standard |
|---|---|
| Characters | UTF-8 (in MySQL: `utf8mb4`, not `utf8`) |
| Time | store in UTC, `timestamptz` |
| Sorting of text | one collation; for new databases often `C.UTF-8` built in, plus a language where people look at lists |

## The connection string

Everything a program needs is in one line:

```text noout
postgresql://shop_app:s3cret%21@db.shop.example:5432/shop?sslmode=verify-full&application_name=api
```

```python
from urllib.parse import parse_qsl, quote, unquote, urlsplit

url = "postgresql://shop_app:s3cret%21@db.shop.example:5432/shop?sslmode=verify-full"
u = urlsplit(url)
print("user    ", u.username)
print("password", unquote(u.password))
print("server  ", u.hostname, u.port)
print("database", u.path[1:])
print("options ", dict(parse_qsl(u.query)))
print("written ", quote("p@ss/word", safe=""))
```

```text
user     shop_app
password s3cret!
server   db.shop.example 5432
database shop
options  {'sslmode': 'verify-full'}
written  p%40ss%2Fword
```

Special characters in the password must be encoded (`@` becomes `%40`). That is a frequent reason for "cannot connect".

| Database | Usual port |
|---|---|
| PostgreSQL | 5432 |
| MySQL, MariaDB | 3306 |
| SQL Server | 1433 |
| MongoDB | 27017 |
| Redis, Valkey | 6379 |

The string contains a password. So it belongs in an environment variable or a secret store and never into the code.

## What happens when you connect?

:::eli10 Into the building
You ring the bell (network). The guard checks whether you belong to the building and shows you their badge (TLS). You show your pass (password). The guard writes you down and gives you a member of staff who is only there for you (process). Only now can you ask your first question. All this takes longer than the question.
:::

```mermaid
sequenceDiagram
  participant A as App
  participant S as PostgreSQL
  A->>S: TCP: hello (1 round trip)
  A->>S: TLS: certificate, keys (1–2 round trips)
  A->>S: I am shop_app, database shop
  S-->>A: prove it (SCRAM, 2 round trips)
  A->>S: proof
  S->>S: starts a process, about 5–10 MB
  S-->>A: ready
  A->>S: SELECT …
  S-->>A: rows
```

That is why programs keep connections open and lend them out: the **pool**. Chapter 10 is about it.

With `sslmode=verify-full`, the app checks the certificate and the name of the server. `require` only encrypts, but does not notice a false server.

## Who may connect from where?

Three walls:

1. **Network**: the database has no public address. Only app servers reach port 5432 (firewall, security group).
2. **Configuration** `pg_hba.conf`: which user from which address with which method. Use `scram-sha-256`, never `trust`.
3. **Rights** in the database (`GRANT`).

For your own access, use a tunnel: `ssh -L 5433:db.internal:5432 bastion`, or the way your cloud offers.

## Is it there? Where am I?

```sql
SELECT current_database() IS NOT NULL AS connected,
       current_schema() AS schema,
       current_setting('server_encoding') AS encoding,
       current_setting('TimeZone') AS zone;
```

```text
 connected | schema | encoding | zone
-----------+--------+----------+------
 t         | public | UTF8     | UTC
(1 row)
```

And which tables exist?

```sql
SELECT table_name FROM information_schema.tables
WHERE table_schema = 'public' ORDER BY table_name LIMIT 4;
```

```text
 table_name
-------------
 categories
 customers
 employees
 order_items
(4 rows)
```

`information_schema` is a standard and exists in most databases.

## The usual error messages

| Message | Reason |
|---|---|
| `connection refused` | nobody listens there: wrong port, or the server is off |
| `timeout` | a firewall swallows the packets, or wrong address |
| `password authentication failed` | user or password wrong, special characters not encoded |
| `no pg_hba.conf entry for host` | this address or user is not allowed |
| `database "x" does not exist` | connected to the server, wrong name |
| `too many clients already` | all connections are used |
| `permission denied for table` | connected, but without the right |

*Refused* is a quick no, *timeout* is silence. That already tells you whether to look at the program or at the network.

## Practice

:::question Q1. What is the difference between a server and a database?
**Answer:** The server is the running program on a computer. It can manage several databases that are separated from each other.
:::

:::question Q2. Why does the app not use the owner of the tables?
**Answer:** It would have too many rights. With an SQL injection or a stolen password, an attacker could delete or change tables.
:::

:::question Q3. Name the parts of a connection string.
**Answer:** Protocol, user, password, server, port, database, options.
:::

:::question Q4. Why is opening a connection expensive?
**Answer:** Several round trips for TCP, TLS and login, plus a new process on the server.
:::

:::question Q5. Connection refused or timeout: what is the difference?
**Answer:** Refused: the computer answers, but nothing listens at this port. Timeout: no answer at all, usually a firewall or a wrong address.
:::

:::exercise Build the string
User `report`, password `a/b@c`, server `10.0.2.15`, usual port, database `sales`, encrypted. Write the PostgreSQL address.

**Solution**

`postgresql://report:a%2Fb%40c@10.0.2.15:5432/sales?sslmode=require`. With `verify-full`, you would need a name that is in the certificate instead of the bare address.
:::

:::exercise Plan the users
A hospital has an app, a nightly export, a team for statistics and a tool for migrations. Which roles do you create?

**Solution**

`hospital_owner` (no login, owns everything), `hospital_migrate` (member of the owner, only for deployments), `hospital_app` (SELECT, INSERT, UPDATE, DELETE), `hospital_export` (SELECT on a few tables), `hospital_stats` (SELECT only on **views** without names, on a copy of the database). Each with a connection limit and its own password.
:::

:::remember
- Server → database → schema → table.
- Create with a script: UTF-8, UTC, owner without a login, app user with few rights.
- Connection string: user, password, server, port, database, options; encode special characters.
- Connecting is expensive, so use a pool.
- The database is never open to the internet.
:::
