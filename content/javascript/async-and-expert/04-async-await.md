# async / await

:::goals
- Understand `async`/`await` as syntax over promises (and how generators inspired it)
- Know exactly what `await` does to the event loop
- Handle errors with `try/catch/finally` and know when `return await` matters
- Run work sequentially or in parallel on purpose, never by accident
- Avoid the `forEach` + `async` trap
- Use top-level `await`, async iterators, `for await...of`, async generators and `Array.fromAsync`
:::

## Promises That Read Like Normal Code

:::eli10 The pause button
An `async` function is a video with a pause button. When it reaches `await`, it presses pause
and steps aside so other things can happen. When the awaited thing is ready, it presses play
and continues from exactly where it stopped — all its local variables still there.
:::

```js
// With then-chains
function loadProfile(id) {
  return fetch(`/api/users/${id}`)
    .then((res) => res.json())
    .then((user) => fetch(`/api/teams/${user.teamId}`))
    .then((res) => res.json())
    .then((team) => ({ team }));
}

// With async/await — same behaviour
async function loadProfile(id) {
  const userRes = await fetch(`/api/users/${id}`);
  const user = await userRes.json();
  const teamRes = await fetch(`/api/teams/${user.teamId}`);
  const team = await teamRes.json();
  return { user, team };   // `user` is still in scope — no nesting needed
}
```

### The two rules of `async`

1. An `async` function **always returns a promise**.
   - `return value` → the promise fulfils with `value`.
   - `throw error` → the promise rejects with `error`.
   - `return somePromise` → the promise adopts it.
2. Inside it, `await x` pauses the function until `x` settles, then gives you the value (or
   throws the reason).

```js
async function getNumber() {
  return 7;
}
console.log(getNumber());               // → Promise { 7 }
getNumber().then((n) => console.log(n)); // → 7

async function fail() {
  throw new Error('nope');
}
fail().catch((e) => console.log(e.message)); // → nope   (no sync throw!)
```

:::warning An async function never throws synchronously
Even `throw` on the very first line becomes a rejected promise. Callers must `await` it or
attach `.catch`, otherwise it becomes an unhandled rejection.
:::

All function forms can be async:

```js
async function a() {}
const b = async () => {};
const c = async function () {};
class Api { async load() {} static async create() {} }
const obj = { async save() {} };
```

## What `await` Really Does

:::concept async/await = generators + promises
Before `async` existed (ES2017), libraries such as `co` used generators: `yield` a promise, and
a runner calls `.next(value)` when it resolves. `async/await` is that idea built into the
language:

```js
function run(genFn) {
  return new Promise((resolve, reject) => {
    const gen = genFn();
    function step(method, arg) {
      let result;
      try {
        result = gen[method](arg);          // resume the generator
      } catch (e) {
        return reject(e);
      }
      if (result.done) return resolve(result.value);
      Promise.resolve(result.value).then(
        (v) => step('next', v),             // resume with the value
        (e) => step('throw', e)             // resume by throwing inside
      );
    }
    step('next');
  });
}

run(function* () {
  const a = yield Promise.resolve(1);
  const b = yield new Promise((r) => setTimeout(() => r(2), 100));
  return a + b;
}).then(console.log); // → 3
```

Replace `function*` with `async function` and `yield` with `await`, and you have the real thing.
The engine keeps the function's frame (locals, position) alive on the heap while it is paused.
:::

Step by step, `await x`:

1. Converts `x` to a promise (`PromiseResolve(x)`): a native promise is used as is; anything
   else is wrapped.
2. Attaches continuation handlers to it.
3. **Returns control** to the caller — the function is suspended. The caller continues
   synchronously.
4. When the promise settles, the continuation is queued as a **microtask**, which resumes the
   function with the value, or throws the reason at the `await` line.

```js
async function demo() {
  console.log('2: before await');
  await null;                    // even awaiting a non-promise pauses
  console.log('4: after await');
}
console.log('1: start');
demo();
console.log('3: end');
```

