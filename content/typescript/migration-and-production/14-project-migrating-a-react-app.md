# Project: Migrating a React App from Start to Finish

:::goals
- Migrate a small but realistic React app from JavaScript to TypeScript
- Apply the order: setup, types, helpers, API, hooks, components, entry point
- Find the real bugs that were hidden in the JavaScript
- Finish with strict mode and a checklist for your own app
:::

:::eli10 The dress rehearsal
Before the big show, the actors play everything once from beginning to end, with costumes. This chapter is the dress rehearsal for the migration of your own app.
:::

The app is a small shop: it loads products, filters them, and has a cart with a coupon. It "works". There are **six bugs** in it. Can you spot them before the compiler does?

## The starting point

```jsx norun
// src/utils/money.js
export const formatPrice = (cents) => "€" + (cents / 100).toFixed(2);
export const applyCoupon = (total, coupon) => total - (total * coupon.percent) / 100;

// src/api.js
export async function fetchProducts() {
  const res = await fetch("/api/products");
  return res.json();
}

// src/useCart.js
import { useState } from "react";
export function useCart() {
  const [lines, setLines] = useState([]);
  const [coupon, setCoupon] = useState();
  const add = (product) => {
    const line = lines.find((l) => l.id === product.id);
    if (line) line.qty++;
    else setLines([...lines, { ...product, qty: 1 }]);
  };
  const total = lines.reduce((sum, l) => sum + l.price * l.qty);
  return [lines, add, total, coupon, setCoupon];
}

// src/ProductCard.jsx
import PropTypes from "prop-types";
export function ProductCard({ product, onAdd, size }) {
  return (
    <li className={size}>
      {product.name} {formatPrice(product.price)}
      {product.stock && <small>{product.stock} left</small>}
      <button onClick={onAdd}>Add</button>
    </li>
  );
}
ProductCard.propTypes = {
  product: PropTypes.object,
  onAdd: PropTypes.func,
  size: PropTypes.string,
};
ProductCard.defaultProps = { size: "small" };
```

## Steps 1 and 2: setup and domain types

Install, `tsconfig.json` with `allowJs`, `typecheck` in CI, as in the chapter on setup. Then look at the **real** answer of the API:

```json
[
  { "id": "p1", "name": "Tea", "priceCents": 450, "stock": 3, "tags": ["drink"] },
  { "id": "p2", "name": "Cup", "priceCents": 900, "stock": null, "tags": [] }
]
```

```ts
export type Product = {
  id: string;
  name: string;
  priceCents: number;
  stock: number | null; // null: not counted
  tags: string[];
};
export type CartLine = { product: Product; qty: number };
export type Coupon = { code: string; percent: number };
```

**Bug 1** is found before you have converted a single file: the API says `priceCents`, and the app uses `price`. Somebody renamed the field, and the page shows "€NaN". The types make you compare the two.

## Step 3: helpers

```ts
type Coupon = { code: string; percent: number };

export const formatPrice = (cents: number): string => `€${(cents / 100).toFixed(2)}`;

export const applyCoupon = (totalCents: number, coupon: Coupon | null): number =>
  coupon ? Math.round(totalCents * (1 - coupon.percent / 100)) : totalCents;

console.log(
  formatPrice(applyCoupon(1350, { code: "TEN", percent: 10 })),
  formatPrice(applyCoupon(1350, null)),
);
```

```text
€12.15 €13.50
```

**Bug 2:** `coupon` starts as `undefined`, so `coupon.percent` crashed until a coupon was entered. By writing the parameter's type, you must decide what "no coupon" means.

## Step 4: the API client

```ts
type Product = {
  id: string;
  name: string;
  priceCents: number;
  stock: number | null;
  tags: string[];
};

function isProduct(v: unknown): v is Product {
  if (typeof v !== "object" || v === null) return false;
  const p = v as Record<keyof Product, unknown>;
  return (
    typeof p.id === "string" &&
    typeof p.name === "string" &&
    typeof p.priceCents === "number" &&
    (p.stock === null || typeof p.stock === "number") &&
    Array.isArray(p.tags) &&
    p.tags.every((t) => typeof t === "string")
  );
}

export async function fetchProducts(signal?: AbortSignal): Promise<Product[]> {
  const res = await fetch("/api/products", { signal });
  if (!res.ok) throw new Error(`Products: HTTP ${res.status}`);
  const data: unknown = await res.json();
  if (!Array.isArray(data) || !data.every(isProduct))
    throw new Error("Products: unexpected data");
  return data;
}
```

