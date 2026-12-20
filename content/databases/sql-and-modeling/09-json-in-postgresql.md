# JSON and Semi-Structured Data

:::goals
- Explain the difference between `json` and `jsonb` and choose the right one
- Read values out of JSON with `->`, `->>`, `#>`, subscripts and SQL/JSON path expressions
- Test JSON documents with containment (`@>`) and key-existence (`?`, `?|`, `?&`) operators
- Change JSON in place with `jsonb_set`, `||` and the delete operators
- Build API-ready JSON straight from rows with `jsonb_build_object` and `jsonb_agg`
- Turn JSON back into rows with `jsonb_array_elements`, `jsonb_to_recordset` and `JSON_TABLE`
- Decide when a `jsonb` column is the right tool and when proper columns are better
- Know which indexes make JSON queries fast (a preview of GIN)
:::

You already speak JSON every day as a JavaScript developer: API responses, config files,
`localStorage`. PostgreSQL speaks it too, and very well. A single column can hold a whole JSON
document, and SQL can reach inside it, filter on it, index it and build it. This chapter shows
how, and, just as important, when *not* to.

## Why JSON in a relational database?

:::eli10 A form with a "notes" pocket
A school form has fixed boxes: name, class, date of birth. Every student fills in the same
boxes. But some students also bring a doctor's note, a list of allergies or a permission slip.
So the form has a pocket at the back where you can put any extra papers. Columns are the boxes.
A JSON column is the pocket.
:::

Tables are great when every row has the same shape. Real data sometimes does not:

- **Product specifications** differ per category: laptops have RAM, headphones have battery life.
- **Event payloads** from webhooks or analytics come in many shapes.
- **User preferences and feature settings** change every sprint.
- **Data from external APIs** you want to keep exactly as received.

Before PostgreSQL had JSON, people used EAV tables (Chapter 8 showed why they hurt) or stored
text blobs nobody could query. Now you can keep the stable, important fields as columns and put
the variable part in a `jsonb` column, in the same row, under the same transaction.

## json vs jsonb

:::eli10 A photo of a page vs a sorted card index
`json` is like taking a photo of a page: it keeps every space and every word in the exact order
you wrote it, but to find something you must read the whole page again. `jsonb` is like copying
the page into a neat card index: spaces are gone and duplicate lines are merged, but finding
things is fast.
:::

PostgreSQL has two JSON types:

| | `json` | `jsonb` |
|---|---|---|
| Stored as | The original text | A parsed binary format |
| Whitespace and key order | Kept | Not kept (keys sorted by length, then bytes) |
| Duplicate keys | Kept | Last one wins |
| Writing | Slightly faster (only validated) | Slightly slower (parsed) |
| Reading and querying | Re-parsed every time | Fast |
| Operators `@>`, `?`, indexing | No | Yes (GIN indexes) |

```sql
SELECT '{"b": 1,   "a": 2, "a": 3}'::json  AS as_json,
       '{"b": 1,   "a": 2, "a": 3}'::jsonb AS as_jsonb;
```

```text
          as_json           |     as_jsonb
----------------------------+------------------
 {"b": 1,   "a": 2, "a": 3} | {"a": 3, "b": 1}
(1 row)
```

The `json` value is exactly what you typed. The `jsonb` value dropped the extra spaces, kept only
the last `"a"`, and reordered the keys.

:::tip Use jsonb
Pick `jsonb` by default. Choose `json` only if you must preserve the exact text (for example, to
verify a webhook signature over the raw body), and even then many teams store the raw body as
`text` and a parsed copy as `jsonb`.
:::

### JSON types and SQL types

JSON has its own little type system: object, array, string, number, boolean and `null`.
`jsonb_typeof` tells you which one a value is. Note that JSON `null` is a real value, not the
same thing as SQL `NULL`:

```sql
SELECT jsonb_typeof('{"a": 1}')  AS obj,
       jsonb_typeof('[1, 2]')    AS arr,
       jsonb_typeof('"hi"')      AS str,
       jsonb_typeof('4.5')       AS num,
       jsonb_typeof('null')      AS json_null,
       'null'::jsonb IS NULL     AS is_sql_null;
```

```text
  obj   |  arr  |  str   |  num   | json_null | is_sql_null
--------+-------+--------+--------+-----------+-------------
 object | array | string | number | null      | f
(1 row)
```

## The sample data for this chapter

Most examples use a small `specs` table that adds a `jsonb` column of product specifications to
the sample shop database. Every runnable block creates it again (blocks never share state):

```sql
CREATE TABLE specs (product_id int PRIMARY KEY REFERENCES products, data jsonb NOT NULL);
INSERT INTO specs VALUES
 (1, '{"brand":"Nimbus","ram_gb":16,"ports":["usb-c","hdmi"],"screen":{"inches":14}}'),
 (2, '{"brand":"Nimbus","ram_gb":8,"ports":["usb-c"],"screen":{"inches":13}}'),
 (3, '{"brand":"Orbit","storage_gb":256,"colors":["black","blue"],"has_5g":true}'),
 (8, '{"brand":"Sonora","wireless":true,"battery_h":30}');

SELECT product_id, data FROM specs ORDER BY product_id;
```

