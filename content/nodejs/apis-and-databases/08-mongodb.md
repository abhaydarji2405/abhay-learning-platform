# MongoDB

:::goals
- Decide when documents fit
- Connect, store, search and change
- Embed or refer
- Work safely with indexes, rules and transactions
:::

## Documents instead of rows

:::eli10 The folder and the filing cards
With filing cards, name, address and hobbies stand on different cards, connected by numbers. With a folder, you put everything about one person in: one grip, and you have everything. But if a hobby is renamed, you must open all folders in which it occurs.
:::

**MongoDB** stores documents that look like JSON, in **collections**. What you need together lies together.

| Relational | MongoDB |
|---|---|
| table | collection |
| row | document |
| column | field |
| `JOIN` | embed, or `$lookup` |
| fixed columns | flexible, rules possible |

It fits: contents with changing form (articles, products with very different properties), data that are always read as a whole, very many simple writes. It fits less: many relationships in all directions, evaluations over everything, bookkeeping. If in doubt, PostgreSQL (with `jsonb`) is the safer choice.

## Connecting and basic operations

```js local
import { MongoClient, ObjectId } from "mongodb";

const client = new MongoClient(process.env.MONGO_URL, { maxPoolSize: 20, serverSelectionTimeoutMS: 5000 });     // one per process
const db = client.db(`demo_${process.pid}`);
const products = db.collection("products");

const { insertedId } = await products.insertOne({ name: "Tent Peak", priceCents: 24900, tags: ["outdoor"], specs: { persons: 2, weightG: 1900 }, createdAt: new Date() });
await products.insertMany([{ name: "Mug", priceCents: 900, tags: ["kitchen", "outdoor"], stock: 5 }, { name: "Tea", priceCents: 450, tags: ["kitchen"], stock: 2 }]);

console.log(await products.findOne({ _id: insertedId }, { projection: { name: 1, "specs.persons": 1, _id: 0 } }));
console.log(await products.find({ tags: "outdoor", priceCents: { $lt: 10000 } }).sort({ priceCents: 1 }).limit(10).project({ _id: 0, name: 1 }).toArray());

// change with a condition: like UPDATE … WHERE stock >= 2
const sell = (n) => products.findOneAndUpdate({ name: "Tea", stock: { $gte: n } }, { $inc: { stock: -n }, $push: { log: { sold: n } } }, { returnDocument: "after", projection: { _id: 0, stock: 1 } });
console.log(await sell(2), await sell(2));
console.log("valid id:", ObjectId.isValid("abc"), ObjectId.isValid(insertedId.toString()));

await db.dropDatabase();
await client.close();
```

```text
{ name: 'Tent Peak', specs: { persons: 2 } }
[ { name: 'Mug' } ]
{ stock: 0 } null
valid id: false true
```

- `_id` is created by itself (*ObjectId*: 12 bytes, with the time at the front). In the API, it is text; check it before converting.
- Changes with operators: `$set`, `$inc`, `$push`, `$pull`, `$unset`. Without an operator, `replaceOne` replaces the whole document.
- A change to **one** document is always complete or not at all.

:::warning Operator injection
`users.findOne({ email: req.body.email, password: req.body.password })`: if somebody sends `{"password": {"$ne": ""}}`, the condition is always true. Check with a schema that values really are text.
:::

## Embed or refer?

```mermaid
flowchart TD
  A{"How many belong to it?"} -- "few, limited" --> B{"Are they always read together?"}
  B -- yes --> E["Embed: address, items of an order"]
  B -- no --> R["Refer with an ID"]
  A -- "many, growing" --> R2["Refer: comments, events, orders of a customer"]
  A -- "used by many" --> R3["Refer, plus a copy of the name if needed"]
```

A document may have at most **16 MB**. A list that grows for ever does not belong inside.

```js norun
// order: items embedded, customer referred to, with a copy of the name
{ _id, customerId: ObjectId("…"), customerName: "Ana", status: "paid",
  items: [{ productId: ObjectId("…"), name: "Tea", unitCents: 450, quantity: 2 }], totalCents: 900 }
```

Name and price of the items are copied: that is right here anyway, because an order is a photograph.

## Indexes and rules

```js local
import { MongoClient } from "mongodb";
const client = new MongoClient(process.env.MONGO_URL);
const db = client.db(`demo_${process.pid}`);

await db.createCollection("users", { validator: { $jsonSchema: {
  bsonType: "object", required: ["email", "createdAt"],
  properties: { email: { bsonType: "string", pattern: "@" }, age: { bsonType: "int", minimum: 0 }, createdAt: { bsonType: "date" } } } } });
const users = db.collection("users");
await users.createIndex({ email: 1 }, { unique: true });
await users.createIndex({ city: 1, createdAt: -1 });

await users.insertOne({ email: "ana@example.com", city: "Bonn", createdAt: new Date() });
for (const doc of [{ email: "ana@example.com", createdAt: new Date() }, { email: 5, createdAt: new Date() }])
  try { await users.insertOne(doc); } catch (e) { console.log(e.code, e.code === 11000 ? "duplicate" : "breaks the rules"); }

const plan = await users.find({ city: "Bonn" }).sort({ createdAt: -1 }).explain("executionStats");
console.log("documents read:", plan.executionStats.totalDocsExamined, "| sorted by the index:", !JSON.stringify(plan.queryPlanner.winningPlan).includes('"SORT"'));
await db.dropDatabase();
await client.close();
```

```text
11000 duplicate
121 breaks the rules
documents read: 1 | sorted by the index: true
```

"Without a schema" does not mean "without order". The schema then lives in your code. Use the validator, so that it also applies to scripts.

For the order of the fields in an index, remember **ESR**: *equality, sort, range*.

