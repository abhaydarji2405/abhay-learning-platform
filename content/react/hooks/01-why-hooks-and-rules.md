# Hooks: Why They Exist and the Rules

:::goals
- Understand the three big problems class components had, and how hooks solve them
- Learn what a hook really is: a function that lets a component "hook into" React features
- Know the two Rules of Hooks and, more importantly, *why* they exist
- See a tiny working implementation of `useState` built with an array and a cursor
- Learn how React really stores hooks: an ordered linked list on each fiber
- Set up `eslint-plugin-react-hooks` so the rules are checked for you
- Tell the difference between a hook and a regular helper function
- Get the full map of every built-in hook in React 19.2, grouped by job
:::

## Life before hooks

:::eli10 A toy box with one lid
Imagine every toy you own has to live inside one big toy box, and the only way to play with a toy
is to open *that* box. If you want to share your race car with a friend, you have to give them the
whole box. That is what class components were like: all your "memory" and "lifecycle" lived inside
one class, and sharing just one small piece of behaviour was clumsy.

Hooks are like being allowed to keep each toy in its own small pouch. You can pick up just the
race car pouch and hand it to a friend. Small, separate, easy to share.
:::

Before React 16.8 (February 2019), if a component needed **state** or **lifecycle** behaviour
(do something after it appears, clean up when it disappears), it had to be a class.
Function components were "dumb": they took props and returned JSX, nothing else.

Here is a small class component that tracks the window width and the document title.

```jsx
class WindowInfo extends React.Component {
  constructor(props) {
    super(props);
    this.state = { width: window.innerWidth, count: 0 };
    this.handleResize = this.handleResize.bind(this); // forget this = bug
  }

  componentDidMount() {
    window.addEventListener('resize', this.handleResize);
    document.title = `Clicked ${this.state.count} times`;
  }

  componentDidUpdate() {
    document.title = `Clicked ${this.state.count} times`; // duplicated!
  }

  componentWillUnmount() {
    window.removeEventListener('resize', this.handleResize);
  }

  handleResize() {
    this.setState({ width: window.innerWidth });
  }

  render() {
    return (
      <button onClick={() => this.setState({ count: this.state.count + 1 })}>
        Width {this.state.width}, clicked {this.state.count}
      </button>
    );
  }
}
```

Three problems hide in that code.

### Problem 1: related logic is scattered, unrelated logic is mixed

The "resize" feature is split across `constructor`, `componentDidMount`,
`componentWillUnmount` and `handleResize`. The "title" feature is split across
`componentDidMount` and `componentDidUpdate`. Each lifecycle method holds a bit of *several*
features. When a component grows, every lifecycle method becomes a junk drawer.

### Problem 2: sharing stateful logic needed wrapper hell

To reuse "track the window width" in another component, you had two patterns:

- **Higher-order components (HOCs)**: `withWindowWidth(MyComponent)`
- **Render props**: `<WindowWidth>{width => <MyComponent width={width} />}</WindowWidth>`

Both work, but stack a few of them and the React DevTools tree looks like this:

```text
<WithRouter>
  <WithTheme>
    <WithAuth>
      <WithWindowWidth>
        <Connect(MyComponent)>
          <MyComponent />     ← the thing you actually wrote
```

This is called **wrapper hell**. It also creates prop-name collisions (two HOCs both inject
a `data` prop) and makes it hard to see where a prop came from.

### Problem 3: `this` is confusing

In a class, `this.handleResize` loses its `this` when passed as a callback unless you bind it.
Worse, `this.props` and `this.state` are *mutable*: they always point at the latest values. If a
timer fires 3 seconds after a click and reads `this.props.user`, it reads the user shown *now*,
not the one that was on screen when the user clicked. That is a subtle real bug class.

## Enter hooks

The same component with hooks:

```jsx
import { useState, useEffect } from 'react';

function WindowInfo() {
  const width = useWindowWidth();     // feature 1, one line
  const [count, setCount] = useState(0);

  useEffect(() => {                   // feature 2, all in one place
    document.title = `Clicked ${count} times`;
  }, [count]);

  return (
    <button onClick={() => setCount(count + 1)}>
      Width {width}, clicked {count}
    </button>
  );
}

// A custom hook: reusable, no wrapper components
function useWindowWidth() {
  const [width, setWidth] = useState(window.innerWidth);
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize); // cleanup next to setup
  }, []);
  return width;
}
```

