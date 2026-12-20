# What Is a Database

:::goals
- Explain the difference between data and information with everyday examples
- List the six problems a database solves that a file, spreadsheet or JSON file cannot
- Describe what a DBMS is and how a database server and its clients talk to each other
- Place the database correctly in a web app: browser → API server → database
- Run your first SQL statements and see real results from the sample shop database
- Tell the short story of databases from paper files to cloud and NewSQL systems
- Define the core words: table, row, column, query, schema, index, transaction and CRUD
:::

## Data and Information

:::eli10 Data is the ingredients, information is the meal
Imagine a box of LEGO bricks dumped on the floor. Each brick is a piece of **data**: a red
2x4, a blue 1x2. On its own, a single brick tells you almost nothing. When you sort the
bricks and build a little house, the bricks now *mean* something: "this is a house with a
red roof". That is **information**. A database is the tidy LEGO storage box with labelled
drawers, so you can find the right bricks quickly and build answers out of them.
:::

**Data** is raw facts: `42`, `"Mumbai"`, `2025-01-05`, `true`. **Information** is data that
has been organised and given context so that it answers a question: "Asha from Mumbai has
placed 4 orders since January".

| Data (raw facts) | Information (facts with meaning) |
|---|---|
| `1499.00` | The most expensive product costs 1,499.00 |
| `2025-01-05`, `2025-02-02`, `2025-05-03` | Asha orders roughly every one to three months |
| `0` | Phone Lite is out of stock, so we should reorder it |

Every app you have ever built as a frontend developer shows information. A shopping cart
badge saying **3**, a "Hi, Asha" greeting, a list of orders sorted by date: all of it is
data that someone stored, then picked out and arranged. The job of a **database** is to
keep that data safe and to hand it back, quickly and correctly, whenever someone asks a
question.

A **database** is an organised collection of data that is stored so it can be found,
changed and protected easily. That definition is broad on purpose. A paper address book is
technically a database. In software, though, "database" almost always means data managed
by a special program called a **database management system**, which we meet in a moment.

## Why Not Just Use a File?

You already know how to store data. In JavaScript you might keep a list of customers in an
array and save it as a JSON file. For a to-do app on your own laptop, that is fine. So why
do companies run complex database software instead?

:::eli10 A notebook on the classroom table
Picture one notebook on a table where the whole class writes down who borrowed which
football. If two kids write at the same moment, their words get scribbled over each other.
If someone spills juice, the pages are gone. If the teacher asks "who has borrowed more than
three balls this month?", someone has to read every page by hand. And anyone can rip out a
page. A database is like giving the notebook to a careful librarian who lets one person
write at a time, keeps a photocopy, can answer questions in seconds, and only lets the right
people see the pages.
:::

Here is the "JSON file as a database" idea in plain JavaScript. It looks harmless:

```js
// Our "database": an array we would save to customers.json
let customers = [
  { id: 1, name: "Asha Patel", city: "Mumbai" },
  { id: 2, name: "Ben Carter", city: "London" },
];

// Two requests arrive at the same time. Each one reads the file...
const copyForRequestA = structuredClone(customers);
const copyForRequestB = structuredClone(customers);

// ...each changes its own copy...
copyForRequestA.push({ id: 3, name: "Chen Wei", city: "Shanghai" });
copyForRequestB.push({ id: 3, name: "Diana Lopez", city: "Madrid" });

// ...and each writes the whole file back. The last write wins.
customers = copyForRequestA;
customers = copyForRequestB;

console.log(customers.map((c) => c.name));
// → [ 'Asha Patel', 'Ben Carter', 'Diana Lopez' ]   Chen Wei has silently vanished
```

Chen Wei signed up, saw a success message, and was then wiped out by a request that started
at the same moment. Nobody got an error. This is called a **lost update**, and it is only
the first of several problems.

### The six problems a database solves

