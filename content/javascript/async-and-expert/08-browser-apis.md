# Browser APIs Every Frontend Engineer Uses

:::goals
- Choose the right storage: `localStorage`, `sessionStorage`, cookies or IndexedDB
- Understand cookie security attributes: `HttpOnly`, `Secure`, `SameSite`
- Use the observers: `IntersectionObserver`, `ResizeObserver`, `MutationObserver`
- Move heavy work off the main thread with Web Workers and transferables
- Know what Service Workers do and how they cache
- Use `BroadcastChannel`, the History API, `URL` / `URLSearchParams`
- Use `requestIdleCallback`, Clipboard, Page Visibility and the Performance API
:::

## Storage: Where to Keep Data in the Browser

:::eli10 Four kinds of pockets
- **localStorage** is a drawer in your desk: small, stays there until you clean it.
- **sessionStorage** is your trouser pocket: emptied when you close that tab.
- **Cookies** are a name tag you wear: small, and the **server sees it** every time you visit.
- **IndexedDB** is a filing cabinet in the basement: big, organised, a bit more work to open.
:::

| Feature            | localStorage      | sessionStorage   | Cookies                 | IndexedDB            |
|--------------------|-------------------|------------------|-------------------------|----------------------|
| Size (approx.)     | ~5 MB per origin  | ~5 MB per origin | ~4 KB per cookie        | Large (% of disk)    |
| Lifetime           | Until cleared     | Until tab closes | Expiry / session        | Until cleared        |
| Sent to server     | No                | No               | **Yes, every request**  | No                   |
| API                | Sync, strings     | Sync, strings    | String / headers        | Async, structured    |
| In Web Workers     | No                | No               | No                      | Yes                  |

### `localStorage` and `sessionStorage`

```js
localStorage.setItem('theme', 'dark');
localStorage.getItem('theme');          // → "dark"
localStorage.getItem('missing');        // → null
localStorage.removeItem('theme');
localStorage.clear();

// Only strings! Serialise objects yourself
const prefs = { fontSize: 16, compact: true };
localStorage.setItem('prefs', JSON.stringify(prefs));
const saved = JSON.parse(localStorage.getItem('prefs') ?? '{}');
```

```js
// A safe helper: storage can throw (quota full, disabled, private mode quirks)
function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}
```

Other tabs of the same origin are told about changes:

```js
window.addEventListener('storage', (event) => {
  // fires in OTHER tabs, not the one that made the change
  console.log(event.key, event.oldValue, '→', event.newValue);
});
```

:::warning Web Storage pitfalls
- It's **synchronous** and blocks the main thread — don't store megabytes.
- It's readable by **any script** on the page, so an XSS bug can steal everything. Never store
  auth tokens there if you can use an `HttpOnly` cookie instead.
- `sessionStorage` is per **tab**: opening a link in a new tab copies it once, then they diverge.
:::

### Cookies

```js
// Reading/writing from JS (only for non-HttpOnly cookies)
document.cookie = 'lang=en; Max-Age=31536000; Path=/; SameSite=Lax; Secure';
document.cookie; // → "lang=en; other=value"  (one string, you must parse it)
```

Servers usually set cookies with a response header:

```text
Set-Cookie: session=abc123; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=86400
```

| Attribute         | Meaning                                                              |
|-------------------|----------------------------------------------------------------------|
| `HttpOnly`        | JavaScript **cannot read** it — protects session tokens from XSS     |
| `Secure`          | Sent only over HTTPS                                                 |
| `SameSite=Strict` | Never sent on cross-site requests (even clicking a link to your site)|
| `SameSite=Lax`    | Cross-site: sent only on top-level link navigations                  |
| `SameSite=None`   | Sent on all cross-site requests; **requires `Secure`**              |
| `Domain` / `Path` | Which hosts/paths receive it                                         |
| `Max-Age` / `Expires` | Lifetime; without them it's a session cookie                    |
| `Partitioned`     | CHIPS: third-party cookie stored per top-level site                  |

