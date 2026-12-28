# Fastify

:::goals
- Build an API with Fastify 5
- Use schemas for input and output
- Organise code with plugins and hooks
- Decide between Express, Fastify and others
:::

## The kit with more parts

:::eli10 Two kits for a tree house
The first kit has boards and nails; you decide on everything else. The second one also has a railing, a ladder, a roof and a plan. You are ready faster and it is safer, but you have to read the plan. Express is the first one, Fastify the second.
:::

Fastify brings along: validation, fast JSON output, logging, plugins, and a test function.

```js local
import Fastify from "fastify";

const app = Fastify({ logger: false });                  // true: JSON logs with pino

app.get("/products/:id", async (request, reply) => {
  if (request.params.id === "9") return reply.code(404).send({ code: "not_found" });
  return { id: request.params.id, name: "tea" };          // simply return it
});

const r = await app.inject("/products/7");                // a test request without a port
console.log(r.statusCode, r.json());
console.log((await app.inject("/products/9")).statusCode);

await app.listen({ port: 0 });                            // for real: { port: 3000, host: "0.0.0.0" }
console.log("listening:", app.server.listening);
await app.close();
```

```text
200 { id: '7', name: 'tea' }
404
listening: true
```

- Routes are `async` and **return** the answer.
- `host: "0.0.0.0"` is needed in containers; the default is only reachable on the same computer.

## Schemas

Input and output are described with JSON Schema:

```js local
import Fastify from "fastify";

const app = Fastify();
app.post("/products", {
  schema: {
    body: {
      type: "object", required: ["name", "priceCents"], additionalProperties: false,
      properties: { name: { type: "string", minLength: 1, maxLength: 100 }, priceCents: { type: "integer", minimum: 1 } },
    },
    querystring: { type: "object", properties: { notify: { type: "boolean", default: false } } },
    response: { 201: { type: "object", properties: { id: { type: "integer" }, name: { type: "string" } } } },
  },
}, async (request, reply) => {
  reply.code(201);
  return { id: 1, ...request.body, internal_margin: 0.4, notify: request.query.notify };
});

const send = (payload, url = "/products") => app.inject({ method: "POST", url, payload });
const ok = await send({ name: "tea", priceCents: 450 });
console.log(ok.statusCode, ok.body);
const bad = await send({ name: "", priceCents: 4 });
console.log(bad.statusCode, bad.json().message);
console.log((await send({ name: "tea", priceCents: "450" })).statusCode, "text was converted into a number");
```

```text
201 {"id":1,"name":"tea"}
400 body/name must NOT have fewer than 1 characters
201 text was converted into a number
```

Two things happen at the same time: `response` prevents that `internal_margin` gets out, **and** makes the JSON output faster, because a fitting function is created in advance.

Fastify converts simple types (`"450"` → `450`) and removes unknown fields when `additionalProperties: false` is set. If you prefer an error, set `ajv: { customOptions: { removeAdditional: false, coerceTypes: false } }`.

:::warning Never take schemas from users
Schemas are turned into program code. They must always come from your own source code.
:::

With Zod instead of JSON Schema: the package `fastify-type-provider-zod`. In TypeScript, the types of `request.body` then come along by themselves.

## Hooks: the stations

```mermaid
flowchart LR
  A["onRequest"] --> B["preParsing"] --> C["preValidation"] --> D["preHandler"] --> E["Your route"] --> F["preSerialization"] --> G["onSend"] --> H["onResponse"]
  E -. error .-> X["onError, setErrorHandler"]
```

```js local
import Fastify from "fastify";

const app = Fastify({ genReqId: (req) => req.headers["x-request-id"] ?? crypto.randomUUID() });
app.decorateRequest("user", null);

app.addHook("onRequest", async (request, reply) => {
  reply.header("X-Request-ID", request.id);
  const token = request.headers.authorization?.replace("Bearer ", "");
  if (token === "ana-token") request.user = { id: 1, role: "customer" };
});

const requireUser = async (request, reply) => { if (!request.user) return reply.code(401).send({ code: "login_required" }); };
app.get("/me", { preHandler: requireUser }, async (request) => request.user);

app.setErrorHandler((error, request, reply) => {
  const status = error.statusCode ?? 500;
  if (status >= 500) console.log("LOG", request.id, error.message);
  reply.code(status).send({ code: status >= 500 ? "internal" : error.code, request_id: request.id });
});
app.get("/bug", async () => { throw new Error("secret detail"); });

console.log((await app.inject("/me")).statusCode, (await app.inject({ url: "/me", headers: { authorization: "Bearer ana-token" } })).json());
console.log((await app.inject({ url: "/bug", headers: { "x-request-id": "r7" } })).body);
```

