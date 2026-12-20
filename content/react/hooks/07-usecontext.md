# useContext: Sharing Data Without Prop Drilling

:::goals
- Understand prop drilling and how context removes it
- Create a context, provide a value and read it with `useContext`
- Use React 19's `<MyContext value={...}>` and know the older `.Provider` form
- Understand default values, nested providers and overriding
- Update context from deep children
- Keep context fast: memoised values, split contexts, state/dispatch separation
- Choose between props, context, Redux and other stores
- Know the React 19 `use(Context)` alternative
:::

## The problem: prop drilling

:::eli10 Passing a note down a long row of desks
You sit at the front of the class and want to give a note to a kid at the very back. Without
context, you pass it to the kid behind you, who passes it to the next kid, and so on. Every kid in
between has to hold the note even though they don't care about it. That's **prop drilling**.

Context is like the school loudspeaker. You announce the message once, and any kid who is
listening can hear it directly, no matter where they sit.
:::

```jsx
// ❌ theme passes through components that don't use it
function App() {
  const [theme, setTheme] = useState('light');
  return <Layout theme={theme} />;
}
function Layout({ theme }) {
  return <Sidebar theme={theme} />;      // doesn't care about theme
}
function Sidebar({ theme }) {
  return <Menu theme={theme} />;         // doesn't care either
}
function Menu({ theme }) {
  return <div className={theme}>…</div>; // finally used here
}
```

Prop drilling isn't always bad. Two or three levels of explicit props are easy to follow. It
becomes painful when many intermediate components forward props they don't use, or when many
distant components need the same data (theme, current user, locale, feature flags).

## The three steps

```jsx
// 1. Create the context (usually in its own file)
import { createContext, useContext, useState } from 'react';

export const ThemeContext = createContext('light');   // 'light' = default value

// 2. Provide a value high in the tree (React 19 syntax)
function App() {
  const [theme, setTheme] = useState('light');
  return (
    <ThemeContext value={theme}>
      <Layout />
      <button onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}>
        Toggle theme
      </button>
    </ThemeContext>
  );
}

// 3. Read it anywhere below
function Menu() {
  const theme = useContext(ThemeContext);
  return <div className={theme}>…</div>;
}
```

## Signatures

```jsx
const SomeContext = createContext(defaultValue);
const value = useContext(SomeContext);
```

| Part                     | What it is                                                          |
|--------------------------|---------------------------------------------------------------------|
| `createContext(default)` | Creates a context object. `default` is used when no provider is above |
| `<SomeContext value={v}>`| React 19: provides `v` to everything inside                         |
| `<SomeContext.Provider value={v}>` | Older form; still works in 19, planned for deprecation    |
| `<SomeContext.Consumer>` | Legacy render-prop reader: `{(v) => ...}`                           |
| `useContext(SomeContext)`| Returns the value from the **nearest provider above** this component |

:::note React 19 change
Since React 19 you can render the context itself as the provider: `<ThemeContext value="dark">`.
`<ThemeContext.Provider>` still works and you will see it in most existing code. A codemod
migrates it. Use whichever your React version supports; the behaviour is the same.
:::

## Default values

The default value is used **only** when there is **no provider** above the component. It is
**not** used when a provider passes `undefined`.

```jsx
const LocaleContext = createContext('en');

function Label() {
  return <span>{useContext(LocaleContext)}</span>;
}

<Label />                                           // → en  (no provider)
<LocaleContext value="fr"><Label /></LocaleContext> // → fr
<LocaleContext value={undefined}><Label /></LocaleContext> // → undefined (not 'en'!)
```

:::tip Use null as the default and throw a helpful error
For contexts that **require** a provider (auth, a store, a form), make the default `null` and
wrap `useContext` in a custom hook that throws when it's missing. You'll catch "forgot the
provider" bugs immediately.

```jsx
const AuthContext = createContext(null);

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (ctx === null) {
    throw new Error('useAuth must be used inside <AuthProvider>');
  }
  return ctx;
}
```
:::

## Nested providers and overriding

`useContext` looks **up** the tree for the closest provider. A nearer provider overrides a farther
one, only for its subtree.

