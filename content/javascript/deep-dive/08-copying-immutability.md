# Copying & Immutability

:::goals
- See the difference between **references**, **shallow copies** and **deep copies** with memory
  diagrams
- Know what spread and `Object.assign` really copy
- Understand the limits of the `JSON.parse(JSON.stringify())` trick
- Use `structuredClone` and know exactly what it supports
- Write a robust `deepClone` (circular references, `Date`, `RegExp`, `Map`, `Set`, symbols)
- Write a `deepEqual` function
- Master **immutable update patterns** for nested objects and arrays (the core of React and
  Redux state)
- Understand the idea behind **Immer**
:::

## References: why copying matters

:::eli10 Sharing a house key
When you give a friend a **copy of your house key**, you haven't given them a new house. You
both open the **same** house. If they paint the kitchen blue, you'll see a blue kitchen too.

Objects in JavaScript work like that. A variable holding an object holds a **key** (a
reference) to it, not the object itself. Copying the variable copies the key.
:::

Primitives (numbers, strings, booleans, `null`, `undefined`, symbols, bigints) are copied by
value. Objects (including arrays, functions, dates, maps) are accessed by reference.

```js
let a = 5;
let b = a;
b++;
console.log(a, b); // → 5 6

const user1 = { name: "Ana" };
const user2 = user1;      // copies the reference
user2.name = "Bea";
console.log(user1.name);  // → "Bea"
console.log(user1 === user2); // → true (same object)
```

```text
STACK (variables)             HEAP (objects)
+---------+--------+
| a       | 5      |
| b       | 6      |
| user1   | ref ---+------+
| user2   | ref ---+------+--->  { name: "Bea" }
+---------+--------+
```

## Shallow copy

A **shallow copy** creates a new top-level object, but nested objects are still shared.

:::eli10 Photocopying a folder
A shallow copy is like photocopying the **cover page** of a folder, but the papers inside are
the same papers. Change a paper inside, and both folders show the change.
:::

### Spread and `Object.assign`

```js
const original = {
  name: "Ana",
  address: { city: "Lisbon" },
  tags: ["admin"],
};

const copy1 = { ...original };
const copy2 = Object.assign({}, original);

copy1.name = "Bea";               // top level: independent
copy1.address.city = "Porto";     // nested: SHARED
copy2.tags.push("editor");        // nested: SHARED

console.log(original.name);         // → "Ana"
console.log(original.address.city); // → "Porto"  (changed!)
console.log(original.tags);         // → ["admin", "editor"] (changed!)
```

```text
original ---> { name: "Ana",  address: ref ---+, tags: ref --+ }
                                              |              |
copy1 ------> { name: "Bea",  address: ref ---+  tags: ref --+ }
                                              v              v
                                    { city: "Porto" }   ["admin", "editor"]
```

### Shallow copies of arrays

```js
const nums = [1, 2, 3];
const c1 = [...nums];
const c2 = nums.slice();
const c3 = Array.from(nums);
const c4 = nums.concat();
console.log(c1 !== nums && c2 !== nums); // → true

const matrix = [[1, 2], [3, 4]];
const shallow = [...matrix];
shallow[0][0] = 99;
console.log(matrix[0][0]); // → 99 (inner arrays shared)
```

:::concept What spread and assign copy exactly
Both copy **own enumerable** properties, including **symbol** keys. They do not copy the
prototype (the result is a plain object), non-enumerable properties, or getters/setters (getters
are **called** and their values copied). `Object.assign` uses `[[Set]]` on the target, so it
triggers target setters; spread uses `[[Define]]` (creates fresh properties). For class
instances, spread loses methods because they live on the prototype.
:::

```js
class Point {
  constructor(x, y) { this.x = x; this.y = y; }
  len() { return Math.hypot(this.x, this.y); }
}
const p = new Point(3, 4);
const q = { ...p };
console.log(q.len); // → undefined (prototype not copied)

const r = Object.assign(Object.create(Object.getPrototypeOf(p)), p);
console.log(r.len()); // → 5
```

## Deep copy

A **deep copy** duplicates every nested object, so the copy shares nothing mutable with the
original.

```text
original --> { name, address: ref --> {city: "Lisbon"} }
deepCopy --> { name, address: ref --> {city: "Lisbon"} }   <- a different object
```

### The JSON trick and its limits

```js
const data = { a: 1, nested: { b: 2 } };
const copy = JSON.parse(JSON.stringify(data));
copy.nested.b = 99;
console.log(data.nested.b); // → 2
```

