# How PostgreSQL Works Inside

:::goals
- Describe the PostgreSQL process model: the postmaster, one backend per connection, and the background processes
- Explain shared memory, shared_buffers, per-backend memory such as work_mem, and how the OS page cache fits in
- Find the files behind a table and explain how databases map to files, 8 KB pages and tuples
- Read a page and a tuple header with the pageinspect extension, including xmin, xmax and ctid
- Explain TOAST: when PostgreSQL compresses or moves large values out of a row
- Explain the write-ahead log (WAL), LSNs, commits and checkpoints, and why they make crashes safe
- Follow a query through parse → rewrite → plan → execute, including prepared statements and plan caching
:::

You have written a lot of SQL by now. In Volumes 1 and 2 PostgreSQL was a black box: you sent
a query, rows came back. This volume opens the box. Knowing what happens inside is what lets
you answer the expert questions: why is this query slow, why did the disk fill up, why did a
crash not lose data, why does adding a column sometimes lock a table for minutes.

This chapter is the map for the whole volume. Every later chapter (indexes, the planner, MVCC,
locking, VACUUM, replication) zooms into one part of this map.

:::note About the browser database
The examples run on PGlite: real PostgreSQL compiled to WebAssembly. It runs as **one
process with one session** (no postmaster, no background workers), and it is a development
build of PostgreSQL 19. Storage, pages, tuples, catalogs, WAL records and the planner are the
real PostgreSQL code, so everything you see about them is genuine. Where a real server
behaves differently (processes, connections) the chapter shows that in blocks that are
shown but not run.
:::

## The big picture

:::eli10 A restaurant
Think of PostgreSQL as a restaurant. The **host** at the door greets every guest and gives
each one their own **waiter** (one waiter per table). All waiters share one **kitchen
counter** where the most-used ingredients sit ready (shared memory). Behind the scenes,
**cleaners**, a **dishwasher** and a **bookkeeper** keep things running. And there is a
**diary** in which every order is written down *before* it is cooked, so if the power goes
out, the restaurant can read the diary and finish what was promised.
:::

In PostgreSQL words: the host is the **postmaster**, the waiters are **backend processes**,
the counter is **shared memory** (mostly **shared_buffers**), the cleaners and bookkeeper are
**background processes**, and the diary is the **write-ahead log (WAL)**.

```mermaid
flowchart LR
  C1["App connection 1"] --> PM["postmaster"]
  C2["App connection 2"] --> PM
  PM -->|"forks"| B1["backend 1"]
  PM -->|"forks"| B2["backend 2"]
  B1 --> SM["shared memory: shared_buffers, WAL buffers, locks"]
  B2 --> SM
  SM --> BG["background writer and checkpointer"]
  SM --> WW["WAL writer"]
  BG --> DF["data files"]
  WW --> WAL["WAL files"]
  AV["autovacuum workers"] --> SM
```

## The process model

:::eli10 One waiter per table
When a new guest arrives, the host does not serve them personally. The host calls a fresh
waiter who looks after that guest only, for as long as they stay. If one waiter trips and
falls, the other tables keep eating.
:::

PostgreSQL uses **processes, not threads**. When the server starts, the first process is the
**postmaster** (the binary is just called `postgres`). It listens on a port (5432 by
default). For every new client connection it **forks** a new operating-system process called
a **backend**. That backend serves that one connection until it disconnects: it parses your
SQL, plans it, runs it and sends rows back.

Alongside the backends there are background processes. On a PostgreSQL 18 server they are:

| Process | Job |
|---|---|
| checkpointer | Runs checkpoints: writes all dirty pages to disk at intervals |
| background writer | Trickles dirty pages to disk so backends rarely have to |
| walwriter | Flushes WAL buffers to the WAL files |
| autovacuum launcher + workers | Clean up dead row versions and refresh statistics (Chapter 8) |
| io workers | PostgreSQL 18+: perform asynchronous reads (`io_method = worker`, the default) |
| logical replication launcher | Starts logical replication workers (Chapter 14) |
| archiver, walsender, walreceiver | Only when archiving or replication is configured |
| walsummarizer | PostgreSQL 17+: only when `summarize_wal` is on (incremental backups) |

On a real server you can list them from SQL:

```pgsql
SELECT pid, backend_type, state, left(query, 40) AS query
FROM pg_stat_activity
ORDER BY backend_type;
```

You would see one row per process: your own `client backend`, the `checkpointer`, the
`background writer`, the `walwriter`, the `autovacuum launcher`, a few `io worker` rows and
so on. In the browser there is only one process, so the same view says so:

```sql
SELECT pid, backend_type, state FROM pg_stat_activity;
```

```text
 pid |    backend_type    | state
-----+--------------------+--------
  42 | standalone backend | active
(1 row)
```

:::concept Why processes and not threads
PostgreSQL began in the 1980s–90s, when threads were not portable. Processes also give
isolation: a crash in one backend (for example a bug in an extension) cannot corrupt another
backend's private memory. When a backend crashes badly, the postmaster assumes shared memory
might be damaged, terminates all backends and runs crash recovery from the WAL. The cost of
processes is that **each connection is expensive**: forking takes time and each backend uses
several MB of private memory (catalog caches, plan caches, work memory). That is why a
server with 5,000 direct connections struggles, and why production systems put a pooler such
as PgBouncer in front (Chapter 13). The statement `SET` changes settings only for your
backend, because the setting lives in that process's memory.
:::

:::warning max_connections is not a speed dial
Raising `max_connections` from 100 to 2,000 does not make the server faster. Each connection
reserves memory and slots in shared structures (lock table, snapshot arrays), and taking a
snapshot gets more expensive as connections grow. A few dozen busy connections usually beat
hundreds of mostly idle ones. Use a pool.
:::

