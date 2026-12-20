# Redux Toolkit Essentials

:::goals
- Know why Redux Toolkit (RTK) is the official, recommended way to write Redux
- Set up a store with `configureStore` and understand every default it adds
- Write slices with `createSlice`: name, initialState, reducers, generated actions
- Understand Immer in plain words and follow its two golden rules
- Use `prepare` callbacks, `createAction`, `createReducer` and `extraReducers` with the
  builder (`addCase`, `addMatcher`, `addDefaultCase`)
- Learn what changed in RTK 2: no object syntax, slice selectors, `combineSlices` and
  lazy-loaded slices
:::

## Why Redux Toolkit?

:::eli10 A flat-pack kit versus raw timber
Building a bookshelf from raw timber means measuring, sawing, sanding and finding the right
screws. A flat-pack kit gives you pre-cut parts, the exact screws and a guide. You still build
a bookshelf, and it is the same kind of bookshelf, but you make far fewer mistakes. Redux
Toolkit is the flat-pack kit for Redux.
:::

Classic Redux had three common complaints:

1. **Too much boilerplate:** action type constants, action creators, switch reducers, all in
   separate files.
2. **Easy to get wrong:** one accidental mutation and the UI stops updating.
3. **Too many choices:** which middleware, how to set up DevTools, how to structure files.

Redux Toolkit (`@reduxjs/toolkit`, version 2.x) is the official answer. It is still Redux,
with the same store, actions, reducers and data flow, but with good defaults and helpers.

```js
// Classic Redux: three pieces for one feature
const INCREMENTED = 'counter/incremented';
const incremented = () => ({ type: INCREMENTED });
function counter(state = { value: 0 }, action) {
  switch (action.type) {
    case INCREMENTED:
      return { ...state, value: state.value + 1 };
    default:
      return state;
  }
}

// Redux Toolkit: one call
const counterSlice = createSlice({
  name: 'counter',
  initialState: { value: 0 },
  reducers: {
    incremented: state => { state.value += 1; },
  },
});
```

| RTK API | Replaces |
|---------|----------|
| `configureStore` | `createStore` + `combineReducers` + `applyMiddleware` + DevTools setup |
| `createSlice` | action types + action creators + switch reducer |
| `createAction`, `createReducer` | hand-written creators and switch reducers |
| `createAsyncThunk` | hand-written pending/success/failure thunks |
| `createEntityAdapter` | hand-written normalized CRUD reducers |
| `createSelector` | Reselect (re-exported) |
| `createListenerMiddleware` | many uses of sagas/observables |
| RTK Query (`createApi`) | hand-written data fetching and caching |

## configureStore

```ts
// app/store.ts
import { configureStore } from '@reduxjs/toolkit';
import counterReducer from '../features/counter/counterSlice';
import todosReducer from '../features/todos/todosSlice';

export const store = configureStore({
  reducer: {
    counter: counterReducer,
    todos: todosReducer,
  },
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
```

### All the options

```ts
const store = configureStore({
  reducer,                       // a reducer function OR an object of slice reducers
  middleware: getDefaultMiddleware =>
    getDefaultMiddleware({
      thunk: { extraArgument: { api } },              // inject services into thunks
      serializableCheck: { ignoredActions: ['x/y'] }, // tune dev checks
      immutableCheck: { warnAfter: 64 },
    }).concat(myMiddleware),
  devTools: process.env.NODE_ENV !== 'production', // default true; or an options object
  preloadedState,                // initial state, e.g. from SSR or localStorage
  enhancers: getDefaultEnhancers => getDefaultEnhancers().concat(myEnhancer),
});
```

### What you get by default

| Default | When | What it does |
|---------|------|--------------|
| `combineReducers` | if `reducer` is an object | builds the root reducer |
| thunk middleware | always | lets you dispatch functions |
| immutability check | development | throws if state is mutated (in or outside reducers) |
| serializability check | development | warns about non-serializable values in actions/state |
| action creator check | development (RTK 2) | warns if you dispatch an action creator by mistake |
| Redux DevTools | `devTools: true` by default | connects to the browser extension |
| `autoBatchEnhancer` | always | batches subscriber notifications for low-priority actions |

