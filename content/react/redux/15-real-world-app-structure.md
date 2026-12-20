# Real-World Redux App Structure

:::goals
- Organize a Redux codebase by feature ("feature folders" and the "ducks" idea)
- Set up the store, typed hooks, listener middleware and API service in an `app/` folder
- Build a complete mini e-commerce app: products with RTK Query, a cart slice with total
  selectors, an auth slice, a checkout thunk and analytics listeners
- See how all the pieces talk to each other through actions, never through imports of
  each other's internals
- Know the rules that keep a large Redux codebase healthy as the team grows
:::

## Organizing by feature

:::eli10 Pack by room, not by object type
When you move house, you could put all the cups from every room in one box, all the books
in another and all the cables in a third. Unpacking would be a nightmare: to set up the
kitchen you would open every box. Smart movers pack **by room**: everything for the kitchen
in the kitchen boxes. Feature folders pack your code by room.
:::

Older Redux apps grouped files **by type**:

```text
src/
  actions/     todoActions.js  userActions.js  cartActions.js
  constants/   todoTypes.js    userTypes.js    cartTypes.js
  reducers/    todoReducer.js  userReducer.js  cartReducer.js
  components/  ...
```

Changing one feature meant editing four folders. The modern recommendation is to group
**by feature**:

```text
src/
  features/
    todos/    todosSlice.ts  TodoList.tsx  todosSelectors.ts
    cart/     cartSlice.ts   CartPage.tsx
```

### The "ducks" pattern

"Ducks" (from the last syllable of "Redux") is an older community convention: put a
feature's action types, action creators and reducer **in one file**, export the reducer as
default and the action creators as named exports. `createSlice` is ducks by design: one call
gives you all three.

| Approach | Pros | Cons |
|----------|------|------|
| Folder by type | Familiar from MVC | One change touches many folders; hard to delete a feature |
| Feature folders | Everything for a feature together; easy to own and delete | Need clear rules for shared code |
| Ducks / slice files | Minimal files; one place per feature's logic | Very large slices need splitting |

## The project layout

Here is the complete layout of the shop we will build.

```text
src/
  main.tsx                     ← renders <Provider>, imports listeners
  App.tsx                      ← routes
  app/
    store.ts                   ← setupStore, RootState, AppDispatch
    hooks.ts                   ← useAppDispatch, useAppSelector
    withTypes.ts               ← createAppAsyncThunk, createAppSelector
    listenerMiddleware.ts      ← listener instance + startAppListening
  services/
    api.ts                     ← one createApi for the backend (empty endpoints)
  features/
    auth/
      authApi.ts               ← login/logout endpoints (injectEndpoints)
      authSlice.ts             ← user + token, reacts to login matchers
      LoginForm.tsx
    products/
      productsApi.ts           ← getProducts, getProduct (injectEndpoints)
      ProductList.tsx
      ProductCard.tsx
    cart/
      cartSlice.ts             ← items, add/remove/qty, selectors for totals
      CartPage.tsx
      CartBadge.tsx
    checkout/
      checkoutSlice.ts         ← placeOrder thunk + status
      CheckoutButton.tsx
    analytics/
      analyticsListeners.ts    ← tracks events, persists cart
  components/                  ← shared, Redux-free UI (Button, Price, Spinner)
  test/                        ← server.ts (MSW), utils.tsx (renderWithProviders)
```

```mermaid
flowchart LR
  UI["Feature components"] -->|"dispatch"| ST["Store"]
  ST --> CS["cart slice"]
  ST --> AS["auth slice"]
  ST --> KS["checkout slice"]
  ST --> API["api slice - RTK Query"]
  ST --> LM["listener middleware"]
  LM -->|"track"| AN["Analytics service"]
  API -->|"fetch"| BE["Backend"]
  KS -->|"thunk POST order"| BE
  ST -->|"selectors"| UI
```

## app/: the wiring

```ts
// src/services/api.ts
import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react';
import type { RootState } from '../app/store';

export const api = createApi({
  reducerPath: 'api',
  baseQuery: fetchBaseQuery({
    baseUrl: import.meta.env.VITE_API_URL ?? '/api',
    prepareHeaders: (headers, { getState }) => {
      const token = (getState() as RootState).auth.token;
      if (token) headers.set('Authorization', `Bearer ${token}`);
      return headers;
    },
  }),
  tagTypes: ['Product', 'Order'],
  endpoints: () => ({}), // features inject their own endpoints
});
```

