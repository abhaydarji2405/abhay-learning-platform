# Responses and Status Codes

:::goals
- Choose the right status code
- Control the shape of the answer with a response model
- Set headers and cookies
- Return files, HTML, redirects and streams
:::

## The status code is the headline

:::eli10 Traffic light on the parcel
Before you open a parcel, you see a sticker: green means "here is what you ordered", yellow "please pick it up elsewhere", orange "you filled in the form wrongly", red "we have a problem in the warehouse". You know what to do before you open it.
:::

| Code | Name | When |
|---|---|---|
| 200 | OK | read or changed |
| 201 | Created | something new exists |
| 202 | Accepted | will be done later |
| 204 | No Content | done, nothing to say (often DELETE) |
| 400 | Bad Request | request makes no sense |
| 401 | Unauthorized | I do not know who you are |
| 403 | Forbidden | I know you, but you may not |
| 404 | Not Found | does not exist |
| 409 | Conflict | does not fit the present state, for example the email is taken |
| 422 | Unprocessable Content | the data breaks the rules |
| 429 | Too Many Requests | slow down |
| 500 | Internal Server Error | our mistake |
| 503 | Service Unavailable | overloaded or in maintenance |

```python local
from fastapi import FastAPI, Response, status
from fastapi.testclient import TestClient

app = FastAPI()
NOTES = {1: "hello"}

@app.post("/notes", status_code=status.HTTP_201_CREATED)
def create(text: str, response: Response):
    new_id = max(NOTES) + 1
    NOTES[new_id] = text
    response.headers["Location"] = f"/notes/{new_id}"
    return {"id": new_id, "text": text}

@app.put("/notes/{note_id}")
def replace(note_id: int, text: str, response: Response):
    if note_id not in NOTES:
        response.status_code = status.HTTP_201_CREATED      # depends on the case
    NOTES[note_id] = text
    return {"id": note_id, "text": text}

client = TestClient(app)
r = client.post("/notes?text=hi")
print(r.status_code, r.headers["location"])
print(client.put("/notes/1?text=a").status_code, client.put("/notes/9?text=b").status_code)
```

```text
201 /notes/2
200 201
```

If you ask for a `Response` as a parameter, you can set headers and the status and still return normal data.

## The response model

The return type is a filter and a promise:

```python local
from datetime import UTC, datetime
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import BaseModel

class UserOut(BaseModel):
    id: int
    name: str
    joined: datetime

class Page[T](BaseModel):              # one shape for all lists
    items: list[T]
    total: int

app = FastAPI()

@app.get("/users")
def users() -> Page[UserOut]:
    rows = [{"id": 1, "name": "Ana", "joined": datetime(2026, 1, 1, tzinfo=UTC), "hash": "secret"}]
    return {"items": rows, "total": 1}

print(TestClient(app).get("/users").json())
```

```text
{'items': [{'id': 1, 'name': 'Ana', 'joined': '2026-01-01T00:00:00Z'}], 'total': 1}
```

- Extra fields such as `hash` are removed.
- If a promised field is missing, the client gets a 500 and you find the reason in the log. That is right: the mistake is yours.
- `/docs` shows the shape, and tools can create client code from it.

If the return type of the function differs from what you want to send, write `@app.get("/users", response_model=Page[UserOut])`.

:::tip Objects from the database
With `model_config = ConfigDict(from_attributes=True)`, the model also reads objects with attributes, for example SQLAlchemy rows.
:::

## Missing values

`response_model_exclude_none=True` leaves out fields that are `None`. Think twice: many clients prefer a field that is always there and sometimes `null`.

## Other kinds of answers