## Memory: shared and local

:::eli10 The counter and the notepad
The shared kitchen counter holds the ingredients everybody uses (table pages). Each waiter
also has a small private notepad for their own work, like sorting a long order (local
memory). The counter is shared and limited; every notepad is private, and if 100 waiters
each grab a huge notepad at once, the kitchen runs out of room.
:::

**Shared memory** is allocated once at server start and used by every process:

- **shared_buffers**: PostgreSQL's own page cache. Every table and index page that is read
  or changed passes through it. Default 128 MB; a common starting point is about 25% of RAM.
- **WAL buffers**: WAL records waiting to be flushed to disk (`wal_buffers`).
- **Lock table, proc array, CLOG (commit status) buffers** and other bookkeeping.

**Local (per-backend) memory** is private to each backend:

- **work_mem** (default 4 MB): memory for *each* sort or hash operation in a query before it
  spills to temporary files. One complex query can use several multiples of it.
- **maintenance_work_mem** (default 64 MB): for VACUUM, CREATE INDEX, adding foreign keys.
- **temp_buffers**: for temporary tables.

You can read every setting from `pg_settings`:

```sql
SELECT name, setting, unit, context
FROM pg_settings
WHERE name IN ('shared_buffers', 'work_mem', 'maintenance_work_mem', 'max_connections')
ORDER BY name;
```

```text
         name         | setting | unit |  context
----------------------+---------+------+------------
 maintenance_work_mem | 65536   | kB   | user
 max_connections      | 100     |      | postmaster
 shared_buffers       | 16384   | 8kB  | postmaster
 work_mem             | 4096    | kB   | user
(4 rows)
```

`shared_buffers` is shown in units of 8 kB pages: 16,384 × 8 kB = 128 MB. The `context`
column tells you how a setting can be changed: `postmaster` needs a restart, `sighup` needs a
reload, `user` can be changed per session with `SET`.

:::concept Double buffering and effective_cache_size
PostgreSQL reads files through the operating system, so a page you read usually sits in
**two** caches: shared_buffers and the OS page cache. That is why shared_buffers is not set
to 90% of RAM: the OS cache does useful work too, and PostgreSQL relies on it. The setting
`effective_cache_size` does not allocate anything. It only tells the planner how much
caching (shared_buffers plus OS cache) it can expect, which makes index scans look cheaper
when the cache is large. Inside shared_buffers, pages are chosen for eviction by a
**clock-sweep** algorithm: each buffer has a usage count that goes up when used and down as
the "clock hand" passes; a buffer with count zero and no pins is reused.
:::

You can look inside shared_buffers with the `pg_buffercache` extension. Here we read two
tables, then ask which of their pages are cached and whether they are dirty (changed in
memory but not yet written to disk):

```sql
CREATE EXTENSION pg_buffercache;
SELECT count(*) FROM orders;
SELECT count(*) FROM order_items;

SELECT c.relname, count(*) AS buffers,
       count(*) FILTER (WHERE b.isdirty) AS dirty
FROM pg_buffercache b
JOIN pg_class c ON b.relfilenode = pg_relation_filenode(c.oid)
WHERE c.relname IN ('orders', 'order_items')
GROUP BY c.relname
ORDER BY c.relname;
```

```text
CREATE EXTENSION

 count
-------
    28
(1 row)

 count
-------
    42
(1 row)

   relname   | buffers | dirty
-------------+---------+-------
 order_items |       1 |     1
 orders      |       1 |     1
(2 rows)
```

