# The Event Loop

:::goals
- Picture the call stack, the host APIs, the task queue and the microtask queue working together
- Know the exact order the browser follows on every turn of the loop
- Place rendering, `requestAnimationFrame`, `queueMicrotask` and `MutationObserver` on the timeline
- Understand the Node.js event loop phases, `process.nextTick` and `setImmediate`
- Recognise how code can starve the loop and freeze a page
- Predict the output of tricky async snippets with confidence (16 worked puzzles)
:::

## The Big Picture

:::eli10 The theme-park ride
Think of a theme-park ride with one seat (the **call stack**). Only one person rides at a time.
People waiting stand in two lines:

- the **VIP line** (microtasks — promise callbacks), and
- the **normal line** (tasks — timers, clicks, network events).

The rule: after each rider gets off, the operator lets **everyone** in the VIP line ride, even
VIPs who join while others are riding. Only when the VIP line is completely empty does **one**
person from the normal line get on. Every so often, the operator stops to repaint the ride
(rendering).
:::

The **event loop** is the host's scheduler. It decides which piece of JavaScript runs next.
It is not part of the JavaScript language spec (ECMAScript); it is defined by the **HTML
Standard** for browsers and by **libuv** for Node.js. ECMAScript only defines "jobs"
(promise reactions), which hosts plug into their microtask queue.

The pieces:

| Piece              | What it is                                                         |
|--------------------|--------------------------------------------------------------------|
| Call stack         | The functions currently running, last-in first-out                 |
| Heap               | Where objects live in memory                                       |
| Host / Web APIs    | Timers, fetch, DOM events, I/O — run outside your JS thread        |
| Task queue(s)      | Callbacks ready to run: timers, events, messages, I/O              |
| Microtask queue    | Promise reactions, `queueMicrotask`, `MutationObserver` callbacks  |
| Rendering steps    | Style, layout, paint — the browser updating the screen             |

```text
   ┌───────────────────────┐        ┌──────────────────────────────┐
   │      CALL STACK       │        │   HOST (Web APIs / libuv)    │
   │                       │ calls  │  timers  fetch  DOM events   │
   │   handleClick()       │──────▶ │  (run on other threads)      │
   │   main script         │        └──────────────┬───────────────┘
   └───────────▲───────────┘                       │ when done,
               │                                   │ queue callback
               │ event loop picks next             ▼
   ┌───────────┴───────────────────────────────────────────────────┐
   │ MICROTASK QUEUE  [ then-cb ][ queueMicrotask-cb ]  ← drained  │
   │                                                    fully      │
   │ TASK QUEUE       [ timeout-cb ][ click-cb ][ msg ] ← one per  │
   │                                                    turn       │
   └───────────────────────────────────────────────────────────────┘
```

## Walking Through a Simple Example

```js
console.log('start');

setTimeout(() => console.log('timeout'), 0);

Promise.resolve().then(() => console.log('promise'));

console.log('end');
```

```text
start
end
promise
timeout
```

Step by step:

1. The whole script is itself a **task**. It goes on the stack.
2. `console.log('start')` runs → prints `start`.
3. `setTimeout` hands the callback to the host's timer. After ~0 ms the host puts it in the
   **task queue**.
4. `Promise.resolve().then(cb)` — the promise is already fulfilled, so `cb` goes straight into
   the **microtask queue**.
5. `console.log('end')` → prints `end`. The script task finishes; the stack is empty.
6. **Microtask checkpoint:** drain the microtask queue → prints `promise`.
7. (Maybe render.) Next task: the timer callback → prints `timeout`.

```mermaid
sequenceDiagram
  participant S as "Call Stack"
  participant W as "Web APIs"
  participant M as "Microtask Queue"
  participant T as "Task Queue"
  S->>S: "log start"
  S->>W: "setTimeout cb, 0"
  S->>M: "then cb queued"
  S->>S: "log end"
  W->>T: "timer done, cb queued"
  M->>S: "run then cb, log promise"
  T->>S: "run timer cb, log timeout"
```

## The Exact Loop Algorithm (Browser)

