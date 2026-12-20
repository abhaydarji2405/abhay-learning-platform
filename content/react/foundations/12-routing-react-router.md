# Routing with React Router 7

:::goals
- Understand client-side routing and how an SPA changes pages without reloading
- Know React Router 7's three modes: declarative, data and framework
- Build routes with `BrowserRouter`, `Routes`, `Route`, `Link` and `NavLink`
- Use URL params, nested routes, `Outlet`, index routes and layout routes
- Read and change the URL with `useNavigate`, `useParams`, `useSearchParams`, `useLocation`
- Load and mutate data with loaders and actions in data mode
- Build protected routes, 404 pages and lazy-loaded routes
:::

## What Client-Side Routing Is

:::eli10 A book with a magic table of contents
In a normal website, every page is a separate book: clicking a link means putting one
book back on the shelf and fetching another. With client-side routing, the whole site
is one magic book. When you touch a chapter in the table of contents, the book flips to
that page instantly, and the page number at the top (the URL) updates so you can
bookmark it or share it.
:::

**Routing** means showing different UI for different URLs. In a traditional
multi-page app, the **server** does routing: every link is a full HTTP request for a
new HTML page. In an SPA, **JavaScript** does routing:

1. The user clicks a link.
2. The router **prevents** the browser's full-page navigation.
3. It updates the URL using the **History API** (`history.pushState`).
4. It renders the components that match the new URL.
5. Back and forward buttons fire `popstate`, and the router renders the matching UI.

```mermaid
flowchart LR
  A["User clicks Link"] --> B["Router prevents page reload"]
  B --> C["history.pushState new URL"]
  C --> D["Router matches URL to routes"]
  D --> E["Render matching components"]
  F["Back button popstate"] --> D
```

```js
// What a router does under the hood (simplified)
document.addEventListener("click", (e) => {
  const a = e.target.closest("a");
  if (!a || a.origin !== location.origin) return;
  e.preventDefault();
  history.pushState({}, "", a.href);
  renderRoute(location.pathname);
});
window.addEventListener("popstate", () => renderRoute(location.pathname));
```

React does not include a router. **React Router** is the most widely used one.

:::note React Router 7 and the package name
React Router 7 (released late 2024) merged Remix into React Router. In v7, **everything
is imported from the `react-router` package**. The old `react-router-dom` package
still exists but only re-exports `react-router` to ease upgrades. New code should use:

```bash
npm install react-router
```

DOM-specific pieces like `RouterProvider` with `flushSync` support are also available
from `react-router/dom`.
:::

### The three modes

| Mode            | Setup                                         | You get                               |
|-----------------|-----------------------------------------------|---------------------------------------|
| **Declarative** | `<BrowserRouter>` + `<Routes>` / `<Route>`    | URL matching, links, navigation hooks |
| **Data**        | `createBrowserRouter` + `<RouterProvider>`    | Plus loaders, actions, pending states, error elements |
| **Framework**   | Vite plugin `@react-router/dev`, `routes.ts`  | Plus SSR, code splitting, type safety, file routes |

Each mode builds on the previous one. This chapter covers declarative and data modes.
Framework mode (the successor of Remix) is covered with SSR in Volume 3.

## Declarative Mode

:::eli10 Signposts on a road
Declarative mode is like putting signposts on a road: "If the path is `/about`, go to
the About house. If it is `/contact`, go to the Contact house." You just list the
signposts; the router reads the URL and follows the right one.
:::

### Setup

```jsx
// main.jsx
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import App from "./App.jsx";

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
```

`BrowserRouter` uses clean URLs (`/about`) and the History API. (`HashRouter` uses
`/#/about` for hosts that cannot rewrite URLs; `MemoryRouter` keeps the URL in memory
for tests.)

### Routes and Route

