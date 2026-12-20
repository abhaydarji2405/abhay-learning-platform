# Micro-Frontend Integration Techniques

:::goals
- Understand build-time integration with npm packages and why it isn't a true micro-frontend
- Compose pages on the server or edge with SSI, ESI and edge workers
- Weigh iframes honestly: strong isolation, real UX costs
- Wrap React apps as Web Components (custom elements) for framework-agnostic integration
- Build a single-spa setup: root config, applications, lifecycles, parcels and import maps
- See how Module Federation shares code at runtime (hands-on in Chapter 9)
- Choose a technique with a comparison table
:::

## The Integration Question

:::eli10 How the stalls join the food court
In Chapter 7 we built a food court. Now: how do the stalls actually get their food to your table? Option 1: every stall's food is packed into one big lunchbox in the morning (build time). Option 2: a waiter collects dishes from each stall and puts them on one tray before bringing it to you (server composition). Option 3: you walk around and collect dishes yourself at the table (client composition). Each way works; each has trade-offs.
:::

Every MFE architecture must answer: **when and where** do the separate pieces become one page?

```mermaid
flowchart LR
  B["Build time: npm packages"] --> ONE["One bundle, one deploy"]
  S["Server or edge time: SSI, ESI, workers"] --> HTML["One HTML response"]
  C["Run time in browser: iframes, custom elements, single-spa, MF"] --> DOM["Pieces mounted into one DOM"]
```

## Build-Time Integration (npm Packages)

Each team publishes its part as an npm package. The container app installs them and builds one bundle.

```json
// shell/package.json
{
  "dependencies": {
    "@acme/search-ui": "^3.2.0",
    "@acme/cart-ui": "^5.0.1",
    "@acme/account-ui": "^2.7.4"
  }
}
```

```tsx
// shell/src/App.tsx
import { SearchPage } from "@acme/search-ui";
import { CartPage } from "@acme/cart-ui";

export const routes = [
  { path: "/search/*", element: <SearchPage /> },
  { path: "/cart/*", element: <CartPage /> },
];
```

**Pros:** simple; full type checking across packages; one optimised bundle with deduplicated dependencies; no runtime integration code.

**Cons:** to ship a cart change, the cart team publishes a version, **then** the shell must bump the dependency, rebuild and redeploy. Every team's release goes through the shell's release — exactly the coupling MFEs try to remove.

:::warning Why it's not really a micro-frontend
The defining feature of an MFE is **independent deployment**. With build-time integration, nothing reaches users until the container redeploys. It's a great way to share **libraries** (design system, API client), and a fine modular-monolith technique — but it's not independent delivery. Call it what it is.
:::

## Server-Side and Edge Composition

:::eli10 The waiter assembles the tray
The waiter goes to each stall, collects the dishes, arranges them on one tray and brings it to you. You get one complete tray. You never see the stalls' kitchens.
:::

The server (or CDN edge) assembles HTML fragments from different teams into one page **before** it reaches the browser. Good for SEO and fast first paint.

### Server Side Includes (SSI)

An old web-server feature (Nginx, Apache). The page template contains include directives; the server fetches each fragment and inlines it.

```html
<!-- page.html served by Nginx with ssi on; -->
<html>
  <body>
    <!--#include virtual="/fragments/header" -->
    <main>
      <!--#include virtual="/fragments/product?id=42" -->
    </main>
    <!--#include virtual="/fragments/recommendations?id=42" -->
  </body>
</html>
```

```text
# nginx.conf (excerpt)
location / {
  ssi on;
  proxy_pass http://page-service;
}
location /fragments/header { proxy_pass http://shell-team-service; }
location /fragments/product { proxy_pass http://catalogue-team-service; }
location /fragments/recommendations { proxy_pass http://discover-team-service; }
```

### Edge Side Includes (ESI)

ESI is similar but handled by CDNs or caching proxies (Varnish, Akamai, Fastly). The big benefit: each fragment can have **its own cache lifetime**. The header can be cached for a day, the product for 5 minutes, the personalised mini-cart not at all.

```html
<esi:include src="https://catalogue.acme.com/fragments/product/42" />
<esi:include src="https://checkout.acme.com/fragments/minicart" onerror="continue" />
```

### Edge workers

Modern CDNs run JavaScript at the edge (Cloudflare Workers, Fastly Compute, Vercel/Netlify edge functions). A worker can fetch fragments in parallel and stream them together, with full control over caching and fallbacks.

