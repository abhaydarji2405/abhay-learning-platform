# Testing

:::goals
- Decide what to test at which level
- Test an API with Vitest and supertest
- Test against a real database
- Control time, network and chance
:::

## The pyramid

:::eli10 Testing a bicycle
You test the bell alone (quick), the brake together with the wheel (takes longer), and at the end you ride once around the block (takes longest). Many small tests, a few big ones.
:::

| Kind | Tests | Speed | How many |
|---|---|---|---|
| **Unit** | one function, rules | 1 ms | many |
| **Integration** | route + service + real database | 20 ms | **the most important ones** |
| **End to end** | everything, with a browser | seconds | a few |

For APIs, most mistakes sit *between* the parts: SQL, validation, status codes. So put the most effort into integration tests through HTTP.

```bash
npm install -D vitest supertest
npx vitest            # watches and repeats
npx vitest run        # once, for CI
```

## Testing rules

```js norun
import { describe, expect, it } from "vitest";
import { shipping } from "../src/orders/shipping.js";

describe("shipping costs", () => {
  it.each([
    [0, 490], [4999, 490], [5000, 0], [12000, 0],
  ])("for %i cents: %i", (total, expected) => {
    expect(shipping(total)).toBe(expected);
  });

  it("refuses negative totals", () => {
    expect(() => shipping(-1)).toThrow(RangeError);
  });
});
```

Test the **borders**: 4999 and 5000, empty list, 0, one too many.

## Testing the API

Since `createApp` gets its parts handed in and does not start a server (chapter 4), it is easy. Here with the test runner built into Node.js, so that the example runs without any setup:

```js local
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { Database } from "node:sqlite";
import express from "express";
import request from "supertest";

// ---- the app
function createApp({ db, mail }) {
  const app = express().use(express.json());
  app.use((req, res, next) => { req.userId = Number(req.get("X-User")) || null; next(); });
  app.post("/orders", (req, res) => {
    if (!req.userId) return res.status(401).json({ code: "login_required" });
    const { productId, quantity } = req.body ?? {};
    if (!Number.isInteger(quantity) || quantity < 1) return res.status(422).json({ code: "invalid_quantity" });
    const sold = db.prepare("UPDATE products SET stock = stock - ?1 WHERE id = ?2 AND stock >= ?1").run(quantity, productId);
    if (!sold.changes) return res.status(409).json({ code: "out_of_stock" });
    const order = db.prepare("INSERT INTO orders (user_id, product_id, quantity) VALUES (?, ?, ?) RETURNING *").get(req.userId, productId, quantity);
    mail.send(req.userId, "thanks");
    res.status(201).json(order);
  });
  app.get("/orders/:id", (req, res) => {
    const order = db.prepare("SELECT * FROM orders WHERE id = ? AND user_id = ?").get(req.params.id, req.userId);
    return order ? res.json(order) : res.status(404).json({ code: "not_found" });
  });
  return app;
}

// ---- helpers for the tests
let db, mail, api;
beforeEach(() => {
  db = new Database(":memory:");
  db.exec("CREATE TABLE products (id INTEGER PRIMARY KEY, stock INTEGER); CREATE TABLE orders (id INTEGER PRIMARY KEY, user_id INT, product_id INT, quantity INT)");
  db.exec("INSERT INTO products VALUES (1, 3)");
  mail = { sent: [], send(to) { this.sent.push(to); } };
  api = request(createApp({ db, mail }));
});
const order = (user, body) => api.post("/orders").set("X-User", String(user)).send(body);
const stock = () => db.prepare("SELECT stock FROM products").get().stock;

describe("orders", () => {
  it("creates an order, lowers the stock, sends a mail", async () => {
    const r = await order(7, { productId: 1, quantity: 2 });
    assert.equal(r.status, 201);
    assert.equal(stock(), 1);
    assert.deepEqual(mail.sent, [7]);
  });
  it("changes nothing if there is not enough", async () => {
    assert.equal((await order(7, { productId: 1, quantity: 4 })).body.code, "out_of_stock");
    assert.equal(stock(), 3);
    assert.equal(mail.sent.length, 0);
  });
  it("never sells more than there is", async () => {
    const codes = (await Promise.all(Array.from({ length: 6 }, (_, i) => order(i + 1, { productId: 1, quantity: 1 })))).map((r) => r.status);
    assert.deepEqual(codes.toSorted(), [201, 201, 201, 409, 409, 409]);
  });
  it("does not show foreign orders", async () => {
    const { body } = await order(7, { productId: 1, quantity: 1 });
    assert.equal((await api.get(`/orders/${body.id}`).set("X-User", "8")).status, 404);
  });
  for (const quantity of [0, -1, 1.5, "2", null, undefined])
    it(`refuses quantity ${quantity}`, async () => assert.equal((await order(7, { productId: 1, quantity })).status, 422));
});
```

```text noout
▶ orders
  ✔ creates an order, lowers the stock, sends a mail (24ms)
  ✔ changes nothing if there is not enough (3ms)
  ✔ never sells more than there is (6ms)
  ✔ does not show foreign orders (4ms)
  ✔ refuses quantity 0 (2ms)
  …
ℹ pass 10
ℹ fail 0
```