**Bug 3:** the old version ignored `res.ok`. With an error page from the server, `products.map` crashed. In your project, a schema replaces `isProduct`.

## Step 5: the hook

With `lines` typed as `CartLine[]`, two lines turn red at once:

```tsx
import { useState } from "react";
type Product = { id: string; name: string; priceCents: number };
type CartLine = { product: Product; qty: number };

export function useCartOld() {
  const [lines] = useState<readonly Readonly<CartLine>[]>([]);
  const add = (product: Product) => {
    const line = lines.find((l) => l.product.id === product.id);
    // Error: Cannot assign to 'qty' because it is a read-only property.
    if (line) line.qty++;
  };
  // Error: Type 'Readonly<CartLine>' is not assignable to type 'number'.
  const total: number = lines.reduce((sum, l) => sum + l.product.priceCents * l.qty);
  return { add, total };
}
```

- **Bug 4:** `line.qty++` changes the state directly. React does not notice, and the page does not update. `readonly` in the state type makes this an error.
- **Bug 5:** `reduce` without a start value crashes on an empty list, and otherwise the first "sum" is an object. The start value `0` is missing.

## Step 6: components

`onClick={onAdd}` passes the click event, while the hook's `add` wants a product. With `onAdd: (product: Product) => void`, the compiler reports it. That is **bug 6**.

There is a seventh, a small one that the compiler cannot see: `{product.stock && …}` renders `0` for sold-out products. But while writing `stock: number | null`, you probably asked yourself what happens with `0`.

## The result

The entire app, strict, with fake data in place of the server:

```tsx
import { useEffect, useState, type ComponentProps } from "react";

// ---------- types.ts ----------
type Product = {
  id: string;
  name: string;
  priceCents: number;
  stock: number | null;
  tags: string[];
};
type CartLine = { product: Product; qty: number };
type Coupon = { code: string; percent: number };

// ---------- money.ts ----------
const formatPrice = (cents: number) => `€${(cents / 100).toFixed(2)}`;
const applyCoupon = (cents: number, coupon: Coupon | null) =>
  coupon ? Math.round(cents * (1 - coupon.percent / 100)) : cents;

// ---------- api.ts ----------
async function fetchProducts(): Promise<Product[]> {
  await new Promise((r) => setTimeout(r, 300));
  return [
    { id: "p1", name: "Tea", priceCents: 450, stock: 3, tags: ["drink"] },
    { id: "p2", name: "Cup", priceCents: 900, stock: null, tags: ["kitchen"] },
    { id: "p3", name: "Honey", priceCents: 700, stock: 0, tags: ["drink", "kitchen"] },
  ];
}
const COUPONS: Readonly<Record<string, Coupon>> = { TEN: { code: "TEN", percent: 10 } };

// ---------- useCart.ts ----------
function useCart() {
  const [lines, setLines] = useState<readonly Readonly<CartLine>[]>([]);
  const [coupon, setCoupon] = useState<Coupon | null>(null);

  const add = (product: Product) =>
    setLines((all) =>
      all.some((l) => l.product.id === product.id)
        ? all.map((l) => (l.product.id === product.id ? { ...l, qty: l.qty + 1 } : l))
        : [...all, { product, qty: 1 }],
    );
  const redeem = (code: string): boolean => {
    const found = COUPONS[code.trim().toUpperCase()] as Coupon | undefined;
    setCoupon(found ?? null);
    return found !== undefined;
  };
  const subtotal = lines.reduce((sum, l) => sum + l.product.priceCents * l.qty, 0);
  return { lines, add, redeem, coupon, total: applyCoupon(subtotal, coupon) };
}

// ---------- useProducts.ts ----------
type Loadable<T> =
  { status: "loading" } | { status: "ok"; data: T } | { status: "error"; message: string };

function useProducts() {
  const [state, setState] = useState<Loadable<Product[]>>({ status: "loading" });
  useEffect(() => {
    let active = true;
    fetchProducts().then(
      (data) => {
        if (active) setState({ status: "ok", data });
      },
      (e: unknown) => {
        if (active)
          setState({
            status: "error",
            message: e instanceof Error ? e.message : "Unknown",
          });
      },
    );
    return () => {
      active = false;
    };
  }, []);
  return state;
}

// ---------- ProductCard.tsx ----------
type ProductCardProps = Omit<ComponentProps<"li">, "children"> & {
  product: Product;
  onAdd: (product: Product) => void;
};
function ProductCard({ product, onAdd, ...rest }: ProductCardProps) {
  const soldOut = product.stock === 0;
  return (
    <li {...rest}>
      {product.name} {formatPrice(product.priceCents)}{" "}
      {product.stock !== null && (
        <small>{soldOut ? "sold out" : `${product.stock} left`}</small>
      )}{" "}
      <button onClick={() => onAdd(product)} disabled={soldOut}>
        Add
      </button>
    </li>
  );
}

// ---------- App.tsx ----------
export default function App() {
  const products = useProducts();
  const cart = useCart();
  const [tag, setTag] = useState<string | null>(null);
  const [message, setMessage] = useState("");

  if (products.status === "loading") return <p>Loading…</p>;
  if (products.status === "error") return <p role="alert">{products.message}</p>;

  const tags = [...new Set(products.data.flatMap((p) => p.tags))];
  const visible = products.data.filter((p) => tag === null || p.tags.includes(tag));

  return (
    <main style={{ fontFamily: "system-ui" }}>
      <p>
        {[null, ...tags].map((t) => (
          <button key={t ?? "all"} aria-pressed={t === tag} onClick={() => setTag(t)}>
            {t ?? "all"}
          </button>
        ))}
      </p>
      <ul>
        {visible.map((p) => (
          <ProductCard key={p.id} product={p} onAdd={cart.add} />
        ))}
      </ul>
      <h3>
        Cart: {formatPrice(cart.total)}{" "}
        {cart.coupon && <small>(coupon {cart.coupon.code})</small>}
      </h3>
      <ul>
        {cart.lines.map((l) => (
          <li key={l.product.id}>
            {l.qty} × {l.product.name}
          </li>
        ))}
      </ul>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const code = String(new FormData(e.currentTarget).get("code") ?? "");
          setMessage(cart.redeem(code) ? "Coupon accepted" : "Unknown coupon");
        }}
      >
        <input name="code" placeholder="Coupon: TEN" /> <button>Redeem</button> {message}
      </form>
    </main>
  );
}
```

Press **Run & preview** and try it.

## What the migration found

| Bug | Found by |
|---|---|
| 1. `price` versus `priceCents` | Writing the domain types |
| 2. Crash without a coupon | `Coupon \| null` as a parameter |
| 3. HTTP errors ignored | `unknown` and validation in the API client |
| 4. State changed directly | `readonly` in the state |
| 5. `reduce` without a start value | The type of the total |
| 6. The event passed as a product | The signature of `onAdd` |

None of them needed a clever type. Plain, honest types were enough.

## Your own migration: the checklist

**Prepare**
- [ ] Tests are green, and the build works
- [ ] `typescript`, `@types/react`, `@types/react-dom` installed
- [ ] `tsconfig.json` with `allowJs`, `strict`, `noEmit`
- [ ] `typecheck` in CI, and proven with a deliberate error
- [ ] Team rule: new files are TypeScript

**Convert**
- [ ] Domain types from real API answers
- [ ] Helpers and constants
- [ ] API client with validation
- [ ] Context, store and hooks
- [ ] Shared components, then pages
- [ ] Entry point, tests, stories

**Finish**
- [ ] `allowJs` removed, and no `.js` in `src`
- [ ] No unnecessary `any`, `!` and `as`
- [ ] `noUncheckedIndexedAccess` on
- [ ] ESLint with type information
- [ ] `prop-types` uninstalled
- [ ] A short note in the README on how types are used here

