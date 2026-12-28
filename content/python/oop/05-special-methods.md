# Special Methods

:::goals
- Make your objects print, compare, add and loop like built-in ones
- Write `__repr__`, `__eq__` and `__hash__` correctly
- Build your own container
- Make objects callable
:::

## The hidden hooks

:::eli10 Sockets in the wall
A lamp does not know how the electricity is made. It only knows the shape of the socket. If your thing has the right plug, it works in every house. Python has such sockets: `len()` looks for `__len__`, `+` looks for `__add__`.
:::

Names with two underscores on both sides are **special methods**, also called *dunder* methods (double underscore). You write them, but you do not call them. Python calls them:

| You write | Python calls |
|---|---|
| `print(x)`, `str(x)` | `x.__str__()` |
| `repr(x)`, a list of `x` | `x.__repr__()` |
| `x == y` | `x.__eq__(y)` |
| `x < y` | `x.__lt__(y)` |
| `x + y` | `x.__add__(y)` |
| `len(x)` | `x.__len__()` |
| `x[key]` | `x.__getitem__(key)` |
| `y in x` | `x.__contains__(y)` |
| `for a in x` | `x.__iter__()` |
| `x()` | `x.__call__()` |
| `if x:` | `x.__bool__()`, else `x.__len__()` |
| `with x:` | `x.__enter__()`, `x.__exit__()` |

## `__repr__` first

```python
class Plain:
    pass

class Point:
    def __init__(self, x, y):
        self.x, self.y = x, y
    def __repr__(self):
        return f"Point(x={self.x}, y={self.y})"
    def __str__(self):
        return f"({self.x} | {self.y})"

p = Point(1, 2)
print("Plain object at" in repr(Plain()))
print(p)
print([p])
print(f"{p} {p!r}")
```

```text
True
(1 | 2)
[Point(x=1, y=2)]
(1 | 2) Point(x=1, y=2)
```

`__repr__` is for developers and should look like the code that creates the object. `__str__` is for users. If `__str__` is missing, `__repr__` is used. Write at least `__repr__`: you will be thankful at the first bug.

## Equality and hash

```python
class Point:
    def __init__(self, x, y):
        self.x, self.y = x, y

    def __eq__(self, other):
        if not isinstance(other, Point):
            return NotImplemented          # "ask the other side"
        return (self.x, self.y) == (other.x, other.y)

    def __hash__(self):
        return hash((self.x, self.y))

print(Point(1, 2) == Point(1, 2), Point(1, 2) == "text")
print(len({Point(1, 2), Point(1, 2)}))
```

```text
True False
1
```

The rule: **equal objects must have the same hash**. If you write `__eq__` without `__hash__`, Python switches off the hash, and the object cannot go into a set or be a key. That is right for objects that change. Use only values in the hash that never change.

`return NotImplemented` (not `raise`) says "I cannot answer". Python then asks the other object, and finally says "not equal".

## Ordering

```python
from functools import total_ordering

@total_ordering                      # adds the missing comparisons
class Version:
    def __init__(self, text):
        self.parts = tuple(int(p) for p in text.split("."))
    def __eq__(self, other):
        return self.parts == other.parts
    def __lt__(self, other):
        return self.parts < other.parts
    def __repr__(self):
        return ".".join(map(str, self.parts))

print(sorted([Version("3.10"), Version("3.9"), Version("3.15")]))
print(Version("3.10") >= Version("3.9"), "3.10" >= "3.9")
```

```text
[3.9, 3.10, 3.15]
True False
```

As text, "3.10" is smaller than "3.9". The class compares numbers and gets it right.

## Calculating

```python
class Money:
    def __init__(self, cents, currency="EUR"):
        self.cents, self.currency = cents, currency

    def __add__(self, other):
        if not isinstance(other, Money):
            return NotImplemented
        if other.currency != self.currency:
            raise ValueError("different currencies")
        return Money(self.cents + other.cents, self.currency)

    def __mul__(self, factor):
        return Money(round(self.cents * factor), self.currency)

    __rmul__ = __mul__                # for 3 * money

    def __repr__(self):
        return f"{self.cents / 100:.2f} {self.currency}"

print(Money(250) + Money(100), Money(250) * 3, 2 * Money(5))
print(sum([Money(1), Money(2)], start=Money(0)))
print(Money(5) + 1)
```

```text
3.50 EUR 7.50 EUR 0.10 EUR
0.03 EUR

TypeError: unsupported operand type(s) for +: 'Money' and 'int'
```

`+` returns a **new** object and changes neither side. Only define operators whose meaning nobody has to guess. `cart + user` is a riddle.

