# State Management: The Big Picture

:::goals
- Understand what "state" really means in a frontend app, in plain words
- Tell apart the five kinds of state: local UI, shared client, server cache, URL and form
- See why prop drilling hurts and where React Context stops being enough
- Learn when a global store like Redux helps and when it only adds weight
- Use a decision table to pick the right home for every piece of state
- Build the mental model the rest of this volume is built on
:::

## What is state?

:::eli10 State is the app's memory
Imagine a board game. The board, the pieces and whose turn it is make up "where the game is
right now". If you took a photo of the table, you could pack the game away and set it up
again later exactly as it was. That photo is the **state**. In an app, state is everything
the app needs to remember right now: who is logged in, what is in the cart, whether the menu
is open, what you typed into the search box.
:::

State is **data that changes over time and affects what the user sees**. If a value never
changes (a tax rate constant, a list of country names) it is configuration, not state. If a
value can be calculated from other values (the cart total from the cart items) it is
**derived data**, not state.

A user interface is a function of state. React makes that idea literal:

```text
UI = f(state)
```

Every time state changes, React calls your components again and works out what the screen
should look like now. So the big question in every React app is not "how do I change the
DOM?" but "**where does each piece of state live, and who is allowed to change it?**"

```jsx
import { useState } from 'react';

function Counter() {
  const [count, setCount] = useState(0); // state: remembered between renders

  const doubled = count * 2; // derived data: calculated, never stored

  return (
    <button onClick={() => setCount(c => c + 1)}>
      Clicked {count} times (double: {doubled})
    </button>
  );
}
```

:::concept State versus derived data
A good rule: store the **minimum** set of values from which everything else can be computed.
If you store `count` and `doubled` separately, one day you will update one and forget the
other, and the UI will show two values that disagree. Bugs from duplicated state are some of
the most common bugs in real apps. Derive what you can, during render. If the derivation is
expensive, memoize it (`useMemo` in a component, `createSelector` with Redux — see the
Selectors chapter).
:::

## The five kinds of state

:::eli10 Different drawers for different things
At home you do not keep your socks in the fridge. Milk goes in the fridge, socks in a drawer,
important papers in a safe, and the shopping list on the door. Each thing has a place that
suits it. App state is the same: different kinds of data belong in different places.
:::

Most confusion about "should this go in Redux?" disappears once you name the **kind** of
state you are dealing with.

| Kind | Example | Who owns the truth? | Best home |
|------|---------|--------------------|-----------|
| Local UI | Is this dropdown open? | One component | `useState` / `useReducer` |
| Shared client | Logged-in user, theme, cart | The browser app | Context, Redux, Zustand |
| Server cache | Product list, user profile | The backend | RTK Query, TanStack Query |
| URL | Current page, filters, sort | The address bar | Router search params |
| Form | Field values, errors, touched | The form while editing | Form library or local state |

### Local UI state

State that only one component (and maybe its children) cares about. A modal's `isOpen`, the
hovered row in a table, the active tab. Keep it as close as possible to where it is used.

```jsx
function Accordion({ title, children }) {
  const [open, setOpen] = useState(false); // nobody else needs this
  return (
    <section>
      <button onClick={() => setOpen(o => !o)}>{title}</button>
      {open && <div>{children}</div>}
    </section>
  );
}
```

### Shared client state

State that is created in the browser and used by many components far apart in the tree: the
logged-in user, the shopping cart before checkout, feature flags, notification toasts, a
multi-step wizard's progress. This is where Redux traditionally shines.

### Server state (the cache)

Data that really lives on a server. Your app only holds a **copy** of it, and that copy can go
stale at any time because someone else changed it. Server state has special problems:
loading flags, errors, caching, de-duplicating requests, refetching on focus, pagination,
optimistic updates. Tools built for it (RTK Query, TanStack Query) solve those problems for
you. Hand-writing them with `useEffect` + `useState` is a classic source of bugs.

:::warning Server data is not "your" state
A very common mistake is to fetch a list of products and copy it into a global client store,
then try to keep it in sync by hand. You end up rebuilding a cache badly. Treat server data
as a **cache of someone else's data** and use a cache tool for it. Keep Redux slices for
state the browser truly owns.
:::

### URL state

Anything that should survive a page refresh or be shareable by link: the current page,
search query, filters, sort order, selected tab in a settings page. The URL is a free,
global, bookmarkable store.

