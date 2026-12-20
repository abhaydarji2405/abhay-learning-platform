# Full-Text Search

:::goals
- Explain why LIKE is not search, and what a search engine does differently
- Turn text into tsvector documents and user input into tsquery queries, including safe websearch syntax
- Choose a text search configuration and understand stemming and stop words
- Rank results with ts_rank and weights, and highlight matches with ts_headline
- Index search with GIN on a generated tsvector column and confirm it with EXPLAIN
- Add typo tolerance and accent-insensitive search with pg_trgm and unaccent
- Decide when PostgreSQL search is enough and when to add a dedicated search engine
:::

## Why LIKE Is Not Search

:::eli10 The index at the back of a book
If you want every page that talks about "volcanoes" in a big book, you do not read every page
looking for those exact letters. You turn to the index at the back. It lists "volcano" once,
with page numbers, and it already counts "volcanic" and "volcanoes" as the same idea. Full-text
search builds that kind of index for your text.
:::

Your first search box in an app probably looked like this:

```pgsql
SELECT * FROM articles WHERE body ILIKE '%' || $1 || '%';
```

It works for a demo and fails in production for four reasons:

1. **No language awareness.** A search for "shipped" does not find "ships" or "shipping".
2. **No ranking.** Every match is equal. A title match and a passing mention look the same.
3. **No multi-word logic.** "cancel order" only matches that exact substring, in that order.
4. **No normal index.** A B-tree cannot help with a leading `%`, so every search reads the
   whole table (a trigram index can help, as you will see at the end of this chapter).

Here is the help-center table used in this chapter. Each example creates it again, because
every runnable block starts from a fresh database:

```sql
CREATE TABLE articles (id int PRIMARY KEY, title text, body text);
INSERT INTO articles VALUES
 (1, 'Tracking your order',
     'Every order gets a tracking number once it ships. Use it to follow the parcel.'),
 (2, 'Returns and refunds',
     'You can return most products within 30 days. Refunds go back to your card.'),
 (3, 'Shipping times',
     'Orders ship within two days. Express shipping arrives the next day.'),
 (4, 'Paying by card',
     'We accept credit and debit cards. Your card is charged when the order ships.'),
 (5, 'Cancelling an order',
     'You can cancel an order until it has shipped. Cancelled orders are refunded.'),
 (6, 'Caring for your cast iron pan',
     'Dry the pan after washing and rub in a little oil.');
SELECT id, title FROM articles WHERE body ILIKE '%shipped%';
```

```text
 id |        title
----+---------------------
  5 | Cancelling an order
(1 row)
```

Only one article contains the exact letters "shipped", yet four of them are about shipping.
Full-text search finds all four.

## Documents and Queries: tsvector and tsquery

:::eli10 Cutting a sentence into word cards
Imagine cutting a sentence into separate word cards. You throw away little words like "the"
and "is" because they are everywhere. Then you trim each word to its root: "shipping",
"shipped" and "ships" all become "ship". You also write on each card where the word was in the
sentence. That pile of cards is a **tsvector**. A search question gets the same treatment, and
then PostgreSQL checks whether the question's cards are in the pile.
:::

A **`tsvector`** is a sorted list of **lexemes** (normalized words) with their positions.
`to_tsvector(config, text)` builds one:

```sql
SELECT to_tsvector('english',
  'Orders ship within two days. Express shipping arrives the next day.');
```

```text
                                    to_tsvector
------------------------------------------------------------------------------------
 'arriv':8 'day':5,11 'express':6 'next':10 'order':1 'ship':2,7 'two':4 'within':3
(1 row)
```

"Orders" became `order`, "shipping" became `ship`, "arrives" became `arriv` (stems are not
always real words; they only need to be consistent), "the" vanished as a stop word, and every
lexeme remembers its positions (`day` appears at 5 and 11).

`ts_debug` shows each step: the parser splits text into tokens of different types, and each
token type is sent through a chain of **dictionaries**:

```sql
SELECT alias, token, lexemes FROM ts_debug('english', 'The orders shipped quickly!');
```

```text
   alias   |  token  | lexemes
-----------+---------+---------
 asciiword | The     | {}
 blank     |         |
 asciiword | orders  | {order}
 blank     |         |
 asciiword | shipped | {ship}
 blank     |         |
 asciiword | quickly | {quick}
 blank     | !       |
(8 rows)
```

A **`tsquery`** is the search side: lexemes joined with operators. The `@@` operator asks
"does this document match this query?".

```sql
CREATE TABLE articles (id int PRIMARY KEY, title text, body text);
INSERT INTO articles VALUES
 (1, 'Tracking your order',
     'Every order gets a tracking number once it ships. Use it to follow the parcel.'),
 (2, 'Returns and refunds',
     'You can return most products within 30 days. Refunds go back to your card.'),
 (3, 'Shipping times',
     'Orders ship within two days. Express shipping arrives the next day.'),
 (4, 'Paying by card',
     'We accept credit and debit cards. Your card is charged when the order ships.'),
 (5, 'Cancelling an order',
     'You can cancel an order until it has shipped. Cancelled orders are refunded.'),
 (6, 'Caring for your cast iron pan',
     'Dry the pan after washing and rub in a little oil.');
SELECT id, title
FROM articles
WHERE to_tsvector('english', title || ' ' || body) @@ to_tsquery('english', 'shipped');
```

