# Foundations Projects and Problem Statements

:::goals
- Turn a plain-words problem statement into tables, constraints and sample data
- Answer realistic business questions end to end with the SQL from this volume
- Combine joins, aggregation, subqueries, set operations and functions in one query
- Change data safely with UPDATE, RETURNING and upserts inside a real scenario
- Explain each solution: why this join, why this filter position, why this constraint
- Check yourself against a list of skills you need before Volume 2
:::

## How to Use This Chapter

You now know enough SQL to build small but real systems. This chapter gives you five
**problem statements**, the kind of thing a product owner, a teacher or a shop owner might
hand you, and solves each one end to end:

1. **The problem**, in the words of the person who has it.
2. **The design**: the tables, keys and constraints, with a diagram.
3. **Build it**: a runnable script that creates the tables and loads sample data.
4. **The questions** the person wants answered, in plain words.
5. **Solutions explained**: the SQL for each question, its real output, and why it is
   written that way.
6. **Run all solutions**: one self-contained block with everything, to run and modify.

:::tip Try before you read
Every block in this chapter starts from an empty database, so nothing carries over between
blocks. To try a question yourself, take the project's **Build it** block, add your own query
at the end, and run it. Only then read the solution. Getting a wrong answer and finding out
why teaches more than reading ten right ones.
:::

The queries use a fixed "today" (for example `date '2025-06-30'`) instead of
`current_date`, so the results are the same every time you run them. In a real application
you would use `current_date` or `now()`, or better, pass the date in as a parameter so you
can test the query.

| Project | Main skills |
|---|---|
| 1. City library lending | Foreign keys, CHECK, date arithmetic, LEFT JOIN, NOT EXISTS, UPDATE … RETURNING |
| 2. School timetable | Multi-column UNIQUE as business rules, self-explanatory errors, pivots, EXCEPT |
| 3. Gym memberships | Open-ended date ranges, MRR, age bands with CASE, generate_series, HAVING |
| 4. Shop owner's report | The sample shop database: KPIs, category trees, cohorts, discounts |
| 5. Helpdesk tickets | Intervals and SLAs, FILTER, assignment with a subquery, upsert, fan-out-free reports |

## Project 1: City Library Lending

### The problem

> "Our small city library runs on paper cards. We lend books for 21 days. Members can
> borrow several books, and we often own more than one copy of a popular title. We need to
> know who has what, what is overdue (the fine is 0.25 per day, never more than 10), how many
> copies are on the shelf, which books nobody borrows, and which members have gone quiet.
> When a book comes back, the desk should see the fine straight away."

### The design

Four tables. A **book** is a title with a number of copies; a **loan** records one copy
going out and (later) coming back.

```mermaid
erDiagram
  AUTHORS ||--o{ BOOKS : "writes"
  BOOKS ||--o{ LOANS : "is lent in"
  MEMBERS ||--o{ LOANS : "borrows"
  LOANS {
    int id PK
    int book_id FK
    int member_id FK
    date borrowed_on
    date due_on
    date returned_on
  }
```

Design decisions worth noticing:

- `returned_on` is NULL while the book is out. "Currently on loan" is simply
  `returned_on IS NULL`; no separate status column that could disagree with the dates.
- `due_on` is stored, not computed, because the loan period might change later (or be
  extended for one member), and old loans must keep their original due date.
- `CHECK (due_on > borrowed_on)` and `CHECK (returned_on >= borrowed_on)` stop impossible
  dates. The second check passes when `returned_on` is NULL (unknown is not false).
- `UNIQUE (title, author_id)` stops the same book being entered twice; copies are a number.
- `genre` and `tier` are limited with `CHECK … IN (…)`, the simple option for short, stable
  lists.

### Build it

```sql
-- db: empty
CREATE TABLE authors (
  id   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE
);

CREATE TABLE books (
  id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title     text NOT NULL,
  author_id integer NOT NULL REFERENCES authors (id),
  genre     text NOT NULL
            CHECK (genre IN ('mystery', 'sci-fi', 'fiction', 'non-fiction', 'fantasy')),
  published smallint NOT NULL CHECK (published BETWEEN 1450 AND 2100),
  copies    smallint NOT NULL DEFAULT 1 CHECK (copies > 0),
  UNIQUE (title, author_id)
);

CREATE TABLE members (
  id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name      text NOT NULL,
  email     text NOT NULL UNIQUE,
  tier      text NOT NULL DEFAULT 'standard'
            CHECK (tier IN ('standard', 'student', 'senior')),
  joined_on date NOT NULL
);

CREATE TABLE loans (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  book_id     integer NOT NULL REFERENCES books (id),
  member_id   integer NOT NULL REFERENCES members (id),
  borrowed_on date NOT NULL,
  due_on      date NOT NULL,
  returned_on date,
  CHECK (due_on > borrowed_on),
  CHECK (returned_on >= borrowed_on)
);

INSERT INTO authors (name) VALUES
  ('Mara Quill'), ('Theo Brandt'), ('Ines Calder'), ('Ravi Mehta'), ('Lena Novak');

INSERT INTO books (title, author_id, genre, published, copies) VALUES
  ('The Lighthouse Code',        1, 'mystery',     2019, 2),  -- 1
  ('Rain over Kestrel Bay',      1, 'mystery',     2021, 1),  -- 2
  ('Engines of Tomorrow',        2, 'sci-fi',      2018, 3),  -- 3
  ('Small Moons',                2, 'sci-fi',      2022, 1),  -- 4
  ('A Garden in Winter',         3, 'fiction',     2015, 2),  -- 5
  ('The Salt Road',              3, 'fiction',     2020, 1),  -- 6
  ('Cooking for Ten',            4, 'non-fiction', 2017, 1),  -- 7
  ('Learning to Code with Kids', 4, 'non-fiction', 2023, 2),  -- 8
  ('Paper Kingdoms',             5, 'fantasy',     2016, 1),  -- 9
  ('The Last Cartographer',      5, 'fantasy',     2024, 2);  -- 10

INSERT INTO members (name, email, tier, joined_on) VALUES
  ('Asha Rao',     'asha.rao@example.com', 'student',  '2024-01-10'),  -- 1
  ('Ben Okafor',   'ben.o@example.com',    'standard', '2023-05-02'),  -- 2
  ('Chloe Martin', 'chloe.m@example.com',  'senior',   '2022-11-20'),  -- 3
  ('Dev Patel',    'dev.p@example.com',    'standard', '2024-09-15'),  -- 4
  ('Elena Garcia', 'elena.g@example.com',  'student',  '2025-02-01'),  -- 5
  ('Farid Haddad', 'farid.h@example.com',  'standard', '2025-03-12');  -- 6

INSERT INTO loans (book_id, member_id, borrowed_on, due_on, returned_on) VALUES
  (5,  4, '2025-01-15', '2025-02-05', '2025-02-01'),
  (3,  1, '2025-02-10', '2025-03-03', '2025-03-01'),
  (1,  1, '2025-03-01', '2025-03-22', '2025-03-20'),
  (3,  2, '2025-03-05', '2025-03-26', '2025-04-02'),
  (5,  3, '2025-03-10', '2025-03-31', '2025-03-28'),
  (9,  1, '2025-04-02', '2025-04-23', '2025-04-21'),
  (3,  4, '2025-04-10', '2025-05-01', '2025-04-30'),
  (10, 5, '2025-05-03', '2025-05-24', '2025-05-30'),
  (1,  2, '2025-05-15', '2025-06-05', NULL),
  (8,  1, '2025-05-20', '2025-06-10', NULL),
  (2,  3, '2025-06-01', '2025-06-22', NULL),
  (3,  5, '2025-06-10', '2025-07-01', NULL),
  (10, 1, '2025-06-12', '2025-07-03', NULL),
  (4,  2, '2025-06-15', '2025-07-06', NULL),
  (10, 3, '2025-06-20', '2025-07-11', NULL);

-- Check the data
SELECT (SELECT count(*) FROM books)   AS books,
       (SELECT count(*) FROM members) AS members,
       (SELECT count(*) FROM loans)   AS loans,
       (SELECT count(*) FROM loans WHERE returned_on IS NULL) AS open_loans;
```

```text
 books | members | loans | open_loans
-------+---------+-------+------------
    10 |       6 |    15 |          7
(1 row)
```

### The questions

1. Which books are on loan right now, to whom, and when are they due?
2. Which loans are overdue today (2025-06-30), by how many days, and what is the fine?
3. How many copies of each book are on the shelf right now?
4. Who are the three most active borrowers in 2025?
5. Which books have never been borrowed?
6. For each genre: how many loans, how long people keep the books, and how many came back
   late?
7. Which members have not borrowed anything in the last 60 days?
8. Ben returns "The Lighthouse Code" today. Record it and show the fine.

### Solutions explained

**Q1. Books on loan right now**

```pgsql
SELECT b.title, m.name AS member, l.borrowed_on, l.due_on
FROM loans AS l
JOIN books AS b   ON b.id = l.book_id
JOIN members AS m ON m.id = l.member_id
WHERE l.returned_on IS NULL
ORDER BY l.due_on;
```

```text
           title            |    member    | borrowed_on |   due_on
----------------------------+--------------+-------------+------------
 The Lighthouse Code        | Ben Okafor   | 2025-05-15  | 2025-06-05
 Learning to Code with Kids | Asha Rao     | 2025-05-20  | 2025-06-10
 Rain over Kestrel Bay      | Chloe Martin | 2025-06-01  | 2025-06-22
 Engines of Tomorrow        | Elena Garcia | 2025-06-10  | 2025-07-01
 The Last Cartographer      | Asha Rao     | 2025-06-12  | 2025-07-03
 Small Moons                | Ben Okafor   | 2025-06-15  | 2025-07-06
 The Last Cartographer      | Chloe Martin | 2025-06-20  | 2025-07-11
(7 rows)
```

Three tables joined along their foreign keys, filtered to open loans. Inner joins are right
here: every loan has a book and a member (the foreign keys and `NOT NULL` guarantee it).
"The Last Cartographer" appears twice because both copies are out.

**Q2. Overdue loans and fines**

```pgsql
SELECT m.name, b.title, l.due_on,
       date '2025-06-30' - l.due_on                        AS days_late,
       LEAST((date '2025-06-30' - l.due_on) * 0.25, 10.00) AS fine
FROM loans AS l
JOIN books AS b   ON b.id = l.book_id
JOIN members AS m ON m.id = l.member_id
WHERE l.returned_on IS NULL
  AND l.due_on < date '2025-06-30'
ORDER BY days_late DESC;
```

```text
     name     |           title            |   due_on   | days_late | fine
--------------+----------------------------+------------+-----------+------
 Ben Okafor   | The Lighthouse Code        | 2025-06-05 |        25 | 6.25
 Asha Rao     | Learning to Code with Kids | 2025-06-10 |        20 | 5.00
 Chloe Martin | Rain over Kestrel Bay      | 2025-06-22 |         8 | 2.00
(3 rows)
```

`date - date` gives a whole number of days. Multiplying by 0.25 gives the fine, and `LEAST(…,
10.00)` applies the cap. The overdue rule is "not returned and due date already passed";
Elena's loan, due tomorrow, is correctly left out.

**Q3. Copies on the shelf**

```pgsql
SELECT b.title, b.copies,
       count(l.id)            AS on_loan,
       b.copies - count(l.id) AS available
FROM books AS b
LEFT JOIN loans AS l ON l.book_id = b.id AND l.returned_on IS NULL
GROUP BY b.id
ORDER BY available, b.title;
```

```text
           title            | copies | on_loan | available
----------------------------+--------+---------+-----------
 Rain over Kestrel Bay      |      1 |       1 |         0
 Small Moons                |      1 |       1 |         0
 The Last Cartographer      |      2 |       2 |         0
 Cooking for Ten            |      1 |       0 |         1
 Learning to Code with Kids |      2 |       1 |         1
 Paper Kingdoms             |      1 |       0 |         1
 The Lighthouse Code        |      2 |       1 |         1
 The Salt Road              |      1 |       0 |         1
 A Garden in Winter         |      2 |       0 |         2
 Engines of Tomorrow        |      3 |       1 |         2
(10 rows)
```

The key detail is `AND l.returned_on IS NULL` **inside the `ON`**. It means "join only the
open loans". Books with no open loan still appear (it is a `LEFT JOIN`) with `count(l.id) =
0`. If the condition were in `WHERE`, books on the shelf with no open loans would vanish,
the classic ON-vs-WHERE trap from the Joins chapter.

**Q4. Most active borrowers in 2025**

```pgsql
SELECT m.name, m.tier, count(*) AS loans_2025
FROM members AS m
JOIN loans AS l ON l.member_id = m.id
WHERE l.borrowed_on >= date '2025-01-01'
GROUP BY m.id
ORDER BY loans_2025 DESC, m.name
LIMIT 3;
```

```text
     name     |   tier   | loans_2025
--------------+----------+------------
 Asha Rao     | student  |          5
 Ben Okafor   | standard |          3
 Chloe Martin | senior   |          3
