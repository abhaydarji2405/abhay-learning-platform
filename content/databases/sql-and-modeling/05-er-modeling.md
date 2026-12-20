# Entity-Relationship Modeling

:::goals
- Name the building blocks of a data model: entities, attributes, relationships, cardinality and optionality
- Read and draw crow's-foot notation, and write it as Mermaid `erDiagram` code
- Go from a written product brief to an ER diagram step by step, using a course platform as the worked example
- Turn every kind of relationship (1:1, 1:N, N:M, recursive) into tables with the right keys and constraints
- Model junction tables that carry their own attributes, and weak entities that depend on a parent
- Review a model with non-technical stakeholders by reading it out loud as sentences
:::

## Why model before you build

:::eli10 The plan before the treehouse
You could start nailing planks to a tree and see what happens. Or you could draw the treehouse
first: where the door goes, how many rooms, how the ladder connects. Drawing costs ten minutes
and an eraser. Moving a wall after it is built costs a weekend. A data model is the drawing for
your database: boxes for the **things** you store, lines for how they **connect**.
:::

Tables are hard to change once an app, reports and other teams depend on them (Volume 4 is a
whole volume about changing them safely). An **entity-relationship (ER) model** lets you find
mistakes while they are still cheap: "wait, can a course have two teachers?" is a 30-second
conversation at the whiteboard, and a three-week migration in production.

Modeling usually happens at three levels of detail:

| Level | Shows | Audience |
|---|---|---|
| Conceptual | Main entities and how they relate, no columns | Product owners, domain experts |
| Logical | All attributes, keys, cardinalities, N:M resolved | Developers, reviewers |
| Physical | Exact tables, types, indexes, constraints for one database | The migration you will write |

This chapter moves through all three. Chapter 6 (normalization) checks a logical model for
redundancy, Chapter 7 picks the keys, and Chapter 8 covers recurring patterns such as trees,
history tables and multi-tenancy.

## The building blocks

### Entities

:::eli10 Things you would make a card for
If you kept your data in a box of index cards, an **entity** is a kind of card: a "student"
card, a "course" card. Each card in the box is one **instance**. If you would never make a
separate card for something, it is probably not an entity, just a detail written on another
card.
:::

An **entity** is a thing the business cares about and needs to remember facts about: a
customer, an order, a course, a lesson. Each entity becomes (roughly) one table. Each instance
becomes a row.

Good entities have **identity**: you can tell two of them apart, and they have a life of their
own (created, changed, deleted). "Price" is not an entity; it is a fact about a product. "Price
change" might be an entity, if the business needs a history of them.

### Attributes

An **attribute** is a fact about an entity: a course's title, a user's email. Attributes become
columns. Watch for four special kinds:

| Kind | Example | How it usually becomes tables |
|---|---|---|
| Simple | `email` | One column |
| Composite | `address` = street + city + postcode | Several columns (or its own table if shared or repeated) |
| Multi-valued | a user's several phone numbers | A **separate table** (one row per value), not a comma list |
| Derived | a course's average rating, a person's age | Usually **computed** in queries, not stored (Chapter 6 on when to store it) |

### Relationships

A **relationship** is a meaningful connection between entities, named with a verb: an instructor
**teaches** a course, a student **enrolls in** a course. Relationships become foreign keys or
junction tables.

### Cardinality and optionality

Every relationship has two questions per side:

- **Cardinality** (the maximum): can there be **one** or **many**?
- **Optionality** (the minimum): can there be **zero**, or must there be at least one?

Ask them out loud, in both directions:

```text
"Can a course have more than one lesson?"     yes  → many
"Can a course exist with zero lessons?"       yes  → optional (a draft course)
"Can a lesson belong to more than one course?" no  → one
"Can a lesson exist without a course?"         no  → mandatory
```

So: one course has **zero or many** lessons; each lesson belongs to **exactly one** course.

## Crow's-foot notation

:::eli10 Bird feet on the lines
In crow's-foot drawings, the end of each line tells you "how many". A line that splits into
three toes, like a bird's foot, means **many**. A short bar means **one**. A small circle means
**zero** (optional). Each end has two marks: the inner one is the minimum, the outer one is the
maximum.
:::

```text
 Symbol at a line end    Meaning          Mermaid code
 ---------------------   --------------   ------------
   --||                  exactly one        ||
   --o|                  zero or one        |o  (left side) / o| (right side)
   --|<                  one or many        }|  (left side) / |{ (right side)
   --o<                  zero or many       }o  (left side) / o{ (right side)
```

