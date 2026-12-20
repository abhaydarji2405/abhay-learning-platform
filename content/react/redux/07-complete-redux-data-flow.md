# The Complete Redux Data Flow

:::goals
- Follow one user click through every layer of a Redux app, step by step, in order
- Know which file and which function runs at each step, and what it returns
- Draw the synchronous flow as a sequence diagram and a flowchart from memory
- Follow the asynchronous flow of a thunk: pending, then fulfilled or rejected
- Follow the RTK Query flow: cache miss, cache hit, mutation and tag invalidation
- Predict the exact order of logs from middleware, reducers, selectors and renders
- Trace any action yourself with Redux DevTools
:::

This is the centrepiece of the volume. If you can explain this chapter on a whiteboard, you
understand Redux. Everything earlier built the parts; this chapter runs the machine.

:::eli10 A letter through the post office
You write a letter (the **action**) and drop it in the post box (**dispatch**). Before it is
delivered, it passes through sorting rooms (**middleware**): one stamps it, one scans it, one
writes it in a log book. Then it reaches the main office (the **root reducer**), which hands
it to every department (**slice reducers**). Only the departments the letter is for update
their records. The office then rings a bell (**notify subscribers**). Every house checks
whether the page they care about changed (**selectors**). Houses with changes redecorate
(**re-render**), and the street now looks different (**DOM commit**).
:::

## The example app

We will trace an "Add to cart" button. Here is all the code involved, so you can point at the
exact line for every step.

```js
// features/cart/cartSlice.js
import { createSlice } from '@reduxjs/toolkit';

const cartSlice = createSlice({
  name: 'cart',
  initialState: { items: [] }, // items: [{ id, title, price, qty }]
  reducers: {
    itemAdded(state, action) {
      const existing = state.items.find(i => i.id === action.payload.id);
      if (existing) existing.qty += 1;
      else state.items.push({ ...action.payload, qty: 1 });
    },
  },
});

export const { itemAdded } = cartSlice.actions;
export default cartSlice.reducer;

export const selectCartCount = state =>
  state.cart.items.reduce((n, i) => n + i.qty, 0);
```

```js
// features/ui/uiSlice.js
import { createSlice } from '@reduxjs/toolkit';
import { itemAdded } from '../cart/cartSlice';

const uiSlice = createSlice({
  name: 'ui',
  initialState: { toast: null },
  reducers: {
    toastCleared(state) { state.toast = null; },
  },
  extraReducers: builder => {
    // A second slice responding to the SAME action
    builder.addCase(itemAdded, (state, action) => {
      state.toast = `${action.payload.title} added to cart`;
    });
  },
});

export default uiSlice.reducer;
```

```js
// app/store.js
import { configureStore } from '@reduxjs/toolkit';
import cart from '../features/cart/cartSlice';
import ui from '../features/ui/uiSlice';

const logger = store => next => action => {
  console.log('[mw] before', action.type);
  const result = next(action);
  console.log('[mw] after, count =', store.getState().cart.items.length);
  return result;
};

export const store = configureStore({
  reducer: { cart, ui },
  middleware: getDefault => getDefault().concat(logger),
});
```

```jsx
// features/products/AddToCartButton.jsx
import { useDispatch } from 'react-redux';
import { itemAdded } from '../cart/cartSlice';

export function AddToCartButton({ product }) {
  const dispatch = useDispatch();
  return (
    <button onClick={() => dispatch(itemAdded(product))}>
      Add to cart
    </button>
  );
}

// features/cart/CartBadge.jsx
import { useSelector } from 'react-redux';
import { selectCartCount } from './cartSlice';

export function CartBadge() {
  const count = useSelector(selectCartCount);
  return <span className="badge">{count}</span>;
}
```

## The synchronous flow, step by step

The user clicks **Add to cart** for a mug: `{ id: 'p1', title: 'Mug', price: 9 }`.

### Step 1: UI event

The browser fires a `click` event. React's event system calls the `onClick` handler on
`AddToCartButton`. We are now inside a React event handler, so React will batch any state
updates that happen until the handler returns.

### Step 2: action creator builds the action

`itemAdded(product)` is the action creator that `createSlice` generated. It returns a plain
object. Nothing has changed yet.

```js
{ type: 'cart/itemAdded', payload: { id: 'p1', title: 'Mug', price: 9 } }
```

