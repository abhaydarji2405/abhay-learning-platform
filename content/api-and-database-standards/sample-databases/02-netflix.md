# Netflix: Films, Profiles and "Continue Watching"

:::goals
- Model films, series, seasons and episodes
- Handle accounts with several profiles
- Store the position in a film, very often
- Respect countries and licences
:::

## What can it do?

An account has a plan and up to five profiles. You see films and series, filtered by country and age. You continue where you stopped, have a list and give a thumbs up. We leave out: payments in detail, and the streaming itself.

:::eli10 The video shop in the living room
Your family has one card for the video shop (the account), but each one has their own shelf (the profile). A little helper always remembers at which minute you fell asleep. And in the next country, there is another video shop with other films.
:::

```mermaid
erDiagram
  ACCOUNTS ||--|{ PROFILES : has
  PLANS ||--o{ ACCOUNTS : ""
  TITLES ||--o{ SEASONS : "if series"
  SEASONS ||--|{ EPISODES : ""
  TITLES ||--|{ VIDEOS : ""
  EPISODES |o--o| VIDEOS : ""
  TITLES ||--o{ LICENCES : "in countries"
  TITLES }o--o{ GENRES : ""
  PROFILES ||--o{ WATCH_PROGRESS : ""
  VIDEOS ||--o{ WATCH_PROGRESS : ""
  PROFILES ||--o{ MY_LIST : ""
  TITLES ||--o{ MY_LIST : ""
```

## The most important decision: title and video

"The film" on the overview and "the thing that plays" are different. A series has one **title** but fifty **videos**. A film has one title and one video. If you separate them, "continue watching" works the same for both.

```sql
-- db: empty
CREATE TABLE accounts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, email text NOT NULL UNIQUE,
  country char(2) NOT NULL, plan text NOT NULL CHECK (plan IN ('basic', 'standard', 'premium'))
);
CREATE TABLE profiles (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id bigint NOT NULL REFERENCES accounts ON DELETE CASCADE,
  name text NOT NULL, max_age smallint NOT NULL DEFAULT 18, UNIQUE (account_id, name)
);
CREATE TABLE titles (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, kind text NOT NULL CHECK (kind IN ('film', 'series')),
  name text NOT NULL, released smallint NOT NULL, min_age smallint NOT NULL DEFAULT 0
);
CREATE TABLE videos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title_id bigint NOT NULL REFERENCES titles ON DELETE CASCADE,
  season smallint, episode smallint, name text, duration_s int NOT NULL CHECK (duration_s > 0),
  CHECK ((season IS NULL) = (episode IS NULL)),
  UNIQUE NULLS NOT DISTINCT (title_id, season, episode)
);
CREATE TABLE licences (
  title_id bigint NOT NULL REFERENCES titles, country char(2) NOT NULL, valid daterange NOT NULL,
  PRIMARY KEY (country, title_id, valid)
);
CREATE TABLE watch_progress (
  profile_id bigint REFERENCES profiles ON DELETE CASCADE, video_id bigint REFERENCES videos,
  position_s int NOT NULL CHECK (position_s >= 0), updated_at timestamptz NOT NULL,
  PRIMARY KEY (profile_id, video_id)
);
CREATE INDEX watch_progress_recent_idx ON watch_progress (profile_id, updated_at DESC);

INSERT INTO accounts (email, country, plan) VALUES ('fam@example.com', 'DE', 'standard');
INSERT INTO profiles (account_id, name, max_age) VALUES (1, 'Ana', 18), (1, 'Kids', 7);
INSERT INTO titles (kind, name, released, min_age) VALUES
  ('film', 'The Paper Moon', 2024, 6), ('series', 'Harbour Lights', 2025, 12), ('film', 'Night Train', 2023, 16);
INSERT INTO videos (title_id, season, episode, name, duration_s) VALUES
  (1, NULL, NULL, NULL, 6000), (2, 1, 1, 'Arrival', 2700), (2, 1, 2, 'Fog', 2650), (3, NULL, NULL, NULL, 7200);
INSERT INTO licences VALUES (1, 'DE', '[2025-01-01,)'), (2, 'DE', '[2025-06-01,)'), (3, 'US', '[2024-01-01,)');
INSERT INTO watch_progress VALUES (1, 1, 1200, '2026-05-01 20:00Z'), (1, 2, 2690, '2026-05-02 21:00Z');

-- What may each profile see?
SELECT p.name AS profile, t.name AS title
FROM profiles p JOIN accounts a ON a.id = p.account_id
JOIN licences l ON l.country = a.country AND l.valid @> DATE '2026-05-10'
JOIN titles t ON t.id = l.title_id AND t.min_age <= p.max_age
ORDER BY 1, 2;

-- Continue watching: unfinished ones first
SELECT t.name, v.season, v.episode, round(100.0 * w.position_s / v.duration_s) AS percent,
       w.position_s > v.duration_s * 0.95 AS finished
FROM watch_progress w JOIN videos v ON v.id = w.video_id JOIN titles t ON t.id = v.title_id
WHERE w.profile_id = 1 ORDER BY w.updated_at DESC LIMIT 10;
```

