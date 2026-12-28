# Real Time, Files and Jobs

:::goals
- Push news with SSE and WebSockets
- Receive and deliver files safely
- Move long work into jobs
- Send and receive webhooks
:::

## Server-Sent Events

:::eli10 The radio
With the radio, the station speaks and you listen. That is SSE: only the server speaks. With the telephone, both can speak. That is WebSocket. For news, the radio is enough.
:::

```js local
import express from "express";
import { EventEmitter, on } from "node:events";

const news = new EventEmitter().setMaxListeners(0);
const app = express();
app.get("/events", async (req, res) => {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", "X-Accel-Buffering": "no" });
  res.flushHeaders();
  const stop = new AbortController();
  res.on("close", () => stop.abort());                               // the client has gone
  const alive = setInterval(() => res.write(": ping\n\n"), 20_000);
  try { for await (const [e] of on(news, "news", { signal: stop.signal })) res.write(`id: ${e.id}\nevent: news\ndata: ${JSON.stringify(e)}\n\n`); }
  catch (e) { if (e.name !== "AbortError") throw e; }
  finally { clearInterval(alive); console.log("cleaned up, listeners:", news.listenerCount("news")); }
});

const server = app.listen(0, async () => {
  const stream = await fetch(`http://localhost:${server.address().port}/events`);
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
  news.emit("news", { id: 1, text: "Tea is on sale" });
  console.log((await reader.read()).value.trim());
  await reader.cancel();
  setTimeout(() => server.close(), 20);
});
```

```text
id: 1
event: news
data: {"id":1,"text":"Tea is on sale"}
cleaned up, listeners: 0
```

`X-Accel-Buffering: no` tells Nginx to pass everything on immediately. In the browser: `new EventSource("/events")`.

## WebSockets

```js local
import { createServer } from "node:http";
import { once } from "node:events";
import { WebSocketServer } from "ws";

const server = createServer().listen(0);
await once(server, "listening");
const wss = new WebSocketServer({ noServer: true, maxPayload: 10_000 });
const rooms = new Map();

server.on("upgrade", (req, socket, head) => {                         // check BEFORE the line opens
  const url = new URL(req.url, "http://x");
  const user = { "ana-token": "ana", "bo-token": "bo" }[url.searchParams.get("ticket")];
  if (!user) return socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
  wss.handleUpgrade(req, socket, head, (ws) => join(ws, user, url.searchParams.get("room")));
});

function join(ws, user, name) {
  const room = rooms.get(name) ?? rooms.set(name, new Set()).get(name);
  room.add(ws);
  ws.alive = true;
  ws.on("pong", () => { ws.alive = true; });
  ws.on("error", () => ws.terminate());
  ws.on("message", (raw) => {
    let m; try { m = JSON.parse(raw); } catch { return ws.close(1007, "send JSON"); }
    if (typeof m.text !== "string" || !m.text.trim()) return;
    for (const other of room) if (other.readyState === other.OPEN) other.send(JSON.stringify({ from: user, text: m.text }));
  });
  ws.on("close", () => { room.delete(ws); if (!room.size) rooms.delete(name); });
}
const heartbeat = setInterval(() => {                                 // remove dead lines
  for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; ws.ping(); }
}, 30_000);

const connect = async (ticket) => {                                   // the client is built into Node.js
  const ws = new WebSocket(`ws://localhost:${server.address().port}/?room=tea&ticket=${ticket}`);
  await once(ws, "open");
  return ws;
};
const [ana, bo] = [await connect("ana-token"), await connect("bo-token")];
const got = once(bo, "message");
ana.send(JSON.stringify({ text: "Hello!" }));
console.log("bo receives", (await got)[0].data);
ana.close(); bo.close();
await Promise.all([once(ana, "close"), once(bo, "close")]);
while (rooms.size) await new Promise((ok) => setTimeout(ok, 5));      // the server notices it a moment later
console.log("rooms:", rooms.size, "| without a ticket:", await new Promise((ok) => {
  const w = new WebSocket(`ws://localhost:${server.address().port}/?room=tea`); w.onerror = () => ok("refused"); }));