| Problem | What goes wrong with a plain file | What a database does instead |
|---|---|---|
| **Concurrency** | Two writers overwrite each other (the lost update above) | Lets thousands of users read and write at once without clobbering each other |
| **Integrity** | Nothing stops `price: -5` or an order for a customer who does not exist | Rules (called constraints) refuse bad data |
| **Querying** | To answer a question you load everything and loop in code | You ask a question in SQL and get just the answer |
| **Durability** | A crash halfway through writing leaves a corrupt or half-written file | A confirmed change survives power cuts and crashes |
| **Size** | A 20 GB JSON file cannot be loaded into memory | Data lives on disk in pages; only the needed pages are read |
| **Security** | Whoever can open the file can read and change all of it | Users, passwords and permissions down to single tables or rows |

A spreadsheet (Excel, Google Sheets) helps with *querying* a little, because you can sort
and filter. It still fails at the rest: two people editing offline, no rules that stop
someone typing "abc" in the price column, and it slows to a crawl past a few hundred
thousand rows.

Let's see two of these powers in real SQL. Every grey box marked `sql` in this book runs on
a real PostgreSQL database. On the Learning Lab website you can press **Run** and edit it.
Don't worry about understanding every word yet; just look at what happens.

**Integrity.** The sample shop database has a rule that a product's price can never be
negative. Watch it refuse a bad row:

```sql
-- expect: error
INSERT INTO products (name, price, added_on)
VALUES ('Broken Gadget', -5.00, '2025-01-01');
```
```text
ERROR:  new row for relation "products" violates check constraint "products_price_check"
DETAIL:  Failing row contains (21, Broken Gadget, null, -5.00, 0, 2025-01-01).
```

The database said no, and the bad data never got in. With a JSON file, the negative price
would have been saved and discovered weeks later as a strange total in a report.

**Querying.** "Which products are out of stock?" is one short sentence:

```sql
SELECT name, stock
FROM products
WHERE stock = 0;
```
```text
    name    | stock
------------+-------
 Phone Lite |     0
 Desk Lamp  |     0
(2 rows)
```

In JavaScript you would load every product, then call `.filter()`. With 20 products that
is fine. With 20 million products it means moving gigabytes across the network for two
rows. The database reads only what it needs and sends back only the answer.

:::note Files are still useful
Databases store their data in files too. The difference is that a database program sits
in front of those files and controls every read and write. Plain files are still the right
choice for configuration, logs and images. Don't put large images or videos *inside* a
database; store them in file or object storage (like Amazon S3) and keep the link in the
database.
:::

## The DBMS: The Librarian Program

:::eli10 The library and the librarian
A library has two parts: the **books on the shelves** and the **librarian**. You never walk
into the back room and dig through boxes yourself. You ask the librarian, "Do you have any
books about space?", and they find them, check them out to you, and make sure nobody tears
pages out. The books are the **database**. The librarian is the **DBMS**.
:::

A **DBMS (Database Management System)** is the software that stores the data and controls
every access to it. PostgreSQL, MySQL, SQLite, Oracle, SQL Server and MongoDB are all DBMSs.
People often say "database" when they mean the DBMS ("we use the Postgres database"), and
that is fine in conversation. Strictly:

- the **database** is the organised data itself (your customers, products and orders);
- the **DBMS** is the program that manages it;
- a **database server** is a running copy of that program, usually on its own machine,
  waiting for requests.

A DBMS does much more than read and write files. It:

1. **Understands a language** (SQL) so you can ask questions instead of writing loops.
2. **Plans** the fastest way to answer each question.
3. **Enforces rules** you defined (no negative prices, every email unique).
4. **Coordinates** many users at once so they don't overwrite each other.
5. **Logs every change** before it happens, so it can recover after a crash.
6. **Checks permissions** for every request.
7. **Keeps itself healthy**: cleaning up old data versions, collecting statistics, making
   backups possible.

One PostgreSQL server can hold several separate databases. In this series the main one is
called `shop`.

## Servers and Clients

