# Symbols, Iterators & Generators

:::goals
- Create and use **Symbols**, including the global registry and well-known symbols
- Understand the **iterable** and **iterator** protocols precisely
- Make your own objects work with `for...of`, spread and destructuring
- Write **generator functions** with `yield`, pass values in with `next(value)`, and control
  them with `return()` and `throw()`
- Delegate with `yield*`, and build **infinite, lazy** sequences
- See how generators power async flows (the idea behind **redux-saga**)
- Use the ES2025 **Iterator helpers**: `map`, `filter`, `take`, `drop`, `toArray` and more
:::

## Symbols

:::eli10 A name tag nobody can copy
A Symbol is like a special name tag that's guaranteed to be one of a kind. Even if two tags have
the same words written on them, they're different tags. You can stick one on an object as a
label, and nobody else's label will ever clash with yours.
:::

A **Symbol** is a primitive type whose every value is unique.

```js
const a = Symbol("id");
const b = Symbol("id");

console.log(typeof a);       // → "symbol"
console.log(a === b);        // → false (same description, different symbols)
console.log(a.description);  // → "id"
console.log(a.toString());   // → "Symbol(id)"
// new Symbol();             // TypeError: Symbol is not a constructor
// `${a}`;                   // TypeError: Cannot convert a Symbol value to a string
```

### Symbols as property keys

```js
const SECRET = Symbol("secret");

const user = {
  name: "Ana",
  [SECRET]: "token-123",
};

console.log(user[SECRET]);          // → "token-123"
console.log(Object.keys(user));     // → ["name"]
console.log(JSON.stringify(user));  // → {"name":"Ana"}
for (const k in user) console.log(k); // → "name"
console.log(Reflect.ownKeys(user)); // → ["name", Symbol(secret)]
```

Symbol keys are **hidden** from the usual listings but not truly private (Chapter 7).

### The global symbol registry

`Symbol.for(key)` returns a symbol from a **global, cross-realm registry**: the same key always
gives the same symbol, even across iframes.

```js
const s1 = Symbol.for("app.theme");
const s2 = Symbol.for("app.theme");
console.log(s1 === s2);            // → true
console.log(Symbol.keyFor(s1));    // → "app.theme"
console.log(Symbol.keyFor(Symbol("x"))); // → undefined (not registered)
```

:::note React uses `Symbol.for`
React marks elements with `$$typeof: Symbol.for("react.transitional.element")` (React 19;
earlier versions used `"react.element"`). Because JSON can't contain symbols, a server
response can't fake a React element: a security feature against XSS through JSON injection.
:::

### Well-known symbols

Built-in symbols that let your objects hook into language behaviour:

| Symbol | Lets you customise |
|--------|-------------------|
| `Symbol.iterator` | `for...of`, spread, destructuring, `Array.from` |
| `Symbol.asyncIterator` | `for await...of` |
| `Symbol.toPrimitive` | conversion to primitives (Chapter 7) |
| `Symbol.toStringTag` | `Object.prototype.toString` output |
| `Symbol.hasInstance` | `instanceof` |
| `Symbol.species` | which constructor derived methods like `map` use |
| `Symbol.isConcatSpreadable` | whether `concat` flattens the object |
| `Symbol.match`, `replace`, `search`, `split` | how strings use the object as a pattern |
| `Symbol.unscopables` | names hidden from `with` |

```js
class Temperature {
  get [Symbol.toStringTag]() { return "Temperature"; }
}
console.log(Object.prototype.toString.call(new Temperature())); // → "[object Temperature]"

const spreadable = { length: 2, 0: "x", 1: "y", [Symbol.isConcatSpreadable]: true };
console.log(["a"].concat(spreadable)); // → ["a", "x", "y"]
```

## The iteration protocols

:::eli10 A Pez dispenser
An **iterator** is like a Pez candy dispenser. Each time you press it (`next()`), one candy pops
out. When it's empty, it tells you "done". An **iterable** is anything that can **give you** a
fresh dispenser when you ask, like a candy box that hands you a new dispenser full of its
candies.
:::

Two small contracts make `for...of` and spread work.

**Iterable protocol:** an object is iterable if it has a method at key `Symbol.iterator` that
returns an **iterator**.

