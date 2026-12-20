# Classic Utilities & Polyfills

:::goals
- Implement the array methods `map`, `filter`, `reduce`, `forEach` and `flat` exactly like the spec
- Recreate `call`, `apply` and `bind`
- Build function utilities: debounce, throttle, memoize, once, curry, compose and pipe
- Write object utilities: `deepClone`, `deepEqual`, `get`, `set`, flatten/unflatten keys
- Build data structures: an `EventEmitter` and an LRU cache
- Write timing helpers (`sleep`, `setInterval` from `setTimeout`) and collection helpers
  (`chunk`, `groupBy`, `uniqueBy`)
:::

:::eli10 Taking the toy apart
You've used these tools a thousand times: `map`, `debounce`, `bind`. Now you'll open them up and
build each one yourself, like taking apart a toy car to see how the wheels turn. After this, no
library function is a black box.
:::

Every snippet in this chapter was run against Node.js with `node:assert` tests. Polyfills here
are named `myMap`, `myBind`, etc. so they don't overwrite built-ins.

:::warning Don't patch built-in prototypes in real code
Adding methods to `Array.prototype` in an app can clash with future standard methods (this is
literally why `Array.prototype.flatten` had to be renamed to `flat` — the "smooshgate" incident
with MooTools). Do it for learning; in production use standalone functions or `core-js`.
:::

## Array Methods

### `map`

```js
Array.prototype.myMap = function (callback, thisArg) {
  if (typeof callback !== 'function') {
    throw new TypeError(`${callback} is not a function`);
  }
  const O = Object(this);          // works on array-likes too
  const len = O.length >>> 0;      // length read ONCE, converted to uint32
  const result = new Array(len);
  for (let i = 0; i < len; i++) {
    if (i in O) {                  // skip holes in sparse arrays, like native
      result[i] = callback.call(thisArg, O[i], i, O);
    }
  }
  return result;
};

[1, 2, 3].myMap((x) => x * 2);         // → [2, 4, 6]
[1, , 3].myMap((x) => x * 2);          // → [2, <1 empty item>, 6]
Array.prototype.myMap.call('ab', (c) => c.toUpperCase()); // → ['A', 'B']
```

:::concept Spec details that separate good polyfills from naive ones
- The callback gets **three** arguments: `(element, index, array)`.
- `thisArg` becomes `this` inside a non-arrow callback.
- Length is read **once** up front: elements pushed during iteration are not visited.
- **Holes** (`[1, , 3]`) are skipped, checked with `i in O`.
These are why `['1', '2', '3'].map(parseInt)` gives `[1, NaN, NaN]`: `parseInt` receives the
index as its radix.
:::

### `filter` and `forEach`

```js
Array.prototype.myFilter = function (callback, thisArg) {
  if (typeof callback !== 'function') {
    throw new TypeError(`${callback} is not a function`);
  }
  const O = Object(this);
  const len = O.length >>> 0;
  const result = [];
  for (let i = 0; i < len; i++) {
    if (i in O && callback.call(thisArg, O[i], i, O)) result.push(O[i]);
  }
  return result;
};

Array.prototype.myForEach = function (callback, thisArg) {
  if (typeof callback !== 'function') {
    throw new TypeError(`${callback} is not a function`);
  }
  const O = Object(this);
  const len = O.length >>> 0;
  for (let i = 0; i < len; i++) {
    if (i in O) callback.call(thisArg, O[i], i, O);
  }
  // returns undefined — that's why forEach can't be chained (or awaited)
};

[1, 2, 3, 4].myFilter((x) => x % 2);  // → [1, 3]
```

### `reduce`

The tricky part is the **initial value**: you must distinguish "not passed" from "passed
`undefined`", so use rest parameters and check the count.

```js
Array.prototype.myReduce = function (callback, ...init) {
  if (typeof callback !== 'function') {
    throw new TypeError(`${callback} is not a function`);
  }
  const O = Object(this);
  const len = O.length >>> 0;
  let i = 0;
  let acc;

  if (init.length > 0) {
    acc = init[0];
  } else {
    while (i < len && !(i in O)) i++;            // find first real element
    if (i >= len) throw new TypeError('Reduce of empty array with no initial value');
    acc = O[i++];
  }
  for (; i < len; i++) {
    if (i in O) acc = callback(acc, O[i], i, O);
  }
  return acc;
};

[1, 2, 3].myReduce((a, b) => a + b);       // → 6
[1, 2, 3].myReduce((a, b) => a + b, 10);   // → 16
[].myReduce((a, b) => a + b, 0);           // → 0
[].myReduce((a, b) => a + b);              // TypeError
```

