# How React Renders

:::goals
- Follow the three steps of every update: trigger, render, commit
- Tell the difference between the initial render and re-renders
- Know exactly what causes a component to re-render (and what does not)
- Understand the virtual DOM and reconciliation, including the diffing heuristics
- Get a first look at Fiber: units of work, priorities and interruptible rendering
- Understand why StrictMode double-invokes code and why rendering must be pure
- Avoid common re-render myths and simple performance traps
:::

## Trigger, Render, Commit

:::eli10 A restaurant kitchen
Imagine React is a restaurant. Your components are the cooks. The DOM is the table.

1. **Trigger**: a customer places an order (a state change), or a new guest sits down
   (the first render).
2. **Render**: the cooks prepare the dish in the kitchen. Nothing reaches the table
   yet. They can even start over if a more urgent order comes in.
3. **Commit**: the waiter carries the finished dish to the table and swaps only the
   plates that changed.

The cooking (render) and the serving (commit) are separate jobs.
:::

Every screen update in React goes through these three steps:

```mermaid
flowchart LR
  T["1 Trigger: initial render or state update"] --> R["2 Render: call components, build new element tree"]
  R --> C["3 Commit: apply minimal changes to the DOM"]
  C --> P["Browser paints"]
  P --> E["Effects run"]
```

| Step     | What happens                                           | Touches the DOM? |
|----------|--------------------------------------------------------|------------------|
| Trigger  | React is told something must update                    | No               |
| Render   | React calls your components and diffs the results      | No               |
| Commit   | React inserts, updates and removes DOM nodes; runs refs and layout effects | Yes |
| Paint    | The browser draws pixels (not React's job)             | -                |
| Effects  | `useEffect` callbacks run after paint                  | Maybe (your code)|

:::concept "Render" does not mean "update the screen"
In React vocabulary, **rendering means calling your component function**. A render can
produce exactly the same output as before, in which case the commit does nothing to the
DOM. This is why "my component rendered 10 times" is often harmless: rendering is
cheap; committing DOM changes and painting are the expensive parts.
:::

## Step 1: Trigger

There are two reasons a render happens:

1. **Initial render**: when the app starts, you call `root.render(<App />)`.
2. **Re-render**: a component's state (or an ancestor's state, or a context it reads)
   has been updated with a new value.

```jsx
import { createRoot } from "react-dom/client";
import App from "./App.jsx";

createRoot(document.getElementById("root")).render(<App />); // trigger #1
```

```jsx
function Counter() {
  const [count, setCount] = useState(0);
  return <button onClick={() => setCount(count + 1)}>{count}</button>;
  //                              ↑ trigger #2: queue a re-render
}
```

Calling a setter **queues** a render; it does not render immediately. React batches all
updates from the same event (Chapter 5) and then starts rendering.

## Step 2: Render

- On the **initial render**, React calls the root component, then every component it
  returns, recursively, until it reaches plain DOM tags.
- On a **re-render**, React calls the component whose state changed, and then
  **recursively every component it renders**, unless it can skip one (see below).

```jsx
function App() {
  const [count, setCount] = useState(0);
  console.log("App render");
  return (
    <>
      <button onClick={() => setCount((c) => c + 1)}>+</button>
      <Display value={count} />
      <Footer />
    </>
  );
}

function Display({ value }) {
  console.log("Display render");
  return <p>{value}</p>;
}

function Footer() {
  console.log("Footer render");
  return <footer>© 2026</footer>;
}
```

```text
Initial:            After one click:
App render          App render
Display render      Display render
Footer render       Footer render   ← re-renders even though it has no props!
```

:::warning Myth: "components re-render when their props change"
That is not the rule. **A component re-renders when its parent re-renders** (by
default), whether or not its props changed. `Footer` has no props at all and still
re-renders. Props changing is not what triggers renders; a state change somewhere above
is. To skip a child whose props did not change, wrap it in `memo` (Volume 3), or let
the React Compiler do it automatically.
:::

