# Idempotency and Concurrency

:::goals
- Prevent double orders and payments
- Build idempotency keys correctly
- Protect changes against overwriting (lost updates)
- Handle many changes in one request
:::

## Did it work?

:::eli10 The letter without an answer
You send a letter: "Please send me a cake." No answer comes. Was your letter lost? Or the answer? If you write again, you may get two cakes. But if you write "Order number 55: one cake", the baker sees: "I have already baked number 55", and sends you only the confirmation again.
:::

```mermaid
sequenceDiagram
  participant C as Client
  participant S as Server
  C->>S: POST /orders, Idempotency-Key: 55
  S->>S: order created, result stored under 55
  S--xC: connection breaks
  C->>S: POST /orders, Idempotency-Key: 55
  S-->>C: the stored answer: 201, order 118
```

The client creates a random key (UUID) for each **intention** and uses the same one for all repeats. For a new order, it uses a new key.

## The rules

1. The client sends `Idempotency-Key: <uuid>` with POST calls that cost money or create something.
2. The server stores: key + customer, a fingerprint of the body, and the answer.
3. Same key, same body → the stored answer.
4. Same key, **other** body → 422: a mistake in the client.
5. Same key, first one **still running** → 409.
6. Keys expire, for example after 24 hours.

The most important part: the key is stored in the **same transaction** as the order, and a `UNIQUE` rule decides when two come at the same moment.

```sql
-- db: empty
CREATE TABLE idempotency_keys (
  customer_id int, key uuid, body_hash text NOT NULL, response jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (customer_id, key)
);
CREATE TABLE orders (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, customer_id int, total int);

-- first request
BEGIN;
INSERT INTO idempotency_keys (customer_id, key, body_hash)
VALUES (3, '0192f0c4-0000-7000-8000-000000000055', 'abc') ON CONFLICT DO NOTHING;
WITH o AS (INSERT INTO orders (customer_id, total) VALUES (3, 1450) RETURNING id)
UPDATE idempotency_keys SET response = jsonb_build_object('status', 201, 'id', (SELECT id FROM o));
COMMIT;

-- the repeat: the insert does nothing, so send the stored answer
INSERT INTO idempotency_keys (customer_id, key, body_hash)
VALUES (3, '0192f0c4-0000-7000-8000-000000000055', 'abc') ON CONFLICT DO NOTHING
RETURNING key;
SELECT response FROM idempotency_keys;
SELECT count(*) AS orders FROM orders;
```

```text
 key
-----
(0 rows)

         response
--------------------------
 {"id": 1, "status": 201}
(1 row)

 orders
--------
      1
(1 row)
```

Which answers do you store? Successful ones and final errors (4xx). Do **not** store a 503: the client should be able to try again.

## Without a key

Often you get idempotency for free with a good design:

- `PUT /me/favorites/7`: a state instead of an action
- the client creates the ID: `PUT /orders/<uuid>`
- a natural unique rule: one invoice for each order, `UNIQUE (order_id)`

## Lost updates

:::eli10 Two painters, one picture
Ana and Bo take a copy of the same picture home. Ana paints a sun, Bo paints a tree. Ana hangs hers up. Then Bo hangs his up on top of it. The sun has disappeared, and nobody has noticed it.
:::

```mermaid
sequenceDiagram
  participant A as Ana
  participant S as Server
  participant B as Bo
  A->>S: GET article, version 5
  B->>S: GET article, version 5
  A->>S: PUT with a new title
  B->>S: PUT with a new text and the OLD title
  Note over S: Ana's title is lost
```

The solution is a version number that travels along as an **ETag**:

```js
const article = { version: 5, title: "Tea", text: "Hot." };

function handle({ method, ifMatch, body }) {
  const etag = `"${article.version}"`;
  if (method === "GET") return { status: 200, etag, body: { ...article } };
  if (!ifMatch) return { status: 428, detail: "please send If-Match" };
  if (ifMatch !== etag) return { status: 412, detail: "somebody changed it, load it again" };
  Object.assign(article, body, { version: article.version + 1 });
  return { status: 200, etag: `"${article.version}"` };
}

const ana = handle({ method: "GET" }), bo = handle({ method: "GET" });
console.log("ana", handle({ method: "PATCH", ifMatch: ana.etag, body: { title: "Green tea" } }));
console.log("bo ", handle({ method: "PATCH", ifMatch: bo.etag, body: { text: "Cold." } }));
console.log(article);
```

