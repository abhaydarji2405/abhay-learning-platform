# Path and Query Parameters

:::goals
- Read values from the path and the query
- Make parameters optional, required, limited or repeated
- Set rules with Annotated, Path and Query
- Group many parameters in a model
:::

## Which one goes where?

:::eli10 House number and wishes
"Bring a pizza to house number 7, without onions, and extra hot." The house number says exactly **where**. The rest are wishes. Path parameters are house numbers, and query parameters are wishes.
:::

`/shops/7/products?color=red&limit=20`

- **Path** (`7`): identifies one thing. It is always required.
- **Query** (`color`, `limit`): filters, sorting, pages. Usually optional.

FastAPI decides by the name: if it is in the path in `{}`, it is a path parameter. Otherwise, simple types are query parameters.

```python local
from fastapi import FastAPI
from fastapi.testclient import TestClient

app = FastAPI()

@app.get("/shops/{shop_id}/products")
def products(shop_id: int, limit: int = 20, color: str | None = None, sale: bool = False):
    return [shop_id, limit, color, sale]

client = TestClient(app)
print(client.get("/shops/7/products").json())
print(client.get("/shops/7/products?color=red&limit=5&sale=yes").json())
print(client.get("/shops/7/products?limit=many").json()["detail"][0]["loc"])
```

```text
[7, 20, None, False]
[7, 5, 'red', True]
['query', 'limit']
```

| Declaration | Meaning |
|---|---|
| `q: str` | required |
| `limit: int = 20` | optional with a default |
| `color: str \| None = None` | optional, may be missing |
| `sale: bool` | understands `true`, `1`, `yes`, `on` |

## Rules with Annotated

```python local
from typing import Annotated
from fastapi import FastAPI, Path, Query
from fastapi.testclient import TestClient

app = FastAPI()

@app.get("/users/{user_id}/orders")
def orders(
    user_id: Annotated[int, Path(ge=1, description="Number of the user")],
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    search: Annotated[str | None, Query(min_length=3, max_length=50)] = None,
    code: Annotated[str | None, Query(pattern=r"^[A-Z]{2}-\d+$")] = None,
):
    return {"user": user_id, "limit": limit, "search": search, "code": code}

client = TestClient(app)
print(client.get("/users/1/orders?limit=50&code=DE-12").json())
for url in ["/users/0/orders", "/users/1/orders?limit=1000", "/users/1/orders?search=ab"]:
    e = client.get(url).json()["detail"][0]
    print(e["loc"], e["msg"])
```

```text
{'user': 1, 'limit': 50, 'search': None, 'code': 'DE-12'}
['path', 'user_id'] Input should be greater than or equal to 1
['query', 'limit'] Input should be less than or equal to 100
['query', 'search'] String should have at least 3 characters
```

`Annotated[int, Query(le=100)]` means: the type is `int`, and here are extra rules for FastAPI. The limits also appear in the documentation.

`ge` is greater or equal, `gt` greater than, `le` less or equal, `lt` less than.

:::warning Always limit the limit
Without `le=100`, somebody will ask for `?limit=100000000` and load your whole database.
:::

## Fixed choices

```python local
from enum import StrEnum
from typing import Literal
from fastapi import FastAPI
from fastapi.testclient import TestClient

class Category(StrEnum):
    BOOKS = "books"
    TOYS = "toys"

app = FastAPI()

@app.get("/categories/{category}")
def items(category: Category, order: Literal["asc", "desc"] = "asc"):
    return {"category": category, "order": order, "is_books": category is Category.BOOKS}

client = TestClient(app)
print(client.get("/categories/books?order=desc").json())
print(client.get("/categories/cars").json()["detail"][0]["msg"])
```

```text
{'category': 'books', 'order': 'desc', 'is_books': True}
Input should be 'books' or 'toys'
```

In `/docs`, the choices appear as a menu.

## Several values

```python local
from typing import Annotated
from datetime import date
from uuid import UUID
from fastapi import FastAPI, Query
from fastapi.testclient import TestClient

app = FastAPI()

@app.get("/items")
def items(tag: Annotated[list[str], Query()] = [], since: date | None = None):
    return {"tags": tag, "weekday": since and since.strftime("%A")}

@app.get("/orders/{order_id}")
def order(order_id: UUID):
    return order_id.version

@app.get("/files/{name:path}")
def file(name: str):
    return name

client = TestClient(app)
print(client.get("/items?tag=new&tag=red&since=2026-12-28").json())
print(client.get("/orders/019b2f6e-9d6c-7c31-9f3a-0a1b2c3d4e5f").json())
print(client.get("/files/photos/2026/cat.jpg").json())
```

```text
{'tags': ['new', 'red'], 'weekday': 'Monday'}
7
photos/2026/cat.jpg
```

