# Application Data Patterns

:::goals
- Build pagination APIs with offset and with keyset (cursor) pagination, and explain when offset breaks
- Accept filters and sort options from clients safely, with optional parameters and allow-lists
- Prevent lost updates with optimistic concurrency (a version column, ETags and `If-Match`)
- Make POST endpoints safe to retry with idempotency keys, and use unique constraints as business rules
- Publish events reliably with a transactional outbox, and run background jobs from a PostgreSQL table with `SKIP LOCKED`
- Implement soft delete in an API without breaking unique constraints
- Route reads to replicas without breaking read-after-write, and add a Redis cache-aside layer
:::

Volumes 1 to 3 taught you SQL, modeling and PostgreSQL internals; chapters 9 to 12 connected
all of it to Node.js. This chapter is a toolbox of **patterns** that almost every product
needs sooner or later: listing data page by page, editing without overwriting each other,
retrying safely, sending emails and webhooks reliably, running background work, deleting
without losing history, and scaling reads.

Each pattern has a database side (shown in runnable SQL on the shop data) and an application
side (TypeScript). Together they turn "it works on my laptop" into "it keeps working with
real users, retries, crashes and concurrency".

## Pagination APIs

:::eli10 Bookmarks instead of page counts
Imagine reading a huge book where new pages are glued in at the front every minute. If you
remember "I was on page 50", then after new pages arrive, page 50 shows something you
already read. If instead you put a **bookmark** right after the last sentence you read, you
always continue from exactly the right place, no matter how many pages were glued in front.
Offset pagination remembers page numbers; keyset pagination uses a bookmark.
:::

### Offset pagination

The simplest API: `GET /orders?page=3&pageSize=5` becomes `LIMIT 5 OFFSET 10`:

```sql
SELECT id, status, ordered_at::date AS day
FROM orders
ORDER BY ordered_at DESC, id DESC
LIMIT 5 OFFSET 10;
```
```text
 id |  status   |    day     
----+-----------+------------
 18 | delivered | 2025-07-04
 17 | cancelled | 2025-06-20
 16 | delivered | 2025-06-12
 15 | delivered | 2025-06-01
 14 | delivered | 2025-05-21
(5 rows)
```

Offset is easy to build and lets users jump to "page 7". It has two problems:

1. **Rows shift between requests.** If a new order arrives while a user goes from page 1 to
   page 2, every row moves down one place, and the last row of page 1 appears again at the
   top of page 2. Deleted rows make other rows get skipped.
2. **It gets slower with depth.** `OFFSET 90000` makes PostgreSQL read and throw away 90,000
   rows before returning 20.

Here is problem 1 in action:

```sql
-- page 1 (3 per page)
SELECT id, ordered_at::date AS day FROM orders
ORDER BY ordered_at DESC, id DESC LIMIT 3 OFFSET 0;

-- meanwhile, a customer places a new order
INSERT INTO orders (customer_id, status, ordered_at)
VALUES (2, 'pending', '2025-12-01 09:00+00');

-- page 2
SELECT id, ordered_at::date AS day FROM orders
ORDER BY ordered_at DESC, id DESC LIMIT 3 OFFSET 3;
```
```text
 id |    day     
----+------------
 28 | 2025-11-28
 27 | 2025-11-15
 26 | 2025-11-03
(3 rows)

INSERT 0 1

 id |    day     
----+------------
 26 | 2025-11-03
 25 | 2025-10-22
 24 | 2025-10-10
(3 rows)
```

Order 26 was the last row of page 1 and is the first row of page 2: the user sees it twice.

### Keyset (cursor) pagination

Keyset pagination (Volume 2, chapter 3) remembers the **sort key of the last row** and asks
for rows after it. With a unique tie-breaker (`id`) the position is exact, and PostgreSQL's
row comparison `(a, b) < (x, y)` expresses "after this row" in one condition:

```sql
-- page 1
SELECT id, status, ordered_at FROM orders
ORDER BY ordered_at DESC, id DESC LIMIT 3;

-- page 2: "after the last row of page 1"
SELECT id, status, ordered_at FROM orders
WHERE (ordered_at, id) < ('2025-11-03 10:45:00+00', 26)
ORDER BY ordered_at DESC, id DESC LIMIT 3;
```
```text
 id | status  |       ordered_at       
----+---------+------------------------
 28 | pending | 2025-11-28 16:30:00+00
 27 | paid    | 2025-11-15 13:05:00+00
 26 | pending | 2025-11-03 10:45:00+00
(3 rows)

 id | status  |       ordered_at       
----+---------+------------------------
 25 | pending | 2025-10-22 22:15:00+00
 24 | paid    | 2025-10-10 08:20:00+00
 23 | paid    | 2025-09-28 18:00:00+00
(3 rows)
```

A new order arriving between the two requests is newer than the bookmark, so it never
appears on page 2. With an index on `(ordered_at DESC, id DESC)`, the database jumps straight
to the bookmark, so page 5,000 is as fast as page 1. On a 100,000-row table (paged by `id` to
keep the plan short), compare the rows the index scan has to touch:

```sql
CREATE TABLE feed (
  id   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  body text NOT NULL
);
INSERT INTO feed (body) SELECT 'post ' || g FROM generate_series(1, 100000) AS g;
ANALYZE feed;

EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
SELECT id, body FROM feed ORDER BY id DESC LIMIT 20 OFFSET 90000;

EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
SELECT id, body FROM feed WHERE id < 10001 ORDER BY id DESC LIMIT 20;
```
```text
                                    QUERY PLAN                                    
----------------------------------------------------------------------------------
 Limit (actual rows=20.00 loops=1)
   ->  Index Scan Backward using feed_pkey on feed (actual rows=90020.00 loops=1)
         Index Searches: 1
(3 rows)

                                  QUERY PLAN                                   
-------------------------------------------------------------------------------
 Limit (actual rows=20.00 loops=1)
   ->  Index Scan Backward using feed_pkey on feed (actual rows=20.00 loops=1)
         Index Cond: (id < 10001)
         Index Searches: 1
(4 rows)
```

The offset query read 90,020 index entries to return 20; the keyset query read 20.