It works for plain JSON data, but breaks on many types:

```js
const tricky = {
  date: new Date("2026-01-01"),
  undef: undefined,
  fn() {},
  sym: Symbol("s"),
  nan: NaN,
  inf: Infinity,
  map: new Map([["k", 1]]),
  set: new Set([1]),
  regex: /ab+c/gi,
  big: 10n, // BigInt
};

// JSON.stringify(tricky) → TypeError: Do not know how to serialize a BigInt
delete tricky.big;
console.log(JSON.parse(JSON.stringify(tricky)));
// → {
//     date: "2026-01-01T00:00:00.000Z",  (string, not Date)
//     nan: null,                          (NaN → null)
//     inf: null,                          (Infinity → null)
//     map: {},                            (Map → empty object)
//     set: {},                            (Set → empty object)
//     regex: {}                           (RegExp → empty object)
//   }
//   undef, fn and sym are dropped entirely

const loop = {};
loop.self = loop;
// JSON.stringify(loop); // TypeError: Converting circular structure to JSON
```

| Value | After JSON round-trip |
|-------|----------------------|
| `Date` | ISO string |
| `undefined`, functions, symbols (as values) | removed (in arrays: `null`) |
| `NaN`, `Infinity`, `-Infinity` | `null` |
| `Map`, `Set`, `RegExp`, `Error` | `{}` |
| `BigInt` | throws `TypeError` |
| circular reference | throws `TypeError` |
| class instances | plain objects (prototype lost) |
| `-0` | `0` |

## `structuredClone`

:::eli10 A proper photocopy machine
`structuredClone` is a built-in machine that copies the folder **and every paper inside**,
even papers that point to each other. It knows how to copy dates, maps and sets correctly. It
just can't copy "living" things like functions.
:::

`structuredClone(value, { transfer })` is available in all modern browsers and Node 17+. It uses
the **structured clone algorithm** (the same one used by `postMessage` and IndexedDB).

```js
const original = {
  date: new Date("2026-01-01"),
  map: new Map([["k", { deep: true }]]),
  set: new Set([1, 2]),
  regex: /ab+c/gi,
  big: 10n,
  nan: NaN,
  nested: { arr: [1, { x: 2 }] },
  bytes: new Uint8Array([1, 2, 3]),
};
original.self = original; // circular!

const clone = structuredClone(original);

console.log(clone.date instanceof Date);         // → true
console.log(clone.map.get("k") !== original.map.get("k")); // → true (deep)
console.log(clone.self === clone);               // → true (cycle preserved)
console.log(clone.big, clone.nan);               // → 10n NaN
```

### What it supports and what it doesn't

| Supported | Not supported |
|-----------|---------------|
| Primitives (except symbols), plain objects, arrays | Functions (throws `DataCloneError`) |
| `Date`, `RegExp`, `Map`, `Set`, `ArrayBuffer`, typed arrays | DOM nodes (throws) |
| `Error` types (message, name, cause, stack in most engines) | Symbols as values (throws) |
| `Blob`, `File`, `ImageData` (browser) | Symbol-keyed properties (silently dropped) |
| Circular and shared references | Prototypes and class identity (become plain objects) |
| `BigInt`, `NaN`, `-0` | Getters/setters (values copied), property descriptors |
| | `WeakMap`, `WeakSet`, `Promise`, `Proxy` (throws) |

```js
class User {
  constructor(name) { this.name = name; }
  greet() { return `hi ${this.name}`; }
}
const u = structuredClone(new User("Ana"));
console.log(u instanceof User, u.greet); // → false undefined

try {
  structuredClone({ fn() {} });
} catch (e) {
  console.log(e.name); // → "DataCloneError"
}
```

:::tip Transfer instead of copy
`structuredClone(buffer, { transfer: [buffer] })` moves an `ArrayBuffer` instead of copying it:
fast for large binary data, but the original becomes detached (length 0). Same idea as
transferring to a Web Worker with `postMessage`.
:::

## Writing a robust `deepClone`

Writing your own clone teaches you every edge case. Requirements:

1. Primitives and functions are returned as-is (functions are shared by reference).
2. Handles `Date`, `RegExp`, `Map`, `Set`, arrays and plain objects.
3. Preserves the prototype of other objects (class instances).
4. Copies own enumerable string **and** symbol keys (non-enumerable ones are skipped, like
   spread does).
5. Handles **circular references** using a `WeakMap` of original → clone.

