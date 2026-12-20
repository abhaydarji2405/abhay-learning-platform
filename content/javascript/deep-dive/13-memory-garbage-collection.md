# Memory Management & Garbage Collection

:::goals
- Understand the memory lifecycle: **allocate → use → release**
- Know what lives on the **stack** and what lives on the **heap**
- Understand **reachability** and the **mark-and-sweep** algorithm
- Learn how V8's **generational GC** works (young generation, old generation, Orinoco)
- Recognise the common **memory leaks**: globals, forgotten timers, closures, detached DOM nodes,
  event listeners, unbounded caches
- Find leaks with **Chrome DevTools**: heap snapshots, comparison view, allocation timeline
- Use `WeakMap`, `AbortController` and cleanup functions to prevent leaks
:::

## The memory lifecycle

:::eli10 Borrowing library books
Memory is like books from a library. When your program needs space, it borrows a book
(**allocate**). It reads and writes in it (**use**). When it's finished, the book should go
back on the shelf (**release**) so someone else can borrow it. In JavaScript, you never return
books yourself. A helpful librarian called the **garbage collector** walks around and collects
books nobody is reading anymore.
:::

In languages like C you call `malloc` and `free` yourself. JavaScript **allocates automatically**
when you create values, and a **garbage collector (GC)** frees memory that can no longer be
used. That's convenient, but it doesn't mean leaks are impossible: if your code keeps a
reference to something, the GC must assume you still need it.

```js
const n = 42;                          // allocates a number
const user = { name: "Ana" };          // allocates an object
const list = [1, 2, 3];                // allocates an array
const el = document.createElement("div"); // allocates a DOM node
const greet = () => "hi";              // allocates a function (maybe a closure context)
```

## Stack vs heap

| | Stack | Heap |
|---|---|---|
| Holds | Call frames: return addresses, local references, small primitives | Objects, arrays, functions, closures' contexts, strings, big numbers |
| Size | Small, fixed (about 1 MB in V8) | Large, grows as needed (hundreds of MB to GBs) |
| Allocation | Very fast (move a pointer) | Slower; managed by the GC |
| Freed | Automatically when the function returns | By the garbage collector |
| Order | LIFO | No particular order |

```js
function createUser(name) {
  const age = 30;               // primitive: may live in the frame/registers
  const user = { name, age };   // object lives on the heap; `user` is a reference
  return user;
}
const u = createUser("Ana");
```

```text
STACK                                HEAP
+-----------------------------+
| createUser frame (popped)   |
|   age : 30                  |
|   user : ref ---------------+---+
+-----------------------------+   |
| global                      |   v
|   u : ref ------------------+-> { name: "Ana", age: 30 }
+-----------------------------+
```

When `createUser` returns, its frame is popped. The object survives because `u` still references
it.

:::concept Values in V8
V8 represents small integers ("Smis", 31/32-bit) directly inside a pointer-sized slot with a tag
bit, so they need no heap allocation. Other numbers (floats, large ints) become **HeapNumber**
objects, though optimised code often keeps them unboxed in registers. Strings, objects, arrays
and closures always live on the heap. "Primitives on the stack, objects on the heap" is a
useful mental model, not an exact rule.
:::

## Reachability

:::eli10 Balloons on strings
Imagine every object is a balloon. Some balloons are tied directly to your hand (the **roots**).
Other balloons are tied to those balloons, and so on. If you cut a string, every balloon that's
no longer connected to your hand, directly or through others, floats away. Those are the ones
the garbage collector clears.
:::

An object is **reachable** if it can be accessed from a **root** by following references.

**Roots** include:

- Global variables (`globalThis` and its properties, top-level `let`/`const`)
- Local variables and parameters of functions currently on the call stack
- Closure contexts of reachable functions
- Pending callbacks: timers, promise reactions, event listeners on live DOM nodes
- The DOM tree (the `document` and everything attached to it)
- Engine internals (built-ins, compiled code, handles held by the embedder)

