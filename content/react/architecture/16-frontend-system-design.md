# Frontend System Design: The RADIO Framework

:::goals
- Understand what "frontend system design" means and how it differs from backend design
- Use a repeatable framework, RADIO: Requirements, Architecture, Data model, Interface, Optimizations
- Ask the right clarifying questions and turn vague asks into a scoped design
- Fully design an autocomplete (typeahead) component: debouncing, races, caching, ARIA combobox
- Fully design a news feed with infinite scroll: cursor pagination, normalization, virtualization
- Know the cross-cutting checklist (performance, accessibility, i18n, security, observability)
:::

Every chapter so far gave you one tool: folder structure, state architecture, rendering
strategies, micro-frontends, performance, security, testing. System design is where you use
all of them together to answer one question: **"How would you build X?"** This chapter gives
you a framework and two fully worked designs. The next chapter adds three more.

## What Frontend System Design Is

:::eli10 Planning a treehouse
Before building a treehouse, you don't grab a hammer. You ask: who will use it (two kids or
ten)? What must it have (a ladder, a roof, a secret door)? Which tree is strong enough? What
wood do we have? Then you draw a plan, list the parts, decide how they connect, and only then
think about extras like a rope swing. System design is drawing that plan for software before
writing the code.
:::

Backend system design talks about databases, sharding, load balancers and queues. **Frontend
system design** focuses on what happens in and around the browser:

- How the UI is split into components, and who owns which state.
- How data flows between the server, a client cache and the components.
- The API contracts the frontend needs (and would ask the backend for).
- Rendering strategy, performance, accessibility, offline behaviour, security, i18n.

There are two flavours of task:

| Flavour              | Example                                         | Focus                         |
|----------------------|-------------------------------------------------|-------------------------------|
| Component design     | Autocomplete, image carousel, date picker, modal | Component API, a11y, state   |
| Application design   | News feed, chat, e-commerce, dashboard, docs editor | Architecture, data, network |

:::tip Talk in trade-offs
There is rarely one right answer. Strong designs name the options, pick one, and say **why**
and **what it costs**: "Cursor pagination, because the feed changes while you scroll; the cost
is that you can't jump to page 7."
:::

## The RADIO Framework

RADIO is a popular, easy-to-remember structure for frontend designs (described by
GreatFrontEnd). It keeps you from jumping into code before you know what you are building,
and from forgetting whole areas like accessibility.

```mermaid
flowchart LR
  R["R: Requirements"] --> A["A: Architecture"]
  A --> D["D: Data model"]
  D --> I["I: Interface and API"]
  I --> O["O: Optimizations and deep dives"]
```

A rough time split for a 45–60 minute system design practice session:

| Step | What you produce                                         | Share of time |
|------|----------------------------------------------------------|---------------|
| R    | Functional + non-functional requirements, scope, out of scope | ~10–15%  |
| A    | Component/architecture diagram, responsibilities         | ~15–20%       |
| D    | Server data entities, client state, where each lives     | ~10–15%       |
| I    | API endpoints/payloads, component props, events          | ~10–15%       |
| O    | Performance, a11y, network, i18n, security, edge cases   | ~40–50%       |

### R — Requirements

:::eli10 Asking what the birthday kid wants
Before baking a birthday cake you ask: chocolate or vanilla? How many guests? Any allergies?
Baking first and asking later wastes a cake.
:::

Split requirements into two lists:

- **Functional**: what the user can do. "Type a query and see up to 10 suggestions."
- **Non-functional**: how well it must work. Performance targets, devices, offline support,
  accessibility level, supported locales, scale (how many items, how many users), SEO.

Clarifying questions that apply to almost everything:

- Who are the users, on which devices and networks? Mobile-first? Low-end Android?
- How much data? 50 items or 5 million? Does it change in real time?
- Does it need SEO (public pages) or is it behind login?
- Which browsers? Accessibility target (WCAG 2.2 AA)? Languages, RTL?
- Is there an existing API, or are we designing it too?
- What is explicitly **out of scope**?

Write assumptions down when there is no one to answer: "Assuming ~10k suggestions server-side,
results ranked by the server."

### A — Architecture

Draw the major pieces and how data moves between them. A common generic shape:

```mermaid
flowchart LR
  SRV["Server or API"] <-->|"HTTP, WebSocket"| CTRL["Controller: data fetching, sync"]
  CTRL <--> STORE["Client store: cache and app state"]
  STORE --> VIEW["View: components"]
  VIEW -->|"user events"| CTRL
```

