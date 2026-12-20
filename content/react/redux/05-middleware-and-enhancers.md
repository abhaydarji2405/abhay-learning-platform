# Middleware and Enhancers

:::goals
- Understand what middleware is and where it sits between dispatch and the reducer
- Read the `store => next => action` signature without fear
- Write a logger, a crash reporter, the thunk middleware and an API middleware from scratch
- Implement `compose` and `applyMiddleware` yourself
- Know the difference between `next(action)` and `dispatch(action)` inside middleware
- Understand store enhancers and how middleware order changes behaviour
:::

## What middleware is

:::eli10 Airport security checkpoints
Before you get on a plane (the reducer), you walk through a line of checkpoints. The first
desk checks your ticket. The next one scans your bag. Another might say "this bag is too
heavy, go back and repack" or "you are a VIP, take this other door". Each checkpoint can look
at you, write something in a log, stop you, send you somewhere else, or wave you through to
the next desk. Middleware are those checkpoints. Every action walks through them, in order,
before it reaches the reducer.
:::

Reducers must be pure. But real apps need side effects: API calls, logging, analytics,
timers, websockets. **Middleware** is the extension point where those live. It wraps
`dispatch` so that code runs **between dispatching an action and the moment it reaches the
reducer**.

```mermaid
flowchart LR
  C["Component"] -->|"dispatch action"| M1["Middleware 1 thunk"]
  M1 -->|"next"| M2["Middleware 2 api"]
  M2 -->|"next"| M3["Middleware 3 logger"]
  M3 -->|"next"| R["Reducer"]
  R --> S["New state"]
```

A middleware can:

- **Look** at every action (logging, analytics).
- **Change** an action before passing it on (add a timestamp to `meta`).
- **Stop** an action (do not call `next`).
- **Delay** an action (call `next` later).
- **Dispatch other actions** (start an API call, then dispatch success/failure).
- **Return a value** to whoever called `dispatch` (thunks return Promises this way).
- **Accept things that are not actions**, like functions or Promises, and turn them into
  real actions.

## The signature: store => next => action

```js
const myMiddleware = storeAPI => next => action => {
  // 1. code before the action reaches the reducer
  const result = next(action); // 2. hand the action to the next checkpoint
  // 3. code after the reducer has run (state is updated)
  return result;
};
```

Three nested functions look scary. Each layer exists for a reason:

| Layer | Called | Receives | Why |
|-------|--------|----------|-----|
| `storeAPI =>` | once, when the store is created | `{ getState, dispatch }` | lets you read state and dispatch |
| `next =>` | once, when the chain is built | the next middleware's dispatch | lets you pass the action along |
| `action =>` | on every dispatch | the dispatched value | your actual logic |

:::eli10 Why three arrows?
Think of setting up a checkpoint desk. First you are told which airport you work at (store).
Then you are told which desk is after yours (next). After that, all day long, travellers
(actions) arrive one at a time. Setup happens twice; work happens many times.
:::

The same thing without arrow functions:

```js
function myMiddleware(storeAPI) {
  return function wrapDispatch(next) {
    return function handleAction(action) {
      return next(action);
    };
  };
}
```

:::concept Currying lets the chain be built once
Splitting the function in three means the expensive wiring (which store, which next) happens
once at startup. On each dispatch, only the innermost function runs. It also lets
`applyMiddleware` give every middleware the same `storeAPI` but a different `next`.
:::

## Middleware 1: a logger

```js
export const logger = storeAPI => next => action => {
  console.group(action.type);
  console.log('prev state', storeAPI.getState());
  console.log('action', action);
  const result = next(action); // reducer runs inside here
  console.log('next state', storeAPI.getState());
  console.groupEnd();
  return result;
};
```

```text
▾ todos/added
    prev state { todos: [] }
    action     { type: 'todos/added', payload: { id: 't1', text: 'Milk' } }
    next state { todos: [ { id: 't1', text: 'Milk' } ] }
```

Because `next(action)` runs the rest of the chain **and the reducer** synchronously, the line
after it sees the updated state.

