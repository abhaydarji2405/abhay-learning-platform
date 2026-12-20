# Modeling Projects and Problem Statements

:::goals
- Turn a written product brief into requirements, an ER diagram and a schema, step by step
- Enforce business rules with keys, CHECKs, partial unique indexes, composite foreign keys and exclusion constraints
- Model product variants and multi-warehouse inventory without overselling
- Design a ride-sharing trip lifecycle and a social feed with follows, likes and keyset pagination
- Prevent double booking in a hotel system with range types and an exclusion constraint
- Build a multi-tenant invoicing schema with gap-free numbering per tenant and an aging report
- Discuss the trade-offs of each design the way a senior engineer would
:::

This chapter brings the whole volume together. Each project starts from a product brief, the
kind of document you get from a product manager, and walks through the same steps:

1. **Requirements**: what must the system store and guarantee?
2. **ER diagram**: the entities and how they relate (Chapter 5).
3. **Tables and constraints**: the schema, with every rule the database can enforce.
4. **Sample data**: small, realistic, including the awkward cases.
5. **The hard queries**: the questions the product actually asks.
6. **Trade-offs**: what we chose, what we gave up, and what would change at scale.

Every project is **one self-contained runnable block**: it creates its own empty schema, loads
data, tries to break the rules (those statements fail on purpose, which is why the blocks say
`-- expect: error`) and runs the hard queries. Comments inside the block number each query, and
the text after the output walks through them.

