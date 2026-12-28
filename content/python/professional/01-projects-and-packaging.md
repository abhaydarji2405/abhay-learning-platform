# Projects and Packaging

:::goals
- Lay out a project the way professionals do
- Read and write pyproject.toml
- Handle dependencies and lock files with uv
- Build a package and publish it
:::

## A tidy house

:::eli10 Everything in its place
In a tidy kitchen you find the spoons without asking, even in a house you have never visited: top drawer. If all projects are laid out in the same way, every developer finds everything at once.
:::

```text noout
weather/
├── pyproject.toml         name, version, dependencies, settings of tools
├── uv.lock                exact versions
├── README.md              what is it, how do I start it
├── .gitignore             .venv, __pycache__, .env
├── src/
│   └── weather/
│       ├── __init__.py
│       ├── __main__.py    for "python -m weather"
│       ├── api.py
│       └── cli.py
└── tests/
    └── test_api.py
```

Create it with `uv init --package weather`.

:::concept Why the src folder?
Without it, `import weather` in a test takes the folder next to it, even if the package is broken or a file is missing in it. With `src`, tests use the **installed** package, exactly like your users.
:::

## pyproject.toml

One file for everything:

```toml
[project]
name = "weather"
version = "1.2.0"
description = "Weather for the command line"
readme = "README.md"
requires-python = ">=3.13"
dependencies = ["httpx>=0.28,<1"]

[project.optional-dependencies]
charts = ["matplotlib>=3.10"]        # pip install weather[charts]

[project.scripts]
weather = "weather.cli:main"         # creates the command "weather"

[dependency-groups]
dev = ["pytest>=9", "ruff", "mypy"]  # only for developers

[build-system]
requires = ["uv_build>=0.9,<1"]
build-backend = "uv_build"

[tool.ruff]
line-length = 100

[tool.pytest.ini_options]
testpaths = ["tests"]
```

```python
import tomllib

text = """
[project]
name = "weather"
dependencies = ["httpx>=0.28,<1"]
"""
data = tomllib.loads(text)
print(data["project"]["name"], data["project"]["dependencies"])
```

```text
weather ['httpx>=0.28,<1']
```

## Version numbers

**Semantic versioning**: `MAJOR.MINOR.PATCH`

| Part | Increased when | Example |
|---|---|---|
| MAJOR | something old no longer works | 1.4.2 → 2.0.0 |
| MINOR | something new, all old things still work | 1.4.2 → 1.5.0 |
| PATCH | only a repair | 1.4.2 → 1.4.3 |

`httpx>=0.28,<1` means: from 0.28 on, but not 1.0. `~=1.4` means at least 1.4 and below 2.

- An **application** (a server, a tool) uses the lock file, so that every installation is the same.
- A **library** gives wide ranges, so that it fits together with others.

## Dependencies with uv

```bash
uv add httpx                 # add
uv add --dev pytest          # only for development
uv remove httpx
uv lock --upgrade-package httpx
uv sync --locked             # install exactly what is in the lock file (CI, server)
uv tree                      # who needs whom?
uv run pytest
uvx ruff check               # run a tool without installing it into the project
```

:::warning Each package is code from a stranger
Packages run with your rights. Check the spelling (`requests`, not `request`), look at the project page, prefer well-known ones, and commit the lock file: it contains checksums. `uvx pip-audit` looks for known security holes.
:::

## Data files in the package

```python norun
from importlib.resources import files

text = files("weather").joinpath("cities.json").read_text(encoding="utf-8")
```

This works even when the package is inside a zip file. A path relative to the current folder does not.

## Settings and secrets

Settings that differ between computers come from **environment variables**, not from the code:

```python
import os
from dataclasses import dataclass

@dataclass(frozen=True)
class Settings:
    database_url: str
    debug: bool = False

    @classmethod
    def from_env(cls, env=os.environ):
        try:
            url = env["DATABASE_URL"]
        except KeyError:
            raise SystemExit("DATABASE_URL is not set") from None
        return cls(url, env.get("DEBUG", "").lower() in ("1", "true", "yes"))

print(Settings.from_env({"DATABASE_URL": "sqlite:///app.db", "DEBUG": "true"}))
```

```text
Settings(database_url='sqlite:///app.db', debug=True)
```

A file `.env` is comfortable on your own computer (`uv run --env-file .env main.py`). It never goes into Git.

## Build and publish

```bash
uv build             # creates dist/weather-1.2.0-py3-none-any.whl and .tar.gz
uv publish           # uploads to PyPI, visible to everybody
```

The `.whl` file (wheel) is a zip file with your package. Try TestPyPI first. A version number can never be used twice, not even after deleting it. Let your CI publish with *trusted publishing*, and you need no password at all.

## Practice

:::question Q1. What is the difference between pyproject.toml and uv.lock?
**Answer:** The first says which versions are acceptable, and people write it. The second records the exact versions with checksums, and the tool writes it.
:::

:::question Q2. Why is the code in src/?
**Answer:** So that tests use the installed package and not by accident the folder next to them. Missing files are noticed before your users notice them.
:::

:::question Q3. You rename a public function. Which part of the version changes?
**Answer:** MAJOR, because code of your users breaks. Better: keep the old name for a while with a warning, and remove it in the next major version.
:::

:::question Q4. Where does a database password belong?
**Answer:** In an environment variable or a secret store. Never in the code or in Git.
:::

:::question Q5. Dependency or dev dependency: pytest and httpx?
**Answer:** pytest is a dev dependency, because only developers need it. httpx is a normal one if the program uses it while running.
:::

:::exercise Write the file
Write a `pyproject.toml` for a tool named `notes`, which needs Python 3.13, uses `rich`, and is started with the command `notes` (function `run` in `notes/app.py`).

**Solution**

```toml
[project]
name = "notes"
version = "0.1.0"
requires-python = ">=3.13"
dependencies = ["rich>=14"]

[project.scripts]
notes = "notes.app:run"

[build-system]
requires = ["uv_build>=0.9,<1"]
build-backend = "uv_build"
```

Without a build system, the command would not be installed.
:::

:::exercise Compare versions
Why is `"1.10.0" < "1.9.0"` true for text? Write `newer(a, b)`.

**Solution**

```python
def parts(version):
    return tuple(int(p) for p in version.split("."))

def newer(a, b):
    return parts(a) > parts(b)

print("1.10.0" < "1.9.0", newer("1.10.0", "1.9.0"))
```

```text
True True
```

Text is compared letter by letter, and "1" comes before "9". For real version numbers with parts like `rc1`, use the package `packaging`.
:::

:::remember
- `src/`, `tests/`, `pyproject.toml`, lock file: the same in every project.
- Applications lock exactly, libraries allow ranges.
- MAJOR breaks, MINOR adds, PATCH repairs.
- Settings and secrets come from the environment.
- Look before you install: packages are foreign code.
:::
