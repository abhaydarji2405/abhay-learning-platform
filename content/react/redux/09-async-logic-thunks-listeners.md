# Async Logic: Thunks, createAsyncThunk and the Listener Middleware

:::goals
- Write thunks by hand, using `dispatch`, `getState` and an injected "extra argument"
- Use `createAsyncThunk` and its lifecycle actions: pending, fulfilled, rejected
- Return typed errors with `rejectWithValue`, skip calls with `condition`, and cancel
  requests with `AbortSignal`
- Model loading state with a status enum and handle results with `unwrap()`
- React to actions with `createListenerMiddleware`: `take`, `condition`, `delay`, `fork`
  and `cancelActiveListeners`
- Build a debounced, cancellable search and other real-world effects
:::

## Where async code lives

:::eli10 The chef does not go shopping
A chef (the reducer) cooks with what is on the counter. The chef never leaves the kitchen to
buy eggs; that would make the kitchen unpredictable. A runner (async logic) goes to the shop,
comes back, and puts the eggs on the counter with a note ("eggs arrived"). Then the chef
cooks. Thunks and listeners are the runners.
:::

Reducers must be pure and synchronous. Anything that waits (network, timers, storage) lives
in **middleware-powered logic**. Redux Toolkit gives you three tools, from simplest to most
powerful:

| Tool | Starts when | Best for |
|------|-------------|----------|
| Thunk (hand-written) | You dispatch it | Any async or complex sync logic |
| `createAsyncThunk` | You dispatch it | One request with pending/fulfilled/rejected |
| Listener middleware | A matching action **happens** | Reacting to events: debounce, sync, analytics, workflows |

And for data fetching specifically, **RTK Query** (its own chapter) is usually the best
choice.

## Writing thunks by hand

A thunk is a function that receives `dispatch` and `getState` (and an optional extra
argument). You write a **thunk action creator** that returns one.

```ts
// features/todos/todosThunks.ts
import type { AppThunk } from '../../app/store';
import { todosLoading, todosReceived, todosFailed } from './todosSlice';

export const fetchTodos = (): AppThunk<Promise<void>> =>
  async (dispatch, getState) => {
    if (getState().todos.status === 'loading') return; // already loading

    dispatch(todosLoading());
    try {
      const res = await fetch('/api/todos');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      dispatch(todosReceived(await res.json()));
    } catch (err) {
      dispatch(todosFailed((err as Error).message));
    }
  };
```

```ts
// app/store.ts (type helper)
import type { ThunkAction, UnknownAction } from '@reduxjs/toolkit';
export type AppThunk<R = void> = ThunkAction<R, RootState, ExtraArg, UnknownAction>;
```

Thunks are also good for **sync** logic that needs to read state before deciding what to
dispatch:

```ts
export const addToCartIfInStock = (productId: string): AppThunk =>
  (dispatch, getState) => {
    const stock = getState().products.entities[productId]?.stock ?? 0;
    if (stock > 0) dispatch(itemAdded(productId));
    else dispatch(toastShown('Sorry, out of stock'));
  };
```

### The extra argument: dependency injection

Instead of importing an API client directly (hard to mock in tests), inject it into every
thunk.

```ts
// app/store.ts
import { configureStore } from '@reduxjs/toolkit';
import { createApiClient } from '../services/apiClient';

const extra = { api: createApiClient('/api') };
export type ExtraArg = typeof extra;

export const store = configureStore({
  reducer: rootReducer,
  middleware: gDM => gDM({ thunk: { extraArgument: extra } }),
});
```

```ts
export const loadProfile = (): AppThunk<Promise<void>> =>
  async (dispatch, getState, { api }) => {
    const profile = await api.get('/me');
    dispatch(profileLoaded(profile));
  };
// In tests: build the store with extraArgument: { api: fakeApi }
```

:::concept Why dispatch inside a thunk goes through all middleware
The `dispatch` a thunk receives is the store's fully wrapped dispatch (see the Middleware
chapter). So a thunk can dispatch another thunk, and every action it dispatches is logged and
seen by listeners. `getState()` always returns the **latest** state, even after `await`s, so
read it again after waiting instead of keeping an old copy.
:::

## createAsyncThunk

