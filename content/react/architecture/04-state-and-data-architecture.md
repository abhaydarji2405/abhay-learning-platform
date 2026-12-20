# State and Data Architecture

:::goals
- Classify state into server cache, client UI, global app, URL, form and persisted state
- Pick the right tool for each kind of state instead of one tool for everything
- Design an API layer: typed client, interceptors, error normalisation, timeouts and retries
- Map server DTOs to domain models with adapters
- Apply caching strategies: stale-while-revalidate, invalidation, prefetching
- Build optimistic UI, real-time updates (WebSockets, SSE) and offline-first features
- Design loading and error states as an architecture, not as an afterthought
:::

## Not All State Is the Same

:::eli10 Different drawers for different things
At home, milk goes in the fridge, coats go on hooks, important papers go in a safe, and today's shopping list goes on the fridge door. You wouldn't keep milk in the safe. State is the same: there are different kinds of "stuff" your app remembers, and each kind belongs in its own drawer.
:::

The biggest state-management mistake is treating all state as one kind and putting it in one global store. A senior answer starts by **classifying** state.

| Kind | What it is | Owner | Example |
|---|---|---|---|
| Server cache | A copy of data that lives on the server | The server | Products, orders, user profile |
| Client UI state | Local, short-lived UI details | One component | Is the dropdown open? Hovered row |
| Global app state | Client-only data many places need | The app | Theme, sidebar collapsed, cart before login |
| URL state | State that should survive refresh and be shareable | The URL | Filters, page number, selected tab |
| Form state | In-progress user input and validation | The form | Draft values, errors, touched fields |
| Persisted state | Client data that must survive reloads | Browser storage | Draft message, preferences, offline queue |

```mermaid
flowchart TD
  Q1["Does the data live on a server?"] -->|"yes"| S["Server cache: TanStack or RTK Query"]
  Q1 -->|"no"| Q2["Should it survive refresh or be shareable?"]
  Q2 -->|"shareable"| U["URL state: search params"]
  Q2 -->|"survive only"| P["Persisted: storage, IndexedDB"]
  Q2 -->|"no"| Q3["Used by many distant components?"]
  Q3 -->|"yes"| G["Global client store: Zustand, Redux, context"]
  Q3 -->|"no"| L["Local state: useState, useReducer"]
```

:::concept Server state is a cache, not state you own
Data from the server is a **snapshot** that can go stale the moment it arrives. It needs things normal state doesn't: caching, deduplication of identical requests, background refetching, invalidation after mutations, retries, pagination and garbage collection. This is why putting API responses into Redux with hand-written `loading/error/data` flags produced so much boilerplate and so many bugs. Dedicated server-cache libraries solve this as their main job.
:::

## Choosing Tools per Category

| Kind | First choice | Alternatives |
|---|---|---|
| Server cache | TanStack Query v5 | RTK Query (if already on Redux), SWR, Apollo/urql/Relay for GraphQL, RSC + framework cache |
| Client UI | `useState`, `useReducer` | — |
| Global app | Zustand, Redux Toolkit | Jotai (atoms), context for rarely-changing values |
| URL | Router search params | `nuqs` for typed search params |
| Form | React Hook Form + Zod | Formik (legacy-ish), React 19 form actions + `useActionState` |
| Persisted | `localStorage` for small, IndexedDB for large | Zustand `persist`, `idb-keyval`, Dexie |

:::tip Start local, lift only when needed
Most state should be local. Lift it to a parent when siblings need it, put it in context when a subtree needs it, and use a global store only when distant parts of the app truly share it. A global store full of UI flags is a smell.
:::

:::warning Context is not a state manager
React context is a **dependency injection** tool. Every consumer re-renders when the context value changes. That's fine for theme, locale and the current user, which change rarely. For frequently changing data used in many places, use a store with selectors (Zustand, Redux) so components subscribe only to what they need. Redux is covered fully in the Redux volume (Volume 4).
:::

### URL state deserves more love

If a user filters a product list and shares the link, does the friend see the same filters? If not, the filters were in the wrong drawer.

```tsx
// React Router 7: filters live in the URL
import { useSearchParams } from "react-router";

export function useProductFilters() {
  const [params, setParams] = useSearchParams();
  const category = params.get("category") ?? "all";
  const page = Number(params.get("page") ?? "1");

  const setCategory = (c: string) =>
    setParams((prev) => {
      prev.set("category", c);
      prev.set("page", "1");      // reset paging when filters change
      return prev;
    });

  return { category, page, setCategory };
}
```

Then the server-cache query key includes the URL state, so each filter combination is cached separately:

```ts
useQuery({
  queryKey: ["products", { category, page }],
  queryFn: () => api.products.list({ category, page }),
});
```