```text
 product_id |                                          data
------------+-----------------------------------------------------------------------------------------
          1 | {"brand": "Nimbus", "ports": ["usb-c", "hdmi"], "ram_gb": 16, "screen": {"inches": 14}}
          2 | {"brand": "Nimbus", "ports": ["usb-c"], "ram_gb": 8, "screen": {"inches": 13}}
          3 | {"brand": "Orbit", "colors": ["black", "blue"], "has_5g": true, "storage_gb": 256}
          8 | {"brand": "Sonora", "wireless": true, "battery_h": 30}
(4 rows)
```

## Reading values: -> and ->>

:::eli10 Two ways to open a box
`->` takes a smaller box out of the big box, still wrapped, so you can keep opening boxes inside
it. `->>` unwraps it and hands you the thing itself as plain text.
:::

| Operator | Meaning | Returns |
|---|---|---|
| `->'key'` / `->2` | Get an object field / array element (0-based) | `jsonb` |
| `->>'key'` / `->>2` | Same, as text | `text` |
| `#>'{a,b}'` | Get the value at a path | `jsonb` |
| `#>>'{a,b}'` | Same, as text | `text` |
| `['key']` | Subscript (PostgreSQL 14+), like `->` | `jsonb` |

```sql
CREATE TABLE specs (product_id int PRIMARY KEY REFERENCES products, data jsonb NOT NULL);
INSERT INTO specs VALUES
 (1, '{"brand":"Nimbus","ram_gb":16,"ports":["usb-c","hdmi"],"screen":{"inches":14}}'),
 (2, '{"brand":"Nimbus","ram_gb":8,"ports":["usb-c"],"screen":{"inches":13}}'),
 (3, '{"brand":"Orbit","storage_gb":256,"colors":["black","blue"],"has_5g":true}'),
 (8, '{"brand":"Sonora","wireless":true,"battery_h":30}');

SELECT product_id,
       data -> 'brand'               AS brand_json,
       data ->> 'brand'              AS brand_text,
       data -> 'ports' ->> 0         AS first_port,
       data #>> '{screen,inches}'    AS inches,
       data['screen']['inches']      AS inches_sub
FROM specs ORDER BY product_id;
```

```text
 product_id | brand_json | brand_text | first_port | inches | inches_sub
------------+------------+------------+------------+--------+------------
          1 | "Nimbus"   | Nimbus     | usb-c      | 14     | 14
          2 | "Nimbus"   | Nimbus     | usb-c      | 13     | 13
          3 | "Orbit"    | Orbit      |            |        |
          8 | "Sonora"   | Sonora     |            |        |
(4 rows)
```

Notice the quotes: `brand_json` is the JSON string `"Nimbus"`; `brand_text` is the SQL text
`Nimbus`. A missing key returns SQL `NULL`, not an error, so `data ->> 'ram_gb'` is simply `NULL`
for the phone and the headphones.

### Comparing and casting

`->>` always returns text. To compare numbers, cast:

```sql
CREATE TABLE specs (product_id int PRIMARY KEY REFERENCES products, data jsonb NOT NULL);
INSERT INTO specs VALUES
 (1, '{"brand":"Nimbus","ram_gb":16,"ports":["usb-c","hdmi"],"screen":{"inches":14}}'),
 (2, '{"brand":"Nimbus","ram_gb":8,"ports":["usb-c"],"screen":{"inches":13}}'),
 (3, '{"brand":"Orbit","storage_gb":256,"colors":["black","blue"],"has_5g":true}'),
 (8, '{"brand":"Sonora","wireless":true,"battery_h":30}');

SELECT product_id, data ->> 'ram_gb' AS ram
FROM specs
WHERE data ->> 'ram_gb' > '9';          -- text comparison: '16' < '9' alphabetically!

SELECT product_id, (data ->> 'ram_gb')::int AS ram
FROM specs
WHERE (data ->> 'ram_gb')::int > 9;      -- numeric comparison: correct
```

```text
 product_id | ram
------------+-----
(0 rows)

 product_id | ram
------------+-----
          1 |  16
(1 row)
```

:::warning Text comparison is a silent bug
`'16' > '9'` is false for text, because `'1'` sorts before `'9'`. The first query returned no
rows and raised no error. Always cast with `(data ->> 'key')::int` (or `::numeric`, `::boolean`,
`::date`) before comparing. If some rows hold a value that cannot be cast, the cast fails for the
whole query, which is one reason to validate JSON on the way in (shown later).
:::

## Asking questions: containment and existence

:::eli10 "Does your backpack contain…?"
Instead of unpacking someone's backpack item by item, you ask "does it contain a red pencil and
a ruler?" and get a yes or no. That is what `@>` does with JSON.
:::

| Operator | Question | Example |
|---|---|---|
| `a @> b` | Does `a` contain `b`? | `data @> '{"brand":"Nimbus"}'` |
| `a <@ b` | Is `a` contained in `b`? | `'{"x":1}' <@ data` |
| `a ? 'k'` | Does key (or array string) `k` exist at the top level? | `data ? 'ram_gb'` |
| `a ?| array[...]` | Does **any** of these keys exist? | `data ?| array['ram_gb','battery_h']` |
| `a ?& array[...]` | Do **all** of these keys exist? | `data ?& array['brand','ports']` |

