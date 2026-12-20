# Data Modeling Patterns

:::goals
- Model many-to-many relationships that carry their own data (roles, dates, quantities)
- Store trees five ways (adjacency list, materialized path, nested sets, closure table, ltree) and pick the right one
- Replace polymorphic associations and EAV tables with designs the database can protect
- Choose between lookup tables, enums and CHECK constraints for fixed lists of values
- Design soft delete, audit history, valid-from/valid-to data and slowly changing dimensions
- Store money, addresses and tags without the classic mistakes
- Compare the three multi-tenancy models and stop one tenant's rows leaking into another's
:::

Chapters 5 to 7 taught you the theory: entities, normalization and keys. This chapter is the
practical toolbox. Experienced engineers do not invent every schema from scratch. They
recognise a shape ("this is a tree", "this needs history", "this is per-customer data") and
reach for a pattern that is known to work. Each pattern below comes with its trade-offs, so you
can explain *why* you picked it.

## Many-to-many with attributes

:::eli10 The school club register
A student can join many clubs, and a club has many students. The club teacher keeps a register:
one line per student per club. That line can hold more than names: the date the student joined
and whether they are the club captain. The register line itself is a thing worth storing.
:::

You met junction tables in Volume 1 and in Chapter 5. The important step up is noticing that the
relationship often has **its own attributes**. `order_items` in the shop database is exactly
this: it links orders and products, and it also stores `quantity` and `unit_price`. Those facts
do not belong to the order or to the product. They belong to the *pair*.

```sql
-- db: empty
CREATE TABLE users  (id int PRIMARY KEY, name text NOT NULL);
CREATE TABLE teams  (id int PRIMARY KEY, name text NOT NULL);
CREATE TABLE team_members (
  team_id   int  NOT NULL REFERENCES teams ON DELETE CASCADE,
  user_id   int  NOT NULL REFERENCES users ON DELETE CASCADE,
  role      text NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
  joined_on date NOT NULL DEFAULT current_date,
  PRIMARY KEY (team_id, user_id)
);
-- at most one owner per team: a partial unique index
CREATE UNIQUE INDEX one_owner_per_team ON team_members (team_id) WHERE role = 'owner';

INSERT INTO users VALUES (1, 'Asha'), (2, 'Ben'), (3, 'Chen');
INSERT INTO teams VALUES (1, 'Design'), (2, 'Platform');
INSERT INTO team_members (team_id, user_id, role, joined_on) VALUES
  (1, 1, 'owner', '2025-01-10'), (1, 2, 'member', '2025-02-01'),
  (2, 2, 'owner', '2025-03-05'), (2, 3, 'admin', '2025-03-06');

SELECT t.name AS team, u.name AS person, m.role, m.joined_on
FROM team_members m
JOIN teams t ON t.id = m.team_id
JOIN users u ON u.id = m.user_id
ORDER BY t.name, u.name;
```

```text
   team   | person |  role  | joined_on
----------+--------+--------+------------
 Design   | Asha   | owner  | 2025-01-10
 Design   | Ben    | member | 2025-02-01
 Platform | Ben    | owner  | 2025-03-05
 Platform | Chen   | admin  | 2025-03-06
(4 rows)
```

Three details make this junction table production-grade:

1. **The composite primary key** `(team_id, user_id)` stops the same person joining the same
   team twice. Its index also serves "who is in team X?". Add a second index on `(user_id)` if
   you often ask "which teams is person Y in?".
2. **The CHECK on `role`** keeps the vocabulary closed.
3. **The partial unique index** enforces a business rule ("one owner per team") that no plain
   constraint can express.

:::tip When the pair can repeat, the key changes
If a person may leave a team and rejoin later, `(team_id, user_id)` is no longer unique. Give
the row its own surrogate `id`, add `left_on date`, and enforce "only one *active* membership"
with a partial unique index: `UNIQUE (team_id, user_id) WHERE left_on IS NULL`. This is a
small taste of temporal modeling, covered later in this chapter.
:::

## Hierarchies: five ways to store a tree

:::eli10 A family tree on paper
You can draw a family tree in different ways. You can write next to each person "my parent is
…". You can write each person's full line of ancestors: "Grandma › Mum › Me". Or you can keep a
big list of every "is an ancestor of" pair. Each way makes some questions easy and others hard.
Databases store trees with exactly these tricks.
:::

Trees are everywhere: product categories, folders, comment threads, org charts, locations
(country › state › city). Relational tables are flat, so you need a pattern. The shop database
already has a tree: `categories` with `parent_id`.

### 1. Adjacency list (parent_id)

Each row points to its parent. It is the simplest, the most normalized and the default choice.
Moving a subtree is one `UPDATE`. Reading a whole subtree needs a recursive CTE
(Chapter 1 covers `WITH RECURSIVE` in depth):

```sql
WITH RECURSIVE tree AS (
  SELECT id, name, 1 AS depth FROM categories WHERE name = 'Electronics'
  UNION ALL
  SELECT c.id, c.name, t.depth + 1
  FROM categories c JOIN tree t ON c.parent_id = t.id
)
SELECT repeat('  ', depth - 1) || name AS category, depth FROM tree ORDER BY depth, name;
```

```text
   category    | depth
---------------+-------
 Electronics   |     1
   Accessories |     2
   Laptops     |     2
   Phones      |     2
     Audio     |     3
(5 rows)
```

Recursive queries on PostgreSQL are fast for trees of thousands of rows, especially with an
index on `parent_id`. Adjacency lists only start to hurt when trees are deep, huge and queried
constantly ("all descendants of X" on every page load).

### 2. Materialized path

