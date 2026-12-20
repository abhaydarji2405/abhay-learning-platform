# Redux Core from Scratch

:::goals
- Write actions, action types and action creators the classic way
- Write reducers that are pure, have a default state and handle unknown actions
- Learn the full store API: getState, dispatch, subscribe, replaceReducer
- Build your own `createStore` in about 30 lines and drive a vanilla JS page with it
- Understand why `createStore` is marked deprecated and named `legacy_createStore`
- Know why Redux Toolkit's `configureStore` is the recommended way today
:::

## Actions

:::eli10 An action is a sticky note that says what happened
An action is a little note you hand to the store. It does not do anything by itself. It only
says something like "a todo was added, its text is Buy milk". The store reads the note and
decides how the world changes.
:::

An action is a **plain JavaScript object** with a `type` property. By convention, any extra
data goes in `payload`.

```js
const action = {
  type: 'todos/added',               // what happened (a string)
  payload: { id: 't1', text: 'Buy milk' }, // the data needed to apply it
};
```

### Action type naming

The modern convention is `'domain/eventName'`: the feature, a slash, then a past-tense
event. Older code uses `SCREAMING_SNAKE_CASE` constants.

```js
// Modern (what Redux Toolkit generates)
'todos/added'
'todos/toggled'
'auth/loggedOut'

// Legacy style you will still meet in older codebases
const ADD_TODO = 'ADD_TODO';
const TOGGLE_TODO = 'TOGGLE_TODO';
```

:::note The Flux Standard Action (FSA) shape
Many libraries follow FSA: an action has `type` and may have `payload`, `error` (boolean) and
`meta`. If `error` is `true`, `payload` should be an `Error`. Redux Toolkit's action creators
follow FSA, and `createAsyncThunk` puts extra info in `meta` (like `requestId` and `arg`).
:::

:::warning Redux 5: type must be a string
Since Redux 5, `dispatch` throws if `action.type` is not a string. Symbols and numbers used
to work; now they do not. Action objects must also be plain objects (not class instances).
:::

### Action creators

An **action creator** is a function that builds an action. It saves typing, prevents typos and
is a natural place to generate IDs.

```js
let nextId = 1;

export const todoAdded = text => ({
  type: 'todos/added',
  payload: { id: `t${nextId++}`, text, done: false },
});

export const todoToggled = id => ({ type: 'todos/toggled', payload: id });

export const todosCleared = () => ({ type: 'todos/cleared' });

console.log(todoAdded('Buy milk'));
// → { type: 'todos/added', payload: { id: 't1', text: 'Buy milk', done: false } }
```

:::tip Action creators are not dispatchers
Calling `todoAdded('x')` only **returns** an object. Nothing happens until you pass that
object to `store.dispatch(...)`. Beginners often call the creator and wonder why the state
did not change.
:::

## Reducers

:::eli10 A reducer is a recipe card
A reducer is like a recipe card that says: "If you get this note and you have these
ingredients, here is the new dish." It never throws away the old dish; it makes a new one.
If it gets a note it does not understand, it just hands back the same dish.
:::

A reducer has the signature `(state, action) => newState`. Rules:

1. It must be **pure**: no side effects, same input → same output.
2. It must **not mutate** `state`; return a new object when something changes.
3. It must return the **current state** for actions it does not handle.
4. It must provide a **default state** for when `state` is `undefined` (the first call).

```js
const initialState = { items: [], filter: 'all' };

export function todosReducer(state = initialState, action) {
  switch (action.type) {
    case 'todos/added':
      return { ...state, items: [...state.items, action.payload] };

    case 'todos/toggled':
      return {
        ...state,
        items: state.items.map(t =>
          t.id === action.payload ? { ...t, done: !t.done } : t,
        ),
      };

    case 'todos/cleared':
      return { ...state, items: [] };

    case 'todos/filterChanged':
      return { ...state, filter: action.payload };

    default:
      return state; // unknown action: return the SAME reference
  }
}
```

:::concept Why return the same reference for unknown actions?
Every action goes to every reducer. If a reducer returned `{ ...state }` for unknown actions,
every slice would get a new reference on every action, and every connected component would
think its data changed. Returning the exact same object is what keeps unrelated parts of the
UI from re-rendering.
:::

:::warning Never return undefined
If a reducer returns `undefined` (for example, you forgot `return` in one `case`), Redux
throws: *"Given action ..., reducer ... returned undefined."* To represent "nothing", return
`null`.
:::

### Immutable update cheat sheet

