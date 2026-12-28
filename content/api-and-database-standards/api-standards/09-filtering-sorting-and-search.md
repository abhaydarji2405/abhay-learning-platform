# Filtering, Sorting and Search

:::goals
- Design filters that clients understand at once
- Allow sorting safely
- Let clients choose fields
- Know when a real search is needed
:::

## Ask precisely

:::eli10 At the library desk
"Give me all books, I will look for it myself" is tiring for everybody. "Books about dragons, for children, the newest first" is a good question. Filters are the way to ask an API good questions.
:::

```http
GET /v1/products?category=tea&max_price=1000&in_stock=true&sort=-created_at&limit=20
```

Each part has its job: filter, filter, filter, order, page.

## Filters

Simple equality: `?status=paid`. Several values: `?status=paid&status=shipped` or `?status=paid,shipped`. Within one field that means **or**, between different fields **and**.

For "greater" and "less", there are two usual ways:

```text noout
?min_price=500&max_price=1000                   own names, easy to read
?price[gte]=500&price[lt]=1000                  operators, one pattern for everything
?created_after=2026-01-01&created_before=…      with time
```

Take the first one for small APIs. The second one is worth it if many fields can be filtered.

:::warning Unknown filters are an error
`?stauts=paid` (typing mistake) must not simply return **all** orders. Imagine somebody then deletes everything in the list. Answer with 400 and name the unknown parameter.
:::

From filters to a safe query: names come from a **fixed list**, values travel as parameters.

```js
const FILTERS = {
  status:    { column: "status",      op: "= ANY", parse: (v) => v.split(",") },
  min_price: { column: "price",       op: ">=",    parse: Number },
  max_price: { column: "price",       op: "<=",    parse: Number },
  category:  { column: "category_id", op: "=",     parse: Number },
};

function toWhere(query) {
  const parts = [], values = [];
  for (const [name, text] of Object.entries(query)) {
    const f = FILTERS[name];
    if (!f) throw new Error(`unknown filter: ${name}`);
    const value = f.parse(text);
    if (Number.isNaN(value)) throw new Error(`${name} must be a number`);
    values.push(value);
    parts.push(f.op === "= ANY" ? `${f.column} = ANY($${values.length})` : `${f.column} ${f.op} $${values.length}`);
  }
  return { sql: parts.length ? "WHERE " + parts.join(" AND ") : "", values };
}

console.log(toWhere({ status: "paid,shipped", min_price: "500" }));
for (const bad of [{ stauts: "paid" }, { min_price: "cheap" }]) try { toWhere(bad); } catch (e) { console.log(e.message); }
```

```text
{
  sql: 'WHERE status = ANY($1) AND price >= $2',
  values: [ [ 'paid', 'shipped' ], 500 ]
}
unknown filter: stauts
min_price must be a number
```

The user's text never becomes a part of the SQL.

## Sorting

`?sort=price` upwards, `?sort=-price` downwards, `?sort=-price,name` for several. Again with a fixed list:

```js
const SORTABLE = { price: "price", name: "name", created_at: "added_on" };

function toOrderBy(sort = "-created_at") {
  const parts = sort.split(",").map((s) => {
    const down = s.startsWith("-");
    const column = SORTABLE[s.replace(/^-/, "")];
    if (!column) throw new Error(`cannot sort by "${s}"`);
    return `${column} ${down ? "DESC" : "ASC"}`;
  });
  return `ORDER BY ${parts.join(", ")}, id ASC`;            // id makes the order unique
}

console.log(toOrderBy("-price,name"));
try { toOrderBy("price; DROP TABLE products"); } catch (e) { console.log(e.message); }
```

```text
ORDER BY price DESC, name ASC, id ASC
cannot sort by "price; DROP TABLE products"
```

Allow only columns with an index. Otherwise, a client can keep your database busy with one harmless-looking parameter. And always have a default order: without `ORDER BY`, a database may give rows in any order it likes, and pages overlap.

## Choosing fields

```http
GET /v1/products?fields=id,name,price
GET /v1/orders/118?expand=customer
```

