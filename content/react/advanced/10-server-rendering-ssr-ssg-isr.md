# Server Rendering: SSR, SSG, ISR, Streaming & Hydration

:::goals
- Compare CSR, SSR, SSG and ISR by what happens and when, with timelines
- Know the performance metrics each strategy improves or hurts (TTFB, FCP, LCP, INP)
- Stream HTML with `renderToPipeableStream` and Suspense
- Hydrate with `hydrateRoot` and fix hydration mismatch errors
- Understand selective hydration and the idea of partial pre-rendering
- Choose a rendering strategy per page, with SEO in mind
:::

## Four ways to get HTML to the browser

:::eli10 Four ways to get a birthday cake
- **CSR**: you get a box of ingredients and a recipe, and bake it yourself at the party.
- **SSR**: the bakery bakes a fresh cake the moment you order.
- **SSG**: the bakery baked many cakes this morning; you grab one from the shelf.
- **ISR**: shelf cakes, but the bakery quietly bakes a fresh batch every hour.
:::

| Strategy | HTML is created... | Data freshness | Typical use |
|---|---|---|---|
| **CSR** Client-Side Rendering | In the browser, by JavaScript | Live | Dashboards behind login, internal tools |
| **SSR** Server-Side Rendering | On the server, per request | Live per request | Personalized pages, search results |
| **SSG** Static Site Generation | At build time | As old as the last build | Docs, blogs, marketing |
| **ISR** Incremental Static Regeneration | At build time, then re-generated in the background | Stale up to N seconds | Product pages, news, catalogs |

### CSR timeline

```mermaid
flowchart LR
  A["Request"] --> B["Empty HTML shell"]
  B --> C["Download JS bundle"]
  C --> D["Run React"]
  D --> E["Fetch data"]
  E --> F["Render content - first meaningful paint"]
```

The user stares at a blank page or spinner until JavaScript downloads, runs and fetches
data. Search engine crawlers that don't execute JS well see an empty page.

### SSR timeline

```mermaid
flowchart LR
  A["Request"] --> B["Server fetches data"]
  B --> C["Server renders HTML"]
  C --> D["Browser paints full HTML"]
  D --> E["Download JS"]
  E --> F["Hydrate - page becomes interactive"]
```

Content appears early (good FCP/LCP and SEO), but the first byte waits for the server to
fetch and render (higher TTFB), and the page is "look but don't touch" until hydration.

### SSG timeline

```mermaid
flowchart LR
  A["Build time - render all pages to HTML"] --> B["Upload to CDN"]
  B --> C["Request served from CDN edge"]
  C --> D["Browser paints HTML instantly"]
  D --> E["Hydrate"]
```

Fastest TTFB (a static file from a CDN near the user), but data is frozen at build time,
and building thousands of pages takes time.

### ISR timeline

```mermaid
flowchart LR
  A["Request after revalidate window"] --> B["Serve cached stale page instantly"]
  B --> C["Regenerate page in background"]
  C --> D["Next request gets fresh page"]
```

ISR is "stale-while-revalidate for pages". It also supports **on-demand**
revalidation: regenerate right after the CMS publishes an update.

## Metrics: what each strategy changes

| Metric | Meaning | Best with |
|---|---|---|
| **TTFB** Time To First Byte | How fast the server starts responding | SSG/ISR (CDN) |
| **FCP** First Contentful Paint | First text/image appears | SSR/SSG |
| **LCP** Largest Contentful Paint | Main content visible (Core Web Vital) | SSR/SSG + streaming |
| **INP** Interaction to Next Paint | How fast the page responds to input (Core Web Vital) | Less JS, faster hydration |
| **CLS** Cumulative Layout Shift | Visual stability (Core Web Vital) | Sized placeholders in all modes |

:::warning SSR is not automatically faster
SSR improves "when content appears", but it ships the same JavaScript as CSR **plus** the
HTML, and the page can't respond to clicks until hydration finishes. A heavy SSR page can
have a great LCP and a bad INP. Shipping less client JavaScript (Server Components,
Chapter 11) is what fixes that.
:::

## Classic SSR: render to a string

The oldest API renders the whole app to one HTML string:

```jsx
import { renderToString } from "react-dom/server";

const html = renderToString(<App />);
res.send(`<!doctype html><div id="root">${html}</div><script src="/main.js"></script>`);
```

