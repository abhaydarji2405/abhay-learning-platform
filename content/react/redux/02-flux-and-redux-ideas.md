# Flux and the Ideas Behind Redux

:::goals
- See why two-way data binding in classic MVC became hard to follow at scale
- Understand Flux and its one-way (unidirectional) data flow
- Learn Redux's three principles and what each one buys you
- Understand why Redux insists on immutability: cheap change detection and time travel
- Connect Redux to event sourcing, the pattern banks and databases use
- Build a clear "bank ledger" mental model you will reuse in every later chapter
:::

## The problem Redux was born to solve

:::eli10 The classroom where everyone shouts
Picture a classroom with no teacher. Any kid can shout "change the homework to page 12!" and
any other kid who hears it might change something else in reply: "then the test is
tomorrow!" Soon nobody knows what the homework is, who changed it, or why. Nothing is wrong
with any single kid. The problem is that **anyone can change anything, and changes cause
other changes**.
:::

### MVC and two-way binding

In classic Model-View-Controller frameworks (Backbone, AngularJS 1.x, early Ember), a
**model** holds data and a **view** shows it. With two-way binding:

- When the model changes, the view updates.
- When the user edits the view, the model updates.
- Models can listen to other models and update them.
- Views can listen to several models.

This feels magical for a form with three fields. It becomes chaos with fifty models.

```mermaid
flowchart LR
  V1["View A"] <--> M1["Model User"]
  V2["View B"] <--> M1
  V2 <--> M2["Model Cart"]
  M1 <--> M2
  V3["View C"] <--> M2
  M2 <--> M3["Model Promo"]
  M3 <--> V1
```

```js
// A tiny taste of cascading updates with observable models
class Model {
  #data; #listeners = [];
  constructor(data) { this.#data = data; }
  get(key) { return this.#data[key]; }
  set(key, value) {
    this.#data[key] = value;
    this.#listeners.forEach(fn => fn(key, value)); // anyone may react
  }
  on(fn) { this.#listeners.push(fn); }
}

const cart = new Model({ total: 0 });
const promo = new Model({ discount: 0 });

cart.on((k, v) => { if (k === 'total' && v > 100) promo.set('discount', 10); });
promo.on((k, v) => { if (k === 'discount') cart.set('total', cart.get('total') - v); });

cart.set('total', 120);
console.log(cart.get('total')); // → 100, not 110: the cascade applied the discount twice!
```

:::concept The real problem: unpredictable cascades
Facebook described a famous bug in their chat: the unread-message counter kept showing a
number even after you read the messages. Many models updated each other in cascades, and a
change in one place set off changes in others in an order that was hard to predict. Fixing
one path broke another. The root cause was not bad code but an **architecture where data can
flow in any direction**.
:::

## Flux: data flows one way

:::eli10 A one-way street
Flux turns the noisy classroom into a one-way street. If you want something changed, you
write it on a slip (an **action**) and give it to the teacher (the **dispatcher**). The
teacher reads every slip to the class helpers (the **stores**), one slip at a time. The
helpers update their notes. Then the class looks at the board again (the **views**). Nobody
shouts changes directly. Cars only go one way, so there are no head-on crashes.
:::

Flux (2014) is a pattern, not a library. It has four parts:

| Part | Job |
|------|-----|
| Action | A plain object describing what happened: `{ type: 'ADD_TODO', text }` |
| Dispatcher | One central hub that sends every action to every store |
| Store | Holds state and logic for one area; updates itself on actions |
| View | Reads from stores and renders; creates actions on user events |

```mermaid
flowchart LR
  A["Action"] --> D["Dispatcher"]
  D --> S["Stores"]
  S --> V["Views"]
  V -->|"user event creates action"| A
```

Key rules of Flux:

1. Views never change stores directly. They dispatch actions.
2. Every action goes through the single dispatcher.
3. A new action cannot be dispatched while the previous one is still being processed
   (no cascades).
4. Stores emit a "change" event; views re-read data and re-render.

```js
// A minimal Flux-style dispatcher
class Dispatcher {
  #callbacks = [];
  #dispatching = false;
  register(cb) { this.#callbacks.push(cb); }
  dispatch(action) {
    if (this.#dispatching) throw new Error('Cannot dispatch in the middle of a dispatch');
    this.#dispatching = true;
    try { this.#callbacks.forEach(cb => cb(action)); }
    finally { this.#dispatching = false; }
  }
}
```

