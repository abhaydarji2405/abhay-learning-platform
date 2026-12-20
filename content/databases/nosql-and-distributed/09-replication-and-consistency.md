# Replication and Consistency Models

:::goals
- Explain why databases keep copies of data and what replication does not protect you from
- Compare single-leader, multi-leader and leaderless replication and name products for each
- Choose between synchronous, asynchronous and quorum commit with their latency costs
- Fix replication-lag bugs: read-your-writes, monotonic reads and consistent prefix reads
- Reason about quorums (N, R, W), read repair and hinted handoff with a runnable simulation
- Resolve conflicts with last-write-wins, version vectors and CRDTs, and know what each loses
- Place real systems on the ladder from linearizable to eventual consistency
:::

Volume 3 (chapter 14) showed how to set up PostgreSQL streaming replication and failover.
This chapter steps back and looks at replication as a design problem that every distributed
database solves differently. The vocabulary here (leader, quorum, lag, conflict, linearizable)
is what you need to read the documentation of MongoDB, Cassandra, DynamoDB or CockroachDB and
understand what they really promise.

## Why Keep Copies?

:::eli10 Photocopies of the class notes
If only one student has the class notes and they lose the notebook, everyone is stuck. So the
class makes photocopies. Now anyone can read a copy (faster for everyone), and losing one
notebook is not a disaster. The hard part: when the teacher adds a new line, every copy must
get it, and for a while some copies are behind.
:::

**Replication** means keeping a copy of the same data on several machines (replicas, also
called nodes). It buys you three things:

| Goal | How replication helps | Example |
|---|---|---|
| High availability | If one machine dies, another copy takes over | Primary in zone A fails, standby in zone B is promoted |
| Read scaling | Spread read queries over many copies | 1 primary + 4 read replicas for a read-heavy app |
| Lower latency | Put a copy near users | A replica in Mumbai for Indian users |

:::warning Replication is not a backup
A replica copies every change, including `DELETE FROM orders` without a `WHERE` and a
migration that drops a column. The mistake arrives on every replica within milliseconds.
You still need backups and point-in-time recovery (Volume 3, chapter 14). Some teams also run
a **delayed replica** (`recovery_min_apply_delay = '1h'` in PostgreSQL) as a safety net.
:::

There are three basic shapes. The rest of the chapter explains each one.

```mermaid
flowchart LR
  subgraph SL["Single-leader"]
    L1["Leader"] --> F1["Follower"]
    L1 --> F2["Follower"]
  end
  subgraph ML["Multi-leader"]
    L2["Leader EU"] <--> L3["Leader US"]
  end
  subgraph LL["Leaderless"]
    N1["Node 1"] --- N2["Node 2"]
    N2 --- N3["Node 3"]
    N3 --- N1
  end
```

## Single-Leader Replication

:::eli10 One teacher writes, students copy
Only the teacher writes on the board. Students copy what the teacher writes, in the same
order. If you want to know the latest notes for sure, ask the teacher. If you are happy with
"nearly up to date", any student's copy will do.
:::

One node, the **leader** (primary, master), accepts all writes. It records every change in a
log and ships the log to **followers** (replicas, standbys, secondaries), which apply the
changes in the same order. Reads can go to the leader or to followers.

This is by far the most common design: PostgreSQL, MySQL, SQL Server, Oracle Data Guard,
MongoDB replica sets, Redis/Valkey replicas, and Amazon Aurora all use it. Distributed SQL
databases (CockroachDB, YugabyteDB, Spanner) also use a leader **per shard**, elected with
Raft or Paxos.

What gets shipped differs:

| Method | What is sent | Examples | Notes |
|---|---|---|---|
| Physical (WAL shipping) | Byte-level page changes | PostgreSQL streaming replication | Exact copy; same major version and architecture needed |
| Logical (row-based) | "Row with id 7 changed to …" | PostgreSQL logical replication, MySQL row-based binlog, MongoDB oplog | Works across versions, can filter tables, feeds CDC |
| Statement-based | The SQL text | Old MySQL mode | Breaks on `now()`, `random()`, triggers; avoid |
| Storage-level | Log records to a shared storage layer | Amazon Aurora, Neon | Replicas share storage, so lag is typically tens of ms |

### Synchronous, asynchronous and quorum commit

The key question is: **when does the leader tell the client "committed"?**

```mermaid
sequenceDiagram
  participant C as Client
  participant L as Leader
  participant F as Follower
  C->>L: COMMIT
  L->>L: write WAL to local disk
  Note over L,F: Asynchronous: reply now
  L-->>C: OK
  L->>F: ship WAL
  Note over L,F: Synchronous: wait for the follower first
  F-->>L: flushed
```

- **Asynchronous**: reply after the local disk flush. Fast, and a slow follower never slows the
  leader. But if the leader dies, the last few transactions it acknowledged may never have
  reached any follower: **acknowledged writes can be lost on failover**.
- **Synchronous**: reply only after at least one follower confirms. No acknowledged write is
  lost if one machine dies, but every commit pays a network round trip, and if the synchronous
  follower is down, writes stop (unless another standby can take its place).
