# Re-rendering Deep Dive & Performance

:::goals
- Know the exact three reasons a component re-renders, and why "props changed" is not one of them
- Use `React.memo` (with and without a custom compare function) and know when it silently fails
- Fix slow screens without memo: move state down, lift content up, split components
- Use `key` on purpose to reset a component's state
- Find real bottlenecks with the React DevTools Profiler and "highlight updates"
- Render 100,000-row lists smoothly with virtualization
- Understand what React Compiler 1.0 does for you, and what it does not
:::

## What "render" really means

:::eli10 Rendering is redrawing the plan, not repainting the house
Imagine an architect who keeps a drawing of your house. When something changes, they
redraw the plan on paper (cheap), compare it to the old plan, and only send builders to
fix the rooms that actually changed (expensive). In React, "render" is redrawing the
plan. "Commit" is sending the builders to the real DOM.
:::

A **render** is React calling your component function to get a new tree of elements.
After rendering, React compares the new tree with the previous one (reconciliation) and
then **commits** only the real differences to the DOM.

```text
trigger  ->  render phase (call components, diff)  ->  commit phase (touch the DOM)
```

So a re-render is not automatically a performance problem. Most re-renders are cheap. A
re-render becomes a problem when:

- the component does heavy work while rendering (big loops, sorting, formatting), or
- it renders a huge subtree (thousands of children), or
- it happens very often (every keystroke, every scroll event, every animation frame).

:::tip Measure before you optimize
Do not sprinkle `memo` and `useMemo` everywhere "just in case". Each one costs memory
and a comparison. First prove there is a slow render with the Profiler, then fix that.
:::

## The three triggers of a re-render

:::eli10 Three doorbells
A component only wakes up and redraws when one of three doorbells rings:
1. Its own state changed.
2. Its parent redrew (so it redraws too, by default).
3. A context it listens to changed.
Nobody rings a "props changed" doorbell. Props are just what the parent hands over
while the parent is redrawing.
:::

A component re-renders when:

1. **Its state changes** — a `setState` / `dispatch` from `useState` or `useReducer`
   (or an external store via `useSyncExternalStore`) with a new value.
2. **Its parent re-renders** — by default, when a component renders, **all** its
   children render too, recursively, whether their props changed or not.
3. **A context it reads changes** — any component that calls `useContext(Ctx)` or
   `use(Ctx)` re-renders when the nearest provider's `value` changes (by `Object.is`).

### Myth: "a component re-renders when its props change"

Props can only change if the parent re-rendered and passed new ones. And when a parent
re-renders, the child re-renders anyway — even if the props are identical. So "props
changed" is never the trigger. Props only matter when you opt in to a check with
`React.memo`.

```jsx
import { useState } from "react";

function Child() {
  console.log("Child rendered");
  return <p>I have no props at all</p>;
}

export default function Parent() {
  const [count, setCount] = useState(0);
  return (
    <>
      <button onClick={() => setCount(count + 1)}>Clicked {count}</button>
      <Child />
    </>
  );
}
```

```text
// Each click logs:
Child rendered
```

`Child` has no props, yet it re-renders on every click. Its parent rendered, so it
renders.

### Setting state to the same value

```jsx
const [n, setN] = useState(5);
setN(5); // Object.is(5, 5) is true -> React bails out
```

If the new state is identical (by `Object.is`) to the current one, React skips
re-rendering that component's children. It may still call the component function once
more before bailing out, so do not rely on a `console.log` count for this.

:::warning Mutating state does not trigger a render
`items.push(x); setItems(items);` passes the same array reference. `Object.is` says
"same", React bails out and your UI does not update. Always create a new object or array:
`setItems([...items, x])`.
:::

:::concept Why "parent renders -> children render" is the default
React cannot know whether your component is pure. A child might read a global, a ref,
or the current time. Re-rendering everything below the update is the only always-correct
default. Skipping is an opt-in optimization (`memo`, or the React Compiler doing it for
you).
:::

### Where does a render start?