:::warning The dev checks cost time but save hours
The immutability and serializability checks walk your state after every action. In very large
states this can slow development builds; RTK prints a warning if a check takes more than 32ms
and you can raise `warnAfter` or ignore paths. They are **removed in production** builds
automatically. Do not disable them just because they complain; the complaint is usually a
real bug.
:::

:::tip The action creator check
A classic bug is `dispatch(incremented)` instead of `dispatch(incremented())`. The first
dispatches the **function**, which the thunk middleware happily calls, and nothing happens.
RTK 2's dev-only action creator check warns you when this happens.
:::

## createSlice

:::eli10 A slice is a labelled box for one feature
Think of the whole state as a big cupboard. A slice is one labelled box in it, like "Cart".
On the box is a list of things that can happen to it ("item added", "item removed") and the
rule for each. createSlice makes the box, the list and the ready-made notes you hand in to
make those things happen.
:::

```ts
// features/todos/todosSlice.ts
import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

export interface Todo { id: string; text: string; done: boolean }
interface TodosState { items: Todo[]; filter: 'all' | 'active' | 'done' }

const initialState: TodosState = { items: [], filter: 'all' };

const todosSlice = createSlice({
  name: 'todos',                      // prefix for action types
  initialState,                       // or a lazy function: () => initialState
  reducers: {
    todoAdded(state, action: PayloadAction<Todo>) {
      state.items.push(action.payload);
    },
    todoToggled(state, action: PayloadAction<string>) {
      const todo = state.items.find(t => t.id === action.payload);
      if (todo) todo.done = !todo.done;
    },
    todoRemoved(state, action: PayloadAction<string>) {
      state.items = state.items.filter(t => t.id !== action.payload);
    },
    filterChanged(state, action: PayloadAction<TodosState['filter']>) {
      state.filter = action.payload;
    },
    allCleared() {
      return initialState; // replace the whole slice state
    },
  },
});

export const { todoAdded, todoToggled, todoRemoved, filterChanged, allCleared } =
  todosSlice.actions;
export default todosSlice.reducer;
```

What `createSlice` generates:

```ts
todosSlice.name            // 'todos'
todosSlice.reducer         // the slice reducer to put in the store
todosSlice.actions         // { todoAdded, todoToggled, ... } action creators
todosSlice.caseReducers    // your original reducer functions (useful in tests)
todosSlice.getInitialState() // the initial state

todoToggled('t1');
// → { type: 'todos/todoToggled', payload: 't1' }

todoToggled.type;           // 'todos/todoToggled'
todoToggled.match(action);  // type guard: true if action.type matches
```

:::concept Action type = name + "/" + key
Each key in `reducers` becomes an action type `${name}/${key}`, and an action creator that
puts its single argument in `payload`. That is why slice names must be unique. Two slices
named `"todos"` would generate the same action types and both would respond.
:::

## Immer: how "mutating" code stays immutable

:::eli10 A magic tracing paper
You lay tracing paper over a drawing and scribble your changes on the paper. You never touch
the original. When you are done, a helper makes a brand-new clean copy that includes your
changes, reusing every part of the original you did not touch. Immer is that helper. Your
reducer writes on the tracing paper (the "draft"), and Immer produces the new state.
:::

Inside `createSlice` and `createReducer`, your case reducers receive a **draft**: a Proxy
wrapping the real state. Writes to the draft are recorded, not applied to the real object.
When your function finishes, Immer builds a new immutable state with structural sharing.

```js
import { produce } from 'immer';

const base = { user: { name: 'Asha' }, todos: [{ id: 1, done: false }] };

const next = produce(base, draft => {
  draft.todos[0].done = true;          // looks like mutation
  draft.todos.push({ id: 2, done: false });
});

console.log(base.todos[0].done);        // → false (original untouched)
console.log(next.todos[0].done);        // → true
console.log(next.user === base.user);   // → true  (shared, unchanged)
console.log(Object.isFrozen(next));     // → true  (Immer freezes results by default)
```

### The golden rules of Immer

**Rule 1: mutate the draft OR return a new value. Never both.**

