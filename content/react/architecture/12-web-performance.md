# Web Performance Engineering

:::goals
- Explain Core Web Vitals (LCP, INP, CLS), their targets, and what causes each to go bad
- Measure performance in the lab (Lighthouse, DevTools) and in the field (RUM with the `web-vitals` library)
- Set a JavaScript budget, analyse bundles, and split code where it pays off
- Load images and fonts fast without layout shifts
- Use HTTP caching, CDNs, resource hints and service workers correctly
- Keep rendering smooth with virtualization, yielding, and avoiding layout thrashing
- Apply a React-specific performance checklist
:::

Performance is a feature. Slow pages lose users, sales and search ranking. But "make it
fast" is too vague to act on. This chapter gives you the numbers that matter, the tools to
measure them, and the techniques that move them. Volume 3 covered React render
optimisation (memo, the React Compiler, transitions) in depth; here we look at the whole
page, from the network to the pixels.

:::eli10 A restaurant visit
A fast website is like a good restaurant. **LCP** is how long until your main dish arrives.
**INP** is how quickly the waiter reacts when you wave. **CLS** is whether the table wobbles
and your drink slides while you eat. A great restaurant does all three well: food arrives
quickly, staff respond fast, and nothing moves under your elbows.
:::

## Core Web Vitals

Core Web Vitals are Google's three user-centred metrics. They are measured on real users and
judged at the **75th percentile** (p75) of page loads, separately for mobile and desktop.

| Metric | Measures | Good | Needs work | Poor |
|--------|----------|------|------------|------|
| LCP | Loading: main content visible | ≤ 2.5 s | ≤ 4.0 s | > 4.0 s |
| INP | Responsiveness to input | ≤ 200 ms | ≤ 500 ms | > 500 ms |
| CLS | Visual stability | ≤ 0.1 | ≤ 0.25 | > 0.25 |

:::note INP replaced FID
Interaction to Next Paint (INP) became a Core Web Vital on **12 March 2024**, replacing First
Input Delay (FID). FID only measured the *delay before* the *first* interaction's handler
started. INP covers *all* interactions during the visit, and the *whole* time until the next
frame is painted. Many sites that passed FID failed INP. FID is legacy: the `web-vitals`
library deprecated `onFID` in v4 and removed it in v5.
:::

Supporting metrics help you diagnose: **TTFB** (time to first byte), **FCP** (first contentful
paint) and, in the lab, **TBT** (total blocking time, the lab stand-in for INP).

### LCP: Largest Contentful Paint

:::eli10 When the main dish arrives
LCP is the moment the biggest thing on screen (usually a hero image or a big heading)
finishes appearing. Until then the page feels "not ready".
:::

LCP breaks into four parts. Fix the biggest part first:

```text
|-- TTFB --|-- load delay --|-- load duration --|-- render delay --|
 server     browser finds     image/font          main thread busy,
 response   the LCP resource  downloads           CSS blocking, JS
                                                  rendering the element
```

Common causes and fixes:

| Cause | Fix |
|-------|-----|
| Slow server / no CDN | Cache HTML at the edge, SSR/SSG (Chapter 5), CDN |
| LCP image found late (CSS background, JS-inserted) | Put it in HTML as `<img>`; preload it |
| LCP image lazy-loaded | Never `loading="lazy"` on the LCP image; use `fetchpriority="high"` |
| Huge image | Modern formats, responsive `srcset`, compression |
| Client-side rendering | Content waits for JS download + execute; use SSR or SSG |
| Render-blocking CSS/JS | Inline critical CSS, `defer` scripts, smaller CSS |

### INP: Interaction to Next Paint

:::eli10 How fast the waiter reacts
You tap a button. INP is the time from your tap until the screen shows *something*
changed. If the waiter (the main thread) is busy carrying ten other plates (long JavaScript
tasks), you wait.
:::

Every interaction (click, tap, key press) has three phases:

```text
| input delay | processing (event handlers) | presentation delay |
  main thread    your onClick, setState,       React render, style,
  busy with      sync work                     layout, paint
  other tasks
```

INP reports roughly the worst interaction of the visit (the 98th percentile for pages with
many interactions). Common causes: long tasks (any task over 50 ms blocks input), expensive
re-renders on each keystroke, large DOM, synchronous layout work, third-party scripts.

Fixes:

- **Break up long tasks**: yield to the main thread (`scheduler.yield()` where supported,
  otherwise `setTimeout`/`MessageChannel`).
- **Mark non-urgent updates** with `startTransition` or `useDeferredValue` so React can
  interrupt them for input (Volume 2 covers these hooks).
- **Give feedback first**: update the pressed state immediately, do the heavy work after.
- **Move heavy computation off the main thread** with Web Workers.
- **Shrink the DOM** with virtualization; **audit third parties**.

```js
// Yield to the browser between chunks of work so input can be handled
async function yieldToMain() {
  if (globalThis.scheduler?.yield) return scheduler.yield(); // Chrome 129+
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export async function processAll(items, work) {
  let last = performance.now();
  for (const item of items) {
    work(item);
    if (performance.now() - last > 40) { // keep each task under ~50 ms
      await yieldToMain();
      last = performance.now();
    }
  }
}
```

```jsx
// React: urgent input update + deferred expensive list
import { useState, useDeferredValue, memo } from 'react';

export function Search({ items }) {
  const [query, setQuery] = useState('');
  const deferred = useDeferredValue(query); // list renders at lower priority
  return (
    <>
      <input value={query} onChange={(e) => setQuery(e.target.value)} />
      <Results items={items} query={deferred} />
    </>
  );
}

const Results = memo(function Results({ items, query }) {
  const shown = items.filter((i) => i.name.includes(query));
  return <ul>{shown.map((i) => <li key={i.id}>{i.name}</li>)}</ul>;
});
```

### CLS: Cumulative Layout Shift

:::eli10 The wobbly table
You're about to tap "Read more", an ad loads above it, everything jumps down, and you tap
"Buy now" by mistake. That jump is a layout shift. CLS adds up how much things jumped.
:::

Each unexpected shift scores `impact fraction × distance fraction`. CLS groups shifts into
"session windows" (shifts less than 1 s apart, window at most 5 s) and reports the worst
window. Shifts within 500 ms after a user input do not count, because the user expected a
change.

| Cause | Fix |
|-------|-----|
| Images/videos without size | Always set `width` and `height` (or CSS `aspect-ratio`) |
| Ads, embeds, banners injected above content | Reserve space with `min-height` |
| Web fonts swapping with different metrics | `size-adjust` fallback, `font-display: optional` |
| Content inserted above existing content | Insert below, or use a placeholder of the same size |
| Animating `top`/`height` | Animate `transform` and `opacity` instead |

```css
/* Reserve space for a responsive image and an ad slot */
.hero img {
  width: 100%;
  height: auto;
  aspect-ratio: 16 / 9;
}
.ad-slot {
  min-height: 250px; /* the ad's known height */
}
```

## Measuring Performance

:::eli10 Practice laps vs the real race
Lab tools (Lighthouse) are like timing practice laps on an empty track: repeatable and good
for finding problems. Field data (RUM) is timing the real race with real weather and real
traffic: it tells you what users actually feel. You need both.
:::

| Tool | Type | Good for |
|------|------|----------|
| Lighthouse (DevTools, CLI, CI) | Lab | Repeatable audits, regressions in CI |
| PageSpeed Insights | Lab + field (CrUX) | Quick check of a public URL with real-user data |
| Chrome DevTools Performance panel | Lab, live | Finding the long task, layout or script behind a slow metric |
| Chrome UX Report (CrUX) | Field, aggregated | Your origin's p75 over 28 days (public sites with enough traffic) |
| RUM with `web-vitals` | Field, your own | Per-page, per-release, per-MFE data with attribution |

:::concept Why lab and field disagree
Lighthouse loads the page once, on a simulated mid-range phone and throttled network, with
a cold cache and no user interaction. It cannot measure INP (there are no real clicks), so
it reports TBT instead. Real users have warm caches, faster or slower devices, logged-in
states and different pages. Use the lab to **debug** and to **prevent regressions**; use the
field to **decide** what matters.
:::

The DevTools **Performance** panel (in recent Chrome versions) shows live LCP, INP and CLS as
you interact, and its recording shows every long task in red with the call stack. The
"Insights" sidebar points at the LCP element, render-blocking requests and layout shift
culprits.

### RUM with the web-vitals library

```bash
npm i web-vitals
```