### Cursors in the API

Clients should not build `WHERE` clauses. Return an **opaque cursor**: the last row's sort
values encoded as a string, and accept it back on the next request. Base64url-encoded JSON is
common. This runs in your browser:

```js
const encodeCursor = (row) =>
  btoa(JSON.stringify([row.ordered_at, row.id]))
    .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");

function decodeCursor(cursor) {
  const b64 = cursor.replaceAll("-", "+").replaceAll("_", "/");
  const [orderedAt, id] = JSON.parse(atob(b64));
  if (typeof orderedAt !== "string" || !Number.isInteger(id)) throw new Error("bad cursor");
  return { orderedAt, id };
}

const lastRow = { id: 26, ordered_at: "2025-11-03T10:45:00.000Z" };
const cursor = encodeCursor(lastRow);
console.log(cursor);
console.log(decodeCursor(cursor));
```

```ts
// GET /orders?limit=20&cursor=...
app.get("/orders", async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 20, 100);
  const after = req.query.cursor ? decodeCursor(String(req.query.cursor)) : null;

  const { rows } = await pool.query(
    `SELECT id, status, ordered_at FROM orders
     WHERE customer_id = $1
       AND ($2::timestamptz IS NULL OR (ordered_at, id) < ($2::timestamptz, $3::int))
     ORDER BY ordered_at DESC, id DESC
     LIMIT $4`,
    [req.user.customerId, after?.orderedAt ?? null, after?.id ?? null, limit + 1],
  );

  const hasMore = rows.length > limit;          // fetched one extra row to know
  const page = rows.slice(0, limit);
  res.json({
    items: page,
    nextCursor: hasMore ? encodeCursor(page.at(-1)) : null,
  });
});
```

Fetching `limit + 1` rows tells you whether a next page exists without a separate `count(*)`.

| | Offset | Keyset / cursor |
|---|---|---|
| Jump to page N | Yes | No (only next/previous) |
| Stable under inserts/deletes | No | Yes |
| Speed at depth | Slows linearly | Constant with the right index |
| Sort by arbitrary columns | Easy | Needs a unique tie-breaker and a matching index |
| Total count | Often shown, costly on big tables | Usually omitted or estimated |
| Good for | Admin tables, small data | Feeds, infinite scroll, APIs, exports |

:::tip Counting is expensive
`SELECT count(*)` on a large filtered table is a full scan of the matching rows, every time a
page loads. Options: do not show totals ("Load more"), show "1,000+" by counting up to a cap
(`SELECT count(*) FROM (SELECT 1 FROM orders WHERE … LIMIT 1001) t`), or show the planner's
estimate from `EXPLAIN` / `pg_class.reltuples` for unfiltered tables.
:::

## Filtering and Sorting Safely

APIs often accept optional filters: `?status=paid&customerId=3&from=2025-06-01`. Two safe
approaches exist.

**Approach 1: one static query with optional parameters.** Each condition switches itself off
when its parameter is NULL:

```sql
PREPARE list_orders(text, int, date) AS
  SELECT id, customer_id, status, ordered_at::date AS day
  FROM orders
  WHERE ($1::text IS NULL OR status = $1)
    AND ($2::int  IS NULL OR customer_id = $2)
    AND ($3::date IS NULL OR ordered_at >= $3)
  ORDER BY ordered_at DESC, id DESC
  LIMIT 5;

EXECUTE list_orders('paid', NULL, NULL);
EXECUTE list_orders(NULL, 8, '2025-06-01');
```
```text
 id | customer_id | status |    day     
----+-------------+--------+------------
 27 |           7 | paid   | 2025-11-15
 24 |           1 | paid   | 2025-10-10
 23 |           5 | paid   | 2025-09-28
(3 rows)

 id | customer_id |  status   |    day     
----+-------------+-----------+------------
 28 |           8 | pending   | 2025-11-28
 18 |           8 | delivered | 2025-07-04
(2 rows)
```

It is short and always parameterized. The catch: after a few executions PostgreSQL may switch
a prepared statement to a **generic plan** that must work for every combination of NULLs, which
can be poor on big tables.

**Approach 2: build the WHERE clause dynamically, but only from developer-written fragments.**
Values still go in parameters; user input only decides **which** fragments are included. A
query builder (chapter 11) does this for you; by hand it looks like this (runs in your
browser):

```js
const FILTERS = {
  status:     (v) => ["status = ?", v],
  customerId: (v) => ["customer_id = ?", Number(v)],
  from:       (v) => ["ordered_at >= ?", v],
};
const SORTS = { newest: "ordered_at DESC, id DESC", oldest: "ordered_at ASC, id ASC" };

function buildListQuery(query) {
  const where = [];
  const values = [];
  for (const [key, make] of Object.entries(FILTERS)) {
    if (query[key] === undefined) continue;
    const [fragment, value] = make(query[key]);
    values.push(value);
    where.push(fragment.replace("?", "$" + values.length));
  }
  const orderBy = SORTS[query.sort] ?? SORTS.newest;
  values.push(Math.min(Number(query.limit) || 20, 100));
  const text = "SELECT id, status, ordered_at FROM orders" +
    (where.length ? " WHERE " + where.join(" AND ") : "") +
    ` ORDER BY ${orderBy} LIMIT $${values.length}`;
  return { text, values };
}

console.log(buildListQuery({ status: "paid", from: "2025-06-01", sort: "oldest" }));
console.log(buildListQuery({ customerId: "8", sort: "price; DROP TABLE orders" }));
```

Unknown filter keys are ignored, unknown sorts fall back to the default, and every value is a
parameter (chapter 10).

## Optimistic Concurrency

:::eli10 The shared document with a version number
Two classmates edit the same school poster. Asha takes a photo of version 3 home, Ben takes a
photo of version 3 home. Asha brings back her changes first: the poster becomes version 4.
Then Ben arrives with changes based on version 3. The teacher says: "Your changes are for
version 3, but the poster is now version 4. Look at the new one first." Nobody's work is
silently thrown away.
:::

