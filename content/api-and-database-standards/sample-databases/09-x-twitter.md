# X (Twitter): Short Messages and Timelines

:::goals
- Model posts, replies, reposts and quotes
- Build the timeline for millions of followers
- Understand Snowflake IDs
- Combine three sources into one timeline
:::

## What can it do?

Short texts, replies, reposts, quotes, likes, following. Two timelines: by time, and "For you". We leave out: messages, audio rooms.

:::eli10 The town crier
A crier calls out short messages on the market place. Whoever follows him hears them. If somebody finds a message good, they call it on (repost). The most famous crier has a million listeners. It would be silly to write a million letters for him. His listeners simply look at his board.
:::

```mermaid
erDiagram
  USERS ||--o{ POSTS : ""
  USERS ||--o{ FOLLOWS : ""
  POSTS |o--o{ POSTS : "reply to"
  POSTS |o--o{ POSTS : quotes
  POSTS ||--o{ REPOSTS : ""
  POSTS ||--o{ LIKES : ""
```

## Schema and conversation

```sql
-- db: empty
CREATE TABLE users (id bigint PRIMARY KEY, handle text NOT NULL UNIQUE, follower_count int NOT NULL DEFAULT 0);
CREATE TABLE posts (
  id bigint PRIMARY KEY, author_id bigint NOT NULL REFERENCES users,
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 280),
  reply_to_id bigint REFERENCES posts ON DELETE SET NULL, conversation_id bigint NOT NULL,
  quoted_id bigint REFERENCES posts ON DELETE SET NULL,
  like_count int NOT NULL DEFAULT 0, repost_count int NOT NULL DEFAULT 0, reply_count int NOT NULL DEFAULT 0
);
CREATE INDEX posts_author_idx ON posts (author_id, id DESC) WHERE reply_to_id IS NULL;
CREATE INDEX posts_conversation_idx ON posts (conversation_id, id);
CREATE TABLE reposts (user_id bigint REFERENCES users, post_id bigint REFERENCES posts ON DELETE CASCADE, id bigint NOT NULL, PRIMARY KEY (user_id, post_id));

INSERT INTO users (id, handle) VALUES (1, 'ana'), (2, 'bo'), (3, 'cy');
INSERT INTO posts (id, author_id, body, reply_to_id, conversation_id) VALUES
  (100, 1, 'Tea or coffee?', NULL, 100), (101, 2, 'Tea!', 100, 100), (102, 3, 'Coffee.', 100, 100), (103, 1, 'Why tea?', 101, 100), (104, 2, 'New post', NULL, 104);

-- the whole conversation as a tree
WITH RECURSIVE thread AS (
  SELECT id, author_id, body, 0 AS depth, ARRAY[id] AS path FROM posts WHERE id = 100
  UNION ALL
  SELECT p.id, p.author_id, p.body, t.depth + 1, t.path || p.id FROM posts p JOIN thread t ON p.reply_to_id = t.id
)
SELECT repeat('  ', depth) || '@' || u.handle || ': ' || t.body AS conversation
FROM thread t JOIN users u ON u.id = t.author_id ORDER BY path;
```

```text
     conversation
----------------------
 @ana: Tea or coffee?
   @bo: Tea!
     @ana: Why tea?
   @cy: Coffee.
(4 rows)
```

`conversation_id` is a useful double: with one index access, you load all posts of a conversation, and the app arranges them. Without it, you would have to climb the tree step by step.

If a post is deleted, the replies stay (`SET NULL`), and the app shows "This post was deleted".

## Snowflake IDs

Twitter published the idea in 2010 that many copied: 64-bit IDs from **time + machine + counter**. Each machine creates its own, without asking anybody:

```js
const EPOCH = 1288834974657n;                 // the start date that Twitter chose
let last = 0n, seq = 0n;

function snowflake(ms, machine) {
  ms = BigInt(ms);
  seq = ms === last ? (seq + 1n) & 4095n : 0n;
  last = ms;
  return ((ms - EPOCH) << 22n) | (BigInt(machine) << 12n) | seq;
}
const timeOf = (id) => new Date(Number((id >> 22n) + EPOCH)).toISOString();

const a = snowflake(1798450200000, 5), b = snowflake(1798450200000, 5), c = snowflake(1798450200001, 2);
console.log(a, a < b && b < c, timeOf(a));
console.log("as a JSON number:", Number(a) === Number(b) ? "a and b become the SAME" : "ok");
```

