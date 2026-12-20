# Code Splitting, lazy & Suspense

:::goals
- Explain what a bundle is and why one giant bundle makes apps slow to start
- Use dynamic `import()` to split code at runtime
- Lazy-load components with `React.lazy` and show fallbacks with `<Suspense>`
- Choose between route-based and component-based splitting
- Preload chunks before the user needs them
- Place Suspense boundaries well, nest them, and avoid loading waterfalls
- Lazy-load named exports and handle chunk-loading failures
:::

## Bundles and why we split them

:::eli10 Don't carry the whole library to read one book
When you visit the library, you don't carry every book home. You take the one you want
now, and come back for others later. A web app that ships all its code in one file makes
the visitor carry every book before reading page one.
:::

A **bundler** (Vite, webpack, Turbopack, Rspack) follows your `import` statements and
combines your code and libraries into JavaScript files called **bundles** or **chunks**.
Before a React app can show anything interactive, the browser must:

1. **Download** the JavaScript (network cost, worse on mobile).
2. **Parse and compile** it (CPU cost, much worse on cheap phones).
3. **Execute** it (run modules, render React).

If the admin panel, chart library and rich-text editor are all in the main bundle,
every visitor pays for them on the login page.

**Code splitting** cuts the app into several chunks that load **on demand**.

```text
Before:  main.js (1.8 MB)  -> everything

After:   main.js (220 KB)          -> shell, routing, home page
         dashboard-[hash].js (300 KB)  -> loaded when /dashboard opens
         editor-[hash].js (450 KB)     -> loaded when the editor opens
         charts-[hash].js (380 KB)     -> loaded when a chart is shown
```

:::tip See what's inside your bundle
Use `rollup-plugin-visualizer` (Vite) or `webpack-bundle-analyzer` to get a treemap of
your bundle. Huge surprises (a whole icon library, `moment` locales, a duplicated
lodash) are common and often easier wins than splitting.
:::

## Dynamic `import()`

:::eli10 Ordering a pizza only when you are hungry
A normal `import` is like cooking all your meals on Monday morning. A dynamic
`import()` is ordering a pizza at the moment you are hungry: it arrives a bit later,
but you didn't spend Monday cooking.
:::

A static `import` is resolved at build time and lands in the same chunk. The **dynamic**
`import()` expression returns a **Promise** of the module and tells the bundler "make
this a separate chunk".

```js
// Static: always in the main bundle
import { formatDate } from "./date-utils.js";

// Dynamic: separate chunk, loaded when this line runs
async function exportReport(rows) {
  const { utils, writeFile } = await import("xlsx");
  const sheet = utils.json_to_sheet(rows);
  const book = utils.book_new();
  utils.book_append_sheet(book, sheet, "Report");
  writeFile(book, "report.xlsx");
}
```

The huge spreadsheet library is only downloaded when someone clicks "Export". The
browser caches the chunk, so the second click is instant.

:::concept How bundlers handle `import()`
When the bundler sees `import("./x")` with a string it can analyse, it emits `x` and
its unique dependencies as a separate file with a content hash (`x-3fa9c.js`). At
runtime the call injects a `<script type="module">` (or uses native ES module loading)
and resolves the promise when the module has executed. Each module is cached in the
module registry, so repeated `import()` calls return the same module instance.
:::

## `React.lazy` + `<Suspense>`

:::eli10 A placeholder seat at the cinema
Your friend is coming late, so you put a jacket on their seat. Everyone knows the seat
is taken. When your friend arrives, the jacket comes off. `Suspense` puts the "jacket"
(fallback) on the screen until the lazy component arrives.
:::

```jsx
import { lazy, Suspense, useState } from "react";

// The import runs only the first time <Chart> renders
const Chart = lazy(() => import("./Chart.jsx"));

export function Report() {
  const [show, setShow] = useState(false);
  return (
    <>
      <button onClick={() => setShow(true)}>Show chart</button>
      {show && (
        <Suspense fallback={<p>Loading chart…</p>}>
          <Chart />
        </Suspense>
      )}
    </>
  );
}
```

Rules for `lazy`:

- Its argument is a function that returns a promise of a module with a **default
  export** that is a component.