`fields` makes answers smaller, `expand` saves further requests. Both only from a fixed list and at most one level deep. If clients need this all the time and in many variations, look at GraphQL (chapter 15).

## Search

Filters compare exactly. A **search** is more: several fields, parts of words, order by relevance.

```http
GET /v1/products?q=green+tea
```

The simple version with `ILIKE`:

```sql
SELECT id, name FROM products WHERE name ILIKE '%key%' ORDER BY id LIMIT 5;
```

```text
 id |        name
----+---------------------
  7 | Mechanical Keyboard
(1 row)
```

It finds parts of words but reads the whole table. PostgreSQL's **full-text search** knows word forms and can rank:

```sql
SELECT name, round(ts_rank(v, q)::numeric, 3) AS rank
FROM (SELECT name, to_tsvector('english', name) AS v FROM products) p,
     websearch_to_tsquery('english', 'keyboards or lamps') q
WHERE v @@ q
ORDER BY rank DESC, name
LIMIT 5;
```

```text
        name         | rank
---------------------+-------
 Desk Lamp           | 0.030
 Mechanical Keyboard | 0.030
(2 rows)
```

The search for "keyboards" also finds "keyboard". With a GIN index, this is fast for millions of rows. For typing mistakes, suggestions and very large amounts, there are special search engines: OpenSearch, Elasticsearch, Meilisearch, Typesense.

```mermaid
flowchart TD
  A{"What do users need?"} --> B["Exact values"] --> B1["Filters with an index"]
  A --> C["Words in texts"] --> C1["PostgreSQL full-text search"]
  A --> D["Typing mistakes, suggestions, facets"] --> D1["Search engine"]
  A --> E["Similar meaning"] --> E1["Vectors: pgvector"]
```

## Facets

Shops show "Tea (12), Coffee (8)" next to the results. These counts are called **facets**. Send them on request only, because each one is an additional query:

```json
{ "items": [ … ], "facets": { "category": [{ "value": "tea", "count": 12 }] } }
```

## Limits

- length of `q`: 2 to 100 characters
- number of values in a list: at most 100
- a time limit for the query
- no filter that needs a full scan of a huge table, at least not without a time range

## Practice

:::question Q1. What do ?status=a,b and ?status=a&city=x mean?
**Answer:** Values of the same field are connected with *or*, different fields with *and*.
:::

:::question Q2. What do you do with an unknown filter?
**Answer:** Refuse with 400 and its name. If you ignored it, the client would get more than expected and not notice.
:::

:::question Q3. Why may you not insert the sort column directly into the SQL?
**Answer:** Column names cannot be sent as parameters, so it would be an SQL injection. Look the name up in a fixed list.
:::

:::question Q4. Why does every sorting end with the ID?
**Answer:** With equal values, the order would otherwise be random, and rows could appear twice or not at all across pages.
:::

:::question Q5. When is ILIKE '%…%' not enough?
**Answer:** With large tables (it reads everything), and if word forms, relevance or typing mistakes matter.
:::

:::exercise Design filters
For `/flights`: from, to, date, at most one stop, price up to 300 euros, sorted by duration. Write the address.

**Solution**

`GET /v1/flights?from=BER&to=LIS&date=2026-07-01&max_stops=1&max_price=30000&currency=EUR&sort=duration&limit=20`. The three-letter codes are a standard (IATA), the price is in cents, and the currency is given.
:::

:::exercise Protect the export
Partners call `/orders?limit=100&sort=-total&status=paid` and go through 5 million orders. The database suffers. What do you offer?

**Solution**

An own way for exports: `POST /exports` creates a file in the background from a read copy, and the partner downloads it. Or changes only: `GET /orders?updated_after=…&sort=updated_at` with a cursor and an index on `(updated_at, id)`. And sorting by `total` is only allowed together with a time range.
:::

:::remember
- Filters: readable, documented, unknown ones are refused.
- Names from a fixed list, values as parameters.
- `sort=-price,name`, always with a default and the ID at the end.
- Allow only what has an index.
- Search is more than a filter: full-text or a search engine.
:::
