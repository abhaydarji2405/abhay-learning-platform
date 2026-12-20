# Concurrent React & Fiber Internals

:::goals
- Understand the problem the old stack reconciler had and why Fiber was built
- Read a Fiber node: `type`, `key`, `child`, `sibling`, `return`, `alternate`, `flags`, `lanes`
- Follow the work loop: `beginWork`, `completeWork`, and the commit phase
- Explain why rendering can be interrupted but committing cannot
- Describe double buffering (current vs workInProgress trees)
- Explain lanes, priorities, the Scheduler, time slicing and automatic batching
- See how transitions, Suspense and hydration work under the hood
:::

:::note About internal names
Function names like `beginWork` or `workLoopConcurrent` come from React's source code.
They are **implementation details**: they can change between versions and you never call
them yourself. Learning them gives you an accurate mental model and lets you read stack
traces and profiler output with confidence.
:::

## The problem: the old stack reconciler

:::eli10 A chef who can't stop chopping
Imagine a chef who must chop all 1,000 vegetables before answering anything. A customer
asks "Where is the bathroom?" and waits 2 minutes. The old React was that chef: once it
started rendering, it couldn't stop until the whole tree was done.
:::

React 15 and earlier used a **stack reconciler**. It rendered the tree with ordinary
recursive function calls:

```js
// Very simplified idea of the old approach
function reconcile(element) {
  const children = renderComponent(element);
  children.forEach(child => reconcile(child)); // recursion: can't pause
}
```

The work lived on the JavaScript **call stack**. JavaScript can't pause a call stack in
the middle and come back later. A big update (say 80ms of rendering) blocked the main
thread: typing, clicks and animations froze. At 60 frames per second, each frame has
about 16ms, so 80ms means 5 dropped frames.

## Fiber: work you can pause

:::eli10 A to-do list instead of memory
The new chef writes every task on a sticky note: "chop carrot 1, chop carrot 2...". Now
they can stop after any note, answer the customer, and continue exactly where they left
off. Each sticky note is a "fiber".
:::

React 16 (2017) rewrote the reconciler as **Fiber**. A fiber is a plain JavaScript
object that represents **one unit of work** — usually one component instance or one DOM
element. Instead of recursion on the call stack, React walks a **linked tree of fiber
objects** with a loop. Because the progress is stored in objects on the heap (not on the
stack), React can stop after any fiber, give the browser a chance to do other work, and
resume later.

### The Fiber node

```js
// A simplified Fiber node (real fibers have more fields)
const fiber = {
  tag: 0,                 // kind: FunctionComponent, ClassComponent, HostComponent...
  key: null,              // the key prop, for list reconciliation
  elementType: TodoItem,  // what was written in JSX
  type: TodoItem,         // resolved function/class, or "div" for DOM elements
  stateNode: null,        // the DOM node (host fibers) or class instance

  return: parentFiber,    // parent ("return to" when this one is done)
  child: firstChildFiber, // first child
  sibling: nextFiber,     // next sibling
  index: 0,

  pendingProps: {},       // props for this render
  memoizedProps: {},      // props used in the last committed render
  memoizedState: null,    // for function components: the linked list of hooks
  updateQueue: null,      // pending state updates / effects
  dependencies: null,     // contexts this fiber reads

  flags: 0,               // side effects to apply: Placement, Update, Deletion...
  subtreeFlags: 0,        // flags of all descendants (bubbled up)
  lanes: 0,               // priority of pending work on this fiber
  childLanes: 0,          // pending work somewhere in the subtree

  alternate: null,        // the "other version" of this fiber (see double buffering)
};
```

| Field | ELI10 meaning |
|---|---|
| `type` | "What am I?" — a function, a class, or a tag name like `"div"` |
| `key` | "Which one am I?" — a name tag among siblings |
| `child` / `sibling` / `return` | "My first kid / my next brother / my parent" |
| `stateNode` | "My real thing" — the DOM element or class instance |
| `memoizedState` | "My memory" — hooks are stored here as a linked list |
| `flags` | "What needs fixing in the DOM for me" |
| `lanes` | "How urgent my pending work is" |
| `alternate` | "My twin in the other tree" |