:::concept The processing model, simplified from the HTML Standard
```text
forever:
  1. task = oldest runnable task from one of the task queues
     (the browser may prioritise queues, e.g. user input over timers)
  2. run task to completion            (call stack becomes empty)
  3. MICROTASK CHECKPOINT:
       while microtask queue is not empty:
         run the oldest microtask       (it may queue more microtasks!)
  4. if it is time to render (≈ every 16.7 ms at 60 Hz, only if needed):
       a. run resize / scroll events, media queries
       b. run requestAnimationFrame callbacks   (+ microtasks after each)
       c. run IntersectionObserver / ResizeObserver steps
       d. style → layout → paint → composite
  5. if there is idle time before the next frame:
       run requestIdleCallback callbacks
```
:::

Three rules to burn into memory:

1. **One task at a time, run to completion.** Nothing interrupts running JavaScript.
2. **All microtasks run after each task** (and after each callback the browser calls, when the
   stack is empty) — including microtasks queued by microtasks.
3. **Rendering happens between tasks**, never in the middle of your JavaScript. If you change
   the DOM 100 times in one task, the user only sees the final result.

### What goes where

| Task (macrotask) sources                    | Microtask sources                      |
|---------------------------------------------|----------------------------------------|
| `setTimeout`, `setInterval`                 | `promise.then / catch / finally`       |
| User events: click, keydown, input          | `await` continuations                  |
| Network events (XHR load, WebSocket msg)    | `queueMicrotask(fn)`                   |
| `MessageChannel` / `postMessage`            | `MutationObserver` callbacks           |
| `setImmediate` (Node), I/O callbacks (Node) | `process.nextTick` (Node, own queue)   |
| Running the initial `<script>`              |                                        |

:::note "Macrotask" is an informal word
The HTML spec just says **task**. "Macrotask" is a community term used to contrast with
microtask. Both words mean the same thing in this book.
:::

### Timers are a minimum, not a promise

`setTimeout(fn, 100)` means "queue `fn` **no sooner than** 100 ms from now". If the stack is
busy, it waits longer. Browsers also clamp nested timers: after 5 levels of nesting, the minimum
delay becomes 4 ms. Background tabs may throttle timers to once per second or less.

```js
const start = performance.now();
setTimeout(() => {
  console.log('waited', Math.round(performance.now() - start), 'ms');
}, 0);
for (let i = 0; i < 1e8; i++) {} // ~100 ms of busy work
// → waited ~100 ms   (not 0!)
```

## Microtasks in Depth

:::eli10 Finishing your sentence
Microtasks are like "just one more thing before I stop talking". The browser lets you finish
every "one more thing" before it moves on to the next person — even if each one adds another.
:::

### `queueMicrotask`

```js
console.log('a');
queueMicrotask(() => console.log('micro'));
console.log('b');
// → a, b, micro
```

`queueMicrotask(fn)` is the direct way to schedule a microtask without creating a promise. Use
it when you need "run this right after the current code, before any rendering or I/O" — for
example to batch several synchronous calls into one update. Libraries use this for batching.

```js
// Batch many synchronous "set" calls into one notification
let pending = false;
const changes = [];

function set(key, value) {
  changes.push([key, value]);
  if (!pending) {
    pending = true;
    queueMicrotask(() => {
      pending = false;
      console.log('flush', changes.splice(0));
    });
  }
}

set('a', 1);
set('b', 2);
set('c', 3);
// → flush [['a', 1], ['b', 2], ['c', 3]]   (once)
```

:::tip
Errors thrown inside a `queueMicrotask` callback are reported like uncaught exceptions (on
`window.onerror`), not swallowed like a promise rejection. That makes it nicer than
`Promise.resolve().then(fn)` for fire-and-forget scheduling.
:::

### `MutationObserver` callbacks are microtasks

```js
const el = document.createElement('div');
const observer = new MutationObserver(() => console.log('mutation'));
observer.observe(el, { attributes: true });

el.setAttribute('data-x', '1');
el.setAttribute('data-x', '2');      // both batched into ONE callback
Promise.resolve().then(() => console.log('promise'));
console.log('sync');
// → sync, mutation, promise
```

