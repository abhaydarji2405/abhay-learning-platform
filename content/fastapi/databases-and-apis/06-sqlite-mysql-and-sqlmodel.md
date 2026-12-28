# SQLite, MySQL and SQLModel

:::goals
- Use SQLite correctly in a server
- Connect to MySQL and know the differences to PostgreSQL
- Write less code with SQLModel
- Work with a database without an ORM
:::

## SQLite in a server

:::eli10 The notebook on the kitchen table
A notebook on the kitchen table is perfect for one family. Everybody can read it at the same time, but only one person can write. For a whole city you need an office with counters.
:::

SQLite is a library, not a server: your app reads and writes the file itself. That is fast and simple, and enough for many small and medium websites. But three settings are important, because the defaults come from the year 2000:

```python local
import asyncio
from sqlalchemy import event, text
from sqlalchemy.ext.asyncio import create_async_engine

engine = create_async_engine("sqlite+aiosqlite:///shop.db", connect_args={"timeout": 5})

@event.listens_for(engine.sync_engine, "connect")
def settings(connection, _):
    cursor = connection.cursor()
    cursor.execute("PRAGMA journal_mode = WAL")      # read while somebody writes
    cursor.execute("PRAGMA foreign_keys = ON")       # is off by default!
    cursor.execute("PRAGMA synchronous = NORMAL")
    cursor.close()

async def main():
    async with engine.connect() as c:
        for name in ("journal_mode", "foreign_keys"):
            print(name, await c.scalar(text(f"PRAGMA {name}")))
    await engine.dispose()

asyncio.run(main())
```

```text
journal_mode wal
foreign_keys 1
```

The limits:

- One writer at a time. Others wait up to `timeout` and then get "database is locked".
- One computer. The file must not lie on a network drive.
- Types are loose: a text in an `INTEGER` column is accepted, unless the table is `STRICT`.
- `ALTER TABLE` can do little. Alembic helps with `render_as_batch=True`: it copies the table.

Backups: `VACUUM INTO 'backup.db'`, or the tool Litestream for a continuous copy. Do not simply copy the file while the app is writing.

## MySQL and MariaDB

```bash
uv add sqlalchemy aiomysql
```

```python norun
engine = create_async_engine(
    "mysql+aiomysql://app:secret@localhost:3306/shop?charset=utf8mb4",
    pool_recycle=1800,          # MySQL closes idle connections after some hours
    pool_pre_ping=True,
)
```

SQLAlchemy hides most of the differences. You should know these:

| | PostgreSQL | MySQL 8 |
|---|---|---|
| Unicode with emoji | always | choose `utf8mb4`, not `utf8` |
| Text comparison | `a` ≠ `A` | usually `a` = `A` |
| `RETURNING` | yes | no (MariaDB: for INSERT and DELETE) |
| Insert or update | `ON CONFLICT` | `ON DUPLICATE KEY UPDATE` |
| Migration breaks in the middle | everything is taken back | finished steps stay |
| Default isolation | Read Committed | Repeatable Read |
| Cost of a connection | a process | a thread (cheaper) |

Because of the missing `RETURNING`, SQLAlchemy reads the new ID through the driver after an insert. That works automatically for one row.

:::tip Test with the real database
Never test with SQLite if production uses PostgreSQL or MySQL. Types, comparisons and errors differ. Start the same database with Docker for your tests.
:::

## SQLModel: table and schema in one

SQLModel comes from the author of FastAPI. A class is a Pydantic model and a SQLAlchemy table at the same time:

```python local
from typing import Annotated
from fastapi import Depends, FastAPI, HTTPException
from fastapi.testclient import TestClient
from sqlmodel import Field, Session, SQLModel, StaticPool, create_engine, select

class HeroBase(SQLModel):
    name: str = Field(index=True, min_length=1)
    age: int | None = Field(default=None, ge=0)

class Hero(HeroBase, table=True):
    id: int | None = Field(default=None, primary_key=True)
    secret_name: str

class HeroCreate(HeroBase):
    secret_name: str

class HeroPublic(HeroBase):
    id: int

engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
SQLModel.metadata.create_all(engine)

def get_session():
    with Session(engine) as session:
        yield session

SessionDep = Annotated[Session, Depends(get_session)]
app = FastAPI()

@app.post("/heroes", status_code=201)
def create(data: HeroCreate, session: SessionDep) -> HeroPublic:
    hero = Hero.model_validate(data)
    session.add(hero)
    session.commit()
    session.refresh(hero)
    return hero

@app.get("/heroes/{hero_id}")
def read(hero_id: int, session: SessionDep) -> HeroPublic:
    return session.get(Hero, hero_id) or missing()

def missing():
    raise HTTPException(404, "no such hero")

client = TestClient(app)
print(client.post("/heroes", json={"name": "Owl", "secret_name": "Dana", "age": 30}).json())
print(client.post("/heroes", json={"name": "Fox", "age": -1}).status_code)
print(client.get("/heroes/1").json())
```

