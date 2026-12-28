# Request Bodies and Pydantic

:::goals
- Receive JSON with a Pydantic model
- Set rules for fields and write your own checks
- Separate input, output and update models
- Read the 422 error answer
:::

## Data in the body

:::eli10 The form at the office
At an office you fill in a form. The person at the desk checks it: is the name there? Is the date a real date? If something is wrong, you get the form back with red marks, and nobody starts working on it. Pydantic is the person at the desk.
:::

```python local
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import BaseModel

class Product(BaseModel):
    name: str
    cents: int
    tags: list[str] = []
    note: str | None = None

app = FastAPI()

@app.post("/products", status_code=201)
def create(product: Product) -> Product:
    print("in the function:", product.name.upper(), product.cents + 1)
    return product

client = TestClient(app)
print(client.post("/products", json={"name": "Tea", "cents": 350}).json())
r = client.post("/products", json={"cents": "cheap"})
print(r.status_code)
for e in r.json()["detail"]:
    print(e["loc"], "-", e["msg"])
```

```text
in the function: TEA 351
{'name': 'Tea', 'cents': 350, 'tags': [], 'note': None}
422
['body', 'name'] - Field required
['body', 'cents'] - Input should be a valid integer, unable to parse string as an integer
```

A parameter whose type is a model comes from the body. Inside the function you have a real object with checked values. If something is wrong, your function is **not even called**, and the client gets all problems at once, with their exact place (`loc`).

## Rules for fields

```python
from datetime import date
from typing import Annotated
from pydantic import BaseModel, EmailStr, Field, ValidationError

type Cents = Annotated[int, Field(ge=0, le=10_000_000)]

class Signup(BaseModel):
    email: EmailStr
    name: str = Field(min_length=1, max_length=80, examples=["Ana"])
    born: date
    budget: Cents = 0
    newsletter: bool = False

s = Signup.model_validate({"email": "ana@example.com", "name": "Ana", "born": "1995-04-01"})
print(s.born.year, s.model_dump(mode="json"))
try:
    Signup(email="no-at-sign", name="", born="yesterday", budget=-1)
except ValidationError as e:
    print(e.error_count(), "problems:", [x["loc"][0] for x in e.errors()])
```

```text
1995 {'email': 'ana@example.com', 'name': 'Ana', 'born': '1995-04-01', 'budget': 0, 'newsletter': False}
4 problems: ['email', 'name', 'born', 'budget']
```

| Method | Does |
|---|---|
| `Model.model_validate(data)` | dictionary → checked object |
| `Model.model_validate_json(text)` | JSON text → checked object |
| `obj.model_dump()` | object → dictionary |
| `obj.model_dump_json()` | object → JSON text |
| `obj.model_copy(update={…})` | a changed copy (not checked) |

Pydantic **converts** where it is safe: `"42"` becomes `42`. If you do not want that, write `Field(strict=True)`.

## Your own checks

```python
from typing import Self
from datetime import date
from pydantic import BaseModel, ValidationError, field_validator, model_validator

class Booking(BaseModel):
    guest: str
    arrival: date
    departure: date

    @field_validator("guest")
    @classmethod
    def tidy_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("must not be empty")
        return value

    @model_validator(mode="after")
    def order_of_dates(self) -> Self:
        if self.departure <= self.arrival:
            raise ValueError("departure must be after arrival")
        return self

print(repr(Booking(guest="  Ana ", arrival="2026-12-01", departure="2026-12-05").guest))
try:
    Booking(guest="Bo", arrival="2026-12-05", departure="2026-12-01")
except ValidationError as e:
    print(e.errors()[0]["msg"])
```

```text
'Ana'
Value error, departure must be after arrival
```

- `field_validator`: one field. It must return the value.
- `model_validator(mode="after")`: several fields together.

Only check here what the data itself can tell. "Does this email already exist?" needs the database and belongs into your function.

## Models inside models

```python local
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import BaseModel, Field, computed_field

class Line(BaseModel):
    product_id: int
    count: int = Field(ge=1)
    cents: int

class Order(BaseModel):
    customer: str
    lines: list[Line] = Field(min_length=1, max_length=100)

    @computed_field
    @property
    def total(self) -> int:
        return sum(line.count * line.cents for line in self.lines)

app = FastAPI()

@app.post("/orders")
def create(order: Order) -> Order:
    return order

client = TestClient(app)
data = {"customer": "Ana", "lines": [{"product_id": 1, "count": 2, "cents": 350}]}
print(client.post("/orders", json=data).json()["total"])
data["lines"][0]["count"] = 0
print(client.post("/orders", json=data).json()["detail"][0]["loc"])
```

```text
700
['body', 'lines', 0, 'count']
```

`loc` leads exactly to the wrong place: body → lines → the first one → count.

## One thing, several models

What comes in is not what goes out:

```mermaid
flowchart LR
  C["UserCreate: email, password"] --> F["Your function"]
  F --> D["Database row: id, email, hash, created"]
  D --> O["UserOut: id, email, created"]
```

```python local
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import BaseModel, EmailStr

class UserBase(BaseModel):
    email: EmailStr

class UserCreate(UserBase):
    password: str

class UserOut(UserBase):
    id: int

app = FastAPI()

@app.post("/users", status_code=201)
def create(user: UserCreate) -> UserOut:
    row = {"id": 1, "password_hash": "$argon2…", **user.model_dump()}
    return row                      # the password is in there ...

r = TestClient(app).post("/users", json={"email": "a@example.com", "password": "x"})
print(r.json())                     # ... but not in the answer
```