```js
// src/vitals.js  (web-vitals v4/v5 API)
import { onLCP, onINP, onCLS, onFCP, onTTFB } from 'web-vitals/attribution';

function send(metric) {
  const body = JSON.stringify({
    name: metric.name,          // 'LCP' | 'INP' | 'CLS' | ...
    value: metric.value,
    rating: metric.rating,      // 'good' | 'needs-improvement' | 'poor'
    id: metric.id,              // unique per page load, for deduping
    navigationType: metric.navigationType,
    page: location.pathname,
    release: import.meta.env.VITE_RELEASE,
    // attribution build: what caused it
    target:
      metric.attribution?.interactionTarget ??   // INP
      metric.attribution?.target ??               // LCP element
      metric.attribution?.largestShiftTarget,     // CLS
  });
  // sendBeacon survives page unload; fall back to fetch keepalive
  if (!navigator.sendBeacon?.('/rum', body)) {
    fetch('/rum', { method: 'POST', body, keepalive: true });
  }
}

onLCP(send);
onINP(send);
onCLS(send);
onFCP(send);
onTTFB(send);
```

:::warning Report on page hide, and only once per value
CLS and INP keep changing while the user stays on the page, so the library reports them
when the page is hidden (tab switch, navigation). Do not try to "send at load". Use
`sendBeacon` or `keepalive` so the request survives unload. Aggregate by `id` on the server
and compute p75 per page, device type and release.
:::

## JavaScript Budget and Bundle Analysis

:::eli10 A backpack weight limit
If you pack your school bag with every book you own, you walk slowly. A JS budget is a
weight limit for your backpack: "the first page may carry at most this many kilobytes".
:::

JavaScript is the most expensive byte on the web: it must be downloaded, parsed, compiled and
executed, all on the main thread, and mid-range phones are several times slower than your
laptop. Set a budget for **initial JS per route**, measured compressed, and fail CI when
it is exceeded.

```json
// package.json
{
  "scripts": { "size": "size-limit" },
  "size-limit": [
    { "path": "dist/assets/index-*.js", "limit": "150 KB" },
    { "path": "dist/assets/checkout-*.js", "limit": "60 KB" }
  ]
}
```

Analyse what is inside your bundle:

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { visualizer } from 'rollup-plugin-visualizer';