```text
{'name': 'Owl', 'age': 30, 'id': 1}
422
{'name': 'Owl', 'age': 30, 'id': 1}
```

| | SQLAlchemy + Pydantic | SQLModel |
|---|---|---|
| Amount of code | more classes | fewer fields twice |
| Separation of table and API | clear | mixed; you still need Create and Public classes |
| Special cases | everything possible | you fall back to SQLAlchemy |
| Good for | larger projects | small and medium ones, learning |

:::warning A table class does not check
`Hero(age=-1)` with `table=True` is accepted without an error. Only the classes without `table=True` check. So let requests always go through `HeroCreate`.
:::

## Without an ORM

Some teams prefer to write SQL themselves. With asyncpg directly:

```python norun
import asyncpg

pool = await asyncpg.create_pool(dsn, min_size=2, max_size=10)

async with pool.acquire() as conn, conn.transaction():
    row = await conn.fetchrow(
        "INSERT INTO products (name, cents) VALUES ($1, $2) RETURNING id, name, cents",
        "Tea", 350,
    )
    product = ProductOut.model_validate(dict(row))
```

It is the fastest way and hides nothing. You write each statement, and you need another tool for migrations. A middle way is SQLAlchemy for daily work and `text()` for the few complicated reports:

```python local
from sqlalchemy import create_engine, text

with create_engine("sqlite://").connect() as c:
    q = text("SELECT :name AS name, :cents * 2 AS double")
    print(c.execute(q, {"name": "Tea", "cents": 350}).mappings().one())
```

```text
{'name': 'Tea', 'double': 700}
```

## Several databases in one app

It is possible: one engine for each address, one dependency for each engine. But there is no common transaction. If writing to the second one fails, the first one has already saved. Chapter 12 shows the *outbox*, which solves this.

## Practice

:::question Q1. What does WAL do in SQLite?
**Answer:** Changes go into a second file first. Readers and one writer can work at the same time, instead of blocking each other.
:::

:::question Q2. What must you switch on for foreign keys in SQLite?
**Answer:** `PRAGMA foreign_keys = ON`, for every new connection. Otherwise they are ignored.
:::

:::question Q3. Why utf8mb4 in MySQL?
**Answer:** MySQL's old `utf8` stores three bytes at most for a character. Emoji and some letters need four and cause errors.
:::

:::question Q4. When does SQLModel check the data?
**Answer:** Only in classes without `table=True`. Table classes accept everything.
:::

:::question Q5. Why should tests use the same database as production?
**Answer:** Types, errors, locks and functions differ. A test on another database shows only that it works there.
:::

:::exercise SQLite or PostgreSQL?
(a) A tool on a laptop. (b) A blog with 5,000 visitors a day. (c) A shop with three app servers. (d) An app in a container that is thrown away at each deployment.

**Solution**

(a) SQLite. (b) SQLite is enough: many readers, few writers. (c) PostgreSQL: several servers need a common database. (d) PostgreSQL, or SQLite only on a volume that survives. A file inside the container disappears with it.
:::

:::exercise An upsert for two databases
Write a function that adds a view to a page counter, for SQLite and PostgreSQL.

**Solution**

```python local
from sqlalchemy import create_engine, select
from sqlalchemy.dialects import postgresql, sqlite
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column

class Base(DeclarativeBase): pass

class PageView(Base):
    __tablename__ = "page_views"
    path: Mapped[str] = mapped_column(primary_key=True)
    views: Mapped[int]

def count_view(session, path):
    dialect = {"sqlite": sqlite, "postgresql": postgresql}[session.get_bind().dialect.name]
    q = dialect.insert(PageView).values(path=path, views=1)
    session.execute(q.on_conflict_do_update(index_elements=[PageView.path],
                                            set_={"views": PageView.views + 1}))

engine = create_engine("sqlite://")
Base.metadata.create_all(engine)
with Session(engine) as s:
    for path in ["/", "/tea", "/"]:
        count_view(s, path)
    print(s.execute(select(PageView.path, PageView.views)).all())
```

```text
[('/', 2), ('/tea', 1)]
```

The counting happens inside the database, so no view is lost when two requests come at the same time.
:::

:::remember
- SQLite: WAL on, foreign keys on, one writer, one computer.
- MySQL: `utf8mb4`, `pool_recycle`, no `RETURNING`.
- SQLModel saves typing; table classes do not check.
- Plain SQL is fine, with placeholders and a pool.
- Test with the database that you use in production.
:::
