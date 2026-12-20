# Modern JavaScript: ES2015 to ES2025

:::goals
- Understand how JavaScript evolves: TC39, proposal stages and yearly editions
- Tour every edition from ES2015 to ES2025 with short, runnable examples
- Know the newest features: iterator helpers, Set methods, `Promise.try`, `RegExp.escape`,
  import attributes and `Float16Array`
- Recognise which features need polyfills or transpiling for your browser targets
- Get an honest picture of upcoming proposals such as Temporal and decorators
:::

## How JavaScript Grows

:::eli10 A yearly school yearbook
Every year the school publishes a yearbook with everything new that happened. JavaScript works
the same way: every June a new edition (ES2024, ES2025...) is published, collecting all the
features that were finished that year.
:::

The language is specified as **ECMAScript** by the committee **TC39** (browser vendors, companies
and invited experts). Every feature goes through stages:

| Stage | Meaning                                                    |
|-------|------------------------------------------------------------|
| 0     | Idea (strawperson)                                         |
| 1     | Proposal: problem worth solving, champion assigned         |
| 2     | Draft: syntax/API chosen                                   |
| 2.7   | Approved in principle; tests being written (added 2023)    |
| 3     | Candidate: ready to implement; engines ship it             |
| 4     | Finished: two shipping implementations, goes into the next edition |

:::tip Stage 3 is the "safe to try" point, Stage 4 is "standard"
Browsers usually ship at Stage 3, sometimes behind flags. TypeScript implements Stage 3 syntax.
For production, check your targets on MDN / caniuse and let Babel or a polyfill (`core-js`) fill
gaps.
:::

ES2015 was a huge release (6 years after ES5). Since then, editions are yearly and smaller.

## ES2015 (ES6) — The Big One

:::eli10 The renovation
ES2015 was like renovating the whole house: new rooms (classes, modules), new tools (promises,
Map/Set), and nicer doors (arrow functions). Almost everything you write today started here.
:::

```js
// let / const — block scoping (Volume 1)
const PI = 3.14;
let count = 0;

// Arrow functions — short syntax, lexical `this` (Volume 2)
const double = (x) => x * 2;

// Template literals
const name = 'Asha';
console.log(`Hello, ${name}! 2 + 2 = ${2 + 2}`);

// Destructuring, default and rest parameters, spread
const { title, author = 'Unknown' } = { title: 'JS' };
const [first, ...others] = [1, 2, 3];
function sum(...nums) { return nums.reduce((a, b) => a + b, 0); }
sum(...[1, 2, 3]); // → 6

// Classes
class Animal {
  constructor(name) { this.name = name; }
  speak() { return `${this.name} makes a sound`; }
}
class Dog extends Animal {
  speak() { return `${super.speak()} — woof`; }
}

// Modules
// export const api = {...};   import { api } from './api.js';

// Promises
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Map, Set, WeakMap, WeakSet, Symbol, iterators, generators, for...of
const visits = new Map([['home', 3]]);
const unique = new Set([1, 1, 2]);       // {1, 2}
const id = Symbol('id');
function* range(n) { for (let i = 0; i < n; i++) yield i; }
for (const i of range(3)) console.log(i);

// Proxy / Reflect, Object.assign, Array.from, Array.of,
// Array.prototype.find/findIndex, String includes/startsWith/endsWith, Number.isNaN
```

## ES2016

```js
[1, 2, NaN].includes(NaN);   // → true  (indexOf can't find NaN)
2 ** 10;                     // → 1024  exponent operator
```

## ES2017

```js
// async / await (Chapter 4)
async function load() {
  const res = await fetch('/api');
  return res.json();
}

Object.values({ a: 1, b: 2 });   // → [1, 2]
Object.entries({ a: 1, b: 2 });  // → [['a', 1], ['b', 2]]
'5'.padStart(3, '0');            // → "005"
'ab'.padEnd(4, '.');             // → "ab.."
Object.getOwnPropertyDescriptors(obj); // copy getters/setters correctly

function f(a, b,) {}             // trailing commas in parameter lists
// Also: SharedArrayBuffer and Atomics
```

## ES2018

