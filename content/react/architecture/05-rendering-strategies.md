# Rendering Strategies

:::goals
- Explain CSR, SSR, SSG, ISR, streaming SSR, islands, React Server Components, edge rendering and partial prerendering in plain words
- Read a rendering timeline and see where TTFB, FCP, LCP and interactivity happen for each strategy
- Understand hydration, its cost, and the ways modern frameworks reduce it
- Compare strategies on speed, SEO, interactivity, freshness and infrastructure cost
- Choose a rendering strategy per page type, and mix strategies inside one app
:::

## The Big Question: Where and When Is HTML Made?

:::eli10 Four ways to get a sandwich
- **CSR**: You get an empty plate and a bag of ingredients. You make the sandwich yourself at the table. Slow to start eating, but you can change it however you like.
- **SSR**: The kitchen makes your sandwich fresh when you order. You wait a bit for the kitchen, but it arrives ready to eat.
- **SSG**: Sandwiches were made this morning and are waiting in the fridge. Super fast, but everybody gets the same one, and it might not be today's special.
- **ISR**: Fridge sandwiches, but the kitchen quietly makes a fresh batch every so often, so they never get too old.
:::

Every rendering strategy answers two questions:

1. **Where** is the HTML produced? In the browser, on a server, at a CDN edge, or on a build machine?
2. **When** is it produced? At build time, at request time, or after JavaScript runs in the browser?

The answers decide how fast users see content, how search engines see your page, how fresh the data is, and what your hosting bill looks like.

### Metrics you'll see in this chapter

| Metric | Meaning | Good target |
|---|---|---|
| TTFB | Time to First Byte — server starts answering | < 0.8 s |
| FCP | First Contentful Paint — anything visible | < 1.8 s |
| LCP | Largest Contentful Paint — main content visible | < 2.5 s |
| TTI (informal) | Page reliably responds to input | As low as possible |
| INP | Interaction to Next Paint — responsiveness over the whole visit | < 200 ms |

LCP, INP and CLS are the Core Web Vitals (Chapter 12). TTI is no longer a Lighthouse metric, but "when does it become interactive?" is still the right question for hydration.

## Client-Side Rendering (CSR)

The server sends an almost empty HTML file plus a JavaScript bundle. The browser downloads and runs the JS, which fetches data and builds the DOM. This is a classic Vite + React single-page app (SPA).

```html
<!-- index.html served for every route -->
<!doctype html>
<html>
  <head><script type="module" src="/assets/index-a1b2c3.js"></script></head>
  <body><div id="root"></div></body>
</html>
```

```mermaid
sequenceDiagram
  participant B as Browser
  participant CDN as CDN
  participant API as API
  B->>CDN: GET /products
  CDN-->>B: empty HTML shell
  B->>CDN: GET app.js
  CDN-->>B: JS bundle
  Note over B: parse and run JS, render spinner
  B->>API: GET /api/products
  API-->>B: JSON
  Note over B: render content: FCP and LCP happen late
```

**Strengths:** simple static hosting (any CDN), cheap, fast navigation after the first load, great for app-like UIs behind login.

**Weaknesses:** slow first paint on slow devices (the "white screen"), LCP waits for JS **and** data, SEO depends on crawlers running JS, large bundles hurt low-end phones.

:::tip CSR is still a great choice
Dashboards, admin tools, internal apps and anything behind a login don't need SEO and are used repeatedly (warm cache). A well-split CSR app with good caching is simple and fast enough. Don't add a server just because it's fashionable.
:::

## Server-Side Rendering (SSR)

On each request, the server runs React, fetches data, and sends **complete HTML**. The browser shows it right away. Then the JS bundle loads and **hydrates** the page — React attaches event handlers to the existing HTML so it becomes interactive.

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as Node server
  participant API as API
  B->>S: GET /products
  S->>API: fetch data
  API-->>S: JSON
  Note over S: renderToString or stream
  S-->>B: full HTML: FCP and LCP early
  B->>S: GET app.js
  S-->>B: JS bundle
  Note over B: hydrate: page becomes interactive