```ts
// src/app/listenerMiddleware.ts
import { addListener, createListenerMiddleware } from '@reduxjs/toolkit';
import type { AppDispatch, RootState } from './store';

export const listenerMiddleware = createListenerMiddleware();
export const startAppListening =
  listenerMiddleware.startListening.withTypes<RootState, AppDispatch>();
export const addAppListener = addListener.withTypes<RootState, AppDispatch>();
```

```ts
// src/app/store.ts
import { combineSlices, configureStore } from '@reduxjs/toolkit';
import { setupListeners } from '@reduxjs/toolkit/query';
import { api } from '../services/api';
import { authSlice } from '../features/auth/authSlice';
import { cartSlice } from '../features/cart/cartSlice';
import { checkoutSlice } from '../features/checkout/checkoutSlice';
import { listenerMiddleware } from './listenerMiddleware';

export const rootReducer = combineSlices(api, authSlice, cartSlice, checkoutSlice);
export type RootState = ReturnType<typeof rootReducer>;

function loadCart(): Partial<RootState> | undefined {
  try {
    const raw = localStorage.getItem('cart');
    return raw ? { cart: JSON.parse(raw) } : undefined;
  } catch {
    return undefined;
  }
}

export function setupStore(preloadedState: Partial<RootState> | undefined = loadCart()) {
  const store = configureStore({
    reducer: rootReducer,
    preloadedState,
    middleware: gDM =>
      gDM().prepend(listenerMiddleware.middleware).concat(api.middleware),
    devTools: import.meta.env.DEV,
  });
  setupListeners(store.dispatch);
  return store;
}

export const store = setupStore();
export type AppStore = ReturnType<typeof setupStore>;
export type AppDispatch = AppStore['dispatch'];
```

```ts
// src/app/hooks.ts
import { useDispatch, useSelector } from 'react-redux';
import type { AppDispatch, RootState } from './store';

export const useAppDispatch = useDispatch.withTypes<AppDispatch>();
export const useAppSelector = useSelector.withTypes<RootState>();
```

```ts
// src/app/withTypes.ts
import { createAsyncThunk, createSelector } from '@reduxjs/toolkit';
import type { AppDispatch, RootState } from './store';

export const createAppAsyncThunk = createAsyncThunk.withTypes<{
  state: RootState;
  dispatch: AppDispatch;
  rejectValue: string;
}>();

export const createAppSelector = createSelector.withTypes<RootState>();
```

:::concept Circular imports and type-only imports
`store.ts` imports the slices, and slices import `RootState` from `store.ts`. That is a
cycle, but `import type` is erased at compile time, so there is no runtime cycle. Keep
imports **from** `app/store` in feature files type-only. Runtime values flow one way:
features → store.
:::

## features/products: server data with RTK Query

```ts
// src/features/products/productsApi.ts
import { api } from '../../services/api';

export interface Product {
  id: string;
  title: string;
  price: number;   // in cents to avoid floating point errors
  stock: number;
  image: string;
}

export const productsApi = api.injectEndpoints({
  endpoints: build => ({
    getProducts: build.query<Product[], { category?: string } | void>({
      query: args => ({ url: 'products', params: args ?? {} }),
      providesTags: result => [
        ...(result ?? []).map(p => ({ type: 'Product' as const, id: p.id })),
        { type: 'Product' as const, id: 'LIST' },
      ],
    }),
    getProduct: build.query<Product, string>({
      query: id => `products/${id}`,
      providesTags: (_r, _e, id) => [{ type: 'Product', id }],
    }),
  }),
});

export const { useGetProductsQuery, useGetProductQuery } = productsApi;
```

