# HTTP from Scratch

:::goals
- Build a server with nothing but Node.js
- Read paths, queries, headers and JSON
- Write a small router
- Call other services safely with fetch
:::

Later, you will use Express or Fastify. But whoever has once built it themselves knows what is happening behind them.

## A server

:::eli10 The snack bar window
A snack bar has a window. Somebody comes, says what they want, and gets something back through the window. Then the next one. `createServer` opens the window, and your function decides what is handed out.
:::

```js local
import { createServer } from "node:http";
import { once } from "node:events";

const server = createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  res.statusCode = 200;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ method: req.method, path: url.pathname, color: url.searchParams.get("color"), agent: req.headers["x-app"] }));
});
server.listen(0);
await once(server, "listening");
const base = `http://localhost:${server.address().port}`;

const r = await fetch(`${base}/products?color=red`, { headers: { "X-App": "demo" } });
console.log(r.status, r.headers.get("content-type"), await r.json());
server.close();
```

```text
200 application/json { method: 'GET', path: '/products', color: 'red', agent: 'demo' }
```

- `req` is a Readable stream, `res` a Writable one.
- Header names are always lower case in `req.headers`.
- Every request must be ended with `res.end()`. If you forget it, the client waits for ever.

## Reading the body

The body arrives in pieces. Always set a limit, otherwise somebody can fill your memory:

```js
import { Readable } from "node:stream";

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function readJson(req, limit = 100_000) {
  if (!/^application\/json\b/.test(req.headers["content-type"] ?? "")) throw new HttpError(415, "send JSON");
  const pieces = [];
  let size = 0;
  for await (const piece of req) {
    size += piece.length;
    if (size > limit) throw new HttpError(413, "too big");
    pieces.push(piece);
  }
  try { return JSON.parse(Buffer.concat(pieces).toString("utf8")); }
  catch { throw new HttpError(400, "broken JSON"); }
}

const fake = (text, type = "application/json") => Object.assign(Readable.from([Buffer.from(text)]), { headers: { "content-type": type } });
console.log(await readJson(fake('{"name":"tea"}')));
for (const [req, limit] of [[fake("{oops")], [fake("x".repeat(50)), 10], [fake("a=1", "text/plain")]])
  try { await readJson(req, limit); } catch (e) { console.log(e.status, e.message); }
```

```text
{ name: 'tea' }
400 broken JSON
413 too big
415 send JSON
```

## A router in 40 lines

```js local
import { createServer } from "node:http";
import { once } from "node:events";

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

function createApp() {
  const routes = [];
  const app = (req, res) => handle(req, res);
  for (const method of ["GET", "POST", "DELETE"])
    app[method.toLowerCase()] = (path, fn) => {
      const pattern = new RegExp("^" + path.replace(/:(\w+)/g, "(?<$1>[^/]+)") + "$");
      routes.push({ method, pattern, fn });
    };

  async function handle(req, res) {
    try {
      const url = new URL(req.url, "http://localhost");
      const fits = routes.filter((r) => r.pattern.test(url.pathname));
      if (!fits.length) throw new HttpError(404, "not found");
      const route = fits.find((r) => r.method === req.method);
      if (!route) { res.setHeader("Allow", fits.map((r) => r.method).join(", ")); throw new HttpError(405, "method not allowed"); }
      const body = req.method === "POST" ? JSON.parse(Buffer.concat(await req.toArray()).toString()) : undefined;
      const result = await route.fn({ params: route.pattern.exec(url.pathname).groups ?? {}, query: url.searchParams, body });
      send(res, result?.status ?? 200, result?.data ?? result);
    } catch (e) {
      if (!e.status) console.error(e);                       // unexpected: into the log, not to the client
      send(res, e.status ?? 500, { error: e.status ? e.message : "internal error" });
    }
  }
  const send = (res, status, data) => {
    res.writeHead(status, { "Content-Type": "application/json" }).end(data === undefined ? "" : JSON.stringify(data));
  };
  return app;
}

const app = createApp();
const products = new Map([[1, { id: 1, name: "tea" }]]);
app.get("/products", () => [...products.values()]);
app.get("/products/:id", ({ params }) => products.get(Number(params.id)) ?? (() => { throw new HttpError(404, "no such product"); })());
app.post("/products", ({ body }) => { const p = { id: products.size + 1, ...body }; products.set(p.id, p); return { status: 201, data: p }; });

const server = createServer(app).listen(0);
await once(server, "listening");
const base = `http://localhost:${server.address().port}`;
const call = async (method, path, body) => {
  const r = await fetch(base + path, { method, body: body && JSON.stringify(body) });
  console.log(method, path, r.status, await r.text());
};
await call("POST", "/products", { name: "mug" });
await call("GET", "/products/2");
await call("GET", "/products/9");
await call("DELETE", "/products/2");
server.close();
```

```text
POST /products 201 {"id":2,"name":"mug"}
GET /products/2 200 {"id":2,"name":"mug"}
GET /products/9 404 {"error":"no such product"}
DELETE /products/2 405 {"error":"method not allowed"}
```

That is the heart of every framework: a list of routes, the first fitting one is called, one place for errors.

## Calling others: fetch

```js local
import { createServer } from "node:http";
import { once } from "node:events";

