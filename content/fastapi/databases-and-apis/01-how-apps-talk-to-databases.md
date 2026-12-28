# How Apps Talk to Databases

:::goals
- Follow a query from your code to the disk and back
- Explain drivers, connections, pools and ORMs
- Choose a database for a project
- Read and write a database URL
:::

## The way of a query

:::eli10 The library with a counter
You want a book from a huge library. You do not walk through the shelves yourself. You go to the counter, show your card, and write a slip: "all books by Orwell". A librarian finds them quickly with the catalogue and hands them over. The counter is the connection, the slip is SQL, and the librarian is the database server.
:::

```mermaid
sequenceDiagram
  participant A as Your route
  participant O as SQLAlchemy
  participant P as Pool
  participant D as Driver (asyncpg)
  participant S as PostgreSQL
  A->>O: select(User).where(User.id == 7)
  O->>P: give me a connection
  P-->>O: an open one
  O->>D: SELECT … WHERE id = $1, value 7
  D->>S: bytes over TCP, port 5432
  S-->>D: rows
  D-->>O: Python values
  O-->>A: a User object
  O->>P: take the connection back
```

| Part | Job | Examples |
|---|---|---|
| Database server | stores, searches, protects data | PostgreSQL, MySQL, MongoDB |
| Driver | speaks the language of the server | asyncpg, psycopg, aiomysql, PyMongo |
| Pool | keeps connections open | in SQLAlchemy, or PgBouncer |
| ORM or query builder | turns objects into SQL | SQLAlchemy, SQLModel |
| Migration tool | changes tables step by step | Alembic |

## The connection

Opening a connection is expensive: TCP (one round trip), TLS (one or two more), login (several), and PostgreSQL starts a **process** for each connection, with several megabytes of memory. Together, that is easily 20 to 50 ms, while the query itself needs 1 ms.

So connections are kept open and shared:

:::eli10 Bicycles at the station
Nobody buys a new bicycle for each trip and throws it away afterwards. At the station there are ten bicycles. You take one, ride, and bring it back. If all ten are in use, you wait a moment.
:::

```mermaid
flowchart LR
  R1["Request 1"] --> P["Pool: 10 open connections"]
  R2["Request 2"] --> P
  R3["200 more requests"] --> P
  P --> D["PostgreSQL"]
```

200 users at the same time do not need 200 connections, because each uses one only for a few milliseconds.

## The database URL

```text noout
postgresql+asyncpg://shop_app:secret@db.example.com:5432/shop
└───┬────┘ └──┬──┘   └──┬───┘ └─┬──┘ └─────┬──────┘ └┬─┘ └┬─┘
 database   driver     user  password     host      port  name
```

| Database | URL for SQLAlchemy |
|---|---|
| PostgreSQL, async | `postgresql+asyncpg://user:pw@host/db` or `postgresql+psycopg://…` |
| MySQL, async | `mysql+aiomysql://user:pw@host/db?charset=utf8mb4` |
| SQLite, async | `sqlite+aiosqlite:///./shop.db` |
| MongoDB (without SQLAlchemy) | `mongodb://user:pw@host:27017/shop` |
| Redis (without SQLAlchemy) | `redis://host:6379/0` |

```python local
from sqlalchemy import URL, make_url

url = URL.create("postgresql+asyncpg", username="app", password="p@ss/word",
                 host="localhost", database="shop")
print(url)
print(url.render_as_string(hide_password=False))
print(make_url("postgresql+psycopg://a:b@db:5433/x").port)
```

```text
postgresql+asyncpg://app:***@localhost/shop
postgresql+asyncpg://app:p%40ss%2Fword@localhost/shop
5433
```

Special characters in the password must be written as `%40` and so on. `URL.create` does it for you. Printing the URL hides the password.

## Which database?