:::eli10 The kitchen and the waiters
In a restaurant, the **kitchen** (the server) has all the food and the cooks. **Waiters**
(clients) take orders from tables, walk to the kitchen, hand in a ticket, and bring back the
plate. The kitchen never walks out to the tables. Many waiters can send tickets at the same
time, and the kitchen keeps track of them all.
:::

Most databases you will use in production are **client-server** systems:

- The **database server** is a long-running program (for PostgreSQL the main process is
  called `postgres`) that owns the data files. It listens on a network **port**, a numbered
  door on the machine. PostgreSQL's default port is **5432**.
- A **client** is any program that connects to that port and sends requests. Your API
  server is a client. So is `psql` (the command-line tool you will meet in chapter 4), a GUI
  like DBeaver, or a migration tool.

```mermaid
flowchart LR
  A["psql in your terminal"] -->|"SQL over TCP port 5432"| D["PostgreSQL server"]
  B["Node.js API server"] -->|"SQL over TCP port 5432"| D
  C["GUI tool like DBeaver"] -->|"SQL over TCP port 5432"| D
  D -->|"reads and writes"| E["Data files on disk"]
```

A client opens a **connection** (like a phone call that stays open), proves who it is with
a username and password, and then sends SQL text. The server sends back rows or an error.
A connection string bundles those details into one line, in a URL format you already know
from the web:

```text
postgresql://app_user:secret@db.example.com:5432/shop
            └──user──┘└pass┘ └────host─────┘ └port┘└db┘
```

:::note Not every database is a server
**SQLite** and **DuckDB** are *embedded* databases: a library that runs inside your app's
process and stores everything in one file. There is no server and no network. Your phone
uses SQLite in almost every app. The PostgreSQL in the Learning Lab website is also embedded
(a WebAssembly build called PGlite running inside your browser tab). Chapter 2 compares the
families.
:::

## SQL: The Language You Speak

:::eli10 Ordering food, not cooking it
When you order a pizza you say **what** you want: "a large margherita with extra cheese".
You don't tell the cook how to knead the dough or what temperature the oven should be. SQL
works the same way. You describe **what** answer you want, and the database figures out
**how** to get it.
:::

**SQL** (Structured Query Language, said "S-Q-L" or "sequel") is the standard language for
talking to relational databases. It is **declarative**: you describe the result, not the
steps. JavaScript is mostly **imperative**: you write the steps.

Here is the same question, "names and prices of products under 20, cheapest first", in both
styles. First JavaScript, which you could run right now:

```js
const products = [
  { name: "USB-C Cable", price: 12.99 },
  { name: "Laptop Air 13", price: 999.0 },
  { name: "Stars Over Lisbon", price: 15.5 },
  { name: "The Silent Harbor", price: 18.99 },
];

const cheap = products
  .filter((p) => p.price < 20) // keep the rows we want
  .sort((a, b) => a.price - b.price) // put them in order
  .map((p) => `${p.name}: ${p.price}`); // pick what to show

console.log(cheap);
```

You chose the order of operations: filter, then sort, then map. Now SQL:

```sql
SELECT name, price
FROM products
WHERE price < 20
ORDER BY price;
```
```text
       name        | price
-------------------+-------
 USB-C Cable       | 12.99
 Stars Over Lisbon | 15.50
 The Silent Harbor | 18.99
(3 rows)
```

You never said *how* to find those rows. If the table had an index on `price` (you'll
meet indexes below), PostgreSQL might jump straight to the cheap end. If the table were tiny,
it might just read everything. The **query planner** chooses, and it often chooses better
than a hand-written loop would.

### The four kinds of SQL statements

SQL is one language, but its statements fall into groups. You will hear these short names:

