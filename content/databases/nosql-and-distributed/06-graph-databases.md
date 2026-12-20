# Graph Databases

:::goals
- Describe the property graph model: nodes, labels, relationships and properties
- Write Cypher with MATCH, CREATE, MERGE, SET, WITH, aggregation and variable-length paths
- Model the shop data as a graph and answer "customers who bought this also bought" in Cypher and SQL
- Answer graph questions in PostgreSQL with `WITH RECURSIVE`: hierarchies, friends of friends, shortest paths and connected components
- Explain index-free adjacency, why deep joins get expensive, and the supernode problem
- Recognise graph use cases: recommendations, fraud rings, access control and knowledge graphs
- Decide when a graph database is worth adding and when recursive SQL is enough
:::

## Thinking in Graphs

:::eli10 Pins and strings on a corkboard
Imagine a corkboard with a pin for every person in your class, and a piece of string between
any two people who are friends. To find "friends of my friends", you put your finger on your pin
and follow the strings out, then follow the strings from those pins. You never look at the whole
list of everyone in the school; you just follow strings. A graph database stores data as pins
and strings, and its queries follow strings.
:::

Relational databases store relationships **implicitly**: a foreign key value in one row matches a
primary key in another, and the database works out the connection at query time with a join.
Graph databases store relationships **explicitly** as first-class records that point directly at
the things they connect.

That difference barely matters for one hop ("the customer of this order"). It matters a lot for
questions that hop many times, or hop an unknown number of times:

- Who are my friends' friends who live in my city?
- Which accounts are connected to this fraudulent account through shared phones, cards or
  addresses, at any distance?
- Can user U read document D, given nested groups, folders and shares?
- What is the shortest chain of connections between two people?

These are **traversals**: start somewhere, follow relationships, repeat. Graph databases are
built for exactly this.

## The Property Graph Model

The most common graph model is the **labeled property graph**, used by Neo4j, Memgraph, Amazon
Neptune (openCypher), and the ISO **GQL** standard (published in 2024):

- **Nodes** are the things: a customer, a product, an account. A node has one or more
  **labels** (`:Customer`, `:Product`), like a table name.
- **Relationships** connect two nodes. Each has exactly one **type** (`:PLACED`, `:FOLLOWS`) and a
  **direction** (from a start node to an end node). You can traverse them either way.
- Both nodes and relationships have **properties**: key-value pairs such as `name: "Asha"` or
  `since: 2023`.

Here is the shop database drawn as a graph:

```mermaid
flowchart LR
  C["Customer: Asha Patel"] -->|"PLACED"| O["Order 1"]
  O -->|"CONTAINS qty 1"| P1["Product: Laptop Pro 14"]
  O -->|"CONTAINS qty 2"| P2["Product: USB-C Cable"]
  P1 -->|"IN_CATEGORY"| CAT["Category: Laptops"]
  CAT -->|"CHILD_OF"| E["Category: Electronics"]
  C -->|"REVIEWED rating 5"| P1
```

Notice what disappeared: the `order_items` junction table became `CONTAINS` relationships with a
`qty` property, and the `reviews` table became `REVIEWED` relationships with a `rating`. In a
graph, a many-to-many table with attributes is simply a relationship with properties.

:::note RDF is the other graph model
**RDF** (Resource Description Framework) stores everything as subject–predicate–object
**triples** (`<asha> <bought> <laptop>`), queried with **SPARQL**. It comes from the semantic web
and is common in knowledge graphs, life sciences and public data (Wikidata). Amazon Neptune
supports both models. This chapter uses property graphs and Cypher, which most application
developers meet first.
:::

## Cypher Basics

**Cypher** is Neo4j's query language, also implemented by Memgraph, Neptune (as openCypher),
Apache AGE for PostgreSQL and others, and it heavily shaped GQL. Its core idea is **ASCII-art
patterns**: `(node)` in parentheses, `-[relationship]->` as arrows.

```text
(c:Customer {name: "Asha Patel"})-[:PLACED]->(o:Order)-[:CONTAINS]->(p:Product)
 └ a node with label and property   └ a typed, directed relationship
```

To try it, run Neo4j locally and open the browser UI at `http://localhost:7474`:

```bash
docker run -d --name neo4j -p 7474:7474 -p 7687:7687 -e NEO4J_AUTH=neo4j/password123 neo4j:5
```

Neo4j now uses calendar version numbers (2025.x releases follow the 5.x line); the Cypher in this
chapter works on Neo4j 5 and later.

### Creating data: CREATE and MERGE

