# Tooling: Linting, Testing and CI

:::goals
- Set up ESLint with type information, and pick the rules that matter
- Know the faster alternatives, and what works with TypeScript 7
- Test code and types with Vitest
- Type mocks, fixtures and async tests
- Build a CI pipeline that is strict and quick
:::

## What the compiler does not see

:::eli10 The proofreader
A spelling checker finds "teh". It does not notice that you wrote "I forgot to lock the door" in a letter about safety. A linter is a second reader with experience: "this is allowed, but it is nearly always a mistake".
:::

```ts
async function save(id: number) {
  if (id < 0) throw new Error("bad id");
  return id;
}
function onClick() {
  save(1);              // compiles. If it fails, nobody notices
  [1, 2].forEach(save); // compiles. Nobody waits for the results
}
onClick();
```

Both lines are legal TypeScript and typical bugs. ESLint with type information finds them.

## ESLint with typescript-eslint

```bash
npm install --save-dev eslint @eslint/js typescript-eslint
```

```js norun
// eslint.config.js
import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig(
  { ignores: ["dist", "coverage"] },
  js.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: { parserOptions: { projectService: true } },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-unnecessary-condition": "warn",
    },
  },
  { files: ["**/*.js"], extends: [tseslint.configs.disableTypeChecked] },
);
```

| Rule | Finds |
|---|---|
| `no-floating-promises` | A promise that nobody awaits |
| `no-misused-promises` | An async function where no promise is expected, such as `forEach(async …)` or `if (promise)` |
| `await-thenable` | `await` on something that is not a promise |
| `no-explicit-any`, `no-unsafe-*` | Written `any`, and the places it spreads to |
| `no-unnecessary-condition` | Checks that are always true. Often a sign of a wrong type |
| `no-non-null-assertion` | `value!` |
| `switch-exhaustiveness-check` | A `switch` that forgets a union member |
| `prefer-nullish-coalescing` | `\|\|` where `??` is meant |
| `restrict-template-expressions` | `${object}` that prints `[object Object]` |

If you ignore a promise on purpose, say so: `void save(1)`. For React, add `eslint-plugin-react-hooks`.

Turn off rules that only concern formatting, and let Prettier or Biome do that. Leave `noUnusedLocals` to ESLint as well, where you can make it a warning. A red error for a variable you have just begun to write is annoying.

## Linting and TypeScript 7

:::eli10 The new engine
The car has a new engine. The radio and the lights were built for the old one and need an adapter until new ones arrive.
:::

The TypeScript 7 compiler is a native program. Tools which used the old compiler as a library, like `typescript-eslint` or `ts-morph`, cannot load it directly. TypeScript 7.1 has a new programming interface, and the tools move to it one by one. Check the supported range first:

```bash
npm view typescript-eslint peerDependencies
```

As long as TypeScript 7 is not in that range, install both versions side by side:

```json
{
  "devDependencies": {
    "@typescript/native": "npm:typescript@^7.1.0",
    "typescript": "npm:@typescript/typescript6@^6.0.0"
  }
}
```

`tsc` from the native package checks quickly, and the linter finds version 6 under the name `typescript`. The chapter on upgrading has the details.

Fast alternatives are written in native languages too:

| Tool | Notes |
|---|---|
| **Oxlint** | Very fast. With `oxlint-tsgolint` it runs most of the type-aware rules on the TypeScript 7 engine |
| **Biome** | Linter and formatter in one. Has its own type inference for some rules |

A common setup is Oxlint for everything it knows, and ESLint for the few special plugins.

## Testing with Vitest

```ts nocheck norun
import { describe, expect, it, vi } from "vitest";
import { createCart, type Pricing } from "./cart.ts";

describe("cart", () => {
  it.each([
    { qty: 1, expected: 100 },
    { qty: 10, expected: 900 }, // volume discount
  ])("costs $expected for $qty", ({ qty, expected }) => {
    expect(createCart().add("tea", qty).total()).toBe(expected);
  });

  it("asks the price service once", async () => {
    const pricing: Pricing = { priceOf: vi.fn<Pricing["priceOf"]>().mockResolvedValue(250) };
    await createCart(pricing).refresh();
    expect(pricing.priceOf).toHaveBeenCalledOnce();
  });
});
```