**Iterator protocol:** an iterator is an object with a `next()` method that returns
`{ value, done }`. Optionally it has `return()` (called on early exit) and `throw()`.

```js
const arr = ["a", "b"];
const it = arr[Symbol.iterator]();

console.log(it.next()); // → { value: "a", done: false }
console.log(it.next()); // → { value: "b", done: false }
console.log(it.next()); // → { value: undefined, done: true }
```

Built-in iterables: `Array`, `String`, `Map`, `Set`, typed arrays, `arguments`, `NodeList`, and
the iterators returned by `.keys()`, `.values()`, `.entries()`. Plain objects are **not**
iterable.

```js
// for...of over a plain object
try {
  for (const x of { a: 1 }) console.log(x);
} catch (e) {
  console.log(e.message); // → "... is not iterable" (exact text varies by engine)
}
for (const [k, v] of Object.entries({ a: 1 })) console.log(k, v); // → a 1
```

### What `for...of` does under the hood

```js
// for (const item of iterable) { body(item); }
// is roughly:
const iterator = iterable[Symbol.iterator]();
let step;
try {
  while (!(step = iterator.next()).done) {
    const item = step.value;
    body(item); // if body does break/return/throws → finally runs
  }
} finally {
  // called only on EARLY exit (break, return, throw), not on normal completion
  if (step && !step.done) iterator.return?.();
}
```

Spread (`[...x]`), array destructuring (`const [a, b] = x`), `Array.from(x)`, `new Set(x)`,
`new Map(x)`, `Promise.all(x)` and `yield* x` all use the same protocol.

:::concept Destructuring only pulls what it needs
`const [first] = iterable` calls `next()` **once** and then calls `return()` to close the
iterator. That's why destructuring an infinite generator works: it never tries to read the rest.
:::

## Making custom iterables

### By hand

```js
class Range {
  constructor(start, end, step = 1) {
    this.start = start;
    this.end = end;
    this.step = step;
  }

  [Symbol.iterator]() {
    let current = this.start;
    const { end, step } = this;
    return {
      next() {
        if (current <= end) {
          const value = current;
          current += step;
          return { value, done: false };
        }
        return { value: undefined, done: true };
      },
      [Symbol.iterator]() { return this; }, // iterators should be iterable too
    };
  }
}

const r = new Range(1, 10, 3);
console.log([...r]);           // → [1, 4, 7, 10]
for (const n of r) console.log(n); // → 1 4 7 10 (fresh iterator each time)
const [first, second] = r;
console.log(first, second);    // → 1 4
```

:::tip Iterable vs iterator
An **iterable** (like `Range`) can be iterated many times because each `[Symbol.iterator]()`
call returns a fresh iterator. An **iterator** is single-use: once exhausted, it stays done.
Most built-in iterators are also iterable (their `[Symbol.iterator]` returns `this`), so you can
use them in `for...of`.
:::

### A linked list that works with `for...of`

```js
class LinkedList {
  #head = null;
  #size = 0;

  push(value) {
    const node = { value, next: null };
    if (!this.#head) this.#head = node;
    else {
      let cur = this.#head;
      while (cur.next) cur = cur.next;
      cur.next = node;
    }
    this.#size++;
    return this;
  }

  get size() { return this.#size; }

  *[Symbol.iterator]() {              // generator method: much shorter (see below)
    for (let n = this.#head; n; n = n.next) yield n.value;
  }
}

const list = new LinkedList().push("a").push("b").push("c");
console.log([...list], list.size); // → ["a", "b", "c"] 3
```

## Generators

:::eli10 A storyteller who pauses
A generator function is like a storyteller who tells a story one chapter at a time. Each time
you say "next please", they tell the next chapter and then **pause**, waiting. They remember
exactly where they stopped. You can even hand them a note ("make the dragon blue!") when you
ask for the next chapter, and they'll use it.
:::

A **generator function** (`function*`) returns a **generator object** when called. The body
doesn't run until you call `next()`. Each `yield` pauses execution and hands out a value.

