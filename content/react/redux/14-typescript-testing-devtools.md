# TypeScript, Testing and DevTools

:::goals
- Infer `RootState`, `AppDispatch` and `AppStore` from the store instead of writing them
- Create typed hooks with `useSelector.withTypes` and `useDispatch.withTypes`
- Type slices, `PayloadAction`, thunks (`createAsyncThunk.withTypes`), middleware and
  listeners
- Test reducers, selectors and thunks, and test connected components with a
  `renderWithProviders` helper and MSW
- Use Redux DevTools like a pro: time travel, skip, replay, trace and configuration
- Persist state with redux-persist and configure RTK's serializability check for it
:::

## TypeScript: let inference do the work

:::eli10 Labels that write themselves
Imagine a label maker that looks inside each box and prints the label for you. You never
type the label by hand, so it can never be wrong. With Redux Toolkit you write the reducers,
and TypeScript reads them to produce the type of the whole state.
:::

The golden rule: **define types once, at the source, and infer everything else.**

```ts
// app/store.ts
import { combineSlices, configureStore } from '@reduxjs/toolkit';
import { setupListeners } from '@reduxjs/toolkit/query';
import { authSlice } from '../features/auth/authSlice';
import { cartSlice } from '../features/cart/cartSlice';
import { api } from '../services/api';

export const rootReducer = combineSlices(authSlice, cartSlice, api);

// Infer RootState from the reducer (not from the store) so it can be used in setupStore
export type RootState = ReturnType<typeof rootReducer>;

// A factory: the app calls it once; every test calls it for a fresh store
export function setupStore(preloadedState?: Partial<RootState>) {
  const store = configureStore({
    reducer: rootReducer,
    preloadedState,
    middleware: gDM => gDM().concat(api.middleware),
  });
  setupListeners(store.dispatch);
  return store;
}

export const store = setupStore();

export type AppStore = ReturnType<typeof setupStore>;
export type AppDispatch = AppStore['dispatch'];
```

:::concept Why AppDispatch matters
The default `Dispatch` type only knows about plain actions. Your store's `dispatch` knows
about every middleware: it accepts thunks and returns their return values (Promises for
async thunks). `AppDispatch = typeof store.dispatch` captures that, so
`dispatch(fetchUser(1)).unwrap()` type-checks.
:::

### Typed hooks

```ts
// app/hooks.ts
import { useDispatch, useSelector, useStore } from 'react-redux';
import type { AppDispatch, AppStore, RootState } from './store';

export const useAppDispatch = useDispatch.withTypes<AppDispatch>();
export const useAppSelector = useSelector.withTypes<RootState>();
export const useAppStore = useStore.withTypes<AppStore>();
```

```tsx
const count = useAppSelector(state => state.cart.items.length); // state is RootState
const dispatch = useAppDispatch();
const user = await dispatch(fetchUser(1)).unwrap();              // typed User
```

:::note Older style you will see
Before react-redux 9.1, typed hooks were written as
`export const useAppSelector: TypedUseSelectorHook<RootState> = useSelector` and
`export const useAppDispatch = () => useDispatch<AppDispatch>()`. They still work;
`withTypes` is shorter and the current recommendation.
:::

## Typing slices

```ts
import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

export interface CartItem { id: string; title: string; price: number; qty: number }

interface CartState {
  items: CartItem[];
  coupon: string | null;
  status: 'idle' | 'checkingOut' | 'failed';
}

const initialState: CartState = { items: [], coupon: null, status: 'idle' };
// or: const initialState = { ... } satisfies CartState as CartState;

export const cartSlice = createSlice({
  name: 'cart',
  initialState,                    // the state type is taken from here
  reducers: {
    itemAdded(state, action: PayloadAction<Omit<CartItem, 'qty'>>) {
      const found = state.items.find(i => i.id === action.payload.id);
      if (found) found.qty += 1;
      else state.items.push({ ...action.payload, qty: 1 });
    },
    qtyChanged: {
      reducer(state, action: PayloadAction<{ id: string; qty: number }>) {
        const item = state.items.find(i => i.id === action.payload.id);
        if (item) item.qty = Math.max(1, action.payload.qty);
      },
      prepare(id: string, qty: number) {        // two arguments → typed creator
        return { payload: { id, qty } };
      },
    },
    couponApplied(state, action: PayloadAction<string | null>) {
      state.coupon = action.payload;
    },
  },
});

export const { itemAdded, qtyChanged, couponApplied } = cartSlice.actions;
// qtyChanged('p1', 3)  ✓    qtyChanged('p1')  ✗ type error
```