```js
reducers: {
  // OK: mutate
  added(state, action) { state.items.push(action.payload); },

  // OK: return a new value
  reset() { return initialState; },
  replaced(state, action) { return action.payload; },

  // ERROR: mutates AND returns a different value
  broken(state, action) {
    state.count += 1;
    return { ...state, extra: true }; // Immer throws
  },
}
```

**Rule 2: watch out for arrow functions that return implicitly.**

```js
// Looks like a mutation, but the arrow returns the assigned value (a number)
// Immer sees "you mutated AND returned something" → error
toggled: state => (state.done = !state.done),

// Fix: use braces so nothing is returned
toggled: state => { state.done = !state.done; },
```

### More Immer details

- **Primitive state must be returned.** If the slice state is a number, `state += 1` only
  changes a local variable. Write `return state + 1`.
- **Reassigning `state` does nothing.** `state = newValue` changes the local variable, not
  the draft. Return `newValue` instead.
- **Debugging drafts:** `console.log(state)` shows a Proxy. Use `current(state)` from RTK to
  see a plain snapshot, and `original(state)` for the value before this reducer.
- **Setting state to undefined:** returning `undefined` means "use the draft". If you truly
  need `undefined`, return `nothing` from Immer (rarely needed; prefer `null`).
- **Only in RTK APIs:** Immer is used inside `createSlice` and `createReducer`. Hand-written
  reducers, `useReducer` reducers, and selectors are **not** wrapped; mutations there are real
  bugs.

```ts
import { current } from '@reduxjs/toolkit';

reducers: {
  sorted(state) {
    state.items.sort((a, b) => a.text.localeCompare(b.text)); // fine on a draft
    console.log(current(state).items);                          // readable snapshot
  },
}
```

:::concept How Immer works under the hood
`produce` wraps the base state in a Proxy. Reading `draft.todos` lazily creates a child
Proxy. Writing marks that node and all its ancestors as "modified" and creates a shallow copy
of that node. At the end, Immer walks only the modified nodes: modified nodes become their
copies, untouched nodes keep their original references. Result: correct structural sharing
with no deep copying. It costs a bit more than hand-written spreads, but in practice the
difference is tiny compared with rendering.
:::

:::warning Do not mix Immer drafts with outside objects carelessly
Pushing a draft object into a module-level array, or storing a draft in a closure for later,
leaks a revoked Proxy; accessing it later throws "Cannot perform 'get' on a proxy that has
been revoked". Copy with `current()` if you must keep it.
:::

## prepare callbacks

:::eli10 Filling in the form before handing it in
Sometimes the note you hand to the store needs extra details you should not invent inside the
reducer, like a new id or the time. The prepare callback is the desk where the clerk fills in
those details on the form before it goes to the reducer.
:::

Reducers must be pure, so random ids and timestamps must be created **before** the reducer
runs. A `prepare` callback customizes how the action creator builds the action.

```ts
import { createSlice, nanoid, type PayloadAction } from '@reduxjs/toolkit';

interface Note { id: string; text: string; createdAt: string }

const notesSlice = createSlice({
  name: 'notes',
  initialState: [] as Note[],
  reducers: {
    noteAdded: {
      reducer(state, action: PayloadAction<Note>) {
        state.push(action.payload); // pure: everything is in the payload
      },
      prepare(text: string) {
        return {
          payload: { id: nanoid(), text, createdAt: new Date().toISOString() },
          meta: { source: 'keyboard' }, // optional
          // error: optional too
        };
      },
    },
  },
});

export const { noteAdded } = notesSlice.actions;
console.log(noteAdded('Buy milk'));
// → { type: 'notes/noteAdded',
//     payload: { id: 'V1StGXR8_Z5jdHi6B', text: 'Buy milk', createdAt: '2026-...' },
//     meta: { source: 'keyboard' } }
```

## createAction

Sometimes an action is not owned by any slice, for example a global "logged out" event that
several slices respond to. `createAction` makes a standalone action creator.

