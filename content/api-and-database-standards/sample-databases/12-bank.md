# A Bank: Accounts and Double Entry

:::goals
- Understand double-entry bookkeeping
- Build a ledger that never loses a cent
- Transfer safely, also with repeats
- Never change history
:::

## What can it do?

Accounts, transfers, balance, statements. It also teaches everything that every program with money needs: shops, taxi apps, marketplaces, vouchers, points.

:::eli10 The two notebooks
Lena lends Tom 5 euros. Lena writes: "−5, Tom has them". Tom writes: "+5, from Lena". Together that is always zero. If one of the two numbers is missing, everybody sees at once that something is wrong. Nobody rubs anything out: if there was a mistake, you write a second line that puts it right.
:::

## The wrong way

`UPDATE accounts SET balance = balance - 50` changes a number, and nobody knows afterwards why. Where did the 50 go? Who did it? Was it done twice? A real bookkeeping system stores **movements**, and the balance is their sum.

## Double entry

Every movement has at least two lines, and their sum is **zero**. Money does not appear or disappear, it only moves.

```mermaid
erDiagram
  ACCOUNTS ||--o{ ENTRIES : ""
  TRANSACTIONS ||--|{ ENTRIES : "sum is zero"
  CUSTOMERS ||--o{ ACCOUNTS : ""
```

The bank also has its own accounts: cash, fees, money at other banks. If a customer pays in 100 in cash, the customer's account gets +100 and the account "cash" gets −100 (in our simple way of signs: the bank owes the customer the money).

```sql
-- db: empty
CREATE TABLE accounts (
  id int PRIMARY KEY, name text NOT NULL, currency char(3) NOT NULL,
  may_be_negative boolean NOT NULL DEFAULT false, balance_cents bigint NOT NULL DEFAULT 0,
  CHECK (may_be_negative OR balance_cents >= 0)
);
CREATE TABLE transactions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, idempotency_key text NOT NULL UNIQUE,
  description text NOT NULL, reverses_id bigint UNIQUE REFERENCES transactions, booked_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE entries (
  transaction_id bigint REFERENCES transactions, line smallint, account_id int NOT NULL REFERENCES accounts,
  amount_cents bigint NOT NULL CHECK (amount_cents <> 0), balance_after bigint NOT NULL, PRIMARY KEY (transaction_id, line)
);
CREATE INDEX entries_account_idx ON entries (account_id, transaction_id DESC);

-- history cannot be changed
CREATE FUNCTION forbid() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'entries are final, book a reversal'; END $$;
CREATE TRIGGER entries_final BEFORE UPDATE OR DELETE ON entries FOR EACH ROW EXECUTE FUNCTION forbid();

CREATE FUNCTION book(key text, descr text, ids int[], amounts bigint[]) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE t bigint; i int; b bigint;
BEGIN
  IF (SELECT sum(a) FROM unnest(amounts) a) <> 0 THEN RAISE EXCEPTION 'sum is not zero'; END IF;
  INSERT INTO transactions (idempotency_key, description) VALUES (key, descr)
  ON CONFLICT (idempotency_key) DO NOTHING RETURNING id INTO t;
  IF t IS NULL THEN RETURN (SELECT id FROM transactions WHERE idempotency_key = key); END IF;      -- a repeat
  IF (SELECT count(DISTINCT currency) FROM accounts WHERE id = ANY (ids)) <> 1 THEN RAISE EXCEPTION 'different currencies'; END IF;
  PERFORM 1 FROM accounts WHERE id = ANY (ids) ORDER BY id FOR UPDATE;                             -- same order: no deadlock
  FOR i IN 1 .. array_length(ids, 1) LOOP
    UPDATE accounts SET balance_cents = balance_cents + amounts[i] WHERE id = ids[i] RETURNING balance_cents INTO b;
    INSERT INTO entries VALUES (t, i, ids[i], amounts[i], b);
  END LOOP;
  RETURN t;
END $$;

INSERT INTO accounts VALUES (1, 'cash', 'EUR', true), (2, 'fees', 'EUR', true), (10, 'Ana', 'EUR', false), (11, 'Bo', 'EUR', false);
SELECT book('k1', 'Ana pays in cash', '{1,10}', '{-10000,10000}');
SELECT book('k2', 'Transfer with fee', '{10,11,2}', '{-5050,5000,50}') AS first, book('k2', 'Transfer with fee', '{10,11,2}', '{-5050,5000,50}') AS repeated;

SELECT t.description, (e.amount_cents / 100.0)::numeric(12, 2) AS amount, (e.balance_after / 100.0)::numeric(12, 2) AS balance
FROM entries e JOIN transactions t ON t.id = e.transaction_id WHERE e.account_id = 10 ORDER BY t.id;

DO $$ BEGIN PERFORM book('k3', 'too much', '{11,10}', '{-900000,900000}'); EXCEPTION WHEN check_violation THEN RAISE NOTICE 'Bo does not have that much'; END $$;
DO $$ BEGIN DELETE FROM entries; EXCEPTION WHEN raise_exception THEN RAISE NOTICE '%', SQLERRM; END $$;

SELECT sum(amount_cents) AS all_entries, (SELECT sum(balance_cents) FROM accounts) AS all_balances,
       (SELECT count(*) FROM accounts a WHERE balance_cents <> (SELECT coalesce(sum(amount_cents), 0) FROM entries WHERE account_id = a.id)) AS wrong_accounts
FROM entries;
```

