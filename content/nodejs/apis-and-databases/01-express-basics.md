# Express Basics

:::goals
- Build an API with Express 5
- Read parameters, query and body
- Order routes with routers
- Know what changed from Express 4 to 5
:::

## Why a framework?

:::eli10 The kit
You can saw a shelf yourself out of a tree trunk. Or you buy a kit: the boards are cut, the holes are drilled, and you only decide what it should look like. Express is the kit for web servers.
:::

Express takes care of routes, bodies, errors and files, and leaves the rest to you. It is the oldest and most used framework for Node.js. In chapter 5, you will meet Fastify, which brings more with it.

```bash
npm init -y && npm pkg set type=module
npm install express
```

```js local
import express from "express";

const app = express();
app.use(express.json({ limit: "100kb" }));                  // reads JSON bodies

const products = new Map([[1, { id: 1, name: "tea", price: 450 }]]);

app.get("/products", (req, res) => {
  res.json([...products.values()]);
});

app.get("/products/:id", (req, res) => {
  const product = products.get(Number(req.params.id));
  if (!product) return res.status(404).json({ code: "not_found" });
  res.json(product);
});

app.post("/products", (req, res) => {
  const product = { id: products.size + 1, name: req.body.name, price: req.body.price };
  products.set(product.id, product);
  res.status(201).location(`/products/${product.id}`).json(product);
});

app.delete("/products/:id", (req, res) => {
  res.sendStatus(products.delete(Number(req.params.id)) ? 204 : 404);
});

const server = app.listen(0, async (error) => {              // normally: 3000
  if (error) throw error;                                    // for example: port is in use
  const base = `http://localhost:${server.address().port}`;
  const r = await fetch(`${base}/products`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "mug", price: 900 }),
  });
  console.log(r.status, r.headers.get("location"), await r.json());
  console.log((await fetch(`${base}/products/7`)).status, await (await fetch(`${base}/products`)).json());
  server.close();
});
```

```text
201 /products/2 { id: 2, name: 'mug', price: 900 }
404 [
  { id: 1, name: 'tea', price: 450 },
  { id: 2, name: 'mug', price: 900 }
]
```

For trying out in the following examples, we use **supertest**: it sends requests to the app without a fixed port.

```js local
import express from "express";
import request from "supertest";

const app = express();
app.get("/hello/:name", (req, res) => res.json({ text: `Hello ${req.params.name}`, loud: req.query.loud === "true" }));

const r = await request(app).get("/hello/Ana%20Lima?loud=true");
console.log(r.status, r.body);
```

```text
200 { text: 'Hello Ana Lima', loud: true }
```

## Where does the data come from?

| Place | Read with | Type |
|---|---|---|
| `/products/7` | `req.params.id` | text |
| `?limit=20` | `req.query.limit` | text, list or `undefined` |
| JSON body | `req.body` | whatever was sent; `undefined` without a parser |
| header | `req.get("Authorization")` | text or `undefined` |
| cookie | package `cookie-parser` | text |

**Everything comes from outside and can be anything.** `?limit=20&limit=30` turns `limit` into a list. Check everything (chapter 3).

## Answering

```js local
import express from "express";
import request from "supertest";

const app = express();
app.get("/json", (req, res) => res.json({ ok: true }));
app.get("/text", (req, res) => res.type("text").send("hi"));
app.get("/go", (req, res) => res.redirect(303, "/json"));
app.get("/file", (req, res) => res.attachment("list.csv").send("a;b\n1;2\n"));
app.get("/empty", (req, res) => res.sendStatus(204));

for (const path of ["/json", "/text", "/go", "/file", "/empty"]) {
  const r = await request(app).get(path);
  console.log(path.padEnd(7), r.status, r.headers["content-type"] ?? "-", r.headers["content-disposition"] ?? r.headers.location ?? "");
}
```

```text
/json   200 application/json; charset=utf-8
/text   200 text/plain; charset=utf-8
/go     303 text/plain; charset=utf-8 /json
/file   200 text/csv; charset=utf-8 attachment; filename=list.csv
/empty  204 -
```

Exactly **one** answer per request. After `res.json(…)`, the function goes on! So put a `return` before it if more code follows.

## Routers: one file per topic

```js local
import express, { Router } from "express";
import request from "supertest";

// products/routes.js
const products = Router();
products.get("/", (req, res) => res.json(["tea"]));
products.get("/search", (req, res) => res.json({ q: req.query.q }));     // before /:id!
products.get("/:id", (req, res) => res.json({ id: req.params.id }));