:::eli10 A parcel with a tracking app
When you order a parcel, the app tells you "Order placed", then later either "Delivered" or
"Delivery failed". You do not have to set up those messages yourself; the shop sends them
automatically. createAsyncThunk is that shop: you write how to get the thing, and it sends
"pending", then "fulfilled" or "rejected" for you.
:::

```ts
import { createAsyncThunk } from '@reduxjs/toolkit';

export const fetchUser = createAsyncThunk(
  'users/fetchById',                    // type prefix
  async (userId: string, thunkAPI) => { // payload creator: (arg, thunkAPI)
    const res = await fetch(`/api/users/${userId}`, { signal: thunkAPI.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as User;  // becomes fulfilled action's payload
  },
);
```

It generates three action creators and a thunk:

```ts
fetchUser.pending.type    // 'users/fetchById/pending'
fetchUser.fulfilled.type  // 'users/fetchById/fulfilled'
fetchUser.rejected.type   // 'users/fetchById/rejected'
fetchUser.typePrefix      // 'users/fetchById'
```

### The lifecycle actions

```ts
// pending
{ type: 'users/fetchById/pending', payload: undefined,
  meta: { arg: 'u1', requestId: 'aB3x...', requestStatus: 'pending' } }

// fulfilled
{ type: 'users/fetchById/fulfilled', payload: { id: 'u1', name: 'Asha' },
  meta: { arg: 'u1', requestId: 'aB3x...', requestStatus: 'fulfilled' } }

// rejected (thrown error)
{ type: 'users/fetchById/rejected', payload: undefined,
  error: { name: 'Error', message: 'HTTP 404', stack: '...' },
  meta: { arg: 'u1', requestId: 'aB3x...', requestStatus: 'rejected',
          aborted: false, condition: false, rejectedWithValue: false } }
```

### Handling them in a slice

```ts
type Status = 'idle' | 'loading' | 'succeeded' | 'failed';

interface UserState { entity: User | null; status: Status; error: string | null }
const initialState: UserState = { entity: null, status: 'idle', error: null };

const userSlice = createSlice({
  name: 'user',
  initialState,
  reducers: {},
  extraReducers: builder => {
    builder
      .addCase(fetchUser.pending, state => {
        state.status = 'loading';
        state.error = null;
      })
      .addCase(fetchUser.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.entity = action.payload;
      })
      .addCase(fetchUser.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.error.message ?? 'Unknown error';
      });
  },
});
```

### The thunkAPI object

| Field | Use |
|-------|-----|
| `dispatch` | dispatch other actions or thunks |
| `getState` | read current state |
| `extra` | the injected extra argument |
| `requestId` | unique id of this call (also in `meta.requestId`) |
| `signal` | an `AbortSignal` that fires when this call is aborted |
| `rejectWithValue(value)` | reject with a custom payload |
| `fulfillWithValue(value, meta?)` | fulfill and attach extra `meta` |

## rejectWithValue: useful errors

Thrown errors are **serialized** to `{ name, message, stack, code }`, so your API's error body
(validation messages, error codes) is lost. Use `rejectWithValue` to send your own payload.

```ts
interface ValidationErrors { fieldErrors: Record<string, string> }

export const updateUser = createAsyncThunk<
  User,                                    // fulfilled payload
  { id: string; changes: Partial<User> },  // argument
  { rejectValue: ValidationErrors }        // rejected payload type
>('users/update', async ({ id, changes }, { rejectWithValue }) => {
  const res = await fetch(`/api/users/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(changes),
  });
  if (res.status === 422) return rejectWithValue(await res.json());
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
});