```

**Strengths:** fast FCP/LCP, great SEO and link previews, data is fresh per request, works on slow devices for first view.

**Weaknesses:** TTFB includes data fetching (a slow API means a slow page), needs servers that scale with traffic, "uncanny valley" between seeing the page and being able to use it, hydration costs CPU.

### Hydration in plain words

:::eli10 Hydration is bringing a statue to life
SSR sends a perfect statue of your page — it looks real, but you can't talk to it. Hydration is the magic that brings the statue to life: React walks over the statue, matches it with its own picture of the page, and connects all the buttons. Until the magic reaches a button, clicking it does nothing.
:::

```tsx
// Client entry for SSR
import { hydrateRoot } from "react-dom/client";
import App from "./App";

hydrateRoot(document.getElementById("root")!, <App />);
```

:::concept What hydration really costs
Hydration means the browser downloads the code for **every** component on the page, runs it to rebuild the virtual tree, and compares it with the server HTML. So SSR pages ship the same JS as CSR pages, plus the HTML. The work is "double": render on server, render again on client.

If the client render produces different output (dates, `Math.random()`, `window` checks, locale formatting), React reports a **hydration mismatch** and may re-render that part on the client. React 19 gives much better mismatch error messages (a diff of what differed).

Ways to reduce hydration cost: **selective hydration** with Suspense (React 18+ hydrates parts independently and prioritises what the user interacts with), **islands** (hydrate only interactive parts), and **Server Components** (components that never hydrate at all).
:::

:::warning Classic hydration mismatch
```tsx
// Server renders one time, client renders another → mismatch
<p>Rendered at {new Date().toLocaleTimeString()}</p>
```
Fix: render time-dependent values only on the client (in an effect, or with `suppressHydrationWarning` for a single text node where a difference is expected, like a timestamp), or pass the server's value down as data.
:::

## Static Site Generation (SSG)

Pages are rendered to HTML **at build time** and served as static files from a CDN. No server work per request.

```text
build:  React + data  →  /blog/hello/index.html, /blog/world/index.html ...
request: CDN returns the prebuilt file (TTFB is tiny)
```

**Strengths:** fastest TTFB and LCP, cheapest to host, very reliable (no server to crash), excellent SEO.

**Weaknesses:** data is only as fresh as the last build; builds get slow with many pages (100,000 product pages); not for personalised content.

**Good for:** marketing pages, docs, blogs, landing pages.

```tsx
// Next.js App Router: a page with no dynamic data is static by default
// app/about/page.tsx
export default function About() {
  return <h1>About us</h1>;
}

// Dynamic segments prerendered at build time
// app/blog/[slug]/page.tsx
export async function generateStaticParams() {
  const posts = await getAllPosts();
  return posts.map((p) => ({ slug: p.slug }));
}
```

## Incremental Static Regeneration (ISR)

ISR is SSG with a refresh timer or on-demand refresh. A page is served from cache; after it expires, the **next** request still gets the old page (stale-while-revalidate), while a fresh version is rendered in the background for later visitors.

```tsx
// Next.js App Router: regenerate at most every 5 minutes
export const revalidate = 300;

export default async function ProductPage(
  { params }: { params: Promise<{ id: string }> },   // params is async in Next 15+
) {
  const { id } = await params;
  const product = await getProduct(id);
  return <ProductView product={product} />;
}
```

On-demand revalidation when content changes (for example from a CMS webhook):

```ts
// app/api/revalidate/route.ts
import { revalidatePath, revalidateTag } from "next/cache";