```ts
// Cloudflare Worker: compose a page from team fragments
export default {
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const id = url.searchParams.get("id") ?? "";

    const [header, product, recs] = await Promise.all([
      fetchFragment("https://shell.acme.com/fragments/header"),
      fetchFragment(`https://catalogue.acme.com/fragments/product/${id}`),
      fetchFragment(`https://discover.acme.com/fragments/recs/${id}`, ""),
    ]);

    const html = `<!doctype html><html><body>
      ${header}<main>${product}</main>${recs}
    </body></html>`;
    return new Response(html, { headers: { "Content-Type": "text/html" } });
  },
};

async function fetchFragment(url: string, fallback = "<!-- unavailable -->") {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(800) });
    return res.ok ? await res.text() : fallback;
  } catch {
    return fallback;                     // a slow team can't break the page
  }
}
```

:::concept Server-rendered fragments still need hydration
If a fragment is interactive React, its HTML arrives from the server, but the browser must still load that team's JS and hydrate the fragment. Each fragment typically includes its own `<script>` and hydrates into its own root (`hydrateRoot` on the fragment's container). Coordinating shared dependencies between these scripts is the hard part — which is where Module Federation or import maps come in. Frameworks and tools in this space include Podium, Tailor (Zalando's original), and Next.js multi-zones for route-level splits.
:::

**Pros:** great SEO and first paint; fragments cached independently; no client-side integration framework; failure of one fragment can fall back gracefully.

**Cons:** needs server/edge infrastructure; interactivity still needs client JS; passing data between fragments is harder; local development of the composed page needs the composition layer running.

:::tip When server composition shines
Content-heavy, SEO-critical sites with several teams (e-commerce product pages, news, travel): server or edge composition gives MFE independence without paying the full "client-side SPA" cost. Many large e-commerce sites (IKEA and Zalando were early public examples) used this approach.
:::

## Iframes

:::eli10 A TV inside your living room
An iframe is like putting a TV in your room. The show on the TV lives in its own world — it can't knock over your lamp, and your room can't change the show's colours. But talking to the people on TV is awkward, and the TV has its own fixed size.
:::

An `<iframe>` embeds a whole separate document. It's the oldest and strongest form of isolation.

```html
<iframe
  src="https://billing.acme.com/embed/invoices"
  title="Invoices"
  sandbox="allow-scripts allow-same-origin allow-forms"
  loading="lazy"
  style="width: 100%; height: 600px; border: 0"
></iframe>
```

Communication happens through `postMessage`:

```ts
// Host
const frame = document.querySelector<HTMLIFrameElement>("iframe")!;
frame.contentWindow!.postMessage(
  { type: "theme:set", value: "dark" },
  "https://billing.acme.com",              // always set the target origin
);

window.addEventListener("message", (e) => {
  if (e.origin !== "https://billing.acme.com") return;   // always check origin
  if (e.data?.type === "invoice:opened") navigate(`/invoices/${e.data.id}`);
});
```

```ts
// Inside the iframe app: report its height so the host can resize it
const ro = new ResizeObserver(() => {
  window.parent.postMessage(
    { type: "frame:resize", height: document.documentElement.scrollHeight },
    "https://app.acme.com",
  );
});
ro.observe(document.documentElement);
```

| Pros | Cons |
|---|---|
| Total isolation: JS, CSS, globals, crashes | Each iframe loads its own document, JS and React: heavy |
| Any tech inside, even legacy apps | Sizing is awkward (auto-height needs messages) |
| Security boundary with `sandbox` and different origins | Deep linking and browser history get confusing |
| Simple mental model | Modals and overlays can't escape the frame |
| | Accessibility: focus, screen readers and keyboard flow across frames is harder |
| | SEO: content inside isn't part of the page |

:::tip Where iframes still make sense
Third-party or untrusted content (payment forms, embedded widgets from partners), legacy apps you can't touch during migration, and admin tools where isolation matters more than polish. For first-party product UIs, prefer other techniques.
:::

## Web Components as a Wrapper

:::eli10 A universal toy box
Web Components are like a standard-sized toy box every house accepts. Whatever toy is inside — a React toy, a Vue toy, a plain toy — the house just sees "a box with a label" and knows how to put it on the shelf.
:::

**Custom elements** are a browser standard. You can register a tag like `<acme-cart>` and implement it with any framework inside. The host only needs to know the tag name, its attributes and its events. This makes custom elements a good **framework-agnostic contract** between MFEs.

### Wrapping a React app in a custom element

```tsx
// cart-mfe/src/element.tsx
import { createRoot, type Root } from "react-dom/client";
import { CartApp } from "./CartApp";

