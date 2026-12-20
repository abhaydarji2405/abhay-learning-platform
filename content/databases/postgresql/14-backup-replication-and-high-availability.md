# Backups, Replication and High Availability

:::goals
- Define RPO and RTO and use them to choose a backup and availability design
- Take and restore logical backups with pg_dump, pg_restore and pg_dumpall
- Explain physical backups, WAL archiving and point-in-time recovery, and the tools that automate them
- Set up streaming replication, choose synchronous or asynchronous commit, and measure replication lag
- Use logical replication with publications and subscriptions, including for major-version upgrades
- Describe automatic failover with Patroni and what managed services do for you
- Write and test a disaster-recovery runbook
:::

## RPO, RTO and Why Backups Are Not Enough

:::eli10 Homework on a computer
If your computer breaks, two questions matter. How much homework is lost? If you saved
yesterday, you lose a day of work. And how long until you can work again? If you have a spare
laptop ready, five minutes; if you must buy one, a week. Databases ask the same two questions,
and they have names: RPO (how much data you can lose) and RTO (how long you can be down).
:::

- **RPO (Recovery Point Objective)**: the maximum acceptable data loss, measured in time. "RPO
  of 5 minutes" means after a disaster you may lose at most the last 5 minutes of writes.
- **RTO (Recovery Time Objective)**: the maximum acceptable downtime until service is back.

They drive everything in this chapter:

| Technique | Protects against | Typical RPO | Typical RTO |
|---|---|---|---|
| Nightly `pg_dump` | Human error, total loss | Up to 24 h | Hours (restore + reindex) |
| Base backup + WAL archive (PITR) | Human error, corruption, total loss | Seconds to minutes | Minutes to hours |
| Asynchronous streaming replica | Server or zone failure | Seconds (lag) | Seconds to minutes (failover) |
| Synchronous replica | Server or zone failure | Zero | Seconds to minutes |
| Delayed replica / PITR | "Someone ran DELETE without WHERE" | Chosen point | Minutes |

The key insight: **replication is not a backup.** A replica copies your `DROP TABLE` within
milliseconds. You need both: replicas for availability, backups with history for recovery from
mistakes and corruption.

## Logical Backups: pg_dump and pg_restore

:::eli10 Writing the recipe instead of photographing the cake
A logical backup writes down the recipe: "make a table like this, put these rows in it". You
can cook it again in any kitchen, even a newer one. A physical backup is a photo of every
crumb exactly where it lies: perfect and fast to restore, but only into the same kind of
kitchen.
:::

`pg_dump` connects like a normal client and writes SQL (or an archive) that recreates one
database: schema, data, indexes, constraints, privileges. It runs inside a single
`REPEATABLE READ` transaction, so the dump is consistent even while the application keeps
writing, and it only takes `ACCESS SHARE` locks (which block DDL like `DROP TABLE`, but not
reads or writes).

```bash
# Custom format (-Fc): compressed, restorable selectively and in parallel. The usual choice.
pg_dump -h db.internal -U backup -d shop -Fc -f shop_2025-06-03.dump

# Directory format (-Fd) can dump in parallel too: one file per table
pg_dump -d shop -Fd -j 4 -f shop_2025-06-03.dir

# Plain SQL, schema only (handy for reviews and diffs)
pg_dump -d shop --schema-only -f shop_schema.sql

# One table, data only, as INSERTs that work on other databases
pg_dump -d shop -t public.products --data-only --inserts -f products.sql

# Roles and tablespaces are cluster-wide, so pg_dump does not include them:
pg_dumpall -h db.internal -U postgres --globals-only -f globals.sql
```

Restoring a custom or directory archive uses `pg_restore`:

```bash
createdb -h new-db -U postgres shop_restored
pg_restore -h new-db -U postgres -d shop_restored -j 8 --no-owner shop_2025-06-03.dump

# Restore just one table from the archive
pg_restore -d shop_restored -t orders --data-only shop_2025-06-03.dump

# See what is inside, edit the list, restore only the chosen items
pg_restore -l shop_2025-06-03.dump > items.txt
pg_restore -d shop_restored -L items.txt shop_2025-06-03.dump
```

The `-l` listing looks like this (shortened):

