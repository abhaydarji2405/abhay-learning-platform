# Fetching and Validating Data

:::goals
- See why `as User[]` after `fetch` is a promise nobody checks
- Validate API data with a schema and derive the type from it
- Write a typed fetch in an effect without race conditions
- Use TanStack Query with full inference
- Type a small API client from one table of routes
- Turn API shapes into the shapes your screens need
:::

## The border of your app

:::eli10 Customs at the airport
Inside the country, nobody checks your bags. At the airport, everyone's bags are checked. Data from a server arrives at the airport. If you wave it through unchecked, you will find the snake in your living room.
:::

`response.json()` gives `any`. The most common line in React code bases is a lie:

```ts
type User = { id: number; name: string };

const body = '[{"id":"7","fullName":"Ana"}]'; // what the server really sent
const users = JSON.parse(body) as User[];      // the compiler believes you
try {
  console.log(users[0].name.toUpperCase());
} catch (e) {
  console.log((e as Error).message);
}
```

```text
Cannot read properties of undefined (reading 'toUpperCase')
```

The crash happens far away from the cause. Checking at the border gives you an error message that names the wrong field.

## Schemas with Zod

```ts
import { z } from "zod";

const UserSchema = z.object({
  id: z.number(),
  name: z.string().min(1),
  email: z.email().optional(),
  role: z.enum(["admin", "member"]).default("member"),
});
type User = z.infer<typeof UserSchema>;
//   ^? type User = {
//          id: number;
//          name: string;
//          role: "admin" | "member";
//          email?: string | undefined;
//      }

export function parseUsers(raw: unknown): User[] {
  return z.array(UserSchema).parse(raw); // throws a ZodError with the path of each problem
}

const result = UserSchema.safeParse({ id: "7", name: "" });
if (!result.success) {
  console.log(result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
}
```

Write the schema once, and get the type for free. If the server changes, you see it on the first request, with the name of the field. Valibot and ArkType work in the same way.

:::tip Where to validate
Validate what **you do not control**: APIs, `localStorage`, URL parameters, forms, messages from other windows. Between your own functions, the types are enough.
:::

## A typed `fetch`

```ts
type Parse<T> = (raw: unknown) => T;

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export async function getJson<T>(
  url: string,
  parse: Parse<T>,
  init?: RequestInit,
): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { Accept: "application/json", ...init?.headers },
  });
  if (!res.ok) throw new HttpError(res.status, `${res.status} for ${url}`);
  return parse(await res.json());
}
```

`T` comes from the parser: `getJson("/api/users", parseUsers)` gives `Promise<User[]>`. Compare that with the popular `getJson<User[]>(url)`, where the caller just claims something. A type parameter that appears only in the return type is a hidden assertion.

## Loading in an effect

```tsx
import { useEffect, useState } from "react";

type Post = { id: number; title: string };
type State =
  | { status: "loading" }
  | { status: "ok"; posts: Post[] }
  | { status: "error"; message: string };

const isPost = (v: unknown): v is Post =>
  typeof v === "object" &&
  v !== null &&
  "id" in v &&
  "title" in v &&
  typeof v.title === "string";

export default function App() {
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const res = await fetch("https://jsonplaceholder.typicode.com/posts?_limit=3", {
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`Server answered ${res.status}`);
        const raw: unknown = await res.json();
        if (!Array.isArray(raw) || !raw.every(isPost)) throw new Error("Unexpected data");
        setState({ status: "ok", posts: raw });
      } catch (e) {
        if (controller.signal.aborted) return; // the component is gone or loads again
        setState({
          status: "error",
          message: e instanceof Error ? e.message : "Unknown error",
        });
      }
    }
    void load();
    return () => controller.abort();
  }, []);

  if (state.status === "loading") return <p>Loading…</p>;
  if (state.status === "error") return <p role="alert">{state.message}</p>;
  return (
    <ul>
      {state.posts.map((p) => (
        <li key={p.id}>{p.title}</li>
      ))}
    </ul>
  );
}
```

`const raw: unknown = await res.json()` is the key line: it turns `any` into `unknown`, so everything after it has to be checked. The abort controller prevents an old, slow answer from overwriting a new one.

## TanStack Query

:::eli10 A shopping assistant
You say what you need and how to get it. The assistant remembers what is already in the fridge, buys fresh things when they are old, and tells you when something is sold out.
:::

