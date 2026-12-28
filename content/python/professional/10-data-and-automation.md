# Data and Automation

:::goals
- Calculate with NumPy arrays
- Load, clean and group tables with pandas
- Automate everyday tasks
- Run jobs at fixed times without surprises
:::

## NumPy: whole tables at once

:::eli10 The stamp
You want to write "paid" on a hundred bills. You can write it a hundred times, or you take a stamp with a hundred places and press once. NumPy is such a stamp for numbers.
:::

```python local
import numpy as np

t = np.array([[12.0, 14.5, 9.0], [20.5, 22.0, 19.5]])   # 2 cities, 3 days
print(t.shape, t.mean(), t.max())
print(t.mean(axis=1))              # for each row
print(t * 9 / 5 + 32)              # every value at once
print(t[t > 15])                   # choose by a condition
print(t[:, 0], t[1, 2])
```

```text
(2, 3) 16.25 22.0
[11.83333333 20.66666667]
[[53.6 58.1 48.2]
 [68.9 71.6 67.1]]
[20.5 22.  19.5]
[12.  20.5] 19.5
```

`axis=0` goes down through the rows, `axis=1` goes along a row. Calculating with arrays of different shape follows rules named **broadcasting**: a single row is applied to each row of a table.

```python local
import numpy as np

points = np.array([[1, 2], [3, 4], [5, 6]])
print(points - points.mean(axis=0))          # move the centre to zero
rng = np.random.default_rng(seed=1)
print(rng.integers(1, 7, size=1000).mean().round(1))
```

```text
[[-2. -2.]
 [ 0.  0.]
 [ 2.  2.]]
3.5
```

## pandas: tables with names

```python local
import io
import pandas as pd

text = """date,city,product,cents
2026-12-01,Rome,Tea,350
2026-12-01,Oslo,Mug,900
2026-12-02,Rome,Mug,900
2026-12-02,Rome,Tea,
2026-12-03,Oslo,Tea,350
"""
df = pd.read_csv(io.StringIO(text), parse_dates=["date"])
print(df.head(3))
print(df["cents"].isna().sum(), "missing value,", len(df), "rows")
```

```text
        date  city product  cents
0 2026-12-01  Rome     Tea  350.0
1 2026-12-01  Oslo     Mug  900.0
2 2026-12-02  Rome     Mug  900.0
1 missing value, 5 rows
```

A **DataFrame** is a table, and each column is a **Series**.

| You want to | Write |
|---|---|
| see the first rows, an overview | `df.head()`, `df.info()`, `df.describe()` |
| choose columns | `df[["city", "cents"]]` |
| choose rows | `df[df["cents"] > 400]` or `df.query("cents > 400")` |
| by label, by position | `df.loc[3, "city"]`, `df.iloc[0]` |
| a new column | `df["euros"] = df["cents"] / 100` |
| sort | `df.sort_values("cents", ascending=False)` |
| missing values | `df.dropna()`, `df.fillna(0)` |
| join tables | `df.merge(cities, on="city", how="left")` |

## Group: split, calculate, put together

```python local
import pandas as pd

df = pd.DataFrame({
    "city": ["Rome", "Oslo", "Rome", "Oslo"],
    "product": ["Tea", "Mug", "Mug", "Tea"],
    "cents": [350, 900, 900, 350],
    "count": [10, 1, 2, 4],
})
df["total"] = df["cents"] * df["count"]
print(df.groupby("city").agg(sales=("total", "sum"), orders=("total", "size")))
print(df.pivot_table(index="product", columns="city", values="total", aggfunc="sum"))
```

```text
      sales  orders
city
Oslo   2300       2
Rome   5300       2
city     Oslo  Rome
product
Mug       900  1800
Tea      1400  3500
```

:::warning Three traps in pandas
- Do not loop over rows with `iterrows`. Calculate with whole columns; that is often a hundred times faster.
- Combine conditions with `&`, `|` and brackets: `df[(df.a > 1) & (df.b < 5)]`. `and` does not work.
- To change values, use `df.loc[condition, "column"] = x`, not `df[condition]["column"] = x`. The second form changes a temporary copy.
:::

:::note pandas or Polars?
**Polars** is a newer library, written in Rust. It is faster, uses all cores and can work with data that is larger than memory. pandas has more examples and works with more other packages. If you know one, you learn the other in a day. For a few hundred rows you need neither: `csv` and a dictionary are enough.
:::

## Automate the boring things

```python
import re
from collections import Counter
from pathlib import Path

inbox = Path("inbox")
inbox.mkdir()
for name in ["invoice_2026-12.pdf", "photo.JPG", "invoice_2026-11.pdf", "notes.txt"]:
    (inbox / name).touch()

RULES = [(r"invoice_(\d{4})-\d{2}\.pdf", r"invoices/\1"), (r".*\.(jpg|png)", "photos")]

def target(name):
    for pattern, folder in RULES:
        if m := re.fullmatch(pattern, name, re.IGNORECASE):
            return m.expand(folder)
    return None

moved = Counter()
for file in sorted(inbox.iterdir()):
    folder = target(file.name)
    if folder:
        goal = inbox / folder
        goal.mkdir(parents=True, exist_ok=True)
        file.rename(goal / file.name)
        moved[folder] += 1

print(dict(moved))
print(sorted(p.relative_to(inbox).as_posix() for p in inbox.rglob("*") if p.is_file()))
```

