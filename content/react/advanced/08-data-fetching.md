# Data Fetching the Right Way

:::goals
- See exactly why "fetch in `useEffect`" breaks down: races, waterfalls, no cache
- Understand server state vs client state
- Use TanStack Query 5: `QueryClient`, query keys, `useQuery`, `staleTime` vs `gcTime`
- Handle dependent and parallel queries, pagination and infinite scrolling
- Change data with mutations, invalidation and optimistic updates (two approaches)
- Prefetch, use Suspense mode, and hydrate server-fetched data
- Compare with SWR, React Router loaders and React Server Components
:::

## The problem with fetching in effects

:::eli10 Asking the same question again and again
Imagine asking your teacher "What's today's homework?" every time you open your
notebook, forgetting the answer each time, and sometimes getting yesterday's answer
after today's because the answers arrive in the wrong order. That's a raw
`fetch` inside `useEffect`.
:::

The "classic" pattern:

```jsx
function UserProfile({ userId }) {
  const [user, setUser] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    fetch(`/api/users/${userId}`)
      .then(r => r.json())
      .then(setUser)
      .catch(setError)
      .finally(() => setLoading(false));
  }, [userId]);

  if (loading) return <Spinner />;
  if (error) return <p>Error!</p>;
  return <h1>{user.name}</h1>;
}
```

It looks fine, but it has many problems:

1. **Race conditions.** Switch from user 1 to user 2 quickly. If user 1's response
   arrives **after** user 2's, the screen shows user 1 while the URL says user 2.
2. **No cache.** Navigate away and back: spinner again, same request again. Two
   components needing the same user fire two requests.
3. **Waterfalls.** Fetching only starts after the component renders and commits. A child
   that fetches only starts after the parent's data arrived.
4. **No retries, no refetch on focus/reconnect, no stale-data handling.**
5. **Lots of boilerplate** for loading, error and data in every component.
6. **No SSR story**: effects don't run on the server.

### Fixing just the race condition

```jsx
useEffect(() => {
  const controller = new AbortController();
  fetch(`/api/users/${userId}`, { signal: controller.signal })
    .then(r => r.json())
    .then(setUser)
    .catch(err => {
      if (err.name !== "AbortError") setError(err);
    });
  return () => controller.abort(); // the old request is cancelled on change/unmount
}, [userId]);
```

Even this "correct" version still has problems 2–6. Solving all of them yourself means
writing a caching library. Use one instead.

:::note What the React docs recommend
The official React docs suggest fetching data through a framework (Next.js, React
Router) or a client-side cache library (TanStack Query, SWR, RTK Query) instead of raw
effects, for exactly these reasons.
:::

## Server state vs client state

:::eli10 Your diary vs the library catalog
Client state is your diary: only you write it, and it's always correct (is the menu
open? what did I type?). Server state is the library catalog: someone else owns it, it
can change without you knowing, and your copy may be out of date.
:::

| Client state | Server state |
|---|---|
| Owned by the browser | Owned by a remote server |
| Always up to date | Can be stale |
| Synchronous | Asynchronous |
| Modal open, form drafts, theme | Users, orders, products |
| `useState`, Context, Redux, Zustand | TanStack Query, SWR, RTK Query, RSC |

Mixing them (putting fetched lists in Redux or Context by hand) is the source of most
"stale data" bugs. TanStack Query is a **server-state cache**.

## TanStack Query: setup

```bash
npm install @tanstack/react-query @tanstack/react-query-devtools
```

```jsx
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ReactQueryDevtools } from "@tanstack/react-query-devtools";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000, // treat data as fresh for 1 minute (default is 0)
    },
  },
});

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <Routes />
      <ReactQueryDevtools initialIsOpen={false} />
    </QueryClientProvider>
  );
}
```

The `QueryClient` holds the **cache**. Create it **once** (outside components, or in
`useState(() => new QueryClient())`), never on every render.

## `useQuery` and query keys

:::eli10 Labelled jars in a pantry
Each piece of server data goes in a jar with a label like `["user", 42]`. Anyone who
asks for that label gets the same jar. If the jar is empty or old, someone goes to the
shop (the server) to refill it.
:::

```jsx
import { useQuery } from "@tanstack/react-query";

async function fetchUser(id, signal) {
  const res = await fetch(`/api/users/${id}`, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`); // fetch doesn't throw on 404/500
  return res.json();
}

