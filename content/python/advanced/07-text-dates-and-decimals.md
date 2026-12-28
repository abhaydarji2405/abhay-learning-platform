# Text Patterns, Dates and Exact Numbers

:::goals
- Search and replace text with regular expressions
- Work with dates, times and time zones without surprises
- Calculate money with Decimal
- Know t-strings, the safe relative of f-strings
:::

## Regular expressions

:::eli10 A wanted poster
"Wanted: someone tall, with a hat and a red scarf." You do not know the name, but you know the pattern. Everybody who fits is found. A regular expression is a wanted poster for text.
:::

```python
import re

text = "Call 555-1234 or 555-9876, order A-17."
print(re.findall(r"\d{3}-\d{4}", text))
m = re.search(r"order (?P<letter>[A-Z])-(?P<number>\d+)", text)
print(m["letter"], m["number"], m.start())
print(re.sub(r"\d", "#", text))
print(re.split(r"[,;]\s*", "a, b;c;  d"))
```

```text
['555-1234', '555-9876']
A 17 27
Call ###-#### or ###-####, order A-##.
['a', 'b', 'c', 'd']
```

| Pattern | Fits |
|---|---|
| `\d` `\w` `\s` | digit, letter or digit or `_`, white space |
| `.` | any character except a line break |
| `[abc]` `[a-z]` `[^0-9]` | one of these, a range, none of these |
| `*` `+` `?` `{2,4}` | 0 or more, 1 or more, 0 or 1, 2 to 4 times |
| `^` `$` `\b` | start, end, border of a word |
| `( )` `(?P<name> )` | group, named group |
| `a\|b` | a or b |

Always use raw strings: `r"\d"`.

| Function | Looks for |
|---|---|
| `search` | the first hit anywhere |
| `match` | a hit at the start |
| `fullmatch` | the whole text must fit: right for checking input |
| `findall`, `finditer` | all hits |

```python
import re

print(bool(re.match(r"\d+", "42abc")), bool(re.fullmatch(r"\d+", "42abc")))
html = "<b>one</b><b>two</b>"
print(re.findall(r"<b>.*</b>", html))      # greedy: as much as possible
print(re.findall(r"<b>(.*?)</b>", html))   # with ?: as little as possible

DATE = re.compile(r"""
    (?P<year>\d{4}) -      # four digits
    (?P<month>\d{2}) -
    (?P<day>\d{2})
""", re.VERBOSE)
print(DATE.fullmatch("2026-12-28").groupdict())
```

```text
True False
['<b>one</b><b>two</b>']
['one', 'two']
{'year': '2026', 'month': '12', 'day': '28'}
```

:::warning Know when to stop
- `"x" in text`, `startswith` and `split` are clearer for simple things.
- Do not take apart HTML, JSON or CSV with patterns. Use a parser.
- A pattern such as `(a+)+$` can take minutes for a text of 30 letters. Attackers use that (ReDoS). Avoid repeats inside repeats.
- To check an email address, look for an `@` and send a mail. No pattern knows whether the address exists.
:::

## Dates and times

```python
from datetime import date, datetime, timedelta

d = date(2026, 12, 28)
print(d.isoformat(), d.strftime("%d.%m.%Y"), d.strftime("%A"), d.isocalendar().week)
print(d + timedelta(days=7), (date(2027, 1, 1) - d).days)
print(datetime.strptime("28/12/2026 14:30", "%d/%m/%Y %H:%M"))
print(date.fromisoformat("2026-12-28") == d)
```

```text
2026-12-28 28.12.2026 Monday 53
2027-01-04 4
2026-12-28 14:30:00
True
```

`strftime` **f**ormats to text, and `strptime` **p**arses from text.

## Time zones

:::eli10 The phone call to grandma
You call grandma in another country at 9 in the evening. For her it is 4 in the morning. You both live in the same moment, but your clocks show different numbers. A time without a place is only half the truth.
:::

A `datetime` without a zone is called **naive**, and one with a zone **aware**. Python refuses to mix them:

```python local
from datetime import UTC, datetime
from zoneinfo import ZoneInfo

start = datetime(2026, 12, 28, 20, 0, tzinfo=ZoneInfo("Europe/Rome"))
print(start.astimezone(ZoneInfo("Asia/Kolkata")))
print(start.astimezone(UTC).isoformat())
print(start < datetime(2026, 12, 28, 20, 0))
```

```text
2026-12-29 00:30:00+05:30
2026-12-28T19:00:00+00:00

TypeError: can't compare offset-naive and offset-aware datetimes
```

Three rules that prevent nearly all trouble:

1. **Store and calculate in UTC**: `datetime.now(UTC)`. Never `datetime.now()` on a server.
2. Convert to the local zone only when you **show** it.
3. For **future** appointments, store the local time and the zone name (`Europe/Rome`), because governments change the rules.

