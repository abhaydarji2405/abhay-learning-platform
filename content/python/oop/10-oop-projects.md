# Object-Oriented Projects

:::goals
- Design a program with several classes that work together
- Decide which class is responsible for what
- Use dataclasses, enums, protocols and composition in one program
- Test objects without a user, a file or a network
:::

## From a text to classes

:::eli10 A theatre play
Before a play, you make a list: who is on stage, what does each one know, and what does each one say to the others. If a role has nothing to do, delete it. If one role does everything, split it.
:::

Read the description of the program. **Nouns** are candidates for classes, **verbs** for methods. Then ask for each class: what does it know? What does it do? Whom does it need?

## Project 1: a library

*Members borrow books. A member may have three books at most. A loan lasts 14 days. Late books cost 20 cents a day.*

```mermaid
flowchart LR
  Library -- owns many --> Book
  Library -- keeps the open ones --> Loan
  Loan -- is about one --> Book
  Loan -- belongs to one --> Member
```

```python
from dataclasses import dataclass, field
from datetime import date, timedelta

class LibraryError(Exception):
    pass

@dataclass(frozen=True)
class Book:
    isbn: str
    title: str

@dataclass
class Loan:
    book: Book
    member: str
    due: date

    def fee(self, today: date) -> int:
        return max(0, (today - self.due).days) * 20

@dataclass
class Library:
    max_loans: int = 3
    days: int = 14
    _books: dict[str, Book] = field(default_factory=dict)
    _loans: dict[str, Loan] = field(default_factory=dict)

    def add(self, book: Book) -> None:
        self._books[book.isbn] = book

    def loans_of(self, member: str) -> list[Loan]:
        return [loan for loan in self._loans.values() if loan.member == member]

    def lend(self, isbn: str, member: str, today: date) -> Loan:
        if isbn not in self._books:
            raise LibraryError("we do not have this book")
        if isbn in self._loans:
            raise LibraryError(f"lent until {self._loans[isbn].due}")
        if len(self.loans_of(member)) >= self.max_loans:
            raise LibraryError(f"{member} already has {self.max_loans} books")
        loan = Loan(self._books[isbn], member, today + timedelta(days=self.days))
        self._loans[isbn] = loan
        return loan

    def give_back(self, isbn: str, today: date) -> int:
        try:
            return self._loans.pop(isbn).fee(today)
        except KeyError:
            raise LibraryError("this book is not lent") from None

library = Library()
library.add(Book("1", "Dune"))
library.add(Book("2", "Emma"))
start = date(2026, 12, 1)

print(library.lend("1", "Ana", start).due)
try:
    library.lend("1", "Bo", start)
except LibraryError as e:
    print("Sorry:", e)
print("fee:", library.give_back("1", date(2026, 12, 20)), "cents")
print("lent now:", len(library.loans_of("Ana")))
```

```text
2026-12-15
Sorry: lent until 2026-12-15
fee: 100 cents
lent now: 0
```

Three decisions are worth a look:

- `today` is always handed in. So a test can travel in time.
- `Loan` knows how to calculate its fee, because it knows the date.
- The rules live in `Library`, since only it sees all loans.

## Project 2: a text adventure

Rooms are connected with each other, things lie around, and commands are methods.

```python
from dataclasses import dataclass, field

@dataclass
class Room:
    name: str
    items: set[str] = field(default_factory=set)
    exits: dict[str, "Room"] = field(default_factory=dict, repr=False)
    locked_with: str | None = None

    def connect(self, direction: str, other: "Room", back: str) -> None:
        self.exits[direction] = other
        other.exits[back] = self

class Game:
    def __init__(self, start: Room):
        self.room = start
        self.bag: set[str] = set()

    def do(self, command: str) -> str:
        verb, _, rest = command.partition(" ")
        action = getattr(self, f"do_{verb}", None)
        return action(rest) if action else f"I do not know '{verb}'"

    def do_look(self, _) -> str:
        items = ", ".join(sorted(self.room.items)) or "nothing"
        return f"{self.room.name}: you see {items}. Exits: {', '.join(self.room.exits)}"

    def do_take(self, item) -> str:
        if item not in self.room.items:
            return f"there is no {item}"
        self.room.items.remove(item)
        self.bag.add(item)
        return f"you have the {item}"

    def do_go(self, direction) -> str:
        target = self.room.exits.get(direction)
        if target is None:
            return "a wall"
        if target.locked_with and target.locked_with not in self.bag:
            return f"locked, you need the {target.locked_with}"
        self.room = target
        return f"you are in the {target.name}"

hall = Room("hall", {"key"})
cellar = Room("cellar", {"treasure"}, locked_with="key")
hall.connect("down", cellar, back="up")

game = Game(hall)
for command in ["look", "go down", "take key", "go down", "take treasure", "dance"]:
    print(">", command, "->", game.do(command))
```

```text
> look -> hall: you see key. Exits: down
> go down -> locked, you need the key
> take key -> you have the key
> go down -> you are in the cellar
> take treasure -> you have the treasure
> dance -> I do not know 'dance'
```

`getattr(self, f"do_{verb}")` finds the method by name. A new command is one new method. The prefix `do_` is important: without it, a player could call *any* method of the object.

