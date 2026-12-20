# Design Patterns in JavaScript

:::goals
- Understand what a design pattern is and when one helps (and when it's over-engineering)
- Learn creational patterns: module, singleton, factory, builder
- Learn structural patterns: decorator, proxy, adapter, facade
- Learn behavioural patterns: observer, pub/sub, strategy, mediator, command, iterator
- See exactly where each pattern shows up in React, Redux and the browser
:::

## What Is a Design Pattern?

:::eli10 Recipes, not ingredients
A design pattern is a **recipe** that cooks have used for years to solve a common problem —
"how to make bread rise", "how to keep sauce from splitting". It's not a specific dish or a
library you install. It's a known way of arranging code so that it solves a recurring problem
and other developers recognise it instantly.
:::

The classic catalogue comes from the 1994 "Gang of Four" book, written for class-based languages
like C++ and Java. JavaScript has first-class functions, closures and modules, so many patterns
become **much simpler** — sometimes just a function. Patterns fall into three families:

| Family      | Question it answers                  | Patterns in this chapter                       |
|-------------|--------------------------------------|------------------------------------------------|
| Creational  | How are objects created?             | Module, Singleton, Factory, Builder            |
| Structural  | How are objects composed?            | Decorator, Proxy, Adapter, Facade              |
| Behavioural | How do objects communicate?          | Observer, Pub/Sub, Strategy, Mediator, Command, Iterator |

:::tip Name the pattern, don't force it
Patterns are vocabulary. Saying "this is an adapter around the old API" explains a design in one
sentence. But adding a pattern where a plain function would do makes code harder to read. Reach
for a pattern when you feel the pain it solves.
:::

## Creational Patterns

### Module

:::eli10 A lunchbox with a lid
A module is a lunchbox. Inside are your private things (sandwich, napkin). You decide which
things to show others through a little window (exports). Nobody can reach in and mess with the
rest.
:::

The module pattern gives **encapsulation**: private state plus a public API.

```js
// Old-school: IIFE (immediately invoked function expression) + closure
const counterModule = (function () {
  let count = 0;                       // private
  function log() { console.log('count is', count); }
  return {
    increment() { count++; log(); },
    get value() { return count; },
  };
})();

counterModule.increment();   // → count is 1
counterModule.count;         // → undefined (private)
```

```js
// Modern: ES modules — files are modules; only exports are public
// counter.js
let count = 0;
export function increment() { return ++count; }
export const getCount = () => count;
```

:::concept ES modules are singletons with live bindings
An ES module is evaluated **once**, no matter how many files import it; every importer shares
the same instance. Imports are **live bindings**: if the module changes an exported `let`, the
importers see the new value. That's why module-level state is effectively global for your app.
:::

**In React/Redux:** every component file is a module. Redux Toolkit's `createSlice` returns
`{ reducer, actions }` that you export from a "slice module", keeping internals private.

### Singleton

:::eli10 The school principal
A school has exactly **one** principal. Whoever asks "who's the principal?" gets the same person.
A singleton is an object that exists only once in the whole app.
:::

```js
class Logger {
  static #instance = null;
  #lines = [];

  constructor() {
    if (Logger.#instance) return Logger.#instance;  // always return the same object
    Logger.#instance = this;
  }

  log(msg) { this.#lines.push(msg); }
  get count() { return this.#lines.length; }
}

const a = new Logger();
const b = new Logger();
console.log(a === b); // → true
```

In JavaScript, the simplest singleton is just a module export:

```js
// api-client.js
class ApiClient { /* ... */ }
export const apiClient = new ApiClient(); // one instance for every importer
```

:::warning Singletons are global state in disguise
They make testing harder (state leaks between tests) and hide dependencies. Prefer passing
dependencies in (dependency injection / React context). In server rendering, a module singleton
is shared across **all users' requests** — never keep per-user data in one.
:::

**In React/Redux:** the Redux **store** is typically one per app; `QueryClient` in TanStack
Query is created once. Next.js docs warn to create the store per request on the server for that
reason.

### Factory

:::eli10 A toy factory
You tell the toy factory "I want a car" or "I want a plane", and it hands you a finished toy. You
don't need to know how each one is assembled.
:::

A **factory** is a function that creates and returns objects, hiding which concrete type or
setup is used.

```js
function createNotifier(channel, config) {
  switch (channel) {
    case 'email':
      return { send: (msg) => console.log(`Email to ${config.to}: ${msg}`) };
    case 'sms':
      return { send: (msg) => console.log(`SMS to ${config.phone}: ${msg}`) };
    case 'slack':
      return { send: (msg) => console.log(`Slack #${config.room}: ${msg}`) };
    default:
      throw new Error(`Unknown channel ${channel}`);
  }
}

