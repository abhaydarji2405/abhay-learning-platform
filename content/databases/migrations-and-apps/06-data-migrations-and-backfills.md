# Data Migrations and Backfills

:::goals
- Tell schema migrations and data migrations apart, and decide where each one should run
- Explain why one giant `UPDATE` hurts a production database (locks, bloat, WAL, no resume)
- Backfill in keyset batches with commits, pauses and a progress table that makes the job resumable
- Write the same backfill as a Node.js job with safety checks
- Use dual writes, shadow columns and feature flags to switch data over safely
- Verify a data migration with counts, mismatch queries and checksums
- Move data between tables and between databases without long locks
:::

## Schema Changes vs Data Changes

:::eli10 New shelves and moving the books
Putting up a new shelf in the library takes ten minutes. Moving fifty thousand books onto it takes weeks, and the library must stay open while you do it. You would not close the library for weeks. You move a trolley of books at a time, between visitors, and keep a note of where you got to so you can carry on tomorrow.
:::

So far most migrations changed the **shape** of the database: add a column, add a constraint, build an index. A **data migration** changes the **contents**: fill a new column for existing rows, fix bad values, split one column into two, move rows to another table.

| | Schema migration | Data migration |
|---|---|---|
| Example | `ADD COLUMN total numeric` | Compute `total` for 40 million old orders |
| Duration | Milliseconds (if done safely) | Minutes to days |
| Size of transaction | Tiny | Must be split into many small ones |
| Rerunnable? | History table guarantees once | Must be idempotent and resumable |
| Where it runs | Migration tool, during deploy | Often a separate job, after deploy |

A filled-in new column for old rows is called a **backfill**. Backfills are the most common data migration, and they appear in almost every expand and contract change (Chapter 5).

### Where should a data migration live?

| Size of the change | Good home |
|---|---|
| Small table (thousands of rows), reference data | Inside a normal migration file, in SQL |
| Medium (up to a few million rows) | Separate migration file with a batched SQL loop |
| Large (tens of millions and up), or needs app logic | A background job or script run after deploy, with progress tracking |

:::warning Do not use application models inside migrations
It is tempting to write a data migration with your ORM: `for (const o of await prisma.order.findMany()) ...`. Six months later the `Order` model has new required fields or a renamed column, and this old migration no longer compiles or behaves differently when a new environment replays it. Migrations must describe the database **as it was at that point in history**. Write data migrations in SQL (or with a query builder against explicit table and column names), not with today's models.
:::

## Why One Big UPDATE Hurts

The obvious backfill is one statement:

```pgsql
UPDATE orders SET total = (SELECT sum(quantity * unit_price)
                           FROM order_items WHERE order_id = orders.id);
```

On the sample shop (28 orders) it is instant. On 40 million orders it causes four problems at once:

1. **Row locks for the whole duration.** Every updated row stays locked until the single transaction commits. Any app request that updates one of those orders (a status change, a payment callback) waits, possibly for many minutes.
2. **Bloat.** PostgreSQL's MVCC (Volume 3 Chapter 6) never updates a row in place: every `UPDATE` writes a **new version** of the row and leaves the old one as a dead tuple. Updating every row roughly **doubles** the table on disk, and vacuum cannot clean the old versions until the transaction ends.
3. **A burst of WAL.** Every new row version goes to the write-ahead log. Replicas fall behind (replication lag), backups grow, and disk I/O spikes for everyone.
4. **All or nothing.** If it fails after 50 minutes (a deadlock, a deploy restarts the job, a timeout), everything rolls back and you start from zero.

You can watch the bloat happen. This creates 100,000 rows, updates every one of them in one statement, and measures the table's size on disk:

```sql
-- db: empty
CREATE TABLE events (
  id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  payload text NOT NULL,
  kind    text
);
INSERT INTO events (payload)
SELECT 'type=' || (ARRAY['click', 'view', 'buy'])[1 + g % 3]
FROM generate_series(1, 100000) AS g;

SELECT pg_size_pretty(pg_relation_size('events')) AS size_before;

-- The naive backfill: one statement, one transaction, every row
UPDATE events SET kind = split_part(payload, '=', 2);

SELECT pg_size_pretty(pg_relation_size('events')) AS size_after;
```
```text
 size_before
-------------
 5096 kB
(1 row)

UPDATE 100000

 size_after
------------
 10 MB
(1 row)
```