- Call `lazy` at **module top level**, never inside a component. Calling it during
  render creates a new lazy type each time, which resets state and reloads.
- A lazy component must be rendered inside a `<Suspense>` boundary somewhere above it.

:::concept What happens under the hood
The first time React renders a lazy component, it calls the loader function and gets a
promise. Because the code is not ready, the component **suspends**: React stops rendering
that subtree and shows the nearest `<Suspense>` boundary's fallback. When the promise
resolves, React retries the render, and the lazy type now resolves to the real component
synchronously. Chapter 7 shows how Suspense works inside the Fiber work loop.
:::

## Route-based splitting

:::eli10 One backpack per school day
Instead of packing books for every subject, pack only Monday's books on Monday. Each
page (route) gets its own small backpack.
:::

Routes are the natural split points: users rarely need every page in one visit. With
React Router 7 (data/declarative mode):

```jsx
import { lazy, Suspense } from "react";
import { createBrowserRouter, RouterProvider, Outlet } from "react-router";

const Home = lazy(() => import("./pages/Home.jsx"));
const Dashboard = lazy(() => import("./pages/Dashboard.jsx"));
const Settings = lazy(() => import("./pages/Settings.jsx"));

function RootLayout() {
  return (
    <>
      <NavBar /> {/* stays visible while pages load */}
      <Suspense fallback={<PageSpinner />}>
        <Outlet />
      </Suspense>
    </>
  );
}

const router = createBrowserRouter([
  {
    path: "/",
    element: <RootLayout />,
    children: [
      { index: true, element: <Home /> },
      { path: "dashboard", element: <Dashboard /> },
      { path: "settings", element: <Settings /> },
    ],
  },
]);

export function App() {
  return <RouterProvider router={router} />;
}
```

React Router also offers a route-level `lazy` property that loads the component **and**
its loader in parallel:

```jsx
const router = createBrowserRouter([
  {
    path: "/reports",
    lazy: async () => {
      const mod = await import("./pages/Reports.jsx");
      return { Component: mod.default, loader: mod.loader };
    },
  },
]);
```

:::note Frameworks do this for you
Next.js (App Router and Pages Router) and React Router framework mode split every route
automatically. You only add manual `lazy` for heavy components **inside** a page. In
Next.js, use `next/dynamic` (which wraps `lazy` and supports `ssr: false` in Client
Components).
:::

## Component-based splitting

Split anything heavy that is **not needed for the first paint**:

- Modals and drawers (open on click)
- Rich-text / code editors, maps, charts, video players
- Below-the-fold sections
- Admin-only or feature-flagged features
- Rarely used tabs

```jsx
const EmojiPicker = lazy(() => import("./EmojiPicker.jsx"));

function Composer() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(o => !o)}>Emoji</button>
      {open && (
        <Suspense fallback={<span className="spinner" aria-label="Loading" />}>
          <EmojiPicker />
        </Suspense>
      )}
    </>
  );
}
```

:::warning Don't over-split
Each chunk is an extra network request with its own latency. Splitting a 5 KB button
saves nothing and adds a spinner. Split big, rarely-needed things. A good rule: chunks
below roughly 20–30 KB (compressed) are usually not worth a separate request.
:::

## Preloading: start the download early

:::eli10 Warm up the car before you leave
If you know you'll drive in 5 minutes, start the engine now. When you hop in, it's
ready. Preloading starts downloading code when it becomes **likely** you need it.
:::

Because `import()` is cached, calling it early "warms" the chunk:

```jsx
const loadSettings = () => import("./pages/Settings.jsx");
const Settings = lazy(loadSettings);

function NavLinkSettings() {
  return (
    <Link
      to="/settings"
      onMouseEnter={loadSettings} // hover: user is probably going to click
      onFocus={loadSettings}      // keyboard users too
    >
      Settings
    </Link>
  );
}
```

Other good preload moments:

- After the main page has loaded and the browser is idle
  (`requestIdleCallback(() => loadSettings())`).
- When a component that will soon open a modal mounts.
- Based on analytics ("80% of users go to Dashboard after Login").

Frameworks help: React Router's `<Link prefetch="intent">` (framework mode) and
Next.js `<Link>` prefetch routes automatically in production.

