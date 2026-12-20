# Selectors and Performance

:::goals
- Understand what a selector is and why every state read should go through one
- Colocate selectors with their slice and compose small selectors into bigger ones
- Explain memoization and how `createSelector` (Reselect 5) decides to recompute
- Tell input selectors from the result function and write both correctly
- Write parametric selectors and understand cache size, `weakMapMemoize` and `lruMemoize`
- Measure and avoid unnecessary re-renders; spot selector anti-patterns
:::

## What is a selector?

:::eli10 A selector is a question you ask the store
The store is a huge library. A selector is a question like "how many books are overdue?" You
write the question once, and anyone can ask it. The library does not need to change how it
stores books for your question to keep working, and if the library rearranges its shelves,
only the question needs updating, not everyone who asks it.
:::

A selector is any function that takes the Redux state (and maybe extra arguments) and
returns some derived piece of data.

```ts
// Simple field selectors
export const selectTodos = (state: RootState) => state.todos.items;
export const selectFilter = (state: RootState) => state.todos.filter;

// Derived data
export const selectActiveCount = (state: RootState) =>
  state.todos.items.filter(t => !t.done).length;

// With an argument
export const selectTodoById = (state: RootState, id: string) =>
  state.todos.items.find(t => t.id === id);
```

Why always use selectors instead of `state.x.y` inline everywhere?

1. **Encapsulation.** Components do not depend on the state's shape. Rename or normalize a
   slice, and only the selectors change.
2. **Reuse.** The same derivation is written once and used in components, thunks, listeners
   and tests.
3. **Performance.** Selectors can be memoized so expensive work runs only when inputs change.
4. **Testability.** A selector is a pure function: `expect(selectX(state)).toBe(...)`.

## Colocating selectors

Put selectors in the slice file (or a `selectors.ts` next to it). In RTK 2 you can define them
inside `createSlice`:

```ts
const todosSlice = createSlice({
  name: 'todos',
  initialState,
  reducers: { /* ... */ },
  selectors: {
    selectTodos: state => state.items,
    selectFilter: state => state.filter,
  },
});

export const { selectTodos, selectFilter } = todosSlice.selectors;
```

### Composing selectors

Selectors are just functions, so build big ones from small ones.

```ts
export const selectCurrentUserId = (s: RootState) => s.auth.userId;
export const selectUsersById = (s: RootState) => s.users.entities;

export const selectCurrentUser = (s: RootState) => {
  const id = selectCurrentUserId(s);
  return id ? selectUsersById(s)[id] : undefined;
};
```

## The problem memoization solves

```ts
const selectVisibleTodos = (state: RootState) => {
  const { items, filter } = state.todos;
  if (filter === 'all') return items;
  return items.filter(t => (filter === 'done' ? t.done : !t.done));
};
```

Two problems when used in `useSelector`:

1. **Wasted work:** `filter` runs after **every** action in the whole app, even ones that
   have nothing to do with todos.
2. **Wasted renders:** `filter` returns a **new array** each time, so `===` fails and the
   component re-renders after every action.

## Memoization explained

:::eli10 The homework helper who remembers
You ask your clever friend "what is 1,234 × 5,678?" They work it out on paper, write down the
answer, and also note down the question. If you ask the **exact same question** again, they
just read the answer from their note. If you change one number, they work it out again.
That is memoization: remember the last answer for the same inputs.
:::

**Memoization** means caching a function's result and returning the cached result when the
function is called again with the same inputs. For selectors, "same inputs" is checked with
`===`, which is cheap thanks to immutability.

## createSelector

`createSelector` comes from Reselect and is re-exported by Redux Toolkit.

```ts
import { createSelector } from '@reduxjs/toolkit';

export const selectVisibleTodos = createSelector(
  // 1. input selectors: pull out the raw pieces (must be cheap and simple)
  [selectTodos, selectFilter],
  // 2. result function: receives the input results, does the real work
  (items, filter) => {
    console.log('recomputing visible todos');
    if (filter === 'all') return items;
    return items.filter(t => (filter === 'done' ? t.done : !t.done));
  },
);
```

