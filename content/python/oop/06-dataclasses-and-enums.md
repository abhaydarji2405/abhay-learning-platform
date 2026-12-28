# Dataclasses and Enums

:::goals
- Write classes for data in a few lines
- Make them immutable, sortable and safe
- Replace magic strings with enums
- Choose between dataclass, NamedTuple, TypedDict and dictionary
:::

## Let Python write the boring parts

:::eli10 A ready-made form
You could draw every form by hand: lines, boxes, titles. Or you say "I need a form with name, age and city", and a machine prints it. A dataclass is that machine.
:::

```python
from dataclasses import dataclass

@dataclass
class Product:
    name: str
    cents: int
    in_stock: bool = True

    def price(self):
        return f"{self.cents / 100:.2f}"

tea = Product("Tea", 350)
print(tea)
print(tea == Product("Tea", 350), tea.price())
```

```text
Product(name='Tea', cents=350, in_stock=True)
True 3.50
```

From the three lines, `@dataclass` writes `__init__`, `__repr__` and `__eq__`. Everything else is a normal class. The types are required as a notation, but Python does not check them:

```python
from dataclasses import dataclass

@dataclass
class Product:
    name: str
    cents: int

print(Product("Tea", "expensive"))      # no error!
```

```text
Product(name='Tea', cents='expensive')
```

If you want checks at runtime, for data from outside, use Pydantic, which the FastAPI book explains in detail.

## Lists as default values

```python
from dataclasses import dataclass, field

@dataclass
class Order:
    customer: str
    items: list[str] = field(default_factory=list)   # a new list for each order
    note: str = field(default="", repr=False)        # not shown in repr

a, b = Order("Ana"), Order("Bo")
a.items.append("tea")
print(a, b)
```

```text
Order(customer='Ana', items=['tea']) Order(customer='Bo', items=[])
```

`items: list = []` is refused with an error, because all objects would share the list. `default_factory` takes a function that creates a fresh value each time.

## Check and calculate: `__post_init__`

```python
from dataclasses import dataclass, field

@dataclass
class Booking:
    nights: int
    cents_per_night: int
    total: int = field(init=False)

    def __post_init__(self):
        if self.nights < 1:
            raise ValueError("at least one night")
        self.total = self.nights * self.cents_per_night

print(Booking(3, 8000))
Booking(0, 8000)
```

```text
Booking(nights=3, cents_per_night=8000, total=24000)

ValueError: at least one night
```

## Useful switches

```python
from dataclasses import dataclass, replace, asdict

@dataclass(frozen=True, slots=True, order=True, kw_only=True)
class Point:
    x: int
    y: int = 0

p = Point(x=1, y=2)
q = replace(p, y=5)             # a changed copy
print(p, q, p < q, asdict(q))
print({p: "a key"}[Point(x=1, y=2)])
p.x = 9
```

```text
Point(x=1, y=2) Point(x=1, y=5) True {'x': 1, 'y': 5}
a key

dataclasses.FrozenInstanceError: cannot assign to field 'x'
```

| Switch | Effect |
|---|---|
| `frozen=True` | cannot be changed, and may be a key |
| `slots=True` | less memory, typing mistakes become errors |
| `order=True` | `<` and sorting, field by field |
| `kw_only=True` | names are needed: `Point(x=1)` |

:::tip Frozen by default
Make data classes frozen unless you need changes. A value that never changes can be shared, cached and used by several threads without fear.
:::

## Enums: a fixed list of choices

:::eli10 T-shirt sizes
The shop has S, M and L. You cannot buy "sort of big". The order form has three boxes to tick, not an empty line on which everybody writes something else.
:::

```python
from enum import Enum, StrEnum, auto

class Status(Enum):
    NEW = "new"
    PAID = "paid"
    SENT = "sent"

s = Status.PAID
print(s, s.name, s.value)
print(Status("sent") is Status.SENT, [x.name for x in Status])

class Role(StrEnum):            # is a string at the same time
    ADMIN = auto()
    GUEST = auto()

print(Role.ADMIN == "admin", f"role: {Role.GUEST}")
print(Status("lost"))
```

```text
Status.PAID PAID paid
True ['NEW', 'PAID', 'SENT']
True role: guest

ValueError: 'lost' is not a valid Status
```

With plain strings, `status = "payed"` stays unnoticed for months. `Status.PAYED` is an error at once, and the editor suggests the right names. `StrEnum` is practical when values go into JSON or a database.

Enums can have methods and work well with `match`:

```python
from enum import Enum

class Light(Enum):
    RED = 30
    GREEN = 25
    YELLOW = 3

    @property
    def seconds(self):
        return self.value

    def next(self):
        order = list(Light)
        return order[(order.index(self) + 1) % len(order)]

def advice(light):
    match light:
        case Light.GREEN:
            return "go"
        case Light.RED | Light.YELLOW:
            return "stop"

print(Light.RED.next(), Light.YELLOW.seconds, advice(Light.GREEN))
```

```text
Light.GREEN 3 go
```

For switches that can be combined, there is `Flag`:

```python
from enum import Flag, auto

class Right(Flag):
    READ = auto()
    WRITE = auto()
    DELETE = auto()

editor = Right.READ | Right.WRITE
print(Right.WRITE in editor, Right.DELETE in editor, editor.value)
```

```text
True False 3
```

## Which container for my data?

```python
from typing import NamedTuple, TypedDict

class Coordinate(NamedTuple):      # a tuple with names
    lat: float
    lon: float

class UserDict(TypedDict):         # a normal dictionary, with known keys
    name: str
    age: int

rome = Coordinate(41.9, 12.5)
lat, lon = rome
user: UserDict = {"name": "Ana", "age": 31}
print(rome.lat, lat, rome[1], type(user).__name__)
```

```text
41.9 41.9 12.5 dict
```

| Use | When |
|---|---|
| `dataclass` | the normal choice for data in your program |
| `NamedTuple` | small values that should also work like a tuple |
| `TypedDict` | the data must stay a dictionary, for example JSON |
| Pydantic model | data from outside that has to be checked and converted |
| plain `dict` | the keys are not known in advance |

## Practice

:::question Q1. Which methods does @dataclass write?
**Answer:** `__init__`, `__repr__` and `__eq__`. With `order=True` also the comparisons, and with `frozen=True` a suitable `__hash__`.
:::

:::question Q2. Why does items: list = [] not work in a dataclass?
**Answer:** All objects would share one list. Python refuses it. Write `field(default_factory=list)`.
:::

:::question Q3. Does a dataclass check the types?
**Answer:** No, not while running. The type checker in your editor does. For checks at runtime use Pydantic or `__post_init__`.
:::

:::question Q4. How do you change a frozen object?
**Answer:** Not at all. You create a changed copy with `dataclasses.replace(obj, field=value)`.
:::

:::question Q5. Why is an enum better than strings?
**Answer:** Typing mistakes become errors, the editor knows all values, and there is one place that lists the possible choices.
:::

:::exercise An invoice
A frozen class `Line(name, cents, count)` with a property `total`, and a class `Invoice(number, lines)` with the total of all lines and a method `add`, which returns a new invoice.

**Solution**

```python
from dataclasses import dataclass, replace

@dataclass(frozen=True)
class Line:
    name: str
    cents: int
    count: int = 1

    @property
    def total(self):
        return self.cents * self.count

@dataclass(frozen=True)
class Invoice:
    number: int
    lines: tuple[Line, ...] = ()

    def add(self, line):
        return replace(self, lines=self.lines + (line,))

    @property
    def total(self):
        return sum(line.total for line in self.lines)

empty = Invoice(1)
full = empty.add(Line("Tea", 350, 2)).add(Line("Mug", 900))
print(empty.total, full.total, len(full.lines))
```

```text
0 1600 2
```

A tuple instead of a list, because `frozen` forbids a new value for `lines` but could not stop `lines.append`.
:::

:::exercise Allowed changes
An order goes NEW → PAID → SENT, and may be CANCELLED before it is sent. Write an enum and a function that refuses everything else.

**Solution**

```python
from enum import StrEnum, auto

class Status(StrEnum):
    NEW = auto()
    PAID = auto()
    SENT = auto()
    CANCELLED = auto()

ALLOWED = {
    Status.NEW: {Status.PAID, Status.CANCELLED},
    Status.PAID: {Status.SENT, Status.CANCELLED},
}

def change(old, new):
    if new not in ALLOWED.get(old, set()):
        raise ValueError(f"{old} -> {new} is not allowed")
    return new

print(change(Status.NEW, Status.PAID))
change(Status.SENT, Status.NEW)
```

```text
paid

ValueError: sent -> new is not allowed
```

The rules are data, not code. This is called a **state machine**, and nearly every business program has one.
:::

:::remember
- `@dataclass` writes `__init__`, `__repr__` and `__eq__`.
- `field(default_factory=list)` for lists and dictionaries.
- `frozen=True` is a good default; `replace` makes changed copies.
- Enums replace magic strings and make mistakes visible.
- Data from outside: check it, for example with Pydantic.
:::