The observer's callback was queued as a microtask at the first mutation, before the promise
reaction, so it runs first. Several mutations in the same task are delivered together as a list
of records. (Before `queueMicrotask` existed, Vue 2 used this trick for its `nextTick`.)

## Rendering and `requestAnimationFrame`

:::eli10 The flip-book
The screen is a flip-book. About 60 times a second the browser draws a new page. It can only
draw between your tasks. `requestAnimationFrame` says: "Call me right before you draw the next
page, so I can move my character into place."
:::

```js
function animate(time) {
  box.style.transform = `translateX(${(time / 10) % 300}px)`;
  requestAnimationFrame(animate); // schedule for the next frame
}
requestAnimationFrame(animate);
```

Facts that matter:

- rAF callbacks run **once per frame**, just before style/layout/paint, synced to the display's
  refresh rate (60, 90, 120 Hz...).
- They are **paused in background tabs**, saving battery.
- All callbacks queued for a frame get the **same timestamp**.
- A rAF queued *during* a rAF callback runs in the **next** frame, not the same one.
- Doing visual updates in `setTimeout(fn, 16)` drifts and can run twice in one frame or skip
  frames; rAF does not.

```js
setTimeout(() => console.log('timeout'), 0);
requestAnimationFrame(() => console.log('rAF'));
// Order is NOT guaranteed: it depends on when the next frame is due.
// Usually "timeout" first, but "rAF" can come first.
```

:::warning Don't rely on rAF vs setTimeout ordering
Whether rendering happens on a given loop turn depends on the frame timing, so the order between
a 0 ms timeout and rAF varies. Only rely on: microtasks before both, and rAF before the paint.
:::

### Why a long task freezes the screen

Rendering only happens between tasks. So this never shows "Loading...":

```js
button.onclick = () => {
  status.textContent = 'Loading...';  // DOM updated, but not painted yet
  heavyWork();                        // 2 seconds of blocking work
  status.textContent = 'Done';
};
// The user only ever sees "Done", after 2 seconds of a frozen page.
```

The fix is to yield, so the browser can paint between the two updates:

```js
button.onclick = async () => {
  status.textContent = 'Loading...';
  await new Promise((r) => setTimeout(r, 0));   // yield a task → browser can paint
  heavyWork();
  status.textContent = 'Done';
};
```

:::note `scheduler.yield()`
Chromium browsers (129+) ship `await scheduler.yield()`, which yields to the browser but puts
your continuation at the front of the queue, so other tasks don't jump ahead. Feature-detect it
and fall back to `setTimeout`. The Rendering chapter covers yielding and INP in detail.
:::

## Starving the Event Loop

Because the microtask queue is drained **completely**, and microtasks can queue microtasks, you
can freeze a page without any `while (true)`:

```js
function forever() {
  Promise.resolve().then(forever);   // each microtask queues another
}
forever();
// The page freezes: no clicks, no rendering, timers never fire.
```

A recursive `setTimeout` does **not** freeze the page, because each callback is a separate
task and the browser can render and handle input in between:

```js
function polite() {
  setTimeout(polite, 0);  // fine: other tasks and rendering can interleave
}
polite();
```

:::warning Microtask starvation
Long microtask chains block rendering just like synchronous code does. A loop that processes
10,000 items with `await` on already-resolved values never gives the browser a chance to paint.
To give the UI a breath, yield to a **task** (`setTimeout`, `MessageChannel`,
`scheduler.yield()`), not a microtask.
:::

## The Node.js Event Loop

:::eli10 A daily timetable
Node's loop is like a school timetable that repeats: maths (timers), then science (I/O), then
art (setImmediate), then cleanup. Between every lesson, the teacher answers all urgent questions
(nextTick and promises) first.
:::

Node.js uses **libuv**. Its loop goes around in **phases**, each with its own queue:

```text
   ┌───────────────────────────┐
┌─▶│          timers           │  setTimeout / setInterval callbacks that are due
│  └─────────────┬─────────────┘
│  ┌─────────────┴─────────────┐
│  │     pending callbacks     │  some deferred system I/O callbacks
│  └─────────────┬─────────────┘
│  ┌─────────────┴─────────────┐
│  │       idle, prepare       │  internal use
│  └─────────────┬─────────────┘
│  ┌─────────────┴─────────────┐
│  │           poll            │  wait for & run I/O callbacks (fs, net)
│  └─────────────┬─────────────┘
│  ┌─────────────┴─────────────┐
│  │           check           │  setImmediate callbacks
│  └─────────────┬─────────────┘
│  ┌─────────────┴─────────────┐
└──┤      close callbacks      │  socket.on('close'), etc.
   └───────────────────────────┘

 After EVERY callback in any phase:
   1. drain process.nextTick queue
   2. drain promise microtask queue
   (repeat 1–2 until both are empty)
```

### `process.nextTick` vs microtasks

- `process.nextTick(fn)` uses Node's own **nextTick queue**, which runs **before** the promise
  microtask queue.
- Since Node 11, both queues are drained after **each** individual callback, matching browsers.

```js
// file: order.cjs  (CommonJS)
setTimeout(() => console.log('timeout'), 0);
setImmediate(() => console.log('immediate'));
process.nextTick(() => console.log('nextTick'));
Promise.resolve().then(() => console.log('promise'));
console.log('sync');
```

```text
sync
nextTick
promise
timeout      ← these two may swap!
immediate
```

:::warning `setTimeout(0)` vs `setImmediate` in the main module
From the main script, their order is **not deterministic**: it depends on whether 1 ms has
passed when the loop enters the timers phase. Inside an I/O callback, `setImmediate` **always**
runs first, because the check phase comes right after poll:

```js
import { readFile } from 'node:fs';
readFile(import.meta.filename, () => {
  setTimeout(() => console.log('timeout'), 0);
  setImmediate(() => console.log('immediate'));
});
// → immediate, timeout   (always)
```
:::

:::concept ES modules change the nextTick order
In an ES module (`.mjs` or `"type": "module"`), top-level code itself runs inside a promise job
(modules are evaluated asynchronously). So when it finishes, the microtask queue is drained
**before** Node gets a chance to process the nextTick queue. The same snippet prints
`sync, promise, nextTick, ...` as an `.mjs` file. This surprises many people. Prefer
`queueMicrotask` over `process.nextTick` in new code — it behaves the same everywhere.
:::

### Starving Node with `nextTick`

```js
function loop() { process.nextTick(loop); }
loop();
// I/O never runs: the nextTick queue is never empty.
```

Node's docs recommend `setImmediate` for "do this soon, but let I/O happen first".

## Output-Prediction Puzzles

For every puzzle: find the synchronous logs first, then drain microtasks (in queue order,
including newly added ones), then take one task, drain microtasks again, and repeat.

:::question Puzzle 1. Sync, timer, promise
```js
console.log('1');
setTimeout(() => console.log('2'), 0);
Promise.resolve().then(() => console.log('3'));
console.log('4');
```
**Answer:** `1 4 3 2`

1. Sync: `1`, `4`.
2. Microtasks: `3`.
3. Next task (timer): `2`.
:::

:::question Puzzle 2. Many of each
```js
setTimeout(() => console.log('t1'), 0);
setTimeout(() => console.log('t2'), 0);
Promise.resolve().then(() => console.log('p1'));
Promise.resolve().then(() => console.log('p2'));
console.log('s');
```
**Answer:** `s p1 p2 t1 t2`

Sync `s`. All microtasks in FIFO order: `p1 p2`. Then the timers, one task each, in the order
they were scheduled (same delay): `t1 t2`.
:::

:::question Puzzle 3. The executor is synchronous
```js
console.log('A');
new Promise((resolve) => {
  console.log('B');
  resolve();
  console.log('C');
}).then(() => console.log('D'));
console.log('E');
```
**Answer:** `A B C E D`

The function passed to `new Promise` runs **immediately**. `resolve()` does not stop the
executor, so `C` still prints. Only the `.then` callback waits for the microtask checkpoint.
:::