:::warning Do not type initialState with a cast that hides mistakes
`initialState: {} as CartState` compiles even though the object is missing fields, so your
"initial" state is wrong at runtime. Declare a typed constant instead. Use `as` only for
narrowing a field, for example `user: null as User | null`.
:::

### Typing thunks

```ts
// app/withTypes.ts
import { createAsyncThunk } from '@reduxjs/toolkit';
import type { AppDispatch, RootState } from './store';

export const createAppAsyncThunk = createAsyncThunk.withTypes<{
  state: RootState;
  dispatch: AppDispatch;
  rejectValue: string;
  extra: { api: ApiClient };
}>();
```

```ts
export const applyCoupon = createAppAsyncThunk(
  'cart/applyCoupon',
  async (code: string, { getState, rejectWithValue, extra }) => {
    if (getState().cart.items.length === 0) return rejectWithValue('Cart is empty');
    const res = await extra.api.post<{ valid: boolean }>('/coupons/check', { code });
    if (!res.valid) return rejectWithValue('Invalid coupon');
    return code;                       // fulfilled payload type: string
  },
);
// action.payload in rejected is string | undefined (typed)
```

Hand-written thunks use `ThunkAction`:

```ts
import type { ThunkAction, UnknownAction } from '@reduxjs/toolkit';
export type AppThunk<R = void> =
  ThunkAction<R, RootState, { api: ApiClient }, UnknownAction>;

export const clearIfExpired = (): AppThunk => (dispatch, getState) => {
  if (Date.now() > getState().auth.expiresAt) dispatch(loggedOut());
};
```

### Typing middleware and listeners

```ts
import { isAction, type Middleware } from '@reduxjs/toolkit';

// Middleware<DispatchExtension, State>
export const audit: Middleware<{}, RootState> = store => next => action => {
  if (isAction(action) && action.type.startsWith('cart/')) {   // action is unknown
    console.log('cart size', store.getState().cart.items.length);
  }
  return next(action);
};
```

```ts
// Typed listener helpers
export const startAppListening =
  listenerMiddleware.startListening.withTypes<RootState, AppDispatch>();

// Typed selector creator
export const createAppSelector = createSelector.withTypes<RootState>();
```

:::tip Matching actions with type narrowing
`itemAdded.match(action)` is a **type guard**: inside the `if`, `action.payload` is typed.
Prefer it over comparing `action.type` strings in middleware and listeners.
:::

## Testing philosophy

:::eli10 Test the shop, not the cash register's wires
You want to know: "If a customer buys a mug, does the receipt show one mug?" You do not need to
check which wire inside the till carried the signal. Good Redux tests check **behaviour**:
given these actions or clicks, is the result right? They do not check which internal
function was called.
:::

The Redux team recommends:

1. **Integration tests first:** render components with a **real store** and a **mocked
   network** (MSW). Click buttons, assert on the screen.
2. **Unit tests** for complex reducers and selectors (pure functions: trivial to test).
3. **Avoid mocking** `useSelector`, `useDispatch` or the store; it tests implementation
   details and breaks on refactors.

Tools: Vitest or Jest, React Testing Library, `@testing-library/user-event`, MSW 2.

## Testing reducers

