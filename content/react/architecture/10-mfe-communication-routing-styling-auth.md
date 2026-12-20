# Communication, Routing, Styling and Auth across Micro-Frontends

:::goals
- Pick the right way for micro-frontends to talk: props, DOM events, a typed event bus, a shared store, the URL, or BroadcastChannel
- Split routing ownership so the host owns top-level routes and each remote owns its sub-routes
- Keep CSS from leaking between teams with CSS Modules, prefixes, Shadow DOM and scoped CSS-in-JS
- Share one design system without coupling every release
- Handle login once in the host and give remotes a safe way to get the user and token
- Govern shared dependencies and isolate errors so one team's bug stays in one box
:::

Chapter 9 got three separately deployed apps onto one page. Now the hard part starts: those
apps must *cooperate*. They need to send messages, share a URL bar, look like one product,
know who the user is, and fail politely. Every choice in this chapter trades **coupling**
(how much teams depend on each other) against **convenience**.

:::eli10 Roommates sharing a flat
Micro-frontends are like roommates. Each has a private bedroom (their own code), but they
share the kitchen (the page), the front door (the URL) and the wifi password (login). Good
roommates agree on a few simple house rules, leave notes on the fridge instead of reading
each other's diaries, and don't paint the hallway without asking. This chapter is those
house rules.
:::

## Communication Options

The golden rule: **micro-frontends should talk as little as possible, and through
explicit, versioned contracts.** If two MFEs chat constantly, the boundary between them is
probably in the wrong place (see the domain boundaries in Chapter 7).

```mermaid
flowchart TD
  Q1["Is it parent to child data?"] -->|"yes"| A["Props and callbacks"]
  Q1 -->|"no"| Q2["Should it survive refresh or be shareable?"]
  Q2 -->|"yes"| B["URL and query params"]
  Q2 -->|"no"| Q3["Is it a one-off notification?"]
  Q3 -->|"yes"| C["Custom events or event bus"]
  Q3 -->|"no"| Q4["Across browser tabs?"]
  Q4 -->|"yes"| D["BroadcastChannel"]
  Q4 -->|"no"| E["Shared store, sparingly"]
```

### 1. Props and callbacks from the host

:::eli10 Handing a note directly
When the host renders a remote, it can hand it a note (props) and a walkie-talkie to call
back (a callback function). Simple, direct, and everyone can see who talks to whom.
:::

This is what you used in Chapter 9: `<ProductList onAdd={...} />`. It works whenever the
host renders the remote as a React component.

```tsx
// contracts/products.ts  (shared types package or dts output)
export interface ProductListProps {
  currency: 'USD' | 'EUR';
  onAddToCart: (item: { id: string; price: number }) => void;
}

// shell/src/ProductsPage.tsx
const ProductList = lazy(() => import('products/ProductList'));

export function ProductsPage() {
  const cart = useCartActions(); // host-owned state
  return (
    <ProductList currency="EUR" onAddToCart={(item) => cart.add(item)} />
  );
}
```

- **Pros:** explicit, typed, testable, follows React's one-way data flow.
- **Cons:** only works parent-to-child, and only if both sides are React (or the remote is
  wrapped so it receives props through a `mount(el, props)` function).

:::tip Prefer this first
Props are the lowest-coupling option because the contract is visible at the call site.
Reach for global mechanisms only when two MFEs are siblings with no shared parent that
should care.
:::

### 2. Custom DOM events

:::eli10 Ringing a bell in the hallway
A custom event is like ringing a bell in the hallway. Whoever cares can listen; the person
ringing doesn't need to know who is home.
:::

The browser already has a pub/sub system: DOM events. Any MFE, in any framework, can use it.

```ts
// cart remote: announce a change
window.dispatchEvent(
  new CustomEvent('cart:updated', { detail: { count: 3 } }),
);

// header remote: listen
function useCartCount() {
  const [count, setCount] = useState(0);
  useEffect(() => {
    const onUpdate = (e: Event) =>
      setCount((e as CustomEvent<{ count: number }>).detail.count);
    window.addEventListener('cart:updated', onUpdate);
    return () => window.removeEventListener('cart:updated', onUpdate);
  }, []);
  return count;
}
```

