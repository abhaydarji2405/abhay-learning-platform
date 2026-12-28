# Status Codes

:::goals
- Read the five families of codes
- Know every code that matters in real APIs
- Choose the right one without guessing
- Avoid the typical mistakes
:::

## The first digit says almost everything

:::eli10 A traffic light with five colours
2 means: it worked. 3 means: go over there. 4 means: *you* made a mistake. 5 means: *I* made a mistake. 1 means: wait, I am still busy. A client that knows only the first digit already knows what to do.
:::

```mermaid
flowchart TD
  A["Answer"] --> B["1xx: wait"]
  A --> C["2xx: worked"]
  A --> D["3xx: look elsewhere"]
  A --> E["4xx: your mistake, change the request"]
  A --> F["5xx: my mistake, try again later"]
```

The most important difference is between 4xx and 5xx. **4xx**: sending the same thing again does not help. **5xx**: it may work in a minute. Your alarms, too, are built on this: many 5xx wake somebody up, many 4xx usually do not.

## 2xx: it worked

| Code | When |
|---|---|
| **200 OK** | reading, changing; with a body |
| **201 Created** | something new was created; with `Location` and the new thing |
| **202 Accepted** | accepted, but not finished yet (long tasks) |
| **204 No Content** | done, there is nothing to say; no body allowed |
| **206 Partial Content** | a part of a file (`Range`) |
| 207 Multi-Status | several results in one answer (batch) |

## 3xx: look elsewhere

| Code | When | Method stays? |
|---|---|---|
| **301** Moved Permanently | new address for ever | may become GET |
| 302 Found | for now somewhere else | may become GET |
| **303 See Other** | "the result is there", read with GET | becomes GET |
| **304 Not Modified** | your copy is still right | – |
| 307 Temporary Redirect | for now somewhere else | yes |
| **308** Permanent Redirect | for ever | yes |

For APIs, use 307 and 308, so that a POST remains a POST.

## 4xx: the client has to change something

| Code | Meaning in simple words | Example |
|---|---|---|
| **400** Bad Request | I cannot even read this | broken JSON |
| **401** Unauthorized | who are you? | token is missing or expired |
| 402 Payment Required | first pay | plan is used up |
| **403** Forbidden | I know you, but you may not | no admin rights |
| **404** Not Found | does not exist (or I do not tell you) | wrong ID |
| **405** Method Not Allowed | not with this method | DELETE on a report |
| 406 Not Acceptable | I cannot send this format | `Accept: application/xml` |
| 408 Request Timeout | you were too slow | |
| **409** Conflict | does not fit the present state | name is taken, already paid |
| 410 Gone | was here, is gone for ever | deleted account |
| 411, 413 | length missing, too big | upload over 10 MB |
| **412** Precondition Failed | somebody was faster | `If-Match` does not fit |
| 415 Unsupported Media Type | I do not understand this format | XML instead of JSON |
| **422** Unprocessable Content | I can read it, but the content is wrong | price is −5 |
| 423 Locked | is locked | |
| 425 Too Early | could be a repetition by an attacker | TLS early data |
| 428 Precondition Required | please send `If-Match` | |
| **429** Too Many Requests | slower, please | with `Retry-After` |
| 431 | headers are too big | giant cookies |
| 451 | forbidden by law | |

## 5xx: the server has to be repaired

| Code | Meaning | Who sends it |
|---|---|---|
| **500** Internal Server Error | unexpected error | your app |
| 501 Not Implemented | this does not exist yet | your app |
| **502** Bad Gateway | the server behind gave nonsense or nothing | proxy |
| **503** Service Unavailable | overloaded or maintenance | app or load balancer |
| **504** Gateway Timeout | the server behind was too slow | proxy |
| 507 Insufficient Storage | disk full | |

Never send a 500 on purpose. If you know the reason, there is a better code.

## The difficult pairs

**401 or 403?** 401: "Log in (again)." Logging in could help. 403: "I know who you are, and the answer is no." Logging in again does not help. The name of 401, *Unauthorized*, is misleading: it means *not authenticated*.

**400 or 422?** 400: the message is broken (no valid JSON). 422: the message can be read, but breaks a rule. Many APIs use only 400 for both. That is allowed; what matters is that it is the same everywhere.

**403 or 404 for foreign things?** With 403, you confirm that order 118 exists. If that is a secret, answer with 404. This is the better standard for things of other customers.

