# Logging and Debugging

:::goals
- Replace print by logging
- Set up log levels, formats and JSON output
- Use the debugger
- Search for a bug with a system
:::

## A diary for your program

:::eli10 The ship's logbook
On a ship, everything important is written into a logbook, with time and place. If something goes wrong in the night, the captain reads in the morning what happened. Nobody has to remember it.
:::

```python
import logging
import sys

logging.basicConfig(
    level=logging.INFO,
    format="%(levelname)s %(name)s: %(message)s",
    stream=sys.stdout,
)
log = logging.getLogger("shop")

log.debug("details that nobody sees now")
log.info("order %s received", 42)
log.warning("only %d items left", 2)
```

```text
INFO shop: order 42 received
WARNING shop: only 2 items left
```

Why not `print`? A log message has a time, a level and a source. You can switch levels without changing code, and send messages to files or services.

| Level | For |
|---|---|
| `DEBUG` | details while you search for something |
| `INFO` | normal events: order received, server started |
| `WARNING` | strange, but it goes on |
| `ERROR` | one action failed |
| `CRITICAL` | the whole program cannot continue |

## The rules

```python
import logging
import sys

logging.basicConfig(level=logging.INFO, stream=sys.stdout, format="%(levelname)s %(message)s")
log = logging.getLogger(__name__)        # one for each module, named like the module

def pay(order_id):
    raise ConnectionError("bank does not answer")

try:
    pay(7)
except ConnectionError as e:
    log.error("payment failed for order %s: %s", 7, e)
    # log.exception("payment failed for order %s", 7)   also writes the traceback
```

```text
ERROR payment failed for order 7: bank does not answer
```

1. Each module has `log = logging.getLogger(__name__)`.
2. Set up logging **once**, at the start of the program. Libraries never set it up.
3. Write `log.info("order %s", id)` and not an f-string. The text is built only if the message is really written, and tools can group equal messages.
4. `log.exception` inside `except` adds the traceback.
5. **Never log passwords, tokens or card numbers.**
6. Log an error once, where you handle it, not on each floor.

## JSON for machines

On servers, a program reads the log. One JSON object for each line is easy to search:

```python
import json
import logging
import sys

class JsonFormatter(logging.Formatter):
    def format(self, record):
        data = {"level": record.levelname, "logger": record.name, "message": record.getMessage()}
        data |= getattr(record, "data", {})
        if record.exc_info:
            data["error"] = self.formatException(record.exc_info)
        return json.dumps(data)

handler = logging.StreamHandler(sys.stdout)
handler.setFormatter(JsonFormatter())
log = logging.getLogger("shop")
log.addHandler(handler)
log.setLevel("INFO")

log.info("order received", extra={"data": {"order_id": 42, "ms": 12}})
```

```text
{"level": "INFO", "logger": "shop", "message": "order received", "order_id": 42, "ms": 12}
```

In containers and on servers, write to **standard output**. The surroundings (Docker, systemd) collect it. The package `structlog` makes all this more comfortable.

## Which request was it?

With many users at once, the messages are mixed. Give each request an ID and put it into every line. `contextvars` remembers a value for each task:

```python
import asyncio
import contextvars

request_id = contextvars.ContextVar("request_id", default="-")
lines = []

def log(text):
    lines.append(f"[{request_id.get()}] {text}")

async def handle(rid):
    request_id.set(rid)
    log("start")
    await asyncio.sleep(0)
    log("end")

async def main():
    await asyncio.gather(handle("a1"), handle("b2"))

asyncio.run(main())
print(lines)
```

```text
['[a1] start', '[b2] start', '[a1] end', '[b2] end']
```

## The debugger

Write `breakpoint()` where it gets interesting, and start the program in a terminal:

```text noout
> /home/ana/shop.py(12)total()
-> return sum(prices) * tax
(Pdb) prices
[10, '20']
(Pdb) p type(prices[1])
<class 'str'>
(Pdb) c
```

