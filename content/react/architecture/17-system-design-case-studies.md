# Frontend System Design: Chat, E-Commerce and Dashboards

:::goals
- Apply RADIO to three bigger applications end to end
- Design a real-time chat: WebSockets, message lifecycle, ordering, reconnection, offline queue
- Design an e-commerce product listing and cart: SEO rendering, URL state, optimistic cart, guest carts
- Design an analytics dashboard: widget architecture, shared filters, big data in charts, workers
- Recognize the recurring building blocks across designs and when to reach for each
:::

The previous chapter introduced RADIO and designed an autocomplete and a news feed. Here we
design three full applications. Each follows the same shape: requirements, architecture
(component tree), data model, interface (API contracts), then optimizations, accessibility and
edge cases. Read them as **worked examples of judgement**, not as the one right answer.

## Design C: Real-Time Chat App

:::eli10 Passing notes through a pipe
Normal websites are like sending letters: you ask, you wait, you get one reply. Chat is like a
tube between two treehouses where notes can fly both ways any time. Each note gets a little
sticker: "sending", "sent", "delivered", "read". If the tube breaks, you keep your notes in a
box and send them when it's fixed, in the right order.
:::

### Requirements

**Functional**

- One-to-one and group conversations; a conversation list with last message and unread count.
- Send and receive text messages in real time; show sending/sent/delivered/read status.
- Typing indicators and online presence.
- Load older history when scrolling up.
- Messages written while offline are sent when the connection returns.

**Non-functional**

- New messages appear in under ~300 ms on a good connection.
- Never lose or duplicate a message; order is consistent for everyone in the conversation.
- Works in several tabs at once; handles flaky mobile networks.
- Accessible: screen readers hear incoming messages without being overwhelmed.
- Scale for the client: thousands of conversations, long histories (100k+ messages).

**Out of scope:** end-to-end encryption design, voice/video, file uploads (mention only).

### Architecture

```mermaid
flowchart TD
  SHELL["ChatApp shell"] --> SIDEBAR["ConversationList"]
  SHELL --> PANE["ConversationPane"]
  PANE --> HEADER["Header: name, presence"]
  PANE --> LIST["MessageList: virtualized, reversed"]
  PANE --> TYPING["TypingIndicator"]
  PANE --> COMPOSER["Composer"]
  SHELL --> STORE["Chat store: normalized messages"]
  STORE --> SYNC["Sync engine"]
  SYNC --> WS["WebSocket client"]
  SYNC --> IDB["IndexedDB: cache and outbox"]
  SYNC --> REST["REST: history pages"]
```

Responsibilities:

- **WebSocket client**: one connection per tab (or one shared via a SharedWorker), heartbeats,
  reconnect with exponential backoff and jitter.
- **Sync engine**: turns socket events into store updates, sends outbox messages, fetches
  missed messages after reconnect, de-duplicates.
- **Chat store**: normalized conversations and messages (Redux Toolkit entity adapters or
  Zustand). Components subscribe to small slices.
- **IndexedDB**: caches recent conversations for instant startup and holds the **outbox** of
  unsent messages.

:::concept WebSocket vs SSE vs polling
- **WebSocket**: full duplex, low overhead per message. Best for chat (both sides talk often).
- **Server-Sent Events**: server-to-client stream over HTTP, auto-reconnect, simpler through
  proxies; client sends via normal POSTs. Great for notifications and live dashboards.
- **Long polling**: works everywhere, more overhead. A fallback.

Libraries such as Socket.IO add rooms, acknowledgements and fallbacks on top.
:::

### Data model

```ts
type MessageStatus = 'pending' | 'sent' | 'delivered' | 'read' | 'failed';

type Message = {
  id: string;              // server id, assigned when stored
  clientId: string;        // generated in the browser (crypto.randomUUID) before sending
  conversationId: string;
  senderId: string;
  text: string;
  createdAt: string;       // client time, for display while pending
  seq?: number;            // server-assigned, strictly increasing per conversation
  status: MessageStatus;
};

type Conversation = {
  id: string;
  title: string;
  memberIds: string[];
  lastMessageId?: string;
  lastReadSeq: number;     // my read position, used for the unread count
  latestSeq: number;
};
```

Two ids per message is the key idea. The **clientId** exists from the moment the user presses
Enter, so the UI can render the message instantly and match the server's acknowledgement
later. The server uses `clientId` as an **idempotency key**: if the client resends after a
dropped connection, the server returns the existing message instead of creating a duplicate.

Ordering uses the server's per-conversation **`seq`**, not timestamps: device clocks are wrong
surprisingly often, and two messages can share a millisecond.

### Interface

