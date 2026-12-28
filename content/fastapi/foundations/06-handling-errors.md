# Handling Errors

:::goals
- Send clear errors with HTTPException
- Translate errors of your program in one place
- Change the format of the 422 answer
- Keep inner details away from clients
:::

## A good error helps

:::eli10 The ticket machine
"Error 0x4F" on a ticket machine helps nobody. "This machine does not take 50-euro notes. Please use smaller ones" does. A good error says what happened and what you can do now.
:::

```python local
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

app = FastAPI()
BOOKS = {1: "Dune"}

@app.get("/books/{book_id}")
def book(book_id: int):
    if book_id not in BOOKS:
        raise HTTPException(status_code=404, detail=f"no book with number {book_id}")
    return {"title": BOOKS[book_id]}

client = TestClient(app)
r = client.get("/books/7")
print(r.status_code, r.json())
```

```text
404 {'detail': 'no book with number 7'}
```

**raise**, not return. The function ends there, and FastAPI creates the answer. `detail` may also be a dictionary or a list. Headers are possible: `HTTPException(429, "…", headers={"Retry-After": "30"})`.

## Keep HTTP out of your rules

The function that checks the stock should not know about status codes. It may also be used by a script or a test. It raises its **own** errors, and one place translates them:

```python local
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient

class ShopError(Exception):
    status, code = 400, "shop_error"

class NotFound(ShopError):
    status, code = 404, "not_found"

class OutOfStock(ShopError):
    status, code = 409, "out_of_stock"

# ---- rules, without any HTTP ----
STOCK = {"tea": 3}

def take(product: str, count: int) -> int:
    if product not in STOCK:
        raise NotFound(f"we do not sell {product}")
    if STOCK[product] < count:
        raise OutOfStock(f"only {STOCK[product]} left")
    STOCK[product] -= count
    return STOCK[product]

# ---- web ----
app = FastAPI()

@app.exception_handler(ShopError)
async def shop_error(request: Request, error: ShopError):
    return JSONResponse(status_code=error.status, content={"code": error.code, "detail": str(error)})

@app.post("/take/{product}")
def take_route(product: str, count: int = 1):
    return {"left": take(product, count)}

client = TestClient(app)
for url in ["/take/tea?count=2", "/take/tea?count=2", "/take/cake"]:
    r = client.post(url)
    print(r.status_code, r.json())
```

```text
200 {'left': 1}
409 {'code': 'out_of_stock', 'detail': 'only 1 left'}
404 {'code': 'not_found', 'detail': 'we do not sell cake'}
```

```mermaid
flowchart LR
  R["Route"] --> S["Rules: take()"]
  S -- raises OutOfStock --> H["exception handler"]
  H --> A["409 with a code and a message"]
```

The `code` is for programs, the text for people. Clients should never have to search in the text.

## One format for all errors

Without your help there are two formats: `{"detail": "text"}` from `HTTPException` and `{"detail": [ … ]}` for invalid data. There is a standard for error answers, **Problem Details** (RFC 9457):

```python local
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient
from starlette.exceptions import HTTPException

app = FastAPI()

def problem(status: int, title: str, **extra):
    return JSONResponse({"type": "about:blank", "title": title, "status": status, **extra},
                        status_code=status, media_type="application/problem+json")

@app.exception_handler(HTTPException)
async def http_error(request: Request, e: HTTPException):
    return problem(e.status_code, str(e.detail), instance=request.url.path)

@app.exception_handler(RequestValidationError)
async def invalid(request: Request, e: RequestValidationError):
    errors = [{"field": ".".join(str(p) for p in x["loc"][1:]), "message": x["msg"]}
              for x in e.errors()]
    return problem(422, "The data is not valid", errors=errors)

@app.get("/items/{n}")
def item(n: int):
    raise HTTPException(404, "no such item")

client = TestClient(app)
for url in ["/items/1", "/items/x", "/unknown"]:
    print(client.get(url).json())
```

