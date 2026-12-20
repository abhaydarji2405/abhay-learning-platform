# Promises from Zero to Expert

:::goals
- Explain a promise with an everyday analogy and with the precise spec model
- Know the three states and why a promise settles only once
- Master `then`, `catch` and `finally`: what they return and how values flow through a chain
- Understand promise adoption, thenables and error propagation
- Choose correctly between `Promise.all`, `allSettled`, `race` and `any`
- Use the newest helpers: `Promise.withResolvers` (ES2024) and `Promise.try` (ES2025)
- Spot and fix the common promise anti-patterns
:::

## What Is a Promise?

:::eli10 The restaurant buzzer
You order a burger at the counter. The burger isn't ready yet, so the cashier gives you a
**buzzer**. The buzzer is a promise: "you will get either a burger or an apology later".

- While you wait, the buzzer is **pending**. You can sit down and chat (do other work).
- When it buzzes green, your burger is ready: **fulfilled**, with a value (the burger).
- When it buzzes red, the kitchen ran out: **rejected**, with a reason ("no buns left").

Once it has buzzed, it never changes its mind. A green buzzer can't turn red later.
:::

A **promise** is an object that represents the eventual result of an asynchronous operation.
Instead of passing a callback *into* a function, the function returns a promise *to you*, and
you attach handlers to it.

```js
const buzzer = fetch('/api/burger');   // returns a Promise immediately

buzzer
  .then((response) => response.json())
  .then((burger) => console.log('Yum', burger))
  .catch((error) => console.log('Sorry:', error.message));
```

### The three states

```mermaid
flowchart LR
  P["pending"] -->|"resolve value"| F["fulfilled"]
  P -->|"reject reason"| R["rejected"]
  F --> S["settled, never changes again"]
  R --> S
```

| State       | Meaning                          | Has          |
|-------------|----------------------------------|--------------|
| `pending`   | Not finished yet                 | nothing yet  |
| `fulfilled` | Finished successfully            | a **value**  |
| `rejected`  | Failed                           | a **reason** |

"**Settled**" means fulfilled *or* rejected. "**Resolved**" is subtler: a promise is resolved
once its fate is locked in — either settled, or locked to follow another promise. A resolved
promise can still be pending (more on this under adoption).

:::concept Settled once — guaranteed
A promise holds internal slots: `[[PromiseState]]`, `[[PromiseResult]]` and lists of reactions.
The `resolve` and `reject` functions share an "already resolved" flag. The first call wins;
every later call is silently ignored.

```js
const p = new Promise((resolve, reject) => {
  resolve('ok');
  reject(new Error('fail'));  // ignored
  resolve('again');           // ignored
  console.log('after');       // still runs! resolve() does not return/stop
});
p.then((v) => console.log('then', v));
console.log('sync');
// → after, sync, then ok
```
:::

## Creating Promises

### The constructor and the executor

```js
const p = new Promise((resolve, reject) => {
  // this "executor" function runs IMMEDIATELY and synchronously
  setTimeout(() => {
    const ok = Math.random() > 0.5;
    if (ok) resolve('heads');
    else reject(new Error('tails'));
  }, 500);
});
```

Key facts:

- The **executor runs synchronously**, right inside `new Promise(...)`.
- If the executor **throws**, the promise is rejected with that error (no `try` needed).
- `resolve(x)` and `reject(e)` are just functions. You can pass them around.

```js
console.log('1');
const p = new Promise((resolve) => {
  console.log('2 (executor is sync)');
  resolve();
});
console.log('3');
// → 1, 2 (executor is sync), 3

const bad = new Promise(() => { throw new Error('oops'); });
bad.catch((e) => console.log(e.message)); // → oops
```

:::warning Throwing later is not caught
Only a throw *during* the executor turns into a rejection. A throw inside a `setTimeout` inside
the executor is a normal uncaught error — the promise stays pending forever:

```js
new Promise(() => {
  setTimeout(() => { throw new Error('lost'); }, 0); // uncaught, promise never settles
});
```
Call `reject(err)` inside async callbacks instead.
:::

### Shortcuts: `Promise.resolve` and `Promise.reject`

```js
Promise.resolve(42).then(console.log);                 // → 42
Promise.reject(new Error('no')).catch((e) => console.log(e.message)); // → no

const p = Promise.resolve(1);
console.log(Promise.resolve(p) === p); // → true (a native promise is returned as is)

// Thenables get adopted
const thenable = { then(onFulfilled) { onFulfilled('from thenable'); } };
Promise.resolve(thenable).then(console.log);           // → from thenable
```

:::tip Always reject with an `Error`
`reject('bad')` works, but strings have no stack trace. Reject with `new Error(...)` (or a
subclass) so debugging tools show where the failure happened. ES2022's `cause` lets you wrap:
`reject(new Error('Load failed', { cause: err }))`.
:::

## Consuming Promises: `then`, `catch`, `finally`

:::eli10 A relay race
Each `.then` is a runner in a relay. It waits for the baton (the value) from the runner before,
does its bit, and passes a new baton to the next runner. If someone trips (an error), the baton
skips all the runners until it reaches the medic (`.catch`).
:::

### `then(onFulfilled, onRejected)`

`then` **always returns a new promise**. What that new promise becomes depends on what your
handler does:

| Your handler...                     | The promise returned by `then`...            |
|-------------------------------------|----------------------------------------------|
| returns a value `v`                 | fulfils with `v`                             |
| returns nothing                     | fulfils with `undefined`                     |
| throws `e`                          | rejects with `e`                             |
| returns a promise / thenable        | **adopts** it: follows its eventual state    |
| is missing (not a function)         | passes the value/reason through unchanged    |

```js
Promise.resolve(1)
  .then((x) => x + 1)                 // returns 2
  .then((x) => { console.log(x); })   // → 2, returns undefined
  .then((x) => console.log(x))        // → undefined
  .then(() => { throw new Error('boom'); })
  .then(() => console.log('skipped'))
  .catch((e) => console.log('caught', e.message)); // → caught boom
```

:::warning `then(nonFunction)` is ignored
`promise.then(2)` or `promise.then(console.log('x'))` passes a **non-function**, which is
treated as "no handler". The value flows through. The second example even calls `console.log`
immediately, while building the chain — a frequent bug.
:::

### `catch(onRejected)`

`catch(fn)` is exactly `then(undefined, fn)`. After a `catch` handles an error, the chain is
**back on the happy path**:

```js
Promise.reject(new Error('z'))
  .catch((e) => e.message)       // recover: return a value
  .then((m) => console.log(m + '!')); // → z!
```

To keep the chain rejected after logging, **rethrow**:

```js
fetchUser()
  .catch((err) => {
    console.error('logging', err);
    throw err;                    // keep it rejected for callers
  });
```

### `then(a, b)` vs `then(a).catch(b)`

```js
promise.then(onSuccess, onError);      // onError does NOT catch onSuccess's errors
promise.then(onSuccess).catch(onError); // onError catches both
```

Prefer `.then().catch()` unless you specifically want to handle only the original rejection.

### `finally(fn)`

`finally` runs for both outcomes, gets **no argument**, and is **transparent**: it passes the
original value or reason through — unless it throws (or returns a rejected promise).

```js
const r = await Promise.resolve(1).finally(() => 2);
console.log(r); // → 1   (return value of finally is ignored)

await Promise.reject(new Error('orig')).finally(() => {}); // still rejects with 'orig'

await Promise.resolve(1).finally(() => { throw new Error('f'); }); // now rejects with 'f'
```

```js
showSpinner();
loadData()
  .then(render)
  .catch(showError)
  .finally(hideSpinner);  // always hide, success or failure
```

