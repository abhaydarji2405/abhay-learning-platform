# Connecting React: react-redux

:::goals
- Put a store into a React app with `<Provider>`
- Read state with `useSelector` and understand exactly when it causes a re-render
- Avoid the "returning a new object" pitfall with multiple selectors, `shallowEqual` and
  memoized selectors
- Dispatch with `useDispatch` and read the raw store with `useStore`
- Read and write legacy `connect()` code with `mapStateToProps`, `mapDispatchToProps` and
  `ownProps`
- Explain why components re-render, how batching works, and what "zombie children" were
:::

## The job react-redux does

:::eli10 A newspaper delivery service
The store is a newspaper printing press. Your components are houses. Without help, every
house would have to walk to the press and check "is there a new edition?" all day long.
react-redux is the delivery service: when a new edition is printed, it checks each house's
**subscription** ("I only read the sports page") and only knocks on the door if that page
actually changed.
:::

Redux knows nothing about React. The `react-redux` package (version 9 for React 18/19) is the
official bridge. It does three things:

1. Makes the store available to every component (via React context).
2. Subscribes components to the store and re-runs their selectors after each action.
3. Re-renders a component **only** when the data it selected has changed.

```bash
npm install @reduxjs/toolkit react-redux
```

## Provider

`<Provider>` puts the store into React context so any component below it can reach it.

```jsx
// main.jsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { store } from './app/store';
import App from './App';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Provider store={store}>
      <App />
    </Provider>
  </StrictMode>,
);
```

```js
// app/store.js
import { configureStore } from '@reduxjs/toolkit';
import counterReducer from '../features/counter/counterSlice';

export const store = configureStore({ reducer: { counter: counterReducer } });
```

:::concept Context holds the store, not the state
A key detail: Provider puts the **store object** in context, and that reference never
changes. So context itself never triggers re-renders. Updates flow through store
subscriptions instead, which is what lets react-redux re-render only the components whose
selected data changed. This is the main difference from putting state directly into Context.
:::

## useSelector

:::eli10 Telling the delivery person what page you read
`useSelector` is how a component says "I only care about this bit". You give it a small
function that picks the bit out of the whole newspaper. After every new edition, the delivery
person runs your picker again and compares: same as last time? No knock. Different? Knock,
and the component re-renders.
:::

```jsx
import { useSelector } from 'react-redux';

function CounterValue() {
  const value = useSelector(state => state.counter.value);
  return <p>Count: {value}</p>;
}
```

A **selector** is a function `(state) => someValue`. `useSelector`:

1. Calls your selector with the current store state during render and returns the result.
2. Subscribes to the store.
3. After **every dispatched action**, calls your selector again with the new state.
4. Compares the new result with the previous one using **strict reference equality (`===`)**.
5. If different, forces the component to re-render. If the same, does nothing.

### How it subscribes under the hood

```mermaid
sequenceDiagram
  participant Comp as Component
  participant Hook as useSelector
  participant USES as useSyncExternalStore
  participant Store
  Comp->>Hook: render and call useSelector
  Hook->>USES: subscribe and getSnapshot
  USES->>Store: subscribe listener
  Store-->>USES: action dispatched so notify
  USES->>Hook: run selector on new state
  Hook-->>USES: compare old and new result
  USES-->>Comp: schedule re-render only if changed
```

Since react-redux v8, `useSelector` is built on React's `useSyncExternalStore` (through the
`useSyncExternalStoreWithSelector` helper). See Volume 2 for that hook. It guarantees that
during concurrent rendering every component reads the **same snapshot** of the store, so you
never get "tearing" (half the screen showing old state and half new state).