:::tip Always pass an initial value
Without one, `reduce` on an empty array throws, and the first callback call gets a different
shape of arguments. `items.reduce((sum, x) => sum + x.price, 0)` is the safe habit.
:::

### `flat` and flatten with depth

```js
Array.prototype.myFlat = function (depth = 1) {
  const result = [];
  (function flatten(arr, d) {
    for (let i = 0; i < arr.length; i++) {
      if (!(i in arr)) continue;                 // flat() removes holes
      const item = arr[i];
      if (Array.isArray(item) && d > 0) flatten(item, d - 1);
      else result.push(item);
    }
  })(this, Math.floor(depth) || 0);
  return result;
};

const nested = [1, [2, [3, [4]]]];
nested.myFlat();          // → [1, 2, [3, [4]]]
nested.myFlat(2);         // → [1, 2, 3, [4]]
nested.myFlat(Infinity);  // → [1, 2, 3, 4]
```

An **iterative** version avoids stack overflow on extremely deep arrays:

```js
function flattenDeep(arr) {
  const stack = [...arr];
  const out = [];
  while (stack.length) {
    const next = stack.pop();
    if (Array.isArray(next)) stack.push(...next);   // unpack onto the stack
    else out.push(next);
  }
  return out.reverse();                             // we built it backwards
}

flattenDeep([1, [2, [3, [4]], 5]]); // → [1, 2, 3, 4, 5]
```

## `call`, `apply`, `bind`

Volume 2 explained `this` binding; here's the short implementation of each.

```js
Function.prototype.myCall = function (thisArg, ...args) {
  const ctx = thisArg == null ? globalThis : Object(thisArg); // box primitives
  const key = Symbol('fn');            // unique key: no clash with existing props
  ctx[key] = this;                     // `this` is the function being called
  try {
    return ctx[key](...args);          // called as a method → this === ctx
  } finally {
    delete ctx[key];
  }
};

Function.prototype.myApply = function (thisArg, args = []) {
  return this.myCall(thisArg, ...(args ?? []));
};

Function.prototype.myBind = function (thisArg, ...preset) {
  const fn = this;
  if (typeof fn !== 'function') throw new TypeError('Bind must be called on a function');
  function bound(...later) {
    if (new.target) return new fn(...preset, ...later);  // `new` ignores bound this
    return fn.apply(thisArg, [...preset, ...later]);
  }
  if (fn.prototype) bound.prototype = Object.create(fn.prototype);
  return bound;
};

function greet(greeting, punct) {
  return `${greeting}, ${this.name}${punct}`;
}
greet.myCall({ name: 'Asha' }, 'Hi', '!');      // → "Hi, Asha!"
greet.myApply({ name: 'Asha' }, ['Yo', '?']);   // → "Yo, Asha?"
greet.myBind({ name: 'Ravi' }, 'Hey')('.');     // → "Hey, Ravi."

function Point(x, y) { this.x = x; this.y = y; }
const PointAt1 = Point.myBind(null, 1);
const p = new PointAt1(2);    // → Point { x: 1, y: 2 }, p instanceof Point === true
```

:::note Strict mode detail
Native `call` in strict-mode functions passes `null`/`undefined`/primitives as `this` **without**
boxing or replacing with `globalThis`. Our polyfill can't fully mimic that because it calls the
function as a method. It's a known limitation of userland `call` polyfills.
:::

## Function Utilities

### Debounce and throttle

The Real-World Async Patterns chapter built full versions with `leading`/`trailing`, `cancel`
and `flush`. Here are the compact versions you should be able to write from memory:

```js
function debounce(fn, wait) {
  let timer;
  return function (...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), wait);
  };
}

function throttle(fn, wait) {
  let last = 0;
  let timer = null;
  return function (...args) {
    const remaining = wait - (Date.now() - last);
    if (remaining <= 0) {
      clearTimeout(timer);
      timer = null;
      last = Date.now();
      fn.apply(this, args);                    // leading call
    } else if (!timer) {
      timer = setTimeout(() => {               // one trailing call
        last = Date.now();
        timer = null;
        fn.apply(this, args);
      }, remaining);
    }
  };
}
```

