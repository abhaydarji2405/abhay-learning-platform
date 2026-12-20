# Synchronous vs Asynchronous & Callbacks

:::goals
- Understand why JavaScript runs on a single thread and what "blocking" really means
- Tell synchronous code from asynchronous code just by reading it
- Write and read callbacks, including Node-style error-first callbacks
- Recognise callback hell and the deeper problem behind it: inversion of control
- Convert any callback API into a promise API by writing your own `promisify`
- Build the mental model that the rest of this volume (event loop, promises, async/await) stands on
:::

## One Thread, One Thing at a Time

:::eli10 The one-cook kitchen
Imagine a restaurant kitchen with exactly **one cook**. The cook can only do one thing at a
time: chop, then stir, then plate. If the cook stands staring at the oven for 20 minutes
waiting for a cake, nobody else gets their food. A smart cook puts the cake in, sets a
timer, and keeps chopping vegetables. When the timer rings, the cook comes back to the cake.

JavaScript is that one cook. The timer is "asynchronous" work.
:::

JavaScript code in a browser tab (and in a Node.js process) runs on **one main thread**.
There is one **call stack**. At any instant, exactly one piece of your JavaScript is running.
There is no "two functions running at the same time" inside the same thread.

```js
console.log('A');
console.log('B');
console.log('C');
```

```text
A
B
C
```

Each line finishes completely before the next one starts. This is **synchronous** code:
it runs top to bottom, one statement at a time, and each statement waits for the previous
one.

### What "blocking" means

Code is **blocking** when it keeps the thread busy, so nothing else can happen — no clicks,
no scrolling, no painting of the screen, no other JavaScript.

```js
function sleepBlocking(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    // spin: burn CPU doing nothing useful
  }
}

console.log('start');
sleepBlocking(3000); // the whole page is frozen for 3 seconds
console.log('end');
```

During those 3 seconds a browser tab cannot respond to clicks, cannot run animations and
cannot even repaint. Chrome may show "Page Unresponsive". That is what blocking costs.

:::warning Synchronous does not mean "fast"
A `for` loop over 10 million items, `JSON.parse` of a 50 MB string, or a heavy regex are all
synchronous and all block. "Async" is about *waiting*, not about *computing*. Heavy computing
still blocks unless you move it to a Web Worker (see the Browser APIs chapter).
:::

### Non-blocking: start now, finish later

Most slow things a web app does are not computing — they are **waiting**: for the network,
for a timer, for the disk, for the user. Waiting does not need the cook. So JavaScript asks
the **host environment** (the browser or Node.js) to do the waiting and to call back later.

```js
console.log('A');
setTimeout(() => console.log('B'), 0);
console.log('C');
```

```text
A
C
B
```

Even with a delay of `0`, `B` comes last. `setTimeout` does not run the function; it hands it
to the browser's timer system and returns immediately. Only when the current code has
finished and the call stack is empty can the callback run. The next chapter explains the exact
rules (the event loop).

:::concept Who does the waiting?
The JavaScript **engine** (V8, SpiderMonkey, JavaScriptCore) only knows how to run JavaScript:
it has a call stack and a heap. Timers, network requests, file access and DOM events are
provided by the **host** — the browser or Node.js — which has its own threads written in C++.
The host does the waiting in the background and, when the work is done, puts your callback in
a queue. The engine picks it up when its stack is empty. So JavaScript is single-threaded,
but the *platform around it* is not.
:::

### Why does async exist at all?

Without async, every network request would freeze the page until the server replied.
A slow 3G request could freeze a tab for seconds. Async lets one thread juggle many waits:

```js
// All three requests are "in flight" at the same time,
// even though only one thread runs JavaScript.
fetch('/api/user');
fetch('/api/posts');
fetch('/api/notifications');
console.log('requests sent, UI still responsive');
```

:::tip How to spot async code
Something is asynchronous if its result arrives *later* through a callback, a promise or an
event: `setTimeout`, `setInterval`, `fetch`, `addEventListener`, `fs.readFile` (Node),
`requestAnimationFrame`, `IntersectionObserver`, `await`. If a function returns a promise
or takes a function to call "when done", treat it as async.
:::

## Callbacks

:::eli10 Leave your phone number
A callback is like leaving your phone number at a shop: "When my order arrives, call me."
You don't stand in the shop all day. You go home and they call you back.
:::