### The tree as linked lists

A fiber has only one `child` pointer. Further children are reached through `sibling`
links, and every fiber points back to its parent with `return`.

```jsx
<App>
  <Header />
  <List>
    <Item />
    <Item />
  </List>
</App>
```

```mermaid
flowchart TD
  App["App"] -->|"child"| Header["Header"]
  Header -->|"sibling"| List["List"]
  List -->|"child"| Item1["Item 1"]
  Item1 -->|"sibling"| Item2["Item 2"]
  Item2 -.->|"return"| List
  List -.->|"return"| App
```

:::concept Why hooks must be called in the same order
For a function component, `fiber.memoizedState` points to the first hook object, and each
hook object has a `next` pointer to the following one. On re-render React walks this list
in order: first `useState` call gets hook #1, second gets hook #2. If you call a hook
inside an `if`, the order shifts and hook #2 receives hook #3's state. That is the real
reason behind the Rules of Hooks.
:::

## The work loop: render phase

:::eli10 Visiting every room in a house
React visits each room (fiber) going down into the first door, then the next door on the
same floor, then back up. On the way **down** it asks "what should this room look like
now?" (`beginWork`). On the way **back up** it prepares the furniture (`completeWork`).
:::

The render phase walks the tree depth-first:

```js
// Simplified from React's source
function workLoopConcurrent() {
  while (workInProgress !== null && !shouldYield()) {
    performUnitOfWork(workInProgress);
  }
}

function performUnitOfWork(unit) {
  const next = beginWork(unit.alternate, unit, renderLanes);
  unit.memoizedProps = unit.pendingProps;
  if (next === null) {
    completeUnitOfWork(unit); // no child: complete this one, move to sibling/parent
  } else {
    workInProgress = next;    // go down to the child
  }
}
```

- **`beginWork`**: calls your component (function components run here; that's
  "rendering"), or `render()` for classes, then **reconciles** the returned elements
  against the old children, creating or reusing child fibers. It may **bail out** and
  skip a whole subtree if props, state and context are unchanged and `childLanes` shows
  no pending work below.
- **`completeWork`**: on the way up, for host fibers (like `div`) it creates the DOM
  node on mount (not yet attached to the page) or computes which attributes changed on
  update. It also bubbles `flags` into the parent's `subtreeFlags`, so the commit phase
  can skip clean subtrees quickly.

```text
Visit order for the tree above:
begin App -> begin Header -> complete Header
          -> begin List -> begin Item1 -> complete Item1
                        -> begin Item2 -> complete Item2
          -> complete List -> complete App
```

The synchronous version `workLoopSync` is the same loop **without** the `shouldYield()`
check. React uses it for urgent updates (for example, a click), and the concurrent
version for transitions and other non-urgent work.

## Render phase vs commit phase

:::eli10 Rehearsal vs the live show
Rehearsal (render) can be stopped, restarted or thrown away — the audience never sees
it. The live show (commit) must run from start to finish without pausing, or the
audience would see a half-built stage.
:::

| | Render phase | Commit phase |
|---|---|---|
| What happens | Call components, diff, prepare DOM changes | Apply DOM changes, run layout effects |
| Can be interrupted | Yes (concurrent rendering) | No, always synchronous |
| Can run more than once | Yes — must be pure | No |
| Visible to user | No | Yes |

The **commit** applies everything in one go, in sub-phases:

```mermaid
flowchart LR
  A["Before mutation - read DOM snapshots"] --> B["Mutation - insert, update, delete DOM"]
  B --> C["Swap current tree"]
  C --> D["Layout - useLayoutEffect, refs attached"]
  D --> E["Browser paints"]
  E --> F["Passive - useEffect runs later"]
```

1. **Before mutation**: `getSnapshotBeforeUpdate` (classes) can read the DOM.
2. **Mutation**: DOM nodes are inserted, updated, removed; old refs detached; layout
   effect cleanups run.
3. **Swap**: `root.current` now points to the new tree.
4. **Layout**: `useLayoutEffect` callbacks, `componentDidMount/Update`, refs attached. Runs
   before the browser paints, so measurements here never flicker.