```js
function* countdown(from) {
  console.log("start");
  while (from > 0) {
    yield from--;
  }
  return "liftoff";
}

const gen = countdown(3); // nothing logged yet!
console.log(gen.next());  // → "start" then { value: 3, done: false }
console.log(gen.next());  // → { value: 2, done: false }
console.log(gen.next());  // → { value: 1, done: false }
console.log(gen.next());  // → { value: "liftoff", done: true }
console.log(gen.next());  // → { value: undefined, done: true }

console.log([...countdown(3)]); // → [3, 2, 1] (return value is NOT included)
```

Generator objects are **both** iterators and iterables, so they work with `for...of` and spread.

```mermaid
sequenceDiagram
  participant C as "Caller"
  participant G as "Generator body"
  C->>G: "next"
  G-->>C: "yield 3, paused"
  C->>G: "next"
  G-->>C: "yield 2, paused"
  C->>G: "next"
  G-->>C: "yield 1, paused"
  C->>G: "next"
  G-->>C: "return liftoff, done"
```

:::concept How a generator pauses
When a generator yields, the engine saves its **execution context** (local variables, the
current position, its lexical environment) inside the generator object and pops it off the call
stack. `next()` pushes it back onto the stack and resumes right after the `yield`. That's why
generators can pause without blocking anything: nothing is waiting on the stack.
:::

### Two-way communication: `next(value)`

The value you pass to `next(value)` becomes the **result of the `yield` expression** where the
generator paused. The first `next()` argument is ignored (there's no paused `yield` yet).

```js
function* conversation() {
  const name = yield "What's your name?";
  const hobby = yield `Hi ${name}! What's your hobby?`;
  return `${name} likes ${hobby}.`;
}

const chat = conversation();
console.log(chat.next().value);        // → "What's your name?"
console.log(chat.next("Ana").value);   // → "Hi Ana! What's your hobby?"
console.log(chat.next("chess").value); // → "Ana likes chess."
```

```text
next()        -> runs to 1st yield, gives "What's your name?"
next("Ana")   -> yield #1 evaluates to "Ana", runs to 2nd yield
next("chess") -> yield #2 evaluates to "chess", runs to return
```

### `return()` and `throw()`

- `gen.return(value)` finishes the generator as if a `return value` happened at the paused
  `yield`. `finally` blocks still run.
- `gen.throw(error)` throws the error **at** the paused `yield`. The generator can catch it.

```js
function* worker() {
  try {
    while (true) {
      try {
        const job = yield "ready";
        console.log("processing", job);
      } catch (err) {
        console.log("recovered from", err.message);
      }
    }
  } finally {
    console.log("cleanup");
  }
}

const w = worker();
w.next();                              // → starts, pauses at yield
w.next("job-1");                       // → "processing job-1"
w.throw(new Error("bad job"));         // → "recovered from bad job"
console.log(w.return("stopped"));      // → "cleanup" then { value: "stopped", done: true }
```

:::warning Breaking out of `for...of` closes the generator
`break` in a `for...of` calls `return()` on the generator, so it can't be resumed afterwards. If
you need to continue later, keep the generator in a variable and call `next()` manually, or wrap
it so `return` is a no-op.
:::

```js
function* nums() { yield 1; yield 2; yield 3; }
const g = nums();
for (const n of g) { if (n === 1) break; }
console.log(g.next()); // → { value: undefined, done: true }
```

## `yield*` delegation

`yield* iterable` yields every value from another iterable (or generator), and evaluates to that
generator's **return value**.

```js
function* inner() {
  yield "a";
  yield "b";
  return "inner done";
}

function* outer() {
  yield 1;
  const result = yield* inner(); // delegates; next/throw/return are forwarded
  console.log("inner returned:", result);
  yield* [2, 3];                 // any iterable works
  yield* "hi";
}

console.log([...outer()]);
// → "inner returned: inner done"
// → [1, "a", "b", 2, 3, "h", "i"]
```

### Recursive tree traversal with `yield*`

```js
const tree = {
  value: 1,
  children: [
    { value: 2, children: [{ value: 4, children: [] }] },
    { value: 3, children: [] },
  ],
};

function* walk(node, depth = 0) {
  yield { value: node.value, depth };
  for (const child of node.children) {
    yield* walk(child, depth + 1);
  }
}

