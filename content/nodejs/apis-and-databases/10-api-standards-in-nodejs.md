# API Standards in Node.js

:::goals
- Put pages, filters and sorting into practice
- Send errors in the standard format
- Build idempotency keys, ETags and versions
- Create documentation automatically
:::

The *API & Database Standards* course explains the reasons for each rule. Here you see how to build them in Node.js. The examples use Express and an array or SQLite, so that they stay short; with PostgreSQL, it works in the same way.

:::eli10 The house rules
In a hotel, there are rules: breakfast from 7 to 10, towels are in the bathroom, the exit is marked in green. If every room had different rules, everybody would be confused. An API also needs house rules, and you write them **once**, not in each room.
:::

## Pages with a cursor

```js local
import { Buffer } from "node:buffer";
import { Database } from "node:sqlite";
import express from "express";
import request from "supertest";

const db = new Database(":memory:");
db.exec("CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT NOT NULL, price INTEGER NOT NULL, category TEXT NOT NULL) STRICT");
const insert = db.prepare("INSERT INTO products (name, price, category) VALUES (?, ?, ?)");
for (let i = 1; i <= 25; i++) insert.run(`Product ${i}`, 100 * (i % 5), i % 2 ? "tea" : "mug");

const encode = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
function decode(text) {
  try { const v = JSON.parse(Buffer.from(text, "base64url").toString()); if (Array.isArray(v) && v.length === 2) return v; } catch { /* below */ }
  throw Object.assign(new Error("cursor is not valid"), { status: 400, code: "invalid_cursor" });
}

const SORT = { price: "price", id: "id" };                                   // allowed columns only
function listProducts({ limit = 20, sort = "id", cursor, category }) {
  const down = sort.startsWith("-"), column = SORT[sort.replace("-", "")];
  if (!column) throw Object.assign(new Error(`cannot sort by ${sort}`), { status: 400, code: "invalid_sort" });
  const where = [], values = [], compare = down ? "<" : ">", dir = down ? "DESC" : "ASC";
  if (category) { where.push("category = ?"); values.push(category); }
  if (cursor) { where.push(`(${column}, id) ${compare} (?, ?)`); values.push(...decode(cursor)); }
  const rows = db.prepare(`SELECT * FROM products ${where.length ? "WHERE " + where.join(" AND ") : ""}
    ORDER BY ${column} ${dir}, id ${dir} LIMIT ?`).all(...values, limit + 1);
  const items = rows.slice(0, limit), last = items.at(-1);
  return { items, next_cursor: rows.length > limit ? encode([last[column], last.id]) : null };
}

const app = express();
app.get("/v1/products", (req, res) => {
  const limit = Number(req.query.limit ?? 20);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) return res.status(422).json({ code: "invalid_limit" });
  const page = listProducts({ ...req.query, limit });
  if (page.next_cursor) {
    const next = new URLSearchParams({ ...req.query, cursor: page.next_cursor });
    res.set("Link", `<${req.path}?${next}>; rel="next"`);
  }
  res.json(page);
});
app.use((e, req, res, next) => res.status(e.status ?? 500).json({ code: e.code ?? "internal" }));

const api = request(app);
let url = "/v1/products?limit=5&sort=-price&category=tea", pages = [];
while (url) {
  const r = await api.get(url);
  pages.push(r.body.items.map((p) => p.id).join(","));
  url = /<(.+)>; rel="next"/.exec(r.headers.link ?? "")?.[1];
}
console.log(pages);
for (const q of ["limit=0", "sort=password", "cursor=abc"]) console.log(q, (await api.get(`/v1/products?${q}`)).body);
```

```text
[ '19,9,23,13,3', '17,7,21,11,1', '25,15,5' ]
limit=0 { code: 'invalid_limit' }
sort=password { code: 'invalid_sort' }
cursor=abc { code: 'invalid_cursor' }
```

All 13 products of the category appear exactly once, although many have the same price. The ID as the second value takes care of that.

## Errors in the standard format