```sql
CREATE TABLE specs (product_id int PRIMARY KEY REFERENCES products, data jsonb NOT NULL);
INSERT INTO specs VALUES
 (1, '{"brand":"Nimbus","ram_gb":16,"ports":["usb-c","hdmi"],"screen":{"inches":14}}'),
 (2, '{"brand":"Nimbus","ram_gb":8,"ports":["usb-c"],"screen":{"inches":13}}'),
 (3, '{"brand":"Orbit","storage_gb":256,"colors":["black","blue"],"has_5g":true}'),
 (8, '{"brand":"Sonora","wireless":true,"battery_h":30}');

SELECT product_id,
       data @> '{"brand": "Nimbus"}'            AS is_nimbus,
       data @> '{"ports": ["hdmi"]}'            AS has_hdmi,
       data @> '{"screen": {"inches": 14}}'     AS is_14_inch,
       data ? 'ram_gb'                          AS has_ram,
       data ?| array['battery_h', 'has_5g']     AS mobile_ish,
       data ?& array['brand', 'ports']          AS brand_and_ports
FROM specs ORDER BY product_id;
```

```text
 product_id | is_nimbus | has_hdmi | is_14_inch | has_ram | mobile_ish | brand_and_ports
------------+-----------+----------+------------+---------+------------+-----------------
          1 | t         | t        | t          | t       | f          | t
          2 | t         | f        | f          | t       | f          | t
          3 | f         | f        | f          | f       | t          | f
          8 | f         | f        | f          | f       | t          | f
(4 rows)
```

Containment works on nested structures: `{"ports": ["hdmi"]}` matches any document whose
`ports` array includes `"hdmi"`, wherever it sits in the array. These operators are the ones a
**GIN index** can speed up, so prefer `data @> '{"brand":"Nimbus"}'` over
`data ->> 'brand' = 'Nimbus'` when you plan to index the whole column.

## SQL/JSON path: a query language inside JSON

:::eli10 Directions to treasure
A treasure map says "start at the big tree, go to the second rock, then look under every stone
heavier than 5 kg". A JSON path is directions like that: where to go inside the document and
which items to keep.
:::

PostgreSQL implements the SQL-standard **JSON path** language. A path starts at `$` (the whole
document), walks with `.key` and `[index]`, uses `[*]` for "every element", and filters with
`? (@ > 10)` where `@` is the current item.

```sql
SELECT jsonb_path_query(doc, '$.items[*].sku')                        AS every_sku,
       jsonb_path_query_array(doc, '$.items[*] ? (@.qty >= 2).sku')    AS bulk_skus,
       jsonb_path_exists(doc, '$.items[*] ? (@.price > 100)')          AS any_expensive,
       jsonb_path_query_first(doc, '$.items.size()')                   AS item_count
FROM (VALUES ('{"order": 7, "items": [
        {"sku": "LP14", "qty": 1, "price": 1499},
        {"sku": "USBC", "qty": 3, "price": 12.99},
        {"sku": "MOUSE", "qty": 2, "price": 24.5}]}'::jsonb)) AS t(doc);
```

```text
 every_sku |     bulk_skus     | any_expensive | item_count
-----------+-------------------+---------------+------------
 "LP14"    | ["USBC", "MOUSE"] | t             | 3
 "USBC"    | ["USBC", "MOUSE"] | t             | 3
 "MOUSE"   | ["USBC", "MOUSE"] | t             | 3
(3 rows)
```

`jsonb_path_query` is a set-returning function: one output row per match. The operators `@?`
("does the path match anything?") and `@@` ("is this path predicate true?") are the WHERE-clause
versions, and GIN indexes support them too:

```sql
CREATE TABLE specs (product_id int PRIMARY KEY REFERENCES products, data jsonb NOT NULL);
INSERT INTO specs VALUES
 (1, '{"brand":"Nimbus","ram_gb":16,"ports":["usb-c","hdmi"],"screen":{"inches":14}}'),
 (2, '{"brand":"Nimbus","ram_gb":8,"ports":["usb-c"],"screen":{"inches":13}}'),
 (3, '{"brand":"Orbit","storage_gb":256,"colors":["black","blue"],"has_5g":true}'),
 (8, '{"brand":"Sonora","wireless":true,"battery_h":30}');

SELECT product_id FROM specs WHERE data @? '$.ports[*] ? (@ == "hdmi")';
SELECT product_id FROM specs WHERE data @@ '$.ram_gb >= 8' ORDER BY product_id;
```

```text
 product_id
------------
          1
(1 row)

 product_id
------------
          1
          2
(2 rows)
```

:::concept lax and strict mode, and the SQL/JSON functions
Paths run in **lax** mode by default: a missing key quietly yields nothing, and arrays are
unwrapped automatically. Prefix the path with `strict` (`'strict $.ram_gb'`) to raise errors for
missing keys instead, which is useful when validating data.

PostgreSQL 16 and 17 added the SQL-standard JSON functions, which read nicely and are portable to
other databases: `JSON_VALUE(doc, '$.a.b' RETURNING int)` returns a scalar,
`JSON_QUERY(doc, '$.items')` returns JSON, `JSON_EXISTS(doc, '$.a')` returns a boolean (all
PostgreSQL 17+), and `doc IS JSON OBJECT` tests whether text is valid JSON of a given kind
(PostgreSQL 16+).
:::