let calls = 0;
const partner = createServer((req, res) => {
  calls++;
  if (req.url === "/slow") return;                                        // never answers
  if (calls < 3) return void res.writeHead(503, { "Retry-After": "0" }).end();
  res.writeHead(200, { "Content-Type": "application/json" }).end('{"rate": 1.08}');
}).listen(0);
await once(partner, "listening");
const base = `http://localhost:${partner.address().port}`;

async function getJson(url, { timeout = 200, attempts = 3 } = {}) {
  for (let n = 1; ; n++) {
    const r = await fetch(url, { signal: AbortSignal.timeout(timeout) });
    if (r.ok) return r.json();
    await r.body?.cancel();                                               // frees the connection
    if (n === attempts || ![429, 502, 503, 504].includes(r.status)) throw new Error(`${url} answered ${r.status}`);
    await new Promise((ok) => setTimeout(ok, 5 * 2 ** n * Math.random()));
  }
}

console.log(await getJson(`${base}/rate`), "after", calls, "calls");
try { await getJson(`${base}/slow`); } catch (e) { console.log(e.name); }
partner.closeAllConnections();
partner.close();
```

```text
{ rate: 1.08 } after 3 calls
TimeoutError
```

What many forget:

1. **`fetch` does not throw at 404 or 500.** Check `r.ok`.
2. **It has no short time limit.** Always hand in a `signal`.
3. **Read or cancel the body**, otherwise the connection remains occupied.
4. Connections are reused automatically (*keep-alive*).

## Time limits of the server

```js norun
server.headersTimeout = 10_000;       // headers must be complete by then
server.requestTimeout = 30_000;       // the whole request
server.keepAliveTimeout = 65_000;     // keep idle connections open; longer than the proxy in front
server.maxHeadersCount = 100;
```

They protect against clients that send one byte per second on purpose (*Slowloris*), and against rare 502 errors behind load balancers (volume 3).

## HTTPS and HTTP/2

`node:https` and `node:http2` exist, but in practice a proxy in front takes care of it (Caddy, Nginx, a load balancer). Your program then speaks simple HTTP on the inside.

## Practice

:::question Q1. What kind of objects are req and res?
**Answer:** `req` is a readable stream with method, address and headers; `res` a writable one.
:::

:::question Q2. Why does the body need a limit?
**Answer:** Otherwise a client could send gigabytes and fill the memory of the server.
:::

:::question Q3. Does fetch throw an error with status 500?
**Answer:** No, only if the connection itself fails. You have to check `response.ok`.
:::

:::question Q4. What does the server answer if the address exists but not the method?
**Answer:** 405 with the header `Allow`, which lists the permitted methods.
:::

:::question Q5. What happens if you forget res.end()?
**Answer:** The client waits until its time limit, and the connection stays occupied.
:::

:::exercise A middleware
Extend the idea of the router by functions that run before each route: `app.use(async (ctx, next) => …)`. Write only the function that puts a list of them together.

**Solution**

```js
const compose = (middlewares, last) => (ctx) => {
  const run = async (i) => (i === middlewares.length ? last(ctx) : middlewares[i](ctx, () => run(i + 1)));
  return run(0);
};

const timing = async (ctx, next) => { ctx.log.push("start"); const r = await next(); ctx.log.push("end"); return r; };
const auth = async (ctx, next) => (ctx.user ? next() : { status: 401 });

const handler = compose([timing, auth], async (ctx) => { ctx.log.push("route"); return { status: 200 }; });
for (const user of ["ana", null]) {
  const ctx = { user, log: [] };
  console.log(await handler(ctx), ctx.log.join(" > "));
}
```

```text
{ status: 200 } start > route > end
{ status: 401 } start > end
```

Like the layers of an onion: from outside to the inside and back out again.
:::

:::exercise Deliver a file safely
What must you pay attention to if you deliver files from a folder `public/`?

**Solution**

Resolve the path and check whether it stays inside the folder (`..`); decode `%2e%2e`; no hidden files; the right `Content-Type`; send as a stream; 404 if it does not exist; `ETag` or `Last-Modified` for caching; only GET and HEAD. That is quite a lot, and that is why one takes `express.static`, or lets the proxy do it.
:::

:::remember
- `createServer((req, res) => …)`: the basis of all frameworks.
- Body in pieces, with a limit; one place for errors.
- `fetch`: check `ok`, hand in a time limit, read or cancel the body.
- Set the time limits of the server.
- HTTPS is done by a proxy in front.
:::
