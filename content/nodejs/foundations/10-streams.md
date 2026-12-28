# Streams

:::goals
- Work with data that does not fit into memory
- Connect streams with pipeline
- Explain backpressure
- Write your own transformation
:::

## Drinking through a straw

:::eli10 The lake and the straw
You cannot swallow a whole lake at once. But with a straw, you can drink from it all day, sip by sip. You never need more space than one sip. A stream is a straw for data.
:::

With `readFile`, a file of 4 GB must fit completely into memory. A stream brings it in portions of 64 KB. Memory stays small, no matter how large the file is, and the work begins at once with the first piece.

| Kind | Direction | Example |
|---|---|---|
| **Readable** | something comes out | reading a file, HTTP request |
| **Writable** | something goes in | writing a file, HTTP response |
| **Transform** | in, change, out | compress, encrypt |
| **Duplex** | both ways | network connection |

```js
import { createReadStream } from "node:fs";
import { writeFile } from "node:fs/promises";

await writeFile("big.txt", "x".repeat(200_000));
let pieces = 0, bytes = 0;
for await (const piece of createReadStream("big.txt")) { pieces++; bytes += piece.length; }
console.log(pieces, "pieces,", bytes, "bytes");
```

```text
4 pieces, 200000 bytes
```

`for await` is the simplest way to read a stream.

## Connecting with pipeline

```mermaid
flowchart LR
  A["File log.txt"] --> B["Find errors"] --> C["Compress"] --> D["File errors.gz"]
```

```js
import { createReadStream, createWriteStream } from "node:fs";
import { readFile, stat, writeFile } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { createGzip, gunzipSync } from "node:zlib";
import { createInterface } from "node:readline";

await writeFile("log.txt", Array.from({ length: 20_000 }, (_, i) => (i % 100 ? `INFO ok ${i}` : `ERROR broken ${i}`)).join("\n"));

async function* onlyErrors(source) {                          // a transformation as a generator
  for await (const line of createInterface({ input: source })) if (line.startsWith("ERROR")) yield line + "\n";
}

await pipeline(createReadStream("log.txt"), onlyErrors, createGzip(), createWriteStream("errors.gz"));

const text = gunzipSync(await readFile("errors.gz")).toString();
console.log(text.trimEnd().split("\n").length, "errors,", (await stat("log.txt")).size, "->", (await stat("errors.gz")).size < 2000 ? "under 2000 bytes" : "?");
```

```text
200 errors, 269889 -> under 2000 bytes
```

`pipeline` does three things that `a.pipe(b)` does not do: it passes on **errors**, **cleans up** all parts, and you can wait for it with `await`. So always take `pipeline`.

## Backpressure

:::eli10 The bucket chain
In a chain of people, the first one scoops very fast, and the last one pours slowly. If nobody says "Stop!", the buckets pile up in the middle until somebody falls over. Backpressure is the call "Wait a moment!", passed on to the front.
:::

If the source is faster than the destination, the data would pile up in memory. Each stream has a limit (`highWaterMark`). When it is reached, `write()` returns `false`: please wait for `drain`.

```js
import { Writable } from "node:stream";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";

const slow = new Writable({
  highWaterMark: 3, objectMode: true,
  async write(item, _, done) { await sleep(1); done(); },
});

let pauses = 0, most = 0;
for (let i = 0; i < 12; i++) {
  if (!slow.write(i)) { most = Math.max(most, slow.writableLength); pauses++; await once(slow, "drain"); }
}
slow.end();
await once(slow, "finish");
console.log("paused", pauses, "times, never more than", most, "waiting");
```

```text
paused 4 times, never more than 3 waiting
```

`pipeline` and `for await` do this automatically. Only if you call `write()` yourself must you take care of it.

## Transformations

The generator from above is enough for most things. As a class:

```js
import { Readable, Transform } from "node:stream";

const upper = new Transform({
  transform(piece, _, done) { done(null, piece.toString().toUpperCase()); },
});
const parts = await Readable.from(["tea ", "and ", "mug"]).pipe(upper).toArray();
console.log(parts.join(""));
```

