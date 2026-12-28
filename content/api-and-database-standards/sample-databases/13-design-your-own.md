# Design Your Own

:::goals
- Go through the whole method alone
- Compare all designs and find the common patterns
- Explain a design to others
- Know typical mistakes
:::

## What all designs have in common

:::eli10 Different houses, same bricks
A castle, a garage and a school look completely different. But look closely: bricks, doors, windows, a roof. Whoever knows the parts can also build a house that they have never seen.
:::

| Pattern | You saw it at |
|---|---|
| "My newest …": index `(owner, id DESC)` + cursor | all |
| Many to many with own data | members, follows, enrolments |
| State machine with a condition in the `UPDATE` | Uber, Airbnb, Amazon |
| Copy of what belongs to a contract | Amazon, Airbnb, Uber |
| Reserve with an expiry time | Amazon, Airbnb, cinema |
| Exclusion of overlaps | Airbnb |
| Counter per group | WhatsApp |
| Collect hot counters | YouTube, X, Facebook |
| Prepared lists (push) and fetching (pull) | Facebook, X |
| IDs with time inside | Instagram, X |
| Partitions to throw away | Instagram, Spotify |
| Ledger with a sum of zero | bank |
| Big files outside | all |

## Which shard key?

| App | Key | Because |
|---|---|---|
| Netflix | profile | progress is asked per person |
| Facebook, Instagram, X | user | profile and posts together |
| WhatsApp | chat | messages belong to one chat |
| Uber | city | trips stay in one place |
| Amazon | customer | orders per person |
| Airbnb | listing | the calendar must be in one place |
| Spotify | playlist, user | as with chat |

The common rule: what must be changed **together** or read **together** should lie together.

## A complete run-through: a food delivery service

**1. What can it do?** See restaurants nearby with menus, order, pay, follow the driver, rate. Not: advertising, shifts of drivers.

**2. Things.**

```mermaid
erDiagram
  RESTAURANTS ||--|{ MENU_ITEMS : ""
  MENU_ITEMS ||--o{ OPTION_GROUPS : "size, extras"
  OPTION_GROUPS ||--|{ OPTIONS : ""
  CUSTOMERS ||--o{ ORDERS : ""
  RESTAURANTS ||--o{ ORDERS : ""
  ORDERS ||--|{ ORDER_ITEMS : ""
  ORDERS ||--o| DELIVERIES : ""
  DRIVERS ||--o{ DELIVERIES : ""
```

**3. Tables and rules** (the most interesting part):

```sql
-- db: empty
CREATE TABLE restaurants (id int PRIMARY KEY, name text NOT NULL, time_zone text NOT NULL, is_paused boolean NOT NULL DEFAULT false);
CREATE TABLE opening_hours (
  restaurant_id int REFERENCES restaurants, weekday smallint CHECK (weekday BETWEEN 1 AND 7),
  opens time NOT NULL, closes time NOT NULL, PRIMARY KEY (restaurant_id, weekday, opens), CHECK (closes > opens)
);
CREATE TABLE orders (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, restaurant_id int NOT NULL REFERENCES restaurants, customer_id int NOT NULL,
  status text NOT NULL DEFAULT 'placed'
    CHECK (status IN ('placed', 'accepted', 'cooking', 'ready', 'picked_up', 'delivered', 'rejected', 'cancelled')),
  total_cents int NOT NULL, placed_at timestamptz NOT NULL
);
CREATE INDEX orders_kitchen_idx ON orders (restaurant_id, placed_at) WHERE status IN ('placed', 'accepted', 'cooking', 'ready');
CREATE TABLE allowed_steps (from_status text, to_status text, by_role text, PRIMARY KEY (from_status, to_status, by_role));
INSERT INTO allowed_steps VALUES ('placed','accepted','restaurant'), ('placed','rejected','restaurant'), ('placed','cancelled','customer'),
  ('accepted','cooking','restaurant'), ('cooking','ready','restaurant'), ('ready','picked_up','driver'), ('picked_up','delivered','driver');

INSERT INTO restaurants VALUES (1, 'Napoli', 'Europe/Berlin'), (2, 'Sushi Go', 'Europe/Berlin');
INSERT INTO opening_hours VALUES (1, 5, '11:30', '14:00'), (1, 5, '17:00', '23:00'), (2, 5, '18:00', '22:00');
INSERT INTO orders (restaurant_id, customer_id, total_cents, placed_at) VALUES (1, 50, 2350, '2026-05-08 15:10Z');

-- who is open on Friday, 8 May 2026, 15:10 UTC? (17:10 in Berlin)
WITH moment AS (SELECT timestamptz '2026-05-08 15:10Z' AS t)
SELECT r.name FROM restaurants r CROSS JOIN moment m
JOIN opening_hours h ON h.restaurant_id = r.id AND h.weekday = extract(isodow FROM m.t AT TIME ZONE r.time_zone)
 AND (m.t AT TIME ZONE r.time_zone)::time >= h.opens AND (m.t AT TIME ZONE r.time_zone)::time < h.closes
WHERE NOT r.is_paused;

-- one statement for all steps: only allowed ones have an effect
PREPARE step(bigint, text, text) AS
UPDATE orders o SET status = $2 FROM allowed_steps s
WHERE o.id = $1 AND s.from_status = o.status AND s.to_status = $2 AND s.by_role = $3 RETURNING o.id, o.status;
EXECUTE step(1, 'accepted', 'restaurant');
EXECUTE step(1, 'cancelled', 'customer');
```