```text
401 { id: 1, role: 'customer' }
LOG r7 secret detail
{"code":"internal","request_id":"r7"}
```

## Plugins: rooms with walls

:::eli10 Rooms in a house
What you hang up in your room is only visible there. What hangs in the hall is seen by everybody. A plugin in Fastify is such a room.
:::

```js local
import Fastify from "fastify";

const app = Fastify();
app.decorate("db", { products: ["tea", "mug"] });                    // in the hall: visible everywhere

app.register(async (shop) => {
  shop.get("/products", async () => shop.db.products);
}, { prefix: "/v1" });

app.register(async (admin) => {
  admin.addHook("onRequest", async (req, reply) => { if (req.headers["x-role"] !== "admin") reply.code(403).send({ code: "forbidden" }); });
  admin.get("/stats", async () => ({ orders: 118 }));
}, { prefix: "/admin" });

console.log((await app.inject("/v1/products")).json(), (await app.inject("/admin/stats")).statusCode);
```

```text
[ 'tea', 'mug' ] 403
```

The hook applies only to `/admin`. In Express, you have to look after such separation yourself. If a plugin should also be valid outside (such as a database connection), wrap it with `fastify-plugin`.

Official plugins: `@fastify/helmet`, `@fastify/cors`, `@fastify/rate-limit`, `@fastify/jwt`, `@fastify/cookie`, `@fastify/multipart`, `@fastify/websocket`, `@fastify/swagger` (creates OpenAPI from your schemas), `@fastify/autoload` (loads a whole folder of plugins).

## Express, Fastify or …?

| | Express 5 | Fastify 5 | Hono 4 | NestJS 11 |
|---|---|---|---|---|
| Idea | small, free | fast, with schemas | small, runs everywhere, also at the edge | large structure |
| Validation | choose yourself | built in | small additional package | built in |
| Known by | everybody | many | growing | many big teams |
| Take it if | team knows it, many examples | new API in Node.js | Workers, Deno, Bun | big team, fixed structure |

Speed is rarely the reason: usually, the database takes ten times longer than the framework. For a **new** API, Fastify is a very good choice. The next chapters show the database parts independently of the framework.

## Practice

:::question Q1. How do you answer in Fastify?
**Answer:** The async route returns the value. For another status: `reply.code(201)`.
:::

:::question Q2. Which two advantages does the response schema have?
**Answer:** Only the listed fields get out, and the output is faster.
:::

:::question Q3. What does app.inject do?
**Answer:** It sends a request to the app without opening a port, ideal for tests.
:::

:::question Q4. What does encapsulation of plugins mean?
**Answer:** Hooks and additions of a plugin apply only inside it and below, not next to it.
:::

:::question Q5. Why can the server not be reached in the container?
**Answer:** By default, it listens only on the inside (`localhost`). Set `host: "0.0.0.0"`.
:::

:::exercise Pages
Route `GET /items?limit=&after=` with a schema: `limit` 1 to 100, default 20. Data: the numbers 1 to 250.

**Solution**

```js local
import Fastify from "fastify";

const app = Fastify();
const items = Array.from({ length: 250 }, (_, i) => ({ id: i + 1 }));
app.get("/items", {
  schema: { querystring: { type: "object", properties: {
    limit: { type: "integer", minimum: 1, maximum: 100, default: 20 }, after: { type: "integer", minimum: 0, default: 0 } } } },
}, async ({ query: { limit, after } }) => {
  const rows = items.filter((i) => i.id > after).slice(0, limit + 1);
  return { items: rows.slice(0, limit), next: rows.length > limit ? rows[limit - 1].id : null };
});

console.log((await app.inject("/items?limit=2&after=3")).body, (await app.inject("/items?limit=500")).statusCode, (await app.inject("/items?after=248")).body);
```

```text
{"items":[{"id":4},{"id":5}],"next":5} 400 {"items":[{"id":249},{"id":250}],"next":null}
```
:::

:::exercise Move from Express
Which parts of an Express app can stay when you switch to Fastify, if you kept to chapter 4?

**Solution**

Service, repository, configuration, schemas (Zod with the type provider) and database remain unchanged. New are the routes (short), the middleware as hooks or plugins, and the error handler. That is exactly the advantage of layers. Both can even run side by side for a while: `@fastify/express` or a proxy that sends some paths to the new app.
:::

:::remember
- Return values, schemas for input and output, `inject` for tests.
- Hooks instead of middleware, plugins with walls.
- `response` schemas protect and speed up.
- `host: "0.0.0.0"` in containers.
- The framework is interchangeable if the layers are separate.
:::