5. **Passive**: `useEffect` callbacks are scheduled to run after paint (or are flushed
   early if another update arrives).

:::warning Why render must be pure
Because the render phase can be paused, thrown away and restarted (and runs twice in
Strict Mode during development), any side effect inside a component body — a network
request, a mutation of a global, a `localStorage.setItem` — may run several times or for
UI that never appears. Side effects belong in event handlers or effects.
:::

## Double buffering: current vs workInProgress

:::eli10 Drawing on a second sheet of paper
A cartoonist doesn't erase the picture you're looking at. They draw the next picture on a
second sheet, then swap sheets in one quick move. You never see a half-drawn picture.
:::

React keeps up to **two fibers per component**:

- The **current** tree: what is on screen now.
- The **workInProgress** tree: the next version, being built during render.

The two versions point at each other through `alternate`. When a render finishes and
commits, React just flips one pointer: `root.current = finishedWork`. The old current
tree becomes the scratch space for the next update, so fiber objects are **reused**
instead of reallocated each time.

```text
            root.current
                 │
                 ▼
  current tree:   App ◄──alternate──► App   :workInProgress tree
                   │                   │
                 List ◄─alternate─►  List
```

If an update is interrupted, React can throw away the workInProgress tree; the current
tree (and the screen) is untouched.

## Lanes and priorities

:::eli10 Lanes on a highway
A highway has an emergency lane, a fast lane and slow lanes. An ambulance (your click)
gets the emergency lane. A delivery truck (a big filtered list) drives in a slow lane
and pulls over when the ambulance comes.
:::

Every update gets a **lane**: a bit in a 31-bit number. Bitmasks make it cheap to merge
and compare priorities (`lanes & SyncLane`).

| Lane (simplified) | Typical source |
|---|---|
| `SyncLane` | Discrete events: click, keydown, input |
| `InputContinuousLane` | Continuous events: pointermove, scroll, drag |
| `DefaultLane` | Updates outside events (e.g. a `setTimeout`, fetch callback) |
| `TransitionLanes` | `startTransition`, `useTransition`, `useDeferredValue` |
| `RetryLanes` | Retrying Suspense boundaries after data resolves |
| `IdleLane` | Very low priority work |
| `OffscreenLane` | Hidden content, such as `<Activity mode="hidden">` |

React picks the highest-priority lanes with pending work, renders only the updates in
those lanes, and leaves lower-priority updates in the queue for later.

```jsx
function SearchPage() {
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [isPending, startTransition] = useTransition();

  function onChange(e) {
    setText(e.target.value);                         // SyncLane: input stays snappy
    startTransition(() => setQuery(e.target.value)); // TransitionLane: can wait
  }

  return (
    <>
      <input value={text} onChange={onChange} />
      <div style={{ opacity: isPending ? 0.6 : 1 }}>
        <SlowResults query={query} />
      </div>
    </>
  );
}
```

:::concept Interruption and restart
Say a transition is half-way rendering `SlowResults` for "rea" when you type "c". The new
keystroke is a `SyncLane` update. At the next `shouldYield()` check, React stops the
transition, renders and commits the urgent update (the input shows "reac"), then
**restarts** the transition from the root with the latest `query` ("reac"). The
half-finished work for "rea" is discarded. Old, outdated transitions never reach the
screen. Transitions that wait too long are eventually treated as expired so they can't
starve forever.
:::

## The Scheduler and time slicing

:::eli10 A kitchen timer
The chef sets a 5-second timer. When it rings, they check: "Is anyone waiting at the
counter?" If yes, they help them, then go back to chopping. That timer is time slicing.
:::

React's separate `scheduler` package runs the concurrent work loop in small **time
slices**:

- `shouldYield()` returns true when the current slice has used about **5ms** (the
  default frame interval in the source; an implementation detail).
- When React yields, it schedules the continuation as a new **macrotask** using a
  `MessageChannel` (`port.postMessage`) in browsers. It uses `MessageChannel` rather
  than `setTimeout(fn, 0)` because nested timeouts are clamped to at least 4ms, and
  rather than microtasks because microtasks run before the browser can paint or handle
  input.
- Between slices, the browser handles input events, runs other tasks and paints frames.