:::question Puzzle 4. A microtask created inside a task
```js
setTimeout(() => {
  console.log('t1');
  Promise.resolve().then(() => console.log('p-in-t1'));
}, 0);
setTimeout(() => console.log('t2'), 0);
```
**Answer:** `t1 p-in-t1 t2`

Task `t1` runs and queues a microtask. After the task ends, the microtask checkpoint runs
`p-in-t1` **before** the next task `t2`.
:::

:::question Puzzle 5. A task created inside a microtask
```js
Promise.resolve().then(() => {
  console.log('p1');
  setTimeout(() => console.log('t-in-p1'), 0);
});
setTimeout(() => console.log('t1'), 0);
```
**Answer:** `p1 t1 t-in-p1`

`t1` was queued during the script. `t-in-p1` was queued later, during the microtask. Tasks run
in queue order, so `t1` first.
:::

:::question Puzzle 6. Two chains interleave
```js
Promise.resolve()
  .then(() => console.log('a1'))
  .then(() => console.log('a2'));
Promise.resolve()
  .then(() => console.log('b1'))
  .then(() => console.log('b2'));
```
**Answer:** `a1 b1 a2 b2`

Only the first `.then` of each chain is queued at the start (`a1`, `b1`). The second `.then`
is queued only when the first one finishes. Queue: `[a1, b1]` → run `a1` (queues `a2`) → run
`b1` (queues `b2`) → `[a2, b2]`.
:::

:::question Puzzle 7. `await` splits a function in two
```js
async function f() {
  console.log('f1');
  await null;
  console.log('f2');
}
console.log('s');
f();
console.log('e');
```
**Answer:** `s f1 e f2`

An async function runs synchronously until its first `await`. Everything after the `await` is
a microtask continuation, so `f2` waits until the script finishes.
:::

:::question Puzzle 8. The classic
```js
async function a1() {
  console.log('a1 start');
  await a2();
  console.log('a1 end');
}
async function a2() {
  console.log('a2');
}
console.log('script start');
setTimeout(() => console.log('setTimeout'), 0);
a1();
new Promise((r) => { console.log('p1'); r(); }).then(() => console.log('p2'));
console.log('script end');
```
**Answer:**
```text
script start
a1 start
a2
p1
script end
a1 end
p2
setTimeout
```
`a2()` runs synchronously and returns an already-fulfilled promise; `await` on it queues
`a1`'s continuation (microtask 1). Then the executor prints `p1` and its `.then` is queued
(microtask 2). After `script end`, microtasks run in order: `a1 end`, `p2`. Finally the timer.
:::

:::question Puzzle 9. `queueMicrotask` shares the same queue
```js
queueMicrotask(() => console.log('q1'));
Promise.resolve().then(() => console.log('p1'));
queueMicrotask(() => console.log('q2'));
```
**Answer:** `q1 p1 q2`

There is one microtask queue. Items run in the order they were added, whatever API added them.
:::

:::question Puzzle 10. Nested microtasks beat the timer
```js
setTimeout(() => console.log('t'), 0);
queueMicrotask(() => {
  console.log('q1');
  queueMicrotask(() => console.log('q-nested'));
});
Promise.resolve().then(() => console.log('p1'));
```
**Answer:** `q1 p1 q-nested t`

`q-nested` is added while draining, at the back of the queue (after `p1`). The checkpoint keeps
going until the queue is empty, so it still runs before the timer task.
:::

:::question Puzzle 11. Mix it all
```js
console.log('A');
setTimeout(() => console.log('B'), 0);
Promise.resolve()
  .then(() => console.log('C'))
  .then(() => {
    console.log('D');
    setTimeout(() => console.log('E'), 0);
  });
queueMicrotask(() => console.log('F'));
setTimeout(() => {
  console.log('G');
  Promise.resolve().then(() => console.log('H'));
}, 0);
console.log('I');
```
**Answer:** `A I C F D B G H E`

- Sync: `A I`. Task queue: `[B, G]`. Microtasks: `[C, F]`.
- Run `C` (queues `D`), run `F`, run `D` (queues timer `E` → task queue `[B, G, E]`).
- Task `B`. Task `G` (queues `H`) → microtask `H`. Task `E`.
:::

