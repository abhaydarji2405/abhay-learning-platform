# MongoDB and Document Modeling

:::goals
- Describe documents, collections, BSON types and the `_id` field, and map them to SQL terms
- Create, read, update and delete documents in mongosh with query and update operators
- Reproduce the same document queries in PostgreSQL with `jsonb` so you can practise anywhere
- Choose between embedding and referencing for one-to-few, one-to-many and one-to-squillions
- Apply the subset, extended reference, bucket, computed and outlier patterns
- Add `$jsonSchema` validation so documents stay clean
- Decide when MongoDB is a good fit and when a relational database is the better choice
:::

## What MongoDB Is

:::eli10 A binder of index cards
A relational table is like a spreadsheet: every row has exactly the same columns. MongoDB is like
a binder of index cards. Each card describes one thing (a customer, an order), and you write on it
whatever that thing needs, including little lists and boxes inside it. Cards about the same kind
of thing go in the same binder. You can still find cards fast, because the binder has tabs
(indexes).
:::

MongoDB is the most widely used **document database**. It stores data as JSON-like documents,
groups them into collections, and lets you query by any field, including fields nested inside
objects and arrays. It runs as a single server, a replica set (one primary plus copies), or a
sharded cluster (Chapter 3). You can run it yourself (Community or Enterprise edition) or use
the managed MongoDB Atlas service.

This chapter targets **MongoDB 8** and the **mongosh** shell (mongosh 2.x). MongoDB 8.0 (2024)
focused on performance and added features such as a cross-collection `bulkWrite` command; 8.x
releases continue from there. Everything in this chapter also works on MongoDB 6 and 7.

To follow along locally:

```bash
docker run -d --name mongo -p 27017:27017 mongo:8
docker exec -it mongo mongosh          # opens the shell on the "test" database
```

Inside mongosh, `use shop` switches to (and lazily creates) a database called `shop`. There is
no `CREATE TABLE`: a collection is created the first time you insert into it.

### The vocabulary, mapped to SQL

| SQL | MongoDB | Notes |
|---|---|---|
| Database | Database | Same idea |
| Table | Collection | No fixed columns (unless you add validation) |
| Row | Document | A BSON object, up to 16 MB |
| Column | Field | Can hold objects and arrays |
| Primary key | `_id` | Every document has one; unique per collection |
| Index | Index | B-tree based; also multikey, text, geo, TTL |
| JOIN | `$lookup` or embedding | Embedding is the normal way |
| Foreign key | A stored id, by convention | **Not enforced** by the database |
| `GROUP BY` | Aggregation pipeline `$group` | Chapter 3 |

### BSON: JSON with more types

MongoDB stores **BSON** (Binary JSON). It looks like JSON in the shell but has extra types that
JSON lacks:

| BSON type | Shell syntax | Why it matters |
|---|---|---|
| ObjectId | `ObjectId('6751c0...')` | Default `_id`: 12 bytes, roughly time-ordered |
| Date | `ISODate('2025-01-05T10:15:00Z')` | A real timestamp (milliseconds, UTC), not a string |
| Int32 / Int64 (Long) | `NumberInt(5)`, `NumberLong(5)` | Exact integers |
| Double | `5.5` | Default number type in the shell |
| Decimal128 | `NumberDecimal('19.99')` | Exact decimals: use for money |
| Binary, UUID | `UUID('...')` | Raw bytes, UUIDs |

:::warning Money as a double is a bug
In mongosh, `price: 19.99` is a binary floating-point double, the same trap as `real` in
PostgreSQL (Volume 1, Chapter 6). Use `NumberDecimal('19.99')`, or store integer cents
(`priceCents: 1999`). From Node.js, JavaScript numbers are doubles too, so use the driver's
`Decimal128` type for money.
:::

### The `_id` field and ObjectId

Every document must have a unique `_id`. If you do not supply one, the driver generates an
**ObjectId**: 12 bytes made of a 4-byte timestamp (seconds), a 5-byte random value per process,
and a 3-byte counter. Because the timestamp comes first, ObjectIds created later usually sort
later, which keeps the `_id` index append-friendly (the same idea as UUID v7 in Volume 2,
Chapter 7). You can read the creation time back:

```mongosh
ObjectId('6751c0a1e4b0a1b2c3d4e5f6').getTimestamp()
```

```text
ISODate('2024-12-05T15:02:57.000Z')
```

You can use any unique value as `_id`: a number, a string such as an email, or a compound object.
A natural `_id` saves an index when you always look documents up by that value.

## CRUD with mongosh

:::eli10 The four things you do with cards
You add new cards (create), look through cards (read), cross out and rewrite parts of a card
(update), and throw cards away (delete). MongoDB has commands for each, and they all take a
"filter": a description of which cards you mean.
:::

### Create: insertOne and insertMany

```mongosh
use shop

db.products.insertOne({
  _id: 7,
  name: "Mechanical Keyboard",
  category: "Accessories",
  price: NumberDecimal("89.00"),
  stock: 40,
  tags: ["keyboard", "usb-c"],
  specs: { layout: "ANSI", switches: "brown" }
})
```

