# React Server Components & Server Actions

:::goals
- Build a clear mental model of Server Components vs Client Components
- Apply the `"use client"` boundary rules and know what props can cross it
- Compose server and client components with the children pattern
- Fetch data in async Server Components, in parallel and with streaming
- Write Server Functions with `"use server"` and use them in forms
- Understand caching and revalidation in Next.js App Router 15 and 16
- Secure Server Actions and know when RSC is not the right fit
:::

:::note Where RSC runs
React Server Components are a React feature, but you use them through a framework that
implements the bundler and server parts. This chapter uses **Next.js App Router
(versions 15/16)**, the most widely used RSC framework. React Router and other
frameworks have been adding RSC support too.
:::

## The mental model

:::eli10 A restaurant kitchen and the table
Some work happens in the kitchen (the server): chopping, cooking, using the big knives
and the secret recipe book. The customer only gets the finished plate. Other work
happens at the table (the browser): adding salt, cutting your food, asking for more.
Server Components are the kitchen; Client Components are what happens at the table.
The kitchen's tools never leave the kitchen.
:::

There are two kinds of components:

| | Server Component | Client Component |
|---|---|---|
| Runs | On the server only (at build or per request) | On the server for SSR **and** in the browser |
| Ships JS to browser | **No** | Yes |
| Can be `async` and `await` data | Yes | No (use `use()` or a library) |
| Access DB, files, secrets | Yes | No |
| `useState`, `useEffect`, event handlers | No | Yes |
| Browser APIs (`window`, `localStorage`) | No | Yes (after mount) |
| Marked by | Default in App Router | `"use client"` at the top of the file |

```jsx
// app/products/page.jsx — a Server Component (the default)
import { db } from "@/lib/db";
import { AddToCartButton } from "./AddToCartButton";

export default async function ProductsPage() {
  const products = await db.product.findMany({ take: 20 }); // direct DB access

  return (
    <ul>
      {products.map(p => (
        <li key={p.id}>
          {p.name} — ${p.price}
          <AddToCartButton productId={p.id} /> {/* interactive island */}
        </li>
      ))}
    </ul>
  );
}
```

```jsx
// app/products/AddToCartButton.jsx — a Client Component
"use client";
import { useState } from "react";

export function AddToCartButton({ productId }) {
  const [added, setAdded] = useState(false);
  return (
    <button onClick={() => setAdded(true)}>{added ? "Added" : "Add to cart"}</button>
  );
}
```

The database library, the query and the list rendering **never reach the browser**. Only
`AddToCartButton`'s code is shipped.

:::concept What the server actually sends
Server Components render to the **RSC payload**: a compact serialized description of the
UI tree. For Server Components it contains their **output** (elements, text). For Client
Components it contains a **reference** ("module X, export Y") plus the serialized props.
The framework uses the payload to (1) produce HTML for the first load (SSR) and (2)
update the page on navigation without a full reload. On the client, React merges the
payload into the tree, keeping client state.
:::

```text
RSC payload (conceptual):
["ul", null, [
  ["li", {key:"1"}, ["Shoes — $50", ["$client:AddToCartButton", {productId:1}]]],
  ...
]]
```

:::warning "Server Component" doesn't mean "SSR"
SSR turns components into HTML. RSC is about **which components run where**. Client
Components are still server-rendered to HTML on the first load; Server Components never
run in the browser at all. You can have RSC without per-request SSR (for example, at
build time).
:::

## The `"use client"` boundary rules

:::eli10 A door between the kitchen and the dining room
`"use client"` is a door. Everything on the dining-room side of the door (that file and
everything it imports) is table work and goes to the browser. You don't need a door on
every plate — one door per entry point is enough.
:::

1. `"use client"` goes at the **top of a file**, before imports. It marks that module
   (and **everything it imports**) as client code.
2. You only need it at the **entry points** — components rendered by a Server
   Component. Child components imported by a Client Component are client code
   automatically.
3. A Client Component **cannot import** a Server Component. (The import would pull
   server code into the browser bundle.) It can **receive** one as a prop or `children`.
4. Props passed from server to client must be **serializable**.
5. Keep the boundary **as low as possible**: make the small interactive leaf a client
   component, not the whole page.