```tsx
import { QueryClient, QueryClientProvider, queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";

const Todo = z.object({ id: z.number(), title: z.string(), completed: z.boolean() });
type Todo = z.infer<typeof Todo>;

const todoQuery = (id: number) =>
  queryOptions({
    queryKey: ["todos", id],
    queryFn: async ({ signal }) => {
      const res = await fetch(`https://jsonplaceholder.typicode.com/todos/${id}`, { signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return Todo.parse(await res.json());
    },
  });

function TodoCard({ id }: { id: number }) {
  const client = useQueryClient();
  const query = useQuery(todoQuery(id));
  const rename = useMutation({
    mutationFn: async (title: string) => ({ title }),
    onSuccess: ({ title }) =>
      client.setQueryData(todoQuery(id).queryKey, (old) => (old ? { ...old, title } : old)),
  });

  if (query.isPending) return <p>Loading…</p>;
  if (query.isError) return <p role="alert">{query.error.message}</p>;
  const todo = query.data;
  //    ^? const todo: {
  //           id: number;
  //           title: string;
  //           completed: boolean;
  //       }
  return <button onClick={() => rename.mutate("Learn TypeScript")}>{todo.title}</button>;
}

const client = new QueryClient();
export default function App() {
  return <QueryClientProvider client={client}><TodoCard id={1} /></QueryClientProvider>;
}
```

- **No type arguments.** `useQuery<Todo>` is not needed, as the type comes from `queryFn`.
- `queryOptions` connects the key with the data type, so `setQueryData` knows what `old` is.
- The result is a discriminated union: after `isPending` and `isError` have been handled, `data` is defined.
- The same name `Todo` for the schema (a value) and the type is a common convention. They live in different worlds.

## One table for the whole API

:::eli10 The menu
Instead of asking the cook each time what goes into which dish, the restaurant prints one menu. Waiter, cook and guest all read the same card.
:::

```ts
type Endpoints = {
  "GET /users": { response: { id: number; name: string }[] };
  "GET /users/:id": { params: { id: number }; response: { id: number; name: string } };
  "POST /users": { body: { name: string }; response: { id: number } };
};
type Options<E> = Omit<E, "response">;
type Args<E> = keyof Options<E> extends never ? [] : [options: Options<E>];

async function api<K extends keyof Endpoints>(
  route: K,
  ...[options]: Args<Endpoints[K]>
): Promise<Endpoints[K]["response"]> {
  const { params = {}, body } = (options ?? {}) as { params?: Record<string, unknown>; body?: unknown };
  const [method, path] = route.split(" ");
  const url = path.replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(String(params[name])));
  console.log(method, url, body ?? "");
  return { id: 1, name: "Ana" } as never; // a real client calls fetch and validates here
}

const user = await api("GET /users/:id", { params: { id: 7 } });
//    ^? const user: {
//           id: number;
//           name: string;
//       }
await api("POST /users", { body: { name: "Bo" } });
// Error: Expected 2 arguments, but got 1.
await api("GET /users/:id");
```

```text
GET /users/7
POST /users { name: 'Bo' }
GET /users/undefined
```

If your backend publishes an OpenAPI document, do not write this table by hand. `openapi-typescript` generates it. If backend and frontend are both TypeScript, tRPC or Hono's client can share the types directly.

## From API shape to screen shape

```ts
import { z } from "zod";

const ApiOrder = z
  .object({ order_id: z.number(), created_at: z.iso.datetime(), total_cents: z.number(), note: z.string().nullish() })
  .transform((o) => ({
    id: o.order_id,
    createdAt: new Date(o.created_at),
    total: o.total_cents / 100,
    note: o.note ?? "",
  }));
type Order = z.infer<typeof ApiOrder>;
//   ^? type Order = {
//          id: number;
//          createdAt: Date;
//          total: number;
//          note: string;
//      }
type RawOrder = z.input<typeof ApiOrder>; // what the server sends