```cypher
CREATE (a:Customer {id: 1, name: "Asha Patel", city: "Mumbai"})
CREATE (p:Product {id: 1, name: "Laptop Pro 14", price: 1499.00})
CREATE (o:Order {id: 1, status: "delivered", orderedAt: datetime("2025-01-05T10:15:00Z")})
CREATE (a)-[:PLACED]->(o)
CREATE (o)-[:CONTAINS {qty: 1, unitPrice: 1499.00}]->(p)
```

`CREATE` always creates, even if an identical node exists. **`MERGE`** means "find this pattern,
or create it if it doesn't exist", the upsert of graphs:

```cypher
MERGE (c:Customer {id: 2})
  ON CREATE SET c.name = "Ben Carter", c.city = "London"
  ON MATCH  SET c.lastSeen = datetime()
WITH c
MATCH (p:Product {id: 10})
MERGE (c)-[r:REVIEWED]->(p)
SET r.rating = 5
```

:::warning MERGE matches the whole pattern
`MERGE (a:Customer {id: 1})-[:PLACED]->(o:Order {id: 99})` looks for that **entire** pattern. If
customer 1 exists but the relationship doesn't, it creates a **new** customer node along with the
order, giving you a duplicate. MERGE each node on its own key first, then MERGE the relationship
between the bound variables, as in the example above. And back every MERGE key with a uniqueness
constraint so duplicates are impossible:

```cypher
CREATE CONSTRAINT customer_id IF NOT EXISTS
FOR (c:Customer) REQUIRE c.id IS UNIQUE;
```
:::

### Reading data: MATCH, WHERE, RETURN

```cypher
MATCH (c:Customer)-[:PLACED]->(o:Order)-[:CONTAINS]->(p:Product)
WHERE c.city = "Mumbai" AND o.status <> "cancelled"
RETURN c.name AS customer, p.name AS product, o.id AS orderId
ORDER BY orderId
LIMIT 5
```

`MATCH` describes the pattern to find, `WHERE` filters, `RETURN` shapes the output (like
`SELECT`). Variables (`c`, `o`, `p`) bind to the matched nodes. Other clauses:

| Cypher | Does | SQL feeling |
|---|---|---|
| `OPTIONAL MATCH` | Match if possible, else `null` | `LEFT JOIN` |
| `WITH` | Pipe results into the next part of the query | A CTE or subquery |
| `count()`, `sum()`, `avg()`, `collect()` | Aggregation (grouping is implicit by the other returned values) | `GROUP BY` + aggregates, `array_agg` |
| `SET`, `REMOVE` | Change properties or labels | `UPDATE` |
| `DELETE`, `DETACH DELETE` | Delete; `DETACH` also removes the node's relationships | `DELETE` (+ cascade) |
| `UNWIND` | Turn a list into rows | `unnest()` |
| `$param` | Query parameter | `$1` placeholders |

Aggregation has no `GROUP BY`: any returned non-aggregated expression becomes a grouping key.

```cypher
MATCH (c:Customer)-[:PLACED]->(o:Order)
WHERE o.status <> "cancelled"
RETURN c.name AS customer, count(o) AS orders, collect(o.id) AS orderIds
ORDER BY orders DESC
LIMIT 3
```

### Paths and variable-length relationships

This is where Cypher shines. `-[:REPORTS_TO*1..]->` means "follow one or more `REPORTS_TO`
relationships". With the shop's employees as `(:Employee)-[:REPORTS_TO]->(:Employee)`:

```cypher
// Everyone in Maya's organisation, with their distance from her
MATCH path = (e:Employee)-[:REPORTS_TO*1..]->(boss:Employee {name: "Maya Singh"})
RETURN e.name AS employee, length(path) AS levelsBelow
ORDER BY levelsBelow, employee
```

Bounds work like `*1..3` (one to three hops), `*2` (exactly two) or `*` (any number, use with
care). Neo4j 5 also supports **quantified path patterns**, closer to GQL:
`(e)-[:REPORTS_TO]->{1,3}(boss)`.

Shortest paths:

```cypher
MATCH p = shortestPath(
  (a:Person {name: "Asha"})-[:KNOWS*..6]-(b:Person {name: "Hana"})
)
RETURN [n IN nodes(p) | n.name] AS chain, length(p) AS hops
```

The relationship pattern `-[:KNOWS*..6]-` has no arrow, so it is traversed in both directions.
(Newer Neo4j versions also accept the GQL form `MATCH p = SHORTEST 1 (a)-[:KNOWS]-+(b)`.)

