# Threads, Processes and the GIL

:::goals
- Tell waiting apart from calculating
- Speed up waiting with threads and calculating with processes
- Understand the GIL and free-threaded Python
- Protect shared data
- Choose the right tool
:::

## Two kinds of slow

:::eli10 Cooking and waiting
Boiling eggs takes ten minutes, but you do not have to stand there. Meanwhile you can make toast. That is waiting. Peeling a hundred potatoes also takes long, and there your hands are busy all the time. Only a second person helps. Threads are good for eggs, processes for potatoes.
:::

- **I/O-bound**: the program waits for the network, disk or database. The processor is bored.
- **CPU-bound**: the program calculates. The processor is at its limit.

This question decides everything. Ask it first.

| | Waiting | Calculating |
|---|---|---|
| Few tasks | threads | processes |
| Thousands of tasks | asyncio (next chapter) | processes, NumPy, or another machine |

## Threads for waiting

```python local
import time
from concurrent.futures import ThreadPoolExecutor

def download(name):
    time.sleep(0.2)                       # like waiting for a server
    return f"{name} ok"

names = ["a", "b", "c", "d", "e"]

start = time.perf_counter()
with ThreadPoolExecutor(max_workers=5) as pool:
    results = list(pool.map(download, names))
seconds = time.perf_counter() - start

print(results)
print("one after the other: 1.0 s, together about", round(seconds, 1), "s")
```

```text
['a ok', 'b ok', 'c ok', 'd ok', 'e ok']
one after the other: 1.0 s, together about 0.2 s
```

`pool.map` keeps the order. To handle each result as soon as it is ready, and errors one by one:

```python local
from concurrent.futures import ThreadPoolExecutor, as_completed
import time

def work(n):
    time.sleep(n / 20)
    if n == 2:
        raise ValueError("two is broken")
    return n * 10

with ThreadPoolExecutor() as pool:
    futures = {pool.submit(work, n): n for n in (3, 1, 2)}
    for f in as_completed(futures):
        try:
            print(futures[f], "->", f.result(timeout=5))
        except ValueError as e:
            print(futures[f], "failed:", e)
```

```text
1 -> 10
2 failed: two is broken
3 -> 30
```

A **future** is a receipt for a result that comes later.

## The GIL

:::eli10 One microphone
Ten people sit in a room, but there is only one microphone. Only the one with the microphone may talk. If someone looks something up in a book, they hand the microphone on in the meantime. For looking things up, ten people are ten times as fast. For talking, they are not.
:::

In normal CPython, only one thread at a time may run Python code. The lock for that is the **global interpreter lock**. While a thread waits for the network, it gives the lock away. So threads help with waiting and not with calculating.

```mermaid
sequenceDiagram
  participant A as Thread A
  participant G as GIL
  participant B as Thread B
  A->>G: takes the lock, calculates
  A->>A: starts to wait for the network
  A->>G: gives the lock back
  B->>G: takes the lock, calculates
  Note over A,B: only one calculates, many can wait
```

:::note Free-threaded Python
Since 3.13 there is a second build without the GIL, and since 3.14 it is officially supported. You install it with `uv python install 3.15t`. There, threads really calculate at the same time. Normal programs with one thread run about 5 to 10 % slower, and some packages with C code are not ready yet. The normal build still has the GIL.
:::

## Processes for calculating

A process is a whole Python of its own, with its own memory and its own GIL. Four processes can use four processor cores.

```python local
import os
from concurrent.futures import ProcessPoolExecutor

def count_primes(limit):
    return sum(all(n % d for d in range(2, int(n ** 0.5) + 1)) for n in range(2, limit))

if __name__ == "__main__":                 # required: each process imports this file
    with ProcessPoolExecutor(max_workers=2) as pool:
        print(list(pool.map(count_primes, [1000, 2000])))
    print("cores available:", os.cpu_count() > 0)
```

```text
[168, 303]
cores available: True
```

The price: starting a process takes time, and arguments and results are packed (*pickled*) and sent. So give each process big pieces of work, not a million tiny ones. Functions without a name (`lambda`) cannot be sent.

## Shared data is dangerous

```mermaid
sequenceDiagram
  participant A as Thread A
  participant S as Stock is 1
  participant B as Thread B
  A->>S: read: 1
  B->>S: read: 1
  A->>S: write 0, sold
  B->>S: write 0, sold again!
```

This is a **race condition**: the result depends on who is faster. The GIL does **not** protect you, because threads can change between reading and writing.