```js
let user = { name: "Ana", address: { city: "Lisbon" } };
let admin = user; // two references to the same object

user = null;       // still reachable through admin
admin = null;      // now unreachable → eligible for GC (object and its address)
```

### Cycles are not a problem

Old reference-counting collectors (early Internet Explorer for DOM/COM objects) leaked cycles.
Modern JS engines use **tracing** GC based on reachability, so cycles are collected fine.

```js
function makeCycle() {
  const a = {};
  const b = { a };
  a.b = b; // a <-> b
  return "done";
}
makeCycle(); // after return, neither a nor b is reachable from a root → both collected
```

## Mark-and-sweep

The classic tracing algorithm:

1. **Mark**: start from all roots; visit every object they reference, then every object those
   reference, and so on, marking each as "alive".
2. **Sweep**: walk the heap; every object **not** marked is garbage and its memory is reclaimed.
3. (**Compact**, optional): move live objects together to reduce fragmentation.

```mermaid
flowchart LR
  R["Roots: globals, stack"] --> A["obj A marked"]
  A --> B["obj B marked"]
  B --> C["obj C marked"]
  D["obj D unmarked"] --> E["obj E unmarked"]
  E --> D
  X["Sweep phase"] -->|"frees"| D
  X -->|"frees"| E
```

D and E reference each other, but nothing reachable references them, so both are freed.

:::concept Tri-color marking
Engines implement marking with three colours: **white** (not yet seen), **grey** (seen, children
not yet scanned), **black** (seen and fully scanned). Marking processes grey objects until none
remain; anything still white is garbage. This structure is what makes **incremental** and
**concurrent** marking possible: the GC can pause and resume, using **write barriers** to catch
cases where your code links a black object to a white one mid-mark.
:::

## Generational GC in V8

:::eli10 Most toys are played with once
Think about a kids' party. Most balloons, napkins and paper cups are used once and thrown away
within minutes. A few things (the cake stand, the chairs) stay all day. It's smart to tidy the
"just used" pile often and quickly, and check the long-lasting stuff only occasionally.
:::

V8 relies on the **generational hypothesis**: **most objects die young**. The heap is split:

```text
+---------------------------------------------------------------+
|                        V8 HEAP                                 |
|                                                               |
|  YOUNG GENERATION (small: a few MB to tens of MB)             |
|  +----------------------+  +----------------------+           |
|  |   from-space         |  |   to-space           |  semi-spaces
|  |   (new allocations)  |  |   (survivors copied) |           |
|  +----------------------+  +----------------------+           |
|                                                               |
|  OLD GENERATION (large)                                       |
|  +--------------------------------------------------------+   |
|  | objects that survived 2 young GCs; code; large objects |   |
|  +--------------------------------------------------------+   |
+---------------------------------------------------------------+
```

### Young generation: the Scavenger (minor GC)

- New objects are allocated by bumping a pointer in the young generation's active semi-space:
  extremely fast.
- When it fills up, a **scavenge** runs: live objects are **copied** to the other semi-space;
  everything left behind is garbage, freed all at once. Cost is proportional to **live** objects,
  not dead ones, so it's cheap when most objects die young.
- Objects that survive **two** scavenges are **promoted** to the old generation.
- V8 runs the scavenger in **parallel** across helper threads.

### Old generation: Mark-Compact (major GC)

- Uses mark-sweep-compact over the whole old space.
- V8's **Orinoco** project made it mostly **concurrent** (marking on background threads while
  JS runs) and **incremental** (small steps interleaved with JS), so the main-thread pauses are
  usually only a few milliseconds.
- Triggered by heap growth heuristics; also scheduled during **idle time** (for example between
  frames in Chrome).

:::tip What this means for your code
- Short-lived temporary objects (in `map`/`filter` chains, small object literals) are cheap.
- Long-lived objects that keep growing (caches, global arrays, event logs) are what hurt:
  they're promoted to old space and make major GCs slower.
