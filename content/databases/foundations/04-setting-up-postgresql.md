# Setting Up PostgreSQL and Your Tools

:::goals
- Explain why this series uses PostgreSQL and how its version numbers and support work
- Run SQL instantly in the browser playground, and know its limits
- Install PostgreSQL 18 with Docker, on macOS, on Windows or on Linux, or use a free managed service
- Connect with psql using flags, connection strings and environment variables
- Use the essential psql meta-commands (\l \c \dt \d \dn \df \x \timing \i \e \q) and a .psqlrc file
- Choose a GUI tool such as pgAdmin, DBeaver, TablePlus, DataGrip or a VS Code extension
- Create a database and a login user, and load the sample shop data from a .sql file
- Fix the most common connection errors
:::

## Why PostgreSQL?

:::eli10 The Swiss Army knife that's free
Some tools do one thing. A Swiss Army knife has a blade, scissors, a screwdriver and a bottle
opener, all well made, in one pocket. PostgreSQL is like that for data: tables, JSON, text
search, maps, AI vectors and more, all in one free, very reliable tool that millions of
people already know how to use.
:::

PostgreSQL (people say "Postgres" for short; both are correct) is a free, open-source
relational database that has been developed in the open since 1986. It's the main database
in this series because:

- **It's free and truly open.** The PostgreSQL License is a short, permissive licence. No
  company can take it away or change the price.
- **It follows the SQL standard closely**, so what you learn transfers to other databases.
- **It's reliable.** Data safety is the project's top priority. It is used by banks,
  governments and most modern startups.
- **It's rich.** JSON documents, full-text search, arrays, ranges, window functions,
  extensions such as PostGIS (maps) and pgvector (AI embeddings).
- **It's everywhere.** Every cloud provider offers managed PostgreSQL, and many newer
  databases (CockroachDB, YugabyteDB, Neon, Supabase, Aurora) speak its protocol.

### Versions and support

PostgreSQL releases **one major version a year**, usually in September (17 in 2024, 18 in
2025). Each major version is supported with bug and security fixes for **five years**. Minor
releases (18.1, 18.2, …) come out about every three months and contain only fixes, never new
features, so you should always apply them.

| Version | Released | Highlights you'll meet in this series |
|---|---|---|
| 15 | 2022 | `MERGE`, stricter default permissions on the `public` schema |
| 16 | 2023 | Logical replication from standbys, `pg_stat_io` |
| 17 | 2024 | `JSON_TABLE`, faster vacuum, incremental backups |
| 18 | 2025 | Asynchronous I/O, `uuidv7()`, virtual generated columns, OAuth login |

This series targets **PostgreSQL 18**. Nearly every example also runs on 16 and 17; when a
feature needs a newer version, the text says so.

## Option 0: The Browser Playground

The quickest start needs no install at all. On **learninglab.abhaydarji.com**, every `sql` box in
this series has a **Run** button. It runs on **PGlite**, a build of PostgreSQL compiled to
WebAssembly that runs entirely inside your browser tab. Nothing is sent to a server.

Try it with this block, which asks the server about itself:

```sql
SELECT current_database(), current_user;
```
```text
 current_database | current_user
------------------+--------------
 postgres         | postgres
(1 row)
```

In the playground the sample tables live in the default database, `postgres`, and you
are the superuser `postgres`. On your own install you'll create a database called `shop` and
a less powerful user, later in this chapter.

Things to know about the playground:

- **Every block starts fresh** from a new copy of the sample shop database. Changes in one
  block don't carry over to the next, so you can't break anything.
- **It's one session.** There are no other users, so you can't try two people changing the
  same row at once (later chapters show those as timelines instead).
- **psql meta-commands such as `\dt` don't work there**, because they are features of the
  psql program, not SQL. Each one has a SQL equivalent, shown later in this chapter.
- **The version number may differ** from 18 because PGlite tracks recent PostgreSQL releases.

The playground is perfect for learning SQL. For building real apps you'll want a "real"
PostgreSQL server, so let's install one.

## Installing PostgreSQL

:::eli10 Moving a kitchen into your house
So far you've ordered food from a restaurant (the playground). Installing PostgreSQL is
building your own kitchen at home: it takes a little setup, but then you can cook anything,
any time, even offline.
:::

Pick **one** option. If you already use Docker, Option 1 is the cleanest because it keeps
everything inside a container you can delete.