```text
REST
GET  /api/conversations?cursor=...                     → list with latestSeq, lastReadSeq
GET  /api/conversations/:id/messages?beforeSeq=900&limit=50   → older history
GET  /api/conversations/:id/messages?afterSeq=950      → catch up after reconnect

WebSocket (JSON frames)
client → server  { "type": "message.send", "clientId": "c-1",
                   "conversationId": "k1", "text": "Hi" }
server → client  { "type": "message.ack", "clientId": "c-1", "id": "m-77", "seq": 951 }
server → client  { "type": "message.new", "message": { ...Message } }
client → server  { "type": "typing", "conversationId": "k1" }
server → client  { "type": "typing", "conversationId": "k1", "userId": "u2" }
client → server  { "type": "read", "conversationId": "k1", "seq": 951 }
server → client  { "type": "receipt", "conversationId": "k1",
                   "userId": "u2", "readSeq": 951 }
both             { "type": "ping" } / { "type": "pong" }
```

```mermaid
sequenceDiagram
  participant U as User
  participant UI as Chat UI
  participant S as Sync engine
  participant WS as Server
  U->>UI: presses Enter
  UI->>S: send text with new clientId
  S->>UI: add message as pending
  S->>WS: message.send with clientId
  WS-->>S: message.ack with id and seq
  S->>UI: mark sent, order by seq
  WS-->>S: receipt readSeq from other user
  S->>UI: mark read
```

### The message reducer

```ts
type ChatState = {
  byClientId: Record<string, Message>;
  order: Record<string, string[]>;   // conversationId → clientIds sorted for display
};

type Event =
  | { type: 'local/send'; message: Message }
  | { type: 'server/ack'; clientId: string; id: string; seq: number }
  | { type: 'server/new'; message: Message }
  | { type: 'local/failed'; clientId: string };

function sortKey(m: Message) {
  // sent messages by seq; pending ones go to the bottom in creation order
  return m.seq ?? Number.MAX_SAFE_INTEGER;
}

function insertSorted(state: ChatState, m: Message) {
  const ids = state.order[m.conversationId] ?? [];
  const next = ids.includes(m.clientId) ? ids : [...ids, m.clientId];
  next.sort((a, b) => sortKey(state.byClientId[a]) - sortKey(state.byClientId[b]));
  state.order[m.conversationId] = next;
}

export function chatReducer(prev: ChatState, e: Event): ChatState {
  const state = structuredClone(prev);   // keep it simple here; Immer in real code
  switch (e.type) {
    case 'local/send':
      state.byClientId[e.message.clientId] = e.message;
      insertSorted(state, e.message);
      break;
    case 'server/ack': {
      const m = state.byClientId[e.clientId];
      if (m) {
        Object.assign(m, { id: e.id, seq: e.seq, status: 'sent' as const });
        insertSorted(state, m);
      }
      break;
    }
    case 'server/new': {
      const existing = state.byClientId[e.message.clientId];
      if (existing?.seq) break;                    // duplicate delivery: ignore
      state.byClientId[e.message.clientId] = { ...existing, ...e.message };
      insertSorted(state, e.message);
      break;
    }
    case 'local/failed':
      if (state.byClientId[e.clientId]) state.byClientId[e.clientId].status = 'failed';
      break;
  }
  return state;
}
```