```jsx
function Page() {
  return (
    <ThemeContext value="dark">
      <Header />                   {/* dark */}
      <ThemeContext value="light">
        <PromoBanner />            {/* light: nearest provider wins */}
      </ThemeContext>
      <Footer />                   {/* dark */}
    </ThemeContext>
  );
}
```

A neat use: **accumulating** values. Each section increases the heading level by reading the
parent level and providing level + 1.

```jsx
const LevelContext = createContext(1);

function Section({ children }) {
  const level = useContext(LevelContext);
  return (
    <section>
      <LevelContext value={level + 1}>{children}</LevelContext>
    </section>
  );
}

function Heading({ children }) {
  const level = useContext(LevelContext);
  const Tag = `h${Math.min(level, 6)}`;
  return <Tag>{children}</Tag>;
}

// <Section><Heading>Title</Heading>       → h2
//   <Section><Heading>Sub</Heading>       → h3
//   </Section>
// </Section>
```

:::warning useContext only looks above, never at its own component
A component's own provider doesn't affect its own `useContext` call. In
`function A() { const v = useContext(C); return <C value="x">...</C>; }`, `v` comes from a provider
**above** `A`, not from the one `A` renders.
:::

## Updating context from children

Context passes **values**, and a function is a value. Provide both the data and a way to change it.

```jsx
const ThemeContext = createContext(null);

export function ThemeProvider({ children }) {
  const [theme, setTheme] = useState('light');
  const toggleTheme = useCallback(
    () => setTheme((t) => (t === 'light' ? 'dark' : 'light')),
    []
  );
  const value = useMemo(() => ({ theme, toggleTheme }), [theme, toggleTheme]);

  return <ThemeContext value={value}>{children}</ThemeContext>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside <ThemeProvider>');
  return ctx;
}

// anywhere deep in the tree
function ThemeSwitch() {
  const { theme, toggleTheme } = useTheme();
  return <button onClick={toggleTheme}>Current: {theme}</button>;
}
```

The **Provider component + custom hook** pattern is the standard shape for every context you
write. It hides the context object, gives a clear error and a single import.

## Real-world example: authentication

```jsx
const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [status, setStatus] = useState('checking');   // checking | authed | guest

  useEffect(() => {
    let ignore = false;
    fetch('/api/me')
      .then((r) => (r.ok ? r.json() : null))
      .then((u) => {
        if (ignore) return;
        setUser(u);
        setStatus(u ? 'authed' : 'guest');
      });
    return () => { ignore = true; };
  }, []);

  const login = useCallback(async (email, password) => {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (!res.ok) throw new Error('Invalid credentials');
    const u = await res.json();
    setUser(u);
    setStatus('authed');
  }, []);

  const logout = useCallback(async () => {
    await fetch('/api/logout', { method: 'POST' });
    setUser(null);
    setStatus('guest');
  }, []);

  const value = useMemo(
    () => ({ user, status, login, logout }),
    [user, status, login, logout]
  );

  return <AuthContext value={value}>{children}</AuthContext>;
}

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be inside <AuthProvider>');
  return ctx;
};

function RequireAuth({ children }) {
  const { status } = useAuth();
  if (status === 'checking') return <Spinner />;
  if (status === 'guest') return <LoginPage />;
  return children;
}
```

## How context works under the hood

:::concept Propagation, not subscription
- `createContext` returns an object `{ _currentValue, Provider, Consumer }`. In React 19 the
  context object itself can be rendered as a provider.
- While rendering, React keeps a **stack** of provider values. Entering a provider pushes its
  value; leaving pops it. `useContext` reads the current value from that stack, which is why it
  finds the **nearest** provider.
- `useContext` also records a **dependency** on the context in the reading fiber
  (`fiber.dependencies`).
- When a provider renders with a new value (compared with `Object.is`), React walks down its
  subtree looking for fibers that depend on that context and marks them for update, **even if a
  parent in between bailed out** (for example with `React.memo`).

So: every consumer re-renders when the provider's `value` changes identity, regardless of which
part of the value it uses. There's no built-in "selector".
:::

## Performance

### Problem 1: a new value object every render