### Step 3: dispatch

`dispatch(action)` is called. Remember: the `dispatch` you got from `useDispatch` is the
**wrapped** dispatch that `applyMiddleware` built. Calling it enters the first middleware.

### Step 4: the middleware chain

The action walks through each middleware in order. With `configureStore` in development and
our logger appended, the chain is roughly:

```text
actionCreatorCheck → immutableCheck → thunk → serializableCheck → logger → reducer
```

- **actionCreatorCheck** (dev): warns if you dispatched the creator function itself.
- **immutableCheck** (dev): remembers the state so it can detect mutations later.
- **thunk**: is the action a function? No, so call `next(action)`.
- **serializableCheck** (dev): is the action serializable? Yes, pass it on (it checks the new
  state after the reducer runs as well).
- **logger**: logs `[mw] before cart/itemAdded`, calls `next(action)`.

The last `next` is the store's original `dispatch`.

### Step 5: the root reducer runs

The store's base dispatch calls the root reducer:
`rootReducer(currentState, action)`. Because we passed an object to `configureStore`, the root
reducer is `combineReducers({ cart, ui })`.

### Step 6: every slice reducer runs

`combineReducers` calls **every** slice reducer with **its** slice and the action:

- `cart(state.cart, action)`: matches `cart/itemAdded`. Immer gives the case reducer a
  draft; `state.items.push(...)` is recorded; Immer produces a **new** `cart` object with a
  **new** `items` array.
- `ui(state.ui, action)`: also matches (through `extraReducers`), produces a new `ui` with a
  toast message.
- Any other slice: no match, returns the **same** reference.

### Step 7: a new state tree is saved

Because at least one slice changed, `combineReducers` returns a **new root object**. Unchanged
slices are shared by reference. The store sets `currentState = newState`.

```text
before: root#1 { cart: cart#1 { items: [] },          ui: ui#1 { toast: null } }
after:  root#2 { cart: cart#2 { items: [mug x1] },    ui: ui#2 { toast: 'Mug added...' } }
```

### Step 8: the store notifies subscribers

Still inside `dispatch`, the store calls **every** subscriber listener, synchronously, in
order. With react-redux, each mounted `useSelector` has subscribed (through
`useSyncExternalStore`) via the `<Provider>`'s subscription.

### Step 9: each useSelector re-runs its selector

For each subscribed component, react-redux calls its selector with the new state:
`selectCartCount(root#2)` → `1`.

### Step 10: compare old and new results

The new result is compared with the previous result using `===` (or the custom equality
function):

- `CartBadge`: previous `0`, new `1` → **different** → schedule a re-render.
- A `ProductTitle` component selecting `state.products.byId.p1.title` → same → skip.

### Step 11: middleware unwinds

Control returns from the base dispatch back up through the middleware. The logger's code
after `next(action)` runs and logs `[mw] after, count = 1`. Then `dispatch` returns the
action to the click handler, and the handler finishes.

### Step 12: React re-renders the scheduled components

React now processes the batched updates. Updates triggered through `useSyncExternalStore`
are always rendered synchronously (they cannot be interrupted, which prevents tearing).
React calls `CartBadge()` again; inside, `useSelector` returns `1`.

### Step 13: commit to the DOM

React diffs the new output with the old (`<span>0</span>` vs `<span>1</span>`), applies the
minimal change to the real DOM, then runs layout effects, the browser paints, and passive
effects (`useEffect`) run after that. The user sees **1** on the cart badge and the toast.

## The flow as a sequence diagram

```mermaid
sequenceDiagram
  participant User
  participant Button as AddToCartButton
  participant MW as Middleware chain
  participant Root as Root reducer
  participant Slices as Slice reducers
  participant Store
  participant Sel as useSelector in CartBadge
  participant React
  User->>Button: click
  Button->>MW: dispatch cart itemAdded
  MW->>Root: next action
  Root->>Slices: cart and ui reducers run
  Slices-->>Root: new cart and new ui
  Root-->>Store: new root state saved
  Store->>Sel: notify subscribers
  Sel->>Sel: run selector and compare 0 vs 1
  Sel->>React: schedule re-render
  Store-->>MW: dispatch returns
  MW-->>Button: action returned
  React->>React: render CartBadge
  React-->>User: commit DOM shows 1
```

## The flow as a flowchart