```ts
// features/cart/cartSlice.test.ts
import { describe, expect, it } from 'vitest';
import reducer, { itemAdded, qtyChanged } from './cartSlice';

describe('cart reducer', () => {
  it('returns the initial state', () => {
    expect(reducer(undefined, { type: 'unknown' })).toEqual({
      items: [], coupon: null, status: 'idle',
    });
  });

  it('adds a new item with qty 1, then increments', () => {
    let state = reducer(undefined, itemAdded({ id: 'p1', title: 'Mug', price: 9 }));
    state = reducer(state, itemAdded({ id: 'p1', title: 'Mug', price: 9 }));
    expect(state.items).toEqual([{ id: 'p1', title: 'Mug', price: 9, qty: 2 }]);
  });

  it('never sets qty below 1', () => {
    const start = { items: [{ id: 'p1', title: 'Mug', price: 9, qty: 2 }],
      coupon: null, status: 'idle' as const };
    expect(reducer(start, qtyChanged('p1', 0)).items[0].qty).toBe(1);
  });
});
```

Note `cartSlice.reducer` is exported as `default` in the slice file for these tests.

## Testing selectors

```ts
import { selectSubtotal } from './cartSelectors';

it('computes the subtotal', () => {
  const state = {
    cart: { items: [{ id: 'a', price: 10, qty: 2 }, { id: 'b', price: 5, qty: 1 }] },
  } as RootState;
  expect(selectSubtotal(state)).toBe(25);
});

it('memoizes', () => {
  const state = { cart: { items: [] } } as unknown as RootState;
  selectSubtotal.resetRecomputations();
  selectSubtotal(state);
  selectSubtotal(state);
  expect(selectSubtotal.recomputations()).toBe(1);
});
```

## MSW: a fake server for tests

```ts
// test/server.ts
import { http, HttpResponse, delay } from 'msw';
import { setupServer } from 'msw/node';

export const handlers = [
  http.get('*/api/products', async () => {
    await delay(50);
    return HttpResponse.json([{ id: 'p1', title: 'Mug', price: 9 }]);
  }),
  http.post('*/api/coupons/check', async ({ request }) => {
    const { code } = (await request.json()) as { code: string };
    return HttpResponse.json({ valid: code === 'SAVE10' });
  }),
];

export const server = setupServer(...handlers);
```

```ts
// test/setup.ts (configured as setupFiles in vitest.config.ts)
import '@testing-library/jest-dom/vitest';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { server } from './server';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
```

:::warning Absolute URLs in Node
In Node-based test runners, `fetch` (and therefore `fetchBaseQuery`) cannot resolve relative
URLs like `/api/products`. Give the base URL an absolute origin in tests (for example
`baseUrl: import.meta.env.VITE_API_URL ?? 'http://localhost/api'`), and match handlers with
a wildcard like `'*/api/products'`.
:::

## Testing thunks with a real store

```ts
import { setupStore } from '../../app/store';
import { applyCoupon } from './cartThunks';
import { itemAdded } from './cartSlice';

it('applies a valid coupon', async () => {
  const store = setupStore();
  store.dispatch(itemAdded({ id: 'p1', title: 'Mug', price: 9 }));

  const result = await store.dispatch(applyCoupon('SAVE10'));

  expect(applyCoupon.fulfilled.match(result)).toBe(true);
  expect(store.getState().cart.coupon).toBe('SAVE10');
});

it('rejects on an empty cart', async () => {
  const store = setupStore();
  await expect(store.dispatch(applyCoupon('SAVE10')).unwrap())
    .rejects.toBe('Cart is empty');
});
```

## renderWithProviders for components