| Group | Stands for | What it does | Example keywords |
|---|---|---|---|
| **DQL** | Data Query Language | Reads data | `SELECT` |
| **DML** | Data Manipulation Language | Changes rows | `INSERT`, `UPDATE`, `DELETE` |
| **DDL** | Data Definition Language | Creates and changes structure | `CREATE TABLE`, `ALTER TABLE`, `DROP` |
| **DCL / TCL** | Data Control / Transaction Control | Permissions and transactions | `GRANT`, `REVOKE`, `BEGIN`, `COMMIT` |

Many people lump DQL into DML. The names matter less than the idea: some statements read,
some change rows, some change the shape of the database.

:::tip SQL style used in this series
SQL keywords are not case-sensitive: `select`, `SELECT` and `SeLeCt` all work. This series
writes keywords in UPPERCASE and table and column names in lowercase `snake_case`, because
it makes queries easy to scan. A statement ends with a semicolon `;`.
:::

## Where a Database Sits in a Web App

As a frontend developer you have called `fetch("/api/orders")` many times. Here is what
happens on the other side of that call.

:::eli10 The bank teller window
At a bank you don't walk into the vault. You talk to a teller through a window. The teller
checks your ID, decides what you are allowed to do, goes to the vault, and hands you only
your own money. The **browser** is you, the **API server** is the teller, and the
**database** is the vault.
:::

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API server
  participant D as PostgreSQL
  B->>A: GET /api/orders with session cookie
  A->>A: Check who the user is
  A->>D: SELECT id, status FROM orders WHERE customer_id = 1
  D-->>A: 4 rows
  A-->>B: JSON array of 4 orders
```

1. The **browser** sends an HTTP request. It never talks to the database directly.
2. The **API server** (Node.js, Next.js route handler, Express, and so on) works out who the
   user is, checks what they may see, and builds a SQL query.
3. The **database** runs the query and returns rows.
4. The API turns the rows into JSON and sends them back.

On the server, the code looks roughly like this (shown, not run; Volume 4 covers it
properly):

```js
// api/orders.js (Node.js with the "pg" driver)
import pg from "pg";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

export async function getOrders(customerId) {
  const result = await pool.query(
    `SELECT id, status, ordered_at FROM orders
     WHERE customer_id = $1 ORDER BY ordered_at`,
    [customerId] // values are sent separately, never glued into the SQL text
  );
  return result.rows; // an array of plain objects, ready for res.json()
}
```

And here is the query that function sends, run against the sample data for customer 1:

```sql
SELECT id, status, ordered_at
FROM orders
WHERE customer_id = 1
ORDER BY ordered_at;
```
```text
 id |  status   |       ordered_at
----+-----------+------------------------
  1 | delivered | 2025-01-05 10:15:00+00
  4 | delivered | 2025-02-02 18:45:00+00
 12 | shipped   | 2025-05-03 10:00:00+00
 24 | paid      | 2025-10-10 08:20:00+00
