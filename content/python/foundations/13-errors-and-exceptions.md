# Errors and Exceptions

:::goals
- Read a traceback without fear
- Catch errors that you can handle, and only those
- Use else and finally
- Raise errors yourself and create your own kinds
- Know the difference between bugs and expected problems
:::

## Reading an error message

:::eli10 The detective
A vase is broken. A good detective does not shout. They follow the trail backwards: the vase fell, because the cat jumped, because the window was open. A traceback is such a trail. The last line says what broke, and the lines above say how it came to that.
:::

```python norun
def average(numbers):
    return sum(numbers) / len(numbers)

def report(data):
    return f"Average: {average(data['scores'])}"

report({"scores": []})
```

```text noout
Traceback (most recent call last):
  File "main.py", line 7, in <module>
    report({"scores": []})
    ~~~~~~^^^^^^^^^^^^^^^^
  File "main.py", line 5, in report
    return f"Average: {average(data['scores'])}"
                       ~~~~~~~^^^^^^^^^^^^^^^^
  File "main.py", line 2, in average
    return sum(numbers) / len(numbers)
           ~~~~~~~~~~~~~^~~~~~~~~~~~~~
ZeroDivisionError: division by zero
```

Read it **from the bottom up**: what happened (`ZeroDivisionError`), where (line 2, in `average`), and who called it (line 5, then line 7). Your mistake is often not in the lowest line, but in the call that handed over bad data. Here: an empty list.

The usual suspects:

| Error | Typical cause |
|---|---|
| `NameError` | a typing mistake, or a name used too early |
| `TypeError` | the wrong type: `"a" + 1`, `len(5)`, missing arguments |
| `ValueError` | right type, wrong content: `int("abc")` |
| `KeyError`, `IndexError` | a missing key or position |
| `AttributeError` | the object does not have this method, often because it is `None` |
| `ModuleNotFoundError` | package not installed, or the wrong Python |
| `FileNotFoundError` | wrong path |

## try and except

```python
def to_number(text):
    try:
        return int(text)
    except ValueError:
        return None

print(to_number("42"), to_number("forty-two"))
```

```text
42 None
```

Python tries the first block. If a `ValueError` happens in it, Python jumps to the `except` block. The rest of the `try` block is skipped.

```python
def share(cake, people):
    try:
        return cake / int(people)
    except ValueError as error:
        return f"not a number ({error})"
    except (ZeroDivisionError, TypeError):
        return "impossible"

for p in ["4", "zero", "0", None]:
    print(share(1, p))
```

```text
0.25
not a number (invalid literal for int() with base 10: 'zero')
impossible
impossible
```

## Catch little, and catch exactly

:::warning except: without a name
```python
def load(path):
    try:
        return opne(path).read()      # a typing mistake!
    except Exception:
        return "file is missing"      # a lie

print(load("config.txt"))
```

```text
file is missing
```

The mistake is hidden, and the message is wrong. Catch only the error that you expect (`FileNotFoundError`), and keep the `try` block short. An error that you did not expect should be **loud**.
:::

## else and finally

```python
def divide(a, b):
    try:
        result = a / b
    except ZeroDivisionError:
        print("cannot divide")
    else:
        print("result:", result)     # only without an error
    finally:
        print("cleaning up")         # always

divide(6, 3)
divide(6, 0)
```

```text
result: 2.0
cleaning up
cannot divide
cleaning up
```

```mermaid
flowchart LR
  T["try"] -- no error --> E["else"] --> F["finally"]
  T -- error with a matching except --> X["except"] --> F
  T -- another error --> F2["finally"] --> U["error goes on to the caller"]
```

`finally` runs in every case, even with `return`. For files and connections, `with` does the same with less text.

## raise: say no yourself

```python
def withdraw(balance, amount):
    if amount <= 0:
        raise ValueError(f"amount must be positive, got {amount}")
    if amount > balance:
        raise ValueError(f"only {balance} left, cannot take {amount}")
    return balance - amount

print(withdraw(100, 30))
print(withdraw(100, 300))
```

```text
70

ValueError: only 100 left, cannot take 300
```

Check at the **start** of a function and fail early. A clear error at the source is much better than a strange result three files later. Put the wrong value into the message.

## Your own kinds of errors