:::concept `finally` waits for a returned promise
If `finally`'s callback returns a promise, the chain waits for it before passing the original
value on. If that promise rejects, its reason replaces the original outcome. This is handy for
async cleanup (`finally(() => db.close())`).
:::

## Chaining and Adoption

Chaining turns callback hell into a flat list:

```js
getUser(1)
  .then((user) => getOrders(user.id))          // returns a promise → adopted
  .then((orders) => getOrderDetails(orders[0].id))
  .then((details) => getShipping(details.shippingId))
  .then((shipping) => console.log('Arrives', shipping.date))
  .catch(handleError);                          // one place for all errors
```

When a handler returns a promise, the outer promise **adopts** it: it waits and takes on the
same final state. This is what flattens the chain — you never get a "promise of a promise".

```js
const inner = new Promise((r) => setTimeout(() => r('inner done'), 100));
const outer = Promise.resolve().then(() => inner);
outer.then(console.log); // → inner done   (after 100 ms)
```

:::concept Thenables and the resolution procedure
Promises/A+ and the ECMAScript spec define how `resolve(x)` works:

1. If `x` is the promise itself → reject with `TypeError` (a promise can't wait for itself).
2. If `x` is an object or function, read `x.then` once. If reading throws, reject.
3. If `then` is a function → `x` is a **thenable**: call `then` with fresh resolve/reject
   functions, in a **new microtask** (`PromiseResolveThenableJob`).
4. Otherwise fulfil with `x`.

Any object with a `then` method is treated like a promise. This is why different promise
libraries (Bluebird, jQuery Deferreds, native) interoperate. It is also why you must never
resolve with an object that accidentally has a `then` method.

```js
const v = await Promise.resolve(1).then((x) => ({ then(res) { res(x + 1); } }));
console.log(v); // → 2
```
:::

### Error propagation

A rejection travels down the chain, skipping every `onFulfilled` handler, until it meets an
`onRejected` handler.

```js
step1()
  .then(step2)     // skipped if step1 rejects
  .then(step3)     // skipped
  .catch(handle)   // handles any failure from step1, step2 or step3
  .then(step4);    // runs after handle() recovers
```

Throwing inside any handler is the same as returning a rejected promise. Both are caught by the
next `catch`.

## Unhandled Rejections

:::eli10 A red buzzer nobody looks at
If your buzzer flashes red and nobody is holding it, the restaurant manager announces it to the
whole room. That's an unhandled rejection: a failure that no code was listening for.
:::

```js
Promise.reject(new Error('nobody listens'));
// Browser console: "Uncaught (in promise) Error: nobody listens"
// Node.js (v15+): the process CRASHES by default (--unhandled-rejections=throw)
```

Hosts check for unhandled rejections after the microtask queue drains. You can listen globally:

```js
// Browser
window.addEventListener('unhandledrejection', (event) => {
  reportToMonitoring(event.reason);
  event.preventDefault(); // suppress default console error (optional)
});

// Node.js
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled:', reason);
});
```

:::warning Attach handlers in the same tick
If you create a rejecting promise and attach `.catch` later (say in a `setTimeout`), the host
reports it as unhandled first (and Node may crash). In the browser a `rejectionhandled` event
fires later. Rule: attach the handler synchronously, or keep the promise in a structure like
`Promise.allSettled`.
:::

## The Combinators: `all`, `allSettled`, `race`, `any`

:::eli10 Four ways to wait for friends
- **all**: "We leave when *everyone* is ready. If anyone gets sick, the trip is cancelled."
- **allSettled**: "We wait until everyone has answered, yes or no, then look at the list."
- **race**: "Whoever answers *first* — yes or no — decides."
- **any**: "We go with the *first friend who says yes*. Only if everyone says no do we stay home."
:::

```js
const fast = new Promise((r) => setTimeout(() => r('fast'), 100));
const slow = new Promise((r) => setTimeout(() => r('slow'), 300));
const fail = new Promise((_, j) => setTimeout(() => j(new Error('fail')), 200));
```

### `Promise.all`

```js
const [user, posts] = await Promise.all([fetchUser(), fetchPosts()]);

await Promise.all([fast, slow]);        // → ['fast', 'slow']  (input order)
await Promise.all([fast, fail, slow]);  // rejects with Error('fail') at 200 ms
await Promise.all([]);                  // → []  (fulfils immediately)
await Promise.all([1, 'x']);            // → [1, 'x']  (non-promises are wrapped)
```

### `Promise.allSettled` (ES2020)

```js
const results = await Promise.allSettled([fast, fail]);
// [
//   { status: 'fulfilled', value: 'fast' },
//   { status: 'rejected',  reason: Error('fail') }
// ]
const ok = results.filter((r) => r.status === 'fulfilled').map((r) => r.value);
```

### `Promise.race`

```js
await Promise.race([fast, slow]);   // → 'fast'
await Promise.race([fail, slow]);   // rejects at 200 ms ('fail' settles first)
Promise.race([]);                   // stays pending FOREVER
```

### `Promise.any` (ES2021) and `AggregateError`

```js
await Promise.any([fail, slow]);    // → 'slow'  (rejections ignored)

try {
  await Promise.any([
    Promise.reject(new Error('a')),
    Promise.reject(new Error('b')),
  ]);
} catch (e) {
  console.log(e instanceof AggregateError);    // → true
  console.log(e.message);                      // → All promises were rejected
  console.log(e.errors.map((x) => x.message)); // → ['a', 'b']
}

await Promise.any([]);  // rejects immediately with AggregateError
```

### Comparison table

| Method        | Fulfils when             | Rejects when               | Empty input       |
|---------------|--------------------------|----------------------------|-------------------|
| `all`         | all fulfil → array       | first rejection            | fulfils `[]`      |
| `allSettled`  | all settle → result objs | never                      | fulfils `[]`      |
| `race`        | first settles fulfilled  | first settles rejected     | pending forever   |
| `any`         | first fulfilment         | all reject → AggregateError| rejects           |

:::warning None of them cancel the losers
When `Promise.all` rejects early or `race` picks a winner, the other operations **keep running**.
Promises have no built-in cancellation. To actually stop work (like network requests), pass an
`AbortSignal` (see Real-World Async Patterns).
:::

:::tip Which one in real life?
- Page needs all data to render → `all`.
- Dashboard widgets that can fail independently → `allSettled`.
- Timeout for a request → `race` (or better, `AbortSignal.timeout`).
- Fastest of several mirrors/CDNs → `any`.
:::

## Modern Helpers

### `Promise.withResolvers()` (ES2024)

:::eli10 Taking the buttons out of the box
Usually the "yes" and "no" buttons (`resolve`, `reject`) are locked inside the executor box.
`withResolvers` hands you the promise **and** both buttons, so you can press them from anywhere.
:::

```js
const { promise, resolve, reject } = Promise.withResolvers();

button.addEventListener('click', () => resolve('clicked'), { once: true });
setTimeout(() => reject(new Error('too slow')), 5000);

console.log(await promise);
```

Before ES2024 everyone wrote this "deferred" by hand:

```js
let resolve, reject;
const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
```

Supported in all modern browsers since 2024 and Node.js 22.

### `Promise.try()` (ES2025)

`Promise.try(fn, ...args)` calls `fn` **synchronously** and always gives you a promise —
whether `fn` returns a value, returns a promise, or **throws synchronously**.

```js
function parseConfig(text) {
  return JSON.parse(text);             // may throw synchronously
}

Promise.try(parseConfig, '{bad json')
  .then((cfg) => console.log(cfg))
  .catch((e) => console.log('caught:', e.name)); // → caught: SyntaxError
```

Without it, a synchronous throw would escape your `.catch`:

```js
Promise.resolve().then(() => parseConfig(text));  // works, but runs fn a tick later
new Promise((r) => r(parseConfig(text)));         // works, but clunky
```

:::note Support
`Promise.try` is in Chrome 128+, Firefox 134+, Safari 18.2+ and Node.js 23+. On older runtimes
use `new Promise((resolve) => resolve(fn(...args)))`.
:::

## Anti-Patterns

### 1. The explicit construction anti-pattern

Wrapping something that is **already** a promise in `new Promise`:

```js
// BAD
function getUserName(id) {
  return new Promise((resolve, reject) => {
    fetch(`/api/users/${id}`)
      .then((res) => res.json())
      .then((user) => resolve(user.name))
      .catch(reject);              // easy to forget → promise hangs forever
  });
}

// GOOD
function getUserName(id) {
  return fetch(`/api/users/${id}`)
    .then((res) => res.json())
    .then((user) => user.name);
}
```

Use `new Promise` **only** to wrap non-promise APIs (callbacks, events, timers).

### 2. Nesting instead of chaining

```js
// BAD: callback hell with promises
getUser(1).then((user) => {
  getOrders(user.id).then((orders) => {
    getDetails(orders[0]).then((details) => { /* ... */ });
  });
});

// GOOD
getUser(1)
  .then((user) => getOrders(user.id))
  .then((orders) => getDetails(orders[0]))
  .then((details) => { /* ... */ });
```

Nesting is fine only when an inner step needs a variable from an outer scope — and `async/await`
solves that more cleanly.

### 3. Forgetting to `return`

```js
// BAD
getUser(1)
  .then((user) => { getOrders(user.id); })  // no return → next gets undefined
  .then((orders) => console.log(orders));    // → undefined; getOrders errors are lost

// GOOD
getUser(1)
  .then((user) => getOrders(user.id))
  .then((orders) => console.log(orders));
```

A missing `return` creates a **floating promise**: nobody waits for it and nobody catches its
errors.

### 4. Creating promises in a loop sequentially by accident (or in parallel by accident)

```js
// All start at once (parallel) — the promises are created immediately:
const promises = ids.map((id) => fetchItem(id));
const items = await Promise.all(promises);
```

Creating the promise starts the work. If you want sequence, don't create them up front (see the
async/await chapter).

