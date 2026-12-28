# React from JavaScript to TypeScript 1: Setup and First Files

:::goals
- Add TypeScript to a running React app without breaking it
- Configure Vite, Next.js, Create React App leftovers, ESLint and tests for mixed files
- Define domain types and API types first
- Convert helpers, constants, the API client and the first components
- Follow a fixed routine for each file
:::

:::eli10 Moving house, room by room
You do not carry everything out into the rain on one day. First you get the keys (setup). Then you pack the box with the important papers (domain types). Then room after room, and you can cook dinner every evening, because the kitchen moves last.
:::

This chapter and the next two are one complete guide. You can follow it with your own app. The order is: **setup → types → helpers → API → hooks → components → entry point → strict**.

## Step 0: before you start

- All tests are green, and the app builds.
- Work on a branch, with small pull requests.
- Tell the team that new files are `.ts` and `.tsx` from now on.

## Step 1: install

```bash
npm install --save-dev typescript @types/react @types/react-dom @types/node
```

Check the major version of React with `npm ls react`. For React 18, install `@types/react@18 @types/react-dom@18`.

Next, the other packages. Many contain their own types. For the rest there is `@types/…`:

```bash
npm install --save-dev @types/lodash       # only for packages without own types
npx typesync                               # adds missing @types packages to package.json
```

## Step 2: tsconfig for a mixed project

```json
{
  "compilerOptions": {
    "target": "es2023",
    "lib": ["es2023", "dom"],
    "module": "esnext",
    "moduleResolution": "bundler",
    "jsx": "react-jsx",

    "allowJs": true,
    "checkJs": false,
    "strict": true,

    "noEmit": true,
    "isolatedModules": true,
    "skipLibCheck": true,
    "types": ["vite/client"],
    "paths": { "@/*": ["./src/*"] }
  },
  "include": ["src"]
}
```

`allowJs` with `checkJs: false` is the migration setting. TypeScript files may import JavaScript, whose types are guessed, and the JavaScript files themselves show no errors.

If you had a `jsconfig.json`, copy its `paths` over and delete it.

### Per tool

| Tool | What to do |
|---|---|
| **Vite** | Nothing. It handles `.ts` and `.tsx` already. Add `src/vite-env.d.ts` or `types: ["vite/client"]`. Later, change `index.html` to load `/src/main.tsx` |
| **Next.js** | Rename one file to `.tsx` and run `next dev`. It creates the `tsconfig.json` and installs missing types |
| **Create React App** | It is no longer maintained. Move to Vite first, as a separate step, and then add TypeScript |
| **webpack + Babel** | Add `@babel/preset-typescript`, and `.ts`, `.tsx` to `resolve.extensions` and to the loader's `test` |
| **Jest** | With Babel, the same preset is enough. Or move to Vitest |
| **ESLint** | Add `typescript-eslint`, with its rules only for `**/*.{ts,tsx}` |

### Scripts and CI

```json
{
  "scripts": {
    "typecheck": "tsc --noEmit",
    "build": "npm run typecheck && vite build"
  }
}
```

Run `npm run typecheck` now. With no `.ts` file yet, it says that there is nothing to do, or it passes. Merge this first pull request. The app has not changed at all.

:::tip Prove that it works
Create `src/hello.ts` with `const n: number = "text";`, run the check, watch it fail, and delete the file. A type check that never fails might not be looking at your files.
:::

## Step 3: domain types

:::eli10 The dictionary
Before ten people write a book together, they agree on the words. Is it "customer" or "client"? Domain types are the dictionary of your app.
:::

Create `src/types.ts` with the five to ten most important things of your app. Look at real API answers, at the database and at existing PropTypes:

```ts
export type UserId = number;

export type User = {
  id: UserId;
  name: string;
  email: string;
  avatarUrl: string | null; // the API sends null, not "missing"
  role: "admin" | "member";
};

export type Product = {
  id: string;
  title: string;
  priceCents: number;
  tags: string[];
  discount?: { percent: number; until: string }; // sometimes missing
};

export type CartLine = { product: Product; quantity: number };
```

Be exact about two things: `null` (present, but empty) versus `?` (may be missing), and literal unions versus `string`. Paste a real JSON answer into a tool like quicktype for a first draft, and then correct it by hand, because one example never shows all optional fields.

## Step 4: helpers and constants

Before:

```js norun
// src/utils/format.js
export function formatPrice(cents, currency) {
  if (cents == null) return "–";
  return new Intl.NumberFormat("en", {
    style: "currency",
    currency: currency || "EUR",
  }).format(cents / 100);
}
export function groupBy(list, key) {
  return list.reduce((acc, x) => {
    (acc[x[key]] = acc[x[key]] || []).push(x);
    return acc;
  }, {});
}
export const STATUS = { OPEN: "open", PAID: "paid" };
```

After `git mv src/utils/format.js src/utils/format.ts`:

```ts
export function formatPrice(cents: number | null | undefined, currency = "EUR"): string {
  if (cents == null) return "–";
  return new Intl.NumberFormat("en", { style: "currency", currency }).format(cents / 100);
}

export function groupBy<T, K extends PropertyKey>(list: readonly T[], getKey: (item: T) => K) {
  const groups = new Map<K, T[]>();
  for (const item of list) {
    const group = groups.get(getKey(item));
    if (group) group.push(item);
    else groups.set(getKey(item), [item]);
  }
  return groups;
}

export const STATUS = { OPEN: "open", PAID: "paid" } as const;
export type Status = (typeof STATUS)[keyof typeof STATUS];
//          ^? type Status = "open" | "paid"

console.log(formatPrice(1999), formatPrice(null));
```

```text
€19.99 –
```

What happened:

- `formatPrice` accepted `null` before, and the check in the first line proves it. So the type says so. **Read the code to find out what the callers may pass.**
- A default parameter replaces `currency || "EUR"`.
- `as const` turns a constants object into a union type.
- `groupBy` got a new signature. This is a refactoring, so in a real project do it in a **separate** pull request, and first type the old signature: `<T, K extends keyof T>(list: T[], key: K)`.

## Step 5: the API client

This is the file with the greatest effect, because all data comes through it.

```ts
import { z } from "zod";

const ProductSchema = z.object({
  id: z.string(),
  title: z.string(),
  priceCents: z.number().int(),
  tags: z.array(z.string()).default([]),
});
export type Product = z.infer<typeof ProductSchema>;

async function request<T>(path: string, schema: z.ZodType<T>, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, init);
  if (!res.ok) throw new Error(`${init?.method ?? "GET"} ${path} failed with ${res.status}`);
  return schema.parse(await res.json());
}

export const api = {
  products: () => request("/products", z.array(ProductSchema)),
  product: (id: string) => request(`/products/${encodeURIComponent(id)}`, ProductSchema),
};
```

If you do not want a schema library yet, begin with `(await res.json()) as Product[]` in **this one file**, with a comment. All assertions are then in one place, and you can replace them later.

:::warning Validation can break a working app
If a schema is stricter than reality, a page that worked yesterday now shows an error. For the first weeks use `safeParse`, log the problems, and return the raw data. Switch to `parse` when the log stays quiet.
:::

## Step 6: hooks

Before:

```jsx norun
export function useProducts(filter) {
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  useEffect(() => {
    api.products().then(setProducts).catch(setError).finally(() => setLoading(false));
  }, []);
  return { products: products.filter(filter), loading, error };
}
```

After, with unchanged behaviour:

```tsx
import { useEffect, useState } from "react";

type Product = { id: string; title: string; priceCents: number };
const api = {
  products: async (): Promise<Product[]> => [{ id: "1", title: "Tea", priceCents: 450 }],
};

export function useProducts(filter: (product: Product) => boolean) {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    api.products().then(setProducts).catch(setError).finally(() => setLoading(false));
  }, []);

  return { products: products.filter(filter), loading, error };
}

export default function App() {
  const { products, loading } = useProducts((p) => p.priceCents < 1000);
  return <p>{loading ? "Loading…" : products.map((p) => p.title).join(", ")}</p>;
}
```

Three small additions were enough. You may dream of a union state now. Note the idea, and do it later.

## Step 7: your first component

Pick one without children of its own, such as a badge or a price tag:

```tsx
type PriceTagProps = {
  cents: number;
  oldCents?: number;
  size?: "sm" | "lg";
};

export function PriceTag({ cents, oldCents, size = "sm" }: PriceTagProps) {
  const text = (c: number) => `€${(c / 100).toFixed(2)}`;
  return (
    <span data-size={size}>
      {oldCents !== undefined && <s>{text(oldCents)}</s>} <b>{text(cents)}</b>
    </span>
  );
}

export default function App() {
  return <PriceTag cents={1999} oldCents={2499} size="lg" />;
}
```

To find out which props exist, search for all places in which the component is used. `PropTypes` are the best source if you have them. The next chapter shows how to translate them.

