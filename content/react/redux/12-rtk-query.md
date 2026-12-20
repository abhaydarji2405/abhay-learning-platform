# RTK Query

:::goals
- Separate server state from client state and see why server state needs a cache
- Define an API with `createApi`, `fetchBaseQuery`, query and mutation endpoints
- Use the generated hooks: queries, lazy queries and mutations, and every useful option
- Control cache lifetime, tags and invalidation, polling and conditional fetching
- Write optimistic and pessimistic updates with `onQueryStarted` and `updateQueryData`
- Split an API with `injectEndpoints`, prefetch data, and handle errors well
- Build a refresh-token re-auth `baseQuery` and compare RTK Query with TanStack Query
:::

## Server state is different

:::eli10 A photo of the weather
Client state is like the drawing on your own desk: you made it, it only changes when you
change it. Server state is like a **photo of the sky**: it was true when you took it, but
the weather keeps changing without telling you. You need to know how old your photo is,
when to take a new one, and you should not take ten photos at once if ten friends ask. RTK
Query is the camera assistant who handles all of that.
:::

Server data has problems client state does not:

- It is **owned by someone else** and can change at any time.
- It must be **fetched** (loading, success, error states).
- Several components ask for the **same data**; you want **one** request.
- After you change something, related data is **stale** and must be refetched.
- Unused data should be **cleaned up** after a while.
- You may want **polling**, **refetch on focus**, **optimistic updates**, **prefetching**.

Doing this by hand with thunks and slices takes hundreds of lines per feature. RTK Query,
included in `@reduxjs/toolkit`, does it from a short API definition.

## Defining an API

```ts
// services/api.ts
import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react';

export interface Post { id: number; title: string; body: string; userId: number }

export const api = createApi({
  reducerPath: 'api',                            // where the cache lives in state
  baseQuery: fetchBaseQuery({ baseUrl: '/api' }),
  tagTypes: ['Post', 'User'],                    // names used for invalidation
  keepUnusedDataFor: 60,                         // seconds (default 60)
  endpoints: build => ({
    getPosts: build.query<Post[], void>({
      query: () => 'posts',
    }),
    getPost: build.query<Post, number>({
      query: id => `posts/${id}`,
    }),
    addPost: build.mutation<Post, Omit<Post, 'id'>>({
      query: body => ({ url: 'posts', method: 'POST', body }),
    }),
  }),
});

// Auto-generated hooks, named use + Endpoint + Query/Mutation
export const {
  useGetPostsQuery,
  useGetPostQuery,
  useLazyGetPostQuery,
  useAddPostMutation,
} = api;
```

Add the reducer and middleware to the store:

```ts
// app/store.ts
import { configureStore } from '@reduxjs/toolkit';
import { setupListeners } from '@reduxjs/toolkit/query';
import { api } from '../services/api';

export const store = configureStore({
  reducer: {
    [api.reducerPath]: api.reducer,
    // ...other slices
  },
  middleware: gDM => gDM().concat(api.middleware),
});

setupListeners(store.dispatch); // enables refetchOnFocus / refetchOnReconnect
```

:::warning Forgetting the middleware
Without `api.middleware`, queries still fetch once, but cache lifetimes, invalidation,
polling and refetching do not work. In development RTK Query warns: "Middleware for RTK-Query
API at reducerPath 'api' has not been added to the store."
:::

:::tip One API per backend
Create **one** `createApi` per base URL and split endpoints across files with
`injectEndpoints`. Several `createApi`s for the same backend cannot invalidate each other's
tags.
:::

## fetchBaseQuery

`fetchBaseQuery` is a small wrapper around `fetch`. `query` can return a URL string or a
`FetchArgs` object.

```ts
const baseQuery = fetchBaseQuery({
  baseUrl: import.meta.env.VITE_API_URL,
  credentials: 'include',          // send cookies
  timeout: 10_000,                 // ms; error status 'TIMEOUT_ERROR'
  prepareHeaders: (headers, { getState, endpoint }) => {
    const token = (getState() as RootState).auth.accessToken;
    if (token) headers.set('Authorization', `Bearer ${token}`);
    headers.set('X-Client', 'web');
    return headers;
  },
});

// query can return a full request description
build.query<Post[], { page: number; q?: string }>({
  query: ({ page, q }) => ({
    url: 'posts',
    params: { page, q },          // → /posts?page=2&q=redux (undefined values skipped)
    headers: { 'Accept-Language': 'en' },
  }),
});

build.mutation<Post, Partial<Post> & Pick<Post, 'id'>>({
  query: ({ id, ...patch }) => ({ url: `posts/${id}`, method: 'PATCH', body: patch }),
  // body objects are JSON.stringified automatically, with Content-Type set
});
```

