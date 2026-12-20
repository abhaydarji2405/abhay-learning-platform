# PostgreSQL Projects and Problem Statements

:::goals
- Diagnose a slow dashboard query from symptoms to a verified fix using EXPLAIN (ANALYZE, BUFFERS)
- Build a job queue that stays fast and correct under many workers with FOR UPDATE SKIP LOCKED
- Set up multi-tenant row-level security end to end, including tests and performance checks
- Move a time-series table that outgrew one table onto partitioning without a long outage
- Ship a search feature with full-text search, typo tolerance and the right indexes
- Decide what to monitor after each fix so the problem does not come back
:::

## How to Use This Chapter

:::eli10 Being the detective
In the earlier chapters you learned each tool: the magnifying glass, the fingerprint kit, the
notebook. Now you get real cases. Each case starts with what people are complaining about.
Your job is to investigate, find the cause, fix it, prove it is fixed, and set an alarm so it
does not happen again.
:::

Each project follows the same shape, which is also a good template for real incident notes and
pull request descriptions:

1. **Problem statement**: what users and dashboards are showing.
2. **Investigation**: the queries and plans that reveal the cause.
3. **Fix**: the change, and why it works.
4. **Verification**: the same measurement after the fix.
5. **What to monitor** so it stays fixed.

Every runnable block builds its own data with `generate_series`, so the plans you see are real.
Plans show `TIMING OFF` and `SUMMARY OFF` so the output is the same on every run; on a real
server, use `EXPLAIN (ANALYZE, BUFFERS)` with timing and look at the milliseconds too. Try each
investigation yourself before reading the fix.

## Project 1: The Slow Sales Dashboard

:::eli10 Searching the whole library for one shelf
The manager asks "what did store 7 sell each day in December?". The computer answers by
walking through every receipt from every store for the whole year, one by one, and keeping the
few that match. It gets the right answer, but it gets slower every single day as more receipts
pile up.
:::

**Problem statement.** A retail chain's admin dashboard shows "daily revenue for the last month"
per store. It used to load instantly; now it takes 4–6 seconds and times out at peak hours. The
table `sales_orders` has grown to tens of millions of rows. Nobody changed the query. Database
CPU is high during business hours, and pg_stat_statements shows this query at the top by total
time.

### Investigation

The query, as written by the dashboard code:

```pgsql
SELECT date_trunc('day', created_at) AS day, count(*), sum(total)
FROM sales_orders
WHERE store_id = $1 AND status IN ('paid', 'shipped')
  AND date(created_at) >= $2
GROUP BY 1 ORDER BY 1;
```

Reproduce it on 200,000 rows (one per 157 seconds over 2025, 50 stores) and look at the plan:

```sql
CREATE TABLE sales_orders (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  store_id   int NOT NULL,
  status     text NOT NULL,
  total      numeric(10,2) NOT NULL,
  created_at timestamptz NOT NULL
);
INSERT INTO sales_orders (store_id, status, total, created_at)
SELECT 1 + g % 50,
       (ARRAY['paid', 'paid', 'paid', 'shipped', 'cancelled', 'pending'])[1 + g % 6],
       (g % 500) + 0.99,
       timestamptz '2025-01-01 00:00+00' + g * interval '157 seconds'
FROM generate_series(1, 200000) g;
ANALYZE sales_orders;
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
SELECT date_trunc('day', created_at) AS day, count(*), sum(total)
FROM sales_orders
WHERE store_id = 7 AND status IN ('paid', 'shipped')
  AND date(created_at) >= '2025-12-01'
GROUP BY 1 ORDER BY 1;
```

```text
                                                            QUERY PLAN
-----------------------------------------------------------------------------------------------------------------------------------
 GroupAggregate (actual rows=30.00 loops=1)
   Group Key: (date_trunc('day'::text, created_at))
   ->  Sort (actual rows=215.00 loops=1)
         Sort Key: (date_trunc('day'::text, created_at))
         Sort Method: quicksort  Memory: 31kB
         ->  Seq Scan on sales_orders (actual rows=215.00 loops=1)
               Filter: ((status = ANY ('{paid,shipped}'::text[])) AND (store_id = 7) AND (date(created_at) >= '2025-12-01'::date))
               Rows Removed by Filter: 199785
(8 rows)
```

Read it bottom up (Chapter 5):

- **Seq Scan on sales_orders** with `Rows Removed by Filter: 199785`: PostgreSQL read every row
  to keep 215. The cost grows with the table, which explains "slower every day".
- There is no index on `store_id` or `created_at`. And even with an index on `created_at`, the
  condition `date(created_at) >= …` wraps the column in a function, so a plain index on
  `created_at` could not be used for it (Volume 2, Chapter 13).
- The rest (sort and group of 215 rows) is trivial.

### Fix

Two changes:

1. **Rewrite the date condition** as a half-open range on the raw column:
   `created_at >= '2025-12-01' AND created_at < '2026-01-01'`. The app passes the start and end
   of the period in the user's time zone as `timestamptz` values.
2. **Add a composite index** with the equality column first and the range column second
   (Chapter 3), and `INCLUDE` the other columns the query reads so it can be answered from the
   index alone:

```pgsql
CREATE INDEX CONCURRENTLY sales_orders_store_created_idx
  ON sales_orders (store_id, created_at) INCLUDE (status, total);
```

In production, use `CONCURRENTLY` so writes continue during the build (Volume 4, Chapter 5).

### Verification

```sql
CREATE TABLE sales_orders (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  store_id   int NOT NULL,
  status     text NOT NULL,
  total      numeric(10,2) NOT NULL,
  created_at timestamptz NOT NULL
);
INSERT INTO sales_orders (store_id, status, total, created_at)
SELECT 1 + g % 50,
       (ARRAY['paid', 'paid', 'paid', 'shipped', 'cancelled', 'pending'])[1 + g % 6],
       (g % 500) + 0.99,
       timestamptz '2025-01-01 00:00+00' + g * interval '157 seconds'
FROM generate_series(1, 200000) g;
CREATE INDEX sales_orders_store_created_idx
  ON sales_orders (store_id, created_at) INCLUDE (status, total);
VACUUM ANALYZE sales_orders;          -- sets the visibility map for index-only scans
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF)
SELECT date_trunc('day', created_at) AS day, count(*), sum(total)
FROM sales_orders
WHERE store_id = 7 AND status IN ('paid', 'shipped')
  AND created_at >= '2025-12-01' AND created_at < '2026-01-01'
GROUP BY 1 ORDER BY 1;
```

