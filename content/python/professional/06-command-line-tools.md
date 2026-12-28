# Command-Line Tools

:::goals
- Read arguments with argparse
- Return the right exit code and use standard output correctly
- Run other programs safely
- Know Typer and Rich
:::

## Tools for the terminal

:::eli10 The remote control
A machine with buttons on the machine itself can be used only by somebody who stands there. With a remote control, other machines can press the buttons as well. A command-line tool can be used by people, scripts and timers.
:::

```python
import argparse

def build_parser():
    p = argparse.ArgumentParser(prog="resize", description="Make pictures smaller.")
    p.add_argument("files", nargs="+", help="one or more pictures")
    p.add_argument("-w", "--width", type=int, default=800, help="new width (default: %(default)s)")
    p.add_argument("--format", choices=["jpg", "png"], default="jpg")
    p.add_argument("-n", "--dry-run", action="store_true", help="only show what would happen")
    return p

args = build_parser().parse_args(["a.png", "b.png", "--width", "400", "-n"])
print(args.files, args.width, args.format, args.dry_run)
```

```text
['a.png', 'b.png'] 400 jpg True
```

In a real tool, call `parse_args()` without a list. It then reads what the user typed. `--help` and error messages come for free:

```python
import argparse

p = argparse.ArgumentParser(prog="resize")
p.add_argument("--width", type=int)
print(p.format_help())
```

```text
usage: resize [-h] [--width WIDTH]

options:
  -h, --help     show this help message and exit
  --width WIDTH
```

## Subcommands

Like `git add` and `git commit`:

```python
import argparse

def add(args): return f"added {args.text!r}"
def remove(args): return f"removed {args.id}"

p = argparse.ArgumentParser(prog="notes")
sub = p.add_subparsers(required=True, metavar="COMMAND")

a = sub.add_parser("add", help="add a note")
a.add_argument("text")
a.set_defaults(func=add)

r = sub.add_parser("remove", help="remove a note")
r.add_argument("id", type=int)
r.set_defaults(func=remove)

for line in (["add", "buy tea"], ["remove", "3"]):
    args = p.parse_args(line)
    print(args.func(args))
```

```text
added 'buy tea'
removed 3
```

## Good manners

- Results go to **standard output**, messages and errors to **standard error**. Then `tool > file` contains only the result.
- The **exit code** is 0 for success and something else for failure. Scripts depend on it.
- Read from standard input if no file is given, so that `cat x | tool` works.
- Ask before deleting, and offer `--yes` for scripts.

```python
import sys

def main(argv=None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    if not argv:
        print("usage: count FILE", file=sys.stderr)
        return 2
    try:
        with open(argv[0], encoding="utf-8") as f:
            print(sum(1 for _ in f))
    except OSError as e:
        print(f"count: {e}", file=sys.stderr)
        return 1
    return 0

open("poem.txt", "w").write("a\nb\nc\n")
print("exit code", main(["poem.txt"]))
print("exit code", main(["missing.txt"]))
```

```text
3
exit code 0
exit code 1
```

At the end of the file: `if __name__ == "__main__": raise SystemExit(main())`. Because `main` takes a list and returns a number, you can test it easily.

## Run other programs

```python local
import subprocess
import sys

r = subprocess.run([sys.executable, "-c", "print('hello from another program')"],
                   capture_output=True, text=True, check=True, timeout=10)
print(r.stdout.strip(), r.returncode)

try:
    subprocess.run([sys.executable, "-c", "raise SystemExit(3)"], check=True)
except subprocess.CalledProcessError as e:
    print("failed with code", e.returncode)
```

```text
hello from another program 0
failed with code 3
```

:::warning Never shell=True with foreign text
`subprocess.run(f"rm {name}", shell=True)` with the name `x; rm -rf ~` deletes your home folder. Pass a **list**: each entry is then exactly one argument, and nobody interprets it.
:::

`check=True` turns failure into an exception. Without it, an error goes unnoticed.

## Files and folders

```python
import shutil
from pathlib import Path

for name in ["a.txt", "b.log", "sub/c.log"]:
    p = Path("work") / name
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text("x" * 10)

logs = sorted(Path("work").rglob("*.log"))
print([p.as_posix() for p in logs], sum(p.stat().st_size for p in logs))
shutil.copytree("work", "backup", dirs_exist_ok=True)
shutil.rmtree("work")
print(Path("work").exists(), (Path("backup") / "a.txt").exists())
```