A **callback** is simply a function you pass to another function, so that the other function
can call it later. Callbacks are not async by themselves — they are just functions as values.

```js
// Synchronous callback: called right now, before map returns
const doubled = [1, 2, 3].map((n) => n * 2);
console.log(doubled); // → [2, 4, 6]

// Asynchronous callback: called later, after the current code finishes
setTimeout(() => console.log('later'), 1000);
console.log('now');
// → now
// → later   (about 1 second after)
```

The difference matters: with a synchronous callback the code after the call sees the result;
with an asynchronous callback it does not.

```js
let data;
setTimeout(() => { data = 42; }, 0);
console.log(data); // → undefined  (the callback has not run yet!)
```

:::warning The classic beginner bug
You cannot "return" a value from an asynchronous callback to the outside code. The outer
function has already returned by the time the callback runs. You must continue your work
*inside* the callback (or use promises / async-await, coming next).
:::

### Writing your own callback-based function

```js
function getUser(id, callback) {
  // pretend this is a network call
  setTimeout(() => {
    callback({ id, name: 'Asha' });
  }, 500);
}

getUser(7, (user) => {
  console.log('Got user:', user.name); // → Got user: Asha
});
console.log('Request sent');
// Output order: "Request sent", then "Got user: Asha"
```

### Error-first callbacks (Node.js style)

What if something fails? Node.js standardised a convention called **error-first callbacks**:
the first argument is an error (or `null`), the rest are results.

```js
import { readFile } from 'node:fs';

readFile('./config.json', 'utf8', (err, text) => {
  if (err) {
    console.error('Could not read file:', err.message);
    return; // stop here — very important
  }
  console.log('File length:', text.length);
});
```

Our own version:

```js
function divideLater(a, b, callback) {
  setTimeout(() => {
    if (b === 0) {
      callback(new Error('Cannot divide by zero'));
      return;
    }
    callback(null, a / b);
  }, 100);
}

divideLater(10, 2, (err, result) => {
  if (err) return console.error(err.message);
  console.log(result); // → 5
});

divideLater(1, 0, (err, result) => {
  if (err) return console.error(err.message); // → Cannot divide by zero
  console.log(result);
});
```

:::concept Why not just `throw`?
A `try/catch` around an async call cannot catch an error thrown later inside the callback,
because by the time the callback runs, the `try` block has already finished and its stack
frame is gone.

```js
try {
  setTimeout(() => { throw new Error('boom'); }, 0);
} catch (e) {
  console.log('caught?'); // never runs
}
// → Uncaught Error: boom
```

That is why async APIs *pass* errors as values (error-first callbacks) or *reject* a promise,
instead of throwing.
:::

:::warning Rules of a well-behaved callback API
1. Call the callback **exactly once** — never zero times, never twice.
2. Be **consistently async**. Never call it synchronously sometimes and asynchronously other
   times (this is nicknamed "releasing Zalgo"). Callers cannot reason about code that
   switches between the two.
3. Put the error first and always `return` after calling back with an error.
:::

Here is the "Zalgo" bug in action:

```js
const cache = new Map();

function getData(key, cb) {
  if (cache.has(key)) {
    cb(cache.get(key));          // sync sometimes...
  } else {
    setTimeout(() => {           // ...async other times
      cache.set(key, 'value');
      cb('value');
    }, 100);
  }
}
```

Code that runs after `getData(...)` might or might not see the result depending on the cache.
The fix is to always defer: `queueMicrotask(() => cb(cache.get(key)))`.

## Callback Hell (the Pyramid of Doom)

:::eli10 Instructions inside instructions inside instructions
"When you get home, call me. When I answer, ask for the key. When you have the key, open the
box. When the box is open, read the note..." Every step is nested inside the step before it.
Written down, it drifts further and further to the right until it looks like a pyramid on its
side.
:::

Real tasks often need several async steps in order. With callbacks, each step goes inside the
previous one:

```js
getUser(1, (err, user) => {
  if (err) return handle(err);
  getOrders(user.id, (err, orders) => {
    if (err) return handle(err);
    getOrderDetails(orders[0].id, (err, details) => {
      if (err) return handle(err);
      getShipping(details.shippingId, (err, shipping) => {
        if (err) return handle(err);
        console.log('Arrives on', shipping.date);
      });
    });
  });
});
```

Problems:

- **Readability:** the code moves right, not down. Hard to follow.
- **Error handling repeated** at every level, easy to forget once.
- **Hard to run in parallel:** "do A and B together, then C" needs manual counters.
- **Hard to reuse or compose** pieces.

You can flatten the shape by naming the functions:

```js
function onShipping(err, shipping) {
  if (err) return handle(err);
  console.log('Arrives on', shipping.date);
}
function onDetails(err, details) {
  if (err) return handle(err);
  getShipping(details.shippingId, onShipping);
}
function onOrders(err, orders) {
  if (err) return handle(err);
  getOrderDetails(orders[0].id, onDetails);
}
function onUser(err, user) {
  if (err) return handle(err);
  getOrders(user.id, onOrders);
}
getUser(1, onUser);
```

That is flatter, but the reading order is now backwards and the real problem is still there.

### Running callbacks in parallel by hand

To appreciate promises later, look at how much code "wait for all three" takes:

```js
function parallel(tasks, done) {
  const results = new Array(tasks.length);
  let remaining = tasks.length;
  let finished = false;

  tasks.forEach((task, i) => {
    task((err, value) => {
      if (finished) return;            // ignore late callbacks
      if (err) {
        finished = true;
        return done(err);
      }
      results[i] = value;              // keep original order
      remaining -= 1;
      if (remaining === 0) {
        finished = true;
        done(null, results);
      }
    });
  });
}

parallel(
  [
    (cb) => setTimeout(() => cb(null, 'a'), 300),
    (cb) => setTimeout(() => cb(null, 'b'), 100),
  ],
  (err, values) => console.log(values) // → ['a', 'b']
);
```

With promises this is one line: `Promise.all([...])`.

## Inversion of Control — the Real Problem

:::eli10 Giving your house keys to a stranger
When you pass a callback to someone else's code, you hand them your house keys and say
"please lock up when you're done." You are trusting them to lock up once, not zero times, not
five times, and not to lose the keys. You lost control.
:::

The deeper problem with callbacks is not the indentation. It is **inversion of control**:
you give your continuation (the rest of your program) to a third party and *trust* it to call
it correctly. A buggy or malicious library could:

- call your callback **too early** (synchronously) or **too late**
- call it **more than once** (charge the customer twice!)
- **never** call it
- swallow errors, or pass the wrong arguments

```js
// A third-party analytics library you don't control
analytics.trackPurchase(order, () => {
  chargeCreditCard(order); // what if the library calls this twice?
});
```

You can defend yourself with a `once` wrapper:

```js
function once(fn) {
  let called = false;
  return function (...args) {
    if (called) return;
    called = true;
    return fn.apply(this, args);
  };
}

analytics.trackPurchase(order, once(() => chargeCreditCard(order)));
```

:::concept How promises fix inversion of control
A promise flips control back. Instead of giving your continuation *to* the library, the library
gives *you* a promise object, and you decide what to do with it. The promise guarantees by
specification that it settles **at most once**, its handlers run **always asynchronously**,
and a handler added after settling still runs. Those guarantees are exactly the trust issues
above, solved by the language.
:::

## From Callbacks to Promises: `promisify`

:::eli10 A translator
You have an old radio that speaks "callback language", but your new app speaks "promise
language". `promisify` is a translator plugged in between them.
:::

A **promise** is an object representing a value that will be available later (Chapter 3 goes
deep). For now: `new Promise((resolve, reject) => ...)` creates one, and `.then` / `await`
reads it.

### Wrapping one function by hand

```js
import { readFile } from 'node:fs';

function readFileAsync(path, encoding) {
  return new Promise((resolve, reject) => {
    readFile(path, encoding, (err, data) => {
      if (err) reject(err);
      else resolve(data);
    });
  });
}

const text = await readFileAsync('./config.json', 'utf8');
```

### Writing a generic `promisify`

Every error-first function has the same shape, so we can write the wrapper once:

```js
function promisify(fn) {
  return function promisified(...args) {
    return new Promise((resolve, reject) => {
      fn.call(this, ...args, (err, ...results) => {
        if (err) return reject(err);
        // one result → value; several results → array
        resolve(results.length > 1 ? results : results[0]);
      });
    });
  };
}

// Test it
function divideLater(a, b, cb) {
  setTimeout(() => {
    if (b === 0) return cb(new Error('Cannot divide by zero'));
    cb(null, a / b);
  }, 50);
}

const divide = promisify(divideLater);
divide(10, 4).then(console.log);                     // → 2.5
divide(1, 0).catch((e) => console.log(e.message));   // → Cannot divide by zero
```