Problems: nothing is sent until **everything** is rendered; data must be fetched before
rendering starts; Suspense boundaries just show their fallbacks. It's considered legacy
for new SSR work.

## Streaming SSR with Suspense

:::eli10 Serving dinner course by course
Instead of waiting until every dish is cooked, the restaurant brings the bread first,
then the soup, then the main course as each is ready. You start eating sooner.
:::

`renderToPipeableStream` (Node.js) and `renderToReadableStream` (Web Streams: Deno,
Bun, edge runtimes, and Node) send HTML **in chunks**:

1. The **shell** (everything outside Suspense boundaries, plus the fallbacks) is sent as
   soon as it's ready.
2. When data inside a boundary resolves, React streams that boundary's HTML along with a
   tiny inline script that swaps it into the place of the fallback.

```jsx
// server.jsx — Express + React 19
import express from "express";
import { renderToPipeableStream } from "react-dom/server";
import { App } from "./App.jsx";

const app = express();
app.use(express.static("dist/client"));

app.get("*", (req, res) => {
  let didError = false;

  const { pipe, abort } = renderToPipeableStream(<App url={req.url} />, {
    bootstrapScripts: ["/main.js"], // the client bundle that hydrates
    onShellReady() {
      res.statusCode = didError ? 500 : 200;
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      pipe(res); // start streaming the shell now
    },
    onShellError() {
      res.statusCode = 500;
      res.send("<!doctype html><p>Something went wrong.</p>");
    },
    onError(error) {
      didError = true;
      console.error(error);
    },
  });

  setTimeout(() => abort(), 10_000); // stop waiting for slow data
});

app.listen(3000);
```

```jsx
// App.jsx — renders the whole document
import { Suspense } from "react";

export function App() {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <title>Shop</title>
      </head>
      <body>
        <Header />
        <ProductDetails /> {/* fast, in the shell */}
        <Suspense fallback={<ReviewsSkeleton />}>
          <Reviews /> {/* slow data: streamed later */}
        </Suspense>
      </body>
    </html>
  );
}
```

```text
What the browser receives over time:
 t=50ms   <html>...<header>...<product>...<div>Loading reviews…</div>   (shell)
 t=900ms  <div hidden id="S:0">...real reviews...</div><script>swap(S:0)</script>
```

:::concept What `onAllReady` is for
`onShellReady` fires when the shell is ready — best for users. `onAllReady` fires when
**everything**, including all Suspense content, is ready. Use it for crawlers or static
generation, where you want one complete HTML document instead of a stream (check the
user agent and call `pipe` in `onAllReady` instead).
:::

:::tip Error handling while streaming
If a component inside a Suspense boundary throws on the server, React streams the
boundary's **fallback** and lets the client try rendering it. If the client succeeds,
`onRecoverableError` fires (Chapter 4). If the **shell** fails, `onShellError` runs and
you send an error page. That's why important layout belongs in the shell and risky
widgets belong inside boundaries.
:::

## Hydration with `hydrateRoot`

:::eli10 Bringing a photo to life
SSR sends a photo of the page. Hydration turns the photo into a live video: React walks
over the existing HTML, matches it with its components and attaches event handlers.
:::

```jsx
// main.jsx — the client entry
import { hydrateRoot } from "react-dom/client";
import { App } from "./App.jsx";

hydrateRoot(document, <App url={window.location.pathname} />, {
  onRecoverableError(error, info) {
    reportToMonitoring(error, info.componentStack);
  },
});
```

`hydrateRoot` expects the HTML on the page to match **exactly** what the client's first
render produces. It reuses the existing DOM instead of recreating it.

:::warning createRoot on server HTML
Using `createRoot` instead of `hydrateRoot` on server-rendered HTML throws away the
server DOM and re-renders everything — you lose the benefit, get a flash, and lose
input the user typed before JS loaded.
:::

## Hydration mismatch errors and fixes

A mismatch happens when the server HTML differs from the client's first render. React
19 reports a single, clearer error with a diff of what differs. React then
client-renders up to the nearest Suspense boundary (slower, and it may flash).

Common causes and fixes:

| Cause | Example | Fix |
|---|---|---|
| Time/randomness | `Date.now()`, `Math.random()` in render | Compute on the server and pass as a prop, or set in an effect |
| Browser-only checks | `typeof window !== "undefined" ? A : B` in render | Render the same thing first; switch after mount |
| Locale/timezone | `date.toLocaleString()` differs between server and user | Format with a fixed locale/timezone, or render on the client after mount |
| Generated ids | `id={"id-" + counter++}` | `useId()` |
| Invalid HTML nesting | `<p><div/></p>`, `<a>` inside `<a>` | Fix the markup (the browser "repairs" it) |
| Different data | Client fetches newer data than the server used | Serialize server data into the page and reuse it |
| Browser extensions | Extensions inject attributes/elements | Usually harmless; React 19 tolerates many extension changes |

### Fix pattern 1: client-only values after mount

```jsx
function LocalTime({ iso }) {
  const [text, setText] = useState(null); // same on server and first client render
  useEffect(() => {
    setText(new Date(iso).toLocaleTimeString()); // user's locale and timezone
  }, [iso]);
  return <time dateTime={iso}>{text ?? "…"}</time>;
}
```

### Fix pattern 2: `useSyncExternalStore` with a server snapshot

```jsx
const subscribe = () => () => {};

function useIsClient() {
  return useSyncExternalStore(
    subscribe,
    () => true,  // client snapshot
    () => false  // server snapshot (also used during hydration)
  );
}

function ThemeIcon() {
  const isClient = useIsClient();
  if (!isClient) return <span className="icon-placeholder" />;
  return <Icon name={localStorage.getItem("theme") ?? "light"} />;
}
```

React uses the server snapshot during hydration, so the first client render matches,
then re-renders with the client value.

### Fix pattern 3: `suppressHydrationWarning` (narrow cases)

```jsx
<span suppressHydrationWarning>{new Date().getFullYear()}</span>
```

It silences the warning for **this element's text/attributes only** (one level deep). The
server value stays on screen until the next update. Use it for unavoidable tiny
differences like timestamps, never to hide real bugs.

:::tip Next.js specifics
In Next.js, `next/dynamic` with `{ ssr: false }` (inside a Client Component) renders a
component only in the browser. Theme libraries such as `next-themes` set
`suppressHydrationWarning` on `<html>` because they change its class before hydration to
avoid a flash.
:::

## Selective hydration

With streaming and Suspense, hydration is no longer "all or nothing":

- Each Suspense boundary hydrates **independently**, as soon as its HTML and the code it
  needs arrive.
- A slow boundary (a heavy comments widget) doesn't block the rest of the page from
  becoming interactive.
- If the user clicks inside a boundary that isn't hydrated yet, React **prioritizes**
  that boundary, hydrates it first, and replays the click (Chapter 7 explains the
  internals).

```jsx
<Layout>
  <NavBar />                          {/* hydrates first */}
  <Suspense fallback={<Spinner />}>
    <Comments />                      {/* hydrates independently */}
  </Suspense>
  <Suspense fallback={<Spinner />}>
    <RelatedProducts />               {/* can be hydrated first if the user clicks it */}
  </Suspense>
</Layout>
```

Combined with `lazy` (Chapter 3), the code for a boundary can arrive later without
blocking other parts.

## Partial pre-rendering (PPR): the idea

:::eli10 A printed form with blanks
A form letter is printed in advance with blank spaces for your name and today's date.
Printing it is instant; filling in the blanks happens when you ask for it. PPR prerenders
the page's static parts in advance and fills in the dynamic "blanks" per request.
:::

Most pages are **mostly static** with a few dynamic holes (cart count, user greeting,
personalized recommendations). PPR combines SSG and streaming SSR in **one response**:

1. At build time, render the **static shell** (with Suspense fallbacks where dynamic
   content goes) and cache it on the CDN.
2. On request, send the static shell **immediately** (fast TTFB like SSG).
3. In the same response, stream the dynamic parts as they render on the server.

```text
Response stream:
[static shell from cache: header, product info, skeleton for cart]  ← instant
[streamed: personalized cart badge HTML]                             ← ~200ms later
```

:::note Version notes
React 19.2 added the low-level building blocks to `react-dom` (APIs to prerender a
shell and later resume rendering the dynamic parts). In Next.js, PPR started as an
experimental flag in versions 14 and 15; in Next.js 16 it is part of the opt-in **Cache
Components** model (`cacheComponents: true`), where static content is prerendered and
`<Suspense>`-wrapped dynamic content streams at request time. Check your framework
version's docs before relying on it.
:::