```mermaid
flowchart TD
  A["1 Click event"] --> B["2 Action creator returns action"]
  B --> C["3 dispatch action"]
  C --> D["4 Middleware chain"]
  D --> E["5 Root reducer"]
  E --> F["6 Slice reducers"]
  F --> G["7 New state saved"]
  G --> H["8 Notify subscribers"]
  H --> I["9 and 10 Selectors run and compare"]
  I -->|"changed"| J["12 React re-renders"]
  I -->|"unchanged"| K["Skip component"]
  J --> L["13 DOM commit and paint"]
```

## The flow as a table

| # | Step | Where | Returns / produces |
|---|------|-------|--------------------|
| 1 | Click | `AddToCartButton` `onClick` | — |
| 2 | Build action | `itemAdded()` (generated by `createSlice`) | `{ type, payload }` |
| 3 | Dispatch | `useDispatch()` result | enters middleware |
| 4 | Middleware | `configureStore` default + custom | calls `next(action)` |
| 5 | Root reducer | `combineReducers` | new root or same root |
| 6 | Slice reducers | `cartSlice.reducer`, `uiSlice.reducer` | new or same slice |
| 7 | Save | store internals | `currentState = next` |
| 8 | Notify | store `subscribe` listeners | — |
| 9 | Re-select | each `useSelector` | selected value |
| 10 | Compare | `===` or equality fn | re-render or skip |
| 11 | Unwind | middleware after `next` | action returned to caller |
| 12 | Render | React | new element tree |
| 13 | Commit | React DOM | updated screen |

:::concept Everything up to step 11 is synchronous
`dispatch` is a plain synchronous function call. When it returns, the reducers have already
run, the new state is saved and every selector has already been checked. That is why this
works:

```js
dispatch(itemAdded(mug));
console.log(store.getState().cart.items.length); // → 1, immediately
```

Only the React re-render is deferred (batched until the event handler ends). So the
component's local variable `count` inside the handler is still the **old** render's value.
:::

## Predict the log order

Add logs everywhere and click the button once:

```jsx
// in cartSlice reducer: console.log('[reducer] cart')
// in uiSlice extraReducers case: console.log('[reducer] ui')
// selector:
const selectCartCount = state => {
  console.log('[selector] count');
  return state.cart.items.reduce((n, i) => n + i.qty, 0);
};
// component:
function CartBadge() {
  const count = useSelector(selectCartCount);
  console.log('[render] CartBadge', count);
  useEffect(() => console.log('[effect] CartBadge', count), [count]);
  return <span>{count}</span>;
}
// click handler:
onClick={() => {
  dispatch(itemAdded(product));
  console.log('[handler] after dispatch');
}}
```

```text
[mw] before cart/itemAdded
[reducer] cart
[reducer] ui
[selector] count            ← subscription check (step 9)
[mw] after, count = 1
[handler] after dispatch
[render] CartBadge 1        ← React render after the handler (step 12)
[effect] CartBadge 1        ← after commit and paint
```

:::note Small variations you may see
In development with `<StrictMode>`, React renders components twice, so you may see the render
log twice. Because `selectCartCount` is a stable module-level function and the state did not
change between the check and the render, react-redux reuses the cached result during render;
an inline selector (`state => ...` written inside the component) may run again during render.
:::

## The asynchronous flow: thunks

Real apps load data. Let's trace "load products" with `createAsyncThunk`.

```js
// features/products/productsSlice.js
import { createSlice, createAsyncThunk } from '@reduxjs/toolkit';

export const fetchProducts = createAsyncThunk(
  'products/fetch',
  async (category, { rejectWithValue, signal }) => {
    const res = await fetch(`/api/products?category=${category}`, { signal });
    if (!res.ok) return rejectWithValue(`Server said ${res.status}`);
    return res.json(); // becomes action.payload of 'fulfilled'
  },
);

const productsSlice = createSlice({
  name: 'products',
  initialState: { items: [], status: 'idle', error: null },
  reducers: {},
  extraReducers: builder => {
    builder
      .addCase(fetchProducts.pending, state => {
        state.status = 'loading';
        state.error = null;
      })
      .addCase(fetchProducts.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.items = action.payload;
      })
      .addCase(fetchProducts.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.payload ?? action.error.message;
      });
  },
});

export default productsSlice.reducer;
```

