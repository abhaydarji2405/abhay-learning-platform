import type { Template } from "./templates";

// Standard library only: the browser's Python has no pip packages.

const py = (id: string, label: string, code: string): Template => ({ id, label, group: "Python", state: { mode: "python", code } });

export const PYTHON_TEMPLATES: Template[] = [
  py(
    "py-tour",
    "Python in one minute",
    `# Press Run (⌘/Ctrl + Enter). Change something and run it again.
name = "Ana"
prices = [4.50, 12.00, 3.25]

print(f"Hello, {name}!")
print(f"{len(prices)} things cost {sum(prices):.2f}")

for number, price in enumerate(prices, start=1):
    size = "big" if price > 10 else "small"
    print(f"{number}. {price:>6.2f}  {size}")

cheap = [p for p in prices if p < 5]
print("cheap:", cheap)

stock = {"mug": 3, "lamp": 0}
for thing, count in stock.items():
    print(thing, "->", count or "sold out")
`
  ),
  py(
    "py-classes",
    "Classes and inheritance",
    `from abc import ABC, abstractmethod


class Shape(ABC):
    @property
    @abstractmethod
    def area(self) -> float: ...

    def __str__(self) -> str:
        return f"{type(self).__name__} with area {self.area:.1f}"

    def __lt__(self, other: "Shape") -> bool:  # lets sorted() compare shapes
        return self.area < other.area


class Rectangle(Shape):
    def __init__(self, width: float, height: float) -> None:
        self.width = width
        self.height = height

    @property
    def area(self) -> float:
        return self.width * self.height


class Square(Rectangle):
    def __init__(self, side: float) -> None:
        super().__init__(side, side)


for shape in sorted([Rectangle(3, 4), Square(2), Rectangle(1, 5)]):
    print(shape)
`
  ),
  py(
    "py-dataclass",
    "Data classes and matching",
    `from dataclasses import dataclass, field


@dataclass(frozen=True)
class Card:
    last4: str


@dataclass(frozen=True)
class Voucher:
    code: str
    cents: int


@dataclass
class Order:
    total: int
    payments: list[Card | Voucher] = field(default_factory=list)


def explain(payment: Card | Voucher) -> str:
    match payment:
        case Card(last4=digits):
            return f"card ending in {digits}"
        case Voucher(code=code, cents=cents) if cents >= 1000:
            return f"big voucher {code}"
        case Voucher(code=code):
            return f"voucher {code}"


order = Order(4200, [Voucher("XMAS", 1500), Card("4242")])
print(order)
for payment in order.payments:
    print("-", explain(payment))
`
  ),
  py(
    "py-generators",
    "Generators: endless, but lazy",
    `from itertools import islice


def fibonacci():
    a, b = 0, 1
    while True:      # endless, but it only works when somebody asks
        yield a
        a, b = b, a + b


print(list(islice(fibonacci(), 10)))

even = (n for n in fibonacci() if n % 2 == 0)
print([next(even) for _ in range(5)])


def running_average():
    total = count = 0
    average = None
    while True:
        value = yield average
        total += value
        count += 1
        average = total / count


averages = running_average()
next(averages)          # go to the first yield
for value in (10, 20, 60):
    print(averages.send(value))
`
  ),
  py(
    "py-decorator",
    "Write a decorator",
    `from functools import wraps


def retry(times: int):
    def decorate(function):
        @wraps(function)
        def wrapper(*args, **kwargs):
            for attempt in range(1, times + 1):
                try:
                    return function(*args, **kwargs)
                except ConnectionError as error:
                    print(f"attempt {attempt}: {error}")
                    if attempt == times:
                        raise
        return wrapper
    return decorate


calls = 0


@retry(times=3)
def fetch_weather(city: str) -> str:
    global calls
    calls += 1
    if calls < 3:
        raise ConnectionError("no answer")
    return f"{city}: sunny"


print(fetch_weather("Berlin"))
print("name is kept:", fetch_weather.__name__)
`
  ),
  py(
    "py-async",
    "asyncio: wait for many things at once",
    `import asyncio
import time


async def fetch(name: str, seconds: float) -> str:
    print("start ", name)
    await asyncio.sleep(seconds)  # others may work meanwhile
    print("finish", name)
    return name.upper()


async def main() -> None:
    begin = time.perf_counter()
    async with asyncio.TaskGroup() as group:
        tasks = [group.create_task(fetch(n, s)) for n, s in [("a", 0.3), ("b", 0.1), ("c", 0.2)]]
    print([task.result() for task in tasks])
    print(f"about {time.perf_counter() - begin:.1f} s, not 0.6 s")


asyncio.run(main())
`
  ),
  py(
    "py-sqlite",
    "A database with sqlite3",
    `import sqlite3

db = sqlite3.connect(":memory:")
db.row_factory = sqlite3.Row
db.executescript("""
CREATE TABLE books (id INTEGER PRIMARY KEY, title TEXT NOT NULL, year INTEGER, stock INTEGER CHECK (stock >= 0));
""")

with db:  # one transaction: all or nothing
    db.executemany(
        "INSERT INTO books (title, year, stock) VALUES (?, ?, ?)",
        [("Emma", 1815, 2), ("Dracula", 1897, 0), ("Momo", 1973, 5)],
    )

wanted = 1850  # always pass values with ?, never with an f-string
for row in db.execute("SELECT * FROM books WHERE year > ? ORDER BY year", (wanted,)):
    print(row["title"], row["stock"])

try:
    with db:
        db.execute("UPDATE books SET stock = stock - 1 WHERE title = 'Dracula'")
except sqlite3.IntegrityError as error:
    print("refused:", error)
`
  ),
  py(
    "py-tests",
    "Test your code with unittest",
    `import unittest


def slug(text: str) -> str:
    words = "".join(c if c.isalnum() else " " for c in text.lower()).split()
    return "-".join(words)


class SlugTests(unittest.TestCase):
    def test_spaces_become_dashes(self):
        self.assertEqual(slug("Hello big World"), "hello-big-world")

    def test_signs_are_removed(self):
        self.assertEqual(slug("  C'est la vie! "), "c-est-la-vie")

    def test_empty(self):
        self.assertEqual(slug("?!"), "")


# On your computer: python -m unittest
unittest.main(argv=["tests"], exit=False, verbosity=2)
`
  ),
];
