# JSON Conventions

:::goals
- Choose names and forms for fields and keep to them
- Represent money, time, enums and IDs correctly
- Build answers that can grow
- Tell null, missing and empty apart
:::

## One language for all answers

:::eli10 The same form everywhere
In a class, one child writes the date as 3/4, another one as 4.3., and a third as "third of April". Nobody knows for sure which day is meant. So the teacher says: we all write it like this. For JSON, somebody has to be this teacher.
:::

JSON knows only six kinds of values: object, array, text, number, `true`/`false`, and `null`. No date, no money, no comments. Everything else is an agreement. Here are the good ones.

```json
{
  "id": "ord_01JF8Z6Q",
  "status": "paid",
  "customer_id": "cus_01JB2",
  "total": { "amount": 1450, "currency": "EUR" },
  "items": [{ "product_id": "prd_7", "quantity": 2 }],
  "note": null,
  "is_gift": false,
  "created_at": "2026-12-28T09:30:00Z",
  "delivery_date": "2026-12-31"
}
```

## Names

- **One** way of writing: `snake_case` or `camelCase`. Both are common. Choose one for the whole API.
- Whole words: `quantity`, not `qty`.
- Lists in the plural (`items`), single things in the singular.
- Yes/no values begin with `is_`, `has_` or `can_`, and in the positive: `is_active`, not `is_not_disabled`.
- Add the unit: `duration_ms`, `weight_grams`, `price_cents`.
- Times end in `_at`, days in `_date` or `_on`.
- The same thing always has the same name. Not `user_id` here and `userId` or `owner` there.

A checker for CI:

```js
function unevenNames(value, path = "", found = []) {
  if (Array.isArray(value)) value.forEach((v) => unevenNames(v, path + "[]", found));
  else if (value && typeof value === "object")
    for (const [k, v] of Object.entries(value)) {
      if (!/^[a-z][a-z0-9]*(_[a-z0-9]+)*$/.test(k)) found.push(`${path}.${k}`);
      unevenNames(v, `${path}.${k}`, found);
    }
  return found;
}

console.log(unevenNames({ order_id: 1, customerName: "Ana", items: [{ ProductId: 7, unit_price: 3 }] }));
```

```text
[ '.customerName', '.items[].ProductId' ]
```

## Time

Always **RFC 3339 in UTC**: `2026-12-28T09:30:00Z`. The `Z` means UTC. Never a local time without a zone, and no numbers that nobody can read.

```js
const moment = new Date("2026-03-29T00:30:00Z");
console.log(moment.toISOString());
for (const zone of ["Europe/Berlin", "America/New_York", "Asia/Kolkata"])
  console.log(zone.padEnd(17), moment.toLocaleString("en-GB", { timeZone: zone }));
```

```text
2026-03-29T00:30:00.000Z
Europe/Berlin     29/03/2026, 01:30:00
America/New_York  28/03/2026, 20:30:00
Asia/Kolkata      29/03/2026, 06:00:00
```

The API sends UTC, and the app shows it in the zone of the user. Two exceptions:

- **A day without a time** (birthday, delivery day) is only `"2026-12-31"`. With a time, it could slip to the day before in another zone.
- **Appointments in the future** ("concert, 8 pm in Berlin") need local time *and* the zone `Europe/Berlin`, because the rules for summer time may change.

Periods of time: `"PT15M"` (ISO 8601) or simply `duration_seconds`.

## Money

Never as a decimal number with floating point:

```js
console.log(0.1 + 0.2, 1.005 * 100, (4.35 * 100));
console.log(JSON.parse('{"id": 9007199254740993}').id);
```

```text
0.30000000000000004 100.49999999999999 434.99999999999994
9007199254740992
```

Two good ways: whole numbers in the smallest unit (`{"amount": 1450, "currency": "EUR"}`), or text (`"14.50"`). **Always with the currency.** Attention: not every currency has two decimals. The yen has none, the Kuwaiti dinar three.

The second line shows why big numbers are also dangerous: IDs above 2⁵³ change silently in JavaScript. Send them as text.

## Enums

A field with fixed values: `"status": "paid"`. Use text, not `3`. Nobody knows what 3 is.

