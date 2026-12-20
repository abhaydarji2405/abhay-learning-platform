# Closures

:::goals
- Explain closures in plain words with the **backpack** analogy
- See exactly **how** a lexical environment stays alive after its function returns
- Use closures for private state, counters, factories, `once`, `memoize`, the module pattern,
  partial application and event handlers
- Fix the classic **loop + `var`** bug three different ways
- Understand **stale closures** and why they cause bugs in React hooks
- Know the **memory** cost of closures and how to avoid leaks
- Predict the output of tricky closure snippets with confidence
:::

## What is a closure?

:::eli10 Closures are like a backpack
When a function is born, it packs a backpack with every variable it could see around it at that
moment. Wherever the function travels later (passed to another function, returned, stored in a
timer), it carries that backpack. When it needs a variable, it first checks its own pockets, then
looks in the backpack. The backpack is the **closure**.

And it's not a photo of the variables. It's the real variables. If someone changes them, the
function sees the new value next time it looks.
:::

A **closure** is a function together with a reference to the lexical environment in which it was
created. In JavaScript **every function is a closure**, because every function keeps a link to
its outer environment. We usually only say "closure" when that link matters: when the function
runs **after** its outer function has returned.

```js
function makeGreeter(greeting) {
  return function (name) {
    return `${greeting}, ${name}!`;
  };
}

const hello = makeGreeter("Hello");
const hola = makeGreeter("Hola");

console.log(hello("Ana")); // → "Hello, Ana!"
console.log(hola("Ben"));  // → "Hola, Ben!"
```

`makeGreeter` has finished running, yet `hello` still knows `greeting`. Each call to
`makeGreeter` created a separate environment, so `hello` and `hola` have separate backpacks.

## How the environment stays alive

In Chapter 1 you saw that every function call creates an environment record, and the function
object stores an internal slot called `[[Environment]]` pointing to the environment where it
was created.

```text
makeGreeter("Hello") runs:

  +---------------------------+
  | makeGreeter env #1        |
  |  greeting : "Hello"       |<-----+
  |  outer -> Global          |      |
  +---------------------------+      |
                                     | [[Environment]]
  hello (function object) -----------+

makeGreeter("Hola") runs:

  +---------------------------+
  | makeGreeter env #2        |
  |  greeting : "Hola"        |<-----+
  +---------------------------+      |
  hola (function object) ------------+
```

When `makeGreeter` returns, its **execution context** is popped from the call stack. But its
**environment record** is an object on the heap. The garbage collector only frees things that
nothing can reach. Since `hello.[[Environment]]` still points to env #1, env #1 stays alive.

:::concept What V8 actually captures
V8 does not keep the whole environment blindly. During parsing it works out which variables are
used by inner functions. Those variables go into a heap-allocated **Context** object; all other
locals can stay on the stack and die with the frame. Important detail: **all closures created in
the same scope share one Context object.** If one inner function uses a huge array and another
uses a small number, both keep the Context alive, so the huge array lives as long as either
closure. This is a classic source of hidden memory retention.
:::

### Closures capture variables, not values

```js
function counterDemo() {
  let n = 0;
  const read = () => n;
  n = 5;
  return read;
}
console.log(counterDemo()()); // → 5, not 0
```

The closure holds a live link to the variable `n`, so it sees the final value.

## Practical uses

### 1. Private state

JavaScript has `#private` fields in classes now (Chapter 6), but closures were the original way
to hide data, and they are still the simplest.

```js
function createBankAccount(initial) {
  let balance = initial; // nobody outside can touch this directly

  return {
    deposit(amount) {
      if (amount <= 0) throw new Error("Amount must be positive");
      balance += amount;
      return balance;
    },
    withdraw(amount) {
      if (amount > balance) throw new Error("Insufficient funds");
      balance -= amount;
      return balance;
    },
    getBalance() {
      return balance;
    },
  };
}

const acct = createBankAccount(100);
acct.deposit(50);
console.log(acct.getBalance()); // → 150
console.log(acct.balance);      // → undefined (truly private)
```

### 2. Counters and factories

A **factory** is a function that builds and returns new objects or functions. Each call gets
its own closure.

