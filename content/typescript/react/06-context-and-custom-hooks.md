# Context and Custom Hooks

:::goals
- Create a context that cannot be used by accident without its provider
- Type custom hooks: tuples, objects, generics and overloads
- Combine context with a reducer
- Write reusable hooks such as `useLocalStorage`, `useDebounce` and `useAsync`
- Keep literal types and avoid needless renders
:::

## Typing context

:::eli10 The school radio
One person speaks into the microphone, and every classroom hears it. But a room without a loudspeaker hears nothing. If you are in such a room, somebody should tell you "there is no loudspeaker here", or you will wait forever.
:::

`createContext` needs a default value, and that value is what a component gets **without a provider**. Usually there is no sensible one. The clean solution is `null` plus a hook that checks:

```tsx
import { createContext, use, useState, type ReactNode } from "react";

type Theme = "light" | "dark";
type ThemeContextValue = { theme: Theme; toggle: () => void };

const ThemeContext = createContext<ThemeContextValue | null>(null);

function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>("light");
  const toggle = () => setTheme((t) => (t === "light" ? "dark" : "light"));
  return <ThemeContext value={{ theme, toggle }}>{children}</ThemeContext>;
}

function useTheme(): ThemeContextValue {
  const value = use(ThemeContext);
  if (value === null) throw new Error("useTheme must be used inside <ThemeProvider>");
  return value;
}

function ThemeButton() {
  const { theme, toggle } = useTheme(); // no null check needed here
  return <button onClick={toggle}>Theme: {theme}</button>;
}

export default function App() {
  return (
    <ThemeProvider>
      <ThemeButton />
    </ThemeProvider>
  );
}
```

- The check stands in **one** place. All components get the clean type.
- In React 19 you can write `<ThemeContext value={…}>`; `.Provider` is no longer required. `use(Context)` does the same as `useContext(Context)`, and may also be called inside conditions.
- Export the provider and the hook, and keep the context itself private.

:::warning Avoid the fake default
`createContext({} as ThemeContextValue)` compiles. Without a provider, `toggle` is `undefined` and the app crashes somewhere far away with a message that helps nobody.
:::

### A helper for many contexts

```tsx
import { createContext, use } from "react";

function createStrictContext<T>(name: string) {
  const Context = createContext<T | null>(null);
  function useStrictContext(): T {
    const value = use(Context);
    if (value === null) throw new Error(`Missing provider for ${name}`);
    return value;
  }
  return [Context, useStrictContext] as const; // a tuple, not an array of a union
}

type User = { name: string };
const [UserContext, useUser] = createStrictContext<User>("User");
//                  ^? const useUser: () => User

const Hello = () => <p>Hello {useUser().name}</p>;

export default function App() {
  return (
    <UserContext value={{ name: "Ana" }}>
      <Hello />
    </UserContext>
  );
}
```

## Context with a reducer

Put state and `dispatch` into **two** contexts. Components that only send actions are then not rendered again on each change:

```tsx
import { createContext, use, useReducer, type Dispatch, type ReactNode } from "react";

type Todo = { id: number; text: string; done: boolean };
type Action = { type: "added"; text: string } | { type: "toggled"; id: number };

function reducer(todos: Todo[], action: Action): Todo[] {
  switch (action.type) {
    case "added":
      return [...todos, { id: todos.length + 1, text: action.text, done: false }];
    case "toggled":
      return todos.map((t) => (t.id === action.id ? { ...t, done: !t.done } : t));
  }
}

const TodosContext = createContext<readonly Todo[] | null>(null);
const DispatchContext = createContext<Dispatch<Action> | null>(null);

function required<T>(value: T | null): T {
  if (value === null) throw new Error("Wrap the app in <TodosProvider>");
  return value;
}
const useTodos = () => required(use(TodosContext));
const useTodosDispatch = () => required(use(DispatchContext));

function TodosProvider({ children }: { children: ReactNode }) {
  const [todos, dispatch] = useReducer(reducer, []);
  return (
    <TodosContext value={todos}>
      <DispatchContext value={dispatch}>{children}</DispatchContext>
    </TodosContext>
  );
}

function AddButton() {
  const dispatch = useTodosDispatch();
  return (
    <button onClick={() => dispatch({ type: "added", text: "Learn context" })}>Add</button>
  );
}
function List() {
  const todos = useTodos();
  const dispatch = useTodosDispatch();
  return (
    <ul>
      {todos.map((t) => (
        <li key={t.id} onClick={() => dispatch({ type: "toggled", id: t.id })}>
          {t.done ? "☑" : "☐"} {t.text}
        </li>
      ))}
    </ul>
  );
}
export default function App() {
  return (
    <TodosProvider>
      <AddButton />
      <List />
    </TodosProvider>
  );
}
```

`readonly Todo[]` tells every consumer: look, but change it only through an action.

## Custom hooks

:::eli10 A recipe card
You make pancakes the same way each time. So you write a card: what goes in, what comes out. A custom hook is a recipe card for React logic, and its types are the "in" and the "out".
:::

