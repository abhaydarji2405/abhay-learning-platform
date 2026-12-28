# Authorization: What May You Do?

:::goals
- Protect data by owner
- Use roles and permissions
- Work with scopes in tokens
- Separate the data of several customers
- Test that forbidden things are really forbidden
:::

## The most frequent hole

:::eli10 The wardrobe with numbers
You hand in your coat and get number 41. Later you say "number 42, please", and you get somebody else's coat. The person at the wardrobe checked that you have **a** number, but not that it is **yours**.
:::

`GET /orders/41` works for Ana. She tries `/orders/42` and sees the order of a stranger. This is called **broken object level authorization** and has been number one in the list of API risks (OWASP) for years. Being logged in is not enough. Every query must ask: does it belong to this user?

```python local
from typing import Annotated
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import StaticPool, create_engine, select
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column

class Base(DeclarativeBase): pass
class Order(Base):
    __tablename__ = "orders"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(index=True)
    cents: Mapped[int]

engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
Base.metadata.create_all(engine)
with Session(engine) as s:
    s.add_all([Order(id=41, user_id=1, cents=500), Order(id=42, user_id=2, cents=900)])
    s.commit()

def user_id(x_user: Annotated[int, Header()]) -> int:       # stands for the real login
    return x_user

UserId = Annotated[int, Depends(user_id)]

def own_order(order_id: int, user: UserId) -> Order:
    with Session(engine) as s:
        order = s.scalar(select(Order).where(Order.id == order_id, Order.user_id == user))
    if order is None:
        raise HTTPException(404, "no such order")            # do not say "it is not yours"
    return order

app = FastAPI()

@app.get("/orders/{order_id}")
def read(order: Annotated[Order, Depends(own_order)]) -> dict[str, int]:
    return {"id": order.id, "cents": order.cents}

client = TestClient(app, headers={"X-User": "1"})
print(client.get("/orders/41").json(), client.get("/orders/42").status_code)
```

```text
{'id': 41, 'cents': 500} 404
```

The owner is part of the **query**, not of an `if` that comes after it and can be forgotten. All routes with `order_id` use the same dependency.

UUIDs instead of numbers make guessing harder, but they are no protection: addresses are sent, logged and shared.

## Roles

```python local
from enum import StrEnum
from typing import Annotated
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.testclient import TestClient

class Permission(StrEnum):
    READ = "orders:read"
    REFUND = "orders:refund"
    USERS = "users:manage"

ROLES = {
    "support": {Permission.READ},
    "finance": {Permission.READ, Permission.REFUND},
    "admin": set(Permission),
}

def current_roles(x_roles: Annotated[str, Header()] = "") -> list[str]:
    return [r for r in x_roles.split(",") if r]              # in reality: from the user

def require(*needed: Permission):
    def check(roles: Annotated[list[str], Depends(current_roles)]) -> None:
        have = set().union(*(ROLES.get(r, set()) for r in roles))
        if missing := set(needed) - have:
            raise HTTPException(403, f"missing: {', '.join(sorted(missing))}")
    return Depends(check)

app = FastAPI()

@app.post("/orders/{order_id}/refund", dependencies=[require(Permission.REFUND)])
def refund(order_id: int):
    return "refunded"

client = TestClient(app)
for roles in ("support", "finance", "support,admin"):
    r = client.post("/orders/1/refund", headers={"X-Roles": roles})
    print(roles, r.status_code, r.json())
```

```text
support 403 {'detail': 'missing: orders:refund'}
finance 200 refunded
support,admin 200 refunded
```

Routes ask for a **permission** (`orders:refund`), not for a role. If the boss decides tomorrow that support may refund as well, you change one line in the table and no route.

| Model | Rule | Example |
|---|---|---|
| Owner | belongs to me | my orders |
| Role (RBAC) | my role has this permission | finance may refund |
| Attributes (ABAC) | conditions on user, thing and situation | refund up to 100 euros, only within 30 days |
| Relations (ReBAC) | connected through others | I am in the team that owns the folder |

## Several customers in one database

If many companies use your app, each table needs a `tenant_id`, and **every** query needs it as a condition. One forgotten condition shows the data of another company. PostgreSQL can enforce it with **row level security**:

```sql norun
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON orders
  USING (tenant_id = current_setting('app.tenant_id')::int);
```

```python norun
async def tenant_session(user: CurrentUser, session: Session) -> AsyncSession:
    await session.execute(
        text("SELECT set_config('app.tenant_id', :t, true)"), {"t": str(user.tenant_id)})
    return session           # "true": only valid in this transaction
```

Now a forgotten condition returns no rows of others. The app must not connect as a superuser, since that role ignores the rules.

## Scopes: less than the user may do

A user gives another app access: "It may read my calendar, but not change it." Such limits stand in the token as **scopes**:

```python local
from typing import Annotated
import jwt
from fastapi import Depends, FastAPI, HTTPException, Security
from fastapi.security import OAuth2PasswordBearer, SecurityScopes
from fastapi.testclient import TestClient

KEY = "x" * 32
oauth2 = OAuth2PasswordBearer("token", scopes={"calendar:read": "Read", "calendar:write": "Change"})

def user(needed: SecurityScopes, token: Annotated[str, Depends(oauth2)]) -> str:
    try:
        data = jwt.decode(token, KEY, algorithms=["HS256"])
    except jwt.InvalidTokenError:
        raise HTTPException(401, "invalid token") from None
    if not set(needed.scopes) <= set(data.get("scope", "").split()):
        raise HTTPException(403, f"needs {needed.scope_str}")
    return data["sub"]

app = FastAPI()

@app.get("/events")
def events(u: Annotated[str, Security(user, scopes=["calendar:read"])]): return f"events of {u}"

@app.post("/events")
def add(u: Annotated[str, Security(user, scopes=["calendar:write"])]): return "added"

token = jwt.encode({"sub": "ana", "scope": "calendar:read"}, KEY, algorithm="HS256")
client = TestClient(app, headers={"Authorization": f"Bearer {token}"})
print(client.get("/events").json(), client.post("/events").json())
```

```text
events of ana {'detail': 'needs calendar:write'}
```

The result is always the intersection: what the **user** may do *and* what the **token** allows.

## Fields need protection too

- **Output**: normal users must not see `internal_note`. Use a different response model for admins.
- **Input**: `PATCH /me` with `{"role": "admin"}`. If you copy all fields into the row, you have a new admin (*mass assignment*). The update model must simply not contain `role`.

## Test the "no"

```python norun
@pytest.mark.parametrize(("method", "path"), [
    ("GET", "/orders/{id}"), ("PATCH", "/orders/{id}"), ("DELETE", "/orders/{id}"),
])
def test_strangers_see_nothing(method, path, client_bo, order_of_ana):
    r = client_bo.request(method, path.format(id=order_of_ana.id), json={})
    assert r.status_code == 404
```

And a test that no route was forgotten:

```python local
from fastapi import APIRouter, Depends, FastAPI
from fastapi.routing import APIRoute

def login(): ...

app = FastAPI()
api = APIRouter(dependencies=[Depends(login)])

@api.get("/orders")
def orders(): ...

@app.get("/health")
def health(): ...

@app.get("/oops")
def oops(): ...

app.include_router(api)
PUBLIC = {"/health"}

def protected(route: APIRoute) -> bool:
    return any(d.call is login for d in route.dependant.dependencies)

open_routes = [r.path for r in app.routes if isinstance(r, APIRoute)
               and r.path not in PUBLIC and not protected(r)]
print("forgotten:", open_routes)
```

```text
forgotten: ['/oops']
```

**Closed by default**: put the login on the whole router and list the few public routes, not the other way round.

## Practice

:::question Q1. A user is logged in and asks for the order of somebody else. What should happen?
**Answer:** 404. The query contains the user's ID and finds nothing. The answer does not reveal that the order exists.
:::

:::question Q2. Why ask for permissions and not for roles in the routes?
**Answer:** Roles change. If the routes only know permissions, you change the table of roles in one place.
:::

:::question Q3. What is mass assignment?
**Answer:** The API writes all fields of the request into the database, including ones such as `role` that the user must not set. Input models with exactly the allowed fields prevent it.
:::

:::question Q4. What does row level security do?
**Answer:** The database adds a condition to every query, for example the tenant. Even a query without this condition returns only allowed rows.
:::

:::question Q5. Are UUIDs in addresses a protection?
**Answer:** No, only a hurdle. Anybody who knows the address could open it. The check of the owner is still needed.
:::

:::exercise A rule with conditions
Refunds: finance may refund up to 100 euros, admins any amount. Nobody may refund their own order. Write it as a pure function.

**Solution**

```python
from dataclasses import dataclass

@dataclass(frozen=True)
class User:
    id: int
    role: str

def may_refund(user: User, owner_id: int, cents: int) -> tuple[bool, str]:
    if user.id == owner_id:
        return False, "not your own order"
    if user.role == "admin":
        return True, ""
    if user.role == "finance":
        return (True, "") if cents <= 10_000 else (False, "more than 100 euros needs an admin")
    return False, "not allowed for your role"

print(may_refund(User(1, "finance"), 2, 5_000))
print(may_refund(User(1, "finance"), 2, 50_000))
print(may_refund(User(1, "admin"), 1, 100))
```

```text
(True, '')
(False, 'more than 100 euros needs an admin')
(False, 'not your own order')
```

The rule can be tested without a web server, and the reason can go into the answer.
:::

:::exercise Shared notes
A note belongs to one user but can be shared with others, for reading or for writing. Which table do you need, and how does the query look?

**Solution**

```sql norun
CREATE TABLE note_shares (
  note_id bigint REFERENCES notes ON DELETE CASCADE,
  user_id bigint REFERENCES users ON DELETE CASCADE,
  can_write boolean NOT NULL DEFAULT false,
  PRIMARY KEY (note_id, user_id)
);

SELECT n.*, n.owner_id = :me OR COALESCE(s.can_write, false) AS can_write
FROM notes n
LEFT JOIN note_shares s ON s.note_id = n.id AND s.user_id = :me
WHERE n.id = :id AND (n.owner_id = :me OR s.user_id IS NOT NULL);
```

No row: 404. A row with `can_write = false` and a change: 403, since the user knows that the note exists.
:::

:::remember
- Every query contains the owner or tenant.
- 404 for foreign things, 403 for forbidden actions.
- Routes ask for permissions; roles collect permissions.
- Input models contain only what a user may set.
- Closed by default, and tests for the "no".
:::