```js local
import { STATUS_CODES } from "node:http";
import express from "express";
import request from "supertest";

class ApiError extends Error {
  constructor(status, code, detail, extra = {}) { super(detail); Object.assign(this, { status, code, extra }); }
}
const problem = (err, req, res, next) => {
  if (res.headersSent) return next(err);
  const known = err instanceof ApiError || (err.status >= 400 && err.status < 500);
  const status = known ? err.status : 500;
  if (!known) console.log("LOG", req.id, err.message);
  res.status(status).set("Content-Type", "application/problem+json").send(JSON.stringify({
    type: `https://docs.shop.example/errors/${known ? (err.code ?? "bad-request") : "internal"}`,
    title: STATUS_CODES[status], status,
    detail: known ? err.message : "Something went wrong on our side",
    code: known ? (err.code ?? "bad_request") : "internal", request_id: req.id, ...err.extra,
  }));
};

const app = express();
app.use((req, res, next) => { req.id = req.get("X-Request-ID") ?? crypto.randomUUID(); res.set("X-Request-ID", req.id); next(); });
app.get("/a", () => { throw new ApiError(409, "seat_taken", "Seat A13 is gone", { taken: ["A13"] }); });
app.get("/b", () => { throw new Error("password of the database is …"); });
app.use(problem);
for (const path of ["/a", "/b"]) console.log(JSON.parse((await request(app).get(path).set("X-Request-ID", "r1")).text));
```

```text
{
  type: 'https://docs.shop.example/errors/seat_taken',
  title: 'Conflict',
  status: 409,
  detail: 'Seat A13 is gone',
  code: 'seat_taken',
  request_id: 'r1',
  taken: [ 'A13' ]
}
LOG r1 password of the database is …
{
  type: 'https://docs.shop.example/errors/internal',
  title: 'Internal Server Error',
  status: 500,
  detail: 'Something went wrong on our side',
  code: 'internal',
  request_id: 'r1'
}
```

## Idempotency keys

```js local
import { createHash } from "node:crypto";
import express from "express";
import request from "supertest";

const store = new Map();             // really: a table with UNIQUE (user_id, key), in the same transaction as the order
const idempotent = (req, res, next) => {
  const key = req.get("Idempotency-Key");
  if (!key) return res.status(400).json({ code: "idempotency_key_required" });
  const id = `${req.get("X-User")}:${key}`;
  const hash = createHash("sha256").update(req.method + req.path + JSON.stringify(req.body)).digest("hex");
  const seen = store.get(id);
  if (seen) {
    if (seen.hash !== hash) return res.status(422).json({ code: "key_used_for_other_request" });
    if (!seen.answer) return res.status(409).json({ code: "still_running" });
    return res.status(seen.answer.status).set("Idempotent-Replayed", "true").json(seen.answer.body);
  }
  store.set(id, { hash });
  const json = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode < 500) store.set(id, { hash, answer: { status: res.statusCode, body } });
    else store.delete(id);                                               // 5xx: may be tried again
    return json(body);
  };
  next();
};

let orders = 0;
const app = express().use(express.json());
app.post("/orders", idempotent, async (req, res) => { await null; res.status(201).json({ id: ++orders, ...req.body }); });

const send = (key, body) => request(app).post("/orders").set("X-User", "7").set("Idempotency-Key", key).send(body);
for (const [key, body] of [["k1", { n: 1 }], ["k1", { n: 1 }], ["k1", { n: 2 }], ["k2", { n: 1 }]]) {
  const r = await send(key, body);
  console.log(r.status, r.body, r.headers["idempotent-replayed"] ?? "");
}
```

```text
201 { id: 1, n: 1 }
201 { id: 1, n: 1 } true
422 { code: 'key_used_for_other_request' }
201 { id: 2, n: 1 }
```

The `Map` only shows the idea. With several servers and crashes, the key must be in the database, in the same transaction as the order (standards course, volume 1, chapter 10).

## ETag and If-Match

Express calculates an ETag for each answer by itself and answers with 304 if it fits. For protection against overwriting, take the version of the row:

```js local
import express from "express";
import request from "supertest";