The **lost update** (chapter 11, Volume 3 chapter 6): two users load the same record, both
edit it in a form, both save; the second save overwrites the first without anyone noticing.
Locks (`SELECT ... FOR UPDATE`) cannot help, because the "transaction" is a human filling in a
form for minutes.

**Optimistic concurrency control** adds a `version` column. Every update says "only if the
version is still the one I read", and increments it:

```sql
ALTER TABLE products ADD COLUMN version int NOT NULL DEFAULT 1;

-- Asha and Ben both loaded product 3 at version 1.
-- Asha saves first:
UPDATE products SET price = 749.00, version = version + 1
WHERE id = 3 AND version = 1
RETURNING id, price, version;

-- Ben saves, still believing version 1:
UPDATE products SET price = 829.00, version = version + 1
WHERE id = 3 AND version = 1
RETURNING id, price, version;

SELECT id, price, version FROM products WHERE id = 3;
```
```text
ALTER TABLE

 id | price  | version 
----+--------+---------
  3 | 749.00 |       2
(1 row)

 id | price | version 
----+-------+---------
(0 rows)

 id | price  | version 
----+--------+---------
  3 | 749.00 |       2
(1 row)
```

Ben's update matched **zero rows**: that is the signal. The app tells Ben "this product was
changed by someone else", shows the new values, and lets him re-apply his edit. No lock was held
while the humans were thinking.

In an HTTP API, the version travels as an **ETag**. The client sends it back in `If-Match`, and
the server answers `412 Precondition Failed` when it no longer matches:

```ts
app.get("/products/:id", async (req, res) => {
  const { rows } = await pool.query(
    "SELECT id, name, price, version FROM products WHERE id = $1", [req.params.id]);
  if (!rows[0]) return res.sendStatus(404);
  res.set("ETag", `"${rows[0].version}"`).json(rows[0]);
});

app.put("/products/:id", async (req, res) => {
  const expected = Number(String(req.get("If-Match") ?? "").replaceAll('"', ""));
  if (!expected) return res.status(428).json({ error: "If-Match header required" });

  const { rows } = await pool.query(
    `UPDATE products SET name = $2, price = $3, version = version + 1
     WHERE id = $1 AND version = $4
     RETURNING id, name, price, version`,
    [req.params.id, req.body.name, req.body.price, expected]);

  if (rows.length === 0) {
    return res.status(412).json({ error: "Product changed since you loaded it" });
  }
  res.set("ETag", `"${rows[0].version}"`).json(rows[0]);
});
```

ORMs have this built in: TypeORM's `@VersionColumn()`, Sequelize's `version: true`; with Prisma
or Drizzle you write `where: { id, version }` and check the affected count (`updateMany` returns
`{ count }`).

:::warning updated_at is a weaker version
Some apps compare `updated_at` instead of a version number. It works only if every write sets
`updated_at` (a trigger helps), and timestamps can collide or lose precision in JavaScript
(`Date` keeps milliseconds, `timestamptz` keeps microseconds), so a round-trip through JSON may
never match again. An integer version is simpler and exact. PostgreSQL's hidden `xmin` system
column changes on every update and can also serve as a version, but it is an internal detail
that changes on unrelated rewrites, so most teams prefer an explicit column.
:::

## Idempotency Keys

:::eli10 The ticket number at the bakery
At a busy bakery you take a numbered ticket. If you are not sure the baker heard you, you can
say "number 42, two croissants" again: the baker checks the list, sees 42 is already being
served, and does not bake four croissants. An idempotency key is that ticket number for an API
request.
:::

Networks fail in the worst possible place: the server **did** create the order, but the
response never reached the phone, so the app retries. Without protection, the customer is
charged twice. A request is **idempotent** if doing it twice has the same effect as doing it
once. `GET`, `PUT` and `DELETE` are idempotent by design; `POST` is not, so clients send an
**`Idempotency-Key`** header (a UUID generated once per user action) and the server remembers
what it did for each key:

```sql
CREATE TABLE idempotency_keys (
  key          text PRIMARY KEY,
  user_id      int  NOT NULL,
  request_hash text NOT NULL,          -- detects the same key reused for a different body
  status_code  int,                    -- NULL while the first request is still running
  response     jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- First attempt: claim the key. One row inserted means "we own this request".
INSERT INTO idempotency_keys (key, user_id, request_hash)
VALUES ('7b1e-checkout-001', 1, md5('{"product":3,"qty":1}'))
ON CONFLICT (key) DO NOTHING
RETURNING key;

-- ... create the order, then store the response in the same transaction:
UPDATE idempotency_keys
SET status_code = 201, response = '{"orderId": 29}'
WHERE key = '7b1e-checkout-001';

-- Retry with the same key: the insert claims nothing ...
INSERT INTO idempotency_keys (key, user_id, request_hash)
VALUES ('7b1e-checkout-001', 1, md5('{"product":3,"qty":1}'))
ON CONFLICT (key) DO NOTHING
RETURNING key;

-- ... so the server returns the stored response instead of charging again
SELECT status_code, response FROM idempotency_keys WHERE key = '7b1e-checkout-001';
```
```text
CREATE TABLE

        key        
-------------------
 7b1e-checkout-001
(1 row)

UPDATE 1

 key 
-----
(0 rows)

 status_code |    response     
-------------+-----------------
         201 | {"orderId": 29}
(1 row)
```

The **unique primary key** does the hard part: even if two retries arrive at the same
millisecond on different servers, only one `INSERT` can claim the key. The application flow:

```ts
app.post("/checkout", async (req, res) => {
  const key = req.get("Idempotency-Key");
  if (!key) return res.status(400).json({ error: "Idempotency-Key header required" });
  const hash = createHash("sha256").update(JSON.stringify(req.body)).digest("hex");

  const result = await withTransaction(async (c) => {
    const claimed = await c.query(
      `INSERT INTO idempotency_keys (key, user_id, request_hash) VALUES ($1, $2, $3)
       ON CONFLICT (key) DO NOTHING RETURNING key`, [key, req.user.id, hash]);

    if (claimed.rowCount === 0) {
      const { rows } = await c.query(
        `SELECT user_id, request_hash, status_code, response
         FROM idempotency_keys WHERE key = $1`,
        [key]);
      const prev = rows[0];
      if (prev.user_id !== req.user.id || prev.request_hash !== hash) {
        return { status: 422, body: { error: "Key reused with a different request" } };
      }
      if (prev.status_code === null) return { status: 409, body: { error: "In progress" } };
      return { status: prev.status_code, body: prev.response };      // replay
    }

    const orderId = await createOrder(c, req.user.id, req.body);       // the real work
    const body = { orderId };
    await c.query(
      "UPDATE idempotency_keys SET status_code = 201, response = $2 WHERE key = $1",
      [key, body]);
    return { status: 201, body };
  });

  res.status(result.status).json(result.body);
});
```

