# Combining Reducers and Designing State Shape

:::goals
- Split one big reducer into slice reducers that each own a part of the state
- Implement `combineReducers` from scratch and understand its reference rules
- Let several slices respond to the same action
- Normalize nested API data into `byId` / `allIds` tables, with before and after
- Keep derived data out of state and compute it with selectors
- Follow state-shape guidelines and the serializability rule
:::

## Slices of state

:::eli10 A school with departments
A school does not have one person doing everything. The library keeps the books, the canteen
keeps the food, the office keeps the records. Each department looks after only its own
things. When the head teacher announces "Sports Day tomorrow!", each department hears it and
decides for itself whether it needs to do anything. The canteen packs lunches; the library
does nothing. That is how slice reducers work.
:::

As an app grows, one reducer with forty `case`s becomes unreadable. Redux's answer is
**reducer composition**: write small reducers that each manage one top-level key (a
**slice**) and combine them into a **root reducer**.

```js
// Shape of the whole state
{
  todos:   [/* ... */],        // managed by todosReducer
  filters: { status: 'all' },  // managed by filtersReducer
  user:    null,               // managed by userReducer
}
```

```js
function todosReducer(state = [], action) {
  switch (action.type) {
    case 'todos/added':
      return [...state, action.payload];
    case 'todos/toggled':
      return state.map(t => (t.id === action.payload ? { ...t, done: !t.done } : t));
    case 'user/loggedOut':
      return []; // another slice's action: this slice responds too
    default:
      return state;
  }
}

function filtersReducer(state = { status: 'all' }, action) {
  switch (action.type) {
    case 'filters/statusChanged':
      return { ...state, status: action.payload };
    default:
      return state;
  }
}

function userReducer(state = null, action) {
  switch (action.type) {
    case 'user/loggedIn':
      return action.payload;
    case 'user/loggedOut':
      return null;
    default:
      return state;
  }
}
```

### Writing the root reducer by hand

```js
function rootReducer(state = {}, action) {
  return {
    todos: todosReducer(state.todos, action),
    filters: filtersReducer(state.filters, action),
    user: userReducer(state.user, action),
  };
}
```

Each slice reducer only sees its own part. Notice that **every action goes to every slice
reducer**. That is how `user/loggedOut` clears both `user` and `todos` with one dispatch.

:::concept Actions are broadcasts, not function calls
This is the biggest mindset shift from "setter" thinking. An action is not "call the todos
reducer". It is "this happened; anyone who cares, react". One action can update many slices.
This is why naming actions as events (`user/loggedOut`) is better than commands
(`todos/clear`): the event describes *why*, and each slice decides *what* to do.
:::

## combineReducers

Redux ships `combineReducers`, which builds that root reducer from an object of slice
reducers.

```js
import { combineReducers } from 'redux';

const rootReducer = combineReducers({
  todos: todosReducer,
  filters: filtersReducer,
  user: userReducer,
});
```

### Build combineReducers from scratch

```js
function combineReducers(reducers) {
  const keys = Object.keys(reducers);

  // Sanity check, like the real one: every slice must have an initial state
  for (const key of keys) {
    const init = reducers[key](undefined, { type: '@@init/probe' });
    if (init === undefined) throw new Error(`Slice "${key}" returned undefined on init`);
  }

  return function combination(state = {}, action) {
    let hasChanged = false;
    const nextState = {};

    for (const key of keys) {
      const prevSlice = state[key];
      const nextSlice = reducers[key](prevSlice, action);
      if (nextSlice === undefined) throw new Error(`Slice "${key}" returned undefined`);
      nextState[key] = nextSlice;
      hasChanged = hasChanged || nextSlice !== prevSlice;
    }

    // Keys removed from the reducer map also count as a change
    hasChanged = hasChanged || keys.length !== Object.keys(state).length;
    return hasChanged ? nextState : state; // keep the old reference if nothing changed
  };
}
```

