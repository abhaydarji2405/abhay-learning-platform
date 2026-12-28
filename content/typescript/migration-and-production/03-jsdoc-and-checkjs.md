# JSDoc: Types Without Leaving JavaScript

:::goals
- Turn on type checking in JavaScript files with one comment
- Write parameters, objects, generics and assertions in JSDoc
- Import types from `.ts` files and from packages into JavaScript
- Use JSDoc as the first step of a migration
- Know what changed in TypeScript 7 and where JSDoc ends
:::

## Type checking with one line

:::eli10 Notes in the margin
You have a finished book and cannot rewrite it. But you can write notes in the margin: "this is a number", "careful, may be empty". The text stays the same, and a careful reader finds mistakes with the help of your notes.
:::

Put `// @ts-check` on the first line of a `.js` file. Your editor then checks it, with no build step and no configuration:

```js check norun
// @ts-check
const prices = [3, 5, 8];
const total = prices.reduce((a, b) => a + b, 0);
// Error: Property 'toUpercase' does not exist on type 'number'.
console.log(total.toUpercase());
```

Inference alone finds typos and wrong calls. For parameters, the compiler needs your help:

```js check
// @ts-check

/**
 * Adds tax to a price.
 * @param {number} cents
 * @param {number} [rate] a fraction, for example 0.2
 * @returns {number}
 */
function withTax(cents, rate = 0.2) {
  return Math.round(cents * (1 + rate));
}

console.log(withTax(1000));
// Error: Argument of type 'string' is not assignable to parameter of type 'number'.
withTax("1000");
```

```text
1200
```

At runtime these are only comments. Hovering `withTax` shows the types and your description.

| You write | In TypeScript |
|---|---|
| `@param {string} name` | `name: string` |
| `@param {string} [name]` | `name?: string` |
| `@param {...number} n` | `...n: number[]` |
| `@returns {Promise<void>}` | `: Promise<void>` |
| `@type {string \| null}` | `: string \| null` |
| `@typedef` | `type X = …` |
| `@template T` | `<T>` |
| `@satisfies {T}` | `satisfies T` |
| `/** @type {T} */ (value)` | `value as T` |
| `/** @type {const} */ (value)` | `value as const` |

## Whole functions and objects

```js check
// @ts-check

/**
 * @typedef {object} User
 * @property {number} id
 * @property {string} name
 * @property {"admin" | "member"} [role]
 */

/** @typedef {{ kind: "circle", r: number } | { kind: "square", side: number }} Shape */

/** @type {(shape: Shape) => number} */
const area = (shape) => (shape.kind === "circle" ? Math.PI * shape.r ** 2 : shape.side ** 2);

/** @type {User[]} */
const users = [{ id: 1, name: "Ana", role: "admin" }];
// Error: Argument of type '{ id: number; }' is not assignable to parameter of type
//        'User'.
users.push({ id: 2 });

console.log(area({ kind: "square", side: 3 }), users[0].role);
```

```text
9 admin
```

Any TypeScript type may stand inside the braces: unions, literals, template literals, conditional types. `@type` before a function types all of its parameters at once, which is often shorter than many `@param` lines.

## Generics, assertions and constants

```js check
// @ts-check

/**
 * @template T
 * @template {keyof T} K
 * @param {T[]} items
 * @param {K} key
 * @returns {T[K][]}
 */
const pluck = (items, key) => items.map((i) => i[key]);
const names = pluck([{ id: 1, name: "Ana" }], "name");
//    ^? const names: string[]

const SIZES = /** @type {const} */ (["s", "m", "l"]);
/** @typedef {typeof SIZES[number]} Size */

const raw = JSON.parse('{"size":"m"}');
const size = /** @type {Size} */ (raw.size); // the brackets are required
console.log(names, size);

/** @satisfies {Record<string, Size>} */
const defaults = { shirt: "m", socks: "s" };
console.log(defaults.shirt);
```

```text
[ 'Ana' ] m
m
```

## Using types from elsewhere

You do not have to write large types in comments. Put them in a `.ts` or `.d.ts` file and import them. This is a very good first step of a migration:

```ts nocheck norun
// types.ts
export type Order = { id: string; total: number; status: "open" | "paid" };
```

```js norun
// @ts-check
/** @import { Order } from "./types.ts" */
/** @import { ComponentProps } from "react" */

/** @param {Order} order */
export const isOpen = (order) => order.status === "open";

/** @type {import("vite").UserConfig} */
export default { server: { port: 3000 } };
```

- `@import` exists since TypeScript 5.5 and looks like a normal import.
- `import("vite").UserConfig` inside a type is handy for a single use, for instance in configuration files.

## Classes

```js check
// @ts-check
class Counter {
  /** @private */
  _n = 0;
  /** @readonly */
  step;
  /** @type {string | undefined} */
  label;

  /** @param {number} step */
  constructor(step) {
    this.step = step;
  }
  add() {
    this._n += this.step;
    return this._n;
  }
}
const c = new Counter(2);
console.log(c.add());
// Error: Cannot assign to 'step' because it is a read-only property.
c.step = 5;
// Error: Property '_n' is private and only accessible within class 'Counter'.
console.log(c._n);
```

## React components in JSDoc

```jsx norun
// @ts-check
import { useState } from "react";

/**
 * @param {{ start?: number, onChange?: (n: number) => void }} props
 */
export function Counter({ start = 0, onChange }) {
  const [n, setN] = useState(start);
  const [user, setUser] = useState(/** @type {{ name: string } | null} */ (null));
  return <button onClick={() => { setN(n + 1); onChange?.(n + 1); }}>{user?.name} {n}</button>;
}
```