### 5. `catch` that hides errors

```js
// BAD: swallows everything, caller thinks it worked
save().catch(() => {});
```

If you catch, either handle properly (show a message, retry, fall back) or rethrow.

## Practice

:::question Q1. What is the difference between "resolved" and "fulfilled"?
**Answer:** Fulfilled is a final state with a value. Resolved means the promise's fate is
locked: it is settled, or it has been resolved with another promise/thenable and will follow
it. A promise resolved with a pending promise is resolved but still pending.
:::

:::question Q2. What does this print?
```js
const p = new Promise((res) => { console.log('A'); res('B'); console.log('C'); });
p.then(console.log);
console.log('D');
```
**Answer:** `A C D B`. The executor runs synchronously and `res()` doesn't stop it. The `then`
handler runs as a microtask after the synchronous code.
:::

:::question Q3. What does this print?
```js
Promise.resolve(1)
  .then(2)
  .then(Promise.resolve(3))
  .then(console.log);
```
**Answer:** `1`. Neither `2` nor `Promise.resolve(3)` is a function, so both `then` calls act
as pass-throughs. The original value `1` reaches `console.log`.
:::

:::question Q4. What does this print?
```js
Promise.reject(new Error('x'))
  .then(() => console.log('a'))
  .catch((e) => { console.log('b', e.message); return 'c'; })
  .then((v) => console.log(v))
  .finally(() => console.log('d'))
  .then((v) => console.log('e', v));
```
**Answer:** `b x`, `c`, `d`, `e undefined`. The rejection skips `a`. `catch` recovers with
`'c'`. The next `then` logs `c` and returns `undefined`. `finally` is transparent, so the last
`then` receives `undefined`.
:::