## The Same Questions in Recursive SQL

Everything above can be answered in PostgreSQL. Joins handle fixed-length paths; `WITH RECURSIVE`
(Volume 2, Chapter 1) handles variable-length ones. Running these side by side is the best way to
feel where each tool is strong.

### Fixed hops: "customers who bought this also bought"

A classic recommendation: for people who bought the USB-C Cable, which other products did they
buy? In Cypher, the pattern reads like the sentence:

```cypher
MATCH (p:Product {name: "USB-C Cable"})<-[:CONTAINS]-(o1:Order)<-[:PLACED]-(c:Customer)
MATCH (c)-[:PLACED]->(o2:Order)-[:CONTAINS]->(other:Product)
WHERE other <> p AND o1.status <> "cancelled" AND o2.status <> "cancelled"
RETURN other.name AS product, count(DISTINCT c) AS sharedBuyers
ORDER BY sharedBuyers DESC, product
LIMIT 5
```

```text
+------------------------------------------+
| product                     | sharedBuyers |
+------------------------------------------+
| "Bluetooth Speaker"         | 2            |
| "Laptop Pro 14"             | 2            |
| "Learning SQL Step by Step" | 2            |
| "Chef's Knife"              | 1            |
| "Coffee Grinder"            | 1            |
+------------------------------------------+
5 rows
```

That is what Neo4j returns for the shop data loaded as a graph (the SQL below produces the same
rows from the same data). In SQL, each arrow is a join:

```sql
SELECT p2.name AS product, count(DISTINCT o1.customer_id) AS shared_buyers
FROM products p1
JOIN order_items a ON a.product_id = p1.id
JOIN orders o1     ON o1.id = a.order_id AND o1.status <> 'cancelled'
JOIN orders o2     ON o2.customer_id = o1.customer_id AND o2.status <> 'cancelled'
JOIN order_items b ON b.order_id = o2.id
JOIN products p2   ON p2.id = b.product_id
WHERE p1.name = 'USB-C Cable' AND p2.id <> p1.id
GROUP BY p2.name
ORDER BY shared_buyers DESC, product
LIMIT 5;
```

```text
          product          | shared_buyers
---------------------------+---------------
 Bluetooth Speaker         |             2
 Laptop Pro 14             |             2
 Learning SQL Step by Step |             2
 Chef's Knife              |             1
 Coffee Grinder            |             1
(5 rows)
```

For a fixed, small number of hops, SQL is perfectly good, and PostgreSQL with indexes on the join
columns runs this fast on large data too.

### Unknown depth: an org chart

"Everyone under Maya, at any depth" needs recursion, because you don't know how deep the tree is:

```sql
WITH RECURSIVE org AS (
  SELECT id, name, 0 AS depth, name::text AS chain
  FROM employees WHERE name = 'Maya Singh'
  UNION ALL
  SELECT e.id, e.name, org.depth + 1, org.chain || ' > ' || e.name
  FROM employees e
  JOIN org ON e.manager_id = org.id
)
SELECT depth AS levels_below, name, chain
FROM org
WHERE depth > 0
ORDER BY depth, name;
```

```text
 levels_below |     name     |                         chain
--------------+--------------+-------------------------------------------------------
            1 | Daniel Park  | Maya Singh > Daniel Park
            1 | Omar Haddad  | Maya Singh > Omar Haddad
            1 | Priya Nair   | Maya Singh > Priya Nair
            2 | Grace Lee    | Maya Singh > Priya Nair > Grace Lee
            2 | Lucas Martin | Maya Singh > Omar Haddad > Lucas Martin
            2 | Noah Kim     | Maya Singh > Omar Haddad > Noah Kim
            3 | Aiko Tanaka  | Maya Singh > Omar Haddad > Lucas Martin > Aiko Tanaka
            3 | Emma Wilson  | Maya Singh > Priya Nair > Grace Lee > Emma Wilson
            3 | Ravi Kumar   | Maya Singh > Priya Nair > Grace Lee > Ravi Kumar
            3 | Sofia Rossi  | Maya Singh > Omar Haddad > Lucas Martin > Sofia Rossi
            3 | Tom Becker   | Maya Singh > Omar Haddad > Lucas Martin > Tom Becker
(11 rows)
```

This matches the Cypher `REPORTS_TO*1..` query: the anchor member is the start node, and each
recursive step follows one more relationship.

### A social graph: friends of friends