:::note Flux had many stores
Classic Flux apps had several stores (UserStore, CartStore) and a `waitFor` method so one
store could wait for another to update first. That ordering logic was a source of
complexity. Redux simplifies it by using **one store** and composing reducer functions.
:::

## Redux: Flux, simplified

Dan Abramov and Andrew Clark created Redux in 2015. Redux keeps Flux's one-way flow but
removes the dispatcher and the many stores. What is left is very small:

- **One store** holding **one state tree** (a plain JavaScript object).
- **Actions**: plain objects with a `type` field.
- **Reducers**: pure functions `(state, action) => newState`.

```mermaid
flowchart LR
  UI["UI"] -->|"dispatch action"| ST["Store"]
  ST -->|"state and action"| R["Root reducer"]
  R -->|"new state"| ST
  ST -->|"notify subscribers"| UI
```

### The bank analogy (keep this in your head)

:::eli10 Redux is a bank with a ledger
- The **store** is the bank **vault**. It holds all the money (state). Nobody reaches in.
- An **action** is a **deposit or withdrawal slip**: "Deposit 50 into Asha's account". It
  only *describes* what should happen. Writing a slip does not move money.
- **Dispatching** is handing the slip to the counter.
- The **reducer** is the **teller's rule book**: given the current balances and a slip,
  it says what the new balances are. The teller follows the rules exactly, never guesses,
  never phones anyone mid-transaction.
- Every slip is kept in the **ledger** (the action log). Replay all the slips from the
  start and you get exactly today's balances.
- **Subscribers** are customers watching the balance screen; it refreshes after each slip.
:::

```js
// The bank, in Redux terms
const initialState = { asha: 0, ravi: 0 };

function tellerRules(balances = initialState, slip) {
  switch (slip.type) {
    case 'account/deposited': {
      const { who, amount } = slip.payload;
      return { ...balances, [who]: balances[who] + amount };
    }
    case 'account/withdrew': {
      const { who, amount } = slip.payload;
      return { ...balances, [who]: balances[who] - amount };
    }
    default:
      return balances; // unknown slip: change nothing
  }
}

const ledger = [
  { type: 'account/deposited', payload: { who: 'asha', amount: 50 } },
  { type: 'account/deposited', payload: { who: 'ravi', amount: 30 } },
  { type: 'account/withdrew',  payload: { who: 'asha', amount: 20 } },
];

console.log(ledger.reduce(tellerRules, undefined));
// → { asha: 30, ravi: 30 }
```

That last line is the whole idea of Redux in one call: **state is the result of reducing a
list of actions**. It is literally `Array.prototype.reduce`, which is where the name comes
from.

## The three principles

Redux's documentation states three principles. Learn them by heart, and more importantly,
learn **what each one gives you**.

### Principle 1: Single source of truth

:::eli10 One vault, not twenty piggy banks
If your money is spread over twenty piggy banks in different rooms, you never know how rich
you are. If it is all in one vault, you open one door and see everything.
:::

The global state of your app is stored in **one object tree inside one store**.

```js
// The entire app's shared state at one moment
{
  auth: { user: { id: 7, name: 'Asha' }, status: 'authenticated' },
  cart: { items: [{ id: 'p1', qty: 2 }] },
  ui:   { theme: 'dark' }
}
```

What it buys you:

- **Easy debugging:** one object to inspect.
- **Easy persistence:** serialize one object to `localStorage`.
- **Server rendering and hydration:** send one object from server to client.
- **Undo/redo:** keep a list of previous state objects.

### Principle 2: State is read-only

:::eli10 You cannot reach into the vault
Customers never touch the money. They can only hand in a slip. That way, the bank always
knows what happened and in what order.
:::

The only way to change state is to **dispatch an action**, an object describing what
happened.

```js
// Wrong: mutate the store's state directly
store.getState().cart.items.push(newItem); // nobody is told, nothing re-renders

// Right: describe what happened
store.dispatch({ type: 'cart/itemAdded', payload: newItem });
```

What it buys you:

- Views and network callbacks never write to state directly, so there are no race
  conditions between them.