```jsx
import { useSearchParams } from 'react-router';

function ProductFilters() {
  const [params, setParams] = useSearchParams();
  const sort = params.get('sort') ?? 'price';

  return (
    <select
      value={sort}
      onChange={e => setParams(p => { p.set('sort', e.target.value); return p; })}
    >
      <option value="price">Price</option>
      <option value="rating">Rating</option>
    </select>
  );
}
// URL becomes /products?sort=rating — refresh-safe and shareable
```

:::tip If you would paste it in a chat, put it in the URL
Ask: "If I send this link to a teammate, should they see the same filtered list?" If yes,
the filter belongs in the URL, not in Redux and not in `useState`.
:::

### Form state

The values of inputs while the user is typing, plus validation errors, "touched" flags and
submit status. Form state is short-lived and very chatty (it changes on every keystroke).
Putting each keystroke through a global store is usually wasteful. Use local state, React 19
form actions, or a form library such as React Hook Form. Only the **submitted** result
usually needs to go anywhere global.

## Prop drilling: the first pain

:::eli10 Passing a note through the whole class
You sit in the back row and want to give a note to a friend in the front row. You have to pass
it through five desks. Every kid in between has to hold the note even though it is not for
them. If one kid drops it, the note is lost. That is prop drilling.
:::

Prop drilling happens when you pass data through components that do not use it, only so it
can reach a deeply nested child.

```jsx
function App() {
  const [user, setUser] = useState({ name: 'Asha' });
  return <Layout user={user} />;
}

function Layout({ user }) {        // does not use user
  return <Sidebar user={user} />;
}

function Sidebar({ user }) {       // does not use user
  return <UserBadge user={user} />;
}

function UserBadge({ user }) {     // finally uses it
  return <span>Hi, {user.name}</span>;
}
```

Problems with prop drilling:

1. **Noise.** Middle components get props they do not care about.
2. **Fragile refactors.** Moving `UserBadge` means rewiring every layer.
3. **Re-renders.** When `user` changes, every layer re-renders (unless memoized).

:::tip Try composition before a store
Prop drilling two or three levels is fine and honest. Before reaching for global state, try
**component composition**: pass the finished child as `children` so the middle layers never
see the data.

```jsx
function App() {
  const [user] = useState({ name: 'Asha' });
  return (
    <Layout sidebar={<Sidebar badge={<UserBadge user={user} />} />} />
  );
}
```
:::

## React Context and its limits

:::eli10 Context is a loudspeaker
Instead of passing the note desk by desk, the teacher reads it over the loudspeaker. Every kid
who is listening hears it straight away. The catch: when the teacher speaks, **every**
listening kid looks up, even if the message was for someone else.
:::

Context lets a parent provide a value that any descendant can read with `use(Context)` or
`useContext(Context)` (see Volume 2 for the hooks in depth).

```jsx
import { createContext, use, useState } from 'react';

const UserContext = createContext(null);

function App() {
  const [user, setUser] = useState({ name: 'Asha' });
  return (
    <UserContext value={{ user, setUser }}>
      <Layout />
    </UserContext>
  );
}

function UserBadge() {
  const { user } = use(UserContext); // no drilling
  return <span>Hi, {user.name}</span>;
}
```

:::note React 19 syntax
In React 19 you can render `<UserContext value={...}>` directly. The older
`<UserContext.Provider value={...}>` still works. The `use()` hook can read context and may be
called inside conditions, unlike `useContext`.
:::

### Where Context hurts

Context is a **dependency-injection** tool, not a state-management tool. It moves a value
down the tree. It does not give you:

- **Fine-grained subscriptions.** Every consumer re-renders when the provided value changes,
  even if it only reads one field.
- **A change log.** You cannot see what changed, when, and why.
- **Middleware.** No central place for logging, analytics or side effects.
- **Devtools and time travel.**

```jsx
const AppContext = createContext(null);

function AppProvider({ children }) {
  const [user, setUser] = useState(null);
  const [theme, setTheme] = useState('light');
  // New object every render → every consumer re-renders on ANY change
  const value = { user, setUser, theme, setTheme };
  return <AppContext value={value}>{children}</AppContext>;
}

function ThemeToggle() {
  const { theme, setTheme } = use(AppContext);
  // Re-renders when `user` changes too, even though it never reads user
  return <button onClick={() => setTheme(t => (t === 'light' ? 'dark' : 'light'))}>
    {theme}
  </button>;
}
```