```python
class ShopError(Exception):
    """Base class for all errors of this shop."""

class OutOfStock(ShopError):
    def __init__(self, item, wanted, available):
        super().__init__(f"{item}: wanted {wanted}, only {available} left")
        self.item = item
        self.available = available

def order(item, wanted, stock):
    available = stock.get(item, 0)
    if wanted > available:
        raise OutOfStock(item, wanted, available)
    return f"{wanted} x {item} ordered"

try:
    print(order("mug", 2, {"mug": 5}))
    print(order("mug", 9, {"mug": 5}))
except OutOfStock as e:
    print("Sorry.", e, "| take", e.available, "instead?")
```

```text
2 x mug ordered
Sorry. mug: wanted 9, only 5 left | take 5 instead?
```

With a common base class, the caller can catch one special error or all errors of your shop.

## Pass on, but explain

```python
import json

class ConfigError(Exception):
    pass

def read_config(text):
    try:
        return json.loads(text)
    except json.JSONDecodeError as e:
        raise ConfigError("the settings are not valid JSON") from e

try:
    read_config("{broken")
except ConfigError as e:
    print(e, "| because:", type(e.__cause__).__name__)
```

```text
the settings are not valid JSON | because: JSONDecodeError
```

`from e` keeps the original error, and the traceback shows both. Inside an `except` block, `raise` alone sends the same error on, for example after writing a log message.

## Ask first or try first?

```python
ages = {"Ana": 31}

if "Bo" in ages:            # look before you leap
    print(ages["Bo"])

try:                        # easier to ask forgiveness than permission
    print(ages["Bo"])
except KeyError:
    print("no age for Bo")
```

```text
no age for Bo
```

Python people often prefer the second style, above all for files. Between "does the file exist?" and "open it", another program could delete it. If the problem is common and normal, a simple `if` or `get` is clearer.

:::concept What an exception costs
A `try` without an error costs nothing in modern Python. A raised exception costs about as much as a few function calls. Never choose the unreadable way to save that.
:::

:::note Several errors at once
When many things run at the same time, more than one may fail. An `ExceptionGroup` holds all of them, and `except*` picks by type. You will meet it in the asyncio chapter.
:::

## Practice

:::question Q1. Where do you start reading a traceback?
**Answer:** At the last line, which has the kind of error and the message. Then go up, step by step, to the first line that is your own code.
:::

:::question Q2. Why is a bare except: harmful?
**Answer:** It catches everything: typing mistakes, missing names, even Ctrl+C. Real bugs disappear, and you search for hours. Name the error you expect.
:::

:::question Q3. What is the difference between else and finally?
**Answer:** `else` runs only if the `try` block had no error. `finally` always runs, with or without an error.
:::

:::question Q4. TypeError or ValueError: which one for int("abc") and which one for int([1])?
**Answer:** `int("abc")` is a `ValueError`: text is allowed, but not this text. `int([1])` is a `TypeError`: a list is never allowed.
:::

:::question Q5. Why write raise NewError(…) from e?
**Answer:** The caller gets an error in the language of your program, and the original cause stays visible in the traceback.
:::

:::exercise Ask until it is right
Write `parse_age(text)`, which returns a number from 0 to 130 or raises a `ValueError` with a helpful message. Test it with several texts.

**Solution**

```python
def parse_age(text):
    try:
        age = int(text)
    except ValueError:
        raise ValueError(f"{text!r} is not a whole number") from None
    if not 0 <= age <= 130:
        raise ValueError(f"{age} is not between 0 and 130")
    return age

for text in ["42", "old", "-3"]:
    try:
        print(parse_age(text))
    except ValueError as e:
        print("Try again:", e)
```

```text
42
Try again: 'old' is not a whole number
Try again: -3 is not between 0 and 130
```

`from None` hides the technical first error, because it would not help the user.
:::

:::exercise Try it three times
Write `retry(f, times)`, which calls `f` again after a `ConnectionError`. If it fails every time, the last error goes to the caller.

**Solution**

```python
def retry(f, times=3):
    for attempt in range(1, times + 1):
        try:
            return f()
        except ConnectionError as e:
            print(f"attempt {attempt} failed: {e}")
            if attempt == times:
                raise

answers = iter([ConnectionError("no network"), ConnectionError("timeout"), "data!"])

def fetch():
    result = next(answers)
    if isinstance(result, Exception):
        raise result
    return result

print(retry(fetch))
```

```text
attempt 1 failed: no network
attempt 2 failed: timeout
data!
```

Only `ConnectionError` is repeated. A `TypeError` would be a bug, and trying a bug again does not repair it. Real programs also wait a little between the attempts.
:::

:::remember
- Read tracebacks from the bottom up.
- Catch only the errors you can handle, by name, around few lines.
- `else`: no error. `finally`: always.
- Raise early, with the wrong value in the message.
- Make a base class for the errors of your own program.
:::
