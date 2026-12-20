# Functional Programming in JavaScript

:::goals
- Understand **pure functions**, **side effects** and why they matter for React and Redux
- Treat functions as **first-class values** and write **higher-order functions**
- Think in `map`, `filter` and `reduce` (and implement `map` and `filter` with `reduce`)
- Implement **currying** for any arity, and use **partial application**
- Implement **compose** and **pipe**, and write in **point-free** style
- Build a production-quality **memoize** with custom cache keys
- See how function composition shows up in React (higher-order components, middleware)
:::

## What is functional programming?

:::eli10 Juice machines on a conveyor belt
Imagine a juice factory. Each machine does one job: one washes fruit, one peels it, one squeezes
it. Each machine takes something in and gives something out, and it never messes with other
machines or the factory walls. You can line machines up in any order to build a new recipe.

Functional programming is building programs like that factory: small machines (functions) that
take input, give output, and don't touch anything else.
:::

Functional programming (FP) is a style built on a few ideas:

1. **Pure functions**: same input → same output, no side effects.
2. **Immutability**: don't change data; create new data (Chapter 8).
3. **Functions as values**: pass them around, return them, store them.
4. **Composition**: build big behaviour by combining small functions.
5. **Declarative code**: say **what** you want (`filter` adults) rather than **how** (loop,
   index, push).

JavaScript is multi-paradigm: you can mix FP with OOP. React and Redux lean heavily on FP ideas.

## Pure functions

A function is **pure** if:

1. It always returns the same output for the same input (**deterministic**).
2. It has **no side effects**: it doesn't modify anything outside itself or depend on mutable
   outside state.

```js
// Pure
const add = (a, b) => a + b;
const fullName = (user) => `${user.first} ${user.last}`;
const withTax = (price, rate) => price * (1 + rate);

// Impure
let total = 0;
const addToTotal = (n) => (total += n);         // modifies outside state
const now = () => Date.now();                   // different output each call
const random = () => Math.random();             // non-deterministic
const addItem = (cart, item) => { cart.push(item); return cart; }; // mutates input
const log = (msg) => console.log(msg);          // I/O is a side effect
```

### Side effects

A **side effect** is anything a function does besides computing its return value:

- Mutating arguments or outer variables
- Network requests, reading/writing storage, DOM changes
- Logging, timers, random numbers, reading the current time
- Throwing exceptions (debated, but they break referential transparency)

Side effects aren't bad: a program with no side effects does nothing useful. The FP approach is
to **push them to the edges**: keep the core logic pure, and do effects in a few clear places.

:::tip Why purity matters in React and Redux
- **Redux reducers must be pure**: same state + action → same next state. That enables time-travel
  debugging, replay, and predictable tests.
- **React components should be pure** during render: same props/state → same JSX. React 19
  Strict Mode renders twice in development to catch impurity. Side effects go in event handlers
  or `useEffect`.
- Pure functions are trivially **testable** (no mocks) and **memoizable** (safe to cache).
:::

### Referential transparency

A pure call can be replaced by its result without changing the program. `add(2, 3)` can always
be swapped for `5`. That's what lets React's compiler and `useMemo` skip work safely.

## First-class and higher-order functions

:::eli10 Functions are like toys you can pass around
In JavaScript, a function is a value like a number or a toy. You can put it in a box (a
variable), hand it to a friend (an argument), or get one back as a present (a return value).
A function that takes or gives back other functions is called a **higher-order function**.
:::

```js
// Stored in variables and data structures
const shout = (s) => s.toUpperCase();
const ops = { shout, whisper: (s) => s.toLowerCase() };

// Passed as arguments
const applyTwice = (fn, x) => fn(fn(x));
console.log(applyTwice((n) => n * 3, 2)); // → 18

// Returned from functions
const multiplier = (factor) => (n) => n * factor;
const triple = multiplier(3);
console.log(triple(7)); // → 21
```

Built-in higher-order functions you use daily: `map`, `filter`, `reduce`, `sort`, `forEach`,
`find`, `some`, `every`, `setTimeout`, `addEventListener`, `Promise.then`.

## Thinking in map, filter, reduce