export default defineConfig({
  plugins: [
    react(),
    visualizer({ filename: 'stats.html', gzipSize: true, brotliSize: true }),
  ],
  build: { sourcemap: true },
});
```

For webpack use `webpack-bundle-analyzer`; for any bundler with source maps,
`source-map-explorer dist/assets/*.js`; for Next.js, `@next/bundle-analyzer`.

What to look for:

- **Big libraries for small jobs**: a full date library for one format call
  (use `Intl.DateTimeFormat`), a whole icon set, `lodash` instead of `lodash-es` or native.
- **Duplicates**: two versions of the same package (`npm ls <pkg>`, `pnpm why <pkg>`).
- **Things that should be lazy**: charts, editors, maps, PDF viewers on the first route.
- **Polyfills** you no longer need for your browser targets.
- **Barrel files** that defeat tree shaking (Chapter 2 and Chapter 6).

## Code Splitting and Lazy Loading

Split by **route** first (biggest win), then by **heavy component** (charts, editors,
modals), then by **interaction** (load on click/hover).

```jsx
import { lazy, Suspense, useState } from 'react';

// Route-level split (React Router 7 also supports lazy route modules)
const Reports = lazy(() => import('./routes/Reports'));

// Component-level split, preloaded on hover/focus intent
const loadChart = () => import('./HeavyChart');
const HeavyChart = lazy(loadChart);

export function Dashboard() {
  const [show, setShow] = useState(false);
  return (
    <>
      <button
        onMouseEnter={loadChart}  // start download before the click
        onFocus={loadChart}
        onClick={() => setShow(true)}
      >
        Show chart
      </button>
      {show && (
        <Suspense fallback={<div style={{ height: 320 }}>Loading chart…</div>}>
          <HeavyChart />
        </Suspense>
      )}
    </>
  );
}
```

:::warning Over-splitting
Hundreds of tiny chunks mean many requests and waterfalls (chunk A loads, then discovers it
needs chunk B). Split at meaningful boundaries, keep fallbacks the same size as the content
(to avoid CLS), and preload what the user is about to need.
:::

## Images

:::eli10 Sending the right size photo
You wouldn't mail a poster-sized photo to someone who will look at it on a stamp. Send
small pictures to small screens, big ones to big screens, and in a compact format.
:::

Images are usually the largest bytes and often the LCP element.

```html
<!-- The LCP hero: eager, high priority, responsive, modern formats -->
<picture>
  <source type="image/avif"
          srcset="/hero-640.avif 640w, /hero-1280.avif 1280w, /hero-1920.avif 1920w"
          sizes="100vw" />
  <source type="image/webp"
          srcset="/hero-640.webp 640w, /hero-1280.webp 1280w, /hero-1920.webp 1920w"
          sizes="100vw" />
  <img src="/hero-1280.jpg" alt="Kids flying kites on a hill"
       width="1920" height="1080" fetchpriority="high" decoding="async" />
</picture>

<!-- Below the fold: lazy -->
<img src="/card.webp" alt="Red kite" width="400" height="300"
     loading="lazy" decoding="async" />
```

- **Formats**: AVIF (smallest, slower to encode) → WebP → JPEG/PNG fallback. SVG for icons
  and logos.
- **`srcset` + `sizes`**: the browser picks the right width for the screen and pixel density.
  `sizes` tells it how wide the image will be displayed (e.g. `(min-width: 768px) 50vw, 100vw`).
- **`loading="lazy"`** for below-the-fold images; never for the LCP image.
- **`fetchpriority="high"`** for the LCP image (React 19 supports the `fetchPriority` prop).
- **`width`/`height`** always, to prevent CLS.
- Use an **image CDN** (or Next.js `<Image>`) to resize and convert automatically.

```jsx
// React 19
<img
  src={product.imageUrl}
  alt={product.name}
  width={600}
  height={600}
  fetchPriority={isAboveFold ? 'high' : 'auto'}
  loading={isAboveFold ? 'eager' : 'lazy'}
/>
```

## Fonts

Web fonts can block text rendering (invisible text) and cause layout shifts when they swap.

```css
@font-face {
  font-family: 'Inter';
  src: url('/fonts/inter-latin-var.woff2') format('woff2');
  font-weight: 100 900;          /* one variable font file for all weights */
  font-display: swap;            /* show fallback text immediately */
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+2000-206F; /* Latin subset */
}

/* A fallback tuned to Inter's metrics, so the swap barely shifts layout */
@font-face {
  font-family: 'Inter Fallback';
  src: local('Arial');
  size-adjust: 107%;
  ascent-override: 90%;
  descent-override: 22%;
}

body {
  font-family: 'Inter', 'Inter Fallback', system-ui, sans-serif;
}
```

```html
<!-- Preload the one font file needed for above-the-fold text.
     crossorigin is required for fonts, even on the same origin. -->
<link rel="preload" href="/fonts/inter-latin-var.woff2"
      as="font" type="font/woff2" crossorigin />
```

- `font-display: swap` shows text immediately in a fallback (good for LCP, may shift);
  `optional` uses the web font only if it arrives very fast (no shift; may skip the font on
  slow connections).
- **Subset** fonts to the characters you need (tools like `glyphhanger` or `pyftsubset`),
  and **self-host** WOFF2 to avoid an extra connection.
- Next.js `next/font` does subsetting, self-hosting, preloading and fallback metric tuning
  automatically.

## HTTP Caching and CDNs

:::eli10 The fridge at home
Caching is keeping food in your fridge so you don't go to the shop every time you're
hungry. Some food lasts a year (tinned beans = hashed files), some you must check the date on
each time (milk = HTML). A CDN is a corner shop near every house, so even a trip to the
shop is short.
:::

| Header | Meaning |
|--------|---------|
| `Cache-Control: max-age=N` | Fresh for N seconds; use without asking |
| `s-maxage=N` | Same, but for shared caches (CDN) only |
| `no-cache` | Store it, but revalidate with the server every time |
| `no-store` | Never store (sensitive data) |
| `immutable` | Never changes; skip revalidation even on reload |
| `stale-while-revalidate=N` | Serve stale for N s while fetching a fresh copy |
| `ETag` / `If-None-Match` | Content fingerprint; server answers `304 Not Modified` |

The standard recipe for a built frontend:

```text
index.html                    Cache-Control: no-cache          (ETag → cheap 304)
/assets/app.3f9a1c.js         Cache-Control: public, max-age=31536000, immutable
/assets/logo.8b2e.svg         Cache-Control: public, max-age=31536000, immutable
/api/products                 Cache-Control: public, s-maxage=60,
                                             stale-while-revalidate=300
