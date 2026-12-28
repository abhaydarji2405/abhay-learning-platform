# Files, Folders and JSON

:::goals
- Read and write text files safely
- Work with paths and folders through pathlib
- Load and store JSON and CSV
- Handle big files line by line
:::

## Open, use, close

:::eli10 Borrowing a book
You take a book from the shelf, read in it or write in it, and put it back. If you keep it, others cannot use it. `with` is the friend who always puts the book back for you, even if you suddenly have to leave.
:::

```python
with open("notes.txt", "w", encoding="utf-8") as f:
    f.write("first line\n")
    f.write("second line\n")

with open("notes.txt", encoding="utf-8") as f:
    text = f.read()

print(text)
print(f.closed)
```

```text
first line
second line

True
```

`with` closes the file at the end of the block, also when an error happens inside. That matters: some text may be written only when the file is closed.

| Mode | Meaning |
|---|---|
| `"r"` | read (the default); the file must exist |
| `"w"` | write; **deletes** the old content |
| `"a"` | append at the end |
| `"x"` | create; error if the file exists |
| add `"b"` | bytes instead of text, for images and so on |

:::warning Always write encoding="utf-8"
Since Python 3.15, UTF-8 is the default everywhere. Older versions on Windows used another table, which broke letters like é. Write the encoding, and your program behaves the same everywhere.
:::

## Line by line

```python
from pathlib import Path

Path("temps.txt").write_text("12.5\n14\n\nbad\n9.5\n", encoding="utf-8")

values = []
with open("temps.txt", encoding="utf-8") as f:
    for number, line in enumerate(f, start=1):
        line = line.strip()            # remove the line break
        if not line:
            continue
        try:
            values.append(float(line))
        except ValueError:
            print(f"line {number} is not a number: {line!r}")

print(values, sum(values) / len(values))
```

```text
line 4 is not a number: 'bad'
[12.5, 14.0, 9.5] 12.0
```

The loop keeps only one line in memory. It works for a file of 50 GB. `f.read()` would need 50 GB of memory.

## pathlib: paths as objects

```python
from pathlib import Path

folder = Path("data") / "2026"            # / joins, on every system
folder.mkdir(parents=True, exist_ok=True)

report = folder / "report.txt"
report.write_text("hello", encoding="utf-8")

print(report.as_posix(), report.name, report.stem, report.suffix)
print(report.exists(), report.is_file(), report.stat().st_size, "bytes")
print(report.read_text(encoding="utf-8"))

(folder / "photo.jpg").write_bytes(b"\x00\x01")
print(sorted(p.name for p in folder.iterdir()))
print([p.as_posix() for p in Path(".").rglob("*.txt")])
report.unlink()                           # delete the file
print(report.exists())
```

```text
data/2026/report.txt report.txt report .txt
True True 5 bytes
hello
['photo.jpg', 'report.txt']
['data/2026/report.txt']
False
```

Never glue paths together with `+` and `"/"`. `Path` knows the rules of each system.

:::tip Relative to what?
`open("notes.txt")` looks in the folder from which the program was **started**, not in the folder of the script. For a file next to your script, use `Path(__file__).parent / "notes.txt"`.
:::

## JSON: the language of data

:::eli10 A form everybody can read
Two people from different countries send each other a form with boxes: name, age, hobbies. Both know the form, so they do not need the same language. JSON is such a form for programs.
:::

```python
import json

user = {"name": "Zoë", "age": 31, "tags": ["admin"], "active": True, "company": None}

text = json.dumps(user, indent=2, ensure_ascii=False)
print(text)

back = json.loads(text)
print(back == user, type(back["age"]).__name__)
```

```text
{
  "name": "Zoë",
  "age": 31,
  "tags": [
    "admin"
  ],
  "active": true,
  "company": null
}
True int
```

| Python | JSON |
|---|---|
| `dict` | object `{}` |
| `list`, `tuple` | array `[]` |
| `str` | string |
| `int`, `float` | number |
| `True`, `False`, `None` | `true`, `false`, `null` |

`dumps` and `loads` work with **s**trings. `dump` and `load` work with files. Dates, sets and your own objects do not fit into JSON; convert them first:

```python
import json
from datetime import date

event = {"title": "Party", "day": date(2026, 12, 31)}
print(json.dumps(event, default=str))
print(json.dumps(event))
```

```text
{"title": "Party", "day": "2026-12-31"}

TypeError: Object of type date is not JSON serializable
```

## Save safely

If the computer stops while you write, the file is half empty. Write to a second file and rename it at the end. The rename happens in one step:

```python
import json
import os
from pathlib import Path

def save_json(path: Path, data) -> None:
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(data, indent=2), encoding="utf-8")
    os.replace(temporary, path)

def load_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return default

settings = Path("settings.json")
print(load_json(settings, {}))
save_json(settings, {"theme": "dark"})
print(load_json(settings, {}))
```

```text
{}
{'theme': 'dark'}
```

## CSV: tables as text

```python
import csv

rows = [{"name": "Ana", "city": "Rome"}, {"name": "Bo, Jr.", "city": "Oslo"}]
with open("people.csv", "w", newline="", encoding="utf-8") as f:
    writer = csv.DictWriter(f, fieldnames=["name", "city"])
    writer.writeheader()
    writer.writerows(rows)

print(open("people.csv", encoding="utf-8").read())
with open("people.csv", newline="", encoding="utf-8") as f:
    for row in csv.DictReader(f):
        print(row["name"], "-", row["city"])
```

```text
name,city
Ana,Rome
"Bo, Jr.",Oslo

Ana - Rome
Bo, Jr. - Oslo
```

Do not split CSV with `line.split(",")`. The second name contains a comma, and only the `csv` module understands the quotes. All values come back as text; convert numbers yourself.

## Practice

:::question Q1. Why use with to open files?
**Answer:** It closes the file at the end of the block, even after an error. Without it, data may be lost, and the program may run out of open files.
:::

:::question Q2. What does open("log.txt", "w") do to an existing file?
**Answer:** It empties the file at once, before you write anything. Use `"a"` to add at the end.
:::

:::question Q3. How do you count the lines of a very big file?
**Answer:** `sum(1 for _ in f)`. The loop keeps only one line in memory, unlike `len(f.readlines())`.
:::

:::question Q4. json.loads(json.dumps((1, 2))) gives what?
**Answer:** The list `[1, 2]`. JSON has no tuples. In the same way, number keys of a dictionary become text.
:::

:::question Q5. Your script finds its file when started in one folder, but not in another. Why?
**Answer:** The path is relative to the folder in which the program was started. Build it from `Path(__file__).parent`.
:::

:::exercise Word statistics
Write a text to a file, read it back, and print the number of lines, words, and the longest word.

**Solution**

```python
from pathlib import Path

path = Path("poem.txt")
path.write_text("Roses are red\nViolets are blue\nPython is readable\n", encoding="utf-8")

lines = path.read_text(encoding="utf-8").splitlines()
words = [w for line in lines for w in line.split()]
print(len(lines), "lines,", len(words), "words, longest:", max(words, key=len))
```

```text
3 lines, 9 words, longest: readable
```
:::

:::exercise From CSV to JSON
Turn CSV text with the columns `item` and `price` into JSON, in which the price is a number. Skip rows with a wrong price and report them.

**Solution**

```python
import csv
import io
import json

source = "item,price\nTea,3.5\nMug,oops\nCake,4\n"
good = []
for number, row in enumerate(csv.DictReader(io.StringIO(source)), start=2):
    try:
        good.append({"item": row["item"], "price": float(row["price"])})
    except ValueError:
        print(f"line {number} skipped: {row}")
print(json.dumps(good))
```

```text
line 3 skipped: {'item': 'Mug', 'price': 'oops'}
[{"item": "Tea", "price": 3.5}, {"item": "Cake", "price": 4.0}]
```

`io.StringIO` makes a text look like an open file. That is handy for tests. Counting starts at 2, because line 1 is the header.
:::

:::remember
- `with open(path, encoding="utf-8") as f:` is the standard form.
- `"w"` deletes, `"a"` appends.
- Loop over the file for big files.
- `pathlib.Path` for everything with paths.
- `json` for data with structure, `csv` for tables. Never take them apart by hand.
:::
