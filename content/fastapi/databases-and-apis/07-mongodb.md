# MongoDB

:::goals
- Explain documents and collections
- Use the async client of PyMongo with FastAPI
- Decide between embedding and referencing
- Know when MongoDB is the wrong choice
:::

## Documents instead of rows

:::eli10 Folders instead of tables
In a table, each fact has its own column, and an order is spread over several tables. In MongoDB, an order is a folder: customer, address, all items, everything inside. You take out one folder and have everything. But if the customer's name changes, you may have to open a thousand folders.
:::

```json
{
  "_id": "674f1c0e9b1e8a5f3c2d1a00",
  "customer": {"id": 7, "name": "Ana"},
  "items": [
    {"sku": "TEA-1", "name": "Tea", "quantity": 2, "cents": 350},
    {"sku": "MUG-1", "name": "Mug", "quantity": 1, "cents": 900}
  ],
  "status": "paid",
  "created": "2026-12-28T10:00:00Z"
}
```

| SQL | MongoDB |
|---|---|
| database | database |
| table | collection |
| row | document (up to 16 MB) |
| column | field, and it may be different in each document |
| JOIN | embed, or `$lookup` |
| primary key | `_id`, an `ObjectId` if you give none |

## Connect

The official driver PyMongo has an async client. (The older package Motor is no longer developed.)

```bash
uv add pymongo
```

```python norun
from contextlib import asynccontextmanager
from typing import Annotated

from bson import ObjectId
from bson.errors import InvalidId
from fastapi import Depends, FastAPI, HTTPException, Request
from pydantic import AfterValidator, BaseModel, BeforeValidator, ConfigDict, Field
from pymongo import AsyncMongoClient, ReturnDocument
from pymongo.asynchronous.database import AsyncDatabase

@asynccontextmanager
async def lifespan(app: FastAPI):
    client = AsyncMongoClient(settings.mongo_url, maxPoolSize=20, serverSelectionTimeoutMS=5000)
    app.state.db = client["shop"]
    await app.state.db.products.create_index("sku", unique=True)
    yield
    await client.close()

def get_db(request: Request) -> AsyncDatabase:
    return request.app.state.db

DB = Annotated[AsyncDatabase, Depends(get_db)]
```

One client for the whole app: it contains the pool.

## IDs

An `ObjectId` is not JSON. Two small types solve it once and for all:

```python local
from typing import Annotated
from bson import ObjectId
from pydantic import AfterValidator, BaseModel, BeforeValidator, ConfigDict, Field, ValidationError

def is_object_id(value: str) -> str:
    if not ObjectId.is_valid(value):
        raise ValueError("not a valid id")
    return value

IdIn = Annotated[str, AfterValidator(is_object_id)]        # from the path
IdOut = Annotated[str, BeforeValidator(str)]               # from the database

class ProductOut(BaseModel):
    model_config = ConfigDict(populate_by_name=True)
    id: IdOut = Field(validation_alias="_id")
    name: str

doc = {"_id": ObjectId("674f1c0e9b1e8a5f3c2d1a00"), "name": "Tea", "internal": 1}
print(ProductOut.model_validate(doc).model_dump())
print(doc["_id"].generation_time.date())                   # the time is inside
```

```text
{'id': '674f1c0e9b1e8a5f3c2d1a00', 'name': 'Tea'}
2024-12-03
```

## CRUD

```python norun
@app.post("/products", status_code=201)
async def create(data: ProductCreate, db: DB) -> ProductOut:
    doc = data.model_dump()
    try:
        await db.products.insert_one(doc)            # adds _id to doc
    except DuplicateKeyError:
        raise HTTPException(409, "SKU already exists") from None
    return ProductOut.model_validate(doc)

@app.get("/products/{product_id}")
async def read(product_id: IdIn, db: DB) -> ProductOut:
    doc = await db.products.find_one({"_id": ObjectId(product_id)})
    if doc is None:
        raise HTTPException(404, "no such product")
    return ProductOut.model_validate(doc)

@app.get("/products")
async def search(db: DB, max_cents: int = 10_000, limit: int = 20) -> list[ProductOut]:
    cursor = db.products.find({"cents": {"$lte": max_cents}}).sort("cents", 1).limit(limit)
    return [ProductOut.model_validate(d) async for d in cursor]

@app.patch("/products/{product_id}")
async def update(product_id: IdIn, data: ProductUpdate, db: DB) -> ProductOut:
    doc = await db.products.find_one_and_update(
        {"_id": ObjectId(product_id)},
        {"$set": data.model_dump(exclude_unset=True)},
        return_document=ReturnDocument.AFTER,
    )
    if doc is None:
        raise HTTPException(404, "no such product")
    return ProductOut.model_validate(doc)
```

| Filter | Meaning |
|---|---|
| `{"cents": {"$lte": 500}}` | less or equal |
| `{"tags": "new"}` | the list contains "new" |
| `{"address.city": "Rome"}` | field inside a field |
| `{"$or": [{…}, {…}]}` | one of them |

