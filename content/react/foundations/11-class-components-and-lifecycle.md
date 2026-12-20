# Class Components and Lifecycle Methods

:::goals
- Know why class components still matter: legacy code and error boundaries
- Write class components with `this.props`, `this.state` and `setState`
- Understand `setState` merging, batching, the updater form and the callback
- Bind event handlers correctly and understand why binding is needed
- Learn every lifecycle method with diagrams and real examples
- Recognise legacy `UNSAFE_` methods, `PureComponent` and `forceUpdate`
- Translate any class lifecycle into the equivalent hooks
:::

## Why Learn Class Components in 2026?

:::eli10 Reading old maps
Most people use phone maps today, but sailors still learn to read paper maps. Many
ships (codebases) still carry paper maps, and when the phone battery dies, you need
them. Class components are React's paper maps: newer code uses hooks, but you will meet
classes in older projects, and one job (error boundaries) still needs them.
:::

Function components with hooks are the standard since React 16.8 (2019). The React docs
list `Component` under "Legacy APIs" and recommend functions for new code. Still, you
must know classes because:

1. **Legacy codebases.** Many production apps written between 2014 and 2020 are full of
   class components. You will maintain and migrate them.
2. **Error boundaries.** There is **no hook equivalent** of `getDerivedStateFromError`
   or `componentDidCatch` (as of React 19.2). Every error boundary is a class (or a
   library such as `react-error-boundary` that wraps one).
3. **Understanding hooks.** Hooks were designed to solve class problems. Knowing the
   problems makes the hooks' design obvious.
4. **Library code.** Some libraries still ship class components or patterns like
   higher-order components that grew up with classes.

## Class Syntax

```jsx
import { Component } from "react";

class Greeting extends Component {
  render() {
    return <h1>Hello, {this.props.name}!</h1>;
  }
}

export default Greeting;
// Usage: <Greeting name="Asha" />
```

The rules:

- Extend `Component` (or `PureComponent`) from `react`.
- Implement a `render()` method that returns JSX. It is the only required method.
- Props are on **`this.props`**, not a function argument.
- The class name is PascalCase, like any component.

### State in a class

```jsx
import { Component } from "react";

class Counter extends Component {
  // Class field syntax (modern): no constructor needed
  state = { count: 0, step: 1 };

  handleIncrement = () => {
    this.setState((state) => ({ count: state.count + state.step }));
  };

  render() {
    const { count } = this.state;
    return (
      <button onClick={this.handleIncrement}>
        Clicked {count} times
      </button>
    );
  }
}
```

State is always **one object** on `this.state`. You never assign to it directly after
construction; you call `this.setState`.

```jsx
this.state.count = 5;          // ❌ no re-render, and overwritten later
this.setState({ count: 5 });   // ✅
```

## setState in Depth

:::eli10 A suggestion box
`setState` is not a magic wand that changes things instantly. It is a suggestion box.
You drop a note in ("count should be 5"), and React reads all the notes together a
moment later, then updates the screen once.
:::

### 1. setState merges (shallowly)

Unlike `useState`, `setState` **merges** the object you pass into the existing state,
one level deep.

```jsx
state = { user: { name: "Asha", age: 29 }, theme: "dark" };

this.setState({ theme: "light" });
// → { user: { name: "Asha", age: 29 }, theme: "light" }   (user kept)

this.setState({ user: { age: 30 } });
// → { user: { age: 30 }, theme: "light" }   ❌ name lost: merge is shallow

this.setState((s) => ({ user: { ...s.user, age: 30 } }));   // ✅
```

### 2. setState is asynchronous (batched)

`this.state` does not change right after `setState`. React batches updates and
re-renders later (in React 18+, updates are batched everywhere).

```jsx
handleClick = () => {
  this.setState({ count: this.state.count + 1 });
  this.setState({ count: this.state.count + 1 });
  console.log(this.state.count); // → still the old value
  // Result after render: +1, not +2 (both read the same old this.state)
};
```

### 3. The updater form

Pass a function `(state, props) => partialState` when the new state depends on the
old one. React queues the functions and applies them in order.

```jsx
handleClick = () => {
  this.setState((state) => ({ count: state.count + 1 }));
  this.setState((state) => ({ count: state.count + 1 }));
  // Result: +2
};
```