```text
;
; Archive created at 2025-06-03 02:00:04 UTC
;     dbname: shop
;     TOC Entries: 98
;     Format: CUSTOM
;     Dumped from database version: 18.1
;     Dumped by pg_dump version: 18.1
;
216; 1259 16390 TABLE public customers app_owner
218; 1259 16402 TABLE public orders app_owner
3412; 0 16390 TABLE DATA public customers app_owner
3414; 0 16402 TABLE DATA public orders app_owner
3260; 2606 16409 CONSTRAINT public orders orders_pkey app_owner
3266; 2606 16430 FK CONSTRAINT public orders orders_customer_id_fkey app_owner
```

Restore order is schema → data → indexes and constraints, which is why big restores spend most
of their time rebuilding indexes. `-j` parallelizes data loading and index builds.

:::concept Strengths and limits of logical backups
Strengths: portable across PostgreSQL major versions (dump with the **newer** `pg_dump` and
restore into the newer server: a classic upgrade path), across CPU architectures, and
selectively per table. Also the easiest way to copy a database into a test environment.

Limits: the dump is a snapshot at one moment, so RPO is the time since the last dump. Dumping and
especially restoring a 1 TB database takes hours. The long-running transaction holds back VACUUM
(Chapter 8) on a busy primary, so big dumps often run on a replica. And a dump captures no
history: you cannot restore "as of 14:32 yesterday".
:::

:::warning A backup you have never restored is a hope, not a backup
Common silent failures: the dump job's credentials expired months ago, the dump excludes a
schema, roles were never dumped so the restore fails on `GRANT`, or the dump file is on the same
disk that died. Automate a **restore test**: restore the latest backup into a scratch server
every day or week, run sanity queries (row counts, latest `created_at`), and alert if it fails.
:::

## Physical Backups, WAL Archiving and Point-in-Time Recovery

:::eli10 A photo plus a diary
Take a full photo of your room every Sunday. Then keep a diary of every single thing you change
during the week: "Monday 09:14 moved the lamp". To get your room back exactly as it was on
Wednesday at 15:00, start from Sunday's photo and replay the diary up to Wednesday 15:00, then
stop. The photo is the base backup; the diary is the WAL.
:::

PostgreSQL writes every change to the **write-ahead log** (WAL) before it changes data files
(Chapter 1). The WAL is a sequence of 16 MB segment files, addressed by an ever-growing **LSN**
(log sequence number), a byte position written like `5/A1000000`:

```sql
SELECT pg_current_wal_lsn() IS NOT NULL AS has_lsn,
       pg_walfile_name('5/A1000000') AS segment_file,
       pg_size_pretty(pg_wal_lsn_diff('5/A1000000', '5/9F000000')) AS distance;
```

```text
 has_lsn |       segment_file       | distance
---------+--------------------------+----------
 t       | 0000000100000005000000A1 | 32 MB
(1 row)
```

The segment file name encodes the timeline (`00000001`) and the position. The difference
between two LSNs is a number of bytes, which is exactly how replication lag is measured later in
this chapter.

Point-in-time recovery (PITR) combines:

1. A **base backup**: a copy of the data directory taken while the server runs
   (`pg_basebackup`, or a backup tool).
2. **Continuous WAL archiving**: every completed WAL segment is copied to safe storage.

To recover, restore the base backup, then let PostgreSQL replay archived WAL up to a target:
a timestamp, an LSN, a transaction ID or a named restore point.

```pgsql
-- postgresql.conf on the primary
wal_level = replica                     -- default; logical also works
archive_mode = on                       -- needs a restart
archive_command = 'pgbackrest --stanza=shop archive-push %p'
-- or, PostgreSQL 15+, an archive module instead of a shell command:
-- archive_library = 'basic_archive'
```

```bash
# Base backup with pg_basebackup: compressed tar, WAL included, progress shown
pg_basebackup -h db.internal -U replicator -D /backups/base_2025-06-03 \
  -Ft --compress=server-zstd -X stream -P

# PostgreSQL 17+: incremental backups (needs summarize_wal = on on the server)
pg_basebackup -D /backups/incr_2025-06-04 \
  --incremental=/backups/base_2025-06-03/backup_manifest
pg_combinebackup /backups/base_2025-06-03 /backups/incr_2025-06-04 -o /restore/full
```

Recovering to just before a mistake:

```pgsql
-- On the restored data directory: postgresql.conf (or postgresql.auto.conf)
restore_command = 'pgbackrest --stanza=shop archive-get %f "%p"'
recovery_target_time = '2025-06-03 14:31:00+00'   -- just before the bad DELETE
recovery_target_action = 'pause'                   -- inspect before going live
-- then create an empty recovery.signal file in the data directory and start the server
```

The server replays WAL to 14:31:00 and pauses. You connect, check that the deleted rows are
there, then either promote it (`SELECT pg_wal_replay_resume()` with action `promote`, or
`pg_promote()`) or copy the rescued rows back to production with `pg_dump -t` or
`postgres_fdw`. Recovery creates a new **timeline** (`00000002…`), so the history after 14:31
on the old timeline is not overwritten in the archive.

:::tip Use a real backup tool
Writing `archive_command` scripts yourself is error-prone (a script that returns success
without actually saving the file loses data silently). Use a maintained tool:

| Tool | Highlights |
|---|---|
| **pgBackRest** | Full, differential and incremental backups, parallel, compression, encryption, S3/GCS/Azure, backup verification, retention policies |
| **Barman** | Backup server for many PostgreSQL servers, streaming WAL, retention, cloud storage |
| **WAL-G** | Lightweight, cloud storage first, delta backups, popular in Kubernetes |

Managed services (RDS, Cloud SQL, Azure, Neon, Supabase) do base backups plus WAL archiving for
you and offer PITR within a retention window, typically 7 to 35 days. Know your provider's
window, and keep separate long-term logical dumps if you need older history.
:::

## Streaming Replication

:::eli10 A friend copying your notes live
Your friend sits next to you in class and copies every line you write, a moment after you
write it. If you get sick, your friend's notebook is almost exactly the same as yours and can
take over. Your friend can also let other people read from their copy, so you are not
disturbed. That friend is a streaming replica.
:::

A **standby** server starts from a base backup of the **primary** and then connects to it,
receiving WAL records as they are generated and replaying them continuously. The standby is a
byte-for-byte physical copy of the whole cluster (every database). With `hot_standby = on` (the
default) it accepts read-only queries: a **read replica**.

```mermaid
flowchart LR
  APP["Application writes"] --> P["Primary"]
  P -->|"WAL stream"| S1["Standby A: same zone"]
  P -->|"WAL stream"| S2["Standby B: other zone"]
  P -->|"archive_command"| AR["WAL archive in object storage"]
  RO["Read-only queries"] --> S1
  RO --> S2
```

Setting one up on self-managed servers:

```pgsql
-- On the primary
CREATE ROLE replicator WITH REPLICATION LOGIN PASSWORD :'repl_pw';
-- pg_hba.conf:  hostssl replication replicator 10.0.2.0/24 scram-sha-256
SELECT pg_create_physical_replication_slot('standby_a');
```

```bash
# On the standby host: clone the primary and write the connection settings (-R)
pg_basebackup -h primary.internal -U replicator -D /var/lib/postgresql/18/main \
  -X stream -S standby_a -R -P
# -R creates standby.signal and adds primary_conninfo / primary_slot_name
# to postgresql.auto.conf; then start PostgreSQL on the standby.
```

A **replication slot** makes the primary keep WAL until this standby has received it, so a
standby that disconnects for an hour can catch up instead of needing a new base backup. The
danger: an abandoned slot makes WAL pile up until the primary's disk is full. Cap it with
`max_slot_wal_keep_size` (13+) and monitor `pg_replication_slots`.

### Synchronous or asynchronous

By default replication is **asynchronous**: the primary confirms `COMMIT` to the client as soon
as the WAL is flushed **locally**. If the primary dies, transactions not yet sent to the standby
are lost (RPO = the lag, usually under a second). **Synchronous** replication makes `COMMIT`
wait for one or more standbys:

```pgsql
-- Wait for any 1 of the two named standbys (quorum)
synchronous_standby_names = 'ANY 1 (standby_a, standby_b)'
-- or the first available in priority order:  'FIRST 1 (standby_a, standby_b)'
```

`synchronous_commit` decides how far the commit must get, and can be set per transaction:

| Value | COMMIT returns after | Data safe if |
|---|---|---|
| `off` | WAL written to memory (flushed within ~3× `wal_writer_delay`) | Nothing crashes in the next few hundred ms |
| `local` | Local WAL flushed | Primary's disk survives |
| `remote_write` | Standby received it (in its OS memory) | Primary dies; standby's OS does not crash |
| `on` (default) | Standby flushed it to disk | Primary and standby do not both lose their disks |
| `remote_apply` | Standby replayed it (visible to reads there) | Same, plus read-your-writes on that standby |

The cost of synchronous replication is latency (every commit waits a network round trip) and
availability (if no synchronous standby answers, commits hang). That is why `ANY 1` with two
standbys is the common production choice. Low-value writes (analytics events, session touches)
can use `SET LOCAL synchronous_commit = off` to skip the wait.

### Measuring replication lag

On the primary, `pg_stat_replication` has one row per connected standby:

```pgsql
SELECT application_name, state, sync_state,
       pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn)) AS lag_size,
       flush_lag, replay_lag
FROM pg_stat_replication;
```

```text
 application_name |   state   | sync_state | lag_size |    flush_lag    |   replay_lag
------------------+-----------+------------+----------+-----------------+-----------------
 standby_a        | streaming | quorum     | 128 kB   | 00:00:00.001035 | 00:00:00.00129
 standby_b        | streaming | quorum     | 46 MB    | 00:00:00.002211 | 00:00:01.80412
```

`standby_b` has flushed the WAL to disk but is 1.8 seconds behind in *replaying* it, probably
because a long read query on it is conflicting with replay. On a standby itself,
`now() - pg_last_xact_replay_timestamp()` gives the lag in time (misleading when the primary is
idle, since nothing new arrives to replay).

:::concept Read replicas and their surprises
- **Stale reads**: a user saves a profile on the primary, the next request reads from a replica
  and shows the old value. Route reads that must see the user's own writes to the primary for a
  few seconds, or compare LSNs (Volume 4, Chapter 13 and Volume 5, Chapter 9).
- **Query conflicts**: replay may need to remove row versions a long query on the standby still
  needs. The standby waits up to `max_standby_streaming_delay` (30 s), then cancels the query
  with "canceling statement due to conflict with recovery". `hot_standby_feedback = on` avoids
  cancellations by telling the primary to keep those rows, at the cost of bloat on the primary.
- **Everything is replicated**: all databases, all tables, at the physical level. You cannot
  replicate one table or replicate between major versions this way. That is logical
  replication's job.
:::

A **delayed standby** (`recovery_min_apply_delay = '1h'`) replays WAL one hour late, giving you a
running copy from which to rescue data after a destructive mistake, faster than a PITR restore.

## Logical Replication

:::eli10 Sending changes as messages, not photocopies
Instead of photocopying every page of your notebook, you send your friend messages: "added row
42 to the orders list", "changed row 7's status to shipped". Your friend can keep only the lists
they care about, can organise their notebook differently, and can even use a newer kind of
notebook.
:::

**Logical replication** decodes WAL into row-level changes (insert, update, delete, truncate)
and sends them for selected tables. The source defines a **publication**; the target creates a
**subscription**. Publications run fine in the browser (there is nothing to subscribe from it,
of course):

```sql
CREATE PUBLICATION shop_orders FOR TABLE orders, order_items;
-- PostgreSQL 15+: column lists and row filters
CREATE PUBLICATION eu_customers
  FOR TABLE customers (id, name, country) WHERE (country IN ('UK', 'Ireland', 'Spain'));
SELECT pubname, tablename, attnames
FROM pg_publication_tables ORDER BY pubname, tablename;
SELECT rowfilter FROM pg_publication_tables WHERE pubname = 'eu_customers';
```

```text
   pubname    |  tablename  |                   attnames
--------------+-------------+-----------------------------------------------
 eu_customers | customers   | {id,name,country}
 shop_orders  | order_items | {order_id,product_id,quantity,unit_price}
 shop_orders  | orders      | {id,customer_id,status,ordered_at,shipped_at}
(3 rows)

                              rowfilter
---------------------------------------------------------------------
 (country = ANY (ARRAY['UK'::text, 'Ireland'::text, 'Spain'::text]))
(1 row)
```

On the subscriber, the tables must already exist (logical replication does not copy DDL):

