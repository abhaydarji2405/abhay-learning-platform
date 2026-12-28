# Connections and Pools

:::goals
- Explain what a pool does
- Set size and time limits
- Calculate the connections of a whole system
- Know what PgBouncer, proxies and serverless are about
:::

## Lending instead of buying

:::eli10 The bicycles in front of the station
Nobody builds a new bicycle for each trip and throws it away afterwards. There are ten bicycles in front of the station. You take one, ride, and bring it back. If all are gone, you wait a moment. If somebody takes theirs home, soon nobody can ride any more.
:::

Opening a connection costs 5 to 50 milliseconds and a process on the server. A query often takes one. So programs keep some connections open: the **connection pool**.

```mermaid
flowchart LR
  R1["Request 1"] --> P["Pool: 3 connections"]
  R2["Request 2"] --> P
  R3["Request 3"] --> P
  R4["Request 4 waits"] -.-> P
  P --> D[("Database")]
```

A tiny pool shows the whole idea:

```js
class Pool {
  #free; #waiting = [];
  constructor(size) { this.#free = Array.from({ length: size }, (_, i) => `conn-${i + 1}`); }

  async acquire(timeoutMs) {
    if (this.#free.length) return this.#free.pop();
    return new Promise((resolve, reject) => {
      const entry = { resolve, timer: setTimeout(() => {
        this.#waiting.splice(this.#waiting.indexOf(entry), 1);
        reject(new Error("timeout: no free connection"));
      }, timeoutMs) };
      this.#waiting.push(entry);
    });
  }
  release(conn) {
    const next = this.#waiting.shift();
    if (next) { clearTimeout(next.timer); next.resolve(conn); } else this.#free.push(conn);
  }
}

const pool = new Pool(1);
const first = await pool.acquire(50);
const second = pool.acquire(50).then((c) => { console.log("second got", c); });
const third = pool.acquire(20).catch((e) => console.log("third:", e.message));
await third;
pool.release(first);
await second;
```

```text
third: timeout: no free connection
second got conn-1
```

## The four settings

| Setting | Meaning | Start with |
|---|---|---|
| **max** | how many at most | 10 for each process |
| **wait limit** | how long to wait for a free one | 3–5 s |
| **idle limit** | close after so much time without use | 5–10 min |
| **maximum age** | replace after this time | 30 min |

The names are different: SQLAlchemy `pool_size`, `pool_timeout`, `pool_recycle`; node-postgres `max`, `connectionTimeoutMillis`, `idleTimeoutMillis`, `maxLifetimeSeconds`; HikariCP (Java) `maximumPoolSize`, `connectionTimeout`, `maxLifetime`.

The maximum age helps with load balancers and firewalls that silently cut old connections, and after a failover.

## How big?

Two limits: what the **app** needs and what the **database** can take.

*Needs*: Little's law tells you how many are in use at the same time: requests per second × time that each holds a connection.

```python
def needed(requests_per_second, held_ms):
    return round(requests_per_second * held_ms / 1000, 1)

print("200/s, 5 ms :", needed(200, 5))
print("200/s, 50 ms:", needed(200, 50))
print("200/s, 50 ms + call to a partner 800 ms:", needed(200, 850))
```

```text
200/s, 5 ms : 1.0
200/s, 50 ms: 10.0
200/s, 50 ms + call to a partner 800 ms: 170.0
```

One connection is enough for 200 requests per second, if each holds it for only 5 ms! The most important lever is not the size of the pool but **how long you hold it**.

*Can take*: a database with 8 cores really works on about 16 to 25 queries at the same time. More connections only make it slower.

The sum over everything:

```text noout
processes × max + jobs + monitoring + admins   <   max_connections − 3
(and double the processes during a deployment)
```

## Rules in the code

1. **One pool for each process**, created at the start. Never one for each request.
2. **Always give back**, also with errors: `with`, `async with`, `try … finally`.
3. Take it late and give it back early. Do not hold it while you wait for something else.
4. One transaction = one and the same connection. `pool.query("BEGIN")` in node-postgres is a classic mistake: the next command may run on another connection.
5. No session settings with `SET` that stay behind for the next borrower. Use `SET LOCAL` inside a transaction.
6. Close the pool when the program ends.

