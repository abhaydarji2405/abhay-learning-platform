# useId, useDebugValue and useSyncExternalStore

:::goals
- Generate accessible, SSR-safe ids with `useId` and know why it's not for list keys
- Label custom hooks in React DevTools with `useDebugValue`
- Subscribe to external stores correctly with `useSyncExternalStore`
- Build real examples: online status, window size, a tiny global store
- Support server rendering with `getServerSnapshot`
- Explain **tearing** and why Redux, Zustand and other stores use this hook
:::

## useId

:::eli10 Name tags that always match
At a party, every guest gets a name tag. For a form, every input needs a unique "name tag" (an
`id`) so its label can point to it. If you write the tags by hand, two copies of the same form get
the **same** tag and the labels get confused. `useId` hands out a unique tag to each copy, and the
tags match whether the page was built on the server or in the browser.
:::

### Signature

```jsx
const id = useId();
```

| Part      | What it is                                                                 |
|-----------|----------------------------------------------------------------------------|
| Arguments | None                                                                       |
| Returns   | A unique string id for this component instance, stable across re-renders, identical on server and client |

### Basic example: label + input + hint

```jsx
import { useId } from 'react';

function PasswordField() {
  const id = useId();
  return (
    <>
      <label htmlFor={`${id}-input`}>Password</label>
      <input id={`${id}-input`} type="password" aria-describedby={`${id}-hint`} />
      <p id={`${id}-hint`}>Must contain at least 12 characters.</p>
    </>
  );
}

function SignupForm() {
  return (
    <>
      <PasswordField />   {/* unique ids */}
      <PasswordField />   {/* different unique ids, no clash */}
    </>
  );
}
```

One `useId` call per component is enough: append suffixes (`-input`, `-hint`) for related
elements.

### Real-world uses

```jsx
// Accessible disclosure / accordion
function Accordion({ title, children }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <section>
      <h3>
        <button
          aria-expanded={open}
          aria-controls={`${id}-panel`}
          onClick={() => setOpen(!open)}
        >
          {title}
        </button>
      </h3>
      <div id={`${id}-panel`} role="region" hidden={!open}>{children}</div>
    </section>
  );
}

// Checkbox group with a shared description
function NotificationPrefs() {
  const id = useId();
  return (
    <fieldset aria-describedby={`${id}-desc`}>
      <legend>Notifications</legend>
      <p id={`${id}-desc`}>Choose how we contact you.</p>
      <label><input type="checkbox" name="email" /> Email</label>
      <label><input type="checkbox" name="sms" /> SMS</label>
    </fieldset>
  );
}
```

### Why not a counter or `Math.random()`?

```jsx
let nextId = 0;
function Bad() {
  const id = `field-${nextId++}`;  // ❌ different on server vs client, changes per render
  return <input id={id} />;
}
```

- A global counter gives different numbers on the server and in the browser (render order and
  number of renders differ), causing **hydration mismatches**.
- `Math.random()` is different every render and every environment.
- `useState(() => crypto.randomUUID())` is stable on the client but still differs between
  server and client.

:::concept How useId stays stable across server and client
`useId` doesn't count globally. It derives the id from the component's **position in the tree**
(the path of parent indexes from the root, encoded compactly) plus a per-component counter. The
server and the client build the same tree, so they compute the same path, even if components
render in a different order or some parts stream in later. That's why it's safe for SSR and
streaming.

The exact format is an implementation detail and has changed: `:r0:` in React 18/19.0, `«r0»` in
19.1, and `_r_0_` in 19.2 (chosen to be valid in CSS selectors and `view-transition-name`). Never
parse or depend on the format.
:::

### Multiple React roots on one page

If two independent React apps render on the same page, their ids could collide. Give each root a
prefix:

```jsx
const root = createRoot(container, { identifierPrefix: 'checkout-' });
// and the same prefix when server rendering / hydrating that app:
hydrateRoot(container, <App />, { identifierPrefix: 'checkout-' });
```

### Not for keys

:::warning useId is not for list keys
Keys must come from your **data** (a database id) so React can match items when the list
reorders. A `useId` called inside a list item is generated *after* the key is needed, and calling
it in the parent gives one id for all items. Use `key={item.id}`.
:::

Also avoid using `useId` ids in CSS selectors written by hand (the characters may need escaping,
and the format changes between versions); use `querySelector(`#${CSS.escape(id)}`)` if you
really must.

