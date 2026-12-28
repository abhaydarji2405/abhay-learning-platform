# A Complete Project

:::goals
- Build a program from the idea to a published tool
- Connect storage, rules, a web client and a command line
- Test each layer
- Know what to learn next
:::

## The plan

:::eli10 Layers of a cake
A good cake has layers. If you want another cream, you do not have to bake the bottom again. In a good program, too, you can exchange one layer without touching the others.
:::

The tool **linkcheck** stores web addresses, checks whether they work, and shows the changes.

```mermaid
flowchart TD
  C["cli.py: reads arguments, prints"] --> S["service.py: the rules"]
  S --> R["storage.py: SQLite"]
  S --> H["checker.py: HTTP"]
  T["tests with fakes"] -.-> S
```

The rules in the middle know neither SQL nor HTTP nor the terminal.

## The model and the rules

```python
from dataclasses import dataclass, field
from enum import StrEnum
from typing import Protocol

class State(StrEnum):
    UNKNOWN = "unknown"
    OK = "ok"
    BROKEN = "broken"

@dataclass(frozen=True)
class Link:
    url: str
    state: State = State.UNKNOWN

class Storage(Protocol):
    def all(self) -> list[Link]: ...
    def save(self, link: Link) -> None: ...

class Checker(Protocol):
    def works(self, url: str) -> bool: ...

@dataclass(frozen=True)
class Change:
    url: str
    before: State
    after: State

def add_link(storage: Storage, url: str) -> Link:
    if not url.startswith(("http://", "https://")):
        raise ValueError(f"not a web address: {url!r}")
    link = Link(url)
    storage.save(link)
    return link

def check_all(storage: Storage, checker: Checker) -> list[Change]:
    changes = []
    for link in storage.all():
        after = State.OK if checker.works(link.url) else State.BROKEN
        if after != link.state:
            changes.append(Change(link.url, link.state, after))
            storage.save(Link(link.url, after))
    return changes

# ---- test with fakes ----
@dataclass
class MemoryStorage:
    links: dict[str, Link] = field(default_factory=dict)
    def all(self): return list(self.links.values())
    def save(self, link): self.links[link.url] = link

@dataclass
class FakeChecker:
    broken: set[str] = field(default_factory=set)
    def works(self, url): return url not in self.broken

storage, checker = MemoryStorage(), FakeChecker()
add_link(storage, "https://a.example")
add_link(storage, "https://b.example")
assert len(check_all(storage, checker)) == 2        # unknown -> ok
assert check_all(storage, checker) == []            # nothing new
checker.broken.add("https://b.example")
print(check_all(storage, checker))
```

```text
[Change(url='https://b.example', before=<State.OK: 'ok'>, after=<State.BROKEN: 'broken'>)]
```

All rules are tested, and there is no database and no network yet.

## Storage

```python
import sqlite3
from contextlib import closing

class SqliteStorage:
    def __init__(self, path):
        self.db = sqlite3.connect(path)
        self.db.execute("CREATE TABLE IF NOT EXISTS links (url TEXT PRIMARY KEY, state TEXT NOT NULL)")

    def all(self):
        return self.db.execute("SELECT url, state FROM links ORDER BY url").fetchall()

    def save(self, url, state):
        with self.db:
            self.db.execute(
                "INSERT INTO links VALUES (?, ?) "
                "ON CONFLICT (url) DO UPDATE SET state = excluded.state", (url, state))

    def close(self):
        self.db.close()

with closing(SqliteStorage("links.db")) as s:
    s.save("https://a.example", "unknown")
    s.save("https://a.example", "ok")
with closing(SqliteStorage("links.db")) as s:       # still there after a restart
    print(s.all())
```

```text
[('https://a.example', 'ok')]
```

(In the real project, this class takes and returns `Link` objects.) `ON CONFLICT … DO UPDATE` adds or changes in one step.

## The checker

```python local
import httpx

class HttpChecker:
    def __init__(self, transport=None):
        self.http = httpx.Client(timeout=5, follow_redirects=True, transport=transport,
                                 headers={"User-Agent": "linkcheck/1.0"})

    def works(self, url: str) -> bool:
        try:
            r = self.http.head(url)
            if r.status_code == 405:                # some servers do not know HEAD
                r = self.http.get(url)
            return r.is_success
        except httpx.TransportError:
            return False

def server(request):
    match request.url.host, request.method:
        case "ok.example", _: return httpx.Response(200)
        case "nohead.example", "HEAD": return httpx.Response(405)
        case "nohead.example", _: return httpx.Response(200)
        case "down.example", _: raise httpx.ConnectError("no connection")
        case _: return httpx.Response(404)

c = HttpChecker(httpx.MockTransport(server))
for host in ["ok", "nohead", "down", "gone"]:
    print(host, c.works(f"https://{host}.example"))
```