```text
 id |        title
----+---------------------
  1 | Tracking your order
  3 | Shipping times
  4 | Paying by card
  5 | Cancelling an order
(4 rows)
```

### Four ways to build a tsquery

| Function | Input style | Example input → query |
|---|---|---|
| `to_tsquery` | Operator syntax, you write `&`, `\|`, `!`, `<->`, `:*` | `cancel & order` → `'cancel' & 'order'` |
| `plainto_tsquery` | Plain words, all required | `cancelled orders` → `'cancel' & 'order'` |
| `phraseto_tsquery` | Plain words, as a phrase | `cancelled orders` → `'cancel' <-> 'order'` |
| `websearch_to_tsquery` (11+) | Search-engine syntax: quotes, `or`, `-` | `refund -card "next day"` |

```sql
SELECT to_tsquery('english', 'cancel & order')            AS to_q,
       phraseto_tsquery('english', 'cancelled orders')    AS phrase_q,
       websearch_to_tsquery('english', 'refund -card "next day"') AS web_q;
```

```text
        to_q        |       phrase_q       |                 web_q
--------------------+----------------------+---------------------------------------
 'cancel' & 'order' | 'cancel' <-> 'order' | 'refund' & !'card' & 'next' <-> 'day'
(1 row)
```

The operators: `&` (and), `|` (or), `!` (not), `<->` (followed by), `<N>` (followed at
distance N), and `:*` for prefix matching (`canc:*` matches `cancel`, `cancellation`, ...).

:::warning Never pass raw user input to to_tsquery
`to_tsquery` expects operator syntax and throws an error on anything else. A user who types a
stray parenthesis breaks your search page:

```sql
-- expect: error
SELECT to_tsquery('english', 'cancel & (');
SELECT websearch_to_tsquery('english', 'cancel & (');
```

```text
ERROR:  no operand in tsquery: "cancel & ("

 websearch_to_tsquery
----------------------
 'cancel'
(1 row)
```

`websearch_to_tsquery` never raises a syntax error: it ignores what it cannot understand.
Use it for search boxes. Use `to_tsquery` only for queries your code builds itself (for
example adding `:*` for autocomplete), after removing operator characters from the input.
:::

## Configurations, Stemming and Stop Words

:::eli10 A different rulebook for each language
English and French have different little words to throw away and different ways to trim words
to their roots. A text search configuration is the rulebook for one language. If you use the
English rulebook on French text, it trims words wrongly and nothing matches.
:::

A **text search configuration** decides which parser to use and which dictionaries handle each
token type. PostgreSQL ships about 30 (`SELECT cfgname FROM pg_ts_config`), from `arabic` to
`yiddish`, plus `simple`, which only lowercases and keeps every word:

```sql
SELECT to_tsvector('simple',  'The orders shipped quickly') AS simple,
       to_tsvector('english', 'The orders shipped quickly') AS english;
```

```text
                   simple                   |           english
--------------------------------------------+------------------------------
 'orders':2 'quickly':4 'shipped':3 'the':1 | 'order':2 'quick':4 'ship':3
(1 row)
```

`simple` is right for codes, names, tags and anything that is not natural language (an
English stemmer turns the surname "Jones" into `jone`). Language configurations are right
for prose.

:::tip Always pass the configuration explicitly
`to_tsvector(text)` with one argument uses the `default_text_search_config` setting, which can
differ between servers and sessions. Worse, the one-argument form is not immutable, so it
**cannot be used in an index or a generated column**, and a query written with it will not use
an index built with `to_tsvector('english', …)`. Write `to_tsvector('english', …)` and
`websearch_to_tsquery('english', …)` everywhere, with the same configuration on both sides.
:::

For text in several languages, store the language per row in a `regconfig` column and use it
on both sides: `to_tsvector(lang, body)` and `websearch_to_tsquery(lang, $1)`. That form is
immutable because `lang` is a column, so it can be indexed.

:::concept Dictionaries under the hood
Each token type maps to a list of dictionaries tried in order until one returns lexemes. The
`english` configuration maps words to `english_stem`, a Snowball stemmer. Other dictionary
types: **simple** (lowercase, optional stop-word list), **synonym** (map "postgres" to
"postgresql"), **thesaurus** (phrases), **ispell** (morphological dictionaries for better
stemming) and filtering dictionaries like **unaccent**. You build custom configurations with
`CREATE TEXT SEARCH CONFIGURATION … (COPY = english)` and change mappings with
`ALTER TEXT SEARCH CONFIGURATION … ALTER MAPPING`. Synonym and stop-word files live in the
server's `tsearch_data` directory, which managed services may not let you edit.
:::