```js
// Test idea using fake timers (Vitest/Jest)
vi.useFakeTimers();
const spy = vi.fn();
const d = debounce(spy, 100);
d(1); d(2); d(3);
vi.advanceTimersByTime(99);
expect(spy).not.toHaveBeenCalled();
vi.advanceTimersByTime(1);
expect(spy).toHaveBeenCalledOnce();
expect(spy).toHaveBeenCalledWith(3);
```

:::warning The compact throttle's trailing call uses stale arguments
It schedules the trailing call with the arguments of the call that *created* the timer, not the
latest call. For scroll positions that matters — the full version in the patterns chapter stores
`lastArgs` and uses the newest ones.
:::

### `memoize`

:::eli10 A notebook of answers
A memoized function writes every answer in a notebook. When asked the same question again, it
reads the notebook instead of working it out again.
:::

```js
function memoize(fn, { key = (...args) => JSON.stringify(args) } = {}) {
  const cache = new Map();
  return function (...args) {
    const k = key(...args);
    if (cache.has(k)) return cache.get(k);
    const result = fn.apply(this, args);
    cache.set(k, result);
    return result;
  };
}

let calls = 0;
const square = memoize((x) => { calls++; return x * x; });
square(3); square(3); square(4);
console.log(calls); // → 2

const fib = memoize((n) => (n < 2 ? n : fib(n - 1) + fib(n - 2)));
fib(90); // → 2880067194370816000 — instantly, instead of never finishing
```

:::warning Memoization trade-offs
- The cache grows forever → memory leak. Bound it (use the LRU cache below) or use a
  `WeakMap` when the key is a single object.
- `JSON.stringify` keys are slow for big arguments and treat `{a:1,b:2}` and `{b:2,a:1}` as
  different. Pass a custom `key` function.
- Only memoize **pure** functions (same input → same output, no side effects).
- Memoizing an async function caches the **promise** — also cache-evict on rejection.
:::

### `once`

```js
function once(fn) {
  let called = false;
  let result;
  return function (...args) {
    if (!called) {
      called = true;
      result = fn.apply(this, args);
      fn = null;              // release the closure for garbage collection
    }
    return result;
  };
}

let count = 0;
const init = once(() => ++count);
init(); init(); init();
console.log(count); // → 1
```

### `curry`

:::eli10 A vending machine that takes coins one at a time
A curried function is a vending machine that needs 3 coins. You can put them in one by one, two
then one, or all three at once. It only gives you the snack when it has all three.
:::

```js
function curry(fn) {
  return function curried(...args) {
    if (args.length >= fn.length) return fn.apply(this, args);  // enough arguments
    return (...more) => curried.apply(this, [...args, ...more]);
  };
}

const add3 = (a, b, c) => a + b + c;
const c = curry(add3);
c(1)(2)(3);   // → 6
c(1, 2)(3);   // → 6
c(1)(2, 3);   // → 6
c(1, 2, 3);   // → 6
```

:::warning `fn.length` gotchas
`length` counts parameters **before** the first default or rest parameter:
`((a, b = 2) => {}).length === 1` and `((...args) => {}).length === 0`. Curry such functions
with an explicit arity: `curryN(fn, 3)`.
:::

A classic variant — "infinite currying" with an empty call to finish:

```js
function sum(a) {
  return (b) => (b === undefined ? a : sum(a + b));
}
sum(1)(2)(3)(); // → 6
```

### `compose` and `pipe`

```js
const compose = (...fns) => (x) => fns.reduceRight((acc, fn) => fn(acc), x);
const pipe = (...fns) => (x) => fns.reduce((acc, fn) => fn(acc), x);

const inc = (x) => x + 1;
const double = (x) => x * 2;
compose(inc, double)(5); // → 11   (double first, then inc: right to left)
pipe(inc, double)(5);    // → 12   (inc first, then double: left to right)

// Async pipe: each step may return a promise
const pipeAsync = (...fns) => (x) =>
  fns.reduce((p, fn) => p.then(fn), Promise.resolve(x));
await pipeAsync(inc, async (x) => x * 3)(1); // → 6
```

