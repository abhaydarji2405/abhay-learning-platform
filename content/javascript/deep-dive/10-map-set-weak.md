# Map, Set, WeakMap, WeakSet, WeakRef & FinalizationRegistry

:::goals
- Use the full `Map` and `Set` APIs and know when they beat plain objects and arrays
- Use the ES2025 **Set methods**: `union`, `intersection`, `difference`,
  `symmetricDifference`, `isSubsetOf`, `isSupersetOf`, `isDisjointFrom`
- Group data with `Map.groupBy` and `Object.groupBy`
- Understand **weak references** and how they interact with garbage collection
- Apply `WeakMap` and `WeakSet` to caches, private data and DOM metadata
- Know what `WeakRef` and `FinalizationRegistry` are for, and why to use them rarely
- Build an **LRU cache** with `Map`
:::

## Map

:::eli10 A coat check with any kind of ticket
A plain object is like a coat check that only accepts paper tickets with words written on them
(string keys). A `Map` is a coat check that accepts **anything** as a ticket: a number, an
object, even a function. It also remembers the order coats were handed in and can tell you
instantly how many coats it's holding.
:::

```js
const scores = new Map();

scores.set("ana", 10);
scores.set("ben", 7).set("cai", 12);   // set() returns the map, so it chains

console.log(scores.get("ana"));  // → 10
console.log(scores.has("ben"));  // → true
console.log(scores.size);        // → 3
scores.delete("ben");            // → true
console.log([...scores]);        // → [["ana", 10], ["cai", 12]]
scores.clear();
console.log(scores.size);        // → 0
```

### Any value can be a key

```js
const objKey = { id: 1 };
const fnKey = () => {};
const m = new Map([
  [objKey, "object as key"],
  [fnKey, "function as key"],
  [NaN, "NaN works too"],
  [1, "number one"],
  ["1", "string one"],
]);

console.log(m.get(objKey));   // → "object as key"
console.log(m.get({ id: 1 })); // → undefined (different object)
console.log(m.get(NaN));      // → "NaN works too"
console.log(m.get(1), m.get("1")); // → "number one" "string one"
```

Keys are compared with **SameValueZero**: like `===`, but `NaN` equals `NaN` (and `+0` equals
`-0`).

### Iterating a Map

Maps iterate in **insertion order**.

```js
const prices = new Map([["apple", 1.2], ["pear", 0.8], ["fig", 2.5]]);

for (const [fruit, price] of prices) console.log(fruit, price);
prices.forEach((price, fruit) => console.log(fruit, price)); // note: (value, key)

console.log([...prices.keys()]);   // → ["apple", "pear", "fig"]
console.log([...prices.values()]); // → [1.2, 0.8, 2.5]

// Convert between Map and object
const obj = Object.fromEntries(prices);   // → { apple: 1.2, pear: 0.8, fig: 2.5 }
const back = new Map(Object.entries(obj));

// Transform a Map
const doubled = new Map([...prices].map(([k, v]) => [k, v * 2]));
console.log(doubled.get("fig")); // → 5
```

### Map vs Object

| | `Map` | Plain object |
|---|---|---|
| Key types | Any value | Strings and symbols only (others are converted to strings) |
| Order | Insertion order, always | Integer keys first, then insertion (Chapter 7) |
| Size | `map.size` (O(1)) | `Object.keys(obj).length` (O(n)) |
| Iteration | Directly iterable | Need `Object.entries` etc. |
| Default keys | None | Inherits `toString`, `constructor`... (unless `Object.create(null)`) |
| Frequent add/delete | Optimised for it | Can fall into slower "dictionary mode" |
| JSON | Not supported directly | Native |
| Syntax | `get`/`set` methods | `obj.key`, literals, destructuring |

:::tip Rule of thumb
Use a **plain object** for fixed-shape records ("a user has a name and email"), especially data
that goes to/from JSON. Use a **Map** for dynamic collections keyed by IDs or objects, where you
add and remove entries often, need the size, or need non-string keys.
:::