## Strategies in Next.js App Router (overview)

In the App Router, each route is rendered on the server (Server Components, Chapter 11).
Whether it is **static** (prerendered) or **dynamic** (per request) depends on what it
uses:

```jsx
// Static (SSG): no request-specific data
export default async function AboutPage() {
  return <h1>About us</h1>;
}
```

```jsx
// SSG for many pages: prerender known params at build time
export async function generateStaticParams() {
  const posts = await getAllPostSlugs();
  return posts.map(slug => ({ slug }));
}

export default async function PostPage({ params }) {
  const { slug } = await params; // params is a Promise in Next.js 15+
  const post = await getPost(slug);
  return <Article post={post} />;
}
```

```jsx
// ISR (Next.js 15 style): regenerate at most every 60 seconds
export const revalidate = 60;

// Dynamic (SSR): reading cookies/headers makes the route render per request
import { cookies } from "next/headers";
export default async function Account() {
  const session = (await cookies()).get("session");
  // ...
}
```

Next.js 16's Cache Components model replaces many of these segment options with the
`"use cache"` directive and `cacheLife` — Chapter 11 covers caching and revalidation.

## SEO and choosing a strategy

:::eli10 A shop window
Search engines are like people walking past a shop window. If the window is empty
until someone inside builds the display (CSR), many walk by. SSR and SSG put the display
in the window from the start.
:::

- Google renders JavaScript, but rendering is deferred and costly; other crawlers and
  social-media link previews (Open Graph) often don't run JS at all. Pages that must be
  found or shared should send real HTML (SSR/SSG/ISR).
- Put titles, meta descriptions and Open Graph tags in the HTML. React 19 lets you render
  `<title>` and `<meta>` inside components and hoists them into `<head>`; Next.js has
  the `metadata` export / `generateMetadata`.
- Fast LCP and low CLS are ranking signals (Core Web Vitals).

Decision guide:

| Page | Strategy |
|---|---|
| Marketing, docs, blog | SSG (or ISR if content changes) |
| Product/catalog pages updated by a CMS | ISR with on-demand revalidation |
| Search results, personalized feed | SSR with streaming |
| Mostly static page with small personalized bits | PPR (where available) or SSG + client fetch for the bits |
| Admin dashboard behind login, no SEO needs | CSR (or SSR in a framework for faster first load) |

## Practice

:::question Q1. What's the main difference between SSR and SSG?
**Answer:** When the HTML is produced. SSR renders on the server for **every request**, so
it can be personalized and always current but costs server time per request (higher
TTFB). SSG renders **at build time** into static files served from a CDN: fastest, but
data is only as fresh as the last build.
:::

:::question Q2. How does ISR serve a page after its revalidate window has passed?
**Answer:** The first request after the window still gets the **cached (stale)** page
immediately; that request triggers regeneration in the background. Once the new page is
ready, it replaces the cached one for later requests. On-demand revalidation can trigger
regeneration right after content changes.
:::

:::question Q3. Why can an SSR page look ready but not respond to clicks?
**Answer:** The HTML is visible before the JavaScript has downloaded and hydration has
attached event handlers. Until hydration of that part finishes, clicks do nothing (or are
queued and replayed by React for Suspense boundaries). Heavy bundles make this gap
longer, hurting INP.
:::

:::question Q4. What do `onShellReady` and `onAllReady` mean in `renderToPipeableStream`?
**Answer:** `onShellReady` fires when everything outside Suspense boundaries (plus their
fallbacks) has rendered — you start streaming then. `onAllReady` fires when all content,
including suspended parts, is done — useful for crawlers and static generation where
you want complete HTML in one go.
:::

:::question Q5. Find the hydration bug.
```jsx
function Greeting() {
  const hour = new Date().getHours();
  return <p>{hour < 12 ? "Good morning" : "Good evening"}</p>;
}
```
**Answer:** The server and the browser may be in different timezones, or render at
different moments, so the text can differ, causing a mismatch. Fix: render a neutral
value first and compute the greeting in an effect after mount, or compute it on the
server from the user's timezone and pass it down.
:::