```jsx
function ProductList({ category }) {
  const dispatch = useDispatch();
  const { items, status, error } = useSelector(state => state.products, shallowEqual);

  useEffect(() => {
    const promise = dispatch(fetchProducts(category));
    return () => promise.abort(); // cancel if category changes or we unmount
  }, [dispatch, category]);

  if (status === 'loading') return <p>Loading...</p>;
  if (status === 'failed') return <p>Error: {error}</p>;
  return <ul>{items.map(p => <li key={p.id}>{p.title}</li>)}</ul>;
}
```

### Async flow, step by step

1. The effect calls `dispatch(fetchProducts('mugs'))`. `fetchProducts('mugs')` returns a
   **function** (a thunk), not an object.
2. The thunk reaches the **thunk middleware**, which sees a function and **calls it** with
   `(dispatch, getState, extra)` instead of passing it to the reducer.
3. Inside, `createAsyncThunk` generates a `requestId` and immediately dispatches
   **`products/fetch/pending`** (with `meta: { arg: 'mugs', requestId, requestStatus }`).
   This action goes through the **whole sync flow** (steps 3 to 13 above): reducer sets
   `status = 'loading'`, the component re-renders and shows "Loading...".
4. Your payload creator runs and `await`s `fetch`. **The thread is free.** Other actions can
   be dispatched and processed while the request is in flight.
5. The response arrives. One of two things happens:
   - Success: the payload creator returns data. The thunk dispatches
     **`products/fetch/fulfilled`** with `payload` = the data. Sync flow again: reducer stores
     items, status `succeeded`, component renders the list.
   - Failure: the payload creator throws or returns `rejectWithValue(...)`. The thunk
     dispatches **`products/fetch/rejected`** with `error` (and `payload` if
     `rejectWithValue` was used). Sync flow again: status `failed`, component shows error.
6. The promise returned by `dispatch(...)` resolves with the final action (`fulfilled` or
   `rejected`). Call `.unwrap()` on it to get the payload or a thrown error instead.

```mermaid
sequenceDiagram
  participant C as ProductList
  participant T as Thunk middleware
  participant P as Payload creator
  participant R as Reducers
  participant API as Server
  C->>T: dispatch fetchProducts thunk
  T->>R: dispatch products fetch pending
  R-->>C: status loading so re-render
  T->>P: run payload creator
  P->>API: fetch products
  API-->>P: JSON response
  alt success
    P-->>T: return data
    T->>R: dispatch products fetch fulfilled
    R-->>C: status succeeded so re-render list
  else failure
    P-->>T: throw or rejectWithValue
    T->>R: dispatch products fetch rejected
    R-->>C: status failed so render error
  end
```

:::concept An async flow is several sync flows
Redux itself is fully synchronous. "Async Redux" just means **middleware dispatches several
ordinary actions over time**. Each of those actions travels the full 13-step sync flow. If
you can trace one sync flow, you can trace any async flow: find the actions in the log and
trace each one.
:::

:::warning The race condition you must handle
If the user switches category quickly, two requests are in flight. If the first (slow) one
finishes last, its `fulfilled` overwrites the newer data. Fixes: abort the old request
(`promise.abort()` in the effect cleanup, as above), or in the reducer ignore results whose
`action.meta.requestId` is not the latest one you stored on `pending`. RTK Query handles this
for you.
:::

## The RTK Query flow

RTK Query is also "just" Redux: a slice (`api.reducer`), a middleware (`api.middleware`) and
thunks, wrapped in hooks.

```js
// services/api.js
import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react';

export const api = createApi({
  reducerPath: 'api',
  baseQuery: fetchBaseQuery({ baseUrl: '/api' }),
  tagTypes: ['Product'],
  endpoints: build => ({
    getProducts: build.query({
      query: category => `products?category=${category}`,
      providesTags: ['Product'],
    }),
    addProduct: build.mutation({
      query: body => ({ url: 'products', method: 'POST', body }),
      invalidatesTags: ['Product'],
    }),
  }),
});

export const { useGetProductsQuery, useAddProductMutation } = api;
```

```jsx
function Products({ category }) {
  const { data = [], isLoading, isFetching, error } = useGetProductsQuery(category);
  if (isLoading) return <p>Loading...</p>;
  if (error) return <p>Something went wrong</p>;
  return <ul style={{ opacity: isFetching ? 0.5 : 1 }}>
    {data.map(p => <li key={p.id}>{p.title}</li>)}
  </ul>;
}
```