### Derived state: don't store it

:::warning Duplicated state drifts
If you can calculate something from existing state, don't store it separately. Storing `items` **and** `itemCount` means one day they disagree. Compute `items.length` during render; use `useMemo` only if the calculation is truly expensive (and with the React Compiler, often not even that).
:::

## Designing the API Layer

:::eli10 The post office
You don't drive to every friend's house to deliver letters. You give letters to the post office. It adds stamps (auth tokens), knows the addresses (base URLs), retries if a truck breaks down, and tells you clearly if a letter can't be delivered. The API layer is your app's post office: components hand it requests and get back clean answers or clear errors.
:::

Components should never call `fetch` with raw URLs. Put one layer in between:

```mermaid
flowchart LR
  C["Components and hooks"] --> Q["Query hooks: useOrders"]
  Q --> R["Resource modules: ordersApi"]
  R --> H["HTTP client: base URL, auth, timeout, retry"]
  H --> N["Network"]
  H --> E["Error normaliser"]
```

### A typed HTTP client

```ts
// shared/api/http.ts
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

type RequestOptions = Omit<RequestInit, "body"> & {
  body?: unknown;
  timeoutMs?: number;
  query?: Record<string, string | number | undefined>;
};

type Interceptor = (req: Request) => Request | Promise<Request>;
const requestInterceptors: Interceptor[] = [];
export const onRequest = (fn: Interceptor) => requestInterceptors.push(fn);

const BASE_URL = import.meta.env.VITE_API_URL;

async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const { body, timeoutMs = 10_000, query, ...init } = opts;

  const url = new URL(path, BASE_URL);
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v !== undefined) url.searchParams.set(k, String(v));
  }

  let req = new Request(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...init.headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    // Combine the caller's signal (e.g. from TanStack Query) with a timeout
    signal: AbortSignal.any([
      AbortSignal.timeout(timeoutMs),
      ...(init.signal ? [init.signal] : []),
    ]),
  });

  for (const fn of requestInterceptors) req = await fn(req);

  let res: Response;
  try {
    res = await fetch(req);
  } catch (e) {
    throw normaliseNetworkError(e);
  }

  if (!res.ok) throw await normaliseHttpError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const http = {
  get: <T>(p: string, o?: RequestOptions) => request<T>(p, { ...o, method: "GET" }),
  post: <T>(p: string, body?: unknown, o?: RequestOptions) =>
    request<T>(p, { ...o, method: "POST", body }),
  put: <T>(p: string, body?: unknown, o?: RequestOptions) =>
    request<T>(p, { ...o, method: "PUT", body }),
  delete: <T>(p: string, o?: RequestOptions) =>
    request<T>(p, { ...o, method: "DELETE" }),
};
```

### Error normalisation

Servers return errors in many shapes. The UI should see **one** shape.

```ts
// shared/api/http.ts (continued)
function normaliseNetworkError(e: unknown): ApiError {
  if (e instanceof DOMException && e.name === "TimeoutError") {
    return new ApiError(0, "TIMEOUT", "The server took too long to respond.");
  }
  if (e instanceof DOMException && e.name === "AbortError") {
    return new ApiError(0, "ABORTED", "Request was cancelled.");
  }
  return new ApiError(0, "NETWORK", "Check your internet connection.");
}

async function normaliseHttpError(res: Response): Promise<ApiError> {
  let payload: any = null;
  try { payload = await res.json(); } catch { /* not JSON */ }

  // Support RFC 9457 "problem details" and a legacy { error: { code, msg } } shape
  const code = payload?.code ?? payload?.error?.code ?? `HTTP_${res.status}`;
  const message =
    payload?.detail ?? payload?.error?.msg ?? defaultMessage(res.status);
  return new ApiError(res.status, code, message, payload);
}

function defaultMessage(status: number) {
  if (status === 401) return "Please sign in again.";
  if (status === 403) return "You don't have permission to do that.";
  if (status === 404) return "We couldn't find that.";
  if (status >= 500) return "Something went wrong on our side.";
  return "Request failed.";
}
```

:::note Problem Details
RFC 9457 (which replaced RFC 7807 in 2023) defines a standard JSON error body: `type`, `title`, `status`, `detail`, `instance`, plus custom fields. If you can influence the backend, ask for it — then one normaliser works for every service.
:::

### Interceptors: auth and correlation IDs

```ts
// app/setupApi.ts
import { onRequest } from "@/shared/api/http";
import { getAccessToken } from "@/features/auth";

onRequest(async (req) => {
  const token = await getAccessToken();       // may refresh if expired
  const headers = new Headers(req.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  headers.set("X-Request-Id", crypto.randomUUID());  // trace across services
  return new Request(req, { headers });
});
```