Because the key row and the order are written in **one transaction**, a crash in the middle
rolls back both, and the retry starts fresh. Delete keys after a retention period (24 hours is
common) with a scheduled job. When the "real work" calls an external system (a payment
provider), pass the same idempotency key on to it; most payment APIs support exactly this.

### Unique constraints as business rules

The idempotency table shows a general principle: **let a unique constraint enforce "only one"
rules**, instead of "check, then insert" in application code. Check-then-insert has a race:

```text
 Request A                               | Request B
-----------------------------------------+-----------------------------------------
 SELECT ... WHERE email = 'x' → none     |
                                         | SELECT ... WHERE email = 'x' → none
 INSERT email = 'x'  ✓                   |
                                         | INSERT email = 'x'  ✓  (duplicate!)
```

A unique index makes the second `INSERT` fail with `23505`, which the app maps to `409
Conflict` (chapter 9). Partial and expression indexes express richer rules:

```sql
-- expect: error
-- Rule 1: emails are unique regardless of case
CREATE UNIQUE INDEX customers_email_lower_key ON customers (lower(email));
INSERT INTO customers (name, email, country, joined_on)
VALUES ('Asha Again', 'ASHA@example.com', 'India', '2025-06-01');

-- Rule 2: a customer may have at most ONE open (pending) order
CREATE UNIQUE INDEX one_pending_order_per_customer
  ON orders (customer_id) WHERE status = 'pending';
INSERT INTO orders (customer_id, status, ordered_at)
VALUES (12, 'pending', '2025-12-01 10:00+00');     -- customer 12 already has order 25
INSERT INTO orders (customer_id, status, ordered_at)
VALUES (12, 'paid', '2025-12-01 10:00+00');        -- other statuses are unrestricted
```
```text
CREATE INDEX

ERROR:  duplicate key value violates unique constraint "customers_email_lower_key"
DETAIL:  Key (lower(email))=(asha@example.com) already exists.

CREATE INDEX

ERROR:  duplicate key value violates unique constraint "one_pending_order_per_customer"
DETAIL:  Key (customer_id)=(12) already exists.

INSERT 0 1
```

These rules hold no matter how many servers, retries or race conditions there are. (Volume 3,
chapter 2 shows exclusion constraints for "no overlapping bookings", the same idea for ranges.)

## The Transactional Outbox

:::eli10 Letters in the outbox tray
An office worker finishes a contract and must also post a letter about it. If she posts the
letter first and then the contract gets torn up, the letter lies. If she files the contract
first and gets called away before posting, the letter is never sent. So she puts the letter in
the **outbox tray on her desk at the same moment** she files the contract. A mail clerk empties
the tray every few minutes and posts everything in it. The letter goes out if and only if the
contract was filed.
:::

After an order is placed, you usually need to tell other systems: send a confirmation email,
publish an `order.placed` event to Kafka or SQS, call a webhook. The naive code has a
**dual-write problem**:

```ts
await createOrderInDb(order);          // 1. commit to PostgreSQL
await queue.publish("order.placed", order); // 2. crash here → event never sent
```

Swap the two lines and you get the opposite bug (an event for an order that rolled back). No
ordering of two separate systems is safe. The **transactional outbox** writes the event into a
table **in the same transaction** as the business data. A separate **relay** process reads the
table and publishes:

```mermaid
flowchart LR
  API["API: one transaction"] -->|"INSERT order + outbox row"| DB["PostgreSQL"]
  R["Relay worker"] -->|"claim unpublished rows"| DB
  R -->|"publish"| Q["Queue, email, webhooks"]
  R -->|"mark published"| DB
```

```sql
CREATE TABLE outbox (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  topic        text NOT NULL,
  payload      jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);
CREATE INDEX outbox_unpublished ON outbox (id) WHERE published_at IS NULL;

-- The API's transaction: the order and its event commit together or not at all
BEGIN;
WITH new_order AS (
  INSERT INTO orders (customer_id, status, ordered_at)
  VALUES (3, 'paid', '2025-12-02 12:00+00')
  RETURNING id, customer_id
)
INSERT INTO outbox (topic, payload)
SELECT 'order.placed', jsonb_build_object('orderId', id, 'customerId', customer_id)
FROM new_order;
COMMIT;

-- The relay: claim a batch, publish it, mark it done (one transaction per batch)
BEGIN;
SELECT id, topic, payload FROM outbox
WHERE published_at IS NULL
ORDER BY id
LIMIT 100
FOR UPDATE SKIP LOCKED;
-- ... publish each event to the queue here ...
UPDATE outbox SET published_at = now() WHERE id IN (1);
COMMIT;

SELECT id, topic, published_at IS NOT NULL AS published FROM outbox;
```
```text
CREATE TABLE

CREATE INDEX

BEGIN

INSERT 0 1

COMMIT

BEGIN

 id |    topic     |             payload              
----+--------------+----------------------------------
  1 | order.placed | {"orderId": 29, "customerId": 3}
(1 row)

UPDATE 1

COMMIT

 id |    topic     | published 
----+--------------+-----------
  1 | order.placed | t
(1 row)
```

`FOR UPDATE SKIP LOCKED` lets several relay instances run at once without publishing the same
row twice: each locks its own batch and skips rows another relay has locked. The relay may still
publish an event **more than once** (it publishes, then crashes before marking the row), so
consumers must be **idempotent** (deduplicate on the event id). This is "at-least-once
delivery", the honest guarantee every real messaging system gives (Volume 5, chapter 10).

