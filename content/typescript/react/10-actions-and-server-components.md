# Actions, Server Components and Next.js

:::goals
- Type form actions with `useActionState` and `useFormStatus`
- Add optimistic updates with `useOptimistic`
- Read promises with `use` and Suspense
- Know what may cross from server to client components
- Type pages, layouts, route handlers and metadata in Next.js
- Treat Server Functions as public endpoints and validate their input
:::

## Actions

:::eli10 A letter with a reply slip
You put a form into an envelope and send it. The other side does the work and returns the reply slip: "all good", or "please fill in line 3". `useActionState` holds the last reply slip.
:::

In React 19, a form can receive a function. `useActionState` remembers its result and tells you whether it is still running:

```tsx
import { useActionState } from "react";

type FormState =
  | { status: "idle" }
  | { status: "error"; errors: Partial<Record<"email" | "name", string>> }
  | { status: "done"; message: string };

async function subscribe(_previous: FormState, data: FormData): Promise<FormState> {
  const name = String(data.get("name") ?? "").trim();
  const email = String(data.get("email") ?? "").trim();
  const errors: Partial<Record<"email" | "name", string>> = {};
  if (!name) errors.name = "Please enter a name";
  if (!email.includes("@")) errors.email = "Please enter an email address";
  if (Object.keys(errors).length > 0) return { status: "error", errors };
  await new Promise((r) => setTimeout(r, 400)); // pretend to call a server
  return { status: "done", message: `Welcome, ${name}!` };
}

export default function App() {
  const [state, action, isPending] = useActionState(subscribe, { status: "idle" });
  const errors = state.status === "error" ? state.errors : {};

  if (state.status === "done") return <p>{state.message}</p>;
  return (
    <form action={action}>
      <p><input name="name" placeholder="Name" /> {errors.name}</p>
      <p><input name="email" placeholder="Email" /> {errors.email}</p>
      <button disabled={isPending}>{isPending ? "Sending…" : "Subscribe"}</button>
    </form>
  );
}
```

- The action receives **the previous state first** and the `FormData` second.
- **Annotate the return type** `Promise<FormState>`. Then the initial state, `state` and every branch are checked against the same union.
- There is no `useState` and no `preventDefault`.

### A button that knows its form

```tsx
import { useFormStatus } from "react-dom";
import type { ComponentProps } from "react";

function SubmitButton({
  children,
  ...rest
}: Omit<ComponentProps<"button">, "type" | "disabled">) {
  const { pending, data } = useFormStatus();
  return (
    <button {...rest} type="submit" disabled={pending}>
      {pending ? `Sending ${String(data.get("title"))}…` : children}
    </button>
  );
}

export default function App() {
  return (
    <form
      action={async () => {
        await new Promise((r) => setTimeout(r, 800));
      }}
    >
      <input name="title" defaultValue="Hello" /> <SubmitButton>Send</SubmitButton>
    </form>
  );
}
```

`useFormStatus` returns a union on `pending`. `data` is a `FormData` only while the form is being sent, and `null` otherwise. The condition narrows it. The hook must be used in a component **inside** the form.

## Optimistic updates

:::eli10 Drawing the goal before the referee decides
You cheer as soon as the ball crosses the line. If the referee says no, you take it back.
:::

```tsx
import { useOptimistic, useState, useTransition } from "react";

type Message = { id: number; text: string; sending?: boolean };

export default function App() {
  const [messages, setMessages] = useState<Message[]>([{ id: 1, text: "Hi" }]);
  const [shown, addOptimistic] = useOptimistic(messages, (current, text: string) => [
    ...current,
    { id: -1, text, sending: true },
  ]);
  const [, startTransition] = useTransition();

  function send(text: string) {
    startTransition(async () => {
      addOptimistic(text);
      await new Promise((r) => setTimeout(r, 700));
      setMessages((m) => [...m, { id: m.length + 1, text }]);
    });
  }
  return (
    <>
      {shown.map((m) => <p key={m.id}>{m.text} {m.sending && <small>sending…</small>}</p>)}
      <button onClick={() => send("Hello again")}>Send</button>
    </>
  );
}
```

Annotating the reducer's second parameter (`text: string`) is enough. The type of `addOptimistic` follows from it.

## `use` and Suspense

```tsx
import { Suspense, use } from "react";

type Quote = { text: string; by: string };

const quotePromise = new Promise<Quote>((resolve) =>
  setTimeout(
    () =>
      resolve({
        text: "Simplicity is prerequisite for reliability.",
        by: "E. W. Dijkstra",
      }),
    500,
  ),
);

function QuoteCard({ quote }: { quote: Promise<Quote> }) {
  const { text, by } = use(quote); // Quote, not Promise<Quote>
  return (
    <blockquote>
      {text} <cite>{by}</cite>
    </blockquote>
  );
}

export default function App() {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <QuoteCard quote={quotePromise} />
    </Suspense>
  );
}
```