class AcmeCartElement extends HTMLElement {
  static observedAttributes = ["currency", "locale"];
  private root: Root | null = null;

  connectedCallback() {
    // Optional: use Shadow DOM for CSS isolation (Chapter 10)
    const mount = this.attachShadow({ mode: "open" });
    this.root = createRoot(mount);
    this.render();
  }

  attributeChangedCallback() {
    this.render();
  }

  disconnectedCallback() {
    this.root?.unmount();                   // avoid memory leaks
    this.root = null;
  }

  private render() {
    if (!this.root) return;
    this.root.render(
      <CartApp
        currency={this.getAttribute("currency") ?? "EUR"}
        locale={this.getAttribute("locale") ?? "en-GB"}
        onCheckout={() =>
          this.dispatchEvent(
            new CustomEvent("cart-checkout", { bubbles: true, composed: true }),
          )
        }
      />,
    );
  }
}

if (!customElements.get("acme-cart")) {
  customElements.define("acme-cart", AcmeCartElement);
}
```

The host — React, Angular, Vue or plain HTML — just loads the script and uses the tag:

```html
<script type="module" src="https://cdn.acme.com/cart/v5/element.js"></script>
<acme-cart currency="EUR" locale="de-DE"></acme-cart>
```

```tsx
// React 19 host: custom elements are fully supported, including
// properties and custom events via on<EventName> props
export function Shell() {
  return (
    <acme-cart
      currency="EUR"
      locale="de-DE"
      oncart-checkout={() => navigate("/checkout")}
    />
  );
}
```

:::note React and custom elements
React 19 added full custom-element support: it passes rich data as **properties** when the element defines them, and attaches listeners for custom events using `on` + the event name (e.g. `onmy-event`). In React 18 and earlier, you had to attach listeners manually with a `ref` and `addEventListener`, and only strings passed through as attributes. With TypeScript you also need to declare the element in `JSX.IntrinsicElements` (in the `react` module's `JSX` namespace).
:::

:::warning Event names with colons
Colons are tempting (`cart:checkout`), but JSX treats `on...:...` as a namespaced attribute and the build fails, and some templating tools mishandle them too. Use dashes for custom-element events (`cart-checkout`). Colon-style names are fine for a JavaScript event bus where names are only strings (Chapter 10). Whatever you choose, make the event names part of the versioned contract (Chapter 7's exercise).
:::

**Pros:** framework-agnostic contract; native browser feature; Shadow DOM gives real CSS isolation; good for gradual migration between frameworks.

**Cons:** each wrapped app still needs its framework loaded (sharing React between them needs Module Federation or import maps); SSR of custom elements is limited (Declarative Shadow DOM helps); passing complex data and callbacks is clunkier than React props; Shadow DOM complicates global styles, fonts and some a11y patterns.

## single-spa

:::eli10 A stage manager
In a school play, a stage manager decides which actors are on stage for each scene. When the scene changes, some actors walk on, others walk off. The actors don't decide — the stage manager follows the script. single-spa is a stage manager for apps: based on the URL, it brings apps on stage (mount) and takes them off (unmount).
:::

**single-spa** is a framework for running multiple frontend apps on one page, each with its own framework if needed, switching them based on routes. It's mature (since 2016) and framework-agnostic.

### The pieces

| Piece | Role |
|---|---|
| Root config | The host: an HTML page plus a small JS file that registers apps |
| Application | An MFE with lifecycle functions, active for certain routes |
| Parcel | A framework-agnostic component mounted manually (not route-based) |
| Utility module | Shared JS (auth, API client, styleguide) loaded at runtime |
| Import map | Maps bare module names like `@acme/cart` to URLs |

```mermaid
flowchart TD
  IM["Import map: name to URL"] --> RC["Root config"]
  RC -->|"registerApplication"| NAV["Navbar app: always active"]
  RC -->|"activeWhen /search"| S["Search app: React"]
  RC -->|"activeWhen /cart"| C["Cart app: React"]
  RC -->|"activeWhen /legacy"| L["Legacy app: Angular"]
  S --> U["Utility module: auth and API"]
  C --> U