(4 rows)
```

:::warning Why the browser must never talk to the database directly
If the browser could connect to PostgreSQL, the database password would be inside your
JavaScript bundle, and anyone could open DevTools, copy it, and run `DELETE FROM orders`.
The API server is the gatekeeper: it holds the credentials, checks permissions, and only
runs queries it chose. (Services such as Supabase *seem* to let the browser query the
database, but they put an API and row-level security rules in between. Volume 3 explains
row-level security.)
:::

## A Short History of Databases

Knowing where databases came from explains why they look the way they do today.

```text
1950s-60s  Files on tape and disk. Every program reads its own file format.
1966       IBM IMS: the hierarchical model, data stored as a tree (built for Apollo).
1969       CODASYL network model: records linked by pointers you follow by hand.
1970       Edgar F. Codd (IBM) publishes the relational model of data.
1974-79    IBM System R invents SEQUEL, later renamed SQL.
1979       Oracle ships the first commercial SQL database.
1986       Postgres project starts at UC Berkeley (successor to Ingres).
1986-87    SQL becomes an ANSI and ISO standard.
1995-96    MySQL released; Postgres gains SQL and is renamed PostgreSQL.
2000       SQLite released (now the most widely deployed database in the world).
2004-07    Google Bigtable and Amazon Dynamo papers: huge-scale, non-relational.
2009       The word "NoSQL" takes off: MongoDB, Redis, Cassandra, CouchDB.
2012+      NewSQL and cloud: Spanner, CockroachDB, Amazon Aurora, serverless Postgres.
2020s      PostgreSQL becomes the default for new apps; vector search for AI arrives.
```

The big ideas in that timeline:

- **Hierarchical and network databases** stored records with pointers to each other. To
  find data you had to know the path ("go to customer, follow the first order pointer,
  then the next one"). If the structure changed, programs broke.
- **Codd's relational model** said: store data in simple tables, link them by *values*
  (a `customer_id` column), and let people ask questions in a high-level language. The
  system decides how to find the data. This separation of *what* from *how* is why SQL
  from the 1980s still works on today's databases.
- **NoSQL** appeared when web companies needed to spread data over thousands of machines
  and wanted flexible, schema-less documents. They gave up some relational features (joins,
  multi-row transactions) for scale and speed of development.
- **NewSQL and distributed SQL** brought SQL and transactions back on top of distributed
  storage, because developers missed them. Meanwhile PostgreSQL kept adding features (JSON,
  full-text search, vector search through extensions) and now covers many jobs that once
  needed a separate NoSQL system.

:::note Why this series centres on PostgreSQL
PostgreSQL is free, open source, extremely reliable, very standard-compliant, and has the
richest feature set of the open-source relational databases. Skills you learn on it transfer
directly to MySQL, SQL Server, SQLite and others. Chapter 4 says more.
:::

## Words You Will Meet

These eight words come up in every chapter. Here is each one in plain words, with a tiny
real example.

### Table, row and column

:::eli10 A table is a class register
Your teacher's attendance register has a **column** for each kind of fact (name, roll
number, date of birth) and a **row** for each student. A database **table** is exactly that:
a grid with named columns, one row per thing.
:::

- A **table** stores one kind of thing: customers, products, orders.
- A **column** (also called a *field* or *attribute*) is one fact about each thing, with a
  fixed type: `name` is text, `price` is a number, `joined_on` is a date.
- A **row** (also called a *record* or *tuple*) is one thing: one customer, one product.

```sql
SELECT id, name, city, country
FROM customers
LIMIT 4;
```
```text
 id |    name     |   city   | country
----+-------------+----------+---------
  1 | Asha Patel  | Mumbai   | India
  2 | Ben Carter  | London   | UK
  3 | Chen Wei    | Shanghai | China
  4 | Diana Lopez | Madrid   | Spain
(4 rows)
```

That result has 4 columns and 4 rows. The words above the dashed line are the column names.

### Query

A **query** is a question you ask the database, written in SQL. Strictly, a query is a
`SELECT`, but people often call any SQL statement a query. Every `sql` box you have seen so
far was a query.

### Schema

The **schema** is the *shape* of the database: which tables exist, which columns each has,
their types and the rules between them. It is the blueprint, not the data. (PostgreSQL also
uses the word *schema* for a folder that groups tables, like `public`. You will meet that
meaning in chapter 8.) You can ask the database to describe its own shape:

```sql
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_name = 'customers'
ORDER BY ordinal_position;
```
```text
 column_name | data_type | is_nullable
-------------+-----------+-------------
 id          | integer   | NO
 name        | text      | NO
 email       | text      | NO
 city        | text      | YES
 country     | text      | NO
 joined_on   | date      | NO
(6 rows)
```

### CRUD

**CRUD** stands for the four things you do with data: **C**reate, **R**ead, **U**pdate,
**D**elete. In SQL those are `INSERT`, `SELECT`, `UPDATE` and `DELETE`. In REST APIs they
usually map to `POST`, `GET`, `PUT`/`PATCH` and `DELETE`. Here is the whole cycle on a
brand-new table. The first line `-- db: empty` asks for an empty database instead of the
shop data:

```sql
-- db: empty
CREATE TABLE pets (
  id   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL,
  kind text NOT NULL
);