:::question Q5. Does `Promise.all` cancel the other promises when one rejects?
**Answer:** No. It rejects its own result promise immediately, but the other operations keep
running and their results are ignored. Use `AbortController` to cancel the underlying work.
:::

:::question Q6. When would you use `allSettled` over `all`?
**Answer:** When each operation can fail independently and you still want the successful
results — e.g. loading five dashboard widgets, sending a batch of notifications, or uploading
several files and reporting which failed.
:::

:::question Q7. Why is `Promise.race([])` dangerous?
**Answer:** With no inputs, nothing can ever settle it, so the returned promise stays pending
forever. Any `await` on it hangs.
:::

:::question Q8. What does `finally` receive and return?
**Answer:** It receives no arguments. It passes through the original value or reason, ignoring
its own return value — unless the callback throws or returns a rejected promise, which then
replaces the outcome. If it returns a promise, the chain waits for it.
:::

:::exercise Write `timeout(promise, ms)`
Return a promise that settles like `promise`, but rejects with `Error('Timed out')` if it takes
longer than `ms`. Clear the timer when done.

**Solution**

```js
function timeout(promise, ms) {
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out')), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer));
}

const slow = new Promise((r) => setTimeout(() => r('done'), 500));
timeout(slow, 100).catch((e) => console.log(e.message)); // → Timed out
timeout(slow, 1000).then(console.log);                   // → done
```