### 4. The callback argument

`setState(update, callback)`: the callback runs **after** the update has been
committed to the DOM. It is the class version of "do something after the state
changed."

```jsx
this.setState({ open: true }, () => {
  this.dialogRef.current.focus(); // DOM now shows the dialog
});
```

:::tip Prefer componentDidUpdate for most "after update" logic
Callbacks are fine for one-off actions tied to a specific `setState` call. Logic that
should run whenever some state changes (for any reason) belongs in
`componentDidUpdate`, comparing previous and current values.
:::

### forceUpdate

`this.forceUpdate()` re-renders the component and skips `shouldComponentUpdate`. It is
an escape hatch for components that read from mutable external data. Avoid it; with
hooks, use `useSyncExternalStore` for external stores.

## Binding Event Handlers

:::eli10 A walkie-talkie that forgets its owner
When you hand your method to a button, it is like handing over a walkie-talkie
without a name label. When the button calls it later, the method does not know whose
walkie-talkie it is, so `this` is lost. Binding writes your name on it.
:::

In JavaScript, a method's `this` depends on **how it is called**. React calls your
handler as a plain function (`handler(event)`), so `this` is `undefined` inside a
class method (classes run in strict mode).

```jsx
class Toggle extends Component {
  state = { on: false };

  handleClick() {
    this.setState({ on: !this.state.on });
    // ❌ TypeError: Cannot read properties of undefined (reading 'setState')
  }

  render() {
    return <button onClick={this.handleClick}>{String(this.state.on)}</button>;
  }
}
```

Three fixes:

```jsx
// Fix 1: bind in the constructor (classic)
class Toggle1 extends Component {
  constructor(props) {
    super(props);
    this.state = { on: false };
    this.handleClick = this.handleClick.bind(this);
  }
  handleClick() {
    this.setState((s) => ({ on: !s.on }));
  }
  render() {
    return <button onClick={this.handleClick}>{String(this.state.on)}</button>;
  }
}

// Fix 2: class field arrow function (most common today)
class Toggle2 extends Component {
  state = { on: false };
  handleClick = () => {
    this.setState((s) => ({ on: !s.on }));
  };
  render() {
    return <button onClick={this.handleClick}>{String(this.state.on)}</button>;
  }
}

// Fix 3: arrow in render (creates a new function each render)
class Toggle3 extends Component {
  state = { on: false };
  handleClick() {
    this.setState((s) => ({ on: !s.on }));
  }
  render() {
    return <button onClick={() => this.handleClick()}>{String(this.state.on)}</button>;
  }
}
```

:::concept Why arrow class fields work
An arrow function does not have its own `this`; it captures `this` from where it is
defined. A class field `handleClick = () => {...}` is created inside the constructor
for each instance, so `this` is the instance. The trade-off: each instance gets its own
copy of the function (not shared on the prototype), which is negligible in practice.
:::

## The Lifecycle at a Glance

:::eli10 The life of a houseplant
A plant is **planted** (mounting), it **grows and changes** as you water it (updating),
and one day it is **removed** from the pot (unmounting). Sometimes it gets sick
(errors). Lifecycle methods are moments where React lets you step in: right after
planting, before and after each growth spurt, and just before removal.
:::

```mermaid
flowchart LR
  M0["Mounting"] --> M1["constructor"]
  M1 --> M2["static getDerivedStateFromProps"]
  M2 --> M3["render"]
  M3 --> M4["React updates DOM and refs"]
  M4 --> M5["componentDidMount"]
  M5 -.->|"later"| X1["componentWillUnmount"]
```

```mermaid
flowchart LR
  U0["Update: new props, setState, forceUpdate"] --> U1["static getDerivedStateFromProps"]
  U1 --> U2["shouldComponentUpdate"]
  U2 -->|"true"| U3["render"]
  U3 --> U4["getSnapshotBeforeUpdate"]
  U4 --> U5["React updates DOM and refs"]
  U5 --> U6["componentDidUpdate"]
```