How a call works:

```mermaid
flowchart TD
  A["selectVisibleTodos called with state"] --> B["Run every input selector"]
  B --> C["Compare input results with last time using ==="]
  C -->|"all the same"| D["Return cached result - same reference"]
  C -->|"any different"| E["Run result function"]
  E --> F["Cache inputs and result"]
  F --> G["Return new result"]
```

```ts
const s1 = store.getState();
selectVisibleTodos(s1); // → 'recomputing visible todos'
selectVisibleTodos(s1); // (cached, no log)

store.dispatch(themeChanged('dark')); // unrelated action
const s2 = store.getState();
selectVisibleTodos(s2); // (cached: items and filter references unchanged)
console.log(selectVisibleTodos(s1) === selectVisibleTodos(s2)); // → true

store.dispatch(todoToggled('t1'));
selectVisibleTodos(store.getState()); // → 'recomputing visible todos'
```

Because the result reference stays the same when nothing relevant changed, `useSelector`
sees `===` equality and skips the re-render.

### Input selectors versus the result function

| | Input selectors | Result function |
|---|---|---|
| Job | Extract raw values from state/args | Compute the derived value |
| Runs | Every call | Only when an input changed |
| Must be | Cheap, and return **existing references** | Pure; may be expensive |
| Must not | Create new objects/arrays (`map`, `filter`, `{...}`) | Mutate its inputs |

:::warning The most common createSelector bug
```ts
// BAD: input selector returns a new array every call → result always recomputes
const selectDoneTitles = createSelector(
  [state => state.todos.items.filter(t => t.done)], // new array each time!
  done => done.map(t => t.title),
);

// GOOD: input selectors only extract; transformation happens in the result function
const selectDoneTitles = createSelector(
  [state => state.todos.items],
  items => items.filter(t => t.done).map(t => t.title),
);
```
In development, Reselect 5's **inputStabilityCheck** runs your input selectors twice on the
first call and warns if they return different references for the same arguments.
:::

:::warning The identity result function
```ts
// Pointless: the result function just returns its input
const selectItems = createSelector([state => state.todos.items], items => items);
```
This adds overhead and no benefit. Reselect 5 warns in development (identityFunctionCheck).
Use a plain function: `const selectItems = state => state.todos.items`.
:::

### Chaining memoized selectors

Memoized selectors can be inputs to other memoized selectors.

```ts
const selectVisibleTodos = createSelector([selectTodos, selectFilter], filterTodos);

const selectVisibleCount = createSelector(
  [selectVisibleTodos],
  visible => visible.length,
);

const selectTodoStats = createSelector(
  [selectTodos],
  items => ({
    total: items.length,
    done: items.filter(t => t.done).length,
    percent: items.length
      ? Math.round((items.filter(t => t.done).length / items.length) * 100)
      : 0,
  }),
);
```

## Parametric selectors (selectors with arguments)

Components often need "the item with this id". Pass the argument through `useSelector`:

```ts
const selectItemId = (_state: RootState, itemId: string) => itemId;

export const selectCommentsForPost = createSelector(
  [(state: RootState) => state.comments.items, selectItemId],
  (comments, postId) => comments.filter(c => c.postId === postId),
);
```

```tsx
function CommentList({ postId }: { postId: string }) {
  const comments = useAppSelector(state => selectCommentsForPost(state, postId));
  return <ul>{comments.map(c => <li key={c.id}>{c.text}</li>)}</ul>;
}
```

All arguments after `state` are passed to **every** input selector, which is why the second
input selector has the signature `(state, postId) => postId`.

### Cache size: the classic problem

:::eli10 A friend who can only remember one question
Imagine your homework friend can only remember the **last** question. You and your sister
take turns asking about different sums. Every question is new compared with the last one, so
your friend has to work everything out again, every time. That is a cache size of 1.
:::