```js
// Conceptual version of useSelector (the real one adds dev checks and caching)
import { useContext, useSyncExternalStore, useRef } from 'react';
import { ReactReduxContext } from 'react-redux';

function useSelectorSketch(selector, equalityFn = Object.is) {
  const { store } = useContext(ReactReduxContext);
  const last = useRef({ state: undefined, selected: undefined });

  const getSelection = () => {
    const state = store.getState();
    if (state === last.current.state) return last.current.selected; // state same
    const selected = selector(state);
    if (equalityFn(selected, last.current.selected)) {
      last.current.state = state;
      return last.current.selected; // keep old reference → no re-render
    }
    last.current = { state, selected };
    return selected;
  };

  return useSyncExternalStore(store.subscribe, getSelection);
}
```

### The "new object" pitfall

:::warning A selector that returns a new object re-renders on every action
```jsx
// BAD: new object every time → === is always false → re-renders after EVERY action
const { value, step } = useSelector(state => ({
  value: state.counter.value,
  step: state.counter.step,
}));

// BAD: filter/map always return new arrays
const done = useSelector(state => state.todos.filter(t => t.done));
```
Even if nothing about the counter changed, any unrelated action (typing in a search box
somewhere) builds a new object, `===` fails, and the component re-renders. In development,
react-redux 9 warns: *"Selector unknown returned a different result when called with the same
parameters"* (the `stabilityCheck`).
:::

Three fixes, in order of preference:

```jsx
// Fix 1: call useSelector several times, each returning a primitive or existing reference
const value = useSelector(state => state.counter.value);
const step = useSelector(state => state.counter.step);

// Fix 2: shallowEqual compares each top-level field with ===
import { shallowEqual, useSelector } from 'react-redux';
const { value, step } = useSelector(
  state => ({ value: state.counter.value, step: state.counter.step }),
  shallowEqual,
);

// Fix 3: a memoized selector (createSelector) returns the same reference
// when its inputs have not changed — see the Selectors chapter
import { createSelector } from '@reduxjs/toolkit';
const selectDone = createSelector(
  [state => state.todos],
  todos => todos.filter(t => t.done),
);
const done = useSelector(selectDone);
```

:::concept What shallowEqual actually does
`shallowEqual(a, b)` returns true if both have the same keys and each value is `===` equal.
It does **not** look inside nested objects. So
`shallowEqual({ list: arr1 }, { list: arr2 })` is false unless `arr1 === arr2`. It is cheap,
but it only helps when the object's fields are themselves stable references or primitives.
:::

### Selecting the whole state

```jsx
const state = useSelector(state => state); // re-renders on EVERY change anywhere
```

Never do this. react-redux warns in dev (the `identityFunctionCheck`). Select the smallest
value you need.

### Selectors that take arguments

```jsx
function TodoItem({ id }) {
  const todo = useSelector(state => state.todos.entities[id]); // closes over the prop
  return <li>{todo.text}</li>;
}
```

The inline selector is a new function on each render. That is fine: `useSelector` simply
calls the latest one. For memoized selectors with arguments, see the Selectors chapter.

:::tip Select ids in lists, entities in items
For long lists, have the parent select only the array of ids, and each `<Item id>` select
its own entity. Then editing one item re-renders only that item, not the whole list.

```jsx
function TodoList() {
  const ids = useSelector(state => state.todos.ids); // changes only on add/remove/reorder
  return <ul>{ids.map(id => <TodoItem key={id} id={id} />)}</ul>;
}
```
:::

## useDispatch

```jsx
import { useDispatch, useSelector } from 'react-redux';
import { incremented, amountAdded } from './counterSlice';

function Counter() {
  const value = useSelector(state => state.counter.value);
  const dispatch = useDispatch();

  return (
    <div>
      <span>{value}</span>
      <button onClick={() => dispatch(incremented())}>+1</button>
      <button onClick={() => dispatch(amountAdded(5))}>+5</button>
    </div>
  );
}
```

`useDispatch()` returns the store's `dispatch`. Its reference is **stable** (it does not
change between renders) as long as the store does not change, so it is safe in dependency
arrays and does not break `React.memo` on children.

```jsx
const onAdd = useCallback(text => dispatch(todoAdded(text)), [dispatch]);
```