const article = { id: 1, title: "Tea", version: 5 };
const app = express().use(express.json());
app.get("/articles/1", (req, res) => res.set({ ETag: `"${article.version}"`, "Cache-Control": "private, no-cache" }).json(article));
app.put("/articles/1", (req, res) => {
  const wanted = req.get("If-Match");
  if (!wanted) return res.status(428).json({ code: "if_match_required" });
  // really: UPDATE … SET …, version = version + 1 WHERE id = $1 AND version = $2
  if (wanted !== `"${article.version}"`) return res.status(412).json({ code: "changed_meanwhile" });
  article.title = req.body.title; article.version++;
  res.set("ETag", `"${article.version}"`).json(article);
});

const api = request(app);
const { etag } = (await api.get("/articles/1")).headers;
console.log(etag, (await api.get("/articles/1").set("If-None-Match", etag)).status);
console.log((await api.put("/articles/1").set("If-Match", etag).send({ title: "Green tea" })).body);
console.log((await api.put("/articles/1").set("If-Match", etag).send({ title: "Cold tea" })).status);
```

```text
"5" 304
{ id: 1, title: 'Green tea', version: 6 }
412
```

## Versions

One router per version. Version 2 contains only what is different:

```js norun
app.use("/v1", createV1({ services }));
app.use("/v2", createV2({ services }));       // the same services, other schemas

const deprecated = (sunset, link) => (req, res, next) => {
  res.set({ Deprecation: "@1767225600", Sunset: new Date(sunset).toUTCString(), Link: `<${link}>; rel="deprecation"` });
  next();
};
```

## OpenAPI

- **Fastify**: `@fastify/swagger` creates it from the schemas of the routes, without additional work.
- **Express**: `@asteasolutions/zod-to-openapi` creates it from Zod schemas, or you write `openapi.yaml` by hand and check with `express-openapi-validator` that requests and answers fit.

Store the file in Git and let `oasdiff` in CI look for breaking changes.

## Practice

:::question Q1. Why does the sorting need the ID in addition?
**Answer:** Many rows can have the same price. Without a unique second value, rows would be missing or doubled at the borders of pages.
:::

:::question Q2. How do you prevent somebody from sorting by password?
**Answer:** The names are looked up in a fixed list. What is not in it is refused with 400.
:::

:::question Q3. Which answers does the idempotency store not keep?
**Answer:** 5xx. After a temporary error, the client should be able to try again.
:::

:::question Q4. What do 428 and 412 mean?
**Answer:** 428: please send `If-Match`. 412: the version no longer fits, somebody has changed the thing.
:::

:::question Q5. Why must the version check stand in the UPDATE?
**Answer:** Between reading and writing, another request could be faster. In a single `UPDATE … WHERE version = …`, there is no gap.
:::

:::exercise Allowed fields
Write `pick(object, "id,name", allowed)` for `?fields=id,name`. Unknown fields are an error.

**Solution**

```js
function pick(object, fields, allowed) {
  if (!fields) return object;
  const names = fields.split(",");
  const unknown = names.filter((n) => !allowed.includes(n));
  if (unknown.length) throw new Error(`unknown fields: ${unknown.join(", ")}`);
  return Object.fromEntries(names.map((n) => [n, object[n]]));
}

const tea = { id: 7, name: "tea", price: 450 };
console.log(pick(tea, "id,name", ["id", "name", "price"]));
try { pick(tea, "id,secret", ["id", "name", "price"]); } catch (e) { console.log(e.message); }
```

```text
{ id: 7, name: 'tea' }
unknown fields: secret
```
:::

:::exercise Batch
`POST /products/batch` with up to 100 products, each one for itself. What does the answer look like, and how do you build it?

**Solution**

Check the frame first (is it a list? at most 100?), then each item individually with `safeParse`. Store the valid ones with one query. Answer 207: `{ "results": [{ "index": 0, "status": 201, "id": 5 }, { "index": 1, "status": 422, "code": "invalid_name" }] }` in the order of the request.
:::

:::remember
- House rules once: helpers and middleware for all routes.
- Cursor = sort value + ID, `limit + 1`, fixed list of columns.
- Errors as `application/problem+json` with `code` and `request_id`.
- Idempotency key, ETag with `If-Match`.
- OpenAPI from the schemas, checked in CI.
:::
