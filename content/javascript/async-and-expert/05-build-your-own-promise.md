# Build Your Own Promise

:::goals
- Build a working `MyPromise` class step by step, from a state machine to full chaining
- Implement the promise resolution procedure, including thenables and cycle detection
- Schedule handlers as microtasks with `queueMicrotask`, matching native ordering
- Add `catch`, `finally`, `MyPromise.resolve`, `MyPromise.reject` and `withResolvers`
- Write polyfills for `Promise.all`, `allSettled`, `race` and `any`, with tests
:::

:::eli10 Building your own buzzer
In the Promises chapter you used the restaurant buzzer. Now you are going to *build* one: a box
with a light (the state), a slot for the food (the value), and a list of people to notify when
it buzzes (the handlers). Once you've built it yourself, nothing about promises will ever feel
like magic again.
:::

We will build it in five steps. Each step adds one idea and stays runnable. The final version
matches native promise ordering for every test in this chapter.

## Step 1 — A State Machine

A promise is a little state machine: `pending` → `fulfilled` or `rejected`, once.

```js
const PENDING = 'pending';
const FULFILLED = 'fulfilled';
const REJECTED = 'rejected';

class MyPromise {
  #state = PENDING;
  #value = undefined;

  constructor(executor) {
    const resolve = (value) => this.#settle(FULFILLED, value);
    const reject = (reason) => this.#settle(REJECTED, reason);
    try {
      executor(resolve, reject);   // runs synchronously, like native
    } catch (error) {
      reject(error);               // a throw in the executor rejects
    }
  }

  #settle(state, value) {
    if (this.#state !== PENDING) return;  // settle only once
    this.#state = state;
    this.#value = value;
  }
}

const p = new MyPromise((resolve, reject) => {
  resolve('first');
  reject('ignored');
});
```

What we have: the executor runs immediately, a throw becomes a rejection, and only the first
settle counts. What we lack: any way to read the value.

## Step 2 — Handlers and a Queue

`then` registers handlers. Two cases:

- the promise is still **pending** → store the handlers for later;
- it is already **settled** → run them (asynchronously).

```js
class MyPromise {
  #state = PENDING;
  #value = undefined;
  #handlers = [];

  // constructor unchanged...

  #settle(state, value) {
    if (this.#state !== PENDING) return;
    this.#state = state;
    this.#value = value;
    this.#handlers.forEach((h) => this.#schedule(h));  // flush waiting handlers
    this.#handlers = [];
  }

  #schedule({ onFulfilled, onRejected }) {
    queueMicrotask(() => {
      if (this.#state === FULFILLED) onFulfilled?.(this.#value);
      else onRejected?.(this.#value);
    });
  }

  then(onFulfilled, onRejected) {
    const handler = { onFulfilled, onRejected };
    if (this.#state === PENDING) this.#handlers.push(handler);
    else this.#schedule(handler);
  }
}
```

