# Hooks Cheat Sheet and Library Hooks

:::goals
- Review every built-in hook on one page: purpose, signature, re-render behaviour, pitfall
- Map class lifecycle methods to their hook equivalents
- Use decision flowcharts to pick the right hook quickly
- Get a working quick reference for the most popular library hooks: React Router 7,
  react-redux 9, TanStack Query 5 and React Hook Form 7
- Test yourself with mixed practice questions across the whole volume
:::

:::eli10 Your toolbox map
You now own a big toolbox. This chapter is the map glued to the lid: what each tool is called,
what it does, and the one mistake people make with it. When you're building something and
think "which tool do I need?", look here first.
:::

## Every built-in hook at a glance

### Purpose and signature

| Hook                   | One-line purpose                                | Signature                                            |
|------------------------|-------------------------------------------------|------------------------------------------------------|
| `useState`             | Local state that re-renders on change           | `const [s, setS] = useState(init)`                   |
| `useReducer`           | State updated through actions                   | `const [s, dispatch] = useReducer(r, arg, init?)`    |
| `useContext`           | Read the nearest provider's value               | `const v = useContext(Ctx)`                          |
| `use`                  | Read a promise (suspends) or a context          | `const v = use(promiseOrCtx)`                        |
| `useRef`               | Mutable box / DOM node, no re-render            | `const ref = useRef(init)`                           |
| `useImperativeHandle`  | Customise what a parent's ref receives          | `useImperativeHandle(ref, () => api, deps?)`         |
| `useEffect`            | Sync with external systems after paint          | `useEffect(setup, deps?)`                            |
| `useLayoutEffect`      | Measure/adjust DOM before paint                 | `useLayoutEffect(setup, deps?)`                      |
| `useInsertionEffect`   | Inject styles before layout effects (libraries) | `useInsertionEffect(setup, deps?)`                   |
| `useEffectEvent`       | Non-reactive logic called from effects (19.2)   | `const onX = useEffectEvent(fn)`                     |
| `useMemo`              | Cache a calculated value                        | `const v = useMemo(() => calc, deps)`                |
| `useCallback`          | Cache a function identity                       | `const fn = useCallback(fn, deps)`                   |
| `useTransition`        | Mark updates non-urgent; async Actions          | `const [isPending, start] = useTransition()`         |
| `useDeferredValue`     | Lagging copy of a value                         | `const d = useDeferredValue(v, initial?)`            |
| `useId`                | Unique SSR-safe ids for accessibility           | `const id = useId()`                                 |
| `useDebugValue`        | Label custom hooks in DevTools                  | `useDebugValue(v, format?)`                          |
| `useSyncExternalStore` | Subscribe to an external store safely           | `const s = useSyncExternalStore(sub, get, getServer?)` |
| `useActionState`       | Run an Action and keep its last result          | `const [s, action, pending] = useActionState(fn, init)` |
| `useOptimistic`        | Temporary state while an Action runs            | `const [o, addO] = useOptimistic(state, update?)`    |
| `useFormStatus`        | Parent form's submit status (react-dom)         | `const { pending, data } = useFormStatus()`          |

### Re-render behaviour and the classic pitfall

