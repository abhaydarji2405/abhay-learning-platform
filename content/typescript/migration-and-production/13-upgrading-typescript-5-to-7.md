# Upgrading: TypeScript 5 to 6 to 7

:::goals
- Understand why version 6 is a bridge and version 7 a new program
- Upgrade step by step, with a checklist
- Replace each removed option
- Run two versions side by side for tools
- Know the new features that you may use afterwards
:::

## Why two steps?

:::eli10 The new bridge
The town builds a new bridge next to the old one. For a while, signs say: "The old bridge closes soon, please get used to the new road." Version 6 is the signs. Version 7 is the new bridge.
:::

- **TypeScript 6.0** (March 2026) is the last version of the compiler that is written in TypeScript itself. It changed many defaults and marked old options as *deprecated*.
- **TypeScript 7.0** (July 2026) is a rewrite in Go. It checks the same language, 8 to 12 times faster in Microsoft's measurements. What was deprecated in 6 no longer exists.
- **TypeScript 7.1** (December 2026) added a programming interface for tools, and support for file types such as Vue and Svelte.

If your project compiles with 6.0 **without** `ignoreDeprecations`, the step to 7 is usually small. So do not skip version 6.

```mermaid
flowchart LR
  A["5.x"] --> B["5.9 without errors"]
  B --> C["6.0: new defaults, remove deprecated options"]
  C --> D["7.x: same code, new program"]
```

## Step 1: to 6.0

```bash
npm install --save-dev typescript@6.0
npx tsc --noEmit
```

### New defaults

If you never wrote these options, their values have changed:

| Option | Before | Since 6.0 | If that hurts |
|---|---|---|---|
| `strict` | `false` | `true` | `"strict": false` for now |
| `target` | `es5` | the current year's standard | Write it explicitly |
| `module` | `commonjs` | `esnext` | Write it explicitly |
| `types` | everything in `@types` | `[]` | `["node", …]` |
| `rootDir` | guessed | folder of the `tsconfig.json` | `"./src"` |
| `noUncheckedSideEffectImports` | `false` | `true` | Fix the import |

The two that hit most projects are `types` ("Cannot find name 'process'") and `rootDir` (output in `dist/src/…`).

### Deprecated options

| Remove | Replace with |
|---|---|
| `"target": "es5"` | `es2015` or later. For very old browsers, let Babel or SWC do the rest |
| `"moduleResolution": "node"`, `"node10"`, `"classic"` | `bundler` or `nodenext` |
| `"module": "amd"`, `"umd"`, `"system"`, `"none"` | `esnext` plus a bundler |
| `"baseUrl": "./src"` | `"paths": { "@/*": ["./src/*"] }`. Paths are relative to the `tsconfig.json` |
| `"outFile"` | A bundler |
| `"esModuleInterop": false`, `"allowSyntheticDefaultImports": false` | Delete them, and write `import x from "x"` |
| `"alwaysStrict": false` | Delete it |
| `"downlevelIteration"` | Delete it |
| `module Foo { }` | `namespace Foo { }` |
| `import x from "./a.json" assert { … }` | `with { … }` |

To buy time, use `"ignoreDeprecations": "6.0"`. Write yourself a note, because in 7 this no longer helps.

A small tool does the most tedious work, `baseUrl` and `rootDir`:

```bash
npx @andrewbranch/ts5to6 --fixBaseUrl .
npx @andrewbranch/ts5to6 --fixRootDir .
```

### Behaviour that may surprise you

- `tsc file.ts` in a folder with a `tsconfig.json` is an error (TS5112). Use `tsc -p .`, or add `--ignoreConfig`.
- `dom.iterable` is part of `dom` now. You can delete it from `lib`.
- Some inference became better, so a few type arguments or annotations are no longer needed, and others are needed for the first time.

## Step 2: to 7

```bash
npm install --save-dev typescript@7
npx tsc --noEmit
```

The command is still called `tsc`. What may be different:

| Area | What to look for |
|---|---|
| Removed options | Errors such as "Option 'baseUrl' has been removed" |
| Order of union members | `"b" \| "a"` instead of `"a" \| "b"` in hovers and `.d.ts` files. The meaning is the same, but snapshots of declarations change |
| JavaScript files with JSDoc | Old Closure syntax is no longer understood; see the JSDoc chapter |
| Tools with the old interface | Need TypeScript 6 next to it; see below |
| Plugins in `tsconfig.json` | Old language service plugins do not run in the new editor service |
| Memory | Several checkers need more of it. Reduce `--checkers` on small machines |

Compare the declaration files if you publish a library:

```bash
npx tsc6 --emitDeclarationOnly --outDir out6 --stableTypeOrdering
npx tsc  --emitDeclarationOnly --outDir out7
diff -r out6 out7
```

`--stableTypeOrdering` makes version 6 sort in the same way as version 7, so only real differences remain. It is slow, and only meant for this comparison.

### Two versions side by side

Tools such as `typescript-eslint`, `ts-morph`, or editors for Angular use the compiler as a **library**. They need the old interface until they support the new one. Give them version 6 under the usual name, and yourself the fast one:

```json
{
  "devDependencies": {
    "@typescript/native": "npm:typescript@^7.1.0",
    "typescript": "npm:@typescript/typescript6@^6.0.0"
  }
}
```

Now `npx tsc` starts version 7, `npx tsc6` starts version 6, and `import ts from "typescript"` gets the old interface. Before you do that, check whether your tools still need it: `npm view typescript-eslint peerDependencies`.

### The editor

In VS Code, the version from your project is used after "TypeScript: Select TypeScript Version". Since the editor uses the same fast program, opening large projects takes seconds and not minutes. Projects with Vue, Svelte, Astro or MDX files need the *content mapper* of their framework (TypeScript 7.1), or stay with version 6 in the editor for now.

## New things to use

From version 6:

```ts nocheck norun
const cache = new Map<string, number[]>();
cache.getOrInsert("a", []).push(1);                 // no more "get, check, set"
cache.getOrInsertComputed("b", () => expensive());

RegExp.escape("1+1");                               // "1\+1"
Promise.try(() => mayThrowOrReject());
new Set([1, 2]).intersection(new Set([2, 3]));      // Set {2}
[1, 2, 3].values().map((x) => x * 2).toArray();     // iterator helpers

const today = Temporal.Now.plainDateISO();          // lib: esnext.temporal
today.add({ days: 30 }).toString();
```

From version 7.1, with `"target": "es2026"`:

```ts nocheck norun
Math.sumPrecise([0.1, 0.2, 0.3]);
Iterator.concat(a, b);
Error.isError(value);
new Uint8Array([1, 2]).toBase64();
await Array.fromAsync(stream);
```

Types in `lib` are only descriptions. Check that your browsers and your Node.js version really have these functions.

## If you maintain a tool

```ts nocheck norun
import * as ts from "typescript/sync"; // or typescript/async
```

The interface of 7.1 is new, and not compatible with the old one. There are separate entry points for the syntax tree (`typescript/ast`) and an experimental version for the browser (`typescript/wasm`). The playground on this site uses TypeScript 6, because it runs as plain JavaScript in the browser.

## The checklist

1. Update to the latest 5.9 and make sure that there are no errors.
2. `npx tsc --showConfig > before.json`
3. Install 6.0. Add `types` and `rootDir`.
4. Replace the deprecated options. Do **not** use `ignoreDeprecations` permanently.
5. Run type check, tests and build, and compare the content of `dist`.
6. Merge, and let it run for a few days.
7. Install 7. For tools, install version 6 side by side if required.
8. Measure the time of the type check before and after, and show it to your team.
9. Try `--checkers` in CI.
10. Remove the old version as soon as all tools support the new one.

## Practice

:::question Q1. Why not jump directly from 5.9 to 7?
**Answer:** Version 6 reports each removed option as a deprecation with an explanation, and introduces the new defaults. In 7, the same things are hard errors, mixed with everything else.
:::

:::question Q2. After the upgrade, `process` is unknown. What happened?
**Answer:** `types` is `[]` by default now. Add `"types": ["node"]`.
:::

:::question Q3. What replaces `baseUrl`?
**Answer:** `paths` with relative targets: `"@/*": ["./src/*"]`.
:::

:::question Q4. Why is the order of union members different in 7?
**Answer:** Several checkers work in parallel, so types cannot be numbered in the order in which they are found. Version 7 sorts them by a fixed rule. The meaning does not change.
:::

