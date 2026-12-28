# WhatsApp: Chats and Messages

:::goals
- Model chats with two or many people
- Show the chat list and unread messages quickly
- Handle ticks: sent, delivered, read
- Deliver messages in the right order and exactly once
- Understand end-to-end encryption
:::

## What can it do?

Chats between two people and in groups, texts and pictures, ticks for the state, several devices. We leave out: calls and status pictures.

:::eli10 The postman with a memory
You give the postman a letter. One tick: he has it. Two ticks: he has put it into your friend's letter box. Two blue ticks: your friend has opened it. If your friend is on holiday, the postman keeps the letter until they are back.
:::

```mermaid
erDiagram
  USERS ||--o{ DEVICES : ""
  USERS ||--o{ CHAT_MEMBERS : ""
  CHATS ||--|{ CHAT_MEMBERS : ""
  CHATS ||--o{ MESSAGES : ""
  MESSAGES ||--o{ RECEIPTS : ""
```

A chat of two is simply a chat with two members. So everything works the same for groups.

## The schema

```sql
-- db: empty
CREATE TABLE users (id bigint PRIMARY KEY, phone text NOT NULL UNIQUE, name text NOT NULL);
CREATE TABLE chats (
  id bigint PRIMARY KEY, kind text NOT NULL CHECK (kind IN ('direct', 'group')), title text,
  direct_key text UNIQUE,                       -- '1:2': only ONE chat for each pair
  last_seq bigint NOT NULL DEFAULT 0,
  CHECK ((kind = 'direct') = (direct_key IS NOT NULL))
);
CREATE TABLE chat_members (
  chat_id bigint REFERENCES chats ON DELETE CASCADE, user_id bigint REFERENCES users,
  role text NOT NULL DEFAULT 'member', read_seq bigint NOT NULL DEFAULT 0, delivered_seq bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (chat_id, user_id)
);
CREATE INDEX chat_members_user_id_idx ON chat_members (user_id);
CREATE TABLE messages (
  chat_id bigint NOT NULL REFERENCES chats, seq bigint NOT NULL, sender_id bigint NOT NULL REFERENCES users,
  client_id uuid NOT NULL, body text NOT NULL, sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chat_id, seq), UNIQUE (chat_id, sender_id, client_id)
);

CREATE FUNCTION send(c bigint, s bigint, cid uuid, b text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  SELECT seq INTO n FROM messages WHERE chat_id = c AND sender_id = s AND client_id = cid;
  IF FOUND THEN RETURN n; END IF;                                          -- a repeat: same answer
  UPDATE chats SET last_seq = last_seq + 1 WHERE id = c RETURNING last_seq INTO n;
  INSERT INTO messages (chat_id, seq, sender_id, client_id, body) VALUES (c, n, s, cid, b);
  UPDATE chat_members SET read_seq = n, delivered_seq = n WHERE chat_id = c AND user_id = s;
  RETURN n;
END $$;

INSERT INTO users VALUES (1, '+49151', 'Ana'), (2, '+49152', 'Bo'), (3, '+49153', 'Cy');
INSERT INTO chats VALUES (100, 'direct', NULL, '1:2'), (200, 'group', 'Football', NULL);
INSERT INTO chat_members (chat_id, user_id) VALUES (100, 1), (100, 2), (200, 1), (200, 2), (200, 3);

SELECT send(100, 1, '00000000-0000-0000-0000-000000000001', 'Hi Bo!') AS first,
       send(100, 1, '00000000-0000-0000-0000-000000000001', 'Hi Bo!') AS repeated;
SELECT send(200, 2, '00000000-0000-0000-0000-000000000002', 'Match at 5'), send(200, 3, '00000000-0000-0000-0000-000000000003', 'I am in');

-- Ana's chat list
SELECT coalesce(c.title, (SELECT u.name FROM chat_members o JOIN users u ON u.id = o.user_id
                          WHERE o.chat_id = c.id AND o.user_id <> 1)) AS chat,
       m.body AS last_message, c.last_seq - cm.read_seq AS unread
FROM chat_members cm JOIN chats c ON c.id = cm.chat_id
LEFT JOIN messages m ON m.chat_id = c.id AND m.seq = c.last_seq
WHERE cm.user_id = 1 ORDER BY m.sent_at DESC, c.id;
```

```text
 first | repeated
-------+----------
     1 |        1
(1 row)

 send | send
------+------
    1 |    2
(1 row)

   chat   | last_message | unread
----------+--------------+--------
 Football | I am in      |      2
 Bo       | Hi Bo!       |      0
(2 rows)
```