INSERT INTO pets (name, kind) VALUES ('Biscuit', 'dog'), ('Mochi', 'cat');  -- Create
UPDATE pets SET kind = 'rabbit' WHERE name = 'Mochi';                      -- Update
DELETE FROM pets WHERE name = 'Biscuit';                                   -- Delete
SELECT * FROM pets;                                                        -- Read
```
```text
CREATE TABLE

INSERT 0 2

UPDATE 1

DELETE 1

 id | name  |  kind
----+-------+--------
  2 | Mochi | rabbit
(1 row)
```

Each statement replies with a short status. `INSERT 0 2` means "inserted 2 rows" (the `0`
is a leftover field that is always zero today). `UPDATE 1` and `DELETE 1` say how many rows
changed. Chapter 9 covers all of these in depth.

### Index

:::eli10 The index at the back of a book
To find "volcano" in a 500-page book you don't read every page; you flip to the index at the
back, which says "volcano: page 213". A database **index** is the same: a sorted lookup
structure that points to where rows live, so the database can jump straight to them.
:::

An **index** makes finding rows by a column much faster, at the cost of extra disk space and
slightly slower writes (the index must be updated too). PostgreSQL creates one automatically
for every primary key and unique column. You can add more:

```sql
CREATE INDEX products_price_idx ON products (price);

SELECT indexname
FROM pg_indexes
WHERE tablename = 'products';
```
```text
CREATE INDEX

     indexname
--------------------
 products_pkey
 products_price_idx
(2 rows)
```

With 20 rows an index makes no visible difference. With 20 million it is the difference
between 2 milliseconds and 20 seconds. Volume 3 spends two chapters on indexes.

### Transaction

:::eli10 All or nothing, like a bank transfer
When you send 50 coins to a friend, two things must happen: 50 leave your account **and**
50 arrive in theirs. If the power goes out between those steps, you'd lose money. A
**transaction** wraps both steps together: either both happen, or neither does.
:::

A **transaction** is a group of statements that succeed or fail as one unit. You start it
with `BEGIN` and finish with `COMMIT` (keep the changes) or `ROLLBACK` (throw them away).
Watch a delete disappear when we roll back:

```sql
BEGIN;
DELETE FROM reviews;                   -- oops, no WHERE: every review deleted
SELECT count(*) FROM reviews;          -- inside the transaction: 0
ROLLBACK;                              -- undo everything since BEGIN
SELECT count(*) FROM reviews;          -- all 18 reviews are back
```
```text
BEGIN

DELETE 18

 count
-------
     0
(1 row)

ROLLBACK

 count
-------
    18
(1 row)
```

Transactions give databases the famous **ACID** guarantees: **A**tomic (all or nothing),
**C**onsistent (rules always hold), **I**solated (concurrent users don't see each other's
half-done work), **D**urable (once committed, it survives a crash). Volume 2 covers
transactions properly and Volume 3 explains how PostgreSQL implements them.

## Under the Hood: What Happens When You Send a Query

:::concept The journey of one SQL statement inside PostgreSQL
When your API sends `SELECT name FROM products WHERE stock = 0`, the server does five steps:

1. **Parse.** Check the grammar and turn the text into a tree. A typo like `SELEC` fails
   here, before anything is touched.
2. **Analyse.** Look up the names: does a table called `products` exist? Does it have a
   `stock` column? What types are they? Do you have permission?
3. **Rewrite.** Expand views and apply rules (for example, row-level security policies).
4. **Plan.** The **planner** considers different ways to get the answer (read the whole
   table, or use an index?) and estimates the cost of each using statistics about the data.
   It picks the cheapest plan.
5. **Execute.** Run the plan, read the needed 8 KB **pages** from memory or disk, and stream
   rows back to the client.

For a change (`INSERT`, `UPDATE`, `DELETE`), PostgreSQL first writes a description of the
change to the **write-ahead log (WAL)** and makes sure that log reaches the disk before it
says "COMMIT" succeeded. If the server crashes, it replays the WAL on restart. That is how
"durable" is achieved without rewriting whole data files on every change.
:::

You can peek at step 4 yourself. `EXPLAIN` shows the plan the planner chose without running
the query:

```sql
EXPLAIN SELECT name FROM products WHERE stock = 0;
```
```text
                       QUERY PLAN