:::concept The 401 refresh race
When an access token expires, five parallel requests all get `401`. If each one tries to refresh, you send five refresh calls, and with rotating refresh tokens four of them fail and log the user out. Fix: keep **one shared refresh promise**. The first 401 starts the refresh; the others `await` the same promise, then retry once.

```ts
let refreshing: Promise<string> | null = null;

export function refreshOnce(): Promise<string> {
  refreshing ??= doRefresh().finally(() => { refreshing = null; });
  return refreshing;
}
```
:::

### Retries with backoff

Retry only what is safe and likely to succeed: network errors, timeouts, `408`, `429`, `502`, `503`, `504`. Never automatically retry a `POST` that isn't idempotent (you might charge a card twice) unless the server supports **idempotency keys**.

```ts
export async function withRetry<T>(
  fn: () => Promise<T>,
  { retries = 3, baseMs = 300 } = {},
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      const retriable =
        e instanceof ApiError &&
        (e.status === 0 || [408, 429, 502, 503, 504].includes(e.status)) &&
        e.code !== "ABORTED";
      if (!retriable || attempt >= retries) throw e;
      // Exponential backoff with full jitter: 0..base*2^attempt
      const delay = Math.random() * baseMs * 2 ** attempt;
      await new Promise((r) => setTimeout(r, delay));
    }
  }
}
```

:::tip Let the server-cache library retry queries
TanStack Query already retries failed queries (3 times by default, with exponential backoff). Configure `retry` to skip 4xx errors instead of writing your own loop for reads:

```ts
new QueryClient({
  defaultOptions: {
    queries: {
      retry: (count, err) =>
        !(err instanceof ApiError && err.status >= 400 && err.status < 500) &&
        count < 3,
    },
  },
});
```
:::

## DTO to Domain Mapping (Adapters)

:::eli10 A travel plug adapter
Your phone charger has a UK plug, but the wall in Spain is different. You don't rebuild your charger — you use a small adapter. When the server's data has a shape your UI doesn't like, a small adapter function changes the shape in one place.
:::

A **DTO** (Data Transfer Object) is the shape the server sends. A **domain model** is the shape your UI wants to think in. They often differ:

```ts
// What the API returns (snake_case, strings, nulls, cents)
interface OrderDTO {
  order_id: string;
  created_at: string;          // ISO string
  status_code: "P" | "S" | "D" | "C";
  total_cents: number;
  customer: { first_name: string; last_name: string | null };
}

// What the UI wants
export type OrderStatus = "pending" | "shipped" | "delivered" | "cancelled";
export interface Order {
  id: string;
  createdAt: Date;
  status: OrderStatus;
  total: number;               // in major units
  customerName: string;
}
```

```ts
// entities/order/model/mappers.ts
const STATUS: Record<OrderDTO["status_code"], OrderStatus> = {
  P: "pending", S: "shipped", D: "delivered", C: "cancelled",
};

export function toOrder(dto: OrderDTO): Order {
  return {
    id: dto.order_id,
    createdAt: new Date(dto.created_at),
    status: STATUS[dto.status_code] ?? "pending",
    total: dto.total_cents / 100,
    customerName: [dto.customer.first_name, dto.customer.last_name]
      .filter(Boolean)
      .join(" "),
  };
}
```

```ts
// entities/order/api/orderApi.ts
export const orderApi = {
  list: async () => (await http.get<OrderDTO[]>("/orders")).map(toOrder),
  get: async (id: string) => toOrder(await http.get<OrderDTO>(`/orders/${id}`)),
};
```

Benefits:

- If the backend renames `status_code`, you change **one** function, not 40 components.
- Components never see `null` surprises or snake_case.
- Mappers are pure functions — trivial to unit test.

:::concept Validate at the boundary
TypeScript types disappear at runtime. If the server sends something unexpected, `as OrderDTO` lies to you. For critical data, **parse** instead of casting, using a schema library like Zod (v4) or Valibot, and transform in the same step:

```ts
import { z } from "zod";

const OrderSchema = z.object({
  order_id: z.string(),
  created_at: z.iso.datetime(),        // Zod 4; in Zod 3: z.string().datetime()
  status_code: z.enum(["P", "S", "D", "C"]),
  total_cents: z.number().int(),
  customer: z.object({
    first_name: z.string(),
    last_name: z.string().nullable(),
  }),
});

export const parseOrder = (raw: unknown) => toOrder(OrderSchema.parse(raw));
```