```text
                RENDER PHASE                    │        COMMIT PHASE
         (pure, may be paused/restarted)        │   (can touch DOM, run side effects)
────────────────────────────────────────────────┼──────────────────────────────────────
MOUNT    constructor                            │
         getDerivedStateFromProps               │
         render                                 │   React updates DOM and refs
                                                │   componentDidMount
────────────────────────────────────────────────┼──────────────────────────────────────
UPDATE   getDerivedStateFromProps               │
         shouldComponentUpdate                  │
         render                                 │   getSnapshotBeforeUpdate
                                                │   React updates DOM and refs
                                                │   componentDidUpdate
────────────────────────────────────────────────┼──────────────────────────────────────
UNMOUNT                                         │   componentWillUnmount
────────────────────────────────────────────────┼──────────────────────────────────────
ERROR    getDerivedStateFromError               │   componentDidCatch
```

The left column must be pure. The right column is where side effects go.

## Mounting Methods

### constructor(props)

Runs **once**, before the component mounts. Use it to initialise state and bind
methods. Nothing else.

```jsx
class SearchBox extends Component {
  constructor(props) {
    super(props); // must call before using `this`
    this.state = { query: props.initialQuery ?? "" };
    this.inputRef = createRef();
    this.handleChange = this.handleChange.bind(this);
  }
  handleChange(e) {
    this.setState({ query: e.target.value });
  }
  render() {
    return (
      <input ref={this.inputRef} value={this.state.query}
             onChange={this.handleChange} />
    );
  }
}
```

:::warning Constructor rules
- Always call `super(props)` first, or `this.props` is undefined in the constructor.
- Do **not** call `setState` in the constructor; assign `this.state` directly.
- Do **not** cause side effects or subscriptions here (it may run twice in StrictMode,
  and with no matching cleanup). Use `componentDidMount`.
- Avoid copying props into state unless you mean "initial value" (`initialQuery`).
:::

With class fields, you rarely need a constructor at all: `state = {...}` and arrow
methods do the same job.

### static getDerivedStateFromProps(props, state)

Runs **right before every render**, on mount and on every update. It returns an
object to merge into state, or `null` for no change. It is `static`, so it has no
access to `this`.

```jsx
class EmailInput extends Component {
  state = { email: this.props.defaultEmail, prevUserId: this.props.userId };

  static getDerivedStateFromProps(props, state) {
    // Reset the draft whenever a different user is shown
    if (props.userId !== state.prevUserId) {
      return { email: props.defaultEmail, prevUserId: props.userId };
    }
    return null;
  }

  render() {
    return (
      <input
        value={this.state.email}
        onChange={(e) => this.setState({ email: e.target.value })}
      />
    );
  }
}
```

:::warning You probably do not need it
This method exists for rare cases where state depends on changes in props over time.
It is easy to misuse and causes bugs. Better alternatives:
- Derive values during `render` instead of storing them.
- Make the component fully controlled (no state, use props).
- Reset with a `key`: `<EmailInput key={userId} />`.
- Use `componentDidUpdate` for side effects in response to prop changes.
:::

### render()

The only required method. It must be **pure**: read `this.props` and `this.state`,
return JSX (or `null`, strings, numbers, arrays, fragments, portals). No `setState`, no
DOM access, no requests.

### componentDidMount()

Runs **once**, right after the component is inserted into the DOM. This is the place
for side effects that need the DOM or should start when the component appears: data
fetching, subscriptions, timers, measuring layout, third-party widgets.

```jsx
class UserProfile extends Component {
  state = { user: null, error: null };

  componentDidMount() {
    this.controller = new AbortController();
    fetch(`/api/users/${this.props.userId}`, { signal: this.controller.signal })
      .then((r) => r.json())
      .then((user) => this.setState({ user }))
      .catch((error) => {
        if (error.name !== "AbortError") this.setState({ error });
      });
  }

  componentWillUnmount() {
    this.controller.abort(); // cleanup the matching side effect
  }

  render() {
    if (this.state.error) return <p>Failed to load.</p>;
    if (!this.state.user) return <p>Loading…</p>;
    return <h2>{this.state.user.name}</h2>;
  }
}
```

:::concept setState in componentDidMount
Calling `setState` in `componentDidMount` triggers an extra render, but it happens
**before the browser paints**, so the user never sees the intermediate state. This is
useful for measuring a DOM node (for example, positioning a tooltip). It costs
performance, so do not use it for values you could compute in the constructor.
:::