- **Pros:** zero dependencies, framework-agnostic, decoupled.
- **Cons:** untyped by default, global names can collide, and a listener that mounts *after*
  the event missed it (events are not stored).

:::warning Late listeners miss events
If `cart` fires `cart:updated` before the `header` remote has loaded, the header never hears
it. For state that matters ("current count"), either also expose a way to *read* the current
value, or use an event bus that replays the last value (see below).
:::

### 3. A typed event bus

Wrap events in a tiny shared module so names and payloads are typed and documented in one
place. Publish it as a small package (e.g. `@shop/events`) and share it as a singleton, or
keep it framework-free on top of `window` so it does not even need sharing.

```ts
// packages/events/src/index.ts
export interface ShopEvents {
  'cart:updated': { count: number; total: number };
  'auth:changed': { userId: string | null };
  'toast:show': { kind: 'info' | 'error'; message: string };
}

type Handler<T> = (payload: T) => void;
const PREFIX = 'shop:';
const last = new Map<keyof ShopEvents, unknown>(); // remembered values

export function publish<K extends keyof ShopEvents>(
  type: K,
  payload: ShopEvents[K],
) {
  last.set(type, payload);
  window.dispatchEvent(new CustomEvent(PREFIX + type, { detail: payload }));
}

export function subscribe<K extends keyof ShopEvents>(
  type: K,
  handler: Handler<ShopEvents[K]>,
  { replay = false } = {},
): () => void {
  const listener = (e: Event) =>
    handler((e as CustomEvent<ShopEvents[K]>).detail);
  window.addEventListener(PREFIX + type, listener);
  if (replay && last.has(type)) handler(last.get(type) as ShopEvents[K]);
  return () => window.removeEventListener(PREFIX + type, listener);
}
```

```tsx
// any remote
import { subscribe } from '@shop/events';

function CartBadge() {
  const [count, setCount] = useState(0);
  useEffect(
    () => subscribe('cart:updated', (p) => setCount(p.count), { replay: true }),
    [],
  );
  return <span aria-label={`${count} items in cart`}>{count}</span>;
}
```

:::concept Why the replay map must be a shared singleton
The `last` map lives in module scope. If two remotes each bundle their own copy of
`@shop/events`, there are two maps, and replay only works within one remote. Either share
the package as a `singleton` (Chapter 9), or store the last values on `window` under a single
namespaced key. Events themselves still work across copies because they travel on
`window`, which is truly global.
:::

:::tip Treat events like an API
Document every event (name, payload, who publishes, who listens) in the events package.
Version payloads: add fields freely; never remove or rename one without a new event name
(`cart:updated.v2`). This is the "contract" the teams agree on.
:::

### 4. A shared store, sparingly

Sometimes several MFEs truly need the same live state, such as the current user or feature
flags. A shared store (Redux, Zustand or a tiny custom store; see Volume 4 for Redux) can
hold it.

```ts
// packages/shell-store/src/index.ts  (shared as a singleton)
import { createStore } from 'zustand/vanilla';

export interface ShellState {
  user: { id: string; name: string } | null;
  locale: string;
  flags: Record<string, boolean>;
}

export const shellStore = createStore<ShellState>(() => ({
  user: null,
  locale: 'en',
  flags: {},
}));

// remote: read with the React binding
import { useStore } from 'zustand';
const locale = useStore(shellStore, (s) => s.locale);
```

:::warning The shared store trap
A shared Redux store where every remote adds its own slices recreates the monolith in
disguise: every team now depends on everyone's state shape, and a refactor in one remote
breaks another at runtime. Rules that keep it healthy:

- Only **cross-cutting, read-mostly** data goes in the shared store (user, locale, flags).
- Only the host **writes** to it; remotes read, or ask via events.
- Each remote keeps its own domain state (cart lines, product filters) in its own store.
:::

### 5. The URL

The URL is the most underrated communication channel. It is shared by every MFE, survives
refresh, works with the back button, and can be bookmarked.