| Hook                   | Causes a re-render?                       | Most common pitfall                                   |
|------------------------|-------------------------------------------|-------------------------------------------------------|
| `useState`             | Yes, when `setS` gets a new value         | Reading state right after setting; mutating objects   |
| `useReducer`           | Yes, when the reducer returns new state   | Side effects or mutation inside the reducer           |
| `useContext`           | Yes, when provider value changes identity | New object value every render; one giant context      |
| `use`                  | Suspends, then renders with the value     | Creating the promise during render                    |
| `useRef`               | **No**                                    | Reading/writing `.current` during render              |
| `useImperativeHandle`  | No                                        | Using it where props would do; stale deps             |
| `useEffect`            | Only if it sets state                     | Missing deps, no cleanup, effects for derived data    |
| `useLayoutEffect`      | Only if it sets state (sync, pre-paint)   | Heavy work blocking paint                             |
| `useInsertionEffect`   | No (can't set state)                      | Using it in app code                                  |
| `useEffectEvent`       | No                                        | Calling it in render or passing it to children        |
| `useMemo`              | No                                        | Missing deps; memoising cheap work                    |
| `useCallback`          | No                                        | Using it without a memoised consumer                  |
| `useTransition`        | Yes (pending render + transition render)  | Transitioning a controlled input's value              |
| `useDeferredValue`     | Yes (extra background render)             | Forgetting `memo` on the slow child                   |
| `useId`                | No                                        | Using it for list keys                                |
| `useDebugValue`        | No                                        | Expensive formatting without the `format` argument    |
| `useSyncExternalStore` | Yes, when the snapshot changes            | `getSnapshot` returning a new object every call       |
| `useActionState`       | Yes, when the action returns              | Forgetting `prevState` is the first argument          |
| `useOptimistic`        | Yes                                       | Calling the setter outside an Action/transition       |
| `useFormStatus`        | Yes, when the form's status changes       | Calling it in the component that renders the `<form>` |

## Class lifecycle → hooks

| Class component                       | Hooks equivalent                                              |
|---------------------------------------|---------------------------------------------------------------|
| `constructor` / `this.state = ...`    | `useState(init)` / `useReducer` (lazy init for expensive work) |
| `this.setState(partial)` (merges)     | `setState({ ...prev, ...partial })` (no automatic merge)       |
| `componentDidMount`                   | `useEffect(() => {...}, [])` (`useLayoutEffect` for same timing) |
| `componentDidUpdate(prevProps)`       | `useEffect(() => {...}, [deps])`; previous value via `usePrevious` |
| `componentWillUnmount`                | Cleanup function returned from an effect                     |
| `shouldComponentUpdate`               | `React.memo(Component, areEqual?)` or the React Compiler       |
| `PureComponent`                       | `React.memo`                                                  |
| `getDerivedStateFromProps`            | Compute during render, or set state during render with a guard |
| `getSnapshotBeforeUpdate`             | No direct hook; read in `useLayoutEffect` (or keep a small class) |
| `componentDidCatch` / `getDerivedStateFromError` | **No hook yet**: use a class Error Boundary or `react-error-boundary` |
| Instance fields (`this.timer`)        | `useRef`                                                      |
| `forceUpdate()`                       | `const [, force] = useReducer((x) => x + 1, 0)` (rarely needed) |
| `static contextType` / `Consumer`     | `useContext(Ctx)` or `use(Ctx)`                               |
| `createRef()`                         | `useRef(null)` or a callback ref                              |

## Which hook do I need?

### Storing and sharing data

```mermaid
flowchart TD
  A["I need to remember a value"] --> B["Should the screen update when it changes?"]
  B -->|"no"| C["useRef"]
  B -->|"yes"| D["Can it be computed from props or state?"]
  D -->|"yes"| E["Compute during render, useMemo only if slow"]
  D -->|"no"| F["Is the update logic complex or event-like?"]
  F -->|"no"| G["useState"]
  F -->|"yes"| H["useReducer"]
  G --> I["Do distant components need it?"]
  H --> I
  I -->|"rarely changes"| J["Context with useContext"]
  I -->|"changes often or app-wide"| K["Store: Redux or useSyncExternalStore"]
```

### Side effects and timing

```mermaid
flowchart TD
  A["Code must run because of..."] --> B["A user event like click or submit"]
  A --> C["The component being on screen"]
  B --> D["Event handler, or form action with useActionState"]
  C --> E["Does it read layout and change visuals?"]
  E -->|"yes"| F["useLayoutEffect"]
  E -->|"no"| G["Is it an external store you read?"]
  G -->|"yes"| H["useSyncExternalStore"]
  G -->|"no"| I["useEffect"]
  I --> J["Needs latest values without re-running?"]
  J -->|"yes"| K["useEffectEvent"]
```

### Performance and responsiveness

```mermaid
flowchart TD
  A["The UI feels slow"] --> B["Measured with the Profiler?"]
  B -->|"no"| C["Measure first"]
  B -->|"yes"| D["Is rendering itself slow?"]
  D -->|"expensive calculation"| E["useMemo or the React Compiler"]
  D -->|"memo child re-renders"| F["useCallback, useMemo, memo or Compiler"]
  D -->|"typing blocks a big update"| G["Do you own the setState?"]
  G -->|"yes"| H["useTransition"]
  G -->|"no, you get a value"| I["useDeferredValue"]
  D -->|"too many network calls"| J["Debounce or a query cache"]
```

## Library hooks quick reference

These are not part of React, but you'll meet them in almost every real codebase. Versions:
React Router 7, react-redux 9 with Redux Toolkit 2, TanStack Query 5, React Hook Form 7.

### React Router 7

In v7 everything is imported from `react-router` (the separate `react-router-dom` package is now
just a re-export for compatibility).

| Hook               | Returns                                         | Use for                               |
|--------------------|-------------------------------------------------|---------------------------------------|
| `useNavigate()`    | `navigate(to, { replace, state })`, `navigate(-1)` | Navigate from code (after submit) |
| `useParams()`      | `{ id: '42' }` from `/users/:id`                | Read URL path params (strings)        |
| `useSearchParams()`| `[searchParams, setSearchParams]`               | Read/write `?query=string`            |
| `useLocation()`    | `{ pathname, search, hash, state, key }`        | Current location, analytics           |
| `useLoaderData()`  | Data returned by the route's `loader`           | Data loaded before render             |
| `useActionData()`  | Data returned by the route's `action`           | Form validation errors                |
| `useNavigation()`  | `{ state: 'idle' \| 'loading' \| 'submitting', ... }` | Global pending UI              |
| `useFetcher()`     | `{ Form, submit, load, state, data }`           | Mutations/loads without navigating    |
| `useRouteError()`  | The thrown error/response                       | Inside an `ErrorBoundary` route       |

```jsx
import {
  useNavigate, useParams, useSearchParams, useLoaderData, useNavigation, useFetcher,
} from 'react-router';

// route: { path: 'products/:id', loader: productLoader, Component: Product }
export async function productLoader({ params }) {
  const res = await fetch(`/api/products/${params.id}`);
  if (!res.ok) throw new Response('Not found', { status: 404 });
  return res.json();
}

function Product() {
  const product = useLoaderData();
  const { id } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get('tab') ?? 'details';
  const navigation = useNavigation();
  const fetcher = useFetcher();
  const navigate = useNavigate();

  return (
    <article style={{ opacity: navigation.state === 'loading' ? 0.6 : 1 }}>
      <h1>{product.name} (#{id})</h1>
      <button onClick={() => setSearchParams({ tab: 'reviews' })}>Reviews</button>
      {tab === 'reviews' && <Reviews productId={id} />}

      {/* mutation without navigation */}
      <fetcher.Form method="post" action={`/products/${id}/favorite`}>
        <button disabled={fetcher.state !== 'idle'}>
          {fetcher.state === 'submitting' ? 'Saving…' : '♥ Favourite'}
        </button>
      </fetcher.Form>

      <button onClick={() => navigate(-1)}>Back</button>
    </article>
  );
}
```

:::tip Router hooks and transitions
React Router 7 runs navigations as React transitions, so the previous page stays visible while
the next one loads; `useNavigation().state` is your global pending indicator. In framework mode,
route components can also receive typed `loaderData` as a prop instead of calling
`useLoaderData()`.
:::

### react-redux 9

| Hook                     | Returns                         | Use for                                     |
|--------------------------|---------------------------------|---------------------------------------------|
| `useSelector(selector, equalityFn?)` | Selected slice of state | Read state; re-renders only when the result changes (`===` by default) |
| `useDispatch()`          | The store's `dispatch`          | Send actions (stable identity)              |
| `useStore()`             | The store object                | Rare: imperative access, e.g. reading in a callback |

```tsx
// hooks.ts: typed hooks once per app (react-redux 9.1+)
import { useDispatch, useSelector, useStore } from 'react-redux';
import type { AppDispatch, AppStore, RootState } from './store';

export const useAppDispatch = useDispatch.withTypes<AppDispatch>();
export const useAppSelector = useSelector.withTypes<RootState>();
export const useAppStore = useStore.withTypes<AppStore>();
```

```tsx
function CartButton({ product }: { product: Product }) {
  const count = useAppSelector((s) => s.cart.items.length);  // primitive: cheap compare
  const dispatch = useAppDispatch();
  return (
    <button onClick={() => dispatch(cartSlice.actions.itemAdded(product))}>
      Add ({count})
    </button>
  );
}
```

:::warning Selectors must not create new objects
`useSelector((s) => ({ a: s.a, b: s.b }))` returns a new object every time, so the component
re-renders on **every** store update (and react-redux warns in development). Select primitives
separately, use `shallowEqual` as the second argument, or memoise with `createSelector`. Volume 4
covers Redux Toolkit, selectors and RTK Query in depth; under the hood `useSelector` is built on
`useSyncExternalStore` (Chapter 11).
:::

### TanStack Query 5

| Hook                 | Key options                                         | Key results                                       |
|----------------------|-----------------------------------------------------|---------------------------------------------------|
| `useQuery`           | `queryKey`, `queryFn`, `staleTime`, `enabled`, `select` | `data`, `error`, `isPending`, `isFetching`, `refetch` |
| `useMutation`        | `mutationFn`, `onMutate`, `onError`, `onSuccess`, `onSettled` | `mutate`, `mutateAsync`, `isPending`, `variables` |
| `useQueryClient`     | none                                                | The `QueryClient` (invalidate, set/get data)      |
| `useInfiniteQuery`   | `queryKey`, `queryFn({ pageParam })`, `initialPageParam`, `getNextPageParam` | `data.pages`, `fetchNextPage`, `hasNextPage`, `isFetchingNextPage` |
| `useSuspenseQuery`   | Same as `useQuery` (no `enabled`)                   | `data` is always defined; suspends while loading  |

```jsx
import {
  useQuery, useMutation, useQueryClient, useInfiniteQuery,
} from '@tanstack/react-query';

function Todos() {
  const queryClient = useQueryClient();

  const { data: todos, isPending, error } = useQuery({
    queryKey: ['todos'],
    queryFn: () => fetch('/api/todos').then((r) => r.json()),
    staleTime: 30_000,                     // fresh for 30s: no refetch on remount
  });

  const addTodo = useMutation({
    mutationFn: (text) =>
      fetch('/api/todos', { method: 'POST', body: JSON.stringify({ text }) })
        .then((r) => r.json()),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['todos'] }),
  });

  if (isPending) return <p>Loading…</p>;
  if (error) return <p>{error.message}</p>;

  return (
    <>
      <ul>{todos.map((t) => <li key={t.id}>{t.text}</li>)}</ul>
      <button disabled={addTodo.isPending} onClick={() => addTodo.mutate('New todo')}>
        Add
      </button>
    </>
  );
}

function Feed() {
  const { data, fetchNextPage, hasNextPage, isFetchingNextPage } = useInfiniteQuery({
    queryKey: ['feed'],
    queryFn: ({ pageParam }) =>
      fetch(`/api/feed?cursor=${pageParam}`).then((r) => r.json()),
    initialPageParam: 0,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  return (
    <>
      {data?.pages
        .flatMap((p) => p.items)
        .map((item) => <Post key={item.id} {...item} />)}
      <button
        disabled={!hasNextPage || isFetchingNextPage}
        onClick={() => fetchNextPage()}
      >
        {isFetchingNextPage ? 'Loading…' : hasNextPage ? 'Load more' : 'No more'}
      </button>
    </>
  );
}
```

:::note v5 naming changes worth knowing
In v5, the "no data yet" status is `isPending` (v4 called it `isLoading`; `isLoading` now means
`isPending && isFetching`), `cacheTime` was renamed `gcTime`, all hooks take a **single options
object**, and `useInfiniteQuery` requires `initialPageParam`.
:::

### React Hook Form 7

| Hook              | Returns                                                     | Use for                               |
|-------------------|-------------------------------------------------------------|---------------------------------------|
| `useForm(opts)`   | `register`, `handleSubmit`, `formState`, `reset`, `watch`, `setValue`, `control` | The form itself |
| `useController({ name, control, rules })` | `{ field, fieldState }`              | Wrapping controlled UI components (date pickers, selects) |
| `useFieldArray({ control, name })` | `fields`, `append`, `remove`, `insert`, `move` | Dynamic lists of fields         |
| `useWatch({ control, name })` | Current value of a field                       | Re-render only where a value is shown |
| `useFormContext()` | The `useForm` methods from `<FormProvider>`                | Deeply nested inputs                  |

```jsx
import { useForm, useFieldArray, useController } from 'react-hook-form';

function InviteForm({ onInvite }) {
  const {
    register, handleSubmit, control, formState: { errors, isSubmitting },
  } = useForm({
    defaultValues: { team: '', emails: [{ value: '' }] },
    mode: 'onBlur',
  });
  const { fields, append, remove } = useFieldArray({ control, name: 'emails' });

  return (
    <form onSubmit={handleSubmit(onInvite)}>
      <input {...register('team', { required: 'Team name is required' })} />
      {errors.team && <small>{errors.team.message}</small>}

      {fields.map((field, i) => (
        <div key={field.id}>                      {/* use field.id, not the index */}
          <input
            type="email"
            {...register(`emails.${i}.value`, { required: 'Email required' })}
          />
          <button type="button" onClick={() => remove(i)}>Remove</button>
        </div>
      ))}
      <button type="button" onClick={() => append({ value: '' })}>Add email</button>

      <RoleSelect control={control} />
      <button disabled={isSubmitting}>Send invites</button>
    </form>
  );
}

function RoleSelect({ control }) {
  const { field, fieldState } = useController({
    name: 'role',
    control,
    defaultValue: 'member',
    rules: { required: true },
  });
  return (
    <>
      <FancySelect value={field.value} onChange={field.onChange} onBlur={field.onBlur}
        options={['member', 'admin']} />
      {fieldState.error && <small>Choose a role</small>}
    </>
  );
}
```

:::tip Why React Hook Form is fast
`register` uses **uncontrolled** inputs with refs, so typing doesn't re-render the whole form.
Only components that subscribe to specific state (`formState.errors`, `useWatch`) re-render. Pair
it with a schema validator (Zod via `@hookform/resolvers`) for typed validation.
:::

## Practice

:::question Q1. Which hooks never cause a re-render by themselves?
**Answer:** `useRef`, `useMemo`, `useCallback`, `useImperativeHandle`, `useId`, `useDebugValue`,
`useInsertionEffect` and `useEffectEvent`. Effects (`useEffect`, `useLayoutEffect`) only cause a
re-render if they set state.
:::

:::question Q2. What's the hooks equivalent of componentDidUpdate comparing previous props?
**Answer:** `useEffect(() => {...}, [theProp])` runs after any render where `theProp` changed.
If you need the previous value itself, track it with a `usePrevious` hook (Chapter 14), or store
it in state and compare during render.
:::

:::question Q3. Which lifecycle has no hook equivalent?
**Answer:** Error handling: `componentDidCatch` and `static getDerivedStateFromError`. Error
Boundaries still require a class component (or a library such as `react-error-boundary` that wraps
one). `getSnapshotBeforeUpdate` also has no exact hook equivalent.
:::

:::question Q4. useSelector vs useContext for global state: what's the key difference?
**Answer:** `useSelector` subscribes to a slice and re-renders only when that selected value
changes. `useContext` re-renders every consumer whenever the provider value changes identity,
regardless of which part a component uses. That's why Redux scales better for frequently updated
global state.
:::

:::question Q5. In TanStack Query v5, what's the difference between isPending and isFetching?
**Answer:** `isPending` means there's no data yet (first load). `isFetching` means a request is in
flight, including background refetches when data already exists. `isLoading` is `isPending &&
isFetching`.
:::

:::question Q6. Why use `field.id` as the key in useFieldArray?
**Answer:** React Hook Form generates a stable unique `id` for each item. Using the array index
as key breaks when items are removed or reordered: React would reuse the wrong DOM inputs and the
values would appear in the wrong rows.
:::

:::question Q7. A search box should filter 5,000 rows locally and also query the server. Which hooks?
**Answer:** `useState` for the input (urgent), `useDeferredValue` (or `useTransition`) to keep
the local filtering render responsive, a debounce (`useDebounce`) to limit server calls, and
`useQuery` with the debounced term in the `queryKey` for caching and deduplication.
:::

:::question Q8. Which hook would you use to read whether the user prefers dark mode?
**Answer:** A custom `useMediaQuery('(prefers-color-scheme: dark)')` built on
`useSyncExternalStore`, with a `getServerSnapshot` fallback for SSR. If it only affects styling,
a CSS media query is even better.
:::

:::exercise Pick the hooks
For each requirement, name the hook(s) you'd use and why: (a) focus the first invalid field after
submit, (b) show "Saving…" on a submit button inside any form, (c) keep a chat connected to the
selected room, (d) show a liked heart instantly, (e) unique ids for label/input pairs, (f) read
the current user anywhere.

**Solution**

```text
(a) useRef (or React Hook Form's setFocus) – imperative focus in the submit handler
(b) useFormStatus in a SubmitButton component rendered inside the form
(c) useEffect with [roomId] deps and a disconnect cleanup
    (+ useEffectEvent for non-reactive bits)
(d) useOptimistic inside an Action/transition, rolling back automatically on failure
(e) useId – stable and SSR-safe; never for keys
(f) useContext via a useAuth() hook over an AuthContext (or useSelector in Redux)
```

The pattern: state → `useState`/`useReducer`; outside world → effects; imperative DOM → refs;
forms/mutations → Actions hooks; shared values → context or a store.
:::

:::exercise Migrate a class component
Rewrite this class with hooks.

```jsx
class UserCard extends React.Component {
  state = { user: null, error: null };
  componentDidMount() { this.load(); }
  componentDidUpdate(prev) { if (prev.id !== this.props.id) this.load(); }
  componentWillUnmount() { this.cancelled = true; }
  async load() {
    try {
      const res = await fetch(`/api/users/${this.props.id}`);
      const user = await res.json();
      if (!this.cancelled) this.setState({ user, error: null });
    } catch (error) {
      if (!this.cancelled) this.setState({ error });
    }
  }
  render() {
    const { user, error } = this.state;
    if (error) return <p>Error</p>;
    return user ? <h2>{user.name}</h2> : <p>Loading…</p>;
  }
}
```

**Solution**

```jsx
function UserCard({ id }) {
  const [user, setUser] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    setUser(null);
    setError(null);
    fetch(`/api/users/${id}`, { signal: controller.signal })
      .then((r) => r.json())
      .then(setUser)
      .catch((err) => { if (err.name !== 'AbortError') setError(err); });
    return () => controller.abort();
  }, [id]);

  if (error) return <p>Error</p>;
  return user ? <h2>{user.name}</h2> : <p>Loading…</p>;
}
```

`componentDidMount` + `componentDidUpdate` (id changed) + `componentWillUnmount` become one effect
with `[id]` deps and a cleanup. The hook version also fixes a race the class had: a slow response
for an old id can no longer overwrite a newer one. In a real app: `useQuery({ queryKey: ['user',
id], queryFn })`.
:::

:::exercise Build a mini app with five hooks
Build `<NotesApp>`: notes persist in `localStorage`, a search box filters notes without
blocking typing, each note editor's textarea gets an accessible label, and pressing Escape clears
the search. Use `useLocalStorage` (Chapter 14), `useDeferredValue`, `useId`, `useEffect`/
`useEffectEvent`, and `useMemo`.

**Solution**

```jsx
function NotesApp() {
  const [notes, setNotes] = useLocalStorage('notes', []);
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);

  const visible = useMemo(
    () => {
      const q = deferredSearch.toLowerCase();
      return notes.filter((n) => n.text.toLowerCase().includes(q));
    },
    [notes, deferredSearch]
  );

  const onEscape = useEffectEvent((e) => {
    if (e.key === 'Escape') setSearch('');
  });
  useEffect(() => {
    const listener = (e) => onEscape(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  const addNote = () =>
    setNotes((n) => [...n, { id: crypto.randomUUID(), text: '' }]);
  const updateNote = (id, text) =>
    setNotes((n) => n.map((note) => (note.id === id ? { ...note, text } : note)));

  return (
    <main>
      <input
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search"
      />
      <button onClick={addNote}>New note</button>
      <div style={{ opacity: search !== deferredSearch ? 0.6 : 1 }}>
        {visible.map((note, i) => (
          <NoteEditor key={note.id} index={i} note={note} onChange={updateNote} />
        ))}
      </div>
    </main>
  );
}

const NoteEditor = memo(function NoteEditor({ note, index, onChange }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id}>Note {index + 1}</label>
      <textarea
        id={id}
        value={note.text}
        onChange={(e) => onChange(note.id, e.target.value)}
      />
    </div>
  );
});
```

`useLocalStorage` persists notes; `useDeferredValue` + `useMemo` keep filtering off the typing
path; `useId` links each label to its textarea; `useEffectEvent` lets the Escape listener
subscribe once. (`updateNote` is recreated each render, so `memo` helps only once you wrap it in
`useCallback` or enable the React Compiler; that's a good follow-up exercise.)
:::

:::remember
- Every built-in hook fits one job: state, context, refs, effects, performance, concurrency,
  actions/forms, or utilities.
- Only state-like hooks re-render; refs, memo hooks, ids and Effect Events never do by themselves.
- Lifecycle methods map to effects and cleanups; Error Boundaries still need a class.
- Pick hooks by asking: does the screen depend on it? Is it caused by an event or by being shown?
  Have I measured?
- React Router, react-redux, TanStack Query and React Hook Form all build on the same primitives
  you learned in this volume.
- Next: Volume 3 (advanced patterns, performance, Server Components) and Volume 4 (Redux).
:::