```text
                                                                                       QUERY PLAN
-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
 GroupAggregate (actual rows=30.00 loops=1)
   Group Key: (date_trunc('day'::text, created_at))
   Buffers: shared hit=1 read=5
   ->  Sort (actual rows=215.00 loops=1)
         Sort Key: (date_trunc('day'::text, created_at))
         Sort Method: quicksort  Memory: 31kB
         Buffers: shared hit=1 read=5
         ->  Index Only Scan using sales_orders_store_created_idx on sales_orders (actual rows=215.00 loops=1)
               Index Cond: ((store_id = 7) AND (created_at >= '2025-12-01 00:00:00+00'::timestamp with time zone) AND (created_at < '2026-01-01 00:00:00+00'::timestamp with time zone))
               Filter: (status = ANY ('{paid,shipped}'::text[]))
               Rows Removed by Filter: 108
               Heap Fetches: 0
               Index Searches: 1
               Buffers: shared hit=1 read=5
 Planning:
   Buffers: shared hit=74 read=2
(16 rows)
```

- **Index Only Scan** reads only the index entries for store 7 in December: 323 entries, of
  which 108 are filtered out by status, leaving 215.
- **Heap Fetches: 0**: thanks to `VACUUM`, every page is all-visible, so the table itself was
  never touched (Chapters 3 and 8).
- **Buffers: shared hit=6**: six 8 KB pages instead of the whole table. On the real
  tens-of-millions-row table this took the query from seconds to about a millisecond, and the
  cost no longer grows with history, only with the size of the period asked for.

:::tip Should status be in the index key?
`status` is in `INCLUDE`, so it is filtered after the index range scan. That is fine when most
rows qualify (215 of 323 here). If the dashboard asked for a rare status, a partial index
(`… WHERE status IN ('paid', 'shipped')`) or putting `status` in the key would avoid reading the
non-matching entries. Measure with BUFFERS before choosing.
:::

### What to monitor

- pg_stat_statements: `mean_exec_time` and `total_exec_time` for this query family; alert if the
  mean goes above, say, 50 ms.
- `pg_stat_user_tables.seq_scan` and `seq_tup_read` for `sales_orders`: a new feature that scans
  the table will show up here first.
- Index-only scans depend on VACUUM keeping the visibility map current: watch `Heap Fetches`
  in auto_explain samples and autovacuum frequency on this table (Chapter 8).
- At very large sizes, a pre-aggregated daily table or materialized view refreshed every few
  minutes makes the dashboard independent of order volume.

## Project 2: A Job Queue Under Load

:::eli10 One pile of chores and many helpers
There is one pile of chore cards and ten helpers. If every helper grabs the top card at the same
moment, they fight over it and nine of them wait. If two helpers both take the same card, the
chore is done twice. The trick is: each helper takes the top card that nobody else is holding,
and skips any card another helper already has in their hand.
:::

**Problem statement.** An application sends emails through a `jobs` table: the web app inserts
jobs, and worker processes claim and run them. It worked with two workers. After scaling to 20
workers for a marketing campaign:

- some customers received the same email **twice**;
- workers spend most of their time **waiting**, and throughput barely improved;
- the claim query got **slower every week**; the table has 150,000 finished jobs and a few
  thousand queued.

### Investigation

The original worker code ran two statements without locking:

```pgsql
-- Worker loop, original version (broken)
SELECT id, payload FROM jobs WHERE status = 'queued' ORDER BY run_at LIMIT 1;
-- ... app sends the email ...
UPDATE jobs SET status = 'done' WHERE id = $1;
```

Two workers can read the same row before either updates it, which explains the duplicates. A
first "fix" someone tried, `SELECT … FOR UPDATE`, stopped the duplicates but made every worker
queue behind the one holding the lock on the oldest job, which explains the waiting:

```text
 Worker A                                   | Worker B
--------------------------------------------+--------------------------------------------
 BEGIN;                                     |
 SELECT id FROM jobs WHERE status='queued'  |
   ORDER BY run_at LIMIT 1 FOR UPDATE;      |
   -- locks job 150001                      |
                                            | BEGIN;
                                            | SELECT id FROM jobs WHERE status='queued'
                                            |   ORDER BY run_at LIMIT 1 FOR UPDATE;
                                            |   -- waits for A's lock on 150001 ...
 -- sends email (2 seconds)                 |
 UPDATE jobs SET status='done' ...;         |
 COMMIT;                                    |
                                            |   -- ... wakes up, re-checks: 150001 is no
                                            |   -- longer queued, takes 150002
```

`FOR UPDATE SKIP LOCKED` (Chapter 7) is the tool built for this: each worker skips rows other
workers have locked and takes the next free one. Now the speed problem. Look at the claim query's
plan on a table with 150,000 done and 2,000 queued jobs and no useful index:

```sql
CREATE TABLE jobs (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  payload   jsonb NOT NULL,
  status    text NOT NULL DEFAULT 'queued',
  run_at    timestamptz NOT NULL,
  attempts  int NOT NULL DEFAULT 0,
  locked_at timestamptz
);
INSERT INTO jobs (payload, status, run_at)
SELECT jsonb_build_object('email_id', g),
       CASE WHEN g <= 150000 THEN 'done' ELSE 'queued' END,
       timestamptz '2025-06-01 00:00+00' + g * interval '1 second'
FROM generate_series(1, 152000) g;
ANALYZE jobs;
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
SELECT id FROM jobs
WHERE status = 'queued' AND run_at <= '2025-06-03 00:00+00'
ORDER BY run_at, id
LIMIT 10
FOR UPDATE SKIP LOCKED;
```

```text
                                                         QUERY PLAN
----------------------------------------------------------------------------------------------------------------------------
 Limit (actual rows=10.00 loops=1)
   ->  LockRows (actual rows=10.00 loops=1)
         ->  Sort (actual rows=10.00 loops=1)
               Sort Key: run_at, id
               Sort Method: quicksort  Memory: 127kB
               ->  Seq Scan on jobs (actual rows=2000.00 loops=1)
                     Filter: ((run_at <= '2025-06-03 00:00:00+00'::timestamp with time zone) AND (status = 'queued'::text))
                     Rows Removed by Filter: 150000
(8 rows)
```

Every claim reads all 152,000 rows (150,000 of them finished jobs that will never be needed
again) and sorts the queued ones, just to lock 10. With 20 workers polling every second, that
is millions of wasted row reads per second, and it grows with every finished job.

### Fix

1. **Claim atomically with SKIP LOCKED** in one statement that also marks the jobs as running,
   so the lock is held only for a few milliseconds (the email is sent after commit, outside the
   transaction):

```pgsql
WITH next AS (
  SELECT id FROM jobs
  WHERE status = 'queued' AND run_at <= now()
  ORDER BY run_at, id
  LIMIT 10
  FOR UPDATE SKIP LOCKED
)
UPDATE jobs j
SET status = 'running', attempts = j.attempts + 1, locked_at = now()
FROM next
WHERE j.id = next.id
RETURNING j.id, j.payload, j.attempts;
```

