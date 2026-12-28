# Backends: Node.js, Express and Databases

:::goals
- Set up a typed Node.js service
- Type Express handlers, middleware and errors
- Validate requests with one reusable helper
- Get typed results from a database
- Share types between backend and frontend
:::

## A typed service

:::eli10 The restaurant kitchen
Orders come in through the window. The first cook checks the slip: is it readable, do we have that dish? After that, everybody in the kitchen can rely on it. A backend works in the same way: check the order at the window, and cook without doubts.
:::

```bash
npm init -y && npm pkg set type=module
npm install express zod
npm install --save-dev typescript @types/node @types/express
```

```json
{
  "scripts": {
    "dev": "node --watch --env-file=.env src/server.ts",
    "start": "node src/server.ts",
    "typecheck": "tsc --noEmit",
    "test": "node --test"
  }
}
```

With a current Node.js you need no build step. For the configuration, use the one for direct execution from the previous chapters (`nodenext`, `erasableSyntaxOnly`, `types: ["node"]`).

```mermaid
flowchart LR
  A["Route: validates"] --> B["Service: rules"]
  B --> C["Repository: SQL"]
  C --> D["Database"]
```

## Express handlers

```ts
import express from "express";

const app = express();
app.use(express.json());

app.get("/users/:id", (req, res) => {
  const { id } = req.params; // the name comes from the path
  //      ^? const id: string
  const verbose = req.query.verbose === "1"; // query values can be text, lists or objects
  res.json({ id, verbose });
});

app.post("/users", (req, res) => {
  const body = req.body; // any: nobody has checked it
  //    ^? const body: any
  res.status(201).json(body);
});
export { app };
```

`req.params` is inferred from the path. `req.body` is `any`, and this is the weak point of every Express app. You will often see the type parameters of `Request<Params, ResBody, ReqBody>`. They are only claims. Validate instead.

## One helper that validates

```ts
import express, { type RequestHandler } from "express";
import { z } from "zod";

type Schemas<P, Q, B> = { params?: z.ZodType<P>; query?: z.ZodType<Q>; body?: z.ZodType<B> };
type Input<P, Q, B> = { params: P; query: Q; body: B };

function route<Out, P = unknown, Q = unknown, B = unknown>(
  schemas: Schemas<P, Q, B>,
  handler: (input: Input<P, Q, B>) => Promise<Out> | Out,
): RequestHandler {
  return async (req, res) => {
    const input = z.object({
      params: schemas.params ?? z.unknown(),
      query: schemas.query ?? z.unknown(),
      body: schemas.body ?? z.unknown(),
    }).safeParse(req);
    if (!input.success) {
      res.status(400).json({ error: "Invalid request", issues: input.error.issues });
      return;
    }
    res.json(await handler(input.data as Input<P, Q, B>));
  };
}

const app = express();
app.post(
  "/orders/:id/items",
  route(
    {
      params: z.object({ id: z.coerce.number().int() }),
      body: z.object({ productId: z.string(), qty: z.number().int().min(1) }),
    },
    ({ params, body }) => ({ order: params.id + 1, line: `${body.qty} x ${body.productId}` }),
    //  ^? (parameter) params: {
    //         id: number;
    //     }
  ),
);
export { app };
```

The handler receives checked data, returns a plain value and does not know Express. So you can test it without a server. Frameworks such as Hono, Fastify and Elysia have this built in. If you start a new project, look at them.

In Express 5, rejected promises from async handlers reach the error middleware automatically. In Express 4, you had to catch them yourself.

## Middleware that adds data

```ts
import type { NextFunction, Request, Response } from "express";

export type User = { id: string; role: "admin" | "member" };

declare module "express-serve-static-core" {
  interface Request {
    user?: User; // optional, because it is only there after `authenticate`
  }
}

export function authenticate(req: Request, res: Response, next: NextFunction) {
  const token = req.get("authorization")?.replace(/^Bearer /, "");
  if (token !== "secret") {
    res.status(401).json({ error: "Please sign in" });
    return;
  }
  req.user = { id: "1", role: "admin" };
  next();
}

/** For handlers behind `authenticate`: throws if someone forgot the middleware. */
export function currentUser(req: Request): User {
  if (!req.user) throw new Error("authenticate is missing on this route");
  return req.user;
}
```

Do not declare `user: User` as required. It would be false for all public routes. The small function `currentUser` gives you the certain type where you need it.

## Error handling

