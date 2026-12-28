# Declaration Files and Library Types

:::goals
- Understand where the types of a package come from
- Solve "Could not find a declaration file for module"
- Write `.d.ts` files for JavaScript modules, globals and file types
- Extend the types of a library with module augmentation
- Repair or override wrong types
:::

## What is a declaration file?

:::eli10 The menu without the kitchen
A menu tells you what there is and what you get. It does not show how it is cooked. A `.d.ts` file is the menu of a JavaScript file: names and types, but no code.
:::

```ts nocheck norun
// math.js      export function add(a, b) { return a + b; }
// math.d.ts    the menu
export function add(a: number, b: number): number;
```

`tsc --declaration` writes such files from your TypeScript. You write them by hand only for JavaScript code that has no types.

## Where TypeScript looks

For `import x from "some-package"`, in this order:

1. The package's own types: `exports` with `"types"`, or the `types` field in its `package.json`
2. `node_modules/@types/some-package`, from the community project DefinitelyTyped
3. A `declare module "some-package"` in your project
4. Otherwise: "Could not find a declaration file for module 'some-package'"

| Error | Cause | Solution |
|---|---|---|
| Could not find a declaration file for module 'x' | JavaScript found, types not | `npm i -D @types/x`, or your own `.d.ts` |
| Cannot find module 'x' or its corresponding type declarations | Nothing found | Install the package, check the spelling and `moduleResolution` |
| Cannot find module './logo.svg' … | Not a code file | `declare module "*.svg"` |
| Module has no exported member 'y' | Old types, or the wrong package version | Align the versions of the package and `@types` |

Scoped packages have two underscores: the types for `@org/tool` are in `@types/org__tool`.

## Describe a JavaScript module

A quick start that silences the error and gives you `any`:

```ts nocheck norun
// src/types/old-lib.d.ts
declare module "old-lib";
```

Better: describe the few functions which you use.

```ts nocheck norun
// src/types/confetti.d.ts
declare module "confetti-old" {
  export type Options = { count?: number; colors?: string[] };
  export function fire(options?: Options): Promise<void>;
  const version: string;
  export default version;
}
```

You do not need to describe the whole library. Add functions when you use them.

:::warning One `import` changes everything
A `.d.ts` file with `import` or `export` at the top level is a **module**. Then `declare module "x"` no longer *creates* a module but *extends* an existing one. For new modules, use a file without top-level imports, and write `import("react").ReactNode` or put the imports inside the block.
:::

## Globals

Values that a `<script>` tag or a server puts on the page:

```ts
declare global {
  interface Window {
    dataLayer?: Record<string, unknown>[];
    __APP_VERSION__: string;
  }
  var isDebug: boolean | undefined; // `var`, not let or const, to reach globalThis
}

export function track(event: string) {
  window.dataLayer?.push({ event, version: window.__APP_VERSION__ });
}
globalThis.isDebug = true;
export {};
```

`declare global` works only inside of a module, so the file needs at least `export {}`.

## Extending a library: module augmentation

:::eli10 Adding a page to the menu
The restaurant cooks a new dish for you. You do not print a new menu. You put an extra page into the existing one.
:::

Interfaces with the same name are merged. That lets you add to a library's types:

```ts nocheck norun
// src/types/express.d.ts
import "express"; // makes this file a module, so the block below extends

declare module "express-serve-static-core" {
  interface Request {
    user?: { id: string; role: "admin" | "member" };
  }
}
```

Many libraries offer an interface that is **meant** to be extended:

```tsx
import type { CSSProperties } from "react";

declare module "react" {
  interface CSSProperties {
    [name: `--${string}`]: string | number; // allow CSS variables everywhere
  }
  namespace JSX {
    interface IntrinsicElements {
      "my-rating": React.HTMLAttributes<HTMLElement> & { value: number; max?: number };
    }
  }
}

const style: CSSProperties = { "--accent": "tomato" };

export default function App() {
  return <my-rating value={4} max={5} style={style}>4 of 5</my-rating>;
}
```

| Library | What to extend |
|---|---|
| Express | `Request` in `express-serve-static-core` |
| React | `CSSProperties`, `JSX.IntrinsicElements` |
| styled-components | `DefaultTheme` |
| i18next | `CustomTypeOptions` |
| TanStack Query | `Register` for the default error type |
| Vitest | `Matchers` for your own matchers |

You can add to an interface, and you cannot change the type of an existing property or extend a `type`.

## Files that are not code

```ts nocheck norun
// src/assets.d.ts
declare module "*.svg" {
  const url: string;
  export default url;
}
declare module "*.module.css" {
  const classes: Readonly<Record<string, string>>;
  export default classes;
}
```

TypeScript 7.1 can go further for some tools: with **content mappers**, plugins for Vue, Svelte, Astro, MDX or CSS modules translate such files for the compiler, and `tsc` checks them directly. They must be allowed explicitly with `--runExternalCode`.