---------------------------------------------------------
 Seq Scan on products  (cost=0.00..1.25 rows=2 width=15)
   Filter: (stock = 0)
(2 rows)
```

"Seq Scan" means "read the table from start to finish" (sequential scan), which is the
right choice for a 20-row table. The numbers are cost estimates in made-up units. You will
learn to read plans in Volume 3; for now, just know the planner exists and you can ask it
what it is thinking.

:::tip A mental model to keep
Think of the database as a **separate, very smart service** your app talks to over the
network. It owns the data, enforces the rules, and answers questions. Your app's job is to
ask good questions (SQL) and handle the answers, not to re-implement filtering, sorting or
locking in JavaScript.
:::

## Practice

:::question Q1. What is the difference between data and information?
**Answer:** Data is raw facts with no context, such as `0` or `2025-02-10`. Information is
data organised to answer a question, such as "Phone Lite is out of stock" or "order 5 was
placed on 10 February and then cancelled". A database stores data so that queries can turn
it into information.
:::

:::question Q2. Name four problems you would hit if a busy web shop stored its orders in one JSON file.
**Answer:** Any four of: **concurrency** (two requests overwrite each other's changes, a
lost update); **integrity** (nothing stops invalid values or orders for missing customers);
**querying** (every question means loading the whole file and looping); **durability** (a
crash mid-write corrupts the file); **size** (the file grows too big for memory);
**security** (anyone who can read the file sees everything, no per-user permissions).
:::

:::question Q3. Is PostgreSQL a database or a DBMS?
**Answer:** PostgreSQL is a **DBMS**: the software that manages databases. A running
PostgreSQL server can hold several **databases** (for example `shop` and `analytics`). In
everyday speech people say "the Postgres database", which is fine, but the distinction helps
when you read documentation: you *create a database* inside a PostgreSQL server.
:::

:::question Q4. What does "SQL is declarative" mean?
**Answer:** You describe **what** result you want (which rows, which columns, which order),
not **how** to compute it step by step. The database's planner chooses the algorithm, for
example whether to scan the whole table or use an index. In JavaScript you write the steps
yourself with loops, `filter` and `sort`.
:::

:::question Q5. Why should a browser never connect directly to PostgreSQL?
**Answer:** The connection needs credentials. If the browser had them, any user could read
them from the JavaScript bundle and run any SQL they like, including reading other users'
data or deleting tables. The API server keeps the credentials secret, checks who the user
is, and runs only the queries it chose, with only that user's data.
:::

:::question Q6. What does this block return, and why?
```sql
BEGIN;
DELETE FROM products WHERE stock = 0;
ROLLBACK;
SELECT count(*) FROM products;
```
**Answer:** `20`. The `DELETE` removes the two out-of-stock products, but only inside the
transaction. `ROLLBACK` throws away every change since `BEGIN`, so the final count sees the
original 20 products.
:::

:::question Q7. Match each word to its meaning: schema, index, transaction, row.
**Answer:** A **schema** is the blueprint of the database (tables, columns, types, rules).
An **index** is a lookup structure that helps find rows quickly, like a book index. A
**transaction** is a group of statements that succeed or fail together. A **row** is one
record in a table, such as one customer.
:::

:::question Q8. What did Codd's relational model change compared with hierarchical databases?
**Answer:** Hierarchical and network databases linked records with physical pointers, so a
program had to know and follow the storage path; changing the structure broke programs.
Codd proposed storing data in simple tables linked by **values** (like `customer_id`) and
asking questions in a high-level language, leaving *how* to find the data to the system.
That separation is what made SQL possible.
:::

:::exercise Count the shop
The shop owner wants to know how big the business is. Using what you have seen in this
chapter, write three queries that return the number of customers, products and orders.

**Solution**

```sql
SELECT count(*) FROM customers;
SELECT count(*) FROM products;
SELECT count(*) FROM orders;
```
```text
 count