:::concept Why `SameSite` matters: CSRF
Cross-Site Request Forgery: a malicious page makes your browser send a request to
`bank.com/transfer` — and the browser would attach your bank cookies automatically.
`SameSite=Lax` (Chromium's default when the attribute is missing) stops cookies on
cross-site `POST`s and background requests, which blocks most CSRF. For sensitive actions still use CSRF tokens or
check the `Origin` header.
:::

:::tip Token storage rule of thumb
Session or refresh tokens → `HttpOnly; Secure; SameSite` cookie set by the server. Short-lived
access tokens → memory (a JS variable), not `localStorage`. UI preferences → `localStorage`.
:::

### IndexedDB

IndexedDB is a real database in the browser: object stores, indexes, transactions, and it
stores structured data (objects, `Blob`s, `File`s, typed arrays) — not just strings. Its
original API is event-based and verbose, so we wrap it in promises:

```js
function openDb(name = 'app', version = 1) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, version);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('notes')) {
        const store = db.createObjectStore('notes', { keyPath: 'id' });
        store.createIndex('byUpdated', 'updatedAt');
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function tx(db, storeName, mode, work) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, mode);
    const result = work(transaction.objectStore(storeName));
    transaction.oncomplete = () => resolve(result?.result);
    transaction.onerror = () => reject(transaction.error);
  });
}

const db = await openDb();
await tx(db, 'notes', 'readwrite', (store) =>
  store.put({ id: 1, text: 'Hello', updatedAt: Date.now() }));
const note = await tx(db, 'notes', 'readonly', (store) => store.get(1));
```

:::tip Use a tiny wrapper library
In real apps use `idb` (Jake Archibald's promise wrapper) or `idb-keyval` for simple key-value
use. IndexedDB is ideal for offline data, drafts, caches of API responses and large files.
:::

## IntersectionObserver

:::eli10 A lifeguard watching the pool edge
Instead of you checking every second "is the swimmer at the edge yet?", a lifeguard watches and
shouts when the swimmer **enters** or **leaves** the area. IntersectionObserver tells you when
an element enters or leaves the visible screen.
:::

The old way — reading `getBoundingClientRect()` in a scroll handler — runs constantly and
forces layout. `IntersectionObserver` is computed by the browser off your critical path and
calls you only on changes.

### Lazy-loading images

```js
const observer = new IntersectionObserver(
  (entries, obs) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const img = entry.target;
      img.src = img.dataset.src;   // start the download
      obs.unobserve(img);          // done with this one
    }
  },
  { rootMargin: '200px 0px' }      // start 200px before it scrolls into view
);

document.querySelectorAll('img[data-src]').forEach((img) => observer.observe(img));
```

:::note Native lazy loading
For plain images, `<img loading="lazy">` does this for you. Use IntersectionObserver for custom
behaviour: animations on enter, analytics "impressions", or infinite scroll.
:::

### Infinite scroll with a sentinel

```js
// an empty div placed after the list
const sentinel = document.querySelector('#load-more-sentinel');
let loading = false;
let cursor = null;

const io = new IntersectionObserver(async ([entry]) => {
  if (!entry.isIntersecting || loading) return;
  loading = true;
  const page = await fetchJson(`/api/feed?cursor=${cursor ?? ''}`);
  appendItems(page.items);
  cursor = page.nextCursor;
  loading = false;
  if (!cursor) io.disconnect();          // no more pages
}, { rootMargin: '400px' });

io.observe(sentinel);
```

Options: `root` (scroll container, default viewport), `rootMargin` (grow/shrink the root box),
`threshold` (e.g. `[0, 0.5, 1]` to be called at 0%, 50%, 100% visible). Entries include
`intersectionRatio`, `boundingClientRect` and `time`.

## ResizeObserver

Tells you when an **element's** size changes — not just the window. Essential for components
that adapt to their container (charts, virtualised lists, text truncation).

```js
const ro = new ResizeObserver((entries) => {
  for (const entry of entries) {
    const { inlineSize: width } = entry.contentBoxSize[0];
    entry.target.classList.toggle('compact', width < 400);
    chart.resize(width);
  }
});
ro.observe(document.querySelector('.chart-card'));
// later: ro.unobserve(el) or ro.disconnect()
```

:::warning "ResizeObserver loop completed with undelivered notifications"
If your callback changes the size of observed elements, the browser may need another round in
the same frame. It limits this and reports the error above. Avoid resizing the observed
element itself, or defer the change with `requestAnimationFrame`. For pure CSS needs, prefer
**container queries** (`@container`) — no JavaScript at all.
:::

## MutationObserver

Watches the DOM for changes: children added/removed, attributes changed, text changed. The
callback runs as a **microtask** with a batch of records (see the event loop chapter).

```js
const mo = new MutationObserver((records) => {
  for (const r of records) {
    if (r.type === 'childList') {
      r.addedNodes.forEach((node) => {
        if (node.nodeType === 1 && node.matches('[data-tooltip]')) initTooltip(node);
      });
    }
    if (r.type === 'attributes') {
      console.log(r.attributeName, 'changed from', r.oldValue);
    }
  }
});

mo.observe(document.body, {
  childList: true,      // direct children added/removed
  subtree: true,        // ...anywhere below
  attributes: true,
  attributeFilter: ['class', 'data-state'],
  attributeOldValue: true,
});
// later: mo.disconnect();  mo.takeRecords() returns pending records synchronously
```

Use cases: third-party widgets that inject DOM, auto-initialising components, testing helpers
(`waitFor` in Testing Library uses it), browser extensions.

## Web Workers

:::eli10 Hiring a helper
The main thread is the one cook who also has to greet customers (handle clicks). If the cook
spends 3 seconds kneading dough, customers wait at the door. A **Web Worker** is a second cook
in a separate kitchen. You pass a note with the ingredients; they pass back a note with the
result. They can't touch the dining room (the DOM).
:::

```js
// main.js
const worker = new Worker(new URL('./primes.worker.js', import.meta.url), {
  type: 'module',
});

worker.postMessage({ limit: 5_000_000 });
worker.onmessage = (event) => {
  console.log('primes found:', event.data.count);
};
worker.onerror = (e) => console.error('worker failed', e.message);
```

```js
// primes.worker.js
self.onmessage = (event) => {
  const { limit } = event.data;
  const sieve = new Uint8Array(limit + 1);
  let count = 0;
  for (let i = 2; i <= limit; i++) {
    if (sieve[i]) continue;
    count++;
    for (let j = i * i; j <= limit; j += i) sieve[j] = 1;
  }
  self.postMessage({ count });
};
```

The page stays fully responsive while the worker crunches numbers.

Workers **can** use: `fetch`, timers, IndexedDB, `WebSocket`, `crypto`, `OffscreenCanvas`.
Workers **cannot** use: the DOM, `window`, `document`, `localStorage`.

### Structured clone and transferables

`postMessage` **copies** data using the *structured clone algorithm* (supports objects, arrays,
`Map`, `Set`, `Date`, `RegExp`, `Blob`, typed arrays, cyclic references — but **not** functions,
DOM nodes or class prototypes). Copying a 200 MB buffer is slow, so you can **transfer**
ownership instead:

```js
const buffer = new ArrayBuffer(200 * 1024 * 1024);
worker.postMessage({ buffer }, [buffer]);   // second arg: list of transferables
console.log(buffer.byteLength);             // → 0  (moved, not copied: "detached")
```

Transfer is near-instant: memory moves to the worker. Transferable types include `ArrayBuffer`,
`MessagePort`, `ImageBitmap`, `OffscreenCanvas` and streams.

:::tip Make workers feel like functions
Wrap the message protocol in promises (add an `id` to each request and resolve the matching
promise on reply), or use the `comlink` library which does exactly that. `structuredClone(obj)`
is also available on the main thread for deep copies.
:::

:::concept Other worker types
- **SharedWorker**: one worker shared by all tabs of an origin.
- **Service Worker**: a network proxy (next section).
- **Worklets** (Audio, Paint): tiny specialised workers on rendering/audio threads.
- `SharedArrayBuffer` + `Atomics` allow true shared memory, but require cross-origin isolation
  headers (`COOP`/`COEP`).
:::

## Service Workers & Caching (Intro)

:::eli10 A doorman with a pantry
A Service Worker is a doorman standing between your page and the internet. Every request passes
through him. He can fetch from the internet, or hand you something from his pantry (the cache)
— even when the internet is down.
:::

A Service Worker is a special worker that:

- sits **between your pages and the network**, intercepting `fetch` requests for its scope;
- lives **independently** of tabs (the browser starts and stops it as needed);
- enables **offline** apps, caching strategies, push notifications and background sync;
- requires **HTTPS** (localhost is allowed).

```js
// main.js
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js');
}
```

```js
// sw.js
const CACHE = 'static-v2';
const ASSETS = ['/', '/app.css', '/app.js', '/offline.html'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)));
});

self.addEventListener('activate', (event) => {
  // delete old caches
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  // cache-first for static assets, falling back to network
  event.respondWith(
    caches.match(event.request).then((hit) => hit ?? fetch(event.request))
  );
});
```

| Strategy               | Behaviour                                   | Good for              |
|------------------------|---------------------------------------------|-----------------------|
| Cache first            | Cache, else network                         | Versioned static files|
| Network first          | Network, else cache                         | HTML, fresh data      |
| Stale-while-revalidate | Serve cache now, update cache in background | Avatars, feeds        |
| Network only           | Never cache                                 | Payments, auth        |

:::warning Service worker lifecycle traps
A new service worker **waits** until all tabs using the old one close, unless you call
`self.skipWaiting()` + `clients.claim()`. Caching `index.html` cache-first can trap users on an
old version forever. Most teams use **Workbox** to generate correct service workers.
:::

## BroadcastChannel

Message every tab, window, iframe and worker of the same origin:

```js
const channel = new BroadcastChannel('auth');

// tab A: user logs out
channel.postMessage({ type: 'logout' });

// all other tabs
channel.onmessage = (event) => {
  if (event.data.type === 'logout') window.location.assign('/login');
};
// channel.close() when done
```

Simpler than the `storage`-event trick, and it carries structured data.

## History API, `URL` and `URLSearchParams`

### The History API (how client-side routers work)

```js
history.pushState({ page: 2 }, '', '/products?page=2');   // new entry, no reload
history.replaceState({ page: 3 }, '', '/products?page=3'); // replace current entry
history.back();  history.forward();  history.go(-2);

window.addEventListener('popstate', (event) => {
  // Back/forward pressed: render the page for location.pathname
  console.log('state', event.state, 'url', location.pathname + location.search);
});
```

:::concept How a router works
React Router and Next.js intercept link clicks (`preventDefault`), call `pushState` to change
the URL without reloading, render the matching component, and listen to `popstate` for the back
button. `pushState` itself does **not** fire `popstate`. The newer **Navigation API**
(`navigation.navigate`, `navigate` event) makes this simpler and more robust; it shipped in
Chromium first, so feature-detect `window.navigation` before relying on it.
:::

### `URL` and `URLSearchParams`

Never build or parse URLs with string concatenation and regexes:

```js
const url = new URL('https://shop.com/search?q=red+shoes&page=2#reviews');
url.hostname;                       // → "shop.com"
url.pathname;                       // → "/search"
url.hash;                           // → "#reviews"
url.searchParams.get('q');          // → "red shoes"
url.searchParams.set('page', '3');
url.searchParams.append('size', '42');
url.searchParams.delete('q');
url.toString();                     // → "https://shop.com/search?page=3&size=42#reviews"

// Relative URLs need a base
new URL('../img/a.png', 'https://site.com/blog/post/');
// → https://site.com/blog/img/a.png

// Build query strings safely (encoding handled)
const params = new URLSearchParams({ q: 'tom & jerry', sort: 'new' });
fetch(`/api/search?${params}`);     // → q=tom+%26+jerry&sort=new

URL.canParse('not a url');          // → false  (available since 2023)
```

## `requestIdleCallback`

Run low-priority work when the browser has spare time in a frame:

```js
function sendAnalyticsWhenIdle(queue) {
  requestIdleCallback((deadline) => {
    while (deadline.timeRemaining() > 1 && queue.length) {
      send(queue.shift());
    }
    if (queue.length) sendAnalyticsWhenIdle(queue);   // continue next idle period
  }, { timeout: 2000 });                              // run by 2 s even if never idle
}
```

:::note Support
`requestIdleCallback` is in Chromium and Firefox; Safari kept it behind a flag for years.
Feature-detect and fall back to `setTimeout(fn, 1)`. Don't touch the DOM in
idle callbacks — schedule a rAF for visual changes.
:::

## Clipboard API

```js
// Write (requires a user gesture in most browsers, and a secure context)
await navigator.clipboard.writeText('Copied!');

// Read (asks for permission)
const text = await navigator.clipboard.readText();

// Rich content
await navigator.clipboard.write([
  new ClipboardItem({ 'image/png': pngBlob }),
]);

copyButton.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(codeBlock.textContent);
    copyButton.textContent = 'Copied';
  } catch {
    copyButton.textContent = 'Copy failed';
  }
});
```

## Page Visibility

Pause expensive work when the user can't see the page:

```js
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    stopPolling();
    video.pause();
    flushAnalytics();                 // last reliable moment on mobile
  } else {
    startPolling();
  }
});
```

:::tip Send data when the page goes away
`visibilitychange` → `hidden` is the most reliable "user is leaving" signal (more than `unload`,
which is unreliable and deprecated, and `beforeunload`). Send final analytics with
`navigator.sendBeacon(url, data)` or `fetch(url, { keepalive: true })`, which survive the page
closing.
:::

## Performance API

Measure real timings precisely (microsecond-ish resolution, monotonic clock):

```js
const t0 = performance.now();
expensiveThing();
console.log(`took ${(performance.now() - t0).toFixed(1)} ms`);

// Named marks and measures show up in the DevTools Performance panel
performance.mark('search:start');
await runSearch();
performance.mark('search:end');
performance.measure('search', 'search:start', 'search:end');
console.log(performance.getEntriesByName('search')[0].duration);

// Observe browser-reported entries
new PerformanceObserver((list) => {
  for (const entry of list.getEntries()) {
    console.log(entry.entryType, entry.name, Math.round(entry.duration));
  }
}).observe({ type: 'longtask', buffered: true });   // tasks > 50 ms
```

Useful entry types: `navigation` (page load timings), `resource` (each file), `paint`
(first-contentful-paint), `largest-contentful-paint`, `layout-shift`, `longtask`,
`long-animation-frame`, `event` (for INP). The `web-vitals` library wraps these into Core Web
Vitals.

:::warning `Date.now()` is not for measuring
`Date.now()` can jump when the system clock changes and has millisecond precision. Use
`performance.now()` for durations.
:::

## Practice

:::question Q1. Where should you store a session token, and why not `localStorage`?
**Answer:** In an `HttpOnly; Secure; SameSite` cookie set by the server. `HttpOnly` means
JavaScript (including injected XSS code) can't read it. `localStorage` is readable by any script
on the page, so one XSS bug leaks the token.
:::

:::question Q2. What does `SameSite=Lax` do?
**Answer:** The cookie is sent on same-site requests and on top-level cross-site *navigations*
(like clicking a link), but not on cross-site subrequests (images, iframes, `fetch`) or
cross-site `POST` forms. Chromium applies it by default when no `SameSite` is set (other
browsers differ, so always set it explicitly). It blocks most CSRF attacks.
:::

:::question Q3. Why is IntersectionObserver better than a scroll listener for lazy loading?
**Answer:** A scroll listener runs many times per second and calling `getBoundingClientRect()`
forces layout, hurting performance. IntersectionObserver is computed by the browser and only
calls you when visibility actually changes, with batched entries.
:::

:::question Q4. What can't a Web Worker do, and how does it talk to the page?
**Answer:** It can't access the DOM, `window`, `document` or `localStorage`. It communicates via
`postMessage`, which structured-clones data (or transfers ownership of transferables such as
`ArrayBuffer`).
:::

:::question Q5. What happens to an `ArrayBuffer` after you transfer it?
**Answer:** It becomes **detached** in the sender: its `byteLength` becomes 0 and it can't be
used. The memory now belongs to the receiver. No copy was made, so it's very fast.
:::

:::question Q6. Does `history.pushState` trigger `popstate`?
**Answer:** No. `popstate` fires only on history traversal (back/forward, `history.back()`,
`history.go()`). Routers render the new view themselves after calling `pushState`.
:::

:::question Q7. When is the most reliable moment to send final analytics?
**Answer:** When `visibilitychange` fires with `document.visibilityState === 'hidden'`, using
`navigator.sendBeacon` or `fetch` with `keepalive: true`. `unload` is unreliable (especially on
mobile) and is being deprecated.
:::

:::exercise Promise-based worker RPC
Write `createWorkerRpc(worker)` returning `call(method, ...args)` which posts
`{ id, method, args }` and resolves when the worker replies with `{ id, result }` or rejects on
`{ id, error }`.

**Solution**

```js
function createWorkerRpc(worker) {
  let nextId = 0;
  const pending = new Map();

  worker.addEventListener('message', (event) => {
    const { id, result, error } = event.data;
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    error ? entry.reject(new Error(error)) : entry.resolve(result);
  });

  return function call(method, ...args) {
    const id = nextId++;
    const { promise, resolve, reject } = Promise.withResolvers();
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, method, args });
    return promise;
  };
}

// worker side
// const api = { add: (a, b) => a + b };
// self.onmessage = async ({ data: { id, method, args } }) => {
//   try { self.postMessage({ id, result: await api[method](...args) }); }
//   catch (e) { self.postMessage({ id, error: e.message }); }
// };
```

Each request has a unique `id`, so replies can arrive in any order and still reach the right
promise. This is the core idea behind `comlink`.
:::

:::exercise Sync filters with the URL
Write `useUrlState`-style helpers `readFilters()` and `writeFilters(filters)` that store a filter
object in the query string, so the page can be shared and survives reload. Empty values should
be removed.

**Solution**

```js
function readFilters() {
  return Object.fromEntries(new URL(location.href).searchParams);
}

function writeFilters(filters) {
  const url = new URL(location.href);
  for (const [key, value] of Object.entries(filters)) {
    if (value === '' || value == null) url.searchParams.delete(key);
    else url.searchParams.set(key, String(value));
  }
  history.replaceState(history.state, '', url);  // replace: no history spam per keystroke
}

writeFilters({ q: 'shoes', size: 42, color: '' });
// URL → ?q=shoes&size=42
readFilters(); // → { q: 'shoes', size: '42' }
```

`replaceState` avoids adding a history entry for every keystroke; use `pushState` when the
change should be undoable with the Back button.
:::

:::exercise Pause polling when the tab is hidden
Combine Page Visibility with an abortable polling loop: poll `/api/status` every 5 s while
visible, stop when hidden, resume when visible again.

**Solution**

```js
let controller = null;

async function pollLoop(signal) {
  while (!signal.aborted) {
    try {
      updateStatus(await fetchJson('/api/status', { signal }));
    } catch (e) {
      if (e.name === 'AbortError') return;
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
}

function start() {
  if (controller) return;
  controller = new AbortController();
  pollLoop(controller.signal);
}

function stop() {
  controller?.abort();
  controller = null;
}

document.addEventListener('visibilitychange', () => {
  document.visibilityState === 'visible' ? start() : stop();
});
if (document.visibilityState === 'visible') start();
```

Aborting both cancels the in-flight request and ends the loop on its next check.
:::

:::remember
- `localStorage` (persistent) / `sessionStorage` (per tab): small, **sync**, strings,
  readable by any script.
- Cookies travel with every request; protect them with **`HttpOnly`, `Secure`, `SameSite`**.
- IndexedDB: async, large, structured — use a wrapper like `idb`.
- Observers replace polling: **Intersection** (visibility), **Resize** (element size),
  **Mutation** (DOM changes, microtask).
- **Web Workers** run JS off the main thread; talk with `postMessage`; **transfer** big buffers.
- **Service Workers** intercept network requests for offline and caching strategies.
- `BroadcastChannel` for cross-tab messages; History API + `URL`/`URLSearchParams` for routing.
- `requestIdleCallback` for low-priority work, Page Visibility to pause work, Performance API
  for measuring.
:::