(3 rows)
```

`GROUP BY m.id` lets us select `m.name` and `m.tier` (primary-key rule). Ben and Chloe tie
on 3 loans; the second sort column (`m.name`) makes the order predictable instead of random.
Always add a tie-breaker when you use `LIMIT`.

**Q5. Never borrowed**

```pgsql
SELECT b.title, a.name AS author
FROM books AS b
JOIN authors AS a ON a.id = b.author_id
WHERE NOT EXISTS (SELECT 1 FROM loans AS l WHERE l.book_id = b.id)
ORDER BY b.title;
```

```text
      title      |   author
-----------------+-------------
 Cooking for Ten | Ravi Mehta
 The Salt Road   | Ines Calder
(2 rows)
```

A textbook `NOT EXISTS` anti-join: "books for which no loan exists". `NOT IN (SELECT
book_id FROM loans)` would also work today, but `NOT EXISTS` stays correct even if a NULL
ever sneaks into the subquery.

**Q6. Genre statistics**

```pgsql
SELECT b.genre,
       count(l.id) AS loans,
       round(avg(l.returned_on - l.borrowed_on), 1) AS avg_days_kept,
       count(*) FILTER (WHERE l.returned_on > l.due_on) AS returned_late
FROM books AS b
LEFT JOIN loans AS l ON l.book_id = b.id
GROUP BY b.genre
ORDER BY loans DESC, b.genre;
```

```text
    genre    | loans | avg_days_kept | returned_late
-------------+-------+---------------+---------------
 sci-fi      |     5 |          22.3 |             1
 fantasy     |     4 |          23.0 |             1
 mystery     |     3 |          19.0 |             0
 fiction     |     2 |          17.5 |             0
 non-fiction |     1 |               |             0
(5 rows)
```

`returned_on - borrowed_on` is NULL for open loans, and `avg` ignores NULLs, so the average
covers returned loans only, which is what "how long people keep books" should mean. The only
non-fiction loan is still open, so its average is NULL. `FILTER` counts late returns in the
same pass. We count `l.id`, not `*`, so a genre whose books were never borrowed would show 0.

**Q7. Quiet members**

```pgsql
SELECT m.name, m.joined_on,
       (SELECT max(l.borrowed_on) FROM loans AS l WHERE l.member_id = m.id) AS last_loan
FROM members AS m
WHERE NOT EXISTS (
  SELECT 1 FROM loans AS l
  WHERE l.member_id = m.id
    AND l.borrowed_on >= date '2025-06-30' - 60
)
ORDER BY m.name;
```

```text
     name     | joined_on  | last_loan
--------------+------------+------------
 Dev Patel    | 2024-09-15 | 2025-04-10
 Farid Haddad | 2025-03-12 |
(2 rows)
```

`date '2025-06-30' - 60` is a date 60 days earlier (date minus integer). `NOT EXISTS` keeps
members with no loan since then, including Farid, who never borrowed at all. The correlated
scalar subquery in the `SELECT` list shows each member's latest loan for context.

**Q8. Record a return**

```pgsql
UPDATE loans
SET returned_on = date '2025-06-30'
WHERE book_id = 1 AND member_id = 2 AND returned_on IS NULL
RETURNING id, book_id, returned_on - due_on AS days_late,
          LEAST((returned_on - due_on) * 0.25, 10.00) AS fine_due;
```

```text
 id | book_id | days_late | fine_due
----+---------+-----------+----------
  9 |       1 |        25 |     6.25
(1 row)
```

The `WHERE` identifies exactly one open loan (`returned_on IS NULL` stops us from
"returning" an old, already-closed loan of the same book). `RETURNING` hands the desk the
fine immediately, computed from the **new** `returned_on`. In a real app you would use the
loan id from the screen: `WHERE id = $1 AND returned_on IS NULL`.

### Run all solutions

```sql
-- db: empty
CREATE TABLE authors (
  id   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE
);

CREATE TABLE books (
  id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title     text NOT NULL,
  author_id integer NOT NULL REFERENCES authors (id),
  genre     text NOT NULL
            CHECK (genre IN ('mystery', 'sci-fi', 'fiction', 'non-fiction', 'fantasy')),
  published smallint NOT NULL CHECK (published BETWEEN 1450 AND 2100),
  copies    smallint NOT NULL DEFAULT 1 CHECK (copies > 0),
  UNIQUE (title, author_id)
);

CREATE TABLE members (
  id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name      text NOT NULL,
  email     text NOT NULL UNIQUE,
  tier      text NOT NULL DEFAULT 'standard'
            CHECK (tier IN ('standard', 'student', 'senior')),
  joined_on date NOT NULL
);

CREATE TABLE loans (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  book_id     integer NOT NULL REFERENCES books (id),
  member_id   integer NOT NULL REFERENCES members (id),
  borrowed_on date NOT NULL,
  due_on      date NOT NULL,
  returned_on date,
  CHECK (due_on > borrowed_on),
  CHECK (returned_on >= borrowed_on)
);

INSERT INTO authors (name) VALUES
  ('Mara Quill'), ('Theo Brandt'), ('Ines Calder'), ('Ravi Mehta'), ('Lena Novak');

INSERT INTO books (title, author_id, genre, published, copies) VALUES
  ('The Lighthouse Code',        1, 'mystery',     2019, 2),  -- 1
  ('Rain over Kestrel Bay',      1, 'mystery',     2021, 1),  -- 2
  ('Engines of Tomorrow',        2, 'sci-fi',      2018, 3),  -- 3
  ('Small Moons',                2, 'sci-fi',      2022, 1),  -- 4
  ('A Garden in Winter',         3, 'fiction',     2015, 2),  -- 5
  ('The Salt Road',              3, 'fiction',     2020, 1),  -- 6
  ('Cooking for Ten',            4, 'non-fiction', 2017, 1),  -- 7
  ('Learning to Code with Kids', 4, 'non-fiction', 2023, 2),  -- 8
  ('Paper Kingdoms',             5, 'fantasy',     2016, 1),  -- 9
  ('The Last Cartographer',      5, 'fantasy',     2024, 2);  -- 10

INSERT INTO members (name, email, tier, joined_on) VALUES
  ('Asha Rao',     'asha.rao@example.com', 'student',  '2024-01-10'),  -- 1
  ('Ben Okafor',   'ben.o@example.com',    'standard', '2023-05-02'),  -- 2
  ('Chloe Martin', 'chloe.m@example.com',  'senior',   '2022-11-20'),  -- 3
  ('Dev Patel',    'dev.p@example.com',    'standard', '2024-09-15'),  -- 4
  ('Elena Garcia', 'elena.g@example.com',  'student',  '2025-02-01'),  -- 5
  ('Farid Haddad', 'farid.h@example.com',  'standard', '2025-03-12');  -- 6

INSERT INTO loans (book_id, member_id, borrowed_on, due_on, returned_on) VALUES
  (5,  4, '2025-01-15', '2025-02-05', '2025-02-01'),
  (3,  1, '2025-02-10', '2025-03-03', '2025-03-01'),
  (1,  1, '2025-03-01', '2025-03-22', '2025-03-20'),
  (3,  2, '2025-03-05', '2025-03-26', '2025-04-02'),
  (5,  3, '2025-03-10', '2025-03-31', '2025-03-28'),
  (9,  1, '2025-04-02', '2025-04-23', '2025-04-21'),
  (3,  4, '2025-04-10', '2025-05-01', '2025-04-30'),
  (10, 5, '2025-05-03', '2025-05-24', '2025-05-30'),
  (1,  2, '2025-05-15', '2025-06-05', NULL),
  (8,  1, '2025-05-20', '2025-06-10', NULL),
  (2,  3, '2025-06-01', '2025-06-22', NULL),
  (3,  5, '2025-06-10', '2025-07-01', NULL),
  (10, 1, '2025-06-12', '2025-07-03', NULL),
  (4,  2, '2025-06-15', '2025-07-06', NULL),
  (10, 3, '2025-06-20', '2025-07-11', NULL);

-- Q1. Books on loan right now
SELECT b.title, m.name AS member, l.borrowed_on, l.due_on
FROM loans AS l
JOIN books AS b   ON b.id = l.book_id
JOIN members AS m ON m.id = l.member_id
WHERE l.returned_on IS NULL
ORDER BY l.due_on;

-- Q2. Overdue loans and fines
SELECT m.name, b.title, l.due_on,
       date '2025-06-30' - l.due_on                        AS days_late,
       LEAST((date '2025-06-30' - l.due_on) * 0.25, 10.00) AS fine
FROM loans AS l
JOIN books AS b   ON b.id = l.book_id
JOIN members AS m ON m.id = l.member_id
WHERE l.returned_on IS NULL
  AND l.due_on < date '2025-06-30'
ORDER BY days_late DESC;

-- Q3. Copies on the shelf
SELECT b.title, b.copies,
       count(l.id)            AS on_loan,
       b.copies - count(l.id) AS available
FROM books AS b
LEFT JOIN loans AS l ON l.book_id = b.id AND l.returned_on IS NULL
GROUP BY b.id
ORDER BY available, b.title;

-- Q4. Most active borrowers in 2025
SELECT m.name, m.tier, count(*) AS loans_2025
FROM members AS m
JOIN loans AS l ON l.member_id = m.id
WHERE l.borrowed_on >= date '2025-01-01'
GROUP BY m.id
ORDER BY loans_2025 DESC, m.name
LIMIT 3;

-- Q5. Never borrowed
SELECT b.title, a.name AS author
FROM books AS b
JOIN authors AS a ON a.id = b.author_id
WHERE NOT EXISTS (SELECT 1 FROM loans AS l WHERE l.book_id = b.id)
ORDER BY b.title;

-- Q6. Genre statistics
SELECT b.genre,
       count(l.id) AS loans,
       round(avg(l.returned_on - l.borrowed_on), 1) AS avg_days_kept,
       count(*) FILTER (WHERE l.returned_on > l.due_on) AS returned_late
FROM books AS b
LEFT JOIN loans AS l ON l.book_id = b.id
GROUP BY b.genre
ORDER BY loans DESC, b.genre;

-- Q7. Quiet members
SELECT m.name, m.joined_on,
       (SELECT max(l.borrowed_on) FROM loans AS l WHERE l.member_id = m.id) AS last_loan
FROM members AS m
WHERE NOT EXISTS (
  SELECT 1 FROM loans AS l
  WHERE l.member_id = m.id
    AND l.borrowed_on >= date '2025-06-30' - 60
)
ORDER BY m.name;

-- Q8. Record a return
UPDATE loans
SET returned_on = date '2025-06-30'
WHERE book_id = 1 AND member_id = 2 AND returned_on IS NULL
RETURNING id, book_id, returned_on - due_on AS days_late,
          LEAST((returned_on - due_on) * 0.25, 10.00) AS fine_due;
