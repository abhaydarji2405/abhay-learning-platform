# OpenAPI, Documentation and Design Review

:::goals
- Read and write an OpenAPI description
- Know what can be made from it
- Write documentation that people like
- Check an API design with a list
- Put everything together in one example
:::

## A description that programs can read

:::eli10 The building plan
From a building plan, the bricklayer knows where the wall goes, the electrician where the sockets are, and the buyer how big the kitchen is. One plan, many readers. OpenAPI is the building plan of an API.
:::

```yaml
openapi: 3.1.1
info: { title: Shop API, version: 1.4.0 }
servers: [{ url: https://api.shop.example/v1 }]
security: [{ bearer: [] }]
paths:
  /products/{product_id}:
    get:
      operationId: getProduct
      summary: Read one product
      tags: [Products]
      parameters:
        - { name: product_id, in: path, required: true, schema: { type: string } }
      responses:
        "200":
          description: The product
          content:
            application/json:
              schema: { $ref: "#/components/schemas/Product" }
        "404": { $ref: "#/components/responses/NotFound" }
components:
  schemas:
    Product:
      type: object
      required: [id, name, price_cents, currency]
      properties:
        id: { type: string, examples: [prd_7] }
        name: { type: string, maxLength: 100 }
        price_cents: { type: integer, minimum: 0 }
        currency: { type: string, examples: [EUR] }
        description: { type: [string, "null"] }
  responses:
    NotFound:
      description: Does not exist
      content:
        application/problem+json:
          schema: { $ref: "#/components/schemas/Problem" }
```

(`Problem` and `bearer` are left out here.) Since version 3.1, the schemas are real **JSON Schema**.

```mermaid
flowchart LR
  O["openapi.yaml"] --> D["Documentation"]
  O --> C["Clients for TypeScript, Python, …"]
  O --> M["Mock server"]
  O --> T["Contract tests"]
  O --> G["Rules for the gateway"]
  O --> L["Linter and check for breaking changes"]
```

## Design first or code first?

- **Design first**: write the description, discuss it, then build. Good for public APIs and several teams.
- **Code first**: the framework generates it (FastAPI by itself, others with a library). Good for one team, because it is always correct.

In both cases: the file is in Git, and CI checks that code and description fit together.

Useful tools: *Spectral* or *Redocly* (rules for style), *oasdiff* (breaking changes), *Prism* (mock server), *Schemathesis* (tests with strange data), *Scalar*, *Redoc* or *Swagger UI* (documentation), *openapi-typescript* (types).

Your own rules can be checked in a few lines:

```js
const api = {
  paths: {
    "/products": { get: { operationId: "listProducts", parameters: [{ name: "limit" }], responses: { 200: {}, 401: {} } } },
    "/Orders": { post: { responses: { 200: {} } }, get: { operationId: "listOrders", responses: { 200: {} } } },
  },
};

const rules = [
  (path) => (/[A-Z_]/.test(path.replace(/\{.*?\}/g, "")) ? "path: lower case with hyphens" : null),
  (_, __, op) => (op.operationId ? null : "operationId is missing"),
  (path, method, op) => (method === "get" && !path.endsWith("}") && !op.parameters?.some((p) => p.name === "limit") ? "list without limit" : null),
  (_, method, op) => (method === "post" && op.responses[200] && !op.responses[201] ? "POST: 201 instead of 200?" : null),
  (_, __, op) => (Object.keys(op.responses).some((c) => c >= 400) ? null : "no error is described"),
];

for (const [path, methods] of Object.entries(api.paths))
  for (const [method, op] of Object.entries(methods))
    for (const rule of rules) {
      const problem = rule(path, method, op);
      if (problem) console.log(`${method.toUpperCase()} ${path}: ${problem}`);
    }
```

```text
POST /Orders: path: lower case with hyphens
POST /Orders: operationId is missing
POST /Orders: POST: 201 instead of 200?
POST /Orders: no error is described
GET /Orders: path: lower case with hyphens
GET /Orders: list without limit
GET /Orders: no error is described
```

## Documentation people like

A generated list of addresses is only the dictionary. People also need:

1. **Quick start**: from zero to the first successful call in five minutes, with an example to copy.
2. **Basics**: login, errors, pages, limits, versions. Each once.
3. **Guides for tasks**: "Take a payment", "Synchronise products".
4. **Reference**: generated from OpenAPI, with a real example for each address.
5. **Changelog** and a status page.

A **test environment** with its own keys and invented data is worth more than ten pages of text.

## The review list

Go through it before you publish an address:

**Names and form**
- [ ] plural nouns, lower case, at most one level of nesting
- [ ] same names for the same thing; units in the name
- [ ] time in UTC, money with currency, IDs as text

**Behaviour**
- [ ] right method; GET changes nothing
- [ ] right codes; no 200 for errors
- [ ] errors in RFC 9457 with a `code`, all validation errors at once
- [ ] lists: limit, cursor, default order, unknown filters are refused
- [ ] POST with an idempotency key where money or parcels are concerned
- [ ] changes with `If-Match`, if several people work on the same thing

**Safety and running it**
- [ ] login and ownership, tested with a second user
- [ ] limits for size, number and time
- [ ] `Cache-Control` for each GET
- [ ] long work with 202

**Future**
- [ ] would a new field, value or optional parameter break anything?
- [ ] description, examples, changelog

## Everything in one example

An event service sells tickets. The most important conversation:

```http
POST /v1/reservations
Authorization: Bearer …
Idempotency-Key: 0192f0c4-7b1e-7c55-9d0a-3f2a1b9c8d7e
Content-Type: application/json

{ "event_id": "evt_90", "seats": ["A12", "A13"] }
```

```http
HTTP/1.1 201 Created
Location: /v1/reservations/res_501
Content-Type: application/json
Cache-Control: no-store
X-Request-ID: 7f3a9c

{
  "id": "res_501",
  "status": "held",
  "event_id": "evt_90",
  "seats": ["A12", "A13"],
  "total": { "amount": 9000, "currency": "EUR" },
  "expires_at": "2026-12-28T09:40:00Z"
}
```

And if somebody was faster:

```http
HTTP/1.1 409 Conflict
Content-Type: application/problem+json

{
  "type": "https://docs.tickets.example/errors/seat-taken",
  "title": "A seat is already taken",
  "status": 409,
  "code": "seat_taken",
  "taken": ["A13"],
  "request_id": "7f3a9d"
}
```

Look for all rules of this book in these three messages: method, address, key, code, location, form of money and time, cache, request ID, error format.

## A style guide for the team

Write your decisions on two pages: `snake_case` or `camelCase`? Which form of pages? How do errors look? Which codes do we use? Put the linter rules next to it. After that, nobody discusses commas in a review any more, but the question that counts: *does this solve the client's problem?*

## Practice

:::question Q1. What can be made from an OpenAPI file?
**Answer:** Documentation, clients in many languages, mock servers, tests, gateway rules, and checks for style and breaking changes.
:::

:::question Q2. When is design first better than code first?
**Answer:** If several teams or foreign clients depend on it. They can give their opinion and start working before the server exists.
:::

:::question Q3. What must be in a good quick start?
**Answer:** The way to a first successful call in a few minutes: get a key, copy an example, see the answer.
:::

:::question Q4. Why does each operation need an operationId?
**Answer:** Generated clients make the function names of it, for example `getProduct()`. It should never change.
:::

:::question Q5. Why does a team need a style guide?
**Answer:** So that all parts of the API feel the same, and decisions are made only once.
:::

:::exercise Review
```http
POST /api/GetCustomerOrders
{ "customerId": 3, "page": 1 }

200 OK
{ "Status": "ERROR", "Msg": "No orders", "Data": null }
```
Name at least six problems and write a better version.

**Solution**

Verb in the address; capital letters; POST for reading; customer ID from the client instead of from the token; 200 with an error; no orders is not an error; `null` instead of `[]`; no limit; different ways of writing; no version.

```http
GET /v1/me/orders?limit=20

200 OK
{ "items": [], "next_cursor": null }
```
:::

:::exercise Design a small API completely
A town rents out bicycles at stations. Write down the resources, the six most important addresses with codes, one error, and where you need an idempotency key.

**Solution**

Resources: `stations`, `bikes`, `rentals`. `GET /stations?near=52.5,13.4&radius_m=500` (200). `GET /stations/{id}` (200, 404; with the number of free bikes, `max-age=10`). `POST /rentals {bike_id}` with an **idempotency key** (201; 409 `bike_not_available`; 402 `payment_method_missing`). `GET /rentals/{id}` (200, 404 for foreign ones). `POST /rentals/{id}/return {station_id}` (200; 409 `station_full`; idempotent, because the second time finds the state "returned"). `GET /me/rentals?limit=20&cursor=…` (200). Error: the format of RFC 9457 with `code`.
:::

:::remember
- OpenAPI is the plan for people and programs.
- Generate documentation, clients and checks from it.
- A quick start and a test environment help more than long texts.
- Check each new address with the list.
- Consistent beats perfect.
:::