These tests know nothing about services and repositories. You can rebuild the whole inside, and they still say whether the API does the right thing.

:::tip The test that is always missing
For each route with an ID: "Another user gets 404." It takes three lines and prevents the most frequent security hole.
:::

## A real database

Do not replace the database with invented answers (mocks). Then you test your idea of SQL, not SQL. Take the same database as in production:

```js norun
import { PostgreSqlContainer } from "@testcontainers/postgresql";     // needs Docker

let container, pool;
beforeAll(async () => {
  container = await new PostgreSqlContainer("postgres:18").start();
  pool = new pg.Pool({ connectionString: container.getConnectionUri() });
  await migrate(pool);                                                // tests the migrations as well
}, 60_000);
beforeEach(() => pool.query("TRUNCATE orders, products RESTART IDENTITY CASCADE"));
afterAll(async () => { await pool.end(); await container.stop(); });
```

Without Docker: **PGlite** is PostgreSQL as a package that runs inside Node.js:

```js
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
await db.exec("CREATE TABLE products (id int PRIMARY KEY, stock int CHECK (stock >= 0)); INSERT INTO products VALUES (1, 3)");
const { rows } = await db.query("UPDATE products SET stock = stock - $1 WHERE id = 1 RETURNING stock", [2]);
console.log(rows);
await db.close();
```

```text
[ { stock: 1 } ]
```

Start each test with a clean state. Tests that depend on each other fail as soon as the order changes.

## Foreign services

```js norun
import { setupServer } from "msw/node";
import { http, HttpResponse } from "msw";

const server = setupServer(http.post("https://payments.example/charges", () => HttpResponse.json({ id: "ch_1" })));
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));       // no test may go onto the real network
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

it("answers 502 if the payment service is down", async () => {
  server.use(http.post("https://payments.example/charges", () => new HttpResponse(null, { status: 503 })));
  expect((await order(7, item)).status).toBe(502);
});
```

**MSW** catches `fetch` calls. Test the unpleasant cases above all: slow, 500, broken answer.

## Time and chance

`vi.useFakeTimers({ now: new Date("2026-05-01") })` and `vi.setSystemTime(…)` turn the clock. Even simpler: hand in the clock, `createService({ now = () => new Date() })`.

## Coverage and good habits

- `vitest run --coverage` shows which lines were never reached. Use it to **find gaps**, not as a goal: 100 % coverage does not mean that anything sensible is checked.
- A good test has three parts: prepare, do, check. Its name says what is expected.
- For each bug: first a test that shows it, then the repair.
- A test that sometimes fails is worse than none, because soon nobody looks any more. Usually it waits for a fixed time instead of for an event.

## In CI

```yaml
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
      - uses: actions/setup-node@v6
        with: { node-version: 26, cache: npm }
      - run: npm ci
      - run: npm run lint && npm run types
      - run: npx vitest run
```

## Practice

:::question Q1. Why are integration tests so valuable for APIs?
**Answer:** Most mistakes sit between the parts: SQL, validation, status codes, permissions. These tests check everything together.
:::

:::question Q2. Why not replace the database with a mock?
**Answer:** A mock says what you believe. It finds no mistakes in SQL, constraints or transactions.
:::

:::question Q3. How does a test make sure that two requests at the same time do not sell too much?
**Answer:** It sends several with `Promise.all` and checks how many succeeded and what the stock is.
:::

:::question Q4. What does a high coverage not tell you?
**Answer:** Whether the results are checked. It only shows which lines ran.
:::

:::question Q5. What should you do with a test that fails only sometimes?
**Answer:** Find the reason: time, order, shared data. Never simply repeat it until it is green.
:::

:::exercise Which tests?
`POST /coupons/:code/redeem`: valid from–to, at most 100 times, once per customer. List the tests.

**Solution**

Works; unknown code 404; not yet valid and expired 409 (with a fixed clock, exactly at the border as well); used up 409; second time by the same customer 409; without login 401; upper and lower case; **two requests at the same time by the same customer: only one succeeds**; the 100th and 101st at the same time.
:::

:::exercise Make it testable
```js norun
export async function dailyReport() {
  const orders = await db.query("SELECT … WHERE day = $1", [new Date()]);
  if (Math.random() < 0.5) await sendMail("boss@example.com", orders);
}
```

**Solution**

```js norun
export async function dailyReport({ db, mail, now = () => new Date(), random = Math.random }) {
  const orders = await db.query("SELECT … WHERE day = $1", [now()]);
  if (random() < 0.5) await mail.send("boss@example.com", orders);
}
```

Now a test can hand in a day, a chance and a mailbox. The normal call hardly changes.
:::

:::remember
- Most effort into tests through HTTP with a real database.
- Every test begins clean and stands alone.
- Test borders, foreign users and simultaneous requests.
- Foreign services with MSW; the unpleasant cases above all.
- For each bug a test.
:::