- Every change is a plain object you can **log, serialize, store and replay**.
- Changes happen one at a time, in a strict order.

:::tip Name actions as events, not setters
Prefer `'cart/itemAdded'` (something that happened) over `'cart/setItems'` (a command to
overwrite). Event-style names make the action log read like a story and let many reducers
respond to the same event.
:::

### Principle 3: Changes are made with pure functions

:::eli10 The teller follows a rule book, nothing else
Give the same teller the same balances and the same slip, and you always get the same answer.
The teller does not flip a coin, does not look at the clock, and does not call the
customer's mum. That is what "pure" means.
:::

Reducers are **pure functions** that take the previous state and an action and return the
**next** state. They never modify the previous state.

A pure function:

1. Returns the same output for the same input.
2. Has no side effects: no API calls, no timers, no `Math.random()`, no `Date.now()`,
   no logging that matters, no changing variables outside itself.
3. Does not mutate its arguments.

```js
// Pure reducer
function counter(state = 0, action) {
  switch (action.type) {
    case 'counter/incremented': return state + 1;
    default: return state;
  }
}

// Impure reducer (do not do this)
function badCounter(state = { n: 0, at: null }, action) {
  if (action.type === 'counter/incremented') {
    state.n++;                       // mutates input
    state.at = Date.now();           // non-deterministic
    fetch('/api/track');             // side effect
  }
  return state;
}
```

What it buys you:

- **Testability:** a reducer test is `expect(reducer(a, b)).toEqual(c)`. No mocks.
- **Predictability:** replaying the same actions gives the same state, every time.
- **Time travel:** devtools can jump to any past state by replaying actions.
- **Hot reloading:** swap reducer code without losing state.

:::warning Where do side effects go then?
Side effects are not forbidden in Redux apps; they are forbidden **in reducers**. They live
in middleware: thunks, listeners, sagas or RTK Query. If you want a timestamp, create it in
the action creator (outside the reducer) and put it in the payload. You will see this with
`prepare` callbacks in the Redux Toolkit chapter.
:::

## Why immutability?

:::eli10 Comparing photos instead of counting every brick
Imagine checking if a Lego castle changed. One way: inspect every brick and compare it with
your memory. That is slow. Another way: whenever someone changes the castle, they must build
a **new** castle (reusing the untouched parts) and give it a new name tag. Now you only check
the name tag: "same tag, nothing changed". That is immutability. You never edit the old
castle; you make a new one, and you check the tag.
:::

Immutability means **you never change an existing object or array; you create a new one
with the changes**. Unchanged parts are reused (structural sharing).

```js
const prev = {
  user: { name: 'Asha' },
  cart: { items: [{ id: 'p1', qty: 1 }] },
};

// Immutable update: increase qty of p1
const next = {
  ...prev,
  cart: {
    ...prev.cart,
    items: prev.cart.items.map(i => (i.id === 'p1' ? { ...i, qty: i.qty + 1 } : i)),
  },
};

console.log(prev === next);               // → false (root changed)
console.log(prev.user === next.user);     // → true  (shared, untouched)
console.log(prev.cart === next.cart);     // → false (changed branch)
console.log(prev.cart.items[0].qty);      // → 1     (old state is intact)
```

### Benefit 1: cheap change detection

With immutable data, "did this change?" becomes a **reference check** (`===`), which is
instant no matter how big the object is. Without immutability you need a deep compare,
which walks the whole tree.

```js
// O(1) — what react-redux and React.memo rely on
const changed = prevState.cart !== nextState.cart;

// O(n) — what you would need if objects were mutated in place
const changedDeep = JSON.stringify(prevState.cart) !== JSON.stringify(nextState.cart);
```

This is how `useSelector` decides whether a component should re-render, how `React.memo`
skips work, and how `createSelector` knows it can return a cached result.

### Benefit 2: time travel and undo

Because old states are never modified, you can keep them. Devtools can show you the state
after action 5, then after action 6, and let you jump back and forth.

```js
const history = [];
let state = undefined;
for (const action of ledger) {
  state = tellerRules(state, action);
  history.push(state); // each entry is a real, untouched snapshot
}
console.log(history[0]); // → { asha: 50, ravi: 0 }
console.log(history[2]); // → { asha: 30, ravi: 30 }
```

