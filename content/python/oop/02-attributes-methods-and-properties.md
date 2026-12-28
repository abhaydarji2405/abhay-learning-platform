# Attributes, Methods and Properties

:::goals
- Tell class attributes and instance attributes apart
- Use class methods and static methods
- Mark names as private
- Turn attributes into properties with rules
:::

## Shared or own?

:::eli10 The school clock and your pencil case
The clock on the wall belongs to the whole class. Everyone looks at the same one. Your pencil case belongs to you. If the clock is set, it changes for everybody. If you lose a pencil, only you have one less.
:::

```python
class Student:
    school = "Hill School"          # class attribute: shared

    def __init__(self, name):
        self.name = name            # instance attribute: own

a, b = Student("Ana"), Student("Bo")
Student.school = "Lake School"      # changes it for all
print(a.school, b.school)
a.school = "Home"                   # makes an OWN attribute for a
print(a.school, b.school, Student.school)
print(a.__dict__, b.__dict__)
```

```text
Lake School Lake School
Home Lake School Lake School
{'name': 'Ana', 'school': 'Home'} {'name': 'Bo'}
```

When you read `a.school`, Python looks in the object first and then in the class. When you assign, it always writes to the object.

:::warning A shared list
```python
class Team:
    members = []                    # one list for ALL teams

    def join(self, name):
        self.members.append(name)

red, blue = Team(), Team()
red.join("Ana")
print(blue.members)
```

```text
['Ana']
```

Mutable values belong into `__init__`: `self.members = []`. Class attributes are good for constants and defaults.
:::

## Three kinds of methods

```python
class Date:
    def __init__(self, year, month, day):
        self.year, self.month, self.day = year, month, day

    def text(self):                          # works with the object
        return f"{self.day}.{self.month}.{self.year}"

    @classmethod
    def from_iso(cls, text):                 # another way to create one
        return cls(*map(int, text.split("-")))

    @staticmethod
    def is_leap(year):                       # needs neither object nor class
        return year % 4 == 0 and (year % 100 != 0 or year % 400 == 0)

print(Date.from_iso("2026-12-28").text(), Date.is_leap(2028))
```

```text
28.12.2026 True
```

| Kind | First parameter | Use |
|---|---|---|
| normal method | `self`, the object | nearly always |
| `@classmethod` | `cls`, the class | other ways to create an object |
| `@staticmethod` | none | a helper that fits to the topic; often a plain function is better |

`from_iso` calls `cls(…)` and not `Date(…)`. If somebody makes a subclass, it creates an object of the subclass.

## Private by agreement

:::eli10 The door with a sign
"Staff only" is written on a door. It is not locked. You could go in, but you know that you should not, and if something falls on your head, it is your own fault.
:::

Python has no real private attributes. An underscore at the start is the sign on the door:

```python
class Account:
    def __init__(self):
        self._balance = 0        # internal: please use the methods
        self.__pin = 1234        # Python changes this name

a = Account()
print(a._balance)
print([name for name in vars(a)])
print(a.__pin)
```

```text
0
['_balance', '_Account__pin']

AttributeError: 'Account' object has no attribute '__pin'
```

- `_name`: internal. Others should not depend on it.
- `__name`: Python stores it as `_Account__pin`, so that a subclass does not overwrite it by accident. This is not protection against people. You rarely need it.
- `__name__` with two on both sides: special names of Python. Do not invent your own.

## Properties: an attribute with rules

In other languages people write `get_balance()` and `set_balance()` for everything. In Python you start with a simple attribute. If you need a rule later, you turn it into a **property**, and no code that uses it has to change.

```python
class Thermostat:
    def __init__(self, celsius):
        self.celsius = celsius            # goes through the setter too

    @property
    def celsius(self):
        return self._celsius

    @celsius.setter
    def celsius(self, value):
        if not 5 <= value <= 30:
            raise ValueError(f"{value} is outside 5 to 30")
        self._celsius = value

    @property
    def fahrenheit(self):                 # calculated, read only
        return self._celsius * 9 / 5 + 32

t = Thermostat(20)
t.celsius = 25
print(t.celsius, t.fahrenheit)
t.celsius = 80
```