:::concept Why a SELECT made a page dirty
We only *read* the tables, yet the pages are dirty. The first time a row is read after its
transaction committed, PostgreSQL sets **hint bits** in the tuple header ("this inserting
transaction is known to be committed"), so later readers do not have to look up the commit
log again. Setting hint bits changes the page, so it must be written back eventually. That is
why the first read of freshly loaded data can cause writes. Chapter 6 explains the commit log
and visibility rules behind this.
:::

## Storage: from databases to files

:::eli10 A filing cabinet
The server is a building full of filing cabinets. Each **database** is one cabinet. Each
**table** is one folder in it. A folder is made of sheets of paper of exactly the same size
(**pages**), and each sheet holds several **rows** written one after another.
:::

On disk, a PostgreSQL installation (a **cluster**: one server instance with many databases)
lives in one directory, the **data directory** (`PGDATA`):

```text
$PGDATA/
├── base/                 one subdirectory per database (named by database OID)
│   └── 16384/            a database
│       ├── 16417         a table's main data file (named by relfilenode)
│       ├── 16417_fsm     its free space map
│       ├── 16417_vm      its visibility map
│       └── 16430         an index on it
├── global/               cluster-wide catalogs (pg_database, pg_authid …)
├── pg_wal/               write-ahead log segments (16 MB files)
├── pg_xact/              commit status of transactions (the CLOG)
├── postgresql.conf       settings
└── pg_hba.conf           who may connect, and how (Chapter 10)
```

Every table and every index is a **relation**, and each relation is stored in its own files,
named by a number called the **relfilenode**. Ask PostgreSQL where `products` lives:

```sql
SELECT relname, relkind, relfilenode, relpages, reltuples
FROM pg_class
WHERE relname IN ('products', 'products_pkey');

SELECT pg_relation_filepath('products') AS path,
       pg_relation_size('products')       AS table_bytes,
       pg_total_relation_size('products') AS with_indexes_and_toast;
```

```text
    relname    | relkind | relfilenode | relpages | reltuples
---------------+---------+-------------+----------+-----------
 products      | r       |       16417 |        1 |        20
 products_pkey | i       |       16430 |        2 |        20
(2 rows)

     path     | table_bytes | with_indexes_and_toast
--------------+-------------+------------------------
 base/5/16417 |        8192 |                  32768
(1 row)
```

`relkind` is `r` for an ordinary table and `i` for an index. `relpages` and `reltuples` are
*estimates* stored by VACUUM and ANALYZE; the planner uses them (Chapter 5). The table is one
8,192-byte page. With its primary key index (two pages), its TOAST table and the TOAST
index it takes 32 kB. `base/5/16417` means database OID 5, file 16417. Your numbers on a
real server will differ.

Each relation can have several **forks** (separate files):

| Fork | File suffix | Purpose |
|---|---|---|
| main | none | The actual rows (or index entries) |
| fsm | `_fsm` | Free space map: which pages have room for new rows |
| vm | `_vm` | Visibility map: 2 bits per page, "all visible" and "all frozen" |
| init | `_init` | Only for unlogged tables: the empty version used after a crash |

Files are split into **1 GB segments** (`16417`, `16417.1`, `16417.2` …) so no single file
gets too large for old filesystems.

:::warning Never touch the data directory by hand
Copying, deleting or editing files under `PGDATA` while the server runs corrupts data. Even
with the server stopped, a file copy is only a valid backup if done the right way
(Chapter 14). Use SQL and the official tools.
:::

## Pages: the 8 KB unit of everything

:::eli10 Sheets in a binder
PostgreSQL never reads "one row" from disk. It always reads a whole sheet (a page) of
8 kilobytes, the same way you photocopy a whole page of a book even if you need one line.
Tables and indexes are just long lists of these sheets, numbered 0, 1, 2 …
:::

A **page** (also called a **block**) is 8,192 bytes by default (`block_size`, fixed at
compile time). All I/O and all caching happens in pages. A heap (table) page looks like this:

```text
 0                                                              8191
 +---------------+-----+-----+-----+--------------------------------+
 | page header   | lp1 | lp2 | lp3 | →  free space  ←               |
 | (24 bytes)    |  line pointers    |                              |
 +---------------+-----+-----+-----+                                |
 |                         ... free space ...                       |
 |                                  +---------+---------+-----------+
 |                                  | tuple 3 | tuple 2 | tuple 1   |
 +----------------------------------+---------+---------+-----------+
   pd_lower points to the end of the line pointers,
   pd_upper points to the start of the tuples; free space is between them.
```

- The **page header** (24 bytes) holds the LSN of the last WAL record that changed the page,
  a checksum, flags, and the `lower` and `upper` offsets.
- **Line pointers** (4 bytes each, also called item IDs) grow forward from the header. Each
  one points to a tuple's offset and length.
- **Tuples** grow backward from the end of the page.
- Index pages also have a **special space** at the very end for index-specific data.

The address of a row is its **ctid** (tuple ID): `(page number, line pointer number)`. Because
indexes point at line pointers, not byte offsets, PostgreSQL can move a tuple inside the page
(to compact free space) without updating any index.

The `pageinspect` extension lets you read raw pages. Let's create a tiny table and look at
page 0:

```sql
-- db: empty
CREATE EXTENSION pageinspect;
CREATE TABLE pets (id int, name text, age smallint);
INSERT INTO pets VALUES (1, 'Rex', 3), (2, 'Mia', NULL);

SELECT lower, upper, special, pagesize FROM page_header(get_raw_page('pets', 0));

SELECT lp, lp_off, lp_len, t_xmin, t_xmax, t_ctid, t_hoff, t_bits
FROM heap_page_items(get_raw_page('pets', 0));
```

```text
CREATE EXTENSION

CREATE TABLE

INSERT 0 2

 lower | upper | special | pagesize
-------+-------+---------+----------
    32 |  8120 |    8192 |     8192
(1 row)

 lp | lp_off | lp_len | t_xmin | t_xmax | t_ctid | t_hoff |  t_bits
----+--------+--------+--------+--------+--------+--------+----------
  1 |   8152 |     34 | 664    | 0      | (0,1)  |     24 |
  2 |   8120 |     32 | 664    | 0      | (0,2)  |     24 | 11000000
(2 rows)
```

Read it like an expert:

- `lower` = 32: the 24-byte header plus two 4-byte line pointers.
- `upper` = 8120: the second tuple starts there. Free space is the gap between 32 and 8120.
- Tuple 1 sits at byte 8152 and is 34 bytes long; tuple 2 sits just before it at 8120.
- Both rows were inserted by the same transaction (`t_xmin`), nobody deleted them
  (`t_xmax` = 0), and each `t_ctid` points to itself (no newer version exists).
- Row 2 has a **null bitmap** (`t_bits` = `11000000`): columns 1 and 2 are present, column 3
  (`age`) is NULL and takes **no space at all** in the row.

## Tuples: what a row really looks like

:::eli10 A row with a sticky label
Every row carries a small sticky label at the front saying "written by transaction 667,
crossed out by nobody, here's where my newer copy is". PostgreSQL reads this label to decide
whether *you* are allowed to see the row right now.
:::

Each tuple starts with a **23-byte header** (padded to 24), followed by an optional null
bitmap and then the column values:

| Header field | Meaning |
|---|---|
| `t_xmin` | ID of the transaction that inserted this version |
| `t_xmax` | ID of the transaction that deleted or updated it (0 = none), or that locked it |
| `t_cid` | Command number inside the transaction (cmin/cmax) |
| `t_ctid` | Pointer to this tuple, or to the newer version after an UPDATE |
| `t_infomask`, `t_infomask2` | Flags: has nulls, hint bits (committed/aborted), HOT, number of columns |
| `t_hoff` | Where the column data starts |

The same fields are visible on every table as hidden **system columns**:

```sql
SELECT ctid, xmin, xmax, id, name FROM products ORDER BY id LIMIT 3;
```

```text
 ctid  | xmin | xmax | id |     name
-------+------+------+----+---------------
 (0,1) | 662  | 662  |  1 | Laptop Pro 14
 (0,2) | 662  | 662  |  2 | Laptop Air 13
 (0,3) | 662  | 662  |  3 | Phone X
(3 rows)
```

All three rows were inserted by transaction 662: the whole sample database is loaded in one
transaction. Why is `xmax` not 0 when nobody deleted them? `xmax` is also used to record a
**row lock**. While loading `order_items`, every foreign key check locked the referenced
product row (`FOR KEY SHARE`, Chapter 7), and a flag in `t_infomask` marks that `xmax` as
"locked only, not deleted". So a non-zero `xmax` does not always mean a dead row.

`xmin`, `xmax` and `ctid` are the foundation of **MVCC** (Chapter 6): an UPDATE in
PostgreSQL never changes a row in place. It writes a *new* tuple and stamps the old one's
`xmax`. Watch it happen:

```sql
-- db: empty
CREATE TABLE counter (id int, n int);
INSERT INTO counter VALUES (1, 0);
SELECT ctid, xmin, xmax, n FROM counter;
UPDATE counter SET n = n + 1;
SELECT ctid, xmin, xmax, n FROM counter;
```

```text
CREATE TABLE

INSERT 0 1

 ctid  | xmin | xmax | n
-------+------+------+---
 (0,1) | 663  | 0    | 0
(1 row)

UPDATE 1

 ctid  | xmin | xmax | n
-------+------+------+---
 (0,2) | 664  | 0    | 1
(1 row)
```

The row moved from slot `(0,1)` to `(0,2)` and has a new `xmin`. The old version is still on
the page (invisible to you), waiting for VACUUM (Chapter 8).

### Alignment and column order

Values are stored **aligned**: a `bigint` or `timestamptz` must start at a multiple of 8
bytes, an `integer` at a multiple of 4, a `smallint` at 2. PostgreSQL inserts padding bytes to
get there, in the column order you declared. The same four values can take different space:

```sql
-- db: empty
SELECT pg_column_size(ROW(1::smallint, 2::bigint, 3::smallint, 4::bigint)) AS padded,
       pg_column_size(ROW(2::bigint, 4::bigint, 1::smallint, 3::smallint)) AS packed;
```

```text
 padded | packed
--------+--------
     56 |     44
(1 row)
```

:::tip Column order matters for very large tables
For a table with hundreds of millions of rows, ordering columns as "8-byte types first, then
4, then 2, then variable-length (text, numeric, jsonb)" can save 10–20% of disk and cache.
For small tables it does not matter; keep columns in a readable order. PostgreSQL never
reorders columns for you.
:::

## TOAST: where big values go

:::eli10 The oversized-parcel shelf
A page is a small sheet. If you try to write a whole essay into one row, it will not fit. So
PostgreSQL first tries to **squeeze** the essay (compression). If it is still too big, it
puts the essay on a separate **oversized-parcel shelf** and leaves a small ticket in the row
saying where to find it. That shelf is called TOAST.
:::

**TOAST** ("The Oversized-Attribute Storage Technique") kicks in when a row is larger than
about **2 kB** (`TOAST_TUPLE_THRESHOLD`, roughly a quarter of a page, so at least four rows
fit per page). PostgreSQL then works on the variable-length columns, largest first:

1. **Compress** the value inline (`pglz` by default, or `lz4` with PostgreSQL 14+).
2. If the row is still too big, move the value **out of line** into the table's TOAST table,
   cut into chunks of about 2 kB, leaving an 18-byte pointer in the row.

A value can be at most **1 GB**. Each column has a storage strategy (`attstorage`):

| Strategy | Code | Behaviour | Default for |
|---|---|---|---|
| PLAIN | `p` | Never compressed or moved | fixed-size types (int, date) |
| MAIN | `m` | Compress; move out only as a last resort | numeric |
| EXTERNAL | `e` | Move out but never compress (fast substring on text/bytea) | none |
| EXTENDED | `x` | Compress, then move out | text, jsonb, bytea |

See it work:

```sql
-- db: empty
CREATE TABLE notes (id int, body text);
INSERT INTO notes VALUES
  (1, 'short'),
  (2, repeat('x', 5000)),
  (3, (SELECT string_agg(md5(g::text), '') FROM generate_series(1, 200) g));

SELECT id, length(body) AS chars, pg_column_size(body) AS stored_bytes,
       pg_column_compression(body) AS method
FROM notes;

SELECT t.relname AS toast_table, pg_relation_size(t.oid) AS toast_bytes
FROM pg_class c JOIN pg_class t ON t.oid = c.reltoastrelid
WHERE c.relname = 'notes';
```

```text
CREATE TABLE

INSERT 0 3

 id | chars | stored_bytes | method
----+-------+--------------+--------
  1 |     5 |            6 |
  2 |  5000 |           38 | lz4
  3 |  6400 |         6400 |
(3 rows)

  toast_table   | toast_bytes
----------------+-------------
 pg_toast_16384 |        8192
(1 row)
```

Row 2 (5,000 identical characters) compressed to 38 bytes and stayed in the row. Row 3 is
6,400 hex characters that do not compress well, so it was stored **out of line,
uncompressed**, in the TOAST table. The browser build uses `lz4` as the default compression
(`default_toast_compression`); a stock PostgreSQL server defaults to `pglz`.

:::concept TOAST and performance
TOAST is mostly invisible and helpful: a `SELECT id, title FROM articles` never reads the
huge `body` values, because they are not in the main heap pages. Two traps: (1) `SELECT *`
de-TOASTs every big value, which can be far slower than you expect; (2) updating any column
of a row that has a TOASTed value does **not** rewrite the TOASTed value (the pointer is
copied), but updating the big value itself writes a whole new copy. Frequently updated large
`jsonb` documents are therefore expensive: every small change rewrites the full document.
:::

## System catalogs: the database describing itself

:::eli10 The library's card catalog
A library keeps a card catalog that lists every book: title, shelf, number of pages.
PostgreSQL keeps its own catalog as ordinary tables: one table lists every table, another
lists every column, another every index. When you run `CREATE TABLE`, PostgreSQL is really
inserting rows into these catalog tables.
:::

The **system catalogs** live in the `pg_catalog` schema. The ones you will use most:

| Catalog | One row per | Key columns |
|---|---|---|
| `pg_class` | relation (table, index, view, sequence, TOAST table) | relname, relkind, relpages, reltuples |
| `pg_attribute` | column of a relation | attrelid, attname, atttypid, attnum |
| `pg_namespace` | schema | nspname |
| `pg_type` | data type | typname, typlen |
| `pg_index` | index | indexrelid, indrelid, indkey |
| `pg_constraint` | constraint | conname, contype |
| `pg_proc` | function | proname |

Casting to `regclass` or `regtype` turns OIDs into readable names. Here are the columns of
`products`, including the hidden system columns (negative `attnum`):

```sql
SELECT attname, atttypid::regtype AS type, attnum, attlen, attstorage
FROM pg_attribute
WHERE attrelid = 'products'::regclass
ORDER BY attnum;
```

```text
   attname   |  type   | attnum | attlen | attstorage
-------------+---------+--------+--------+------------
 tableoid    | oid     |     -6 |      4 | p
 cmax        | cid     |     -5 |      4 | p
 xmax        | xid     |     -4 |      4 | p
 cmin        | cid     |     -3 |      4 | p
 xmin        | xid     |     -2 |      4 | p
 ctid        | tid     |     -1 |      6 | p
 id          | integer |      1 |      4 | p
 name        | text    |      2 |     -1 | x
 category_id | integer |      3 |      4 | p
 price       | numeric |      4 |     -1 | m
 stock       | integer |      5 |      4 | p
 added_on    | date    |      6 |      4 | p
(12 rows)
```

`attlen` is −1 for variable-length types such as `text` and `numeric`. The
`information_schema` views (Volume 1) are a portable SQL-standard layer on top of these
catalogs; `pg_catalog` is faster and shows PostgreSQL-specific details.

:::tip Learn catalogs through psql
On a real server, run `psql -E` (echo hidden queries) and then `\d products`. psql prints
the catalog queries it runs to build the description. It is the fastest way to learn which
catalog holds what.
:::

## The write-ahead log (WAL)

:::eli10 The diary comes first
Before the cook touches the stove, the order is written in the diary in pen. The cook may
take their time actually cooking. If the power fails, nobody panics: when the lights come
back, they read the diary and redo any order that was written down but not finished. Writing
one line in a diary is much faster than cooking the whole dish, so the guest gets their
"order confirmed" quickly.
:::

Changing a data page on disk for every change would be slow (random writes all over the
disk) and unsafe (a crash halfway through writing an 8 kB page leaves a torn page). Instead
PostgreSQL follows the **write-ahead rule**:

> A change to a data page may reach disk only *after* the WAL record describing it is safely
> on disk.

The flow of an `UPDATE`:

1. The backend changes the page **in shared_buffers** (the page is now dirty).
2. It appends a **WAL record** describing the change to the WAL buffers.
3. At `COMMIT`, the WAL up to and including the commit record is **flushed** (fsync) to the
   WAL files in `pg_wal/`. Only then does the client hear "COMMIT".
4. Later, the background writer or checkpointer writes the dirty data page to its file.

WAL is written **sequentially**, which is fast even on spinning disks. Each position in the
WAL has a **log sequence number (LSN)**, a 64-bit byte position written like `0/1810FA0`.
Every page header stores the LSN of the last change, so recovery knows whether a page already
contains a change. Let's watch the WAL records an INSERT produces with `pg_walinspect`:

```sql
-- db: empty
CREATE EXTENSION pg_walinspect;
CREATE TABLE marks (id int);
SELECT set_config('demo.start', pg_current_wal_lsn()::text, false) IS NOT NULL AS saved;
INSERT INTO marks VALUES (1), (2), (3);

SELECT resource_manager, record_type, count(*)
FROM pg_get_wal_records_info(current_setting('demo.start')::pg_lsn, pg_current_wal_lsn())
GROUP BY 1, 2 ORDER BY 1, 2;

SELECT pg_wal_lsn_diff(pg_current_wal_lsn(), current_setting('demo.start')::pg_lsn)
       AS wal_bytes;
```

```text
CREATE EXTENSION

CREATE TABLE

 saved
-------
 t
(1 row)

INSERT 0 3

 resource_manager | record_type | count
------------------+-------------+-------
 Heap             | INSERT      |     2
 Heap             | INSERT+INIT |     1
 Transaction      | COMMIT      |     1
(3 rows)

 wal_bytes
-----------
       232
(1 row)
```

Three rows produced one `INSERT+INIT` (first row on a brand-new page, which initialises the
page), two `INSERT` records and one `COMMIT`: 232 bytes of WAL in total. The same WAL stream
is what **replication** ships to standby servers and what **point-in-time recovery** replays
(Chapter 14).

:::concept Full-page writes, synchronous_commit and fsync
- **Full-page writes**: the first time a page is changed after a checkpoint, PostgreSQL
  writes the *whole 8 kB page* into the WAL, not just the change. If a crash tears the data
  page, recovery restores it from that image. This is why WAL volume spikes right after each
  checkpoint.
- **synchronous_commit = off** (per session or transaction) lets COMMIT return before the
  WAL flush. A crash can lose the last few hundred milliseconds of commits, but never
  corrupts data. Useful for low-value, high-volume writes such as analytics events.
- **fsync = off** makes PostgreSQL skip flushing completely. A crash can then corrupt the
  whole cluster. Never use it on data you care about. (The browser database runs with it off
  because it lives in memory anyway.)
- **Data checksums**: PostgreSQL 18's `initdb` enables page checksums by default, so a page
  damaged by hardware is detected when read instead of silently returning garbage.
:::

## Checkpoints and crash recovery

:::eli10 Tidying up the diary
If the diary grew forever, recovering after a power cut would mean re-reading years of
orders. So every few minutes the restaurant makes sure *everything* cooked so far is really
on the plates (written to disk) and draws a line in the diary: "all good up to here". After a
crash it only reads the diary from the last line onward.
:::

A **checkpoint** writes every dirty page in shared_buffers to the data files, fsyncs them,
and records a **redo point** in the WAL. Crash recovery starts replaying WAL from the redo
point of the last completed checkpoint. WAL segments older than that are no longer needed
for recovery and are recycled (unless replication or archiving still needs them).

Checkpoints are triggered by:

- time: `checkpoint_timeout` (default 5 minutes),
- WAL volume: about `max_wal_size` of WAL since the last one (default 1 GB),
- a manual `CHECKPOINT` command, a shutdown, or the start of a base backup.

The checkpointer spreads its writes over `checkpoint_completion_target` (default 0.9) of the
interval to avoid an I/O storm.

```sql
-- db: empty
CHECKPOINT;
SELECT checkpoint_lsn, redo_lsn, timeline_id FROM pg_control_checkpoint();
```

```text
CHECKPOINT

 checkpoint_lsn |  redo_lsn  | timeline_id
----------------+------------+-------------
 0/016ED008     | 0/016ECFB0 |           1
(1 row)
```

:::tip Tuning checkpoints
In server logs, "checkpoints are occurring too frequently" means WAL fills `max_wal_size`
before the timeout: raise `max_wal_size` (for write-heavy systems, values like 8–32 GB are
normal). Fewer checkpoints mean fewer full-page writes and less I/O, but longer crash
recovery. Watch `pg_stat_checkpointer` (PostgreSQL 17+; older versions:
`pg_stat_bgwriter`) to see whether checkpoints are timed or requested.
:::

## How a query travels

:::eli10 From order slip to dish
The waiter reads your handwriting and checks the words make sense (parse). They swap any
"house special" for the real recipe (rewrite). The head chef decides the fastest way to cook
it: which pan, which order (plan). Then the cooks follow the plan step by step and send out
plates one at a time (execute).
:::

Every statement goes through five stages inside the backend:

```mermaid
flowchart LR
  A["SQL text"] --> B["Parser: syntax to raw parse tree"]
  B --> C["Analyzer: names to catalog objects, Query tree"]
  C --> D["Rewriter: expand views and rules, apply RLS"]
  D --> E["Planner: choose the cheapest plan"]
  E --> F["Executor: run plan nodes, return rows"]
```

1. **Parser**: checks syntax only and builds a raw parse tree. A typo like `SELEC` fails
   here, before PostgreSQL looks at any table.
2. **Analyzer** (parse analysis): looks up every table, column, function and type in the
   catalogs, resolves `*`, checks types and produces a **Query tree**. "column does not
   exist" errors come from here.
3. **Rewriter**: applies rules. The most important rule is the one behind every **view**:
   the view name is replaced by its defining query. Row-level security policies are also
   added here (Chapter 10).
4. **Planner/optimizer**: generates many possible ways to run the query (scan methods, join
   orders, join algorithms) and estimates the cost of each using table statistics. It keeps
   the cheapest. This is the subject of Chapter 5.
5. **Executor**: runs the plan as a tree of nodes. Each node asks its children for the next
   row, one at a time (the "pull" or Volcano model), so a `LIMIT 3` on top can stop the whole
   tree after three rows.

You can see the rewriter at work: the plan for a query on a view contains no view at all,
only the tables underneath:

```sql
CREATE VIEW big_spenders AS
SELECT o.customer_id, sum(oi.quantity * oi.unit_price) AS spent
FROM order_items oi JOIN orders o ON o.id = oi.order_id
GROUP BY o.customer_id;

EXPLAIN (COSTS OFF) SELECT * FROM big_spenders WHERE spent > 1000;
```

```text
CREATE VIEW

                                 QUERY PLAN
-----------------------------------------------------------------------------
 HashAggregate
   Group Key: o.customer_id
   Filter: (sum(((oi.quantity)::numeric * oi.unit_price)) > '1000'::numeric)
   ->  Hash Join
         Hash Cond: (oi.order_id = o.id)
         ->  Seq Scan on order_items oi
         ->  Hash
               ->  Seq Scan on orders o
(8 rows)
```

### Prepared statements and the plan cache

Parsing and planning cost CPU time. For a query your app runs thousands of times a second,
PostgreSQL can do that work once. With the **extended query protocol** (what node-postgres
uses when you pass parameters), a client sends *Parse* (with `$1`, `$2` placeholders),
*Bind* (the values) and *Execute* as separate messages. In SQL the same idea is `PREPARE`
and `EXECUTE`:

```sql
PREPARE top_products(int) AS
  SELECT name, price FROM products ORDER BY price DESC LIMIT $1;

EXECUTE top_products(3);

SELECT name, generic_plans, custom_plans FROM pg_prepared_statements;
```

```text
PREPARE

     name      |  price
---------------+---------
 Laptop Pro 14 | 1499.00
 Laptop Air 13 |  999.00
 Phone X       |  799.00
(3 rows)

     name     | generic_plans | custom_plans
--------------+---------------+--------------
 top_products |             0 |            1
(1 row)
```

:::concept Custom plans vs generic plans
For the first five executions of a prepared statement PostgreSQL makes a **custom plan**
using the actual parameter values. After that it compares their average cost with a
**generic plan** (planned without knowing the values). If the generic plan is not much
worse, it switches to it and skips planning from then on. This is usually great, but a
generic plan can be bad for skewed data ("status = 'pending'" matches 10 rows, "status =
'delivered'" matches 10 million). You can override it with `plan_cache_mode =
force_custom_plan` (or `force_generic_plan`). Prepared statements live in one backend's
memory only, which is why transaction-mode poolers historically broke them (PgBouncer 1.21+
can track them).
:::

## Putting it together: the life of an UPDATE

Here is everything in this chapter in one story. Your app runs
`UPDATE products SET stock = stock - 1 WHERE id = 7;` and commits:

1. The postmaster forked a backend when your app connected; the pooler kept it open.
2. The backend parses, analyzes, rewrites and plans the statement (an index scan on
   `products_pkey`).
3. The executor asks the **buffer manager** for the index pages and the heap page. If they
   are not in shared_buffers, it reads them from the OS (maybe from the OS cache, maybe from
   disk).
4. It takes a row lock, writes a **new tuple version** on the page with `xmin` = its
   transaction ID, stamps the old tuple's `xmax`, and appends WAL records.
5. On COMMIT, it appends a commit record and waits until the WAL is flushed. It marks the
   transaction committed in the commit log (`pg_xact`). Your app receives `COMMIT`.
6. Later, the background writer or checkpointer writes the dirty page to the data file.
7. Later still, autovacuum notices the dead old version and reclaims its space.

Every chapter of this volume is a closer look at one of those steps.

## Practice

:::question Q1. Why does every connection to PostgreSQL cost several megabytes of memory and a noticeable setup time?
**Answer:** PostgreSQL uses one operating-system process per connection. The postmaster
forks a new backend for each client, and that backend builds its own private caches
(catalog cache, relation cache, plan cache) and work memory. This is why connection poolers
are standard in production.
:::

:::question Q2. Your table has 50,000 rows but `relpages` says 0 and `reltuples` says -1. What does that mean?
**Answer:** The table has never been vacuumed or analyzed, so the stored estimates were
never filled in (`reltuples = -1` means "unknown", PostgreSQL 14+). The planner then guesses
from the physical file size. Running `ANALYZE` (or waiting for autovacuum) fills them in.
:::

:::question Q3. What does this return, and why? `SELECT pg_column_size(ROW(1::smallint, 1::bigint))`
**Answer:** 40 bytes: a 24-byte row header, 2 bytes for the smallint, 6 bytes of padding so
the bigint starts on an 8-byte boundary, and 8 bytes for the bigint. Swapping the order
gives 34 bytes.
:::

:::question Q4. A client receives "COMMIT" and one millisecond later the server loses power. Is the change lost?
**Answer:** No (with default settings). COMMIT returns only after the WAL records, including
the commit record, are flushed to durable storage. On restart, crash recovery replays the
WAL from the last checkpoint and redoes the change, even if the data page itself was never
written. The exceptions are `synchronous_commit = off` (recent commits can be lost, no
corruption) and `fsync = off` (anything can happen).
:::

:::question Q5. What is the difference between ctid and a primary key?
**Answer:** The ctid is the *physical* address of one tuple version: (page, line pointer).
It changes when the row is updated (a new version is written) and when VACUUM FULL or
CLUSTER rewrites the table. A primary key is a *logical* identifier that never changes on
its own. Never store ctids in your application.
:::

:::question Q6. Why is WAL volume much higher right after a checkpoint?
**Answer:** Full-page writes. The first change to each page after a checkpoint writes an
image of the whole 8 kB page into the WAL (to protect against torn pages), instead of just a
small change record. Longer checkpoint intervals mean fewer full-page images.
:::

:::question Q7. In which stage is each error raised: (a) `syntax error at or near "FORM"`, (b) `column "prise" does not exist`, (c) a view's underlying table was given a policy that hides rows?
**Answer:** (a) the parser, which only checks grammar; (b) the analyzer, which looks names up
in the catalogs; (c) not an error, but the policy is added to the query tree by the rewriter,
so the plan contains the policy's filter.
:::

:::question Q8. Why does PostgreSQL not set shared_buffers to 80% of RAM on a dedicated server?
**Answer:** PostgreSQL reads and writes through the operating system, so the OS page cache
also holds copies of hot pages (double buffering). Very large shared_buffers leave little
room for the OS cache and for per-backend memory such as work_mem, and make checkpoints
heavier. About 25% of RAM is the usual starting point; measure from there.
:::

:::exercise Where does the space go?
The team wants to know how much disk each table of the shop database uses, including its
indexes and TOAST data, and how many pages the table itself occupies. Write one query that
lists every ordinary table in the `public` schema with its page count, table bytes, and
total bytes, biggest first.

**Solution**

```sql
SELECT c.relname,
       pg_relation_size(c.oid) / current_setting('block_size')::int AS pages,
       pg_relation_size(c.oid) AS table_bytes,
       pg_total_relation_size(c.oid) AS total_bytes
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'r'
ORDER BY total_bytes DESC, c.relname;
```

```text
   relname   | pages | table_bytes | total_bytes
-------------+-------+-------------+-------------
 categories  |     1 |        8192 |       49152
 customers   |     1 |        8192 |       49152
 employees   |     1 |        8192 |       32768
 orders      |     1 |        8192 |       32768
 products    |     1 |        8192 |       32768
 reviews     |     1 |        8192 |       32768
 order_items |     1 |        8192 |       24576
(7 rows)
```

Every table fits in one 8 kB page; the rest of the total is indexes and the TOAST table
with its index. `pg_relation_size` measures the main fork only, `pg_table_size` adds TOAST
and the fsm/vm forks, and `pg_total_relation_size` adds indexes too.
:::

:::exercise Follow a row through two updates
A colleague does not believe that UPDATE creates new row versions. Create a small table with
one row, update it twice, and prove with system columns and `pageinspect` that three tuple
versions exist on the page and how they link together.

**Solution**

```sql
-- db: empty
CREATE EXTENSION pageinspect;
CREATE TABLE doc (id int, title text);
INSERT INTO doc VALUES (1, 'draft');
UPDATE doc SET title = 'review';
UPDATE doc SET title = 'final';

SELECT ctid, xmin, xmax, title FROM doc;

SELECT lp, t_xmin, t_xmax, t_ctid
FROM heap_page_items(get_raw_page('doc', 0));
```

```text
CREATE EXTENSION

CREATE TABLE

INSERT 0 1

UPDATE 1

UPDATE 1

 ctid  | xmin | xmax | title
-------+------+------+-------
 (0,3) | 666  | 0    | final
(1 row)

 lp | t_xmin | t_xmax | t_ctid
----+--------+--------+--------
  1 | 664    | 665    | (0,2)
  2 | 665    | 666    | (0,3)
  3 | 666    | 0      | (0,3)
(3 rows)
```

The visible row is at `(0,3)`. On the page, version 1 was ended (`t_xmax`) by the first
UPDATE and its `t_ctid` points to `(0,2)`; version 2 was ended by the second UPDATE and
points to `(0,3)`; version 3 is current (`t_xmax` = 0, points to itself). This chain is how
PostgreSQL finds the newest version of a row. VACUUM will later remove versions 1 and 2.
:::

:::exercise How much WAL does a bulk load write?
Before loading data in production you want a feel for WAL volume. Create a table, insert
10,000 rows of `(int, text)` and measure the WAL bytes produced. Then compare with an
**unlogged** table (`CREATE UNLOGGED TABLE`). Explain the difference and the risk.

**Solution**

```sql
-- db: empty
CREATE TABLE logged_t (id int, note text);
CREATE UNLOGGED TABLE unlogged_t (id int, note text);

SELECT set_config('demo.a', pg_current_wal_lsn()::text, false) IS NOT NULL AS ok;
INSERT INTO logged_t SELECT g, 'row ' || g FROM generate_series(1, 10000) g;
SELECT set_config('demo.b', pg_current_wal_lsn()::text, false) IS NOT NULL AS ok;
INSERT INTO unlogged_t SELECT g, 'row ' || g FROM generate_series(1, 10000) g;

SELECT pg_size_pretty(pg_wal_lsn_diff(current_setting('demo.b')::pg_lsn,
                                      current_setting('demo.a')::pg_lsn)) AS logged_wal,
       pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(),
                                      current_setting('demo.b')::pg_lsn)) AS unlogged_wal;