There are also TTL indexes: `createIndex({ createdAt: 1 }, { expireAfterSeconds: 86400 })` deletes documents by itself after a day.

## Evaluating: the pipeline

```js local
import { MongoClient } from "mongodb";
const client = new MongoClient(process.env.MONGO_URL);
const db = client.db(`demo_${process.pid}`);
const orders = db.collection("orders");
await orders.insertMany([
  { customer: "Ana", status: "paid", items: [{ name: "Tea", cents: 450, quantity: 2 }, { name: "Mug", cents: 900, quantity: 1 }] },
  { customer: "Bo", status: "paid", items: [{ name: "Tea", cents: 450, quantity: 1 }] },
  { customer: "Bo", status: "new", items: [{ name: "Mug", cents: 900, quantity: 9 }] }]);

console.table(await orders.aggregate([
  { $match: { status: "paid" } },                                       // first filter: can use an index
  { $unwind: "$items" },                                                // one document per item
  { $group: { _id: "$items.name", sold: { $sum: "$items.quantity" }, cents: { $sum: { $multiply: ["$items.cents", "$items.quantity"] } } } },
  { $sort: { cents: -1, _id: 1 } }, { $limit: 5 },
  { $project: { _id: 0, product: "$_id", sold: 1, cents: 1 } },
]).toArray());
await db.dropDatabase();
await client.close();
```

```text
┌─────────┬──────┬───────┬─────────┐
│ (index) │ sold │ cents │ product │
├─────────┼──────┼───────┼─────────┤
│ 0       │ 3    │ 1350  │ 'Tea'   │
│ 1       │ 1    │ 900   │ 'Mug'   │
└─────────┴──────┴───────┴─────────┘
```

Every stage passes its result to the next one, like pipes in the shell.

## Transactions over several documents

```js local
import { MongoClient } from "mongodb";
const client = new MongoClient(process.env.MONGO_URL);
const accounts = client.db(`demo_${process.pid}`).collection("accounts");
await accounts.insertMany([{ _id: "ana", balance: 100 }, { _id: "bo", balance: 0 }]);

const transfer = (from, to, amount) => client.withSession((session) => session.withTransaction(async () => {
  const { modifiedCount } = await accounts.updateOne({ _id: from, balance: { $gte: amount } }, { $inc: { balance: -amount } }, { session });
  if (!modifiedCount) throw new Error("not enough money");
  await accounts.updateOne({ _id: to }, { $inc: { balance: amount } }, { session });      // session everywhere!
}));

await transfer("ana", "bo", 80);
try { await transfer("ana", "bo", 80); } catch (e) { console.log(e.message); }
console.log(await accounts.find().sort({ _id: 1 }).toArray());
await client.db(`demo_${process.pid}`).dropDatabase();
await client.close();
```

```text
not enough money
[ { _id: 'ana', balance: 20 }, { _id: 'bo', balance: 80 } ]
```

They need a *replica set* (Atlas always has one). `withTransaction` repeats automatically with temporary errors. If you need transactions constantly, your data are probably relational.

## Mongoose

**Mongoose** puts models with schemas on top of the driver. It is widespread:

```js norun
const userSchema = new mongoose.Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  role: { type: String, enum: ["customer", "admin"], default: "customer" },
}, { timestamps: true, strict: "throw" });
const User = mongoose.model("User", userSchema);

const user = await User.findOne({ email }).lean();       // lean: simple objects, much faster
```

Good to know: `unique: true` only creates an index, it is no validation; `populate` makes additional queries (N+1!); always use `.lean()` for reading.

## Practice

:::question Q1. When do you embed, and when do you refer?
**Answer:** Embed if it is few, limited, and always read together. Refer if it grows, is used by many, or is needed on its own.
:::

:::question Q2. How large may a document be?
**Answer:** 16 MB. Lists that grow without end therefore do not belong inside.
:::

:::question Q3. What is operator injection?
**Answer:** The attacker sends an object such as `{"$ne": ""}` instead of text and thus changes the condition. Check the types.
:::

:::question Q4. Is a change to one document safe against interruptions?
**Answer:** Yes, it happens completely or not at all. Only for several documents do you need a transaction.
:::

:::question Q5. Why should $match come first in the pipeline?
**Answer:** It can use an index and reduces the amount for all following stages.
:::

:::exercise Blog
Posts with tags, author and comments (sometimes thousands). Design the documents and indexes.

**Solution**

`posts: { _id, slug, title, body, authorId, authorName, tags: [..], commentCount, publishedAt }`; `comments: { _id, postId, userId, userName, text, createdAt }`. Tags embedded (few), comments separate (grow). Indexes: `posts { slug: 1 } unique`, `posts { tags: 1, publishedAt: -1 }`, `comments { postId: 1, _id: -1 }`. If the author changes their name, a job updates the copies.
:::

:::exercise Pages
Write the query for the next 20 posts after a cursor (`publishedAt`, `_id`).

**Solution**

```js norun
const filter = cursor ? { $or: [
  { publishedAt: { $lt: cursor.t } },
  { publishedAt: cursor.t, _id: { $lt: cursor.id } },
] } : {};
await posts.find(filter).sort({ publishedAt: -1, _id: -1 }).limit(21).toArray();
```

Index: `{ publishedAt: -1, _id: -1 }`. `skip(100000)` would be as slow as `OFFSET` in SQL.
:::

:::remember
- What is read together lies together, up to 16 MB.
- Operators `$set`, `$inc`, `$push`, with the condition in the filter.
- Schema check against operator injection, validator and unique indexes in the database.
- Pipeline: filter first.
- Many relationships or money? Then rather PostgreSQL.
:::
