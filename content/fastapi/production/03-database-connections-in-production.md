# Database Connections in Production

:::goals
- Calculate the right pool size for all processes
- Understand each setting of the pool
- Use PgBouncer correctly
- Survive a restart of the database
- Recognise and repair the usual connection errors
:::

## The sum counts

:::eli10 The car park
A car park has 100 places. Each company in the building may reserve some. If ten companies reserve 20 each, the last ones stand in front of a closed barrier, although many reserved places are empty.
:::

PostgreSQL allows 100 connections by default. Each one is a process and needs memory. So count **everything** that connects:

```mermaid
flowchart LR
  A["3 servers × 4 workers × 15"] --> P[("PostgreSQL: max_connections 100")]
  J["Workers for jobs: 10"] --> P
  M["Migrations, monitoring, admins: 5"] --> P
```

```python
def connections(servers, workers, pool_size, max_overflow, others=15, during_deploy=2):
    app = servers * workers * (pool_size + max_overflow)
    return app + others, app * during_deploy + others

normal, deploying = connections(3, 4, 5, 10)
print("normal:", normal, "| during a deployment:", deploying, "| allowed: 100")
print("smaller pool:", connections(3, 4, 2, 1))
```

```text
normal: 195 | during a deployment: 375 | allowed: 100
smaller pool: (51, 87)
```

With 195 instead of 100, some requests get `FATAL: sorry, too many clients already`, and it happens exactly during a peak or a deployment.

## Small pools are fast

It sounds wrong, but a database with 8 cores can work on about 16 to 30 queries at the same time. If 200 queries come in at once, they disturb each other, and **all** become slower. It is better if requests wait for a moment in your app's queue. A rule of thumb for all active connections together: `cores × 2 + a few`, then measure.

## The settings

```python norun
engine = create_async_engine(
    url,
    pool_size=5,            # stay open
    max_overflow=5,         # more in a peak, closed afterwards
    pool_timeout=5,         # wait this long for a free one, then error (default: 30!)
    pool_recycle=1800,      # replace after 30 minutes
    pool_pre_ping=True,     # check before use, about 0.5 ms
    connect_args={
        "timeout": 5,                                     # opening a connection
        "command_timeout": 10,                            # one query, in the driver
        "server_settings": {
            "application_name": "shop-api",               # visible in pg_stat_activity
            "statement_timeout": "10000",                 # one query, in the server
            "idle_in_transaction_session_timeout": "30000",
        },
    },
)
```

`pool_timeout=30` means that a user waits for half a minute and then sees an error. With 5 seconds, the app says earlier "I am overloaded".

You can watch the pool:

```python local
from sqlalchemy import create_engine
from sqlalchemy.exc import TimeoutError
from sqlalchemy.pool import QueuePool

engine = create_engine("sqlite://", poolclass=QueuePool, pool_size=2, max_overflow=1,
                       pool_timeout=0.05, connect_args={"check_same_thread": False})
borrowed = [engine.connect() for _ in range(3)]
print("in use:", engine.pool.checkedout(), "| extra:", engine.pool.overflow())
try:
    engine.connect()
except TimeoutError as e:
    print(str(e).split("(")[0].strip())
for c in borrowed:
    c.close()
print("in use:", engine.pool.checkedout(), "| waiting ready:", engine.pool.checkedin())
```

```text
in use: 3 | extra: 1
QueuePool limit of size 2 overflow 1 reached, connection timed out, timeout 0.05
in use: 0 | waiting ready: 2
```

This message, **QueuePool limit … reached**, is the most frequent database error in production. The first reaction "make the pool bigger" is usually wrong. Look for:

1. **Slow queries** that hold connections for a long time.
2. **Waiting inside a transaction**: the route asks the database, then calls a payment service for 3 seconds, and holds the connection all the time.
3. **Forgotten sessions** that are never closed. Always use `async with`.

```python norun
# bad: the connection is borrowed for 3 seconds
order = await session.get(Order, 7)
receipt = await payments.charge(order.cents)          # 3 s
order.status = "paid"; await session.commit()

# good: two short transactions
order = await session.get(Order, 7)
cents = order.cents
await session.commit()                                 # gives the connection back
receipt = await payments.charge(cents, idempotency_key="order-7")
await mark_as_paid(session, 7, receipt)                # UPDATE … WHERE status = 'new'
```

## PgBouncer: one pool for all

With many servers or serverless functions, own pools are not enough. **PgBouncer** stands in between: 1,000 clients share 20 real connections.