```js
const root = combineReducers({ todos: todosReducer, filters: filtersReducer });
const s1 = root(undefined, { type: '@@init' });
const s2 = root(s1, { type: 'nothing/happened' });
const s3 = root(s2, { type: 'filters/statusChanged', payload: 'done' });

console.log(s1 === s2);             // → true  (no slice changed → same root)
console.log(s2.todos === s3.todos); // → true  (todos untouched)
console.log(s2 === s3);             // → false (filters changed → new root)
```

:::concept The reference rule
`combineReducers` returns the **old root object** when no slice changed. This matters: if the
root reference changed on every action, any code that compares `getState()` by reference
would think something changed every time. Structural sharing goes all the way up: only the
changed slice and the root get new references.
:::

:::warning Unexpected keys are dropped
If `preloadedState` contains a key that has no matching reducer, `combineReducers` warns in
development and the key disappears from the next state. This often bites people restoring
persisted state after renaming a slice.
:::

### Nesting combineReducers

You can combine at any depth.

```js
const rootReducer = combineReducers({
  entities: combineReducers({
    users: usersReducer,
    posts: postsReducer,
  }),
  ui: combineReducers({
    sidebar: sidebarReducer,
    modals: modalsReducer,
  }),
});
// state.entities.users, state.ui.sidebar ...
```

### When a slice needs data from another slice

`combineReducers` gives each reducer only its own slice. Sometimes a reducer needs to read
another slice. Options, from best to worst:

1. **Put the needed data in the action payload** (the thunk or component reads it and sends
   it along).
2. **Write a custom root reducer** that calls the combined reducer and then a cross-slice
   step.

```js
const combined = combineReducers({ cart: cartReducer, products: productsReducer });

function rootReducer(state, action) {
  const next = combined(state, action);
  if (action.type === 'checkout/completed') {
    // cross-slice: reduce stock for items in the cart
    const stock = { ...next.products.stock };
    for (const item of state.cart.items) stock[item.id] -= item.qty;
    return { ...next, products: { ...next.products, stock }, cart: { items: [] } };
  }
  return next;
}
```

## Designing state shape

:::eli10 Organise a library, not a heap
You could pile all books in one heap on the floor. Finding one would mean digging every time.
A library puts each book on a numbered shelf and keeps a catalogue. To find a book you look up
its number and walk straight there. Good state shape is a library: each thing stored once, in
a known place, found by its id.
:::

### The problem with nested data

APIs often return deeply nested data:

```js
// GET /api/posts → nested
const posts = [
  {
    id: 'p1',
    title: 'Learning Redux',
    author: { id: 'u1', name: 'Asha' },
    comments: [
      { id: 'c1', text: 'Great!', author: { id: 'u2', name: 'Ravi' } },
      { id: 'c2', text: 'Thanks', author: { id: 'u1', name: 'Asha' } },
    ],
  },
  {
    id: 'p2',
    title: 'Selectors',
    author: { id: 'u2', name: 'Ravi' },
    comments: [],
  },
];
```

Problems if you store it like this:

- **Duplication:** Asha appears in three places. Renaming her means finding all copies.
- **Deep updates:** editing comment `c2` means copying post → comments array → comment.
- **Wasted re-renders:** changing one comment creates a new post object, so every component
  that reads that post re-renders.
- **Slow lookups:** finding a comment by id means looping over every post.

### Normalizing: byId and allIds

**Normalized** state stores each entity type in its own "table", like a database:

- `byId` (or `entities`): an object mapping id → item.
- `allIds` (or `ids`): an array of ids, which keeps the order.
- Relationships are stored as **ids**, not nested objects.