```tsx
// src/features/products/ProductCard.tsx
import { memo } from 'react';
import { useAppDispatch, useAppSelector } from '../../app/hooks';
import { itemAdded, selectQtyInCart } from '../cart/cartSlice';
import type { Product } from './productsApi';
import { Price } from '../../components/Price';

export const ProductCard = memo(function ProductCard({ product }: { product: Product }) {
  const dispatch = useAppDispatch();
  const inCart = useAppSelector(state => selectQtyInCart(state, product.id));
  const soldOut = inCart >= product.stock;

  return (
    <article className="card">
      <img src={product.image} alt="" />
      <h3>{product.title}</h3>
      <Price cents={product.price} />
      <button
        disabled={soldOut}
        aria-label={`Add ${product.title}`}
        onClick={() =>
          dispatch(
            itemAdded({ id: product.id, title: product.title, price: product.price }),
          )
        }
      >
        {soldOut ? 'No more stock' : inCart ? `Add another (${inCart})` : 'Add to cart'}
      </button>
    </article>
  );
});
```

```tsx
// src/features/products/ProductList.tsx
import { useSearchParams } from 'react-router';
import { useGetProductsQuery } from './productsApi';
import { ProductCard } from './ProductCard';
import { Spinner } from '../../components/Spinner';

export function ProductList() {
  const [params] = useSearchParams();
  const category = params.get('category') ?? undefined; // URL state, not Redux
  const { data = [], isLoading, isFetching, isError, refetch } =
    useGetProductsQuery({ category });

  if (isLoading) return <Spinner label="Loading products" />;
  if (isError) {
    return <p>Something went wrong. <button onClick={refetch}>Retry</button></p>;
  }
  return (
    <section aria-busy={isFetching} className="grid">
      {data.map(p => <ProductCard key={p.id} product={p} />)}
    </section>
  );
}
```

## features/cart: client state with derived totals

```ts
// src/features/cart/cartSlice.ts
import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import { createAppSelector } from '../../app/withTypes';
import { loggedOut } from '../auth/authSlice';
import { placeOrder } from '../checkout/checkoutSlice';

export interface CartLine { id: string; title: string; price: number; qty: number }
export interface CartState { lines: Record<string, CartLine>; ids: string[] }

const initialState: CartState = { lines: {}, ids: [] };
const TAX_RATE = 0.18;

export const cartSlice = createSlice({
  name: 'cart',
  initialState,
  reducers: {
    itemAdded(state, action: PayloadAction<Omit<CartLine, 'qty'>>) {
      const line = state.lines[action.payload.id];
      if (line) line.qty += 1;
      else {
        state.lines[action.payload.id] = { ...action.payload, qty: 1 };
        state.ids.push(action.payload.id);
      }
    },
    itemRemoved(state, action: PayloadAction<string>) {
      delete state.lines[action.payload];
      state.ids = state.ids.filter(id => id !== action.payload);
    },
    qtyChanged: {
      reducer(state, action: PayloadAction<{ id: string; qty: number }>) {
        const line = state.lines[action.payload.id];
        if (!line) return;
        if (action.payload.qty <= 0) {
          delete state.lines[action.payload.id];
          state.ids = state.ids.filter(id => id !== action.payload.id);
        } else {
          line.qty = action.payload.qty;
        }
      },
      prepare: (id: string, qty: number) => ({ payload: { id, qty } }),
    },
    cartCleared: () => initialState,
  },
  extraReducers: builder => {
    builder
      .addCase(loggedOut, () => initialState)
      .addCase(placeOrder.fulfilled, () => initialState);
  },
  selectors: {
    selectCartIds: state => state.ids,
    selectCartLines: state => state.lines,
    selectQtyInCart: (state, id: string) => state.lines[id]?.qty ?? 0,
  },
});

export const { itemAdded, itemRemoved, qtyChanged, cartCleared } = cartSlice.actions;
export const { selectCartIds, selectCartLines, selectQtyInCart } = cartSlice.selectors;

// Derived data: memoized, never stored
export const selectCartItems = createAppSelector(
  [selectCartIds, selectCartLines],
  (ids, lines) => ids.map(id => lines[id]),
);

export const selectCartCount = createAppSelector([selectCartItems], items =>
  items.reduce((n, i) => n + i.qty, 0),
);

export const selectSubtotal = createAppSelector([selectCartItems], items =>
  items.reduce((sum, i) => sum + i.price * i.qty, 0),
);

export const selectTax = createAppSelector(
  [selectSubtotal],
  sub => Math.round(sub * TAX_RATE),
);

export const selectTotal = createAppSelector(
  [selectSubtotal, selectTax],
  (sub, tax) => sub + tax,
);
```