```tsx
// products remote: filter state lives in the URL
import { useSearchParams } from 'react-router';

function CategoryFilter() {
  const [params, setParams] = useSearchParams();
  const category = params.get('category') ?? 'all';
  return (
    <select
      value={category}
      onChange={(e) => setParams({ category: e.target.value })}
    >
      <option value="all">All</option>
      <option value="toys">Toys</option>
    </select>
  );
}
```

Any other MFE (a breadcrumb, a recommendations widget) can read `?category=toys` without
knowing the products team exists.

### 6. BroadcastChannel across tabs

:::eli10 A walkie-talkie between rooms
BroadcastChannel is a walkie-talkie set to one channel. Every tab of your site on that
channel hears the message. Great for "I logged out, everyone log out".
:::

```ts
const channel = new BroadcastChannel('shop-auth');

// tab A: on logout
channel.postMessage({ type: 'logout' });

// every tab (including other MFEs in other tabs)
channel.onmessage = (e) => {
  if (e.data.type === 'logout') window.location.assign('/signed-out');
};
```

It works only between same-origin browsing contexts (tabs, iframes, workers). It does not
deliver to the tab that sent the message.

### Communication comparison

| Option | Coupling | Typed | Persists | Best for |
|--------|----------|-------|----------|----------|
| Props and callbacks | Low | Yes | No | Host to remote data |
| Custom DOM events | Very low | No | No | Fire-and-forget news |
| Typed event bus | Low | Yes | Optional replay | Cross-MFE notifications |
| Shared store | High | Yes | In memory | User, locale, flags |
| URL params | Very low | Partly | Yes | Filters, selection, page |
| BroadcastChannel | Very low | No | No | Cross-tab sync |

## Routing Ownership

:::eli10 The building and the apartments
The host is the building manager: they decide which floor belongs to which family
(`/products` is floor 1, `/cart` is floor 2). Inside an apartment, the family decides where
the bedroom and kitchen go (`/products/123`, `/products/search`). The manager never
rearranges furniture inside an apartment.
:::

The standard split:

- The **host owns top-level routes**: it maps `/products/*` to the products MFE and
  `/cart/*` to the cart MFE, and renders the layout (header, footer).
- Each **remote owns its sub-routes** below its prefix.
- There is **exactly one router writing to the browser history**: the host's.

```mermaid
flowchart TD
  U["URL /products/42"] --> H["Host BrowserRouter"]
  H -->|"/products/*"| P["Products remote routes"]
  H -->|"/cart/*"| C["Cart remote routes"]
  H -->|"/account/*"| A["Account remote routes"]
  P -->|"/:id"| PD["ProductDetail"]
  P -->|"index"| PL["ProductList"]
```

### React-to-React: share the router as a singleton

When every MFE uses React Router 7 and `react-router` is shared as a singleton, remotes can
expose a plain `<Routes>` tree and use hooks like `useNavigate` directly. The host's router
context reaches them because there is one copy of the library.

```tsx
// products/src/ProductsRoutes.tsx  (exposed as './Routes')
import { Routes, Route, Link, useParams } from 'react-router';

function Detail() {
  const { id } = useParams();
  return <p>Product {id}</p>;
}

export default function ProductsRoutes() {
  return (
    <Routes>
      <Route index element={<Link to="42">See product 42</Link>} />
      <Route path=":id" element={<Detail />} />
    </Routes>
  );
}
```

```tsx
// shell/src/App.tsx
import { BrowserRouter, Routes, Route } from 'react-router';

const ProductsRoutes = lazy(() => import('products/Routes'));
const CartRoutes = lazy(() => import('cart/Routes'));

export default function App() {
  return (
    <BrowserRouter>
      <Layout>
        <Suspense fallback={<PageSpinner />}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/products/*" element={<ProductsRoutes />} />
            <Route path="/cart/*" element={<CartRoutes />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
      </Layout>
    </BrowserRouter>
  );
}
```

Inside the remote, relative links (`to="42"`) resolve under `/products`, so the remote does
not hard-code its own prefix. The host can move it to `/shop/*` without the remote changing.