clearInterval(heartbeat); server.close();
```

```text
bo receives {"from":"ana","text":"Hello!"}
rooms: 0 | without a ticket: refused
```

- Browsers cannot send an `Authorization` header with WebSockets. Fetch a one-time **ticket** over HTTPS first, or use the session cookie and check `Origin`.
- With several servers, every process knows only its own lines. Send messages through Redis pub/sub, and each server passes them on to its own.
- **Socket.IO** brings rooms, reconnecting and Redis with it, but needs its own client.

## Receiving files

```js local
import express from "express";
import multer from "multer";
import request from "supertest";
import { randomUUID } from "node:crypto";

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 1000, files: 1 } });
const TYPES = [["image/png", "89504e47", ".png"], ["image/jpeg", "ffd8ff", ".jpg"]];

const app = express();
app.post("/avatar", upload.single("file"), (req, res) => {
  if (!req.file) return res.status(422).json({ code: "file_missing" });
  const type = TYPES.find(([, magic]) => req.file.buffer.toString("hex").startsWith(magic));     // look at the content
  if (!type) return res.status(415).json({ code: "only_png_or_jpg" });
  const key = `avatars/${randomUUID()}${type[2]}`;                                               // our own name
  // await s3.send(new PutObjectCommand({ Bucket, Key: key, Body: req.file.buffer, ContentType: type[0] }));
  res.status(201).json({ key: key.replace(/[0-9a-f-]{36}/, "<uuid>"), size: req.file.size });
});
app.use((e, req, res, next) => res.status(e.code === "LIMIT_FILE_SIZE" ? 413 : 500).json({ code: e.code }));

const send = (buffer, name) => request(app).post("/avatar").attach("file", buffer, name);
const png = Buffer.concat([Buffer.from("89504e47", "hex"), Buffer.alloc(50)]);
for (const r of [await send(png, "../../me.png"), await send(Buffer.from("<script>"), "photo.png"), await send(Buffer.alloc(2000), "big.png")])
  console.log(r.status, r.body);
```

```text
201 { key: 'avatars/<uuid>.png', size: 54 }
415 { code: 'only_png_or_jpg' }
413 { code: 'LIMIT_FILE_SIZE' }
```

Large files go directly to the object store, using a presigned address:

```js norun
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
const url = await getSignedUrl(new S3Client({}), new PutObjectCommand({ Bucket, Key, ContentType, ContentLength }), { expiresIn: 600 });
```

## Jobs

Sending mails, pictures, reports: not in the request. The route only puts a **job** into a queue, and another program (*worker*) does it.

```mermaid
flowchart LR
  A["API"] -- add --> Q[("Queue in Redis or PostgreSQL")]
  Q --> W1["Worker 1"]
  Q --> W2["Worker 2"]
  W1 -- "failed: again later" --> Q
  W2 -- "failed 5 times" --> D["Dead letters: a person looks at them"]
```

With **BullMQ**:

```js norun
import { Queue, Worker } from "bullmq";
const connection = { url: process.env.REDIS_URL, maxRetriesPerRequest: null };

// in the API
const mails = new Queue("mails", { connection });
await mails.add("welcome", { userId: 7 }, {
  jobId: "welcome-7",                                       // the same job only once
  attempts: 5, backoff: { type: "exponential", delay: 1000 },
  removeOnComplete: { age: 86_400 }, removeOnFail: { age: 7 * 86_400 },
});