:::concept Why every consumer re-renders
React compares the new context value with the old one using `Object.is`. If the reference is
different, React schedules a re-render for **every** component that reads that context. There
is no way for a consumer to say "only wake me up if `theme` changed". Redux (through
`useSelector`) and Zustand do let you subscribe to a slice of the state, which is why they
scale better for frequently changing shared data.
:::

:::tip Make Context cheaper
1. Split contexts by how often they change (`ThemeContext`, `UserContext`).
2. Memoize the value object with `useMemo` (or let the React Compiler do it).
3. Put state and setters in separate contexts so components that only dispatch do not
   re-render.
4. Context is great for values that rarely change: theme, locale, the current user, a
   service object.
:::

## When a global store helps

:::eli10 The school notice board
A school has one big notice board in the hall. Anyone can read it. To change something you
must hand a written request to the office, and the office updates the board and writes the
change in a logbook. It is a bit slower than shouting, but everyone always sees the same
information and you can always find out who changed what.
:::

A global store like Redux keeps shared client state **outside** the React tree, in one
object. Components subscribe to just the pieces they need. Changes happen only through
described events (actions) that run through pure functions (reducers).

A store earns its keep when:

- **Many components in different places** read and change the same data.
- **State changes are complex**: one event updates several pieces of state.
- **You need to know why state changed**: debugging with an action log, time travel,
  replaying bug reports.
- **Business logic should live outside components** so it can be tested on its own.
- **Large teams** need a consistent, predictable pattern everyone follows.
- **Side effects need a central home**: analytics, websockets, sync across tabs.

## When a global store hurts

- **Small apps** with little shared state: the setup is overhead.
- **Server data** that you copy in and sync by hand (use RTK Query or TanStack Query).
- **Form keystrokes and hover states** sent through the global store: lots of work for no
  benefit.
- **Everything in Redux** "just because": the store becomes a junk drawer and every change
  has to go through more files than it needs.

:::warning The "everything global" trap
When the store holds every boolean for every modal, the store becomes harder to understand
than the components were. A good rule from the Redux team: *put state in Redux if other parts
of the app care about it, if you need to restore it later, or if you want to debug or
replay it. Otherwise keep it in the component.*
:::

## A decision table

Use this table when you are not sure where a piece of state belongs.

| Question about the data | If yes, put it in... |
|-------------------------|----------------------|
| Does it come from the server? | Server-cache tool (RTK Query / TanStack Query) |
| Should a refresh or shared link keep it? | URL search params |
| Is it only used by one component subtree? | `useState` / `useReducer` |
| Is it form input while editing? | Local state or a form library |
| Rarely changes, needed everywhere (theme)? | React Context |
| Shared, changes often, complex updates? | Redux Toolkit (or Zustand) |
| Need action log, time travel, middleware? | Redux Toolkit |

```mermaid
flowchart TD
  A["New piece of state"] --> B["From the server?"]
  B -->|"Yes"| C["RTK Query or TanStack Query"]
  B -->|"No"| D["Should the URL hold it?"]
  D -->|"Yes"| E["URL search params"]
  D -->|"No"| F["Used by one subtree only?"]
  F -->|"Yes"| G["useState or useReducer"]
  F -->|"No"| H["Changes often or complex logic?"]
  H -->|"No"| I["React Context"]
  H -->|"Yes"| J["Redux Toolkit store"]
```

## The same feature, three ways

To feel the trade-offs, here is a tiny "cart count in the header" feature written three ways.

### 1. Lifted state and props

```jsx
function App() {
  const [items, setItems] = useState([]);
  const add = item => setItems(prev => [...prev, item]);
  return (
    <>
      <Header count={items.length} />
      <ProductList onAdd={add} />
    </>
  );
}
```

Simple and explicit. Fine while the tree is shallow.

### 2. Context + useReducer

```jsx
const CartContext = createContext(null);

function cartReducer(state, action) {
  switch (action.type) {
    case 'cart/added':
      return [...state, action.payload];
    case 'cart/cleared':
      return [];
    default:
      return state;
  }
}

function CartProvider({ children }) {
  const [items, dispatch] = useReducer(cartReducer, []);
  return <CartContext value={{ items, dispatch }}>{children}</CartContext>;
}

function Header() {
  const { items } = use(CartContext);
  return <header>Cart ({items.length})</header>;
}
```

