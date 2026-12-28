# SQLAlchemy Basics

:::goals
- Define tables as classes
- Create an engine and sessions
- Insert, read, change and delete rows
- Understand what a session does
:::

## Tables as classes

:::eli10 The translator
You speak Python, and the database speaks SQL. SQLAlchemy sits in the middle and translates in both directions. A row of the table becomes an object, and a changed object becomes an `UPDATE`.
:::

```python local
from datetime import datetime
from sqlalchemy import CheckConstraint, String, create_engine, func
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column
from sqlalchemy.schema import CreateTable

class Base(DeclarativeBase):
    pass

class Product(Base):
    __tablename__ = "products"
    __table_args__ = (CheckConstraint("cents >= 0", name="products_cents_check"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(100), unique=True)
    cents: Mapped[int]
    note: Mapped[str | None]                               # may be NULL
    created: Mapped[datetime] = mapped_column(server_default=func.now())

print(str(CreateTable(Product.__table__)).strip())
```

```text
CREATE TABLE products (
	id INTEGER NOT NULL,
	name VARCHAR(100) NOT NULL,
	cents INTEGER NOT NULL,
	note VARCHAR,
	created DATETIME DEFAULT now() NOT NULL,
	PRIMARY KEY (id),
	CONSTRAINT products_cents_check CHECK (cents >= 0),
	UNIQUE (name)
)
```

- `Mapped[str]` becomes `NOT NULL`, and `Mapped[str | None]` allows `NULL`.
- `server_default`: the database fills in the value. `default=` would be filled in by Python.

## Engine and session

| | What it is | How many |
|---|---|---|
| **Engine** | knows the address, owns the pool | one for the app |
| **Session** | a workspace for one unit of work | one for each request |

```python local
from sqlalchemy import create_engine, select
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column

class Base(DeclarativeBase): pass

class Product(Base):
    __tablename__ = "products"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str]
    cents: Mapped[int]

engine = create_engine("sqlite://")
Base.metadata.create_all(engine)           # only for learning; later: Alembic

with Session(engine) as session:
    tea = Product(name="Tea", cents=350)
    session.add(tea)
    session.add(Product(name="Mug", cents=900))
    print("before:", tea.id)
    session.commit()
    print("after:", tea.id)

with Session(engine) as session:
    cheap = session.scalars(select(Product).where(Product.cents < 500)).all()
    print([p.name for p in cheap])

    tea = session.get(Product, 1)          # by primary key, or None
    tea.cents = 400                        # just change the object
    session.commit()

    session.delete(session.get(Product, 2))
    session.commit()
    print([(p.name, p.cents) for p in session.scalars(select(Product))])
```

```text
before: None
after: 1
['Tea']
[('Tea', 400)]
```

## What the session does

:::eli10 The shopping basket
In a supermarket you put things into the basket, take some out again, and pay once at the end. Nothing is yours before you pay. The session is the basket, and `commit` is the cash desk.
:::

```mermaid
stateDiagram-v2
  [*] --> New: Product(...)
  New --> Pending: session.add
  Pending --> Persistent: flush sends the INSERT
  Persistent --> Persistent: commit
  Persistent --> Deleted: session.delete and flush
  Persistent --> Detached: session closed
  Deleted --> [*]
  Detached --> [*]
```

- **flush** sends the SQL, but the transaction is still open. It happens automatically before queries.
- **commit** makes everything final.
- **rollback** takes everything back.
- In one session, each row exists only once as an object (*identity map*).

## Queries

```python local
from sqlalchemy import create_engine, func, or_, select
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column

class Base(DeclarativeBase): pass

class Product(Base):
    __tablename__ = "products"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str]
    kind: Mapped[str]
    cents: Mapped[int]

engine = create_engine("sqlite://")
Base.metadata.create_all(engine)
with Session(engine) as s:
    s.add_all(Product(name=n, kind=k, cents=c) for n, k, c in
              [("Tea", "food", 350), ("Cake", "food", 600), ("Mug", "home", 900), ("Pot", "home", 2500)])
    s.commit()

    q = select(Product).where(Product.kind == "food", Product.cents > 400)
    print([p.name for p in s.scalars(q)])
    q = select(Product.name).where(or_(Product.name.ilike("%u%"), Product.cents.in_([350, 1])))
    print(s.scalars(q.order_by(Product.name).limit(10)).all())
    q = select(Product.kind, func.count(), func.avg(Product.cents)).group_by(Product.kind)
    print([tuple(row) for row in s.execute(q)])
    print(s.scalar(select(func.count()).select_from(Product)))
    print(s.scalar(select(Product).where(Product.name == "Car")))
    print(select(Product.id).where(Product.name == "x' OR 1=1"))
```