Why the details matter:

- `fn.call(this, ...)` keeps `this` working when you promisify a method
  (`obj.method = promisify(obj.method)`).
- `...results` supports callbacks with several values.
- `return reject(err)` stops before resolving. (A promise ignores the second settle call
  anyway, but early return makes the intent clear.)

:::tip Use the built-ins in real projects
Node.js ships `util.promisify` and promise versions of core modules:
`import { readFile } from 'node:fs/promises'`. Browsers have promise-based `fetch`, so you
rarely promisify in the browser — but older libraries and event-style APIs still need it.
:::

### Promisifying a timer and an event

```js
// A promise-based sleep
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

await sleep(500);
console.log('half a second later');

// Wait for an event once
function waitForEvent(target, type) {
  return new Promise((resolve) => {
    target.addEventListener(type, resolve, { once: true });
  });
}

const clickEvent = await waitForEvent(document.querySelector('button'), 'click');
console.log('clicked at', clickEvent.clientX);
```

:::note Node has this built in too
`import { setTimeout as sleep } from 'node:timers/promises'` and
`import { once } from 'node:events'` give you `await sleep(500)` and
`await once(emitter, 'ready')` without writing wrappers.
:::

### The reverse: `callbackify`

Sometimes you must hand a promise function to old code that expects a callback:

```js
function callbackify(fn) {
  return function (...args) {
    const cb = args.pop();
    fn.apply(this, args).then(
      (value) => cb(null, value),
      (err) => cb(err ?? new Error('Promise rejected with a falsy value'))
    );
  };
}

const oldStyleDivide = callbackify(divide);
oldStyleDivide(9, 3, (err, v) => console.log(err, v)); // → null 3
```

## Where Callbacks Are Still the Right Tool

Promises represent **one** future value. Callbacks (and events) are still ideal for things
that happen **many times**:

| Situation                      | Best tool                                |
|--------------------------------|------------------------------------------|
| One result later (HTTP, file)  | Promise / async-await                    |
| Many events over time (clicks) | Callback / event listener                |
| A stream of values             | Async iterator, Observable, stream       |
| Sync transformation            | Callback (`map`, `filter`, `sort`)       |
| React state updates            | Callbacks (`setCount(c => c + 1)`)       |

:::tip
In React you write callbacks constantly — `onClick`, `useEffect` setup functions,
`setState(prev => ...)` updaters. Knowing whether a callback is called synchronously or later
is the key to many "why is my state stale?" bugs.
:::

## Practice

:::question Q1. JavaScript is single-threaded. How can it make three network requests at once?
**Answer:** The JavaScript *engine* runs on one thread, but the *host* (browser or Node.js) has
its own threads for networking, timers and I/O. `fetch` asks the host to start the request and
returns immediately. The host does the waiting in parallel and queues callbacks when responses
arrive. Only the running of your JavaScript is single-threaded.
:::

:::question Q2. What does this print, and why?
```js
console.log(1);
setTimeout(() => console.log(2), 0);
[3, 4].forEach((n) => console.log(n));
console.log(5);
```
**Answer:** `1 3 4 5 2`. `forEach` calls its callback **synchronously**, so 3 and 4 print in
place. `setTimeout` schedules its callback for later, after the current script finishes, even
with a 0 ms delay.
:::

:::question Q3. Why can't `try/catch` catch an error thrown inside a `setTimeout` callback?
**Answer:** `try/catch` only covers code that runs while the `try` block is on the call stack.
The timer callback runs later, from the event loop, after the `try` block has already
finished. The error is thrown on a fresh, almost empty stack and becomes an uncaught error.
:::

:::question Q4. What is "inversion of control" and why is it dangerous?
**Answer:** It means handing your continuation (callback) to code you don't control, trusting
it to call you correctly. That code might call you zero times, twice, too early
(synchronously), or swallow errors. Promises solve this: you receive an object that can
settle only once and always calls handlers asynchronously.
:::

:::question Q5. What is "releasing Zalgo"?
**Answer:** Writing an API that calls its callback synchronously in some cases (e.g. a cache
hit) and asynchronously in others. Callers can't know whether code after the call runs before
or after the callback, which causes ordering bugs. Fix: always be async — defer with
`queueMicrotask` or return a promise.
:::