```js
// Normalized
const state = {
  users: {
    byId: {
      u1: { id: 'u1', name: 'Asha' },
      u2: { id: 'u2', name: 'Ravi' },
    },
    allIds: ['u1', 'u2'],
  },
  posts: {
    byId: {
      p1: { id: 'p1', title: 'Learning Redux', authorId: 'u1', commentIds: ['c1', 'c2'] },
      p2: { id: 'p2', title: 'Selectors', authorId: 'u2', commentIds: [] },
    },
    allIds: ['p1', 'p2'],
  },
  comments: {
    byId: {
      c1: { id: 'c1', text: 'Great!', authorId: 'u2', postId: 'p1' },
      c2: { id: 'c2', text: 'Thanks', authorId: 'u1', postId: 'p1' },
    },
    allIds: ['c1', 'c2'],
  },
};
```

Now:

- Asha is stored **once**. Renaming her is one update.
- Lookups are `state.comments.byId[id]`: O(1).
- Editing comment `c2` creates a new `c2` and new `comments.byId`; `posts` stays the same
  reference, so post components do not re-render.

### A normalize function

```js
function normalizePosts(apiPosts) {
  const users = { byId: {}, allIds: [] };
  const posts = { byId: {}, allIds: [] };
  const comments = { byId: {}, allIds: [] };

  const addUser = u => {
    if (!users.byId[u.id]) { users.byId[u.id] = u; users.allIds.push(u.id); }
  };

  for (const post of apiPosts) {
    addUser(post.author);
    for (const c of post.comments) {
      addUser(c.author);
      comments.byId[c.id] = {
        id: c.id, text: c.text, authorId: c.author.id, postId: post.id,
      };
      comments.allIds.push(c.id);
    }
    posts.byId[post.id] = {
      id: post.id,
      title: post.title,
      authorId: post.author.id,
      commentIds: post.comments.map(c => c.id),
    };
    posts.allIds.push(post.id);
  }
  return { users, posts, comments };
}
```

Then each slice reducer merges its table when the data arrives:

```js
function usersReducer(state = { byId: {}, allIds: [] }, action) {
  switch (action.type) {
    case 'posts/loaded': {
      const incoming = action.payload.users;
      const byId = { ...state.byId, ...incoming.byId };
      const allIds = [...new Set([...state.allIds, ...incoming.allIds])];
      return { byId, allIds };
    }
    default:
      return state;
  }
}
```

:::tip Use the tools instead of hand-writing this
In Redux Toolkit, `createEntityAdapter` gives you the `{ ids, entities }` shape and all CRUD
reducers for free (see the Entity Adapters chapter). For complex nested API responses, the
`normalizr` library can flatten data using schemas. RTK Query caches responses per endpoint,
so you often do not need to normalize API data yourself at all.
:::

### Reading normalized data back (denormalizing in selectors)

Components often want the nested shape. Build it in a selector, close to where it is used.

```js
const selectPostWithDetails = (state, postId) => {
  const post = state.posts.byId[postId];
  if (!post) return undefined;
  return {
    ...post,
    author: state.users.byId[post.authorId],
    comments: post.commentIds.map(id => {
      const c = state.comments.byId[id];
      return { ...c, author: state.users.byId[c.authorId] };
    }),
  };
};
```

:::warning This selector returns a new object every time
Used directly in `useSelector`, it would re-render the component after **every** action,
because each call builds new objects. Memoize it with `createSelector`, or better, let each
component select only an id and render child components that select their own entity by id.
:::

## Derived data stays out of state

:::eli10 Do not write the answer on the question sheet
If your homework sheet has "3 + 4" on it, you do not also write "7" on the sheet and then
keep both up to date. You keep the numbers and work out the answer whenever you need it.
:::

Anything you can compute from existing state should be computed, not stored:

| Do not store | Compute instead |
|--------------|-----------------|
| `visibleTodos` | `todos` filtered by `filters.status` |
| `cartTotal` | sum of `cart.items` price × qty |
| `isLoggedIn` | `state.auth.user !== null` |
| `unreadCount` | messages filtered by `!read` |
| `fullName` | `first + ' ' + last` |

```js
// selectors.js
export const selectTodos = state => state.todos;
export const selectStatus = state => state.filters.status;

export const selectVisibleTodos = state => {
  const status = selectStatus(state);
  if (status === 'all') return selectTodos(state);
  return selectTodos(state).filter(t => (status === 'done' ? t.done : !t.done));
};
```

