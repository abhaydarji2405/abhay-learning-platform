# Testing an API

:::goals
- Test through HTTP with TestClient
- Use a real database that is clean for every test
- Replace foreign services
- Test login, errors and permissions
- Run everything in CI
:::

## Test like a client

:::eli10 The mystery shopper
A chain of shops sends a person who pretends to be a normal customer. They do not look into the storeroom. They ask: do I get what is on the sign? Tests of an API do the same: send a request, look at the answer.
:::

```mermaid
flowchart TD
  A["API tests: request and response, real database"] --> B["Most of your tests"]
  C["Unit tests: rules and calculations"] --> D["For everything complicated"]
  E["A few tests of the running system"] --> F["Login, order, pay"]
```

API tests survive a rebuild: you can change services and tables, and as long as the behaviour stays the same, the tests stay green.

## A clean database for each test

Each test should start with an empty database, but creating all tables each time is slow. The trick: run each test inside a transaction, and roll it back at the end.

```mermaid
sequenceDiagram
  participant T as Test
  participant C as Connection
  T->>C: BEGIN
  T->>C: the app writes and "commits" (only a savepoint)
  T->>C: the test checks
  T->>C: ROLLBACK
  Note over C: the database is empty again
```

`tests/conftest.py`:

```python norun
import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.database import get_session
from app.main import create_app
from app.models import Base

@pytest.fixture(scope="session")
def anyio_backend():
    return "asyncio"

@pytest.fixture(scope="session")
async def engine():
    engine = create_async_engine("postgresql+asyncpg://test:test@localhost:5433/test")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    yield engine
    await engine.dispose()

@pytest.fixture
async def session(engine):
    async with engine.connect() as conn:
        outer = await conn.begin()
        async with AsyncSession(conn, expire_on_commit=False,
                                join_transaction_mode="create_savepoint") as session:
            yield session
        await outer.rollback()

@pytest.fixture
async def client(session):
    app = create_app()
    app.dependency_overrides[get_session] = lambda: session
    async with AsyncClient(transport=ASGITransport(app), base_url="http://test") as client:
        yield client
```

`create_savepoint` is the key: a `commit` in the app ends only the inner part, and the outer transaction can still be rolled back.

The same idea, complete and small enough to run here:

```python local
from contextlib import contextmanager
from typing import Annotated
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import StaticPool, create_engine, event, func, select
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column

class Base(DeclarativeBase): pass
class Note(Base):
    __tablename__ = "notes"
    id: Mapped[int] = mapped_column(primary_key=True)
    text: Mapped[str]

def get_session():
    raise RuntimeError("replaced in tests")

app = FastAPI()

@app.post("/notes", status_code=201)
def add(text: str, s: Annotated[Session, Depends(get_session)]) -> int:
    s.add(Note(text=text))
    s.commit()
    return s.scalar(select(func.count()).select_from(Note))

engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
event.listen(engine, "connect", lambda c, _: setattr(c, "isolation_level", None))
event.listen(engine, "begin", lambda c: c.exec_driver_sql("BEGIN"))
Base.metadata.create_all(engine)

@contextmanager
def client():
    with engine.connect() as conn:
        outer = conn.begin()
        with Session(conn, join_transaction_mode="create_savepoint") as s:
            app.dependency_overrides[get_session] = lambda: s
            yield TestClient(app)
        outer.rollback()

for test in range(2):
    with client() as c:
        print("test", test, [c.post("/notes?text=x").json() for _ in range(2)])
```

```text
test 0 [1, 2]
test 1 [1, 2]
```

The second test starts at 1 again, although the first one "committed". (The two `event` lines are only needed for SQLite.)

## Data for tests

A factory with sensible defaults. The test names only what matters:

```python norun
@pytest.fixture
def make_user(session):
    async def make(**changes) -> User:
        n = next(counter)
        user = User(**({"email": f"user{n}@example.com", "password_hash": "x"} | changes))
        session.add(user)
        await session.flush()
        return user
    return make

@pytest.mark.anyio
async def test_blocked_users_cannot_log_in(client, make_user):
    user = await make_user(active=False)
    ...
```

## Logged-in users

Do not log in with a password in each test, because the hash is slow on purpose. Replace the dependency:

```python norun
@pytest.fixture
def as_user(client):
    def switch(user):
        client._transport.app.dependency_overrides[current_user] = lambda: user
        return client
    return switch
```

Test the login itself in a few separate tests.

## Foreign services