/api/me                       Cache-Control: private, no-store
```

```mermaid
sequenceDiagram
  participant B as Browser
  participant C as CDN edge
  participant O as Origin
  B->>C: GET index.html
  C->>O: If-None-Match etag-1
  O-->>C: 304 Not Modified
  C-->>B: index.html from edge
  B->>B: app.3f9a1c.js from disk cache, no request
```

:::concept Why content hashing makes this work
Bundlers put a hash of the file's content in its name (`app.3f9a1c.js`). New content means
a new name, and `index.html` (always revalidated) points at the new name. So the long-lived
files can be cached forever with zero risk of stale code, and a deploy only re-downloads
files that actually changed.
:::

A **CDN** adds: edge locations close to users (lower latency), HTTP/2 and HTTP/3, Brotli
compression, TLS termination, and caching of HTML or API responses at the edge. Make sure
text assets are served compressed (`Content-Encoding: br` or `gzip`).

## Resource Hints

:::eli10 Telling the kitchen early
If you know you'll want dessert, you tell the waiter at the start so the kitchen can begin.
Resource hints tell the browser early about things it will need soon.
:::

| Hint | What it does | Use for |
|------|--------------|---------|
| `preconnect` | Opens DNS + TCP + TLS to an origin early | Critical third-party origin (CDN, API) |
| `dns-prefetch` | Only resolves DNS | Less critical origins |
| `preload` | Fetches a resource for this page now, high priority | LCP image, critical font, late-discovered CSS |
| `modulepreload` | Preloads and parses an ES module | Critical JS chunks (Vite adds these) |
| `prefetch` | Fetches at low priority for a *future* navigation | Next route's chunk |

```html
<link rel="preconnect" href="https://cdn.example.com" crossorigin />
<link rel="dns-prefetch" href="https://analytics.example.com" />
<link rel="preload" href="/hero-1280.avif" as="image" fetchpriority="high" />
<link rel="prefetch" href="/assets/checkout-9c1d.js" />
```

React 19 gives you the same from components, and deduplicates them:

```jsx
import { preconnect, prefetchDNS, preload, preinit } from 'react-dom';

function ProductPage({ product }) {
  preconnect('https://cdn.example.com');
  prefetchDNS('https://reviews.example.com');
  preload(product.heroUrl, { as: 'image', fetchPriority: 'high' });
  preinit('/widgets/reviews.js', { as: 'script' }); // download and execute
  return <h1>{product.name}</h1>;
}
```

:::warning Preload is not free
Every preload competes for bandwidth with everything else. Preloading ten things makes none
of them faster. Preload only what is **critical for this page** and **discovered late**. An
unused preload also triggers a console warning after a few seconds.
:::

## Service Workers and PWAs

:::eli10 A helper standing at the door
A service worker is a helper who stands between your app and the internet. When the app
asks for a file, the helper can hand over a copy from the cupboard instantly, fetch a fresh
one, or both. It even keeps working when the internet is down.
:::

A service worker is a script that runs separately from the page and intercepts network
requests for its scope. Combined with a web app manifest (name, icons, `display:
standalone`) it makes a **Progressive Web App**: installable, fast on repeat visits, and
able to work offline.

Common caching strategies:

| Strategy | Behaviour | Use for |
|----------|-----------|---------|
| Cache first | Cache, else network | Hashed static assets, fonts |
| Network first | Network, else cache | HTML, frequently changing API data |
| Stale-while-revalidate | Cache now, update in background | Avatars, non-critical API data |
| Network only | Always network | Payments, auth |

In practice, use **Workbox** (directly, or via `vite-plugin-pwa` / Serwist for Next.js)
rather than hand-writing caching logic:

```ts
// vite.config.ts
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt', // ask the user before activating a new version
      workbox: {
        globPatterns: ['**/*.{js,css,html,woff2,svg}'], // precache the app shell
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/api/products'),
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'products-api', expiration: { maxEntries: 50 } },
          },
        ],
      },
      manifest: {
        name: 'Kite Shop',
        short_name: 'Kites',
        display: 'standalone',
        theme_color: '#4f46e5',
        icons: [{ src: '/icon-512.png', sizes: '512x512', type: 'image/png' }],
      },
    }),
  ],
});
```

:::warning The "stuck on old version" bug
A service worker that caches `index.html` cache-first can keep users on an old release
forever. Use network-first (or precaching with a versioned manifest) for HTML, show an
"Update available" prompt when a new worker is waiting, and never cache API responses that
contain private data without thinking about logout.
:::

## Rendering Performance

### Virtualization

:::eli10 A window onto a long scroll
If you have a list of 10,000 names, you don't need to write all of them on the screen at
once, only the 20 that fit in the window. As you scroll, you erase the ones that leave and
write the new ones.
:::

Rendering 10,000 DOM nodes makes every style, layout and React update slow. Virtualization
renders only the visible rows plus a small overscan.

```jsx
import { useRef } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';

