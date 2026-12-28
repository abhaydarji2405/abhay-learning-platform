# Amazon: Products, Stock and Orders

:::goals
- Model very different products and their variants
- Sell without selling too much
- Freeze an order as it was at the time of buying
- Handle several sellers and warehouses
:::

## What can it do?

Customers search for products, look at variants (size, colour), put them into the cart, order and rate. Several sellers offer the same product. Goods lie in several warehouses. We leave out: advertising, subscriptions.

:::eli10 The giant department store
In the store there are socks, books and fridges. A book has an author, a fridge does not. The same book is offered by three stalls at different prices. And when you pay, the cashier writes down exactly what you bought and at which price. If the book costs less tomorrow, your receipt does not change.
:::

```mermaid
erDiagram
  CATEGORIES ||--o{ PRODUCTS : ""
  PRODUCTS ||--|{ VARIANTS : "size, colour"
  VARIANTS ||--o{ OFFERS : ""
  SELLERS ||--o{ OFFERS : ""
  VARIANTS ||--o{ STOCK : ""
  WAREHOUSES ||--o{ STOCK : ""
  CUSTOMERS ||--o{ ORDERS : ""
  ORDERS ||--|{ ORDER_ITEMS : ""
  ORDERS ||--o{ SHIPMENTS : ""
  ORDERS ||--o{ PAYMENTS : ""
```

## Product, variant, offer

Three things that beginners put into one table:

- **Product**: "T-shirt Mountain" with description and pictures.
- **Variant** (SKU): "T-shirt Mountain, blue, M". This is what lies on the shelf and is scanned.
- **Offer**: "seller 5 sells this variant for 19.90".

What differs from product to product goes into `jsonb`:

```sql
-- db: empty
CREATE TABLE products (id int PRIMARY KEY, name text NOT NULL, attributes jsonb NOT NULL DEFAULT '{}');
CREATE TABLE variants (id int PRIMARY KEY, product_id int NOT NULL REFERENCES products, sku text NOT NULL UNIQUE, options jsonb NOT NULL);
CREATE TABLE offers (
  id int PRIMARY KEY, variant_id int NOT NULL REFERENCES variants, seller_id int NOT NULL,
  price_cents int NOT NULL CHECK (price_cents > 0), is_active boolean NOT NULL DEFAULT true, UNIQUE (variant_id, seller_id)
);
CREATE TABLE stock (
  variant_id int REFERENCES variants, warehouse_id int, on_hand int NOT NULL CHECK (on_hand >= 0),
  reserved int NOT NULL DEFAULT 0, PRIMARY KEY (variant_id, warehouse_id), CHECK (reserved BETWEEN 0 AND on_hand)
);
INSERT INTO products VALUES (1, 'T-shirt Mountain', '{"material": "cotton"}'), (2, 'Tent Peak', '{"persons": 2, "weight_g": 1900}');
INSERT INTO variants VALUES (11, 1, 'TS-BL-M', '{"color": "blue", "size": "M"}'), (12, 1, 'TS-BL-L', '{"color": "blue", "size": "L"}'), (21, 2, 'TE-2', '{}');
INSERT INTO offers VALUES (1, 11, 5, 1990), (2, 11, 6, 1890), (3, 12, 5, 1990), (4, 21, 5, 24900);
INSERT INTO stock VALUES (11, 1, 3, 0), (11, 2, 1, 0), (12, 1, 0, 0), (21, 1, 2, 0);

-- product page: each variant with its best offer and what is available
SELECT v.sku, v.options->>'size' AS size, o.price_cents, o.seller_id, coalesce(s.free, 0) AS free
FROM variants v
LEFT JOIN LATERAL (SELECT price_cents, seller_id FROM offers WHERE variant_id = v.id AND is_active ORDER BY price_cents LIMIT 1) o ON true
LEFT JOIN LATERAL (SELECT sum(on_hand - reserved) AS free FROM stock WHERE variant_id = v.id) s ON true
WHERE v.product_id = 1 ORDER BY v.sku;

SELECT name FROM products WHERE attributes @> '{"persons": 2}';
```

```text
   sku   | size | price_cents | seller_id | free
---------+------+-------------+-----------+------
 TS-BL-L | L    |        1990 |         5 |    0
 TS-BL-M | M    |        1890 |         6 |    4
(2 rows)

   name
-----------
 Tent Peak
(1 row)
```

## Reserving stock

If you reduced the stock only when paying, customers could pay for something that no longer exists. If you reduced it when putting it into the cart, abandoned carts would block everything. The middle way: **reserve** when the order begins, for 15 minutes.

```mermaid
stateDiagram-v2
  [*] --> reserved: order begins
  reserved --> sold: paid, on_hand and reserved go down
  reserved --> released: time is over or cancelled
```

```sql
-- db: empty
CREATE TABLE stock (variant_id int, warehouse_id int, on_hand int NOT NULL, reserved int NOT NULL DEFAULT 0,
                    PRIMARY KEY (variant_id, warehouse_id), CHECK (reserved BETWEEN 0 AND on_hand));
INSERT INTO stock VALUES (11, 1, 3, 0), (11, 2, 1, 0);

UPDATE stock SET reserved = reserved + 2 WHERE variant_id = 11 AND warehouse_id = 1 AND on_hand - reserved >= 2 RETURNING *;
UPDATE stock SET reserved = reserved + 2 WHERE variant_id = 11 AND warehouse_id = 1 AND on_hand - reserved >= 2 RETURNING *;

-- paid: the goods leave the warehouse
UPDATE stock SET on_hand = on_hand - 2, reserved = reserved - 2 WHERE variant_id = 11 AND warehouse_id = 1 RETURNING *;
```