### Option 1: Docker (any operating system)

**Docker** runs software inside isolated boxes called **containers**. The official
`postgres:18` image contains a ready-to-run server.

```bash
docker run --name pg18 \
  -e POSTGRES_PASSWORD=devpass \
  -p 5432:5432 \
  -v pg18data:/var/lib/postgresql \
  -d postgres:18
```

What each part means:

| Part | Meaning |
|---|---|
| `--name pg18` | A name so you can refer to the container later |
| `-e POSTGRES_PASSWORD=devpass` | Password for the built-in `postgres` superuser (required) |
| `-p 5432:5432` | Connect port 5432 on your machine to port 5432 in the container |
| `-v pg18data:/var/lib/postgresql` | Keep the data in a named volume so it survives container restarts |
| `-d postgres:18` | Run in the background, using the official PostgreSQL 18 image |

:::note The data path changed in the postgres:18 image
Images for PostgreSQL 17 and older stored data in `/var/lib/postgresql/data`. From the 18
image on, data lives in a version-specific folder under `/var/lib/postgresql`, so you mount
the volume at `/var/lib/postgresql`. Old tutorials that mount `.../data` on an 18 image will
cause a start-up error.
:::

Open psql inside the container:

```bash
docker exec -it pg18 psql -U postgres
```

Most projects describe the database in a `compose.yaml` file instead, so the whole team
starts the same setup with `docker compose up -d`:

```yaml
services:
  db:
    image: postgres:18
    environment:
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: devpass
      POSTGRES_DB: shop          # create this database on first start
    ports:
      - "5432:5432"
    volumes:
      - pgdata:/var/lib/postgresql
volumes:
  pgdata:
```

Useful commands: `docker stop pg18`, `docker start pg18`, `docker logs pg18`, and
`docker rm -f pg18` to delete the container (the volume, and your data, stay until you run
`docker volume rm pg18data`).

### Option 2: macOS