```tsx
// test/utils.tsx
import type { PropsWithChildren, ReactElement } from 'react';
import { render, type RenderOptions } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router';
import { setupStore, type AppStore, type RootState } from '../app/store';

interface ExtendedRenderOptions extends Omit<RenderOptions, 'queries'> {
  preloadedState?: Partial<RootState>;
  store?: AppStore;
  route?: string;
}

export function renderWithProviders(
  ui: ReactElement,
  {
    preloadedState = {},
    store = setupStore(preloadedState),
    route = '/',
    ...renderOptions
  }: ExtendedRenderOptions = {},
) {
  function Wrapper({ children }: PropsWithChildren) {
    return (
      <Provider store={store}>
        <MemoryRouter initialEntries={[route]}>{children}</MemoryRouter>
      </Provider>
    );
  }
  return {
    store,
    user: userEvent.setup(),
    ...render(ui, { wrapper: Wrapper, ...renderOptions }),
  };
}
```

```tsx
// features/products/ProductList.test.tsx
import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { server } from '../../test/server';
import { renderWithProviders } from '../../test/utils';
import { ProductList } from './ProductList';

it('loads products and adds one to the cart', async () => {
  const { store, user } = renderWithProviders(<ProductList />);

  expect(screen.getByText(/loading/i)).toBeInTheDocument();
  const addButton = await screen.findByRole('button', { name: /add mug/i });

  await user.click(addButton);

  expect(store.getState().cart.items).toHaveLength(1);
  expect(screen.getByLabelText(/cart count/i)).toHaveTextContent('1');
});

it('shows an error when the API fails', async () => {
  server.use(http.get('*/api/products', () => new HttpResponse(null, { status: 500 })));
  renderWithProviders(<ProductList />);
  expect(await screen.findByText(/something went wrong/i)).toBeInTheDocument();
});

it('renders a preloaded cart', () => {
  renderWithProviders(<CartBadge />, {
    preloadedState: {
      cart: { items: [{ id: 'p1', title: 'Mug', price: 9, qty: 3 }], coupon: null,
        status: 'idle' },
    },
  });
  expect(screen.getByLabelText(/cart count/i)).toHaveTextContent('3');
});
```

:::tip A fresh store per test
Creating the store inside `renderWithProviders` gives each test its own store and its own
RTK Query cache, so tests never leak data into each other. Never import the app's singleton
`store` into tests.
:::

## Redux DevTools like a pro

:::eli10 A video recorder for your app
Redux DevTools records every action, like frames of a video. You can pause, rewind to any
frame, see exactly what changed between frames, cut a frame out and watch what the video
would have looked like without it, and even save the video to send to a friend.
:::

Install the Redux DevTools browser extension. `configureStore` connects to it automatically
in development.

| Feature | Where | Use it for |
|---------|-------|------------|
| Action list | left panel | See every action in order, with timestamps |
| Action tab | right panel | Inspect `type`, `payload`, `meta` |
| State tab | right panel | Full state after the selected action |
| Diff tab | right panel | Exactly what this action changed |
| Trace tab | right panel | Stack trace showing which code dispatched (needs `trace: true`) |
| Jump | per action | Time travel: view the app at that point |
| Skip | per action | Recompute state as if this action never happened |
| Slider | bottom | Scrub through history; replay at speed |
| Dispatcher | bottom | Dispatch a custom action by hand |
| Import/Export | bottom | Save the action log as JSON; load a colleague's bug recording |
| Persist | bottom | Keep history across page reloads |
| RTK Query tab | top | See queries, subscriptions, tags and cache timing |

```ts
const store = configureStore({
  reducer: rootReducer,
  devTools: process.env.NODE_ENV !== 'production' && {
    name: 'Shop App',
    trace: true,           // record stack traces (slower; dev only)
    traceLimit: 25,
    maxAge: 100,           // actions kept in history
    actionsDenylist: ['ui/mouseMoved'], // hide noisy actions
    actionSanitizer: action =>
      action.type === 'auth/loggedIn' ? { ...action, payload: '<redacted>' } : action,
    stateSanitizer: state =>
      ({ ...state, auth: { ...state.auth, accessToken: '<redacted>' } }),
  },
});
```

:::warning Do not ship secrets into DevTools
RTK's default is `devTools: true`, which connects whenever the extension is installed, even
in a production build. Anyone with the extension could then read your users' state. Pass a
condition like the one above to switch it off in production, and sanitize tokens and personal
data in development builds that are shared with testers.
:::

