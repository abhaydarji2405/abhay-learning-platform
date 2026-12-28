# Testing With pytest

:::goals
- Write and run tests with pytest
- Use fixtures and parameters
- Replace the network, the clock and other foreign things
- Know what is worth testing
:::

## Why test?

:::eli10 The safety net
An acrobat with a safety net dares more. If they fall, it hurts a little, and they climb up again. Without a net they do not try anything new. Tests are the net for programmers: you can change old code without fear.
:::

A file `tests/test_prices.py`:

```python norun
from shop.prices import discount

def test_discount_reduces_the_price():
    assert discount(100, percent=20) == 80
```

```bash
uv run pytest               # everything
uv run pytest -k discount   # only tests with this word in the name
uv run pytest -x --lf       # stop at the first failure; only those that failed last time
```

pytest finds files named `test_*.py` and functions named `test_*`. A plain `assert` is enough. If it fails, pytest shows both sides:

```python norun
def discount(price, percent):
    return price - percent          # a bug

def test_discount():
    assert discount(200, 20) == 160
```

```text noout
F                                                                        [100%]
=================================== FAILURES ===================================
E   assert 180 == 160
     +  where 180 = discount(200, 20)
test_demo.py:6: assert 180 == 160
=========================== short test summary info ============================
FAILED test_demo.py::test_discount - assert 180 == 160
1 failed in 0.01s
```

## Arrange, act, assert

```python norun
def test_empty_cart_costs_nothing():
    cart = Cart()               # arrange: prepare

    total = cart.total()        # act: do one thing

    assert total == 0           # assert: check
```

One test checks one behaviour, and its name says which. If you read only the names of all tests, you should know what the program can do.

## Many cases: parametrize

```python norun
import pytest

@pytest.mark.parametrize(
    ("text", "expected"),
    [("42", 42), (" 7 ", 7), ("-3", -3)],
)
def test_parse_number(text, expected):
    assert parse_number(text) == expected

@pytest.mark.parametrize("bad", ["", "abc", "1.5"])
def test_parse_number_refuses(bad):
    with pytest.raises(ValueError, match="not a number"):
        parse_number(bad)
```

That gives six tests, and each is reported alone.

## Fixtures: prepared things

:::eli10 The laid table
Before each meal, somebody lays the table, and afterwards it is cleared. You just sit down and eat. A fixture lays the table for a test.
:::

```python norun
import pytest

@pytest.fixture
def account():
    return Account("Ana", balance=100)

@pytest.fixture
def database(tmp_path):                 # fixtures can use fixtures
    db = connect(tmp_path / "test.db")
    yield db                            # the test runs here
    db.close()                          # tidy up afterwards

def test_withdraw(account):
    account.withdraw(30)
    assert account.balance == 70
```

Each test gets a **fresh** object, so tests cannot influence each other. For expensive things, `@pytest.fixture(scope="session")` creates one for all. Fixtures in a file `conftest.py` are available everywhere below that folder.

Useful built-in ones: `tmp_path` (empty folder), `monkeypatch` (change something for one test), `capsys` (what was printed), `caplog` (log messages).

## Replace foreign things

A test must not send a real mail or depend on the weather. The best way is a design in which you can hand things in:

```python
from datetime import date

class FakeMailer:
    def __init__(self):
        self.sent = []
    def send(self, to, text):
        self.sent.append((to, text))

def remind(loans, mailer, today):
    for loan in loans:
        if loan["due"] < today:
            mailer.send(loan["member"], f"{loan['title']} is late")

def test_only_late_books():
    mailer = FakeMailer()
    loans = [
        {"member": "ana", "title": "Dune", "due": date(2026, 12, 1)},
        {"member": "bo", "title": "Emma", "due": date(2026, 12, 31)},
    ]
    remind(loans, mailer, today=date(2026, 12, 28))
    assert mailer.sent == [("ana", "Dune is late")]

test_only_late_books()
print("passed")
```

```text
passed
```

If the code cannot be changed, there is `unittest.mock`:

```python
import random
from unittest.mock import Mock, patch

def roll():
    return "win" if random.randint(1, 6) == 6 else "lose"

with patch("random.randint", return_value=6) as dice:
    print(roll())
    dice.assert_called_once_with(1, 6)

api = Mock()
api.get.side_effect = [TimeoutError, {"ok": True}]
try:
    api.get("/x")
except TimeoutError:
    print(api.get("/x"), api.get.call_count)
```