:::eli10 Building a house from a plan
Before builders pour concrete, an architect listens to the family ("we need three bedrooms, a big
kitchen, and the baby's room near ours"), draws a plan, and checks the plan against every wish.
Fixing a line on paper is cheap; moving a wall later is not. Modeling a database is the same:
listen, draw, check, then build.
:::

## Project 1: E-commerce with variants and inventory

### The brief

> We sell clothing and accessories. A T-shirt comes in colours and sizes, and each combination
> (Red / M) has its own SKU, price and stock. Some products have no options at all. We ship from
> two warehouses. When a customer checks out, we reserve stock so two customers cannot buy the
> last item. Merchandisers need to see which colour/size combinations we don't offer yet.

### Requirements

- A **product** (Classic Tee) has zero or more **options** (Color, Size) shown in a fixed order.
- Each option has **values** (Red, Blue; S, M, L).
- A **variant** is one sellable combination with a unique **SKU** and its own price. A variant
  has **at most one value per option**, and only values of that option.
- **Inventory** is tracked per variant per warehouse: units on hand and units reserved. Reserved
  can never exceed on hand, and neither can be negative.
- Reserving stock must be safe under concurrency.

### ER diagram

```mermaid
erDiagram
  PRODUCTS ||--o{ PRODUCT_OPTIONS : "has"
  PRODUCT_OPTIONS ||--|{ OPTION_VALUES : "offers"
  PRODUCTS ||--|{ VARIANTS : "sold as"
  VARIANTS ||--o{ VARIANT_VALUES : "is described by"
  OPTION_VALUES ||--o{ VARIANT_VALUES : "used in"
  VARIANTS ||--o{ INVENTORY : "stocked as"
  WAREHOUSES ||--o{ INVENTORY : "holds"
  VARIANTS {
    int id PK
    int product_id FK
    text sku
    numeric price
  }
  VARIANT_VALUES {
    int variant_id PK
    int option_id PK
    int option_value_id FK
  }
  INVENTORY {
    int variant_id PK
    int warehouse_id PK
    int on_hand
    int reserved
  }
```

### Design decisions

- `variant_values` has the primary key `(variant_id, option_id)`: a variant can have only **one**
  value per option. Its foreign key `(option_id, option_value_id)` points to
  `option_values (option_id, id)`, so the value **must belong to that option**: you cannot label
  a variant's Color as "M". This composite-key trick (Chapter 8) replaces an application check.
- `inventory` holds two counters with three CHECKs. Reserving is a single conditional `UPDATE`
  (Chapter 12), so concurrent checkouts queue on the row lock and the condition is re-checked.
- A product without options gets one variant with no `variant_values` rows.

### Schema, data and hard queries

```sql
-- db: empty
-- expect: error
CREATE TABLE products (
  id   int  GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL,
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]+$')
);
CREATE TABLE product_options (
  id         int  GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id int  NOT NULL REFERENCES products ON DELETE CASCADE,
  name       text NOT NULL,
  position   int  NOT NULL,
  UNIQUE (product_id, name),
  UNIQUE (product_id, position)
);
CREATE TABLE option_values (
  id        int  GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  option_id int  NOT NULL REFERENCES product_options ON DELETE CASCADE,
  value     text NOT NULL,
  UNIQUE (option_id, value),
  UNIQUE (option_id, id)                 -- target of the composite foreign key below
);
CREATE TABLE variants (
  id         int  GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id int  NOT NULL REFERENCES products ON DELETE CASCADE,
  sku        text NOT NULL UNIQUE,
  price      numeric(10,2) NOT NULL CHECK (price > 0),
  is_active  boolean NOT NULL DEFAULT true
);
CREATE TABLE variant_values (
  variant_id      int NOT NULL REFERENCES variants ON DELETE CASCADE,
  option_id       int NOT NULL,
  option_value_id int NOT NULL,
  PRIMARY KEY (variant_id, option_id),                         -- one value per option
  FOREIGN KEY (option_id, option_value_id) REFERENCES option_values (option_id, id)
);
CREATE TABLE warehouses (id int PRIMARY KEY, code text NOT NULL UNIQUE, city text NOT NULL);
CREATE TABLE inventory (
  variant_id   int NOT NULL REFERENCES variants ON DELETE CASCADE,
  warehouse_id int NOT NULL REFERENCES warehouses,
  on_hand      int NOT NULL DEFAULT 0 CHECK (on_hand >= 0),
  reserved     int NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  CONSTRAINT reserved_within_on_hand CHECK (reserved <= on_hand),
  PRIMARY KEY (variant_id, warehouse_id)
);

-- sample data ------------------------------------------------------------------------
INSERT INTO products (name, slug) VALUES ('Classic Tee', 'classic-tee'),
                                         ('Canvas Tote', 'canvas-tote');
INSERT INTO product_options (product_id, name, position)
VALUES (1, 'Color', 1), (1, 'Size', 2);
INSERT INTO option_values (option_id, value) VALUES
  (1, 'Red'), (1, 'Blue'),                       -- ids 1, 2
  (2, 'S'), (2, 'M'), (2, 'L');                  -- ids 3, 4, 5
INSERT INTO variants (product_id, sku, price) VALUES
  (1, 'TEE-RED-S', 19.00), (1, 'TEE-RED-M', 19.00),
  (1, 'TEE-BLUE-M', 21.00), (1, 'TEE-BLUE-L', 21.00),
  (2, 'TOTE-STD', 15.00);
INSERT INTO variant_values VALUES
  (1, 1, 1), (1, 2, 3),   (2, 1, 1), (2, 2, 4),
  (3, 1, 2), (3, 2, 4),   (4, 1, 2), (4, 2, 5);
INSERT INTO warehouses VALUES (1, 'LON', 'London'), (2, 'MUM', 'Mumbai');
INSERT INTO inventory (variant_id, warehouse_id, on_hand, reserved) VALUES
  (1, 1, 10, 2), (1, 2, 5, 0), (2, 1, 0, 0), (3, 1, 4, 1), (3, 2, 6, 6),
  (4, 2, 8, 0), (5, 1, 30, 3);

-- rule tests: each of these must fail -----------------------------------------------
INSERT INTO variant_values VALUES (1, 2, 4);       -- a second Size for TEE-RED-S
INSERT INTO variant_values VALUES (5, 1, 4);       -- "M" is not a Color value
UPDATE inventory SET reserved = 11 WHERE variant_id = 1 AND warehouse_id = 1;

-- Q1: available to sell per variant, with a readable label
SELECT v.sku,
       p.name || COALESCE(' / ' || lbl.label, '') AS variant,
       stock.available
FROM variants AS v
JOIN products AS p ON p.id = v.product_id
LEFT JOIN LATERAL (
  SELECT string_agg(ov.value, ' / ' ORDER BY po.position) AS label
  FROM variant_values AS vv
  JOIN option_values AS ov   ON ov.id = vv.option_value_id
  JOIN product_options AS po ON po.id = vv.option_id
  WHERE vv.variant_id = v.id
) AS lbl ON true
LEFT JOIN LATERAL (
  SELECT COALESCE(sum(i.on_hand - i.reserved), 0) AS available
  FROM inventory AS i WHERE i.variant_id = v.id
) AS stock ON true
ORDER BY v.sku;

-- Q2: product listing card: price range and whether anything is buyable
SELECT p.name,
       min(v.price) AS from_price,
       max(v.price) AS to_price,
       COALESCE(bool_or(i.on_hand > i.reserved), false) AS in_stock
FROM products AS p
JOIN variants AS v ON v.product_id = p.id AND v.is_active
LEFT JOIN inventory AS i ON i.variant_id = v.id
GROUP BY p.id, p.name
ORDER BY p.name;

-- Q3: colour/size combinations of the Classic Tee we do not sell yet
SELECT c.value AS color, s.value AS size
FROM option_values AS c
JOIN product_options AS co
  ON co.id = c.option_id AND co.product_id = 1 AND co.name = 'Color'
CROSS JOIN option_values AS s
JOIN product_options AS so
  ON so.id = s.option_id AND so.product_id = 1 AND so.name = 'Size'
WHERE NOT EXISTS (
  SELECT 1
  FROM variant_values AS a
  JOIN variant_values AS b ON b.variant_id = a.variant_id
  WHERE a.option_value_id = c.id AND b.option_value_id = s.id
)
ORDER BY color, size;

-- Q4: reserve stock at checkout: 3 x TEE-BLUE-M from London, then 5 more (too many)
UPDATE inventory SET reserved = reserved + 3
WHERE variant_id = 3 AND warehouse_id = 1 AND on_hand - reserved >= 3
RETURNING variant_id, warehouse_id, on_hand, reserved;

UPDATE inventory SET reserved = reserved + 5
WHERE variant_id = 3 AND warehouse_id = 1 AND on_hand - reserved >= 5
RETURNING variant_id, warehouse_id, on_hand, reserved;
```

```text
ERROR:  duplicate key value violates unique constraint "variant_values_pkey"
DETAIL:  Key (variant_id, option_id)=(1, 2) already exists.

ERROR:  insert or update on table "variant_values" violates foreign key constraint "variant_values_option_id_option_value_id_fkey"
DETAIL:  Key (option_id, option_value_id)=(1, 4) is not present in table "option_values".

ERROR:  new row for relation "inventory" violates check constraint "reserved_within_on_hand"
DETAIL:  Failing row contains (1, 1, 10, 11).

    sku     |        variant         | available
------------+------------------------+-----------
 TEE-BLUE-L | Classic Tee / Blue / L |         8
 TEE-BLUE-M | Classic Tee / Blue / M |         3
 TEE-RED-M  | Classic Tee / Red / M  |         0
 TEE-RED-S  | Classic Tee / Red / S  |        13
 TOTE-STD   | Canvas Tote            |        27
(5 rows)

    name     | from_price | to_price | in_stock
-------------+------------+----------+----------
 Canvas Tote |      15.00 |    15.00 | t
 Classic Tee |      19.00 |    21.00 | t
(2 rows)

 color | size
-------+------
 Blue  | S
 Red   | L
(2 rows)

 variant_id | warehouse_id | on_hand | reserved
------------+--------------+---------+----------
          3 |            1 |       4 |        4
(1 row)

 variant_id | warehouse_id | on_hand | reserved
------------+--------------+---------+----------
(0 rows)
```

### Walking through it

- **Rule tests.** The second Size is refused by the primary key; "M" as a Color is refused by the
  composite foreign key; reserving more than on hand is refused by `reserved_within_on_hand`.
  Three business rules, zero application code.
- **Q1** uses two `LATERAL` subqueries instead of joining options and inventory directly. Joining
  both in one `GROUP BY` would multiply rows (two option values × two warehouses) and double the
  stock: the **fan-out** trap from Volume 1. Each lateral subquery aggregates on its own. Note
  TEE-BLUE-M: 3 available in London, 0 in Mumbai (all 6 reserved).
- **Q2** joins directly because `min`, `max` and `bool_or` are not affected by duplicated rows.
  Knowing *which* aggregates are fan-out-safe is a senior skill.
- **Q3** builds every Color × Size pair with a `CROSS JOIN` and keeps the pairs no variant has
  (an anti-join with `NOT EXISTS`): Blue/S and Red/L.
- **Q4** reserves stock with one conditional `UPDATE`. The first returns the updated row; the
  second returns **zero rows**, which the application reads as "not enough stock". Under
  concurrency, the second transaction waits for the row lock and then re-checks the condition
  against the committed value, so overselling is impossible.

### Trade-offs

- **Normalized options vs a `jsonb` attributes column.** The tables above enforce valid
  combinations and make "all red items" a simple join. A `variants.attributes jsonb` column
  (`{"color": "Red", "size": "M"}`) is simpler and flexible per category, but cannot stop
  `{"colour": "red"}` typos without CHECKs (Chapter 9). Many shops use normalized options for
  the options customers filter by, and `jsonb` for the long tail of specs.
- **Option ownership.** Nothing stops an option of product 2 being used on a variant of product
  1. Closing that hole means carrying `product_id` into `product_options`' key and into
  `variant_values` (more composite keys). Worth it if many teams write to these tables.
- **Counters vs a ledger.** `on_hand` is a counter, so you cannot see *why* it changed. Larger
  systems add an append-only `stock_movements` table (receipt, sale, return, adjustment) and
  treat `inventory` as a summary maintained by a trigger (Chapter 11) or rebuilt from the ledger.
- **Reservations that expire.** Real checkouts abandon carts. A `reservations(variant_id,
  warehouse_id, cart_id, qty, expires_at)` table plus a job that releases expired rows is more
  honest than a bare `reserved` counter.

## Project 2: A ride-sharing app

### The brief

> Riders request trips; a nearby driver accepts, picks the rider up and drops them off. A driver
> can only be on one trip at a time, and a rider can only have one open request. Drivers own one
> or more vehicles. After a trip, rider and driver rate each other. We pay drivers 80% of the
> fare weekly. Operations wants to see cancellation rates and how long pickups take per zone.

### Requirements

- **Trips** move through statuses: `requested → accepted → in_progress → completed`, or
  `cancelled` from the first two. Each step has a timestamp, and timestamps must be in order.
- A trip has a driver from `accepted` onwards, and the vehicle used must belong to that driver.
- At most **one active trip per driver** and **one open trip per rider**.
- A completed trip must have a fare and a completion time.
- Each trip can be rated **once by each side**, 1 to 5 stars.

### ER diagram

```mermaid
erDiagram
  RIDERS ||--o{ TRIPS : "requests"
  DRIVERS ||--o{ TRIPS : "drives"
  DRIVERS ||--|{ VEHICLES : "owns"
  VEHICLES ||--o{ TRIPS : "used for"
  TRIPS ||--o{ RATINGS : "receives"
  TRIPS {
    int id PK
    int rider_id FK
    int driver_id FK
    int vehicle_id FK
    text status
    timestamptz requested_at
    numeric fare
  }
  RATINGS {
    int trip_id PK
    text rated_by PK
    smallint stars
  }
```

### Design decisions

- **One wide `trips` table with a status column** and nullable timestamps per step. CHECK
  constraints tie columns to statuses (a completed trip has a fare). A CHECK that compares two
  timestamps passes when either is NULL, which is exactly right for steps that have not happened.
- **Partial unique indexes** express "at most one active trip per driver": the index only
  contains rows whose status is active (Chapter 8's pattern).
- **Composite foreign key** `(vehicle_id, driver_id) → vehicles (id, driver_id)` guarantees the
  vehicle belongs to the driver on that trip.
- `ratings` uses `(trip_id, rated_by)` as its key: one rating per side per trip.

### Schema, data and hard queries

```sql
-- db: empty
-- expect: error
CREATE TABLE riders  (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL);
CREATE TABLE drivers (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL);
CREATE TABLE vehicles (
  id        int  GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  driver_id int  NOT NULL REFERENCES drivers,
  plate     text NOT NULL UNIQUE,
  UNIQUE (id, driver_id)
);
CREATE TABLE trips (
  id           int  GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  rider_id     int  NOT NULL REFERENCES riders,
  driver_id    int  REFERENCES drivers,
  vehicle_id   int,
  pickup_zone  text NOT NULL,
  status       text NOT NULL DEFAULT 'requested' CHECK (status IN
                 ('requested', 'accepted', 'in_progress', 'completed', 'cancelled')),
  requested_at timestamptz NOT NULL,
  accepted_at  timestamptz,
  started_at   timestamptz,
  completed_at timestamptz,
  fare         numeric(8,2) CHECK (fare > 0),
  FOREIGN KEY (vehicle_id, driver_id) REFERENCES vehicles (id, driver_id),
  CONSTRAINT driver_when_accepted
    CHECK (status IN ('requested', 'cancelled') OR driver_id IS NOT NULL),
  CONSTRAINT completed_has_fare
    CHECK (status <> 'completed' OR (completed_at IS NOT NULL AND fare IS NOT NULL)),
  CONSTRAINT steps_in_order
    CHECK (accepted_at >= requested_at AND started_at >= accepted_at
           AND completed_at >= started_at)
);
CREATE UNIQUE INDEX one_active_trip_per_driver ON trips (driver_id)
  WHERE status IN ('accepted', 'in_progress');
CREATE UNIQUE INDEX one_open_trip_per_rider ON trips (rider_id)
  WHERE status IN ('requested', 'accepted', 'in_progress');
CREATE TABLE ratings (
  trip_id  int      NOT NULL REFERENCES trips,
  rated_by text     NOT NULL CHECK (rated_by IN ('rider', 'driver')),
  stars    smallint NOT NULL CHECK (stars BETWEEN 1 AND 5),
  PRIMARY KEY (trip_id, rated_by)
);

-- sample data ------------------------------------------------------------------------
INSERT INTO riders (name)  VALUES ('Asha'), ('Ben'), ('Chen'), ('Diana');
INSERT INTO drivers (name) VALUES ('Omar'), ('Priya'), ('Lucas');
INSERT INTO vehicles (driver_id, plate) VALUES (1, 'KA01-1111'), (2, 'KA01-2222'),
                                               (3, 'KA01-3333'), (1, 'KA01-4444');
INSERT INTO trips (rider_id, driver_id, vehicle_id, pickup_zone, status, requested_at,
                   accepted_at, started_at, completed_at, fare) VALUES
 (1, 1, 1, 'Airport', 'completed', '2025-03-03 08:00+00', '2025-03-03 08:01+00',
     '2025-03-03 08:15+00', '2025-03-03 08:55+00', 42.00),
 (2, 2, 2, 'Center',  'completed', '2025-03-04 18:00+00', '2025-03-04 18:02+00',
     '2025-03-04 18:06+00', '2025-03-04 18:20+00', 12.50),
 (3, 1, 4, 'Center',  'completed', '2025-03-05 09:00+00', '2025-03-05 09:01+00',
     '2025-03-05 09:05+00', '2025-03-05 09:30+00', 18.00),
 (1, 3, 3, 'Airport', 'cancelled', '2025-03-06 07:00+00', '2025-03-06 07:03+00',
     NULL, NULL, NULL),
 (4, 2, 2, 'Station', 'completed', '2025-03-11 12:00+00', '2025-03-11 12:01+00',
     '2025-03-11 12:09+00', '2025-03-11 12:30+00', 15.00),
 (1, 1, 1, 'Center',  'completed', '2025-03-12 19:00+00', '2025-03-12 19:02+00',
     '2025-03-12 19:07+00', '2025-03-12 19:40+00', 22.00),
 (2, NULL, NULL, 'Station', 'cancelled', '2025-03-13 22:00+00', NULL, NULL, NULL, NULL),
 (3, 1, 1, 'Airport', 'in_progress', '2025-03-14 06:00+00', '2025-03-14 06:02+00',
     '2025-03-14 06:20+00', NULL, NULL);
INSERT INTO ratings VALUES (1, 'rider', 5), (1, 'driver', 5), (2, 'rider', 4),
  (3, 'rider', 3), (5, 'rider', 5), (6, 'rider', 4), (6, 'driver', 4);

-- rule tests: each of these must fail -----------------------------------------------
INSERT INTO trips (rider_id, driver_id, vehicle_id, pickup_zone, status, requested_at,
                   accepted_at)
VALUES (4, 1, 1, 'Center', 'accepted', '2025-03-14 06:30+00', '2025-03-14 06:31+00');
INSERT INTO trips (rider_id, driver_id, vehicle_id, pickup_zone, status, requested_at,
                   accepted_at)
VALUES (2, 2, 3, 'Center', 'accepted', '2025-03-14 07:00+00', '2025-03-14 07:01+00');
UPDATE trips SET status = 'completed' WHERE id = 8;
INSERT INTO ratings VALUES (1, 'rider', 4);

-- Q1: weekly driver payouts (80% of completed fares)
SELECT d.name AS driver,
       date_trunc('week', t.completed_at AT TIME ZONE 'UTC')::date AS week_of,
       count(*) AS trips,
       sum(t.fare) AS fares,
       round(sum(t.fare) * 0.80, 2) AS payout
FROM trips AS t JOIN drivers AS d ON d.id = t.driver_id
WHERE t.status = 'completed'
GROUP BY d.name, week_of
ORDER BY week_of, driver;

-- Q2: driver rating as given by riders
SELECT d.name AS driver, round(avg(r.stars), 2) AS avg_stars, count(*) AS ratings
FROM ratings AS r
JOIN trips AS t ON t.id = r.trip_id
JOIN drivers AS d ON d.id = t.driver_id
WHERE r.rated_by = 'rider'
GROUP BY d.name
ORDER BY avg_stars DESC, driver;

-- Q3: cancellation rate per rider
SELECT r.name AS rider,
       count(*) AS trips,
       count(*) FILTER (WHERE t.status = 'cancelled') AS cancelled,
       round(100.0 * count(*) FILTER (WHERE t.status = 'cancelled') / count(*), 1) AS pct
FROM riders AS r JOIN trips AS t ON t.rider_id = r.id
GROUP BY r.name
ORDER BY pct DESC, rider;

-- Q4: average pickup wait (accepted -> started) per zone, in minutes
SELECT pickup_zone,
       round(avg(extract(epoch FROM started_at - accepted_at) / 60), 1) AS avg_wait_min,
       count(*) AS trips
FROM trips
WHERE started_at IS NOT NULL
GROUP BY pickup_zone
ORDER BY avg_wait_min DESC;
```

```text
ERROR:  duplicate key value violates unique constraint "one_active_trip_per_driver"
DETAIL:  Key (driver_id)=(1) already exists.

ERROR:  insert or update on table "trips" violates foreign key constraint "trips_vehicle_id_driver_id_fkey"
DETAIL:  Key (vehicle_id, driver_id)=(3, 2) is not present in table "vehicles".

ERROR:  new row for relation "trips" violates check constraint "completed_has_fare"
DETAIL:  Failing row contains (8, 3, 1, 1, Airport, completed, 2025-03-14 06:00:00+00, 2025-03-14 06:02:00+00, 2025-03-14 06:20:00+00, null, null).

ERROR:  duplicate key value violates unique constraint "ratings_pkey"
DETAIL:  Key (trip_id, rated_by)=(1, rider) already exists.

 driver |  week_of   | trips | fares | payout
--------+------------+-------+-------+--------
 Omar   | 2025-03-03 |     2 | 60.00 |  48.00
 Priya  | 2025-03-03 |     1 | 12.50 |  10.00
 Omar   | 2025-03-10 |     1 | 22.00 |  17.60
 Priya  | 2025-03-10 |     1 | 15.00 |  12.00
(4 rows)

 driver | avg_stars | ratings
--------+-----------+---------
 Priya  |      4.50 |       2
 Omar   |      4.00 |       3
(2 rows)

 rider | trips | cancelled | pct
-------+-------+-----------+------
 Ben   |     2 |         1 | 50.0
 Asha  |     3 |         1 | 33.3
 Chen  |     2 |         0 |  0.0
 Diana |     1 |         0 |  0.0
(4 rows)

 pickup_zone | avg_wait_min | trips
-------------+--------------+-------
 Airport     |         16.0 |     2
 Station     |          8.0 |     1
 Center      |          4.3 |     3
(3 rows)
```

### Walking through it

- **Rule tests.** Omar is already on trip 8, so a second accepted trip violates
  `one_active_trip_per_driver`. Vehicle 3 belongs to Lucas, not Priya, so the composite foreign
  key refuses it. Completing trip 8 without a fare violates `completed_has_fare`. A second rider
  rating for trip 1 violates the primary key.
- **Q1** groups by the ISO week of completion. `AT TIME ZONE 'UTC'` makes the week boundary
  explicit; in production you would use the city's time zone, because "this week" for a driver
  in Bengaluru is not the UTC week.
- **Q2** filters `rated_by = 'rider'` so drivers' ratings of riders don't leak into driver scores.
- **Q3** uses `FILTER` for conditional counts (Volume 1, Chapter 10). Ben cancelled one of his
  two requests (before any driver accepted it); Asha cancelled one of three.
- **Q4** subtracts timestamps to get an `interval` and converts it to minutes with
  `extract(epoch …) / 60`.

### Trade-offs

- **Wide table vs event table.** One row per trip with step timestamps is easy to query. An
  append-only `trip_events(trip_id, event, at)` table records every transition (including
  re-assignments after a driver cancels) and is the better source of truth for analytics. Many
  systems keep both: events for history, the wide row as the current state.
- **Status rules.** CHECKs here verify that columns match the status. Enforcing *transitions*
  (no `completed → requested`) needs a trigger like Chapter 11's.
- **Location.** Real dispatch needs "nearest available driver", which is a geospatial query:
  PostGIS with a GiST index (Volume 3, Chapter 12), while live driver positions, updated every few
  seconds, usually live in Redis rather than in PostgreSQL rows (Volume 5).
- **Money.** Fares, payouts and fees deserve a proper ledger with currency (Chapter 8); computing
  `fare * 0.80` on the fly is fine for a report, not for paying people.

## Project 3: A social network with follows and feeds

### The brief

> Users post short messages, follow other users, and like posts. The home feed shows posts from
> people you follow plus your own, newest first, loading 20 at a time as you scroll. You can
> block someone. We suggest "people you may know": users followed by people you follow. Handles
> are unique regardless of letter case.

### Requirements

- **Users** have a unique, case-insensitive **handle**.
- **Follows** are directed (Asha follows Ben does not mean Ben follows Asha). No self-follows, no
  duplicates.
- **Posts** belong to an author, may reply to another post, and are 1–500 characters.
- A user likes a post **at most once**.
- The **home feed** must be fast and paginate stably while new posts arrive.
- **Suggestions** exclude people you already follow, yourself and people you blocked.

### ER diagram

```mermaid
erDiagram
  USERS ||--o{ FOLLOWS : "follows as follower"
  USERS ||--o{ FOLLOWS : "is followed as followee"
  USERS ||--o{ POSTS : "writes"
  POSTS ||--o{ POSTS : "replied to by"
  USERS ||--o{ LIKES : "gives"
  POSTS ||--o{ LIKES : "receives"
  USERS ||--o{ BLOCKS : "blocks"
  FOLLOWS {
    int follower_id PK
    int followee_id PK
    timestamptz created_at
  }
  POSTS {
    int id PK
    int author_id FK
    int reply_to_id FK
    timestamptz created_at
  }
```

### Design decisions

- `follows` is a self-referencing many-to-many table with a composite primary key (no duplicates)
  and `CHECK (follower_id <> followee_id)`. The primary key's index answers "whom does X follow?";
  a second index on `followee_id` answers "who follows X?".
- Case-insensitive handles use a **unique expression index** on `lower(handle)` (Chapter 13).
- The feed index `posts (author_id, created_at DESC, id DESC)` lets PostgreSQL read each followed
  author's newest posts directly. `id` is the **tiebreaker** that makes the order unique, which
  keyset pagination needs.

### Schema, data and hard queries

```sql
-- db: empty
-- expect: error
CREATE TABLE users (
  id     int  GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  handle text NOT NULL CHECK (handle ~ '^[A-Za-z0-9_]{3,20}$')
);
CREATE UNIQUE INDEX users_handle_lower_key ON users (lower(handle));
CREATE TABLE follows (
  follower_id int NOT NULL REFERENCES users ON DELETE CASCADE,
  followee_id int NOT NULL REFERENCES users ON DELETE CASCADE,
  created_at  timestamptz NOT NULL,
  PRIMARY KEY (follower_id, followee_id),
  CHECK (follower_id <> followee_id)
);
CREATE INDEX follows_followee_idx ON follows (followee_id);
CREATE TABLE blocks (
  blocker_id int NOT NULL REFERENCES users ON DELETE CASCADE,
  blocked_id int NOT NULL REFERENCES users ON DELETE CASCADE,
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);
CREATE TABLE posts (
  id          int  GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  author_id   int  NOT NULL REFERENCES users ON DELETE CASCADE,
  reply_to_id int  REFERENCES posts ON DELETE SET NULL,
  body        text NOT NULL CHECK (length(body) BETWEEN 1 AND 500),
  created_at  timestamptz NOT NULL
);
CREATE INDEX posts_feed_idx ON posts (author_id, created_at DESC, id DESC);
CREATE TABLE likes (
  user_id int NOT NULL REFERENCES users ON DELETE CASCADE,
  post_id int NOT NULL REFERENCES posts ON DELETE CASCADE,
  PRIMARY KEY (user_id, post_id)
);
CREATE INDEX likes_post_idx ON likes (post_id);

-- sample data ------------------------------------------------------------------------
INSERT INTO users (handle) VALUES ('asha'), ('ben'), ('chen'), ('diana'), ('ethan');
INSERT INTO follows (follower_id, followee_id, created_at) VALUES
  (1, 2, '2025-04-01'), (1, 3, '2025-04-01'), (2, 1, '2025-04-02'), (2, 4, '2025-04-02'),
  (3, 1, '2025-04-03'), (3, 4, '2025-04-03'), (3, 5, '2025-04-03'), (4, 5, '2025-04-04');
INSERT INTO blocks VALUES (1, 5);                    -- asha blocked ethan
INSERT INTO posts (author_id, reply_to_id, body, created_at) VALUES
  (2, NULL, 'Morning run done',             '2025-05-01 07:00+00'),
  (4, NULL, 'New blog post on indexes',     '2025-05-01 08:00+00'),
  (3, NULL, 'Anyone tried PostgreSQL 18?',  '2025-05-01 09:00+00'),
  (1, 3,    'Yes! Virtual columns are neat', '2025-05-01 09:30+00'),
  (2, NULL, 'Lunch: dosa',                  '2025-05-01 12:00+00'),
  (3, NULL, 'Shipping a migration today',   '2025-05-01 12:00+00'),
  (5, NULL, 'Hello world',                  '2025-05-01 13:00+00'),
  (2, NULL, 'Evening walk',                 '2025-05-01 18:00+00');
INSERT INTO likes VALUES (1, 3), (2, 3), (4, 3), (2, 4), (3, 4), (1, 8), (5, 6);

-- rule tests: each of these must fail -----------------------------------------------
INSERT INTO users (handle) VALUES ('Asha');                       -- same handle, other case
INSERT INTO follows VALUES (2, 2, '2025-05-02');                  -- self-follow
INSERT INTO likes VALUES (1, 3);                                  -- like twice

-- Q1: Asha's home feed, first page of 3 (people she follows + herself)
SELECT p.id, u.handle, p.body, p.created_at
FROM posts AS p JOIN users AS u ON u.id = p.author_id
WHERE p.author_id IN (SELECT followee_id FROM follows WHERE follower_id = 1
                      UNION ALL SELECT 1)
ORDER BY p.created_at DESC, p.id DESC
LIMIT 3;

-- Q1b: the next page: continue after the last row seen (keyset pagination)
SELECT p.id, u.handle, p.body, p.created_at
FROM posts AS p JOIN users AS u ON u.id = p.author_id
WHERE p.author_id IN (SELECT followee_id FROM follows WHERE follower_id = 1
                      UNION ALL SELECT 1)
  AND (p.created_at, p.id) < ('2025-05-01 12:00+00', 5)
ORDER BY p.created_at DESC, p.id DESC
LIMIT 3;

-- Q2: mutual follows ("friends"), each pair once
SELECT a.handle AS user_a, b.handle AS user_b
FROM follows AS f
JOIN follows AS back
  ON back.follower_id = f.followee_id AND back.followee_id = f.follower_id
JOIN users AS a ON a.id = f.follower_id
JOIN users AS b ON b.id = f.followee_id
WHERE f.follower_id < f.followee_id
ORDER BY user_a, user_b;

-- Q3: people Asha may know: followed by people she follows
SELECT u.handle, count(*) AS followed_by_people_you_follow
FROM follows AS mine
JOIN follows AS theirs ON theirs.follower_id = mine.followee_id
JOIN users AS u ON u.id = theirs.followee_id
WHERE mine.follower_id = 1
  AND theirs.followee_id <> 1
  AND NOT EXISTS (SELECT 1 FROM follows f
                  WHERE f.follower_id = 1 AND f.followee_id = theirs.followee_id)
  AND NOT EXISTS (SELECT 1 FROM blocks b
                  WHERE b.blocker_id = 1 AND b.blocked_id = theirs.followee_id)
GROUP BY u.handle
ORDER BY followed_by_people_you_follow DESC, u.handle;

-- Q4: posts with like counts and whether Asha liked each one
SELECT p.id, left(p.body, 30) AS body,
       count(l.user_id) AS likes,
       bool_or(l.user_id = 1) IS TRUE AS liked_by_me
FROM posts AS p LEFT JOIN likes AS l ON l.post_id = p.id
GROUP BY p.id
ORDER BY likes DESC, p.id
LIMIT 4;
```

```text
ERROR:  duplicate key value violates unique constraint "users_handle_lower_key"
DETAIL:  Key (lower(handle))=(asha) already exists.

ERROR:  new row for relation "follows" violates check constraint "follows_check"
DETAIL:  Failing row contains (2, 2, 2025-05-02 00:00:00+00).

ERROR:  duplicate key value violates unique constraint "likes_pkey"
DETAIL:  Key (user_id, post_id)=(1, 3) already exists.

 id | handle |            body            |       created_at
----+--------+----------------------------+------------------------
  8 | ben    | Evening walk               | 2025-05-01 18:00:00+00
  6 | chen   | Shipping a migration today | 2025-05-01 12:00:00+00
  5 | ben    | Lunch: dosa                | 2025-05-01 12:00:00+00
(3 rows)

 id | handle |             body              |       created_at
----+--------+-------------------------------+------------------------
  4 | asha   | Yes! Virtual columns are neat | 2025-05-01 09:30:00+00
  3 | chen   | Anyone tried PostgreSQL 18?   | 2025-05-01 09:00:00+00
  1 | ben    | Morning run done              | 2025-05-01 07:00:00+00
(3 rows)

 user_a | user_b
--------+--------
 asha   | ben
 asha   | chen
(2 rows)

 handle | followed_by_people_you_follow
--------+-------------------------------
 diana  |                             2
(1 row)

 id |             body              | likes | liked_by_me
----+-------------------------------+-------+-------------
  3 | Anyone tried PostgreSQL 18?   |     3 | t
  4 | Yes! Virtual columns are neat |     2 | f
  6 | Shipping a migration today    |     1 | f
  8 | Evening walk                  |     1 | t
(4 rows)
```

### Walking through it

- **Rule tests.** `Asha` collides with `asha` through the `lower(handle)` index; self-follow
  breaks the CHECK; a duplicate like breaks the primary key.
- **Q1** is "fan-out on read": the feed is computed when it is requested. The `IN (… UNION ALL
  SELECT 1)` adds Asha's own posts. Two posts share the timestamp 12:00, which is why `id` is part
  of the sort.
- **Q1b** is **keyset pagination** (Chapter 3): instead of `OFFSET 3`, it asks for rows that come
  *after* the last row shown, using a row comparison `(created_at, id) < (…)`. New posts arriving
  at the top never shift or duplicate items on later pages, and the query stays fast on page 500.
  Ethan's and Diana's posts never appear: Asha does not follow them.
- **Q2** joins `follows` to itself reversed; `f.follower_id < f.followee_id` keeps each pair once.
- **Q3** walks two hops (Asha → people she follows → people they follow), removes people she
  already follows, herself and anyone she blocked, and ranks by how many of her follows lead
  there. Diana is suggested twice over; Ethan is blocked.
- **Q4** counts likes with a `LEFT JOIN` so posts with zero likes still appear;
  `bool_or(…) IS TRUE` turns "no likes" (NULL) into `false`.

### Trade-offs

- **Fan-out on read vs on write.** Q1 is ideal while users follow hundreds of accounts. At large
  scale, systems precompute each user's timeline: when someone posts, insert the post id into
  every follower's `timeline` rows (fan-out on write). That makes reading trivial but makes a
  celebrity with 50 million followers expensive to post, so big platforms mix both. Volume 5,
  Chapter 14 designs this end to end.
- **Counters.** `count(l.user_id)` per page view is fine at this size. Popular posts get a cached
  `like_count` column maintained by triggers or a background job, accepting the hot-row cost
  discussed in Chapter 11.
- **Blocks everywhere.** A block should hide content in feeds, replies, search and suggestions.
  That rule touches many queries, so it is a candidate for a view or a reusable function.
- **Deleting users.** `ON DELETE CASCADE` removes everything a user created. Many products prefer
  anonymising ("deleted user") so that replies keep their context; that is a product decision
  the schema must reflect.

## Project 4: A hotel booking system without double booking

### The brief

> We run small hotels. Each hotel has room types (Standard, Family) with a capacity, and
> physical rooms of each type. Guests book a specific room for a range of nights. A room must
> never be booked twice for the same night, even if two people click "book" at the same second.
> Cancelled bookings free the room. Prices change by season. Reception wants a nightly occupancy
> report; the website needs an availability search and a price quote.

### Requirements

- A **stay** is a range of nights: check-in date included, check-out date excluded. Back-to-back
  bookings (one guest leaves on the 12th, the next arrives on the 12th) are allowed.
- **No overlapping active bookings for the same room.** This is the core rule.
- A room's type must belong to the same hotel as the room.
- **Seasonal rates** per room type must not overlap either, so every night has exactly one price.
- The price quoted at booking time is stored with the booking.

### ER diagram

```mermaid
erDiagram
  HOTELS ||--|{ ROOM_TYPES : "offers"
  HOTELS ||--|{ ROOMS : "has"
  ROOM_TYPES ||--|{ ROOMS : "classifies"
  ROOM_TYPES ||--|{ RATES : "priced by"
  ROOMS ||--o{ BOOKINGS : "reserved in"
  GUESTS ||--o{ BOOKINGS : "makes"
  BOOKINGS {
    int id PK
    int room_id FK
    int guest_id FK
    daterange stay
    text status
    numeric quoted_total
  }
  RATES {
    int room_type_id FK
    daterange period
    numeric nightly
  }
```

### Design decisions

- `stay` is a **`daterange`**, which is half-open `[check_in, check_out)` by default: exactly the
  hotel meaning of "nights" (Chapter 8).
- The double-booking rule is an **exclusion constraint**: `EXCLUDE USING gist (room_id WITH =,
  stay WITH &&) WHERE (status <> 'cancelled')`. It says "no two rows may have an equal `room_id`
  and overlapping `stay`", ignoring cancelled rows. The `btree_gist` extension lets a GiST index
  handle the plain `room_id` equality. Because the database enforces it with an index, it is
  **race-proof**: two concurrent inserts for the same room and nights cannot both commit.
- The same kind of constraint stops seasonal **rates** from overlapping.

### Schema, data and hard queries

```sql
-- db: empty
-- expect: error
CREATE EXTENSION btree_gist;

CREATE TABLE hotels (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL);
CREATE TABLE room_types (
  id       int  GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  hotel_id int  NOT NULL REFERENCES hotels,
  name     text NOT NULL,
  capacity int  NOT NULL CHECK (capacity BETWEEN 1 AND 8),
  UNIQUE (hotel_id, name),
  UNIQUE (id, hotel_id)
);
CREATE TABLE rooms (
  id           int  GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  hotel_id     int  NOT NULL REFERENCES hotels,
  room_type_id int  NOT NULL,
  number       text NOT NULL,
  UNIQUE (hotel_id, number),
  FOREIGN KEY (room_type_id, hotel_id) REFERENCES room_types (id, hotel_id)
);
CREATE TABLE rates (
  room_type_id int          NOT NULL REFERENCES room_types,
  period       daterange    NOT NULL,
  nightly      numeric(8,2) NOT NULL CHECK (nightly > 0),
  CONSTRAINT rates_no_overlap EXCLUDE USING gist (room_type_id WITH =, period WITH &&)
);
CREATE TABLE guests (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL);
CREATE TABLE bookings (
  id           int       GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  room_id      int       NOT NULL REFERENCES rooms,
  guest_id     int       NOT NULL REFERENCES guests,
  stay         daterange NOT NULL CHECK (NOT isempty(stay) AND NOT upper_inf(stay)),
  guests_count int       NOT NULL CHECK (guests_count > 0),
  status       text      NOT NULL DEFAULT 'confirmed'
                 CHECK (status IN ('confirmed', 'cancelled', 'checked_in', 'checked_out')),
  quoted_total numeric(10,2) NOT NULL,
  CONSTRAINT no_double_booking
    EXCLUDE USING gist (room_id WITH =, stay WITH &&) WHERE (status <> 'cancelled')
);

-- sample data ------------------------------------------------------------------------
INSERT INTO hotels (name) VALUES ('Harbor View Lisbon');
INSERT INTO room_types (hotel_id, name, capacity)
VALUES (1, 'Standard', 2), (1, 'Family', 4);
INSERT INTO rooms (hotel_id, room_type_id, number) VALUES (1, 1, '101'), (1, 1, '102'),
                                                          (1, 2, '201');
INSERT INTO rates VALUES
  (1, '[2025-01-01,2025-06-01)', 90),  (1, '[2025-06-01,2025-09-01)', 130),
  (1, '[2025-09-01,2026-01-01)', 95),
  (2, '[2025-01-01,2025-06-01)', 150), (2, '[2025-06-01,2025-09-01)', 210),
  (2, '[2025-09-01,2026-01-01)', 160);
INSERT INTO guests (name) VALUES ('Asha'), ('Ben'), ('Chen'), ('Diana');
INSERT INTO bookings (room_id, guest_id, stay, guests_count, status, quoted_total) VALUES
  (1, 1, '[2025-07-08,2025-07-12)', 2, 'confirmed', 520.00),
  (2, 2, '[2025-07-10,2025-07-11)', 1, 'cancelled', 130.00),
  (3, 3, '[2025-07-11,2025-07-14)', 4, 'confirmed', 630.00);

-- Q1: which rooms can 2 guests book from 10 to 13 July (3 nights)?
SELECT r.number, rt.name AS room_type, rt.capacity
FROM rooms AS r
JOIN room_types AS rt ON rt.id = r.room_type_id
WHERE r.hotel_id = 1
  AND rt.capacity >= 2
  AND NOT EXISTS (
    SELECT 1 FROM bookings AS b
    WHERE b.room_id = r.id
      AND b.status <> 'cancelled'
      AND b.stay && daterange('2025-07-10', '2025-07-13')
  )
ORDER BY r.number;

-- rule tests ---------------------------------------------------------------------------
-- overlaps Asha's stay in room 101: refused
INSERT INTO bookings (room_id, guest_id, stay, guests_count, quoted_total)
VALUES (1, 4, '[2025-07-11,2025-07-13)', 2, 260.00);
-- room 102 is free (the only booking there is cancelled): accepted
INSERT INTO bookings (room_id, guest_id, stay, guests_count, quoted_total)
VALUES (2, 4, '[2025-07-10,2025-07-13)', 2, 390.00);
-- back-to-back with Asha (she leaves on the 12th): accepted
INSERT INTO bookings (room_id, guest_id, stay, guests_count, quoted_total)
VALUES (1, 2, '[2025-07-12,2025-07-15)', 1, 390.00);
-- check-out before check-in: refused
INSERT INTO bookings (room_id, guest_id, stay, guests_count, quoted_total)
VALUES (3, 2, daterange('2025-08-05', '2025-08-01'), 1, 0);
-- overlapping seasonal rates: refused
INSERT INTO rates VALUES (1, '[2025-08-15,2025-09-15)', 110);

-- Q2: price quote for a Family room, 30 Aug to 3 Sep (crosses a season change)
SELECT count(*)                                              AS nights,
       string_agg(r.nightly::text, ' + ' ORDER BY n.night)  AS breakdown,
       sum(r.nightly)                                        AS total
FROM generate_series(date '2025-08-30', date '2025-09-02', interval '1 day') AS n(night)
JOIN rates AS r ON r.room_type_id = 2 AND r.period @> n.night::date;

-- Q3: nightly occupancy report for 8 to 14 July
SELECT n.night::date AS night,
       count(b.id) AS rooms_booked,
       round(100.0 * count(b.id) / (SELECT count(*) FROM rooms WHERE hotel_id = 1))
         AS occupancy_pct
FROM generate_series(date '2025-07-08', date '2025-07-14', interval '1 day') AS n(night)
LEFT JOIN bookings AS b ON b.status <> 'cancelled' AND b.stay @> n.night::date
GROUP BY n.night
ORDER BY n.night;
```

```text
 number | room_type | capacity
--------+-----------+----------
 102    | Standard  |        2
(1 row)

ERROR:  conflicting key value violates exclusion constraint "no_double_booking"
DETAIL:  Key (room_id, stay)=(1, [2025-07-11,2025-07-13)) conflicts with existing key (room_id, stay)=(1, [2025-07-08,2025-07-12)).

INSERT 0 1

INSERT 0 1

ERROR:  range lower bound must be less than or equal to range upper bound

ERROR:  conflicting key value violates exclusion constraint "rates_no_overlap"
DETAIL:  Key (room_type_id, period)=(1, [2025-08-15,2025-09-15)) conflicts with existing key (room_type_id, period)=(1, [2025-06-01,2025-09-01)).

 nights |             breakdown             | total
--------+-----------------------------------+--------
      4 | 210.00 + 210.00 + 160.00 + 160.00 | 740.00
(1 row)

   night    | rooms_booked | occupancy_pct
------------+--------------+---------------
 2025-07-08 |            1 |            33
 2025-07-09 |            1 |            33
 2025-07-10 |            2 |            67
 2025-07-11 |            3 |           100
 2025-07-12 |            3 |           100
 2025-07-13 |            2 |            67
 2025-07-14 |            1 |            33
(7 rows)
```

### Walking through it

- **Q1** runs before the test bookings. Room 101 is taken (Asha, 8–12 July) and 201 overlaps from
  the 11th, so only 102 is free: its only booking was cancelled. `&&` is the range "overlaps"
  operator, and the GiST index behind the constraint can serve this search too.
- **Rule tests.** The overlapping booking is refused by `no_double_booking`, and the error detail
  shows the existing stay it collides with. Room 102 is accepted because the exclusion constraint's
  `WHERE (status <> 'cancelled')` ignores the cancelled row. The back-to-back booking is accepted
  because `[07-08, 07-12)` and `[07-12, 07-15)` do not overlap. A reversed date range cannot even
  be constructed. Overlapping rates are refused by `rates_no_overlap`.
- **Q2** turns the stay into one row per night with `generate_series` and joins each night to the
  rate whose period contains it: two summer nights at 210 and two autumn nights at 160. Pricing
  per night is the only correct way when stays cross season boundaries.
- **Q3** does the same for the calendar, counting active bookings that contain each night. On the
  11th all three rooms are occupied.

### Trade-offs

- **Book a room vs book a room type.** Real hotels sell room *types* and assign the physical room
  at check-in, which lets them shuffle guests to fit more bookings. That model replaces the
  exclusion constraint with an inventory count per type per night (`room_type_nights(type, night,
  sold, capacity)` with `CHECK (sold <= capacity)`), updated atomically like Project 1's stock.
- **Capacity vs guests.** `guests_count <= capacity` spans two tables, so a CHECK cannot enforce it.
  Use a trigger (Chapter 11) or validate in the booking function.
- **Holds and payments.** Checkout takes minutes. A short-lived `held` status with an expiry
  (included in the exclusion constraint) stops the room being sold while the guest types their
  card number, and a job releases expired holds.
- **Dates and time zones.** Nights are local dates of the hotel, so `daterange` (not
  `tstzrange`) is right. Check-in and check-out *times* belong to the hotel's policy, not to the
  booking range.
- **Overbooking** is sometimes a deliberate business strategy; if the business wants it, the
  exclusion constraint is the wrong tool, and that is a conversation to have before modeling.

## Project 5: A multi-tenant SaaS invoicing app

### The brief

> We sell an invoicing tool to small businesses. Each business (tenant) has its own clients,
> invoices and payments, and must never see another tenant's data. Invoice numbers must be
> sequential per tenant with no gaps (tax authorities in many countries require it). An invoice
> has lines with quantity, unit price and a tax rate. Clients pay in one or more payments. Our
> customers want an "aging report": how much each client owes, grouped by how overdue it is.

### Requirements

- Every row belongs to a **tenant**; references can never cross tenants.
- **Invoice numbers** are unique and gap-free per tenant: 1, 2, 3 … for each tenant separately.
- An invoice is `draft`, `sent` or `void`; `due_on` is not before `issued_on`.
- Lines: positive quantity, non-negative price, tax rate between 0 and 1.
- **Balance** = total including tax minus payments. "Paid" is derived from the balance, not stored.
- Aging buckets as of a date: not yet due, 1–30, 31–60, 61–90 and over 90 days overdue.

### ER diagram

```mermaid
erDiagram
  TENANTS ||--o{ CLIENTS : "owns"
  TENANTS ||--|| INVOICE_COUNTERS : "numbers with"
  CLIENTS ||--o{ INVOICES : "billed in"
  INVOICES ||--|{ INVOICE_LINES : "contains"
  INVOICES ||--o{ PAYMENTS : "settled by"
  INVOICES {
    int tenant_id PK
    int id PK
    int client_id FK
    int number
    text status
    date due_on
  }
  INVOICE_LINES {
    int tenant_id PK
    int invoice_id PK
    int line_no PK
    numeric quantity
    numeric unit_price
    numeric tax_rate
  }
```

### Design decisions

- **`tenant_id` leads every primary key, and every foreign key includes it** (Chapter 8). A
  payment for tenant 2 physically cannot reference an invoice of tenant 1.
- **Gap-free numbering uses a counter row per tenant**, not a sequence. Sequences are fast because
  they never roll back, which means a failed insert leaves a gap. Updating
  `invoice_counters … RETURNING` inside the invoice's transaction locks that tenant's counter row
  until commit, so numbers are handed out one at a time per tenant, and a rollback returns the
  number. The cost: invoice creation for one tenant is serialized, which is fine for invoices
  (seconds apart), not for high-volume events.
- **Totals are computed in a view**, not stored, so they can never disagree with the lines. Lines
  and payments are aggregated in separate `LATERAL` subqueries to avoid fan-out.

### Schema, data and hard queries

```sql
-- db: empty
-- expect: error
CREATE TABLE tenants (
  id       int  GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name     text NOT NULL,
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$')
);
CREATE TABLE invoice_counters (
  tenant_id   int PRIMARY KEY REFERENCES tenants,
  next_number int NOT NULL DEFAULT 1
);
CREATE TABLE clients (
  tenant_id int  NOT NULL REFERENCES tenants,
  id        int  GENERATED ALWAYS AS IDENTITY,
  name      text NOT NULL,
  PRIMARY KEY (tenant_id, id)
);
CREATE TABLE invoices (
  tenant_id int  NOT NULL,
  id        int  GENERATED ALWAYS AS IDENTITY,
  client_id int  NOT NULL,
  number    int  NOT NULL,
  status    text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'void')),
  issued_on date NOT NULL,
  due_on    date NOT NULL,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (tenant_id, client_id) REFERENCES clients (tenant_id, id),
  CONSTRAINT due_after_issue CHECK (due_on >= issued_on)
);
CREATE TABLE invoice_lines (
  tenant_id   int  NOT NULL,
  invoice_id  int  NOT NULL,
  line_no     int  NOT NULL,
  description text NOT NULL,
  quantity    numeric(10,2) NOT NULL CHECK (quantity > 0),
  unit_price  numeric(12,2) NOT NULL CHECK (unit_price >= 0),
  tax_rate    numeric(4,3)  NOT NULL DEFAULT 0 CHECK (tax_rate BETWEEN 0 AND 1),
  PRIMARY KEY (tenant_id, invoice_id, line_no),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoices ON DELETE CASCADE
);
CREATE TABLE payments (
  tenant_id  int NOT NULL,
  id         int GENERATED ALWAYS AS IDENTITY,
  invoice_id int NOT NULL,
  amount     numeric(12,2) NOT NULL CHECK (amount > 0),
  paid_on    date NOT NULL,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, invoice_id) REFERENCES invoices
);

-- gap-free invoice number per tenant: locks the tenant's counter row until commit
CREATE FUNCTION next_invoice_number(p_tenant_id int) RETURNS int
LANGUAGE sql AS $$
  UPDATE invoice_counters SET next_number = next_number + 1
  WHERE tenant_id = p_tenant_id
  RETURNING next_number - 1;
$$;

CREATE VIEW invoice_totals AS
SELECT i.tenant_id, i.id, i.number, i.client_id, i.status, i.issued_on, i.due_on,
       l.subtotal, l.tax, l.subtotal + l.tax AS total,
       COALESCE(p.paid, 0) AS paid,
       l.subtotal + l.tax - COALESCE(p.paid, 0) AS balance
FROM invoices AS i
CROSS JOIN LATERAL (
  SELECT COALESCE(round(sum(quantity * unit_price), 2), 0) AS subtotal,
         COALESCE(round(sum(quantity * unit_price * tax_rate), 2), 0) AS tax
  FROM invoice_lines WHERE tenant_id = i.tenant_id AND invoice_id = i.id
) AS l
LEFT JOIN LATERAL (
  SELECT sum(amount) AS paid
  FROM payments WHERE tenant_id = i.tenant_id AND invoice_id = i.id
) AS p ON true;

-- sample data ------------------------------------------------------------------------
INSERT INTO tenants (name, currency) VALUES ('Acme Design', 'EUR'), ('Blue Garage', 'GBP');
INSERT INTO invoice_counters (tenant_id) VALUES (1), (2);
INSERT INTO clients (tenant_id, name) VALUES
  (1, 'Northwind Cafe'), (1, 'Sunrise Yoga'), (2, 'City Taxis');      -- ids 1, 2, 3
INSERT INTO invoices (tenant_id, client_id, number, status, issued_on, due_on) VALUES
  (1, 1, next_invoice_number(1), 'sent', '2025-07-01', '2025-07-31');
INSERT INTO invoices (tenant_id, client_id, number, status, issued_on, due_on) VALUES
  (1, 2, next_invoice_number(1), 'sent', '2025-08-01', '2025-08-31');
INSERT INTO invoices (tenant_id, client_id, number, status, issued_on, due_on) VALUES
  (1, 2, next_invoice_number(1), 'sent', '2025-09-20', '2025-10-20');
INSERT INTO invoices (tenant_id, client_id, number, status, issued_on, due_on) VALUES
  (2, 3, next_invoice_number(2), 'sent', '2025-10-05', '2025-11-04');
INSERT INTO invoices (tenant_id, client_id, number, status, issued_on, due_on) VALUES
  (1, 1, next_invoice_number(1), 'sent', '2025-10-15', '2025-11-14');
INSERT INTO invoices (tenant_id, client_id, number, status, issued_on, due_on) VALUES
  (1, 1, next_invoice_number(1), 'sent', '2025-11-25', '2025-12-25');
INSERT INTO invoices (tenant_id, client_id, number, status, issued_on, due_on) VALUES
  (1, 2, next_invoice_number(1), 'void', '2025-11-26', '2025-12-26');
INSERT INTO invoice_lines VALUES
  (1, 1, 1, 'Logo design',        1, 800.00, 0.20),
  (1, 2, 1, 'Website mockups',    3, 150.00, 0.20),
  (1, 3, 1, 'Brand workshop',     1, 500.00, 0.20),
  (1, 3, 2, 'Printed flyers',  1000,   0.12, 0.10),
  (2, 4, 1, 'Fleet service',      4, 220.00, 0.20),
  (1, 5, 1, 'Menu redesign',      1, 300.00, 0.20),
  (1, 6, 1, 'Social media kit',   1, 450.00, 0.20),
  (1, 7, 1, 'Cancelled work',     1, 100.00, 0.20);
INSERT INTO payments (tenant_id, invoice_id, amount, paid_on) VALUES
  (1, 2, 540.00, '2025-08-20'),                -- invoice 2 paid in full
  (1, 3, 300.00, '2025-10-25'),                -- invoice 3 partly paid
  (2, 4, 500.00, '2025-11-10');

-- rule tests: each of these must fail -----------------------------------------------
INSERT INTO invoices (tenant_id, client_id, number, issued_on, due_on)
VALUES (2, 1, 99, '2025-12-01', '2025-12-31');             -- client 1 belongs to tenant 1
INSERT INTO invoices (tenant_id, client_id, number, issued_on, due_on)
VALUES (1, 1, 3, '2025-12-01', '2025-12-31');              -- number 3 already used
INSERT INTO invoices (tenant_id, client_id, number, issued_on, due_on)
VALUES (1, 1, 50, '2025-12-01', '2025-11-01');             -- due before issued
INSERT INTO invoice_lines VALUES (1, 5, 2, 'Typo in tax rate', 1, 10.00, 20);

-- Q1: invoice list for Acme Design, with totals and balances
SELECT t.number, c.name AS client, t.status, t.subtotal, t.tax, t.total, t.paid, t.balance
FROM invoice_totals AS t
JOIN clients AS c ON c.tenant_id = t.tenant_id AND c.id = t.client_id
WHERE t.tenant_id = 1
ORDER BY t.number;

-- Q2: aging report for Acme Design as of 1 December 2025
SELECT client,
       sum(balance) FILTER (WHERE days_overdue <= 0)              AS not_due,
       sum(balance) FILTER (WHERE days_overdue BETWEEN 1 AND 30)  AS d1_30,
       sum(balance) FILTER (WHERE days_overdue BETWEEN 31 AND 60) AS d31_60,
       sum(balance) FILTER (WHERE days_overdue BETWEEN 61 AND 90) AS d61_90,
       sum(balance) FILTER (WHERE days_overdue > 90)              AS d90_plus,
       sum(balance)                                               AS total_due
FROM (
  SELECT c.name AS client, t.balance, date '2025-12-01' - t.due_on AS days_overdue
  FROM invoice_totals AS t
  JOIN clients AS c ON c.tenant_id = t.tenant_id AND c.id = t.client_id
  WHERE t.tenant_id = 1 AND t.status = 'sent' AND t.balance > 0
) AS open_items
GROUP BY client
ORDER BY total_due DESC;

-- Q3: numbering is per tenant and has no gaps
SELECT tn.name AS tenant, array_agg(i.number ORDER BY i.number) AS numbers,
       max(i.number) = count(*) AS gap_free
FROM invoices AS i JOIN tenants AS tn ON tn.id = i.tenant_id
GROUP BY tn.name
ORDER BY tn.name;
```

```text
ERROR:  insert or update on table "invoices" violates foreign key constraint "invoices_tenant_id_client_id_fkey"
DETAIL:  Key (tenant_id, client_id)=(2, 1) is not present in table "clients".

ERROR:  duplicate key value violates unique constraint "invoices_tenant_id_number_key"
DETAIL:  Key (tenant_id, number)=(1, 3) already exists.

ERROR:  new row for relation "invoices" violates check constraint "due_after_issue"
DETAIL:  Failing row contains (1, 10, 1, 50, draft, 2025-12-01, 2025-11-01).

ERROR:  numeric field overflow
DETAIL:  A field with precision 4, scale 3 must round to an absolute value less than 10^1.

 number |     client     | status | subtotal |  tax   | total  |  paid  | balance
--------+----------------+--------+----------+--------+--------+--------+---------
      1 | Northwind Cafe | sent   |   800.00 | 160.00 | 960.00 |      0 |  960.00
      2 | Sunrise Yoga   | sent   |   450.00 |  90.00 | 540.00 | 540.00 |    0.00
      3 | Sunrise Yoga   | sent   |   620.00 | 112.00 | 732.00 | 300.00 |  432.00
      4 | Northwind Cafe | sent   |   300.00 |  60.00 | 360.00 |      0 |  360.00
      5 | Northwind Cafe | sent   |   450.00 |  90.00 | 540.00 |      0 |  540.00
      6 | Sunrise Yoga   | void   |   100.00 |  20.00 | 120.00 |      0 |  120.00
(6 rows)

     client     | not_due | d1_30  | d31_60 | d61_90 | d90_plus | total_due
----------------+---------+--------+--------+--------+----------+-----------
 Northwind Cafe |  540.00 | 360.00 |        |        |   960.00 |   1860.00
 Sunrise Yoga   |         |        | 432.00 |        |          |    432.00
(2 rows)

   tenant    |    numbers    | gap_free
-------------+---------------+----------
 Acme Design | {1,2,3,4,5,6} | t
 Blue Garage | {1}           | t
(2 rows)
```

### Walking through it

- **Rule tests.** Tenant 2 cannot invoice tenant 1's client (composite foreign key). Number 3 is
  taken within tenant 1 (`UNIQUE (tenant_id, number)`). A due date before the issue date breaks
  `due_after_issue`. A tax rate of `20` instead of `0.20` does not even fit the column:
  `numeric(4,3)` holds values below 10, and the `CHECK (tax_rate BETWEEN 0 AND 1)` is a second
  line of defence. Without them, one typo would multiply a client's invoice by 21.
- **Q1** reads from the `invoice_totals` view. Invoice 3 has two lines with different tax rates;
  the view rounds tax once per invoice. The void invoice still appears in the list, with its
  status, so nothing silently disappears.
- **Q2** is the aging report. Subtracting two dates gives an integer number of days, and `FILTER`
  sums each bucket. Empty buckets show as NULL (blank); wrap them in `COALESCE(…, 0)` if the
  frontend prefers zeros. Only `sent` invoices with a balance count: paid and void ones drop out.
- **Q3** proves the numbering: Acme Design has 1–6 and Blue Garage has 1, both gap-free.

### Isolation with row-level security

The composite keys stop rows referencing another tenant. They don't stop a query from *reading*
another tenant's rows if a developer forgets `WHERE tenant_id = …`. Row-level security makes the
database add that filter itself (Volume 3, Chapter 10 covers it in depth; it needs a non-superuser
role, so it is shown, not run):

```pgsql
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoices FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON invoices
  USING      (tenant_id = current_setting('app.tenant_id')::int)
  WITH CHECK (tenant_id = current_setting('app.tenant_id')::int);

-- the app sets the tenant at the start of each request's transaction
BEGIN;
SET LOCAL app.tenant_id = '1';
SELECT number FROM invoices;          -- only tenant 1's invoices, whatever the WHERE says
COMMIT;
```

### Trade-offs

- **Shared tables vs schema or database per tenant.** Shared tables with `tenant_id` keep one
  schema and one migration path and are cheapest to run (Chapter 8). A huge tenant can later be
  moved to its own database; the leading `tenant_id` in every key makes that extraction (and
  sharding) straightforward (Volume 5, Chapter 11).
- **Gap-free numbers serialize writers.** The counter row is a deliberate bottleneck per tenant.
  If a tenant created thousands of invoices per second this would hurt; then you would assign
  numbers in a batch job at "finalize" time, keeping drafts unnumbered.
- **Derived vs stored totals.** The view is always right but computes on every read. At scale,
  store `total` on the invoice when it is finalized (invoices are immutable once sent; corrections
  are credit notes, a separate document), and keep the view for checks.
- **Money and tax.** One currency per tenant is a simplification; supporting several means a
  `currency` column on invoices and never summing across currencies. Tax rules (rounding per line
  or per invoice, inclusive vs exclusive prices) vary by country and must be decided with the
  business, then encoded and tested.

## Practice

:::question Q1. Why is an exclusion constraint better than "SELECT to check availability, then INSERT" in application code?
**Answer:** Two requests can both run the `SELECT`, both see the room as free and both `INSERT`,
because neither sees the other's uncommitted row. The exclusion constraint is enforced by an index
inside the database at insert time, so the second insert fails (or waits and then fails) no matter
how the requests interleave.
:::

:::question Q2. In the hotel schema, what does `WHERE (status <> 'cancelled')` on the exclusion constraint do?
**Answer:** It makes the constraint partial: only non-cancelled bookings take part in the overlap
check. A cancelled booking stays in the table as history but no longer blocks the room.
:::

:::question Q3. Why does `variant_values` use `(variant_id, option_id)` as its primary key instead of `(variant_id, option_value_id)`?
**Answer:** The key `(variant_id, option_id)` means a variant can have only one value per option
(one Color, one Size). With `(variant_id, option_value_id)` a variant could be both Red and Blue.
The composite foreign key then makes sure the chosen value belongs to that option.
:::

:::question Q4. Project 1's Q1 used two LATERAL subqueries instead of joining option values and inventory directly and grouping. Why?
**Answer:** Joining both one-to-many relationships in the same query multiplies rows: a variant
with 2 option values and 2 warehouse rows would produce 4 rows, so `sum(on_hand)` would be
doubled. Aggregating each relationship separately (lateral subqueries or pre-aggregated CTEs)
avoids the fan-out.
:::

:::question Q5. Why does the invoicing app use a counter table instead of a sequence for invoice numbers?
**Answer:** Sequence values are never rolled back, so a failed or rolled-back insert leaves a gap,
and sequences are global rather than per tenant. A counter row per tenant, updated inside the
invoice's transaction, is rolled back together with a failed invoice and hands out consecutive
numbers per tenant. The price is that invoice creation for one tenant is serialized.
:::

:::question Q6. What is the difference between fan-out on read and fan-out on write for a social feed?
**Answer:** Fan-out on read computes the feed at request time by querying posts of everyone the
user follows (Project 3's Q1): cheap writes, heavier reads. Fan-out on write copies each new post
into every follower's precomputed timeline: cheap reads, expensive writes for accounts with many
followers. Large systems often combine both.
:::

:::question Q7. The `steps_in_order` CHECK compares `accepted_at >= requested_at`. Why doesn't it reject a requested trip where `accepted_at` is NULL?
**Answer:** A comparison with NULL is unknown, and a CHECK constraint only rejects a row when the
condition is **false**. Unknown passes. That is exactly what we want for steps that have not
happened yet, but it is also a trap: never rely on a CHECK to reject NULLs; use `NOT NULL` for
that.
:::

:::question Q8. Why is keyset pagination with `(created_at, id) < (…)` better than OFFSET for a feed?
**Answer:** `OFFSET` must read and discard all skipped rows, getting slower on every page, and it
shifts when new posts arrive, causing duplicates or skipped items. Keyset pagination continues
from the last row seen using an index, so it is fast on any page and stable while new rows are
added. `id` is included so the order is unique even when timestamps tie.
:::

:::exercise Library loans
A school library lends physical copies of books. A copy can be on loan to at most one student at
a time; a loan is open until `returned_on` is set. Design `books`, `copies`, `students` and
`loans` tables that enforce "one open loan per copy", load a few rows, show that lending an
already-lent copy fails, and list overdue open loans (due before 2025-11-15) with the student and
book title.

**Solution**

```sql
-- db: empty
-- expect: error
CREATE TABLE books    (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                       title text NOT NULL);
CREATE TABLE copies   (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                       book_id int NOT NULL REFERENCES books, barcode text NOT NULL UNIQUE);
CREATE TABLE students (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL);
CREATE TABLE loans (
  id          int  GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  copy_id     int  NOT NULL REFERENCES copies,
  student_id  int  NOT NULL REFERENCES students,
  loaned_on   date NOT NULL,
  due_on      date NOT NULL,
  returned_on date,
  CHECK (due_on > loaned_on),
  CHECK (returned_on IS NULL OR returned_on >= loaned_on)
);
CREATE UNIQUE INDEX one_open_loan_per_copy ON loans (copy_id) WHERE returned_on IS NULL;

INSERT INTO books (title) VALUES ('Learning SQL Step by Step'), ('The Silent Harbor');
INSERT INTO copies (book_id, barcode) VALUES (1, 'B-0001'), (1, 'B-0002'), (2, 'B-0003');
INSERT INTO students (name) VALUES ('Mia'), ('Leo'), ('Zoe');
INSERT INTO loans (copy_id, student_id, loaned_on, due_on, returned_on) VALUES
  (1, 1, '2025-10-01', '2025-10-15', '2025-10-14'),
  (1, 2, '2025-10-20', '2025-11-03', NULL),
  (3, 3, '2025-11-01', '2025-11-15', NULL),
  (2, 1, '2025-11-05', '2025-11-19', NULL);

INSERT INTO loans (copy_id, student_id, loaned_on, due_on)
VALUES (1, 3, '2025-11-10', '2025-11-24');                  -- copy 1 is still out

SELECT s.name AS student, b.title, c.barcode, l.due_on,
       date '2025-11-15' - l.due_on AS days_late
FROM loans AS l
JOIN copies AS c   ON c.id = l.copy_id
JOIN books AS b    ON b.id = c.book_id
JOIN students AS s ON s.id = l.student_id
WHERE l.returned_on IS NULL AND l.due_on < '2025-11-15'
ORDER BY days_late DESC;
```

```text
ERROR:  duplicate key value violates unique constraint "one_open_loan_per_copy"
DETAIL:  Key (copy_id)=(1) already exists.

 student |           title           | barcode |   due_on   | days_late
---------+---------------------------+---------+------------+-----------
 Leo     | Learning SQL Step by Step | B-0001  | 2025-11-03 |        12
(1 row)
```

The partial unique index contains only open loans, so each copy can appear in it once; returned
loans stay as history. Here a partial unique index is simpler than an exclusion constraint,
because an open loan has no end date yet.
:::

:::exercise Restaurant table reservations
A restaurant has tables with different numbers of seats. Reservations last two hours and must
not overlap on the same table. Model `dining_tables` and `reservations` with a `tstzrange` and an
exclusion constraint, then find every table that can seat a party of 4 on 24 December 2025 from
19:00 to 21:00 UTC.

**Solution**

```sql
-- db: empty
-- expect: error
CREATE EXTENSION btree_gist;
CREATE TABLE dining_tables (id int PRIMARY KEY, seats int NOT NULL CHECK (seats > 0));
CREATE TABLE reservations (
  id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  table_id   int NOT NULL REFERENCES dining_tables,
  party_size int NOT NULL CHECK (party_size > 0),
  during     tstzrange NOT NULL,
  EXCLUDE USING gist (table_id WITH =, during WITH &&)
);
INSERT INTO dining_tables VALUES (1, 2), (2, 4), (3, 4), (4, 6);
INSERT INTO reservations (table_id, party_size, during) VALUES
  (2, 4, '[2025-12-24 18:30+00, 2025-12-24 20:30+00)'),
  (4, 5, '[2025-12-24 21:00+00, 2025-12-24 23:00+00)');

INSERT INTO reservations (table_id, party_size, during)
VALUES (2, 3, '[2025-12-24 20:00+00, 2025-12-24 22:00+00)');     -- overlaps on table 2

SELECT t.id AS table_id, t.seats
FROM dining_tables AS t
WHERE t.seats >= 4
  AND NOT EXISTS (
    SELECT 1 FROM reservations AS r
    WHERE r.table_id = t.id
      AND r.during && tstzrange('2025-12-24 19:00+00', '2025-12-24 21:00+00')
  )
ORDER BY t.seats, t.id;
```

```text
ERROR:  conflicting key value violates exclusion constraint "reservations_table_id_during_excl"
DETAIL:  Key (table_id, during)=(2, ["2025-12-24 20:00:00+00","2025-12-24 22:00:00+00")) conflicts with existing key (table_id, during)=(2, ["2025-12-24 18:30:00+00","2025-12-24 20:30:00+00")).

 table_id | seats
----------+-------
        3 |     4
        4 |     6
(2 rows)
```

Table 2 is busy until 20:30, so it is out. Table 4's reservation starts exactly at 21:00, and
half-open ranges do not overlap at a shared boundary, so it is free. Sorting by seats offers the
smallest table that fits first, keeping the big table for big parties.
:::

:::exercise Concert ticketing
A concert venue sells numbered seats. Each event can sell each seat at most once. Model
`venues`, `seats`, `events` and `tickets`, make sure a ticket's seat belongs to the event's venue,
show that selling the same seat twice fails, and report the number of remaining seats per event.

**Solution**

```sql
-- db: empty
-- expect: error
CREATE TABLE venues (id int PRIMARY KEY, name text NOT NULL);
CREATE TABLE seats (
  venue_id int  NOT NULL REFERENCES venues,
  label    text NOT NULL,
  PRIMARY KEY (venue_id, label)
);
CREATE TABLE events (
  id       int  PRIMARY KEY,
  venue_id int  NOT NULL REFERENCES venues,
  name     text NOT NULL,
  UNIQUE (id, venue_id)
);
CREATE TABLE tickets (
  event_id   int  NOT NULL,
  venue_id   int  NOT NULL,
  seat_label text NOT NULL,
  buyer      text NOT NULL,
  PRIMARY KEY (event_id, seat_label),                              -- one sale per seat
  FOREIGN KEY (event_id, venue_id) REFERENCES events (id, venue_id),
  FOREIGN KEY (venue_id, seat_label) REFERENCES seats (venue_id, label)
);
INSERT INTO venues VALUES (1, 'Small Hall'), (2, 'Open Air Stage');
INSERT INTO seats                                   -- A1..A3, B1..B3
SELECT 1, r || n FROM unnest(ARRAY['A', 'B']) AS r, generate_series(1, 3) AS n;
INSERT INTO seats VALUES (2, 'G1'), (2, 'G2');
INSERT INTO events VALUES (10, 1, 'Jazz Night'), (11, 2, 'Summer Fest');
INSERT INTO tickets VALUES (10, 1, 'A1', 'Mia'), (10, 1, 'A2', 'Leo'), (11, 2, 'G1', 'Zoe');

INSERT INTO tickets VALUES (10, 1, 'A1', 'Ben');          -- A1 already sold for event 10
INSERT INTO tickets VALUES (11, 2, 'A3', 'Ben');          -- A3 is not a seat at venue 2

SELECT e.name,
       count(s.label) AS capacity,
       count(s.label)
         - (SELECT count(*) FROM tickets t WHERE t.event_id = e.id) AS remaining
FROM events AS e
JOIN seats AS s ON s.venue_id = e.venue_id
GROUP BY e.id, e.name
ORDER BY e.id;
```

```text
ERROR:  duplicate key value violates unique constraint "tickets_pkey"
DETAIL:  Key (event_id, seat_label)=(10, A1) already exists.

ERROR:  insert or update on table "tickets" violates foreign key constraint "tickets_venue_id_seat_label_fkey"
DETAIL:  Key (venue_id, seat_label)=(2, A3) is not present in table "seats".

    name     | capacity | remaining
-------------+----------+-----------
 Jazz Night  |        6 |         4
 Summer Fest |        2 |         1
(2 rows)
```

The primary key `(event_id, seat_label)` makes double-selling impossible, even under heavy
concurrency when a popular concert goes on sale. Carrying `venue_id` in `tickets` lets two
composite foreign keys prove that the seat exists **at that event's venue**. The remaining-seats
count uses a scalar subquery for tickets so it does not fan out against the seat join.
:::

:::remember
- Start every design from the brief: list requirements and rules before drawing tables.
- Push every rule the database can check into the schema: keys, CHECKs, partial unique indexes,
  composite foreign keys and exclusion constraints are race-proof; application checks are not.
- Composite foreign keys that carry an owner column (`tenant_id`, `venue_id`, `option_id`) stop
  references that are valid but belong to the wrong parent.
- Use range types with exclusion constraints for anything that must not overlap in time.
- Use conditional `UPDATE … WHERE stock >= n` or counter rows for concurrency-safe stock and
  numbering.
- Watch for fan-out when aggregating two one-to-many relationships; aggregate each separately.
- Paginate feeds with keysets and a unique tiebreaker.
- Every design is a set of trade-offs; be ready to explain what changes at 100× the scale.
:::