```ts
import type { ErrorRequestHandler } from "express";

export class HttpError extends Error {
  constructor(readonly status: 400 | 401 | 403 | 404 | 409, message: string) {
    super(message);
  }
}

// Express recognises error handlers by their four parameters
export const errorHandler: ErrorRequestHandler = (err: unknown, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  console.error(req.method, req.path, err);
  res.status(500).json({ error: "Internal error" }); // no details for the outside
};
```

`erasableSyntaxOnly` does not allow `readonly status` in the constructor. With direct execution, write the field out.

## Databases

A database driver knows nothing about your tables. Its result type is a claim:

```ts nocheck norun
const { rows } = await pool.query<User>("select * from users"); // User is only believed
```

Three levels of safety:

| Approach | How it gets the types | Examples |
|---|---|---|
| Write them yourself | A claim, or a schema for each query | `pg` plus Zod |
| Generated from the database or schema | Always as fresh as the last generation | Prisma, Kysely with codegen, pgtyped, SafeQL |
| Schema in TypeScript | Tables are defined in code, and types are inferred | Drizzle |

Here is the idea behind Drizzle and Kysely in small. The table is a value, and the row type is derived:

```ts
type Column<T> = { type: string; parse: (v: unknown) => T };
const int: Column<number> = { type: "integer", parse: Number };
const text: Column<string> = { type: "text", parse: String };
const nullable = <T>(c: Column<T>): Column<T | null> => ({
  type: c.type,
  parse: (v) => (v === null || v === undefined ? null : c.parse(v)),
});

type Table = Record<string, Column<unknown>>;
type Row<T extends Table> = { [K in keyof T]: ReturnType<T[K]["parse"]> };

const users = { id: int, name: text, bio: nullable(text) } satisfies Table;
type User = Row<typeof users>;
//   ^? type User = {
//          id: number;
//          name: string;
//          bio: string | null;
//      }

function select<T extends Table, K extends keyof T & string>(table: T, columns: readonly K[], raw: Record<string, unknown>[]) {
  return raw.map((r) =>
    Object.fromEntries(columns.map((c) => [c, table[c].parse(r[c])])) as Pick<Row<T>, K>);
}
const rows = select(users, ["id", "bio"], [{ id: "7", name: "Ana", bio: null }]);
//    ^? const rows: Pick<Row<{
//           id: Column<number>;
//           name: Column<string>;
//           bio: Column<string | null>;
//       }>, "id" | "bio">[]
console.log(rows);
```

```text
[ { id: 7, bio: null } ]
```

:::warning Types do not protect from SQL injection
`` `select * from users where name = '${name}'` `` has the perfectly correct type `string`. Always use parameters: `query("… where name = $1", [name])`.
:::

Two more traps: `bigint` and `numeric` columns arrive as **strings** from `pg`, and dates arrive as `Date` or as text, depending on the driver.

## Separate the inside from the outside

```ts
type UserRow = { id: number; email: string; password_hash: string; created_at: Date };
type PublicUser = { id: number; email: string; since: string };

const toPublic = (row: UserRow): PublicUser => ({
  id: row.id,
  email: row.email,
  since: row.created_at.toISOString().slice(0, 10),
});

// Structural typing allows this, and it leaks the hash:
const leak = (row: UserRow): Pick<UserRow, "id" | "email"> => row;

const row: UserRow = { id: 1, email: "a@b.c", password_hash: "x", created_at: new Date(0) };
console.log(JSON.stringify(toPublic(row)));
console.log(JSON.stringify(leak(row)));
```

```text
{"id":1,"email":"a@b.c","since":"1970-01-01"}
{"id":1,"email":"a@b.c","password_hash":"x","created_at":"1970-01-01T00:00:00.000Z"}
```

The type of `leak` looks safe, but types do not remove properties. **Build a new object** for everything that leaves the server.

## Sharing types with the frontend

| Situation | Way |
|---|---|
| Backend and frontend in one repository, both TypeScript | A shared package with schemas; or tRPC, Hono RPC |
| Different teams or languages | OpenAPI, with generated types on both sides |
| Next.js | Server components and Server Functions |

A shared schema is worth more than a shared type: the server validates with it, the client infers its types from it, and forms use it for their messages.

```ts
import { z } from "zod";

// packages/contract/src/users.ts
export const CreateUser = z.object({ name: z.string().min(2), email: z.email() });
export type CreateUser = z.infer<typeof CreateUser>;

// JSON has no Date, no Map and no undefined: describe what is on the wire
export const UserResponse = z.object({
  id: z.number(),
  name: z.string(),
  createdAt: z.iso.datetime(),
});
export type UserResponse = z.infer<typeof UserResponse>;
```

## Practice

:::question Q1. What type does `req.body` have in Express, and what do you do about it?
**Answer:** `any`. Validate it with a schema, and work with the result only.
:::