```js
// Serialising a Map to JSON
const m2 = new Map([["a", 1], ["b", 2]]);
const json = JSON.stringify([...m2]);          // → '[["a",1],["b",2]]'
const restored = new Map(JSON.parse(json));
console.log(restored.get("b"));                // → 2
```

## Set

:::eli10 A guest list with no duplicates
A `Set` is a guest list where each name can only appear once. If you try to add "Ana" twice,
the list still has one "Ana". And checking "is Ana on the list?" is instant, no matter how long
the list is.
:::

```js
const tags = new Set(["js", "react", "js"]);
console.log(tags.size);          // → 2
tags.add("redux").add("react");  // duplicates ignored
console.log(tags.has("redux"));  // → true
tags.delete("js");
console.log([...tags]);          // → ["react", "redux"]

// Remove duplicates from an array
const unique = [...new Set([3, 1, 3, 2, 1])];
console.log(unique);             // → [3, 1, 2] (keeps first-seen order)

// Unique characters
console.log(new Set("mississippi").size); // → 4
```

### Set vs Array

| | `Set` | `Array` |
|---|---|---|
| Duplicates | Not allowed | Allowed |
| `has` / `includes` | O(1) average | O(n) |
| Index access | No | Yes (`arr[i]`) |
| Order | Insertion | Index |
| Removing a value | `delete(v)` O(1) | `filter`/`splice` O(n) |

```js
// Performance difference for membership checks
const ids = Array.from({ length: 100_000 }, (_, i) => i);
const idSet = new Set(ids);

console.time("array includes");
for (let i = 0; i < 10_000; i++) ids.includes(99_999);
console.timeEnd("array includes"); // e.g. ~150ms

console.time("set has");
for (let i = 0; i < 10_000; i++) idSet.has(99_999);
console.timeEnd("set has");        // e.g. ~0.3ms
```

## ES2025 Set methods

Before ES2025 you had to write set operations by hand with `filter`. Now they're built in
(Chrome 122+, Firefox 127+, Safari 17+, Node 22+).

```mermaid
flowchart LR
  A["A = 1 2 3 4"] --> U["union: 1 2 3 4 5 6"]
  B["B = 3 4 5 6"] --> U
  A --> I["intersection: 3 4"]
  B --> I
  A --> D["A.difference B: 1 2"]
  A --> S["symmetricDifference: 1 2 5 6"]
  B --> S
```

```js
const a = new Set([1, 2, 3, 4]);
const b = new Set([3, 4, 5, 6]);

console.log(a.union(b));               // → Set {1, 2, 3, 4, 5, 6}
console.log(a.intersection(b));        // → Set {3, 4}
console.log(a.difference(b));          // → Set {1, 2}
console.log(b.difference(a));          // → Set {5, 6}
console.log(a.symmetricDifference(b)); // → Set {1, 2, 5, 6}

console.log(new Set([1, 2]).isSubsetOf(a));   // → true
console.log(a.isSupersetOf(new Set([1, 4]))); // → true
console.log(a.isDisjointFrom(new Set([9])));  // → true
```

All of these return **new** sets and never mutate the originals. The argument must be
**set-like**: an object with `size`, `has()` and `keys()`. A `Map` works (its keys are used);
a plain array does **not**.

```js
const permissions = new Set(["read", "write"]);
// permissions.union(["admin"]);           // TypeError: array is not set-like
console.log(permissions.union(new Set(["admin"]))); // → Set {"read", "write", "admin"}
```

### Real-world: role checks and diffing

```js
const required = new Set(["read", "write"]);
const userPerms = new Set(["read", "comment"]);

const missing = required.difference(userPerms);
console.log(missing.size === 0 ? "allowed" : `missing: ${[...missing]}`);
// → "missing: write"

// Which selected rows were added or removed since last render?
const before = new Set([1, 2, 3]);
const after = new Set([2, 3, 4]);
console.log([...after.difference(before)]); // added   → [4]
console.log([...before.difference(after)]); // removed → [1]
```