```pgsql
-- On the target server
CREATE SUBSCRIPTION shop_orders_sub
  CONNECTION 'host=primary.internal dbname=shop user=replicator sslmode=verify-full'
  PUBLICATION shop_orders
  WITH (copy_data = true);           -- initial copy of existing rows, then stream changes

SELECT subname, received_lsn, latest_end_lsn, last_msg_receipt_time
FROM pg_stat_subscription;
```

Requirements and limits to know:

- The publisher needs `wal_level = logical` (restart required).
- `UPDATE` and `DELETE` need a **replica identity** to find the row on the subscriber: the
  primary key by default. Tables without one can only replicate inserts, or must use
  `REPLICA IDENTITY FULL` (slow).
- **Not replicated**: DDL (apply schema changes to both sides yourself, subscriber first for
  additions), sequence values (set them after a switchover), large objects.
- Conflicts (a duplicate key on the subscriber) stop the subscription until you resolve them.
  PostgreSQL 18 logs conflicts in detail and counts them in `pg_stat_subscription_stats`.

Use cases:

1. **Major-version upgrades with minimal downtime**: subscribe a new PostgreSQL 18 server to the
   old one, let it catch up, stop writes for a moment, fix sequences, switch the application.
   PostgreSQL 17's `pg_createsubscriber` can turn a physical standby into a logical subscriber,
   avoiding the initial copy of a big database.
2. **Partial replication**: send some tables to an analytics database or a microservice.
3. **Consolidation**: many regional databases feeding one central one.
4. **Change data capture**: tools such as Debezium read the same logical decoding stream to feed
   Kafka, search indexes or warehouses (Volume 5, Chapter 8).

:::note Version highlights
PostgreSQL 15: row filters, column lists, `FOR TABLES IN SCHEMA`. 16: logical decoding on
standbys, parallel apply of large transactions, origin filtering for bidirectional setups. 17:
failover slots (`sync_replication_slots`) so subscribers survive a primary failover,
`pg_createsubscriber`, and `pg_upgrade` keeps logical slots. 18: replication of stored generated
columns (`publish_generated_columns`), better conflict reporting, and parallel streaming as the
default for new subscriptions.
:::

## Failover and High Availability

:::eli10 A substitute teacher who is always ready
If the teacher is ill, a substitute who already knows the lesson plan steps in. But someone has
to decide that the teacher is really ill (not just late), tell the class who is in charge now,
and make sure the old teacher does not walk back in and teach a different lesson at the same
time. Automatic failover is that whole process.
:::

**Failover** means promoting a standby to primary when the primary fails. The promotion itself is
one command (`pg_ctl promote` or `SELECT pg_promote()`). The hard parts are around it:

1. **Detecting failure correctly**: a slow network is not a dead server.
2. **Choosing the best standby**: the one with the most WAL (and synchronous if possible).
3. **Fencing the old primary**: if it comes back and accepts writes, you have **split brain**:
   two primaries with diverging data.
4. **Redirecting clients** to the new primary.
5. **Rebuilding the old primary** as a standby: `pg_rewind` resynchronizes it quickly instead of
   a full base backup.

PostgreSQL itself does not do automatic failover. The standard self-hosted tool is **Patroni**:
an agent on each node that stores cluster state and a leader lock in a distributed
consensus store (etcd, Consul, ZooKeeper or Kubernetes). Only the node holding the lock may be
primary; if the primary cannot renew it, it demotes itself, and a standby takes the lock and
promotes. Clients find the primary through HAProxy or a load balancer that asks Patroni's REST
API, or through DNS or a virtual IP. Kubernetes operators (CloudNativePG, Zalando's operator,
Crunchy PGO) wrap the same ideas.

Clients can also help themselves: libpq-based drivers accept several hosts and pick the writable
one:

```bash
psql "postgresql://app_user@db1.internal,db2.internal,db3.internal/shop\
?target_session_attrs=read-write"
```

A failover drill with Patroni's CLI looks like this:

```text
$ patronictl -c /etc/patroni.yml list
+ Cluster: shop -----------+---------+-----------+----+-----------+
| Member | Host            | Role    | State     | TL | Lag in MB |
+--------+-----------------+---------+-----------+----+-----------+
| pg1    | 10.0.1.11:5432  | Leader  | running   |  7 |           |
| pg2    | 10.0.2.12:5432  | Replica | streaming |  7 |         0 |
| pg3    | 10.0.3.13:5432  | Replica | streaming |  7 |         0 |
+--------+-----------------+---------+-----------+----+-----------+

$ patronictl -c /etc/patroni.yml switchover --leader pg1 --candidate pg2 --force
```

