# Async Patterns

:::goals
- Work with promises and async/await safely
- Do things one after the other, at the same time, and with a limit
- Cancel and set time limits
- Avoid the typical mistakes
:::

## From callback to await

:::eli10 The pager in the café
You order and get a small device that will beep later. That is a **promise**: not yet the cake, but the certainty that something will come: the cake or "sold out". With `await` you say: "I sit down here until it beeps."
:::

Three generations of the same task:

```js
import { readFile } from "node:fs";
import { readFile as readFileP, writeFile } from "node:fs/promises";
await writeFile("a.txt", "tea");

readFile("a.txt", "utf8", (error, text) => console.log("1. callback:", error ?? text));      // old
await readFileP("a.txt", "utf8").then((text) => console.log("2. promise:", text));
const text = await readFileP("a.txt", "utf8");                                                // today
console.log("3. await:", text);
```

```text
1. callback: tea
2. promise: tea
3. await: tea
```

With callbacks, the first parameter is always the error. If you meet an old function of this kind, `util.promisify(fn)` turns it into a promise.

## One after the other or at the same time?

```js
import { setTimeout as sleep } from "node:timers/promises";
const load = async (name, ms) => { await sleep(ms); return name; };

let t = Date.now();
await load("user", 40); await load("orders", 40);                 // waits 80
const oneByOne = Date.now() - t;

t = Date.now();
const [user, orders] = await Promise.all([load("user", 40), load("orders", 40)]);     // waits 40
const together = Date.now() - t;
console.log(user, orders, "| faster:", together < oneByOne * 0.75);
```

```text
user orders | faster: true
```

The question is: does the second one need the result of the first? If not, do them together.

| | Waits for | With an error |
|---|---|---|
| `Promise.all` | all | fails at the first one |
| `Promise.allSettled` | all | never fails; tells you each result |
| `Promise.any` | the first **success** | only if all fail |
| `Promise.race` | the first **result** | if the first one is an error |

```js
const jobs = [Promise.resolve("ok"), Promise.reject(new Error("broken"))];
for (const r of await Promise.allSettled(jobs)) console.log(r.status, r.value ?? r.reason.message);
```

```text
fulfilled ok
rejected broken
```

## With a limit

`Promise.all` over 10,000 addresses opens 10,000 connections at once. Better: at most five at the same time.

```js
import { setTimeout as sleep } from "node:timers/promises";

async function mapLimit(items, limit, work) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;                                // safe: no await between reading and raising
      results[i] = await work(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

let now = 0, peak = 0;
const result = await mapLimit([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
  peak = Math.max(peak, ++now);
  await sleep(5);
  now--;
  return n * 10;
});
console.log(result.join(" "), "| at most at once:", peak);
```

```text
10 20 30 40 50 60 70 | at most at once: 3
```

## Errors

```js
async function risky() { throw new Error("no connection"); }

try {
  await risky();
} catch (error) {
  console.log("caught:", error.message);
} finally {
  console.log("always clean up");
}

const [value] = await Promise.all([risky().catch(() => "plan B")]);
console.log(value);
```

```text
caught: no connection
always clean up
plan B
```

If a promise fails and **nobody** catches it (*unhandled rejection*), Node.js ends the program. That is good: it is a bug. Typical reason: a forgotten `await`.

```js norun
async function save(order) {
  sendMail(order);               // no await: errors get lost or stop the program
  return db.insert(order);
}
```

Is something really to run "on the side"? Then say so: `sendMail(order).catch((e) => log.error(e))`.

:::warning return await in try
`try { return load(); } catch { … }` catches **nothing**, because the function has long been left when the error comes. Inside `try`, write `return await load()`.
:::

## Cancelling and time limits

An `AbortSignal` is a "stop" button that you hand in. Many functions understand it: `fetch`, timers, files, streams.

```js
import { setTimeout as sleep } from "node:timers/promises";

async function slowSearch(signal) {
  await sleep(5000, null, { signal });
  return "result";
}

try {
  await slowSearch(AbortSignal.timeout(20));
} catch (e) {
  console.log(e.name, "/", e.cause?.name);
}

const button = new AbortController();
const both = AbortSignal.any([button.signal, AbortSignal.timeout(1000)]);      // button OR time
button.abort(new Error("user closed the window"));
console.log(both.aborted, both.reason.message);
```