export function BigList({ rows }) {
  const parentRef = useRef(null);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 40, // px per row
    overscan: 8,
  });

  return (
    <div ref={parentRef} style={{ height: 480, overflow: 'auto' }}>
      <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
        {virtualizer.getVirtualItems().map((v) => (
          <div
            key={v.key}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              height: v.size,
              transform: `translateY(${v.start}px)`,
            }}
          >
            {rows[v.index].name}
          </div>
        ))}
      </div>
    </div>
  );
}
```

A lighter alternative for long, mostly static pages is CSS `content-visibility: auto` with
`contain-intrinsic-size`, which lets the browser skip rendering off-screen sections.

:::tip Accessibility of virtual lists
Screen readers and Ctrl+F only see rendered rows. For lists users search with the browser,
consider pagination or "load more" instead, or provide `aria-rowcount`/`aria-rowindex` on
grid-like lists.
:::

### Avoiding layout thrashing

:::eli10 Measuring while building
Imagine building a tower and, after placing each block, running to get the measuring tape.
It's much faster to measure everything first, then build. The browser feels the same about
reading and writing layout.
:::

Reading layout (`offsetHeight`, `getBoundingClientRect()`) after writing styles forces the
browser to recalculate layout **synchronously**. Doing that in a loop is "layout thrashing".

```js
// Bad: read, write, read, write... forces layout on every iteration
for (const el of cards) {
  const h = el.offsetHeight;          // read  → forces layout
  el.style.height = `${h + 10}px`;    // write → invalidates layout
}