:::tip Where you've seen these
Redux's `compose` combines store enhancers; `applyMiddleware` composes middleware. Higher-order
components were often combined with `compose(withRouter, connect(...))(Component)`.
:::

### `promisify` and `sleep`

Chapter 1 built `promisify` in full. Short versions:

```js
const promisify = (fn) => (...args) =>
  new Promise((resolve, reject) =>
    fn(...args, (err, value) => (err ? reject(err) : resolve(value))));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
```

## Object Utilities

### `deepClone`

:::eli10 Photocopying a scrapbook
A shallow copy photocopies the scrapbook's cover but the pages are still the original pages —
scribble on one and both books change. A deep copy photocopies every page, and every page
inside every envelope, too.
:::

First, know the built-in: `structuredClone(value)` (all modern browsers, Node 17+) deep-clones
objects, arrays, `Map`, `Set`, `Date`, `RegExp`, typed arrays, and handles cycles — but it
**throws** on functions and DOM nodes and **drops** class prototypes (you get plain objects).

A hand-written version that handles cycles, special objects, symbols and prototypes:

```js
function deepClone(value, seen = new WeakMap()) {
  if (value === null || typeof value !== 'object') return value;  // primitives, functions
  if (seen.has(value)) return seen.get(value);                     // cycles

  if (value instanceof Date) return new Date(value);
  if (value instanceof RegExp) return new RegExp(value.source, value.flags);
  if (value instanceof Map) {
    const out = new Map();
    seen.set(value, out);
    value.forEach((v, k) => out.set(deepClone(k, seen), deepClone(v, seen)));
    return out;
  }
  if (value instanceof Set) {
    const out = new Set();
    seen.set(value, out);
    value.forEach((v) => out.add(deepClone(v, seen)));
    return out;
  }

  const out = Array.isArray(value) ? [] : Object.create(Object.getPrototypeOf(value));
  seen.set(value, out);                    // register BEFORE recursing (for cycles)
  for (const key of Reflect.ownKeys(value)) {   // includes symbol keys
    const desc = Object.getOwnPropertyDescriptor(value, key);
    if (desc.enumerable) out[key] = deepClone(value[key], seen);
  }
  return out;
}
```

```js
const original = {
  n: 1,
  when: new Date(0),
  tags: new Set(['a']),
  nested: [1, { deep: true }],
  [Symbol.for('id')]: 7,
};
original.self = original;

const copy = deepClone(original);
copy.self === copy;                         // → true   (cycle preserved)
copy.nested[1] !== original.nested[1];      // → true   (really deep)
copy[Symbol.for('id')];                     // → 7
```

:::warning `JSON.parse(JSON.stringify(x))` is not a deep clone
It loses `undefined`, functions, symbols, `Map`/`Set` (become `{}`), turns `Date` into strings,
`NaN`/`Infinity` into `null`, and throws on cycles and `BigInt`. Use `structuredClone`.
:::

### `deepEqual`

```js
function deepEqual(a, b, seen = new WeakMap()) {
  if (Object.is(a, b)) return true;                 // same ref, NaN === NaN
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return false;
  }
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false; // [] vs {}
  if (seen.get(a) === b) return true;               // already comparing: cycle
  seen.set(a, b);

  if (a instanceof Date) return a.getTime() === b.getTime();
  if (a instanceof RegExp) return a.source === b.source && a.flags === b.flags;
  if (a instanceof Set) {
    if (a.size !== b.size) return false;
    for (const v of a) if (!b.has(v)) return false; // by reference for objects
    return true;
  }
  if (a instanceof Map) {
    if (a.size !== b.size) return false;
    for (const [k, v] of a) if (!b.has(k) || !deepEqual(v, b.get(k), seen)) return false;
    return true;
  }

  const keysA = Reflect.ownKeys(a);
  const keysB = Reflect.ownKeys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
    if (!deepEqual(a[key], b[key], seen)) return false;
  }
  return true;
}

deepEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }); // → true
deepEqual({ a: 1 }, { a: 1, b: undefined });           // → false (different keys)
deepEqual(NaN, NaN);                                   // → true
deepEqual([1, 2], { 0: 1, 1: 2 });                     // → false (prototypes differ)
deepEqual(0, -0);                                      // → false (Object.is semantics)
```

