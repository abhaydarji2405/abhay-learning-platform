# Redux-Saga and Redux-Observable

:::goals
- Compare the main side-effect models: thunks, listeners, sagas and observables
- Recap generator functions, the engine behind sagas
- Use the core saga effects: take, takeEvery, takeLatest, put, call, fork, select, race,
  all, cancel and delay
- Build a cancellable search saga and a start/stop polling saga
- Test sagas step by step and with `runSaga`
- Understand the Redux-Observable (RxJS) idea and when any of these tools still make sense
:::

## Side-effect models

:::eli10 Three ways to run errands
- **Thunk:** you hand a helper a to-do list and they do it right now.
- **Saga:** you hire a butler who stands by the door all day with a notebook of rules:
  "When a parcel arrives, sign for it. If a second parcel comes while you are signing, drop
  the first one." The butler waits, reacts, and can stop tasks halfway.
- **Observable:** you set up a conveyor belt with machines on it. Events roll along the
  belt; machines filter, delay and transform them, and finished actions drop off the end.
:::

| Model | Code style | Starts | Strength |
|-------|-----------|--------|----------|
| Thunk | `async` functions | When you dispatch it | Simple, imperative |
| Listener (RTK) | `async` effects | When an action matches | Reactive, cancellable, built in |
| Saga | Generator functions yielding effect objects | Long-running watchers | Complex workflows, cancellation, very testable |
| Observable | RxJS streams | Streams of actions | Time-based operators (debounce, switchMap) |

Sagas and observables were very popular from 2016 to 2020. Many large codebases still use
them, so you should be able to read, debug and extend them confidently.

## Generators recap

:::eli10 A storyteller who pauses
A generator is a storyteller who stops after each sentence and waits until you say "go on".
You can even whisper something back to them when you say "go on", and they will use it in
the next sentence.
:::

```js
function* conversation() {
  const name = yield 'What is your name?';   // pause, hand out a question
  const food = yield `Hi ${name}! Favourite food?`;
  return `${name} likes ${food}`;
}

const g = conversation();
console.log(g.next().value);         // → 'What is your name?'
console.log(g.next('Asha').value);   // → 'Hi Asha! Favourite food?'
console.log(g.next('mango'));        // → { value: 'Asha likes mango', done: true }
```

Key facts (see the JavaScript volumes for the full story):

- `function*` creates a generator; calling it returns an **iterator**, running nothing yet.
- `yield x` pauses and hands `x` out. `next(v)` resumes; `v` becomes the value of `yield`.
- `gen.throw(err)` resumes by throwing at the paused `yield`; `gen.return()` stops it (running
  `finally` blocks).