```jsx
// Bad: the whole page becomes client code because of one button
"use client";
export default function Page() { /* fetches in effects, ships everything */ }

// Good: the page stays on the server; only the button is client
export default async function Page() {
  const data = await getData();
  return <Article data={data} actions={<LikeButton id={data.id} />} />;
}
```

:::tip Protect server-only code
Add `import "server-only";` at the top of modules that must never be bundled for the
client (database access, secret-reading code). If a Client Component imports it, the
build fails with a clear error. Environment variables without the `NEXT_PUBLIC_` prefix
are not exposed to client bundles in Next.js.
:::

## What can cross the boundary

| Can be passed as props (server → client) | Cannot |
|---|---|
| Strings, numbers, booleans, `null`, `undefined`, BigInt | Regular functions / event handlers |
| Plain objects and arrays of serializable values | Class instances (e.g. a DB model object with methods) |
| `Date`, `Map`, `Set`, typed arrays | Symbols (except global ones from `Symbol.for`) |
| JSX elements, including rendered Server Components | DOM nodes, React context values |
| **Promises** (the client reads them with `use()`) | Closures over server variables |
| **Server Functions** (`"use server"`) | |

```jsx
// Server Component
export default async function Page() {
  const user = await db.user.find(1); // ORM object with methods

  return (
    <Profile
      user={{ id: user.id, name: user.name }} // plain, minimal object
      onSave={saveProfile}                    // OK only if saveProfile is "use server"
    />
  );
}
```

:::warning Don't over-share
Everything you pass to a Client Component is serialized into the page and visible in
the browser. Passing a full `user` row can leak `passwordHash` or internal fields. Pass
only the fields the component needs (a "DTO"). Next.js and React also offer experimental
"taint" APIs to block specific objects from being passed to the client.
:::

## Composing server and client components

### The children pattern

A Client Component can't import a Server Component, but it can **render one it was
given**:

```jsx
// Sidebar.jsx
"use client";
import { useState } from "react";

export function CollapsibleSidebar({ children }) {
  const [open, setOpen] = useState(true);
  return (
    <aside>
      <button onClick={() => setOpen(o => !o)}>{open ? "Hide" : "Show"}</button>
      {open && children}
    </aside>
  );
}
```

```jsx
// layout.jsx (Server Component)
import { CollapsibleSidebar } from "./Sidebar";
import { RecentOrders } from "./RecentOrders"; // async Server Component

export default function Layout({ children }) {
  return (
    <div className="layout">
      <CollapsibleSidebar>
        <RecentOrders /> {/* rendered on the server, passed in as finished output */}
      </CollapsibleSidebar>
      <main>{children}</main>
    </div>
  );
}
```

The **server** decides what `RecentOrders` renders; the client only decides whether to
show it. This is the same "lift content up" idea from Chapter 1.

```mermaid
flowchart TD
  L["Layout - server"] --> S["CollapsibleSidebar - client"]
  L --> R["RecentOrders - server"]
  R -.->|"passed as children"| S
  L --> M["Page content - server"]
  M --> B["LikeButton - client"]
```

### Context providers

Context doesn't work in Server Components. Wrap providers in a Client Component and
render it from the root layout, passing the rest of the app as `children`:

```jsx
// app/providers.jsx
"use client";
export function Providers({ children }) {
  return <ThemeProvider><QueryProvider>{children}</QueryProvider></ThemeProvider>;
}

// app/layout.jsx (server)
export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body><Providers>{children}</Providers></body>
    </html>
  );
}
```

`children` stay Server Components even though they are rendered inside a client
provider.

## Data fetching in Server Components

:::eli10 The chef goes straight to the pantry
A client-side app is like a waiter running back and forth to the kitchen for each
ingredient. A Server Component is the chef standing right next to the pantry: no running,
no waiting on the slow hallway (the network).
:::

```jsx
// Sequential (waterfall): second request waits for the first
const user = await getUser(id);
const orders = await getOrders(id);

// Parallel: start both, then wait
const [user, orders] = await Promise.all([getUser(id), getOrders(id)]);
```

### Streaming with Suspense

Move slow data into its own async component inside `<Suspense>` so the rest of the
page streams immediately (Chapter 10):