```text
{ acknowledged: true, insertedId: 7 }
```

```mongosh
db.products.insertMany([
  { _id: 1, name: "Laptop Pro 14", category: "Laptops", price: NumberDecimal("1499.00"),
    stock: 15, tags: ["laptop", "pro"] },
  { _id: 3, name: "Phone X", category: "Phones", price: NumberDecimal("799.00"),
    stock: 30, tags: ["phone", "5g"] },
  { _id: 5, name: "USB-C Cable", category: "Accessories", price: NumberDecimal("12.99"),
    stock: 300, tags: ["usb-c", "cable"] },
  { _id: 13, name: "The Silent Harbor", category: "Fiction", price: NumberDecimal("18.99"),
    stock: 0, tags: ["book"] }
])
```

```text
{ acknowledged: true, insertedIds: { '0': 1, '1': 3, '2': 5, '3': 13 } }
```

`insertMany` is **ordered** by default: it stops at the first error (for example a duplicate
`_id`) and keeps the documents inserted before it. Pass `{ ordered: false }` to continue past
errors. Unlike a PostgreSQL multi-row `INSERT`, the documents already written are **not rolled
back** unless you use a transaction (Chapter 3).

### Read: find, filters and projections

`find(filter, projection)` returns a cursor; mongosh prints the first 20 documents.

```mongosh
// Everything in Accessories, only name and price, cheapest first
db.products.find(
  { category: "Accessories" },
  { _id: 0, name: 1, price: 1 }
).sort({ price: 1 })
```

```text
[
  { name: 'USB-C Cable', price: Decimal128('12.99') },
  { name: 'Mechanical Keyboard', price: Decimal128('89.00') }
]
```

A filter is a document. Plain `{ field: value }` means equality. Query operators start with `$`:

| Operator | Meaning | Example |
|---|---|---|
| `$eq`, `$ne` | Equal, not equal | `{ stock: { $ne: 0 } }` |
| `$gt`, `$gte`, `$lt`, `$lte` | Comparisons | `{ price: { $gte: 100 } }` |
| `$in`, `$nin` | In / not in a list | `{ category: { $in: ["Phones", "Laptops"] } }` |
| `$exists` | Field present or absent | `{ discontinuedAt: { $exists: false } }` |
| `$type` | BSON type check | `{ price: { $type: "decimal" } }` |
| `$and`, `$or`, `$nor`, `$not` | Logic | `{ $or: [{ stock: 0 }, { price: { $lt: 20 } }] }` |
| `$all`, `$size`, `$elemMatch` | Arrays | `{ tags: { $all: ["usb-c", "cable"] } }` |
| `$regex` | Pattern | `{ name: { $regex: "^Phone" } }` |

Several fields in one filter are combined with AND. Nested fields use **dot notation** in quotes:

```mongosh
db.products.find({ "specs.switches": "brown", price: { $lt: 100 } }, { name: 1 })
```

```text
[ { _id: 7, name: 'Mechanical Keyboard' } ]
```

Arrays are searched automatically. `{ tags: "usb-c" }` matches any document whose `tags` array
**contains** `"usb-c"`:

```mongosh
db.products.find({ tags: "usb-c" }, { name: 1 }).sort({ _id: 1 })
```

```text
[ { _id: 5, name: 'USB-C Cable' }, { _id: 7, name: 'Mechanical Keyboard' } ]
```

Other read helpers: `findOne(filter)` returns one document or `null`;
`countDocuments(filter)` counts; `distinct("category")` lists distinct values;
`.limit(n)`, `.skip(n)` and `.sort()` shape the cursor.

:::warning Arrays of objects need $elemMatch
Given `items: [{ sku: "A", qty: 1 }, { sku: "B", qty: 5 }]`, the filter
`{ "items.sku": "A", "items.qty": { $gte: 5 } }` **matches**, because each condition can be met by
a different element. To require one element meeting both conditions, write
`{ items: { $elemMatch: { sku: "A", qty: { $gte: 5 } } } }`. This is one of the most common
MongoDB query bugs.
:::

### Update: updateOne, updateMany and update operators

An update takes a filter and an update document made of **update operators**:

| Operator | Does | SQL feeling |
|---|---|---|
| `$set` / `$unset` | Set or remove fields | `SET col = …` / drop a key |
| `$inc`, `$mul` | Add to or multiply a number, atomically | `SET stock = stock - 1` |
| `$min`, `$max` | Set only if smaller or larger | `GREATEST`/`LEAST` |
| `$push`, `$addToSet` | Append to array (`$addToSet` skips duplicates) | append to an array |
| `$pull`, `$pop` | Remove matching elements, or first/last | `array_remove` |
| `$rename` | Rename a field | `RENAME COLUMN` (per document) |
| `$currentDate` | Set to the current date | `= now()` |

```mongosh
// Sell one keyboard: decrement stock only if some is left, and record when.
db.products.updateOne(
  { _id: 7, stock: { $gt: 0 } },
  { $inc: { stock: -1 }, $currentDate: { updatedAt: true } }
)
```