```text
TEA AND MUG
```

Streams also understand functions that you know from arrays, even with a limit for work at the same time:

```js
import { Readable } from "node:stream";

const result = await Readable.from([1, 2, 3, 4, 5, 6])
  .filter((n) => n % 2 === 0)
  .map(async (n) => n * 10, { concurrency: 2 })
  .toArray();
console.log(result);
```

```text
[ 20, 40, 60 ]
```

## In a web server

Request and response are streams. So you can send a huge file without loading it:

```js local
import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { writeFile } from "node:fs/promises";
import { pipeline } from "node:stream/promises";

await writeFile("film.bin", Buffer.alloc(3_000_000));
const server = createServer(async (req, res) => {
  try { await pipeline(createReadStream("film.bin"), res); }
  catch { res.destroy(); }                                   // the client has gone, for example
}).listen(0);
await new Promise((ok) => server.once("listening", ok));

let bytes = 0;
const response = await fetch(`http://localhost:${server.address().port}`);
for await (const piece of response.body) bytes += piece.length;
console.log(bytes);
server.close();
```

```text
3000000
```

## Web streams

In browsers, there is another kind: `ReadableStream`. `fetch` uses it in Node.js, too. Convert it with `Readable.fromWeb(…)` and `Readable.toWeb(…)`. `for await` works with both.

## Practice

:::question Q1. When do you need a stream?
**Answer:** With data that are large or of unknown size, or when you want to begin before everything is there.
:::

:::question Q2. Why pipeline instead of pipe?
**Answer:** `pipeline` passes on errors, closes all streams, and can be awaited. With `pipe`, open files are left behind after an error.
:::

:::question Q3. What is backpressure?
**Answer:** The slow destination tells the fast source to wait, so that the data do not pile up in memory.
:::

:::question Q4. What does write() return false for?
**Answer:** The internal store is full. You should wait for the event `drain` before you continue writing.
:::

:::question Q5. What kind of stream is gzip?
**Answer:** A Transform: data go in, are changed, and come out again.
:::

:::exercise CSV to JSON lines
Write a pipeline that turns a CSV text into lines of JSON, without loading everything.

**Solution**

```js
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createInterface } from "node:readline";

async function* csvToJson(source) {
  let head;
  for await (const line of createInterface({ input: Readable.from(source) })) {
    const cells = line.split(",");
    if (!head) head = cells;
    else yield JSON.stringify(Object.fromEntries(head.map((h, i) => [h, cells[i]]))) + "\n";
  }
}

const input = Readable.from(["name,price\ntea,4", ".50\nmug,9.00\n"]);         // cut in the middle of a line
let out = "";
await pipeline(input, csvToJson, async (source) => { for await (const p of source) out += p; });
console.log(out.trimEnd());
```

```text
{"name":"tea","price":"4.50"}
{"name":"mug","price":"9.00"}
```

Real CSV has commas and line breaks inside quotation marks. For that, take a package such as `csv-parse`.
:::

:::exercise Count and pass on
Write a transformation that lets data through unchanged but calculates size and SHA-256. What is it good for?

**Solution**

```js
import { createHash } from "node:crypto";
import { Readable, Transform } from "node:stream";

function meter() {
  const hash = createHash("sha256");
  const t = new Transform({
    transform(piece, _, done) { t.bytes += piece.length; hash.update(piece); done(null, piece); },
    flush(done) { t.sha = hash.digest("hex"); done(); },
  });
  t.bytes = 0;
  return t;
}

const m = meter();
await Readable.from([Buffer.from("te"), Buffer.from("a")]).pipe(m).toArray();
console.log(m.bytes, m.sha.slice(0, 16));
```

```text
3 a9f74d1ec36ebdeb
```

With uploads: while the file goes to the store, you learn its size and checksum in a single pass, and can stop if it gets too big.
:::

:::remember
- Streams: portions instead of everything, small memory, early start.
- `for await` for reading, `pipeline` for connecting.
- Backpressure: the slowest sets the pace; `pipeline` takes care.
- Transformations as an async generator.
- Requests, responses and files are streams.
:::