A render always starts at the component that owns the state that changed, then goes
**down**. Parents and siblings above the update are not re-rendered.

```mermaid
flowchart TD
  App["App"] --> Header["Header"]
  App --> Page["Page - setState here"]
  Page --> List["List - re-renders"]
  Page --> Sidebar["Sidebar - re-renders"]
  List --> Row["Row - re-renders"]
  Header --> Logo["Logo - untouched"]
```

## React.memo

:::eli10 A bouncer that checks the guest list
`memo` puts a bouncer in front of a component. When the parent redraws, the bouncer
compares the new props to the old ones. If every prop is the same, the bouncer says
"nothing new, go back to sleep" and the component skips its redraw.
:::

```jsx
import { memo, useState } from "react";

const ExpensiveChart = memo(function ExpensiveChart({ data }) {
  console.log("Chart rendered");
  // imagine heavy SVG work here
  return <svg>{/* ... */}</svg>;
});

export default function Dashboard({ data }) {
  const [filterOpen, setFilterOpen] = useState(false);
  return (
    <>
      <button onClick={() => setFilterOpen(o => !o)}>Toggle filter</button>
      <ExpensiveChart data={data} />
    </>
  );
}
```

Toggling the filter re-renders `Dashboard`, but `ExpensiveChart` is skipped because
`data` is the same reference.

`memo` compares each prop with `Object.is` (a **shallow** comparison). For objects and
functions, that means "is it the very same reference?", not "does it look the same?".

:::note memo does not block state or context
A memoized component still re-renders when its **own** state changes or when a context
it reads changes. `memo` only filters re-renders that come from the parent.
:::

### Custom comparison function

```jsx
const Avatar = memo(
  function Avatar({ user, size }) {
    return <img src={user.avatarUrl} width={size} alt={user.name} />;
  },
  (prevProps, nextProps) =>
    prevProps.user.id === nextProps.user.id &&
    prevProps.user.avatarUrl === nextProps.user.avatarUrl &&
    prevProps.size === nextProps.size
);
```

The second argument `arePropsEqual(prev, next)` returns **true to skip** the render.
(It is the opposite of the old class method `shouldComponentUpdate`, which returned true
to render.)

:::warning Custom compare traps
- If you forget a prop (for example an `onClick`), the component may keep a stale
  callback and call old state. This is a real bug source.
- Deep-equality checks (`JSON.stringify`, `_.isEqual`) on big objects can cost more than
  the render you are trying to skip.
- Prefer stable props (via `useMemo` / `useCallback` or the Compiler) over clever
  compare functions.
:::

## The inline object and function prop problem

:::eli10 A new lunchbox every day
Your mom packs the same sandwich every day, but in a brand-new lunchbox. The bouncer
(`memo`) only checks "is this the same lunchbox?" Since it is a new box each time, the
bouncer always lets you in. The sandwich being the same does not matter.
:::

Every render creates **new** objects, arrays and functions written inline:

```jsx
const Row = memo(function Row({ style, onSelect, item }) {
  console.log("Row", item.id);
  return <li style={style} onClick={() => onSelect(item.id)}>{item.name}</li>;
});

function List({ items }) {
  const [selected, setSelected] = useState(null);
  return (
    <ul>
      {items.map(item => (
        <Row
          key={item.id}
          item={item}
          style={{ padding: 8 }}           // new object every render
          onSelect={id => setSelected(id)} // new function every render
        />
      ))}
    </ul>
  );
}
```

`memo(Row)` is useless here: `style` and `onSelect` are new every time, so the shallow
compare fails and every row re-renders.

Fix it by making the references stable:

```jsx
const rowStyle = { padding: 8 }; // module scope: created once

function List({ items }) {
  const [selected, setSelected] = useState(null);
  const handleSelect = useCallback(id => setSelected(id), []);
  return (
    <ul>
      {items.map(item => (
        <Row key={item.id} item={item} style={rowStyle} onSelect={handleSelect} />
      ))}
    </ul>
  );
}
```