The Selectors chapter shows how to memoize this so `filter` only reruns when its inputs
change.

## State shape guidelines

1. **Organize by data domain, not by component.** `state.users`, not `state.userProfilePage`.
2. **One source of truth per piece of data.** Store each entity once; reference by id.
3. **Keep it flat.** Two or three levels deep is plenty. Prefer tables over nested trees.
4. **Store the minimum.** Compute everything else in selectors.
5. **Store ids for selection,** not copies: `selectedPostId: 'p1'`, not `selectedPost: {...}`.
6. **Model request status explicitly:** `status: 'idle' | 'loading' | 'succeeded' |
   'failed'` instead of several booleans.
7. **Keep it serializable** (next section).
8. **Separate domain data, app state and UI state** when helpful:

```js
{
  // domain data: what the app is about
  entities: { products: {...}, users: {...} },
  // app state: app-wide behaviour
  app: { status: 'online', currentUserId: 'u1' },
  // UI state: how the UI is currently showing things (only if shared)
  ui: { checkoutStep: 2, isCartDrawerOpen: false },
}
```

:::warning Copying an entity into "selected"
```js
// Bad: duplicates the product; edits to products.byId do not reach "selected"
state.ui.selectedProduct = { id: 'p1', name: 'Mug', price: 9 };

// Good: store the id and look it up
state.ui.selectedProductId = 'p1';
const selectSelected = s => s.products.byId[s.ui.selectedProductId];
```
:::

## The serializability rule

:::eli10 Only things you can write on paper
Imagine you must fax the whole state to a friend. You can fax numbers, words, lists and
tables. You cannot fax a live phone call, a running stopwatch or a promise. Redux state and
actions should contain only things you could write on paper.
:::

Redux state and actions should contain only **serializable** values: things that survive
`JSON.parse(JSON.stringify(x))` unchanged.

| Allowed | Not allowed |
|---------|-------------|
| strings, numbers, booleans, `null` | functions |
| plain objects and arrays | Promises |
| nested combinations of the above | class instances (with methods) |
| ISO date strings, timestamps | `Date`, `Map`, `Set` |
| | DOM nodes, React elements, Errors, Symbols |

Why it matters:

- **DevTools** serialize state and actions to show and replay them.
- **Persistence** (`redux-persist`, `localStorage`) writes JSON.
- **SSR hydration** sends state as JSON from server to client.
- **Time travel** must be able to restore any snapshot exactly.

```js
// Bad
dispatch({ type: 'event/scheduled', payload: { at: new Date(), onDone: () => {} } });

// Good
dispatch({ type: 'event/scheduled', payload: { at: new Date().toISOString() } });
```

:::note RTK warns you automatically
Redux Toolkit's `configureStore` adds a **serializability check** middleware in development
that warns when a non-serializable value appears in an action or in state. It can be tuned
with `ignoredActions`, `ignoredActionPaths` and `ignoredPaths` when a library (like
redux-persist) dispatches non-serializable values on purpose.
:::

## Reducer composition patterns

`combineReducers` is only one way to compose reducers. Because reducers are plain functions,
you can build reusable reducer **factories** and **higher-order reducers**.

### Reducer factories

```js
// One factory, many independent counters
function createNamedCounter(name) {
  return function counter(state = 0, action) {
    switch (action.type) {
      case `${name}/incremented`:
        return state + 1;
      case `${name}/reset`:
        return 0;
      default:
        return state;
    }
  };
}

const rootReducer = combineReducers({
  likes: createNamedCounter('likes'),
  views: createNamedCounter('views'),
});

// dispatch({ type: 'likes/incremented' }) changes only state.likes
```

### Higher-order reducers

A higher-order reducer takes a reducer and returns a new reducer with extra behaviour, the
same idea as a higher-order component.