Notice the reducer and the `{ type, payload }` objects. That is already the Redux pattern,
built into React. Redux takes this idea and moves it out of React, adds subscriptions by
slice, middleware and devtools.

### 3. Redux Toolkit

```jsx
// cartSlice.js
import { createSlice } from '@reduxjs/toolkit';

const cartSlice = createSlice({
  name: 'cart',
  initialState: { items: [] },
  reducers: {
    added(state, action) {
      state.items.push(action.payload); // safe: Immer makes it immutable
    },
    cleared(state) {
      state.items = [];
    },
  },
});

export const { added, cleared } = cartSlice.actions;
export default cartSlice.reducer;

// Header.jsx
import { useSelector } from 'react-redux';

function Header() {
  const count = useSelector(state => state.cart.items.length);
  return <header>Cart ({count})</header>; // re-renders only when count changes
}
```

:::concept Why the Redux version re-renders less
`useSelector(state => state.cart.items.length)` returns a number. After every action, the
selector runs again and react-redux compares the old number with the new one. If you add a
product to a **wishlist**, the cart length is unchanged, so `Header` does not re-render. With
a single context holding everything, `Header` would have re-rendered.
:::

## A short history (why things look the way they do)

:::note From jQuery to Redux Toolkit
- **jQuery era:** state lived in the DOM itself. To know whether a menu was open, you checked
  a CSS class.
- **MVC frameworks (Backbone, AngularJS 1):** models and views with two-way binding. Easy at
  first, hard to trace at scale.
- **Flux (2014):** Facebook's one-way data flow pattern.
- **Redux (2015):** Flux simplified into a single store and pure reducers.
- **Hooks (2019) and Context improvements:** many small apps stopped needing Redux.
- **Redux Toolkit (2019, 2.0 in 2023):** the official, modern way to write Redux, with far
  less boilerplate. **RTK Query** added server-cache management.
- **Today:** a mix. Server cache tools for API data, URL for shareable state, local state for
  UI, and a store (RTK or Zustand) for genuinely shared client state.
:::

## Practice

:::question Q1. What is the difference between state and derived data? Give an example.
**Answer:** State is the minimum data the app must remember, which changes over time.
Derived data can be calculated from state, so it should not be stored. Example: a cart's
`items` array is state; the cart `total` and `itemCount` are derived and should be computed
from `items` (with a memoized selector if the calculation is expensive). Storing both risks
them disagreeing.
:::

:::question Q2. Name the five kinds of state and a good home for each.
**Answer:** Local UI state → `useState`/`useReducer`. Shared client state → Context for
rarely changing values, Redux Toolkit or Zustand for frequently changing or complex values.
Server state → a cache tool such as RTK Query or TanStack Query. URL state → router search
params. Form state → local state, React 19 form actions or a form library.
:::

:::question Q3. Why is React Context not a full state-management solution?
**Answer:** Context only passes a value down the tree. When the value's reference changes,
every consumer re-renders, even consumers that read an unrelated field. It has no built-in
action log, middleware, devtools or time travel. It is ideal for values that rarely change
(theme, locale, auth user, service instances) and for dependency injection.
:::

:::question Q4. A teammate fetches products in useEffect and stores them in a Redux slice. What would you suggest?
**Answer:** Products are server state: the server owns the truth and the browser holds a
cache. Hand-syncing that cache in a slice means re-implementing loading flags, errors,
caching, de-duplication and invalidation. Suggest RTK Query (if the app already uses Redux)
or TanStack Query. Keep slices for client-owned state such as the cart or UI preferences.
:::

:::question Q5. What does this print when the Wishlist button is clicked?
```jsx
const Ctx = createContext(null);
function Provider({ children }) {
  const [cart, setCart] = useState(0);
  const [wish, setWish] = useState(0);
  return <Ctx value={{ cart, wish, setCart, setWish }}>{children}</Ctx>;
}
function CartBadge() {
  const { cart } = use(Ctx);
  console.log('CartBadge render');
  return <span>{cart}</span>;
}
function WishButton() {
  const { setWish } = use(Ctx);
  return <button onClick={() => setWish(w => w + 1)}>Wish</button>;
}
```
**Answer:** `CartBadge render` is printed again. The provider creates a new value object on
every render, and every consumer of `Ctx` re-renders when that reference changes, even though
`CartBadge` reads only `cart`. Splitting contexts or using a store with selectors avoids it.
:::