```jsx
// ❌ { user, logout } is a new object whenever App renders for ANY reason
function App() {
  const [user, setUser] = useState(null);
  const [count, setCount] = useState(0);   // unrelated state
  return (
    <AuthContext value={{ user, logout: () => setUser(null) }}>
      <Dashboard />
    </AuthContext>
  );
}
```

Clicking anything that changes `count` creates a new context value, so **every** `useAuth()`
consumer re-renders. Fix: memoise the value (`useMemo`) and the functions (`useCallback`), as in
the `ThemeProvider` above. With the React Compiler (Chapter 9) this memoisation happens
automatically.

### Problem 2: one big context

Every consumer re-renders when **any** field changes. A component that reads only `theme`
re-renders when `user` changes. Split contexts by how often they change and who reads them:

```jsx
<AuthContext value={auth}>
  <ThemeContext value={theme}>
    <LocaleContext value={locale}>
      <App />
    </LocaleContext>
  </ThemeContext>
</AuthContext>
```

### Problem 3: state and dispatch together

Components that only **dispatch** (buttons) don't need to re-render when state changes. Put the
stable updater in a separate context:

```jsx
const TodosStateContext = createContext(null);
const TodosDispatchContext = createContext(null);

function TodosProvider({ children }) {
  const [todos, dispatch] = useReducer(todosReducer, []);
  return (
    <TodosStateContext value={todos}>
      <TodosDispatchContext value={dispatch}>   {/* dispatch never changes */}
        {children}
      </TodosDispatchContext>
    </TodosStateContext>
  );
}

function AddTodoButton() {
  const dispatch = useContext(TodosDispatchContext);   // never re-renders on todo changes
  return <button onClick={() => dispatch({ type: 'added', text: 'New' })}>Add</button>;
}
```

### Problem 4: the provider's children re-render anyway?

Good news: if the provider component's **children are passed as `children`**, they are created by
the provider's parent, so when the provider's own state changes, React can skip them unless
they consume the context. This is why the `ThemeProvider({ children })` pattern is efficient.

```jsx
// ✅ <Page /> element is created in App, not inside ThemeProvider.
//    When ThemeProvider's state changes, Page itself is not re-rendered,
//    only components inside it that call useTheme().
<ThemeProvider>
  <Page />
</ThemeProvider>
```

:::tip When context is too slow
Context is great for **low-frequency** updates (theme, user, locale). For high-frequency,
fine-grained state (a big form, a spreadsheet, live data), use a store with **selectors**:
Redux (`useSelector`), Zustand, Jotai, or your own store with `useSyncExternalStore`
(Chapter 11). Selectors let a component re-render only when the slice it reads changes.
:::

## Context vs props vs Redux

| Need                                                 | Best tool                          |
|------------------------------------------------------|------------------------------------|
| Pass data 1–3 levels                                 | Props                              |
| Avoid drilling layout components                     | Composition: pass `children` or elements as props |
| Rarely changing global values (theme, locale, user)  | Context                            |
| Scoped shared state for one feature (a wizard)       | Context + `useReducer`             |
| Large, frequently updated global client state, devtools, middleware | Redux Toolkit / Zustand (Volume 4) |
| Server data (lists, details, caching)                | TanStack Query / framework loaders |

:::tip Try composition before context
Often drilling disappears if you pass **elements** instead of data:

```jsx
// Instead of <Layout user={user} /> → <Header user={user} /> → <Avatar user={user} />
<Layout header={<Header avatar={<Avatar user={user} />} />} />
```

`Layout` and `Header` no longer need to know about `user` at all.
:::

## The `use(Context)` alternative (React 19)

React 19's `use` API can read context too. Unlike `useContext`, it can be called **inside
conditions and loops**.

```jsx
import { use } from 'react';

function Banner({ show }) {
  if (!show) return null;
  const theme = use(ThemeContext);     // ✅ allowed after an early return
  return <div className={theme}>Sale!</div>;
}
```

| Feature                             | `useContext(Ctx)` | `use(Ctx)`              |
|-------------------------------------|-------------------|-------------------------|
| Reads nearest provider              | Yes               | Yes                     |
| Can be called conditionally         | No                | **Yes**                 |
| Also reads promises                 | No                | Yes (Chapter 12)        |
| Available                           | React 16.8+       | React 19+               |