```text
{
  acknowledged: true,
  insertedId: null,
  matchedCount: 1,
  modifiedCount: 1,
  upsertedCount: 0
}
```

The condition `stock: { $gt: 0 }` inside the filter makes this a safe "check and decrement" in
one atomic step: a single-document update in MongoDB is always atomic, so two buyers can never
both take the last unit. If `matchedCount` is `0`, the item was sold out.

```mongosh
db.products.updateMany({ category: "Accessories" }, { $addToSet: { tags: "accessory" } })
```

```text
{
  acknowledged: true,
  insertedId: null,
  matchedCount: 2,
  modifiedCount: 2,
  upsertedCount: 0
}
```

**Upsert** inserts when nothing matches (the `INSERT … ON CONFLICT` of MongoDB):

```mongosh
db.pageViews.updateOne(
  { _id: "2025-06-01:/pricing" },
  { $inc: { views: 1 } },
  { upsert: true }
)
```

To update elements **inside arrays**, use positional operators: `$` (the first element that
matched the filter), `$[]` (all elements) and `$[name]` with `arrayFilters` (elements matching a
condition):

```mongosh
// Give a 10% discount to every line in order 9001 whose quantity is at least 3
db.orders.updateOne(
  { _id: 9001 },
  { $mul: { "items.$[line].price": NumberDecimal("0.9") } },
  { arrayFilters: [{ "line.qty": { $gte: 3 } }] }
)
```

`replaceOne(filter, newDoc)` replaces the whole document (except `_id`). `findOneAndUpdate`
updates and returns the document before or after the change (`returnDocument: "after"`), which
is handy for counters and job claiming.

:::warning Forgetting $set replaces nothing, or everything
`updateOne({ _id: 7 }, { price: 99 })` is rejected by modern drivers because an update document
must use operators. But `replaceOne({ _id: 7 }, { price: 99 })` succeeds and **deletes every other
field** of the product. Always reach for `$set` unless you really mean to replace.
:::

### Delete: deleteOne and deleteMany

```mongosh
db.products.deleteMany({ stock: 0, category: "Fiction" })
```

```text
{ acknowledged: true, deletedCount: 1 }
```

`deleteMany({})` empties the collection (like `DELETE FROM t` without `WHERE`). `db.products.drop()`
removes the collection and its indexes. There are no foreign keys, so deleting a product does
**not** stop you or warn you about orders that still mention it.

### From Node.js

The official driver (`mongodb` package, version 6.x) mirrors the shell closely:

```ts
import { MongoClient, Decimal128 } from "mongodb";

const client = new MongoClient(process.env.MONGODB_URI!);
const products = client.db("shop").collection<{
  _id: number; name: string; price: Decimal128; stock: number; tags: string[];
}>("products");

const cheap = await products
  .find({ price: { $lt: Decimal128.fromString("50") } }, { projection: { name: 1 } })
  .sort({ price: 1 })
  .toArray();

const sold = await products.updateOne(
  { _id: 7, stock: { $gt: 0 } },
  { $inc: { stock: -1 } },
);
if (sold.matchedCount === 0) throw new Error("Sold out");
```

Create one `MongoClient` per process and reuse it: it holds a connection pool, like `pg.Pool`
(Volume 4, Chapter 9). Mongoose adds schemas, validation and middleware on top of the driver; it
is popular, but the plain driver plus a validation library such as Zod is often simpler.

## Practising Document Queries in PostgreSQL

You can learn the document mindset without a MongoDB server. A "collection" is a table with one
`jsonb` column. Here the sample shop products become documents:

```sql
CREATE TABLE product_docs (doc jsonb NOT NULL);
INSERT INTO product_docs
SELECT jsonb_build_object('_id', p.id, 'name', p.name, 'category', c.name,
                          'price', p.price, 'stock', p.stock)
FROM products p LEFT JOIN categories c ON c.id = p.category_id;

-- db.product_docs.find({ category: "Accessories", price: { $lt: 50 } },
--                      { name: 1, price: 1 })
SELECT doc->'_id' AS _id, doc->>'name' AS name, doc->'price' AS price
FROM product_docs
WHERE doc->>'category' = 'Accessories'
  AND (doc->>'price')::numeric < 50
ORDER BY (doc->>'price')::numeric;
```

```text
 _id |      name      | price
-----+----------------+-------
 5   | USB-C Cable    | 12.99
 6   | Wireless Mouse | 24.50
(2 rows)
```

Update operators map to `jsonb` functions. `$inc` becomes `jsonb_set` with arithmetic, and
`$push` becomes array concatenation with `||`:

```sql
CREATE TABLE product_docs (doc jsonb NOT NULL);
INSERT INTO product_docs VALUES
  ('{"_id": 7, "name": "Mechanical Keyboard", "stock": 40, "tags": ["keyboard"]}');

-- db.product_docs.updateOne({ _id: 7, stock: { $gt: 0 } },
--                           { $inc: { stock: -1 }, $push: { tags: "usb-c" } })
UPDATE product_docs
SET doc = jsonb_set(doc, '{stock}', to_jsonb((doc->>'stock')::int - 1))
          || jsonb_build_object('tags', doc->'tags' || '"usb-c"')
WHERE doc @> '{"_id": 7}' AND (doc->>'stock')::int > 0
RETURNING doc;
```