For each box, say its **responsibility**. Then zoom into the component tree for the main
screen. Mention the rendering strategy (chapter 5) and why.

### D — Data model

List the **entities** coming from the server (with key fields) and the **client-only state**
(UI state, form state, URL state). For each piece of state, say where it lives, using the
categories from chapter 4: server cache (TanStack Query, RTK Query), global client state
(Zustand, Redux), local component state, URL, persisted storage.

### I — Interface

Two kinds of interfaces:

- **Server API**: endpoints, methods, parameters, response shapes, pagination, errors. REST,
  GraphQL or WebSocket messages.
- **Component API**: the props/events of the main reusable components, for component-design
  tasks especially.

### O — Optimizations and deep dives

This is where senior designs stand out. Walk through the checklist and go deep on the two or
three topics that matter most for **this** product:

| Area            | Questions to ask yourself                                                  |
|-----------------|----------------------------------------------------------------------------|
| Performance     | Bundle size, code splitting, rendering strategy, virtualization, images    |
| Network         | Caching, deduplication, request cancellation, retries, batching, prefetch |
| UX              | Loading/empty/error states, optimistic updates, skeletons, perceived speed |
| Accessibility   | Keyboard, focus, roles and names, live regions, contrast, reduced motion  |
| i18n            | Text length, RTL, dates/numbers, pluralization                             |
| Security        | XSS on user content, auth, CSRF, rate limits                               |
| Offline/resilience | Flaky networks, retries, queues, stale data                             |
| Observability   | Errors, RUM, analytics events                                              |

:::warning The two classic mistakes
First, starting to code or draw boxes before agreeing on requirements: you design the wrong
thing. Second, spending all the time on the happy path and never reaching optimizations,
which is where the real engineering judgement shows.
:::

## Design A: Autocomplete (Typeahead)

:::eli10 A helpful librarian
You start saying "Harry Po..." and a librarian who has heard thousands of requests says "Harry
Potter? Here are the seven books." She doesn't run to the shelves after every single letter;
she waits for you to pause. If you already asked for "Harry" a minute ago, she remembers the
answer. And she ignores an old answer if you've already changed your question.
:::

### Requirements

**Functional**

- As the user types, show up to 10 suggestions from the server.
- Navigate suggestions with the keyboard (Up/Down, Enter to select, Escape to close) and mouse.
- Highlight the part of each suggestion that matches the query.
- Selecting a suggestion fills the input and notifies the parent (`onSelect`).
- Show loading, empty ("No results") and error states.

**Non-functional**

- Feels instant: suggestions within ~100–300 ms of the user pausing.
- Don't overload the server: not one request per keystroke.
- Fully accessible (WCAG 2.2 AA, ARIA combobox pattern).
- Works on mobile (touch, virtual keyboard) and in RTL locales.
- Reusable: different data sources (users, products, cities) with custom rendering.

**Out of scope:** multi-select chips, server-side ranking algorithm.

### Architecture

```mermaid
flowchart TD
  AC["Autocomplete"] --> IN["Input: role combobox"]
  AC --> LB["Listbox popup"]
  LB --> OPT["Option items"]
  AC --> HOOK["useAutocomplete hook"]
  HOOK --> DEB["Debounce"]
  HOOK --> CACHE["Result cache"]
  HOOK --> NET["Fetcher with AbortController"]
  NET --> API["Search API"]
```

- **Autocomplete**: renders input and listbox, wires keyboard and ARIA.
- **useAutocomplete**: owns query, results, status, highlighted index; debounces; cancels
  stale requests; reads and writes the cache.
- **Fetcher**: injected by the parent (`fetchSuggestions(query, signal)`), so the component is
  data-source agnostic.

### Data model

```ts
type Suggestion = { id: string; label: string; meta?: string };

type AutocompleteState = {
  query: string;                     // what the user typed
  results: Suggestion[];             // current suggestions
  status: 'idle' | 'loading' | 'success' | 'error';
  isOpen: boolean;
  activeIndex: number;               // -1 = none highlighted
};

// cache: normalized query → results, with a timestamp for expiry
type CacheEntry = { results: Suggestion[]; at: number };
```

### Interface

Server API:

```text
GET /api/search/suggest?q=harry%20po&limit=10&locale=en-GB

200 OK
{
  "query": "harry po",
  "results": [
    { "id": "b1", "label": "Harry Potter and the Philosopher's Stone", "meta": "Book" },
    { "id": "b2", "label": "Harry Potter and the Chamber of Secrets", "meta": "Book" }
  ]
}
Cache-Control: public, max-age=60
```

Component API:

```ts
type AutocompleteProps<T extends Suggestion> = {
  label: string;                                         // required for a11y
  fetchSuggestions: (q: string, signal: AbortSignal) => Promise<T[]>;
  onSelect: (item: T) => void;
  renderItem?: (item: T, query: string) => React.ReactNode;
  minChars?: number;                                     // default 2
  debounceMs?: number;                                   // default 250
  placeholder?: string;
};
```

### The hook: debounce, cancel, cache

```ts
// useAutocomplete.ts
import { useEffect, useRef, useState } from 'react';

const TTL_MS = 5 * 60_000;
const MAX_ENTRIES = 50;

export function useAutocomplete<T>(
  fetcher: (q: string, signal: AbortSignal) => Promise<T[]>,
  { minChars = 2, debounceMs = 250 } = {},
) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<T[]>([]);
  const [status, setStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const cache = useRef(new Map<string, { results: T[]; at: number }>());

  useEffect(() => {
    const key = query.trim().toLowerCase();
    if (key.length < minChars) {
      setResults([]);
      setStatus('idle');
      return;
    }
    const hit = cache.current.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) {
      setResults(hit.results);
      setStatus('success');
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setStatus('loading');
      try {
        const data = await fetcher(key, controller.signal);
        cache.current.delete(key);                     // re-insert = most recent
        cache.current.set(key, { results: data, at: Date.now() });
        if (cache.current.size > MAX_ENTRIES) {
          const oldest = cache.current.keys().next().value!;
          cache.current.delete(oldest);                // simple LRU eviction
        }
        setResults(data);
        setStatus('success');
      } catch (err) {
        if ((err as Error).name !== 'AbortError') setStatus('error');
      }
    }, debounceMs);

    return () => {
      clearTimeout(timer);       // user typed again before the pause ended
      controller.abort();        // or a request is in flight: cancel it
    };
  }, [query, fetcher, minChars, debounceMs]);

  return { query, setQuery, results, status };
}
```

:::concept Why the cleanup solves race conditions
Imagine the user types "ca" then "cat". The request for "ca" is slow, "cat" is fast. Without
care, "cat" results arrive first, then "ca" results overwrite them, and the list shows the
wrong suggestions. Here, every query change runs the cleanup of the previous effect, which
**aborts** the older request. An aborted `fetch` rejects with `AbortError`, which we ignore, so
stale results can never be written. This is the "latest request wins" rule. (If your fetcher
can't be aborted, keep a request counter and ignore responses whose id isn't the latest.)
:::

### The component: ARIA combobox

The WAI-ARIA Authoring Practices "combobox with listbox popup" pattern:

```tsx
// Autocomplete.tsx
import { useId, useState, type KeyboardEvent } from 'react';
import { useAutocomplete } from './useAutocomplete';

type Suggestion = { id: string; label: string };

export function Autocomplete<T extends Suggestion>({
  label, fetchSuggestions, onSelect,
}: {
  label: string;
  fetchSuggestions: (q: string, s: AbortSignal) => Promise<T[]>;
  onSelect: (item: T) => void;
}) {
  const id = useId();
  const listId = `${id}-list`;
  const { query, setQuery, results, status } = useAutocomplete(fetchSuggestions);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  const choose = (item: T) => {
    setQuery(item.label);
    setOpen(false);
    setActive(-1);
    onSelect(item);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((i) => (results.length ? (i + 1) % results.length : -1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (results.length ? (i - 1 + results.length) % results.length : -1));
    } else if (e.key === 'Enter' && open && active >= 0) {
      e.preventDefault();
      choose(results[active]);
    } else if (e.key === 'Escape') {
      setOpen(false);
      setActive(-1);
    }
  };

  const showList = open && query.trim().length >= 2;

  return (
    <div className="autocomplete">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showList}
        aria-controls={listId}
        aria-activedescendant={active >= 0 ? `${id}-opt-${active}` : undefined}
        value={query}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); setActive(-1); }}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
        autoComplete="off"
      />
      <ul id={listId} role="listbox" aria-label={label} hidden={!showList}>
        {results.map((item, i) => (
          <li
            key={item.id}
            id={`${id}-opt-${i}`}
            role="option"
            aria-selected={i === active}
            onMouseDown={(e) => e.preventDefault()}   // keep focus in the input
            onClick={() => choose(item)}
          >
            <Highlight text={item.label} query={query} />
          </li>
        ))}
        {status === 'success' && results.length === 0 && (
          <li role="option" aria-disabled="true" aria-selected={false}>No results</li>
        )}
      </ul>
      <div aria-live="polite" className="visually-hidden">
        {status === 'loading' ? 'Loading suggestions' : ''}
        {status === 'success' && showList ? `${results.length} suggestions` : ''}
        {status === 'error' ? 'Suggestions failed to load' : ''}
      </div>
    </div>
  );
}

function Highlight({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  const i = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  );
}
```

