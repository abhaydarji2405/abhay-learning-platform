# Error Responses

:::goals
- Send errors that programs and people understand
- Use the standard RFC 9457
- Report several validation errors at once
- Reveal nothing dangerous
:::

## An error is an answer, too

:::eli10 The ticket machine
One machine shows "Error 17" and stops. Another one says: "The coin is too old. Please use another one or a card." Both do not work at this moment, but at the second one you know what to do.
:::

A good error tells:

1. **what** happened, readable for a program (a fixed code)
2. **what** happened, readable for a person
3. **where** (which field)
4. **what now** (change, wait, ask)
5. a **number** for questions to the support

## The standard: Problem Details

**RFC 9457** describes a common format. Type of the body: `application/problem+json`.

```json
{
  "type": "https://docs.shop.example/errors/out-of-stock",
  "title": "Not enough in stock",
  "status": 409,
  "detail": "Only 2 of product 'Green tea' are left, you asked for 5.",
  "instance": "/v1/orders",
  "code": "out_of_stock",
  "available": 2,
  "request_id": "7f3a9c"
}
```

| Field | Meaning |
|---|---|
| `type` | address that names this kind of error, best with an explanation behind it |
| `title` | short, always the same for this type |
| `status` | the status code again |
| `detail` | this particular case |
| `instance` | which request or thing |
| everything else | your additions, such as `code`, `errors` or `available` |

Why use a standard? Libraries can read it, a new colleague knows it, and nobody has to argue about it.

## Codes for programs

:::warning Clients must never read the text
If a client checks `if (detail.includes("left"))`, you can never correct a sentence again. So give them a fixed `code` and promise: "The code stays, the text may change."
:::

Good codes are specific, in the same style, and documented:

```text noout
product_not_found     email_taken          card_declined
order_already_paid    token_expired        rate_limit_exceeded
```

Not `ERR_42` and not only `not_found` for everything.

## Validation: all mistakes at once

:::eli10 The dictation
A teacher who gives back your dictation after the first mistake, seven times in a row, is annoying. Mark all mistakes at once.
:::

```js
const rules = {
  email: (v) => (/^\S+@\S+\.\S+$/.test(v ?? "") ? null : ["invalid_email", "Must be an e-mail address"]),
  quantity: (v) => (Number.isInteger(v) && v >= 1 && v <= 99 ? null : ["out_of_range", "Must be between 1 and 99"]),
};

function validate(body) {
  const errors = [];
  for (const [field, rule] of Object.entries(rules)) {
    const problem = rule(body[field]);
    if (problem) errors.push({ pointer: `/${field}`, code: problem[0], detail: problem[1] });
  }
  if (!errors.length) return null;
  return {
    type: "https://docs.shop.example/errors/validation",
    title: "Your request has mistakes", status: 422, code: "validation_failed", errors,
  };
}

console.log(JSON.stringify(validate({ email: "ana", quantity: 0 }), null, 2));
```

```text
{
  "type": "https://docs.shop.example/errors/validation",
  "title": "Your request has mistakes",
  "status": 422,
  "code": "validation_failed",
  "errors": [
    {
      "pointer": "/email",
      "code": "invalid_email",
      "detail": "Must be an e-mail address"
    },
    {
      "pointer": "/quantity",
      "code": "out_of_range",
      "detail": "Must be between 1 and 99"
    }
  ]
}
```

`pointer` (*JSON Pointer*, RFC 6901) shows the exact place, also in depth: `/items/0/quantity`. So a form can show each message at the right field.

## One place in the code

Every route throws errors; exactly one place turns them into answers. This way they all look the same:

```js
class ApiError extends Error {
  constructor(status, code, detail, extra = {}) {
    super(detail);
    Object.assign(this, { status, code, extra });
  }
}

function toResponse(error, requestId) {
  if (error instanceof ApiError)
    return { status: error.status, code: error.code, detail: error.message, ...error.extra, request_id: requestId };
  console.log("LOG", requestId, error.message);                 // everything goes into the log …
  return { status: 500, code: "internal", detail: "Unexpected error", request_id: requestId };   // … nothing to the outside
}

const routes = {
  a: () => { throw new ApiError(409, "out_of_stock", "Only 2 left", { available: 2 }); },
  b: () => { throw new Error('duplicate key value violates "users_email_key"'); },
};
for (const r of Object.values(routes)) try { r(); } catch (e) { console.log(toResponse(e, "7f3a9c")); }
```

```text
{
  status: 409,
  code: 'out_of_stock',
  detail: 'Only 2 left',
  available: 2,
  request_id: '7f3a9c'
}
LOG 7f3a9c duplicate key value violates "users_email_key"
{
  status: 500,
  code: 'internal',
  detail: 'Unexpected error',
  request_id: '7f3a9c'
}
```

## What must not be in it

- Stack traces, SQL, file names, versions: they help attackers.
- "User exists, password is wrong": say "E-mail or password is wrong".
- Data of others: "This e-mail belongs to Ana Lima".
- What the user entered, if it was secret (password, card number).

The complete information belongs in the log, found with the `request_id`. Send this ID for **every** answer in a header as well.

## Languages

`code` stays the same. `title` and `detail` can be translated using `Accept-Language`. Many APIs send only English and leave the translation to the client, which knows the `code`. That is simple and good.

## A description for each error

For each code, one page or one paragraph: when does it come, what should the client do? Good APIs (Stripe is a well-known example) have a list of all codes. Test your errors as you test your successes: they are part of the contract.

## Practice

:::question Q1. What does RFC 9457 define?
**Answer:** A common JSON format for errors with `type`, `title`, `status`, `detail` and `instance`, and the media type `application/problem+json`. You may add your own fields.
:::

:::question Q2. Why an additional code if there is a status code?
**Answer:** 409 can have many reasons: name taken, already paid, sold out. Only the code tells the program which one, without reading text.
:::

:::question Q3. Why report all validation errors at once?
**Answer:** The user can correct everything in one step and does not have to send the form again and again.
:::

:::question Q4. What does the client see with an unexpected error?
**Answer:** 500, a general sentence and the request ID. Details are only in the log.
:::

:::question Q5. Which answer do you give for a wrong password and an unknown e-mail?
**Answer:** The same one for both, and it should take the same time. Otherwise attackers can find out who has an account.
:::

:::exercise Improve these errors
(a) `{"error": "Error"}` (b) `{"msg": "ORA-00001: unique constraint (SHOP.UK_MAIL) violated"}` (c) `{"message": "Invalid input"}` for a form with 12 fields.

**Solution**

(a) Says nothing: a `code` and `detail` are needed. (b) Reveals database and names: `409`, `email_taken`, "This e-mail is already registered". (c) Which field? `422` with a list `errors`, each with `pointer`, `code` and `detail`.
:::

:::exercise An error page
Write the documentation for `rate_limit_exceeded` in five lines.

**Solution**

```text noout
rate_limit_exceeded (429)
You sent more than 100 requests in one minute.
Fields: limit, remaining, and the header Retry-After (seconds).
What to do: wait for Retry-After plus a random second, then try again.
Need more? Write to api@shop.example with your account number.
```
:::

:::remember
- What, where, what now, and a number for questions.
- RFC 9457: `application/problem+json`, plus your own `code`.
- The code is a promise, the text is not.
- All validation errors at once, with a pointer.
- Details into the log, never to the outside.
:::
