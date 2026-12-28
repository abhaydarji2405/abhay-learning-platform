# How CPython Works

:::goals
- Describe what an object is in memory
- Explain reference counting and the garbage collector
- Find and avoid memory leaks
- Read bytecode a little
- Know what happens with small numbers and strings
:::

## Everything is a box with a label

:::eli10 The library card
Each library book has a card that counts how many people have it on their list. If the last person crosses it out, nobody needs the book any more, and it goes to the recycling bin at once.
:::

Each object in CPython has a type, a value and a counter: how many references point to it. If the counter reaches zero, the object is deleted immediately.

```python
import sys

class Noisy:
    def __del__(self):
        print("deleted")

a = Noisy()
b = a
del a                       # one reference less
print("still here")
b = None                    # the last one
print("end")
```

```text
still here
deleted
end
```

`del a` deletes the **name**, not the object. The object goes when nobody needs it any more.

## Cycles

Two objects that point to each other never reach zero:

```python
import gc
import weakref

class Node:
    def __init__(self):
        self.other = None

gc.disable()
a, b = Node(), Node()
a.other, b.other = b, a
watch = weakref.ref(a)         # sees the object, but does not keep it alive
del a, b
print("after del:", watch() is not None)
gc.collect()
print("after the collector:", watch() is not None)
gc.enable()
```

```text
after del: True
after the collector: False
```

That is the job of the **garbage collector**: from time to time it looks for groups that nobody outside points to. You never have to call it yourself in normal programs.

## Memory leaks in Python

Memory is not freed if you still have a reference somewhere. The usual places:

- a global list or dictionary that only grows, such as a home-made cache
- `@cache` without a limit
- listeners that never unsubscribe
- a stored exception, which keeps the whole traceback with all local values

```python
import tracemalloc
import weakref

class Image:
    pass

cache = weakref.WeakValueDictionary()     # entries vanish with the last user
img = Image()
cache["logo"] = img
print(len(cache))
del img
print(len(cache))

tracemalloc.start()
big = [str(n) for n in range(10_000)]
current, peak = tracemalloc.get_traced_memory()
print(current > 200_000)
```

```text
1
0
True
```

`tracemalloc.take_snapshot().statistics("lineno")` shows which lines asked for the most memory.

## Same object by accident

```python
a, b = 5, int("5")
print(a is b)
x, y = 100_000, int("100000")
print(x is y, x == y)
```

```text
True
False True
```

CPython creates the small integers once and shares them. That is a detail to save time, not a promise. It is the reason why you must compare numbers with `==` and never with `is`.

## How big are things?

```python
import sys

print(sys.getsizeof(1), sys.getsizeof("a") < sys.getsizeof("a" * 100))
print(sys.getsizeof([]) < sys.getsizeof([1, 2, 3]))

class Normal:
    def __init__(self): self.x = 1
class Slots:
    __slots__ = ("x",)
    def __init__(self): self.x = 1

print(hasattr(Normal(), "__dict__"), hasattr(Slots(), "__dict__"))
```

```text
28 True
True
True False
```

A small whole number needs 28 bytes on a normal 64-bit system, in C it needs 4 or 8. For millions of numbers use `array.array` or NumPy, which store the pure values side by side.

`getsizeof` counts only the object itself, not what it points to.

## Lists and dictionaries inside

- A **list** is a row of addresses. When it is full, Python takes a bigger row with some spare places. So `append` is usually instant, and only sometimes the whole row moves.
- A **dictionary** is a table with drawers. The hash says which drawer. When it gets too full, it is rebuilt with more drawers.

```python
import sys

sizes, items = [], []
for n in range(20):
    items.append(n)
    s = sys.getsizeof(items)
    if not sizes or sizes[-1] != s:
        sizes.append(s)
print("20 appends, but the memory grew only", len(sizes), "times")
```

```text
20 appends, but the memory grew only 4 times
```

## Bytecode

```python
import dis

def f(a):
    return a * 2 + 1

print([i.opname for i in dis.get_instructions(f) if i.opname.startswith(("BINARY", "RETURN"))])
print(f.__code__.co_varnames, f.__code__.co_consts)
```

```text
['BINARY_OP', 'BINARY_OP', 'RETURN_VALUE']
('a',) (2,)
```

CPython is a loop that takes one instruction after the other and carries it out. Since version 3.11, it replaces instructions that run often with special ones, for example "add two whole numbers", if the types stay the same. An experimental JIT goes one step further and creates processor instructions for hot places.

What you get from it: functions that always see the same types run faster.

## Import and .pyc

The compiled bytecode of imported files is kept in `__pycache__`. This saves time at the next start. The files are not secret and not faster while running; you can delete them any time.

## Practice

:::question Q1. When is an object deleted in CPython?
**Answer:** As soon as no reference points to it. Groups that only refer to each other are found later by the garbage collector.
:::

:::question Q2. What does del x do?
**Answer:** It removes the name `x`. If that was the last reference, the object is deleted as well.
:::

:::question Q3. Python has a garbage collector. How can memory still leak?
**Answer:** The program holds references that it no longer needs, for example in a global dictionary. The collector cannot know that you will not use them.
:::

:::question Q4. What is a weak reference?
**Answer:** A reference that does not count. The object may be deleted, and then the weak reference gives `None`. It is useful for caches.
:::

:::question Q5. Why does 5 is int("5") give True, and why must you not rely on it?
**Answer:** CPython shares small integers to save memory. This is an inner detail that may differ. Compare with `==`.
:::

:::exercise Find the leak
This service gets slower and bigger every day. Where is the leak, and how do you repair it?

```python norun
HISTORY = []

def handle(request):
    HISTORY.append(request)
    return "ok"
```

**Solution**

```python
from collections import deque

HISTORY = deque(maxlen=1000)

def handle(request):
    HISTORY.append(request)
    return "ok"

for n in range(5000):
    handle({"id": n})
print(len(HISTORY), HISTORY[0]["id"])
```

```text
1000 4000
```

The list never lost an entry. A `deque` with `maxlen` keeps the last 1,000. If the history matters, it belongs in a database or a log file.
:::

:::exercise Compare memory
Store a million numbers in a list and in an `array`. Which one is smaller, and why?

**Solution**

```python
import sys
from array import array

numbers = range(1_000_000)
as_list = list(numbers)
as_array = array("i", numbers)
list_total = sys.getsizeof(as_list) + 28 * len(as_list)      # addresses + objects
print(sys.getsizeof(as_array) < 5_000_000, list_total // sys.getsizeof(as_array) >= 5)
```

```text
True True
```

The array holds 4 bytes for each number. The list holds an address for each one, plus the number objects themselves.
:::

:::remember
- Objects live as long as somebody refers to them.
- The garbage collector handles cycles.
- Leaks are references you forgot: caches, global lists, listeners.
- `is` is for `None`, never for numbers or texts.
- Millions of numbers belong in `array` or NumPy.
:::