```jsx
export default async function Dashboard() {
  const user = await getUser(); // fast, needed for the header
  return (
    <>
      <h1>Welcome, {user.name}</h1>
      <Suspense fallback={<ChartSkeleton />}>
        <RevenueChart /> {/* async Server Component with slow query */}
      </Suspense>
    </>
  );
}
```

In Next.js, a `loading.jsx` file next to `page.jsx` wraps the page in a Suspense
boundary automatically.

### Passing a promise to the client

Start fetching on the server and let a Client Component unwrap it with `use()`:

```jsx
// Server Component
export default function Page() {
  const commentsPromise = getComments(); // not awaited
  return (
    <Suspense fallback={<p>Loading comments…</p>}>
      <Comments commentsPromise={commentsPromise} />
    </Suspense>
  );
}

// Comments.jsx
"use client";
import { use } from "react";
export function Comments({ commentsPromise }) {
  const comments = use(commentsPromise);
  return comments.map(c => <p key={c.id}>{c.text}</p>);
}
```

### Deduplicating with `cache`

```jsx
import { cache } from "react";

export const getUser = cache(async id => db.user.findUnique({ where: { id } }));
// Layout, page and a nested component can all call getUser(id) during one request;
// the query runs once.
```

`React.cache` memoizes per **server request** (only in Server Components). Next.js also
deduplicates identical `fetch` calls during a render.

## Server Functions and Server Actions

:::eli10 A walkie-talkie to the kitchen
The table can't cook, but it has a walkie-talkie to the kitchen: "Please add a dessert
to table 5." A Server Function is that walkie-talkie: the browser calls a function, and
it runs on the server.
:::

A **Server Function** is an async function marked with `"use server"`. The client gets a
reference; calling it sends an HTTP POST to the server, runs the function there, and
returns the serialized result. When used as a form `action` (or in a transition), React
calls it a **Server Action**.

```jsx
// app/actions.js — every export is a Server Function
"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";

const PostSchema = z.object({
  title: z.string().trim().min(3).max(120),
  body: z.string().trim().min(1).max(10_000),
});

export async function createPost(prevState, formData) {
  const session = await auth();
  if (!session) return { error: "Please sign in" };

  const parsed = PostSchema.safeParse({
    title: formData.get("title"),
    body: formData.get("body"),
  });
  if (!parsed.success) {
    return {
      error: "Please fix the form",
      fieldErrors: z.flattenError(parsed.error).fieldErrors,
    };
  }

  const post = await db.post.create({
    data: { ...parsed.data, authorId: session.userId },
  });

  revalidatePath("/posts");        // refresh cached pages that list posts
  redirect(`/posts/${post.id}`);   // navigate (throws internally; call it last)
}
```

```jsx
// app/posts/new/NewPostForm.jsx
"use client";
import { useActionState } from "react";
import { createPost } from "@/app/actions";

export function NewPostForm() {
  const [state, formAction, isPending] = useActionState(createPost, {});
  return (
    <form action={formAction}>
      <input name="title" aria-label="Title" />
      <textarea name="body" aria-label="Body" />
      <button disabled={isPending}>{isPending ? "Publishing…" : "Publish"}</button>
      {state.error && <p role="alert">{state.error}</p>}
    </form>
  );
}
```

Facts to remember:

- Forms using Server Actions are **progressively enhanced**: in Next.js, a form rendered
  by a Server Component submits even before JavaScript loads; in Client Components,
  submissions made before hydration are queued and sent once React is ready.
- You can also call a Server Function from an event handler:
  `startTransition(async () => { await likePost(id); })`.
- Inline Server Functions are allowed inside Server Components:
  `async function save() { "use server"; ... }`. Values they close over are encrypted
  and sent to the client, then back.
- Arguments and return values must be serializable.

## Caching and revalidation in Next.js App Router

:::eli10 The fridge, again
Caching is keeping cooked food in the fridge so you don't cook it again for every guest.
Revalidation is deciding when that food is too old and must be cooked fresh.
:::

Caching is the part of the App Router that changed most between versions. Know the
direction of travel, and always check the docs for your exact version.

### Next.js 15: "uncached by default" for data

Next.js 15 changed several defaults from version 14:

- `fetch` requests are **not cached** by default. Opt in per request:
  `fetch(url, { cache: "force-cache" })` or `fetch(url, { next: { revalidate: 3600 } })`.
