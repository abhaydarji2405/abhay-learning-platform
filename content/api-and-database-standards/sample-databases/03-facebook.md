# Facebook: Friends, Posts and the News Feed

:::goals
- Model friendships in both directions
- Store posts, comments and reactions
- Build a news feed in two ways
- Respect who may see what
:::

## What can it do?

People have friends, write posts, comment and react. The feed shows new posts of friends. Each post says who may see it. We leave out: groups, pages, advertising, messages (see the WhatsApp chapter).

:::eli10 The big notice board
Everybody in the village has a small notice board at home. If you write something, you may hang it up only for yourself, for friends, or for all. In the evening, you want to know what is new with your friends. Either you walk to all their houses (pull), or a postman brings you a copy each time (push).
:::

```mermaid
erDiagram
  USERS ||--o{ FRIENDSHIPS : ""
  USERS ||--o{ POSTS : writes
  POSTS ||--o{ COMMENTS : ""
  COMMENTS ||--o{ COMMENTS : answers
  POSTS ||--o{ REACTIONS : ""
  USERS ||--o{ REACTIONS : ""
  POSTS ||--o{ POST_MEDIA : ""
```

## Friendships

A friendship is mutual. Two ways to store it:

1. **One row** for each pair, with `user_a < user_b`. No contradictions, but each question must look at both columns.
2. **Two rows** (Ana→Bo and Bo→Ana), always written together in one transaction. "My friends" is then a simple question to one index.

As "who are my friends?" is asked all the time, take the second way:

```sql
-- db: empty
CREATE TABLE users (id bigint PRIMARY KEY, name text NOT NULL);
CREATE TABLE friendships (
  user_id bigint REFERENCES users ON DELETE CASCADE, friend_id bigint REFERENCES users ON DELETE CASCADE,
  since timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, friend_id), CHECK (user_id <> friend_id)
);
CREATE TABLE friend_requests (
  from_id bigint REFERENCES users, to_id bigint REFERENCES users, sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (from_id, to_id), CHECK (from_id <> to_id)
);
CREATE TABLE posts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, author_id bigint NOT NULL REFERENCES users,
  body text NOT NULL CHECK (length(body) <= 60000),
  audience text NOT NULL DEFAULT 'friends' CHECK (audience IN ('public', 'friends', 'only_me')),
  reaction_count int NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX posts_author_id_idx ON posts (author_id, id DESC);
CREATE TABLE reactions (
  post_id bigint REFERENCES posts ON DELETE CASCADE, user_id bigint REFERENCES users,
  kind text NOT NULL CHECK (kind IN ('like', 'love', 'haha', 'sad')), PRIMARY KEY (post_id, user_id)
);

INSERT INTO users VALUES (1, 'Ana'), (2, 'Bo'), (3, 'Cy'), (4, 'Di');
INSERT INTO friend_requests (from_id, to_id) VALUES (1, 2), (1, 3);

-- accepting: delete the request and write both directions, in one step
WITH r AS (DELETE FROM friend_requests WHERE from_id = 1 AND to_id IN (2, 3) RETURNING from_id, to_id)
INSERT INTO friendships (user_id, friend_id)
SELECT from_id, to_id FROM r UNION ALL SELECT to_id, from_id FROM r;

INSERT INTO posts (author_id, body, audience) VALUES
  (2, 'Holiday!', 'friends'), (3, 'My diary', 'only_me'), (4, 'Hello world', 'public'), (3, 'New bike', 'friends'), (4, 'Only for my friends', 'friends');

-- the feed of Ana (pull)
SELECT p.id, u.name, p.body
FROM friendships f JOIN posts p ON p.author_id = f.friend_id JOIN users u ON u.id = p.author_id
WHERE f.user_id = 1 AND p.audience <> 'only_me'
ORDER BY p.id DESC LIMIT 20;

-- friends of Bo's friends who are not yet his friends
SELECT DISTINCT u.name FROM friendships a JOIN friendships b ON b.user_id = a.friend_id JOIN users u ON u.id = b.friend_id
WHERE a.user_id = 2 AND b.friend_id <> 2
  AND NOT EXISTS (SELECT 1 FROM friendships x WHERE x.user_id = 2 AND x.friend_id = b.friend_id);
```

```text
 id | name |   body
----+------+----------
  4 | Cy   | New bike
  1 | Bo   | Holiday!
(2 rows)

 name
------
 Cy
(1 row)
```

The diary does not appear, and neither does Di, who is not a friend.

## Reactions

One person, one reaction for each post: the primary key takes care of it. Changing from "like" to "love" is an upsert. The number stands additionally in `posts.reaction_count`, because nobody wants to count a million rows with each display.