:::question Q6. What is selective hydration?
**Answer:** With streaming SSR and Suspense, each boundary hydrates independently as
soon as its code and HTML are ready, instead of the whole page hydrating at once. React
also hydrates boundaries the user interacts with first, and replays the interaction.
:::

:::question Q7. Explain partial pre-rendering in two sentences.
**Answer:** The static shell of a route is prerendered ahead of time and served instantly
from cache, with Suspense fallbacks where dynamic content goes. The dynamic parts are
rendered per request and streamed into the same response.
:::

:::exercise Make a hydration-safe "last seen" label
Write `LastSeen({ iso })` that shows "5 minutes ago" style text, without hydration
mismatches, and updates every minute.

**Solution**

```jsx
import { useEffect, useState } from "react";

const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

function relative(iso, now) {
  const minutes = Math.round((new Date(iso).getTime() - now) / 60_000);
  if (Math.abs(minutes) < 60) return rtf.format(minutes, "minute");
  return rtf.format(Math.round(minutes / 60), "hour");
}

export function LastSeen({ iso }) {
  const [now, setNow] = useState(null); // null on server and first client render

  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  return (
    <time dateTime={iso}>
      {now === null ? new Date(iso).toISOString().slice(0, 10) : relative(iso, now)}
    </time>
  );
}
```

Why it works: the first render on both server and client uses only `iso` (deterministic),
so hydration matches. The time-dependent text appears after mount and refreshes every
minute.
:::

:::exercise Stream a page with a slow section
Write `App` and a server handler where the header and article stream immediately and a
slow `Recommendations` component (which reads a promise with `use`) streams later.

**Solution**

```jsx
// App.jsx
import { Suspense, use } from "react";

function Recommendations({ promise }) {
  const items = use(promise); // suspends until the data resolves
  return <ul>{items.map(i => <li key={i.id}>{i.title}</li>)}</ul>;
}

export function App({ recsPromise }) {
  return (
    <html lang="en">
      <body>
        <header>My Blog</header>
        <article>Main article text…</article>
        <Suspense fallback={<p>Loading recommendations…</p>}>
          <Recommendations promise={recsPromise} />
        </Suspense>
        {/* real apps also pass the data to the client so hydration matches */}
      </body>
    </html>
  );
}

// server.jsx
app.get("/", (req, res) => {
  const recsPromise = getRecommendations(); // start early, don't await
  const { pipe } = renderToPipeableStream(<App recsPromise={recsPromise} />, {
    bootstrapScripts: ["/main.js"],
    onShellReady() {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      pipe(res);
    },
  });
});
```

Why it works: the promise starts before rendering, the shell (header, article, fallback)
streams at once, and React streams the recommendations HTML with a swap script when the
promise resolves. Frameworks like Next.js handle the client-side data transfer for you.
:::

:::exercise Choose strategies for an e-commerce site
For each page, choose CSR, SSR, SSG, ISR or PPR and justify: (a) home page with a
personalized "Hi, Sam" banner, (b) 50,000 product pages edited in a CMS, (c) search
results, (d) order-history page behind login, (e) terms of service.

**Solution**

```text
(a) PPR, or SSG/ISR + client-fetched greeting: page is static except the banner.
(b) ISR with on-demand revalidation: too many pages to rebuild each time; CMS webhook
    revalidates the edited product. Prerender the top sellers, generate the rest on
    first request.
(c) SSR with streaming: results depend on the query string, need SEO and fresh data.
(d) SSR in a framework or CSR: private, no SEO; SSR gives a faster first view.
(e) SSG: rarely changes, fastest from a CDN.
```

Why it works: the choice follows two questions — how fresh must the data be, and is it
the same for every visitor?
:::

:::remember
- CSR renders in the browser; SSR per request; SSG at build; ISR at build + background
  regeneration.
- SSR/SSG improve FCP/LCP and SEO; hydration cost still affects INP.
- Stream with `renderToPipeableStream`/`renderToReadableStream`: shell first, Suspense
  content later.
- Hydrate server HTML with `hydrateRoot`, never `createRoot`.
- Mismatches come from time, randomness, browser-only checks, locale, bad HTML nesting;
  fix with effects, `useSyncExternalStore` server snapshots, `useId`.
- Selective hydration hydrates boundaries independently and prioritizes interaction.
- PPR = static shell from cache + streamed dynamic holes (Next.js 16 Cache Components).
- Choose per page based on freshness and personalization.
:::