Key accessibility details:

- Focus **stays in the input**. `aria-activedescendant` tells screen readers which option is
  highlighted without moving focus, so the user can keep typing.
- `onMouseDown` + `preventDefault` stops the input from blurring before the click registers.
- The live region announces counts and loading so screen-reader users know something happened.
- Highlighting uses JSX, not `innerHTML`, so a suggestion containing `<script>` is harmless.

### Optimizations and edge cases

- **Debounce vs throttle**: debounce (wait for a pause) suits search; throttle (at most once per
  N ms) suits live previews while typing quickly. 200–300 ms is a good debounce default.
- **Cache**: in-memory LRU with TTL, plus HTTP `Cache-Control` so the browser/CDN caches popular
  prefixes. Optionally **prefix filtering**: if results for "harr" are complete (fewer than the
  limit), filter them locally for "harry" instead of asking the server.
- **Request cancellation** with `AbortController` (shown above).
- **Prefetch on focus**: fetch popular or recent searches when the input gets focus, so the
  dropdown is useful before typing.
- **Server side**: minimum characters, a `limit`, and rate limiting.
- **Long lists**: cap at 10; if you must show hundreds, virtualize the listbox.
- **Mobile**: large touch targets (24×24 px minimum, 44×44 recommended), `inputMode="search"`,
  `enterKeyHint="search"`, and keep the dropdown above the virtual keyboard.
- **i18n**: case-folding and accent-insensitive matching (`localeCompare` with sensitivity
  `base`, or `normalize('NFD')`), RTL-friendly styles with logical properties.
- **Edge cases**: whitespace-only queries, paste of a long string, query changes while a
  suggestion is highlighted, offline (show cached or a friendly message), the selected value
  no longer existing.

:::tip Reach for TanStack Query when the app already uses it
`useQuery({ queryKey: ['suggest', debouncedQuery], queryFn: ({ signal }) => fetcher(q, signal),
enabled: q.length >= 2, staleTime: 60_000, placeholderData: keepPreviousData })` gives caching,
cancellation via `signal`, deduplication and retry for free. Use `useDeferredValue` or a small
`useDebouncedValue` hook to debounce the key.
:::

## Design B: News Feed with Infinite Scroll

:::eli10 An endless scroll of comics
A newspaper comic strip that never ends: as you reach the bottom of the page, the next page is
quietly glued on. You only keep a few pages on the desk at a time (the rest go in a drawer), so
the desk never gets too heavy. If a friend sends a new comic, a little flag says "New comics
above!" instead of shoving your page around while you read.
:::

### Requirements

**Functional**

- Show a feed of posts (author, text, images, like/comment counts, timestamp).
- Load more posts automatically when the user nears the bottom.
- Like a post (instant feedback), open comments, share.
- Show "New posts" when newer posts exist, without jumping the scroll.

**Non-functional**

- Fast first load (good LCP), smooth scrolling (no jank, good INP) on mid-range phones.
- Memory stays bounded after scrolling through hundreds of posts.
- Restore scroll position when returning from a post detail page.
- Accessible: keyboard navigation through posts, screen reader support.
- Feed is personalized and behind login (no SEO need for the feed itself).

### Architecture

```mermaid
flowchart TD
  APP["App shell, SSR"] --> FEED["FeedPage"]
  FEED --> NEW["NewPostsBanner"]
  FEED --> LIST["VirtualFeedList"]
  LIST --> POST["PostCard"]
  POST --> MEDIA["PostMedia: lazy images"]
  POST --> ACT["PostActions: like, comment, share"]
  LIST --> SENT["Load-more sentinel"]
  FEED --> Q["Feed query: infinite, cursor based"]
  Q --> CACHE["Normalized cache: posts, users"]
  CACHE --> API["Feed API"]
```

