# System Design Case Studies and Problem Statements

:::goals
- Apply one repeatable method to data-heavy design problems, from requirements to trade-offs
- Turn requirements into numbers: requests per second, storage, memory and growth
- Design six real systems end to end: URL shortener, chat, checkout, social feed, leaderboard, event pipeline
- Draw read and write paths and explain how each design scales and fails
- Prevent overselling, duplicate messages and double counting with database guarantees
- Justify database choices with trade-offs instead of brand names
- Review any data design with an expert checklist
:::

This chapter brings the whole series together. Each case study is a **problem statement** of
the kind senior engineers work through in design reviews and architecture discussions: vague
at first, with scale numbers that force real decisions. For each one you will see the
requirements, the estimates, a data model you can run, the database choices, the read and
write paths, how it scales and fails, and the trade-offs. Try each problem yourself for 15
minutes before reading the solution.

## A Method for Data-Heavy Designs

:::eli10 Planning a school trip
Before a school trip, a teacher asks: where are we going, how many children, how long, what
could go wrong? Then counts buses and lunches, picks the route, and plans what happens if a
bus breaks down. Designing a system is the same: understand the trip, count, plan the route,
plan for breakdowns.
:::

| Step | Questions | Output |
|---|---|---|
| 1. Requirements | What must it do? What must it never do? Who uses it, where? | Functional and non-functional lists, what is out of scope |
| 2. Estimates | Users, actions per user, read/write ratio, peak factor, sizes, retention | Requests per second, storage per year, memory for hot data |
| 3. Data model | Entities, keys, access patterns, invariants | Tables or documents with keys and indexes |
| 4. Storage choices | Which store per workload, and why (chapter 13) | Source of truth plus derived stores |
| 5. Write and read paths | What happens on each request, step by step | Diagrams |
| 6. Scale | Which part breaks first at 10× and 100×? | Caching, replicas, partitioning, sharding plan |
| 7. Failure | Crashes, retries, duplicates, partitions, hot keys, region loss | Idempotency, timeouts, fallbacks, recovery |
| 8. Trade-offs | What did we give up? When would we choose differently? | A short, honest list |

The estimates use the shortcuts from chapter 13: one day is about 86,400 seconds (round to
100,000 for mental math), 1 million per day is about 12 per second, and peaks are 3–10× the
average for consumer traffic.

## Case Study 1: URL Shortener

:::eli10 A coat check
At a coat check you hand over a big coat and get a tiny ticket with a number. Later you show
the ticket and get the coat back. A URL shortener hands out tiny tickets (short codes) for
long web addresses, and gives back the address when someone shows the ticket.
:::

### Requirements and numbers

- Create a short link for a long URL (optionally a custom alias and an expiry date).
- Redirect `https://sho.rt/<code>` to the long URL quickly, worldwide.
- Show click statistics per link (per day, country, referrer), minutes of delay allowed.
- **Never** send a code to the wrong URL. Codes should not be easy to enumerate.
- Scale: 100 million new links per month, 10 billion redirects per month (100:1 reads),
  links kept for 5 years.

```sql
SELECT round(100e6 / (30 * 86400))         AS creates_s,
       round(10e9 / (30 * 86400))          AS redirects_s,
       round(10e9 / (30 * 86400) * 5)      AS peak_redirects_s,
       round(100e6 * 12 * 5 / 1e9, 1)      AS links_5y_billions,
       round(100e6 * 12 * 5 * 500 / 1e12, 1) AS storage_tb;      -- ~500 B per link
```

```text
 creates_s | redirects_s | peak_redirects_s | links_5y_billions | storage_tb
-----------+-------------+------------------+-------------------+------------
        39 |        3858 |            19290 |               6.0 |        3.0
(1 row)
```

About 40 creates and 3,900 redirects per second on average, 19,000 redirects per second at
peak, 6 billion links and 3 TB after five years. Writes are tiny; reads are heavy but simple
key lookups and highly cacheable (a few links get most clicks).

### Data model

The code is a **base62** encoding (digits, lowercase, uppercase) of a numeric id. Seven
characters give 62⁷ ≈ 3.5 trillion codes, plenty for 6 billion links. A generated column keeps
the code in sync with the id:

```sql
-- Base62: 0-9, a-z, A-Z. 7 characters give 62^7 = 3.5 trillion codes.
CREATE FUNCTION base62(n bigint) RETURNS text
LANGUAGE plpgsql IMMUTABLE STRICT AS $$
DECLARE
  alphabet constant text :=
    '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  out text := '';
BEGIN
  LOOP
    out := substr(alphabet, (n % 62)::int + 1, 1) || out;
    n := n / 62;
    EXIT WHEN n = 0;
  END LOOP;
  RETURN out;
END $$;

CREATE SEQUENCE link_ids START WITH 100000000000;   -- start high: 7-character codes
CREATE TABLE links (
  id         bigint PRIMARY KEY DEFAULT nextval('link_ids'),
  code       text GENERATED ALWAYS AS (base62(id)) STORED UNIQUE,
  long_url   text NOT NULL,
  owner_id   int,
  expires_at timestamptz
);

INSERT INTO links (long_url, owner_id) VALUES
  ('https://example.com/products/laptop-pro-14?ref=newsletter', 1),
  ('https://example.com/blog/how-we-scaled-postgres', 1),
  ('https://example.com/sale', 2);

-- Redirect: one unique-index lookup
SELECT id, code, long_url FROM links ORDER BY id;
SELECT long_url FROM links WHERE code = '1L9zO9P';
SELECT power(62, 7)::bigint AS codes_with_7_chars;
```

```text
      id      |  code   |                         long_url
--------------+---------+-----------------------------------------------------------
 100000000000 | 1L9zO9O | https://example.com/products/laptop-pro-14?ref=newsletter
 100000000001 | 1L9zO9P | https://example.com/blog/how-we-scaled-postgres
 100000000002 | 1L9zO9Q | https://example.com/sale
(3 rows)

                    long_url
-------------------------------------------------
 https://example.com/blog/how-we-scaled-postgres
(1 row)

 codes_with_7_chars
--------------------
      3521614606208
(1 row)
```

:::warning Sequential codes can be enumerated
Consecutive ids give consecutive codes (`1L9zO9O`, `1L9zO9P`…), so anyone can walk through
every link, including private ones. Fixes: scramble the id before encoding with a reversible
permutation (multiply by a large odd constant modulo 62⁷, or a small Feistel cipher), or
generate random 7–8 character codes and retry on a unique-key collision (cheap while the code
space is mostly empty). Custom aliases go in the same unique `code` space and are checked for
collisions and reserved words.
:::

### Storage choices

- **Source of truth**: PostgreSQL. 40 writes per second and 3 TB over five years fit one
  primary with a couple of replicas; partition by id range or creation month to keep
  maintenance easy. DynamoDB (key = code) is an equally good choice: the access pattern is pure
  key-value and it scales without operations work.
- **Cache**: Redis with the hottest links, plus the CDN. Redirect responses can be cached at
  the edge.
- **Clicks**: never update a counter in the links table on every redirect (that turns a
  read-heavy system into a write-heavy one with hot rows). Emit a click event to Kafka and
  aggregate in ClickHouse or a warehouse (chapter 8).

### Write and read paths

```mermaid
flowchart LR
  U["Browser"] -->|"GET /1L9zO9P"| CDN["CDN edge"]
  CDN -->|"miss"| API["Redirect service"]
  API -->|"GET code"| R["Redis"]
  API -->|"miss: SELECT by code"| PG["PostgreSQL replicas"]
  API -->|"click event"| K["Kafka"]
  K --> CH["ClickHouse: click stats"]
  C["Create API"] -->|"INSERT"| PRI["PostgreSQL primary"]
  PRI -->|"replication"| PG
```

