# Relationships and ER Diagrams

:::goals
- Recognise the three kinds of relationships
- Read and draw an ER diagram
- Turn each relationship into tables
- Model trees, histories and "belongs to several kinds"
:::

## How things belong together

:::eli10 School again
Each child has exactly one desk with their name on it, and each desk belongs to one child: **one to one**. A class has many children, but each child is in one class: **one to many**. A child is in several clubs, and each club has several children: **many to many**. There are no other kinds.
:::

```mermaid
erDiagram
  CLASSROOM ||--o{ CHILD : "has"
  CHILD ||--|| DESK : "sits at"
  CHILD ||--o{ MEMBERSHIP : ""
  CLUB ||--o{ MEMBERSHIP : ""
```

An **ER diagram** (*entity relationship*) shows tables as boxes and relationships as lines. The ends of the lines look like the foot of a crow:

| Sign | Read |
|---|---|
| `\|\|` | exactly one |
| `o\|` | zero or one |
| `\|{` | one or more |
| `o{` | zero or more |

Read it in both directions: "One class has zero or more children. One child belongs to exactly one class."

## One to many

The foreign key stands on the **many** side. Never a list on the one side.

```sql
-- db: empty
CREATE TABLE classes (id int PRIMARY KEY, name text NOT NULL);
CREATE TABLE children (
  id int PRIMARY KEY, name text NOT NULL,
  class_id int NOT NULL REFERENCES classes
);
INSERT INTO classes VALUES (1, '4a'), (2, '4b'), (3, '4c');
INSERT INTO children VALUES (1, 'Mia', 1), (2, 'Ben', 1), (3, 'Lea', 2);

SELECT c.name, count(k.id) AS children, string_agg(k.name, ', ' ORDER BY k.name) AS who
FROM classes c LEFT JOIN children k ON k.class_id = c.id
GROUP BY c.id ORDER BY c.name;
```

```text
 name | children |   who
------+----------+----------
 4a   |        2 | Ben, Mia
 4b   |        1 | Lea
 4c   |        0 |
(3 rows)
```

`NOT NULL` means "exactly one", without it "zero or one". This little word decides about the diagram.

## One to one

The same, plus `UNIQUE`. Usually, the primary key is the foreign key at the same time:

```sql norun
CREATE TABLE user_profiles (
  user_id bigint PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  bio text, website text
);
```

First ask whether it should not be simply more columns in the same table. Good reasons for an own table: rarely needed big data, stricter rights (salary, health), or optional parts.

## Many to many

It needs a third table. Often it is a real thing with its own name and its own data:

```sql
-- db: empty
CREATE TABLE children (id int PRIMARY KEY, name text);
CREATE TABLE clubs (id int PRIMARY KEY, name text);
CREATE TABLE memberships (
  child_id int REFERENCES children ON DELETE CASCADE,
  club_id  int REFERENCES clubs ON DELETE CASCADE,
  joined_on date NOT NULL,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'captain')),
  PRIMARY KEY (child_id, club_id)
);
CREATE INDEX memberships_club_id_idx ON memberships (club_id);

INSERT INTO children VALUES (1, 'Mia'), (2, 'Ben');
INSERT INTO clubs VALUES (1, 'Chess'), (2, 'Choir');
INSERT INTO memberships VALUES (1, 1, '2026-09-01', 'captain'), (1, 2, '2026-09-08', 'member'), (2, 1, '2026-10-01', 'member');

SELECT cl.name AS club, string_agg(ch.name || ' (' || m.role || ')', ', ' ORDER BY ch.name) AS members
FROM memberships m JOIN children ch ON ch.id = m.child_id JOIN clubs cl ON cl.id = m.club_id
GROUP BY cl.name ORDER BY cl.name;
```

```text
 club  |           members
-------+-----------------------------
 Chess | Ben (member), Mia (captain)
 Choir | Mia (member)
(2 rows)
```

Two indexes, for both directions: the primary key finds the clubs of a child, the additional index finds the children of a club.

## A tree

Categories, departments, answers to comments: a row refers to another one in the **same** table.

```sql
WITH RECURSIVE tree AS (
  SELECT id, name, 1 AS depth, name AS path FROM categories WHERE parent_id IS NULL
  UNION ALL
  SELECT c.id, c.name, t.depth + 1, t.path || ' > ' || c.name
  FROM categories c JOIN tree t ON c.parent_id = t.id
)
SELECT depth, path FROM tree ORDER BY path LIMIT 5;
```

```text
 depth |           path
-------+---------------------------
     1 | Books
     2 | Books > Fiction
     2 | Books > Programming
     1 | Electronics
     2 | Electronics > Accessories
(5 rows)
```