## useStore

`useStore()` returns the store object itself. It does **not** subscribe, so the component
will not re-render when state changes.

```jsx
import { useStore } from 'react-redux';

function ExportButton() {
  const store = useStore();
  const exportData = () => {
    const json = JSON.stringify(store.getState().todos); // read on demand
    navigator.clipboard.writeText(json);
  };
  return <button onClick={exportData}>Copy todos as JSON</button>;
}
```

:::tip When useStore is the right tool
Use it when you need the **latest** state inside an event handler but do not want to
re-render whenever that state changes, or for advanced cases like injecting reducers. For
rendering data, always use `useSelector`. In thunks you already have `getState`.
:::

## The legacy connect() API

Before hooks (2019), components were connected with a higher-order component. You will meet
it in many existing codebases, so you must be fluent in it. It still works in react-redux 9.

:::eli10 A wrapper that hands in props
`connect` is like a parcel wrapper. It wraps your component in a box. The box reads the store
and hands your component ready-made props: some data, and some "buttons" that dispatch
actions. Your component never sees the store at all.
:::

```jsx
import { connect } from 'react-redux';
import { todoToggled, todoDeleted } from './todosSlice';

function TodoItem({ todo, isSelected, onToggle, onDelete }) {
  return (
    <li className={isSelected ? 'selected' : ''}>
      <input type="checkbox" checked={todo.done} onChange={onToggle} />
      {todo.text}
      <button onClick={onDelete}>x</button>
    </li>
  );
}

// 1. Which state does this component need? (ownProps = props passed by the parent)
const mapStateToProps = (state, ownProps) => ({
  todo: state.todos.entities[ownProps.id],
  isSelected: state.ui.selectedTodoId === ownProps.id,
});

// 2. Which actions can it dispatch? (function form, uses ownProps)
const mapDispatchToProps = (dispatch, ownProps) => ({
  onToggle: () => dispatch(todoToggled(ownProps.id)),
  onDelete: () => dispatch(todoDeleted(ownProps.id)),
});

export default connect(mapStateToProps, mapDispatchToProps)(TodoItem);

// Parent usage: <ConnectedTodoItem id="t1" />
```

### mapDispatchToProps: object shorthand

```jsx
// Object shorthand: each action creator is wrapped in dispatch automatically
const mapDispatch = { todoToggled, todoDeleted };
export default connect(mapStateToProps, mapDispatch)(TodoItem);
// Inside the component: props.todoToggled(id) dispatches the action
```

### The connect() rules

| Argument | Signature | Notes |
|----------|-----------|-------|
| `mapStateToProps` | `(state, ownProps?) => object` | Runs after every action; return plain object. Declaring the `ownProps` param makes it also run when props change. |
| `mapDispatchToProps` | object, or `(dispatch, ownProps?) => object` | Object shorthand is recommended. Omit it and you get `props.dispatch`. |
| `mergeProps` | `(stateProps, dispatchProps, ownProps) => object` | Rarely needed; default merges all three. |
| `options` | `{ context, areStatePropsEqual, forwardRef, ... }` | Fine-tuning; rarely needed. |

:::concept connect() memoizes for you
The component returned by `connect` behaves like `React.memo`: it re-renders only if the
merged props (`stateProps + dispatchProps + ownProps`) are **shallowly** different. So
`mapStateToProps` should return the same values when nothing relevant changed; returning a
new array from `filter` inside it causes the same re-render problem as with `useSelector`.
:::

### Hooks versus connect

| | Hooks (`useSelector`, `useDispatch`) | `connect()` |
|---|---|---|
| Boilerplate | Less | More |
| TypeScript | Easy | Harder (`ConnectedProps` helper) |
| Separation of concerns | Component knows about Redux | Presentational component stays pure |
| Memoization | You add `React.memo` when needed | Built-in shallow prop memo |
| Recommended | Yes, for new code | Legacy; fine to keep, migrate gradually |