## Middleware 2: a crash reporter

```js
export const crashReporter = storeAPI => next => action => {
  try {
    return next(action);
  } catch (err) {
    console.error('Reducer or middleware crashed', err);
    reportError?.(err); // send to your error service (e.g. Sentry.captureException)
    // Attach context so the bug is reproducible:
    sendToMonitoring({ action, state: storeAPI.getState(), message: err.message });
    throw err; // rethrow so the app's error handling still sees it
  }
};

function sendToMonitoring(payload) {
  navigator.sendBeacon?.('/monitoring', JSON.stringify(payload));
}
```

:::tip Why this works so well with Redux
Because actions and state are serializable, an error report can include the exact action and
the state at that moment. Some teams send the last 50 actions with every crash, then replay
them in DevTools to reproduce the bug on their machine.
:::

## Middleware 3: thunk (it is about 10 lines)

:::eli10 A thunk is a "do this later" note with instructions
Normally you hand the checkpoint a boarding pass (an action object). With thunk, you can
instead hand over a little robot (a function). The thunk desk does not send the robot to the
plane. It switches the robot on and gives it a walkie-talkie (dispatch) and a window to look
through (getState). The robot can then go and fetch data and send real boarding passes
whenever it is ready.
:::

A **thunk** is a function that delays work. The thunk middleware lets you dispatch a
**function** instead of an object. The middleware calls that function with `dispatch` and
`getState`.

```js
function createThunkMiddleware(extraArgument) {
  return ({ dispatch, getState }) => next => action => {
    if (typeof action === 'function') {
      return action(dispatch, getState, extraArgument); // run it; do NOT call next
    }
    return next(action); // ordinary action: pass along
  };
}

export const thunk = createThunkMiddleware();
export const withExtraArgument = createThunkMiddleware;
```

That is the real implementation of `redux-thunk` (version 3 uses named exports:
`import { thunk, withExtraArgument } from 'redux-thunk'`).

```js
// A thunk action creator
export const fetchTodos = () => async (dispatch, getState) => {
  if (getState().todos.status === 'loading') return; // avoid double fetch
  dispatch({ type: 'todos/fetchStarted' });
  try {
    const res = await fetch('/api/todos');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    dispatch({ type: 'todos/fetchSucceeded', payload: data });
  } catch (err) {
    dispatch({ type: 'todos/fetchFailed', error: true, payload: err.message });
  }
};

// Usage
store.dispatch(fetchTodos()).then(() => console.log('done'));
```

:::concept Why dispatch returns a Promise here
`dispatch` returns whatever the outermost middleware returns. The thunk middleware returns
the thunk's return value. An `async` function returns a Promise, so `dispatch(fetchTodos())`
returns a Promise you can await. Plain `store.dispatch(action)` without middleware returns
the action itself.
:::

## Middleware 4: an API middleware

Before `createAsyncThunk` and RTK Query, many teams wrote an "API middleware" that recognizes
special actions describing a request and handles the fetching in one place.

```js
// An action that describes a request instead of a result
const loadUser = id => ({
  type: 'api/request',
  payload: {
    url: `/api/users/${id}`,
    method: 'GET',
    onStart: 'user/loading',
    onSuccess: 'user/loaded',
    onError: 'user/failed',
  },
});

export const apiMiddleware = ({ dispatch, getState }) => next => async action => {
  if (action.type !== 'api/request') return next(action);

  next(action); // let it show in DevTools/logs
  const { url, method = 'GET', body, onStart, onSuccess, onError } = action.payload;

  if (onStart) dispatch({ type: onStart });
  try {
    const token = getState().auth?.token;
    const res = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    dispatch({ type: onSuccess, payload: data });
    return data;
  } catch (err) {
    dispatch({ type: onError, error: true, payload: err.message });
  }
};
```

:::note This pattern evolved into RTK Query
An API middleware centralizes headers, auth and error handling. RTK Query is the grown-up,
official version of this idea: it adds caching, de-duplication, invalidation and generated
hooks. You will rarely hand-write this today, but you will meet it in older codebases.
:::