:::question Q6. When does a global store hurt more than it helps?
**Answer:** In small apps with little shared state; when used for server data that a cache
tool should manage; when every keystroke or hover state is routed through it; and when the
team puts everything in it so the store becomes a junk drawer. The cost is extra indirection,
more files and harder-to-follow code with no real benefit.
:::

:::question Q7. Which kind of state is "page 3 of search results sorted by price"? Why?
**Answer:** URL state. A user expects refresh, the back button and a shared link to show the
same page and sort. Putting it in search params (`?page=3&sort=price`) gives all of that for
free.
:::

:::exercise Classify the state
For an online food-ordering app, classify each item into local UI, shared client, server,
URL or form state, and name a home: (a) restaurant list, (b) whether the filter drawer is
open, (c) selected cuisine filter, (d) cart, (e) the delivery-address input while typing,
(f) logged-in user, (g) a toast message queue.

**Solution**

```text
(a) restaurant list          → server state     → RTK Query / TanStack Query
(b) filter drawer open       → local UI state   → useState in the page
(c) selected cuisine filter  → URL state        → ?cuisine=thai
(d) cart                     → shared client    → Redux slice (or Zustand)
(e) address while typing     → form state       → form library / local state
(f) logged-in user           → shared client    → Redux slice or Context
(g) toast queue              → shared client    → Redux slice or small store
```

Why: each item goes where its owner and lifetime fit best. Only (d), (f) and (g) need a
shared client store.
:::

:::exercise Fix the over-rendering context
The `AppContext` below holds `user` and `theme`. Refactor it so a component that only reads
the theme does not re-render when the user changes.

```jsx
const AppContext = createContext(null);
function AppProvider({ children }) {
  const [user, setUser] = useState(null);
  const [theme, setTheme] = useState('light');
  return (
    <AppContext value={{ user, setUser, theme, setTheme }}>{children}</AppContext>
  );
}
```

**Solution**

```jsx
const UserContext = createContext(null);
const ThemeContext = createContext(null);

function AppProvider({ children }) {
  const [user, setUser] = useState(null);
  const [theme, setTheme] = useState('light');

  const userValue = useMemo(() => ({ user, setUser }), [user]);
  const themeValue = useMemo(() => ({ theme, setTheme }), [theme]);

  return (
    <UserContext value={userValue}>
      <ThemeContext value={themeValue}>{children}</ThemeContext>
    </UserContext>
  );
}

function ThemeLabel() {
  const { theme } = use(ThemeContext); // unaffected by user changes
  return <span>{theme}</span>;
}
```

Why it works: each context has its own value whose reference only changes when its own data
changes. `useMemo` stops a new object being made on unrelated renders.
:::

:::exercise Derive, do not store
This reducer stores `total` next to `items`, and it gets out of sync. Remove `total` from
state and compute it instead.

```js
function cart(state = { items: [], total: 0 }, action) {
  switch (action.type) {
    case 'cart/added':
      return {
        items: [...state.items, action.payload],
        total: state.total + action.payload.price,
      };
    case 'cart/removed':
      return {
        items: state.items.filter(i => i.id !== action.payload),
        total: state.total, // bug: forgot to subtract
      };
    default:
      return state;
  }
}
```

**Solution**

```js
function cart(state = { items: [] }, action) {
  switch (action.type) {
    case 'cart/added':
      return { items: [...state.items, action.payload] };
    case 'cart/removed':
      return { items: state.items.filter(i => i.id !== action.payload) };
    default:
      return state;
  }
}

export const selectCartTotal = state =>
  state.cart.items.reduce((sum, item) => sum + item.price, 0);
```

Why it works: there is now one source of truth (`items`). The total can never disagree
with it. Later you will memoize such selectors with `createSelector`.
:::

:::remember
- State is data that changes over time and affects the UI. Store the minimum; derive the rest.
- Name the kind of state first: local UI, shared client, server cache, URL or form.
- Server data is a cache of someone else's data. Use RTK Query or TanStack Query for it.
- Shareable, refresh-safe values (filters, page, sort) belong in the URL.
- Prop drilling a few levels is fine. Try composition before reaching for a store.
- Context is dependency injection. Every consumer re-renders when the value changes.
- A global store helps when shared state changes often, has complex update logic, or needs
  logging, middleware and time travel.
- A global store hurts when it becomes a junk drawer for every boolean and every keystroke.
:::