After the switchover `pg2` is the leader on timeline 8 and `pg1` rejoins as a replica. Practise
planned switchovers regularly; they exercise the same machinery as an unplanned failover.

### Managed high availability

Most teams should let a managed service run HA. What they typically provide (check your
provider's current documentation for exact numbers):

| Service style | How HA works | What you still own |
|---|---|---|
| Amazon RDS Multi-AZ | A synchronous standby in another zone; automatic failover in about a minute; DNS endpoint moves | Connection retry logic, read replica routing |
| Amazon Aurora PostgreSQL | Storage replicated six ways across three zones; replicas share storage; fast failover to a replica | Same, plus cost awareness |
| Google Cloud SQL / AlloyDB, Azure Flexible Server | Regional standby with automatic failover | Same |
| Neon, Supabase and similar | Separated storage and compute (Neon), PITR, branching, read replicas | Plan limits, extension list, region choice |

Whatever the platform, the application must **retry** on connection errors and on failed
transactions during the failover window, and must not cache DNS forever.

## A Disaster-Recovery Runbook

:::eli10 A fire drill
Schools practise fire drills so that when there is a real fire, nobody has to think: everyone
knows the door, the route and the meeting point. A runbook is the written fire drill for your
database, and you practise it before you need it.
:::

A runbook is a short document anyone on call can follow at 3 a.m. A template:

1. **Targets**: RPO = 1 minute, RTO = 30 minutes for the primary database. Owner and escalation.
2. **Inventory**: primary, standbys, zones, backup tool and repository location, WAL archive,
   retention (PITR 14 days, monthly logical dumps kept 1 year in another account/region).
3. **Scenarios and steps**:
   - *Primary failure*: confirm automatic failover happened (`patronictl list` or provider
     console); check application error rates; rebuild the failed node as a replica.
   - *Zone or region loss*: promote the cross-region replica or restore from the off-region
     backup; update DNS/connection strings; accept the documented RPO.
   - *Human error* ("orders deleted at 14:31"): do **not** fail over (the replicas have the
     delete too). Restore PITR to a new server at 14:30:59, verify, copy the rows back, record
     what was lost after the restore point.
   - *Corruption*: run `amcheck` (Chapter 12), fail over to a replica if it is clean, otherwise
     restore from backup.
4. **Verification queries** after any recovery: row counts for key tables, `max(created_at)`,
   a few known records, application smoke tests.
5. **Communication**: who tells customers, status page, incident channel.
6. **Practice**: a restore test every week (automated), a failover drill every quarter, a full
   region exercise every year. Record the actual RTO each time.

:::warning The 3-2-1 rule applies to databases too
Keep at least **3** copies of your data, on **2** different storage types, with **1** copy in
another location or account. Backups in the same cloud account as the database are lost if the
account is compromised or deleted; many providers offer cross-account or cross-region backup
copies, and some offer immutable (write-once) backup storage against ransomware.
:::

## Practice

:::question Q1. Your RPO is 5 minutes. Is a nightly pg_dump enough?
**Answer:** No. A nightly dump can lose up to 24 hours of data. You need continuous WAL archiving
with base backups (PITR) or a managed service's PITR, plus replication if the RTO is also short.
Keep the nightly dump as an extra, portable copy.
:::

:::question Q2. Why is a streaming replica not a backup?
**Answer:** It copies every change within seconds, including mistakes: a `DROP TABLE` or a
`DELETE` without `WHERE` reaches the replica almost immediately. A backup must preserve history
so you can go back to a point before the mistake (PITR or a delayed standby).
:::

:::question Q3. Which pg_dump format would you choose to restore a 200 GB database as fast as possible, and why?
**Answer:** Custom (`-Fc`) or directory (`-Fd`). Both allow `pg_restore -j N` to load tables and
build indexes in parallel, and selective restores. Directory format can also be *dumped* in
parallel with `pg_dump -j`. Plain SQL can only be replayed by one psql session.
:::

:::question Q4. What does this return, and what is it used for?
```pgsql
SELECT pg_size_pretty(pg_wal_lsn_diff('5/A1000000', '5/9F000000'));
```
**Answer:** `32 MB`. LSNs are byte positions in the WAL, and their difference is a number of
bytes. Comparing the primary's current LSN with a standby's replay LSN gives replication lag in
bytes.
:::

:::question Q5. What is the trade-off of synchronous_standby_names = 'FIRST 1 (s1)' with a single standby?
**Answer:** Zero data loss on failover, but every commit waits for a network round trip, and if
`s1` goes down, commits on the primary hang until it returns or the setting is changed. Using
two standbys with `ANY 1 (s1, s2)` keeps zero data loss while tolerating one standby failure.
:::

:::question Q6. Name three things logical replication does not replicate.
**Answer:** DDL (schema changes), sequence values, and large objects. Also, tables without a
replica identity (usually a primary key) cannot replicate `UPDATE` and `DELETE` unless set to
`REPLICA IDENTITY FULL`.
:::

:::question Q7. What is split brain, and how does Patroni prevent it?
**Answer:** Two servers both acting as primary and accepting writes, so their data diverges.
Patroni keeps a leader lock with a time limit in a consensus store (etcd, Consul, Kubernetes).
Only the lock holder may be primary; a primary that cannot renew the lock demotes itself before
another node is allowed to take over.
:::

:::exercise Design backups for the shop
The shop's business owner says: "We can lose at most one minute of orders, and the site may be
down at most 30 minutes. We must be able to undo mistakes from the last two weeks. We are on a
single cloud provider." Write a backup and availability design that meets this: components,
settings, retention, and how you would test it.

**Solution**

- **Availability (RTO 30 min)**: a primary plus one synchronous-quorum standby in another zone
  (`ANY 1` with two standbys if write latency allows; otherwise asynchronous with sub-second
  lag, which meets a 1-minute RPO). Automatic failover with the managed service's Multi-AZ
  feature or Patroni. Application retries on connection errors.
- **RPO 1 minute and two weeks of undo**: continuous WAL archiving to object storage with
  pgBackRest (or the provider's PITR), `archive_timeout = '60s'` so a quiet server still ships a
  segment at least every minute, daily full or differential base backups, retention 14 days.
- **Off-site copy**: copy backups to a second region or account; weekly `pg_dump -Fc` kept for a
  year for portable long-term history, plus `pg_dumpall --globals-only`.
- **Monitoring**: alert on archive failures (`pg_stat_archiver.failed_count`, age of
  `last_archived_time`), replication lag, slot retention, backup age.
- **Testing**: automated daily restore of the latest backup to a scratch server with sanity
  queries; quarterly PITR drill to a chosen timestamp; quarterly switchover; record measured RTO.

The archiver statistics, which you can query in the browser too (archiving is off there, so the
counters are zero):

```sql
SELECT archived_count, failed_count, last_archived_wal, last_failed_wal
FROM pg_stat_archiver;
```

```text
 archived_count | failed_count | last_archived_wal | last_failed_wal
----------------+--------------+-------------------+-----------------
              0 |            0 |                   |
(1 row)
```
:::

:::exercise Plan a major-version upgrade with logical replication
The shop runs PostgreSQL 14 and must move to 18 with less than one minute of write downtime.
Write the step-by-step plan, including the SQL for the publication, the subscription, and the
sequence fix at cutover. Run the publication part in the browser.

**Solution**

1. Set `wal_level = logical` on the 14 server (restart in a maintenance window).
2. Create the 18 server and load the **schema only**: `pg_dump --schema-only` from 14,
   restored on 18 (plus `pg_dumpall --globals-only` for roles).
3. On 14: create a publication for all tables. On 18: create the subscription with
   `copy_data = true`; wait until the initial copy finishes and lag is near zero.
4. Test the application against 18 in read-only mode; compare row counts per table.
5. **Cutover**: stop writes (put the app in maintenance mode or revoke the app role's write
   privileges), wait until the subscription has applied everything, **set sequences** on 18,
   point the app at 18, re-enable writes. Keep 14 untouched for rollback.
6. Afterwards: drop the subscription on 18 and the publication on 14.

```sql
-- On the old server (the browser plays its part)
CREATE PUBLICATION upgrade_pub FOR ALL TABLES;
SELECT pubname, puballtables FROM pg_publication;
-- At cutover, generate the statements that set each sequence on the new server
SELECT format('SELECT setval(%L, %s);', s.schemaname || '.' || s.sequencename,
              coalesce(s.last_value, 1)) AS run_on_new_server
FROM pg_sequences s
ORDER BY s.sequencename;
```

```text
   pubname   | puballtables
-------------+--------------
 upgrade_pub | t
(1 row)

               run_on_new_server
-----------------------------------------------
 SELECT setval('public.categories_id_seq', 9);
 SELECT setval('public.customers_id_seq', 12);
 SELECT setval('public.employees_id_seq', 12);
 SELECT setval('public.orders_id_seq', 28);
 SELECT setval('public.products_id_seq', 20);
 SELECT setval('public.reviews_id_seq', 18);
(6 rows)
```

```pgsql
-- On the new PostgreSQL 18 server
CREATE SUBSCRIPTION upgrade_sub
  CONNECTION 'host=old-db.internal dbname=shop user=replicator sslmode=verify-full'
  PUBLICATION upgrade_pub WITH (copy_data = true);
```

Sequences are not replicated, so the generated `setval` statements (run with the old server's
final values, ideally with a safety margin) prevent duplicate-key errors on the first inserts
after cutover. Identity columns use sequences too, which is why they appear in the list.
:::

:::exercise Measure and alert on replication lag
Write the monitoring query your alerting system should run on the primary every minute. It must
return one row per standby with lag in bytes and seconds, and a `status` column that says
`ok`, `warning` (over 16 MB or 30 s) or `critical` (over 1 GB or 5 min, or not streaming).
Because the browser has no standbys, test the classification logic with a `VALUES` list that
imitates `pg_stat_replication` rows.

**Solution**

```sql
WITH replication (application_name, state, lag_bytes, replay_lag) AS (
  VALUES ('standby_a', 'streaming', 131072::numeric,     interval '0.0013 s'),
         ('standby_b', 'streaming', 48234496::numeric,   interval '1.8 s'),
         ('standby_c', 'catchup',   2147483648::numeric, interval '7 min')
)
SELECT application_name, state,
       pg_size_pretty(lag_bytes) AS lag,
       replay_lag,
       CASE
         WHEN state <> 'streaming' OR lag_bytes > 1024^3
              OR replay_lag > interval '5 min'                 THEN 'critical'
         WHEN lag_bytes > 16 * 1024^2 OR replay_lag > interval '30 s' THEN 'warning'
         ELSE 'ok'
       END AS status
FROM replication
ORDER BY application_name;
```

```text
 application_name |   state   |   lag   |  replay_lag   |  status
------------------+-----------+---------+---------------+----------
 standby_a        | streaming | 128 kB  | 00:00:00.0013 | ok
 standby_b        | streaming | 46 MB   | 00:00:01.8    | warning
 standby_c        | catchup   | 2048 MB | 00:07:00      | critical
(3 rows)
```

On the real primary replace the CTE with:

```pgsql
SELECT application_name, state,
       pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn) AS lag_bytes,
       coalesce(replay_lag, interval '0') AS replay_lag
FROM pg_stat_replication
```

Also alert when a standby you expect is **missing** from `pg_stat_replication` entirely (it has
disconnected), and on inactive replication slots.
:::

:::remember
- RPO is how much data you may lose, RTO how long you may be down; both decide the design.
- Replication gives availability; backups with history give recovery from mistakes. You need
  both, and you need tested restores.
- pg_dump is consistent, portable and selective; use -Fc or -Fd with parallel pg_restore, and
  pg_dumpall --globals-only for roles.
- PITR = base backup + continuous WAL archive; use pgBackRest, Barman, WAL-G or managed PITR.
  PostgreSQL 17 adds incremental base backups.
- Streaming replicas replay WAL; asynchronous risks losing the lag, synchronous costs latency;
  ANY 1 of two standbys is a common balance. Watch lag and replication slots.
- Logical replication sends row changes for chosen tables, across major versions; it does not
  copy DDL or sequences.
- Automatic failover needs detection, fencing and client redirection: Patroni or a managed
  service, plus application retries.
- Write a runbook, follow 3-2-1, and practise restores and failovers on a schedule.
:::