### When to use / not use useId

| Use `useId` for...                                    | Don't use it for...                     |
|-------------------------------------------------------|-----------------------------------------|
| `htmlFor`/`id`, `aria-describedby`, `aria-labelledby`, `aria-controls` | List `key`s                |
| Ids that must match between server and client         | Database ids, cache keys               |
| Reusable components rendered many times per page      | Ids that must be stable across sessions |

## useDebugValue

:::eli10 A sticker for DevTools
When you open React DevTools, each built-in hook shows its value. Your custom hooks show up too,
but just as a list of the hooks inside them. `useDebugValue` lets you stick a friendly label on
your custom hook, like "Online" or "Offline", so you can see at a glance what's going on.
:::

### Signature

```jsx
useDebugValue(value, format?);
```

| Part      | What it is                                                                 |
|-----------|----------------------------------------------------------------------------|
| `value`   | Value to display next to the custom hook in React DevTools                 |
| `format`  | Optional function `(value) => displayValue`; only called when DevTools inspects the component |
| Returns   | Nothing                                                                    |

### Example

```jsx
import { useDebugValue, useSyncExternalStore } from 'react';

export function useOnlineStatus() {
  const isOnline = useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
  useDebugValue(isOnline ? 'Online' : 'Offline');
  return isOnline;
}
```

In DevTools the component shows `OnlineStatus: "Online"` instead of an anonymous list of hooks.

### Deferring expensive formatting

```jsx
function useDateRange(start, end) {
  // format() runs only when the component is inspected in DevTools
  useDebugValue(
    { start, end },
    (r) => `${r.start.toISOString()} → ${r.end.toISOString()}`
  );
  // ...
}
```

### When to use it

- In **shared custom hooks** (libraries, design systems) with non-obvious internal state.
- Not in every hook; most app hooks are clear enough without it.
- It does nothing in production builds' behaviour and is only useful with DevTools.

## useSyncExternalStore

:::eli10 Reading a scoreboard everyone can see
Some information lives **outside** React, like the browser's "am I online?" signal, the window
size, or a store such as Redux. It's like a scoreboard in a stadium. `useSyncExternalStore` is how
a component says: "Tell me when the scoreboard changes (subscribe), and let me read the current
score (getSnapshot)." React also makes sure that, during one screen update, every component reads
the **same** score, so the screen never shows two different scores at once.
:::

### Signature

```jsx
const snapshot = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot?);
```

| Part                | What it is                                                              |
|---------------------|-------------------------------------------------------------------------|
| `subscribe(callback)` | Subscribes to the store; call `callback` whenever it may have changed. Must **return an unsubscribe** function |
| `getSnapshot()`     | Returns the current value. Must return the **same value** (by `Object.is`) if the store hasn't changed |
| `getServerSnapshot()` | Optional. Value used during server rendering and hydration. Required for SSR |
| Returns             | The current snapshot; the component re-renders when it changes          |

### Example 1: online status

```jsx
import { useSyncExternalStore } from 'react';

function subscribe(callback) {
  window.addEventListener('online', callback);
  window.addEventListener('offline', callback);
  return () => {
    window.removeEventListener('online', callback);
    window.removeEventListener('offline', callback);
  };
}

function getSnapshot() {
  return navigator.onLine;            // boolean: primitives are always safe
}

function getServerSnapshot() {
  return true;                        // assume online when rendering on the server
}

export function useOnlineStatus() {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

function StatusBar() {
  const isOnline = useOnlineStatus();
  return <p>{isOnline ? '✅ Online' : '❌ Disconnected'}</p>;
}
```

`subscribe` and `getSnapshot` are declared **outside** the component, so they're stable and React
doesn't resubscribe on every render.

### Example 2: window size (the snapshot caching trap)

```jsx
// ❌ returns a NEW object every call → React thinks it changed every time
function getSnapshot() {
  return { width: window.innerWidth, height: window.innerHeight };
}
// → "The result of getSnapshot should be cached to avoid an infinite loop"
```

Fix A: subscribe to **primitive** values separately.

```jsx
function subscribeResize(cb) {
  window.addEventListener('resize', cb);
  return () => window.removeEventListener('resize', cb);
}

export function useWindowWidth() {
  return useSyncExternalStore(subscribeResize, () => window.innerWidth, () => 1024);
}
export function useWindowHeight() {
  return useSyncExternalStore(subscribeResize, () => window.innerHeight, () => 768);
}
```