- `GET` Route Handlers are not cached by default.
- The client-side Router Cache no longer reuses page data on navigation by default
  (pages re-fetch; layouts and loading states are still reused).
- Routes without dynamic APIs (`cookies()`, `headers()`, search params) are still
  **prerendered statically** at build time.

```jsx
// Next.js 15 style
const res = await fetch("https://api.example.com/posts", {
  next: { revalidate: 300, tags: ["posts"] }, // cache 5 min, tag for invalidation
});

// Route segment config for the whole route
export const revalidate = 300;
```

```js
// In a Server Action after a change:
"use server";
import { revalidatePath, revalidateTag } from "next/cache";

export async function publish() {
  await db.post.update(/* ... */);
  revalidateTag("posts");         // everything tagged "posts" becomes stale
  revalidatePath("/blog");        // or refresh a specific path
}
```

### Next.js 16: Cache Components and `"use cache"`

Next.js 16 introduced an opt-in model called **Cache Components**
(`cacheComponents: true` in `next.config`). In this model:

- Code runs **dynamically by default** (per request); you mark what to cache with the
  **`"use cache"`** directive at file, component or function level.
- `cacheLife("hours")` sets how long a cached entry lives; `cacheTag("posts")` tags it.
- Dynamic content that isn't cached should sit inside `<Suspense>` so the static parts
  can be prerendered as a shell (this is how partial pre-rendering works in Next.js 16).
- `revalidateTag(tag, profile)` takes a cache-life profile as a second argument (for
  stale-while-revalidate behaviour), and a new **`updateTag(tag)`** (Server Actions only)
  expires and refreshes data immediately so the user sees their own change
  ("read-your-writes").

```jsx
// Next.js 16 with cacheComponents enabled
import { cacheLife, cacheTag } from "next/cache";

async function getPosts() {
  "use cache";
  cacheLife("hours");
  cacheTag("posts");
  return db.post.findMany({ orderBy: { createdAt: "desc" } });
}

export default async function BlogPage() {
  const posts = await getPosts(); // cached, part of the static shell
  return (
    <>
      <PostList posts={posts} />
      <Suspense fallback={<p>Loading your drafts…</p>}>
        <MyDrafts /> {/* reads cookies(): dynamic, streamed per request */}
      </Suspense>
    </>
  );
}
```

```js
"use server";
import { updateTag } from "next/cache";

export async function createPostAction(formData) {
  await db.post.create(/* ... */);
  updateTag("posts"); // the author sees the new post right away
}
```

:::warning Version-specific details
Caching APIs moved quickly: `unstable_cache`, segment configs like
`export const dynamic`, the `revalidate` export and the `"use cache"` family behave
differently between Next.js 14, 15 and 16, and some segment options are not used
when Cache Components is enabled. Treat the code above as the shape of each model, and
confirm exact names and signatures in the docs for the version your project uses.
:::

## Security of Server Actions

:::eli10 The walkie-talkie is public
Anyone who finds the walkie-talkie's channel can talk to the kitchen, not just your
waiter. So the kitchen must check every order: who is asking, and are they allowed?
:::

A Server Function is a **public HTTP endpoint**. Anyone can call it with any arguments
by copying the request from DevTools, even if your UI never shows the button.

Rules:

1. **Authenticate inside every action.** Don't rely on the page being protected.
2. **Authorize the specific resource**: "can **this** user edit **this** post?" — not
   just "is someone logged in?".
3. **Validate all input** with a schema. Never trust `formData`, hidden inputs or
   arguments' types.
4. **Return minimal data** and never return secrets or full database rows.
5. **Rate-limit** expensive or abusable actions (login, email sending).
6. Avoid putting sensitive values in closures of inline Server Functions; they're
   encrypted, but data that never leaves the server can't leak.

```js
"use server";
import { z } from "zod";
import { updateTag } from "next/cache"; // Next.js 16; use revalidateTag in 15
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";

const DeleteInput = z.object({ postId: z.string().uuid() });

export async function deletePost(input) {
  const { postId } = DeleteInput.parse(input);          // 1. validate
  const session = await auth();
  if (!session) throw new Error("Unauthorized");       // 2. authenticate

  const post = await db.post.findUnique({ where: { id: postId } });
  if (!post || post.authorId !== session.userId) {     // 3. authorize this resource
    throw new Error("Forbidden");
  }

  await db.post.delete({ where: { id: postId } });
  updateTag("posts");
  return { ok: true };                                 // 4. minimal response
}
```

