# Generators

:::goals
- Write functions that deliver values one by one with yield
- Build a pipeline for data of any size
- Use yield from
- Understand send, close and why generators are the root of async
:::

## A function that pauses

:::eli10 A storyteller
A book gives you the whole story at once. A storyteller tells one sentence, waits until you say "and then?", and goes on exactly where they stopped. They need to remember only one place in the story, not all the pages.
:::

```python
def story():
    print("(begins)")
    yield "Once upon a time"
    print("(goes on)")
    yield "there was a snake"
    print("(ends)")

s = story()          # nothing runs yet
print(next(s))
print(next(s))
print(next(s, "no more"))
```

```text
(begins)
Once upon a time
(goes on)
there was a snake
(ends)
no more
```

A function with `yield` is a **generator function**. Calling it gives a generator object, which is an iterator. At each `next`, it runs up to the next `yield`, hands over the value and **freezes** with all its local names.

```mermaid
stateDiagram-v2
  [*] --> Created: story()
  Created --> Running: next()
  Running --> Paused: yield
  Paused --> Running: next()
  Running --> Closed: return or the end
  Paused --> Closed: close()
  Closed --> [*]
```

## Why this is so useful

```python
def fibonacci():
    a, b = 0, 1
    while True:            # endless, and that is fine
        yield a
        a, b = b, a + b

from itertools import islice
print(list(islice(fibonacci(), 10)))
```

```text
[0, 1, 1, 2, 3, 5, 8, 13, 21, 34]
```

The function says how the values are made. The caller says how many it wants. Both are independent.

## Pipelines

:::eli10 An assembly line
One person washes the apples, the next one cuts them, and the third one puts them into the pan. Nobody waits until all the apples are washed. There is never a mountain of apples on the table.
:::

```python
def read(text):
    for line in text.splitlines():
        yield line

def parse(lines):
    for line in lines:
        level, _, message = line.partition(": ")
        yield {"level": level, "message": message}

def only(level, records):
    return (r for r in records if r["level"] == level)

log = "INFO: start\nERROR: disk full\nINFO: ok\nERROR: no network"
for record in only("ERROR", parse(read(log))):
    print(record["message"])
```

```text
disk full
no network
```

Each step handles one line at a time. With `open("huge.log")` instead of the text, a file of 100 GB would need only a few kilobytes of memory.

## yield from

```python
def walk(tree):
    for item in tree:
        if isinstance(item, list):
            yield from walk(item)        # pass on everything from there
        else:
            yield item

print(list(walk([1, [2, [3, 4]], 5])))
```

```text
[1, 2, 3, 4, 5]
```

## Cleaning up

A generator may hold a file or a connection. What if the caller stops in the middle?

```python
def rows():
    print("open connection")
    try:
        for i in range(100):
            yield i
    finally:
        print("close connection")

for r in rows():
    if r == 2:
        break
print("after the loop")
```

```text
open connection
close connection
after the loop
```

When the generator is thrown away or `close()` is called, Python raises `GeneratorExit` at the paused `yield`, and `finally` runs. CPython does this at once, but other versions of Python may do it later. If it matters, write `with contextlib.closing(rows()) as r:`.

## Talking to a generator

`yield` can also receive a value:

```python
def average():
    total, count, result = 0, 0, None
    while True:
        value = yield result       # give the result, wait for the next value
        total += value
        count += 1
        result = total / count

avg = average()
next(avg)                          # go to the first yield
print(avg.send(10), avg.send(20), avg.send(60))
```

```text
10.0 15.0 30.0
```

You will rarely write `send`. But this idea, a function that can pause and be continued with a value, is exactly what `async` and `await` are made of (chapter 9).

A `return` in a generator ends it. The value travels in the `StopIteration`, and `yield from` can catch it:

```python
def part():
    yield 1
    yield 2
    return "done"

def whole():
    result = yield from part()
    yield f"part said {result}"

print(list(whole()))
```

```text
[1, 2, 'part said done']
```

## Generator or list?

| Take a generator | Take a list |
|---|---|
| lots of data, read once | you need `len`, an index or sorting |
| the caller may stop early | you go through it several times |
| steps of a pipeline | it is small anyway |

:::warning A late surprise
```python
def load(path):
    if not path.endswith(".txt"):
        raise ValueError("only .txt")
    yield "line"

g = load("photo.jpg")
print("no error yet")
next(g)
```

```text
no error yet

ValueError: only .txt
```

The check runs only at the first `next`. If it must run at once, make a normal function that checks and then returns an inner generator.
:::

## Practice

:::question Q1. What does a call to a generator function return?
**Answer:** A generator object. None of the code in the function has run yet. It starts with the first `next` or the first round of a loop.
:::

:::question Q2. How much memory does a generator with a billion values need?
**Answer:** A few hundred bytes. It stores only its current state, not the values.
:::

:::question Q3. What does yield from do?
**Answer:** It passes on every value of another iterable, and gives back the return value if that is a generator.
:::

:::question Q4. A loop over a generator is left with break. Does finally run in the generator?
**Answer:** Yes, when the generator is closed or removed from memory. Python raises `GeneratorExit` at the paused `yield`.
:::

:::question Q5. When is a list better?
**Answer:** When you need the length, access by position, or several passes.
:::

:::exercise Chunks from a stream
Write `batches(iterable, size)` as a generator that also works with endless input.

**Solution**

```python
from itertools import islice

def batches(iterable, size):
    it = iter(iterable)
    while chunk := list(islice(it, size)):
        yield chunk

print(list(batches("abcdefg", 3)))
print(next(batches(iter(int, 1), 2)))      # iter(int, 1) gives 0 forever
```

```text
[['a', 'b', 'c'], ['d', 'e', 'f'], ['g']]
[0, 0]
```

`iter(iterable)` once at the start is important. With a list, `islice` would begin at the front again in each round.
:::

:::exercise Moving average
For a stream of temperatures, always give the average of the last three values.

**Solution**

```python
from collections import deque

def moving_average(values, size=3):
    window = deque(maxlen=size)
    for v in values:
        window.append(v)
        if len(window) == size:
            yield round(sum(window) / size, 2)

print(list(moving_average([10, 11, 15, 13, 8])))
```

```text
[12.0, 13.0, 12.0]
```

`deque(maxlen=3)` throws away the oldest value on its own.
:::

:::remember
- `yield` hands over a value and freezes the function.
- Generators are lazy: little memory, endless data, early stop.
- Connect small generators to a pipeline.
- Clean up with `finally` or `with`.
- Checks inside a generator run late.
:::