- For a list, you need `Query()`. Otherwise FastAPI expects the list in the body.
- Dates, UUIDs, decimals and others are converted as well.
- `:path` allows slashes in the value.

(A default of `[]` is fine here: FastAPI makes a copy for each request.)

## Many parameters: a model

If several routes have the same filters, put them into a class:

```python local
from typing import Annotated, Literal
from fastapi import FastAPI, Query
from fastapi.testclient import TestClient
from pydantic import BaseModel, Field

class Filters(BaseModel):
    model_config = {"extra": "forbid"}            # unknown names are an error
    limit: int = Field(20, ge=1, le=100)
    offset: int = Field(0, ge=0)
    order_by: Literal["name", "price"] = "name"

app = FastAPI()

@app.get("/products")
def products(filters: Annotated[Filters, Query()]):
    return filters

client = TestClient(app)
print(client.get("/products?limit=5").json())
print(client.get("/products?limt=5").json()["detail"][0]["msg"])
```

```text
{'limit': 5, 'offset': 0, 'order_by': 'name'}
Extra inputs are not permitted
```

With `extra="forbid"`, a typing mistake such as `limt` is reported. Otherwise the client would wonder why the filter does nothing.

## Names that Python does not allow

```python local
from typing import Annotated
from fastapi import FastAPI, Query
from fastapi.testclient import TestClient

app = FastAPI()

@app.get("/search")
def search(
    from_: Annotated[int, Query(alias="from")] = 0,
    q: Annotated[str, Query(deprecated=True, description="Use 'text'")] = "",
):
    return from_

print(TestClient(app).get("/search?from=10").json())
```

```text
10
```

## Practice

:::question Q1. When is a value a path parameter and when a query parameter?
**Answer:** A path parameter identifies a thing and stands in `{}` in the path. Everything that filters, sorts or limits is a query parameter.
:::

:::question Q2. How do you make a query parameter required?
**Answer:** Give it no default: `q: str`. If it is missing, FastAPI answers with 422.
:::

:::question Q3. What does Annotated[int, Query(ge=1, le=100)] = 20 mean?
**Answer:** An int from 1 to 100 out of the query, with the default 20.
:::

:::question Q4. Why forbid extra parameters?
**Answer:** Typing mistakes are reported at once and not silently ignored.
:::

:::question Q5. How does the client send several tags?
**Answer:** It repeats the name: `?tag=new&tag=red`. The parameter is declared as `Annotated[list[str], Query()]`.
:::

:::exercise Pages of a book list
Write `GET /books` with `page` (from 1) and `size` (1 to 50, default 10). Return the items, the total number and the number of pages.

**Solution**

```python local
from math import ceil
from typing import Annotated
from fastapi import FastAPI, Query
from fastapi.testclient import TestClient

BOOKS = [f"Book {n}" for n in range(1, 24)]
app = FastAPI()

@app.get("/books")
def books(page: Annotated[int, Query(ge=1)] = 1, size: Annotated[int, Query(ge=1, le=50)] = 10):
    start = (page - 1) * size
    return {"items": BOOKS[start:start + size], "total": len(BOOKS), "pages": ceil(len(BOOKS) / size)}

client = TestClient(app)
print(client.get("/books?page=3").json())
print(client.get("/books?page=9").json()["items"], client.get("/books?page=0").status_code)
```

```text
{'items': ['Book 21', 'Book 22', 'Book 23'], 'total': 23, 'pages': 3}
[] 422
```

A page behind the end is empty, not an error.
:::

:::exercise Sort safely
Write a parameter `sort` that accepts `price`, `-price`, `name` and `-name`. A minus means descending.

**Solution**

```python local
from typing import Literal
from fastapi import FastAPI
from fastapi.testclient import TestClient

ITEMS = [{"name": "Tea", "price": 4}, {"name": "Mug", "price": 9}]
app = FastAPI()

@app.get("/items")
def items(sort: Literal["price", "-price", "name", "-name"] = "name"):
    return sorted(ITEMS, key=lambda i: i[sort.lstrip("-")], reverse=sort.startswith("-"))

client = TestClient(app)
print([i["name"] for i in client.get("/items?sort=-price").json()])
print(client.get("/items?sort=password").status_code)
```

```text
['Mug', 'Tea']
422
```

The fixed list is a protection: with a free text, a client could sort by any column, or smuggle in SQL.
:::

:::remember
- Path = which thing. Query = how to show it.
- No default: required. `| None = None`: optional.
- Rules go into `Annotated[…, Query(…)]` or `Path(…)`.
- Limit every size. Use `Literal` or an enum for choices.
- Many parameters: a Pydantic model with `extra="forbid"`.
:::