```text
                                          doc
---------------------------------------------------------------------------------------
 {"_id": 7, "name": "Mechanical Keyboard", "tags": ["keyboard", "usb-c"], "stock": 39}
(1 row)
```

This is also a reminder of what MongoDB's update language buys you: `$inc` and `$push` are much
nicer to write than nested `jsonb_set` calls, and MongoDB can update a single field in place
instead of rewriting the whole value.

## Embedding vs Referencing

:::eli10 Stapled or filed separately
When you hand in a school project, you staple the cover page, the pages and the picture list
together: they always travel together. But you don't staple the whole school library to your
project just because you used three books. You write the book titles in your bibliography and
leave the books on the shelf. Embedding is stapling. Referencing is writing down where to find it.
:::

The central question in document modeling is: should related data live **inside** the document
(embedding), or in another document that you point to by id (referencing)?

```mongosh
// Embedded: the order carries its items and a copy of the shipping address
{
  _id: 9001,
  customerId: 1,
  status: "paid",
  shipTo: { line1: "12 Sea View Rd", city: "Mumbai", country: "India" },
  items: [
    { productId: 1, name: "Laptop Pro 14", qty: 1, price: NumberDecimal("1499.00") },
    { productId: 5, name: "USB-C Cable", qty: 2, price: NumberDecimal("12.99") }
  ]
}

// Referenced: the review points to its product and customer
{ _id: ObjectId('...'), productId: 1, customerId: 11, rating: 4, text: "Fast and light" }
```

### The guiding rule

**Data that is accessed together should be stored together.** Embed when the child is read with
the parent, belongs to only that parent, and has a bounded size. Reference when the child is
large, unbounded, shared by many parents, or often read on its own.

| Question | Points to embedding | Points to referencing |
|---|---|---|
| Read together? | Almost always | Often read separately |
| Owned by one parent? | Yes (order lines, addresses) | Shared (products, authors) |
| How many children? | Few, bounded | Many or unbounded |
| Changes independently? | Rarely | Often, and must be the same everywhere |
| Need atomic updates of parent + child? | Yes: one document is atomic | Needs a transaction |

### Relationship sizes: few, many, squillions

MongoDB's own guidance groups one-to-many relationships by **how many** children there are:

- **One-to-few** (a person's 2–3 addresses, an order's lines): **embed** an array of
  subdocuments. One read gets everything.
- **One-to-many** (a product with hundreds of parts or reviews): **reference from the parent**
  with an array of ids, or embed a subset (see the subset pattern below).
- **One-to-squillions** (a server's millions of log lines, a sensor's readings): **reference
  from the child**: each child stores the parent's id. An array of millions of ids would blow
  past the 16 MB document limit and make every update rewrite a huge document.

Many-to-many (students and courses, products and tags) is usually an array of ids or small
embedded copies on one or both sides, chosen by which direction you query most.

:::warning The unbounded array
The most common MongoDB design mistake is an array that grows forever: every comment on a post,
every event for a user, every order for a customer embedded in the customer. Documents have a
hard **16 MB** limit, but trouble starts much earlier: each update rewrites a bigger document,
indexes on array fields get one entry per element, and every read drags the whole history over
the network. If an array has no natural upper bound, it should be a separate collection.
:::

This little simulation shows how fast "embed every comment" reaches the limit:

```js
// How many embedded comments fit in one 16 MB document?
const comment = {
  _id: "6751c0a1e4b0a1b2c3d4e5f6",
  userId: 123456,
  userName: "reader_name_here",
  text: "Great article, thanks! ".repeat(8),   // ~180 characters
  createdAt: "2025-06-01T10:15:00.000Z",
  likes: 12,
};
const bytesPerComment = JSON.stringify(comment).length;   // JSON size, close to BSON size
const limit = 16 * 1024 * 1024;
console.log("bytes per comment:", bytesPerComment);
console.log("comments before the 16 MB limit:", Math.floor(limit / bytesPerComment));
const kb = (5000 * bytesPerComment) / 1024;
console.log("read size with 5,000 comments:", kb.toFixed(0), "KB");
```

```text
bytes per comment: 324
comments before the 16 MB limit: 51781
read size with 5,000 comments: 1582 KB
```

A popular post can collect 52,000 comments, and long before that, every page view downloads
1.6 MB just to show the first ten comments. That is the moment to reference.

## Schema Design Patterns

MongoDB's documentation names a set of reusable **schema design patterns**. Five of them come up
constantly. Each one trades some write-time work or duplication for faster, simpler reads.

### Subset pattern

:::eli10 The menu on the window
A restaurant puts its five most popular dishes on the window. The full 80-dish menu is inside.
Most people decide from the window.
:::

Embed only the **most-used part** of a large related set, and keep the full set in its own
collection. A product page shows the 3 newest reviews; "see all reviews" queries the `reviews`
collection.

