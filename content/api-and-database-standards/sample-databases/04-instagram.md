# Instagram: Photos, Followers and Stories

:::goals
- Model one-way following
- Create IDs without a central counter
- Store hashtags and stories
- Let data expire by itself
:::

## What can it do?

People share posts with one or more pictures, follow others, like, use hashtags, and publish stories that disappear after 24 hours. We leave out: messages, shopping, reels.

:::eli10 The exhibition
Everybody has a small exhibition with pictures. You can visit an artist without them visiting you: that is "following", and it is different from friends. Some pictures hang there only for one day (stories). In the evening, somebody walks through and takes them down.
:::

```mermaid
erDiagram
  USERS ||--o{ FOLLOWS : ""
  USERS ||--o{ POSTS : ""
  POSTS ||--|{ POST_MEDIA : "1 to 10"
  POSTS ||--o{ LIKES : ""
  POSTS ||--o{ POST_TAGS : ""
  TAGS ||--o{ POST_TAGS : ""
  USERS ||--o{ STORIES : ""
  STORIES ||--o{ STORY_VIEWS : ""
```

## The schema

```sql
-- db: empty
CREATE TABLE users (
  id bigint PRIMARY KEY, username text NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9._]{1,30}$'),
  is_private boolean NOT NULL DEFAULT false, follower_count int NOT NULL DEFAULT 0
);
CREATE TABLE follows (
  follower_id bigint REFERENCES users ON DELETE CASCADE, followed_id bigint REFERENCES users ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'accepted' CHECK (status IN ('requested', 'accepted')),
  PRIMARY KEY (follower_id, followed_id), CHECK (follower_id <> followed_id)
);
CREATE INDEX follows_followed_id_idx ON follows (followed_id, follower_id);
CREATE TABLE posts (
  id bigint PRIMARY KEY, author_id bigint NOT NULL REFERENCES users, caption text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX posts_author_id_idx ON posts (author_id, id DESC);
CREATE TABLE post_media (
  post_id bigint REFERENCES posts ON DELETE CASCADE, position smallint CHECK (position BETWEEN 1 AND 10),
  object_key text NOT NULL, width int NOT NULL, height int NOT NULL, blurhash text, PRIMARY KEY (post_id, position)
);
CREATE TABLE tags (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL UNIQUE);
CREATE TABLE post_tags (tag_id bigint REFERENCES tags, post_id bigint REFERENCES posts ON DELETE CASCADE, PRIMARY KEY (tag_id, post_id));

INSERT INTO users (id, username, is_private) VALUES (1, 'ana', false), (2, 'bo', true), (3, 'cy', false);
INSERT INTO posts VALUES (10, 1, 'Morning at the #lake with #coffee'), (11, 3, '#Coffee again'), (12, 2, 'secret #coffee');

-- take hashtags out of the text
WITH found AS (
  SELECT p.id AS post_id, lower(m[1]) AS name FROM posts p, regexp_matches(p.caption, '#(\w+)', 'g') m
), new AS (
  INSERT INTO tags (name) SELECT DISTINCT name FROM found ON CONFLICT DO NOTHING RETURNING id, name
)
INSERT INTO post_tags SELECT new.id, found.post_id FROM found JOIN new USING (name);

-- newest posts for a tag, without private accounts
SELECT p.id, u.username, p.caption
FROM tags t JOIN post_tags pt ON pt.tag_id = t.id JOIN posts p ON p.id = pt.post_id JOIN users u ON u.id = p.author_id
WHERE t.name = 'coffee' AND NOT u.is_private
ORDER BY p.id DESC LIMIT 9;
```

```text
 id | username |              caption
----+----------+-----------------------------------
 11 | cy       | #Coffee again
 10 | ana      | Morning at the #lake with #coffee
(2 rows)
```

Notice:

- **Following** is one-way: one row. With the second index, both questions are fast: "whom do I follow?" and "who follows me?"
- For private accounts, following starts as `requested`.
- `width` and `height` let the app reserve the right space before the picture is there. `blurhash` is a tiny blurred preview of about 30 characters.
- Each picture is stored in several sizes under one key: `…/p10_1/640.avif`.

## IDs without a central counter

With many database servers, one counter for all would be a bottleneck. Instagram described its solution publicly in 2012: each ID is a 64-bit number consisting of **time + shard + counter**:

```mermaid
flowchart LR
  A["41 bits: milliseconds since a start date"] --> B["13 bits: number of the shard"] --> C["10 bits: counter within the millisecond"]
```

