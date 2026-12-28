# Project: A Shop API

:::goals
- Build an API with users, products and orders on a real database
- Combine login, permissions, transactions, cursors and idempotency
- Test the critical places
- Read a larger program with ease
:::

## The task

:::eli10 The whole restaurant
So far you have learned to cook single dishes. Now you open the restaurant: guests come in, order, pay, and the kitchen must never sell the same last piece of cake twice.
:::

```mermaid
erDiagram
  USERS ||--o{ ORDERS : places
  ORDERS ||--|{ ORDER_ITEMS : contains
  PRODUCTS ||--o{ ORDER_ITEMS : "is in"
  USERS {
    int id PK
    text email UK
    text password_hash
    bool is_admin
  }
  PRODUCTS {
    int id PK
    text name
    int cents
    int stock
  }
  ORDERS {
    int id PK
    int user_id FK
    text idempotency_key
    text status
    datetime created
  }
  ORDER_ITEMS {
    int order_id PK, FK
    int product_id PK, FK
    int quantity
    int unit_cents
  }
```

| Call | Who | Special |
|---|---|---|
| `POST /v1/users`, `POST /v1/token` | everybody | hash, same answer for all failures |
| `GET /v1/products` | everybody | cursor, search |
| `POST /v1/products` | admin | |
| `POST /v1/orders` | logged in | transaction, stock, idempotency key |
| `GET /v1/orders/{id}` | owner | 404 for others |
| `POST /v1/orders/{id}/cancel` | owner | only while new; stock comes back |

## Tables

```python norun
# app/models.py
class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(unique=True)
    password_hash: Mapped[str]
    is_admin: Mapped[bool] = mapped_column(server_default=false())

class Product(Base):
    __tablename__ = "products"
    __table_args__ = (CheckConstraint("stock >= 0", name="stock"),
                      CheckConstraint("cents >= 0", name="cents"))
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(unique=True)
    cents: Mapped[int]
    stock: Mapped[int]

class Order(Base):
    __tablename__ = "orders"
    __table_args__ = (UniqueConstraint("user_id", "idempotency_key"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    idempotency_key: Mapped[str]
    status: Mapped[str] = mapped_column(server_default="new")
    created: Mapped[datetime] = mapped_column(server_default=func.now())
    items: Mapped[list["OrderItem"]] = relationship(cascade="all, delete-orphan")
```

Even if the code has a bug, the database never lets the stock fall below zero.

## The heart: placing an order

This part is complete and runs. It is the most difficult one, because three things can go wrong at the same time: not enough stock, the same request twice, and two customers for the last piece.

