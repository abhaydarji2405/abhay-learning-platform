# Project: A Notes API

:::goals
- Build a complete API with everything from this volume
- Separate routes, rules and storage
- Test the whole API
- Prepare the change to a real database
:::

## What we build

:::eli10 The rehearsal
Before the big concert, the band plays all songs once in a small room. This project is the rehearsal: everything you have learned, together, but without a database and a real server.
:::

*Users write notes. Each user sees only their own. Notes have tags, can be searched, changed and deleted.*

| Call | Does | Answers |
|---|---|---|
| `POST /v1/notes` | create | 201, 401, 422 |
| `GET /v1/notes?tag=&q=&limit=&offset=` | search | 200 |
| `GET /v1/notes/{id}` | read | 200, 404 |
| `PATCH /v1/notes/{id}` | change | 200, 404, 422 |
| `DELETE /v1/notes/{id}` | delete | 204, 404 |

## The whole program

```python local
from collections.abc import Callable
from datetime import UTC, datetime
from itertools import count
from typing import Annotated, Protocol

from fastapi import APIRouter, Depends, FastAPI, Header, HTTPException, Query, Request, Response
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient
from pydantic import BaseModel, ConfigDict, Field

# ---- schemas.py ----
type Tag = Annotated[str, Field(pattern=r"^[a-z0-9-]{1,30}$")]

class NoteCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field(min_length=1, max_length=100)
    text: str = Field("", max_length=10_000)
    tags: set[Tag] = Field(default_factory=set, max_length=10)

class NoteUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field("", min_length=1, max_length=100)     # may be left out, not null
    text: str = Field("", max_length=10_000)
    tags: set[Tag] = Field(default_factory=set, max_length=10)

class Note(NoteCreate):
    id: int
    created: datetime

class Page[T](BaseModel):
    items: list[T]
    total: int

# ---- service.py ----
class NotFound(Exception):
    pass

class Notes(Protocol):
    def add(self, owner: str, data: NoteCreate) -> Note: ...
    def get(self, owner: str, note_id: int) -> Note: ...
    def find(self, owner: str, tag: str | None, q: str | None) -> list[Note]: ...
    def update(self, owner: str, note_id: int, data: NoteUpdate) -> Note: ...
    def delete(self, owner: str, note_id: int) -> None: ...

class MemoryNotes:
    def __init__(self, clock: Callable[[], datetime] = lambda: datetime.now(UTC)):
        self._rows: dict[int, tuple[str, Note]] = {}
        self._ids, self._clock = count(1), clock

    def add(self, owner, data):
        note = Note(id=next(self._ids), created=self._clock(), **data.model_dump())
        self._rows[note.id] = (owner, note)
        return note

    def get(self, owner, note_id):
        row = self._rows.get(note_id)
        if row is None or row[0] != owner:            # foreign notes do not exist for you
            raise NotFound(f"no note {note_id}")
        return row[1]

    def find(self, owner, tag, q):
        return [n for o, n in self._rows.values()
                if o == owner and (tag is None or tag in n.tags)
                and (q is None or q.casefold() in f"{n.title} {n.text}".casefold())]

    def update(self, owner, note_id, data):
        note = self.get(owner, note_id).model_copy(update=data.model_dump(exclude_unset=True))
        self._rows[note_id] = (owner, note)
        return note

    def delete(self, owner, note_id):
        self.get(owner, note_id)
        del self._rows[note_id]

# ---- dependencies.py ----
TOKENS = {"tok-ana": "ana", "tok-bo": "bo"}

def current_user(authorization: Annotated[str, Header()] = "") -> str:
    user = TOKENS.get(authorization.removeprefix("Bearer "))
    if user is None:
        raise HTTPException(401, "please log in", headers={"WWW-Authenticate": "Bearer"})
    return user

def get_notes(request: Request) -> Notes:
    return request.app.state.notes

User = Annotated[str, Depends(current_user)]
Store = Annotated[Notes, Depends(get_notes)]

# ---- router.py ----
router = APIRouter(prefix="/notes", tags=["notes"])

@router.post("", status_code=201)
def create(data: NoteCreate, user: User, notes: Store, response: Response) -> Note:
    note = notes.add(user, data)
    response.headers["Location"] = f"/v1/notes/{note.id}"
    return note

@router.get("")
def search(user: User, notes: Store, tag: str | None = None,
           q: Annotated[str | None, Query(min_length=2)] = None,
           limit: Annotated[int, Query(ge=1, le=100)] = 20,
           offset: Annotated[int, Query(ge=0)] = 0) -> Page[Note]:
    found = notes.find(user, tag, q)
    return Page(items=found[offset:offset + limit], total=len(found))

@router.get("/{note_id}")
def read(note_id: int, user: User, notes: Store) -> Note:
    return notes.get(user, note_id)

@router.patch("/{note_id}")
def update(note_id: int, data: NoteUpdate, user: User, notes: Store) -> Note:
    return notes.update(user, note_id, data)

@router.delete("/{note_id}", status_code=204)
def delete(note_id: int, user: User, notes: Store) -> None:
    notes.delete(user, note_id)

# ---- main.py ----
def create_app(notes: Notes | None = None) -> FastAPI:
    app = FastAPI(title="Notes", version="1.0.0")
    app.state.notes = notes or MemoryNotes()
    app.include_router(router, prefix="/v1")

    @app.exception_handler(NotFound)
    async def not_found(request: Request, e: NotFound):
        return JSONResponse({"code": "not_found", "detail": str(e)}, 404)

    return app

# ---- tests/test_notes.py ----
def test_life_of_a_note():
    client = TestClient(create_app(), headers={"Authorization": "Bearer tok-ana"})
    r = client.post("/v1/notes", json={"title": "Tea", "tags": ["shopping"]})
    assert r.status_code == 201
    url = r.headers["location"]
    assert client.patch(url, json={"text": "green"}).json()["title"] == "Tea"
    assert client.get("/v1/notes?q=GREEN").json()["total"] == 1
    assert client.get("/v1/notes?tag=work").json() == {"items": [], "total": 0}
    assert client.delete(url).status_code == 204
    assert client.get(url).status_code == 404

def test_notes_are_private():
    app = create_app()
    ana = TestClient(app, headers={"Authorization": "Bearer tok-ana"})
    bo = TestClient(app, headers={"Authorization": "Bearer tok-bo"})
    url = ana.post("/v1/notes", json={"title": "secret"}).headers["location"]
    for r in (bo.get(url), bo.patch(url, json={"title": "x"}), bo.delete(url)):
        assert r.status_code == 404
    assert bo.get("/v1/notes").json()["total"] == 0

def test_bad_requests():
    client = TestClient(create_app())
    assert client.get("/v1/notes").status_code == 401
    client.headers["Authorization"] = "Bearer tok-ana"
    for bad in ({}, {"title": ""}, {"title": "x", "tags": ["With Space"]}, {"title": "x", "id": 9}):
        assert client.post("/v1/notes", json=bad).status_code == 422
    url = client.post("/v1/notes", json={"title": "x"}).headers["location"]
    assert client.patch(url, json={"title": None}).status_code == 422

for test in (test_life_of_a_note, test_notes_are_private, test_bad_requests):
    test()
    print("ok", test.__name__)
```

