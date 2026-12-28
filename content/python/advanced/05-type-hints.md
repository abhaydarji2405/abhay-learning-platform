# Type Hints

:::goals
- Annotate functions, collections and your own classes
- Use a type checker and read its messages
- Write generic functions and classes
- Know Literal, TypedDict, Protocol, Self and other tools
- Know the limits of type hints
:::

## Labels on the jars

:::eli10 Sugar or salt?
Two jars with white powder stand in the kitchen. Without labels you have to taste. With labels, you see at once which one goes into the cake. The labels do not change what is in the jars. They help the people who cook.
:::

```python
def total(prices: list[float], tax: float = 0.2) -> float:
    return sum(prices) * (1 + tax)

name: str = "Ana"
print(total([10, 20]))
print(total.__annotations__["tax"])
```

```text
36.0
<class 'float'>
```

Python **does not check** the hints while running. Their users are your editor (suggestions, warnings), type checkers (mypy, pyright, ty), libraries such as FastAPI and Pydantic, and people.

## Run a checker

```python norun
# shop.py
def total(prices: list[float]) -> float:
    return sum(prices)

total("abc")
total([1, 2]).upper()
```

```bash
uv add --dev mypy
uv run mypy --strict shop.py
```

```text noout
shop.py:5: error: Argument 1 to "total" has incompatible type "str"; expected "list[float]"  [arg-type]
shop.py:6: error: "float" has no attribute "upper"  [attr-defined]
Found 2 errors in 1 file (checked 1 source file)
```

Both mistakes were found **without starting the program**.

## The daily vocabulary

```python
from collections.abc import Callable, Iterable, Mapping, Sequence

def find(users: Mapping[int, str], user_id: int) -> str | None:     # maybe nothing
    return users.get(user_id)

def apply(f: Callable[[int], int], numbers: Iterable[int]) -> list[int]:
    return [f(n) for n in numbers]

def first(items: Sequence[str]) -> str:
    return items[0]

type Point = tuple[float, float]                     # a name for a type
corners: list[Point] = [(0, 0), (1, 1)]

print(find({1: "Ana"}, 2), apply(lambda n: n * 2, range(3)), first(["a"]), len(corners))
```

```text
None [0, 2, 4] a 2
```

| Hint | Meaning |
|---|---|
| `int \| None` | an int or nothing |
| `list[int]`, `dict[str, int]`, `set[str]` | collections with their contents |
| `tuple[int, str]` | exactly two |
| `tuple[int, ...]` | any number of ints |
| `Callable[[int, str], bool]` | a function that takes int and str and returns bool |
| `Any` | switch off the checks |
| `object` | anything, but you must check before you use it |

:::tip Be generous with inputs and exact with outputs
Accept `Iterable` or `Sequence`, so that callers may pass lists, tuples or generators. Return a concrete `list`, so that callers know what they get.
:::

## Narrowing

```python
def describe(x: int | str | None) -> str:
    if x is None:
        return "nothing"
    if isinstance(x, str):
        return x.upper()          # the checker knows: str
    return str(x + 1)             # only int is left

print(describe(None), describe("a"), describe(4))
```

```text
nothing A 5
```

This is the greatest gain: the checker reminds you of `None` **before** your user finds it.

## Special tools

```python
from typing import Final, Literal, NotRequired, Self, TypedDict, assert_never

type Direction = Literal["up", "down"]
MAX: Final = 10                           # must not be given a new value

class Movie(TypedDict):
    title: str
    year: NotRequired[int]                # may be missing

def move(d: Direction) -> int:
    match d:
        case "up":
            return 1
        case "down":
            return -1
        case _:
            assert_never(d)               # the checker complains if a case is missing

class Query:
    def __init__(self) -> None:
        self.parts: list[str] = []
    def where(self, s: str) -> Self:      # the same class, also for children
        self.parts.append(s)
        return self

film: Movie = {"title": "Dune"}
print(move("up"), film, Query().where("a").where("b").parts, MAX)
```

```text
1 {'title': 'Dune'} ['a', 'b'] 10
```

If you add `"left"` to `Direction`, the checker shows every place that does not handle it.

## Generics: the same type in and out

:::eli10 The lunch box
A lunch box works for sandwiches and for apples. If you put apples in, you get apples out. The box does not care what it is, but it never turns an apple into a sandwich.
:::