2. **A partial index** that contains only queued jobs, in claim order. It stays small no matter
   how many finished jobs pile up:

```pgsql
CREATE INDEX CONCURRENTLY jobs_ready_idx ON jobs (run_at, id) WHERE status = 'queued';
```

3. **Stop keeping finished jobs in the hot table**: delete them on completion or move them to a
   `jobs_archive` table in batches (or partition by day and drop old partitions, Chapter 11).
   Dead rows from constant updates need aggressive autovacuum (Chapter 8):
   `ALTER TABLE jobs SET (autovacuum_vacuum_scale_factor = 0.01, fillfactor = 80)`.

4. **Recover stuck jobs**: a worker that crashes leaves jobs `running`. A sweeper resets jobs whose
   `locked_at` is older than the maximum job duration, and after N attempts moves them to `failed`.

### Verification

```sql
CREATE TABLE jobs (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  payload   jsonb NOT NULL,
  status    text NOT NULL DEFAULT 'queued',
  run_at    timestamptz NOT NULL,
  attempts  int NOT NULL DEFAULT 0,
  locked_at timestamptz
);
INSERT INTO jobs (payload, status, run_at)
SELECT jsonb_build_object('email_id', g),
       CASE WHEN g <= 150000 THEN 'done' ELSE 'queued' END,
       timestamptz '2025-06-01 00:00+00' + g * interval '1 second'
FROM generate_series(1, 152000) g;
CREATE INDEX jobs_ready_idx ON jobs (run_at, id) WHERE status = 'queued';
ANALYZE jobs;
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
SELECT id FROM jobs
WHERE status = 'queued' AND run_at <= '2025-06-03 00:00+00'
ORDER BY run_at, id
LIMIT 10
FOR UPDATE SKIP LOCKED;
WITH next AS (
  SELECT id FROM jobs
  WHERE status = 'queued' AND run_at <= '2025-06-03 00:00+00'
  ORDER BY run_at, id LIMIT 3
  FOR UPDATE SKIP LOCKED
)
UPDATE jobs j
SET status = 'running', attempts = j.attempts + 1, locked_at = '2025-06-03 00:00+00'
FROM next WHERE j.id = next.id
RETURNING j.id, j.payload, j.attempts;
SELECT status, count(*) FROM jobs GROUP BY status ORDER BY status;
SELECT pg_size_pretty(pg_relation_size('jobs_pkey'))      AS pkey_size,
       pg_size_pretty(pg_relation_size('jobs_ready_idx')) AS ready_idx_size;
```

```text
                                        QUERY PLAN
------------------------------------------------------------------------------------------
 Limit (actual rows=10.00 loops=1)
   ->  LockRows (actual rows=10.00 loops=1)
         ->  Index Scan using jobs_ready_idx on jobs (actual rows=10.00 loops=1)
               Index Cond: (run_at <= '2025-06-03 00:00:00+00'::timestamp with time zone)
               Filter: (status = 'queued'::text)
               Index Searches: 1
(6 rows)

   id   |       payload        | attempts
--------+----------------------+----------
 150001 | {"email_id": 150001} |        1
 150002 | {"email_id": 150002} |        1
 150003 | {"email_id": 150003} |        1
(3 rows)

 status  | count
---------+--------
 done    | 150000
 queued  |   1997
 running |      3
(3 rows)

 pkey_size | ready_idx_size
-----------+----------------
 3360 kB   | 80 kB
(1 row)
```

The claim now reads exactly 10 index entries, already in order, with no sort. The partial index
is a small fraction of the primary key's size because it holds only queued jobs. With
`SKIP LOCKED`, 20 workers claiming at once each get different rows without waiting:

```text
 Worker A                                   | Worker B
--------------------------------------------+--------------------------------------------
 BEGIN; WITH next AS (... LIMIT 10          |
   FOR UPDATE SKIP LOCKED) UPDATE ...;      |
   -- claims 150001..150010                 |
                                            | BEGIN; WITH next AS (... LIMIT 10
                                            |   FOR UPDATE SKIP LOCKED) UPDATE ...;
                                            |   -- skips A's rows, claims 150011..150020
 COMMIT;                                    | COMMIT;
 -- send emails, then mark done             | -- send emails, then mark done
```

:::warning Exactly once is not possible; make jobs idempotent
If a worker sends the email and crashes before marking the job done, the sweeper will retry it.
Queues give *at-least-once* delivery. Make each job safe to repeat: record a sent-marker with a
unique constraint (`INSERT INTO email_log (job_id) … ON CONFLICT DO NOTHING`) before sending, or
use the email provider's idempotency key (Volume 4, Chapter 13).
:::

### What to monitor

- **Queue depth and age**: `SELECT count(*), min(run_at) FROM jobs WHERE status = 'queued' AND
  run_at <= now()`. Alert when the oldest ready job is older than your latency budget.
- **Stuck jobs**: count of `running` jobs with old `locked_at`.
- **Dead tuples and autovacuum** on `jobs` (`n_dead_tup`, `last_autovacuum`); a long-running
  transaction elsewhere will bloat a queue table quickly (Chapter 8).
- **Claim query latency** in pg_stat_statements. Libraries such as pg-boss, Graphile Worker and
  River implement this same pattern; knowing the internals lets you debug them.

## Project 3: Multi-Tenant Isolation with RLS

:::eli10 One school, many classes, one rule
A school keeps every class's homework in one big cupboard. Instead of trusting every teacher to
only take their own class's folder, the cupboard itself reads the teacher's badge and only
opens the right shelf. Even a new teacher who has never heard the rules cannot open the wrong
shelf.
:::

**Problem statement.** A B2B invoicing SaaS stores all customers' data in shared tables with an
`org_id` column. Last month a developer wrote a report query without `WHERE org_id = $1` and one
customer briefly saw another customer's invoices. Security asks for **database-enforced**
isolation that cannot be forgotten in application code, with tests, and without slowing the app
down. The app uses node-postgres behind PgBouncer in transaction mode.

### Investigation

Check how the app connects and whether anything already enforces isolation:

```sql
CREATE TABLE invoices (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id     int NOT NULL,
  number     text NOT NULL,
  amount     numeric(10,2) NOT NULL,
  created_at timestamptz NOT NULL
);
SELECT c.relname, pg_get_userbyid(c.relowner) AS owner,
       c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced
FROM pg_class c WHERE c.relname = 'invoices';
SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user;
```

```text
 relname  |  owner   | rls_enabled | rls_forced
----------+----------+-------------+------------
 invoices | postgres | f           | f
(1 row)

 rolname  | rolsuper | rolbypassrls
----------+----------+--------------
 postgres | t        | t
(1 row)
```

