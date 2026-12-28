# Transactions

:::goals
- Explain ACID with an example
- Know what other people see meanwhile
- Prevent races with locks and conditions
- Avoid and survive deadlocks
:::

## All or nothing

:::eli10 Swapping cards
You swap your dragon for your friend's unicorn. Both put their card on the table, and only when both are there does each take the other one. If the bell rings in between, each takes their own back. It never happens that one has both and the other one none.
:::

Move 50 from Ana to Bo. These are two changes. If the server crashes in between, 50 have disappeared. A **transaction** makes one step of it:

```sql
-- db: empty
CREATE TABLE accounts (name text PRIMARY KEY, balance int NOT NULL CHECK (balance >= 0));
INSERT INTO accounts VALUES ('ana', 100), ('bo', 0);

BEGIN;
UPDATE accounts SET balance = balance - 50 WHERE name = 'ana';
UPDATE accounts SET balance = balance + 50 WHERE name = 'bo';
COMMIT;

BEGIN;
UPDATE accounts SET balance = balance + 70 WHERE name = 'bo';
SELECT 'inside' AS moment, balance FROM accounts WHERE name = 'bo';
ROLLBACK;

SELECT * FROM accounts ORDER BY name;
```

```text
 moment | balance
--------+---------
 inside |     120
(1 row)

 name | balance
------+---------
 ana  |      50
 bo   |      50
(2 rows)
```

**ACID** in simple words:

| Letter | Promise |
|---|---|
| **A**tomicity | everything or nothing |
| **C**onsistency | afterwards, all rules are still satisfied |
| **I**solation | those working at the same time do not disturb each other |
| **D**urability | after `COMMIT`, it survives a power cut |

For the D, the database first writes each change into a diary (**WAL**, *write-ahead log*). After a crash, it reads the diary and repeats what is missing.

## What do the others see?

PostgreSQL keeps several versions of a row (**MVCC**). Whoever reads sees a fixed picture and does not wait for those who write, and the other way round.

| Level | You see | Use |
|---|---|---|
| **Read committed** (default) | with each *query* the newest confirmed state | almost everything |
| **Repeatable read** | the state from the start of the *transaction* | reports, exports |
| **Serializable** | as if all ran one after the other | complicated rules; repeat on errors |

MySQL (InnoDB) uses *repeatable read* by default.

## The classic race

```mermaid
sequenceDiagram
  participant A as Request A
  participant D as Database
  participant B as Request B
  A->>D: SELECT stock: 1
  B->>D: SELECT stock: 1
  A->>D: UPDATE stock = 0, sold!
  B->>D: UPDATE stock = 0, sold too!
  Note over D: one piece was sold twice
```

A transaction around it does **not** help: both read the same confirmed state. Four solutions:

**1. The condition in the UPDATE** (the best, whenever possible)

```sql
UPDATE products SET stock = stock - 1 WHERE id = 1 AND stock > 0 RETURNING id;
```

```text
 id
----
  1
(1 row)
```

The database locks the row, checks and changes in one step. No row returned: sold out.

**2. Lock when reading**: `SELECT … FOR UPDATE`. Everybody else who wants to change or lock this row waits. For longer calculations in the app.

**3. A rule**: `UNIQUE`, `EXCLUDE`, `CHECK`.

**4. Version number** (optimistic): `… WHERE id = 1 AND version = 5`. If users think between reading and writing.

## A queue with SKIP LOCKED

```sql norun
BEGIN;
SELECT id, payload FROM jobs WHERE status = 'open'
ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED;
-- do the work, then:
UPDATE jobs SET status = 'done' WHERE id = $1;
COMMIT;
```

Ten workers get ten different jobs: locked rows are skipped. If a worker dies, its transaction ends, and the job is free again.

## Deadlocks

:::eli10 In the narrow corridor
Two people meet in a narrow corridor, and each one waits for the other to step aside. If nobody gives in, they still stand there tomorrow. The caretaker comes and sends one of them back.
:::

A locks row 1 and wants row 2. B locks row 2 and wants row 1. PostgreSQL notices this after one second and ends one of them with `deadlock detected`.