## Updating Methods

An update happens when the parent re-renders (new props), `setState` is called, or
`forceUpdate` is called.

### shouldComponentUpdate(nextProps, nextState)

Runs before re-rendering. Return `false` to **skip** this render (and the whole
subtree). Default is `true`. A pure performance optimisation.

```jsx
class Row extends Component {
  shouldComponentUpdate(nextProps) {
    // Re-render only if the row's own data or selection changed
    return (
      nextProps.item !== this.props.item ||
      nextProps.selected !== this.props.selected
    );
  }
  render() {
    const { item, selected } = this.props;
    return <li className={selected ? "selected" : ""}>{item.label}</li>;
  }
}
```

:::warning Do not use it for correctness
React may treat `shouldComponentUpdate` as a hint in the future. Never rely on it to
prevent bugs. Do not deep-compare (`JSON.stringify`) here: it can be slower than just
rendering. Prefer `PureComponent`, which implements a shallow comparison for you.
Returning `false` does not stop children from re-rendering when *their* state or
context changes.
:::

### getSnapshotBeforeUpdate(prevProps, prevState)

Runs **right before** React applies the DOM changes. It can read the DOM as it is
*before* the update (for example, scroll position). Whatever it returns is passed as the
third argument to `componentDidUpdate`.

Classic use case: a chat window that keeps the scroll position stable when older
messages are added at the top.

```jsx
class ChatThread extends Component {
  listRef = createRef();

  getSnapshotBeforeUpdate(prevProps) {
    // Are we adding items? Capture the distance from the bottom.
    if (prevProps.messages.length < this.props.messages.length) {
      const list = this.listRef.current;
      return list.scrollHeight - list.scrollTop;
    }
    return null;
  }

  componentDidUpdate(prevProps, prevState, snapshot) {
    if (snapshot !== null) {
      const list = this.listRef.current;
      list.scrollTop = list.scrollHeight - snapshot; // keep the same view
    }
  }

  render() {
    return (
      <ul ref={this.listRef} style={{ height: 300, overflowY: "auto" }}>
        {this.props.messages.map((m) => <li key={m.id}>{m.text}</li>)}
      </ul>
    );
  }
}
```

:::note No hook equivalent
There is no hook for `getSnapshotBeforeUpdate`. `useLayoutEffect` runs *after* the DOM
update, so to read the "before" value with hooks you capture it during render into a
ref or compute it differently. This rare case is one reason class components still
appear in some libraries.
:::

### componentDidUpdate(prevProps, prevState, snapshot)

Runs **after** every update is committed (not after the first render). Use it to
react to changes: fetch new data when an ID changes, update a third-party widget, or
sync with the DOM.

```jsx
class UserProfile extends Component {
  state = { user: null };

  componentDidMount() {
    this.load();
  }

  componentDidUpdate(prevProps) {
    // ✅ Always compare, or you create an infinite loop
    if (prevProps.userId !== this.props.userId) {
      this.load();
    }
  }

  componentWillUnmount() {
    this.controller?.abort();
  }

  load() {
    this.controller?.abort(); // cancel the previous request (race condition)
    this.controller = new AbortController();
    fetch(`/api/users/${this.props.userId}`, { signal: this.controller.signal })
      .then((r) => r.json())
      .then((user) => this.setState({ user }))
      .catch(() => {});
  }

  render() {
    return <h2>{this.state.user?.name ?? "Loading…"}</h2>;
  }
}
```

:::warning Infinite loops in componentDidUpdate
Calling `setState` unconditionally in `componentDidUpdate` causes update → setState →
update → ... forever. Always wrap it in a condition comparing previous and current
props or state.
:::

:::concept The class "split logic" problem
Notice how one feature (load the user for `userId`) is spread across **three** methods:
`componentDidMount`, `componentDidUpdate` and `componentWillUnmount`. Meanwhile,
unrelated features (a timer, a subscription) get mixed into the same methods. Hooks
fixed this: one `useEffect` holds setup, update and cleanup for one feature. This is
the main reason hooks were invented.
:::

## Unmounting

### componentWillUnmount()

Runs **right before** the component is removed. Clean up everything that
`componentDidMount` (or `componentDidUpdate`) started: timers, subscriptions, event
listeners, pending requests, third-party instances.