```python local
import threading
import time
from concurrent.futures import ThreadPoolExecutor

class Shop:
    def __init__(self, stock):
        self.stock, self.sold, self.lock = stock, 0, threading.Lock()

    def buy_unsafe(self):
        if self.stock > 0:
            time.sleep(0.01)              # something takes a moment
            self.stock -= 1
            self.sold += 1

    def buy(self):
        with self.lock:                   # one after the other
            if self.stock > 0:
                time.sleep(0.001)
                self.stock -= 1
                self.sold += 1

for method in ("buy_unsafe", "buy"):
    shop = Shop(stock=3)
    with ThreadPoolExecutor(10) as pool:
        for _ in range(10):
            pool.submit(getattr(shop, method))
    print(method, "sold too many:", shop.sold > 3)
```

```text
buy_unsafe sold too many: True
buy sold too many: False
```

Better than locks: do not share. Give data to workers through a queue, and let them return results.

```python local
import queue
import threading

jobs, results = queue.Queue(), queue.Queue()

def worker():
    while (job := jobs.get()) is not None:
        results.put(job * job)

threads = [threading.Thread(target=worker) for _ in range(3)]
for t in threads: t.start()
for n in range(5): jobs.put(n)
for _ in threads: jobs.put(None)           # "go home"
for t in threads: t.join()
print(sorted(results.queue))
```

```text
[0, 1, 4, 9, 16]
```

:::warning Deadlock
Thread A holds lock 1 and wants lock 2. Thread B holds lock 2 and wants lock 1. Both wait forever. Always take several locks in the same order, or use only one.
:::

## Subinterpreters

Since Python 3.14, there is a middle way: several interpreters inside one process, each with its own GIL. They start faster than processes and still calculate at the same time.

```python local
from concurrent.futures import InterpreterPoolExecutor

def square_sum(n):
    return sum(i * i for i in range(n))

if __name__ == "__main__":
    with InterpreterPoolExecutor(max_workers=2) as pool:
        print(list(pool.map(square_sum, [10, 100])))
```

```text
[285, 328350]
```

## Practice

:::question Q1. You download 50 files. Threads or processes?
**Answer:** Threads (or asyncio). The program mostly waits, and waiting threads give the GIL away.
:::

:::question Q2. You resize 5,000 pictures with pure Python code. Threads or processes?
**Answer:** Processes. This is calculation, and with the GIL, threads would take turns. (Libraries such as Pillow release the GIL during the work, and then threads help too.)
:::

:::question Q3. What is the GIL?
**Answer:** A lock in normal CPython that lets only one thread at a time run Python code. It makes the interpreter simple and safe, but threads cannot calculate in parallel.
:::

:::question Q4. The GIL exists, so why do you still need locks?
**Answer:** Python may change threads between two steps such as "read stock" and "write stock". The GIL protects the interpreter, not your logic.
:::

:::question Q5. Why must code with processes stand under if `__name__` == "`__main__`"?
**Answer:** New processes import your file. Without the guard, each would start processes again.
:::

:::exercise Check many addresses
Check a list of addresses at the same time with at most 4 threads. The result is a dictionary from address to "ok" or the error. Imitate the network.

**Solution**

```python local
import time
from concurrent.futures import ThreadPoolExecutor

def check(url):
    time.sleep(0.05)
    if "bad" in url:
        raise ConnectionError("no answer")
    return "ok"

def safe_check(url):
    try:
        return url, check(url)
    except ConnectionError as e:
        return url, f"error: {e}"

urls = ["a.example", "bad.example", "c.example"]
with ThreadPoolExecutor(max_workers=4) as pool:
    print(dict(pool.map(safe_check, urls)))
```

```text
{'a.example': 'ok', 'bad.example': 'error: no answer', 'c.example': 'ok'}
```

If the error is not caught inside, `pool.map` stops at the first failure, and the other results are lost.
:::

:::exercise Which tool?
Choose a tool and give a reason: (a) 10,000 open chat connections, (b) simulate the weather on 8 cores, (c) read 20 files from a slow network drive, (d) add up a list of 100 numbers.

**Solution**

(a) asyncio: very many connections that mostly wait; 10,000 threads would need too much memory. (b) Processes: pure calculation; or NumPy, which calculates outside Python. (c) A thread pool: little code, waiting for the disk. (d) Nothing. It takes microseconds, and starting a thread would take longer than the work.
:::

:::remember
- Ask first: does it wait or calculate?
- Waiting: threads, or asyncio for thousands. Calculating: processes.
- The GIL lets one thread at a time run Python code; free-threaded Python has no GIL.
- Protect shared data with a lock, or better, do not share it.
- Use the pools of `concurrent.futures`. They handle starting, limits and errors.
:::