## Grouping: `Object.groupBy` and `Map.groupBy` (ES2024)

```js
const people = [
  { name: "Ana", team: "web", age: 31 },
  { name: "Ben", team: "api", age: 25 },
  { name: "Cai", team: "web", age: 40 },
];

const byTeam = Object.groupBy(people, (p) => p.team);
console.log(byTeam.web.map((p) => p.name)); // → ["Ana", "Cai"]

// Map.groupBy allows non-string keys, e.g. objects or booleans
const seniors = Map.groupBy(people, (p) => p.age >= 30);
console.log(seniors.get(true).length); // → 2
```

`Object.groupBy` returns a **null-prototype** object, so it's safe for any key.

## Weak references and garbage collection

:::eli10 A note that doesn't count as a reason to keep something
Imagine a toy box that gets emptied of any toy nobody is holding. If you hold a toy, it stays.
A **strong** reference is like holding the toy. A **weak** reference is like a sticky note on the
toy saying "this toy is blue". The note doesn't count as holding it. When nobody else holds the
toy, it gets cleared away, and the note disappears with it.
:::

The garbage collector frees objects that are no longer **reachable** (Chapter 13). A normal
`Map` keeps its keys reachable forever, even if nothing else uses them:

```js
let user = { name: "Ana" };
const visits = new Map();
visits.set(user, 3);

user = null;
// The { name: "Ana" } object is still reachable through `visits`.
// It can never be garbage collected until we delete it from the map. Memory leak risk.
```

A `WeakMap` holds its keys **weakly**: if the key object is unreachable from anywhere else, the
entry disappears and both key and value can be collected.

## WeakMap

```js
const visitsWeak = new WeakMap();
let person = { name: "Ana" };
visitsWeak.set(person, 3);
console.log(visitsWeak.get(person)); // → 3

person = null;
// Now nothing strongly references the object. The GC may remove the entry and value.
```

Restrictions (all because entries can vanish at any time):

- Keys must be **objects** or **non-registered symbols** (ES2023), not primitives.
- **No** `size`, `keys()`, `values()`, `entries()`, `forEach`, or `clear()`. You can't list
  what's inside.
- Only `get`, `set`, `has`, `delete`.

:::concept Ephemerons
A WeakMap entry is an **ephemeron**: the value is kept alive only as long as the key is alive.
Even if the value references the key (`wm.set(obj, { owner: obj })`), it doesn't keep the key
alive. The GC treats key → value as a conditional edge. This is what makes WeakMap safe for
attaching data to objects you don't own.
:::

### Use case 1: caching computed results per object

```js
const cache = new WeakMap();

function expensiveSummary(report) {
  if (cache.has(report)) return cache.get(report);
  const summary = { total: report.rows.reduce((s, r) => s + r.amount, 0) };
  cache.set(report, summary);
  return summary;
}

let report = { rows: [{ amount: 5 }, { amount: 7 }] };
console.log(expensiveSummary(report).total); // → 12 (computed)
console.log(expensiveSummary(report).total); // → 12 (cached)
report = null; // report and its cached summary can both be collected
```

:::tip This is how many memoizers work
Reselect (Redux), React's internal caches, and libraries that cache per-object results often use
WeakMaps so the cache never outlives the objects it describes. With immutable state, a new state
object is a new key, and old entries vanish with the old state.
:::

### Use case 2: private data (pre-`#private`)

```js
const privates = new WeakMap();

class Person {
  constructor(name, ssn) {
    this.name = name;
    privates.set(this, { ssn });
  }
  lastFour() {
    return privates.get(this).ssn.slice(-4);
  }
}

const p = new Person("Ana", "123-45-6789");
console.log(p.lastFour());    // → "6789"
console.log(Object.keys(p));  // → ["name"] (ssn is not on the object)
```