Fix B: **cache** the object and only replace it when values change.

```jsx
let cached = { width: 0, height: 0 };

function getSizeSnapshot() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (w !== cached.width || h !== cached.height) {
    cached = { width: w, height: h };   // new object only on real change
  }
  return cached;
}

const serverSize = { width: 1024, height: 768 };  // constant: same reference every call

export function useWindowSize() {
  return useSyncExternalStore(subscribeResize, getSizeSnapshot, () => serverSize);
}
```

A nice bonus: components re-render only when the value actually changes, not on every resize
event.

### Example 3: a tiny global store

```jsx
// tiny-store.js
export function createStore(initialState) {
  let state = initialState;
  const listeners = new Set();

  return {
    getState: () => state,
    setState(updater) {
      const next = typeof updater === 'function' ? updater(state) : updater;
      if (Object.is(next, state)) return;
      state = next;                          // immutable replace
      listeners.forEach((l) => l());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
```

```jsx
// use-store.js
import { useSyncExternalStore, useCallback } from 'react';

export function useStore(store, selector = (s) => s) {
  const getSnapshot = useCallback(() => selector(store.getState()), [store, selector]);
  return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot);
}
```

```jsx
// app.jsx
const counterStore = createStore({ count: 0, user: { name: 'Ana' } });

const selectCount = (s) => s.count;          // stable selector (module level)
const selectName = (s) => s.user.name;

function Count() {
  const count = useStore(counterStore, selectCount);
  return <p>{count}</p>;
}

function Name() {
  const name = useStore(counterStore, selectName);   // doesn't re-render on count changes
  return <p>{name}</p>;
}

function Buttons() {
  return (
    <button onClick={() => counterStore.setState((s) => ({ ...s, count: s.count + 1 }))}>
      +1
    </button>
  );
}
```

This is essentially how **Zustand** works, in about 30 lines. The selector returns a primitive (or
a stable sub-object), so `Name` doesn't re-render when only `count` changes. That's the
fine-grained subscription context can't give you.

:::warning Selectors that build new objects
`useStore(store, (s) => ({ a: s.a, b: s.b }))` returns a new object every call: an infinite loop
risk and constant re-renders. Select primitives separately, or memoise the derived result (Redux
uses `useSyncExternalStoreWithSelector` with an equality function for this; Zustand offers
`useShallow`).
:::

### Example 4: subscribing to a browser API with parameters

```jsx
function useMediaQuery(query) {
  const subscribe = useCallback(
    (callback) => {
      const mql = window.matchMedia(query);
      mql.addEventListener('change', callback);
      return () => mql.removeEventListener('change', callback);
    },
    [query]                               // resubscribe only when the query changes
  );
  const getSnapshot = () => window.matchMedia(query).matches;
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}

// const isMobile = useMediaQuery('(max-width: 640px)');
```

`getSnapshot` may be a new function each render (React only calls it; it compares the result),
but `subscribe` should be stable, or React will unsubscribe and resubscribe on every render.

### getServerSnapshot and hydration

During SSR and **hydration**, React calls `getServerSnapshot` instead of `getSnapshot`, so the
client's first render matches the server HTML. Then, if the real client value differs, React
re-renders with `getSnapshot`. Rules:

- It must return the same value on the server and during client hydration (e.g. from serialised
  data or a sensible default).
- Omitting it while server rendering a component that uses the hook throws an error.
- For browser-only values (online status, window size), return a reasonable default.

### Tearing explained

:::eli10 Two clocks showing different times
Imagine a slow painter painting a big picture of a scoreboard, one section at a time. Halfway
through, the score changes. The left half of the painting shows the old score and the right half
shows the new one. That torn picture is **tearing**.
:::

With concurrent rendering, React can **pause** in the middle of rendering a tree (Chapter 10).
If an external store changes while React is paused, components rendered **before** the change read
the old value and components rendered **after** read the new value. The committed UI shows two
different values for the same data: a **torn** UI.

```text
render (interruptible transition)
  <Header>   reads store.count → 1
  ...React yields to the browser...
  store.count = 2          ← external mutation during the pause
  <Sidebar>  reads store.count → 2
commit → Header shows 1, Sidebar shows 2   ← TEARING
```