Props are fine. `useState(null)` shows where it becomes tiring, and why most React teams move to `.tsx` in the end.

## Checking a whole project

```json
{
  "compilerOptions": {
    "allowJs": true,
    "checkJs": true,
    "noEmit": true,
    "strict": true,
    "target": "es2023",
    "module": "esnext",
    "moduleResolution": "bundler"
  },
  "include": ["src"]
}
```

`checkJs` treats all JavaScript files as if `// @ts-check` were on top. For a large project, turn it on and put `// @ts-nocheck` into the files that are not ready, or leave it off and add `// @ts-check` file by file. Single lines are silenced with `// @ts-expect-error: reason`.

A library in JavaScript can even publish types: `tsc --allowJs --declaration --emitDeclarationOnly` writes `.d.ts` files from the JSDoc.

## What changed in TypeScript 7

The compiler was rewritten in Go, and JSDoc support was simplified. JavaScript now follows the same rules as TypeScript more often. If an old project suddenly has errors, look for these:

| Old style | Now |
|---|---|
| `@type {Function}` with Closure syntax `function(string): void` | `(s: string) => void` |
| `@type {?}` or a lonely `?` | `any` or `unknown` |
| `@type {string!}` | `string` |
| Using a value as a type: `@type {defaults}` | `@type {typeof defaults}` |
| `@enum` | `@typedef` with `keyof typeof` |
| `@class` or `@constructor` on a function | A real `class` |

## JSDoc or `.ts`?

| | JSDoc | `.ts` |
|---|---|---|
| Build step | None | Needed, or type stripping in Node.js |
| Length | Long | Short |
| `interface`, overloads, generic calls `f<T>()` | Awkward or missing | Yes |
| Good for | Scripts, config files, small libraries, first step | Applications |

Well-known projects such as Svelte write their library code in JavaScript with JSDoc. So it is not a toy. For an app with many object types, `.ts` is more comfortable.

## Practice

:::question Q1. What does `// @ts-check` do?
**Answer:** It turns on type checking for this JavaScript file, in the editor and in `tsc` if the file is included with `allowJs`.
:::

:::question Q2. How do you write an optional parameter in JSDoc?
**Answer:** With square brackets round the name: `@param {string} [name]`.
:::

:::question Q3. How do you write `as User` in JavaScript?
**Answer:** `/** @type {User} */ (value)`. The round brackets are required, otherwise it is not an assertion.
:::

:::question Q4. Where should you keep large types while the code is still JavaScript?
**Answer:** In a `.ts` or `.d.ts` file, brought in with `@import`. When the JavaScript files are converted later, the types are ready.
:::

:::question Q5. Does JSDoc make the program slower?
**Answer:** No. Comments are ignored at runtime and removed when the code is minified.
:::

:::question Q6. How do you silence one error in a JavaScript file?
**Answer:** With `// @ts-expect-error: reason` on the line above. It reports when the error no longer exists.
:::

:::exercise Add types to a helper
Type this function so that the callback and the result are checked.

```js norun
export function groupBy(items, getKey) {
  const groups = {};
  for (const item of items) (groups[getKey(item)] ??= []).push(item);
  return groups;
}
```

**Solution**

```js check
// @ts-check
/**
 * @template T
 * @template {string} K
 * @param {readonly T[]} items
 * @param {(item: T) => K} getKey
 * @returns {Partial<Record<K, T[]>>}
 */
function groupBy(items, getKey) {
  /** @type {Partial<Record<K, T[]>>} */
  const groups = {};
  for (const item of items) (groups[getKey(item)] ??= []).push(item);
  return groups;
}

const byLength = groupBy(["a", "bb", "c"], (s) => (s.length > 1 ? "long" : "short"));
//    ^? const byLength: Partial<Record<"long" | "short", string[]>>
console.log(byLength);
```

```text
{ short: [ 'a', 'c' ], long: [ 'bb' ] }
```

`Partial` is honest: a group without members does not exist.
:::

:::exercise Type a config file
Give this configuration object autocomplete and checks without converting it to TypeScript.

```js norun
export default { plugins: [], server: { port: "3000" } };
```

**Solution**

```js norun
// @ts-check
import { defineConfig } from "vite";

export default defineConfig({ plugins: [], server: { port: 3000 } });
```

Many tools have a `defineConfig` function, which does nothing but give types. Without one, use `/** @type {import("vite").UserConfig} */`. The check finds the mistake: `port` must be a number.
:::

:::exercise Validate and narrow
Write an `isUser` type guard in JSDoc.

**Solution**

```js check
// @ts-check
/** @typedef {{ id: number, name: string }} User */

/**
 * @param {unknown} value
 * @returns {value is User}
 */
const isUser = (value) =>
  typeof value === "object" && value !== null
  && "id" in value && typeof value.id === "number"
  && "name" in value && typeof value.name === "string";

/** @type {unknown} */
const data = JSON.parse('{"id":1,"name":"Ana"}');
if (isUser(data)) console.log(data.name.toUpperCase());
```

```text
ANA
```

`value is User` works as the return type, just as in TypeScript.
:::

:::remember
- `// @ts-check` gives you type checking in JavaScript with no setup.
- `@param`, `@typedef`, `@template`, `@satisfies` and `@import` cover most needs.
- An assertion is `/** @type {T} */ (value)`, with brackets.
- Keep big types in a `.ts` file, and import them.
- TypeScript 7 dropped the old Closure syntax.
:::
