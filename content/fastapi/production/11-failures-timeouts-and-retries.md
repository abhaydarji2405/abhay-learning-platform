# Failures, Timeouts and Retries

:::goals
- Expect that everything can fail
- Set time limits and repeats correctly
- Use circuit breakers and fallbacks
- Prevent a small failure from becoming a big one
- Practise the emergency
:::

## Everything fails sometime

:::eli10 The umbrella
You do not carry an umbrella because it is raining, but because it could rain. Good programs carry an umbrella for each foreign service.
:::

If you depend on ten services with 99.9 % each, then on average something is broken for seven hours each month. The question is not whether but what your app does then.

## Time limits everywhere

Without a limit, a dead partner holds your connections, your threads and finally everything:

```mermaid
sequenceDiagram
  participant U as Users
  participant A as Your API
  participant P as Partner
  U->>A: requests
  A->>P: call, no time limit
  Note over P: hangs
  U->>A: more requests
  A->>P: more calls
  Note over A: all connections wait
  A--xU: even routes without the partner are dead
```

| Call | Usual limit |
|---|---|
| open a connection | 1–3 s |
| query in a request | 2–5 s |
| fast partner | 2–5 s |
| payment | 10–30 s |
| whole request | shorter than the proxy's limit |

How do you choose? Look at p99 of the partner and add a reserve. A limit of 30 seconds for a service that usually needs 50 ms is hardly better than none.

## Repeat, but carefully

```python
import random

class Temporary(Exception): ...

def retry(work, attempts=4, base=0.2, longest=5.0, sleep=lambda s: None, chance=random.random):
    for n in range(attempts):
        try:
            return work()
        except Temporary:
            if n == attempts - 1:
                raise
            sleep(chance() * min(longest, base * 2 ** n))       # "full jitter"

waits = []
def broken(): raise Temporary
try:
    retry(broken, sleep=lambda s: waits.append(round(s, 2)), chance=lambda: 1)
except Temporary:
    print("gave up after", len(waits) + 1, "attempts, waits at most", waits)
```

```text
gave up after 4 attempts, waits at most [0.2, 0.4, 0.8]
```

The rules:

1. Only for **temporary** errors: connection, 429, 502, 503, 504.
2. Only what may be done **twice**: GET, or with an idempotency key.
3. Longer pauses with chance.
4. Repeat only at **one** level.

Why number 4? If browser, API and an inner service each try three times:

```python
print("calls that reach the last service:", 3 ** 3)
```

```text
calls that reach the last service: 27
```

A service that is just recovering gets 27 times the load and falls down again: a **retry storm**. A budget helps as well: at most 10 % of all calls may be repeats.

## The circuit breaker

:::eli10 The fuse
If there is a short circuit, the fuse goes out. It would be stupid to press the light switch again and again. After a while you put the fuse back in and try carefully whether everything is fine.
:::

```mermaid
stateDiagram-v2
  [*] --> Closed
  Closed --> Open: many errors
  Open --> HalfOpen: after 30 seconds
  HalfOpen --> Closed: a test call works
  HalfOpen --> Open: a test call fails
```

- **Closed**: everything passes normally.
- **Open**: calls are refused at once, without waiting for the time limit.
- **Half open**: a single call may try.

A complete example is in the Python course (volume 4, chapter 4). With several workers, each one has its own breaker; that is usually fine.

## Plan B

What does the app do without this part?

| Missing part | Plan B |
|---|---|
| recommendations | show bestsellers |
| Redis cache | ask the database, with a limit |
| exchange rates | the last known one, with its date |
| mail service | put it into the queue, send later |
| payment | honest message: "please try again in a few minutes" |

```python local
import asyncio
from fastapi import FastAPI
from fastapi.testclient import TestClient

BESTSELLERS = ["tea", "mug"]

async def recommendations(user_id: int) -> list[str]:
    await asyncio.sleep(10)                      # the service hangs
    return []

app = FastAPI()

@app.get("/start/{user_id}")
async def start(user_id: int):
    try:
        async with asyncio.timeout(0.05):
            items, source = await recommendations(user_id), "personal"
    except (TimeoutError, ConnectionError):
        items, source = BESTSELLERS, "bestsellers"
    return {"items": items, "source": source}

print(TestClient(app).get("/start/7").json())
```