- Allocating huge numbers of objects in hot animation loops can still cause GC pauses: jank.
  Reuse objects or typed arrays in per-frame code.
:::

## Common memory leaks

A **leak** is memory that's no longer needed but still reachable, so the GC can't free it.
In single-page apps, leaks accumulate as the user navigates without reloading.

### 1. Accidental globals

```js
function track() {
  // missing let/const → becomes globalThis.leaked (sloppy mode)
  leaked = new Array(1_000_000);
}
track();
```

Fix: use **strict mode** / ES modules (this throws `ReferenceError`) and always declare
variables. Also watch for `this.x = ...` in functions called without a receiver in sloppy mode.

### 2. Forgotten timers and intervals

```js
function startPolling(user) {
  const bigData = new Array(100_000).fill(user);
  setInterval(() => {
    console.log(bigData.length); // interval keeps closure, closure keeps bigData
  }, 1000);
}
startPolling({ name: "Ana" }); // runs forever, never collected
```

Fix: keep the ID and clear it.

```js
function startPollingSafe(user) {
  const bigData = new Array(100_000).fill(user);
  const id = setInterval(() => console.log(bigData.length), 1000);
  return () => clearInterval(id); // caller must call this when done
}
const stop = startPollingSafe({ name: "Ana" });
stop();
```

### 3. Closures holding more than you think

```js
function setup() {
  const hugeString = "x".repeat(10_000_000);
  const unused = () => hugeString;            // shares the context...
  return () => "I only return a short string"; // ...with this long-lived closure
}
const keepForever = setup(); // hugeString is retained (V8 shares one Context per scope)
```

Fix: don't create long-lived closures in scopes holding big temporary data; null out large
locals when done (`hugeString = null` with `let`), or move the big work into a separate function.

### 4. Detached DOM nodes

A **detached** node has been removed from the document but is still referenced from JS, so it
(and often its whole subtree) can't be freed.

```js
const cache = [];
function showPopup() {
  const popup = document.createElement("div");
  popup.innerHTML = "<p>Hello</p>".repeat(1000);
  document.body.append(popup);
  cache.push(popup);   // reference kept in JS
  popup.remove();      // removed from DOM → detached, still in memory
}
```

Fix: drop the JS references when removing nodes, or store metadata in a `WeakMap` keyed by the
element so it disappears with the node.

### 5. Event listeners not removed

```js
class Tooltip {
  constructor(target) {
    this.target = target;
    this.data = new Array(100_000).fill("tooltip data");
    window.addEventListener("resize", () => this.position());
    // window lives forever → listener lives forever → `this` (and data) lives forever
  }
  position() {}
}
```

Fix: remove listeners on teardown. `AbortController` makes this easy: one `abort()` removes
every listener registered with its signal.

```js
class SafeTooltip {
  #controller = new AbortController();
  constructor(target) {
    this.target = target;
    const { signal } = this.#controller;
    window.addEventListener("resize", () => this.position(), { signal });
    target.addEventListener("mouseenter", () => this.show(), { signal });
  }
  position() {}
  show() {}
  destroy() {
    this.#controller.abort(); // removes both listeners
  }
}
```

### 6. Unbounded caches

```js
const responseCache = new Map(); // grows forever
async function getUser(id) {
  if (!responseCache.has(id)) {
    responseCache.set(id, await fetch(`/api/users/${id}`).then((r) => r.json()));
  }
  return responseCache.get(id);
}
```

Fix: bound the cache (LRU with a max size, Chapter 10), add TTL expiry, or use `WeakMap` when
keys are objects whose lifetime should control the cache.

### 7. Leaks in React

```jsx
import { useEffect, useState } from "react";

function LiveClock() {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    const onResize = () => console.log(window.innerWidth);
    window.addEventListener("resize", onResize);

    return () => {
      clearInterval(id);                              // cleanup on unmount
      window.removeEventListener("resize", onResize); // same function reference
    };
  }, []);

  return <time>{now.toLocaleTimeString()}</time>;
}
```