```python local
from fastapi import FastAPI
from fastapi.responses import (FileResponse, HTMLResponse, PlainTextResponse,
                               RedirectResponse, StreamingResponse)
from fastapi.testclient import TestClient
from pathlib import Path

app = FastAPI()
Path("report.txt").write_text("numbers")

@app.get("/page", response_class=HTMLResponse)
def page():
    return "<h1>Hello</h1>"

@app.get("/robots.txt", response_class=PlainTextResponse)
def robots():
    return "User-agent: *"

@app.get("/old")
def old():
    return RedirectResponse("/page", status_code=308)

@app.get("/report")
def report():
    return FileResponse("report.txt", filename="december.txt")

@app.get("/export")
def export():
    def rows():
        yield "id,name\n"
        for n in range(3):
            yield f"{n},user{n}\n"
    return StreamingResponse(rows(), media_type="text/csv")

client = TestClient(app)
print(client.get("/old").text, client.get("/robots.txt").headers["content-type"])
print(client.get("/report").headers["content-disposition"])
print(client.get("/export").text.splitlines())
```

```text
<h1>Hello</h1> text/plain; charset=utf-8
attachment; filename="december.txt"
['id,name', '0,user0', '1,user1', '2,user2']
```

A stream sends the lines while they are created. An export of a million rows then needs hardly any memory.

:::note Streams with types
Since version 0.134, a function with `yield` and the return type `AsyncIterable[Item]` sends **JSON Lines**: one object for each line. For live events there is server-sent events, in volume 2.
:::

## Document the errors too

```python local
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

class Problem(BaseModel):
    detail: str

app = FastAPI()

@app.get("/notes/{note_id}", responses={404: {"model": Problem, "description": "No such note"}})
def note(note_id: int) -> dict[str, str]:
    raise HTTPException(404, "no such note")

print(sorted(app.openapi()["paths"]["/notes/{note_id}"]["get"]["responses"]))
```

```text
['200', '404', '422']
```

## Practice

:::question Q1. Which code for "email is already registered"?
**Answer:** 409 Conflict. The data itself is valid but does not fit the present state.
:::

:::question Q2. 401 or 403 for a normal user who opens an admin page?
**Answer:** 403. We know who they are, but they may not do it. 401 means that the login is missing or invalid.
:::

:::question Q3. What happens with fields that are not in the response model?
**Answer:** They are removed. That protects against sending secrets by accident.
:::

:::question Q4. What should DELETE return?
**Answer:** Usually 204 without a body. 200 with the deleted object is also possible. Choose one and stay with it.
:::

:::question Q5. Why stream a big CSV file?
**Answer:** The server creates and sends it piece by piece. It does not need the whole file in memory, and the client sees the first lines at once.
:::

:::exercise 201 with everything
Write `POST /tags` which creates a tag: 201 with a `Location` header, or 409 if it exists.

**Solution**

```python local
from fastapi import FastAPI, HTTPException, Response
from fastapi.testclient import TestClient
from pydantic import BaseModel, Field

class Tag(BaseModel):
    name: str = Field(pattern=r"^[a-z-]{2,30}$")

TAGS: set[str] = set()
app = FastAPI()

@app.post("/tags", status_code=201)
def create(tag: Tag, response: Response) -> Tag:
    if tag.name in TAGS:
        raise HTTPException(409, f"tag {tag.name} already exists")
    TAGS.add(tag.name)
    response.headers["Location"] = f"/tags/{tag.name}"
    return tag

client = TestClient(app)
for _ in range(2):
    r = client.post("/tags", json={"name": "new-in"})
    print(r.status_code, r.json(), r.headers.get("location"))
```

```text
201 {'name': 'new-in'} /tags/new-in
409 {'detail': 'tag new-in already exists'} None
```
:::

:::exercise Private notes
A user asks for a note that belongs to somebody else. 403 or 404?

**Solution**

Both are right, with different effects. 403 tells the truth: "it exists, but not for you". With it, a stranger can find out which numbers exist. 404 reveals nothing. For private things such as notes, orders and messages, 404 is the usual choice. For things whose existence is no secret, such as an admin page, take 403.
:::

:::remember
- 2xx worked, 4xx your turn, 5xx my fault.
- 201 with `Location` after creating, 204 for "done, nothing to say".
- The return type filters and documents the answer.
- `HTMLResponse`, `FileResponse`, `RedirectResponse`, `StreamingResponse` for everything but JSON.
- Document the errors with `responses=`.
:::