```python local
import asyncio
from sqlalchemy import CheckConstraint, ForeignKey, UniqueConstraint, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship, selectinload

class Base(DeclarativeBase): pass

class Product(Base):
    __tablename__ = "products"
    __table_args__ = (CheckConstraint("stock >= 0"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str]
    cents: Mapped[int]
    stock: Mapped[int]

class Order(Base):
    __tablename__ = "orders"
    __table_args__ = (UniqueConstraint("user_id", "idempotency_key"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int]
    idempotency_key: Mapped[str]
    status: Mapped[str] = mapped_column(default="new")
    items: Mapped[list["OrderItem"]] = relationship(cascade="all, delete-orphan")

    @property
    def total(self) -> int:
        return sum(i.quantity * i.unit_cents for i in self.items)

class OrderItem(Base):
    __tablename__ = "order_items"
    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id"), primary_key=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), primary_key=True)
    quantity: Mapped[int]
    unit_cents: Mapped[int]

class ShopError(Exception): ...
class OutOfStock(ShopError): ...
class NotFound(ShopError): ...
class WrongState(ShopError): ...

async def find_by_key(s: AsyncSession, user_id: int, key: str) -> Order | None:
    return await s.scalar(select(Order).options(selectinload(Order.items))
                          .where(Order.user_id == user_id, Order.idempotency_key == key))

async def place_order(s: AsyncSession, user_id: int, key: str, wanted: dict[int, int]) -> Order:
    if existing := await find_by_key(s, user_id, key):
        return existing
    order = Order(user_id=user_id, idempotency_key=key, items=[])
    s.add(order)
    try:
        await s.flush()                                    # the UNIQUE rule decides who is first
    except IntegrityError:
        await s.rollback()
        return await find_by_key(s, user_id, key)

    for product_id in sorted(wanted):                      # same order for all: no deadlock
        quantity = wanted[product_id]
        row = (await s.execute(
            update(Product)
            .where(Product.id == product_id, Product.stock >= quantity)
            .values(stock=Product.stock - quantity)
            .returning(Product.cents))).first()
        if row is None:
            await s.rollback()                             # also takes back earlier items
            exists = await s.scalar(select(Product.name).where(Product.id == product_id))
            raise OutOfStock(exists) if exists else NotFound(f"product {product_id}")
        order.items.append(OrderItem(product_id=product_id, quantity=quantity, unit_cents=row.cents))
    await s.commit()
    return order

async def cancel(s: AsyncSession, user_id: int, order_id: int) -> None:
    changed = await s.scalar(
        update(Order)
        .where(Order.id == order_id, Order.user_id == user_id, Order.status == "new")
        .values(status="cancelled").returning(Order.id))
    if changed is None:
        await s.rollback()
        mine = await s.scalar(select(Order.id).where(Order.id == order_id, Order.user_id == user_id))
        raise WrongState("too late to cancel") if mine else NotFound(f"order {order_id}")
    for item in await s.scalars(select(OrderItem).where(OrderItem.order_id == order_id)):
        await s.execute(update(Product).where(Product.id == item.product_id)
                        .values(stock=Product.stock + item.quantity))
    await s.commit()

async def main():
    engine = create_async_engine("sqlite+aiosqlite:///shop.db", connect_args={"timeout": 10})
    async with engine.begin() as c:
        await c.run_sync(Base.metadata.create_all)
    Sessions = async_sessionmaker(engine, expire_on_commit=False)
    async with Sessions() as s:
        s.add_all([Product(id=1, name="Tea", cents=350, stock=10), Product(id=2, name="Cake", cents=500, stock=1)])
        await s.commit()

        order = await place_order(s, 7, "k1", {1: 2, 2: 1})
        order_id = order.id                                # a rollback later expires the object
        again = await place_order(s, 7, "k1", {1: 2, 2: 1})
        print("total", order.total, "| same order:", order_id == again.id)
        try:
            await place_order(s, 8, "k2", {1: 5, 2: 1})
        except OutOfStock as e:
            print("sold out:", e)
        print("stock", dict((await s.execute(select(Product.name, Product.stock))).all()))
        await cancel(s, 7, order_id)
        print("stock", dict((await s.execute(select(Product.name, Product.stock))).all()))
        for user in (7, 8):
            try:
                await cancel(s, user, order_id)
            except ShopError as e:
                print(type(e).__name__, e)

    async def buy(user):                                   # ten customers, one cake
        async with Sessions() as s:
            try:
                await place_order(s, user, "k", {2: 1})
                return "ok"
            except OutOfStock:
                return "sold out"
    results = await asyncio.gather(*(buy(u) for u in range(10, 20)))
    print("cake:", results.count("ok"), "sold,", results.count("sold out"), "too late")
    await engine.dispose()

asyncio.run(main())
```

```text
total 1200 | same order: True
sold out: Cake
stock {'Tea': 8, 'Cake': 0}
stock {'Tea': 10, 'Cake': 1}
WrongState too late to cancel
NotFound order 1
cake: 1 sold, 9 too late
```

The last line is the proof: ten customers at the same moment, one cake, one sale. Take your time with this program. Everything in it has a reason:

| Line | Protects against |
|---|---|
| `UniqueConstraint(user_id, idempotency_key)` | the same request twice |
| `Product.stock >= quantity` inside the `UPDATE` | selling more than there is |
| `sorted(wanted)` | deadlocks between two orders |
| `rollback` before the error | half-finished orders |
| `Order.status == "new"` inside the `UPDATE` | cancelling twice, which would raise the stock twice |
| `unit_cents` from the database | a price invented by the client |