for (const { value, depth } of walk(tree)) {
  console.log(" ".repeat(depth * 2) + value);
}
// → 1
// →   2
// →     4
// →   3
```

## Infinite and lazy sequences

:::eli10 A tap, not a bucket
An array is a bucket: all the water is already inside, taking space. A generator is a tap: water
comes out only when you open it, as much as you need. That's why a generator can represent an
endless supply without running out of memory.
:::

Because generators compute values **on demand**, they can describe infinite sequences.

```js
function* naturals(start = 1) {
  let n = start;
  while (true) yield n++;
}

function* fibonacci() {
  let [a, b] = [0, 1];
  while (true) {
    yield a;
    [a, b] = [b, a + b];
  }
}

// Lazy helpers written as generators
function* take(iterable, n) {
  if (n <= 0) return;
  for (const x of iterable) {
    yield x;
    if (--n <= 0) return;
  }
}
function* filter(iterable, pred) {
  for (const x of iterable) if (pred(x)) yield x;
}
function* map(iterable, fn) {
  for (const x of iterable) yield fn(x);
}

const evenSquares = take(map(filter(naturals(), (n) => n % 2 === 0), (n) => n * n), 5);
console.log([...evenSquares]);         // → [4, 16, 36, 64, 100]
console.log([...take(fibonacci(), 10)]); // → [0, 1, 1, 2, 3, 5, 8, 13, 21, 34]
```

Only 10 numbers were ever computed for the first pipeline, even though `naturals()` is infinite.
Each value flows through the whole pipeline before the next is pulled ("pull-based" laziness).

### Practical: paginating an API lazily

```js
async function* fetchAllPages(url) {
  let next = url;
  while (next) {
    const res = await fetch(next);
    const { items, nextPage } = await res.json();
    yield* items;         // yield each item from this page
    next = nextPage;      // null when finished
  }
}

// for await (const user of fetchAllPages("/api/users?page=1")) {
//   if (user.isAdmin) { console.log(user); break; } // stops fetching early
// }
```

`async function*` creates an **async generator**; you consume it with `for await...of`.
Volume 3 covers async iteration in depth.

## Generators for async flow (redux-saga preview)

Before `async/await` existed, libraries like `co` used generators to write async code that looks
synchronous: the generator **yields promises**, and a runner resumes it with each result.

```js
function run(genFn, ...args) {
  return new Promise((resolve, reject) => {
    const gen = genFn(...args);

    function step(method, input) {
      let result;
      try {
        result = gen[method](input);       // next(value) or throw(error)
      } catch (err) {
        return reject(err);
      }
      const { value, done } = result;
      if (done) return resolve(value);
      Promise.resolve(value).then(
        (v) => step("next", v),            // resume with the resolved value
        (e) => step("throw", e)            // throw into the generator
      );
    }

    step("next");
  });
}

const delay = (ms, v) => new Promise((r) => setTimeout(() => r(v), ms));

function* loadProfile(id) {
  const user = yield delay(50, { id, name: "Ana" });   // looks synchronous
  const posts = yield delay(50, [`post by ${user.name}`]);
  return { user, posts };
}

run(loadProfile, 7).then(console.log);
// → { user: { id: 7, name: "Ana" }, posts: ["post by Ana"] }
```

This is exactly what `async/await` does natively: `await` ≈ `yield`, and the engine is the
runner.

:::concept Why redux-saga still uses generators
In redux-saga, a saga yields **plain description objects** ("effects") such as
`call(api.fetchUser, id)` or `put({ type: "USER_LOADED" })` instead of promises. The saga
middleware interprets them. Because effects are just data, you can test a saga by calling
`gen.next()` and comparing the yielded object with `call(api.fetchUser, id)`, without mocking
anything. Generators also give cancellation (`gen.return()`) for free, which `async` functions
lack. The Redux volume covers sagas fully.
:::

```js
// A taste of the testing benefit
const call = (fn, ...args) => ({ type: "CALL", fn, args });
const api = { fetchUser: (id) => fetch(`/users/${id}`) };

function* userSaga(id) {
  const user = yield call(api.fetchUser, id);
  return user;
}