In Mermaid, a relationship line is written `ENTITY_A <left-end>--<right-end> ENTITY_B : "label"`.
The left end describes how many A's relate to one B; the right end how many B's relate to one A.
Here is the sample shop database you have used all along:

```mermaid
erDiagram
  CUSTOMERS ||--o{ ORDERS : "places"
  ORDERS ||--|{ ORDER_ITEMS : "contains"
  PRODUCTS ||--o{ ORDER_ITEMS : "appears in"
  CATEGORIES |o--o{ PRODUCTS : "groups"
  CATEGORIES |o--o{ CATEGORIES : "is parent of"
  PRODUCTS ||--o{ REVIEWS : "receives"
  CUSTOMERS ||--o{ REVIEWS : "writes"
  EMPLOYEES |o--o{ EMPLOYEES : "manages"
```

Read each line in both directions:

- `CUSTOMERS ||--o{ ORDERS`: each order is placed by **exactly one** customer; a customer places
  **zero or many** orders.
- `ORDERS ||--|{ ORDER_ITEMS`: an order contains **one or many** items (an empty order makes no
  sense); each item belongs to exactly one order.
- `CATEGORIES |o--o{ PRODUCTS`: a product is in **zero or one** category (the Smart Watch has
  none); a category groups zero or many products.
- `EMPLOYEES |o--o{ EMPLOYEES`: a **recursive** (self) relationship. Each employee has zero or one
  manager; a manager manages zero or many employees.

:::note Other notations
You may also meet **Chen notation** (entities as rectangles, relationships as diamonds,
attributes as ovals; common in textbooks) and **UML class diagrams** (multiplicities written as
`1`, `0..1`, `1..*`, `0..*`). They express the same ideas. Crow's foot is the most common in
industry tools (dbdiagram.io, DBeaver, DataGrip, pgModeler) and is what Mermaid draws.
:::

## Worked example: a course platform

Let's model a real product from a written brief, the way you would at work.

### Step 1: read the brief

:::note The brief from the product owner
"We are building an online course platform. People sign up with their name and email. Some of
them become **instructors**, with a short bio and a payout email. An instructor creates
**courses**; big courses can have **co-instructors**, and we need to know who owns the course.
Each course belongs to one **category** and has a title, a price and a publish date (drafts have
none). A course is split into **sections**, and each section has **lessons** in a fixed order.
A lesson is a video, an article or a quiz, with a duration. Students **enroll** in courses; we
record when and the price they paid, because prices change and we run discounts. Students tick
off lessons as they **complete** them. A student can **review** a course once, with a rating from
1 to 5 and an optional comment. Some courses require other courses first (**prerequisites**)."
:::

Try sketching boxes and lines yourself before reading on; the rest of this section works through
it step by step.

### Step 2: find entities and relationships

Underline the **nouns** (candidate entities) and **verbs** (candidate relationships):

| Nouns | Entity? |
|---|---|
| person / user, student | Yes: **users**. "Student" is a role, not a separate thing: a student is a user who enrolled |
| instructor | Yes, as an **instructor profile** with its own facts (bio, payout email), 1:1 with a user |
| course, category, section, lesson | Yes |
| enrollment, completion, review | Yes: these are relationships that carry **their own data**, so they become entities |
| prerequisite | A relationship between a course and another course |
| name, email, title, price, bio, rating, duration | No: attributes |

| Verbs | Relationship |
|---|---|
| user **becomes** instructor | users 1 : 0..1 instructor_profiles |
| instructor **creates / co-teaches** course | instructors N : M courses, with a role (owner / co-instructor) |
| course **belongs to** category | categories 1 : N courses |
| course **is split into** sections, section **has** lessons | courses 1 : N sections 1 : N lessons |
| student **enrolls in** course | users N : M courses, with enrolled_at and price paid |
| student **completes** lesson | enrollments N : M lessons, with completed_at |
| student **reviews** course | users N : M courses, at most one review per pair |
| course **requires** course | courses N : M courses (recursive) |

:::tip Roles are not entities
"Student", "buyer", "admin", "author" are usually **roles** a person plays, not different kinds
of person. Model one `users` entity and express roles through relationships (enrollments) or a
profile table (instructor_profiles). Otherwise the same human ends up with two accounts and two
emails the day they both teach and learn.
:::

### Step 3: decide cardinality and optionality

Ask the two questions for each relationship, and write down the answers the product owner gave:

```text
users – instructor_profiles  user has 0..1 profile;       profile has exactly 1 user
categories – courses         category has 0..N courses;   course has exactly 1 category
courses – sections           course has 0..N sections;    section has exactly 1 course
sections – lessons           section has 0..N lessons;    lesson has exactly 1 section
users – courses (enroll)     user enrolls in 0..N;        course has 0..N students
users – courses (review)     0..N each way, at most 1 review per (user, course)
instructors – courses        instructor teaches 0..N;     course has 1..N instructors
courses – courses (prereq)   course requires 0..N;        is required by 0..N
```

### Step 4: resolve many-to-many relationships

A relational table cannot hold "many" on both sides directly. Every N:M relationship becomes a
**junction table** (also called associative entity, link table or bridge table) with a foreign key
to each side. When the relationship has its own facts, those facts live in the junction table:

- `course_instructors (course_id, instructor_id, role)`
- `enrollments (user_id, course_id, enrolled_at, price_paid)`
- `lesson_progress (enrollment_id, lesson_id, completed_at)`
- `reviews (user_id, course_id, rating, comment, created_at)`
- `course_prerequisites (course_id, required_course_id)`

### Step 5: draw it

The full model has 11 entities, so we draw it as two diagrams that share `COURSES` and `USERS`.
First, people and catalogue:

```mermaid
erDiagram
  USERS ||--o| INSTRUCTOR_PROFILES : "may become"
  INSTRUCTOR_PROFILES ||--o{ COURSE_INSTRUCTORS : "teaches as"
  COURSES ||--|{ COURSE_INSTRUCTORS : "is taught by"
  CATEGORIES ||--o{ COURSES : "groups"
  COURSES ||--o{ COURSE_PREREQUISITES : "requires"
  COURSES ||--o{ COURSE_PREREQUISITES : "is required by"
  USERS {
    bigint id PK
    text email UK
    text name
  }
  INSTRUCTOR_PROFILES {
    bigint user_id PK
    text bio
    text payout_email
  }
  COURSE_INSTRUCTORS {
    bigint course_id PK
    bigint instructor_id PK
    text role
  }
  COURSES {
    bigint id PK
    bigint category_id FK
    text title
    numeric price
    timestamptz published_at
  }
```

Then content and learning:

```mermaid
erDiagram
  COURSES ||--o{ SECTIONS : "is split into"
  SECTIONS ||--o{ LESSONS : "contains"
  USERS ||--o{ ENROLLMENTS : "enrolls via"
  COURSES ||--o{ ENROLLMENTS : "has"
  ENROLLMENTS ||--o{ LESSON_PROGRESS : "tracks"
  LESSONS ||--o{ LESSON_PROGRESS : "completed in"
  USERS ||--o{ REVIEWS : "writes"
  COURSES ||--o{ REVIEWS : "receives"
  SECTIONS {
    bigint id PK
    bigint course_id FK
    int position
    text title
  }
  LESSONS {
    bigint id PK
    bigint section_id FK
    int position
    text kind
    int duration_sec
  }
  ENROLLMENTS {
    bigint id PK
    bigint user_id FK
    bigint course_id FK
    timestamptz enrolled_at
    numeric price_paid
  }
  LESSON_PROGRESS {
    bigint enrollment_id PK
    bigint lesson_id PK
    timestamptz completed_at
  }
```

:::tip Keep diagrams readable
A diagram with 40 boxes helps nobody. Draw one diagram per area of the business (billing,
catalogue, learning), each with 5 to 8 entities, and let shared entities appear in several. Show
only key columns in conceptual diagrams; save the full column lists for the logical model.
:::

## From diagram to tables

Each relationship shape has a standard translation.

| Relationship | Tables | Where the foreign key goes |
|---|---|---|
| 1 : N | Two tables | On the **many** side (`lessons.section_id`) |
| 1 : 0..1 | Two tables | On the optional side, with `UNIQUE` (or as its primary key) |
| N : M | Three tables | Two foreign keys in a **junction table** |
| Recursive 1 : N | One table | A foreign key to the same table (`employees.manager_id`) |
| Recursive N : M | Two tables | A junction table with two foreign keys to the same table |

Optionality maps to `NULL`: a **mandatory** "exactly one" side becomes `NOT NULL` on the foreign
key; a "zero or one" side allows `NULL`.

Here is the physical model for PostgreSQL. It is long, but every line maps to a decision you made
above. (Chapter 7 explains the choice of `bigint` identity keys.)