:::question Puzzle 12. A busy loop delays every timer
```js
setTimeout(() => console.log('t100'), 100);
setTimeout(() => console.log('t0'), 0);
const start = Date.now();
while (Date.now() - start < 200) {}
console.log('loop done');
```
**Answer:** `loop done t0 t100`

The script blocks for 200 ms. Both timers expire meanwhile, but nothing can run until the stack
is empty. When both are due, the one with the earlier deadline (`t0`) runs first.
:::

:::question Puzzle 13. Nested async functions
```js
async function one() { console.log(1); await two(); console.log(2); }
async function two() { console.log(3); await null; console.log(4); }
one();
Promise.resolve().then(() => console.log(5)).then(() => console.log(6));
console.log(7);
```
**Answer:** `1 3 7 4 5 2 6`

1. Sync: `one` logs `1`, calls `two` which logs `3` and pauses at `await null` (queues m1:
   rest of `two`). `two` returns a pending promise; `one` pauses awaiting it.
2. The `.then(5)` is queued (m2). Sync log `7`.
3. m1: logs `4`, `two` finishes → its promise fulfils → queues `one`'s continuation (m3).
4. m2: logs `5`, queues `.then(6)` (m4). m3: logs `2`. m4: logs `6`.
:::

:::question Puzzle 14. Returning a promise from `then` costs two extra ticks
```js
Promise.resolve()
  .then(() => { console.log(0); return Promise.resolve(4); })
  .then((v) => console.log(v));

Promise.resolve()
  .then(() => console.log(1))
  .then(() => console.log(2))
  .then(() => console.log(3))
  .then(() => console.log(5))
  .then(() => console.log(6));
```
**Answer:** `0 1 2 3 4 5 6`

When a `then` callback returns a **promise** (a thenable), the outer promise must *adopt* it.
The spec does this with a `PromiseResolveThenableJob` (one microtask) which calls
`inner.then(...)`, whose reaction is another microtask. Only then is the outer promise
fulfilled and the `.then(v => ...)` callback queued. So `4` arrives two ticks "late", landing
between `3` and `5`. Returning a plain value would have printed `0 1 4 2 3 5 6`.
:::

:::question Puzzle 15. Node: nextTick, promise, timeout, immediate
```js
// order.cjs — run with: node order.cjs
setTimeout(() => console.log('timeout'), 0);
setImmediate(() => console.log('immediate'));
process.nextTick(() => console.log('nextTick'));
Promise.resolve().then(() => console.log('promise'));
console.log('sync');
```
**Answer:** `sync nextTick promise`, then `timeout` and `immediate` in an order that **can
change between runs**.

In CommonJS the nextTick queue drains before promise microtasks. The timers-vs-check order from
the main module depends on loop start-up timing. Renamed to `.mjs`, the start becomes
`sync promise nextTick` because the module body runs inside a promise job.
:::

:::question Puzzle 16. Browser: real click vs `button.click()`
```js
button.addEventListener('click', () => {
  Promise.resolve().then(() => console.log('M1'));
  console.log('L1');
});
button.addEventListener('click', () => {
  Promise.resolve().then(() => console.log('M2'));
  console.log('L2');
});
```
What prints when (a) the user clicks, and (b) the script runs `button.click()`?

**Answer:** (a) `L1 M1 L2 M2` — (b) `L1 L2 M1 M2`

When the *user* clicks, the browser calls each listener from an empty stack, so a microtask
checkpoint runs after each listener. When *your script* calls `button.click()`, your script is
still on the stack while both listeners run, so microtasks wait until `click()` returns and the
script finishes. This matters in tests that dispatch events synchronously.
:::

## Practice

:::question Q1. Is the event loop part of JavaScript?
**Answer:** Not of the ECMAScript language itself. ECMAScript defines jobs (promise reactions)
and says hosts must run them. The event loop with tasks, microtasks and rendering is defined
by the HTML Standard (browsers) and implemented by libuv in Node.js.
:::

