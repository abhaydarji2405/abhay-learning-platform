# Airbnb: Homes, Calendars and Bookings

:::goals
- Forbid double bookings in the database
- Calculate prices for single nights
- Search by place, time and equipment
- Handle requests, money and cancellations
:::

## What can it do?

Hosts offer homes with a calendar and prices. Guests search by place, dates and number of people, book, and both rate each other. We leave out: experiences, insurance.

:::eli10 The key board
In the guest house hangs a calendar for each room. If somebody books, the days are crossed out. If two guests call at the same time, only one can hold the pen. The other one hears: "Sorry, just gone."
:::

```mermaid
erDiagram
  USERS ||--o{ LISTINGS : hosts
  LISTINGS ||--o{ BOOKINGS : ""
  USERS ||--o{ BOOKINGS : "as guest"
  LISTINGS ||--o{ PRICE_RULES : ""
  LISTINGS }o--o{ AMENITIES : ""
  BOOKINGS ||--o{ PAYMENTS : ""
  BOOKINGS ||--o{ REVIEWS : ""
```

## Nights, not days

From 1 to 4 July are **three nights**. The day of departure of one guest is the day of arrival of the next one. PostgreSQL's `daterange` with `[)` ("from" is included, "until" is not) is made for this.

```sql
-- db: empty
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE TABLE listings (
  id int PRIMARY KEY, host_id int NOT NULL, title text NOT NULL, city text NOT NULL, max_guests smallint NOT NULL,
  base_cents int NOT NULL CHECK (base_cents > 0), min_nights smallint NOT NULL DEFAULT 1, amenities text[] NOT NULL DEFAULT '{}'
);
CREATE TABLE price_rules (                              -- season, weekend, special offer
  listing_id int REFERENCES listings, period daterange NOT NULL, cents int NOT NULL,
  EXCLUDE USING gist (listing_id WITH =, period WITH &&)
);
CREATE TABLE bookings (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, listing_id int NOT NULL REFERENCES listings, guest_id int,
  stay daterange NOT NULL, status text NOT NULL CHECK (status IN ('pending', 'confirmed', 'cancelled', 'blocked')),
  total_cents int, expires_at timestamptz,
  CONSTRAINT bookings_no_overlap EXCLUDE USING gist (listing_id WITH =, stay WITH &&) WHERE (status <> 'cancelled')
);

INSERT INTO listings VALUES
  (1, 9, 'Room with sea view', 'Lisbon', 2, 8000, 2, '{wifi,balcony}'), (2, 9, 'Loft', 'Lisbon', 4, 12000, 1, '{wifi,kitchen}'), (3, 8, 'Hut', 'Porto', 4, 6000, 1, '{kitchen}');
INSERT INTO price_rules VALUES (1, '[2026-07-03, 2026-08-31)', 11000);
INSERT INTO bookings (listing_id, guest_id, stay, status) VALUES (2, 20, '[2026-07-02, 2026-07-05)', 'confirmed');

-- the price, night by night
SELECT night::date, coalesce(r.cents, l.base_cents) AS cents
FROM listings l CROSS JOIN generate_series(DATE '2026-07-01', DATE '2026-07-04' - 1, interval '1 day') night
LEFT JOIN price_rules r ON r.listing_id = l.id AND r.period @> night::date
WHERE l.id = 1 ORDER BY 1;

-- what is free in Lisbon from 1 to 4 July for two people with wifi?
SELECT l.id, l.title FROM listings l
WHERE l.city = 'Lisbon' AND l.max_guests >= 2 AND l.min_nights <= 3 AND l.amenities @> '{wifi}'
  AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.listing_id = l.id AND b.status <> 'cancelled'
                  AND b.stay && daterange('2026-07-01', '2026-07-04'));

-- two guests at the same moment
INSERT INTO bookings (listing_id, guest_id, stay, status) VALUES (1, 21, '[2026-07-01, 2026-07-04)', 'pending') RETURNING id;
INSERT INTO bookings (listing_id, guest_id, stay, status) VALUES (1, 22, '[2026-07-03, 2026-07-06)', 'pending')
ON CONFLICT DO NOTHING RETURNING id;
```

```text
   night    | cents
------------+-------
 2026-07-01 |  8000
 2026-07-02 |  8000
 2026-07-03 | 11000
(3 rows)

 id |       title
----+--------------------
  1 | Room with sea view
(1 row)

 id
----
  2
(1 row)

 id
----
(0 rows)
```

The second guest gets no row: somebody was faster. No locks, no program logic, only one rule. Hosts can also block days: a row with the status `blocked`.

:::note Another way
Some systems keep one row for each home and night: `calendar (listing_id, night, status, price, booking_id)`. That needs more rows (one million homes × 365), but it is easy to search, prices are included, and it works in every database: a booking changes N rows with the condition `status = 'free'` and checks whether exactly N were hit.
:::

