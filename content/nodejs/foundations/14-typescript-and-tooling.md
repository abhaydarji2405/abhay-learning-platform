# TypeScript and Tooling

:::goals
- Run TypeScript directly in Node.js
- Set up a project with checks
- Write tests with node:test
- Use formatting, linting and Git hooks
:::

## TypeScript without building

:::eli10 The spell checker
A spell checker underlines "teh" while you are typing, long before the teacher sees it. TypeScript does this for programs: "Attention, `price` is a text here, and you want to calculate with it."
:::

Node.js can start `.ts` files directly. It simply removes the types and runs the rest:

```bash
node server.ts
node --watch server.ts
```

```ts
type Product = { id: number; name: string; priceCents: number };

function total(items: Product[]): number {
  return items.reduce((sum, p) => sum + p.priceCents, 0);
}
console.log(total([{ id: 1, name: "tea", priceCents: 450 }]));
```

Important: Node.js does **not check** the types. That is done by the editor and `tsc --noEmit`. And only types that can simply be removed work: no `enum`, no `namespace`, no `constructor(private x)`. The setting `erasableSyntaxOnly` watches over it:

```json
{
  "compilerOptions": {
    "target": "ESNext",
    "module": "NodeNext",
    "strict": true,
    "noEmit": true,
    "erasableSyntaxOnly": true,
    "verbatimModuleSyntax": true,
    "rewriteRelativeImportExtensions": true,
    "noUncheckedIndexedAccess": true,
    "types": ["node"]
  },
  "include": ["src", "test"]
}
```

Imports are written with the real ending: `import { total } from "./cart.ts"`, and pure types with `import type`.

:::tip Learn it completely
This website has a whole TypeScript course. The examples in this book are in JavaScript, so that everybody can follow them. In real projects, take TypeScript.
:::

## Types in JavaScript

It also works without `.ts` files, using comments:

```js
// @ts-check
/**
 * @param {{ price: number, quantity: number }[]} items
 * @returns {number}
 */
function total(items) {
  return items.reduce((sum, i) => sum + i.price * i.quantity, 0);
}
console.log(total([{ price: 4.5, quantity: 2 }]));
```

```text
9
```

## Tests are built in

```js local
import { describe, it, mock, test } from "node:test";
import assert from "node:assert/strict";

const discount = (cents, percent) => {
  if (percent < 0 || percent > 100) throw new RangeError("0 to 100");
  return Math.round(cents * (1 - percent / 100));
};

describe("discount", () => {
  it("lowers the price", () => assert.equal(discount(1000, 10), 900));
  it("rounds to whole cents", () => assert.equal(discount(999, 50), 500));
  it("refuses nonsense", () => assert.throws(() => discount(1, 101), RangeError));
});

test("mail is sent once", () => {
  const send = mock.fn(() => "ok");
  send("ana");
  assert.equal(send.mock.callCount(), 1);
  assert.deepEqual(send.mock.calls[0].arguments, ["ana"]);
});
```

```bash
node --test                          # finds *.test.js, *.test.ts and the folder test/
node --test --watch
node --test --experimental-test-coverage
```

```text noout
▶ discount
  ✔ lowers the price (0.41ms)
  ✔ rounds to whole cents (0.08ms)
  ✔ refuses nonsense (0.19ms)
✔ discount (1.2ms)
✔ mail is sent once (0.3ms)
ℹ tests 4
ℹ pass 4
ℹ fail 0
```

Many projects use **Vitest** instead: faster feedback, the same settings as Vite, and good displays. The ideas are the same. Volume 2, chapter 13 tests a complete API.

Turn time forward in tests, instead of waiting:

```js
import { mock } from "node:test";

mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
let fired = false;
setTimeout(() => { fired = true; }, 60_000);
mock.timers.tick(59_999);
console.log(fired, Date.now());
mock.timers.tick(1);
console.log(fired);
mock.timers.reset();
```

```text
false 59999
true
```