```jsx
// App.jsx
import { Routes, Route } from "react-router";
import Home from "./pages/Home.jsx";
import About from "./pages/About.jsx";
import Contact from "./pages/Contact.jsx";
import NotFound from "./pages/NotFound.jsx";

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/about" element={<About />} />
      <Route path="/contact" element={<Contact />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
```

`<Routes>` looks at the current URL, picks the **best matching** `<Route>` and renders
its `element`. Order does not matter: React Router ranks routes by specificity, so
`/about` beats `*`, and `/users/new` beats `/users/:id`.

### Link and NavLink

Never use `<a href>` for internal navigation: it reloads the page and throws away all
React state. Use `Link`:

```jsx
import { Link, NavLink } from "react-router";

function Nav() {
  return (
    <nav>
      <Link to="/">Home</Link>
      <Link to="/about">About</Link>

      {/* NavLink knows if it is active */}
      <NavLink
        to="/contact"
        className={({ isActive, isPending }) =>
          isActive ? "nav-link active" : isPending ? "nav-link pending" : "nav-link"
        }
      >
        Contact
      </NavLink>

      {/* end: only active on exactly "/", not on every child path */}
      <NavLink to="/" end>Dashboard</NavLink>
    </nav>
  );
}
```

`NavLink` automatically adds `aria-current="page"` to the active link, which helps
screen readers. By default it also gets an `active` class when active.

| Link prop      | What it does                                              |
|----------------|-----------------------------------------------------------|
| `to`           | Target path: string or `{ pathname, search, hash }`       |
| `replace`      | Replace the current history entry instead of pushing      |
| `state`        | Invisible data passed to the next page (`location.state`) |
| `relative`     | `"route"` (default) or `"path"` resolution of `..`        |
| `prefetch`     | Prefetch data/code (framework mode)                       |
| `viewTransition` | Animate with the View Transitions API                   |

:::concept Relative links
Paths without a leading slash are **relative to the current route**. Inside a route
at `/dashboard`, `<Link to="settings">` goes to `/dashboard/settings`, and
`<Link to="..">` goes to the parent route. This makes nested sections portable: you can
move the whole section to a different URL without changing its internal links.
:::

## URL Parameters

:::eli10 Fill-in-the-blank addresses
A route like `/users/:userId` is a fill-in-the-blank address: "/users/____." Whatever
is in the blank (`42`, `asha`) is handed to the page, so one page design can show any
user.
:::

```jsx
<Route path="/users/:userId" element={<UserPage />} />
<Route path="/teams/:teamId/members/:memberId" element={<Member />} />
```

```jsx
import { useParams } from "react-router";

function UserPage() {
  const { userId } = useParams(); // "/users/42" → { userId: "42" }
  return <h1>User #{userId}</h1>;
}
```

:::warning Params are always strings
`useParams()` returns strings (or `undefined`). Convert explicitly:
`const id = Number(userId)`. Validate them, since users can type anything into the URL.
:::

Other patterns:

```jsx
// Optional segment: matches "/categories" and "/en/categories"
<Route path=":lang?/categories" element={<Categories />} />

// Splat (catch-all): "/files/a/b/c.txt" → params["*"] === "a/b/c.txt"
<Route path="files/*" element={<FileViewer />} />
```

## Nested Routes and Outlet

:::eli10 A picture frame with a swappable photo
A nested route is like a picture frame (the layout) with a slot for a photo (the
child page). The frame stays on the wall; only the photo inside changes when you move
between child pages. `<Outlet />` is the slot.
:::

Routes can be nested. The child's path is joined to the parent's, and the parent
renders an **`<Outlet />`** where the matching child should appear.

```jsx
<Routes>
  <Route path="dashboard" element={<Dashboard />}>
    <Route index element={<Overview />} />          {/* /dashboard */}
    <Route path="projects" element={<Projects />} /> {/* /dashboard/projects */}
    <Route path="settings" element={<Settings />} /> {/* /dashboard/settings */}
  </Route>
</Routes>
```