```text
['work/b.log', 'work/sub/c.log'] 20
False True
```

## Typer: arguments from type hints

```python norun
import typer

app = typer.Typer()

@app.command()
def resize(files: list[str], width: int = 800, dry_run: bool = False) -> None:
    """Make pictures smaller."""
    for f in files:
        typer.echo(f"{f} -> {width}px" + (" (test)" if dry_run else ""))

if __name__ == "__main__":
    app()
```

Typer reads the hints and builds `--width`, `--dry-run / --no-dry-run`, checks and help. It comes from the author of FastAPI and has the same idea. **Rich** adds colours, tables and progress bars:

```python norun
from rich.progress import track

for file in track(files, description="Resizing"):
    resize(file)
```

For small scripts without packages, argparse is enough.

## A script with its own packages

With uv, a single file can say what it needs:

```python norun
# /// script
# requires-python = ">=3.13"
# dependencies = ["httpx"]
# ///
import httpx

print(httpx.get("https://example.com").status_code)
```

`uv run script.py` creates a matching environment and starts it. That is perfect for small tools that you give to colleagues.

## Practice

:::question Q1. What does exit code 0 mean?
**Answer:** Success. Every other number means a failure. Shell scripts and CI systems decide by it whether they go on.
:::

:::question Q2. Why do error messages go to standard error?
**Answer:** So that they do not mix with the result when the output is written to a file or passed to another program.
:::

:::question Q3. Why a list and not a text for subprocess.run?
**Answer:** With a list, no shell interprets the arguments. Spaces and characters such as `;` in a file name do no harm.
:::

:::question Q4. What does action="store_true" do?
**Answer:** The option takes no value. If it is there, the result is `True`, otherwise `False`.
:::

:::question Q5. What does a dry run do?
**Answer:** It shows what the program would do and changes nothing. That is a good habit for each tool that deletes or renames.
:::

:::exercise Rename files
Write a function that renames all `.jpeg` files in a folder to `.jpg`. With `dry_run`, it only reports. Existing files are never overwritten.

**Solution**

```python
from pathlib import Path

def rename_all(folder, dry_run=False):
    messages = []
    for old in sorted(Path(folder).glob("*.jpeg")):
        new = old.with_suffix(".jpg")
        if new.exists():
            messages.append(f"skipped {old.name}: {new.name} exists")
            continue
        messages.append(f"{old.name} -> {new.name}")
        if not dry_run:
            old.rename(new)
    return messages

Path("pics").mkdir()
for n in ["a.jpeg", "b.jpeg", "b.jpg"]:
    (Path("pics") / n).touch()
print(rename_all("pics", dry_run=True))
rename_all("pics")
print(sorted(p.name for p in Path("pics").iterdir()))
```

```text
['a.jpeg -> a.jpg', 'skipped b.jpeg: b.jpg exists']
['a.jpg', 'b.jpeg', 'b.jpg']
```
:::

:::exercise A word counter like wc
`main(argv, stdin)` counts lines and words of files or, without files, of the standard input.

**Solution**

```python
import argparse
import io
import sys

def count(stream):
    lines = words = 0
    for line in stream:
        lines += 1
        words += len(line.split())
    return lines, words

def main(argv=None, stdin=sys.stdin):
    p = argparse.ArgumentParser(prog="wc")
    p.add_argument("files", nargs="*")
    args = p.parse_args(argv)
    if not args.files:
        print(*count(stdin))
        return 0
    for name in args.files:
        with open(name, encoding="utf-8") as f:
            print(*count(f), name)
    return 0

open("t.txt", "w").write("one two\nthree\n")
main(["t.txt"])
main([], stdin=io.StringIO("from the pipe\n"))
```

```text
2 3 t.txt
1 3
```

Handing in `stdin` makes the function testable, as always.
:::

:::remember
- `argparse` for arguments, with help for free.
- `main(argv) -> int` and `raise SystemExit(main())`.
- Results to stdout, messages to stderr, 0 means success.
- `subprocess.run([...], check=True, timeout=…)`, never a shell with foreign text.
- Offer a dry run before you change files.
:::