**Postgres.app** is the friendliest choice: download it, drag it to Applications, open it and
click **Initialize**. A server starts with a database named after your macOS user. Add its
command-line tools to your PATH (the app's documentation gives the one-line command) so
`psql` works in Terminal.

**Homebrew** is the choice if you prefer the terminal:

```bash
brew install postgresql@18
brew services start postgresql@18     # start now and at every login
psql postgres                         # connect to the default "postgres" database
```

Versioned Homebrew formulas are "keg-only", which means `psql` may not be on your PATH. If
the shell says `command not found: psql`, add the formula's `bin` folder:

```bash
echo 'export PATH="$(brew --prefix postgresql@18)/bin:$PATH"' >> ~/.zshrc
source ~/.zshrc
```

With both Postgres.app and Homebrew, your macOS username becomes a database superuser that
logs in without a password from your own machine.

### Option 3: Windows

Use the **interactive installer by EDB**, linked from the official PostgreSQL download page.
It installs the server as a Windows service, the **psql** command-line tool (look for "SQL
Shell (psql)" in the Start menu), **pgAdmin** and Stack Builder (for extras). During setup you
choose a password for the `postgres` superuser and the port (keep 5432). Write the password
down; you'll need it every time you connect.

Alternatives: run the Docker command from Option 1 with Docker Desktop, or install Ubuntu
under **WSL2** (Windows Subsystem for Linux) and follow Option 4 inside it.

### Option 4: Linux

Distribution packages are often a version or two behind. The PostgreSQL project runs its own
package repositories (PGDG) with every current version. On Debian or Ubuntu:

```bash
sudo apt install -y postgresql-common
sudo /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh   # adds the PGDG repository
sudo apt install -y postgresql-18
sudo -u postgres psql                                         # connect as the postgres user
```

On Fedora, RHEL, Rocky or Alma Linux, the PostgreSQL download page gives the matching `dnf`
commands for the PGDG repository. Linux packages create an operating-system user called
`postgres`, and by default only that OS user can log in as the database user `postgres`
(this is called **peer authentication**). That's why the command uses `sudo -u postgres`.

### Option 5: A free managed database in the cloud

A **managed** database runs on a provider's servers; you just get a connection string.
Two popular services have free tiers that are plenty for learning:

| Service | What you get |
|---|---|
| **Neon** | Serverless PostgreSQL that scales to zero, instant database **branches** (copy a database in a second, great for testing) |
| **Supabase** | PostgreSQL plus authentication, file storage, auto-generated APIs and a web table editor |

Both give you a connection string like this one (fake values):

```text
postgresql://app_user:Abc123xyz@ep-quiet-sun-123456.aws.neon.tech/shop?sslmode=require
```

The `sslmode=require` at the end tells the client to encrypt the connection with TLS, which
cloud databases insist on. Free tiers change often, so check each provider's current limits.

:::warning Never commit a connection string with a real password
Put connection strings in environment variables or a `.env` file that is listed in
`.gitignore`. A password pushed to a public repository is found by bots within minutes.
:::

## Connecting with psql

:::eli10 A walkie-talkie to the database
psql is a plain text walkie-talkie. You type a message (SQL), press Enter, and the database
talks back with a table of text. No buttons, no colours, but it works everywhere, it's fast,
and every PostgreSQL expert uses it.
:::

**psql** is PostgreSQL's official command-line client. It's installed with the server (and
can be installed alone as the "client" package). To connect, psql needs five things:

| Setting | Flag | Environment variable | Default |
|---|---|---|---|
| Host (which machine) | `-h` | `PGHOST` | local socket, or `localhost` on Windows |
| Port | `-p` | `PGPORT` | `5432` |
| User | `-U` | `PGUSER` | your operating-system username |
| Database | `-d` | `PGDATABASE` | same as the user name |
| Password | (prompted) | `PGPASSWORD` | none |

Three equivalent ways to connect to a local `shop` database as user `postgres`:

```bash
# 1. flags
psql -h localhost -p 5432 -U postgres -d shop

# 2. a connection string (URI); quote it so the shell leaves it alone
psql "postgresql://postgres:devpass@localhost:5432/shop"

# 3. environment variables (handy in scripts and CI)
export PGHOST=localhost PGUSER=postgres PGDATABASE=shop
psql
```

:::tip Store passwords in ~/.pgpass, not on the command line
A password in a command ends up in your shell history. Instead, create `~/.pgpass` with lines
in the form `host:port:database:user:password` (for example
`localhost:5432:*:postgres:devpass`) and run `chmod 600 ~/.pgpass`. psql reads it
automatically. On Windows the file is `%APPDATA%\postgresql\pgpass.conf`.
:::

Once connected you see a **prompt** with the database name. `=#` means you are a superuser;
`=>` means a normal user. Type SQL, end it with a semicolon, press Enter:

```psql
psql (18.1)
Type "help" for help.

shop=# SELECT name, price FROM products WHERE price > 900;
     name      |  price
---------------+---------
 Laptop Pro 14 | 1499.00
 Laptop Air 13 |  999.00
(2 rows)

shop=#
```

If you forget the semicolon, psql waits for more and the prompt changes to `shop-#`. Type `;`
and press Enter to finish the statement. Press `Ctrl+C` to cancel what you've typed.

### Meta-commands: psql's own shortcuts

Commands that start with a **backslash** are **meta-commands**. psql handles them itself
(they are not SQL and don't need a semicolon). These are the ones you'll use every day:

| Command | What it does |
|---|---|
| `\?` | List all meta-commands |
| `\h SELECT` | SQL syntax help for a statement |
| `\l` | List databases |
| `\c shop` | Connect to (switch to) another database |
| `\conninfo` | Show which database, user, host and port you're connected to |
| `\dt` | List tables in the current schema search path |
| `\d customers` | Describe a table: columns, types, indexes, foreign keys |
| `\dn` | List schemas (namespaces) |
| `\df` | List functions |
| `\du` | List roles (users) |
| `\x` | Toggle expanded display (one column per line, great for wide rows) |
| `\timing` | Toggle showing how long each statement took |
| `\i file.sql` | Run the SQL in a file |
| `\e` | Open the last query in your text editor; it runs when you save and quit |
| `\q` | Quit psql (or press `Ctrl+D`) |

Here is a short session using several of them:

```psql
shop=# \dt
             List of tables
 Schema |    Name     | Type  |  Owner
--------+-------------+-------+----------
 public | categories  | table | postgres
 public | customers   | table | postgres
 public | employees   | table | postgres
 public | order_items | table | postgres
 public | orders      | table | postgres
 public | products    | table | postgres
 public | reviews     | table | postgres
(7 rows)

shop=# \d customers
                         Table "public.customers"
  Column   |  Type   | Collation | Nullable |           Default
-----------+---------+-----------+----------+------------------------------
 id        | integer |           | not null | generated always as identity
 name      | text    |           | not null |
 email     | text    |           | not null |
 city      | text    |           |          |
 country   | text    |           | not null |
 joined_on | date    |           | not null |
Indexes:
    "customers_pkey" PRIMARY KEY, btree (id)
    "customers_email_key" UNIQUE CONSTRAINT, btree (email)
Referenced by:
    TABLE "orders" CONSTRAINT "orders_customer_id_fkey" FOREIGN KEY (customer_id) …
    TABLE "reviews" CONSTRAINT "reviews_customer_id_fkey" FOREIGN KEY (customer_id) …

shop=# \x
Expanded display is on.
shop=# SELECT * FROM customers WHERE id = 1;
-[ RECORD 1 ]----------------
id        | 1
name      | Asha Patel
email     | asha@example.com
city      | Mumbai
country   | India
joined_on | 2024-01-15

shop=# \timing
Timing is on.
shop=# SELECT count(*) FROM orders;
 count
-------
    28
(1 row)

Time: 0.412 ms
```

### The SQL behind the meta-commands

Meta-commands are shortcuts for ordinary queries against PostgreSQL's **system catalogs**,
the internal tables where the database describes itself. That means you can get the same
information anywhere SQL runs, including the playground and your app. The standard,
portable way is the `information_schema`:

```sql
-- roughly what \dt shows
SELECT table_schema, table_name
FROM information_schema.tables
WHERE table_schema = 'public'
ORDER BY table_name;
```
```text
 table_schema | table_name
--------------+-------------
 public       | categories
 public       | customers
 public       | employees
 public       | order_items
 public       | orders
 public       | products
 public       | reviews
(7 rows)
```

```sql
-- roughly the column part of \d products
SELECT column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_name = 'products'
ORDER BY ordinal_position;
```
```text
 column_name | data_type | is_nullable | column_default
-------------+-----------+-------------+----------------
 id          | integer   | NO          |
 name        | text      | NO          |
 category_id | integer   | YES         |
 price       | numeric   | NO          |
 stock       | integer   | NO          | 0
 added_on    | date      | NO          |
(6 rows)
```

```sql
-- roughly what \l and \dn show
SELECT datname FROM pg_database ORDER BY datname;
SELECT schema_name FROM information_schema.schemata ORDER BY schema_name;
```
```text
  datname
-----------
 postgres
 template0
 template1
(3 rows)

    schema_name
--------------------
 information_schema
 pg_catalog
 pg_toast
 public
(4 rows)
```

:::tip See the SQL psql runs
Start psql with `psql -E` (or run `\set ECHO_HIDDEN on`) and every meta-command prints the
catalog query it runs. It's a great way to learn the system catalogs.
:::

### Running SQL files

Real projects keep SQL in files. You can run a file from your shell or from inside psql:

```bash
psql -d shop -f setup.sql                         # from the shell
psql -d shop -v ON_ERROR_STOP=1 -f setup.sql      # stop at the first error (use this!)
```

```psql
shop=# \i setup.sql
```

By default psql keeps going after an error, which can leave a half-applied script. `ON_ERROR_STOP=1`
makes it stop and exit with a failure code, which is what you want in scripts and CI.

### A .psqlrc for comfort

psql runs the file `~/.psqlrc` every time it starts. A small one makes life nicer:

```psql
\set QUIET 1
\pset null '∅'
\x auto
\timing on
\set ON_ERROR_ROLLBACK interactive
\set HISTSIZE 10000
\set PROMPT1 '%n@%/%R%# '
\set QUIET 0
```

| Line | Effect |
|---|---|
| `\pset null '∅'` | Shows `NULL` as `∅`, so you can tell it apart from an empty string |
| `\x auto` | Switches to expanded display only when rows are too wide for the screen |
| `\timing on` | Always show how long statements take |
| `ON_ERROR_ROLLBACK interactive` | In an interactive transaction, a typo doesn't ruin the whole transaction |
| `PROMPT1` | Prompt shows `user@database=#` |

## GUI Tools

:::eli10 Remote control vs touchscreen
psql is like controlling a TV with typed codes. A GUI tool is a touchscreen: you click a
table to see its rows, edit a cell, and draw diagrams. Both control the same TV.
:::

A graphical client is great for browsing data and exploring a schema you don't know. They
all connect with the same five settings (host, port, user, database, password).

| Tool | Platforms | Cost | Good at |
|---|---|---|---|
| **pgAdmin 4** | Windows, macOS, Linux, web | Free | The official PostgreSQL admin tool: server settings, roles, backups, query tool with plan viewer |
| **DBeaver** (Community) | Windows, macOS, Linux | Free (paid Pro) | Works with almost every database, ER diagrams, data export |
| **TablePlus** | macOS, Windows, Linux | Free tier, paid licence | Fast, clean, native feel; spreadsheet-like editing |
| **DataGrip** | Windows, macOS, Linux | Paid (JetBrains) | Smart SQL completion and refactoring, great for heavy SQL work |
| **VS Code extensions** | Wherever VS Code runs | Free | Microsoft's PostgreSQL extension or SQLTools: query right next to your code |
| **Postico** | macOS | Free trial, paid | Simple, pleasant macOS-native PostgreSQL client |

:::warning GUIs make dangerous clicks easy
Editing a cell in a GUI runs an `UPDATE` immediately on whatever database you're connected
to. Many developers have "fixed" production by mistake. Give production connections a red
colour or a read-only flag (most tools support both), and keep auto-commit in mind.
:::

## Creating a Database and a User

:::eli10 A new notebook and a key for it
The server is a library building. You'll add a new notebook (a **database** called `shop`)
and cut a key (a **user** called `shop_app`) that opens only that notebook. The head librarian
(`postgres`, the superuser) keeps the master key for emergencies.
:::

The `postgres` superuser can do anything, including deleting every database. Apps should
never connect as a superuser. Instead, create a dedicated **role** that can log in. In
PostgreSQL, users and groups are both called **roles**; a role with the `LOGIN` attribute is
what other databases call a user.

These statements need a real server (the playground can't create databases), so they're
shown, not run. Connect as `postgres` and run:

```pgsql
-- 1. a login role for the application
CREATE ROLE shop_app WITH LOGIN PASSWORD 'change-me-please';

-- 2. a database owned by that role
CREATE DATABASE shop OWNER shop_app;
```

Making `shop_app` the **owner** of the database means it can create tables in that
database's `public` schema. (Since PostgreSQL 15, ordinary users can no longer create tables
in another owner's `public` schema by default, which is a security improvement. Volume 3,
chapter 10 covers roles and permissions in depth.)

Now connect as the new user to the new database:

```bash
psql -h localhost -U shop_app -d shop
```

```psql
shop=> \conninfo
You are connected to database "shop" as user "shop_app" on host "localhost" (address "::1")
at port "5432".
```

The prompt ends in `=>`, not `=#`: you are a normal user now. Good.

:::note template0, template1 and postgres
A fresh server already has three databases. `postgres` is an empty default database for
connecting to. `template1` is copied every time you run `CREATE DATABASE`, so anything you put
in it appears in new databases. `template0` is a pristine backup template that must never be
changed. You'll see all three in `\l`.
:::

## Loading the Sample Shop Data

The sample database is one SQL script, `shop.sql`. It creates the seven tables and inserts
all the rows. It sits next to these PDFs, and you can download it from
`https://learninglab.abhaydarji.com/downloads/shop.sql`. Save it to a folder, open a terminal
there, and load it into your new database:

```bash
curl -O https://learninglab.abhaydarji.com/downloads/shop.sql
```

```bash
psql -h localhost -U shop_app -d shop -v ON_ERROR_STOP=1 -f shop.sql
```

With Docker, pipe the file into the container instead (`-i` keeps standard input open):

```bash
docker exec -i pg18 psql -U postgres -d shop -v ON_ERROR_STOP=1 < shop.sql
```

psql prints a line for each statement (`CREATE TABLE`, `INSERT 0 12`, …). To check the load,
compare the row counts with this query, which also works in the playground:

```sql
SELECT (SELECT count(*) FROM customers)   AS customers,
       (SELECT count(*) FROM products)    AS products,
       (SELECT count(*) FROM orders)      AS orders,
       (SELECT count(*) FROM order_items) AS order_items;
```
```text
 customers | products | orders | order_items
-----------+----------+--------+-------------
        12 |       20 |     28 |          42
(1 row)
```

If you want to start over, drop and recreate the database (connected to a *different*
database, such as `postgres`, because you can't drop the one you're connected to):

```pgsql
DROP DATABASE shop;
CREATE DATABASE shop OWNER shop_app;
```

## Under the Hood: What You Just Installed

:::concept Clusters, data directories and config files
A PostgreSQL installation runs one **cluster**: one server process managing one **data
directory** (often called `PGDATA`). A cluster contains several databases, which are fully
separate: a query in `shop` can't read tables in another database directly. Roles, however,
belong to the whole cluster, so `shop_app` exists in every database (it just has no rights in
the others).

Inside the data directory:

- `base/` holds one folder per database, and inside it one or more files per table and
  index, made of **8 KB pages** (Volume 3, chapter 1).
- `pg_wal/` holds the **write-ahead log**, the change journal that makes commits durable.
- `postgresql.conf` holds settings such as `port`, `max_connections` and `shared_buffers`.
- `pg_hba.conf` (host-based authentication) decides **who may connect from where, and how
  they must prove it**: password (`scram-sha-256`), peer (OS user), certificate, and so on.

You can ask the server where things are and how it's configured with `SHOW data_directory;`
and `SHOW config_file;`, or query `pg_settings`:
:::

```sql
SELECT name, setting, unit
FROM pg_settings
WHERE name IN ('port', 'max_connections', 'shared_buffers', 'TimeZone');
```
```text
      name       | setting | unit
-----------------+---------+------
 max_connections | 100     |
 port            | 5432    |
 shared_buffers  | 16384   | 8kB
 TimeZone        | UTC     |
(4 rows)
```

`shared_buffers` is shown in units of 8 kB pages, so `16384` means 128 MB, PostgreSQL's
default memory cache. A real server reports its own values. You'll learn to tune these in
Volume 3, chapter 13.

## Troubleshooting Connections

Most setup problems are one of these. Read the error message carefully; PostgreSQL's errors
are usually precise.

| Error message (shortened) | What it means | Fix |
|---|---|---|
| `command not found: psql` | The client tools aren't on your PATH | Add the `bin` folder (Homebrew, Postgres.app) or use `docker exec` |
| `Connection refused` … `port 5432` | No server is listening there | Start the server (`brew services start`, `docker start pg18`), check the port |
| `password authentication failed for user` | Wrong password, or wrong user | Check the password; in Docker it's `POSTGRES_PASSWORD` from the first start |
| `role "abhay" does not exist` | psql used your OS username by default | Pass `-U postgres` (or create that role) |
| `database "abhay" does not exist` | psql defaulted the database name to the user name | Pass `-d postgres` or `-d shop` |
| `Peer authentication failed` | Linux expects the OS user to match the database user | Use `sudo -u postgres psql`, or connect with `-h localhost` to use a password |
| `address already in use` | Another PostgreSQL already uses port 5432 | Stop the other one or map another port, e.g. `-p 5433:5432` |

:::warning Changing POSTGRES_PASSWORD later does nothing
The Docker image reads `POSTGRES_PASSWORD` (and `POSTGRES_USER`, `POSTGRES_DB`) **only the
first time**, when the data volume is empty. If you change it later, the old password still
applies. Either change the password with `ALTER ROLE postgres PASSWORD '…';` or delete the
volume and start again.
:::

## Practice

:::question Q1. Why can't you use \dt in the browser playground?
**Answer:** `\dt` is a **psql meta-command**, a feature of the psql program, not SQL. psql
turns it into a query against the system catalogs. The playground runs SQL directly, so you
use the equivalent query, for example `SELECT table_name FROM information_schema.tables
WHERE table_schema = 'public';`.
:::

:::question Q2. What does each part of this connection string mean?
```text
postgresql://report_user:s3cret@db.internal:6543/analytics?sslmode=require
```
**Answer:** User `report_user`, password `s3cret`, host `db.internal`, port `6543` (not the
default 5432), database `analytics`, and `sslmode=require` means the connection must be
encrypted with TLS.
:::

:::question Q3. Your app connects as the postgres superuser. Why is that a bad idea?
**Answer:** A superuser bypasses every permission check. Any bug or SQL injection in the app
could then read every database, drop tables, or even run commands on the server. Apps should
use a dedicated role with only the rights they need (least privilege).
:::

:::question Q4. What is the difference between the prompts shop=# and shop=> and shop-#?
**Answer:** `shop=#` means you're connected to `shop` as a superuser. `shop=>` means a normal
(non-superuser) role. `shop-#` means psql is waiting for the rest of a statement, usually
because you haven't typed the closing semicolon yet.
:::

:::question Q5. Why should scripts run psql with -v ON_ERROR_STOP=1?
**Answer:** By default psql reports an error and carries on with the next statement, which
can leave a database half-set-up while the command still "succeeds". With `ON_ERROR_STOP=1`
psql stops at the first error and exits with a non-zero code, so a CI job or deploy script
fails loudly.
:::

:::question Q6. How often does PostgreSQL release a major version, and how long is each supported?
**Answer:** One major version per year (usually September), each supported for five years.
Minor releases (for example 18.2) contain only bug and security fixes and come out roughly
every three months; you should always apply them.
:::

:::question Q7. What does this return in the playground?
```sql
SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public';
```
**Answer:** `7`, the seven tables of the sample shop database: categories, customers,
employees, order_items, orders, products and reviews.
:::

:::exercise Describe a table without psql
A teammate on the website can't use `\d`. They need the columns of the `orders` table, with
each column's type and whether it may be NULL. Write the query.

**Solution**

```sql
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'orders'
ORDER BY ordinal_position;
```
```text
 column_name |        data_type         | is_nullable
-------------+--------------------------+-------------
 id          | integer                  | NO
 customer_id | integer                  | NO
 status      | text                     | NO
 ordered_at  | timestamp with time zone | NO
 shipped_at  | timestamp with time zone | YES
(5 rows)
```

`information_schema` is part of the SQL standard, so this query also works (with small
differences) on MySQL and SQL Server. `ordinal_position` keeps the columns in their
defined order.
:::

:::exercise Set up a team database with Docker Compose
Your team wants everyone to run the same local database: PostgreSQL 18, a database called
`shop`, a password from an environment variable, data kept between restarts, and the sample
script loaded automatically the first time. Write the `compose.yaml`.

**Solution**

```yaml
services:
  db:
    image: postgres:18
    environment:
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: ${DB_PASSWORD:?set DB_PASSWORD in .env}
      POSTGRES_DB: shop
    ports:
      - "5432:5432"
    volumes:
      - pgdata:/var/lib/postgresql
      - ./shop.sql:/docker-entrypoint-initdb.d/01-shop.sql:ro
volumes:
  pgdata:
```

The official image runs every `.sql` file in `/docker-entrypoint-initdb.d/` **once**, when
the data volume is empty, against `POSTGRES_DB`. The `${DB_PASSWORD:?…}` syntax makes Compose
refuse to start if the variable is missing, so nobody accidentally runs with a blank
password. To reload the data, run `docker compose down -v` (which deletes the volume) and
start again.
:::

:::exercise Check your server's settings
After installing, you want to confirm the port, the maximum number of connections, the time
zone and the text encoding. Write one query that shows them, then explain what you would
expect to see on a fresh install.

**Solution**

```sql
SELECT name, setting
FROM pg_settings
WHERE name IN ('port', 'max_connections', 'TimeZone', 'server_encoding')
ORDER BY name;
```
```text
      name       | setting
-----------------+---------
 TimeZone        | UTC
 max_connections | 100
 port            | 5432
 server_encoding | UTF8
(4 rows)
```

On a fresh server you would typically see port `5432`, `max_connections` `100`, encoding
`UTF8`, and a time zone taken from the machine or container at install time (`Etc/UTC` in
Docker). The playground shows its own values. Chapter 6 explains why the time zone matters.
:::

:::remember
- PostgreSQL is free, standard, reliable and feature-rich; this series targets version 18, with a new major version each year and five years of support for each.
- The browser playground (PGlite) needs no install: every sql block starts fresh, one session, no psql meta-commands.
- Install with Docker (`postgres:18`, mount the volume at `/var/lib/postgresql`), Postgres.app or Homebrew, the EDB installer on Windows, PGDG packages on Linux, or use Neon or Supabase.
- psql connects with host, port, user, database and password, as flags, a connection string or PG* environment variables; keep passwords in ~/.pgpass or env vars.
- Meta-commands (\l \c \dt \d \dn \df \x \timing \i \e \q) are psql shortcuts for catalog queries; information_schema gives the same answers in plain SQL.
- Apps connect as a dedicated LOGIN role that owns its database, never as the postgres superuser.
- Load scripts with `psql -v ON_ERROR_STOP=1 -f file.sql` so errors stop the run.
- Most connection errors are a stopped server, a wrong port, a wrong user or database name, or a wrong password.
:::
