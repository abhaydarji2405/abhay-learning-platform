# Scaling and High Availability

:::goals
- Tell vertical and horizontal scaling apart
- Build an app that can run many times
- Find the next bottleneck
- Survive the failure of a server or data centre
- Know when microservices make sense
:::

## Bigger or more?

:::eli10 The pizza service
More orders are coming in. You can buy a bigger oven (vertical) or open a second kitchen (horizontal). The bigger oven is easy but has an end, and if it breaks, there is no pizza. Two kitchens need a common list of orders, but if one burns down, the other one goes on baking.
:::

| | Vertical | Horizontal |
|---|---|---|
| How | more CPU and memory | more servers |
| Change in the code | none | the app must keep no state |
| Limit | the biggest computer | far away |
| One fails | everything stops | the others go on |

Vertical first. Moving from 2 to 16 cores takes ten minutes and is often enough for years.

## Stateless: the condition for more

Each server must be able to answer each request. So nothing important may exist only in one of them:

| State | Where it belongs |
|---|---|
| sessions | Redis or database |
| uploads | S3 or another object store |
| caches that must be right | Redis |
| counters for rate limits | Redis |
| jobs | queue |
| WebSocket rooms | Redis pub/sub |
| timed jobs | one separate place, not in each server |

The test: can you stop any server at any time, and nobody notices?

## The growth in stages

```mermaid
flowchart TD
  A["1. One server with everything"] --> B["2. Database on its own server"]
  B --> C["3. Load balancer and 2+ app servers"]
  C --> D["4. Redis cache, CDN, workers with a queue"]
  D --> E["5. Read replicas"]
  E --> F["6. Partition or shard the database"]
```

Take the next step only when measurements demand it. Most products never need step 6.

:::concept The bottleneck moves
Ten times more app servers bring nothing if the database is full. On the contrary: more servers open more connections. Find out which part is at its limit, enlarge exactly this one, and look again.
:::

## Automatic scaling

The platform adds servers when a value rises, for example the processor above 60 %. For APIs that mostly wait, the processor says little. Use requests per server or the length of the queue.

- Scale up quickly, scale down slowly.
- Set a maximum: for your wallet and for the connections of the database.
- A new server needs a minute until it is ready. For peaks that you know (a sale at 10:00), start earlier.

## High availability

:::eli10 Two keys for the house
If you have only one key and lose it, you stand outside in the rain. The second key lies at your grandmother's, not in the same bag.
:::

An **availability zone** is a separate data centre with its own power. Put at least two of everything in different zones:

```mermaid
flowchart TD
  L["Load balancer"] --> A1
  L --> B1
  subgraph Zone A
    A1["App 1"]
    P[("Main database")]
  end
  subgraph Zone B
    B1["App 2"]
    S[("Standby copy")]
  end
  A1 --> P
  B1 --> P
  P -- copies every change --> S
```

If zone A fails, the standby becomes the main database (failover, usually in one or two minutes), and app 2 goes on.

```python
def in_series(*parts):
    result = 1
    for p in parts: result *= p
    return result

def parallel(p, copies): return 1 - (1 - p) ** copies

app, db = 0.99, 0.995
print(f"one of each : {in_series(app, db):.3%}")
print(f"two of each : {in_series(parallel(app, 2), parallel(db, 2)):.3%}")
```

```text
one of each : 98.505%
two of each : 99.988%
```

Parts in a row make the whole weaker, copies side by side make it stronger, if they fail independently of each other.

## Backups are something else

A copy also copies the mistake: a `DELETE` without `WHERE` is on the standby within milliseconds. Therefore you also need **backups with point-in-time recovery**: "the state of 14:32". Two numbers belong into every plan:

- **RPO**: how much data may be lost? (5 minutes)
- **RTO**: how long may it take until it works again? (1 hour)

A backup that nobody has ever restored is a hope and not a backup.

## One app or many services?

A well-ordered single app (*modular monolith*) is right for almost everybody. Microservices solve problems of big **organisations**: many teams that want to deliver independently of each other. The price: network calls instead of function calls, no common transaction, more servers, harder searching for errors.

Good reasons to split off one part: it scales completely differently (video conversion), it needs another language, or another team is responsible.

## Practice

:::question Q1. What does stateless mean for an app server?
**Answer:** It keeps nothing important in its own memory or on its disk. So any server can answer any request, and any one can be stopped.
:::

:::question Q2. When does it not help to start more app servers?
**Answer:** When something else is the bottleneck, usually the database. More servers then even make it worse.
:::

:::question Q3. What is the difference between a standby copy and a backup?
**Answer:** The copy protects against the failure of a server and copies every mistake at once. The backup protects against deleted or damaged data.
:::

:::question Q4. What are RPO and RTO?
**Answer:** RPO: how much data (in time) may be lost at most. RTO: how long the recovery may take.
:::

:::question Q5. Why two availability zones?
**Answer:** They have separate power and networks. A fire or power cut in one does not affect the other.
:::

:::exercise What breaks with two servers?
The app stores uploads in `./uploads`, sessions in a dictionary, and sends a newsletter every day at 8:00 with a timer in the lifespan. What happens with two servers, and how do you repair it?

**Solution**

Uploads: half of the pictures give 404, because they are on the other server → S3. Sessions: users seem to be logged out at random → Redis or signed cookies. Newsletter: everybody gets it twice (with four workers each: eight times) → one timed job outside the app servers, or a lock in the database plus an entry "sent on".
:::

:::exercise Estimate
20 million requests per day, the peak is five times the average, one server handles 300 requests per second. How many servers?

**Solution**

```python
import math

average = 20_000_000 / 86_400
peak = average * 5
needed = math.ceil(peak / (300 * 0.6))         # only 60 % full, to have some reserve
print(round(average), "average,", round(peak), "peak,", needed, "servers, plus 1 that may fail")
```

```text
231 average, 1157 peak, 7 servers, plus 1 that may fail
```

20 million sounds enormous, but it is only 230 requests per second.
:::

:::remember
- First bigger, then more.
- No state in the app: Redis, database, S3 and queues hold it.
- Enlarge exactly the part that is at its limit.
- Two of everything in two zones, plus backups that you have restored.
- One well-ordered app before many services.
:::