Days do not always have 24 hours:

```python local
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

rome = ZoneInfo("Europe/Rome")
before = datetime(2026, 3, 28, 12, 0, tzinfo=rome)     # the night before summer time
after = before + timedelta(days=1)
print(after)
print(after.astimezone(UTC) - before.astimezone(UTC))
```

```text
2026-03-29 12:00:00+02:00
23:00:00
```

"The same time tomorrow" was only 23 hours away. Adding to an aware `datetime` moves the clock on the wall. For real hours, calculate in UTC.

## Exact numbers with Decimal

```python
from decimal import ROUND_HALF_UP, Decimal

price = Decimal("19.99")
tax = (price * Decimal("0.21")).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
print(price + tax, tax)
print(Decimal(0.1))
print(Decimal("2.5").quantize(Decimal("1"), ROUND_HALF_UP), round(2.5))
```

```text
24.19 4.20
0.1000000000000000055511151231257827021181583404541015625
3 2
```

- Create it from text or `int`, never from a float.
- Say explicitly how to round, with `quantize`.
- Splitting money needs care, because cents cannot be cut:

```python
def split(cents, people):
    share, rest = divmod(cents, people)
    return [share + (1 if i < rest else 0) for i in range(people)]

print(split(1000, 3), sum(split(1000, 3)))
```

```text
[334, 333, 333] 1000
```

For exact fractions there is `fractions.Fraction(1, 3)`.

## t-strings: templates that can be checked

An f-string is finished text at once. If a value comes from a user, that is dangerous: it could contain HTML or SQL. A **t-string** (since Python 3.14) keeps text and values apart, so that a library can make each value safe:

```python
import html
from string.templatelib import Interpolation

def safe_html(template):
    parts = []
    for part in template:
        if isinstance(part, Interpolation):
            parts.append(html.escape(str(part.value)))
        else:
            parts.append(part)
    return "".join(parts)

name = "<script>alert(1)</script>"
print(f"<p>{name}</p>")
print(safe_html(t"<p>{name}</p>"))
```

```text
<p><script>alert(1)</script></p>
<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>
```

## Practice

:::question Q1. match, search or fullmatch: which one checks that a whole input is a number?
**Answer:** `fullmatch`. `match` only looks at the start and would accept `42abc`.
:::

:::question Q2. What does the question mark do in .*? ?
**Answer:** It makes the repeat lazy: as few characters as possible instead of as many as possible.
:::

:::question Q3. What is a naive datetime?
**Answer:** One without a time zone. It does not say which moment is meant, and it cannot be compared with an aware one.
:::

:::question Q4. In which zone should a server store "created at"?
**Answer:** In UTC, with `datetime.now(UTC)`. It is converted for display.
:::

:::question Q5. Why Decimal("0.1") and not Decimal(0.1)?
**Answer:** The float already contains the error. The text is exact.
:::

:::exercise Read a log line
Take apart `2026-12-28 14:30:05 ERROR [db] connection lost` into time, level, module and message.

**Solution**

```python
import re
from datetime import datetime

LINE = re.compile(r"(?P<time>\S+ \S+) (?P<level>[A-Z]+) \[(?P<module>\w+)\] (?P<message>.*)")

def parse(line):
    m = LINE.fullmatch(line)
    if not m:
        return None
    return m.groupdict() | {"time": datetime.fromisoformat(m["time"])}

r = parse("2026-12-28 14:30:05 ERROR [db] connection lost")
print(r["time"].hour, r["level"], r["module"], r["message"])
print(parse("something else"))
```

```text
14 ERROR db connection lost
None
```
:::

:::exercise Meeting times
A meeting is at 15:00 in London on 15 January 2027. Print the local time in New York, Mumbai and Tokyo.

**Solution**

```python local
from datetime import datetime
from zoneinfo import ZoneInfo

meeting = datetime(2027, 1, 15, 15, 0, tzinfo=ZoneInfo("Europe/London"))
for zone in ["America/New_York", "Asia/Kolkata", "Asia/Tokyo"]:
    print(f"{zone:<18}{meeting.astimezone(ZoneInfo(zone)):%a %H:%M}")
```

```text
America/New_York  Fri 10:00
Asia/Kolkata      Fri 20:30
Asia/Tokyo        Sat 00:00
```

Use zone names, not fixed differences such as "+5:30". The names know summer time.
:::

:::remember
- `fullmatch` for checks, `search` to find, named groups to take apart.
- Aware times in UTC; convert for display only.
- `Decimal` from text, with explicit rounding.
- Use a real parser for HTML, JSON and CSV.
- t-strings keep text and values apart, so that values can be made safe.
:::
