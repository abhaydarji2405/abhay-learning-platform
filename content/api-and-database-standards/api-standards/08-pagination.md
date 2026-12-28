# Pagination

:::goals
- Explain why every list needs a limit
- Compare offset and cursor pagination with real queries
- Build a safe cursor
- Decide about total numbers
:::

## Never everything at once

:::eli10 A book has pages
Nobody prints a book on a single sheet that is 200 metres long. You read page by page and put a bookmark in. Offset says: "Open page 57." Cursor says: "Go on after the bookmark."
:::

`GET /orders` works well with 20 orders. With 20 million, it brings down server and phone. So **every** list has a limit from the first day. Adding one later breaks the clients that expect everything.

```http
GET /v1/orders?limit=20
```

Rules for `limit`: a default (20), a maximum (100), and for more than the maximum either 422 or silently the maximum. Write down which.

## Way 1: offset

"Skip 40, give me 20."

```sql
SELECT id, status, ordered_at::date
FROM orders
ORDER BY id
LIMIT 3 OFFSET 6;
```

```text
 id |  status   | ordered_at
----+-----------+------------
  7 | delivered | 2025-03-01
  8 | delivered | 2025-03-09
  9 | delivered | 2025-03-18
(3 rows)
```

Easy, and you can jump to any page. But it has two problems.

**Problem 1: slow at the back.** The database has to read all skipped rows and throw them away:

```sql
-- db: empty
CREATE TABLE posts (id int PRIMARY KEY, title text);
INSERT INTO posts SELECT n, 'post ' || n FROM generate_series(1, 200000) n;
ANALYZE posts;

EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
SELECT * FROM posts ORDER BY id LIMIT 20 OFFSET 100000;

EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
SELECT * FROM posts WHERE id > 100000 ORDER BY id LIMIT 20;
```

```text
                                 QUERY PLAN
----------------------------------------------------------------------------
 Limit (actual rows=20.00 loops=1)
   ->  Index Scan using posts_pkey on posts (actual rows=100020.00 loops=1)
         Index Searches: 1
(3 rows)

                               QUERY PLAN
------------------------------------------------------------------------
 Limit (actual rows=20.00 loops=1)
   ->  Index Scan using posts_pkey on posts (actual rows=20.00 loops=1)
         Index Cond: (id > 100000)
         Index Searches: 1
(4 rows)
```

Look at the `rows` of the index scan: 100,020 against 20.

**Problem 2: rows jump.** While you read page 1, a new order appears at the top. Everything moves down by one, and page 2 shows the last order of page 1 again. If one is deleted, you miss one.

## Way 2: cursor

"Give me 20 after this one." The bookmark contains the sort values of the last row:

```mermaid
sequenceDiagram
  participant C as Client
  participant A as API
  C->>A: GET /orders?limit=2
  A-->>C: items 9 and 8, next_cursor = after 8
  Note over A: meanwhile, order 10 appears
  C->>A: GET /orders?limit=2&cursor=after 8
  A-->>C: items 7 and 6: nothing twice, nothing missing
```

If you sort by a column that can have equal values, you need a second one that is unique, usually the ID:

```sql
SELECT id, ordered_at::date AS day
FROM orders
WHERE (ordered_at, id) < (SELECT ordered_at, id FROM orders WHERE id = 8)
ORDER BY ordered_at DESC, id DESC
LIMIT 3;
```

```text
 id |    day
----+------------
  7 | 2025-03-01
  6 | 2025-02-14
  5 | 2025-02-10
(3 rows)
```

The comparison `(a, b) < (x, y)` compares the pairs like words in a dictionary: first `a`, and if equal, `b`. With an index on `(ordered_at, id)`, each page is equally fast, also the last one.

## A cursor is a closed letter

The client should not look into it or build one. So encode it, and sign it if you want to be sure:

```js
import { createHmac, timingSafeEqual } from "node:crypto";

const KEY = "only-the-server-knows";
const sign = (text) => createHmac("sha256", KEY).update(text).digest("base64url").slice(0, 16);

const encode = (data) => {
  const text = Buffer.from(JSON.stringify(data)).toString("base64url");
  return `${text}.${sign(text)}`;
};
const decode = (cursor) => {
  const [text, mac = ""] = cursor.split(".");
  const good = sign(text);
  if (mac.length !== good.length || !timingSafeEqual(Buffer.from(mac), Buffer.from(good))) throw new Error("invalid cursor");
  return JSON.parse(Buffer.from(text, "base64url").toString());
};

const cursor = encode({ t: "2026-03-01T10:00:00Z", id: 8 });
console.log(cursor);
console.log(decode(cursor));
try { decode("abc.123"); } catch (e) { console.log(e.message, "-> 400"); }
```