## Query hooks

```tsx
function PostsPage() {
  const {
    data,          // latest successful data for this arg (kept while refetching)
    currentData,   // data for the CURRENT arg only (undefined while a new arg loads)
    error,         // FetchBaseQueryError | SerializedError
    isUninitialized,
    isLoading,     // first load, no data yet
    isFetching,    // any request in flight (including refetches)
    isSuccess,
    isError,
    refetch,       // force a refetch
  } = useGetPostsQuery();

  if (isLoading) return <Spinner />;
  if (isError) return <ErrorBox error={error} />;
  return (
    <ul style={{ opacity: isFetching ? 0.6 : 1 }}>
      {data?.map(p => <li key={p.id}>{p.title}</li>)}
    </ul>
  );
}
```

### Hook options

```ts
useGetPostQuery(id, {
  skip: !id,                         // do not run yet
  pollingInterval: 30_000,           // refetch every 30s while mounted
  skipPollingIfUnfocused: true,      // pause polling when the tab is hidden
  refetchOnMountOrArgChange: 60,     // true, or seconds: refetch if data older than this
  refetchOnFocus: true,              // needs setupListeners
  refetchOnReconnect: true,          // needs setupListeners
  selectFromResult: ({ data, isLoading }) => ({ title: data?.title, isLoading }),
});
```

:::concept How the cache key works
Each query is cached under a key made from the **endpoint name** and the **serialized
argument**: `getPost(5)`. Two components calling `useGetPostQuery(5)` share one entry and one
request; `useGetPostQuery(6)` is a separate entry. Each mounted hook adds a **subscription**
to its entry. When subscriptions drop to zero, the `keepUnusedDataFor` timer starts.
:::

### selectFromResult: render less

```tsx
// Only re-render when THIS post's title changes, using the list cache
function PostTitle({ id }: { id: number }) {
  const { post } = useGetPostsQuery(undefined, {
    selectFromResult: ({ data }) => ({ post: data?.find(p => p.id === id) }),
  });
  return <h3>{post?.title}</h3>;
}
```

`selectFromResult` works like a selector: the component re-renders only when the returned
object's fields change (shallow comparison).

### Conditional fetching: skip and skipToken

```tsx
import { skipToken } from '@reduxjs/toolkit/query/react';

function UserProfile({ userId }: { userId?: number }) {
  // skipToken: no request until userId exists, and TypeScript knows the arg is a number
  const { data } = useGetUserQuery(userId ?? skipToken);
  // ...
}
```

`skipToken` is preferred over `{ skip: true }` in TypeScript, because with `skip` you still
have to pass a (fake) argument of the right type.

### Lazy queries

A lazy query does not run on mount; you trigger it.

```tsx
function SearchBox() {
  const [trigger, { data, isFetching }, lastPromiseInfo] = useLazySearchQuery();
  const [q, setQ] = useState('');

  return (
    // trigger(arg, true): true = use cached data if it exists
    <form onSubmit={e => { e.preventDefault(); trigger(q, true); }}>
      <input value={q} onChange={e => setQ(e.target.value)} />
      {isFetching ? <Spinner /> : data?.map(r => <p key={r.id}>{r.name}</p>)}
    </form>
  );
}
```

`trigger(arg)` returns a promise with `.unwrap()`, handy for "load on click, then do
something with the result".

## Mutation hooks

