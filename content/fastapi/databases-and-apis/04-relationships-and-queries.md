# Relationships and Better Queries

:::goals
- Model one-to-many and many-to-many
- Load related rows without the N+1 problem
- Send nested JSON
- Join, filter and count over several tables
:::

## Tables that belong together

:::eli10 Name tags on coats
In a kindergarten, each coat has a tag with the number of a child. The child does not carry a list of coats. If you want to find all coats of child 7, you look at the tags. A foreign key is such a tag: the "many" side carries it.
:::

```mermaid
erDiagram
  CUSTOMERS ||--o{ ORDERS : places
  ORDERS ||--|{ ORDER_ITEMS : contains
  PRODUCTS ||--o{ ORDER_ITEMS : "is in"
  CUSTOMERS {
    int id PK
    text name
  }
  ORDERS {
    int id PK
    int customer_id FK
    text status
  }
  ORDER_ITEMS {
    int order_id PK, FK
    int product_id PK, FK
    int quantity
    int unit_cents
  }
  PRODUCTS {
    int id PK
    text name
    int cents
  }
```

An order has many products, and a product is in many orders. Such a many-to-many relation needs a table in between: `order_items`. It also keeps the price **at the time of the order**.

## In SQLAlchemy

```python local
from sqlalchemy import ForeignKey, create_engine, event, select
from sqlalchemy.orm import (DeclarativeBase, Mapped, Session, joinedload, mapped_column,
                            relationship, selectinload)

class Base(DeclarativeBase): pass

class Customer(Base):
    __tablename__ = "customers"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str]
    orders: Mapped[list["Order"]] = relationship(back_populates="customer")

class Product(Base):
    __tablename__ = "products"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str]
    cents: Mapped[int]

class Order(Base):
    __tablename__ = "orders"
    id: Mapped[int] = mapped_column(primary_key=True)
    customer_id: Mapped[int] = mapped_column(ForeignKey("customers.id"), index=True)
    customer: Mapped[Customer] = relationship(back_populates="orders")
    items: Mapped[list["OrderItem"]] = relationship(cascade="all, delete-orphan")

class OrderItem(Base):
    __tablename__ = "order_items"
    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id", ondelete="CASCADE"), primary_key=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), primary_key=True)
    quantity: Mapped[int]
    unit_cents: Mapped[int]
    product: Mapped[Product] = relationship()

engine = create_engine("sqlite://")
Base.metadata.create_all(engine)

with Session(engine) as s:
    tea, mug = Product(name="Tea", cents=350), Product(name="Mug", cents=900)
    for name in ["Ana", "Bo", "Cy"]:
        order = Order(items=[OrderItem(product=p, quantity=2, unit_cents=p.cents) for p in (tea, mug)])
        s.add(Customer(name=name, orders=[order]))
    s.commit()

queries = []
event.listen(engine, "before_cursor_execute", lambda *a: queries.append(a[2]))

def measure(label, options):
    queries.clear()
    with Session(engine) as s:
        for o in s.scalars(select(Order).options(*options)):
            text = o.customer.name + str([i.product.name for i in o.items])
    print(f"{label}: {len(queries)} queries")

measure("lazy", [])
measure("eager", [joinedload(Order.customer),
                  selectinload(Order.items).joinedload(OrderItem.product)])
```

```text
lazy: 9 queries
eager: 2 queries
```

With three orders the difference looks small. With 100 orders, "lazy" needs hundreds of queries, and "eager" still two. This is the **N+1 problem**, the most frequent reason for slow APIs.

| Loader | How | For |
|---|---|---|
| `joinedload` | one query with a JOIN | the "one" side: `order.customer` |
| `selectinload` | a second query with `WHERE id IN (…)` | the "many" side: `order.items` |
| `raiseload("*")` | error instead of a hidden query | to find forgotten places |

In async code, lazy loading does not work at all: you get the error `MissingGreenlet`. So you **must** say what you want to load. That is a good thing.

## Nested JSON

```python local
from pydantic import BaseModel, ConfigDict, computed_field

class Out(BaseModel):
    model_config = ConfigDict(from_attributes=True)

class ProductOut(Out):
    id: int
    name: str

class ItemOut(Out):
    product: ProductOut
    quantity: int
    unit_cents: int

class OrderOut(Out):
    id: int
    items: list[ItemOut]

    @computed_field
    @property
    def total(self) -> int:
        return sum(i.quantity * i.unit_cents for i in self.items)

class Fake:                                 # stands for the SQLAlchemy objects
    def __init__(self, **k): self.__dict__ |= k

order = Fake(id=1, items=[Fake(quantity=2, unit_cents=350, product=Fake(id=1, name="Tea"))])
print(OrderOut.model_validate(order).model_dump_json(indent=2))
```

```text
{
  "id": 1,
  "items": [
    {
      "product": {
        "id": 1,
        "name": "Tea"
      },
      "quantity": 2,
      "unit_cents": 350
    }
  ],
  "total": 700
}
```

The route is only `return await session.scalar(select(Order).options(...).where(Order.id == order_id))` with the return type `OrderOut`.

## Create an order in one transaction