```tsx
// products/src/bootstrap.tsx  (standalone mode only)
import { BrowserRouter, Routes, Route } from 'react-router';
import ProductsRoutes from './ProductsRoutes';

createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <Routes>
      <Route path="/products/*" element={<ProductsRoutes />} />
    </Routes>
  </BrowserRouter>,
);
```

:::warning Never nest two BrowserRouters
If the exposed module includes its own `<BrowserRouter>`, React Router throws
"You cannot render a `<Router>` inside another `<Router>`". Expose routes *without* a router;
only the standalone bootstrap wraps them in one.
:::

### Framework-agnostic: memory history plus sync

When remotes use different frameworks, or you do not want to share the router library, the
remote runs its own router with **memory history** (it does not touch the address bar) and
syncs with the host through a small contract:

```ts
// products/src/mount.tsx  (exposed as './mount')
import { createMemoryRouter, RouterProvider } from 'react-router';
import { createRoot } from 'react-dom/client';
import { routes } from './routes';

interface MountOptions {
  initialPath: string;                       // e.g. '/42'
  onNavigate: (path: string) => void;        // tell host to update the URL
}

export function mount(el: HTMLElement, opts: MountOptions) {
  const router = createMemoryRouter(routes, {
    initialEntries: [opts.initialPath],
  });
  const unsubscribe = router.subscribe((state) => {
    opts.onNavigate(state.location.pathname);  // remote moved: tell host
  });
  const root = createRoot(el);
  root.render(<RouterProvider router={router} />);

  return {
    navigate: (path: string) => router.navigate(path), // host moved: tell remote
    unmount: () => {
      unsubscribe();
      root.unmount();
    },
  };
}
```

```tsx
// shell: a generic wrapper for any mount()-style remote
type RemoteHandle = { navigate(p: string): void; unmount(): void };

function RemoteApp(
  { load, basePath }: { load: () => Promise<any>; basePath: string },
) {
  const ref = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const handle = useRef<RemoteHandle | null>(null);

  useEffect(() => {
    let cancelled = false;
    load().then(({ mount }) => {
      if (cancelled || !ref.current) return;
      handle.current = mount(ref.current, {
        initialPath: location.pathname.slice(basePath.length) || '/',
        onNavigate: (p: string) => {
          const next = basePath + p;
          if (next !== window.location.pathname) navigate(next);
        },
      });
    });
    return () => {
      cancelled = true;
      handle.current?.unmount();
    };
  }, []); // mount once

  useEffect(() => {
    // host URL changed (back button, header link) → tell the remote
    handle.current?.navigate(location.pathname.slice(basePath.length) || '/');
  }, [location.pathname]);

  return <div ref={ref} />;
}
```

:::concept Why only one owner of history
Two routers both writing to `window.history` race each other: each listens to `popstate`,
each pushes entries, and the back button starts skipping or looping. With memory history
in remotes, the browser history has a single writer (the host), and remotes are told what
the URL is. The guards (`next !== window.location.pathname`) stop infinite ping-pong between
the two `useEffect`s.
:::

## CSS Isolation

:::eli10 Painting your own room
If one roommate paints "all walls blue", every room in the flat turns blue. CSS is global
by default: a rule like `button { color: red }` from the cart team repaints the products
team's buttons too. Isolation means each team paints only inside their own room.
:::

Leaks happen in two directions: a remote's styles changing the host (or other remotes), and
the host's global styles changing the remote. Pick one or combine:

| Technique | How it isolates | Cost |
|-----------|-----------------|------|
| CSS Modules | Class names hashed at build | Global tags still leak in |
| Naming prefixes | Convention such as `.cart-` | Relies on discipline |
| CSS-in-JS with a prefix | Generated class names per app | Runtime cost for some libs |
| Shadow DOM | Real browser boundary | Portals, fonts, theming get harder |
| Cascade layers | Order, not isolation | Helps control precedence |

### CSS Modules with a per-app hash

