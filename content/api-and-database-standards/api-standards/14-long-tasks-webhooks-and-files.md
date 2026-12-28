# Long Tasks, Webhooks and Files

:::goals
- Design requests that take longer than a few seconds
- Send and receive webhooks safely
- Load files up and down the standard way
:::

## Tasks that take long

:::eli10 The photo shop
You bring a film to the photo shop. Nobody makes you wait at the counter for two hours. You get a ticket with a number, go away, and look in later: "Is number 81 ready?"
:::

Everything over about 5 to 10 seconds should not be done in the request. Connections break, time limits strike, users reload the page and start it again.

```mermaid
sequenceDiagram
  participant C as Client
  participant A as API
  participant W as Worker
  C->>A: POST /exports
  A-->>C: 202, Location: /exports/81
  A->>W: job 81
  C->>A: GET /exports/81
  A-->>C: 200 running, 40 %, Retry-After: 5
  W->>A: finished
  C->>A: GET /exports/81
  A-->>C: 200 done, download_url
```

The task is a resource with a state:

```json
{
  "id": "exp_81",
  "status": "running",
  "progress": 0.4,
  "created_at": "2026-12-28T09:30:00Z",
  "result": null,
  "error": null
}
```

States: `queued → running → succeeded | failed | canceled`. Design them as a small machine that forbids nonsense:

```js
const NEXT = { queued: ["running", "canceled"], running: ["succeeded", "failed", "canceled"], succeeded: [], failed: [], canceled: [] };

function move(task, to) {
  if (!NEXT[task.status].includes(to)) throw new Error(`${task.status} -> ${to} is not allowed`);
  return { ...task, status: to };
}

let task = { id: "exp_81", status: "queued" };
task = move(move(task, "running"), "succeeded");
console.log(task);
try { move(task, "running"); } catch (e) { console.log(e.message); }
```

```text
{ id: 'exp_81', status: 'succeeded' }
succeeded -> running is not allowed
```

- `failed` has an `error` in the usual format.
- `GET` on a failed task is **200**: the question "how is it going?" was answered.
- `POST /exports/81/cancel` stops it.
- An `Idempotency-Key` with the `POST` prevents a double start.
- Delete results after some days, and write down when.

## How does the client learn that it is finished?

| Way | Good for |
|---|---|
| asking (polling) with `Retry-After` | simple, always works |
| SSE or WebSocket | progress bar in the browser |
| webhook | servers of partners |

## Webhooks

:::eli10 "I will call you"
Calling the garage every hour to ask whether the car is ready is annoying for both. Better: you leave your number, and they call you.
:::

The customer registers an address and the events they want. You then send:

```http
POST /hooks/shop HTTP/1.1
Host: customer.example
Webhook-Id: evt_01JF9
Webhook-Timestamp: 1798450200
Webhook-Signature: v1,K5oZfzN95Z9UVu1EsfQmfVNQhnkZ2pj9o9NDN/H/pI4=
Content-Type: application/json

{"type": "order.paid", "timestamp": "2026-12-28T09:30:00Z", "data": {"order_id": "ord_118"}}
```

These header names come from the open specification *Standard Webhooks*, which many services share.

### Signing and checking

Anybody can send a POST to the customer's address. The signature proves that it comes from you and has not been changed:

```js
import { createHmac, timingSafeEqual } from "node:crypto";

const signature = (secret, id, time, body) =>
  createHmac("sha256", Buffer.from(secret, "base64")).update(`${id}.${time}.${body}`).digest("base64");

function verify({ secret, id, time, body, given, now }) {
  if (Math.abs(now - time) > 300) return "too old";
  const expected = Buffer.from(signature(secret, id, time, body));
  const got = Buffer.from(given.replace(/^v1,/, ""));
  return expected.length === got.length && timingSafeEqual(expected, got) ? "ok" : "wrong signature";
}

const secret = Buffer.from("a shared secret").toString("base64");
const msg = { id: "evt_01JF9", time: 1798450200, body: '{"type":"order.paid"}' };
const given = "v1," + signature(secret, msg.id, msg.time, msg.body);

console.log(verify({ secret, ...msg, given, now: 1798450230 }));
console.log(verify({ secret, ...msg, body: '{"type":"order.refunded"}', given, now: 1798450230 }));
console.log(verify({ secret, ...msg, given, now: 1798459999 }));
```