`use` unwraps the promise type. Do not create the promise during render of the same component, or each render starts a new one. Create it outside, in a cache or in a server component.

## Server and client components

:::eli10 The kitchen and the dining room
The kitchen (server) has knives, fire and secret recipes. The dining room (client) has guests. Finished plates go through the hatch. Knives do not.
:::

```mermaid
flowchart LR
  A["Server component reads the database"] --> B["Props are turned into data"]
  B --> C["Client component with state and events"]
  C --> D["Server Function called from the browser"]
  D --> A
```

A server component can be `async`:

```tsx norun
type Product = { id: string; name: string; price: number };
declare const db: { products: { all(): Promise<Product[]> } };

export default async function ProductsPage() {
  const products = await db.products.all(); // no effect, no loading state, no API route
  return <ul>{products.map((p) => <li key={p.id}>{p.name}</li>)}</ul>;
}
```

Props that go from a server to a client component must be **serialisable**:

| Allowed | Not allowed |
|---|---|
| Text, numbers, booleans, `null`, `undefined`, `bigint` | Ordinary functions such as event handlers |
| Plain objects and arrays, `Date`, `Map`, `Set` | Instances of your own classes |
| Promises, JSX elements | Symbols you created yourself |
| Server Functions (`"use server"`) | Database connections |

The compiler does **not** check this: a function in props compiles and fails at runtime. (The Next.js editor plugin warns in many cases.) A useful habit is to give client components small, plain props types and to pass only the fields they show. That also keeps secrets on the server.

## Typing Next.js

In the App Router, `params` and `searchParams` are **promises**:

```tsx nocheck norun
// app/courses/[slug]/page.tsx
import type { Metadata } from "next";
import { notFound } from "next/navigation";

// PageProps is a global helper that Next.js generates from your folders
export async function generateMetadata({
  params,
}: PageProps<"/courses/[slug]">): Promise<Metadata> {
  const { slug } = await params; // string, known from the folder name
  const course = await getCourse(slug);
  return { title: course?.title ?? "Not found" };
}

export default async function CoursePage({
  params,
  searchParams,
}: PageProps<"/courses/[slug]">) {
  const { slug } = await params;
  const { tab } = await searchParams; // string | string[] | undefined
  const course = await getCourse(slug);
  if (!course) notFound(); // returns never, so course is defined below
  return (
    <h1>
      {course.title} {typeof tab === "string" && tab}
    </h1>
  );
}
```

`PageProps`, `LayoutProps` and `RouteContext` are created by `next dev`, `next build` or `next typegen`. Run `next typegen && tsc --noEmit` in CI. Without the helper you write the type yourself:

```tsx norun
type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function Page({ params, searchParams }: Props) {
  const { slug } = await params;
  const { page } = await searchParams;
  const n = Number(Array.isArray(page) ? page[0] : page) || 1; // ?page=1&page=2 is possible
  return <p>{slug}, page {n}</p>;
}
```

A route handler:

```ts nocheck norun
// app/api/courses/[slug]/route.ts
import { NextResponse, type NextRequest } from "next/server";

export async function GET(request: NextRequest, ctx: RouteContext<"/api/courses/[slug]">) {
  const { slug } = await ctx.params;
  const verbose = request.nextUrl.searchParams.has("verbose"); // get() gives string | null
  return NextResponse.json({ slug, verbose });
}
```

With `typedRoutes: true` in `next.config.ts`, `<Link href="/corses">` with a typo becomes a compile error.

## Server Functions are public endpoints

:::eli10 The back door
It is your house and only your family uses the back door. But it is on the street, and anybody can try the handle.
:::

A function with `"use server"` can be called by anyone over the network, with **any** arguments. The types of its parameters are not checked at runtime:

```ts norun
"use server";
import { z } from "zod";

const Input = z.object({
  productId: z.uuid(),
  qty: z.coerce.number().int().min(1).max(20),
});
export type OrderResult = { ok: true; orderId: string } | { ok: false; message: string };

declare function getSession(): Promise<{ userId: string } | null>;
declare function placeOrder(userId: string, input: z.infer<typeof Input>): Promise<string>;

export async function orderAction(
  _prev: OrderResult | null,
  data: FormData,
): Promise<OrderResult> {
  const session = await getSession(); // 1. who is it?
  if (!session) return { ok: false, message: "Please sign in" };

  const input = Input.safeParse(Object.fromEntries(data)); // 2. is the input valid?
  if (!input.success)
    return { ok: false, message: input.error.issues[0]?.message ?? "Invalid input" };

  return { ok: true, orderId: await placeOrder(session.userId, input.data) }; // 3. do the work
}
```