```text
 book
------
    1
(1 row)

 first | repeated
-------+----------
     2 |        2
(1 row)

    description    | amount | balance
-------------------+--------+---------
 Ana pays in cash  | 100.00 |  100.00
 Transfer with fee | -50.50 |   49.50
(2 rows)

NOTICE:  Bo does not have that much
DO

NOTICE:  entries are final, book a reversal
DO

 all_entries | all_balances | wrong_accounts
-------------+--------------+----------------
           0 |            0 |              0
(1 row)
```

Go through the protections one by one:

| Danger | Protection |
|---|---|
| Money appears or disappears | the sum of the lines must be zero |
| Double click, network error | `idempotency_key UNIQUE` |
| More spent than there is | `CHECK (balance_cents >= 0)` |
| Two transfers at the same time | `FOR UPDATE` in a fixed order |
| Somebody changes history | the trigger, and rights without `UPDATE` and `DELETE` |
| Stored balance is wrong | nightly comparison with the sum (last query) |

`balance_cents` is a double, but a controlled one: it is always changed together with the entries, and it can be calculated again at any time.

## Correcting mistakes

Never delete, but book the opposite. `reverses_id` with `UNIQUE` prevents that a booking is reversed twice.

```text noout
#57  Transfer Ana → Bo      -50.00   +50.00
#61  Reversal of #57        +50.00   -50.00
```

## Reserved money

When you pay at a hotel or petrol station, the amount is first only **reserved**. So banks show two numbers: *booked* and *available*.

```sql norun
CREATE TABLE holds (id bigint PRIMARY KEY, account_id int NOT NULL REFERENCES accounts, amount_cents bigint NOT NULL CHECK (amount_cents > 0),
                    status text NOT NULL CHECK (status IN ('active', 'captured', 'released')), expires_at timestamptz NOT NULL);
-- available = balance_cents - sum(active holds)
```

## Transfers to other banks

They take seconds to days, and nobody has a common transaction. So the transfer is a machine with states, and the money waits on an **in-between account**:

```mermaid
stateDiagram-v2
  [*] --> created: customer −50, in transit +50
  created --> sent
  sent --> settled: in transit −50, other bank +50
  sent --> returned: in transit −50, customer +50
```

At no moment has the money disappeared. Each day, the entries are compared with the list of the other bank (**reconciliation**). Differences are looked at by people.

## Several currencies

One transaction with 100 EUR and 108 USD does not add up to zero. So exchange through two accounts of the bank: −100 EUR customer, +100 EUR bank; −108 USD bank, +108 USD customer. The sum must be zero **for each currency**. The exchange rate is stored with it.

## How much?

Even big banks have only a few thousand transfers per second. Here, correctness comes before speed. A normal relational database with synchronous copies is right. The hot row is the bank's own account (fees, cash), because each transfer changes it: write its entries, but add up its balance only from time to time, or spread it over several rows.

Shard key, if ever: the customer. Transfers between two shards then need the way over the in-between account.

## Practice

:::question Q1. What is the basic rule of double entry?
**Answer:** Every transaction has at least two lines, and their sum is zero.
:::

:::question Q2. Why is only a balance column not enough?
**Answer:** You could not explain how it came about, not find mistakes and not prove anything. The entries are the truth.
:::

:::question Q3. How do you correct a wrong booking?
**Answer:** With a second one with the opposite amounts that refers to the first one. The old one stays visible.
:::

:::question Q4. Why are the accounts locked in the order of their ID?
**Answer:** If A→B and B→A run at the same time and each locks its own account first, a deadlock arises. With a fixed order, one waits for the other.
:::

:::question Q5. What is reconciliation?
**Answer:** The regular comparison of your own entries with those of another party, to find missing or double ones.
:::

:::exercise Points in a shop
Customers collect points, and they expire after a year. Use the ideas of this chapter.

**Solution**

Accounts: each customer, and the shop's accounts "issued" and "redeemed" and "expired". Earning: customer +120, issued −120. Spending: customer −100, redeemed +100, with an idempotency key (order ID). So that points can expire, each earning entry needs `expires_at` and `remaining`; when spending, the oldest are used first. A nightly job books expired remains: customer −20, expired +20. The sum of all points is always zero.
:::

:::exercise Statement
Write the query for a monthly statement: opening balance, entries, closing balance. What do you use `balance_after` for?

**Solution**

Opening balance: `balance_after` of the last entry before the start of the month (one index access, no sum over ten years). Then all entries of the month. The closing balance is `balance_after` of the last one. Check: opening + sum of the entries = closing.
:::

:::remember
- Movements are the truth, the balance is their sum.
- At least two lines, sum zero, per currency.
- Never change or delete, but reverse.
- Idempotency key, lock in a fixed order, no negative balance by `CHECK`.
- Compare every day.
:::