- **Rendering**: server-render the app shell and the first page of posts (fast LCP), hydrate,
  then fetch further pages on the client. With the Next.js App Router, a Server Component can
  fetch page 1 and pass it as initial data to a Client Component that owns infinite loading.
- **Data layer**: an infinite query (TanStack Query `useInfiniteQuery`, or RTK Query infinite
  queries in RTK 2.6+) keyed by `['feed']`.

### Data model

```ts
type User = { id: string; name: string; avatarUrl: string };

type Post = {
  id: string;
  authorId: string;             // reference, not an embedded copy
  createdAt: string;            // ISO 8601, UTC
  text: string;
  media: { url: string; width: number; height: number; alt: string }[];
  likeCount: number;
  likedByMe: boolean;
  commentCount: number;
};

type FeedPage = {
  posts: Post[];
  users: Record<string, User>;  // users referenced by these posts
  nextCursor: string | null;    // null = end of feed
  prevCursor: string | null;    // lets dropped pages be refetched when scrolling back
};
```

:::concept Why normalize?
The same author appears in many posts. If you embed a full user object in each post, updating
the author's avatar means finding and updating every copy. Normalizing (posts reference
`authorId`; users stored once by id) gives a single source of truth, smaller payloads and
cheaper updates. Redux Toolkit's `createEntityAdapter` (React Redux volume) and GraphQL
clients like Apollo and Relay do this for you.
:::

### Interface

```text
GET /api/feed?cursor=eyJpZCI6InA5OSJ9&limit=20

200 OK
{
  "posts": [
    { "id": "p100", "authorId": "u7", "createdAt": "2026-12-18T09:15:00Z", ... }
  ],
  "users": { "u7": { "id": "u7", "name": "Mia", "avatarUrl": "..." } },
  "nextCursor": "eyJpZCI6InA4MCJ9",
  "prevCursor": "eyJpZCI6InAxMDEifQ"
}

POST /api/posts/p100/like        → 200 { "likeCount": 43, "likedByMe": true }
DELETE /api/posts/p100/like      → 200 { "likeCount": 42, "likedByMe": false }
GET /api/feed/new-count?since=p120 → 200 { "count": 3 }
```

**Cursor vs offset pagination**

| Approach | How                            | Problem / strength                                      |
|----------|--------------------------------|---------------------------------------------------------|
| Offset   | `?page=3&limit=20`             | New posts at the top shift everything: duplicates/skips |
| Cursor   | `?cursor=<opaque>&limit=20`    | Stable while the feed changes; can't jump to page N     |

Feeds change constantly, so **cursor** pagination is the right choice. The cursor is opaque
to the client (often an encoded id + timestamp).

### Infinite loading with TanStack Query v5

```tsx
// useFeed.ts
import { useInfiniteQuery } from '@tanstack/react-query';

async function fetchFeed(cursor: string | null, signal: AbortSignal): Promise<FeedPage> {
  const url = new URL('/api/feed', location.origin);
  url.searchParams.set('limit', '20');
  if (cursor) url.searchParams.set('cursor', cursor);
  const res = await fetch(url, { signal, credentials: 'include' });
  if (!res.ok) throw new Error(`Feed failed: ${res.status}`);
  return res.json();
}

export function useFeed(initialPage?: FeedPage) {
  return useInfiniteQuery({
    queryKey: ['feed'],
    queryFn: ({ pageParam, signal }) => fetchFeed(pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,     // null/undefined = no more pages
    getPreviousPageParam: (first) => first.prevCursor, // required when using maxPages
    initialData: initialPage
      ? { pages: [initialPage], pageParams: [null] }
      : undefined,
    staleTime: 30_000,
    maxPages: 10,     // v5: keep at most 10 pages in memory
  });
}
```

```tsx
// useInView.ts — trigger loading before the user hits the bottom
import { useEffect, useRef } from 'react';

export function useOnVisible(onVisible: () => void, rootMargin = '800px') {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) onVisible(); },
      { rootMargin },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [onVisible, rootMargin]);
  return ref;
}
```