If you take a second connection while you hold the first, the pool can lock itself: ten requests each hold one and each wait for a second one.

## Many clients: a pooler

With 50 containers or a thousand serverless functions, small pools add up to too much. A **pooler** stands in between:

```mermaid
flowchart LR
  F1["Function"] --> B["Pooler: PgBouncer, RDS Proxy, Supavisor"]
  F2["Function"] --> B
  F3["… 1000 more"] --> B
  B -- "25 connections" --> D[("PostgreSQL")]
```

In **transaction mode**, a real connection belongs to a client only during a transaction. Then `SET`, `LISTEN`, session locks and temporary tables no longer work as usual. For migrations, take the direct way, past the pooler.

Serverless functions: `max: 1` per instance plus a pooler, or a driver that speaks HTTP.

## Other databases

| | How it connects |
|---|---|
| PostgreSQL | one process per connection; expensive; pooler with many clients |
| MySQL | one thread per connection; cheaper; default 151 |
| MongoDB | the driver has a pool of up to 100 per server |
| Redis | one connection can carry many commands in a row; one per process is often enough |
| SQLite | a file: one writer at a time, `WAL` mode, `busy_timeout` |

## Looking inside

```sql
SELECT count(*) FILTER (WHERE state = 'active') AS working,
       current_setting('max_connections') AS allowed
FROM pg_stat_activity WHERE backend_type = 'client backend';
```

```text
 working | allowed
---------+---------
       0 | 100
(1 row)
```

Watch: used connections, **waiting time for a free one** (this number warns first), `idle in transaction`, and the oldest transaction.

| Error | Look for |
|---|---|
| pool timeout, database is bored | connections are not given back, or are held during foreign calls |
| pool timeout, database is full | slow queries |
| `too many clients` | sum over all processes too big |
| `terminating connection due to idle-in-transaction timeout` | forgotten `COMMIT` |
| sometimes `connection reset` | something in between closes old connections: maximum age |

## Practice

:::question Q1. What is a connection pool?
**Answer:** A set of open connections that requests borrow and give back. It saves the time to connect and limits the number.
:::

:::question Q2. What should you do before making the pool bigger?
**Answer:** Shorten the time for which connections are held: faster queries, shorter transactions, no foreign calls inside.
:::

:::question Q3. Why must a transaction use the same connection?
**Answer:** `BEGIN` applies to the connection on which it was sent. A command on another one is not part of the transaction.
:::

:::question Q4. What does a pooler in transaction mode do?
**Answer:** It assigns a real connection only for the time of a transaction. So thousands of clients share a few.
:::

:::question Q5. Which number warns first of an overload?
**Answer:** The waiting time for a free connection.
:::

:::exercise Find the leak
```js norun
app.get("/x", async (req, res) => {
  const client = await pool.connect();
  const r = await client.query("SELECT … WHERE id = $1", [req.query.id]);
  if (!r.rows.length) return res.sendStatus(404);
  client.release();
  res.json(r.rows[0]);
});
```

**Solution**

With 404 or an error, `release()` is never called. After ten such requests, the pool is empty, and everything stands still. Use `try { … } finally { client.release() }`, or, for a single query, simply `pool.query(…)`, which gives it back itself.
:::

:::exercise Calculate
4 servers with 2 processes each, `max: 15`, 3 job processes with 5 each. `max_connections = 200`. Is that enough, also during a deployment with double processes?

**Solution**

Normal: 8 × 15 + 15 = 135. Deployment: 270: too many. With `max: 8`: 2 × 64 + 2 × 15 = 158. That fits, with some reserve for admins. By Little's law, 64 connections with 10 ms each are enough for 6,400 queries per second.
:::

:::remember
- A pool per process, created once, closed at the end.
- Take late, give back early, always with `finally`.
- Holding time × requests = connections needed.
- Count the sum over all processes, double during deployments.
- Many clients: pooler in transaction mode.
:::