### What to return: a tuple or an object?

```tsx
import { useState } from "react";

function useToggleArray(start = false) {
  const [on, setOn] = useState(start);
  return [on, () => setOn((v) => !v)];
}
function useToggle(start = false) {
  const [on, setOn] = useState(start);
  return [on, () => setOn((v) => !v)] as const;
}

export default function App() {
  const [a, flipA] = useToggleArray();
  //        ^? const flipA: boolean | (() => void)
  const [b, flipB] = useToggle();
  //        ^? const flipB: () => void
  return <button onClick={() => typeof flipA === "function" && (flipA(), flipB())}>{String(a)} {String(b)}</button>;
}
```

Without `as const`, TypeScript sees an array in which each element might be the boolean or the function. Use `as const`, or write the return type `[boolean, () => void]`.

- **Tuple**: one or two values which callers want to rename (`const [isOpen, toggleOpen] = …`).
- **Object**: three or more values. The order does not matter, and you can add more later.

### Generic hooks

```tsx
import { useCallback, useEffect, useState } from "react";

function useLocalStorage<T>(key: string, initial: T, parse: (raw: unknown) => T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? initial : parse(JSON.parse(raw));
    } catch {
      return initial; // no storage, broken JSON, or data from an old version
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // storage is full or blocked: the app still works
    }
  }, [key, value]);
  const reset = useCallback(() => setValue(initial), [initial]);
  return [value, setValue, reset] as const;
}

const toNumber = (raw: unknown) => {
  if (typeof raw !== "number") throw new Error("not a number");
  return raw;
};

export default function App() {
  const [count, setCount, reset] = useLocalStorage("count", 0, toNumber);
  return (
    <>
      <button onClick={() => setCount((c) => c + 1)}>{count}</button>{" "}
      <button onClick={reset}>Reset</button>
    </>
  );
}
```

`T` comes from `initial` and `parse`. Many versions found online write `JSON.parse(raw) as T`, which is a lie: the storage may hold data from an older version of your app. The `parse` parameter forces the caller to check.

### Debounce

```tsx
import { useEffect, useState } from "react";

function useDebounced<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(id);
  }, [value, delay]);
  return debounced;
}

export default function App() {
  const [text, setText] = useState("");
  const search = useDebounced(text, 400);
  return (
    <>
      <input value={text} onChange={(e) => setText(e.target.value)} /> searching for:{" "}
      {search}
    </>
  );
}
```

### An async hook with a union

```tsx
import { useCallback, useState } from "react";

type AsyncState<T> =
  | { status: "idle" }
  | { status: "pending" }
  | { status: "ok"; data: T }
  | { status: "failed"; error: Error };

function useAsync<Args extends unknown[], T>(fn: (...args: Args) => Promise<T>) {
  const [state, setState] = useState<AsyncState<T>>({ status: "idle" });
  const run = useCallback(
    async (...args: Args) => {
      setState({ status: "pending" });
      try {
        setState({ status: "ok", data: await fn(...args) });
      } catch (e) {
        setState({
          status: "failed",
          error: e instanceof Error ? e : new Error(String(e)),
        });
      }
    },
    [fn],
  );
  return { state, run };
}

async function fetchPrice(product: string, qty: number) {
  await new Promise((r) => setTimeout(r, 300));
  if (qty > 5) throw new Error("Out of stock");
  return { product, total: qty * 2.5 };
}

export default function App() {
  const { state, run } = useAsync(fetchPrice);
  return (
    <>
      <button onClick={() => run("tea", 2)}>2 teas</button>{" "}
      <button onClick={() => run("tea", 9)}>9 teas</button>
      {state.status === "pending" && <p>Checking…</p>}
      {state.status === "ok" && (
        <p>
          {state.data.product}: {state.data.total}
        </p>
      )}
      {state.status === "failed" && <p role="alert">{state.error.message}</p>}
    </>
  );
}
```

`Args` and `T` are both taken from `fetchPrice`, so `run("tea")` is an error, and `state.data.total` is a `number`. The function has to be stable (defined outside, or wrapped in `useCallback`).

:::tip Hooks that others already wrote
For server data, use TanStack Query or your framework. `useAsync` is for understanding and for small tools. It does not handle two requests that overlap.
:::

### Overloads for "with or without a default"

```tsx
import { use, createContext } from "react";

const Settings = createContext<Record<string, string>>({ lang: "en" });

function useSetting(key: string): string | undefined;
function useSetting(key: string, fallback: string): string;
function useSetting(key: string, fallback?: string) {
  return use(Settings)[key] ?? fallback;
}

export default function App() {
  const lang = useSetting("lang");
  //    ^? const lang: string | undefined
  const size = useSetting("size", "medium");
  //    ^? const size: string
  return <p>{lang} {size.toUpperCase()}</p>;
}
```

## Practice

:::question Q1. Why `createContext<Value | null>(null)` and not a fake default?
**Answer:** A missing provider is a bug. With `null` and a checking hook you get a clear message at once. A fake default hides the bug.
:::