```jsx
import { NavLink, Outlet } from "react-router";

function Dashboard() {
  return (
    <div className="dashboard">
      <aside>
        <NavLink to="." end>Overview</NavLink>
        <NavLink to="projects">Projects</NavLink>
        <NavLink to="settings">Settings</NavLink>
      </aside>
      <main>
        <Outlet /> {/* child route renders here */}
      </main>
    </div>
  );
}
```

```text
URL                    Rendered
/dashboard             Dashboard > Overview
/dashboard/projects    Dashboard > Projects
/dashboard/settings    Dashboard > Settings
```

### Index routes

An **index route** (`index`, no `path`) renders in the parent's outlet when the URL
matches the parent exactly. Think of it as the "default child." Index routes cannot
have children.

### Layout routes

A route **without a path** wraps its children in a layout without adding a URL segment.

```jsx
<Routes>
  <Route element={<MarketingLayout />}>
    <Route path="/" element={<Home />} />
    <Route path="/pricing" element={<Pricing />} />
  </Route>

  <Route element={<AppLayout />}>
    <Route path="/app" element={<AppHome />} />
    <Route path="/app/reports" element={<Reports />} />
  </Route>
</Routes>
```

`/` and `/pricing` share the marketing header; `/app/*` pages share the app shell.

### Prefix routes

A route with a `path` but no `element` just groups children under a URL prefix:

```jsx
<Route path="projects">
  <Route index element={<ProjectList />} />
  <Route path=":pid" element={<Project />} />
  <Route path=":pid/edit" element={<EditProject />} />
</Route>
```

:::tip Passing data to the outlet
A layout can share values with whatever child is rendered using
`<Outlet context={value} />`, and the child reads them with `useOutletContext()`.
This is handy for layout-level data like the current project.
:::

## Navigation and Location Hooks

### useNavigate: navigate in code

```jsx
import { useNavigate } from "react-router";

function LoginForm() {
  const navigate = useNavigate();

  async function handleSubmit(e) {
    e.preventDefault();
    await login(new FormData(e.currentTarget));
    navigate("/dashboard", { replace: true }); // replace: back won't return here
  }

  return (
    <form onSubmit={handleSubmit}>
      {/* ...fields */}
      <button type="button" onClick={() => navigate(-1)}>Back</button>
    </form>
  );
}
```

| Call                                       | Effect                                   |
|--------------------------------------------|------------------------------------------|
| `navigate("/path")`                        | Push a new entry                         |
| `navigate("/path", { replace: true })`     | Replace the current entry                |
| `navigate("/path", { state: { from } })`   | Pass invisible state                     |
| `navigate(-1)` / `navigate(1)`             | Go back / forward in history             |
| `navigate("..")`                           | Go to the parent route                   |

:::warning Do not navigate during render
Calling `navigate()` in the component body is a side effect during render. Call it in
event handlers or effects, or render `<Navigate to="/login" />`, which is the
declarative way to redirect while rendering.
:::

### useSearchParams: the query string

The query string (`?q=react&page=2`) is perfect for filters, sorting and pagination,
because it survives reloads and can be shared.

```jsx
import { useSearchParams } from "react-router";

function ProductSearch() {
  const [searchParams, setSearchParams] = useSearchParams();
  const q = searchParams.get("q") ?? "";
  const page = Number(searchParams.get("page") ?? 1);

  function handleQueryChange(e) {
    // Functional update keeps other params
    setSearchParams((prev) => {
      prev.set("q", e.target.value);
      prev.set("page", "1");
      return prev;
    }, { replace: true });
  }

  return (
    <>
      <input value={q} onChange={handleQueryChange} />
      <p>Page {page}</p>
      <button
        onClick={() =>
          setSearchParams((prev) => {
            prev.set("page", String(page + 1));
            return prev;
          })
        }
      >
        Next
      </button>
    </>
  );
}
```