## The routine for each file

1. `git mv File.jsx File.tsx` and commit.
2. Look at the red lines, and start with the imports.
3. Type the props or parameters. Search the callers for real values.
4. Type the state that starts with `null` or `[]`.
5. Name the events of handlers that were moved out.
6. `npm run typecheck` and the tests.
7. Click through the page once. Commit.

If a file takes more than an hour, something below it is still untyped. Convert that one first.

:::note When a JavaScript import makes trouble
A `.tsx` file imports a `.jsx` component, and the guessed props are wrong ("Property 'x' is missing"). TypeScript assumes that all destructured props of a JavaScript component are required. Quick solutions: add a JSDoc `@param {{ x?: string }} props` in the JavaScript file, or convert this file next.
:::

## Practice

:::question Q1. Which two settings make a mixed project possible?
**Answer:** `allowJs: true`, so that JavaScript files are part of the program, and `checkJs: false`, so that they do not report errors yet.
:::

:::question Q2. Why begin with domain types and the API client?
**Answer:** Nearly all data in the app comes from there. Once it is typed, hooks and components infer most of their types.
:::

:::question Q3. An API field is sometimes `null` and sometimes missing. How do you type it?
**Answer:** `field?: string | null`. The question mark allows it to be missing, and `| null` covers the explicit empty value.
:::

:::question Q4. How do you know that the type check really checks your files?
**Answer:** Put a deliberate error into a file and run it, or list the files with `tsc --listFilesOnly`.
:::

:::question Q5. You use Create React App. What comes first?
**Answer:** The move to a maintained tool such as Vite, on its own. Then add TypeScript. Two big changes at the same time are hard to debug.
:::

:::question Q6. Should you improve the state design while converting a hook?
**Answer:** No. Convert it with unchanged behaviour, and note the idea. A separate change is easier to review and to undo.
:::

:::exercise Convert a constants file
Convert this file so that `ROUTES`, `ROLES` and `can` are fully typed.

```js norun
export const ROLES = ["admin", "editor", "viewer"];
export const PERMISSIONS = { edit: ["admin", "editor"], remove: ["admin"] };
export const can = (role, action) => PERMISSIONS[action].includes(role);
```

**Solution**

```ts
export const ROLES = ["admin", "editor", "viewer"] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = {
  edit: ["admin", "editor"],
  remove: ["admin"],
} satisfies Record<string, Role[]>;
export type Permission = keyof typeof PERMISSIONS;

export const can = (role: Role, action: Permission): boolean =>
  (PERMISSIONS[action] as readonly Role[]).includes(role);

console.log(can("editor", "edit"), can("viewer", "remove"));
// Error: Argument of type '"delete"' is not assignable to parameter of type '"edit" |
//        "remove"'.
const wrong = () => can("editor", "delete"); // never called, or it would crash as before
```

```text
true false
```

`includes` on `["admin"]` only accepts `"admin"`, so the list is widened to `readonly Role[]`. This assertion is safe because it only makes the type more general.
:::

:::exercise Convert a storage helper
```js norun
export function readJson(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
```

**Solution**

```ts
export function readJson<T>(
  key: string,
  fallback: T,
  isValid: (value: unknown) => value is T,
): T {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    return isValid(value) ? value : fallback;
  } catch {
    return fallback;
  }
}
const isNumber = (v: unknown): v is number => typeof v === "number";
export const readCount = () => readJson("count", 0, isNumber);
```

The original passed `null` to `JSON.parse` for missing keys, which works only by accident. TypeScript noticed it: `getItem` returns `string | null`.
:::

:::exercise Type a hook without changing it
```jsx norun
export function useOnline() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const update = (e) => setOnline(e.type === "online");
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}
```

**Solution**

```tsx
import { useEffect, useState } from "react";

export function useOnline(): boolean {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const update = (e: Event) => setOnline(e.type === "online");
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}
export default function App() {
  return <p>{useOnline() ? "Online" : "Offline"}</p>;
}
```

One annotation was needed: `e: Event`. It is the browser's event, since the listener is attached to `window`.
:::

:::remember
- `allowJs: true`, `checkJs: false`, `strict: true`, `noEmit: true`, and `typecheck` in CI.
- Order: domain types, helpers, API client, hooks, small components.
- Read the callers and the existing checks to learn the real types.
- Convert without changing behaviour. Write ideas down for later.
- If a file is hard, convert what it imports first.
:::