## Tools for order

| Task | Tool | Command |
|---|---|---|
| format | Prettier or Biome | `prettier --write .` |
| find mistakes | ESLint, Oxlint or Biome | `eslint .` |
| check types | TypeScript | `tsc` |
| tests | node:test, Vitest | `node --test` |
| unused code | Knip | `npx knip` |

```js norun
// eslint.config.js
import js from "@eslint/js";
import globals from "globals";
import ts from "typescript-eslint";

export default ts.config(
  js.configs.recommended,
  ts.configs.recommendedTypeChecked,
  { languageOptions: { globals: globals.node, parserOptions: { projectService: true } },
    rules: { "@typescript-eslint/no-floating-promises": "error" } },
);
```

The rule `no-floating-promises` finds forgotten `await`s. For Node.js, it is worth more than all others.

```json
{
  "scripts": {
    "dev": "node --watch --env-file-if-exists=.env src/server.ts",
    "start": "node src/server.ts",
    "lint": "eslint . && prettier --check .",
    "types": "tsc",
    "test": "node --test",
    "check": "npm run lint && npm run types && npm test"
  }
}
```

Let `npm run check` run in CI for each pull request, and quick checks before each commit (`lefthook` or `husky` with `lint-staged`).

## Build or not?

For your own servers: usually no longer needed. `node src/server.ts` is enough. You need a build (with `tsc`, `esbuild` or `tsdown`) if you publish a package on npm, want a single file for a serverless function, or use features that cannot be erased.

## Practice

:::question Q1. Does Node.js check types when it runs a .ts file?
**Answer:** No, it only removes them. `tsc --noEmit` and the editor do the checking.
:::

:::question Q2. Why does erasableSyntaxOnly forbid enum?
**Answer:** An `enum` creates real code. By only removing types, it would disappear or be wrong.
:::

:::question Q3. What does the rule no-floating-promises find?
**Answer:** Promises that nobody waits for or whose errors nobody catches, usually a forgotten `await`.
:::

:::question Q4. What is the difference between Prettier and ESLint?
**Answer:** Prettier only takes care of the look. ESLint looks for mistakes and suspicious patterns.
:::

:::question Q5. Why mock the time in tests?
**Answer:** So that a test for "expires after 15 minutes" takes a millisecond and always runs the same way.
:::

:::exercise Test something with an external service
`async function price(fetchRate) { return 100 * (await fetchRate("USD")); }`. Test it without a network, including the error case.

**Solution**

```js local
import { mock, test } from "node:test";
import assert from "node:assert/strict";

const price = async (fetchRate) => 100 * (await fetchRate("USD"));

test("uses the rate", async () => {
  const rate = mock.fn(async () => 1.5);
  assert.equal(await price(rate), 150);
  assert.deepEqual(rate.mock.calls[0].arguments, ["USD"]);
});
test("passes errors on", () => assert.rejects(price(async () => { throw new Error("offline"); }), /offline/));
```

Because the function is handed in, the test can replace it. This is called *dependency injection* and needs no library.
:::

:::exercise Set up a project
Write down the commands and files for a new project with TypeScript, tests and checks.

**Solution**

```bash
npm init -y && npm pkg set type=module private=true
npm install -D typescript @types/node eslint @eslint/js typescript-eslint globals prettier
```

Files: `tsconfig.json` and `eslint.config.js` as above, `.gitignore` (`node_modules`, `.env`), `.node-version`, `src/server.ts`, `test/…test.ts`, `.github/workflows/ci.yml` with `npm ci` and `npm run check`. With such a template, the next project starts in two minutes.
:::

:::remember
- `node file.ts` runs; `tsc --noEmit` checks.
- `strict`, `erasableSyntaxOnly`, `verbatimModuleSyntax`.
- `node:test` and `node:assert` are built in.
- Formatter, linter with `no-floating-promises`, types and tests in one command `check`.
- A build step is only needed for packages and special targets.
:::