const saga = userSaga(1);
console.log(saga.next().value); // → { type: "CALL", fn: [Function: fetchUser], args: [1] }
// No network needed to test what the saga intends to do.
```

## Iterator helpers (ES2025)

:::eli10 Array tools for the tap
Arrays have handy tools like `map` and `filter`. Now iterators (the taps) get the same tools.
And they stay lazy: they only do work when you actually pull a value out.
:::

ES2025 adds a global `Iterator` with helper methods on `Iterator.prototype`. Every built-in
iterator (from generators, `map.keys()`, `arr.values()`, `str[Symbol.iterator]()`, etc.)
inherits them. Supported in Chrome/Edge 122+, Firefox 131+, Safari 18.4+ and Node 22+.

| Method | Lazy? | Returns |
|--------|:---:|---------|
| `map(fn)` | yes | iterator |
| `filter(fn)` | yes | iterator |
| `take(n)` | yes | iterator (first `n`) |
| `drop(n)` | yes | iterator (skips first `n`) |
| `flatMap(fn)` | yes | iterator |
| `reduce(fn, init)` | no | value |
| `toArray()` | no | array |
| `forEach(fn)` | no | `undefined` |
| `some`, `every`, `find` | no (short-circuits) | boolean / value |
| `Iterator.from(obj)` | static | wraps any iterator or iterable |

```js
function* naturals() {
  let n = 1;
  while (true) yield n++;
}

const result = naturals()
  .filter((n) => n % 3 === 0)
  .map((n) => n * 10)
  .drop(1)
  .take(3)
  .toArray();

console.log(result); // → [60, 90, 120]

const m = new Map([["a", 1], ["b", 2], ["c", 3]]);
console.log(m.values().map((v) => v * 2).toArray()); // → [2, 4, 6]
console.log(m.keys().find((k) => k > "a"));          // → "b"
```

`Iterator.from` adapts objects that implement only `next()`:

```js
const legacyIter = {
  i: 0,
  next() {
    if (this.i < 3) return { value: this.i++, done: false };
    return { value: undefined, done: true };
  },
};
console.log(Iterator.from(legacyIter).map((x) => x + 1).toArray()); // → [1, 2, 3]
```

:::tip Array methods vs iterator helpers
`arr.map().filter().slice(0, 3)` creates full intermediate arrays at every step. With iterator
helpers, `arr.values().map().filter().take(3).toArray()` processes one element at a time and
stops early. For small arrays the difference doesn't matter; for big or infinite sources it
does. Note: helpers pass `(value, counter)` to callbacks, not `(value, index, array)`.
:::

## Practice

:::question Q1. What is the difference between `Symbol("x")` and `Symbol.for("x")`?
**Answer:** `Symbol("x")` always creates a brand-new unique symbol. `Symbol.for("x")` looks up the
global symbol registry and returns the same symbol for the same key every time (even across
realms). `Symbol.keyFor` works only for registered symbols.
:::

:::question Q2. What makes an object iterable?
**Answer:** Having a `[Symbol.iterator]` method that returns an iterator: an object with a
`next()` method returning `{ value, done }` results. Then `for...of`, spread, destructuring,
`Array.from`, `Map`/`Set` constructors and `yield*` can consume it.
:::

:::question Q3. What does this print?
```js
function* g() {
  const x = yield 1;
  console.log("x =", x);
  yield x * 2;
}
const it = g();
console.log(it.next(5).value);
console.log(it.next(10).value);
```

**Answer:** `1`, then `x = 10`, then `20`. The first `next(5)` argument is ignored because no
`yield` is waiting. The second `next(10)` resumes the paused `yield 1`, which evaluates to `10`.
:::

:::question Q4. Why doesn't `[...gen()]` include the generator's `return` value?
**Answer:** Spread (and `for...of`) stop as soon as they see `done: true`, and the return value
is delivered in that final `{ value, done: true }` result, which is discarded. `yield*` is the
way to capture a return value.
:::

:::question Q5. What happens when you `break` out of a `for...of` loop over a generator?
**Answer:** The loop calls the generator's `return()` method, which runs any pending `finally`
blocks and marks the generator as done. It can't be resumed afterwards.
:::

:::question Q6. Why are generators useful for infinite sequences?
**Answer:** They're lazy: each value is computed only when `next()` is called. Combined with
lazy operators like `take`, `filter` and `map` (or ES2025 iterator helpers), you can describe
an infinite source and only compute the values you actually consume.
:::

:::question Q7. How do generators relate to `async/await`?
**Answer:** `async/await` behaves like a generator that yields promises plus a runner that
resumes the generator with each resolved value (or throws the rejection into it). Libraries like
`co` and redux-saga used this pattern; sagas yield effect descriptions instead of promises.
:::

:::exercise Make objects iterable over their entries
Write `iterableObject(obj)` that returns a proxy-free wrapper so `for (const [k, v] of wrapper)`
yields the object's own enumerable entries, and add a `.size` getter.

**Solution**

```js
function iterableObject(obj) {
  return {
    get size() { return Object.keys(obj).length; },
    *[Symbol.iterator]() {
      for (const key of Object.keys(obj)) yield [key, obj[key]];
    },
  };
}