## next versus dispatch inside middleware

This is a favourite topic for senior engineers. Both send an action onwards, but to
different places.

```mermaid
flowchart LR
  D["storeAPI.dispatch"] --> M1["thunk"]
  M1 --> M2["api"]
  M2 -->|"next"| M3["logger"]
  M3 --> R["reducer"]
  M2 -.->|"dispatch restarts at the top"| D
```

| Call | Where the action goes | Use when |
|------|-----------------------|----------|
| `next(action)` | To the **next** middleware in the chain | Passing the current action along |
| `storeAPI.dispatch(action)` | Back to the **start** of the chain | Dispatching a **new** action that other middleware should also see |

:::warning Infinite loop
```js
const bad = ({ dispatch }) => next => action => {
  dispatch(action); // sends the same action back to the top... forever
  return next(action);
};
```
Calling `dispatch` with the same action unconditionally loops forever. Only `dispatch` **new**
actions, and guard with a condition.
:::

## compose from scratch

`compose(f, g, h)` returns a function equivalent to `(...args) => f(g(h(...args)))`. It
runs right to left.

```js
export function compose(...funcs) {
  if (funcs.length === 0) return arg => arg;
  if (funcs.length === 1) return funcs[0];
  return funcs.reduce((a, b) => (...args) => a(b(...args)));
}

const add1 = x => x + 1;
const double = x => x * 2;
console.log(compose(add1, double)(5)); // → 11  (double first, then add1)
```

## applyMiddleware from scratch

```js
export function applyMiddleware(...middlewares) {
  return createStore => (reducer, preloadedState) => {
    const store = createStore(reducer, preloadedState);

    let dispatch = () => {
      throw new Error('Dispatching while constructing your middleware is not allowed.');
    };

    // Every middleware gets this API. Its dispatch always calls the FINAL dispatch.
    const storeAPI = {
      getState: store.getState,
      dispatch: (action, ...args) => dispatch(action, ...args),
    };

    const chain = middlewares.map(middleware => middleware(storeAPI));
    dispatch = compose(...chain)(store.dispatch);

    return { ...store, dispatch };
  };
}
```

How the chain is built for `applyMiddleware(thunk, api, logger)`:

```text
chain   = [thunkNext, apiNext, loggerNext]    (each is next => action => ...)
dispatch = thunkNext( apiNext( loggerNext( store.dispatch ) ) )

So:
  logger's next = store.dispatch   (the real reducer call)
  api's next    = logger's action handler
  thunk's next  = api's action handler
  dispatch(a)   = thunk's action handler → api → logger → reducer
```

:::concept Why storeAPI.dispatch is a wrapper
Notice `dispatch: (...args) => dispatch(...args)` instead of `dispatch: dispatch`. When the
middleware are created, `dispatch` is still the "throw" placeholder. The arrow function looks
up the variable **at call time**, so after the chain is built it calls the final, fully
wrapped dispatch. That is why a thunk's `dispatch` goes through all middleware again.
:::

Now use it with your `createStore` from the previous chapter (which accepts an enhancer as
its last argument):

```js
import { createStore } from './my-redux.js';

const store = createStore(rootReducer, applyMiddleware(thunk, apiMiddleware, logger));
store.dispatch(fetchTodos());
```

## Middleware order matters

Middleware run in the order you list them. Consider thunk and logger:

```js
applyMiddleware(thunk, logger)  // thunk first
```

- A function reaches thunk first, which runs it. Only the **plain actions** it dispatches
  reach the logger. Logs are clean.

```js
applyMiddleware(logger, thunk)  // logger first
```

- The logger sees the **function** too and logs `undefined` as its type. Noisy and confusing.

Rules of thumb:

1. **Middleware that transform non-actions** (thunk, promise, API) go **first**, so later
   middleware only see plain objects.
2. **Logging and DevTools-like** middleware go **last**, so they log what really reaches the
   reducer.