// Good: batch all reads, then all writes
const heights = cards.map((el) => el.offsetHeight); // one layout
cards.forEach((el, i) => {
  el.style.height = `${heights[i] + 10}px`;         // writes only
});
```

Other rendering rules:

- Animate only `transform` and `opacity` (compositor-only); avoid animating `top`, `width`.
- Use `requestAnimationFrame` for visual updates, not `setTimeout`.
- Debounce or throttle scroll/resize handlers; prefer `IntersectionObserver` and
  `ResizeObserver` over scroll math.
- Use `will-change` sparingly, only on elements about to animate.

## React-Specific Performance Checklist

Use this as a review list. Volume 3 explains each React technique in detail.

| Area | Check |
|------|-------|
| Rendering strategy | SSR/SSG/RSC for content pages so LCP does not wait for JS (Chapter 5) |
| Bundle | Route-level `lazy()`; heavy widgets loaded on intent; budget enforced in CI |
| Re-renders | React Compiler (1.0, 2025) or targeted `memo`/`useMemo`/`useCallback`; profile first |
| State placement | State close to where it is used; split contexts; selectors for stores |
| Lists | Stable `key`s; virtualize long lists |
| Input | `startTransition` / `useDeferredValue` for expensive updates; never block typing |
| Data | Cache server state (TanStack Query, RSC); avoid fetch waterfalls; prefetch on hover |
| Images and fonts | Sizes set, LCP image high priority, fonts preloaded and subset |
| Effects | No layout reads in render; `useLayoutEffect` only when you must measure |
| Third parties | Load analytics/chat widgets after interaction or idle; audit their cost |
| Measurement | `web-vitals` RUM per route and release; React Profiler for slow renders |

:::concept Finding the slow component
Use the **React DevTools Profiler** ("Highlight updates" and the flame chart) to see which
components rendered and why. In the Chrome **Performance** panel, React 19.2 adds custom
tracks ("Scheduler" and "Components") that show React's work per priority lane alongside
the browser's tasks, making it easier to connect a slow INP to a specific render.
:::

## Practice

:::question Q1. What are the three Core Web Vitals, their "good" thresholds, and what percentile is used?
**Answer:** LCP ≤ 2.5 s (loading), INP ≤ 200 ms (responsiveness), CLS ≤ 0.1 (visual
stability). A page passes if the 75th percentile of real-user page loads meets each
threshold, measured separately for mobile and desktop.
:::

:::question Q2. Why did INP replace FID, and when?
**Answer:** In March 2024. FID only measured the input delay of the first interaction: not
the handler time, not the paint, not later interactions. INP measures the full latency
(input delay + processing + presentation) of all interactions and reports near the worst,
so it reflects real responsiveness much better.
:::

:::question Q3. Lighthouse gives 98 but field data shows poor INP. How can both be true?
**Answer:** Lighthouse is a single lab load with no real interactions, so it cannot
measure INP (it reports TBT as a proxy). Real users click on slow devices, with more data,
logged-in states, third-party scripts and long sessions. Field INP comes from those real
interactions. Use the DevTools Performance panel or the `web-vitals` attribution build to find
the slow interaction and its long task.
:::

:::question Q4. What does this cause, and how do you fix it?
```html
<img src="/hero.jpg" alt="Hero" loading="lazy" />
```
(The image is the largest element at the top of the page.)
**Answer:** Worse LCP and CLS. `loading="lazy"` delays the fetch until layout confirms the
image is near the viewport, adding load delay to the LCP resource. No `width`/`height` means
space is not reserved, so content jumps when it loads. Fix:
`<img src="/hero.jpg" alt="Hero" width="1600" height="900" fetchpriority="high" />`, plus
responsive `srcset` and a modern format.
:::

:::question Q5. Why can hashed assets be cached for a year but `index.html` cannot?
**Answer:** The hash in a filename changes whenever the content changes, so a URL always
refers to the same bytes and can be `immutable`. `index.html` keeps the same URL but changes
every deploy (it points at the new hashes), so it must be `no-cache` (revalidated with an
ETag each time).
:::

:::question Q6. What is layout thrashing?
**Answer:** Interleaving layout reads (like `offsetHeight`) and style writes in a loop. Each
read after a write forces the browser to recalculate layout synchronously, so N iterations
cost N layouts. Fix by batching all reads first, then all writes, or by using
`requestAnimationFrame` and observers.
:::

:::question Q7. When should you use `preload` versus `prefetch`?
**Answer:** `preload` is for a resource the *current* page needs soon but discovers late
(the LCP image referenced in CSS, a critical font); it is high priority. `prefetch` is a
low-priority download for a *future* navigation (the next route's chunk). Misusing preload
steals bandwidth from more important resources.
:::

:::question Q8. A service worker caches `index.html` with cache-first. What goes wrong?
**Answer:** Users keep receiving the old `index.html`, which points to old hashed bundles,
so they never see new releases (and may break when old APIs change). HTML should be
network-first or precached with a revision, with an update prompt when a new worker is
waiting.
:::

:::exercise Build a tiny RUM collector
Write `initVitals(endpoint)` that reports LCP, INP and CLS with their rating, the page path
and the element responsible (from the attribution build), batching all metrics into a
single beacon when the page becomes hidden.

**Solution**

```js
import { onLCP, onINP, onCLS } from 'web-vitals/attribution';

export function initVitals(endpoint) {
  const queue = new Map(); // keyed by metric id, keeps the latest value

  function target(m) {
    const a = m.attribution ?? {};
    return a.target ?? a.interactionTarget ?? a.largestShiftTarget ?? null;
  }

  function add(metric) {
    queue.set(metric.id, {
      name: metric.name,
      value: Math.round(metric.name === 'CLS' ? metric.value * 1000 : metric.value),
      rating: metric.rating,
      target: target(metric),
      page: location.pathname,
    });
  }

  function flush() {
    if (queue.size === 0) return;
    const body = JSON.stringify([...queue.values()]);
    queue.clear();
    if (!navigator.sendBeacon?.(endpoint, body)) {
      fetch(endpoint, { method: 'POST', body, keepalive: true });
    }
  }

  onLCP(add);
  onINP(add);
  onCLS(add);

  addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
}
```

Why it works: the library may call a callback several times for the same metric `id` as
the value changes; the `Map` keeps only the latest. `visibilitychange` to `hidden` is the
last reliable moment on mobile, and `sendBeacon` survives the page being closed. CLS is
scaled by 1000 so all values can be stored as integers. Call `initVitals` as early as
possible so no early layout shift or interaction is missed.
:::

:::exercise Fix a slow search box (INP)
Typing in this box feels laggy with 20,000 products. Improve INP without removing
features.

```jsx
function ProductSearch({ products }) {
  const [q, setQ] = useState('');
  const results = products.filter((p) =>
    p.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <input value={q} onChange={(e) => setQ(e.target.value)} />
      <ul>{results.map((p) => <li key={p.id}>{p.name}</li>)}</ul>
    </>
  );
}
```

**Solution**

```jsx
import { useState, useDeferredValue, useMemo, useRef, memo } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';