:::concept The URL is state
Search params are state that lives in the URL instead of `useState`. Treat them as the
single source of truth for anything a user might want to bookmark or share (filters,
tabs, selected item, page). Do not copy them into `useState`; read them directly and
derive from them, just like props.
:::

### useLocation: where am I?

```jsx
import { useLocation } from "react-router";

function Debug() {
  const location = useLocation();
  // "/products?q=mug#reviews" →
  // { pathname: "/products", search: "?q=mug", hash: "#reviews",
  //   state: null, key: "a1b2c3" }
  return <pre>{JSON.stringify(location, null, 2)}</pre>;
}
```

Use it for analytics on route change, reading `location.state` (for example, "where
did the user come from before login?") and conditional UI based on the path.

## Data Mode: createBrowserRouter and RouterProvider

:::eli10 A waiter who brings the food before you sit
In declarative mode, you sit at the table (the page renders) and *then* order the food
(fetch data), so you stare at an empty plate for a while. In data mode, the waiter
starts cooking the moment you walk in the door (the URL changes), and you sit down when
the food is ready. That is what loaders do.
:::

Data mode defines routes as **objects** outside React, so the router knows the data
needs of every route before rendering.

```jsx
// main.jsx
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter } from "react-router";
import { RouterProvider } from "react-router/dom";
import Root from "./routes/Root.jsx";
import Home from "./routes/Home.jsx";
import ErrorPage from "./routes/ErrorPage.jsx";
import Contact, { contactLoader } from "./routes/Contact.jsx";
import EditContact, { editAction } from "./routes/EditContact.jsx";

const router = createBrowserRouter([
  {
    path: "/",
    Component: Root,
    ErrorBoundary: ErrorPage,
    children: [
      { index: true, Component: Home },
      {
        path: "contacts/:contactId",
        Component: Contact,
        loader: contactLoader,
      },
      {
        path: "contacts/:contactId/edit",
        Component: EditContact,
        loader: contactLoader,
        action: editAction,
      },
    ],
  },
]);

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
```

You can use `element: <Root />` and `errorElement: <ErrorPage />` instead of
`Component` / `ErrorBoundary`; both styles work.

:::tip You can still use JSX routes
`createRoutesFromElements(<Route ...>...</Route>)` converts JSX route definitions to
objects, so you can keep the familiar JSX shape with data mode features.
:::

### Loaders: data before render

A **loader** runs before the route renders, on every navigation to it. Its return value
is available through `useLoaderData()`.

```jsx
// routes/Contact.jsx
import { useLoaderData, data } from "react-router";

export async function contactLoader({ params, request }) {
  const res = await fetch(`/api/contacts/${params.contactId}`, {
    signal: request.signal, // aborted if the user navigates away
  });
  if (res.status === 404) {
    throw data("Contact not found", { status: 404 });
  }
  return res.json(); // plain objects are fine in v7
}

export default function Contact() {
  const contact = useLoaderData();
  return (
    <div>
      <h1>{contact.first} {contact.last}</h1>
      <p>{contact.email}</p>
    </div>
  );
}
```

Benefits over fetching in `useEffect`:

- **No waterfalls**: parent and child loaders run **in parallel** on navigation.
- **No loading flicker** inside the page: the new page renders with data ready.
- **Race conditions handled**: stale navigations are cancelled via `request.signal`.
- **Errors go to the nearest `ErrorBoundary`** automatically.

### Pending UI

While loaders run, the old page stays on screen. Show progress with `useNavigation`:

```jsx
import { Outlet, useNavigation } from "react-router";

export default function Root() {
  const navigation = useNavigation(); // state: "idle" | "loading" | "submitting"
  return (
    <div className={navigation.state === "loading" ? "dimmed" : ""}>
      <Header />
      <Outlet />
    </div>
  );
}
```

### Actions: mutations

An **action** handles non-GET submissions (POST, PUT, PATCH, DELETE) to a route. Use the
router's `<Form>` component: it submits to the route's action without a page reload,
then React Router **automatically re-runs the loaders** on the page so the UI shows
fresh data.

```jsx
// routes/EditContact.jsx
import { Form, redirect, useLoaderData, useNavigation } from "react-router";

export async function editAction({ request, params }) {
  const formData = await request.formData();
  const updates = Object.fromEntries(formData);
  if (!updates.email?.includes("@")) {
    return { errors: { email: "Invalid email" } }; // read with useActionData
  }
  await fetch(`/api/contacts/${params.contactId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(updates),
  });
  return redirect(`/contacts/${params.contactId}`);
}