## Ranking Results

:::eli10 The best answer first
If you ask a librarian for books about dogs, you want the book called "All About Dogs" first,
not a cookbook that mentions a dog once on page 200. Ranking gives each match a score: words in
the title count more, words that appear often count more, words close together count more.
:::

`ts_rank(vector, query)` scores by how often the query's lexemes appear. `ts_rank_cd` (cover
density) also rewards query terms that appear close together. Both use **weights**: each
lexeme position can be labelled `A`, `B`, `C` or `D` with `setweight`, and the default weight
values are A = 1.0, B = 0.4, C = 0.2, D = 0.1.

The standard design is a **generated column** (PostgreSQL 12+) that combines fields with
weights. The database keeps it up to date on every insert and update:

```sql
CREATE TABLE articles (id int PRIMARY KEY, title text, body text);
INSERT INTO articles VALUES
 (1, 'Tracking your order',
     'Every order gets a tracking number once it ships. Use it to follow the parcel.'),
 (2, 'Returns and refunds',
     'You can return most products within 30 days. Refunds go back to your card.'),
 (3, 'Shipping times',
     'Orders ship within two days. Express shipping arrives the next day.'),
 (4, 'Paying by card',
     'We accept credit and debit cards. Your card is charged when the order ships.'),
 (5, 'Cancelling an order',
     'You can cancel an order until it has shipped. Cancelled orders are refunded.'),
 (6, 'Caring for your cast iron pan',
     'Dry the pan after washing and rub in a little oil.');
ALTER TABLE articles ADD COLUMN search tsvector GENERATED ALWAYS AS (
  setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
  setweight(to_tsvector('english', coalesce(body, '')), 'B')
) STORED;
SELECT search FROM articles WHERE id = 5;
SELECT id, title,
       round(ts_rank(search, q)::numeric, 4)    AS rank,
       round(ts_rank_cd(search, q)::numeric, 4) AS rank_cd
FROM articles, websearch_to_tsquery('english', 'shipping order') AS q
WHERE search @@ q
ORDER BY rank DESC;
```

```text
                            search
--------------------------------------------------------------
 'cancel':1A,6B,13B 'order':3A,8B,14B 'refund':16B 'ship':12B
(1 row)

 id |        title        |  rank  | rank_cd
----+---------------------+--------+---------
  3 | Shipping times      | 0.8501 |  0.6857
  5 | Cancelling an order | 0.7476 |  0.3000
  1 | Tracking your order | 0.5322 |  0.0571
  4 | Paying by card      | 0.3964 |  0.4000
(4 rows)
```

The labels `1A`, `6B` mean "position 1, weight A". "Shipping times" wins because `ship` is in
its title (weight A) and twice in its body. "Paying by card" mentions both words only in the
body and comes last with `ts_rank`. `ts_rank_cd` ranks it above article 1 because there the two
words appear next to each other ("order ships").

:::concept Ranking options and their limits
Both functions take an optional weights array (`ts_rank('{0.1,0.2,0.4,1.0}', …)`, ordered D,
C, B, A) and a normalization bitmask: `1` divides by 1 + log(document length), `2` by document
length, `32` scales the rank to 0–1 with rank/(rank+1). Long documents otherwise win simply by
containing more words. Two limits matter in production: ranking needs the positions stored in
the tsvector, so it reads every matching row (an index finds matches but does not sort them by
rank), and the formulas are simpler than BM25, the relevance formula used by Elasticsearch,
OpenSearch and Lucene. You can mix in other signals easily, for example
`ts_rank(search, q) * (1 + log(1 + views))` or a boost for recent articles.
:::

## Highlighting with ts_headline

:::eli10 The yellow highlighter
When a search engine shows results, it shows a short piece of each page with your words
highlighted, so you can see why it matched. `ts_headline` is the highlighter.
:::

`ts_headline(config, original_text, query, options)` returns a fragment of the **original
text** (not the tsvector) with matches wrapped in markers:

```sql
CREATE TABLE articles (id int PRIMARY KEY, title text, body text);
INSERT INTO articles VALUES
 (2, 'Returns and refunds',
     'You can return most products within 30 days. Refunds go back to your card.'),
 (4, 'Paying by card',
     'We accept credit and debit cards. Your card is charged when the order ships.'),
 (5, 'Cancelling an order',
     'You can cancel an order until it has shipped. Cancelled orders are refunded.');
SELECT id,
       ts_headline('english', body, q,
                   'StartSel=[, StopSel=], MaxWords=12, MinWords=6') AS snippet
FROM articles, websearch_to_tsquery('english', 'card or refund') AS q
WHERE to_tsvector('english', body) @@ q
ORDER BY id;
```

```text
 id |                        snippet
----+--------------------------------------------------------
  2 | [Refunds] go back to your [card]
  4 | [cards]. Your [card] is charged when
  5 | until it has shipped. Cancelled orders are [refunded].
(3 rows)
```