:::question Q2. Is `Request<{}, {}, CreateUser>` a validation?
**Answer:** No. It is a claim to the compiler. At runtime the body can be anything.
:::

:::question Q3. Why is `user` optional in the extended `Request`?
**Answer:** The interface applies to all routes, also those without authentication. A required property would be a lie there.
:::

:::question Q4. Why can `Pick<UserRow, "id">` as a return type still leak the password hash?
**Answer:** The type does not change the object. If you return the row itself, all of its fields are in the JSON. Create a new object with the allowed fields.
:::

:::question Q5. Does the type argument in `pool.query<User>()` check the query?
**Answer:** No, it is only believed. Use generated types, a query builder with a schema, or validate the rows.
:::

:::question Q6. What must you consider about dates in shared types?
**Answer:** JSON turns a `Date` into text. The type on the wire is `string`, and the client converts it if needed.
:::

:::exercise Pagination with a schema
Read `?page=2&size=50` with limits and defaults, and build the SQL parts with parameters.

**Solution**

```ts
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

function readPage(query: Record<string, unknown>): { limit: number; offset: number } {
  const int = (v: unknown, fallback: number) => {
    const n = Number(v);
    return typeof v === "string" && Number.isInteger(n) ? n : fallback;
  };
  const limit = clamp(int(query.size, 20), 1, 100);
  const page = clamp(int(query.page, 1), 1, 10_000);
  return { limit, offset: (page - 1) * limit };
}
const { limit, offset } = readPage({ page: "2", size: "500" });
console.log({
  text: "select id from users order by id limit $1 offset $2",
  values: [limit, offset],
});
```

```text
{
  text: 'select id from users order by id limit $1 offset $2',
  values: [ 100, 100 ]
}
```

With Zod: `z.coerce.number().int().min(1).max(100).catch(20)`. The upper limit protects the database from `size=1000000`.
:::

:::exercise Role check as a typed middleware factory
Write `requireRole(...roles)`, where only known roles are allowed.

**Solution**

```ts
import type { RequestHandler } from "express";

const ROLES = ["admin", "editor", "member"] as const;
type Role = (typeof ROLES)[number];

declare module "express-serve-static-core" {
  interface Request {
    account?: { id: string; role: Role };
  }
}

export function requireRole(...allowed: [Role, ...Role[]]): RequestHandler {
  return (req, res, next) => {
    if (!req.account) res.status(401).json({ error: "Please sign in" });
    else if (!allowed.includes(req.account.role))
      res.status(403).json({ error: "Not allowed" });
    else next();
  };
}
export const adminOnly = requireRole("admin");
// Error: Expected at least 1 arguments, but got 0.
export const nobody = requireRole();
```

The tuple type `[Role, ...Role[]]` requires at least one role. An empty list would silently lock out everybody.
:::

:::exercise A typed service without Express
Write a function `createOrder` that receives its dependencies as parameters, so that it can be tested without a database.

**Solution**

```ts
type Product = { id: string; cents: number; stock: number };
type Deps = {
  findProduct: (id: string) => Promise<Product | undefined>;
  saveOrder: (order: { productId: string; qty: number; cents: number }) => Promise<string>;
};
type CreateOrderResult =
  | { status: "created"; id: string; cents: number }
  | { status: "unknown-product" }
  | { status: "out-of-stock"; available: number };

const createOrder =
  (deps: Deps) =>
  async (productId: string, qty: number): Promise<CreateOrderResult> => {
    const product = await deps.findProduct(productId);
    if (!product) return { status: "unknown-product" };
    if (product.stock < qty) return { status: "out-of-stock", available: product.stock };
    const cents = product.cents * qty;
    return {
      status: "created",
      id: await deps.saveOrder({ productId, qty, cents }),
      cents,
    };
  };

const order = createOrder({
  findProduct: async (id) => (id === "tea" ? { id, cents: 450, stock: 3 } : undefined),
  saveOrder: async () => "o-1",
});
console.log(await order("tea", 2), await order("tea", 9), await order("gold", 1));
```

```text
{ status: 'created', id: 'o-1', cents: 900 } { status: 'out-of-stock', available: 3 } { status: 'unknown-product' }
```

The route translates the union into status codes 201, 404 and 409. The rules stay free from HTTP.
:::

:::remember
- `req.body` is `any`: validate it at the route, and write handlers without Express.
- Add request properties as optional, and read them with a function that throws.
- Type arguments of database drivers are claims. Prefer generated or inferred types.
- Build a new object for each response. Types do not remove secrets.
- Share schemas, not just types, and describe what JSON can really carry.
:::