```text
1: start
2: before await
3: end
4: after await
```

:::note Faster `await` since ES2019
Originally `await p` always took 3 microtask ticks. An ES2019 spec change ("await
optimization", shipped in V8 7.2 / Node 12) made awaiting a **native promise** take just 1 tick.
Awaiting a non-native thenable still costs extra ticks. Returning a promise from an `async`
function (not awaiting it) also costs two extra ticks, as you saw in the event loop puzzles.
:::

## Error Handling

### `try / catch / finally`

```js
async function loadUser(id) {
  try {
    const res = await fetch(`/api/users/${id}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (error) {
    console.error('Failed to load user', error);
    return null;                         // fallback value
  } finally {
    hideSpinner();                       // always runs
  }
}
```

A rejected `await` throws at that line, so normal `try/catch` works — async errors finally feel
like sync errors.

### `return` vs `return await` inside `try`

```js
async function withoutAwait() {
  try {
    return fetchThatRejects();           // promise returned, NOT awaited here
  } catch (e) {
    console.log('never runs');           // rejection happens after we left try
  }
}

async function withAwait() {
  try {
    return await fetchThatRejects();     // rejection thrown here, inside try
  } catch (e) {
    console.log('caught');               // → caught
    return 'fallback';
  }
}
```

:::tip When `return await` matters
Inside `try/catch` (or `try/finally`), write `return await`. Outside of `try`, `return promise`
and `return await promise` behave the same, and both are fine. `return await` also keeps the
function in async stack traces, which helps debugging.
:::

### Catching on the call site

Sometimes a `.catch` at the call is shorter:

```js
const user = await loadUser(id).catch(() => null);
```

### A "result tuple" helper (Go style)

```js
async function to(promise) {
  try {
    return [null, await promise];
  } catch (error) {
    return [error, undefined];
  }
}

const [err, user] = await to(fetchUser(1));
if (err) showToast(err.message);
```

## Sequential vs Parallel

:::eli10 One oven or three ovens?
You must bake three cakes. If you have three ovens, put them all in **at once** and wait for
the slowest one (parallel). If cake 2 needs icing from cake 1, you must bake them **one after
another** (sequential). Doing things one by one when they don't depend on each other just
wastes time.
:::

```js
const wait = (v, ms) => new Promise((r) => setTimeout(() => r(v), ms));

// Sequential: ~600 ms — each await blocks the next line
async function sequential() {
  const a = await wait('a', 200);
  const b = await wait('b', 200);
  const c = await wait('c', 200);
  return [a, b, c];
}

// Parallel: ~200 ms — start all, then wait for all
async function parallel() {
  const [a, b, c] = await Promise.all([
    wait('a', 200),
    wait('b', 200),
    wait('c', 200),
  ]);
  return [a, b, c];
}
```

The key insight: **creating** the promise starts the work; `await` only waits for it.

```js
// Also parallel: start first, await later
async function parallel2() {
  const pa = wait('a', 200);   // started
  const pb = wait('b', 200);   // started
  return [await pa, await pb]; // ~200 ms total
}
```

:::warning `parallel2` has an unhandled-rejection trap
If `pb` rejects while you are still awaiting `pa`, nobody is listening to `pb` yet, so the host
may report an unhandled rejection (Node can crash). `Promise.all` attaches handlers to all
promises immediately. Prefer `Promise.all` / `allSettled`.
:::

### `await` in a loop

```js
// Sequential on purpose: each request depends on the previous page's cursor
let cursor = null;
do {
  const page = await fetchPage(cursor);
  render(page.items);
  cursor = page.nextCursor;
} while (cursor);

// Accidentally sequential: the requests are independent!
for (const id of ids) {
  const item = await fetchItem(id);   // N round trips one by one
  items.push(item);
}

// Parallel version
const items = await Promise.all(ids.map((id) => fetchItem(id)));
```

:::tip Unlimited parallel is not always good
`Promise.all(10000 requests)` can overload the server and the browser (browsers allow only ~6
HTTP/1.1 connections per host). Use a **concurrency-limited pool** (built in the Real-World
Patterns chapter).
:::

## The `forEach` + `async` Trap

```js
const ids = [1, 2, 3];