Useful options: `StartSel`/`StopSel` (default `<b>` and `</b>`), `MaxWords`/`MinWords`
(fragment length), `MaxFragments=3` with `FragmentDelimiter=' … '` for several fragments from
a long document, and `HighlightAll=true` to mark the whole text.

:::warning ts_headline is slow and the markers are HTML
`ts_headline` re-parses the original text for every row it is called on. Call it only on the
rows you will display: rank and `LIMIT` in a subquery, then highlight the 10 survivors. And if
you insert the result into a web page as HTML, the article text itself must be escaped first,
or a document containing `<script>` becomes an XSS hole. Safer: use unusual markers like
`StartSel=«` and turn them into `<mark>` elements in your frontend after escaping.
:::

## Indexing: GIN on a tsvector

:::eli10 Building the book index once
Making the index at the back of a book takes work, but you only do it once and then every
lookup is instant. Without it, every search reads every page.
:::

Matching a tsvector against a tsquery row by row is a sequential scan. A **GIN** index
(Chapter 4) maps each lexeme to the list of rows that contain it: an inverted index, exactly
like a book index. Two ways to build it:

```pgsql
-- 1. Expression index: nothing stored, but every query must repeat the same expression
CREATE INDEX docs_fts_idx ON docs USING gin (to_tsvector('english', body));
SELECT id FROM docs
WHERE to_tsvector('english', body) @@ websearch_to_tsquery('english', $1);

-- 2. Generated column + index: short queries, ranking reads the stored vector (preferred)
ALTER TABLE docs ADD COLUMN search tsvector
  GENERATED ALWAYS AS (to_tsvector('english', body)) STORED;
CREATE INDEX docs_search_idx ON docs USING gin (search);
SELECT id FROM docs WHERE search @@ websearch_to_tsquery('english', $1);
```

Prefer the generated column when you rank results: `ts_rank` needs the tsvector, and with an
expression index PostgreSQL recomputes `to_tsvector` for every matching row. The cost is
storage. Here is the effect on 100,001 generated support tickets:

```sql
CREATE TABLE tickets (id int PRIMARY KEY, body text NOT NULL);
INSERT INTO tickets
SELECT g, format('%s %s %s order number %s',
         (ARRAY['fast','slow','late','early','damaged','missing','lost'])[1 + g % 7],
         (ARRAY['parcel','delivery','refund','invoice','payment','courier','package',
                'return','voucher','account','password'])[1 + g % 11],
         (ARRAY['today','yesterday','again','twice'])[1 + g % 4], g)
FROM generate_series(1, 100000) g;
INSERT INTO tickets VALUES (100001, 'customer reports a broken kettle lid');
ALTER TABLE tickets ADD COLUMN search tsvector
  GENERATED ALWAYS AS (to_tsvector('english', body)) STORED;
ANALYZE tickets;
EXPLAIN (COSTS OFF)
SELECT id FROM tickets WHERE search @@ websearch_to_tsquery('english', 'broken kettle');
CREATE INDEX tickets_search_idx ON tickets USING gin (search);
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
SELECT id FROM tickets WHERE search @@ websearch_to_tsquery('english', 'broken kettle');
```

```text
                       QUERY PLAN
---------------------------------------------------------
 Seq Scan on tickets
   Filter: (search @@ '''broken'' & ''kettl'''::tsquery)
(2 rows)

CREATE INDEX

                                QUERY PLAN
--------------------------------------------------------------------------
 Bitmap Heap Scan on tickets (actual rows=1.00 loops=1)
   Recheck Cond: (search @@ '''broken'' & ''kettl'''::tsquery)
   Heap Blocks: exact=1
   ->  Bitmap Index Scan on tickets_search_idx (actual rows=1.00 loops=1)
         Index Cond: (search @@ '''broken'' & ''kettl'''::tsquery)
         Index Searches: 1
(6 rows)
```

Before the index: a sequential scan over every ticket. After: a **Bitmap Index Scan** on the
GIN index finds the one matching row, and a **Bitmap Heap Scan** fetches it. The `Recheck
Cond` is there because bitmap scans can become lossy under memory pressure; for tsvector
matches the GIN index itself is exact. (`Index Searches` is a PostgreSQL 18 addition to
`EXPLAIN ANALYZE`.)

:::concept GIN write cost and the pending list
A new row with 40 distinct lexemes means 40 GIN posting-list updates. To make inserts cheaper,
GIN uses a **pending list** (`fastupdate = on`, the default): new entries go to an unsorted
list that is merged into the main structure by VACUUM, by autovacuum's analyze, or when it
exceeds `gin_pending_list_limit` (4 MB). Searches must also scan the pending list, so a big
list slows reads, and the insert that triggers the merge is suddenly slow. For steady write
loads that is fine; for latency-sensitive inserts you can set `fastupdate = off` and pay the
cost evenly. PostgreSQL 18 can build GIN indexes in parallel, which helps when indexing a big
existing table. A **GiST** index on tsvector also works: smaller and faster to update, but
lossy (it must recheck every candidate row), so it is slower to search. GIN is the default
choice.
:::