:::concept Why sagas use generators
In a saga, you `yield` **plain objects describing effects** ("call this function", "dispatch
this action"). The saga middleware performs the effect, then resumes your generator with the
result. Your code never actually calls the API itself. That is why sagas are easy to test
(compare the yielded objects) and easy to cancel (the middleware simply stops calling
`next`).
:::

## Setting up redux-saga with RTK

```bash
npm install redux-saga
```

```ts
// app/store.ts
import { configureStore } from '@reduxjs/toolkit';
import createSagaMiddleware from 'redux-saga';
import { rootReducer } from './rootReducer';
import { rootSaga } from './rootSaga';

const sagaMiddleware = createSagaMiddleware();

export const store = configureStore({
  reducer: rootReducer,
  // keeps thunk too; use gDM({ thunk: false }) to drop it
  middleware: gDM => gDM().concat(sagaMiddleware),
});

sagaMiddleware.run(rootSaga);
```

```ts
// app/rootSaga.ts
import { all } from 'redux-saga/effects';
import { searchSaga } from '../features/search/searchSaga';
import { pollingSaga } from '../features/notifications/pollingSaga';

export function* rootSaga() {
  yield all([searchSaga(), pollingSaga()]); // start all watchers in parallel
}
```

## The core effects

All effects come from `redux-saga/effects` and return plain objects.

| Effect | Blocking? | Meaning |
|--------|-----------|---------|
| `take(pattern)` | yes | wait for the next matching action; returns it |
| `put(action)` | no | dispatch an action |
| `call(fn, ...args)` | yes | call a function; wait if it returns a Promise or generator |
| `select(selector, ...args)` | no | read state with a selector |
| `fork(saga, ...args)` | no | start a child task attached to the parent |
| `spawn(saga, ...args)` | no | start a detached task (its errors do not bubble to the parent) |
| `cancel(task)` | no | cancel a forked task |
| `cancelled()` | no | inside `finally`, true if this task was cancelled |
| `race({ a, b })` | yes | run effects; first to finish wins, the rest are cancelled |
| `all([...])` | yes | run effects in parallel; wait for all |
| `delay(ms)` | yes | wait |
| `takeEvery(pattern, saga)` | no | fork `saga` for **every** matching action |
| `takeLatest(pattern, saga)` | no | fork for each action, **cancel** the previous one |
| `takeLeading(pattern, saga)` | no | ignore new actions while one is running |
| `debounce(ms, pattern, saga)` | no | run after `ms` of quiet |
| `throttle(ms, pattern, saga)` | no | at most once per `ms` |

```ts
import { call, put, select, takeEvery } from 'redux-saga/effects';
import { orderPlaced, orderSaved, orderFailed } from './ordersSlice';
import { selectCartItems } from '../cart/cartSlice';
import { api } from '../../services/apiClient';

function* placeOrder(action: ReturnType<typeof orderPlaced>) {
  try {
    const items: CartItem[] = yield select(selectCartItems);
    const order: Order = yield call(api.post, '/orders', { items, ...action.payload });
    yield put(orderSaved(order));
  } catch (err) {
    yield put(orderFailed((err as Error).message));
  }
}

export function* ordersSaga() {
  yield takeEvery(orderPlaced.type, placeOrder);
}
```

:::warning Use call(fn, args), not fn(args)
`yield api.post('/orders', data)` works at runtime (the middleware awaits the Promise) but
you lose testability and cancellation: the call already happened before the middleware saw
it. Always write `yield call(api.post, '/orders', data)`. To call a method that needs
`this`, use `call([obj, obj.method], ...args)`.
:::

### Writing takeEvery yourself

The helpers are built from `take` and `fork`. Seeing it makes them less magical.

```ts
function* myTakeEvery(pattern: string, worker: (a: any) => any) {
  while (true) {
    const action = yield take(pattern); // wait for the next one
    yield fork(worker, action);         // handle it without blocking the loop
  }
}

function* myTakeLatest(pattern: string, worker: (a: any) => any) {
  let lastTask;
  while (true) {
    const action = yield take(pattern);
    if (lastTask) yield cancel(lastTask); // cancel the previous run
    lastTask = yield fork(worker, action);
  }
}
```

## Example: search with debounce and cancellation

```ts
// features/search/searchSaga.ts
import { call, cancelled, delay, put, takeLatest } from 'redux-saga/effects';
import {
  queryChanged, resultsReceived, searchFailed, searchStarted,
} from './searchSlice';

async function searchApi(q: string, signal: AbortSignal) {
  const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function* handleSearch(action: ReturnType<typeof queryChanged>) {
  const q = action.payload.trim();
  if (q.length < 2) return;

  yield delay(300); // debounce: takeLatest cancels us here if another key is pressed

  const controller = new AbortController();
  try {
    yield put(searchStarted());
    const results: Result[] = yield call(searchApi, q, controller.signal);
    yield put(resultsReceived(results));
  } catch (err) {
    yield put(searchFailed((err as Error).message));
  } finally {
    if (yield cancelled()) controller.abort(); // stop the network request too
  }
}

export function* searchSaga() {
  yield takeLatest(queryChanged.type, handleSearch);
}
```

```text
'r'   → task 1 starts, waits in delay(300)
're'  → takeLatest cancels task 1 (its finally runs), task 2 starts
'red' → cancels task 2, task 3 starts
300ms → task 3 calls the API
If the user types again while task 3 is fetching, it is cancelled and the
finally block aborts the fetch.
```

:::concept How cancellation works in sagas
Cancelling a task makes the middleware stop resuming the generator and instead call
`gen.return()`, which jumps into `finally`. Child tasks (`fork`) are cancelled too.
`cancelled()` tells you inside `finally` whether you got there by cancellation. Compare the
listener middleware: there, cancellation aborts an `AbortSignal` and the helpers throw.
:::

## Example: start/stop polling with race

```ts
// features/notifications/pollingSaga.ts
import { call, delay, put, race, take } from 'redux-saga/effects';
import {
  pollingStarted, pollingStopped, notificationsReceived, notificationsFailed,
} from './notificationsSlice';

function* poll() {
  while (true) {
    try {
      const data: Notification[] = yield call(fetchJson, '/api/notifications');
      yield put(notificationsReceived(data));
    } catch (err) {
      yield put(notificationsFailed((err as Error).message));
    }
    yield delay(10_000);
  }
}

export function* pollingSaga() {
  while (true) {
    yield take(pollingStarted.type);
    // Run poll() until a stop action arrives; race cancels the loser (poll)
    yield race({
      task: call(poll),
      stop: take(pollingStopped.type),
    });
  }
}

async function fetchJson(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}
```

```mermaid
sequenceDiagram
  participant UI
  participant Saga as pollingSaga
  participant API
  UI->>Saga: pollingStarted
  loop every 10s until stopped
    Saga->>API: GET notifications
    API-->>Saga: data
    Saga->>UI: put notificationsReceived
  end
  UI->>Saga: pollingStopped
  Saga->>Saga: race cancels poll task
```

### Parallel work with all, and timeouts with race

```ts
function* loadDashboard() {
  // Parallel: both requests at once; wait for both
  const [user, stats]: [User, Stats] = yield all([
    call(fetchJson, '/api/me'),
    call(fetchJson, '/api/stats'),
  ]);

  // Timeout: whichever finishes first
  const { report, timeout } = yield race({
    report: call(fetchJson, '/api/report'),
    timeout: delay(5000),
  });
  if (timeout) yield put(toastShown('Report is taking long; showing partial data'));
}
```

:::note Channels for websockets and queues
`eventChannel` turns callbacks (websocket messages, DOM events) into something a saga can
`take` from. `actionChannel` buffers actions so a saga can process them one at a time in
order. These are powerful for real-time apps.
:::

## Testing sagas

### Step-by-step (unit) testing

Because sagas yield plain effect objects, you can drive the generator by hand and compare
each step. No mocks needed.

```ts
import { call, delay, put } from 'redux-saga/effects';

test('handleSearch success path', () => {
  const gen = handleSearch(queryChanged('red'));

  expect(gen.next().value).toEqual(delay(300));
  expect(gen.next().value).toEqual(put(searchStarted()));

  const step = gen.next().value as any;
  expect(step.type).toBe('CALL');
  expect(step.payload.fn).toBe(searchApi);
  expect(step.payload.args[0]).toBe('red');

  const fake = [{ id: 1, name: 'Red mug' }];
  expect(gen.next(fake).value).toEqual(put(resultsReceived(fake))); // feed the result in
  gen.next(); // finally: yield cancelled()
  expect(gen.next(false).done).toBe(true);
});

test('handleSearch failure path', () => {
  const gen = handleSearch(queryChanged('red'));
  gen.next(); gen.next(); gen.next();                      // up to the call
  expect(gen.throw(new Error('boom')).value).toEqual(put(searchFailed('boom')));
});
```

### Integration testing with runSaga

Step tests are tied to the exact order of effects. Integration tests run the saga for real
and check what it dispatched.

```ts
import { runSaga } from 'redux-saga';

test('placeOrder dispatches orderSaved', async () => {
  const dispatched: unknown[] = [];
  vi.spyOn(api, 'post').mockResolvedValue({ id: 'o1' });

  await runSaga(
    {
      dispatch: action => dispatched.push(action),
      getState: () => ({ cart: { items: [{ id: 'p1', qty: 1 }] } }),
    },
    placeOrder,
    orderPlaced({ address: 'Pune' }),
  ).toPromise();

  expect(dispatched).toEqual([orderSaved({ id: 'o1' } as Order)]);
});
```

:::tip redux-saga-test-plan
The `redux-saga-test-plan` library adds `expectSaga(saga).provide([...]).put(action).run()`,
which mocks specific `call`s and asserts on puts without caring about effect order. It is the
most popular way to test sagas in large codebases.
:::

## Redux-Observable in brief

:::eli10 Conveyor belts for actions
Redux-Observable treats actions as a **stream**, like items on a conveyor belt. You build a
little machine (an **epic**) that takes the belt of actions in, does things like "wait until
nothing new for 300ms", "only keep the latest", "turn this into a fetch", and puts new
actions out at the other end.
:::

An **epic** is a function `(action$, state$) => action$`: it receives an Observable of every
action (after reducers ran) and returns an Observable of new actions to dispatch.

```ts
// features/search/searchEpic.ts
import { ofType, type Epic } from 'redux-observable';
import { debounceTime, filter, map, switchMap, catchError, of } from 'rxjs';
import { ajax } from 'rxjs/ajax';
import { queryChanged, resultsReceived, searchFailed } from './searchSlice';

export const searchEpic: Epic = action$ =>
  action$.pipe(
    filter(queryChanged.match),              // or ofType(queryChanged.type)
    map(action => action.payload.trim()),
    filter(q => q.length >= 2),
    debounceTime(300),                       // wait for a quiet moment
    switchMap(q =>                           // cancel the previous request on new input
      ajax.getJSON<Result[]>(`/api/search?q=${encodeURIComponent(q)}`).pipe(
        map(resultsReceived),
        catchError(err => of(searchFailed(err.message))),
      ),
    ),
  );
```

```ts
// app/store.ts
import { combineEpics, createEpicMiddleware } from 'redux-observable';

const epicMiddleware = createEpicMiddleware();
export const store = configureStore({
  reducer: rootReducer,
  middleware: gDM => gDM().concat(epicMiddleware),
});
epicMiddleware.run(combineEpics(searchEpic /*, otherEpics */));
```

:::concept switchMap is takeLatest
RxJS operators map neatly onto saga helpers: `switchMap` ≈ `takeLatest` (cancel previous),
`mergeMap` ≈ `takeEvery` (run all), `exhaustMap` ≈ `takeLeading` (ignore while busy),
`concatMap` ≈ queue with `actionChannel`, `debounceTime` ≈ `debounce`. Learning one model
makes the other easy to read.
:::

## When to use what today

```mermaid
flowchart TD
  A["Need side effect"] --> B["Is it data fetching or caching?"]
  B -->|"yes"| C["RTK Query"]
  B -->|"no"| D["Triggered by a component that wants a result?"]
  D -->|"yes"| E["Thunk or createAsyncThunk"]
  D -->|"no"| F["Reacting to actions or state changes?"]
  F -->|"yes"| G["Listener middleware"]
  F -->|"very complex long workflows"| H["Saga if already in the codebase"]
```

| Situation | Recommended today |
|-----------|-------------------|
| Fetching and caching server data | RTK Query |
| "Save this, then navigate" from a component | `createAsyncThunk` + `unwrap()` |
| Debounced search, autosave, analytics on actions | Listener middleware |
| Multi-step wizard flows waiting on several actions | Listener (`take`, `condition`) |
| Existing app with many sagas | Keep sagas; add new logic with listeners if simpler |
| Team fluent in RxJS, heavy event streams | Redux-Observable is fine |

:::tip Migrating a saga to a listener
`takeLatest(x, worker)` becomes a listener with `cancelActiveListeners()` at the start of its
effect. `takeEvery` is a plain listener. `take` inside a loop becomes `listenerApi.take`.
`race` with a timeout becomes `listenerApi.condition(predicate, timeoutMs)`. `select` becomes
`listenerApi.getState()`. `put` becomes `listenerApi.dispatch`.
:::

## Error handling and keeping watchers alive

Saga errors **bubble up** through attached (`fork`) tasks. An uncaught error in a worker
aborts its parent, which aborts **its** parent, up to the root saga. When the root saga dies,
every watcher stops and the app silently loses all its side effects.

```ts
// Dangerous: an error in any worker kills rootSaga and all other watchers
export function* rootSaga() {
  yield all([fork(searchSaga), fork(ordersSaga), fork(pollingSaga)]);
}

// Safer: each worker catches its own errors (as in the examples above),
// and the root restarts a watcher if it ever crashes
function* keepAlive(saga: () => Generator) {
  while (true) {
    try {
      yield call(saga);
      break; // finished normally
    } catch (err) {
      console.error('Saga crashed, restarting', err);
    }
  }
}

export function* safeRootSaga() {
  yield all([searchSaga, ordersSaga, pollingSaga].map(s => spawn(keepAlive, s)));
}
```

:::tip Catch in workers, not just at the root
Put `try/catch` around the body of every worker (`placeOrder`, `handleSearch`) and turn
errors into actions. The root-level restart is a safety net, not the main strategy.
:::

## eventChannel: turning a websocket into actions

```ts
import { END, eventChannel } from 'redux-saga';
import { call, put, take } from 'redux-saga/effects';

function createSocketChannel(socket: WebSocket) {
  return eventChannel<Message | typeof END>(emit => {
    socket.addEventListener('message', e => emit(JSON.parse(e.data)));
    socket.addEventListener('close', () => emit(END)); // END closes the channel
    return () => socket.close();                         // unsubscribe function
  });
}

export function* chatSaga() {
  const socket = new WebSocket('wss://chat.example.com');
  const channel: ReturnType<typeof createSocketChannel> =
    yield call(createSocketChannel, socket);
  try {
    while (true) {
      const message: Message = yield take(channel); // wait for the next message
      yield put(messageReceived(message));
    }
  } finally {
    channel.close(); // runs on END or when the saga is cancelled
  }
}
```

:::note emit rules
An `eventChannel` cannot emit `null` or `undefined`. Wrap such values in an object. Emitting
`END` terminates the channel; any saga blocked on `take(channel)` then finishes.
:::

## Practice

:::question Q1. Why are sagas easy to test?
**Answer:** A saga yields plain objects that describe effects (`call`, `put`, `select`)
instead of performing them. A test can step the generator, compare each yielded object with
the expected effect, and feed results or errors back in with `next(value)` or `throw(err)`.
No network mocking is needed for unit tests.
:::

:::question Q2. Difference between takeEvery, takeLatest and takeLeading?
**Answer:** `takeEvery` starts a worker for every matching action in parallel. `takeLatest`
starts a worker for each action but cancels the previous running worker. `takeLeading` runs
the first and ignores further matching actions until it finishes.
:::

:::question Q3. Difference between fork, spawn and call?
**Answer:** `call` is blocking: the saga waits for the result. `fork` is non-blocking and
creates an attached child: the parent waits for it to finish before completing, errors bubble
to the parent, and cancelling the parent cancels it. `spawn` is non-blocking and detached:
independent lifetime and errors.
:::

:::question Q4. What does this saga do when the user dispatches start, then stop after 25 seconds?
```ts
function* watch() {
  yield take('start');
  yield race({ a: call(poll), b: take('stop') }); // poll fetches every 10s
}
```
**Answer:** It waits for `start`, then polls immediately, at 10s and at 20s. At 25s the
`stop` action wins the race, so the `poll` task is cancelled. Since there is no outer loop,
the saga then ends and a second `start` would be ignored.
:::

:::question Q5. Why write yield call(api.get, url) instead of yield api.get(url)?
**Answer:** With `call`, the saga yields a description and the middleware performs the call,
so tests can compare effects without calling the API, and the middleware can cancel the task
while waiting. Calling directly runs the function immediately and only yields its Promise.
:::

:::question Q6. Which RxJS operator matches takeLatest, and why?
**Answer:** `switchMap`. For each new input it unsubscribes from the previous inner
Observable (cancelling the in-flight request) and switches to the new one, just like
`takeLatest` cancels the previous task.
:::

:::question Q7. When would you still pick sagas in a new feature?
**Answer:** Mostly when the codebase already uses sagas heavily and consistency matters, or
for very complex long-running workflows with channels and queues. For new apps, RTK Query
plus thunks and the listener middleware cover nearly all needs with less code and no
generator knowledge required.
:::

:::exercise Write a takeLeading-style checkout saga
Write a saga that handles `checkoutRequested`: ignore further clicks while a checkout runs,
read the cart with `select`, call `api.checkout`, `put` success or failure, and time out
after 10 seconds.

**Solution**

```ts
function* checkout() {
  const items: CartItem[] = yield select(selectCartItems);
  try {
    const { result, timeout } = yield race({
      result: call(api.checkout, items),
      timeout: delay(10_000),
    });
    if (timeout) yield put(checkoutFailed('Timed out. Please try again.'));
    else yield put(checkoutSucceeded(result));
  } catch (err) {
    yield put(checkoutFailed((err as Error).message));
  }
}

export function* checkoutSaga() {
  yield takeLeading(checkoutRequested.type, checkout);
}
```

Why it works: `takeLeading` drops double-clicks while a checkout is in progress; `race`
cancels the API call if the timeout wins; errors become ordinary actions.
:::

:::exercise Unit test a saga by stepping it
Write a step-by-step test for `checkout` covering the success path.

**Solution**

```ts
test('checkout success', () => {
  const gen = checkout();
  const items = [{ id: 'p1', qty: 2 }];

  expect(gen.next().value).toEqual(select(selectCartItems));
  expect(gen.next(items).value).toEqual(
    race({ result: call(api.checkout, items), timeout: delay(10_000) }),
  );
  const receipt = { orderId: 'o9' };
  expect(gen.next({ result: receipt }).value).toEqual(put(checkoutSucceeded(receipt)));
  expect(gen.next().done).toBe(true);
});
```

Why it works: each `next(value)` resumes the generator with a fake result for the previous
effect, so the test controls every outcome (including the race winner) without real
network calls or timers.
:::

:::exercise Port the search saga to a listener
Rewrite the debounced, cancellable `handleSearch` saga using `createListenerMiddleware`.

**Solution**

```ts
startAppListening({
  actionCreator: queryChanged,
  effect: async (action, api) => {
    api.cancelActiveListeners();          // = takeLatest
    const q = action.payload.trim();
    if (q.length < 2) return;
    await api.delay(300);                 // = yield delay(300)

    api.dispatch(searchStarted());        // = put
    try {
      const results = await searchApi(q, api.signal); // signal aborts on cancel
      api.dispatch(resultsReceived(results));
    } catch (err) {
      if (!api.signal.aborted) api.dispatch(searchFailed((err as Error).message));
    }
  },
});
```

Why it works: `cancelActiveListeners` plays the role of `takeLatest`, `delay` throws if the
effect is cancelled (like a cancelled saga stopping at `delay`), and the listener's
`AbortSignal` replaces the `finally` plus `cancelled()` pattern.
:::

:::remember
- Thunks run when dispatched; listeners, sagas and epics react to actions.
- Sagas are generators that yield effect descriptions; the middleware performs them.
- Core effects: `take`, `put`, `call`, `select`, `fork`, `cancel`, `race`, `all`, `delay`.
- `takeEvery` = all, `takeLatest` = cancel previous, `takeLeading` = ignore while busy.
- Cancellation jumps into `finally`; check `cancelled()` to clean up (abort fetches).
- Test sagas by stepping the generator or with `runSaga` / `redux-saga-test-plan`.
- Redux-Observable epics are `action$ => action$`; `switchMap` ≈ `takeLatest`.
- New code: RTK Query for fetching, thunks for commands, listeners for reactions.
:::