export default function EditContact() {
  const contact = useLoaderData();
  const navigation = useNavigation();
  const saving = navigation.state === "submitting";

  return (
    <Form method="post">
      <input name="first" defaultValue={contact.first} />
      <input name="email" defaultValue={contact.email} />
      <button disabled={saving}>{saving ? "Saving…" : "Save"}</button>
    </Form>
  );
}
```

```mermaid
sequenceDiagram
  participant U as User
  participant F as Form
  participant A as Route action
  participant L as Route loaders
  participant UI as Page
  U->>F: Submit
  F->>A: request with formData
  A-->>F: redirect or data
  F->>L: Revalidate loaders
  L-->>UI: Fresh data renders
```

:::tip useFetcher for in-place mutations
`<Form>` causes a navigation. For actions that should not navigate (a "like" button,
marking a todo done, inline edits in a list), use `const fetcher = useFetcher()` and
`<fetcher.Form method="post" action="/todos/1">`. Each fetcher has its own `state`
and `data`, so many can run at once.
:::

### Error boundaries for routes

```jsx
// routes/ErrorPage.jsx
import { isRouteErrorResponse, useRouteError, Link } from "react-router";

export default function ErrorPage() {
  const error = useRouteError();

  if (isRouteErrorResponse(error)) {
    return (
      <div>
        <h1>{error.status} {error.statusText}</h1>
        <p>{error.data}</p>
        <Link to="/">Go home</Link>
      </div>
    );
  }
  return <h1>Something went wrong: {error?.message ?? "Unknown error"}</h1>;
}
```

Any error thrown in a loader, action or component **renders the nearest route
`ErrorBoundary`** in place of that route, while parent layouts keep working.

## Protected Routes

:::eli10 A bouncer at the door
Some rooms in a club are members-only. A bouncer at the door checks your card. No
card? You are sent to the front desk (the login page), and they remember which room you
wanted so they can send you there after you sign up.
:::

### Declarative mode: a guard component

```jsx
import { Navigate, Outlet, useLocation } from "react-router";
import { useAuth } from "./auth.jsx";

function RequireAuth() {
  const { user } = useAuth();
  const location = useLocation();

  if (!user) {
    // Remember where they wanted to go
    return <Navigate to="/login" replace state={{ from: location }} />;
  }
  return <Outlet />;
}

// Routes
<Routes>
  <Route path="/login" element={<Login />} />
  <Route element={<RequireAuth />}>
    <Route path="/account" element={<Account />} />
    <Route path="/orders" element={<Orders />} />
  </Route>
</Routes>
```

```jsx
// After a successful login, send them back
import { useLocation, useNavigate } from "react-router";

function Login() {
  const navigate = useNavigate();
  const location = useLocation();
  const from = location.state?.from?.pathname ?? "/";

  async function handleLogin(formData) {
    await signIn(formData);
    navigate(from, { replace: true });
  }
  return <form action={handleLogin}>{/* fields */}</form>;
}
```

### Data mode: redirect in a loader

In data mode, check before any component renders, so protected data is never fetched:

```js
import { redirect } from "react-router";

async function requireUser(request) {
  const user = await getCurrentUser();
  if (!user) {
    const from = new URL(request.url).pathname;
    throw redirect(`/login?from=${encodeURIComponent(from)}`);
  }
  return user;
}