### A complete search query

Putting it together: match with the index, rank, limit, then highlight only the rows shown.

```sql
CREATE TABLE articles (id int PRIMARY KEY, title text, body text);
INSERT INTO articles VALUES
 (1, 'Tracking your order',
     'Every order gets a tracking number once it ships. Use it to follow the parcel.'),
 (2, 'Returns and refunds',
     'You can return most products within 30 days. Refunds go back to your card.'),
 (3, 'Shipping times',
     'Orders ship within two days. Express shipping arrives the next day.'),
 (4, 'Paying by card',
     'We accept credit and debit cards. Your card is charged when the order ships.'),
 (5, 'Cancelling an order',
     'You can cancel an order until it has shipped. Cancelled orders are refunded.'),
 (6, 'Caring for your cast iron pan',
     'Dry the pan after washing and rub in a little oil.');
ALTER TABLE articles ADD COLUMN search tsvector GENERATED ALWAYS AS (
  setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
  setweight(to_tsvector('english', coalesce(body, '')), 'B')
) STORED;
CREATE INDEX articles_search_idx ON articles USING gin (search);

SELECT id, title,
       ts_headline('english', body, q,
                   'StartSel=«, StopSel=», MaxWords=10, MinWords=5') AS snippet
FROM (
  SELECT id, title, body, q, ts_rank(search, q, 32) AS rank
  FROM articles, websearch_to_tsquery('english', 'refund card') AS q
  WHERE search @@ q
  ORDER BY rank DESC
  LIMIT 10
) AS best
ORDER BY rank DESC;
```

```text
 id |        title        |             snippet
----+---------------------+----------------------------------
  2 | Returns and refunds | «Refunds» go back to your «card»
(1 row)
```

From Node.js the user's text is a normal query parameter. `websearch_to_tsquery` makes any
input safe to parse, and parameterization makes it safe from SQL injection:

```js
import pg from "pg";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

export async function searchArticles(text, limit = 10) {
  const { rows } = await pool.query(
    `SELECT id, title, ts_headline('english', body, q, 'StartSel=«, StopSel=»') AS snippet
       FROM (SELECT id, title, body, q, ts_rank(search, q, 32) AS rank
               FROM articles, websearch_to_tsquery('english', $1) AS q
              WHERE search @@ q
              ORDER BY rank DESC
              LIMIT $2) AS best
      ORDER BY rank DESC`,
    [text, limit],
  );
  return rows; // the frontend escapes snippet, then swaps « » for <mark></mark>
}
```

### Autocomplete with prefix queries

As the user types "canc", nothing matches yet with a normal query, because `canc` is not a
full lexeme. A prefix query matches every lexeme starting with it, and GIN supports it:

```sql
CREATE TABLE articles (id int PRIMARY KEY, title text);
INSERT INTO articles VALUES (1, 'Tracking your order'), (5, 'Cancelling an order'),
                            (7, 'Cancellation policy'), (8, 'Canvas bags');
SELECT id, title
FROM articles
WHERE to_tsvector('english', title) @@ to_tsquery('english', 'canc:*');
```

```text
 id |        title
----+---------------------
  5 | Cancelling an order
  7 | Cancellation policy
(2 rows)
```

To build that query from user input, keep only letters and digits from the last word, then add
`:*`: in SQL, `to_tsquery('english', regexp_replace($1, '[^[:alnum:]]', '', 'g') || ':*')`.
Note that the prefix is stemmed too ("cancelling:*" becomes `'cancel':*`).

## Accents: unaccent

:::eli10 Ignoring the little hats on letters
"café" and "cafe" are the same word to a person typing quickly on a phone. The unaccent
extension takes the little marks off letters so both spellings meet in the middle.
:::

The `unaccent` extension provides a function and a dictionary that strip diacritics. Plug it
into a custom configuration so that both documents and queries are folded the same way:

```sql
CREATE EXTENSION unaccent;
CREATE TEXT SEARCH CONFIGURATION english_unaccent (COPY = english);
ALTER TEXT SEARCH CONFIGURATION english_unaccent
  ALTER MAPPING FOR hword, hword_part, word WITH unaccent, english_stem;
SELECT to_tsvector('english', 'Crème brûlée café')          AS plain,
       to_tsvector('english_unaccent', 'Crème brûlée café') AS folded;
SELECT to_tsvector('english_unaccent', 'Crème brûlée café')
       @@ websearch_to_tsquery('english_unaccent', 'creme cafe') AS matches;
```

```text
             plain             |            folded
-------------------------------+------------------------------
 'brûlée':2 'café':3 'crème':1 | 'brule':2 'cafe':3 'creme':1
(1 row)

 matches
---------
 t
(1 row)
```

`unaccent` is a *filtering* dictionary: it changes the token and passes it on to the next
dictionary (`english_stem`) instead of stopping the chain.