| Command | Meaning |
|---|---|
| `n` | next line |
| `s` | step into the function |
| `c` | continue |
| `p x`, `pp x` | show a value |
| `w`, `u`, `d` | where am I? up, down in the calls |
| `q` | quit |

In VS Code, click to the left of a line number and press F5. `pytest --pdb` starts the debugger where a test fails. Since Python 3.14, `python -m pdb -p PID` connects to a program that is already running.

## Search with a system

:::eli10 The broken string of lights
A string of lights does not work. You do not test each lamp at random. You check the middle: is there power here? Yes: the fault is behind it. No: it is before it. Each question removes half of the lamps.
:::

1. **Make it repeatable.** Find the smallest input that shows the bug.
2. **Read the message** completely, from the bottom up.
3. **Guess, then check.** "If X were the reason, then Y should be visible here." Look at Y.
4. **Cut in half.** Look at the values in the middle of the way.
5. **What changed?** `git bisect` finds the commit that broke it.
6. **Repair the cause**, not the symptom. Write a test for it.

Explain the problem aloud to somebody, or to a rubber duck. While explaining, you often find it.

```python
def show(x, label=""):
    print(f"{label}: {x!r} ({type(x).__name__})")
    return x

print(sum(show(v, "v") for v in [1, 2.0]))
print(f"{len('abc')=}")
```

```text
v: 1 (int)
v: 2.0 (float)
3.0
len('abc')=3
```

`!r` shows quotes and invisible characters. Many bugs are a `"42"` that looks like a `42`.

## Practice

:::question Q1. What does logging have that print does not?
**Answer:** Levels that you can switch, time and source of each message, several targets, and tracebacks.
:::

:::question Q2. Why log.info("user %s", name) instead of an f-string?
**Answer:** The text is only built when the level is active, and log tools recognise messages with the same pattern.
:::

:::question Q3. Which level: "the connection was lost, trying again"?
**Answer:** `WARNING`. It is not normal, but the program helps itself. If all attempts fail: `ERROR`.
:::

:::question Q4. Where should a program in a container write its log?
**Answer:** To standard output. Docker or Kubernetes collects it from there. Files inside a container disappear with it.
:::

:::question Q5. What is the first step with a bug?
**Answer:** Make it repeatable with the smallest possible input. Without that, you cannot know whether your repair works.
:::

:::exercise Hide secrets
Write a logging filter that replaces the value after `password=` or `token=` with `***`.

**Solution**

```python
import logging
import re
import sys

class HideSecrets(logging.Filter):
    PATTERN = re.compile(r"(password|token)=\S+", re.IGNORECASE)
    def filter(self, record):
        record.msg = self.PATTERN.sub(r"\1=***", record.getMessage())
        record.args = ()
        return True

handler = logging.StreamHandler(sys.stdout)
handler.addFilter(HideSecrets())
log = logging.getLogger("app")
log.addHandler(handler)
log.warning("login with password=%s from %s", "s3cret", "Rome")
```

```text
login with password=*** from Rome
```

This is a safety net. The better way is not to log secrets at all.
:::

:::exercise Find the bug
The average of these texts is wrong. Find out why, step by step.

```python norun
def average(texts):
    numbers = [t for t in texts if t.isdigit()]
    return sum(int(n) for n in numbers) / len(texts)
```

**Solution**

```python
def average(texts):
    numbers = [int(t) for t in texts if t.lstrip("-").isdigit()]
    if not numbers:
        raise ValueError("no numbers")
    return sum(numbers) / len(numbers)

print(average(["10", "x", "20"]), average(["-4", "4"]))
```

```text
15.0 0.0
```

Two bugs: it divides by all texts instead of by the numbers, and `isdigit` rejects `-4`. The input `["10", "x", "20"]` shows the first one, and `["-4", "4"]` the second one. Finally, the empty case needed a decision.
:::

:::remember
- `log = logging.getLogger(__name__)` in every module; set it up once at the start.
- Levels say how important a message is.
- JSON to standard output on servers, with a request ID.
- No secrets in logs.
- Bugs: repeat, guess, check, cut in half, repair the cause, write a test.
:::
