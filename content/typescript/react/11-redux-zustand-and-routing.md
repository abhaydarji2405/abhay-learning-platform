# Redux Toolkit, Zustand and Routing

:::goals
- Set up Redux Toolkit so that hooks, slices and thunks are fully typed
- Infer `RootState` and `AppDispatch` rather than writing them
- Type Zustand stores, selectors and middleware
- Use typed route parameters, loaders and links
- Decide which kind of state belongs where
:::

## Which state goes where?

:::eli10 Where do you keep your things?
Your phone is in your pocket, the toothbrush in the bathroom, the family calendar on the kitchen wall. If you put everything on the kitchen wall, nobody finds anything.
:::

| State | Example | Place |
|---|---|---|
| Local | Is this menu open? | `useState` |
| Shared by a few | Theme, current user | Context |
| From the server | Products, orders | TanStack Query, RTK Query, framework |
| In the address bar | Page, filters, tab | Router, search parameters |
| Complex and global | Editor, shopping cart | Redux Toolkit or Zustand |

## Redux Toolkit

:::eli10 A bank with a logbook
Nobody walks into the vault. You fill in a form, the clerk updates the balance, and every change is in the logbook.
:::

```tsx
import { configureStore, createSlice, type PayloadAction } from "@reduxjs/toolkit";
import { Provider, useDispatch, useSelector } from "react-redux";

type CartItem = { id: string; name: string; qty: number; price: number };
type CartState = { items: CartItem[]; coupon: string | null };

const initialState: CartState = { items: [], coupon: null };

const cartSlice = createSlice({
  name: "cart",
  initialState,
  reducers: {
    added(state, action: PayloadAction<Omit<CartItem, "qty">>) {
      const existing = state.items.find((i) => i.id === action.payload.id);
      if (existing) existing.qty++; // allowed: Immer turns this into a safe copy
      else state.items.push({ ...action.payload, qty: 1 });
    },
    couponApplied(state, action: PayloadAction<string>) {
      state.coupon = action.payload;
    },
    cleared: () => initialState,
  },
});
export const { added, couponApplied, cleared } = cartSlice.actions;

const store = configureStore({ reducer: { cart: cartSlice.reducer } });

type RootState = ReturnType<typeof store.getState>;
//   ^? type RootState = {
//          cart: CartState;
//      }
type AppDispatch = typeof store.dispatch;

const useAppDispatch = useDispatch.withTypes<AppDispatch>();
const useAppSelector = useSelector.withTypes<RootState>();

function Cart() {
  const dispatch = useAppDispatch();
  const total = useAppSelector((s) => s.cart.items.reduce((sum, i) => sum + i.qty * i.price, 0));
  //    ^? const total: number
  return (
    <>
      <p>Total: {total}</p>
      <button onClick={() => dispatch(added({ id: "t1", name: "Tea", price: 4 }))}>Add tea</button>
      <button onClick={() => dispatch(cleared())}>Clear</button>
    </>
  );
}
export default function App() {
  return <Provider store={store}><Cart /></Provider>;
}
```

Four rules make Redux pleasant with TypeScript:

1. **Annotate `initialState`** with your state type. Without it, `coupon: null` would be `null` forever.
2. **`PayloadAction<T>`** is the only annotation a reducer needs.
3. **Infer `RootState` and `AppDispatch`** from the store. Never write them by hand.
4. **Create the typed hooks once** with `.withTypes` and use only these.

### Thunks and async state

```ts
import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";

type User = { id: number; name: string };
type UsersState = {
  status: "idle" | "loading" | "failed";
  list: User[];
  error: string | null;
};

export const loadUsers = createAsyncThunk<
  User[],
  { limit: number },
  { rejectValue: string }
>("users/load", async ({ limit }, { rejectWithValue }) => {
  const res = await fetch(`/api/users?limit=${limit}`);
  if (!res.ok) return rejectWithValue(`HTTP ${res.status}`);
  const raw: unknown = await res.json();
  return raw as User[]; // validate in real code, as in the previous chapters
});

const initialState: UsersState = { status: "idle", list: [], error: null };
export const usersSlice = createSlice({
  name: "users",
  initialState,
  reducers: {},
  extraReducers: (builder) =>
    builder
      .addCase(loadUsers.pending, (s) => {
        s.status = "loading";
      })
      .addCase(loadUsers.fulfilled, (s, a) => {
        s.status = "idle";
        s.list = a.payload;
      })
      .addCase(loadUsers.rejected, (s, a) => {
        s.status = "failed";
        s.error = a.payload ?? "Unknown";
      }),
});
```

The three type arguments are the result, the argument and extra options. Always use the **builder** form of `extraReducers`, as it infers `a.payload` for each case. For most server data, RTK Query or TanStack Query saves you all of this.