## Your own container

```python
class Deck:
    def __init__(self, cards):
        self._cards = list(cards)
    def __len__(self):
        return len(self._cards)
    def __getitem__(self, i):
        return self._cards[i]
    def __contains__(self, card):
        return card in self._cards
    def __iter__(self):
        return iter(self._cards)

deck = Deck(["ace", "king", "queen"])
print(len(deck), deck[0], deck[-2:], "king" in deck)
print([c.upper() for c in deck], bool(Deck([])))
```

```text
3 ace ['king', 'queen'] True
['ACE', 'KING', 'QUEEN'] False
```

An empty deck counts as false, because `__len__` gives 0. If that is wrong for your class, write `__bool__`.

## Callable objects

```python
class Average:
    def __init__(self):
        self.numbers = []
    def __call__(self, n):
        self.numbers.append(n)
        return sum(self.numbers) / len(self.numbers)

avg = Average()
print(avg(10), avg(20), avg(60), callable(avg))
```

```text
10.0 15.0 30.0 True
```

This is a function with a memory, like a closure, but with attributes that you can look at.

:::concept Python looks in the class, not in the object
`len(x)` calls `type(x).__len__(x)`. A `__len__` that you attach to a single object is ignored. This makes the look-up fast, and it lets classes themselves have special methods.
:::

## Practice

:::question Q1. What is the difference between __str__ and __repr__?
**Answer:** `__str__` is a friendly text for users. `__repr__` is an exact text for developers and also appears inside lists. If you write only one, write `__repr__`.
:::

:::question Q2. What must be true for the hashes of equal objects?
**Answer:** They must be the same. Otherwise a dictionary or set looks in the wrong drawer and does not find the object.
:::

:::question Q3. Why return NotImplemented instead of False or an error?
**Answer:** It lets Python ask the other object. Perhaps that one knows how to compare or to add. If neither does, Python gives the right answer or the right error itself.
:::

:::question Q4. When is __rmul__ called?
**Answer:** In `3 * money`: the `int` on the left does not know `Money`, so Python tries the right side.
:::

:::question Q5. Your object is unexpectedly false in an if. What is a likely cause?
**Answer:** The class has `__len__`, and it returned 0. Write `if obj is not None` or define `__bool__`.
:::

:::exercise A vector
`Vector(x, y)` supports `+`, `-`, `* number`, `==`, `abs()` (its length) and a good `repr`.

**Solution**

```python
import math

class Vector:
    def __init__(self, x, y):
        self.x, self.y = x, y
    def __repr__(self):
        return f"Vector({self.x}, {self.y})"
    def __eq__(self, o):
        return (self.x, self.y) == (o.x, o.y) if isinstance(o, Vector) else NotImplemented
    def __hash__(self):
        return hash((self.x, self.y))
    def __add__(self, o):
        return Vector(self.x + o.x, self.y + o.y)
    def __sub__(self, o):
        return Vector(self.x - o.x, self.y - o.y)
    def __mul__(self, n):
        return Vector(self.x * n, self.y * n)
    def __abs__(self):
        return math.hypot(self.x, self.y)

a, b = Vector(3, 4), Vector(1, 1)
print(a + b, a - b, a * 2, abs(a), a == Vector(3, 4))
```

```text
Vector(4, 5) Vector(2, 3) Vector(6, 8) 5.0 True
```
:::

:::exercise A dictionary that ignores capital letters
`Headers()` stores HTTP headers. `h["Content-Type"]` and `h["content-type"]` are the same.

**Solution**

```python
from collections.abc import MutableMapping

class Headers(MutableMapping):
    def __init__(self, **start):
        self._data = {}
        self.update(start)
    def __setitem__(self, key, value):
        self._data[key.lower()] = value
    def __getitem__(self, key):
        return self._data[key.lower()]
    def __delitem__(self, key):
        del self._data[key.lower()]
    def __iter__(self):
        return iter(self._data)
    def __len__(self):
        return len(self._data)

h = Headers()
h["Content-Type"] = "text/html"
print(h["CONTENT-TYPE"], "content-type" in h, h.get("Accept", "none"), dict(h))
```

```text
text/html True none {'content-type': 'text/html'}
```

Five methods are enough. `get`, `in`, `update`, `items` and `pop` come from `MutableMapping`.
:::

:::remember
- Special methods connect your objects with Python's own syntax.
- Always write `__repr__`.
- `__eq__` and `__hash__` belong together. Equal objects have equal hashes.
- Return `NotImplemented` for types you do not know.
- Operators return new objects and must not surprise anyone.
:::