```mongosh
{
  _id: 3,
  name: "Phone X",
  reviewCount: 2,
  recentReviews: [            // at most 3, newest first
    { reviewId: 10, rating: 2, customerName: "George Miller" },
    { reviewId: 4, rating: 4, customerName: "Chen Wei" }
  ]
}
```

On every new review: insert into `reviews`, then `$push` onto `recentReviews` with `$each`,
`$sort` and `$slice: 3` so the array never grows beyond three. In PostgreSQL terms you would
build the same shape like this:

```sql
SELECT jsonb_pretty(jsonb_build_object(
  '_id', p.id,
  'name', p.name,
  'reviewCount', (SELECT count(*) FROM reviews r WHERE r.product_id = p.id),
  'recentReviews', (
    SELECT jsonb_agg(jsonb_build_object('reviewId', x.id, 'rating', x.rating,
                                        'customerName', x.name) ORDER BY x.created_at DESC)
    FROM (SELECT r.id, r.rating, c.name, r.created_at
          FROM reviews r JOIN customers c ON c.id = r.customer_id
          WHERE r.product_id = p.id
          ORDER BY r.created_at DESC LIMIT 3) x)
)) AS product_doc
FROM products p
WHERE p.id = 3;
```

```text
                 product_doc
---------------------------------------------
 {
     "_id": 3,
     "name": "Phone X",
     "reviewCount": 2,
     "recentReviews": [
         {
             "rating": 2,
             "reviewId": 10,
             "customerName": "George Miller"
         },
         {
             "rating": 4,
             "reviewId": 4,
             "customerName": "Chen Wei"
         }
     ]
 }
(1 row)
```

### Extended reference pattern