(Sorting the whole array on every insert is fine for a sketch; real code inserts with binary
search, and Redux Toolkit's `createEntityAdapter` with `sortComparer` does it for you.)

### A resilient WebSocket client

```ts
type Handler = (msg: any) => void;

export function createSocket(url: string, onMessage: Handler, onReconnect: () => void) {
  let ws: WebSocket | null = null;
  let attempt = 0;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let closedByUser = false;
  const queue: string[] = [];

  function connect() {
    ws = new WebSocket(url);
    ws.onopen = () => {
      if (attempt > 0) onReconnect();       // fetch missed messages (afterSeq)
      attempt = 0;
      while (queue.length) ws!.send(queue.shift()!);
      heartbeat = setInterval(() => ws?.send(JSON.stringify({ type: 'ping' })), 25_000);
    };
    ws.onmessage = (e) => onMessage(JSON.parse(e.data));
    ws.onclose = () => {
      clearInterval(heartbeat);
      if (closedByUser) return;
      const base = Math.min(30_000, 1_000 * 2 ** attempt++);   // 1s, 2s, 4s ... 30s
      const delay = base / 2 + Math.random() * (base / 2);      // jitter
      setTimeout(connect, delay);
    };
  }

  addEventListener('online', () => {
    if (ws?.readyState === WebSocket.CLOSED) connect();
  });
  connect();

  return {
    send(data: object) {
      const frame = JSON.stringify(data);
      if (ws?.readyState === WebSocket.OPEN) ws.send(frame);
      else queue.push(frame);
    },
    close() { closedByUser = true; ws?.close(); },
  };
}
```

:::warning The thundering herd
If the server restarts and 100,000 clients all reconnect after exactly 1 second, they knock it
over again. **Exponential backoff with jitter** spreads reconnects out. The server can also
send a "retry after" hint.
:::

### Optimizations and edge cases

- **Message list rendering**: virtualize (react-virtuoso and TanStack Virtual support
  reverse/bottom-anchored lists). Keep the view pinned to the bottom only if the user is
  already at the bottom; otherwise show "3 new messages ↓". Load older history with an
  IntersectionObserver at the top and **preserve scroll offset** when prepending.
- **Catching up**: after reconnect, request `afterSeq=lastKnownSeq` per open conversation
  (and refresh the conversation list) to fill gaps; de-duplicate by clientId/id.
- **Offline outbox**: store pending messages in IndexedDB; on reconnect, send in order. Show
  a "failed, tap to retry" state after repeated errors. Server idempotency makes resending safe.
- **Typing indicators**: throttle outgoing `typing` events (at most one every 2–3 s), and
  expire incoming indicators after ~5 s without updates.
- **Multiple tabs**: either one socket per tab, or a SharedWorker / leader tab owning the
  socket and broadcasting via `BroadcastChannel` (chapter 10). Sync read state across tabs.
- **Unread counts**: `latestSeq - lastReadSeq`; send `read` when messages are actually visible
  (IntersectionObserver) and the tab is focused, batched.
- **Notifications**: the Notifications API and Web Push (service worker) when the tab is hidden;
  update `document.title` with the unread count.
- **Accessibility**: the message list uses `role="log"` (implicitly `aria-live="polite"`), so new
  messages are announced; avoid announcing your own sent messages twice; keep focus in the
  composer after sending; Enter sends and Shift+Enter adds a new line, both documented.
- **Security**: messages are user content: render as text, linkify safely, sanitize any
  markdown (chapter 13). Authenticate the WebSocket (cookie on the same site, or a short-lived
  ticket in the first frame), not a long-lived token in the URL, which ends up in logs.
- **Performance**: memoize `MessageBubble` by id + status; subscribe each bubble to its own
  message via a selector so a new message doesn't re-render the whole list.

## Design D: E-Commerce Product Listing and Cart

:::eli10 A shop window and a shopping basket
The shop window must look great to everyone walking by (and to the search-engine robots who
tell people where shops are), so it is arranged before the door opens. The basket is personal:
it follows you around the shop, and if you leave and come back tomorrow, it should still have
your things. When you pay, the cashier checks the real prices, not the tags you saw yesterday.
:::

### Requirements

**Functional**

- Category/search listing page: grid of products with image, name, price, rating, stock badge.
- Filters (brand, price range, size, colour), sort, and pagination.
- Product detail page (PDP) with variants and "Add to cart".
- Cart: add, change quantity, remove; visible count in the header; works for guests.
- Cart persists across sessions; a guest cart merges into the account cart on login.

**Non-functional**

- Excellent SEO and sharable URLs for listings and products.
- Fast on mobile: LCP under 2.5 s at the 75th percentile, INP under 200 ms, CLS under 0.1.
- Prices and stock must be correct at checkout even if cached pages are slightly stale.
- Accessible (WCAG 2.2 AA), localized currency and formats.
- Handles traffic spikes (sales) without the frontend becoming the bottleneck.

### Architecture

```mermaid
flowchart TD
  CDN["CDN and edge cache"] --> NEXT["Next.js App Router"]
  NEXT --> PLP["Listing page: Server Component"]
  PLP --> FILT["Filters: Client Component, URL state"]
  PLP --> GRID["ProductGrid: server rendered"]
  GRID --> CARD["ProductCard"]
  CARD --> ADD["AddToCartButton: client"]
  NEXT --> HDR["Header with CartBadge: client"]
  ADD --> CART["Cart query and mutations"]
  HDR --> CART
  CART --> CAPI["Cart API"]
  PLP --> SAPI["Search API"]
```

**Rendering strategy** (chapter 5):

| Page              | Strategy                                       | Why                               |
|-------------------|------------------------------------------------|-----------------------------------|
| Home, categories  | Static/ISR, revalidate every few minutes       | SEO, CDN-fast, changes slowly     |
| Search / filters  | SSR (dynamic), CDN-cached by full URL briefly  | Infinite combinations, needs SEO  |
| Product detail    | ISR + on-demand revalidation on price change   | SEO, high traffic                 |
| Price and stock box | Streamed or client-fetched, short cache      | Must be fresh                     |
| Cart, checkout    | Client/SSR without caching, personalized       | Private data                      |

With Next.js, **Partial Prerendering** (Next.js 15 experimental; in Next.js 16 enabled through
Cache Components) fits well: a static shell for the product page plus a streamed dynamic hole
for price, stock and personalized recommendations.

### Data model

```ts
type ProductSummary = {
  id: string; slug: string; name: string;
  image: { url: string; width: number; height: number; alt: string };
  price: { amount: number; currency: string };   // minor units (cents) as integer
  rating: { average: number; count: number };
  inStock: boolean;
};

type Facet = {
  key: 'brand' | 'size' | 'color';
  values: { value: string; count: number }[];
};

type ListingResponse = {
  items: ProductSummary[];
  facets: Facet[];
  total: number;
  page: number;
  pageSize: number;
};

type CartLine = { lineId: string; productId: string; variantId: string;
                  qty: number; unitPrice: number; name: string };
type Cart = { id: string; lines: CartLine[]; subtotal: number; currency: string;
              version: number };
```

Where state lives:

| State                    | Home                                        |
|--------------------------|---------------------------------------------|
| Filters, sort, page      | **URL** search params (shareable, SEO, back button works) |
| Listing data             | Server render; client cache for transitions |
| Cart                     | **Server** (cart service), cached on client with TanStack Query |
| Guest cart id            | httpOnly cookie                             |
| UI: drawer open, toasts  | Local component or small client store       |

### Interface

```text
GET  /api/products?category=shoes&brand=nike,adidas&size=42&sort=price_asc&page=2
     → ListingResponse
       Cache-Control: public, s-maxage=60, stale-while-revalidate=300

GET    /api/cart                         → Cart
POST   /api/cart/lines                   { productId, variantId, qty }  → Cart
PATCH  /api/cart/lines/:lineId           { qty }                        → Cart
DELETE /api/cart/lines/:lineId                                          → Cart
POST   /api/cart/merge                   (after login; merges guest cart) → Cart
Headers: Idempotency-Key on POST, If-Match: <cart version> for concurrency
```

Returning the **whole cart** from every mutation keeps the client simple: replace the cached
cart with the response, which also brings server-computed totals, discounts and taxes.

### Filters in the URL

```tsx
'use client';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { useTransition } from 'react';

export function useFilters() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [isPending, startTransition] = useTransition();

  const get = (key: string) => params.get(key)?.split(',').filter(Boolean) ?? [];

  function toggle(key: string, value: string) {
    const next = new URLSearchParams(params);
    const current = new Set(get(key));
    current.has(value) ? current.delete(value) : current.add(value);
    if (current.size) next.set(key, [...current].sort().join(','));
    else next.delete(key);
    next.delete('page');                         // filters changed: back to page 1
    startTransition(() => {
      router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    });
  }

  return { get, toggle, isPending };
}
```

Sorting values keeps URLs canonical (`brand=adidas,nike` and `brand=nike,adidas` would
otherwise be two cache entries). The transition keeps the current grid visible (dimmed via
`isPending`) while the server renders the new results.

### Optimistic add to cart

```ts
import { useMutation, useQueryClient } from '@tanstack/react-query';

export function useAddToCart() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (line: { productId: string; variantId: string; qty: number }) =>
      fetch('/api/cart/lines', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json',
                   'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify(line),
      }).then((r) => {
        if (!r.ok) throw new Error('add failed');
        return r.json() as Promise<Cart>;
      }),
    onMutate: async (line) => {
      await qc.cancelQueries({ queryKey: ['cart'] });
      const previous = qc.getQueryData<Cart>(['cart']);
      if (previous) {
        qc.setQueryData<Cart>(['cart'], {
          ...previous,
          lines: [...previous.lines, {
            lineId: `temp-${line.variantId}`, unitPrice: 0, name: '…', ...line,
          }],
        });
      }
      return { previous };
    },
    onError: (_e, _line, ctx) => ctx?.previous && qc.setQueryData(['cart'], ctx.previous),
    onSuccess: (cart) => qc.setQueryData(['cart'], cart),   // server truth wins
  });
}
```

The badge count updates instantly; the server response replaces the guess with real prices.
On error, the cart rolls back and a toast explains.

:::warning Never trust client prices
The listing page might be cached for minutes; a price may have changed. The cart and checkout
APIs must recompute prices, discounts, stock and taxes on the server. The client shows what it
knows and clearly displays changes ("Price updated from $49 to $45").
:::

### Optimizations and edge cases

- **Images** dominate LCP on listing pages: responsive `srcset`/`sizes` (Next.js `<Image>`),
  AVIF/WebP, fixed aspect-ratio boxes, `priority`/`fetchpriority="high"` for the first row
  only, lazy-load the rest (chapter 12).
- **Pagination vs infinite scroll**: for SEO and "back to where I was", numbered pages (or
  "Load more" that also updates `?page=`) beat pure infinite scroll on listings.
- **SEO**: canonical URLs for filter combinations, `noindex` on thin combinations,
  `Product` structured data (JSON-LD) on PDPs, server-rendered titles and descriptions.
- **Spikes**: cache listings at the CDN with `s-maxage` + `stale-while-revalidate`; keep the cart
  API the only uncached hot path; queue-based waiting rooms for extreme drops.
- **Guest cart merge**: on login call `POST /cart/merge`; define rules (sum quantities, cap by
  stock) and tell the user what changed.
- **Concurrency**: two tabs editing the cart; use the cart `version` with `If-Match` and refetch
  on `412 Precondition Failed`; sync tabs with `BroadcastChannel` or refetch on focus (TanStack
  Query's `refetchOnWindowFocus`).
- **Accessibility**: filters as real checkboxes in `fieldset`/`legend`; announce result counts in
  a live region after filtering; "Add to cart" announces success (`role="status"`) and doesn't
  steal focus; the cart drawer is a proper dialog with focus trap and Escape.
- **i18n**: prices formatted with `Intl.NumberFormat` and integer minor units (never floats for
  money); currency per market; translated slugs carefully redirected.
- **Analytics**: Product Viewed / Added / Checkout Started events with a typed schema (chapter 14);
  Order Completed from the server.

## Design E: Analytics Dashboard

:::eli10 A wall of gauges in a control room
Picture a spaceship control room: a wall of screens, each showing one thing (fuel, speed,
oxygen). If one screen breaks, the others keep working. A single dial on the desk ("show last
7 days") changes what every screen shows. Some screens show so many numbers that a helper
squeezes them into a simpler picture before displaying them.
:::

### Requirements

**Functional**

- A dashboard of widgets: KPI tiles, line/bar charts, tables, maps.
- Global filters (date range, region, product) that apply to all widgets; per-widget options.
- Users can rearrange and resize widgets and save layouts; share a dashboard link.
- Drill-down from a chart into a detailed table; export CSV.
- Near-real-time data for some widgets (refresh every 30–60 s).

**Non-functional**

- Dashboard usable within ~2 s even with 12+ widgets; widgets load independently.
- Charts with up to ~1M raw points stay responsive.
- One failing widget never breaks the page.
- Accessible charts (data available as tables, keyboard access, colour-blind safe palettes).
- Teams can add new widget types without touching the dashboard core.

### Architecture

```mermaid
flowchart TD
  PAGE["DashboardPage"] --> FB["FilterBar: URL state"]
  PAGE --> GRID["LayoutGrid: drag and resize"]
  GRID --> WF["WidgetFrame: error boundary, Suspense"]
  WF --> REG["Widget registry"]
  REG --> KPI["KpiWidget"]
  REG --> LINE["LineChartWidget"]
  REG --> TABLE["TableWidget: virtualized"]
  WF --> DQ["Widget data query"]
  DQ --> QAPI["Query API"]
  LINE --> WK["Web Worker: downsample"]
```

- **Config-driven**: a dashboard is JSON (layout + widget configs). The page renders whatever
  the config describes via a **registry** that maps `type` → lazy-loaded component.
- **WidgetFrame**: every widget is wrapped in its own error boundary and Suspense boundary,
  with a title bar, refresh, and menu (export, view as table).
- **Data**: each widget declares a query (metric, dimensions, filters); the frame fetches it
  with TanStack Query, so identical queries are deduplicated and cached.

### Data model

```ts
type GlobalFilters = { from: string; to: string; region?: string[]; product?: string[] };

type WidgetConfig =
  | { id: string; type: 'kpi'; title: string; metric: string; compareTo?: 'prev_period' }
  | { id: string; type: 'line'; title: string; metric: string; groupBy?: string;
      interval: 'hour' | 'day' | 'week' }
  | { id: string; type: 'table'; title: string; metrics: string[]; dimensions: string[] };

type DashboardConfig = {
  id: string; name: string; version: number;
  layout: { i: string; x: number; y: number; w: number; h: number }[];  // grid units
  widgets: WidgetConfig[];
};

type SeriesResponse = {
  series: { name: string; points: [number, number][] }[];   // [timestampMs, value]
  meta: { granularity: string; sampled: boolean; generatedAt: string };
};
```

Global filters live in the **URL** (`?from=2026-12-01&to=2026-12-18&region=eu`), so a link
reproduces exactly what you see. Layout and widget configs are server data (saved per user or
team), edited locally and saved with a version for conflict detection.

### Interface

```text
GET  /api/dashboards/:id                → DashboardConfig
PUT  /api/dashboards/:id                (If-Match: version) → DashboardConfig
POST /api/query
     { "metric": "revenue", "interval": "day", "groupBy": "region",
       "filters": { "from": "2026-12-01", "to": "2026-12-18", "region": ["eu"] },
       "maxPoints": 1000 }
     → SeriesResponse
GET  /api/query/export?...              → text/csv (streamed)
```

`maxPoints` lets the **server** aggregate to roughly the pixel width of the chart. Sending a
million points to draw on an 800-pixel-wide chart wastes bandwidth and CPU.

### Widget registry and frame

```tsx
// registry.ts
import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

type WidgetProps<C> = { config: C; filters: GlobalFilters };
type AnyWidget = LazyExoticComponent<ComponentType<WidgetProps<any>>>;

export const registry: Record<WidgetConfig['type'], AnyWidget> = {
  kpi: lazy(() => import('./widgets/KpiWidget')),
  line: lazy(() => import('./widgets/LineChartWidget')),
  table: lazy(() => import('./widgets/TableWidget')),
};
```

```tsx
// WidgetFrame.tsx
import { Suspense } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { QueryErrorResetBoundary } from '@tanstack/react-query';
import { registry } from './registry';

type FrameProps = { config: WidgetConfig; filters: GlobalFilters };

export function WidgetFrame({ config, filters }: FrameProps) {
  const Widget = registry[config.type];
  return (
    <section className="widget" aria-labelledby={`${config.id}-title`}>
      <h2 id={`${config.id}-title`}>{config.title}</h2>
      <QueryErrorResetBoundary>
        {({ reset }) => (
          <ErrorBoundary
            onReset={reset}
            resetKeys={[filters]}
            fallbackRender={({ resetErrorBoundary }) => (
              <div role="alert">
                This widget could not load.
                <button onClick={resetErrorBoundary}>Retry</button>
              </div>
            )}
          >
            <Suspense fallback={<div className="widget-skeleton" aria-busy="true" />}>
              <Widget config={config} filters={filters} />
            </Suspense>
          </ErrorBoundary>
        )}
      </QueryErrorResetBoundary>
    </section>
  );
}
```

Inside a widget, `useSuspenseQuery({ queryKey: ['query', config, filters], queryFn })` (TanStack
Query v5) suspends until data arrives. Because each widget has its own boundaries, 12 widgets
load and fail independently, and code for unused widget types is never downloaded.

:::tip Stable query keys
Put the **semantic** inputs in the key (`metric`, `interval`, `filters`), not object
identities. TanStack Query hashes keys deterministically, so two widgets asking for the same
metric with the same filters share one request.
:::

### Downsampling in a Web Worker

Even after server aggregation you sometimes receive large series (zooming, raw mode). Heavy
work on the main thread blocks input and ruins INP; move it to a worker.

```ts
// downsample.worker.ts — keep min and max per bucket so spikes stay visible
self.onmessage = (e: MessageEvent<{ points: [number, number][]; buckets: number }>) => {
  const { points, buckets } = e.data;
  if (points.length <= buckets * 2) { postMessage(points); return; }
  const size = points.length / buckets;
  const out: [number, number][] = [];
  for (let b = 0; b < buckets; b++) {
    const start = Math.floor(b * size);
    const end = Math.min(points.length, Math.floor((b + 1) * size));
    let min = points[start], max = points[start];
    for (let i = start + 1; i < end; i++) {
      if (points[i][1] < min[1]) min = points[i];
      if (points[i][1] > max[1]) max = points[i];
    }
    out.push(...(min[0] <= max[0] ? [min, max] : [max, min]));
  }
  postMessage(out);
};
```

```ts
// useDownsampled.ts
import { useEffect, useState } from 'react';

export function useDownsampled(points: [number, number][], buckets: number) {
  const [result, setResult] = useState<[number, number][]>([]);
  useEffect(() => {
    const worker = new Worker(new URL('./downsample.worker.ts', import.meta.url),
                              { type: 'module' });
    worker.onmessage = (e) => setResult(e.data);
    worker.postMessage({ points, buckets });
    return () => worker.terminate();
  }, [points, buckets]);
  return result;
}
```

(`new Worker(new URL(..., import.meta.url))` is understood by Vite, webpack 5 and Rspack. For
very large arrays, send `Float64Array` buffers as transferables to avoid copying. The LTTB
algorithm gives visually better downsampling if you need it.)

### Optimizations and edge cases

- **Chart rendering**: SVG charts (Recharts, Visx) are easy and accessible up to a few thousand
  marks; beyond that use **Canvas** or WebGL (ECharts, uPlot, deck.gl).
- **Loading priority**: render above-the-fold widgets first; mount below-the-fold widgets when
  they approach the viewport (IntersectionObserver), so 30 widgets don't fire 30 queries at once.
- **Refreshing**: `refetchInterval` per widget (30–60 s) and pause when the tab is hidden
  (TanStack Query does this by default with `refetchIntervalInBackground: false`); or SSE push
  for truly live tiles. Show "Updated 20 s ago".
- **Filter changes**: wrap URL updates in `startTransition` and use `placeholderData:
  keepPreviousData` so charts keep the old data (dimmed) instead of flashing skeletons.
- **Big tables**: virtualize rows and columns (TanStack Table + TanStack Virtual); sort/filter
  on the server for large data; stream CSV exports from the server rather than building them
  in the browser.
- **Layout editing**: react-grid-layout or similar; save with optimistic concurrency
  (`If-Match: version`); undo for accidental moves.
- **Accessibility**: every chart has a text summary ("Revenue rose 12% this week") and a
  "View as table" option; don't encode meaning in colour alone (use patterns/labels);
  colour-blind-safe palettes; keyboard-reachable tooltips; respect reduced motion.
- **Time zones**: decide whether "day" means the user's or the business's time zone and show
  it; send ISO dates with zone info to the API.
- **Security and multi-tenancy**: the API enforces which metrics and rows a user can see;
  never filter sensitive rows only in the client.
- **Extensibility**: the registry plus typed configs let other teams add widget types as
  packages (or even as federated modules, chapter 9) without changing the core.

## Recurring Building Blocks

| Problem                         | Building block                                   | Seen in                  |
|---------------------------------|--------------------------------------------------|--------------------------|
| Too many requests while typing  | Debounce + abort + cache                          | Autocomplete             |
| Long lists                      | Virtualization, cursor pagination, `maxPages`     | Feed, chat, tables       |
| Instant feedback on writes      | Optimistic update + rollback + idempotency key    | Likes, cart, chat        |
| Real-time updates               | WebSocket/SSE + catch-up by sequence or cursor    | Chat, dashboard, feed    |
| Shareable view state            | URL search params                                 | Listing filters, dashboard |
| Independent failure             | Error boundary + Suspense per region              | Dashboard, MFEs          |
| Heavy computation               | Web Worker, server-side aggregation               | Dashboard                |
| SEO + speed                     | SSR/ISR/PPR + CDN caching                         | E-commerce               |
| Correctness of money/stock      | Server recomputes; client displays                | Cart, checkout           |

## Practice

:::question Q1. Why does a chat message need both a client id and a server id?
**Answer:** The client id exists the moment the user hits Send, so the UI can render the
message immediately (optimistic) and later match the server's acknowledgement to it. It also
acts as an idempotency key: if the connection drops and the client resends, the server
recognizes the clientId and doesn't create a duplicate. The server id (and sequence number)
is the permanent identity and the source of the authoritative order.
:::

:::question Q2. Why order chat messages by a server sequence number instead of timestamps?
**Answer:** Client clocks can be wrong by seconds or hours, and different users' devices
disagree, so timestamp ordering can show replies before questions. Two messages can also share
a timestamp. A per-conversation sequence number assigned by the server is strictly increasing
and identical for everyone; it also makes gap detection easy ("I have up to 950, fetch
afterSeq=950").
:::

:::question Q3. Why should listing filters live in the URL rather than in React state or Redux?
**Answer:** URL state is shareable (send the link), bookmarkable, works with back/forward,
survives refresh, and can be server-rendered and indexed for SEO. It also gives CDNs a natural
cache key. React or Redux state would be lost on refresh and invisible to the server and to
search engines.
:::

:::question Q4. What does this print, and why might it surprise a dashboard developer?
```js
const a = { metric: 'revenue', filters: { from: '2026-12-01' } };
const b = { metric: 'revenue', filters: { from: '2026-12-01' } };
console.log(a === b, JSON.stringify(a) === JSON.stringify(b));
```
**Answer:**
```text
false true
```
Two objects with equal content are different references. If you dedupe or memoize by
reference (`useEffect` deps, `Map` keys), identical widget queries look different. TanStack
Query hashes query keys structurally (with sorted object keys), so these two would share a
cache entry; plain `JSON.stringify` is order-sensitive, which is why libraries use stable
hashing.
:::

:::question Q5. How do you keep one broken widget from breaking the whole dashboard?
**Answer:** Wrap each widget in its own error boundary (and Suspense boundary) with a local
fallback and a retry button, combined with `QueryErrorResetBoundary` so retry refetches. Load
widget code lazily so a chunk failure is also contained. Report the error with the widget
type and id for observability. The rest of the page keeps rendering.
:::

:::question Q6. Why must the server recompute cart prices even though the client already shows them?
**Answer:** The client is untrusted (anyone can edit requests) and its data may be stale
(cached listing pages, open tabs from yesterday, flash sales ending). The server is the only
authority for price, discounts, stock and tax. The client should display the server's
computed cart and clearly show any changes.
:::

:::question Q7. When would you choose Canvas over SVG for charts?
**Answer:** When there are many marks (roughly more than a few thousand points or shapes) or
frequent redraws (live streaming, pan/zoom). SVG creates a DOM node per mark, which becomes
slow to render and update. Canvas draws pixels with no per-mark DOM. The trade-off: Canvas
needs extra work for accessibility (text summaries, data tables) and hit-testing for tooltips.
:::

:::exercise Implement exponential backoff with full jitter and a cap
Write `backoffDelay(attempt, { base = 500, cap = 30_000 })` that returns a random delay
between 0 and `min(cap, base * 2^attempt)`, and a `withRetry(fn, maxAttempts)` helper using it.

**Solution**

```ts
export function backoffDelay(attempt: number, { base = 500, cap = 30_000 } = {}) {
  const max = Math.min(cap, base * 2 ** attempt);
  return Math.random() * max;                    // "full jitter"
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 5): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts - 1) await sleep(backoffDelay(attempt));
    }
  }
  throw lastError;
}

// attempt 0 → up to 500 ms, 1 → 1 s, 2 → 2 s, 3 → 4 s ... capped at 30 s
```

Why it works: doubling the window reduces load on a struggling server; full jitter spreads
clients across the whole window so they don't retry in sync (the thundering herd). The cap
keeps waits reasonable. Don't retry non-transient errors (400, 401, 403) in real code.
:::

:::exercise Build a URL-synced date range filter without Next.js
Using React Router 7, write `useDateRange()` returning `{ from, to, setRange }`, defaulting to
the last 7 days, storing values as `YYYY-MM-DD` in `?from=&to=`, and replacing (not pushing)
history entries.

**Solution**

```tsx
import { useSearchParams } from 'react-router';

const iso = (d: Date) => d.toISOString().slice(0, 10);

function defaults() {
  const to = new Date();
  const from = new Date(to);
  from.setDate(to.getDate() - 6);
  return { from: iso(from), to: iso(to) };
}

export function useDateRange() {
  const [params, setParams] = useSearchParams();
  const d = defaults();
  const from = params.get('from') ?? d.from;
  const to = params.get('to') ?? d.to;

  function setRange(next: { from: string; to: string }) {
    if (next.from > next.to) return;                     // ISO dates compare as strings
    setParams((prev) => {
      const p = new URLSearchParams(prev);
      p.set('from', next.from);
      p.set('to', next.to);
      return p;
    }, { replace: true });
  }

  return { from, to, setRange };
}
```

Why it works: the URL is the single source of truth, so the dashboard link reproduces the
view; `replace: true` avoids filling history with every tweak. Note `toISOString()` uses UTC;
for a business time zone, format with `Intl.DateTimeFormat('en-CA', { timeZone })`, which
yields `YYYY-MM-DD`.
:::

:::exercise Make the cart badge update instantly and correctly
Given the `useAddToCart` mutation, write a `CartBadge` that shows the total quantity from the
cached cart, announces changes politely, and stays correct after the server responds.

**Solution**

```tsx
import { useQuery } from '@tanstack/react-query';

async function fetchCart(): Promise<Cart> {
  const res = await fetch('/api/cart', { credentials: 'include' });
  if (!res.ok) throw new Error('cart failed');
  return res.json();
}

export function CartBadge() {
  const { data: count = 0 } = useQuery({
    queryKey: ['cart'],
    queryFn: fetchCart,
    select: (cart) => cart.lines.reduce((sum, l) => sum + l.qty, 0),
    staleTime: 30_000,
  });
  return (
    <a href="/cart" aria-label={`Cart, ${count} ${count === 1 ? 'item' : 'items'}`}>
      <CartIcon aria-hidden="true" />
      <span className="badge" aria-hidden="true">{count}</span>
      <span role="status" className="visually-hidden">
        {count > 0 ? `${count} in cart` : ''}
      </span>
    </a>
  );
}
```

Why it works: the badge reads the same `['cart']` cache entry the mutation updates
optimistically, so it changes the instant the user clicks; `onSuccess` then replaces it with
the server's cart, and `onError` restores the previous one. `select` derives the count and
only re-renders when the number changes. In a localized app, build the label with ICU plurals
(chapter 14).
:::

:::remember
- Chat: WebSockets with heartbeats and jittered backoff; client ids for optimistic, idempotent sends.
- Order chat by server sequence numbers; catch up after reconnect with `afterSeq`; keep an offline outbox.
- E-commerce: pick rendering per page (ISR/SSR/PPR), keep filters in the URL, and cache at the CDN.
- The cart lives on the server; the client updates optimistically and the server recomputes money and stock.
- Dashboards are config-driven: a registry of lazy widgets, each with its own error and Suspense boundary.
- Aggregate on the server to roughly pixel resolution; downsample and crunch heavy data in Web Workers.
- Shared filters belong in the URL; stable, semantic query keys deduplicate requests.
- Accessibility differs per product: `role="log"` for chat, fieldsets for filters, tables and summaries for charts.
- Across designs the same blocks repeat: debounce/abort, virtualization, optimistic updates, real-time sync, URL state.
:::