`useMemo` and `useCallback` are covered in depth in Volume 2. Here is the rule of thumb:
**`useCallback` and `useMemo` for props only help if the receiver is memoized** (or the
value is used in a dependency array). Wrapping a callback passed to a plain `<button>`
gains nothing.

:::warning The `children` prop is also a new object
`<Memoized><span>Hi</span></Memoized>` creates a new `children` element every render,
so `memo` never skips. Memoizing components that take JSX children rarely works.
:::

## Fix without memo #1: move state down

:::eli10 Keep the noise in one room
If your little brother plays drums in the living room, the whole house hears it. Put
the drum kit in his bedroom and only his room shakes.
:::

The cheapest optimization is often to move state closer to where it is used, so fewer
components sit below it.

```jsx
// Before: typing in the input re-renders SlowGraph on every key press
function Page() {
  const [query, setQuery] = useState("");
  return (
    <>
      <input value={query} onChange={e => setQuery(e.target.value)} />
      <p>Searching: {query}</p>
      <SlowGraph />
    </>
  );
}
```

```jsx
// After: the state lives in its own small component
function SearchBox() {
  const [query, setQuery] = useState("");
  return (
    <>
      <input value={query} onChange={e => setQuery(e.target.value)} />
      <p>Searching: {query}</p>
    </>
  );
}

function Page() {
  return (
    <>
      <SearchBox />
      <SlowGraph /> {/* no longer re-renders while typing */}
    </>
  );
}
```

No `memo` needed. `SlowGraph` is not a child of the component whose state changes.

## Fix without memo #2: lift content up (children as props)

Sometimes the state must wrap the slow part (for example a scroll container that tracks
scroll position). Pass the slow part in as `children`:

```jsx
function ScrollTracker({ children }) {
  const [scrollY, setScrollY] = useState(0);
  return (
    <div
      style={{ height: 400, overflow: "auto" }}
      onScroll={e => setScrollY(e.currentTarget.scrollTop)}
    >
      <p className="sticky">Scrolled: {scrollY}px</p>
      {children}
    </div>
  );
}

function Page() {
  return (
    <ScrollTracker>
      <SlowGraph /> {/* created by Page, not by ScrollTracker */}
    </ScrollTracker>
  );
}
```

:::concept Why this works
`<SlowGraph />` is a React element object created while `Page` rendered. When
`ScrollTracker` re-renders because of scroll, `Page` does not re-render, so the
`children` prop is the **same element object** as last time. When React meets the same
element reference during reconciliation, it skips that subtree. This is the same
bail-out `memo` gives you, but for free.
:::

:::tip The "children" pattern is the top performance pattern in React
Layouts, providers, modals, scroll wrappers and animation wrappers should accept
`children`. It keeps the frequently-updating wrapper from re-rendering the content.
:::

## Fix without memo #3: split components

A big component with many pieces of state re-renders everything for any change. Split
it so each piece of state lives in the smallest component that needs it.

```jsx
// One giant component: hovering re-renders the whole product page
function ProductPage({ product }) {
  const [hovered, setHovered] = useState(false);
  const [qty, setQty] = useState(1);
  return (
    <>
      <Gallery images={product.images} hovered={hovered} onHover={setHovered} />
      <Reviews reviews={product.reviews} />  {/* 500 reviews */}
      <QtyPicker qty={qty} onChange={setQty} />
    </>
  );
}
```

Move `hovered` into `Gallery` and `qty` into a `BuyBox` component. Now hovering only
re-renders `Gallery` and the 500 reviews stay still.

## Keys: not just for lists, also for resetting

:::eli10 A name tag tells React who is who
A key is a name tag. If the name tag changes, React thinks "this is a different person"
and throws away the old one, including everything it remembered.
:::

React keeps a component's state as long as the **same component type** stays at the
**same position** with the **same key**. Change the key and React unmounts the old
instance and mounts a fresh one.