Babel and TypeScript compile `#private` fields to essentially this pattern for older targets.

### Use case 3: DOM metadata

```js
const elementState = new WeakMap();

function trackClicks(el) {
  elementState.set(el, { clicks: 0 });
  el.addEventListener("click", () => {
    const state = elementState.get(el);
    state.clicks++;
    console.log(`clicked ${state.clicks} times`);
  });
}

// When the element is removed from the DOM and no other references remain,
// its WeakMap entry goes away automatically. No manual cleanup needed.
```

## WeakSet

A `WeakSet` holds objects weakly. It only has `add`, `has`, `delete`.

```js
const visited = new WeakSet();

function visit(node) {
  if (visited.has(node)) return "already seen";
  visited.add(node);
  return "first visit";
}

const nodeA = {};
console.log(visit(nodeA)); // → "first visit"
console.log(visit(nodeA)); // → "already seen"
```

Use cases: marking objects as "processed" (cycle detection in deep traversal), tagging objects
created by a factory (`brand checks`), tracking which DOM nodes were already initialised.

```js
const validated = new WeakSet();
function validate(form) {
  // ...checks...
  validated.add(form);
  return form;
}
function submit(form) {
  if (!validated.has(form)) throw new Error("Validate first");
  return "submitted";
}
const f = validate({ email: "a@b.c" });
console.log(submit(f)); // → "submitted"
```

## WeakRef

:::eli10 A phone number that might stop working
A `WeakRef` is like having a friend's phone number without being their guardian. You can try
calling (`deref()`). If they've moved away (been garbage collected), the call doesn't go
through (`undefined`). Having the number doesn't stop them from moving.
:::

`WeakRef` (ES2021) holds a weak reference to a single object (or non-registered symbol).
`deref()` returns the object, or `undefined` if it has been collected.

```js
class ImageCache {
  #refs = new Map(); // url -> WeakRef<ImageData-like object>

  get(url) {
    const cached = this.#refs.get(url)?.deref();
    if (cached) return cached;
    const img = this.#load(url);
    this.#refs.set(url, new WeakRef(img));
    return img;
  }

  #load(url) {
    return { url, pixels: new Uint8Array(1_000_000) }; // pretend this is expensive
  }
}

const images = new ImageCache();
const logo = images.get("/logo.png");
console.log(images.get("/logo.png") === logo); // → true (still alive: we hold `logo`)
```

:::warning WeakRef is a last resort
The spec and MDN both warn: **avoid WeakRef where possible**. When the GC runs is unpredictable
and differs between engines; an object may live much longer than expected or be collected
sooner. Never use it for program logic that must happen. Also, within one synchronous job, a
`deref()`'d object stays alive (engines keep it until the job ends), so you can't observe
collection mid-function.
:::

## FinalizationRegistry

`FinalizationRegistry` (ES2021) lets you request a callback **after** a registered object has
been garbage collected.

```js
const registry = new FinalizationRegistry((heldValue) => {
  console.log(`cleaned up: ${heldValue}`);
});

let bigObject = { data: new Array(1_000_000).fill(0) };
registry.register(bigObject, "bigObject #1"); // heldValue must not be the object itself

bigObject = null;
// At some later point (maybe never!) the console may show: "cleaned up: bigObject #1"
```

Typical use: cleaning up **external** resources linked to a JS object, such as removing a stale
entry from a `Map` of WeakRefs (the image cache above leaks `Map` keys otherwise), or releasing
WebAssembly memory.

```js
class SmartCache {
  #refs = new Map();
  #registry = new FinalizationRegistry((key) => {
    // Only delete if the entry wasn't replaced with a new live object
    const ref = this.#refs.get(key);
    if (ref && !ref.deref()) this.#refs.delete(key);
  });

  set(key, value) {
    this.#refs.set(key, new WeakRef(value));
    this.#registry.register(value, key);
  }

  get(key) {
    return this.#refs.get(key)?.deref();
  }
}
```

