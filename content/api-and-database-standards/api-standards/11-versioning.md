# Versioning and Change

:::goals
- Tell harmless changes from breaking ones
- Choose a way of versioning
- Switch off old things without making anybody angry
- Check changes automatically
:::

## A promise

:::eli10 Building blocks that fit
Building blocks from thirty years ago still fit on new ones today. The company may invent new shapes, but the knobs stay the same size. If they changed the knobs, all boxes in all children's rooms would be worthless.
:::

After the first foreign client, your API is a promise. You do not know what the client's program does with it, and you cannot update it yourself. Apps on phones are sometimes two years old.

## Harmless or breaking?

| Harmless | Breaking |
|---|---|
| new address | removing or renaming an address or field |
| new **optional** parameter | new **required** parameter |
| new field in the answer | other type or other meaning of a field |
| new value of an enum (if announced) | removing a value |
| rule becomes looser | rule becomes stricter |
| faster | much stricter limits |
| new error code for a new case | another status code for the same case |

:::concept The tolerant reader
Clients should ignore unknown fields and should not depend on the order. Servers should be strict with what they send. If both keep to this, most changes are harmless.
:::

**Hyrum's law** says: with enough users, somebody depends on everything that can be seen, also on things you never promised, such as the order of a list. So show little, and shuffle what has no fixed order.

## A tool finds it

```js
function breaking(before, after, path = "") {
  const found = [];
  for (const [name, type] of Object.entries(before)) {
    const here = `${path}/${name}`;
    if (!(name in after)) found.push(`${here} was removed`);
    else if (typeof type === "object") found.push(...breaking(type, after[name], here));
    else if (type !== after[name]) found.push(`${here}: ${type} -> ${after[name]}`);
  }
  return found;
}

const v1 = { id: "string", total: "integer", customer: { name: "string", phone: "string" } };
const now = { id: "string", total: "string", customer: { name: "string" }, note: "string" };
console.log(breaking(v1, now));
```

```text
[ '/total: integer -> string', '/customer/phone was removed' ]
```

The new field `note` is not reported, because it is harmless. For real OpenAPI files, `oasdiff` does this work in CI: a breaking change stops the pull request.

## Where does the version stand?

| Way | Example | |
|---|---|---|
| **Path** | `/v1/orders` | visible, easy to try and to route; the most common |
| Header | `Shop-Version: 2026-12-01` | addresses stay clean; easily forgotten |
| Media type | `Accept: application/vnd.shop.v2+json` | "pure", but hard to use |
| Query | `/orders?version=2` | disturbs caches; avoid it |

For most: `/v1` in the path. Only the **big** number, never `/v1.3`. Raise it only for breaking changes, ideally never. Many well-known APIs are still at v1 after ten years.

Versions **by date** are elegant for big public APIs: each customer is fixed to the date when they started. Inside, there is only the newest version, and small steps translate the answers back:

```js
const steps = [       // newest first: how do I go back to the time before this date?
  { date: "2026-10-01", down: (o) => { const { total, ...rest } = o; return { ...rest, total_cents: total.amount }; } },
  { date: "2026-03-01", down: (o) => { const { status, ...rest } = o; return { ...rest, paid: status === "paid" }; } },
];

function forVersion(order, version) {
  return steps.filter((s) => s.date > version).reduce((o, s) => s.down(o), order);
}

const order = { id: "ord_1", status: "paid", total: { amount: 1450, currency: "EUR" } };
for (const v of ["2026-12-01", "2026-05-01", "2026-01-01"]) console.log(v, forVersion(order, v));
```

```text
2026-12-01 {
  id: 'ord_1',
  status: 'paid',
  total: { amount: 1450, currency: 'EUR' }
}
2026-05-01 { id: 'ord_1', status: 'paid', total_cents: 1450 }
2026-01-01 { id: 'ord_1', total_cents: 1450, paid: true }
```

## Changing without a new version

Usually you do not need `/v2`. You **add** and let the old thing run along:

```mermaid
flowchart LR
  A["1. Add the new field, keep the old one"] --> B["2. Announce: old one is deprecated"]
  B --> C["3. Measure who still uses it"]
  C --> D["4. Talk to these customers"]
  D --> E["5. Remove it"]
```

An example: `name` becomes `first_name` and `last_name`. For a year, the answer contains all three. When writing, both forms are accepted.

## Switching off

There are two standard headers:

```http
Deprecation: @1767225600
Sunset: Thu, 31 Dec 2026 23:59:59 GMT
Link: <https://docs.shop.example/migrate-to-v2>; rel="deprecation"
```

`Deprecation` (RFC 9745): outdated since then. `Sunset` (RFC 8594): stops at that time.

A fair timetable for a public API:

1. Announcement with a guide, at least 6 to 12 months before.
2. Reminder by mail, only to those who still use it. (You know them, because you log the API key.)
3. **Brownouts**: switch the old version off for ten minutes, announced. Whoever did not read the mail notices it now, not at the end.
4. Switch off. Answer with `410 Gone` and a link.

## A diary of changes

Keep a **changelog**: date, what is new, what is outdated, what does the reader have to do.

```text noout
2026-12-01  Added: orders have a field delivery_date.
2026-11-10  Deprecated: total_cents, use total. Will be removed on 2027-11-10.
2026-10-02  Fixed: GET /products no longer returns 500 for limit=0 but 422.
```

## Practice

:::question Q1. Which is breaking: a new optional parameter or a new required one?
**Answer:** The required one: existing clients do not send it and get errors.
:::

:::question Q2. Why can a new enum value be a problem?
**Answer:** Some clients have a fixed list and crash with an unknown value. Announce from the start that new values can come.
:::

:::question Q3. What does Hyrum's law say?
**Answer:** With enough users, somebody depends on every visible behaviour, even if it was never promised.
:::

:::question Q4. When do you need /v2?
**Answer:** Only for breaking changes that cannot be done by adding and slowly switching off. It means that you run two versions for a long time.
:::

:::question Q5. What is a brownout?
**Answer:** The old version is switched off for a short, announced time. Those who still depend on it notice it before the real end.
:::

:::exercise Judge the changes
(a) `price: 4.5` becomes `price: "4.50"`. (b) `limit` may be at most 100 instead of 500. (c) New field `tags`. (d) 404 instead of 403 for foreign orders. (e) The list is now sorted by date instead of by ID.

**Solution**

(a) Breaking, another type. Add `price_decimal` or `price_cents`. (b) Breaking for those who send 500, unless you silently cut it and they use `next_cursor` correctly. Ask the logs who does it. (c) Harmless. (d) Formally breaking, but a security repair: announce it and do it soon. (e) Breaking if the order was documented; and because of Hyrum's law, also announce it otherwise.
:::

:::exercise A plan
The address `/v1/users/{id}/avatar.jpg` is to move to a CDN. How do you do it without breaking anybody?

**Solution**

1. Add `avatar_url` to the answer of the user, with the CDN address. 2. The old address answers with `308` to the CDN; old clients follow it. 3. Announce it, log who still calls the old one. 4. Leave the redirect: it costs almost nothing. Not everything old has to be removed.
:::

:::remember
- Adding is harmless; removing, renaming and making stricter is breaking.
- `/v1` in the path, and stay there as long as possible.
- Old and new side by side, measure, talk, then remove.
- `Deprecation`, `Sunset`, changelog, brownouts.
- Let CI search for breaking changes.
:::