| Goal | Immutable pattern |
|------|-------------------|
| Add to array | `[...arr, item]` |
| Remove from array | `arr.filter(x => x.id !== id)` |
| Update item in array | `arr.map(x => x.id === id ? { ...x, done: true } : x)` |
| Insert at index | `arr.toSpliced(i, 0, item)` |
| Replace at index | `arr.with(i, item)` |
| Sort without mutating | `arr.toSorted(compareFn)` |
| Update object key | `{ ...obj, key: value }` |
| Remove object key | `const { key, ...rest } = obj` |
| Update nested | `{ ...s, a: { ...s.a, b: value } }` |

:::tip ES2023 array methods are perfect for reducers
`toSorted`, `toReversed`, `toSpliced` and `with` return **new** arrays. Prefer them over
`sort`, `reverse` and `splice`, which mutate.
:::

## The store

:::eli10 The store is the shop that holds everything
The store is a little shop with three windows. At the first window you can **look** at what is
inside (getState). At the second you **hand in a note** to change something (dispatch). At the
third you **sign up for a text message** whenever something changes (subscribe).
:::

The store object has four methods:

| Method | What it does |
|--------|--------------|
| `getState()` | Returns the current state tree |
| `dispatch(action)` | Runs the reducer with the action and saves the result; returns the action |
| `subscribe(listener)` | Calls `listener()` after every dispatch; returns an `unsubscribe` function |
| `replaceReducer(next)` | Swaps the root reducer (used for code splitting and hot reloading) |

```js
import { legacy_createStore as createStore } from 'redux';

const store = createStore(todosReducer);

const unsubscribe = store.subscribe(() => {
  console.log('state now:', store.getState().items.length, 'todos');
});

store.dispatch(todoAdded('Buy milk'));   // → state now: 1 todos
store.dispatch(todoAdded('Walk dog'));   // → state now: 2 todos
store.dispatch(todoToggled('t1'));       // → state now: 2 todos

unsubscribe();
store.dispatch(todosCleared());          // (nothing logged — unsubscribed)
console.log(store.getState().items);     // → []
```

:::concept Listeners get no arguments
A subscriber is called with **no arguments**. It does not know which action ran or what
changed. It must call `getState()` and compare with what it saw before. That is exactly what
react-redux does for you: it re-runs each component's selector and compares the result.
:::

## Build createStore from scratch

Nothing teaches Redux like building it. Here is a faithful, simplified `createStore`.

```js
// my-redux.js
export function createStore(reducer, preloadedState, enhancer) {
  if (typeof preloadedState === 'function' && enhancer === undefined) {
    enhancer = preloadedState;          // createStore(reducer, enhancer)
    preloadedState = undefined;
  }
  if (enhancer) return enhancer(createStore)(reducer, preloadedState);

  let currentReducer = reducer;
  let state = preloadedState;
  let listeners = new Set();
  let isDispatching = false;

  function getState() {
    if (isDispatching) throw new Error('Do not read state while reducing');
    return state;
  }

  function subscribe(listener) {
    listeners.add(listener);
    return function unsubscribe() { listeners.delete(listener); };
  }

  function dispatch(action) {
    if (typeof action?.type !== 'string') throw new Error('action.type must be a string');
    if (isDispatching) throw new Error('Reducers may not dispatch actions');
    try {
      isDispatching = true;
      state = currentReducer(state, action);
    } finally {
      isDispatching = false;
    }
    [...listeners].forEach(l => l()); // snapshot: safe if a listener unsubscribes
    return action;
  }

  function replaceReducer(nextReducer) {
    currentReducer = nextReducer;
    dispatch({ type: '@@redux/REPLACE' });
  }

  dispatch({ type: '@@redux/INIT' }); // fill state from reducer defaults
  return { getState, dispatch, subscribe, replaceReducer };
}
```

Walk through what happens:

1. `createStore(todosReducer)` stores the reducer, sets `state = undefined`.
2. It dispatches a private `@@redux/INIT` action. The reducer receives `undefined` state, so
   its default parameter kicks in, and it returns `initialState` (no case matches).
3. `dispatch(action)` calls the reducer with current state and the action, saves the result,
   then calls every listener.
4. `subscribe` adds a function to the set and returns a way to remove it.

:::concept Details the real Redux adds
The real implementation (Redux 5) also: checks the action is a plain object; uses a random
suffix on internal action types (`@@redux/INIT.x.y.z`) so reducers never match them by
accident; keeps `currentListeners` and `nextListeners` maps so listeners added or removed
during a dispatch only take effect on the next dispatch; throws if you call `subscribe` or
`getState` inside a reducer; and supports the `Symbol.observable` interop so a store can be
used as an Observable (for RxJS).
:::