```text
2137481178117066752n true 2026-12-28T09:30:00.000Z
as a JSON number: a and b become the SAME
```

The last line shows a famous trap: the numbers are too big for JavaScript. That is why the API sends the ID additionally as text (`id_str`).

## The timeline

A combination of both ways from the Facebook chapter:

```mermaid
flowchart TD
  N["Normal author posts"] -- "ID into the timeline of each follower" --> R[("Redis: timeline per user, 800 IDs")]
  F["Famous author posts"] --> P[("only in posts")]
  U["User opens the app"] --> M["Put together, sort, load 20"]
  R --> M
  P -- "those I follow with > 100,000 followers" --> M
```

```js
const followers = { bo: ["ana"], star: ["ana", "cy"] };
const FAMOUS = new Set(["star"]);
const timeline = { ana: [], cy: [] };
const postsBy = { bo: [], star: [] };
let writes = 0;

function post(author, id) {
  postsBy[author].unshift(id);
  if (!FAMOUS.has(author)) for (const f of followers[author]) { timeline[f].unshift(id); writes++; }
}
function read(user, following, limit = 3) {
  const famous = following.filter((a) => FAMOUS.has(a)).flatMap((a) => postsBy[a]);
  return [...timeline[user], ...famous].sort((x, y) => y - x).slice(0, limit);
}

post("bo", 1); post("star", 2); post("bo", 3); post("star", 4);
console.log("ana sees", read("ana", ["bo", "star"]), "| writes:", writes);
```

```text
ana sees [ 4, 3, 2 ] | writes: 2
```

The four posts needed only two writes instead of six. Since the IDs are sorted by time, putting them together is simple.

More details that count in reality:

- Only **active** users get a prepared timeline. Whoever has not come for 30 days gets it calculated when they return.
- A repost carries its own time but shows the original. If three friends repost the same thing, it should appear only once.
- Deleted posts and blocked people are filtered when reading.

"For you" works like the Facebook feed: collect about a thousand candidates, let a model give points, mix, show.

## Trends and search

Words per minute are counted from the stream, as with Instagram. Search is its own system with an *inverted index*: word → list of post IDs, newest first, updated within seconds.

## Practice

:::question Q1. What is the purpose of conversation_id?
**Answer:** All posts of a conversation can be loaded with one index access, without climbing the tree of replies.
:::

:::question Q2. What is a Snowflake ID?
**Answer:** A 64-bit number from time, number of the machine and a counter. It is unique without a central place and sorted by time.
:::

:::question Q3. Why does the API send IDs also as text?
**Answer:** JavaScript numbers are only exact up to 2⁵³. Larger ones would be rounded, and different posts would get the same ID.
:::

:::question Q4. How is the timeline of an account that follows a star built?
**Answer:** The prepared list with the posts of normal authors plus the newest posts of the star, fetched when reading, sorted by ID.
:::

:::question Q5. Why keep only about 800 IDs per timeline?
**Answer:** Hardly anybody scrolls further. Older ones can be calculated from `posts` if necessary, and the memory stays limited.
:::

:::exercise Editing
Posts may be edited for 30 minutes, and the history should be visible. Extend the schema.

**Solution**

`post_versions (post_id, version, body, created_at, PRIMARY KEY (post_id, version))`, and `posts.version`. When editing: `UPDATE posts SET body = …, version = version + 1 WHERE id = … AND author_id = … AND created_at > now() - interval '30 minutes'`, and the old text is written into `post_versions` in the same transaction. The timelines need nothing, because they contain only IDs: that is a big advantage of this design.
:::

:::exercise One post, five million likes in an hour
What breaks, and what do you do?

**Solution**

5,000,000 / 3,600 ≈ 1,400 per second on one row `like_count`: hot. The rows in `likes (user_id, post_id)` are no problem, because they spread. Collect the counter in Redis (`INCR`) and write it into the database every few seconds. For display, "4.9M" is enough. Whether *I* have liked it is a look at the primary key.
:::

:::remember
- `conversation_id` makes conversations fast.
- Snowflake: time, machine, counter; as text in JSON.
- Prepared timelines for normal authors, fetching for famous ones.
- Timelines contain only IDs, so editing and deleting are cheap.
- Hot counters are collected.
:::