:::concept Built-in protections and recent history
Next.js only allows Server Actions via POST and compares the `Origin` header with the
host to block cross-site request forgery; action IDs are non-guessable and unused actions
are removed from the bundle. These help, but don't replace authorization. Keep `react`,
`react-dom` and your framework patched: in December 2025 a critical vulnerability in
React's Server Components implementation (CVE-2025-55182, which allowed remote code
execution through crafted requests) affected React 19.0–19.2.0 server packages and the
frameworks using them, and patched versions were released along with fixes for related
issues found afterwards.
:::

## When not to use RSC

RSC shines for content-heavy, data-driven pages. It's a poor fit when:

- The app is **almost all interaction** (a design tool, a spreadsheet, a game): most
  components would be client components anyway.
- You **can't run a server** or framework (a widget embedded in other sites, a static
  SPA on simple hosting). RSC can run at build time, but you lose per-request data.
- You need **offline-first** behaviour where the server isn't reachable.
- Your team is on a stack without mature RSC support, and migration cost outweighs the
  benefit.
- Real-time UIs that update many times per second are better served by client state
  and sockets, with RSC only for the initial shell.

## Practice

:::question Q1. Name four things a Server Component can do that a Client Component cannot.
**Answer:** Be an `async` function and `await` data directly; access server resources
(database, file system, private environment variables) safely; keep its code and
dependencies out of the browser bundle (zero client JS); and use server-only APIs like
`cookies()`/`headers()` in Next.js.
:::

:::question Q2. Where does `"use client"` go, and does every client component need it?
**Answer:** At the very top of a file, before imports. Only entry points rendered from
Server Components need it; anything those files import is already client code. Adding it
everywhere is unnecessary.
:::

:::question Q3. Why does this fail, and how do you fix it?
```jsx
"use client";
import { ServerStats } from "./ServerStats"; // async Server Component
export function Panel() { return <div><ServerStats /></div>; }
```
**Answer:** A Client Component can't import a Server Component — the import would make
it client code, and async components can't render on the client. Fix: render
`<Panel><ServerStats /></Panel>` from a Server Component and make `Panel` render
`children`.
:::

:::question Q4. Which props can't be passed from a Server Component to a Client Component?
**Answer:** Non-serializable values: ordinary functions (event handlers), class
instances, symbols (except global ones), DOM nodes and similar. Allowed: primitives, plain
objects/arrays, Date, Map, Set, typed arrays, JSX, promises and Server Functions.
:::

:::question Q5. Why must every Server Action check authorization itself?
**Answer:** Server Actions are public POST endpoints. Anyone can call them directly with
any arguments, bypassing your UI and page-level checks. Each action must authenticate the
caller, validate inputs, and confirm the caller may act on that specific resource.
:::

:::question Q6. What changed about `fetch` caching in Next.js 15?
**Answer:** `fetch` requests are no longer cached by default (Next.js 14 cached them).
You opt in with `cache: "force-cache"` or `next: { revalidate }`. GET Route Handlers are
also uncached by default, and the client Router Cache doesn't reuse page data by default.
:::

:::question Q7. What is the difference between `revalidateTag` and `updateTag` in Next.js 16?
**Answer:** `revalidateTag(tag, profile)` marks tagged data stale using
stale-while-revalidate behaviour: the next visitor may still see cached data while fresh
data is fetched. `updateTag(tag)`, only usable in Server Actions, expires the data and
refreshes it immediately in the same request, so the user who made a change sees it.
:::

:::exercise Split a page into server and client parts
This entire page is a Client Component. Refactor so data fetching happens on the server
and only the "favorite" toggle is client-side.

```jsx
"use client";
export default function RecipePage({ params }) {
  const [recipe, setRecipe] = useState(null);
  const [fav, setFav] = useState(false);
  useEffect(() => {
    fetch(`/api/recipes/${params.id}`).then(r => r.json()).then(setRecipe);
  }, [params.id]);
  if (!recipe) return <p>Loading…</p>;
  return (
    <article>
      <h1>{recipe.title}</h1>
      <button onClick={() => setFav(f => !f)}>{fav ? "Saved" : "Save"}</button>
      <p>{recipe.steps}</p>
    </article>
  );
}
```