:::warning After a rollback
A rollback marks all loaded objects as out of date, even with `expire_on_commit=False`. Reading `order.id` afterwards would start a hidden query, and async code answers with `MissingGreenlet`. So keep simple values such as the ID in a variable.
:::

## The route

The rules are finished, so the route only translates:

```python norun
@router.post("/orders", status_code=201)
async def create_order(
    data: OrderCreate, user: CurrentUser, session: Session, response: Response,
    idempotency_key: Annotated[str, Header(min_length=8, max_length=64)],
) -> OrderOut:
    wanted = {i.product_id: i.quantity for i in data.items}
    order = await service.place_order(session, user.id, idempotency_key, wanted)
    response.headers["Location"] = f"/v1/orders/{order.id}"
    return order

ERRORS = {NotFound: (404, "not_found"), OutOfStock: (409, "out_of_stock"), WrongState: (409, "wrong_state")}

@app.exception_handler(ShopError)
async def shop_error(request: Request, error: ShopError):
    status, code = ERRORS[type(error)]
    return JSONResponse({"code": code, "detail": str(error)}, status)
```

## What you could add

1. A payment: status `new` → `paid` through a signed webhook, with the outbox for the invoice.
2. `GET /v1/products` with a cursor and a cache of 30 seconds.
3. A rate limit on `/token`.
4. An admin route that lists orders with filters.
5. Volume 3 puts all of it on a server.

## Practice

:::question Q1. Why flush the order before the stock is changed?
**Answer:** The `UNIQUE` rule then decides at once which of two equal requests is the first. The second one stops before it has touched the stock.
:::

:::question Q2. What happens to the tea if the cake is sold out?
**Answer:** The rollback takes back everything in this transaction, including the tea that was already deducted and the order itself.
:::

:::question Q3. Why are the products processed in the order of their ID?
**Answer:** Two orders with the same products then lock the rows in the same order. Otherwise each could hold what the other one needs: a deadlock.
:::

:::question Q4. Why does cancel have the status in the WHERE condition?
**Answer:** Only one of two simultaneous cancellations changes the row. The second finds no order with status "new", so the stock is not raised twice.
:::

:::question Q5. Where does the price in the order come from?
**Answer:** From the `RETURNING` of the product's update, so from the database at the moment of the sale.
:::

:::exercise The payment webhook
The payment provider calls `POST /webhooks/payments` with `{"event_id": "e1", "order_id": 5, "type": "paid"}`, possibly several times. Describe the handling.

**Solution**

1. Check the signature over the raw body, else 401. 2. In one transaction: insert `event_id` into a table with a `UNIQUE` rule; if it exists already, answer 200 and do nothing. 3. `UPDATE orders SET status = 'paid' WHERE id = 5 AND status = 'new'`. 4. If no row changed (for example, the order was cancelled in the meantime), write a job "check refund". 5. Write "send the invoice" into the outbox. 6. Commit, then 200. If anything fails, answer 500: the provider will send it again.
:::

:::exercise Reports for the boss
Write the query for "sales per day in the last 30 days, without cancelled orders" in SQL for PostgreSQL. Days without sales should appear with 0.

**Solution**

```sql norun
SELECT d::date AS day, COALESCE(SUM(i.quantity * i.unit_cents), 0) AS cents
FROM generate_series(current_date - 29, current_date, interval '1 day') AS d
LEFT JOIN orders o ON o.created >= d AND o.created < d + interval '1 day'
                  AND o.status <> 'cancelled'
LEFT JOIN order_items i ON i.order_id = o.id
GROUP BY d ORDER BY d;
```

`generate_series` creates the days, and `LEFT JOIN` keeps those without orders. The condition on the status belongs into the `ON` part; in `WHERE` it would remove the empty days again.
:::

:::remember
- Put conditions inside the `UPDATE`, and rules into the database.
- One transaction for the whole order; roll back before you report an error.
- The idempotency key is saved together with the order.
- Lock in the same order everywhere.
- The route translates, the service decides, the database guards.
:::