```tsx
function NewPostForm() {
  const [addPost, { isLoading, isError, reset }] = useAddPostMutation();
  const [title, setTitle] = useState('');

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    try {
      const created = await addPost({ title, body: '', userId: 1 }).unwrap();
      setTitle('');
      toast(`Created post #${created.id}`);
    } catch (err) {
      toast('Could not create the post');
    }
  }

  return (
    <form onSubmit={onSubmit}>
      <input value={title} onChange={e => setTitle(e.target.value)} />
      <button disabled={isLoading}>Save</button>
      {isError && <p>Failed. <button type="button" onClick={reset}>Dismiss</button></p>}
    </form>
  );
}
```

:::note Mutations are not cached like queries
Each mutation call has its own request status, kept only while the hook is mounted. Use
`fixedCacheKey` (`useAddPostMutation({ fixedCacheKey: 'add-post' })`) if two components need
to share one mutation's status.
:::

## Cache lifetime

```ts
export const api = createApi({
  keepUnusedDataFor: 60,          // global default (seconds)
  endpoints: build => ({
    getCountries: build.query<Country[], void>({
      query: () => 'countries',
      keepUnusedDataFor: 3600,    // rarely changes: keep 1 hour after last use
    }),
  }),
});
```

```text
t=0s   <Countries> mounts           → fetch, subscription count 1
t=20s  <Countries> unmounts         → count 0, start 3600s timer
t=50s  <Countries> mounts again     → cache hit, no request, timer cancelled
```

## Tags and invalidation

:::eli10 Sticky labels on boxes
Every box of data in the cache gets sticky labels like "Post" or "Post 5". When you change
something on the server, you shout a label: "Post 5 changed!". Every box with that label is
thrown away and fetched fresh, but only if someone is still using it.
:::

- `providesTags`: on a **query**, which tags this cache entry holds.
- `invalidatesTags`: on a **mutation**, which tags become stale when it succeeds.

```ts
export const postsApi = createApi({
  reducerPath: 'api',
  baseQuery: fetchBaseQuery({ baseUrl: '/api' }),
  tagTypes: ['Post'],
  endpoints: build => ({
    getPosts: build.query<Post[], void>({
      query: () => 'posts',
      providesTags: result =>
        result
          ? [
              ...result.map(({ id }) => ({ type: 'Post' as const, id })),
              { type: 'Post' as const, id: 'LIST' },
            ]
          : [{ type: 'Post' as const, id: 'LIST' }],
    }),
    getPost: build.query<Post, number>({
      query: id => `posts/${id}`,
      providesTags: (result, error, id) => [{ type: 'Post', id }],
    }),
    addPost: build.mutation<Post, Omit<Post, 'id'>>({
      query: body => ({ url: 'posts', method: 'POST', body }),
      invalidatesTags: [{ type: 'Post', id: 'LIST' }],          // list must refetch
    }),
    updatePost: build.mutation<Post, Pick<Post, 'id'> & Partial<Post>>({
      query: ({ id, ...patch }) => ({ url: `posts/${id}`, method: 'PATCH', body: patch }),
      // only that post
      invalidatesTags: (result, error, { id }) => [{ type: 'Post', id }],
    }),
    deletePost: build.mutation<void, number>({
      query: id => ({ url: `posts/${id}`, method: 'DELETE' }),
      invalidatesTags: (result, error, id) => [
        { type: 'Post', id },
        { type: 'Post', id: 'LIST' },
      ],
    }),
  }),
});
```

```mermaid
flowchart LR
  M["updatePost id 5 succeeds"] -->|"invalidates Post 5"| MW["api middleware"]
  MW --> A["getPosts provides Post 5 and LIST"]
  MW --> B["getPost 5 provides Post 5"]
  MW -.-> C["getPost 7 provides Post 7 - untouched"]
  A -->|"refetch"| S["Server"]
  B -->|"refetch"| S
```

| Mutation invalidates | Refetches |
|----------------------|-----------|
| `'Post'` (type only) | every entry providing any `Post` tag |
| `{ type: 'Post', id: 5 }` | entries providing `Post 5` (detail and the list) |
| `{ type: 'Post', id: 'LIST' }` | only entries providing the LIST tag |

:::concept Why the LIST tag pattern
Adding a post cannot invalidate `Post 99` because the new post's id is unknown before it
exists. A synthetic `LIST` id marks "the collection as a whole". Creating invalidates the
LIST (list refetches; detail pages stay cached). Updating invalidates only that id (both the
list and detail that contain it refetch). This minimizes network traffic.
:::

:::warning Invalidation only refetches subscribed entries
Invalidated entries that have no active subscribers are not refetched immediately; they are
marked stale and refetched the next time a component subscribes. Also, `invalidatesTags` only
runs after a **successful** mutation by default (the function form receives `error` so you
can decide otherwise).
:::

## Polling

```tsx
function LiveScores() {
  const { data } = useGetScoresQuery(undefined, {
    pollingInterval: 5000,
    skipPollingIfUnfocused: true,
  });
  return <Scoreboard scores={data} />;
}
```

Several components polling the same entry with different intervals: the **shortest**
interval wins.

## transformResponse and transformErrorResponse

```ts
interface ApiEnvelope<T> { data: T; meta: { total: number } }

