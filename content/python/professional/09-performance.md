# Performance

:::goals
- Measure before you change anything
- Read the output of a profiler
- Know the improvements with the greatest effect
- Decide when NumPy, a cache or another language helps
:::

## Measure first

:::eli10 The slow way to school
You need an hour to get to school and buy faster shoes. But you stand at a red light for forty minutes. The shoes save one minute. First look where the time goes, then buy something.
:::

```python
import time
import timeit

start = time.perf_counter()
total = sum(range(100_000))
print("less than a second:", time.perf_counter() - start < 1)

a = timeit.timeit(lambda: 500 in list(range(1000)), number=300)
s = set(range(1000))
b = timeit.timeit(lambda: 500 in s, number=300)
print("set is faster:", b < a)
```

```text
less than a second: True
set is faster: True
```

On the command line: `python -m timeit -s "s = set(range(1000))" "500 in s"`.

## The profiler

A profiler shows which function uses how much time.

```python local
import io
import profiling.tracing as tracing
import pstats

def slow_part(n):
    return sum(i * i for i in range(n))

def fast_part():
    return 1 + 1

def main():
    for _ in range(20):
        slow_part(2_000)
    fast_part()

profile = tracing.Profile()
profile.enable()
main()
profile.disable()

out = io.StringIO()
pstats.Stats(profile, stream=out).sort_stats("cumulative").print_stats("part")
print("slow_part was called 20 times:", "20 " in out.getvalue() and "slow_part" in out.getvalue())
```

```text
slow_part was called 20 times: True
```

In versions before 3.15, this module is named `cProfile`. The usual way is the command line:

```bash
python -m cProfile -s cumulative main.py
```

| Column | Meaning |
|---|---|
| `ncalls` | how often it was called |
| `tottime` | time in this function alone |
| `cumtime` | time including everything it calls |

:::note The sampling profiler of Python 3.15
`python -m profiling.sampling run main.py` looks at the program many times per second instead of recording each call. That costs almost nothing, so you can even use it on a running server: `python -m profiling.sampling attach PID`. It can also write a *flame graph*.
:::

## What brings the most

**1. A better algorithm or data structure.** From minutes to milliseconds:

```python
import time

def slow(a, b):
    return [x for x in a if x in b]          # searches the list each time

def fast(a, b):
    b = set(b)
    return [x for x in a if x in b]

a, b = list(range(0, 6000, 2)), list(range(0, 6000, 3))
t0 = time.perf_counter(); r1 = slow(a, b)
t1 = time.perf_counter(); r2 = fast(a, b)
t2 = time.perf_counter()
print(r1 == r2, "at least 20 times faster:", (t1 - t0) > 20 * (t2 - t1))
```

```text
True at least 20 times faster: True
```

How the work grows with the amount of data:

| Name | Example | 1,000 items | 1,000,000 items |
|---|---|---|---|
| O(1) | `d[key]` | 1 step | 1 step |
| O(log n) | `bisect` | 10 | 20 |
| O(n) | `x in list` | 1,000 | 1,000,000 |
| O(n log n) | `sorted` | 10,000 | 20,000,000 |
| O(n²) | loop in a loop | 1,000,000 | 1,000,000,000,000 |

**2. Less waiting.** One database query instead of a hundred. Requests at the same time instead of one after the other. A connection pool.

**3. Do not calculate twice.** `@cache`, or keep results.

**4. Let C do the work.** `sum`, `sorted`, `str.join`, `Counter` and comprehensions are faster than your own loops.

**5. NumPy for many numbers:**

```python local
import time
import numpy as np

n = 500_000
values = list(range(n))
t0 = time.perf_counter()
a = sum(v * v for v in values)
t1 = time.perf_counter()
array = np.arange(n, dtype=np.int64)
b = int((array * array).sum())
t2 = time.perf_counter()
print(a == b, "NumPy at least 5 times faster:", (t1 - t0) > 5 * (t2 - t1))
```

```text
True NumPy at least 5 times faster: True
```

NumPy stores the plain numbers side by side and calculates with them in C, many at a time.