```js
// webpack css-loader options in each remote
{
  loader: 'css-loader',
  options: {
    modules: {
      localIdentName: 'products__[local]__[hash:base64:5]',
    },
  },
}
```

```tsx
import styles from './ProductCard.module.css';
<article className={styles.card} />; // → class="products__card__x7Kd2"
```

### Prefixes and scoped resets

Never ship global element selectors from a remote. Scope everything under the remote's root:

```css
/* products/src/root.css */
.mfe-products {
  font: var(--font-body);
}
.mfe-products :where(h2) {   /* :where keeps specificity at 0 */
  margin-block: 0 0.5rem;
}
```

PostCSS plugins such as `postcss-prefix-selector` can add the prefix automatically to every
rule at build time.

### Shadow DOM

When a remote is wrapped as a Web Component (Chapter 8), rendering React into a shadow root
gives real isolation: outside styles do not get in, inside styles do not get out (inherited
properties like `color` and `font` and CSS custom properties *do* still cross the boundary).

```tsx
class ProductsElement extends HTMLElement {
  private root?: import('react-dom/client').Root;

  connectedCallback() {
    const shadow = this.attachShadow({ mode: 'open' });
    const style = document.createElement('link');
    style.rel = 'stylesheet';
    style.href = new URL('./products.css', import.meta.url).href;
    const mountPoint = document.createElement('div');
    shadow.append(style, mountPoint);
    this.root = createRoot(mountPoint);
    this.root.render(<ProductsApp />);
  }

  disconnectedCallback() {
    this.root?.unmount();
  }
}
customElements.define('mfe-products', ProductsElement);
```

:::warning Shadow DOM gotchas with React
- Styles injected into `document.head` (by many CSS-in-JS libraries) do not reach inside the
  shadow root; configure the library's style container (e.g. Emotion's `CacheProvider`
  with `container: shadowRoot`, styled-components' `StyleSheetManager target`).
- Portals (modals, tooltips) that render to `document.body` escape the shadow root and lose
  their styles. Render portals into a node inside the shadow root.
- `@font-face` declared inside a shadow root is ignored by some browsers; declare fonts
  globally in the host.
:::

### Sharing the design system

Isolation fights consistency: you want every MFE to *look* the same. The usual answer:

- **Design tokens** as CSS custom properties are defined once by the host on `:root`.
  Custom properties inherit through everything, including shadow roots, so every remote picks
  up colours, spacing and dark mode automatically (Chapter 3).
- The **component library** (`@shop/ui`) is shared as a federated singleton *or* bundled into
  each remote at a pinned version. Singleton keeps the page consistent and smaller; bundling
  lets each team upgrade on its own schedule. Most organisations share it as a singleton with
  a `requiredVersion` range on the same major.
- Component styles use a **prefix** (`.ui-button`) and **cascade layers** so app styles can
  override the library predictably.

```css
/* host: global, loaded once */
@layer reset, ui, app;

:root {
  --color-primary: #4f46e5;
  --space-2: 0.5rem;
}
[data-theme='dark'] {
  --color-primary: #818cf8;
}
```

## Shared Auth and Session

:::eli10 One key at the front door
When you visit a hotel, you check in once at the front desk and get one key card. You don't
check in again at the pool, the gym and the restaurant. The host is the front desk: it logs
the user in once, and every remote just asks "who is this guest?".
:::

Rules:

1. **Only the host performs login, logout and token refresh.** Remotes never redirect to the
   identity provider themselves.
2. Remotes get the user and a way to obtain a valid token through a **small, injected
   contract**, not by reading `localStorage` directly.
3. Prefer **httpOnly cookies or a BFF** so tokens are not readable by JavaScript at all
   (Chapter 13). Then remotes call APIs with `credentials: 'include'` and need no token.

```tsx
// packages/auth-contract/src/index.ts  (types + context, shared as singleton)
import { createContext, useContext } from 'react';

export interface AuthContract {
  user: { id: string; name: string; roles: string[] } | null;
  getAccessToken: () => Promise<string>; // always returns a fresh token
  login: (returnTo?: string) => void;
  logout: () => void;
}

export const AuthContext = createContext<AuthContract | null>(null);

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside the host AuthProvider');
  return ctx;
}
```