```js
function makeCounter({ start = 0, step = 1 } = {}) {
  let value = start;
  return {
    next: () => (value += step),
    reset: () => (value = start),
  };
}

const a = makeCounter();
const b = makeCounter({ start: 100, step: 10 });
a.next(); a.next();
b.next();
console.log(a.next()); // → 3
console.log(b.next()); // → 120
```

### 3. `once`

Run a function only the first time it is called; later calls return the first result.

```js
function once(fn) {
  let called = false;
  let result;
  return function (...args) {
    if (!called) {
      called = true;
      result = fn.apply(this, args);
      fn = null; // let the original function be garbage collected
    }
    return result;
  };
}

const init = once(() => {
  console.log("initialising...");
  return 42;
});
console.log(init()); // → initialising...  then 42
console.log(init()); // → 42 (no log)
```

:::tip Why `fn.apply(this, args)`?
Using `apply(this, args)` forwards both the arguments **and** the `this` value. If someone
attaches `once(fn)` as a method on an object, the original function still sees the right `this`.
Chapters 3 and 4 explain `this` and `apply`.
:::

### 4. `memoize`

Cache results of a slow pure function so repeated inputs are instant.

```js
function memoize(fn) {
  const cache = new Map(); // lives in the closure
  return function (arg) {
    if (cache.has(arg)) return cache.get(arg);
    const result = fn.call(this, arg);
    cache.set(arg, result);
    return result;
  };
}

let calls = 0;
const slowSquare = (n) => { calls++; return n * n; };
const fastSquare = memoize(slowSquare);

fastSquare(9); fastSquare(9); fastSquare(9);
console.log(calls); // → 1
```

Chapter 12 builds a multi-argument memoize with custom cache keys.

### 5. The module pattern (IIFE)

Before ES modules, the **revealing module pattern** used an Immediately Invoked Function
Expression to create a private scope and return only the public API.

```js
const TodoStore = (function () {
  const todos = [];            // private
  let nextId = 1;              // private

  function add(text) {
    todos.push({ id: nextId++, text, done: false });
  }
  function toggle(id) {
    const t = todos.find((t) => t.id === id);
    if (t) t.done = !t.done;
  }
  function list() {
    return todos.map((t) => ({ ...t })); // return copies, not internals
  }

  return { add, toggle, list }; // "reveal" the public parts
})();

TodoStore.add("Learn closures");
TodoStore.toggle(1);
console.log(TodoStore.list()); // → [{ id: 1, text: "Learn closures", done: true }]
```

:::note ES modules replaced this
Today each ES module file already has its own scope; anything not `export`ed is private. The IIFE
module pattern is legacy, but you'll still see it in older codebases and bundler output.
:::

### 6. Partial application

Fix some arguments now and supply the rest later.

```js
function partial(fn, ...preset) {
  return (...later) => fn(...preset, ...later);
}

const multiply = (a, b, c) => a * b * c;
const double = partial(multiply, 2, 1);
console.log(double(21)); // → 42

const log = (level, msg) => console.log(`[${level}] ${msg}`);
const warn = partial(log, "WARN");
warn("Disk almost full"); // → [WARN] Disk almost full
```

### 7. Event handlers

Closures let each handler remember which item it belongs to.

```js
function setupButtons(items) {
  for (const item of items) {
    const btn = document.createElement("button");
    btn.textContent = item.label;
    btn.addEventListener("click", () => {
      console.log(`You picked ${item.label} (id ${item.id})`);
    });
    document.body.append(btn);
  }
}

setupButtons([
  { id: 1, label: "Red" },
  { id: 2, label: "Blue" },
]);
```

Each arrow function captures its own `item` binding (because `const` in `for...of` makes a new
binding per iteration).

### 8. Debounce

A closure holds the timer ID between calls.

```js
function debounce(fn, wait = 300) {
  let timer; // shared across calls of the returned function
  return function (...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), wait);
  };
}

const onResize = debounce(() => console.log("resized!"), 200);
window.addEventListener("resize", onResize);
```

## The loop + `var` pitfall

