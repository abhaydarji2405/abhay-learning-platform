# HTTP Methods

:::goals
- Choose the right method for each task
- Explain safe and idempotent
- Tell PUT, PATCH and POST apart
- Know HEAD, OPTIONS and QUERY
:::

## The verbs of the web

:::eli10 A notebook at school
GET: you look at a page. POST: you stick a new page in. PUT: you replace a whole page. PATCH: you correct one word. DELETE: you tear the page out.
:::

| Method | Meaning | Body | Safe | Idempotent | Usual answers |
|---|---|---|---|---|---|
| GET | read | no | yes | yes | 200, 304, 404 |
| HEAD | like GET, only headers | no | yes | yes | 200, 404 |
| POST | create, or start an action | yes | no | **no** | 201, 202, 200 |
| PUT | replace completely | yes | no | yes | 200, 204, 201 |
| PATCH | change a part | yes | no | not necessarily | 200, 204 |
| DELETE | delete | usually no | no | yes | 204, 404 |
| OPTIONS | what is allowed here? | no | yes | yes | 204 |

## Safe and idempotent

:::eli10 The lift button
You press the button of a lift. Impatiently, you press it five times more. The lift comes only once. That is idempotent: doing it many times has the same effect as once. A doorbell is not idempotent: it rings each time.
:::

- **Safe**: changes nothing. Browsers, search engines and caches may call it as often as they like.
- **Idempotent**: the *state* afterwards is the same, no matter if it was done once or five times. The answer may differ: the second DELETE may say 404.

Why is this so important? The network can fail **after** the server has done the work:

```mermaid
sequenceDiagram
  participant C as Client
  participant S as Server
  C->>S: DELETE /orders/118
  S->>S: deleted
  S--xC: answer is lost
  Note over C: Did it work? No idea.
  C->>S: DELETE /orders/118 again
  S-->>C: 404: is gone. Fine!
```

With an idempotent method, the client simply tries again. With POST, it might order twice. Chapter 10 shows the solution: idempotency keys.

You can check it with a small store:

```js
const items = new Map([[7, { name: "Tea", price: 450 }]]);
let nextId = 8;

const api = {
  PUT:    (id, body) => { items.set(id, body); return 200; },
  POST:   (_, body) => { items.set(nextId++, body); return 201; },
  DELETE: (id) => (items.delete(id) ? 204 : 404),
};

const state = () => JSON.stringify([...items]);

for (const [method, id, body] of [["PUT", 7, { name: "Tea", price: 500 }], ["POST", 0, { name: "Mug" }], ["DELETE", 7]]) {
  const code1 = api[method](id, body), after1 = state();
  const code2 = api[method](id, body), after2 = state();
  console.log(method.padEnd(7), code1, code2, after1 === after2 ? "idempotent" : "NOT idempotent");
}
```

```text
PUT     200 200 idempotent
POST    201 201 NOT idempotent
DELETE  204 404 idempotent
```

## GET

- Never changes data. Counting views in the background is allowed.
- No body: many proxies throw it away. Parameters go into the query.
- What if the filter is too long or too complicated for an address? Then `POST /products/search` is common. The new method **QUERY** was made for exactly this: safe and idempotent like GET, but with a body. Not all tools support it yet.

## POST

Creates something in a collection; the **server** chooses the ID:

```http
POST /v1/products
{"name": "Mug", "price_cents": 900}

201 Created
Location: /v1/products/8
{"id": 8, "name": "Mug", "price_cents": 900}
```

POST is also for everything that fits nowhere else: "calculate a price", "send again".

## PUT or PATCH?

**PUT** sends the *whole* new state. What is missing is gone or gets its default:

```js
const stored = { name: "Tea", price: 450, description: "From Japan" };

const put = (old, body) => ({ name: null, price: null, description: null, ...body });

function mergePatch(old, patch) {                    // RFC 7396
  const result = { ...old };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete result[key];
    else if (typeof value === "object" && !Array.isArray(value)) result[key] = mergePatch(old[key] ?? {}, value);
    else result[key] = value;
  }
  return result;
}

console.log("PUT  ", put(stored, { price: 500 }));
console.log("PATCH", mergePatch(stored, { price: 500 }));
console.log("PATCH", mergePatch(stored, { description: null }));
```