async function processAll() {
  ids.forEach(async (id) => {
    await wait(id, 100);
    console.log('done', id);
  });
  console.log('all finished?');
}
await processAll();
console.log('after processAll');
```

```text
all finished?
after processAll
done 1
done 2
done 3
```

`forEach` ignores the return value of its callback, so the three promises are thrown away.
`processAll` doesn't wait, and their errors become unhandled rejections. The same applies to
`filter`, `some`, `reduce` with async callbacks.

Fixes:

```js
// Sequential
for (const id of ids) {
  await wait(id, 100);
  console.log('done', id);
}

// Parallel
await Promise.all(ids.map(async (id) => {
  await wait(id, 100);
  console.log('done', id);
}));
```

:::warning `filter` with an async predicate
`items.filter(async (x) => await isValid(x))` keeps **every** item, because a promise is always
truthy. Compute the booleans first:

```js
const flags = await Promise.all(items.map((x) => isValid(x)));
const valid = items.filter((_, i) => flags[i]);
```
:::

## Top-Level `await` (ES2022)

In **ES modules** you can use `await` outside any function:

```js
// config.js (a module)
const res = await fetch('/config.json');
export const config = await res.json();

// main.js
import { config } from './config.js'; // waits until config.js finished
console.log(config.apiUrl);
```

:::concept How top-level await affects loading
A module using top-level `await` becomes asynchronous. Modules that import it wait until it
finishes; sibling modules that don't depend on it keep loading. Use it for setup (loading
config, dynamic imports, WASM init), but avoid slow awaits in widely imported modules — they
delay everything downstream. It does not work in classic scripts or CommonJS.
:::

```js
// Conditional dynamic import with top-level await
const { format } = navigator.language.startsWith('en')
  ? await import('./format-en.js')
  : await import('./format-intl.js');
```

## Async Iteration

:::eli10 A conveyor belt that sometimes pauses
A normal array is a full box of toys — you can grab them all at once. An **async iterable** is a
conveyor belt: each toy arrives when it's ready. `for await` stands at the belt and takes them
one by one as they arrive.
:::

An **async iterator** has a `next()` method that returns a **promise** of `{ value, done }`.
An **async iterable** has a `[Symbol.asyncIterator]()` method that returns one. (Volume 2
covered sync iterators and generators — this is their async twin.)

```js
const countdown = {
  from: 3,
  [Symbol.asyncIterator]() {
    let n = this.from;
    return {
      async next() {
        await new Promise((r) => setTimeout(r, 300));
        return n > 0 ? { value: n--, done: false } : { value: undefined, done: true };
      },
    };
  },
};

for await (const n of countdown) {
  console.log(n);   // → 3, 2, 1  (300 ms apart)
}
```

`for await...of` also works on **sync iterables of promises**, awaiting each element in turn:

```js
const promises = [wait('x', 300), wait('y', 100)];
for await (const v of promises) console.log(v); // → x, y
```

:::warning `for await` over an array of promises
All promises in the array are already running. If a later promise rejects while you are still
waiting on an earlier one, that rejection is unhandled until the loop reaches it. Prefer
`Promise.all` for arrays of already-started promises.
:::

### Async generators

`async function*` combines both: you can `await` inside and `yield` values out. Perfect for
**paginated APIs**:

```js
async function* fetchAllPages(url) {
  let next = url;
  while (next) {
    const res = await fetch(next);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const page = await res.json();
    yield* page.items;          // yield each item of this page
    next = page.nextUrl;        // null on the last page
  }
}