:::concept Preloading resources with React 19 APIs
React 19 added resource hints in `react-dom`: `preload(href, { as })`,
`preinit(href, { as: "script" })`, `prefetchDNS(href)` and `preconnect(href)`. They insert
the right `<link>` tags (deduplicated) even from inside components. They are mostly
useful for frameworks and for preloading fonts, stylesheets and known script URLs.
:::

## Suspense boundaries: where to put them

:::eli10 Curtains on a stage
A Suspense boundary is a curtain. Everything behind one curtain appears together when
all of it is ready. One curtain for the whole stage means the audience waits for the
slowest actor. A curtain per scene lets fast scenes start early.
:::

A boundary decides **what is replaced by the fallback** while something inside is not
ready. Everything inside one boundary is revealed together.

```jsx
// One boundary: whole page waits for the slowest part
<Suspense fallback={<PageSkeleton />}>
  <Header />
  <Feed />       {/* slow */}
  <Sidebar />    {/* fast */}
</Suspense>
```

```jsx
// Granular boundaries: fast parts show first
<Header />
<div className="grid">
  <Suspense fallback={<FeedSkeleton />}>
    <Feed />
  </Suspense>
  <Suspense fallback={<SidebarSkeleton />}>
    <Sidebar />
  </Suspense>
</div>
```

Guidelines:

- Put boundaries around **independent, meaningful sections** of the design (a card, a
  panel, a page body), not around every tiny component.
- Keep navigation and layout **outside** the boundary so the app frame never disappears.
- Make fallbacks **skeletons with the same size** as the content to avoid layout shift.
- Ask your designer: "What should appear together?" That's one boundary.

### Nested Suspense: progressive reveal

```jsx
<Suspense fallback={<ArticleSkeleton />}>
  <Article />                         {/* must load first */}
  <Suspense fallback={<CommentsSkeleton />}>
    <Comments />                      {/* can come later */}
  </Suspense>
</Suspense>
```

The article shows as soon as it is ready; comments keep their own skeleton. If comments
are ready before the article, React still waits for the outer boundary (outer content
is revealed first, top-down).

### Transitions keep old content instead of a fallback

When a **new** route or tab suspends during a `startTransition` (or `useTransition`,
covered in Volume 2), React keeps showing the **old** UI instead of flashing the
fallback of an already-visible boundary. Routers wrap navigations in transitions for
exactly this reason.

```jsx
const [isPending, startTransition] = useTransition();

function selectTab(next) {
  startTransition(() => setTab(next)); // keeps the old tab visible while loading
}

return (
  <>
    <Tabs value={tab} onChange={selectTab} dim={isPending} />
    <Suspense fallback={<Spinner />}>
      {tab === "reports" ? <Reports /> : <Overview />}
    </Suspense>
  </>
);
```

:::warning A fallback that flashes for 50ms is worse than none
Without a transition, a fast-loading chunk can cause a spinner to blink briefly. Use
transitions for navigations, and design fallbacks that don't jump. React also throttles
reveals of nested boundaries a little so content appears in fewer steps.
:::

## Waterfalls and how to avoid them

:::eli10 One person in a relay race
A waterfall is a relay race where runner 2 can't start until runner 1 arrives, and
runner 3 waits for runner 2. If the runners don't really depend on each other, let them
all start at once.
:::

A **waterfall** is a chain of requests where each waits for the previous one, even
though they could start together.

```text
Waterfall:
  main.js ──────► Page chunk ──────► Page data ──────► Comments chunk ──► Comments data
Parallel:
  main.js ──────► Page chunk  ─────►
                  Page data   ─────►
                  Comments chunk ──►
```

Common causes and fixes:

| Cause | Fix |
|---|---|
| Lazy component fetches its data in an effect after mounting | Start the fetch in the route loader or in parallel with the chunk |
| Nested lazy components (chunk inside a chunk) | Preload the inner chunk when the outer one starts |
| Parent fetches, then renders child that fetches | Fetch both at the route level (`Promise.all`) or use RSC |
| Sequential `await` for independent data | `await Promise.all([a(), b()])` |