```text
PUT   { name: null, price: 500, description: null }
PATCH { name: 'Tea', price: 500, description: 'From Japan' }
PATCH { name: 'Tea', price: 450 }
```

There are two standards for **PATCH**:

- **JSON Merge Patch** (`application/merge-patch+json`): simply send the changed fields; `null` means "remove". Easy; use this one. Arrays are always replaced completely.
- **JSON Patch** (`application/json-patch+json`): a list of steps such as `{"op": "add", "path": "/tags/-", "value": "new"}`. More powerful, but harder.

PUT also fits when the **client** chooses the address: `PUT /files/holiday.jpg`, `PUT /me/favorites/7`. If you do it twice, the favourite exists only once. That is elegant for everything that is like a switch.

:::warning null, empty and missing
In a PATCH, these are three different things: `{"phone": null}` deletes the number, `{"phone": ""}` sets an empty text, and `{}` changes nothing. Your code must be able to tell them apart.
:::

## DELETE

204 without a body is the usual answer. For the second call, both 204 and 404 are fine; decide once for the whole API. If deleting takes long: 202 and a task (chapter 14). Think about whether you should really delete, or only mark as deleted (volume 2, chapter 11).

Delete many at once: `DELETE /products?ids=1,2,3` is allowed but dangerous: a bug that leaves the filter empty deletes everything. Better: `POST /products/batch-delete {"ids": [1, 2, 3]}`.

## HEAD and OPTIONS

`HEAD /files/film.mp4` tells the size without loading the file. `OPTIONS` answers with `Allow: GET, POST`; browsers use it for the CORS check. Both are usually done by your framework.

If somebody uses a wrong method: `405 Method Not Allowed` with the `Allow` header.

## Which one do I take?

```mermaid
flowchart TD
  A{"Does it change something?"} -- no --> G["GET"]
  A -- yes --> B{"Is something removed?"}
  B -- yes --> D["DELETE"]
  B -- no --> C{"Does the client know the complete address?"}
  C -- no --> P["POST"]
  C -- yes --> E{"Do you send everything or a part?"}
  E -- everything --> U["PUT"]
  E -- a part --> H["PATCH"]
```

## Practice

:::question Q1. What does idempotent mean?
**Answer:** Several identical requests leave the same state as one. GET, PUT and DELETE are idempotent, POST is not.
:::

:::question Q2. Is a method safe if it is idempotent?
**Answer:** No. DELETE is idempotent but changes data. Safe means that nothing is changed. Every safe method is also idempotent.
:::

:::question Q3. A client sends PUT with only one of three fields. What happens?
**Answer:** The other two are emptied or set to their default, or the server refuses with 422. For a part, use PATCH.
:::

:::question Q4. Is PATCH idempotent?
**Answer:** It depends on the content. "Set price to 500" is, "add 1 to the counter" is not. The standard does not promise it.
:::

:::question Q5. Which method adds a product to favourites, best?
**Answer:** `PUT /me/favorites/7`. Doing it twice has the same effect, and `DELETE` on the same address removes it.
:::

:::exercise Choose
(a) Change the password. (b) Export all orders as a file, takes 10 minutes. (c) Check whether a user name is free. (d) Replace the opening hours. (e) Move money from A to B.

**Solution**

(a) `PUT /me/password` or `POST /me/password-changes`, with the old password. (b) `POST /exports`, answer 202. (c) `GET /usernames/ana` with 200 or 404, with a rate limit. (d) `PUT /shops/3/opening-hours`. (e) `POST /transfers` with an idempotency key, never two PATCH calls on accounts.
:::

:::exercise A switch
"Like" is implemented as `POST /posts/9/toggle-like`. What is the problem?

**Solution**

It is not idempotent: if the client repeats after a network error, the like is gone again. Better: `PUT /posts/9/like` and `DELETE /posts/9/like`. The client says what the state **should be**, not that it should change.
:::

:::remember
- GET reads, POST creates, PUT replaces, PATCH changes, DELETE removes.
- Safe: changes nothing. Idempotent: many times is like once.
- Idempotent calls may be repeated after network errors.
- Merge Patch: send changed fields, `null` removes.
- Say the desired state instead of "toggle".
:::