```jsx
class WindowWidth extends Component {
  state = { width: window.innerWidth };

  handleResize = () => this.setState({ width: window.innerWidth });

  componentDidMount() {
    window.addEventListener("resize", this.handleResize);
  }

  componentWillUnmount() {
    window.removeEventListener("resize", this.handleResize); // same function ref
  }

  render() {
    return <p>Width: {this.state.width}px</p>;
  }
}
```

:::tip StrictMode tests your cleanup
In development with StrictMode, React mounts, unmounts and mounts again
(`componentDidMount` → `componentWillUnmount` → `componentDidMount`). If you see two
subscriptions or two timers, your `componentWillUnmount` does not undo what
`componentDidMount` did.
:::

## Error Handling: Error Boundaries

:::eli10 A safety net under one trapeze
Without a safety net, one acrobat's fall ends the whole circus show. An **error
boundary** is a safety net under one part of the stage. If a component inside falls
(throws an error while rendering), the net catches it, shows a "this act is cancelled"
sign, and the rest of the show continues.
:::

If a component throws during rendering and nothing catches it, React **unmounts the
whole app** (a blank screen), because showing a corrupted UI is worse than showing
nothing. An **error boundary** is a class component that catches errors in its
children and shows a fallback UI instead.

### static getDerivedStateFromError(error)

Runs during the **render phase** after a descendant throws. Return state that makes the
next render show a fallback. Must be pure.

### componentDidCatch(error, info)

Runs during the **commit phase**. Use it for side effects such as logging the error.
`info.componentStack` shows which components were rendering.

```jsx
import { Component } from "react";

export class ErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error }; // render the fallback next
  }

  componentDidCatch(error, info) {
    logErrorToService(error, info.componentStack);
  }

  reset = () => this.setState({ error: null });

  render() {
    if (this.state.error) {
      return this.props.fallback ? (
        this.props.fallback({ error: this.state.error, reset: this.reset })
      ) : (
        <div role="alert">
          <p>Something went wrong.</p>
          <button onClick={this.reset}>Try again</button>
        </div>
      );
    }
    return this.props.children;
  }
}
```

```jsx
// Usage: isolate risky parts of the UI
<Layout>
  <ErrorBoundary>
    <Sidebar />
  </ErrorBoundary>
  <ErrorBoundary
    fallback={({ reset }) => <button onClick={reset}>Reload feed</button>}
  >
    <Feed />
  </ErrorBoundary>
</Layout>
```

| Error boundaries catch errors in...      | They do NOT catch errors in...               |
|------------------------------------------|----------------------------------------------|
| Rendering of descendants                 | Event handlers (use `try/catch`)             |
| Lifecycle methods of descendants         | Async code (`setTimeout`, promises)          |
| Constructors of descendants              | Server-side rendering                        |
| Effects of descendant function components| The error boundary itself                    |

:::tip Use react-error-boundary in function codebases
The `react-error-boundary` package provides a ready-made `<ErrorBoundary
FallbackComponent={...} onReset={...} resetKeys={[...]}>` plus a `useErrorBoundary`
hook to show the boundary from event handlers and async code. Under the hood it is a
class like the one above. React 19 also lets you report caught errors globally with
`createRoot(el, { onCaughtError, onUncaughtError })`.
:::

:::concept Why there is no hook for this (yet)
Error boundaries need to "catch" an error thrown by a *child's* render and then render
something else in its place. That is part of how the reconciler unwinds the fiber
tree, and the React team has not yet exposed it as a hook. Volume 3 covers error
boundaries with Suspense, transitions and routing in depth.
:::

## Legacy UNSAFE_ Methods

React 16.3 renamed three lifecycle methods with an `UNSAFE_` prefix because they are
dangerous with async (concurrent) rendering: they run in the render phase, where React
may call them several times or discard the work, yet people used them for side effects.

| Legacy method                         | Problem                                     | Use instead                               |
|---------------------------------------|---------------------------------------------|-------------------------------------------|
| `UNSAFE_componentWillMount`           | Side effects that may run twice; no cleanup | `constructor` (state), `componentDidMount`|
| `UNSAFE_componentWillReceiveProps`    | Buggy prop-to-state syncing                 | `getDerivedStateFromProps`, `key`, derive in render |
| `UNSAFE_componentWillUpdate`          | Reading DOM before update unreliably        | `getSnapshotBeforeUpdate`, `componentDidUpdate` |

