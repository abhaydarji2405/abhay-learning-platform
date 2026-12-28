# Resources and URLs

:::goals
- Find the resources of a problem
- Build addresses that people can guess
- Decide between nesting and filters
- Handle actions that do not fit into CRUD
- Choose good IDs
:::

## Nouns, not verbs

:::eli10 Shelves in a shop
In a supermarket, the signs say "Bread", "Milk", "Fruit", and not "Take bread here" or "Look at milk". What you do there (look, take, put back) is the same at every shelf. In an API, the addresses are the signs, and the methods are what you do.
:::

A **resource** is a thing with an address: a product, an order, a user, also a report. There are two basic forms:

```text noout
/products          the collection
/products/7        one member of it
```

With five methods, you get everything you usually need:

| | `/products` | `/products/7` |
|---|---|---|
| GET | list | one |
| POST | create a new one | – |
| PUT | – | replace |
| PATCH | – | change a part |
| DELETE | – | delete |

## The rules for names

1. **Plural nouns**: `/products/7`, not `/product/7`. Always the same, also for one.
2. **Lower case with hyphens**: `/order-items`, not `/orderItems` or `/Order_Items`.
3. **No verbs**: `/products`, not `/getProducts`.
4. **No file ending**: `/report`, not `/report.json`. The format is in the header.
5. **No slash at the end.** Choose one form, and answer the other with 404 or a redirect.
6. **Words of your customers**, not the names of your tables. `/customers`, even if the table is called `crm_usr_v2`.

A small checker, as you can use it in CI:

```python
import re

def problems(path: str) -> list[str]:
    found = []
    for part in path.strip("/").split("/"):
        if re.fullmatch(r"\{\w+\}|v\d+", part):
            continue
        if part != part.lower() or "_" in part:
            found.append(f"{part}: lower case with hyphens")
        if re.match(r"(get|create|update|delete|list|fetch)", part, re.I):
            found.append(f"{part}: verb")
        elif not part.endswith("s"):
            found.append(f"{part}: plural?")
    if path != "/" and path.endswith("/"):
        found.append("slash at the end")
    return found

for p in ["/v1/products/{id}", "/getUser/{id}", "/orderItems/", "/customer/{id}/orders"]:
    print(f"{p:24}", problems(p) or "ok")
```

```text
/v1/products/{id}        ok
/getUser/{id}            ['getUser: lower case with hyphens', 'getUser: verb']
/orderItems/             ['orderItems: lower case with hyphens', 'slash at the end']
/customer/{id}/orders    ['customer: plural?']
```

## Nesting

Something belongs to something else: `/orders/118/items`. That is easy to read. But do not go deeper than **one** level:

```text noout
bad:   /customers/3/orders/118/items/2/product/reviews
good:  /products/7/reviews
```

If the thing has its own ID, it gets its own address:

```text noout
GET /customers/3/orders      orders of a customer (a shortcut)
GET /orders?customer_id=3    the same as a filter
GET /orders/118              one order: no customer needed
```

```mermaid
flowchart LR
  C["/customers"] --> C1["/customers/3"]
  C1 --> CO["/customers/3/orders"]
  O["/orders"] --> O1["/orders/118"]
  O1 --> OI["/orders/118/items"]
  CO -. the same things .-> O
```

The rule: nest only if the inner thing cannot exist without the outer one. An order item does not make sense without its order. An order exists as its own thing.

## Actions

Not everything is create, read, change and delete. What about "cancel the order" or "pay"? Three ways, in this order:

1. **Change a field**: `PATCH /orders/118 {"status": "cancelled"}`. Simple, if nothing else happens.
2. **Make a noun of it**: `POST /orders/118/refunds {"amount_cents": 500}`. A refund is a thing with an ID, a date and a state. This is often the best way.
3. **Action as a sub-address**: `POST /orders/118/cancel`. Use POST and only for real actions with rules of their own.

Number 3 is not "pure", but clear, and many good APIs do it. Bad is only a mixture of all kinds without a plan.

## Singletons and "me"

Some things exist only once: `/me` (the logged-in user), `/me/settings`, `/orders/118/invoice`. These do not have an ID and are written in the singular.

`/me` has one more advantage: the client does not send an ID that it could change.

## Which IDs?

| ID | Good | Bad |
|---|---|---|
| `118` | short, readable | can be guessed, tells how many orders you have |
| UUIDv4 | cannot be guessed | long, random order is bad for indexes |
| **UUIDv7** | cannot be guessed, sorted by time | shows the time of creation |
| `ord_01JF8…` | says what it is, good for errors | must be made by you |

```python
import uuid

a, b = uuid.uuid7(), uuid.uuid7()
print(a.version, a < b, len(str(a)))
```

```text
7 True 36
```

For public APIs, UUIDv7 or a prefix with a random part is a good choice. An ID that cannot be guessed does **not** replace checking the rights.

:::tip IDs are text for clients
Describe IDs as strings in the API, even if you have numbers inside. JavaScript can only represent whole numbers exactly up to 2⁵³. Clients should not calculate with IDs anyway.
:::

## Addresses that people see

For websites, `/products/green-tea-7` is nicer. This readable part is called a **slug**. Keep the ID in it, because names change. In the API itself, the ID alone is enough.

Good addresses stay. If one has to change, answer the old one with `308 Permanent Redirect` or keep it alive.

## Practice

:::question Q1. What is wrong with POST /createOrder?
**Answer:** The verb is in the address. Better: `POST /orders`. The method already says that something is created.
:::

:::question Q2. When do you nest addresses?
**Answer:** When the inner thing does not exist without the outer one, and only one level deep. Things with their own ID get their own address.
:::

:::question Q3. How do you show a refund in the API?
**Answer:** As a resource: `POST /orders/118/refunds`. It has an ID, an amount, a state and a history, and you can read it later.
:::

:::question Q4. Why /me instead of /users/{id} for your own profile?
**Answer:** The user comes from the token. The client cannot insert a foreign ID by mistake or on purpose.
:::

:::question Q5. What speaks against public IDs such as 1, 2, 3?
**Answer:** They can be guessed and tried one after the other, and they show how much business you have.
:::

:::exercise Improve these addresses
`GET /get_all_users`, `POST /user/7/delete`, `GET /Orders/List?cust=3`, `POST /sendInvoiceEmail/118`, `GET /products/search/tea`

**Solution**

`GET /users`, `DELETE /users/7`, `GET /orders?customer_id=3`, `POST /orders/118/invoice-emails` (or `POST /invoices/118/send`), `GET /products?q=tea`.
:::

:::exercise Design a school
A school has classes, teachers, pupils, lessons and marks. Write down the ten most important addresses.

**Solution**

```text noout
GET  /classes                      GET  /classes/4/pupils
GET  /teachers/9                   GET  /lessons?class_id=4&date=2026-09-14
POST /pupils                       GET  /pupils/77
POST /pupils/77/marks              GET  /pupils/77/marks?subject=math
POST /class-transfers              PATCH /lessons/300
```

A change of class is its own resource (`class-transfers`), because date and reason should be kept.
:::

:::remember
- Addresses are plural nouns in lower case with hyphens.
- Collection and member; at most one level of nesting.
- Actions: change a field, make a noun, or a clear sub-address with POST.
- `/me` for your own things.
- Public IDs should not be guessable, and rights are checked anyway.
:::
