# asyncio

:::goals
- Explain async, await and the event loop in plain words
- Run many waiting tasks at the same time
- Limit time and number of tasks
- Handle errors and cancellation
- Avoid the mistakes that block everything
:::

## One waiter, many tables

:::eli10 The waiter
In a restaurant, one waiter serves ten tables. They bring the order of table 1 to the kitchen and do not stand there until the food is ready. They go to table 2 in the meantime. One person, ten tables, because most of the time is waiting. But if the waiter starts to cook, all tables wait.
:::

asyncio is that waiter. The **event loop** is one thread that jumps between tasks whenever one of them waits.

```python
import asyncio

async def cook(dish, seconds):
    print("start", dish)
    await asyncio.sleep(seconds)          # "I am waiting, do something else"
    print("ready", dish)
    return dish

async def main():
    results = await asyncio.gather(cook("pasta", 0.03), cook("salad", 0.01))
    print(results)

asyncio.run(main())
```

```text
start pasta
start salad
ready salad
ready pasta
['pasta', 'salad']
```

- `async def` makes a **coroutine function**. Calling it only gives a coroutine object; nothing runs yet.
- `await` starts it, waits for the result, and lets the loop do something else in the meantime.
- `asyncio.run(main())` starts the loop. You need it once, at the entrance of the program.

```mermaid
sequenceDiagram
  participant L as Event loop
  participant P as pasta
  participant S as salad
  L->>P: run
  P-->>L: await sleep
  L->>S: run
  S-->>L: await sleep
  Note over L: both wait, the loop is free
  L->>S: time is over, go on
  S-->>L: finished
  L->>P: time is over, go on
  P-->>L: finished
```

## await alone is not parallel

```python
import asyncio
import time

async def step():
    await asyncio.sleep(0.05)

async def main():
    start = time.perf_counter()
    await step()
    await step()
    one_by_one = time.perf_counter() - start

    start = time.perf_counter()
    await asyncio.gather(step(), step())
    together = time.perf_counter() - start
    print("gather is faster:", together < one_by_one * 0.8)

asyncio.run(main())
```

```text
gather is faster: True
```

Two `await` lines run one after the other. That is right if the second needs the result of the first. For independent work, use `gather` or a task group.

## Task groups: the modern way

```python
import asyncio

async def load(name, delay, fail=False):
    try:
        await asyncio.sleep(delay)
        if fail:
            raise ValueError(f"{name} failed")
        return name
    except asyncio.CancelledError:
        print(name, "was cancelled")
        raise

async def main():
    async with asyncio.TaskGroup() as group:
        a = group.create_task(load("a", 0.01))
        b = group.create_task(load("b", 0.02))
    print(a.result(), b.result())          # here, all are finished

    try:
        async with asyncio.TaskGroup() as group:
            group.create_task(load("slow", 1))
            group.create_task(load("broken", 0.01, fail=True))
    except* ValueError as errors:
        print("problems:", [str(e) for e in errors.exceptions])

asyncio.run(main())
```

```text
a b
slow was cancelled
problems: ['broken failed']
```

If one task fails, the group cancels the others, waits for them, and reports all errors together. No task is forgotten. With `gather`, the others go on running after an error.

## Limits

```python
import asyncio

async def main():
    try:
        async with asyncio.timeout(0.02):
            await asyncio.sleep(10)
    except TimeoutError:
        print("too slow")

    gate = asyncio.Semaphore(2)            # at most two at a time
    active = peak = 0

    async def job(n):
        nonlocal active, peak
        async with gate:
            active += 1
            peak = max(peak, active)
            await asyncio.sleep(0.005)
            active -= 1

    await asyncio.gather(*(job(n) for n in range(10)))
    print("most at the same time:", peak)

asyncio.run(main())
```

```text
too slow
most at the same time: 2
```

**Every** call to another computer needs a time limit. And a hundred thousand requests at once would knock over the server at the other end, so use a semaphore.

## Do not block the loop

```python
import asyncio
import time

async def heartbeat(beats):
    while True:
        beats.append(1)
        await asyncio.sleep(0.01)

async def main():
    for name, wait in [("time.sleep", None), ("asyncio.sleep", asyncio.sleep)]:
        beats = []
        task = asyncio.create_task(heartbeat(beats))
        await asyncio.sleep(0)
        if wait:
            await wait(0.1)
        else:
            time.sleep(0.1)                # wrong: everything stands still
        print(name, "-> others could work:", len(beats) > 3)
        task.cancel()

asyncio.run(main())
```

```text
time.sleep -> others could work: False
asyncio.sleep -> others could work: True
```

| Blocks the loop | Use instead |
|---|---|
| `time.sleep` | `await asyncio.sleep` |
| `requests.get` | `httpx.AsyncClient` |
| normal database drivers | async drivers such as asyncpg |
| long calculations | a process pool |
| a library that only exists in a blocking form | `await asyncio.to_thread(f, x)` |

