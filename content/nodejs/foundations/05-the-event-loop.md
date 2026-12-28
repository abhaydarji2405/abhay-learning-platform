# The Event Loop

:::goals
- Explain what the event loop does
- Predict the order of outputs
- Tell microtasks and macrotasks apart
- Find and avoid blocking
:::

## The to-do lists

:::eli10 The doctor's assistant
An assistant in a doctor's practice has several trays on the desk: "timers", "answers from the laboratory", "urgent". She always finishes what she has started. Then she looks into the urgent tray and empties it completely. Then she takes the next thing from the next tray. And so on, all day, in a circle.
:::

Your JavaScript runs in one thread. A function that has begun runs **to the end** without interruption. Everything that comes later waits in a queue. The event loop takes the next one out.

```mermaid
flowchart TD
  T["Timers: setTimeout, setInterval"] --> P["Poll: finished files and network, wait here if there is nothing to do"]
  P --> C["Check: setImmediate"]
  C --> X["Close: closed connections"]
  X --> T
  M["Microtasks: promises, nextTick"] -. "after EACH single function" .-> T
```

There are two kinds of queues:

- **Macrotasks**: timers, network, files. One after the other.
- **Microtasks**: `await`, `.then()`, `queueMicrotask`, `process.nextTick`. They are always emptied **completely** before the next macrotask begins.

```js
setTimeout(() => console.log("5. timer"), 0);
setImmediate(() => console.log("6. immediate (order to the timer is not fixed at the start)"));
Promise.resolve().then(() => console.log("3. promise"));
queueMicrotask(() => console.log("4. microtask"));
console.log("1. normal code");
(async () => { console.log("2. async function runs at once until the first await"); await null; })();
await new Promise((ok) => setTimeout(ok, 5));
```

```text
1. normal code
2. async function runs at once until the first await
3. promise
4. microtask
5. timer
6. immediate (order to the timer is not fixed at the start)
```

The rule in one sentence: **first the running code, then all microtasks, then the next macrotask.**

`process.nextTick` comes even before promises. It is a leftover from old times; take `queueMicrotask`.

## Where does waiting happen?

Not in your thread. For the network, the operating system tells Node.js when something has arrived; one thread can thus watch over tens of thousands of connections. For files, DNS names, and some calculations (`scrypt`, `zlib`), **libuv** has a small team: 4 helper threads.

```js local
import { pbkdf2 } from "node:crypto";
import { promisify } from "node:util";
import { performance } from "node:perf_hooks";

const work = promisify(pbkdf2);
const run = async (n) => {
  const start = performance.now();
  await Promise.all(Array.from({ length: n }, () => work("secret", "salt", 400_000, 64, "sha512")));
  return performance.now() - start;
};
await run(1);                                       // warm up
const [one, four, eight] = [await run(1), await run(4), await run(8)];
console.log("4 at once take about as long as 1:", four < one * 2.5);
console.log("8 take longer than 4, there are only 4 helpers:", eight > four * 1.4);
```

```text
4 at once take about as long as 1: true
8 take longer than 4, there are only 4 helpers: true
```

If you have a lot of files or password hashes, you can raise the number with the environment variable `UV_THREADPOOL_SIZE=16` when starting.

## Blocking

:::eli10 The endless phone call
The assistant is on the phone for half an hour. The trays overflow, patients stand at the door, nobody is helped. It does not matter how fast she otherwise is.
:::

```js
import { performance } from "node:perf_hooks";

const start = performance.now();
const planned = new Promise((ok) => setTimeout(() => ok(performance.now() - start), 10));

let x = 0;
while (performance.now() - start < 150) x++;                  // calculates for 150 ms

const real = await planned;
console.log("wanted after 10 ms, came after about", Math.round(real / 50) * 50, "ms");
```

```text
wanted after 10 ms, came after about 150 ms
```

What typically blocks:

| Culprit | Instead |
|---|---|
| `readFileSync`, `execSync` in requests | the versions with `await` |
| `JSON.parse` of 100 MB | streams, smaller pages |
| loops over a million things | in portions, or let the database calculate |
| password hashing with a `…Sync` function | the async version |
| bad regular expressions | simple ones, limit the length of the text |
| pictures, PDF, big sorting | worker threads (chapter 12) or a job |