```jsx
// Start code and data at the same time
const loadProfilePage = () => import("./ProfilePage.jsx");
const ProfilePage = lazy(loadProfilePage);

function onProfileLinkHover(userId) {
  loadProfilePage();                                  // code
  queryClient.prefetchQuery(profileQuery(userId));    // data (Chapter 8)
}
```

:::concept Suspense in React 19 and sibling pre-rendering
In React 18, when a component suspended, React kept rendering its **siblings** inside
the same boundary before showing the fallback (to start their data requests early).
React 19 changed this: it commits the fallback **immediately** for a faster first
fallback, and then "pre-warms" the suspended siblings in the background to trigger their
lazy requests. Libraries that start fetching only during render can see more
waterfalls; the fix is the same — start requests earlier (loaders, prefetching, RSC).
:::

## The named-export lazy trick

`lazy` needs a module whose **default** export is the component. For named exports,
map the module:

```jsx
// components/Charts.jsx exports { LineChart, BarChart } (no default)
const LineChart = lazy(() =>
  import("./components/Charts.jsx").then(module => ({ default: module.LineChart }))
);
```

A reusable helper:

```jsx
function lazyNamed(loader, name) {
  return lazy(() => loader().then(m => ({ default: m[name] })));
}

const BarChart = lazyNamed(() => import("./components/Charts.jsx"), "BarChart");
```

:::note Tree shaking still works per chunk
Both `LineChart` and `BarChart` come from the same module, so they share one chunk. If
you want them in separate chunks, put them in separate files.
:::

## When the chunk fails to load

Chunks can fail: offline users, flaky networks, or — very common — a **new deployment**
deleted old hashed files while a user still had the old app open.

```jsx
function lazyWithRetry(loader, retries = 2) {
  return lazy(async () => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await loader();
      } catch (err) {
        if (attempt >= retries) throw err;
        await new Promise(r => setTimeout(r, 500 * (attempt + 1)));
      }
    }
  });
}

const Billing = lazyWithRetry(() => import("./pages/Billing.jsx"));
```

Wrap lazy areas in an **error boundary** (Chapter 4) that offers "Reload the page". A
failed `import()` rejects, and the rejection is thrown during render, so a boundary
catches it.

:::warning Retrying the same failed import
Browsers may cache a failed module import for the page's lifetime. Retries help with
short network blips, but for "file deleted by a new deployment" the real fix is a
full page reload (and keeping old assets available for a while after deploying).
:::

## Practice

:::question Q1. What three costs does a large JavaScript bundle add before a page is interactive?
**Answer:** Download time (bytes over the network), parse/compile time (CPU), and
execution time (running module code and rendering). On low-end phones the CPU costs are
often larger than the download.
:::

:::question Q2. Why must `lazy()` be called at module level and not inside a component?
**Answer:** Each `lazy()` call creates a new component type. Inside a component it would
create a new type on every render, so React would see a different component each time,
unmount the old one (losing state) and suspend again, causing flicker or loops.
:::

:::question Q3. What does this render while `Comments` is loading, if `Post` is ready?
```jsx
<Suspense fallback={<p>A</p>}>
  <Post />
  <Suspense fallback={<p>B</p>}>
    <Comments />
  </Suspense>
</Suspense>
```
**Answer:** The `Post` content plus `B`. The inner boundary catches the suspension
from `Comments`, so only that part shows its fallback. The outer boundary is not
affected because nothing directly inside it is still loading.
:::

:::question Q4. How do you lazy-load a component that is a named export?
**Answer:** Map the module to an object with a `default` key:
`lazy(() => import("./x").then(m => ({ default: m.Named })))`.
:::

:::question Q5. Why do routers wrap navigation in transitions when Suspense is involved?
**Answer:** If an already-visible boundary suspends during a normal update, React must
replace its content with the fallback, so the page would flash a spinner. Inside a
transition React keeps the old UI on screen (with a pending indicator) until the new
screen is ready, which feels faster and avoids jarring flashes.
:::

:::question Q6. What is a waterfall, and give two ways to avoid one.
**Answer:** A chain of requests where each waits for the previous one although they
could run in parallel (chunk, then data, then nested chunk, then nested data). Avoid it
by starting data and code loads together (route loaders, `Promise.all`), by preloading
nested chunks early, or by fetching on the server (RSC).
:::

