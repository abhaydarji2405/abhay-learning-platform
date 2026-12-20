# Alternatives and Choosing a State Tool

:::goals
- Know when Context plus `useReducer` is enough and when it is not
- Write the same feature in Zustand, Jotai, MobX, Valtio and XState, and see their mental
  models
- Use TanStack Query as the server-state alternative to RTK Query
- Compare all tools on boilerplate, devtools, performance, learning curve and best use
- Choose a tool with a decision flowchart, and explain the choice to a team
- Migrate a legacy Redux codebase to Redux Toolkit step by step, safely
:::

## There is no single best tool

:::eli10 Bags for different trips
You would not take a huge suitcase to school, or a tiny lunchbox on a two-week holiday. Both
are good bags. The trip decides. State tools are bags: some are small and quick, some are big
and organised. A good engineer picks the bag that fits the trip, and can explain why.
:::

Redux is excellent, but it is one option. Senior engineers are expected to know the
landscape and pick deliberately. In every example below we build the same small feature: a
cart with `add`, `remove` and a `count`.

## Context plus useReducer

Built into React. The reducer pattern you learned in this volume, scoped to a subtree. (Hooks
covered in depth in Volume 2.)

```tsx
import { createContext, use, useMemo, useReducer, type ReactNode } from 'react';

type Line = { id: string; qty: number };
type Action = { type: 'added'; id: string } | { type: 'removed'; id: string };

function cartReducer(state: Line[], action: Action): Line[] {
  switch (action.type) {
    case 'added': {
      const found = state.find(l => l.id === action.id);
      return found
        ? state.map(l => (l.id === action.id ? { ...l, qty: l.qty + 1 } : l))
        : [...state, { id: action.id, qty: 1 }];
    }
    case 'removed':
      return state.filter(l => l.id !== action.id);
  }
}

const CartStateContext = createContext<Line[]>([]);
const CartDispatchContext = createContext<React.Dispatch<Action>>(() => {});

export function CartProvider({ children }: { children: ReactNode }) {
  const [lines, dispatch] = useReducer(cartReducer, []);
  return (
    <CartDispatchContext value={dispatch}>
      <CartStateContext value={lines}>{children}</CartStateContext>
    </CartDispatchContext>
  );
}

export const useCartLines = () => use(CartStateContext);
export const useCartDispatch = () => use(CartDispatchContext);

function CartBadge() {
  const lines = useCartLines(); // re-renders on ANY cart change
  const count = useMemo(() => lines.reduce((n, l) => n + l.qty, 0), [lines]);
  return <span>{count}</span>;
}
```

**Good for:** small to medium apps, state scoped to one part of the tree (a wizard, a
complex form), libraries that must not depend on a store. **Limits:** every consumer of the
state context re-renders on every change; no middleware, devtools or selectors.

:::tip Separate state and dispatch contexts
`dispatch` from `useReducer` never changes, so putting it in its own context means
components that only dispatch (buttons) never re-render when the state changes.
:::

## Zustand

:::eli10 A tiny box with a lid anyone can open
Zustand is a small box that lives outside React. You put your data **and** the functions that
change it inside the box. Any component can peek at just the part it wants, and only gets
woken up when that part changes. No Provider, no actions, no reducers file.
:::

```bash
npm install zustand
```

```ts
// stores/cartStore.ts
import { create } from 'zustand';
import { devtools, persist } from 'zustand/middleware';

type Line = { id: string; qty: number };
interface CartStore {
  lines: Line[];
  add: (id: string) => void;
  remove: (id: string) => void;
  clear: () => void;
}

export const useCartStore = create<CartStore>()(
  devtools(
    persist(
      set => ({
        lines: [],
        add: id =>
          set(
            state => {
              const found = state.lines.find(l => l.id === id);
              return {
                lines: found
                  ? state.lines.map(l => (l.id === id ? { ...l, qty: l.qty + 1 } : l))
                  : [...state.lines, { id, qty: 1 }],
              };
            },
            false,
            'cart/add', // action name shown in Redux DevTools
          ),
        remove: id =>
          set(s => ({ lines: s.lines.filter(l => l.id !== id) }), false, 'cart/remove'),
        clear: () => set({ lines: [] }, false, 'cart/clear'),
      }),
      { name: 'cart' }, // localStorage key
    ),
  ),
);
```

