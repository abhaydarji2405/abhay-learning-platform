# Design Patterns the Python Way

:::goals
- Know the most useful patterns by name and purpose
- See how short many of them are in Python
- Recognise patterns in libraries that you use
- Avoid patterns where a function is enough
:::

## Names for good ideas

:::eli10 Chess openings
Chess players do not invent the first moves each time. Good openings have names, and "let's play the Italian" says everything in one sentence. Design patterns are such names for programmers.
:::

The classic list comes from a book of 1994 with examples for C++. In Python, functions and classes are values, so many patterns shrink to a few lines.

## Strategy: exchange the method of doing something

```python
def by_price(items): return sorted(items, key=lambda i: i["price"])
def by_name(items): return sorted(items, key=lambda i: i["name"])

def show(items, order=by_price):
    return [i["name"] for i in order(items)]

items = [{"name": "Tea", "price": 9}, {"name": "Mug", "price": 5}]
print(show(items), show(items, order=lambda x: x[::-1]))
```

```text
['Mug', 'Tea'] ['Mug', 'Tea']
```

In 1994 this needed an interface and one class per method. Here it is a function as an argument. `sorted(key=…)` is this pattern.

## Factory: one place decides what is created

```python
import json

class JsonFormat:
    def write(self, data): return json.dumps(data)

class TextFormat:
    def write(self, data): return ", ".join(f"{k}: {v}" for k, v in data.items())

FORMATS = {"json": JsonFormat, "text": TextFormat}

def make_format(name):
    try:
        return FORMATS[name]()
    except KeyError:
        raise ValueError(f"unknown format {name!r}, use {sorted(FORMATS)}") from None

print(make_format("text").write({"a": 1, "b": 2}))
print(make_format("json").write({"a": 1}))
```

```text
a: 1, b: 2
{"a": 1}
```

The caller knows a name, not a class. Class methods such as `Date.from_iso` are small factories as well.

## Observer: tell everybody who is interested

:::eli10 The school newsletter
You sign up once. When there is news, the school writes to everybody on the list. It does not know who you are or what you do with the news.
:::

```python
from collections import defaultdict

class Events:
    def __init__(self):
        self._listeners = defaultdict(list)

    def on(self, name, f):
        self._listeners[name].append(f)
        return lambda: self._listeners[name].remove(f)     # to unsubscribe

    def emit(self, name, **data):
        for f in list(self._listeners[name]):
            f(**data)

events = Events()
log = []
events.on("order", lambda id: log.append(f"mail for order {id}"))
stop = events.on("order", lambda id: log.append(f"pack order {id}"))

events.emit("order", id=1)
stop()
events.emit("order", id=2)
print(log)
```

```text
['mail for order 1', 'pack order 1', 'mail for order 2']
```

The code that takes an order does not know about mails and parcels. Message queues such as Kafka do the same between whole servers.

## Decorator: wrap something with the same shape

```python
class Coffee:
    def cost(self): return 300
    def text(self): return "coffee"

class With:
    def __init__(self, base, name, extra):
        self.base, self.name, self.extra = base, name, extra
    def cost(self): return self.base.cost() + self.extra
    def text(self): return f"{self.base.text()} + {self.name}"

drink = With(With(Coffee(), "milk", 50), "caramel", 70)
print(drink.text(), drink.cost())
```

```text
coffee + milk + caramel 420
```

The wrapper has the same methods as the thing inside, so wrappers can be stacked. Python's `@decorator` syntax is the same idea for functions (volume 3).

## Adapter: a plug for a foreign socket

```python
class OldPrinter:                       # a library that we cannot change
    def print_text_uppercase(self, s):
        return s.upper()

class PrinterAdapter:
    def __init__(self, old):
        self._old = old
    def write(self, text):              # what our program expects
        return self._old.print_text_uppercase(text)

print(PrinterAdapter(OldPrinter()).write("hello"))
```

```text
HELLO
```

Put adapters around services from outside, such as payment or mail. If you change the provider, you change one class.

## Repository: hide where data lives

```python
class MemoryUsers:
    def __init__(self):
        self._rows = {}
    def get(self, user_id):
        return self._rows.get(user_id)
    def add(self, user):
        self._rows[user["id"]] = user

def rename(users, user_id, name):       # business code, no SQL in sight
    user = users.get(user_id)
    if user is None:
        raise LookupError(f"no user {user_id}")
    users.add(user | {"name": name})

users = MemoryUsers()
users.add({"id": 1, "name": "Ana"})
rename(users, 1, "Anna")
print(users.get(1))
```

```text
{'id': 1, 'name': 'Anna'}
```

A `PostgresUsers` with the same two methods replaces it in production.

## Command: an action as an object

