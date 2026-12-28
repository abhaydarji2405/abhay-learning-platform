# Projects: Putting It All Together

:::goals
- Combine files, streams, events and HTTP
- Build three complete programs
- Get ideas for your own projects
:::

:::eli10 Riding a bicycle
You can read a hundred pages about cycling. You only learn it when you ride. These three projects are short rides: first in the yard, then around the block, then through the town.
:::

## Project 1: A link checker

It goes through a folder of Markdown files, collects all links, and checks them, at most five at the same time.

```js local
import { createServer } from "node:http";
import { once } from "node:events";
import { glob, mkdir, readFile, writeFile } from "node:fs/promises";

// ---- a small website for trying it out
const site = createServer((req, res) => res.writeHead(req.url === "/gone" ? 404 : 200).end()).listen(0);
await once(site, "listening");
const base = `http://localhost:${site.address().port}`;
await mkdir("docs/en", { recursive: true });
await writeFile("docs/a.md", `See [tea](${base}/tea) and [old](${base}/gone).`);
await writeFile("docs/en/b.md", `Again [tea](${base}/tea), [mail](mailto:a@example.com), [nobody](http://localhost:59998/).`);

// ---- the program
async function mapLimit(items, limit, work) {
  const results = [];
  let next = 0;
  await Promise.all(Array.from({ length: limit }, async () => {
    while (next < items.length) { const i = next++; results[i] = await work(items[i]); }
  }));
  return results;
}

const links = new Map();                                                     // address -> files
for await (const file of glob("docs/**/*.md"))
  for (const [, url] of (await readFile(file, "utf8")).matchAll(/\]\((https?:\/\/[^)\s]+)\)/g))
    links.set(url, [...(links.get(url) ?? []), file.replaceAll("\\", "/")]);

const results = await mapLimit([...links], 5, async ([url, files]) => {
  try {
    const r = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(3000) });
    return { url, files, problem: r.ok ? null : `status ${r.status}` };
  } catch (e) { return { url, files, problem: e.cause?.code ?? e.name }; }
});

const broken = results.filter((r) => r.problem).sort((a, b) => a.url.length - b.url.length);
console.log(`${results.length} links, ${broken.length} broken`);
for (const { url, files, problem } of broken) console.log(` ${problem}  ${new URL(url).pathname}  in ${files.join(", ")}`);
process.exitCode = 0;                                                        // in CI: broken.length ? 1 : 0
site.close();
```

```text
3 links, 2 broken
 ECONNREFUSED  /  in docs/en/b.md
 status 404  /gone  in docs/a.md
```

Used: `glob`, regular expressions, `Map`, a limit, `fetch` with a time limit, exit code. Extensions: an exception list, a cache for addresses that were already checked, a colourful report.

## Project 2: Evaluating a log file

A web server has written a million lines. Which addresses are the slowest, and how many errors were there? The program reads as a stream and therefore needs little memory.

```js
import { createReadStream } from "node:fs";
import { writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";

// ---- example data
const paths = ["/products", "/orders", "/search"];
await writeFile("access.log", Array.from({ length: 6000 }, (_, i) => {
  const path = paths[i % 3], ms = 5 + (i * 7919) % 40 + (path === "/search" ? 200 : 0) + (i % 500 === 0 ? 3000 : 0);
  return JSON.stringify({ path, status: i % 200 === 7 ? 500 : 200, ms });
}).join("\n") + "\nthis line is broken\n");

// ---- the program
const stats = new Map();
let broken = 0;
for await (const line of createInterface({ input: createReadStream("access.log") })) {
  let entry;
  try { entry = JSON.parse(line); } catch { broken++; continue; }
  const s = stats.getOrInsertComputed(entry.path, () => ({ times: [], errors: 0 }));
  s.times.push(entry.ms);
  if (entry.status >= 500) s.errors++;
}
const percentile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
console.table([...stats].map(([path, { times, errors }]) => {
  times.sort((a, b) => a - b);
  return { path, count: times.length, errors, p50: percentile(times, 0.5), p95: percentile(times, 0.95), max: times.at(-1) };
}).sort((a, b) => b.p95 - a.p95));
console.log("broken lines:", broken);
```

```text
┌─────────┬─────────────┬───────┬────────┬─────┬─────┬──────┐
│ (index) │ path        │ count │ errors │ p50 │ p95 │ max  │
├─────────┼─────────────┼───────┼────────┼─────┼─────┼──────┤
│ 0       │ '/search'   │ 2000  │ 10     │ 225 │ 243 │ 3225 │
│ 1       │ '/products' │ 2000  │ 10     │ 25  │ 43  │ 3025 │
│ 2       │ '/orders'   │ 2000  │ 10     │ 25  │ 43  │ 3025 │
└─────────┴─────────────┴───────┴────────┴─────┴─────┴──────┘
broken lines: 1
```

The slowest of `/products` shows why you do not look only at the maximum or the average: p95 tells the truth about most users.

Extension: with a billion lines, even the list of times is too long. Then count in boxes (up to 10 ms, up to 50 ms …).

## Project 3: A chat with live updates

Server-Sent Events need nothing except `node:http`:

```js local
import { createServer } from "node:http";
import { EventEmitter, once } from "node:events";

const room = new EventEmitter().setMaxListeners(0);
const history = [];

const server = createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/events") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
    const from = Number(req.headers["last-event-id"] ?? 0);                   // what did I miss?
    const send = (m) => res.write(`id: ${m.id}\ndata: ${JSON.stringify(m)}\n\n`);
    history.filter((m) => m.id > from).forEach(send);
    room.on("message", send);
    const alive = setInterval(() => res.write(": still here\n\n"), 15_000);
    req.on("close", () => { room.off("message", send); clearInterval(alive); });      // tidy up!
  } else if (req.method === "POST" && req.url === "/messages") {
    const { from, text } = JSON.parse(Buffer.concat(await req.toArray()).toString());
    if (typeof text !== "string" || !text.trim() || text.length > 500) return void res.writeHead(422).end();
    const message = { id: history.length + 1, from: String(from).slice(0, 30), text };
    history.push(message);
    room.emit("message", message);
    res.writeHead(201).end();
  } else res.writeHead(404).end();
}).listen(0);
await once(server, "listening");
const base = `http://localhost:${server.address().port}`;