```tsx
import { useShallow } from 'zustand/react/shallow';

function CartBadge() {
  // Selector: re-render only when the count changes
  const count = useCartStore(s => s.lines.reduce((n, l) => n + l.qty, 0));
  return <span>{count}</span>;
}

function AddButton({ id }: { id: string }) {
  const add = useCartStore(s => s.add); // functions are stable
  return <button onClick={() => add(id)}>Add</button>;
}

function CartActions() {
  // Selecting several things → wrap with useShallow
  const { remove, clear } = useCartStore(
    useShallow(s => ({ remove: s.remove, clear: s.clear })),
  );
  // ...
}

// Outside React
useCartStore.getState().add('p1');
useCartStore.subscribe(state => console.log('cart changed', state.lines.length));
```

:::warning Zustand 5 and new objects from selectors
In Zustand 5, a selector that returns a **new object or array** every call (like
`s => ({ a: s.a, b: s.b })` or `s => s.lines.map(...)`) can cause an infinite render loop
("Maximum update depth exceeded"). Wrap such selectors with `useShallow`, or select
primitives separately. It is the same rule as `useSelector`, enforced more strictly.
:::

:::concept How Zustand compares to Redux
Internally, Zustand is a tiny external store with `getState`, `setState` and `subscribe`,
read through `useSyncExternalStore`, very much like react-redux. The difference is
philosophy: no actions or reducers by default, updates are function calls, and many small
stores are fine. You can still add Redux DevTools, persistence and Immer via middleware.
:::

## Jotai

:::eli10 Lego bricks of state
Instead of one big box, Jotai gives you many tiny Lego bricks called **atoms**. Each brick
holds one small value. You can build new bricks from other bricks ("double this one"). A
component that uses one brick is only disturbed when that brick changes.
:::

```bash
npm install jotai
```

```tsx
import { atom, useAtomValue, useSetAtom } from 'jotai';

type Line = { id: string; qty: number };

export const linesAtom = atom<Line[]>([]);

// Derived (read-only) atom
export const countAtom = atom(get => get(linesAtom).reduce((n, l) => n + l.qty, 0));

// Write-only "action" atoms
export const addAtom = atom(null, (get, set, id: string) => {
  const lines = get(linesAtom);
  const found = lines.find(l => l.id === id);
  set(linesAtom, found
    ? lines.map(l => (l.id === id ? { ...l, qty: l.qty + 1 } : l))
    : [...lines, { id, qty: 1 }]);
});

function CartBadge() {
  const count = useAtomValue(countAtom);  // re-renders only when count changes
  return <span>{count}</span>;
}

function AddButton({ id }: { id: string }) {
  const add = useSetAtom(addAtom);        // never re-renders from cart changes
  return <button onClick={() => add(id)}>Add</button>;
}

// Async atom: works with Suspense
export const productsAtom = atom(async () => (await fetch('/api/products')).json());
```

**Mental model:** bottom-up, like `useState` that can be shared and derived. Great for apps
with many independent pieces of state (editors, dashboards, design tools).

## MobX

:::eli10 A spreadsheet that updates itself
In a spreadsheet, when you change cell A1, every cell with a formula using A1 updates by
itself. MobX makes your objects work like that. Change a value, and every computed value and
every component that used it updates automatically. You never say "please re-render".
:::

```bash
npm install mobx mobx-react-lite
```

```tsx
import { makeAutoObservable } from 'mobx';
import { observer } from 'mobx-react-lite';

class CartStore {
  lines: { id: string; qty: number }[] = [];

  constructor() {
    // fields → observable, getters → computed, methods → actions
    makeAutoObservable(this);
  }

  add(id: string) {
    const found = this.lines.find(l => l.id === id);
    if (found) found.qty += 1;              // real mutation: MobX tracks it
    else this.lines.push({ id, qty: 1 });
  }

  remove(id: string) {
    this.lines = this.lines.filter(l => l.id !== id);
  }

  get count() {                             // computed and cached
    return this.lines.reduce((n, l) => n + l.qty, 0);
  }
}

export const cart = new CartStore();

export const CartBadge = observer(function CartBadge() {
  return <span>{cart.count}</span>;         // re-renders only when count changes
});
```

**Mental model:** mutable, reactive objects with automatic dependency tracking. Very little
code and fine-grained updates; less explicit about *why* things changed, and state is mutable,
so time travel is not built in.