The solution: always lock in the **same order**. For a transfer, first the smaller account number, no matter who pays whom:

```python
def lock_order(from_id: int, to_id: int) -> list[int]:
    return sorted((from_id, to_id))

print(lock_order(7, 3), lock_order(3, 7))
```

```text
[3, 7] [3, 7]
```

`SELECT … WHERE id IN (3, 7) ORDER BY id FOR UPDATE` does this in one query. And repeat the whole transaction after a deadlock (error `40P01`) or a serialization error (`40001`).

## Rules for good transactions

1. **Short.** Milliseconds, not seconds. Locks last until the end.
2. **No foreign calls inside.** No HTTP, no mail. What was sent cannot be rolled back.
3. **One use case = one transaction**, begun and ended in one place in the code.
4. **Never wait for a person** while a transaction is open.
5. Set `idle_in_transaction_session_timeout` and `lock_timeout`.
6. Big changes in portions of a few thousand rows.

If you need "save **and** send a message", write the message into an **outbox** table in the same transaction, and a worker sends it afterwards.

## Several databases

`COMMIT` only works in **one** database. If order and payment are in two systems, use a **saga**: a chain of steps, each with a counter-step.

```mermaid
flowchart LR
  A["Reserve goods"] --> B["Take payment"] --> C["Order parcel"]
  C -. fails .-> D["Refund"] -.-> E["Release goods"]
```

## Practice

:::question Q1. What does atomic mean?
**Answer:** All changes of the transaction happen, or none of them.
:::

:::question Q2. Does a transaction protect against overselling if you read first and then write?
**Answer:** No, not with the default level. Two transactions can read the same value. Put the condition into the UPDATE or use FOR UPDATE.
:::

:::question Q3. What is a deadlock, and how do you avoid it?
**Answer:** Two transactions wait for each other. Always lock in the same order, keep transactions short, and repeat if it happens.
:::

:::question Q4. Why no HTTP call in a transaction?
**Answer:** Locks and connection are held while waiting, and the call cannot be undone by a rollback.
:::

:::question Q5. What does SKIP LOCKED do?
**Answer:** It skips rows that somebody else has locked. So several workers share a queue without waiting for each other.
:::

:::exercise Book a seat
Table `seats (show_id, seat, status, held_until)`. Write one command that holds a seat for ten minutes, also if an old hold has expired.

**Solution**

```sql
-- db: empty
CREATE TABLE seats (show_id int, seat text, status text NOT NULL DEFAULT 'free', held_until timestamptz, PRIMARY KEY (show_id, seat));
INSERT INTO seats VALUES (1, 'A1', 'free', NULL), (1, 'A2', 'held', now() - interval '1 minute'), (1, 'A3', 'sold', NULL);

UPDATE seats SET status = 'held', held_until = now() + interval '10 minutes'
WHERE show_id = 1 AND seat IN ('A1', 'A2', 'A3')
  AND (status = 'free' OR (status = 'held' AND held_until < now()))
RETURNING seat, status;
```

```text
 seat | status
------+--------
 A1   | held
 A2   | held
(2 rows)
```

If the user wants all three or none, compare the number of rows, and roll back if one is missing.
:::

:::exercise What goes wrong?
```python norun
async with session.begin():
    order = await create_order(session)
    await send_mail(order)            # 2 seconds
    await charge_card(order)          # 3 seconds
```

**Solution**

Five seconds with an open transaction: locks and a connection are blocked. If charging fails, the order is rolled back, but the mail has already been sent. If the commit fails after charging, the customer has paid for an order that does not exist. Better: store the order with the status `new` and commit; then charge with an idempotency key; then in a second transaction set `paid` and write the mail into the outbox.
:::

:::remember
- Transaction: all or nothing, and safe after the commit.
- Reading and then writing is a race. Condition in the `UPDATE`, lock, rule or version.
- Same order of locks prevents deadlocks; repeat on 40P01 and 40001.
- Short, without foreign calls; messages through an outbox.
- Across systems: saga with counter-steps.
:::