```tsx
// src/features/cart/CartBadge.tsx
import { Link } from 'react-router';
import { useAppSelector } from '../../app/hooks';
import { selectCartCount } from './cartSlice';

export function CartBadge() {
  const count = useAppSelector(selectCartCount); // a number: re-renders only on change
  return <Link to="/cart" aria-label="cart count">{count}</Link>;
}
```

```tsx
// src/features/cart/CartPage.tsx
import { useAppDispatch, useAppSelector } from '../../app/hooks';
import {
  itemRemoved, qtyChanged, selectCartItems, selectSubtotal, selectTax, selectTotal,
} from './cartSlice';
import { CheckoutButton } from '../checkout/CheckoutButton';
import { Price } from '../../components/Price';

export function CartPage() {
  const dispatch = useAppDispatch();
  const items = useAppSelector(selectCartItems);
  const subtotal = useAppSelector(selectSubtotal);
  const tax = useAppSelector(selectTax);
  const total = useAppSelector(selectTotal);

  if (items.length === 0) return <p>Your cart is empty.</p>;

  return (
    <section>
      <ul>
        {items.map(line => (
          <li key={line.id}>
            {line.title}
            <input
              type="number"
              min={0}
              value={line.qty}
              aria-label={`Quantity of ${line.title}`}
              onChange={e => dispatch(qtyChanged(line.id, Number(e.target.value)))}
            />
            <Price cents={line.price * line.qty} />
            <button onClick={() => dispatch(itemRemoved(line.id))}>Remove</button>
          </li>
        ))}
      </ul>
      <dl>
        <dt>Subtotal</dt><dd><Price cents={subtotal} /></dd>
        <dt>Tax</dt><dd><Price cents={tax} /></dd>
        <dt>Total</dt><dd><Price cents={total} /></dd>
      </dl>
      <CheckoutButton />
    </section>
  );
}
```

:::tip Prices in cents
Floating point maths makes `0.1 + 0.2 === 0.30000000000000004`. Store money as integer
cents (or minor units) in state and format only for display. This is a classic real-world
bug in shopping carts.
:::

## features/auth: reacting to RTK Query matchers

```ts
// src/features/auth/authApi.ts
import { api } from '../../services/api';

export interface User { id: string; name: string; email: string }
interface LoginResponse { user: User; token: string }

export const authApi = api.injectEndpoints({
  endpoints: build => ({
    login: build.mutation<LoginResponse, { email: string; password: string }>({
      query: body => ({ url: 'auth/login', method: 'POST', body }),
    }),
  }),
});

export const { useLoginMutation } = authApi;
```

```ts
// src/features/auth/authSlice.ts
import { createAction, createSlice } from '@reduxjs/toolkit';
import { authApi, type User } from './authApi';

export const loggedOut = createAction('auth/loggedOut');

interface AuthState { user: User | null; token: string | null }
const initialState: AuthState = { user: null, token: null };

export const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {},
  extraReducers: builder => {
    builder
      .addCase(loggedOut, () => initialState)
      // React to the RTK Query mutation succeeding
      .addMatcher(authApi.endpoints.login.matchFulfilled, (state, action) => {
        state.user = action.payload.user;
        state.token = action.payload.token;
      });
  },
  selectors: {
    selectCurrentUser: state => state.user,
    selectIsLoggedIn: state => state.token !== null, // derived, not stored
  },
});

export const { selectCurrentUser, selectIsLoggedIn } = authSlice.selectors;
```

```tsx
// src/features/auth/LoginForm.tsx
import { useNavigate } from 'react-router';
import { useLoginMutation } from './authApi';

export function LoginForm() {
  const [login, { isLoading, error }] = useLoginMutation();
  const navigate = useNavigate();

  async function action(formData: FormData) {
    try {
      await login({
        email: String(formData.get('email')),
        password: String(formData.get('password')),
      }).unwrap();
      navigate('/');
    } catch {
      /* error is shown below from the hook state */
    }
  }

  return (
    <form action={action}>
      <input name="email" type="email" required />
      <input name="password" type="password" required />
      <button disabled={isLoading}>Sign in</button>
      {error && <p role="alert">Wrong email or password</p>}
    </form>
  );
}
```