```tsx
// Feed.tsx
import { useCallback } from 'react';

export function Feed({ initialPage }: { initialPage?: FeedPage }) {
  const { data, fetchNextPage, hasNextPage, isFetchingNextPage, status, error, refetch } =
    useFeed(initialPage);

  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  const sentinelRef = useOnVisible(loadMore);

  if (status === 'pending') return <FeedSkeleton count={3} />;
  if (status === 'error') return <FeedError error={error} onRetry={() => refetch()} />;

  const posts = data.pages.flatMap((p) => p.posts);
  const users = Object.assign({}, ...data.pages.map((p) => p.users));

  return (
    <section aria-label="News feed">
      <div role="feed" aria-busy={isFetchingNextPage}>
        {posts.map((post, i) => (
          <PostCard
            key={post.id}
            post={post}
            author={users[post.authorId]}
            posInSet={i + 1}
            setSize={hasNextPage ? -1 : posts.length}
          />
        ))}
      </div>
      <div ref={sentinelRef} aria-hidden="true" />
      {isFetchingNextPage && <FeedSkeleton count={1} />}
      {!hasNextPage && <p className="feed-end">You're all caught up</p>}
    </section>
  );
}
```

`PostCard` renders an `<article>` with `aria-posinset`, `aria-setsize` and an
`aria-labelledby` pointing at the author name. The WAI-ARIA **feed** pattern uses `aria-setsize="-1"` when the total is
unknown, and `aria-busy` while loading, so screen readers handle the growing list.

### Optimistic likes

```ts
import { useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query';

export function useToggleLike() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, like }: { id: string; like: boolean }) =>
      fetch(`/api/posts/${id}/like`, { method: like ? 'POST' : 'DELETE' })
        .then((r) => { if (!r.ok) throw new Error('like failed'); return r.json(); }),
    onMutate: async ({ id, like }) => {
      await qc.cancelQueries({ queryKey: ['feed'] });
      const previous = qc.getQueryData<InfiniteData<FeedPage>>(['feed']);
      qc.setQueryData<InfiniteData<FeedPage>>(['feed'], (old) => old && {
        ...old,
        pages: old.pages.map((page) => ({
          ...page,
          posts: page.posts.map((p) => p.id !== id ? p : {
            ...p, likedByMe: like, likeCount: p.likeCount + (like ? 1 : -1),
          }),
        })),
      });
      return { previous };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) qc.setQueryData(['feed'], ctx.previous);   // roll back
    },
  });
}
```

(React 19's `useOptimistic` works too for a single component; the cache approach keeps every
view of the post consistent.)

### Optimizations and edge cases

- **Virtualization**: after hundreds of posts the DOM gets heavy. Use a virtualizer that
  handles **dynamic heights** (TanStack Virtual with `measureElement`, react-virtuoso). Give
  images fixed aspect ratios from `width`/`height` so heights are known before load (also
  prevents CLS). Combine with `maxPages` to bound memory.
- **Images**: responsive `srcset`, modern formats (AVIF/WebP), `loading="lazy"` for all but the
  first visible image, `fetchpriority="high"` for the LCP image (chapter 12).
- **New posts**: poll `new-count` every 60 s while the tab is visible (or receive a push via
  SSE/WebSocket). Show a banner; on click, refetch the first page and scroll to top. Never
  insert posts above the user's reading position automatically.