```text
ok
wrong signature
too old
```

- Check the **raw** bytes of the body. If you read JSON and write it again, the spaces change, and the signature no longer fits.
- The time is part of the signature and prevents that somebody repeats an old message later.

### Rules for the sender

- Repeat for hours with growing pauses if no 2xx comes, then switch it off and inform the customer.
- **At least once**: events may come twice, and in another order. Say so clearly.
- A time limit of 5 to 10 seconds; do not follow redirects; do not call private addresses (SSRF).
- An interface where customers can see the last messages and send them again.

### Rules for the receiver

1. Check the signature. 2. Store the event under its ID (`UNIQUE`). 3. Answer 2xx **at once**. 4. Work on it afterwards in a job. 5. If the order of events matters, fetch the present state from the API instead of trusting the message.

## Files

**Small files** (up to about 10 MB) go through the API:

```http
POST /v1/documents
Content-Type: multipart/form-data; boundary=x
```

**Big files** go directly to the store, using an address that is valid for a few minutes (*presigned URL*):

```mermaid
sequenceDiagram
  participant C as Client
  participant A as API
  participant S as Object store
  C->>A: POST /uploads, name, size, type
  A-->>C: 201, upload_url valid for 10 minutes
  C->>S: PUT the file
  C->>A: POST /uploads/5/complete
  A->>S: check size, type, virus scan
  A-->>C: 200 ready
```

Your servers never see the bytes, and very large files can be sent in parts, several at the same time, and continued after an interruption.

**Downloading**: a redirect to a presigned address, or through the API with

```http
Content-Type: application/pdf
Content-Disposition: attachment; filename="invoice-118.pdf"
Accept-Ranges: bytes
```

With `Range: bytes=1000-1999`, the client gets a part (206). Video players jump this way, and downloads continue.

Safety: check the type by the content, not by the name; store it under a new name; deliver uploads from **another domain**, so that a smuggled-in HTML file cannot steal cookies of your website.

## Practice

:::question Q1. What do you answer to a request whose work takes ten minutes?
**Answer:** 202 Accepted with `Location` to a task. There, the client asks for state and result.
:::

:::question Q2. GET on a failed task: which code?
**Answer:** 200. The question about the state was answered. The state itself is `failed` and has an error description.
:::

:::question Q3. Why must webhooks be signed?
**Answer:** The address is public. Without a signature, anybody could send "order paid".
:::

:::question Q4. Why does the receiver answer before the work?
**Answer:** The sender waits only for a few seconds. If the work takes longer, it believes in an error and sends the event again.
:::

:::question Q5. What is the advantage of presigned URLs?
**Answer:** Big files go directly between client and store. Your servers are not busy, and the permission is short and only for this one file.
:::

:::exercise Every event twice
You receive `order.paid` twice within one second, and two parcels are sent. Repair it.

**Solution**

Create a table `webhook_events (id text PRIMARY KEY, received_at …)`. In one transaction: `INSERT … ON CONFLICT DO NOTHING`; only if a row was inserted, create the job. In addition, the job itself should be safe: `UPDATE orders SET status = 'shipping' WHERE id = … AND status = 'paid'`; only whoever changed a row sends the parcel.
:::

:::exercise Design a video upload
Users upload videos of up to 5 GB, which are then converted into three sizes. Write down the addresses and the states.

**Solution**

`POST /videos {title, size_bytes, content_type}` → 201 with `id` and upload addresses for parts. The client loads parts directly to the store. `POST /videos/{id}/complete` → 202. `GET /videos/{id}` → `status`: `uploading → processing → ready | failed`, plus `progress` and at the end `sources: [{height: 720, url}]`. A webhook or event `video.ready` for others. Uploads that were never completed are deleted after a day.
:::

:::remember
- Long work: 202, a task with a state, ask with `Retry-After`.
- Webhooks: signed, with time and ID, at least once.
- Receivers: check, store, answer quickly, work later.
- Big files go directly to the store with a presigned address.
- Uploads: check the content, new name, other domain.
:::