:::concept Why time travel works
DevTools stores the **action log** and the initial state. Jumping or skipping recomputes the
state by replaying actions through your reducers. That only works because reducers are pure
and state is immutable and serializable, which is exactly what the dev-only checks in
`configureStore` enforce.
:::

## Persisting state with redux-persist

:::eli10 Saving your game
When you switch off a games console, a good game saves your progress. Next time you turn it on,
you continue where you left off. redux-persist saves chosen parts of the store to storage and
loads them back when the app starts.
:::

```bash
npm install redux-persist
```

```ts
// app/store.ts
import { combineSlices, configureStore } from '@reduxjs/toolkit';
import {
  persistReducer, persistStore, FLUSH, REHYDRATE, PAUSE, PERSIST, PURGE, REGISTER,
} from 'redux-persist';
import storage from 'redux-persist/lib/storage'; // localStorage on the web

const rootReducer = combineSlices(authSlice, cartSlice, settingsSlice, api);

const persistConfig = {
  key: 'root',
  version: 1,
  storage,
  whitelist: ['cart', 'settings'], // ONLY these slices are saved
  // never persist the RTK Query cache ('api') or sensitive auth tokens in localStorage
};

const persistedReducer = persistReducer(persistConfig, rootReducer);

export const store = configureStore({
  reducer: persistedReducer,
  middleware: gDM =>
    gDM({
      serializableCheck: {
        // redux-persist dispatches actions containing functions on purpose
        ignoredActions: [FLUSH, REHYDRATE, PAUSE, PERSIST, PURGE, REGISTER],
      },
    }).concat(api.middleware),
});

export const persistor = persistStore(store);
export type RootState = ReturnType<typeof rootReducer>;
```

```tsx
// main.tsx
import { PersistGate } from 'redux-persist/integration/react';

createRoot(document.getElementById('root')!).render(
  <Provider store={store}>
    <PersistGate loading={<SplashScreen />} persistor={persistor}>
      <App />
    </PersistGate>
  </Provider>,
);
```

:::note Migrations and alternatives
When you change a persisted slice's shape, bump `version` and add a `migrate` function, or
old saved data will be loaded into the new shape. redux-persist is stable but rarely updated.
For simple cases, a few lines with the listener middleware (save on change, `preloadedState`
on start) is a perfectly good alternative and avoids the extra dependency.
:::

```ts
// Minimal persistence without a library
const saved = localStorage.getItem('cart');
export const store = configureStore({
  reducer: rootReducer,
  preloadedState: saved ? { cart: JSON.parse(saved) } : undefined,
  middleware: gDM => gDM().prepend(listenerMiddleware.middleware),
});

startAppListening({
  predicate: (_a, curr, prev) => curr.cart !== prev.cart,
  effect: async (_a, api) => {
    api.cancelActiveListeners();
    await api.delay(300);
    localStorage.setItem('cart', JSON.stringify(api.getState().cart));
  },
});
```

## Testing listeners and debounced logic

Listeners run inside the store, so test them through a real store. Fake timers make
debounce delays instant.

```ts
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

// Assumes setupStore prepends listenerMiddleware and the cart persistence listener
// from the previous section is registered.
it('saves the cart to localStorage 300ms after the last change', async () => {
  const store = setupStore();
  const setItem = vi.spyOn(Storage.prototype, 'setItem');

  store.dispatch(itemAdded({ id: 'p1', title: 'Mug', price: 900 }));
  store.dispatch(itemAdded({ id: 'p2', title: 'Tee', price: 1500 }));
  expect(setItem).not.toHaveBeenCalled();         // still debouncing

  await vi.advanceTimersByTimeAsync(300);
  expect(setItem).toHaveBeenCalledTimes(1);       // only the last change was saved
  expect(JSON.parse(setItem.mock.calls[0][1]).items).toHaveLength(2);
});
```