:::concept Equality in React
React compares props and dependencies with `Object.is` (reference equality) — **not** deep
equality — because deep comparison is slow. `React.memo` does a **shallow** comparison: one
level of keys with `Object.is`. That's why creating new objects/arrays on every render defeats
memoisation.
:::

### `get` (safe nested access by path)

```js
function get(obj, path, defaultValue) {
  const keys = Array.isArray(path) ? path : path.match(/[^.[\]'"]+/g) ?? [];
  let current = obj;
  for (const key of keys) {
    if (current == null) return defaultValue;
    current = current[key];
  }
  return current === undefined ? defaultValue : current;
}

const data = { a: { b: [{ c: 42 }], 'x.y': 1 } };
get(data, 'a.b[0].c');          // → 42
get(data, "a['b'][0]['c']");    // → 42
get(data, 'a.b.0.c');           // → 42
get(data, 'a.z.c', 'default');  // → 'default'
get(data, ['a', 'x.y']);        // → 1   (array path for keys containing dots)
get({ a: 0 }, 'a', 5);          // → 0   (only undefined falls back)
```

The regex `/[^.[\]'"]+/g` grabs every run of characters that isn't a dot, bracket or quote, so
`a.b[0].c` becomes `['a', 'b', '0', 'c']`. For static paths, optional chaining
(`data?.a?.b?.[0]?.c ?? 'default'`) is the modern built-in answer.

### `set` (create the path as needed)

```js
function set(obj, path, value) {
  const keys = Array.isArray(path) ? path : path.match(/[^.[\]'"]+/g) ?? [];
  let current = obj;
  keys.forEach((key, i) => {
    if (i === keys.length - 1) {
      current[key] = value;
      return;
    }
    if (current[key] == null || typeof current[key] !== 'object') {
      current[key] = /^\d+$/.test(keys[i + 1]) ? [] : {};  // next key numeric → array
    }
    current = current[key];
  });
  return obj;
}

set({}, 'a.b[0].c', 1); // → { a: { b: [ { c: 1 } ] } }
```

:::warning Prototype pollution
If `path` comes from user input, `set(obj, '__proto__.isAdmin', true)` modifies
`Object.prototype` for the whole app. Reject the keys `__proto__`, `constructor` and `prototype`
in real code, or build objects with `Object.create(null)`.
:::

### Flatten and unflatten object keys

```js
function flattenObject(obj, prefix = '', out = {}) {
  for (const [key, value] of Object.entries(obj)) {
    const path = !prefix
      ? key
      : Array.isArray(obj) ? `${prefix}[${key}]` : `${prefix}.${key}`;
    const isNestable =
      value !== null && typeof value === 'object' && !(value instanceof Date) &&
      Object.keys(value).length > 0;
    if (isNestable) flattenObject(value, path, out);
    else out[path] = value;
  }
  return out;
}

flattenObject({ a: 1, b: { c: 2, d: { e: 3 } }, f: [10, { g: 20 }], h: {}, i: null });
// → { a: 1, 'b.c': 2, 'b.d.e': 3, 'f[0]': 10, 'f[1].g': 20, h: {}, i: null }

const unflattenObject = (flat) =>
  Object.entries(flat).reduce((out, [path, v]) => set(out, path, v), {});

unflattenObject({ 'a.b': 1, 'a.c[0]': 2 }); // → { a: { b: 1, c: [2] } }
```

Used for form libraries (field names like `address.city`), translation files and diffing
config.

## Data Structures

### `EventEmitter`

:::eli10 A school announcement system
Classes subscribe to announcements they care about ("lunch", "fire drill"). When the office
announces "lunch", every class that subscribed hears it. A class can unsubscribe, or subscribe
for just the next announcement (`once`).
:::