The table doubled. The old row versions are dead space until vacuum reclaims it for reuse (plain `VACUUM` does not give the space back to the operating system; Volume 3 Chapter 8). Batching does not avoid writing new versions, but because each batch commits, vacuum can clean up behind you and the freed space is reused by the next batches, so the table grows far less.

## Batched Backfills

:::eli10 Eating a pizza
You cannot eat a whole pizza in one bite, and if you try, you choke. You eat it slice by slice, and between slices you can stop, drink, or answer the door. A batched backfill eats the table slice by slice, and commits after each slice so the database can breathe.
:::

The recipe:

1. **Small batches** (typically 1,000 to 10,000 rows, or whatever runs in well under a second).
2. **Keyset batching**: walk the primary key in order (`WHERE id > last_id ... ORDER BY id LIMIT n`), never `OFFSET`, which gets slower with every batch (Volume 1).
3. **Commit after every batch**, so locks are released and vacuum can work.
4. **Only touch rows that need it** (`WHERE total IS NULL`), which makes the job **idempotent**: run it again and it does nothing new.
5. **Pause** between batches to leave room for production traffic.
6. **Record progress**, so a restart continues where it stopped.

### A batched backfill in SQL

PL/pgSQL `DO` blocks and procedures may `COMMIT` inside a loop (PostgreSQL 11+), as long as they are not called inside an outer transaction. Here the shop's orders get a new `total` column, backfilled 10 orders at a time with a progress table:

```sql
-- Migration (schema): the new column, nullable, instant
ALTER TABLE orders ADD COLUMN total numeric(12, 2);

-- Progress table: one row per backfill job
CREATE TABLE backfill_progress (
  job        text PRIMARY KEY,
  last_id    bigint NOT NULL DEFAULT 0,
  rows_done  bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO backfill_progress (job) VALUES ('orders_total');

-- The backfill job
DO $$
DECLARE
  batch_size constant int := 10;
  v_last     bigint;
  v_max      bigint;
  v_rows     int;
BEGIN
  SELECT last_id INTO v_last FROM backfill_progress WHERE job = 'orders_total';
  LOOP
    -- pick the next slice of ids by primary key
    SELECT max(id) INTO v_max FROM (
      SELECT id FROM orders WHERE id > v_last ORDER BY id LIMIT batch_size
    ) s;
    EXIT WHEN v_max IS NULL;

    UPDATE orders o
    SET total = coalesce((SELECT sum(quantity * unit_price)
                          FROM order_items i WHERE i.order_id = o.id), 0)
    WHERE o.id > v_last AND o.id <= v_max
      AND o.total IS NULL;                       -- idempotent
    GET DIAGNOSTICS v_rows = ROW_COUNT;

    UPDATE backfill_progress
    SET last_id = v_max, rows_done = rows_done + v_rows, updated_at = now()
    WHERE job = 'orders_total';

    RAISE NOTICE 'orders up to id % done (% rows)', v_max, v_rows;
    COMMIT;                                      -- release locks, let vacuum work
    PERFORM pg_sleep(0.01);                      -- breathe (use 0.1 to 1 s in production)
    v_last := v_max;
  END LOOP;
END $$;

SELECT job, last_id, rows_done FROM backfill_progress;
SELECT count(*) FILTER (WHERE total IS NULL) AS still_null, sum(total) AS revenue
FROM orders;
```
```text
INSERT 0 1

NOTICE:  orders up to id 10 done (10 rows)
NOTICE:  orders up to id 20 done (10 rows)
NOTICE:  orders up to id 28 done (8 rows)
DO

     job      | last_id | rows_done
--------------+---------+-----------
 orders_total |      28 |        28
(1 row)

 still_null | revenue
------------+----------
          0 | 13163.29
(1 row)
```

