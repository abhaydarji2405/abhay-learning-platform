# Performance and Memory

:::goals
- Measure before you change something
- Find what blocks the event loop
- Find memory leaks
- Know which improvements really bring something
:::

## Measure first

:::eli10 The slow journey to school
You are always late for school. New shoes to run faster? First take the time: getting dressed 5 minutes, breakfast 10, looking for the school bag **15**, walking 5. The shoes would save one minute, a fixed place for the bag fifteen.
:::

Typical shares in a slow API:

| Part | Share |
|---|---|
| Database | 65 % |
| Foreign services | 20 % |
| Own code | 8 % |
| JSON | 5 % |
| Framework | 2 % |

The order therefore: queries → waiting one after the other → cache → own code → framework.

## Load test

```bash
npx autocannon -c 50 -d 20 http://localhost:3000/v1/products
```

```text noout
┌─────────┬──────┬───────┬───────┬────────┐
│ Stat    │ 50%  │ 97.5% │ 99%   │ Max    │
├─────────┼──────┼───────┼───────┼────────┤
│ Latency │ 9 ms │ 28 ms │ 41 ms │ 210 ms │
└─────────┴──────┴───────┴───────┴────────┘
104k requests in 20s
```

For whole user journeys, take **k6**. Test with a database that is as full as the real one, and not from the same machine.

## Not one after the other

```js
import { setTimeout as sleep } from "node:timers/promises";

const load = (what) => sleep(40, what);
let t = performance.now();
await load("user"); await load("orders"); await load("tips");
const oneByOne = performance.now() - t;
t = performance.now();
await Promise.all([load("user"), load("orders"), load("tips")]);
const together = performance.now() - t;
console.log("about three times faster:", Math.round(oneByOne / together));
```

```text
about three times faster: 3
```

But careful: each of them needs a connection from the pool. With large lists, limit the number that runs at the same time.

## What blocks

Everything synchronous that takes long: `JSON.parse` of many megabytes, `readFileSync`, `pbkdf2Sync`, sorting huge lists, bad regular expressions. Find it with a profile:

```bash
node --cpu-prof --cpu-prof-dir=prof src/server.js      # apply load, then end the process
```

Open the file in Chrome (DevTools → Performance). Wide bars are expensive. Or attach directly to a running process: `node --inspect` and `chrome://inspect` (on a server only through an SSH tunnel, never openly).

An example of a hidden brake:

```js
const names = Array.from({ length: 6000 }, (_, i) => `user${i}`), banned = names.filter((_, i) => i % 2);
const measure = (work) => { const t = performance.now(); const n = work(); return [n, performance.now() - t]; };

const [a, slow] = measure(() => names.filter((n) => !banned.includes(n)).length);          // 6000 × 3000 comparisons
const set = new Set(banned);
const [b, fast] = measure(() => names.filter((n) => !set.has(n)).length);
console.log(a === b, "| Set at least 10 times faster:", slow / fast > 10);
```

```text
true | Set at least 10 times faster: true
```

Long calculations: into a worker thread or a job. If they cannot be moved, divide them up and let others in between: `await scheduler.yield()` from `node:timers/promises`.

## Large answers

- **Send less**: only needed fields, pages. That is the most effective thing of all.
- **Compress**: JSON becomes about 5–10 times smaller. Let Nginx or the CDN do it.
- **Stream** instead of collecting (volume 1).
- `Cache-Control` and `ETag`: the fastest request is the one that does not take place.

## Memory

```js
const mb = (n) => Math.round(n / 1024 / 1024);
const { rss, heapTotal, heapUsed, external, arrayBuffers } = process.memoryUsage();
console.log("all of them present:", [rss, heapTotal, heapUsed, external, arrayBuffers].every((n) => n >= 0), "| rss is larger than the heap:", rss > heapUsed);
const before = process.memoryUsage().arrayBuffers;
const buffer = Buffer.alloc(50 * 1024 * 1024);
console.log("buffers lie outside the heap: +", mb(process.memoryUsage().arrayBuffers - before), "MB", buffer.length > 0);
```

```text
all of them present: true | rss is larger than the heap: true
buffers lie outside the heap: + 50 MB true
```

- **heapUsed**: your objects. **rss**: everything the process occupies.
- A sawtooth pattern is normal: rises, then the *garbage collector* cleans up. If the **lower points** rise for hours, you have a leak.