export const toOrder = (raw: RawOrder): Order => ApiOrder.parse(raw);
console.log(toOrder({ order_id: 1, created_at: "2026-01-05T10:00:00Z", total_cents: 1999 }).total);
```

Rename, convert and fill in defaults once, at the border. Your components never see `created_at`, a date as text, or `null | undefined`.

## Practice

:::question Q1. What type does `await res.json()` have, and what should you do about it?
**Answer:** `any`. Assign it to an `unknown` variable or pass it straight to a parser, so the compiler makes you check it.
:::

:::question Q2. What is wrong with `function getJson<T>(url: string): Promise<T>`?
**Answer:** `T` appears only in the return type. The caller chooses it freely and nothing is checked. It is an assertion in disguise. Take a parser as a parameter instead.
:::

:::question Q3. Which comes first, the type or the schema?
**Answer:** The schema. `z.infer` derives the type from it, so the two cannot drift apart.
:::

:::question Q4. Should you write `useQuery<Todo[]>(…)`?
**Answer:** Usually not. Let `queryFn` return a typed value and everything is inferred. Type arguments switch off part of the inference.
:::

:::question Q5. Why pass an `AbortSignal` to `fetch` inside an effect?
**Answer:** When the inputs change or the component unmounts, the old request is cancelled. Otherwise a slow old answer can overwrite the newer data.
:::

:::question Q6. What is the difference between `z.input` and `z.infer`?
**Answer:** With `transform` or `default`, input and output differ. `z.input` is the type before parsing, `z.infer` (the same as `z.output`) is the type afterwards.
:::

:::exercise Validate search parameters
Read `?page=2&sort=price` into `{ page: number; sort: "price" | "name" }`, with defaults for missing or wrong values.

**Solution**

```ts
import { z } from "zod";

const Search = z.object({
  page: z.coerce.number().int().positive().catch(1),
  sort: z.enum(["price", "name"]).catch("name"),
});
export type Search = z.infer<typeof Search>;

export const readSearch = (query: string): Search =>
  Search.parse(Object.fromEntries(new URLSearchParams(query)));

console.log(readSearch("?page=2&sort=price"), readSearch("?page=-1&sort=colour"));
```

`coerce` converts the text, and `catch` replaces invalid values. People edit URLs by hand, so an error page would be too strict here.
:::

:::exercise Poll until finished
Write `poll(fn, isDone)`, where `isDone` is a type guard, and the result has the narrowed type.

**Solution**

```ts
type Job = { state: "running"; percent: number } | { state: "done"; url: string };

async function poll<T, Done extends T>(
  fn: () => Promise<T>,
  isDone: (value: T) => value is Done,
  ms = 10,
): Promise<Done> {
  for (;;) {
    const value = await fn();
    if (isDone(value)) return value;
    await new Promise((r) => setTimeout(r, ms));
  }
}

let percent = 0;
const fetchJob = async (): Promise<Job> =>
  (percent += 50) < 100 ? { state: "running", percent } : { state: "done", url: "/report.pdf" };

const job = await poll(fetchJob, (j) => j.state === "done");
//    ^? const job: {
//           state: "done";
//           url: string;
//       }
console.log(job.url);
```

```text
/report.pdf
```

The arrow function `(j) => j.state === "done"` is inferred as a type guard (TypeScript 5.5+), so `job.url` needs no check.
:::

:::exercise Explain errors to people
Write `toMessage(error: unknown): string` for `HttpError`, network problems, validation errors and everything else.

**Solution**

```ts
class HttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

function toMessage(error: unknown): string {
  if (error instanceof HttpError) {
    if (error.status === 404) return "We could not find that.";
    if (error.status >= 500) return "Our server has a problem. Try again later.";
    return "The request was not accepted.";
  }
  if (error instanceof TypeError) return "Please check your internet connection.";
  if (error instanceof Error && error.name === "ZodError")
    return "The server sent something unexpected.";
  return "Something went wrong.";
}

console.log(toMessage(new HttpError(503)));
console.log(toMessage(new TypeError("Failed to fetch")));
console.log(toMessage("a thrown string"));
```

```text
Our server has a problem. Try again later.
Please check your internet connection.
Something went wrong.
```

The parameter is `unknown`, because anything can be thrown. `fetch` reports network failures as a `TypeError`.
:::

:::remember
- `json()` returns `any`. Turn it into `unknown` and parse it.
- Schema first, type second: `type User = z.infer<typeof User>`.
- A type parameter used only in the return type is a hidden assertion.
- Let TanStack Query infer. Share keys and types with `queryOptions`.
- Convert API shapes at the border, once.
:::