```js
function deepClone(value, seen = new WeakMap()) {
  // 1. Primitives and functions
  if (value === null || typeof value !== "object") return value;

  // 5. Already cloned? (circular or shared reference)
  if (seen.has(value)) return seen.get(value);

  // 2. Special built-ins
  if (value instanceof Date) return new Date(value.getTime());
  if (value instanceof RegExp) {
    const re = new RegExp(value.source, value.flags);
    re.lastIndex = value.lastIndex;
    return re;
  }
  if (value instanceof Map) {
    const result = new Map();
    seen.set(value, result); // register BEFORE recursing
    for (const [k, v] of value) {
      result.set(deepClone(k, seen), deepClone(v, seen));
    }
    return result;
  }
  if (value instanceof Set) {
    const result = new Set();
    seen.set(value, result);
    for (const v of value) result.add(deepClone(v, seen));
    return result;
  }
  if (ArrayBuffer.isView(value)) {
    return value.slice(); // typed arrays: copy their bytes
  }

  // 3. Arrays and objects (keep prototype)
  const result = Array.isArray(value)
    ? []
    : Object.create(Object.getPrototypeOf(value));
  seen.set(value, result);

  // 4. Own enumerable string + symbol keys
  for (const key of Reflect.ownKeys(value)) {
    const desc = Object.getOwnPropertyDescriptor(value, key);
    if (!desc.enumerable) continue;
    result[key] = deepClone(value[key], seen);
  }
  return result;
}
```

Let's test it:

```js
const ID = Symbol("id");
const source = {
  name: "Ana",
  born: new Date("1990-05-01"),
  pattern: /x/g,
  roles: new Set(["admin"]),
  prefs: new Map([["theme", { dark: true }]]),
  list: [1, [2, 3]],
  [ID]: 7,
  point: new (class P { constructor() { this.x = 1; } sum() { return this.x; } })(),
};
source.me = source;
source.list.push(source.list); // array cycle

const c = deepClone(source);

console.log(c !== source && c.me === c);              // → true
console.log(c.list[2] === c.list);                    // → true
console.log(c.born.getTime() === source.born.getTime()); // → true
console.log(c.born !== source.born);                     // → true
console.log(c.prefs.get("theme") !== source.prefs.get("theme")); // → true
console.log(c[ID], c.point.sum());                    // → 7 1
```

:::concept Why register in `seen` before recursing
If we stored the clone in `seen` only after copying children, a cycle (`obj.self = obj`) would
recurse forever: the child would look up `obj` in `seen`, not find it, and start cloning it
again. Registering the empty result first means the cycle resolves to the in-progress clone.
A `WeakMap` is used so the bookkeeping doesn't keep originals alive after the call.
:::

:::warning Deep recursion on huge data
This `deepClone` uses recursion, so extremely deep structures (tens of thousands of levels) can
overflow the stack (Chapter 1). For such data use an iterative version with an explicit stack, or
`structuredClone`, which is implemented natively.
:::

## `deepEqual`

Comparing objects with `===` compares references. To compare contents you need a structural
comparison.

```js
function deepEqual(a, b, seen = new WeakMap()) {
  if (Object.is(a, b)) return true; // handles NaN, and same reference

  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) {
    return false;
  }

  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;

  // cycle guard: if we're already comparing a with b, assume equal
  if (seen.get(a) === b) return true;
  seen.set(a, b);

  if (a instanceof Date) return a.getTime() === b.getTime();
  if (a instanceof RegExp) return a.source === b.source && a.flags === b.flags;

  if (a instanceof Map) {
    if (a.size !== b.size) return false;
    for (const [k, v] of a) {
      if (!b.has(k) || !deepEqual(v, b.get(k), seen)) return false;
    }
    return true;
  }

  if (a instanceof Set) {
    if (a.size !== b.size) return false;
    for (const v of a) if (!b.has(v)) return false; // primitives / same refs
    return true;
  }

  const keysA = Reflect.ownKeys(a);
  const keysB = Reflect.ownKeys(b);
  if (keysA.length !== keysB.length) return false;

  for (const key of keysA) {
    if (!Object.hasOwn(b, key)) return false;
    if (!deepEqual(a[key], b[key], seen)) return false;
  }
  return true;
}

console.log(deepEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })); // → true
console.log(deepEqual({ a: 1 }, { a: 1, b: undefined }));            // → false
console.log(deepEqual([NaN], [NaN]));                                // → true
console.log(deepEqual(new Map([[1, { x: 1 }]]), new Map([[1, { x: 1 }]]))); // → true
console.log(deepEqual([1, 2], { 0: 1, 1: 2 })); // → false (prototypes)
```