```jsx
// ❌ Legacy pattern you will see in old code
class OldProfile extends Component {
  UNSAFE_componentWillReceiveProps(nextProps) {
    if (nextProps.userId !== this.props.userId) {
      this.setState({ user: null });
      fetchUser(nextProps.userId).then((user) => this.setState({ user }));
    }
  }
  // ...
}
```

The un-prefixed names (`componentWillMount` etc.) were removed in React 17. The
`UNSAFE_` versions still work in React 19 but trigger warnings in StrictMode and are
not called when the newer `getDerivedStateFromProps` or `getSnapshotBeforeUpdate` are
defined.

:::note Other removals in React 19
String refs (`ref="input"` with `this.refs`), legacy context (`contextTypes`,
`getChildContext`) and `propTypes` checking were removed. Use `createRef` or callback
refs, `static contextType = MyContext` (or `createContext` + consumers), and
TypeScript. `defaultProps` still works for class components.
:::

## PureComponent

`PureComponent` is a `Component` that implements `shouldComponentUpdate` with a
**shallow comparison** of props and state.

```jsx
import { PureComponent } from "react";

class Price extends PureComponent {
  render() {
    console.log("Price render");
    return <span>${this.props.amount.toFixed(2)}</span>;
  }
}
// Re-renders only if `amount` (or other props/state) is !== the previous value.
```

:::warning Shallow compare + mutation = stale UI
```jsx
this.state.items.push(newItem);
this.setState({ items: this.state.items }); // same array reference
```
A `PureComponent` child receiving `items` sees `prev.items === next.items` and skips
rendering, so the new item never appears. Immutability (Chapter 5) is required. Also,
passing new inline objects or functions as props (`style={{}}`, `onClick={() => {}}`)
defeats `PureComponent` because they are new references on every render.
:::

`PureComponent` is the class equivalent of wrapping a function component in `memo`.

## Other Class Features You Will See

```jsx
import { Component, createRef } from "react";
import { ThemeContext } from "./theme";

class Example extends Component {
  static contextType = ThemeContext;   // read one context as this.context
  static defaultProps = { size: "md" }; // still supported for classes

  inputRef = createRef();              // ref object: this.inputRef.current

  focus = () => this.inputRef.current.focus();

  render() {
    return (
      <div className={`${this.context} ${this.props.size}`}>
        <input ref={this.inputRef} />
        <button onClick={this.focus}>Focus</button>
      </div>
    );
  }
}
```

## Mapping Class Lifecycle to Hooks

:::eli10 Same jobs, new tools
Hooks are new tools for the same jobs. Instead of three separate drawers (mount,
update, unmount), a hook like `useEffect` is one drawer per feature, with the setup
and the cleanup kept side by side.
:::

| Class feature                         | Hooks equivalent                                         |
|---------------------------------------|----------------------------------------------------------|
| `constructor` / `this.state = ...`    | `useState(initial)` or `useState(() => init())`          |
| `this.setState(partial)` (merge)      | `setX(next)` (replaces; spread to merge)                 |
| `setState(fn)`                        | `setX(prev => next)`                                     |
| `setState(update, callback)`          | `useEffect` reacting to the changed value                |
| `static getDerivedStateFromProps`     | Compute in render; `key`; or set state during render     |
| `render()`                            | The function body's return                               |
| `componentDidMount`                   | `useEffect(() => { ... }, [])`                           |
| `componentDidUpdate` (on change)      | `useEffect(() => { ... }, [dep])`                        |
| `componentWillUnmount`                | Cleanup function returned from `useEffect`               |
| Mount + update + unmount for one feature | One `useEffect` with setup, deps and cleanup          |
| `shouldComponentUpdate` / `PureComponent` | `memo(Component, areEqual?)`, React Compiler         |
| `getSnapshotBeforeUpdate`             | No direct hook (use `useLayoutEffect` + refs)            |
| `getDerivedStateFromError`            | No hook; use a class or `react-error-boundary`           |
| `componentDidCatch`                   | No hook; use a class or `react-error-boundary`           |
| `this.forceUpdate()`                  | `useReducer(x => x + 1, 0)` trick, or `useSyncExternalStore` |
| `createRef()` / instance fields       | `useRef()`                                               |
| `static contextType`                  | `useContext(Ctx)` or `use(Ctx)`                          |
| DOM measure before paint in `componentDidMount` | `useLayoutEffect`                              |