export async function POST(req: Request) {
  const { secret, productId } = await req.json();
  if (secret !== process.env.REVALIDATE_SECRET) {
    return new Response("Unauthorized", { status: 401 });
  }
  revalidatePath(`/products/${productId}`);
  revalidateTag("products");    // any fetch tagged "products" is refreshed
  return Response.json({ revalidated: true });
}
```

:::note Next.js versions and caching
Next.js 15 changed defaults: `fetch` requests and GET route handlers are **no longer cached by default** — you opt in. Next.js 16 introduces **Cache Components** with the `"use cache"` directive and `cacheLife`/`cacheTag` as the main caching model, building on Partial Prerendering. The ISR idea is the same; the APIs vary by version, so check the docs for the version you run.
:::

**Good for:** e-commerce product pages, news articles, large content sites where a few minutes of staleness is fine.

## Streaming SSR

:::eli10 A restaurant that serves course by course
A slow restaurant waits until every dish is ready before bringing anything. A smart one brings bread and salad right away, and the main course when it's done. Streaming SSR sends the fast parts of the page first and fills in slow parts as they finish.
:::

Classic SSR (`renderToString`) waits for **all** data before sending any HTML. Streaming SSR (React 18+) sends the HTML shell immediately and streams the rest as each Suspense boundary's data resolves. React inserts the late HTML into the right place with a tiny inline script.

```tsx
// The shell renders immediately; Reviews streams in later
export default function ProductPage() {
  return (
    <Layout>
      <ProductDetails />                       {/* fast data */}
      <Suspense fallback={<ReviewsSkeleton />}>
        <Reviews />                            {/* slow API */}
      </Suspense>
    </Layout>
  );
}
```

```ts
// Low-level Node example (frameworks do this for you)
import { renderToPipeableStream } from "react-dom/server";

app.get("*", (req, res) => {
  const { pipe } = renderToPipeableStream(<App url={req.url} />, {
    bootstrapScripts: ["/assets/client.js"],
    onShellReady() {
      res.setHeader("Content-Type", "text/html");
      pipe(res);                           // start streaming the shell now
    },
    onShellError() {
      res.statusCode = 500;
      res.send("<h1>Something went wrong</h1>");
    },
  });
});
```

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as Server
  B->>S: GET /product/42
  S-->>B: chunk 1: shell, header, product details
  Note over B: FCP and LCP early
  S-->>B: chunk 2: reviews HTML and inline swap script
  Note over B: reviews appear, then hydrate
```

**Benefits:** TTFB is no longer blocked by the slowest API; users see content progressively; with **selective hydration**, React hydrates the parts that are ready and prioritises the part the user clicks.

:::warning Streaming gotchas
Once the first byte is sent, you can't change the HTTP status code or headers. Decide on redirects and 404s **before** the shell (Next.js handles `notFound()` and `redirect()` thrown during the shell). Some proxies and CDNs buffer responses, which silently disables streaming — check your infrastructure. Crawlers receive the full streamed HTML, so SEO is fine.
:::

## Islands Architecture

:::eli10 Islands in a sea
Picture a page as a calm sea of plain text and pictures that never moves. Here and there are small islands with things you can play with — a search box, an image carousel, a "buy" button. Only the islands need batteries (JavaScript). The sea is just paper.
:::

In islands architecture, the page is mostly **static HTML** with zero JavaScript. Only interactive components ("islands") ship and hydrate JS, each independently. **Astro** made this popular; Fresh (Deno) and Eleventy's `is-land` use it too.

```text
---
// src/pages/product.astro (Astro)
import Header from "../components/Header.astro";       // static, 0 KB JS
import Gallery from "../components/Gallery.tsx";       // React island
import AddToCart from "../components/AddToCart.tsx";   // React island
const product = await fetch("https://api.example.com/p/42").then(r => r.json());
---
<Header />
<h1>{product.title}</h1>
<p>{product.description}</p>
<Gallery client:visible images={product.images} />
<AddToCart client:load productId={product.id} />
```

Astro's `client:*` directives control **when** each island hydrates: `client:load` (immediately), `client:idle` (when the browser is idle), `client:visible` (when scrolled into view), `client:media` (on a media query), `client:only` (skip SSR).

**Strengths:** tiny JS for content sites, excellent LCP and INP, each island can even use a different framework.

**Weaknesses:** sharing state between islands needs extra tools (nano stores, custom events); not suited to highly interactive apps where most of the page is interactive.

:::concept Islands vs Server Components
Both aim to send less JavaScript. Islands start from "everything is static; opt in to interactivity per island". React Server Components start from "everything is React; components are server-only by default, and `'use client'` marks the interactive ones". RSC keeps one React tree, one router and shared layouts across navigations; islands keep pages mostly independent (Astro adds view transitions and server islands for dynamic bits).
:::