getUsers: build.query<{ users: User[]; total: number }, number>({
  query: page => `users?page=${page}`,
  transformResponse: (response: ApiEnvelope<User[]>, meta, arg) => ({
    users: response.data,
    total: response.meta.total,
  }),
  transformErrorResponse: (response, meta, arg) =>
    ({ status: response.status, message: (response.data as any)?.message ?? 'Error' }),
}),
```

Normalizing a list with an entity adapter for fast lookups:

```ts
const usersAdapter = createEntityAdapter<User>();

getUsersNormalized: build.query<EntityState<User, number>, void>({
  query: () => 'users',
  transformResponse: (res: User[]) =>
    usersAdapter.setAll(usersAdapter.getInitialState(), res),
}),
```

## Optimistic and pessimistic updates

:::eli10 Writing in pencil versus waiting for the stamp
**Optimistic:** you write the change in your notebook in pencil straight away, so it feels
instant. If the office later says "rejected", you rub it out. **Pessimistic:** you wait for
the office's official stamp first, then write the change in pen. Slower to show, never wrong.
:::

Both use `onQueryStarted` on the mutation and `api.util.updateQueryData` to edit a cached
query result with an Immer recipe.

### Optimistic update

```ts
updatePost: build.mutation<Post, Pick<Post, 'id'> & Partial<Post>>({
  query: ({ id, ...patch }) => ({ url: `posts/${id}`, method: 'PATCH', body: patch }),
  async onQueryStarted({ id, ...patch }, { dispatch, queryFulfilled }) {
    // 1. Patch the cache immediately
    const patchResult = dispatch(
      api.util.updateQueryData('getPost', id, draft => {
        Object.assign(draft, patch);
      }),
    );
    try {
      await queryFulfilled;      // 2. wait for the server
    } catch {
      patchResult.undo();        // 3. roll back on failure
      // optionally: dispatch(api.util.invalidateTags([{ type: 'Post', id }]))
    }
  },
}),
```

### Pessimistic update

```ts
updatePost: build.mutation<Post, Pick<Post, 'id'> & Partial<Post>>({
  query: ({ id, ...patch }) => ({ url: `posts/${id}`, method: 'PATCH', body: patch }),
  async onQueryStarted({ id }, { dispatch, queryFulfilled }) {
    try {
      const { data: updated } = await queryFulfilled; // wait first
      dispatch(api.util.updateQueryData('getPost', id, draft => {
        Object.assign(draft, updated);
      }));
      // Or create the entry even if nobody has fetched it yet:
      // dispatch(api.util.upsertQueryData('getPost', id, updated));
    } catch {
      // server rejected: nothing to undo
    }
  },
}),
```

Updating the list cache too:

```ts
dispatch(api.util.updateQueryData('getPosts', undefined, draft => {
  const post = draft.find(p => p.id === id);
  if (post) Object.assign(post, patch);
}));
```

:::tip Pick the strategy per action
Optimistic for cheap, likely-to-succeed actions where speed matters (likes, toggles,
reordering). Pessimistic (or plain tag invalidation) for things the server may reject or
change (payments, form submissions with validation). Tag invalidation is the simplest and
always correct; use manual cache updates to save a round trip.
:::

## Streaming updates (websockets)

```ts
getMessages: build.query<Message[], string>({
  query: channel => `messages/${channel}`,
  async onCacheEntryAdded(
    channel,
    { updateCachedData, cacheDataLoaded, cacheEntryRemoved },
  ) {
    const ws = new WebSocket(`wss://chat.example.com/${channel}`);
    try {
      await cacheDataLoaded;                       // wait for the initial fetch
      ws.addEventListener('message', event => {
        const msg = JSON.parse(event.data) as Message;
        updateCachedData(draft => { draft.push(msg); });
      });
    } catch {
      // cache entry removed before data loaded
    }
    await cacheEntryRemoved;                       // last subscriber gone + timer ended
    ws.close();
  },
}),
```

## Code splitting with injectEndpoints

```ts
// services/api.ts — empty base API
export const api = createApi({
  reducerPath: 'api',
  baseQuery: baseQueryWithReauth,
  tagTypes: ['Post', 'User', 'Product'],
  endpoints: () => ({}),
});
```

```ts
// features/users/usersApi.ts — loaded with the users feature
import { api } from '../../services/api';

export const usersApi = api.injectEndpoints({
  endpoints: build => ({
    getUsers: build.query<User[], void>({ query: () => 'users', providesTags: ['User'] }),
    getUser: build.query<User, number>({ query: id => `users/${id}` }),
  }),
  overrideExisting: false, // warn (dev) instead of silently replacing duplicate names
});