```js
class EventEmitter {
  #events = new Map(); // event name → array of listeners

  on(event, listener) {
    if (!this.#events.has(event)) this.#events.set(event, []);
    this.#events.get(event).push(listener);
    return () => this.off(event, listener);         // handy unsubscribe function
  }

  off(event, listener) {
    const list = this.#events.get(event);
    if (!list) return this;
    // match the listener itself OR a once-wrapper around it
    const i = list.findIndex((l) => l === listener || l.original === listener);
    if (i !== -1) list.splice(i, 1);
    if (list.length === 0) this.#events.delete(event);
    return this;
  }

  once(event, listener) {
    const wrapper = (...args) => {
      this.off(event, wrapper);
      listener.apply(this, args);
    };
    wrapper.original = listener;                    // so off(event, listener) works
    return this.on(event, wrapper);
  }

  emit(event, ...args) {
    const list = this.#events.get(event);
    if (!list) return false;
    for (const listener of [...list]) {             // copy: listeners may unsubscribe
      listener.apply(this, args);
    }
    return true;
  }

  listenerCount(event) {
    return this.#events.get(event)?.length ?? 0;
  }
}
```

```js
const em = new EventEmitter();
const log = [];
const unsubscribe = em.on('x', (v) => log.push(`a${v}`));
em.once('x', (v) => log.push(`once${v}`));
const b = (v) => log.push(`b${v}`);
em.on('x', b);

em.emit('x', 1);
em.emit('x', 2);
em.off('x', b);
unsubscribe();
em.emit('x', 3);

console.log(log);                 // → ['a1', 'once1', 'b1', 'a2', 'b2']
console.log(em.listenerCount('x')); // → 0
```

:::warning Why copy the listener list before emitting?
A `once` wrapper removes itself during `emit`. If you iterate the live array, removing an item
shifts the rest left and the **next listener is skipped**. Iterating over `[...list]` avoids
that.
:::

### LRU cache

:::eli10 A small toy shelf
Your shelf fits only 3 toys. Every time you play with a toy, it moves to the front. When a new
toy arrives and the shelf is full, the toy at the back — the one you haven't touched for the
longest — goes in the box. That's "Least Recently Used".
:::

A JavaScript `Map` remembers **insertion order**, which makes an O(1) LRU cache simple: delete
and re-insert a key to mark it as most recent; the first key is the least recent.

```js
class LRUCache {
  #capacity;
  #map = new Map();

  constructor(capacity) {
    this.#capacity = capacity;
  }

  get(key) {
    if (!this.#map.has(key)) return undefined;
    const value = this.#map.get(key);
    this.#map.delete(key);          // move to the end = most recently used
    this.#map.set(key, value);
    return value;
  }

  set(key, value) {
    if (this.#map.has(key)) this.#map.delete(key);
    this.#map.set(key, value);
    if (this.#map.size > this.#capacity) {
      const oldest = this.#map.keys().next().value;  // first key = least recent
      this.#map.delete(oldest);
    }
    return this;
  }

  has(key) { return this.#map.has(key); }
  get size() { return this.#map.size; }
}

const lru = new LRUCache(2);
lru.set('a', 1);
lru.set('b', 2);
lru.get('a');        // 'a' is now most recent
lru.set('c', 3);     // evicts 'b'
lru.has('b');        // → false
```

:::concept The classic version: hash map + doubly linked list
In languages without an ordered map, LRU is built from a hash map (key → node) plus a doubly
linked list (most recent at the head). `get` moves the node to the head; `set` adds at the head
and removes the tail when full. Both are O(1). JavaScript's `Map` gives you the same complexity
with less code.
:::

## Timing Helpers

### `setInterval` using `setTimeout`

```js
function mySetInterval(fn, delay, ...args) {
  let timer = null;
  let active = true;
  const tick = () => {
    if (!active) return;
    fn(...args);
    if (active) timer = setTimeout(tick, delay);  // schedule the next one AFTER fn
  };
  timer = setTimeout(tick, delay);
  return () => {                                   // the "clearInterval"
    active = false;
    clearTimeout(timer);
  };
}

let ticks = 0;
const stop = mySetInterval(() => {
  ticks++;
  if (ticks === 3) stop();
}, 10);
// ticks ends at 3
```

:::concept Why recursive `setTimeout` is often better than `setInterval`
`setInterval` fires on a fixed schedule even if the previous callback hasn't finished (with async
work), so runs can overlap or bunch up. A recursive `setTimeout` guarantees a gap *between*
runs. The downside: it drifts, because each delay starts after the callback. To keep a steady
rhythm, correct for drift by scheduling against the start time:

```js
function preciseInterval(fn, delay) {
  const start = performance.now();
  let count = 0;
  let timer = null;
  let active = true;
  const tick = () => {
    count++;
    fn(count);
    if (!active) return;
    const nextAt = start + (count + 1) * delay;
    timer = setTimeout(tick, Math.max(0, nextAt - performance.now()));
  };
  timer = setTimeout(tick, delay);
  return () => { active = false; clearTimeout(timer); };
}
// ticks at ≈ 20, 40, 60, 80, 100 ms — no accumulated drift
```
:::

## Collection Helpers

### `chunk`

```js
function chunk(arr, size) {
  if (size < 1) throw new RangeError('size must be >= 1');
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

chunk([1, 2, 3, 4, 5], 2); // → [[1, 2], [3, 4], [5]]
```

### `groupBy`

```js
function groupBy(items, keyOrFn) {
  const getKey = typeof keyOrFn === 'function' ? keyOrFn : (item) => item[keyOrFn];
  const out = {};
  for (const item of items) {
    (out[getKey(item)] ??= []).push(item);     // logical nullish assignment (ES2021)
  }
  return out;
}

groupBy([1.2, 1.5, 2.1], Math.floor);           // → { 1: [1.2, 1.5], 2: [2.1] }
groupBy([{ t: 'a' }, { t: 'b' }, { t: 'a' }], 't');
// → { a: [{ t: 'a' }, { t: 'a' }], b: [{ t: 'b' }] }
```

:::note It's built in now
ES2024 added `Object.groupBy(items, fn)` (returns a null-prototype object) and
`Map.groupBy(items, fn)` (returns a `Map`, so keys can be objects). Use them when your targets
support them.
:::

### `uniqueBy`

```js
function uniqueBy(items, keyFn) {
  const seen = new Set();
  return items.filter((item) => {
    const key = keyFn(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

uniqueBy([{ id: 1, n: 'a' }, { id: 2 }, { id: 1, n: 'b' }], (x) => x.id);
// → [{ id: 1, n: 'a' }, { id: 2 }]   (first occurrence wins)

// For primitives, a Set is enough:
[...new Set([3, 1, 3, 2, 1])]; // → [3, 1, 2]
```

## Practice

:::question Q1. Why does `['1', '2', '3'].map(parseInt)` return `[1, NaN, NaN]`?
**Answer:** `map` passes `(element, index, array)`. So it calls `parseInt('1', 0)` → 1 (radix 0
means "auto"), `parseInt('2', 1)` → NaN (radix 1 is invalid), `parseInt('3', 2)` → NaN ('3' is
not a binary digit). Use `.map(Number)` or `.map((s) => parseInt(s, 10))`.
:::

:::question Q2. Why must a `reduce` polyfill use `...init` instead of a normal parameter?
**Answer:** To tell "no initial value passed" apart from "`undefined` passed explicitly".
`[].reduce(fn)` must throw, but `[].reduce(fn, undefined)` must return `undefined`. Checking
`init.length` distinguishes them.
:::

:::question Q3. Why does the `myCall` polyfill use a `Symbol` key?
**Answer:** It temporarily attaches the function to the target object to call it as a method.
A unique `Symbol` can't clash with or overwrite an existing property, and it's removed in
`finally`.
:::

:::question Q4. What does `bind` do differently when the bound function is called with `new`?
**Answer:** The bound `this` is ignored; a new object is created from the original function's
prototype and the preset arguments are still applied. Our polyfill checks `new.target` and calls
`new fn(...)`.
:::

:::question Q5. What does `structuredClone` not handle?
**Answer:** Functions and DOM nodes (it throws `DataCloneError`), class prototypes (instances
come back as plain objects), property descriptors/getters (copied as values), and symbol keys.
It does handle cycles, `Map`, `Set`, `Date`, `RegExp`, `Blob` and typed arrays.
:::

:::question Q6. How does a `Map` make an LRU cache O(1)?
**Answer:** `Map` keeps insertion order and offers O(1) `get`, `set`, `delete` and access to the
first key via `keys().next()`. Re-inserting a key on access moves it to the end; the first key
is always the least recently used.
:::

:::question Q7. When should you not memoize?
**Answer:** When the function is impure (depends on time, randomness or external state), when
arguments are rarely repeated (cache just grows), when computing the key costs more than the
function, or when results are large and memory matters (unless the cache is bounded).
:::

:::exercise Implement `Array.prototype.myFindLast` and `myAt`
Write `myFindLast(predicate)` (ES2023) and `myAt(index)` (ES2022, supports negative indexes).