3. **Crash reporting** usually goes **near the start**, to wrap everything after it.
4. In Redux Toolkit, the listener middleware is usually **prepended** (`.prepend(...)`) so it
   sees actions before other custom middleware, and RTK Query's middleware is **concatenated**.

## Store enhancers

:::eli10 Upgrading the whole shop, not just the checkpoints
Middleware changes what happens at the counter when you hand in a note. An enhancer can rebuild
the whole shop: add a second door, put a camera on the vault, or change how the opening hours
work. Middleware is one kind of upgrade; enhancers are the general upgrade kit.
:::

A **store enhancer** wraps `createStore` itself:

```js
// Enhancer signature
const enhancer = createStore => (reducer, preloadedState) => {
  const store = createStore(reducer, preloadedState);
  return { ...store /* override anything you like */ };
};
```

`applyMiddleware` is just one enhancer (it overrides `dispatch`). Others include the Redux
DevTools extension and RTK's `autoBatchEnhancer`.

```js
// Enhancer that measures how long reducers take
const monitorReducers = createStore => (reducer, preloadedState) => {
  const timedReducer = (state, action) => {
    const start = performance.now();
    const next = reducer(state, action);
    const ms = performance.now() - start;
    if (ms > 4) console.warn(`Slow reducer: ${action.type} took ${ms.toFixed(1)}ms`);
    return next;
  };
  return createStore(timedReducer, preloadedState);
};

// Enhancer that counts subscriber notifications
const countNotifications = createStore => (...args) => {
  const store = createStore(...args);
  let count = 0;
  return {
    ...store,
    subscribe: listener => store.subscribe(() => { count++; listener(); }),
    getNotificationCount: () => count,
  };
};
```

Combine several enhancers with `compose`:

```js
const enhancer = compose(applyMiddleware(thunk, logger), monitorReducers);
const store = createStore(rootReducer, enhancer);
```

### The same in Redux Toolkit

```js
import { configureStore } from '@reduxjs/toolkit';

export const store = configureStore({
  reducer: rootReducer,
  middleware: getDefaultMiddleware =>
    getDefaultMiddleware({ thunk: { extraArgument: { api } } })
      .prepend(crashReporter)
      .concat(apiMiddleware, logger),
  enhancers: getDefaultEnhancers => getDefaultEnhancers().concat(monitorReducers),
});
```

:::warning RTK 2: middleware and enhancers must be callbacks
In Redux Toolkit 2, the `middleware` and `enhancers` options only accept a **callback**. The
old array form (`middleware: [thunk, logger]`) was removed. Always start from
`getDefaultMiddleware()` / `getDefaultEnhancers()` unless you really mean to drop the
defaults. Also, `applyMiddleware` is added for you; do not pass it in `enhancers`.
:::

:::note Typing middleware in Redux 5
In Redux 5 the `action` argument of a middleware is typed `unknown`, because any value
(functions, Promises) can be dispatched. Narrow it before reading `type`:
`if (isAction(action))` from `redux`, or `if (todoAdded.match(action))` with an RTK action
creator.
:::

## Real-world recipe: a websocket middleware

Live data (chat, prices, notifications) needs a long-lived connection. A socket object is
**not serializable**, so it must not live in state. Middleware is the perfect home: the
socket lives in the middleware's closure, and the outside world talks to it with actions.

```js
export const createSocketMiddleware = url => storeAPI => {
  let socket = null; // lives here, never in state

  return next => action => {
    switch (action.type) {
      case 'socket/connect':
        socket?.close();
        socket = new WebSocket(url);
        socket.onopen = () => storeAPI.dispatch({ type: 'socket/connected' });
        socket.onclose = () => storeAPI.dispatch({ type: 'socket/disconnected' });
        socket.onmessage = event =>
          storeAPI.dispatch({
            type: 'socket/messageReceived',
            payload: JSON.parse(event.data),
          });
        break;
      case 'socket/send':
        socket?.send(JSON.stringify(action.payload));
        break;
      case 'socket/disconnect':
        socket?.close();
        socket = null;
        break;
    }
    return next(action); // still let reducers and loggers see these actions
  };
};
```

