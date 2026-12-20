# CAP, PACELC and Distributed Transactions

:::goals
- State the CAP theorem precisely and explain what it does and does not say
- Use PACELC to reason about the latency cost of consistency when nothing is broken
- Walk through two-phase commit, see why it blocks, and know where it is still used
- Design sagas with compensating steps, using orchestration or choreography
- Build a transactional outbox and an idempotent consumer (inbox) in PostgreSQL
- Explain why "exactly-once delivery" is a myth and what "effectively once" really means
- Describe how distributed SQL databases (Spanner, CockroachDB) use consensus and clocks
:::

Inside one PostgreSQL server, a transaction is easy to reason about: `BEGIN`, a few
statements, `COMMIT`, and either everything happened or nothing did (Volume 2, chapter 12).
The moment your data lives on two machines, two services or two regions, that promise gets
expensive. This chapter is about what you can and cannot have once the network is part of
your transaction, and the patterns teams use in production instead of wishing it away.

## Why the Network Changes Everything

:::eli10 Passing notes in class
You pass a note to a friend across the room. Maybe it arrives. Maybe the teacher grabs it.
Maybe your friend reads it and nods, but you were looking away. If you get no answer, you
cannot tell which of those happened. That is life for computers talking over a network.
:::

On one machine, a function call either returns or the whole process crashes. Across a
network, there is a third outcome: **you do not know**. A request with no reply could mean:

- the request was lost before it arrived,
- the other side is slow (a 2-second garbage-collection pause, an overloaded disk),
- the other side did the work and crashed before replying,
- the reply was lost on the way back.