```text
{'items': ['tea', 'mug'], 'source': 'bestsellers'}
```

This is called **graceful degradation**: a bit worse, but not broken. Count how often plan B is used. Otherwise nobody notices that the service has been dead for weeks.

## Bulkheads

A ship has walls inside. If there is a hole, only one room fills with water. Give each partner its own limit (`Semaphore(20)`), so that a slow one can use up only 20 places and not all. Do the same with the pool: a separate one for heavy reports.

## The most dangerous situations

- **Everything at the same time**: 10,000 clients connect again after a failure in the same second. Jitter on the client, limits on the server.
- **Cold cache**: after a restart of Redis, everything hits the database. Limit the loading.
- **Long queue**: after two hours of interruption, there are a million jobs. Are the oldest ones still needed at all? Give jobs an expiry time.
- **Two-sided dependence**: A needs B to start, and B needs A.

## Practise

- Restore a backup into a test system each quarter.
- Stop a server on a quiet afternoon on purpose.
- Play through in the team: "The database is gone. Who does what?"
- After each incident, write a **postmortem**: what happened, what was the effect, why was it possible, what do we change. Without guilty people: whoever fears punishment hides mistakes.

A **runbook** for each alarm: what does it mean, where do I look, what may I do, whom do I call? At three in the morning, nobody thinks clearly.

## Practice

:::question Q1. Why is a missing time limit so dangerous?
**Answer:** Calls to a hanging service occupy connections and threads. Finally, parts of the app stop that have nothing to do with this service.
:::

:::question Q2. Which errors are worth repeating?
**Answer:** Temporary ones: connection problems, 429, 502, 503, 504. Not 400, 401, 404 or 422, because the same request brings the same answer.
:::

:::question Q3. What is a retry storm?
**Answer:** Repeats on several levels multiply. A weakened service gets many times the normal load and cannot recover.
:::

:::question Q4. What does an open circuit breaker do?
**Answer:** It refuses calls immediately. Users do not wait for the time limit, and the broken service gets a rest.
:::

:::question Q5. What is graceful degradation?
**Answer:** If a part fails, the app goes on with less: for example with bestsellers instead of personal recommendations.
:::

:::exercise A time budget
A request may take 2 seconds in total. It calls three services, one after the other. Write a class that gives each call the remaining time.

**Solution**

```python
class Deadline:
    def __init__(self, seconds, clock):
        self.clock, self.end = clock, clock() + seconds

    def left(self, at_most):
        rest = self.end - self.clock()
        if rest <= 0:
            raise TimeoutError("budget is used up")
        return round(min(rest, at_most), 2)

now = 0.0
d = Deadline(2, clock=lambda: now)
for name, takes in [("user", 0.3), ("prices", 1.5), ("stock", 0.5), ("reviews", 0.1)]:
    try:
        limit = d.left(at_most=1.0)
    except TimeoutError as e:
        print(name, "->", e)
        break
    used = min(takes, limit)
    now += used
    print(name, "limit", limit, "ok" if takes <= limit else "timed out")
```

```text
user limit 1.0 ok
prices limit 1.0 timed out
stock limit 0.7 ok
reviews limit 0.2 ok
```

With fixed limits of 1 second each, the request could take 4 seconds. The budget keeps the promise to the user.
:::

:::exercise Write a runbook
For the alarm "More than 5 % errors for 5 minutes". Write the first five steps.

**Solution**

1. Was there a deployment in the last hour? Then go back to the old version, and search afterwards. 2. Look at the dashboard: all routes or one? All servers or one? 3. Look at the database: connections, long queries, disk. 4. Look at partners: their time limits, status pages, circuit breakers. 5. Look at an example trace and its log. In parallel: tell the team in the incident channel, and after 15 minutes without a reason call the second person.
:::

:::remember
- A time limit for each call, shorter than that of the caller.
- Repeat only temporary errors and idempotent calls, at one level, with jitter.
- Circuit breakers and bulkheads keep a failure small.
- Have a plan B, and count how often it is used.
- Practise recovery before you need it.
:::