-------
    12
(1 row)

 count
-------
    20
(1 row)

 count
-------
    28
(1 row)
```

`count(*)` counts rows. Each query is a separate statement, so you get three small results.
(In chapter 10 you'll learn to get all three in one row.)
:::

:::exercise Prove the rules work
A teammate claims the shop database "doesn't check anything". Show them two rules in
action: (1) try to add a second customer with the existing email `asha@example.com`, and
(2) try to add an order with the status `'lost'`. Then prove the customers table still has
12 rows.

**Solution**

```sql
-- expect: error
INSERT INTO customers (name, email, country, joined_on)
VALUES ('Asha Copy', 'asha@example.com', 'India', '2025-06-01');

INSERT INTO orders (customer_id, status, ordered_at)
VALUES (1, 'lost', '2025-06-01 10:00+00');

SELECT count(*) FROM customers;
```
```text
ERROR:  duplicate key value violates unique constraint "customers_email_key"
DETAIL:  Key (email)=(asha@example.com) already exists.

ERROR:  new row for relation "orders" violates check constraint "orders_status_check"
DETAIL:  Failing row contains (29, 1, lost, 2025-06-01 10:00:00+00, null).

 count
-------
    12
(1 row)
```

The first insert breaks the **unique** rule on `email`; the second breaks a **check** rule
that lists the allowed statuses. Both are refused, and the count proves nothing slipped in.
Rules like these are called **constraints** (chapter 8).
:::

:::exercise Undo a mistake safely
You are about to give every product a 10% price rise, but you want to check the result
before keeping it. Write a block that starts a transaction, raises the prices, shows the
three most expensive products, and then undoes the change.

**Solution**

```sql
BEGIN;
UPDATE products SET price = price * 1.10;
SELECT name, price FROM products ORDER BY price DESC LIMIT 3;
ROLLBACK;
SELECT name, price FROM products ORDER BY price DESC LIMIT 3;
```
```text
BEGIN

UPDATE 20

     name      |  price
---------------+---------
 Laptop Pro 14 | 1648.90
 Laptop Air 13 | 1098.90
 Phone X       |  878.90
(3 rows)

ROLLBACK

     name      |  price
---------------+---------
 Laptop Pro 14 | 1499.00
 Laptop Air 13 |  999.00
 Phone X       |  799.00
(3 rows)
```

Inside the transaction you see the new prices. After `ROLLBACK` the original prices are
back. Wrapping risky changes in `BEGIN` … `ROLLBACK` to preview them is a habit that saves
careers.
:::

:::remember
- Data is raw facts; information is data organised to answer a question.
- Plain files and spreadsheets break down on concurrency, integrity, querying, durability, size and security; databases are built to solve exactly these.
- A DBMS (like PostgreSQL) is the program that manages databases; a database server runs it and clients connect to it, by default on port 5432 for PostgreSQL.
- In a web app the browser talks to an API server, and only the API server talks to the database.
- SQL is declarative: you say what you want and the planner decides how to get it.
- Tables hold rows (things) and columns (facts); the schema is the blueprint; an index speeds up lookups; a transaction makes several changes all-or-nothing.
- CRUD = Create, Read, Update, Delete = INSERT, SELECT, UPDATE, DELETE.
- Relational databases came from Codd's 1970 idea of tables linked by values; NoSQL and NewSQL came later for scale, and PostgreSQL has grown to cover many of their jobs.
:::