## Valtio

```tsx
import { proxy, useSnapshot } from 'valtio';

export const cartState = proxy({ lines: [] as { id: string; qty: number }[] });

export function addToCart(id: string) {
  const found = cartState.lines.find(l => l.id === id);
  if (found) found.qty += 1;                // mutate the proxy directly
  else cartState.lines.push({ id, qty: 1 });
}

function CartBadge() {
  const snap = useSnapshot(cartState);      // immutable snapshot; tracks what you read
  return <span>{snap.lines.reduce((n, l) => n + l.qty, 0)}</span>;
}
```

**Mental model:** "mutable state, immutable snapshots". Write by mutating a proxy, read via
snapshots that track exactly which fields the component used. From the same author as
Zustand and Jotai.

## XState

:::eli10 A board game with strict rules
In a board game you can only move to certain squares from where you are. You cannot jump from
"Start" to "Finish". XState describes your feature as squares (**states**) and allowed moves
(**events**). If an event is not allowed from the current square, nothing happens. Bugs like
"paid twice" or "loading and error at once" become impossible.
:::

```bash
npm install xstate @xstate/react
```

```tsx
import { assign, fromPromise, setup } from 'xstate';
import { useMachine } from '@xstate/react';

const checkoutMachine = setup({
  types: {
    context: {} as { error: string | null; orderId: string | null },
    events: {} as { type: 'CHECKOUT' } | { type: 'RETRY' } | { type: 'BACK' },
  },
  actors: {
    placeOrder: fromPromise(async () => {
      const res = await fetch('/api/orders', { method: 'POST' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as { id: string };
    }),
  },
}).createMachine({
  id: 'checkout',
  initial: 'reviewing',
  context: { error: null, orderId: null },
  states: {
    reviewing: { on: { CHECKOUT: 'placing' } },
    placing: {
      invoke: {
        src: 'placeOrder',
        onDone: {
          target: 'done',
          actions: assign({ orderId: ({ event }) => event.output.id }),
        },
        onError: {
          target: 'failed',
          actions: assign({ error: ({ event }) => String(event.error) }),
        },
      },
      // CHECKOUT is NOT handled here: double clicks are impossible by design
    },
    failed: { on: { RETRY: 'placing', BACK: 'reviewing' } },
    done: { type: 'final' },
  },
});

function Checkout() {
  const [snapshot, send] = useMachine(checkoutMachine);
  if (snapshot.matches('done')) return <p>Order {snapshot.context.orderId} placed!</p>;
  return (
    <>
      <button
        disabled={!snapshot.can({ type: 'CHECKOUT' })}
        onClick={() => send({ type: 'CHECKOUT' })}
      >
        {snapshot.matches('placing') ? 'Placing...' : 'Place order'}
      </button>
      {snapshot.matches('failed') && (
        <p>
          {snapshot.context.error}
          <button onClick={() => send({ type: 'RETRY' })}>Retry</button>
        </p>
      )}
    </>
  );
}
```

```mermaid
flowchart LR
  R["reviewing"] -->|"CHECKOUT"| P["placing"]
  P -->|"done"| D["done"]
  P -->|"error"| F["failed"]
  F -->|"RETRY"| P
  F -->|"BACK"| R
```

**Mental model:** explicit finite states and transitions. Best for complex flows: checkout,
onboarding, media players, multi-step forms, anything where "which states are even possible"
matters. Can be used alongside Redux (a machine per feature).

## TanStack Query (server state)

Not a client-state tool at all: the alternative to RTK Query for **server** data.

```tsx
import {
  QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient,
} from '@tanstack/react-query';

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000 } },
});
// <QueryClientProvider client={queryClient}><App /></QueryClientProvider>

function Products({ category }: { category: string }) {
  const { data = [], isPending, isError } = useQuery({
    queryKey: ['products', category],             // cache key
    queryFn: async ({ signal }) => {
      const res = await fetch(`/api/products?category=${category}`, { signal });
      if (!res.ok) throw new Error('Failed');
      return res.json() as Promise<Product[]>;
    },
  });

  const qc = useQueryClient();
  const addProduct = useMutation({
    mutationFn: (p: NewProduct) =>
      fetch('/api/products', { method: 'POST', body: JSON.stringify(p) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['products'] }), // prefix match
  });

  if (isPending) return <Spinner />;
  if (isError) return <p>Error</p>;
  return <ProductGrid products={data} onAdd={p => addProduct.mutate(p)} />;
}
```

