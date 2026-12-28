# GraphQL, gRPC, WebSockets and Events

:::goals
- Understand the idea of each style
- Know the strong and weak points
- Choose for a given problem
- Combine several styles sensibly
:::

## Not one tool for everything

:::eli10 Ways to eat
REST is a restaurant with a menu: fixed dishes. GraphQL is a buffet: you put exactly what you want on your plate. gRPC is the lift between kitchen and restaurant: fast, but only for the staff. WebSocket is a phone call that stays open. And events are the notice board: whoever is interested reads it.
:::

## GraphQL

There is one address (`POST /graphql`) and a **schema** with types. The client writes down what it wants:

```graphql
type Product { id: ID!  name: String!  price: Int!  reviews(first: Int = 5): [Review!]! }
type Review  { stars: Int!  text: String  author: User! }
type User    { name: String! }
type Query   { product(id: ID!): Product }
```

```graphql
query {
  product(id: 7) {
    name
    reviews(first: 2) { stars author { name } }
  }
}
```

One request brings product, reviews and names, exactly in this form, and nothing more. With REST, that would be several requests or a special address.

How does it work inside? For each field, there is a small function (*resolver*). A tiny model shows the idea and the biggest trap:

```js
let queries = 0;
const db = {
  product: (id) => (queries++, { id, name: "Tea", reviewIds: [1, 2, 3] }),
  review: (id) => (queries++, { id, stars: id + 2, authorId: id }),
  user: (id) => (queries++, { id, name: `user ${id}` }),
};
const resolvers = {
  Product: { reviews: (p) => p.reviewIds.map((id) => ({ ...db.review(id), __type: "Review" })) },
  Review: { author: (r) => ({ ...db.user(r.authorId), __type: "User" }) },
};

function pick(object, wanted) {
  const result = {};
  for (const [field, sub] of Object.entries(wanted)) {
    const value = resolvers[object.__type]?.[field]?.(object) ?? object[field];
    result[field] = sub === true ? value : Array.isArray(value) ? value.map((v) => pick(v, sub)) : pick(value, sub);
  }
  return result;
}

const product = { ...db.product(7), __type: "Product" };
console.log(JSON.stringify(pick(product, { name: true, reviews: { stars: true, author: { name: true } } })));
console.log("queries:", queries);
```

```text
{"name":"Tea","reviews":[{"stars":3,"author":{"name":"user 1"}},{"stars":4,"author":{"name":"user 2"}},{"stars":5,"author":{"name":"user 3"}}]}
queries: 7
```

Seven queries for one page: the **N+1 problem** lives inside GraphQL. The solution is called **DataLoader**: it collects all IDs of a moment and makes one query of them.

| Strong | Weak |
|---|---|
| exactly the data that a screen needs | HTTP caching hardly works (everything is POST) |
| one schema for all, with types | errors arrive with code 200 |
| new fields without a version | clients can ask for monster queries: limits for depth and cost are needed |
| great for many different clients | more work on the server |

For public GraphQL with your own apps only, allow just known queries (*persisted queries*).

## gRPC

You describe services and messages in a `.proto` file, and code for all languages is generated from it:

```proto
syntax = "proto3";
service Stock {
  rpc Reserve (ReserveRequest) returns (ReserveReply);
  rpc Watch (WatchRequest) returns (stream StockChange);
}
message ReserveRequest { string product_id = 1; int32 quantity = 2; }
```

Calling another computer then looks like calling a function. The data is binary and small: field number instead of name.

```js
const varint = (n) => { const out = []; do { out.push((n & 127) | (n > 127 ? 128 : 0)); n >>>= 7; } while (n); return out; };
const text = (field, s) => [(field << 3) | 2, ...varint(s.length), ...Buffer.from(s)];
const number = (field, n) => [(field << 3) | 0, ...varint(n)];

const message = Buffer.from([...text(1, "prd_7"), ...number(2, 300)]);
console.log(message.toString("hex"), message.length, "bytes");
console.log(Buffer.byteLength(JSON.stringify({ product_id: "prd_7", quantity: 300 })), "bytes as JSON");
```

```text
0a057072645f3710ac02 10 bytes
37 bytes as JSON
```

