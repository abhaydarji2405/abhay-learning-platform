# Composition and Good Design

:::goals
- Build objects from other objects
- Explain why composition is often better than inheritance
- Understand the five SOLID principles with small examples
- Hand dependencies in instead of creating them inside
:::

## Has a, not is a

:::eli10 Building bricks
A toy car is not a kind of wheel. It **has** four wheels. If you want bigger wheels, you change the wheels and not the whole car.
:::

```python
class Engine:
    def __init__(self, power):
        self.power = power
    def start(self):
        return f"engine with {self.power} hp runs"

class ElectricMotor:
    def start(self):
        return "motor hums quietly"

class Car:
    def __init__(self, engine):
        self.engine = engine            # has an engine
    def start(self):
        return "Car: " + self.engine.start()

print(Car(Engine(90)).start())
print(Car(ElectricMotor()).start())
```

```text
Car: engine with 90 hp runs
Car: motor hums quietly
```

With inheritance you would need `PetrolCar`, `ElectricCar`, and soon `ElectricCarWithTrailer`. With three kinds of engines and four bodies, that is twelve classes. With composition it is seven parts that fit together.

| | Inheritance | Composition |
|---|---|---|
| Relation | is a | has a |
| Fixed | when you write the class | when you create the object |
| Child sees | all inner details of the parent | only the public methods |
| Use it | rarely, for real families | as the normal way |

## SOLID in small steps

SOLID is a list of five rules. They have one goal: when you change one thing, the rest should keep working.

### S: Single responsibility

A class should have **one reason to change**.

```python
class Report:
    def __init__(self, sales):
        self.sales = sales
    def total(self):
        return sum(self.sales)

def as_text(report):
    return f"Total: {report.total()}"

def as_html(report):
    return f"<b>Total: {report.total()}</b>"

r = Report([10, 20])
print(as_text(r), as_html(r))
```

```text
Total: 30 <b>Total: 30</b>
```

The numbers change when the business changes, and the look changes when the designer wants something new. So they are separate.

### O: Open for new things, closed for changes

You should be able to add a feature **without editing** code that works.

```python
SHIPPING = {}

def shipping(name):
    def register(f):
        SHIPPING[name] = f
        return f
    return register

@shipping("standard")
def standard(weight):
    return 400

@shipping("express")
def express(weight):
    return 900 + 100 * weight

def cost(kind, weight):
    return SHIPPING[kind](weight)

print(cost("standard", 2), cost("express", 2))
```

```text
400 1100
```

A drone delivery is one new function. `cost` stays untouched.

### L: Liskov substitution

A child must work wherever its parent works. You saw `Square` and `Rectangle` in chapter 3.

### I: Interface segregation

Do not ask for more than you need.

```python
from typing import Protocol

class Readable(Protocol):
    def read(self) -> str: ...

def word_count(source: Readable) -> int:   # does not ask for write or close
    return len(source.read().split())

class Memo:
    def read(self):
        return "buy milk and tea"

print(word_count(Memo()))
```

```text
4
```

### D: Dependency inversion

Important code should not depend on details such as "PostgreSQL" or "this mail service", but on a description of what it needs.

## Dependency injection

:::eli10 The cook and the stove
A cook who builds their own stove first can only cook in that one kitchen. A cook who says "give me any stove" can work everywhere, even on a camping stove in the garden.
:::

```python
from dataclasses import dataclass, field
from typing import Protocol

class Mailer(Protocol):
    def send(self, to: str, text: str) -> None: ...

class SignupBad:
    def register(self, email):
        import smtplib
        server = smtplib.SMTP("mail.example.com")   # impossible to test
        server.sendmail("us", email, "Welcome")

class Signup:
    def __init__(self, mailer: Mailer):             # give me what I need
        self.mailer = mailer
    def register(self, email):
        if "@" not in email:
            raise ValueError("not an email address")
        self.mailer.send(email, "Welcome!")

@dataclass
class FakeMailer:
    sent: list = field(default_factory=list)
    def send(self, to, text):
        self.sent.append((to, text))

mailer = FakeMailer()
Signup(mailer).register("ana@example.com")
print(mailer.sent)
```