Relays usually poll every second or so; `LISTEN/NOTIFY` can wake them immediately after a
commit. At larger scale, **change data capture** (Debezium reading the WAL through logical
replication) can stream the outbox table to Kafka without polling.

## Background Jobs in PostgreSQL

The outbox is a special case of a **job queue**: rows that represent work to do later (resize an
image, send a reminder, generate an invoice PDF). Dedicated brokers exist (Redis-based BullMQ,
SQS, RabbitMQ), but for many apps PostgreSQL is enough, and it has one superpower: a job can be
enqueued **in the same transaction** as the data it is about.

```sql
CREATE TABLE jobs (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  queue      text NOT NULL DEFAULT 'default',
  payload    jsonb NOT NULL,
  run_at     timestamptz NOT NULL DEFAULT now(),
  attempts   int NOT NULL DEFAULT 0,
  max_attempts int NOT NULL DEFAULT 5,
  locked_at  timestamptz,
  last_error text,
  done_at    timestamptz
);
CREATE INDEX jobs_ready ON jobs (queue, run_at) WHERE done_at IS NULL;

INSERT INTO jobs (payload, run_at) VALUES
  ('{"task": "send_receipt", "orderId": 24}', '2025-01-01'),
  ('{"task": "send_receipt", "orderId": 27}', '2025-01-01'),
  ('{"task": "invoice_pdf",  "orderId": 27}', '2099-01-01');   -- scheduled for later

-- A worker claims one ready job atomically
WITH next AS (
  SELECT id FROM jobs
  WHERE queue = 'default' AND done_at IS NULL AND run_at <= now()
    AND attempts < max_attempts
  ORDER BY run_at, id
  LIMIT 1
  FOR UPDATE SKIP LOCKED
)
UPDATE jobs SET locked_at = now(), attempts = attempts + 1
FROM next WHERE jobs.id = next.id
RETURNING jobs.id, jobs.payload ->> 'task' AS task, jobs.attempts;

-- The job failed: schedule a retry with exponential backoff (2^attempts minutes)
UPDATE jobs
SET locked_at = NULL, last_error = 'SMTP timeout',
    run_at = now() + interval '1 minute' * power(2, attempts)
WHERE id = 1;

-- The next claim picks job 2 (job 1 waits for its backoff, job 3 for 2099)
WITH next AS (
  SELECT id FROM jobs
  WHERE queue = 'default' AND done_at IS NULL AND run_at <= now()
    AND attempts < max_attempts
  ORDER BY run_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
)
UPDATE jobs SET locked_at = now(), attempts = attempts + 1
FROM next WHERE jobs.id = next.id
RETURNING jobs.id, jobs.payload ->> 'task' AS task, jobs.attempts;
```
```text
 id |     task     | attempts 
----+--------------+----------
  1 | send_receipt |        1
(1 row)

UPDATE 1

 id |     task     | attempts 
----+--------------+----------
  2 | send_receipt |        1
(1 row)
```

A worker loop in Node: claim a job, run it **outside** the claiming transaction, then mark it
done or failed. Jobs whose worker crashed keep a stale `locked_at`; a periodic sweep (or a
visibility timeout, "locked more than 10 minutes ago means abandoned") makes them claimable
again. Volume 3, chapter 7 explains the locking behind `SKIP LOCKED`.

```ts
async function workLoop(signal: AbortSignal) {
  while (!signal.aborted) {
    const { rows } = await pool.query(CLAIM_SQL);           // the WITH ... UPDATE above
    if (rows.length === 0) { await sleep(1000); continue; }  // or LISTEN for new jobs
    const job = rows[0];
    try {
      await handlers[job.task](job.payload);                 // must be idempotent!
      await pool.query("UPDATE jobs SET done_at = now(), locked_at = NULL WHERE id = $1",
        [job.id]);
    } catch (err) {
      await pool.query(
        `UPDATE jobs SET locked_at = NULL, last_error = $2,
                run_at = now() + interval '1 minute' * power(2, attempts)
         WHERE id = $1`, [job.id, String(err)]);
    }
  }
}
```

Rather than building all of this yourself, use a maintained library on the same idea:
**pg-boss** and **Graphile Worker** for Node.js (River for Go, Oban for Elixir, Solid Queue for
Rails). They add scheduling, cron, retries, dead-letter handling and monitoring. A PostgreSQL
queue comfortably handles hundreds to a few thousand jobs per second; beyond that, or when many
services consume the same events, move to a dedicated broker (fed by the outbox).

:::warning Keep job tables healthy
Every claim and completion is an `UPDATE`, which creates dead row versions (Volume 3,
chapter 8). Delete or archive finished jobs regularly, keep the "ready" index partial
(`WHERE done_at IS NULL`), and make sure autovacuum keeps up on the jobs table. A queue table
with millions of finished rows and bloated indexes gets slower every day.
:::

## Soft Delete in APIs

:::eli10 The recycle bin
When you delete a file on a computer, it usually goes to the recycle bin first. It looks gone,
but you can restore it if you made a mistake. Soft delete is a recycle bin for rows: they are
marked deleted and hidden, but still there.
:::

Soft delete adds a `deleted_at` column instead of running `DELETE` (Volume 2, chapter 8 covers
the modeling trade-offs). In an API it raises three practical questions: how to hide deleted
rows everywhere, how to keep unique constraints working, and how to restore.