### What causes a re-render

| Cause                                         | Re-renders?                                |
|-----------------------------------------------|--------------------------------------------|
| Component's own state changes (new value)     | Yes                                        |
| Parent re-renders                             | Yes (unless child is memoised and props are equal) |
| A context it reads (`useContext`/`use`) changes | Yes, even through `memo`                 |
| An external store it subscribes to changes    | Yes (`useSyncExternalStore`, Redux)        |
| Setting state to the **same** value (`Object.is`) | No (bail out)                         |
| Props object changes but parent did not render| Impossible: props come from parent renders |
| A `ref.current` changes                       | No                                         |
| A regular variable changes                    | No                                         |

### What React can skip

React skips re-rendering a child when:

- The child element is the **exact same object** as last time (for example,
  `children` passed from a grandparent that did not re-render).
- The child is wrapped in `memo` and all props are shallowly equal.
- A state update produced the same value (`Object.is`).

```jsx
// "Move content up": Counter's re-renders do not re-render ExpensiveTree,
// because ExpensiveTree's element was created by App, which did not re-render.
function App() {
  return (
    <Counter>
      <ExpensiveTree />
    </Counter>
  );
}

function Counter({ children }) {
  const [count, setCount] = useState(0);
  return (
    <div>
      <button onClick={() => setCount((c) => c + 1)}>{count}</button>
      {children}
    </div>
  );
}
```