:::eli10 One shared whiteboard vs. many notebooks
Imagine three kids each told to "remember the number on the whiteboard and shout it later".
There is only **one** whiteboard, and by the time they shout, the teacher has written 3 on it.
All three shout "3!". If each kid had their **own notebook** with the number copied in, they'd
shout 0, 1, 2.
`var` gives one whiteboard. `let` gives each loop turn its own notebook.
:::

```js
for (var i = 0; i < 3; i++) {
  setTimeout(() => console.log(i), 0);
}
// → 3
// → 3
// → 3
```

`var i` is function-scoped (or global here). There is **one** `i`. All three arrow functions
close over the same `i`, and by the time the timers fire, the loop has finished and `i` is 3.

### Fix 1: use `let`

```js
for (let i = 0; i < 3; i++) {
  setTimeout(() => console.log(i), 0);
}
// → 0  1  2
```

:::concept Why `let` works in a for loop
The spec gives `for (let ...)` loops special treatment: on every iteration the engine creates a
**new lexical environment** and copies the current value of `i` into it (this step is called
`CreatePerIterationEnvironment`). Each closure captures a different environment, so each sees a
different `i`. The increment `i++` runs in the new environment after the copy.
:::

### Fix 2: an IIFE (the pre-ES6 way)

```js
for (var i = 0; i < 3; i++) {
  (function (j) {
    setTimeout(() => console.log(j), 0);
  })(i);
}
// → 0  1  2
```

Each IIFE call creates a new scope with its own parameter `j`.

### Fix 3: pass the value as an argument

```js
for (var i = 0; i < 3; i++) {
  setTimeout((j) => console.log(j), 0, i); // extra args go to the callback
}
// → 0  1  2
```

Or use `bind`: `setTimeout(console.log.bind(null, i), 0)`.

## Stale closures

:::eli10 An old photo in the backpack
Sometimes a function's backpack holds a variable from an **old** environment that no longer gets
updated. It's like carrying an old photo of your friend: they've changed their haircut, but your
photo still shows the old one. That's a **stale closure**.
:::

A stale closure happens when a function keeps a reference to an environment that is no longer
the "current" one. In plain JS this happens when each update creates a **new** environment
(new variable) instead of changing the old one.

```js
function createSnapshotLogger() {
  let state = { count: 0 };

  function setState(next) {
    state = next; // replaces the reference, closures holding old object won't see it
  }

  const logOld = ((captured) => () => console.log(captured.count))(state);

  setState({ count: 5 });
  logOld();                    // → 0  (captured the old object)
  console.log(state.count);    // → 5
}
createSnapshotLogger();
```

### Stale closures in React

React function components run **again on every render**. Each render is a new function call
with new `const` bindings for props and state. A callback created during render 1 closes over
render 1's values forever.

```jsx
import { useEffect, useState } from "react";

function Timer() {
  const [count, setCount] = useState(0);

  useEffect(() => {
    const id = setInterval(() => {
      // BUG: this closure was created in the first render, where count === 0
      setCount(count + 1);
    }, 1000);
    return () => clearInterval(id);
  }, []); // empty deps → effect never re-runs → closure is stuck on count = 0

  return <p>{count}</p>; // shows 1 forever
}
```

Fixes:

```jsx
// Fix A: functional update — React passes the latest value
setCount((c) => c + 1);

// Fix B: list the dependency so the effect re-subscribes with fresh values
useEffect(() => {
  const id = setInterval(() => setCount(count + 1), 1000);
  return () => clearInterval(id);
}, [count]);

// Fix C: keep the latest value in a ref (useRef) or use useEffectEvent (React 19.2)
```

:::warning Stale closures are not a React bug
React is simply following JavaScript's closure rules. Each render's closures see that render's
values. The ESLint rule `react-hooks/exhaustive-deps` exists to catch exactly this mistake.
React Volume 2 covers `useRef`, `useCallback` and `useEffectEvent` patterns in detail.
:::

## Memory implications

Closures keep their environments alive. Usually that's what you want. Problems appear when:

1. **A long-lived closure captures something big it doesn't need.**
2. **A closure is registered somewhere global and never removed** (event listeners, intervals,
   global caches).

