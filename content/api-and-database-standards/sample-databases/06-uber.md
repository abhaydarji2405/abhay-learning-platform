# Uber: Trips, Drivers and Places

:::goals
- Model a trip as a machine with states
- Find drivers nearby
- Make sure that a driver gets only one trip
- Store prices so that they can be explained later
:::

## What can it do?

Passengers order a car from A to B. The app finds a driver nearby, shows the position, calculates a price, and both rate each other. We leave out: food delivery, documents of drivers.

:::eli10 The headmaster with a map
In the office hangs a big map with little flags: here is Max, here is Lea. When somebody calls, the headmaster looks at the square of the map with the caller and the squares around it. Nobody looks at the whole map of the world.
:::

```mermaid
erDiagram
  RIDERS ||--o{ TRIPS : orders
  DRIVERS ||--o{ TRIPS : drives
  DRIVERS ||--o{ VEHICLES : ""
  TRIPS ||--|{ TRIP_EVENTS : ""
  TRIPS ||--o{ TRIP_OFFERS : ""
  DRIVERS ||--o{ TRIP_OFFERS : ""
  TRIPS ||--o| FARES : ""
  TRIPS ||--o{ RATINGS : ""
```

```mermaid
stateDiagram-v2
  [*] --> requested
  requested --> accepted
  accepted --> arrived
  arrived --> riding
  riding --> completed
  requested --> cancelled
  accepted --> cancelled
```

## Finding a driver nearby

A naive search calculates the distance to **all** drivers. The trick: divide the world into fields and give each field a name. A driver is in field `u33d`, so you only ask for this field and its neighbours.

```python
def geohash(lat, lon, length=6):
    letters = "0123456789bcdefghjkmnpqrstuvwxyz"
    la, lo = [-90.0, 90.0], [-180.0, 180.0]
    bits, out, use_lon = [], "", True
    while len(out) < length:
        r, v = (lo, lon) if use_lon else (la, lat)
        middle = (r[0] + r[1]) / 2
        bits.append(int(v >= middle))
        r[0 if v >= middle else 1] = middle
        use_lon = not use_lon
        if len(bits) == 5:
            out += letters[int("".join(map(str, bits)), 2)]
            bits = []
    return out

for name, lat, lon in [("Brandenburg Gate", 52.5163, 13.3777), ("Main station", 52.5251, 13.3694), ("Hamburg", 53.5511, 9.9937)]:
    print(f"{name:17}", geohash(lat, lon))
```

```text
Brandenburg Gate  u33db2
Main station      u33db1
Hamburg           u1x0ek
```

The two places in Berlin begin with the same letters, Hamburg differs early. The more letters are equal, the closer (attention at the edges of fields, that is why you also ask the neighbours). Uber developed its own system with **hexagons** for this and published it as open source: **H3**. In PostgreSQL, the extension **PostGIS** does this work.

Where are the positions stored? Each driver sends one every 4 seconds. For 1 million drivers, that is 250,000 per second, and only the newest one matters. So they live **in memory**, for example in Redis (`GEOADD`, `GEOSEARCH`), split by town, and not in the main database.

## Schema and the most important race

```sql
-- db: empty
CREATE TABLE drivers (id int PRIMARY KEY, name text NOT NULL, status text NOT NULL DEFAULT 'free' CHECK (status IN ('offline', 'free', 'busy')));
CREATE TABLE trips (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, rider_id int NOT NULL, driver_id int REFERENCES drivers,
  status text NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'accepted', 'arrived', 'riding', 'completed', 'cancelled')),
  pickup point NOT NULL, dropoff point NOT NULL, city text NOT NULL, requested_at timestamptz NOT NULL DEFAULT now(),
  CHECK (driver_id IS NOT NULL OR status IN ('requested', 'cancelled'))
);
CREATE UNIQUE INDEX trips_one_active_per_driver ON trips (driver_id) WHERE status IN ('accepted', 'arrived', 'riding');
CREATE UNIQUE INDEX trips_one_active_per_rider  ON trips (rider_id)  WHERE status IN ('requested', 'accepted', 'arrived', 'riding');
CREATE TABLE trip_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, trip_id bigint NOT NULL REFERENCES trips,
  status text NOT NULL, at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO drivers (id, name) VALUES (1, 'Dana'), (2, 'Eli');
INSERT INTO trips (rider_id, pickup, dropoff, city) VALUES (10, '(13.37,52.51)', '(13.40,52.52)', 'Berlin');

CREATE FUNCTION accept(t bigint, d int) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  UPDATE trips SET driver_id = d, status = 'accepted' WHERE id = t AND status = 'requested';
  IF NOT FOUND THEN RETURN 'too late'; END IF;
  UPDATE drivers SET status = 'busy' WHERE id = d;
  INSERT INTO trip_events (trip_id, status) VALUES (t, 'accepted');
  RETURN 'yours';
EXCEPTION WHEN unique_violation THEN RETURN 'you already have a trip';
END $$;

SELECT accept(1, 1) AS dana, accept(1, 2) AS eli;
INSERT INTO trips (rider_id, pickup, dropoff, city) VALUES (11, '(13.38,52.50)', '(13.30,52.50)', 'Berlin');
SELECT accept(2, 1) AS dana_again;
```