```js
// Object rest/spread
const { password, ...safeUser } = { id: 1, name: 'Asha', password: 'x' };
const merged = { ...defaults, ...overrides };

// Async iteration: for await...of and async generators (Chapter 4)
for await (const chunk of stream) { /* ... */ }

// Promise.prototype.finally (Chapter 3)
fetchData().finally(hideSpinner);

// RegExp: named groups, lookbehind, dotAll (s) flag, Unicode property escapes
const { groups } = /(?<year>\d{4})-(?<month>\d{2})/.exec('2025-06');
groups.year;                          // → "2025"
/(?<=\$)\d+/.exec('cost: $42')[0];    // → "42"  (lookbehind)
/a.b/s.test('a\nb');                  // → true  (dot matches newline)
/\p{Script=Devanagari}/u.test('न');   // → true
```

## ES2019

```js
[1, [2, [3]]].flat(Infinity);              // → [1, 2, 3]
['a b', 'c'].flatMap((s) => s.split(' ')); // → ['a', 'b', 'c']
Object.fromEntries([['a', 1], ['b', 2]]);  // → { a: 1, b: 2 }
'  hi  '.trimStart();                      // → "hi  "
Symbol('desc').description;                // → "desc"

try { JSON.parse(text); } catch { /* optional catch binding: no (e) needed */ }

// Array.prototype.sort is now guaranteed STABLE (equal items keep their order)
```

## ES2020

```js
// Optional chaining — stop at null/undefined instead of throwing
const city = user?.address?.city;      // undefined if any link is missing
const first = list?.[0];
callback?.();

// Nullish coalescing — default only for null/undefined (not 0 or '')
const pageSize = settings.pageSize ?? 20;
0 || 20;   // → 20   (|| treats 0 as missing)
0 ?? 20;   // → 0    (?? keeps 0)

// BigInt — integers of any size
2n ** 64n;                     // → 18446744073709551616n
Number.MAX_SAFE_INTEGER + 2;   // → 9007199254740992 (wrong! precision lost)

// globalThis — the global object everywhere (window, self, global)
globalThis.setTimeout === setTimeout; // → true

// Promise.allSettled (Chapter 3)
await Promise.allSettled([a(), b()]);

// Dynamic import() — load code on demand (code splitting)
const { Chart } = await import('./chart.js');

// String.prototype.matchAll
[...'a1b2'.matchAll(/\d/g)].map((m) => m[0]); // → ['1', '2']

// import.meta (module metadata: import.meta.url)
```

:::warning Don't mix `??` with `||` or `&&` without parentheses
`a || b ?? c` is a **SyntaxError**. Write `(a || b) ?? c`.
:::

## ES2021

```js
// Logical assignment
options.retries ??= 3;    // assign only if null/undefined
user.name ||= 'Guest';    // assign if falsy
cache.entry &&= refresh(cache.entry); // assign only if truthy

// Numeric separators — readability only
const budget = 1_000_000;    // → 1000000

// String.prototype.replaceAll
'a-b-c'.replaceAll('-', '+'); // → "a+b+c"

// Promise.any + AggregateError (Chapter 3)
const fastest = await Promise.any([mirror1(), mirror2()]);

// WeakRef and FinalizationRegistry (advanced memory tools; Volume 2)
```

## ES2022

```js
// Top-level await in modules (Chapter 4)
const config = await (await fetch('/config.json')).json();

// Class fields, private fields/methods, static blocks, #x in obj
class Counter {
  count = 0;                         // public field
  #secret = 42;                      // private field
  static instances = 0;              // static field
  static { Counter.instances = 0; }  // static initialization block
  #log() { console.log(this.count); } // private method
  inc() { this.count++; this.#log(); }
  static isCounter(obj) { return #secret in obj; } // ergonomic brand check
}

// .at() — negative indexing
[1, 2, 3].at(-1);              // → 3
'hello'.at(-1);                // → "o"

// Object.hasOwn — safer than obj.hasOwnProperty(...)
Object.hasOwn({ x: 1 }, 'x');  // → true (works on Object.create(null) objects too)

// Error cause — wrap errors without losing the original
try {
  await saveUser();
} catch (err) {
  throw new Error('Could not save profile', { cause: err });
}

// RegExp match indices with the /d flag
/(?<y>\d{4})/d.exec('on 2025').indices.groups.y; // → [3, 7]
```

## ES2023

```js
// findLast / findLastIndex
[1, 2, 3, 4].findLast((x) => x % 2);      // → 3
[1, 2, 3, 4].findLastIndex((x) => x % 2); // → 2

// Change array by copy — non-mutating versions (great for React state!)
const nums = [3, 1, 2];
nums.toSorted();               // → [1, 2, 3]   nums unchanged
nums.toReversed();             // → [2, 1, 3]
nums.with(0, 99);              // → [99, 1, 2]
nums.toSpliced(1, 1, 'x');     // → [3, 'x', 2]

// Hashbang grammar — allowed at the very start of a script/module
// #!/usr/bin/env node

// Symbols as WeakMap keys
```