## Project 3: payments with exchangeable parts

```python
from dataclasses import dataclass, field
from enum import StrEnum, auto
from typing import Protocol

class Status(StrEnum):
    OPEN = auto()
    PAID = auto()
    FAILED = auto()

class Gateway(Protocol):
    def charge(self, cents: int, token: str) -> bool: ...

@dataclass
class Payment:
    cents: int
    status: Status = Status.OPEN

@dataclass
class Checkout:
    gateway: Gateway
    attempts: int = 2
    log: list[str] = field(default_factory=list)

    def pay(self, cents: int, token: str) -> Payment:
        payment = Payment(cents)
        for n in range(1, self.attempts + 1):
            if self.gateway.charge(cents, token):
                payment.status = Status.PAID
                self.log.append(f"attempt {n}: ok")
                return payment
            self.log.append(f"attempt {n}: declined")
        payment.status = Status.FAILED
        return payment

class FakeGateway:
    def __init__(self, *answers):
        self.answers = list(answers)
    def charge(self, cents, token):
        return self.answers.pop(0)

good = Checkout(FakeGateway(False, True))
bad = Checkout(FakeGateway(False, False))
print(good.pay(500, "tok").status, good.log)
print(bad.pay(500, "tok").status)
```

```text
paid ['attempt 1: declined', 'attempt 2: ok']
failed
```

The fake gateway lets you test "declined, then accepted" in a millisecond. With a real provider you would wait for bad luck.

## Checklist for your own design

1. Can you say in one sentence what each class does?
2. Is each rule in exactly one place?
3. Can you create each object in a test without a network, file or clock?
4. Are there classes that only pass things on? Delete them.
5. Is the error message useful for the person who gets it?

## Practice

:::question Q1. Why is today a parameter and not date.today() inside the method?
**Answer:** A test can then use any day, and the result does not change tomorrow. Hidden inputs such as the clock make code hard to test.
:::

:::question Q2. In the library, why does Loan calculate the fee and not Library?
**Answer:** The loan has all the data that is needed. A method belongs where its data lives.
:::

:::question Q3. Why the prefix do_ in the text adventure?
**Answer:** The user types the name. Without the prefix, they could reach every method, including internal ones. The prefix marks what is allowed from outside.
:::

:::question Q4. What does the fake gateway show about the design?
**Answer:** `Checkout` depends only on the method `charge`. Because the gateway is handed in, it can be exchanged without changing `Checkout`.
:::

:::question Q5. How do you find the classes for a new program?
**Answer:** Look at the nouns in the description, ask what each knows and does, and remove those without a job. Often fewer remain than you thought.
:::

:::exercise Reserve a book
Add `reserve(isbn, member)` to the idea of the library: if a reserved book comes back, only the first person in the line may borrow it. Write only the waiting list as its own class.

**Solution**

```python
from collections import defaultdict, deque

class WaitingList:
    def __init__(self):
        self._lines = defaultdict(deque)

    def join(self, isbn, member):
        if member in self._lines[isbn]:
            raise ValueError(f"{member} is already waiting")
        self._lines[isbn].append(member)
        return len(self._lines[isbn])

    def may_borrow(self, isbn, member):
        line = self._lines[isbn]
        return not line or line[0] == member

    def served(self, isbn, member):
        if self._lines[isbn] and self._lines[isbn][0] == member:
            self._lines[isbn].popleft()

w = WaitingList()
print(w.join("1", "Bo"), w.join("1", "Cy"))
print(w.may_borrow("1", "Cy"), w.may_borrow("1", "Bo"))
w.served("1", "Bo")
print(w.may_borrow("1", "Cy"))
```

```text
1 2
False True
True
```

The library **has** a waiting list. In `lend`, it asks `may_borrow` and then calls `served`. The list can be tested alone.
:::

:::exercise A bank with a history
An account does not store its balance. It stores all movements, and the balance is their sum. Write `deposit`, `withdraw`, `balance` and `statement`.

**Solution**

```python
from dataclasses import dataclass, field

@dataclass(frozen=True)
class Movement:
    text: str
    cents: int

@dataclass
class Account:
    movements: list[Movement] = field(default_factory=list)

    @property
    def balance(self):
        return sum(m.cents for m in self.movements)

    def deposit(self, cents, text="deposit"):
        if cents <= 0:
            raise ValueError("must be positive")
        self.movements.append(Movement(text, cents))

    def withdraw(self, cents, text="withdrawal"):
        if not 0 < cents <= self.balance:
            raise ValueError(f"not possible with {self.balance} cents")
        self.movements.append(Movement(text, -cents))

    def statement(self):
        return "\n".join(f"{m.text:<12}{m.cents / 100:>8.2f}" for m in self.movements)

a = Account()
a.deposit(10_000, "salary")
a.withdraw(2_550, "food")
print(a.statement())
print(a.balance)
```

```text
salary        100.00
food          -25.50
7450
```

Real banks work like this. Nobody can change a balance without leaving a trace. The databases book shows the matching tables.
:::

:::remember
- Nouns become classes, verbs become methods.
- A method belongs where its data is.
- Hand in time, network and storage from outside.
- State machines, protocols and frozen data keep big programs calm.
- Fewer classes with a clear job beat many that only pass things on.
:::