Other React leak sources: subscriptions (WebSocket, stores) without unsubscribe, module-level
caches keyed by component data, and storing DOM nodes in refs held by long-lived parents. For
fetches, abort with `AbortController` in the cleanup.

| Leak | Symptom | Fix |
|------|---------|-----|
| Accidental global | `window` has unexpected props | Strict mode, modules, lint |
| Timers | Memory grows steadily while idle | `clearInterval` / `clearTimeout` |
| Closures | Large `system / Context` retainers | Narrow scope, null out big data |
| Detached DOM | "Detached" nodes in snapshot | Drop references, `WeakMap` |
| Listeners | Listener count grows on navigation | `removeEventListener`, `AbortController` |
| Caches | Map size keeps growing | LRU limit, TTL, `WeakMap` |

## Finding leaks with Chrome DevTools

:::eli10 Taking photos of the toy room
To find which toys never get put away, take a photo of the room, play for a while, tidy up, and
take another photo. Compare the photos: anything new that's still there after tidying is a
suspect. DevTools lets you take these "photos" of memory.
:::

### Step 0: Watch the trend

- **Performance monitor** (More tools → Performance monitor): live JS heap size, DOM node count
  and listener count. A sawtooth pattern that returns to the same baseline is healthy. A
  baseline that keeps rising after GCs suggests a leak.
- **Performance panel** with "Memory" checked: record a session and look at the JS heap line.

### Step 1: Heap snapshots and the comparison view (the 3-snapshot technique)

1. Open **DevTools → Memory**, choose **Heap snapshot**.
2. Load the page and do the action once to warm up caches. Click the **trash can** icon to force
   GC, then take **Snapshot 1**.
3. Perform the suspect action several times (open and close a modal 10 times, navigate between
   routes and back). Force GC. Take **Snapshot 2**.
4. Select Snapshot 2 and switch the view from "Summary" to **Comparison** against Snapshot 1.
5. Sort by **# Delta** or **Size Delta**. Look for constructors whose count grew by a multiple
   of your repetitions (10 modals → +10 `Modal` objects).
6. Click an object and read the **Retainers** panel bottom-up: it shows the chain of references
   keeping it alive (for example `Window → listeners → (closure) → context → Modal`).

### Step 2: Search for detached DOM

In the snapshot's class filter type **Detached**. Entries like `Detached HTMLDivElement` are
nodes removed from the page but still referenced. The retainers path shows which JS variable,
array or closure holds them. Recent Chrome versions also include a dedicated **Detached
elements** view in the Memory panel.

### Step 3: Allocation instrumentation on timeline

1. In the Memory panel choose **Allocations on timeline** and start recording.
2. Perform the action a few times, then stop.
3. Blue bars are allocations still alive at the end; grey bars were collected. Persistent blue
   bars after each action point to leaks. Select a bar to see what was allocated then.

**Allocation sampling** is a lower-overhead option that shows which functions allocate the most
memory: good for finding GC pressure rather than leaks.

:::tip Useful terms in a heap snapshot
- **Shallow size**: memory held by the object itself.
- **Retained size**: memory that would be freed if this object were freed (it plus everything
  only it keeps alive). Sort by retained size to find the big culprits.
- **Distance**: number of references from a GC root. Leaked objects often have unexpected
  short paths from `Window`.
- `(closure)`, `system / Context`: closures and the captured scope objects; check their
  retainers for leaked handlers.
:::

### Measuring in code

```js
// Chrome only, non-standard: approximate heap usage
if (performance.memory) {
  const { usedJSHeapSize, totalJSHeapSize } = performance.memory;
  const mb = (bytes) => (bytes / 1e6).toFixed(1);
  console.log(`${mb(usedJSHeapSize)} MB used of ${mb(totalJSHeapSize)} MB`);
}

// Node.js
// console.log(process.memoryUsage());
// → { rss, heapTotal, heapUsed, external, arrayBuffers }
```

