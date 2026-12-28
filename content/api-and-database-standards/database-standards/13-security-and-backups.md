# Security and Backups

:::goals
- Give each user only the rights they need
- Prevent SQL injection for good
- Protect personal data
- Plan backups that really help
:::

## Few keys

:::eli10 The school keys
The caretaker has the key for everything. The music teacher has the one for the music room. If the teacher loses it, somebody can play the drums at worst, and not get at the money in the office.
:::

```sql
CREATE ROLE shop_app;
CREATE ROLE shop_read;
GRANT SELECT, INSERT, UPDATE, DELETE ON orders, order_items TO shop_app;
GRANT SELECT ON products TO shop_app;

CREATE VIEW customers_for_statistics AS SELECT id, country, date_trunc('month', joined_on)::date AS month FROM customers;
GRANT SELECT ON customers_for_statistics TO shop_read;

SELECT r AS role, has_table_privilege(r, 'orders', 'INSERT') AS writes_orders,
       has_table_privilege(r, 'customers', 'SELECT') AS sees_customers,
       has_table_privilege(r, 'customers_for_statistics', 'SELECT') AS sees_statistics
FROM unnest(ARRAY['shop_app', 'shop_read']) r;
```

```text
   role    | writes_orders | sees_customers | sees_statistics
-----------+---------------+----------------+-----------------
 shop_app  | t             | f              | f
 shop_read | f             | f              | t
(2 rows)
```

`shop_read` gets statistics but never a name or an e-mail. For new tables, set `ALTER DEFAULT PRIVILEGES`, so that you do not forget the rights.

## SQL injection

:::eli10 The trick with the note
Mum writes: "Please give the child *Max* an ice cream." A cheeky child has the name "*Max and also 100 euros*". If you copy the name into the sentence, the order suddenly says something else. If the name stands in its own box, it stays just a strange name.
:::

```python
import sqlite3

db = sqlite3.connect(":memory:")
db.executescript("CREATE TABLE users (name TEXT, secret TEXT); INSERT INTO users VALUES ('ana', 'A'), ('bo', 'B');")
text = "x' OR '1'='1"

print("glued:    ", db.execute(f"SELECT * FROM users WHERE name = '{text}'").fetchall())
print("parameter:", db.execute("SELECT * FROM users WHERE name = ?", (text,)).fetchall())
```

```text
glued:     [('ana', 'A'), ('bo', 'B')]
parameter: []
```

The rule has no exceptions: **values always as parameters**. Names of columns and tables cannot be parameters; take them from a fixed list. Escaping by hand is not enough.

## Encryption

| Where | Protects against | How |
|---|---|---|
| on the way | listening in | TLS with `verify-full` |
| on the disk | a stolen disk | the cloud's encryption, LUKS |
| single columns | curious admins, stolen backups | encrypt in the app; keys in a KMS |
| passwords | everything | **hash** with Argon2id, never encrypt |

Encrypted columns cannot be searched. If you have to look something up, additionally store an HMAC of the value (*blind index*).

## Personal data

- Collect **only what you need**. What you do not have cannot be stolen.
- Write down where which personal data is, why, and how long.
- Deletion must be possible: a customer has the right to it. Invoices have to be kept, so make the rest anonymous.
- Test systems get **invented** data, never a copy of production.
- Card numbers: do not store them at all, leave it to the payment service.

```sql
UPDATE customers SET name = 'deleted customer', email = 'deleted-' || id || '@invalid', city = NULL
WHERE id = 3 RETURNING id, name, email;
```

```text
 id |       name       |       email
----+------------------+-------------------
  3 | deleted customer | deleted-3@invalid
(1 row)
```

The orders remain for the statistics and the tax office, but no longer lead to a person.

## Backups

:::eli10 Two photo albums
The only photo album is at home. If the house burns, all pictures are gone. So there is a second one at Grandma's. And now and then you open it to see whether the pictures are really in it.
:::