Two findings are typical of real projects: RLS is off, and the application connects as the
**table owner** (here even as a superuser). Owners and superusers bypass RLS (Chapter 10), so
just enabling it would change nothing.

### Fix

1. A dedicated **non-owner role** for the application, with only DML privileges.
2. **RLS enabled and forced** on every tenant table, with a policy reading a per-transaction
   setting through `nullif(…, '')` (safe after the setting is reset).
3. **Indexes that start with `org_id`**, because every query now filters on it.
4. The app sets the tenant with `set_config('app.org_id', $1, true)` at the start of each
   transaction, which works through PgBouncer's transaction mode.

```sql
-- expect: error
CREATE ROLE app_owner NOLOGIN;
CREATE ROLE app_rw NOLOGIN;
CREATE TABLE invoices (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id     int NOT NULL,
  number     text NOT NULL,
  amount     numeric(10,2) NOT NULL,
  created_at timestamptz NOT NULL
);
ALTER TABLE invoices OWNER TO app_owner;
INSERT INTO invoices (org_id, number, amount, created_at)
SELECT 1 + g % 200, 'INV-' || g, (g % 900) + 10,
       timestamptz '2025-01-01 00:00+00' + g * interval '3 minutes'
FROM generate_series(1, 100000) g;
CREATE INDEX invoices_org_created_idx ON invoices (org_id, created_at);
ANALYZE invoices;

GRANT SELECT, INSERT, UPDATE, DELETE ON invoices TO app_rw;
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoices FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON invoices
  USING      (org_id = (SELECT nullif(current_setting('app.org_id', true), '')::int))
  WITH CHECK (org_id = (SELECT nullif(current_setting('app.org_id', true), '')::int));

-- Tests, run as the application role
SET ROLE app_rw;
SELECT count(*) AS no_tenant_set FROM invoices;
BEGIN;
SELECT set_config('app.org_id', '42', true);
SELECT count(*) AS org_42_rows, count(*) FILTER (WHERE org_id <> 42) AS other_orgs
FROM invoices;
INSERT INTO invoices (org_id, number, amount, created_at)
VALUES (7, 'INV-HACK', 1, '2025-06-01');
ROLLBACK;
SELECT count(*) AS after_transaction FROM invoices;
```

```text
 no_tenant_set
---------------
             0
(1 row)

BEGIN

 set_config
------------
 42
(1 row)

 org_42_rows | other_orgs
-------------+------------
         500 |          0
(1 row)

ERROR:  new row violates row-level security policy for table "invoices"

ROLLBACK

 after_transaction
-------------------
                 0
(1 row)
```

Without a tenant, the role sees nothing. With org 42 it sees exactly that org's 500 invoices
and none of anyone else's, even though the query has no `WHERE`. A write into org 7 is refused.
After the transaction the setting is gone (an empty string, handled by `nullif`), so a pooled
connection reused by the next request starts with no tenant.

### Verification: performance

RLS adds the policy condition to every query. Check that the typical query, "latest invoices
for the current org", still uses the index when run **as the app role**:

```sql
CREATE ROLE app_rw NOLOGIN;
CREATE TABLE invoices (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id     int NOT NULL,
  number     text NOT NULL,
  amount     numeric(10,2) NOT NULL,
  created_at timestamptz NOT NULL
);
INSERT INTO invoices (org_id, number, amount, created_at)
SELECT 1 + g % 200, 'INV-' || g, (g % 900) + 10,
       timestamptz '2025-01-01 00:00+00' + g * interval '3 minutes'
FROM generate_series(1, 100000) g;
CREATE INDEX invoices_org_created_idx ON invoices (org_id, created_at);
ANALYZE invoices;
GRANT SELECT ON invoices TO app_rw;
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON invoices
  USING (org_id = (SELECT nullif(current_setting('app.org_id', true), '')::int));
SET ROLE app_rw;
SET app.org_id = '42';
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
SELECT number, amount, created_at FROM invoices
ORDER BY created_at DESC LIMIT 20;
```

```text
                                            QUERY PLAN
--------------------------------------------------------------------------------------------------
 Limit (actual rows=20.00 loops=1)
   InitPlan expr_1
     ->  Result (actual rows=1.00 loops=1)
   ->  Index Scan Backward using invoices_org_created_idx on invoices (actual rows=20.00 loops=1)
         Index Cond: (org_id = (InitPlan expr_1).col1)
         Index Searches: 1
(6 rows)
```

The policy's `org_id = …` became the leading index condition, and the index delivers rows in
`created_at` order (scanned backward), so only 20 rows are read. (The browser's newer
PostgreSQL labels the subquery `InitPlan expr_1`; PostgreSQL 17 and 18 print `InitPlan 1`.)

### What to monitor