const router = createBrowserRouter([
  {
    path: "/account",
    loader: async ({ request }) => {
      const user = await requireUser(request);
      return { user };
    },
    Component: Account,
  },
]);
```

:::note Middleware
React Router 7.9 stabilised **middleware**: functions that run before loaders and
actions for a whole branch of routes. Auth checks are a natural fit, so you do not have
to repeat `requireUser` in every loader. It requires opting in with a future flag in
some versions; check the docs for your release.
:::

:::warning Frontend guards are not security
A protected route only hides UI. Anyone can call your API directly. The **server must
check authentication and authorisation** on every request. Frontend guards are for user
experience.
:::

## 404 Pages

Use a **splat route** `path="*"` as a catch-all. It has the lowest rank, so it only
matches when nothing else does.

```jsx
// Declarative
<Route path="*" element={<NotFound />} />

// Data mode: inside the root's children
{ path: "*", Component: NotFound }
```

```jsx
import { Link, useLocation } from "react-router";

function NotFound() {
  const { pathname } = useLocation();
  return (
    <section>
      <h1>Page not found</h1>
      <p>No page at <code>{pathname}</code>.</p>
      <Link to="/">Back to home</Link>
    </section>
  );
}
```

In data mode, URLs that match no route at all render the root `ErrorBoundary` with a
404 route error response, so `isRouteErrorResponse(error) && error.status === 404`
also works. Nested splats (`dashboard/*` child `path="*"`) can show section-specific
404 pages inside the layout.

## Lazy Routes

:::eli10 Only unpack the suitcase you need
When you go on holiday, you do not unpack every suitcase on the first day. You open the
one you need today. Lazy routes do the same: the code for the Settings page is only
downloaded when someone actually visits Settings.
:::

Splitting each route into its own JavaScript chunk makes the first page load smaller.

### Declarative mode: React.lazy + Suspense

```jsx
import { lazy, Suspense } from "react";
import { Routes, Route } from "react-router";

const Reports = lazy(() => import("./pages/Reports.jsx")); // default export

export default function App() {
  return (
    <Suspense fallback={<p>Loading page…</p>}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/reports" element={<Reports />} />
      </Routes>
    </Suspense>
  );
}
```

### Data mode: the lazy property

```jsx
const router = createBrowserRouter([
  {
    path: "/",
    Component: Root,
    children: [
      { index: true, Component: Home },
      {
        path: "reports",
        lazy: async () => {
          const mod = await import("./routes/reports.jsx");
          return { Component: mod.default, loader: mod.loader };
        },
      },
    ],
  },
]);
```

React Router loads the route module **and** runs its loader in parallel as soon as the
navigation starts. No Suspense boundary is needed; the previous page stays visible with
`useNavigation().state === "loading"`. Newer 7.x versions also accept an object form
(`lazy: { Component: async () => ..., loader: async () => ... }`) to load each piece
separately.

:::tip What to split
Split by route first: it gives the biggest win for the least effort. Keep the landing
page and the app shell in the main bundle. Lazy-load heavy, rarely visited pages
(admin, reports, settings) and heavy libraries (charts, editors). Volume 3 covers
code-splitting strategy in depth.
:::

## Declarative vs Data Mode

| Topic                    | Declarative mode            | Data mode                           |
|--------------------------|-----------------------------|-------------------------------------|
| Route definition         | JSX `<Route>` in components | Objects in `createBrowserRouter`    |
| Data fetching            | In components (effects, TanStack Query) | Loaders, before render  |
| Mutations                | Your own handlers           | Actions + `<Form>`, `useFetcher`    |
| Pending UI               | Your own state              | `useNavigation`, fetcher state      |
| Errors                   | Your own error boundaries   | Route `ErrorBoundary` per route     |
| Code splitting           | `React.lazy` + `Suspense`   | `lazy` route property               |
| Good for                 | Simple apps, migrations     | Data-heavy SPAs, dashboards         |

## Practice

:::question Q1. What is client-side routing and how does it work?
**Answer:** JavaScript, not the server, decides what to show for a URL. The router
intercepts link clicks, prevents the full-page load, updates the URL with
`history.pushState`, and renders the matching components. It listens to `popstate` for
the back and forward buttons.
:::

:::question Q2. Why should you use `<Link>` instead of `<a href>` for internal links?
**Answer:** A plain `<a>` causes a full page reload, which re-downloads the app and
destroys all in-memory state. `<Link>` renders an `<a>` (good for accessibility and
"open in new tab") but intercepts the click and navigates client-side.
:::

:::question Q3. What is the difference between an index route and a layout route?
**Answer:** An index route (`index`, no path) is the default child that renders in the
parent's `<Outlet />` when the URL matches the parent exactly. A layout route has no
path but has an element and children; it wraps the children in shared UI without
adding a URL segment.
:::

:::question Q4. Which package do you import React Router 7 from?
**Answer:** `react-router`. In v7, `react-router-dom` was merged into `react-router`;
the old package only re-exports it for compatibility. DOM-specific exports such as
`RouterProvider` are also available from `react-router/dom`.
:::

:::question Q5. What are the advantages of loaders over fetching in useEffect?
**Answer:** Loaders start fetching as soon as navigation begins (before render), run in
parallel for nested routes (no waterfalls), cancel stale requests, keep the old page
visible with pending state instead of empty flashes, and send errors to route error
boundaries. Actions automatically revalidate loader data after mutations.
:::

:::question Q6. When should state live in search params instead of useState?
**Answer:** When users should be able to bookmark, share, reload or use back/forward
with it: filters, sort order, search query, pagination, selected tab. Read it directly
from `useSearchParams` rather than copying it into `useState`.
:::

:::question Q7. Are protected routes a security measure?
**Answer:** No. They improve user experience by hiding pages and redirecting to login.
Anyone can call the backend API directly, so the server must authenticate and authorise
every request.
:::

:::exercise Blog with nested routes
Build routes for: `/` (home), `/posts` (list), `/posts/:slug` (post), `/posts/new`
(editor), all inside a `Layout` with a header. Add a 404 page. Use declarative mode.

**Solution**

```jsx
import { Routes, Route, Outlet, Link, NavLink, useParams } from "react-router";

function Layout() {
  return (
    <>
      <header>
        <Link to="/">My Blog</Link>
        <NavLink to="/posts">Posts</NavLink>
        <NavLink to="/posts/new">Write</NavLink>
      </header>
      <main><Outlet /></main>
    </>
  );
}

function Post() {
  const { slug } = useParams();
  return <h1>Post: {slug}</h1>;
}

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<h1>Home</h1>} />
        <Route path="posts">
          <Route index element={<h1>All posts</h1>} />
          <Route path="new" element={<h1>Editor</h1>} />
          <Route path=":slug" element={<Post />} />
        </Route>
        <Route path="*" element={<h1>Not found</h1>} />
      </Route>
    </Routes>
  );
}
```

Why it works: `Layout` is a pathless layout route; `posts` is a prefix route with an
index child. `/posts/new` matches the static `new` route over `:slug` because static
segments rank higher.
:::

:::exercise Paginated list driven by the URL
Build `UserList` that reads `?page=` and `?sort=` from the URL, shows 5 users per
page from a static array, and has Prev/Next buttons and a sort select that update the
URL.

**Solution**

```jsx
import { useSearchParams } from "react-router";

const USERS = Array.from({ length: 23 }, (_, i) => ({
  id: i + 1,
  name: `User ${String(i + 1).padStart(2, "0")}`,
}));
const PAGE_SIZE = 5;

export default function UserList() {
  const [params, setParams] = useSearchParams();
  const sort = params.get("sort") === "desc" ? "desc" : "asc";
  const totalPages = Math.ceil(USERS.length / PAGE_SIZE);
  const page = Math.min(Math.max(Number(params.get("page")) || 1, 1), totalPages);

  const sorted = USERS.toSorted((a, b) =>
    sort === "asc" ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name),
  );
  const visible = sorted.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  function update(key, value) {
    setParams((prev) => {
      prev.set(key, String(value));
      if (key === "sort") prev.set("page", "1");
      return prev;
    });
  }

  return (
    <div>
      <select value={sort} onChange={(e) => update("sort", e.target.value)}>
        <option value="asc">A → Z</option>
        <option value="desc">Z → A</option>
      </select>
      <ul>{visible.map((u) => <li key={u.id}>{u.name}</li>)}</ul>
      <button disabled={page === 1} onClick={() => update("page", page - 1)}>
        Prev
      </button>
      <span> {page} / {totalPages} </span>
      <button disabled={page === totalPages} onClick={() => update("page", page + 1)}>
        Next
      </button>
    </div>
  );
}
```

Why it works: the URL is the only state. Invalid values (`?page=abc`, `?page=99`) are
clamped during render. Reloading or sharing the URL shows the same page.
:::

:::exercise Data mode with loader, action and error page
Create a data router with a `/notes/:id` route whose loader fetches a note (throwing a
404 if missing) and whose action deletes it and redirects to `/`. Show a pending
state on the delete button and an error page for 404s.

**Solution**

```jsx
import {
  createBrowserRouter, Form, redirect, data,
  useLoaderData, useNavigation, useRouteError, isRouteErrorResponse,
} from "react-router";
import { RouterProvider } from "react-router/dom";

const notes = new Map([["1", { id: "1", text: "Learn loaders" }]]);

async function noteLoader({ params }) {
  const note = notes.get(params.id);
  if (!note) throw data("Note not found", { status: 404 });
  return note;
}

async function noteAction({ params, request }) {
  if (request.method === "DELETE") {
    notes.delete(params.id);
    return redirect("/");
  }
  return null;
}

function Note() {
  const note = useLoaderData();
  const navigation = useNavigation();
  const deleting = navigation.state === "submitting";
  return (
    <div>
      <p>{note.text}</p>
      <Form method="delete">
        <button disabled={deleting}>{deleting ? "Deleting…" : "Delete"}</button>
      </Form>
    </div>
  );
}

function NoteError() {
  const error = useRouteError();
  if (isRouteErrorResponse(error) && error.status === 404) {
    return <p>{error.data}</p>;
  }
  return <p>Unexpected error.</p>;
}

const router = createBrowserRouter([
  { path: "/", element: <p>Home</p> },
  {
    path: "/notes/:id",
    Component: Note,
    loader: noteLoader,
    action: noteAction,
    ErrorBoundary: NoteError,
  },
]);

export default function App() {
  return <RouterProvider router={router} />;
}
```

Why it works: the loader runs before `Note` renders and throws a route error response
for missing notes, which renders `NoteError`. `<Form method="delete">` calls the
route action; while it runs, `useNavigation().state` is `"submitting"`; the action's
`redirect` navigates home.
:::

:::remember
- Client-side routing intercepts links, updates the URL with the History API and renders
  matching components, with no page reload.
- In v7, import everything from `react-router`; `react-router-dom` is merged into it.
- Declarative mode: `BrowserRouter`, `Routes`, `Route`, `Link`, `NavLink`.
- Nested routes render into `<Outlet />`; index routes are default children; pathless
  layout routes share UI.
- Hooks: `useParams` (strings), `useSearchParams` (URL as state), `useNavigate`,
  `useLocation`.
- Data mode: `createBrowserRouter` + `RouterProvider`; loaders fetch before render;
  actions handle `<Form>` submissions and revalidate.
- Protect routes with a guard + `<Navigate>` or a loader `redirect`, and always enforce
  security on the server.
- Use `path="*"` for 404s and lazy routes to split code per page.
:::