function UserProfile({ userId }) {
  const { data, error, isPending, isError, isFetching } = useQuery({
    queryKey: ["users", userId],
    queryFn: ({ signal }) => fetchUser(userId, signal),
  });

  if (isPending) return <Spinner />;
  if (isError) return <p role="alert">{error.message}</p>;
  return (
    <h1>
      {data.name} {isFetching && <small>(refreshing…)</small>}
    </h1>
  );
}
```

Key rules for **query keys**:

- A key is an **array** that uniquely describes the data. Include **every variable** the
  `queryFn` uses (`["users", userId]`, `["todos", { status, page }]`).
- When the key changes, TanStack Query fetches the new data (and keeps both cached).
- Keys are hashed deterministically: `{ a: 1, b: 2 }` and `{ b: 2, a: 1 }` match.
- Keys are hierarchical, which makes invalidation easy:
  `invalidateQueries({ queryKey: ["users"] })` hits `["users"]`, `["users", 5]`, ...

:::tip Query key factories and `queryOptions`
Keep keys and fetchers together so they never drift apart:

```js
import { queryOptions } from "@tanstack/react-query";

export const userQueries = {
  all: () => ["users"],
  detail: id =>
    queryOptions({
      queryKey: ["users", id],
      queryFn: ({ signal }) => fetchUser(id, signal),
      staleTime: 5 * 60_000,
    }),
};

// useQuery(userQueries.detail(id));  queryClient.prefetchQuery(userQueries.detail(id))
```
:::

### Status flags in v5

| Flag | Meaning |
|---|---|
| `status: "pending"` / `isPending` | No data yet |
| `status: "error"` / `isError` | The last fetch failed |
| `status: "success"` / `isSuccess` | We have data |
| `fetchStatus: "fetching"` / `isFetching` | A request is in flight (also background refetches) |
| `fetchStatus: "paused"` | Wanted to fetch but offline |
| `isLoading` | `isPending && isFetching` (first load in progress) |

:::note v4 to v5 renames
In v5, `cacheTime` became `gcTime`, the `"loading"` status became `"pending"`
(`isLoading` became `isPending`), `keepPreviousData: true` became
`placeholderData: keepPreviousData`, and `useQuery` accepts only the single object form.
:::

## `staleTime` vs `gcTime`

:::eli10 Milk in the fridge
`staleTime` is the "best before" date: until then, the milk is fresh and you just drink
it. After it, you still drink it, but you buy fresh milk in the background.
`gcTime` is how long an **unused** carton stays in the fridge before it's thrown out.
:::

- **`staleTime`** (default **0**): how long data is considered **fresh**. Fresh data is
  served from cache with **no** request. Stale data is still served instantly, but a
  **background refetch** happens on certain triggers.
- **`gcTime`** (default **5 minutes**): how long **inactive** data (no component using
  it) stays in memory before garbage collection.

```text
fetch done ──► fresh ──(staleTime)──► stale ──► refetch on trigger
last observer unmounts ──► inactive ──(gcTime)──► removed from cache
```

Choose `staleTime` per data type: a user's profile can be fresh for minutes; stock prices
for seconds; a country list forever (`staleTime: Infinity`).

### Refetch triggers (for stale data)

- A new component using the query **mounts** (`refetchOnMount`)
- The window regains **focus** (`refetchOnWindowFocus`)
- The network **reconnects** (`refetchOnReconnect`)
- A polling interval (`refetchInterval`)
- Manual `refetch()` or `invalidateQueries`

:::warning "It refetches every time I switch tabs!"
With the default `staleTime: 0`, every focus refetches. That's by design (always
up-to-date), but often too eager. Raise `staleTime` rather than turning off
`refetchOnWindowFocus` everywhere. Failed queries also **retry 3 times** with back-off
by default on the client, so errors appear after a few seconds — set `retry` as needed.
:::

## Dependent and parallel queries

### Dependent: wait for something first

```jsx
function UserProjects({ email }) {
  const { data: user } = useQuery({
    queryKey: ["users", "byEmail", email],
    queryFn: () => getUserByEmail(email),
  });

  const userId = user?.id;
  const { data: projects } = useQuery({
    queryKey: ["projects", { userId }],
    queryFn: () => getProjects(userId),
    enabled: !!userId, // does not run until userId exists
  });
  // ...
}
```

A dependent query is a **waterfall by design**. If you control the API, prefer one
endpoint that returns both.

### Parallel: several at once

Separate `useQuery` calls in one component already run in parallel. For a dynamic number
of queries, use `useQueries`:

```jsx
import { useQueries } from "@tanstack/react-query";