:::tip Find the blocker
`asyncio.run(main(), debug=True)` reports every step that holds the loop for longer than 100 ms. For a running program, `python -m asyncio ps PID` (since 3.14) lists its tasks.
:::

## async for and async with

Some things wait between the values or while opening:

```python
import asyncio
from contextlib import asynccontextmanager

@asynccontextmanager
async def connection():
    print("connect")
    await asyncio.sleep(0)
    try:
        yield "db"
    finally:
        print("disconnect")

async def rows(db):
    for i in range(3):
        await asyncio.sleep(0)             # the next row arrives
        yield f"{db}-{i}"

async def main():
    async with connection() as db:
        print([r async for r in rows(db)])

asyncio.run(main())
```

```text
connect
['db-0', 'db-1', 'db-2']
disconnect
```

## Producer and consumer

```python
import asyncio

async def producer(queue):
    for n in range(4):
        await queue.put(n)                 # waits when the queue is full
    queue.shutdown()                       # nothing more will come

async def consumer(queue, done):
    try:
        while True:
            n = await queue.get()
            done.append(n * n)
    except asyncio.QueueShutDown:
        pass

async def main():
    queue, done = asyncio.Queue(maxsize=2), []
    async with asyncio.TaskGroup() as g:
        g.create_task(producer(queue))
        for _ in range(2):
            g.create_task(consumer(queue, done))
    print(sorted(done))

asyncio.run(main())
```

```text
[0, 1, 4, 9]
```

`maxsize` slows the producer down when the consumers cannot keep up. This is called **backpressure**, and it protects your memory.

## Cancelling

`task.cancel()` raises a `CancelledError` at the current `await`. If you catch it to tidy up, raise it again. A bare `except:` that swallows it makes a task immortal.

:::warning Keep your tasks
`asyncio.create_task(f())` without keeping the result has two problems: errors go unnoticed, and Python may even delete the task in the middle of its work. Use a `TaskGroup`, or store the task in a set.
:::

## Practice

:::question Q1. What happens when you call an async function without await?
**Answer:** You get a coroutine object, and nothing runs. Python warns: "coroutine … was never awaited".
:::

:::question Q2. Do two awaits after each other run at the same time?
**Answer:** No. The second starts when the first is finished. Use `gather` or a `TaskGroup`.
:::

:::question Q3. Why is time.sleep in async code so bad?
**Answer:** There is only one thread. While it sleeps, the loop cannot serve any other task: all users wait.
:::

:::question Q4. What is the advantage of TaskGroup over gather?
**Answer:** If one task fails, the group cancels the rest and waits for them. No tasks are left behind, and all errors are reported.
:::

:::question Q5. When is asyncio the wrong tool?
**Answer:** For calculations, which block the loop, and for small scripts with few requests, where a thread pool or simple code is easier.
:::

:::exercise The fastest answer wins
Ask three servers at the same time, take the first answer, and cancel the others.

**Solution**

```python
import asyncio

async def ask(server, delay):
    await asyncio.sleep(delay)
    return f"answer from {server}"

async def fastest(*coroutines):
    tasks = [asyncio.create_task(c) for c in coroutines]
    done, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    for t in pending:
        t.cancel()
    await asyncio.gather(*pending, return_exceptions=True)
    return done.pop().result()

print(asyncio.run(fastest(ask("A", 0.05), ask("B", 0.01), ask("C", 0.09))))
```

```text
answer from B
```

The second `gather` waits until the cancelled tasks have tidied up.
:::

:::exercise Downloads with a limit
Load 6 pages, at most 3 at a time, each with a time limit. Collect results and errors.

**Solution**

```python
import asyncio

async def fetch(page):
    await asyncio.sleep(10 if page == 4 else 0.01)      # page 4 hangs
    return f"content {page}"

async def load_all(pages, limit=3, seconds=0.1):
    gate = asyncio.Semaphore(limit)

    async def one(page):
        async with gate:
            try:
                async with asyncio.timeout(seconds):
                    return page, await fetch(page)
            except TimeoutError:
                return page, None

    return dict(await asyncio.gather(*(one(p) for p in pages)))

result = asyncio.run(load_all(range(1, 7)))
print(result[1], "| failed:", [p for p, r in result.items() if r is None])
```

```text
content 1 | failed: [4]
```

The time limit is inside the semaphore, so waiting for a free place does not count.
:::

:::remember
- One thread, one loop, many waiting tasks.
- `await` gives the loop the chance to do something else.
- `TaskGroup` for work at the same time, `timeout` and `Semaphore` for limits.
- Never block the loop. `asyncio.to_thread` is the way out.
- Async is for waiting, not for calculating.
:::