## The way of a booking

```mermaid
stateDiagram-v2
  [*] --> pending: dates are held
  pending --> confirmed: paid and host agrees
  pending --> cancelled: 24 h without an answer
  confirmed --> completed: after departure
  confirmed --> cancelled: with refund rules
```

`pending` already blocks the dates, but only until `expires_at`. A job cancels expired requests and so frees the dates.

The terms for cancellation are **copied** into the booking (`cancellation_policy`, `total_cents`, price per night). If the host changes something later, old bookings are not affected.

## Money

The guest pays when booking, the host receives money one day after arrival. In between, the platform holds it. For that, you need clean bookkeeping: every movement as an entry and never "balance = balance + x". The chapter about the bank shows it.

## Search

"Near the beach, with a pool, below 120 €, free from 3 to 7 July, good rating" is too much for a simple query over millions of homes. The division of labour:

```mermaid
flowchart LR
  Q["Search"] --> E["Search engine: place, price, equipment, rating"] -- "300 candidates" --> C["Check the calendar in the database"] --> R["Sort, 20 results"]
  D[("Main database")] -- "changes, within seconds" --> E
```

The search engine may be a few seconds behind. That is all right, because the final decision is made by the booking table when booking.

Places: as with Uber, fields on the map. For the map view, homes that are close together are combined into a "17".

## Reviews

Guest and host rate each other, but nobody should wait for the other one in order to take revenge. Rule: visible when **both** have written, or after 14 days.

```sql norun
CREATE TABLE reviews (
  booking_id bigint REFERENCES bookings, author_role text CHECK (author_role IN ('guest', 'host')),
  stars smallint NOT NULL CHECK (stars BETWEEN 1 AND 5), body text NOT NULL, written_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (booking_id, author_role)
);
-- visible: the other review exists, or the stay ended more than 14 days ago
SELECT r.* FROM reviews r JOIN bookings b ON b.id = r.booking_id
WHERE EXISTS (SELECT 1 FROM reviews o WHERE o.booking_id = r.booking_id AND o.author_role <> r.author_role)
   OR upper(b.stay) < current_date - 14;
```

## How much?

Bookings: some million per day at most, about 20 to 50 per second. One database can do that. Searches: a thousand times more, so the search has its own system. Airbnb has reported in public that it began with one MySQL database and split it later step by step by topics.

## Practice

:::question Q1. Why is the day of departure not part of the period?
**Answer:** The room is free again on that day. With `[)`, two bookings can follow each other directly without overlapping.
:::

:::question Q2. What prevents double bookings?
**Answer:** The `EXCLUDE` rule: the same listing and overlapping periods are not allowed, except for cancelled bookings.
:::

:::question Q3. Why may the search index be out of date?
**Answer:** It only suggests. When booking, the rule in the database decides. At worst, the guest sees "just gone".
:::

:::question Q4. Why does a pending booking have an expiry time?
**Answer:** Otherwise a request that nobody answers would block the dates for ever.
:::

:::question Q5. What is copied into the booking?
**Answer:** Price, currency and terms of cancellation, because they are part of the contract.
:::

:::exercise Calculate the refund
Rule "moderate": until 5 days before arrival everything back, then 50 %. Write the query for a booking.

**Solution**

```sql
WITH b(total_cents, stay) AS (VALUES (30000, daterange('2026-07-10', '2026-07-13')))
SELECT day, CASE WHEN day <= lower(stay) - 5 THEN total_cents WHEN day < lower(stay) THEN total_cents / 2 ELSE 0 END AS refund_cents
FROM b, unnest(ARRAY['2026-07-05', '2026-07-06', '2026-07-10']::date[]) day;
```

```text
    day     | refund_cents
------------+--------------
 2026-07-05 |        30000
 2026-07-06 |        15000
 2026-07-10 |            0
(3 rows)
```

The rule depends on the **local** time of the home, not on the server's.
:::

:::exercise The row-per-night way
Write the booking of three nights with the table `calendar`, so that it is safe with two guests at the same time.

**Solution**

```sql norun
BEGIN;
UPDATE calendar SET status = 'booked', booking_id = $1
WHERE listing_id = 1 AND night >= '2026-07-01' AND night < '2026-07-04' AND status = 'free';
-- the program checks: were exactly 3 rows changed? If not: ROLLBACK
COMMIT;
```

The second transaction waits for the locked rows, then sees `booked`, changes fewer than three rows, and rolls back.
:::

:::remember
- Periods with `[)`: arrival included, departure not.
- `EXCLUDE` forbids overlaps, except cancelled ones.
- Prices night by night; the contract is copied.
- The search suggests, the database decides.
- Everything that holds something needs an expiry time.
:::