Store the full path from the root in each row, for example `/1/6/9/`. "All descendants of
Accessories (id 6)" becomes a prefix search, which a B-tree index can serve:

```sql
CREATE TABLE category_paths AS
WITH RECURSIVE p AS (
  SELECT id, name, '/' || id || '/' AS path FROM categories WHERE parent_id IS NULL
  UNION ALL
  SELECT c.id, c.name, p.path || c.id || '/' FROM categories c JOIN p ON c.parent_id = p.id
)
SELECT * FROM p;

SELECT name, path FROM category_paths
WHERE path LIKE '/1/%'          -- Electronics and everything below it
ORDER BY path;
```

```text
    name     |  path
-------------+---------
 Electronics | /1/
 Laptops     | /1/4/
 Phones      | /1/5/
 Accessories | /1/6/
 Audio       | /1/6/9/
(5 rows)
```

Reads are simple and fast. The cost is on writes: moving a subtree means rewriting the path of
every row under it, and nothing stops a path from pointing at a parent that no longer exists.

:::tip Prefix searches need the right index
`LIKE '/1/%'` uses a B-tree index only if the index is built with `text_pattern_ops` (or the
database uses the C collation): `CREATE INDEX ON category_paths (path text_pattern_ops)`.
PostgreSQL also has a dedicated type for this pattern, `ltree`, shown next.
:::

### 3. ltree: materialized path with superpowers

The `ltree` extension (it ships with PostgreSQL) stores a path such as `1.6.9` as a real type,
with operators for "is ancestor of" (`@>`), "is descendant of" (`<@`), pattern matching (`~`)
and a GiST index that makes all of them fast.

```sql
CREATE EXTENSION ltree;

CREATE TABLE category_tree (id int PRIMARY KEY, name text NOT NULL, path ltree NOT NULL);
CREATE INDEX ON category_tree USING gist (path);

INSERT INTO category_tree
WITH RECURSIVE p AS (
  SELECT id, name, id::text::ltree AS path FROM categories WHERE parent_id IS NULL
  UNION ALL
  SELECT c.id, c.name, p.path || c.id::text FROM categories c JOIN p ON c.parent_id = p.id
)
SELECT * FROM p;

-- every descendant of Electronics (id 1), with its depth
SELECT name, path, nlevel(path) AS depth
FROM category_tree WHERE path <@ '1' ORDER BY path;

-- every ancestor of Audio (id 9): which paths contain 1.6.9?
SELECT name FROM category_tree WHERE path @> '1.6.9' ORDER BY nlevel(path);
```

```text
    name     | path  | depth
-------------+-------+-------
 Electronics | 1     |     1
 Laptops     | 1.4   |     2
 Phones      | 1.5   |     2
 Accessories | 1.6   |     2
 Audio       | 1.6.9 |     3
(5 rows)

    name
-------------
 Electronics
 Accessories
 Audio
(3 rows)
```

Labels may contain letters, digits, underscores and (PostgreSQL 16+) hyphens, so ids or slugs
both work. Use ids if names can change.

### 4. Nested sets

Nested sets number the tree like a walk around it: each node gets a `lft` number when you enter
it and a `rgt` number when you leave. A node's descendants are exactly the nodes whose `lft`
lies between its own `lft` and `rgt`.

```text
 Electronics 1 ───────────────────────────────── 10    Books 11 ───────────── 16
   Laptops 2─3  Phones 4─5  Accessories 6 ──── 9         Programming 12─13
                                  Audio 7─8               Fiction 14─15
```

```sql
-- db: empty
CREATE TABLE cat_ns (name text PRIMARY KEY, lft int NOT NULL, rgt int NOT NULL);
INSERT INTO cat_ns VALUES
  ('Electronics', 1, 10), ('Laptops', 2, 3), ('Phones', 4, 5), ('Accessories', 6, 9),
  ('Audio', 7, 8), ('Books', 11, 16), ('Programming', 12, 13), ('Fiction', 14, 15),
  ('Home & Kitchen', 17, 18);

SELECT child.name
FROM cat_ns parent JOIN cat_ns child ON child.lft > parent.lft AND child.rgt < parent.rgt
WHERE parent.name = 'Electronics'
ORDER BY child.lft;
```

```text
    name
-------------
 Laptops
 Phones
 Accessories
 Audio
(4 rows)
```

Reads are a single range query with no recursion. Writes are terrible: inserting one leaf
renumbers every node to its right, which can touch half the table and lock it. Nested sets were
popular in databases without recursive queries. On PostgreSQL, treat them as **legacy**: you
should recognise them in old schemas, not choose them for new ones.

### 5. Closure table

A closure table stores **every ancestor–descendant pair**, including each node paired with
itself at depth 0. It is a junction table between the tree and itself.

```sql
CREATE TABLE category_closure (
  ancestor   int NOT NULL REFERENCES categories,
  descendant int NOT NULL REFERENCES categories,
  depth      int NOT NULL,
  PRIMARY KEY (ancestor, descendant)
);

INSERT INTO category_closure
WITH RECURSIVE c AS (
  SELECT id AS ancestor, id AS descendant, 0 AS depth FROM categories
  UNION ALL
  SELECT c.ancestor, k.id, c.depth + 1
  FROM c JOIN categories k ON k.parent_id = c.descendant
)
SELECT * FROM c;

-- all descendants of Electronics, and how many products each subtree holds
SELECT cat.name, cc.depth,
       (SELECT count(*)
        FROM category_closure d JOIN products p ON p.category_id = d.descendant
        WHERE d.ancestor = cat.id) AS products_in_subtree
FROM category_closure cc JOIN categories cat ON cat.id = cc.descendant
WHERE cc.ancestor = 1
ORDER BY cc.depth, cat.name;
```