**404 or an empty list?** `/products?color=pink` without a hit: **200 with `[]`**. The collection exists, it is only empty. `/products/999`: 404.

**409 or 422?** 409: the request is fine in itself but does not fit the *present state*. Tomorrow it might work. 422: it is wrong in any case.

```mermaid
flowchart TD
  A{"Can I read the request?"} -- no --> A1["400"]
  A -- yes --> B{"Do I know who asks?"}
  B -- no --> B1["401"]
  B -- yes --> D{"Does it exist for this person?"}
  D -- no --> D1["404"]
  D -- yes --> C{"May they do this?"}
  C -- no --> C1["403"]
  C -- yes --> E{"Is the content correct?"}
  E -- no --> E1["422"]
  E -- yes --> F{"Does it fit the state?"}
  F -- no --> F1["409 or 412"]
  F -- yes --> G["2xx"]
```

The same as code:

```js
function decide({ readable = true, user = null, exists = true, allowed = true, valid = true, fits = true }) {
  if (!readable) return 400;
  if (!user) return 401;
  if (!exists) return 404;
  if (!allowed) return 403;
  if (!valid) return 422;
  if (!fits) return 409;
  return 200;
}

console.log(decide({}), decide({ user: "ana", exists: false }), decide({ user: "ana", allowed: false }));
console.log(decide({ user: "ana", valid: false }), decide({ user: "ana", fits: false }), decide({ user: "ana" }));
```

```text
401 404 403
422 409 200
```

## The worst mistake: 200 with an error

```http
HTTP/1.1 200 OK
{"success": false, "error": "product not found"}
```

Everybody in between believes that everything is fine: caches store the error, monitoring shows 0 % errors, clients try to read a product. Always tell the truth in the code.

## What does a client do?

```js
function reaction(code, retryAfter) {
  if (code < 300) return "use the data";
  if (code === 304) return "use my copy";
  if (code < 400) return "follow Location";
  if (code === 401) return "renew the token once, else log in";
  if (code === 429 || code === 503) return `wait ${retryAfter ?? "with backoff"}, try again`;
  if (code >= 500 || code === 408) return "try again if idempotent";
  return "do not repeat, show the error";
}

for (const c of [200, 304, 308, 401, 404, 409, 429, 502]) console.log(c, reaction(c));
```

```text
200 use the data
304 use my copy
308 follow Location
401 renew the token once, else log in
404 do not repeat, show the error
409 do not repeat, show the error
429 wait with backoff, try again
502 try again if idempotent
```

This table should be in the documentation of every API.

## Practice

:::question Q1. What is the difference between 4xx and 5xx?
**Answer:** 4xx: the client must change its request; repeating it does not help. 5xx: the server failed; the same request may work later.
:::

:::question Q2. 401 or 403: the token has expired?
**Answer:** 401. The client can get a new token and try again.
:::

:::question Q3. Which code does an empty search result get?
**Answer:** 200 with an empty list. The question was right, and the honest answer is "nothing".
:::

:::question Q4. What belongs to a 201?
**Answer:** The `Location` header with the new address, and usually the new thing in the body.
:::

:::question Q5. Why is 200 with "success": false harmful?
**Answer:** Caches, proxies, monitoring and client libraries look at the code. They treat the error as a success.
:::

:::exercise Which code?
(a) Order is accepted, invoice comes in 5 minutes. (b) E-mail is already registered. (c) The body is a picture, not JSON. (d) Customer wants to cancel an order that was delivered. (e) The database cannot be reached. (f) Quantity is "many".

**Solution**

(a) 201 (the order exists; the invoice comes later) or 202 if the order itself is still being processed. (b) 409, or 202 "we have sent you a mail" if you do not want to reveal that the address exists. (c) 415. (d) 409. (e) 503 with `Retry-After`. (f) 422.
:::

:::exercise Check a list
An API answers `500` for a wrong ID, `404` for a missing token, `200` for "please wait", and `403` for broken JSON. Correct it.

**Solution**

Wrong ID → 404 (or 422 if the format is wrong). Missing token → 401. Please wait → 202 with an address for the state. Broken JSON → 400.
:::

:::remember
- 2 worked, 3 elsewhere, 4 you, 5 me.
- 401: who are you? 403: no. 404: not here. 409: not now. 422: wrong content.
- An empty list is 200.
- Never 200 for an error, never 500 on purpose.
- 429 and 503 come with `Retry-After`.
:::