```

### Lifecycles

Every application exports three async lifecycle functions:

- `bootstrap` — runs once, the first time the app is needed.
- `mount` — runs when the route becomes active: render into the DOM.
- `unmount` — runs when the route is no longer active: clean up.

(Optional: `update` for parcels, `unload` for full removal.)

```mermaid
sequenceDiagram
  participant R as Router in single-spa
  participant A as Cart app
  R->>A: load module from import map
  R->>A: bootstrap once
  R->>A: mount when URL matches /cart
  Note over A: user navigates away
  R->>A: unmount
  Note over A: user comes back
  R->>A: mount again without bootstrap
```

### Root config

```html
<!-- index.html of the root config -->
<!doctype html>
<html>
<head>
  <script type="importmap">
  {
    "imports": {
      "single-spa": "https://cdn.jsdelivr.net/npm/single-spa@6/lib/esm/single-spa.min.js",
      "react": "https://esm.sh/react@19.2.0",
      "react-dom": "https://esm.sh/react-dom@19.2.0?external=react",
      "react-dom/client": "https://esm.sh/react-dom@19.2.0/client?external=react",
      "@acme/root-config": "/root-config.js",
      "@acme/navbar": "https://cdn.acme.com/navbar/1.4.0/navbar.js",
      "@acme/search": "https://cdn.acme.com/search/3.9.2/search.js",
      "@acme/cart": "https://cdn.acme.com/cart/5.0.1/cart.js"
    }
  }
  </script>
</head>
<body>
  <nav id="navbar"></nav>
  <main id="main"></main>
  <script type="module">import "@acme/root-config";</script>
</body>
</html>
```

```ts
// root-config.ts
import { registerApplication, start } from "single-spa";

registerApplication({
  name: "@acme/navbar",
  app: () => import("@acme/navbar"),
  activeWhen: () => true,                       // always mounted
});

registerApplication({
  name: "@acme/search",
  app: () => import("@acme/search"),
  activeWhen: ["/search"],                       // path prefix
  customProps: { domElement: () => document.getElementById("main") },
});

registerApplication({
  name: "@acme/cart",
  app: () => import("@acme/cart"),
  activeWhen: (location) => location.pathname.startsWith("/cart"),
  customProps: { domElement: () => document.getElementById("main") },
});

start({ urlRerouteOnly: true });
```

:::note Keep one React in the import map
`?external=react` tells esm.sh to leave `import "react"` bare inside react-dom, so the browser resolves it through the import map to the same React everyone uses. In production, teams usually host their own pinned builds of shared libraries rather than relying on a public CDN.
:::

:::note The `single-spa-layout` engine
Instead of writing `registerApplication` calls by hand, `single-spa-layout` lets you declare routes and app placement in an HTML-like template inside the root config, including loading and error UIs per route. Both styles work.
:::

### A React application for single-spa

The `single-spa-react` helper generates the lifecycles for a React root:

```tsx
// search/src/acme-search.tsx — the module the import map points to
import React from "react";
import ReactDOMClient from "react-dom/client";
import singleSpaReact from "single-spa-react";
import { SearchApp } from "./SearchApp";

const lifecycles = singleSpaReact({
  React,
  ReactDOMClient,
  rootComponent: SearchApp,
  errorBoundary(err) {
    return <p role="alert">Search is unavailable right now.</p>;
  },
});

export const { bootstrap, mount, unmount } = lifecycles;
```

Or by hand, to see what's really happening:

```tsx
import { createRoot, type Root } from "react-dom/client";
import { SearchApp } from "./SearchApp";

let root: Root | null = null;

export async function bootstrap() {
  // one-time setup: load config, init i18n, etc.
}

export async function mount(props: { domElement: () => HTMLElement }) {
  root = createRoot(props.domElement());
  root.render(<SearchApp />);
}

export async function unmount() {
  root?.unmount();
  root = null;
}
```

### Parcels

A **parcel** is a single-spa "component" that you mount manually anywhere, even inside another framework's app. Useful for cross-framework widgets: an Angular page can render a React date-picker parcel.

```tsx
import Parcel from "single-spa-react/parcel";