```js
const orders = [
  { id: 1, customer: "ana", total: 120, status: "paid" },
  { id: 2, customer: "ben", total: 80, status: "pending" },
  { id: 3, customer: "ana", total: 45, status: "paid" },
  { id: 4, customer: "cai", total: 300, status: "paid" },
];

// Imperative
let paidTotal = 0;
for (let i = 0; i < orders.length; i++) {
  if (orders[i].status === "paid") paidTotal += orders[i].total;
}

// Declarative
const paidTotal2 = orders
  .filter((o) => o.status === "paid")
  .map((o) => o.total)
  .reduce((sum, t) => sum + t, 0);

console.log(paidTotal, paidTotal2); // → 465 465
```

| Method | Input → Output | Think of it as |
|--------|---------------|----------------|
| `map` | n items → n items | "transform each" |
| `filter` | n items → ≤ n items | "keep some" |
| `reduce` | n items → 1 value (any shape) | "fold into one" |

### `reduce` is the most general

Everything else can be written with `reduce`.

```js
const mapWithReduce = (arr, fn) =>
  arr.reduce((acc, x, i) => { acc.push(fn(x, i)); return acc; }, []);

const filterWithReduce = (arr, pred) =>
  arr.reduce((acc, x, i) => (pred(x, i) ? (acc.push(x), acc) : acc), []);

// Group spend per customer
const spendByCustomer = orders.reduce((acc, o) => {
  acc[o.customer] = (acc[o.customer] ?? 0) + o.total;
  return acc;
}, {});

console.log(mapWithReduce([1, 2], (x) => x * 10)); // → [10, 20]
console.log(filterWithReduce([1, 2, 3, 4], (x) => x % 2 === 0)); // → [2, 4]
console.log(spendByCustomer); // → { ana: 165, ben: 80, cai: 300 }
```

:::warning Mutating the accumulator
Pushing into the accumulator inside `reduce` is a **local** mutation of an object you created,
so the function as a whole stays pure. Mutating the **input** array or outer variables inside
`map`/`reduce` is the real bug to avoid. Also avoid `acc = { ...acc, [k]: v }` in large reduces:
copying the accumulator each step makes it O(n²).
:::

### Implement `Array.prototype.map` properly

```js
Array.prototype.myMap = function (callback, thisArg) {
  if (typeof callback !== "function") throw new TypeError(`${callback} is not a function`);
  const result = new Array(this.length);
  for (let i = 0; i < this.length; i++) {
    if (i in this) result[i] = callback.call(thisArg, this[i], i, this); // skip holes
  }
  return result;
};

console.log([1, , 3].myMap((x) => x * 2)); // → [2, <1 empty item>, 6]
```

## Currying

:::eli10 Ordering a sandwich step by step
A normal function is like ordering a sandwich all at once: "bread, cheese, tomato!". A curried
function lets you order one thing at a time: "bread" → the worker remembers it and waits →
"cheese" → remembers and waits → "tomato" → here's your sandwich. You can even stop after
"bread, cheese" and come back later to make several sandwiches with different fillings.
:::

**Currying** turns a function of N arguments into a chain of N functions that each take one
argument: `f(a, b, c)` → `f(a)(b)(c)`.

```js
const addThree = (a) => (b) => (c) => a + b + c;
console.log(addThree(1)(2)(3)); // → 6

const add1 = addThree(1);
const add1and2 = add1(2);
console.log(add1and2(10)); // → 13
```

### Implementing `curry` for any arity

A practical `curry` collects arguments until it has `fn.length` of them. It allows several at
a time: `f(a)(b, c)` or `f(a, b)(c)`.

```js
function curry(fn, arity = fn.length) {
  return function curried(...args) {
    if (args.length >= arity) {
      return fn.apply(this, args);
    }
    return function (...more) {
      return curried.apply(this, [...args, ...more]);
    };
  };
}

const volume = (l, w, h) => l * w * h;
const curriedVolume = curry(volume);

console.log(curriedVolume(2)(3)(4)); // → 24
console.log(curriedVolume(2, 3)(4)); // → 24
console.log(curriedVolume(2)(3, 4)); // → 24
console.log(curriedVolume(2, 3, 4)); // → 24
```