Store the referenced document's id **plus a few fields you always display**. An order stores
`customerId` and a copy of the customer's name; an order line stores `productId` plus the product
name and the price paid. The order page needs no second lookup. Copy fields that rarely change,
or whose old value is actually correct to keep (the price at the time of purchase is exactly what
the shop's `order_items.unit_price` column records).

### Bucket pattern

:::eli10 An egg box
You don't store eggs one by one loose in the fridge. You put 12 in a box. Finding, counting and
moving eggs is easier when they come in boxes.
:::

For a stream of small, similar items (sensor readings, page views per minute), group many items
into one document per time window or per count. Instead of 3,600 tiny documents per sensor per
hour, store one document per sensor per hour with an array of readings and precomputed totals.

```mongosh
{
  _id: "sensor-42:2025-06-01T10",
  sensorId: 42,
  hour: ISODate("2025-06-01T10:00:00Z"),
  count: 60,
  sum: 1291.5,
  readings: [ { m: 0, t: 21.4 }, { m: 1, t: 21.5 } /* … one per minute */ ]
}
```

Writes use `updateOne` with `upsert: true`, `$push` the reading, and `$inc` the count and sum.
Fewer documents means smaller indexes, and the precomputed totals make "average per hour"
queries trivial. (MongoDB's native **time series collections** apply this bucketing for you;
Chapter 7 discusses time-series storage.) Here is the same idea in SQL: three hours of
per-minute readings become three bucket rows.

```sql
-- db: empty
CREATE TABLE readings AS
SELECT 42 AS sensor_id,
       timestamptz '2025-06-01 10:00+00' + make_interval(mins => m) AS at,
       round((20 + (m % 60) / 10.0)::numeric, 1) AS temp
FROM generate_series(0, 179) AS m;

SELECT sensor_id,
       date_trunc('hour', at) AS hour,
       count(*)               AS count,
       round(avg(temp), 2)    AS avg_temp,
       jsonb_array_length(jsonb_agg(jsonb_build_object('m', extract(minute FROM at),
                                                       't', temp))) AS readings_in_bucket
FROM readings
GROUP BY sensor_id, date_trunc('hour', at)
ORDER BY hour;
```

```text
 sensor_id |          hour          | count | avg_temp | readings_in_bucket
-----------+------------------------+-------+----------+--------------------
        42 | 2025-06-01 10:00:00+00 |    60 |    22.95 |                 60
        42 | 2025-06-01 11:00:00+00 |    60 |    22.95 |                 60
        42 | 2025-06-01 12:00:00+00 |    60 |    22.95 |                 60
(3 rows)
```

### Computed pattern

Store the result of a calculation that is read often and changes rarely, instead of
recomputing it on every read: a product's `reviewCount` and `avgRating`, a movie's ticket total,
a customer's lifetime spend. Update it when the inputs change (with `$inc` on each new review),
or recompute it periodically if a little staleness is fine.

```mongosh
// New review for product 1 with rating 5: keep count and sum, derive the average on read
db.products.updateOne(
  { _id: 1 },
  { $inc: { "ratings.count": 1, "ratings.sum": 5 } }
)
```

Storing `count` and `sum` (rather than the average itself) keeps the update a pure `$inc`, which
is atomic and order-independent. The average is `sum / count` at read time. This is exactly the
summary-column idea from triggers in Volume 2, Chapter 11, done by the application.

### Outlier pattern

:::eli10 The one kid with 300 stickers
Every student's sticker list fits on one page, except one kid who has 300. You don't make every
page bigger for that one kid. You give that kid a separate sticker book and write "see extra
book" on their page.
:::

Design for the **normal** case and handle the rare huge case separately. Most books have a few
hundred buyers embedded as ids; a bestseller has two million. Cap the embedded array (say, 1,000
entries), set `hasOverflow: true` on the outlier, and store the rest in overflow documents. The
code checks the flag and only then does the extra queries. Your schema stays simple and fast for
99.9% of documents.

### More patterns worth knowing

| Pattern | Idea in one line |
|---|---|
| Attribute | Turn many similar fields (`size_s`, `size_m`, `release_us`, `release_uk`) into an array of `{k, v}` pairs so one index covers them |
| Polymorphic | Different shapes in one collection with a `type` field (cars, bikes, boats in `vehicles`) |
| Schema versioning | Add `schemaVersion: 2`; code reads both versions and upgrades lazily |
| Approximation | Update a counter every 100 events instead of every event when exactness is not needed |
| Tree | Store `parent`, `ancestors` or a materialized path for hierarchies (Volume 2, Chapter 8) |
| Archive | Move old documents to a cheaper collection or storage tier |

:::tip Modeling workflow
1. List every access pattern with its frequency and latency target ("show order page: 2,000/s,
   p99 < 50 ms").
2. Sketch documents so the most frequent reads are **one document** or one indexed query.
3. Check every write path: what has to be updated when X changes? How many documents?
4. Check growth: is any array unbounded? Can any document approach 16 MB?
5. Pick patterns (subset, extended reference, computed, bucket) to fix the hot spots.
6. Add validation and indexes (Chapter 3), then load-test with realistic data.
:::

## Schema Validation

:::eli10 A bouncer with a list
A party can have a bouncer at the door with a short list: "must have a ticket, must be over 12".
Everyone else can wear what they like. Schema validation is that bouncer: a few firm rules, and
freedom for everything else.
:::

MongoDB can validate documents on insert and update with a **`$jsonSchema`** rule (a dialect of
JSON Schema) attached to the collection:

```mongosh
db.createCollection("customers", {
  validator: {
    $jsonSchema: {
      bsonType: "object",
      required: ["name", "email", "joinedOn"],
      properties: {
        name:     { bsonType: "string", minLength: 1 },
        email:    { bsonType: "string", pattern: "^[^@\\s]+@[^@\\s]+$" },
        joinedOn: { bsonType: "date" },
        city:     { bsonType: ["string", "null"] },
        tier:     { enum: ["free", "pro", "enterprise"] }
      }
    }
  },
  validationLevel: "strict",     // check all inserts and updates
  validationAction: "error"      // reject invalid documents ("warn" only logs)
})

db.customers.insertOne({ name: "Asha Patel", email: "not-an-email", joinedOn: new Date() })
```

```text
MongoServerError: Document failed validation
Additional information: {
  failingDocumentId: ObjectId('...'),
  details: {
    operatorName: '$jsonSchema',
    schemaRulesNotSatisfied: [
      { operatorName: 'properties',
        propertiesNotSatisfied: [ { propertyName: 'email', … } ] }
    ]
  }
}
```

(The exact error detail is illustrative and is shortened here.) Points to know:

- Add or change a validator on an existing collection with
  `db.runCommand({ collMod: "customers", validator: {...} })`. Existing documents are not checked
  until they are updated.
- `validationLevel: "moderate"` applies the rules only to documents that already pass, which is
  useful when tightening rules on old, messy data.
- `validationAction: "warn"` logs violations without rejecting them: a good first step before
  switching to `"error"`.
- Validation checks **shape**, not **relationships**: there is still no foreign key. Uniqueness
  comes from unique indexes (Chapter 3).

The PostgreSQL equivalent is the `CHECK` constraint on a `jsonb` column you saw in Chapter 1,
or, more simply, real columns.

## When MongoDB Is a Good Fit

| Good fit | Poor fit |
|---|---|
| Data is naturally an **aggregate** read and written as a unit (orders with lines, CMS pages, user profiles with settings) | Highly relational data queried from many directions (accounting ledgers, permissions, many-to-many reporting) |
| Shapes vary per record (product catalogues, form submissions, event payloads) | Strong cross-entity invariants that need constraints and foreign keys |
| Teams want to evolve fields without coordinated migrations | Heavy ad-hoc analytics and joins (use a warehouse, Chapter 8) |
| Horizontal scale-out with built-in sharding | Small projects where PostgreSQL with `jsonb` already gives you the flexibility |
| The JSON shape matches the API and the frontend | Workloads that need many multi-document transactions |

:::concept The aggregate is the unit of consistency
Domain-driven design calls a cluster of objects that must change together an **aggregate**
(an order with its lines). In MongoDB, a single document update is atomic, so if each aggregate
is one document, you get correctness without transactions. This is the deep reason embedding
matters: it is not only about read speed, it decides your **atomicity boundary**. When an
operation must change two documents together (move stock between warehouses), you either need a
multi-document transaction (Chapter 3), or a redesign so the change touches one document.
:::

## Practice

:::question Q1. What is BSON and name three types it has that JSON does not?
**Answer:** BSON is MongoDB's binary encoding of JSON-like documents. It adds types such as
ObjectId, Date, Int32/Int64, Decimal128, binary data and UUID. These matter because, for
example, dates are real timestamps (sortable and comparable) and money can be stored exactly as
Decimal128 instead of a double.
:::

:::question Q2. Given `items: [{ sku: "A", qty: 1 }, { sku: "B", qty: 5 }]`, does `{ "items.sku": "A", "items.qty": { $gte: 5 } }` match? How do you require one element to satisfy both?
**Answer:** Yes, it matches: each condition may be satisfied by a different array element (sku
"A" in the first, qty 5 in the second). To require the same element, use
`{ items: { $elemMatch: { sku: "A", qty: { $gte: 5 } } } }`, which does not match this document.
:::

:::question Q3. What does `db.products.replaceOne({ _id: 7 }, { price: 99 })` do to product 7?
**Answer:** It replaces the entire document with `{ _id: 7, price: 99 }`: name, stock, tags and
every other field are gone. To change one field, use
`updateOne({ _id: 7 }, { $set: { price: 99 } })`.
:::

:::question Q4. Why is `updateOne({ _id: 7, stock: { $gt: 0 } }, { $inc: { stock: -1 } })` safe under concurrency?
**Answer:** A single-document update is atomic in MongoDB. The filter check and the increment
happen together on the server, so two concurrent buyers cannot both pass the `stock > 0` check
for the last unit. The second update matches zero documents (`matchedCount: 0`), which the app
treats as sold out. It is the same idea as `UPDATE … SET stock = stock - 1 WHERE id = 7 AND
stock > 0` in SQL.
:::

:::question Q5. Embed or reference? (a) a user's 2 shipping addresses, (b) a blog post's comments on a busy site, (c) the author of a book in a catalogue.
**Answer:** (a) Embed: one-to-few, owned by the user, always read with the profile. (b)
Reference from the child (comments collection with `postId`), optionally embedding the newest
few in the post (subset pattern): comments are unbounded. (c) Reference by `authorId`, with an
extended reference copy of the author's name for display: authors are shared by many books and
have their own page.
:::

:::question Q6. What problem does the bucket pattern solve, and what does a bucket document usually contain?
**Answer:** It solves the cost of storing huge numbers of tiny documents (sensor readings,
events): large indexes, many documents to scan, per-document overhead. A bucket groups items by
a key and time window (or a count), and contains the key, the window start, an array of the
items, and precomputed summaries such as count, sum, min and max.
:::

:::question Q7. In the PostgreSQL bucket example, why does each bucket show a count of 60?
**Answer:** The readings table has one row per minute for 180 minutes starting at 10:00, and the
query groups by `date_trunc('hour', at)`. Each of the three hours (10:00, 11:00, 12:00) receives
exactly 60 one-minute readings, so each bucket holds 60 readings.
:::

:::question Q8. What does `validationAction: "warn"` do, and why would you use it?
**Answer:** Documents that fail the validator are still written, but the violation is logged.
It lets you introduce validation on an existing collection, see how much existing traffic would
fail, fix the writers, and only then switch to `"error"` without breaking production.
:::

:::exercise Model a blog for its access patterns
A blogging platform has these access patterns: (1) show a post with its author's name and avatar
and the 5 newest comments (very frequent); (2) show all comments of a post, paginated (rare); (3)
show an author's profile with their post titles (frequent); (4) add a comment (frequent). Popular
posts get 20,000+ comments. Design the collections and show one example document for each. Say
what each write must update.

**Solution**

```mongosh
// posts: subset of comments + extended reference to the author
{
  _id: ObjectId('...'),
  title: "Indexes Explained",
  body: "…",
  author: { _id: 17, name: "Asha Patel", avatarUrl: "https://cdn.example.com/a/17.png" },
  commentCount: 20412,
  recentComments: [   // at most 5, newest first
    { _id: ObjectId('...'), userName: "Ben Carter", text: "Great read", at: ISODate('...') }
  ],
  publishedAt: ISODate('2025-06-01T10:00:00Z')
}

// comments: one document per comment, referencing the post (one-to-squillions)
{ _id: ObjectId('...'), postId: ObjectId('...'), userId: 2, userName: "Ben Carter",
  text: "Great read", at: ISODate('2025-06-02T09:00:00Z') }

// authors: profile with a bounded list of post summaries (or query posts by author._id)
{ _id: 17, name: "Asha Patel", avatarUrl: "…", bio: "…" }
```

Access pattern 1 is one `findOne` on `posts`. Pattern 2 queries `comments` by `postId` sorted by
`at` (needs an index on `{ postId: 1, at: -1 }`). Pattern 3 is the author document plus
`posts.find({ "author._id": 17 }, { title: 1 })`. Adding a comment (pattern 4) inserts into
`comments`, then updates the post with `$inc: { commentCount: 1 }` and
`$push: { recentComments: { $each: [c], $position: 0, $slice: 5 } }`. When an author changes
their name or avatar, a background job updates `author.name` in their posts: acceptable because it
is rare.
:::

:::exercise Rewrite Mongo filters as SQL on jsonb
Using the `product_docs` idea from this chapter (shop products as `jsonb` documents with `_id`,
`name`, `category`, `price`, `stock`), translate this MongoDB query to SQL and run it:
`db.product_docs.find({ $or: [{ stock: 0 }, { category: { $in: ["Fiction", "Programming"] } }] },
{ name: 1, category: 1, stock: 1 }).sort({ name: 1 })`

**Solution**

```sql
CREATE TABLE product_docs (doc jsonb NOT NULL);
INSERT INTO product_docs
SELECT jsonb_build_object('_id', p.id, 'name', p.name, 'category', c.name,
                          'price', p.price, 'stock', p.stock)
FROM products p LEFT JOIN categories c ON c.id = p.category_id;

SELECT doc->'_id' AS _id, doc->>'name' AS name, doc->>'category' AS category,
       doc->'stock' AS stock
FROM product_docs
WHERE doc @> '{"stock": 0}'
   OR doc->>'category' IN ('Fiction', 'Programming')
ORDER BY doc->>'name';
```

```text
 _id |           name            |    category    | stock
-----+---------------------------+----------------+-------
 18  | Desk Lamp                 | Home & Kitchen | 0
 12  | JavaScript in Depth       | Programming    | 70
 10  | Learning SQL Step by Step | Programming    | 100
 4   | Phone Lite                | Phones         | 0
 14  | Stars Over Lisbon         | Fiction        | 90
 11  | The Database Handbook     | Programming    | 45
 13  | The Silent Harbor         | Fiction        | 120
(7 rows)
```

`$or` becomes `OR`, equality on a field becomes containment `@>` (which a GIN index can serve),
and `$in` becomes SQL `IN`. The projection becomes the select list. Note that Smart Watch has a
`null` category in this data; in MongoDB a missing or `null` field also fails an `$in` match.
:::

:::exercise Computed rating summary
The product page needs `reviewCount` and `avgRating` on every view, and reviews arrive rarely.
Using the sample shop data, produce the computed fields for every reviewed product as they would
be stored in each product document (count, sum and the derived average rounded to 2 places),
highest average first, ties by count. Then explain how you would keep them correct in MongoDB.

**Solution**

```sql
SELECT p.id AS _id, p.name,
       count(*)                       AS review_count,
       sum(r.rating)                  AS rating_sum,
       round(avg(r.rating), 2)        AS avg_rating
FROM products p JOIN reviews r ON r.product_id = p.id
GROUP BY p.id, p.name
ORDER BY avg_rating DESC, review_count DESC, p.id;
```

```text
 _id |            name             | review_count | rating_sum | avg_rating
-----+-----------------------------+--------------+------------+------------
   8 | Noise-Cancelling Headphones |            1 |          5 |       5.00
  11 | The Database Handbook       |            1 |          5 |       5.00
  16 | Coffee Grinder              |            1 |          5 |       5.00
  17 | Cast Iron Pan               |            1 |          5 |       5.00
   1 | Laptop Pro 14               |            2 |          9 |       4.50
   2 | Laptop Air 13               |            2 |          9 |       4.50
  10 | Learning SQL Step by Step   |            2 |          9 |       4.50
   5 | USB-C Cable                 |            1 |          4 |       4.00
  12 | JavaScript in Depth         |            1 |          4 |       4.00
   7 | Mechanical Keyboard         |            2 |          7 |       3.50
   3 | Phone X                     |            2 |          6 |       3.00
   9 | Bluetooth Speaker           |            1 |          3 |       3.00
  13 | The Silent Harbor           |            1 |          3 |       3.00
(13 rows)
```

In MongoDB, store `ratings: { count, sum }` in each product. When a review is inserted, run
`updateOne({ _id: productId }, { $inc: { "ratings.count": 1, "ratings.sum": rating } })`. To
guard against drift (a crash between inserting the review and updating the product), run a
nightly job that recomputes the totals with an aggregation pipeline (Chapter 3), or wrap both
writes in a transaction.
:::

:::remember
- MongoDB stores BSON documents in collections; every document has a unique `_id` (ObjectId by
  default) and a 16 MB size limit.
- Use Decimal128 or integer cents for money, and real Date values for timestamps.
- Filters are documents; operators start with `$`; dot notation reaches nested fields; arrays
  are matched by element, and `$elemMatch` ties conditions to one element.
- Always update with operators (`$set`, `$inc`, `$push`); `replaceOne` replaces the whole document.
- A single-document write is atomic, so the document is your natural consistency boundary.
- Store together what is read together: embed bounded, owned children; reference large, shared
  or unbounded ones. Never let an array grow without limit.
- Subset, extended reference, bucket, computed and outlier patterns trade write work for fast
  reads.
- Add `$jsonSchema` validation (start with `warn`), but remember MongoDB has no foreign keys.
:::