```sql
-- expect: error
ALTER TABLE customers ADD COLUMN deleted_at timestamptz;

-- Uniqueness should apply only to live rows: replace the plain unique constraint
ALTER TABLE customers DROP CONSTRAINT customers_email_key;
CREATE UNIQUE INDEX customers_email_live_key ON customers (email) WHERE deleted_at IS NULL;

-- Hide deleted rows behind a view the app reads from
CREATE VIEW live_customers AS
  SELECT id, name, email, city, country, joined_on
  FROM customers WHERE deleted_at IS NULL;

-- DELETE /customers/10 becomes:
UPDATE customers SET deleted_at = '2025-12-05 09:00+00' WHERE id = 10;

-- Julia signs up again with the same email: allowed, the old row is deleted
INSERT INTO customers (name, email, country, joined_on)
VALUES ('Julia Rossi', 'julia@example.com', 'Italy', '2025-12-06');

-- Restoring the old account now conflicts with the new one
UPDATE customers SET deleted_at = NULL WHERE id = 10;

SELECT id, name, email, deleted_at IS NOT NULL AS deleted
FROM customers WHERE email = 'julia@example.com' ORDER BY id;
SELECT count(*) AS live_customers FROM live_customers;
```
```text
ALTER TABLE

ALTER TABLE

CREATE INDEX

CREATE VIEW

UPDATE 1

INSERT 0 1

ERROR:  duplicate key value violates unique constraint "customers_email_live_key"
DETAIL:  Key (email)=(julia@example.com) already exists.

 id |    name     |       email       | deleted 
----+-------------+-------------------+---------
 10 | Julia Rossi | julia@example.com | t
 13 | Julia Rossi | julia@example.com | f
(2 rows)

 live_customers 
----------------
             12
(1 row)
```

The partial unique index lets a deleted email be reused, and the restore fails loudly instead
of creating two live accounts with one email: the API should return `409` and let support merge
the accounts. Other practical points:

- **Foreign keys do not know about soft delete.** Orders of a soft-deleted customer still point
  at it. Decide per relation: hide them too, keep them visible (an invoice must survive), or
  cascade the soft delete in a transaction.
- **Every query must filter.** Reading from views, an ORM's soft-delete feature (Prisma client
  extensions, TypeORM `@DeleteDateColumn`, Sequelize `paranoid: true`), or row-level security
  policies prevents the classic bug of a forgotten `WHERE deleted_at IS NULL`.
- **Privacy laws still require real deletion.** When a user asks to be forgotten, hard delete or
  anonymize their data, including in backups' retention window and in the audit log policy.
- An alternative that keeps the main table clean: **move deleted rows to an archive table**
  (`DELETE ... RETURNING` into `customers_deleted`) in one statement.

## Read Replicas and Read-After-Write

:::eli10 The noticeboard copies
The school office has the master noticeboard. To save students a walk, copies are pinned in
every corridor, updated by a runner every few minutes. Reading a corridor copy is quick, but if
you just handed in a form at the office and immediately check the corridor board, your name is
not there yet. You should check the office board for anything you just changed.
:::

A **read replica** is a copy of the primary database kept up to date by streaming replication
(Volume 3, chapter 14). Sending read queries to replicas spreads load, but replication is
usually **asynchronous**: replicas lag behind by milliseconds, sometimes seconds. The classic
bug: a user updates their profile, the next page reads from a replica, and the old name is back.
That breaks **read-your-writes** consistency (Volume 5, chapter 9).

Strategies, simplest first:

1. **Read your own writes from the primary.** After a user writes, route their reads to the
   primary for a short window (for example 5 seconds, stored in their session or a cookie).
2. **Pin by request type.** Anything inside a transaction or following a write in the same
   request uses the primary; dashboards and public pages use replicas.
3. **Track the WAL position (LSN).** After a write, record `pg_current_wal_lsn()` from the
   primary; before reading from a replica, check `pg_last_wal_replay_lsn()` has passed it, or
   fall back to the primary.

```ts
// Two pools: primary for writes, replica for reads
export const primary = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10 });
export const replica = new pg.Pool({ connectionString: process.env.REPLICA_URL, max: 20 });

const STICKY_MS = 5_000;

export function dbFor(req: { session: { lastWriteAt?: number } }) {
  const recentlyWrote = Date.now() - (req.session.lastWriteAt ?? 0) < STICKY_MS;
  return recentlyWrote ? primary : replica;
}

export async function updateProfile(req: Req, name: string) {
  await primary.query("UPDATE customers SET name = $1 WHERE id = $2", [name, req.user.id]);
  req.session.lastWriteAt = Date.now();   // this user now reads from the primary for 5 s
}
```

Monitor replica lag (`now() - pg_last_xact_replay_timestamp()` on the replica) and alert when it
grows. Prisma (`@prisma/extension-read-replicas`), Drizzle (`withReplicas`) and most frameworks
have helpers that route reads and writes for you; they still leave read-after-write to you.

## Caching with Redis: Cache-Aside

:::eli10 The sticky note on the fridge
Your family keeps asking "what's the Wi-Fi password?". Instead of digging through the router
manual every time, someone writes it on a sticky note on the fridge. Quick to read. But if the
password changes and nobody updates the note, everyone gets the wrong answer. A cache is that
sticky note: fast, and only as good as your plan for keeping it fresh.
:::

When the same expensive read happens over and over (a product page, a category tree, a pricing
table), a cache in front of the database cuts load and latency. **Cache-aside** is the standard
pattern: the app looks in the cache first, and on a miss reads the database and stores the
result with a time-to-live (TTL). On writes, it updates the database and **deletes** the cache
entry:

```mermaid
sequenceDiagram
  participant App
  participant Redis
  participant PG as PostgreSQL
  App->>Redis: GET product:3
  Redis-->>App: miss
  App->>PG: SELECT product 3
  PG-->>App: row
  App->>Redis: SET product:3 EX 300
  Note over App,PG: On update: UPDATE in PostgreSQL, then DEL product:3
```

```ts
import { Redis } from "ioredis";
import { pool } from "./db.js";

const redis = new Redis(process.env.REDIS_URL!);
const TTL_SECONDS = 300;

export async function getProduct(id: number) {
  const key = `product:${id}`;
  const cached = await redis.get(key);
  if (cached) return JSON.parse(cached);

  const { rows } = await pool.query(
    "SELECT id, name, price::text AS price, stock FROM products WHERE id = $1", [id]);
  if (rows[0]) await redis.set(key, JSON.stringify(rows[0]), "EX", TTL_SECONDS);
  return rows[0] ?? null;
}

export async function updatePrice(id: number, price: string) {
  await pool.query("UPDATE products SET price = $2 WHERE id = $1", [id, price]);
  await redis.del(`product:${id}`);   // delete, don't update: the next read refills it
}
```

