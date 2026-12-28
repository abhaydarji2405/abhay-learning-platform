# Dependencies

:::goals
- Explain what Depends does
- Share code between routes with dependencies
- Open and close resources with yield
- Build chains of dependencies and exchange them in tests
:::

## Bring me what I need

:::eli10 The operating room
A surgeon says "scalpel", and an assistant hands it over. The surgeon does not know in which cupboard it was, who cleaned it, or who puts it away later. Your function is the surgeon. FastAPI is the assistant.
:::

A **dependency** is a function whose result your route needs. You declare it, and FastAPI calls it:

```python local
from typing import Annotated
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

def paging(page: int = 1, size: int = 20) -> dict[str, int]:
    return {"offset": (page - 1) * size, "limit": min(size, 100)}

Paging = Annotated[dict[str, int], Depends(paging)]

app = FastAPI()

@app.get("/users")
def users(paging: Paging):
    return paging

@app.get("/orders")
def orders(paging: Paging):
    return paging

client = TestClient(app)
print(client.get("/users?page=3").json(), client.get("/orders?size=500").json())
```

```text
{'offset': 40, 'limit': 20} {'offset': 0, 'limit': 100}
```

A dependency has parameters like a route: path, query, headers, body, and other dependencies. They all appear in the documentation. With the alias `Paging`, you write the long form only once.

## Open and close with yield

```python local
from typing import Annotated
from fastapi import Depends, FastAPI, HTTPException
from fastapi.testclient import TestClient

log = []

class Session:
    def commit(self): log.append("commit")
    def rollback(self): log.append("rollback")
    def close(self): log.append("close")

def get_session():
    session = Session()
    try:
        yield session              # the route works with it
        session.commit()
    except Exception:
        session.rollback()
        raise                      # important: pass it on
    finally:
        session.close()

app = FastAPI()

@app.post("/orders")
def create(session: Annotated[Session, Depends(get_session)], fail: bool = False):
    log.append("work")
    if fail:
        raise HTTPException(409, "no")
    return "ok"

client = TestClient(app)
client.post("/orders")
client.post("/orders?fail=true")
print(log)
```

```text
['work', 'commit', 'close', 'work', 'rollback', 'close']
```

```mermaid
sequenceDiagram
  participant C as Client
  participant F as FastAPI
  participant D as get_session
  participant R as Route
  C->>F: request
  F->>D: run until yield
  D-->>F: session
  F->>R: call with session
  R-->>F: result
  F-->>C: response
  F->>D: go on after yield: commit, close
```

:::warning When does the part after yield run?
Normally **after** the answer was sent. If the commit fails at this point, the client has already read "ok". Two ways out: call `session.commit()` inside the route or service, before you return. Or write `Depends(get_session, scope="function")`; then FastAPI runs the end **before** it sends the answer.
:::

## Chains

Dependencies can need dependencies:

```python local
from typing import Annotated
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.testclient import TestClient

USERS = {"tok-ana": {"name": "Ana", "admin": True}, "tok-bo": {"name": "Bo", "admin": False}}
calls = []

def current_user(x_token: Annotated[str | None, Header()] = None):
    calls.append("look up")
    if x_token not in USERS:
        raise HTTPException(401, "please log in")
    return USERS[x_token]

User = Annotated[dict, Depends(current_user)]

def admin(user: User):
    if not user["admin"]:
        raise HTTPException(403, "only for admins")
    return user

app = FastAPI()

@app.get("/me")
def me(user: User):
    return user["name"]

@app.delete("/users/{name}", dependencies=[Depends(admin)])
def delete(name: str, user: User):
    return f"{user['name']} deleted {name}"

client = TestClient(app)
for method, url, token in [("GET", "/me", None), ("GET", "/me", "tok-bo"),
                           ("DELETE", "/users/cy", "tok-bo"), ("DELETE", "/users/cy", "tok-ana")]:
    r = client.request(method, url, headers={"X-Token": token} if token else {})
    print(r.status_code, r.json())
print("look-ups:", len(calls))
```

```text
401 {'detail': 'please log in'}
200 Bo
403 {'detail': 'only for admins'}
200 Ana deleted cy
look-ups: 4
```

Two things to notice:

- In the last request, both `admin` and the route need the user. FastAPI calls `current_user` only **once for each request** and shares the result.
- If you do not need the result, put the dependency in `dependencies=[…]`. This also works for a whole router or the whole app.

## Classes and parameters

A dependency can be anything that can be called. For a dependency with settings, use a function that returns a function, or an object with `__call__`:

```python local
from typing import Annotated
from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.testclient import TestClient

class RequireRole:
    def __init__(self, role: str):
        self.role = role
    def __call__(self, role: Annotated[str, Query()] = "guest"):
        if role != self.role:
            raise HTTPException(403, f"needs the role {self.role}")

app = FastAPI()

@app.get("/reports", dependencies=[Depends(RequireRole("boss"))])
def reports():
    return "numbers"

client = TestClient(app)
print(client.get("/reports").status_code, client.get("/reports?role=boss").json())
```

```text
403 numbers
```

(A real app reads the role from the logged-in user, not from the address.)

## Exchange them in tests

This is the greatest advantage. A test replaces the database or the user without changing the code:

```python local
from typing import Annotated
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

def weather_service():
    raise RuntimeError("would call the internet")

app = FastAPI()

@app.get("/advice")
def advice(weather: Annotated[str, Depends(weather_service)]):
    return "umbrella" if weather == "rain" else "sunglasses"

app.dependency_overrides[weather_service] = lambda: "rain"
print(TestClient(app).get("/advice").json())
app.dependency_overrides.clear()
```

```text
umbrella
```

## One for the whole life of the app

Some things should be created once: a connection pool, a model for machine learning. Since version 0.166, there is `scope="lifespan"`:

```python local
from typing import Annotated
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

log = []

async def pool():
    log.append("open the pool")
    yield {"connections": 10}
    log.append("close the pool")

Pool = Annotated[dict, Depends(pool, scope="lifespan")]
app = FastAPI()

@app.get("/")
def home(pool: Pool):
    return pool["connections"]

with TestClient(app) as client:          # "with" runs start and end of the app
    client.get("/"), client.get("/")
print(log)
```

```text
['open the pool', 'close the pool']
```

Chapter 10 shows the older way with `lifespan=`, which you will find in most projects.

## Practice

:::question Q1. What does Depends(f) mean in a parameter?
**Answer:** "Before you call this route, call `f` and give me the result." FastAPI also fills in the parameters of `f`.
:::

:::question Q2. How often is a dependency called if three others need it in one request?
**Answer:** Once. The result is shared inside the request. `use_cache=False` switches that off.
:::

:::question Q3. What is yield good for in a dependency?
**Answer:** The code before it prepares something, and the code after it tidies up, for example closes a database session, even after an error.
:::

:::question Q4. When does the code after yield run?
**Answer:** By default after the answer has been sent. With `scope="function"` before that.
:::

:::question Q5. How do you replace the database in a test?
**Answer:** With `app.dependency_overrides[get_session] = my_test_session`.
:::

:::exercise Load or 404
Three routes need a book by its number, or 404. Write the dependency `get_book`.

**Solution**

```python local
from typing import Annotated
from fastapi import Depends, FastAPI, HTTPException
from fastapi.testclient import TestClient

BOOKS = {1: {"title": "Dune", "stars": []}}

def get_book(book_id: int) -> dict:
    if book_id not in BOOKS:
        raise HTTPException(404, "no such book")
    return BOOKS[book_id]

Book = Annotated[dict, Depends(get_book)]
app = FastAPI()

@app.get("/books/{book_id}")
def read(book: Book):
    return book

@app.post("/books/{book_id}/stars")
def star(book: Book, n: int):
    book["stars"].append(n)
    return book

client = TestClient(app)
print(client.post("/books/1/stars?n=5").json(), client.get("/books/2").status_code)
```

```text
{'title': 'Dune', 'stars': [5]} 404
```

`book_id` is a path parameter of the dependency. The routes do not mention it at all.
:::

:::exercise Two sizes of limit
Write a dependency factory `limit(max_size)`, so that `/users` allows 50 and `/logs` 1,000 entries.

**Solution**

```python local
from typing import Annotated
from fastapi import Depends, FastAPI, Query
from fastapi.testclient import TestClient

def limit(max_size: int):
    def check(limit: Annotated[int, Query(ge=1, le=max_size)] = 20) -> int:
        return limit
    return check

app = FastAPI()

@app.get("/users")
def users(n: Annotated[int, Depends(limit(50))]):
    return n

@app.get("/logs")
def logs(n: Annotated[int, Depends(limit(1000))]):
    return n

client = TestClient(app)
print(client.get("/users?limit=500").status_code, client.get("/logs?limit=500").json())
```

```text
422 500
```
:::

:::remember
- `Annotated[T, Depends(f)]`: FastAPI calls `f` and hands over the result.
- `yield`: open before, close after.
- Chains build login → user → admin.
- One call for each request, shared by all.
- `dependency_overrides` makes tests easy.
:::