```text
ana { status: 200, etag: '"6"' }
bo  { status: 412, detail: 'somebody changed it, load it again' }
{ version: 6, title: 'Green tea', text: 'Hot.' }
```

In the database, the check and the change must be **one** step, otherwise there is a gap between them:

```sql
-- db: empty
CREATE TABLE articles (id int PRIMARY KEY, title text, version int NOT NULL DEFAULT 1);
INSERT INTO articles VALUES (1, 'Tea', 5);

UPDATE articles SET title = 'Green tea', version = version + 1 WHERE id = 1 AND version = 5 RETURNING version;
UPDATE articles SET title = 'Cold tea',  version = version + 1 WHERE id = 1 AND version = 5 RETURNING version;
```

```text
 version
---------
       6
(1 row)

 version
---------
(0 rows)
```

No row for the second one: 412. This is called **optimistic locking**: we assume that nothing happens and check at the end. The opposite, **pessimistic locking** ("nobody may touch this until I am finished"), blocks others and fits badly to HTTP, because the client may never come back.

## Changes instead of values

For counters, do not send the result but the change, and let the database calculate:

```sql
UPDATE products SET stock = stock - 2 WHERE id = 1 AND stock >= 2 RETURNING id, stock >= 0 AS ok;
```

```text
 id | ok
----+----
  1 | t
(1 row)
```

No read before, no gap, never below zero.

## Several things in one request

```http
POST /v1/products/batch
{ "items": [ {"name": "A"}, {"name": ""}, {"name": "C"} ] }
```

Two possibilities; write down which one:

| | All or nothing | Each one for itself |
|---|---|---|
| Answer | 200 or 422 | 207 with a result for each |
| Easy for the client | very | has to look at each result |
| Fits | things that belong together | imports |

```json
{ "results": [
  { "index": 0, "status": 201, "id": "prd_1" },
  { "index": 1, "status": 422, "code": "name_missing" },
  { "index": 2, "status": 201, "id": "prd_2" } ] }
```

Always with a maximum (for example 100 items).

## Practice

:::question Q1. When does the client create a new idempotency key?
**Answer:** For each new intention, for example each click on "Buy" of a new cart. For repeats after an error, it uses the same key.
:::

:::question Q2. Same key but another body. What does the server do?
**Answer:** It refuses with 422. Otherwise it would return the answer to another question.
:::

:::question Q3. What is a lost update?
**Answer:** Two people read the same state and both write. The second one overwrites the change of the first one without noticing it.
:::

:::question Q4. What do If-Match and 412 mean?
**Answer:** The client says: "Change it only if it still has this version." If not, the server answers 412, and the client must load it again.
:::

:::question Q5. Why must the key be stored in the same transaction as the order?
**Answer:** Otherwise a crash between the two could leave an order without a key (the repeat creates a second one) or a key without an order.
:::

:::exercise Find the mistake
```js norun
app.post("/pay", async (req, res) => {
  if (await redis.get(req.key)) return res.json({ ok: true });
  await chargeCard(req.body);
  await redis.set(req.key, "1");
  res.json({ ok: true });
});
```

**Solution**

Two requests at the same time both see "not there" and both charge. And if the server stops after `chargeCard`, the key is missing, and the repeat charges again. Better: first write the key with a unique rule (`INSERT … ON CONFLICT DO NOTHING`), pass the same key on to the payment service, store the result, and return it for repeats.
:::

:::exercise What does the user see?
In a text editor for a team, 412 comes back. What could the interface do?

**Solution**

Never throw the text away. Load the new version, show the differences, and let the user decide: take over mine, keep theirs, or put them together. If the changes concern different fields, the app can join them itself. For real work at the same time in one text, there are special methods (CRDT, operational transformation).
:::

:::remember
- An unclear result is normal in a network. Prepare for repeats.
- Idempotency key: one per intention, unique, in the same transaction, with the stored answer.
- ETag and `If-Match` prevent lost updates; the check is in the `WHERE`.
- Let the database calculate counters.
- Batches: a maximum, and a clear rule for partial errors.
:::