export const { useGetUsersQuery, useGetUserQuery } = usersApi;
```

`injectEndpoints` returns the **same** API object with new endpoints typed in. The reducer and
middleware already in the store handle them, so lazy-loaded routes can bring their own
endpoints. `api.enhanceEndpoints({ addTagTypes, endpoints: { getUser: { providesTags } } })`
adds tags or options to existing (for example, code-generated) endpoints.

## Prefetching

Load data **before** the user needs it, for instance on hover.

```tsx
function PostLink({ id }: { id: number }) {
  const prefetchPost = api.usePrefetch('getPost', { ifOlderThan: 30 }); // seconds
  return (
    <Link to={`/posts/${id}`} onMouseEnter={() => prefetchPost(id)}>
      Post {id}
    </Link>
  );
}
```

```ts
// Outside React, e.g. in a React Router loader
export async function postLoader({ params }: LoaderFunctionArgs) {
  const promise = store.dispatch(api.endpoints.getPost.initiate(Number(params.id)));
  try {
    return await promise.unwrap();
  } finally {
    promise.unsubscribe(); // initiate adds a subscription: always release it
  }
}
```

:::warning initiate() subscribes
`dispatch(endpoint.initiate(arg))` adds a cache subscription, just like a mounted hook. If
you never call `.unsubscribe()`, the entry is never cleaned up. `api.util.prefetch(...)` does
not keep a subscription. Reading cached data without fetching:
`api.endpoints.getPost.select(5)(store.getState())`.
:::

## Error handling

Errors in `error` are one of two shapes:

```ts
// From fetchBaseQuery
type FetchBaseQueryError =
  | { status: number; data: unknown }                   // HTTP error, e.g. 404 with body
  | { status: 'FETCH_ERROR'; data?: undefined; error: string } // network failure
  | { status: 'PARSING_ERROR'; originalStatus: number; data: string; error: string }
  | { status: 'TIMEOUT_ERROR'; data?: undefined; error: string }
  | { status: 'CUSTOM_ERROR'; data?: unknown; error: string };

// From a thrown exception in code (e.g. transformResponse)
interface SerializedError {
  name?: string; message?: string; stack?: string; code?: string;
}
```

```ts
// utils/apiErrors.ts
import type { FetchBaseQueryError } from '@reduxjs/toolkit/query';

export function isFetchBaseQueryError(e: unknown): e is FetchBaseQueryError {
  return typeof e === 'object' && e != null && 'status' in e;
}

export function errorMessage(e: unknown): string {
  if (isFetchBaseQueryError(e)) {
    if (typeof e.status === 'number') {
      return (e.data as { message?: string } | undefined)?.message ?? `HTTP ${e.status}`;
    }
    return 'error' in e ? e.error : 'Network error';
  }
  if (typeof e === 'object' && e && 'message' in e) return String(e.message);
  return 'Unknown error';
}
```

Central error handling with a middleware that matches every rejected RTK Query call:

```ts
import { isRejectedWithValue, type Middleware } from '@reduxjs/toolkit';

export const rtkQueryErrorLogger: Middleware = () => next => action => {
  if (isRejectedWithValue(action)) {
    const status = (action.payload as FetchBaseQueryError)?.status;
    if (status !== 401) toast.error(errorMessage(action.payload));
  }
  return next(action);
};
```

## Re-auth: refreshing an expired token

A custom `baseQuery` wraps `fetchBaseQuery`. On a `401`, it calls the refresh endpoint once,
stores the new token, then retries the original request. A **mutex** makes sure ten parallel
401s trigger **one** refresh, not ten.

```ts
// services/baseQueryWithReauth.ts
import {
  fetchBaseQuery, type BaseQueryFn, type FetchArgs, type FetchBaseQueryError,
} from '@reduxjs/toolkit/query';
import { Mutex } from 'async-mutex';
import { tokenReceived, loggedOut } from '../features/auth/authSlice';
import type { RootState } from '../app/store';

const mutex = new Mutex();

const rawBaseQuery = fetchBaseQuery({
  baseUrl: '/api',
  credentials: 'include', // refresh token lives in an httpOnly cookie
  prepareHeaders: (headers, { getState }) => {
    const token = (getState() as RootState).auth.accessToken;
    if (token) headers.set('Authorization', `Bearer ${token}`);
    return headers;
  },
});

export const baseQueryWithReauth: BaseQueryFn<
  string | FetchArgs, unknown, FetchBaseQueryError