:::warning Listeners are registered once per module
If listeners are registered at module level with a single shared `listenerMiddleware`, they
stay registered across tests and across stores, which is what you want for the app. If a
test needs a clean slate, call `listenerMiddleware.clearListeners()` in `afterEach`, then
re-register, or build the listener middleware inside `setupStore`.
:::

## Testing RTK Query hooks

Usually you test components that use the hooks (as above). To test a hook alone, use
`renderHook` with the same provider wrapper.

```tsx
import { renderHook, waitFor } from '@testing-library/react';

it('fetches posts', async () => {
  const store = setupStore();
  const wrapper = ({ children }: PropsWithChildren) =>
    <Provider store={store}>{children}</Provider>;

  const { result } = renderHook(() => useGetPostsQuery(), { wrapper });

  expect(result.current.isLoading).toBe(true);
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(result.current.data).toHaveLength(1);
});
```

## What to test at each level

| Level | Test | Tools |
|-------|------|-------|
| Reducers / slices | Given state + action → expected state | Plain unit tests |
| Selectors | Given state → expected value; memoization | Plain unit tests |
| Thunks | Real store + MSW → resulting state | `setupStore`, MSW |
| Listeners | Real store + fake timers → effects | `vi.useFakeTimers` |
| Components | Render + user events → screen and state | RTL, `renderWithProviders`, MSW |
| Whole flows | Real browser | Playwright or Cypress |

## Practice

:::question Q1. Why infer RootState from the reducer instead of writing an interface?
**Answer:** The reducers already define the state shape. Inferring with
`ReturnType<typeof rootReducer>` keeps types in sync automatically; a hand-written interface
can drift from reality. Inferring from the reducer (not the store) avoids circular types when
the store is built by a `setupStore` factory.
:::

:::question Q2. What does `useSelector.withTypes<RootState>()` give you?
**Answer:** A pre-typed `useAppSelector` hook whose selector parameter is already
`RootState`, so you do not annotate `state` in every component, and selector return types are
inferred.
:::

:::question Q3. Why is AppDispatch different from the plain Dispatch type?
**Answer:** The store's dispatch is enhanced by middleware. With thunk, it accepts functions
and returns their result (Promises with `.unwrap()` for async thunks). `typeof
store.dispatch` captures those overloads; plain `Dispatch` only accepts action objects.
:::

:::question Q4. What does the Redux team recommend testing, and what should you avoid?
**Answer:** Prefer integration tests that render components with a real store and a mocked
network (MSW), asserting on what the user sees. Unit-test complex reducers and selectors.
Avoid mocking `useSelector`/`useDispatch` or the store, which ties tests to implementation
details.
:::

:::question Q5. Why must each test create its own store?
**Answer:** A shared store keeps state (and RTK Query cache entries) between tests, so test
order changes results. A fresh `setupStore(preloadedState)` per test isolates them.
:::

:::question Q6. What does "Skip" do in Redux DevTools and why is it possible?
**Answer:** It recomputes the state as if that action had never been dispatched, by replaying
all other actions from the initial state through the reducers. It is possible because
reducers are pure and state is immutable and serializable.
:::

:::question Q7. Why does redux-persist need serializableCheck configuration?
**Answer:** redux-persist dispatches internal actions (`persist/PERSIST`, `persist/REHYDRATE`,
...) that carry functions such as `register` and `rehydrate` callbacks. RTK's dev-only
serializability middleware would warn about them, so those action types are added to
`ignoredActions`.
:::

:::exercise Typed thunk plus test
Write `fetchProfile` with `createAppAsyncThunk` that returns `rejectWithValue('Not found')`
on 404, a slice handling it, and a test using MSW that checks the rejected path.

**Solution**

```ts
// features/profile/profileSlice.ts
export const fetchProfile = createAppAsyncThunk(
  'profile/fetch',
  async (id: string, { rejectWithValue }) => {
    const res = await fetch(`http://localhost/api/profiles/${id}`);
    if (res.status === 404) return rejectWithValue('Not found');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as Profile;
  },
);