```text
  name
--------
 Napoli
(1 row)

 id |  status
----+----------
  1 | accepted
(1 row)

 id | status
----+--------
(0 rows)
```

The customer can no longer cancel, because the kitchen has already accepted.

**4. The five questions.** Restaurants near me (map fields + open now), the menu (cache), my orders `(customer_id, id DESC)`, orders for the kitchen (partial index), deliveries for a driver.

**5. How much?** 1 million orders per day: 12 per second, but nearly everything between 18:00 and 20:00, so rather 100. One database is enough. Positions of 50,000 drivers every 5 seconds: 10,000 per second, into Redis.

**6. What breaks first?** The menu on Friday evening (cache) and the search for drivers (memory). Not the orders.

## Explaining it to others

1. One minute: what should the app do, and what not?
2. The diagram with 5 to 8 boxes.
3. The one difficult place, and how you solve it.
4. Numbers: "100 orders per second, one database is enough."
5. What you would do if it became ten times bigger.

Whoever tells everything at the same time loses everybody. Whoever names the difficult place has understood the task.

## The usual mistakes

- Beginning with tables before it is clear what the app can do.
- Sharding, Kafka and ten services for 200 users.
- "We solve this later in the code": two at the same time.
- Forgetting deletion, cancellation, expiry and time zones.
- Pictures in the database.
- No numbers, only "very many".

## Practice

:::question Q1. What do WhatsApp's chat and Spotify's playlist have in common?
**Answer:** Both are a group with members, a number that grows with each change, and phones that catch up from a certain number.
:::

:::question Q2. Which rule helps to choose the shard key?
**Answer:** What is changed or read together should lie together.
:::

:::question Q3. Why does the opening time need the time zone of the restaurant?
**Answer:** "17:00 to 23:00" is local time. The moment must be converted into this zone before comparing, including the right day of the week.
:::

:::question Q4. What is the advantage of a table with allowed steps?
**Answer:** The rules are in one place and are checked in the same statement as the change. New steps are new rows, not new code.
:::

:::question Q5. What do you say first when you explain a design?
**Answer:** What the app should do and what not. Only then does the rest make sense.
:::

:::exercise Design an online exam
Teachers create exams with questions; pupils have 60 minutes; answers are saved all the time; correction partly automatic. Go through the six steps.

**Solution**

Things: `exams, questions, exam_questions (position, points), attempts, answers`. `attempts (id, exam_id, student_id, started_at, ends_at, submitted_at, UNIQUE (exam_id, student_id))`; `answers (attempt_id, question_id, response jsonb, saved_at, points, PRIMARY KEY (attempt_id, question_id))`. The questions are **copied** or get versions, so that a later change does not alter an old exam. Saving: upsert with the condition `now() < ends_at`; the clock of the server counts, not that of the pupil. Numbers: 30,000 pupils, all start at 9:00, each saves every 10 seconds: 3,000 writes per second. This is the bottleneck: collect in the browser, save every 30 seconds and with each change of the question. A job submits expired attempts.
:::

:::exercise Your turn
Take an app that you use every day and that is not in this book. Write one page: abilities, diagram, the most difficult place with SQL, numbers. Then explain it to somebody in five minutes.

**Solution**

There is no single right answer. Check yourself: can you name for each table which question it answers? What happens with two clicks at the same moment? What happens to old data? Which number made you decide for or against a tool? If you can answer these four questions, your design is good.
:::

:::remember
- Known parts, put together in a new way: that is schema design.
- First abilities, then things, then rules, then numbers.
- Look for the one difficult place.
- What belongs together lies together.
- Simple first; bigger only with a measurement.
:::
