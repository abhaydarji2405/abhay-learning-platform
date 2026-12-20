# Context at Scale

:::goals
- Predict exactly which components re-render when a context value changes
- Memoize provider values so consumers do not re-render for nothing
- Split state and dispatch (and unrelated data) into separate contexts
- Subscribe to just a slice of shared data with selectors and `useSyncExternalStore`
- Compose many providers cleanly and build safe custom context hooks
- Recognize when context is the wrong tool and what to use instead
:::

## Quick refresher: what context is for

:::eli10 The school announcement speaker
Passing props is like passing a note from desk to desk until it reaches the right kid.
Context is the school speaker: the principal says it once and every classroom that has
a speaker hears it. But careful: **every** classroom with a speaker hears **every**
announcement, even ones that are not for them.
:::

Volume 2 covered `createContext`, `useContext` and `use(Context)`. This chapter is about
what happens when an app grows: many consumers, frequent updates, and big values.

```jsx
import { createContext, use, useState } from "react";

const ThemeContext = createContext("light");

export function App() {
  const [theme, setTheme] = useState("light");
  return (
    // React 19: <ThemeContext> works as a provider directly.
    // <ThemeContext.Provider> still works and is common in older code.
    <ThemeContext value={theme}>
      <Toolbar onToggle={() => setTheme(t => (t === "light" ? "dark" : "light"))} />
    </ThemeContext>
  );
}

function Button() {
  const theme = use(ThemeContext); // or useContext(ThemeContext)
  return <button className={theme}>OK</button>;
}
```

## How context re-renders really work

:::eli10 The speaker only cares about "new message or not"
When the provider gets a value, React asks one question: "Is this the very same thing
as last time?" If not, every listener everywhere below gets woken up, even if they only
care about one tiny part of the message.
:::

Rules:

1. When a provider renders, React compares the new `value` with the old one using
   `Object.is`.
2. If different, **every** component below that reads this context re-renders —
   including components inside `memo` wrappers. Context goes "through" `memo`.
3. There is **no partial subscription**. A consumer that only uses `user.name`
   re-renders when `user.cart` changes, because the whole `value` object is new.

```mermaid
flowchart TD
  P["AuthProvider value changes"] --> M["memo Layout - skipped"]
  M --> N["memo Nav - skipped"]
  N --> A["Avatar reads context - re-renders"]
  M --> C["Content - skipped"]
  C --> G["Greeting reads context - re-renders"]
```

The middle components are skipped (they are memoized or receive the same `children`),
but every reader is reached directly.

### The most common bug: a new value object every render

```jsx
function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const login = async creds => setUser(await api.login(creds));
  const logout = () => setUser(null);

  // New object on every render of AuthProvider
  return (
    <AuthContext value={{ user, login, logout }}>
      {children}
    </AuthContext>
  );
}
```

If `AuthProvider`'s parent re-renders for any reason, `{ user, login, logout }` is a
new object and **every** consumer re-renders, even though nothing changed.

```jsx
function AuthProvider({ children }) {
  const [user, setUser] = useState(null);

  const login = useCallback(async creds => setUser(await api.login(creds)), []);
  const logout = useCallback(() => setUser(null), []);

  const value = useMemo(() => ({ user, login, logout }), [user, login, logout]);

  return <AuthContext value={value}>{children}</AuthContext>;
}
```

Now the value only changes when `user` changes.

:::tip React Compiler and provider values
With React Compiler enabled, the inline `{ user, login, logout }` object is memoized
automatically. Without the compiler, always `useMemo` a provider's object value.
:::

:::concept Why `children` matters for providers
Notice that `AuthProvider` receives `children`. When `setUser` runs, `AuthProvider`
re-renders, but `children` is the same element object (created by its parent), so the
tree under it is **not** re-rendered top-down. Only components that actually read
`AuthContext` re-render. If instead the provider rendered `<App />` directly inside
itself, the whole app would re-render on every auth change.
:::

## Splitting contexts

:::eli10 Separate speakers for separate topics
If the school has one speaker for everything, the art class hears football scores. Give
each topic its own channel: one for sports, one for lunch menus. Classes tune in only to
what they care about.
:::

### Split state from dispatch

Components that only **change** data (buttons, forms) do not need to re-render when the
data changes. Put the stable "actions" in their own context.

```jsx
import { createContext, use, useReducer } from "react";

const TodosStateContext = createContext(null);
const TodosDispatchContext = createContext(null);

function todosReducer(state, action) {
  switch (action.type) {
    case "added":
      return [...state, { id: crypto.randomUUID(), text: action.text, done: false }];
    case "toggled":
      return state.map(t => (t.id === action.id ? { ...t, done: !t.done } : t));
    default:
      throw new Error(`Unknown action: ${action.type}`);
  }
}

export function TodosProvider({ children }) {
  const [todos, dispatch] = useReducer(todosReducer, []);
  return (
    <TodosStateContext value={todos}>
      {/* dispatch from useReducer is stable forever */}
      <TodosDispatchContext value={dispatch}>{children}</TodosDispatchContext>
    </TodosStateContext>
  );
}

export const useTodos = () => use(TodosStateContext);
export const useTodosDispatch = () => use(TodosDispatchContext);
```