```sql
-- db: empty
CREATE TABLE users (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email      text NOT NULL UNIQUE,
  name       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 1 : 0..1  — the primary key IS the foreign key, so at most one profile per user
CREATE TABLE instructor_profiles (
  user_id      bigint PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  bio          text,
  payout_email text NOT NULL
);

CREATE TABLE categories (
  id   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE
);

CREATE TABLE courses (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  category_id  bigint NOT NULL REFERENCES categories (id),   -- exactly one category
  title        text NOT NULL,
  price        numeric(10, 2) NOT NULL CHECK (price >= 0),
  published_at timestamptz                                   -- NULL = draft
);

-- N : M with an attribute (role)
CREATE TABLE course_instructors (
  course_id     bigint NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
  instructor_id bigint NOT NULL REFERENCES instructor_profiles (user_id),
  role          text NOT NULL CHECK (role IN ('owner', 'co_instructor')),
  PRIMARY KEY (course_id, instructor_id)
);
-- exactly one owner per course
CREATE UNIQUE INDEX one_owner_per_course
  ON course_instructors (course_id) WHERE role = 'owner';

-- recursive N : M
CREATE TABLE course_prerequisites (
  course_id          bigint REFERENCES courses (id) ON DELETE CASCADE,
  required_course_id bigint REFERENCES courses (id),
  PRIMARY KEY (course_id, required_course_id),
  CHECK (course_id <> required_course_id)
);

-- weak entities: a section only exists inside a course
CREATE TABLE sections (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  course_id bigint NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
  position  int NOT NULL CHECK (position > 0),
  title     text NOT NULL,
  UNIQUE (course_id, position)
);

CREATE TABLE lessons (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  section_id   bigint NOT NULL REFERENCES sections (id) ON DELETE CASCADE,
  position     int NOT NULL CHECK (position > 0),
  title        text NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('video', 'article', 'quiz')),
  duration_sec int NOT NULL DEFAULT 0 CHECK (duration_sec >= 0),
  UNIQUE (section_id, position)
);

-- N : M users–courses, with its own data
CREATE TABLE enrollments (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     bigint NOT NULL REFERENCES users (id),
  course_id   bigint NOT NULL REFERENCES courses (id),
  enrolled_at timestamptz NOT NULL DEFAULT now(),
  price_paid  numeric(10, 2) NOT NULL CHECK (price_paid >= 0),
  UNIQUE (user_id, course_id)                    -- enroll once per course
);

CREATE TABLE lesson_progress (
  enrollment_id bigint REFERENCES enrollments (id) ON DELETE CASCADE,
  lesson_id     bigint REFERENCES lessons (id) ON DELETE CASCADE,
  completed_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (enrollment_id, lesson_id)
);

CREATE TABLE reviews (
  user_id    bigint NOT NULL,
  course_id  bigint NOT NULL,
  rating     smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment    text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, course_id),               -- one review per student per course
  FOREIGN KEY (user_id, course_id)                -- only enrolled students may review
    REFERENCES enrollments (user_id, course_id)
);

SELECT count(*) AS tables
FROM information_schema.tables
WHERE table_schema = 'public';
```
```text
 tables 
--------
     11
(1 row)
```

Look at the decisions encoded as constraints:

- `instructor_profiles.user_id` is both primary key and foreign key: that **is** the 1:0..1
  relationship. A second profile for the same user is impossible.
- The **partial unique index** `one_owner_per_course` says "at most one owner per course",
  something no diagram notation can show.
- `reviews` has a **composite foreign key** to `enrollments (user_id, course_id)`. The rule "only
  enrolled students may review" lives in the schema, not in an `if` statement somewhere in the
  API. This works because `(user_id, course_id)` is `UNIQUE` in `enrollments`.

Now let the model prove itself with data. Every rule from the brief should either accept good data
or refuse bad data:

```sql
-- db: empty
-- expect: error
CREATE TABLE users (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                    email text NOT NULL UNIQUE, name text NOT NULL);
CREATE TABLE courses (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                      title text NOT NULL, price numeric(10, 2) NOT NULL);
CREATE TABLE enrollments (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES users (id),
  course_id bigint NOT NULL REFERENCES courses (id),
  price_paid numeric(10, 2) NOT NULL,
  UNIQUE (user_id, course_id));
CREATE TABLE reviews (
  user_id bigint, course_id bigint,
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  PRIMARY KEY (user_id, course_id),
  FOREIGN KEY (user_id, course_id) REFERENCES enrollments (user_id, course_id));

INSERT INTO users (email, name)
VALUES ('mia@example.com', 'Mia'), ('raj@example.com', 'Raj');
INSERT INTO courses (title, price) VALUES ('SQL from Zero', 49), ('Postgres Internals', 99);
INSERT INTO enrollments (user_id, course_id, price_paid) VALUES (1, 1, 39);  -- discount

INSERT INTO enrollments (user_id, course_id, price_paid) VALUES (1, 1, 39);  -- twice
INSERT INTO reviews VALUES (2, 1, 5);           -- Raj never enrolled
INSERT INTO reviews VALUES (1, 1, 6);           -- rating out of range
INSERT INTO reviews VALUES (1, 1, 5);           -- Mia, enrolled: OK
```
```text
ERROR:  duplicate key value violates unique constraint "enrollments_user_id_course_id_key"
DETAIL:  Key (user_id, course_id)=(1, 1) already exists.

ERROR:  insert or update on table "reviews" violates foreign key constraint "reviews_user_id_course_id_fkey"
DETAIL:  Key (user_id, course_id)=(2, 1) is not present in table "enrollments".

ERROR:  new row for relation "reviews" violates check constraint "reviews_rating_check"
DETAIL:  Failing row contains (1, 1, 6).

INSERT 0 1
```

Three bad rows refused with three clear messages, one good row accepted. This "try to break it"
script is a habit worth keeping: write it next to your migration while the rules are fresh.

## Weak entities and identifying relationships

:::eli10 A room number needs a building
"Room 12" means nothing on its own. "Room 12 **in the science building**" does. A **weak entity**
is like that room: it is identified only together with its parent. Lessons are "lesson 3 of
section 2 of the SQL course"; order lines are "line 2 of order 1001".
:::

A **weak entity** cannot be identified by its own attributes; its identity includes its parent's
key. The relationship to the parent is called **identifying**, and the child cannot exist without
it. In Mermaid, an identifying relationship is drawn with a solid line (`--`) and a
non-identifying one with a dashed line (`..`):

```mermaid
erDiagram
  ORDERS ||--|{ ORDER_ITEMS : "identifying: line belongs to order"
  PRODUCTS ||..o{ ORDER_ITEMS : "non-identifying: refers to product"
  ORDER_ITEMS {
    int order_id PK
    int product_id PK
    int quantity
  }
```

In the shop database, `order_items` uses the composite primary key `(order_id, product_id)`, and
`ON DELETE CASCADE` from `orders`: a line without its order is meaningless. That is a weak entity
implemented "by the book".

In the course platform, `sections` and `lessons` are weak entities too, but we gave them their own
surrogate `id` and kept the natural identity as `UNIQUE (course_id, position)`. Both are valid:

| Weak entity as… | Primary key | Pros | Cons |
|---|---|---|---|
| Composite key | `(course_id, position)` | Identity is explicit, no extra column | Reordering lessons changes the key; children of children need 3-column keys |
| Surrogate key + unique | `id`, plus `UNIQUE (course_id, position)` | Stable id for URLs and child tables; reordering is just an update | One more column and index |

Because lesson positions change when an instructor drags lessons around, the surrogate key is the
better choice here. `order_items` never reorders, so the composite key is fine there. Chapter 7
goes deeper into this choice.

:::warning Reordering with a UNIQUE position
Swapping positions 1 and 2 with two `UPDATE`s fails halfway: for a moment both rows would have
position 2. Declare the constraint `UNIQUE (section_id, position) DEFERRABLE INITIALLY
DEFERRED` so it is checked at commit, or move one row to a temporary position (0 or -1) first.
:::

## Junction tables are entities too

A junction table often starts life as "just two foreign keys" and then grows: enrollments get a
price, a refund date, a certificate number, progress. At that point it is a full entity, and it
deserves to be treated like one:

- Give it a **name from the business** (`enrollments`, `memberships`, `follows`), not
  `user_course` or `users_courses_link`.
- Decide whether its identity is the **pair** (composite primary key, like `course_instructors`)
  or an **event** (surrogate id, like `enrollments`). Use a surrogate id when other tables point
  to it (`lesson_progress` points to an enrollment), or when the same pair can occur more than
  once over time (a student who leaves and rejoins a club).
- Keep the pair `UNIQUE` if it must not repeat, even when you add a surrogate id.