Before Reselect 5, the default memoizer (`defaultMemoize`, now called `lruMemoize`) had a
**cache size of 1**. If two components on screen called the same selector with **different**
`postId`s, they would keep evicting each other's cached result and recompute every time,
returning new arrays and re-rendering.

The old fix was a **selector factory**: a separate selector instance per component.

```tsx
// Pre-Reselect-5 pattern, still useful with lruMemoize
const makeSelectCommentsForPost = () =>
  createSelector(
    [(state: RootState) => state.comments.items, selectItemId],
    (comments, postId) => comments.filter(c => c.postId === postId),
  );

function CommentList({ postId }: { postId: string }) {
  const selectComments = useMemo(makeSelectCommentsForPost, []); // one per component
  const comments = useAppSelector(state => selectComments(state, postId));
  // ...
}
```

### weakMapMemoize: the Reselect 5 default

Reselect 5 (used by RTK 2) switched the default to **`weakMapMemoize`**. It keeps a **tree of
caches keyed by each argument**: `WeakMap`s for object arguments, `Map`s for primitives. So
`selectCommentsForPost(state, 'p1')` and `selectCommentsForPost(state, 'p2')` each keep their
own cached result. **One shared selector now works for many components with different
arguments.**

```ts
const s = store.getState();
const a1 = selectCommentsForPost(s, 'p1');
const b1 = selectCommentsForPost(s, 'p2');
const a2 = selectCommentsForPost(s, 'p1');
console.log(a1 === a2); // → true  (Reselect 5: p1's result is still cached)
```

:::concept Why WeakMaps, and the memory trade-off
Keys that are objects (like the `state` or a slice) are held in a `WeakMap`, so when an old
state object is no longer referenced anywhere, its cache entries can be garbage collected.
That means "unbounded" caching does not leak old states. But **primitive** arguments (strings,
numbers) are stored in regular `Map`s, so a selector called with millions of distinct ids
keeps growing. For those cases, use `lruMemoize` with a `maxSize`, or call
`selector.clearCache()`.
:::

### Choosing a memoizer

```ts
import { createSelector, lruMemoize, weakMapMemoize } from '@reduxjs/toolkit';

// Bounded cache: keep the 20 most recent argument combinations
const selectSearchResults = createSelector(
  [selectAllProducts, (_s: RootState, query: string) => query],
  (products, query) => products.filter(p => p.name.includes(query)),
  {
    memoize: lruMemoize,
    memoizeOptions: { maxSize: 20 },
    argsMemoize: lruMemoize,
    argsMemoizeOptions: { maxSize: 20 },
  },
);

// Keep the old result if a recompute produces a deep-equal array
const selectTags = createSelector(
  [selectPosts],
  posts => [...new Set(posts.flatMap(p => p.tags))].sort(),
  { memoizeOptions: { resultEqualityCheck: shallowArrayEqual } },
);

function shallowArrayEqual(a: unknown[], b: unknown[]) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}
```

| Memoizer | Cache | Good for |
|----------|-------|----------|
| `weakMapMemoize` (default) | Per argument tree, GC-friendly for objects | Most selectors, shared parametric selectors |
| `lruMemoize` | Fixed `maxSize` (default 1), custom equality | Many distinct primitive args, custom equality |
| `unstable_autotrackMemoize` | Tracks accessed fields | Experimental; rare |

:::note argsMemoize versus memoize
Reselect 5 memoizes at **two** levels. `argsMemoize` checks whether the selector's
**arguments** are the same as before (if so, it skips even running input selectors).
`memoize` checks whether the **input selector results** are the same (if so, it skips the
result function). Both default to `weakMapMemoize`.
:::

## Debugging selectors

Every `createSelector` result has helpers:

```ts
selectVisibleTodos.recomputations();     // how many times the result fn ran
selectVisibleTodos.resetRecomputations();
selectVisibleTodos.dependencyRecomputations(); // how many times inputs were re-checked
selectVisibleTodos.lastResult();
selectVisibleTodos.resultFunc;           // the raw result function (great for tests)
selectVisibleTodos.clearCache();
```