If reducers mutated state, every entry in `history` would point to the **same** object, and
all snapshots would show only the latest values.

### Benefit 3: safer concurrent rendering

React 18+ can render in the background and throw that work away. Libraries must make sure a
render sees one consistent snapshot of the store. Immutable snapshots make that possible:
`useSyncExternalStore` (used inside `useSelector`) reads a snapshot and can check whether it
is still current. See Volume 2 for `useSyncExternalStore`.

:::warning Accidental mutation is the number-one Redux bug
```js
case 'todos/added':
  state.todos.push(action.payload); // mutated!
  return state;                     // same reference → UI never updates
```
The store holds a changed object, but its reference is the same, so react-redux thinks
nothing changed and your component does not re-render. Redux Toolkit prevents this by
using Immer inside `createSlice`, and by adding a dev-only check that throws when you mutate
state outside a reducer.
:::

:::concept Structural sharing keeps it fast
People worry that copying state on every action is slow. It is not, because you only copy the
**path** from the root to the changed value. For a state tree with 10,000 todos, toggling one
todo creates: a new root object, a new `todos` array (a shallow copy of 10,000 references,
which is fast), and one new todo object. Everything else is shared by reference.
:::

## Event sourcing: the grown-up name for the idea

:::eli10 A diary versus a whiteboard
A whiteboard only shows what is true now; once you erase it, the past is gone. A diary keeps
every entry in order. From the diary you can always work out what the whiteboard should say,
and you can also answer "what was true last Tuesday?".
:::

Redux is a small, in-memory version of **event sourcing**, a pattern used in banking,
accounting and many backends:

| Event sourcing | Redux |
|----------------|-------|
| Event | Action |
| Event log / journal | Action history (Redux DevTools) |
| Projection / fold | Reducer |
| Current state = fold of events | `actions.reduce(reducer, undefined)` |
| Replay events to rebuild | Time travel, action replay |

:::note CQRS and Redux
Event-sourced backends often use CQRS: commands (writes) and queries (reads) are separate.
In Redux, `dispatch` is the write side and selectors are the read side. Thinking this way
helps you design selectors that read from normalized state without the components knowing
the storage shape.
:::

## Redux in one picture

```mermaid
sequenceDiagram
  participant User
  participant View
  participant Store
  participant Reducer
  User->>View: clicks Add to cart
  View->>Store: dispatch cart/itemAdded
  Store->>Reducer: current state plus action
  Reducer-->>Store: brand new state object
  Store-->>View: notify subscribers
  View->>Store: getState and select cart count
  View-->>User: re-render with new count
```

Everything else in this volume (middleware, Redux Toolkit, RTK Query, sagas) is built on top
of exactly this loop.

## Practice

:::question Q1. What problem did Flux solve that MVC two-way binding had?
**Answer:** In two-way binding, views update models, models update views and models update
other models. Cascading updates in unknown order made bugs hard to trace. Flux forces one
direction: views create actions, a single dispatcher sends them to stores one at a time, and
stores notify views. No cascades, and every change starts with an action you can see.
:::

:::question Q2. State Redux's three principles and one benefit of each.
**Answer:** (1) Single source of truth: one store and one state tree, which makes debugging,
persistence and server hydration easy. (2) State is read-only: you change it only by
dispatching actions, so every change is logged, ordered and replayable. (3) Changes are made
with pure functions (reducers), which makes them testable and predictable and enables time
travel.
:::

:::question Q3. How is Redux different from classic Flux?
**Answer:** Redux has one store instead of many, no separate dispatcher object (the store's
`dispatch` plays that role), and reducers are pure functions that return new state instead
of stores mutating themselves. Store dependencies (`waitFor`) are replaced by composing
reducers into a root reducer.
:::

:::question Q4. Why does Redux care so much about immutability?
**Answer:** Immutability makes change detection a cheap reference comparison (`===`), which
`useSelector`, `React.memo` and memoized selectors depend on. It keeps old snapshots intact,
which enables time travel, undo and reliable devtools. It also lets React render concurrently
against consistent snapshots.
:::