```sql
SELECT JSON_VALUE(doc, '$.customer.city')                      AS city,
       JSON_VALUE(doc, '$.total' RETURNING numeric)            AS total,
       JSON_EXISTS(doc, '$.coupon')                            AS has_coupon,
       '{"broken": tru}' IS JSON                               AS valid_text
FROM (VALUES ('{"customer": {"city": "Tokyo"}, "total": 59.99}'::jsonb)) AS t(doc);
```

```text
 city  | total | has_coupon | valid_text
-------+-------+------------+------------
 Tokyo | 59.99 | f          | f
(1 row)
```

## Changing JSON values

:::eli10 Editing a sticker book
You can swap one sticker (`jsonb_set`), stick a whole new page on top (`||`), or peel a sticker
off (`-`). Whatever you do, PostgreSQL actually prints a fresh copy of the whole book with your
change in it.
:::

| Tool | Effect |
|---|---|
| `jsonb_set(doc, '{path}', new_value)` | Replace (or add) the value at a path |
| `jsonb_insert(doc, '{arr,0}', value)` | Insert into an array |
| `doc || '{"k": v}'` | Merge objects (top level only; right side wins) or append arrays |
| `doc - 'key'` / `doc - 2` | Remove a key / array element |
| `doc #- '{a,b}'` | Remove the value at a path |
| `jsonb_strip_nulls(doc)` | Remove object fields whose value is `null` |

```sql
CREATE TABLE specs (product_id int PRIMARY KEY REFERENCES products, data jsonb NOT NULL);
INSERT INTO specs VALUES
 (1, '{"brand":"Nimbus","ram_gb":16,"ports":["usb-c","hdmi"],"screen":{"inches":14}}');

UPDATE specs SET data = jsonb_set(data, '{ram_gb}', '32') WHERE product_id = 1;
UPDATE specs SET data = data || '{"color": "silver", "warranty_years": 2}'
WHERE product_id = 1;
UPDATE specs SET data = jsonb_insert(data, '{ports,0}', '"thunderbolt"')
WHERE product_id = 1;
UPDATE specs SET data = (data #- '{screen,inches}') - 'warranty_years'
WHERE product_id = 1;
UPDATE specs SET data['screen']['type'] = '"OLED"' WHERE product_id = 1;  -- PG 14+

SELECT jsonb_pretty(data) AS data FROM specs;
```

```text
          data
------------------------
 {
     "brand": "Nimbus",
     "color": "silver",
     "ports": [
         "thunderbolt",
         "usb-c",
         "hdmi"
     ],
     "ram_gb": 32,
     "screen": {
         "type": "OLED"
     }
 }
(1 row)
```

:::warning Merging with || is shallow
`'{"screen": {"inches": 14}}'::jsonb || '{"screen": {"type": "OLED"}}'` gives
`{"screen": {"type": "OLED"}}`: the whole `screen` object is replaced, and `inches` is lost. Use
`jsonb_set` (or a subscript assignment) to change one nested field.
:::

:::concept Every update rewrites the whole document
`jsonb` values are immutable on disk. Changing one key writes a brand-new copy of the whole
value, and documents larger than about 2 KB live in a separate TOAST table that is also rewritten.
So a 500 KB document that gets a counter incremented every second is a performance problem (and
creates bloat, covered in Volume 3). Keep frequently updated values, such as counters, statuses
and timestamps, in normal columns.
:::

## Building JSON from rows

:::eli10 Packing a lunchbox for the frontend
Your React app wants one neat lunchbox: a customer with their orders inside. Instead of sending
loose sandwiches (rows) and packing them in JavaScript, the database can pack the lunchbox and
hand it over ready to eat.
:::

This is where JSON in PostgreSQL shines for frontend developers. The building blocks:

| Function | Builds |
|---|---|
| `jsonb_build_object('k1', v1, 'k2', v2)` | One object from key/value pairs |
| `jsonb_build_array(v1, v2)` | One array |
| `to_jsonb(row_or_value)` | A value or a whole row as JSON |
| `jsonb_agg(expr ORDER BY …)` | An array, one element per row (aggregate) |
| `jsonb_object_agg(key, value)` | An object, one key per row (aggregate) |

```sql
SELECT jsonb_build_object('id', c.id, 'name', c.name, 'city', c.city) AS customer,
       to_jsonb(cat)                                                  AS whole_row
FROM customers c
JOIN categories cat ON cat.id = 9
WHERE c.id = 6;
```

```text
                    customer                    |                 whole_row
------------------------------------------------+--------------------------------------------
 {"id": 6, "city": null, "name": "Fatima Khan"} | {"id": 9, "name": "Audio", "parent_id": 6}
(1 row)
```

`city` is SQL `NULL` and became JSON `null`. `to_jsonb(cat)` turned a whole `categories` row
into an object with the column names as keys. Numbers stay numbers, and `numeric` values keep
their exact digits.

### Nested API responses

Here is a typical API shape: a customer with an array of their orders, each with its total. One
query, one round trip, one JSON document:

```sql
SELECT jsonb_pretty(jsonb_build_object(
  'id', c.id,
  'name', c.name,
  'orders', COALESCE(
     jsonb_agg(jsonb_build_object('id', o.id, 'status', o.status, 'total', t.total)
               ORDER BY o.id) FILTER (WHERE o.id IS NOT NULL),
     '[]'::jsonb)
)) AS api_response
FROM customers c
LEFT JOIN orders o ON o.customer_id = c.id
LEFT JOIN LATERAL (
  SELECT sum(quantity * unit_price) AS total FROM order_items WHERE order_id = o.id
) t ON true
WHERE c.id IN (6, 9)
GROUP BY c.id, c.name
ORDER BY c.id;
```

```text
           api_response
-----------------------------------
 {
     "id": 6,
     "name": "Fatima Khan",
     "orders": [
         {
             "id": 7,
             "total": 169.00,
             "status": "delivered"
         },
         {
             "id": 20,
             "total": 79.98,
             "status": "shipped"
         }
     ]
 }
 {
     "id": 9,
     "name": "Ivan Petrov",
     "orders": [
     ]
 }
(2 rows)
```

Two details matter. `FILTER (WHERE o.id IS NOT NULL)` stops a customer with no orders getting
`[{"id": null, …}]` from the `LEFT JOIN`. `COALESCE(…, '[]')` turns "no rows to aggregate"
(which gives SQL `NULL`) into an empty array, which is what a frontend expects. Ivan Petrov
(customer 9) has no orders and gets `[]`.

`jsonb_object_agg` builds lookup maps, handy for things like `{ "pending": 3, "paid": 3 }`:

```sql
SELECT jsonb_object_agg(status, n ORDER BY status) AS orders_by_status
FROM (SELECT status, count(*) AS n FROM orders GROUP BY status) s;
```

```text
                             orders_by_status
--------------------------------------------------------------------------
 {"paid": 3, "pending": 3, "shipped": 3, "cancelled": 2, "delivered": 17}
(1 row)
```

:::tip When to build JSON in SQL
Building JSON in the database removes N+1 query loops and shrinks payloads, and tools such as
PostgREST and Supabase use exactly this technique. It also couples your API shape to SQL. A good
rule: let SQL build nested JSON for read-heavy endpoints with a stable shape, and keep complex
business formatting in application code. Volume 4 compares this with ORMs.
:::

## From JSON back to rows

The opposite direction is just as common: a client sends an array of items, or an external API
returns a document, and you want rows.

### Expanding arrays and objects

```sql
SELECT elem ->> 'sku' AS sku, (elem ->> 'qty')::int AS qty, ord
FROM jsonb_array_elements('[{"sku": "LP14", "qty": 1}, {"sku": "USBC", "qty": 3}]')
     WITH ORDINALITY AS t(elem, ord);

SELECT key, value FROM jsonb_each('{"theme": "dark", "fontSize": 14, "beta": true}');
```

```text
 sku  | qty | ord
------+-----+-----
 LP14 |   1 |   1
 USBC |   3 |   2
(2 rows)

   key    | value
----------+--------
 beta     | true
 theme    | "dark"
 fontSize | 14
(3 rows)
```

`WITH ORDINALITY` adds a position column, so you keep the array order. `jsonb_each` turns an
object into key/value rows (`jsonb_each_text` gives text values), and
`jsonb_array_elements_text` does the same for arrays of strings.

### Typed rows: jsonb_to_recordset

`jsonb_to_recordset` turns an array of objects into a typed table in one step. You declare the
columns you want; missing keys become `NULL` and extra keys are ignored:

```sql
-- the client sends a cart; we insert it as one new order
WITH cart AS (
  SELECT * FROM jsonb_to_recordset(
    '[{"product_id": 5, "quantity": 2}, {"product_id": 9, "quantity": 1, "gift": true}]'
  ) AS x(product_id int, quantity int)
), new_order AS (
  INSERT INTO orders (customer_id, status, ordered_at)
  VALUES (10, 'pending', '2025-12-01 10:00+00') RETURNING id
)
INSERT INTO order_items (order_id, product_id, quantity, unit_price)
SELECT new_order.id, cart.product_id, cart.quantity, p.price
FROM cart CROSS JOIN new_order JOIN products p ON p.id = cart.product_id
RETURNING order_id, product_id, quantity, unit_price;
```

```text
 order_id | product_id | quantity | unit_price
----------+------------+----------+------------
       29 |          5 |        2 |      12.99
       29 |          9 |        1 |      59.99
(2 rows)
```

This pattern lets an API pass a whole array as **one parameter** (`$1::jsonb`) instead of
building a long dynamic `VALUES` list, which is both faster and safe from SQL injection.

### JSON_TABLE (PostgreSQL 17+)

`JSON_TABLE` is the SQL-standard, most powerful way to shred JSON into rows. It handles nested
arrays with `NESTED PATH`, types, defaults and error handling in one declaration:

```sql
SELECT jt.*
FROM JSON_TABLE(
  '{"orders": [
     {"id": 101, "customer": "Asha", "items": [{"sku": "LP14", "qty": 1},
                                               {"sku": "USBC", "qty": 2}]},
     {"id": 102, "customer": "Ben",  "items": [{"sku": "BOOK1", "qty": 3}]}
   ]}'::jsonb,
  '$.orders[*]'
  COLUMNS (
    order_id int  PATH '$.id',
    customer text PATH '$.customer',
    NESTED PATH '$.items[*]' COLUMNS (
      line FOR ORDINALITY,
      sku  text PATH '$.sku',
      qty  int  PATH '$.qty'
    )
  )
) AS jt;
```

```text
 order_id | customer | line |  sku  | qty
----------+----------+------+-------+-----
      101 | Asha     |    1 | LP14  |   1
      101 | Asha     |    2 | USBC  |   2
      102 | Ben      |    1 | BOOK1 |   3
(3 rows)
```

Each outer row (an order) repeats for every nested row (an item). Before PostgreSQL 17 you would
write the same thing with `jsonb_array_elements` twice and a `LATERAL` join.

## Validating JSON

A `jsonb` column accepts any valid JSON. "Any" includes a typo'd key, a string where you wanted
a number, or an array where you wanted an object. Use CHECK constraints to keep the shape you
rely on:

```sql
-- db: empty
-- expect: error
CREATE TABLE user_settings (
  user_id int PRIMARY KEY,
  prefs   jsonb NOT NULL DEFAULT '{}',
  CONSTRAINT prefs_is_object CHECK (jsonb_typeof(prefs) = 'object'),
  CONSTRAINT theme_valid
    CHECK (NOT prefs ? 'theme' OR prefs ->> 'theme' IN ('light', 'dark')),
  CONSTRAINT font_is_number
    CHECK (NOT prefs ? 'fontSize' OR jsonb_typeof(prefs -> 'fontSize') = 'number')
);
INSERT INTO user_settings VALUES (1, '{"theme": "dark", "fontSize": 14}');
INSERT INTO user_settings VALUES (2, '["dark"]');
INSERT INTO user_settings VALUES (3, '{"theme": "purple"}');
INSERT INTO user_settings VALUES (4, '{"fontSize": "14px"}');
SELECT * FROM user_settings;
```

```text
ERROR:  new row for relation "user_settings" violates check constraint "prefs_is_object"
DETAIL:  Failing row contains (2, ["dark"]).

ERROR:  new row for relation "user_settings" violates check constraint "theme_valid"
DETAIL:  Failing row contains (3, {"theme": "purple"}).

ERROR:  new row for relation "user_settings" violates check constraint "font_is_number"
DETAIL:  Failing row contains (4, {"fontSize": "14px"}).

 user_id |               prefs
---------+-----------------------------------
       1 | {"theme": "dark", "fontSize": 14}
(1 row)
```

PostgreSQL has no built-in JSON Schema validator. Teams usually validate in the application (for
example with Zod in TypeScript) *and* keep a few CHECK constraints in the database for the
rules that must never break, because the database is the last line of defence for every client,
script and migration that writes to it.

## Indexing JSON (preview)

Without an index, every JSON filter reads every row. Two kinds of index help. Volume 3, Chapter
4 covers them in depth with real plans.

- **An expression B-tree index** for one specific key you filter or sort by often:
  `CREATE INDEX ON specs ((data ->> 'brand'))`. The query must use the same expression.
- **A GIN index on the whole column** for containment and existence queries on any key:
  `CREATE INDEX ON specs USING gin (data)` supports `@>`, `?`, `?|`, `?&`, `@?` and `@@`. The
  `jsonb_path_ops` variant (`USING gin (data jsonb_path_ops)`) is smaller and faster but supports
  only `@>`, `@?` and `@@`.

```sql
CREATE TABLE events (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, payload jsonb);
INSERT INTO events (payload)
SELECT jsonb_build_object('type', (ARRAY['click', 'view', 'buy'])[1 + i % 3],
                          'user', i % 1000, 'amount', i % 50)
FROM generate_series(1, 30000) AS i;
CREATE INDEX events_payload_gin ON events USING gin (payload jsonb_path_ops);
ANALYZE events;

EXPLAIN (COSTS OFF)
SELECT count(*) FROM events WHERE payload @> '{"type": "buy", "user": 42}';
```

```text
                                 QUERY PLAN
-----------------------------------------------------------------------------
 Aggregate
   ->  Bitmap Heap Scan on events
         Recheck Cond: (payload @> '{"type": "buy", "user": 42}'::jsonb)
         ->  Bitmap Index Scan on events_payload_gin
               Index Cond: (payload @> '{"type": "buy", "user": 42}'::jsonb)
(5 rows)
```

The plan uses a **Bitmap Index Scan** on the GIN index instead of reading all 30,000 rows.

## When jsonb is right, and when it is not

:::eli10 Don't put everything in the pocket
The pocket on the back of the form is handy for odd papers. But if every student's name and
class were in the pocket instead of the boxes, the teacher would have to empty every pocket just
to make a class list.
:::

| Use a `jsonb` column for | Use real columns for |
|---|---|
| Attributes that vary per row or per category | Fields every row has |
| Data you store and return as a whole (settings, payloads) | Fields you filter, join, sort or aggregate often |
| Raw copies of external API responses | Foreign keys (JSON cannot hold a real reference) |
| Rarely changing extras | Values updated often (counters, status) |
| Prototyping a shape that is still moving | Values that need constraints and correct types |