```ts
// Test the result function directly, no state needed
expect(selectVisibleTodos.resultFunc(todos, 'done')).toEqual([doneTodo]);
```

### Typed createSelector

```ts
// app/createAppSelector.ts
import { createSelector } from '@reduxjs/toolkit';
import type { RootState } from './store';

export const createAppSelector = createSelector.withTypes<RootState>();

export const selectUnread = createAppSelector(
  [state => state.messages.items], // state is already typed
  items => items.filter(m => !m.read),
);
```

### createStructuredSelector

```ts
import { createStructuredSelector } from 'reselect';

const selectHeaderData = createStructuredSelector({
  user: selectCurrentUser,
  cartCount: selectCartCount,
  unread: selectUnreadCount,
});
// returns { user, cartCount, unread } and keeps the same object if all three are the same
```

## Avoiding re-renders: a practical checklist

```mermaid
flowchart TD
  A["Component re-renders too often"] --> B["Profile with React DevTools"]
  B --> C["Is a selector returning new objects?"]
  C -->|"yes"| D["Memoize with createSelector or split selectors"]
  C -->|"no"| E["Is the parent re-rendering it?"]
  E -->|"yes"| F["React.memo or React Compiler"]
  E -->|"no"| G["Is it selecting too much state?"]
  G -->|"yes"| H["Select less - ids in lists, entity in items"]
```

1. **Select the smallest value you need.** A number or string beats an object.
2. **Never return new objects/arrays** from a non-memoized selector.
3. **Lists:** parent selects ids, each row selects its own entity by id, rows are
   `React.memo`.
4. **Normalize state** so updating one entity does not replace big arrays.
5. **Memoize expensive derivations** with `createSelector`.
6. **Do not create memoized selectors inside the render body** without `useMemo`; a new
   selector each render has an empty cache.