Return errors that users can fix as data. Throw only for real failures, because messages of thrown errors are hidden in production.

:::warning Keep server code on the server
Add `import "server-only"` to modules with secrets. If a client component imports them, the build stops. Types may cross freely: `import type { Product } from "./db"` leaves nothing behind in the bundle.
:::

## Practice

:::question Q1. In which order does an action used with `useActionState` receive its arguments?
**Answer:** The previous state first, then the `FormData` (or the payload).
:::

:::question Q2. Why annotate the return type of an action?
**Answer:** The state is a union. The annotation checks each branch and gives `state` the full type. Without it, the initial state and the results may not match, with a hard-to-read error.
:::

:::question Q3. Can you pass `onClick={() => …}` from a server to a client component?
**Answer:** No. Ordinary functions cannot be sent over the network. Define the handler in the client component, or pass a Server Function. TypeScript does not warn you.
:::

:::question Q4. Why is `params` a `Promise` in Next.js?
**Answer:** The page can begin to render before the request data is needed. You must `await` it in server components, or use `use(params)` in client components.
:::

:::question Q5. The parameter of your Server Function is `qty: number`. Is that a guarantee?
**Answer:** No. It is a network endpoint, and a caller can send anything. Validate every argument and check the user's permissions.
:::

:::question Q6. Why does code after `notFound()` know that `course` is defined?
**Answer:** `notFound` has the return type `never`. The compiler knows that the code continues only if `course` exists.
:::

:::exercise A typed action helper
Write `createAction(parse, run)` that turns a parser and a function into an action for `useActionState`, and use it.

**Solution**

```tsx
import { useActionState } from "react";

type Result<T> = { ok: true; data: T } | { ok: false; message: string } | null;

function createAction<Input, Output>(
  parse: (data: FormData) => Input,
  run: (input: Input) => Promise<Output>,
) {
  return async (_previous: Result<Output>, data: FormData): Promise<Result<Output>> => {
    try {
      return { ok: true, data: await run(parse(data)) };
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : "Failed" };
    }
  };
}

const double = createAction(
  (data) => {
    const n = Number(data.get("n"));
    if (!Number.isFinite(n)) throw new Error("Please enter a number");
    return n;
  },
  async (n) => n * 2,
);

export default function App() {
  const [state, action, pending] = useActionState(double, null);
  return (
    <form action={action}>
      <input name="n" defaultValue="21" /> <button disabled={pending}>Double</button>
      {state && <p>{state.ok ? state.data.toFixed(0) : state.message}</p>}
    </form>
  );
}
```

`Input` and `Output` are inferred. Libraries such as `next-safe-action` add sessions and logging to this idea.
:::

:::exercise Split a component between server and client
A product page needs data from the database and a "like" button with state. Write both components with types.

**Solution**

```tsx norun
import { useState } from "react";

// like-button.tsx, with "use client" as its first line
type LikeButtonProps = { initialLikes: number; onLike: () => Promise<number> };
export function LikeButton({ initialLikes, onLike }: LikeButtonProps) {
  const [likes, setLikes] = useState(initialLikes);
  return <button onClick={async () => setLikes(await onLike())}>♥ {likes}</button>;
}

// page.tsx, a server component
type Product = { id: string; name: string; likes: number; costPrice: number };
declare function getProduct(id: string): Promise<Product>;
declare function likeProduct(id: string): Promise<number>; // a Server Function

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const product = await getProduct((await params).id);
  return (
    <>
      <h1>{product.name}</h1>
      <LikeButton initialLikes={product.likes} onLike={likeProduct.bind(null, product.id)} />
    </>
  );
}
```

The client gets one number and one Server Function, not the whole product with its `costPrice`. `bind` keeps the types: the result takes no arguments.
:::

:::exercise Tabs from `searchParams`
Turn `tab?: string | string[]` into `"info" | "reviews"` with a safe default.

**Solution**

```ts
const TABS = ["info", "reviews"] as const;
type Tab = (typeof TABS)[number];

function readTab(raw: string | string[] | undefined): Tab {
  const first = Array.isArray(raw) ? raw[0] : raw;
  return TABS.find((t) => t === first) ?? "info";
}
console.log(readTab("reviews"), readTab(["reviews", "x"]), readTab("hack"), readTab(undefined));
```

```text
reviews reviews info info
```

`find` returns an element of `TABS`, so the result is a `Tab` without any assertion.
:::

:::remember
- `useActionState(action, initial)`: previous state first, `FormData` second, and an explicit result union.
- `use(promise)` unwraps the type; Suspense shows the fallback.
- Only serialisable props cross from server to client, and the compiler does not check it.
- In Next.js, `params` and `searchParams` are promises. Use the generated `PageProps`.
- A Server Function is a public endpoint: check the user, validate the input, return errors as data.
:::
