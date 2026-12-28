# Project Structure and Settings

:::goals
- Split an app into routers, services and models
- Read settings from the environment with checks
- Know what each file is responsible for
- Prepare the documentation page for real users
:::

## When main.py becomes too long

:::eli10 From one room to a house
In a one-room flat, everything stands in one place. That is fine for one person. With a family, you want a kitchen, a bathroom and bedrooms. Nobody wants to look for the soap between the pans.
:::

```text noout
shop-api/
├── pyproject.toml
├── .env                    only on your computer, not in Git
├── app/
│   ├── main.py             creates the app, connects everything
│   ├── config.py           settings
│   ├── database.py         engine and session
│   ├── errors.py           own errors and their handlers
│   ├── products/
│   │   ├── router.py       HTTP: paths, status codes
│   │   ├── schemas.py      Pydantic: what comes in and goes out
│   │   ├── service.py      rules
│   │   └── models.py       tables
│   └── orders/
│       └── …
├── migrations/
└── tests/
```

Group by **topic** (products, orders), not by kind (all routers, all models). What changes together stands together.

```mermaid
flowchart LR
  R["router.py: HTTP"] --> S["service.py: rules"]
  S --> M["models.py: tables"]
  R --> C["schemas.py: shapes"]
```

The arrows go in one direction. A service never imports a router.

## Routers

`app/products/router.py`:

```python local
from fastapi import APIRouter, FastAPI
from fastapi.testclient import TestClient

router = APIRouter(prefix="/products", tags=["products"])

@router.get("")
def list_products():
    return ["tea"]

@router.get("/{product_id}")
def get_product(product_id: int):
    return product_id

# ---- app/main.py ----
app = FastAPI()
app.include_router(router, prefix="/v1")

client = TestClient(app)
print(client.get("/v1/products").json(), client.get("/v1/products/3").json())
print(sorted(app.openapi()["paths"]))
```

```text
['tea'] 3
['/v1/products', '/v1/products/{product_id}']
```

`tags` group the routes in `/docs`. A router can have common dependencies: `APIRouter(prefix="/admin", dependencies=[Depends(admin)])`. Then you cannot forget the check in a new route.

## Settings

```python local
import os
from functools import lru_cache
from pydantic import Field, PostgresDsn, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: PostgresDsn
    jwt_secret: SecretStr = Field(min_length=32)
    debug: bool = False
    allowed_origins: list[str] = []

@lru_cache
def get_settings() -> Settings:
    return Settings()

os.environ |= {
    "DATABASE_URL": "postgresql://app:pw@localhost/shop",
    "JWT_SECRET": "x" * 40,
    "ALLOWED_ORIGINS": '["https://shop.example"]',
}
s = get_settings()
print(s.debug, s.allowed_origins, s.jwt_secret)
print(len(s.jwt_secret.get_secret_value()), get_settings() is s)
```

```text
False ['https://shop.example'] **********
40 True
```

- The names of the variables are the names of the fields; capital letters do not matter.
- A missing or wrong setting stops the app **at the start**, not in the middle of the night.
- `SecretStr` shows stars instead of the value in logs.
- `.env` is for your computer. On the server, real environment variables win over the file.

```python local
import os
from pydantic import ValidationError
from pydantic_settings import BaseSettings

class Settings(BaseSettings):
    database_url: str
    workers: int = 1

os.environ["WORKERS"] = "many"
try:
    Settings()
except ValidationError as e:
    print([(x["loc"][0], x["type"]) for x in e.errors()])
```

```text
[('database_url', 'missing'), ('workers', 'int_parsing')]
```

## An app factory

Tests want an app with other settings. A function that creates the app makes that easy:

```python local
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import BaseModel

class Settings(BaseModel):
    name: str = "Shop"
    show_docs: bool = True

def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings()
    app = FastAPI(title=settings.name, docs_url="/docs" if settings.show_docs else None)

    @app.get("/health")
    def health():
        return {"app": settings.name}

    return app

client = TestClient(create_app(Settings(name="Test", show_docs=False)))
print(client.get("/health").json(), client.get("/docs").status_code)
```

```text
{'app': 'Test'} 404
```

Start: `fastapi run app/main.py` with `app = create_app()` in the file.

## Good documentation

```python local
from fastapi import FastAPI

app = FastAPI(
    title="Shop API",
    version="1.4.0",
    description="Products and orders. **Errors** follow RFC 9457.",
    openapi_tags=[{"name": "products", "description": "Everything we sell"}],
    contact={"name": "Shop team", "email": "api@shop.example"},
)

@app.get("/products/{product_id}", tags=["products"], summary="Get one product",
         operation_id="get_product", response_description="The product")
def get_product(product_id: int):
    """Returns a product, **also if it is sold out**.

    - prices are in cents
    """

op = app.openapi()["paths"]["/products/{product_id}"]["get"]
print(op["operationId"], "|", op["summary"], "|", op["description"].splitlines()[0])
```

```text
get_product | Get one product | Returns a product, **also if it is sold out**.
```

`operation_id` becomes the function name in generated clients. Without it they are called `get_product_products__product_id__get`.

## Practice

:::question Q1. What is a router?
**Answer:** A part of the app with its own routes, prefix, tags and dependencies. `include_router` adds it to the app.
:::

:::question Q2. Why group by topic instead of by kind?
**Answer:** A change usually concerns one topic. Then all files that you need lie next to each other, and topics can be separated later.
:::

:::question Q3. Why should a wrong setting stop the app at the start?
**Answer:** You notice it during the deployment, when somebody is watching, and the old version keeps running. Otherwise a user finds it later.
:::

:::question Q4. What does SecretStr do?
**Answer:** It hides the value when it is printed or logged. You get it with `get_secret_value()`.
:::

:::question Q5. What belongs into a router and what into a service?
**Answer:** The router: reading parameters, status codes, response models. The service: rules, calculation, database. A service can also be used without HTTP.
:::

:::exercise Split the file
Which file does each line belong to? (a) `if stock < count: raise OutOfStock()` (b) `@router.post("", status_code=201)` (c) `class OrderCreate(BaseModel)` (d) `create_async_engine(settings.database_url)` (e) `app.include_router(...)`

**Solution**

(a) `orders/service.py`, a rule. (b) `orders/router.py`, HTTP. (c) `orders/schemas.py`, a shape. (d) `database.py`. (e) `main.py`, where everything is connected.
:::

:::exercise Protected area
All routes below `/admin` need the header `X-Admin-Key`. Solve it once for the whole router.

**Solution**

```python local
import secrets
from typing import Annotated
from fastapi import APIRouter, Depends, FastAPI, Header, HTTPException
from fastapi.testclient import TestClient

KEY = "a-long-secret"

def check_key(x_admin_key: Annotated[str, Header()] = ""):
    if not secrets.compare_digest(x_admin_key, KEY):
        raise HTTPException(401, "admin key needed")

admin = APIRouter(prefix="/admin", dependencies=[Depends(check_key)])

@admin.get("/stats")
def stats():
    return {"users": 12}

app = FastAPI()
app.include_router(admin)
client = TestClient(app)
print(client.get("/admin/stats").status_code)
print(client.get("/admin/stats", headers={"X-Admin-Key": KEY}).json())
```

```text
401
{'users': 12}
```

A new admin route is protected automatically.
:::

:::remember
- Folders by topic: router, schemas, service, models.
- HTTP in routers, rules in services.
- `BaseSettings` reads and checks the environment at the start.
- A function `create_app` makes tests easy.
- Titles, descriptions and `operation_id` are part of the product.
:::