```text
{'invoices/2026': 2, 'photos': 1}
['invoices/2026/invoice_2026-11.pdf', 'invoices/2026/invoice_2026-12.pdf', 'notes.txt', 'photos/photo.JPG']
```

Useful packages: `openpyxl` (Excel), `pypdf` (PDF), `Pillow` (pictures), `playwright` (browsers), `python-docx` (Word).

## Reports by mail

```python
from email.message import EmailMessage

m = EmailMessage()
m["Subject"] = "Sales of the week"
m["From"], m["To"] = "robot@example.com", "team@example.com"
m.set_content("Total: 1,250.00 EUR")
m.add_attachment("city,total\nRome,53\n", filename="sales.csv", subtype="csv")
print(m["Subject"], [p.get_filename() for p in m.iter_attachments()])
```

```text
Sales of the week ['sales.csv']
```

To send it: `with smtplib.SMTP_SSL(host) as s: s.login(user, password); s.send_message(m)`.

## Jobs at fixed times

Let the operating system start your script, not an endless loop with `sleep`. On Linux, with **cron** (`crontab -e`):

```text noout
# minute hour day month weekday
30 6 * * 1-5  cd /srv/reports && /usr/local/bin/uv run report.py >> report.log 2>&1
```

"At 6:30 from Monday to Friday." Things that go wrong again and again:

- cron has almost no environment variables: write full paths.
- The time zone is that of the server, usually UTC.
- A job may start while the last one is still running: use a lock.
- Nobody notices when a job silently stops: report success to a monitoring service, and get an alarm when the report is missing.

:::tip Make jobs repeatable
If a job runs twice, the result should be the same as after one run. Then you can simply start it again after an error. This is called **idempotent**.
:::

## Practice

:::question Q1. Why is a calculation with whole columns faster than a loop over rows?
**Answer:** The loop runs in compiled code over numbers that lie side by side. With `iterrows`, Python creates objects for each row.
:::

:::question Q2. What does groupby("city").agg(…) do?
**Answer:** It splits the rows by city, calculates a value for each group, and puts the results together in a new table.
:::

:::question Q3. Why should a job be idempotent?
**Answer:** After a crash you can start it again without doing something twice, for example sending an invoice two times.
:::

:::question Q4. The script works in the terminal but not in cron. What is the likely cause?
**Answer:** Another environment: other folder, other `PATH`, missing variables. Use full paths, and write the output to a file so that you can see the error.
:::

:::question Q5. Which axis gives one mean for each row of a NumPy table?
**Answer:** `axis=1`. It goes along the row and leaves one value for each.
:::

:::exercise Clean the data
Names have spaces and different capital letters, and prices are texts such as "3,50". Calculate the total for each product.

**Solution**

```python local
import pandas as pd

df = pd.DataFrame({"product": [" tea", "Tea ", "MUG", "mug"], "price": ["3,50", "3,50", "9,00", "x"]})
df["product"] = df["product"].str.strip().str.capitalize()
df["price"] = pd.to_numeric(df["price"].str.replace(",", "."), errors="coerce")
print("unreadable:", int(df["price"].isna().sum()))
print(df.groupby("product")["price"].sum().to_dict())
```

```text
unreadable: 1
{'Mug': 9.0, 'Tea': 7.0}
```

`errors="coerce"` turns unreadable values into "missing". Always report how many there were.
:::

:::exercise Only one at a time
Write a context manager that creates a lock file and stops if it already exists.

**Solution**

```python
import os
from contextlib import contextmanager
from pathlib import Path

@contextmanager
def only_one(path):
    try:
        handle = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
    except FileExistsError:
        raise SystemExit("another job is still running") from None
    try:
        os.write(handle, str(os.getpid()).encode())
        os.close(handle)
        yield
    finally:
        Path(path).unlink(missing_ok=True)

with only_one("job.lock"):
    print("working")
    try:
        with only_one("job.lock"):
            print("never")
    except SystemExit as e:
        print(e)
print(Path("job.lock").exists())
```

```text
working
another job is still running
False
```

`O_EXCL` creates the file only if it does not exist, in one step. First asking `exists()` and then creating it would leave a gap. After a hard crash the file stays, so real tools also check whether the process with that number is still alive.
:::

:::remember
- NumPy and pandas work with whole columns, not with loops.
- `groupby` + `agg` answers most questions about tables.
- Report missing and unreadable values.
- Let cron or the cloud start jobs, and get an alarm when they do not run.
- Make jobs idempotent and protect them with a lock.
:::