:::tip `toSorted` and friends in React
`state.items.sort()` mutates state, a classic React bug. `state.items.toSorted()` returns a new
array — exactly what `setItems` needs.
:::

## ES2024

```js
// Object.groupBy / Map.groupBy
const people = [{ name: 'A', age: 15 }, { name: 'B', age: 30 }, { name: 'C', age: 12 }];
Object.groupBy(people, (p) => (p.age >= 18 ? 'adult' : 'child'));
// → { child: [{A}, {C}], adult: [{B}] }   (null-prototype object)
Map.groupBy([1, 2, 3, 4], (x) => (x % 2 ? 'odd' : 'even'));
// → Map { 'odd' => [1, 3], 'even' => [2, 4] }

// Promise.withResolvers (Chapter 3)
const { promise, resolve, reject } = Promise.withResolvers();

// RegExp v flag — set operations and string properties in classes
/[\p{L}--[a-z]]/v.test('a');   // → false  (letters MINUS lowercase a-z)
/[\p{L}--[a-z]]/v.test('B');   // → true

// Well-formed Unicode strings
'ab\uD800'.isWellFormed();     // → false (lone surrogate)
'ab\uD800'.toWellFormed();     // → "ab\uFFFD"

// Resizable and transferable ArrayBuffers
const buf = new ArrayBuffer(4, { maxByteLength: 16 });
buf.resize(8);                 // buf.byteLength → 8

// Atomics.waitAsync
```

:::note `Array.fromAsync`
`Array.fromAsync` (Chapter 4) is often listed next to the ES2024 features because it shipped in
every major engine during 2023–2024 (Chrome 121, Firefox 115, Safari 16.4, Node 22). Its
formal edition year came later than its browser support — treat it as a finished, widely
available feature.
:::

## ES2025

ES2025 (approved June 2025) is one of the richest recent editions.

### Iterator helpers

Lazy `map`, `filter`, `take`, `drop`, `flatMap`, `reduce`, `toArray`, `forEach`, `some`,
`every`, `find` directly on iterators — no intermediate arrays.

```js
function* naturals() { let n = 1; while (true) yield n++; }

naturals()
  .filter((n) => n % 2 === 0)
  .map((n) => n * n)
  .take(3)
  .toArray();                        // → [4, 16, 36]  (infinite source, lazy!)

// Works on any iterator: Map keys, Set values, generators
new Map([['a', 1], ['b', 2]]).keys().map((k) => k.toUpperCase()).toArray();
// → ['A', 'B']

Iterator.from(someIterableLikeObject); // wrap any iterable as a helper-enabled iterator
```

### Set methods

```js
const a = new Set([1, 2, 3]);
const b = new Set([3, 4]);
a.union(b);                 // → Set {1, 2, 3, 4}
a.intersection(b);          // → Set {3}
a.difference(b);            // → Set {1, 2}
a.symmetricDifference(b);   // → Set {1, 2, 4}
a.isSubsetOf(new Set([1, 2, 3, 4]));  // → true
a.isSupersetOf(new Set([1]));         // → true
a.isDisjointFrom(new Set([9]));       // → true
```

### `Promise.try`

```js
Promise.try(() => JSON.parse(maybeBadJson))   // sync throw → rejection
  .then(use)
  .catch(report);
```

### `RegExp.escape`

```js
const userInput = 'price (USD) $5.00?';
const re = new RegExp(RegExp.escape(userInput), 'g');
// special characters are escaped, so they match literally
```

Before this, everyone copy-pasted
`s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')`.

### JSON modules and import attributes

```js
import config from './config.json' with { type: 'json' };
const { default: data } = await import('./data.json', { with: { type: 'json' } });
```

