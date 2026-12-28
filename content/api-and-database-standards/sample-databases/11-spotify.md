# Spotify: Songs, Playlists and Statistics

:::goals
- Model artists, albums, songs and recordings
- Build playlists that many people change at the same time
- Count plays and calculate top lists
- Synchronise phones that were offline
:::

## What can it do?

People listen to songs, collect them in playlists, follow artists, listen offline, and get their top songs at the end of the year. We leave out: podcasts, contracts with record companies.

:::eli10 The mixtape
A song can be on many mixtapes, but nobody copies the song: on the tape there is only a list "first song 5, then song 12". If two friends work on the same list and both insert something at the same time, both songs should be on it at the end.
:::

```mermaid
erDiagram
  ARTISTS }o--o{ ALBUMS : ""
  ALBUMS ||--|{ TRACKS : ""
  ARTISTS }o--|{ TRACK_ARTISTS : ""
  TRACKS ||--|{ TRACK_ARTISTS : ""
  USERS ||--o{ PLAYLISTS : owns
  PLAYLISTS ||--o{ PLAYLIST_TRACKS : ""
  TRACKS ||--o{ PLAYLIST_TRACKS : ""
  PLAYLISTS ||--o{ PLAYLIST_MEMBERS : ""
  USERS ||--o{ PLAYS : ""
  TRACKS ||--o{ PLAYS : ""
```

The musical world is more complicated than it seems: a **work** (composition) has several **recordings** (studio, live), and one recording appears on several albums. The international number for a recording is called ISRC. Our model keeps it simple: one track = one recording on one album.

## Schema and playlists

```sql
-- db: empty
CREATE TABLE artists (id int PRIMARY KEY, name text NOT NULL);
CREATE TABLE albums (id int PRIMARY KEY, title text NOT NULL, released date NOT NULL);
CREATE TABLE tracks (id int PRIMARY KEY, album_id int NOT NULL REFERENCES albums, disc smallint NOT NULL DEFAULT 1,
                     number smallint NOT NULL, title text NOT NULL, duration_ms int NOT NULL, UNIQUE (album_id, disc, number));
CREATE TABLE track_artists (track_id int REFERENCES tracks, artist_id int REFERENCES artists, position smallint NOT NULL,
                            role text NOT NULL DEFAULT 'main' CHECK (role IN ('main', 'featured')), PRIMARY KEY (track_id, artist_id));
CREATE TABLE playlists (id int PRIMARY KEY, owner_id int NOT NULL, name text NOT NULL, version int NOT NULL DEFAULT 1);
CREATE TABLE playlist_tracks (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, playlist_id int NOT NULL REFERENCES playlists ON DELETE CASCADE,
  track_id int NOT NULL REFERENCES tracks, sort_key text COLLATE "C" NOT NULL, added_by int NOT NULL
);
CREATE INDEX playlist_tracks_order_idx ON playlist_tracks (playlist_id, sort_key, id);

INSERT INTO artists VALUES (1, 'The Lanterns'), (2, 'Mira Sol');
INSERT INTO albums VALUES (1, 'Night Walk', '2025-04-04');
INSERT INTO tracks VALUES (1, 1, 1, 1, 'Streetlight', 201000), (2, 1, 1, 2, 'Blue Hour', 187000), (3, 1, 1, 3, 'Home', 240000);
INSERT INTO track_artists VALUES (1, 1, 1, 'main'), (2, 1, 1, 'main'), (2, 2, 2, 'featured'), (3, 1, 1, 'main');
INSERT INTO playlists VALUES (7, 100, 'Road trip');
INSERT INTO playlist_tracks (playlist_id, track_id, sort_key, added_by) VALUES (7, 1, 'a', 100), (7, 3, 'c', 100);
INSERT INTO playlist_tracks (playlist_id, track_id, sort_key, added_by) VALUES (7, 2, 'b', 101);     -- in between

SELECT t.title, string_agg(a.name, ' feat. ' ORDER BY ta.position) AS artists,
       to_char(t.duration_ms * interval '1 millisecond', 'MI:SS') AS time
FROM playlist_tracks pt JOIN tracks t ON t.id = pt.track_id
JOIN track_artists ta ON ta.track_id = t.id JOIN artists a ON a.id = ta.artist_id
WHERE pt.playlist_id = 7 GROUP BY pt.id, t.id ORDER BY pt.sort_key, pt.id;
```

```text
    title    |           artists           | time
-------------+-----------------------------+-------
 Streetlight | The Lanterns                | 03:21
 Blue Hour   | The Lanterns feat. Mira Sol | 03:07
 Home        | The Lanterns                | 04:00
(3 rows)
```

Two decisions:

- **An own ID** for each entry: the same song may be in the list twice, and "delete this one" is clear.
- **Sort keys as text** (*fractional indexing*). Between `a` and `b` there is always something, for example `aV`. So inserting changes only **one** row, not all behind it.

A function that finds a key in between:

```js
const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

function between(a = "", b = null) {
  let key = "";
  for (let i = 0; ; i++) {
    const low = i < a.length ? DIGITS.indexOf(a[i]) : 0;
    const high = b !== null && i < b.length ? DIGITS.indexOf(b[i]) : DIGITS.length;
    if (high - low > 1) return key + DIGITS[Math.floor((low + high) / 2)];
    key += DIGITS[low];
    if (high > low) b = null;                 // from here on, only the lower limit counts
  }
}

const first = between(), last = between(first), middle = between(first, last), near = between(first, middle);
console.log(first, last, middle, near, [last, near, middle, first].sort().join(" < "));
```

```text
V k c Y V < Y < c < k
```

If two people insert at the same place at the same moment, both get the same key; then the ID decides. Nothing gets lost.

## Several people, offline phones

Every change raises `playlists.version` and is written into a diary: `playlist_events (playlist_id, version, change jsonb)`. A phone says: "I have version 41" and gets 42, 43, 44. If too much has changed, it simply loads everything again.

Offline changes ("add song 5") are sent later. Because they describe an **action** and not the whole list, they can be put together with the changes of others.

## Plays

```sql
-- db: empty
CREATE TABLE plays (user_id int, track_id int, played_at timestamptz NOT NULL, ms_played int NOT NULL) PARTITION BY RANGE (played_at);
CREATE TABLE plays_2026_05 PARTITION OF plays FOR VALUES FROM ('2026-05-01') TO ('2026-06-01');
INSERT INTO plays SELECT 1 + n % 40, 1 + (n * n) % 17, timestamptz '2026-05-01' + n * interval '7 minutes', 10000 + (n * 7919) % 200000
FROM generate_series(1, 5000) n;

-- the three favourite songs of user 5 in May: only from 30 seconds on
SELECT track_id, count(*) AS plays, round(sum(ms_played) / 60000.0) AS minutes,
       rank() OVER (ORDER BY count(*) DESC) AS place
FROM plays WHERE user_id = 5 AND ms_played >= 30000 AND played_at >= '2026-05-01' AND played_at < '2026-06-01'
GROUP BY track_id ORDER BY plays DESC, minutes DESC LIMIT 3;
```

```text
 track_id | plays | minutes | place
----------+-------+---------+-------
       16 |    14 |      23 |     1
        3 |    14 |      22 |     1
       17 |    13 |      34 |     3
(3 rows)
```

The rule "from 30 seconds on it counts" is known publicly and decides about money for the artists. So the raw data must be kept and be explainable.

**The review of the year** for 600 million people is not calculated on 1 December by one huge query. Each night, a job adds the day to a table `user_track_year (user_id, year, track_id, plays, ms)`. In December, reading is enough.

## How much?

- **Catalogue**: 100 million songs. Each some hundred bytes: under 100 GB. One database with copies.
- **Playlists**: billions of rows. Shard key: `playlist_id`; "my playlists" additionally by user.
- **Plays**: billions per day → a stream into a data store by columns. Spotify has told publicly that it runs its data processing in Google's cloud, and that it used Cassandra for playlists and other user data.
- **Music files**: object store and CDN, in several qualities; the most popular ones close to you.

```mermaid
flowchart LR
  P["Phone"] -- "what may I play?" --> A["API"] --> D[("Catalogue, rights")]
  P -- "file in pieces" --> C["CDN"]
  P -- "played 187 s" --> S{{"Stream"}} --> W[("Data store")] --> J["Nightly jobs: top songs, payments"]
```

## Practice

:::question Q1. Why does an entry in a playlist have its own ID?
**Answer:** The same song can be there several times, and each entry must be deleted or moved separately.
:::

:::question Q2. What is fractional indexing?
**Answer:** Positions as texts between which there is always another one. Inserting and moving changes only one row.
:::

:::question Q3. How does a phone that was offline catch up?
**Answer:** It names its last version and gets all changes since then, or the whole list if there are too many.
:::

:::question Q4. Why not calculate the review of the year with one query over all plays?
**Answer:** That would be hundreds of billions of rows at once. Daily sums spread the work over the year, and mistakes are noticed early.
:::

:::question Q5. Where does ms_played help?
**Answer:** It decides whether a play counts (30 seconds), measures the listening time, and shows which songs people skip.
:::

:::exercise Shuffle
Random order for a list of 5,000 songs, on several devices, with "back". What do you store?

**Solution**

Not the order of 5,000 songs, but a **seed** (a random number) and the position. From the same seed, every device calculates the same order. "Back" is position − 1. A new seed is a new order. `playback_state (user_id, playlist_id, seed, position, position_ms, updated_at)`: one small row for each user.
:::

:::exercise Songs that artists share
Write a query: with which artists has "The Lanterns" worked together?

**Solution**

```sql norun
SELECT DISTINCT other.name FROM track_artists me
JOIN track_artists o ON o.track_id = me.track_id AND o.artist_id <> me.artist_id
JOIN artists other ON other.id = o.artist_id WHERE me.artist_id = 1;
```

It needs an index `(artist_id, track_id)`, the reverse of the primary key.
:::

:::remember
- Playlists contain references, with an own ID and a sort key.
- Fractional indexing: insert without renumbering.
- Versions and a diary of actions for synchronising.
- Raw plays into a stream, daily sums for reports.
- Small catalogue, huge usage data: two different stores.
:::