## React Server Components (RSC)

:::eli10 The chef and the waiter
Some work is best done in the kitchen: chopping, cooking, reading the recipe book. The waiter just carries the finished plate to the table and helps you with things at the table, like pouring water. Server Components are the kitchen work — done on the server, never sent to your table. Client Components are the waiter — they're at your table because they need to respond to you.
:::

RSC (stable in React 19, used by Next.js App Router and other frameworks) splits components into:

- **Server Components** (default): run only on the server (at build or request time). They can be `async`, read databases and files directly, and their code **never ships to the browser**.
- **Client Components** (marked with `'use client'` at the top of the file): run on the server for SSR **and** in the browser; can use state, effects and event handlers.

```tsx
// app/products/[id]/page.tsx — Server Component (no directive)
import { db } from "@/server/db";
import { AddToCartButton } from "./AddToCartButton";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const product = await db.product.findUnique({ where: { id } }); // direct DB access
  return (
    <article>
      <h1>{product.title}</h1>
      <Markdown source={product.description} />  {/* heavy lib stays on server */}
      <AddToCartButton productId={product.id} />
    </article>
  );
}
```

```tsx
// app/products/[id]/AddToCartButton.tsx — Client Component
"use client";
import { useState } from "react";

export function AddToCartButton({ productId }: { productId: string }) {
  const [adding, setAdding] = useState(false);
  return (
    <button disabled={adding} onClick={async () => {
      setAdding(true);
      await addToCart(productId);   // could be a Server Function
      setAdding(false);
    }}>
      Add to cart
    </button>
  );
}
```

```mermaid
flowchart TD
  P["Page: server"] --> H["Header: server"]
  P --> D["Product details: server"]
  P --> R["Reviews: server, inside Suspense"]
  D --> MD["Markdown renderer: server, 0 KB to client"]
  D --> BTN["AddToCartButton: client"]
  H --> SEARCH["SearchBox: client"]
```

How it renders: the server produces an **RSC payload** (a serialised tree describing server-rendered output plus references to client components) and, for the first load, HTML via SSR. The browser hydrates only the client components. On navigation, the router fetches just the RSC payload for the new route — no full page reload — and React merges it while keeping client state.

:::warning RSC rules that trip people up
- Props from server to client components must be **serialisable** (no functions, except Server Functions marked `'use server'`; no class instances).
- `'use client'` marks a **boundary**: everything imported by that file becomes client code too. Put the directive as low in the tree as possible.
- A Client Component can't import a Server Component, but it **can** receive one as `children` or another prop from a server parent.
- Server-only secrets must stay in server modules; use the `server-only` package to make an accidental client import fail the build.

The Advanced React volume covers RSC and Server Functions in depth.
:::

## Edge Rendering

:::eli10 Mini kitchens in every neighbourhood
Instead of one big kitchen in the city centre, you open little kitchens in every neighbourhood. Your sandwich is made a few streets away, so it arrives faster. But a little kitchen has a small fridge — it can't hold every ingredient.
:::

Edge rendering runs your server code on **CDN points of presence** close to users (Cloudflare Workers, Vercel Edge/Functions, Netlify Edge, Deno Deploy, Fastly Compute), instead of one central region.

**Strengths:** low latency to the user, scales automatically, good for personalisation at the edge (A/B tests, geolocation, auth checks, redirects).

**Weaknesses:**

- Restricted runtimes (Web APIs only, limited Node APIs, size and CPU-time limits — though support keeps widening).
- **Data is usually far away.** If your database is in one region, an edge function in Sydney calling a database in Virginia is **slower** than rendering in Virginia. Edge rendering helps most when data is cached or replicated at the edge.

:::tip Edge for logic, region for data-heavy rendering
A common pattern: use edge middleware for cheap decisions (redirects, auth gate, picking an A/B variant, geolocated locale) and render data-heavy pages in a region close to the database. Vercel, for example, moved its default from "edge runtime" toward regional Node functions with optimised cold starts for this reason.
:::