```jsx
function AddTodo() {
  const dispatch = useTodosDispatch(); // never re-renders when todos change
  const [text, setText] = useState("");
  return (
    <form onSubmit={e => { e.preventDefault(); dispatch({ type: "added", text }); }}>
      <input value={text} onChange={e => setText(e.target.value)} />
    </form>
  );
}
```

### Split by update frequency

Do not mix slow-changing data (current user, theme, feature flags) with fast-changing
data (mouse position, form drafts, a ticking timer) in one context. Each fast update
would re-render all readers of the slow data.

| Context | Changes | Readers |
|---|---|---|
| `ThemeContext` | rarely | many |
| `AuthContext` | on login/logout | many |
| `CartContext` | on add/remove | a few |
| `CursorContext` | 60 times a second | 1–2 — maybe not context at all |

## A safe custom context hook

Always wrap a context in a custom hook. It hides the context object, gives a clear
error when a provider is missing, and is easy to type (see Chapter 12).

```jsx
const CartContext = createContext(null);

export function useCart() {
  const ctx = use(CartContext);
  if (ctx === null) {
    throw new Error("useCart must be used inside <CartProvider>");
  }
  return ctx;
}
```

:::warning Default values hide bugs
If you pass a "real-looking" default to `createContext({ items: [], add: () => {} })`,
forgetting the provider gives you a silent no-op `add` function. Using `null` plus the
throwing hook turns that mistake into an obvious error.
:::

## Selectors: reading only a slice

:::eli10 A radio with a filter
Instead of hearing every announcement, you give your radio a filter: "only beep if the
lunch menu changes". Now you only wake up for news you care about.
:::

React's built-in context has no selector API. If 200 components read a big
`StoreContext` and each needs a different field, they all re-render on any change.
Three ways out:

### Option 1: the `use-context-selector` library

The community library `use-context-selector` provides its own `createContext` and a
`useContextSelector(Ctx, selector)` hook. A component re-renders only when its selected
value changes.

```jsx
import { createContext, useContextSelector } from "use-context-selector";

const StoreContext = createContext(null);

function CartCount() {
  const count = useContextSelector(StoreContext, s => s.cart.length);
  return <span>{count}</span>;
}
```

It works, but it is a third-party workaround around React internals. Many teams prefer
option 2 today.

### Option 2: context holds a store, components subscribe with `useSyncExternalStore`

Put a **stable store object** in context (it never changes, so context never triggers
re-renders). Components subscribe to the store and select slices. This is exactly how
React Redux and Zustand work internally.

```jsx
import { createContext, use, useRef, useSyncExternalStore } from "react";

function createStore(initialState) {
  let state = initialState;
  const listeners = new Set();
  return {
    getState: () => state,
    setState(updater) {
      state = typeof updater === "function" ? updater(state) : updater;
      listeners.forEach(l => l());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const StoreContext = createContext(null);

export function StoreProvider({ initialState, children }) {
  const storeRef = useRef(null);
  if (storeRef.current === null) storeRef.current = createStore(initialState);
  return <StoreContext value={storeRef.current}>{children}</StoreContext>;
}

export function useStore(selector) {
  const store = use(StoreContext);
  return useSyncExternalStore(
    store.subscribe,
    () => selector(store.getState()),
    () => selector(store.getState()) // server snapshot for SSR
  );
}

export function useSetStore() {
  return use(StoreContext).setState;
}
```

```jsx
function CartCount() {
  const count = useStore(s => s.cart.length); // re-renders only when count changes
  return <span>{count}</span>;
}

function UserName() {
  const name = useStore(s => s.user.name);
  return <b>{name}</b>;
}
```

:::warning Selectors must return stable values
`useSyncExternalStore` compares snapshots with `Object.is`. A selector like
`s => s.cart.filter(i => i.onSale)` returns a **new array every call**, which causes an
infinite re-render loop (React warns: "The result of getSnapshot should be cached").
Return primitives or existing references, or memoize derived data (Reselect-style).
:::

:::concept Why stores beat context for hot data
Context propagation is "push everything to every reader". A store with
`useSyncExternalStore` is "each reader asks for its own slice and is notified only when
that slice changes". The context only delivers the **store reference** (which never
changes), so context itself never re-renders anyone. `useSyncExternalStore` also makes
the read safe for concurrent rendering (no "tearing", see Chapter 7).
:::

### Option 3: use a state library