:::warning The hot row
If a very famous person posts something, thousands want to raise the same counter per second. They queue up at **one** row. Solution: collect the reactions and add them every few seconds ("+ 3,482"), or spread the counter over ten rows and add them up when reading.
:::

## The feed: fetch or deliver?

```mermaid
flowchart TD
  subgraph Pull
    A1["Open the feed"] --> A2["Ask for the posts of all friends"] --> A3["Sort"]
  end
  subgraph Push
    B1["Write a post"] --> B2["Put the ID into the feed of each friend"] --> B3["Opening: only read"]
  end
```

| | Pull | Push |
|---|---|---|
| Writing | 1 row | 1 row for each friend |
| Reading | expensive with many friends | very cheap |
| Good for | few readers, famous people | normal people |

Feeds are read far more often than written, so *push* pays off. But a person with 50 million followers would mean 50 million rows for each post. Therefore, large networks **mix**: push for normal people, pull for the very famous ones, put together when reading.

```sql
-- db: empty
CREATE TABLE feed (user_id bigint, post_id bigint, author_id bigint NOT NULL, PRIMARY KEY (user_id, post_id));
CREATE TABLE friendships (user_id bigint, friend_id bigint, PRIMARY KEY (user_id, friend_id));
INSERT INTO friendships SELECT 2, n FROM generate_series(100, 399) n;

INSERT INTO feed SELECT friend_id, 901, 2 FROM friendships WHERE user_id = 2;       -- Bo writes post 901
SELECT count(*) AS delivered FROM feed;
SELECT post_id FROM feed WHERE user_id = 150 ORDER BY post_id DESC LIMIT 20;
```

```text
 delivered
-----------
       300
(1 row)

 post_id
---------
     901
(1 row)
```

The feed only contains IDs, at most a few hundred per person, usually in Redis. Whether someone may still see the post is checked **when reading**: the friendship may have ended, or the post may have been deleted.

In reality, a feed is not sorted by time but by a prediction: "how interesting is this for you?" The database provides some hundred candidates, and a model sorts them.

## How much?

3 billion users, each with 300 friends, are 900 billion rows for friendships. That needs sharding. Shard key: `user_id`. The two directions of a friendship then lie on different servers, so a background job has to check now and then that both exist.

Facebook has described its solution publicly: MySQL, split over very many servers, with a cache layer in front that knows "objects" and "associations" between them (a system called TAO). The model is astonishingly simple: things and arrows.

## Practice

:::question Q1. Why two rows for a friendship?
**Answer:** So that "all friends of X" is a question to a single index. The price is that both rows must always be written together.
:::

:::question Q2. How do you make sure that everybody can react only once?
**Answer:** Primary key `(post_id, user_id)`.
:::

:::question Q3. What does push (fan-out on write) mean?
**Answer:** When a post is written, its ID is put into the finished feed of every friend. Reading is then cheap.
:::

:::question Q4. Why is push bad for celebrities?
**Answer:** One post would cause millions of writes. Their posts are fetched when reading.
:::

:::question Q5. Why is the permission checked when reading, although the feed is prepared?
**Answer:** Friendships and settings may have changed since then. The prepared list only contains candidates.
:::

:::exercise Comments on comments
Model comments with answers, and write the query for the first 20 comments of a post with the number of answers each.

**Solution**

```sql norun
CREATE TABLE comments (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, post_id bigint NOT NULL REFERENCES posts ON DELETE CASCADE,
  parent_id bigint REFERENCES comments ON DELETE CASCADE, author_id bigint NOT NULL REFERENCES users,
  body text NOT NULL, reply_count int NOT NULL DEFAULT 0
);
CREATE INDEX ON comments (post_id, id) WHERE parent_id IS NULL;
CREATE INDEX ON comments (parent_id, id);

SELECT id, author_id, body, reply_count FROM comments
WHERE post_id = $1 AND parent_id IS NULL ORDER BY id LIMIT 20;
```

Answers are loaded only when someone clicks. Most networks allow only one level, which makes everything simpler.
:::

:::exercise Blocking
Ana blocks Bo. What has to change in the design?

**Solution**

Table `blocks (blocker_id, blocked_id, PRIMARY KEY …)`. When blocking: end the friendship and delete requests in the same transaction. For every reading (feed, profile, comments, search): `NOT EXISTS` in **both** directions. As this is asked everywhere, it belongs in one single function or view and not copied into 30 queries.
:::

:::remember
- Mutual friendship: two rows, always together.
- Counter columns, and collecting for hot rows.
- Feed: push for normal people, pull for the famous ones.
- The feed contains candidates; the permission is checked when reading.
- Shard key: the user.
:::