```jsx
function ChatPage({ contactId }) {
  // A new key per contact: the draft message resets when you switch chats
  return <ChatBox key={contactId} contactId={contactId} />;
}

function ChatBox({ contactId }) {
  const [draft, setDraft] = useState("");
  return <textarea value={draft} onChange={e => setDraft(e.target.value)} />;
}
```

Without the key, the draft you typed to Alice would still be there when you open Bob.
The key approach is cleaner than a `useEffect` that resets state when `contactId`
changes (that version renders once with stale state and then again with reset state).

:::warning Never use random keys
`key={Math.random()}` or `key={crypto.randomUUID()}` inside render gives every item a
new identity on every render: all state is lost and every DOM node is recreated. Use
stable ids from your data. Index keys are fine only for static lists that never reorder,
insert or delete.
:::

## Measuring: React DevTools Profiler

:::eli10 A stopwatch for each component
The Profiler records a short video of your app and tells you, for every frame, which
components redrew, how long each took, and why.
:::

Steps:

1. Install the React Developer Tools browser extension.
2. Open the **Profiler** tab, click the gear icon, and enable **"Record why each
   component rendered while profiling"**.
3. Click record, do the slow interaction, click stop.
4. Read the **flamegraph** (tree, width = render time) and **ranked** chart (slowest
   first). Grey bars did not render. Hover a bar to see "Why did this render?" — for
   example "Props changed: (onSelect)" or "The parent component rendered".

In the **Components** tab settings, turn on **"Highlight updates when components
render"**. Every re-rendering component flashes with a colored border. If typing in one
input lights up the whole page, you found your problem.

:::tip Profile production builds
Development mode is much slower (extra checks, Strict Mode double rendering). For
real numbers, use a profiling build (`react-dom/profiling`) or check the Performance
panel of Chrome on a production build. React 19.2 also adds custom **React tracks**
(Scheduler and Components) to the Chrome DevTools Performance panel.
:::

### The `<Profiler>` component

You can measure in code too:

```jsx
import { Profiler } from "react";

function onRender(id, phase, actualDuration, baseDuration) {
  // phase: "mount" | "update" | "nested-update"
  console.log(`${id} ${phase}: ${actualDuration.toFixed(1)}ms`);
}

export function App() {
  return (
    <Profiler id="Sidebar" onRender={onRender}>
      <Sidebar />
    </Profiler>
  );
}
```

`actualDuration` is time spent rendering this commit; `baseDuration` estimates the cost
of rendering the whole subtree with no memoization. A big gap means memo is helping.

### The why-did-you-render idea

`@welldone-software/why-did-you-render` is a development-only library that patches React
and logs **avoidable** re-renders: a component re-rendered although its props were
deep-equal to the previous ones (classic inline-object problem). It is handy for
hunting, but it monkey-patches React internals, so support can lag behind new React
versions. Treat it as an optional dev tool; the Profiler's "why did this render" covers
most needs.

## List virtualization

:::eli10 A train window
From a train window you only see a few trees at a time, even though the forest has a
million trees. Virtualization renders only the rows you can see (plus a few extra), and
swaps them as you scroll.
:::

Rendering 10,000 DOM rows is slow no matter how well you memoize: the browser itself
struggles with layout and memory. Virtualization (also called "windowing") keeps the
DOM small.

```text
 ┌─────────────── scroll container (fixed height) ───────────────┐
 │  spacer div with full height = rowCount * rowHeight           │
 │    row 120  (absolutely positioned at top = 120 * 35)         │
 │    row 121                                                    │
 │    ... only ~20 visible rows + overscan exist in the DOM      │
 └───────────────────────────────────────────────────────────────┘
```

### TanStack Virtual

```jsx
import { useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

export function BigList({ items }) {
  const parentRef = useRef(null);

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 35, // px per row (can be dynamic, see below)
    overscan: 5,            // extra rows above and below the viewport
  });

  return (
    <div ref={parentRef} style={{ height: 400, overflow: "auto" }}>
      <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
        {virtualizer.getVirtualItems().map(row => (
          <div
            key={row.key}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              width: "100%",
              height: row.size,
              transform: `translateY(${row.start}px)`,
            }}
          >
            {items[row.index].name}
          </div>
        ))}
      </div>
    </div>
  );
}
```