Each slice is its own transaction. If the job dies after the second batch, `backfill_progress` says `last_id = 20`, and the next run continues from order 21. Even without the progress table, `AND o.total IS NULL` means a rerun would skip finished rows.

:::tip Batch by key range, not by "rows that are still NULL"
A tempting loop is `UPDATE ... WHERE id IN (SELECT id FROM orders WHERE total IS NULL LIMIT 1000)`. It works, but each batch must scan past all the rows already done to find NULLs, unless an index covers that condition, so it gets slower as it goes. Walking the primary key (`id > last_id`) uses the primary key index and costs the same for the last batch as for the first. Gaps in the ids are fine: a batch just touches fewer rows.
:::

### Running the job as a procedure

Wrapping the loop in a procedure makes it reusable, parameterised and easy to call from a scheduler or a deploy step:

```sql
ALTER TABLE customers ADD COLUMN email_domain text;

CREATE PROCEDURE backfill_email_domain(batch_size int DEFAULT 5)
LANGUAGE plpgsql AS $$
DECLARE v_last bigint := 0; v_max bigint;
BEGIN
  LOOP
    SELECT max(id) INTO v_max
    FROM (SELECT id FROM customers WHERE id > v_last ORDER BY id LIMIT batch_size) s;
    EXIT WHEN v_max IS NULL;
    UPDATE customers SET email_domain = split_part(email, '@', 2)
    WHERE id > v_last AND id <= v_max AND email_domain IS NULL;
    COMMIT;
    v_last := v_max;
  END LOOP;
END $$;

CALL backfill_email_domain(5);
SELECT email_domain, count(*) FROM customers GROUP BY email_domain;
```
```text
 email_domain | count
--------------+-------
 example.com  |    12
(1 row)
```

`CALL` must run outside an explicit transaction for the inner `COMMIT`s to work. Migration tools usually wrap files in a transaction, so a procedure like this is typically **created** by a migration and **called** by a separate job (or by a migration marked non-transactional).

### The same job in Node.js

For large tables, a script outside the database gives you more control: logging, metrics, pausing when replicas fall behind, and a clean stop on `Ctrl-C` or a deploy.

```ts
// scripts/backfill-orders-total.ts
import pg from "pg";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
const BATCH = Number(process.env.BATCH ?? 2000);
const PAUSE_MS = Number(process.env.PAUSE_MS ?? 200);
const MAX_LAG_BYTES = 64 * 1024 * 1024; // pause if a replica is 64 MB behind
let stopping = false;
process.on("SIGTERM", () => (stopping = true));
process.on("SIGINT", () => (stopping = true));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function replicaLagBytes(): Promise<number> {
  const { rows } = await pool.query(
    `SELECT coalesce(max(pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn)), 0)::bigint
            AS lag
     FROM pg_stat_replication`,
  );
  return Number(rows[0].lag);
}

async function main() {
  let { rows } = await pool.query(
    `INSERT INTO backfill_progress (job) VALUES ('orders_total')
     ON CONFLICT (job) DO UPDATE SET job = EXCLUDED.job
     RETURNING last_id`,
  );
  let lastId = Number(rows[0].last_id);

  while (!stopping) {
    while ((await replicaLagBytes()) > MAX_LAG_BYTES) await sleep(5000);

    const started = Date.now();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL statement_timeout = '30s'");
      const res = await client.query(
        `WITH batch AS (
           SELECT id FROM orders WHERE id > $1 ORDER BY id LIMIT $2
         ), upd AS (
           UPDATE orders o
           SET total = coalesce((SELECT sum(quantity * unit_price)
                                 FROM order_items i WHERE i.order_id = o.id), 0)
           FROM batch WHERE o.id = batch.id AND o.total IS NULL
           RETURNING o.id
         )
         SELECT (SELECT max(id) FROM batch) AS max_id,
                (SELECT count(*) FROM upd) AS updated`,
        [lastId, BATCH],
      );
      const { max_id, updated } = res.rows[0];
      if (max_id === null) {
        await client.query("COMMIT");
        console.log("done");
        break;
      }
      await client.query(
        `UPDATE backfill_progress
         SET last_id = $1, rows_done = rows_done + $2, updated_at = now()
         WHERE job = 'orders_total'`,
        [max_id, updated],
      );
      await client.query("COMMIT");
      lastId = Number(max_id);
      console.log(`up to id ${lastId}: ${updated} rows in ${Date.now() - started} ms`);
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
    await sleep(PAUSE_MS);
  }
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
```

