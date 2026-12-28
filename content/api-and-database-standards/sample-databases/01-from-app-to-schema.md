# From an App to a Schema

:::goals
- Use a fixed way from "an app like …" to tables
- Estimate amounts of data and requests
- Decide when one database is enough
- Know how to read the designs in this book
:::

## About this book

You will design databases in the style of apps that everybody knows. This is the best training: you already know what the app does.

:::note These are learning models
The real companies do not publish their complete schemas. The designs here are our own, simple models that solve the same tasks. Where we mention how a company really works, it comes from its public talks and articles, and may have changed since then. Names of companies and products belong to their owners; this book has no connection with them.
:::

:::eli10 Drawing a cat
If you want to learn to draw, you do not begin with an invented animal but with a cat. You know what a cat looks like, so you notice at once if a leg is missing. With known apps, it is the same: you notice at once if your design cannot do something.
:::

## The method in six steps

```mermaid
flowchart LR
  A["1. What can it do?"] --> B["2. Things and relationships"]
  B --> C["3. Tables and rules"]
  C --> D["4. The five most frequent questions"]
  D --> E["5. How much?"]
  E --> F["6. What breaks first?"]
```

**1. What can it do?** Write down 5 to 8 abilities, and also what you leave out. "Watch films, continue where I stopped, my list, profiles. Not: payments in detail."

**2. Things and relationships.** Nouns become tables, verbs become relationships. Draw the ER diagram.

**3. Tables and rules.** Types, keys, `NOT NULL`, `UNIQUE`, `CHECK`.

**4. The questions.** What does the app ask thousands of times per second? Each needs an index or a prepared answer.

**5. How much?** Rough numbers, see below.

**6. What breaks first?** One table or one kind of question becomes a problem before all others. Solve only this one.

## Estimating

:::eli10 How many sweets are in the glass?
Nobody counts them one by one. You count one layer and multiply it by the number of layers. "About 400" is a good answer. Nobody needs "exactly 397".
:::

A few numbers are enough:

- a day has 86,400 seconds; calculate with **100,000**
- the peak is about **3 to 5 times** the average
- a normal row with its indexes: **100 to 500 bytes**
- one million rows per day are about **12 per second**

```python
def estimate(name, users, actions_per_day, bytes_each, reads_per_write):
    per_day = users * actions_per_day
    writes = per_day / 86_400
    print(f"{name}: {writes:,.0f} writes/s, peak {writes * 4:,.0f}, "
          f"reads {writes * reads_per_write:,.0f}/s, {per_day * 365 * bytes_each / 1e12:,.1f} TB per year")

estimate("small shop    ", 10_000, 0.1, 500, 100)
estimate("popular chat  ", 5_000_000, 40, 300, 2)
estimate("giant network ", 500_000_000, 10, 300, 100)
```

```text
small shop    : 0 writes/s, peak 0, reads 1/s, 0.0 TB per year
popular chat  : 2,315 writes/s, peak 9,259, reads 4,630/s, 21.9 TB per year
giant network : 57,870 writes/s, peak 231,481, reads 5,787,037/s, 547.5 TB per year
```

The result decides:

| Writes per second (peak) | What you need |
|---|---|
| up to about 1,000 | one normal PostgreSQL |
| up to about 10,000 | one big PostgreSQL, partitions, read copies, cache |
| far more | split the data over many servers (*sharding*), or special databases |

Almost all apps stay in the first line for ever. **Do not build for 500 million users if you have 500.**

## Tools that appear again and again

| Tool | Solves |
|---|---|
| Index in the order of the question | "my latest …" |
| Cursor pagination | endless lists |
| Counter column | "12,403 likes" |
| Condition in the `UPDATE`, `UNIQUE`, `EXCLUDE` | two at the same time |
| Partitions by time | endlessly growing tables |
| Cache (Redis) | the same question from many |
| Queue / outbox | work that may happen later |
| Object store + CDN | pictures and videos |
| Search engine | finding with typing mistakes |
| Sharding by user | too much for one server |

:::concept The large things are never in the database
Pictures, films, music and documents lie in an object store such as S3. The database contains only the key, the size and the type. This is true for every app in this book.
:::

## Splitting data: sharding

If one server is no longer enough, the rows are spread over several, by a **shard key**: for example, all data of a user on one server.

```mermaid
flowchart LR
  A["App: user 4711"] --> H{"hash(4711) % 4 = 3"}
  H --> S0[("Shard 0")]
  H --> S1[("Shard 1")]
  H --> S2[("Shard 2")]
  H --> S3[("Shard 3")]
```

Questions about **one** user are fast. Questions about **all** become hard. So the choice of the key is the most important decision, and hard to change. In the following chapters, we ask each time: what would it be?

## Practice

:::question Q1. Why do you write down what you leave out?
**Answer:** Otherwise the design never ends. Clear limits show others what the model covers and what not.
:::

:::question Q2. How many writes per second are 10 million rows per day?
**Answer:** About 10,000,000 / 86,400 ≈ 116 on average, about 350 to 600 at the peak. A normal database can do that.
:::

:::question Q3. Where do pictures and videos belong?
**Answer:** In an object store, delivered by a CDN. The database only knows their key and properties.
:::

:::question Q4. What is a shard key?
**Answer:** The value that decides on which server a row lies, for example the user ID.
:::

:::question Q5. What do you look for in step 6?
**Answer:** The part that reaches its limit first: a fast-growing table, a very frequent question, or a row that everybody wants to change at the same time.
:::

:::exercise Try the method
An app for shared shopping lists. Go through steps 1 to 4.

**Solution**

1. Lists, several people per list, entries, ticking off; not: prices, shops. 2. `users`, `lists`, `list_members` (many to many), `items`. 3. `list_members PRIMARY KEY (list_id, user_id)`, `items (id, list_id, name, quantity, checked_at, checked_by, position)`. 4. "My lists" → index `list_members (user_id)`; "entries of a list" → `items (list_id, position)`; "what is new since …" → `updated_at` for synchronising phones.
:::

:::exercise Estimate
A weather app: 2 million users, each opens it 5 times a day. The data changes once an hour for 50,000 places. Which numbers matter?

**Solution**

Reading: 10 million per day ≈ 116 per second, peak about 500. Writing: 50,000 rows per hour ≈ 14 per second. Everything fits easily into one database. As all people in a town get the same answer, a cache with `max-age=600` answers more than 95 % without the database.
:::

:::remember
- Abilities, things, tables, questions, amounts, bottleneck.
- Rough numbers are enough: 100,000 seconds per day, peak times four.
- One database is enough for almost everybody.
- Big files never into the database.
- Solve only the bottleneck that you really have.
:::