Look at what changed:

| Problem with classes            | How hooks fix it                                        |
|---------------------------------|---------------------------------------------------------|
| Logic scattered over lifecycles | Each feature lives in its own `useEffect`               |
| Wrapper hell to share logic     | Custom hooks: plain functions, no extra tree nodes      |
| `this` binding and mutation     | No `this`; each render sees its own props and state     |
| Hard to minify / optimise       | Plain functions compile and tree-shake well             |

:::note Classes are not removed
Class components still work in React 19 and will keep working. A few features still need a
class: **error boundaries** (`componentDidCatch` / `getDerivedStateFromError`) have no hook
equivalent yet. Everything else is written with function components and hooks today.
:::

## What exactly is a hook?

:::eli10 Hooks are plugs
A function component is like a lamp. On its own it just shows light (UI). A hook is a plug that
connects the lamp to something React owns: a memory slot (`useState`), a "do this after showing"
timer (`useEffect`), a shared radio channel (`useContext`). You plug in only what you need.
:::

A **hook** is a special function, whose name starts with `use`, that lets a function component
use a React feature such as state, context, refs or effects. Hooks are called **during render**,
and React remembers their data **between renders** for that specific component instance.

Two kinds exist:

1. **Built-in hooks** that React provides: `useState`, `useEffect`, `useContext`, and so on.
2. **Custom hooks** that you write by combining built-in hooks: `useWindowWidth`, `useFetch`.

## The Rules of Hooks

There are only two rules.

:::eli10 The two rules in kid words
1. **Only call hooks at the top level.** Not inside `if`, loops, nested functions, or after an
   early `return`. Call them in the same order every single time.
2. **Only call hooks from React functions.** That means function components or other custom
   hooks. Not from plain JavaScript helpers, class components, or event handlers.
:::

```jsx
function Profile({ userId, isAdmin }) {
  // ✅ top level, always called, same order
  const [name, setName] = useState('');
  const theme = useContext(ThemeContext);

  // ❌ conditional hook: order changes when isAdmin changes
  if (isAdmin) {
    const [secret, setSecret] = useState(''); // BREAKS the rules
  }

  // ❌ hook inside a loop
  for (let i = 0; i < 3; i++) {
    useEffect(() => {}); // BREAKS the rules
  }

  // ❌ hook after an early return
  if (!userId) return null;
  const [data, setData] = useState(null); // BREAKS: skipped when !userId

  function handleClick() {
    // ❌ hook inside an event handler
    const [x] = useState(0); // BREAKS the rules
  }

  return <div onClick={handleClick}>{name}</div>;
}
```

The fix is always the same: **move the hook to the top, and put the condition inside it**.

```jsx
function Profile({ userId, isAdmin }) {
  const [name, setName] = useState('');
  const [secret, setSecret] = useState('');   // always declared
  const [data, setData] = useState(null);     // before any early return

  useEffect(() => {
    if (!isAdmin) return;                     // condition INSIDE the effect
    loadSecret().then(setSecret);
  }, [isAdmin]);

  if (!userId) return null;                   // early return AFTER all hooks
  return <div>{isAdmin ? secret : name}</div>;
}
```

:::note The one exception: `use`
React 19's `use(promise)` / `use(context)` is an *API*, not a classic hook, and it **may** be
called inside `if` statements and loops. It still must be called inside a component or hook, and
not inside a `try/catch`. Chapter 12 covers it.
:::

## Why the rules exist: React counts your hooks

This is the most important idea in the whole chapter.

:::eli10 The numbered lockers
React gives each component a row of numbered lockers. The first time the component runs, the first
`useState` gets locker #1, the second gets locker #2, and so on. React does **not** know the names
of your variables. On the next render, React simply says "first hook call? open locker #1. Second
hook call? open locker #2."

If you skip a hook with an `if`, every call after it opens the **wrong locker**. Your `name`
suddenly gets the value that belonged to `age`. Chaos.
:::

Look at this code:

```jsx
const [name, setName] = useState('Mary');
const [age, setAge] = useState(10);
```