From the caller's side these look identical. This is **partial failure**, and it is the root
of every pattern in this chapter. Two more facts make it worse: there is **no shared clock**
(server clocks drift, NTP corrections can jump time backwards), and messages can be **delayed,
duplicated or reordered**. Designs that assume otherwise ("the network is reliable", "latency
is zero") fail in production, usually at the worst moment.

## The CAP Theorem, Honestly

:::eli10 Two shop branches and a broken phone line
A shop has two branches that share one stock list by phone. There is one concert ticket left.
The phone line breaks. A customer walks into each branch and asks for the ticket. Each branch
can either say "sorry, I cannot check with the other branch, come back later" (correct but
unhelpful) or sell the ticket (helpful, but now two people may own the same ticket). There is
no third choice while the line is down.
:::

The CAP theorem (Eric Brewer's conjecture, proved by Gilbert and Lynch in 2002) says that a
distributed data store cannot provide all three at once:

- **C, Consistency**: here it means **linearizability** (chapter 9): every read sees the most
  recent write, as if there were one copy.
- **A, Availability**: every request to a node that is up gets a non-error response.
- **P, Partition tolerance**: the system keeps working when the network drops messages
  between nodes.

The honest reading is: **network partitions will happen, so P is not optional. When one
happens, a node that cannot reach the others must either refuse (keep C, lose A) or answer
with possibly stale or conflicting data (keep A, lose C).** "Pick two of three" is misleading,
because nobody gets to pick "no partitions". A single-node database is "CA" only in the
sense that it has no network between replicas to partition.

The simulation books the last seat on two replicas while the link between them is down:

```js
// Two replicas of a seat-booking counter. A partition cuts the link between them.
function makeCluster(mode) {
  const nodes = { A: { seatsLeft: 1 }, B: { seatsLeft: 1 } };
  let partitioned = false;
  let bookings = 0;
  return {
    partition: () => (partitioned = true),
    book(at) {
      const other = at === "A" ? "B" : "A";
      if (partitioned && mode === "CP") return `${at}: error, cannot reach ${other}`;
      if (nodes[at].seatsLeft < 1) return `${at}: sold out`;
      nodes[at].seatsLeft--;
      bookings++;
      if (!partitioned) nodes[other].seatsLeft = nodes[at].seatsLeft; // replicate
      return `${at}: booked`;
    },
    summary: () => `${bookings} booking(s) for 1 seat`,
  };
}

for (const mode of ["CP", "AP"]) {
  const c = makeCluster(mode);
  c.partition();
  console.log(`${mode}: ${c.book("A")} | ${c.book("B")} | ${c.summary()}`);
}
```

```text
CP: A: error, cannot reach B | B: error, cannot reach A | 0 booking(s) for 1 seat
AP: A: booked | B: booked | 2 booking(s) for 1 seat
```

Real CP systems do better than this two-node toy: with three or five nodes, the side that
still has a **majority** keeps serving, and only the minority side refuses. That is how etcd,
ZooKeeper, Consul, Spanner, CockroachDB and MongoDB (with majority writes) behave.

| Behaviour during a partition | Systems (typical configuration) | Good for |
|---|---|---|
| CP: minority side refuses or times out | etcd, ZooKeeper, Spanner, CockroachDB, YugabyteDB, MongoDB majority | Money, stock, uniqueness, locks, config |
| AP: every side keeps answering, reconcile later | Cassandra at `ONE`, DynamoDB eventually consistent reads, CouchDB, DNS | Carts, feeds, metrics, presence |

:::warning CAP labels are blunt tools
Most real systems are neither purely CP nor purely AP: Cassandra at `QUORUM` behaves very
differently from Cassandra at `ONE`; a PostgreSQL primary with async replicas loses
availability for writes if the primary is cut off, but its replicas keep serving stale reads.
CAP also only talks about linearizability and total partitions. Describe a system by **which
operations** stay available and **which guarantees** hold during which failures, not with a
two-letter label.
:::

## PACELC: The Trade-off You Pay Every Day

Partitions are rare (minutes per year in a good cloud region). What you pay for every single
request is **latency**. Daniel Abadi's **PACELC** extends CAP:

> If there is a **P**artition, choose **A**vailability or **C**onsistency;
> **E**lse (normal operation), choose **L**atency or **C**onsistency.

Strong consistency across replicas needs coordination (a round trip to a majority) on writes,
and often on reads. Skipping coordination is faster but returns older data.

| System (default settings) | During partition | Else | What that means |
|---|---|---|---|
| DynamoDB, Cassandra, ScyllaDB | PA | EL | Fast local answers, eventual by default; opt into strong reads or quorums |
| Spanner, CockroachDB, YugabyteDB | PC | EC | Every write waits for a majority; reads may wait for clocks or leases |
| MongoDB (majority writes, primary reads) | PC | EC | Writes wait for a majority of the replica set |
| PostgreSQL + synchronous standby | PC | EC | Commit waits for the standby's flush |
| PostgreSQL + async read replicas | PA for reads | EL | Replica reads are fast and may be stale |

Some numbers that make the "else" part concrete:

| Operation | Typical latency |
|---|---|
| Local PostgreSQL commit on SSD | 0.2–2 ms |
| Consensus write, three zones in one region | 2–10 ms |
| Consensus write, three regions on one continent | 20–60 ms |
| Consensus write spanning continents | 100–300 ms |

:::tip Put the leader near the writers
Distributed SQL databases let you pin where data lives: CockroachDB's regional tables and
`REGIONAL BY ROW`, Spanner's leader region, YugabyteDB's tablespaces. Keep a European user's
rows led from Europe and most of their transactions stay at single-region latency while still
surviving a zone failure.
:::

## Two-Phase Commit (2PC)

:::eli10 The wedding vows
At a wedding, the officiant asks the first person "do you?" and waits for "I do", then asks
the second. Only after both say yes does the officiant say "you are married". If either says
no, nobody is married. And once someone has said "I do", they cannot walk away while waiting;
they are stuck until the officiant announces the result.
:::

**Two-phase commit** makes several databases (participants) commit or abort together,
directed by a **coordinator**:

1. **Prepare phase**: the coordinator asks each participant to prepare. A participant writes
   all its changes durably and promises that it *can* commit, keeping its locks. It votes YES
   or NO.
2. **Commit phase**: if every vote is YES, the coordinator writes "COMMIT" to its own durable
   log (the point of no return) and tells everyone to commit. Any NO, or a timeout, means
   ABORT.

```mermaid
sequenceDiagram
  participant C as Coordinator
  participant O as Orders DB
  participant P as Payments DB
  C->>O: PREPARE
  C->>P: PREPARE
  O-->>C: YES, prepared
  P-->>C: YES, prepared
  C->>C: write COMMIT decision to log
  C->>O: COMMIT PREPARED
  C->>P: COMMIT PREPARED
  O-->>C: done
  P-->>C: done
```

```js
// Two-phase commit: a coordinator and two participants (orders DB, payments DB).
function runTwoPhaseCommit({ votes, coordinatorCrashesAfterPrepare = false }) {
  const log = [];
  const participants = Object.keys(votes).map((name) => ({ name, state: "working" }));
  const outcome = () => participants.map((p) => `${p.name}: ${p.state}`).join(", ");

  // Phase 1: prepare. Each participant writes its changes durably and votes.
  for (const p of participants) {
    p.state = votes[p.name] ? "prepared (locks held)" : "aborted";
    log.push(`prepare -> ${p.name} votes ${votes[p.name] ? "YES" : "NO"}`);
  }
  if (coordinatorCrashesAfterPrepare) {
    log.push("coordinator crashes before deciding");
    return { log, outcome: outcome() };
  }
  // Phase 2: the decision is logged durably first, then sent to everyone.
  const decision = participants.every((p) => votes[p.name]) ? "COMMIT" : "ABORT";
  log.push(`decision logged: ${decision}`);
  for (const p of participants) p.state = decision === "COMMIT" ? "committed" : "aborted";
  return { log, outcome: outcome() };
}

const cases = {
  "all vote yes": { votes: { orders: true, payments: true } },
  "payments votes no": { votes: { orders: true, payments: false } },
  "coordinator crash": { votes: { orders: true, payments: true },
                         coordinatorCrashesAfterPrepare: true },
};
for (const [name, opts] of Object.entries(cases)) {
  const { log, outcome } = runTwoPhaseCommit(opts);
  console.log(`== ${name}\n  ${log.join("\n  ")}\n  result: ${outcome}`);
}
```

```text
== all vote yes
  prepare -> orders votes YES
  prepare -> payments votes YES
  decision logged: COMMIT
  result: orders: committed, payments: committed
== payments votes no
  prepare -> orders votes YES
  prepare -> payments votes NO
  decision logged: ABORT
  result: orders: aborted, payments: aborted
== coordinator crash
  prepare -> orders votes YES
  prepare -> payments votes YES
  coordinator crashes before deciding
  result: orders: prepared (locks held), payments: prepared (locks held)
```

The last case is the famous weakness: **2PC is a blocking protocol**. A prepared participant
has promised to obey the coordinator, so it cannot commit or abort on its own. It sits "in
doubt", holding row locks, until the coordinator comes back. Every other transaction that
touches those rows waits too.

### 2PC in PostgreSQL

PostgreSQL supports the participant side with `PREPARE TRANSACTION`, `COMMIT PREPARED` and
`ROLLBACK PREPARED`; an external coordinator (a transaction manager, or `postgres_fdw` in some
setups) drives it. It is **disabled by default** (`max_prepared_transactions = 0`), and that is
on purpose:

```sql
-- expect: error
BEGIN;
UPDATE products SET stock = stock - 1 WHERE id = 3;
PREPARE TRANSACTION 'order-1043';
SELECT stock FROM products WHERE id = 3;
```

```text
ERROR:  prepared transactions are disabled
HINT:  Set "max_prepared_transactions" to a nonzero value.

 stock
-------
    40
(1 row)
```

The failed `PREPARE TRANSACTION` rolled the transaction back, so the stock is unchanged. On a
server with the setting enabled, it looks like this:

```pgsql
-- Requires max_prepared_transactions > 0 (server restart)
BEGIN;
UPDATE products SET stock = stock - 1 WHERE id = 3;
PREPARE TRANSACTION 'order-1043';     -- survives crashes and restarts, keeps its locks

-- later, from any session, once the coordinator has decided:
COMMIT PREPARED 'order-1043';         -- or ROLLBACK PREPARED 'order-1043'

-- Forgotten prepared transactions hold locks and block VACUUM. Monitor them:
SELECT gid, prepared, owner FROM pg_prepared_xacts;
```

:::warning Orphaned prepared transactions
A prepared transaction whose coordinator never returns is not cleaned up automatically. It
keeps its locks and holds back the xmin horizon, so VACUUM stops removing dead rows across the
database and transaction ID wraparound gets closer. If you enable prepared transactions,
alert on any row in `pg_prepared_xacts` older than a few minutes.
:::

### Where 2PC is still the right tool

2PC is not dead; it moved **inside** databases. Spanner, CockroachDB, YugabyteDB and TiDB run
2PC across shards for multi-shard transactions. The trick is that each participant is not a
single machine but a **Raft or Paxos group**, so a participant (or the coordinator's record)
survives machine failures, and the blocking problem mostly disappears. Kafka transactions use
a similar idea for atomic writes across partitions. Java's XA transactions still exist in
enterprise systems.

What 2PC is **not** good for: coordinating independent microservices over HTTP. It couples
their availability (any service down blocks all), holds locks across network calls, and most
modern brokers and SaaS APIs cannot be 2PC participants at all.

## Sagas: Long Transactions as Steps with Undo

:::eli10 Booking a holiday
To book a holiday you book a flight, then a hotel, then a rental car. If the car company has
nothing left, you do not just give up: you cancel the hotel and cancel the flight, in reverse
order. Each booking has a matching "cancel" action. That plan, with its undo steps, is a saga.
:::

A **saga** splits a business transaction into a sequence of **local transactions**, each in one
service's database and each committed immediately. If step *k* fails, the saga runs
**compensating transactions** for steps *k−1 … 1*, in reverse, to semantically undo them.

Checkout as a saga:

| Step | Service | Action | Compensation |
|---|---|---|---|
| 1 | Inventory | Reserve stock | Release reservation |
| 2 | Payments | Charge card | Refund |
| 3 | Shipping | Create shipment | Cancel shipment |
| 4 | Orders | Mark order confirmed | (none: last step) |

Important properties:

- **Compensation is not rollback.** A refund is a new transaction; the customer may see both
  the charge and the refund on their statement. Emails already sent stay sent. Design
  compensations as business actions.
- **Compensations must succeed eventually**: retry them until they do, and make them
  idempotent (running "release reservation 77" twice must be safe).
- **Sagas give up isolation.** Other requests can see intermediate states (stock reserved for
  an order that will be cancelled). Countermeasures: **semantic locks** (status `pending`
  that other operations respect), put the step most likely to fail early, commutative updates,
  and re-reading values before acting on them.
- **Pivot step**: the step after which the saga can only go forward (for example, once a
  shipment has left, you retry until confirmation rather than compensating).

### Orchestration vs choreography

```mermaid
flowchart LR
  subgraph OR["Orchestration"]
    O["Checkout orchestrator"] -->|"reserve"| I1["Inventory"]
    O -->|"charge"| P1["Payments"]
    O -->|"ship"| S1["Shipping"]
  end
  subgraph CH["Choreography"]
    I2["Inventory"] -->|"StockReserved event"| P2["Payments"]
    P2 -->|"PaymentCharged event"| S2["Shipping"]
  end
```

| | Orchestration | Choreography |
|---|---|---|
| How | A central orchestrator tells each service what to do and tracks state | Each service reacts to events and emits its own |
| Visibility | The saga's state is in one place | Spread across services and topics |
| Coupling | Orchestrator knows every step | Services only know events |
| Best for | Many steps, complex compensation, need to answer "where is order 1043?" | 2–4 simple steps |
| Tools | Temporal, AWS Step Functions, Azure Durable Functions, Camunda | Kafka, SNS/SQS, EventBridge |

An orchestrator is essentially a **persistent state machine**. You can keep it in a table and
let the database refuse illegal transitions, so a buggy or duplicated worker cannot complete a
cancelled saga:

```sql
-- expect: error
-- The allowed moves of the checkout saga (a state machine)
CREATE TABLE saga_transitions (
  from_state text, to_state text, PRIMARY KEY (from_state, to_state));
INSERT INTO saga_transitions VALUES
  ('started',         'stock_reserved'),
  ('stock_reserved',  'payment_charged'),
  ('payment_charged', 'completed'),
  ('stock_reserved',  'payment_failed'),   -- failure after step 1 ...
  ('payment_failed',  'stock_released'),   -- ... compensate step 1 ...
  ('stock_released',  'cancelled');        -- ... and finish as cancelled

CREATE TABLE checkout_saga (
  id       int PRIMARY KEY,
  order_id int NOT NULL,
  state    text NOT NULL DEFAULT 'started'
);
CREATE TABLE saga_log (
  saga_id int, seq int GENERATED ALWAYS AS IDENTITY, from_state text, to_state text);

CREATE FUNCTION guard_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM saga_transitions
                 WHERE from_state = OLD.state AND to_state = NEW.state) THEN
    RAISE EXCEPTION 'saga %: illegal transition % -> %', OLD.id, OLD.state, NEW.state;
  END IF;
  INSERT INTO saga_log (saga_id, from_state, to_state)
  VALUES (OLD.id, OLD.state, NEW.state);
  RETURN NEW;
END $$;
CREATE TRIGGER saga_guard BEFORE UPDATE OF state ON checkout_saga
FOR EACH ROW EXECUTE FUNCTION guard_transition();

INSERT INTO checkout_saga (id, order_id) VALUES (1, 25), (2, 26);
-- Saga 1: everything succeeds
UPDATE checkout_saga SET state = 'stock_reserved'  WHERE id = 1;
UPDATE checkout_saga SET state = 'payment_charged' WHERE id = 1;
UPDATE checkout_saga SET state = 'completed'       WHERE id = 1;
-- Saga 2: the card is declined, so the reservation is compensated
UPDATE checkout_saga SET state = 'stock_reserved'  WHERE id = 2;
UPDATE checkout_saga SET state = 'payment_failed'  WHERE id = 2;
UPDATE checkout_saga SET state = 'stock_released'  WHERE id = 2;
UPDATE checkout_saga SET state = 'cancelled'       WHERE id = 2;
-- A buggy worker tries to complete a cancelled saga
UPDATE checkout_saga SET state = 'completed'       WHERE id = 2;

SELECT saga_id, seq, from_state, to_state FROM saga_log ORDER BY seq;
```

```text
ERROR:  saga 2: illegal transition cancelled -> completed

 saga_id | seq |   from_state    |    to_state
---------+-----+-----------------+-----------------
       1 |   1 | started         | stock_reserved
       1 |   2 | stock_reserved  | payment_charged
       1 |   3 | payment_charged | completed
       2 |   4 | started         | stock_reserved
       2 |   5 | stock_reserved  | payment_failed
       2 |   6 | payment_failed  | stock_released
       2 |   7 | stock_released  | cancelled
(7 rows)
```

The log doubles as an audit trail ("why was order 26 cancelled?"). In a real orchestrator each
transition would also write a command for the next service into an outbox, which is the next
pattern.

## The Dual-Write Problem and the Transactional Outbox

:::eli10 Writing in the diary and telling your friend
You promise to write "I lent Sam my bike" in your diary and also text Sam's mum. If you write
the diary and your phone dies before texting, the diary and the mum disagree. If you text
first and then forget the diary, they disagree the other way. The safe trick: write both the
diary line and a sticky note "text Sam's mum" in the same moment, and have a helper who checks
the sticky notes and sends any texts not yet sent.
:::

A service saves an order in PostgreSQL and publishes `OrderPaid` to Kafka so that loyalty,
email and analytics can react. That is a **dual write**: two systems, no shared transaction.

```mermaid
sequenceDiagram
  participant S as Order service
  participant DB as PostgreSQL
  participant K as Kafka
  S->>DB: COMMIT order 29
  DB-->>S: OK
  S->>K: publish OrderPaid 29
  Note over S,K: process crashes or Kafka is down here
  Note over DB,K: order exists, event never sent
```

Publishing first and committing second fails the other way (an event for an order that was
rolled back). Retrying does not fix it, because the crash can happen between the two steps.

The **transactional outbox** fixes it by making the event part of the database transaction:

1. In the same transaction as the business change, insert the event into an `outbox` table.
2. A separate **relay** reads unpublished outbox rows and publishes them to the broker, then
   marks them published (or deletes them).

Because the business row and the outbox row commit atomically, an event exists **if and only
if** the change committed. The relay can crash and retry; the worst case is publishing an event
twice, which consumers must handle (next section).

```sql
CREATE TABLE outbox (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  aggregate_id text   NOT NULL,              -- becomes the Kafka message key
  event_type   text   NOT NULL,
  payload      jsonb  NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz                    -- NULL until the relay sends it
);
CREATE INDEX outbox_unpublished ON outbox (id) WHERE published_at IS NULL;

-- The business change and the event commit together, or not at all
BEGIN;
WITH new_order AS (
  INSERT INTO orders (customer_id, status, ordered_at)
  VALUES (2, 'paid', '2025-12-01 09:00+00')
  RETURNING id, customer_id)
INSERT INTO outbox (aggregate_id, event_type, payload)
SELECT 'order-' || id, 'OrderPaid',
       jsonb_build_object('order_id', id, 'customer_id', customer_id)
FROM new_order;
COMMIT;

-- The relay: claim a batch, publish it, mark it (SKIP LOCKED lets several relays run)
WITH batch AS (
  SELECT id FROM outbox
  WHERE published_at IS NULL
  ORDER BY id
  LIMIT 100
  FOR UPDATE SKIP LOCKED)
UPDATE outbox o SET published_at = now()
FROM batch WHERE o.id = batch.id
RETURNING o.id, o.aggregate_id, o.event_type, o.payload;
```

```text
 id | aggregate_id | event_type |              payload
----+--------------+------------+------------------------------------
  1 | order-29     | OrderPaid  | {"order_id": 29, "customer_id": 2}
(1 row)
```

In the real relay, the claim, the publish and the update happen in one database transaction:
claim rows, send them to Kafka and wait for the broker's acknowledgement, then commit. If the
publish fails, the transaction rolls back and the rows stay unpublished.

Two ways to run the relay:

| Relay | How | Pros | Cons |
|---|---|---|---|
| Polling publisher | A worker runs the query above every 100 ms–1 s | Simple, any broker | Polling load, ordering across relays needs care |
| Log tailing (CDC) | Debezium reads outbox inserts from the WAL; its outbox event router routes them to topics | No polling, commit order, low latency | Debezium + Kafka Connect to operate, slot monitoring |

:::tip Outbox housekeeping
Delete or partition published rows (for example a daily partition dropped after 7 days), or
the outbox becomes your biggest, most bloated table. With CDC you can even insert and delete
the row in the same transaction: the WAL still carries the insert to Debezium. PostgreSQL can
also write the message straight to the WAL with `pg_logical_emit_message()` for CDC to pick up.
:::

## Idempotent Consumers and the Inbox

:::eli10 The teacher who already marked your homework
If you accidentally hand in the same homework twice, a good teacher notices the second copy
and does not add a second grade to your report. Checking "have I already handled this one?"
makes a repeat harmless.
:::

Every practical message system delivers **at least once**: a consumer processes a message,
crashes before acknowledging it, and the broker delivers it again. So the consumer must be
**idempotent**: processing a message twice has the same effect as once.

The **inbox** (idempotent consumer) pattern: record each processed message id in a table with a
unique key, **in the same transaction** as the business effect. A duplicate fails the insert,
and the effect is skipped:

```sql
-- Consumer side: the loyalty service gives 10 points per paid order
CREATE TABLE processed_messages (
  consumer   text NOT NULL,
  message_id text NOT NULL,
  PRIMARY KEY (consumer, message_id)
);
CREATE TABLE loyalty_points (customer_id int PRIMARY KEY, points int NOT NULL);

CREATE FUNCTION handle_order_paid(msg_id text, customer int) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO processed_messages VALUES ('loyalty', msg_id) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN
    RETURN 'duplicate ignored';
  END IF;
  INSERT INTO loyalty_points VALUES (customer, 10)
  ON CONFLICT (customer_id) DO UPDATE SET points = loyalty_points.points + 10;
  RETURN 'applied';
END $$;

-- The broker delivers at least once: message 29 arrives twice
SELECT handle_order_paid('outbox-29', 2) AS first_delivery;
SELECT handle_order_paid('outbox-29', 2) AS redelivery;
SELECT handle_order_paid('outbox-30', 2) AS next_message;
SELECT customer_id, points FROM loyalty_points;
```

```text
 first_delivery
----------------
 applied
(1 row)

    redelivery
-------------------
 duplicate ignored
(1 row)

 next_message
--------------
 applied
(1 row)

 customer_id | points
-------------+--------
           2 |     20
(1 row)
```

Each call runs as one transaction, so "mark processed" and "add points" commit together. If the
consumer crashes in the middle, both roll back and the redelivery is processed normally.

Other ways to be idempotent: make the operation naturally idempotent (`SET status = 'paid'`
instead of `points = points + 10`), use the message's business key as a primary key
(`INSERT ... ON CONFLICT DO NOTHING`), or compare a version number and ignore older updates.

### "Exactly once" is a myth (and what to say instead)

| Delivery guarantee | Meaning | Cost |
|---|---|---|
| At most once | Send once, never retry; messages can be lost | Cheap, lossy |
| At least once | Retry until acknowledged; duplicates possible | The practical default |
| Exactly once delivery | Each message delivered once over an unreliable network | Impossible in general |
| Effectively once processing | At-least-once delivery + idempotent processing | What real systems build |

Kafka's "exactly-once semantics" (idempotent producers plus transactions) is real but scoped:
it makes **read from Kafka → process → write to Kafka** atomic. The moment your consumer calls
an email API, charges a card or writes to PostgreSQL, you are back to at-least-once plus
idempotency. Payment APIs accept an **idempotency key** for exactly this reason (Volume 4,
chapter 13).

:::warning Ordering is per key, not global
Kafka keeps order only within a partition, and the outbox relay should use the aggregate id
(`order-29`) as the message key so all events of one order go to one partition. Even then,
retries can reorder events in some setups. Consumers should tolerate an older event arriving
after a newer one, for example by storing a per-aggregate version and ignoring lower versions.
:::

```mermaid
flowchart LR
  A["Order service"] -->|"one transaction"| DB["orders + outbox tables"]
  DB -->|"relay or Debezium"| K["Kafka topic, key = order id"]
  K --> C1["Loyalty consumer + inbox table"]
  K --> C2["Email consumer + inbox table"]
  K --> C3["Analytics sink"]
```

## Distributed SQL, Consensus and Clocks

:::eli10 A class vote
To change a class rule, the class votes and needs more than half to agree. If a few kids are
absent, the vote still works as long as more than half are present. And because any two
"more than half" groups share at least one kid, two conflicting rules can never both pass.
:::

**Distributed SQL** databases (Google Spanner, CockroachDB, YugabyteDB, TiDB, Amazon Aurora
DSQL) give you SQL and serializable transactions across many machines and regions. Their
building blocks:

- **Sharding into ranges**: tables are split into ranges or tablets of tens to hundreds of
  MB (CockroachDB ranges default to 512 MB maximum), moved and split automatically (chapter 11).
- **Consensus per range**: each range is replicated to 3 or 5 nodes with **Raft** (CockroachDB,
  YugabyteDB, TiDB) or **Paxos** (Spanner). A write commits when a **majority** has it, so with
  2f + 1 replicas the range survives f failures (3 replicas survive 1, 5 survive 2).
- **2PC across ranges**: a transaction touching several ranges uses two-phase commit, where
  each participant is a replicated Raft group (so it does not block on a single crash).
- **MVCC with timestamps**: every version is stamped with a commit timestamp; reads at
  timestamp T see versions committed before T. That needs clocks that agree well enough.

### The clock problem

Server clocks synchronized with NTP typically differ by a few milliseconds, sometimes far more.
If node A's clock is ahead, a transaction it commits may get a timestamp "in the future" of a
later transaction on node B, breaking real-time order.

- **Lamport clocks** give a logical order consistent with causality (every message carries a
  counter; receivers jump ahead), but say nothing about real time.
- **Hybrid logical clocks (HLC)** combine physical time with a logical counter. CockroachDB and
  YugabyteDB use them, plus a configured **maximum clock offset** (500 ms by default in
  CockroachDB). A read that sees a value within its uncertainty window restarts at a higher
  timestamp. A node whose clock drifts beyond the limit shuts itself down rather than risk
  anomalies.
- **TrueTime** (Spanner) uses GPS receivers and atomic clocks in every data center, and its API
  returns an interval `[earliest, latest]` that is guaranteed to contain the true time, with
  uncertainty usually a few milliseconds. On commit, Spanner **waits out the uncertainty**
  (commit wait) before making the write visible. After that wait, any later transaction anywhere
  gets a larger timestamp. That is how Spanner provides external consistency (strict
  serializability). Cloud providers now offer precise clock services (for example Amazon Time
  Sync Service with microsecond accuracy), which is what makes designs such as Aurora DSQL
  practical.

```mermaid
sequenceDiagram
  participant T as Transaction
  participant L as Range leader
  participant F as Followers
  T->>L: write order 29, timestamp from HLC
  L->>F: Raft append
  F-->>L: ack from a majority
  L-->>T: committed
  Note over T,F: Spanner adds commit wait so the timestamp is surely in the past
```

| | Spanner | CockroachDB | YugabyteDB | TiDB |
|---|---|---|---|---|
| SQL dialect | GoogleSQL and PostgreSQL interface | PostgreSQL wire protocol | PostgreSQL (reuses its query layer) | MySQL compatible |
| Consensus | Paxos | Raft | Raft | Raft (TiKV) |
| Clocks | TrueTime | HLC + max offset | HLC | Central timestamp oracle |
| Default isolation | Serializable (strict) | Serializable | Snapshot or serializable | Snapshot (repeatable read) |

:::tip When distributed SQL is worth it
Reach for it when you truly need writes in several regions with strong consistency, automatic
failover without data loss, or more write throughput than one PostgreSQL primary can give
(roughly tens of thousands of writes per second on large hardware). Expect each transaction to
cost a few milliseconds even in one region, more round trips for multi-range transactions, and
some PostgreSQL features (extensions, certain DDL, triggers) to be missing or different.
:::

## Practice

:::question Q1. Why is "choose two of C, A and P" a misleading summary of CAP?
**Answer:** Partitions are not something you can opt out of in a distributed system; they
happen. CAP really says: during a partition, a node that cannot reach the others must choose
between staying available (and possibly inconsistent) or staying consistent (and refusing
requests). When there is no partition, you can have both C and A.
:::

:::question Q2. What does the "ELC" part of PACELC add?
**Answer:** It covers normal operation. Even with no partition, strong consistency requires
coordination between replicas, which adds latency to every request. So systems also choose
between low latency and consistency all the time, not only during failures.
:::

:::question Q3. Why is two-phase commit called a blocking protocol?
**Answer:** After a participant votes YES it has promised to follow the coordinator's
decision, so it cannot decide alone. If the coordinator crashes before telling it the outcome,
the participant stays prepared, holding locks, until the coordinator recovers.
:::

:::question Q4. What does this block print, and is order 29 created?
```sql
-- expect: error
BEGIN;
INSERT INTO orders (customer_id, status, ordered_at)
VALUES (1, 'paid', '2025-12-02 10:00+00');
INSERT INTO outbox_missing (event_type) VALUES ('OrderPaid');
COMMIT;
SELECT count(*) AS orders FROM orders;
```

**Answer:** The outbox insert fails because the table does not exist, which aborts the
transaction. `COMMIT` on an aborted transaction performs a rollback (psql prints
`ROLLBACK`), so the order is not
created either: the order and its event live or die together.

```text
ERROR:  relation "outbox_missing" does not exist

ROLLBACK

 orders
--------
     28
(1 row)
```
:::

:::question Q5. What is the difference between a compensating transaction and a rollback?
**Answer:** A rollback undoes uncommitted changes as if they never happened. A compensating
transaction is a new, committed business action that semantically reverses an earlier
committed step (a refund for a charge). Its effects, and the original step's side effects such
as emails, remain visible.
:::

:::question Q6. Why must an outbox consumer be idempotent even when the relay is correct?
**Answer:** The relay can publish a message and crash before marking it published, so it
publishes again after restart; brokers also redeliver messages whose acknowledgement was lost.
At-least-once delivery means duplicates are normal, so processing must be safe to repeat.
:::

:::question Q7. A CockroachDB cluster has 5 replicas per range. How many replica failures can a range survive and still accept writes?
**Answer:** Two. Writes need a majority (3 of 5). With 2f + 1 = 5 replicas, f = 2 failures are
tolerated.
:::

:::question Q8. Why does Spanner wait before making a commit visible?
**Answer:** TrueTime returns an uncertainty interval, not an exact time. By waiting until the
chosen commit timestamp is certainly in the past on every clock (commit wait), Spanner ensures
any transaction that starts afterwards gets a later timestamp, giving strict serializability
across the globe.
:::

:::exercise Outbox for order status changes
The order service must publish an `OrderShipped` event whenever an order moves to `shipped`,
and it must never publish an event for a change that did not commit. Implement it with an
outbox filled by a trigger on `orders`, ship order 23, and show what the relay would claim.

**Solution**

```sql
CREATE TABLE outbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  aggregate_id text NOT NULL, event_type text NOT NULL,
  payload jsonb NOT NULL, published_at timestamptz);

CREATE FUNCTION order_events() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'shipped' AND OLD.status IS DISTINCT FROM 'shipped' THEN
    INSERT INTO outbox (aggregate_id, event_type, payload)
    VALUES ('order-' || NEW.id, 'OrderShipped',
            jsonb_build_object('order_id', NEW.id, 'customer_id', NEW.customer_id));
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER orders_outbox AFTER UPDATE OF status ON orders
FOR EACH ROW EXECUTE FUNCTION order_events();

UPDATE orders SET status = 'shipped', shipped_at = '2025-12-03 08:00+00' WHERE id = 23;
UPDATE orders SET status = 'shipped' WHERE id = 22;    -- already shipped: no event

SELECT id, aggregate_id, event_type, payload FROM outbox WHERE published_at IS NULL;
```

```text
 id | aggregate_id |  event_type  |              payload
----+--------------+--------------+------------------------------------
  1 | order-23     | OrderShipped | {"order_id": 23, "customer_id": 5}
(1 row)
```

The trigger runs inside the same transaction as the `UPDATE`, so if the update rolls back, the
outbox row disappears with it. The `IS DISTINCT FROM` check avoids duplicate events for no-op
updates. A trigger keeps the outbox impossible to forget, at the cost of hiding logic in the
database; writing the outbox row explicitly in application code is the other common choice.
:::

:::exercise Idempotent payment webhook
A payment provider calls your webhook at least once per event, with a unique `event_id`. A
`charge.succeeded` event must mark the order paid and record the amount exactly once. Build
the tables and a function, then deliver the same event twice and a second event once.

**Solution**

```sql
CREATE TABLE webhook_inbox (
  event_id text PRIMARY KEY, received_at timestamptz DEFAULT now());
CREATE TABLE payments (order_id int PRIMARY KEY, amount numeric NOT NULL);

CREATE FUNCTION on_charge_succeeded(ev text, ord int, amt numeric) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO webhook_inbox (event_id) VALUES (ev) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN ev || ': duplicate'; END IF;
  INSERT INTO payments VALUES (ord, amt);
  UPDATE orders SET status = 'paid' WHERE id = ord AND status = 'pending';
  RETURN ev || ': processed';
END $$;

SELECT on_charge_succeeded('evt_1', 25, 151.98) AS result;
SELECT on_charge_succeeded('evt_1', 25, 151.98) AS result;
SELECT on_charge_succeeded('evt_2', 28, 76.46) AS result;
SELECT o.id, o.status, p.amount
FROM orders o JOIN payments p ON p.order_id = o.id ORDER BY o.id;
```

```text
      result
------------------
 evt_1: processed
(1 row)

      result
------------------
 evt_1: duplicate
(1 row)

      result
------------------
 evt_2: processed
(1 row)

 id | status | amount
----+--------+--------
 25 | paid   | 151.98
 28 | paid   |  76.46
(2 rows)
```

The inbox insert, the payment row and the status change commit together. The extra
`status = 'pending'` condition makes the update itself idempotent too, so even a bug in the
inbox check could not move a shipped order back to paid.
:::

:::exercise Design a cross-service checkout
An e-commerce company has separate Inventory, Payments and Orders services, each with its own
PostgreSQL database, connected by Kafka. Design checkout so that stock is never kept reserved
for a failed payment and every confirmed order has exactly one successful charge. Choose
between 2PC and a saga, list the steps and compensations, and explain how messages are sent
and received safely.

**Solution**

Use an **orchestrated saga** (the Orders service runs it, for example on Temporal or a
state-machine table like the one in this chapter). 2PC is ruled out: it would couple the
availability of three services and the payment provider cannot take part in it.

1. Orders creates the order as `pending` and the saga row in one transaction, plus an outbox
   command `ReserveStock`.
2. Inventory consumes it (inbox table for idempotency), reserves stock with a conditional
   update (`stock >= qty`), and emits `StockReserved` or `StockUnavailable` through its outbox.
3. On `StockReserved`, the saga sends `ChargePayment` with an idempotency key equal to the
   order id, so retries never double charge.
4. `PaymentFailed` → compensation `ReleaseStock`, order `cancelled`.
   `PaymentSucceeded` → order `confirmed` (the pivot: from here the saga only moves forward).
5. Reservations carry an expiry (for example 15 minutes) as a safety net: a sweeper releases
   reservations whose saga never finished.

Every service writes events with the outbox in the same transaction as its state change, and
consumes with an inbox, so at-least-once delivery becomes effectively-once processing. Ordering
per order is kept by using the order id as the Kafka key.
:::

:::remember
- In a distributed system "no reply" can mean lost, slow or done-but-unacknowledged. Every
  pattern here exists because of that.
- CAP: partitions happen; during one, choose consistency (refuse) or availability (answer,
  reconcile later). PACELC adds the everyday latency-vs-consistency trade-off.
- Two-phase commit is atomic but blocking; it works well inside distributed databases where
  participants are replicated groups, and badly across microservices.
- Sagas chain local transactions with compensations; orchestration gives visibility,
  choreography gives loose coupling. Sagas give up isolation, so use semantic locks.
- Never dual-write. Use a transactional outbox (polling relay or Debezium) to publish events
  if and only if the change committed.
- Delivery is at least once; make consumers idempotent with an inbox table or natural keys.
  "Exactly once" means effectively-once processing.
- Distributed SQL = ranges + Raft/Paxos majorities + 2PC across ranges + MVCC timestamps from
  HLC or TrueTime.
:::