`performance.measureUserAgentSpecificMemory()` is the modern standard API, available only on
cross-origin-isolated pages.

## WeakMap for caches (recap)

```js
const metadata = new WeakMap();

function annotate(node, info) {
  metadata.set(node, info);  // no leak: entry dies with the node
}

function getInfo(node) {
  return metadata.get(node);
}
```

Use `WeakMap` when the **key's lifetime** should decide the cache entry's lifetime. Use a
bounded `Map` (LRU/TTL) when keys are primitives such as IDs or URLs.

## Practice

:::question Q1. How does JavaScript decide which memory to free?
**Answer:** By **reachability**. The GC starts from roots (globals, the current call stack,
active closures, pending callbacks, the DOM) and marks everything reachable; anything not marked
is garbage and is freed. You can't free memory manually; you can only drop references.
:::

:::question Q2. Do circular references cause leaks in modern JavaScript?
**Answer:** No. Tracing collectors like mark-and-sweep only care whether objects are reachable
from roots. A cycle that isn't reachable is collected. Cycles only leaked in old
reference-counting collectors.
:::

:::question Q3. Explain V8's generational garbage collection.
**Answer:** Most objects die young, so V8 splits the heap. New objects go to a small young
generation collected frequently by a fast copying **scavenger** (cost proportional to survivors).
Objects surviving two scavenges are promoted to the old generation, collected less often by a
**mark-compact** collector that runs mostly concurrently and incrementally to keep pauses short.
:::

:::question Q4. What is a detached DOM node and why does it leak?
**Answer:** A node removed from the document tree but still referenced from JavaScript (an
array, a variable, a closure, a Map). Since it's reachable, the GC can't free it or its subtree.
Fix by dropping references or using a `WeakMap` for node metadata.
:::

:::question Q5. Describe the 3-snapshot technique.
**Answer:** Warm up, force GC and take snapshot 1; repeat the suspect action N times, force GC
and take snapshot 2; compare snapshots and look for objects whose count grew by multiples of N;
then inspect their retainer chains to find what keeps them alive.
:::

:::question Q6. What's the difference between shallow size and retained size?
**Answer:** Shallow size is the memory of the object itself. Retained size is the total memory
that would be freed if the object were collected, including everything reachable only through
it. Retained size identifies the objects responsible for big leaks.
:::

:::question Q7. Why should `useEffect` return a cleanup function for intervals and listeners?
**Answer:** Without cleanup, the interval or listener (and the closure with component state it
captured) stays registered after unmount, keeping memory alive and running stale code. The
cleanup function runs before the effect re-runs and on unmount, releasing those references.
:::

:::exercise Make a leak-free event hub
Write `createHub()` with `subscribe(event, fn)` returning an unsubscribe function, plus
`subscribeWithSignal(event, fn, signal)` that auto-unsubscribes when an `AbortSignal` aborts.

**Solution**

```js
function createHub() {
  const handlers = new Map(); // event -> Set<fn>

  function subscribe(event, fn) {
    if (!handlers.has(event)) handlers.set(event, new Set());
    const set = handlers.get(event);
    set.add(fn);
    return () => {
      set.delete(fn);
      if (set.size === 0) handlers.delete(event); // don't keep empty sets around
    };
  }

  function subscribeWithSignal(event, fn, signal) {
    if (signal.aborted) return () => {};
    const unsubscribe = subscribe(event, fn);
    signal.addEventListener("abort", unsubscribe, { once: true });
    return unsubscribe;
  }

  function emit(event, payload) {
    for (const fn of [...(handlers.get(event) ?? [])]) fn(payload);
  }

  return { subscribe, subscribeWithSignal, emit, size: () => handlers.size };
}

const hub = createHub();
const controller = new AbortController();
hub.subscribeWithSignal("tick", (n) => console.log("tick", n), controller.signal);
hub.emit("tick", 1);        // → "tick 1"
controller.abort();
hub.emit("tick", 2);        // (nothing)
console.log(hub.size());    // → 0
```