// ---- try it out
const say = (from, text) => fetch(`${base}/messages`, { method: "POST", body: JSON.stringify({ from, text }) }).then((r) => r.status);
await say("ana", "Is anybody here?");
const stream = await fetch(`${base}/events`, { headers: { "Last-Event-ID": "0" } });
const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
console.log((await reader.read()).value.trim());
console.log("status", await say("bo", "Yes, me!"), await say("bo", "  "));
console.log((await reader.read()).value.trim());
await reader.cancel();
await new Promise((ok) => setTimeout(ok, 20));
console.log("listeners left:", room.listenerCount("message"));
server.close();
```

```text
id: 1
data: {"id":1,"from":"ana","text":"Is anybody here?"}
status 201 422
id: 2
data: {"id":2,"from":"bo","text":"Yes, me!"}
listeners left: 0
```

In the browser, three lines are enough:

```js norun
const events = new EventSource("/events");
events.onmessage = (e) => show(JSON.parse(e.data));
// if the connection breaks, the browser connects again and sends Last-Event-ID by itself
```

The last line of the output is the most important one: after closing, no listener is left. Without `off`, the program would lose a bit of memory with each visitor.

## More ideas

1. A tool that makes thumbnails of all pictures in a folder (`sharp`, worker threads).
2. A small server that receives webhooks and stores them in `node:sqlite`.
3. A program that calls ten websites every minute and sends a message when one fails.
4. Your own `npm create my-template`.

## Practice

:::question Q1. Why does the link checker use HEAD?
**Answer:** Only the status is needed. HEAD brings the headers without the content.
:::

:::question Q2. Why does project 2 need little memory, although the file is big?
**Answer:** It reads line by line as a stream. Only the counted values are kept.
:::

:::question Q3. What is Last-Event-ID for?
**Answer:** After an interruption, the browser says which message it received last, and the server sends the missing ones.
:::

:::question Q4. What would happen without room.off?
**Answer:** For each visitor who has left, a function would remain: a memory leak, and it would write to closed connections.
:::

:::question Q5. Why does this chat only work with one server process?
**Answer:** `room` and `history` live in its memory. With several processes, you need something in common, for example Redis pub/sub and a database.
:::

:::exercise Extend the log program
Read from standard input as well: `cat access.log | node stats.js`.

**Solution**

`const input = process.argv[2] ? createReadStream(process.argv[2]) : process.stdin;`, and then `createInterface({ input })`. So the program can be combined with others: `zcat old.log.gz | node stats.js`.
:::

:::exercise Store the chat
Keep the messages in SQLite, so that they survive a restart. Which places change?

**Solution**

```js
import { Database } from "node:sqlite";

const db = new Database(":memory:");                         // really: "chat.db"
db.exec("CREATE TABLE messages (id INTEGER PRIMARY KEY, sender TEXT NOT NULL, text TEXT NOT NULL) STRICT");
const add = db.prepare("INSERT INTO messages (sender, text) VALUES (?, ?) RETURNING id, sender, text");
const since = db.prepare("SELECT id, sender, text FROM messages WHERE id > ? ORDER BY id LIMIT 100");

add.get("ana", "hi");
add.get("bo", "hello");
console.log(since.all(1).map((m) => ({ ...m })));
db.close();
```

```text
[ { id: 2, sender: 'bo', text: 'hello' } ]
```

`history.push` becomes `add.get`, `history.filter` becomes `since.all(from)`. The rest stays. `node:sqlite` works synchronously; for small amounts that is fine, because each call takes only microseconds.
:::

:::remember
- With the built-in parts of Node.js, you can already build a lot.
- Always: limits, time limits, clean up, check input.
- Streams keep memory small.
- Live updates with SSE are simple.
- Now build something of your own.
:::
