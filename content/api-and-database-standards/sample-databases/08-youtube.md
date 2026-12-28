# YouTube: Videos, Views and Comments

:::goals
- Follow a video from the upload to playing
- Count billions of views without a hot row
- Model channels, playlists and subscriptions
- Separate live numbers from reports
:::

## What can it do?

Channels upload videos, viewers watch, like, comment, subscribe and make playlists. Creators look at statistics. We leave out: advertising, live streams, recommendations in detail.

:::eli10 Counting visitors at the door
A big concert: if every visitor had to sign in the same book, the queue would be endless. So at each of the twenty doors, somebody stands with a counter that clicks. Every quarter of an hour, they add up all numbers and write *one* total on the board.
:::

```mermaid
erDiagram
  USERS ||--o{ CHANNELS : owns
  CHANNELS ||--o{ VIDEOS : ""
  VIDEOS ||--o{ RENDITIONS : "360p, 720p, 4K"
  VIDEOS ||--o{ COMMENTS : ""
  USERS ||--o{ SUBSCRIPTIONS : ""
  CHANNELS ||--o{ SUBSCRIPTIONS : ""
  PLAYLISTS ||--o{ PLAYLIST_ITEMS : ""
  VIDEOS ||--o{ PLAYLIST_ITEMS : ""
  VIDEOS ||--o{ VIDEO_STATS_DAILY : ""
```

## From the upload to playing

```mermaid
sequenceDiagram
  participant C as Creator
  participant A as API
  participant S as Object store
  participant W as Workers
  C->>A: new video, title, size
  A-->>C: upload addresses for parts
  C->>S: upload in parts
  S-->>W: event: complete
  W->>W: check, cut, convert into 5 sizes, subtitles
  W->>A: ready
  A-->>C: your video is online
```

`videos.status`: `uploading → processing → ready | failed`. A video is only visible when it is `ready` **and** `visibility = 'public'` **and** `published_at <= now()`. Three conditions for three different questions.

## Schema

```sql
-- db: empty
CREATE TABLE channels (id bigint PRIMARY KEY, handle text NOT NULL UNIQUE, name text NOT NULL, subscriber_count bigint NOT NULL DEFAULT 0);
CREATE TABLE videos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, public_id text NOT NULL UNIQUE,
  channel_id bigint NOT NULL REFERENCES channels, title text NOT NULL CHECK (length(title) <= 100),
  duration_s int, status text NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'processing', 'ready', 'failed')),
  visibility text NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'unlisted', 'public')),
  published_at timestamptz, view_count bigint NOT NULL DEFAULT 0,
  CHECK (status <> 'ready' OR duration_s IS NOT NULL)
);
CREATE INDEX videos_channel_public_idx ON videos (channel_id, published_at DESC) WHERE status = 'ready' AND visibility = 'public';
CREATE TABLE subscriptions (user_id bigint, channel_id bigint REFERENCES channels, since timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, channel_id));
CREATE TABLE playlist_items (playlist_id bigint, position numeric NOT NULL, video_id bigint NOT NULL REFERENCES videos, PRIMARY KEY (playlist_id, position));

INSERT INTO channels (id, handle, name) VALUES (1, '@garden', 'My Garden'), (2, '@space', 'Space Daily');
INSERT INTO videos (public_id, channel_id, title, duration_s, status, visibility, published_at) VALUES
  ('aX3_k9', 1, 'Tomatoes for beginners', 610, 'ready', 'public', '2026-05-01'),
  ('bQ7-z1', 1, 'Secret test', 30, 'ready', 'private', NULL),
  ('cM2_p4', 2, 'Moon landing explained', 1500, 'ready', 'public', '2026-05-03');
INSERT INTO subscriptions (user_id, channel_id) VALUES (7, 1), (7, 2);

SELECT v.title, c.name FROM subscriptions s JOIN channels c ON c.id = s.channel_id
JOIN videos v ON v.channel_id = c.id AND v.status = 'ready' AND v.visibility = 'public'
WHERE s.user_id = 7 ORDER BY v.published_at DESC LIMIT 20;

-- put a video between position 1 and 2 of a playlist: no renumbering needed
INSERT INTO playlist_items VALUES (50, 1, 1), (50, 2, 3);
INSERT INTO playlist_items VALUES (50, 1.5, 2);
SELECT position, video_id FROM playlist_items WHERE playlist_id = 50 ORDER BY position;
```

```text
         title          |    name
------------------------+-------------
 Moon landing explained | Space Daily
 Tomatoes for beginners | My Garden
(2 rows)

 position | video_id
----------+----------
        1 |        1
      1.5 |        2
        2 |        3
(3 rows)
```

The short ID in the address (`aX3_k9`) is random and cannot be guessed; that matters for "unlisted" videos.

## Counting views

`UPDATE videos SET view_count = view_count + 1` with every view: a video with 10,000 views per second would be a hot row, and everything would queue up. In addition, not every view counts (robots, reloading ten times).