A parse failure becomes a clear error with a path (`customer.first_name: expected string`) instead of a mysterious `undefined` deep in a component. Generated clients from OpenAPI (`openapi-typescript`, `orval`, `hey-api`) give you types — and some generate Zod schemas too.
:::

:::warning Map once, at the edge
Don't map in components, and don't map twice. Map in the API/resource module so everything above works with domain models. And keep TanStack Query's `select` for **view-specific** derivations (like filtering), not for DTO conversion that every consumer needs.
:::

## Caching Strategies

:::eli10 The fridge and the shop
You keep milk in the fridge so you don't go to the shop every time you want cereal. But milk goes off. So you check the date: if it's fresh, drink it. If it's old, you still pour some today (better than nothing) while someone runs to buy fresh milk for tomorrow. That's "stale-while-revalidate".
:::

### Stale-while-revalidate

Show cached data **immediately**, then fetch fresh data in the background, and update the screen when it arrives. Users see something instantly and correct data soon after.

In TanStack Query v5:

- `staleTime` — how long data counts as fresh. While fresh, no refetch happens. Default `0` (always stale).
- `gcTime` — how long unused cache entries stay in memory before garbage collection. Default 5 minutes. (Called `cacheTime` before v5.)
- Refetch triggers for stale data: component mount, window refocus, network reconnect, or an interval.

```ts
useQuery({
  queryKey: ["product", id],
  queryFn: () => productApi.get(id),
  staleTime: 60_000,       // fresh for 1 minute: no refetch on remount
  gcTime: 10 * 60_000,     // keep in memory 10 minutes after last use
});
```

```mermaid
sequenceDiagram
  participant UI as Component
  participant Cache as Query cache
  participant API as Server
  UI->>Cache: useQuery product 42
  Cache-->>UI: cached data, marked stale
  Cache->>API: background refetch
  API-->>Cache: fresh data
  Cache-->>UI: re-render with fresh data
```

### Choosing staleTime per data type

| Data | Suggested `staleTime` | Why |
|---|---|---|
| Country list, config | `Infinity` | Practically never changes |
| Product details | 1–5 minutes | Changes rarely; refetch on focus is enough |
| User's own cart | 0, plus invalidation on mutation | Must be exact |
| Stock price, live scores | 0 + polling or WebSocket | Changes constantly |

### Invalidation

After a mutation, tell the cache which data is now wrong:

```ts
const qc = useQueryClient();

const addItem = useMutation({
  mutationFn: cartApi.add,
  onSuccess: () => {
    // Prefix match: invalidates ["cart"], ["cart", "summary"], etc.
    return qc.invalidateQueries({ queryKey: ["cart"] });
  },
});
```

:::tip Use a query-key factory
Scattered string keys lead to typos and missed invalidations. Centralise them:

```ts
export const orderKeys = {
  all: ["orders"] as const,
  lists: () => [...orderKeys.all, "list"] as const,
  list: (f: { status?: string }) => [...orderKeys.lists(), f] as const,
  detail: (id: string) => [...orderKeys.all, "detail", id] as const,
};

qc.invalidateQueries({ queryKey: orderKeys.lists() }); // all lists, not details
```

TanStack Query v5 also has `queryOptions()` to bundle key + fn + options in one typed object you can reuse in `useQuery`, `prefetchQuery` and loaders.
:::

### Other cache layers

Caching happens at many levels. An architect should know all of them:

```text
Browser memory (query cache)  ->  fastest, per tab, lost on reload
Service worker cache           ->  survives reload, works offline
HTTP cache (Cache-Control)     ->  browser-managed, per URL
CDN / edge cache               ->  shared by all users near that edge
Server / framework cache       ->  e.g. Next.js data cache, Redis
Database                       ->  source of truth
```

Chapter 12 covers HTTP and CDN caching in depth.

## Optimistic UI

:::eli10 Ticking the box before the teacher checks
When you finish a chore, you tick it on the chart right away — you don't wait for Mum to inspect it. Usually that's fine. If Mum says "that's not done", you un-tick it. Optimistic UI shows the result immediately and undoes it if the server says no.
:::

Optimistic updates make apps feel instant. Use them when the action almost always succeeds (likes, toggles, reordering, adding to cart).

### Option A: React 19 `useOptimistic`

```tsx
import { useOptimistic, startTransition } from "react";

export function LikeButton({ liked, onToggle }: {
  liked: boolean; onToggle: (next: boolean) => Promise<void>;
}) {
  const [optimisticLiked, setOptimisticLiked] = useOptimistic(liked);

  function handleClick() {
    startTransition(async () => {
      setOptimisticLiked(!optimisticLiked);  // shows immediately
      await onToggle(!optimisticLiked);       // if this throws, React reverts
    });
  }

  return (
    <button aria-pressed={optimisticLiked} onClick={handleClick}>
      {optimisticLiked ? "Liked" : "Like"}
    </button>
  );
}
```