export function OrderSidebar() {
  return (
    <Parcel
      config={() => System.import("@acme/address-picker")}  // or import()
      wrapWith="div"
      onSelect={(address: string) => console.log(address)}
    />
  );
}
```

:::concept Import maps and shared dependencies
In the classic single-spa setup, every app is built with `react` and `react-dom` as **externals** (not bundled). The import map points those bare names at one shared URL, so every app uses the same React instance. Import maps are now supported natively in all modern browsers; older setups used **SystemJS** (`System.import`, `System.register` output) for the same effect, plus features like import-map overrides for testing a local build in production (`import-map-overrides`). Deploying a new version of an MFE = uploading its file and updating one line in the import map — no rebuild of anything else.
:::

:::warning single-spa pain points
- Every app must cleanly unmount: leaked global listeners, timers and styles pile up as users navigate.
- CSS is global by default; you need a scoping strategy (Chapter 10).
- Externalised dependencies need disciplined version management — one React version for all apps unless you deliberately load several.
- Running several frameworks on one page is possible but heavy; use it for migration, not as a goal.
:::

single-spa and Module Federation are **not rivals**: single-spa manages **which app is mounted when**; Module Federation manages **how code and dependencies are loaded and shared**. Many teams use them together.

## Module Federation (Overview)

:::eli10 Sharing cooks between kitchens
Imagine each stall can borrow a dish from another stall at the moment a customer orders it — and if both stalls need the same sauce, they share one pot of sauce instead of each making their own. Module Federation lets apps load each other's code while the page is running, and share common libraries like React so they're downloaded only once.
:::

**Module Federation** (introduced in webpack 5, 2020; now "Module Federation 2.0" via `@module-federation/enhanced`, working with webpack, Rspack and Vite) lets a JavaScript application **load code from another, separately deployed build at runtime**, and share dependencies between them.

Core terms (Chapter 9 goes hands-on):

- **Host** — the app that consumes remote modules (the shell).
- **Remote** — an app that exposes modules (for example `cart/CartPage`).
- **`remoteEntry.js`** — a small manifest-like entry file each remote publishes; it tells hosts what's exposed and how to load it.
- **Exposes** — the modules a remote makes available.
- **Shared** — dependencies (React, React DOM, router) that host and remotes agree to share, with version rules like `singleton` and `requiredVersion`.

```tsx
// In the host, a remote module looks like a normal dynamic import
import { lazy, Suspense } from "react";
const CartPage = lazy(() => import("cart/CartPage"));   // loaded at runtime

<Suspense fallback={<Spinner />}>
  <CartPage />
</Suspense>
```

```mermaid
sequenceDiagram
  participant B as Browser
  participant H as Host shell
  participant R as Cart remote on CDN
  B->>H: load shell main.js
  H->>R: fetch remoteEntry.js
  R-->>H: exposed modules and shared deps info
  H->>R: fetch CartPage chunk on demand
  Note over H,R: React shared once as a singleton
  H-->>B: render CartPage inside shell
```

**Why it became the default for React MFEs:** it feels like normal imports; it shares dependencies with version negotiation; lazy loading and code splitting work across apps; the cart team deploys a new `remoteEntry.js` and the next page load picks it up — no host redeploy.

## Comparing the Techniques

| Technique | Independent deploy | Isolation | Performance | Best for |
|---|---|---|---|---|
| npm packages | No | None | Best (one bundle) | Shared libraries, modular monolith |
| Server/edge composition | Yes | Medium | Very good first paint | SEO-heavy content sites |
| Iframes | Yes | Strongest | Heavy | Third-party, legacy, untrusted UI |
| Web Components | Yes | Good with Shadow DOM | Medium (framework per element) | Framework-agnostic contracts, migration |
| single-spa | Yes | Low by default | Good with shared externals | Multi-framework apps, route-based MFEs |
| Module Federation | Yes | Low by default | Good with shared singletons | React MFEs, shared deps, fragments |
| Separate apps + links | Yes | Complete | Good (full page loads) | Simple vertical splits, multi-zones |

```mermaid
flowchart TD
  Q1["Need independent deploys?"] -->|"no"| NPM["npm packages in a monorepo"]
  Q1 -->|"yes"| Q2["SEO and first paint critical?"]
  Q2 -->|"yes"| SRV["Server or edge composition, or separate apps per route"]
  Q2 -->|"no"| Q3["Untrusted or legacy content?"]
  Q3 -->|"yes"| IF["Iframes"]
  Q3 -->|"no"| Q4["Several frameworks on one page?"]
  Q4 -->|"yes"| SSPA["single-spa or Web Components, plus import maps or MF"]
  Q4 -->|"no"| MF["Module Federation"]