function TeamAvatars({ userIds }) {
  const results = useQueries({
    queries: userIds.map(id => userQueries.detail(id)),
    combine: results => ({
      users: results.map(r => r.data).filter(Boolean),
      pending: results.some(r => r.isPending),
    }),
  });
  if (results.pending) return <Spinner />;
  return results.users.map(u => <Avatar key={u.id} user={u} />);
}
```

## Pagination and infinite queries

### Paginated with smooth page changes

```jsx
import { keepPreviousData, useQuery } from "@tanstack/react-query";

function Products() {
  const [page, setPage] = useState(1);
  const { data, isPlaceholderData, isFetching } = useQuery({
    queryKey: ["products", { page }],
    queryFn: () => fetchProducts(page),
    placeholderData: keepPreviousData, // show page 1 while page 2 loads
  });

  return (
    <>
      <ProductGrid items={data?.items ?? []} dimmed={isPlaceholderData} />
      <button onClick={() => setPage(p => p - 1)} disabled={page === 1}>Prev</button>
      <button
        onClick={() => setPage(p => p + 1)}
        disabled={isPlaceholderData || !data?.hasMore}
      >
        Next
      </button>
      {isFetching && <small>Loading…</small>}
    </>
  );
}
```

### Infinite scrolling with `useInfiniteQuery`

```jsx
import { useInfiniteQuery } from "@tanstack/react-query";

function Feed() {
  const { data, fetchNextPage, hasNextPage, isFetchingNextPage, status } =
    useInfiniteQuery({
      queryKey: ["feed"],
      queryFn: ({ pageParam, signal }) =>
        fetch(`/api/feed?cursor=${pageParam}`, { signal }).then(r => r.json()),
      initialPageParam: 0, // required in v5
      getNextPageParam: lastPage => lastPage.nextCursor ?? undefined, // undefined = end
    });

  if (status === "pending") return <Spinner />;

  return (
    <>
      {data.pages.map(page =>
        page.posts.map(post => <PostCard key={post.id} post={post} />)
      )}
      <button
        onClick={() => fetchNextPage()}
        disabled={!hasNextPage || isFetchingNextPage}
      >
        {isFetchingNextPage ? "Loading…" : hasNextPage ? "Load more" : "No more posts"}
      </button>
    </>
  );
}
```

Trigger `fetchNextPage` automatically with an `IntersectionObserver` on a sentinel
element at the end of the list. For very long feeds, set `maxPages` to cap memory and
combine with virtualization (Chapter 1).

## Mutations and invalidation

:::eli10 Changing the catalog
A query **reads** the library catalog. A mutation **changes** it ("add this book"). After
you change it, you mark the related jars as "old" so they get refilled.
:::

```jsx
import { useMutation, useQueryClient } from "@tanstack/react-query";