const settings = iterableObject({ theme: "dark", lang: "en" });
for (const [k, v] of settings) console.log(`${k}=${v}`); // → theme=dark  lang=en
console.log(settings.size, new Map(settings).get("lang")); // → 2 "en"
```

Why it works: a generator method at `Symbol.iterator` returns a fresh generator (an iterator)
each time, satisfying the iterable protocol. `new Map(iterable)` consumes `[key, value]` pairs.
:::

:::exercise `chunk` and `zip` as lazy generators
Write `chunk(iterable, size)` (yields arrays of `size` items) and `zip(...iterables)` (yields
tuples, stops at the shortest).

**Solution**

```js
function* chunk(iterable, size) {
  let batch = [];
  for (const item of iterable) {
    batch.push(item);
    if (batch.length === size) {
      yield batch;
      batch = [];
    }
  }
  if (batch.length) yield batch;
}

function* zip(...iterables) {
  const iterators = iterables.map((it) => it[Symbol.iterator]());
  try {
    while (true) {
      const results = iterators.map((it) => it.next());
      if (results.some((r) => r.done)) return;
      yield results.map((r) => r.value);
    }
  } finally {
    for (const it of iterators) it.return?.(); // close every source
  }
}

console.log([...chunk([1, 2, 3, 4, 5], 2)]);        // → [[1, 2], [3, 4], [5]]
console.log([...zip("abc", [1, 2, 3, 4], new Set([true, false]))]);
// → [["a", 1, true], ["b", 2, false]]
```

Why it works: both are generators, so they're lazy and work on any iterable, including infinite
ones. `zip` closes all source iterators in `finally`, mirroring how `for...of` behaves.
:::

:::exercise Unique ID generator with reset
Write a generator `idMaker(prefix)` that yields `"prefix-1"`, `"prefix-2"`... and restarts from 1
when you call `next("reset")`.

**Solution**

```js
function* idMaker(prefix) {
  let n = 1;
  while (true) {
    const command = yield `${prefix}-${n}`;
    n = command === "reset" ? 1 : n + 1;
  }
}

const ids = idMaker("user");
console.log(ids.next().value);        // → "user-1"
console.log(ids.next().value);        // → "user-2"
console.log(ids.next("reset").value); // → "user-1"
console.log(ids.next().value);        // → "user-2"
```

Why it works: the argument to `next()` becomes the value of the paused `yield`, letting the
caller send commands into the generator.
:::

:::remember
- Symbols are unique primitives; use them as collision-free, non-enumerable keys.
  `Symbol.for` uses a global registry.
- Well-known symbols (`Symbol.iterator`, `toPrimitive`, `toStringTag`, `hasInstance`...) let
  objects customise language behaviour.
- **Iterable** = has `[Symbol.iterator]()`; **iterator** = has `next()` returning
  `{ value, done }`.
- `for...of`, spread, destructuring, `Array.from`, `yield*` all use the iteration protocol and
  call `return()` on early exit.
- Generators pause at `yield`; `next(v)` resumes and sends `v` in; `return()` and `throw()`
  control them from outside.
- `yield*` delegates to another iterable and returns its return value.
- Generators are lazy, so infinite sequences are fine.
- ES2025 iterator helpers (`map`, `filter`, `take`, `drop`, `flatMap`, `toArray`...) make lazy
  pipelines built in.
:::
