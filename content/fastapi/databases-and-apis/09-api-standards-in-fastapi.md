# API Standards in FastAPI

:::goals
- Build pages with offset and with a cursor
- Filter, sort and search safely
- Make POST repeatable with idempotency keys
- Prevent lost updates with ETag
- Version an API
:::

This chapter shows the code. The course *API and Database Standards* explains the reasons in depth.

## Pages with offset

:::eli10 A book with page numbers
"Open page 40." That is easy if nobody adds pages while you read. If somebody glues in a page at the front, page 40 is suddenly another one, and you read something twice.
:::

```python local
from typing import Annotated
from fastapi import Depends, FastAPI, Query
from fastapi.testclient import TestClient
from pydantic import BaseModel
from sqlalchemy import StaticPool, create_engine, func, select
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column

class Base(DeclarativeBase): pass
class Book(Base):
    __tablename__ = "books"
    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str]

engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
Base.metadata.create_all(engine)
with Session(engine) as s:
    s.add_all(Book(title=f"Book {n}") for n in range(1, 8))
    s.commit()

class BookOut(BaseModel):
    id: int
    title: str

class Page[T](BaseModel):
    items: list[T]
    total: int
    limit: int
    offset: int

class Paging(BaseModel):
    limit: int = Query(20, ge=1, le=100)
    offset: int = Query(0, ge=0, le=10_000)

app = FastAPI()

@app.get("/books")
def books(p: Annotated[Paging, Query()]) -> Page[BookOut]:
    with Session(engine) as s:
        q = select(Book.id, Book.title).order_by(Book.id)
        rows = s.execute(q.limit(p.limit).offset(p.offset)).mappings().all()
        total = s.scalar(select(func.count()).select_from(Book))
    return {"items": rows, "total": total, **p.model_dump()}

print(TestClient(app).get("/books?limit=2&offset=4").json())
```

```text
{'items': [{'id': 5, 'title': 'Book 5'}, {'id': 6, 'title': 'Book 6'}], 'total': 7, 'limit': 2, 'offset': 4}
```

Simple, and the user can jump to any page. But `OFFSET 1000000` makes the database read a million rows and throw them away. And `count(*)` is slow for big tables.

## Pages with a cursor

:::eli10 A bookmark
Instead of "page 40", you say "go on after this sentence". It does not matter how many pages were added at the front. You always find your place.
:::

```python local
import base64
import json
from datetime import datetime, timedelta
from fastapi import HTTPException
from sqlalchemy import create_engine, select, tuple_
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column

class Base(DeclarativeBase): pass
class Post(Base):
    __tablename__ = "posts"
    id: Mapped[int] = mapped_column(primary_key=True)
    created: Mapped[datetime]

def encode(created: datetime, post_id: int) -> str:
    return base64.urlsafe_b64encode(json.dumps([created.isoformat(), post_id]).encode()).decode()

def decode(cursor: str) -> tuple[datetime, int]:
    try:
        created, post_id = json.loads(base64.urlsafe_b64decode(cursor))
        return datetime.fromisoformat(created), int(post_id)
    except (ValueError, TypeError):
        raise HTTPException(422, "invalid cursor") from None

def page(s: Session, limit: int, cursor: str | None = None):
    q = select(Post).order_by(Post.created.desc(), Post.id.desc()).limit(limit + 1)
    if cursor:
        q = q.where(tuple_(Post.created, Post.id) < tuple_(*decode(cursor)))
    rows = s.scalars(q).all()
    more = len(rows) > limit                       # we asked for one more than needed
    rows = rows[:limit]
    return [p.id for p in rows], encode(rows[-1].created, rows[-1].id) if more else None

engine = create_engine("sqlite://")
Base.metadata.create_all(engine)
with Session(engine) as s:
    day = datetime(2026, 12, 1)
    s.add_all(Post(id=n, created=day + timedelta(hours=n // 2)) for n in range(1, 8))
    s.flush()
    cursor = None
    while True:
        ids, cursor = page(s, 3, cursor)
        print(ids)
        if cursor is None:
            break
```

```text
[7, 6, 5]
[4, 3, 2]
[1]
```

Three details matter:

1. The order must be **unique**. Two posts have the same time, so the ID decides.
2. `limit + 1` shows whether there is more, without counting.
3. The cursor is unreadable on purpose. Clients should not build their own, so you can change its contents.

With an index on `(created DESC, id DESC)`, page 50,000 is as fast as page 1.

