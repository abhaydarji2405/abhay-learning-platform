# Validation

:::goals
- Check all input with Zod
- Convert text from queries into numbers and dates
- Send only allowed fields
- Get types and documentation from the same schema
:::

## The doorman

:::eli10 The invitation list
At a party, a doorman looks at everybody: is the name on the list? No muddy shoes? Whoever is in the room has been checked, and nobody has to ask again. Validation is the doorman of your program.
:::

`req.body` can be anything. Without a check, you get errors deep in the program, or worse: wrong data in the database. **Zod** describes how data should look and checks them:

```js local
import { z } from "zod";

const NewProduct = z.strictObject({
  name: z.string().trim().min(1).max(100),
  priceCents: z.int().positive().max(10_000_000),
  tags: z.array(z.string().min(1)).max(10).default([]),
  kind: z.enum(["food", "book", "other"]),
});

console.log(NewProduct.parse({ name: "  Green tea ", priceCents: 450, kind: "food" }));

const r = NewProduct.safeParse({ name: "", priceCents: 4.5, kind: "car", isAdmin: true });
for (const issue of r.error.issues) console.log(issue.path.join(".") || "(root)", "|", issue.message);
```

```text
{ name: 'Green tea', priceCents: 450, tags: [], kind: 'food' }
name | Too small: expected string to have >=1 characters
priceCents | Invalid input: expected int, received number
kind | Invalid option: expected one of "food"|"book"|"other"
(root) | Unrecognized key: "isAdmin"
```

- `parse` throws, `safeParse` returns a result.
- The return value is **cleaned**: spaces removed, defaults filled in. Go on working only with this one.
- `strictObject` refuses unknown fields. `object` simply removes them.

## Values from the address are text

```js local
import { z } from "zod";

const ListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  sort: z.enum(["name", "-name", "created_at", "-created_at"]).default("-created_at"),
  in_stock: z.stringbool().optional(),
  since: z.iso.datetime().transform((s) => new Date(s)).optional(),
});

console.log(ListQuery.parse({ limit: "5", in_stock: "false", since: "2026-05-01T00:00:00Z" }));
console.log(ListQuery.safeParse({ limit: "500" }).error.issues[0].message);
console.log("trap:", Boolean("false"), z.coerce.boolean().parse("false"));
```

```text
{
  limit: 5,
  sort: '-created_at',
  in_stock: false,
  since: 2026-05-01T00:00:00.000Z
}
Too big: expected number to be <=100
trap: true true
```

The last line shows a well-known trap: `Boolean("false")` is `true`, because the text is not empty. Take `z.stringbool()`.

## As a middleware

```js local
import express from "express";
import request from "supertest";
import { z } from "zod";

const validate = (schemas) => (req, res, next) => {
  const errors = [], valid = {};
  for (const [part, schema] of Object.entries(schemas)) {
    const r = schema.safeParse(req[part]);
    if (r.success) valid[part] = r.data;
    else errors.push(...r.error.issues.map((i) => ({ in: part, pointer: "/" + i.path.join("/"), code: i.code, detail: i.message })));
  }
  if (errors.length) return res.status(422).json({ code: "validation_failed", errors });
  req.valid = valid;                                              // req.query cannot be overwritten in Express 5
  next();
};

const Id = z.object({ id: z.coerce.number().int().positive() });
const Change = z.strictObject({ name: z.string().min(1).optional(), note: z.string().nullable().optional() })
  .refine((o) => Object.keys(o).length > 0, "send at least one field");

const app = express().use(express.json());
app.patch("/products/:id", validate({ params: Id, body: Change }), (req, res) => res.json(req.valid));

const api = request(app);
console.log((await api.patch("/products/7").send({ note: null })).body);
console.log(JSON.stringify((await api.patch("/products/x").send({ name: "" })).body, null, 1));
```

```text
{ params: { id: 7 }, body: { note: null } }
{
 "code": "validation_failed",
 "errors": [
  {
   "in": "params",
   "pointer": "/id",
   "code": "invalid_type",
   "detail": "Invalid input: expected number, received NaN"
  },
  {
   "in": "body",
   "pointer": "/name",
   "code": "too_small",
   "detail": "Too small: expected string to have >=1 characters"
  }
 ]
}
```

`optional()` = may be missing, `nullable()` = may be `null`. With PATCH, this difference is important: missing means "do not change", `null` means "empty it".

## Rules over several fields

```js local
import { z } from "zod";

const Booking = z.object({ from: z.iso.date(), to: z.iso.date(), guests: z.int().min(1) })
  .refine((b) => b.to > b.from, { path: ["to"], message: "must be after the arrival" });

const Payment = z.discriminatedUnion("type", [
  z.object({ type: z.literal("card"), token: z.string().startsWith("tok_") }),
  z.object({ type: z.literal("invoice"), vatId: z.string().min(5) }),
]);

console.log(Booking.safeParse({ from: "2026-07-04", to: "2026-07-01", guests: 2 }).error.issues[0]);
console.log(Payment.parse({ type: "card", token: "tok_123" }), Payment.safeParse({ type: "invoice" }).success);
```

```text
{
  code: 'custom',
  path: [ 'to' ],
  message: 'must be after the arrival'
}
{ type: 'card', token: 'tok_123' } false
```