```js
// A slice reacts to the socket events like any other action
function chatReducer(state = { connected: false, messages: [] }, action) {
  switch (action.type) {
    case 'socket/connected':
      return { ...state, connected: true };
    case 'socket/disconnected':
      return { ...state, connected: false };
    case 'socket/messageReceived':
      return { ...state, messages: [...state.messages, action.payload] };
    default:
      return state;
  }
}

// Component: dispatch({ type: 'socket/connect' }) on mount,
//            dispatch({ type: 'socket/disconnect' }) in the cleanup
```

:::concept Why this keeps the app predictable
Every message from the server becomes an action, so it appears in DevTools, can be replayed,
and is handled by pure reducers. The messy, stateful part (the connection) is isolated in
one middleware. This is the same principle behind RTK Query's `onCacheEntryAdded` streaming
and the listener middleware: side effects at the edges, pure logic in the middle.
:::

## Middleware you will meet in real codebases

| Middleware | What it does |
|------------|--------------|
| `redux-thunk` | Dispatch functions (included in RTK) |
| `redux-logger` | Pretty console logging of actions and state |
| `redux-saga` | Generator-based side effects (its own chapter) |
| `redux-observable` | RxJS-based side effects |
| `redux-promise-middleware` | Turns Promise payloads into pending/fulfilled/rejected |
| RTK listener middleware | React to actions with async effects (Async chapter) |
| RTK Query `api.middleware` | Cache lifetimes, polling, invalidation |
| Sentry Redux integration | Attaches actions and state to crash reports (usually an enhancer) |

## Practice

:::question Q1. Where does middleware sit in the Redux flow?
**Answer:** Between `dispatch` and the reducer. When you call `dispatch(action)`, the action
first passes through each middleware in order. The last middleware's `next` is the store's
original dispatch, which runs the reducer and notifies subscribers.
:::