```js
function attach() {
  const hugeData = new Array(1_000_000).fill("*"); // ~8 MB
  const button = document.getElementById("save");

  button.addEventListener("click", () => {
    console.log("clicked"); // does not use hugeData...
  });

  return () => hugeData.length; // ...but this closure does
}
```

Because both closures share one Context object, and the click listener stays registered, the
`hugeData` array stays in memory as long as the button and its listener exist.

```js
// Better: don't let long-lived closures share scope with large data
function attachBetter() {
  const button = document.getElementById("save");
  const onClick = () => console.log("clicked");
  button.addEventListener("click", onClick);
  return () => button.removeEventListener("click", onClick); // allow cleanup
}
```

:::tip Closure memory checklist
- Remove event listeners and clear intervals when done (or use `AbortController` signals).
- Null out big references you no longer need (`fn = null` in `once`).
- Don't create long-lived closures inside functions that also hold big temporary data.
- Use Chrome DevTools heap snapshots: look for `(closure)` and `system / Context` entries
  retaining large objects (Chapter 13).
:::

## Closures and performance

Creating a closure is cheap but not free: each creation allocates a function object (and maybe
a Context). Creating thousands per frame in hot loops can add GC pressure. In React, a new
inline arrow per render is normally fine; only memoize (`useCallback`) when the function
identity actually matters (a memoized child or an effect dependency).

## Output-prediction workout

Try each one before reading the answer.

```js
// Snippet 1
let x = 1;
function f() { console.log(x); }
x = 2;
f();
```

Answer: `2`. The closure reads the live variable.

```js
// Snippet 2
function outer() {
  let n = 0;
  return { inc: () => ++n, get: () => n };
}
const o1 = outer();
const o2 = outer();
o1.inc(); o1.inc(); o2.inc();
console.log(o1.get(), o2.get());
```

Answer: `2 1`. Each `outer()` call has its own `n`.

```js
// Snippet 3
const fns = [];
for (var i = 0; i < 3; i++) fns.push(() => i * 10);
console.log(fns.map((f) => f()));
```

Answer: `[30, 30, 30]`. One shared `i`, which ends at 3.

```js
// Snippet 4
const fns2 = [];
for (let i = 0; i < 3; i++) {
  fns2.push(() => i);
  i++;
}
console.log(fns2.map((f) => f()));
```

Answer: `[1, 3]`. Iteration 1: `i` starts 0, pushed closure, then `i++` makes this iteration's
`i` 1. The loop copies 1 to a new environment and `i++` → 2. Iteration 2: closure pushed,
`i++` makes it 3. Loop copies 3, `i++` → 4, stops. Closures see 1 and 3.

```js
// Snippet 5
function make() {
  var a = 1;
  function get() { return a; }
  a = 10;
  var a;          // redeclaration does nothing
  return get;
}
console.log(make()());
```

Answer: `10`.

```js
// Snippet 6
let count = 0;
const inc = (() => {
  let count = 100;
  return () => ++count;
})();
inc(); inc();
console.log(count, inc());
```

Answer: `0 103`. The inner `count` shadows the outer one.

## Practice

:::question Q1. In one sentence, what is a closure?
**Answer:** A closure is a function bundled with a live reference to the lexical environment it
was created in, so it can read and update those variables even after the outer function has
returned.
:::

:::question Q2. Do closures capture values or variables?
**Answer:** Variables (bindings). The closure holds a reference to the environment record, so it
always sees the current value of the variable, not a copy taken when the closure was made.
:::

:::question Q3. Why does `for (var i...)` with `setTimeout` print the same number, but `let` doesn't?
**Answer:** `var` creates one binding for the whole function, shared by every callback, which ends
at its final value. `for (let ...)` creates a fresh lexical environment per iteration and copies
the value in, so each callback captures its own `i`.
:::

:::question Q4. What is a stale closure and how do you fix it in a React `setInterval` effect?
**Answer:** A stale closure is a function holding variables from an old render or scope that
are no longer current. In React, an interval created in an effect with `[]` deps sees the first
render's state forever. Fix with a functional update (`setCount(c => c + 1)`), by adding the
value to the dependency array, by reading from a ref, or with `useEffectEvent`.
:::