**Solution**

```jsx
// app/recipes/[id]/page.jsx (Server Component)
import { getRecipe } from "@/lib/recipes";
import { FavoriteButton } from "./FavoriteButton";

export default async function RecipePage({ params }) {
  const { id } = await params; // Next.js 15+: params is a Promise
  const recipe = await getRecipe(id);
  return (
    <article>
      <h1>{recipe.title}</h1>
      <FavoriteButton recipeId={recipe.id} />
      <p>{recipe.steps}</p>
    </article>
  );
}

// app/recipes/[id]/FavoriteButton.jsx
"use client";
import { useState } from "react";

export function FavoriteButton({ recipeId }) {
  const [fav, setFav] = useState(false);
  return (
    <button aria-pressed={fav} onClick={() => setFav(f => !f)}>
      {fav ? "Saved" : "Save"} recipe
    </button>
  );
}
```

Why it works: the data is fetched on the server and sent as HTML (no loading state, no
API round trip, no fetch code in the bundle). Only the small button ships JavaScript.
Add a `loading.jsx` for a skeleton while `getRecipe` runs.
:::

:::exercise A secure "rename project" Server Action
Write `renameProject(projectId, name)` that validates input, requires a logged-in user
who owns the project, updates it and refreshes `/projects`.

**Solution**

```js
"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";

const Input = z.object({
  projectId: z.string().uuid(),
  name: z.string().trim().min(1).max(80),
});

export async function renameProject(projectId, name) {
  const parsed = Input.safeParse({ projectId, name });
  if (!parsed.success) return { ok: false, error: "Invalid input" };

  const session = await auth();
  if (!session) return { ok: false, error: "Please sign in" };

  const project = await db.project.findUnique({
    where: { id: parsed.data.projectId },
    select: { ownerId: true },
  });
  if (!project || project.ownerId !== session.userId) {
    return { ok: false, error: "Not allowed" };
  }

  await db.project.update({
    where: { id: parsed.data.projectId },
    data: { name: parsed.data.name },
  });
  revalidatePath("/projects");
  return { ok: true };
}
```

Why it works: it treats the function as a public endpoint — validating types and
lengths, checking identity and ownership of the exact resource — and returns only a small
status object.
:::

:::exercise Stream a slow widget with a promise
On a Server Component page, show the article immediately and stream "related articles"
into a Client Component that reads a promise with `use()`.

**Solution**

```jsx
// page.jsx (server)
import { Suspense } from "react";
import { Related } from "./Related";

export default async function ArticlePage({ params }) {
  const { slug } = await params;
  const article = await getArticle(slug);   // awaited: needed now
  const relatedPromise = getRelated(slug);  // not awaited: streamed later

  return (
    <>
      <h1>{article.title}</h1>
      <div>{article.body}</div>
      <Suspense fallback={<p>Finding related articles…</p>}>
        <Related relatedPromise={relatedPromise} />
      </Suspense>
    </>
  );
}

// Related.jsx
"use client";
import { use } from "react";

export function Related({ relatedPromise }) {
  const items = use(relatedPromise);
  return (
    <ul>
      {items.map(i => <li key={i.slug}><a href={`/a/${i.slug}`}>{i.title}</a></li>)}
    </ul>
  );
}
```

Why it works: promises can cross the server/client boundary. The page's shell streams at
once, and when the promise resolves on the server the data streams to the client, where
`use()` unwraps it inside the Suspense boundary.
:::

:::remember
- Server Components run only on the server, can be async, and ship zero JS; Client
  Components (`"use client"`) handle state, effects and events.
- `"use client"` marks an entry point; keep the boundary low and small.
- Props across the boundary must be serializable; pass minimal DTOs.
- Clients can't import Server Components but can render them via `children`/props.
- Fetch in parallel, stream slow parts with Suspense, dedupe with `cache`.
- `"use server"` functions are callable from the client and power form Actions.
- Next 15: data uncached by default; Next 16: opt-in Cache Components with
  `"use cache"`, `cacheLife`, `cacheTag`, `updateTag`. Check your version's docs.
- Every Server Action must validate, authenticate and authorize. Keep React patched.
:::