| | Offset | Cursor |
|---|---|---|
| Jump to page 7 | yes | no |
| Total number | easy, but slow for big tables | usually not |
| New rows while reading | doubles and gaps | stable |
| Far back | slow | always fast |
| Good for | admin tables | feeds, exports, apps |

## Filter and sort

```python local
from typing import Annotated, Literal
from fastapi import FastAPI, Query
from fastapi.testclient import TestClient
from pydantic import BaseModel
from sqlalchemy import Integer, String, column, select, table

products = table("products", column("name", String), column("cents", Integer), column("kind", String))

class Filters(BaseModel):
    model_config = {"extra": "forbid"}
    kind: list[Literal["food", "home"]] = []
    min_cents: int | None = None
    q: str | None = None
    sort: Literal["name", "-name", "cents", "-cents"] = "name"

def build(f: Filters):
    q = select(products.c.name)
    if f.kind:
        q = q.where(products.c.kind.in_(f.kind))
    if f.min_cents is not None:
        q = q.where(products.c.cents >= f.min_cents)
    if f.q:
        q = q.where(products.c.name.icontains(f.q, autoescape=True))
    col = products.c[f.sort.lstrip("-")]
    return q.order_by(col.desc() if f.sort.startswith("-") else col)

app = FastAPI()

@app.get("/products")
def search(f: Annotated[Filters, Query()]) -> str:
    return " ".join(str(build(f)).split())

print(TestClient(app).get("/products?kind=food&min_cents=100&sort=-cents").json())
```

```text
SELECT products.name FROM products WHERE products.kind IN (__[POSTCOMPILE_kind_1]) AND products.cents >= :cents_1 ORDER BY products.cents DESC
```

The names for sorting come from a fixed list. `autoescape` makes sure that a `%` in the search text means a percent sign.

## Idempotency: a POST that may be repeated

The app sends "pay 50 euros". The connection breaks off. Did it work? If the app tries again, the customer may pay twice.

:::eli10 The number on the order slip
You write the same slip number on your order each time. If the shop already has a slip with this number, it says "we have that one already, here is your receipt" and does not deliver a second time.
:::

```mermaid
sequenceDiagram
  participant A as App
  participant S as Server
  A->>S: POST /payments, Idempotency-Key: k1
  S->>S: k1 is new: pay, store the answer
  S--xA: answer gets lost
  A->>S: POST /payments, Idempotency-Key: k1
  S->>S: k1 is known
  S-->>A: the stored answer, no second payment
```

```python local
import hashlib
from typing import Annotated
from fastapi import FastAPI, Header, HTTPException
from fastapi.testclient import TestClient
from pydantic import BaseModel, Field

class PaymentIn(BaseModel):
    cents: int = Field(gt=0)

app = FastAPI()
payments: list[int] = []
known: dict[str, tuple[str, dict]] = {}       # in reality a table with UNIQUE (user_id, key)

@app.post("/payments", status_code=201)
def pay(data: PaymentIn, idempotency_key: Annotated[str, Header(min_length=8, max_length=64)]):
    fingerprint = hashlib.sha256(data.model_dump_json().encode()).hexdigest()
    if idempotency_key in known:
        old_fingerprint, answer = known[idempotency_key]
        if old_fingerprint != fingerprint:
            raise HTTPException(422, "this key was used for another request")
        return answer
    payments.append(data.cents)
    answer = {"id": len(payments), "cents": data.cents}
    known[idempotency_key] = (fingerprint, answer)
    return answer

client = TestClient(app)
h = {"Idempotency-Key": "order-118-pay"}
print(client.post("/payments", json={"cents": 5000}, headers=h).json())
print(client.post("/payments", json={"cents": 5000}, headers=h).json())
print(client.post("/payments", json={"cents": 9000}, headers=h).status_code, len(payments))
print(client.post("/payments", json={"cents": 9000}).status_code)
```

```text
{'id': 1, 'cents': 5000}
{'id': 1, 'cents': 5000}
422 1
422
```

In production, store the key **in the same transaction** as the payment, with a `UNIQUE` rule. Two requests at the same moment then cannot both succeed.

## Lost updates and ETag

Ana and Bo open the same article. Ana saves. Bo saves a minute later, and Ana's changes are gone. With a version number, the server notices it:

```python local
from typing import Annotated
from fastapi import FastAPI, Header, HTTPException, Response
from fastapi.testclient import TestClient

article = {"text": "old", "version": 1}
app = FastAPI()

@app.get("/article")
def read(response: Response, if_none_match: Annotated[str | None, Header()] = None):
    tag = f'"{article["version"]}"'
    if if_none_match == tag:
        return Response(status_code=304, headers={"ETag": tag})      # you already have it
    response.headers["ETag"] = tag
    return article

@app.put("/article")
def write(text: str, response: Response, if_match: Annotated[str | None, Header()] = None):
    if if_match is None:
        raise HTTPException(428, "send If-Match")
    if if_match != f'"{article["version"]}"':
        raise HTTPException(412, "somebody else has changed it")
    article.update(text=text, version=article["version"] + 1)
    response.headers["ETag"] = f'"{article["version"]}"'
    return article

client = TestClient(app)
tag = client.get("/article").headers["etag"]
print(client.get("/article", headers={"If-None-Match": tag}).status_code)
print("Ana:", client.put("/article?text=ana", headers={"If-Match": tag}).status_code)
print("Bo:", client.put("/article?text=bo", headers={"If-Match": tag}).json())
```

```text
304
Ana: 200
Bo: {'detail': 'somebody else has changed it'}
```

In the database: `UPDATE … SET …, version = version + 1 WHERE id = :id AND version = :version`. If no row was changed, somebody was faster. SQLAlchemy does it for you with `__mapper_args__ = {"version_id_col": version}`.

## Versions

```python norun
app.include_router(v1.router, prefix="/v1")
app.include_router(v2.router, prefix="/v2")
```

New optional fields need no new version. A new version is for changes that **break** clients: a field removed, renamed or with another type. Announce the end of the old one with the headers `Deprecation` and `Sunset`, and measure who still uses it.

## Practice

:::question Q1. Why does a cursor need a unique order?
**Answer:** With equal values, the database may return them in any order. Rows could then appear twice or be left out at the border between two pages.
:::

:::question Q2. Why ask for limit + 1 rows?
**Answer:** The extra row shows that there is another page, without an expensive `count(*)`.
:::

:::question Q3. What is an idempotency key?
**Answer:** A unique value that the client creates for one action and sends again when it repeats the request. The server then does the action only once and returns the stored answer.
:::

:::question Q4. What do 304 and 412 mean?
**Answer:** 304: nothing changed, use your copy. 412: your version is out of date, so the change was refused.
:::

:::question Q5. Which change needs a new API version: a new optional field in the answer, or renaming a field?
**Answer:** Renaming, because old clients look for the old name. Clients should ignore additional fields.
:::

:::exercise Offset or cursor?
(a) A chat history that is loaded while scrolling. (b) A table in the admin area with page numbers. (c) An export of all orders for a partner. (d) Search results.

**Solution**

(a) Cursor: new messages arrive all the time. (b) Offset: users want to jump, and the numbers are moderate. (c) Cursor: far back it stays fast, and nothing is missing. (d) Mostly offset with a limit, for example at most 1,000 results; nobody reads page 200.
:::

:::exercise Generous but safe
Write a dependency for `fields=id,name`, so that the client can choose which fields it gets. Unknown names give 422.

**Solution**

```python local
from typing import Annotated
from fastapi import Depends, FastAPI, HTTPException
from fastapi.testclient import TestClient
from pydantic import BaseModel

class Product(BaseModel):
    id: int
    name: str
    cents: int

def chosen_fields(model: type[BaseModel]):
    allowed = set(model.model_fields)
    def parse(fields: str | None = None) -> set[str]:
        wanted = set(fields.split(",")) if fields else allowed
        if unknown := wanted - allowed:
            raise HTTPException(422, f"unknown fields: {sorted(unknown)}")
        return wanted
    return parse

app = FastAPI()

@app.get("/products/1")
def read(fields: Annotated[set[str], Depends(chosen_fields(Product))]):
    return Product(id=1, name="Tea", cents=350).model_dump(include=fields)

client = TestClient(app)
print(client.get("/products/1?fields=id,name").json())
print(client.get("/products/1?fields=id,password").json())
```

```text
{'id': 1, 'name': 'Tea'}
{'detail': "unknown fields: ['password']"}
```

The allowed names come from the **output** model, so hidden columns can never be asked for.
:::

:::remember
- Offset for tables with page numbers, cursor for feeds and big data.
- Filters and sorting only from fixed lists.
- `Idempotency-Key` for everything that must not happen twice.
- `ETag` + `If-Match` against lost updates.
- New fields are fine; broken promises need a new version.
:::