```mermaid
flowchart TD
  Q["What do you store?"] --> T{"Things with relations: users, orders, bookings?"}
  T -- yes --> PG["PostgreSQL"]
  T -- no --> K{"Short-lived: cache, sessions, counters?"}
  K -- yes --> RE["Redis, next to a main database"]
  K -- no --> F{"Documents with changing shapes?"}
  F -- yes --> MO["PostgreSQL with JSONB, or MongoDB"]
  F -- no --> S["One user, one file: SQLite"]
```

| | Good for | Less good for |
|---|---|---|
| **PostgreSQL** | almost everything; strong rules, JSON, full-text search | – |
| **MySQL** | web apps, many hosting offers | complex types and queries |
| **SQLite** | one computer, tests, small sites | many writers, several servers |
| **MongoDB** | documents that belong together and are read as a whole | many relations, reports |
| **Redis** | speed: cache, sessions, limits, queues | the only place for important data |

:::tip If you do not know: PostgreSQL
It fits nearly every start. You can add others when you can name the problem that they solve.
:::

## A database on your computer

With Docker (volume 3 explains it):

```yaml
# compose.yaml
services:
  db:
    image: postgres:18
    environment:
      POSTGRES_USER: shop_app
      POSTGRES_PASSWORD: dev
      POSTGRES_DB: shop
    ports: ["127.0.0.1:5432:5432"]
    volumes: [db:/var/lib/postgresql]
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U shop_app -d shop"]
      interval: 2s
  redis:
    image: redis:8
    ports: ["127.0.0.1:6379:6379"]
volumes:
  db:
```

```bash
docker compose up -d --wait
docker compose exec db psql -U shop_app shop
```

:::note The examples in this volume
Most examples run on SQLite in memory, so that they work everywhere. With SQLAlchemy only the URL changes for PostgreSQL. Where the two differ, the text says so.
:::

## Sync or async?

With an async driver, routes are `async def`, and one process can serve very many waiting requests. With a sync driver, routes are `def` and run in threads. Both work. Do not mix: a sync driver inside `async def` blocks everybody.

## Practice

:::question Q1. What does a driver do?
**Answer:** It speaks the network protocol of the database and translates values between Python and the server. asyncpg is a driver for PostgreSQL.
:::

:::question Q2. Why does an app use a pool?
**Answer:** Opening a connection takes much longer than a small query. The pool keeps some open, lends them out, and limits their number.
:::

:::question Q3. What is in postgresql+asyncpg://app:pw@db:5432/shop?
**Answer:** Database type, driver, user, password, host, port and the name of the database.
:::

:::question Q4. You build a shop. Which database, and what could Redis do in addition?
**Answer:** PostgreSQL for users, products and orders. Redis for the cache, sessions, rate limits and job queues.
:::

:::question Q5. How many connections do 200 requests at the same time need?
**Answer:** Far fewer than 200. If each uses a connection for 5 ms, ten connections can do about 2,000 queries per second.
:::

:::exercise Calculate a pool
Each request holds a connection for 20 ms. There are 300 requests per second. How many connections are busy on average, and what size do you choose?

**Solution**

```python
import math

busy = 300 * 0.020
print(busy, "busy on average; pool size about", math.ceil(busy * 1.5))
```

```text
6.0 busy on average; pool size about 9
```

Requests per second × time each = busy connections (Little's law). Add a reserve for peaks. If the pool must be far bigger than that, the queries are too slow.
:::

:::exercise Find the mistake
The app cannot connect: `postgresql+asyncpg://app:my#pass@localhost:5432/shop`. Why?

**Solution**

`#` has a special meaning in addresses: everything after it is a "fragment". The parser sees the wrong password and host. Write `my%23pass`, or build the URL with `URL.create`.
:::

:::remember
- Code → ORM → pool → driver → server.
- Connections are expensive: open few, reuse them.
- PostgreSQL is the normal choice; SQLite for small things; Redis next to it.
- Async driver with `async def`, sync driver with `def`.
- The URL comes from the environment, never from the code.
:::