A side-by-side conversion:

```jsx
// Class
class Timer extends Component {
  state = { seconds: 0 };
  componentDidMount() {
    this.id = setInterval(() => {
      this.setState((s) => ({ seconds: s.seconds + 1 }));
    }, 1000);
  }
  componentWillUnmount() {
    clearInterval(this.id);
  }
  render() {
    return <p>{this.state.seconds}s</p>;
  }
}
```

```jsx
// Function + hooks
import { useEffect, useState } from "react";

function Timer() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(id); // cleanup lives next to setup
  }, []);
  return <p>{seconds}s</p>;
}
```

:::warning Effects are not lifecycle methods
The table is a migration aid, not a mental model. Do not think "this effect is my
componentDidMount." Think "this effect **synchronises** my component with something
outside React (a timer, a socket, the document title) **for as long as** it is on
screen and **whenever** these values change." Volume 2 explains this mindset fully.
:::

## Practice

:::question Q1. Why do we still need class components in React 19?
**Answer:** Error boundaries require `getDerivedStateFromError` and/or
`componentDidCatch`, which have no hook equivalents. Also, many existing codebases and
some libraries use classes, so you must read, maintain and migrate them.
:::

:::question Q2. What does this print after the click, starting from count 0?
```jsx
handleClick = () => {
  this.setState({ count: this.state.count + 1 });
  this.setState({ count: this.state.count + 1 });
  this.setState((s) => ({ count: s.count + 1 }));
};
```
**Answer:** The count becomes **2**. The first two calls both compute `0 + 1` from the
same `this.state` and queue "set to 1." The updater then receives the pending state
(1) and returns 2.
:::

:::question Q3. Why is `this` undefined in a class method used as an onClick handler?
**Answer:** React calls the handler as a plain function, so the method loses its
receiver. Class bodies are in strict mode, so `this` becomes `undefined`. Fix with
`bind` in the constructor, an arrow class field, or an inline arrow in `render`.
:::

:::question Q4. List the lifecycle methods in order for an update caused by setState.
**Answer:** `static getDerivedStateFromProps` → `shouldComponentUpdate` → `render` →
`getSnapshotBeforeUpdate` → (React updates the DOM and refs) → `componentDidUpdate`.
:::

:::question Q5. What is the difference between getDerivedStateFromError and componentDidCatch?
**Answer:** `getDerivedStateFromError(error)` is static, runs in the render phase and
returns state to render a fallback (must be pure). `componentDidCatch(error, info)`
runs in the commit phase and is for side effects such as logging, with
`info.componentStack`.
:::

:::question Q6. Which errors does an error boundary not catch?
**Answer:** Errors in event handlers, asynchronous code (timeouts, promise callbacks),
server-side rendering, and errors thrown in the boundary itself. Use `try/catch` in
handlers, or `useErrorBoundary` from `react-error-boundary` to forward them.
:::

:::question Q7. Why were componentWillMount, componentWillReceiveProps and componentWillUpdate made UNSAFE?
**Answer:** They run in the render phase, which can be invoked multiple times or
abandoned under concurrent rendering, yet they were commonly used for side effects and
prop-to-state syncing. That leads to duplicate requests, leaks and inconsistent state.
Safer replacements exist (`componentDidMount`, `getDerivedStateFromProps`,
`getSnapshotBeforeUpdate`, `componentDidUpdate`).
:::

:::question Q8. What is PureComponent and what is the function component equivalent?
**Answer:** A `Component` with a built-in `shouldComponentUpdate` that shallowly
compares props and state and skips rendering if nothing changed. The function
equivalent is `memo(Component)` (and automatic memoisation by the React Compiler).
:::

:::exercise Convert a class to hooks
Convert this component to a function component with hooks.