```

:::tip Techniques combine
Real systems mix techniques: Next.js multi-zones split the site by route; inside the app zone, Module Federation loads team fragments; a payment widget from a provider runs in an iframe; the design system is an npm package. Choose per boundary, not once for everything.
:::

## Practice

:::question Q1. Why is build-time integration via npm packages not considered a true micro-frontend approach?
**Answer:** Because changes only reach users after the container app updates the dependency, rebuilds and redeploys. Teams can't deploy independently — every release goes through the container. It's excellent for sharing libraries and for modular monoliths, but not independent delivery.
:::

:::question Q2. What advantage does ESI have over plain SSI?
**Answer:** ESI is processed by CDNs and caching proxies, and each included fragment can be cached with its own lifetime. A page can combine a day-cached header, a 5-minute-cached product block and an uncached personalised fragment, all assembled at the edge near the user.
:::

:::question Q3. Give three pros and three cons of iframes for micro-frontends.
**Answer:** Pros: complete JS/CSS isolation, any technology inside, strong security boundary with sandbox/cross-origin. Cons: heavy (separate document and framework per frame), awkward sizing and history/deep linking, overlays can't escape the frame, accessibility and SEO are harder.
:::

:::question Q4. What are single-spa's three main lifecycle functions and when is each called?
**Answer:** `bootstrap` — once, the first time the app is needed. `mount` — every time its activity function becomes true (e.g. route matches), to render into the DOM. `unmount` — every time it becomes inactive, to clean up and remove its DOM. On returning, only `mount` runs again.
:::

:::question Q5. How do import maps help share React between single-spa applications?
**Answer:** Each app is built with `react`/`react-dom` as externals, leaving bare imports in the output. The import map in the root config maps those bare names to one URL, so the browser loads one copy of React that all apps share. Updating an app is just changing its URL in the import map.
:::

:::question Q6. Are single-spa and Module Federation competitors?
**Answer:** Not really. single-spa orchestrates **which** application is mounted when (lifecycles, routing). Module Federation handles **how** code is loaded across separately deployed builds and how dependencies are shared. They can be used together: single-spa apps loaded via Module Federation remotes.
:::

:::question Q7. In React 19, how does a host listen to a custom event `cart-checkout` from `<acme-cart>`? How was it done in React 18?
**Answer:** React 19 supports custom-element events directly: `<acme-cart oncart-checkout={handler} />` (on + event name). In React 18, you needed a `ref` and `useEffect` with `el.addEventListener("cart-checkout", handler)` and cleanup with `removeEventListener`.
:::

:::question Q8. What happens if a custom element wrapping a React app doesn't implement `disconnectedCallback`?
**Answer:** When the element is removed (for example on navigation), the React root is never unmounted. Effects don't clean up, subscriptions and timers keep running, and the detached DOM stays in memory — a memory leak that grows each time the element is added and removed. Always call `root.unmount()` in `disconnectedCallback`.
:::

:::exercise Wrap a React widget as a custom element with props and events
Create `<acme-rating>` that wraps a React `Rating` component. Attributes: `value` (number 0–5), `max` (default 5). It emits a `rating-change` event with `{ value }` in `detail`, bubbling and crossing shadow boundaries. Clean up on removal.

**Solution**

```tsx
import { createRoot, type Root } from "react-dom/client";

function Rating({ value, max, onChange }: {
  value: number; max: number; onChange: (v: number) => void;
}) {
  return (
    <div role="radiogroup" aria-label="Rating">
      {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
        <button key={n} role="radio" aria-checked={n === value}
          aria-label={`${n} of ${max}`} onClick={() => onChange(n)}>
          {n <= value ? "★" : "☆"}
        </button>
      ))}
    </div>
  );
}

class AcmeRating extends HTMLElement {
  static observedAttributes = ["value", "max"];
  #root: Root | null = null;