```tsx
// remote: an API client that asks the host for tokens
import { useAuth } from '@shop/auth-contract';

export function useOrdersApi() {
  const { getAccessToken } = useAuth();
  return {
    async list() {
      const token = await getAccessToken();
      const res = await fetch('/api/orders', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error(`Orders failed: ${res.status}`);
      return res.json();
    },
  };
}
```

```mermaid
sequenceDiagram
  participant U as User
  participant H as Host shell
  participant I as Identity provider
  participant R as Orders remote
  participant A as Orders API
  U->>H: open site
  H->>I: login with PKCE
  I-->>H: tokens
  H->>R: render with AuthContext
  R->>H: getAccessToken
  H-->>R: fresh token
  R->>A: GET orders with bearer token
  A-->>R: orders JSON
```

:::warning Do not pass raw tokens as props
`<OrdersApp token={token} />` freezes a token that will expire, and spreads it through
props where it can be logged. Pass a *function* (`getAccessToken`) so the host can refresh
silently, and keep the token in memory in the host.
:::

:::tip Authorisation still lives on the server
Hiding a button in a remote because `user.roles` lacks `admin` is a UX nicety. The API must
check permissions on every request. Never trust anything the browser says.
:::

## Shared Dependencies Governance

Without rules, after a year you have four React minor versions, two router majors and three
copies of a date library on one page. Governance is the set of agreements that prevents it.

:::eli10 One timetable for the school
If every class picked its own break time, the corridors would be chaos. The school sets one
timetable. Platform teams set one "dependency timetable": which versions everyone uses and
when they upgrade together.
:::

- **A platform-owned list of shared singletons** with allowed ranges, e.g. React `^19.2`,
  React Router `^7`, `@shop/ui` `^4`. Published as a config package (`@shop/mf-shared`) that
  every remote imports into its federation config, so the list is not copy-pasted.
- **Coordinated upgrades** for majors: the host first supports both, remotes migrate within a
  window, then the old range is dropped.
- **CI checks** that fail a remote build if it declares a shared library outside the allowed
  range or bundles a forbidden duplicate (Chapter 11 shows a bundle check).
- **An owner** for each shared package with a changelog and deprecation policy.

```ts
// packages/mf-shared/src/index.ts
type SharedConfig = Record<string, { singleton: boolean; requiredVersion: string }>;

export const sharedDeps: SharedConfig = {
  react: { singleton: true, requiredVersion: '^19.2.0' },
  'react-dom': { singleton: true, requiredVersion: '^19.2.0' },
  'react-router': { singleton: true, requiredVersion: '^7.0.0' },
  '@shop/ui': { singleton: true, requiredVersion: '^4.0.0' },
  '@shop/auth-contract': { singleton: true, requiredVersion: '^1.0.0' },
};

// any remote's config
new ModuleFederationPlugin({ name: 'cart', exposes: {/* ... */}, shared: sharedDeps });
```

## Error Isolation

One team's bug must not take down the page. Isolation works in layers:

```mermaid
flowchart TD
  A["Remote fails"] --> B["Where did it fail?"]
  B -->|"network or load"| C["import rejected"]
  B -->|"render"| D["component throws"]
  B -->|"event handler or async"| E["not caught by boundary"]
  C --> F["Error boundary fallback"]
  D --> F
  E --> G["window error handlers and try catch"]
  F --> H["Report with remote name"]
  G --> H
```