```mermaid
flowchart LR
  A1["App 1"] --> B["PgBouncer: 1000 in, 20 out"]
  A2["App 2"] --> B
  A3["App … 50"] --> B
  B --> P[("PostgreSQL")]
```

| Mode | A real connection belongs to you |
|---|---|
| session | until you hang up |
| **transaction** | until the commit; the usual choice |
| statement | for one query |

In transaction mode, each transaction may run on a different connection. Things that belong to a session break: `SET`, `LISTEN`, session locks, temporary tables. Prepared statements work since PgBouncer 1.21 with `max_prepared_statements`; otherwise switch off the driver's cache with `"statement_cache_size": 0`. In SQLAlchemy, use `poolclass=NullPool` or a small pool. Managed offers: RDS Proxy, Supabase, Neon.

## When the database restarts

An update, a failover, a network problem: open connections die. The next query raises `InterfaceError` or `ConnectionDoesNotExistError`.

- `pool_pre_ping=True` replaces dead connections before use.
- A transaction in the middle is lost. Reading may be repeated; writing only if it is idempotent.
- After a failover, the name of the database points to another computer. Do not keep the address: connect again.

```python
import random

def with_retry(work, attempts=3, base=0.1, sleep=lambda s: None):
    for n in range(attempts):
        try:
            return work()
        except ConnectionError:
            if n == attempts - 1:
                raise
            sleep(base * 2 ** n * random.uniform(0.5, 1.5))

answers = iter([ConnectionError(), ConnectionError(), "row"])
def query():
    a = next(answers)
    if isinstance(a, Exception):
        raise a
    return a

print(with_retry(query))
```

```text
row
```

## Look inside

```sql norun
SELECT application_name, state, count(*), max(now() - state_change) AS longest
FROM pg_stat_activity
WHERE datname = current_database()
GROUP BY 1, 2 ORDER BY 3 DESC;
```

| state | Meaning |
|---|---|
| `active` | working |
| `idle` | open, waiting in a pool; harmless |
| `idle in transaction` | **dangerous**: a transaction was started and forgotten; it holds locks |

## Read replicas

Copies of the database that can only be read take work away. They are a few milliseconds to seconds behind. The trap: a user saves something, reads from the copy, and does not see their own change. So read from the main database for a moment after writing. Two engines, two dependencies: `Session` and `ReadSession`.

## Practice

:::question Q1. How do you calculate the maximum of connections of an app?
**Answer:** Servers × workers × (pool_size + max_overflow), and double during a deployment, plus everything else that connects.
:::

:::question Q2. "QueuePool limit reached". What do you look for first?
**Answer:** What holds the connections so long: slow queries, calls to other services inside a transaction, sessions that are not closed. A bigger pool usually only moves the problem.
:::

:::question Q3. What does PgBouncer do in transaction mode?
**Answer:** It lends a real connection only for the time of a transaction. So thousands of clients can share a few connections.
:::

:::question Q4. Why is "idle in transaction" dangerous?
**Answer:** The transaction holds locks and prevents the database from cleaning up old rows, although nothing happens in it.
:::

:::question Q5. What does pool_pre_ping cost, and what does it bring?
**Answer:** A tiny query before each use, about half a millisecond. In return, dead connections are replaced, and users do not see an error after a restart.
:::

:::exercise Plan the numbers
RDS allows 200 connections. You have up to 6 containers with one worker each, 2 job workers with 5 connections each, and want to keep 20 free for admins. Which pool?

**Solution**

200 − 20 − 2 × 5 × 2 (deployment) = 160 for the API. During a deployment there are 12 containers: 160 / 12 ≈ 13. So `pool_size=5, max_overflow=5` leaves some reserve. If the platform may scale up to 30 containers, you need PgBouncer or RDS Proxy.
:::

:::exercise Find the reason
Every night at 2:00 there are database errors for ten minutes. The app has little traffic then. What could it be?

**Solution**

Something else is busy: a backup, a big report or a cleaning job, which holds locks or all connections. Look at `pg_stat_activity` at this time, or at the log with `log_lock_waits = on`. A migration or `VACUUM FULL` started by cron is a typical culprit. Repair: smaller steps, a `lock_timeout`, its own limit of connections for the job's user (`ALTER ROLE jobs CONNECTION LIMIT 5`).
:::

:::remember
- Count connections of all processes, and double them for deployments.
- Small pools, short transactions, no foreign calls inside them.
- Set time limits: for the pool, the connection and the query.
- PgBouncer in transaction mode for many clients.
- `pool_pre_ping` and repeats survive a restart.
:::