:::question Q2. What does `as const` do at the end of a hook that returns `[value, setValue]`?
**Answer:** It makes the result a tuple with one type per position. Otherwise each element gets the union of all types.
:::

:::question Q3. When does a hook need a type parameter?
**Answer:** When a type from the arguments must reappear in the result or in another argument, as in `useDebounced<T>(value: T): T`.
:::

:::question Q4. Why put state and dispatch into separate contexts?
**Answer:** `dispatch` never changes. Components that only read the dispatch context are not rendered again when the state changes.
:::

:::question Q5. What is dangerous about `JSON.parse(raw) as T` in `useLocalStorage`?
**Answer:** Nothing checks that the stored data has the type `T`. Old or edited data flows into the app with a wrong type. Validate it.
:::

:::question Q6. What may `use` do that `useContext` may not?
**Answer:** It can be called inside `if` and loops, and it can also read a promise together with Suspense.
:::

:::exercise An auth context with two states
A visitor is either signed out, or signed in with a user. Provide `useAuth()` and also `useUser()`, which returns `User` directly and throws when nobody is signed in.

**Solution**

```tsx
import { createContext, use, useState, type ReactNode } from "react";

type User = { name: string; role: "admin" | "member" };
type Auth =
  | { status: "out"; signIn: (user: User) => void }
  | { status: "in"; user: User; signOut: () => void };

const AuthContext = createContext<Auth | null>(null);

function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const auth: Auth = user
    ? { status: "in", user, signOut: () => setUser(null) }
    : { status: "out", signIn: setUser };
  return <AuthContext value={auth}>{children}</AuthContext>;
}
function useAuth(): Auth {
  const auth = use(AuthContext);
  if (!auth) throw new Error("useAuth needs <AuthProvider>");
  return auth;
}
function useUser(): User {
  const auth = useAuth();
  if (auth.status !== "in") throw new Error("useUser needs a signed-in user");
  return auth.user;
}

const Profile = () => <p>{useUser().name} ({useUser().role})</p>;
function Bar() {
  const auth = useAuth();
  return auth.status === "in"
    ? <><Profile /><button onClick={auth.signOut}>Sign out</button></>
    : <button onClick={() => auth.signIn({ name: "Ana", role: "admin" })}>Sign in</button>;
}
export default function App() {
  return <AuthProvider><Bar /></AuthProvider>;
}
```

`signOut` exists only while signed in. Pages behind the login use `useUser` and need no checks.
:::

:::exercise `useMediaQuery` with a typed map
Accept only names from a fixed map of queries.

**Solution**

```tsx
import { useSyncExternalStore } from "react";

const QUERIES = {
  phone: "(max-width: 640px)",
  dark: "(prefers-color-scheme: dark)",
  reducedMotion: "(prefers-reduced-motion: reduce)",
} as const;

function useMediaQuery(name: keyof typeof QUERIES): boolean {
  return useSyncExternalStore(
    (notify) => {
      const list = window.matchMedia(QUERIES[name]);
      list.addEventListener("change", notify);
      return () => list.removeEventListener("change", notify);
    },
    () => window.matchMedia(QUERIES[name]).matches,
    () => false, // on the server
  );
}

export default function App() {
  return <p>phone: {String(useMediaQuery("phone"))}, dark: {String(useMediaQuery("dark"))}</p>;
}
```

`keyof typeof QUERIES` gives autocomplete for the names. `useSyncExternalStore` infers its value type from the second argument.
:::

:::exercise A typed event bus hook
Build `useEvent(name, handler)` and `emit(name, payload)` from a map of events.

**Solution**

```tsx
import { useEffect, useState } from "react";

type Events = { toast: { text: string }; logout: undefined };
type Handler<K extends keyof Events> = (payload: Events[K]) => void;

const target = new EventTarget();
const emit = <K extends keyof Events>(
  name: K,
  ...[payload]: Events[K] extends undefined ? [] : [Events[K]]
) => target.dispatchEvent(new CustomEvent(name, { detail: payload }));

function useEvent<K extends keyof Events>(name: K, handler: Handler<K>) {
  useEffect(() => {
    const listener = (e: Event) => handler((e as CustomEvent<Events[K]>).detail);
    target.addEventListener(name, listener);
    return () => target.removeEventListener(name, listener);
  }, [name, handler]);
}

export default function App() {
  const [text, setText] = useState("nothing yet");
  useEvent("toast", (t) => setText(t.text));
  return <button onClick={() => emit("toast", { text: "Saved" })}>{text}</button>;
}
```

The one assertion sits at the border to the DOM's untyped events. `emit("logout")` needs no payload, while `emit("toast")` is an error.
:::

:::remember
- Context: `T | null` plus a hook that throws. Export the hook, not the context.
- Return tuples with `as const`, or use an object from three values on.
- Make a hook generic when types must flow from the arguments to the result.
- Validate what comes from storage. Do not write `as T`.
- Model async results as a union.
:::