## Zustand

:::eli10 A shared notebook
No bank and no clerk. One notebook lies on the table, everyone may read it, and the notebook lists the few changes that are allowed.
:::

```tsx
import { create } from "zustand";

type BearStore = {
  bears: number;
  name: string;
  add: (n: number) => void;
  rename: (name: string) => void;
};

const useBears = create<BearStore>()((set) => ({
  bears: 0,
  name: "Forest",
  add: (n) => set((s) => ({ bears: s.bears + n })),
  rename: (name) => set({ name }),
}));

export default function App() {
  const bears = useBears((s) => s.bears); // only rendered again when bears changes
  const add = useBears((s) => s.add);
  return <button onClick={() => add(1)}>{bears} bears</button>;
}
```

Note the **double brackets** `create<BearStore>()(…)`. TypeScript cannot infer some type arguments while you write others yourself. The empty call separates the two, and middleware such as `persist` keeps its types:

```tsx
import { create } from "zustand";
import { persist } from "zustand/middleware";

type Settings = { fontSize: number; setFontSize: (n: number) => void };

const useSettings = create<Settings>()(
  persist(
    (set) => ({ fontSize: 16, setFontSize: (fontSize) => set({ fontSize }) }),
    {
      name: "settings",
      version: 2,
      partialize: (s) => ({ fontSize: s.fontSize }), // store data, not functions
      migrate: (old) => {
        const size = (old as { fontSize?: unknown } | null)?.fontSize;
        return { fontSize: typeof size === "number" ? size : 16 };
      },
    },
  ),
);

export default function App() {
  const { fontSize, setFontSize } = useSettings();
  return <button style={{ fontSize }} onClick={() => setFontSize(fontSize + 2)}>Bigger</button>;
}
```

To derive the type from the store and not the other way round, use `combine`, or `ReturnType<typeof useBears.getState>` for the full state.

## Routing

### React Router

A parameter from the URL is always `string | undefined`, because the compiler does not know which route a component is used in:

```tsx
import { createMemoryRouter, Link, RouterProvider, useParams } from "react-router";

function CoursePage() {
  const { slug } = useParams<"slug">();
  //      ^? const slug: string | undefined
  if (!slug) return <p>No course chosen</p>;
  return <h2>{slug.toUpperCase()}</h2>;
}

const router = createMemoryRouter([
  { path: "/", element: <Link to="/courses/typescript">Open the course</Link> },
  { path: "/courses/:slug", element: <CoursePage /> },
]);

export default function App() {
  return <RouterProvider router={router} />;
}
```

`useParams<{ slug: string }>()` looks better but hides nothing: the values are still possibly `undefined`. In **framework mode**, React Router generates types per route: `import type { Route } from "./+types/course"`, and then `Route.LoaderArgs` and `Route.ComponentProps` are exact. TanStack Router goes further and infers paths,
parameters and search parameters from the route tree.

### Build your own typed paths

You can protect any router with a little template literal magic:

```ts
type ParamNames<P extends string> =
  P extends `${string}:${infer Name}/${infer Rest}` ? Name | ParamNames<Rest>
  : P extends `${string}:${infer Name}` ? Name : never;

const ROUTES = {
  home: "/",
  course: "/courses/:slug",
  chapter: "/courses/:slug/chapters/:n",
} as const;
type Routes = typeof ROUTES;
type PathArgs<P extends string> =
  [ParamNames<P>] extends [never] ? [] : [params: Record<ParamNames<P>, string | number>];

function path<N extends keyof Routes>(name: N, ...[params]: PathArgs<Routes[N]>): string {
  const values = (params ?? {}) as Record<string, string | number>;
  return ROUTES[name].replace(/:(\w+)/g, (_, key: string) => encodeURIComponent(values[key]));
}

console.log(path("home"), path("chapter", { slug: "typescript", n: 11 }));
// Error: Object literal may only specify known properties, but 'slg' does not exist in
//        type 'Record<"slug", string | number>'. Did you mean to write 'slug'?
path("course", { slg: "typescript" });
```

```text
/ /courses/typescript/chapters/11
```

Use `<Link to={path("course", { slug })}>` everywhere. When a route changes, you edit one line, and the compiler finds every link with a missing parameter.

## Practice

:::question Q1. How do you get the type `RootState`?
**Answer:** `type RootState = ReturnType<typeof store.getState>`. It updates itself when you add a slice.
:::

:::question Q2. Why use `useAppDispatch` rather than `useDispatch`?
**Answer:** The plain `useDispatch` knows only simple actions. The typed version knows your store's thunks as well, so `dispatch(loadUsers(…))` compiles and returns a promise.
:::