## Practice

:::question Q1. Which bug was found without converting any file, and why?
**Answer:** The wrong field name `price`. Writing the domain types from a real API answer forces you to compare what arrives with what is used.
:::

:::question Q2. How does `readonly` in the state type help?
**Answer:** It turns accidental changes such as `line.qty++` or `lines.push(…)` into errors. React needs new objects to notice a change.
:::

:::question Q3. Why does `useCart` now return an object rather than an array?
**Answer:** Five values in an array are easily mixed up. In a real migration this is a separate step, since all callers have to change.
:::

:::question Q4. Which bug did the compiler not find?
**Answer:** `{product.stock && …}` displays `0`. This is type-correct, as numbers can be rendered. Tests, a lint rule or careful reading find it.
:::

:::question Q5. Why does `COUPONS[code]` have an assertion with `undefined`?
**Answer:** Without `noUncheckedIndexedAccess`, a `Record<string, Coupon>` claims to have a value for each key. The assertion tells the truth. With the option on, it is not needed.
:::

:::question Q6. The migration is finished. What keeps the quality?
**Answer:** `strict`, lint rules against `any` and `!`, type checking in CI, validation at the borders, and reviews that look at types as part of the design.
:::

:::exercise Write the test for bug 4
Move the logic of `add` into a pure function, and prove that the old list is not changed.

**Solution**

```ts
type Line = { readonly id: string; readonly qty: number };

const addLine = (lines: readonly Line[], id: string): readonly Line[] =>
  lines.some((l) => l.id === id)
    ? lines.map((l) => (l.id === id ? { ...l, qty: l.qty + 1 } : l))
    : [...lines, { id, qty: 1 }];

const before = Object.freeze([Object.freeze({ id: "tea", qty: 1 })]);
const after = addLine(before, "tea");
console.log(before[0].qty, after[0].qty, before !== after, addLine(after, "cup").length);
```

```text
1 2 true 2
```

`Object.freeze` guards at runtime, and `readonly` guards while you type. In the hook, only `setLines((all) => addLine(all, product.id))` remains.
:::

:::exercise Remove lines and change quantities
Extend the cart by `setQty(id, qty)`. A quantity of 0 removes the line, and negative or broken numbers are refused.

**Solution**

```ts
type Line = { readonly id: string; readonly qty: number };

function setQty(lines: readonly Line[], id: string, qty: number): readonly Line[] {
  if (!Number.isInteger(qty) || qty < 0) throw new RangeError(`Invalid quantity: ${qty}`);
  if (qty === 0) return lines.filter((l) => l.id !== id);
  return lines.map((l) => (l.id === id ? { ...l, qty } : l));
}

const cart: readonly Line[] = [{ id: "tea", qty: 2 }, { id: "cup", qty: 1 }];
console.log(setQty(cart, "tea", 5), setQty(cart, "cup", 0));
try {
  setQty(cart, "tea", 1.5);
} catch (e) {
  console.log((e as Error).message);
}
```

```text
[ { id: 'tea', qty: 5 }, { id: 'cup', qty: 1 } ] [ { id: 'tea', qty: 2 } ]
Invalid quantity: 1.5
```

`number` also includes `NaN` and `1.5`. For rules about values you need code that runs.
:::

:::exercise Migrate your own component
Choose a real component from one of your projects, and go through the routine: rename, props, state, events, check, test. Write down what the compiler found.

**Solution**

There is no single solution. Compare your notes with this list of what people typically find:

1. An optional prop that was used without a check
2. A callback that receives more or fewer arguments than expected
3. State that starts as `null` and is read during the first render
4. A field of the API that has another name, or can be `null`
5. A prop that nobody passes any more

If you found nothing, that is a good sign too. Now it will stay that way.
:::

:::remember
- Setup, domain types, helpers, API, hooks, components, entry point, strict.
- Simple, honest types find most bugs: `null` where it can be `null`, `readonly` for state, real signatures for callbacks.
- Validate at the border, and trust inside.
- Convert first and improve the design afterwards.
- You now know TypeScript from the first annotation to a production migration. Go and convert something.
:::