:::question Q7. A user gets "Failed to fetch dynamically imported module" after a deploy. Why?
**Answer:** Their open tab still runs the old `main.js`, which points to old hashed chunk
names. The deployment removed those files, so the dynamic import 404s. Fixes: keep old
assets for some time, catch the error in an error boundary and offer a reload, or detect
the error and reload automatically once.
:::

:::exercise Lazy modal with hover preload
Build a `HelpButton` that lazy-loads `HelpModal.jsx` when clicked, shows "Loading help…"
meanwhile, and starts downloading the chunk when the user hovers or focuses the button.

**Solution**

```jsx
import { lazy, Suspense, useState } from "react";

const loadHelp = () => import("./HelpModal.jsx");
const HelpModal = lazy(loadHelp);

export function HelpButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        onMouseEnter={loadHelp}
        onFocus={loadHelp}
        onClick={() => setOpen(true)}
      >
        Help
      </button>
      {open && (
        <Suspense fallback={<p role="status">Loading help…</p>}>
          <HelpModal onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  );
}
```

Why it works: `loadHelp` and `lazy` share the same `import()`, which the module system
caches. Hovering starts the download, so by the click the module is often ready and the
fallback never shows.
:::

:::exercise Fix the waterfall
The page below downloads `Profile.jsx`, then `Profile` fetches the user in an effect.
Make the code and data load in parallel when the user clicks the link.

```jsx
const Profile = lazy(() => import("./Profile.jsx"));
// Profile.jsx: useEffect(() => { fetch(`/api/users/${id}`)... }, [id])
```

**Solution**

```jsx
// userResource.js
const cache = new Map();
export function fetchUser(id) {
  if (!cache.has(id)) {
    cache.set(id, fetch(`/api/users/${id}`).then(r => r.json()));
  }
  return cache.get(id);
}

// App.jsx
const loadProfile = () => import("./Profile.jsx");
const Profile = lazy(loadProfile);

function openProfile(id) {
  loadProfile();   // start code
  fetchUser(id);   // start data at the same time
  setUserId(id);
}

// Profile.jsx
import { use } from "react";
import { fetchUser } from "./userResource.js";
export default function Profile({ id }) {
  const user = use(fetchUser(id)); // suspends until the cached promise resolves
  return <h1>{user.name}</h1>;
}
```

Why it works: both requests start in the click handler. `use()` reads the same cached
promise (never create the promise inside render without a cache). In a real app,
TanStack Query's `prefetchQuery` + `useSuspenseQuery` gives you this with caching and
error handling built in.
:::

:::exercise Write `lazyNamed` with retry
Write `lazyNamed(loader, exportName, retries)` that lazy-loads a named export and retries
the import up to `retries` times with a growing delay.

**Solution**

```jsx
import { lazy } from "react";

export function lazyNamed(loader, exportName, retries = 2) {
  return lazy(async () => {
    let lastError;
    for (let i = 0; i <= retries; i++) {
      try {
        const mod = await loader();
        if (!(exportName in mod)) {
          throw new Error(`Module has no export named "${exportName}"`);
        }
        return { default: mod[exportName] };
      } catch (err) {
        lastError = err;
        await new Promise(r => setTimeout(r, 300 * 2 ** i));
      }
    }
    throw lastError;
  });
}

const StoreMap = lazyNamed(() => import("./maps.jsx"), "StoreMap");
```

Why it works: `lazy` accepts any function returning a promise of `{ default }`. The loop
retries with exponential back-off, and the final error is thrown so an error boundary
can show a recovery UI.
:::

:::remember
- Code splitting = loading code on demand to shrink the first download and parse.
- `import()` returns a promise and creates a separate chunk; results are cached.
- `lazy(() => import(...))` at module level + a `<Suspense fallback>` above it.
- Split by route first, then by heavy, non-critical components. Don't over-split.
- Preload on hover/focus/idle so the chunk is ready before the click.
- Boundaries group what appears together; nest them for progressive reveal.
- Use transitions so visible content is not replaced by a fallback during navigation.
- Avoid waterfalls: start code and data together. Handle chunk failures with an error
  boundary and a reload option.
:::