function AddTodo() {
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: newTodo =>
      fetch("/api/todos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newTodo),
      }).then(r => {
        if (!r.ok) throw new Error("Could not save");
        return r.json();
      }),
    onSuccess: () => {
      // Mark every todos query stale and refetch the active ones
      return queryClient.invalidateQueries({ queryKey: ["todos"] });
    },
  });

  return (
    <form
      onSubmit={e => {
        e.preventDefault();
        const title = new FormData(e.currentTarget).get("title");
        mutation.mutate({ title });
      }}
    >
      <input name="title" />
      <button disabled={mutation.isPending}>Add</button>
      {mutation.isError && <p role="alert">{mutation.error.message}</p>}
    </form>
  );
}
```

- `mutate(vars)` fires and forgets (errors go to `mutation.error`); `mutateAsync(vars)`
  returns a promise you can `await` (wrap in `try/catch`).
- Returning the `invalidateQueries` promise from `onSuccess` keeps the mutation
  "pending" until the refetch finishes, so the button stays disabled until fresh data is
  on screen.
- If the server returns the updated object, you can skip a refetch with
  `queryClient.setQueryData(["todos", todo.id], todo)`.

## Optimistic updates: two approaches

:::eli10 Saying "done!" before it's done
When you hand in your homework, you already feel it's done. If the teacher later says
"you forgot your name", you fix it. Optimistic updates show the change immediately and
undo it if the server says no.
:::

### Approach 1: via the UI (simpler)

Don't touch the cache; render the pending `variables` as a temporary item.

```jsx
function TodoList() {
  const { data: todos = [] } = useQuery({ queryKey: ["todos"], queryFn: fetchTodos });
  const queryClient = useQueryClient();
  const addTodo = useMutation({
    mutationFn: postTodo,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["todos"] }),
  });

  return (
    <ul>
      {todos.map(t => <li key={t.id}>{t.title}</li>)}
      {addTodo.isPending && <li style={{ opacity: 0.5 }}>{addTodo.variables.title}</li>}
      {addTodo.isError && (
        <li>
          {addTodo.variables.title} failed
          <button onClick={() => addTodo.mutate(addTodo.variables)}>Retry</button>
        </li>
      )}
    </ul>
  );
}
```

If the optimistic item must show in another component, use `useMutationState` with a
shared `mutationKey` to read pending variables from anywhere.

### Approach 2: via the cache (more powerful)

Write the expected result into the cache, keep a snapshot, roll back on error.

```jsx
const toggleTodo = useMutation({
  mutationFn: ({ id, done }) => patchTodo(id, { done }),

  onMutate: async ({ id, done }) => {
    await queryClient.cancelQueries({ queryKey: ["todos"] }); // avoid overwrites
    const previous = queryClient.getQueryData(["todos"]);
    queryClient.setQueryData(["todos"], old =>
      old.map(t => (t.id === id ? { ...t, done } : t))
    );
    return { previous }; // passed to onError/onSettled as the third argument
  },

  onError: (err, variables, context) => {
    queryClient.setQueryData(["todos"], context.previous); // roll back
    toast.error("Could not update todo");
  },

  onSettled: () => queryClient.invalidateQueries({ queryKey: ["todos"] }),
});
```

| | UI approach | Cache approach |
|---|---|---|
| Code | Small | More (snapshot, rollback) |
| Shows in | One place (or via `useMutationState`) | Everywhere that reads the query |
| Risk | Low | Must cancel in-flight refetches and roll back correctly |

:::note React 19 `useOptimistic`
For form Actions without TanStack Query, React 19's `useOptimistic` (Volume 2) does the
same job: show an optimistic value while an async Action is pending, automatically
reverting when it settles.
:::

## Prefetching

Fetch **before** the component needs it so it renders instantly:

```jsx
function ProductLink({ id }) {
  const queryClient = useQueryClient();
  return (
    <Link
      to={`/products/${id}`}
      onMouseEnter={() => queryClient.prefetchQuery(productQueries.detail(id))}
    >
      View
    </Link>
  );
}
```

`prefetchQuery` does nothing if fresh data is already cached, never throws, and returns
nothing. `ensureQueryData` returns cached data if present, otherwise fetches and returns
it — useful in route loaders.

## Suspense mode

```jsx
import { useSuspenseQuery } from "@tanstack/react-query";

function UserName({ id }) {
  const { data } = useSuspenseQuery(userQueries.detail(id)); // data is never undefined
  return <b>{data.name}</b>;
}

function Page({ id }) {
  return (
    <ErrorBoundary FallbackComponent={ErrorFallback}>
      <Suspense fallback={<Skeleton />}>
        <UserName id={id} />
      </Suspense>
    </ErrorBoundary>
  );
}
```

- Loading is handled by `<Suspense>`, errors by the error boundary.
- `enabled` and `placeholderData` don't exist on `useSuspenseQuery`.
- Two `useSuspenseQuery` calls in **one** component run **sequentially** (the first
  suspends before the second starts). Use `useSuspenseQueries` or prefetch to parallelize.
- Reset queries in the boundary's `onReset` (or use `QueryErrorResetBoundary`) so
  "Try again" really refetches.

## SSR and hydration

On the server, prefetch into a fresh `QueryClient`, **dehydrate** the cache into
serializable data, send it with the HTML, and **hydrate** it on the client. The client
starts with data, so there is no loading spinner and no duplicate request.

```jsx
// Next.js App Router: app/posts/page.jsx (a Server Component)
import { dehydrate, HydrationBoundary, QueryClient } from "@tanstack/react-query";
import { Posts } from "./Posts"; // a Client Component using useQuery(["posts"])

export default async function PostsPage() {
  const queryClient = new QueryClient(); // new client per request!
  await queryClient.prefetchQuery({ queryKey: ["posts"], queryFn: getPosts });

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <Posts />
    </HydrationBoundary>
  );
}
```

```jsx
// app/providers.jsx
"use client";
import { QueryClient, QueryClientProvider, isServer } from "@tanstack/react-query";

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { staleTime: 60_000 } }, // avoid instant refetch
  });
}

