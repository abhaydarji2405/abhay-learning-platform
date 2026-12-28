# Polymorphism, Abstract Classes and Protocols

:::goals
- Write code that works with many kinds of objects
- Explain duck typing
- Force subclasses to be complete with abstract base classes
- Describe expected behaviour with Protocol
- Choose between the three
:::

## One button, many machines

:::eli10 The play button
You press "play" on a radio, a TV and a phone. Each does something different inside, but you only need to know one button. You do not ask "are you a radio?" first.
:::

**Polymorphism** means "many shapes": the same call works on different kinds of objects.

```python
class Card:
    def pay(self, amount): return f"{amount} by card"

class Cash:
    def pay(self, amount): return f"{amount} in coins"

class Voucher:
    def pay(self, amount): return f"{amount} from a voucher"

def checkout(method, amount):
    return method.pay(amount)

for method in [Card(), Cash(), Voucher()]:
    print(checkout(method, 20))
```

```text
20 by card
20 in coins
20 from a voucher
```

`checkout` has no `if`. When a new way to pay comes, `checkout` stays as it is. Compare that with a chain of `if type(method) == Card: … elif …` in ten places.

## Duck typing

"If it walks like a duck and quacks like a duck, it is a duck." Python does not ask for the class. It just calls the method. The three classes above have no common parent.

```python
import io

def count_lines(file):
    return sum(1 for _ in file)

print(count_lines(io.StringIO("a\nb\nc")))    # looks like a file
print(count_lines(["x", "y"]))                # a list works too
```

```text
3
2
```

The weakness: if a method is missing, you find out only when it is called.

```python
class Cheque:
    def settle(self, amount):     # another name
        return amount

print("shop is open")
Cheque().pay(20)
```

```text
shop is open

AttributeError: 'Cheque' object has no attribute 'pay'
```

There are two ways to notice this earlier.

## Way 1: abstract base classes

An **abstract base class** (ABC) lists methods that each child must have. Python refuses to create an incomplete object.

```python
from abc import ABC, abstractmethod

class PaymentMethod(ABC):
    @abstractmethod
    def pay(self, amount: int) -> str:
        """Take the money and return a text for the receipt."""

    def receipt(self, amount):              # shared code is allowed
        return "RECEIPT: " + self.pay(amount)

class Card(PaymentMethod):
    def pay(self, amount):
        return f"{amount} by card"

class Broken(PaymentMethod):
    pass

print(Card().receipt(20))
Broken()
```

```text
RECEIPT: 20 by card

TypeError: Can't instantiate abstract class Broken without an implementation for abstract method 'pay'
```

The error comes when the object is created, not weeks later at the cash desk.

The standard library has ready ones in `collections.abc`. You write a few methods and get the rest for free:

```python
from collections.abc import Sequence

class Playlist(Sequence):
    def __init__(self, *songs):
        self._songs = songs
    def __getitem__(self, i):
        return self._songs[i]
    def __len__(self):
        return len(self._songs)

p = Playlist("Intro", "Rain", "Sun")
print("Rain" in p, p.index("Sun"), list(reversed(p)))   # none of it written by us
```

```text
True 2 ['Sun', 'Rain', 'Intro']
```

## Way 2: protocols

:::eli10 A job advertisement
"We are looking for somebody who can drive and speak French." It does not matter who your parents are or which school you went to. If you can do both, you fit.
:::

A **Protocol** describes what an object must be able to do. Classes do **not** inherit from it. The type checker compares the shape:

```python
from typing import Protocol

class SupportsPay(Protocol):
    def pay(self, amount: int) -> str: ...

class Card:                        # knows nothing about SupportsPay
    def pay(self, amount: int) -> str:
        return f"{amount} by card"

def checkout(method: SupportsPay, amount: int) -> str:
    return method.pay(amount)

print(checkout(Card(), 20))
```

```text
20 by card
```

While the program runs, the protocol does nothing. mypy or your editor reports `Cheque` with the missing method before you start the program. Protocols also fit classes that you did not write, for example from a library.

## Which one?