A very common modern stack is **TanStack Query for server state + Zustand (or Context) for
a little client state**. The equivalent Redux stack is **RTK Query + RTK slices**.

## The comparison table

| Tool | Boilerplate | DevTools | Re-render precision | Learning curve | Best for |
|------|-------------|----------|---------------------|----------------|----------|
| Context + useReducer | Low | React DevTools only | Low (all consumers) | Low | Small apps, scoped state |
| Redux Toolkit | Medium | Excellent (time travel) | High (selectors) | Medium | Large apps, teams, complex flows |
| Zustand | Very low | Redux DevTools via middleware | High (selectors) | Very low | Most apps needing simple global state |
| Jotai | Low | Jotai DevTools | Very high (per atom) | Low to medium | Many independent or derived values |
| MobX | Low | MobX tools | Very high (auto-tracked) | Medium (reactivity rules) | OOP-style domains, rich models |
| Valtio | Very low | Redux DevTools via util | Very high (tracked reads) | Low | Simple mutable-style state |
| XState | High (upfront) | Stately inspector | High | High | Complex workflows, strict states |
| RTK Query | Low per endpoint | Redux DevTools | High | Medium | Server state in Redux apps |
| TanStack Query | Low | Query DevTools | High | Medium | Server state anywhere |

## A decision flowchart

```mermaid
flowchart TD
  A["What kind of state?"] -->|"server data"| B["Already using Redux?"]
  B -->|"yes"| C["RTK Query"]
  B -->|"no"| D["TanStack Query"]
  A -->|"client state"| E["Shared widely and changes often?"]
  E -->|"no"| F["useState or Context"]
  E -->|"yes"| G["Complex flows with strict steps?"]
  G -->|"yes"| H["XState for that flow"]
  G -->|"no"| I["Large team, need audit log and time travel?"]
  I -->|"yes"| J["Redux Toolkit"]
  I -->|"no"| K["Zustand or Jotai"]
```

:::tip How to explain your choice
A strong answer names the **kind of state**, the **scale** (team size, app size), the
**needs** (devtools, time travel, middleware, SSR), and the **trade-off** you accept. For
example: "Server data in RTK Query because we already use Redux and want one DevTools view;
cart and auth in RTK slices because several features react to the same events; the
multi-step KYC flow in an XState machine because the states are strict; filters in the URL."
:::

## Migrating legacy Redux to Redux Toolkit

:::eli10 Renovating a house while living in it
You do not knock the whole house down. You renovate one room at a time, and the family keeps
living there. Each room is finished and usable before you start the next.
:::

Legacy Redux and RTK are the **same** Redux, so migration is incremental: every step ships on
its own and the app keeps working.

### Step 1: replace the store setup

```ts
// Before
import { createStore, applyMiddleware, compose, combineReducers } from 'redux';
import thunk from 'redux-thunk';
const composeEnhancers = window.__REDUX_DEVTOOLS_EXTENSION_COMPOSE__ || compose;
const store = createStore(
  combineReducers({ todos, user }),
  composeEnhancers(applyMiddleware(thunk, logger)),
);

// After: same reducers, same behaviour, better defaults
import { configureStore } from '@reduxjs/toolkit';
export const store = configureStore({
  reducer: { todos, user },
  middleware: gDM => gDM().concat(logger), // thunk is already included
});
```

### Step 2: fix the bugs the dev checks reveal

The immutability check will now throw on accidental mutations that were silently breaking
renders, and the serializability check will warn about Dates, Promises or class instances in
state. Fix them (or temporarily ignore specific paths while you work).

### Step 3: convert reducers to slices, one at a time

Keep old action types working during the transition so un-migrated code still functions.