Graphs that aren't trees (people follow each other, cycles exist) are usually stored in SQL as an
**edges table**. Here, a small friendship graph among ten people. Friendship is mutual, so each
edge is stored once and the queries follow it both ways:

```sql
-- db: empty
CREATE TABLE people (id int PRIMARY KEY, name text NOT NULL);
CREATE TABLE friendships (a int REFERENCES people, b int REFERENCES people,
                          PRIMARY KEY (a, b), CHECK (a < b));
INSERT INTO people VALUES (1,'Asha'),(2,'Ben'),(3,'Chen'),(4,'Diana'),(5,'Ethan'),
  (6,'Fatima'),(7,'George'),(8,'Hana'),(9,'Ivan'),(10,'Julia');
INSERT INTO friendships VALUES (1,2),(1,3),(2,4),(3,4),(4,5),(5,8),(2,6),(6,7),(7,8),(9,10);

-- A view that lists every edge in both directions
CREATE VIEW knows AS SELECT a AS src, b AS dst FROM friendships
                     UNION ALL SELECT b, a FROM friendships;

-- Friends of Asha's friends who are not already her friends (and not Asha)
SELECT DISTINCT p.name AS suggestion, count(*) AS mutual_friends
FROM knows f1
JOIN knows f2 ON f2.src = f1.dst
JOIN people p ON p.id = f2.dst
WHERE f1.src = 1
  AND f2.dst <> 1
  AND f2.dst NOT IN (SELECT dst FROM knows WHERE src = 1)
GROUP BY p.name
ORDER BY mutual_friends DESC, suggestion;
```

```text
 suggestion | mutual_friends
------------+----------------
 Diana      |              2
 Fatima     |              1
(2 rows)
```

Diana is friends with both Ben and Chen, so she has two mutual friends with Asha: a strong
suggestion. This is the "People you may know" feature in its simplest form.

### Shortest path with WITH RECURSIVE

To find the shortest chain from Asha to Hana, explore outward breadth-first, carry the path as an
array, and refuse to revisit a person already on the path (cycle prevention):

```sql
-- db: empty
CREATE TABLE people (id int PRIMARY KEY, name text NOT NULL);
CREATE TABLE friendships (a int, b int, PRIMARY KEY (a, b));
INSERT INTO people VALUES (1,'Asha'),(2,'Ben'),(3,'Chen'),(4,'Diana'),(5,'Ethan'),
  (6,'Fatima'),(7,'George'),(8,'Hana'),(9,'Ivan'),(10,'Julia');
INSERT INTO friendships VALUES (1,2),(1,3),(2,4),(3,4),(4,5),(5,8),(2,6),(6,7),(7,8),(9,10);
CREATE VIEW knows AS SELECT a AS src, b AS dst FROM friendships
                     UNION ALL SELECT b, a FROM friendships;

WITH RECURSIVE walk AS (
  SELECT 1 AS person, ARRAY[1] AS path
  UNION ALL
  SELECT k.dst, w.path || k.dst
  FROM walk w
  JOIN knows k ON k.src = w.person
  WHERE k.dst <> ALL (w.path)          -- never revisit someone on this path
    AND cardinality(w.path) < 6        -- depth limit, like *..6
)
SELECT cardinality(path) - 1 AS hops,
       (SELECT string_agg(p.name, ' > ' ORDER BY i)
        FROM unnest(path) WITH ORDINALITY AS u(id, i) JOIN people p ON p.id = u.id) AS chain
FROM walk
WHERE person = 8
ORDER BY hops, chain
LIMIT 3;
```

```text
 hops |                chain
------+-------------------------------------
    4 | Asha > Ben > Diana > Ethan > Hana
    4 | Asha > Ben > Fatima > George > Hana
    4 | Asha > Chen > Diana > Ethan > Hana
(3 rows)
```

It works, and it shows the weakness too: the recursive query enumerates **every simple path** up to
the depth limit before picking the shortest. On a real social network (millions of people, hundreds
of friends each), that explodes. A graph database's shortest-path algorithm runs a bidirectional
breadth-first search that stops as soon as the two frontiers meet. The same algorithm in plain
JavaScript:

```js
// Breadth-first search: visits each person at most once, stops at the target.
const edges = [[1,2],[1,3],[2,4],[3,4],[4,5],[5,8],[2,6],[6,7],[7,8],[9,10]];
const names = { 1: "Asha", 2: "Ben", 3: "Chen", 4: "Diana", 5: "Ethan",
                6: "Fatima", 7: "George", 8: "Hana", 9: "Ivan", 10: "Julia" };
const adj = new Map();
for (const [a, b] of edges) {
  if (!adj.has(a)) adj.set(a, []);
  if (!adj.has(b)) adj.set(b, []);
  adj.get(a).push(b);
  adj.get(b).push(a);
}

function shortestPath(from, to) {
  const prev = new Map([[from, null]]);
  const queue = [from];
  let visited = 0;
  while (queue.length) {
    const node = queue.shift();
    visited++;
    if (node === to) break;
    for (const next of adj.get(node) ?? []) {
      if (!prev.has(next)) { prev.set(next, node); queue.push(next); }
    }
  }
  if (!prev.has(to)) return { path: null, visited };
  const path = [];
  for (let n = to; n !== null; n = prev.get(n)) path.unshift(names[n]);
  return { path: path.join(" > "), visited };
}

console.log(shortestPath(1, 8));
console.log(shortestPath(1, 10));
```

```text
{ path: 'Asha > Ben > Diana > Ethan > Hana', visited: 8 }
{ path: null, visited: 8 }
```

Asha and Julia are in different **connected components** (Julia only knows Ivan), so there is no
path at all.

### Connected components: finding fraud rings

Fraud teams look for clusters of accounts linked by shared attributes: the same device, card,
phone or address. Each cluster is a **connected component** of the graph. In SQL, label every
account with the smallest account id it can reach:

```sql
-- db: empty
CREATE TABLE account_links (account_id int, attr text);   -- account used this device/card
INSERT INTO account_links VALUES
  (101, 'device:A'), (102, 'device:A'), (102, 'card:7'), (103, 'card:7'),
  (104, 'phone:555'), (105, 'phone:555'), (106, 'device:Z');

-- Two accounts are connected if they share any attribute
CREATE VIEW account_edges AS
SELECT DISTINCT x.account_id AS src, y.account_id AS dst
FROM account_links x
JOIN account_links y ON x.attr = y.attr AND x.account_id <> y.account_id;

WITH RECURSIVE reach AS (
  SELECT DISTINCT account_id AS start, account_id AS node FROM account_links
  UNION
  SELECT r.start, e.dst FROM reach r JOIN account_edges e ON e.src = r.node
)
SELECT min(start) AS ring, array_agg(DISTINCT node ORDER BY node) AS accounts
FROM (SELECT node, min(start) AS start FROM reach GROUP BY node) labelled
GROUP BY start
ORDER BY ring;
```

```text
 ring |   accounts
------+---------------
  101 | {101,102,103}
  104 | {104,105}
  106 | {106}
(3 rows)
```