React's own state (`useState`, `useReducer`, context) can't tear: React controls when it
changes. External stores can.

:::concept How useSyncExternalStore prevents tearing
1. During render, React calls `getSnapshot()` and remembers the value for each component.
2. Before committing, React calls `getSnapshot()` again for those components. If any value
   changed, the render is inconsistent, so React throws it away and **re-renders synchronously**
   (blocking, can't be interrupted), guaranteeing every component sees the same snapshot.
3. After commit, React subscribes and, on each `callback`, compares `getSnapshot()` with the
   last value (`Object.is`). If it changed, React schedules a **synchronous** re-render.

That's also the trade-off: updates from external stores can't be non-blocking transitions. If a
store changes during a transition, React falls back to a blocking update for consistency.
:::

### Why Redux, Zustand and friends use it

- **react-redux 8+** implements `useSelector` on top of `useSyncExternalStoreWithSelector`
  (from the `use-sync-external-store` package), which adds a selector and an equality function.
- **Zustand** (v4+, and v5 natively) uses `useSyncExternalStore` for its hooks.
- **Jotai, Valtio, MobX bindings, TanStack Store, Apollo Client** use it (directly or through
  the shim) too.

Before React 18, libraries subscribed in `useEffect` and stored values in `useState`, which
caused tearing in concurrent mode and a stale first render. `useSyncExternalStore` became the
official, concurrency-safe primitive.

```jsx
// Simplified version of react-redux's useSelector
function useSelector(selector) {
  const store = useContext(ReduxContext);
  return useSyncExternalStore(
    store.subscribe,
    () => selector(store.getState()),
    () => selector(store.getState())
  );
}
```

### Common mistakes

:::warning useSyncExternalStore pitfalls
1. **`getSnapshot` returns a new object/array every call** → infinite loop error.
2. **`subscribe` declared inline in the component** → unsubscribes/resubscribes every render.
3. **Mutating the store's state in place** → snapshot is the same reference, no re-render.
4. **Missing `getServerSnapshot`** in SSR apps → error during server render.
5. **Using it for React-owned state** → just use `useState`/`useReducer`.
6. **Using it to subscribe to non-store side effects** (like a chat connection) → use
   `useEffect`.
:::

### When to use, when not to

| Use `useSyncExternalStore` for...                   | Don't use it for...                            |
|-----------------------------------------------------|------------------------------------------------|
| Browser state: online, visibility, media queries, storage events | State React owns (`useState`)      |
| Your own store or a third-party store binding       | Server data fetching (use a query library)     |
| Values that can be read synchronously               | Async values (use `use` + Suspense, or a library) |
| Avoiding tearing in concurrent rendering            | Imperative widgets (use `useEffect`)           |

## Comparing the three with alternatives

| Hook                    | Closest alternative             | Why choose the hook                         |
|-------------------------|---------------------------------|---------------------------------------------|
| `useId`                 | Counter / `crypto.randomUUID()` | Stable and identical on server and client   |
| `useDebugValue`         | `console.log`                   | Shows in DevTools only when inspected        |
| `useSyncExternalStore`  | `useEffect` + `useState` subscription | No tearing, correct first render, SSR support |

## Practice

:::question Q1. Why is `useId` safe for SSR while a global counter is not?
**Answer:** A counter depends on render order and how many times components rendered, which
differ between server and client, causing hydration mismatches. `useId` derives the id from the
component's position in the tree, which is the same on both sides.
:::

:::question Q2. Can you use `useId` to generate list keys?
**Answer:** No. Keys must come from data so React can track items across reorders, insertions and
deletions. `useId` produces one id per component instance and is called inside the component, too
late to be its key.
:::

:::question Q3. What does `useDebugValue`'s second argument do?
**Answer:** It's a formatting function that React calls **only when** the component is inspected
in React DevTools. It lets you avoid expensive formatting (like date formatting or serialising)
on every render.
:::

:::question Q4. What is tearing?
**Answer:** A visual inconsistency where different parts of the UI show different values of the
same external data in one commit. It can happen in concurrent rendering when an external store
changes while React has paused mid-render. `useSyncExternalStore` prevents it by checking
snapshots before commit and re-rendering synchronously if they changed.
:::

:::question Q5. Why does this cause an infinite loop?
```jsx
useSyncExternalStore(subscribe, () => ({ online: navigator.onLine }));
```
**Answer:** `getSnapshot` returns a new object every time it's called, so React always sees a
"changed" snapshot and re-renders forever. Return a primitive (`navigator.onLine`) or a cached
object that changes only when the data changes.
:::

:::question Q6. Why do Redux and Zustand use useSyncExternalStore instead of useEffect + useState?
**Answer:** The effect-based approach subscribes after paint (stale first render, missed updates
between render and subscribe) and can tear under concurrent rendering. `useSyncExternalStore`
reads synchronously during render, guarantees a consistent snapshot across the tree, handles
subscriptions safely, and supports SSR via `getServerSnapshot`.
:::

:::exercise usePageVisibility
Write `usePageVisibility()` that returns `true` when the tab is visible and `false` when it's
hidden, using `useSyncExternalStore`, SSR-safe.

**Solution**

```jsx
function subscribe(callback) {
  document.addEventListener('visibilitychange', callback);
  return () => document.removeEventListener('visibilitychange', callback);
}

const getSnapshot = () => document.visibilityState === 'visible';
const getServerSnapshot = () => true;

export function usePageVisibility() {
  const visible = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  useDebugValue(visible ? 'visible' : 'hidden');
  return visible;
}

// usage: pause polling when the tab is hidden
function LivePrices() {
  const visible = usePageVisibility();
  useEffect(() => {
    if (!visible) return;
    const id = setInterval(refreshPrices, 5000);
    return () => clearInterval(id);
  }, [visible]);
  return <PriceTable />;
}
```

All functions are module-level and stable; the snapshot is a boolean; the server assumes visible.
:::

:::exercise useLocalStorageValue synced across tabs
Write `useLocalStorageValue(key)` that returns the string stored at `key` and updates when
another tab changes it (`storage` event) or when this tab calls the returned setter.

**Solution**

```jsx
const localListeners = new Set();

function notifyLocal() {
  localListeners.forEach((l) => l());
}

function subscribe(callback) {
  localListeners.add(callback);
  window.addEventListener('storage', callback);    // other tabs
  return () => {
    localListeners.delete(callback);
    window.removeEventListener('storage', callback);
  };
}

export function useLocalStorageValue(key) {
  const value = useSyncExternalStore(
    subscribe,
    () => localStorage.getItem(key),               // strings/null: stable by value
    () => null
  );

  const setValue = useCallback(
    (next) => {
      if (next === null) localStorage.removeItem(key);
      else localStorage.setItem(key, next);
      notifyLocal();                               // 'storage' doesn't fire in this tab
    },
    [key]
  );

  return [value, setValue];
}
```

The `storage` event only fires in **other** tabs, so a local listener set notifies this tab.
Because `getItem` returns strings, the snapshot compares by value and never loops. (Chapter 14
builds a JSON-capable `useLocalStorage`.)
:::

:::exercise Accessible form field component
Create `<Field label hint error>{(props) => <input {...props} />}</Field>` that wires up `id`,
`aria-describedby` and `aria-invalid` using `useId`, supporting any input type via a render
function.

**Solution**

```jsx
function Field({ label, hint, error, children }) {
  const id = useId();
  const inputId = `${id}-input`;
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;

  return (
    <div className="field">
      <label htmlFor={inputId}>{label}</label>
      {children({
        id: inputId,
        'aria-describedby': describedBy,
        'aria-invalid': error ? true : undefined,
      })}
      {hint && <small id={hintId}>{hint}</small>}
      {error && <small id={errorId} role="alert">{error}</small>}
    </div>
  );
}

// <Field label="Email" hint="We never share it" error={errors.email}>
//   {(props) => <input type="email" {...props} />}
// </Field>
```

One `useId` call generates a base id; suffixes create related ids. It works in SSR and for any
number of fields on the page.
:::

:::remember
- `useId()` gives unique, SSR-safe ids for accessibility attributes; never use it for keys.
- The id format is an implementation detail (it changed in 19.1 and 19.2); don't parse it.
- `useDebugValue(value, format?)` labels custom hooks in DevTools; formatting is lazy.
- `useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot?)` reads external stores safely.
- `getSnapshot` must return the same value when nothing changed; keep `subscribe` stable.
- Tearing = different parts of the UI showing different versions of external data.
- Redux, Zustand and most store libraries are built on `useSyncExternalStore`.
:::