### RTK Query: first load (cache miss)

1. `Products` mounts. `useGetProductsQuery('mugs')` computes a **cache key** from the endpoint
   name and argument: `getProducts("mugs")`.
2. The hook dispatches `api.endpoints.getProducts.initiate('mugs')`, a thunk. This also
   registers a **subscription** for this component on that cache entry.
3. The thunk dispatches `api/executeQuery/pending`. The `api` slice reducer creates the cache
   entry with `status: 'pending'`. The hook's selector sees it: `isLoading: true`.
4. The `baseQuery` (`fetchBaseQuery`) performs `fetch('/api/products?category=mugs')`.
5. On success, `api/executeQuery/fulfilled` is dispatched. The reducer stores `data`,
   `status: 'fulfilled'`, `fulfilledTimeStamp`. The hook re-renders with `data`.
6. The api **middleware** records that this entry `provides` the `Product` tag.

### RTK Query: second component, same data (cache hit)

7. Another component calls `useGetProductsQuery('mugs')`. Same cache key, fresh data:
   **no request is sent.** It adds a second subscription and reads `data` immediately.

### RTK Query: mutation and invalidation

8. The user adds a product. `addProduct(body)` dispatches the mutation thunk:
   `api/executeMutation/pending` → request → `api/executeMutation/fulfilled`.
9. The api middleware sees `invalidatesTags: ['Product']`, finds every cache entry that
   provides `Product`, and **refetches** those that still have subscribers.
10. Each refetch goes through `pending`/`fulfilled` again. During it, `isFetching` is `true`
    but `isLoading` stays `false` (there is already data).

### RTK Query: unmount and cache cleanup

11. When the last component using `getProducts("mugs")` unmounts, its subscription is
    removed. A timer starts (`keepUnusedDataFor`, 60 seconds by default). If nobody
    re-subscribes before it ends, the middleware dispatches an action that removes the entry.

```mermaid
sequenceDiagram
  participant C as Component
  participant H as Query hook
  participant MW as api middleware
  participant S as api slice
  participant API as Server
  C->>H: useGetProductsQuery mugs
  H->>S: initiate thunk adds subscription
  S-->>H: entry pending so isLoading true
  H->>API: baseQuery fetch
  API-->>H: data
  H->>S: executeQuery fulfilled
  S-->>C: re-render with data
  C->>MW: mutation fulfilled with invalidatesTags Product
  MW->>API: refetch entries providing Product
  API-->>S: fresh data stored
  S-->>C: re-render with fresh list
```

:::tip Read the RTK Query actions in DevTools
RTK Query's internal action types all start with your `reducerPath`: `api/executeQuery/...`,
`api/executeMutation/...`, `api/subscriptions/...`, `api/queries/removeQueryResult`. You can
watch the whole cache lifecycle in the DevTools action list, exactly like any other Redux
action.
:::

## Where side effects plug into the flow

| Tool | Hooks in at | Typical use |
|------|-------------|-------------|
| Thunk | Step 4: function intercepted, never reaches reducer | Fetch, then dispatch results |
| Listener middleware | Step 4, after `next(action)` (reducer already ran) | React to actions: analytics, sync, debounced search |
| Saga | Step 4, after `next(action)`; generators wait for actions | Complex workflows, cancellation |
| RTK Query middleware | Step 4 | Cache lifetimes, invalidation, polling |
| Subscriber | Step 8 | react-redux, persistence |

:::concept Why listeners see the new state
The listener middleware calls `next(action)` **first**, then checks its listeners. So inside a
listener effect, `listenerApi.getState()` returns the state **after** the reducer ran, and
`listenerApi.getOriginalState()` returns the state from before. This makes "react to what
just happened" logic easy and keeps reducers pure.
:::

## Debugging with the flow: symptom to step

When something goes wrong, locate the step where the flow breaks. This table is the fastest
debugging map for Redux.