```python local
from typing import Annotated, Protocol
from fastapi import Depends, FastAPI, HTTPException
from fastapi.testclient import TestClient

class Payments(Protocol):
    def charge(self, cents: int) -> str: ...

class Declined(Exception): ...

def get_payments() -> Payments:
    raise RuntimeError("tests must not pay")

app = FastAPI()

@app.post("/pay")
def pay(cents: int, payments: Annotated[Payments, Depends(get_payments)]):
    try:
        return {"receipt": payments.charge(cents)}
    except Declined:
        raise HTTPException(402, "card was declined") from None

class FakePayments:
    def __init__(self): self.charged = []
    def charge(self, cents):
        if cents == 666:
            raise Declined
        self.charged.append(cents)
        return "r-1"

fake = FakePayments()
app.dependency_overrides[get_payments] = lambda: fake
client = TestClient(app)
print(client.post("/pay?cents=500").json(), client.post("/pay?cents=666").status_code, fake.charged)
```

```text
{'receipt': 'r-1'} 402 [500]
```

The original dependency raises an error here. If somebody forgets the replacement, the test fails instead of charging a real card.

## What to test for each endpoint

1. It works: status, body, and what is in the database afterwards.
2. Invalid data: 422.
3. Without login: 401. As another user: 404 or 403.
4. Does not exist: 404. Exists already: 409.
5. The special rule of this endpoint, with its borders.

## Let a tool search

**Schemathesis** reads your `openapi.json` and sends thousands of strange requests. Each 500 is a bug that you have not thought of:

```bash
uvx schemathesis run http://127.0.0.1:8000/openapi.json
```

## In CI

```yaml
jobs:
  test:
    runs-on: ubuntu-latest
    services:
      postgres:
        image: postgres:18
        env: { POSTGRES_USER: test, POSTGRES_PASSWORD: test, POSTGRES_DB: test }
        ports: ["5433:5432"]
        options: --health-cmd pg_isready --health-interval 2s --health-retries 20
    steps:
      - uses: actions/checkout@v6
      - uses: astral-sh/setup-uv@v7
      - run: uv sync --locked
      - run: uv run alembic upgrade head && uv run alembic check
      - run: uv run pytest
```

`alembic check` fails if somebody changed a model and forgot the migration.

## Practice

:::question Q1. Why test through HTTP and not each function alone?
**Answer:** HTTP is the promise to your clients. Such tests also cover validation, permissions and the database, and they survive a rebuild of the inside.
:::

:::question Q2. How does a test get a clean database quickly?
**Answer:** It runs inside a transaction that is rolled back at the end. The commits of the app are only savepoints.
:::

:::question Q3. Why not use SQLite for tests if production uses PostgreSQL?
**Answer:** Types, constraints, locks and functions differ. Errors that appear only in PostgreSQL would stay hidden.
:::

:::question Q4. What does dependency_overrides do?
**Answer:** It replaces a dependency by another function, for example the real payment service by a fake one.
:::

:::question Q5. Which case is forgotten most often?
**Answer:** The "no": requests without a login and requests for things that belong to somebody else.
:::

:::exercise Write the tests
Given is `POST /coupons/{code}/redeem`: 200 for a valid code, 404 for an unknown one, 409 if it has been used. Write the tests with a small app.

**Solution**

```python local
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

def create_app(coupons):
    app = FastAPI()
    @app.post("/coupons/{code}/redeem")
    def redeem(code: str):
        if code not in coupons:
            raise HTTPException(404, "unknown coupon")
        if coupons[code]["used"]:
            raise HTTPException(409, "already used")
        coupons[code]["used"] = True
        return {"percent": coupons[code]["percent"]}
    return app

def make_client(**coupon):
    coupons = {"XMAS": {"percent": 10, "used": False} | coupon}
    return TestClient(create_app(coupons)), coupons

def test_redeem_marks_as_used():
    client, coupons = make_client()
    assert client.post("/coupons/XMAS/redeem").json() == {"percent": 10}
    assert coupons["XMAS"]["used"]

def test_only_once():
    client, _ = make_client(used=True)
    assert client.post("/coupons/XMAS/redeem").status_code == 409

def test_unknown():
    client, _ = make_client()
    assert client.post("/coupons/NOPE/redeem").status_code == 404

for t in (test_redeem_marks_as_used, test_only_once, test_unknown):
    t()
print("3 passed")
```

```text
3 passed
```
:::

:::exercise A test that sometimes fails
A test checks that the newest post comes first. It fails about once in twenty runs. What could be the reason?

**Solution**

Two posts were created in the same moment, and the order is not unique. The test has found a real problem: users would also see a changing order. Repair the query (`ORDER BY created DESC, id DESC`), not the test. Never simply repeat such a test until it is green.
:::

:::remember
- Test requests and answers against the real kind of database.
- One transaction for each test, rolled back at the end.
- Fakes through `dependency_overrides`; the real thing raises an error in tests.
- For each endpoint: works, invalid, 401, 404/403, 409, special rules.
- CI: migrations, `alembic check`, tests.
:::