What makes this production-grade:

- **Progress is committed in the same transaction as the batch**, so progress never claims more than was really done.
- **`statement_timeout`** stops a batch that suddenly becomes slow (a missing index, a lock) instead of letting it run for an hour.
- **Replica lag check** (`pg_stat_replication`, Volume 3 Chapter 14) pauses the job while replicas catch up, so read replicas do not serve stale data.
- **Graceful stop**: `SIGTERM` (sent by Kubernetes or your deploy tool) finishes the current batch and exits cleanly; the next run resumes.
- **Small pool** (`max: 2`): a backfill must never compete with the app for connections.

:::concept Choosing the batch size
Start with 1,000 to 5,000 rows and measure. The goal is a batch that takes about 100 to 500 ms. Bigger batches hold row locks longer and produce WAL in bursts; tiny batches spend most of their time on round trips and commits. If batch time grows as the job runs, something is scanning more each time (often the "still NULL" pattern without an index). Total time is roughly `rows / batch_size * (batch_time + pause)`: 40 million rows in batches of 5,000 at 300 ms plus 200 ms pause is about 67 minutes.
:::

## Dual Writes, Shadow Columns and Feature Flags

:::eli10 Writing in two notebooks
While a class moves from an old register to a new one, the teacher writes every name in both for a week. At the end of the week she compares the two. Only when they match perfectly does she throw the old one away.
:::

A backfill fixes **old** rows. But while it runs, the app keeps writing **new** rows and changing old ones. Something must keep the new structure correct for those writes too. There are two ways.

### Dual writes in the application

The new code writes both the old and the new structure in the same transaction:

```ts
// During the migration window: write both shapes in one transaction
await db.transaction(async (tx) => {
  await tx.query(
    `UPDATE orders SET status = $2, status_v2 = $3 WHERE id = $1`,
    [orderId, legacyStatus, newStatus],
  );
});
```

Easy to read, but every code path that writes must be updated, including scripts, admin tools and other services. Miss one and the two copies drift apart.

### Dual writes in the database (triggers)