**Solution**

```js
Array.prototype.myFindLast = function (predicate, thisArg) {
  const O = Object(this);
  for (let i = (O.length >>> 0) - 1; i >= 0; i--) {
    if (predicate.call(thisArg, O[i], i, O)) return O[i];
  }
  return undefined;
};

Array.prototype.myAt = function (index) {
  const len = this.length >>> 0;
  const i = Math.trunc(index) || 0;
  const k = i >= 0 ? i : len + i;
  return k < 0 || k >= len ? undefined : this[k];
};

[1, 2, 3, 4].myFindLast((x) => x % 2 === 1); // → 3
[10, 20, 30].myAt(-1);                       // → 30
[10, 20, 30].myAt(5);                        // → undefined
```

Unlike `map`, `findLast` visits holes (as `undefined`), which is why there's no `i in O` check.
:::

:::exercise `memoizeAsync` with in-flight sharing and TTL
Write `memoizeAsync(fn, ttl)` for async functions: concurrent calls with the same arguments share
one promise; results expire after `ttl` ms; rejections are not cached.

**Solution**

```js
function memoizeAsync(fn, ttl = 60_000) {
  const cache = new Map(); // key → { promise, expires }
  return function (...args) {
    const key = JSON.stringify(args);
    const hit = cache.get(key);
    if (hit && hit.expires > Date.now()) return hit.promise;

    const promise = Promise.resolve(fn.apply(this, args)).catch((err) => {
      cache.delete(key);          // don't cache failures
      throw err;
    });
    cache.set(key, { promise, expires: Date.now() + ttl });
    return promise;
  };
}

let hits = 0;
const getUser = memoizeAsync(async (id) => { hits++; return { id }; }, 1000);
await Promise.all([getUser(1), getUser(1), getUser(1)]);
console.log(hits); // → 1
```
:::

:::exercise `EventEmitter` with wildcard and error handling
Extend the emitter so that (a) listeners registered for `'*'` receive every event as
`(eventName, ...args)` and (b) a throwing listener doesn't stop the other listeners (report the
error asynchronously instead).

**Solution**

```js
class SafeEmitter extends EventEmitter {
  emit(event, ...args) {
    const run = (fn, fnArgs) => {
      try {
        fn.apply(this, fnArgs);
      } catch (err) {
        queueMicrotask(() => { throw err; });   // surfaces as an uncaught error
      }
    };
    let had = false;
    // Reach listeners through a tiny public API
    for (const fn of this.listeners(event)) { had = true; run(fn, args); }
    if (event !== '*') {
      for (const fn of this.listeners('*')) { had = true; run(fn, [event, ...args]); }
    }
    return had;
  }
}

// add this method to EventEmitter:
// listeners(event) { return [...(this.#events.get(event) ?? [])]; }

const bus = new SafeEmitter();
bus.on('*', (name, v) => console.log('any:', name, v));
bus.on('save', () => { throw new Error('listener bug'); });
bus.on('save', (v) => console.log('saved', v));
bus.emit('save', 42);
// → saved 42
// → any: save 42
// → (then) Uncaught Error: listener bug
```

Re-throwing inside `queueMicrotask` reports the error to `window.onerror` /
`process.on('uncaughtException')` without breaking the loop over listeners. Private fields
(`#events`) aren't visible to subclasses, so we expose a copying `listeners()` method.
:::

:::remember
- Spec-faithful array polyfills: validate the callback, read length once, skip holes, pass
  `(el, i, arr)` and `thisArg`.
- `reduce` needs `...init` to detect a missing initial value; empty array without one throws.
- `call` = attach as a method with a `Symbol` and call; `bind` must handle `new`.
- `memoize` needs a key strategy and a bounded cache; `once` caches the first result.
- `curry` relies on `fn.length`; `compose` is right-to-left, `pipe` left-to-right.
- Prefer `structuredClone`; hand-written `deepClone`/`deepEqual` must handle cycles (`WeakMap`),
  special objects and prototypes.
- `get`/`set` by path: parse with a regex, watch for **prototype pollution**.
- `EventEmitter`: copy the listener list before emitting; `once` wrappers keep `original`.
- LRU with `Map` insertion order is O(1).
:::