:::question Q5. How can ESLint use TypeScript 6 while `tsc` is version 7?
**Answer:** With npm aliases: `typescript` points to `@typescript/typescript6`, and `@typescript/native` to `typescript@7`.
:::

:::question Q6. Does your code become faster with TypeScript 7?
**Answer:** No. The compiler and the editor become faster. The JavaScript that is written is practically the same.
:::

:::exercise Update a configuration
Bring this file to version 7 for a Vite app.

```json
{
  "compilerOptions": {
    "target": "es5",
    "lib": ["dom", "dom.iterable", "es2020"],
    "module": "esnext",
    "moduleResolution": "node",
    "baseUrl": "src",
    "paths": { "components/*": ["components/*"] },
    "esModuleInterop": true,
    "downlevelIteration": true,
    "jsx": "react-jsx",
    "noEmit": true
  }
}
```

**Solution**

```json
{
  "compilerOptions": {
    "target": "es2023",
    "lib": ["dom", "es2023"],
    "module": "esnext",
    "moduleResolution": "bundler",
    "paths": { "components/*": ["./src/components/*"] },
    "types": ["vite/client"],
    "jsx": "react-jsx",
    "strict": true,
    "noEmit": true,
    "skipLibCheck": true
  },
  "include": ["src"]
}
```

`paths` was relative to `baseUrl` and is now relative to the file. Imports that worked only through `baseUrl`, such as `import x from "utils/x"`, need their own entry in `paths`.
:::

:::exercise Write a small config checker
Write a function that lists removed options in a `compilerOptions` object, with advice.

**Solution**

```ts
type Options = Record<string, unknown>;
type Rule = { option: string; bad: (value: unknown) => boolean; advice: string };

const is =
  (...values: unknown[]) =>
  (v: unknown) =>
    values.includes(typeof v === "string" ? v.toLowerCase() : v);

const RULES: readonly Rule[] = [
  { option: "target", bad: is("es3", "es5"), advice: "use es2015 or later" },
  {
    option: "moduleResolution",
    bad: is("node", "node10", "classic"),
    advice: "use bundler or nodenext",
  },
  {
    option: "module",
    bad: is("amd", "umd", "system", "none"),
    advice: "use esnext and a bundler",
  },
  { option: "baseUrl", bad: () => true, advice: "use paths with ./" },
  { option: "outFile", bad: () => true, advice: "use a bundler" },
  { option: "esModuleInterop", bad: is(false), advice: "delete it" },
];

const findRemoved = (options: Options): string[] =>
  RULES.filter((r) => r.option in options && r.bad(options[r.option])).map(
    (r) => `${r.option}: ${r.advice}`,
  );

console.log(
  findRemoved({ target: "ES5", module: "esnext", baseUrl: "src", esModuleInterop: true }),
);
```

```text
[ 'target: use es2015 or later', 'baseUrl: use paths with ./' ]
```

A table of rules is easier to extend than a chain of `if` statements.
:::

:::exercise Plan for a monorepo
You have 30 packages, `typescript-eslint` and one Vue package. Write the order of your upgrade.

**Solution**

1. All packages on 5.9, with one shared `tsconfig.base.json`.
2. In the base: `types`, `rootDir`, `bundler` or `nodenext`, no `baseUrl`. All of this already works in 5.9, so it can be merged package by package.
3. Install 6.0 for all. Fix what is left.
4. Install 7 as `@typescript/native` next to it, and use it in CI for `tsc --build`. ESLint continues with version 6.
5. The Vue package: use the content mapper of Vue (from 7.1), or continue checking it with `vue-tsc` on version 6.
6. When `typescript-eslint` supports 7, or when you have moved to a native linter, remove version 6.

The trick is step 2: most of the work can be done before the upgrade, in small pieces.
:::

:::remember
- 5.9 → 6.0 → 7: version 6 explains, version 7 insists.
- The new defaults that hurt: `types: []` and `rootDir`.
- Replace `baseUrl`, `node` resolution, `es5` and `outFile`.
- Tools that use the compiler as a library may need version 6 side by side.
- Same language, same output, much faster checks.
:::