:::warning unaccent() in an index needs a wrapper
The `unaccent()` function is marked STABLE, not IMMUTABLE (its rules file could change), so
`CREATE INDEX … (unaccent(name))` fails. The common fix is an immutable SQL wrapper that names
the dictionary explicitly: `CREATE FUNCTION f_unaccent(text) RETURNS text LANGUAGE sql
IMMUTABLE PARALLEL SAFE AS $$ SELECT public.unaccent('public.unaccent', $1) $$;`. Using the
configuration approach above inside a generated tsvector column also works, because a
configuration given by name is treated as immutable.
:::

## Fuzzy Matching with pg_trgm

:::eli10 Comparing words by their little pieces
Cut a word into overlapping three-letter pieces: "lamp" becomes "la", "lam", "amp", "mp". Two
words that share most of their pieces are probably the same word with a typo. "headfones" and
"headphones" share a lot of pieces even though one letter group is different.
:::

Full-text search matches whole lexemes, so a typo finds nothing. The `pg_trgm` extension
(Chapter 4 introduced its index support) compares strings by their **trigrams**:

```sql
CREATE EXTENSION pg_trgm;
SELECT show_trgm('lamp');
SELECT name, round(similarity(name, 'headfones')::numeric, 3) AS sim
FROM products ORDER BY sim DESC LIMIT 3;
SELECT name, round(word_similarity('keybord', name)::numeric, 3) AS word_sim
FROM products ORDER BY word_sim DESC LIMIT 3;
```

```text
          show_trgm
-----------------------------
 {"  l"," la",amp,lam,"mp "}
(1 row)

            name             |  sim
-----------------------------+-------
 Noise-Cancelling Headphones | 0.226
 Phone X                     | 0.059
 Webcam HD                   | 0.053
(3 rows)

        name         | word_sim
---------------------+----------
 Mechanical Keyboard |    0.625
 The Silent Harbor   |    0.125
 Chef's Knife        |    0.125
(3 rows)
```

- `similarity(a, b)` compares whole strings (0 to 1). "headfones" is short and the product
  name is long, so the score is modest.
- `word_similarity(needle, haystack)` finds the best-matching part of the longer string, which
  is usually what a search box needs. `strict_word_similarity` matches whole words only.
- Operators: `a % b` is true when `similarity` exceeds `pg_trgm.similarity_threshold` (0.3);
  `needle <% haystack` uses `pg_trgm.word_similarity_threshold` (0.6); `a <-> b` is the
  distance `1 - similarity`, for ordering.

```sql
CREATE EXTENSION pg_trgm;
SELECT name FROM products WHERE name % 'Wireles Mous';
SELECT name FROM products WHERE 'keybord' <% name;
SELECT name, round((name <-> 'blutooth speeker')::numeric, 3) AS distance
FROM products ORDER BY distance LIMIT 2;
```

```text
      name
----------------
 Wireless Mouse
(1 row)

        name
---------------------
 Mechanical Keyboard
(1 row)

       name        | distance
-------------------+----------
 Bluetooth Speaker |    0.478
 Stars Over Lisbon |    0.939
(2 rows)
```

### Indexing trigrams

A GIN trigram index speeds up `%`, `<%`, and also `LIKE` / `ILIKE` with leading wildcards and
regular expressions. A GiST trigram index additionally supports `ORDER BY name <-> 'text'`
(nearest-neighbour search) with an index scan:

```sql
CREATE EXTENSION pg_trgm;
CREATE TABLE catalog (id int PRIMARY KEY, name text NOT NULL);
INSERT INTO catalog
SELECT g, format('%s %s model %s',
                 (ARRAY['Steel','Oak','Glass','Cotton','Leather'])[1 + g % 5],
                 (ARRAY['Desk','Chair','Lamp','Shelf','Rug','Mug','Bag'])[1 + g % 7], g)
FROM generate_series(1, 100000) g;
INSERT INTO catalog VALUES (100001, 'Bamboo Cutting Board');
CREATE INDEX catalog_name_trgm ON catalog USING gin (name gin_trgm_ops);
ANALYZE catalog;
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF, BUFFERS OFF)
SELECT id, name FROM catalog WHERE name ILIKE '%cutting%';
SELECT id, name FROM catalog WHERE name % 'bambo cuting bord';
```

```text
                               QUERY PLAN
-------------------------------------------------------------------------
 Bitmap Heap Scan on catalog (actual rows=1.00 loops=1)
   Recheck Cond: (name ~~* '%cutting%'::text)
   Heap Blocks: exact=1
   ->  Bitmap Index Scan on catalog_name_trgm (actual rows=1.00 loops=1)
         Index Cond: (name ~~* '%cutting%'::text)
         Index Searches: 1
(6 rows)

   id   |         name
--------+----------------------
 100001 | Bamboo Cutting Board
(1 row)
```

The misspelled "bambo cuting bord" still finds "Bamboo Cutting Board" among 100,001 rows,
through the index.

### Combining full-text and fuzzy search

A common production pattern: run the precise full-text query first, and only if it returns
nothing, fall back to trigram suggestions ("Did you mean …?"):