- **Quorum (semi-synchronous)**: wait for any *k* of *n* followers. PostgreSQL supports this
  with `synchronous_standby_names = 'ANY 1 (replica_a, replica_b)'`: one slow standby does not
  block commits, and every commit is on at least two machines.

Round-trip times decide what is practical:

| Where the follower is | Typical round trip | Cost added to every commit |
|---|---|---|
| Same data center or zone | 0.1–0.5 ms | Negligible |
| Another zone in the same region | 0.5–2 ms | Usually acceptable |
| Another region on the same continent | 10–30 ms | Noticeable for chatty transactions |
| Another continent | 70–250 ms | Usually too slow for synchronous commit |

That is why the common production setup is synchronous (or quorum) across zones in one region
and asynchronous to other regions.

PostgreSQL lets you choose durability **per transaction** with `synchronous_commit`:
`remote_apply` (follower has applied it, so reads there will see it), `on` (follower flushed
it to disk), `remote_write` (follower received it), `local` (only the leader's disk), `off`
(not even waiting for the local flush; a crash can lose the last few hundred milliseconds,
but the database stays consistent). Low-value writes such as analytics pings can opt out:

```sql
BEGIN;
SET LOCAL synchronous_commit = off;   -- only for this transaction
CREATE TEMP TABLE page_hits (path text, hit_at timestamptz DEFAULT now());
INSERT INTO page_hits (path) VALUES ('/products/3');
SELECT current_setting('synchronous_commit') AS this_transaction;
COMMIT;
SELECT current_setting('synchronous_commit') AS after_commit;
```

```text
 this_transaction
------------------
 off
(1 row)

COMMIT

 after_commit
--------------
 on
(1 row)
```

### Failover and its dangers

When the leader dies, a follower must be **promoted**, clients must be **redirected**, and the
old leader must be **stopped from coming back as a leader**. Tools: Patroni (with etcd,
Consul or ZooKeeper as the source of truth), pg_auto_failover, managed services (RDS Multi-AZ,
Aurora, Cloud SQL, Azure Flexible Server), MongoDB's built-in elections.

Things that go wrong:

- **Split brain**: the old leader was only cut off by the network, not dead. It keeps
  accepting writes while the new leader does too. Two diverging histories, very painful to
  merge. Prevention: **fencing** (cut off the old node's storage or network, "shoot the other
  node in the head"), and **leader leases or terms**: a node only acts as leader while it
  holds a lease in a consensus store, and every write carries the term number so stale leaders
  are rejected.
- **Lost writes**: with asynchronous replication, the promoted follower may be missing the
  last transactions. If the app used those ids elsewhere (a cache, an email "order #1043
  confirmed"), you now have references to data that does not exist.
- **Wrong timeouts**: too short and a GC pause or brief network hiccup triggers unnecessary
  failovers (each one causes errors); too long and you are down longer. 10–30 seconds is a
  common detection window.

:::tip Measure lag, alert on it
In PostgreSQL, `pg_stat_replication` on the primary shows `write_lag`, `flush_lag` and
`replay_lag` per standby, and `pg_last_xact_replay_timestamp()` on a standby tells you how old
its data is. Graph them. A replica that silently falls an hour behind turns into wrong answers
for every user routed to it.
:::

```pgsql
-- On the primary (needs a real server with standbys)
SELECT application_name, state, sync_state,
       write_lag, flush_lag, replay_lag,
       pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn)) AS behind
FROM pg_stat_replication;
```

## Problems Caused by Replication Lag

:::eli10 The slow photocopier
You change your nickname on the class list, then look at a copy that the photocopier has not
updated yet. Your old nickname is still there, and you think the change failed. Nothing is
broken; the copy is just a little behind. But it feels broken.
:::

With asynchronous followers, a read can return data that is a few milliseconds to several
seconds old (minutes if a replica is overloaded). Usually that is fine. Three situations are
not, and each has a named guarantee that fixes it.

### Read-your-writes (read-after-write)

The user updates their profile (leader), the page reloads and reads from a follower that has
not applied the change. The user sees the old profile. **Read-your-writes** consistency
means a user always sees their own writes (other users may still see older data).

Ways to provide it:

1. **Read from the leader what the user may have changed.** For example, a user's own profile
   always comes from the leader; other people's profiles from followers.
2. **Read from the leader for a short time after a write** (for example 5 seconds, tracked in
   the session or a cookie).
3. **Carry a replication position token.** After a write, the app remembers the commit's log
   position. A read goes to a follower only if that follower has replayed at least that far.
   In PostgreSQL the position is an LSN (log sequence number).

The simulation shows a leader with one follower that is 50 ms behind, and the token approach:

```js
// A leader and one async follower. The follower applies the leader's log 50 ms late.
const leader = { log: [], data: {} };
const follower = { applied: 0, data: {} };
const LAG_MS = 50;

function write(key, value, now) {
  leader.log.push({ lsn: leader.log.length + 1, key, value, at: now });
  leader.data[key] = value;
  return leader.log.length;                 // the commit LSN, returned to the client
}
function replicate(now) {                   // apply every entry older than the lag
  for (const e of leader.log.slice(follower.applied)) {
    if (now - e.at < LAG_MS) break;
    follower.data[e.key] = e.value;
    follower.applied = e.lsn;
  }
}
function read(key, now, minLsn = 0) {       // use the follower only if it is fresh enough
  replicate(now);
  if (follower.applied >= minLsn) return `follower -> ${follower.data[key]}`;
  return `leader   -> ${leader.data[key]}`;
}

write("bio:7", "Hello", 0);
const token = write("bio:7", "Hello, I moved to Dublin", 100);

console.log("t=110 plain read:", read("bio:7", 110));
console.log("t=110 token read:", read("bio:7", 110, token));
console.log("t=200 token read:", read("bio:7", 200, token));
```

```text
t=110 plain read: follower -> Hello
t=110 token read: leader   -> Hello, I moved to Dublin
t=200 token read: follower -> Hello, I moved to Dublin
```

In real PostgreSQL the app reads `pg_current_wal_lsn()` (or the commit LSN) after writing, and
each replica reports `pg_last_wal_replay_lsn()`. LSNs are comparable values of type `pg_lsn`,
so the routing decision is a plain comparison:

```sql
-- Commit LSN the app saw after its write, and what each replica has replayed
CREATE TABLE replicas (name text PRIMARY KEY, replay_lsn pg_lsn NOT NULL);
INSERT INTO replicas VALUES
  ('replica-a', '0/3A0001F0'), ('replica-b', '0/3A000088'), ('replica-c', '0/3A0002C8');

SELECT name, replay_lsn,
       replay_lsn >= '0/3A0001A0'::pg_lsn AS has_my_write,
       pg_wal_lsn_diff('0/3A0002C8', replay_lsn) AS bytes_behind_newest
FROM replicas ORDER BY name;
```

```text
   name    | replay_lsn | has_my_write | bytes_behind_newest
-----------+------------+--------------+---------------------
 replica-a | 0/3A0001F0 | t            |                 216
 replica-b | 0/3A000088 | f            |                 576
 replica-c | 0/3A0002C8 | t            |                   0
(3 rows)
```

Replica B has not yet replayed the user's write (LSN `0/3A0001A0`), so this user's next read
should go to A, C or the leader. MongoDB offers the same idea as **causally consistent
sessions** (the driver passes an `afterClusterTime` token), and many managed databases offer
"read your writes" options on their proxies.

:::warning Cross-device read-your-writes
A token stored in a browser session does not help when the user writes on their phone and
reads on their laptop. If that matters, store the last-write position on the server side (per
user, for example in Redis) or route that user's reads to the leader for a while.
:::

### Monotonic reads

A user refreshes the page twice. The first request hits a replica 10 ms behind and shows a new
comment. The second hits a replica 2 seconds behind and the comment disappears. Time seems to
go backwards. **Monotonic reads** means once you have seen some data, you never later see an
older version. The simple fix is **sticky routing**: always send the same user to the same
replica (for example `replica = hash(user_id) % replica_count`), falling back to another one
only if it fails.

### Consistent prefix reads

Causally related writes can arrive out of order when they travel different paths, typically
in partitioned (sharded) systems where each partition replicates independently:

```text
 Writes on the leaders              | What a reader of the replicas sees
------------------------------------+------------------------------------
 1. Asha: "Is the shop open today?" | Ben: "Yes, until 8 pm."      (partition 2, fast)
 2. Ben:  "Yes, until 8 pm."        | Asha: "Is the shop open today?" (partition 1, slow)
```

**Consistent prefix reads** means that if writes happen in a certain order, anyone reading
them sees them in that order (perhaps missing the newest, but never seeing an answer before
its question). Fixes: put causally related data in the same partition (all messages of one
conversation share a partition key), or track causal dependencies explicitly.

| Guarantee | Bug it prevents | Common fix |
|---|---|---|
| Read-your-writes | "My change did not save" | Leader reads after writes, LSN tokens |
| Monotonic reads | Data appears then disappears | Sticky replica per user |
| Consistent prefix | Answers before questions | Same partition for related data |
| Monotonic writes | Your writes applied out of order | Single leader per key, sequence numbers |

## Multi-Leader Replication

:::eli10 Two classrooms, two notebooks
Two classrooms in different buildings each keep their own copy of the class list and both
are allowed to change it. Every evening they swap changes. It works great until both
classrooms change the same student's nickname on the same day. Now someone has to decide
which nickname wins.
:::

In **multi-leader** (multi-master, active-active) replication, more than one node accepts
writes, and leaders replicate to each other asynchronously.

Where it makes sense:

- **Multiple regions**: users in Europe and the US both write to a nearby leader with local
  latency, and each region survives if the other is unreachable.
- **Offline-first clients**: every phone or browser with a local database is effectively a
  leader that syncs later (local-first apps, CouchDB/PouchDB, mobile sync engines).
- **Collaborative editing**: every open document tab is a leader of its own copy (Google
  Docs-style editors, Figma-style canvases).

Products: MySQL Group Replication in multi-primary mode, EDB Postgres Distributed (formerly
BDR), pgEdge, PostgreSQL native logical replication in both directions (PostgreSQL 16+ added
`origin = none` to avoid replicating changes back in a loop, but it has no built-in conflict
resolution), CouchDB, Azure Cosmos DB multi-region writes, DynamoDB global tables.

The hard part is **write conflicts**: two leaders modify the same row concurrently, and
neither knew about the other's change. The options, best first:

1. **Avoid conflicts.** Route all writes for a given record to one "home" leader (a user's
   home region). Conflicts only happen during failover.
2. **Converge deterministically.** Every replica applies the same rule, so all end with the
   same value. The simplest rule is **last write wins (LWW)**.
3. **Merge.** Keep all concurrent versions (siblings) and merge them with app logic or a
   data type that merges automatically (CRDTs, below).

### Last-write-wins in SQL

Each version carries a timestamp and the name of the node that produced it. A replicated
write is applied only if `(updated_at, node)` is greater than the stored version; the node
name breaks ties so every replica picks the same winner regardless of arrival order:

```sql
-- Two regions accept writes to the same profile row. Each version carries a
-- timestamp and the origin node; the higher (updated_at, node) wins.
CREATE TABLE profiles (
  user_id    int PRIMARY KEY,
  bio        text,
  updated_at timestamptz NOT NULL,
  node       text NOT NULL
);
INSERT INTO profiles VALUES (7, 'Hello', '2025-11-01 10:00:00+00', 'eu');

-- Incoming replicated writes, in arrival order (not timestamp order)
CREATE TABLE incoming (seq int, user_id int, bio text, updated_at timestamptz, node text);
INSERT INTO incoming VALUES
  (1, 7, 'Hi from Mumbai',  '2025-11-01 10:00:05+00', 'ap'),
  (2, 7, 'Hi from Dublin',  '2025-11-01 10:00:03+00', 'eu'),
  (3, 7, 'Hi from Austin',  '2025-11-01 10:00:05+00', 'us');

DO $$
DECLARE w incoming;
BEGIN
  FOR w IN SELECT * FROM incoming ORDER BY seq LOOP
    INSERT INTO profiles AS p VALUES (w.user_id, w.bio, w.updated_at, w.node)
    ON CONFLICT (user_id) DO UPDATE
      SET bio = EXCLUDED.bio, updated_at = EXCLUDED.updated_at, node = EXCLUDED.node
      WHERE (EXCLUDED.updated_at, EXCLUDED.node) > (p.updated_at, p.node);
  END LOOP;
END $$;

SELECT user_id, bio, updated_at, node FROM profiles;
```

```text
 user_id |      bio       |       updated_at       | node
---------+----------------+------------------------+------
       7 | Hi from Austin | 2025-11-01 10:00:05+00 | us
(1 row)
```

Every replica ends with "Hi from Austin", which is good (convergence). But two real edits
were thrown away without anyone being told, and if Austin's clock was a second fast, the
"latest" edit may not be the latest at all. LWW is acceptable for caches, presence ("last seen
at") and values where losing a concurrent update does not matter. It is dangerous for
counters, carts and anything with money.

## Leaderless Replication

:::eli10 Asking several friends
You tell a secret to three friends, but you only wait until two of them nod. Later, to recall
the secret, you ask two friends. Because two plus two is more than three, at least one friend
you ask must have heard the latest version. If their answers differ, you trust the newer one
and tell the other friend the update.
:::

In **leaderless** (Dynamo-style) replication, any replica accepts writes and reads. The client
(or a coordinator node acting for it) sends each write to all **N** replicas of the key and
treats it as successful after **W** acknowledgements. A read asks replicas and waits for
**R** answers, then keeps the newest version. Amazon's 2007 Dynamo paper introduced the design;
Apache Cassandra, ScyllaDB and Riak follow it.

:::note DynamoDB is not leaderless inside
Despite the name, Amazon DynamoDB uses a leader per partition with Paxos-based replication
across three availability zones. Its "eventually consistent read" may hit a non-leader copy;
a "strongly consistent read" goes to the leader and costs twice the read capacity.
:::

The rule to remember: **if R + W > N, every read set overlaps every write set** in at least
one replica, so a read can find the latest acknowledged write. Common settings with N = 3:
W = 2, R = 2 (balanced, tolerates one node down for both reads and writes), W = 3, R = 1 (fast
reads, writes fail if any replica is down), W = 1, R = 1 (fastest, no overlap guarantee).

Two repair mechanisms bring stale replicas up to date:

- **Read repair**: when a read sees an older version on some replica, it writes the newest
  version back to it.
- **Anti-entropy**: a background process compares replicas (Cassandra uses Merkle trees, a
  tree of hashes, so only differing ranges are exchanged) and copies missing data.

```js
// Leaderless store: N = 3 replicas, each value carries a version number.
const replicas = [new Map(), new Map(), new Map()];

function put(key, value, version, reachable) {      // reachable = replicas that got it
  for (const i of reachable) replicas[i].set(key, { value, version });
  return reachable.length;
}
function get(key, ask) {                            // ask = replicas we wait for
  const answers = ask.map((i) => replicas[i].get(key) ?? { value: null, version: 0 });
  const newest = answers.reduce((a, b) => (b.version > a.version ? b : a));
  for (const i of ask) replicas[i].set(key, newest);          // read repair
  return newest.value;
}

put("cart:42", "1 book", 1, [0, 1, 2]);
const acks = put("cart:42", "1 book + 1 lamp", 2, [0, 1]);   // replica 2 was down
console.log("write acks:", acks, "W=2 satisfied:", acks >= 2);

console.log("R=1 from replica 2   :", get("cart:42", [2]));
console.log("R=2 from replicas 1,2:", get("cart:42", [1, 2]));
console.log("replica 2 after repair:", replicas[2].get("cart:42").value);
for (const [W, R] of [[1, 1], [2, 1], [2, 2], [3, 1], [1, 3]])
  console.log(`N=3 W=${W} R=${R} -> overlap guaranteed: ${R + W > 3}`);
```

```text
write acks: 2 W=2 satisfied: true
R=1 from replica 2   : 1 book
R=2 from replicas 1,2: 1 book + 1 lamp
replica 2 after repair: 1 book + 1 lamp
N=3 W=1 R=1 -> overlap guaranteed: false
N=3 W=2 R=1 -> overlap guaranteed: false
N=3 W=2 R=2 -> overlap guaranteed: true
N=3 W=3 R=1 -> overlap guaranteed: true
N=3 W=1 R=3 -> overlap guaranteed: true
```

In Cassandra you choose R and W per query with **consistency levels**:

```cql
-- Keyspace with 3 replicas in each of two data centers
CREATE KEYSPACE shop WITH replication =
  {'class': 'NetworkTopologyStrategy', 'eu_west': 3, 'us_east': 3};

CONSISTENCY LOCAL_QUORUM;   -- 2 of 3 replicas in the local data center
INSERT INTO shop.carts (user_id, items) VALUES (42, ['book', 'lamp']);
SELECT items FROM shop.carts WHERE user_id = 42;
```

| Level | Waits for | Use |
|---|---|---|
| `ONE` | Any one replica | Fast, may be stale |
| `QUORUM` | Majority of all replicas in all data centers | Strong-ish, pays cross-region latency |
| `LOCAL_QUORUM` | Majority in the local data center | The usual choice for multi-region |
| `EACH_QUORUM` | Majority in every data center (writes) | Rare, very slow |
| `ALL` | Every replica | Fails if any replica is down |

:::warning Quorums are not magic
`R + W > N` does not make a leaderless store linearizable. Concurrent writes with equal
priority still need conflict resolution; a write that failed (fewer than W acks) may remain on
some replicas and show up in later reads; **sloppy quorums** with **hinted handoff** (writing
to a substitute node when a home replica is down, then handing the data back later) keep
writes available but break the overlap guarantee until the hand-off completes. Cassandra
offers lightweight transactions (Paxos-based `IF` conditions) when you need compare-and-set.
:::

## Resolving Concurrent Writes

:::eli10 Who drew on the poster first?
Two kids draw on the same poster at the same time, one in each corner. Neither saw the other.
Asking "who was first?" makes no sense; both drawings are new. The fair thing is to keep
both. You need a way to notice "these happened at the same time" instead of picking one.
:::

Two writes are **concurrent** when neither knew about the other, not when their timestamps are
close. Wall clocks cannot tell you that: servers drift by milliseconds even with NTP, and by
seconds or more when NTP breaks. **Version vectors** (closely related to vector clocks) can.

A version vector holds one counter per replica: `{A: 2, B: 1}` means "this value includes 2
updates made on A and 1 made on B". Comparing two vectors gives one of three answers: one is
newer (it has seen everything the other has), they are equal, or they are **concurrent** (each
has seen something the other has not). Concurrent versions are kept as **siblings** until
someone merges them.

```js
// Two users edit the same shopping list on different replicas while disconnected.

// --- Last-write-wins with wall clocks: B edits 0.5 s after A, but B's clock is 2 s slow
const lwwA = { value: ["milk", "eggs"], ts: 1000 };
const lwwB = { value: ["milk", "bread"], ts: 1500 - 2000 };
const lwwWinner = lwwA.ts >= lwwB.ts ? lwwA : lwwB;
console.log("LWW keeps   :", lwwWinner.value.join(", "), "(B's later edit is lost)");

// --- Version vectors: one counter per replica ---
const compare = (a, b) => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  let aBigger = false, bBigger = false;
  for (const k of keys) {
    if ((a[k] ?? 0) > (b[k] ?? 0)) aBigger = true;
    if ((b[k] ?? 0) > (a[k] ?? 0)) bBigger = true;
  }
  if (aBigger && bBigger) return "concurrent";
  return aBigger ? "a newer" : bBigger ? "b newer" : "equal";
};
const base = { value: ["milk"], vv: { A: 1 } };
const editA = { value: ["milk", "eggs"], vv: { A: 2 } };          // A edited after base
const editB = { value: ["milk", "bread"], vv: { A: 1, B: 1 } };   // B edited after base

console.log("base vs A   :", compare(base.vv, editA.vv));
console.log("A vs B      :", compare(editA.vv, editB.vv));
// Concurrent: keep both siblings and merge (here: set union), then bump the vector
const merged = {
  value: [...new Set([...editA.value, ...editB.value])],
  vv: { A: 2, B: 2 },
};
console.log("merged      :", merged.value.join(", "), JSON.stringify(merged.vv));
console.log("merged vs A :", compare(merged.vv, editA.vv));
```

```text
LWW keeps   : milk, eggs (B's later edit is lost)
base vs A   : b newer
A vs B      : concurrent
merged      : milk, eggs, bread {"A":2,"B":2}
merged vs A : a newer
```

Merging by set union has its own trap: if one user **removed** "milk" while the other added
"bread", a naive union brings "milk" back. Correct merges need to remember deletions
(tombstones). That is exactly what CRDTs package up for you.

### CRDTs: data types that merge themselves

A **CRDT** (conflict-free replicated data type) is a data structure designed so that replicas
can be updated independently and merged in any order, any number of times, and always converge
to the same value. The merge must be commutative, associative and idempotent.

| CRDT | Idea | Use |
|---|---|---|
| G-Counter | One count per replica; value = sum; merge = max per replica | Likes, views |
| PN-Counter | Two G-Counters (increments, decrements) | Stock adjustments, votes |
| LWW-Register | Value + timestamp; highest wins | Simple fields where loss is fine |
| OR-Set (observed-remove set) | Each add gets a unique tag; remove deletes the tags it saw | Carts, tags, membership |
| Sequence CRDTs (RGA, Yjs, Automerge) | Every character has a unique, ordered id | Collaborative text editing |

A G-Counter in SQL: each replica only ever increases its own slot, and merging gossiped state
takes the maximum per slot. Delayed and duplicated messages do no harm:

```sql
-- G-Counter CRDT: each replica only increments its own slot.
-- Merging takes the max per slot, so merges can repeat or arrive in any order.
CREATE TABLE like_counter (
  post_id int, replica text, n bigint NOT NULL,
  PRIMARY KEY (post_id, replica)
);
CREATE FUNCTION merge_counter(p int, r text, v bigint) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO like_counter VALUES (p, r, v)
  ON CONFLICT (post_id, replica) DO UPDATE SET n = greatest(like_counter.n, EXCLUDED.n);
$$;

-- State gossiped from three regions, out of order and with a duplicate
SELECT merge_counter(1, 'eu', 10);
SELECT merge_counter(1, 'us', 4);
SELECT merge_counter(1, 'eu', 7);   -- an older, delayed message: ignored by max()
SELECT merge_counter(1, 'ap', 5);
SELECT merge_counter(1, 'us', 4);   -- duplicate delivery: harmless

SELECT post_id, sum(n) AS likes, jsonb_object_agg(replica, n) AS slots
FROM like_counter GROUP BY post_id;
```

```text
 post_id | likes |            slots
---------+-------+------------------------------
       1 |    19 | {"ap": 5, "eu": 10, "us": 4}
(1 row)
```

Redis Enterprise active-active databases, Riak data types, Azure Cosmos DB conflict policies
and local-first libraries such as Yjs and Automerge are built on CRDTs. The cost is metadata
(per-replica slots, tombstones) and the fact that not every business rule can be expressed as
a merge. "Stock must never go below zero" cannot: two replicas can each sell the last item.
That needs coordination (a single leader or consensus), which is chapter 10's topic.

## Consistency Models: From Linearizable to Eventual

:::eli10 How honest is the scoreboard?
A perfect scoreboard shows every goal the instant it happens, and everyone in the stadium
sees the same score. A cheaper scoreboard might be a few seconds late, and people in
different corners might see slightly different scores for a moment, but it always catches up.
Consistency models are names for how honest the scoreboard promises to be.
:::

A **consistency model** is a contract: which values a read is allowed to return, given the
writes that happened. From strongest to weakest:

- **Linearizable** (strong consistency, atomic consistency): the system behaves as if there
  were a single copy of the data and every operation took effect at one instant between its
  start and end. Once any read returns a new value, every later read (by anyone) returns it
  too. Needed for leader election, locks, uniqueness ("is this username taken?") and
  balances. Costs: coordination on every operation, and unavailability when a majority cannot
  be reached.
- **Sequential**: all clients see operations in the same order, and each client's own
  operations stay in order, but that order may lag real time.
- **Causal**: operations that are causally related (a reply and the message it answers) are
  seen in that order by everyone; unrelated operations may be seen in different orders. The
  strongest model that stays available during network partitions.
- **Session guarantees**: read-your-writes, monotonic reads, monotonic writes, and
  writes-follow-reads, scoped to one client session. A practical middle ground.
- **Eventual**: if writes stop, all replicas eventually return the same value. It says
  nothing about what you see in the meantime.

```mermaid
flowchart TD
  SS["Strict serializable: serializable plus real-time order"] --> LIN["Linearizable"]
  SS --> SER["Serializable: transactions as if one at a time"]
  LIN --> SEQ["Sequential"]
  SEQ --> CAU["Causal"]
  CAU --> SES["Session guarantees: read-your-writes, monotonic reads"]
  SES --> EV["Eventual"]
```

:::concept Serializable is not linearizable
These two words are easy to mix up. **Serializability** is an *isolation* property of
*transactions* over many objects: the result equals some one-at-a-time order (Volume 3,
chapter 6). It says nothing about real time; that order can be "in the past". **Linearizability**
is a *recency* property of *single objects*: reads see the latest write in real time. A
single-node PostgreSQL with `SERIALIZABLE` gives both. Reading from an async replica at
`SERIALIZABLE` is serializable but not linearizable (you may read the past). **Strict
serializability** combines both, and it is what Google Spanner calls external consistency.
:::

What real systems offer:

| System | Default | Stronger option |
|---|---|---|
| PostgreSQL primary | Linearizable single node (read committed isolation) | `SERIALIZABLE` for strict serializability |
| PostgreSQL async replica | Eventual, typically ms behind | `remote_apply` commits or LSN-token routing |
| MongoDB replica set | Reads from primary; `w: "majority"` writes by default since 5.0 | `readConcern: "linearizable"`, causal sessions |
| DynamoDB | Eventually consistent reads | `ConsistentRead: true` (2× read cost), transactions |
| Cassandra / ScyllaDB | Per query (`ONE`, `LOCAL_QUORUM` …) | Quorums, lightweight transactions |
| Azure Cosmos DB | Session | Strong, bounded staleness, consistent prefix, eventual (5 levels) |
| Spanner, CockroachDB | Serializable, consensus per shard | Spanner: strict serializable by default |

:::tip Pick per operation, not per database
Most apps need strong guarantees for a few operations (payments, stock, uniqueness, auth) and
can serve everything else from eventually consistent copies. Design those few paths to hit
the leader or use quorum and transactions, and let caches and replicas handle the bulk.
:::

## Practice

:::question Q1. Your app uses one primary and two asynchronous replicas. The primary crashes and a replica is promoted. Can acknowledged writes be lost?
**Answer:** Yes. With asynchronous replication the primary acknowledges a commit after its
own disk flush, before any replica has it. Transactions committed in the last moments before
the crash may never have reached the promoted replica. Synchronous or quorum commit prevents
this at the cost of commit latency.
:::

:::question Q2. Which guarantee is broken when a user posts a comment, reloads, and the comment is missing?
**Answer:** Read-your-writes. The reload read from a replica that had not applied the write
yet. Fix it by reading the user's own recent changes from the leader, or by routing reads with
a replication position token.
:::

:::question Q3. With N = 5, which (W, R) pairs guarantee that reads overlap the latest write: (3, 3), (2, 3), (1, 5), (4, 1)?
**Answer:** The rule is R + W > N, so R + W must be at least 6. (3, 3) = 6 yes, (2, 3) = 5
no, (1, 5) = 6 yes, (4, 1) = 5 no.
:::

:::question Q4. What does this query return?
```sql
SELECT '0/16B3748'::pg_lsn >= '0/16B3700'::pg_lsn AS caught_up,
       pg_wal_lsn_diff('0/16B3748', '0/16B3700') AS bytes_ahead;
```

**Answer:** The first LSN is 0x48 = 72 bytes further along the WAL than the second:

```text
 caught_up | bytes_ahead
-----------+-------------
 t         |          72
(1 row)
```
:::

:::question Q5. Why is last-write-wins with server timestamps risky for a shopping cart?
**Answer:** Two concurrent edits (added a lamp on the phone, added a book on the laptop) are
not ordered; LWW keeps one and silently discards the other. Clock skew can even make the
earlier edit win. A cart needs a merge (for example an OR-Set CRDT) or a single leader per
cart.
:::

:::question Q6. Two version vectors are {A: 3, B: 1} and {A: 2, B: 2}. How do they relate?
**Answer:** They are concurrent: the first has seen more updates from A (3 > 2), the second
has seen more from B (2 > 1). Neither includes the other, so both versions must be kept as
siblings and merged.
:::

:::question Q7. What is the difference between linearizable and serializable?
**Answer:** Linearizability is about single objects and real-time recency: once a new value is
visible to anyone, no one sees an older one. Serializability is about transactions over many
objects behaving as if run one at a time, in some order that need not match real time. Strict
serializability is both.
:::

:::question Q8. Why do multi-region setups usually use synchronous replication inside a region but asynchronous between regions?
**Answer:** A round trip between zones in one region is about 0.5–2 ms, cheap enough to add
to every commit and enough to survive a zone failure without losing data. Between continents
it is 70–250 ms, which would make every commit that slow, so cross-region copies are
asynchronous and accept a small data-loss window if a whole region fails.
:::

:::exercise Route reads with replication tokens
The platform team keeps a table of replicas and the LSN each one has replayed, refreshed every
second. After a write, the API stores the commit LSN in the user's session. Write a query
that picks, for a token of `0/5000120`, the replica that has the write and is least loaded,
or returns `primary` if none has caught up.

**Solution**

```sql
CREATE TABLE replica_status (
  name text PRIMARY KEY, replay_lsn pg_lsn NOT NULL, active_queries int NOT NULL);
INSERT INTO replica_status VALUES
  ('replica-1', '0/5000100', 3),
  ('replica-2', '0/5000200', 12),
  ('replica-3', '0/5000180', 7);

SELECT coalesce(
  (SELECT name FROM replica_status
   WHERE replay_lsn >= '0/5000120'::pg_lsn
   ORDER BY active_queries LIMIT 1),
  'primary') AS route_to;
```

```text
 route_to
-----------
 replica-3
(1 row)
```

Replica 1 is the least loaded but has not replayed the write, so replica 3 wins. With a token
of `0/5000300` the query returns `primary`. In production, cache the status for a second or
two and fall back to the primary on any doubt.
:::

:::exercise A PN-Counter for stock adjustments
Warehouses in two regions adjust a product's stock offline (receiving and selling) and sync
later. Extend the G-Counter idea into a PN-Counter: track increments and decrements per region,
merge with max per slot, and compute the current value. Apply the gossiped states below,
including a stale and a duplicate message.

**Solution**

```sql
CREATE TABLE stock_counter (
  product_id int, region text,
  inc bigint NOT NULL DEFAULT 0, dec bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (product_id, region));

CREATE FUNCTION merge_stock(p int, r text, i bigint, d bigint) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO stock_counter VALUES (p, r, i, d)
  ON CONFLICT (product_id, region) DO UPDATE
    SET inc = greatest(stock_counter.inc, EXCLUDED.inc),
        dec = greatest(stock_counter.dec, EXCLUDED.dec);
$$;

SELECT merge_stock(15, 'eu', 40, 12);
SELECT merge_stock(15, 'us', 10, 3);
SELECT merge_stock(15, 'eu', 40, 9);    -- stale: fewer decrements than we know about
SELECT merge_stock(15, 'us', 10, 3);    -- duplicate

SELECT product_id, sum(inc) - sum(dec) AS stock,
       sum(inc) AS received, sum(dec) AS sold
FROM stock_counter GROUP BY product_id;
```

```text
 product_id | stock | received | sold
------------+-------+----------+------
         15 |    35 |       50 |   15
(1 row)
```

The value converges no matter the order of messages. Note what it cannot do: if both regions
sell the last unit while disconnected, the counter goes negative. A CRDT guarantees
convergence, not business invariants.
:::

:::exercise Choose replication settings for three features
A company runs PostgreSQL (primary plus replicas) and Cassandra. For each feature, choose
where reads and writes go and which guarantees matter: (a) user's account settings page,
(b) a public product catalogue, (c) an IoT temperature feed of 200,000 writes per second
across two data centers.

**Solution**

- **(a) Account settings**: writes to the PostgreSQL primary with synchronous (quorum) commit
  across zones; the user's own settings are read from the primary or via LSN tokens
  (read-your-writes). Other users never read them, so no extra cost.
- **(b) Catalogue**: written rarely by staff, read constantly. Read from replicas and a cache
  with a TTL; seconds of staleness are fine. Use sticky replicas to avoid prices flickering
  between refreshes (monotonic reads).
- **(c) IoT feed**: Cassandra with N = 3 per data center, writes at `LOCAL_ONE` or
  `LOCAL_QUORUM`, reads at `LOCAL_QUORUM` for dashboards. Each reading is immutable (sensor id
  + timestamp key), so conflicts cannot happen and eventual consistency between data centers
  is acceptable.
:::

:::remember
- Replication gives availability, read scaling and locality. It is not a backup.
- Single-leader is the default; multi-leader suits multi-region writes and offline clients;
  leaderless (Cassandra-style) uses quorums with R + W > N.
- Asynchronous replication can lose acknowledged writes on failover; synchronous or quorum
  commit trades latency for safety. Sync within a region, async across regions.
- Lag bugs have names and fixes: read-your-writes (leader reads, LSN tokens), monotonic reads
  (sticky replicas), consistent prefix (same partition for related data).
- Concurrent means "neither saw the other", not "close timestamps". Version vectors detect it;
  LWW silently drops data.
- CRDTs converge automatically but cannot enforce invariants like "stock never below zero".
- Linearizable is about recency of single objects, serializable about transaction order;
  strict serializable is both. Choose the guarantee per operation.
:::