**Create**: validate and normalise the URL, check it against a malware and phishing blocklist,
insert, return the code. **Redirect**: CDN → Redis → replica; respond with 302 and send the
click event asynchronously, so analytics never slows a redirect.

### Scaling and failure handling

- **301 or 302?** A 301 (permanent) lets browsers and CDNs cache forever: fastest, but clicks
  become invisible and you cannot change the target. A 302 (temporary) with a short CDN TTL
  keeps analytics and control. Most shorteners use 302.
- **Id generation** at higher write rates: hand each API server blocks of 1,000 ids from the
  sequence (or use Snowflake-style ids, chapter 11), so creation never waits on one counter.
- **Replica lag**: a link created a moment ago may not be on the replica yet. On a miss in the
  replica, retry the primary before returning 404 (read-your-writes, chapter 9).
- **Cache outage**: 19,000 redirects per second fall back to the replicas. That is a lot for one
  replica; run several, and protect them with single-flight loading (chapter 12).
- **Sharding later**: hash of the code is a perfect shard key: every query includes it, and
  there are no joins.

| Decision | Chosen | Alternative | Why |
|---|---|---|---|
| Code generation | Scrambled sequence ids | Random codes + retry | Never collides, still not enumerable |
| Store | PostgreSQL | DynamoDB | Team skills; both fit key-value access |
| Click counting | Events → ClickHouse | Counter column | Keeps redirects read-only and fast |
| Redirect type | 302 + short CDN TTL | 301 | Keeps analytics and editability |

## Case Study 2: Chat Application

:::eli10 A class notebook per group
Each group of friends shares one notebook. Every new message is written on the next line, so
everyone reads them in the same order. When you come back after a break, you just remember the
last line number you read and continue from there.
:::

### Requirements and numbers

- One-to-one and group chats (up to 1,000 members), text messages, history kept forever.
- Messages appear in the same order for everyone in a conversation; no duplicates when a phone
  retries; unread counts; works across several devices per user; offline users get push
  notifications and catch up on reconnect.
- Scale: 50 million daily active users, 40 messages sent per user per day, average stored
  message 200 bytes, 3 replicas.

```sql
SELECT round(50e6 * 40 / 86400)                  AS msgs_per_sec,
       round(50e6 * 40 / 86400 * 4)              AS peak_msgs_per_sec,
       round(50e6 * 40 * 200 / 1e9)              AS gb_per_day,
       round(50e6 * 40 * 200 * 365 * 3 / 1e12)   AS tb_per_year_replicated;
```

```text
 msgs_per_sec | peak_msgs_per_sec | gb_per_day | tb_per_year_replicated
--------------+-------------------+------------+------------------------
        23148 |             92593 |        400 |                    438
(1 row)
```

Around 23,000 messages per second on average and 93,000 at peak, 400 GB per day, 438 TB per
year with three replicas. This is append-heavy, read mostly by "latest messages of one
conversation", and never queried across conversations. That access pattern is a textbook fit
for a wide-column store.

### Data model

The model below runs in PostgreSQL (fine up to a few thousand messages per second); the same
keys map directly onto Cassandra or ScyllaDB. The conversation id is the partition key, a
per-conversation sequence orders messages, and the client's message id makes retries harmless:

```sql
CREATE TABLE conversations (
  id bigint PRIMARY KEY, kind text CHECK (kind IN ('direct', 'group')));
CREATE TABLE members (
  conversation_id bigint REFERENCES conversations,
  user_id         int,
  last_read_seq   bigint NOT NULL DEFAULT 0,      -- read position, not per-message rows
  PRIMARY KEY (conversation_id, user_id)
);
CREATE TABLE messages (
  conversation_id bigint NOT NULL,                -- the partition / shard key
  seq             bigint NOT NULL,                -- per-conversation order: 1, 2, 3 ...
  sender_id       int    NOT NULL,
  client_msg_id   uuid   NOT NULL,                -- idempotency key from the sending device
  body            text   NOT NULL,
  sent_at         timestamptz NOT NULL,
  PRIMARY KEY (conversation_id, seq),
  UNIQUE (conversation_id, client_msg_id)
);

INSERT INTO conversations VALUES (1, 'group');
INSERT INTO members (conversation_id, user_id) VALUES (1, 1), (1, 2), (1, 3);
INSERT INTO messages
SELECT 1, s, 1 + s % 3, ('00000000-0000-0000-0000-' || lpad(s::text, 12, '0'))::uuid,
       'message ' || s, '2025-11-28 10:00+00'::timestamptz + s * interval '1 minute'
FROM generate_series(1, 150) AS s;
UPDATE members SET last_read_seq = 145 WHERE user_id = 2;
UPDATE members SET last_read_seq = 90 WHERE user_id = 3;

-- Open the chat: newest 5 messages
SELECT seq, sender_id, body FROM messages
WHERE conversation_id = 1 ORDER BY seq DESC LIMIT 5;

-- Scroll up: 5 messages older than seq 146 (keyset pagination, no OFFSET)
SELECT seq, sender_id, body FROM messages
WHERE conversation_id = 1 AND seq < 146 ORDER BY seq DESC LIMIT 5;

-- Unread badge per member, capped at 99 so it stays a cheap index range scan
SELECT m.user_id,
       CASE WHEN u.n > 99 THEN '99+' ELSE u.n::text END AS unread
FROM members m
CROSS JOIN LATERAL (
  SELECT count(*) AS n FROM (
    SELECT 1 FROM messages x
    WHERE x.conversation_id = m.conversation_id AND x.seq > m.last_read_seq
    LIMIT 100) AS capped) AS u
ORDER BY m.user_id;

-- A retried send with the same client_msg_id is ignored
INSERT INTO messages VALUES
  (1, 151, 1, '00000000-0000-0000-0000-000000000150', 'message 150', '2025-11-28 11:00+00')
ON CONFLICT (conversation_id, client_msg_id) DO NOTHING;
```

```text
 seq | sender_id |    body
-----+-----------+-------------
 150 |         1 | message 150
 149 |         3 | message 149
 148 |         2 | message 148
 147 |         1 | message 147
 146 |         3 | message 146
(5 rows)

 seq | sender_id |    body
-----+-----------+-------------
 145 |         2 | message 145
 144 |         1 | message 144
 143 |         3 | message 143
 142 |         2 | message 142
 141 |         1 | message 141
(5 rows)

 user_id | unread
---------+--------
       1 | 99+
       2 | 5
       3 | 60
(3 rows)

INSERT 0 0
```

The retried message (same `client_msg_id` as message 150) inserted nothing (`INSERT 0 0`).
In Cassandra the table would look like this, with a time bucket in the partition key so a busy
group chat does not grow one partition forever:

```cql
CREATE TABLE messages (
  conversation_id bigint,
  bucket          int,          -- e.g. month number: keeps partitions under ~100 MB
  seq             bigint,
  sender_id       bigint,
  client_msg_id   uuid,
  body            text,
  sent_at         timestamp,
  PRIMARY KEY ((conversation_id, bucket), seq)
) WITH CLUSTERING ORDER BY (seq DESC);
```

### Storage choices