```ts
import { createAction, nanoid } from '@reduxjs/toolkit';

export const loggedOut = createAction('auth/loggedOut');
export const itemTracked = createAction<{ name: string }>('analytics/itemTracked');

// With prepare
export const messageReceived = createAction('chat/messageReceived', (text: string) => ({
  payload: { id: nanoid(), text, at: Date.now() },
}));

loggedOut();                // → { type: 'auth/loggedOut', payload: undefined }
itemTracked({ name: 'x' }); // → { type: 'analytics/itemTracked', payload: { name: 'x' } }
loggedOut.type;             // 'auth/loggedOut'
loggedOut.match(someAction) // type guard
```

## createReducer

`createReducer` builds a reducer with Immer, using the builder callback. `createSlice` uses
it internally. Use it directly when you want a reducer that does not own action creators.

```ts
import { createReducer } from '@reduxjs/toolkit';
import { loggedOut, messageReceived } from './actions';

interface ChatState { messages: { id: string; text: string }[]; unread: number }

export const chatReducer = createReducer<ChatState>(
  { messages: [], unread: 0 },
  builder => {
    builder
      .addCase(messageReceived, (state, action) => {
        state.messages.push(action.payload);
        state.unread += 1;
      })
      .addCase(loggedOut, () => ({ messages: [], unread: 0 }));
  },
);
```

## extraReducers and the builder

`reducers` creates **new** actions owned by the slice. `extraReducers` lets the slice
respond to actions defined **elsewhere**: other slices, `createAction`, `createAsyncThunk`,
RTK Query endpoints.

```ts
import { createSlice, isAnyOf } from '@reduxjs/toolkit';
import { loggedOut } from '../auth/authSlice';
import { fetchTodos, saveTodo } from './todosThunks';

const todosSlice = createSlice({
  name: 'todos',
  initialState: { items: [] as Todo[], status: 'idle', saving: false },
  reducers: { /* ... */ },
  extraReducers: builder => {
    builder
      // 1. addCase: one exact action type
      .addCase(loggedOut, () => initialState)
      .addCase(fetchTodos.fulfilled, (state, action) => {
        state.items = action.payload;
        state.status = 'succeeded';
      })
      // 2. addMatcher: any action where the matcher returns true
      .addMatcher(isAnyOf(fetchTodos.pending, saveTodo.pending), state => {
        state.status = 'loading';
      })
      .addMatcher(
        action => action.type.endsWith('/rejected'),
        (state, action) => { state.status = 'failed'; },
      )
      // 3. addDefaultCase: runs if no case or matcher handled the action
      .addDefaultCase(() => {});
  },
});
```

:::warning Builder order is enforced
You must call all `addCase` first, then `addMatcher`, then at most one `addDefaultCase`. RTK
throws if you call them out of order. Note that **several** matchers can run for one action
(all matching ones run in order, after the matching `addCase`), while `addDefaultCase` only
runs if nothing else matched.
:::

### Built-in matchers

| Matcher | Matches |
|---------|---------|
| `isAnyOf(a, b, ...)` | any of the given action creators or matchers |
| `isAllOf(a, b, ...)` | all of the given matchers |
| `isPending(...thunks)` | `pending` of the given thunks (or any thunk if none given) |
| `isFulfilled(...thunks)` | `fulfilled` |
| `isRejected(...thunks)` | `rejected` |
| `isRejectedWithValue(...thunks)` | rejected via `rejectWithValue` |
| `isAsyncThunkAction(...thunks)` | any lifecycle action |

:::tip A global loading or error slice with matchers
```ts
builder.addMatcher(isRejectedWithValue, (state, action) => {
  state.lastError = String(action.payload);
});
```
One matcher can catch rejected actions from every thunk in the app.
:::

## RTK 2.0 changes you must know

RTK 2.0 (December 2023, with Redux 5, react-redux 9 and Reselect 5) modernized a lot. Older
tutorials may show code that no longer works.

### Object syntax for extraReducers removed

```ts
// RTK 1.x only — REMOVED in RTK 2 (throws)
extraReducers: {
  [fetchTodos.fulfilled]: (state, action) => { /* ... */ },
},

// RTK 2: builder callback only
extraReducers: builder => {
  builder.addCase(fetchTodos.fulfilled, (state, action) => { /* ... */ });
},
```

