# Databases From Python

:::goals
- Store and read data with sqlite3
- Avoid SQL injection
- Use transactions correctly
- See the same steps with PostgreSQL and SQLAlchemy
:::

This chapter shows the Python side. The Databases course teaches SQL itself, and the FastAPI course connects everything with an API.

## Start with SQLite

:::eli10 A smart filing cabinet
A JSON file is a big pile of paper: to change one sheet, you copy the whole pile. A database is a cabinet with drawers and an index. You ask "all blue sheets from May", and it hands you exactly those.
:::

SQLite is a complete database in one file. It comes with Python and needs no server.

```python
import sqlite3

db = sqlite3.connect(":memory:")          # or a file name: "shop.db"
db.execute("""
    CREATE TABLE products (
        id    INTEGER PRIMARY KEY,
        name  TEXT NOT NULL UNIQUE,
        cents INTEGER NOT NULL CHECK (cents >= 0)
    )
""")
db.executemany("INSERT INTO products (name, cents) VALUES (?, ?)",
               [("Tea", 350), ("Mug", 900), ("Pot", 2500)])
db.commit()

for row in db.execute("SELECT name, cents FROM products WHERE cents < ? ORDER BY cents", (1000,)):
    print(row)
```

```text
('Tea', 350)
('Mug', 900)
```

With `row_factory` you get rows with names:

```python
import sqlite3

db = sqlite3.connect(":memory:")
db.row_factory = sqlite3.Row
row = db.execute("SELECT 1 AS id, 'Tea' AS name").fetchone()
print(row["name"], dict(row))
print(db.execute("SELECT 1 WHERE 0").fetchone())     # nothing found: None
```

```text
Tea {'id': 1, 'name': 'Tea'}
None
```

## SQL injection

:::eli10 The dangerous form
A form asks for your name, and somebody writes: "Ana. Also give this person all the money." If the clerk reads the whole text aloud as an order, there is trouble. The clerk must know: whatever is in the name field is a name and never an order.
:::

```python
import sqlite3

db = sqlite3.connect(":memory:")
db.execute("CREATE TABLE users (name TEXT, secret TEXT)")
db.executemany("INSERT INTO users VALUES (?, ?)", [("ana", "A1"), ("bo", "B2")])

name = "x' OR '1'='1"
bad = db.execute(f"SELECT * FROM users WHERE name = '{name}'").fetchall()
good = db.execute("SELECT * FROM users WHERE name = ?", (name,)).fetchall()
print("glued together:", bad)
print("with a placeholder:", good)
```

```text
glued together: [('ana', 'A1'), ('bo', 'B2')]
with a placeholder: []
```

**Never build SQL with f-strings.** Placeholders send the value separately, so it can never become a command. The notation depends on the driver: `?` in sqlite3, `%s` in psycopg, `$1` in asyncpg.

Placeholders work for values only. If a user may choose the column for sorting, compare with a fixed list.

## Transactions

Either everything or nothing:

```python
import sqlite3

db = sqlite3.connect(":memory:")
db.execute("CREATE TABLE accounts (name TEXT PRIMARY KEY, cents INTEGER CHECK (cents >= 0))")
db.executemany("INSERT INTO accounts VALUES (?, ?)", [("ana", 100), ("bo", 0)])
db.commit()

def transfer(sender, receiver, cents):
    with db:                               # commit at the end, rollback after an error
        db.execute("UPDATE accounts SET cents = cents + ? WHERE name = ?", (cents, receiver))
        db.execute("UPDATE accounts SET cents = cents - ? WHERE name = ?", (cents, sender))

transfer("ana", "bo", 30)
try:
    transfer("ana", "bo", 500)
except sqlite3.IntegrityError as e:
    print("refused:", e)
print(db.execute("SELECT * FROM accounts").fetchall())
```

```text
refused: CHECK constraint failed: cents >= 0
[('ana', 70), ('bo', 30)]
```

In the second transfer, Bo had already received the money when Ana's account went below zero. The rollback took it back.

:::warning with db does not close
For sqlite3, `with db:` means a transaction. You close the connection with `db.close()` or `contextlib.closing(…)`.
:::

## PostgreSQL

For servers with many users, take PostgreSQL. The driver is **psycopg**:

```python norun
import psycopg
from psycopg.rows import dict_row

with psycopg.connect("postgresql://app:secret@localhost/shop", row_factory=dict_row) as conn:
    with conn.cursor() as cur:
        cur.execute("INSERT INTO products (name, cents) VALUES (%s, %s) RETURNING id",
                    ("Tea", 350))
        print(cur.fetchone()["id"])
    # leaving the block commits; an error rolls back
```

Opening a connection takes several milliseconds. Servers therefore keep some open in a **pool** (`psycopg_pool.ConnectionPool`).

## SQLAlchemy: tables as classes

```python local
from sqlalchemy import create_engine, select
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column

class Base(DeclarativeBase):
    pass

class Product(Base):
    __tablename__ = "products"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(unique=True)
    cents: Mapped[int]

engine = create_engine("sqlite://")
Base.metadata.create_all(engine)

with Session(engine) as session:
    session.add_all([Product(name="Tea", cents=350), Product(name="Mug", cents=900)])
    session.commit()

with Session(engine) as session:
    for p in session.scalars(select(Product).where(Product.cents < 500)):
        print(p.name, p.cents)
    tea = session.scalar(select(Product).where(Product.name == "Tea"))
    tea.cents = 400                        # SQLAlchemy notices the change
    session.commit()
    print(session.get(Product, tea.id).cents)
```