:::concept Slices listening to API actions
The auth slice never imports a component or calls the API itself. It **listens** to the
`login` mutation's fulfilled action using the endpoint's `matchFulfilled` matcher. The
component only calls the mutation. This decoupling is the heart of good Redux design: actions
are events, and any slice can react to them.
:::

## features/checkout: the thunk that ties it together

```ts
// src/features/checkout/checkoutSlice.ts
import { createSlice } from '@reduxjs/toolkit';
import { createAppAsyncThunk } from '../../app/withTypes';
import { api } from '../../services/api';
import type { CartLine } from '../cart/cartSlice';

export interface Order { id: string; total: number; lines: CartLine[] }

export const placeOrder = createAppAsyncThunk(
  'checkout/placeOrder',
  async (_: void, { getState, dispatch, rejectWithValue, signal }) => {
    const { auth, cart } = getState();
    if (!auth.token) return rejectWithValue('Please sign in to check out');

    const lines = cart.ids.map(id => cart.lines[id]);
    const res = await fetch(`${import.meta.env.VITE_API_URL ?? '/api'}/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify({ lines: lines.map(l => ({ id: l.id, qty: l.qty })) }),
      signal,
    });
    if (res.status === 409) return rejectWithValue('Some items just sold out');
    if (!res.ok) return rejectWithValue(`Checkout failed (${res.status})`);

    const order = (await res.json()) as Order;
    // Stock changed on the server: refresh any product data on screen
    dispatch(api.util.invalidateTags([{ type: 'Product', id: 'LIST' }]));
    return order;
  },
  {
    // Ignore double clicks while an order is being placed
    condition: (_, { getState }) => getState().checkout.status !== 'placing',
  },
);

interface CheckoutState {
  status: 'idle' | 'placing' | 'succeeded' | 'failed';
  error: string | null;
  lastOrderId: string | null;
}
const initialState: CheckoutState = { status: 'idle', error: null, lastOrderId: null };

export const checkoutSlice = createSlice({
  name: 'checkout',
  initialState,
  reducers: {},
  extraReducers: builder => {
    builder
      .addCase(placeOrder.pending, state => {
        state.status = 'placing';
        state.error = null;
      })
      .addCase(placeOrder.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.lastOrderId = action.payload.id;
      })
      .addCase(placeOrder.rejected, (state, action) => {
        if (action.meta.aborted) { state.status = 'idle'; return; }
        state.status = 'failed';
        state.error = action.payload ?? action.error.message ?? 'Checkout failed';
      });
  },
  selectors: {
    selectCheckoutStatus: s => s.status,
    selectCheckoutError: s => s.error,
  },
});

export const { selectCheckoutStatus, selectCheckoutError } = checkoutSlice.selectors;
```

```tsx
// src/features/checkout/CheckoutButton.tsx
import { useNavigate } from 'react-router';
import { useAppDispatch, useAppSelector } from '../../app/hooks';
import { placeOrder, selectCheckoutError, selectCheckoutStatus } from './checkoutSlice';

export function CheckoutButton() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const status = useAppSelector(selectCheckoutStatus);
  const error = useAppSelector(selectCheckoutError);

  async function onClick() {
    try {
      const order = await dispatch(placeOrder()).unwrap();
      navigate(`/orders/${order.id}`);
    } catch {
      // the error message is in the checkout slice; shown below
    }
  }

  return (
    <>
      <button onClick={onClick} disabled={status === 'placing'}>
        {status === 'placing' ? 'Placing order...' : 'Place order'}
      </button>
      {status === 'failed' && <p role="alert">{error}</p>}
    </>
  );
}
```

## features/analytics: side effects with listeners

```ts
// src/features/analytics/analyticsListeners.ts
import { isAnyOf } from '@reduxjs/toolkit';
import { startAppListening } from '../../app/listenerMiddleware';
import { itemAdded, itemRemoved, selectCartCount, selectTotal } from '../cart/cartSlice';
import { placeOrder } from '../checkout/checkoutSlice';
import { loggedOut } from '../auth/authSlice';
import { authApi } from '../auth/authApi';

const track = (event: string, data: Record<string, unknown> = {}) =>
  navigator.sendBeacon?.(
    '/analytics',
    JSON.stringify({ event, ...data, at: Date.now() }),
  );