```jsx
class DocumentTitle extends Component {
  state = { count: 0 };
  componentDidMount() { document.title = `Clicked ${this.state.count} times`; }
  componentDidUpdate(prevProps, prevState) {
    if (prevState.count !== this.state.count) {
      document.title = `Clicked ${this.state.count} times`;
    }
  }
  componentWillUnmount() { document.title = "My App"; }
  render() {
    return (
      <button onClick={() => this.setState((s) => ({ count: s.count + 1 }))}>
        {this.state.count}
      </button>
    );
  }
}
```

**Solution**

```jsx
import { useEffect, useState } from "react";

function DocumentTitle() {
  const [count, setCount] = useState(0);

  useEffect(() => {
    document.title = `Clicked ${count} times`;
  }, [count]); // mount + update when count changes

  useEffect(() => {
    return () => {
      document.title = "My App"; // unmount only
    };
  }, []);

  return <button onClick={() => setCount((c) => c + 1)}>{count}</button>;
}
```

Why it works: the first effect replaces both `componentDidMount` and the
`componentDidUpdate` comparison (the dependency array does the comparing). The second
effect's cleanup runs once on unmount, like `componentWillUnmount`.
:::

:::exercise Error boundary with reset keys
Extend the `ErrorBoundary` so it automatically resets when a `resetKey` prop changes
(for example, when the user navigates to another page).

**Solution**

```jsx
import { Component } from "react";

export class ErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error("Caught by boundary:", error, info.componentStack);
  }

  componentDidUpdate(prevProps) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  render() {
    if (this.state.error) {
      return <p role="alert">Something went wrong: {this.state.error.message}</p>;
    }
    return this.props.children;
  }
}

// Usage with a router location
// <ErrorBoundary resetKey={location.pathname}><Routes /></ErrorBoundary>
```

Why it works: when the boundary is showing an error and the key changes,
`componentDidUpdate` clears the error, so the next render tries the children again.
The condition prevents an infinite update loop.
:::

:::exercise Lifecycle logger
Write a class component `LifecycleLogger` that logs every lifecycle method it goes
through. Render it inside a parent that toggles it and passes a changing `value`
prop. Predict the log order for mount, one prop change, and unmount.

**Solution**

```jsx
import { Component } from "react";

class LifecycleLogger extends Component {
  constructor(props) {
    super(props);
    this.state = {};
    console.log("constructor");
  }
  static getDerivedStateFromProps() {
    console.log("getDerivedStateFromProps");
    return null;
  }
  shouldComponentUpdate() {
    console.log("shouldComponentUpdate");
    return true;
  }
  getSnapshotBeforeUpdate() {
    console.log("getSnapshotBeforeUpdate");
    return null;
  }
  componentDidMount() { console.log("componentDidMount"); }
  componentDidUpdate() { console.log("componentDidUpdate"); }
  componentWillUnmount() { console.log("componentWillUnmount"); }
  render() {
    console.log("render");
    return <p>{this.props.value}</p>;
  }
}
```

```text
Mount:   constructor → getDerivedStateFromProps → render → componentDidMount
Update:  getDerivedStateFromProps → shouldComponentUpdate → render
         → getSnapshotBeforeUpdate → componentDidUpdate
Unmount: componentWillUnmount
```

Why it works: this matches the lifecycle diagram. In development with StrictMode you
will also see doubled render-phase logs (constructor, render, etc.) and an extra
unmount/mount cycle after the first mount.
:::

:::remember
- Classes extend `Component`, read `this.props` / `this.state`, and must implement `render`.
- `setState` merges shallowly, is batched, accepts an updater `(state, props) => ...`
  and an after-commit callback.
- Bind handlers (arrow class fields are the modern way) or `this` is `undefined`.
- Mount: constructor → getDerivedStateFromProps → render → componentDidMount.
- Update: getDerivedStateFromProps → shouldComponentUpdate → render →
  getSnapshotBeforeUpdate → componentDidUpdate. Unmount: componentWillUnmount.
- Error boundaries (`getDerivedStateFromError` + `componentDidCatch`) still need classes.
- `UNSAFE_` methods are legacy; `PureComponent` = shallow-compare = `memo` for classes.
- Hooks group logic by feature, not by lifecycle moment; effects synchronise, they are
  not lifecycle callbacks.
:::