:::warning Listeners run after every dispatch
Even if state did not change, every listener runs. For 500 connected components that is 500
selector calls per action. Selectors must therefore be cheap. This is why memoized selectors
matter in big apps (see the Selectors chapter).
:::

## Use it with vanilla JavaScript

Redux does not need React. Here is a complete counter-plus-todos page using our own store.

```html
<!doctype html>
<html>
  <body>
    <form id="add">
      <input id="text" placeholder="What to do?" />
      <button>Add</button>
    </form>
    <p id="count"></p>
    <ul id="list"></ul>
    <script type="module" src="./app.js"></script>
  </body>
</html>
```

```js
// app.js
import { createStore } from './my-redux.js';

let id = 0;
const todoAdded = text => ({
  type: 'todos/added',
  payload: { id: ++id, text, done: false },
});
const todoToggled = todoId => ({ type: 'todos/toggled', payload: todoId });

function todos(state = [], action) {
  switch (action.type) {
    case 'todos/added':
      return [...state, action.payload];
    case 'todos/toggled':
      return state.map(t => (t.id === action.payload ? { ...t, done: !t.done } : t));
    default:
      return state;
  }
}

const store = createStore(todos);

// "View": render from state
const list = document.querySelector('#list');
const count = document.querySelector('#count');

let lastRendered;
function render() {
  const state = store.getState();
  if (state === lastRendered) return; // cheap change detection
  lastRendered = state;

  count.textContent = `${state.filter(t => !t.done).length} left`;
  list.replaceChildren(
    ...state.map(t => {
      const li = document.createElement('li');
      li.textContent = t.text;
      li.style.textDecoration = t.done ? 'line-through' : 'none';
      li.onclick = () => store.dispatch(todoToggled(t.id)); // UI → action
      return li;
    }),
  );
}

store.subscribe(render);
render();

// UI events → actions
document.querySelector('#add').addEventListener('submit', e => {
  e.preventDefault();
  const input = document.querySelector('#text');
  if (input.value.trim()) store.dispatch(todoAdded(input.value.trim()));
  input.value = '';
});
```

The loop is complete: **event → action → dispatch → reducer → new state → subscriber →
render**. React plus react-redux does the same thing, only more efficiently.

```mermaid
flowchart LR
  E["DOM event"] --> AC["Action creator"]
  AC -->|"action object"| D["store.dispatch"]
  D --> R["Reducer"]
  R -->|"new state"| S["Store state"]
  S -->|"notify"| L["Listener render"]
  L -->|"getState"| S
  L --> DOM["Updated DOM"]
```

## replaceReducer in practice

`replaceReducer` swaps the reducer while keeping the current state. Two main uses:

1. **Hot module replacement:** when a reducer file changes in development, swap in the new
   code without losing state.
2. **Code splitting:** when a lazy-loaded feature arrives, add its reducer to the root.

```js
// Simple reducer registry for lazy features
import { combineReducers } from 'redux';

const staticReducers = { todos };
const asyncReducers = {};

export function injectReducer(store, key, reducer) {
  if (asyncReducers[key]) return;
  asyncReducers[key] = reducer;
  store.replaceReducer(combineReducers({ ...staticReducers, ...asyncReducers }));
}
```

:::note Modern alternative
Redux Toolkit 2 has `combineSlices`, which supports lazy injection with `rootReducer.inject`
and type safety, so you rarely call `replaceReducer` yourself. See the Redux Toolkit chapter.
:::

## Why createStore is "legacy"

If you write `import { createStore } from 'redux'` in Redux 4.2+ or Redux 5, your editor
shows `createStore` with a strike-through, marked `@deprecated`.

:::eli10 The old bicycle still rides
The shop still sells the old bicycle and it still works perfectly. But the label on it says
"we recommend the new model, it has brakes and lights built in". That is all the deprecation
means. Nothing breaks.
:::

- `createStore` is **not** going to be removed. It works and will keep working.
- The deprecation is a **visual nudge** to use Redux Toolkit's `configureStore`.
- If you need the plain function without the warning, import `legacy_createStore`:

```js
import { legacy_createStore as createStore } from 'redux';
```

### What configureStore gives you

```js
import { configureStore } from '@reduxjs/toolkit';

const store = configureStore({
  reducer: { todos },   // object → combineReducers is called for you
});
```

With one call, you get:

| Feature | Hand-written createStore | configureStore |
|---------|-------------------------|----------------|
| Combine slice reducers | `combineReducers` by hand | Pass an object |
| Thunk middleware | Install and wire `redux-thunk` | Included |
| Mutation check (dev) | None | Throws on accidental mutation |
| Serializability check (dev) | None | Warns on non-serializable values |
| Action creator check (dev) | None | Warns if you dispatch the creator itself |
| Redux DevTools | Manual `compose` setup | On by default (`devTools: true`) |
| Auto-batch enhancer | None | Included (helps RTK Query) |

:::tip What "legacy" Redux looks like in old code
When you open an older codebase you may see `createStore`, `applyMiddleware`, `compose`,
`window.__REDUX_DEVTOOLS_EXTENSION_COMPOSE__`, `SCREAMING_CASE` constants, hand-written
switch reducers and `connect()`. All of it still works. The Alternatives chapter shows how
to migrate step by step, file by file.
:::

## bindActionCreators

You will often see this helper in older code. It wraps each action creator so that calling
it **also dispatches** the action.

```js
import { bindActionCreators } from 'redux';

const actions = bindActionCreators({ todoAdded, todoToggled }, store.dispatch);

actions.todoAdded('Buy milk'); // same as store.dispatch(todoAdded('Buy milk'))
actions.todoToggled('t1');
```

It is exactly what `connect()`'s object shorthand for `mapDispatchToProps` does under the
hood. With hooks you rarely need it: `const dispatch = useDispatch()` and
`dispatch(todoAdded(text))` is clearer about what happens.

```js
// What bindActionCreators does, in five lines
function bindActionCreatorsSketch(creators, dispatch) {
  return Object.fromEntries(
    Object.entries(creators).map(([key, create]) => [
      key,
      (...args) => dispatch(create(...args)),
    ]),
  );
}
```

## The store lifecycle at a glance

```mermaid
flowchart TD
  A["createStore reducer"] --> B["Dispatch INIT action"]
  B --> C["Reducer returns default state"]
  C --> D["Store ready"]
  D --> E["dispatch action"]
  E --> F["Reducer computes next state"]
  F --> G["Call every listener"]
  G --> D
  D --> H["replaceReducer"]
  H --> I["Dispatch REPLACE action"]
  I --> D
```

## Beginner mistakes and their symptoms

| Mistake | Symptom | Fix |
|---------|---------|-----|
| Calling the action creator without `dispatch` | Nothing happens | `dispatch(todoAdded(x))` |
| `dispatch(todoAdded)` (no call) | Nothing happens, or a thunk runs with odd args | Call it: `todoAdded(x)` |
| Mutating `state` and returning it | UI does not update | Return a new object |
| Forgetting `default: return state` | State becomes `undefined`, Redux throws | Always handle unknown actions |
| Returning `{ ...state }` in `default` | Everything re-renders on every action | Return `state` itself |
| Async code in a reducer | Random results, lost updates | Move it to middleware (next chapter) |
| Storing a `Date` or class instance | DevTools and persistence break | Store strings and plain objects |

:::tip Read errors carefully
Redux's error messages are precise. "Actions must be plain objects" means you dispatched a
function without thunk middleware. "Reducers may not dispatch actions" means you called
`dispatch` inside a reducer. "Expected the root reducer to be a function" usually means a
wrong import (for example importing a slice object instead of `slice.reducer`).
:::

## Practice

:::question Q1. What is the difference between an action and an action creator?
**Answer:** An action is a plain object with a string `type` (and usually a `payload`) that
describes what happened. An action creator is a function that returns such an object. Calling
the creator does not change state; you must pass its result to `dispatch`.
:::

:::question Q2. Why must a reducer return the existing state for unknown actions?
**Answer:** Every action reaches every reducer. Returning the same reference tells the rest of
the system "this slice did not change", so `combineReducers` can keep the parent reference
and react-redux can skip re-rendering components that read this slice.
:::

:::question Q3. What happens when you call createStore(reducer)? Describe the first state.
**Answer:** The store dispatches an internal init action (`@@redux/INIT...`) with
`state = undefined`. The reducer's default parameter supplies its initial state, and no case
matches the random init type, so the reducer returns that initial state. That becomes the
store's first state.
:::

:::question Q4. What does this print?
```js
const store = createStore((s = 0, a) => (a.type === 'inc' ? s + 1 : s));
store.subscribe(() => console.log('A', store.getState()));
const unsub = store.subscribe(() => console.log('B', store.getState()));
store.dispatch({ type: 'inc' });
unsub();
store.dispatch({ type: 'noop' });
```
**Answer:**
```text
A 1
B 1
A 1
```
Both listeners run after the first dispatch. After `unsub()`, only A runs. Listeners run even
when the state did not change (the `noop` dispatch).
:::

