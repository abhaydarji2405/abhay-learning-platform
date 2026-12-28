# Classes and Objects

:::goals
- Explain what a class is, what an object is, and why people use them
- Write a class with `__init__` and methods
- Say what self means
- Decide when a class helps and when a function is enough
:::

## The cookie cutter

:::eli10 Cutter and cookies
A cookie cutter is not a cookie. You cannot eat it. But it decides the shape of every cookie that you make with it. You can make a hundred cookies, and each one can get its own icing. The cutter is the class. The cookies are the objects.
:::

So far, data and functions were apart: a dictionary here, functions that work with it there. A **class** puts both together. **Object-oriented programming** (OOP) means to build a program from such objects.

```python
class Dog:
    def __init__(self, name, age):
        self.name = name
        self.age = age

    def bark(self):
        return f"{self.name} says woof!"

rex = Dog("Rex", 3)
bella = Dog("Bella", 7)
print(rex.bark())
print(bella.bark(), bella.age)
```

```text
Rex says woof!
Bella says woof! 7
```

| Word | Meaning | Here |
|---|---|---|
| class | the plan | `Dog` |
| object, instance | one thing made from the plan | `rex`, `bella` |
| attribute | data in the object | `name`, `age` |
| method | function that belongs to the class | `bark` |

Class names are written `LikeThis`, everything else `like_this`.

## What happens at Dog("Rex", 3)

```mermaid
sequenceDiagram
  participant You
  participant Python
  participant O as New object
  You->>Python: Dog("Rex", 3)
  Python->>O: create an empty object
  Python->>O: call __init__(object, "Rex", 3)
  O->>O: store name and age
  Python-->>You: the finished object
```

`__init__` does not create the object. It fills it. It must not return anything.

## self is the object

:::eli10 "My" name
Ten children stand in a room and you say: "Everyone, write down my name." Each child writes a different name, because "my" means someone else each time. `self` is the word "my" for objects.
:::

`rex.bark()` is a short way to write `Dog.bark(rex)`. Python puts the object before the dot into the first parameter. By agreement this parameter is called `self`.

```python
class Dog:
    def __init__(self, name):
        self.name = name

    def bark(self):
        return f"{self.name}: woof"

rex = Dog("Rex")
print(rex.bark())
print(Dog.bark(rex))
rex.bark("loud")
```

```text
Rex: woof
Rex: woof

TypeError: Dog.bark() takes 1 positional argument but 2 were given
```

Now the famous message makes sense. "takes 1 positional argument but 2 were given": the first one was `rex` itself. If you forget `self` in the method, you get the same kind of message for `rex.bark()`.

## Objects have state, and methods change it

```python
class Account:
    def __init__(self, owner, balance=0):
        self.owner = owner
        self.balance = balance

    def deposit(self, amount):
        if amount <= 0:
            raise ValueError("amount must be positive")
        self.balance += amount

    def withdraw(self, amount):
        if amount > self.balance:
            raise ValueError("not enough money")
        self.balance -= amount

ana = Account("Ana", 100)
bo = Account("Bo")
ana.withdraw(30)
bo.deposit(30)
print(ana.balance, bo.balance)
```

```text
70 30
```

The rule "never below zero" lives in one place, next to the data that it protects. That is the main reason for classes. It is called **encapsulation**: the object looks after its own data.

## Objects are names tags too

```python
class Box:
    def __init__(self, content):
        self.content = content

a = Box("book")
b = a                 # the same box
c = Box("book")       # another box with the same content
b.content = "ball"
print(a.content, a is b, a == c)
```

```text
ball True False
```

Two objects of your class are equal only if they are the same object, unless you define `__eq__` (chapter 5) or use a dataclass (chapter 6).

## Everything in Python is an object

```python
print((5).bit_length(), "abc".upper(), [3, 1].count(3))
print(type(5), type("abc"), type(print).__name__)
print(isinstance(5, int), isinstance(True, int))
```

```text
3 ABC 1
<class 'int'> <class 'str'> builtin_function_or_method
True True
```

You have used objects since page one. `list` is a class, `[1, 2]` is an instance, and `append` is a method.

## Class or function?

Use a class when

- data and rules belong together (an account, a cart, a game board),
- something has a state that changes over time (a connection, a player),
- you need many things of the same kind.

Use a function when something goes in and something comes out. A class with only `__init__` and one other method is usually a function in disguise:

```python
class Greeter:                      # too much
    def __init__(self, name):
        self.name = name
    def greet(self):
        return f"Hi {self.name}"

def greet(name):                    # enough
    return f"Hi {name}"

print(Greeter("Ana").greet() == greet("Ana"))
```

```text
True
```

## Practice

:::question Q1. What is the difference between a class and an object?
**Answer:** A class is the plan, an object is one thing built from it. From one class you can make any number of objects, each with its own data.
:::

:::question Q2. What is self?
**Answer:** The object before the dot. In `rex.bark()`, `self` is `rex`. Python passes it in on its own.
:::

:::question Q3. Does __init__ create the object?
**Answer:** No. Python creates the object first and then hands it to `__init__`, which gives it its start values.
:::

:::question Q4. You see "takes 0 positional arguments but 1 was given" for obj.run(). Why?
**Answer:** The method was written as `def run():` without `self`. Python passes the object, and the method has no place for it.
:::

:::question Q5. What does encapsulation mean?
**Answer:** The data and the rules for it live together in one object, and changes go through its methods. So a rule such as "never below zero" cannot be forgotten somewhere else.
:::

:::exercise A shopping cart
Write a class `Cart` with `add(name, cents, count=1)`, `remove(name)` and `total()`. Adding the same product again raises its count.

**Solution**

```python
class Cart:
    def __init__(self):
        self.items = {}

    def add(self, name, cents, count=1):
        old = self.items.get(name, (cents, 0))
        self.items[name] = (cents, old[1] + count)

    def remove(self, name):
        self.items.pop(name, None)

    def total(self):
        return sum(cents * count for cents, count in self.items.values())

cart = Cart()
cart.add("tea", 350)
cart.add("mug", 900)
cart.add("tea", 350, count=2)
cart.remove("mug")
print(cart.items, cart.total() / 100)
```

```text
{'tea': (350, 3)} 10.5
```

`self.items = {}` is in `__init__`, so each cart gets its own dictionary.
:::

:::exercise A traffic light
Write a class `TrafficLight` that starts with red. `next()` changes to green, then yellow, then red again.

**Solution**

```python
class TrafficLight:
    ORDER = ["red", "green", "yellow"]

    def __init__(self):
        self.position = 0

    def next(self):
        self.position = (self.position + 1) % len(self.ORDER)
        return self.colour()

    def colour(self):
        return self.ORDER[self.position]

light = TrafficLight()
print(light.colour(), [light.next() for _ in range(4)])
```

```text
red ['green', 'yellow', 'red', 'green']
```

`% len(…)` leads from the last colour back to the first.
:::

:::remember
- A class is a plan; objects are built from it.
- `__init__` fills a new object. `self` is the object itself.
- `obj.method(x)` means `Class.method(obj, x)`.
- Put data and its rules together.
- No state? Then a function is enough.
:::
