# Inheritance

:::goals
- Build a class on top of another one
- Extend methods with super()
- Read the method resolution order
- Use mixins with care
- Know when inheritance is the wrong tool
:::

## Is a kind of

:::eli10 Family traits
All animals eat and sleep. A bird is an animal, so it eats and sleeps as well, and it can also fly. You do not explain eating again for each animal. You only say what is special.
:::

```python
class Animal:
    def __init__(self, name):
        self.name = name

    def sleep(self):
        return f"{self.name} sleeps"

    def sound(self):
        return "..."

class Dog(Animal):
    def sound(self):                 # overrides
        return "Woof"

class Bird(Animal):
    def fly(self):                   # adds
        return f"{self.name} flies"

rex, tweety = Dog("Rex"), Bird("Tweety")
print(rex.sleep(), rex.sound())
print(tweety.fly(), tweety.sound())
print(isinstance(rex, Animal), issubclass(Dog, Animal))
```

```text
Rex sleeps Woof
Tweety flies ...
True True
```

`Animal` is the **parent** (base class), `Dog` the **child** (subclass). The child gets everything from the parent. It may replace methods and add new ones.

## super(): the parent's version, plus something

```python
class Employee:
    def __init__(self, name, salary):
        self.name = name
        self.salary = salary

    def describe(self):
        return f"{self.name} earns {self.salary}"

class Manager(Employee):
    def __init__(self, name, salary, team):
        super().__init__(name, salary)     # let the parent do its part
        self.team = team

    def describe(self):
        return super().describe() + f" and leads {len(self.team)} people"

print(Manager("Mia", 5000, ["Ana", "Bo"]).describe())
```

```text
Mia earns 5000 and leads 2 people
```

If a child has its own `__init__` and does not call `super().__init__`, the parent's attributes are missing. That is the most common mistake with inheritance.

## Several parents and the MRO

A class may have more than one parent. In which order does Python search? In the **method resolution order**:

```python
class A:
    def hello(self): return "A"

class B(A):
    def hello(self): return "B > " + super().hello()

class C(A):
    def hello(self): return "C > " + super().hello()

class D(B, C):
    def hello(self): return "D > " + super().hello()

print(D().hello())
print([c.__name__ for c in D.__mro__])
```

```text
D > B > C > A
['D', 'B', 'C', 'A', 'object']
```

```mermaid
flowchart BT
  B --> A
  C --> A
  D --> B
  D --> C
```

Look closely: in `B`, `super()` was `C`, not `A`. `super()` means "the next class in the order of **this object**", not simply "my parent". So each class runs exactly once. The order follows two rules: children before parents, and parents from left to right as written.

## Mixins: small extra abilities

A **mixin** is a small class that adds one ability and cannot stand alone.

```python
import json

class JsonMixin:
    def to_json(self):
        return json.dumps(vars(self))

class LogMixin:
    def log(self, text):
        print(f"[{type(self).__name__}] {text}")

class User(JsonMixin, LogMixin):
    def __init__(self, name):
        self.name = name

u = User("Ana")
u.log("created")
print(u.to_json())
```

```text
[User] created
{"name": "Ana"}
```

Keep mixins without `__init__` and without data of their own. Then nothing can collide.

## Liskov: a child must keep the promise

:::eli10 The substitute teacher
If your teacher is ill, another one comes. You expect the same lesson at the same time in the same room. A substitute who says "I only teach on roofs" does not work as a substitute.
:::

Wherever the parent works, the child must work too. This is the **Liskov substitution principle**. The famous counterexample:

```python
class Rectangle:
    def __init__(self, w, h):
        self.w, self.h = w, h
    def set_width(self, w):
        self.w = w
    def area(self):
        return self.w * self.h

class Square(Rectangle):
    def __init__(self, side):
        super().__init__(side, side)
    def set_width(self, w):
        self.w = self.h = w

def double_width(r):
    before = r.area()
    r.set_width(r.w * 2)
    return r.area() == before * 2       # true for every rectangle ... or not?

print(double_width(Rectangle(2, 3)), double_width(Square(2)))
```

```text
True False
```

