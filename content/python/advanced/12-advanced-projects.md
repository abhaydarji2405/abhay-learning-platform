# Advanced Projects

:::goals
- Combine generators, decorators, async and types in real programs
- Build a small test runner, a crawler and a plugin system
- See how famous libraries work on the inside
:::

:::eli10 Taking a clock apart
If you take a clock apart and put it together again, you understand clocks better than somebody who has only read about them. In this chapter you build small versions of big tools.
:::

## Project 1: a data pipeline

A log file arrives. You want errors per hour, without loading the file completely.

```python
import io
import re
from collections import Counter
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from datetime import datetime

LINE = re.compile(r"(\S+) (\w+) (.*)")

@dataclass(frozen=True, slots=True)
class Entry:
    time: datetime
    level: str
    text: str

def parse(lines: Iterable[str], bad: list[str]) -> Iterator[Entry]:
    for line in lines:
        if m := LINE.fullmatch(line.strip()):
            time, level, text = m.groups()
            try:
                yield Entry(datetime.fromisoformat(time), level, text)
                continue
            except ValueError:
                pass
        bad.append(line.strip())

def errors_per_hour(entries: Iterable[Entry]) -> dict[int, int]:
    return dict(Counter(e.time.hour for e in entries if e.level == "ERROR"))

file = io.StringIO("""2026-12-28T09:01:00 INFO start
2026-12-28T09:15:00 ERROR disk full
2026-12-28T10:02:00 ERROR no network
yesterday ERROR strange line
2026-12-28T10:40:00 ERROR no network
""")
bad: list[str] = []
print(errors_per_hour(parse(file, bad)))
print("unreadable:", bad)
```

```text
{9: 1, 10: 2}
unreadable: ['yesterday ERROR strange line']
```

## Project 2: a tiny test runner

pytest finds functions that start with `test_`, and it hands over **fixtures** by the names of the parameters. Both take only a few lines:

```python
import inspect
from contextlib import contextmanager

FIXTURES = {}

def fixture(f):
    FIXTURES[f.__name__] = contextmanager(f)
    return f

def raises(error, f, *args):
    try:
        f(*args)
    except error:
        return
    raise AssertionError(f"{error.__name__} was not raised")

def run(namespace):
    passed = 0
    for name, f in list(namespace.items()):
        if not (name.startswith("test_") and callable(f)):
            continue
        managers = {p: FIXTURES[p]() for p in inspect.signature(f).parameters}
        values = {p: m.__enter__() for p, m in managers.items()}
        try:
            f(**values)
            passed += 1
            print("ok  ", name)
        except AssertionError as e:
            print("FAIL", name, e)
        finally:
            for m in managers.values():
                m.__exit__(None, None, None)
    return passed

@fixture
def basket():
    yield ["tea"]
    print("     (basket tidied up)")

def test_append(basket):
    basket.append("mug")
    assert len(basket) == 2

def test_int():
    raises(ValueError, int, "x")

def test_wrong():
    assert 1 + 1 == 3, "that is not right"

print(run(globals()), "passed")
```

```text
ok   test_append
     (basket tidied up)
ok   test_int
FAIL test_wrong that is not right
2 passed
```

`inspect.signature` reads the names of the parameters. FastAPI uses the same trick to find out what your endpoint needs.

## Project 3: a polite web crawler

It follows links, visits each page once, with at most two requests at a time. The network is imitated, so the program is the same each time.

```python
import asyncio

SITE = {"/": ["/a", "/b"], "/a": ["/b", "/c"], "/b": ["/"], "/c": ["/missing"]}

async def fetch(path):
    await asyncio.sleep(0.002)
    if path not in SITE:
        raise LookupError("404")
    return SITE[path]

async def crawl(start, workers=2):
    queue = asyncio.Queue()
    seen, broken = {start}, []
    queue.put_nowait(start)

    async def worker():
        while True:
            path = await queue.get()
            try:
                for link in await fetch(path):
                    if link not in seen:
                        seen.add(link)
                        queue.put_nowait(link)
            except LookupError:
                broken.append(path)
            finally:
                queue.task_done()

    tasks = [asyncio.create_task(worker()) for _ in range(workers)]
    await queue.join()                     # until everything is done
    for t in tasks:
        t.cancel()
    return sorted(seen), broken

print(asyncio.run(crawl("/")))
```

```text
(['/', '/a', '/b', '/c', '/missing'], ['/missing'])
```

