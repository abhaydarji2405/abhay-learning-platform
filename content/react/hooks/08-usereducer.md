# useReducer: State Updates as Named Events

:::goals
- Understand reducers, actions and dispatch in plain words
- Read the `useReducer` signature, including the lazy-init third argument
- Convert scattered `useState` logic into one clear reducer
- Write good reducers: pure, immutable, exhaustive, event-named actions
- Decide between `useState` and `useReducer`
- Combine `useReducer` with context to build a mini Redux (the bridge to Volume 4)
- Simplify immutable updates with Immer (`use-immer`)
:::

## The idea

:::eli10 The restaurant order slip
In a restaurant, you don't walk into the kitchen and cook your own food. You write an **order
slip** ("one pizza, extra cheese") and hand it to the waiter. The chef reads the slip and decides
how to make the food.

- The **order slip** is an **action**: `{ type: 'ordered_pizza', extraCheese: true }`.
- **Handing it over** is **dispatch**: `dispatch(slip)`.
- The **chef** is the **reducer**: a function that takes the current kitchen state and the slip,
  and returns the new state.

You only say **what happened**. The chef knows **how** to change things.
:::

With `useState`, your event handlers decide the new state directly. With `useReducer`, event
handlers describe **what happened**, and one function (the reducer) decides **how state
changes**. All update logic lives in one place.

## Signature

```jsx
const [state, dispatch] = useReducer(reducer, initialArg, init?);
```

| Part          | What it is                                                                |
|---------------|---------------------------------------------------------------------------|
| `reducer`     | Pure function `(state, action) => newState`                               |
| `initialArg`  | Initial state, or the argument passed to `init`                           |
| `init`        | Optional function: initial state = `init(initialArg)`, called once (lazy) |
| `state`       | Current state for this render                                             |
| `dispatch`    | Stable function. `dispatch(action)` schedules a re-render with `reducer(state, action)` |

`dispatch` returns nothing, has a stable identity (safe to omit from deps), and, like
`setState`, the new state is only visible on the next render.

## Basic example

```jsx
import { useReducer } from 'react';

function counterReducer(state, action) {
  switch (action.type) {
    case 'incremented':
      return { count: state.count + 1 };
    case 'decremented':
      return { count: state.count - 1 };
    case 'reset':
      return { count: 0 };
    case 'set':
      return { count: action.value };
    default:
      throw new Error(`Unknown action: ${action.type}`);
  }
}

function Counter() {
  const [state, dispatch] = useReducer(counterReducer, { count: 0 });

  return (
    <>
      <p>{state.count}</p>
      <button onClick={() => dispatch({ type: 'decremented' })}>-</button>
      <button onClick={() => dispatch({ type: 'incremented' })}>+</button>
      <button onClick={() => dispatch({ type: 'set', value: 100 })}>100</button>
      <button onClick={() => dispatch({ type: 'reset' })}>Reset</button>
    </>
  );
}
```

## Where the reducer name comes from

`Array.prototype.reduce` folds a list of values into one result. A React reducer folds a list
of **actions** into one **state**:

```js
const actions = [
  { type: 'incremented' },
  { type: 'incremented' },
  { type: 'set', value: 10 },
  { type: 'decremented' },
];
const finalState = actions.reduce(counterReducer, { count: 0 });
console.log(finalState); // → { count: 9 }
```

That's exactly what React does with the queue of dispatched actions during the next render.

## Real-world example: a todo list

First, the `useState` version with logic spread across handlers:

```jsx
function TodoApp() {
  const [todos, setTodos] = useState([]);

  function handleAdd(text) {
    setTodos([...todos, { id: Date.now(), text, done: false }]);
  }
  function handleToggle(id) {
    setTodos(todos.map((t) => (t.id === id ? { ...t, done: !t.done } : t)));
  }
  function handleDelete(id) {
    setTodos(todos.filter((t) => t.id !== id));
  }
  function handleClearDone() {
    setTodos(todos.filter((t) => !t.done));
  }
  // ...
}
```

Now with a reducer:

```jsx
function todosReducer(todos, action) {
  switch (action.type) {
    case 'added':
      return [...todos, { id: action.id, text: action.text, done: false }];
    case 'toggled':
      return todos.map((t) => (t.id === action.id ? { ...t, done: !t.done } : t));
    case 'deleted':
      return todos.filter((t) => t.id !== action.id);
    case 'cleared_done':
      return todos.filter((t) => !t.done);
    default:
      throw new Error(`Unknown action: ${action.type}`);
  }
}

function TodoApp() {
  const [todos, dispatch] = useReducer(todosReducer, []);

  return (
    <>
      <AddTodo
        onAdd={(text) => dispatch({ type: 'added', id: crypto.randomUUID(), text })}
      />
      <TodoList
        todos={todos}
        onToggle={(id) => dispatch({ type: 'toggled', id })}
        onDelete={(id) => dispatch({ type: 'deleted', id })}
      />
      <button onClick={() => dispatch({ type: 'cleared_done' })}>Clear completed</button>
    </>
  );
}
```

Notice that the random id is generated **in the event handler**, not in the reducer. Reducers
must be pure: same input, same output.

## A state machine with useReducer

Reducers shine when state has several fields that must change **together** and some transitions
are invalid. A fetch has four statuses; a reducer makes impossible combinations impossible.

```jsx
const initialState = { status: 'idle', data: null, error: null };

function fetchReducer(state, action) {
  switch (action.type) {
    case 'started':
      return { status: 'loading', data: state.data, error: null };
    case 'succeeded':
      return { status: 'success', data: action.data, error: null };
    case 'failed':
      return { status: 'error', data: null, error: action.error };
    case 'reset':
      return initialState;
    default:
      throw new Error(`Unknown action: ${action.type}`);
  }
}

function UserCard({ id }) {
  const [state, dispatch] = useReducer(fetchReducer, initialState);

  useEffect(() => {
    const controller = new AbortController();
    dispatch({ type: 'started' });
    fetch(`/api/users/${id}`, { signal: controller.signal })
      .then((r) => r.json())
      .then((data) => dispatch({ type: 'succeeded', data }))
      .catch((error) => {
        if (error.name !== 'AbortError') dispatch({ type: 'failed', error });
      });
    return () => controller.abort();
  }, [id]);

  if (state.status === 'loading') return <Spinner />;
  if (state.status === 'error') return <p>{state.error.message}</p>;
  return state.data ? <h2>{state.data.name}</h2> : null;
}
```

With three `useState` calls (`loading`, `data`, `error`) you could accidentally end up with
`loading: true` **and** `error` set. The reducer moves all fields atomically.

## Lazy initialisation (third argument)

```jsx
function createInitialState(username) {
  const saved = localStorage.getItem(`todos:${username}`);
  return saved ? JSON.parse(saved) : [];
}

function TodoApp({ username }) {
  // ❌ runs on every render
  // const [todos, dispatch] = useReducer(todosReducer, createInitialState(username));

  // ✅ init(initialArg) runs only once
  const [todos, dispatch] = useReducer(todosReducer, username, createInitialState);
}
```

The third argument also gives you a neat **reset**: reuse `init` in a reset action.

```jsx
function reducer(state, action) {
  switch (action.type) {
    case 'reset':
      return init(action.payload);
    // ...
  }
}
```

## Writing good reducers

:::tip The five rules of a good reducer
1. **Pure.** No fetches, timers, `Math.random()`, `Date.now()`, or logging side effects. Same
   `(state, action)` → same result. StrictMode calls reducers twice to check.
2. **Immutable.** Return new objects/arrays; never mutate `state`.
3. **Events, not setters.** Name actions after what happened (`'item_added'`,
   `'checkout_submitted'`), not `'set_items'`. One user event = one action, even if it changes
   many fields.