| Symptom | Broken step | Usual cause | How to confirm |
|---------|-------------|-------------|----------------|
| No action in DevTools | 2 or 3 | Creator not called, or not dispatched | Breakpoint in the handler |
| Action in DevTools, state unchanged | 5 or 6 | No matching case; wrong slice name; typo in type | Diff tab is empty |
| State changed, UI did not update | 7 to 10 | Mutation (same reference) or selector reads the wrong path | Immutability check error; log selector output |
| UI updates on every action | 9 and 10 | Selector returns a new object or array | react-redux stability warning; Profiler |
| Old data flashes, then new data | async | Race between two requests | Compare `meta.requestId`; abort old requests |
| Action appears twice | 3 | Effect dispatching twice in StrictMode, or double click | Trace tab; check effect cleanup |
| Error "reducer may not dispatch" | 6 | `dispatch` inside a reducer | Move logic to a thunk or listener |

```mermaid
flowchart LR
  A["Action missing"] --> S1["Check steps 1 to 3"]
  B["State not changed"] --> S2["Check steps 5 and 6"]
  C["UI not updated"] --> S3["Check steps 7 to 10"]
  D["Too many renders"] --> S4["Check selectors"]
```

:::tip Three questions for every Redux bug
1. **Was the action dispatched?** (Action list in DevTools.)
2. **Did the state change as expected?** (Diff tab.)
3. **Did the component select the changed value?** (Log the selector, or React DevTools.)

The answer to the first "no" tells you exactly which layer to fix.
:::

## Practice

:::question Q1. List the steps from a click to the DOM update in a Redux app.
**Answer:** Event handler → action creator returns an action → `dispatch` → middleware chain →
root reducer → every slice reducer (matching ones return new slices) → new root saved → store
notifies subscribers → each `useSelector` re-runs its selector → compares with `===` →
changed components are scheduled → middleware unwinds and dispatch returns → React renders
those components → commit to DOM → effects run.
:::

:::question Q2. Right after dispatch(action) returns, has the reducer run? Has the component re-rendered?
**Answer:** The reducer has run, the new state is saved, and selectors have been checked, all
synchronously inside `dispatch`. The component has **not** re-rendered yet if you are inside a
React event handler; React renders after the handler finishes (batched).
:::

:::question Q3. Two slices handle cart/itemAdded. How many dispatches and renders happen?
**Answer:** One dispatch. Both slice reducers run in the same root reducer call and produce one
new root state. Subscribers are notified once. Each affected component renders once.
:::

:::question Q4. What actions does dispatch(fetchProducts('mugs')) produce, and in what order?
**Answer:** `products/fetch/pending` immediately, then later either
`products/fetch/fulfilled` (payload = returned data) or `products/fetch/rejected` (with
`error`, and `payload` if `rejectWithValue` was used). If `condition` returns `false`, nothing
is dispatched by default.
:::

:::question Q5. In RTK Query, what is the difference between isLoading and isFetching?
**Answer:** `isLoading` is true only for the **first** load of a cache entry when there is no
data yet. `isFetching` is true whenever a request for that entry is in flight, including
refetches after invalidation or polling. Use `isLoading` for a skeleton and `isFetching` for a
subtle "refreshing" indicator.
:::

:::question Q6. What does this print?
```js
const logA = () => next => a => { console.log('A1'); next(a); console.log('A2'); };
store.subscribe(() => console.log('S'));
// store built with middleware: [logA]; reducer logs 'R'
store.dispatch({ type: 'x' });
console.log('D');
```
**Answer:**
```text
A1
R
S
A2
D
```
The reducer runs inside `next`, subscribers are notified inside the base dispatch (still
inside `next`), then middleware code after `next` runs, then `dispatch` returns.
:::

:::question Q7. Why does a second component using the same RTK Query hook not send another request?
**Answer:** Queries are cached by endpoint name plus serialized argument. If an entry for
`getProducts("mugs")` already exists and is not stale or invalidated, the hook just adds a
subscription and reads the cached data. Requests for the same key in flight are also
de-duplicated.
:::

:::exercise Trace it yourself with Redux DevTools
Install the Redux DevTools browser extension. Run any RTK app (or the cart example above).
Then do the following and write down what you see.

1. Open DevTools → Redux tab. Click **Add to cart** twice.
2. In the action list, select the first `cart/itemAdded`. Open the **Action** tab: what is
   the payload?
3. Open the **Diff** tab: which paths changed? Did `ui` change too?
4. Open the **State** tab and compare with the second action.
5. Use the slider (or click **Jump**) to go back to the state before the first action. What
   does the badge show?
6. Click **Skip** on the first action. What is the count now?
7. Enable trace (`devTools: { trace: true }` in `configureStore`) and open the **Trace** tab:
   which file and line dispatched the action?

