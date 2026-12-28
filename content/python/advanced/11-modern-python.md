# Modern Python: What Changed From 3.10 to 3.15

:::goals
- Know the features that new code uses
- Recognise older forms and translate them
- Decide which Python version your project should support
- Prepare for removed features
:::

## Why this matters

:::eli10 A new kitchen gadget
You can cut an onion with an old knife. But if there is a better tool in the drawer, you should at least know what it looks like. Otherwise you will wonder what the other cooks are holding.
:::

Each version gets fixes for two years and security updates for three more.

| Version | Released | Security updates until | The most important news |
|---|---|---|---|
| 3.11 | Oct 2022 | Oct 2027 | faster, `TaskGroup`, `except*`, `tomllib`, `Self` |
| 3.12 | Oct 2023 | Oct 2028 | `type X = …`, `def f[T]`, freer f-strings, `batched` |
| 3.13 | Oct 2024 | Oct 2029 | new interactive prompt, build without GIL, `copy.replace` |
| 3.14 | Oct 2025 | Oct 2030 | t-strings, lazy annotations, subinterpreters, `uuid7`, zstd |
| 3.15 | Oct 2026 | Oct 2031 | `lazy import`, `frozendict`, unpacking in comprehensions, UTF-8 by default |

## Old and new side by side

| Old | New |
|---|---|
| `Optional[int]`, `Union[int, str]` | `int \| None`, `int \| str` |
| `List[int]`, `Dict[str, int]` | `list[int]`, `dict[str, int]` |
| `T = TypeVar("T")` | `def f[T](x: T) -> T` |
| `"%s" % x`, `.format()` | `f"{x}"` |
| `os.path.join(a, b)` | `Path(a) / b` |
| `datetime.utcnow()` | `datetime.now(UTC)` |
| `asyncio.gather` | often `asyncio.TaskGroup` |
| `setup.py` | `pyproject.toml` |
| `loop.run_until_complete(f())` | `asyncio.run(f())` |
| quotes around types | not needed since 3.14 |

`ruff check --select UP --fix` changes most of these for you.

## 3.12: freer f-strings

```python
songs = {"a": "Rain", "b": "Sun"}
print(f"{songs["a"]} and {", ".join(songs.values())}")
```

```text
Rain and Rain, Sun
```

Before 3.12, the same quotes inside an f-string were an error.

## 3.14: a few comforts

```python
import uuid

try:
    int("x")
except ValueError, TypeError:              # no brackets needed without "as"
    print("not a number")

a, b = uuid.uuid7(), uuid.uuid7()
print(a < b, a.version)                    # ordered by time: good for databases
```

```text
not a number
True 7
```

## 3.15: the new things

```python local
lazy import statistics                     # loaded at first use

defaults = frozendict(size=10, colour="blue")
print(hash(defaults) == hash(frozendict(colour="blue", size=10)))
print(statistics.mean([1, 2, 6]))

rows = [[1, 2], [3]]
print([*row for row in rows])
print({**d for d in ({"a": 1}, {"b": 2})})
```

```text
True
3
[1, 2, 3]
{'a': 1, 'b': 2}
```

There is also a built-in way to make a **sentinel**, a special value that means "nothing was passed", when `None` is a valid value:

```python local
MISSING = sentinel("MISSING")

def update(user, email=MISSING):
    if email is MISSING:
        return "email stays"
    return "email deleted" if email is None else f"email is {email}"

print(update("Ana"), "|", update("Ana", None), "|", update("Ana", "a@example.com"))
print(MISSING)
```

```text
email stays | email deleted | email is a@example.com
MISSING
```

And error messages keep getting better:

```python local
numbers = [1, 2]
numbers.push(3)
```

```text
AttributeError: 'list' object has no attribute 'push'. Did you mean '.append'?
```

## Leaving something behind

Old modules and functions are removed after a warning of several versions. Before you change to a new version:

```bash
python -W error -m pytest          # turns every warning into an error
uv run --python 3.15 pytest        # tests with the new version
```

Gone, for example, are `distutils` (3.12), `cgi`, `telnetlib` and other old modules (3.13). `datetime.utcnow()` still exists, but it warns.

## Which version should I take?

- **New program**: the newest version, once your packages support it. That usually takes two or three months.
- **Library for others**: all versions that still get security updates.
- **Server at work**: change once a year. Jumping over five versions at once is much more painful.

Write it into `pyproject.toml`:

```toml
[project]
requires-python = ">=3.13"
```

## Practice

:::question Q1. How long does a Python version get security updates?
**Answer:** Five years from its release: two years of all fixes, then three years of security fixes only.
:::

:::question Q2. How do you write Optional[Dict[str, int]] today?
**Answer:** `dict[str, int] | None`.
:::

:::question Q3. What is a sentinel good for?
**Answer:** It says "no value was given" when `None` itself is a valid value, for example in an update function where `None` means "delete".
:::

:::question Q4. Why is uuid7 better for a primary key than uuid4?
**Answer:** It starts with the time, so new values come at the end of the index. Random uuid4 values land all over the index and make writing slower.
:::

:::question Q5. What does lazy import change?
**Answer:** The module is loaded at its first use and not at the start. Programs with many imports start faster, but an import error also appears later.
:::

:::exercise Modernise
```python norun
from typing import List, Optional
import os

def find(names: List[str], start: str) -> Optional[str]:
    for n in names:
        if n.startswith(start):
            return "%s found in %s" % (n, os.path.join("data", "names.txt"))
    return None
```

**Solution**

```python
from collections.abc import Iterable
from pathlib import Path

def find(names: Iterable[str], start: str) -> str | None:
    file = Path("data") / "names.txt"
    for name in names:
        if name.startswith(start):
            return f"{name} found in {file.as_posix()}"
    return None

print(find(["Ana", "Bo"], "B"))
```

```text
Bo found in data/names.txt
```
:::

:::exercise Two versions
Your library must run on 3.11 and use `frozendict` where it exists. How do you do that?

**Solution**

```python
try:
    frozen = frozendict
except NameError:
    from types import MappingProxyType

    def frozen(*args, **kwargs):
        return MappingProxyType(dict(*args, **kwargs))

settings = frozen(size=10)
print(settings["size"])
try:
    settings["size"] = 1
except TypeError:
    print("cannot be changed")
```

```text
10
cannot be changed
```

Test for the **feature**, not for the version number. `MappingProxyType` is a read-only view, but it is not hashable.
:::

:::remember
- A new version comes every October and lives for five years.
- New code: `X | None`, `list[int]`, `def f[T]`, f-strings, `pathlib`, `TaskGroup`.
- `ruff` with the rules `UP` translates old code.
- Run your tests with warnings as errors before you upgrade.
- Upgrade once a year in small steps.
:::