Zustand, Jotai, Redux Toolkit (Volume 4) and TanStack Query (Chapter 8) all give
selective subscriptions out of the box. If you are writing option 2 by hand for a big
app, a small library is usually the better choice.

## Compound providers: composing many contexts

Real apps end up with a "pyramid of doom":

```jsx
<QueryClientProvider client={queryClient}>
  <ThemeProvider>
    <AuthProvider>
      <FeatureFlagsProvider>
        <ToastProvider>
          <App />
        </ToastProvider>
      </FeatureFlagsProvider>
    </AuthProvider>
  </ThemeProvider>
</QueryClientProvider>
```

Keep it readable by grouping providers into one `AppProviders` component. Order
matters: a provider can only use contexts from providers **above** it (for example
`FeatureFlagsProvider` may need `useAuth()`).

```jsx
export function AppProviders({ children }) {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AuthProvider>
          <FeatureFlagsProvider>
            <ToastProvider>{children}</ToastProvider>
          </FeatureFlagsProvider>
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
```

Or compose them with a tiny helper:

```jsx
function composeProviders(...providers) {
  return function Composed({ children }) {
    return providers.reduceRight((acc, Provider) => <Provider>{acc}</Provider>, children);
  };
}

const AppProviders = composeProviders(ThemeProvider, AuthProvider, ToastProvider);
```

:::tip Put providers as low as possible
A `WizardProvider` used only on the checkout page should wrap the checkout page, not the
whole app. Lower providers mean fewer consumers, simpler tests and state that resets
when you leave the page.
:::

### Scoped (nested) providers

The nearest provider wins. This lets you override values for a subtree:

```jsx
<ThemeContext value="dark">
  <Page />
  <ThemeContext value="light">
    <Preview /> {/* reads "light" */}
  </ThemeContext>
</ThemeContext>
```

Compound components (Chapter 6) use the same idea: each `<Tabs>` has its own provider,
so two tab groups on a page never share state.

## When context is the wrong tool

:::eli10 Don't use the school speaker to whisper
If only the kid at the next desk needs the note, just pass it. And if a message changes
every second, don't blast it on the speaker; give the few who care their own walkie-talkie.
:::

| Situation | Better choice |
|---|---|
| Data passes through only 1–2 levels | Plain props |
| Props drilled only to reach a deep child | Composition: pass `children` or elements as props |
| Server data (lists, details, caching) | TanStack Query / SWR / RSC |
| Large, frequently-updated global state | Redux Toolkit, Zustand, Jotai |
| Very high-frequency values (scroll, pointer) | Local state, refs, or a subscription store |
| URL-shaped state (filters, page, tab) | The URL (search params) |
| Form field values | Local state or React Hook Form |

### Composition instead of context

Prop drilling often disappears when you pass **elements** instead of data:

```jsx
// Drilling: Page -> Layout -> Header -> UserMenu all receive `user`
<Layout user={user} />

// Composition: Page builds the piece that needs `user` and passes it down
<Layout header={<Header userMenu={<UserMenu user={user} />} />} />
```

`Layout` and `Header` no longer know about `user` at all.

:::warning Context is not a state manager
Context is a **transport** mechanism: it moves a value down the tree. The state still
lives in `useState`/`useReducer` in the provider. It has no devtools, no middleware, no
selectors, and no built-in caching. That is fine for theme and auth; it hurts for a
large, busy app state.
:::

## Practice

:::question Q1. A component is wrapped in `memo`. Can a context change still re-render it?
**Answer:** Yes. `memo` only compares props coming from the parent. If the component
itself reads a context (with `useContext` or `use`), a change in that context value
re-renders it regardless of `memo`.
:::

:::question Q2. Why is `value={{ user, logout }}` on a provider a performance risk?
**Answer:** The object literal is a new reference on every render of the provider. React
compares the value with `Object.is`, sees "changed", and re-renders every consumer, even
if `user` and `logout` are the same. Memoize the object with `useMemo` (and the
functions with `useCallback`), or rely on React Compiler.
:::

:::question Q3. Why split state and dispatch into two contexts?
**Answer:** Components that only dispatch actions (buttons, forms) do not need the data.
`dispatch` from `useReducer` never changes identity, so a dispatch-only context never
triggers re-renders. Those components stop re-rendering every time the state changes.
:::

:::question Q4. What does `useSyncExternalStore` give you that context does not?
**Answer:** Selective subscription. Each component subscribes to a store and selects
only the slice it needs; it re-renders only when that slice changes by `Object.is`. It
also gives tear-free reads during concurrent rendering and supports a server snapshot for
SSR. Context always re-renders all readers when the value changes.
:::

:::question Q5. What happens with this selector, and why?
```jsx
const sale = useStore(s => s.items.filter(i => i.onSale));
```
**Answer:** `filter` returns a new array on every call, so `getSnapshot` never returns
the same value twice. React detects this, warns that the snapshot should be cached, and
can loop into "Maximum update depth exceeded". Select stable data (`s => s.items`) and
derive with `useMemo`, or use a memoized selector.
:::