:::warning `fn.length` gotchas
`length` counts parameters **before** the first default value or rest parameter.
`((a, b = 1) => {}).length` is `1`, and `((...args) => {}).length` is `0`. For such functions,
pass the arity explicitly: `curry(fn, 3)`.
:::

### Infinite currying: `sum(1)(2)(3)()`

A classic puzzle: keep accepting arguments until called with no arguments.

```js
function sum(a) {
  return function next(b) {
    if (b === undefined) return a;
    return sum(a + b);
  };
}
console.log(sum(1)(2)(3)(4)()); // → 10

// Variant: works with valueOf, so the result is usable as a number directly
function sumAuto(...initial) {
  let total = initial.reduce((s, n) => s + n, 0);
  const fn = (...more) => { total += more.reduce((s, n) => s + n, 0); return fn; };
  fn.valueOf = () => total;
  return fn;
}
console.log(+sumAuto(1)(2, 3)(4)); // → 10
```

### Why curry?

- **Reusable specialised functions**: `const isAdult = curry(gte)(18)`.
- **Better composition**: `pipe` and `compose` need single-argument functions; curried functions
  slot right in.
- **Configuration first, data last**: libraries like Ramda put data last so you can
  pre-configure functions and apply them to data later.

```js
const prop = curry((key, obj) => obj[key]);
const filterBy = curry((pred, arr) => arr.filter(pred));
const mapBy = curry((fn, arr) => arr.map(fn));

const getNames = mapBy(prop("name"));
const onlyActive = filterBy(prop("active"));

const users = [
  { name: "Ana", active: true },
  { name: "Ben", active: false },
];
console.log(getNames(onlyActive(users))); // → ["Ana"]
```

## Partial application

**Partial application** fixes some arguments and returns a function waiting for the rest
(you saw `bind` and `partial` in Chapters 2 and 4). Currying is one way to get it, but the
difference matters:

| | Currying | Partial application |
|---|---|---|
| Result | Chain of unary functions | One function taking the remaining args |
| Example | `f(a)(b)(c)` | `partial(f, a)(b, c)` |
| How many args fixed | One at a time | Any number at once |

```js
const partial = (fn, ...preset) => (...rest) => fn(...preset, ...rest);

// Placeholder support: partial(fn, _, 2) fixes the 2nd argument
const _ = Symbol("placeholder");
const partialWithHoles = (fn, ...preset) => (...rest) => {
  const args = preset.map((a) => (a === _ ? rest.shift() : a));
  return fn(...args, ...rest);
};

const divide = (a, b) => a / b;
const halve = partialWithHoles(divide, _, 2);
console.log(halve(10)); // → 5
```

## Compose and pipe

:::eli10 Connecting pipes
Imagine water flowing through a series of pipes, each one changing it a little (filter, heat,
add flavour). `pipe` connects functions left-to-right in the order water flows. `compose`
connects them right-to-left, like the way maths writes `f(g(x))`.
:::

```js
const compose = (...fns) => (x) => fns.reduceRight((acc, fn) => fn(acc), x);
const pipe = (...fns) => (x) => fns.reduce((acc, fn) => fn(acc), x);

const trim = (s) => s.trim();
const lower = (s) => s.toLowerCase();
const slugify = (s) => s.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const toSlug = pipe(trim, lower, slugify);
const toSlug2 = compose(slugify, lower, trim); // same thing, reversed order

console.log(toSlug("  Hello World! JS Rocks  ")); // → "hello-world-js-rocks"
console.log(toSlug2("  Hello World! JS Rocks  ")); // → "hello-world-js-rocks"
```

```mermaid
flowchart LR
  A["raw text: Hello World! with spaces"] --> B["trim"]
  B --> C["lower"]
  C --> D["slugify"]
  D --> E["slug: hello-world"]
```

### Multi-argument first function and async pipes

```js
// First function may take several args; the rest are unary
const pipeN = (first, ...rest) => (...args) =>
  rest.reduce((acc, fn) => fn(acc), first(...args));
const addThenDouble = pipeN((a, b) => a + b, (x) => x * 2);
console.log(addThenDouble(3, 4)); // → 14

// Async pipe: each step may return a promise
const pipeAsync = (...fns) => (x) =>
  fns.reduce((p, fn) => p.then(fn), Promise.resolve(x));

const fetchUser = async (id) => ({ id, name: "ana" });
const capitalize = (u) => ({ ...u, name: u.name[0].toUpperCase() + u.name.slice(1) });
pipeAsync(fetchUser, capitalize, (u) => u.name)(1).then(console.log); // → "Ana"
```

