# Structuring a React Codebase

:::goals
- Compare "group by type" and "group by feature" folder strategies and know when each fits
- Build a feature-based structure with clear public APIs per feature
- Understand Feature-Sliced Design (FSD) and its layers: app, pages, widgets, features, entities, shared
- Know atomic design and where it helps (and where it doesn't)
- Organise code in layers: UI, hooks and state, services, API client, domain
- Use barrel files (`index.ts`) wisely, including their tree-shaking and performance costs
- Set up path aliases and enforce module boundaries with lint rules
:::

## Why Folder Structure Matters

:::eli10 A tidy toy room
If all your toys are in one giant box, finding the red Lego wheel takes forever. If you sort them by kind — all cars in one box, all Lego in another — it's better. But if you're building a Lego fire station, you'd love one box with everything for the fire station: the bricks, the little firefighter, the instructions. Folder structure is how you sort your code-toys so you can find and build things fast.
:::

React itself has no opinion about folders. That freedom is great for a weekend project and dangerous for a 5-year product with 30 engineers. A good structure:

- Tells you where new code goes, without a meeting.
- Keeps related code close (cohesion), unrelated code apart (coupling).
- Makes ownership clear (who reviews what).
- Lets you delete a feature by deleting a folder.

:::tip The "delete test"
Ask: "If product removes the wishlist feature tomorrow, how many folders do I touch?" In a good structure, the answer is one folder plus a route line.
:::

## Strategy 1: Group by Type

```text
src/
  components/
    Button.tsx
    CartItem.tsx
    ProductCard.tsx
    UserAvatar.tsx
  hooks/
    useCart.ts
    useProducts.ts
    useUser.ts
  services/
    cartService.ts
    productService.ts
  store/
    cartSlice.ts
    userSlice.ts
  utils/
    format.ts
  pages/
    CartPage.tsx
    ProductPage.tsx
```

**Good for:** small apps (under ~20 components), tutorials, prototypes. Everyone understands it instantly.

**Breaks down when:** the app grows. Working on "cart" means opening five folders. `components/` grows to 200 files. Nothing stops `ProductCard` from importing cart internals. Deleting a feature means hunting across the tree.

## Strategy 2: Group by Feature

```text
src/
  features/
    cart/
      components/CartItem.tsx
      components/CartDrawer.tsx
      hooks/useCart.ts
      api/cartApi.ts
      model/cartSlice.ts
      types.ts
      index.ts          <- public API
    products/
      components/ProductCard.tsx
      hooks/useProducts.ts
      api/productApi.ts
      index.ts
  shared/
    ui/Button.tsx
    lib/format.ts
  app/
    routes.tsx
    providers.tsx
```

**Good for:** medium and large apps, multiple teams. Each feature is a mini-app with everything it needs.

| Question | By type | By feature |
|---|---|---|
| Where does new cart code go? | Spread across 5 folders | `features/cart/` |
| Can a team own an area? | Hard | Yes, one folder |
| Delete a feature? | Hunt and peck | Delete one folder |
| Onboarding for small app | Very easy | Easy |
| Risk of cross-feature tangles | High | Lower with public APIs |

:::concept Colocation
Kent C. Dodds' rule: **"Place code as close to where it's relevant as possible."** A hook used only by `CartDrawer` lives next to it. A hook used by three cart components lives in `features/cart/hooks`. A hook used by three features moves to `shared/`. Code moves **up** only when it's actually shared. This keeps the shared folder small and meaningful.
:::

## Public APIs per Module

:::eli10 The shop counter
A shop has a counter. You ask for what you want, and the shopkeeper brings it from the back. You don't walk into the storeroom and dig through boxes. A feature's `index.ts` is its counter: other features ask for what's on the counter and never wander into the back room.
:::

```ts
// features/cart/index.ts — the ONLY file others may import
export { CartDrawer } from "./components/CartDrawer";
export { CartButton } from "./components/CartButton";
export { useCartCount } from "./hooks/useCartCount";
export type { CartItem } from "./types";
// Not exported: cartSlice internals, cartApi, helper components
```

```ts
// Elsewhere
import { CartButton, useCartCount } from "@/features/cart";   // OK
import { cartApi } from "@/features/cart/api/cartApi";      // not allowed
```

The public API is a **contract**. Inside the folder, the team can refactor freely as long as the exports keep working.

### Barrel files and their costs

A file whose only job is re-exporting is called a **barrel**. Barrels give clean imports, but they have real costs:

:::warning Barrels can hurt performance
1. **Dev server and tests load everything.** Importing one thing from a barrel makes the tool evaluate every module the barrel re-exports. In Vite dev (native ESM, unbundled) this means many extra requests. In Jest/Vitest it means a test that needs `Button` also loads 80 other components.
2. **Tree shaking can fail.** Bundlers drop unused exports only if they can prove the modules have no side effects. If any re-exported module has top-level side effects (or the package lacks `"sideEffects": false`), unused code ends up in the bundle.
3. **Circular imports.** Feature A's barrel imports B, B's barrel imports A. You get `undefined` at runtime depending on load order.
4. **Giant "export everything" barrels**, such as `src/index.ts` re-exporting the whole app, are the worst case.
:::

Practical rules:

- One barrel per **feature or package boundary**, exporting only the public API. Not a barrel in every folder.
- Never use `export * from` for large folders in app code; list exports explicitly so the public API is deliberate.
- Inside a feature, import with relative paths directly to files, not through your own barrel (avoids self-cycles).
- For libraries, mark `"sideEffects": false` (or list the files that do have side effects) in `package.json`.

:::note Framework help for barrels
Next.js has `experimental.optimizePackageImports` (and does it automatically for popular libraries like `lucide-react` and `@mui/material`) to rewrite barrel imports into direct imports. Some lint setups add `no-barrel-files` rules. The cleanest fix is still not to over-barrel.
:::

## Path Aliases

Deep relative imports are fragile and hard to read:

```ts
import { Button } from "../../../../shared/ui/Button";
```

Path aliases give stable, absolute-looking imports:

```json
// tsconfig.json
{
  "compilerOptions": {
    "baseUrl": ".",
    "paths": {
      "@/*": ["src/*"]
    }
  }
}
```

```ts
// vite.config.ts (Vite 6/7)
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath, URL } from "node:url";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
});
```

```ts
import { Button } from "@/shared/ui/Button";
```

:::tip Configure aliases once
TypeScript's `paths` only affect type checking. Your bundler and test runner need the alias too. Options: `vite-tsconfig-paths` plugin for Vite and Vitest, or define it in both places. Next.js reads `paths` from `tsconfig.json` automatically. Since TypeScript 5.x you can also use Node's `package.json` `"imports"` field (`"#/*"`) — supported by Node, TypeScript and modern bundlers without extra config.
:::

```json
// package.json — subpath imports (standard Node feature)
{
  "imports": {
    "#shared/*": "./src/shared/*",
    "#features/*": "./src/features/*"
  }
}
```

## Layered Architecture Inside the App

:::eli10 A restaurant
In a restaurant, the waiter (UI) takes your order. The head chef (hooks and state) decides what to cook. The cooks (services) do the work. The delivery driver (API client) fetches groceries from the market (the server). The recipe book (domain) says how dishes are made, no matter who cooks. Each one only talks to the next one in line.
:::

```mermaid
flowchart TD
  UI["UI components: JSX, styling"] --> H["Hooks and state: useCart, stores"]
  H --> S["Services and use-cases: checkout flow"]
  S --> A["API client: fetch, auth headers, errors"]
  A --> SRV["Server"]
  UI --> D["Domain: types and pure rules"]
  H --> D
  S --> D
```

| Layer | Contains | Must not |
|---|---|---|
| UI | Components, JSX, styles, a11y | Call `fetch` directly, hold business rules |
| Hooks / state | Custom hooks, query hooks, stores | Know about HTTP details |
| Services | Use-cases that combine calls and rules | Import React |
| API client | `fetch` wrapper, interceptors, DTO types | Know about components |
| Domain | Types, pure functions, validation | Import anything from other layers |

Dependencies point **one way**: UI → hooks → services → API. Everybody may use domain. Nothing below imports from above.

```ts
// domain/cart.ts — pure
export interface Line { sku: string; price: number; qty: number }
export const subtotal = (lines: Line[]) =>
  lines.reduce((s, l) => s + l.price * l.qty, 0);
export const canCheckout = (lines: Line[]) => lines.length > 0;
```

```ts
// api/cartClient.ts — transport
import { http } from "@/shared/api/http";
import type { Line } from "@/domain/cart";
export const fetchCart = () => http.get<{ lines: Line[] }>("/cart");
export const placeOrder = (lines: Line[]) => http.post("/orders", { lines });
```

```ts
// services/checkout.ts — use-case, no React
import { canCheckout, type Line } from "@/domain/cart";
import { placeOrder } from "@/api/cartClient";

export async function checkout(lines: Line[]) {
  if (!canCheckout(lines)) throw new Error("Cart is empty");
  return placeOrder(lines);
}
```

```tsx
// features/cart/hooks/useCheckout.ts — state glue
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { checkout } from "@/services/checkout";

export function useCheckout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: checkout,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["cart"] }),
  });
}
```

:::concept Hexagonal / "ports and adapters" for the frontend
The layered idea comes from hexagonal (ports and adapters) and clean architecture. The domain is in the centre; the outside world (HTTP, storage, analytics) plugs in through adapters. On the frontend you rarely need the full ceremony. Take the two useful ideas: **pure domain logic** that's easy to test, and **adapters at the edges** so you can swap transports. Chapter 4 shows DTO-to-domain adapters in detail.
:::

## Feature-Sliced Design (FSD)

:::eli10 A building with floors
Think of a building where people on higher floors can take the stairs down, but nobody can go up. The ground floor (shared) has the water and electricity everyone uses. The top floor (app) is the control room. Because you can only go down, there's never a messy loop where two floors depend on each other.
:::

**Feature-Sliced Design** is a published methodology (feature-sliced.design) that standardises frontend structure. It has three levels: **layers**, **slices**, and **segments**.

### Layers (top to bottom)

| Layer | Purpose | Example |
|---|---|---|
| `app` | App setup: providers, router, global styles | `app/providers.tsx` |
| `pages` | Full pages for routes, compose widgets | `pages/product-details` |
| `widgets` | Big self-contained UI blocks | `widgets/header`, `widgets/product-list` |
| `features` | User actions that bring value | `features/add-to-cart`, `features/auth-by-email` |
| `entities` | Business things | `entities/product`, `entities/user` |
| `shared` | Reusable, business-agnostic code | `shared/ui`, `shared/api`, `shared/lib` |

(Older FSD versions also had a `processes` layer; it is deprecated.)

**The import rule:** a module may only import from layers **strictly below** it. `features` can use `entities` and `shared`, but not `widgets` or other `features`. Slices on the same layer cannot import each other.

```mermaid
flowchart TD
  APP["app"] --> PAGES["pages"]
  PAGES --> WIDGETS["widgets"]
  WIDGETS --> FEATURES["features"]
  FEATURES --> ENTITIES["entities"]
  ENTITIES --> SHARED["shared"]
```

### Slices and segments

Inside a layer (except `app` and `shared`), code is split into **slices** by business domain: `entities/product`, `entities/user`. Inside a slice, **segments** split by technical purpose:

- `ui` — components
- `model` — state, stores, business logic
- `api` — requests
- `lib` — helpers
- `config` — constants, flags

```text
src/
  app/
    providers/
    router/
    styles/
  pages/
    product-details/
      ui/ProductDetailsPage.tsx
      index.ts
  widgets/
    product-gallery/
      ui/ProductGallery.tsx
      index.ts
  features/
    add-to-cart/
      ui/AddToCartButton.tsx
      model/useAddToCart.ts
      api/addToCart.ts
      index.ts
  entities/
    product/
      ui/ProductCard.tsx
      model/types.ts
      api/productApi.ts
      index.ts
    cart/
      model/cartStore.ts
      index.ts
  shared/
    ui/Button/
    api/http.ts
    lib/format.ts
    config/env.ts
```

:::concept Entity vs feature — the most common confusion
An **entity** is a noun: product, user, order. It shows and stores the thing (`ProductCard`, `productApi`, product types). A **feature** is a verb that gives the user value: "add to cart", "rate product", "log in". The `AddToCartButton` lives in `features/add-to-cart`, and the page composes `<ProductCard actions={<AddToCartButton id={p.id} />} />`. The card (entity) doesn't import the feature — the page injects it. This is how FSD avoids cross-imports.
:::

:::warning FSD costs
FSD has a learning curve, and "is this a widget or a feature?" debates can burn time. For apps under ~30 screens, a simple `features/ + shared/` structure is often enough. Adopt FSD when you have multiple teams and need strict, documented rules — and use its linter (Steiger) to check the rules automatically.
:::

## Atomic Design

:::eli10 Chemistry for UI
Atoms are the tiniest bits (a button, a label). Atoms join into molecules (a search box = input + button). Molecules join into organisms (a header = logo + search box + menu). Organisms fill templates (page layouts), and templates with real content become pages.
:::

Brad Frost's **atomic design** has five levels:

| Level | Example |
|---|---|
| Atoms | `Button`, `Input`, `Icon`, `Label` |
| Molecules | `SearchField` (Input + Button), `FormField` (Label + Input + Error) |
| Organisms | `Header`, `ProductGrid`, `CheckoutForm` |
| Templates | `TwoColumnLayout`, `DashboardLayout` |
| Pages | `HomePage` with real data |

**Where it shines:** designing and documenting a **design system** — it gives designers and developers a shared vocabulary.

**Where it hurts:** as the folder structure for a whole app. "Is a `ProductCard` a molecule or an organism?" has no business answer, and atomic folders group by visual size, not by feature — so it has the same problems as group-by-type.

:::tip Combine them
A common, healthy combination: atomic-ish levels inside `shared/ui` or a `packages/ui` design-system package (primitives → composites), and feature-based or FSD structure for the app itself. Chapter 3 covers component layers in detail.
:::

## Enforcing Boundaries

:::eli10 Fences need gates
Saying "please don't walk on the grass" works for a week. A little fence works for years. Lint rules are the fence: they turn your structure rules into errors in the editor and in CI.
:::

Documentation alone won't hold a structure together. Automate it.

### Option A: `no-restricted-imports` (built into ESLint)

```js
// eslint.config.js (ESLint 9 flat config)
export default [
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{
          group: ["@/features/*/*"],
          message: "Import features through their public API: @/features/<name>",
        }],
      }],
    },
  },
];
```

This blocks deep imports like `@/features/cart/api/cartApi` but allows `@/features/cart`.

### Option B: `eslint-plugin-boundaries`

This plugin lets you describe element types and which may import which.

```js
// eslint.config.js
import boundaries from "eslint-plugin-boundaries";

export default [
  {
    files: ["src/**/*.{ts,tsx}"],
    plugins: { boundaries },
    settings: {
      "import/resolver": { typescript: true },
      "boundaries/elements": [
        { type: "app", pattern: "src/app" },
        { type: "pages", pattern: "src/pages/*", capture: ["page"] },
        { type: "features", pattern: "src/features/*", capture: ["feature"] },
        { type: "entities", pattern: "src/entities/*", capture: ["entity"] },
        { type: "shared", pattern: "src/shared" },
      ],
    },
    rules: {
      "boundaries/element-types": ["error", {
        default: "disallow",
        rules: [
          { from: "app", allow: ["pages", "features", "entities", "shared"] },
          { from: "pages", allow: ["features", "entities", "shared"] },
          { from: "features", allow: ["entities", "shared"] },
          { from: "entities", allow: ["shared"] },
          { from: "shared", allow: ["shared"] },
        ],
      }],
      // Only import a slice through its index file
      "boundaries/entry-point": ["error", {
        default: "disallow",
        rules: [{ target: ["features", "entities", "pages"], allow: "index.ts" }],
      }],
    },
  },
];
```

:::note Plugin versions
The rule names above (`element-types`, `entry-point`) are from eslint-plugin-boundaries 4.x/5.x. Newer major versions may rename or merge rules — check the plugin's docs for your version. For FSD specifically, use the official Steiger linter or `@feature-sliced/eslint-config`.
:::

### Option C: Monorepo-level boundaries

In a monorepo (Chapter 6), each feature can be a **package** with its own `package.json` and `exports` field. Node and bundlers then physically refuse deep imports that aren't exported. Nx adds `@nx/enforce-module-boundaries` with tags like `scope:checkout` and `type:ui`.

```json
// packages/cart/package.json
{
  "name": "@shop/cart",
  "exports": {
    ".": "./src/index.ts"
  }
}
```

Importing `@shop/cart/src/internal` now fails at resolution time.

### Detecting cycles

```bash
# madge finds circular dependencies
npx madge --circular --extensions ts,tsx src/
```

```text
✖ Found 1 circular dependency!
1) features/cart/index.ts > features/checkout/index.ts > features/cart/index.ts
```

`eslint-plugin-import`'s `import/no-cycle` rule does the same inside ESLint, but it is slow on large codebases. `dependency-cruiser` is another option that also draws dependency graphs.

## Example: A Medium-Sized App

Here is a realistic tree for a 40-screen e-commerce admin app, React 19 + Vite + React Router 7 + TanStack Query + Zustand.

```text
src/
  app/
    main.tsx              # createRoot, mounts <App/>
    App.tsx               # providers + router
    providers/
      QueryProvider.tsx
      ThemeProvider.tsx
      AuthProvider.tsx
    router/
      routes.tsx          # lazy routes per page
    styles/global.css
  pages/
    orders/
      OrdersPage.tsx
      OrderDetailsPage.tsx
      index.ts
    products/
    settings/
  features/
    order-refund/
      ui/RefundDialog.tsx
      model/useRefund.ts
      api/refund.ts
      index.ts
    product-bulk-edit/
    auth-login/
  entities/
    order/
      ui/OrderStatusBadge.tsx
      model/types.ts
      model/mappers.ts    # DTO -> domain
      api/orderApi.ts
      index.ts
    product/
    customer/
  shared/
    api/
      http.ts             # typed fetch wrapper
      errors.ts
    ui/                   # design-system primitives (or a package)
      Button/
      Dialog/
      DataTable/
    lib/
      format.ts
      dates.ts
    config/
      env.ts
    hooks/
      useDebounce.ts
  test/
    msw/handlers.ts
    setup.ts
```

```tsx
// app/router/routes.tsx — each page is a lazy chunk
import { lazy } from "react";
import { createBrowserRouter } from "react-router";

const OrdersPage = lazy(() => import("@/pages/orders"));
const ProductsPage = lazy(() => import("@/pages/products"));

export const router = createBrowserRouter([
  { path: "/orders", Component: OrdersPage },
  { path: "/products", Component: ProductsPage },
]);
```

:::tip Lazy pages need a default export or a wrapper
`React.lazy` expects a module with a `default` export. If your page barrel uses named exports, write `lazy(() => import("@/pages/orders").then(m => ({ default: m.OrdersPage })))`, or use React Router 7's route `lazy` property, which loads `Component`, `loader` and more together.
:::

## Naming and Conventions

A few conventions remove daily friction:

- **File names**: pick one style. `PascalCase.tsx` for components and `camelCase.ts` for others is common; `kebab-case` everywhere is also common and avoids case-sensitivity bugs on macOS vs Linux CI.
- **One component per file** for exported components. Small private helpers can stay in the same file.
- **Tests next to code**: `Button.tsx`, `Button.test.tsx`, `Button.stories.tsx`.
- **Hooks start with `use`**, always — the Rules of Hooks lint depends on it.
- **No generic names** like `utils.ts`, `helpers.ts`, `common/`. Name by purpose: `format-currency.ts`, `dates.ts`.

:::warning Case-sensitivity bugs
macOS file systems are case-insensitive by default; Linux CI is case-sensitive. Importing `./button` when the file is `Button.tsx` works on your laptop and fails in CI. Enable `forceConsistentCasingInFileNames` in `tsconfig.json` (on by default in recent TypeScript).
:::

## Practice

:::question Q1. When is "group by type" a reasonable choice, and when does it break down?
**Answer:** It's fine for small apps, prototypes and tutorials where the whole app fits in your head. It breaks down as the app grows: one feature's code spreads across many folders (low cohesion), folders like `components/` grow huge, ownership is unclear, nothing stops cross-feature imports, and deleting a feature means hunting across the tree.
:::

:::question Q2. What is a public API for a feature, and why does it matter?
**Answer:** It's the single entry file (usually `index.ts`) that lists what other code may use from the feature. Everything else is private. It matters because it creates a contract: the owning team can refactor internals freely, other teams can't create hidden dependencies, and lint rules can enforce it.
:::

:::question Q3. Give three downsides of barrel files and how to reduce them.
**Answer:** (1) Dev servers and test runners load every re-exported module, slowing startup; (2) tree shaking may fail if modules have side effects or `sideEffects` isn't declared; (3) they make circular imports easy. Reduce by using barrels only at feature/package boundaries, exporting explicitly instead of `export *`, importing directly by relative path inside a feature, and declaring `"sideEffects": false` for libraries.
:::

:::question Q4. In Feature-Sliced Design, what's the import rule, and how does an entity show a feature's button without importing it?
**Answer:** A module may only import from layers strictly below it, and slices on the same layer can't import each other. To show a feature's button inside an entity's UI, the higher layer (page or widget) composes them: it renders `<ProductCard actions={<AddToCartButton />} />`, passing the feature in as a prop or child. The entity stays unaware of the feature.
:::

:::question Q5. What's the difference between an entity and a feature in FSD?
**Answer:** An entity is a business noun (product, user, order) — its types, API and display components. A feature is a user action that brings value (add to cart, log in, rate product). Features use entities; entities never use features.
:::

:::question Q6. Why is atomic design a good fit for a design system but a weaker fit for the whole app's folder structure?
**Answer:** For a design system it gives a shared vocabulary for building UI from small to large pieces. For a whole app it groups code by visual size, not by business feature — so you get the same scattering and ownership problems as group-by-type, plus endless debates about whether something is a molecule or an organism.
:::

:::question Q7. What does `"paths"` in `tsconfig.json` do, and what else must be configured?
**Answer:** It tells the TypeScript compiler how to resolve aliases like `@/*` for type checking. It does not change runtime resolution, so the bundler (Vite, webpack) and test runner (Vitest, Jest) also need the alias — via plugins like `vite-tsconfig-paths`, or matching config. Next.js reads `paths` automatically. Node's `package.json` `"imports"` field is a standard alternative.
:::

:::question Q8. What does this print, and why? Assume `a.ts` is the entry point.
```ts
// a.ts
import { b } from "./b";
export const a = "A";
console.log("a sees", b);

// b.ts
import { a } from "./a";
export const b = "B";
console.log("b sees", typeof a);
```
**Answer:**
```text
ReferenceError: Cannot access 'a' before initialization
```
Because of the cycle, `b.ts` runs first (it's a dependency of `a.ts`), while `a`'s `const` binding is still in its temporal dead zone. Even `typeof a` throws for a TDZ binding. If `b.ts` only used `a` inside a function called later, it would work — which is why cycles cause "works sometimes" bugs. Tools like `madge --circular` catch them.
:::

:::exercise Restructure by feature
Move this "by type" tree into a feature-based tree with public APIs. Features: `auth`, `products`, `cart`.

```text
src/components/LoginForm.tsx
src/components/ProductCard.tsx
src/components/ProductList.tsx
src/components/CartDrawer.tsx
src/components/Button.tsx
src/hooks/useAuth.ts
src/hooks/useProducts.ts
src/hooks/useCart.ts
src/services/api.ts
src/utils/formatPrice.ts
```

**Solution**

```text
src/
  app/
    App.tsx
  features/
    auth/
      LoginForm.tsx
      useAuth.ts
      index.ts          # export { LoginForm, useAuth }
    products/
      ProductCard.tsx
      ProductList.tsx
      useProducts.ts
      index.ts          # export { ProductList, ProductCard, useProducts }
    cart/
      CartDrawer.tsx
      useCart.ts
      index.ts          # export { CartDrawer, useCart }
  shared/
    ui/Button.tsx
    api/http.ts         # was services/api.ts
    lib/formatPrice.ts
```

Why it works: each feature folder holds everything it needs; `Button`, the HTTP client and formatting are used by several features, so they live in `shared/`. Other code imports only from `@/features/<name>`.
:::

:::exercise Write the boundary lint rule
Using ESLint 9 flat config and only built-in rules, block: (1) deep imports into any feature (`@/features/x/anything`), and (2) any import from `@/features` inside `src/shared`.

**Solution**

```js
// eslint.config.js
export default [
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{
          group: ["@/features/*/**"],
          message: "Use the feature's public API: @/features/<name>",
        }],
      }],
    },
  },
  {
    files: ["src/shared/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{
          group: ["@/features", "@/features/**", "@/pages/**"],
          message: "shared/ must not depend on features or pages",
        }],
      }],
    },
  },
];
```

Why it works: the first block applies everywhere and rejects any path with something after the feature name. The second block only applies inside `shared/` and bans all feature and page imports, keeping shared code at the bottom of the dependency graph. Note that a later config object for the same rule replaces the earlier one for matching files, so inside `shared/` the second rule wins — which is fine, as it's stricter for features. Relative imports (`../../features`) would slip through; add patterns like `**/features/**` if your team uses them.
:::

:::exercise Fix a cross-slice import with composition
`entities/product/ui/ProductCard.tsx` imports `AddToCartButton` from `features/add-to-cart`, breaking the FSD rule. Fix it.

**Solution**

```tsx
// entities/product/ui/ProductCard.tsx
import type { ReactNode } from "react";
import type { Product } from "../model/types";

export function ProductCard(
  { product, actions }: { product: Product; actions?: ReactNode },
) {
  return (
    <article>
      <h3>{product.title}</h3>
      <p>{product.price}</p>
      {actions && <footer>{actions}</footer>}
    </article>
  );
}
```

```tsx
// widgets/product-list/ui/ProductList.tsx
import { ProductCard, useProducts } from "@/entities/product";
import { AddToCartButton } from "@/features/add-to-cart";

export function ProductList() {
  const { data = [] } = useProducts();
  return data.map((p) => (
    <ProductCard key={p.id} product={p}
      actions={<AddToCartButton productId={p.id} />} />
  ));
}
```

Why it works: the entity exposes a slot (`actions`) and knows nothing about carts. The widget — a higher layer — is allowed to import both and wires them together. This is inversion of control through composition.
:::

:::remember
- Structure exists so people know where code goes, related code stays together, and features can be owned and deleted cleanly.
- Group by type for small apps; group by feature as soon as the app or team grows.
- Give each feature or package one public API file; ban deep imports into other features.
- Barrels are fine at boundaries; avoid barrels everywhere and `export *` of big folders — they slow dev/tests, hurt tree shaking and invite cycles.
- Layer the code: UI → hooks/state → services → API client, with pure domain logic usable by all and dependencies pointing one way.
- Feature-Sliced Design: app, pages, widgets, features, entities, shared — import only downward; compose across slices from a higher layer.
- Atomic design is great for a design system's vocabulary, weak as the whole app's folder structure.
- Configure path aliases for TypeScript, bundler and tests; consider Node's `"imports"` field.
- Enforce boundaries with lint rules (`no-restricted-imports`, eslint-plugin-boundaries, Nx tags) and detect cycles with madge or dependency-cruiser.
:::