## Partial Prerendering (PPR)

:::eli10 A printed form with blanks
Think of a printed form where most text is already printed, and only a few blanks get filled in by hand for each person. Partial prerendering prints the common parts ahead of time, sends them instantly, then fills in the personal blanks as soon as they're ready.
:::

PPR combines static and dynamic rendering **in one response**. At build time, the framework prerenders a static shell of the route. Dynamic parts (anything reading cookies, headers, uncached data) are wrapped in Suspense and leave "holes". At request time, the CDN sends the static shell instantly, and the server streams the dynamic holes into the same response.

```tsx
// Static shell: header, product info (cached). Dynamic hole: personalised cart.
export default function Page() {
  return (
    <>
      <Header />
      <ProductInfo />                 {/* cached/static */}
      <Suspense fallback={<CartSkeleton />}>
        <UserCart />                  {/* reads cookies → dynamic */}
      </Suspense>
    </>
  );
}
```

```mermaid
sequenceDiagram
  participant B as Browser
  participant E as Edge or CDN
  participant S as Server
  B->>E: GET /product/42
  E-->>B: prerendered static shell, instant
  E->>S: render dynamic holes
  S-->>B: streamed cart HTML into same response
```

:::note Status of PPR
In Next.js 14 and 15, PPR was experimental (`experimental.ppr`, with `incremental` per-route opt-in in 15). In Next.js 16 the model is exposed through **Cache Components** (`cacheComponents: true`, `"use cache"`), which make "static shell + dynamic holes" the default way routes render. The concept is stable; the flags depend on your version.
:::

## Comparing the Strategies

| Strategy | TTFB | FCP / LCP | Interactivity | SEO | Infra cost |
|---|---|---|---|---|---|
| CSR | Very fast | Slow (after JS + data) | After JS loads | Weaker | Very low |
| SSR | Slower (waits for data) | Fast | After hydration | Strong | High |
| Streaming SSR | Fast | Fast, progressive | Selective hydration | Strong | High |
| SSG | Very fast | Very fast | After hydration | Strong | Very low |
| ISR | Very fast (cache hit) | Very fast | After hydration | Strong | Low |
| Islands | Very fast | Very fast | Only islands, quickly | Strong | Low |
| RSC | Depends (static or dynamic) | Fast | Only client parts | Strong | Medium–high |
| Edge SSR | Fast near users | Fast if data is near | After hydration | Strong | Medium |
| PPR | Very fast (static shell) | Fast | Selective | Strong | Medium |

And the freshness dimension:

| Strategy | Data freshness | Personalised? |
|---|---|---|
| CSR | Live (fetched in browser) | Yes |
| SSR / Streaming | Live per request | Yes |
| SSG | As of last build | No (or client-side only) |
| ISR | Within revalidate window | No (or client-side only) |
| PPR | Static shell cached, holes live | Yes, in holes |

## Choosing per Page Type

:::eli10 Different shoes for different trips
You don't wear football boots to a wedding or flip-flops on a mountain. Each page of your app is a different trip. Pick the rendering "shoes" per page, not one pair for the whole site.
:::

Modern frameworks (Next.js, Remix/React Router 7 framework mode, Astro, TanStack Start) let you choose **per route**. A typical e-commerce site:

| Page | Strategy | Why |
|---|---|---|
| Home, campaign landing | SSG or ISR | Same for everyone, needs speed and SEO |
| Product detail | ISR or PPR (stock/price as dynamic hole) | SEO, mostly static, some live bits |
| Search results | Streaming SSR or RSC | SEO, depends on query, can be cached briefly |
| Cart, checkout | SSR or CSR, no caching | Personal, must be exact |
| Account dashboard | CSR or RSC with client islands | Behind login, app-like |
| Blog, docs | SSG (or Astro islands) | Content, rarely changes |
| Admin tools | CSR SPA | No SEO, heavy interactivity |

