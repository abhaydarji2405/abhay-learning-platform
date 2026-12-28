# CRUD With PostgreSQL

:::goals
- Connect FastAPI with a database, from settings to route
- Write create, read, update and delete
- Turn database errors into the right status codes
- Commit at the right moment
:::

## All the parts

:::eli10 CRUD
With almost everything you own, you can do four things: get it, look at it, change it, give it away. Programmers call this CRUD: create, read, update, delete.
:::

```mermaid
flowchart LR
  E["DATABASE_URL"] --> C["config.py"]
  C --> D["database.py: engine and Session"]
  D --> S["Depends: one session for each request"]
  S --> R["router.py"]
  R --> V["service.py"]
  V --> T["PostgreSQL"]
```

`app/database.py` for PostgreSQL:

```python norun
from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import Depends
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from .config import get_settings

engine = create_async_engine(
    str(get_settings().database_url),      # postgresql+asyncpg://…
    pool_size=5,                           # connections that stay open
    max_overflow=5,                        # extra ones for peaks
    pool_pre_ping=True,                    # check before use
)
SessionFactory = async_sessionmaker(engine, expire_on_commit=False)

async def get_session() -> AsyncIterator[AsyncSession]:
    async with SessionFactory() as session:
        yield session                      # an open transaction is rolled back at the end

Session = Annotated[AsyncSession, Depends(get_session)]
```

## The complete example

It runs with SQLite here. For PostgreSQL, only the URL is different.

```python local
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.testclient import TestClient
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column
from sqlalchemy.pool import StaticPool

# ---- models.py ----
class Base(DeclarativeBase): pass

class Product(Base):
    __tablename__ = "products"
    id: Mapped[int] = mapped_column(primary_key=True)
    sku: Mapped[str] = mapped_column(unique=True)
    name: Mapped[str]
    cents: Mapped[int]

# ---- schemas.py ----
class ProductCreate(BaseModel):
    sku: str = Field(pattern=r"^[A-Z0-9-]{3,20}$")
    name: str = Field(min_length=1, max_length=100)
    cents: int = Field(ge=0)

class ProductUpdate(BaseModel):
    name: str = Field("", min_length=1, max_length=100)
    cents: int = Field(0, ge=0)

class ProductOut(ProductCreate):
    model_config = ConfigDict(from_attributes=True)     # reads objects, not only dictionaries
    id: int

# ---- database.py ----
@asynccontextmanager
async def lifespan(app: FastAPI):
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    app.state.sessions = async_sessionmaker(engine, expire_on_commit=False)
    yield
    await engine.dispose()

async def get_session(request: Request):
    async with request.app.state.sessions() as session:
        yield session

Session = Annotated[AsyncSession, Depends(get_session)]

# ---- router.py ----
app = FastAPI(lifespan=lifespan)

async def load(product_id: int, session: Session) -> Product:
    product = await session.get(Product, product_id)
    if product is None:
        raise HTTPException(404, "no such product")
    return product

Loaded = Annotated[Product, Depends(load)]

@app.post("/products", status_code=201)
async def create(data: ProductCreate, session: Session) -> ProductOut:
    product = Product(**data.model_dump())
    session.add(product)
    try:
        await session.commit()
    except IntegrityError:
        raise HTTPException(409, f"SKU {data.sku} already exists") from None
    return product

@app.get("/products")
async def list_products(session: Session, max_cents: int | None = None) -> list[ProductOut]:
    query = select(Product).order_by(Product.id).limit(100)
    if max_cents is not None:
        query = query.where(Product.cents <= max_cents)
    return (await session.scalars(query)).all()

@app.get("/products/{product_id}")
async def read(product: Loaded) -> ProductOut:
    return product

@app.patch("/products/{product_id}")
async def update(product: Loaded, data: ProductUpdate, session: Session) -> ProductOut:
    for name, value in data.model_dump(exclude_unset=True).items():
        setattr(product, name, value)
    await session.commit()
    return product

@app.delete("/products/{product_id}", status_code=204)
async def delete(product: Loaded, session: Session) -> None:
    await session.delete(product)
    await session.commit()

with TestClient(app) as client:
    tea = {"sku": "TEA-1", "name": "Tea", "cents": 350}
    print(client.post("/products", json=tea).json())
    print(client.post("/products", json=tea).json())
    print(client.patch("/products/1", json={"cents": 400}).json())
    print(client.get("/products?max_cents=399").json())
    print(client.delete("/products/1").status_code, client.get("/products/1").status_code)
```

```text
{'sku': 'TEA-1', 'name': 'Tea', 'cents': 350, 'id': 1}
{'detail': 'SKU TEA-1 already exists'}
{'sku': 'TEA-1', 'name': 'Tea', 'cents': 400, 'id': 1}
[]
204 404
```