function ProductSearch({ products }) {
  const [q, setQ] = useState('');
  const deferredQ = useDeferredValue(q);
  // Pre-compute lowercase names once per product list
  const indexed = useMemo(
    () => products.map((p) => ({ ...p, key: p.name.toLowerCase() })),
    [products],
  );
  return (
    <>
      <input value={q} onChange={(e) => setQ(e.target.value)} />
      <Results items={indexed} query={deferredQ} stale={q !== deferredQ} />
    </>
  );
}

const Results = memo(function Results({ items, query, stale }) {
  const results = useMemo(() => {
    const needle = query.toLowerCase();
    return items.filter((p) => p.key.includes(needle));
  }, [items, query]);
  return (
    <div style={{ opacity: stale ? 0.6 : 1 }}>
      <VirtualList rows={results} />
    </div>
  );
});

function VirtualList({ rows }) {
  const ref = useRef(null);
  const v = useVirtualizer({
    count: rows.length,
    getScrollElement: () => ref.current,
    estimateSize: () => 32,
  });
  return (
    <div ref={ref} style={{ height: 400, overflow: 'auto' }}>
      <ul style={{ height: v.getTotalSize(), position: 'relative', margin: 0 }}>
        {v.getVirtualItems().map((r) => (
          <li key={rows[r.index].id}
              style={{ position: 'absolute', top: 0, width: '100%',
                       transform: `translateY(${r.start}px)` }}>
            {rows[r.index].name}
          </li>
        ))}
      </ul>
    </div>
  );
}
```

Why it works: the input update is urgent and cheap,
so typing paints immediately. `useDeferredValue` renders the expensive list at low priority
and React abandons it if another keystroke arrives. `memo` stops `Results` re-rendering for
the urgent update (its props did not change yet). Lowercasing is done once, not per
keystroke per item, and virtualization keeps the DOM to a few dozen rows instead of 20,000.
:::

:::exercise Write the caching config for a static React app
Your Vite app is deployed behind a CDN. Write the headers (as a `_headers`-style text file,
which Netlify and Cloudflare Pages support) for `index.html`, hashed assets, the service
worker file, and `/api/*` responses that are user-specific.

**Solution**

```text
/index.html
  Cache-Control: no-cache

/assets/*
  Cache-Control: public, max-age=31536000, immutable

/sw.js
  Cache-Control: no-cache

/api/*
  Cache-Control: private, no-store
```

Why it works: `index.html` and `sw.js` keep stable URLs but change on every release, so the
browser must revalidate them (browsers also check service worker updates themselves, but
`no-cache` avoids a stale script at the HTTP layer). Vite puts content-hashed files in
`/assets/`, so they can be cached forever. User-specific API responses must never be stored
by shared caches; `private, no-store` prevents both CDN and browser storage.
:::

:::remember
- Core Web Vitals at p75: LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1. INP replaced FID in March 2024.
- Use lab tools to debug and prevent regressions, and RUM (`web-vitals`, attribution build) to know what users feel.
- Set a JS budget per route, analyse bundles, and split by route first, then heavy components, then on intent.
- The LCP image: in the HTML, sized, modern format, `fetchpriority="high"`, never lazy.
- Fonts: WOFF2, subset, preload the critical file, `font-display`, and a metric-matched fallback.
- Hashed assets: `max-age=31536000, immutable`; HTML: `no-cache`; private data: `no-store`.
- Preload only critical late-discovered resources; prefetch future routes.
- Keep the main thread free: break long tasks, defer non-urgent renders, virtualize big lists, batch layout reads and writes.
:::