:::warning Finalizers are not destructors
Callbacks may run late, in batches, or **never** (for example if the page closes). Don't use
them to save user data, close sockets you rely on, or release locks. Use explicit cleanup
(`dispose()`, `try/finally`, or `using` declarations from the Explicit Resource Management
proposal in engines that ship it) for anything that matters.
:::

## Build it: an LRU cache with Map

:::eli10 The "most recently used" shelf
Imagine a shelf that fits only 3 books. Each time you read a book, you move it to the front.
When a new book arrives and the shelf is full, the book at the very back (the one you haven't
touched the longest) gets removed. That's an **LRU** (Least Recently Used) cache.
:::

A `Map` remembers insertion order, and deleting + re-inserting a key moves it to the end. So the
**first** key in the Map is always the least recently used.

```js
class LRUCache {
  #capacity;
  #map = new Map();

  constructor(capacity) {
    if (capacity < 1) throw new RangeError("capacity must be >= 1");
    this.#capacity = capacity;
  }

  get(key) {
    if (!this.#map.has(key)) return undefined;
    const value = this.#map.get(key);
    this.#map.delete(key);     // move to the end (most recent)
    this.#map.set(key, value);
    return value;
  }

  set(key, value) {
    if (this.#map.has(key)) this.#map.delete(key);
    this.#map.set(key, value);
    if (this.#map.size > this.#capacity) {
      const oldestKey = this.#map.keys().next().value; // first = least recent
      this.#map.delete(oldestKey);
    }
    return this;
  }

  has(key) { return this.#map.has(key); }
  get size() { return this.#map.size; }
  keys() { return [...this.#map.keys()]; }
}

const lru = new LRUCache(3);
lru.set("a", 1).set("b", 2).set("c", 3);
lru.get("a");          // "a" becomes most recent
lru.set("d", 4);       // evicts "b" (least recent)
console.log(lru.keys()); // → ["c", "a", "d"]
console.log(lru.has("b")); // → false
```

All operations are **O(1)**: Map `get`, `set`, `delete` and reading the first key are constant
time on average. This beats the classic "hash map + doubly linked list" implementation in code
size while matching it in complexity.

## Practice

:::question Q1. When would you use a `Map` instead of a plain object?
**Answer:** When keys aren't strings (objects, numbers you don't want stringified), when you
add/remove entries frequently, need a reliable insertion order or the size, or want to avoid
inherited keys and prototype pollution. Use objects for fixed-shape records and JSON data.
:::

:::question Q2. What does this print?
```js
const m = new Map();
m.set("1", "str").set(1, "num").set(NaN, "nan");
console.log(m.size, m.get(Number("1")), m.get(0 / 0));
```

**Answer:** `3 "num" "nan"`. `"1"` and `1` are different keys (no conversion). `NaN` is found
because Map uses SameValueZero.
:::

:::question Q3. Why can't you iterate a `WeakMap` or get its size?
**Answer:** Entries can disappear at any moment when the GC collects a key. Iteration or `size`
would make GC timing observable and non-deterministic, so the API only allows lookups by a key
you already hold.
:::

:::question Q4. What's the difference between `WeakMap` and `WeakRef`?
**Answer:** `WeakMap` holds **keys** weakly and associates data with an object for as long as the
object lives (values are kept alive by their keys). `WeakRef` holds a weak reference to one
object that you can try to `deref()`; it's for caches where you're OK with the object
disappearing. WeakMap is deterministic to use; WeakRef exposes GC timing and should be rare.
:::

:::question Q5. What does `a.union(b)` require of `b`?
**Answer:** `b` must be set-like: a `size` property (number), and `has` and `keys` methods. Sets
and Maps qualify; arrays do not (they have no `has` or `size`). The result is a new `Set`.
:::