```

```text
CREATE TABLE

CREATE TABLE

 ok
----
 t
(1 row)

INSERT 0 10000

 ok
----
 t
(1 row)

INSERT 0 10000

 logged_wal | unlogged_wal
------------+--------------
 705 kB     | 0 bytes
(1 row)
```

The logged table wrote every new row to the WAL; the unlogged table wrote nothing at all
here. Unlogged tables are faster to load, but they are **truncated after
a crash** (the `_init` fork replaces them) and are **not replicated** to standbys. Use them
only for data you can rebuild, such as staging tables for an import.
:::

:::remember
- PostgreSQL runs one **process per connection** (backend), started by the **postmaster**, plus background processes: checkpointer, background writer, walwriter, autovacuum and (PostgreSQL 18+) io workers.
- **shared_buffers** is PostgreSQL's shared page cache; the **OS page cache** sits beneath it. **work_mem** is per sort/hash operation per backend, so it multiplies.
- Every table and index is a set of files of **8 KB pages**; a row's physical address is its **ctid** (page, line pointer).
- Every tuple has a header with **xmin, xmax and ctid**. UPDATE writes a new version; it never overwrites in place.
- Column order affects **alignment padding**; NULLs cost only a bit in the null bitmap.
- **TOAST** compresses and moves values out of the row once a row passes about 2 kB; big values are not read unless selected.
- The **WAL** is written and flushed before COMMIT returns; data pages are written later. **Checkpoints** bound how much WAL crash recovery must replay.
- A query goes **parse → analyze → rewrite → plan → execute**; prepared statements skip repeated parsing and can switch to a **generic plan** after five runs.
:::