// 1. Cart events
startAppListening({
  matcher: isAnyOf(itemAdded, itemRemoved),
  effect: (action, api) => {
    track(action.type, { cartCount: selectCartCount(api.getState()) });
  },
});

// 2. Purchase event with the total from BEFORE the cart was cleared
startAppListening({
  actionCreator: placeOrder.fulfilled,
  effect: (action, api) => {
    const totalBefore = selectTotal(api.getOriginalState());
    track('purchase', { orderId: action.payload.id, total: totalBefore });
  },
});

// 3. Login and logout
startAppListening({
  matcher: authApi.endpoints.login.matchFulfilled,
  effect: action => track('login', { userId: action.payload.user.id }),
});
startAppListening({ actionCreator: loggedOut, effect: () => track('logout') });

// 4. Persist the cart (debounced) whenever it changes
startAppListening({
  predicate: (_action, current, previous) => current.cart !== previous.cart,
  effect: async (_action, api) => {
    api.cancelActiveListeners();
    await api.delay(300);
    localStorage.setItem('cart', JSON.stringify(api.getState().cart));
  },
});
```

```tsx
// src/main.tsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { BrowserRouter } from 'react-router';
import { store } from './app/store';
import './features/analytics/analyticsListeners'; // registers listeners once
import App from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Provider store={store}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </Provider>
  </StrictMode>,
);
```

:::warning Register listeners once
`startAppListening` called at module top level runs once per module load. Do not call it
inside components (it would add duplicates on every render); use `addAppListener` dispatched
from a `useEffect` with cleanup if a listener truly belongs to a component's lifetime.
:::

## Tracing "Place order" through the app

```mermaid
sequenceDiagram
  participant U as User
  participant CB as CheckoutButton
  participant TH as placeOrder thunk
  participant RD as Reducers
  participant LS as Listeners
  participant BE as Backend
  U->>CB: click Place order
  CB->>TH: dispatch placeOrder
  TH->>RD: checkout placeOrder pending
  RD-->>CB: status placing so button disabled
  TH->>BE: POST orders
  BE-->>TH: 201 order
  TH->>RD: api invalidateTags Product LIST
  TH->>RD: checkout placeOrder fulfilled
  RD-->>RD: checkout succeeded and cart reset
  RD->>LS: purchase listener uses original state total
  LS->>BE: analytics beacon
  TH-->>CB: unwrap resolves order
  CB->>U: navigate to order page