| | Duck typing | ABC | Protocol |
|---|---|---|---|
| Inherit from it? | no | yes | no |
| Mistake is found | at the call | when the object is created | by the type checker |
| Can share code | no | yes | rarely |
| Good for | small scripts | families of your own classes | typed programs, other people's classes |

A rule of thumb: start with a protocol. Take an ABC when the children share real code.

## Functions for several types

Sometimes you want to add behaviour to types that are not yours. `singledispatch` chooses a function by the type of the first argument:

```python
from functools import singledispatch
from datetime import date

@singledispatch
def show(value):
    return str(value)

@show.register
def _(value: bool):
    return "yes" if value else "no"

@show.register
def _(value: date):
    return value.strftime("%d.%m.%Y")

@show.register
def _(value: list):
    return ", ".join(show(v) for v in value)

print(show([1, True, date(2026, 12, 28)]))
```

```text
1, yes, 28.12.2026
```

## Practice

:::question Q1. What does polymorphism mean in one sentence?
**Answer:** The same call works on objects of different classes, and each does it in its own way.
:::

:::question Q2. What is duck typing?
**Answer:** Python does not check which class an object has, but only whether it has the needed method when it is called.
:::

:::question Q3. When does an abstract base class report a missing method?
**Answer:** When you create an object of the incomplete class. Defining the class is still allowed.
:::

:::question Q4. What is the main difference between an ABC and a Protocol?
**Answer:** A class must inherit from the ABC. For a protocol it only has to have the right methods. An ABC is checked while running, a protocol by the type checker.
:::

:::question Q5. Your function has six elif branches with isinstance. What could be better?
**Answer:** Give each class a method with the same name and call it. If the classes are not yours, use `singledispatch` or a dictionary from type to function.
:::

:::exercise Notifications
Write a protocol `Notifier` with `send(to, text)`, the classes `Email` and `Sms`, and a function `notify_all`. SMS cuts texts after 20 characters. Write a fake for tests as well.

**Solution**

```python
from typing import Protocol

class Notifier(Protocol):
    def send(self, to: str, text: str) -> str: ...

class Email:
    def send(self, to, text):
        return f"email to {to}: {text}"

class Sms:
    def send(self, to, text):
        return f"sms to {to}: {text[:20]}"

class Fake:
    def __init__(self):
        self.sent = []
    def send(self, to, text):
        self.sent.append((to, text))
        return "ok"

def notify_all(notifiers: list[Notifier], to: str, text: str) -> list[str]:
    return [n.send(to, text) for n in notifiers]

fake = Fake()
print(notify_all([Email(), Sms(), fake], "Ana", "Your parcel has arrived today"))
print(fake.sent)
```

```text
['email to Ana: Your parcel has arrived today', 'sms to Ana: Your parcel has arri', 'ok']
[('Ana', 'Your parcel has arrived today')]
```

The fake sends nothing and remembers everything. Good tests need exactly this, and polymorphism gives it to you for free.
:::

:::exercise Storage as an ABC
`Storage` demands `read(key)` and `write(key, value)` and offers `copy(old, new)`. Write `MemoryStorage`.

**Solution**

```python
from abc import ABC, abstractmethod

class Storage(ABC):
    @abstractmethod
    def read(self, key): ...

    @abstractmethod
    def write(self, key, value): ...

    def copy(self, old, new):
        self.write(new, self.read(old))

class MemoryStorage(Storage):
    def __init__(self):
        self._data = {}
    def read(self, key):
        return self._data[key]
    def write(self, key, value):
        self._data[key] = value

s = MemoryStorage()
s.write("a", 1)
s.copy("a", "b")
print(s.read("b"))
```

```text
1
```

A `FileStorage` or `S3Storage` would get `copy` without a line of code.
:::

:::remember
- Polymorphism: one call, many behaviours, no chain of `if`.
- Duck typing asks "can you do it?", not "who are you?".
- An ABC forces children to be complete and may share code.
- A Protocol describes the needed shape without inheritance.
- Depend on what an object can do, not on its class. Then tests can use a fake.
:::