export const profileSlice = createSlice({
  name: 'profile',
  initialState: { data: null as Profile | null, error: null as string | null },
  reducers: {},
  extraReducers: b => {
    b.addCase(fetchProfile.fulfilled, (s, a) => { s.data = a.payload; s.error = null; });
    b.addCase(fetchProfile.rejected, (s, a) => { s.error = a.payload ?? 'Failed'; });
  },
});
```

```ts
// profileSlice.test.ts
it('stores "Not found" on 404', async () => {
  server.use(
    http.get('*/api/profiles/:id', () => new HttpResponse(null, { status: 404 })),
  );
  const store = setupStore();
  await store.dispatch(fetchProfile('x'));
  expect(store.getState().profile.error).toBe('Not found');
});
```

Why it works: `withTypes` types `rejectWithValue` as `string`, so `a.payload` is
`string | undefined` in the rejected case. MSW overrides the handler for this one test, and a
fresh store keeps the test isolated.
:::

:::exercise Write renderWithProviders and use it
Write a minimal `renderWithProviders` (no router) and test that clicking `+` in a `Counter`
component updates both the screen and the store.

**Solution**

```tsx
export function renderWithProviders(
  ui: ReactElement,
  { preloadedState, store = setupStore(preloadedState) }:
    { preloadedState?: Partial<RootState>; store?: AppStore } = {},
) {
  const Wrapper = ({ children }: PropsWithChildren) =>
    <Provider store={store}>{children}</Provider>;
  return { store, user: userEvent.setup(), ...render(ui, { wrapper: Wrapper }) };
}

it('increments', async () => {
  const { store, user } = renderWithProviders(<Counter />, {
    preloadedState: { counter: { value: 5, step: 1 } },
  });
  await user.click(screen.getByRole('button', { name: '+' }));
  expect(screen.getByText('6')).toBeInTheDocument();
  expect(store.getState().counter.value).toBe(6);
});
```

Why it works: the test uses the real slice, real store and real `Provider`, so it checks the
full flow from click to DOM. `preloadedState` sets up the scenario without dispatching setup
actions.
:::

:::exercise Sanitize DevTools and persist safely
Configure a store that: persists only `settings` and `cart`; never persists `auth`; hides the
`auth.accessToken` in DevTools; and turns DevTools off in production.

**Solution**

```ts
const persistedReducer = persistReducer(
  { key: 'root', version: 1, storage, whitelist: ['settings', 'cart'] },
  rootReducer,
);

export const store = configureStore({
  reducer: persistedReducer,
  devTools: import.meta.env.DEV && {
    stateSanitizer: (state: any) =>
      state.auth ? { ...state, auth: { ...state.auth, accessToken: '<hidden>' } } : state,
  },
  middleware: gDM =>
    gDM({
      serializableCheck: {
        ignoredActions: [FLUSH, REHYDRATE, PAUSE, PERSIST, PURGE, REGISTER],
      },
    }),
});
export const persistor = persistStore(store);
```

Why it works: the `whitelist` limits what reaches storage; the sanitizer only changes what
DevTools displays (not the real state); `import.meta.env.DEV` is `false` in production
builds, which disables the DevTools connection.
:::

:::remember
- Infer `RootState` from the root reducer and `AppDispatch` from the store; never hand-write
  them.
- Use `useSelector.withTypes`, `useDispatch.withTypes`, `createAsyncThunk.withTypes`,
  `createSelector.withTypes` and `startListening.withTypes`.
- Type actions with `PayloadAction<T>`; use `.match()` as a type guard.
- Prefer integration tests: real store, `renderWithProviders`, MSW; unit-test reducers and
  selectors.
- Create a fresh store per test with a `setupStore(preloadedState)` factory.
- DevTools: inspect, diff, jump, skip, trace, export; sanitize secrets; disable in production.
- redux-persist: whitelist slices, ignore its actions in the serializability check, never
  persist the RTK Query cache.
:::