The `with { type: 'json' }` attribute tells the engine how to treat the file, for security (a
`.json` URL that serves JavaScript can't run code).

### `Float16Array` and `Math.f16round`

```js
const halfs = new Float16Array([1.5, 2.1]);  // 16-bit floats: half the memory of Float32
Math.f16round(2.1);                          // → 2.099609375
```

Useful for WebGPU, machine-learning weights and graphics where memory bandwidth matters.

### Also in ES2025

- **RegExp modifiers:** change flags for part of a pattern: `/^(?i:hello) World$/`.
- **Duplicate named capture groups** in different alternatives:
  `/(?<year>\d{4})-\d{2}|\d{2}\/(?<year>\d{4})/`.

:::note Support for ES2025
Iterator helpers and Set methods are in all modern browsers (2024–2025) and Node 22. `Promise.try`,
`RegExp.escape` and `Float16Array` arrived in engines released during 2024–2025 (Node 22 has none
of the three; Node 24 has them). Check your browser targets before relying on them, or polyfill.
:::

## Beyond ES2025: Proposals to Watch

:::eli10 Movies "coming soon"
These are trailers for movies that are almost finished. Some cinemas already show them early,
but the final version might still change a little.
:::

An honest status note (as of late 2026 — always check the TC39 proposals repository for the
latest):

- **Temporal** — a modern replacement for `Date` with time zones, calendars, durations and
  immutable objects (`Temporal.Now.plainDateISO()`, `Temporal.ZonedDateTime`). It has been at
  Stage 3 for years and engines have been shipping it gradually (Firefox first, in 2025). Use a
  polyfill such as `@js-temporal/polyfill` until all your targets support it.
- **Decorators** — `@decorator` syntax for classes and members. Stage 3; TypeScript 5+ and Babel
  support the standard version, but native browser support is still limited, so it is used
  through compilers (Angular, Lit, MobX).
- **Explicit resource management** — `using` / `await using` declarations that call
  `[Symbol.dispose]()` automatically at the end of a block (like `try/finally` cleanup). Shipping
  in Chromium and recent Node versions; TypeScript 5.2+ supports it.
- Others worth knowing by name: `Error.isError`, `Math.sumPrecise`, `Uint8Array` base64/hex
  helpers, `Map.prototype.getOrInsert` ("upsert"), the pipeline operator (`|>`, long stuck at
  Stage 2), Records & Tuples (withdrawn in 2025 in favour of a "composites" idea).

```js
// Temporal preview (polyfill or supporting engine)
const meeting = Temporal.ZonedDateTime.from('2026-03-10T09:00[Asia/Kolkata]');
meeting.add({ days: 1 }).toString();
meeting.withTimeZone('Europe/London').toPlainTime().toString(); // → "03:30:00"
```

## Quick Reference Table

| Edition | Highlights                                                                  |
|---------|-----------------------------------------------------------------------------|
| ES2015  | let/const, arrows, classes, modules, promises, destructuring, Map/Set       |
| ES2016  | `includes`, `**`                                                            |
| ES2017  | async/await, `Object.values/entries`, `padStart`                            |
| ES2018  | object rest/spread, `for await`, `finally`, RegExp named groups             |
| ES2019  | `flat`, `flatMap`, `Object.fromEntries`, optional catch, stable sort        |
| ES2020  | `?.`, `??`, BigInt, `globalThis`, `allSettled`, dynamic `import()`          |
| ES2021  | `??=` `||=` `&&=`, `1_000`, `replaceAll`, `Promise.any`                     |
| ES2022  | top-level await, `#private`, static blocks, `at()`, `hasOwn`, error cause   |
| ES2023  | `findLast`, `toSorted`/`toReversed`/`toSpliced`/`with`, hashbang            |
| ES2024  | `Object.groupBy`, `withResolvers`, RegExp `v`, resizable buffers            |
| ES2025  | iterator helpers, Set methods, `Promise.try`, `RegExp.escape`, JSON modules, `Float16Array` |

## Practice

:::question Q1. What's the difference between `??` and `||`?
**Answer:** `||` falls back for any **falsy** value (`0`, `''`, `false`, `NaN`, `null`,
`undefined`). `??` falls back only for `null` and `undefined`. Use `??` for defaults where `0` or
`''` are valid values.
:::

:::question Q2. Why use `toSorted()` instead of `sort()` in React?
**Answer:** `sort()` mutates the array in place. Mutating state breaks React's change detection
(same reference) and can corrupt other references. `toSorted()` (ES2023) returns a new sorted
array and leaves the original untouched.
:::

:::question Q3. What problem does `Error` `cause` solve?
**Answer:** When you catch a low-level error and throw a higher-level one, you used to lose the
original error (or stuff it into a custom property). `new Error(msg, { cause: err })` keeps the
chain, and DevTools and loggers display it.
:::

:::question Q4. What makes iterator helpers different from array methods?
**Answer:** They are **lazy**: each value flows through the whole chain one at a time, and only
as many values as needed are produced. No intermediate arrays are created, and they work on
infinite iterators (with `take`). Array methods are eager and build a new array at each step.
:::

:::question Q5. What does TC39 Stage 3 mean for a developer?
**Answer:** The design is complete and engines are implementing or shipping it. It's usually safe
to experiment with, and TypeScript supports Stage 3 syntax, but small changes are still possible
and support may be partial. Stage 4 means finished and included in the next edition.
:::

:::question Q6. Why does `a || b ?? c` throw a SyntaxError?
**Answer:** The committee made mixing `??` with `||` or `&&` without parentheses an error, because
the intended precedence is ambiguous to readers. Write `(a || b) ?? c` or `a || (b ?? c)`.
:::

:::question Q7. What does `Object.groupBy` return, and why does it have a null prototype?
**Answer:** An object whose keys are group names and values are arrays of items. It has a
`null` prototype so group names like `"constructor"` or `"__proto__"` can't collide with
inherited properties. Use `Map.groupBy` when the keys are objects or non-strings.
:::

:::exercise Modernise old code
Rewrite using modern features (optional chaining, `??`, destructuring, `Object.hasOwn`,
`at`, `toSorted`, logical assignment):

```js
function summary(order) {
  var city = order && order.shipping && order.shipping.city;
  var limit = order.limit !== undefined && order.limit !== null ? order.limit : 10;
  var items = order.items.slice().sort(function (a, b) { return a.price - b.price; });
  var last = items[items.length - 1];
  if (!order.meta) order.meta = {};
  var hasCoupon = Object.prototype.hasOwnProperty.call(order, 'coupon');
  return {
    city: city, limit: limit, cheapest: items[0], priciest: last, hasCoupon: hasCoupon,
  };
}
```

**Solution**

```js
function summary(order) {
  const city = order?.shipping?.city;
  const limit = order.limit ?? 10;
  const items = order.items.toSorted((a, b) => a.price - b.price);
  order.meta ??= {};
  return {
    city,
    limit,
    cheapest: items[0],
    priciest: items.at(-1),
    hasCoupon: Object.hasOwn(order, 'coupon'),
  };
}
```
:::

:::exercise Polyfill `Set.prototype.union` and `intersection`
Write `union(a, b)` and `intersection(a, b)` as functions for older runtimes. Keep the result
order the same as the native methods (elements of `a` first).

**Solution**

```js
function union(a, b) {
  const out = new Set(a);
  for (const v of b) out.add(v);
  return out;
}

function intersection(a, b) {
  const out = new Set();
  for (const v of a) if (b.has(v)) out.add(v);
  return out;
}

union(new Set([1, 2]), new Set([2, 3]));        // → Set {1, 2, 3}
intersection(new Set([1, 2]), new Set([2, 3])); // → Set {2}
```

The native `intersection` may iterate the smaller set for speed, so its result order can differ
when `b` is smaller — another reason not to depend on iteration order of set results.
:::

:::exercise Lazy pipeline with iterator helpers
Using iterator helpers, read the first 3 log lines that contain `"ERROR"` from a generator of
lines, without reading the rest.

**Solution**

```js
function* readLines() {
  const lines = [
    'INFO start', 'ERROR db', 'INFO ok', 'ERROR cache', 'ERROR net', 'ERROR x',
  ];
  for (const line of lines) {
    console.log('read:', line);
    yield line;
  }
}

const errors = readLines()
  .filter((line) => line.includes('ERROR'))
  .take(3)
  .toArray();

console.log(errors); // → ['ERROR db', 'ERROR cache', 'ERROR net']
// "read: ERROR x" is never printed — the generator stopped early.
```

`take(3)` closes the underlying generator once it has three values, so the last line is never
read. With arrays, you'd process every line first.
:::

:::remember
- TC39 moves features through **stages 0–4**; a new edition ships every **June**.
- **ES2015** brought the modern foundation: let/const, arrows, classes, modules, promises,
  destructuring, Map/Set, iterators.
- Everyday modern operators: `?.`, `??`, `??=`, `**`, spread/rest, numeric separators.
- Immutable array helpers (`toSorted`, `toReversed`, `toSpliced`, `with`) fit React state.
- ES2022 classes: public/private fields, private methods, static blocks, `#x in obj`.
- ES2024–2025: `Object.groupBy`, `Promise.withResolvers`, `Promise.try`, iterator helpers, Set
  methods, `RegExp.escape`, JSON modules, `Float16Array`.
- Temporal, decorators and `using` are the big upcoming features — check support and use
  polyfills/compilers until they're everywhere.
:::