```ts
// Old constants still dispatched by legacy components: 'ADD_TODO', 'TOGGLE_TODO'
const todosSlice = createSlice({
  name: 'todos',
  initialState: [] as Todo[],
  reducers: {
    todoAdded(state, action: PayloadAction<Todo>) { state.push(action.payload); },
    todoToggled(state, action: PayloadAction<string>) {
      const t = state.find(x => x.id === action.payload);
      if (t) t.done = !t.done;
    },
  },
  extraReducers: builder => {
    // Temporary bridges for legacy action types
    builder
      .addCase('ADD_TODO', (state, action: PayloadAction<Todo>) => {
        state.push(action.payload);
      })
      .addCase('TOGGLE_TODO', (state, action: PayloadAction<string>) => {
        const t = state.find(x => x.id === action.payload);
        if (t) t.done = !t.done;
      });
  },
});
```

Once no code dispatches `ADD_TODO` any more, delete the bridges and the old constants and
action-creator files.

### Step 4: replace hand-written async with createAsyncThunk or RTK Query

Replace `FETCH_TODOS_REQUEST/SUCCESS/FAILURE` thunks with `createAsyncThunk`, or better, move
data fetching endpoint by endpoint to RTK Query, deleting the slice state that only cached
server data.

### Step 5: replace connect() with hooks gradually

Convert components when you touch them. Wrap in `React.memo` where `connect`'s built-in
memoization mattered.

### Step 6: add TypeScript types and typed hooks

Infer `RootState` and `AppDispatch`, add `useAppSelector` / `useAppDispatch`, and type
`PayloadAction`s as you convert each slice.

### Step 7: simplify side effects

Where sagas only do "on X, fetch Y", replace them with RTK Query or listeners. Keep complex,
well-tested sagas until there is a good reason to change them.

```mermaid
flowchart LR
  S1["configureStore"] --> S2["Fix dev check errors"]
  S2 --> S3["Slices one by one"]
  S3 --> S4["Async to thunks or RTK Query"]
  S4 --> S5["connect to hooks"]
  S5 --> S6["Types and typed hooks"]
  S6 --> S7["Sagas to listeners"]
```

:::warning Do not migrate everything in one pull request
A "big bang" rewrite of the store is risky and hard to review. Each step above is small,
safe and shippable. Track progress per feature folder, and keep integration tests green after
every step.
:::

### Migrating from Redux to Zustand (or the other way)

Because both are external stores read through selectors, migration is mostly mechanical:
replace each slice with a store whose functions do the same updates, and replace
`useSelector(selectX)` with `useStore(selectX)`. Lose: middleware ecosystem, cross-slice
event reactions, RTK Query integration. Gain: less code. Do it only if the Redux features are
truly unused.

## Practice

:::question Q1. When is Context plus useReducer enough?
**Answer:** When the shared state is small, scoped to a part of the tree, or changes rarely,
and you do not need middleware, devtools or fine-grained subscriptions. Split state and
dispatch into separate contexts to avoid extra re-renders.
:::

:::question Q2. How is Zustand similar to Redux, and how is it different?
**Answer:** Both are external stores read with selectors through `useSyncExternalStore`, so
components re-render only when their selected value changes. Zustand has no actions,
reducers or Provider by default: updates are functions on the store, and many small stores
are normal. Redux adds a strict event log, middleware, and a large ecosystem (RTK Query,
DevTools time travel).
:::

:::question Q3. What problem do atoms in Jotai solve?
**Answer:** They make state bottom-up and granular: each atom is a small piece of state, and
derived atoms compute from others. Components subscribe to exactly the atoms they read, so
re-renders are very precise without writing selectors.
:::

:::question Q4. Why would you use XState for a checkout flow?
**Answer:** It models the flow as explicit states and allowed transitions. Invalid situations
(double submit while placing, loading and error at once) cannot happen because those events
are not handled in those states. The machine is also a diagram you can review with product
and QA.
:::

:::question Q5. What is the main trade-off of MobX compared with Redux?
**Answer:** MobX gives less code and automatic, fine-grained reactivity through mutable
observables, but changes are implicit (any mutation in an action updates everything that
depends on it), so it is harder to trace why something changed, and there is no built-in
time travel or action log.
:::

:::question Q6. What are the first two steps to migrate a legacy Redux app to RTK?
**Answer:** Replace `createStore` + `applyMiddleware` + manual DevTools setup with
`configureStore`, keeping the existing reducers. Then fix the accidental mutations and
non-serializable values that the new dev-only checks reveal. After that, convert reducers to
slices one at a time.
:::

:::question Q7. Can you use TanStack Query in a Redux app?
**Answer:** Yes, they are independent, but you should not manage the same server data in both.
In a Redux app, RTK Query is usually simpler because the cache lives in the same store,
DevTools show everything, and slices or listeners can react to API actions with matchers.
:::