A trigger (Chapter 5's sync trigger) catches **every** write, whatever code sends it. That is why triggers are the usual choice during expand and contract. The cost is a little extra work per write and logic that is less visible to application developers, so remove the trigger in the contract step.

### The race between backfill and dual writes

Be careful about ordering. If the backfill computes a value from the old column while a user changes that row, the backfill might overwrite a newer value written by the dual-write path. Two rules prevent it:

- **Turn dual writes on first, then start the backfill.** New and changed rows are handled by the trigger or code; the backfill only fills rows nobody touched.
- **Make the backfill skip rows already done**: `WHERE new_col IS NULL` (or `IS DISTINCT FROM` the computed value), inside the same `UPDATE`, so the check and the write happen atomically on each row.

### Shadow columns and shadow reads

A **shadow column** (or shadow table) is the new structure being filled in the background while all reads still use the old one. Before switching, you can run **shadow reads**: the app reads both, returns the old value, and logs any difference. When the mismatch rate is zero for long enough, you switch.

### Feature flags for the switch

The switch from old to new reads should not need a deploy, and should be reversible in seconds. A feature flag does that, and lets you move gradually (1% of requests, then 10%, then everyone):

```js
// A tiny flag check: read from the new column for a percentage of customers
const flags = { readOrderTotalFromColumn: 25 }; // percent rollout

function useNewPath(flag, customerId) {
  return customerId % 100 < flags[flag];
}

function orderTotal(order) {
  if (useNewPath("readOrderTotalFromColumn", order.customerId)) {
    return order.total; // new: stored column
  }
  return order.items.reduce((s, i) => s + i.quantity * i.unitPrice, 0); // old: computed
}

const order = { customerId: 7, total: 99.5, items: [{ quantity: 1, unitPrice: 99.5 }] };
console.log(useNewPath("readOrderTotalFromColumn", 7), orderTotal(order));
const other = { ...order, customerId: 42 };
console.log(useNewPath("readOrderTotalFromColumn", 42), orderTotal(other));
```

Customer 7 falls inside the 25% rollout and reads the new column; customer 42 still uses the old computation. Both return the same number, which is the whole point.

## Verifying a Data Migration

:::eli10 Counting the sheep
A shepherd moving sheep from one field to another counts them at the gate on the way out and on the way in. If the numbers match, nobody got lost. If they do not, he goes looking before it gets dark.
:::

Never assume a backfill worked. Prove it with queries, before you switch reads and again before the contract step.

**1. Nothing left to do.** Count rows that the backfill should have filled:

```pgsql
SELECT count(*) AS remaining FROM orders WHERE total IS NULL;
```

**2. Old and new agree.** Compare the new value with a fresh computation from the source of truth, using `IS DISTINCT FROM` so NULLs are compared correctly:

```sql
ALTER TABLE orders ADD COLUMN total numeric(12, 2);
UPDATE orders o SET total = coalesce((SELECT sum(quantity * unit_price)
                                      FROM order_items i WHERE i.order_id = o.id), 0);

-- Simulate a bug: one order got a wrong value during the backfill
UPDATE orders SET total = total + 1 WHERE id = 4;

SELECT o.id, o.total AS stored, coalesce(sum(i.quantity * i.unit_price), 0) AS expected
FROM orders o LEFT JOIN order_items i ON i.order_id = o.id
GROUP BY o.id, o.total
HAVING o.total IS DISTINCT FROM coalesce(sum(i.quantity * i.unit_price), 0);
```
```text
 id | stored | expected
----+--------+----------
  4 |  38.98 |    37.98
(1 row)
```

**3. Checksums for copies.** When rows are copied to another table or database, compare an aggregate fingerprint of both sides instead of shipping every row around. `md5(string_agg(...))` over a stable ordering gives one value per side:

```sql
CREATE TABLE customers_copy AS SELECT * FROM customers;

SELECT 'customers' AS side, count(*) AS rows,
       md5(string_agg(id || '|' || email || '|' || coalesce(city, ''), ',' ORDER BY id))
FROM customers
UNION ALL
SELECT 'customers_copy', count(*),
       md5(string_agg(id || '|' || email || '|' || coalesce(city, ''), ',' ORDER BY id))
FROM customers_copy;
```
```text
      side      | rows |               md5
----------------+------+----------------------------------
 customers      |   12 | d549b74c7728f6864eba63ba2428106b
 customers_copy |   12 | d549b74c7728f6864eba63ba2428106b
(2 rows)
```

Same count and same hash: the copy is identical for the columns compared. On huge tables, compute the checksum per id range (for example per 100,000 ids) on both sides, so a mismatch points to a small range to inspect.

**4. Watch production.** After switching reads, compare error rates and key business numbers (orders per hour, revenue per day) with the period before the switch.

## Moving Data Between Tables

Typical cases: archiving old rows, splitting a table, merging two tables. The core statement is `INSERT ... SELECT`, done in batches and made idempotent with `ON CONFLICT DO NOTHING`, so a rerun does not duplicate rows:

```sql
CREATE TABLE orders_archive (LIKE orders INCLUDING INDEXES);

-- Copy delivered and cancelled orders from the first half of 2025, idempotently
INSERT INTO orders_archive
SELECT * FROM orders
WHERE status IN ('delivered', 'cancelled') AND ordered_at < '2025-07-01'
ON CONFLICT (id) DO NOTHING;

-- Running it again copies nothing new
INSERT INTO orders_archive
SELECT * FROM orders
WHERE status IN ('delivered', 'cancelled') AND ordered_at < '2025-07-01'
ON CONFLICT (id) DO NOTHING;

SELECT count(*) AS archived FROM orders_archive;
```
```text
INSERT 0 16

INSERT 0 0

 archived
----------
       16
(1 row)
```

`LIKE orders INCLUDING INDEXES` copies the columns (with their `NOT NULL` rules) and the indexes, including the primary key that `ON CONFLICT (id)` needs. It deliberately leaves out the identity definition: an archive keeps the original ids, and with `INCLUDING ALL` the copied `GENERATED ALWAYS` identity would reject them ("cannot insert a non-DEFAULT value into column id"; `OVERRIDING SYSTEM VALUE` would be needed on every insert).

To **move** (copy and delete in one step), a data-modifying CTE does both atomically, batch by batch:

```sql
CREATE TABLE reviews_archive (LIKE reviews);

-- Move reviews older than 2025-06-01, in one atomic statement
WITH moved AS (
  DELETE FROM reviews
  WHERE created_at < '2025-06-01'
  RETURNING *
)
INSERT INTO reviews_archive SELECT * FROM moved;

SELECT (SELECT count(*) FROM reviews) AS still_live,
       (SELECT count(*) FROM reviews_archive) AS archived;
```
```text
 still_live | archived
------------+----------
          5 |       13
(1 row)
```

For big tables add `AND id IN (SELECT id FROM reviews WHERE ... ORDER BY id LIMIT 5000)` and loop with commits, exactly like a backfill. Deleting millions of rows creates the same bloat as updating them; if you regularly delete old data, partitioning by time and dropping whole partitions is far cheaper (Volume 3 Chapter 11).

## Moving Data Between Databases

Sometimes data must move to a different database: splitting a service out of a monolith, moving to a new cluster, upgrading a major version with minimal downtime.

| Approach | How | Downtime | Good for |
|---|---|---|---|
| Dump and restore | `pg_dump -t table` then `pg_restore` | Writes stopped during copy | Small tables, maintenance windows |
| `COPY` streaming | `psql -c "\copy (SELECT …) TO STDOUT"` piped into `\copy … FROM STDIN` | Same | Subsets, transformations |
| `postgres_fdw` | Query the other database as if local, then `INSERT … SELECT` in batches | None for reads | One-off moves between PostgreSQL servers |
| Logical replication | Publication on the source, subscription on the target (Volume 3 Chapter 14) | Seconds at cut-over | Large live tables, version upgrades |
| Dual write + backfill | App writes both databases, a job copies history, then verify and switch | None | Different schemas or different database products |
| Change data capture | Debezium or similar streams changes through Kafka | None | Many consumers, event-driven systems |

A typical streaming copy between two servers looks like this (shown, not run here):

```bash
psql "$SOURCE_URL" -c "\copy (SELECT id, email, created_at FROM users) TO STDOUT" \
  | psql "$TARGET_URL" -c "\copy users (id, email, created_at) FROM STDIN"
```

Whatever the method, the plan has the same shape as expand and contract: **copy**, **keep in sync**, **verify** (counts and checksums on both sides), **switch** reads, then writes, behind a flag, and **keep the old copy** read-only for a while in case you need to go back.

## Practice

:::question Q1. What is the difference between a schema migration and a data migration, and why are they usually kept in separate files?
**Answer:** A schema migration changes structure (columns, constraints, indexes) and should be quick; a data migration changes contents (backfills, fixes, moves) and can take a long time. Keeping them separate keeps the schema change short and transactional, lets the data change run in batches with its own retries and progress, and makes each easier to review and recover.
:::

:::question Q2. Why does `UPDATE big_table SET new_col = ...` on every row roughly double the table's size?
**Answer:** PostgreSQL's MVCC writes a new version of every updated row and leaves the old version as a dead tuple. Until the transaction commits and vacuum runs, both versions occupy space. Updating all rows in one transaction means the table holds two full copies of every row at the end.
:::

:::question Q3. Why walk the primary key (`id > last_id`) instead of using `OFFSET` or "rows still NULL" for batches?
**Answer:** `OFFSET n` has to skip n rows every time, so each batch is slower than the last. "Rows still NULL" must scan past finished rows unless an index covers the condition. A primary key range uses the index directly and costs the same for every batch, and it makes progress tracking trivial (store `last_id`).
:::

:::question Q4. What makes a backfill idempotent, and why does it matter?
**Answer:** A condition that skips rows already done (`WHERE total IS NULL` or `IS DISTINCT FROM` the new value) plus inserts with `ON CONFLICT DO NOTHING`. Backfills get interrupted by deploys, timeouts and crashes; an idempotent job can simply be started again without double-processing or overwriting newer data.
:::

:::question Q5. Why should dual writes be enabled before the backfill starts?
**Answer:** Otherwise rows written or changed while the backfill runs are missed: the backfill may already have passed them, and nothing else fills the new structure. With dual writes on first, every new change is covered, and the backfill only has to handle rows nobody has touched since.
:::

:::question Q6. What does this query return, and what does it tell you?
```sql
ALTER TABLE products ADD COLUMN price_cents integer;
UPDATE products SET price_cents = (price * 100)::int WHERE id <= 15;
SELECT count(*) FILTER (WHERE price_cents IS NULL) AS missing,
       count(*) FILTER (WHERE price_cents <> (price * 100)::int) AS wrong
FROM products;
```
```text
 missing | wrong
---------+-------
       5 |     0
(1 row)
```
**Answer:** `missing = 5`, `wrong = 0`. The backfill stopped after product 15 (the five products 16 to 20 have no value yet), but the rows it did fill are correct. Resume the backfill from id 15 before switching reads to `price_cents`.
:::

:::question Q7. Why should a data migration not use the application's current ORM models?
**Answer:** Migrations are replayed in the future (new environments, CI) when the models have changed. Code that depends on today's models may not compile or may write different columns later. SQL against explicit table and column names describes the database exactly as it was when the migration was written.
:::

:::exercise Resumable backfill of a derived column
The analytics team wants `customers.order_count` stored on each customer. Write the schema migration and a batched, idempotent, resumable backfill with a progress row (batch size 4), then verify that no stored count differs from a fresh count.

**Solution**

```sql
ALTER TABLE customers ADD COLUMN order_count integer;

CREATE TABLE backfill_progress (job text PRIMARY KEY, last_id bigint NOT NULL DEFAULT 0);
INSERT INTO backfill_progress VALUES ('customers_order_count', 0);

DO $$
DECLARE v_last bigint; v_max bigint;
BEGIN
  SELECT last_id INTO v_last FROM backfill_progress WHERE job = 'customers_order_count';
  LOOP
    SELECT max(id) INTO v_max
    FROM (SELECT id FROM customers WHERE id > v_last ORDER BY id LIMIT 4) s;
    EXIT WHEN v_max IS NULL;
    UPDATE customers c
    SET order_count = (SELECT count(*) FROM orders o WHERE o.customer_id = c.id)
    WHERE c.id > v_last AND c.id <= v_max AND c.order_count IS NULL;
    UPDATE backfill_progress SET last_id = v_max WHERE job = 'customers_order_count';
    COMMIT;
    v_last := v_max;
  END LOOP;
END $$;

SELECT count(*) AS mismatches
FROM customers c
WHERE c.order_count IS DISTINCT FROM
      (SELECT count(*) FROM orders o WHERE o.customer_id = c.id);
SELECT last_id FROM backfill_progress;
```
```text
 mismatches
------------
          0
(1 row)

 last_id
---------
      12
(1 row)
```

Zero mismatches, and the progress row shows the job reached the last customer. To keep the column correct afterwards, new orders must update it too (a trigger, or the app in the same transaction as the insert); otherwise it drifts the moment the backfill ends.
:::

:::exercise Archive old orders in batches
Finance wants delivered orders from before 2025-06-01 moved (with their order items) into archive tables, without long locks. Write a batched move (batch size 3) that moves order items first and orders second in each batch, and verify that totals match before and after.

**Solution**

```sql
CREATE TABLE orders_archive (LIKE orders);
CREATE TABLE order_items_archive (LIKE order_items);

SELECT count(*) AS to_move FROM orders
WHERE status = 'delivered' AND ordered_at < '2025-06-01';

DO $$
DECLARE v_ids int[];
BEGIN
  LOOP
    SELECT array_agg(id) INTO v_ids FROM (
      SELECT id FROM orders
      WHERE status = 'delivered' AND ordered_at < '2025-06-01'
      ORDER BY id LIMIT 3
    ) s;
    EXIT WHEN v_ids IS NULL;

    WITH moved AS (DELETE FROM order_items WHERE order_id = ANY (v_ids) RETURNING *)
    INSERT INTO order_items_archive SELECT * FROM moved;

    WITH moved AS (DELETE FROM orders WHERE id = ANY (v_ids) RETURNING *)
    INSERT INTO orders_archive SELECT * FROM moved;

    COMMIT;
  END LOOP;
END $$;

SELECT (SELECT count(*) FROM orders_archive) AS orders_archived,
       (SELECT count(*) FROM order_items_archive) AS items_archived,
       (SELECT count(*) FROM orders)
         + (SELECT count(*) FROM orders_archive) AS orders_total,
       (SELECT count(*) FROM order_items)
         + (SELECT count(*) FROM order_items_archive) AS items_total;
```
```text
DO

 orders_archived | items_archived | orders_total | items_total
-----------------+----------------+--------------+-------------
              12 |             22 |           28 |          42
(1 row)
```

Every batch is one transaction that moves a few orders and their items together, so the database is consistent after each commit. The totals (28 orders, 42 items) are unchanged: nothing was lost or duplicated.
:::

:::exercise Verify a copy with range checksums
A team copied `products` to a new service's database. Write a verification query that compares the two sides per range of 5 ids (count and md5 per range) and shows only the ranges that differ. Simulate the copy in one database with a deliberate difference in product 12.

**Solution**

```sql
CREATE TABLE products_copy AS SELECT * FROM products;
UPDATE products_copy SET price = price + 0.01 WHERE id = 12;   -- the bug to find

WITH src AS (
  SELECT (id - 1) / 5 AS bucket, count(*) AS n,
         md5(string_agg(id || '|' || name || '|' || price || '|' || stock, ','
                        ORDER BY id)) AS h
  FROM products GROUP BY 1
), dst AS (
  SELECT (id - 1) / 5 AS bucket, count(*) AS n,
         md5(string_agg(id || '|' || name || '|' || price || '|' || stock, ','
                        ORDER BY id)) AS h
  FROM products_copy GROUP BY 1
)
SELECT s.bucket * 5 + 1 AS from_id, s.bucket * 5 + 5 AS to_id,
       s.n AS src_rows, d.n AS dst_rows
FROM src s FULL JOIN dst d USING (bucket)
WHERE s.h IS DISTINCT FROM d.h OR s.n IS DISTINCT FROM d.n;
```
```text
 from_id | to_id | src_rows | dst_rows
---------+-------+----------+----------
      11 |    15 |        5 |        5
(1 row)
```

Only the range 11 to 15 differs, so you compare just those five rows instead of the whole table. On real systems the same query runs on each database separately, and a small script compares the per-range results.
:::

:::remember
- Schema changes should be quick; data changes are slow and belong in batched, resumable jobs.
- One giant `UPDATE` holds row locks, doubles the table (MVCC), floods WAL and restarts from zero on failure.
- Backfill in keyset batches by primary key, commit each batch, pause between batches, and track progress.
- Make every data job idempotent (`WHERE new IS NULL`, `ON CONFLICT DO NOTHING`) so it can be rerun safely.
- Turn on dual writes (trigger or app) before backfilling, and switch reads behind a feature flag.
- Verify with remaining-row counts, mismatch queries using `IS DISTINCT FROM`, and range checksums.
- Move rows with batched `INSERT ... SELECT` or `DELETE ... RETURNING` CTEs; use logical replication or dual writes between databases.
- Write data migrations in SQL against explicit columns, never with today's ORM models.
:::