```mermaid
flowchart TD
  A["Does the page need SEO or link previews?"] -->|"no"| CSR["CSR or RSC behind login"]
  A -->|"yes"| B["Is it the same for every visitor?"]
  B -->|"yes"| C["How often does it change?"]
  C -->|"rarely"| SSG["SSG"]
  C -->|"minutes to hours"| ISR["ISR or cached RSC"]
  B -->|"no, personalised"| D["Is most of it static?"]
  D -->|"yes"| PPR["PPR: static shell plus dynamic holes"]
  D -->|"no"| SSR["Streaming SSR or dynamic RSC"]
```

:::tip Questions to ask before choosing
1. Who sees this page — anonymous visitors from search, or logged-in users?
2. How fresh must the data be — seconds, minutes, days?
3. Is the content personalised?
4. How interactive is it?
5. What devices and networks do the users have?
6. What can your team operate — static hosting only, or Node servers/edge?
:::

:::warning SSR is not automatically faster
SSR moves work to the server; it doesn't remove it. If your API takes 2 seconds, SSR makes TTFB 2 seconds (unless you stream). If your page ships 800 KB of JS, hydration still blocks interactivity. Measure with real users before and after any rendering migration.
:::

## Practice

:::question Q1. What's the difference between SSR and SSG in terms of when HTML is created?
**Answer:** SSR creates HTML on the server **for each request**, so data is fresh and can be personalised, but each request costs server time. SSG creates HTML **once at build time**, so it's served instantly from a CDN but is only as fresh as the last build and can't be personalised server-side.
:::

:::question Q2. What is hydration and why can it be expensive?
**Answer:** Hydration is React attaching event handlers and state to server-rendered HTML by re-running the component tree in the browser and matching it to the existing DOM. It's expensive because the browser must download and execute the JS for every component on the page — the same work as CSR — before those parts become interactive.
:::

:::question Q3. How does ISR serve fresh-ish data without a rebuild?
**Answer:** It caches the generated page and uses stale-while-revalidate: after the revalidate window expires, the next request still gets the cached page, while the framework regenerates the page in the background. Later requests get the new version. On-demand revalidation (`revalidatePath`, `revalidateTag`) can refresh pages immediately when content changes.
:::

:::question Q4. Why can't you change the HTTP status code after streaming starts, and how do frameworks handle 404s?
**Answer:** The status line and headers are the first bytes of the response; once the shell is flushed, they're already sent. Frameworks decide redirects and not-found during the shell render (for example, Next.js `notFound()` or `redirect()` before the first Suspense boundary resolves) so the status is set before streaming begins.
:::

:::question Q5. What's the main difference between islands architecture and React Server Components?
**Answer:** Islands default to static HTML and opt in to interactivity per island, each hydrated independently, often with page-level navigation. RSC defaults to server-only React components inside one React tree; `'use client'` marks interactive components. RSC keeps a shared router, layouts and client state across navigations, while islands are simpler and lighter for content sites.
:::

:::question Q6. When can edge rendering make a page slower?
**Answer:** When the page needs data from a database or API in a single far-away region. The edge function is near the user but must make one or more long round trips to the data, so total time can exceed rendering in the data's region. Edge helps when data is cached or replicated at the edge, or for lightweight logic like redirects and A/B assignment.
:::

:::question Q7. What will happen with this Server Component, and how do you fix it?
```tsx
// app/page.tsx (Server Component)
import { useState } from "react";
export default function Page() {
  const [n, setN] = useState(0);
  return <button onClick={() => setN(n + 1)}>{n}</button>;
}
```
**Answer:** It fails: Server Components can't use state, effects or event handlers. The build reports that `useState` only works in Client Components. Fix: move the button into its own file starting with `"use client"` and render it from the server page. Keep the page itself a Server Component.
:::

:::question Q8. Pick a rendering strategy for each: a public docs site, a bank's account overview, a news homepage updated every few minutes, a product page with live stock.
**Answer:** Docs → SSG (or Astro islands). Bank overview → CSR or dynamic SSR/RSC behind login, never cached in shared caches. News homepage → ISR with a short revalidate window (or on-demand revalidation from the CMS). Product page → ISR or PPR with the stock/price rendered as a dynamic Suspense hole.
:::