Why delete instead of writing the new value into the cache? Two concurrent writers could set the
cache in the opposite order from their database commits, leaving a stale value until the TTL
expires. Deleting is safer; the TTL is the safety net for anything you forget to invalidate.

Things to decide: what is safe to serve slightly stale (product descriptions: yes; stock levels at
checkout: no, read those from the database), how to avoid a **stampede** when a hot key expires
and a thousand requests hit the database at once (a short lock, or refresh before expiry), and
never caching per-user data under a shared key. Volume 5, chapters 4 and 12 go deeper into Redis
and caching strategies.

:::tip Fix the query before adding a cache
A cache adds a second source of truth, invalidation bugs and another system to run. First check
the query with `EXPLAIN (ANALYZE, BUFFERS)`, add the right index, and select fewer columns.
Many "we need Redis" problems disappear with a missing index. Cache what is still expensive after
that.
:::

## Connection Management in Serverless, in One Page

Chapter 9 covered the details; here is the checklist for patterns in this chapter when your API
runs on serverless platforms:

- Create pools at **module scope** with a small `max` (often 1 per function instance), and go
  through a **pooler** (RDS Proxy, PgBouncer, Supavisor, Neon's pooled endpoint).
- Transaction-mode poolers forbid session state: use `SET LOCAL` / `set_config(..., true)` inside
  transactions (the audit pattern from chapter 10 already does), never session advisory locks.
- Long-running workers (outbox relay, job workers) do **not** belong in request-driven functions.
  Run them as a small always-on service, a container job, or a scheduled function that drains the
  queue for a bounded time.
- Keep per-request work small: keyset pagination and idempotent handlers make retries and
  timeouts cheap.

## Practice

:::question Q1. A feed uses `LIMIT 20 OFFSET 40` and users report seeing the same post on two pages. Why, and what is the fix?
**Answer:** New posts were inserted at the top between requests, shifting every row down, so
rows from the end of one page reappear at the start of the next (deletes cause skipped rows).
Use keyset pagination: remember the last row's sort key plus a unique tie-breaker, and query
`WHERE (created_at, id) < ($1, $2) ORDER BY created_at DESC, id DESC LIMIT 20`, with an index on
`(created_at DESC, id DESC)`.
:::

:::question Q2. Why must a keyset cursor include a unique column such as `id`, not just `ordered_at`?
**Answer:** Several rows can share the same `ordered_at`. With only `ordered_at < $1`, rows with
the same timestamp as the last row of a page would be skipped (or repeated with `<=`). Adding the
unique `id` as a tie-breaker makes the sort order total, so "after this row" is exact.
:::

:::question Q3. What does the second UPDATE return, and what should the API respond?
```sql
ALTER TABLE products ADD COLUMN version int NOT NULL DEFAULT 1;
UPDATE products SET stock = 5, version = version + 1 WHERE id = 7 AND version = 1;
UPDATE products SET stock = 9, version = version + 1 WHERE id = 7 AND version = 1
RETURNING id, version;
```
**Answer:** Zero rows: after the first update, product 7 is at version 2, so `version = 1` no
longer matches. The client's copy is stale. The API should respond `412 Precondition Failed` (or
`409 Conflict`), return or point to the current state, and let the user re-apply the change.
:::

:::question Q4. How does an idempotency-key table protect against two identical retries that arrive at the same moment on two servers?
**Answer:** Both servers try to `INSERT` the key. The primary key (a unique index) allows only one
insert to succeed; the other gets a conflict (`ON CONFLICT DO NOTHING` returns no row) and knows
another request owns the key. Since the claim and the business work are in one transaction, the
loser waits for or reads the stored result instead of repeating the work.
:::

:::question Q5. Why can't you fix the dual-write problem by publishing the event before committing the database transaction?
**Answer:** The commit can still fail afterwards (constraint violation, deadlock, crash), so you
would have announced an order that does not exist. Publishing after the commit has the opposite
failure: a crash between commit and publish loses the event. Only writing the event into the same
database transaction (the outbox) makes "data committed" and "event recorded" atomic; a relay then
delivers it at least once.
:::

:::question Q6. What does `FOR UPDATE SKIP LOCKED` add to a job-claiming query, compared with plain `FOR UPDATE`?
**Answer:** Plain `FOR UPDATE` makes a second worker **wait** for the row the first worker locked,
so workers queue up behind each other on the same job. `SKIP LOCKED` makes the second worker
skip rows that are locked and take the next available one, so many workers claim different jobs
in parallel without blocking and without claiming the same job twice.
:::

:::question Q7. With soft delete, why replace `UNIQUE (email)` with a partial unique index `WHERE deleted_at IS NULL`?
**Answer:** With a plain unique constraint, a deleted row keeps its email forever, so the person
can never sign up again with that address. The partial index enforces uniqueness only among live
rows: deleted rows do not block re-registration, and two live rows with the same email are still
impossible (restoring a deleted duplicate fails, which is the correct signal).
:::

:::question Q8. In cache-aside, why delete the cache key on update instead of writing the new value into it?
**Answer:** Two concurrent updates can commit to the database in one order but write the cache in
the other order, leaving the older value cached until the TTL expires. Deleting is order
independent: the next read loads whatever is committed in the database. The TTL bounds the damage
of any missed invalidation.
:::

:::exercise Keyset pagination for a customer's order history
The mobile app shows a customer's orders newest first, 2 per page, with a "Load more" button.
For customer 1, write the first page query, then the second-page query using the cursor from the
last row of page 1, and the index that supports it.

**Solution**

```sql
CREATE INDEX orders_customer_feed_idx ON orders (customer_id, ordered_at DESC, id DESC);

-- page 1 (fetch limit + 1 = 3 rows to know whether there is a next page)
SELECT id, status, ordered_at FROM orders
WHERE customer_id = 1
ORDER BY ordered_at DESC, id DESC
LIMIT 3;

-- page 2: the cursor is the 2nd row of page 1 → ('2025-05-03 10:00:00+00', 12)
SELECT id, status, ordered_at FROM orders
WHERE customer_id = 1
  AND (ordered_at, id) < ('2025-05-03 10:00:00+00', 12)
ORDER BY ordered_at DESC, id DESC
LIMIT 3;
```
```text
 id |  status   |       ordered_at       
----+-----------+------------------------
 24 | paid      | 2025-10-10 08:20:00+00
 12 | shipped   | 2025-05-03 10:00:00+00
  4 | delivered | 2025-02-02 18:45:00+00
(3 rows)

 id |  status   |       ordered_at       
----+-----------+------------------------
  4 | delivered | 2025-02-02 18:45:00+00
  1 | delivered | 2025-01-05 10:15:00+00
(2 rows)
```