Three ideas carry this design:

**1. A number for each chat (`seq`).** Messages in a chat are 1, 2, 3 …, without gaps. The order is clear, even if the clocks of the phones are wrong. A phone that was offline says: "I have chat 200 up to 57", and gets the rest.

**2. "Read up to number …"** Instead of storing "read" for each message and person, one number per member is enough. Unread = `last_seq − read_seq`. In a group with 1,000 people and 10,000 messages, that saves ten million rows.

**3. The phone creates an ID (`client_id`).** If the network fails, it sends the same message again, and the unique rule prevents a duplicate.

## The ticks

A message with number `seq` in a group is …

- **sent** (one tick): it is in `messages`
- **delivered** (two): `min(delivered_seq)` of all others ≥ `seq`
- **read** (blue): `min(read_seq)` of all others ≥ `seq`

If you want to show *when* each person read it, you need the table `receipts (chat_id, seq, user_id, delivered_at, read_at)`. Real messengers keep that for a short time only.

## The way of a message

```mermaid
sequenceDiagram
  participant A as Ana's phone
  participant S1 as Server 1
  participant D as Database
  participant S2 as Server 2
  participant B as Bo's phone
  A->>S1: message with client_id
  S1->>D: store, seq 58
  S1-->>A: one tick
  S1->>S2: Bo is connected to you
  S2->>B: message 58
  B-->>S2: received up to 58
  S2-->>A: two ticks
  Note over S2,B: Bo offline: push notification, fetch later
```

Each phone keeps a connection open (WebSocket or similar). A list in memory (Redis) says which phone is connected to which server.

## How much?

```python
messages_per_day = 100_000_000_000
print(f"{messages_per_day / 86_400:,.0f} messages per second on average")
print(f"{messages_per_day * 200 / 1e12:,.0f} TB per day with 200 bytes each")
```

```text
1,157,407 messages per second on average
20 TB per day with 200 bytes each
```

No single database can do that. The shard key is **`chat_id`**: all questions about messages concern one chat. The list "my chats" is stored a second time, split by user.

WhatsApp takes an even simpler way, which it has described publicly: the server is mainly a **post office**. It keeps messages only until they have been delivered, and the history lies on the phones. Data that you do not store do not have to be split. WhatsApp also became famous because a small team served hundreds of millions of people with the language Erlang and very many connections per server.

## End-to-end encryption

:::eli10 The box with two locks
Ana puts the letter into a box that only Bo can open. The postman carries the box but cannot look inside. Not even the boss of the post office can.
:::

Each device has a pair of keys. The **public** one lies on the server, the **private** one never leaves the device. The server stores only unreadable bytes (`ciphertext bytea`) and "who to whom, when". Consequences for the database: no search on the server, no preview, and a separately encrypted copy for each device of the receiver. WhatsApp uses the open *Signal protocol*.

## Practice

:::question Q1. Why does each chat have its own counter?
**Answer:** It gives a clear order without gaps. Phones can say up to which number they have everything, and the number of unread ones is a simple subtraction.
:::

:::question Q2. Why "read up to" instead of a row for each message?
**Answer:** One number for each member replaces members × messages rows.
:::

:::question Q3. What is client_id for?
**Answer:** For repeats after a network failure: the same message is stored only once.
:::

:::question Q4. Why is chat_id a good shard key?
**Answer:** Nearly all questions about messages concern exactly one chat. So one server can answer them alone.
:::

:::question Q5. What can the server not do with end-to-end encryption?
**Answer:** Read, search or preview the content. It only sees who writes to whom and when.
:::

:::exercise Delete for all
"Delete for everyone" should work, also on phones that are offline. How?

**Solution**

Do not simply remove the row, because then offline phones never find out about it. Set `body = NULL, deleted_at = now()` and announce it as an event of its own with a new number: `(seq 61, kind 'deleted', refers_to 58)`. Every phone that catches up receives 61 and removes 58. Editing works the same way. So a chat is really a **diary of events**.
:::

:::exercise One chat for each pair
Ana and Bo open a chat with each other at the same moment. How does the design prevent two chats?

**Solution**

`direct_key` contains both IDs in a fixed order (`'1:2'`) and is `UNIQUE`. Create it with `INSERT … ON CONFLICT (direct_key) DO NOTHING`, and then read the existing row. The second one gets the same chat.
:::

:::remember
- A chat of two is a chat with two members.
- A counter per chat: order, catching up, unread.
- "Read up to" instead of one row for each message.
- The phone's own ID prevents duplicates.
- Shard key: the chat. What is delivered need not be stored.
:::