- A CI check that fails when any table with an `org_id` column lacks enabled and forced RLS or
  a policy (the query from Chapter 10's exercises).
- Integration tests that run as `app_rw`: tenant A cannot read, update, delete or insert tenant
  B's rows; no tenant means no rows.
- Views over tenant tables must be `security_invoker = true`; background jobs that legitimately
  need all tenants use a separate role with `BYPASSRLS`, audited.
- pg_stat_statements for queries whose plans changed after enabling RLS; check plans as the app
  role, never as a superuser.

## Project 4: The Metrics Table That Outgrew One Table

:::eli10 Moving into a cabinet without stopping work
A family has kept every receipt in one giant box for years. Now it is too big to handle, and
throwing out old receipts takes all weekend. They want a cabinet with one drawer per month, but
they cannot stop using receipts while they move. The trick: put the whole old box into the
cabinet as one big "old stuff" drawer, and start a new drawer for each new month from today.
:::

**Problem statement.** An IoT product stores device readings in one `metrics` table: 2 billion
rows, 900 GB with indexes, growing by 15 million rows a day. Problems:

- The nightly retention job `DELETE FROM metrics WHERE ts < now() - interval '90 days'` runs
  for hours, generates huge WAL, makes replicas lag, and leaves bloat that VACUUM struggles with.
- Autovacuum on the table runs almost continuously; an anti-wraparound vacuum took 19 hours last
  month.
- Index builds for new features take most of a day.

Queries almost always ask for one device over a recent time window. The team wants monthly
partitions with retention by dropping partitions, and at most a few seconds of write blockage
during the switch.

### Investigation

Confirm that partitioning fits (Chapter 11): queries filter on `ts` (yes), retention is by `ts`
(yes), and no unique constraint needs columns other than the key (readings have no primary key;
if they had one, it would become `(device_id, ts)`). Then check the data range the legacy table
covers. Here is a scaled-down copy: three months of one reading per minute, 100 devices:

```sql
CREATE TABLE metrics (
  device_id int NOT NULL,
  ts        timestamptz NOT NULL,
  value     float8 NOT NULL
);
INSERT INTO metrics
SELECT 1 + g % 100, timestamptz '2025-01-01 00:00+00' + g * interval '1 minute', g % 37
FROM generate_series(0, 129599) g;
CREATE INDEX metrics_device_ts_idx ON metrics (device_id, ts);
ANALYZE metrics;
SELECT min(ts), max(ts), count(*) FROM metrics;
```

```text
          min           |          max           | count
------------------------+------------------------+--------
 2025-01-01 00:00:00+00 | 2025-03-31 23:59:00+00 | 129600
(1 row)
```

You cannot convert a table to a partitioned table in place, and copying 900 GB into a new table
takes days. The plan is to **attach the existing table as one big partition** covering
everything up to the next month boundary, and create normal monthly partitions after it.

### Fix

The steps, each with its lock impact:

1. **Add a CHECK constraint matching the future partition bounds, `NOT VALID`** (instant), then
   `VALIDATE CONSTRAINT` (scans the table but takes only a `SHARE UPDATE EXCLUSIVE` lock, so
   reads and writes continue). With this proven constraint, `ATTACH PARTITION` can skip its own
   validation scan.
2. In **one short transaction**: rename the old table, create the partitioned parent with the
   original name, attach the old table as a partition, create the next monthly partitions, and
   create the parent index (PostgreSQL reuses the old table's matching index instead of
   building a new one). Applications keep using the name `metrics`.
3. Schedule creation of future partitions (Chapter 11's function, or pg_partman).

```sql
CREATE TABLE metrics (
  device_id int NOT NULL,
  ts        timestamptz NOT NULL,
  value     float8 NOT NULL
);
INSERT INTO metrics
SELECT 1 + g % 100, timestamptz '2025-01-01 00:00+00' + g * interval '1 minute', g % 37
FROM generate_series(0, 129599) g;
CREATE INDEX metrics_device_ts_idx ON metrics (device_id, ts);

-- Step 1: prove the range without blocking writes
ALTER TABLE metrics ADD CONSTRAINT metrics_legacy_range
  CHECK (ts >= '2025-01-01 00:00+00' AND ts < '2025-04-01 00:00+00') NOT VALID;
ALTER TABLE metrics VALIDATE CONSTRAINT metrics_legacy_range;

-- Step 2: the switch, in one short transaction
BEGIN;
SET LOCAL lock_timeout = '3s';         -- give up instead of queueing behind long queries
ALTER TABLE metrics RENAME TO metrics_legacy;
ALTER INDEX metrics_device_ts_idx RENAME TO metrics_legacy_device_ts_idx;
CREATE TABLE metrics (
  device_id int NOT NULL,
  ts        timestamptz NOT NULL,
  value     float8 NOT NULL
) PARTITION BY RANGE (ts);
ALTER TABLE metrics ATTACH PARTITION metrics_legacy
  FOR VALUES FROM ('2025-01-01 00:00+00') TO ('2025-04-01 00:00+00');
CREATE TABLE metrics_2025_04 PARTITION OF metrics
  FOR VALUES FROM ('2025-04-01 00:00+00') TO ('2025-05-01 00:00+00');
CREATE TABLE metrics_2025_05 PARTITION OF metrics
  FOR VALUES FROM ('2025-05-01 00:00+00') TO ('2025-06-01 00:00+00');
CREATE INDEX metrics_device_ts_idx ON metrics (device_id, ts);
COMMIT;

SELECT relid, isleaf FROM pg_partition_tree('metrics');
SELECT i.indexrelid::regclass AS index_on_partition
FROM pg_inherits h JOIN pg_index i ON i.indexrelid = h.inhrelid
WHERE h.inhparent = 'metrics_device_ts_idx'::regclass ORDER BY 1;
```

```text
      relid      | isleaf
-----------------+--------
 metrics         | f
 metrics_legacy  | t
 metrics_2025_04 | t
 metrics_2025_05 | t
(4 rows)

        index_on_partition
----------------------------------
 metrics_legacy_device_ts_idx
 metrics_2025_04_device_id_ts_idx
 metrics_2025_05_device_id_ts_idx
(3 rows)
```

The legacy table's existing index was attached to the new partitioned index rather than
rebuilt, so step 2 does no heavy work and holds its locks for milliseconds. `lock_timeout`
protects the site: if a long query holds a lock on `metrics`, the migration fails fast and you
retry, instead of every other query queueing behind it (Chapter 7 and Volume 4, Chapter 5).

### Verification

New rows land in the new partitions, and a typical query reads only the partition it needs:

```sql
CREATE TABLE metrics (
  device_id int NOT NULL, ts timestamptz NOT NULL, value float8 NOT NULL
) PARTITION BY RANGE (ts);
CREATE TABLE metrics_legacy PARTITION OF metrics
  FOR VALUES FROM ('2025-01-01 00:00+00') TO ('2025-04-01 00:00+00');
CREATE TABLE metrics_2025_04 PARTITION OF metrics
  FOR VALUES FROM ('2025-04-01 00:00+00') TO ('2025-05-01 00:00+00');
CREATE TABLE metrics_2025_05 PARTITION OF metrics
  FOR VALUES FROM ('2025-05-01 00:00+00') TO ('2025-06-01 00:00+00');
CREATE INDEX metrics_device_ts_idx ON metrics (device_id, ts);
INSERT INTO metrics
SELECT 1 + g % 100, timestamptz '2025-01-01 00:00+00' + g * interval '1 minute', g % 37
FROM generate_series(0, 172799) g;      -- January to April
ANALYZE metrics;
SELECT tableoid::regclass AS partition, count(*) FROM metrics GROUP BY 1 ORDER BY 1;
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
SELECT avg(value) FROM metrics
WHERE device_id = 7
  AND ts >= '2025-04-01 00:00+00' AND ts < '2025-04-08 00:00+00';
```

```text
    partition    | count
-----------------+--------
 metrics_legacy  | 129600
 metrics_2025_04 |  43200
(2 rows)

                                                                                QUERY PLAN
--------------------------------------------------------------------------------------------------------------------------------------------------------------------------
 Aggregate (actual rows=1.00 loops=1)
   ->  Bitmap Heap Scan on metrics_2025_04 metrics (actual rows=101.00 loops=1)
         Recheck Cond: ((device_id = 7) AND (ts >= '2025-04-01 00:00:00+00'::timestamp with time zone) AND (ts < '2025-04-08 00:00:00+00'::timestamp with time zone))
         Heap Blocks: exact=64
         ->  Bitmap Index Scan on metrics_2025_04_device_id_ts_idx (actual rows=101.00 loops=1)
               Index Cond: ((device_id = 7) AND (ts >= '2025-04-01 00:00:00+00'::timestamp with time zone) AND (ts < '2025-04-08 00:00:00+00'::timestamp with time zone))
               Index Searches: 1
(7 rows)
```

Only `metrics_2025_04` is scanned, through its own small index. Retention now works like this:
each month, drop the oldest monthly partition (instant, no dead tuples, little WAL). The legacy
partition covers three months, so it is dropped in one go once its newest data is older than the
retention period; until then, keep running a batched `DELETE` against just
`metrics_legacy` if you must trim it earlier.

```pgsql
-- Monthly retention job (90 days), once the legacy partition has aged out
ALTER TABLE metrics DETACH PARTITION metrics_legacy CONCURRENTLY;
DROP TABLE metrics_legacy;
-- Later months: one statement per month
ALTER TABLE metrics DETACH PARTITION metrics_2025_04 CONCURRENTLY;
DROP TABLE metrics_2025_04;
```

### What to monitor

- **Future partitions exist**: alert if the newest partition's upper bound is less than 30 days
  ahead; without a default partition, a missing partition makes inserts fail.
- **Partition count and size**: keep partitions in a sensible range (monthly here; weekly if a
  month becomes hundreds of GB).
- **Queries without a time filter**: pg_stat_statements entries whose plans scan every
  partition; they get slower as partitions accumulate.
- **Retention job success** and disk usage trend: it should now be a sawtooth, not a ramp.
- If time-series features grow (downsampling, compression), compare TimescaleDB, which automates
  all of this (Chapter 12).

## Project 5: A Search Box That Customers Love

:::eli10 A shop assistant who understands you
A good shop assistant understands "wireless headphones" even if you say "headphone, wireless",
knows you meant "keyboard" when you said "keybord", and shows the best match first. A bad one
only finds things whose label has your exact letters in your exact order.
:::

**Problem statement.** An online store's search box uses
`WHERE name ILIKE '%' || $1 || '%' OR description ILIKE '%' || $1 || '%'`. Customers complain:
"headphones wireless" finds nothing (the name says "Wireless … Headphones"), "keybord" finds
nothing, and results are in random order. The search endpoint is also the slowest endpoint: p95
of 1.2 seconds on 2 million products, and it gets worse as the catalog grows.

### Investigation

A scaled-down catalog with 100,000 generated products plus one real target product:

```sql
CREATE TABLE catalog (
  id          int PRIMARY KEY,
  name        text NOT NULL,
  description text NOT NULL
);
INSERT INTO catalog
SELECT g,
       format('%s %s %s', (ARRAY['Steel', 'Oak', 'Glass', 'Cotton', 'Leather'])[1 + g % 5],
              (ARRAY['Desk', 'Chair', 'Lamp', 'Shelf', 'Rug', 'Mug', 'Bag'])[1 + g % 7], g),
       'A sturdy item for your home, model ' || g
FROM generate_series(1, 100000) g;
INSERT INTO catalog VALUES
  (100001, 'Wireless Noise-Cancelling Headphones',
   'Over-ear headphones with 30 hours of battery and active noise cancelling'),
  (100002, 'Mechanical Keyboard', 'Tactile switches, wireless and wired modes');
ANALYZE catalog;
SELECT id, name FROM catalog
WHERE name ILIKE '%headphones wireless%' OR description ILIKE '%headphones wireless%';
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
SELECT id, name FROM catalog
WHERE name ILIKE '%wireless%' OR description ILIKE '%wireless%';
```

```text
 id | name
----+------
(0 rows)

                                    QUERY PLAN
-----------------------------------------------------------------------------------
 Seq Scan on catalog (actual rows=2.00 loops=1)
   Filter: ((name ~~* '%wireless%'::text) OR (description ~~* '%wireless%'::text))
   Rows Removed by Filter: 100000
(3 rows)
```

Two problems are visible: the word-order search returns nothing (substring matching), and every
search is a sequential scan over all rows, checking two patterns per row.

### Fix

Use full-text search for words (Chapter 9), with a weighted generated column and a GIN index,
plus a trigram index on the name for typo-tolerant suggestions when full-text finds nothing:

```pgsql
ALTER TABLE catalog ADD COLUMN search tsvector GENERATED ALWAYS AS (
  setweight(to_tsvector('english', name), 'A') ||
  setweight(to_tsvector('english', description), 'B')
) STORED;                      -- rewrites the table: run in a maintenance window or
                               -- add a plain column + trigger + batched backfill instead
CREATE INDEX CONCURRENTLY catalog_search_idx ON catalog USING gin (search);
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX CONCURRENTLY catalog_name_trgm_idx ON catalog USING gin (name gin_trgm_ops);
```

The search query: full-text first, ranked; if it finds nothing, suggestions by word similarity.

### Verification

```sql
CREATE EXTENSION pg_trgm;
CREATE TABLE catalog (
  id          int PRIMARY KEY,
  name        text NOT NULL,
  description text NOT NULL
);
INSERT INTO catalog
SELECT g,
       format('%s %s %s', (ARRAY['Steel', 'Oak', 'Glass', 'Cotton', 'Leather'])[1 + g % 5],
              (ARRAY['Desk', 'Chair', 'Lamp', 'Shelf', 'Rug', 'Mug', 'Bag'])[1 + g % 7], g),
       'A sturdy item for your home, model ' || g
FROM generate_series(1, 100000) g;
INSERT INTO catalog VALUES
  (100001, 'Wireless Noise-Cancelling Headphones',
   'Over-ear headphones with 30 hours of battery and active noise cancelling'),
  (100002, 'Mechanical Keyboard', 'Tactile switches, wireless and wired modes');
ALTER TABLE catalog ADD COLUMN search tsvector GENERATED ALWAYS AS (
  setweight(to_tsvector('english', name), 'A') ||
  setweight(to_tsvector('english', description), 'B')
) STORED;
CREATE INDEX catalog_search_idx ON catalog USING gin (search);
CREATE INDEX catalog_name_trgm_idx ON catalog USING gin (name gin_trgm_ops);
ANALYZE catalog;

-- 1. Word order no longer matters, and the name match ranks first
SELECT id, name, round(ts_rank(search, q)::numeric, 3) AS rank
FROM catalog, websearch_to_tsquery('english', 'headphones wireless') AS q
WHERE search @@ q ORDER BY rank DESC LIMIT 5;

-- 2. "wireless" matches both products; the one with it in the name ranks higher
SELECT id, name, round(ts_rank(search, q)::numeric, 3) AS rank
FROM catalog, websearch_to_tsquery('english', 'wireless') AS q
WHERE search @@ q ORDER BY rank DESC LIMIT 5;

-- 3. The plan uses the GIN index
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
SELECT id FROM catalog WHERE search @@ websearch_to_tsquery('english', 'wireless');

-- 4. Typo: full-text finds nothing, trigram suggestions rescue it
SELECT count(*) AS fts_hits
FROM catalog WHERE search @@ websearch_to_tsquery('english', 'keybord');
SELECT id, name, round(word_similarity('keybord', name)::numeric, 3) AS score
FROM catalog WHERE 'keybord' <% name
ORDER BY score DESC LIMIT 3;
```

```text
   id   |                 name                 | rank
--------+--------------------------------------+-------
 100001 | Wireless Noise-Cancelling Headphones | 0.972
(1 row)

   id   |                 name                 | rank
--------+--------------------------------------+-------
 100001 | Wireless Noise-Cancelling Headphones | 0.608
 100002 | Mechanical Keyboard                  | 0.243
(2 rows)

                                QUERY PLAN
--------------------------------------------------------------------------
 Bitmap Heap Scan on catalog (actual rows=2.00 loops=1)
   Recheck Cond: (search @@ '''wireless'''::tsquery)
   Heap Blocks: exact=1
   ->  Bitmap Index Scan on catalog_search_idx (actual rows=2.00 loops=1)
         Index Cond: (search @@ '''wireless'''::tsquery)
         Index Searches: 1
(6 rows)

 fts_hits
----------
        0
(1 row)

   id   |        name         | score
--------+---------------------+-------
 100002 | Mechanical Keyboard | 0.625
(1 row)
```

All four behaviours the customers asked for now work, and each query is served by an index:
the full-text match reads two rows from the GIN index instead of scanning 100,002 rows, and the
typo suggestion can use the trigram index through the `<%` operator.

:::tip Search quality is a product feature
Log searches that return zero results (a table with the query text and a timestamp is enough)
and review them weekly: they tell you which synonyms, spellings and missing products matter.
Add synonyms with a custom dictionary or by expanding the query in the app. When requirements
grow to facets over millions of products, per-customer personalization or BM25-quality ranking,
revisit the search-engine decision from Chapter 9.
:::

### What to monitor

- Search latency (p95) and the zero-result rate.
- GIN pending-list size and autovacuum on `catalog`: heavy catalog imports with
  `fastupdate = on` can make the first searches afterwards slow (Chapter 9).
- pg_stat_statements for the search queries, and for any `ILIKE '%…%'` queries that sneak back in.
- Write cost: each product update now also updates the GIN indexes; watch import job durations.

## Practice

:::question Q1. In Project 1, why was date(created_at) >= '2025-12-01' slow even before considering indexes on store_id?
**Answer:** Wrapping the column in a function means a plain index on `created_at` cannot be used
for the condition (an expression index on `date(created_at)` could, but a half-open range on the
raw column is simpler and works with the composite index). Without a usable index the planner
had to read every row.
:::

:::question Q2. What does Heap Fetches: 0 in an Index Only Scan tell you, and what keeps it near zero?
**Answer:** No table pages had to be read to check row visibility: every page touched was marked
all-visible in the visibility map, so the answer came from the index alone. VACUUM (autovacuum)
sets those bits; on frequently updated tables heap fetches rise until the next vacuum.
:::

:::question Q3. Why does FOR UPDATE without SKIP LOCKED make job workers wait, and what does SKIP LOCKED change?
**Answer:** All workers try to lock the same "oldest queued" row; all but one wait for that lock
until the holder commits. With `SKIP LOCKED`, a worker ignores rows already locked by others and
locks the next available ones, so many workers claim different jobs in parallel without waiting.
:::

:::question Q4. Why is a partial index WHERE status = 'queued' a good fit for a job queue?
**Answer:** The claim query only ever looks for queued jobs, which are a tiny fraction of the
table. The partial index contains only those rows, in claim order, so it stays small and fast
regardless of how many finished jobs accumulate, and it is cheap to maintain because rows leave it
when they stop being queued.
:::

:::question Q5. In Project 3 the app connected as a superuser. Why would ENABLE ROW LEVEL SECURITY alone have changed nothing?
**Answer:** Superusers and roles with `BYPASSRLS` always bypass policies, and table owners bypass
them unless `FORCE ROW LEVEL SECURITY` is set. The fix needs a separate non-owner application
role, plus `FORCE` as a second line of defence.
:::

:::question Q6. In Project 4, what does the NOT VALID plus VALIDATE CONSTRAINT step buy you?
**Answer:** `ATTACH PARTITION` must prove that every existing row fits the partition bounds.
If a validated CHECK constraint already proves it, the attach skips the scan. Adding the
constraint `NOT VALID` is instant, and `VALIDATE CONSTRAINT` scans with a lock that does not block
reads or writes, so the expensive part happens without blocking the application.
:::

:::question Q7. A teammate suggests fixing Project 5 with a B-tree index on name. Would it help?
**Answer:** No. A B-tree index helps equality, ranges and left-anchored `LIKE 'abc%'` patterns
(with the right operator class), but not `ILIKE '%term%'`, word-order-independent matching,
stemming or ranking. GIN on a tsvector and a trigram index are the right tools.
:::

:::exercise Diagnose a slow "my orders" page
On the sample shop data scaled up, the "my orders" page runs
`SELECT id, status, ordered_at FROM big_orders WHERE customer_id = $1 ORDER BY ordered_at DESC
LIMIT 10`. Build a `big_orders` table with 200,000 rows for 2,000 customers, show the plan
before and after your fix, and explain the improvement.

**Solution**

```sql
CREATE TABLE big_orders (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id int NOT NULL,
  status      text NOT NULL,
  ordered_at  timestamptz NOT NULL
);
INSERT INTO big_orders (customer_id, status, ordered_at)
SELECT 1 + g % 2000, (ARRAY['paid', 'shipped', 'delivered'])[1 + g % 3],
       timestamptz '2025-01-01 00:00+00' + g * interval '2 minutes'
FROM generate_series(1, 200000) g;
ANALYZE big_orders;
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
SELECT id, status, ordered_at FROM big_orders
WHERE customer_id = 42 ORDER BY ordered_at DESC LIMIT 10;
CREATE INDEX big_orders_customer_ordered_idx ON big_orders (customer_id, ordered_at DESC);
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
SELECT id, status, ordered_at FROM big_orders
WHERE customer_id = 42 ORDER BY ordered_at DESC LIMIT 10;
```

```text
                           QUERY PLAN
-----------------------------------------------------------------
 Limit (actual rows=10.00 loops=1)
   ->  Sort (actual rows=10.00 loops=1)
         Sort Key: ordered_at DESC
         Sort Method: top-N heapsort  Memory: 26kB
         ->  Seq Scan on big_orders (actual rows=100.00 loops=1)
               Filter: (customer_id = 42)
               Rows Removed by Filter: 199900
(7 rows)

CREATE INDEX

                                            QUERY PLAN
--------------------------------------------------------------------------------------------------
 Limit (actual rows=10.00 loops=1)
   ->  Index Scan using big_orders_customer_ordered_idx on big_orders (actual rows=10.00 loops=1)
         Index Cond: (customer_id = 42)
         Index Searches: 1
(4 rows)
```

Before: a sequential scan reads all 200,000 rows, keeps the 100 for customer 42, and sorts them
with a top-N heapsort to return 10. After: the composite index has the equality column first and
the sort column second, so PostgreSQL jumps to customer 42 and reads the first 10 entries already
in `ordered_at DESC` order: no sort and only 10 rows read. Adding `INCLUDE (status)` would make it
an index-only scan.
:::

:::exercise Add retries and dead-lettering to the job queue
Extend Project 2's queue: jobs that fail are retried up to 3 attempts with a growing delay
(1 minute, then 4 minutes), after which they move to status `failed`. Write a single `UPDATE`
that records a failure for a job, and demonstrate it on one job failing three times.

**Solution**

```sql
CREATE TABLE jobs (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  status     text NOT NULL DEFAULT 'queued',
  run_at     timestamptz NOT NULL,
  attempts   int NOT NULL DEFAULT 0,
  last_error text
);
INSERT INTO jobs (run_at) VALUES ('2025-06-01 10:00+00');

-- What a worker runs when job 1 fails (attempts was incremented when it was claimed)
PREPARE fail_job(bigint, text, timestamptz) AS
UPDATE jobs
SET status     = CASE WHEN attempts >= 3 THEN 'failed' ELSE 'queued' END,
    run_at     = $3 + make_interval(mins => (attempts * attempts)),
    last_error = $2
WHERE id = $1
RETURNING id, status, attempts, run_at;

UPDATE jobs SET status = 'running', attempts = attempts + 1 WHERE id = 1;
EXECUTE fail_job(1, 'SMTP timeout', '2025-06-01 10:00+00');
UPDATE jobs SET status = 'running', attempts = attempts + 1 WHERE id = 1;
EXECUTE fail_job(1, 'SMTP timeout', '2025-06-01 10:01+00');
UPDATE jobs SET status = 'running', attempts = attempts + 1 WHERE id = 1;
EXECUTE fail_job(1, 'Mailbox does not exist', '2025-06-01 10:05+00');
```

```text
 id | status | attempts |         run_at
----+--------+----------+------------------------
  1 | queued |        1 | 2025-06-01 10:01:00+00
(1 row)

UPDATE 1

 id | status | attempts |         run_at
----+--------+----------+------------------------
  1 | queued |        2 | 2025-06-01 10:05:00+00
(1 row)

UPDATE 1

 id | status | attempts |         run_at
----+--------+----------+------------------------
  1 | failed |        3 | 2025-06-01 10:14:00+00
(1 row)
```

The delay grows as attempts² minutes (1, then 4). On the third failure the job becomes `failed`
and leaves the partial index of queued jobs, so workers never see it again. A dashboard or alert
on `status = 'failed'` lets someone inspect `last_error` and requeue it manually.
:::

:::exercise Prove the tenant isolation in one test query
Your CI pipeline needs a single SQL test for Project 3 that returns one row per check with
`pass` true or false: (1) no tenant means no rows, (2) tenant 5 sees only tenant 5, (3) inserting
into another tenant fails. Write it so it runs as the application role and leaves no data behind.

**Solution**

```sql
CREATE ROLE app_rw NOLOGIN;
CREATE TABLE invoices (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id int NOT NULL, amount numeric NOT NULL
);
INSERT INTO invoices (org_id, amount) SELECT 1 + g % 10, g FROM generate_series(1, 1000) g;
GRANT SELECT, INSERT ON invoices TO app_rw;
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON invoices
  USING      (org_id = (SELECT nullif(current_setting('app.org_id', true), '')::int))
  WITH CHECK (org_id = (SELECT nullif(current_setting('app.org_id', true), '')::int));

CREATE FUNCTION rls_cross_insert_blocked() RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO invoices (org_id, amount) VALUES (6, 1);
  RETURN false;                                  -- insert worked: isolation broken
EXCEPTION WHEN insufficient_privilege THEN
  RETURN true;                                   -- RLS refused the row
END $$;

SET ROLE app_rw;
BEGIN;
SELECT 'no tenant, no rows' AS check_name, count(*) = 0 AS pass FROM invoices;
SELECT set_config('app.org_id', '5', true);
SELECT 'tenant 5 sees only tenant 5' AS check_name,
       count(*) > 0 AND bool_and(org_id = 5) AS pass FROM invoices;
SELECT 'cross-tenant insert blocked' AS check_name, rls_cross_insert_blocked() AS pass;
ROLLBACK;
```

```text
     check_name     | pass
--------------------+------
 no tenant, no rows | t
(1 row)

 set_config
------------
 5
(1 row)

         check_name          | pass
-----------------------------+------
 tenant 5 sees only tenant 5 | t
(1 row)

         check_name          | pass
-----------------------------+------
 cross-tenant insert blocked | t
(1 row)

ROLLBACK
```

An RLS `WITH CHECK` violation raises SQLSTATE `42501` (`insufficient_privilege`), which the
helper function catches. Wrapping the test in a transaction and rolling back leaves no data
behind. In a real suite, run the same checks for every tenant table, generated from the catalog.
:::

:::remember
- Start every investigation from symptoms and numbers, reproduce with realistic data, and read
  the plan bottom up: rows removed by filter and buffers tell the story.
- Composite indexes put equality columns first and range or sort columns next; INCLUDE columns
  enable index-only scans, which need VACUUM to keep the visibility map current.
- Job queues: claim with one UPDATE … FOR UPDATE SKIP LOCKED, index only queued jobs, keep
  finished jobs out of the hot table, make jobs idempotent and retry with backoff.
- Multi-tenant RLS: non-owner app role, ENABLE and FORCE, nullif-safe settings via set_config(…,
  true), org_id-leading indexes, tests that run as the app role.
- Convert a huge table to partitioning by attaching it as one legacy partition, after proving
  its range with a NOT VALID then VALIDATE constraint; use lock_timeout for the switch.
- Search: weighted tsvector in a generated column with GIN, websearch_to_tsquery for input,
  trigram suggestions for typos, and log zero-result searches.
- After every fix, decide what to monitor so the same problem cannot quietly return.
:::