`finally` clears the timer so it doesn't keep a Node process alive. The slow promise is not
cancelled — only ignored.
:::

:::exercise Run promises sequentially with `reduce`
Given an array of functions that return promises, run them one after another and collect the
results — using only `.then` (no `async`).

**Solution**

```js
function runSequential(tasks) {
  return tasks.reduce(
    (chain, task) =>
      chain.then((results) => task().then((value) => [...results, value])),
    Promise.resolve([])
  );
}

const delay = (v, ms) => () => new Promise((r) => setTimeout(() => r(v), ms));
runSequential([delay('a', 300), delay('b', 100), delay('c', 200)])
  .then(console.log); // → ['a', 'b', 'c']   (takes ~600 ms)
```

Each step waits on the chain built so far. Because we pass *functions*, no work starts until
the previous step finishes.
:::

:::exercise Wait for an event with a deadline using `withResolvers`
Write `waitForMessage(worker, type, ms)` that resolves with the first `message` event whose
`data.type === type`, or rejects after `ms`. Remove the listener either way.

**Solution**

```js
function waitForMessage(worker, type, ms) {
  const { promise, resolve, reject } = Promise.withResolvers();

  function onMessage(event) {
    if (event.data?.type === type) resolve(event.data);
  }
  worker.addEventListener('message', onMessage);
  const timer = setTimeout(() => reject(new Error(`No ${type} in ${ms}ms`)), ms);

  return promise.finally(() => {
    clearTimeout(timer);
    worker.removeEventListener('message', onMessage);
  });
}
```

`withResolvers` lets the event listener and the timer both reach `resolve`/`reject` without
nesting everything inside an executor. `finally` guarantees cleanup.
:::

:::remember
- A promise is a placeholder for a future value: **pending → fulfilled or rejected**, once.
- The **executor runs synchronously**; a throw inside it rejects the promise.
- `then` always returns a **new** promise: return value → fulfil, throw → reject, promise →
  **adopt**.
- `catch(fn)` = `then(undefined, fn)` and **recovers** the chain unless you rethrow.
- `finally` is transparent: no argument, original outcome passes through.
- `all` (all or nothing), `allSettled` (everything, never rejects), `race` (first to settle),
  `any` (first success, else `AggregateError`).
- Combinators don't cancel the losers — use `AbortSignal`.
- `Promise.withResolvers` (ES2024) exposes resolve/reject; `Promise.try` (ES2025) safely wraps
  sync-or-async functions.
- Avoid: wrapping promises in `new Promise`, nesting, forgetting `return`, silent `catch`.
:::