Page 1 returned 3 rows, so `hasMore` is true and the API sends 2 rows plus a cursor built from
order 12. Page 2 returns only 2 rows (fewer than 3), so it is the last page. The index starts with
`customer_id` (equality filter) followed by the sort columns, so each page is one short index
range scan.
:::

:::exercise Stop double-charging on retries
Mobile clients retry `POST /payments` on timeouts, and some customers were charged twice. Design
the idempotency table, then show in SQL that a retry with the same key returns the stored result
and that reusing the key with a different amount is detected.

**Solution**

```sql
CREATE TABLE payment_requests (
  idempotency_key text PRIMARY KEY,
  customer_id     int  NOT NULL,
  request_hash    text NOT NULL,
  payment_id      int,
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- first request: claim, charge, store
INSERT INTO payment_requests (idempotency_key, customer_id, request_hash)
VALUES ('pay-abc-1', 5, md5('amount=59.99'))
ON CONFLICT DO NOTHING RETURNING 'claimed' AS r;
UPDATE payment_requests SET payment_id = 9001 WHERE idempotency_key = 'pay-abc-1';

-- retry (same body): nothing claimed, so look up the stored result
INSERT INTO payment_requests (idempotency_key, customer_id, request_hash)
VALUES ('pay-abc-1', 5, md5('amount=59.99'))
ON CONFLICT DO NOTHING RETURNING 'claimed' AS r;
SELECT payment_id,
       request_hash = md5('amount=59.99') AS same_request,
       request_hash = md5('amount=599.90') AS would_match_tampered
FROM payment_requests WHERE idempotency_key = 'pay-abc-1';
```
```text
CREATE TABLE

    r    
---------
 claimed
(1 row)

UPDATE 1

 r 
---
(0 rows)

 payment_id | same_request | would_match_tampered 
------------+--------------+----------------------
       9001 | t            | f
(1 row)
```

The retry claims nothing and finds `payment_id = 9001`, so the API returns the original result
without charging. A request with the same key but a different body (`amount=599.90`) does not match
the stored hash, so the API returns `422`. Pass the same key to the payment provider, and expire old
keys with a daily `DELETE ... WHERE created_at < now() - interval '1 day'`.
:::

:::exercise Build an outbox relay that survives crashes
Order events must reach the email service exactly when an order commits. Create an outbox, insert
two orders with their events in transactions, then simulate two relay workers: worker A claims a
batch and crashes before marking it, worker B later claims what is unpublished. Show which events
get published and explain why consumers must deduplicate.

**Solution**

```sql
CREATE TABLE outbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  topic text NOT NULL, payload jsonb NOT NULL, published_at timestamptz
);

BEGIN;
INSERT INTO orders (customer_id, status, ordered_at) VALUES (1, 'paid', '2025-12-03');
INSERT INTO outbox (topic, payload) VALUES ('order.placed', '{"orderId": 29}');
COMMIT;
BEGIN;
INSERT INTO orders (customer_id, status, ordered_at) VALUES (2, 'paid', '2025-12-03');
INSERT INTO outbox (topic, payload) VALUES ('order.placed', '{"orderId": 30}');
COMMIT;

-- Worker A claims, "publishes", then crashes: its transaction rolls back, no mark
BEGIN;
SELECT id FROM outbox WHERE published_at IS NULL
ORDER BY id LIMIT 10 FOR UPDATE SKIP LOCKED;
ROLLBACK;

-- Worker B claims the same rows (their locks were released) and finishes the job
BEGIN;
SELECT id, payload ->> 'orderId' AS order_id FROM outbox
WHERE published_at IS NULL ORDER BY id LIMIT 10 FOR UPDATE SKIP LOCKED;
UPDATE outbox SET published_at = '2025-12-03 12:00+00' WHERE id IN (1, 2);
COMMIT;

SELECT count(*) FILTER (WHERE published_at IS NULL) AS still_pending FROM outbox;
```
```text
 id | order_id 
----+----------
  1 | 29
  2 | 30
(2 rows)

UPDATE 2

COMMIT

 still_pending 
---------------
             0
(1 row)
```

Both events were eventually published, because worker A's crash released its locks without marking
the rows. But worker A may have **already sent** the events before crashing, so the email service
can receive order 29 twice. That is why outbox delivery is at-least-once and consumers must store
processed event ids (an idempotency table on the consumer side) and ignore duplicates.
:::

:::remember
- Offset pagination is simple but shifts under inserts and slows with depth; **keyset**
  pagination with a unique tie-breaker and a matching index is stable and fast. Return opaque
  cursors and fetch `limit + 1` to detect the next page.
- Accept filters through optional parameters or developer-written fragments; values are always
  parameters, sorts go through allow-lists.
- **Optimistic concurrency**: `WHERE id = $1 AND version = $2`, increment the version, treat zero
  rows as a conflict (`412` with ETag / `If-Match`).
- **Idempotency keys** plus a unique constraint make POST retries safe; store the response in the
  same transaction as the work.
- Prefer **unique constraints** (partial and expression indexes) over check-then-insert code for
  "only one" rules.
- The **transactional outbox** solves dual writes: event rows commit with the data, a relay
  publishes with `FOR UPDATE SKIP LOCKED`, consumers deduplicate.
- PostgreSQL makes a solid **job queue** for moderate volumes (`SKIP LOCKED`, backoff, partial
  index); use pg-boss or Graphile Worker rather than reinventing it.
- **Soft delete** needs partial unique indexes, views or ORM support to hide rows, and a plan for
  real deletion.
- Replicas lag: route a user's reads to the primary after their writes. Cache-aside with Redis:
  read through the cache, **delete** on write, always set a TTL.
:::