Accounts 101, 102 and 103 form one ring even though 101 and 103 share nothing directly: 101 shares
a device with 102, and 102 shares a card with 103. `UNION` (not `UNION ALL`) removes duplicate rows,
so the recursion stops when no new `(start, node)` pairs appear. Graph databases ship this as a
built-in algorithm (weakly connected components in Neo4j's Graph Data Science library), along with
PageRank, community detection, similarity and centrality algorithms.

## Under the Hood: Index-Free Adjacency

:::eli10 Walking the strings vs looking things up in a phone book
To find a friend's friend on the corkboard, you just slide your finger along the string: one move
per friend. In a relational database, every hop is like looking up a name in a giant phone book.
The phone book is fast (it's sorted), but you open it again for every single hop, and the bigger
the phone book, the longer each look-up takes.
:::

Native graph databases like Neo4j use **index-free adjacency**: each node record stores direct
pointers to its relationship records, and each relationship points to its start and end nodes. A
traversal follows pointers, so the cost of one hop is proportional to the number of relationships
**of that node**, not to the size of the whole graph.

A relational join finds neighbours with an index lookup: O(log n) in the size of the table per
hop, plus the work of building intermediate result sets. For one or two hops that is negligible.
For six hops across a social network, intermediate results multiply: 200 friends each means 200,
40,000, 8 million, 1.6 billion candidate rows by hop four. A graph engine has the same fan-out
problem in theory, but it traverses lazily, prunes with filters as it goes, deduplicates visited
nodes and stops early, which is much easier when the engine knows it is walking a graph.

:::warning Supernodes
A **supernode** is a node with an enormous number of relationships: a celebrity with 50 million
followers, a "country: USA" node, a shared office Wi-Fi device in a fraud graph. Any traversal
that passes through it has to consider millions of edges, and it rarely means anything (sharing a
country with someone is not a real connection). Mitigations: don't model low-value attributes as
nodes, filter by relationship type and direction, put limits on traversals, or split the
supernode (followers by year, for example).
:::

:::concept Graph databases and the rest of the system
Graph databases are usually **not** the system of record for everything. A common setup keeps
customers, orders and accounts in PostgreSQL, streams changes (change data capture) into a graph
database, and uses the graph for the traversal-heavy features: recommendations, fraud detection,
permissions checks. Neo4j does support ACID transactions, so it can be a primary store, but
reporting, accounting and bulk analytics are usually easier in SQL. Scaling writes horizontally is
also harder for graphs than for key-value stores, because cutting a graph across machines means
many traversals cross machine boundaries.
:::

## Graph Use Cases

| Use case | The graph | A typical query |
|---|---|---|
| Recommendations | Users, items, purchases, views, ratings | "People who bought X also bought…", collaborative filtering |
| Fraud detection | Accounts, devices, cards, IPs, addresses | Rings of accounts linked through shared identifiers |
| Access control (ReBAC) | Users, groups, folders, documents, roles | "Can user U view document D through any group or share?" |
| Knowledge graphs | Entities and typed facts | "Drugs that target proteins linked to disease Y" |
| GraphRAG for AI apps | Entities extracted from documents | Retrieve connected facts to ground an LLM answer (Chapter 7) |
| IT and network operations | Services, hosts, dependencies | "What breaks if this database goes down?" (impact analysis) |
| Supply chain | Suppliers, parts, factories, routes | "Which products depend on a supplier in region R?" |
| Social networks | People, follows, groups | Friends of friends, influencers, communities |

Access control deserves a closer look, because many apps grow into it. Google's **Zanzibar** paper
describes authorization as relationship tuples (`doc:readme#viewer@group:eng#member`), and open
source systems such as OpenFGA and SpiceDB implement it. Checking a permission is a graph traversal:
user → member of group → group is viewer of folder → folder is parent of document. Whether you use
one of those systems, a graph database or recursive SQL, the model is a graph.

## When a Graph Database Is Worth It

| Use a graph database when… | Stay with PostgreSQL when… |
|---|---|
| Queries routinely traverse **many or variable** hops on large, highly connected data | Paths are short and fixed (1–3 joins) |
| Relationship patterns are the product (recommendations, fraud, network analysis) | Relationships support the product but aren't the core query |
| You need graph algorithms (PageRank, communities, centrality, path finding) at scale | A recursive CTE over a modest hierarchy (org charts, categories, comments) is fast enough |
| The schema of relationships changes often and is explored interactively | Data is mostly tabular with reports and aggregates |
| Interactive latency matters for deep traversals | Batch analysis is fine (run it in a warehouse or a graph library offline) |

PostgreSQL also has middle grounds: `ltree` and closure tables for hierarchies (Volume 2,
Chapter 8), recursive CTEs with the `CYCLE` clause, and the **Apache AGE** extension, which adds
Cypher queries on top of PostgreSQL tables.

## Practice

:::question Q1. What are the four parts of the property graph model?
**Answer:** Nodes (entities), labels (node types such as `:Customer`), relationships (typed,
directed connections between two nodes such as `:PLACED`), and properties (key-value data on both
nodes and relationships, such as `name` or `qty`).
:::

:::question Q2. How does a many-to-many junction table with extra columns (like `order_items`) look in a graph?
**Answer:** It becomes a relationship between the two nodes, carrying the extra columns as
relationship properties: `(:Order)-[:CONTAINS {qty: 2, unitPrice: 12.99}]->(:Product)`. There is no
separate node or table for the link.
:::

:::question Q3. Customer 1 exists. What does `MERGE (c:Customer {id: 1})-[:PLACED]->(o:Order {id: 99})` do if that relationship doesn't exist yet?
**Answer:** MERGE matches the whole pattern. Because the full pattern doesn't exist, it creates all
of it, including a **new** `Customer {id: 1}` node, producing a duplicate customer (or failing if a
uniqueness constraint exists). Correct form: `MERGE (c:Customer {id: 1}) MERGE (o:Order {id: 99})
MERGE (c)-[:PLACED]->(o)`.
:::

:::question Q4. What does `-[:REPORTS_TO*1..3]->` mean, and how do you write the same in SQL?
**Answer:** Follow between one and three `REPORTS_TO` relationships in the given direction. In SQL,
use `WITH RECURSIVE`: an anchor row for the start node, a recursive step that joins one more level
and increments a depth counter, and a condition `depth < 3` in the recursive step (filtering
`depth >= 1` in the final select).
:::

:::question Q5. In the shortest-path SQL, what is the purpose of `k.dst <> ALL (w.path)` and of the depth limit?
**Answer:** `k.dst <> ALL (w.path)` stops a path from revisiting a person already on it, which
prevents infinite loops around cycles (Asha → Ben → Diana → Chen → Asha…). The depth limit bounds
the search, because even without cycles the number of simple paths grows exponentially with depth.
:::

:::question Q6. What is index-free adjacency, and why does it help deep traversals?
**Answer:** Each node stores direct references to its relationships, which point to neighbouring
nodes, so a traversal follows pointers instead of doing an index lookup per hop. The cost of a hop
depends on that node's number of relationships, not on the total graph size, so deep traversals
over big graphs stay local and predictable.
:::

:::question Q7. What is a supernode and how can you limit its impact?
**Answer:** A node with a huge number of relationships (a celebrity account, a "country" node, a
shared device). Traversals through it explode in cost and usually produce meaningless connections.
Limit it by not modelling low-value attributes as nodes, filtering on relationship type and
direction, capping traversal fan-out, or splitting the node (for example by time).
:::

:::question Q8. Your app has an org chart of 2,000 employees and a category tree of 300 categories. Do you need a graph database?
**Answer:** No. These are small hierarchies that recursive CTEs (or `ltree`/closure tables) in
PostgreSQL handle in milliseconds, with all the benefits of one database. A graph database becomes
worth it for large, highly connected data with deep or variable traversals at interactive speed,
or heavy use of graph algorithms.
:::

:::exercise Who can see this document?
A document-sharing app stores memberships and shares as relationships: users are members of
groups, groups can be members of other groups, and a document is shared with a user or a group.
Write a PostgreSQL query that returns every user who can view document `doc-1`, through any depth
of nested groups. Then write the Cypher version.

**Solution**

```sql
-- db: empty
-- members: user:x or group:y is a member of group grp
CREATE TABLE members (member text, grp text);
CREATE TABLE shares  (doc text, grantee text);   -- doc shared with user:x or group:y
INSERT INTO members VALUES
  ('user:asha', 'group:eng'), ('user:ben', 'group:eng'),
  ('group:eng', 'group:staff'), ('user:chen', 'group:staff'),
  ('user:diana', 'group:sales');
INSERT INTO shares VALUES ('doc-1', 'group:staff'), ('doc-1', 'user:ethan');

WITH RECURSIVE grantees AS (
  SELECT grantee AS who FROM shares WHERE doc = 'doc-1'
  UNION
  SELECT m.member FROM members m JOIN grantees g ON m.grp = g.who
)
SELECT who AS can_view FROM grantees
WHERE who LIKE 'user:%'
ORDER BY who;
```

```text
  can_view
------------
 user:asha
 user:ben
 user:chen
 user:ethan
(4 rows)
```

The recursion walks **down** from the grantees: the document is shared with `group:staff`, whose
members include `group:eng`, whose members include Asha and Ben. Diana's group was never shared, so
she is excluded. The same in Cypher:

```cypher
MATCH (d:Document {id: "doc-1"})<-[:CAN_VIEW]-(g)
MATCH (u:User)-[:MEMBER_OF*0..]->(g)
RETURN DISTINCT u.name AS canView
ORDER BY canView
```

`*0..` allows zero hops, so a user shared directly (Ethan) matches too. For a single permission
check ("can Asha view doc-1?") you would start from Asha and stop at the first path found, which
graph databases and Zanzibar-style systems do very quickly.
:::

:::exercise Category breadcrumbs and product counts
The shop's product pages show a breadcrumb such as "Electronics > Accessories > Audio", and the
category menu shows how many products each top-level category contains, including all
sub-categories. Using the sample shop database, write one query for the breadcrumb of every
category and one for product counts per top-level category.

**Solution**

```sql
WITH RECURSIVE crumbs AS (
  SELECT id, name, parent_id, name::text AS breadcrumb, id AS top_id
  FROM categories WHERE parent_id IS NULL
  UNION ALL
  SELECT c.id, c.name, c.parent_id, cr.breadcrumb || ' > ' || c.name, cr.top_id
  FROM categories c JOIN crumbs cr ON c.parent_id = cr.id
)
SELECT id, breadcrumb FROM crumbs ORDER BY breadcrumb;
```

```text
 id |            breadcrumb
----+-----------------------------------
  2 | Books
  8 | Books > Fiction
  7 | Books > Programming
  1 | Electronics
  6 | Electronics > Accessories
  9 | Electronics > Accessories > Audio
  4 | Electronics > Laptops
  5 | Electronics > Phones
  3 | Home & Kitchen
(9 rows)
```

```sql
WITH RECURSIVE tree AS (
  SELECT id, id AS top_id FROM categories WHERE parent_id IS NULL
  UNION ALL
  SELECT c.id, t.top_id FROM categories c JOIN tree t ON c.parent_id = t.id
)
SELECT top.name AS top_category, count(p.id) AS products
FROM tree
JOIN categories top ON top.id = tree.top_id
LEFT JOIN products p ON p.category_id = tree.id
GROUP BY top.name
ORDER BY products DESC, top_category;
```

```text
  top_category  | products
----------------+----------
 Electronics    |       10
 Books          |        5
 Home & Kitchen |        4
(3 rows)
```

Carrying `top_id` down the recursion labels every category with its root, so the count includes
Audio products under Electronics. In Cypher the second query is
`MATCH (top:Category)<-[:CHILD_OF*0..]-(c:Category)<-[:IN_CATEGORY]-(p:Product)
WHERE NOT (top)-[:CHILD_OF]->() RETURN top.name, count(p)`.
:::

:::exercise Recommend by ratings, not just purchases
The product team wants better recommendations: for a given customer, suggest products that were
rated 4 or 5 by other customers who also rated 4 or 5 at least one product this customer rated 4 or
5, excluding products the customer already reviewed. Write it for customer 11 (Kiran Rao) in SQL on
the shop data, then sketch the Cypher.

**Solution**

```sql
SELECT p.name AS suggestion, count(DISTINCT other.customer_id) AS similar_customers,
       round(avg(other.rating), 1) AS avg_rating
FROM reviews mine
JOIN reviews peer  ON peer.product_id = mine.product_id
                  AND peer.customer_id <> mine.customer_id AND peer.rating >= 4
JOIN reviews other ON other.customer_id = peer.customer_id AND other.rating >= 4
JOIN products p    ON p.id = other.product_id
WHERE mine.customer_id = 11 AND mine.rating >= 4
  AND other.product_id NOT IN (SELECT product_id FROM reviews WHERE customer_id = 11)
GROUP BY p.name
ORDER BY similar_customers DESC, avg_rating DESC, suggestion;
```

```text
     suggestion      | similar_customers | avg_rating
---------------------+-------------------+------------
 Mechanical Keyboard |                 1 |        4.0
 USB-C Cable         |                 1 |        4.0
(2 rows)
```

Kiran rated both laptops 4. Asha also rated the Laptop Pro 14 highly and liked the USB-C Cable;
Ethan loved the Laptop Air 13 and liked the Mechanical Keyboard. So those two products are suggested. The Cypher version reads as one pattern:

```cypher
MATCH (me:Customer {id: 11})-[r1:REVIEWED]->(:Product)<-[r2:REVIEWED]-(peer:Customer)
WHERE r1.rating >= 4 AND r2.rating >= 4
MATCH (peer)-[r3:REVIEWED]->(rec:Product)
WHERE r3.rating >= 4 AND NOT (me)-[:REVIEWED]->(rec)
RETURN rec.name AS suggestion, count(DISTINCT peer) AS similarCustomers
ORDER BY similarCustomers DESC
```

With 18 reviews, the SQL is instant. With hundreds of millions of ratings and a need for real-time
answers, this three-hop pattern is where a graph database (or a precomputed recommendation table)
earns its place.
:::

:::remember
- A property graph has nodes with labels, typed directed relationships, and properties on both.
  Junction tables become relationships with properties.
- Cypher describes patterns as ASCII art: `(a:Label)-[:TYPE]->(b)`. MATCH finds, CREATE creates,
  MERGE finds-or-creates the whole pattern (MERGE nodes separately, back them with constraints).
- Variable-length patterns (`*1..`, quantified paths) and `shortestPath` make deep traversals short
  to write.
- In PostgreSQL, fixed hops are joins and variable hops are `WITH RECURSIVE` with a path array,
  cycle checks and depth limits. That covers hierarchies, permissions and modest graphs.
- Recursive SQL enumerates paths; graph engines traverse with index-free adjacency, prune and stop
  early, which matters for deep traversals over large, connected data.
- Watch for supernodes; don't model low-value attributes as hub nodes.
- Graph use cases: recommendations, fraud rings, access control, knowledge graphs, dependencies.
- Add a graph database for traversal-heavy features at scale, usually fed from your relational
  source of truth.
:::