:::tip Migrating connect to hooks
Move `mapStateToProps` fields into `useSelector` calls, replace `mapDispatchToProps` with
`useDispatch`, and wrap the component in `React.memo` if it relied on connect's memoization
and its parent re-renders often.
:::

## Why does my component re-render?

A component connected with hooks re-renders when **any** of these happen:

1. **A selected value changed** (by `===` or your equality function).
2. **Its parent re-rendered** and it is not wrapped in `React.memo` (or its props changed).
3. **Its own state changed** (`useState`, `useReducer`).
4. **A context it reads changed.**

```mermaid
flowchart TD
  A["Action dispatched"] --> B["Reducers return new state"]
  B --> C["Store notifies subscribers"]
  C --> D["Each useSelector reruns its selector"]
  D --> E["Compare new result with old"]
  E -->|"same reference"| F["Skip this component"]
  E -->|"different"| G["Schedule re-render"]
  G --> H["React batches and renders"]
  H --> I["Commit DOM changes"]
```

:::warning useSelector does not stop parent-driven re-renders
`useSelector` only decides whether **the store** should re-render a component. If the parent
re-renders, children re-render too, as normal in React. Use `React.memo` on expensive children,
or rely on the React Compiler, which memoizes automatically.
:::

## Batching

:::eli10 One delivery trip, not five
If five newspapers are printed in the same second, the delivery person does not drive to your
house five times. They wait a moment and bring the latest edition in one trip.
:::

Since React 18, **automatic batching** groups all state updates that happen in the same tick
(in event handlers, timeouts, promises, anywhere) into one render.

```jsx
function onCheckout() {
  dispatch(cartLocked());
  dispatch(paymentStarted());
  dispatch(analyticsTracked('checkout'));
  // Three dispatches, three store notifications, but React renders once
}
```

:::note The batch() function is legacy
React-redux used to export `batch()` to group dispatches outside React event handlers. With
React 18+ automatic batching it is unnecessary; in react-redux 9 it is deprecated and simply
runs the callback. Redux Toolkit also has an `autoBatchEnhancer` (on by default in
`configureStore`) that delays notifying subscribers for low-priority actions such as RTK
Query's internal updates.
:::

### Zombie children and stale props

:::concept A historical bug react-redux solves for you
Imagine a list item that selects `state.todos[props.id].text`. You delete that todo. If the
child's subscription runs **before** the parent re-renders and removes it, the child's
selector runs with an `id` that no longer exists, and `state.todos[id].text` throws. That
child is a "zombie". `connect()` prevents this by notifying subscribers top-down through a
nested subscription tree. With hooks, react-redux catches errors thrown by selectors during
the subscription check and forces a re-render instead, and React re-renders parents first.
Still, write defensive selectors for items that may disappear:
`state.todos.entities[id]?.text`.
:::

## useSelector options and dev checks

`useSelector` accepts an equality function **or** an options object as its second argument.

```jsx
import { shallowEqual, useSelector } from 'react-redux';

// Equality function
const ids = useSelector(selectTodoIds, shallowEqual);

// Options object (react-redux 9)
const user = useSelector(selectUser, {
  equalityFn: (a, b) => a?.id === b?.id && a?.name === b?.name,
  devModeChecks: { stabilityCheck: 'never' }, // 'once' (default) | 'always' | 'never'
});
```

| Dev check | Warns when | Default |
|-----------|-----------|---------|
| `stabilityCheck` | The selector returns a different reference for the same state | `'once'` |
| `identityFunctionCheck` | The selector returns the whole state (`s => s`) | `'once'` |

Both run only in development. Treat their warnings as bugs: they point straight at the
selectors that cause wasted re-renders.

## Multiple stores and custom context

Redux recommends **one store per app**. Rarely (a micro-frontend embedding its own store, or
a library that uses Redux internally) you need two stores in one tree. Give the second one
its own context so the hooks do not mix them up.