:::note Sets of objects
Our `Set` branch compares members with `has`, which uses SameValueZero (reference equality for
objects). Deep comparison of sets of objects needs an O(n²) pairing search. Libraries like
Lodash's `isEqual` handle this; for state comparisons you rarely need it.
:::

## Why immutability matters for React and Redux

:::eli10 Spot the difference
If someone gives you two drawings and asks "did anything change?", you'd have to compare every
pixel. But if the rule is "whenever you change something, draw on a **new** sheet of paper",
you just check: "is it the same sheet?". If it's the same sheet, nothing changed. That's why
React and Redux want new objects instead of edited ones.
:::

React (`useState`, `memo`, `useMemo` deps) and Redux (`useSelector`, `connect`) decide whether
something changed by **reference equality** (`Object.is`). If you mutate an object in place, the
reference stays the same, so React thinks nothing changed and **doesn't re-render**.

```js
// BAD: mutation keeps the same reference
const state = { todos: [{ id: 1, done: false }] };
state.todos[0].done = true;
// React/Redux see the same state object → no update

// GOOD: new objects along the changed path
const next = {
  ...state,
  todos: state.todos.map((t) => (t.id === 1 ? { ...t, done: true } : t)),
};
console.log(next !== state, next.todos[0] !== state.todos[0]); // → true true
```

**Structural sharing:** only objects on the path to the change are copied; everything else is
reused. That keeps updates cheap and lets memoized children skip re-rendering.

```text
state ----------> { user, todos ---> [ t1, t2, t3 ] }
next  ----------> { user, todos ---> [ t1, t2', t3 ] }
                    ^ same            ^   ^ new  ^ same
```

## Immutable update patterns

These patterns appear in every React reducer and Redux slice written without Immer.

### Objects

```js
const user = { name: "Ana", address: { city: "Lisbon", zip: "1000" }, age: 30 };

// Update a top-level field
const u1 = { ...user, age: 31 };

// Update a nested field: copy every level on the path
const u2 = { ...user, address: { ...user.address, city: "Porto" } };

// Add a field
const u3 = { ...user, email: "ana@example.com" };

// Remove a field (rest destructuring)
const { age, ...u4 } = user;
console.log(u4); // → { name: "Ana", address: {...} }

// Dynamic key
const field = "name";
const u5 = { ...user, [field]: "Bea" };
```

### Arrays

```js
const items = [
  { id: 1, title: "A" },
  { id: 2, title: "B" },
  { id: 3, title: "C" },
];

// Add to end / start
const add1 = [...items, { id: 4, title: "D" }];
const add2 = [{ id: 0, title: "Z" }, ...items];

// Insert at index 1
const ins = [...items.slice(0, 1), { id: 9, title: "X" }, ...items.slice(1)];
const ins2 = items.toSpliced(1, 0, { id: 9, title: "X" }); // ES2023

// Remove by id
const rem = items.filter((i) => i.id !== 2);

// Update one item
const upd = items.map((i) => (i.id === 2 ? { ...i, title: "B!" } : i));
const upd2 = items.with(1, { ...items[1], title: "B!" }); // ES2023, by index

// Sort / reverse without mutating (ES2023)
const sorted = items.toSorted((a, b) => b.id - a.id);
const reversed = items.toReversed();

console.log(items.length, sorted[0].id); // → 3 3 (original untouched)
```

:::tip ES2023 change-by-copy methods
`toSorted`, `toReversed`, `toSpliced` and `with(index, value)` return new arrays and leave the
original untouched. They replace the old `[...arr].sort()` idiom and are perfect for React state.
:::

### Deeply nested updates

```js
const state = {
  board: {
    columns: {
      todo: { id: "todo", cards: [{ id: "c1", text: "Write docs", labels: ["docs"] }] },
      done: { id: "done", cards: [] },
    },
  },
};

// Add a label to card c1 in column "todo"
const next = {
  ...state,
  board: {
    ...state.board,
    columns: {
      ...state.board.columns,
      todo: {
        ...state.board.columns.todo,
        cards: state.board.columns.todo.cards.map((card) =>
          card.id === "c1" ? { ...card, labels: [...card.labels, "urgent"] } : card
        ),
      },
    },
  },
};

console.log(next.board.columns.done === state.board.columns.done); // → true (shared)
console.log(state.board.columns.todo.cards[0].labels);             // → ["docs"]
```