> = async (args, api, extraOptions) => {
  await mutex.waitForUnlock();                 // wait if a refresh is already running
  let result = await rawBaseQuery(args, api, extraOptions);

  if (result.error?.status === 401) {
    if (!mutex.isLocked()) {
      const release = await mutex.acquire();
      try {
        const refresh = await rawBaseQuery(
          { url: '/auth/refresh', method: 'POST' }, api, extraOptions,
        );
        if (refresh.data) {
          api.dispatch(tokenReceived(refresh.data as { accessToken: string }));
          result = await rawBaseQuery(args, api, extraOptions); // retry original
        } else {
          api.dispatch(loggedOut());
        }
      } finally {
        release();
      }
    } else {
      await mutex.waitForUnlock();             // another call refreshed: just retry
      result = await rawBaseQuery(args, api, extraOptions);
    }
  }
  return result;
};
```

```mermaid
sequenceDiagram
  participant Q as Query
  participant B as baseQueryWithReauth
  participant API as Server
  Q->>B: request posts
  B->>API: GET posts with old token
  API-->>B: 401 Unauthorized
  B->>B: acquire mutex
  B->>API: POST auth refresh with cookie
  API-->>B: new access token
  B->>B: dispatch tokenReceived and release
  B->>API: retry GET posts with new token
  API-->>B: 200 posts
  B-->>Q: data
```

:::tip Retries for flaky networks
RTK Query exports `retry`: `baseQuery: retry(fetchBaseQuery({ baseUrl }), { maxRetries: 3 })`
retries failed requests with exponential backoff. Call `retry.fail(error)` inside a custom
base query to stop retrying (for example on 4xx errors).
:::

## queryFn: when it is not a simple HTTP call

```ts
getCurrentPosition: build.query<GeolocationCoordinates, void>({
  queryFn: () =>
    new Promise(resolve => {
      navigator.geolocation.getCurrentPosition(
        pos => resolve({ data: pos.coords }),
        err => resolve({ error: { status: 'CUSTOM_ERROR', error: err.message } }),
      );
    }),
}),
```

`queryFn` must return `{ data }` or `{ error }`, never throw. It is how you wrap Firebase,
GraphQL clients, IndexedDB or several requests combined.

:::note Infinite queries
RTK 2.6 added `build.infiniteQuery` with `getNextPageParam` / `getPreviousPageParam` and a
`useXInfiniteQuery` hook that returns `data.pages` and `fetchNextPage()`, for "load more" and
infinite scroll lists, similar to TanStack Query's `useInfiniteQuery`.
:::

## RTK Query vs TanStack Query

| | RTK Query | TanStack Query 5 |
|---|---|---|
| Lives in | The Redux store (`api` slice) | Its own `QueryClient` cache |
| API style | Endpoints defined centrally in `createApi` | `useQuery({ queryKey, queryFn })` anywhere |
| Invalidation | Tags (`providesTags`/`invalidatesTags`) | Query keys (`invalidateQueries`) |
| DevTools | Redux DevTools (+ RTK Query panel) | TanStack Query DevTools |
| Code generation | OpenAPI and GraphQL codegen | Community tools |
| Infinite queries | Yes (2.6+) | Yes, very mature |
| Bundle | Included with RTK | Separate package |
| Best when | App already uses Redux; want one store and DevTools for everything | No Redux, or want the richest server-state toolkit |

:::tip Do not use both for the same data
Both are excellent. Pick one per app for server state. If you use Redux Toolkit for client
state, RTK Query avoids a second cache and lets listeners and slices react to API actions
(`api.endpoints.getUser.matchFulfilled`).
:::

## Pagination and "load more" lists

For classic page-by-page tables, just put the page in the argument: each page is its own
cache entry, and going back to page 1 is instant.

```tsx
const [page, setPage] = useState(1);
const { data, isFetching } = useGetPostsPageQuery(page);
// Prefetch the next page so "Next" feels instant
const prefetchPage = api.usePrefetch('getPostsPage');
useEffect(() => { prefetchPage(page + 1); }, [page, prefetchPage]);
```

For an infinite "load more" list in one cache entry, merge pages into a single array:

```ts
getFeed: build.query<Post[], number>({
  query: page => `feed?page=${page}`,
  // One cache entry for all pages: ignore the page in the cache key
  serializeQueryArgs: ({ endpointName }) => endpointName,
  // Append new items to the cached array (Immer draft)
  merge: (currentCache, newItems) => { currentCache.push(...newItems); },
  // Still refetch when the page argument changes
  forceRefetch: ({ currentArg, previousArg }) => currentArg !== previousArg,
}),
```

With RTK 2.6+, prefer `build.infiniteQuery`, which tracks pages and page params for you.

## Clearing the cache on logout

Cached data belongs to the logged-in user. When they log out, wipe it so the next user never
sees it.

```ts
startAppListening({
  actionCreator: loggedOut,
  effect: (_action, listenerApi) => {
    listenerApi.dispatch(api.util.resetApiState()); // removes every cache entry
  },
});
```

:::warning Stale data across users
Forgetting `resetApiState()` on logout is a real security bug in shared-device apps: the
next user can briefly see the previous user's cached profile or orders before refetching.
:::

## Generating endpoints from an API spec

For large backends, write no endpoints by hand: generate them from an OpenAPI (Swagger)
spec.

```ts
// openapi-config.ts
import type { ConfigFile } from '@rtk-query/codegen-openapi';