The same applies to `createReducer`: only the builder callback form remains.

### middleware and enhancers callbacks only

`configureStore({ middleware: [...] })` is gone. Use
`middleware: getDefaultMiddleware => getDefaultMiddleware().concat(...)`.

### Selectors inside createSlice

Slices can now define selectors next to the reducers. They receive the **slice state**, and
`slice.selectors` wraps them to accept the **root state** (assuming the slice is mounted at
`slice.reducerPath`, which defaults to `name`).

```ts
const cartSlice = createSlice({
  name: 'cart',
  initialState: { items: [] as CartItem[] },
  reducers: { /* ... */ },
  selectors: {
    selectItems: state => state.items,
    selectCount: state => state.items.reduce((n, i) => n + i.qty, 0),
    selectById: (state, id: string) => state.items.find(i => i.id === id),
  },
});

export const { selectItems, selectCount, selectById } = cartSlice.selectors;

// In a component: root state is passed, the wrapper reads state.cart for you
const count = useSelector(selectCount);
const mug = useSelector(state => selectById(state, 'p1'));

// Mounted somewhere else? Get selectors for a custom location
const nested = cartSlice.getSelectors((root: RootState) => root.shop.cart);
```

### combineSlices and lazy-loaded slices

`combineSlices` builds a root reducer from slices (using each slice's `reducerPath`), RTK
Query APIs, and plain reducer maps. It can also **inject** slices later, which is perfect for
code splitting.

```ts
// app/rootReducer.ts
import { combineSlices } from '@reduxjs/toolkit';
import { authSlice } from '../features/auth/authSlice';
import { api } from '../services/api';

// Declare lazy slices here (module augmentation from each lazy file, see below)
export interface LazyLoadedSlices {}

export const rootReducer = combineSlices(authSlice, api)
  .withLazyLoadedSlices<LazyLoadedSlices>();

export type RootState = ReturnType<typeof rootReducer>;
```

```ts
// features/reports/reportsSlice.ts — loaded only when the Reports page is opened
import { createSlice, type PayloadAction, type WithSlice } from '@reduxjs/toolkit';
import { rootReducer } from '../../app/rootReducer';

const reportsSlice = createSlice({
  name: 'reports',
  initialState: { rows: [] as string[] },
  reducers: {
    rowsLoaded: (state, action: PayloadAction<string[]>) => {
      state.rows = action.payload;
    },
  },
  selectors: { selectRows: state => state.rows },
});

declare module '../../app/rootReducer' {
  export interface LazyLoadedSlices extends WithSlice<typeof reportsSlice> {}
}

const injectedReportsSlice = reportsSlice.injectInto(rootReducer);
export const { selectRows } = injectedReportsSlice.selectors;
export const { rowsLoaded } = reportsSlice.actions;
```

```tsx
// Route-level code splitting
const ReportsPage = lazy(() => import('./features/reports/ReportsPage'));
```

:::concept How injection works
`combineSlices` returns a reducer that also has `.inject()`. Injecting adds the slice's reducer
to the internal map. The store's reducer reference does not change: the combined reducer reads
its map on each call, and RTK dispatches nothing special. Selectors from an injected slice
safely return the slice's **initial state** if called before the slice's first action, so
components never crash on `undefined`.
:::

:::note Other RTK 2 changes worth knowing
- `create.asyncThunk` inside `reducers: create => ({ ... })` lets slices define thunks
  directly, but requires a custom `buildCreateSlice({ creators: { asyncThunk:
  asyncThunkCreator } })`.
- Redux 5's `UnknownAction` replaces `AnyAction` in types; action `type` must be a string.
- Reselect 5 uses `weakMapMemoize` by default and adds dev checks (Selectors chapter).
- Typed helpers: `createAsyncThunk.withTypes<...>()`, `useSelector.withTypes<RootState>()`
  (TypeScript chapter).
- Packages are ESM-first with modern build output; no more UMD builds.
:::

## Putting it together: a complete feature

```tsx
// features/counter/counterSlice.ts
import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

const counterSlice = createSlice({
  name: 'counter',
  initialState: { value: 0, step: 1 },
  reducers: {
    incremented: state => { state.value += state.step; },
    decremented: state => { state.value -= state.step; },
    stepChanged: (state, action: PayloadAction<number>) => {
      state.step = action.payload;
    },
    reset: () => ({ value: 0, step: 1 }),
  },
  selectors: {
    selectValue: s => s.value,
    selectStep: s => s.step,
  },
});

export const { incremented, decremented, stepChanged, reset } = counterSlice.actions;
export const { selectValue, selectStep } = counterSlice.selectors;
export default counterSlice.reducer;
```

```tsx
// features/counter/Counter.tsx
import { useAppDispatch, useAppSelector } from '../../app/hooks';
import { incremented, decremented, stepChanged, reset, selectValue, selectStep }
  from './counterSlice';

export function Counter() {
  const value = useAppSelector(selectValue);
  const step = useAppSelector(selectStep);
  const dispatch = useAppDispatch();

  return (
    <div>
      <button onClick={() => dispatch(decremented())}>-</button>
      <strong>{value}</strong>
      <button onClick={() => dispatch(incremented())}>+</button>
      <input
        type="number"
        value={step}
        onChange={e => dispatch(stepChanged(Number(e.target.value) || 1))}
      />
      <button onClick={() => dispatch(reset())}>Reset</button>
    </div>
  );
}
```

```ts
// app/hooks.ts
import { useDispatch, useSelector } from 'react-redux';
import type { AppDispatch, RootState } from './store';

export const useAppDispatch = useDispatch.withTypes<AppDispatch>();
export const useAppSelector = useSelector.withTypes<RootState>();
```

## The reducers "creator callback" (RTK 2)

Besides the object form, `reducers` can be a **callback** that receives a `create` helper.
It makes the different kinds of case reducers explicit and lets a slice define async thunks
right next to its reducers.

```ts
import { asyncThunkCreator, buildCreateSlice, nanoid, type PayloadAction }
  from '@reduxjs/toolkit';

// Opt in once per app: the async thunk creator is not included by default
export const createAppSlice = buildCreateSlice({
  creators: { asyncThunk: asyncThunkCreator },
});

interface Todo { id: string; text: string }
interface TodosState { items: Todo[]; loading: boolean; error: string | null }

const todosSlice = createAppSlice({
  name: 'todos',
  initialState: { items: [], loading: false, error: null } as TodosState,
  reducers: create => ({
    // plain case reducer
    todoDeleted: create.reducer((state, action: PayloadAction<string>) => {
      state.items = state.items.filter(t => t.id !== action.payload);
    }),
    // case reducer with a prepare callback
    todoAdded: create.preparedReducer(
      (text: string) => ({ payload: { id: nanoid(), text } }),
      (state, action) => { state.items.push(action.payload); },
    ),
    // async thunk + its lifecycle reducers in one place
    fetchTodos: create.asyncThunk(
      async (_: void, { signal }) => {
        const res = await fetch('/api/todos', { signal });
        return (await res.json()) as Todo[];
      },
      {
        pending: state => { state.loading = true; state.error = null; },
        fulfilled: (state, action) => { state.items = action.payload; },
        rejected: (state, action) => { state.error = action.error.message ?? 'Failed'; },
        settled: state => { state.loading = false; }, // runs after fulfilled or rejected
      },
    ),
  }),
});

export const { todoDeleted, todoAdded, fetchTodos } = todosSlice.actions;
// dispatch(fetchTodos()) works like any createAsyncThunk
```

:::note When to use the callback form
It is optional. It shines when a slice owns its own async logic. For thunks shared between
several slices, a standalone `createAsyncThunk` plus `extraReducers` is still the clearer
choice. Both are fully supported in RTK 2.
:::

## A checklist for good slices

- The slice **name** is unique and matches its key in the root reducer (or `reducerPath`).
- Action names describe **events** (`itemAdded`, `checkoutCompleted`), not setters.
- Reducers hold the logic ("fat reducers"); components just dispatch.
- Everything non-deterministic (ids, dates, random) is created in `prepare` or a thunk.
- Selectors live with the slice (in `selectors` or next to it) and are the only way
  components read the slice.
- The initial state is a complete, typed object, never `{} as State`.
- Cross-slice reactions use `extraReducers` with shared actions, not imports of other
  slices' internals.

## Practice

:::question Q1. What does configureStore add by default?
**Answer:** It combines slice reducers if you pass an object, adds the thunk middleware,
adds dev-only immutability, serializability and action-creator checks, enables Redux
DevTools support (on by default), and adds the `autoBatchEnhancer`.
:::

:::question Q2. What does createSlice generate from one reducers entry named itemAdded in slice "cart"?
**Answer:** An action type `'cart/itemAdded'`, an action creator `cartSlice.actions.itemAdded`
(with `.type` and `.match`) that puts its argument into `payload`, and a case in
`cartSlice.reducer` that runs your function with an Immer draft.
:::

:::question Q3. What are Immer's two golden rules?
**Answer:** (1) Either mutate the draft or return a new value, never both. (2) Avoid arrow
functions that implicitly return an assignment (`s => (s.x = 1)`); use braces so nothing is
returned. Also: primitive slice state must be returned, and reassigning `state` does nothing.
:::

:::question Q4. What happens here?
```js
reducers: { toggled: state => (state.open = !state.open) }
```
**Answer:** Immer throws an error. The arrow function both mutates the draft and returns the
new boolean value, which Immer treats as "mutated and returned a value". Wrap the body in
braces.
:::

:::question Q5. When should you use extraReducers instead of reducers?
**Answer:** Use `reducers` to define new actions owned by this slice. Use `extraReducers` to
respond to actions defined elsewhere: other slices, `createAction`, `createAsyncThunk`
lifecycle actions, and RTK Query matchers.
:::

:::question Q6. Why use a prepare callback?
**Answer:** To build the action's payload (and optional `meta`/`error`) outside the reducer,
especially non-deterministic values like `nanoid()` ids and timestamps, and to accept several
arguments. It keeps the reducer pure.
:::

:::question Q7. Name four breaking changes in RTK 2.
**Answer:** The object syntax for `extraReducers` and `createReducer` was removed (builder
only); `middleware` and `enhancers` in `configureStore` must be callbacks; `AnyAction` was
replaced by `UnknownAction` and action types must be strings (Redux 5); Reselect 5 changed the
default memoizer to `weakMapMemoize`. New features include slice `selectors`, `combineSlices`
with lazy injection, and the action-creator check.
:::

:::question Q8. What does this log?
```js
const s = createSlice({
  name: 'n',
  initialState: 5,
  reducers: { inc: st => { st += 1; } },
});
console.log(s.reducer(5, s.actions.inc()));
```
**Answer:** `5`. The state is a primitive number, so `st += 1` only changes a local
variable; nothing is returned, so Immer keeps the original. Write `inc: st => st + 1`.
:::

:::exercise Convert a classic reducer to createSlice
Convert this to a slice named `todos` with a `prepare` callback for `todoAdded`.

```js
const ADD = 'ADD_TODO', TOGGLE = 'TOGGLE_TODO';
let id = 0;
export const addTodo = text => ({ type: ADD, payload: { id: ++id, text, done: false } });
export const toggleTodo = id => ({ type: TOGGLE, payload: id });
export default function todos(state = [], action) {
  switch (action.type) {
    case ADD: return [...state, action.payload];
    case TOGGLE:
      return state.map(t => (t.id === action.payload ? { ...t, done: !t.done } : t));
    default: return state;
  }
}
```

**Solution**

```ts
import { createSlice, nanoid, type PayloadAction } from '@reduxjs/toolkit';

interface Todo { id: string; text: string; done: boolean }

const todosSlice = createSlice({
  name: 'todos',
  initialState: [] as Todo[],
  reducers: {
    todoAdded: {
      reducer(state, action: PayloadAction<Todo>) {
        state.push(action.payload);
      },
      prepare(text: string) {
        return { payload: { id: nanoid(), text, done: false } };
      },
    },
    todoToggled(state, action: PayloadAction<string>) {
      const todo = state.find(t => t.id === action.payload);
      if (todo) todo.done = !todo.done;
    },
  },
});

export const { todoAdded, todoToggled } = todosSlice.actions;
export default todosSlice.reducer;
```

Why it works: `createSlice` generates the types and creators; Immer lets you write `push` and
direct assignment safely; `prepare` keeps id generation out of the reducer.
:::

:::exercise Reset every slice on logout with extraReducers
Create a shared `loggedOut` action with `createAction`. Make `cart` and `profile` slices reset
on it, and make a `ui` slice show a "Signed out" toast.

**Solution**

```ts
// app/actions.ts
import { createAction } from '@reduxjs/toolkit';
export const loggedOut = createAction('auth/loggedOut');

// features/cart/cartSlice.ts
const cartInitial = { items: [] as CartItem[] };
export const cartSlice = createSlice({
  name: 'cart',
  initialState: cartInitial,
  reducers: { /* ... */ },
  extraReducers: builder => builder.addCase(loggedOut, () => cartInitial),
});

// features/profile/profileSlice.ts
export const profileSlice = createSlice({
  name: 'profile',
  initialState: { data: null as Profile | null },
  reducers: {},
  extraReducers: builder => builder.addCase(loggedOut, state => { state.data = null; }),
});

// features/ui/uiSlice.ts
export const uiSlice = createSlice({
  name: 'ui',
  initialState: { toast: null as string | null },
  reducers: {},
  extraReducers: builder =>
    builder.addCase(loggedOut, state => { state.toast = 'Signed out'; }),
});
```

Why it works: one dispatched event reaches every slice. Each slice decides its own reaction.
Note the `cart` case returns a new value (no mutation) while the others mutate; each case
follows Immer's "one or the other" rule.
:::

:::exercise Lazy-load a slice with combineSlices
Create a root reducer with `authSlice` static and a lazily injected `adminSlice`. Show how a
component reads `adminSlice` state safely before and after injection.

**Solution**

```ts
// app/rootReducer.ts
import { combineSlices } from '@reduxjs/toolkit';
import { authSlice } from '../features/auth/authSlice';

export interface LazyLoadedSlices {}
export const rootReducer = combineSlices(authSlice)
  .withLazyLoadedSlices<LazyLoadedSlices>();

// features/admin/adminSlice.ts
import { createSlice, type PayloadAction, type WithSlice } from '@reduxjs/toolkit';
import { rootReducer } from '../../app/rootReducer';

const adminSlice = createSlice({
  name: 'admin',
  initialState: { users: [] as string[] },
  reducers: {
    usersLoaded: (s, a: PayloadAction<string[]>) => { s.users = a.payload; },
  },
  selectors: { selectUsers: s => s.users },
});

declare module '../../app/rootReducer' {
  export interface LazyLoadedSlices extends WithSlice<typeof adminSlice> {}
}

const injected = adminSlice.injectInto(rootReducer);
export const { selectUsers } = injected.selectors;
export const { usersLoaded } = adminSlice.actions;

// features/admin/AdminPage.tsx (loaded with React.lazy)
export default function AdminPage() {
  const users = useAppSelector(selectUsers); // [] until data arrives, never undefined
  return <ul>{users.map(u => <li key={u}>{u}</li>)}</ul>;
}
```

Why it works: importing the admin module runs `injectInto`, adding the reducer to the root's
map. Injected selectors fall back to the slice's initial state when the key is missing, and
module augmentation keeps `RootState` typed with `admin` as an optional key.
:::

:::remember
- Redux Toolkit is the official way to write Redux: same concepts, far less code.
- `configureStore` adds thunk, dev-only checks (mutation, serializability, action creator),
  DevTools and auto-batching.
- `createSlice` generates action types `name/key`, action creators and the reducer.
- Immer gives reducers a draft: mutate it or return a new value, never both.
- Use `prepare` for ids, timestamps and multi-argument creators.
- `createAction` and `createReducer` cover actions and reducers not tied to one slice.
- `extraReducers` with the builder: `addCase`, then `addMatcher`, then `addDefaultCase`.
- RTK 2: builder-only syntax, callback-only middleware, slice `selectors`, and
  `combineSlices` with `inject` for lazy-loaded slices.
:::