Try it: three model classes, one table class, five short routes.

:::note Why StaticPool here?
A SQLite database in memory belongs to one connection. `StaticPool` gives the same one to everybody. You need this only for tests with `sqlite://` in memory.
:::

## Let the database say no

Why not first ask "does the SKU exist?" and then insert?

```mermaid
sequenceDiagram
  participant A as Request A
  participant D as Database
  participant B as Request B
  A->>D: is TEA-1 there? no
  B->>D: is TEA-1 there? no
  A->>D: INSERT TEA-1
  B->>D: INSERT TEA-1
  Note over D: without a UNIQUE rule: two of them
```

Between question and insert, another request can come. Only the **`UNIQUE` rule in the database** is certain. So: insert, and translate the `IntegrityError` into 409.

If a table has several rules, look at the name of the constraint (`error.orig.constraint_name` with asyncpg) to find out which one was broken. That is a reason to give constraints names.

## Where does the commit belong?

| Place | Result |
|---|---|
| in the route or service, before `return` | errors can still change the answer. **Recommended.** |
| in the dependency after `yield` | short routes, but the answer may already be sent (chapter 7 of volume 1) |
| after each small step | half-finished work after an error: do not do this |

One request, one transaction, one commit at the end.

## Changes without reading

`UPDATE … RETURNING` changes and reads in one step. That is right for counters and stock, because two requests cannot overtake each other:

```python local
import asyncio
from sqlalchemy import update
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

class Base(DeclarativeBase): pass

class Product(Base):
    __tablename__ = "products"
    id: Mapped[int] = mapped_column(primary_key=True)
    stock: Mapped[int]

async def take(session, product_id, count):
    q = (update(Product)
         .where(Product.id == product_id, Product.stock >= count)
         .values(stock=Product.stock - count)
         .returning(Product.stock))
    return await session.scalar(q)            # None: not there, or not enough

async def main():
    engine = create_async_engine("sqlite+aiosqlite://")
    async with engine.begin() as c:
        await c.run_sync(Base.metadata.create_all)
    async with async_sessionmaker(engine)() as session:
        session.add(Product(id=1, stock=3))
        await session.flush()
        print(await take(session, 1, 2), await take(session, 1, 2))

asyncio.run(main())
```

```text
1 None
```

The condition `stock >= count` stands **inside** the statement. The database checks and changes in one breath.

## Practice

:::question Q1. What does from_attributes=True do?
**Answer:** The Pydantic model can then be filled from an object with attributes, such as a SQLAlchemy row, and not only from a dictionary.
:::

:::question Q2. Why is "check first, then insert" not safe?
**Answer:** Another request can insert the same value in between. The `UNIQUE` rule in the database is safe; you catch the `IntegrityError`.
:::

:::question Q3. What happens to an open transaction if the route raises an error?
**Answer:** The session is closed at the end of the dependency, and the open transaction is rolled back. Nothing half-finished stays.
:::

:::question Q4. What does pool_pre_ping do?
**Answer:** It checks a connection before lending it out. If the database was restarted, dead connections are replaced, and the user notices nothing.
:::

:::question Q5. Why should an endpoint for lists have a limit?
**Answer:** The table grows. Without a limit, one call will load a million rows one day and fill the memory.
:::

:::exercise PUT for products
Add `PUT /products/by-sku/{sku}`, which creates the product or replaces it. Describe the best way in PostgreSQL.

**Solution**

```python norun
from sqlalchemy.dialects.postgresql import insert

@app.put("/products/by-sku/{sku}")
async def put(sku: str, data: ProductData, session: Session) -> ProductOut:
    q = insert(Product).values(sku=sku, **data.model_dump())
    q = q.on_conflict_do_update(
        index_elements=[Product.sku],
        set_={"name": q.excluded.name, "cents": q.excluded.cents},
    ).returning(Product)
    product = await session.scalar(q)
    await session.commit()
    return product
```

`INSERT … ON CONFLICT DO UPDATE` (*upsert*) is one statement. Two requests at the same time cannot both insert. `excluded` holds the values that you wanted to insert.
:::

:::exercise Which status?
(a) `IntegrityError` because of a `UNIQUE` rule. (b) `IntegrityError` because `category_id` points to nothing. (c) `OperationalError`: the server does not answer. (d) `session.get` returns `None`.

**Solution**

(a) 409. (b) 422 or 409: the client sent a category that does not exist. (c) 503, and log it. (d) 404.
:::

:::remember
- `database.py`: one engine, a session factory, a dependency.
- Separate classes: table, create, update, output.
- The database guards the rules; you translate its errors.
- One commit for each request, before the answer.
- Change counters inside one `UPDATE` with a condition.
:::