:::question Q6. Two `<Tabs>` groups are on one page. How do they keep separate state?
**Answer:** Each `<Tabs>` renders its own provider. Consumers read the **nearest**
provider above them, so each tab group's children only see their own group's state.
:::

:::question Q7. Name three cases where context is the wrong choice.
**Answer:** (1) Server data that needs caching and refetching — use TanStack Query or
RSC. (2) Very frequently changing values read by many components — use a store with
selectors. (3) Data that only travels one or two levels — use props or composition.
Also: URL state belongs in the URL.
:::

:::exercise Build a split Counter context
Create a `CounterProvider` with two contexts: one for `count` and one for an `actions`
object with `increment` and `reset`. A `Controls` component that uses only actions must
not re-render when the count changes.

**Solution**

```jsx
import { createContext, use, useMemo, useState } from "react";

const CountContext = createContext(null);
const ActionsContext = createContext(null);

export function CounterProvider({ children }) {
  const [count, setCount] = useState(0);
  const actions = useMemo(
    () => ({
      increment: () => setCount(c => c + 1),
      reset: () => setCount(0),
    }),
    [] // setCount is stable, so actions never change
  );
  return (
    <ActionsContext value={actions}>
      <CountContext value={count}>{children}</CountContext>
    </ActionsContext>
  );
}

export function useCount() {
  const c = use(CountContext);
  if (c === null) throw new Error("useCount needs <CounterProvider>");
  return c;
}

export function useCounterActions() {
  const a = use(ActionsContext);
  if (a === null) throw new Error("useCounterActions needs <CounterProvider>");
  return a;
}

function Display() {
  return <h1>{useCount()}</h1>;
}

function Controls() {
  const { increment, reset } = useCounterActions();
  console.log("Controls render"); // logs only once
  return (
    <>
      <button onClick={increment}>+1</button>
      <button onClick={reset}>Reset</button>
    </>
  );
}
```

Why it works: `actions` is created once, so `ActionsContext` never changes, and
`Controls` is rendered via `children`, so the provider's re-render does not reach it.
:::

:::exercise A tiny selector store
Using the `createStore` and `useStore` pattern from this chapter, build a store with
`{ user: { name: "Ana" }, notifications: 0 }`. Write `Bell` (shows notifications) and
`Hello` (shows the name). Clicking a button adds a notification. Prove that `Hello`
does not re-render.

**Solution**

```jsx
function Hello() {
  const name = useStore(s => s.user.name);
  console.log("Hello render");
  return <p>Hello {name}</p>;
}

function Bell() {
  const n = useStore(s => s.notifications);
  const set = useSetStore();
  return (
    <button onClick={() => set(s => ({ ...s, notifications: s.notifications + 1 }))}>
      Alerts: {n}
    </button>
  );
}

export function Demo() {
  return (
    <StoreProvider initialState={{ user: { name: "Ana" }, notifications: 0 }}>
      <Hello />
      <Bell />
    </StoreProvider>
  );
}
```

Why it works: after a click, the new state keeps the same `user` object (spread copies
the reference), so `s.user.name` is still `"Ana"`. `useSyncExternalStore` sees an equal
snapshot for `Hello` and skips it; only `Bell` re-renders.
:::

:::exercise Remove the drilling with composition
`Page` passes `cartCount` through `Layout` and `TopBar` only so `CartBadge` can show it.
Remove the drilling without context.

```jsx
function Page({ cartCount }) { return <Layout cartCount={cartCount} />; }
function Layout({ cartCount }) { return <TopBar cartCount={cartCount} />; }
function TopBar({ cartCount }) { return <nav><CartBadge count={cartCount} /></nav>; }
```

**Solution**

```jsx
function Page({ cartCount }) {
  return <Layout topBar={<TopBar badge={<CartBadge count={cartCount} />} />} />;
}
function Layout({ topBar }) { return <div className="layout">{topBar}</div>; }
function TopBar({ badge }) { return <nav>{badge}</nav>; }
```

Why it works: the component that owns the data builds the element that needs it.
Intermediate components only place "slots" and know nothing about cart data.
:::

:::remember
- A context change re-renders every reader below the provider, straight through `memo`.
- Context compares `value` with `Object.is`; memoize object values.
- Providers should accept `children` so their own re-render does not cascade.
- Split contexts: state vs dispatch, and slow vs fast data.
- Wrap each context in a custom hook that throws without a provider.
- For selective subscriptions, put a stable store in context and read slices with
  `useSyncExternalStore` (or use Redux, Zustand, Jotai).
- Context is transport, not a state manager; prefer props, composition, the URL or a
  server-cache library when they fit.
:::