const config: ConfigFile = {
  schemaFile: 'https://api.example.com/openapi.json',
  apiFile: './src/services/api.ts',      // your empty base createApi
  apiImport: 'api',
  outputFile: './src/services/generatedApi.ts',
  exportName: 'generatedApi',
  hooks: true,
};
export default config;
```

```bash
npx @rtk-query/codegen-openapi openapi-config.ts
```

The generator calls `api.injectEndpoints` with fully typed endpoints and hooks. Add tags
afterwards with `generatedApi.enhanceEndpoints({ addTagTypes, endpoints: { ... } })`, so
regenerating never overwrites your cache rules.

## Practice

:::question Q1. Why does server state need a different tool than client state?
**Answer:** The server owns it, it can change without the client knowing, it must be fetched
with loading and error states, many components share it, and it goes stale after mutations.
That needs caching, de-duplication, invalidation, refetching and cleanup, which RTK Query
provides out of the box.
:::

:::question Q2. What is the cache key of useGetPostQuery(5) and what happens when two components use it?
**Answer:** The key is the endpoint name plus serialized arg, like `getPost(5)`. Both
components subscribe to the same entry; only one request is sent, and both read the same
data. When both unmount, the entry is removed after `keepUnusedDataFor` seconds.
:::

:::question Q3. What is the difference between data and currentData?
**Answer:** `data` is the last successful result for this hook, even if the argument has since
changed and the new one is still loading. `currentData` is only the result for the current
argument, so it is `undefined` while a new argument loads. Use `currentData` when showing old
data for a new argument would be misleading.
:::

:::question Q4. Explain providesTags and invalidatesTags with the LIST pattern.
**Answer:** Queries declare tags they provide (each item `{ type: 'Post', id }` and a
`{ type: 'Post', id: 'LIST' }`). Mutations declare tags they invalidate. Create invalidates
LIST (list refetches), update invalidates `Post id` (list and that detail refetch), delete
invalidates both. Only subscribed entries refetch immediately.
:::

:::question Q5. How does an optimistic update roll back?
**Answer:** `dispatch(api.util.updateQueryData(...))` returns a patch result containing the
Immer inverse patches. If `await queryFulfilled` throws, calling `patchResult.undo()` applies
the inverse patches and restores the cache.
:::

:::question Q6. Why use skipToken instead of skip: true?
**Answer:** With `skipToken` you pass it in place of the argument, so TypeScript does not
require a fake value of the arg type, and the query does not run. It reads naturally:
`useGetUserQuery(id ?? skipToken)`.
:::

:::question Q7. Why does the re-auth baseQuery use a mutex?
**Answer:** Several requests can fail with 401 at the same time. Without a lock, each would
call the refresh endpoint, causing duplicate refreshes and possibly invalidating each other's
refresh tokens. The mutex lets the first caller refresh while others wait and then retry with
the new token.
:::

:::question Q8. What must you do after dispatch(api.endpoints.x.initiate(arg))?
**Answer:** Call `.unsubscribe()` on the returned object when you no longer need the data,
because `initiate` adds a cache subscription. Otherwise the entry never expires. Use
`api.util.prefetch` when you only want to warm the cache.
:::

:::exercise A todo API with tags and an optimistic toggle
Create an API with `getTodos`, `addTodo`, `toggleTodo` and `deleteTodo` using the LIST
pattern. Make `toggleTodo` optimistic on the `getTodos` cache.

**Solution**

```ts
interface Todo { id: number; text: string; done: boolean }