```js
// Only let actions through that pass a predicate
function createFilteredReducer(reducer, predicate) {
  return (state, action) => {
    const isInit = state === undefined;
    return isInit || predicate(action) ? reducer(state, action) : state;
  };
}

// Reset a slice to its initial state on a given action
function resettable(reducer, resetType) {
  return (state, action) =>
    action.type === resetType ? reducer(undefined, action) : reducer(state, action);
}

const rootReducer = combineReducers({
  cart: resettable(cartReducer, 'checkout/completed'),
  adminLog: createFilteredReducer(logReducer, a => a.meta?.admin === true),
});
```

:::concept Undo libraries are higher-order reducers
`redux-undo` wraps any reducer in `{ past, present, future }` exactly like the `undoable`
function from the Flux chapter. Because it is "just a reducer", it composes with
`combineReducers`, slices and middleware without any special support.
:::

## Updating relationships in normalized state

When data is normalized, one event often touches **two tables**. Let both slices respond to
the same action.

```js
// Adding a comment: comments table gets the entity, the post gets the id
function commentsReducer(state = { byId: {}, allIds: [] }, action) {
  switch (action.type) {
    case 'comments/added': {
      const c = action.payload; // { id, postId, text, authorId }
      return { byId: { ...state.byId, [c.id]: c }, allIds: [...state.allIds, c.id] };
    }
    default:
      return state;
  }
}

function postsReducer(state = { byId: {}, allIds: [] }, action) {
  switch (action.type) {
    case 'comments/added': {
      const { id, postId } = action.payload;
      const post = state.byId[postId];
      if (!post) return state;
      return {
        ...state,
        byId: {
          ...state.byId,
          [postId]: { ...post, commentIds: [...post.commentIds, id] },
        },
      };
    }
    default:
      return state;
  }
}
```

:::tip Or skip the back-reference
Storing `commentIds` on the post is optional. If each comment has a `postId`, a memoized
selector can find a post's comments. Fewer references to keep in sync means fewer bugs; add
the back-reference only if the lookup is a measured performance problem.
:::

:::note normalizr
For deeply nested API responses, the `normalizr` library flattens data from a schema
description (`new schema.Entity('posts', { author: user, comments: [comment] })`) and
returns `{ entities, result }`. Each slice then merges its table. RTK's entity adapters
handle the storage side.
:::

## Practice

:::question Q1. How does one action update several slices of state?
**Answer:** `combineReducers` passes every action to every slice reducer. Any slice reducer
that has a `case` for that action type returns new state for its slice; the others return
their existing state. So `user/loggedOut` can clear both `user` and `cart` slices.
:::

:::question Q2. What does combineReducers return when no slice changed, and why does it matter?
**Answer:** It returns the exact same root state object. This keeps reference-based change
detection correct: subscribers and selectors can use `===` to see that nothing changed, and no
components re-render needlessly.
:::

:::question Q3. Give three problems with storing nested API data as-is.
**Answer:** (1) Duplication: the same entity appears in many places and can get out of sync.
(2) Deep, error-prone immutable updates. (3) Extra re-renders, because updating a nested child
creates new parent objects. Also, lookups by id require looping.
:::

:::question Q4. What does this print?
```js
const root = combineReducers({
  a: (s = 1, act) => (act.type === 'incA' ? s + 1 : s),
  b: (s = { n: 0 }, act) => s,
});
const s1 = root(undefined, { type: 'init' });
const s2 = root(s1, { type: 'incA' });
console.log(s1 === s2, s1.b === s2.b, s2.a);
```
**Answer:** `false true 2`. Slice `a` changed, so the root is a new object. Slice `b` returned
the same reference, so `s1.b === s2.b`.
:::

:::question Q5. Why should you store selectedProductId instead of selectedProduct?
**Answer:** Storing a copy duplicates data. If the product is updated in `products.byId`, the
copy goes stale. Storing the id keeps one source of truth; a selector looks up the current
product.
:::