This works, but it's noisy. Two ways to tame it: **normalise** state (flat lookup tables by id,
covered in the Redux volume) or use **Immer**.

### A tiny `setIn` helper

```js
function setIn(obj, [key, ...rest], value) {
  const current = obj ?? (typeof key === "number" ? [] : {});
  const nextValue = rest.length ? setIn(current[key], rest, value) : value;
  if (Array.isArray(current)) {
    const copy = [...current]; // with() would throw for an index past the end
    copy[key] = nextValue;
    return copy;
  }
  return { ...current, [key]: nextValue };
}

const s = { a: { b: [{ c: 1 }, { c: 2 }] } };
const s2 = setIn(s, ["a", "b", 1, "c"], 99);
console.log(s2.a.b[1].c, s.a.b[1].c, s2.a.b[0] === s.a.b[0]); // → 99 2 true
```

## Immer preview

:::eli10 Write on tracing paper
Immer gives you a sheet of tracing paper over your state. You scribble changes on it as if you
were editing the real thing. When you're done, Immer looks at what you scribbled and builds a
brand-new state with only those parts changed. The original is never touched.
:::

```js
import { produce } from "immer";

const next = produce(state, (draft) => {
  draft.board.columns.todo.cards[0].labels.push("urgent"); // "mutate" the draft
});

console.log(next.board.columns.done === state.board.columns.done); // → true
console.log(state.board.columns.todo.cards[0].labels);             // → ["docs"]
```

How it works in one paragraph: `draft` is a **Proxy** (Chapter 11) around the original. Reads
pass through. The first write to any object creates a shallow copy of that object and marks it
and its parents as modified (**copy-on-write**). When the recipe finishes, Immer walks the
modified tree, builds the final object from copies plus untouched originals (structural
sharing), and in development **auto-freezes** the result. Redux Toolkit's `createSlice` runs
every reducer inside `produce`, which is why you can write `state.value += 1` in a slice.

:::warning Immer rule: mutate OR return, not both
Inside a recipe either mutate the draft or return a brand-new value. Returning a new object
**and** mutating the draft throws an error. Also, arrow shorthand like
`(draft) => draft.count++` returns a number: wrap it in braces `(draft) => { draft.count++; }`.
:::

## Practice

:::question Q1. What is the difference between a shallow copy and a deep copy?
**Answer:** A shallow copy creates a new top-level container but copies nested objects by
reference, so they're shared. A deep copy recursively duplicates every nested object so the
copy and original share no mutable parts.
:::

:::question Q2. List four things `JSON.parse(JSON.stringify(x))` gets wrong.
**Answer:** Dates become strings; `undefined`, functions and symbols are dropped; `NaN` and
`Infinity` become `null`; `Map`/`Set`/`RegExp` become `{}`; `BigInt` and circular references
throw; prototypes are lost.
:::

:::question Q3. What does `structuredClone` fail on?
**Answer:** Functions, DOM nodes, symbols as values, `WeakMap`/`WeakSet`, Proxies and Promises
throw a `DataCloneError`. It silently drops symbol-keyed properties, prototypes (class instances
become plain objects), getters/setters (values copied) and property descriptors.
:::

:::question Q4. What does this print?
```js
const a = { x: { y: 1 } };
const b = { ...a };
const c = structuredClone(a);
a.x.y = 2;
console.log(b.x.y, c.x.y);
```

**Answer:** `2 1`. The spread copy shares the nested object; the structured clone does not.
:::

:::question Q5. Why does React need immutable updates?
**Answer:** React compares state and props by reference (`Object.is`). Mutating in place keeps
the same reference, so React may skip re-rendering and memoized components/selectors return
stale results. Creating new objects along the changed path signals the change cheaply.
:::

:::question Q6. What is structural sharing?
**Answer:** When producing a new version of a tree, you copy only the nodes on the path to the
change and reuse every untouched subtree by reference. It keeps updates fast and memory-light,
and lets unchanged parts keep the same identity so memoized consumers skip work.
:::

:::question Q7. Why does `deepClone` need a `WeakMap`?
**Answer:** To map each original object to its clone. If we meet the same original again (a
cycle or a shared reference), we return the existing clone instead of recursing forever, and
shared references stay shared in the result. `WeakMap` avoids keeping originals alive.
:::