// in extraReducers
builder.addCase(updateUser.rejected, (state, action) => {
  if (action.payload) {
    state.fieldErrors = action.payload.fieldErrors; // typed!
  } else {
    state.error = action.error.message ?? 'Failed';
  }
});
```

:::warning return rejectWithValue, do not just call it
`rejectWithValue(x)` **returns** a special object. You must `return` it from the payload
creator. Calling it without `return` does nothing and the thunk will fulfill with
`undefined`.
:::

## condition: skip a call before it starts

```ts
export const fetchUser = createAsyncThunk(
  'users/fetchById',
  async (userId: string) => { /* ... */ },
  {
    condition: (userId, { getState }) => {
      const { user } = getState() as RootState;
      if (user.status === 'loading') return false;          // already fetching
      if (user.entity?.id === userId) return false;          // already have it
    },
  },
);
```

If `condition` returns `false` (it may also return a Promise), the payload creator does not
run and **no actions are dispatched** (unless you pass `dispatchConditionRejection: true`,
which dispatches a `rejected` action with `meta.condition: true`).

## Cancellation with AbortSignal

Every call gets an `AbortController`. The promise returned by `dispatch(thunk(arg))` has an
`.abort()` method. Pass `signal` to `fetch` (or axios) so the network request is cancelled
too.

```tsx
function UserProfile({ userId }: { userId: string }) {
  const dispatch = useAppDispatch();

  useEffect(() => {
    const promise = dispatch(fetchUser(userId));
    return () => promise.abort('component changed'); // cancel on unmount/change
  }, [dispatch, userId]);

  // ...
}
```

When aborted, the thunk dispatches `rejected` with `error.name === 'AbortError'` and
`meta.aborted === true`. Usually you ignore aborts in the reducer:

```ts
builder.addCase(fetchUser.rejected, (state, action) => {
  if (action.meta.aborted) return; // user navigated away: not a real failure
  state.status = 'failed';
  state.error = action.error.message ?? 'Failed';
});
```

You can also listen to `signal` inside long-running work:

```ts
async (arg, { signal }) => {
  for (const chunk of chunks) {
    if (signal.aborted) throw new Error('Cancelled');
    await upload(chunk);
  }
};
```

:::note StrictMode runs effects twice in development
With `<StrictMode>`, React mounts, unmounts and re-mounts components in development. Your
effect dispatches, aborts, then dispatches again. You will see `pending`, `rejected
(aborted)`, `pending`, `fulfilled` in DevTools. That is expected and proves your cleanup
works.
:::

## Loading state patterns

:::eli10 One traffic light, not three switches
Using three separate switches (`isLoading`, `isError`, `isSuccess`) lets you accidentally turn
on "loading" and "error" at the same time. A traffic light can only show one colour. A status
enum is a traffic light.
:::

```ts
// Avoid: impossible combinations are possible
{ isLoading: true, isError: true, data: null }

// Prefer: one field, four legal values
type Status = 'idle' | 'loading' | 'succeeded' | 'failed';
{ status: 'loading', error: null, data: null }
```

```tsx
function UserCard() {
  const { status, entity, error } = useAppSelector(s => s.user);

  switch (status) {
    case 'idle':
    case 'loading':
      return <Spinner />;
    case 'failed':
      return <ErrorBox message={error} />;
    case 'succeeded':
      return <h2>{entity!.name}</h2>;
  }
}
```

:::tip Loading state per item
For lists where each row can save independently, store status per id:
`savingById: { [id]: 'loading' | 'failed' }`, or use RTK Query, which tracks status per cache
entry and per mutation call automatically.
:::

## unwrap(): use the result in the component

`dispatch(thunk())` returns a Promise that **always resolves** with the final action, even on
failure. That is great for not crashing, but awkward when a component needs to know the
result. `.unwrap()` turns it into a normal Promise: resolves with the payload, or throws the
error (the `rejectWithValue` payload, or the serialized error).

```tsx
function EditUserForm({ user }: { user: User }) {
  const dispatch = useAppDispatch();
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(changes: Partial<User>) {
    try {
      const saved = await dispatch(updateUser({ id: user.id, changes })).unwrap();
      toast(`Saved ${saved.name}`);
      navigate('/users');
    } catch (err) {
      // err is the rejectWithValue payload, or a SerializedError
      setError('Could not save. Please check the form.');
    }
  }
  // ...
}
```

:::warning Do not forget errors are swallowed without unwrap
```ts
await dispatch(updateUser(data)); // never throws, even on failure
navigate('/users');               // navigates even when saving failed!
```
Either `unwrap()` or check `updateUser.fulfilled.match(resultAction)`.
:::

## The listener middleware

:::eli10 A doorbell camera with rules
A listener is like a smart doorbell camera. You tell it: "when the postman comes, take a
photo; when a delivery van stops, wait 5 seconds, then turn on the porch light; if another van
comes, forget the old one." It watches every visitor (action) and runs your little program
when a rule matches. It never decides who is allowed in; it just reacts.
:::

`createListenerMiddleware` (RTK 1.8+) lets you run **effects in response to actions**. It is
RTK's lightweight answer to sagas and observables.

```ts
// app/listenerMiddleware.ts
import { createListenerMiddleware, addListener } from '@reduxjs/toolkit';
import type { RootState, AppDispatch } from './store';