For rows with unknown height, attach `ref={virtualizer.measureElement}` and
`data-index={row.index}` to each row so it measures the real size.

### react-window

`react-window` is the other popular choice. Its version 2 (2025) changed the API: it
exports a `List` component that takes `rowComponent`, `rowCount`, `rowHeight` and
`rowProps`, replacing the version 1 `FixedSizeList` / `VariableSizeList` components.
Check which major version your project uses before copying examples.

:::warning Virtualization trade-offs
- Browser find (Ctrl+F) cannot find rows that are not in the DOM.
- Screen readers only see rendered rows; add `aria-rowcount` / `aria-setsize` where it
  matters.
- Scroll restoration and "jump to item" need the library's `scrollToIndex` API.
- For a few hundred simple rows, plain rendering is usually fine. Try CSS
  `content-visibility: auto` first for long static pages.
:::

## React Compiler 1.0

:::eli10 An assistant who remembers for you
Instead of you writing sticky notes ("remember this list", "remember this function")
with `useMemo` and `useCallback`, a smart assistant reads your code before it ships and
adds the sticky notes automatically, in exactly the right places.
:::

React Compiler reached its stable **1.0 release in October 2025**. It is a build-time
tool (a Babel plugin, also wired into Vite, Next.js and Expo setups) that analyses your
components and hooks and **automatically memoizes** values, JSX and callbacks.

```jsx
// What you write
function TodoList({ todos, filter }) {
  const visible = todos.filter(t => t.status === filter);
  const handleClick = id => console.log(id);
  return <List items={visible} onClick={handleClick} />;
}
```

```jsx
// Roughly what the compiler produces (simplified idea, not real output)
function TodoList({ todos, filter }) {
  const $ = useMemoCache(4);
  let visible;
  if ($[0] !== todos || $[1] !== filter) {
    visible = todos.filter(t => t.status === filter);
    $[0] = todos; $[1] = filter; $[2] = visible;
  } else {
    visible = $[2];
  }
  // handleClick never changes, so it is cached once; the JSX is cached too
  // ...
}
```

What it changes for you:

- **Fewer manual `memo`/`useMemo`/`useCallback`.** Props passed to children stay
  stable, and JSX elements are cached, so children are skipped like with `memo`.
- **Finer-grained than you would write by hand.** It can memoize pieces of JSX and even
  values after an early return, which hooks cannot do.
- **Inline objects stop being a problem** because the compiler caches them.

What it does **not** change:

- It only works on code that follows the **Rules of React**: components and hooks are
  pure during render, props and state are not mutated, hooks are called unconditionally.
  If it detects a rule break, it **skips** that component (it does not fail the build).
- It does not fix architecture: a context that changes 60 times a second still
  re-renders all its consumers; a 50,000-row list still needs virtualization.
- Existing `useMemo` / `useCallback` keep working. Keep them where a value is used as
  an effect dependency and you need exact control.

```js
// babel.config.js (or the equivalent in your Vite / Next.js config)
module.exports = {
  plugins: ["babel-plugin-react-compiler"], // must run first
};
```

```jsx
function LegacyWidget() {
  "use no memo"; // opt this component out while you fix it
  // ...
}
```

:::tip Adopting the compiler
Enable the React Hooks ESLint rules first (recent `eslint-plugin-react-hooks` versions
ship the compiler-powered rules). Fix what they report, then turn the compiler on,
optionally for one folder at a time. In DevTools, compiled components show a
"Memo" badge (with a sparkle icon).
:::

:::note Version notes
React Compiler works best with React 19. It can target React 17 and 18 with the
`react-compiler-runtime` package and the `target` option. Next.js exposes it with a
`reactCompiler` config option (stable in Next.js 16). Always check your framework's
docs for the current flag name.
:::

## A practical decision list

