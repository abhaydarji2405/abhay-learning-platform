# Setup and Your First Program

:::goals
- Install Python and the uv tool on your computer
- Run Python in the terminal, in a file and in an editor
- Create a project with its own virtual environment
- Install a package and understand where it goes
:::

## Three ways to use Python

:::eli10 Kitchen, notebook, restaurant
You can try a taste straight from the pan (the interactive prompt), write a recipe down and cook it (a file), or set up a kitchen with its own tools and ingredients (a project). You need all three, at different times.
:::

1. **Interactive prompt**: type one line, see the answer. Good for trying things.
2. **A file** that ends in `.py`: a program you can run again.
3. **A project**: a folder with your files, a list of the packages it needs, and its own copy of them.

## Install

The easiest way in 2026 is **uv**. It is one small tool that installs Python versions, creates projects and downloads packages.

```bash
# macOS and Linux
curl -LsSf https://astral.sh/uv/install.sh | sh

# Windows (PowerShell)
powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"
```

Close the terminal and open a new one. Then:

```bash
uv python install 3.15
uv run python --version
```

```text noout
Python 3.15.2
```

:::note Without uv
You can also install Python from python.org. On Windows, tick "Add python.exe to PATH". The command is then `python` or `py` on Windows and `python3` on macOS and Linux. The rest of this chapter shows both ways.
:::

:::warning Leave the system's Python alone
macOS and many Linux systems have their own Python for their own scripts. Do not install packages into it. Use uv or a virtual environment.
:::

## The interactive prompt

Type `uv run python` (or `python3`). You see three arrows:

```text noout
>>> 2 + 2
4
>>> "ha" * 3
'hahaha'
>>> exit
```

The prompt shows the value of each line, even without `print`. It has colours, a history (arrow up), and several-line editing. Type `help(print)` to read about a function, and `exit` to leave.

## Your first file

Create a folder `first-steps`, and in it a file `hello.py`:

```python norun
name = input("What is your name? ")
print("Hello,", name)
```

Run it from a terminal in that folder:

```bash
uv run hello.py        # or: python3 hello.py
```

```text noout
What is your name? Mia
Hello, Mia
```

`input` shows a question, waits for the user, and gives you the answer as text. It needs a terminal, so it does not run on the website. In the browser examples we write the value directly in the code.

## An editor

Any editor works. **VS Code** with the Python extension from Microsoft is a good free choice, and PyCharm is another. An editor gives you:

- colours and automatic indentation
- a warning under mistakes before you run the program
- a Run button and a debugger, which stops at a line and shows all values

## Projects and virtual environments

:::eli10 Every class has its own box of pencils
Class A needs thick pencils, and class B needs thin ones. If the whole school shares one box, somebody always has the wrong pencil. So each class gets its own box. A virtual environment is such a box: each project has its own packages, and they never get mixed up.
:::

Python can do a lot alone. For the rest there are more than 600,000 free packages on **PyPI**, the Python Package Index. Two projects may need different versions of the same package, so each project gets its own **virtual environment**: a folder named `.venv` with its own packages.

```bash
uv init weather        # creates the folder "weather" with a small project
cd weather
uv add httpx           # downloads a package into .venv
uv run main.py
```

```text noout
weather/
├── .python-version    which Python version to use
├── .venv/             the packages (never edit, never share)
├── main.py            your code
├── pyproject.toml     name, version and wanted packages
└── uv.lock            the exact versions that were installed
```

`uv run` always uses the right environment, so you do not have to think about it.

The same with the tools that come with Python:

```bash
python3 -m venv .venv
source .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install httpx
python main.py
deactivate
```

| | uv | pip and venv |
|---|---|---|
| Create an environment | automatic | `python -m venv .venv`, then activate |
| Add a package | `uv add httpx` | `pip install httpx` |
| Record exact versions | `uv.lock`, automatic | `pip freeze > requirements.txt` |
| Install on another computer | `uv sync` | `pip install -r requirements.txt` |

:::concept What activation really does
`activate` only changes a setting named `PATH`, the list of folders in which the terminal looks for programs. The environment's folder comes first, so `python` now means the project's Python. Nothing is copied or started. That is why each new terminal needs its own activation.
:::

## Where is my package?

```python local
import sys

in_environment = sys.prefix != sys.base_prefix
print("Virtual environment active:", in_environment)
```

```text
Virtual environment active: True
```

The most common beginner problem is `ModuleNotFoundError: No module named 'httpx'`. It nearly always means: the package is in one Python, and you run another one. Print `sys.executable` to see which Python runs your file.

:::warning Do not name your file like a package
A file named `random.py` or `json.py` in your folder hides Python's own module. `import random` then loads your file. Choose another name.
:::

## Practice

:::question Q1. Why does each project get its own virtual environment?
**Answer:** So that projects can use different versions of the same package without conflict, and so that the system's own Python stays untouched.
:::

:::question Q2. What is the difference between pyproject.toml and uv.lock?
**Answer:** `pyproject.toml` says what you want, for example "httpx, version 0.29 or newer". `uv.lock` records exactly what was installed, including the packages that httpx needs. The lock file makes every computer install the same versions.
:::

:::question Q3. Should .venv go into Git?
**Answer:** No. It is large and depends on your computer. Share `pyproject.toml` and `uv.lock`; others recreate the folder with `uv sync`.
:::

:::question Q4. You installed a package but get ModuleNotFoundError. What do you check first?
**Answer:** Which Python runs the file: print `sys.executable`. Usually the package was installed in another environment. With `uv add` and `uv run` in the same folder this cannot happen.
:::

:::question Q5. What does input return when the user types 42?
**Answer:** The text `"42"`, not the number. To calculate with it, convert it: `int(input("Age? "))`.
:::

:::exercise A greeting that knows the year
Write a program that prints a greeting and the current year. Hint: `from datetime import date` and `date.today().year`.

**Solution**

```python
from datetime import date

year = date.today().year
print("Hello! Is it already later than 2025?", year > 2025)
```

```text
Hello! Is it already later than 2025? True
```

`date` comes from the standard library, so nothing has to be installed.
:::

:::exercise Set up a project from zero
Write down the commands to create a project named `quiz`, add the package `rich`, and run the program. A friend then copies your folder without `.venv`. What do they type?

**Solution**

```bash
uv init quiz
cd quiz
uv add rich
uv run main.py

# the friend, inside the copied folder:
uv run main.py
```

`uv run` sees that the environment is missing, builds it from `uv.lock`, and starts the program. With pip, the friend needs three commands: create, activate, install.
:::

:::remember
- Use uv to install Python, create projects and add packages.
- `uv run file.py` runs a file with the right Python and packages.
- One project, one virtual environment. Never commit `.venv`.
- `ModuleNotFoundError` usually means the wrong Python is running.
- `input` always returns text.
:::