Synchronous functions are fine **at the start** of a program (reading the configuration) and in small scripts.

## Breaking up long work

Give the others a chance after each portion:

```js
import { setImmediate as pause } from "node:timers/promises";

async function sumOfSquares(numbers, portion = 100_000) {
  let sum = 0;
  for (let i = 0; i < numbers.length; i++) {
    sum += numbers[i] ** 2;
    if (i % portion === portion - 1) await pause();         // let others go first
  }
  return sum;
}

let others = 0;
const timer = setInterval(() => others++, 1);
console.log(await sumOfSquares(Array.from({ length: 3_000_000 }, (_, i) => i % 10)));
clearInterval(timer);
console.log("others had a turn:", others > 0);
```

```text
85500000
others had a turn: true
```

Why not `await Promise.resolve()`? That is a microtask. Microtasks go before everything else, so timers and network still would not have a turn.

## Measuring

```js
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";

const delay = monitorEventLoopDelay({ resolution: 5 });
delay.enable();
await sleep(30);
const until = performance.now() + 120;
while (performance.now() < until);                           // block
await sleep(30);
delay.disable();
console.log("longest blockade over 100 ms:", delay.max / 1e6 > 100);
```

```text
longest blockade over 100 ms: true
```

In production, this is the most important number of a Node.js server. If the **event loop delay** rises above 50 to 100 ms, something is blocking. `node --cpu-prof app.js` writes a file that you can open in Chrome, and it shows which function it is.

## Timers

```js
import { setTimeout as sleep } from "node:timers/promises";

await sleep(10);                                             // wait nicely
const t = setInterval(() => {}, 1000);
t.unref();                                                   // this timer does not keep the program alive

const stop = new AbortController();
setTimeout(() => stop.abort(), 5);
try { await sleep(10_000, null, { signal: stop.signal }); } catch (e) { console.log(e.name); }
console.log("the program can end");
```

```text
AbortError
the program can end
```

`setTimeout(f, 100)` means "not **before** 100 ms", never "exactly after 100 ms".

## Practice

:::question Q1. In which order do these run: normal code, promise, timer?
**Answer:** Normal code, then the promise (microtask), then the timer (macrotask).
:::

:::question Q2. Can a function be interrupted by another one?
**Answer:** No, only at an `await`. Between two `await`s, no other code runs. That makes many things simple.
:::

:::question Q3. How does one thread manage thousands of connections?
**Answer:** It does not wait for them. The operating system reports which ones have something new, and only these are worked on.
:::

:::question Q4. What are the four libuv threads for?
**Answer:** For things that the operating system cannot do without waiting: files, DNS lookup, some calculations such as password hashing.
:::

:::question Q5. Which measurement shows that something is blocking?
**Answer:** The event loop delay: how much later than planned the loop gets its turn.
:::

:::exercise Predict
```js norun
console.log(1);
setTimeout(() => console.log(2), 0);
Promise.resolve().then(() => { console.log(3); setTimeout(() => console.log(4), 0); });
(async () => { console.log(5); await null; console.log(6); })();
console.log(7);
```

**Solution**

`1, 5, 7, 3, 6, 2, 4`. Normal code: 1, 5 (an async function begins at once), 7. Microtasks in order: 3, 6. Timers: 2 was registered first, then 4.
:::

:::exercise What blocks?
A server is slow every hour for ten seconds. In the log, you find a job: `const data = JSON.parse(fs.readFileSync("export.json"))` with 300 MB. Repair it in two ways.

**Solution**

1. Move it out: a separate process (`node import.js`, started by cron) or a worker thread. Then it can block there as long as it likes. 2. Do not load everything at once: read the file as a stream, line by line (one JSON object per line, "NDJSON"), and store in portions. The second way also needs much less memory.
:::

:::remember
- One thread: running code, all microtasks, one macrotask, and again.
- Waiting is done by the operating system and four helpers.
- Blocking stops everybody: no `…Sync` functions and no long loops in requests.
- Long work: portions with `setImmediate`, or worker threads.
- Measure the event loop delay.
:::