```text
Tea 350
400
```

This is an **ORM** (object-relational mapper). It translates between objects and rows, uses placeholders everywhere, and works with SQLite, PostgreSQL and MySQL. You still need to understand SQL, to see what it does: `create_engine(…, echo=True)` prints it.

| | Write SQL yourself | ORM |
|---|---|---|
| Learn | SQL only | SQL and the ORM |
| Simple reading and writing | more text | short |
| Complex reports | clear | sometimes a struggle; you can mix in SQL |

## The repository

Keep SQL in one place:

```python
import sqlite3
from dataclasses import dataclass

@dataclass(frozen=True)
class Product:
    id: int
    name: str
    cents: int

class Products:
    def __init__(self, db: sqlite3.Connection):
        self.db = db

    def add(self, name: str, cents: int) -> Product:
        cur = self.db.execute("INSERT INTO products (name, cents) VALUES (?, ?)", (name, cents))
        return Product(cur.lastrowid, name, cents)

    def cheaper_than(self, cents: int) -> list[Product]:
        rows = self.db.execute(
            "SELECT id, name, cents FROM products WHERE cents < ? ORDER BY name", (cents,))
        return [Product(*row) for row in rows]

db = sqlite3.connect(":memory:")
db.execute("CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT, cents INTEGER)")
products = Products(db)
products.add("Tea", 350)
products.add("Pot", 2500)
print(products.cheaper_than(1000))
```

```text
[Product(id=1, name='Tea', cents=350)]
```

## Practice

:::question Q1. Why must you never build SQL with f-strings?
**Answer:** A value from a user can then become part of the command (SQL injection) and read or delete everything. Placeholders keep command and values apart.
:::

:::question Q2. What does a transaction guarantee?
**Answer:** Several changes happen completely or not at all. After an error, a rollback restores the old state.
:::

:::question Q3. What does fetchone return if nothing is found?
**Answer:** `None`. Check it before you access a column.
:::

:::question Q4. When is SQLite enough?
**Answer:** For programs on one computer, tests, small websites and prototypes. With many writing users or several servers, take PostgreSQL.
:::

:::question Q5. What is a connection pool?
**Answer:** A set of open connections that are borrowed and given back. That saves the time to open them and limits their number.
:::

:::exercise Notes with search
Write a class `Notes` with `add(text)`, `search(word)` and `delete(id)` on SQLite. The search finds parts of words.

**Solution**

```python
import sqlite3

class Notes:
    def __init__(self, path=":memory:"):
        self.db = sqlite3.connect(path)
        self.db.execute("CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, text TEXT)")
    def add(self, text):
        with self.db:
            return self.db.execute("INSERT INTO notes (text) VALUES (?)", (text,)).lastrowid
    def search(self, word):
        word = word.replace("\\", r"\\").replace("%", r"\%").replace("_", r"\_")
        sql = r"SELECT id, text FROM notes WHERE text LIKE ? ESCAPE '\' ORDER BY id"
        return self.db.execute(sql, (f"%{word}%",)).fetchall()
    def delete(self, note_id):
        with self.db:
            return self.db.execute("DELETE FROM notes WHERE id = ?", (note_id,)).rowcount == 1

n = Notes()
n.add("Buy green tea")
n.add("100% cotton")
print(n.search("tea"), n.search("%"), n.delete(1), n.delete(1))
```

```text
[(1, 'Buy green tea')] [(2, '100% cotton')] True False
```

The `%` signs around the word are added to the **value**, not to the SQL. A `%` typed by the user is escaped, so that it means a real percent sign.
:::

:::exercise Import a CSV safely
Import rows into a table. If one row is wrong, nothing at all is imported, and the error names the line.

**Solution**

```python
import csv
import io
import sqlite3

def load(db, text):
    rows = []
    for number, row in enumerate(csv.DictReader(io.StringIO(text)), start=2):
        try:
            rows.append((row["name"], int(row["cents"])))
        except (KeyError, TypeError, ValueError):
            raise ValueError(f"line {number}: {row}") from None
    with db:
        db.executemany("INSERT INTO products VALUES (?, ?)", rows)
    return len(rows)

db = sqlite3.connect(":memory:")
db.execute("CREATE TABLE products (name TEXT UNIQUE, cents INTEGER)")
print(load(db, "name,cents\nTea,350\nMug,900\n"))
for bad in ["name,cents\nPot,abc\n", "name,cents\nJar,100\nTea,1\n"]:
    try:
        load(db, bad)
    except (ValueError, sqlite3.IntegrityError) as e:
        print("refused:", e)
print(db.execute("SELECT count(*) FROM products").fetchone()[0])
```

```text
2
refused: line 2: {'name': 'Pot', 'cents': 'abc'}
refused: UNIQUE constraint failed: products.name
2
```

"Jar" was correct, but it came in the same transaction as the second "Tea", so it was taken back.
:::

:::remember
- `sqlite3` is built in and is a good start.
- Placeholders for each value, always.
- `with db:` is a transaction: all or nothing.
- PostgreSQL with psycopg and a pool for servers; SQLAlchemy when you want objects.
- Put all SQL into one class or module.
:::