Why it works: every subscription has a matching removal path, and empty sets are deleted so the
Map doesn't grow with dead event names.
:::

:::exercise TTL cache that can't grow forever
Write `createTTLCache({ ttlMs, maxSize })` with `get`/`set`, where entries expire after `ttlMs`
and the oldest entry is evicted when `maxSize` is exceeded.

**Solution**

```js
function createTTLCache({ ttlMs, maxSize }) {
  const store = new Map(); // key -> { value, expires }

  function get(key) {
    const entry = store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expires) {
      store.delete(key);
      return undefined;
    }
    return entry.value;
  }

  function set(key, value) {
    store.delete(key); // refresh insertion order
    store.set(key, { value, expires: Date.now() + ttlMs });
    if (store.size > maxSize) store.delete(store.keys().next().value);
  }

  return { get, set, get size() { return store.size; } };
}

const cache = createTTLCache({ ttlMs: 50, maxSize: 2 });
cache.set("a", 1); cache.set("b", 2); cache.set("c", 3);
console.log(cache.get("a"), cache.get("c"), cache.size); // → undefined 3 2
setTimeout(() => console.log(cache.get("c")), 60);       // → undefined (expired)
```

Why it works: `maxSize` bounds memory regardless of traffic; TTL ensures stale entries are
dropped on access. (A periodic sweep could also remove expired entries proactively.)
:::

:::exercise Find and fix the leaks
This component leaks in three ways. Identify and fix them.

```jsx
const cache = {};
function SearchBox({ query }) {
  const [results, setResults] = useState([]);
  useEffect(() => {
    window.addEventListener("keydown", (e) => e.key === "Escape" && setResults([]));
    setInterval(() => console.log("still here", query), 5000);
    fetch(`/api/search?q=${query}`)
      .then((r) => r.json())
      .then((data) => { cache[query] = data; setResults(data); });
  }, [query]);
  return <ul>{results.map((r) => <li key={r.id}>{r.title}</li>)}</ul>;
}
```

**Solution**

```jsx
import { useEffect, useState } from "react";

const MAX_CACHE = 50;
const cache = new Map(); // bounded below

function SearchBox({ query }) {
  const [results, setResults] = useState([]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    // 1. Listener removed via the signal on cleanup
    window.addEventListener(
      "keydown",
      (e) => e.key === "Escape" && setResults([]),
      { signal }
    );

    // 2. Interval cleared on cleanup
    const id = setInterval(() => console.log("still here", query), 5000);

    // 3. Fetch aborted on cleanup; cache bounded
    fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal })
      .then((r) => r.json())
      .then((data) => {
        cache.set(query, data);
        if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
        setResults(data);
      })
      .catch((err) => {
        if (err.name !== "AbortError") throw err;
      });

    return () => {
      controller.abort();
      clearInterval(id);
    };
  }, [query]);

  return <ul>{results.map((r) => <li key={r.id}>{r.title}</li>)}</ul>;
}
```

Why it works: every effect run now has a cleanup that removes the listener, clears the interval
and aborts the in-flight request; the module-level cache can no longer grow without limit.
:::

:::remember
- JS allocates automatically; the GC frees what is **unreachable** from roots.
- Objects live on the heap; frames on the stack are popped on return.
- Mark-and-sweep handles cycles; leaks come from references you forgot about.
- V8 is generational: a fast scavenger for young objects, concurrent/incremental mark-compact
  for old ones.
- Classic leaks: accidental globals, timers, closures, detached DOM, listeners, unbounded
  caches.
- Find leaks with the Memory panel: compare heap snapshots, follow retainers, search
  "Detached", use allocation timelines.
- Prevent leaks with cleanup functions, `AbortController`, bounded caches and `WeakMap`.
:::