```text
ok True
nohead True
down False
gone False
```

## The command line

```python norun
# src/linkcheck/cli.py
import argparse
import sys
from pathlib import Path

from .checker import HttpChecker
from .service import State, add_link, check_all
from .storage import SqliteStorage

def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="linkcheck")
    p.add_argument("--db", type=Path, default=Path.home() / ".linkcheck.db")
    sub = p.add_subparsers(dest="command", required=True)
    sub.add_parser("add").add_argument("url")
    sub.add_parser("check")
    args = p.parse_args(argv)

    storage = SqliteStorage(args.db)
    if args.command == "add":
        try:
            add_link(storage, args.url)
        except ValueError as e:
            print(e, file=sys.stderr)
            return 2
        return 0

    changes = check_all(storage, HttpChecker())
    for c in changes:
        print(f"{c.url}: {c.before} -> {c.after}")
    return 1 if any(c.after is State.BROKEN for c in changes) else 0
```

This is the only place that creates the real parts and connects them. The exit code 1 lets a script or a cron job react to broken links.

## Finish it

```bash
uv run ruff format . && uv run ruff check . && uv run mypy src && uv run pytest
uv build
uv tool install dist/linkcheck-1.0.0-py3-none-any.whl
linkcheck add https://example.com
linkcheck check
```

Then a README with three things: what it does, how to install it, and one example.

## What next?

| You want to | Continue with |
|---|---|
| build web APIs | the FastAPI course |
| understand databases | the Databases course |
| design APIs and tables well | the API and Database Standards course |
| put it on a server | the EC2 course |
| work with data | pandas, Polars, scikit-learn |
| understand Python better | read the source of small libraries you use |

And above all: build something that **you** need. You learn most from a project that somebody really uses.

## Practice

:::question Q1. Why does service.py not import sqlite3 or httpx?
**Answer:** The rules should not depend on technology. So they can be tested without a database and a network, and storage or checker can be exchanged.
:::

:::question Q2. Where are the real objects created?
**Answer:** In one place, the `main` of the command line. It connects the parts.
:::

:::question Q3. Why does check_all return changes instead of printing them?
**Answer:** The caller decides: print, send by mail, or give back as JSON. And a test can compare the list.
:::

:::question Q4. Why is there a protocol for Storage?
**Answer:** It writes down which methods the rules need. The type checker then sees whether `SqliteStorage` and the fake offer them.
:::

:::question Q5. What does exit code 1 mean in this tool?
**Answer:** A link has newly broken. Scripts can react to it, for example by sending a message.
:::

:::exercise Check at the same time
100 links with 5 seconds each is too slow. Write `check_many(checker, urls, workers)`, which returns a dictionary.

**Solution**

```python local
import time
from concurrent.futures import ThreadPoolExecutor

def check_many(checker, urls, workers=10):
    urls = list(urls)
    with ThreadPoolExecutor(workers) as pool:
        return dict(zip(urls, pool.map(checker, urls), strict=True))

def slow_checker(url):
    time.sleep(0.05)
    return "bad" not in url

start = time.perf_counter()
result = check_many(slow_checker, [f"u{i}" for i in range(20)] + ["bad"])
print(result["bad"], result["u3"], "under half a second:", time.perf_counter() - start < 0.5)
```

```text
False True under half a second: True
```

Only the network part runs in threads. Writing to SQLite stays in the main thread, since a connection belongs to one thread.
:::

:::exercise Do not cry wolf
A link should only count as broken after three failures in a row. Where do you put the rule, and how does it look?

**Solution**

In the service, because it is a rule. The storage gets a new column `failures`.

```python
from dataclasses import dataclass, replace

@dataclass(frozen=True)
class Link:
    url: str
    state: str = "ok"
    failures: int = 0

def after_check(link, works, limit=3):
    if works:
        return replace(link, state="ok", failures=0)
    failures = link.failures + 1
    return replace(link, failures=failures, state="broken" if failures >= limit else link.state)

link = Link("https://a.example")
for works in [False, False, True, False, False, False]:
    link = after_check(link, works)
    print(link.failures, link.state, end=" | ")
```

```text
1 ok | 2 ok | 0 ok | 1 ok | 2 ok | 3 broken |
```

A pure function: old state in, new state out. Every case can be tested in one line.
:::

:::remember
- Rules in the middle, technology at the edge.
- One place creates and connects the parts.
- Fakes make tests fast and exact.
- A finished project has checks, tests, a README and a version.
- Build something that you need yourself.
:::