| Data | Store | Why |
|---|---|---|
| Messages | Cassandra or ScyllaDB (or partitioned PostgreSQL at smaller scale) | Append-heavy, partition-local reads, linear write scaling |
| Users, conversations, membership | PostgreSQL | Relational, transactional, small |
| Presence and "which gateway holds this user's socket" | Redis with TTLs | Hot, ephemeral, sub-millisecond |
| Fan-out between gateways | Kafka or Redis pub/sub | Decouples senders from receivers |
| Media (images, voice notes) | Object storage + CDN | Large blobs never belong in the message table |

### Write and read paths

```mermaid
sequenceDiagram
  participant A as Sender phone
  participant G as WebSocket gateway
  participant S as Chat service
  participant DB as Message store
  participant K as Kafka
  participant G2 as Recipient gateway
  A->>G: send client_msg_id, body
  G->>S: forward
  S->>DB: insert with next seq, ignore duplicate client_msg_id
  S-->>A: ack with seq
  S->>K: MessageCreated conversation, seq
  K->>G2: deliver to online members
  G2-->>A: delivered receipt later
  Note over S,G2: offline members get a push notification
```

A device that reconnects asks: "give me everything in my conversations with `seq` greater than
the last one I have". That **sync cursor** makes reconnects, new devices and missed
notifications all the same simple query.

### Scaling and failure handling

- **Ordering**: the per-conversation `seq` is allocated by the single writer for that
  conversation (route all sends for a conversation to one partition of the chat service, or use
  a lightweight transaction / counter row). Global ordering is not needed and not attempted.
- **Duplicates**: phones retry on timeouts. The unique `client_msg_id` turns retries into no-ops,
  and the ack returns the original `seq`.
- **Gateway crash**: clients reconnect to another gateway and sync from their cursor; nothing is
  lost because the message store, not the socket, is the source of truth.