```text
 variant_id | warehouse_id | on_hand | reserved
------------+--------------+---------+----------
         11 |            1 |       3 |        2
(1 row)

 variant_id | warehouse_id | on_hand | reserved
------------+--------------+---------+----------
(0 rows)

 variant_id | warehouse_id | on_hand | reserved
------------+--------------+---------+----------
         11 |            1 |       1 |        0
(1 row)
```

The second customer gets no row: not enough free ones. With several articles, always reserve in the same order (sorted by `variant_id`), otherwise there are deadlocks.

In a big sale, ten thousand people want the same row. Then a queue in front of it helps, or splitting the stock into several rows ("ten boxes of 100 pieces").

## The order is a photograph

```sql norun
CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT uuidv7(), customer_id bigint NOT NULL REFERENCES customers,
  status text NOT NULL, currency char(3) NOT NULL,
  shipping_address jsonb NOT NULL,                 -- a COPY, not a reference
  items_cents bigint NOT NULL, shipping_cents bigint NOT NULL, tax_cents bigint NOT NULL, total_cents bigint NOT NULL,
  placed_at timestamptz NOT NULL DEFAULT now(),
  CHECK (total_cents = items_cents + shipping_cents + tax_cents)
);
CREATE TABLE order_items (
  order_id uuid REFERENCES orders ON DELETE CASCADE, line smallint,
  offer_id bigint NOT NULL, sku text NOT NULL,
  title text NOT NULL, unit_cents int NOT NULL, tax_rate numeric(5, 4) NOT NULL,    -- copies as well
  quantity int NOT NULL CHECK (quantity > 0), PRIMARY KEY (order_id, line)
);
```

Name, price, tax rate and address are copied. If the customer moves, old orders still show where the parcel really went.

One order can become several parcels: `shipments (id, order_id, carrier, tracking_code)` and `shipment_items (shipment_id, line, quantity)`. And several payments: a voucher and a card, or a refund.

## From cart to parcel

```mermaid
sequenceDiagram
  participant C as Customer
  participant O as Orders
  participant S as Stock
  participant P as Payment
  C->>O: place order, Idempotency-Key
  O->>S: reserve
  O->>P: charge the card
  alt works
    P-->>O: paid
    O->>S: sold
    O-->>C: confirmed, mail through the outbox
  else declined
    O->>S: release
    O-->>C: please choose another way to pay
  end
```

In a small shop, all this is one database and one program. In a very big one, they are separate services, and the chain is a **saga** with counter-steps.

## How much?

Looking happens a hundred times more often than buying. Product pages come from caches and a search engine; the database of the orders gets only purchases. Even 20 million orders per day are only 230 per second. Shard key of the orders: the customer. The cart is simple: key → content. For such data, Amazon developed a store named *Dynamo* and described it in a well-known paper in 2007. The cloud service DynamoDB grew out of these ideas.

## Practice

:::question Q1. What is the difference between product, variant and offer?
**Answer:** The product is the description, the variant the thing that can be bought and counted (size, colour), and the offer the price of one seller for it.
:::

:::question Q2. Why are there on_hand and reserved?
**Answer:** `on_hand` is what lies on the shelf. `reserved` is promised to somebody but not yet paid. Free = the difference.
:::

:::question Q3. Why is the address copied into the order?
**Answer:** The order documents what happened. If the customer changes their address, old orders must not change.
:::

:::question Q4. Where do you put the number of persons of a tent and the author of a book?
**Answer:** In `attributes jsonb` with a GIN index, because every kind of product has other properties. What all have in common gets real columns.
:::

:::question Q5. How do you avoid deadlocks when reserving several articles?
**Answer:** Always lock them in the same order, for example sorted by `variant_id`.
:::

:::exercise Abandoned orders
Reservations are to end after 15 minutes. How?

**Solution**

Table `reservations (id, order_id, variant_id, warehouse_id, quantity, expires_at, released_at)`. A job every minute: take expired ones with `FOR UPDATE SKIP LOCKED`, reduce `stock.reserved`, set `released_at`, all in one transaction. If the payment arrives late, the order must check whether the reservation still exists, and otherwise reserve again or pay the money back.
:::

:::exercise "Customers also bought"
How do you calculate it from the orders?

**Solution**

```sql
SELECT p.name, count(*) AS together
FROM order_items a JOIN order_items b ON b.order_id = a.order_id AND b.product_id <> a.product_id
JOIN products p ON p.id = b.product_id
WHERE a.product_id = 1
GROUP BY p.id ORDER BY together DESC, p.name LIMIT 3;
```

```text
        name         | together
---------------------+----------
 Mechanical Keyboard |        1
 USB-C Cable         |        1
(2 rows)
```

With millions of orders, a job calculates this at night and stores the best ten for each product in a table. Popular products are divided by their general frequency, otherwise the same bestseller appears everywhere.
:::

:::remember
- Product, variant and offer are three things.
- Reserve, then sell or release, always with a condition.
- An order is a photograph: copy name, price, tax and address.
- `jsonb` for the properties that differ.
- Looking and buying need different tools.
:::