```text
ok test_life_of_a_note
ok test_notes_are_private
ok test_bad_requests
```

## Look closer

- **The router is thin.** Each function has one or two lines. It translates between HTTP and the rules.
- **Foreign notes give 404**, and the check stands in one place, `get`. `update` and `delete` go through it.
- **`create_app(notes)`** gets the storage from outside. For PostgreSQL, you write a class with the same five methods.
- **`NoteUpdate`** has no `| None`. A field may be missing (then `exclude_unset` leaves it out), but `null` is refused.
- **The tests describe the behaviour**, not the inner parts. They stay valid when the database comes.

## What is missing for real use?

| Missing | Where |
|---|---|
| real storage | volume 2, chapters 1 to 5 |
| real login with passwords and tokens | volume 2, chapters 10 and 11 |
| search and pages in the database, not in Python | volume 2, chapter 9 |
| server, HTTPS, logs, several workers | volume 3 |

## Practice

:::question Q1. Why is there a class Notes as a Protocol?
**Answer:** It writes down what the routes need. Memory and database versions can be exchanged, and the type checker verifies both.
:::

:::question Q2. Where is the rule "only your own notes"?
**Answer:** In the storage, in `get` and `find`, which always get the owner. A new route cannot forget it.
:::

:::question Q3. Why does the test create a new app each time?
**Answer:** Each test starts with an empty storage. Otherwise the result would depend on the order of the tests.
:::

:::question Q4. What does extra="forbid" change for clients?
**Answer:** An unknown field, such as `id` or a typing mistake, gives 422. Without it, the field would be ignored silently.
:::

:::question Q5. Which line decides about the status 404?
**Answer:** The exception handler for `NotFound`. The service only says "not found" in its own language.
:::

:::exercise Add a counter of tags
`GET /v1/tags` returns the user's tags with their number, the most frequent first. Write the rule as a pure function.

**Solution**

```python
from collections import Counter

def tag_counts(notes: list[dict]) -> list[dict]:
    counts = Counter(tag for n in notes for tag in n["tags"])
    return [{"tag": t, "count": c} for t, c in sorted(counts.items(), key=lambda p: (-p[1], p[0]))]

print(tag_counts([{"tags": ["work", "idea"]}, {"tags": ["work"]}, {"tags": ["home"]}]))
```

```text
[{'tag': 'work', 'count': 2}, {'tag': 'home', 'count': 1}, {'tag': 'idea', 'count': 1}]
```

The route is then: `return tag_counts(notes.find(user, None, None))`. With a database, `GROUP BY` does this work.
:::

:::exercise Undo a deletion
How would you change the design so that a deleted note can be restored for 30 days?

**Solution**

Do not delete the row. Set a field `deleted_at` instead (*soft delete*). `get` and `find` ignore notes that have it. A new call `POST /v1/notes/{id}/restore` clears it. A daily job really deletes rows older than 30 days. Because all access goes through `get` and `find`, only these two need the new condition.
:::

:::remember
- Thin routes, rules in the service, storage behind a protocol.
- Private things: 404 for strangers, checked in one place.
- `create_app()` for fresh apps in tests.
- Test the behaviour through HTTP.
- Volume 2 exchanges the memory for a database, and the tests stay.
:::