Tell clients from the start: "**New values may be added.** Treat unknown ones as 'other'." Otherwise, every new value breaks somebody's app.

## Null, missing, empty

| JSON | Meaning |
|---|---|
| `"note": null` | the field exists, there is no value |
| field is missing | in PATCH: "do not change"; in an answer: "I do not tell you" |
| `"note": ""` | an empty text; avoid it for "nothing" |
| `"items": []` | an empty list; never `null` for lists |

In answers, always send all fields, also with `null`. Then clients see what there is.

## Leave room to grow

A list should **not** be a bare array:

```json
[ { "id": 1 }, { "id": 2 } ]
```

Where would you put the information about the next page? So put an object around it:

```json
{
  "items": [{ "id": 1 }, { "id": 2 }],
  "next_cursor": "eyJpZCI6Mn0"
}
```

A single thing needs no envelope: `{"id": 7, …}` and not `{"data": {"id": 7}}`. Some APIs always use `data`. That is fine as well, if it is **always** done. An additional `"success": true` is superfluous, because the status code says it.

Also: an object instead of a value, if more could come. `"address": {"city": "Bonn"}` can grow, `"address": "Bonn"` cannot.

## Related things

```json
{ "id": "ord_1", "customer_id": "cus_3" }
{ "id": "ord_1", "customer": { "id": "cus_3", "name": "Ana" } }
```

The first form is small, the second saves a request. A good solution is the first as the standard, and the second on request: `GET /orders/ord_1?expand=customer`. Allow only one level and a fixed list.

## Text and safety

- UTF-8, always.
- No HTML in the data. The client decides how something looks.
- Do not calculate for the display: send `1450` and `EUR`, not only `"14,50 €"`.
- `Content-Type: application/json` is enough; a `charset` is not needed.

## Practice

:::question Q1. How do you send a moment in time?
**Answer:** As text in RFC 3339 format in UTC, for example `2026-12-28T09:30:00Z`.
:::

:::question Q2. Why no floating-point numbers for money?
**Answer:** Many decimal fractions cannot be represented exactly, and the errors add up. Use the smallest unit as a whole number, or text, with the currency.
:::

:::question Q3. Why should a list not be a bare array?
**Answer:** You could not add anything later, for example the cursor for the next page, without breaking clients.
:::

:::question Q4. What do you tell clients about enums?
**Answer:** That new values can be added at any time and that they should treat unknown ones as "other".
:::

:::question Q5. Which value does an empty list have?
**Answer:** `[]`, never `null`. Then clients can always loop over it.
:::

:::exercise Repair this answer
```json
{"OrderID": 12, "cust": "Ana", "total": 14.5, "date": "03/04/26", "paid": 1, "Items": null, "state": 3}
```

**Solution**

```json
{
  "id": "12",
  "customer": { "id": "cus_3", "name": "Ana" },
  "total": { "amount": 1450, "currency": "EUR" },
  "created_at": "2026-04-03T10:00:00Z",
  "is_paid": true,
  "items": [],
  "status": "shipped"
}
```

Same style for all names, currency added, a clear date, a real yes/no value, an empty list, and a status that can be read.
:::

:::exercise Yen and euros
Write a function that shows `{amount, currency}` correctly for EUR, JPY and KWD.

**Solution**

```js
function show({ amount, currency }, locale = "en-US") {
  const format = new Intl.NumberFormat(locale, { style: "currency", currency });
  const digits = format.resolvedOptions().maximumFractionDigits;
  return format.format(amount / 10 ** digits).replace(/\u00a0/g, " ");
}

console.log(show({ amount: 1450, currency: "EUR" }), show({ amount: 1450, currency: "JPY" }), show({ amount: 1450, currency: "KWD" }));
```

```text
€14.50 ¥1,450 KWD 1.450
```

Calculating with whole numbers, dividing only for the display.
:::

:::remember
- One way of writing names, whole words, with the unit.
- Time in RFC 3339 and UTC; money as whole numbers with a currency.
- Enums as text, and new values are possible.
- Lists in an object, `[]` instead of `null`.
- Big IDs as text.
:::
