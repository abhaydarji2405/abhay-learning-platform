-- Learning Lab sample database: "shop"
-- Every runnable ```sql example starts from a fresh copy of this data
-- (unless the block's first lines contain `-- db: empty`).
SET TimeZone = 'UTC';

CREATE TABLE customers (
  id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name      text NOT NULL,
  email     text NOT NULL UNIQUE,
  city      text,
  country   text NOT NULL,
  joined_on date NOT NULL
);

CREATE TABLE categories (
  id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name      text NOT NULL UNIQUE,
  parent_id integer REFERENCES categories (id)
);

CREATE TABLE products (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        text NOT NULL,
  category_id integer REFERENCES categories (id),
  price       numeric(10, 2) NOT NULL CHECK (price >= 0),
  stock       integer NOT NULL DEFAULT 0 CHECK (stock >= 0),
  added_on    date NOT NULL
);

CREATE TABLE orders (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id integer NOT NULL REFERENCES customers (id),
  status      text NOT NULL
              CHECK (status IN ('pending', 'paid', 'shipped', 'delivered', 'cancelled')),
  ordered_at  timestamptz NOT NULL,
  shipped_at  timestamptz
);

CREATE TABLE order_items (
  order_id   integer NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  product_id integer NOT NULL REFERENCES products (id),
  quantity   integer NOT NULL CHECK (quantity > 0),
  unit_price numeric(10, 2) NOT NULL,
  PRIMARY KEY (order_id, product_id)
);

CREATE TABLE reviews (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id  integer NOT NULL REFERENCES products (id),
  customer_id integer NOT NULL REFERENCES customers (id),
  rating      smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment     text,
  created_at  timestamptz NOT NULL
);

CREATE TABLE employees (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name       text NOT NULL,
  title      text NOT NULL,
  department text NOT NULL,
  manager_id integer REFERENCES employees (id),
  salary     numeric(10, 2) NOT NULL,
  hired_on   date NOT NULL
);

INSERT INTO customers (name, email, city, country, joined_on) VALUES
  ('Asha Patel',    'asha@example.com',   'Mumbai',    'India',    '2024-01-15'),
  ('Ben Carter',    'ben@example.com',    'London',    'UK',       '2024-02-03'),
  ('Chen Wei',      'chen@example.com',   'Shanghai',  'China',    '2024-02-20'),
  ('Diana Lopez',   'diana@example.com',  'Madrid',    'Spain',    '2024-03-11'),
  ('Ethan Brown',   'ethan@example.com',  'New York',  'USA',      '2024-04-02'),
  ('Fatima Khan',   'fatima@example.com', NULL,        'India',    '2024-05-19'),
  ('George Miller', 'george@example.com', 'Austin',    'USA',      '2024-06-07'),
  ('Hana Sato',     'hana@example.com',   'Tokyo',     'Japan',    '2024-07-23'),
  ('Ivan Petrov',   'ivan@example.com',   NULL,        'Bulgaria', '2024-09-30'),
  ('Julia Rossi',   'julia@example.com',  'Rome',      'Italy',    '2024-11-12'),
  ('Kiran Rao',     'kiran@example.com',  'Bengaluru', 'India',    '2025-01-08'),
  ('Liam O''Brien', 'liam@example.com',   'Dublin',    'Ireland',  '2025-02-14');

INSERT INTO categories (name, parent_id) VALUES
  ('Electronics',    NULL),  -- 1
  ('Books',          NULL),  -- 2
  ('Home & Kitchen', NULL),  -- 3
  ('Laptops',        1),     -- 4
  ('Phones',         1),     -- 5
  ('Accessories',    1),     -- 6
  ('Programming',    2),     -- 7
  ('Fiction',        2),     -- 8
  ('Audio',          6);     -- 9

INSERT INTO products (name, category_id, price, stock, added_on) VALUES
  ('Laptop Pro 14',               4, 1499.00,  12, '2024-01-10'),  -- 1
  ('Laptop Air 13',               4,  999.00,  25, '2024-01-10'),  -- 2
  ('Phone X',                     5,  799.00,  40, '2024-01-20'),  -- 3
  ('Phone Lite',                  5,  399.00,   0, '2024-02-01'),  -- 4
  ('USB-C Cable',                 6,   12.99, 300, '2024-01-05'),  -- 5
  ('Wireless Mouse',              6,   24.50, 150, '2024-01-05'),  -- 6
  ('Mechanical Keyboard',         6,   89.00,  60, '2024-03-15'),  -- 7
  ('Noise-Cancelling Headphones', 9,  249.00,  30, '2024-04-01'),  -- 8
  ('Bluetooth Speaker',           9,   59.99,  80, '2024-04-01'),  -- 9
  ('Learning SQL Step by Step',   7,   39.99, 100, '2024-02-12'),  -- 10
  ('The Database Handbook',       7,   54.00,  45, '2024-02-12'),  -- 11
  ('JavaScript in Depth',         7,   44.50,  70, '2024-03-01'),  -- 12
  ('The Silent Harbor',           8,   18.99, 120, '2024-03-20'),  -- 13
  ('Stars Over Lisbon',           8,   15.50,  90, '2024-05-05'),  -- 14
  ('Chef''s Knife',               3,   79.00,  35, '2024-06-01'),  -- 15
  ('Coffee Grinder',              3,  129.00,  20, '2024-06-01'),  -- 16
  ('Cast Iron Pan',               3,   45.00,  50, '2024-06-15'),  -- 17
  ('Desk Lamp',                   3,   34.99,   0, '2024-08-01'),  -- 18
  ('Webcam HD',                   6,   69.00,  15, '2025-01-20'),  -- 19
  ('Smart Watch',              NULL,  199.00,  10, '2025-03-01');  -- 20

INSERT INTO orders (customer_id, status, ordered_at, shipped_at) VALUES
  (1,  'delivered', '2025-01-05 10:15+00', '2025-01-07 09:00+00'),  -- 1
  (2,  'delivered', '2025-01-12 14:30+00', '2025-01-14 11:00+00'),  -- 2
  (3,  'delivered', '2025-01-20 09:00+00', '2025-01-22 16:30+00'),  -- 3
  (1,  'delivered', '2025-02-02 18:45+00', '2025-02-04 10:20+00'),  -- 4
  (4,  'cancelled', '2025-02-10 11:20+00', NULL),                   -- 5
  (5,  'delivered', '2025-02-14 20:05+00', '2025-02-16 08:45+00'),  -- 6
  (6,  'delivered', '2025-03-01 08:30+00', '2025-03-03 12:10+00'),  -- 7
  (7,  'delivered', '2025-03-09 16:10+00', '2025-03-11 09:30+00'),  -- 8
  (2,  'delivered', '2025-03-18 12:00+00', '2025-03-20 14:00+00'),  -- 9
  (8,  'delivered', '2025-04-02 07:45+00', '2025-04-04 10:00+00'),  -- 10
  (3,  'delivered', '2025-04-15 13:25+00', '2025-04-17 09:15+00'),  -- 11
  (1,  'shipped',   '2025-05-03 10:00+00', '2025-05-05 15:40+00'),  -- 12
  (11, 'delivered', '2025-05-10 19:30+00', '2025-05-12 10:05+00'),  -- 13
  (5,  'delivered', '2025-05-21 09:15+00', '2025-05-23 13:30+00'),  -- 14
  (12, 'delivered', '2025-06-01 15:40+00', '2025-06-03 09:50+00'),  -- 15
  (4,  'delivered', '2025-06-12 10:05+00', '2025-06-14 11:25+00'),  -- 16
  (7,  'cancelled', '2025-06-20 21:50+00', NULL),                   -- 17
  (8,  'delivered', '2025-07-04 11:11+00', '2025-07-06 10:00+00'),  -- 18
  (2,  'delivered', '2025-07-15 17:20+00', '2025-07-17 09:40+00'),  -- 19
  (6,  'shipped',   '2025-08-02 09:40+00', '2025-08-04 16:00+00'),  -- 20
  (11, 'delivered', '2025-08-19 14:00+00', '2025-08-21 11:30+00'),  -- 21
  (3,  'shipped',   '2025-09-05 12:30+00', '2025-09-07 08:20+00'),  -- 22
  (5,  'paid',      '2025-09-28 18:00+00', NULL),                   -- 23
  (1,  'paid',      '2025-10-10 08:20+00', NULL),                   -- 24
  (12, 'pending',   '2025-10-22 22:15+00', NULL),                   -- 25
  (4,  'pending',   '2025-11-03 10:45+00', NULL),                   -- 26
  (7,  'paid',      '2025-11-15 13:05+00', NULL),                   -- 27
  (8,  'pending',   '2025-11-28 16:30+00', NULL);                   -- 28

INSERT INTO order_items (order_id, product_id, quantity, unit_price) VALUES
  (1,  1, 1, 1499.00), (1,  5, 2,   12.99),
  (2, 10, 1,   39.99), (2, 12, 1,   44.50),
  (3,  3, 1,  799.00), (3,  8, 1,  249.00),
  (4, 13, 2,   18.99),
  (5, 16, 1,  129.00),
  (6,  2, 1,  999.00), (6,  6, 1,   24.50), (6,  7, 1,   89.00),
  (7, 15, 1,   79.00), (7, 17, 2,   45.00),
  (8,  3, 2,  799.00),
  (9,  9, 1,   59.99), (9,  5, 3,   12.99),
  (10, 11, 1,  54.00), (10, 10, 1,  39.99),
  (11,  7, 1,  85.00),
  (12,  8, 1, 249.00),
  (13,  2, 1, 949.00), (13,  5, 1,  12.99),
  (14, 14, 1,  15.50), (14, 13, 1,  18.99),
  (15, 12, 2,  44.50),
  (16,  6, 2,  24.50), (16,  9, 1,  59.99),
  (17,  1, 1, 1499.00),
  (18,  3, 1, 779.00),
  (19, 16, 1, 129.00), (19, 15, 1,  79.00),
  (20, 10, 2,  39.99),
  (21,  1, 1, 1449.00), (21,  7, 1,  89.00),
  (22, 17, 1,  45.00),
  (23, 11, 2,  54.00),
  (24,  9, 2,  59.99),
  (25, 14, 3,  15.50),
  (26,  8, 1, 239.00),
  (27,  2, 1, 999.00),
  (28,  5, 4,  12.99), (28,  6, 1,  24.50);

INSERT INTO reviews (product_id, customer_id, rating, comment, created_at) VALUES
  (1,  1,  5, 'Fast and light.',                     '2025-01-20 09:00+00'),
  (5,  1,  4, NULL,                                  '2025-01-21 10:30+00'),
  (10, 2,  5, 'Clear explanations for beginners.',   '2025-01-25 18:20+00'),
  (3,  3,  4, 'Great screen, average battery.',      '2025-02-01 08:10+00'),
  (8,  3,  5, 'The noise cancelling is excellent.',  '2025-02-03 21:45+00'),
  (13, 1,  3, 'Slow start, good ending.',            '2025-02-20 19:00+00'),
  (2,  5,  5, 'Perfect for travel.',                 '2025-03-01 12:00+00'),
  (7,  5,  4, 'Clicky and solid.',                   '2025-03-02 12:05+00'),
  (17, 6,  5, NULL,                                  '2025-03-15 07:30+00'),
  (3,  7,  2, 'Screen cracked in a week.',           '2025-03-25 16:40+00'),
  (11, 8,  5, 'My new favourite reference.',         '2025-04-20 20:15+00'),
  (7,  3,  3, 'Too loud for the office.',            '2025-04-30 11:00+00'),
  (2,  11, 4, 'Good value on sale.',                 '2025-05-20 13:35+00'),
  (12, 12, 4, 'Dense but useful.',                   '2025-06-15 17:50+00'),
  (9,  4,  3, NULL,                                  '2025-06-25 09:25+00'),
  (10, 6,  4, 'Good exercises.',                     '2025-08-15 14:10+00'),
  (16, 2,  5, 'Fresh coffee every morning.',         '2025-07-25 08:05+00'),
  (1,  11, 4, 'Pricey but worth it.',                '2025-08-30 22:00+00');

INSERT INTO employees (name, title, department, manager_id, salary, hired_on) VALUES
  ('Maya Singh',    'CEO',                  'Management',  NULL, 250000, '2018-03-01'),  -- 1
  ('Omar Haddad',   'CTO',                  'Engineering', 1,    210000, '2018-06-15'),  -- 2
  ('Priya Nair',    'Head of Sales',        'Sales',       1,    160000, '2019-01-10'),  -- 3
  ('Lucas Martin',  'Engineering Manager',  'Engineering', 2,    150000, '2019-08-01'),  -- 4
  ('Sofia Rossi',   'Senior Engineer',      'Engineering', 4,    135000, '2020-02-17'),  -- 5
  ('Tom Becker',    'Engineer',             'Engineering', 4,    110000, '2021-05-03'),  -- 6
  ('Aiko Tanaka',   'Engineer',             'Engineering', 4,    110000, '2022-09-12'),  -- 7
  ('Noah Kim',      'Data Engineer',        'Engineering', 2,    125000, '2021-11-29'),  -- 8
  ('Grace Lee',     'Sales Lead',           'Sales',       3,     95000, '2020-04-06'),  -- 9
  ('Ravi Kumar',    'Sales Rep',            'Sales',       9,     70000, '2023-01-16'),  -- 10
  ('Emma Wilson',   'Sales Rep',            'Sales',       9,     72000, '2023-07-03'),  -- 11
  ('Daniel Park',   'Support Specialist',   'Support',     1,     65000, '2024-02-19');  -- 12

ANALYZE;