The hybrid design is the professional default: real columns for identity, relationships and hot
fields; one `jsonb` column for the long tail. When a JSON key becomes important (everyone filters
on it), promote it to a column, maybe as a **generated column** that copies it automatically:

```sql
CREATE TABLE specs (product_id int PRIMARY KEY REFERENCES products, data jsonb NOT NULL);
INSERT INTO specs VALUES (1, '{"brand":"Nimbus","ram_gb":16}'), (3, '{"brand":"Orbit"}');

ALTER TABLE specs ADD COLUMN brand text GENERATED ALWAYS AS (data ->> 'brand') STORED;
CREATE INDEX ON specs (brand);
SELECT product_id, brand FROM specs ORDER BY product_id;
```

```text
 product_id | brand
------------+--------
          1 | Nimbus
          3 | Orbit
(2 rows)
```

:::warning JSON is not a free pass on design
"We'll just put it in JSON" often means "we'll decide the schema later, in every query". The
schema still exists; it has moved into application code where the database cannot check it.
Planner statistics for JSON keys are also weak, so row estimates for `data ->> 'x' = 'y'` are
guesses. Use JSON where it earns its place, not to avoid thinking about tables.
:::

## Practice

:::question Q1. What does this query return?
```pgsql
SELECT '{"a": {"b": [10, 20, 30]}}'::jsonb #>> '{a,b,1}';
```

**Answer:** The text `20`. `#>>` follows the path `a` → `b` → index `1` (arrays are 0-based) and
returns the value as text.
:::

:::question Q2. Why does `WHERE data ->> 'ram_gb' > '9'` miss a laptop with 16 GB?
**Answer:** `->>` returns text, so the comparison is alphabetical: `'16'` sorts before `'9'`
because `'1' < '9'`. Cast first: `WHERE (data ->> 'ram_gb')::int > 9`.
:::

:::question Q3. What is the difference between `'null'::jsonb` and SQL `NULL`?
**Answer:** `'null'::jsonb` is a real JSON value (its `jsonb_typeof` is `'null'`); `IS NULL` is
false for it. SQL `NULL` means "no value at all". `data -> 'missing_key'` gives SQL `NULL`, while
`data -> 'k'` for `{"k": null}` gives JSON `null`.
:::

:::question Q4. What does `'{"tags": ["a", "b"]}'::jsonb || '{"tags": ["c"]}'::jsonb` return?
**Answer:** `{"tags": ["c"]}`. `||` merges objects at the top level and the right side wins, so
the whole `tags` array is replaced, not appended to. To append, use
`jsonb_set(doc, '{tags}', (doc -> 'tags') || '["c"]')`.
:::

:::question Q5. A customer with no orders gets `"orders": null` from your API query. How do you fix it?
**Answer:** Wrap the aggregate: `COALESCE(jsonb_agg(...) FILTER (WHERE o.id IS NOT NULL),
'[]'::jsonb)`. The `FILTER` drops the all-NULL row produced by the `LEFT JOIN`, and `COALESCE`
turns an empty aggregate (SQL `NULL`) into an empty JSON array.
:::

:::question Q6. Which index supports `WHERE data @> '{"brand": "Nimbus"}'`, and which supports `WHERE data ->> 'brand' = 'Nimbus'`?
**Answer:** A GIN index on `data` (default `jsonb_ops` or `jsonb_path_ops`) supports the `@>`
form. The `->>` equality needs an expression B-tree index on exactly `(data ->> 'brand')`. A
GIN index on the column does not help the `->>` form.
:::

:::question Q7. Why is a jsonb column a poor place for a view counter that changes on every page view?
**Answer:** Every update writes a new copy of the whole `jsonb` value (and its TOAST data if it
is large), creating write amplification and dead rows to clean up. A plain integer column updates
far more cheaply and can be indexed and constrained.
:::

:::question Q8. When would you still choose `json` over `jsonb`?
**Answer:** When the exact original text matters: preserving key order, whitespace or duplicate
keys, for example to verify a signature over a raw webhook body or to store a document
byte-for-byte for legal reasons. For querying, `jsonb` is better.
:::

:::exercise Product card API
The frontend team needs one JSON object per Programming book (category 7) for a product grid:
`{"id", "name", "price", "rating"}`, where `rating` is the average review rating rounded to one
decimal, or `null` if the book has no reviews. Return a single JSON array sorted by name.

**Solution**

```sql
SELECT jsonb_pretty(jsonb_agg(card ORDER BY card ->> 'name')) AS products
FROM (
  SELECT jsonb_build_object(
           'id', p.id,
           'name', p.name,
           'price', p.price,
           'rating', (SELECT round(avg(r.rating), 1)
                      FROM reviews r WHERE r.product_id = p.id)
         ) AS card
  FROM products p
  WHERE p.category_id = 7
) cards;
```

```text
                   products
----------------------------------------------
 [
     {
         "id": 12,
         "name": "JavaScript in Depth",
         "price": 44.50,
         "rating": 4.0
     },
     {
         "id": 10,
         "name": "Learning SQL Step by Step",
         "price": 39.99,
         "rating": 4.5
     },
     {
         "id": 11,
         "name": "The Database Handbook",
         "price": 54.00,
         "rating": 5.0
     }
 ]
(1 row)
```