The optimistic value lasts only while the transition runs; when it ends, React shows the real `liked` prop again (updated by the parent on success, unchanged on failure). The Hooks volume (Volume 2) covers `useOptimistic` and Actions in detail.

### Option B: TanStack Query cache update with rollback

```ts
const qc = useQueryClient();

useMutation({
  mutationFn: (todo: Todo) => todoApi.update(todo),
  onMutate: async (todo) => {
    await qc.cancelQueries({ queryKey: ["todos"] });       // stop in-flight refetch
    const previous = qc.getQueryData<Todo[]>(["todos"]);
    qc.setQueryData<Todo[]>(["todos"], (old = []) =>
      old.map((t) => (t.id === todo.id ? todo : t)),
    );
    return { previous };                                    // context for rollback
  },
  onError: (_err, _todo, ctx) => {
    if (ctx?.previous) qc.setQueryData(["todos"], ctx.previous);
  },
  onSettled: () => qc.invalidateQueries({ queryKey: ["todos"] }), // sync truth
});
```

:::warning When NOT to be optimistic
Don't fake success for payments, irreversible actions, or anything where the server decides the result (e.g. "seat booked" when seats may sell out). Show a pending state instead. And always tell the user when a rollback happens — silently un-liking something is confusing.
:::

## Real-Time Data

:::eli10 Asking vs being told
Polling is asking "Are we there yet?" every 5 seconds. Server-Sent Events is the driver announcing "We're there!" through a speaker — one way only. WebSockets is a walkie-talkie — both of you can talk whenever you want.
:::

| Technique | Direction | Good for | Notes |
|---|---|---|---|
| Polling | Client asks | Low-frequency updates, simple infra | `refetchInterval` in TanStack Query |
| Long polling | Client asks, server holds | Legacy fallback | Mostly replaced |
| Server-Sent Events | Server → client | Notifications, feeds, AI token streams | Plain HTTP, auto-reconnect built in, text only |
| WebSockets | Both ways | Chat, collaboration, games | Needs connection management, heartbeats |
| WebTransport | Both ways, over HTTP/3 | Low-latency streams | Newer; check browser support |

### Pattern: real-time events update the query cache

Don't create a second source of truth for real-time data. Let events **update or invalidate** the server cache, and components keep using `useQuery`.

```ts
// features/orders/useOrderEvents.ts
import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";

export function useOrderEvents() {
  const qc = useQueryClient();

  useEffect(() => {
    const es = new EventSource("/api/orders/stream", { withCredentials: true });

    es.addEventListener("order-updated", (e) => {
      const order = toOrder(JSON.parse((e as MessageEvent).data));
      qc.setQueryData(orderKeys.detail(order.id), order);           // patch detail
      qc.invalidateQueries({ queryKey: orderKeys.lists() });        // lists refetch
    });

    es.onerror = () => {
      // EventSource reconnects automatically; log for observability
      console.warn("Order stream interrupted, reconnecting…");
    };

    return () => es.close();
  }, [qc]);
}
```

### WebSocket connection manager

```ts
// shared/realtime/socket.ts — one shared connection, many subscribers
type Handler = (data: unknown) => void;

export function createSocket(url: string) {
  let ws: WebSocket | null = null;
  let attempt = 0;
  const handlers = new Map<string, Set<Handler>>();

  function connect() {
    ws = new WebSocket(url);
    ws.onopen = () => { attempt = 0; };
    ws.onmessage = (e) => {
      const { type, data } = JSON.parse(e.data);
      handlers.get(type)?.forEach((h) => h(data));
    };
    ws.onclose = () => {
      const delay = Math.min(30_000, 500 * 2 ** attempt++) * Math.random();
      setTimeout(connect, delay);              // reconnect with jittered backoff
    };
  }
  connect();

  return {
    subscribe(type: string, h: Handler) {
      if (!handlers.has(type)) handlers.set(type, new Set());
      handlers.get(type)!.add(h);
      return () => handlers.get(type)!.delete(h);
    },
    send(type: string, data: unknown) {
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type, data }));
    },
  };
}
```

:::concept Things real-time systems must handle
- **Reconnection** with backoff and jitter so 100,000 clients don't reconnect in the same second after an outage ("thundering herd").
- **Missed events** while disconnected: on reconnect, refetch (invalidate) or resume from a last-seen event ID. SSE supports `Last-Event-ID` natively.
- **Ordering and duplicates**: events can arrive twice or out of order; use version numbers or timestamps and ignore older updates.
- **Heartbeats** to detect dead connections that proxies left half-open.
- **Auth**: browsers can't set custom headers on `WebSocket`; use cookies or a short-lived ticket in the first message, not a long-lived token in the URL (URLs end up in logs).
- **Tab visibility**: pause or slow non-critical streams in background tabs.
:::