:::question Q5. Can closures cause memory leaks? Give an example.
**Answer:** Yes, when a long-lived closure (an event listener, an interval, a cached callback)
keeps a large environment alive. Example: an interval callback that references a huge array
and is never cleared keeps the array in memory forever. In V8, sibling closures share one
Context, so even a closure that doesn't use the big data can keep it alive.
:::

:::question Q6. What does this print?
```js
var name = "global";
const obj = {
  name: "obj",
  regular() { return () => this.name; },
};
const getName = obj.regular();
console.log(getName());
```

**Answer:** `"obj"`. The arrow function has no own `this`; it closes over `this` of `regular`,
which was called as `obj.regular()`, so `this` is `obj`. (Closures capture `this` too when you
use arrows.)
:::

:::question Q7. What does this print?
```js
function createFns() {
  const result = [];
  for (var i = 0; i < 3; i++) {
    let j = i;
    result.push(() => j);
  }
  return result;
}
console.log(createFns().map((f) => f()));
```

**Answer:** `[0, 1, 2]`. `let j` is block-scoped, so each iteration's block gets its own `j`
holding the value of `i` at that moment.
:::

:::exercise Build `memoizeLast`
Write `memoizeLast(fn)` that caches only the **last** call: if called again with the same
arguments (compared with `Object.is`), return the cached result. This is how React's
`useMemo` and Reselect's default memoize behave.

**Solution**

```js
function memoizeLast(fn) {
  let lastArgs = null;
  let lastResult;
  return function (...args) {
    const same =
      lastArgs !== null &&
      lastArgs.length === args.length &&
      args.every((a, i) => Object.is(a, lastArgs[i]));
    if (same) return lastResult;
    lastArgs = args;
    lastResult = fn.apply(this, args);
    return lastResult;
  };
}

let runs = 0;
const add = memoizeLast((a, b) => { runs++; return a + b; });
add(1, 2); add(1, 2); add(2, 3); add(2, 3);
console.log(runs); // → 2
```

Why it works: `lastArgs` and `lastResult` live in the closure and persist between calls. Only a
single entry is stored, so memory never grows.
:::

:::exercise Rate limiter with closures
Write `rateLimit(fn, limit, intervalMs)` that allows at most `limit` calls per `intervalMs`.
Extra calls return `undefined` and are ignored.

**Solution**

```js
function rateLimit(fn, limit, intervalMs) {
  let calls = [];
  return function (...args) {
    const now = Date.now();
    calls = calls.filter((t) => now - t < intervalMs); // drop old timestamps
    if (calls.length >= limit) return undefined;
    calls.push(now);
    return fn.apply(this, args);
  };
}

const ping = rateLimit(() => "pong", 2, 1000);
console.log(ping(), ping(), ping()); // → pong pong undefined
```

Why it works: the `calls` array in the closure remembers recent timestamps across invocations,
giving a sliding window.
:::

:::exercise Private counter with history and undo
Create `createCounter()` returning `{ inc, dec, undo, value }`. `undo` reverts the last change.
History must not be reachable from outside.

**Solution**

```js
function createCounter() {
  let value = 0;
  const history = [];

  const change = (delta) => {
    history.push(value);
    value += delta;
    return value;
  };

  return {
    inc: () => change(1),
    dec: () => change(-1),
    undo() {
      if (history.length) value = history.pop();
      return value;
    },
    value: () => value,
  };
}

const c = createCounter();
c.inc(); c.inc(); c.dec();
console.log(c.value()); // → 1
c.undo();
console.log(c.value()); // → 2
console.log(c.history); // → undefined
```

Why it works: `value` and `history` are locals of `createCounter`; only the returned methods
close over them, giving true privacy.
:::

:::remember
- A closure = function + live link to the environment where it was **created**.
- Closures capture **variables**, not snapshots of values.
- An outer function's environment survives its return as long as some closure references it.
- Use closures for private state, factories, `once`, `memoize`, debounce, partial application
  and per-item event handlers.
- `var` in loops shares one binding; `let` creates a new binding per iteration.
- **Stale closures** see old values; in React, use functional updates, correct deps, refs or
  `useEffectEvent`.
- Long-lived closures can retain large memory; clean up listeners and timers.
:::