export const todoApi = createApi({
  reducerPath: 'todoApi',
  baseQuery: fetchBaseQuery({ baseUrl: '/api' }),
  tagTypes: ['Todo'],
  endpoints: build => ({
    getTodos: build.query<Todo[], void>({
      query: () => 'todos',
      providesTags: r => [
        ...(r ?? []).map(t => ({ type: 'Todo' as const, id: t.id })),
        { type: 'Todo' as const, id: 'LIST' },
      ],
    }),
    addTodo: build.mutation<Todo, string>({
      query: text => ({ url: 'todos', method: 'POST', body: { text, done: false } }),
      invalidatesTags: [{ type: 'Todo', id: 'LIST' }],
    }),
    toggleTodo: build.mutation<Todo, Todo>({
      query: t => ({ url: `todos/${t.id}`, method: 'PATCH', body: { done: !t.done } }),
      async onQueryStarted(t, { dispatch, queryFulfilled }) {
        const patch = dispatch(todoApi.util.updateQueryData('getTodos', undefined, d => {
          const item = d.find(x => x.id === t.id);
          if (item) item.done = !item.done;
        }));
        try { await queryFulfilled; } catch { patch.undo(); }
      },
    }),
    deleteTodo: build.mutation<void, number>({
      query: id => ({ url: `todos/${id}`, method: 'DELETE' }),
      invalidatesTags: (r, e, id) => [{ type: 'Todo', id }, { type: 'Todo', id: 'LIST' }],
    }),
  }),
});

export const {
  useGetTodosQuery, useAddTodoMutation, useToggleTodoMutation, useDeleteTodoMutation,
} = todoApi;
```

Why it works: the list provides per-item and LIST tags, so each mutation refetches exactly
what it affects. The toggle has no `invalidatesTags`, because the optimistic patch already
updated the cache; on failure it rolls back.
:::

:::exercise Dependent queries
Show a user's profile and then their posts, where the posts query needs the user's
`teamId` from the first query. Do not fire the second request until the first succeeds.

**Solution**

```tsx
function UserWithTeamPosts({ userId }: { userId: number }) {
  const { data: user, isLoading } = useGetUserQuery(userId);
  const { data: posts, isFetching } = useGetTeamPostsQuery(user?.teamId ?? skipToken);

  if (isLoading) return <Spinner />;
  if (!user) return <p>User not found</p>;
  return (
    <section>
      <h2>{user.name}</h2>
      {isFetching ? <Spinner /> : posts?.map(p => <p key={p.id}>{p.title}</p>)}
    </section>
  );
}
```

Why it works: until `user` arrives, the second hook receives `skipToken` and stays idle.
When `user.teamId` exists, the argument changes and the hook fetches automatically.
:::

:::exercise Global 401 and toast handling
Write a middleware that logs the user out on any rejected RTK Query call with status 401
(after the re-auth wrapper has failed) and shows a toast for 5xx errors. Register it.

**Solution**

```ts
import { isRejectedWithValue, type Middleware } from '@reduxjs/toolkit';
import type { FetchBaseQueryError } from '@reduxjs/toolkit/query';
import { loggedOut } from '../features/auth/authSlice';

export const apiErrorMiddleware: Middleware = ({ dispatch }) => next => action => {
  if (isRejectedWithValue(action)) {
    const err = action.payload as FetchBaseQueryError;
    if (err.status === 401) dispatch(loggedOut());
    else if (typeof err.status === 'number' && err.status >= 500) {
      toast.error('Server problem. Please try again.');
    }
  }
  return next(action);
};

export const store = configureStore({
  reducer: { [api.reducerPath]: api.reducer, auth: authReducer },
  middleware: gDM => gDM().concat(api.middleware, apiErrorMiddleware),
});
```

Why it works: RTK Query errors from `baseQuery` are delivered as `rejectWithValue`, so
`isRejectedWithValue` matches every failed query and mutation. One middleware replaces
error-handling code in every component.
:::

:::remember
- Server state is a cache of someone else's data; RTK Query manages it inside Redux.
- `createApi` + `fetchBaseQuery` + endpoints → reducer, middleware and typed hooks.
- Cache key = endpoint + argument; hooks subscribe; unused entries expire after
  `keepUnusedDataFor`.
- `isLoading` = first load; `isFetching` = any request; `currentData` = current arg only.
- Tags connect mutations to queries; use per-id tags plus a `LIST` tag.
- `skipToken`, lazy queries, polling, `selectFromResult` and prefetching tune fetching.
- Optimistic: patch with `updateQueryData`, `undo()` on failure. Pessimistic: patch after
  `queryFulfilled`.
- Wrap `fetchBaseQuery` for re-auth with a mutex; split endpoints with `injectEndpoints`.
:::