let browserQueryClient;
function getQueryClient() {
  if (isServer) return makeQueryClient();              // per request on the server
  return (browserQueryClient ??= makeQueryClient());   // one per browser tab
}

export function Providers({ children }) {
  const queryClient = getQueryClient();
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
```

:::warning Never share one QueryClient across server requests
A module-level `QueryClient` on the server would leak one user's data into another
user's page. Always create it per request on the server. On the client, set a
`staleTime` above 0 so hydrated data isn't immediately refetched.
:::

## SWR in comparison

SWR (by Vercel) follows the same "stale-while-revalidate" idea with a smaller API:

```jsx
import useSWR from "swr";

const fetcher = url => fetch(url).then(r => r.json());

function Profile() {
  const { data, error, isLoading, mutate } = useSWR("/api/me", fetcher);
  if (isLoading) return <Spinner />;
  if (error) return <p>Failed</p>;
  return <p>Hi {data.name}</p>;
}
```

| | TanStack Query | SWR |
|---|---|---|
| Size / API | Larger, many features | Small, minimal |
| Mutations | `useMutation` with lifecycle callbacks | `mutate()` / `useSWRMutation` |
| Devtools | Official devtools | Community tools |
| Cache control | `staleTime`, `gcTime`, fine-grained invalidation | Revalidation options, `dedupingInterval` |
| Good fit | Complex apps, heavy mutations | Simpler read-heavy apps, Next.js sites |

RTK Query (Volume 4) is the choice when you already use Redux Toolkit.

## Fetching in routers and Server Components (preview)

### React Router loaders

Loaders fetch **before** the route renders and in parallel for nested routes, removing
render-then-fetch waterfalls:

```jsx
import { createBrowserRouter, useLoaderData } from "react-router";

const router = createBrowserRouter([
  {
    path: "/users/:id",
    loader: async ({ params }) =>
      queryClient.ensureQueryData(userQueries.detail(params.id)),
    Component: UserPage,
  },
]);

function UserPage() {
  const user = useLoaderData(); // already loaded
  return <h1>{user.name}</h1>;
}
```

Combining loaders with `ensureQueryData` gives early fetching **and** the query cache.

### React Server Components

With RSC (Chapter 11), a component can be `async` and fetch on the server directly:

```jsx
// Server Component: no hooks, no client JS for this component
export default async function OrdersPage() {
  const orders = await db.order.findMany({ take: 20 });
  return <OrderTable orders={orders} />;
}
```

Server Components are great for initial page data. TanStack Query remains useful on the
client for interactive, frequently-changing data, polling, infinite lists and optimistic
mutations.

## Practice

:::question Q1. List four problems with fetching in `useEffect` by hand.
**Answer:** Race conditions (out-of-order responses), no caching or deduplication, fetch
waterfalls (fetch starts only after render), no retries/refetch on focus/reconnect, heavy
boilerplate for loading and error states, and no server rendering support.
:::

:::question Q2. Explain `staleTime` vs `gcTime`.
**Answer:** `staleTime` (default 0) decides how long fetched data is fresh; fresh data is
served without any request. After it, data is stale: still shown, but refetched in the
background on triggers like mount or window focus. `gcTime` (default 5 minutes) decides
how long data with no active observers stays in memory before it is deleted.
:::

:::question Q3. Why must every variable used by `queryFn` be in the query key?
**Answer:** The key is the cache identity. If `page` is used by the fetcher but not in the
key, page 1 and page 2 share one cache entry: changing pages won't refetch, and the
wrong data is shown. Including it gives each variant its own entry and triggers a fetch
when it changes. ESLint plugin `@tanstack/eslint-plugin-query` checks this.
:::

:::question Q4. What is the difference between `isPending`, `isLoading` and `isFetching`?
**Answer:** `isPending` means there is no data yet. `isFetching` means a request is in
flight, including background refetches when data already exists. `isLoading` is
`isPending && isFetching`: the very first load is running (it is false for a disabled
query that has no data).
:::

:::question Q5. Why call `cancelQueries` in `onMutate` for an optimistic update?
**Answer:** A background refetch that started before the mutation might resolve after
you wrote the optimistic value into the cache and overwrite it with old server data.
Cancelling in-flight queries for that key prevents the optimistic update from being
clobbered.
:::

:::question Q6. Why create a new `QueryClient` per request on the server?
**Answer:** The cache holds user data. A shared server-side client would let data fetched
for one user's request appear in another user's response. Per-request clients keep
requests isolated; the browser keeps a single client per tab.
:::

:::question Q7. What does this show while page 2 loads, and why?
```jsx
useQuery({ queryKey: ["items", page], queryFn: () => get(page),
           placeholderData: keepPreviousData });
```
**Answer:** It keeps showing page 1's data (with `isPlaceholderData: true`) until page 2
arrives, instead of falling back to `isPending` with no data. That avoids a spinner flash
and layout jump between pages.
:::

:::exercise Fix the race condition with AbortController
Write a `useFetchJson(url)` hook (no library) returning `{ data, error, loading }` that
cancels outdated requests.

**Solution**

```jsx
import { useEffect, useState } from "react";

export function useFetchJson(url) {
  const [state, setState] = useState({ data: null, error: null, loading: true });

  useEffect(() => {
    const controller = new AbortController();
    setState(s => ({ ...s, loading: true, error: null }));

    fetch(url, { signal: controller.signal })
      .then(res => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then(data => setState({ data, error: null, loading: false }))
      .catch(error => {
        if (error.name === "AbortError") return; // outdated request: ignore
        setState({ data: null, error, loading: false });
      });

    return () => controller.abort();
  }, [url]);

  return state;
}
```

Why it works: when `url` changes or the component unmounts, the cleanup aborts the old
request, so its response can never overwrite newer data. (This still has no cache — use
TanStack Query in real apps.)
:::

:::exercise Optimistic "like" button with rollback
Using the cache approach, write a `useLikePost(postId)` mutation that increments
`likes` on `["posts", postId]` immediately and rolls back on error.

**Solution**

```jsx
import { useMutation, useQueryClient } from "@tanstack/react-query";

export function useLikePost(postId) {
  const queryClient = useQueryClient();
  const key = ["posts", postId];

  return useMutation({
    mutationFn: () =>
      fetch(`/api/posts/${postId}/like`, { method: "POST" }).then(r => {
        if (!r.ok) throw new Error("Like failed");
        return r.json();
      }),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData(key);
      queryClient.setQueryData(key, old =>
        old ? { ...old, likes: old.likes + 1, likedByMe: true } : old
      );
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(key, context.previous);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
}
```

Why it works: the snapshot is taken before the optimistic write and restored on failure;
invalidation in `onSettled` reconciles with the true server state either way.
:::

:::exercise Infinite list with automatic loading
Build a `useInfiniteQuery` list that loads the next page when a sentinel element at the
bottom becomes visible.

**Solution**

```jsx
import { useEffect, useRef } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";

export function Products() {
  const sentinel = useRef(null);
  const { data, fetchNextPage, hasNextPage, isFetchingNextPage } = useInfiniteQuery({
    queryKey: ["products", "infinite"],
    queryFn: ({ pageParam }) =>
      fetch(`/api/products?page=${pageParam}`).then(r => r.json()),
    initialPageParam: 1,
    getNextPageParam: (last, allPages) =>
      last.items.length ? allPages.length + 1 : undefined,
  });

  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && hasNextPage && !isFetchingNextPage) fetchNextPage();
    });
    io.observe(el);
    return () => io.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  return (
    <>
      {data?.pages.flatMap(p => p.items).map(item => (
        <ProductCard key={item.id} item={item} />
      ))}
      <div ref={sentinel} aria-hidden="true" />
      {isFetchingNextPage && <p role="status">Loading more…</p>}
    </>
  );
}
```

Why it works: the observer fires when the sentinel scrolls into view; the guards stop
duplicate requests and stop when `getNextPageParam` returns `undefined`.
:::

:::remember
- Raw effects give you races, waterfalls, no cache and lots of boilerplate.
- Server state is a cache of remote data; use TanStack Query, SWR, RTK Query or RSC.
- Query keys are arrays containing every variable the fetcher uses.
- `staleTime` = how long data is fresh (default 0); `gcTime` = how long unused data
  stays (default 5 min).
- `enabled` for dependent queries, `useQueries` for dynamic parallel ones,
  `keepPreviousData` and `useInfiniteQuery` for paging.
- Mutations + `invalidateQueries`; optimistic updates via UI `variables` or the cache
  with snapshot and rollback.
- Prefetch on intent, use `useSuspenseQuery` with Suspense and error boundaries.
- SSR: per-request `QueryClient`, `dehydrate` + `HydrationBoundary`.
:::