| Symptom | First fix to try |
|---|---|
| Typing lags because a big sibling re-renders | Move state down |
| Wrapper with fast state wraps slow content | Lift content up via `children` |
| Memoized child still re-renders | Find the unstable prop (Profiler "why") |
| Huge list scrolls slowly | Virtualize |
| Context consumers re-render too much | Split context (Chapter 2) |
| Heavy calculation every render | `useMemo`, or let the Compiler do it |
| Need to discard state on switch | Change the `key` |

## Practice

:::question Q1. What are the three things that cause a component to re-render?
**Answer:** (1) its own state changes (`useState`, `useReducer`, or an external store
subscription), (2) its parent re-renders, (3) a context value it reads changes. A
change in props is not a separate trigger: props only change because the parent
re-rendered, which already re-renders the child.
:::

:::question Q2. What does this print when the button is clicked once?
```jsx
const Child = memo(function Child({ config }) {
  console.log("child");
  return null;
});

function Parent() {
  const [n, setN] = useState(0);
  return (
    <>
      <button onClick={() => setN(n + 1)}>+</button>
      <Child config={{ theme: "dark" }} />
    </>
  );
}
```
**Answer:** It prints `child` on mount and `child` again after the click. The
`config` object is a new reference every render, so `memo`'s shallow comparison fails.
Fix: move the object to module scope, or `useMemo` it, or let React Compiler cache it.
:::

:::question Q3. Why does wrapping slow content in `children` stop it from re-rendering?
**Answer:** The `children` element is created by the outer (parent) component. When the
wrapper re-renders because of its own state, the parent did not re-render, so
`children` is the same element object. React sees the identical element reference and
skips reconciling that subtree.
:::

:::question Q4. What is the difference between `memo`'s compare function and `shouldComponentUpdate`?
**Answer:** `memo(Component, arePropsEqual)` skips rendering when `arePropsEqual`
returns **true** ("props are equal"). `shouldComponentUpdate` renders when it returns
**true** ("yes, update"). They are logical opposites. Also, `memo` only looks at props;
state and context changes still re-render the component.
:::

:::question Q5. When would you change a component's `key` on purpose?
**Answer:** To reset its internal state when its identity changes: a form for a
different user id, a chat box for another contact, a video player for a new video.
Changing the key unmounts the old instance (running effect cleanups) and mounts a new
one with fresh state. It is simpler and avoids the extra render of resetting state in an
effect.
:::

:::question Q6. Does React Compiler make `React.memo` and virtualization unnecessary?
**Answer:** It makes most manual `memo`, `useMemo` and `useCallback` unnecessary,
because it caches values and JSX automatically. It does not replace virtualization (DOM
size is still the bottleneck for huge lists), it does not stop context consumers from
re-rendering when the context value really changes, and it skips components that break
the Rules of React.
:::

:::question Q7. Setting state to the same value: does the component re-render?
**Answer:** If `Object.is(oldState, newState)` is true, React bails out: children are not
re-rendered and effects do not run. React may still call the component function one
extra time before bailing out, but the result is thrown away. This is why mutating an
array and passing the same reference does not update the UI.
:::

:::question Q8. What does "Highlight updates when components render" help you find?
**Answer:** It flashes a border around every component as it re-renders. It quickly shows
over-rendering, for example the whole page flashing on each key press in a search box.
Combine it with the Profiler's "why did this render?" to find the cause.
:::

:::exercise Stop the typing lag
This page lags when typing because `HeavyStats` (which takes 50ms to render) re-renders
on each key press. Fix it **without** `memo`, `useMemo` or `useCallback`.

```jsx
function Page() {
  const [text, setText] = useState("");
  return (
    <main>
      <input value={text} onChange={e => setText(e.target.value)} />
      <p>{text.length} characters</p>
      <HeavyStats />
    </main>
  );
}
```

**Solution**

```jsx
function Editor() {
  const [text, setText] = useState("");
  return (
    <>
      <input value={text} onChange={e => setText(e.target.value)} />
      <p>{text.length} characters</p>
    </>
  );
}

function Page() {
  return (
    <main>
      <Editor />
      <HeavyStats />
    </main>
  );
}
```