```text
{'type': 'about:blank', 'title': 'no such item', 'status': 404, 'instance': '/items/1'}
{'type': 'about:blank', 'title': 'The data is not valid', 'status': 422, 'errors': [{'field': 'n', 'message': 'Input should be a valid integer, unable to parse string as an integer'}]}
{'type': 'about:blank', 'title': 'Not Found', 'status': 404, 'instance': '/unknown'}
```

Register the handler for the `HTTPException` of **Starlette**. The one of FastAPI is a child of it, and the 404 for unknown paths comes from Starlette.

## Unexpected errors

A bug in your code leads to 500 and the text "Internal Server Error". The client sees nothing else, and that is good: tracebacks show paths, queries and sometimes passwords. You find the traceback in the log.

```python local
from fastapi import FastAPI
from fastapi.testclient import TestClient

app = FastAPI()

@app.get("/broken")
def broken():
    return 1 / 0

client = TestClient(app, raise_server_exceptions=False)
r = client.get("/broken")
print(r.status_code, r.text)
```

```text
500 Internal Server Error
```

Never set `debug=True` in production: it shows the traceback to everybody.

:::warning Do not catch everything
`except Exception: raise HTTPException(400, str(e))` around each route hides bugs, blames the client, and sends inner messages outside. Catch only what you expect.
:::

## Errors of other services

If a service that you need does not answer, that is not the client's fault and not a bug of yours:

| Situation | Code |
|---|---|
| the other service answered with nonsense | 502 Bad Gateway |
| it did not answer in time | 504 Gateway Timeout |
| you are overloaded or in maintenance | 503 with `Retry-After` |

## Practice

:::question Q1. Why raise HTTPException and not return it?
**Answer:** A returned exception would be treated like normal data. Raising ends the function at once, even from deep inside other functions.
:::

:::question Q2. What is the advantage of your own error classes?
**Answer:** The rules stay free of HTTP and can be used in scripts and tests. The translation into status codes stands in one place.
:::

:::question Q3. Why does an error need a code as well as a text?
**Answer:** Programs react to a fixed code such as `out_of_stock`. Texts can change or be translated.
:::

:::question Q4. What may a client see after an unexpected error?
**Answer:** Only that something went wrong, best with an ID by which you find the entry in the log. No traceback, no query.
:::

:::question Q5. Your API calls a payment service that does not answer. Which status?
**Answer:** 504 if the time ran out, 502 if the answer was unusable. A 500 would look like a bug in your code.
:::

:::exercise Errors with a number
For unexpected errors, send a random ID and write the same ID into the log.

**Solution**

```python local
import logging
import uuid
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient

log = logging.getLogger("api")
seen = []
app = FastAPI()

@app.exception_handler(Exception)
async def unexpected(request: Request, e: Exception):
    error_id = uuid.uuid4().hex[:8]
    seen.append(error_id)
    log.error("error %s at %s", error_id, request.url.path, exc_info=e)
    return JSONResponse({"code": "internal", "detail": "Something went wrong", "id": error_id}, 500)

@app.get("/broken")
def broken():
    raise RuntimeError("secret details")

logging.disable()
r = TestClient(app, raise_server_exceptions=False).get("/broken")
print(r.status_code, r.json()["detail"], r.json()["id"] == seen[0], "secret" in r.text)
```

```text
500 Something went wrong True False
```

A user can now say "error 3f9a12bc", and you find it in seconds.
:::

:::exercise Which code?
(a) The date in the body is "31 February". (b) The user cancels an order that has been sent. (c) A user without login opens `/me`. (d) The database is not reachable.

**Solution**

(a) 422: the data breaks a rule. (b) 409: valid request, but it does not fit the state. (c) 401: we do not know who is asking. (d) 503: a temporary problem on our side, ideally with `Retry-After`.
:::

:::remember
- `raise HTTPException(status, detail)`.
- Rules raise their own errors; handlers translate them.
- One format for all errors, with a code for programs.
- Never send tracebacks; log them with an ID.
- Catch only what you expect.
:::