// reviews/routes.js – needs the parameter of the parent
const reviews = Router({ mergeParams: true });
reviews.get("/", (req, res) => res.json({ reviewsOf: req.params.productId }));

// app.js
const app = express();
app.use("/v1/products", products);
app.use("/v1/products/:productId/reviews", reviews);

for (const path of ["/v1/products", "/v1/products/search?q=mug", "/v1/products/7", "/v1/products/7/reviews"])
  console.log(path, (await request(app).get(path)).body);
```

```text
/v1/products [ 'tea' ]
/v1/products/search?q=mug { q: 'mug' }
/v1/products/7 { id: '7' }
/v1/products/7/reviews { reviewsOf: '7' }
```

Express takes the **first** fitting route from top to bottom. That is why `/search` must come before `/:id`.

## Express 5 instead of 4

Many instructions on the internet still show version 4. The most important differences:

| | Express 4 | Express 5 |
|---|---|---|
| Error in an `async` route | hangs; needs `express-async-errors` | goes automatically to the error handler |
| Everything else | `app.get("*")` | `app.get("/*splat")` |
| Optional part | `/:file.:ext?` | `/:file{.:ext}` |
| `req.body` without a parser | `{}` | `undefined` |
| `req.query` | can be changed, nested | read only, simple |
| `res.send(404)` | sent the status | no longer; `res.sendStatus(404)` |

## Page not found

```js local
import express from "express";
import request from "supertest";

const app = express();
app.disable("x-powered-by");
app.get("/files/*path", (req, res) => res.json(req.params.path));
app.use((req, res) => res.status(404).json({ code: "no_route", path: req.path }));       // at the very end

console.log((await request(app).get("/files/a/b.txt")).body, (await request(app).get("/x")).body);
```

```text
[ 'a', 'b.txt' ] { code: 'no_route', path: '/x' }
```

Without this last line, Express sends a small HTML page.

## Practice

:::question Q1. What does express.json() do?
**Answer:** It reads bodies with the type `application/json` and puts the result into `req.body`. Without it, `req.body` is `undefined`.
:::

:::question Q2. Why does the order of routes matter?
**Answer:** The first fitting one wins. `/:id` would also catch `/search` if it came first.
:::

:::question Q3. Which type does req.params.id have?
**Answer:** Text. You have to convert and check it.
:::

:::question Q4. What happens in Express 5 if an async route throws an error?
**Answer:** The rejected promise is passed on to the error handler automatically.
:::

:::question Q5. Why return before res.json?
**Answer:** `res.json` does not end the function. Without `return`, the code below runs on and possibly sends a second answer.
:::

:::exercise A small notes API
Routes: list, create (with text up to 500 characters), delete. Test it with supertest.

**Solution**

```js local
import express from "express";
import request from "supertest";

const app = express().use(express.json());
const notes = new Map();
let nextId = 1;

app.route("/notes")
  .get((req, res) => res.json({ items: [...notes.values()] }))
  .post((req, res) => {
    const text = req.body?.text;
    if (typeof text !== "string" || !text.trim() || text.length > 500) return res.status(422).json({ code: "invalid_text" });
    const note = { id: nextId++, text };
    notes.set(note.id, note);
    res.status(201).json(note);
  });
app.delete("/notes/:id", (req, res) => res.sendStatus(notes.delete(Number(req.params.id)) ? 204 : 404));

const api = request(app);
console.log((await api.post("/notes").send({ text: "buy tea" })).body, (await api.post("/notes").send({})).status);
console.log((await api.delete("/notes/1")).status, (await api.delete("/notes/1")).status, (await api.get("/notes")).body);
```

```text
{ id: 1, text: 'buy tea' } 422
204 404 { items: [] }
```
:::

:::exercise Translate from Express 4
```js norun
app.get("/img/:name.:type?", async (req, res, next) => { try { … } catch (e) { next(e); } });
app.get("*", (req, res) => res.send(404));
```

**Solution**

```js norun
app.get("/img/:name{.:type}", async (req, res) => { … });        // errors are passed on automatically
app.get("/*splat", (req, res) => res.sendStatus(404));           // or app.use(…) at the end
```
:::

:::remember
- `app.METHOD(path, (req, res) => …)`; exactly one answer.
- `params`, `query`, `body` come from outside: check them.
- One `Router` per topic; the first fitting route wins.
- Express 5: async errors automatically, `/*splat`, `req.body` can be `undefined`.
- Try things out with supertest, without a port.
:::