:::concept Redux uses compose
Redux's `compose` is exactly `(...fns) => fns.reduce((a, b) => (...args) => a(b(...args)))`.
`applyMiddleware` composes middleware: each one has the curried shape
`store => next => action => ...`. That's currying **and** composition together: `next` is the
next middleware in the chain. The Redux volume walks through it in detail.
:::

```js
// A taste: Redux-style middleware chain
const logger = (store) => (next) => (action) => {
  console.log("dispatching", action.type);
  return next(action);
};
const stamp = (store) => (next) => (action) => next({ ...action, at: 123 });

const reducer = (action) => console.log("reduced", action);
const store = {};
const chain = [logger, stamp].map((mw) => mw(store));
const dispatch = chain.reduceRight((next, mw) => mw(next), reducer);

dispatch({ type: "ADD" });
// → "dispatching ADD"
// → "reduced { type: 'ADD', at: 123 }"
```

## Point-free style

**Point-free** (tacit) style defines functions without mentioning their arguments.

```js
// Pointed
const getActiveNames = (users) => users.filter((u) => u.active).map((u) => u.name);

// Point-free, using the curried helpers from above
const getActiveNamesPF = pipe(filterBy(prop("active")), mapBy(prop("name")));

console.log(getActiveNamesPF(users)); // → ["Ana"]
```

:::warning Point-free pitfall: `parseInt` with `map`
`["1", "2", "3"].map(parseInt)` gives `[1, NaN, NaN]`, because `map` passes `(value, index)`
and `parseInt` treats the index as a radix. Point-free only works when arities match. Use
`.map(Number)` or `.map((s) => parseInt(s, 10))`. Chapter 14 explains this in detail.
:::

:::tip Use point-free in moderation
It reads well for short pipelines of well-named functions. Long point-free chains with
`flip`, `converge` and `useWith` quickly become puzzles for your teammates. Clarity beats
cleverness.
:::

## Memoization

:::eli10 Writing answers on a sticky note
If your teacher asks "what's 37 × 43?" you work it out once and write the answer on a sticky
note. Next time they ask the same question, you just read the note. Memoization is a function
that keeps sticky notes of its past answers.
:::

Memoization only works safely for **pure** functions: if output depended on something else,
the cached answer could be wrong.

### A full-featured memoize

```js
function memoize(fn, options = {}) {
  const { key = (...args) => JSON.stringify(args), maxSize = Infinity } = options;
  const cache = new Map();

  function memoized(...args) {
    const k = key(...args);
    if (cache.has(k)) {
      const value = cache.get(k);
      cache.delete(k);     // refresh LRU position
      cache.set(k, value);
      return value;
    }
    const result = fn.apply(this, args);
    cache.set(k, result);
    if (cache.size > maxSize) cache.delete(cache.keys().next().value); // evict oldest
    return result;
  }

  memoized.cache = cache;
  memoized.clear = () => cache.clear();
  return memoized;
}

let runs = 0;
const slowDistance = (a, b) => { runs++; return Math.hypot(a.x - b.x, a.y - b.y); };
const distance = memoize(slowDistance, {
  key: (a, b) => `${a.x},${a.y}|${b.x},${b.y}`, // custom, cheaper than JSON
  maxSize: 100,
});

distance({ x: 0, y: 0 }, { x: 3, y: 4 });
distance({ x: 0, y: 0 }, { x: 3, y: 4 });
console.log(runs, distance.cache.size); // → 1 1
```

:::concept Choosing a cache key
- `JSON.stringify(args)`: simple; fails for functions, `undefined`, cyclic objects, and is slow
  for large inputs. `{a:1,b:2}` and `{b:2,a:1}` produce different keys.
- **Primitive single arg**: use the arg directly as a Map key.
- **Object identity**: use a `WeakMap` (Chapter 10), ideal with immutable state.
- **Multiple object args**: nested WeakMaps (a trie keyed by each argument), like React's
  internal `cache()` for Server Components.