```text
 profile |     title
---------+----------------
 Ana     | Harbour Lights
 Ana     | The Paper Moon
 Kids    | The Paper Moon
(3 rows)

      name      | season | episode | percent | finished
----------------+--------+---------+---------+----------
 Harbour Lights |      1 |       1 |     100 | t
 The Paper Moon |        |         |      20 | f
(2 rows)
```

"Night Train" is missing: no licence in Germany. The Kids profile sees only films up to 7 years.

Harbour Lights is at 100 % (rounded), so the app should offer episode 2. That is one more question to the database: the next video of the title, ordered by season and episode.

## Saving the position

The player reports the position every 10 seconds or so. Always the same row is overwritten:

```sql norun
INSERT INTO watch_progress VALUES ($1, $2, $3, now())
ON CONFLICT (profile_id, video_id)
DO UPDATE SET position_s = excluded.position_s, updated_at = excluded.updated_at
WHERE watch_progress.updated_at < excluded.updated_at;
```

The last line protects against reports that arrive late: an older position never overwrites a newer one.

## How much?

```python
watching = 20_000_000                       # people watching at the same time, an evening
print("reports every 10 s:", f"{watching // 10:,}", "writes per second")
print("reports every 60 s and when stopping:", f"{watching // 60:,}")
```

```text
reports every 10 s: 2,000,000 writes per second
reports every 60 s and when stopping: 333,333
```

This is what breaks first. The solutions:

- Report less often; collect in the player.
- Collect reports in a stream (Kafka) and write only the last position of each minute.
- A database for very many simple writes. The key is always known: `profile_id` + `video_id`. That fits a **wide-column database** such as Cassandra. Netflix has reported publicly for years that it uses Cassandra for viewing histories.
- Shard key: the profile. All questions are about one profile.

The catalogue is the opposite: some ten thousand titles, seldom changed, read by everybody. It fits completely into a cache.

```mermaid
flowchart LR
  P["Player"] -- position --> K{{"Stream"}} --> C[("Progress, split by profile")]
  P -- "catalogue" --> R[("Cache")] --> D[("PostgreSQL: accounts, titles, licences")]
  P -- "film in small pieces" --> CDN["CDN near you"] --> S["Object store"]
```

The film itself is cut into pieces of a few seconds, in several qualities. The player asks for the next piece in the quality that your line can manage. The database has nothing to do with it.

## Practice

:::question Q1. Why are titles and videos separate tables?
**Answer:** A series has one title but many playable parts. Progress belongs to the video, the list and the licence to the title.
:::

:::question Q2. Why does the progress belong to the profile and not to the account?
**Answer:** Several people share an account. Each has their own position and history.
:::

:::question Q3. Which table gets the most writes?
**Answer:** `watch_progress`, because each running player reports its position regularly.
:::

:::question Q4. Why can the catalogue be cached so well?
**Answer:** It is small, changes rarely, and everybody in a country sees the same.
:::

:::question Q5. What does the WHERE in the upsert protect against?
**Answer:** Against reports that arrive in the wrong order. An older one must not overwrite a newer position.
:::

:::exercise At most two screens
The plan "standard" allows two streams at the same time. How do you check it?

**Solution**

A table `streams (account_id, device_id, last_seen, PRIMARY KEY (account_id, device_id))`. The player reports every 30 seconds. Before starting: lock the account's row (`SELECT … FOR UPDATE`), count streams with `last_seen > now() - interval '1 minute'`, and only insert if there are fewer than allowed. Without the lock, two devices could start at the same moment. In practice, this is a typical case for Redis with keys that expire by themselves.
:::

:::exercise Next episode
Write the query: the next video after season 1, episode 2, also over the end of a season.

**Solution**

```sql norun
SELECT * FROM videos
WHERE title_id = $1 AND (season, episode) > (1, 2)
ORDER BY season, episode LIMIT 1;
```

The comparison of pairs solves the change of season by itself. The unique index `(title_id, season, episode)` is exactly right for it.
:::

:::remember
- Title (what you choose) and video (what plays) are two things.
- Accounts pay, profiles watch.
- Licences: country and period of time.
- The position is an upsert, protected against late reports.
- Small catalogue into the cache, many reports into a split database, films into the CDN.
:::