```text
    name     | depth | products_in_subtree
-------------+-------+---------------------
 Electronics |     0 |                  10
 Accessories |     1 |                   6
 Laptops     |     1 |                   2
 Phones      |     1 |                   2
 Audio       |     2 |                   2
(5 rows)
```

Closure tables keep real foreign keys (unlike paths), answer ancestor and descendant questions
with plain joins, and handle multiple trees or even DAGs (a node with two parents). The price is
storage (a deep tree of n nodes can have up to n² pairs) and write logic: inserting a node means
inserting one row per ancestor, usually done in a trigger or in application code.

### Choosing a tree pattern

| Pattern | Read subtree | Move subtree | Integrity | Use it when |
|---|---|---|---|---|
| Adjacency list | Recursive CTE | 1 row | Full FKs | Default; most trees |
| Materialized path / ltree | Index scan | Rewrite subtree | Weak | Read-heavy, deep trees |
| Nested sets | Range scan | Renumber many | Weak | Legacy only |
| Closure table | Plain join | Many rows | Full FKs | Frequent ancestor queries, DAGs |

:::tip Combine patterns
Many production schemas keep `parent_id` as the source of truth and add an `ltree` path or a
closure table as a *derived* structure, maintained by a trigger (Chapter 11). You get the
integrity of the adjacency list and the read speed of the other pattern.
:::

## Polymorphic associations and safer alternatives

:::eli10 One sticky note, many kinds of things
Imagine sticky notes that can go on a book, a toy or a lunchbox. Writing "this note is on thing
number 7" is not enough, because there is book 7, toy 7 and lunchbox 7. So you also write
"type: toy". But the school office can no longer check that toy 7 actually exists.
:::

A **polymorphic association** is one column that points to rows in *different* tables, with a
second column saying which table. Frameworks such as Rails made it popular for comments,
attachments, likes and notifications:

```pgsql
-- the polymorphic pattern: looks tidy, but the database cannot protect it
CREATE TABLE comments (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  commentable_type text   NOT NULL,     -- 'post' or 'photo'
  commentable_id   bigint NOT NULL,     -- id in posts OR photos: no foreign key possible
  body             text   NOT NULL
);
```

A foreign key must point to exactly one table, so `commentable_id` has **no foreign key**.
Deleting a post leaves orphan comments, a typo in `commentable_type` goes unnoticed, and every
query needs a `CASE` or a `UNION` to join to the right table.

There are three safer designs.

**Exclusive arc.** One nullable foreign key per parent type, plus a CHECK that exactly one is
set. `num_nonnulls()` counts the non-NULL arguments:

```sql
-- db: empty
-- expect: error
CREATE TABLE posts  (id int PRIMARY KEY, title   text NOT NULL);
CREATE TABLE photos (id int PRIMARY KEY, caption text NOT NULL);
CREATE TABLE comments (
  id       int  GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  post_id  int  REFERENCES posts  ON DELETE CASCADE,
  photo_id int  REFERENCES photos ON DELETE CASCADE,
  body     text NOT NULL,
  CONSTRAINT exactly_one_parent CHECK (num_nonnulls(post_id, photo_id) = 1)
);
INSERT INTO posts VALUES (1, 'Hello');
INSERT INTO photos VALUES (1, 'Sunset');
INSERT INTO comments (post_id, body) VALUES (1, 'Nice post');
INSERT INTO comments (photo_id, body) VALUES (1, 'Lovely colours');
INSERT INTO comments (post_id, photo_id, body) VALUES (1, 1, 'Both?');   -- refused
INSERT INTO comments (photo_id, body) VALUES (99, 'Ghost photo');         -- refused
SELECT id, post_id, photo_id, body FROM comments;
```

```text
ERROR:  new row for relation "comments" violates check constraint "exactly_one_parent"
DETAIL:  Failing row contains (3, 1, 1, Both?).

ERROR:  insert or update on table "comments" violates foreign key constraint "comments_photo_id_fkey"
DETAIL:  Key (photo_id)=(99) is not present in table "photos".

 id | post_id | photo_id |      body
----+---------+----------+----------------
  1 |       1 |          | Nice post
  2 |         |        1 | Lovely colours
(2 rows)
```

Every reference is real, and cascades work. It suits a handful of parent types. Each new type
means a new column.

**Separate junction tables.** `post_comments(post_id, comment_id)` and
`photo_comments(photo_id, comment_id)`. Clean foreign keys, but "all comments by user X" must
union them.

**Shared supertype.** Create a parent table that every commentable thing has a row in, such as
`content_items(id, kind)`. `posts.id` and `photos.id` are both foreign keys to
`content_items.id`, and `comments.item_id` references `content_items`. This is
class-table inheritance: one real foreign key, any number of types. It is the best choice when
many features (comments, likes, tags, reports) attach to many kinds of things.

## Entity–attribute–value (EAV) and why it hurts

:::eli10 One giant notebook of sticky facts
Instead of a proper form with boxes for "name", "age" and "height", you write every fact on its
own sticky note: "thing 7, colour, red". It feels flexible: you can add any fact any time. But
to read one complete thing you must collect all its notes, and nobody can check that "age" is
really a number.
:::

EAV stores data as rows of (entity, attribute, value), usually with `value` as `text`. It tempts
people building "custom fields" or product attributes that vary by category:

```sql
-- db: empty
CREATE TABLE product_attrs (
  product_id int  NOT NULL,
  attribute  text NOT NULL,
  value      text NOT NULL,
  PRIMARY KEY (product_id, attribute)
);
INSERT INTO product_attrs VALUES
  (1, 'ram_gb', '16'), (1, 'colour', 'silver'), (1, 'weight_kg', '1.4'),
  (2, 'ram_gb', '8'),  (2, 'colour', 'gold'),   (2, 'weight_kg', 'light');  -- oops

-- "laptops with at least 16 GB RAM in silver": one join per attribute
SELECT r.product_id
FROM product_attrs r
JOIN product_attrs c ON c.product_id = r.product_id AND c.attribute = 'colour'
WHERE r.attribute = 'ram_gb' AND r.value::int >= 16 AND c.value = 'silver';
```

```text
 product_id
------------
          1
(1 row)
```

It works, but look at the costs:

- **No types.** `'light'` was accepted as a weight. Cast it to `numeric` in a report and the
  whole query fails.
- **No constraints.** You cannot make `ram_gb` required, or reference another table from a value.
- **Painful queries.** Each extra attribute in a filter is one more self-join, or a pivot.
- **Poor plans.** The planner's statistics describe "value" as one mixed column, so estimates
  are bad.

:::tip What to do instead
1. If the attributes are known, **use columns**. Adding a column is cheap in PostgreSQL.
2. If they vary per category, use **a typed table per category** (`laptop_specs`,
   `book_details`) with a 1:1 key to `products`.
3. If they are truly open-ended (user-defined fields), use a **`jsonb` column**, which you can
   index, validate with CHECK constraints and query with operators. Chapter 9 covers this.

Reach for EAV only when you genuinely need per-row metadata about each attribute (who set it,
when) and you accept the query cost.
:::

## Lookup tables vs enums vs CHECK constraints

:::eli10 Three ways to keep a list of choices
A form can say "colour: red, green or blue". You can print the choices on the form itself
(CHECK), give them a special stamp only the office can change (enum), or keep them on a separate
card that anyone with permission can add to (lookup table).
:::

The shop's `orders.status` must be one of five words. There are three ways to enforce that:

```sql
-- db: empty
-- expect: error
-- 1. CHECK constraint
CREATE TABLE orders_a (id int, status text NOT NULL
  CHECK (status IN ('pending', 'paid', 'shipped', 'delivered', 'cancelled')));

-- 2. Enum type
CREATE TYPE order_status AS ENUM ('pending', 'paid', 'shipped', 'delivered', 'cancelled');
CREATE TABLE orders_b (id int, status order_status NOT NULL);

-- 3. Lookup table with a foreign key
CREATE TABLE order_statuses (code text PRIMARY KEY, label text NOT NULL, is_final boolean);
INSERT INTO order_statuses VALUES ('pending', 'Pending', false), ('paid', 'Paid', false),
  ('shipped', 'Shipped', false), ('delivered', 'Delivered', true),
  ('cancelled', 'Cancelled', true);
CREATE TABLE orders_c (id int, status text NOT NULL REFERENCES order_statuses);

INSERT INTO orders_b VALUES (1, 'shiped');       -- typo is refused
ALTER TYPE order_status ADD VALUE 'refunded' AFTER 'delivered';
SELECT unnest(enum_range(NULL::order_status)) AS status_in_order;
```

```text
ERROR:  invalid input value for enum order_status: "shiped"

ALTER TYPE

 status_in_order
-----------------
 pending
 paid
 shipped
 delivered
 refunded
 cancelled
(6 rows)
```

| | CHECK | Enum | Lookup table |
|---|---|---|---|
| Add a value | Replace the constraint | `ALTER TYPE … ADD VALUE` | `INSERT` a row |
| Remove/rename a value | Replace the constraint | Rename only; removal is hard | `DELETE` / `UPDATE` |
| Extra data per value | No | No | Yes (label, sort order, flags) |
| Sort order | Text order | Declaration order | Any column you add |
| Storage | The text | 4 bytes | The key |

Rules of thumb:

- **CHECK** for short, stable lists owned by developers (`role IN ('owner','admin','member')`).
- **Lookup table** when non-developers manage the list, when each value needs extra data, or when
  the list will change often. It is the most flexible and the most normalized.
- **Enum** when you want a compact, ordered type and the list only ever grows. Removing a value
  means creating a new type and migrating every column, which Volume 4 shows is painful on big
  tables.

## Soft delete

:::eli10 The recycle bin
When you delete a file on your computer, it usually goes to the recycle bin first. It looks gone,
but you can bring it back. Soft delete is a recycle bin for rows: instead of removing a row, you
mark it as deleted.
:::