```

## Rules that keep a large codebase healthy

1. **One store, one API slice per backend.** Inject endpoints per feature.
2. **Feature folders own their slice, selectors, components and listeners.**
3. **Components talk to Redux only through hooks, selectors and action creators**, never by
   reading `state.x.y` deeply or importing other features' internals.
4. **Events, not setters.** `orderPlaced`, not `setCartItems`. Let several slices react.
5. **Derived data in memoized selectors**, never stored.
6. **Server data in RTK Query**, URL data in the router, form state local.
7. **Side effects in listeners or thunks**, never in reducers or selectors.
8. **Shared UI components (`components/`) are Redux-free** so they are easy to reuse and test.
9. **Type-only imports from `app/store`** in features to avoid runtime cycles.
10. **Integration tests per feature** with `renderWithProviders` and MSW.

## Feature boundaries and public APIs

As a codebase grows, the biggest risk is features reaching into each other's internals.
Give each feature a small **public API** file and import only from it.

```ts
// src/features/cart/index.ts — the only file other features may import
export { cartSlice, itemAdded, itemRemoved, cartCleared } from './cartSlice';
export { selectCartCount, selectTotal, selectQtyInCart } from './cartSlice';
export { CartBadge } from './CartBadge';
export type { CartLine } from './cartSlice';
```

Enforce it with ESLint so nobody deep-imports by accident:

```json
{
  "rules": {
    "no-restricted-imports": ["error", {
      "patterns": [{
        "group": ["**/features/*/*"],
        "message": "Import from the feature's index.ts, not its internal files."
      }]
    }]
  }
}
```

:::concept Why boundaries matter for Redux specifically
Redux makes it **easy** for any component to read any part of state. That is powerful and
dangerous. If the checkout page reads `state.cart.lines[id].price` directly, the cart team
can never change its state shape. If it uses `selectTotal`, they can restructure freely.
Selectors and action creators are the contract; the state shape is a private detail.
:::

## Naming conventions

| Thing | Convention | Example |
|-------|-----------|---------|
| Slice name | camelCase noun | `cart`, `userSettings` |
| Action (event) | past tense, `slice/event` | `cart/itemAdded`, `auth/loggedOut` |
| Thunk | verb phrase | `placeOrder`, `fetchProducts` |
| Selector | `select` + noun | `selectCartCount`, `selectPostById` |
| RTK Query endpoint | `getX` / verb for mutations | `getProducts`, `addPost` |
| Hook | `use` + name | `useAppSelector`, `useGetProductsQuery` |
| Listener file | `featureListeners.ts` | `analyticsListeners.ts` |

## Scaling the store

- **Lazy-load** big, rarely used features with `combineSlices(...).withLazyLoadedSlices()` and
  `injectEndpoints` (exercise below).
- **Keep slices small**: if a slice grows beyond a few hundred lines, split by sub-domain
  (`cart` → `cartLines`, `cartPromotions`).
- **Measure** with the React Profiler and Redux DevTools; look for actions that change many
  slices or components that re-render on unrelated actions.
- **Document events**: a short list of the app's important actions (like `auth/loggedOut`,
  `checkout/placeOrder/fulfilled`) and who reacts to them is a great onboarding guide.

## Practice

:::question Q1. Why group files by feature instead of by type?
**Answer:** A change to one feature then touches one folder, ownership is clear, and a feature
can be deleted or lazy-loaded as a unit. Grouping by type spreads every feature across
actions, constants, reducers and components folders.
:::

:::question Q2. What is the ducks pattern, and how does createSlice relate to it?
**Answer:** Ducks puts a feature's action types, action creators and reducer in one module,
with the reducer as the default export. `createSlice` generates all three from one
definition, so a slice file is a ducks module by design.
:::

:::question Q3. How does the auth slice learn about a successful login without importing the component?
**Answer:** It uses `extraReducers` with `authApi.endpoints.login.matchFulfilled`. When the
mutation succeeds, RTK Query dispatches a fulfilled action; the matcher catches it and the
slice stores the user and token.
:::

:::question Q4. Why does the purchase listener use getOriginalState()?
**Answer:** `placeOrder.fulfilled` also resets the cart, so by the time the listener runs the
current state's cart is empty and the total would be 0. `getOriginalState()` returns the
state before that action, which still has the cart total.
:::

:::question Q5. What prevents double orders when the user double-clicks?
**Answer:** The thunk's `condition` returns `false` while `checkout.status` is `'placing'`, so
the second dispatch does nothing. The button is also disabled while placing.
:::

:::question Q6. Why is the selected category stored in the URL and not in Redux?
**Answer:** It should survive refresh, work with back/forward, and be shareable by link. The
router's search params give all of that; Redux would lose it on reload and duplicate state.
:::

:::question Q7. Why store prices in cents?
**Answer:** Binary floating point cannot represent many decimal fractions exactly, so adding
prices as decimals creates rounding errors. Integer cents add exactly; format for display only.
:::

:::exercise Add a wishlist feature
Add `features/wishlist` with a slice holding product ids, `toggled(id)`, a
`selectIsWished(state, id)` selector, reset on `loggedOut`, and a heart button in
`ProductCard`. Register the slice.

**Solution**

```ts
// src/features/wishlist/wishlistSlice.ts
import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import { loggedOut } from '../auth/authSlice';

export const wishlistSlice = createSlice({
  name: 'wishlist',
  initialState: { ids: [] as string[] },
  reducers: {
    toggled(state, action: PayloadAction<string>) {
      const i = state.ids.indexOf(action.payload);
      if (i >= 0) state.ids.splice(i, 1);
      else state.ids.push(action.payload);
    },
  },
  extraReducers: b => b.addCase(loggedOut, () => ({ ids: [] })),
  selectors: {
    selectIsWished: (state, id: string) => state.ids.includes(id),
  },
});

export const { toggled: wishlistToggled } = wishlistSlice.actions;
export const { selectIsWished } = wishlistSlice.selectors;