:::question Q6. Why is a `Map` a natural fit for an LRU cache?
**Answer:** Map preserves insertion order and supports O(1) `delete`/`set`. Re-inserting a key on
access moves it to the end, so the first key (`map.keys().next().value`) is always the least
recently used, making eviction O(1).
:::

:::question Q7. Can `FinalizationRegistry` be used to save data when an object is collected?
**Answer:** No. Finalization callbacks are not guaranteed to run at any particular time, or at
all. Use them only as a best-effort cleanup hint; important cleanup must be explicit.
:::

:::exercise Count word frequencies and return the top N
Write `topWords(text, n)` returning the `n` most frequent words (case-insensitive) as
`[word, count]` pairs, using a `Map`.

**Solution**

```js
function topWords(text, n) {
  const counts = new Map();
  for (const word of text.toLowerCase().match(/[a-z']+/g) ?? []) {
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return [...counts]
    .toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, n);
}

console.log(topWords("the cat and the hat and the bat", 2));
// → [["the", 3], ["and", 2]]
```

Why it works: a Map gives O(1) increments; spreading it yields `[key, value]` pairs that we sort
by count (ties alphabetically).
:::

:::exercise Memoize by object identity with WeakMap
Write `memoizeByObject(fn)` for single-object-argument functions that caches per object and never
leaks.

**Solution**

```js
function memoizeByObject(fn) {
  const cache = new WeakMap();
  return (obj) => {
    if (cache.has(obj)) return cache.get(obj);
    const result = fn(obj);
    cache.set(obj, result);
    return result;
  };
}

let calls = 0;
const getTotal = memoizeByObject((cart) => {
  calls++;
  return cart.items.reduce((s, i) => s + i.price, 0);
});

const cart = { items: [{ price: 3 }, { price: 4 }] };
getTotal(cart); getTotal(cart);
const cart2 = { ...cart }; // new object = new key (like a new immutable state)
getTotal(cart2);
console.log(calls); // → 2
```

Why it works: the WeakMap keys are the objects themselves; when an object becomes unreachable,
its cached result is collected too. Immutable updates naturally invalidate the cache.
:::

:::exercise Implement set operations for older environments
Write `union`, `intersection` and `difference` functions that work with any iterables and return
Sets, without using the ES2025 methods.

**Solution**

```js
const union = (a, b) => new Set([...a, ...b]);

const intersection = (a, b) => {
  const setB = b instanceof Set ? b : new Set(b);
  return new Set([...a].filter((x) => setB.has(x)));
};

const difference = (a, b) => {
  const setB = b instanceof Set ? b : new Set(b);
  return new Set([...a].filter((x) => !setB.has(x)));
};

console.log(union([1, 2], [2, 3]));        // → Set {1, 2, 3}
console.log(intersection([1, 2, 3], [2, 3, 4])); // → Set {2, 3}
console.log(difference(new Set([1, 2, 3]), [2])); // → Set {1, 3}
```

Why it works: converting the second input to a Set makes each membership test O(1), so each
operation is O(n + m) instead of O(n × m).
:::

:::remember
- `Map`: any key type, insertion order, `size`, O(1) operations; best for dynamic collections.
- `Set`: unique values, O(1) `has`; `[...new Set(arr)]` removes duplicates.
- ES2025 Set methods (`union`, `intersection`, `difference`, `symmetricDifference`,
  `isSubsetOf`, `isSupersetOf`, `isDisjointFrom`) return new sets and need set-like arguments.
- `Object.groupBy` / `Map.groupBy` (ES2024) group arrays without `reduce`.
- `WeakMap`/`WeakSet` hold object keys weakly: perfect for per-object caches, private data and
  DOM metadata; they're not iterable.
- `WeakRef` and `FinalizationRegistry` expose GC timing; use rarely and never for essential
  logic.
- An LRU cache is a `Map` plus "delete and re-insert on access" and "evict the first key".
:::