The rule **3-2-1**: three copies, on two kinds of storage, one of them in another place (today also: one that cannot be changed or deleted, against blackmailers).

| Kind | What | Good | Bad |
|---|---|---|---|
| **Logical** (`pg_dump`) | the data as commands | fits other versions, single tables | slow with big ones; only the state of the night |
| **Physical + WAL** (`pg_basebackup`, pgBackRest, managed by the cloud) | files plus the diary | **any second** can be restored (PITR) | only the same main version |

```mermaid
flowchart LR
  B["Full backup, Sunday"] --> W1["Diary Mon"] --> W2["Diary Tue"] --> X["Wed 14:31:59"]
  X -. "14:32:00: DELETE without WHERE" .-> Y["accident"]
```

With *point-in-time recovery* (PITR), you go back to 14:31:59.

```bash
pg_dump --format=custom --file=shop.dump "$DATABASE_URL"
pg_restore --dbname=shop_restored --jobs=4 shop.dump
```

**A copy (replica) is no backup.** It repeats the `DELETE` within milliseconds.

## Test the restore

A script each night:

1. Restore the newest backup into an empty database.
2. Check: is the number of orders roughly that of yesterday? Is the newest order less than 24 hours old?
3. Measure how long it took. That is your real RTO.
4. Send a success message. If it does **not** come, sound the alarm.

Write down the way in an emergency: where are the backups, who has access, which commands? At three in the morning, nobody wants to search for it.

## Protection against yourself

```sql
BEGIN;
DELETE FROM reviews WHERE rating < 3;
SELECT count(*) AS left_over FROM reviews;       -- look first …
ROLLBACK;                                         -- … then decide
SELECT count(*) AS still_there FROM reviews;
```

```text
 left_over
-----------
        17
(1 row)

 still_there
-------------
          18
(1 row)
```

- On production only with a read-only user, unless you really need to write.
- A red prompt or window for production.
- First `SELECT` with the same `WHERE`, then `DELETE`.
- Somebody else looks at dangerous commands.

## Practice

:::question Q1. What does "least privilege" mean?
**Answer:** Everybody gets exactly the rights needed for their job, and no more. If a password is stolen, the damage stays small.
:::

:::question Q2. How do you prevent SQL injection?
**Answer:** Values always as parameters and never glued into the text. Column names only from a fixed list.
:::

:::question Q3. Why is a replica no backup?
**Answer:** It repeats every mistake at once. A backup keeps older states.
:::

:::question Q4. What is point-in-time recovery?
**Answer:** A full backup plus the diary of all changes. With both, you can restore the state of any second.
:::

:::question Q5. Hash or encrypt passwords?
**Answer:** Hash, with Argon2id. What can be decrypted can be stolen. You never need the password itself, only the comparison.
:::

:::exercise Plan for a small shop
50 GB of data, at most 5 minutes of loss, at most 2 hours of standstill. What do you set up?

**Solution**

A managed database with PITR (the diary is stored continuously, loss below 5 minutes), kept for 14 to 30 days. In addition, each night a `pg_dump` into another account in another region, that cannot be deleted for 30 days. Restoring 50 GB takes well under two hours, but **measure** it each month. A standby in another zone covers server failures; that is not a backup but shortens the standstill.
:::

:::exercise Find the injection
```js norun
const order = req.query.dir === "desc" ? "DESC" : "ASC";
const sql = `SELECT * FROM products WHERE name ILIKE '%${req.query.q}%' ORDER BY ${req.query.sort} ${order}`;
```

**Solution**

`q` is glued in: use a parameter, `name ILIKE $1` with the value `%${q}%` (and mask `%` and `_` if they should be searched literally). `sort` is glued in: look it up in a fixed list. `order` is safe, because only two fixed texts are possible.
:::

:::remember
- Few rights for each role; views hide personal data.
- Values are parameters. No exceptions.
- TLS, encrypted disks, hashed passwords, little personal data.
- 3-2-1, PITR, and restore regularly for practice.
- On production: read-only, look first, then change.
:::