Soft delete adds a `deleted_at timestamptz` column. `NULL` means the row is alive. Deleting sets
the timestamp. Teams use it for undo, for support ("the customer deleted their project by
mistake") and for keeping history that other rows still reference.

```sql
-- db: empty
-- expect: error
CREATE TABLE accounts (
  id         int  GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email      text NOT NULL,
  deleted_at timestamptz
);
-- unique only among live rows: a deleted email can be registered again
CREATE UNIQUE INDEX accounts_email_live ON accounts (lower(email)) WHERE deleted_at IS NULL;
CREATE VIEW live_accounts AS SELECT id, email FROM accounts WHERE deleted_at IS NULL;

INSERT INTO accounts (email) VALUES ('asha@example.com'), ('ben@example.com');
UPDATE accounts SET deleted_at = '2025-06-01' WHERE email = 'asha@example.com';
INSERT INTO accounts (email) VALUES ('asha@example.com');     -- allowed: old one is deleted
INSERT INTO accounts (email) VALUES ('BEN@example.com');      -- refused: Ben is still live
SELECT * FROM live_accounts ORDER BY id;
```

```text
ERROR:  duplicate key value violates unique constraint "accounts_email_live"
DETAIL:  Key (lower(email))=(ben@example.com) already exists.

 id |      email
----+------------------
  2 | ben@example.com
  3 | asha@example.com
(2 rows)
```

:::warning Soft delete is not free
- **Every query must remember the filter.** Forget `WHERE deleted_at IS NULL` once and deleted
  data shows up. Views (Chapter 4) or row-level security (Volume 3) reduce the risk.
- **Plain UNIQUE constraints break** unless you make them partial, as above.
- **Foreign keys do not know** about soft delete: a live order can point to a deleted customer.
- **Privacy laws** (such as GDPR's right to erasure) may require a real delete or anonymisation.
- **Tables grow forever**, and indexes with them.

A popular alternative is the **archive table**: on delete, move the row into `accounts_deleted`
(a trigger can do this) and really delete it from the live table. Live queries stay simple and
fast, and the history is still there.
:::

## Audit and history tables

:::eli10 The diary of changes
A shop's price tag shows today's price. But the shop owner also keeps a diary: "on 1 March the
laptop went from 1,599 to 1,499". The price tag answers "what is it now?" The diary answers
"what was it then, and who changed it?"
:::

Most tables store only the current state. When the business asks "what did this look like last
month?" or "who changed it?", you need history. There are two common shapes:

1. **An audit log**: one generic table for every change in many tables, usually written by a
   trigger, holding the table name, the operation, old and new values as `jsonb`, who and when.
   Great for compliance and debugging. Chapter 11 builds one.
2. **A history table per entity**: `product_prices(product_id, price, valid_from, valid_to)`.
   Typed, queryable, perfect when the history is part of the business logic (invoices, price
   charts, contracts).

The second shape is the doorway to temporal data.

## Temporal data: valid-from and valid-to

:::eli10 The "from … until …" label
A school timetable says "Mrs Lee teaches maths from September until December, then Mr Ito
takes over". Every fact has a time window. To answer "who taught maths on 3 October?" you find
the window that contains that day.
:::

Temporal tables give each row a validity period. PostgreSQL's **range types** (`daterange`,
`tstzrange`) are ideal: one column holds both ends, `@>` asks "does this range contain this
moment?", and an **exclusion constraint** forbids overlapping periods. PostgreSQL 18 adds
**temporal primary keys** with `WITHOUT OVERLAPS`, which build that exclusion constraint for
you (it needs the `btree_gist` extension for the plain columns).

```sql
-- db: empty
-- expect: error
CREATE EXTENSION btree_gist;

CREATE TABLE product_prices (
  product_id int           NOT NULL,
  valid      daterange     NOT NULL,
  price      numeric(10,2) NOT NULL CHECK (price >= 0),
  PRIMARY KEY (product_id, valid WITHOUT OVERLAPS)       -- PostgreSQL 18+
);

INSERT INTO product_prices VALUES
  (1, '[2025-01-01,2025-03-01)', 1599.00),
  (1, '[2025-03-01,2025-11-28)', 1499.00),
  (1, '[2025-11-28,)',           1299.00);     -- open-ended: valid until further notice

-- overlapping period is refused
INSERT INTO product_prices VALUES (1, '[2025-02-15,2025-04-01)', 1549.00);

-- what did product 1 cost on 10 June 2025, and what does it cost "now"?
SELECT price FROM product_prices WHERE product_id = 1 AND valid @> date '2025-06-10';
SELECT price FROM product_prices WHERE product_id = 1 AND upper_inf(valid);
```

```text
ERROR:  conflicting key value violates exclusion constraint "product_prices_pkey"
DETAIL:  Key (product_id, valid)=(1, [2025-02-15,2025-04-01)) conflicts with existing key (product_id, valid)=(1, [2025-01-01,2025-03-01)).

  price
---------
 1499.00
(1 row)

  price
---------
 1299.00
(1 row)
```

On PostgreSQL 17 or older, write the constraint yourself:
`EXCLUDE USING gist (product_id WITH =, valid WITH &&)`. PostgreSQL 18 also supports temporal
foreign keys (`FOREIGN KEY (product_id, PERIOD valid) REFERENCES …`), which check that a
child's period is covered by the parent's periods.

:::concept Half-open ranges and two kinds of time
Use **half-open** ranges `[start, end)`: the start is included, the end is not. Then one period
ends exactly where the next begins, with no gaps or double-counted days. That is PostgreSQL's
default for discrete ranges like `daterange`.

Experts also separate two time axes. **Valid time** is when a fact was true in the real world
("the price was 1,499 from March"). **Transaction time** (or system time) is when the database
learned it ("we entered that price on 5 March"). A table with both is called **bitemporal**. It
lets you answer "what did we *think* the price was on 1 April?", which matters for finance,
insurance and audits. Most apps need only valid time plus an audit log.
:::

## Slowly changing dimensions

:::eli10 Remembering where a customer used to live
If a customer moves from Mumbai to London, do you rewrite their city (forget Mumbai), or keep a
new line for London and mark the Mumbai line as old? It depends on whether last year's sales
report should still say "Mumbai".
:::

"Slowly changing dimension" (SCD) is the data-warehouse name for attributes that change now and
then, like a customer's city or a product's category. Volume 5 covers star schemas; the patterns
apply to any reporting table:

| Type | What happens on change | History kept |
|---|---|---|
| Type 1 | Overwrite the value | None |
| Type 2 | Close the current row, insert a new row with a new surrogate key | Full |
| Type 3 | Keep `previous_city` next to `city` | One step |

Type 2 is the important one. Facts (orders) point to the *version* of the customer that was true
at the time:

```sql
-- db: empty
CREATE TABLE dim_customer (
  customer_key int  GENERATED ALWAYS AS IDENTITY PRIMARY KEY,   -- one per version
  customer_id  int  NOT NULL,                                   -- the business id
  city         text NOT NULL,
  valid_from   date NOT NULL,
  valid_to     date,                                            -- NULL = current
  is_current   boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX one_current_version ON dim_customer (customer_id) WHERE is_current;

INSERT INTO dim_customer (customer_id, city, valid_from) VALUES (1, 'Mumbai', '2024-01-01');

-- the customer moves: close the old version, open a new one (in one transaction)
BEGIN;
UPDATE dim_customer SET valid_to = '2025-06-01', is_current = false
WHERE customer_id = 1 AND is_current;
INSERT INTO dim_customer (customer_id, city, valid_from) VALUES (1, 'London', '2025-06-01');
COMMIT;

SELECT customer_key, customer_id, city, valid_from, valid_to, is_current
FROM dim_customer ORDER BY customer_key;
```

```text
 customer_key | customer_id |  city  | valid_from |  valid_to  | is_current
--------------+-------------+--------+------------+------------+------------
            1 |           1 | Mumbai | 2024-01-01 | 2025-06-01 | f
            2 |           1 | London | 2025-06-01 |            | t
(2 rows)
```

An order placed in March 2025 stores `customer_key = 1` and reports "Mumbai" forever. An order
in July stores `customer_key = 2`. Reports group by `city` without any date logic.

## Money and currency

:::eli10 Counting coins, not guessing
A cashier never says "about 3.10 dollars". Money must add up exactly, to the last cent. Computers
store some numbers as close guesses, and that is fine for distances but not for money.
:::

Three rules cover almost every money bug:

1. **Never use `real` or `double precision` for money.** They are binary floating point and
   cannot represent 0.10 exactly.
2. **Use `numeric(p,s)`** (exact decimal) or an **integer of minor units** (cents). Both are
   exact. Integers are faster and map cleanly to JavaScript numbers up to 2⁵³; `numeric` is
   clearer and handles currencies with three decimals or fractional unit prices.
3. **Store the currency next to the amount** (`currency char(3)` holding an ISO 4217 code like
   `'EUR'`) whenever more than one currency can exist. An amount without a currency is a bug
   waiting for international customers.

```sql
SELECT 0.1::float8 + 0.2::float8 = 0.3::float8 AS float_equal,
       0.1::numeric + 0.2::numeric = 0.3       AS numeric_equal,
       sum(x)::float8                          AS float_sum_of_cents
FROM (SELECT 0.01::float8 AS x FROM generate_series(1, 1000)) t;
```

```text
 float_equal | numeric_equal | float_sum_of_cents
-------------+---------------+--------------------
 f           | t             |  9.999999999999831
(1 row)
```

The floating-point sum of a thousand cents is not exactly 10. Now imagine that in an invoice
total. And avoid PostgreSQL's `money` type: its formatting depends on the server's locale
setting and it cannot hold a currency per row.

:::tip Money modeling checklist
- `amount numeric(12,2) NOT NULL CHECK (amount >= 0)` plus `currency char(3) NOT NULL`.
- Store **the price actually charged** on the order line (the shop's `order_items.unit_price`
  does this), never only a reference to today's price.
- Decide where rounding happens (per line or per invoice) and do it explicitly with `round()`.
- Exchange rates belong in their own table with a date: `fx_rates(day, from_ccy, to_ccy, rate)`.
- On the JavaScript side, node-postgres returns `numeric` as a **string** on purpose, so you
  never lose precision silently. Volume 4 shows how to handle it.
:::

## Addresses

Addresses look simple and are not. A few rules from real systems:

- **Put addresses in their own table** when a customer can have several (home, work, billing,
  shipping): `addresses(id, customer_id, kind, line1, line2, city, region, postal_code,
  country_code)`.
- **Snapshot the address onto the order.** If an order references `addresses.id` and the
  customer later edits that address, last year's invoice changes. Copy the shipping address into
  the order (as columns or a `jsonb` value) at checkout time, the same way you copy the price.
- **Don't over-structure.** Countries format addresses very differently: not every country has
  states or postal codes, and house numbers come before or after the street. Two free text lines
  plus city, region, postal code and an ISO 3166 country code is a robust minimum.
- Postal codes are **text**, never integers (leading zeros, letters, spaces).

## Tags

:::eli10 Stickers on a lunchbox
You can put stickers on your lunchbox: "red", "school", "favourite". A lunchbox can have many
stickers and the same sticker can be on many lunchboxes.
:::

Tags are a many-to-many relationship. There are two good designs.

**A junction table** (`tags` + `product_tags`) is the normalized choice: tags can have their own
data (colour, description), you can rename a tag in one place, and counting "products per tag"
is a plain `GROUP BY`.

**An array column** `tags text[]` with a GIN index is the pragmatic choice when tags are just
labels. One row holds everything, and the containment operators are fast:

```sql
CREATE TABLE product_labels (product_id int PRIMARY KEY REFERENCES products, tags text[]);
CREATE INDEX ON product_labels USING gin (tags);
INSERT INTO product_labels VALUES
  (1, '{laptop,work,premium}'), (2, '{laptop,student}'),
  (8, '{audio,premium}'), (10, '{book,student}');

SELECT p.name, l.tags
FROM product_labels l JOIN products p ON p.id = l.product_id
WHERE l.tags @> '{premium}'            -- has the tag
   OR l.tags && '{student,gift}'       -- has any of these tags
ORDER BY p.name;
```

```text
            name             |         tags
-----------------------------+-----------------------
 Laptop Air 13               | {laptop,student}
 Laptop Pro 14               | {laptop,work,premium}
 Learning SQL Step by Step   | {book,student}
 Noise-Cancelling Headphones | {audio,premium}
(4 rows)
```

Arrays cannot enforce that each tag exists in a master list, renaming a tag means updating many
rows, and "count products per tag" needs `unnest`. Choose the junction table when tags are an
important, managed part of the product; choose the array for lightweight labels.

## Multi-tenancy

:::eli10 One building, many families
A SaaS app serves many customer companies ("tenants"). You can put every family in one big
house with name labels on everything (shared tables), give each family its own flat in the same
building (a schema per tenant), or give each family its own house (a database per tenant).
:::

| Model | How | Strengths | Weaknesses |
|---|---|---|---|
| Shared tables | `tenant_id` column on every table | Cheapest; one migration; easy cross-tenant reports | One missing filter leaks data; noisy neighbours |
| Schema per tenant | `CREATE SCHEMA tenant_42`, same tables in each | Clear separation; per-tenant restore | Migrations run N times; thousands of schemas strain the catalog |
| Database per tenant | Separate database or cluster | Strongest isolation; per-tenant scaling and region | Most expensive; connection and ops overhead |

Most SaaS products start with **shared tables** and move their biggest customers to dedicated
databases later. The shared model needs two disciplines:

1. **Every query filters by tenant.** Enforce it with row-level security policies, so the
   database itself adds the filter (Volume 3, Chapter 10; Volume 4 shows the migration).
2. **References must not cross tenants.** A plain foreign key on `project_id` happily lets
   tenant A's task point to tenant B's project. Include `tenant_id` in the keys:

```sql
-- db: empty
-- expect: error
CREATE TABLE tenants (id int PRIMARY KEY, name text NOT NULL);
CREATE TABLE projects (
  tenant_id int NOT NULL REFERENCES tenants,
  id        int GENERATED ALWAYS AS IDENTITY,
  name      text NOT NULL,
  PRIMARY KEY (tenant_id, id)
);
CREATE TABLE tasks (
  tenant_id  int NOT NULL,
  id         int GENERATED ALWAYS AS IDENTITY,
  project_id int NOT NULL,
  title      text NOT NULL,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, project_id) REFERENCES projects (tenant_id, id)
);
INSERT INTO tenants VALUES (1, 'Acme Bakery'), (2, 'Blue Garage');
INSERT INTO projects (tenant_id, name) VALUES (1, 'New menu'), (2, 'Winter tyres');
INSERT INTO tasks (tenant_id, project_id, title) VALUES (1, 1, 'Taste test');  -- fine
INSERT INTO tasks (tenant_id, project_id, title) VALUES (1, 2, 'Sneaky task'); -- refused
```

```text
ERROR:  insert or update on table "tasks" violates foreign key constraint "tasks_tenant_id_project_id_fkey"
DETAIL:  Key (tenant_id, project_id)=(1, 2) is not present in table "projects".
```

Project 2 exists, but it belongs to tenant 2, so the composite foreign key refuses the row. The
leading `tenant_id` in every primary key also clusters each tenant's rows together in the
indexes and makes it easy to shard by tenant later (Volume 5).

## Practice

:::question Q1. Why does a polymorphic `commentable_type` / `commentable_id` pair hurt data integrity?
**Answer:** A foreign key can reference only one table, so `commentable_id` cannot have one. The
database will accept ids that do not exist, will not cascade or block deletes of the parent, and
will accept misspelled type names. Exclusive arcs, separate junction tables or a shared supertype
table keep real foreign keys.
:::

:::question Q2. Which tree pattern would you choose for a product category tree of 300 rows that changes a few times a month?
**Answer:** An adjacency list (`parent_id`). It is fully protected by foreign keys, moving a
branch is one update, and recursive CTEs read a few hundred rows in well under a millisecond.
The other patterns solve problems this tree does not have.
:::

:::question Q3. What does this return?
```pgsql
SELECT '1.6.9'::ltree <@ '1.6'::ltree AS a,
       '1.6'::ltree   <@ '1.6.9'::ltree AS b;
```

**Answer:** `a` is `true` and `b` is `false`. `<@` means "is a descendant of (or equal to)".
`1.6.9` (Audio) sits under `1.6` (Accessories), but not the other way round.
:::

:::question Q4. In soft delete, why must a unique index on email be partial?
**Answer:** A plain unique index counts deleted rows too, so a person who deleted their account
could never sign up again with the same email. `CREATE UNIQUE INDEX … (email) WHERE deleted_at IS
NULL` enforces uniqueness only among live rows.
:::

:::question Q5. Why are half-open ranges `[start, end)` preferred for validity periods?
**Answer:** Consecutive periods can share a boundary (`[Jan 1, Mar 1)` then `[Mar 1, …)`) with no
gap and no overlap, so a point in time always matches exactly one row. With closed ranges you
must use "end minus one day/microsecond", which is error-prone and type-dependent.
:::

:::question Q6. When is an enum the wrong choice for a list of values?
**Answer:** When values must be removed or reordered, when the list is edited by non-developers,
or when each value needs extra data (a label, a sort order, a flag such as `is_final`). Enum
values can be added and renamed but not dropped without rebuilding the type. A lookup table
handles all of these.
:::

:::question Q7. In a shared-table multi-tenant schema, what does `FOREIGN KEY (tenant_id, project_id) REFERENCES projects (tenant_id, id)` give you that `FOREIGN KEY (project_id) REFERENCES projects (id)` does not?
**Answer:** It guarantees the referenced project belongs to the same tenant as the referencing
row. The single-column version only checks that the project exists somewhere, so a bug could
attach tenant A's task to tenant B's project.
:::

:::question Q8. Why should an order store the shipping address and unit price instead of only referencing the customer's address and the product's price?
**Answer:** Orders are historical facts. If they only reference current data, editing an address
or changing a price silently rewrites old orders and invoices. Copying the values at checkout
freezes what was actually agreed.
:::

:::exercise Category breadcrumbs
The web team wants breadcrumbs such as `Electronics › Accessories › Audio` for every category in
the sample shop database, sorted alphabetically by the breadcrumb. Build them with the adjacency
list (`categories.parent_id`), without creating any table.

**Solution**

```sql
WITH RECURSIVE crumbs AS (
  SELECT id, name, name AS breadcrumb FROM categories WHERE parent_id IS NULL
  UNION ALL
  SELECT c.id, c.name, crumbs.breadcrumb || ' › ' || c.name
  FROM categories c JOIN crumbs ON c.parent_id = crumbs.id
)
SELECT breadcrumb FROM crumbs ORDER BY breadcrumb;
```

```text
            breadcrumb
-----------------------------------
 Books
 Books › Fiction
 Books › Programming
 Electronics
 Electronics › Accessories
 Electronics › Accessories › Audio
 Electronics › Laptops
 Electronics › Phones
 Home & Kitchen
(9 rows)
```

The anchor row starts each root with its own name. The recursive part appends one child name per
level. This is the materialized path computed on the fly; store it (or an `ltree`) only if this
query becomes hot.
:::

:::exercise Likes on many kinds of content
Users can "like" products and reviews in the shop. The team proposes
`likes(liked_type text, liked_id int, customer_id int)`. Design a version with real foreign keys
that also stops a customer liking the same thing twice, and show that a like on a missing review
is refused.

**Solution**

```sql
-- expect: error
CREATE TABLE likes (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id int NOT NULL REFERENCES customers,
  product_id  int REFERENCES products ON DELETE CASCADE,
  review_id   int REFERENCES reviews  ON DELETE CASCADE,
  CHECK (num_nonnulls(product_id, review_id) = 1)
);
CREATE UNIQUE INDEX likes_once_product ON likes (customer_id, product_id)
  WHERE product_id IS NOT NULL;
CREATE UNIQUE INDEX likes_once_review ON likes (customer_id, review_id)
  WHERE review_id IS NOT NULL;

INSERT INTO likes (customer_id, product_id) VALUES (1, 3);
INSERT INTO likes (customer_id, review_id) VALUES (1, 2);
INSERT INTO likes (customer_id, review_id) VALUES (1, 999);   -- no such review
INSERT INTO likes (customer_id, product_id) VALUES (1, 3);    -- liked twice
SELECT count(*) AS likes FROM likes;
```

```text
ERROR:  insert or update on table "likes" violates foreign key constraint "likes_review_id_fkey"
DETAIL:  Key (review_id)=(999) is not present in table "reviews".

ERROR:  duplicate key value violates unique constraint "likes_once_product"
DETAIL:  Key (customer_id, product_id)=(1, 3) already exists.

 likes
-------
     2
(1 row)
```

The exclusive arc keeps one real foreign key per target type, the CHECK makes sure exactly one is
set, and the two partial unique indexes stop duplicates per target.
:::

:::exercise Price history for the shop
Finance wants to know what each product cost on any given day. Create a `price_history` table
for the shop's products with a `daterange` validity period that cannot overlap per product.
Load two periods for product 3 (Phone X: 849.00 from 2025-01-01, then 799.00 from 2025-04-01,
open-ended), and answer "what did Phone X cost on 2025-02-14 and on 2025-09-01?" in one query.

**Solution**

```sql
CREATE EXTENSION btree_gist;
CREATE TABLE price_history (
  product_id int NOT NULL REFERENCES products,
  valid      daterange NOT NULL,
  price      numeric(10,2) NOT NULL CHECK (price >= 0),
  EXCLUDE USING gist (product_id WITH =, valid WITH &&)
);
INSERT INTO price_history VALUES
  (3, '[2025-01-01,2025-04-01)', 849.00),
  (3, '[2025-04-01,)',           799.00);

SELECT d.day, h.price
FROM (VALUES (date '2025-02-14'), (date '2025-09-01')) AS d(day)
JOIN price_history h ON h.product_id = 3 AND h.valid @> d.day
ORDER BY d.day;
```

```text
    day     | price
------------+--------
 2025-02-14 | 849.00
 2025-09-01 | 799.00
(2 rows)
```

The explicit `EXCLUDE` constraint works on every supported PostgreSQL version; on 18+ you could
write `PRIMARY KEY (product_id, valid WITHOUT OVERLAPS)` instead. Joining a `VALUES` list of
dates against `valid @> day` answers several "as of" questions at once.
:::

:::remember
- A junction table often carries its own facts (role, quantity, dates); give it a composite key
  and partial unique indexes for business rules.
- Default to an adjacency list for trees; add `ltree` or a closure table when reads demand it;
  treat nested sets as legacy.
- Polymorphic `type` + `id` columns cannot have foreign keys; prefer exclusive arcs, separate
  junction tables or a shared supertype.
- EAV throws away types, constraints and good plans; use columns, per-category tables or `jsonb`.
- CHECK for small stable lists, lookup tables for managed lists with extra data, enums for
  append-only ordered lists.
- Soft delete needs partial unique indexes and a filter on every query; consider archive tables.
- Model time with half-open ranges and exclusion constraints (or `WITHOUT OVERLAPS` in
  PostgreSQL 18); SCD Type 2 keeps one row per version.
- Money is `numeric` or integer cents plus a currency code, never floating point; snapshot prices
  and addresses onto orders.
- In shared-table multi-tenancy, put `tenant_id` in every key and foreign key, and add RLS.
:::