:::exercise Immutable `removeIn`
Write `removeIn(obj, path)` that returns a new object with the key at `path` removed (works with
objects and arrays) without mutating the input.

**Solution**

```js
function removeIn(obj, [key, ...rest]) {
  if (obj == null) return obj;
  if (rest.length === 0) {
    if (Array.isArray(obj)) return obj.toSpliced(key, 1);
    const { [key]: _removed, ...others } = obj;
    return others;
  }
  const child = removeIn(obj[key], rest);
  return Array.isArray(obj) ? obj.with(key, child) : { ...obj, [key]: child };
}

const state = { users: [{ id: 1, tmp: true }, { id: 2 }], meta: { a: 1, b: 2 } };
const s1 = removeIn(state, ["users", 0, "tmp"]);
const s2 = removeIn(state, ["meta", "b"]);
const s3 = removeIn(state, ["users", 1]);

console.log(s1.users[0]);  // → { id: 1 }
console.log(s2.meta);      // → { a: 1 }
console.log(s3.users);     // → [{ id: 1, tmp: true }]
console.log(state.users[0].tmp, state.meta.b); // → true 2 (unchanged)
```

Why it works: each level is copied (spread, `with`, `toSpliced`) and only the target key is
dropped; untouched siblings are shared.
:::

:::exercise Iterative deep clone (no recursion)
Write `deepCloneIterative(obj)` for plain objects and arrays, supporting cycles, using an explicit
stack so it can't overflow.

**Solution**

```js
function deepCloneIterative(root) {
  if (root === null || typeof root !== "object") return root;
  const seen = new WeakMap();
  const makeEmpty = (v) => (Array.isArray(v) ? [] : {});

  const rootCopy = makeEmpty(root);
  seen.set(root, rootCopy);
  const stack = [[root, rootCopy]];

  while (stack.length) {
    const [src, dst] = stack.pop();
    for (const key of Object.keys(src)) {
      const val = src[key];
      if (val === null || typeof val !== "object") {
        dst[key] = val;
      } else if (seen.has(val)) {
        dst[key] = seen.get(val);
      } else {
        const copy = makeEmpty(val);
        seen.set(val, copy);
        dst[key] = copy;
        stack.push([val, copy]);
      }
    }
  }
  return rootCopy;
}

let deep = {};
let cur = deep;
for (let i = 0; i < 100_000; i++) cur = cur.next = {};
const cloned = deepCloneIterative(deep);
console.log(cloned !== deep && typeof cloned.next.next === "object"); // → true
```

Why it works: pending (source, destination) pairs are kept in a heap array instead of call
frames, and the `WeakMap` handles cycles exactly like the recursive version.
:::

:::exercise Todo reducer with immutable updates
Write a reducer `todos(state, action)` handling `added`, `toggled`, `renamed` and `removed`
without mutation.

**Solution**

```js
function todos(state = [], action) {
  switch (action.type) {
    case "added":
      return [...state, { id: action.id, text: action.text, done: false }];
    case "toggled":
      return state.map((t) => (t.id === action.id ? { ...t, done: !t.done } : t));
    case "renamed":
      return state.map((t) => (t.id === action.id ? { ...t, text: action.text } : t));
    case "removed":
      return state.filter((t) => t.id !== action.id);
    default:
      return state; // same reference = "no change"
  }
}

let s = todos(undefined, { type: "added", id: 1, text: "Learn" });
const before = s;
s = todos(s, { type: "toggled", id: 1 });
console.log(s[0].done, before[0].done); // → true false
console.log(todos(s, { type: "unknown" }) === s); // → true
```

Why it works: every branch returns new arrays/objects for what changed, and the default branch
returns the same reference so consumers know nothing changed.
:::

:::remember
- Variables hold **references** to objects; copying the variable shares the object.
- Spread / `Object.assign` / `slice` make **shallow** copies: nested objects are shared.
- JSON round-trips lose Dates, `undefined`, functions, Maps, Sets, NaN, and throw on cycles and
  BigInt.
- `structuredClone` deep-copies most built-ins and cycles, but not functions, DOM nodes,
  symbols or prototypes.
- A robust `deepClone` uses a `WeakMap` registered **before** recursing.
- React and Redux detect changes by **reference**: never mutate state; copy along the path
  (structural sharing).
- Use `toSorted`, `toReversed`, `toSpliced`, `with` for array updates.
- Immer lets you write "mutating" code on a Proxy draft and produces an immutable result.
:::