```text
main thread:
[React 5ms][input event][React 5ms][paint][React 5ms][React 5ms][commit][paint]
```

The Scheduler keeps a **min-heap** of tasks ordered by expiration time with its own
priorities (Immediate, UserBlocking, Normal, Low, Idle). React maps lanes to these
priorities.

## Automatic batching

:::eli10 One trip to the shop
If you need milk, bread and eggs, you go to the shop once with a list, not three
separate trips. React collects several state updates and re-renders once.
:::

Since React 18 (with `createRoot`), all updates in the same task are **batched** — not
just those in React event handlers, but also those in promises, timeouts and native
event listeners.

```jsx
function handleClick() {
  fetch("/api/data").then(() => {
    setLoading(false);
    setData("ok");
    setCount(c => c + 1);
    // React 17: 3 renders here (outside a React event handler)
    // React 18+: 1 render
  });
}
```

:::concept How batching works with lanes
`setState` doesn't render right away. It adds an update object to the hook's queue,
marks the fiber and its ancestors with the update's lane, and asks the root to schedule
a render (`ensureRootIsScheduled`). Further `setState` calls in the same task find the
render already scheduled and simply add to the queue. For `SyncLane`, React flushes in a
**microtask** at the end of the current task; others go through the Scheduler. Use
`flushSync` (Chapter 5) to opt out for one update.
:::

## Suspense under the hood

:::eli10 "I'm not ready — call me back"
When a component isn't ready, it raises its hand and says "I'm waiting for this
package." React says "OK, I'll show a placeholder and call you back when the package
arrives."
:::

When a component needs something that isn't ready (a `lazy` component's code, a promise
passed to `use()`, a Suspense-enabled data library), it **throws** during render. The
classic mechanism threw the promise itself; React 19's `use()` throws a special internal
exception and tracks the promise. Either way:

1. React's work loop catches the throw (`handleThrow`).
2. It walks up `return` pointers to the nearest `<Suspense>` boundary.
3. It marks that boundary to render its **fallback** instead, and throws away the
   unfinished work inside it.
4. It attaches a **ping** listener to the promise (`.then(retry)`).
5. When the promise resolves, React schedules a retry (in a retry lane) and renders the
   boundary's real content again. This time the data or code is ready, so rendering
   succeeds.

```js
// The idea, as a toy cache (do not use in production)
const cache = new Map();
function readUser(id) {
  const entry = cache.get(id);
  if (entry?.status === "done") return entry.value;
  if (entry?.status === "error") throw entry.error;
  if (!entry) {
    const promise = fetch(`/api/users/${id}`).then(r => r.json()).then(
      value => cache.set(id, { status: "done", value }),
      error => cache.set(id, { status: "error", error })
    );
    cache.set(id, { status: "pending", promise });
  }
  throw cache.get(id).promise; // "I'm not ready" -> Suspense catches it
}
```

During a **transition**, if an already-visible boundary would switch to its fallback,
React instead keeps the old UI and waits (that is why navigation feels smooth).

:::tip You don't throw promises yourself
Throwing promises is an internal protocol. In application code use `lazy`, `use()` with
a cached promise, or a library with Suspense support (TanStack Query's
`useSuspenseQuery`, framework loaders, RSC).
:::

## Hydration under the hood

:::eli10 Bringing a puppet to life
Server rendering sends a puppet that looks perfect but can't move (plain HTML).
Hydration is attaching the strings: React walks over the existing HTML, connects its
fibers to the real DOM nodes and adds event listeners, so the puppet can move.
:::

`hydrateRoot(container, <App />)` renders the app on the client, but instead of
creating DOM nodes in `completeWork`, React tries to **claim** the existing server
nodes, checking they match what it expected (same tag, same text). Chapter 10 covers the
practical side; the internals:

- **Mismatch**: if a node doesn't match, React can't trust that part of the HTML. It
  throws away the server HTML up to the nearest `<Suspense>` boundary (or the root) and
  **client-renders** it, reporting a recoverable error (`onRecoverableError`).
- **Selective hydration**: each `<Suspense>` boundary hydrates independently. With
  streaming SSR, boundaries can hydrate as soon as their HTML and code arrive.