```text
['Cake']
['Mug', 'Tea']
[('food', 2, 475.0), ('home', 2, 1700.0)]
4
None
SELECT products.id
FROM products
WHERE products.name = :name_1
```

| Call | Gives |
|---|---|
| `session.scalars(q).all()` | list of objects or single values |
| `session.scalar(q)` | the first value, or `None` |
| `session.execute(q)` | rows with several columns |
| `scalars(q).one()` | exactly one, else an error |
| `session.get(Model, id)` | by primary key |

The last printed line shows it: values are never written into the SQL text but sent separately. Injection is not possible.

## See the SQL

`create_engine(url, echo=True)` prints each statement. Do this regularly. If you do not know what your ORM sends, you will be surprised one day.

## The async version

```python local
import asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

class Base(DeclarativeBase): pass

class Product(Base):
    __tablename__ = "products"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str]

async def main():
    engine = create_async_engine("sqlite+aiosqlite://")
    Session = async_sessionmaker(engine, expire_on_commit=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    async with Session() as session:
        session.add(Product(name="Tea"))              # no await: nothing is sent yet
        await session.commit()
        print((await session.scalars(select(Product))).all()[0].name)
    await engine.dispose()

asyncio.run(main())
```

```text
Tea
```

The same with `await` wherever the database is asked. `expire_on_commit=False` is important: normally all objects are "expired" after a commit, and the next access would load them again. With async, such a hidden access is an error (`MissingGreenlet`).

## Practice

:::question Q1. How many engines and how many sessions does an app have?
**Answer:** One engine for each process and database, and one session for each request or unit of work.
:::

:::question Q2. What is the difference between flush and commit?
**Answer:** `flush` sends the pending statements inside the open transaction. `commit` ends the transaction and makes the changes final and visible to others.
:::

:::question Q3. How do you change a row?
**Answer:** Load the object, set the attribute, commit. The session notices the change and sends an `UPDATE`.
:::

:::question Q4. How does Mapped[str | None] differ from Mapped[str]?
**Answer:** The first allows `NULL`, the second creates the column with `NOT NULL`.
:::

:::question Q5. Why expire_on_commit=False with async sessions?
**Answer:** Otherwise reading an attribute after the commit would load the row again, without an `await`. That fails in async code.
:::

:::exercise Stock report
For each kind: number of products and value of the stock, only kinds with a value over 1,000, the greatest first.

**Solution**

```python local
from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column

class Base(DeclarativeBase): pass

class Product(Base):
    __tablename__ = "products"
    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str]
    cents: Mapped[int]
    stock: Mapped[int]

engine = create_engine("sqlite://")
Base.metadata.create_all(engine)
with Session(engine) as s:
    s.add_all([Product(kind="food", cents=350, stock=10), Product(kind="home", cents=900, stock=1),
               Product(kind="toys", cents=1200, stock=5)])
    s.flush()
    value = func.sum(Product.cents * Product.stock).label("value")
    q = select(Product.kind, func.count().label("n"), value).group_by(Product.kind)
    for row in s.execute(q.having(value > 1000).order_by(value.desc())):
        print(row.kind, row.n, row.value)
```

```text
toys 1 6000
food 1 3500
```

`having` filters groups, `where` filters rows. The database calculates, and only two rows travel to Python.
:::

:::exercise Many changes at once
Raise all prices of "home" by 10 %, without loading the products.

**Solution**

```python local
from sqlalchemy import create_engine, select, update
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column

class Base(DeclarativeBase): pass

class Product(Base):
    __tablename__ = "products"
    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str]
    cents: Mapped[int]

engine = create_engine("sqlite://")
Base.metadata.create_all(engine)
with Session(engine) as s:
    s.add_all([Product(kind="home", cents=900), Product(kind="food", cents=350)])
    s.commit()
    r = s.execute(update(Product).where(Product.kind == "home").values(cents=Product.cents * 11 / 10))
    s.commit()
    print(r.rowcount, s.scalars(select(Product.cents)).all())
```

```text
1 [990, 350]
```

One statement for a million rows, instead of a million objects.
:::

:::remember
- One engine, short sessions.
- `add`, change, `delete`, then `commit`.
- `select(Model).where(…)` with `scalars` for objects and `execute` for rows.
- Let the database filter, count and add up.
- `echo=True` shows what is really sent.
:::