- **An error boundary around every remote** (Chapter 9's `RemoteBoundary`). The rest of the
  page stays interactive.
- **Errors in event handlers and async code** are *not* caught by boundaries. Remotes must
  handle their own, and report with their MFE name. A global `window.onerror` /
  `unhandledrejection` handler in the host is the last line, and can attribute errors by the
  script URL in the stack trace.
- **Timeouts** for loading: if a remote has not loaded in 5 seconds, show the fallback
  instead of an endless spinner.
- **No shared mutable globals**: a remote that monkey-patches `fetch` or `Array.prototype`
  affects everyone. Ban it in code review and lint rules.

```ts
// a load-with-timeout helper used by the host
export function withTimeout<T>(p: Promise<T>, ms: number, name: string) {
  return Promise.race([
    p,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`${name} timed out after ${ms}ms`)), ms),
    ),
  ]);
}

const Cart = lazy(() => withTimeout(import('cart/CartWidget'), 5000, 'cart'));
```

## Practice

:::question Q1. Two sibling MFEs need to react when the cart changes. Which communication option do you choose and why?
**Answer:** A typed event bus (custom events on `window` wrapped in a shared, typed
module), optionally with replay of the last value. Siblings have no common React parent that
should own cart state, events keep them decoupled, and typing plus documentation turns the
event into a versioned contract. If the count must survive refresh, the cart remote also
exposes a way to read the current value (or the data comes from the server).
:::

:::question Q2. Why is a single shared Redux store across all MFEs usually a bad idea?
**Answer:** It couples every team to every other team's state shape. Changing a slice in
one remote can break selectors in another at runtime, deploys stop being independent, and
the store becomes a "distributed monolith". Keep shared state to cross-cutting, read-mostly
data written only by the host (user, locale, flags), and keep domain state inside each MFE.
:::

:::question Q3. What happens if an exposed remote module contains its own `<BrowserRouter>`?
**Answer:** When rendered inside the host's router, React Router throws "You cannot render
a `<Router>` inside another `<Router>`". Even with different libraries, two routers writing
to `window.history` would fight. Expose route trees without a router; wrap them in a router
only in the standalone bootstrap, or use memory history and sync with the host.
:::

:::question Q4. What crosses a Shadow DOM boundary and what does not?
**Answer:** Selectors from outside do not match elements inside, and styles inside do not
leak out. But inherited properties (such as `color`, `font-family`) and CSS custom
properties do flow in from the host element. That is why design tokens as CSS variables
work well with shadow roots. Styles injected into `document.head` and portals rendered to
`document.body` do not reach inside, which is a common source of bugs.
:::

:::question Q5. Why pass `getAccessToken()` instead of a `token` prop to remotes?
**Answer:** Tokens expire. A function lets the host refresh tokens silently and always hand
out a valid one, keeps refresh logic in one place, and avoids copying the raw token into
props where it can be logged or held stale. Even better is a cookie or BFF setup where
JavaScript never sees the token.
:::

:::question Q6. Which errors does an error boundary around a remote not catch?
**Answer:** Errors in event handlers, in asynchronous code (timeouts, promise callbacks not
tied to rendering), during server rendering in some setups, and errors thrown in the boundary
itself. Remotes must try/catch their own async work, and the host should keep global
`error` and `unhandledrejection` handlers for attribution.
:::

:::question Q7. What does this log, in order?
```js
window.addEventListener('shop:ping', (e) => console.log('A', e.detail));
window.dispatchEvent(new CustomEvent('shop:ping', { detail: 1 }));
window.addEventListener('shop:ping', (e) => console.log('B', e.detail));
window.dispatchEvent(new CustomEvent('shop:ping', { detail: 2 }));
```
**Answer:**
```text
A 1
A 2
B 2
```
`dispatchEvent` is synchronous and only reaches listeners registered at that moment. B was
added after the first event, so it never sees `1`. This is the "late listener" problem.
:::

:::exercise Build a replaying, typed event bus hook
Using the `publish`/`subscribe` module from this chapter, write a React hook
`useShopEvent(type, initial)` that returns the latest payload of an event type, starts from
the replayed value if one exists, and cleans up on unmount.

**Solution**

```tsx
import { useEffect, useState } from 'react';
import { subscribe, type ShopEvents } from '@shop/events';

export function useShopEvent<K extends keyof ShopEvents>(
  type: K,
  initial: ShopEvents[K],
): ShopEvents[K] {
  const [value, setValue] = useState<ShopEvents[K]>(initial);
  useEffect(() => {
    // replay: true delivers the last published value immediately
    return subscribe(type, setValue, { replay: true });
  }, [type]);
  return value;
}

// usage
const cart = useShopEvent('cart:updated', { count: 0, total: 0 });
```

Why it works: `subscribe` returns its own unsubscribe function, which is exactly what
`useEffect` wants as a cleanup. Replay handles the late-listener problem, and generics tie
the payload type to the event name, so `cart.count` is a `number`.
:::

:::exercise Write the host side of URL sync for a memory-router remote
A remote exposes `mount(el, { initialPath, onNavigate })` returning `{ navigate, unmount }`.
Write a host component `<RemoteApp load basePath />` that mounts it once, keeps the browser
URL in sync when the remote navigates, and tells the remote when the browser URL changes
(e.g. the back button). Avoid infinite loops.

**Solution**

```tsx
import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router';

type Handle = { navigate(p: string): void; unmount(): void };

export function RemoteApp(
  { load, basePath }: { load: () => Promise<any>; basePath: string },
) {
  const el = useRef<HTMLDivElement>(null);
  const handle = useRef<Handle | null>(null);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const inner = pathname.slice(basePath.length) || '/';
  const innerRef = useRef(inner);
  innerRef.current = inner;

  useEffect(() => {
    let cancelled = false;
    load().then(({ mount }) => {
      if (cancelled || !el.current) return;
      handle.current = mount(el.current, {
        initialPath: innerRef.current,
        onNavigate: (p: string) => {
          if (p !== innerRef.current) navigate(basePath + p);
        },
      });
    });
    return () => {
      cancelled = true;
      handle.current?.unmount();
      handle.current = null;
    };
  }, [load, basePath, navigate]);

  useEffect(() => {
    handle.current?.navigate(inner);
  }, [inner]);

  return <div ref={el} />;
}
```

Why it works: there is a single writer to browser history (the host's `navigate`). The
remote reports moves through `onNavigate`; the host ignores reports that match the current
path, which breaks the loop. When the browser URL changes, the second effect forwards it.
The remote's memory router treats navigating to its current location as a no-op in practice;
if yours does not, add the same equality guard inside `navigate`. Pass a stable `load`
(defined outside the component) so the mount effect runs once.
:::

:::exercise Make a remote's styles leak-proof
The cart team's CSS contains `button { border-radius: 0 }` and `.title { color: red }`,
and both are breaking the host. Rewrite the setup so the cart's styles apply only inside the
cart, without Shadow DOM.

**Solution**

```css
/* cart/src/cart.module.css  (CSS Modules) */
.root :where(button) {
  border-radius: 0;
}
.title {
  color: var(--color-danger);
}
```

```tsx
// cart/src/CartWidget.tsx
import styles from './cart.module.css';

export default function CartWidget() {
  return (
    <section className={styles.root}>
      <h2 className={styles.title}>Your cart</h2>
      <button>Checkout</button>
    </section>
  );
}
```

```js
// cart css-loader options
modules: { localIdentName: 'cart__[local]__[hash:base64:5]' }
```

Why it works: CSS Modules rename `.root` and `.title` to unique hashed names, so they
cannot match host elements. The bare `button` selector is now nested under the cart's root
class, and `:where()` keeps its specificity at zero so host or design-system styles can
still win when they should. Colours come from shared tokens, keeping the look consistent.
:::

:::remember
- Communicate as little as possible, through explicit contracts: props first, then URL, then typed events; shared stores last and read-mostly.
- Custom events are synchronous and not stored; late listeners miss them unless you add replay.
- The host owns top-level routes and browser history; remotes own sub-routes and expose route trees without their own `BrowserRouter`.
- For framework-agnostic remotes, use memory history and sync with the host, guarding against loops.
- Isolate CSS with CSS Modules, prefixes, `:where()` and cascade layers, or Shadow DOM when you need a hard boundary.
- Share the look through design tokens as CSS custom properties and a singleton component library.
- Log in once in the host; give remotes `useAuth()` with `getAccessToken()`, and prefer httpOnly cookies or a BFF.
- Govern shared dependencies centrally and wrap every remote in an error boundary plus load timeouts.
:::