```jsx
import { createContext } from 'react';
import { Provider, createDispatchHook, createSelectorHook } from 'react-redux';

const WidgetContext = createContext(null);

export const useWidgetSelector = createSelectorHook(WidgetContext);
export const useWidgetDispatch = createDispatchHook(WidgetContext);

export function WidgetRoot({ children }) {
  return (
    <Provider store={widgetStore} context={WidgetContext}>
      {children}
    </Provider>
  );
}
```

## Redux with server rendering and Next.js

On a server, one module-level store would be **shared between all users' requests**, leaking
one user's data into another's page. The rule: **create a new store per request** on the
server, and once per browser session on the client.

```tsx
// lib/store.ts
export const makeStore = () =>
  configureStore({
    reducer: rootReducer,
    middleware: gDM => gDM().concat(api.middleware),
  });
export type AppStore = ReturnType<typeof makeStore>;

// app/StoreProvider.tsx  (Next.js App Router)
'use client';
import { useRef } from 'react';
import { Provider } from 'react-redux';
import { makeStore, type AppStore } from '../lib/store';

export default function StoreProvider({ children }: { children: React.ReactNode }) {
  const storeRef = useRef<AppStore | null>(null);
  if (!storeRef.current) storeRef.current = makeStore(); // once per client session
  return <Provider store={storeRef.current}>{children}</Provider>;
}
```

:::warning Server Components cannot use Redux
React Server Components do not run hooks or subscribe to anything, so they cannot call
`useSelector` or `useDispatch`. Redux state lives in Client Components (`'use client'`).
Fetch data for Server Components on the server directly; use Redux for interactive client
state. React Volume 3 covers Server Components and Volume 5 covers the architecture.
:::

## Practice

:::question Q1. What does Provider put into context, and why not the state itself?
**Answer:** It puts the store object, whose reference never changes. Putting state in context
would re-render every consumer on every change. With the store in context, components
subscribe to the store and react-redux re-renders only those whose selected value changed.
:::

:::question Q2. When exactly does useSelector cause a re-render?
**Answer:** After an action is dispatched, react-redux re-runs the selector with the new
state and compares the result with the previous result using `===` (or the given equality
function). Only if they differ does it schedule a re-render. It also re-runs the selector
during render if the selector function or the state changed.
:::

:::question Q3. What is wrong with this, and give two fixes?
```jsx
const { user, theme } = useSelector(s => ({ user: s.auth.user, theme: s.ui.theme }));
```
**Answer:** It returns a new object every time, so `===` always fails and the component
re-renders after every action in the app. Fixes: two separate `useSelector` calls, or pass
`shallowEqual` as the second argument. A memoized selector would also work.
:::

:::question Q4. Does useDispatch return a new function on each render?
**Answer:** No. It returns the store's `dispatch`, which is stable for the lifetime of the
store. It is safe in dependency arrays and as a prop to memoized children.
:::

:::question Q5. When would you use useStore instead of useSelector?
**Answer:** When you need to read the latest state on demand (inside an event handler) without
subscribing the component to updates, or for advanced store work such as injecting reducers.
For anything rendered, use `useSelector`.
:::

:::question Q6. In connect(), what is ownProps and when does mapStateToProps re-run?
**Answer:** `ownProps` are the props passed to the connected component by its parent.
`mapStateToProps` re-runs after every store change, and if it declares a second parameter, it
also re-runs when the wrapper's props change.
:::

:::question Q7. What does this log when an unrelated action is dispatched?
```jsx
function A() {
  const n = useSelector(s => s.count);
  console.log('A');
  return <B />;
}
function B() {
  const items = useSelector(s => s.list.map(x => x * 2));
  console.log('B');
  return null;
}
```
**Answer:** It logs `B` only. `A` selects a number that did not change, so it skips. `B`'s
selector builds a new array each time, so `===` fails and `B` re-renders (and react-redux
warns in dev about an unstable selector).
:::