:::question Q6. Why must Redux state be serializable? Name two things that break if it is not.
**Answer:** Serializable state can be logged, persisted, sent over the network and restored
exactly. Non-serializable values break DevTools display and time travel, redux-persist,
server-side hydration and reliable equality.
:::

:::question Q7. Is isLoggedIn a good field to store in an auth slice?
**Answer:** Usually not. It can be derived from `user !== null` (or from a token). Storing it
separately risks it disagreeing with `user`. Write `selectIsLoggedIn` instead.
:::

:::exercise Normalize a nested order list
Normalize this data into `customers`, `orders` and `items` tables with `byId`/`allIds`, where
orders store `customerId` and `itemIds`.

```js
const apiOrders = [
  { id: 'o1', customer: { id: 'k1', name: 'Mira' },
    items: [{ id: 'i1', sku: 'mug', qty: 2 }, { id: 'i2', sku: 'tee', qty: 1 }] },
  { id: 'o2', customer: { id: 'k1', name: 'Mira' },
    items: [{ id: 'i3', sku: 'cap', qty: 1 }] },
];
```

**Solution**

```js
function table() { return { byId: {}, allIds: [] }; }
function put(t, entity) {
  if (!t.byId[entity.id]) t.allIds.push(entity.id);
  t.byId[entity.id] = entity;
}

function normalizeOrders(list) {
  const customers = table(), orders = table(), items = table();
  for (const o of list) {
    put(customers, o.customer);
    o.items.forEach(i => put(items, { ...i, orderId: o.id }));
    put(orders, { id: o.id, customerId: o.customer.id, itemIds: o.items.map(i => i.id) });
  }
  return { customers, orders, items };
}

console.log(normalizeOrders(apiOrders).customers.allIds); // → ['k1']
```

Why it works: each entity is stored once in its own table and relationships use ids. Mira
appears once even though she placed two orders.
:::

:::exercise Write a reset-on-logout root reducer
Write a root reducer that resets **all** slices to their initial state when
`'auth/loggedOut'` is dispatched, without adding a case to every slice.

**Solution**

```js
const appReducer = combineReducers({ todos: todosReducer, filters: filtersReducer,
  user: userReducer });

export function rootReducer(state, action) {
  if (action.type === 'auth/loggedOut') {
    state = undefined; // every slice falls back to its default state
  }
  return appReducer(state, action);
}
```

Why it works: passing `undefined` makes each slice reducer use its default parameter, exactly
as on store creation. This is the pattern the Redux team recommends for "reset everything".
If you persist state, also clear the persisted storage.
:::

:::exercise Selector that denormalizes one post
Using the normalized `state` from this chapter, write `selectPostView(state, id)` that returns
`{ title, authorName, comments: [{ text, authorName }] }`.

**Solution**

```js
function selectPostView(state, id) {
  const post = state.posts.byId[id];
  if (!post) return null;
  const nameOf = userId => state.users.byId[userId]?.name ?? 'Unknown';
  return {
    title: post.title,
    authorName: nameOf(post.authorId),
    comments: post.commentIds.map(cid => {
      const c = state.comments.byId[cid];
      return { text: c.text, authorName: nameOf(c.authorId) };
    }),
  };
}

console.log(selectPostView(state, 'p1').comments[0]);
// → { text: 'Great!', authorName: 'Ravi' }
```

Why it works: the store holds flat tables; the selector joins them for the view. Remember to
memoize it (Selectors chapter) before using it in `useSelector`, because it returns new
objects.
:::

:::remember
- Split state into slices; each slice reducer manages one key; `combineReducers` joins them.
- Every action goes to every slice reducer, so one event can update many slices.
- `combineReducers` keeps the old root reference when nothing changed.
- Normalize entities into `byId`/`allIds` tables and reference relationships by id.
- Never store derived data; compute it with (memoized) selectors.
- Organize state by domain, keep it flat, store ids for "selected" things.
- Model request status as one enum, not several booleans.
- State and actions must be serializable: no functions, Promises, Dates, Maps or class
  instances.
:::