```text
eyJ0IjoiMjAyNi0wMy0wMVQxMDowMDowMFoiLCJpZCI6OH0.YSprfXFed8H9iXiO
{ t: '2026-03-01T10:00:00Z', id: 8 }
invalid cursor -> 400
```

Because it is closed, you can change its inside at any time. Put filter and sorting into it, or check that they are the same as before; otherwise the bookmark belongs to another book.

## The answer

```json
{
  "items": [ … ],
  "next_cursor": "eyJ0Ijoi…",
  "has_more": true
}
```

How does the server know whether there is more? It asks for **limit + 1** rows. If the additional one comes, there is a next page; it is not sent.

```js
function page(rows, limit, makeCursor) {
  const items = rows.slice(0, limit);
  const more = rows.length > limit;
  return { items, has_more: more, next_cursor: more ? makeCursor(items.at(-1)) : null };
}
console.log(page([9, 8, 7], 2, (r) => `after-${r}`), page([1], 2, (r) => `after-${r}`));
```

```text
{ items: [ 9, 8 ], has_more: true, next_cursor: 'after-8' } { items: [ 1 ], has_more: false, next_cursor: null }
```

Some APIs send the address in the header instead: `Link: <https://…?cursor=…>; rel="next"` (RFC 8288). GitHub does so. The client only follows the link and builds nothing.

## The total number

"1–20 of 3,417,902" sounds harmless, but the database has to count all rows, on each page. Possibilities:

- leave it out: `has_more` is enough for "Load more"
- only on request: `?include_total=true`
- up to a limit: "more than 1,000"
- estimated from the statistics of the database

```sql
SELECT count(*) AS shown FROM (SELECT 1 FROM orders LIMIT 6) t;      -- 6 means "more than 5"
```

```text
 shown
-------
     6
(1 row)
```

## Which one do I take?

| | Offset | Cursor |
|---|---|---|
| Jump to page 57 | yes | no |
| Fast at the back | no | yes |
| Stable with new data | no | yes |
| Effort | small | medium |
| Good for | admin tables, small lists | public APIs, feeds, exports |

Keep to **one** form in the whole API. For something new, take the cursor.

## Practice

:::question Q1. Why does every list need a limit from the start?
**Answer:** Lists grow. Without a limit, answers become slow and huge, and adding one later breaks clients that expect everything.
:::

:::question Q2. Why is a big offset slow?
**Answer:** The database reads all skipped rows and throws them away. With OFFSET 100000 it reads 100,000 rows for nothing.
:::

:::question Q3. Why does the cursor need the ID in addition to the time?
**Answer:** Several rows can have the same time. Without a unique second value, rows would be skipped or repeated at the page border.
:::

:::question Q4. How does the server find out whether there is a next page?
**Answer:** It loads one row more than asked for. If it exists, `has_more` is true.
:::

:::question Q5. Why should a cursor be opaque?
**Answer:** Then clients do not depend on its content, and the server can change the sorting or format without breaking anybody.
:::

:::exercise Walk through all pages
Write a client loop that collects all items with `next_cursor`. Protect it against running for ever.

**Solution**

```js
const data = [1, 2, 3, 4, 5];
const fakeApi = async (cursor) => {
  const start = cursor ? Number(cursor) : 0;
  const end = start + 2;
  return { items: data.slice(start, end), next_cursor: end < data.length ? String(end) : null };
};

async function* all(fetchPage, maxPages = 1000) {
  let cursor = null;
  for (let n = 0; n < maxPages; n++) {
    const p = await fetchPage(cursor);
    yield* p.items;
    if (!p.next_cursor) return;
    if (p.next_cursor === cursor) throw new Error("cursor does not move");
    cursor = p.next_cursor;
  }
  throw new Error("too many pages");
}

const result = [];
for await (const item of all(fakeApi)) result.push(item);
console.log(result);
```

```text
[ 1, 2, 3, 4, 5 ]
```

The generator loads a page only when it is needed.
:::

:::exercise Sort by price
Products are to be sorted by price from low to high, with cursor. Write the query for the page after the product with price 12.50 and ID 9.

**Solution**

```sql
SELECT id, name, price
FROM products
WHERE (price, id) > (12.50, 9)
ORDER BY price, id
LIMIT 4;
```

```text
 id |       name        | price
----+-------------------+-------
  5 | USB-C Cable       | 12.99
 14 | Stars Over Lisbon | 15.50
 13 | The Silent Harbor | 18.99
  6 | Wireless Mouse    | 24.50
(4 rows)
```

For mixed directions (price up, date down), the pair comparison does not work. Then write it out: `price > :p OR (price = :p AND added_on < :d)`.
:::

:::remember
- Every list has a limit with a maximum, from day one.
- Offset: easy, but slow at the back and unstable.
- Cursor: go on after the last row, with a unique second column.
- Load limit + 1 rows to know whether there is more.
- Send total numbers only if somebody really needs them.
:::