- **Large groups**: fan-out to 1,000 members per message is fine; for channels with 100,000+
  members, switch to pull (members read the channel's partition) instead of pushing to each.
- **Unread counts**: store a read position per member, never a row per member per message (that
  would multiply writes by the group size).
- **End-to-end encryption** (if required) means the server stores ciphertext only, so server-side
  search is impossible; search happens on the device.

## Case Study 3: E-commerce Inventory and Checkout

:::eli10 The last cupcake
There is one cupcake left and two children grab for it at the same moment. Only one can get it.
The fair rule is: the cupcake is given to whoever's hand closes on it first, and the other child
is told "sorry, gone" right away, not after they have already paid.
:::

### Requirements and numbers

- Customers add items to a cart and check out; payment is handled by an external provider.
- **Never oversell**: the number of units sold must never exceed the stock.
- Reserved but unpaid stock returns to sale after 15 minutes.
- A double-clicked "Pay" button or a retried request must not create two orders or charges.
- Scale: 1 million products, 50,000 orders per hour normally; flash sales where 5,000 checkout
  attempts per second compete for 1,000 units of **one** product.

The normal load is about 14 orders per second, easy for PostgreSQL. The flash sale is the real
problem: thousands of transactions per second updating **the same row**.

### Data model: conditional updates and reservations

The core trick is an **atomic check-and-set**: `UPDATE ... SET stock = stock - qty WHERE id = ?
AND stock >= qty`. The row lock taken by the update serializes concurrent buyers, and the
condition makes the last unit go to exactly one of them. A `CHECK (stock >= 0)` constraint (the
sample `products` table already has one) is the safety net if any code path forgets the
condition. Reservations carry an idempotency key and an expiry:

```sql
-- Safety net: the sample products table already has CHECK (stock >= 0)
CREATE TABLE reservations (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id  int NOT NULL REFERENCES products,
  quantity    int NOT NULL CHECK (quantity > 0),
  checkout_id text NOT NULL,                       -- idempotency key from the client
  expires_at  timestamptz NOT NULL,
  UNIQUE (checkout_id, product_id)
);

-- Reserve: decrement only if enough stock remains (atomic check-and-set)
CREATE FUNCTION reserve(p int, qty int, chk text, now_ts timestamptz) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM reservations WHERE checkout_id = chk AND product_id = p) THEN
    RETURN chk || ': already reserved (retry is harmless)';
  END IF;
  UPDATE products SET stock = stock - qty WHERE id = p AND stock >= qty;
  IF NOT FOUND THEN
    RETURN chk || ': sold out';
  END IF;
  INSERT INTO reservations (product_id, quantity, checkout_id, expires_at)
  VALUES (p, qty, chk, now_ts + interval '15 minutes');
  RETURN chk || ': reserved ' || qty;
END $$;

-- Webcam HD (product 19) has 15 in stock; a flash sale starts
SELECT reserve(19, 10, 'chk-A', '2025-11-28 12:00+00') AS r1;
SELECT reserve(19, 10, 'chk-B', '2025-11-28 12:00+00') AS r2;
SELECT reserve(19, 5,  'chk-C', '2025-11-28 12:01+00') AS r3;
SELECT reserve(19, 10, 'chk-A', '2025-11-28 12:02+00') AS r4;   -- client retry

-- chk-A pays: the reservation becomes an order line (stock stays taken)
DELETE FROM reservations WHERE checkout_id = 'chk-A';
-- 12:20: the sweeper returns stock from reservations that expired unpaid (chk-C)
WITH expired AS (
  DELETE FROM reservations WHERE expires_at < '2025-11-28 12:20+00'
  RETURNING product_id, quantity)
UPDATE products p SET stock = p.stock + e.qty
FROM (SELECT product_id, sum(quantity) AS qty FROM expired GROUP BY 1) AS e
WHERE p.id = e.product_id
RETURNING p.id, p.name, p.stock;
```

```text
         r1
--------------------
 chk-A: reserved 10
(1 row)

       r2
-----------------
 chk-B: sold out
(1 row)

        r3
-------------------
 chk-C: reserved 5
(1 row)

                     r4
---------------------------------------------
 chk-A: already reserved (retry is harmless)
(1 row)

DELETE 1

 id |   name    | stock
----+-----------+-------
 19 | Webcam HD |     5
(1 row)
```

If two retries with the same `checkout_id` race past the `EXISTS` check at the same moment, the
`UNIQUE (checkout_id, product_id)` constraint fails the second insert, which rolls back its
stock decrement too. The safety net catches what the fast path misses:

```sql
-- expect: error
-- products is defined with stock integer NOT NULL CHECK (stock >= 0)
-- A buggy code path forgets the "AND stock >= qty" condition
UPDATE products SET stock = stock - 1 WHERE id = 4;     -- Phone Lite has 0 in stock
SELECT id, name, stock FROM products WHERE id = 4;
```

```text
ERROR:  new row for relation "products" violates check constraint "products_stock_check"
DETAIL:  Failing row contains (4, Phone Lite, 5, 399.00, -1, 2024-02-01).

 id |    name    | stock
----+------------+-------
  4 | Phone Lite |     0
(1 row)
```

### The flash-sale hot row

All 5,000 buyers per second update one row. Each update holds the row lock until its
transaction commits; with a commit taking about 1 ms (including the WAL flush and maybe a
synchronous replica), one row tops out at roughly 1,000 serialized updates per second, and
waiting transactions pile up, holding connections. Options:

| Technique | How | Trade-off |
|---|---|---|
| Keep transactions tiny | Reserve in its own short transaction; payment happens after commit | Simple; may still cap at ~1,000/s |
| Split stock into buckets | 1,000 units stored as 10 rows of 100; buyers pick a random bucket with stock | 10× the throughput; "sold out" needs all buckets empty |
| Admission gate in Redis | Atomic `DECR` (or a Lua script) on a Redis counter; only winners proceed to the database | Huge throughput; Redis and DB must be reconciled |
| Queue the requests | Accept requests into a queue; one worker per product processes them in order | Fair, smooth load; users wait for a result |
| Virtual waiting room | Admit users to the sale page at a controlled rate | Protects everything downstream; less "instant" |

A common production design combines a waiting room, a Redis gate that rejects the 4,000 losers
in microseconds, and the PostgreSQL conditional update as the source of truth for the 1,000
winners.

### The checkout flow

```mermaid
sequenceDiagram
  participant C as Client
  participant O as Order service
  participant DB as PostgreSQL
  participant P as Payment provider
  C->>O: POST /checkout with Idempotency-Key chk-A
  O->>DB: reserve stock, create order pending, outbox event
  DB-->>O: committed
  O->>P: charge, idempotency key = order id
  P-->>O: success
  O->>DB: order paid, delete reservation, outbox OrderPaid
  O-->>C: 200 order confirmed
  Note over O,P: on failure or timeout: query the provider, then compensate
```

This is the saga from chapter 10: reserve → charge → confirm, with "release reservation" as the
compensation. The payment call happens **outside** any database transaction (never hold row
locks while waiting on a network call to a third party).

### Failure handling

- **Payment timeout**: the charge may or may not have happened. Do not guess: query the provider
  using the idempotency key, or wait for its webhook (processed with an inbox table, chapter 10).
  Only then confirm or compensate.
- **Double submit**: the `Idempotency-Key` header is stored with the order under a unique
  constraint; a repeat returns the original response.
- **Process crash after reserving**: the reservation expires and the sweeper returns the stock.
- **Database failover**: use synchronous (quorum) replication for the orders database, so a
  failover never loses a confirmed order (chapter 9).
- **Reporting**: order events flow through the outbox to analytics; nobody runs reports on the
  checkout primary.

| Decision | Chosen | Alternative | Why |
|---|---|---|---|
| When to reserve | At checkout | At add-to-cart | Carts are abandoned 70% of the time; reserving early hides stock |
| Oversell protection | Conditional UPDATE + CHECK | Read then write in the app | Read-then-write races; the database check is atomic |
| Flash sale | Waiting room + Redis gate + DB | DB only | Protects the hot row and connection pool |
| Cross-service flow | Saga with outbox | Distributed 2PC | Payment providers cannot join 2PC |

## Case Study 4: Social Feed

:::eli10 The school newspaper
One way to share news: every time a club writes an article, photocopies are put into the
mailbox of every student who follows that club. Reading your mail is instant, but a popular
club needs thousands of copies. The other way: students walk to each club's notice board and
read what is new. Posting is instant, but reading means visiting many boards. Real feeds mix
both.
:::

### Requirements and numbers

- Users follow other users; the home feed shows recent posts from people they follow, newest
  first, with infinite scroll.
- Posting should feel instant; the feed should load in under 200 ms.
- Some accounts have tens of millions of followers.
- Scale: 200 million users, 20 million daily active, 200 follows per user on average, 2 million
  posts per day, each active user opens the feed 10 times a day.

```sql
SELECT round(2e6 / 86400)               AS posts_per_sec,
       round(20e6 * 10 / 86400)         AS feed_reads_per_sec,
       round(2e6 * 200 / 86400)         AS fanout_writes_per_sec,
       round(20e6 * 800 * 16 / 1e9)     AS gb_timelines_in_cache;  -- 800 ids x 16 B
```

```text
 posts_per_sec | feed_reads_per_sec | fanout_writes_per_sec | gb_timelines_in_cache
---------------+--------------------+-----------------------+-----------------------
            23 |               2315 |                  4630 |                   256
(1 row)
```

Posting is rare (23 per second), feed reads are frequent (2,300 per second, more at peak).
Fanning every post out to every follower's timeline costs about 4,600 timeline writes per second
on average, which is fine, except when one post by a celebrity with 50 million followers
triggers 50 million writes at once.

### Fan-out on write vs fan-out on read

| | Fan-out on write (push) | Fan-out on read (pull) |
|---|---|---|
| On post | Insert the post id into every follower's timeline | Just store the post |
| On feed read | Read one precomputed timeline | Query recent posts of all followees and merge |
| Feed latency | Very fast | Slow for users who follow many accounts |
| Cost driver | Followers per author (celebrities are terrible) | Followees per reader |
| Wasted work | Timelines for users who never log in | None |

The standard answer is a **hybrid**: push posts from normal accounts into followers' timelines;
for accounts above a follower threshold, skip the fan-out and merge their recent posts into the
feed at read time. Only push to followers who were active recently, too.

### Data model

```sql
CREATE TABLE accounts (id int PRIMARY KEY, handle text, followers int NOT NULL DEFAULT 0);
CREATE TABLE follows (
  follower_id int, followee_id int, PRIMARY KEY (follower_id, followee_id));
CREATE TABLE posts (
  id bigint PRIMARY KEY, author_id int NOT NULL, body text,
  created_at timestamptz NOT NULL);
CREATE INDEX ON posts (author_id, created_at DESC);
-- The precomputed home timeline (in production often Redis lists or Cassandra)
CREATE TABLE timeline (
  user_id int, created_at timestamptz, post_id bigint,
  PRIMARY KEY (user_id, created_at, post_id));

INSERT INTO accounts (id, handle) VALUES
  (1, 'popstar'), (2, 'asha'), (3, 'ben'), (4, 'chen'), (5, 'diana');
-- 10,000 fans follow popstar; the friends follow each other
INSERT INTO accounts SELECT 100 + g, 'fan' || g FROM generate_series(1, 10000) AS g;
INSERT INTO follows SELECT id, 1 FROM accounts WHERE id <> 1;
INSERT INTO follows VALUES (3, 2), (3, 4), (2, 3), (4, 3), (5, 3);
UPDATE accounts a SET followers = f.n
FROM (SELECT followee_id, count(*) AS n FROM follows GROUP BY 1) f
WHERE f.followee_id = a.id;

-- Publishing: fan out on write, except for accounts above a follower threshold
CREATE FUNCTION publish(p_id bigint, author int, txt text, ts timestamptz) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE fanned int := 0;
BEGIN
  INSERT INTO posts VALUES (p_id, author, txt, ts);
  IF (SELECT followers FROM accounts WHERE id = author) < 1000 THEN
    INSERT INTO timeline
    SELECT follower_id, ts, p_id FROM follows WHERE followee_id = author;
    GET DIAGNOSTICS fanned = ROW_COUNT;
  END IF;
  RETURN format('post %s by %s: %s timeline writes', p_id, author, fanned);
END $$;

SELECT publish(1, 2, 'Asha: new blog post',        '2025-11-28 09:00+00') AS publish;
SELECT publish(2, 1, 'Popstar: tour dates!',        '2025-11-28 09:30+00') AS publish;
SELECT publish(3, 4, 'Chen: lunch?',                '2025-11-28 10:00+00') AS publish;
SELECT publish(4, 1, 'Popstar: new single out',     '2025-11-28 11:00+00') AS publish;

-- Ben's home feed: his precomputed timeline + recent posts of celebrities he follows
SELECT p.id, a.handle, p.body, p.created_at::time AS at
FROM (
  SELECT post_id FROM timeline WHERE user_id = 3
  UNION ALL
  SELECT p.id FROM follows f
  JOIN accounts c ON c.id = f.followee_id AND c.followers >= 1000
  JOIN posts p ON p.author_id = c.id
  WHERE f.follower_id = 3 AND p.created_at > '2025-11-27'
) AS feed
JOIN posts p ON p.id = feed.post_id
JOIN accounts a ON a.id = p.author_id
ORDER BY p.created_at DESC LIMIT 10;
```

```text
            publish
--------------------------------
 post 1 by 2: 1 timeline writes
(1 row)

            publish
--------------------------------
 post 2 by 1: 0 timeline writes
(1 row)

            publish
--------------------------------
 post 3 by 4: 1 timeline writes
(1 row)

            publish
--------------------------------
 post 4 by 1: 0 timeline writes
(1 row)

 id | handle  |          body           |    at
----+---------+-------------------------+----------
  4 | popstar | Popstar: new single out | 11:00:00
  3 | chen    | Chen: lunch?            | 10:00:00
  2 | popstar | Popstar: tour dates!    | 09:30:00
  1 | asha    | Asha: new blog post     | 09:00:00
(4 rows)
```

Popstar's posts caused zero timeline writes, yet they appear in Ben's feed, merged at read time
from the `posts (author_id, created_at)` index. Asha and Chen have few followers, so their posts
were pushed into timelines.

### Architecture

```mermaid
flowchart LR
  W["Post API"] -->|"insert post"| PDB["Posts store, sharded by post id"]
  W -->|"PostCreated event"| K["Kafka"]
  K --> F["Fan-out workers"]
  F -->|"read followers"| G["Follow graph, sharded by followee"]
  F -->|"push post id, trim to 800"| TL["Timeline cache: Redis lists"]
  R["Feed API"] --> TL
  R -->|"celebrity posts, hydrate ids"| PDB
  R --> RANK["Ranking service, optional"]
```

- **Timelines** hold only post ids (16 bytes each), capped at about 800 per user: around 256 GB
  for 20 million active users, which fits in a Redis cluster. Inactive users' timelines are
  rebuilt on demand (pull) when they return.
- **Hydration**: the feed API turns ids into posts with a multi-get from a post cache, then the
  posts store. Author names and avatars come from a separate cached profile service.
- **Follow graph** is stored twice: by follower ("who do I follow?", for pull) and by followee
  ("who follows me?", for fan-out), each sharded by its first column.

### Scaling and failure handling

- **Celebrity threshold**: tune it with metrics (often 10,000 to 1,000,000 followers). Also
  rate-limit fan-out for viral accounts that cross the threshold suddenly.
- **Pagination**: cursor-based (`created_at, post_id` of the last item seen), never OFFSET; new
  posts arriving at the top must not shift pages.
- **Deletes and privacy changes**: removing a post id from millions of timelines is expensive;
  filter deleted or now-private posts at hydration time and clean up lazily.
- **Fan-out lag**: fan-out is asynchronous, so a follower may see a post seconds later. The
  author must see their own post immediately: add it to their feed from the write path
  (read-your-writes).
- **Losing the timeline cache** is not data loss: timelines are derived and can be rebuilt from
  posts and follows (slowly), so warm them gradually after a failure.

## Case Study 5: Real-Time Leaderboard

:::eli10 The sports day results board
At sports day, a teacher keeps a board of the top runners. Every time a race finishes, the
board is updated, and anyone can ask "what place am I in?". With ten runners you can redraw the
whole board. With ten million, you need a clever board that slots each new time into the right
place instantly.
:::

### Requirements and numbers

- A mobile game with 10 million players; scores change up to 50,000 times per second at peak.
- Show the global top 100, the player's own rank, the players just above and below them, and a
  friends-only leaderboard. Daily and weekly boards reset on schedule.
- Reads under 50 ms; ties broken by who reached the score first.
- Scores must be durable and auditable (prizes depend on them).

Memory for one board in Redis: 10 million members × roughly 100 bytes per sorted-set entry ≈ 1 GB.

### Storage choices

- **Redis (or Valkey) sorted sets** for the live boards: `ZADD` is O(log N), `ZREVRANK` gives a
  rank in O(log N), `ZREVRANGE` returns the top N. Exactly the operations a leaderboard needs
  (chapter 4).
- **PostgreSQL** (or DynamoDB) for the durable record: every score submission, validated
  server-side, with the player's best score per board. Redis is rebuilt from it if lost.
- **Analytics** (score distributions, cheating detection) from the event stream (chapter 8).

```redis
# Keep the best score only (GT: update only if greater), 10M members on this board
ZADD lb:weekly:2025-48 GT 99990 player:4242
ZREVRANGE lb:weekly:2025-48 0 99 WITHSCORES        # top 100
ZREVRANK lb:weekly:2025-48 player:4242             # 0-based rank
ZREVRANGE lb:weekly:2025-48 8 12 WITHSCORES        # around me: ranks 9..13
EXPIRE lb:weekly:2025-48 1209600                   # drop the board two weeks after reset
```

Redis orders equal scores by member name, not by time. To break ties by "first to reach it",
encode both into the score, for example `score × 2²⁰ + (2²⁰ − seconds since the week started
÷ some unit)`, staying within the 53 bits a double holds exactly.

The same queries in SQL, for the durable store and for boards small enough to serve from
PostgreSQL (an index on `(score DESC, updated_at, player_id)` makes top-N and rank counts index
scans):

```sql
CREATE TABLE scores (
  player_id  int PRIMARY KEY,
  score      int NOT NULL,
  updated_at timestamptz NOT NULL
);
-- 100,000 players with deterministic pseudo-random scores
INSERT INTO scores
SELECT g, (g * 7919) % 100000,
       '2025-11-28 12:00+00'::timestamptz + (g % 600) * interval '1 s'
FROM generate_series(1, 100000) AS g;
CREATE INDEX scores_rank ON scores (score DESC, updated_at, player_id);

-- A new high score: upsert, keep the best
INSERT INTO scores VALUES (4242, 99990, '2025-11-28 12:30+00')
ON CONFLICT (player_id) DO UPDATE
  SET score = EXCLUDED.score, updated_at = EXCLUDED.updated_at
WHERE EXCLUDED.score > scores.score;

-- Top 5 (ties broken by who got there first)
SELECT player_id, score FROM scores ORDER BY score DESC, updated_at, player_id LIMIT 5;

-- "Your rank": count the players ahead of you (an index range count)
SELECT s.player_id, s.score,
       1 + (SELECT count(*) FROM scores o
            WHERE o.score > s.score
               OR (o.score = s.score AND (o.updated_at, o.player_id)
                                       < (s.updated_at, s.player_id))) AS rank
FROM scores s WHERE player_id IN (4242, 777) ORDER BY rank;

-- "Around me": the two players above and below player 4242
WITH ranked AS (
  SELECT player_id, score,
         row_number() OVER (ORDER BY score DESC, updated_at, player_id) AS rank
  FROM scores)
SELECT r.rank, r.player_id, r.score
FROM ranked r, (SELECT rank FROM ranked WHERE player_id = 4242) AS me
WHERE r.rank BETWEEN me.rank - 2 AND me.rank + 2
ORDER BY r.rank;
```

```text
 player_id | score
-----------+-------
     82321 | 99999
     64642 | 99998
     46963 | 99997
     29284 | 99996
     11605 | 99995
(5 rows)

 player_id | score | rank
-----------+-------+-------
      4242 | 99990 |    11
       777 | 53063 | 46937
(2 rows)

 rank | player_id | score
------+-----------+-------
    9 |     40889 | 99991
   10 |     23210 | 99990
   11 |      4242 | 99990
   12 |      5531 | 99989
   13 |     87852 | 99988
(5 rows)
```

Player 4242 tied on 99,990 with player 23210 but reached it later, so it ranks 11th. Counting
46,936 rows to rank player 777 is fine occasionally, but at 10 million players and thousands of
rank requests per second it is far too slow; that is exactly the job sorted sets (a skip list
with span counts) do in O(log N).

```mermaid
flowchart LR
  G["Game servers"] -->|"validated score"| S["Score service"]
  S -->|"insert submission, upsert best"| PG["PostgreSQL: durable scores"]
  S -->|"ZADD GT"| R["Redis sorted sets per board"]
  S -->|"ScoreSubmitted event"| K["Kafka"]
  K --> A["Anti-cheat and analytics"]
  C["Players"] -->|"top 100, my rank"| API["Leaderboard API"]
  API --> R
```

### Scaling and failure handling

- **Write path order**: write PostgreSQL first, then Redis. If the Redis update fails, a repair
  job (or the next score) fixes it. If Redis loses data in a failover (asynchronous replication),
  rebuild the board from PostgreSQL in batches of `ZADD`.
- **Friends leaderboards**: fetch the friend list (a few hundred ids), then `ZMSCORE` their
  scores and sort in the app; no per-user sorted set needed.
- **Resets**: never delete-and-recreate a board under load; write each period to a new key
  (`lb:weekly:2025-49`) and let old keys expire.
- **Sharding**: one board per key; a single 10-million-member board fits one Redis node. Shard
  by board (region, season), not within a board, so rank queries stay single-node.
- **Trust**: clients never submit their own final score directly; the game server validates.

## Case Study 6: Analytics and Event Pipeline

:::eli10 Counting cars on a motorway
To know how busy a motorway is, you do not stop every car. Cameras note each car as it passes,
the notes go into a big pile, and every minute someone counts the pile by hour and by lane. If
a camera sends the same note twice, the counter must notice. If a note arrives late, it still
goes in the right hour.
:::

### Requirements and numbers

- Collect product events (views, clicks, purchases) from apps and websites.
- Dashboards with numbers at most one minute old; ad-hoc SQL for analysts over 13 months;
  raw data kept 7 years in cheap storage.
- Never double count retried events; handle events that arrive hours late (offline phones).
- Delete a user's events on request (privacy law).
- Scale: 5 billion events per day, about 1 KB each as JSON, peaks 4× the average.

```sql
SELECT round(5e9 / 86400)                AS events_s,
       round(5e9 / 86400 * 4)            AS peak_events_s,
       round(5e9 * 1024 / 1e12, 1)       AS raw_tb_day,
       round(5e9 * 1024 / 1e12 / 10, 2)  AS columnar_tb_day,     -- ~10x compression
       round(5e9 * 1024 / 1e12 / 10 * 395) AS columnar_tb_13_months;
```

```text
 events_s | peak_events_s | raw_tb_day | columnar_tb_day | columnar_tb_13_months
----------+---------------+------------+-----------------+-----------------------
    57870 |        231481 |        5.1 |            0.51 |                   202
(1 row)
```

About 58,000 events per second (231,000 at peak), 5 TB of raw JSON per day, roughly 0.5 TB per
day compressed in a column store, around 200 TB for 13 months hot. This is far beyond any OLTP
database, and exactly what Kafka plus a column store or lakehouse is for.

### Architecture

```mermaid
flowchart LR
  SDK["App and web SDKs"] -->|"batched HTTPS"| COL["Collectors, stateless"]
  COL --> K["Kafka: 7-day retention"]
  K --> FL["Stream processing: validate, dedupe, enrich"]
  FL --> CH["ClickHouse: 13 months, real-time rollups"]
  FL --> ICE["Iceberg tables on object storage: 7 years"]
  PG["PostgreSQL app DB"] -->|"Debezium CDC"| K
  ICE --> DBT["dbt models"]
  CH --> BI["Dashboards"]
  DBT --> BI
```

- **Collectors** are stateless HTTP endpoints that validate the envelope and write to Kafka.
  SDKs batch events (for example every 10 seconds or 50 events) and retry with the same event
  ids.
- **Kafka** absorbs peaks and keeps 7 days of history, so any consumer can replay after a bug.
  Partition by user or device id to keep each user's events ordered; with partitions handling
  on the order of 10 MB/s each, 231,000 × 1 KB ≈ 230 MB/s at peak needs dozens of partitions
  (plan 64–128 for headroom).
- **Stream processing** (Flink, Kafka Streams, or ClickHouse's own Kafka ingestion) validates
  against the schema registry, drops duplicates within a window, enriches with user and product
  dimensions from CDC, and writes in large batches.
- **ClickHouse** serves dashboards (materialized views maintain per-minute rollups); **Iceberg**
  on object storage keeps the long history for analysts and data science.

### Idempotent ingestion and late events

The core logic in miniature: events carry a client-generated id, the table is partitioned by
day, a retried batch inserts nothing new, and only the hours touched by a batch are recomputed,
so a late event from yesterday lands in yesterday's partition and fixes yesterday's rollup:

```sql
CREATE TABLE events (
  event_id   text        NOT NULL,          -- generated by the client: dedupe key
  event_day  date        NOT NULL,          -- partition key
  event_time timestamptz NOT NULL,
  user_id    int         NOT NULL,
  type       text        NOT NULL,
  PRIMARY KEY (event_day, event_id)         -- unique keys must include the partition key
) PARTITION BY RANGE (event_day);
CREATE TABLE events_2025_11_27 PARTITION OF events
  FOR VALUES FROM ('2025-11-27') TO ('2025-11-28');
CREATE TABLE events_2025_11_28 PARTITION OF events
  FOR VALUES FROM ('2025-11-28') TO ('2025-11-29');
CREATE TABLE events_default PARTITION OF events DEFAULT;

CREATE TABLE hourly (hour timestamptz, type text, events int, users int,
                     PRIMARY KEY (hour, type));

-- Ingest a batch idempotently, then recompute only the hours it touched
CREATE FUNCTION ingest(batch jsonb) RETURNS text LANGUAGE plpgsql AS $$
DECLARE inserted int;
BEGIN
  CREATE TEMP TABLE b ON COMMIT DROP AS
  SELECT e->>'id' AS event_id, (e->>'ts')::timestamptz AS ts,
         (e->>'user')::int AS user_id, e->>'type' AS type
  FROM jsonb_array_elements(batch) AS e;

  INSERT INTO events
  SELECT event_id, (ts AT TIME ZONE 'UTC')::date, ts, user_id, type FROM b
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS inserted = ROW_COUNT;

  INSERT INTO hourly
  SELECT date_trunc('hour', event_time), type, count(*), count(DISTINCT user_id)
  FROM events
  WHERE date_trunc('hour', event_time) IN (SELECT DISTINCT date_trunc('hour', ts) FROM b)
  GROUP BY 1, 2
  ON CONFLICT (hour, type) DO UPDATE SET events = EXCLUDED.events, users = EXCLUDED.users;
  DROP TABLE b;
  RETURN format('%s of %s events new', inserted, jsonb_array_length(batch));
END $$;

SELECT ingest('[
  {"id":"e1","ts":"2025-11-28T10:05:00Z","user":1,"type":"view"},
  {"id":"e2","ts":"2025-11-28T10:07:00Z","user":2,"type":"view"},
  {"id":"e3","ts":"2025-11-28T10:09:00Z","user":1,"type":"purchase"},
  {"id":"e4","ts":"2025-11-28T11:15:00Z","user":3,"type":"view"}]') AS batch_1;

-- The producer retries (e3, e4 again) and a phone that was offline sends yesterday's e0
SELECT ingest('[
  {"id":"e3","ts":"2025-11-28T10:09:00Z","user":1,"type":"purchase"},
  {"id":"e4","ts":"2025-11-28T11:15:00Z","user":3,"type":"view"},
  {"id":"e5","ts":"2025-11-28T10:30:00Z","user":3,"type":"view"},
  {"id":"e0","ts":"2025-11-27T23:58:00Z","user":2,"type":"view"}]') AS batch_2;

SELECT hour, type, events, users FROM hourly ORDER BY hour, type;
SELECT tableoid::regclass AS partition, count(*) FROM events GROUP BY 1 ORDER BY 1;
```

```text
      batch_1
-------------------
 4 of 4 events new
(1 row)

      batch_2
-------------------
 2 of 4 events new
(1 row)

          hour          |   type   | events | users
------------------------+----------+--------+-------
 2025-11-27 23:00:00+00 | view     |      1 |     1
 2025-11-28 10:00:00+00 | purchase |      1 |     1
 2025-11-28 10:00:00+00 | view     |      3 |     3
 2025-11-28 11:00:00+00 | view     |      1 |     1
(4 rows)

     partition     | count
-------------------+-------
 events_2025_11_27 |     1
 events_2025_11_28 |     5
(2 rows)
```

Recomputing a touched hour from raw events (instead of adding the batch's counts) is what keeps
`count(DISTINCT user_id)` correct: distinct counts cannot simply be added together. At billions
of events, ClickHouse does the same with `AggregatingMergeTree` and mergeable sketch states
(for example `uniqState` / `uniqMerge`, HyperLogLog-style approximations).

### Failure handling and trade-offs

- **Duplicates**: dedupe by event id in the stream processor (a time-windowed state store) and
  again at rest (`ReplacingMergeTree` in ClickHouse or `MERGE` in Iceberg) for stragglers.
- **Late events**: accept them for a bounded window (for example 7 days) into the right
  partition, and recompute affected rollups; beyond the window, send them to a side table.
- **Bad deploys**: Kafka's 7-day retention plus idempotent sinks means a fixed consumer can
  replay and rebuild.
- **Schema changes**: producers register schemas; incompatible changes are rejected in CI
  (data contracts, chapter 12).
- **Privacy deletion**: in column stores and Iceberg, deletes rewrite files, so batch them
  (daily), keep personal data in as few tables as possible, and use pseudonymous ids in events.
- **Backpressure**: if ClickHouse falls behind, Kafka buffers; collectors keep accepting. Alert on
  consumer lag (seconds behind), the single most important metric of the pipeline.

| Decision | Chosen | Alternative | Why |
|---|---|---|---|
| Buffer | Kafka | Direct writes to the warehouse | Absorbs peaks, enables replay |
| Real-time store | ClickHouse | Druid, Pinot, BigQuery streaming | Sub-second SQL on fresh data; team preference decides among peers |
| Long-term store | Iceberg on object storage | Keep everything in ClickHouse | Cheaper storage; any engine can read it |
| Dedupe | Client event ids + idempotent sinks | Trust exactly-once | Exactly-once does not cover SDK retries |

## The Expert Checklist

Use this list to review any data design, your own or someone else's. If a box cannot be ticked,
the design either needs work or needs a written reason.

**Requirements and numbers**

- [ ] The top read and write paths are listed with expected rates, peak factor and growth.
- [ ] Data size, retention and the working set are estimated; hot data fits where it must.
- [ ] Invariants are explicit ("never oversell", "never lose a confirmed payment").

**Data model**

- [ ] Every entity has a clear owner (one service, one source of truth).
- [ ] Keys are chosen for access patterns; every frequent query has a supporting index or key.
- [ ] Invariants are enforced by the database (unique, check, foreign key, exclusion
      constraints, conditional updates), not only by application code.
- [ ] Ids are generated without a bottleneck and are safe to expose (not enumerable when it
      matters).

**Consistency and correctness**

- [ ] Each operation's required guarantee is stated (strong, read-your-writes, eventual).
- [ ] Every retryable operation is idempotent (idempotency keys, unique constraints, upserts).
- [ ] No dual writes: events are published via an outbox or CDC.
- [ ] Concurrency is handled: row locks, optimistic versions, or serializable isolation with
      retries.

**Scale and performance**

- [ ] The first bottleneck at 10× load is known, with the plan for it.
- [ ] Caches have TTLs, an invalidation strategy and stampede protection; the database survives
      a cold cache.
- [ ] Hot keys and hot partitions have been considered (celebrities, flash sales, viral links).
- [ ] Fan-out queries are off the critical path; pagination is keyset-based.

**Failure and recovery**

- [ ] What happens when each dependency is slow or down is written down (timeouts, fallbacks,
      circuit breakers).
- [ ] Replication mode matches the data-loss tolerance (RPO); failover is tested (RTO).
- [ ] Backups are automated, restores are rehearsed, and point-in-time recovery works.
- [ ] Derived stores (caches, search, analytics) can be rebuilt from the source of truth.

**Operations, security and cost**

- [ ] Key metrics and alerts exist: latency percentiles, error rates, replication lag, consumer
      lag, disk, connections.
- [ ] Least-privilege credentials, encryption in transit and at rest, personal data minimised
      and deletable.
- [ ] Schema changes follow expand and contract; migrations are reviewed and tested in CI.
- [ ] Monthly cost is estimated, including transfer, storage growth and replicas.
- [ ] The decision record lists alternatives, trade-offs and a revisit trigger.

## Practice

:::question Q1. A system receives 864 million requests per day. What is the average rate, and what peak would you plan for?
**Answer:** 864,000,000 ÷ 86,400 = 10,000 requests per second on average. For consumer traffic,
plan for a peak of roughly 3–10× that (30,000–100,000 per second), depending on how spiky the
product is.
:::

:::question Q2. Why should a URL shortener not increment a click counter in the links table on every redirect?
**Answer:** It turns a read-only, cacheable path into a write on every request, creates hot rows
for popular links (lock contention), defeats caching, and bloats the table with dead tuples.
Emitting click events to a queue and aggregating them in an analytics store keeps redirects
fast.
:::

:::question Q3. In the chat design, what makes a retried message send harmless?
**Answer:** The client generates a `client_msg_id` once per message, and the table has a unique
constraint on `(conversation_id, client_msg_id)`. A retry hits the constraint (`ON CONFLICT DO
NOTHING`) and the server returns the original sequence number instead of storing a duplicate.
:::

:::question Q4. What does this query return, given that Phone Lite (product 4) has 0 in stock?
```sql
UPDATE products SET stock = stock - 1
WHERE id = 4 AND stock >= 1
RETURNING id, stock;
```

**Answer:** No rows, because the condition `stock >= 1` is false. The update does nothing, and
the application treats "0 rows updated" as "sold out":

```text
 id | stock
----+-------
(0 rows)
```
:::

:::question Q5. Why do social feeds use a hybrid of fan-out on write and fan-out on read?
**Answer:** Pushing to followers' timelines makes reads fast but is enormously expensive for
accounts with millions of followers; pulling avoids that cost but makes reads slow for users who
follow many accounts. Pushing normal accounts and pulling celebrity posts at read time gets fast
reads at bounded write cost.
:::

:::question Q6. Why is the Redis leaderboard not the source of truth for scores?
**Answer:** Redis replication is asynchronous and memory-bound, so a failover can lose recent
updates, and prizes require an auditable record. Scores are written durably to PostgreSQL (or
another durable store) first; the sorted sets are a fast, rebuildable view.
:::

:::question Q7. In the event pipeline, why are hourly distinct-user counts recomputed instead of incremented?
**Answer:** Distinct counts are not additive: a user counted in batch 1 may appear again in batch
2. Recomputing the touched hours from the deduplicated raw events (or merging mergeable sketch
states) keeps them correct when batches are retried or events arrive late.
:::

:::question Q8. What is the purpose of Kafka's retention period in the analytics pipeline?
**Answer:** It lets any consumer replay recent history: after a bug fix, a new consumer, or a
downstream outage, data can be reprocessed from Kafka. Combined with idempotent sinks, replays do
not create duplicates.
:::

:::exercise Concert seat booking without double booking
A ticketing site sells reserved seats. When a user selects seats, they are held for 10 minutes
while the user pays. Two users must never hold or buy the same seat, a hold must be all or
nothing (two adjacent seats, or none), and expired holds must not block other buyers. Design the
tables and the hold function, and demonstrate the conflicts.

**Solution**

```sql
CREATE TABLE seats (
  event_id int, seat text, price numeric(8,2),
  PRIMARY KEY (event_id, seat));
CREATE TABLE seat_holds (
  event_id int, seat text, holder text NOT NULL, expires_at timestamptz NOT NULL,
  PRIMARY KEY (event_id, seat),                    -- one hold per seat
  FOREIGN KEY (event_id, seat) REFERENCES seats);
INSERT INTO seats
SELECT 1, r || n, 80 FROM unnest(ARRAY['A','B']) r, generate_series(1, 4) n;

-- Hold seats atomically: all requested seats or none
CREATE FUNCTION hold(ev int, wanted text[], who text, now_ts timestamptz) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM seat_holds
  WHERE event_id = ev AND seat = ANY (wanted) AND expires_at < now_ts;
  INSERT INTO seat_holds
  SELECT ev, s, who, now_ts + interval '10 minutes' FROM unnest(wanted) AS s;
  RETURN who || ' holds ' || array_to_string(wanted, ',');
EXCEPTION WHEN unique_violation THEN
  RETURN who || ' failed: a seat is taken, nothing held';
END $$;

SELECT hold(1, ARRAY['A1','A2'], 'asha', '2025-12-01 19:00+00') AS r1;
SELECT hold(1, ARRAY['A2','A3'], 'ben',  '2025-12-01 19:01+00') AS r2;
SELECT hold(1, ARRAY['A3','A4'], 'ben',  '2025-12-01 19:02+00') AS r3;
SELECT hold(1, ARRAY['A1','A2'], 'chen', '2025-12-01 19:15+00') AS r4;  -- asha's expired
SELECT seat, holder FROM seat_holds ORDER BY seat;
```

```text
        r1
------------------
 asha holds A1,A2
(1 row)

                    r2
-------------------------------------------
 ben failed: a seat is taken, nothing held
(1 row)

       r3
-----------------
 ben holds A3,A4
(1 row)

        r4
------------------
 chen holds A1,A2
(1 row)

 seat | holder
------+--------
 A1   | chen
 A2   | chen
 A3   | ben
 A4   | ben
(4 rows)
```

The primary key on `(event_id, seat)` makes double holds impossible even under concurrency: two
transactions inserting the same seat cannot both commit. The `EXCEPTION` block rolls back the
whole insert, so Ben's failed request held neither A2 nor A3. Expired holds are cleared lazily
by the next request for those seats (and by a periodic sweeper). Payment converts holds into
tickets in one transaction; at very high demand (a stadium on-sale), add a waiting room in front.
:::

:::exercise A like counter for viral posts
A post can receive 20,000 likes per second when it goes viral. Updating a single counter row
that fast causes lock contention. Design a counter that spreads writes, keeps an exact total,
and stays cheap to read. Show it with 5,001 likes.

**Solution**

```sql
-- One logical counter stored as 8 rows ("slots") so writers rarely touch the same row
CREATE TABLE like_slots (
  post_id int, slot int, n bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (post_id, slot));
INSERT INTO like_slots SELECT 1, s, 0 FROM generate_series(0, 7) AS s;

-- Each like updates a slot chosen by the liker (any spread works)
UPDATE like_slots SET n = n + 1
WHERE post_id = 1 AND slot = 1001 % 8;
UPDATE like_slots l SET n = n + likes.cnt
FROM (SELECT u % 8 AS slot, count(*) AS cnt
      FROM generate_series(2000, 6999) AS u GROUP BY 1) AS likes
WHERE l.post_id = 1 AND l.slot = likes.slot;

SELECT sum(n) AS likes, min(n) AS min_slot, max(n) AS max_slot
FROM like_slots WHERE post_id = 1;
```

```text
 likes | min_slot | max_slot
-------+----------+----------
  5001 |      625 |      626
(1 row)
```

Eight slots allow roughly eight times the write rate before contention; reading sums eight rows
from one index range. A separate `likes (post_id, user_id)` table with a primary key prevents a
user from liking twice. At extreme scale, buffer likes in Redis (`INCR` per post) and flush to
the database every second, accepting that the displayed count can lag slightly.
:::

:::exercise Design a notification system
A product sends notifications (in-app, push, email) for events such as "your order shipped" and
"someone replied to you": 100 million notifications per day, user preferences per channel, quiet
hours, no duplicates, in-app inbox kept 90 days. Work through the method: numbers, data model,
stores, paths, failures and trade-offs.

**Solution**

- **Numbers**: 100 M/day ≈ 1,160 per second average, perhaps 10,000 per second during campaigns.
  Inbox: 100 M × 90 days × ~300 B ≈ 2.7 TB.
- **Data model**: `notifications (user_id, created_at, notification_id, type, payload, read_at)`
  partitioned by day (90-day retention = drop partitions) with key `(user_id, created_at DESC)`
  for the inbox; `preferences (user_id, channel, type, enabled)`; `deliveries (notification_id,
  channel, status, attempts)` with a unique key per notification and channel.
- **Stores**: PostgreSQL partitioned tables (or Cassandra keyed by `user_id` at larger scale) for
  the inbox; Kafka for the pipeline; Redis for rate limits and deduplication windows.
- **Write path**: producing services publish events through their outbox → a notification service
  applies preferences and quiet hours → writes the inbox row and a delivery per channel → channel
  workers call push and email providers with the `notification_id` as the idempotency key.
- **Failures**: provider timeouts retry with backoff; the unique delivery key prevents duplicate
  sends after retries; a dead-letter topic collects permanent failures; campaign spikes queue in
  Kafka instead of overloading providers.
- **Trade-offs**: at-least-once delivery with idempotency instead of exactly-once; eventual
  appearance in the inbox (seconds) instead of synchronous writes from every service.
:::

:::remember
- Follow the same method every time: requirements, numbers, data model, stores, write and read
  paths, scaling, failures, trade-offs.
- Numbers decide designs: convert per-day volumes to per-second rates with peaks, and estimate
  storage and memory before choosing technology.
- Let the database enforce invariants: unique keys against duplicates, conditional updates and
  CHECK constraints against overselling, primary keys against double booking.
- Make every retryable operation idempotent with client-generated ids.
- Separate the source of truth from derived, rebuildable views: caches, timelines, leaderboards,
  search indexes and analytics stores.
- Hot keys are the usual first bottleneck: flash-sale rows, celebrity fan-out, viral counters.
  Split, gate, queue or cache them.
- Review every design with the expert checklist, and write down what you gave up.
:::