createNotifier('sms', { phone: '+91...' }).send('Your OTP is 1234');
```

A **factory function** is also JavaScript's lightweight alternative to classes — closures
give privacy:

```js
function createCounter(start = 0) {
  let value = start;
  return {
    inc: () => ++value,
    get value() { return value; },
  };
}
```

**In React/Redux:** `React.createElement` is a factory. `createSlice`, `createAsyncThunk`,
`createSelector`, `createApi` (RTK Query) and `createBrowserRouter` are all factories. Action
creators (`addTodo(text)` → `{ type, payload }`) are factories for action objects.

### Builder

:::eli10 Ordering a custom burger
Instead of shouting one huge order at once, you build it step by step: "bun… beef patty… add
cheese… no onions… done!" Each step is clear, and you can skip the ones you don't need.
:::

A **builder** constructs a complex object step by step, often with a chainable (fluent) API,
ending in `build()`.

```js
class RequestBuilder {
  #url = '';
  #method = 'GET';
  #headers = {};
  #query = new URLSearchParams();
  #body;

  url(u) { this.#url = u; return this; }
  method(m) { this.#method = m; return this; }
  header(k, v) { this.#headers[k] = v; return this; }
  query(k, v) { this.#query.append(k, v); return this; }
  json(data) {
    this.#body = JSON.stringify(data);
    return this.header('Content-Type', 'application/json');
  }
  build() {
    if (!this.#url) throw new Error('url is required');
    const qs = this.#query.size ? `?${this.#query}` : '';
    return new Request(this.#url + qs, {
      method: this.#method,
      headers: this.#headers,
      body: this.#body,
    });
  }
}

const req = new RequestBuilder()
  .url('https://api.example.com/todos')
  .method('POST')
  .header('Authorization', 'Bearer token')
  .json({ title: 'Learn builders' })
  .build();
```

**In React/Redux:** RTK's `createReducer` and `extraReducers` use a builder:
`builder.addCase(fetchTodos.fulfilled, ...).addMatcher(...)`. Query builders (Knex, Prisma),
`yup`/`zod` schemas (`z.string().min(3).email()`) are builders too.

## Structural Patterns

### Decorator

:::eli10 Putting a phone in a case
A phone case adds a stand and protection without changing the phone. Take the case off, and the
phone is the same. A decorator wraps a function or object to add behaviour without changing the
original.
:::

In JavaScript, a decorator is usually a **higher-order function**:

```js
function withLogging(fn) {
  return function (...args) {
    console.log(`→ ${fn.name}(${args.join(', ')})`);
    const result = fn.apply(this, args);
    console.log(`← ${result}`);
    return result;
  };
}

function withTiming(fn) {
  return async function (...args) {
    const t0 = performance.now();
    try {
      return await fn.apply(this, args);
    } finally {
      console.log(`${fn.name} took ${(performance.now() - t0).toFixed(1)} ms`);
    }
  };
}

const add = (a, b) => a + b;
const loggedAdd = withLogging(add);
loggedAdd(2, 3); // → "→ add(2, 3)", "← 5"
```

`debounce`, `throttle`, `memoize` and `once` from the previous chapter are all decorators.

:::note Decorator syntax (`@decorator`)
TC39 decorators (`@logged method() {}`) reached Stage 3 and are supported by TypeScript 5+ and
Babel, but as of late 2026 they are not yet shipped natively in all browsers. Frameworks such as
Angular and Lit use them via compilers. The higher-order-function form works everywhere.
:::

**In React/Redux:** **Higher-Order Components** (`withRouter(Component)`, `connect(...)(Component)`)
are decorators for components. Redux **middleware** decorates `dispatch`. Custom hooks are the
modern replacement for most HOCs.

### Proxy

:::eli10 A receptionist who screens calls
You don't talk to the CEO directly; the receptionist answers first. They can block calls, log
them, or pass them through. A proxy is a stand-in that controls access to the real object.
:::

JavaScript has a built-in `Proxy` that intercepts operations (get, set, delete, has, function
calls) with **traps**:

```js
function createValidatedUser(target) {
  return new Proxy(target, {
    set(obj, prop, value) {
      if (prop === 'age' && (!Number.isInteger(value) || value < 0)) {
        throw new TypeError('age must be a non-negative integer');
      }
      obj[prop] = value;
      return true;                         // signal success
    },
    get(obj, prop) {
      if (!(prop in obj)) console.warn(`Reading unknown property "${String(prop)}"`);
      return Reflect.get(obj, prop);
    },
  });
}

const user = createValidatedUser({ name: 'Asha', age: 30 });
user.age = 31;          // fine
user.age = -5;          // TypeError: age must be a non-negative integer
user.nmae;              // warns: Reading unknown property "nmae"
```

Reactive state with a proxy (the core idea of Vue 3 and MobX):

```js
function reactive(obj, onChange) {
  return new Proxy(obj, {
    set(target, key, value) {
      const old = target[key];
      const ok = Reflect.set(target, key, value);
      if (old !== value) onChange(key, value);
      return ok;
    },
  });
}

const state = reactive({ count: 0 }, (k, v) => console.log(`${k} → ${v}`));
state.count++; // → count → 1
```

**In React/Redux:** **Immer** (inside Redux Toolkit's `createSlice`) gives you a proxy "draft"
so you can write `state.todos.push(todo)` while it records changes and produces a new immutable
state. Caching proxies (a function that wraps an API client and serves from cache) are the
pattern without the `Proxy` object.

### Adapter

:::eli10 A travel plug adapter
Your charger has a UK plug, the wall socket is Indian. The adapter doesn't change the charger or
the wall — it just makes them fit together.
:::

An **adapter** converts one interface into another that your code expects.

```js
// Your app expects: { id, fullName, avatarUrl }
// The legacy API returns: { user_id, first_name, last_name, profile: { img } }

function adaptLegacyUser(raw) {
  return {
    id: String(raw.user_id),
    fullName: `${raw.first_name} ${raw.last_name}`.trim(),
    avatarUrl: raw.profile?.img ?? '/default-avatar.png',
  };
}

const users = (await fetchJson('/legacy/users')).map(adaptLegacyUser);
```

Another common adapter: wrapping a callback API into promises (`promisify` from Chapter 1), or
making `localStorage` and IndexedDB look like the same async `storage.get/set` interface.

**In React/Redux:** RTK Query's `transformResponse` is an adapter hook; `createEntityAdapter`
adapts arrays to a normalised `{ ids, entities }` shape. Wrapping a non-React widget (a jQuery
date picker, a chart library) in a React component is an adapter too.

### Facade

:::eli10 The TV remote
A TV has hundreds of circuits, but the remote gives you a few simple buttons: power, volume,
channel. A facade is a simple front for a complicated system.
:::

```js
// Complex subsystems
const auth = { getToken: () => sessionStorage.getItem('token') };
const cache = new Map();
const telemetry = { track: (e, d) => console.debug('[track]', e, d) };

// Facade: one simple API for the rest of the app
export const api = {
  async get(path) {
    if (cache.has(path)) return cache.get(path);
    const res = await fetch(`/api${path}`, {
      headers: { Authorization: `Bearer ${auth.getToken()}` },
    });
    if (!res.ok) {
      telemetry.track('api_error', { path, status: res.status });
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    cache.set(path, data);
    return data;
  },
};

// Components just call: await api.get('/todos')
```

**In React/Redux:** custom hooks are facades: `useAuth()` hides tokens, refresh logic and
context; `useQuery` hides caching, retries and de-duplication. Redux Toolkit itself is a facade
over Redux, Immer, Reselect and thunk setup (`configureStore`).

## Behavioural Patterns

### Observer

:::eli10 Subscribing to a YouTube channel
You subscribe to a channel. When a new video is uploaded, **the channel** notifies every
subscriber directly. The channel keeps the list of subscribers.
:::

The **subject** keeps a list of **observers** and notifies them when its state changes.

```js
class Observable {
  #observers = new Set();
  subscribe(fn) {
    this.#observers.add(fn);
    return () => this.#observers.delete(fn);   // unsubscribe
  }
  notify(data) {
    this.#observers.forEach((fn) => fn(data));
  }
}

class TemperatureSensor extends Observable {
  #celsius = 20;
  set celsius(value) {
    this.#celsius = value;
    this.notify(value);                         // tell everyone
  }
}

const sensor = new TemperatureSensor();
const stop = sensor.subscribe((t) => console.log('display:', t));
sensor.subscribe((t) => { if (t > 30) console.log('alarm!'); });
sensor.celsius = 35; // → display: 35, alarm!
stop();
```

**In React/Redux:** the Redux store is an observable: `store.subscribe(listener)`.
`react-redux` subscribes components via `useSyncExternalStore`. DOM `addEventListener`,
`IntersectionObserver` and RxJS are observers too.

### Pub/Sub — and how it differs from Observer

:::eli10 A newspaper stand instead of the author's house
In pub/sub, writers don't know their readers. Writers drop articles at a **newspaper stand**
(the event bus) under a topic. Readers tell the stand which topics they want. The writer and
reader never meet.
:::

```js
const bus = {
  topics: new Map(),
  subscribe(topic, fn) {
    if (!this.topics.has(topic)) this.topics.set(topic, new Set());
    this.topics.get(topic).add(fn);
    return () => this.topics.get(topic)?.delete(fn);
  },
  publish(topic, payload) {
    this.topics.get(topic)?.forEach((fn) => fn(payload));
  },
};

// Cart module (publisher) doesn't know who listens
bus.publish('cart:item-added', { id: 42 });

// Header badge and analytics (subscribers) don't know who published
bus.subscribe('cart:item-added', () => badge.increment());
bus.subscribe('cart:item-added', (item) => analytics.track('add_to_cart', item));
```

| Aspect              | Observer                         | Pub/Sub                              |
|---------------------|----------------------------------|--------------------------------------|
| Who knows whom      | Subject knows its observers      | Neither knows the other              |
| Middleman           | None                             | An event bus / broker / channel      |
| Filtering           | Subscribe to one subject         | Subscribe to **topics**              |
| Coupling            | Looser than direct calls         | Loosest                              |
| Examples            | `store.subscribe`, DOM listeners | `BroadcastChannel`, message brokers, micro-frontend event buses |

:::warning Pub/sub can become spaghetti
Because nobody knows who listens, it's easy to lose track of the flow ("who fires this event?").
Keep topic names in one constants file, type the payloads (TypeScript), and avoid using a global
bus for things that should be explicit props or state.
:::

**In React/Redux:** Redux **actions** are pub/sub-like: a component dispatches
`{ type: 'cart/itemAdded' }` without knowing which reducers respond, and many slices can react
to the same action (`extraReducers`). RTK's `createListenerMiddleware` is literally "subscribe
to action types".

### Strategy

:::eli10 Choosing how to get to school
You can walk, cycle or take the bus. The goal is the same (get to school); the **way** changes
depending on the weather. A strategy is a swappable way of doing one job.
:::

```js
const shippingStrategies = {
  standard: (order) => 50,
  express: (order) => 150 + order.weightKg * 10,
  free: () => 0,
};

function shippingCost(order, strategyName) {
  const strategy = shippingStrategies[strategyName];
  if (!strategy) throw new Error(`Unknown strategy ${strategyName}`);
  return strategy(order);
}

shippingCost({ weightKg: 2 }, 'express'); // → 170
```

The strategy object replaces a growing `if/else` or `switch`. Adding a new option means adding a
key — no edits to `shippingCost` (open/closed principle).

```js
// Strategies passed as functions: sorting
const byPrice = (a, b) => a.price - b.price;
const byRating = (a, b) => b.rating - a.rating;
products.toSorted(sortMode === 'price' ? byPrice : byRating);
```

**In React/Redux:** a **reducer** is a strategy table keyed by action type. Passing
`renderItem`, `compare` or `validate` functions as props is the strategy pattern. Auth
strategies (password, OAuth, magic link) and form validation schemas often use it too.

### Mediator

:::eli10 The air traffic controller
Planes don't radio each other directly — that would be chaos with 50 planes. They all talk to
the control tower, and the tower coordinates. A mediator is the one place that coordinates many
parts.
:::

```js
// Without a mediator, each widget would reference every other widget.
function createCheckoutMediator({ cart, coupon, summary, payButton }) {
  function recalc() {
    const subtotal = cart.subtotal();
    const discount = coupon.discountFor(subtotal);
    summary.show({ subtotal, discount, total: subtotal - discount });
    payButton.setEnabled(subtotal > 0);
  }
  cart.onChange(recalc);
  coupon.onChange(recalc);
  recalc();
}
```

The widgets only know the mediator's callbacks, not each other.

**In React/Redux:** a **parent component** that holds state and passes callbacks to children
(lifting state up) is a mediator. The Redux store plus reducers mediate between all components.
In micro-frontends, the **shell app** often mediates between independently deployed apps.

### Command (with undo/redo)

:::eli10 A list of instructions you can rewind
Instead of doing things directly, you write each action on a card: "move box left", "paint it
red". Because each card says how to **do** and **undo** itself, you can rewind and replay.
:::

A **command** packages a request as an object with `execute` (and often `undo`):

```js
function createEditor() {
  let text = '';
  const undoStack = [];
  const redoStack = [];

  const commands = {
    insert: (value) => ({
      execute() { text += value; },
      undo() { text = text.slice(0, -value.length); },
    }),
    clear: () => {
      let previous;
      return {
        execute() { previous = text; text = ''; },
        undo() { text = previous; },
      };
    },
  };

  return {
    run(name, ...args) {
      const cmd = commands[name](...args);
      cmd.execute();
      undoStack.push(cmd);
      redoStack.length = 0;          // new action clears the redo history
    },
    undo() {
      const cmd = undoStack.pop();
      if (!cmd) return;
      cmd.undo();
      redoStack.push(cmd);
    },
    redo() {
      const cmd = redoStack.pop();
      if (!cmd) return;
      cmd.execute();
      undoStack.push(cmd);
    },
    get text() { return text; },
  };
}

const ed = createEditor();
ed.run('insert', 'Hello');
ed.run('insert', ' World');
ed.undo();          // text → "Hello"
ed.redo();          // text → "Hello World"
ed.run('clear');    // text → ""
ed.undo();          // text → "Hello World"
```

:::concept Redux actions are commands
A Redux action `{ type: 'todos/added', payload }` is a serialisable command object. Because
reducers are pure, you can replay any sequence of actions to rebuild state — that's how Redux
DevTools time-travel works. Undo in Redux is often done by keeping `past`, `present`, `future`
snapshots (the `redux-undo` pattern) instead of writing `undo()` methods.
:::

### Iterator

:::eli10 A PEZ dispenser
You don't need to know how candies are stacked inside. You just press and get the next one,
until it's empty. An iterator gives you "the next item" without exposing how the collection is
stored.
:::

JavaScript builds the iterator pattern into the language (Volume 2 covered the protocol): any
object with `[Symbol.iterator]()` works with `for...of`, spread and destructuring.

```js
class Playlist {
  #songs = [];
  add(song) { this.#songs.push(song); return this; }
  *[Symbol.iterator]() {               // generator = easiest iterator
    for (const song of this.#songs) yield song;
  }
  *shuffled() {
    const copy = [...this.#songs];
    while (copy.length) {
      const i = Math.floor(Math.random() * copy.length);
      yield copy.splice(i, 1)[0];
    }
  }
}

const list = new Playlist().add('Song A').add('Song B').add('Song C');
for (const song of list) console.log(song);      // in order
console.log([...list.shuffled()]);              // random order, same API
```

ES2025 **iterator helpers** make iterators lazy and chainable:

```js
function* naturals() { let n = 1; while (true) yield n++; }
naturals().filter((n) => n % 2 === 0).map((n) => n * n).take(3).toArray();
// → [4, 16, 36]  (works on an infinite sequence because it's lazy)
```

**In React/Redux:** rendering lists with `items.map(...)` consumes iterables; Redux-Saga is
built on generators (iterators that yield effects); async iterators power streaming responses
(`for await` over a `ReadableStream`, server-sent AI token streams).

## Patterns Cheat Sheet

| Pattern   | One-line idea                                   | In React / Redux                       |
|-----------|-------------------------------------------------|----------------------------------------|
| Module    | Private state, public exports                   | Component files, slice files           |
| Singleton | Exactly one instance                            | The store, `QueryClient`               |
| Factory   | Function that creates objects                   | `createSlice`, action creators         |
| Builder   | Step-by-step construction                       | `extraReducers` builder                |
| Decorator | Wrap to add behaviour                           | HOCs, middleware                       |
| Proxy     | Stand-in controlling access                     | Immer drafts                           |
| Adapter   | Convert one interface to another                | `createEntityAdapter`, API mappers     |
| Facade    | Simple front for a complex system               | Custom hooks, `configureStore`         |
| Observer  | Subject notifies its subscribers                | `store.subscribe`, `useSyncExternalStore` |
| Pub/Sub   | Topics via a middleman, publishers anonymous    | Actions + listener middleware          |
| Strategy  | Swap the algorithm                              | Reducers, render props                 |
| Mediator  | Central coordinator                             | Parent component, store                |
| Command   | Request as an object, undoable                  | Actions, time-travel                   |
| Iterator  | Sequential access, hidden structure             | Generators, sagas, streams             |

## Practice

:::question Q1. What is the difference between Observer and Pub/Sub?
**Answer:** In Observer, the subject holds direct references to its observers and notifies them
itself. In Pub/Sub, publishers and subscribers don't know each other; a broker/event bus routes
messages by topic. Pub/Sub is more decoupled but harder to trace.
:::

:::question Q2. Why are ES modules effectively singletons?
**Answer:** A module is evaluated once per realm and cached; every `import` of it receives the
same module instance and the same exported bindings. Module-level state is therefore shared by
the whole app.
:::

:::question Q3. Why are singletons risky in server-side rendering?
**Answer:** On the server, one Node.js process handles many users' requests. A module-level
singleton (e.g. a store) would share data between users, leaking information and causing wrong
renders. Create per-request instances on the server.
:::

:::question Q4. Which pattern does Redux middleware implement, and why?
**Answer:** Decorator (also described as a chain of responsibility). Each middleware wraps
`dispatch` to add behaviour — logging, async thunks, analytics — and passes the action along
via `next(action)`, without changing the store itself.
:::

:::question Q5. How is a reducer an example of the Strategy pattern?
**Answer:** The reducer maps each action type to a specific state-update algorithm. Choosing the
algorithm by key (instead of a long `if` chain) and adding new cases without changing callers is
exactly Strategy. `createSlice` builds that lookup table for you.
:::

:::question Q6. What makes Redux actions "commands"?
**Answer:** They are plain, serialisable objects that describe a request. They can be logged,
queued, sent over the network and replayed in order to reproduce state, which enables
time-travel debugging and undo/redo.
:::

:::question Q7. When is a design pattern a bad idea?
**Answer:** When it adds indirection without solving a real problem — a factory for one type, a
singleton class instead of a module export, a global event bus instead of passing props. Prefer
the simplest code that works and introduce a pattern when the pain appears.
:::

:::exercise Build an observable store (mini Redux)
Write `createStore(reducer, initialState)` with `getState`, `dispatch(action)` and
`subscribe(listener)` returning an unsubscribe function.

**Solution**

```js
function createStore(reducer, initialState) {
  let state = initialState;
  const listeners = new Set();

  return {
    getState: () => state,
    dispatch(action) {
      state = reducer(state, action);         // strategy: reducer picks the update
      listeners.forEach((l) => l());          // observer: notify subscribers
      return action;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const counter = (state = 0, action) => {
  switch (action.type) {
    case 'inc': return state + 1;
    case 'dec': return state - 1;
    default: return state;
  }
};

const store = createStore(counter, 0);
const unsub = store.subscribe(() => console.log('state', store.getState()));
store.dispatch({ type: 'inc' }); // → state 1
store.dispatch({ type: 'inc' }); // → state 2
unsub();
store.dispatch({ type: 'dec' }); // (no log)
```

This 20-line store combines Observer (subscribe), Strategy (reducer) and Command (actions) —
the heart of Redux.
:::

:::exercise Add middleware (decorator) to the store
Write `applyMiddleware(store, ...middlewares)` where each middleware has the Redux signature
`(store) => (next) => (action) => ...`. Then write a logger and a thunk middleware.

**Solution**

```js
function applyMiddleware(store, ...middlewares) {
  let dispatch = () => { throw new Error('Dispatching while constructing middleware'); };
  const api = { getState: store.getState, dispatch: (a) => dispatch(a) };
  const chain = middlewares.map((mw) => mw(api));
  dispatch = chain.reduceRight((next, mw) => mw(next), store.dispatch);
  return { ...store, dispatch };
}

const logger = (api) => (next) => (action) => {
  console.log('prev', api.getState(), 'action', action.type ?? 'thunk');
  const result = next(action);
  console.log('next', api.getState());
  return result;
};

const thunk = (api) => (next) => (action) =>
  typeof action === 'function' ? action(api.dispatch, api.getState) : next(action);

const enhanced = applyMiddleware(createStore(counter, 0), thunk, logger);
enhanced.dispatch({ type: 'inc' });
enhanced.dispatch((dispatch) => setTimeout(() => dispatch({ type: 'inc' }), 100));
```

`reduceRight` wraps `store.dispatch` so that the first middleware is the outermost layer. The
`api.dispatch` indirection ensures thunks dispatch through the full chain.
:::

:::exercise Strategy-based form validation
Write `validate(values, rules)` where `rules` maps field names to arrays of strategy names like
`['required', 'email']`, each strategy returning an error message or `null`.

**Solution**

```js
const validators = {
  required: (v) => (v == null || String(v).trim() === '' ? 'Required' : null),
  email: (v) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v ?? '') ? null : 'Invalid email'),
  min8: (v) => (String(v ?? '').length >= 8 ? null : 'At least 8 characters'),
};

function validate(values, rules) {
  const errors = {};
  for (const [field, names] of Object.entries(rules)) {
    for (const name of names) {
      const message = validators[name](values[field]);
      if (message) {
        errors[field] = message;     // first failing rule wins
        break;
      }
    }
  }
  return errors;
}

validate(
  { email: 'asha@', password: '123' },
  { email: ['required', 'email'], password: ['required', 'min8'] }
);
// → { email: 'Invalid email', password: 'At least 8 characters' }
```

New rules are new keys in `validators`; `validate` never changes.
:::

:::remember
- Patterns are shared **vocabulary** for recurring problems; use them when they remove pain.
- JS simplifies many patterns: modules for privacy/singletons, functions for factories,
  strategies and decorators.
- **Observer**: subject notifies its subscribers. **Pub/Sub**: a broker routes topics between
  strangers.
- **Decorator** wraps to add behaviour (HOCs, middleware, `debounce`); **Proxy** intercepts
  access (Immer, Vue reactivity).
- **Adapter** converts interfaces; **Facade** simplifies them (custom hooks).
- **Strategy** swaps algorithms (reducers); **Command** turns requests into objects
  (actions → undo, time travel); **Mediator** centralises coordination (store, parent).
- Redux in one line: a **singleton observable store** updated by **command** objects through a
  **strategy** reducer, extended by **decorator** middleware.
:::