```mermaid
flowchart LR
  P["Players"] --> E{{"Stream of events"}} --> F["Remove robots and repeats"]
  F --> A["Add up per video and minute"]
  A --> D[("view_count, every few seconds")]
  F --> W[("Data warehouse for statistics")]
```

The heart is the adding up. A thousand events become a few updates:

```sql
-- db: empty
CREATE TABLE videos (id int PRIMARY KEY, view_count bigint NOT NULL DEFAULT 0);
CREATE TABLE video_stats_daily (video_id int, day date, country char(2), views bigint NOT NULL, watch_s bigint NOT NULL, PRIMARY KEY (video_id, day, country));
INSERT INTO videos VALUES (1), (2);

CREATE TEMP TABLE batch AS                              -- a portion from the stream
SELECT 1 + (n % 4 = 0)::int AS video_id, 'viewer' || n % 700 AS viewer, (ARRAY['DE','US'])[1 + n % 2] AS country, 5 + n % 300 AS seconds
FROM generate_series(1, 1000) n;

WITH counted AS (                                        -- one viewer counts once, from 30 seconds on
  SELECT DISTINCT ON (video_id, viewer) * FROM batch WHERE seconds >= 30 ORDER BY video_id, viewer, seconds DESC
), daily AS (
  INSERT INTO video_stats_daily
  SELECT video_id, DATE '2026-05-10', country, count(*), sum(seconds) FROM counted GROUP BY 1, 3
  ON CONFLICT (video_id, day, country) DO UPDATE SET views = video_stats_daily.views + excluded.views, watch_s = video_stats_daily.watch_s + excluded.watch_s
)
UPDATE videos v SET view_count = v.view_count + c.views
FROM (SELECT video_id, count(*) AS views FROM counted GROUP BY 1) c WHERE c.video_id = v.id;

SELECT v.id, v.view_count, s.country, s.views FROM videos v JOIN video_stats_daily s ON s.video_id = v.id ORDER BY 1, 3;
```

```text
 id | view_count | country | views
----+------------+---------+-------
  1 |        489 | DE      |   163
  1 |        489 | US      |   326
  2 |        162 | DE      |   162
(3 rows)
```

The number under the video may be some seconds old. Nobody notices it. That is **eventual consistency**: a bit later, everything is right.

:::tip Count roughly
"How many *different* people watched?" would need a list of all viewers. The method **HyperLogLog** estimates it with about 1 % error in 12 KB, no matter whether there are a thousand or a billion. Redis has `PFADD` and `PFCOUNT` for it.
:::

## Live data and reports

| | For viewers (OLTP) | For creators (OLAP) |
|---|---|---|
| Question | "this one video" | "views per country in the last 90 days" |
| Rows per question | few | millions |
| Store | PostgreSQL, MySQL | ClickHouse, BigQuery, Snowflake: stored by columns |

Never let big reports run on the live database.

For its main data, YouTube used MySQL for a long time and developed **Vitess** for splitting it over many servers. Vitess is open source and is used by many others today.

## Practice

:::question Q1. Why is view_count + 1 with every view a problem?
**Answer:** All views of a popular video change the same row and have to wait for each other. Collect them and add them up in portions.
:::

:::question Q2. Why three separate things: status, visibility and published_at?
**Answer:** Technically ready, allowed by the creator, and the time has come: these are independent questions. One field for everything would need many mixed values.
:::

:::question Q3. How can you sort playlists without renumbering?
**Answer:** With positions that leave space, for example decimal numbers or sortable texts. A new entry gets a value between its neighbours.
:::

:::question Q4. What does HyperLogLog do?
**Answer:** It estimates the number of different values with very little memory and a small error.
:::

:::question Q5. Why separate databases for viewers and statistics?
**Answer:** Short questions about single rows and long ones about millions of rows disturb each other, and need differently organised storage.
:::

:::exercise Likes and dislikes
Model them, so that everybody has at most one opinion, and the numbers are quickly available.

**Solution**

`video_votes (video_id, user_id, value smallint CHECK (value IN (-1, 1)), PRIMARY KEY (video_id, user_id))`. Numbers in `videos.like_count` and `dislike_count`. When changing from like to dislike, both numbers change: so use an upsert with `RETURNING` of the old value (PostgreSQL 18: `RETURNING old.value, new.value`), or send events and add them up as with views.
:::

:::exercise Notifications
A channel with 20 million subscribers uploads a video. What happens?

**Solution**

Not 20 million rows in one transaction. The event `video.published` creates jobs for portions of 1,000 subscribers each (`WHERE channel_id = … AND user_id > … ORDER BY user_id LIMIT 1000`, needs the index `(channel_id, user_id)`). Workers send the push messages, only to those who switched on the bell. The list "Subscriptions" is not filled in advance but fetched when opened.
:::

:::remember
- Video files go through workers; the row knows the state.
- Status, visibility and time are three questions.
- Views: stream, filter, add up, write in portions.
- "A few seconds old" is all right for counters.
- Reports belong into another store.
:::