7. **Measure** with the React DevTools Profiler ("Highlight updates" and "Why did this
   render?") before and after a change.

```tsx
// Ids in the list, entity in the row
const selectTodoIds = createAppSelector(
  [state => state.todos.items],
  items => items.map(t => t.id), // new array only when items change
);

function TodoList() {
  const ids = useAppSelector(selectTodoIds);
  return <ul>{ids.map(id => <TodoRow key={id} id={id} />)}</ul>;
}

const TodoRow = memo(function TodoRow({ id }: { id: string }) {
  const todo = useAppSelector(state => selectTodoById(state, id));
  return <li>{todo?.text}</li>;
});
```

:::tip Use shallowEqual for "id list" selectors
`selectTodoIds` above returns a new array whenever **any** todo changes (even if only text
changed and the ids are the same). Use `useAppSelector(selectTodoIds, shallowEqual)` so the
list re-renders only when the ids themselves change. With normalized state from
`createEntityAdapter`, `state.todos.ids` is already a stable array.
:::

## Selector anti-patterns

| Anti-pattern | Why it hurts | Fix |
|--------------|--------------|-----|
| `useSelector(s => s)` | Re-renders on every change | Select specific fields |
| Returning `{...}` or `.map()` from a plain selector | New reference every time | `createSelector` or split |
| Transforming inside input selectors | Breaks memoization | Transform in result function |
| `createSelector` for a plain field read | Overhead, no benefit | Plain function |
| `createSelector` inside a component body | Cache thrown away each render | Module level or `useMemo` |
| Storing derived data in state | Can go stale | Derive with selectors |
| Selectors with side effects or `Date.now()` | Impure, unpredictable | Pass time as an argument |

## Selectors outside components

Selectors are not only for `useSelector`. Use the **same** selectors everywhere you read
state, so there is a single definition of "the cart total" or "the current user".

```ts
// In a thunk
export const checkout = (): AppThunk => (dispatch, getState) => {
  const total = selectTotal(getState());
  if (total === 0) return;
  // ...
};

// In a listener
startAppListening({
  actionCreator: itemAdded,
  effect: (_action, api) => {
    if (selectCartCount(api.getState()) === 1) api.dispatch(firstItemCelebrated());
  },
});

// In a test
expect(selectTotal(stateAfter)).toBe(2500);
```

## useMemo or createSelector?

| Derived from... | Use |
|-----------------|-----|
| Store state only (shared by many components) | `createSelector` at module level |
| Store state plus a prop (like an id) | `createSelector` with an argument |
| Props or local state only | `useMemo` (or let the React Compiler memoize) |
| A value used in one component, cheap to compute | No memoization at all |

```tsx
function OrderSummary({ discountCode }: { discountCode: string }) {
  const lines = useAppSelector(selectCartItems);    // memoized store derivation
  const discount = useMemo(                         // depends on a prop
    () => computeDiscount(lines, discountCode),
    [lines, discountCode],
  );
  // ...
}
```

## Lookups: arrays versus maps

Selecting an item with `array.find(x => x.id === id)` is O(n). With hundreds of rows each
running their own `find` after every action, that becomes O(n²) work per action. Normalized
state (`entities[id]`) makes each lookup O(1).

```ts
// O(n) per row → slow for big lists
const selectTodo = (s: RootState, id: string) => s.todos.items.find(t => t.id === id);

// O(1) per row → normalized with an entity adapter
const selectTodo2 = (s: RootState, id: string) => s.todos.entities[id];
```

:::concept The real cost model
After every action, react-redux runs **every subscribed selector**. Total cost per action ≈
(number of mounted `useSelector` calls) × (cost of each selector). Memoization reduces the
cost of each call; normalization reduces the cost of lookups; selecting less reduces the
number of re-renders. Profile, then attack the biggest factor.
:::

## Practice

:::question Q1. What two problems does createSelector solve?
**Answer:** It avoids **re-running expensive derivations** when the inputs have not changed,
and it **returns the same reference** for the same inputs, so `useSelector` (which compares
with `===`) does not trigger needless re-renders.
:::

:::question Q2. Explain input selectors versus the result function.
**Answer:** Input selectors run on every call and should only extract existing values from
state or arguments. Their results are compared with `===` to the previous call. The result
function runs only if an input changed and performs the actual derivation (filter, map,
compute). Transforming data in an input selector breaks memoization.
:::

:::question Q3. What does this print?
```ts
const sel = createSelector([(s: any) => s.a], a => a.map((x: number) => x * 2));
const state = { a: [1, 2], b: 1 };
const r1 = sel(state);
const r2 = sel({ ...state, b: 2 });
console.log(r1 === r2, sel.recomputations());
```
**Answer:** `true 1`. The second state is a new object, but its `a` is the same array
reference, so the input result is equal and the cached result is returned. The result
function ran once.
:::

:::question Q4. Why was a "selector factory" needed before Reselect 5, and is it still needed?
**Answer:** The old default memoizer had a cache size of 1, so one selector instance shared
by components with different arguments kept evicting its cache. A factory gave each component
its own instance. Reselect 5's default `weakMapMemoize` caches per argument, so a single
shared selector usually works. Factories are still useful with `lruMemoize`.
:::

:::question Q5. What is the memory trade-off of weakMapMemoize?
**Answer:** Object arguments are cached in WeakMaps, so entries for old states can be garbage
collected. Primitive arguments are cached in regular Maps, so selectors called with many
distinct primitive values grow without limit. Use `lruMemoize` with `maxSize` or
`clearCache()` in those cases.
:::

:::question Q6. Why is creating a memoized selector inside a component body a problem?
**Answer:** Each render creates a new selector with an empty cache, so it always recomputes
and returns new references, causing re-renders. Define selectors at module level, or create
one per component instance with `useMemo`.
:::

:::question Q7. A list of 1,000 rows re-renders fully when one row's text changes. How do you fix it?
**Answer:** Have the list select only the ids (stable array, e.g. `state.todos.ids` from an
entity adapter, or a memoized ids selector with `shallowEqual`), render `memo` rows by id, and
let each row select its own entity with `selectById`. Now only the changed row re-renders.
:::

:::exercise Memoized cart totals
Given `state.cart.items: { id, price, qty }[]` and `state.cart.couponPercent`, write
memoized selectors `selectSubtotal`, `selectDiscount` and `selectTotal`, where each builds on
the previous ones.

**Solution**

```ts
const selectItems = (s: RootState) => s.cart.items;
const selectCoupon = (s: RootState) => s.cart.couponPercent;

export const selectSubtotal = createAppSelector([selectItems], items =>
  items.reduce((sum, i) => sum + i.price * i.qty, 0),
);

export const selectDiscount = createAppSelector(
  [selectSubtotal, selectCoupon],
  (subtotal, pct) => Math.round(subtotal * (pct / 100) * 100) / 100,
);

export const selectTotal = createAppSelector(
  [selectSubtotal, selectDiscount],
  (subtotal, discount) => subtotal - discount,
);
```

Why it works: input selectors only read existing references; each memoized selector feeds the
next. Changing the coupon recomputes discount and total but not the subtotal. Since the
results are numbers, even plain selectors would not cause extra renders, but memoization
avoids re-running `reduce` on large carts.
:::

:::exercise Parametric selector shared by many components
Write `selectPostsByAuthor(state, authorId)` that returns posts for that author, sorted
newest first, and prove that two different authors keep separate cache entries.

**Solution**

```ts
const selectAllPosts = (s: RootState) => s.posts.items;

export const selectPostsByAuthor = createAppSelector(
  [selectAllPosts, (_s: RootState, authorId: string) => authorId],
  (posts, authorId) =>
    posts
      .filter(p => p.authorId === authorId)
      .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt)),
);

const state = store.getState();
const asha1 = selectPostsByAuthor(state, 'asha');
const ravi1 = selectPostsByAuthor(state, 'ravi');
const asha2 = selectPostsByAuthor(state, 'asha');
console.log(asha1 === asha2);                   // → true
console.log(selectPostsByAuthor.recomputations()); // → 2
```

Why it works: Reselect 5's `weakMapMemoize` caches results per argument combination, so
calling with `'ravi'` does not evict `'asha'`. `toSorted` returns a new array without
mutating the state array.
:::

:::exercise Find and fix the broken memoization
This selector recomputes on every call. Find two bugs and fix them.

```ts
const selectOverdue = createSelector(
  [state => state.tasks.items.filter(t => !t.done), () => Date.now()],
  (open, now) => open.filter(t => Date.parse(t.due) < now),
);
```

**Solution**

```ts
const selectOpenTasks = createAppSelector(
  [state => state.tasks.items],
  items => items.filter(t => !t.done),
);

export const selectOverdue = createAppSelector(
  [selectOpenTasks, (_s: RootState, now: number) => now],
  (open, now) => open.filter(t => Date.parse(t.due) < now),
);

// Caller decides "now", e.g. rounded to the minute so the cache can hit:
const now = Math.floor(Date.now() / 60_000) * 60_000;
const overdue = useAppSelector(state => selectOverdue(state, now));
```

Why it works: Bug 1: the first input selector filtered (new array every call). Bug 2:
`Date.now()` changes every call, so the inputs are never equal, and it makes the selector
impure. Moving the filter into its own memoized selector and passing time as an argument
(rounded to a minute) makes the cache effective and the selector pure.
:::

:::remember
- A selector is a function from state (plus args) to data; read state only through them.
- Colocate selectors with slices; in RTK 2 you can declare them in `createSlice`.
- `createSelector` caches the result and returns the same reference while inputs are equal.
- Input selectors extract; the result function transforms. Never transform in inputs.
- Extra arguments are passed to every input selector: `(state, id) => id`.
- Reselect 5 defaults to `weakMapMemoize` (per-argument cache); use `lruMemoize` with
  `maxSize` for many primitive arguments.
- Lists: select ids in the parent, entities in memoized rows.
- Measure with the React Profiler before optimizing; watch the dev-mode warnings.
:::