Dates as text in the form `YYYY-MM-DD` can be compared directly.

What does **not** belong into the schema: "Is this e-mail still free?" That is a question for the database, and between asking and storing, somebody else can be faster. A `UNIQUE` rule decides.

## Answers have a schema, too

:::warning Do not send whole rows
`res.json(user)` sends **everything** that is in the object, today `password_hash`, tomorrow the new column `internal_note`.
:::

```js local
import { z } from "zod";

const PublicUser = z.object({ id: z.number(), name: z.string(), createdAt: z.date().transform((d) => d.toISOString()) });
const row = { id: 7, name: "Ana", password_hash: "$argon2id$…", createdAt: new Date("2026-05-01T08:00:00Z") };
console.log(PublicUser.parse(row));
```

```text
{ id: 7, name: 'Ana', createdAt: '2026-05-01T08:00:00.000Z' }
```

`z.object` removes all other fields. So nothing gets out by mistake.

## One schema, three uses

```mermaid
flowchart LR
  S["Zod schema"] --> V["Checking at run time"]
  S --> T["TypeScript type: z.infer"]
  S --> J["JSON Schema for OpenAPI"]
```

```js local
import { z } from "zod";

const Product = z.object({ id: z.int(), name: z.string().max(100), note: z.string().nullable() });
const { $schema, ...schema } = z.toJSONSchema(Product);
console.log(JSON.stringify(schema));
```

```text
{"type":"object","properties":{"id":{"type":"integer","minimum":-9007199254740991,"maximum":9007199254740991},"name":{"type":"string","maxLength":100},"note":{"type":["string","null"]}},"required":["id","name","note"],"additionalProperties":false}
```

In TypeScript: `type Product = z.infer<typeof Product>`. You write everything only once.

Others do the same: **Valibot** (small, good for browsers), **ArkType**, **TypeBox** (is directly JSON Schema, popular with Fastify), **Ajv** (JSON Schema, very fast). Many libraries understand all of them through the common interface *Standard Schema*.

## Settings

Check environment variables at the start, too. Then the program stops at once with a clear message, and not at midnight with the first mail:

```js local
import { z } from "zod";

const Env = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  SESSION_SECRET: z.string().min(32),
});

const r = Env.safeParse({ PORT: "8080", DATABASE_URL: "postgres://app@db/shop", SESSION_SECRET: "short" });
console.log(r.success ? r.data : z.prettifyError(r.error));
```

```text
✖ Too small: expected string to have >=32 characters
  → at SESSION_SECRET
```

## Practice

:::question Q1. What is the difference between parse and safeParse?
**Answer:** `parse` throws an error, `safeParse` returns `{ success, data }` or `{ success, error }`.
:::

:::question Q2. Why work on with the result of parse and not with req.body?
**Answer:** It is cleaned: trimmed, converted, with defaults and without unknown fields.
:::

:::question Q3. What is the trap with z.coerce.boolean()?
**Answer:** Every non-empty text becomes `true`, also "false". Take `z.stringbool()`.
:::

:::question Q4. What is the difference between optional and nullable?
**Answer:** `optional`: the field may be missing. `nullable`: the value may be `null`.
:::

:::question Q5. Why validate answers as well?
**Answer:** So that no secret or internal fields get out, not even if a new column is added later.
:::

:::exercise An order
Schema for an order: 1 to 50 items with `productId` (UUID) and `quantity` (1 to 99), no product twice, optional voucher code (upper case letters and digits, 4 to 12).

**Solution**

```js local
import { z } from "zod";

const Order = z.strictObject({
  items: z.array(z.strictObject({ productId: z.uuid(), quantity: z.int().min(1).max(99) })).min(1).max(50)
    .refine((items) => new Set(items.map((i) => i.productId)).size === items.length, "each product only once"),
  voucher: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{4,12}$/).optional(),
});

const id = "0192f0c4-7b1e-7c55-9d0a-3f2a1b9c8d7e";
console.log(Order.parse({ items: [{ productId: id, quantity: 2 }], voucher: " spring26 " }).voucher);
console.log(Order.safeParse({ items: [{ productId: id, quantity: 2 }, { productId: id, quantity: 1 }] }).error.issues[0].message);
```

```text
SPRING26
each product only once
```

The price is deliberately missing: the server looks it up. Never trust a price from the client.
:::

:::exercise Which errors get through?
`z.object({ age: z.number() })` with `{ age: NaN }`, `{ age: "5" }`, `{ age: -3 }`, `{ age: 1e308 }`.

**Solution**

```js local
import { z } from "zod";
const S = z.object({ age: z.number() });
for (const age of [NaN, "5", -3, 1e308]) console.log(age, S.safeParse({ age }).success);
console.log(z.int().min(0).max(130).safeParse(-3).success);
```

```text
NaN false
5 false
-3 true
1e+308 true
false
```

The type alone is not enough: −3 and giant numbers pass. Always ask for the sensible limits: `z.int().min(0).max(130)`.
:::

:::remember
- Check everything from outside: body, query, params, settings.
- Go on working only with the checked result.
- `coerce` for queries, `stringbool` for yes/no.
- Own schemas for the output; never send whole rows.
- One schema: check, types, documentation.
:::