```

## Project 2: School Timetable

### The problem

> "We build our timetable in a spreadsheet and every term we discover a teacher booked into
> two rooms at once, or two classes sharing a room. We want the database to make that
> impossible. We also need each class's timetable, teacher workloads, rooms that are too
> small for the class using them, free rooms and free teachers, and how much each room is
> used. For now, plan Monday to Wednesday, periods 1 to 4."

### The design

```mermaid
erDiagram
  CLASSES ||--o{ LESSONS : "attends"
  TEACHERS ||--o{ LESSONS : "teaches"
  ROOMS ||--o{ LESSONS : "hosts"
  LESSONS {
    int id PK
    int class_id FK
    int teacher_id FK
    int room_id FK
    smallint day
    smallint period
  }
```

A **lesson** is one class, with one teacher, in one room, at one time slot (day + period).
The heart of the design is three multi-column `UNIQUE` constraints:

- `UNIQUE (class_id, day, period)`: a class is in one place at a time.
- `UNIQUE (teacher_id, day, period)`: a teacher teaches one lesson at a time.
- `UNIQUE (room_id, day, period)`: a room holds one lesson at a time.

These are business rules written as constraints. No application code, import script or
tired human can break them. They are **named** so that the error message says exactly which
rule was broken.

### Build it

```sql
-- db: empty
CREATE TABLE teachers (
  id      integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name    text NOT NULL,
  subject text NOT NULL
);

CREATE TABLE rooms (
  id       integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name     text NOT NULL UNIQUE,
  capacity integer NOT NULL CHECK (capacity > 0)
);

CREATE TABLE classes (
  id       integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name     text NOT NULL UNIQUE,
  students integer NOT NULL CHECK (students > 0)
);

CREATE TABLE lessons (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  class_id   integer NOT NULL REFERENCES classes (id),
  teacher_id integer NOT NULL REFERENCES teachers (id),
  room_id    integer NOT NULL REFERENCES rooms (id),
  day        smallint NOT NULL CHECK (day BETWEEN 1 AND 5),     -- 1 = Monday
  period     smallint NOT NULL CHECK (period BETWEEN 1 AND 4),
  CONSTRAINT lessons_class_slot_unique   UNIQUE (class_id, day, period),
  CONSTRAINT lessons_teacher_slot_unique UNIQUE (teacher_id, day, period),
  CONSTRAINT lessons_room_slot_unique    UNIQUE (room_id, day, period)
);

INSERT INTO teachers (name, subject) VALUES
  ('Ada Clarke', 'Maths'),    -- 1
  ('Ben Ortiz',  'Science'),  -- 2
  ('Cara Singh', 'English'),  -- 3
  ('Dan Wu',     'History'),  -- 4
  ('Eva Rossi',  'Art');      -- 5

INSERT INTO rooms (name, capacity) VALUES
  ('R101', 30), ('R102', 24), ('Lab', 20), ('Art Studio', 18);

INSERT INTO classes (name, students) VALUES ('7A', 28), ('7B', 22), ('8A', 19);

-- (class, teacher, room, day, period)
INSERT INTO lessons (class_id, teacher_id, room_id, day, period) VALUES
  (1, 1, 1, 1, 1), (1, 3, 1, 1, 2), (1, 2, 3, 1, 3), (1, 4, 1, 1, 4),
  (1, 3, 1, 2, 1), (1, 1, 1, 2, 2), (1, 5, 4, 2, 3),
  (1, 1, 1, 3, 1), (1, 4, 1, 3, 2),
  (2, 3, 2, 1, 1), (2, 1, 2, 1, 2), (2, 4, 2, 1, 3),
  (2, 2, 3, 2, 1), (2, 5, 4, 2, 2), (2, 1, 2, 2, 3),
  (2, 3, 2, 3, 1), (2, 2, 3, 3, 3),
  (3, 2, 3, 1, 1), (3, 5, 4, 1, 2), (3, 3, 1, 1, 3),
  (3, 4, 2, 2, 1), (3, 2, 3, 2, 2),
  (3, 1, 2, 3, 2);

-- Check the data
SELECT c.name AS class, count(*) AS lessons
FROM lessons AS l JOIN classes AS c ON c.id = l.class_id
GROUP BY c.name ORDER BY c.name;
```

```text
 class | lessons
-------+---------
 7A    |       9
 7B    |       8
 8A    |       6
(3 rows)
```

### The questions

1. Show class 7A's Monday timetable in period order.
2. Try to book Ada Clarke for class 8A on Wednesday period 1. What happens?
3. How many lessons does each teacher have, for how many classes, and how many free slots?
4. Which lessons are in a room too small for the class?
5. Which rooms are free on Tuesday, period 3?
6. Which periods is Ada Clarke free on Wednesday?
7. Show 7A's whole timetable as a grid: periods down, days across.
8. How much of the available time is each room used?

### Solutions explained

**Q1. 7A's Monday**

```pgsql
SELECT l.period, t.subject, t.name AS teacher, r.name AS room
FROM lessons AS l
JOIN classes AS c  ON c.id = l.class_id
JOIN teachers AS t ON t.id = l.teacher_id
JOIN rooms AS r    ON r.id = l.room_id
WHERE c.name = '7A' AND l.day = 1
ORDER BY l.period;
```

```text
 period | subject |  teacher   | room
--------+---------+------------+------
      1 | Maths   | Ada Clarke | R101
      2 | English | Cara Singh | R101
      3 | Science | Ben Ortiz  | Lab
      4 | History | Dan Wu     | R101
(4 rows)
```

Four tables, three joins, each along a foreign key. Filtering on `c.name = '7A'` instead of
`class_id = 1` makes the query readable and independent of ids.

**Q2. A double booking is refused**

```pgsql
INSERT INTO lessons (class_id, teacher_id, room_id, day, period)
VALUES (3, 1, 4, 3, 1);   -- 8A, Ada Clarke, Art Studio, Wednesday, period 1
```

```text
ERROR:  duplicate key value violates unique constraint "lessons_teacher_slot_unique"
DETAIL:  Key (teacher_id, day, period)=(1, 3, 1) already exists.
```

Ada already teaches 7A on Wednesday period 1, so `lessons_teacher_slot_unique` refuses the
row. The named constraint turns into a message an app can show: "Ada Clarke is already
teaching at that time." This is the main reason the school wanted a database.

**Q3. Teacher workloads**

```pgsql
SELECT t.name, t.subject,
       count(l.id)                AS lessons,
       count(DISTINCT l.class_id) AS classes,
       3 * 4 - count(l.id)        AS free_slots
FROM teachers AS t
LEFT JOIN lessons AS l ON l.teacher_id = t.id
GROUP BY t.id
ORDER BY lessons DESC, t.name;
```

```text
    name    | subject | lessons | classes | free_slots
------------+---------+---------+---------+------------
 Ada Clarke | Maths   |       6 |       3 |          6
 Ben Ortiz  | Science |       5 |       3 |          7
 Cara Singh | English |       5 |       3 |          7
 Dan Wu     | History |       4 |       3 |          8
 Eva Rossi  | Art     |       3 |       3 |          9
(5 rows)
```

`count(DISTINCT l.class_id)` counts classes, not lessons. `3 * 4 - count(l.id)` turns
lessons into free slots out of the 12 in the plan. The `LEFT JOIN` would keep a new teacher
with no lessons yet (with 12 free slots).

**Q4. Rooms too small**

```pgsql
SELECT c.name AS class, c.students, r.name AS room, r.capacity,
       CASE l.day WHEN 1 THEN 'Mon' WHEN 2 THEN 'Tue' WHEN 3 THEN 'Wed'
                  WHEN 4 THEN 'Thu' ELSE 'Fri' END AS day,
       l.period
FROM lessons AS l
JOIN classes AS c ON c.id = l.class_id
JOIN rooms AS r   ON r.id = l.room_id
WHERE c.students > r.capacity
ORDER BY l.day, l.period;
```

```text
 class | students |    room    | capacity | day | period
-------+----------+------------+----------+-----+--------
 8A    |       19 | Art Studio |       18 | Mon |      2
 7A    |       28 | Lab        |       20 | Mon |      3
 7B    |       22 | Lab        |       20 | Tue |      1
 7B    |       22 | Art Studio |       18 | Tue |      2
 7A    |       28 | Art Studio |       18 | Tue |      3
 7B    |       22 | Lab        |       20 | Wed |      3
(6 rows)
```

A join condition can compare any columns, and the `WHERE` compares two numbers from
different tables (`c.students > r.capacity`). The simple `CASE` turns day numbers into names
for people. Six lessons need a bigger room: the school's real problem, now visible.

**Q5. Free rooms on Tuesday, period 3**

```pgsql
SELECT r.name, r.capacity
FROM rooms AS r
WHERE NOT EXISTS (
  SELECT 1 FROM lessons AS l
  WHERE l.room_id = r.id AND l.day = 2 AND l.period = 3
)
ORDER BY r.capacity DESC;
```

```text
 name | capacity
------+----------
 R101 |       30
 Lab  |       20
(2 rows)
```

"Free" means "no lesson exists in that room at that slot", a `NOT EXISTS` anti-join.
Sorting by capacity puts the most useful room first.

**Q6. Ada's free periods on Wednesday**

```pgsql
SELECT p AS free_period
FROM generate_series(1, 4) AS p
EXCEPT
SELECT l.period
FROM lessons AS l
JOIN teachers AS t ON t.id = l.teacher_id
WHERE t.name = 'Ada Clarke' AND l.day = 3
ORDER BY free_period;
```

```text
 free_period
-------------
           3
           4
(2 rows)
```

There is no table of "all periods", so `generate_series(1, 4)` invents one. `EXCEPT`
removes the periods where Ada is busy. Set operations are a natural fit for "all of these,
minus those".

**Q7. 7A's week as a grid**

```pgsql
SELECT l.period,
       max(t.subject) FILTER (WHERE l.day = 1) AS mon,
       max(t.subject) FILTER (WHERE l.day = 2) AS tue,
       max(t.subject) FILTER (WHERE l.day = 3) AS wed
FROM lessons AS l
JOIN classes AS c  ON c.id = l.class_id
JOIN teachers AS t ON t.id = l.teacher_id
WHERE c.name = '7A'
GROUP BY l.period
ORDER BY l.period;
```

```text
 period |   mon   |   tue   |   wed
--------+---------+---------+---------
      1 | Maths   | English | Maths
      2 | English | Maths   | History
      3 | Science | Art     |
      4 | History |         |
(4 rows)
```

A **pivot** with conditional aggregation: group by period, then for each day pick the
subject with `max(…) FILTER (WHERE l.day = …)`. `max` on text simply returns the one value
in the group (each class has at most one lesson per slot, thanks to the unique constraint).
Empty cells are NULL.

**Q8. Room utilisation**

```pgsql
SELECT r.name,
       count(l.id) AS used_slots,
       round(100.0 * count(l.id) / (3 * 4), 0) AS pct_used
FROM rooms AS r
LEFT JOIN lessons AS l ON l.room_id = r.id
GROUP BY r.id
ORDER BY pct_used DESC;
```

```text
    name    | used_slots | pct_used
------------+------------+----------
 R101       |          8 |       67
 R102       |          7 |       58
 Lab        |          5 |       42
 Art Studio |          3 |       25
(4 rows)
```

`100.0 *` avoids integer division. `count(l.id)` after a `LEFT JOIN` gives 0 for an unused
room. The Art Studio is the least used and, from Q4, also too small: a hint that the school
should swap rooms rather than build new ones.

### Run all solutions

```sql
-- db: empty
-- expect: error   (Q2 shows a refused double booking)
CREATE TABLE teachers (
  id      integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name    text NOT NULL,
  subject text NOT NULL
);

CREATE TABLE rooms (
  id       integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name     text NOT NULL UNIQUE,
  capacity integer NOT NULL CHECK (capacity > 0)
);

CREATE TABLE classes (
  id       integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name     text NOT NULL UNIQUE,
  students integer NOT NULL CHECK (students > 0)
);

CREATE TABLE lessons (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  class_id   integer NOT NULL REFERENCES classes (id),
  teacher_id integer NOT NULL REFERENCES teachers (id),
  room_id    integer NOT NULL REFERENCES rooms (id),
  day        smallint NOT NULL CHECK (day BETWEEN 1 AND 5),     -- 1 = Monday
  period     smallint NOT NULL CHECK (period BETWEEN 1 AND 4),
  CONSTRAINT lessons_class_slot_unique   UNIQUE (class_id, day, period),
  CONSTRAINT lessons_teacher_slot_unique UNIQUE (teacher_id, day, period),
  CONSTRAINT lessons_room_slot_unique    UNIQUE (room_id, day, period)
);

INSERT INTO teachers (name, subject) VALUES
  ('Ada Clarke', 'Maths'),    -- 1
  ('Ben Ortiz',  'Science'),  -- 2
  ('Cara Singh', 'English'),  -- 3
  ('Dan Wu',     'History'),  -- 4
  ('Eva Rossi',  'Art');      -- 5

INSERT INTO rooms (name, capacity) VALUES
  ('R101', 30), ('R102', 24), ('Lab', 20), ('Art Studio', 18);

INSERT INTO classes (name, students) VALUES ('7A', 28), ('7B', 22), ('8A', 19);

-- (class, teacher, room, day, period)
INSERT INTO lessons (class_id, teacher_id, room_id, day, period) VALUES
  (1, 1, 1, 1, 1), (1, 3, 1, 1, 2), (1, 2, 3, 1, 3), (1, 4, 1, 1, 4),
  (1, 3, 1, 2, 1), (1, 1, 1, 2, 2), (1, 5, 4, 2, 3),
  (1, 1, 1, 3, 1), (1, 4, 1, 3, 2),
  (2, 3, 2, 1, 1), (2, 1, 2, 1, 2), (2, 4, 2, 1, 3),
  (2, 2, 3, 2, 1), (2, 5, 4, 2, 2), (2, 1, 2, 2, 3),
  (2, 3, 2, 3, 1), (2, 2, 3, 3, 3),
  (3, 2, 3, 1, 1), (3, 5, 4, 1, 2), (3, 3, 1, 1, 3),
  (3, 4, 2, 2, 1), (3, 2, 3, 2, 2),
  (3, 1, 2, 3, 2);

-- Q1. 7A's Monday
SELECT l.period, t.subject, t.name AS teacher, r.name AS room
FROM lessons AS l
JOIN classes AS c  ON c.id = l.class_id
JOIN teachers AS t ON t.id = l.teacher_id
JOIN rooms AS r    ON r.id = l.room_id
WHERE c.name = '7A' AND l.day = 1
ORDER BY l.period;

-- Q2. A double booking is refused
INSERT INTO lessons (class_id, teacher_id, room_id, day, period)
VALUES (3, 1, 4, 3, 1);   -- 8A, Ada Clarke, Art Studio, Wednesday, period 1

-- Q3. Teacher workloads
SELECT t.name, t.subject,
       count(l.id)                AS lessons,
       count(DISTINCT l.class_id) AS classes,
       3 * 4 - count(l.id)        AS free_slots
FROM teachers AS t
LEFT JOIN lessons AS l ON l.teacher_id = t.id
GROUP BY t.id
ORDER BY lessons DESC, t.name;

-- Q4. Rooms too small
SELECT c.name AS class, c.students, r.name AS room, r.capacity,
       CASE l.day WHEN 1 THEN 'Mon' WHEN 2 THEN 'Tue' WHEN 3 THEN 'Wed'
                  WHEN 4 THEN 'Thu' ELSE 'Fri' END AS day,
       l.period
FROM lessons AS l
JOIN classes AS c ON c.id = l.class_id
JOIN rooms AS r   ON r.id = l.room_id
WHERE c.students > r.capacity
ORDER BY l.day, l.period;

-- Q5. Free rooms on Tuesday, period 3
SELECT r.name, r.capacity
FROM rooms AS r
WHERE NOT EXISTS (
  SELECT 1 FROM lessons AS l
  WHERE l.room_id = r.id AND l.day = 2 AND l.period = 3
)
ORDER BY r.capacity DESC;

-- Q6. Ada's free periods on Wednesday
SELECT p AS free_period
FROM generate_series(1, 4) AS p
EXCEPT
SELECT l.period
FROM lessons AS l
JOIN teachers AS t ON t.id = l.teacher_id
WHERE t.name = 'Ada Clarke' AND l.day = 3
ORDER BY free_period;

-- Q7. 7A's week as a grid
SELECT l.period,
       max(t.subject) FILTER (WHERE l.day = 1) AS mon,
       max(t.subject) FILTER (WHERE l.day = 2) AS tue,
       max(t.subject) FILTER (WHERE l.day = 3) AS wed
FROM lessons AS l
JOIN classes AS c  ON c.id = l.class_id
JOIN teachers AS t ON t.id = l.teacher_id
WHERE c.name = '7A'
GROUP BY l.period
ORDER BY l.period;

-- Q8. Room utilisation
SELECT r.name,
       count(l.id) AS used_slots,
       round(100.0 * count(l.id) / (3 * 4), 0) AS pct_used
FROM rooms AS r
LEFT JOIN lessons AS l ON l.room_id = r.id
GROUP BY r.id
ORDER BY pct_used DESC;
```

## Project 3: Gym Memberships

### The problem

> "We are a neighbourhood gym with three plans: Basic (25 a month, 2 visits a week), Plus (40,
> 4 visits) and Unlimited (60). Members can change plans, leave and come back. We scan a card
> at the door. I want to know who is active today, our monthly recurring revenue, how often
> people come, our busiest hour, who left recently, the age mix, a weekly visits chart, and
> who is visiting more than their plan allows."

### The design

```mermaid
erDiagram
  MEMBERS ||--o{ MEMBERSHIPS : "holds"
  PLANS ||--o{ MEMBERSHIPS : "is chosen in"
  MEMBERS ||--o{ CHECK_INS : "visits"
  MEMBERSHIPS {
    int id PK
    int member_id FK
    int plan_id FK
    date starts_on
    date ends_on
  }
```

- A **membership** is one plan for one period. Changing plans ends one membership and
  starts another, so history is kept (Aria moved from Basic to Plus; Gus left and came
  back).
- `ends_on` is NULL for a membership that is still running. The period is **half-open**:
  it includes `starts_on` and excludes `ends_on`. So a membership "active on day d" means
  `starts_on <= d AND (ends_on IS NULL OR ends_on > d)`. Half-open periods chain without
  overlaps: one ends on 1 March, the next starts on 1 March.
- `visits_per_week` is NULL for Unlimited. NULL here genuinely means "no limit".

### Build it

```sql
-- db: empty
CREATE TABLE plans (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name            text NOT NULL UNIQUE,
  monthly_fee     numeric(6, 2) NOT NULL CHECK (monthly_fee >= 0),
  visits_per_week integer CHECK (visits_per_week > 0)          -- NULL = unlimited
);

CREATE TABLE members (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name       text NOT NULL,
  email      text NOT NULL UNIQUE,
  birth_date date NOT NULL,
  joined_on  date NOT NULL
);

CREATE TABLE memberships (
  id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  member_id integer NOT NULL REFERENCES members (id),
  plan_id   integer NOT NULL REFERENCES plans (id),
  starts_on date NOT NULL,
  ends_on   date,                                              -- NULL = still running
  CHECK (ends_on IS NULL OR ends_on > starts_on)
);

CREATE TABLE check_ins (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  member_id     integer NOT NULL REFERENCES members (id),
  checked_in_at timestamptz NOT NULL
);

INSERT INTO plans (name, monthly_fee, visits_per_week) VALUES
  ('Basic', 25.00, 2), ('Plus', 40.00, 4), ('Unlimited', 60.00, NULL);

INSERT INTO members (name, email, birth_date, joined_on) VALUES
  ('Aria Lopez',  'aria@example.com',  '1998-04-12', '2024-11-01'),  -- 1
  ('Bilal Khan',  'bilal@example.com', '1985-09-30', '2025-01-05'),  -- 2
  ('Chen Yu',     'chen@example.com',  '2001-12-02', '2025-02-10'),  -- 3
  ('Dana White',  'dana@example.com',  '1970-06-18', '2024-08-20'),  -- 4
  ('Emil Novak',  'emil@example.com',  '1992-03-03', '2025-03-01'),  -- 5
  ('Freya Hall',  'freya@example.com', '2005-07-07', '2025-05-15'),  -- 6
  ('Gus Moreno',  'gus@example.com',   '1960-01-25', '2024-06-01');  -- 7

INSERT INTO memberships (member_id, plan_id, starts_on, ends_on) VALUES
  (1, 1, '2024-11-01', '2025-03-01'), (1, 2, '2025-03-01', NULL),
  (2, 3, '2025-01-05', NULL),
  (3, 1, '2025-02-10', '2025-05-10'),
  (4, 2, '2024-08-20', NULL),
  (5, 3, '2025-03-01', '2025-06-01'),
  (6, 1, '2025-05-15', NULL),
  (7, 2, '2024-06-01', '2025-01-01'), (7, 1, '2025-04-01', NULL);

INSERT INTO check_ins (member_id, checked_in_at) VALUES
  (1, '2025-06-02 07:10Z'), (1, '2025-06-04 07:05Z'), (1, '2025-06-16 18:30Z'),
  (1, '2025-06-17 18:45Z'), (1, '2025-06-18 07:20Z'), (1, '2025-06-19 18:10Z'),
  (1, '2025-06-20 18:35Z'),
  (2, '2025-06-03 12:15Z'), (2, '2025-06-10 12:30Z'), (2, '2025-06-11 13:10Z'),
  (2, '2025-06-12 19:00Z'), (2, '2025-06-24 12:20Z'), (2, '2025-06-25 12:40Z'),
  (4, '2025-06-05 09:00Z'), (4, '2025-06-12 09:15Z'), (4, '2025-06-26 09:05Z'),
  (5, '2025-05-28 19:00Z'),
  (6, '2025-06-09 17:30Z'), (6, '2025-06-11 17:45Z'), (6, '2025-06-13 18:00Z'),
  (6, '2025-06-23 17:40Z'),
  (7, '2025-06-10 06:30Z'), (7, '2025-06-24 06:45Z');

-- Check the data
SELECT (SELECT count(*) FROM members)     AS members,
       (SELECT count(*) FROM memberships) AS memberships,
       (SELECT count(*) FROM check_ins)   AS check_ins;
```

```text
 members | memberships | check_ins
---------+-------------+-----------
       7 |           9 |        23
(1 row)
```

### The questions

1. Who is active today (2025-06-30), on which plan?
2. What is the monthly recurring revenue (MRR) today?
3. How many times did each member visit in June, including members who never came?
4. What are the three busiest hours of the day?
5. Who left in April to June and has not come back?
6. What is the age mix of active members?
7. How many check-ins were there each week of June, including empty weeks?
8. Who visited more times in a week than their plan allows?

### Solutions explained

**Q1. Active members today**

```pgsql
SELECT m.name, p.name AS plan, ms.starts_on
FROM memberships AS ms
JOIN members AS m ON m.id = ms.member_id
JOIN plans AS p   ON p.id = ms.plan_id
WHERE ms.starts_on <= date '2025-06-30'
  AND (ms.ends_on IS NULL OR ms.ends_on > date '2025-06-30')
ORDER BY m.name;
```

```text
    name    |   plan    | starts_on
------------+-----------+------------
 Aria Lopez | Plus      | 2025-03-01
 Bilal Khan | Unlimited | 2025-01-05
 Dana White | Plus      | 2024-08-20
 Freya Hall | Basic     | 2025-05-15
 Gus Moreno | Basic     | 2025-04-01
(5 rows)
```

The brackets around the `OR` matter: without them, `AND` binds first and the condition means
something else entirely (operator precedence from the SELECT chapter). Aria and Gus each
have two memberships, but only their current one matches.

**Q2. Monthly recurring revenue**

```pgsql
SELECT count(*)            AS active_memberships,
       sum(p.monthly_fee)  AS mrr,
       round(avg(p.monthly_fee), 2) AS avg_fee
FROM memberships AS ms
JOIN plans AS p ON p.id = ms.plan_id
WHERE ms.starts_on <= date '2025-06-30'
  AND (ms.ends_on IS NULL OR ms.ends_on > date '2025-06-30');
```

```text
 active_memberships |  mrr   | avg_fee
--------------------+--------+---------
                  5 | 190.00 |   38.00
(1 row)
```

The same "active today" condition, now aggregated. MRR is the headline number for any
subscription business, and here it is one query.

**Q3. June visits per member, including zero**

```pgsql
SELECT m.name, count(c.id) AS june_visits
FROM members AS m
LEFT JOIN check_ins AS c
       ON c.member_id = m.id
      AND c.checked_in_at >= '2025-06-01'
      AND c.checked_in_at <  '2025-07-01'
GROUP BY m.id
ORDER BY june_visits DESC, m.name;
```

```text
    name    | june_visits
------------+-------------
 Aria Lopez |           7
 Bilal Khan |           6
 Freya Hall |           4
 Dana White |           3
 Gus Moreno |           2
 Chen Yu    |           0
 Emil Novak |           0
(7 rows)
```

The date range sits in the `ON` clause so that members without June visits keep their row,
and `count(c.id)` turns their NULL into 0. The range `>= '2025-06-01' AND < '2025-07-01'`
covers every moment of June and can use an index on `checked_in_at`.

**Q4. Busiest hours**

```pgsql
SELECT extract(hour FROM checked_in_at) AS hour, count(*) AS visits
FROM check_ins
GROUP BY 1
ORDER BY visits DESC, hour
LIMIT 3;
```

```text
 hour | visits
------+--------
   18 |      5
   12 |      4
    7 |      3
(3 rows)
```

`extract(hour FROM …)` pulls out the hour (in the session time zone, UTC here). Grouping by
the first column (`GROUP BY 1`) keeps the query short. Evenings win.

**Q5. Recent leavers**

```pgsql
SELECT m.name, p.name AS plan, ms.ends_on
FROM memberships AS ms
JOIN members AS m ON m.id = ms.member_id
JOIN plans AS p   ON p.id = ms.plan_id
WHERE ms.ends_on >= date '2025-04-01'
  AND ms.ends_on <= date '2025-06-30'
  AND NOT EXISTS (
    SELECT 1 FROM memberships AS now_ms
    WHERE now_ms.member_id = ms.member_id
      AND now_ms.starts_on <= date '2025-06-30'
      AND (now_ms.ends_on IS NULL OR now_ms.ends_on > date '2025-06-30')
  )
ORDER BY ms.ends_on;
```

```text
    name    |   plan    |  ends_on
------------+-----------+------------
 Chen Yu    | Basic     | 2025-05-10
 Emil Novak | Unlimited | 2025-06-01
(2 rows)
```

"Left recently" is two rules: a membership **ended** in the window, and **no** membership is
active now. The second rule is a `NOT EXISTS` on the same table, with its own alias
(`now_ms`). Aria's Basic plan also ended (on 1 March, outside the window) and Gus left in
January but is back, so neither appears.

**Q6. Age mix of active members**

```pgsql
SELECT CASE
         WHEN age(date '2025-06-30', m.birth_date) < interval '25 years' THEN '1. under 25'
         WHEN age(date '2025-06-30', m.birth_date) < interval '40 years' THEN '2. 25-39'
         WHEN age(date '2025-06-30', m.birth_date) < interval '60 years' THEN '3. 40-59'
         ELSE '4. 60+'
       END AS age_band,
       count(*) AS members,
       string_agg(m.name, ', ' ORDER BY m.name) AS who
FROM memberships AS ms
JOIN members AS m ON m.id = ms.member_id
WHERE ms.starts_on <= date '2025-06-30'
  AND (ms.ends_on IS NULL OR ms.ends_on > date '2025-06-30')
GROUP BY 1
ORDER BY 1;
```

```text
  age_band   | members |          who
-------------+---------+------------------------
 1. under 25 |       1 | Freya Hall
 2. 25-39    |       2 | Aria Lopez, Bilal Khan
 3. 40-59    |       1 | Dana White
 4. 60+      |       1 | Gus Moreno
(4 rows)
```

`age(date, birth_date)` gives an interval, which can be compared with `interval '25 years'`.
The labels start with "1.", "2." so that sorting the text puts the bands in a sensible order,
a cheap trick that avoids a second sort column.

**Q7. Weekly check-ins with empty weeks**

```pgsql
SELECT w.week_start::date AS week_start, count(c.id) AS check_ins
FROM generate_series(timestamptz '2025-06-02', timestamptz '2025-06-30', interval '1 week')
       AS w (week_start)
LEFT JOIN check_ins AS c
       ON c.checked_in_at >= w.week_start
      AND c.checked_in_at <  w.week_start + interval '1 week'
GROUP BY w.week_start
ORDER BY w.week_start;
```

```text
 week_start | check_ins
------------+-----------
 2025-06-02 |         4
 2025-06-09 |         8
 2025-06-16 |         5
 2025-06-23 |         5
 2025-06-30 |         0
(5 rows)
```

`generate_series` creates the five Mondays of June 2025; the `LEFT JOIN` attaches the
check-ins in each week, and the week of 30 June shows 0 instead of disappearing. Ready for a
chart.

**Q8. Over the weekly limit**

```pgsql
SELECT m.name, p.name AS plan, p.visits_per_week AS allowed,
       date_trunc('week', c.checked_in_at)::date AS week_of,
       count(*) AS visits
FROM check_ins AS c
JOIN members AS m      ON m.id = c.member_id
JOIN memberships AS ms ON ms.member_id = c.member_id
                      AND c.checked_in_at >= ms.starts_on
                      AND (ms.ends_on IS NULL OR c.checked_in_at < ms.ends_on)
JOIN plans AS p        ON p.id = ms.plan_id
WHERE p.visits_per_week IS NOT NULL
GROUP BY m.id, p.id, date_trunc('week', c.checked_in_at)
HAVING count(*) > p.visits_per_week
ORDER BY week_of, m.name;
```

```text
    name    | plan  | allowed |  week_of   | visits
------------+-------+---------+------------+--------
 Freya Hall | Basic |       2 | 2025-06-09 |      3
 Aria Lopez | Plus  |       4 | 2025-06-16 |      5
(2 rows)
```

The membership join uses a **range condition**: each check-in is matched to the membership
that was active at that moment, so a visit is judged by the plan the member had then.
`date_trunc('week', …)` groups visits into Monday-based weeks, and `HAVING` compares each
group's count with that plan's limit. Unlimited plans are excluded because their limit is
NULL.

### Run all solutions

```sql
-- db: empty
CREATE TABLE plans (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name            text NOT NULL UNIQUE,
  monthly_fee     numeric(6, 2) NOT NULL CHECK (monthly_fee >= 0),
  visits_per_week integer CHECK (visits_per_week > 0)          -- NULL = unlimited
);

CREATE TABLE members (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name       text NOT NULL,
  email      text NOT NULL UNIQUE,
  birth_date date NOT NULL,
  joined_on  date NOT NULL
);

CREATE TABLE memberships (
  id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  member_id integer NOT NULL REFERENCES members (id),
  plan_id   integer NOT NULL REFERENCES plans (id),
  starts_on date NOT NULL,
  ends_on   date,                                              -- NULL = still running
  CHECK (ends_on IS NULL OR ends_on > starts_on)
);

CREATE TABLE check_ins (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  member_id     integer NOT NULL REFERENCES members (id),
  checked_in_at timestamptz NOT NULL
);

INSERT INTO plans (name, monthly_fee, visits_per_week) VALUES
  ('Basic', 25.00, 2), ('Plus', 40.00, 4), ('Unlimited', 60.00, NULL);

INSERT INTO members (name, email, birth_date, joined_on) VALUES
  ('Aria Lopez',  'aria@example.com',  '1998-04-12', '2024-11-01'),  -- 1
  ('Bilal Khan',  'bilal@example.com', '1985-09-30', '2025-01-05'),  -- 2
  ('Chen Yu',     'chen@example.com',  '2001-12-02', '2025-02-10'),  -- 3
  ('Dana White',  'dana@example.com',  '1970-06-18', '2024-08-20'),  -- 4
  ('Emil Novak',  'emil@example.com',  '1992-03-03', '2025-03-01'),  -- 5
  ('Freya Hall',  'freya@example.com', '2005-07-07', '2025-05-15'),  -- 6
  ('Gus Moreno',  'gus@example.com',   '1960-01-25', '2024-06-01');  -- 7

INSERT INTO memberships (member_id, plan_id, starts_on, ends_on) VALUES
  (1, 1, '2024-11-01', '2025-03-01'), (1, 2, '2025-03-01', NULL),
  (2, 3, '2025-01-05', NULL),
  (3, 1, '2025-02-10', '2025-05-10'),
  (4, 2, '2024-08-20', NULL),
  (5, 3, '2025-03-01', '2025-06-01'),
  (6, 1, '2025-05-15', NULL),
  (7, 2, '2024-06-01', '2025-01-01'), (7, 1, '2025-04-01', NULL);

INSERT INTO check_ins (member_id, checked_in_at) VALUES
  (1, '2025-06-02 07:10Z'), (1, '2025-06-04 07:05Z'), (1, '2025-06-16 18:30Z'),
  (1, '2025-06-17 18:45Z'), (1, '2025-06-18 07:20Z'), (1, '2025-06-19 18:10Z'),
  (1, '2025-06-20 18:35Z'),
  (2, '2025-06-03 12:15Z'), (2, '2025-06-10 12:30Z'), (2, '2025-06-11 13:10Z'),
  (2, '2025-06-12 19:00Z'), (2, '2025-06-24 12:20Z'), (2, '2025-06-25 12:40Z'),
  (4, '2025-06-05 09:00Z'), (4, '2025-06-12 09:15Z'), (4, '2025-06-26 09:05Z'),
  (5, '2025-05-28 19:00Z'),
  (6, '2025-06-09 17:30Z'), (6, '2025-06-11 17:45Z'), (6, '2025-06-13 18:00Z'),
  (6, '2025-06-23 17:40Z'),
  (7, '2025-06-10 06:30Z'), (7, '2025-06-24 06:45Z');

-- Q1. Active members today
SELECT m.name, p.name AS plan, ms.starts_on
FROM memberships AS ms
JOIN members AS m ON m.id = ms.member_id
JOIN plans AS p   ON p.id = ms.plan_id
WHERE ms.starts_on <= date '2025-06-30'
  AND (ms.ends_on IS NULL OR ms.ends_on > date '2025-06-30')
ORDER BY m.name;

-- Q2. Monthly recurring revenue
SELECT count(*)            AS active_memberships,
       sum(p.monthly_fee)  AS mrr,
       round(avg(p.monthly_fee), 2) AS avg_fee
FROM memberships AS ms
JOIN plans AS p ON p.id = ms.plan_id
WHERE ms.starts_on <= date '2025-06-30'
  AND (ms.ends_on IS NULL OR ms.ends_on > date '2025-06-30');

-- Q3. June visits per member, including zero
SELECT m.name, count(c.id) AS june_visits
FROM members AS m
LEFT JOIN check_ins AS c
       ON c.member_id = m.id
      AND c.checked_in_at >= '2025-06-01'
      AND c.checked_in_at <  '2025-07-01'
GROUP BY m.id
ORDER BY june_visits DESC, m.name;

-- Q4. Busiest hours
SELECT extract(hour FROM checked_in_at) AS hour, count(*) AS visits
FROM check_ins
GROUP BY 1
ORDER BY visits DESC, hour
LIMIT 3;

-- Q5. Recent leavers
SELECT m.name, p.name AS plan, ms.ends_on
FROM memberships AS ms
JOIN members AS m ON m.id = ms.member_id
JOIN plans AS p   ON p.id = ms.plan_id
WHERE ms.ends_on >= date '2025-04-01'
  AND ms.ends_on <= date '2025-06-30'
  AND NOT EXISTS (
    SELECT 1 FROM memberships AS now_ms
    WHERE now_ms.member_id = ms.member_id
      AND now_ms.starts_on <= date '2025-06-30'
      AND (now_ms.ends_on IS NULL OR now_ms.ends_on > date '2025-06-30')
  )
ORDER BY ms.ends_on;

-- Q6. Age mix of active members
SELECT CASE
         WHEN age(date '2025-06-30', m.birth_date) < interval '25 years' THEN '1. under 25'
         WHEN age(date '2025-06-30', m.birth_date) < interval '40 years' THEN '2. 25-39'
         WHEN age(date '2025-06-30', m.birth_date) < interval '60 years' THEN '3. 40-59'
         ELSE '4. 60+'
       END AS age_band,
       count(*) AS members,
       string_agg(m.name, ', ' ORDER BY m.name) AS who
FROM memberships AS ms
JOIN members AS m ON m.id = ms.member_id
WHERE ms.starts_on <= date '2025-06-30'
  AND (ms.ends_on IS NULL OR ms.ends_on > date '2025-06-30')
GROUP BY 1
ORDER BY 1;

-- Q7. Weekly check-ins with empty weeks
SELECT w.week_start::date AS week_start, count(c.id) AS check_ins
FROM generate_series(timestamptz '2025-06-02', timestamptz '2025-06-30', interval '1 week')
       AS w (week_start)
LEFT JOIN check_ins AS c
       ON c.checked_in_at >= w.week_start
      AND c.checked_in_at <  w.week_start + interval '1 week'
GROUP BY w.week_start
ORDER BY w.week_start;

-- Q8. Over the weekly limit
SELECT m.name, p.name AS plan, p.visits_per_week AS allowed,
       date_trunc('week', c.checked_in_at)::date AS week_of,
       count(*) AS visits
FROM check_ins AS c
JOIN members AS m      ON m.id = c.member_id
JOIN memberships AS ms ON ms.member_id = c.member_id
                      AND c.checked_in_at >= ms.starts_on
                      AND (ms.ends_on IS NULL OR c.checked_in_at < ms.ends_on)
JOIN plans AS p        ON p.id = ms.plan_id
WHERE p.visits_per_week IS NOT NULL
GROUP BY m.id, p.id, date_trunc('week', c.checked_in_at)
HAVING count(*) > p.visits_per_week
ORDER BY week_of, m.name;
```

## Project 4: A Report for the Shop Owner

### The problem

> "I own the shop in your sample database. I don't read SQL, I read numbers. Tell me: how
> big is the business, which departments make the money, whether sign-ups turn into buyers,
> how much we give away in discounts, which customers are drifting away, what stock needs
> attention, which products have unhappy or silent buyers, and where our customers live."

This project uses the sample shop database you have used all along, so every block below
runs on its own. "Revenue" means `quantity * unit_price` for orders that are not cancelled.

**Q1. The size of the business**

```sql
SELECT count(DISTINCT o.id) AS orders,
       sum(oi.quantity * oi.unit_price) AS revenue,
       round(sum(oi.quantity * oi.unit_price) / count(DISTINCT o.id), 2) AS avg_order_value,
       sum(oi.quantity) AS units
FROM orders AS o
JOIN order_items AS oi ON oi.order_id = o.id
WHERE o.status <> 'cancelled';
```

```text
 orders | revenue  | avg_order_value | units
--------+----------+-----------------+-------
     26 | 11535.29 |          443.67 |    56
(1 row)
```

Revenue divided by the **distinct** order count gives the average order value. After the
join there is one row per order line, so a plain `count(*)` would count lines, not orders
(fan-out).

**Q2. Revenue by department (top-level category)**

The categories form a tree up to three levels deep (Electronics › Accessories › Audio).
Joining `categories` to itself twice walks up to two levels, and `coalesce` picks the
highest ancestor found:

```sql
SELECT coalesce(grand.name, parent.name, c.name, 'Uncategorised') AS department,
       sum(oi.quantity * oi.unit_price) AS revenue,
       round(100.0 * sum(oi.quantity * oi.unit_price) / (
         SELECT sum(oi2.quantity * oi2.unit_price)
         FROM order_items AS oi2 JOIN orders AS o2 ON o2.id = oi2.order_id
         WHERE o2.status <> 'cancelled'), 1) AS pct
FROM order_items AS oi
JOIN orders AS o           ON o.id = oi.order_id
JOIN products AS p         ON p.id = oi.product_id
LEFT JOIN categories AS c      ON c.id = p.category_id
LEFT JOIN categories AS parent ON parent.id = c.parent_id
LEFT JOIN categories AS grand  ON grand.id = parent.parent_id
WHERE o.status <> 'cancelled'
GROUP BY 1
ORDER BY revenue DESC;
```

```text
   department   | revenue  | pct
----------------+----------+------
 Electronics    | 10538.86 | 91.4
 Books          |   574.43 |  5.0
 Home & Kitchen |   422.00 |  3.7
(3 rows)
```

`coalesce(grand.name, parent.name, c.name, …)`: for Audio, `grand` is Electronics; for
Laptops, `grand` is NULL and `parent` is Electronics; for Home & Kitchen both are NULL, so its
own name is used. `LEFT JOIN`s keep products whose category has no parent (and the
uncategorised Smart Watch, which has not sold). The percentage divides by a scalar subquery
that computes total revenue. Trees of unknown depth need recursion (Volume 2).

**Q3. Do sign-ups turn into buyers?**

```sql
SELECT to_char(c.joined_on, 'YYYY-"Q"Q')           AS joined,
       count(*)                                     AS customers,
       count(b.customer_id)                         AS ordered,
       round(100.0 * count(b.customer_id) / count(*)) AS conversion_pct
FROM customers AS c
LEFT JOIN (
  SELECT DISTINCT customer_id FROM orders WHERE status <> 'cancelled'
) AS b ON b.customer_id = c.id
GROUP BY 1
ORDER BY 1;
```

```text
 joined  | customers | ordered | conversion_pct
---------+-----------+---------+----------------
 2024-Q1 |         4 |       4 |            100
 2024-Q2 |         3 |       3 |            100
 2024-Q3 |         2 |       1 |             50
 2024-Q4 |         1 |       0 |              0
 2025-Q1 |         2 |       2 |            100
(5 rows)
```

The derived table lists each buying customer once (`DISTINCT`), so the `LEFT JOIN` cannot
fan out. `count(b.customer_id)` counts only customers who matched. `to_char(…, 'YYYY-"Q"Q')`
labels the joining quarter. Late 2024 sign-ups have not bought yet: worth an email campaign.

**Q4. Discounts given**

```sql
SELECT p.name, p.price AS list_price, oi.unit_price AS paid, oi.quantity,
       (p.price - oi.unit_price) * oi.quantity AS discount, o.id AS order_id
FROM order_items AS oi
JOIN products AS p ON p.id = oi.product_id
JOIN orders AS o   ON o.id = oi.order_id
WHERE oi.unit_price < p.price AND o.status <> 'cancelled'
ORDER BY discount DESC;
```

```text
            name             | list_price |  paid   | quantity | discount | order_id
-----------------------------+------------+---------+----------+----------+----------
 Laptop Air 13               |     999.00 |  949.00 |        1 |    50.00 |       13
 Laptop Pro 14               |    1499.00 | 1449.00 |        1 |    50.00 |       21
 Phone X                     |     799.00 |  779.00 |        1 |    20.00 |       18
 Noise-Cancelling Headphones |     249.00 |  239.00 |        1 |    10.00 |       26
 Mechanical Keyboard         |      89.00 |   85.00 |        1 |     4.00 |       11
(5 rows)
```

`order_items.unit_price` stores what the customer actually paid, so comparing it with the
current list price reveals discounts. (It could also reveal a later price **increase**; a
production system would store the list price at order time too.)

**Q5. Customers drifting away**

```sql
SELECT c.name, c.email, max(o.ordered_at)::date AS last_order,
       date '2025-12-01' - max(o.ordered_at)::date AS days_since
FROM customers AS c
JOIN orders AS o ON o.customer_id = c.id
WHERE o.status <> 'cancelled'
GROUP BY c.id
HAVING max(o.ordered_at) < date '2025-12-01' - 120
ORDER BY days_since DESC;
```

```text
    name     |       email        | last_order | days_since
-------------+--------------------+------------+------------
 Ben Carter  | ben@example.com    | 2025-07-15 |        139
 Fatima Khan | fatima@example.com | 2025-08-02 |        121
(2 rows)
```

`HAVING max(o.ordered_at) < date '2025-12-01' - 120` keeps customers whose most recent order
is older than 120 days. Customers who never ordered are excluded by the inner join; they are
a different list (never activated, see Q3).

**Q6. Stock needing attention**

```sql
SELECT p.name, p.stock,
       coalesce(sum(oi.quantity) FILTER (WHERE o.ordered_at >= '2025-06-01'), 0)
         AS sold_since_june
FROM products AS p
LEFT JOIN order_items AS oi ON oi.product_id = p.id
LEFT JOIN orders AS o       ON o.id = oi.order_id AND o.status <> 'cancelled'
WHERE p.stock < 40
GROUP BY p.id
ORDER BY p.stock, p.name;
```

```text
            name             | stock | sold_since_june
-----------------------------+-------+-----------------
 Desk Lamp                   |     0 |               0
 Phone Lite                  |     0 |               0
 Smart Watch                 |    10 |               0
 Laptop Pro 14               |    12 |               1
 Webcam HD                   |    15 |               0
 Coffee Grinder              |    20 |               1
 Laptop Air 13               |    25 |               1
 Noise-Cancelling Headphones |    30 |               1
 Chef's Knife                |    35 |               1
(9 rows)
```

`FILTER` restricts the sum to orders since June, and `coalesce` turns "no sales" into 0.
The cancelled-order condition is in the `ON` of the orders join, so lines from cancelled
orders get NULL order columns and fall outside the `FILTER`. Two products are sold out,
and Laptop Pro 14 is low on stock but still selling.

**Q7. Unhappy or silent buyers**

```sql
SELECT p.name,
       count(DISTINCT r.id) AS reviews,
       round(avg(r.rating), 1) AS avg_rating,
       count(DISTINCT oi.order_id) AS orders
FROM products AS p
JOIN order_items AS oi ON oi.product_id = p.id
LEFT JOIN reviews AS r ON r.product_id = p.id
GROUP BY p.id
HAVING count(r.id) = 0 OR avg(r.rating) < 4
ORDER BY avg_rating NULLS FIRST, p.name;
```

```text
        name         | reviews | avg_rating | orders
---------------------+---------+------------+--------
 Chef's Knife        |       0 |            |      2
 Stars Over Lisbon   |       0 |            |      2
 Wireless Mouse      |       0 |            |      3
 Bluetooth Speaker   |       1 |        3.0 |      3
 Phone X             |       2 |        3.0 |      3
 The Silent Harbor   |       1 |        3.0 |      2
 Mechanical Keyboard |       2 |        3.5 |      3
(7 rows)
```

This query joins two "many" tables (order lines and reviews) to products, so it fans out.
That is why it uses `count(DISTINCT …)` for both counts. The average rating is still correct
because every review of a product is repeated the same number of times (once per order
line), which does not change an average. A sum would be wrong. Three products sell but have
no reviews at all.

**Q8. Where customers live**

```sql
SELECT c.country,
       count(DISTINCT c.id) AS customers,
       coalesce(sum(oi.quantity * oi.unit_price), 0) AS revenue
FROM customers AS c
LEFT JOIN orders AS o ON o.customer_id = c.id AND o.status <> 'cancelled'
LEFT JOIN order_items AS oi ON oi.order_id = o.id
GROUP BY c.country
ORDER BY revenue DESC;
```

```text
 country  | customers | revenue
----------+-----------+---------
 India    |         3 | 4680.91
 USA      |         2 | 3851.99
 China    |         1 | 1178.00
 Japan    |         1 |  949.45
 UK       |         1 |  391.45
 Spain    |         1 |  347.99
 Ireland  |         1 |  135.50
 Italy    |         1 |       0
 Bulgaria |         1 |       0
(9 rows)
```

`LEFT JOIN`s keep countries whose customers never ordered, with revenue 0 thanks to
`coalesce`. The cancelled filter is in `ON`, so it removes orders, not customers.
`count(DISTINCT c.id)` is needed because the joins repeat each customer once per order line.

## Project 5: Helpdesk Tickets

### The problem

> "Our support team of three answers customer tickets. Each ticket has a priority, and we
> promise a first response within 1 hour for urgent, 4 hours for high, 24 hours for normal
> and 48 hours for low. That promise is our SLA (service-level agreement). I need the open
> queue in the right order, SLA breaches, an agent scoreboard, the most common topics,
> automatic assignment of urgent unassigned tickets, safe tagging, a daily created vs solved
> chart, and customers who keep coming back. It is now Sunday 7 September 2025, noon."

### The design

```mermaid
erDiagram
  AGENTS ||--o{ TICKETS : "handles"
  TICKETS ||--o{ TICKET_TAGS : "is tagged"
  TICKETS {
    int id PK
    text priority
    text status
    int agent_id FK
    timestamptz created_at
    timestamptz first_response_at
    timestamptz solved_at
  }
```

- `agent_id` is nullable (an unassigned ticket) and `ON DELETE SET NULL`: if an agent leaves,
  their tickets go back to the queue instead of being deleted or blocking the delete.
- `ticket_tags` has a composite primary key `(ticket_id, tag)`, so a tag can be on a ticket
  only once, and `ON DELETE CASCADE`, because tags mean nothing without their ticket.
- `CHECK ((status IN ('solved', 'closed')) = (solved_at IS NOT NULL))` ties two columns
  together: a solved ticket must have a solved time, and an open one must not. Comparing two
  booleans with `=` is a neat way to say "both or neither".

### Build it

```sql
-- db: empty
CREATE TABLE agents (
  id   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL,
  team text NOT NULL CHECK (team IN ('tier1', 'tier2'))
);

CREATE TABLE tickets (
  id                integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_email    text NOT NULL,
  subject           text NOT NULL,
  priority          text NOT NULL CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  status            text NOT NULL DEFAULT 'open'
                    CHECK (status IN ('open', 'pending', 'solved', 'closed')),
  agent_id          integer REFERENCES agents (id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL,
  first_response_at timestamptz,
  solved_at         timestamptz,
  CHECK (first_response_at >= created_at),
  CHECK (solved_at >= created_at),
  CHECK ((status IN ('solved', 'closed')) = (solved_at IS NOT NULL))
);

CREATE TABLE ticket_tags (
  ticket_id integer NOT NULL REFERENCES tickets (id) ON DELETE CASCADE,
  tag       text NOT NULL,
  PRIMARY KEY (ticket_id, tag)
);

INSERT INTO agents (name, team) VALUES
  ('Ana', 'tier1'), ('Bruno', 'tier1'), ('Chloe', 'tier2');

INSERT INTO tickets (customer_email, subject, priority, status, agent_id,
                     created_at, first_response_at, solved_at) VALUES
  ('kim@example.com', 'Cannot log in',            'urgent', 'solved',  1,
   '2025-09-01 08:00Z', '2025-09-01 08:40Z', '2025-09-01 10:00Z'),
  ('lee@example.com', 'Refund for double charge', 'high',   'solved',  3,
   '2025-09-01 09:30Z', '2025-09-01 15:00Z', '2025-09-02 11:00Z'),
  ('kim@example.com', 'Invoice address wrong',    'normal', 'closed',  2,
   '2025-09-01 13:00Z', '2025-09-02 10:00Z', '2025-09-02 12:00Z'),
  ('max@example.com', 'App crashes on start',     'urgent', 'solved',  3,
   '2025-09-02 07:15Z', '2025-09-02 09:00Z', '2025-09-02 16:00Z'),
  ('sam@example.com', 'How to export data',       'low',    'solved',  1,
   '2025-09-02 11:00Z', '2025-09-03 09:00Z', '2025-09-03 09:30Z'),
  ('lee@example.com', 'Refund still missing',     'high',   'open',    3,
   '2025-09-03 10:00Z', '2025-09-03 10:30Z', NULL),
  ('ivy@example.com', 'Change plan',              'normal', 'pending', 2,
   '2025-09-03 14:00Z', '2025-09-04 16:00Z', NULL),
  ('max@example.com', 'Crash again after update', 'urgent', 'open',    NULL,
   '2025-09-05 08:00Z', NULL, NULL),
  ('joy@example.com', 'Billing question',         'normal', 'open',    NULL,
   '2025-09-05 12:00Z', NULL, NULL),
  ('sam@example.com', 'Feature request: dark mode', 'low',  'open',    3,
   '2025-09-06 10:00Z', NULL, NULL);

INSERT INTO ticket_tags (ticket_id, tag) VALUES
  (1, 'login'), (2, 'billing'), (2, 'refund'), (3, 'billing'), (4, 'bug'), (4, 'mobile'),
  (5, 'how-to'), (6, 'billing'), (6, 'refund'), (7, 'billing'), (8, 'bug'), (8, 'mobile'),
  (9, 'billing'), (10, 'feature');

-- Check the data
SELECT status, count(*) AS tickets FROM tickets GROUP BY status ORDER BY status;
```

```text
 status  | tickets
---------+---------
 closed  |       1
 open    |       4
 pending |       1
 solved  |       4
(4 rows)
```

### The questions

1. Show the open queue: urgent first, then high, normal, low; oldest first within each.
2. For every ticket, how long until the first response, what was the target, and was it
   breached? Unanswered tickets count the time until now.
3. Agent scoreboard: tickets solved, tickets open, average hours to solve.
4. Which tags are most common, and which tickets are about both billing and refunds?
5. Assign every unassigned, open urgent or high ticket to the agent with the fewest open
   tickets.
6. Add the tags "billing" and "invoice" to ticket 9 without failing on duplicates.
7. For each day of the week, how many tickets were created and how many solved?
8. Which customers contacted us more than once, and about what?

### Solutions explained

**Q1. The open queue**

```pgsql
SELECT id, priority, status, subject,
       timestamptz '2025-09-07 12:00Z' - created_at AS waiting
FROM tickets
WHERE status IN ('open', 'pending')
ORDER BY CASE priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2
                       WHEN 'normal' THEN 3 ELSE 4 END,
         created_at;
```

```text
 id | priority | status  |          subject           |     waiting
----+----------+---------+----------------------------+-----------------
  8 | urgent   | open    | Crash again after update   | 2 days 04:00:00
  6 | high     | open    | Refund still missing       | 4 days 02:00:00
  7 | normal   | pending | Change plan                | 3 days 22:00:00
  9 | normal   | open    | Billing question           | 2 days
 10 | low      | open    | Feature request: dark mode | 1 day 02:00:00
(5 rows)
```

Priority names do not sort meaningfully as text ("high" < "low" < "normal" < "urgent"), so
a `CASE` in `ORDER BY` maps them to 1–4. Subtracting timestamps gives the waiting time as an
interval.

**Q2. First response and SLA breaches**

```pgsql
SELECT id, priority, response_time, target,
       response_time > target AS breached
FROM (
  SELECT id, priority,
         coalesce(first_response_at, timestamptz '2025-09-07 12:00Z') - created_at
           AS response_time,
         CASE priority
           WHEN 'urgent' THEN interval '1 hour'
           WHEN 'high'   THEN interval '4 hours'
           WHEN 'normal' THEN interval '24 hours'
           ELSE interval '48 hours'
         END AS target
  FROM tickets
) AS t
ORDER BY id;
```

```text
 id | priority |  response_time  |  target  | breached
----+----------+-----------------+----------+----------
  1 | urgent   | 00:40:00        | 01:00:00 | f
  2 | high     | 05:30:00        | 04:00:00 | t
  3 | normal   | 21:00:00        | 24:00:00 | f
  4 | urgent   | 01:45:00        | 01:00:00 | t
  5 | low      | 22:00:00        | 48:00:00 | f
  6 | high     | 00:30:00        | 04:00:00 | f
  7 | normal   | 1 day 02:00:00  | 24:00:00 | t
  8 | urgent   | 2 days 04:00:00 | 01:00:00 | t
  9 | normal   | 2 days          | 24:00:00 | t
 10 | low      | 1 day 02:00:00  | 48:00:00 | f
(10 rows)
```

The derived table computes `response_time` and `target` once, and the outer query compares
them, which avoids repeating the long `CASE`. `coalesce(first_response_at, now)` makes
unanswered tickets keep "ticking" until now. Intervals print in their own way: 48 hours shows
as `48:00:00`, while a computed difference shows days (`2 days`). Five of ten tickets broke
the promise.

**Q3. Agent scoreboard**

```pgsql
SELECT a.name,
       count(t.id) FILTER (WHERE t.status IN ('solved', 'closed'))  AS solved,
       count(t.id) FILTER (WHERE t.status IN ('open', 'pending'))   AS open,
       round(extract(epoch FROM avg(t.solved_at - t.created_at)) / 3600, 1)
         AS avg_hours_to_solve
FROM agents AS a
LEFT JOIN tickets AS t ON t.agent_id = a.id
GROUP BY a.id
ORDER BY solved DESC, a.name;
```

```text
 name  | solved | open | avg_hours_to_solve
-------+--------+------+--------------------
 Ana   |      2 |    0 |               12.3
 Chloe |      2 |    2 |               17.1
 Bruno |      1 |    1 |               23.0
(3 rows)
```

Two `FILTER`ed counts give solved and open side by side. `avg(solved_at - created_at)`
averages intervals (open tickets have NULL and are ignored), and `extract(epoch …) / 3600`
converts to hours. The `LEFT JOIN` keeps an agent with no tickets at all.

**Q4. Common tags and billing-plus-refund tickets**

```pgsql
SELECT tag, count(*) AS tickets
FROM ticket_tags
GROUP BY tag
ORDER BY tickets DESC, tag;
SELECT ticket_id FROM ticket_tags WHERE tag = 'billing'
INTERSECT
SELECT ticket_id FROM ticket_tags WHERE tag = 'refund'
ORDER BY ticket_id;
```

```text
   tag   | tickets
---------+---------
 billing |       5
 bug     |       2
 mobile  |       2
 refund  |       2
 feature |       1
 how-to  |       1
 login   |       1
(7 rows)

 ticket_id
-----------
         2
         6
(2 rows)
```

The first query is a plain `GROUP BY`. The second uses `INTERSECT`: tickets tagged billing,
intersected with tickets tagged refund. (Another way: `GROUP BY ticket_id HAVING count(*)
FILTER (WHERE tag IN ('billing', 'refund')) = 2`.)

**Q5. Automatic assignment**

```pgsql
UPDATE tickets
SET agent_id = (
  SELECT a.id
  FROM agents AS a
  LEFT JOIN tickets AS t ON t.agent_id = a.id AND t.status IN ('open', 'pending')
  GROUP BY a.id
  ORDER BY count(t.id), a.id
  LIMIT 1
)
WHERE agent_id IS NULL
  AND priority IN ('urgent', 'high')
  AND status = 'open'
RETURNING id, subject, agent_id;
```

```text
 id |         subject          | agent_id
----+--------------------------+----------
  8 | Crash again after update |        1
(1 row)
```

The scalar subquery ranks agents by their number of open or pending tickets (`LEFT JOIN`
plus `count(t.id)` so an agent with none scores 0) and picks the first, with `a.id` as a
tie-breaker. Ana has no open tickets, so she gets the urgent crash. `RETURNING` shows what
changed. The subquery is evaluated once for the whole statement, so if many tickets matched,
they would all go to the same agent; balancing them one by one needs a loop or a smarter
query (Volume 2).

**Q6. Tagging without duplicate errors**

```pgsql
INSERT INTO ticket_tags (ticket_id, tag)
VALUES (9, 'billing'), (9, 'invoice')
ON CONFLICT (ticket_id, tag) DO NOTHING
RETURNING ticket_id, tag;
```

```text
 ticket_id |   tag
-----------+---------
         9 | invoice
(1 row)
```

Ticket 9 already has "billing". `ON CONFLICT … DO NOTHING` skips it quietly, and `RETURNING`
lists only the row actually inserted. This makes the operation **idempotent**: running it
twice changes nothing the second time, which is exactly what you want when a user
double-clicks.

**Q7. Created vs solved per day**

```pgsql
SELECT d.day::date AS day,
       coalesce(cr.created, 0) AS created,
       coalesce(sv.solved, 0)  AS solved
FROM generate_series(timestamptz '2025-09-01', timestamptz '2025-09-07', interval '1 day')
       AS d (day)
LEFT JOIN (
  SELECT date_trunc('day', created_at) AS day, count(*) AS created
  FROM tickets GROUP BY 1
) AS cr ON cr.day = d.day
LEFT JOIN (
  SELECT date_trunc('day', solved_at) AS day, count(*) AS solved
  FROM tickets WHERE solved_at IS NOT NULL GROUP BY 1
) AS sv ON sv.day = d.day
ORDER BY d.day;
```

```text
    day     | created | solved
------------+---------+--------
 2025-09-01 |       3 |      1
 2025-09-02 |       2 |      3
 2025-09-03 |       2 |      1
 2025-09-04 |       0 |      0
 2025-09-05 |       2 |      0
 2025-09-06 |       1 |      0
 2025-09-07 |       0 |      0
(7 rows)
```

This is the fan-out lesson in action. Joining tickets twice (once for created, once for
solved) and counting would multiply rows. Instead, each derived table aggregates **first**
(one row per day), and the calendar from `generate_series` is joined to two small summaries.
`coalesce` turns missing days into 0.

**Q8. Repeat contacts**

```pgsql
SELECT customer_email,
       count(*) AS tickets,
       string_agg(subject, ' | ' ORDER BY created_at) AS subjects
FROM tickets
GROUP BY customer_email
HAVING count(*) > 1
ORDER BY customer_email;
```

```text
 customer_email  | tickets |                    subjects
-----------------+---------+-------------------------------------------------
 kim@example.com |       2 | Cannot log in | Invoice address wrong
 lee@example.com |       2 | Refund for double charge | Refund still missing
 max@example.com |       2 | App crashes on start | Crash again after update
 sam@example.com |       2 | How to export data | Feature request: dark mode
(4 rows)
```

`HAVING count(*) > 1` keeps repeat customers, and `string_agg(… ORDER BY created_at)` lists
their subjects in time order. Two of these are clearly the same problem coming back (a
refund, a crash): the team should look at root causes, not just tickets.

### Run all solutions

```sql
-- db: empty
CREATE TABLE agents (
  id   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL,
  team text NOT NULL CHECK (team IN ('tier1', 'tier2'))
);

CREATE TABLE tickets (
  id                integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_email    text NOT NULL,
  subject           text NOT NULL,
  priority          text NOT NULL CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  status            text NOT NULL DEFAULT 'open'
                    CHECK (status IN ('open', 'pending', 'solved', 'closed')),
  agent_id          integer REFERENCES agents (id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL,
  first_response_at timestamptz,
  solved_at         timestamptz,
  CHECK (first_response_at >= created_at),
  CHECK (solved_at >= created_at),
  CHECK ((status IN ('solved', 'closed')) = (solved_at IS NOT NULL))
);

CREATE TABLE ticket_tags (
  ticket_id integer NOT NULL REFERENCES tickets (id) ON DELETE CASCADE,
  tag       text NOT NULL,
  PRIMARY KEY (ticket_id, tag)
);

INSERT INTO agents (name, team) VALUES
  ('Ana', 'tier1'), ('Bruno', 'tier1'), ('Chloe', 'tier2');

INSERT INTO tickets (customer_email, subject, priority, status, agent_id,
                     created_at, first_response_at, solved_at) VALUES
  ('kim@example.com', 'Cannot log in',            'urgent', 'solved',  1,
   '2025-09-01 08:00Z', '2025-09-01 08:40Z', '2025-09-01 10:00Z'),
  ('lee@example.com', 'Refund for double charge', 'high',   'solved',  3,
   '2025-09-01 09:30Z', '2025-09-01 15:00Z', '2025-09-02 11:00Z'),
  ('kim@example.com', 'Invoice address wrong',    'normal', 'closed',  2,
   '2025-09-01 13:00Z', '2025-09-02 10:00Z', '2025-09-02 12:00Z'),
  ('max@example.com', 'App crashes on start',     'urgent', 'solved',  3,
   '2025-09-02 07:15Z', '2025-09-02 09:00Z', '2025-09-02 16:00Z'),
  ('sam@example.com', 'How to export data',       'low',    'solved',  1,
   '2025-09-02 11:00Z', '2025-09-03 09:00Z', '2025-09-03 09:30Z'),
  ('lee@example.com', 'Refund still missing',     'high',   'open',    3,
   '2025-09-03 10:00Z', '2025-09-03 10:30Z', NULL),
  ('ivy@example.com', 'Change plan',              'normal', 'pending', 2,
   '2025-09-03 14:00Z', '2025-09-04 16:00Z', NULL),
  ('max@example.com', 'Crash again after update', 'urgent', 'open',    NULL,
   '2025-09-05 08:00Z', NULL, NULL),
  ('joy@example.com', 'Billing question',         'normal', 'open',    NULL,
   '2025-09-05 12:00Z', NULL, NULL),
  ('sam@example.com', 'Feature request: dark mode', 'low',  'open',    3,
   '2025-09-06 10:00Z', NULL, NULL);

INSERT INTO ticket_tags (ticket_id, tag) VALUES
  (1, 'login'), (2, 'billing'), (2, 'refund'), (3, 'billing'), (4, 'bug'), (4, 'mobile'),
  (5, 'how-to'), (6, 'billing'), (6, 'refund'), (7, 'billing'), (8, 'bug'), (8, 'mobile'),
  (9, 'billing'), (10, 'feature');

-- Q1. The open queue
SELECT id, priority, status, subject,
       timestamptz '2025-09-07 12:00Z' - created_at AS waiting
FROM tickets
WHERE status IN ('open', 'pending')
ORDER BY CASE priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2
                       WHEN 'normal' THEN 3 ELSE 4 END,
         created_at;

-- Q2. First response and SLA breaches
SELECT id, priority, response_time, target,
       response_time > target AS breached
FROM (
  SELECT id, priority,
         coalesce(first_response_at, timestamptz '2025-09-07 12:00Z') - created_at
           AS response_time,
         CASE priority
           WHEN 'urgent' THEN interval '1 hour'
           WHEN 'high'   THEN interval '4 hours'
           WHEN 'normal' THEN interval '24 hours'
           ELSE interval '48 hours'
         END AS target
  FROM tickets
) AS t
ORDER BY id;

-- Q3. Agent scoreboard
SELECT a.name,
       count(t.id) FILTER (WHERE t.status IN ('solved', 'closed'))  AS solved,
       count(t.id) FILTER (WHERE t.status IN ('open', 'pending'))   AS open,
       round(extract(epoch FROM avg(t.solved_at - t.created_at)) / 3600, 1)
         AS avg_hours_to_solve
FROM agents AS a
LEFT JOIN tickets AS t ON t.agent_id = a.id
GROUP BY a.id
ORDER BY solved DESC, a.name;

-- Q4. Common tags and billing-plus-refund tickets
SELECT tag, count(*) AS tickets
FROM ticket_tags
GROUP BY tag
ORDER BY tickets DESC, tag;
SELECT ticket_id FROM ticket_tags WHERE tag = 'billing'
INTERSECT
SELECT ticket_id FROM ticket_tags WHERE tag = 'refund'
ORDER BY ticket_id;

-- Q5. Automatic assignment
UPDATE tickets
SET agent_id = (
  SELECT a.id
  FROM agents AS a
  LEFT JOIN tickets AS t ON t.agent_id = a.id AND t.status IN ('open', 'pending')
  GROUP BY a.id
  ORDER BY count(t.id), a.id
  LIMIT 1
)
WHERE agent_id IS NULL
  AND priority IN ('urgent', 'high')
  AND status = 'open'
RETURNING id, subject, agent_id;

-- Q6. Tagging without duplicate errors
INSERT INTO ticket_tags (ticket_id, tag)
VALUES (9, 'billing'), (9, 'invoice')
ON CONFLICT (ticket_id, tag) DO NOTHING
RETURNING ticket_id, tag;

-- Q7. Created vs solved per day
SELECT d.day::date AS day,
       coalesce(cr.created, 0) AS created,
       coalesce(sv.solved, 0)  AS solved
FROM generate_series(timestamptz '2025-09-01', timestamptz '2025-09-07', interval '1 day')
       AS d (day)
LEFT JOIN (
  SELECT date_trunc('day', created_at) AS day, count(*) AS created
  FROM tickets GROUP BY 1
) AS cr ON cr.day = d.day
LEFT JOIN (
  SELECT date_trunc('day', solved_at) AS day, count(*) AS solved
  FROM tickets WHERE solved_at IS NOT NULL GROUP BY 1
) AS sv ON sv.day = d.day
ORDER BY d.day;

-- Q8. Repeat contacts
SELECT customer_email,
       count(*) AS tickets,
       string_agg(subject, ' | ' ORDER BY created_at) AS subjects
FROM tickets
GROUP BY customer_email
HAVING count(*) > 1
ORDER BY customer_email;
```

## Self-Check: Are You Ready for Volume 2?

You are ready to move on when you can do each of these without looking anything up:

- Explain what a table, row, column, primary key and foreign key are, and draw the
  relationships between a few tables.
- Write `CREATE TABLE` with sensible types, `NOT NULL`, `DEFAULT`, identity ids, `UNIQUE`,
  `CHECK` and foreign keys with a deliberate `ON DELETE` action.
- Insert, update and delete rows safely: `RETURNING`, a transaction, a `SELECT` first, and an
  upsert with `ON CONFLICT`.
- Filter and sort with `WHERE`, `IN`, `BETWEEN`, `LIKE`, `ORDER BY` with tie-breakers, and
  `LIMIT`.
- Handle NULL correctly: `IS NULL`, `coalesce`, `NULLIF`, and know why `NOT IN` with NULLs
  fails.
- Summarise data with `GROUP BY`, `HAVING`, `count(DISTINCT …)` and `FILTER`.
- Choose between `INNER`, `LEFT` and `FULL` joins, put conditions in `ON` vs `WHERE`
  correctly, and write an anti-join.
- Spot fan-out in a query and fix it by aggregating before joining.
- Use scalar subqueries, `EXISTS`, derived tables and `UNION ALL` / `EXCEPT`.
- Work with dates (`date_trunc`, intervals, `generate_series`) and format results.
- Read a problem statement and design the tables for it, as in this chapter's projects.

Volume 2 builds on all of this: CTEs and recursion, window functions, views, data modeling
and normalization, JSON, functions, triggers and transactions.

## Practice

:::question Q1. In the library, why store returned_on instead of a status column like 'on_loan'?
**Answer:** "On loan" is fully determined by `returned_on IS NULL`. A separate status column
would store the same fact twice, and the two could disagree after a bug ("status =
returned" but `returned_on` NULL). Store each fact once and derive the rest.
:::

:::question Q2. Why does the timetable need three UNIQUE constraints rather than one?
**Answer:** There are three separate rules: a class, a teacher and a room can each be in
only one lesson per slot. One constraint on `(class_id, teacher_id, room_id, day, period)`
would only stop exact duplicates and would allow a teacher in two rooms at once.
:::

:::question Q3. Why is "active on day d" written as starts_on <= d AND (ends_on IS NULL OR ends_on > d)?
**Answer:** Memberships are half-open periods: they include the start day and exclude the
end day, and `ends_on` NULL means "still running". The brackets are required because `AND`
binds tighter than `OR`. Half-open periods let one membership end on the same day the next
begins without overlapping.
:::

:::question Q4. Why do the projects use date '2025-06-30' instead of current_date?
**Answer:** So the results are the same every time the examples run. In application code you
would pass "today" as a parameter (or use `current_date`), which also makes queries easy to
test with any date.
:::

:::question Q5. In the helpdesk daily chart, why aggregate in derived tables before joining?
**Answer:** Joining the calendar to tickets twice (created and solved) would pair every
created ticket with every solved ticket on the same day, inflating both counts (fan-out).
Aggregating each to one row per day first means the joins cannot multiply anything.
:::

:::question Q6. In the shop's Q7, avg(r.rating) is correct despite fan-out but a sum would not be. Why?
**Answer:** Fan-out repeats every review of a product the same number of times (once per
order line). Repeating every value equally does not change the average, but it multiplies a
sum. Counts were fixed with `count(DISTINCT …)`.
:::

:::question Q7. Why does the helpdesk use ON DELETE SET NULL for tickets.agent_id?
**Answer:** If an agent leaves and is deleted, their tickets should not be deleted (CASCADE)
and the delete should not be blocked (NO ACTION). Setting `agent_id` to NULL returns the
tickets to the unassigned queue, which matches the business meaning.
:::

:::exercise Best seller in each category
The merchandising team wants, for every category that has sold something, its best-selling
product by units (non-cancelled orders) and the units sold. Use only what you learned in this
volume (no window functions).

**Solution**

```sql
SELECT c.name AS category, p.name AS best_seller, u.units
FROM (
  SELECT oi.product_id, sum(oi.quantity) AS units
  FROM order_items AS oi
  JOIN orders AS o ON o.id = oi.order_id
  WHERE o.status <> 'cancelled'
  GROUP BY oi.product_id
) AS u
JOIN products AS p   ON p.id = u.product_id
JOIN categories AS c ON c.id = p.category_id
WHERE u.units = (
  SELECT max(u2.units)
  FROM (
    SELECT oi.product_id, sum(oi.quantity) AS units
    FROM order_items AS oi
    JOIN orders AS o ON o.id = oi.order_id
    WHERE o.status <> 'cancelled'
    GROUP BY oi.product_id
  ) AS u2
  JOIN products AS p2 ON p2.id = u2.product_id
  WHERE p2.category_id = p.category_id
)
ORDER BY c.name, p.name;
```

```text
    category    |        best_seller        | units
----------------+---------------------------+-------
 Accessories    | USB-C Cable               |    10
 Audio          | Bluetooth Speaker         |     4
 Fiction        | Stars Over Lisbon         |     4
 Home & Kitchen | Cast Iron Pan             |     3
 Laptops        | Laptop Air 13             |     3
 Phones         | Phone X                   |     4
 Programming    | Learning SQL Step by Step |     4
(7 rows)
```

The derived table `u` gives units per product. The correlated subquery finds the highest
unit count in the same category, and the outer query keeps products that reach it. If two
products tied for first place in a category, both would appear, because both reach the
maximum. Volume 2 shows the same report in a few lines with `WITH` and `rank() OVER
(PARTITION BY …)`.
:::

:::exercise Printable invoice for an order
Customer service wants a printable invoice for order 6: one line per product with quantity,
unit price and line total formatted with two decimals, followed by a final "TOTAL" line.
Lines should be sorted by product name, with the total last.

**Solution**

```sql
SELECT item, qty, unit_price, line_total
FROM (
  SELECT 1 AS sort_group, p.name AS item, oi.quantity::text AS qty,
         to_char(oi.unit_price, 'FM99,990.00') AS unit_price,
         to_char(oi.quantity * oi.unit_price, 'FM99,990.00') AS line_total
  FROM order_items AS oi
  JOIN products AS p ON p.id = oi.product_id
  WHERE oi.order_id = 6
  UNION ALL
  SELECT 2, 'TOTAL', '', '',
         to_char(sum(quantity * unit_price), 'FM99,990.00')
  FROM order_items
  WHERE order_id = 6
) AS invoice
ORDER BY sort_group, item;
```

```text
        item         | qty | unit_price | line_total
---------------------+-----+------------+------------
 Laptop Air 13       | 1   | 999.00     | 999.00
 Mechanical Keyboard | 1   | 89.00      | 89.00
 Wireless Mouse      | 1   | 24.50      | 24.50
 TOTAL               |     |            | 1,112.50
(4 rows)
```

`UNION ALL` stacks the item lines and the total line. Both halves must have the same column
types, so quantity is cast to text and the total line uses empty strings. The extra
`sort_group` column (1 for items, 2 for the total) keeps the total at the bottom, and the
outer query hides it.
:::

:::exercise A coupon system with rules in the database
Marketing wants coupons. Each coupon has a unique code (always stored in capitals), a
discount between 1 and 90 percent, a start date and an optional end date after the start.
A customer can redeem a given coupon only once. Build the tables, create two coupons, record
three redemption attempts (one of them a repeat, which must be ignored quietly), and report
each coupon's number of redemptions, including coupons never used.

**Solution**

```sql
-- db: empty
CREATE TABLE coupons (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code        text NOT NULL UNIQUE CHECK (code = upper(code) AND length(code) >= 4),
  percent_off integer NOT NULL CHECK (percent_off BETWEEN 1 AND 90),
  valid_from  date NOT NULL,
  valid_until date,
  CHECK (valid_until IS NULL OR valid_until > valid_from)
);

CREATE TABLE redemptions (
  coupon_id   integer NOT NULL REFERENCES coupons (id),
  customer_id integer NOT NULL,
  redeemed_on date NOT NULL,
  PRIMARY KEY (coupon_id, customer_id)
);

INSERT INTO coupons (code, percent_off, valid_from, valid_until) VALUES
  ('WELCOME10', 10, '2025-01-01', NULL),
  ('SUMMER25',  25, '2025-06-01', '2025-09-01');

INSERT INTO redemptions (coupon_id, customer_id, redeemed_on) VALUES
  (1, 7, '2025-03-02'), (1, 8, '2025-03-05'), (1, 7, '2025-04-01')
ON CONFLICT (coupon_id, customer_id) DO NOTHING;

SELECT c.code, c.percent_off, count(r.customer_id) AS redemptions
FROM coupons AS c
LEFT JOIN redemptions AS r ON r.coupon_id = c.id
GROUP BY c.id
ORDER BY c.code;
```

```text
INSERT 0 2

   code    | percent_off | redemptions
-----------+-------------+-------------
 SUMMER25  |          25 |           0
 WELCOME10 |          10 |           2
(2 rows)
```

The `CHECK (code = upper(code))` keeps every code in capitals, so `UNIQUE` cannot be
bypassed with "welcome10". The composite primary key `(coupon_id, customer_id)` enforces "once
per customer", and `ON CONFLICT DO NOTHING` turns the repeat into a quiet no-op: `INSERT 0 2`
shows that only two of the three rows were written. The `LEFT JOIN` keeps SUMMER25 with 0
redemptions.
:::

:::remember
- Start every problem by asking "what does one row mean?" for each table, then add keys and
  constraints that encode the business rules.
- Store each fact once (`returned_on`, not a status that could disagree); derive the rest in
  queries.
- Multi-column `UNIQUE` constraints and `CHECK`s turn rules like "no double booking" into
  guarantees, with named, explainable errors.
- Half-open date ranges with nullable ends (`starts_on <= d AND (ends_on IS NULL OR ends_on >
  d)`) model memberships, prices and contracts cleanly.
- Conditions on the optional side of a `LEFT JOIN` belong in `ON`; count a right-side column
  to get zeros.
- When two "many" tables meet, aggregate first, then join; use `count(DISTINCT …)` only for
  counts.
- `generate_series` builds calendars and slots that do not exist as rows; `EXCEPT` finds what
  is missing.
- Use `RETURNING` and `ON CONFLICT` to make data changes informative and idempotent.
:::