`useState` receives `'Mary'` and `10`. It never receives the strings `"name"` or `"age"`.
So how does React know which state is which on the next render? **By call order only.**

### Build your own `useState` in 25 lines

Let us prove it. Below is a toy "React" that renders one component and stores its state in an
array with a cursor. This is a simplification, but the idea is exactly right.

```js
// mini-react.js — a toy to show WHY hook order matters
let hooks = [];      // the "lockers" for one component
let cursor = 0;      // which locker the next hook call uses
let Component;       // the component we are rendering

function useState(initialValue) {
  const index = cursor;            // freeze this hook's locker number
  if (hooks[index] === undefined) {
    hooks[index] = initialValue;   // first render: fill the locker
  }
  const setState = (newValue) => {
    hooks[index] = newValue;       // write to THIS locker
    render();                      // re-render the component
  };
  cursor++;                        // next hook gets the next locker
  return [hooks[index], setState];
}

function render() {
  cursor = 0;                      // every render starts at locker 0
  const output = Component();
  console.log(output);
  return output;
}

// ---- usage ----
let api;
Component = function Counter() {
  const [count, setCount] = useState(0);    // locker 0
  const [text, setText] = useState('hi');   // locker 1
  api = { setCount, setText };
  return `count=${count} text=${text}`;
};

render();              // → count=0 text=hi
api.setCount(1);       // → count=1 text=hi
api.setText('bye');    // → count=1 text=bye
```

Now break the rule. Make the first hook conditional:

```js
let showCount = true;
Component = function Counter() {
  if (showCount) {
    const [count] = useState(0);          // locker 0 (only sometimes!)
  }
  const [text, setText] = useState('hi'); // locker 0 OR 1 depending on the if
  api = { setText };
  return `text=${text}`;
};

hooks = []; render();      // → text=hi     (text lives in locker 1)
showCount = false;
render();                  // → text=0      (text now reads locker 0 = count's value!)
```

`text` suddenly shows `0`, which was `count`'s value. That is exactly the bug React protects
you from. Real React detects many of these mismatches and throws errors such as
*"Rendered fewer hooks than expected"* or warns *"React has detected a change in the order of
Hooks"*.

### How real React stores hooks: a linked list on the fiber

:::concept Fibers and the hook list
Every component instance on screen has a **fiber**: an internal object React uses to track that
instance (its type, props, position in the tree, pending work). A fiber has a field called
`memoizedState`. For a function component, `memoizedState` points to the **first hook object**,
and each hook object points to the next one with `next`:

```text
fiber (Counter)
  memoizedState ──► Hook #1 ──next──► Hook #2 ──next──► Hook #3 ──next──► null
                    useState          useEffect         useMemo
                    memoizedState: 0  memoizedState:    memoizedState:
                    queue: updates      effect object     [value, deps]
```

Each hook object looks roughly like this:

```js
const hook = {
  memoizedState: 0,   // the stored value (state, effect, [value, deps], ref box...)
  baseState: 0,       // used when some updates are skipped (priorities)
  queue: { pending: null, dispatch: setCount }, // pending updates
  next: null,         // the next hook in this component
};
```

During render React uses two different "dispatchers":

- **Mount dispatcher** (first render): each hook call *creates* a new hook object and appends it
  to the list.
- **Update dispatcher** (later renders): each hook call *walks* the list one step and reads the
  existing hook object at that position.

So React walks a linked list in call order, exactly like our array with a cursor. If the number
or order of calls changes, the walk goes out of sync. That is why the rules exist, and why React
can detect "fewer hooks than expected" when the list ends too early.

There is also a third dispatcher that throws: when no component is rendering, React installs a
dispatcher whose methods throw *"Invalid hook call"*. That is how React catches hooks called from
event handlers, class components, or a duplicate copy of React in `node_modules`.
:::

### Why "only from React functions"?