## When a library's types are wrong

It happens. In the order of preference:

1. **Update** the package and its `@types`.
2. **Wrap it.** Write one function of your own with the right types, and use only that. The assertion then stands in one place.
3. **Extend it** with module augmentation if something is missing.
4. **Patch it** with `patch-package` or `pnpm patch`, and send the fix to the project.
5. **Replace it** with a local declaration, using `paths` for that one package.

```ts
// pretend that this comes from a library with poor types
const lib = { parse: (text: string): any => JSON.parse(text) };

// the only place in the project that uses lib.parse
export function parsePoint(text: string): { x: number; y: number } {
  const value: unknown = lib.parse(text);
  if (typeof value === "object" && value && "x" in value && "y" in value
    && typeof value.x === "number" && typeof value.y === "number") {
    return { x: value.x, y: value.y };
  }
  throw new Error("Not a point");
}
console.log(parsePoint('{"x":1,"y":2}'));
```

```text
{ x: 1, y: 2 }
```

## Good types for your own package

- Generate them with `declaration: true`, and do not write them by hand.
- Put `"types"` first in each block of `exports`.
- Packages whose types you mention in your public API must be `dependencies` (or peers), not `devDependencies`.
- Check the result with `npx publint` and `npx @arethetypeswrong/cli --pack`.

The chapter on performance, monorepos and publishing shows a complete example.

## Practice

:::question Q1. What is the difference between `.ts` and `.d.ts`?
**Answer:** A `.d.ts` file contains only types. It describes code that exists elsewhere, produces no JavaScript, and does not appear at runtime.
:::

:::question Q2. When do you need `@types/x`?
**Answer:** When package `x` is written in JavaScript and does not contain its own types. Check the npm page: a "TS" badge means built-in, "DT" means `@types`.
:::

:::question Q3. Why does `declare module "x"` suddenly say "Invalid module name in augmentation"?
**Answer:** The file has a top-level `import` or `export`, so it is a module, and the block tries to extend an existing module. Remove the import, or move it into the block.
:::

:::question Q4. Why `var` in `declare global` and not `const`?
**Answer:** Only `var` creates a property on `globalThis`. A `const` would be visible by name but not as `globalThis.x`.
:::

:::question Q5. Can you use augmentation to change `name: string` into `name: number`?
**Answer:** No. Merging can only add members. For changes, wrap the library or use a patch.
:::

:::question Q6. Should you commit your own `.d.ts` files for libraries?
**Answer:** Yes, they are source code. Put them into a folder such as `src/types` that is covered by `include`.
:::

:::exercise Describe a small library
The JavaScript package `tiny-store` is used like this. Write its declaration.

```js norun
import createStore, { version } from "tiny-store";
const store = createStore({ count: 0 });
store.get().count;
store.set({ count: 1 });
const stop = store.subscribe((state) => console.log(state.count));
stop();
```

**Solution**

```ts nocheck norun
// src/types/tiny-store.d.ts
declare module "tiny-store" {
  export type Store<S extends object> = {
    get(): Readonly<S>;
    set(patch: Partial<S>): void;
    subscribe(listener: (state: Readonly<S>) => void): () => void;
  };
  export default function createStore<S extends object>(initial: S): Store<S>;
  export const version: string;
}
```

The type parameter connects the start value with everything else. `subscribe` returns a function to stop.
:::

:::exercise A typed `window` value
Your server writes `<script>window.__USER__ = {...}</script>`. Declare it honestly and read it safely.

**Solution**

```ts
declare global {
  interface Window {
    __USER__?: unknown; // set by the server, so check it like any outside data
  }
}

export function readUser(): { name: string } | null {
  const raw = window.__USER__;
  if (
    typeof raw === "object" &&
    raw !== null &&
    "name" in raw &&
    typeof raw.name === "string"
  ) {
    return { name: raw.name };
  }
  return null;
}
```

Declaring it as `{ name: string }` would be more comfortable, and it would be a promise that nobody checks.
:::

:::exercise Register a default error type
Some libraries let you register types once for the whole project. Build this mechanism yourself.

**Solution**

```ts
interface Register {}                              // empty: users may extend it
type AppError = Register extends { error: infer E } ? E : Error; // default: Error

interface Register {                               // in the user's project
  error: { code: number; message: string };
}

function onError(handler: (error: AppError) => void) {
  handler({ code: 404, message: "Not found" } as AppError);
}
onError((e) => console.log(e.code, e.message));
```

```text
404 Not found
```

The interface is a mailbox. The library reads from it with a conditional type and has a default. TanStack Router and TanStack Query use this pattern.
:::

:::remember
- `.d.ts` files describe JavaScript code and contain no code themselves.
- Missing types: first `@types/x`, then your own `declare module`.
- Without a top-level import you declare a module; with one you extend it.
- Merge interfaces to extend Express, React and others.
- Wrap badly typed libraries in one function.
:::