Vitest and `node --test` **do not check types**. They strip them. So `tsc --noEmit` must include the test files, too.

### Mocks with types

```ts
type Mailer = {
  send: (to: string, text: string) => Promise<{ id: string }>;
  close: () => void;
};

// a small typed fake is often better than a mocking library
function fakeMailer() {
  const sent: { to: string; text: string }[] = [];
  const mailer: Mailer = {
    send: async (to, text) => {
      sent.push({ to, text });
      return { id: String(sent.length) };
    },
    close: () => {},
  };
  return { mailer, sent };
}

async function welcome(mailer: Pick<Mailer, "send">, email: string) {
  return (await mailer.send(email, "Welcome!")).id;
}

const { mailer, sent } = fakeMailer();
console.log(await welcome(mailer, "ana@example.com"), sent);
```

```text
1 [ { to: 'ana@example.com', text: 'Welcome!' } ]
```

`Pick<Mailer, "send">` says what the function really needs. Then a test needs to supply only this part: `welcome({ send: async () => ({ id: "x" }) }, …)`.

For modules, `vi.mock(import("./mail.ts"), …)` with an `import()` expression gives you a typed factory.

## Testing types

For libraries, generic helpers and hooks:

```ts nocheck norun
import { assertType, expectTypeOf, test } from "vitest";
import { pluck } from "./pluck.ts";

test("pluck keeps the value type", () => {
  expectTypeOf(pluck([{ id: 1 }], "id")).toEqualTypeOf<number[]>();
  expectTypeOf(pluck).parameter(0).toBeArray();
  // @ts-expect-error: unknown keys must be refused
  pluck([{ id: 1 }], "nope");
});
```

Files named `*.test-d.ts` are checked by `vitest --typecheck`. The `@ts-expect-error` lines are the most valuable ones: they prove that wrong use is **refused**.

You can do the same with no tool:

```ts
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const typeTest = <_T extends true>() => {};

const pluck = <T, K extends keyof T>(list: readonly T[], key: K) => list.map((x) => x[key]);
const ids = pluck([{ id: 1 }], "id");
typeTest<Equal<typeof ids, number[]>>();
// Error: Type 'false' does not satisfy the constraint 'true'.
typeTest<Equal<typeof ids, string[]>>();
```

## Dead code and more

| Tool | Purpose |
|---|---|
| `knip` | Finds unused files, exports and dependencies |
| `type-coverage` | Percentage of names that are not `any` |
| `publint`, `@arethetypeswrong/cli` | Checks a package before publishing |
| `madge`, `dependency-cruiser` | Circular imports, and rules between folders |

## The pipeline

```mermaid
flowchart LR
  A["Push"] --> B["Install with cache"]
  B --> C["tsc --noEmit"]
  B --> D["Lint"]
  B --> E["Tests"]
  C --> F["Build"]
  D --> F
  E --> F
```

```yaml
name: ci
on: [push, pull_request]
jobs:
  check:
    runs-on: ubuntu-latest
    strategy:
      fail-fast: false
      matrix:
        task: [typecheck, lint, test]
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 24, cache: npm }
      - run: npm ci
      - run: npm run ${{ matrix.task }}
```

- Run the three checks **side by side**. A lint error should not hide a type error.
- `npm ci` installs exactly the versions from the lock file. TypeScript does not follow semantic versioning strictly, so a new minor version can bring new errors. Pin it, and upgrade on purpose.
- Before committing, check only the changed files with `lint-staged`. Leave the full type check to CI and to the editor, as `tsc` always needs the whole project.

## Practice