No lock is needed for `seen`: between two `await`s, nobody else can run. For a real site, use `httpx`, respect `robots.txt`, and wait between requests.

## Project 4: plugins

```python
from collections.abc import Callable
from typing import Protocol

class Command(Protocol):
    def __call__(self, *args: str) -> str: ...

class Commands:
    def __init__(self) -> None:
        self._all: dict[str, Command] = {}

    def command(self, name: str | None = None) -> Callable[[Command], Command]:
        def register(f: Command) -> Command:
            key = name or f.__name__
            if key in self._all:
                raise ValueError(f"{key} exists already")
            self._all[key] = f
            return f
        return register

    def run(self, line: str) -> str:
        name, *args = line.split()
        if name == "help":
            return "\n".join(f"{n}: {f.__doc__}" for n, f in sorted(self._all.items()))
        if name not in self._all:
            return f"unknown command {name}, try help"
        try:
            return self._all[name](*args)
        except TypeError:
            return f"wrong number of arguments for {name}"

app = Commands()

@app.command()
def add(a, b):
    """add two numbers"""
    return str(int(a) + int(b))

@app.command("shout")
def loud(*words):
    """say it loudly"""
    return " ".join(words).upper()

for line in ["help", "add 2 3", "shout hello you", "add 1", "fly"]:
    print(">", line, "->", app.run(line))
```

```text
> help -> add: add two numbers
shout: say it loudly
> add 2 3 -> 5
> shout hello you -> HELLO YOU
> add 1 -> wrong number of arguments for add
> fly -> unknown command fly, try help
```

This is the heart of tools such as Click and Typer.

## Practice

:::question Q1. Why does parse in project 1 collect bad lines instead of ignoring them?
**Answer:** So that you notice when the format changes. If half of the lines disappeared silently, the statistics would be wrong, and nobody would know.
:::

:::question Q2. How does a test runner know which fixture a test needs?
**Answer:** `inspect.signature` gives the names of the parameters, and the runner looks for a fixture with the same name.
:::

:::question Q3. Why does the crawler not need a lock around seen?
**Answer:** All workers run in one thread and change only at an `await`. Between the test and the `add` there is none.
:::

:::question Q4. What does queue.join() wait for?
**Answer:** Until `task_done()` was called for each entry that was put in. So all pages are really finished, not only taken out.
:::

:::question Q5. In project 4, what is the danger of except TypeError?
**Answer:** A `TypeError` inside the command, a real bug, would also be reported as "wrong number of arguments". A better version checks with `inspect.signature(f).bind(*args)` before the call.
:::

:::exercise Repair project 4
Check the number of arguments before the call, so that real errors stay visible.

**Solution**

```python
import inspect

def call(f, *args):
    try:
        inspect.signature(f).bind(*args)
    except TypeError as e:
        return f"wrong arguments: {e}"
    return f(*args)

def add(a, b):
    return int(a) + int(b)

print(call(add, "1", "2"))
print(call(add, "1"))
print(call(lambda a: a + 1, "x"))
```

```text
3
wrong arguments: missing a required argument: 'b'

TypeError: can only concatenate str (not "int") to str
```

The last call contains a real bug, and now you see it.
:::

:::exercise A cache with a time limit
Write the decorator `@ttl_cache(seconds)`. The clock can be handed in for tests.

**Solution**

```python
import time
from functools import wraps

def ttl_cache(seconds, clock=time.monotonic):
    def decorator(f):
        store = {}
        @wraps(f)
        def wrapper(*args):
            now = clock()
            if args in store and store[args][0] > now:
                return store[args][1]
            value = f(*args)
            store[args] = (now + seconds, value)
            return value
        return wrapper
    return decorator

now = 0
calls = []

@ttl_cache(10, clock=lambda: now)
def weather(city):
    calls.append(city)
    return "sunny"

weather("Rome"); weather("Rome")
now = 11
weather("Rome")
print(calls)
```

```text
['Rome', 'Rome']
```

`time.monotonic` never jumps backwards, even when somebody sets the clock. For use in production, old entries should also be removed.
:::

:::remember
- Generators for streams, decorators for registration, async for waiting, types for clarity.
- Report what you could not handle.
- `inspect.signature` is the key to fixtures and dependency injection.
- Hand in clock and network. Then even such programs can be tested.
- Building a small version is the best way to understand a big library.
:::