:::question Q5. What does this print?
```js
const state = { list: [1, 2] };
function reducer(s, a) {
  if (a.type === 'add') { s.list.push(a.n); return s; }
  return s;
}
const next = reducer(state, { type: 'add', n: 3 });
console.log(next === state, next.list === state.list, state.list.length);
```
**Answer:** `true true 3`. The reducer mutated the original state and returned the same
reference. Any code that checks for changes by reference (react-redux, `React.memo`) will
think nothing changed, so the UI would not update.
:::

:::question Q6. Is this reducer pure? Why or why not?
```js
function notes(state = [], action) {
  if (action.type === 'notes/added') {
    return [...state, { id: crypto.randomUUID(), text: action.text, at: Date.now() }];
  }
  return state;
}
```
**Answer:** No. It does not mutate, but it is not deterministic: `crypto.randomUUID()` and
`Date.now()` give different results each run, so replaying the same action gives a different
state. Generate `id` and `at` in the action creator (or a `prepare` callback) and put them in
the payload.
:::

:::question Q7. How does Redux relate to event sourcing?
**Answer:** Actions are events, the reducer is the fold (projection) that turns events into
current state, and current state equals all events reduced in order. Replaying the action log
rebuilds any past state, which is how Redux DevTools does time travel.
:::

:::exercise Build a ledger replayer
Write `replay(reducer, actions, upTo)` that returns the state after applying the first `upTo`
actions. Use it with the bank reducer to get the balances after the second slip.

**Solution**

```js
function replay(reducer, actions, upTo = actions.length) {
  return actions.slice(0, upTo).reduce(reducer, undefined);
}

console.log(replay(tellerRules, ledger, 2));
// → { asha: 50, ravi: 30 }
```

Why it works: passing `undefined` as the starting state makes the reducer use its default
(`initialState`), exactly like Redux does on its first internal init action. Slicing the
action list is time travel in one line.
:::

:::exercise Make an impure reducer pure
Rewrite this reducer so it is pure and immutable. Move non-deterministic values out.

```js
function todos(state = [], action) {
  if (action.type === 'todos/added') {
    state.push({ id: Math.random(), text: action.text, createdAt: new Date() });
  }
  return state;
}
```

**Solution**

```js
// Action creator: the impure bits happen here, once
function todoAdded(text) {
  return {
    type: 'todos/added',
    payload: { id: crypto.randomUUID(), text, createdAt: new Date().toISOString() },
  };
}

// Pure, immutable reducer
function todos(state = [], action) {
  switch (action.type) {
    case 'todos/added':
      return [...state, action.payload];
    default:
      return state;
  }
}
```

Why it works: the reducer now depends only on its inputs and returns a new array. The date
is stored as an ISO string because Redux state should be serializable (a `Date` object is
not).
:::

:::exercise Undo with snapshots
Write a higher-order reducer `undoable(reducer)` that keeps `past`, `present` and `future`,
and handles `'undo'` and `'redo'` actions.

**Solution**

```js
function undoable(reducer) {
  const start = reducer(undefined, { type: '@@init' });
  const initial = { past: [], present: start, future: [] };

  return function (state = initial, action) {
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
        return { past: [...past, present], present: future[0], future: future.slice(1) };
      default: {
        const next = reducer(present, action);
        if (next === present) return state;
        return { past: [...past, present], present: next, future: [] };
      }
    }
  };
}

const counter = (s = 0, a) => (a.type === 'inc' ? s + 1 : s);
const r = undoable(counter);
let s = r(undefined, { type: 'inc' });
s = r(s, { type: 'inc' });
s = r(s, { type: 'undo' });
console.log(s.present); // → 1
```

Why it works: because every state is immutable, old `present` values are safe snapshots that
can be stored in arrays and restored later. A mutating reducer would break this completely.
:::

:::remember
- Two-way binding lets data flow in every direction; at scale, cascades become untraceable.
- Flux enforces one-way flow: action → dispatcher → store → view.
- Redux simplifies Flux: one store, plain-object actions, pure reducer functions.
- Principle 1: single source of truth. Principle 2: state is read-only (dispatch actions).
  Principle 3: changes happen in pure reducers.
- Bank analogy: store = vault, action = slip, reducer = teller rules, action log = ledger.
- Immutability turns "did it change?" into a fast `===` check and makes time travel possible.
- State equals the reduction of all actions in order. That is event sourcing in miniature.
- Side effects belong in middleware, never in reducers.
:::