:::question Q5. Why is createStore marked deprecated? Will it be removed?
**Answer:** It is a visual nudge toward Redux Toolkit's `configureStore`, which adds good
defaults (thunk, dev checks, DevTools). It will not be removed; `legacy_createStore` is the
same function exported without the deprecation tag.
:::

:::question Q6. Why can't a reducer dispatch an action?
**Answer:** The store is in the middle of computing the next state. A nested dispatch would
start a new reduction on half-updated state and create cascading updates, the exact problem
Flux was invented to stop. Redux throws "Reducers may not dispatch actions". Follow-up work
belongs in middleware (thunks, listeners).
:::

:::question Q7. What is replaceReducer used for?
**Answer:** Swapping the root reducer at runtime while keeping current state: hot reloading
reducer code in development, and injecting reducers for lazy-loaded features (code
splitting). In RTK 2, `combineSlices` with `inject` covers the code-splitting case.
:::

:::exercise Add a middleware-free "logger" via subscribe
Using only `subscribe` and `getState`, log the previous and next state whenever the state
reference changes, and skip logging when nothing changed.

**Solution**

```js
function watchChanges(store, label = 'state') {
  let prev = store.getState();
  return store.subscribe(() => {
    const next = store.getState();
    if (next === prev) return;
    console.log(`${label} changed`, { prev, next });
    prev = next;
  });
}

const stop = watchChanges(store);
store.dispatch({ type: 'inc' });   // logs
store.dispatch({ type: 'noop' });  // no log: same reference
stop();
```

Why it works: reducers return the same reference when nothing changes, so a `===` check is a
correct and cheap way to detect changes. Note that a subscriber cannot see which action ran;
real loggers are middleware (next chapter).
:::

:::exercise Add an observable-style `select` helper to your store
Extend your `createStore` result with `select(selector, onChange)` that calls `onChange` only
when the selected value changes.

**Solution**

```js
function withSelect(store) {
  return {
    ...store,
    select(selector, onChange) {
      let current = selector(store.getState());
      onChange(current);
      return store.subscribe(() => {
        const next = selector(store.getState());
        if (!Object.is(next, current)) {
          current = next;
          onChange(next);
        }
      });
    },
  };
}

const s = withSelect(createStore(todos));
s.select(state => state.length, n => console.log('todo count', n));
s.dispatch(todoAdded('a'));       // → todo count 1
s.dispatch(todoToggled(1));       // (no log: length unchanged)
```

Why it works: this is the core idea of `useSelector`: run a selector after each dispatch,
compare with `Object.is`, and only notify when the selected value changed.
:::

:::exercise Add undo with a wrapping reducer
Write `createStoreWithHistory(reducer)` that wraps your store and adds `undo()`, restoring the
state before the last change. Do it without `replaceReducer`.

**Solution**

```js
function createStoreWithHistory(reducer) {
  const UNDO = 'history/undo';
  const history = [];

  function wrapped(state, action) {
    if (action.type === UNDO) return history.pop() ?? state;
    const next = reducer(state, action);
    if (next !== state && state !== undefined) history.push(state);
    return next;
  }

  const store = createStore(wrapped);
  return { ...store, undo: () => store.dispatch({ type: UNDO }) };
}

const h = createStoreWithHistory((s = 0, a) => (a.type === 'inc' ? s + 1 : s));
h.dispatch({ type: 'inc' });
h.dispatch({ type: 'inc' });
h.undo();
console.log(h.getState()); // → 1
```

Why it works: a wrapping reducer (a "higher-order reducer") sees every action first. Because
old states are immutable, pushing them onto an array keeps real snapshots. Note the history
array lives in a closure, not in state, to keep the example short; in a real app you would
keep `past` inside state so it is visible in devtools.
:::

:::remember
- An action is a plain object with a string `type`; an action creator returns one.
- Reducers are pure: default state, no mutation, return the same reference when unchanged.
- The store API is `getState`, `dispatch`, `subscribe`, `replaceReducer`.
- `createStore` dispatches an init action so reducers can supply their default state.
- Subscribers get no arguments and run after every dispatch; they must read and compare.
- Redux's core is about 30 lines of logic; everything else is conventions and add-ons.
- `createStore` is deprecated only as a nudge; `legacy_createStore` is the same function.
- Use Redux Toolkit's `configureStore` in new code: thunk, dev checks and DevTools included.
:::