:::question Q2. Why do promise callbacks run before `setTimeout(fn, 0)` callbacks?
**Answer:** Promise callbacks are microtasks; timers are tasks. After the current task finishes,
the loop drains the *entire* microtask queue before it picks the next task.
:::

:::question Q3. Can a page render between two microtasks?
**Answer:** No. Rendering only happens after the microtask queue is empty, between tasks.
That is why an endless microtask chain freezes the page while a recursive `setTimeout` does not.
:::

:::question Q4. When does `requestAnimationFrame` run?
**Answer:** Once per frame, in the rendering steps, just before style recalculation, layout and
paint, and only when the browser decides to render (not in hidden tabs). It is the right place
for visual updates and reading layout for animations.
:::

:::question Q5. `process.nextTick` vs `queueMicrotask` vs `setImmediate`?
**Answer:** `nextTick` runs in Node's own queue before promise microtasks (in CommonJS).
`queueMicrotask` uses the standard microtask queue (same as promises, works in browsers too).
`setImmediate` is a *task* in the check phase, after I/O polling — use it to let I/O happen.
:::

:::question Q6. Why might a "Loading..." message never appear on screen?
**Answer:** If you set the text and then do heavy synchronous work in the same task, the browser
never gets to render in between. Yield with `await new Promise(r => setTimeout(r))` or
`scheduler.yield()` after updating the DOM so a paint can happen.
:::

:::exercise Yield to the browser in a long loop
You must process 50,000 items with `processItem(item)` (each takes ~0.05 ms) without freezing the
page. Write `processAll(items)` that yields every ~10 ms.

**Solution**

```js
function yieldToMain() {
  if (globalThis.scheduler?.yield) return scheduler.yield();
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function processAll(items) {
  let lastYield = performance.now();
  for (const item of items) {
    processItem(item);
    if (performance.now() - lastYield > 10) {
      await yieldToMain();          // a TASK boundary: input + paint can happen
      lastYield = performance.now();
    }
  }
}
```

Yielding by time (not every N items) keeps work chunks small on slow devices and avoids wasting
time yielding too often on fast ones. A microtask (`await null`) would **not** let the browser
render.
:::

:::exercise Write a `nextTask` helper without `setTimeout`
`setTimeout` can be clamped to 4 ms. Write `nextTask(fn)` that queues a **task** with no clamping.

**Solution**

```js
function nextTask(fn) {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => {
    port1.close();
    fn();
  };
  port2.postMessage(null);
}

nextTask(() => console.log('task'));
Promise.resolve().then(() => console.log('micro'));
// → micro, task
```

`postMessage` on a `MessageChannel` queues a task with no minimum delay. React's scheduler uses
this technique to split rendering work into small tasks.
:::

:::exercise Predict and explain
Predict the output, then explain each step.

```js
const p = Promise.resolve();
setTimeout(() => console.log('T'), 0);
p.then(() => console.log('A'));
(async () => {
  console.log('B');
  await p;
  console.log('C');
})();
p.then(() => console.log('D'));
console.log('E');
```

**Solution**

```text
B
E
A
C
D
```

`B` and `E` are sync (the async IIFE runs synchronously until `await`). `p` is already
fulfilled, so `.then(A)` queues A, `await p` queues the continuation C, `.then(D)` queues D — in
that order. Since ES2019, `await` on a native promise takes only one tick, so `C` sits between
`A` and `D`. The timer runs last.
:::

:::remember
- One **call stack**; the **host** does the waiting and queues callbacks.
- Loop: run **one task** → drain **all microtasks** → maybe **render** (rAF, style, layout,
  paint) → repeat.
- Microtasks: promise reactions, `await` continuations, `queueMicrotask`, `MutationObserver`.
- Tasks: timers, events, messages, I/O, the initial script.
- Timers are **minimum** delays; a busy stack delays them.
- Endless microtasks **starve** the loop; yield to a **task** to let the browser paint.
- Node phases: timers → pending → poll → check (`setImmediate`) → close; `nextTick` and
  promises drain after every callback.
- Returning a promise from `.then` or an `async` function costs **two extra microtask ticks**.
:::