```text
25 77.0

ValueError: 80 is outside 5 to 30
```

A property without a setter can only be read. Properties should be quick and without surprises. For something that takes time, like loading data, write a method, so that the reader sees the brackets.

Expensive results can be kept:

```python
from functools import cached_property

class Report:
    def __init__(self, numbers):
        self.numbers = numbers

    @cached_property
    def total(self):
        print("calculating")
        return sum(self.numbers)

r = Report([1, 2, 3])
print(r.total, r.total)
```

```text
calculating
6 6
```

If `numbers` changes later, `total` stays old. Use it for objects that do not change.

## Reach attributes by name

```python
class User:
    def __init__(self):
        self.name = "Ana"

u = User()
print(getattr(u, "name"), getattr(u, "email", "no email"), hasattr(u, "email"))
setattr(u, "email", "ana@example.com")
print(vars(u))
```

```text
Ana no email False
{'name': 'Ana', 'email': 'ana@example.com'}
```

This is for libraries that do not know the names in advance. In normal code, write `u.name`.

:::note `__slots__`
A normal object keeps its attributes in a dictionary. `__slots__ = ("x", "y")` in the class replaces it with fixed places. This saves memory for millions of small objects, and it forbids other attributes, so a typing mistake becomes an error.
:::

## Practice

:::question Q1. Where does Python look when you read obj.x?
**Answer:** First in the object, then in its class, then in the parent classes. (Properties of the class come even before the object's own values.)
:::

:::question Q2. Why should members = [] not stand directly in the class?
**Answer:** The list would be shared by all objects. `self.members = []` in `__init__` gives each object its own.
:::

:::question Q3. What is a class method mostly used for?
**Answer:** For another way to create an object, for example `User.from_json(text)`. It gets the class as `cls` and therefore also works for subclasses.
:::

:::question Q4. What does one underscore at the start of a name mean?
**Answer:** "Internal, please do not use from outside." Python does not enforce it.
:::

:::question Q5. Why not write get_x and set_x from the beginning?
**Answer:** A simple attribute can become a property later without changes for its users. So you add the rule only when you need it.
:::

:::exercise A rectangle with rules
`Rectangle(width, height)` accepts only positive values, also when they are changed later. `area` is a read-only property, and `square(side)` is a class method.

**Solution**

```python
class Rectangle:
    def __init__(self, width, height):
        self.width = width
        self.height = height

    @staticmethod
    def _positive(value):
        if value <= 0:
            raise ValueError(f"must be positive, got {value}")
        return value

    @property
    def width(self):
        return self._width

    @width.setter
    def width(self, value):
        self._width = self._positive(value)

    @property
    def height(self):
        return self._height

    @height.setter
    def height(self, value):
        self._height = self._positive(value)

    @property
    def area(self):
        return self._width * self._height

    @classmethod
    def square(cls, side):
        return cls(side, side)

r = Rectangle.square(3)
r.width = 5
print(r.area)
r.height = -1
```

```text
15

ValueError: must be positive, got -1
```

The same code stands there twice, for width and height. Chapter 9 shows how a descriptor removes this repetition.
:::

:::exercise Count the objects
Each new `Robot` gets the next serial number, starting at 1.

**Solution**

```python
class Robot:
    _created = 0

    def __init__(self, name):
        Robot._created += 1
        self.name = name
        self.serial = Robot._created

    @classmethod
    def how_many(cls):
        return cls._created

a, b = Robot("A"), Robot("B")
print(a.serial, b.serial, Robot.how_many())
```

```text
1 2 2
```

`self._created += 1` would be wrong: it reads the class value, but writes an own attribute to the object.
:::

:::remember
- Class attributes are shared, attributes set with `self.` are own.
- Reading looks in the object and then in the class. Writing goes to the object.
- `@classmethod` for other ways to create objects.
- `_name` means internal.
- Start with simple attributes; add `@property` when a rule is needed.
:::