- **Event replay**: if the user clicks inside a not-yet-hydrated boundary, React records
  the event, raises that boundary's hydration priority, hydrates it first, then replays
  the event.

```mermaid
flowchart LR
  A["Hydrating Header and Sidebar"] --> B["User clicks Like inside Comments"]
  B --> C["React records the click"]
  C --> D["Comments boundary hydrated first"]
  D --> E["Click replayed"]
  E --> F["Rest of the page hydrates"]
```

## Tearing and external stores

Concurrent rendering opens one new risk. If a component reads an **external mutable
store** (a global variable, a non-React store) and React yields mid-render, the store
might change between slices. One part of the UI would show the old value and another the
new one: a **tear**.

`useSyncExternalStore` (Volume 2) prevents this: React checks the snapshot again before
committing and, if it changed, re-renders synchronously so the whole UI is consistent.
That's why state libraries (Redux, Zustand) use it.

## Practice

:::question Q1. Why couldn't React 15 pause rendering?
**Answer:** Its stack reconciler used recursive function calls; the progress lived on the
JavaScript call stack, which can't be paused and resumed. Fiber stores progress in a
linked tree of heap objects processed by a loop, so React can stop after any unit of work
and continue later.
:::

:::question Q2. What are `child`, `sibling` and `return` on a fiber?
**Answer:** `child` points to the first child fiber, `sibling` to the next fiber with the
same parent, and `return` to the parent (where to go back to after finishing). Together
they form a linked tree that can be walked iteratively without recursion.
:::

:::question Q3. Which phase can be interrupted, and why can't the other?
**Answer:** The render phase can be interrupted because it only builds the
workInProgress tree in memory; nothing is visible. The commit phase mutates the real DOM
and runs layout effects; pausing it would show a half-updated UI, so it always runs
synchronously to the end.
:::

:::question Q4. What is double buffering in React?
**Answer:** React keeps a current tree (on screen) and a workInProgress tree (being
built), linked through `alternate`. After a successful render, the commit swaps
`root.current` to the new tree. Interrupted work can be thrown away without touching
the screen, and fibers are recycled between the two trees.
:::

:::question Q5. Why does the Scheduler use `MessageChannel` and not `setTimeout(0)` or promises?
**Answer:** Nested `setTimeout(0)` calls are clamped to about 4ms each, wasting time.
Promises and `queueMicrotask` run before the browser regains control, so they would not
let the browser paint or handle input. A `MessageChannel` message is a macrotask with no
clamping, so the browser can handle events and paint between slices.
:::

:::question Q6. What happens to an in-progress transition render when the user types?
**Answer:** The keystroke creates a higher-priority (`SyncLane`) update. At the next yield
point React abandons the transition's workInProgress tree, renders and commits the urgent
update, then restarts the transition with the latest state. Stale intermediate results
are never committed.
:::

:::question Q7. How many renders does this cause in React 19 with `createRoot`?
```jsx
setTimeout(() => {
  setA(1);
  setB(2);
}, 0);
```
**Answer:** One. Since React 18, automatic batching groups updates from the same task,
including timeouts and promises. In React 17 (legacy `ReactDOM.render`), it was two.
:::

:::question Q8. How does a Suspense boundary know when to retry?
**Answer:** When a component suspends, React attaches a callback ("ping") to the promise
it is waiting on. When the promise settles, the callback schedules a retry render of the
boundary in a retry lane. If the data is now cached, the content renders and replaces
the fallback.
:::

:::exercise Walk a fiber-like tree without recursion
Given nodes with `child`, `sibling` and `return` pointers, write `walk(root, visit)`
that calls `visit(node, "begin")` going down and `visit(node, "complete")` going up, in
the same order as React's work loop, using a loop only.

**Solution**