:::concept Why `queueMicrotask` and not just call the handler?
The spec says handlers must run **asynchronously**, from a clean stack, *even if the promise is
already settled*. This is what makes promises "always async" and avoids the Zalgo problem from
Chapter 1. Native promises use the microtask queue ("PromiseJobs"), so we use
`queueMicrotask` to match the ordering exactly. Older polyfills used `setTimeout` (too slow:
it's a task) or `MutationObserver` (a microtask trick from before `queueMicrotask` existed).
:::

Test:

```js
const p = new MyPromise((resolve) => setTimeout(() => resolve(42), 100));
p.then((v) => console.log('A', v));
p.then((v) => console.log('B', v));
console.log('sync');
// → sync, then after 100 ms: A 42, B 42
```

Several handlers on the same promise all run, in registration order.

## Step 3 — `then` Returns a New Promise

Chaining requires `then` to return a **new** promise, settled by what the handler does:

- handler returns `x` → new promise resolves with `x`
- handler throws → new promise rejects
- no handler for this outcome → pass the value/reason through

```js
then(onFulfilled, onRejected) {
  return new MyPromise((resolve, reject) => {
    const handler = { onFulfilled, onRejected, resolve, reject };
    if (this.#state === PENDING) this.#handlers.push(handler);
    else this.#schedule(handler);
  });
}

#schedule({ onFulfilled, onRejected, resolve, reject }) {
  queueMicrotask(() => {
    const fulfilled = this.#state === FULFILLED;
    const handler = fulfilled ? onFulfilled : onRejected;

    if (typeof handler !== 'function') {
      // pass-through: then(undefined, fn) or then(2)
      fulfilled ? resolve(this.#value) : reject(this.#value);
      return;
    }
    try {
      resolve(handler(this.#value));  // return value feeds the next promise
    } catch (error) {
      reject(error);                  // throw rejects the next promise
    }
  });
}
```

Test:

```js
new MyPromise((r) => r(1))
  .then((x) => x + 1)
  .then((x) => { throw new Error(`bad ${x}`); })
  .then(() => console.log('skipped'))
  .then(undefined, (e) => console.log(e.message)); // → bad 2
```

But there's a gap: if a handler returns a **promise**, the next promise resolves with the
promise object itself instead of waiting for it. Step 4 fixes that.

## Step 4 — The Resolution Procedure (Adoption and Thenables)

:::eli10 Waiting for a friend's buzzer
Sometimes, instead of a burger, the kitchen hands you *another buzzer* ("the dessert counter
will call you"). You don't eat the buzzer! You wait for that second buzzer and take whatever it
brings. That's adoption.
:::

`resolve(x)` must check what `x` is:

1. `x` is the promise itself → reject with a `TypeError` (it would wait for itself forever).
2. `x` is an object or function with a callable `then` → it's a **thenable**: call its `then`
   in a microtask, and follow it. Guard against it calling back more than once or throwing.
3. Otherwise → fulfil with `x`.

```js
#resolveWith(x) {
  if (x === this) {
    this.#settle(REJECTED, new TypeError('Chaining cycle detected for promise'));
    return;
  }
  if (x !== null && (typeof x === 'object' || typeof x === 'function')) {
    let then;
    try {
      then = x.then;                    // read once: a getter could throw or change
    } catch (error) {
      this.#settle(REJECTED, error);
      return;
    }
    if (typeof then === 'function') {
      let called = false;               // a bad thenable may call both callbacks
      queueMicrotask(() => {            // = PromiseResolveThenableJob
        try {
          then.call(
            x,
            (y) => { if (!called) { called = true; this.#resolveWith(y); } },
            (r) => { if (!called) { called = true; this.#settle(REJECTED, r); } }
          );
        } catch (error) {
          if (!called) { called = true; this.#settle(REJECTED, error); }
        }
      });
      return;
    }
  }
  this.#settle(FULFILLED, x);
}
```

The constructor's `resolve` now calls `#resolveWith`, with its own "already resolved" flag —
because once you resolve with a pending thenable, the promise is **resolved but still pending**,
and a later `reject()` must be ignored.

:::concept Why the extra microtask for thenables?
The spec runs the thenable's `then` in a separate job so that calling `then` (which is user
code) never happens synchronously inside `resolve`. That separate job, plus the reaction job
when the inner promise settles, is exactly why "returning a promise from `then` costs two
extra ticks" in the event loop puzzles. Our implementation reproduces that ordering.
:::

Note `(y) => this.#resolveWith(y)` is recursive: a thenable may resolve with *another*
thenable, and we keep unwrapping until we reach a plain value.

## Step 5 — The Complete Class

Here is everything together, plus `catch`, `finally` and the static helpers.

```js
const PENDING = 'pending';
const FULFILLED = 'fulfilled';
const REJECTED = 'rejected';

class MyPromise {
  #state = PENDING;
  #value = undefined;
  #handlers = [];

  constructor(executor) {
    if (typeof executor !== 'function') {
      throw new TypeError('Promise resolver is not a function');
    }
    let called = false;                 // "already resolved" flag
    const resolve = (value) => {
      if (called) return;
      called = true;
      this.#resolveWith(value);
    };
    const reject = (reason) => {
      if (called) return;
      called = true;
      this.#settle(REJECTED, reason);
    };
    try {
      executor(resolve, reject);
    } catch (error) {
      reject(error);
    }
  }

  #settle(state, value) {
    if (this.#state !== PENDING) return;
    this.#state = state;
    this.#value = value;
    this.#handlers.forEach((h) => this.#schedule(h));
    this.#handlers = [];
  }

  #resolveWith(x) {
    if (x === this) {
      this.#settle(REJECTED, new TypeError('Chaining cycle detected for promise'));
      return;
    }
    if (x !== null && (typeof x === 'object' || typeof x === 'function')) {
      let then;
      try {
        then = x.then;
      } catch (error) {
        this.#settle(REJECTED, error);
        return;
      }
      if (typeof then === 'function') {
        let called = false;
        queueMicrotask(() => {
          try {
            then.call(
              x,
              (y) => { if (!called) { called = true; this.#resolveWith(y); } },
              (r) => { if (!called) { called = true; this.#settle(REJECTED, r); } }
            );
          } catch (error) {
            if (!called) { called = true; this.#settle(REJECTED, error); }
          }
        });
        return;
      }
    }
    this.#settle(FULFILLED, x);
  }

  #schedule({ onFulfilled, onRejected, resolve, reject }) {
    queueMicrotask(() => {
      const fulfilled = this.#state === FULFILLED;
      const handler = fulfilled ? onFulfilled : onRejected;
      if (typeof handler !== 'function') {
        fulfilled ? resolve(this.#value) : reject(this.#value);
        return;
      }
      try {
        resolve(handler(this.#value));
      } catch (error) {
        reject(error);
      }
    });
  }

  then(onFulfilled, onRejected) {
    return new MyPromise((resolve, reject) => {
      const handler = { onFulfilled, onRejected, resolve, reject };
      if (this.#state === PENDING) this.#handlers.push(handler);
      else this.#schedule(handler);
    });
  }

  catch(onRejected) {
    return this.then(undefined, onRejected);
  }

  finally(onFinally) {
    if (typeof onFinally !== 'function') return this.then(onFinally, onFinally);
    return this.then(
      (value) => MyPromise.resolve(onFinally()).then(() => value),
      (reason) => MyPromise.resolve(onFinally()).then(() => { throw reason; })
    );
  }

  static resolve(value) {
    if (value instanceof MyPromise) return value;
    return new MyPromise((resolve) => resolve(value));
  }

  static reject(reason) {
    return new MyPromise((_, reject) => reject(reason));
  }

  static withResolvers() {
    let resolve, reject;
    const promise = new MyPromise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  }

  get [Symbol.toStringTag]() {
    return 'MyPromise';
  }
}
```

### How `finally` works

`finally` is built from `then`:

- On success: run `onFinally()`, wait for whatever it returns, then **return the original
  value**.
- On failure: run `onFinally()`, wait, then **rethrow the original reason**.
- If `onFinally` throws or returns a rejecting promise, that inner `.then(...)` rejects first and
  its reason wins — exactly the native behaviour.

### Testing against native

The best test is to run the *same scenario* with both classes and compare the log:

```js
function scenario(P, log) {
  log('1');
  setTimeout(() => log('t'), 0);
  new P((r) => { log('exec'); r('v'); })
    .then((v) => log('then ' + v))
    .then(() => log('then2'));
  P.resolve().then(() => log('a')).then(() => log('b'));
  P.reject(new Error('e'))
    .catch((e) => log('caught ' + e.message))
    .finally(() => log('fin'));
  new P(() => { throw new Error('thrown'); })
    .catch((e) => log('exec-throw ' + e.message));
  P.resolve(1).then((x) => ({ then(r) { r(x + 1); } })).then((v) => log('thenable ' + v));
  P.resolve(5).then(2).then((v) => log('passthrough ' + v));
  P.resolve(7).finally(() => 99).then((v) => log('finally-transparent ' + v));
  log('2');
}
```

Both `MyPromise` and native `Promise` produce exactly:

```text
1 | exec | 2 | then v | a | caught e | exec-throw thrown | then2 | b | fin |
passthrough 5 | thenable 2 | finally-transparent 7 | t
```

More checks:

```js
// Chaining cycle
const p1 = new MyPromise((r) => setTimeout(r, 0));
const p2 = p1.then(() => p2);
p2.catch((e) => console.log(e.message)); // → Chaining cycle detected for promise

// await works, because MyPromise is a thenable
const v = await new MyPromise((r) => setTimeout(() => r('awaited'), 5));
console.log(v); // → awaited

// Adopting a slow inner promise
MyPromise.resolve()
  .then(() => new MyPromise((r) => setTimeout(() => r('inner'), 10)))
  .then(console.log); // → inner

// The "0 1 2 3 4 5 6" puzzle also prints 0 1 2 3 4 5 6 with MyPromise.
```

:::note The Promises/A+ test suite
The community standard `promises-aplus-tests` npm package runs 872 tests against any
implementation that exposes a "deferred" adapter (`{ promise, resolve, reject }` — exactly what
`withResolvers` returns). Running it is a great way to prove your implementation is correct.
:::

:::warning What our version doesn't do
Native promises also: track unhandled rejections (host hook), support subclassing via
`Symbol.species`, and are optimised in the engine (no extra closures). `MyPromise.resolve` only
short-circuits for `MyPromise` instances; a native promise passed in is adopted as a thenable.
For learning, these differences don't matter.
:::

## Polyfills for the Combinators

Now the static combinators. We write them as standalone functions on top of the **native**
`Promise` (so they are real polyfills), but they work the same with `MyPromise` if you swap the
class name.

:::eli10 Counting friends at the door
`all` is a teacher counting students back onto the bus: she has a list with a seat number for
each child (order matters), ticks them off as they arrive, and leaves when the count hits zero —
or cancels the trip the moment one child is reported sick.
:::

### `Promise.all`

```js
function promiseAll(iterable) {
  return new Promise((resolve, reject) => {
    const items = Array.from(iterable);         // accept any iterable
    const results = new Array(items.length);
    let remaining = items.length;

    if (remaining === 0) return resolve(results); // empty → fulfil now

    items.forEach((item, index) => {
      Promise.resolve(item).then((value) => {     // wrap non-promises
        results[index] = value;                  // keep INPUT order
        remaining -= 1;
        if (remaining === 0) resolve(results);
      }, reject);                                // first rejection wins
    });
  });
}
```

Points that are easy to get wrong:

- Store by **index**, not `push`, or results come out in *finish* order.
- Count with a counter, not `results.length` (sparse arrays lie).
- Handle the **empty** input, or the promise never settles.
- `Promise.resolve(item)` handles plain values and thenables.

### `Promise.allSettled`

```js
function promiseAllSettled(iterable) {
  return promiseAll(
    Array.from(iterable, (item) =>
      Promise.resolve(item).then(
        (value) => ({ status: 'fulfilled', value }),
        (reason) => ({ status: 'rejected', reason })
      )
    )
  );
}
```

Each input is converted into a promise that **always fulfils** with a status object, so `all`
never rejects.

### `Promise.race`

```js
function promiseRace(iterable) {
  return new Promise((resolve, reject) => {
    for (const item of iterable) {
      Promise.resolve(item).then(resolve, reject);  // first settle wins
    }
  });
}
```

It relies on "settle once": every input calls `resolve` or `reject`, but only the first call
counts. An empty iterable never settles — just like native.

### `Promise.any`

```js
function promiseAny(iterable) {
  return new Promise((resolve, reject) => {
    const items = Array.from(iterable);
    const errors = new Array(items.length);
    let remaining = items.length;

    if (remaining === 0) {
      return reject(new AggregateError([], 'All promises were rejected'));
    }
    items.forEach((item, index) => {
      Promise.resolve(item).then(resolve, (reason) => {
        errors[index] = reason;                 // keep input order
        remaining -= 1;
        if (remaining === 0) {
          reject(new AggregateError(errors, 'All promises were rejected'));
        }
      });
    });
  });
}
```

`any` is the mirror image of `all`: the first fulfilment wins; rejections are counted.

### Tests

```js
const delay = (v, ms, fail = false) =>
  new Promise((res, rej) => setTimeout(() => (fail ? rej(new Error(v)) : res(v)), ms));

promiseAll([delay('a', 30), delay('b', 10), 3]).then(console.log);
// → ['a', 'b', 3]

promiseAll([delay('a', 30), delay('b', 10, true)]).catch((e) => console.log(e.message));
// → b

promiseAll([]).then(console.log);
// → []

promiseAllSettled([delay('a', 5), delay('b', 5, true)])
  .then((r) => console.log(r.map((x) => x.status)));
// → ['fulfilled', 'rejected']

promiseRace([delay('slow', 30), delay('fast', 10)]).then(console.log);
// → fast

promiseAny([delay('x', 5, true), delay('y', 20)]).then(console.log);
// → y

promiseAny([delay('x', 5, true), delay('y', 6, true)])
  .catch((e) => console.log(e.constructor.name, e.errors.map((x) => x.message)));
// → AggregateError ['x', 'y']
```

### Installing a polyfill safely

```js
if (typeof Promise.any !== 'function') {
  Object.defineProperty(Promise, 'any', {
    value: promiseAny,
    writable: true,
    configurable: true,   // match native property attributes
    enumerable: false,
  });
}
```

:::tip Polyfill rules
Only add a method if it is missing (feature-detect), never overwrite a native one, and define it
non-enumerable like built-ins. In real projects let `core-js` (via Babel `preset-env` or a
bundler plugin) do this automatically, based on your browserslist targets.
:::

## Practice

:::question Q1. Why must `then` callbacks run asynchronously even if the promise is already settled?
**Answer:** For consistency. If they sometimes ran synchronously, code after `.then(...)` would
sometimes run before and sometimes after the handler (the Zalgo problem). The spec guarantees
handlers always run from the microtask queue on a clean stack.
:::

:::question Q2. Why does `resolve` need an "already resolved" flag separate from the state?
**Answer:** Because resolving with a pending thenable leaves the promise **pending** but locked
to that thenable. Without a separate flag, a later `reject()` call would still see "pending"
and wrongly settle the promise.
:::

:::question Q3. What happens if a handler returns the same promise that `then` created?
**Answer:** The resolution procedure sees `x === promise` and rejects with a `TypeError`
("Chaining cycle detected"). Otherwise the promise would wait for itself forever.
:::

:::question Q4. Why read `x.then` only once into a variable?
**Answer:** `then` could be a getter with side effects, or it could change between reads. The
spec reads it exactly once and calls that function, with `x` as `this`. Reading it can also
throw, which must reject the promise.
:::

:::question Q5. In `promiseAll`, why not `results.push(value)`?
**Answer:** Promises finish in any order. Pushing would store results in completion order, but
`Promise.all` must return them in **input** order. Assigning `results[index]` keeps the order.
:::

:::question Q6. Why does `await` work with `MyPromise`?
**Answer:** `await` calls `PromiseResolve` on its operand. `MyPromise` has a callable `then`, so
it's a thenable; the engine wraps it in a native promise that adopts it.
:::

:::exercise Add `MyPromise.try`
Implement `static try(fn, ...args)` for `MyPromise`. It must call `fn` synchronously and
convert a synchronous throw into a rejection.

**Solution**

```js
class MyPromise {
  // ...everything from Step 5...
  static try(fn, ...args) {
    return new MyPromise((resolve) => resolve(fn(...args)));
  }
}

MyPromise.try(() => JSON.parse('{oops'))
  .catch((e) => console.log(e.name)); // → SyntaxError

MyPromise.try((a, b) => a + b, 2, 3).then(console.log); // → 5
```

The executor runs synchronously, so `fn` does too. If `fn` throws, the constructor's
`try/catch` rejects the promise. If `fn` returns a promise, `resolve` adopts it.
:::

:::exercise Write `promiseAllSettledWithTimeout`
Write `settleWithin(promises, ms)` that behaves like `allSettled`, but any promise not settled
within `ms` is reported as `{ status: 'timeout' }`.

**Solution**

```js
function settleWithin(promises, ms) {
  return Promise.all(
    promises.map((p) => {
      let timer;
      const timeout = new Promise((resolve) => {
        timer = setTimeout(() => resolve({ status: 'timeout' }), ms);
      });
      const settled = Promise.resolve(p).then(
        (value) => ({ status: 'fulfilled', value }),
        (reason) => ({ status: 'rejected', reason })
      );
      return Promise.race([settled, timeout]).finally(() => clearTimeout(timer));
    })
  );
}

const slow = new Promise((r) => setTimeout(() => r('late'), 200));
settleWithin([Promise.resolve(1), slow], 50).then(console.log);
// → [{ status: 'fulfilled', value: 1 }, { status: 'timeout' }]
```
:::

:::exercise Implement `promiseLast`
Write `promiseLast(promises)` that resolves with the value of the promise that **fulfils last**
(ignoring rejections), or rejects with `AggregateError` if all reject.

**Solution**

```js
function promiseLast(promises) {
  return new Promise((resolve, reject) => {
    let remaining = promises.length;
    let lastValue;
    let anyFulfilled = false;
    const errors = [];
    if (remaining === 0) return reject(new AggregateError([], 'Empty'));

    promises.forEach((p, i) => {
      Promise.resolve(p)
        .then(
          (v) => { lastValue = v; anyFulfilled = true; },
          (e) => { errors[i] = e; }
        )
        .finally(() => {
          remaining -= 1;
          if (remaining > 0) return;
          if (anyFulfilled) resolve(lastValue);
          else reject(new AggregateError(errors, 'All promises were rejected'));
        });
    });
  });
}
```

Every fulfilment overwrites `lastValue`, so when the counter reaches zero it holds the value
that arrived last.
:::

:::remember
- A promise = **state + value + handler list**, settled once.
- The **executor runs synchronously**; a throw inside rejects.
- Handlers always run in a **microtask** (`queueMicrotask`), even if already settled.
- `then` returns a **new promise** resolved with the handler's return value, rejected if it
  throws, and passes through when the handler is missing.
- The **resolution procedure** detects cycles, reads `then` once, adopts thenables in a
  separate microtask and guards against double calls.
- `finally` = `then` that runs a callback and passes the original outcome through.
- `all` stores results **by index**, counts down, and handles the **empty** case; `any` is its
  mirror; `race` relies on settle-once; `allSettled` maps each input to a status object.
:::