// src/app/store.ts
export const rootReducer = combineSlices(api, authSlice, cartSlice, checkoutSlice,
  wishlistSlice);

// in ProductCard
const wished = useAppSelector(state => selectIsWished(state, product.id));
<button aria-pressed={wished} onClick={() => dispatch(wishlistToggled(product.id))}>
  {wished ? 'Saved' : 'Save'}
</button>
```

Why it works: the feature is self-contained; it reacts to the shared `loggedOut` event; the
selector returns a boolean, so each card re-renders only when its own wished status changes.
:::

:::exercise Integration-test the checkout flow
Using `renderWithProviders` and MSW, test: preloaded cart with one line and a logged-in user;
clicking "Place order" posts to `/orders`, clears the cart and shows no error.

**Solution**

```tsx
it('places an order and clears the cart', async () => {
  server.use(
    http.post('*/api/orders', () =>
      HttpResponse.json({ id: 'o1', total: 1062, lines: [] }, { status: 201 })),
  );
  const { store, user } = renderWithProviders(<CartPage />, {
    preloadedState: {
      auth: { user: { id: 'u1', name: 'Asha', email: 'a@x.io' }, token: 't' },
      cart: {
        lines: { p1: { id: 'p1', title: 'Mug', price: 900, qty: 1 } },
        ids: ['p1'],
      },
    },
  });

  await user.click(screen.getByRole('button', { name: /place order/i }));

  await waitFor(() => expect(store.getState().checkout.status).toBe('succeeded'));
  expect(store.getState().cart.ids).toEqual([]);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
```

Why it works: the test runs the real thunk, slices and reducers; only the network is faked.
It checks behaviour (state and screen), not which functions were called. `renderWithProviders`
here must include a router because `CheckoutButton` uses `useNavigate`.
:::

:::exercise Lazy-load the admin feature
Make an `adminSlice` that is injected only when the `/admin` route loads, using
`combineSlices(...).withLazyLoadedSlices()` and `React.lazy`.

**Solution**

```ts
// src/app/store.ts
export interface LazyLoadedSlices {}
export const rootReducer = combineSlices(api, authSlice, cartSlice, checkoutSlice)
  .withLazyLoadedSlices<LazyLoadedSlices>();

// src/features/admin/adminSlice.ts
import { createSlice, type PayloadAction, type WithSlice } from '@reduxjs/toolkit';
import { rootReducer } from '../../app/store'; // runtime import is safe: loaded lazily

const adminSlice = createSlice({
  name: 'admin',
  initialState: { filter: 'all' as 'all' | 'low-stock' },
  reducers: { filterChanged: (s, a: PayloadAction<'all' | 'low-stock'>) => {
    s.filter = a.payload;
  } },
  selectors: { selectAdminFilter: s => s.filter },
});

declare module '../../app/store' {
  export interface LazyLoadedSlices extends WithSlice<typeof adminSlice> {}
}

export const injectedAdmin = adminSlice.injectInto(rootReducer);
export const { selectAdminFilter } = injectedAdmin.selectors;
export const { filterChanged } = adminSlice.actions;

// src/App.tsx
const AdminPage = lazy(() => import('./features/admin/AdminPage'));
// <Route path="/admin"
//   element={<Suspense fallback={<Spinner />}><AdminPage /></Suspense>} />
```

Why it works: the admin code (and its reducer) is only downloaded when the route renders.
Importing the module injects the slice; its selectors return the initial state until the
first admin action, so nothing crashes. This is the one place a feature imports a runtime
value from `app/store`: the module loads lazily, long after the store exists, so there is no
import cycle at startup.
:::

:::remember
- Organize by feature; a slice file is a "duck": types, creators and reducer together.
- `app/` holds wiring: store factory, typed hooks, `withTypes` helpers, listener instance.
- One `createApi` per backend; features add endpoints with `injectEndpoints`.
- Client state (cart, auth) in slices; server data in RTK Query; filters in the URL.
- Slices react to events from elsewhere: `loggedOut`, `placeOrder.fulfilled`,
  `endpoint.matchFulfilled`.
- Totals and counts are memoized selectors, never stored. Money is stored in cents.
- Thunks orchestrate multi-step commands; listeners handle analytics and persistence.
- Keep imports from `app/store` type-only to avoid runtime cycles.
:::