```python
from collections.abc import Callable, Iterable

def first[T](items: Iterable[T], default: T) -> T:
    return next(iter(items), default)

class Stack[T]:
    def __init__(self) -> None:
        self._items: list[T] = []
    def push(self, item: T) -> None:
        self._items.append(item)
    def pop(self) -> T:
        return self._items.pop()

def largest[T: (int, float, str)](a: T, b: T) -> T:    # only these types
    return a if a > b else b

numbers = Stack[int]()
numbers.push(3)
print(first([], "none"), numbers.pop() + 1, largest("a", "b"))
```

```text
none 4 b
```

`T` is a placeholder. The checker knows that `numbers.pop()` is an `int`. In older code you see `T = TypeVar("T")` and `class Stack(Generic[T])`, which means the same.

## Forward references

A class may use its own name in its hints. Since Python 3.14, this works without quotes, because hints are evaluated only when somebody asks:

```python
from dataclasses import dataclass

@dataclass
class Node:
    value: int
    next: Node | None = None

print(Node(1, Node(2)).next.value)
```

```text
2
```

Before 3.14, write `"Node | None"` or `from __future__ import annotations`.

## Hints with a job

Some libraries read the hints while the program runs:

```python
from typing import Annotated, get_type_hints

def endpoint(limit: Annotated[int, "between 1 and 100"]):
    return limit

print(get_type_hints(endpoint, include_extras=True)["limit"].__metadata__)
```

```text
('between 1 and 100',)
```

FastAPI and Pydantic work like this: `Annotated[int, Query(le=100)]` is a type for the checker and a rule for the library.

## The limits

- `Any` is contagious. Everything that touches it is no longer checked.
- `cast(int, x)` and `# type: ignore` tell the checker to trust you. It does, even if you are wrong.
- Data from files and the network has no type. Check it once at the border, with Pydantic or your own code. After that, the types are true.

:::note How strict should I be?
Start with the borders of your modules: public functions and data classes. New projects should switch on `--strict` from the first day. In old projects, go file by file.
:::

## Practice

:::question Q1. What happens at total("abc") if the hint says list[float] and you run the program without a checker?
**Answer:** Python ignores the hint and runs the function. You get whatever error happens inside, or even a wrong result.
:::

:::question Q2. What is the difference between Any and object?
**Answer:** With `Any`, everything is allowed and nothing is checked. With `object`, everything may come in, but you must narrow the type before you use it.
:::

:::question Q3. Why is Iterable[str] better than list[str] for a parameter that you only loop over?
**Answer:** The caller may then also pass a tuple, a set or a generator. The function promises to do nothing but loop.
:::

:::question Q4. What does def f[T](x: T) -> T say?
**Answer:** The result has the same type as the argument, whatever that is.
:::

:::question Q5. What is assert_never good for?
**Answer:** It makes the checker report when a `match` or `if` chain does not handle all cases, for example after you added a new value to an enum.
:::

:::exercise Add the hints
```python norun
def group(items, key):
    result = {}
    for item in items:
        result.setdefault(key(item), []).append(item)
    return result
```

**Solution**

```python
from collections.abc import Callable, Hashable, Iterable

def group[T, K: Hashable](items: Iterable[T], key: Callable[[T], K]) -> dict[K, list[T]]:
    result: dict[K, list[T]] = {}
    for item in items:
        result.setdefault(key(item), []).append(item)
    return result

print(group(["fig", "kiwi", "tea"], len))
```

```text
{3: ['fig', 'tea'], 4: ['kiwi']}
```

Two placeholders: `T` for the items and `K` for the key. The empty dictionary needs a hint, because the checker cannot guess its contents.
:::

:::exercise A typed result
Write a generic class `Result[T]` that has either a value or an error text, and a function that uses it.

**Solution**

```python
from dataclasses import dataclass

@dataclass(frozen=True)
class Ok[T]:
    value: T

@dataclass(frozen=True)
class Err:
    message: str

type Result[T] = Ok[T] | Err

def parse(text: str) -> Result[int]:
    return Ok(int(text)) if text.lstrip("-").isdigit() else Err(f"{text!r} is not a number")

for text in ["42", "x"]:
    match parse(text):
        case Ok(value):
            print(value + 1)
        case Err(message):
            print("error:", message)
```

```text
43
error: 'x' is not a number
```

The caller cannot forget the error, since the checker does not allow access to `value` before the case is clear.
:::

:::remember
- Hints are for checkers, editors, libraries and people. Python itself ignores them.
- `X | None` and narrowing prevent the most frequent crash.
- Accept general types, return exact ones.
- `def f[T](…)` and `class Box[T]` for generics.
- Check data at the border of your program, then trust the types.
:::