for await (const repo of fetchAllPages('/api/repos?page=1')) {
  console.log(repo.name);
  if (repo.name === 'target') break; // stops fetching further pages!
}
```

:::concept Breaking out of `for await` cleans up
When you `break`, `return` or `throw` out of a `for await` loop, it calls the iterator's
`return()` method. For an async generator that resumes the generator as if `return` happened at
the current `yield`, running any `finally` blocks — great for closing connections:

```js
async function* readLines(stream) {
  const reader = stream.getReader();
  try {
    // ...yield lines...
  } finally {
    reader.releaseLock(); // runs even if the consumer breaks early
  }
}
```
:::

A streaming example: read a `fetch` body chunk by chunk.

```js
const res = await fetch('/big-log.txt');
const decoder = new TextDecoder();
// ReadableStream is async-iterable in Node 18+, Firefox 110+, Chrome 124+
// (Safari support lags: feature-detect Symbol.asyncIterator first)
for await (const chunk of res.body) {
  console.log(decoder.decode(chunk, { stream: true }).length, 'chars');
}
```

### `Array.fromAsync` (ES2024)

Collects an async iterable (or iterable of promises) into an array:

```js
async function* gen() {
  yield 1;
  yield 2;
  yield 3;
}
const arr = await Array.fromAsync(gen());
console.log(arr); // → [1, 2, 3]