:::question Q6. Is every callback asynchronous?
**Answer:** No. A callback is just a function passed as an argument. `map`, `filter`,
`forEach`, `sort` and `new Promise(executor)` call their callbacks synchronously.
`setTimeout`, event listeners, `.then` handlers and `fetch` results call theirs
asynchronously.
:::

:::question Q7. Why do error-first callbacks put the error first?
**Answer:** So that callers cannot forget it: the first thing you see is `err`. It is also
consistent — the number of result arguments can vary, but the error is always in position 0.
And it is needed because async errors cannot be thrown to the caller.
:::

:::exercise Write `promisify` that supports methods
Write `promisify(fn)` for error-first functions. It must preserve `this`, and resolve with an
array if the callback receives more than one result.

**Solution**

```js
function promisify(fn) {
  return function (...args) {
    return new Promise((resolve, reject) => {
      fn.call(this, ...args, (err, ...results) => {
        if (err) return reject(err);
        resolve(results.length > 1 ? results : results[0]);
      });
    });
  };
}

const db = {
  name: 'main',
  query(sql, cb) {
    setTimeout(() => cb(null, `${this.name}: ${sql}`, 3), 10);
  },
};
db.queryAsync = promisify(db.query);
db.queryAsync('SELECT 1').then(console.log); // → ['main: SELECT 1', 3]
```

Using a regular `function` (not an arrow) for the returned wrapper means `this` is whatever
object the wrapper was called on, and `fn.call(this, ...)` passes it through.
:::

:::exercise Run callbacks in series
Write `series(tasks, done)` where each task is `(cb) => void` using an error-first callback.
Run them one after another and call `done(err, results)` at the end.

**Solution**

```js
function series(tasks, done) {
  const results = [];
  let i = 0;

  function next() {
    if (i === tasks.length) return done(null, results);
    const task = tasks[i++];
    task((err, value) => {
      if (err) return done(err);
      results.push(value);
      next();
    });
  }
  next();
}

series(
  [
    (cb) => setTimeout(() => cb(null, 1), 100),
    (cb) => setTimeout(() => cb(null, 2), 10),
  ],
  (err, r) => console.log(err, r) // → null [1, 2]
);
```

The `next` function is a manual loop: each task's callback starts the next task. This is
exactly what `for ... of` with `await` does for you later.
:::

:::exercise Make a callback API "Zalgo-safe"
Fix this function so the callback is always asynchronous:

```js
function getConfig(cb) {
  if (cached) cb(null, cached);
  else loadConfig((err, c) => { cached = c; cb(err, c); });
}
```

**Solution**

```js
let cached = null;

function getConfig(cb) {
  if (cached) {
    queueMicrotask(() => cb(null, cached));   // always async now
    return;
  }
  loadConfig((err, c) => {
    if (!err) cached = c;                      // don't cache failures
    cb(err, c);
  });
}
```

`queueMicrotask` runs the callback right after the current synchronous code finishes, so
callers always see the same ordering. A bonus fix: we no longer cache a failed result.
:::

:::exercise Callback-based `once` for safety
Write `onceCallback(cb)` that lets the first call through and logs a warning on any extra
call, so you can protect against libraries that call back twice.

**Solution**

```js
function onceCallback(cb) {
  let called = false;
  return function (...args) {
    if (called) {
      console.warn('Callback called more than once — ignored');
      return;
    }
    called = true;
    return cb.apply(this, args);
  };
}

const safe = onceCallback((x) => console.log('charged', x));
safe(100);   // → charged 100
safe(100);   // → Callback called more than once — ignored
```
:::

:::remember
- JavaScript runs your code on **one thread** with **one call stack**; the host (browser/Node)
  does the waiting on other threads.
- **Blocking** code freezes everything: clicks, painting, timers. Async is about waiting, not
  computing — heavy computing still blocks.
- A **callback** is a function passed to another function; it can be called synchronously
  (`map`) or asynchronously (`setTimeout`).
- **Error-first callbacks** `(err, result)` are the Node.js convention; always `return` after
  handling an error.
- **Callback hell** is ugly, but the real problem is **inversion of control** — trusting
  someone else to call you correctly.
- A good async API is **always async** and calls back **exactly once**.
- `promisify` turns `(…args, cb)` functions into promise-returning functions — keep `this`
  and handle multiple results.
:::