Hooks read "the currently rendering fiber". That global pointer only exists while React is
rendering a function component. Call `useState` from a regular utility function that a
component calls during render and it *works* (it is just part of the component's render), but
nothing about its name tells readers or the linter that it is stateful. Call it from an event
handler or a `setTimeout` and there is no rendering fiber at all, so React throws.

That is why the rule really says: hooks may only be called from **components** or from
**custom hooks** (functions whose name starts with `use`). The `use` prefix is a promise to
readers and to tools: "this function calls hooks, follow the rules with it too".

## Let the linter enforce the rules

You do not need to remember every rule in your head. The official ESLint plugin checks them.

```bash
npm install --save-dev eslint eslint-plugin-react-hooks
```

```js
// eslint.config.js (flat config, ESLint 9+)
import reactHooks from 'eslint-plugin-react-hooks';

export default [
  {
    files: ['**/*.{js,jsx,ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',  // the two rules
      'react-hooks/exhaustive-deps': 'warn',  // dependency arrays (Chapter 3)
    },
  },
];
```

The plugin also exports ready-made presets (for example a `recommended` config). Recent
versions (6.x and later) add extra rules powered by the React Compiler that flag things like
reading refs during render or mutating props. Turn them on: they find real bugs.

| Rule                | What it catches                                                  |
|---------------------|------------------------------------------------------------------|
| `rules-of-hooks`    | Hooks in conditions, loops, after early returns, in non-hook functions |
| `exhaustive-deps`   | Missing or unnecessary values in `useEffect`/`useMemo`/`useCallback` deps |
| Compiler-based rules | Impure render code, ref reads in render, setState in render, etc. |

:::warning Never silence exhaustive-deps without thinking
`// eslint-disable-next-line react-hooks/exhaustive-deps` is almost always hiding a stale-value bug.
Chapters 3, 9 and 13 show the correct fixes (move code inside the effect, use an updater
function, or use `useEffectEvent`).
:::

## Hooks vs regular functions

A common confusion: "Is every function starting with `use` a hook? Should every helper be a
hook?" The answer is simple.

| Question                                   | Regular function        | Custom hook             |
|--------------------------------------------|-------------------------|-------------------------|
| Calls other hooks inside?                  | No                      | Yes                     |
| Name                                       | `formatDate`, `getUser` | `useFormattedDate`      |
| Can be called conditionally / in loops?    | Yes                     | No                      |
| Can be called in event handlers?           | Yes                     | No                      |
| Shares *state* between callers?            | n/a                     | No — each call gets its own state |

```jsx
// ✅ a regular function: no hooks inside, so DON'T prefix with use
function formatPrice(cents) {
  return `$${(cents / 100).toFixed(2)}`;
}

// ❌ misleading: called "use" but uses no hooks
function useFormatPrice(cents) {
  return `$${(cents / 100).toFixed(2)}`;
}

// ✅ a real custom hook: calls useState/useEffect
function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}
```

:::tip Naming rule of thumb
If a function calls at least one hook, name it `useSomething`. If it does not, do **not** start its
name with `use`, even if you only call it from components. The prefix is a contract.
:::

## Each render has its own props and state

Hooks fixed the "mutable `this`" problem by making every render a **snapshot**.

```jsx
function Messenger() {
  const [to, setTo] = useState('Alice');

  function handleSend() {
    setTimeout(() => {
      alert(`Sent to ${to}`);   // reads `to` from THIS render's snapshot
    }, 3000);
  }

  return (
    <>
      <select value={to} onChange={(e) => setTo(e.target.value)}>
        <option>Alice</option>
        <option>Bob</option>
      </select>
      <button onClick={handleSend}>Send</button>
    </>
  );
}
```

Pick Alice, click Send, then switch to Bob within 3 seconds. The alert says **"Sent to Alice"**,
because the click happened during the Alice render. A class version reading `this.state.to`
would say Bob. Neither is "wrong", but the hook version matches what the user saw when they
clicked. Chapter 2 explores this snapshot idea in depth.

## The full map of built-in hooks (React 19.2)

Here is every built-in hook, grouped by what it does. Each one gets its own chapter or section
in this book.

| Group                      | Hooks                                                      | Chapter |
|----------------------------|------------------------------------------------------------|---------|
| State                      | `useState`, `useReducer`                                   | 2, 8    |
| Context                    | `useContext` (and the `use(Context)` API)                  | 7, 12   |
| Refs                       | `useRef`, `useImperativeHandle`                            | 5, 6    |
| Effects                    | `useEffect`, `useLayoutEffect`, `useInsertionEffect`, `useEffectEvent` | 3, 4, 13 |
| Performance                | `useMemo`, `useCallback`                                   | 9       |
| Transitions / concurrency  | `useTransition`, `useDeferredValue`                        | 10      |
| Actions & optimistic UI    | `useActionState`, `useOptimistic`                          | 12      |
| Other                      | `useId`, `useDebugValue`, `useSyncExternalStore`           | 11      |
| React DOM hooks            | `useFormStatus` (from `react-dom`)                         | 12      |
| Not a hook, but close      | `use` (reads promises and context)                         | 12      |

```mermaid
flowchart TD
  H["Built-in hooks"] --> S["Remember data: useState, useReducer"]
  H --> C["Read shared data: useContext, use"]
  H --> R["Hold a box or DOM node: useRef, useImperativeHandle"]
  H --> E["Sync: useEffect, useLayoutEffect, useInsertionEffect, useEffectEvent"]
  H --> P["Skip work: useMemo, useCallback"]
  H --> T["Keep UI responsive: useTransition, useDeferredValue"]
  H --> A["Forms and actions: useActionState, useOptimistic, useFormStatus"]
  H --> O["Other: useId, useDebugValue, useSyncExternalStore"]
```

:::note Version timeline
- **16.8 (2019)**: `useState`, `useEffect`, `useContext`, `useReducer`, `useRef`, `useMemo`,
  `useCallback`, `useLayoutEffect`, `useImperativeHandle`, `useDebugValue`.
- **18.0 (2022)**: `useId`, `useTransition`, `useDeferredValue`, `useSyncExternalStore`,
  `useInsertionEffect`.
- **19.0 (Dec 2024)**: `use`, `useActionState`, `useOptimistic`, `useFormStatus` (react-dom).
- **19.2 (Oct 2025)**: `useEffectEvent` becomes stable; the `<Activity>` component ships.
:::

## Practice

:::question Q1. Why can't you call `useState` inside an `if` statement?
**Answer:** React does not identify hooks by name. It identifies them by **call order**, walking a
linked list of hook objects stored on the component's fiber. If an `if` skips a hook on one
render, every later hook reads the slot that belonged to a different hook, so state gets mixed
up. React keeps the order stable by requiring hooks at the top level.
:::

:::question Q2. What three problems with class components did hooks solve?
**Answer:** (1) Related logic was scattered across lifecycle methods while unrelated logic was
mixed in the same method. (2) Reusing stateful logic required HOCs or render props, causing
"wrapper hell" and prop collisions. (3) `this` was confusing: methods needed binding, and
`this.props`/`this.state` were mutable, so async callbacks could read values from a later render.
:::

:::question Q3. What does this toy implementation print?
```js
let hooks = [], cursor = 0;
function useState(init) {
  const i = cursor++;
  if (hooks[i] === undefined) hooks[i] = init;
  return [hooks[i], (v) => { hooks[i] = v; }];
}
function App(flag) {
  cursor = 0;
  if (flag) useState('A');
  const [b] = useState('B');
  return b;
}
console.log(App(true));
console.log(App(false));
```
**Answer:**
```text
B
A
```
On the first call, `'A'` goes in slot 0 and `'B'` in slot 1, so `b` is `'B'`. On the second call
the `if` is skipped, so the `b` hook reads slot 0, which holds `'A'`. This is the exact bug the
Rules of Hooks prevent.
:::

:::question Q4. Where does React actually store hook state?
**Answer:** On the component's **fiber** object, in `fiber.memoizedState`, as a singly linked
list of hook objects (`{ memoizedState, baseState, queue, next }`). On mount React creates the
list; on updates it walks the list in the same order the hooks are called.
:::

:::question Q5. Is a function called `useFormat` that only formats a string a hook?
**Answer:** No. Something is a hook because it **calls other hooks**, not because of its name.
Naming a pure helper `useFormat` is misleading: the linter will force it to follow the hook rules
(no conditions, no event handlers) for no benefit. Rename it `format`.
:::

:::question Q6. Can a custom hook share state between two components that call it?
**Answer:** No. Each call to a custom hook gets its own independent state, because the hooks
inside it are stored on the fiber of the component that called it. Custom hooks share **logic**,
not **state**. To share state, lift it up, use context, or use an external store (Redux,
Zustand, `useSyncExternalStore`).
:::

:::question Q7. Why does calling a hook in an event handler throw "Invalid hook call"?
**Answer:** Hooks read the currently rendering fiber through React's internal dispatcher. Outside
of render (for example in a click handler) React installs a dispatcher that throws. The same
error also appears when two copies of React are loaded, because the component and the renderer
use different dispatchers.
:::

:::exercise Fix the broken component
This component breaks the Rules of Hooks in three places. Rewrite it correctly.

```jsx
function Search({ enabled, query }) {
  if (!enabled) return null;
  const [results, setResults] = useState([]);
  if (query.length > 2) {
    useEffect(() => {
      fetch(`/api/search?q=${query}`)
        .then((r) => r.json())
        .then(setResults);
    }, [query]);
  }
  return <List items={results} />;
}
```

**Solution**

```jsx
function Search({ enabled, query }) {
  const [results, setResults] = useState([]);

  useEffect(() => {
    if (!enabled || query.length <= 2) return;   // conditions INSIDE the effect
    let ignore = false;
    fetch(`/api/search?q=${encodeURIComponent(query)}`)
      .then((r) => r.json())
      .then((data) => { if (!ignore) setResults(data); });
    return () => { ignore = true; };             // avoid race conditions
  }, [enabled, query]);

  if (!enabled) return null;                     // early return after hooks
  return <List items={results} />;
}
```

All hooks are now at the top level and always called in the same order. The conditions moved
inside the effect, and the early return moved below the hooks. The `ignore` flag is a bonus fix
for out-of-order responses (Chapter 3).
:::

:::exercise Extend the toy React with `useEffect`
Add a `useEffect(callback, deps)` to the array-and-cursor toy so that the callback runs after
render only when `deps` changed (or on first render).

**Solution**

```js
let hooks = [], cursor = 0, Component;
let pendingEffects = [];

function useState(init) {
  const i = cursor++;
  if (hooks[i] === undefined) hooks[i] = init;
  return [hooks[i], (v) => { hooks[i] = v; render(); }];
}

function useEffect(callback, deps) {
  const i = cursor++;
  const oldDeps = hooks[i];
  const changed =
    !oldDeps || !deps || deps.some((d, k) => !Object.is(d, oldDeps[k]));
  if (changed) {
    hooks[i] = deps;
    pendingEffects.push(callback);   // run AFTER render, like React
  }
}

function render() {
  cursor = 0;
  const out = Component();
  pendingEffects.forEach((fn) => fn());
  pendingEffects = [];
  return out;
}
```

The effect hook also occupies a slot (to store the previous deps). It compares each dependency
with `Object.is`, just like React does, and queues the callback to run after render.
:::

:::exercise Convert a class to hooks
Convert this class to a function component with hooks.

```jsx
class Clock extends React.Component {
  state = { time: new Date() };
  componentDidMount() {
    this.id = setInterval(() => this.setState({ time: new Date() }), 1000);
  }
  componentWillUnmount() { clearInterval(this.id); }
  render() { return <p>{this.state.time.toLocaleTimeString()}</p>; }
}
```

**Solution**

```jsx
function Clock() {
  const [time, setTime] = useState(() => new Date());

  useEffect(() => {
    const id = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(id);   // componentWillUnmount
  }, []);                             // [] = run once after mount

  return <p>{time.toLocaleTimeString()}</p>;
}
```

`componentDidMount` + `componentWillUnmount` become one effect with a cleanup. The interval id no
longer needs `this`, because it lives in the effect's closure.
:::

:::remember
- Hooks let function components use state, context, refs, effects and more, without classes.
- They fixed scattered lifecycle logic, wrapper hell (HOCs/render props) and `this` confusion.
- Rule 1: call hooks at the top level, in the same order every render.
- Rule 2: call hooks only from components or custom hooks (names starting with `use`).
- React identifies hooks by **call order**: they are a linked list on the component's fiber.
- Use `eslint-plugin-react-hooks` (`rules-of-hooks` + `exhaustive-deps`) on every project.
- A custom hook shares logic, never state: each caller gets its own copy.
- `use` is the one API that may be called conditionally (Chapter 12).
:::