```js
function walk(root, visit) {
  let node = root;
  while (node !== null) {
    visit(node, "begin");
    if (node.child) {
      node = node.child;
      continue;
    }
    // No child: complete this node, then move to a sibling or climb up
    while (node !== null) {
      visit(node, "complete");
      if (node === root) return;
      if (node.sibling) {
        node = node.sibling;
        break;
      }
      node = node.return;
    }
  }
}

// Build: App -> [Header, List -> [Item1, Item2]]
const app = { name: "App", child: null, sibling: null, return: null };
const header = { name: "Header", child: null, sibling: null, return: app };
const list = { name: "List", child: null, sibling: null, return: app };
const i1 = { name: "Item1", child: null, sibling: null, return: list };
const i2 = { name: "Item2", child: null, sibling: null, return: list };
app.child = header; header.sibling = list; list.child = i1; i1.sibling = i2;

walk(app, (n, phase) => console.log(phase, n.name));
```

```text
begin App
begin Header
complete Header
begin List
begin Item1
complete Item1
begin Item2
complete Item2
complete List
complete App
```

Why it works: it mirrors `performUnitOfWork` (go to `child` if present) and
`completeUnitOfWork` (complete, then go to `sibling`, else climb via `return`). Because
state lives in the `node` variable, you could stop the loop at any point and resume.
:::

:::exercise A tiny time-sliced work loop
Write `runSliced(tasks)` that processes an array of small synchronous functions, yielding
to the browser every 5ms using `MessageChannel`, and returns a promise that resolves when
all tasks are done.

**Solution**

```js
function runSliced(tasks, sliceMs = 5) {
  return new Promise(resolve => {
    const channel = new MessageChannel();
    let i = 0;

    channel.port1.onmessage = () => {
      const start = performance.now();
      while (i < tasks.length && performance.now() - start < sliceMs) {
        tasks[i++]();
      }
      if (i < tasks.length) channel.port2.postMessage(null); // yield, continue later
      else resolve();
    };

    channel.port2.postMessage(null);
  });
}

const tasks = Array.from({ length: 50_000 }, (_, n) => () => Math.sqrt(n));
runSliced(tasks).then(() => console.log("done without freezing the page"));
```

Why it works: each message handler runs as a separate macrotask, works for at most ~5ms,
then posts another message. Between messages the browser can process input and paint —
the same idea as React's Scheduler.
:::

:::exercise Show a transition being interrupted
Build a demo where typing updates the input immediately while a slow list (simulate
2ms per item for 200 items) renders in a transition, and the list area fades while
pending. Explain what you see when typing fast.

**Solution**

```jsx
import { memo, useState, useTransition } from "react";

const SlowItem = ({ text }) => {
  const start = performance.now();
  while (performance.now() - start < 2) {} // simulate slow render
  return <li>{text}</li>;
};

const SlowList = memo(function SlowList({ query }) {
  return (
    <ul>
      {Array.from({ length: 200 }, (_, i) => (
        <SlowItem key={i} text={`${query} #${i}`} />
      ))}
    </ul>
  );
});

export function Demo() {
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [isPending, startTransition] = useTransition();
  return (
    <>
      <input
        value={text}
        onChange={e => {
          setText(e.target.value);
          startTransition(() => setQuery(e.target.value));
        }}
      />
      <div style={{ opacity: isPending ? 0.5 : 1 }}>
        <SlowList query={query} />
      </div>
    </>
  );
}
```

Why it works: the input update is urgent and commits right away. The list render takes
~400ms but runs in time slices, so typing interrupts it; React restarts the list with
the newest `query`. When typing fast, the input never lags, and the list updates only
once you pause. `memo` matters: without it, the urgent render would re-render the slow
list too.
:::

:::remember
- The stack reconciler couldn't pause; Fiber stores work in a linked tree of objects.
- A fiber has `type`, `key`, `child`/`sibling`/`return`, `memoizedState` (hooks),
  `flags`, `lanes` and `alternate`.
- Render = `beginWork` down + `completeWork` up; interruptible and must be pure.
- Commit = before mutation, mutation, tree swap, layout effects; passive effects later.
- Double buffering: current and workInProgress trees linked by `alternate`.
- Lanes are priority bits; urgent updates interrupt transitions, which restart.
- The Scheduler yields about every 5ms via `MessageChannel` (time slicing).
- Updates in the same task are batched automatically (React 18+).
- Suspense = throw, show fallback, ping, retry. Hydration claims existing DOM, hydrates
  boundaries selectively and replays early events.
:::