### The four usual leaks

```js norun
const cache = new Map();                              // 1. a Map that only grows
app.get("/x/:id", (req, res) => { cache.set(req.params.id, big); });

emitter.on("news", () => res.write("…"));             // 2. a listener that is never removed

setInterval(() => check(user), 1000);                 // 3. a timer that holds on to something

const requests = []; app.use((req, res, next) => { requests.push(req); next(); });     // 4. a global list
```

Solutions: a cache with a limit (`lru-cache` or Redis), `off` on `close`, `clearInterval`, `WeakMap` for additional data about objects.

### Finding a leak

1. Start with `--heapsnapshot-signal=SIGUSR2`, warm up, `kill -USR2 <pid>`: first snapshot.
2. Apply load for ten minutes, second snapshot.
3. In Chrome DevTools → Memory → *Comparison*: what has become more? *Retainers* shows who is holding on to it.

Creating a snapshot stops the process and needs about double the memory. So do it on a single server that currently gets no requests. `--heapsnapshot-near-heap-limit=1` writes one automatically shortly before the end.

A small cache with a limit, thanks to the order of a `Map`:

```js
class Lru {
  #map = new Map();
  constructor(max) { this.max = max; }
  get(key) {
    if (!this.#map.has(key)) return undefined;
    const value = this.#map.get(key);
    this.#map.delete(key); this.#map.set(key, value);                 // to the end: just used
    return value;
  }
  set(key, value) {
    this.#map.delete(key); this.#map.set(key, value);
    if (this.#map.size > this.max) this.#map.delete(this.#map.keys().next().value);        // the longest unused
  }
  get keys() { return [...this.#map.keys()]; }
}
const cache = new Lru(2);
cache.set("a", 1); cache.set("b", 2); cache.get("a"); cache.set("c", 3);
console.log(cache.keys);
```

```text
[ 'a', 'c' ]
```

## What brings how much?

| Change | Typical effect |
|---|---|
| missing index | 10–1000 × |
| N+1 → one query | 5–50 × |
| cache for popular things | 5–50 × |
| parallel instead of one after the other | 2–5 × |
| all cores instead of one | × number of cores |
| `NODE_ENV=production` with Express | up to 3 × for templates and errors |
| another framework | 1.0–1.3 × in real apps |

## Practice

:::question Q1. What do you do before you improve something?
**Answer:** Measure where the time really goes. Afterwards, measure again whether it helped.
:::

:::question Q2. How do you recognise a memory leak?
**Answer:** The lowest points after each garbage collection rise over hours and never fall back.
:::

:::question Q3. Why is Set.has faster than Array.includes?
**Answer:** The array is searched from the beginning each time. A `Set` finds the place directly.
:::

:::question Q4. What does --cpu-prof give you?
**Answer:** A recording of which functions needed how much CPU time, to look at in Chrome.
:::

:::question Q5. Why does a faster framework usually bring little?
**Answer:** It only makes up a few percent of the time. The largest parts are database and foreign services.
:::

:::exercise 900 ms
A route needs 900 ms. Trace: login 5 ms, 40 × product query of 8 ms one after the other, weather service 450 ms, rest 125 ms, of which 100 ms for `JSON.stringify` of 8 MB. What do you change, in which order?

**Solution**

1. 40 queries into one (`= ANY($1)`): 320 → 10 ms. 2. Weather in parallel and in a cache for 10 minutes, with a time limit; usually 0 ms. 3. Pages and fewer fields: 8 MB → 50 KB, saves the 100 ms and much transfer time. The result is about 40 ms.
:::

:::exercise Leak hunt
After each deployment, memory rises from 200 MB to 1.5 GB within two days; then the container is killed. In the snapshot comparison: +180,000 `ServerResponse`, held by `EventEmitter`. What is it?

**Solution**

An SSE or news route registers a listener per request (`emitter.on`) and does not remove it. The function holds on to `res`. Solution: `res.on("close", () => emitter.off("news", listener))`, or `on(emitter, "news", { signal })`. As a test: open and close 100 connections, then `listenerCount` must be 0.
:::

:::remember
- Measure, change one thing, measure again.
- Database first, framework last.
- Independent things in parallel, but limited.
- Profile for CPU, snapshots for memory.
- Everything that grows needs a limit.
:::