```sql
-- db: empty
CREATE TABLE students (id int PRIMARY KEY, name text);
CREATE TABLE clubs    (id int PRIMARY KEY, name text);

-- membership is an event: a student can leave and rejoin later
CREATE TABLE memberships (
  id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  student_id int NOT NULL REFERENCES students (id),
  club_id    int NOT NULL REFERENCES clubs (id),
  joined_on  date NOT NULL,
  left_on    date,
  CHECK (left_on IS NULL OR left_on >= joined_on)
);
-- but only one *active* membership per student per club
CREATE UNIQUE INDEX one_active_membership
  ON memberships (student_id, club_id) WHERE left_on IS NULL;

INSERT INTO students VALUES (1, 'Ana');
INSERT INTO clubs    VALUES (1, 'Chess');
INSERT INTO memberships (student_id, club_id, joined_on, left_on)
VALUES (1, 1, '2024-09-01', '2025-01-31'),     -- left
       (1, 1, '2025-04-01', NULL);             -- rejoined

SELECT student_id, club_id, joined_on, left_on FROM memberships ORDER BY joined_on;
```
```text
 student_id | club_id | joined_on  |  left_on   
------------+---------+------------+------------
          1 |       1 | 2024-09-01 | 2025-01-31
          1 |       1 | 2025-04-01 |
(2 rows)
```

## Rules the diagram cannot enforce

Some cardinalities are easy to draw and hard to enforce in SQL:

- **"At least one"** on the parent side (`ORDERS ||--|{ ORDER_ITEMS`: every order has at least
  one item). A foreign key only enforces the child side. Options: create the order and its items
  in one transaction (Chapter 1's data-modifying CTE), validate in the application, or use a
  deferred constraint trigger that checks at commit (Chapter 11).
- **Exact numbers** ("a team has 2 to 5 players"). Use a trigger or application logic.
- **Rules across rows** ("no two bookings of the same room may overlap"). PostgreSQL has a
  special tool for this, exclusion constraints, covered in Volume 3.

Write such rules next to the diagram, so they are not lost between design and code.

## Reviewing a model with stakeholders

:::eli10 Reading the map out loud
Product owners do not read crow's feet. But everyone understands a sentence. Turn every line of
the diagram into a sentence and read it to them. They will stop you the moment a sentence sounds
wrong: "No, a course can have **two** categories!"
:::

Turn each relationship into two sentences using the cardinalities:

```text
Each course belongs to exactly one category.
Each category can contain zero or more courses.
Each review is written by exactly one student, about exactly one course.
A student can write at most one review per course, and only for a course they enrolled in.
Each lesson belongs to exactly one section; a section can have zero or more lessons.
```

Then ask about the things models usually get wrong:

| Question to ask | What it uncovers |
|---|---|
| "Can this ever change? What happens to the history?" | Prices, addresses and names that need history (Chapter 8) |
| "Can there ever be two of these?" | Hidden N:M relationships ("a course in two categories") |
| "What happens when X is deleted?" | `ON DELETE` rules, soft deletes, legal retention |
| "Who is allowed to see this?" | Tenancy and security needs (Volume 3, row-level security) |
| "How many of these will there be in a year?" | Scale: which tables will be huge |
| "What questions will you ask the data?" | Missing attributes, indexes, reporting needs |

Keep the diagram **in the repository** next to the migrations (Mermaid is plain text, so it diffs
nicely in pull requests), and update it in the same pull request that changes the schema.

## Practice

:::question Q1. What is the difference between cardinality and optionality?
**Answer:** Cardinality is the **maximum** number of related instances (one or many).
Optionality is the **minimum** (zero, meaning optional, or one, meaning mandatory). "Zero or
many" and "one or many" have the same cardinality but different optionality.
:::

:::question Q2. Read this Mermaid line in both directions: `DEPARTMENTS ||--o{ EMPLOYEES : "employs"`
**Answer:** Each employee is employed by exactly one department; each department employs zero or
more employees. In tables: `employees.department_id` is a `NOT NULL` foreign key to
`departments`.
:::

:::question Q3. How do you implement a many-to-many relationship between `authors` and `books`, where each author has a position on the cover (first author, second author)?
**Answer:** With a junction table `book_authors (book_id, author_id, position)`, foreign keys to
both sides, primary key `(book_id, author_id)`, and `UNIQUE (book_id, position)` so two authors
cannot share a position. The position is an attribute of the relationship, so it lives in the
junction table.
:::

:::question Q4. How do you enforce a 1 : 0..1 relationship such as users and instructor_profiles?
**Answer:** Put the foreign key on the optional side and make it unique. The cleanest form is
making the foreign key the primary key: `instructor_profiles.user_id bigint PRIMARY KEY
REFERENCES users (id)`. A user then has at most one profile, and a profile always has exactly one
user.
:::

:::question Q5. What makes an entity "weak"? Give an example from the shop database.
**Answer:** A weak entity cannot be identified by its own attributes alone; its identity includes
its parent's key, and it cannot exist without the parent. `order_items` is weak: a line is
identified by `(order_id, product_id)`, and it is deleted with its order (`ON DELETE CASCADE`).
:::

:::question Q6. A diagram says every order has one or more order items (`ORDERS ||--|{ ORDER_ITEMS`). Does the foreign key `order_items.order_id` enforce that?
**Answer:** No. It only ensures each item points to an existing order (the child side). Nothing
stops an order with zero items. Enforce the parent side by creating orders and items in one
transaction, by application checks, or by a deferred constraint trigger that checks at commit.
:::

:::question Q7. Why should "student" and "instructor" usually not be two separate entities with their own email and password?
**Answer:** They are roles one person can play. Separate entities would duplicate the person
(two accounts, two emails, conflicting names) the day someone both teaches and learns. Model one
`users` entity and express roles through relationships (enrollments) or a 1:0..1 profile table.
:::

:::exercise Model a library
A small town library asks for a system: "We have **members** (name, email, phone). We own
**books** (title, ISBN, year) by one or more **authors**. We often own several **copies** of the
same book, each with a barcode and a shelf. Members **borrow** copies; we record the loan date,
due date and return date. A member can borrow many copies at once, but a copy can only be out on
one loan at a time. Members can **reserve** a book (not a specific copy)."

Draw the ER diagram, then write the tables with constraints.

**Solution**

```mermaid
erDiagram
  BOOKS ||--o{ BOOK_AUTHORS : "written by"
  AUTHORS ||--o{ BOOK_AUTHORS : "writes"
  BOOKS ||--o{ COPIES : "exists as"
  COPIES ||--o{ LOANS : "is lent in"
  MEMBERS ||--o{ LOANS : "borrows"
  MEMBERS ||--o{ RESERVATIONS : "places"
  BOOKS ||--o{ RESERVATIONS : "is reserved in"
```

```sql
-- db: empty
CREATE TABLE members (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                      name text NOT NULL, email text NOT NULL UNIQUE, phone text);
CREATE TABLE authors (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                      name text NOT NULL);
CREATE TABLE books   (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                      title text NOT NULL, isbn text UNIQUE, year int);
CREATE TABLE book_authors (
  book_id   int REFERENCES books (id) ON DELETE CASCADE,
  author_id int REFERENCES authors (id),
  position  int NOT NULL,
  PRIMARY KEY (book_id, author_id),
  UNIQUE (book_id, position));
CREATE TABLE copies (
  id      int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  book_id int NOT NULL REFERENCES books (id),
  barcode text NOT NULL UNIQUE,
  shelf   text NOT NULL);
CREATE TABLE loans (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  copy_id     int NOT NULL REFERENCES copies (id),
  member_id   int NOT NULL REFERENCES members (id),
  loaned_on   date NOT NULL,
  due_on      date NOT NULL,
  returned_on date,
  CHECK (due_on >= loaned_on));
-- a copy can be out on only one open loan at a time
CREATE UNIQUE INDEX one_open_loan_per_copy ON loans (copy_id) WHERE returned_on IS NULL;
CREATE TABLE reservations (
  member_id   int REFERENCES members (id),
  book_id     int REFERENCES books (id),
  reserved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (member_id, book_id));

INSERT INTO members (name, email)
VALUES ('Ana', 'ana@example.com'), ('Ben', 'ben@example.com');
INSERT INTO books (title, isbn, year) VALUES ('Learning SQL', '978-0000000001', 2024);
INSERT INTO copies (book_id, barcode, shelf) VALUES (1, 'C-001', 'A3');
INSERT INTO loans (copy_id, member_id, loaned_on, due_on)
VALUES (1, 1, '2025-05-01', '2025-05-15');

-- expect: error
INSERT INTO loans (copy_id, member_id, loaned_on, due_on)
VALUES (1, 2, '2025-05-02', '2025-05-16');        -- same copy, still out
```
```text
ERROR:  duplicate key value violates unique constraint "one_open_loan_per_copy"
DETAIL:  Key (copy_id)=(1) already exists.
```

`books` and `copies` are separate because the brief distinguishes the **work** from the
**physical item**: reservations point to a book, loans point to a copy. The partial unique index
turns "only one open loan per copy" into a database rule. Loans have a surrogate id because the
same member can borrow the same copy again later.
:::

:::exercise Find the hidden many-to-many
A first draft of a recipe app has `recipes (id, title, ingredients text)`, where `ingredients`
holds text like `'flour 200g, eggs 2, milk 300ml'`. The product owner now wants "show all recipes
that use eggs" and "build a shopping list for three recipes". Redesign the model.

**Solution**

Ingredients are a **multi-valued attribute** hiding an N:M relationship (a recipe uses many
ingredients; an ingredient is used in many recipes), and the quantity belongs to the
relationship.

```sql
-- db: empty
CREATE TABLE recipes     (id int PRIMARY KEY, title text NOT NULL);
CREATE TABLE ingredients (id int PRIMARY KEY, name text NOT NULL UNIQUE,
                          unit text NOT NULL);
CREATE TABLE recipe_ingredients (
  recipe_id     int REFERENCES recipes (id) ON DELETE CASCADE,
  ingredient_id int REFERENCES ingredients (id),
  amount        numeric NOT NULL CHECK (amount > 0),
  PRIMARY KEY (recipe_id, ingredient_id));

INSERT INTO recipes VALUES (1, 'Pancakes'), (2, 'Omelette'), (3, 'Bread');
INSERT INTO ingredients VALUES (1, 'flour', 'g'), (2, 'egg', 'pcs'), (3, 'milk', 'ml');
INSERT INTO recipe_ingredients VALUES
  (1, 1, 200), (1, 2, 2), (1, 3, 300),
  (2, 2, 3),   (2, 3, 50),
  (3, 1, 500);

-- recipes that use eggs
SELECT r.title FROM recipes r
JOIN recipe_ingredients ri ON ri.recipe_id = r.id
JOIN ingredients i ON i.id = ri.ingredient_id
WHERE i.name = 'egg';

-- shopping list for all three recipes
SELECT i.name, sum(ri.amount) AS total, i.unit
FROM recipe_ingredients ri
JOIN ingredients i ON i.id = ri.ingredient_id
WHERE ri.recipe_id IN (1, 2, 3)
GROUP BY i.name, i.unit
ORDER BY i.name;
```
```text
  title   
----------
 Pancakes
 Omelette
(2 rows)

 name  | total | unit 
-------+-------+------
 egg   |     5 | pcs
 flour |   700 | g
 milk  |   350 | ml
(3 rows)
```

Both questions were nearly impossible with a text column (string parsing, spelling variants,
units mixed in). With a junction table they are ordinary joins and sums.
:::

:::exercise Review the sentences
Turn this diagram into sentences a stakeholder could check, and spot the line that is probably
wrong for a hotel:

```mermaid
erDiagram
  HOTELS ||--|{ ROOMS : "has"
  GUESTS ||--o{ BOOKINGS : "makes"
  ROOMS ||--|| BOOKINGS : "is booked in"
```

**Solution**

```text
Each room belongs to exactly one hotel; each hotel has one or more rooms.
Each booking is made by exactly one guest; a guest makes zero or more bookings.
Each booking is for exactly one room; each room is booked in exactly one booking.   <- wrong
```

The last sentence says a room can only ever be booked **once**, and that every room must have a
booking. A room is booked many times over its life, and can sit empty, so the line should be
`ROOMS ||--o{ BOOKINGS`. Reading it aloud catches the mistake in seconds. (A booking covering
several rooms would need a `booking_rooms` junction table instead; ask the stakeholder.)
:::

:::remember
- Model first: entities (things with identity), attributes (facts), relationships (verbs).
- Every relationship has a cardinality (max: one/many) and an optionality (min: zero/one) on
  each side; ask both questions in both directions.
- Crow's foot: bar = one, circle = zero, toes = many. In Mermaid: `||`, `|o`, `}o`/`o{`,
  `}|`/`|{`.
- 1:N → foreign key on the many side; 1:0..1 → unique foreign key (often PK = FK);
  N:M → junction table; recursive → foreign key to the same table.
- Junction tables that carry data are real entities: give them business names, and choose pair
  identity or event identity on purpose.
- Weak entities depend on a parent for identity: composite key or surrogate key plus
  `UNIQUE (parent_id, …)`.
- Encode rules as constraints (unique, partial unique, composite foreign keys, checks) and
  document what the schema cannot enforce.
- Review models by reading relationships aloud as sentences; keep Mermaid diagrams in the repo.
:::