// worker.js – a separate program
const worker = new Worker("mails", async (job) => sendWelcomeMail(job.data.userId), { connection, concurrency: 10 });
worker.on("failed", (job, error) => log.error({ job: job?.id, attempt: job?.attemptsMade, err: error }, "mail failed"));
process.once("SIGTERM", () => worker.close());              // finish running jobs
```

If you already have PostgreSQL, you do not need Redis for it: **pg-boss** and **Graphile Worker** use `FOR UPDATE SKIP LOCKED`. The great advantage: the job can be stored in the **same transaction** as the order.

A job can run twice (crash after the work, before the confirmation). So make it **idempotent**: first look whether the mail has already been sent, or hand an idempotency key to the mail service.

Hand over only IDs, no whole objects. When the job runs, the data may be different.

Timed work: `upsertJobScheduler("daily", { pattern: "0 6 * * *", tz: "Europe/Berlin" }, …)`. Do not use `setInterval` in the API: with three servers, it would run three times.

## Receiving webhooks

```js local
import { createHmac, timingSafeEqual } from "node:crypto";
import express from "express";
import request from "supertest";

const SECRET = "whsec_demo", seen = new Set(), queue = [];
const app = express();
app.post("/webhooks/payments", express.raw({ type: "application/json" }), (req, res) => {       // RAW bytes, not JSON
  const [time, given = ""] = (req.get("X-Signature") ?? "").split(",");
  const expected = createHmac("sha256", SECRET).update(`${time}.`).update(req.body).digest("hex");
  const fits = given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
  if (!fits || Math.abs(Date.now() / 1000 - Number(time)) > 300) return res.sendStatus(401);
  const event = JSON.parse(req.body);
  if (!seen.has(event.id)) { seen.add(event.id); queue.push(event); }                           // really: INSERT … ON CONFLICT DO NOTHING
  res.sendStatus(204);                                                                          // answer quickly, work later
});
app.use(express.json());                                                                        // for all others, afterwards

const body = JSON.stringify({ id: "evt_1", type: "payment.succeeded" });
const time = Math.floor(Date.now() / 1000);
const signature = `${time},${createHmac("sha256", SECRET).update(`${time}.${body}`).digest("hex")}`;
const send = (s) => request(app).post("/webhooks/payments").type("json").set("X-Signature", s).send(body).then((r) => r.status);
console.log(await send(signature), await send(signature), await send(`${time},${"0".repeat(64)}`), "| jobs:", queue.length);
```

```text
204 204 401 | jobs: 1
```

## Practice

:::question Q1. SSE or WebSocket for a progress bar?
**Answer:** SSE. Only the server sends, and it works over normal HTTP.
:::

:::question Q2. Why ping WebSocket clients regularly?
**Answer:** A broken line (phone in a tunnel) is otherwise not noticed. Whoever does not answer is removed.
:::

:::question Q3. Why check the content of a file and not its name?
**Answer:** Name and `Content-Type` come from the client and can be wrong. The first bytes show what it really is.
:::

:::question Q4. Why must a job be idempotent?
**Answer:** It can run twice, for example if the worker crashes after the work but before the confirmation.
:::

:::question Q5. Why express.raw for webhooks?
**Answer:** The signature was calculated over the exact bytes. After reading and writing JSON again, they could be different.
:::

:::exercise Several servers
Your chat runs on one server. Now there will be three. What has to change?

**Solution**

Each server subscribes to the Redis channel `room:<name>`. If a message comes in, it is stored in the database and published with `redis.publish`. Every server passes it on to its own lines. After a reconnection, the client asks for messages since its last ID, because pub/sub remembers nothing. For SSE, exactly the same.
:::

:::exercise A mail that must not be lost
An order is stored, then `mails.add(…)` fails because Redis is down. What do you do?

**Solution**

An **outbox**: in the same transaction as the order, write a row into `outbox (id, type, payload, sent_at)`. A small process takes unsent rows (`FOR UPDATE SKIP LOCKED`), puts them into the queue, and sets `sent_at`. If Redis is down, the rows wait. Or use a queue in PostgreSQL directly, then the problem does not exist at all.
:::

:::remember
- SSE for one direction, WebSocket for both; clean up after `close`.
- Uploads: limit, look at the content, own name, object store.
- Long work into a queue; jobs repeat, so make them idempotent.
- Webhooks: raw bytes, signature, only once, answer quickly.
- Several servers need something in common: Redis or database.
:::