## Offline-First

:::eli10 Writing letters on a plane
On a plane with no internet, you can still write emails. They wait in your outbox, and when you land, they all send. Offline-first apps work the same: they save your work locally first and sync when the connection returns.
:::

Offline-first means the **local copy is the primary source** the UI reads from, and the network is used to sync. Building blocks:

- **Service worker** (with Workbox or the framework's PWA plugin) caches the app shell and static assets so the app loads offline.
- **IndexedDB** stores data and a queue of pending changes (`localStorage` is synchronous and limited to about 5 MB — fine for preferences, not data).
- **Sync**: when online, replay the queue, then fetch the latest server state. Background Sync API can help, but it's Chromium-only.
- **Conflict resolution**: last-write-wins (simple, may lose data), field-level merge, or CRDTs (Yjs, Automerge) for collaborative editing.

```ts
// A minimal outbox with idb-keyval
import { get, set } from "idb-keyval";

type Pending = { id: string; method: "POST" | "PUT"; path: string; body: unknown };

export async function enqueue(p: Omit<Pending, "id">) {
  const queue: Pending[] = (await get("outbox")) ?? [];
  queue.push({ ...p, id: crypto.randomUUID() });
  await set("outbox", queue);
}

export async function flush() {
  const queue: Pending[] = (await get("outbox")) ?? [];
  const remaining: Pending[] = [];
  for (const p of queue) {
    try {
      // The id doubles as an idempotency key, so a replay can't double-apply
      await http.post(p.path, p.body, { headers: { "Idempotency-Key": p.id } });
    } catch {
      remaining.push(p);
    }
  }
  await set("outbox", remaining);
}

window.addEventListener("online", () => void flush());
```

:::note TanStack Query and offline
TanStack Query has `networkMode` and can **pause** mutations while offline, then resume them. With the `persistQueryClient` plugin and an IndexedDB persister, both cached queries and paused mutations survive a reload. That covers many "mostly online" apps without a custom sync engine. Full offline-first collaboration tools often use sync engines (Replicache/Zero, ElectricSQL, PowerSync) instead.
:::

## Loading and Error State Architecture

:::eli10 Signs in a shop
A good shop has signs: "We're stocking this shelf, back in 5 minutes" (loading), "Sorry, sold out" (empty), and "This aisle is closed, use aisle 4" (error). A bad shop just has empty shelves and confused people. Your app needs the same signs, and they should look the same everywhere.
:::

Every data-driven view has at least four states: **loading**, **error**, **empty**, **success**. Often also **refreshing** (stale data on screen while refetching) and **partial** (some widgets failed).

### Architectural patterns

1. **Suspense for loading, error boundaries for errors.** Components assume data exists; boundaries higher up show fallbacks. With TanStack Query, `useSuspenseQuery` integrates directly.

```tsx
import { Suspense } from "react";
import { ErrorBoundary } from "react-error-boundary";
import { QueryErrorResetBoundary, useSuspenseQuery } from "@tanstack/react-query";

function OrdersTable() {
  const { data } = useSuspenseQuery(ordersQueryOptions());   // data is never undefined
  if (data.length === 0) return <EmptyState title="No orders yet" />;
  return <Table rows={data} />;
}

export function OrdersSection() {
  return (
    <QueryErrorResetBoundary>
      {({ reset }) => (
        <ErrorBoundary
          onReset={reset}
          fallbackRender={({ error, resetErrorBoundary }) => (
            <ErrorPanel error={error} onRetry={resetErrorBoundary} />
          )}
        >
          <Suspense fallback={<TableSkeleton rows={8} />}>
            <OrdersTable />
          </Suspense>
        </ErrorBoundary>
      )}
    </QueryErrorResetBoundary>
  );
}
```

2. **Boundary placement = blast radius.** One boundary at the root means one failed widget blanks the whole page. Put boundaries around each independent region (sidebar, each dashboard widget, comments) so failures stay local.

```mermaid
flowchart TD
  R["Root error boundary: full-page crash screen"] --> L["Layout"]
  L --> S["Sidebar boundary"]
  L --> M["Main content boundary"]
  M --> W1["Widget A boundary and Suspense"]
  M --> W2["Widget B boundary and Suspense"]
  M --> W3["Widget C boundary and Suspense"]
```

3. **Map errors to user messages by type.** The normalised `ApiError` makes this easy:

```tsx
export function ErrorPanel({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  if (error instanceof ApiError && error.status === 401) return <SignInPrompt />;
  if (error instanceof ApiError && error.status === 404) return <NotFound />;
  const message = error instanceof ApiError ? error.message : "Unexpected error.";
  return (
    <div role="alert">
      <p>{message}</p>
      <button onClick={onRetry}>Try again</button>
    </div>
  );
}
```

4. **Avoid spinner flicker and layout shift.** Use skeletons with the same size as the final content (prevents CLS). Don't show a spinner for requests that finish in under ~200 ms; transitions (`useTransition`, or keeping previous data with `placeholderData: keepPreviousData`) keep old content on screen while new data loads.

:::warning Error boundaries don't catch everything
Error boundaries catch errors during **rendering**, lifecycle methods and constructors of children. They don't catch errors in event handlers, in async code like `setTimeout`, or in the boundary itself. Handle those with `try/catch` and state, or rethrow into render. For mutations, show errors inline near the action (toast or field message), not via a boundary. React 19 adds `onCaughtError` and `onUncaughtError` root options to report boundary errors centrally.
:::

## Practice

:::question Q1. Name six categories of state and a suitable home for each.
**Answer:** Server cache → TanStack Query / RTK Query / RSC. Client UI → `useState`/`useReducer`. Global app → Zustand/Redux (or context for rarely changing values). URL → router search params. Form → React Hook Form + schema validation, or React 19 form actions. Persisted → `localStorage` for small values, IndexedDB for larger data.
:::

:::question Q2. Why is putting API responses into Redux with manual `loading/error` flags considered an anti-pattern today?
**Answer:** Server data is a cache that needs deduplication, background refresh, staleness tracking, invalidation, retries, pagination and garbage collection. Hand-rolled slices reimplement this badly and repeatedly, causing stale data and race conditions. Dedicated tools (TanStack Query, or RTK Query if you're on Redux) handle it. Redux remains good for complex client-only state.
:::

:::question Q3. What's the difference between `staleTime` and `gcTime` in TanStack Query v5?
**Answer:** `staleTime` is how long fetched data counts as fresh; while fresh, mounting or refocusing won't refetch. Default 0. `gcTime` is how long an **unused** query (no components observing it) stays in memory before deletion. Default 5 minutes. It was named `cacheTime` before v5.
:::

:::question Q4. Why map DTOs to domain models, and where should the mapping happen?
**Answer:** It isolates the UI from backend naming, units and nulls, so backend changes touch one mapper instead of many components, and the UI works with a clean, well-typed model. Map once at the edge — in the API/resource module — ideally with runtime validation (Zod/Valibot) because TypeScript types don't exist at runtime.
:::

:::question Q5. Five requests fail with 401 at the same moment. What can go wrong, and how do you fix it?
**Answer:** Each request might trigger its own token refresh. With rotating refresh tokens, the first refresh invalidates the old refresh token and the others fail, often logging the user out. Fix: share a single in-flight refresh promise; all 401 handlers await it, then retry their request once.
:::

:::question Q6. When should you not use optimistic updates?
**Answer:** When failure is common or meaningful, or when the server decides the outcome: payments, bookings with limited stock, irreversible deletes, permission-sensitive actions. Show a pending state instead. When you do use them, always roll back on error and tell the user.
:::

:::question Q7. SSE or WebSockets for a live notifications feed? For a chat app?
**Answer:** Notifications are server-to-client only, so SSE is simpler: plain HTTP, works with existing auth cookies, automatic reconnection and `Last-Event-ID` resume. Chat needs frequent client-to-server messages with low latency in both directions, so WebSockets fit better (though SSE + normal POST requests also works well for many chat apps).
:::

:::question Q8. A dashboard has one error boundary at the root. One chart's API fails. What does the user see, and what's the better design?
**Answer:** The whole page is replaced by the root fallback — every working widget disappears. Better: wrap each independent widget in its own error boundary (and Suspense boundary) so only the failed chart shows an error panel with a retry button, while the rest keeps working. Keep the root boundary as a last resort.
:::

:::exercise Write a query-key factory and invalidate correctly
For a `products` resource with list (filters: `category`, `page`) and detail views, write a key factory and `queryOptions` helpers, then a mutation hook that updates a product and refreshes the right caches.

**Solution**

```ts
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";

type Filters = { category?: string; page?: number };

export const productKeys = {
  all: ["products"] as const,
  lists: () => [...productKeys.all, "list"] as const,
  list: (f: Filters) => [...productKeys.lists(), f] as const,
  details: () => [...productKeys.all, "detail"] as const,
  detail: (id: string) => [...productKeys.details(), id] as const,
};

export const productListQuery = (f: Filters) =>
  queryOptions({
    queryKey: productKeys.list(f),
    queryFn: () => productApi.list(f),
    staleTime: 60_000,
  });

export const productDetailQuery = (id: string) =>
  queryOptions({
    queryKey: productKeys.detail(id),
    queryFn: () => productApi.get(id),
  });

export function useUpdateProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: productApi.update,
    onSuccess: (updated) => {
      qc.setQueryData(productKeys.detail(updated.id), updated); // exact detail
      return qc.invalidateQueries({ queryKey: productKeys.lists() }); // all lists
    },
  });
}
```

Why it works: hierarchical keys allow prefix invalidation (all lists, any filter) without touching unrelated details; the updated detail is written directly so the detail screen doesn't need a refetch.
:::

:::exercise Adapter with validation
The API returns `{ "user_id": 7, "full_name": "Ada Lovelace", "joined": "2024-02-01T10:00:00Z", "is_admin": 0 }`. Write a Zod schema and adapter that produce `{ id: string; name: string; joinedAt: Date; role: "admin" | "member" }`.

**Solution**

```ts
import { z } from "zod";

const UserDTO = z.object({
  user_id: z.number().int(),
  full_name: z.string().min(1),
  joined: z.string(),                 // validated by the Date check below
  is_admin: z.union([z.literal(0), z.literal(1)]),
});

export interface User {
  id: string;
  name: string;
  joinedAt: Date;
  role: "admin" | "member";
}

export function toUser(raw: unknown): User {
  const dto = UserDTO.parse(raw);
  const joinedAt = new Date(dto.joined);
  if (Number.isNaN(joinedAt.getTime())) throw new Error("Invalid join date");
  return {
    id: String(dto.user_id),
    name: dto.full_name,
    joinedAt,
    role: dto.is_admin === 1 ? "admin" : "member",
  };
}

// toUser({ user_id: 7, full_name: "Ada Lovelace",
//          joined: "2024-02-01T10:00:00Z", is_admin: 0 })
// → { id: "7", name: "Ada Lovelace", joinedAt: Date(...), role: "member" }
```

Why it works: parsing fails loudly at the boundary if the API changes, and the rest of the app sees clean, typed domain data. `0/1` flags become a meaningful role enum.
:::

:::exercise Optimistic toggle with rollback
Using TanStack Query, write `useToggleFavourite(productId)` that flips `isFavourite` on the cached product detail immediately, rolls back on error, and resyncs on settle.

**Solution**

```ts
export function useToggleFavourite(productId: string) {
  const qc = useQueryClient();
  const key = productKeys.detail(productId);

  return useMutation({
    mutationFn: (next: boolean) => productApi.setFavourite(productId, next),
    onMutate: async (next) => {
      await qc.cancelQueries({ queryKey: key });
      const previous = qc.getQueryData<Product>(key);
      qc.setQueryData<Product>(key, (p) => (p ? { ...p, isFavourite: next } : p));
      return { previous };
    },
    onError: (_e, _next, ctx) => {
      qc.setQueryData(key, ctx?.previous);
      toast.error("Couldn't update favourites. Please try again.");
    },
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
}

// In a component:
// const toggle = useToggleFavourite(p.id);
// <button aria-pressed={p.isFavourite}
//   onClick={() => toggle.mutate(!p.isFavourite)}>♥</button>
```

Why it works: `cancelQueries` stops an in-flight refetch from overwriting the optimistic value; the snapshot in `onMutate` is passed to `onError` as context for rollback; `onSettled` refetches so the cache ends up matching the server either way.
:::

:::remember
- Classify state first: server cache, client UI, global app, URL, form, persisted — each has a natural home.
- Server data is a cache; use TanStack Query, RTK Query or RSC instead of hand-rolled Redux slices.
- Keep most state local; use context for rarely-changing values and stores with selectors for shared, fast-changing data.
- Put shareable view state (filters, pages, tabs) in the URL and include it in query keys.
- Build one API layer: typed client, interceptors for auth and tracing, timeouts with `AbortSignal`, normalised `ApiError`, safe retries with backoff and jitter.
- Map DTOs to domain models once, at the edge, with runtime validation for critical data.
- Use stale-while-revalidate with `staleTime` chosen per data type, query-key factories and targeted invalidation.
- Optimistic UI: `useOptimistic` or cache updates with rollback — but not for payments or server-decided outcomes.
- Real-time events should update or invalidate the server cache, with reconnection, resume, ordering and auth handled.
- Design loading/error/empty states as architecture: Suspense + error boundaries per region, typed error messages, skeletons to avoid layout shift.
:::