```text
win
{'ok': True} 2
```

:::warning Patch where it is used
If `shop.py` says `from time import sleep`, you must patch `shop.sleep`, not `time.sleep`. The name in `shop` is what the code uses.

Too many mocks are a warning sign: the test then only checks that your code does what your code does.
:::

## Which tests?

```mermaid
flowchart TD
  E["End to end: few, slow, the whole program"] --- I["Integration: some, with a real database"]
  I --- U["Unit: many, fast, one function or class"]
```

Test above all:

- rules and calculations of your business
- borders: 0, 1, many, empty, negative, very long
- what should happen when something goes wrong
- each bug that you found: **first the failing test, then the repair**

Do not test that Python or a library works.

```bash
uv run pytest --cov=shop --cov-report=term-missing
```

**Coverage** shows which lines no test has run. 80 to 90 % is a sensible value. 100 % does not mean that everything is right, only that every line ran once.

## Let the computer find examples

The package Hypothesis invents inputs and looks for one that breaks your rule:

```python norun
from hypothesis import given, strategies as st

@given(st.lists(st.integers()))
def test_sorting_twice_changes_nothing(numbers):
    assert sorted(sorted(numbers)) == sorted(numbers)

@given(st.text())
def test_decode_reverses_encode(text):
    assert decode(encode(text)) == text
```

## Async code

```python norun
import pytest

@pytest.mark.anyio
async def test_fetch():
    assert await fetch("/users/1") == {"id": 1}
```

The plugin comes with `anyio`, which FastAPI and httpx install anyway.

## Practice

:::question Q1. What makes a good test?
**Answer:** It checks one behaviour, has a name that describes it, is fast, gives the same result each time, and does not depend on other tests.
:::

:::question Q2. What is a fixture?
**Answer:** A function that prepares something for tests and tidies up after them. A test gets it by naming it as a parameter.
:::

:::question Q3. You found a bug. What do you do first?
**Answer:** Write a test that fails because of the bug. Then repair the code until the test passes. The bug can never come back unnoticed.
:::

:::question Q4. Does 100 % coverage mean no bugs?
**Answer:** No. It says that each line was run, not that the results were checked or that all inputs were considered.
:::

:::question Q5. Why hand in a FakeMailer instead of patching?
**Answer:** The test is simpler and does not depend on where a name is imported. The design also gets better, because the code no longer hides its dependency.
:::

:::exercise Test this function
```python norun
def shipping(cents, country):
    if country not in ("DE", "FR"):
        raise ValueError(f"no delivery to {country}")
    return 0 if cents >= 5000 else 490
```

**Solution**

```python local
import pytest

def shipping(cents, country):
    if country not in ("DE", "FR"):
        raise ValueError(f"no delivery to {country}")
    return 0 if cents >= 5000 else 490

@pytest.mark.parametrize(("cents", "cost"), [(0, 490), (4999, 490), (5000, 0), (9000, 0)])
def test_free_from_fifty_euros(cents, cost):
    assert shipping(cents, "DE") == cost

def test_unknown_country():
    with pytest.raises(ValueError, match="US"):
        shipping(100, "US")

test_unknown_country()
for case in [(0, 490), (4999, 490), (5000, 0)]:
    test_free_from_fifty_euros(*case)
print("all passed")
```

```text
all passed
```

4999 and 5000 are the interesting ones. Most mistakes sit exactly at the border (`>` instead of `>=`).
:::

:::exercise Make it testable
How do you change this function so that you can test it?

```python norun
def greeting():
    hour = datetime.now().hour
    return "Good morning" if hour < 12 else "Good day"
```

**Solution**

```python
from datetime import datetime

def greeting(now: datetime | None = None) -> str:
    now = now or datetime.now()
    return "Good morning" if now.hour < 12 else "Good day"

assert greeting(datetime(2026, 1, 1, 11, 59)) == "Good morning"
assert greeting(datetime(2026, 1, 1, 12, 0)) == "Good day"
print("passed")
```

```text
passed
```

The clock is now a parameter. In normal use nothing changes.
:::

:::remember
- `test_*.py`, `def test_*`, `assert`: that is all you need to start.
- Prepare, do, check. One behaviour for each test.
- `parametrize` for many cases, fixtures for prepared things.
- Hand in clock, network and mail. Mock only what you cannot change.
- First a test for the bug, then the repair.
:::