```text
[('ana@example.com', 'Welcome!')]
```

```mermaid
flowchart LR
  S["Signup"] --> P["Mailer: a protocol"]
  X["SmtpMailer"] -. fits .-> P
  F["FakeMailer in tests"] -. fits .-> P
  M["main()"] -- creates and connects --> S
  M -- chooses --> X
```

One place, usually `main`, creates the real objects and connects them. FastAPI has this idea built in as `Depends`.

:::warning Do not overdo it
Rules serve you, not the other way round. A script of 50 lines needs no protocols and no factories. Start simple. When you change the same place for the third time, or when testing hurts, improve the design. Code that is prepared for changes which never come is also bad code. (The short name for this is YAGNI: you aren't gonna need it.)
:::

## Signs of trouble

| You notice | Often helps |
|---|---|
| a class has 30 methods | split it by responsibility |
| `if type == …` in many places | polymorphism or a dictionary of functions |
| `a.b.c.d.do()` | ask `a` to do it |
| tests need a real database | hand the dependency in |
| three values always travel together | make a dataclass |
| you change five files for one feature | move what changes together to one place |

## Practice

:::question Q1. Inheritance or composition for "a library has books"?
**Answer:** Composition. A library is not a kind of book. It has a list of books.
:::

:::question Q2. What does the S in SOLID stand for, in simple words?
**Answer:** Single responsibility: a class should do one job, so there is only one reason to change it.
:::

:::question Q3. What is dependency injection?
**Answer:** An object gets the things it needs from outside, usually in `__init__`, and does not create them itself. In tests you can hand in a fake.
:::

:::question Q4. What does "open for extension, closed for modification" mean?
**Answer:** New behaviour is added as new code, for example a new class or function, and existing working code does not have to be edited.
:::

:::question Q5. When is it right to ignore these rules?
**Answer:** In small scripts and first versions. Extra structure costs time and reading. Add it when a real change or test needs it.
:::

:::exercise Repair the design
This class loads, calculates and prints. Split it, so that the calculation can be tested without a file.

```python norun
class Stats:
    def run(self):
        numbers = [int(x) for x in open("numbers.txt")]
        print("average", sum(numbers) / len(numbers))
```

**Solution**

```python
from pathlib import Path

def load(path):
    return [int(line) for line in Path(path).read_text().splitlines() if line.strip()]

def average(numbers):
    if not numbers:
        raise ValueError("no numbers")
    return sum(numbers) / len(numbers)

def main(path):
    print("average", average(load(path)))

assert average([2, 4]) == 3
Path("numbers.txt").write_text("10\n20\n\n30\n")
main("numbers.txt")
```

```text
average 20.0
```

There is no class any more. Three functions with one job each are enough.
:::

:::exercise A player with skills
In a game, players can run, swim or fly, in any combination, and may learn new skills while playing. Solve it without inheritance.

**Solution**

```python
class Player:
    def __init__(self, name, *skills):
        self.name = name
        self.skills = {s.__name__: s for s in skills}

    def learn(self, skill):
        self.skills[skill.__name__] = skill

    def do(self, what):
        if what not in self.skills:
            return f"{self.name} cannot {what}"
        return self.skills[what](self)

def run(p): return f"{p.name} runs"
def swim(p): return f"{p.name} swims"
def fly(p): return f"{p.name} flies"

mia = Player("Mia", run, swim)
print(mia.do("run"), "|", mia.do("fly"))
mia.learn(fly)
print(mia.do("fly"))
```

```text
Mia runs | Mia cannot fly
Mia flies
```

With inheritance you would need a class for each combination, and nobody could learn anything later.
:::

:::remember
- Prefer "has a" to "is a".
- One class, one job. Add new things without editing old ones.
- Ask for the smallest interface that you need.
- Hand dependencies in; one place connects everything.
- Simple first. Improve the design when a real change demands it.
:::