:::question Q3. How may a reducer in `createSlice` write `state.items.push(…)`?
**Answer:** Redux Toolkit uses Immer. `state` is a draft, and Immer creates a new immutable state from your changes.
:::

:::question Q4. Why does Zustand need `create<State>()(…)` with two calls?
**Answer:** TypeScript infers either all type arguments or none. The first call takes your state type, while the second infers the types of the middleware.
:::

:::question Q5. What is the type of a route parameter, and why?
**Answer:** `string | undefined`. URLs are text, and the component could be rendered on a route without this parameter. Check it, and convert numbers yourself.
:::

:::question Q6. Should the list of products from your API go into a Redux slice?
**Answer:** Usually not. It is server state, which needs caching, refetching and invalidation. A query library does that. Keep client state in Redux.
:::

:::exercise A typed selector factory
Write a memoised selector which returns the visible items of the cart for a search text.

**Solution**

```ts
import { createSelector } from "@reduxjs/toolkit";

type RootState = {
  cart: { items: { name: string; qty: number }[] };
  search: { text: string };
};

export const selectVisible = createSelector(
  [(s: RootState) => s.cart.items, (s: RootState) => s.search.text],
  (items, text) => items.filter((i) => i.name.toLowerCase().includes(text.toLowerCase())),
);

const state: RootState = {
  cart: {
    items: [
      { name: "Tea", qty: 1 },
      { name: "Milk", qty: 2 },
    ],
  },
  search: { text: "te" },
};
console.log(selectVisible(state), selectVisible(state) === selectVisible(state));
```

The input selectors need a type for `s`, and everything after that is inferred. Because the result is cached, components do not render again without a reason.
:::

:::exercise A Zustand store with a union
Model an upload: idle, uploading with a percentage, failed with a message. The store must not allow contradictions.

**Solution**

```tsx
import { create } from "zustand";

type Upload =
  | { status: "idle" }
  | { status: "uploading"; percent: number }
  | { status: "failed"; message: string };

type UploadStore = {
  upload: Upload;
  start: () => void;
  progress: (percent: number) => void;
  fail: (m: string) => void;
};

const useUpload = create<UploadStore>()((set) => ({
  upload: { status: "idle" },
  start: () => set({ upload: { status: "uploading", percent: 0 } }),
  progress: (percent) =>
    set((s) =>
      s.upload.status === "uploading" ? { upload: { status: "uploading", percent } } : s,
    ),
  fail: (message) => set({ upload: { status: "failed", message } }),
}));

export default function App() {
  const { upload, start, progress, fail } = useUpload();
  return (
    <>
      <p>
        {upload.status === "idle" && "Ready"}
        {upload.status === "uploading" && `${upload.percent}%`}
        {upload.status === "failed" && upload.message}
      </p>
      <button onClick={start}>Start</button>{" "}
      <button onClick={() => progress(50)}>Half</button>{" "}
      <button onClick={() => fail("Connection lost")}>Fail</button>
    </>
  );
}
```

`set` merges the top level, so the union has to live under its **own key**. If its fields were at the top level, old ones such as `percent` would remain.
:::

:::exercise Typed search parameters
Write `useFilters()` that reads and writes `?sort=…&page=…` through React Router with proper types.

**Solution**

```tsx
import { createMemoryRouter, RouterProvider, useSearchParams } from "react-router";

const SORTS = ["name", "price"] as const;
type Filters = { sort: (typeof SORTS)[number]; page: number };

function useFilters() {
  const [params, setParams] = useSearchParams();
  const filters: Filters = {
    sort: SORTS.find((s) => s === params.get("sort")) ?? "name",
    page: Math.max(1, Number(params.get("page")) || 1),
  };
  const update = (patch: Partial<Filters>) => {
    const next = { ...filters, ...patch };
    setParams({ sort: next.sort, page: String(next.page) });
  };
  return [filters, update] as const;
}

function List() {
  const [{ sort, page }, update] = useFilters();
  return (
    <>
      <p>Sorted by {sort}, page {page}</p>
      <button onClick={() => update({ sort: "price", page: 1 })}>By price</button>
      <button onClick={() => update({ page: page + 1 })}>Next page</button>
    </>
  );
}
const router = createMemoryRouter([{ path: "/", element: <List /> }]);
export default function App() {
  return <RouterProvider router={router} />;
}
```

The rest of the app sees numbers and unions. Only this hook knows that a URL is text.
:::

:::remember
- Redux Toolkit: annotate `initialState` and `PayloadAction<T>`, infer the rest, create typed hooks once.
- Use the builder form of `extraReducers`.
- Zustand: `create<State>()(…)` with two calls; keep unions under their own key.
- Route parameters are `string | undefined`. Convert and check them in one hook.
- Server data belongs in a query library.
:::