For very deep and frequently read trees, there are alternatives: store the path as well (`ltree`), or a *closure table* with all pairs of ancestor and descendant.

## Friends: relationship with itself

People know people. Is it one-way (follow) or in both directions (friend)?

```sql norun
CREATE TABLE follows (follower_id bigint, followed_id bigint, PRIMARY KEY (follower_id, followed_id),
                      CHECK (follower_id <> followed_id));

CREATE TABLE friendships (user_a bigint, user_b bigint, PRIMARY KEY (user_a, user_b),
                          CHECK (user_a < user_b));            -- each pair only once
```

The trick `user_a < user_b` prevents Ana–Bo and Bo–Ana from both being there.

## Belongs to different kinds

A comment can be on a post, a photo or a video. Three ways:

```mermaid
flowchart TD
  A["Comment on several kinds"] --> B["target_type + target_id: flexible, but no foreign key"]
  A --> C["post_id, photo_id, video_id: exactly one is filled; foreign keys work"]
  A --> D["Common parent table: items; posts and photos are items"]
```

The second one is good for a few kinds:

```sql
-- db: empty
-- expect: error
CREATE TABLE comments (
  id int PRIMARY KEY, body text NOT NULL, post_id int, photo_id int, video_id int,
  CONSTRAINT comments_one_target_check CHECK (num_nonnulls(post_id, photo_id, video_id) = 1)
);
INSERT INTO comments (id, body, post_id) VALUES (1, 'Nice', 5);
INSERT INTO comments (id, body, post_id, photo_id) VALUES (2, 'Hm', 5, 9);
```

```text
ERROR:  new row for relation "comments" violates check constraint "comments_one_target_check"
DETAIL:  Failing row contains (2, Hm, 5, 9, null).
```

The first way is popular in frameworks (*polymorphic association*). It saves columns, but the database can no longer check whether the target exists.

## Data that has a history

`order_items` contains `unit_price`, although the price is also in `products`. Isn't that double? No: these are two different facts, "the price today" and "the price on the day of the order". Everything that belongs to a contract is **copied** at that moment: price, address, tax rate, name of the product.

## From text to diagram

1. Underline **nouns**: they become tables or columns. ("A *customer* places *orders* with several *products*.")
2. Has it its own properties? Then table. Only one value? Then column.
3. Look at the **verbs**: they become relationships.
4. For each line, ask: how many at least? How many at most? In both directions.
5. Resolve each many-to-many into a table, and look for its real name.
6. Go through three typical questions of users: can they be answered?

## Practice

:::question Q1. Where does the foreign key stand in a one-to-many relationship?
**Answer:** On the many side. Each child has a `class_id`; the class has no list of children.
:::

:::question Q2. How do you build many to many?
**Answer:** With a third table that contains both foreign keys. Together they are the primary key.
:::

:::question Q3. Which word decides between "exactly one" and "zero or one"?
**Answer:** `NOT NULL` on the foreign key.
:::

:::question Q4. Why is the price in order_items no double data?
**Answer:** It is the price at the time of the order. The price in `products` may change later; the order must not.
:::

:::question Q5. What is the disadvantage of target_type + target_id?
**Answer:** The database cannot set a foreign key for it. So there can be references to things that do not exist.
:::

:::exercise Draw it
"A cinema has several halls. Films are shown in halls at certain times. Customers buy tickets for a show, each for one seat." Write the ER diagram and the rule against double selling.

**Solution**

```mermaid
erDiagram
  HALLS ||--o{ SEATS : has
  HALLS ||--o{ SHOWS : ""
  FILMS ||--o{ SHOWS : ""
  SHOWS ||--o{ TICKETS : ""
  SEATS ||--o{ TICKETS : ""
  CUSTOMERS ||--o{ TICKETS : buys
```

`UNIQUE (show_id, seat_id)` in `tickets`. Two people clicking at the same moment: one gets the seat, the other one an error, without any code.
:::

:::exercise Recipes
A recipe has ingredients with amounts and steps in a fixed order. Which tables?

**Solution**

`recipes (id, name)`, `ingredients (id, name)`, `recipe_ingredients (recipe_id, ingredient_id, amount numeric, unit)` with a compound key, `recipe_steps (recipe_id, position, text, PRIMARY KEY (recipe_id, position))`. The steps are parts of the recipe (CASCADE); the ingredients exist on their own.
:::

:::remember
- One to one, one to many, many to many: nothing else exists.
- The foreign key stands on the many side; many to many needs an own table.
- `NOT NULL` and `UNIQUE` decide about the exact kind.
- Trees refer to themselves; pairs are stored in a fixed order.
- Copy what belongs to a contract.
:::