```python
START = 1_314_220_021_721

def make_id(ms, shard, sequence):
    return ((ms - START) << 23) | (shard << 10) | (sequence % 1024)

def read_id(value):
    return {"ms": (value >> 23) + START, "shard": (value >> 10) & 0x1FFF, "seq": value & 0x3FF}

a = make_id(1_798_450_200_000, 1341, 5001)
b = make_id(1_798_450_200_001, 7, 0)
print(a, read_id(a))
print("sorted by time:", a < b, "| bits:", a.bit_length())
```

```text
4062017147354019721 {'ms': 1798450200000, 'shard': 1341, 'seq': 905}
sorted by time: True | bits: 62
```

What you gain: no server has to ask another one, IDs are sorted by time, so `ORDER BY id DESC` means "newest first", and the ID itself tells you where the row lies. Today, UUIDv7 follows the same idea with 128 bits.

## Stories: data with an expiry date

```sql
-- db: empty
CREATE TABLE stories (
  id bigint GENERATED ALWAYS AS IDENTITY, author_id bigint NOT NULL, object_key text NOT NULL,
  expires_at timestamptz NOT NULL, PRIMARY KEY (expires_at, id)
) PARTITION BY RANGE (expires_at);
CREATE TABLE stories_0501 PARTITION OF stories FOR VALUES FROM ('2026-05-01') TO ('2026-05-02');
CREATE TABLE stories_0502 PARTITION OF stories FOR VALUES FROM ('2026-05-02') TO ('2026-05-03');
CREATE INDEX ON stories (author_id, expires_at);

INSERT INTO stories (author_id, object_key, expires_at) VALUES (1, 'a.jpg', '2026-05-01 09:00Z'), (1, 'b.jpg', '2026-05-02 08:00Z');

SELECT object_key FROM stories WHERE author_id = 1 AND expires_at > '2026-05-01 12:00Z';
DROP TABLE stories_0501;                     -- a whole day disappears at once
SELECT count(*) FROM stories;
```

```text
 object_key
------------
 b.jpg
(1 row)

 count
-------
     1
(1 row)
```

- **Reading** always checks `expires_at > now()`. So the story disappears to the second, even if the cleaning happens later.
- **Cleaning** throws away a whole partition. That takes milliseconds, while deleting 100 million rows takes hours.

In Redis or Cassandra, rows can have an expiry time of their own (*TTL*).

`story_views (story_id, viewer_id)` is a large table: 500 million stories, 100 viewers each. It is also thrown away after some days, together with the story.

## Practice

:::question Q1. What is the difference between following and friendship in the data model?
**Answer:** Following is one-way: one row with follower and followed person. Friendship is mutual: two rows, or one with a fixed order.
:::

:::question Q2. Why does follows need two indexes?
**Answer:** For both directions: whom does somebody follow, and who follows somebody.
:::

:::question Q3. What is inside a time-based 64-bit ID?
**Answer:** Milliseconds since a start date, the number of the shard, and a counter within the millisecond.
:::

:::question Q4. Why throw away partitions instead of deleting rows?
**Answer:** `DROP TABLE` of a partition takes milliseconds. Deleting millions of rows takes long, creates garbage and load.
:::

:::question Q5. Why store width and height of a picture?
**Answer:** The app can reserve the right space before the picture is loaded, so the page does not jump.
:::

:::exercise The profile page
Which data does the page of a user need, and how does it get them quickly?

**Solution**

Name, picture, numbers for posts, followers and following: from `users` with counter columns, one row. The first 12 posts: `posts (author_id, id DESC)`, plus the first picture of each: `post_media` with `position = 1`. "Do I follow this person?": one look at the primary key of `follows`. For private accounts, first check whether `status = 'accepted'`. Three to four small queries; for famous people, all except the last one from the cache.
:::

:::exercise Popular hashtags
"What is popular now?" How do you find the ten hashtags with the most posts in the last hour, with 50 million posts per day?

**Solution**

Do not count with every request. When a post is created, an event goes into a stream. A job counts for each tag and minute: in Redis with sorted sets (`ZINCRBY trend:12:05 1 coffee`). Every minute, it adds up the last 60 keys and stores the top ten in the cache. "Popular" usually means *more than usual*: divide by the average of the last weeks, otherwise "love" always wins.
:::

:::remember
- Following: one row, two indexes.
- Pictures into the object store; size and preview into the database.
- IDs of time + shard + counter: sorted, without a central place.
- Expiring data: check when reading, throw away partitions.
- Private accounts must be filtered in every query.
:::