```sql
CREATE EXTENSION pg_trgm;
WITH fts AS (
  SELECT name FROM products
  WHERE to_tsvector('english', name) @@ websearch_to_tsquery('english', 'mechanicl keybord')
)
SELECT name, 'match' AS kind FROM fts
UNION ALL
SELECT name, 'did you mean' FROM (
  SELECT name FROM products
  WHERE NOT EXISTS (SELECT 1 FROM fts)
    AND word_similarity('mechanicl keybord', name) > 0.4
  ORDER BY word_similarity('mechanicl keybord', name) DESC
  LIMIT 3
) AS suggestions;
```

```text
CREATE EXTENSION

        name         |     kind
---------------------+--------------
 Mechanical Keyboard | did you mean
(1 row)
```

:::tip Trigram or full-text?
Use **full-text search** for documents and prose: articles, descriptions, messages, where
stemming and ranking matter. Use **trigrams** for short strings people misspell: product
names, people's names, cities, SKUs, and for `ILIKE '%…%'` filters in admin screens. Many
search features use both.
:::

## When to Move to a Search Engine

:::eli10 A school library versus the city library
The school library (PostgreSQL search) is right inside your building, always up to date, and
good enough for most questions. The city library (a search engine) is a separate trip, but it
has special staff and tools for really big or tricky searches.
:::

PostgreSQL search has big advantages: no extra system, results are transactionally consistent
with your data (a new article is searchable the moment it commits), you can join search
results with permissions and other tables, and row-level security (Chapter 10) applies to
search too. It comfortably handles millions of documents.

Consider Elasticsearch, OpenSearch, Meilisearch, Typesense or a hosted search service when
you need:

| Need | Why PostgreSQL struggles |
|---|---|
| Best-in-class relevance (BM25, learning to rank, per-field boosts) | ts_rank is simpler; tuning is manual |
| Facets and counts over millions of matches, instantly | Counting all matches means reading them all |
| Typo tolerance, synonyms, "search as you type" out of the box | Possible with pg_trgm and dictionaries, but hand-built |
| Many languages with language detection | One configuration per row, chosen by you |
| Search traffic far larger than your write traffic | It competes with your OLTP workload on the same server |

A middle road exists too: extensions such as ParadeDB's `pg_search` add BM25 ranking inside
PostgreSQL (check that your managed provider supports them). If you do add a search engine,
PostgreSQL stays the source of truth and you sync changes with an outbox table or change data
capture; Volume 5, Chapter 7 covers search engines and syncing in depth.

## Practice

:::question Q1. What does this return?
```pgsql
SELECT to_tsvector('english', 'The cats are running') @@ to_tsquery('english', 'cat & run');
```
**Answer:** `t` (true). The document becomes `'cat':2 'run':4` ("The" and "are" are stop
words; "cats" and "running" are stemmed), and the query becomes `'cat' & 'run'`, so both
lexemes are present.
:::

:::question Q2. Why does a query using to_tsvector(body) without a configuration not use an index built on to_tsvector('english', body)?
**Answer:** The planner only uses an expression index when the query contains the same
expression. The one-argument form is a different (and non-immutable) function call that
depends on `default_text_search_config`, so it does not match the indexed expression. Always
write the configuration explicitly on both sides.
:::

:::question Q3. A user types: refund "credit card" -debit. Which function should turn this into a tsquery, and what does it produce?
**Answer:** `websearch_to_tsquery('english', …)`, which understands quotes and minus signs and
never raises a syntax error. It produces `'refund' & 'credit' <-> 'card' & !'debit'`.
:::

:::question Q4. What is the difference between ts_rank and ts_rank_cd?
**Answer:** `ts_rank` scores by the frequency of matching lexemes (weighted by A/B/C/D labels).
`ts_rank_cd` uses cover density: it also rewards query terms that appear close together, and it
needs positional information in the tsvector (it returns 0 for vectors stripped of positions).
:::

:::question Q5. Why should ts_headline run only on the final page of results?
**Answer:** It re-parses the original document text for every row it is applied to, which is
expensive. Rank and `LIMIT` first (in a subquery), then call `ts_headline` on the 10 or 20 rows
actually shown.
:::

:::question Q6. Which index helps WHERE name ILIKE '%cable%', and which helps ORDER BY name <-> 'cabel' LIMIT 5?
**Answer:** A trigram index helps both, with a difference: a GIN index with `gin_trgm_ops`
supports `LIKE`/`ILIKE`/regex and the `%` operators; ordering by distance (`<->`) with an index
scan needs a GiST index with `gist_trgm_ops`. A plain B-tree helps neither.
:::

:::question Q7. Why is a generated tsvector column usually better than an expression index?
**Answer:** Queries are shorter and cannot accidentally differ from the indexed expression,
and ranking (`ts_rank`, `ts_rank_cd`) reads the stored vector instead of recomputing
`to_tsvector` for every matching row. The cost is extra storage and work on each write.
:::