:::question Q1. Name a bug that ESLint with type information finds and `tsc` does not.
**Answer:** A promise without `await` (`no-floating-promises`). It is legal code, but its errors disappear.
:::

:::question Q2. Do tests in Vitest fail when there is a type error?
**Answer:** No. Vitest strips the types and runs the code. Run `tsc --noEmit` for the test files too.
:::

:::question Q3. How do you mark a promise as deliberately not awaited?
**Answer:** With `void`: `void track("click")`. The linter accepts it, and the reader sees that it was intended.
:::

:::question Q4. Why might `typescript-eslint` not work with TypeScript 7?
**Answer:** It uses the compiler as a library, and the native version has a new programming interface. Until support arrives, install TypeScript 6 next to it for the tools.
:::

:::question Q5. Why are `@ts-expect-error` lines valuable in type tests?
**Answer:** They prove that wrong calls are refused. If the type becomes too loose, the comment is unused, which is an error.
:::

:::question Q6. Why pin the version of TypeScript?
**Answer:** Minor versions can report new errors. With a lock file and deliberate upgrades, CI does not suddenly turn red for no visible reason.
:::

:::exercise Find the problems
Which rules would complain here, and how do you fix it?

```ts nocheck norun
async function syncAll(ids: string[]) {
  ids.forEach(async (id) => { await sync(id); });
  if (isAdmin()) log(`done: ${ids}`);   // isAdmin returns Promise<boolean>
}
syncAll(["a"]);
```

**Solution**

```ts
const sync = async (id: string) => {
  console.log("sync", id);
};
const isAdmin = async () => true;

async function syncAll(ids: string[]) {
  await Promise.all(ids.map((id) => sync(id))); // no-misused-promises
  if (await isAdmin()) console.log(`done: ${ids.join(", ")}`); // no-misused-promises, restrict-template-expressions
}
await syncAll(["a", "b"]); // no-floating-promises
```

```text
sync a
sync b
done: a, b
```

The compiler itself finds the second one too (`This condition will always return true since this 'Promise<boolean>' is always defined`). The others need the linter.
:::

:::exercise A typed test table
Write a helper `table(fn, cases)` in which arguments and expected results are checked against the function.

**Solution**

```ts
function table<Args extends unknown[], R>(
  fn: (...args: Args) => R,
  cases: readonly { args: NoInfer<Args>; expected: NoInfer<R> }[],
): string[] {
  return cases.map(({ args, expected }) => {
    const actual = fn(...args);
    return Object.is(actual, expected)
      ? "ok"
      : `expected ${String(expected)}, got ${String(actual)}`;
  });
}
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

console.log(
  table(clamp, [
    { args: [5, 0, 10], expected: 5 },
    { args: [-5, 0, 10], expected: 1 },
  ]),
);
// Error: Type '[number, number]' is not assignable to type '[n: number, min: number, max:
//        number]'.
table(clamp, [{ args: [5, 0], expected: 5 }]);
```

```text
[ 'ok', 'expected 1, got 0' ]
```

`NoInfer` ensures that only the function decides about the types, and that errors appear at the case that is wrong.
:::

:::exercise Forbid `process.env`
Write an ESLint configuration entry that allows `process.env` only in `src/env.ts`.

**Solution**

```js norun
export default [
  {
    files: ["src/**/*.ts"],
    ignores: ["src/env.ts"],
    rules: {
      "no-restricted-properties": ["error", {
        object: "process",
        property: "env",
        message: "Import { env } from './env.ts' instead: it is validated.",
      }],
    },
  },
];
```

A good message explains what to do. Such small rules keep decisions alive that would otherwise be forgotten.
:::

:::remember
- The linter with type information finds what is legal but wrong, above all lost promises.
- Test runners strip types. Type checking is its own step.
- Prefer small typed fakes, and ask only for the parts you need with `Pick`.
- Test types with `expectTypeOf` and `@ts-expect-error`.
- CI: type check, lint and tests side by side, with pinned versions.
:::