  connectedCallback() {
    this.#root = createRoot(this.attachShadow({ mode: "open" }));
    this.#render();
  }
  attributeChangedCallback() { this.#render(); }
  disconnectedCallback() { this.#root?.unmount(); this.#root = null; }

  #render() {
    if (!this.#root) return;
    const value = Number(this.getAttribute("value") ?? 0);
    const max = Number(this.getAttribute("max") ?? 5);
    this.#root.render(
      <Rating value={value} max={max} onChange={(v) => {
        this.setAttribute("value", String(v));       // reflect state
        this.dispatchEvent(new CustomEvent("rating-change", {
          detail: { value: v }, bubbles: true, composed: true,
        }));
      }} />,
    );
  }
}

if (!customElements.get("acme-rating")) customElements.define("acme-rating", AcmeRating);
```

```html
<acme-rating value="3"></acme-rating>
<script>
  document.querySelector("acme-rating")
    .addEventListener("rating-change", (e) => console.log(e.detail.value));
  // click the 4th star → 4
</script>
```

Why it works: observed attributes re-render the React tree; `composed: true` lets the event escape the shadow root; `disconnectedCallback` unmounts React to avoid leaks; guarding `customElements.define` prevents a crash if the script loads twice. Note that `attachShadow` would throw if the element is moved in the DOM and reconnected — production code should create the shadow root once (e.g. in the constructor) and only create the React root in `connectedCallback`.
:::

:::exercise Write single-spa lifecycles by hand
Write `bootstrap`, `mount`, `unmount` for a React app `AccountApp` that receives `domElement` and an `authToken` getter via custom props, and renders an error message if mounting fails.

**Solution**

```tsx
import { createRoot, type Root } from "react-dom/client";
import { AccountApp } from "./AccountApp";

type Props = {
  name: string;
  domElement: () => HTMLElement;
  getAuthToken: () => Promise<string>;
};

let root: Root | null = null;
let config: { apiUrl: string } | null = null;

export async function bootstrap() {
  const res = await fetch("/account/config.json");   // one-time setup
  config = await res.json();
}

export async function mount(props: Props) {
  const el = props.domElement();
  try {
    root = createRoot(el);
    root.render(<AccountApp config={config!} getAuthToken={props.getAuthToken} />);
  } catch (err) {
    el.textContent = "Account is unavailable. Please refresh.";
    throw err;                       // let single-spa mark the app as broken
  }
}

export async function unmount() {
  root?.unmount();
  root = null;
}
```

Why it works: bootstrap does expensive setup once; mount creates a fresh React root each time the route activates; unmount fully tears it down so nothing leaks between navigations; the auth token getter is injected by the root config instead of each app managing auth.
:::

:::exercise Edge composition with fallbacks
Write a function `compose(fragments)` for an edge worker that fetches fragments in parallel, gives each a timeout, and uses a per-fragment fallback, returning the joined HTML in order.

**Solution**

```ts
type Fragment = { url: string; timeoutMs?: number; fallback?: string };

export async function compose(fragments: Fragment[]): Promise<string> {
  const results = await Promise.allSettled(
    fragments.map(async ({ url, timeoutMs = 1000 }) => {
      const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) throw new Error(`${url}: ${res.status}`);
      return res.text();
    }),
  );

  return results
    .map((r, i) =>
      r.status === "fulfilled"
        ? r.value
        : (fragments[i].fallback ?? `<!-- ${fragments[i].url} unavailable -->`),
    )
    .join("\n");
}

// compose([
//   { url: "https://shell.acme.com/f/header", fallback: "<header>Acme</header>" },
//   { url: "https://catalogue.acme.com/f/product/42", timeoutMs: 1500 },
//   { url: "https://discover.acme.com/f/recs/42", timeoutMs: 500, fallback: "" },
// ])
```

Why it works: `Promise.allSettled` waits for all fragments without failing fast; each fetch has its own timeout so a slow team can't hold the page hostage; fallbacks keep the page useful; order is preserved because results map by index.
:::

:::remember
- Integration happens at build time (npm), on the server/edge (SSI, ESI, workers) or in the browser at runtime (iframes, Web Components, single-spa, Module Federation).
- npm-package integration couples releases — great for libraries, not true independent delivery.
- Server/edge composition gives fast, SEO-friendly pages with per-fragment caching, but interactive fragments still need hydration.
- Iframes isolate everything at a high UX and performance cost; use them for untrusted, third-party or legacy UI.
- Custom elements make a framework-agnostic contract; React 19 supports their properties and events natively; always unmount in `disconnectedCallback`.
- single-spa orchestrates apps by route with bootstrap/mount/unmount, parcels for manual mounting and import maps for shared dependencies.
- Module Federation loads code from separately deployed builds at runtime and shares dependencies like React as singletons.
- Techniques combine; choose per boundary based on independence, isolation, SEO and performance needs.
:::