:::exercise Search the product reviews
The product team wants to find reviews that talk about sound or noise, ranked by relevance,
with the product name and a highlighted snippet. Words in the review comment are what matter.

Write a query over the sample shop database's `reviews` and `products` tables that finds
reviews matching "noise or loud", shows the product name, rating and a snippet with the match
in square brackets, best match first.

**Solution**

```sql
SELECT p.name AS product, r.rating,
       ts_headline('english', r.comment, q, 'StartSel=[, StopSel=]') AS snippet
FROM reviews r
JOIN products p ON p.id = r.product_id,
     websearch_to_tsquery('english', 'noise or loud') AS q
WHERE to_tsvector('english', coalesce(r.comment, '')) @@ q
ORDER BY ts_rank(to_tsvector('english', coalesce(r.comment, '')), q) DESC, r.id;
```

```text
           product           | rating |               snippet
-----------------------------+--------+--------------------------------------
 Noise-Cancelling Headphones |      5 | The [noise] cancelling is excellent.
 Mechanical Keyboard         |      3 | Too [loud] for the office.
(2 rows)
```

`coalesce` handles reviews without a comment (`to_tsvector(NULL)` is NULL, which never
matches). On a table this small an index is pointless; on a real review table you would add a
generated `search` column with a GIN index and rank on that column.
:::

:::exercise Build a weighted search for products
Customers search the catalog by product name and category. A match in the product name should
beat a match in the category name.

Build a search document for each product that weighs the product name as `A` and the category
name as `B` (use the `english` configuration for both). Because the category lives in another
table and generated columns cannot reference other tables, build the vector in the query.
Search for "knife or kitchen" and show name, category and rank, best first.

**Solution**

```sql
SELECT p.name, c.name AS category,
       round(ts_rank(doc, q)::numeric, 4) AS rank
FROM products p
LEFT JOIN categories c ON c.id = p.category_id
CROSS JOIN LATERAL (
  SELECT setweight(to_tsvector('english', p.name), 'A') ||
         setweight(to_tsvector('english', coalesce(c.name, '')), 'B') AS doc
) AS d,
     websearch_to_tsquery('english', 'knife or kitchen') AS q
WHERE doc @@ q
ORDER BY rank DESC, p.name;
```

```text
      name      |    category    |  rank
----------------+----------------+--------
 Chef's Knife   | Home & Kitchen | 0.4255
 Cast Iron Pan  | Home & Kitchen | 0.1216
 Coffee Grinder | Home & Kitchen | 0.1216
 Desk Lamp      | Home & Kitchen | 0.1216
(4 rows)
```

"Chef's Knife" matches in its own name (weight A) and its category (weight B), so it ranks
first. The other kitchen products match only through their category name (weight B) and tie
below it. In production you would keep a denormalized `search` column on `products`,
maintained by a trigger that also fires when a category is renamed (Volume 2, Chapter 11), and
index it with GIN.
:::

:::exercise Typo-tolerant customer lookup
Support agents look up customers by name while on the phone, and they often mishear the
spelling. Write a query that returns the three customers whose names best match the typed text
"Leam Obrian", with a similarity score, and make sure it would use an index on a large table.

**Solution**

```sql
CREATE EXTENSION pg_trgm;
CREATE INDEX customers_name_trgm ON customers USING gist (name gist_trgm_ops);
SELECT name, round(word_similarity('Leam Obrian', name)::numeric, 3) AS score
FROM customers
ORDER BY 'Leam Obrian' <<-> name
LIMIT 3;
```

```text
     name     | score
--------------+-------
 Liam O'Brien | 0.222
 Diana Lopez  | 0.143
 Ethan Brown  | 0.083
(3 rows)
```

`<<->` is the word-similarity distance (`1 - word_similarity`), and a GiST trigram index can
serve `ORDER BY … <<-> … LIMIT` as a nearest-neighbour index scan, so the query stays fast on
millions of customers. On 12 rows the planner will still choose a sequential scan, which is
correct. The apostrophe in "O'Brien" does not matter: trigrams are built from alphanumeric
words only.
:::

:::remember
- LIKE '%word%' has no stemming, no ranking and no B-tree support; full-text search fixes all
  three.
- to_tsvector turns text into lexemes with positions; a tsquery combines lexemes with &, |, !,
  <-> and :*; @@ tests a match.
- Use websearch_to_tsquery for user input: it understands quotes, or and minus and never throws.
- Always pass the configuration explicitly; use english-style configurations for prose and
  simple for codes and names.
- Store a weighted tsvector in a generated column, index it with GIN, rank with ts_rank or
  ts_rank_cd, and call ts_headline only on the rows you display.
- unaccent folds accents; plug it into a custom configuration so documents and queries agree.
- pg_trgm adds typo tolerance and indexes ILIKE '%…%'; GIN for filtering, GiST for ordering by
  distance.
- PostgreSQL search is consistent with your data and enough for most apps; add a dedicated
  engine for BM25-quality relevance, facets at scale or heavy search traffic.
:::