:::tip Move state down
If only a small part of a big component needs some state (for example, a hover flag or
an input's text), **move that state into a smaller child component**. Then only that
child re-renders. This is often better than adding `memo` everywhere.
:::

## Step 3: Commit

After rendering, React knows the new element tree and the differences. It now **commits**:

- **Initial render**: creates all DOM nodes and appends them with `appendChild`.
- **Re-render**: applies only the minimal necessary operations (set a text, change an
  attribute, insert or remove a node).

React **does not touch DOM nodes that did not change**. Proof:

```jsx
import { useEffect, useState } from "react";

function Clock() {
  const [time, setTime] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <div>
      <h1>{time.toLocaleTimeString()}</h1>
      <input placeholder="Type here: I am not reset" />
    </div>
  );
}
```

The `h1` text changes every second, yet whatever you type in the `input` stays and the
cursor does not jump. React only updates the text node inside the `h1`; the input DOM
node is untouched because its element (type, props) is the same.

During commit, React also:

1. Detaches old refs and attaches new refs.
2. Runs `useLayoutEffect` cleanups and setups (synchronously, before paint).
3. Lets the browser paint.
4. Runs `useEffect` cleanups and setups (after paint, usually).

:::concept Commit is synchronous; render can be interrupted
The commit phase always runs to completion in one go, so the user never sees a
half-updated screen. The render phase, in concurrent mode, can be **paused, resumed or
thrown away**, because it has no visible side effects. This is the reason render must
be pure: React may run it and then discard the result.
:::

## The Virtual DOM

:::eli10 Planning on paper before moving furniture
Moving heavy furniture is hard work. Before rearranging your room, you draw the
current room on paper, then draw how you want it. By comparing the two drawings, you see
that only the lamp and the chair need to move. The paper drawings are the virtual DOM;
moving furniture is changing the real DOM.
:::

The **virtual DOM** is the tree of React elements (plain objects) that your components
return, plus React's internal tree of fibers. It is an in-memory description of what
the UI should look like.

```text
Your JSX                         Virtual DOM (element objects)
<ul className="list">            { type: "ul", props: { className: "list",
  <li>Apple</li>                     children: [
  <li>Banana</li>                      { type: "li", props: { children: "Apple" } },
</ul>                                  { type: "li", props: { children: "Banana" } }
                                   ] } }
```

On each update React builds a new description and compares it with the previous one.
This comparison is called **reconciliation**, and the result is a list of DOM changes.

:::note "Virtual DOM" is an informal term
The React team rarely uses the phrase any more because it causes the "faster than the
DOM" myth. What matters: React keeps an in-memory model, diffs it, and applies minimal
mutations. Other frameworks (Svelte, Solid, Vue Vapor) skip the diff by compiling
fine-grained updates. Each approach has trade-offs.
:::

## Reconciliation and the Diffing Heuristics

:::eli10 Spot the difference, the fast way
Comparing two huge drawings line by line would take forever. So React uses two
shortcuts: (1) if a thing changed *what kind* of thing it is (a chair became a table),
throw it out and bring in the new one, no detailed comparison; (2) if things have name
tags (keys), match them by name, not by position.
:::

A perfect algorithm to transform one tree into another costs O(n³) operations: for
1,000 elements, about a billion comparisons. React uses an **O(n)** heuristic based on
two assumptions that hold for real UIs:

1. **Two elements of different types produce different trees.**
2. **Keys** tell React which children are stable across renders.

### Rule 1: Different element type → replace the subtree

```jsx
// Before                     // After
<div>                         <section>
  <Counter />                   <Counter />
</div>                        </section>
```

`div` became `section`, so React **destroys** the old `div` and everything inside it
(the `Counter` unmounts, its state is lost, effects clean up) and **builds** the new
tree from scratch. The same applies when a component type changes:
`<Button />` → `<Link />`.

### Rule 2: Same DOM element type → keep the node, update attributes

```jsx
<div className="before" title="stuff" />
<div className="after" title="stuff" />
```

React keeps the same DOM node and only changes `className`. For `style`, it updates
only the changed properties. Then it recurses into the children.

### Rule 3: Same component type → keep the instance, update props

```jsx
<Counter color="black" />
<Counter color="purple" />
```

The component stays mounted, its **state is preserved**, React calls it again with the
new props, and reconciles whatever it returns.

### Rule 4: Children lists → compare by key (or by index)

Without keys, React walks both children lists in parallel by position:

```text
Before: [<li>Duke</li>, <li>Villanova</li>]
After:  [<li>Connecticut</li>, <li>Duke</li>, <li>Villanova</li>]

By position: li[0] Duke → Connecticut (update text)
             li[1] Villanova → Duke   (update text)
             li[2] → Villanova        (insert)
3 operations, and any state in the rows is now attached to the wrong item.
```

With keys:

```text
Before: [key=duke, key=villanova]
After:  [key=uconn, key=duke, key=villanova]

React: "uconn" is new → insert at top; "duke" and "villanova" kept and unchanged.
1 operation.
```

```mermaid
flowchart TD
  A["Compare old and new element at same position"] --> B["Same type?"]
  B -->|"no"| C["Unmount old subtree, mount new subtree"]
  B -->|"yes, DOM tag"| D["Keep DOM node, update changed attributes"]
  B -->|"yes, component"| E["Keep instance and state, re-render with new props"]
  D --> F["Reconcile children by key or index"]
  E --> F
```

:::warning Heuristics have costs
Because of Rule 1, changing a wrapper's type (for example, switching between `<div>`
and `<Fragment>` based on a condition, or defining a component inside another
component) remounts the whole subtree. You lose state, focus, scroll position and
performance. Keep element types stable.
:::

## Fiber: A First Look

:::eli10 A to-do list with sticky notes
Old React was like a cook who, once they started a big order, could not stop until it
was finished, even if a fire alarm rang. **Fiber** breaks every order into small
sticky notes ("chop onion," "boil water"). After each note, the cook checks: "Is
something more urgent waiting?" If yes, they handle it first and come back to the
notes later.
:::