```python norun
async def place_order(session: AsyncSession, customer_id: int, wanted: dict[int, int]) -> Order:
    ids = sorted(wanted)                                   # always the same order: no deadlock
    rows = await session.scalars(
        select(Product).where(Product.id.in_(ids)).order_by(Product.id).with_for_update())
    products = {p.id: p for p in rows}
    if missing := set(ids) - products.keys():
        raise NotFound(f"unknown products: {sorted(missing)}")

    order = Order(customer_id=customer_id, status="new")
    for product_id, quantity in wanted.items():
        product = products[product_id]
        if product.stock < quantity:
            raise OutOfStock(product.name)
        product.stock -= quantity
        order.items.append(OrderItem(product=product, quantity=quantity, unit_cents=product.cents))
    session.add(order)
    await session.commit()
    return order
```

`with_for_update()` locks the rows until the commit. Nobody else can sell the same last piece in the meantime. The price comes from the **database**, never from the client.

## Join and count

```python local
from sqlalchemy import ForeignKey, create_engine, func, select
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column

class Base(DeclarativeBase): pass
class Customer(Base):
    __tablename__ = "customers"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str]
class Order(Base):
    __tablename__ = "orders"
    id: Mapped[int] = mapped_column(primary_key=True)
    customer_id: Mapped[int] = mapped_column(ForeignKey("customers.id"))
    cents: Mapped[int]

engine = create_engine("sqlite://")
Base.metadata.create_all(engine)
with Session(engine) as s:
    s.add_all([Customer(id=1, name="Ana"), Customer(id=2, name="Bo")])
    s.flush()
    s.add_all([Order(customer_id=1, cents=500), Order(customer_id=1, cents=700)])
    s.flush()
    q = (select(Customer.name, func.count(Order.id).label("orders"),
                func.coalesce(func.sum(Order.cents), 0).label("cents"))
         .outerjoin(Order, Order.customer_id == Customer.id)
         .group_by(Customer.id)
         .order_by(Customer.name))
    print([row._asdict() for row in s.execute(q)])
```

```text
[{'name': 'Ana', 'orders': 2, 'cents': 1200}, {'name': 'Bo', 'orders': 0, 'cents': 0}]
```

`outerjoin` also shows customers without orders. `join` would leave Bo out.

:::tip An index for each foreign key
PostgreSQL creates an index for primary keys and `UNIQUE`, but not for foreign keys. Without `index=True`, "all orders of this customer" searches the whole table.
:::

## Practice

:::question Q1. Where does the foreign key stand in a one-to-many relation?
**Answer:** On the "many" side. Each order holds the `customer_id`.
:::

:::question Q2. What is the N+1 problem?
**Answer:** One query loads N rows, and then one more query runs for each row, for example for the customer of each order. Load the related data together, with `joinedload` or `selectinload`.
:::

:::question Q3. Why does order_items store unit_cents?
**Answer:** The price of a product changes later. The order must keep the price that the customer paid.
:::

:::question Q4. joinedload or selectinload for order.items?
**Answer:** `selectinload`. A join would repeat the order's columns for each item, and several lists at once would multiply.
:::

:::question Q5. What does with_for_update do?
**Answer:** It locks the selected rows until the end of the transaction. Others who want to change them must wait.
:::

:::exercise Tags for notes
A note has many tags, and a tag belongs to many notes. Write the models and find all notes with the tag "work".

**Solution**

```python local
from sqlalchemy import Column, ForeignKey, Table, create_engine, select
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, relationship

class Base(DeclarativeBase): pass

note_tags = Table("note_tags", Base.metadata,
    Column("note_id", ForeignKey("notes.id", ondelete="CASCADE"), primary_key=True),
    Column("tag_id", ForeignKey("tags.id"), primary_key=True, index=True))

class Tag(Base):
    __tablename__ = "tags"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(unique=True)

class Note(Base):
    __tablename__ = "notes"
    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str]
    tags: Mapped[list[Tag]] = relationship(secondary=note_tags)

engine = create_engine("sqlite://")
Base.metadata.create_all(engine)
with Session(engine) as s:
    work, home = Tag(name="work"), Tag(name="home")
    s.add_all([Note(title="Report", tags=[work]), Note(title="Plan", tags=[work, home]),
               Note(title="Tea", tags=[home])])
    s.flush()
    q = select(Note.title).where(Note.tags.any(Tag.name == "work")).order_by(Note.title)
    print(s.scalars(q).all())
```

```text
['Plan', 'Report']
```

If the table in between has no columns of its own, `secondary` is enough. With extra columns, such as a quantity, make it a class.
:::

:::exercise Find the hidden queries
This route is slow with 50 posts. Why, and what do you change?

```python norun
posts = (await session.scalars(select(Post).limit(50))).all()
return [{"title": p.title, "author": p.author.name, "comments": len(p.comments)} for p in posts]
```

**Solution**

For each post, `author` and `comments` are loaded: 1 + 50 + 50 queries (and in async code it fails at once). In addition, all comments are loaded only to count them.

```python norun
q = (select(Post.title, User.name, func.count(Comment.id))
     .join(User, User.id == Post.author_id)
     .outerjoin(Comment, Comment.post_id == Post.id)
     .group_by(Post.id, User.name)
     .limit(50))
rows = (await session.execute(q)).all()
```

One query, and the database counts.
:::

:::remember
- The "many" side carries the foreign key, with an index.
- Many-to-many needs a table in between.
- Say what you want to load: `joinedload` for one, `selectinload` for many.
- Lock rows with `with_for_update` when stock or money is concerned.
- Prices and totals come from the server, not from the client.
:::