| Change | Meaning |
|---|---|
| `{"$set": {…}}` | set fields; without `$set` you would replace everything |
| `{"$inc": {"stock": -1}}` | count, safe with many at once |
| `{"$push": {"items": {…}}}` | add to a list |

:::warning Injection without SQL
If you pass JSON from a client directly as a filter, somebody may send `{"password": {"$ne": null}}`: "password is not empty", which is always true. Use Pydantic models with exact types. Then a `str` stays a text.
:::

## Embed or refer?

:::eli10 In the folder or in another cupboard?
Does the thing live only inside this folder, like the pages of a letter? Then put it in. Do many folders need it, like the company's address book? Then keep it in its own cupboard and write down only where it is.
:::

| Embed if | Refer (store only the ID) if |
|---|---|
| it is always read together | it is also needed alone |
| it belongs to exactly one parent | many share it |
| there are few (tens) | the list grows without limit |
| it must keep the old state (prices in an order) | it has to be up to date everywhere |

Never let a list in a document grow forever, such as "all comments". The document gets slower with each entry and stops at 16 MB.

## Reports: the aggregation pipeline

```python norun
pipeline = [
    {"$match": {"status": "paid"}},
    {"$unwind": "$items"},                       # one document for each item
    {"$group": {"_id": "$items.sku",
                "sold": {"$sum": "$items.quantity"},
                "cents": {"$sum": {"$multiply": ["$items.quantity", "$items.cents"]}}}},
    {"$sort": {"cents": -1}},
    {"$limit": 10},
]
top = [d async for d in await db.orders.aggregate(pipeline)]
```

What each step does, in plain Python:

```python
from collections import defaultdict

orders = [
    {"status": "paid", "items": [{"sku": "TEA", "quantity": 2, "cents": 350}]},
    {"status": "paid", "items": [{"sku": "MUG", "quantity": 1, "cents": 900},
                                 {"sku": "TEA", "quantity": 1, "cents": 350}]},
    {"status": "new", "items": [{"sku": "POT", "quantity": 1, "cents": 2500}]},
]
matched = [o for o in orders if o["status"] == "paid"]          # $match
unwound = [i for o in matched for i in o["items"]]              # $unwind
groups = defaultdict(int)
for i in unwound:                                               # $group
    groups[i["sku"]] += i["quantity"] * i["cents"]
print(sorted(groups.items(), key=lambda p: -p[1]))              # $sort
```

```text
[('TEA', 1050), ('MUG', 900)]
```

## Rules in MongoDB

"No fixed schema" does not mean "no schema". It is only in your app instead of the database. You can write rules into the database, too: `db.create_collection("products", validator={"$jsonSchema": …})`. Transactions over several documents exist, but they need a replica set. A change of **one** document is always all or nothing; that is why related data is often embedded.

## MongoDB or PostgreSQL?

MongoDB fits if your data really are documents: product catalogues with very different fields, content, events, settings. PostgreSQL fits if things are connected in many ways, if you need reports, or if rules must never be broken. PostgreSQL also has `JSONB` for the flexible part.

## Practice

:::question Q1. What is the difference between $set and passing the plain document in an update?
**Answer:** `$set` changes only the named fields. Replacing (`replace_one`) removes all others.
:::

:::question Q2. When do you embed?
**Answer:** When the data is always read together with its parent, belongs only to it, and stays small in number.
:::

:::question Q3. Why must an ObjectId be converted?
**Answer:** It is a type of its own with 12 bytes and does not exist in JSON. In the API you use its text.
:::

:::question Q4. How do you prevent injection in MongoDB?
**Answer:** Check input with Pydantic, so that a text field can only be a text and never an object with operators such as `$ne`.
:::

:::question Q5. Why is $inc better than reading, adding and writing?
**Answer:** The database does it in one step. With reading and writing, two requests at the same time could lose one change.
:::

:::exercise Model a blog
Posts, authors, comments, tags. What do you embed and what do you refer to?

**Solution**

Tags: embed, a short list of texts. Author: store the ID and a copy of the name for display (names rarely change). Comments: an own collection with `post_id`, because they grow without limit and are loaded page by page. Many blogs also embed the newest three comments for the overview.
:::

:::exercise An index
The most frequent query is "paid orders of a customer, newest first". Which index?

**Solution**

```python norun
await db.orders.create_index([("customer.id", 1), ("status", 1), ("created", -1)])
```

First the fields with "equal", then the field for sorting. The result comes out of the index already sorted. The rule is the same as in SQL databases. Check with `explain()` whether you see `IXSCAN` and not `COLLSCAN`.
:::

:::remember
- Documents hold what is read together.
- One `AsyncMongoClient` for the app.
- `$set`, `$inc`, `$push` change parts in one step.
- Lists must not grow without limit.
- Strict Pydantic models keep operators out of filters.
:::