export const listenerMiddleware = createListenerMiddleware();

export const startAppListening =
  listenerMiddleware.startListening.withTypes<RootState, AppDispatch>();
export const addAppListener = addListener.withTypes<RootState, AppDispatch>();
```

```ts
// app/store.ts
export const store = configureStore({
  reducer: rootReducer,
  middleware: gDM => gDM().prepend(listenerMiddleware.middleware),
});
```

### A first listener

```ts
import { startAppListening } from '../../app/listenerMiddleware';
import { itemAdded } from './cartSlice';

startAppListening({
  actionCreator: itemAdded,
  effect: async (action, listenerApi) => {
    const count = listenerApi.getState().cart.items.length; // AFTER the reducer ran
    analytics.track('add_to_cart', { id: action.payload.id, count });
  },
});
```

### Ways to match actions

```ts
startAppListening({ actionCreator: itemAdded, effect });           // one creator
startAppListening({ type: 'cart/itemAdded', effect });             // a type string
startAppListening({ matcher: isAnyOf(itemAdded, itemRemoved), effect });
startAppListening({
  // any action, decide using state: (action, currentState, previousState)
  predicate: (action, current, previous) => current.cart !== previous.cart,
  effect,
});
```

### The listenerApi

| Method | What it does |
|--------|--------------|
| `getState()` / `getOriginalState()` | state now / state before this action |
| `dispatch` | dispatch anything |
| `delay(ms)` | wait; throws if this effect is cancelled meanwhile |
| `take(predicate, timeout?)` | wait for a future matching action; resolves `[action, state, prev]` |
| `condition(predicate, timeout?)` | wait until a predicate becomes true; resolves `true/false` |
| `cancelActiveListeners()` | cancel other running instances of **this** listener |
| `fork(executor)` | start a child task you can await or cancel |
| `pause(promise)` | await a promise but stop if cancelled |
| `signal` | an `AbortSignal` for this effect run |
| `unsubscribe()` / `subscribe()` | stop / restart this listener |
| `extra` | an extra argument passed to `createListenerMiddleware` |

### Example: debounced, cancellable search

```ts
// features/search/searchSlice.ts
const searchSlice = createSlice({
  name: 'search',
  initialState: { query: '', results: [] as Result[], status: 'idle' as Status },
  reducers: {
    queryChanged(state, action: PayloadAction<string>) { state.query = action.payload; },
    searchStarted(state) { state.status = 'loading'; },
    resultsReceived(state, action: PayloadAction<Result[]>) {
      state.status = 'succeeded';
      state.results = action.payload;
    },
    searchFailed(state) { state.status = 'failed'; },
  },
});
```

```ts
// features/search/searchListeners.ts
startAppListening({
  actionCreator: queryChanged,
  effect: async (action, listenerApi) => {
    // 1. A newer keystroke cancels the previous run (which may be waiting or fetching)
    listenerApi.cancelActiveListeners();

    // 2. Debounce: wait 300ms; throws (and stops) if cancelled in the meantime
    await listenerApi.delay(300);

    const query = action.payload.trim();
    if (query.length < 2) return;

    listenerApi.dispatch(searchStarted());
    try {
      // 3. Pass the listener's signal so the fetch is aborted on cancellation too
      const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`, {
        signal: listenerApi.signal,
      });
      listenerApi.dispatch(resultsReceived(await res.json()));
    } catch (err) {
      if (listenerApi.signal.aborted) return; // replaced by a newer search
      listenerApi.dispatch(searchFailed());
    }
  },
});
```

```text
User types "r" "re" "red" quickly:
  queryChanged('r')   → effect #1 starts, delay(300)
  queryChanged('re')  → cancels #1 (its delay throws), effect #2 starts
  queryChanged('red') → cancels #2, effect #3 starts
  300ms later         → #3 fetches 'red', dispatches resultsReceived
Only one request is sent.
```

:::concept Cancellation is cooperative
Cancelling an effect aborts its `signal`. `delay`, `take`, `condition` and `pause` check the
signal and throw a `TaskAbortError`, which the middleware catches silently. Plain `await
somePromise` does **not** stop by itself; that is why you pass `listenerApi.signal` to
`fetch`, or wrap promises with `listenerApi.pause(...)`.
:::

### Example: wait for something with condition and take

```ts
// After login, load the user's settings, but only once the app config is ready
startAppListening({
  actionCreator: loggedIn,
  effect: async (action, listenerApi) => {
    const ready = await listenerApi.condition(
      state => state.config.status === 'succeeded',
      5000, // give up after 5s
    );
    if (!ready) return listenerApi.dispatch(toastShown('Config failed to load'));
    await listenerApi.dispatch(fetchSettings(action.payload.userId));
  },
});
```

```ts
// A one-time onboarding flow: wait for three steps in order
startAppListening({
  actionCreator: onboardingStarted,
  effect: async (_action, listenerApi) => {
    listenerApi.unsubscribe(); // run this flow only once per session
    await listenerApi.take(profileCompleted.match);
    await listenerApi.take(firstProjectCreated.match);
    const [inviteAction] = (await listenerApi.take(teammateInvited.match))!;
    listenerApi.dispatch(badgeEarned({ name: 'Team player', by: inviteAction.payload }));
  },
});
```

### Example: persist part of the state when it changes

```ts
startAppListening({
  predicate: (_action, current, previous) => current.cart !== previous.cart,
  effect: async (_action, listenerApi) => {
    listenerApi.cancelActiveListeners();
    await listenerApi.delay(500); // throttle writes
    localStorage.setItem('cart', JSON.stringify(listenerApi.getState().cart));
  },
});
```

### Example: polling with fork

```ts
startAppListening({
  actionCreator: pollingStarted,
  effect: async (_action, listenerApi) => {
    const poller = listenerApi.fork(async forkApi => {
      while (true) {
        const res = await forkApi.pause(fetch('/api/notifications').then(r => r.json()));
        listenerApi.dispatch(notificationsReceived(res));
        await forkApi.delay(10_000);
      }
    });
    await listenerApi.take(pollingStopped.match); // wait for the stop signal
    poller.cancel();                              // cancels pause/delay inside the fork
  },
});
```

### Adding listeners from components

```tsx
useEffect(() => {
  // addAppListener returns an unsubscribe function when dispatched
  const unsubscribe = dispatch(
    addAppListener({
      actionCreator: orderPlaced,
      effect: () => setShowConfetti(true),
    }),
  );
  return unsubscribe;
}, [dispatch]);
```

:::warning Listeners are not reducers
A listener runs **after** the reducer, so it cannot change how this action updates state.
Do not try to "fix up" state in a listener by dispatching a second action for something the
reducer could do. Use listeners for side effects and follow-up workflows only.
:::

:::tip Thunk or listener?
Use a **thunk** when a component wants something done ("save this", "load that") and may
want the result. Use a **listener** when logic should run **because something happened**,
regardless of who caused it ("whenever the cart changes, save it"), or when you need
debouncing, cancellation of previous runs, or waiting for future actions.
:::

## Sequencing async work

Because `dispatch(thunk())` returns a Promise, thunks compose with plain `async`/`await`.

```ts
export const bootstrapApp = (): AppThunk<Promise<void>> => async dispatch => {
  // 1. In parallel: config and the current user do not depend on each other
  const [config] = await Promise.all([
    dispatch(fetchConfig()).unwrap(),
    dispatch(fetchCurrentUser()),
  ]);

  // 2. Then: feature flags need the config's region
  await dispatch(fetchFlags(config.region));

  // 3. Fire and forget: no need to wait for analytics
  void dispatch(sendAppOpened());
};
```

:::tip Keep orchestration out of components
A component that awaits three thunks in a row in an event handler is hard to test and reuse.
Wrap the sequence in one thunk (as above) or a listener, and let the component dispatch a
single, meaningful action.
:::

## createAsyncThunk options you will need one day

| Option | Use |
|--------|-----|
| `condition(arg, { getState, extra })` | Skip the call (sync or async) |
| `dispatchConditionRejection` | Dispatch `rejected` even when `condition` skipped it |
| `serializeError(error)` | Customize how thrown errors become `action.error` |
| `getPendingMeta({ arg, requestId })` | Add extra fields to the `pending` action's `meta` |
| `idGenerator(arg)` | Custom `requestId` (default: `nanoid`) |

## A global loading and error slice with matchers

Instead of adding `pending/rejected` cases to every slice, one slice can watch **all**
thunks using matchers.

```ts
import { createSlice, isPending, isRejected, isFulfilled } from '@reduxjs/toolkit';

const requestsSlice = createSlice({
  name: 'requests',
  initialState: { inFlight: 0, lastError: null as string | null },
  reducers: { errorDismissed: state => { state.lastError = null; } },
  extraReducers: builder => {
    builder
      .addMatcher(isPending, state => { state.inFlight += 1; })
      .addMatcher(isFulfilled, state => { state.inFlight -= 1; })
      .addMatcher(isRejected, (state, action) => {
        state.inFlight -= 1;
        if (!action.meta.aborted && !action.meta.condition) {
          state.lastError = action.error.message ?? 'Something went wrong';
        }
      });
  },
});

// A top-level <GlobalSpinner /> shows while inFlight > 0
// A top-level <ErrorToast /> shows lastError
```

:::warning Matchers see RTK Query too
`isPending()` with no arguments matches **every** async thunk lifecycle action, including
RTK Query's internal `executeQuery` thunks. That is often what you want for a global
spinner. Pass specific thunks (`isPending(fetchUser, saveUser)`) to narrow it.
:::

## Choosing: hand-written thunk, createAsyncThunk or RTK Query?

| Need | Best fit |
|------|----------|
| Read state then dispatch a few sync actions | Hand-written thunk |
| One request whose result lives in a slice you own | `createAsyncThunk` |
| Typical "GET and cache, POST and refresh" data | RTK Query |
| Upload with progress, multi-step command | Hand-written thunk or listener |
| React to actions, debounce, wait for events | Listener middleware |

## Practice

:::question Q1. What three action types does createAsyncThunk('posts/fetch', ...) generate?
**Answer:** `posts/fetch/pending`, `posts/fetch/fulfilled` and `posts/fetch/rejected`. All
three carry `meta.arg` and `meta.requestId`.
:::

:::question Q2. Why use rejectWithValue instead of throwing?
**Answer:** A thrown error is serialized to `{ name, message, stack, code }`, losing the API's
error body. `rejectWithValue(payload)` puts your own value in `action.payload` (typed with
`rejectValue`), which reducers and `unwrap()` callers can use, for example field-level
validation errors.
:::

:::question Q3. Does `await dispatch(fetchUser('u1'))` throw when the request fails?
**Answer:** No. The returned promise always resolves with the final action (fulfilled or
rejected). Use `.unwrap()` to get the payload or have the error thrown, or check
`fetchUser.fulfilled.match(result)`.
:::

:::question Q4. What happens when condition returns false?
**Answer:** The payload creator does not run and no actions are dispatched (not even
`pending`). The returned promise resolves with a `rejected` action whose
`meta.condition` is `true`. Pass `dispatchConditionRejection: true` if you want that
`rejected` action dispatched.
:::

:::question Q5. How do you cancel an in-flight createAsyncThunk request?
**Answer:** Call `.abort()` on the promise returned by `dispatch(thunk(arg))`, typically in a
`useEffect` cleanup. Pass `thunkAPI.signal` to `fetch` so the network request is cancelled
too. The thunk dispatches `rejected` with `meta.aborted: true` and `error.name ===
'AbortError'`.
:::

:::question Q6. Why is a status enum better than isLoading/isError/isSuccess booleans?
**Answer:** Booleans allow impossible combinations (loading and failed at once) and need
several updates to stay consistent. A single `status` field with values `idle | loading |
succeeded | failed` can only be in one state at a time, and `switch` statements over it are
exhaustive in TypeScript.
:::

:::question Q7. In a listener effect, does getState() return the state before or after the action?
**Answer:** After. The listener middleware calls `next(action)` first (so the reducers run),
then runs matching listeners. Use `getOriginalState()` for the state before the action.
:::

:::question Q8. What does cancelActiveListeners() do, and why does a debounced search need it?
**Answer:** It cancels all other currently running instances of the same listener. In a
debounced search, each keystroke cancels the previous effect (still sleeping in
`delay` or still fetching), so only the last keystroke's search runs and stale results never
arrive.
:::

:::exercise Write a hand-written thunk with extra argument
Write `saveDraft(id)` that reads the draft from `state.drafts.byId[id]`, calls
`extra.api.put('/drafts/' + id, draft)`, and dispatches `draftSaved(id)` or
`draftSaveFailed({ id, message })`. Skip the call if the draft is not dirty.

**Solution**

```ts
export const saveDraft = (id: string): AppThunk<Promise<void>> =>
  async (dispatch, getState, { api }) => {
    const draft = getState().drafts.byId[id];
    if (!draft || !draft.dirty) return;

    try {
      await api.put(`/drafts/${id}`, { title: draft.title, body: draft.body });
      dispatch(draftSaved(id));
    } catch (err) {
      dispatch(draftSaveFailed({ id, message: (err as Error).message }));
    }
  };
```

Why it works: the thunk reads state to decide, uses an injected client (easy to fake in
tests) and reports success or failure through ordinary actions that reducers handle.
:::

:::exercise createAsyncThunk with condition, abort and rejectWithValue
Write `fetchPosts(page)` that: skips if that page is already loaded; uses `signal`; rejects
with `{ status, message }` on non-OK responses; and a slice that stores pages by number and
ignores aborted requests.

**Solution**

```ts
interface ApiError { status: number; message: string }

export const fetchPosts = createAsyncThunk<
  { page: number; posts: Post[] },
  number,
  { state: RootState; rejectValue: ApiError }
>(
  'posts/fetchPage',
  async (page, { signal, rejectWithValue }) => {
    const res = await fetch(`/api/posts?page=${page}`, { signal });
    if (!res.ok) return rejectWithValue({ status: res.status, message: res.statusText });
    return { page, posts: (await res.json()) as Post[] };
  },
  { condition: (page, { getState }) => !getState().posts.pages[page] },
);

const postsSlice = createSlice({
  name: 'posts',
  initialState: { pages: {} as Record<number, Post[]>, status: 'idle' as Status,
    error: null as ApiError | null },
  reducers: {},
  extraReducers: builder => {
    builder
      .addCase(fetchPosts.pending, s => { s.status = 'loading'; })
      .addCase(fetchPosts.fulfilled, (s, a) => {
        s.status = 'succeeded';
        s.pages[a.payload.page] = a.payload.posts;
      })
      .addCase(fetchPosts.rejected, (s, a) => {
        if (a.meta.aborted) return;
        s.status = 'failed';
        s.error = a.payload ?? { status: 0, message: a.error.message ?? 'Failed' };
      });
  },
});
```

Why it works: `condition` prevents duplicate requests using state; the generic
`{ state, rejectValue }` types `getState` and `action.payload`; aborts are ignored so
navigation never shows a false error.
:::

:::exercise Auto-save with the listener middleware
Write a listener that, whenever any action changes `state.editor.content`, waits 1 second
of inactivity and then dispatches `saveDocument()`. If an edit happens during the save,
the in-flight save should be cancelled.

**Solution**

```ts
startAppListening({
  predicate: (_action, current, previous) =>
    current.editor.content !== previous.editor.content,
  effect: async (_action, listenerApi) => {
    listenerApi.cancelActiveListeners(); // restart the timer on each edit
    await listenerApi.delay(1000);

    const content = listenerApi.getState().editor.content;
    listenerApi.dispatch(saveStarted());
    try {
      await listenerApi.pause(
        fetch('/api/document', {
          method: 'PUT',
          body: JSON.stringify({ content }),
          signal: listenerApi.signal,
        }),
      );
      listenerApi.dispatch(saveSucceeded());
    } catch {
      if (!listenerApi.signal.aborted) listenerApi.dispatch(saveFailed());
    }
  },
});
```

Why it works: the predicate compares the field before and after each action, so any action
that changes content triggers it. `cancelActiveListeners` gives debounce behaviour and also
cancels an in-flight save; `pause` and `signal` make the await cancellable.
:::

:::remember
- Async logic never goes in reducers; it lives in thunks, listeners or RTK Query.
- A thunk receives `(dispatch, getState, extra)`; inject services through `extraArgument`.
- `createAsyncThunk` dispatches `pending`, then `fulfilled` or `rejected`, with `meta.arg`
  and `meta.requestId`.
- Use `rejectWithValue` for useful error payloads, `condition` to skip calls, and
  `signal` plus `.abort()` to cancel.
- Model loading with a status enum: `idle | loading | succeeded | failed`.
- `dispatch(thunk())` always resolves; use `.unwrap()` to get the payload or throw.
- The listener middleware runs effects after reducers, matching by creator, type, matcher
  or predicate.
- `cancelActiveListeners` + `delay` = debounce; `take`, `condition` and `fork` build
  multi-step workflows.
:::