:::question Q8. Is batch() still needed with React 19?
**Answer:** No. React 18+ batches all updates in the same tick automatically, including those
in promises and timeouts. `batch()` is deprecated in react-redux 9.
:::

:::exercise Convert a connect() component to hooks
Rewrite this with hooks, keeping the same re-render behaviour.

```jsx
const mapState = (state, { id }) => ({ user: state.users.byId[id] });
const mapDispatch = { userFollowed };
function UserCard({ user, userFollowed }) {
  return <button onClick={() => userFollowed(user.id)}>Follow {user.name}</button>;
}
export default connect(mapState, mapDispatch)(UserCard);
```

**Solution**

```jsx
import { memo } from 'react';
import { useDispatch, useSelector } from 'react-redux';

function UserCard({ id }) {
  const user = useSelector(state => state.users.byId[id]);
  const dispatch = useDispatch();
  return (
    <button onClick={() => dispatch(userFollowed(user.id))}>Follow {user.name}</button>
  );
}

export default memo(UserCard);
```

Why it works: `useSelector` replaces `mapState`, `useDispatch` replaces `mapDispatch`, and
`memo` restores connect's built-in protection against parent-driven re-renders.
:::

:::exercise Stop the cart summary from over-rendering
`CartSummary` re-renders on every action. Fix it without `createSelector`.

```jsx
function CartSummary() {
  const summary = useSelector(state => ({
    count: state.cart.items.length,
    total: state.cart.items.reduce((s, i) => s + i.price * i.qty, 0),
  }));
  return <p>{summary.count} items, ${summary.total}</p>;
}
```

**Solution**

```jsx
const selectCartCount = state => state.cart.items.length;
const selectCartTotal = state =>
  state.cart.items.reduce((sum, i) => sum + i.price * i.qty, 0);

function CartSummary() {
  const count = useSelector(selectCartCount);
  const total = useSelector(selectCartTotal);
  return <p>{count} items, ${total}</p>;
}
```

Why it works: each selector returns a primitive number. Numbers compare by value with `===`,
so unrelated actions produce equal results and no re-render. (`reduce` still runs after every
action; memoize it if the cart can be large.)
:::

:::exercise Build a tiny useSelector with useSyncExternalStore
Implement `createUseSelector(store)` returning a `useSelector(selector)` hook that only
re-renders when the selected value changes. Use `useSyncExternalStore`.

**Solution**

```jsx
import { useRef, useSyncExternalStore, useCallback } from 'react';

export function createUseSelector(store) {
  return function useSelector(selector, isEqual = Object.is) {
    const cache = useRef(null);

    const getSnapshot = useCallback(() => {
      const next = selector(store.getState());
      if (cache.current && isEqual(cache.current.value, next)) {
        return cache.current.value; // same reference → React skips re-render
      }
      cache.current = { value: next };
      return next;
    }, [selector, isEqual]);

    return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot);
  };
}

const useAppSelector = createUseSelector(store);
// const count = useAppSelector(s => s.counter.value);
```

Why it works: `useSyncExternalStore` calls `getSnapshot` after each store notification and
re-renders only if the returned value changed by `Object.is`. Returning the cached reference
when values are equal makes object selectors with a custom `isEqual` safe too.
:::

:::remember
- `Provider` puts the store (a stable reference) in context; updates flow via subscriptions.
- `useSelector` re-runs your selector after every action and re-renders only if the result
  changed by `===`.
- Never return new objects or arrays from a plain selector: split selectors, use
  `shallowEqual`, or memoize with `createSelector`.
- `useDispatch` returns a stable `dispatch`; `useStore` reads the store without subscribing.
- `connect(mapStateToProps, mapDispatchToProps)` is legacy but common; it includes shallow
  prop memoization.
- Components also re-render when their parent re-renders; use `React.memo` where it matters.
- React 18+ batches dispatches automatically; `batch()` is deprecated.
- Select ids in lists and entities in items to keep re-renders small.
:::