4. **Exhaustive.** Handle every action type; throw (or use TypeScript's `never`) on unknown types.
5. **Minimal actions.** Put the minimum data in the action; let the reducer compute the rest.
:::

### Exhaustive actions with TypeScript

```tsx
type Todo = { id: string; text: string; done: boolean };

type Action =
  | { type: 'added'; id: string; text: string }
  | { type: 'toggled'; id: string }
  | { type: 'deleted'; id: string };

function todosReducer(state: Todo[], action: Action): Todo[] {
  switch (action.type) {
    case 'added':
      return [...state, { id: action.id, text: action.text, done: false }];
    case 'toggled':
      return state.map((t) => (t.id === action.id ? { ...t, done: !t.done } : t));
    case 'deleted':
      return state.filter((t) => t.id !== action.id);
    default: {
      const unreachable: never = action;  // compile error if a case is missing
      throw new Error(`Unknown action: ${JSON.stringify(unreachable)}`);
    }
  }
}
```

`dispatch({ type: 'toggled' })` without an `id` is now a type error, and adding a new action type
without handling it fails to compile.

## How it works under the hood

:::concept Dispatch queues actions; the reducer runs during render
1. `dispatch(action)` creates an update `{ action, next }` and adds it to the hook's circular
   queue, then schedules a render for the fiber.
2. During the next render, `useReducer` processes the queue: `newState = reducer(newState, a)`
   for each action, in order. If some updates have a lower priority (a transition), they're
   skipped for now and replayed later, starting from `baseState`.
3. If the final state is `Object.is` equal to the old one, React bails out of rendering the
   children.

Important consequence: the reducer runs **during render** with the **latest reducer function**
from that render. So a reducer defined inside the component can read the latest props, though
keeping reducers outside the component (pure, testable) is the norm.

`useState` is literally `useReducer` with a built-in reducer
`(state, action) => typeof action === 'function' ? action(state) : action`.
:::

## useState vs useReducer

| Aspect              | `useState`                              | `useReducer`                                 |
|---------------------|-----------------------------------------|----------------------------------------------|
| Code size           | Less code for simple values             | More upfront code (reducer + actions)        |
| Readability         | Great for 1–3 independent values        | Great when many handlers update state similarly |
| Where logic lives   | Spread across event handlers            | Centralised in the reducer                   |
| Debugging           | Log in each handler                     | Log every action and state in one place      |
| Testing             | Need to render the component            | Reducer is a pure function: test without React |
| Related fields      | Easy to get out of sync                 | Updated atomically                           |
| Passing to children | Many setter props                       | One stable `dispatch`                        |

```jsx
// Reducers are trivially testable
import { expect, test } from 'vitest';

test('toggling a todo', () => {
  const state = [{ id: '1', text: 'a', done: false }];
  const next = todosReducer(state, { type: 'toggled', id: '1' });
  expect(next[0].done).toBe(true);
  expect(state[0].done).toBe(false);   // original untouched
});
```

:::tip Rule of thumb
Start with `useState`. Switch to `useReducer` when you notice: several state variables updated
together, the next state depends on several current values, many event handlers with similar
update code, or you want to pass one `dispatch` down instead of many callbacks.
:::

## useReducer + useContext = a mini Redux

:::eli10 One kitchen for the whole restaurant
With `useReducer` in one component, only that component's waiter can hand order slips to the chef.
Put the kitchen in **context**, and every table in the restaurant can send slips directly. That's
the basic idea behind Redux.
:::

```jsx
// store/cart.jsx
import { createContext, useContext, useReducer, useMemo } from 'react';

const CartStateContext = createContext(null);
const CartDispatchContext = createContext(null);

const initialCart = { items: [], coupon: null };

function cartReducer(state, action) {
  switch (action.type) {
    case 'item_added': {
      const existing = state.items.find((i) => i.id === action.product.id);
      const items = existing
        ? state.items.map((i) => (i.id === existing.id ? { ...i, qty: i.qty + 1 } : i))
        : [...state.items, { ...action.product, qty: 1 }];
      return { ...state, items };
    }
    case 'item_removed':
      return { ...state, items: state.items.filter((i) => i.id !== action.id) };
    case 'coupon_applied':
      return { ...state, coupon: action.code };
    case 'cart_cleared':
      return initialCart;
    default:
      throw new Error(`Unknown action: ${action.type}`);
  }
}

export function CartProvider({ children }) {
  const [state, dispatch] = useReducer(cartReducer, initialCart);
  return (
    <CartStateContext value={state}>
      <CartDispatchContext value={dispatch}>{children}</CartDispatchContext>
    </CartStateContext>
  );
}

export function useCart() {
  const state = useContext(CartStateContext);
  if (!state) throw new Error('useCart must be inside <CartProvider>');
  return state;
}

export function useCartDispatch() {
  const dispatch = useContext(CartDispatchContext);
  if (!dispatch) throw new Error('useCartDispatch must be inside <CartProvider>');
  return dispatch;
}

// a "selector" hook: derived data
export function useCartTotal() {
  const { items } = useCart();
  return useMemo(() => items.reduce((sum, i) => sum + i.price * i.qty, 0), [items]);
}
```

```jsx
function ProductCard({ product }) {
  const dispatch = useCartDispatch();     // doesn't re-render on cart changes
  return (
    <button onClick={() => dispatch({ type: 'item_added', product })}>
      Add {product.name}
    </button>
  );
}

function CartBadge() {
  const { items } = useCart();
  return <span>{items.reduce((n, i) => n + i.qty, 0)}</span>;
}
```

```mermaid
flowchart LR
  A["Component"] -->|"dispatch action"| B["Reducer"]
  B -->|"new state"| C["Context provider"]
  C -->|"value"| A
  C -->|"value"| D["Other components"]
```

### Mini Redux vs real Redux

| Feature                          | `useReducer` + context        | Redux Toolkit + react-redux (Volume 4) |
|----------------------------------|-------------------------------|----------------------------------------|
| Single source of truth           | Per provider                  | One global store                       |
| Re-render precision              | All state consumers re-render | `useSelector` re-renders only on selected slice change |
| Middleware (async, logging)      | DIY                           | Built in (thunks, listeners, RTK Query) |
| DevTools / time travel           | No                            | Yes                                    |
| Boilerplate                      | Low                           | Low with `createSlice`                 |
| Best for                         | Feature-scoped or small apps  | Large apps, many teams, complex flows  |

Redux reducers follow exactly the same rules you learned here (pure, immutable, event-named
actions). Volume 4 builds on this foundation.

## Immer: write "mutations" safely

Deeply nested immutable updates get noisy. **Immer** lets you write code that looks like mutation
on a `draft`; it produces a new immutable state with structural sharing.

```bash
npm install immer use-immer
```

```jsx
import { useImmerReducer } from 'use-immer';

function cartReducer(draft, action) {
  switch (action.type) {
    case 'item_added': {
      const existing = draft.items.find((i) => i.id === action.product.id);
      if (existing) existing.qty += 1;                 // "mutate" the draft
      else draft.items.push({ ...action.product, qty: 1 });
      break;                                           // no return needed
    }
    case 'item_removed':
      draft.items = draft.items.filter((i) => i.id !== action.id);
      break;
    case 'qty_changed': {
      const item = draft.items.find((i) => i.id === action.id);
      if (item) item.qty = Math.max(1, action.qty);
      break;
    }
    case 'cart_cleared':
      return { items: [], coupon: null };              // returning replaces the state
    default:
      throw new Error(`Unknown action: ${action.type}`);
  }
}

function Cart() {
  const [cart, dispatch] = useImmerReducer(cartReducer, { items: [], coupon: null });
  // ...
}
```

`use-immer` also provides `useImmer` as a `useState` replacement:

```jsx
import { useImmer } from 'use-immer';

const [user, updateUser] = useImmer({ name: 'Ana', address: { city: 'Pune' } });
updateUser((draft) => { draft.address.city = 'Delhi'; });
```

:::concept How Immer works
Immer wraps your state in a JavaScript `Proxy`. When you write `draft.items.push(x)`, the proxy
records the change and lazily copies only the objects on the path you touched. When your function
finishes, Immer builds a new state object where untouched branches keep their original references
(structural sharing) and freezes the result in development. Redux Toolkit's `createSlice` uses
Immer internally, which is why RTK reducers can "mutate".

Rule: in an Immer reducer, either mutate the draft **or** return a new value, never both.
:::

## Common mistakes

:::warning useReducer pitfalls
1. **Mutating state** in a (non-Immer) reducer: `state.items.push(x); return state;` → no
   re-render (same reference).
2. **Side effects in the reducer** (fetch, `localStorage`, random ids) → run twice in
   StrictMode and break purity. Do them in event handlers or effects.
3. **Forgetting to return** in a case → state becomes `undefined`.
4. **Falling through** a `switch` case without `return`/`break`.
5. **Forgetting to spread** the rest of the state: `return { count: 1 }` drops other fields.
6. **Expecting the new state right after `dispatch`** → state is a snapshot.
7. **Setter-style actions everywhere** (`set_field`) → you lose the readability benefit.
:::

## When to use, when not to

| Use `useReducer` when...                                  | Stick with `useState` when...           |
|-----------------------------------------------------------|-----------------------------------------|
| Several pieces of state change together                   | Independent simple values              |
| Next state depends on complex rules / current state       | A toggle, an input, a counter          |
| You want a state machine (idle → loading → success/error) | One or two handlers                    |
| You pass updates down through context                     | The state never leaves the component   |
| You want to unit test state logic without React           | Logic is trivial                        |

## Practice

:::question Q1. What does `dispatch` return, and can you read the new state right after it?
**Answer:** It returns `undefined`. You can't read the new state in the same handler because
state is a snapshot; the reducer runs during the next render. If you need the value, compute it
by calling the reducer yourself: `const next = reducer(state, action)`.
:::

:::question Q2. Why must reducers be pure?
**Answer:** React may call them more than once (StrictMode double-invokes them, and updates can be
replayed when lower-priority work is rebased). Side effects would happen multiple times, and
non-deterministic results (random ids, dates) would give different states on each call.
:::

:::question Q3. What is the final count?
```jsx
dispatch({ type: 'incremented' });
dispatch({ type: 'incremented' });
dispatch({ type: 'set', value: 5 });
dispatch({ type: 'incremented' });
```
**Answer:** `6`. Actions are processed in order on the next render: +1, +1, set to 5, +1.
Dispatched actions behave like updater functions: each one receives the result of the previous.
:::

:::question Q4. What's the difference between `useReducer(r, init())` and `useReducer(r, arg, init)`?
**Answer:** The first calls `init()` on every render and discards the result after the first.
The second passes `init` as a function, so React calls `init(arg)` only once, on the initial
render (lazy initialisation).
:::

:::question Q5. Why name actions `'item_added'` instead of `'set_items'`?
**Answer:** Event-style names describe **what happened** in the UI, so the reducer owns the
decision of how state changes. One event can update many fields consistently, logs read like a
story of user actions, and the same event can be handled differently later without touching
components. Setter-style actions just move `useState` into a switch statement.
:::

:::question Q6. Is `useReducer` + context a full replacement for Redux?
**Answer:** For small or feature-scoped state, often yes. But context re-renders every consumer on
any change (no selectors), and you don't get middleware, DevTools time travel, or RTK Query.
Large apps with frequent updates and many consumers benefit from Redux or another selector-based
store.
:::

:::exercise Form reducer with validation
Write a reducer for a signup form with `email`, `password`, `touched` and `errors`. Actions:
`field_changed`, `field_blurred`, `submitted`. Errors are recomputed on every change; a field's
error is shown only if touched or after submit.

**Solution**

```jsx
function validate({ email, password }) {
  const errors = {};
  if (!/^\S+@\S+\.\S+$/.test(email)) errors.email = 'Enter a valid email';
  if (password.length < 8) errors.password = 'At least 8 characters';
  return errors;
}

const initial = {
  values: { email: '', password: '' },
  touched: {},
  submitted: false,
};

function formReducer(state, action) {
  switch (action.type) {
    case 'field_changed':
      return { ...state, values: { ...state.values, [action.field]: action.value } };
    case 'field_blurred':
      return { ...state, touched: { ...state.touched, [action.field]: true } };
    case 'submitted':
      return { ...state, submitted: true };
    default:
      throw new Error(`Unknown action: ${action.type}`);
  }
}

function Signup({ onValid }) {
  const [state, dispatch] = useReducer(formReducer, initial);
  const errors = validate(state.values);                 // derived, not stored
  const show = (f) => (state.touched[f] || state.submitted) && errors[f];

  function handleSubmit(e) {
    e.preventDefault();
    dispatch({ type: 'submitted' });
    if (Object.keys(errors).length === 0) onValid(state.values);
  }

  const field = (name, type) => (
    <label>
      {name}
      <input
        type={type}
        value={state.values[name]}
        onChange={(e) =>
          dispatch({ type: 'field_changed', field: name, value: e.target.value })
        }
        onBlur={() => dispatch({ type: 'field_blurred', field: name })}
      />
      {show(name) && <small role="alert">{errors[name]}</small>}
    </label>
  );

  return (
    <form onSubmit={handleSubmit}>
      {field('email', 'email')}
      {field('password', 'password')}
      <button>Sign up</button>
    </form>
  );
}
```

Errors are derived from values (not stored), so they can never be stale. The reducer only
tracks what the user did.
:::

:::exercise Undo/redo reducer
Write a generic `withUndo(reducer)` that wraps any reducer and adds `undo` and `redo` actions,
storing `{ past, present, future }`.

**Solution**

```jsx
function withUndo(reducer) {
  return function undoable(state, action) {
    const { past, present, future } = state;
    switch (action.type) {
      case 'undo':
        if (past.length === 0) return state;
        return {
          past: past.slice(0, -1),
          present: past.at(-1),
          future: [present, ...future],
        };
      case 'redo':
        if (future.length === 0) return state;
        return {
          past: [...past, present],
          present: future[0],
          future: future.slice(1),
        };
      default: {
        const next = reducer(present, action);
        if (Object.is(next, present)) return state;     // nothing changed
        return { past: [...past, present], present: next, future: [] };
      }
    }
  };
}

const initUndo = (present) => ({ past: [], present, future: [] });

// usage
const [state, dispatch] = useReducer(withUndo(counterReducer), { count: 0 }, initUndo);
// state.present.count, dispatch({ type: 'undo' })
```

This is a **higher-order reducer**: it adds behaviour to any reducer without changing it. The
same technique is used by Redux libraries such as `redux-undo`. Define `withUndo(counterReducer)`
outside the component (or memoise it) so a new reducer function isn't created each render.
:::

:::exercise Shopping cart with Immer
Rewrite the `qty_changed` and `item_added` cases of the cart reducer **without** Immer, keeping
behaviour identical.

**Solution**

```jsx
function cartReducer(state, action) {
  switch (action.type) {
    case 'item_added': {
      const exists = state.items.some((i) => i.id === action.product.id);
      return {
        ...state,
        items: exists
          ? state.items.map((i) =>
              i.id === action.product.id ? { ...i, qty: i.qty + 1 } : i)
          : [...state.items, { ...action.product, qty: 1 }],
      };
    }
    case 'qty_changed':
      return {
        ...state,
        items: state.items.map((i) =>
          i.id === action.id ? { ...i, qty: Math.max(1, action.qty) } : i),
      };
    default:
      return state;
  }
}
```

Each level on the path to the change is copied. Compare the length and nesting with the Immer
version to see why Immer (and RTK's `createSlice`) is popular for nested state.
:::

:::remember
- `const [state, dispatch] = useReducer(reducer, initialArg, init?)`.
- Handlers dispatch **what happened**; the reducer decides **how state changes**.
- Reducers must be pure and immutable; side effects go in handlers or effects.
- `dispatch` is stable; new state appears on the next render.
- Use the third argument for expensive/lazy initial state and easy resets.
- Choose `useReducer` for related fields, state machines and complex transitions.
- `useReducer` + context (split state/dispatch) is a mini Redux; Redux adds selectors,
  middleware and DevTools.
- Immer (`useImmerReducer`) lets you write mutating syntax safely.
:::