Use `useContext` for most code (it's familiar). Use `use` when a condition or early return makes
it cleaner.

## Common mistakes

:::warning useContext pitfalls
1. **No provider above the component** → you silently get the default value. Use a `null`
   default and a throwing custom hook.
2. **Provider below the consumer** (or in a sibling) → the consumer can't see it.
3. **New `value` object every render** → all consumers re-render. Memoise or use the Compiler.
4. **One giant context** → every update re-renders everything. Split it.
5. **Duplicate module instances** (e.g. two copies of a package, or importing the context from
   different paths in a monorepo) → two different context objects; the provider and consumer
   don't match.
6. **Using context for high-frequency state** (mouse position, form keystrokes) → slow.
7. **Expecting `React.memo` to block context updates**. It doesn't; consumers always update.
:::

## When to use, when not to

| Use context for...                                    | Avoid context for...                          |
|-------------------------------------------------------|-----------------------------------------------|
| Theme, locale, current user, permissions              | Data only one or two children need            |
| Dependency injection (API client, feature flags)      | Rapidly changing values read by many components |
| Compound components (`<Tabs>` + `<Tab>`)              | Server cache (use a query library)            |
| Scoped feature state with `useReducer`                | Replacing all props "to be clean"             |

## Practice

:::question Q1. What does `<Label />` render?
```jsx
const C = createContext('A');
function Label() { return useContext(C); }
<C value="B">
  <C value="C"><Label /></C>
  <Label />
</C>
```
**Answer:** `C` then `B`. Each `Label` reads the **nearest** provider above it: the first is
inside the inner provider (`'C'`), the second only inside the outer one (`'B'`).
:::

:::question Q2. When is the default value of a context used?
**Answer:** Only when there is no matching provider anywhere above the component. If a provider
exists but passes `undefined`, the consumer gets `undefined`, not the default.
:::

:::question Q3. Does `React.memo` stop a component from re-rendering when its context changes?
**Answer:** No. `React.memo` only compares props. Context changes are propagated directly to
consuming fibers, bypassing memo bail-outs of parents and of the component itself.
:::

:::question Q4. Why split state and dispatch into separate contexts?
**Answer:** `dispatch` from `useReducer` is stable, so a context holding only `dispatch` never
changes value. Components that only send actions (buttons, forms) read that context and never
re-render when the state changes. Components that read state use the other context.
:::

:::question Q5. What's the difference between `useContext` and `use` for context?
**Answer:** Both read the nearest provider value. `use` (React 19) may be called conditionally,
in loops and after early returns, and it can also unwrap promises. `useContext` must follow the
Rules of Hooks.
:::

:::question Q6. Why is a new object as the provider value a performance problem?
**Answer:** React compares the provider's value with `Object.is`. A new object every render is
never equal, so every consumer re-renders whenever the provider's component renders, even if the
data inside didn't change. Memoise it with `useMemo`.
:::

:::question Q7. Your context works in one part of a monorepo app but not another. Why?
**Answer:** Probably two different context objects: the module that calls `createContext` is
loaded twice (duplicate package versions or different import paths/bundles). The provider and the
consumer must use the exact same context object.
:::

:::exercise Build a Toast notification system
Create `ToastProvider` and `useToast()` so any component can call `toast.show('Saved!')`. Toasts
disappear after 3 seconds. Components that only show toasts should not re-render when the list
changes.

**Solution**

```jsx
const ToastListContext = createContext([]);
const ToastApiContext = createContext(null);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const api = useMemo(() => ({
    show(message) {
      const id = crypto.randomUUID();
      setToasts((t) => [...t, { id, message }]);
      setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3000);
    },
    dismiss(id) {
      setToasts((t) => t.filter((x) => x.id !== id));
    },
  }), []);

  return (
    <ToastApiContext value={api}>
      <ToastListContext value={toasts}>
        {children}
        <ToastViewport />
      </ToastListContext>
    </ToastApiContext>
  );
}

export function useToast() {
  const api = useContext(ToastApiContext);
  if (!api) throw new Error('useToast must be inside <ToastProvider>');
  return api;
}

function ToastViewport() {
  const toasts = useContext(ToastListContext);
  const { dismiss } = useToast();
  return (
    <div role="status" aria-live="polite" className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className="toast" onClick={() => dismiss(t.id)}>{t.message}</div>
      ))}
    </div>
  );
}

// usage
function SaveButton() {
  const toast = useToast();
  return <button onClick={() => toast.show('Saved!')}>Save</button>;
}
```

The API object is memoised once (setters are stable), and lives in its own context, so
`SaveButton` never re-renders when toasts are added or removed.
:::

:::exercise Compound Tabs with context
Build `<Tabs defaultValue="a">` with `<Tabs.List>`, `<Tabs.Trigger value="a">` and
`<Tabs.Panel value="a">`, sharing the active tab through context.

**Solution**

```jsx
const TabsContext = createContext(null);

function useTabs() {
  const ctx = useContext(TabsContext);
  if (!ctx) throw new Error('Tabs.* must be used inside <Tabs>');
  return ctx;
}

function Tabs({ defaultValue, children }) {
  const [value, setValue] = useState(defaultValue);
  const ctx = useMemo(() => ({ value, setValue }), [value]);
  return <TabsContext value={ctx}><div className="tabs">{children}</div></TabsContext>;
}

Tabs.List = function List({ children }) {
  return <div role="tablist">{children}</div>;
};

Tabs.Trigger = function Trigger({ value, children }) {
  const { value: active, setValue } = useTabs();
  return (
    <button role="tab" aria-selected={active === value} onClick={() => setValue(value)}>
      {children}
    </button>
  );
};

Tabs.Panel = function Panel({ value, children }) {
  const { value: active } = useTabs();
  return active === value ? <div role="tabpanel">{children}</div> : null;
};

// <Tabs defaultValue="a">
//   <Tabs.List>
//     <Tabs.Trigger value="a">Account</Tabs.Trigger>
//     <Tabs.Trigger value="b">Billing</Tabs.Trigger>
//   </Tabs.List>
//   <Tabs.Panel value="a">Account settings</Tabs.Panel>
//   <Tabs.Panel value="b">Billing settings</Tabs.Panel>
// </Tabs>
```

Context lets the pieces talk without the user wiring props between them, which is the core of the
compound component pattern (covered more in Volume 3).
:::

:::exercise Fix the slow provider
Every keystroke in the search box re-renders the whole app. Fix it.

```jsx
function App() {
  const [user, setUser] = useState(null);
  const [search, setSearch] = useState('');
  return (
    <AppContext.Provider value={{ user, setUser, search, setSearch }}>
      <Header />
      <Sidebar />
      <Results />
    </AppContext.Provider>
  );
}
```

**Solution**

```jsx
const UserContext = createContext(null);
const SearchContext = createContext(null);

function UserProvider({ children }) {
  const [user, setUser] = useState(null);
  const value = useMemo(() => ({ user, setUser }), [user]);
  return <UserContext value={value}>{children}</UserContext>;
}

function SearchProvider({ children }) {
  const [search, setSearch] = useState('');
  const value = useMemo(() => ({ search, setSearch }), [search]);
  return <SearchContext value={value}>{children}</SearchContext>;
}

function App() {
  return (
    <UserProvider>
      <SearchProvider>
        <Header />
        <Sidebar />
        <Results />
      </SearchProvider>
    </UserProvider>
  );
}
```

Splitting by concern means only components that call `useContext(SearchContext)` re-render on
keystrokes. Moving state into provider components that receive `children` means `Header`,
`Sidebar` and `Results` elements aren't recreated when search changes, so non-consumers skip
rendering.
:::

:::remember
- Context shares values with any depth of children without prop drilling.
- `createContext(default)` → provide with `<Ctx value={v}>` (React 19) or `<Ctx.Provider>` → read
  with `useContext(Ctx)`.
- The nearest provider above wins; the default is used only with no provider at all.
- Wrap each context in a Provider component and a `useX()` hook that throws if missing.
- All consumers re-render when the value changes identity: memoise and split contexts.
- Context is for low-frequency, widely needed data; use a store with selectors for hot state.
- `use(Context)` in React 19 can be called conditionally.
:::
