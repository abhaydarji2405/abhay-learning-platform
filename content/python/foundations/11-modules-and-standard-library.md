# Modules and the Standard Library

:::goals
- Split a program into several files
- Understand the different forms of import
- Explain what if __name__ == "__main__" does
- Know the most useful modules that come with Python
:::

## A module is a file

:::eli10 Toolboxes
You do not carry all your tools in one huge bag. The bicycle tools are in one box, the painting things in another. When you want to paint, you fetch that box. A module is a box, and `import` fetches it.
:::

Every `.py` file is a **module**. A file `shapes.py`:

```python norun
# shapes.py
PI = 3.14159

def circle_area(radius):
    return PI * radius ** 2
```

Another file in the same folder:

```python norun
# main.py
import shapes

print(shapes.circle_area(2))
```

## Ways to import

```python
import math                          # use as math.sqrt
from math import sqrt, pi            # use as sqrt
import statistics as st              # a short name
from collections import Counter

print(math.sqrt(16), sqrt(9), round(pi, 2), st.mean([1, 2, 6]))
```

```text
4.0 3.0 3.14 3
```

`import math` is the clearest: at each use you see where the name comes from. `from x import *` brings in everything, hides where names come from, and may cover your own. Avoid it.

Order the imports at the top of the file in three groups: standard library, installed packages, your own modules. Tools do this for you.

## What import does

```mermaid
flowchart TD
  A["import shapes"] --> B{"Loaded before?"}
  B -- yes --> C["Use the loaded module"]
  B -- no --> D["Search the folders in sys.path"]
  D --> E["Run the file from top to bottom, once"]
  E --> F["Remember it in sys.modules"]
```

Importing **runs** the file. Functions are then defined, but a `print` at the top level is also executed. That leads to the most mysterious line of Python:

## if `__name__` == "`__main__`"

Each module has a variable `__name__`. If you start the file directly, it is `"__main__"`. If another file imports it, it is the module's name.

```python
def double(x):
    return x * 2

def main():
    print("Testing:", double(21))

if __name__ == "__main__":
    main()
```

```text
Testing: 42
```

So the file has two lives: started directly, it runs `main()`. Imported, it only gives its functions. Every script should end like this.

## Packages: folders of modules

```text noout
shop/
├── __init__.py        runs when the package is imported (may be empty)
├── cart.py
└── payment/
    ├── __init__.py
    └── cards.py
```

```python norun
from shop.cart import Cart
from shop.payment import cards
from . import cart          # inside the package: "from my own folder"
```

Start a module inside a package with `python -m shop.cart`. Started as `python shop/cart.py`, the relative imports do not work.

:::warning Circular imports
If `a.py` imports `b.py` and `b.py` imports `a.py`, one of them sees a half-finished module: `ImportError: cannot import name …`. Move the shared part into a third file.
:::

## A tour of the standard library

Python comes "with batteries included". Look here before you install a package.

| You need | Module |
|---|---|
| random numbers | `random`, and for passwords `secrets` |
| date and time | `datetime`, `zoneinfo`, `time` |
| files and folders | `pathlib`, `shutil`, `tempfile` |
| data formats | `json`, `csv`, `tomllib`, `sqlite3` |
| counting, queues | `collections` |
| combinations, endless counters | `itertools` |
| mathematics | `math`, `statistics`, `decimal`, `fractions` |
| text patterns | `re`, `textwrap`, `difflib` |
| tests and log messages | `unittest`, `logging` |
| running at the same time | `asyncio`, `threading`, `concurrent.futures` |
| web | `urllib`, `http`, `html` |

A few of them at work:

```python
import random
import secrets
import statistics
import string
from datetime import date, timedelta
from itertools import combinations

random.seed(7)                               # the same "random" numbers each time
print(random.randint(1, 6), random.choice(["a", "b", "c"]))
print(len(secrets.token_urlsafe(16)) > 16)   # for passwords and keys
print(statistics.median([1, 9, 3]))
print(date(2026, 12, 28) + timedelta(days=30))
print(list(combinations("ABC", 2)))
print(string.ascii_lowercase[:5])
```

```text
3 a
True
3
2027-01-27
[('A', 'B'), ('A', 'C'), ('B', 'C')]
abcde
```

:::warning random is not secret
`random` is predictable. For passwords, tokens and keys use `secrets`.
:::

## Find help

```python
import math

print([name for name in dir(math) if name.startswith("log")])
print(math.isqrt.__doc__.split("\n")[0])
```

```text
['log', 'log10', 'log1p', 'log2']
Return the integer part of the square root of the input.
```

`dir(x)` lists the names in an object, and `help(x)` explains it. The official documentation at docs.python.org is excellent, especially its library reference.

:::note Lazy imports in Python 3.15
Big programs load many modules at the start, although they may not need all. `lazy import json` loads the module only at its first use.

```python local
lazy import json

print("started quickly")
print(json.dumps({"loaded": "now"}))
```

```text
started quickly
{"loaded": "now"}
```

It is only allowed at the top level of a file.
:::

## Practice

:::question Q1. What happens when a module is imported twice?
**Answer:** The file runs only the first time. Afterwards Python uses the module stored in `sys.modules`.
:::

:::question Q2. Why do scripts end with if `__name__` == "`__main__`"?
**Answer:** So that the code runs when the file is started directly, but not when another file imports its functions.
:::

:::question Q3. Why should you avoid from module import *?
**Answer:** You cannot see where names come from, and it can silently replace names that you already use.
:::

:::question Q4. You named your file random.py, and random.choice fails. Why?
**Answer:** Python finds your file first and imports it instead of the real module. Rename the file.
:::

:::question Q5. Which module do you use for a password reset code?
**Answer:** `secrets`. The numbers of `random` can be predicted.
:::

:::exercise Password generator
Write `password(length=12)` with letters and digits from the right module.

**Solution**

```python
import secrets
import string

def password(length=12):
    letters = string.ascii_letters + string.digits
    return "".join(secrets.choice(letters) for _ in range(length))

p = password()
print(len(p), p.isalnum(), p != password())
```

```text
12 True True
```

Printing a real password would show something different each time, so the example prints only its properties.
:::

:::exercise How many days until your birthday?
Write `days_until(day, month, today)`. If the birthday has passed this year, count to the next year.

**Solution**

```python
from datetime import date

def days_until(day, month, today):
    birthday = date(today.year, month, day)
    if birthday < today:
        birthday = date(today.year + 1, month, day)
    return (birthday - today).days

print(days_until(1, 1, date(2026, 12, 28)), days_until(28, 12, date(2026, 12, 28)))
```

```text
4 0
```

`today` is a parameter, so that the function can be tested with any date. People born on 29 February need a rule of their own: `date(2027, 2, 29)` is an error.
:::

:::remember
- One file is one module; a folder of files is a package.
- `import` runs the file once and remembers it.
- End scripts with `if __name__ == "__main__": main()`.
- Look into the standard library before you install something.
- `secrets` for secrets, `random` for games.
:::