Before React 16, reconciliation was a **recursive** walk of the tree (the "stack
reconciler"). Once started, it could not stop. A large update could block the main
thread for hundreds of milliseconds, making typing and animations stutter.

React 16 introduced **Fiber**, a rewrite of the reconciler. Key ideas:

- A **fiber** is a JavaScript object representing one unit of work: one component or
  DOM element. It stores the type, key, props, state (the hooks list), a pointer to
  the DOM node, and links to its parent (`return`), first `child` and next `sibling`.
- The tree is walked with a **loop**, not recursion, so React can **pause** after any
  fiber, check if the browser needs the main thread back (it yields every ~5 ms), and
  **resume** later.
- React keeps **two trees**: the `current` tree (what is on screen) and the
  **work-in-progress** tree being built. When work is done, React swaps them in one
  step at commit (like double buffering in games).
- Every update gets a **priority** (called a **lane**). A keystroke is urgent; a
  `startTransition` update is not. Urgent work can interrupt non-urgent work.

```text
          App (fiber)
           │ child
           ▼
         Header ──sibling──► Main ──sibling──► Footer
           │ child            │ child
           ▼                  ▼
          Logo              List
                              │ child
                              ▼
                             Item ──sibling──► Item

Each arrow back up is the "return" pointer to the parent.
```

```mermaid
flowchart LR
  A["Update scheduled with a lane"] --> B["Work loop: process one fiber"]
  B --> C["Time left and no urgent work?"]
  C -->|"yes"| B
  C -->|"no"| D["Yield to browser, resume later"]
  D --> B
  B --> E["All fibers done"]
  E --> F["Commit: swap current tree, mutate DOM"]
```

:::concept What Fiber made possible
- **Concurrent rendering** (React 18+): `startTransition`, `useDeferredValue`.
- **Suspense**: pause a subtree while data or code loads, show a fallback.
- **Error boundaries**: catch errors in part of the tree.
- **Selective hydration** and streaming SSR.
- **`<Activity>`** (React 19.2): keep hidden trees alive at low priority.

Volume 3 explains Fiber internals, lanes and concurrent features in depth.
:::

## StrictMode Double-Invocation

:::eli10 Asking the same question twice
A good detective asks a witness the same question twice. If the story changes, the
witness is not reliable. StrictMode asks your components the same question twice: "What
should the screen show?" If the answers differ, your component has a hidden side effect.
:::

In development, inside `<StrictMode>`, React deliberately:

| What is double-invoked                                  | Bug it reveals                     |
|---------------------------------------------------------|------------------------------------|
| Component function bodies                               | Impure rendering (mutating outside)|
| `useState`, `useMemo`, `useReducer` initialisers        | Side effects in initialisers       |
| State updater functions and reducers                    | Impure updaters                    |
| Effects: mount → cleanup → mount                        | Missing cleanup (leaks, duplicates)|
| Ref callbacks: attach → detach → attach (React 19)      | Missing ref cleanup                |
| Class `constructor`, `render`, `shouldComponentUpdate`  | Impure class methods               |

```jsx
let renders = 0; // outside the component: shared, mutable

function Impure() {
  renders++;                     // ❌ side effect during render
  return <p>Rendered {renders} times</p>;
}
// Dev with StrictMode shows "Rendered 2 times" on first load.
```

The second render's result is the one React uses, and the first is thrown away. If the
two runs produce different output, you have found a bug that would also appear in
production under concurrent rendering (where React may render a component several times
before committing).

:::tip Read the logs correctly
React DevTools dims the console logs from the second invocation by default (there is a
setting to hide them). React 19 also reuses the memoised results from the first call of
`useMemo` and `useCallback` during the second render, so expensive memoised work is not
repeated.
:::

## Rendering Must Be Pure

This chapter explains *why* the purity rule from Chapter 4 is not just style advice:

1. **React may render without committing.** Transitions and Suspense can abandon a
   render. Side effects in render would happen even though the UI never shows.
2. **React may render more than once.** StrictMode does it on purpose; concurrency may
   do it in production.
3. **React may render in a different order** or reuse results. The React Compiler
   memoises components and values automatically, assuming purity.
4. **Server rendering** runs components on the server, where `window` and the DOM do
   not exist and side effects would run in the wrong place.

| Allowed during render                     | Not allowed during render                    |
|-------------------------------------------|----------------------------------------------|
| Reading props, state, context             | Mutating props, state, or context values     |
| Computing derived values                  | Changing variables outside the component     |
| Creating and mutating local variables     | Network requests, timers, subscriptions      |
| Returning JSX                             | Writing to the DOM or `localStorage`         |
| Calling other pure functions              | `Math.random()`/`Date.now()` for output that must be stable |
| Setting state of *this* component conditionally (rare) | Setting state of other components |

:::warning Reading refs during render
`ref.current` is mutable and not tracked by React. Reading or writing it during render
makes output unpredictable. Read refs in effects and event handlers. The React Hooks
ESLint plugin (v6+) flags this.
:::

## Practice

:::question Q1. What are the three steps of a React update?
**Answer:** Trigger (initial render or a state update), Render (React calls components
and reconciles the new element tree against the old one, with no DOM changes), and
Commit (React applies the minimal DOM mutations, attaches refs and runs layout effects).
The browser then paints and passive effects run.
:::

:::question Q2. Does a child re-render when its parent re-renders even if its props are the same?
**Answer:** Yes, by default. A parent re-render calls every child component it renders.
React skips the child only if the child element is the same object as before, if the
child is wrapped in `memo` with shallowly equal props, or if the React Compiler
memoised it.
:::

:::question Q3. What will be logged when the button is clicked once?
```jsx
function Parent() {
  const [n, setN] = useState(0);
  console.log("Parent");
  return <><button onClick={() => setN(0)}>x</button><Child /></>;
}
function Child() { console.log("Child"); return null; }
```
**Answer:** Nothing new (after the initial "Parent", "Child"). `setN(0)` sets the same
value as the current state, so React bails out and does not re-render `Parent` or
`Child`. (React may occasionally call `Parent` once more before bailing out, but it
will not render the children or commit.)
:::

:::question Q4. What are React's two diffing assumptions?
**Answer:** (1) Elements of different types produce different trees, so React replaces
the whole subtree instead of comparing inside it. (2) Keys identify children across
renders, so React can match, move, insert and remove list items efficiently. Together
they make reconciliation O(n) instead of O(n³).
:::

:::question Q5. Why can the render phase be interrupted but the commit phase cannot?
**Answer:** Render only computes a new tree in memory; it has no visible effect, so
React can pause, resume or discard it. Commit mutates the real DOM; stopping halfway
would show an inconsistent UI, so it runs synchronously to completion.
:::

:::question Q6. What is a fiber?
**Answer:** An internal JavaScript object representing one unit of work: a component
or host element in the tree. It holds type, key, props, state and hooks, effects, a
link to the DOM node, and pointers to parent, child and sibling fibers. React walks
fibers in a loop so rendering can yield to the browser.
:::

:::question Q7. Why does StrictMode render components twice in development?
**Answer:** To expose impure rendering. A pure component returns the same output for
both calls. If the output or side effects differ, the component would misbehave under
concurrent rendering, Suspense, transitions or the React Compiler. It runs only in
development.
:::

:::question Q8. Why does typing in an input not get lost when a sibling clock updates every second?
**Answer:** Reconciliation sees that the `input` element has the same type and props
in the new tree, so React keeps the same DOM node and does not touch it. Only the
clock's text node changes during commit.
:::

:::exercise Find and fix the unnecessary re-renders
Every keystroke in the search box re-renders `HeavyChart`. Fix it without `memo`.

```jsx
function Dashboard({ data }) {
  const [query, setQuery] = useState("");
  return (
    <div>
      <input value={query} onChange={(e) => setQuery(e.target.value)} />
      <Results query={query} />
      <HeavyChart data={data} />
    </div>
  );
}
```

**Solution**

```jsx
function SearchSection() {
  const [query, setQuery] = useState("");
  return (
    <>
      <input value={query} onChange={(e) => setQuery(e.target.value)} />
      <Results query={query} />
    </>
  );
}

function Dashboard({ data }) {
  return (
    <div>
      <SearchSection />
      <HeavyChart data={data} />
    </div>
  );
}
```

Why it works: the `query` state moved down into `SearchSection`. Typing re-renders only
`SearchSection` and `Results`. `Dashboard` does not re-render, so `HeavyChart` is not
called.
:::

:::exercise Predict the remount
For each change, say whether `Counter` keeps its state or resets.

```jsx
// A: <div><Counter /></div>        →  <div><Counter /></div>
// B: <div><Counter /></div>        →  <span><Counter /></span>
// C: <Counter key="a" />           →  <Counter key="b" />
// D: {flag ? <Counter /> : <Counter />}  (flag toggles)
// E: function App() { const C = () => <Counter />; return <C />; }  (App re-renders)
```

**Solution**

```text
A: keeps   — same types at every level
B: resets  — parent type changed div → span, whole subtree replaced
C: resets  — different key means different identity
D: keeps   — same type at the same position (React cannot see the ternary)
E: resets  — C is a new function type on every App render
```

Why it works: React compares element **types** and **keys** at each **position**.
Anything that changes type or key at a position, including a component recreated on
every render, causes a remount.
:::

:::exercise Build a tiny renderer
Write a minimal `render(element, container)` that turns objects like
`{ type: "h1", props: { className: "t", children: ["Hi"] } }` (and function components)
into real DOM nodes. No diffing needed.

**Solution**

```js
function render(element, container) {
  // Text: strings and numbers
  if (typeof element === "string" || typeof element === "number") {
    container.appendChild(document.createTextNode(String(element)));
    return;
  }
  // Nothing to render
  if (element == null || typeof element === "boolean") return;
  // Arrays: render each child
  if (Array.isArray(element)) {
    element.forEach((child) => render(child, container));
    return;
  }
  const { type, props = {} } = element;
  // Function component: call it and render what it returns
  if (typeof type === "function") {
    render(type(props), container);
    return;
  }
  // Host element
  const node = document.createElement(type);
  for (const [name, value] of Object.entries(props)) {
    if (name === "children") continue;
    if (name.startsWith("on") && typeof value === "function") {
      node.addEventListener(name.slice(2).toLowerCase(), value);
    } else if (name === "className") {
      node.setAttribute("class", value);
    } else {
      node.setAttribute(name, value);
    }
  }
  render(props.children, node);
  container.appendChild(node);
}

// Usage
const Title = ({ text }) => ({ type: "h1", props: { children: [text] } });
render(
  { type: "div", props: { className: "app", children: [
    { type: Title, props: { text: "Hello" } },
    { type: "button", props: { onClick: () => alert("hi"), children: ["Click"] } },
  ] } },
  document.getElementById("root"),
);
```

Why it works: this is the core of "elements are descriptions": function types are
called to get more elements; strings become text nodes; host types become DOM nodes.
Real React adds fibers, state, keyed diffing, batching, event delegation and a
scheduler on top of this idea.
:::

:::remember
- Every update is trigger → render → commit; the browser then paints and effects run.
- "Render" means calling components; it may change nothing in the DOM.
- A parent re-render re-renders its children by default; props changing is not the trigger.
- Moving state down and passing content as `children` avoids unnecessary renders.
- Reconciliation is O(n): different type → replace subtree; same type → update; keys
  match list items.
- Fiber turns rendering into interruptible units of work with priorities (lanes).
- Commit is synchronous; render can be paused or discarded, so it must be pure.
- StrictMode double-invokes render logic and effects in development to expose impurity.
:::