:::exercise Port the cart slice to Zustand
Convert this RTK slice into a Zustand store with the same actions, and a `useCartCount` hook
that re-renders only when the count changes.

```ts
const cartSlice = createSlice({
  name: 'cart',
  initialState: { lines: [] as { id: string; qty: number }[] },
  reducers: {
    added(state, a: PayloadAction<string>) {
      const l = state.lines.find(x => x.id === a.payload);
      if (l) l.qty++; else state.lines.push({ id: a.payload, qty: 1 });
    },
    cleared(state) { state.lines = []; },
  },
});
```

**Solution**

```ts
import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';

interface CartStore {
  lines: { id: string; qty: number }[];
  added: (id: string) => void;
  cleared: () => void;
}

export const useCart = create<CartStore>()(
  immer(set => ({
    lines: [],
    added: id =>
      set(state => {
        const l = state.lines.find(x => x.id === id);
        if (l) l.qty++; else state.lines.push({ id, qty: 1 });
      }),
    cleared: () => set(state => { state.lines = []; }),
  })),
);

export const useCartCount = () => useCart(s => s.lines.reduce((n, l) => n + l.qty, 0));
```

Why it works: Zustand's `immer` middleware lets the update functions use the same "mutating"
style as `createSlice` (it requires the `immer` package). The count hook returns a number,
so components re-render only when the count changes.
:::

:::exercise Model a fetch with a state machine
Without a library, write a tiny reducer-based state machine for a request with states
`idle`, `loading`, `success`, `error`, where `FETCH` is ignored while `loading`.

**Solution**

```ts
type State =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'success'; data: string[] }
  | { status: 'error'; message: string };

type Event =
  | { type: 'FETCH' }
  | { type: 'RESOLVE'; data: string[] }
  | { type: 'REJECT'; message: string };

export function requestMachine(state: State, event: Event): State {
  switch (state.status) {
    case 'idle':
    case 'success':
    case 'error':
      return event.type === 'FETCH' ? { status: 'loading' } : state;
    case 'loading':
      if (event.type === 'RESOLVE') return { status: 'success', data: event.data };
      if (event.type === 'REJECT') return { status: 'error', message: event.message };
      return state; // FETCH while loading: ignored
  }
}

// const [state, send] = useReducer(requestMachine, { status: 'idle' });
```

Why it works: switching on the **current state first** (not the event) is the essence of a
state machine: each state lists which events it accepts. The discriminated union also makes
impossible combinations (data plus error) unrepresentable in TypeScript.
:::

:::exercise Write a migration bridge
A legacy component dispatches `{ type: 'USER_LOGGED_OUT' }`. The new RTK code uses
`loggedOut = createAction('auth/loggedOut')`. Make both work during migration without
touching the legacy component, using one middleware.

**Solution**

```ts
import { isAction, type Middleware } from '@reduxjs/toolkit';
import { loggedOut } from './authSlice';

const legacyMap: Record<string, () => { type: string }> = {
  USER_LOGGED_OUT: () => loggedOut(),
};

export const legacyBridge: Middleware = () => next => action => {
  if (isAction(action) && action.type in legacyMap) {
    return next(legacyMap[action.type]()); // translate to the new action
  }
  return next(action);
};

// configureStore({ ..., middleware: gDM => gDM().prepend(legacyBridge) })
```

Why it works: middleware can replace an action before it reaches reducers. Every slice only
needs to handle `loggedOut`; when the legacy component is migrated, delete the map entry and
eventually the whole middleware.
:::

:::remember
- Pick the tool by the kind of state, the app's scale and the team's needs, not by fashion.
- Context + `useReducer`: built in, fine for scoped or rarely changing state.
- Zustand: tiny external store with selectors; use `useShallow` for object selections.
- Jotai: atoms and derived atoms for granular, bottom-up state.
- MobX and Valtio: mutable, auto-tracked reactivity with very precise re-renders.
- XState: explicit states and transitions for complex flows; impossible states stay
  impossible.
- TanStack Query or RTK Query for server state; never manage the same data in two caches.
- Migrate legacy Redux incrementally: `configureStore` → fix checks → slices → RTK Query →
  hooks → types → listeners.
:::