:::exercise Fix a hydration mismatch
This component causes a hydration mismatch. Explain why and fix it so the server and the first client render match, then show the local time after hydration.

```tsx
export function Greeting() {
  const hour = new Date().getHours();
  return <p>{hour < 12 ? "Good morning" : "Good afternoon"}</p>;
}
```

**Solution**

The server's clock and time zone differ from the user's, so server HTML and the first client render can disagree.

```tsx
"use client";
import { useEffect, useState } from "react";

export function Greeting() {
  const [greeting, setGreeting] = useState<string | null>(null);

  useEffect(() => {
    const hour = new Date().getHours();
    setGreeting(hour < 12 ? "Good morning" : "Good afternoon");
  }, []);

  // Same output on server and first client render
  return <p>{greeting ?? "Hello"}</p>;
}
```

Why it works: the first render on both sides prints "Hello"; after hydration, the effect runs only in the browser with the user's local time. For many components, `useSyncExternalStore` with a `getServerSnapshot` is another clean way to give the server a stable value.
:::

:::exercise Streaming a slow section
A product page has fast product data and a slow recommendations API (3 s). Using React 19 and Next.js App Router conventions, structure the page so the product shows immediately and recommendations stream in with a skeleton.

**Solution**

```tsx
// app/products/[id]/page.tsx
import { Suspense } from "react";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const product = await getProduct(id);            // fast, awaited for the shell
  return (
    <main>
      <ProductView product={product} />
      <Suspense fallback={<RecommendationsSkeleton />}>
        <Recommendations productId={id} />
      </Suspense>
    </main>
  );
}

async function Recommendations({ productId }: { productId: string }) {
  const items = await getRecommendations(productId); // slow, streams later
  return (
    <ul>
      {items.map((i) => <li key={i.id}>{i.title}</li>)}
    </ul>
  );
}
```

Why it works: the shell (product) is flushed as soon as `getProduct` resolves; the `Recommendations` server component suspends while awaiting, so its fallback is sent first and the real HTML streams in when ready. Start slow fetches early (or in parallel) so the shell doesn't wait for them.
:::

:::exercise Rendering plan for a SaaS product
A SaaS company has: marketing site (30 pages), pricing page with geo-based currency, blog (2,000 posts), logged-in app (dashboards, settings), and public status page updated every minute. Write a rendering plan with one-line reasons.

**Solution**

```text
Marketing pages   SSG                 Same for all, SEO, cheapest, fastest
Pricing           SSG + edge middleware picking currency by country,
                  or PPR with a dynamic price hole
Blog              SSG with on-demand revalidation from the CMS webhook
                  (or ISR); consider Astro if it's a separate site
Logged-in app     CSR SPA or RSC with client islands; no SEO needed,
                  heavy interactivity; never shared-cache personal data
Status page       ISR with revalidate = 60 s, or SSG shell + client polling
                  of a small JSON endpoint for live status
```

Why it works: each route gets the cheapest strategy that meets its SEO, freshness and personalisation needs; dynamic behaviour is pushed to small parts (edge decision, dynamic hole, client polling) instead of making whole pages dynamic.
:::

:::remember
- Rendering strategy = where (browser, server, edge, build machine) and when (build, request, after JS) HTML is created.
- CSR is simple and cheap, great behind login, but slow first paint and weaker SEO.
- SSR gives fast first paint and SEO, costs servers, and still needs hydration before interaction.
- SSG is fastest and cheapest for content that's the same for everyone; ISR adds background refresh and on-demand revalidation.
- Streaming SSR sends the shell first and streams Suspense boundaries; decide status codes before streaming.
- Islands ship JS only for interactive parts; RSC keeps server-only components out of the bundle within one React tree.
- Edge rendering is fast only when data is near the edge; use it for light logic, render data-heavy pages near the data.
- PPR serves a static shell instantly and streams dynamic holes in the same response (Cache Components in Next.js 16).
- Choose per route based on SEO needs, freshness, personalisation, interactivity, devices and what your team can operate — then measure.
:::