const doubled = await Array.fromAsync(gen(), (x) => x * 2); // → [2, 4, 6]
```

:::note `Array.fromAsync` vs `Promise.all`
`Array.fromAsync` awaits elements **one at a time** (sequentially) — it's the async version of
`Array.from`. `Promise.all` waits for all concurrently. For an array of already-started promises
the total time is similar, but `Array.fromAsync` won't attach rejection handlers early.
:::

## Common Mistakes

| Mistake                                         | Fix                                            |
|-------------------------------------------------|------------------------------------------------|
| Forgetting `await` → working with a Promise     | `await` it; TypeScript/ESLint flag this        |
| `await` in a loop for independent work          | `Promise.all(items.map(...))`                  |
| `forEach(async ...)`                            | `for...of` or `Promise.all(map)`               |
| Fire-and-forget without `.catch`                | `void task().catch(report)`                    |
| `return promise` inside `try` expecting catch   | `return await promise`                         |
| Async function as an event handler, no catch    | wrap body in `try/catch`                       |
| `async` on a function with no `await`           | remove it, or keep for a consistent API        |
| Starting work in a constructor                  | use a static `async create()` factory          |

```js
// Async factory instead of an async constructor
class Db {
  #conn;
  constructor(conn) { this.#conn = conn; }
  static async connect(url) {
    const conn = await openConnection(url);
    return new Db(conn);
  }
}
const db = await Db.connect('postgres://...');
```

:::tip Lint rules that catch async bugs
With TypeScript-ESLint enable `no-floating-promises`, `no-misused-promises` and
`await-thenable`. They catch forgotten awaits, async callbacks passed where a sync one is
expected (`forEach`, `onClick` returning a promise to a void prop), and awaiting non-promises.
:::

## Practice

:::question Q1. What does an `async` function return if it has no `return` statement?
**Answer:** A promise that fulfils with `undefined` once the function body finishes (including
all its awaits).
:::

:::question Q2. What does this print?
```js
async function f() {
  console.log('a');
  await undefined;
  console.log('b');
}
f().then(() => console.log('c'));
console.log('d');
```
**Answer:** `a d b c`. `f` runs synchronously until `await`, then `d` prints. The continuation
prints `b`, the function's promise fulfils, and its `then` prints `c`.
:::

:::question Q3. Why doesn't `try/catch` catch the error here?
```js
async function load() {
  try { return fetchJson('/bad'); } catch { return null; }
}
```
**Answer:** `fetchJson` returns a promise that is returned without awaiting it. The function
leaves the `try` block immediately; the rejection happens later and propagates to the caller.
Use `return await fetchJson('/bad')`.
:::

:::question Q4. How long does this take?
```js
const a = await wait(1, 1000);
const b = await wait(2, 1000);
```
**Answer:** About 2 seconds, because the second timer only starts after the first `await`
finishes. Starting both before awaiting (or `Promise.all`) takes about 1 second.
:::

:::question Q5. Why doesn't `items.forEach(async ...)` wait?
**Answer:** `forEach` calls the callback and discards its return value (a promise). It has no
idea it should wait. Use `for...of` with `await` (sequential) or `Promise.all(items.map(...))`
(parallel).
:::

:::question Q6. Where can you use top-level `await`?
**Answer:** Only in ES modules (`<script type="module">`, `.mjs`, `"type": "module"`, bundler
modules). Not in classic scripts or CommonJS. It makes importers wait for the module to finish
evaluating.
:::

:::question Q7. What is the difference between `Symbol.iterator` and `Symbol.asyncIterator`?
**Answer:** `Symbol.iterator` returns an iterator whose `next()` returns `{ value, done }`
directly. `Symbol.asyncIterator` returns one whose `next()` returns a **promise** of
`{ value, done }`. `for...of` uses the first, `for await...of` prefers the second and falls back
to the first.
:::

:::exercise Async `mapLimit`-free batches
Write `inBatches(items, size, fn)` that processes items in batches of `size` in parallel, waiting
for each batch before starting the next. Return all results in order.

**Solution**

```js
async function inBatches(items, size, fn) {
  const results = [];
  for (let i = 0; i < items.length; i += size) {
    const batch = items.slice(i, i + size);
    const batchResults = await Promise.all(batch.map(fn));
    results.push(...batchResults);
  }
  return results;
}

const out = await inBatches([1, 2, 3, 4, 5], 2, async (n) => n * 10);
console.log(out); // → [10, 20, 30, 40, 50]
```

Simple and predictable, but a slow item holds up its whole batch. A promise pool (later
chapter) keeps `size` jobs running at all times instead.
:::

:::exercise Paginated async generator
Write `async function* paginate(fetchPage)` where `fetchPage(cursor)` returns
`{ items, next }`. Yield every item; stop when `next` is `null`. Then collect the first 5 items.

**Solution**

```js
async function* paginate(fetchPage) {
  let cursor = undefined;
  do {
    const { items, next } = await fetchPage(cursor);
    yield* items;
    cursor = next;
  } while (cursor != null);
}

// Fake API: 3 items per page, 3 pages
const fakeFetch = async (cursor = 0) => ({
  items: [cursor * 3 + 1, cursor * 3 + 2, cursor * 3 + 3],
  next: cursor < 2 ? cursor + 1 : null,
});

const firstFive = [];
for await (const item of paginate(fakeFetch)) {
  firstFive.push(item);
  if (firstFive.length === 5) break;   // page 3 is never requested
}
console.log(firstFive); // → [1, 2, 3, 4, 5]
```

The generator is lazy: pages are fetched only when the consumer asks for more items.
:::

:::exercise Retry with async/await
Write `retry(fn, times)` that calls async `fn` and retries up to `times` extra attempts if it
throws. Rethrow the last error.

**Solution**

```js
async function retry(fn, times) {
  let lastError;
  for (let attempt = 0; attempt <= times; attempt++) {
    try {
      return await fn(attempt);   // `return await` so the catch works
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}

let calls = 0;
const flaky = async () => {
  calls++;
  if (calls < 3) throw new Error('flaky');
  return 'ok';
};
console.log(await retry(flaky, 5), calls); // → ok 3
```

The Real-World Patterns chapter adds exponential backoff and jitter.
:::

:::remember
- `async` functions **always return a promise**; `throw` inside becomes a rejection.
- `await` pauses only the current function and resumes it in a **microtask**.
- async/await is built on the same idea as **generators + a promise runner**.
- Use `try/catch/finally`; inside `try`, write **`return await`**.
- Creating a promise starts the work. Start independent work first, then `await` — or use
  `Promise.all`.
- Never pass async callbacks to `forEach`/`filter`; use `for...of` or `Promise.all(map)`.
- Top-level `await` works only in **ES modules** and delays importers.
- `for await...of`, async generators and `Array.fromAsync` handle streams and pagination
  lazily; `break` triggers cleanup via `return()`.
:::