The inner query builds one object per book; a scalar subquery computes the rating (SQL `NULL`
becomes JSON `null` when there are no reviews). The outer `jsonb_agg … ORDER BY` collects the
cards into one array.
:::

:::exercise Import a webhook batch
A payment provider posts a batch like the one below. Store each payment as a row in a
`payments` table with typed columns (`provider_id text`, `order_id int`, `amount numeric`,
`paid_at timestamptz`) and keep the raw element in a `raw jsonb` column. Then show the total paid
per order.

```json
[
  {"id": "pay_1", "order": 23, "amount": "1299.00", "at": "2025-09-28T12:00:00Z"},
  {"id": "pay_2", "order": 24, "amount": "54.00", "at": "2025-10-10T09:30:00Z",
   "fee": 1.2},
  {"id": "pay_3", "order": 23, "amount": "10.00", "at": "2025-09-29T08:00:00Z"}
]
```

**Solution**

```sql
CREATE TABLE payments (
  provider_id text PRIMARY KEY,
  order_id    int NOT NULL REFERENCES orders,
  amount      numeric(10,2) NOT NULL,
  paid_at     timestamptz NOT NULL,
  raw         jsonb NOT NULL
);

INSERT INTO payments (provider_id, order_id, amount, paid_at, raw)
SELECT e ->> 'id', (e ->> 'order')::int, (e ->> 'amount')::numeric,
       (e ->> 'at')::timestamptz, e
FROM jsonb_array_elements('[
  {"id": "pay_1", "order": 23, "amount": "1299.00", "at": "2025-09-28T12:00:00Z"},
  {"id": "pay_2", "order": 24, "amount": "54.00", "at": "2025-10-10T09:30:00Z", "fee": 1.2},
  {"id": "pay_3", "order": 23, "amount": "10.00", "at": "2025-09-29T08:00:00Z"}
]'::jsonb) AS e
ON CONFLICT (provider_id) DO NOTHING;

SELECT order_id, sum(amount) AS paid, count(*) AS payments
FROM payments GROUP BY order_id ORDER BY order_id;
```

```text
 order_id |  paid   | payments
----------+---------+----------
       23 | 1309.00 |        2
       24 |   54.00 |        1
(2 rows)
```

Typed columns give you foreign keys, correct sums and indexes; `raw` keeps the full original in
case you need a field later (like `fee`). `ON CONFLICT DO NOTHING` makes re-delivered webhooks
harmless (idempotency, covered in Volume 4).
:::

:::exercise Find products by spec
Using the `specs` table from this chapter, the merchandising team wants every product that has an
HDMI port **or** at least 200 GB of storage, with the product name and the matching spec. Write
it with JSON path so it can use a GIN index.

**Solution**

```sql
CREATE TABLE specs (product_id int PRIMARY KEY REFERENCES products, data jsonb NOT NULL);
INSERT INTO specs VALUES
 (1, '{"brand":"Nimbus","ram_gb":16,"ports":["usb-c","hdmi"],"screen":{"inches":14}}'),
 (2, '{"brand":"Nimbus","ram_gb":8,"ports":["usb-c"],"screen":{"inches":13}}'),
 (3, '{"brand":"Orbit","storage_gb":256,"colors":["black","blue"],"has_5g":true}'),
 (8, '{"brand":"Sonora","wireless":true,"battery_h":30}');

SELECT p.name, s.data -> 'ports' AS ports, s.data -> 'storage_gb' AS storage_gb
FROM specs s JOIN products p ON p.id = s.product_id
WHERE s.data @? '$ ? (@.ports[*] == "hdmi" || @.storage_gb >= 200)'
ORDER BY p.name;
```

```text
     name      |       ports       | storage_gb
---------------+-------------------+------------
 Laptop Pro 14 | ["usb-c", "hdmi"] |
 Phone X       |                   | 256
(2 rows)
```

The filter `? ( … || … )` is applied to the whole document (`$`). In lax mode, `@.ports[*]`
simply yields nothing for documents without `ports`, so no error is raised. `@?` is supported by
both GIN operator classes.
:::

:::remember
- Use `jsonb` (parsed, indexable) unless you must keep the exact original text, then use `json`.
- `->` returns JSON, `->>` returns text; cast `->>` results before comparing numbers or dates.
- `@>` (containment) and `?`, `?|`, `?&` (key existence) are the index-friendly ways to filter.
- SQL/JSON path (`jsonb_path_query`, `@?`, `@@`, `JSON_VALUE`, `JSON_TABLE`) reaches deep into
  documents with filters.
- `||` merges only at the top level; use `jsonb_set` or subscripts to change nested fields.
- Build API responses with `jsonb_build_object` + `jsonb_agg`, and `COALESCE(…, '[]')` for empty
  lists.
- Shred JSON into rows with `jsonb_array_elements`, `jsonb_to_recordset` or `JSON_TABLE`.
- Keep identity, relationships and hot fields in columns; use `jsonb` for the variable long tail,
  and guard it with CHECK constraints.
:::