```python
class Editor:
    def __init__(self):
        self.text = ""
        self._undo = []

    def write(self, s):
        old = self.text
        self._undo.append(lambda: setattr(self, "text", old))
        self.text += s

    def undo(self):
        if self._undo:
            self._undo.pop()()

e = Editor()
e.write("Hello")
e.write(" wrld")
e.undo()
e.write(" world")
print(e.text)
```

```text
Hello world
```

If actions are objects, you can keep them: undo them, repeat them, or do them later in a queue.

## Singleton: only one, please

The classic pattern makes sure that a class has only one object. In Python you rarely need it: **a module exists only once**. Create the object in a module, and import it. Or use a cached function:

```python
from functools import cache

@cache
def settings():
    print("reading settings")
    return {"debug": False}

print(settings() is settings())
```

```text
reading settings
True
```

:::warning One for everybody is a hidden global
Everything that uses it is connected with everything else, and tests influence each other. If you can, hand the object in (chapter 7).
:::

## Builder: step by step

```python
class Query:
    def __init__(self, table):
        self.table, self._where, self._limit = table, [], None
    def where(self, condition):
        self._where.append(condition)
        return self                         # allows a chain
    def limit(self, n):
        self._limit = n
        return self
    def sql(self):
        text = f"SELECT * FROM {self.table}"
        if self._where:
            text += " WHERE " + " AND ".join(self._where)
        return text + (f" LIMIT {self._limit}" if self._limit else "")

print(Query("books").where("price < 20").where("stock > 0").limit(5).sql())
```

```text
SELECT * FROM books WHERE price < 20 AND stock > 0 LIMIT 5
```

SQLAlchemy and Django build queries like that. For simple objects, keyword arguments are the better builder.

## Overview

| Pattern | Problem | Simplest form in Python |
|---|---|---|
| Strategy | several ways to do one thing | pass a function |
| Factory | choose a class by a name | dictionary of classes |
| Observer | many want to know about an event | list of functions |
| Decorator | add behaviour around something | wrapper, `@decorator` |
| Adapter | wrong interface | small class with the right one |
| Repository | hide the database | class with `get`, `add`, `list` |
| Command | undo, queue, repeat | list of functions |
| Singleton | exactly one | module or `@cache` |

## Practice

:::question Q1. Which pattern is sorted(items, key=…)?
**Answer:** Strategy. You pass in the part that can be exchanged as a function.
:::

:::question Q2. What is the difference between adapter and decorator?
**Answer:** An adapter changes the interface so that two things fit together. A decorator keeps the interface and adds behaviour.
:::

:::question Q3. Why is a singleton class rarely needed in Python?
**Answer:** A module is loaded only once, so an object in a module is already the only one. A function with `@cache` works as well.
:::

:::question Q4. What does the observer pattern make possible?
**Answer:** The sender does not have to know its listeners. New reactions to an event are added without changing the sender.
:::

:::question Q5. When is a pattern a bad idea?
**Answer:** When it makes the code longer without solving a real problem. If a function with a parameter is enough, use the function.
:::

:::exercise Discounts as strategies
An order gets the best of several discounts: 10 % from 100 euros, 5 euros off for members, one free item for three or more. Each discount is a function that returns the reduction in cents.

**Solution**

```python
def big_order(o): return round(o["total"] * 0.10) if o["total"] >= 10_000 else 0
def member(o): return 500 if o["member"] else 0
def third_free(o): return min(o["prices"]) if len(o["prices"]) >= 3 else 0

DISCOUNTS = [big_order, member, third_free]

def best_discount(order):
    best = max(DISCOUNTS, key=lambda d: d(order))
    return best.__name__, best(order)

order = {"prices": [6000, 700, 5000], "total": 11_700, "member": True}
print(best_discount(order))
```

```text
('big_order', 1170)
```

A new discount is one function and one entry in the list.
:::

:::exercise A cache around a repository
Write `CachedUsers(inner)`, which has the same method `get` and asks the inner object only once for each user.

**Solution**

```python
class SlowUsers:
    def __init__(self):
        self.calls = 0
    def get(self, user_id):
        self.calls += 1
        return {"id": user_id}

class CachedUsers:
    def __init__(self, inner):
        self.inner, self._cache = inner, {}
    def get(self, user_id):
        if user_id not in self._cache:
            self._cache[user_id] = self.inner.get(user_id)
        return self._cache[user_id]

slow = SlowUsers()
users = CachedUsers(slow)
for i in [1, 2, 1, 1]:
    users.get(i)
print(slow.calls)
```

```text
2
```

This is a decorator around a repository. The rest of the program notices nothing. In real life, you must also decide when an old entry is thrown away.
:::

:::remember
- Patterns are names for proven ideas. They help you talk and recognise.
- In Python, a function or a dictionary often replaces several classes.
- Adapters around foreign services, repositories around databases.
- Events separate "it happened" from "what follows".
- No problem, no pattern.
:::