Strong: speed, fixed types, streams, time limits that travel along. Weak: browsers cannot use it directly (gRPC-Web or Connect are needed), and you cannot simply read it. It fits **between your own services**.

## WebSocket and SSE

| | SSE | WebSocket |
|---|---|---|
| Direction | server → client | both |
| Protocol | normal HTTP | own protocol after an `Upgrade` |
| Reconnects | by itself, with `Last-Event-ID` | you have to do it |
| Good for | news, progress, AI answers | chat, games, editing together |

Take SSE if only the server speaks. It goes through all proxies and needs no library. Both need a concept for several servers (Redis pub/sub) and for lost messages: number them, so that the client can say "I have everything up to 57".

## Events and message queues

Services do not call each other but announce something: "Order 118 was paid." Whoever is interested subscribes.

```mermaid
flowchart LR
  O["Orders"] -- order.paid --> B{{"Broker: Kafka, RabbitMQ, SQS"}}
  B --> M["Mail"]
  B --> L["Warehouse"]
  B --> S["Statistics"]
```

The order service does not know the others. If the mail service is down, the events wait. The price: everything happens "a bit later", and it is harder to follow what happened. **AsyncAPI** describes such interfaces, as OpenAPI does for REST. **CloudEvents** is a standard envelope for events.

## Choosing

```mermaid
flowchart TD
  A{"Who asks?"} -- "public or partners" --> R["REST"]
  A -- "own apps with many different screens" --> G["GraphQL or REST with an own backend per app"]
  A -- "own services" --> S{"Need an answer now?"}
  S -- yes --> H["gRPC or REST"]
  S -- no --> E["Events"]
  A -- "the server should speak first" --> W{"Both directions?"}
  W -- yes --> WS["WebSocket"]
  W -- no --> SSE["SSE, or webhooks for servers"]
```

If you have no strong reason, take REST. Everybody knows it, every tool understands it, and it can be cached. Many companies use three styles: REST to the outside, gRPC and events inside.

And AI agents? With **MCP** (Model Context Protocol), a service describes its abilities as tools for language models. Usually, it is a thin layer over an existing API. The same rules apply: clear names, checked input, few rights.

## Practice

:::question Q1. What is the main idea of GraphQL?
**Answer:** The client describes exactly which fields it wants, over several related things, and gets them with one request.
:::

:::question Q2. Why is caching harder with GraphQL?
**Answer:** Usually all queries are POST requests to one address with different bodies. Browsers and CDNs cannot store them simply by address.
:::

:::question Q3. When does gRPC fit?
**Answer:** Between your own services, if speed, fixed types and streams matter.
:::

:::question Q4. SSE or WebSocket for a stock ticker?
**Answer:** SSE. Only the server sends, and the browser reconnects by itself.
:::

:::question Q5. What is the advantage of events over direct calls?
**Answer:** The sender does not know the receivers and does not wait for them. New receivers can be added, and a failure of one does not stop the others.
:::

:::exercise Choose for a delivery service
(a) Public API for shops that hand in parcels. (b) Position of the driver on the customer's map. (c) Price calculation, called 5,000 times per second by another own service. (d) "Parcel delivered" should start mail, invoice and statistics.

**Solution**

(a) REST with API keys and webhooks. (b) SSE to the customer; the driver's phone sends positions by HTTP or WebSocket. (c) gRPC. (d) An event `parcel.delivered` on a broker.
:::

:::exercise Stop a monster query
A client sends `product → reviews → author → reviews → author …` twenty levels deep. What do you do?

**Solution**

Limit the depth (for example 7), calculate a price for each query (lists multiply) and refuse those that are too expensive, require `first` for lists with a maximum, set a time limit, and give each customer a budget per minute. For your own apps: only stored queries. Write a small function for the depth:

```js
const depth = (q) => (q === true ? 0 : 1 + Math.max(0, ...Object.values(q).map(depth)));
console.log(depth({ name: true, reviews: { stars: true, author: { name: true } } }));
```

```text
3
```
:::

:::remember
- REST: the standard to the outside. GraphQL: many different screens.
- gRPC: fast between own services. Events: loosely coupled.
- SSE for one direction, WebSocket for both.
- Each style has its own traps: N+1 and monster queries in GraphQL, lost messages in streams.
- Without a strong reason: REST.
:::
