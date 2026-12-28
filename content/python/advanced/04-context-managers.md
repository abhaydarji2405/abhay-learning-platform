# Context Managers

:::goals
- Explain what with guarantees
- Write your own context manager in two ways
- Use the ready-made ones
- Handle errors in the block correctly
:::

## Always tidy up

:::eli10 The fridge door
You open the fridge, take out the milk and close the door. Even if the phone rings in the middle, the door must be closed. `with` is a fridge that closes its door on its own, whatever happens.
:::

```python
with open("a.txt", "w") as f:
    f.write("hi")
print(f.closed)
```

```text
True
```

Without `with`, you would need `try` and `finally` everywhere. Things that need tidying up: files, database connections, locks, temporary folders, changed settings.

## Write one: the class

```python
class Door:
    def __enter__(self):
        print("open")
        return self                       # this is what "as" gets
    def __exit__(self, kind, error, traceback):
        print("close", "| error:", kind.__name__ if kind else None)
        return False                      # do not swallow the error

with Door() as d:
    print("inside")

with Door():
    raise ValueError("ouch")
```

```text
open
inside
close | error: None
open
close | error: ValueError

ValueError: ouch
```

```mermaid
sequenceDiagram
  participant W as with
  participant C as Context manager
  participant B as Your block
  W->>C: __enter__()
  C-->>W: value for "as"
  W->>B: run the block
  B-->>W: finished, or an error
  W->>C: __exit__(kind, error, traceback)
  C-->>W: True hides the error, False lets it go on
```

`__exit__` runs after the normal end, after an error, and also after `return` or `break`.

## Write one: the generator

This is shorter and almost always enough:

```python
import time
from contextlib import contextmanager

@contextmanager
def stopwatch(name):
    start = time.perf_counter()
    try:
        yield                                  # the block runs here
    finally:
        fast = time.perf_counter() - start < 1
        print(f"{name}: finished, under a second: {fast}")

with stopwatch("sum"):
    print(sum(range(1_000)))
```

```text
499500
sum: finished, under a second: True
```

Before `yield`: `__enter__`. After it: `__exit__`. The value of `yield` goes to `as`. **Never forget `try` and `finally`**: an error in the block appears at the `yield`, and without `finally` your tidying up is skipped.

## Example: all or nothing

```python
from contextlib import contextmanager
import copy

@contextmanager
def transaction(data):
    backup = copy.deepcopy(data)
    try:
        yield data
    except Exception:
        data.clear()
        data.update(backup)            # undo everything
        raise

accounts = {"ana": 100, "bo": 20}
try:
    with transaction(accounts) as a:
        a["ana"] -= 50
        a["bobby"] += 50               # KeyError
except KeyError as e:
    print("failed:", e)
print(accounts)
```

```text
failed: 'bobby'
{'ana': 100, 'bo': 20}
```

Database transactions feel just like this.

## Ready-made helpers

```python
import io
import tempfile
from contextlib import chdir, redirect_stdout, suppress
from pathlib import Path

with suppress(FileNotFoundError):              # ignore exactly this error
    Path("does-not-exist").unlink()

with redirect_stdout(io.StringIO()) as output: # catch what is printed
    print("caught")
print(repr(output.getvalue()))

with tempfile.TemporaryDirectory() as folder:  # deleted at the end
    (Path(folder) / "x.txt").write_text("temporary")
    print(len(list(Path(folder).iterdir())))
print(Path(folder).exists())
```

```text
'caught\n'
1
False
```

Others: `threading.Lock()`, `decimal.localcontext()`, `unittest.mock.patch()`, `concurrent.futures.ThreadPoolExecutor()`.

## Several at once

```python
from contextlib import contextmanager

@contextmanager
def step(name):
    print("+", name)
    yield name
    print("-", name)

with (
    step("connection") as c,
    step("transaction") as t,
):
    print("work with", c, "and", t)
```

```text
+ connection
+ transaction
work with connection and transaction
- transaction
- connection
```

They are closed in the opposite order, like brackets.

:::concept with for async code
A connection in asynchronous code may have to **wait** while it opens or closes. For this there is `async with`, with `__aenter__` and `__aexit__`, and `@asynccontextmanager`. You will use them in FastAPI for the start and the end of the application.
:::

## Practice

:::question Q1. When is __exit__ called?
**Answer:** Always when the block is left: at the normal end, after an error, and with `return`, `break` or `continue`.
:::

:::question Q2. What happens if __exit__ returns True?
**Answer:** The error is considered handled and disappears. Do that only on purpose and only for certain errors.
:::

:::question Q3. Why does @contextmanager need try and finally?
**Answer:** An error in the block is raised at the `yield`. Without `finally`, the lines after it do not run, and nothing is tidied up.
:::

:::question Q4. What does as get?
**Answer:** The return value of `__enter__`, or the value after `yield`. For `open`, that is the file itself.
:::

:::question Q5. In what order are two context managers closed?
**Answer:** The last one opened is closed first.
:::

:::exercise Change a setting for a while
Write `override(settings, **changes)`: inside the block the values are changed, afterwards everything is as before. New keys must disappear again.

**Solution**

```python
from contextlib import contextmanager

@contextmanager
def override(settings, **changes):
    before = settings.copy()
    settings.update(changes)
    try:
        yield settings
    finally:
        settings.clear()
        settings.update(before)

config = {"debug": False}
with override(config, debug=True, user="test"):
    print(config)
print(config)
```

```text
{'debug': True, 'user': 'test'}
{'debug': False}
```

This is very useful in tests.
:::

:::exercise Safe writing
Write `atomic_write(path)`: you write to a temporary file, which replaces the real one only if no error happened.

**Solution**

```python
import os
from contextlib import contextmanager
from pathlib import Path

@contextmanager
def atomic_write(path):
    path = Path(path)
    temporary = path.with_suffix(path.suffix + ".tmp")
    try:
        with open(temporary, "w", encoding="utf-8") as f:
            yield f
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)

Path("data.txt").write_text("old")
try:
    with atomic_write("data.txt") as f:
        f.write("half")
        raise RuntimeError("power failure")
except RuntimeError:
    print(Path("data.txt").read_text())
with atomic_write("data.txt") as f:
    f.write("new")
print(Path("data.txt").read_text(), Path("data.txt.tmp").exists())
```

```text
old
new False
```

After an error, `os.replace` is never reached, and the old file is untouched.
:::

:::remember
- `with` guarantees that tidying up happens.
- `@contextmanager`: before `yield` open, after it close, with `try` and `finally`.
- Return `False` or nothing from `__exit__`, so that errors stay visible.
- `suppress`, `TemporaryDirectory` and `redirect_stdout` are ready to use.
- Closing happens in the opposite order.
:::