**Solution**

```text
2. payload: { id: 'p1', title: 'Mug', price: 9 }
3. Diff: cart.items[0] added (first click); ui.toast set to 'Mug added to cart'.
   Second click: cart.items[0].qty 1 → 2; ui.toast unchanged (same string)
   so ui keeps its reference.
5. Jumping back shows 0. The UI re-renders from the old snapshot — time travel
   works because old states were never mutated.
6. Skipping the first action re-computes state from the remaining actions:
   the second itemAdded now creates the item with qty 1, so the badge shows 1.
7. The Trace tab shows the stack: AddToCartButton.jsx onClick → dispatch.
```

```js
export const store = configureStore({
  reducer: { cart, ui },
  devTools: { trace: true, traceLimit: 25 }, // dev only; adds a stack trace per action
});
```

Why it works: DevTools records every action and the resulting state. "Skip" and "Jump" replay
the action log through your reducers, which only works because reducers are pure and state is
immutable and serializable.
:::

:::exercise Instrument the full flow
Add a middleware and a store subscriber that together print a numbered trace for every
action: `1 dispatch`, `2 reducer done`, `3 subscribers notified`, `4 dispatch returned`, plus
how many top-level slices changed.

**Solution**

```js
const flowTracer = store => next => action => {
  if (typeof action === 'function') return next(action);
  const before = store.getState();
  console.log('1 dispatch', action.type);
  const result = next(action);
  const after = store.getState();
  const changed = Object.keys(after).filter(k => after[k] !== before[k]);
  console.log('2 reducer done, changed slices:', changed);
  console.log('4 dispatch returned');
  return result;
};

const store = configureStore({
  reducer: { cart, ui },
  middleware: gDM => gDM().concat(flowTracer),
});
store.subscribe(() => console.log('3 subscribers notified'));

store.dispatch(itemAdded({ id: 'p1', title: 'Mug', price: 9 }));
```

```text
1 dispatch cart/itemAdded
3 subscribers notified
2 reducer done, changed slices: ['cart', 'ui']
4 dispatch returned
```

Why it works: subscribers are notified **inside** `next(action)` (by the base dispatch), so
"3" prints before the middleware's after-code. Comparing slice references before and after
shows exactly which slices produced new objects.
:::

:::exercise Guard against stale async results
`fetchProducts` can finish out of order when the category changes quickly. Change the slice so
only the result of the **latest** request is stored, without aborting requests.

**Solution**

```js
const productsSlice = createSlice({
  name: 'products',
  initialState: { items: [], status: 'idle', error: null, currentRequestId: null },
  reducers: {},
  extraReducers: builder => {
    builder
      .addCase(fetchProducts.pending, (state, action) => {
        state.status = 'loading';
        state.currentRequestId = action.meta.requestId;
      })
      .addCase(fetchProducts.fulfilled, (state, action) => {
        if (action.meta.requestId !== state.currentRequestId) return; // stale
        state.status = 'succeeded';
        state.items = action.payload;
        state.currentRequestId = null;
      })
      .addCase(fetchProducts.rejected, (state, action) => {
        if (action.meta.requestId !== state.currentRequestId) return;
        state.status = 'failed';
        state.error = action.payload ?? action.error.message;
        state.currentRequestId = null;
      });
  },
});
```

Why it works: every `createAsyncThunk` call gets a unique `requestId`, present in the `meta`
of all three lifecycle actions. Storing the latest id on `pending` and ignoring other ids on
`fulfilled`/`rejected` means a slow, older response can never overwrite newer data.
:::

:::remember
- Sync flow: event → action creator → dispatch → middleware → root reducer → slice reducers →
  new state → notify → selectors re-run → compare → re-render → commit.
- Steps up to "dispatch returns" are synchronous; only React's render is batched.
- One action can update many slices in a single dispatch and a single render pass.
- Only components whose selected value changed (by `===`) re-render.
- Async Redux is several sync flows over time: pending, then fulfilled or rejected.
- RTK Query is a slice plus a middleware plus thunks; caches by endpoint and argument,
  refetches on tag invalidation, removes unused data after `keepUnusedDataFor`.
- Listener middleware runs after the reducer, so effects see the new state.
- Redux DevTools lets you see, diff, jump, skip and trace every action.
:::