:::question Q2. Explain each layer of store => next => action.
**Answer:** `store` (getState and dispatch) is passed once when the store is created. `next`
(the next middleware's handler, or the real dispatch for the last one) is passed once when the
chain is composed. `action` is passed on every dispatch. Currying means setup happens once
and per-action work stays small.
:::

:::question Q3. What is the difference between next(action) and dispatch(action) in middleware?
**Answer:** `next` passes the action to the next middleware in the chain. `dispatch` sends an
action back to the very start of the chain, so all middleware see it again. Use `next` for the
current action and `dispatch` for new actions; calling `dispatch` with the same action
unconditionally causes an infinite loop.
:::

:::question Q4. What does this print?
```js
const a = () => next => action => {
  console.log('a in'); next(action); console.log('a out');
};
const b = () => next => action => {
  console.log('b in'); next(action); console.log('b out');
};
const store = createStore(s => s, applyMiddleware(a, b));
store.dispatch({ type: 'x' });
```
**Answer:**
```text
a in
b in
b out
a out
```
Middleware wrap each other like onion layers. `a` calls into `b`, `b` calls the reducer, then
control returns outwards.
:::

:::question Q5. Why does dispatch(thunk) return a Promise but dispatch(action) return the action?
**Answer:** `dispatch` returns what the middleware chain returns. The thunk middleware returns
the thunk's return value (an `async` function returns a Promise). For plain actions, the last
step is the store's own dispatch, which returns the action object.
:::

:::question Q6. Why should thunk come before logger?
**Answer:** Thunk turns functions into plain actions. If thunk is first, the logger only sees
real actions that reach the reducer. If the logger is first, it logs functions (with no
`type`) as well, which is noisy and confusing.
:::

:::question Q7. What is a store enhancer and how is it different from middleware?
**Answer:** An enhancer wraps `createStore` and can override any store method (`dispatch`,
`subscribe`, `getState`) or wrap the reducer. Middleware only customize `dispatch`.
`applyMiddleware` is itself an enhancer. Examples: Redux DevTools, `autoBatchEnhancer`, a
reducer timing monitor.
:::

:::exercise Write a debounce middleware
Write middleware that debounces actions with `meta.debounce` (milliseconds): if the same
action type arrives again within the window, only the last one reaches the reducer.

**Solution**

```js
export const debounceMiddleware = () => {
  const timers = new Map();
  return next => action => {
    const ms = action?.meta?.debounce;
    if (!ms) return next(action);

    clearTimeout(timers.get(action.type));
    return new Promise(resolve => {
      timers.set(action.type, setTimeout(() => {
        timers.delete(action.type);
        resolve(next(action));
      }, ms));
    });
  };
};

store.dispatch({ type: 'search/changed', payload: 'r', meta: { debounce: 300 } });
store.dispatch({ type: 'search/changed', payload: 're', meta: { debounce: 300 } });
// Only { payload: 're' } reaches the reducer, 300ms later
```

Why it works: middleware can delay an action by calling `next` later. The timer map, created
once in the outer closure, remembers pending actions per type. (A Promise is returned so
callers can await it; the earlier Promise simply never resolves, which you could improve.)
:::

:::exercise Write a promise middleware
Write middleware so that `dispatch({ type: 'user/fetch', payload: promise })` dispatches
`user/fetch/pending`, then `user/fetch/fulfilled` or `user/fetch/rejected`.

**Solution**

```js
export const promiseMiddleware = ({ dispatch }) => next => action => {
  if (!(action?.payload instanceof Promise)) return next(action);

  const { type, payload, meta } = action;
  dispatch({ type: `${type}/pending`, meta });
  return payload.then(
    value => dispatch({ type: `${type}/fulfilled`, payload: value, meta }),
    error => dispatch({
      type: `${type}/rejected`, payload: error.message, error: true, meta,
    }),
  );
};

store.dispatch({ type: 'user/fetch', payload: fetch('/api/me').then(r => r.json()) });
```

Why it works: the middleware intercepts actions carrying a Promise and never passes the
Promise itself to the reducer (it is not serializable). It uses `dispatch`, not `next`, for
the new lifecycle actions so other middleware see them. This is the same pending/fulfilled/
rejected naming that `createAsyncThunk` uses.
:::

:::exercise Build an analytics middleware with an allow list
Write `createAnalytics(track, types)` that calls `track(type, payload)` after the reducer has
run, only for action types in `types`, and adds the new cart size for `cart/itemAdded`.

**Solution**

```js
export function createAnalytics(track, types) {
  const allowed = new Set(types);
  return storeAPI => next => action => {
    const result = next(action); // reducer runs first
    if (allowed.has(action?.type)) {
      const extra = action.type === 'cart/itemAdded'
        ? { cartSize: storeAPI.getState().cart.items.length }
        : {};
      track(action.type, { ...action.payload, ...extra });
    }
    return result;
  };
}

const analytics = createAnalytics(
  (name, data) => console.log('track', name, data),
  ['cart/itemAdded', 'checkout/completed'],
);
```

Why it works: code after `next(action)` sees the updated state, so the event can include the
new cart size. A `Set` gives O(1) lookups on every dispatch. In RTK you could also write this
with the listener middleware (Async chapter).
:::

:::remember
- Middleware wraps `dispatch`; it runs between dispatch and the reducer.
- Signature: `storeAPI => next => action => result`, set up once, called per action.
- Middleware can log, modify, stop, delay, dispatch new actions and return values.
- Thunk middleware is about 10 lines: if the action is a function, call it with
  `dispatch` and `getState`.
- `next` continues the chain; `storeAPI.dispatch` restarts it from the top.
- `compose(f, g)(x)` is `f(g(x))`; `applyMiddleware` composes middleware around the real
  dispatch.
- Order matters: transformers (thunk) first, loggers last.
- Enhancers wrap `createStore` itself; `applyMiddleware` is one of them. In RTK 2, use the
  `middleware` and `enhancers` callbacks.
:::