**6. Other tools.** Processes for several cores. Numba or Cython for hot loops. A small part in Rust with PyO3. Free-threaded Python. All of them cost effort, so they come last.

## What brings little

Shorter names, `while` instead of `for`, `i += 1` in strange forms. If the profiler does not show it, leave it alone. Readable code is worth more than three microseconds.

## Memory

```python
import tracemalloc

def total_list(n): return sum([i for i in range(n)])
def total_gen(n): return sum(i for i in range(n))

for f in (total_list, total_gen):
    tracemalloc.start()
    f(100_000)
    peak = tracemalloc.get_traced_memory()[1]
    tracemalloc.stop()
    print(f.__name__, "more than 1 MB:", peak > 1_000_000)
```

```text
total_list more than 1 MB: True
total_gen more than 1 MB: False
```

Generators, `__slots__`, `array` and reading in pieces save memory.

## A workflow

```mermaid
flowchart LR
  A["Set a goal: under 200 ms"] --> B["Measure with real data"]
  B --> C["Find the biggest part"]
  C --> D["Change one thing"]
  D --> E{"Goal reached?"}
  E -- no --> B
  E -- yes --> F["Stop"]
```

Amdahl's law in one sentence: if a part takes 10 % of the time, making it infinitely fast brings you at most 10 %.

## Practice

:::question Q1. Your program is slow. What do you do first?
**Answer:** Measure with a profiler and real data. Guesses about the slow place are wrong surprisingly often.
:::

:::question Q2. What is the difference between tottime and cumtime?
**Answer:** `tottime` is the time inside the function itself. `cumtime` also includes the functions that it calls.
:::

:::question Q3. A loop with "if x in big_list" is slow. What helps?
**Answer:** Turn the list into a set once before the loop. The search then takes the same time however big it is.
:::

:::question Q4. Why is NumPy so fast?
**Answer:** The numbers lie side by side in memory without Python objects around them, and the loop runs in compiled C code.
:::

:::question Q5. A function takes 5 % of the time. Is it worth making it twice as fast?
**Answer:** Hardly: the program becomes 2.5 % faster. Look for a bigger part first.
:::

:::exercise Faster duplicates
This function takes minutes for 100,000 names. Repair it.

```python norun
def duplicates(names):
    result = []
    for i, a in enumerate(names):
        for b in names[i + 1:]:
            if a == b and a not in result:
                result.append(a)
    return result
```

**Solution**

```python
import time
from collections import Counter

def duplicates(names):
    return [name for name, n in Counter(names).items() if n > 1]

names = [f"user{i}" for i in range(100_000)] + ["user5", "user7"]
start = time.perf_counter()
print(duplicates(names), "under a second:", time.perf_counter() - start < 1)
```

```text
['user5', 'user7'] under a second: True
```

From about five billion comparisons to 100,000 steps: O(n²) becomes O(n).
:::

:::exercise One query instead of many
A page shows 100 orders and asks the database for the customer of each order. What is this problem called, and how do you solve it? Show the idea with dictionaries.

**Solution**

It is the **N+1 problem**: one query for the list and one more for each row.

```python
queries = 0
CUSTOMERS = {1: "Ana", 2: "Bo"}

def load_many(ids):                 # SELECT … WHERE id IN (…)
    global queries
    queries += 1
    return {i: CUSTOMERS[i] for i in ids}

orders = [{"id": n, "customer": n % 2 + 1} for n in range(100)]
names = load_many({o["customer"] for o in orders})
result = [(o["id"], names[o["customer"]]) for o in orders]
print(len(result), "rows with", queries, "query")
```

```text
100 rows with 1 query
```

A `JOIN` in SQL does the same. In ORMs, look for options such as `selectinload`.
:::

:::remember
- Measure, change one thing, measure again, stop at the goal.
- The greatest gains: better data structures, less waiting, no repeated work.
- Sets and dictionaries instead of searching in lists.
- Built-in functions and NumPy move the loop to C.
- Readable code first. Clever code only where the profiler points.
:::