```text
{'email': 'a@example.com', 'id': 1}
```

FastAPI sends only the fields of the return type. Without separate models, sooner or later a password hash leaves the house.

## PATCH: only what was sent

In an update, a missing field means "leave it alone", and `null` means "delete it". `exclude_unset` keeps them apart:

```python local
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import BaseModel

class ProductUpdate(BaseModel):
    name: str | None = None
    note: str | None = None

DB = {1: {"name": "Tea", "note": "green"}}
app = FastAPI()

@app.patch("/products/{product_id}")
def update(product_id: int, change: ProductUpdate):
    DB[product_id] |= change.model_dump(exclude_unset=True)
    return DB[product_id]

client = TestClient(app)
print(client.patch("/products/1", json={"name": "Black tea"}).json())
print(client.patch("/products/1", json={"note": None}).json())
```

```text
{'name': 'Black tea', 'note': 'green'}
{'name': 'Black tea', 'note': None}
```

(Here `{"name": null}` would also be accepted. If a name is required, forbid it with a validator.)

## Settings for models

```python
from pydantic import BaseModel, ConfigDict, ValidationError
from pydantic.alias_generators import to_camel

class Api(BaseModel):
    model_config = ConfigDict(
        extra="forbid",                  # unknown fields are an error
        frozen=True,                     # cannot be changed later
        alias_generator=to_camel,        # JSON: firstName, Python: first_name
        populate_by_name=True,
    )

class User(Api):
    first_name: str

u = User.model_validate({"firstName": "Ana"})
print(u.first_name, u.model_dump(by_alias=True))
try:
    User.model_validate({"firstName": "Ana", "isAdmin": True})
except ValidationError as e:
    print(e.errors()[0]["type"])
```

```text
Ana {'firstName': 'Ana'}
extra_forbidden
```

Put such settings into one base class for the whole project.

## Practice

:::question Q1. How does FastAPI know that a parameter comes from the body?
**Answer:** Its type is a Pydantic model (or another complex type). Simple types come from the path or the query.
:::

:::question Q2. Is your function called when the body is invalid?
**Answer:** No. FastAPI answers with 422 and a list of all problems before that.
:::

:::question Q3. Why should UserCreate and UserOut be two classes?
**Answer:** They have different fields: the password comes in but must never go out, and the ID goes out but must not come in.
:::

:::question Q4. What is model_dump(exclude_unset=True) for?
**Answer:** It contains only the fields that the client really sent. In a PATCH you change only those and do not overwrite the rest with defaults.
:::

:::question Q5. Where do you check whether an email address is already taken?
**Answer:** In the function or the service with the database, not in the Pydantic model. The model only knows the data itself.
:::

:::exercise A quiz question
Write a model `Question` with a text (at least 10 characters), 2 to 5 different answers, and `correct`, the position of the right answer, which must exist.

**Solution**

```python
from typing import Self
from pydantic import BaseModel, Field, ValidationError, model_validator

class Question(BaseModel):
    text: str = Field(min_length=10)
    answers: list[str] = Field(min_length=2, max_length=5)
    correct: int = Field(ge=0)

    @model_validator(mode="after")
    def check(self) -> Self:
        if len(set(self.answers)) != len(self.answers):
            raise ValueError("answers must be different")
        if self.correct >= len(self.answers):
            raise ValueError("correct points to no answer")
        return self

print(Question(text="How many legs has a cat?", answers=["2", "4"], correct=1).correct)
for wrong in ({"correct": 5}, {"answers": ["4", "4"]}):
    try:
        Question(**({"text": "How many legs has a cat?", "answers": ["2", "4"], "correct": 1} | wrong))
    except ValidationError as e:
        print(e.errors()[0]["msg"])
```

```text
1
Value error, correct points to no answer
Value error, answers must be different
```
:::

:::exercise Two kinds of payment
An order is paid by card (with `last4`) or by bank transfer (with `iban`). The field `type` decides which one it is.

**Solution**

```python
from typing import Annotated, Literal
from pydantic import BaseModel, Field, TypeAdapter, ValidationError

class Card(BaseModel):
    type: Literal["card"]
    last4: str = Field(pattern=r"^\d{4}$")

class Transfer(BaseModel):
    type: Literal["transfer"]
    iban: str = Field(min_length=15, max_length=34)

type Payment = Annotated[Card | Transfer, Field(discriminator="type")]
check = TypeAdapter(Payment)

print(type(check.validate_python({"type": "card", "last4": "4242"})).__name__)
try:
    check.validate_python({"type": "transfer", "last4": "4242"})
except ValidationError as e:
    print(e.errors()[0]["loc"], e.errors()[0]["msg"])
```

```text
Card
('transfer', 'iban') Field required
```

With a `discriminator`, Pydantic looks at `type` first and then checks only the matching class. So the error message fits.
:::

:::remember
- A model as a parameter = checked JSON from the body.
- `Field(…)` for rules, `field_validator` and `model_validator` for your own.
- Separate models for create, update and output.
- `exclude_unset=True` for PATCH.
- Checks with the database belong into your code, not into the model.
:::