:::

### Memoizing recursive functions

```js
const fib = memoize((n) => (n < 2 ? n : fib(n - 1) + fib(n - 2)), { key: (n) => n });
console.log(fib(90)); // → 2880067194370816000 (instant; naive version would take years)
```

It works because the recursive calls go through the memoized `fib` variable.

### Memoization in React and Redux

- `useMemo(fn, deps)` caches **one** value per component, keyed by deps (reference equality).
- `React.memo(Component)` skips re-rendering if props are shallowly equal.
- Reselect's `createSelector` memoizes derived data from Redux state (Reselect 5 uses
  a WeakMap-based `weakMapMemoize` by default).
- The **React Compiler** (stable in 2025) auto-memoizes components and hooks, but only works
  correctly if your components are pure.

## Function composition in React: HOCs preview

A **higher-order component** (HOC) is a higher-order function for components: it takes a
component and returns a new one with extra behaviour.

```jsx
// withLoading: shows a spinner while `isLoading` is true
const withLoading = (Component) =>
  function WithLoading({ isLoading, ...props }) {
    return isLoading ? <p>Loading...</p> : <Component {...props} />;
  };

// withLogger: logs renders
const withLogger = (Component) =>
  function WithLogger(props) {
    console.log(`render ${Component.name}`, props);
    return <Component {...props} />;
  };

function UserList({ users }) {
  return <ul>{users.map((u) => <li key={u.id}>{u.name}</li>)}</ul>;
}

// Compose HOCs just like functions
const EnhancedUserList = compose(withLogger, withLoading)(UserList);
// <EnhancedUserList isLoading={false} users={[{ id: 1, name: "Ana" }]} />
```

:::note HOCs today
HOCs were the main reuse pattern before hooks (React 16.8). Today **custom hooks** are usually
preferred for sharing logic, and HOCs remain for cross-cutting wrappers (auth guards, error
boundaries, analytics). React Volume 3 covers both patterns.
:::

## Practice

:::question Q1. What makes a function pure?
**Answer:** It always returns the same output for the same inputs and has no side effects: it
doesn't mutate arguments or outer state, and doesn't perform I/O, read time/random values, or
depend on mutable external variables.
:::

:::question Q2. What's the difference between currying and partial application?
**Answer:** Currying transforms an n-ary function into a chain of unary functions
`f(a)(b)(c)`. Partial application fixes any number of arguments at once and returns one function
expecting the rest. A curried function makes partial application easy, but they're different
transformations.
:::

:::question Q3. What's the difference between `compose` and `pipe`?
**Answer:** Both chain functions so each output feeds the next input. `pipe(f, g, h)(x)` runs
left to right: `h(g(f(x)))`. `compose(f, g, h)(x)` runs right to left: `f(g(h(x)))`, matching
mathematical notation.
:::

:::question Q4. What does this print?
```js
const curry = (fn) => function c(...a) {
  return a.length >= fn.length ? fn(...a) : (...b) => c(...a, ...b);
};
const f = curry((a, b = 2, c) => [a, b, c]);
console.log(f(1));
```

**Answer:** `[1, 2, undefined]`. `fn.length` is `1` (parameters before the first default), so
one argument is enough to call the function.
:::

:::question Q5. Why must a memoized function be pure?
**Answer:** Memoization returns a stored result instead of re-running the function. If the
function depended on external state, time or randomness, or performed side effects, the cached
result would be wrong or the side effects would be skipped.
:::

:::question Q6. Why are Redux reducers required to be pure?
**Answer:** Redux relies on `(state, action) => newState` being deterministic and free of side
effects: it enables time-travel debugging, action replay, hot reloading, predictable tests, and
change detection by reference. Side effects go in middleware (thunks, listeners, sagas).
:::

:::question Q7. What does this print?
```js
const pipe = (...fns) => (x) => fns.reduce((v, f) => f(v), x);
const result = pipe((x) => x + 1, (x) => x * 2, String, (s) => s.padStart(4, "0"))(4);
console.log(result);
```

**Answer:** `"0010"`. 4 + 1 = 5, × 2 = 10, `String(10)` = `"10"`, padded to `"0010"`.
:::

