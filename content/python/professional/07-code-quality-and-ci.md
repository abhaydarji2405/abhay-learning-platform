# Code Quality and CI

:::goals
- Let tools format and check your code
- Set up ruff, mypy and pre-commit hooks
- Run every check automatically with GitHub Actions
- Review code in a kind and useful way
:::

## Machines for boring work

:::eli10 The dishwasher
You could discuss every evening who washes the dishes and how. Or you buy a dishwasher. Tools that format and check code are dishwashers: nobody has to argue about spaces any more, and people have time for the important questions.
:::

| Tool | Does |
|---|---|
| `ruff format` | brings all code into the same form |
| `ruff check` | finds mistakes and bad habits, repairs many of them |
| `mypy` or `pyright` | checks the types |
| `pytest` | runs the tests |
| `pip-audit` | looks for packages with known security holes |

```bash
uv add --dev ruff mypy pytest
uv run ruff format .
uv run ruff check --fix .
uv run mypy src
```

## What ruff finds

```python norun
import os                          # F401: imported but never used

def load(path, cache={}):          # B006: mutable default argument
    try:
        data = open(path).read()   # SIM115: use a context manager
    except:                        # E722: bare except
        pass
    if data == None:               # E711: compare with "is None"
        return
```

The settings live in `pyproject.toml`:

```toml
[tool.ruff]
line-length = 100
target-version = "py313"

[tool.ruff.lint]
select = ["E", "F", "I", "B", "UP", "SIM", "S", "ASYNC"]
ignore = ["E501"]

[tool.ruff.lint.per-file-ignores]
"tests/*" = ["S101"]       # assert is fine in tests

[tool.mypy]
strict = true
```

`F` finds real mistakes, `I` sorts imports, `B` finds traps, `UP` modernises, `S` looks at security, `ASYNC` finds blocking calls in async code. Start with a few groups and add more.

## Style in one minute

The style guide of Python is called **PEP 8**. The formatter does most of it. These parts are up to you:

- Names: `snake_case` for functions and variables, `CamelCase` for classes, `UPPER_CASE` for constants.
- Say what it is: `days_until_due` instead of `d`.
- Short functions. Return early instead of deep nesting.
- Comments explain why. Docstrings explain how to use something.

```python
def fee(member, days_late):
    if member["free"]:
        return 0
    if days_late <= 0:
        return 0
    return min(days_late * 20, 1000)      # the city council limits fees to 10 euros

print(fee({"free": False}, 3), fee({"free": False}, 99))
```

```text
60 1000
```

## Before each commit

**pre-commit** runs checks each time you commit. `.pre-commit-config.yaml`:

```yaml
repos:
  - repo: https://github.com/astral-sh/ruff-pre-commit
    rev: v0.17.8
    hooks:
      - id: ruff-check
        args: [--fix]
      - id: ruff-format
```

```bash
uvx pre-commit install
```

## Continuous integration

:::eli10 The guard at the gate
You can promise to check everything. But on a Friday evening you forget it. A guard at the gate never forgets. Nobody gets in without a check, not even the boss.
:::

**CI** runs all checks on a clean computer for every change:

```mermaid
flowchart LR
  A["push or pull request"] --> B["fresh computer"]
  B --> C["install from the lock file"]
  C --> D["format, lint, types"]
  D --> E["tests on several Python versions"]
  E --> F{"all green?"}
  F -- yes --> G["may be merged"]
  F -- no --> H["repair first"]
```

`.github/workflows/ci.yml`:

```yaml
name: CI
on:
  push:
    branches: [main]
  pull_request:

permissions:
  contents: read

jobs:
  test:
    runs-on: ubuntu-latest
    strategy:
      matrix:
        python: ["3.13", "3.14", "3.15"]
    steps:
      - uses: actions/checkout@v6
      - uses: astral-sh/setup-uv@v7
        with:
          python-version: ${{ matrix.python }}
          enable-cache: true
      - run: uv sync --locked
      - run: uv run ruff format --check .
      - run: uv run ruff check .
      - run: uv run mypy src
      - run: uv run pytest
```

In the settings of the repository, require this check before merging. Keep the whole run under five minutes, or people start to work around it.

:::tip Versions of actions
`@v6` can change its contents. For important projects, write the full commit hash instead, and let Dependabot or Renovate update it.
:::

## Reviewing code

A review is not an exam. It spreads knowledge and finds mistakes before users do.

- Small changes. 200 lines get a good review, 2,000 lines get a "looks good".
- First the big questions: does it solve the problem? What happens with an error?
- Ask instead of ordering: "What happens if the list is empty?"
- Say what is important and what is only taste.
- Everything that a tool could say, a tool should say.

## Practice

:::question Q1. What is the difference between a formatter and a linter?
**Answer:** A formatter changes only the look: spaces, line breaks, quotes. A linter looks for likely mistakes and bad habits in the content.
:::

:::question Q2. Why run checks in CI if everybody has them locally?
**Answer:** People forget, and computers differ. CI has a clean environment and is the same for all.
:::

:::question Q3. Why test with several Python versions?
**Answer:** Your users have different ones. Something new, such as `type X = …`, would be a syntax error in an old version.
:::

:::question Q4. What does uv sync --locked do?
**Answer:** It installs exactly the versions of the lock file, and fails if the lock file does not fit to `pyproject.toml`.
:::

:::question Q5. What makes a pull request easy to review?
**Answer:** It is small, does one thing, explains why, and contains tests.
:::

:::exercise Clean up
```python norun
def f(l):
    r = []
    for i in range(len(l)):
        if l[i] != None:
            if l[i] > 0:
                r.append(l[i] * 2)
    return r
```

**Solution**

```python
from collections.abc import Iterable

def double_positives(numbers: Iterable[int | None]) -> list[int]:
    """Double all positive numbers and skip missing values."""
    return [n * 2 for n in numbers if n is not None and n > 0]

print(double_positives([1, None, -2, 3]))
```

```text
[2, 6]
```

A good name, types, `is not None`, and no work with positions.
:::

:::exercise Plan a CI
A team has no checks. In what order do you introduce tests, formatter, linter and strict types in a project of 50,000 lines?

**Solution**

1. CI with the existing tests, even if there are few. From now on, nothing gets worse. 2. The formatter, in one separate commit, without other changes. 3. The linter with the group `F` only (real mistakes), then more groups, one after the other. 4. Types for new files first, with strict mode switched on folder by folder.

Everything at once would be a change that nobody can review.
:::

:::remember
- `ruff format`, `ruff check`, `mypy`, `pytest`: four commands, all in CI.
- Tools decide about form. People talk about meaning.
- CI has a clean computer and never forgets.
- Improve old projects in small steps.
- Small pull requests get good reviews.
:::