Why it works: the state moved into `Editor`, so a state change only re-renders `Editor`.
`HeavyStats` is a sibling, not a child, and stays untouched.
:::

:::exercise Make a memoized row actually skip
Every `Row` re-renders when one row is toggled. Make only the changed row re-render.

```jsx
const Row = memo(function Row({ item, onToggle }) {
  return (
    <li onClick={() => onToggle(item.id)}>
      {item.done ? "[x]" : "[ ]"} {item.title}
    </li>
  );
});

function Todos({ initial }) {
  const [todos, setTodos] = useState(initial);
  const toggle = id =>
    setTodos(todos.map(t => (t.id === id ? { ...t, done: !t.done } : t)));
  return <ul>{todos.map(t => <Row key={t.id} item={t} onToggle={toggle} />)}</ul>;
}
```

**Solution**

```jsx
function Todos({ initial }) {
  const [todos, setTodos] = useState(initial);
  const toggle = useCallback(id => {
    setTodos(prev =>
      prev.map(t => (t.id === id ? { ...t, done: !t.done } : t))
    );
  }, []);
  return <ul>{todos.map(t => <Row key={t.id} item={t} onToggle={toggle} />)}</ul>;
}
```

Why it works: `toggle` is now stable (empty dependency list) because it uses the
functional updater `prev => ...` instead of reading `todos` from the closure. Unchanged
`item` objects keep their reference thanks to the immutable `map`, so `memo` skips
every row except the toggled one.
:::

:::exercise Reset a form when the user changes
`EditProfile` keeps showing the previous user's typed name after you switch users.
Fix it with one small change.

```jsx
function Admin({ selectedUser }) {
  return <EditProfile user={selectedUser} />;
}

function EditProfile({ user }) {
  const [name, setName] = useState(user.name);
  return <input value={name} onChange={e => setName(e.target.value)} />;
}
```

**Solution**

```jsx
function Admin({ selectedUser }) {
  return <EditProfile key={selectedUser.id} user={selectedUser} />;
}
```

Why it works: `useState(user.name)` only uses the initial value on mount. A different
`key` per user forces React to mount a fresh `EditProfile`, so the state initializes
from the new user.
:::

:::exercise Virtualize a 50,000-item list
Render 50,000 strings in a 300px-tall box with TanStack Virtual, with 40px rows.

**Solution**

```jsx
import { useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

const data = Array.from({ length: 50_000 }, (_, i) => `Item ${i + 1}`);

export function HugeList() {
  const ref = useRef(null);
  const v = useVirtualizer({
    count: data.length,
    getScrollElement: () => ref.current,
    estimateSize: () => 40,
  });
  return (
    <div ref={ref} style={{ height: 300, overflow: "auto" }}>
      <div style={{ height: v.getTotalSize(), position: "relative" }}>
        {v.getVirtualItems().map(r => (
          <div
            key={r.key}
            style={{
              position: "absolute", top: 0, width: "100%", height: r.size,
              transform: `translateY(${r.start}px)`,
            }}
          >
            {data[r.index]}
          </div>
        ))}
      </div>
    </div>
  );
}
```

Why it works: only around 8 visible rows plus overscan exist in the DOM at any time.
The inner div has the full height so the scrollbar looks right.
:::

:::remember
- Re-render triggers: own state, parent render, context change. Never "props changed".
- Render is cheap diffing; commit is the DOM work. Optimize only measured slowness.
- `memo` does a shallow `Object.is` check per prop; new objects/functions defeat it.
- Move state down and lift content up via `children` before reaching for `memo`.
- A new `key` means a brand-new component instance with fresh state.
- Use the Profiler ("why did this render") and "highlight updates" to find hot spots.
- Virtualize long lists; memoization cannot fix a 10,000-node DOM.
- React Compiler 1.0 auto-memoizes code that follows the Rules of React, but does not
  fix poor state placement, chatty context or huge DOMs.
:::