```text
 dana  |   eli
-------+----------
 yours | too late
(1 row)

       dana_again
-------------------------
 you already have a trip
(1 row)
```

Two drivers press "accept" at the same moment: the condition `status = 'requested'` lets only one win. And the partial unique index prevents that a driver has two running trips, even with a mistake in the code.

The sequence of offers: the best driver gets the offer for 15 seconds, then the next one. `trip_offers (trip_id, driver_id, offered_at, answer)` records it, also for the question "Why did it take so long?"

## The price

Store not only the sum but how it came about:

```sql
-- db: empty
CREATE TABLE fares (
  trip_id bigint PRIMARY KEY, currency char(3) NOT NULL, base_cents int NOT NULL, distance_m int NOT NULL,
  cents_per_km int NOT NULL, duration_s int NOT NULL, cents_per_min int NOT NULL,
  surge numeric(3, 2) NOT NULL DEFAULT 1 CHECK (surge BETWEEN 1 AND 5),
  total_cents int GENERATED ALWAYS AS
    (round((base_cents + distance_m / 1000.0 * cents_per_km + duration_s / 60.0 * cents_per_min) * surge)) STORED
);
INSERT INTO fares VALUES (1, 'EUR', 250, 8200, 110, 1260, 25, 1.40);
SELECT total_cents FROM fares;
```

```text
 total_cents
-------------
        2348
(1 row)
```

If a customer complains in three months, you can explain every cent, even if the prices per kilometre have changed meanwhile. The price shown **before** the trip is stored in addition (`quoted_cents`), because it is a promise.

## How much, and what breaks?

- **Positions**: 250,000 per second → memory, not the main database. The route driven goes into a cheap store (files) for later.
- **Trips**: 30 million per day ≈ 350 per second. That is little. Shard key: the **city**, as trips rarely lead from one to another. A failure then affects only one city.
- **Search**: every request looks at some fields, thousands per second, in memory.

Uber has described in public how it built its own store ("Schemaless") on top of many MySQL servers for trips.

## Practice

:::question Q1. How do you find drivers nearby without looking at all of them?
**Answer:** Divide the map into named fields (geohash, H3), and ask only for the field of the passenger and its neighbours.
:::

:::question Q2. Why are the positions not in the main database?
**Answer:** There are very many changes per second, and only the newest one counts. A store in memory is enough and much cheaper.
:::

:::question Q3. How does the database prevent two drivers from getting the same trip?
**Answer:** `UPDATE … WHERE id = … AND status = 'requested'`. Only the first one changes a row; the second one finds the status `accepted`.
:::

:::question Q4. What is the partial unique index on driver_id for?
**Answer:** A driver can have many old trips, but only one active one.
:::

:::question Q5. Why store distance, duration and surge in addition to the price?
**Answer:** So that the price can be checked and explained later.
:::

:::exercise Ratings
Passenger and driver rate each other, but each only once per trip, and only after the end. Model it.

**Solution**

```sql norun
CREATE TABLE ratings (
  trip_id bigint REFERENCES trips, by_role text CHECK (by_role IN ('rider', 'driver')),
  stars smallint NOT NULL CHECK (stars BETWEEN 1 AND 5), comment text, PRIMARY KEY (trip_id, by_role)
);
INSERT INTO ratings SELECT id, 'rider', 5 FROM trips WHERE id = $1 AND rider_id = $2 AND status = 'completed';
```

The `SELECT` checks at the same time that it is your own trip and that it has ended. The average is kept as `rating_sum` and `rating_count` on the driver.
:::

:::exercise The driver disappears
A driver accepts, and then their phone breaks. The trip remains in `accepted` for ever. What do you do?

**Solution**

A watcher asks every 10 seconds: which trips are `accepted` whose driver has not sent a position for two minutes? They go back to `requested` (`UPDATE … SET driver_id = NULL, status = 'requested' WHERE id = … AND status = 'accepted' AND driver_id = …`), the event is recorded, and the search begins again. Index: `(requested_at) WHERE status = 'accepted'`. Every waiting state needs such a time limit.
:::

:::remember
- A trip is a machine with states; each step has a condition.
- Fields on the map instead of distances to all.
- Quickly changing positions belong in memory.
- Partial unique indexes: only one active trip.
- Store how a price came about.
:::
