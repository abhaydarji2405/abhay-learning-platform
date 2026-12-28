# What Is an API?

:::goals
- Explain what an API is, with and without computer words
- Know the main kinds of APIs
- See why standards save time and money
- Read a first request and answer
:::

## A menu for programs

:::eli10 The restaurant
You sit in a restaurant. You do not walk into the kitchen and cook. You look at the menu, tell the waiter what you want, and after a while the food arrives. You do not need to know how the oven works. The menu says what you can order, and the waiter carries messages. An API is menu and waiter for programs.
:::

**API** means *application programming interface*. It is a fixed way in which one program asks another one for something. The weather app on your phone does not measure any temperature. It asks the API of a weather service.

```mermaid
flowchart LR
  P["Phone app"] --> A["API"]
  W["Website"] --> A
  T["Partner company"] --> A
  A --> D[("Database")]
```

One API can serve many clients. The database stays behind it, and nobody touches it directly. This has three advantages:

- **Protection**: the API checks who may see what.
- **Freedom**: you can rebuild the inside, and nobody outside notices.
- **Reuse**: the rules are written once and not in each app again.

## The first conversation

```http
GET /v1/products/7 HTTP/1.1
Host: api.shop.example
Accept: application/json
```

```http
HTTP/1.1 200 OK
Content-Type: application/json

{ "id": 7, "name": "Green tea", "price_cents": 450, "currency": "EUR" }
```

The question has a **method** (`GET`: I want to read) and an **address**. The answer has a **status code** (`200`: it worked) and **data** in JSON. The next chapters look at each part.

You can try this in a browser: open the developer tools (F12), then the tab *Network*, and load any page. Each line is such a conversation.

## Which kinds are there?

| Kind | Idea | Typical use |
|---|---|---|
| **REST** | things with addresses, standard methods | most web APIs |
| **GraphQL** | the client writes down which fields it wants | many different screens |
| **gRPC** | call functions on another computer, binary and fast | between own services |
| **WebSocket** | a line that stays open in both directions | chat, games |
| **Webhook** | the server calls *you* when something happens | payments, Git events |

This course is mainly about REST, because it is by far the most common. Chapter 15 compares the others.

By audience, we also speak of **private** APIs (only your own apps), **partner** APIs (some companies), and **public** APIs (everybody). The more strangers use it, the more important the standards become, because you cannot call them all and tell them that something has changed.

## Why standards?

:::eli10 The right side of the road
In every town in the country, cars drive on the same side. Nobody has to learn it again in each street. It does not matter so much which side it is. It matters that everybody does the same.
:::

Look at two APIs with the same purpose:

```text noout
A bad one                        A good one
POST /getUserById  {"id": 7}     GET    /users/7
GET  /deleteUser?user=7          DELETE /users/7
POST /users/list-all             GET    /users?limit=20
200 {"error": "not found"}       404 {"code": "user_not_found"}
```

On the right, you can **guess** how orders work, after you have seen users. Tools understand it too: browsers may keep GET answers, proxies may repeat them, monitoring counts 404 separately. On the left, `GET /deleteUser` is dangerous: a search engine or a preview in a chat follows the link and deletes somebody.

Standards you will meet:

| Standard | Defines |
|---|---|
| RFC 9110 | HTTP: methods, status codes, headers |
| RFC 8259 | JSON |
| RFC 9457 | the format of errors |
| RFC 3339 | how to write date and time |
| OpenAPI 3.1 and 3.2 | description of an API that programs can read |
| OAuth 2.0 / 2.1, OpenID Connect | access and login |

An **RFC** is a public document that describes a rule of the internet.

## What makes an API good?

Remember five words:

1. **Predictable**: the same thing works the same way everywhere.
2. **Honest**: status codes and errors tell the truth.
3. **Safe**: nobody sees or changes more than allowed.
4. **Patient**: old clients go on working when something new is added.
5. **Explained**: with examples that work.

A good test: give the documentation to somebody who does not know your project. How many minutes until their first successful call? For good public APIs it is less than five.

## Design first

:::eli10 The drawing before the house
Moving a wall on paper takes a second. Moving a wall made of stone takes a week. So first draw the house and show it to the people who are going to live in it.
:::

```mermaid
flowchart LR
  A["Understand: who needs what?"] --> B["Design: addresses, fields, errors"]
  B --> C["Show it to clients"]
  C --> B
  C --> D["Build"]
  D --> E["Publish and watch"]
```

Write down the most important conversations as examples before the first line of code. The people who build the app can already work with invented answers (a *mock*), while the server is still being built.

## Practice

:::question Q1. What is an API?
**Answer:** A fixed way in which one program asks another one for data or actions, without knowing its inside.
:::

:::question Q2. Why does the phone app not talk to the database directly?
**Answer:** Then every user could read and change everything, and each change of a table would break all installed apps. The API checks rights and hides the inside.
:::

:::question Q3. Name two problems with GET /deleteUser?user=7.
**Answer:** GET should only read, so browsers, caches and search engines call it without asking and delete data. And the action is in the address, although there is a method for it: DELETE.
:::

:::question Q4. What is a webhook?
**Answer:** A call in the opposite direction: the service calls an address of yours when something has happened, instead of you asking again and again.
:::

:::question Q5. Why should you design before you build?
**Answer:** Changes on paper are cheap. When clients already use an API, every change can break them.
:::

:::exercise Find APIs around you
Think of a ride with a taxi app. Which other services does it probably ask through APIs?

**Solution**

Maps and routes, position of the drivers, payment, messages (SMS, push), login with Google or Apple, weather or traffic for the price, customer service. One screen can easily use ten APIs.
:::

:::exercise Describe a library
Write down three things (nouns) and five conversations for the API of a town library.

**Solution**

Things: books, members, loans. Conversations: search for books (`GET /books?q=dragon`), look at one (`GET /books/12`), borrow (`POST /loans`), see my loans (`GET /loans?member=me`), give back (`POST /loans/90/return` or `PATCH /loans/90`). Notice: the nouns become addresses, the verbs become methods.
:::

:::remember
- An API is menu and waiter: you order, and the kitchen stays hidden.
- It protects data, keeps the inside free, and serves many clients.
- REST is the most common style; others fit special needs.
- Standards make APIs guessable for people and tools.
- Design first, with examples.
:::