```text
AbortError / TimeoutError
true user closed the window
```

In a server, pass the signal on: if the user goes away, the database query can stop as well.

## Repeating

```js
import { setTimeout as sleep } from "node:timers/promises";

async function retry(work, { attempts = 4, base = 5, isTemporary = () => true } = {}) {
  for (let n = 1; ; n++) {
    try { return await work(n); }
    catch (error) {
      if (n === attempts || !isTemporary(error)) throw error;
      await sleep(Math.random() * base * 2 ** n);                 // longer and longer, with chance
    }
  }
}

console.log(await retry(async (n) => { if (n < 3) throw new Error("busy"); return `worked on attempt ${n}`; }));
```

```text
worked on attempt 3
```

## Loops

- `for (const x of list) await f(x)`: nicely one after the other.
- `list.forEach(async (x) => await f(x))`: **does not wait!** `forEach` ignores promises.
- `for await (const x of stream)`: for things that arrive bit by bit.

```js
import { setTimeout as sleep } from "node:timers/promises";

async function* pages() {                         // an async generator
  for (const page of [["a", "b"], ["c"]]) { await sleep(1); yield* page; }
}
const all = [];
for await (const item of pages()) all.push(item);
console.log(all);

[3, 1].forEach(async (n) => { await sleep(n * 5); console.log("too late:", n); });
console.log("forEach is already finished");
await sleep(30);
```

```text
[ 'a', 'b', 'c' ]
forEach is already finished
too late: 1
too late: 3
```

## Races in one thread?

Between two `await`s, nobody disturbs you. But **over** an `await`, the world can change:

```js
import { setTimeout as sleep } from "node:timers/promises";

let balance = 100;
async function withdraw(amount) {
  if (balance < amount) return "refused";
  await sleep(1);                                  // meanwhile, somebody else has a turn
  balance -= amount;
  return "ok";
}
console.log(await Promise.all([withdraw(80), withdraw(80)]), balance);
```

```text
[ 'ok', 'ok' ] -60
```

The solution: check and change without an `await` in between, or let the database do it in one step.

## Practice

:::question Q1. When do you use Promise.all?
**Answer:** When several tasks do not depend on each other, and you need all results.
:::

:::question Q2. What is the difference between any and race?
**Answer:** `any` takes the first success and ignores errors. `race` takes the first one that finishes, also if it is an error.
:::

:::question Q3. What happens with a promise error that nobody catches?
**Answer:** Node.js ends the program with an error message.
:::

:::question Q4. Why does forEach with async not work as expected?
**Answer:** `forEach` ignores the returned promises and is finished immediately. Take `for … of` with `await` or `Promise.all` with `map`.
:::

:::question Q5. How do you set a time limit for fetch?
**Answer:** `fetch(url, { signal: AbortSignal.timeout(5000) })`.
:::

:::exercise Find three mistakes
```js norun
async function report(ids) {
  const rows = [];
  ids.forEach(async (id) => { rows.push(await load(id)); });
  try { return save(rows); } catch { return null; }
}
```

**Solution**

1. `forEach` does not wait: `rows` is empty. → `const rows = await Promise.all(ids.map(load))`, or `mapLimit` with many IDs. 2. `return save(rows)` without `await`: `catch` never catches anything. 3. `catch { return null; }` swallows the error without a word; at least log it.
:::

:::exercise Only one at a time
Write `once(fn)`: if several callers want the same thing at the same time, `fn` runs only once, and all get the same result.

**Solution**

```js
import { setTimeout as sleep } from "node:timers/promises";

function once(fn) {
  let running = null;
  return () => (running ??= fn().finally(() => { running = null; }));
}

let calls = 0;
const loadConfig = once(async () => { calls++; await sleep(5); return "config"; });
console.log(await Promise.all([loadConfig(), loadConfig(), loadConfig()]), "calls:", calls);
```

```text
[ 'config', 'config', 'config' ] calls: 1
```

This prevents the "stampede" on a cache that has just expired.
:::

:::remember
- `await` instead of callbacks; always `await` or `catch`.
- Independent things with `Promise.all`, many things with a limit.
- `AbortSignal` for stop and time limits.
- `forEach` does not wait; inside `try`, write `return await`.
- After an `await`, the world may have changed.
:::