:::exercise Implement `debounce` and `throttle` as higher-order functions
Write `throttle(fn, ms)` that runs `fn` at most once per `ms` (leading call runs immediately,
and the last call in a burst runs at the end).

**Solution**

```js
function throttle(fn, ms) {
  let lastRun = 0;
  let timer = null;
  let pendingArgs = null;
  let pendingThis = null;

  return function throttled(...args) {
    const now = Date.now();
    const remaining = ms - (now - lastRun);

    if (remaining <= 0) {
      clearTimeout(timer);
      timer = null;
      lastRun = now;
      fn.apply(this, args);
    } else {
      pendingArgs = args;      // remember the latest call
      pendingThis = this;
      if (!timer) {
        timer = setTimeout(() => {
          lastRun = Date.now();
          timer = null;
          fn.apply(pendingThis, pendingArgs);
        }, remaining);
      }
    }
  };
}

const onScroll = throttle((y) => console.log("scroll at", y), 100);
onScroll(1); // → runs immediately: "scroll at 1"
onScroll(2); // queued
onScroll(3); // replaces queued args → ~100ms later: "scroll at 3"
```

Why it works: the closure remembers the last run time and the most recent pending call; a
single timer guarantees the trailing call happens with the newest arguments.
:::

:::exercise Write `curry` with placeholder support
Extend `curry` so `_` can skip positions: `curried(_, 2)(1)` is the same as `curried(1, 2)`.

**Solution**

```js
const _ = Symbol("_");

function curryP(fn, arity = fn.length) {
  return function curried(...args) {
    const complete =
      args.length >= arity && args.slice(0, arity).every((a) => a !== _);
    if (complete) return fn.apply(this, args);

    return (...next) => {
      const merged = args.map((a) => (a === _ && next.length ? next.shift() : a));
      return curried.apply(this, [...merged, ...next]);
    };
  };
}

const sub = curryP((a, b, c) => a - b - c);
console.log(sub(10, 2, 3));      // → 5
console.log(sub(_, 2)(10)(3));   // → 5
console.log(sub(_, _, 3)(10, 2)); // → 5
```

Why it works: each new batch of arguments first fills placeholder holes left to right, then the
rest are appended. The function runs once the first `arity` arguments contain no placeholders.
:::

:::exercise Build a data pipeline with pipe and curried helpers
Given a list of products, produce the names of the 3 cheapest in-stock items, uppercased, using
only `pipe` and small curried helpers.

**Solution**

```js
const pipe = (...fns) => (x) => fns.reduce((v, f) => f(v), x);
const filter = (pred) => (arr) => arr.filter(pred);
const map = (fn) => (arr) => arr.map(fn);
const sortBy = (fn) => (arr) => arr.toSorted((a, b) => fn(a) - fn(b));
const take = (n) => (arr) => arr.slice(0, n);
const prop = (k) => (o) => o[k];

const cheapestInStock = pipe(
  filter(prop("inStock")),
  sortBy(prop("price")),
  take(3),
  map(prop("name")),
  map((s) => s.toUpperCase())
);

const products = [
  { name: "lamp", price: 30, inStock: true },
  { name: "desk", price: 200, inStock: true },
  { name: "pen", price: 2, inStock: false },
  { name: "mug", price: 8, inStock: true },
  { name: "book", price: 15, inStock: true },
];

console.log(cheapestInStock(products)); // → ["MUG", "BOOK", "LAMP"]
```

Why it works: every helper is configured first and receives data last, so each becomes a
unary function that `pipe` can chain. `toSorted` keeps the input array untouched.
:::

:::remember
- Pure functions: same input → same output, no side effects. Reducers and React renders must
  be pure.
- Push side effects to the edges (handlers, effects, middleware).
- Functions are values; higher-order functions take or return functions.
- `map` transforms, `filter` selects, `reduce` folds; `reduce` can implement the others.
- Currying: `f(a, b, c)` → `f(a)(b)(c)`; watch `fn.length` with defaults and rest params.
- `pipe` runs left → right, `compose` right → left; Redux middleware uses both currying and
  composition.
- Memoize only pure functions; choose cache keys carefully (Map, WeakMap, custom key).
- HOCs are function composition for components; custom hooks usually replace them today.
:::