- **Scroll restoration**: keep the query cache alive when navigating to a post (it survives in
  TanStack Query) and store the scroll offset (or the virtualizer's offset) in
  `sessionStorage` or history state; restore after the list renders.
- **Prefetch** the next page earlier on fast connections (larger `rootMargin`), later on slow
  ones; prefetch post detail on hover/touchstart.
- **Errors**: a failed next page shows an inline "Retry" at the bottom, not a full-page error.
- **Accessibility**: infinite scroll traps keyboard users above the footer. Offer a
  "Load more" button as an alternative, keep the footer reachable, support Page Down / `j`/`k`
  to move between posts (with visible focus), and don't auto-play media.
- **Security**: post text is user content; render as text, linkify with an allow-listed URL
  parser, sanitize any rich text (chapter 13).
- **Observability**: track scroll depth, time to first post, failed page loads, and INP on the
  like button.

:::warning Duplicates across pages
Even with cursors, a post can appear in two pages (ranking changes between requests). De-duplicate
by id when flattening: `Array.from(new Map(posts.map((p) => [p.id, p])).values())`, or the
React `key` warning will tell you the hard way.
:::

## Practice

:::question Q1. What does each letter in RADIO stand for, and where should most of the time go?
**Answer:** Requirements, Architecture (high-level design), Data model, Interface (API and
component contracts), Optimizations (and deep dives). Requirements must come first, but most
time should go to Optimizations, where you discuss performance, accessibility, network
behaviour, edge cases and trade-offs specific to the product.
:::

:::question Q2. In the autocomplete, why do we abort the previous request instead of just debouncing?
**Answer:** Debouncing reduces how many requests start, but requests can still overlap: the
user pauses, a request starts, then they type again and another starts. Responses can arrive
out of order, so an older, slower response could overwrite newer results. Aborting the previous
request in the effect cleanup guarantees only the latest query's response is applied, and it
saves bandwidth and server work.
:::

:::question Q3. Why does the autocomplete keep focus in the input and use `aria-activedescendant` instead of focusing each option?
**Answer:** The user needs to keep typing while browsing suggestions. Moving DOM focus to an
option would take the caret out of the input. `aria-activedescendant` on the focused input
points at the highlighted option's id, so assistive technology announces it as if it were
focused, while keyboard input continues to go to the text field. This is the WAI-ARIA combobox
pattern.
:::

:::question Q4. Why is cursor pagination better than offset pagination for a news feed?
**Answer:** A feed changes while you read it. With offsets, if 3 new posts are added at the
top, page 2 (`offset=20`) now starts 3 posts earlier, so the user sees duplicates; deletions
cause skipped posts. A cursor points at a specific position ("after post p80"), so the next
page is stable regardless of insertions above. The trade-off: no jumping to an arbitrary page.
:::

:::question Q5. What does this print, and what bug does it show?
```js
let shown = '';
const delays = { c: 300, ca: 200, cat: 50 };
for (const q of ['c', 'ca', 'cat']) {
  setTimeout(() => { shown = q; console.log('showing', q); }, delays[q]);
}
```
**Answer:**
```text
showing cat
showing ca
showing c
```
The final state is `c` even though the user typed `cat`. Responses arriving out of order
overwrite newer results. Fix: cancel previous requests (AbortController), or ignore responses
whose query no longer matches the latest.
:::

:::question Q6. How do you keep memory bounded in a feed that can scroll forever?
**Answer:** Virtualize the list so only visible posts (plus a buffer) are in the DOM, and
limit how many pages are kept in the data cache (TanStack Query v5 `maxPages`, dropping pages
far above; they refetch if the user scrolls back). Use fixed aspect-ratio image containers and
lazy images so offscreen media doesn't load. Release object URLs and observers on unmount.
:::

:::question Q7. Name four accessibility concerns specific to infinite scroll and a fix for each.
**Answer:** (1) Footer unreachable: offer a "Load more" button or put footer links elsewhere.
(2) Screen readers don't know the list grew: use `role="feed"`, `aria-busy` while loading,
`aria-setsize="-1"` and `aria-posinset`. (3) Keyboard users can't jump between posts: make
each `article` focusable and support keys to move between them. (4) Focus lost when new
content loads or the list re-renders under virtualization: keep stable keys and preserve focus
on the active post.
:::

:::exercise Write a `useDebouncedValue` hook and use it with TanStack Query
Create `useDebouncedValue(value, delay)` and use it to build a search box that queries
`/api/suggest?q=` only after a 250 ms pause, cancels stale requests, and keeps showing old
results while new ones load.

**Solution**

```tsx
import { useEffect, useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';

export function useDebouncedValue<T>(value: T, delay = 250): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}

export function SearchBox() {
  const [text, setText] = useState('');
  const q = useDebouncedValue(text.trim(), 250);

  const { data = [], isFetching, isError } = useQuery({
    queryKey: ['suggest', q],
    queryFn: async ({ signal }) => {
      const res = await fetch(`/api/suggest?q=${encodeURIComponent(q)}`, { signal });
      if (!res.ok) throw new Error(String(res.status));
      return (await res.json()).results as { id: string; label: string }[];
    },
    enabled: q.length >= 2,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });

  return (
    <div>
      <label htmlFor="s">Search</label>
      <input id="s" value={text} onChange={(e) => setText(e.target.value)} />
      {isFetching && <span aria-live="polite">Loading…</span>}
      {isError && <p role="alert">Could not load suggestions</p>}
      <ul>{data.map((r) => <li key={r.id}>{r.label}</li>)}</ul>
    </div>
  );
}
```

Why it works: the query key only changes after the pause, so requests start at most once per
pause. TanStack Query passes an `AbortSignal`; because we hand it to `fetch`, a request whose
result is no longer needed (the key changed or the component unmounted, and no other component
is watching that query) is aborted. `keepPreviousData` keeps the old list visible to avoid flicker, and
results are cached per query for 60 seconds.
:::

:::exercise Normalize a feed page
Write `mergePages(pages)` that takes an array of `FeedPage` objects and returns
`{ ids: string[]; posts: Record<string, Post>; users: Record<string, User> }` with duplicates
removed and order preserved (first occurrence wins).

**Solution**

```ts
type Normalized = {
  ids: string[];
  posts: Record<string, Post>;
  users: Record<string, User>;
};

export function mergePages(pages: FeedPage[]): Normalized {
  const ids: string[] = [];
  const posts: Record<string, Post> = {};
  const users: Record<string, User> = {};
  for (const page of pages) {
    Object.assign(users, page.users);           // later pages may refresh user data
    for (const post of page.posts) {
      if (posts[post.id]) continue;             // duplicate across pages: skip
      posts[post.id] = post;
      ids.push(post.id);
    }
  }
  return { ids, posts, users };
}

// Example
const p = (id: string) => ({ id }) as Post;
const out = mergePages([
  { posts: [p('a'), p('b')], users: {}, nextCursor: 'x', prevCursor: null },
  { posts: [p('b'), p('c')], users: {}, nextCursor: null, prevCursor: 'x' },
]);
console.log(out.ids); // → ['a', 'b', 'c']
```

Why it works: an `ids` array keeps display order while the `posts` record gives O(1) lookup and
de-duplication. Components can render from `ids` and select each post by id, so updating one
post (a like) only re-renders that card when combined with memoized `PostCard`s.
:::

:::exercise Build a keyboard-navigable suggestion list reducer
Write a pure reducer for the autocomplete's highlight state handling `ARROW_DOWN`, `ARROW_UP`,
`RESULTS` (new results arrive) and `CLOSE`, wrapping around at the ends. Then show it with a
few dispatches.

**Solution**

```ts
type State = { open: boolean; active: number; count: number };
type Action =
  | { type: 'ARROW_DOWN' }
  | { type: 'ARROW_UP' }
  | { type: 'RESULTS'; count: number }
  | { type: 'CLOSE' };

export function highlightReducer(s: State, a: Action): State {
  switch (a.type) {
    case 'RESULTS':
      return { open: a.count > 0, active: -1, count: a.count };
    case 'ARROW_DOWN':
      if (s.count === 0) return s;
      return { ...s, open: true, active: (s.active + 1) % s.count };
    case 'ARROW_UP':
      if (s.count === 0) return s;
      return { ...s, open: true, active: s.active <= 0 ? s.count - 1 : s.active - 1 };
    case 'CLOSE':
      return { ...s, open: false, active: -1 };
  }
}

let s: State = { open: false, active: -1, count: 0 };
s = highlightReducer(s, { type: 'RESULTS', count: 3 });
s = highlightReducer(s, { type: 'ARROW_UP' });
console.log(s.active); // → 2 (wrapped to the last item)
s = highlightReducer(s, { type: 'ARROW_DOWN' });
console.log(s.active); // → 0 (wrapped to the first item)
```

Why it works: highlight logic is pure and testable without the DOM; the component calls
`useReducer(highlightReducer, ...)` and maps keys to actions. New results always reset the
highlight, so Enter can never select an option from an old list.
:::

:::remember
- Frontend system design covers components, state ownership, data flow, API contracts, rendering and quality attributes.
- RADIO: Requirements, Architecture, Data model, Interface, Optimizations — in that order.
- Agree on functional and non-functional requirements (and out of scope) before drawing anything.
- Spend the most time on optimizations and trade-offs specific to the product.
- Autocomplete: debounce, abort stale requests, cache with TTL/LRU, ARIA combobox with `aria-activedescendant`.
- Never render suggestions or user content as raw HTML; highlight with JSX.
- Feeds use cursor pagination, normalized entities, infinite queries, and IntersectionObserver sentinels.
- Bound memory with virtualization and `maxPages`; reserve image space to avoid layout shift.
- Optimistic updates need a rollback path; new content should never jump the user's scroll position.
:::