In mathematics a square is a rectangle. In code it is not, because it cannot keep the promise "the width changes alone". Ask not "is it a kind of?", but "does it behave like?".

## When not to inherit

- **Only to reuse some code.** `class Cart(list)` gets 40 methods of `list`, among them `sort` and `insert`, and nobody checks your rules. Put a list **into** the cart instead (chapter 7).
- **Deep trees.** With more than two or three levels, nobody finds out any more which method runs.
- **From built-in types.** Their own methods often ignore your overridden ones:

```python
class LoudDict(dict):
    def __setitem__(self, key, value):
        super().__setitem__(key, str(value).upper())

d = LoudDict(a="one")          # does not call our __setitem__
d["b"] = "two"
d.update(c="three")            # neither does this
print(d)
```

```text
{'a': 'one', 'b': 'TWO', 'c': 'three'}
```

If you need such a thing, inherit from `collections.UserDict` or `UserList`.

## Practice

:::question Q1. What does super().__init__() do in a subclass?
**Answer:** It runs the `__init__` of the next class in the method resolution order, usually the parent, on the same object. So the parent's attributes are set.
:::

:::question Q2. What is the MRO?
**Answer:** The order in which Python searches the classes for a method. You see it with `ClassName.__mro__`. Children come before parents, and parents from left to right.
:::

:::question Q3. What is a mixin?
**Answer:** A small class with one extra ability that is combined with others, for example `JsonMixin`. It is not useful alone.
:::

:::question Q4. isinstance(x, Animal) or type(x) == Animal?
**Answer:** `isinstance`. It is also true for objects of subclasses. The comparison with `type` rejects a `Dog`, although it is an animal.
:::

:::question Q5. Why is class Stack(list) a poor idea?
**Answer:** The stack gets all methods of a list. Users can insert in the middle or sort, and break the rule "last in, first out". Better: a class that has a list inside.
:::

:::exercise Shapes
`Shape` has `area()` and `describe()`. Write `Circle` and `Square`. `describe` is written only once.

**Solution**

```python
import math

class Shape:
    def area(self):
        raise NotImplementedError

    def describe(self):
        return f"{type(self).__name__} with area {self.area():.2f}"

class Circle(Shape):
    def __init__(self, r):
        self.r = r
    def area(self):
        return math.pi * self.r ** 2

class Square(Shape):
    def __init__(self, side):
        self.side = side
    def area(self):
        return self.side ** 2

for shape in [Circle(1), Square(3)]:
    print(shape.describe())
```

```text
Circle with area 3.14
Square with area 9.00
```

The parent calls `self.area()`, which does not exist there yet. The child delivers it. This pattern is called *template method*.
:::

:::exercise A savings account
`Account` has `deposit` and `withdraw`. `SavingsAccount` adds `add_interest(percent)` and allows only three withdrawals.

**Solution**

```python
class Account:
    def __init__(self, balance=0):
        self.balance = balance
    def deposit(self, amount):
        self.balance += amount
    def withdraw(self, amount):
        if amount > self.balance:
            raise ValueError("not enough money")
        self.balance -= amount

class SavingsAccount(Account):
    LIMIT = 3
    def __init__(self, balance=0):
        super().__init__(balance)
        self.withdrawals = 0
    def withdraw(self, amount):
        if self.withdrawals >= self.LIMIT:
            raise ValueError("limit of withdrawals reached")
        super().withdraw(amount)
        self.withdrawals += 1
    def add_interest(self, percent):
        self.deposit(self.balance * percent / 100)

s = SavingsAccount(1000)
s.add_interest(2)
for _ in range(3):
    s.withdraw(10)
print(s.balance)
s.withdraw(10)
```

```text
990.0

ValueError: limit of withdrawals reached
```

The counter goes up after `super().withdraw`, so a failed attempt does not count. Think about Liskov too: code that expects an `Account` must be ready for "limit reached".
:::

:::remember
- `class Child(Parent)` gets everything and may override and add.
- Call `super().__init__()` in your own `__init__`.
- `super()` is the next class in the MRO of the object.
- A child must work wherever the parent works.
- Prefer flat trees, and put objects inside objects when you only want to reuse code.
:::
