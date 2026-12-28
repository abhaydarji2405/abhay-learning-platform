# tsconfig: Every Option That Matters

:::goals
- Read any `tsconfig.json` with confidence
- Choose `target`, `lib`, `module` and `moduleResolution` for your runtime
- Know each option inside `strict` and the useful ones outside of it
- Copy a good configuration for an app, a Node.js service and a library
- Find out why a file is included or an option has a certain value
:::

## The shape of the file

:::eli10 The control panel
A plane has 200 switches. A pilot uses about fifteen for every flight and knows where to look up the others. `tsconfig.json` has more than 100 options, and you need about fifteen.
:::

```json
{
  "extends": "./tsconfig.base.json",
  "compilerOptions": { "strict": true },
  "include": ["src"],
  "exclude": ["src/legacy"],
  "references": [{ "path": "../shared" }]
}
```

- **`include`** says where the search for files starts. Files that those files import are added, even if they are excluded.
- **`exclude`** only affects that search. It is not a way to ignore an imported file.
- **`extends`** takes over another configuration. It may be a package or a list of files, where later ones win. `include` and `exclude` are replaced, not merged. Paths are relative to the file they are written in.
- Comments and trailing commas are allowed.

Two commands answer most questions:

```bash
npx tsc --showConfig          # the final configuration, after all extends
npx tsc --explainFiles        # why is each file part of the program?
```

## Environment: `target`, `lib`, `types`

:::eli10 Which toys does the room have?
`target` is the age of the children: how modern may the game be? `lib` is the list of toys that are in the room. `types` are toys that a neighbour lends you.
:::

| Option | Question it answers | Typical value |
|---|---|---|
| `target` | Which JavaScript syntax may stay as it is? | `es2023`, or `esnext` when a bundler does the rest |
| `lib` | Which built-in functions exist? | `["es2023", "dom"]`; without it, it follows `target` |
| `types` | Which global `@types` packages are loaded? | `["node"]`, `["vite/client"]` |
| `jsx` | How is JSX translated? | `react-jsx`; `preserve` leaves it to the bundler |

:::warning `types` is empty by default
Since TypeScript 6, `types` defaults to `[]`. If `process`, `describe` or `Buffer` are suddenly unknown, add `"types": ["node", "vitest/globals"]`. Imports like `import fs from "node:fs"` need `@types/node` as well.
:::

`target` changes only **syntax**. It does not add missing functions: with `target: es2020`, `array.at(-1)` still needs a browser that has `at`. The `lib` option is a promise from you to the compiler about what the runtime has.

## Modules: `module` and `moduleResolution`

| You build with | `module` | `moduleResolution` |
|---|---|---|
| Vite, Next.js, webpack, esbuild | `esnext` or `preserve` | `bundler` |
| Node.js directly, or a library | `nodenext` | `nodenext` (set automatically) |

The old values `node`, `node10`, `classic`, `amd`, `umd` and `system` were deprecated in 6.0 and are errors in 7.0. The chapter on modules explains the difference.

| Option | What it does |
|---|---|
| `verbatimModuleSyntax` | Imports without `type` stay, imports with `type` go. No guessing |
| `paths` | Short names such as `@/*`. Relative to the `tsconfig.json`. `baseUrl` is not needed, and no longer allowed in 7.0 |
| `resolveJsonModule` | Allows `import data from "./data.json"`, with types |
| `allowImportingTsExtensions` | Allows `import "./a.ts"`. Needs `noEmit` or the next option |
| `rewriteRelativeImportExtensions` | Turns `"./a.ts"` into `"./a.js"` when writing files |

## Strictness

:::eli10 The spelling checker
You can set a spelling checker to "only serious mistakes" or to "everything". At first "everything" is annoying. After a month you write better, and you never want to go back.
:::

`strict: true` switches on this family:

| Option | What it catches |
|---|---|
| `noImplicitAny` | Parameters and variables whose type cannot be found |
| `strictNullChecks` | Using `null` or `undefined` as if it were a value |
| `strictFunctionTypes` | Unsafe callbacks |
| `strictBindCallApply` | Wrong arguments to `call`, `apply`, `bind` |
| `strictPropertyInitialization` | Class fields without a value |
| `strictBuiltinIteratorReturn` | Unchecked `return` values of built-in iterators |
| `noImplicitThis` | `this` with an unknown type |
| `useUnknownInCatchVariables` | `catch (e)` gives `unknown` and not `any` |

**Outside of `strict`**, but worth it:

| Option | What it catches | Recommendation |
|---|---|---|
| `noUncheckedIndexedAccess` | `list[5]` may be `undefined` | New projects: yes |
| `exactOptionalPropertyTypes` | `{ a: undefined }` is not the same as `{}` | Libraries and careful teams |
| `noImplicitOverride` | Overriding a method without `override` | If you use classes |
| `noFallthroughCasesInSwitch` | A `case` without `break` | Yes |
| `noImplicitReturns` | A path without `return` | Yes |
| `noPropertyAccessFromIndexSignature` | `env.PROT` with a dot on a dictionary | A matter of taste |
| `noUnusedLocals`, `noUnusedParameters` | Unused names | Better in ESLint |
| `erasableSyntaxOnly` | `enum`, `namespace`, parameter properties | If Node.js runs your `.ts` files |

See the effect of the first two:

```ts norun
// @noUncheckedIndexedAccess: true
// @exactOptionalPropertyTypes: true
const names = ["Ana", "Bo"];
// Error: Object is possibly 'undefined'.
console.log(names[5].length);

type Options = { timeout?: number };
// Error: Type '{ timeout: undefined; }' is not assignable to type 'Options' with
//        'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of
//        the target's properties.
const options: Options = { timeout: undefined };
for (const n of names) console.log(n.length, options); // loops are not affected
```

## Output

| Option | Meaning |
|---|---|
| `noEmit` | Only check. Right for every app with a bundler |
| `outDir`, `rootDir` | From where to where. `rootDir` defaults to the folder of the `tsconfig.json` |
| `declaration` | Also write `.d.ts` files. Needed for libraries |
| `declarationMap` | "Go to definition" jumps to your source and not to the `.d.ts` |
| `sourceMap` | Error traces show TypeScript lines |
| `isolatedDeclarations` | Exports need explicit types, so other tools can write `.d.ts` files quickly |
| `incremental` | Remember the last result, so the next check is faster |

:::note rootDir changed
Before TypeScript 6, `rootDir` was guessed from the files. If your output suddenly lands in `dist/src/index.js`, set `"rootDir": "./src"`.
:::

## Interoperability and safety

| Option | Meaning |
|---|---|
| `isolatedModules` | Reports code that single-file compilers (esbuild, SWC, Babel) cannot handle |
| `skipLibCheck` | Does not check the inside of `.d.ts` files. Much faster. Almost everyone sets it |
| `allowJs`, `checkJs` | Include JavaScript files, and check them |
| `forceConsistentCasingInFileNames` | `./User` and `./user` are different. On by default |
| `noUncheckedSideEffectImports` | `import "./styels.css"` with a typo is an error. On by default since 6.0 |

## Four configurations to copy

**A web app with a bundler**

```json
{
  "compilerOptions": {
    "target": "es2023",
    "lib": ["es2023", "dom"],
    "module": "esnext",
    "moduleResolution": "bundler",
    "jsx": "react-jsx",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noFallthroughCasesInSwitch": true,
    "verbatimModuleSyntax": true,
    "noEmit": true,
    "skipLibCheck": true,
    "types": ["vite/client"],
    "paths": { "@/*": ["./src/*"] }
  },
  "include": ["src"]
}
```

**A Node.js service that is compiled**

```json
{
  "compilerOptions": {
    "target": "es2023",
    "lib": ["es2023"],
    "module": "nodenext",
    "types": ["node"],
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "verbatimModuleSyntax": true,
    "rootDir": "./src",
    "outDir": "./dist",
    "sourceMap": true,
    "skipLibCheck": true
  },
  "include": ["src"]
}
```

**Node.js that runs `.ts` directly**: as above, but with `"noEmit": true`, `"erasableSyntaxOnly": true` and `"allowImportingTsExtensions": true`.

**A library**: as the service, plus `"declaration": true`, `"declarationMap": true` and `"isolatedDeclarations": true`.

**A project in migration**: as the web app, plus `"allowJs": true` and `"checkJs": false`.

Ready-made ones exist as packages, for example `@tsconfig/node22` or `@tsconfig/strictest`, used with `extends`.

## Several configurations in one project

Code in `src` runs in the browser, `vite.config.ts` runs in Node.js, and tests need test globals. One configuration cannot describe all three. Use one file per world and a root that lists them:

```json
{
  "files": [],
  "references": [
    { "path": "./tsconfig.app.json" },
    { "path": "./tsconfig.node.json" }
  ]
}
```

Check them all with `tsc --build`. This is what the Vite template does, and why plain `tsc --noEmit` checks **nothing** there: the root has no files.

## Practice

:::question Q1. You exclude `src/legacy`, but errors from that folder still appear. Why?
**Answer:** Some included file imports it. `exclude` only limits the search for start files. Use `// @ts-nocheck` in the file, or remove the import.
:::

:::question Q2. What is the difference between `target` and `lib`?
**Answer:** `target` decides which syntax is translated. `lib` tells the compiler which built-in APIs exist. Neither adds a polyfill.
:::

:::question Q3. `describe` and `process` are unknown after an upgrade to TypeScript 6 or 7. What changed?
**Answer:** `types` is now empty by default, so global type packages are no longer loaded automatically. List them: `"types": ["node", "vitest/globals"]`.
:::

:::question Q4. Which `moduleResolution` do you use with Vite, and which with plain Node.js?
**Answer:** `bundler` with Vite and other bundlers. `nodenext` when Node.js itself loads the files.
:::

:::question Q5. Is `noUncheckedIndexedAccess` part of `strict`?
**Answer:** No. You must turn it on separately. It makes `list[i]` include `undefined`.
:::

:::question Q6. Why do most projects set `skipLibCheck`?
**Answer:** It skips checking the inside of `.d.ts` files, which you cannot fix anyway. Your own use of these types is still checked. It saves time and avoids conflicts between libraries.
:::

:::exercise Read a configuration
What is wrong here for a Vite and React project on TypeScript 7?

```json
{
  "compilerOptions": {
    "target": "es5",
    "module": "commonjs",
    "moduleResolution": "node",
    "baseUrl": "./src",
    "jsx": "react",
    "strict": false
  }
}
```

**Solution**

- `target: es5` was removed. Use `es2023`, and let the bundler support older browsers.
- `module: commonjs` does not fit a bundler. Use `esnext`.
- `moduleResolution: node` was removed. Use `bundler`.
- `baseUrl` was removed. Use `paths` with `"./src/*"`.
- `jsx: react` needs `import React` in each file. Use `react-jsx`.
- `strict: false` switches off the best part.
- `noEmit` is missing, so `tsc` would write `.js` files next to the sources.
:::

:::exercise Choose the options
A library has no dependencies, runs in browsers and in Node.js, and must not use the DOM. Which `lib`, `types`, `module` and output options do you choose?

**Solution**

`"lib": ["es2022"]` without `dom`, so that `document` is an error. `"types": []`, so that `process` is an error too. `"module": "nodenext"`, because this gives files that work everywhere. `"declaration": true` and `"isolatedDeclarations": true` for the types. A conservative `"target": "es2022"`, since you do not know your users'
runtime.
:::

:::exercise Index access without the option
Your project cannot turn on `noUncheckedIndexedAccess` yet. Write a helper `at(list, i)` with an honest type, and one for dictionaries.

**Solution**

```ts
const at = <T>(list: readonly T[], index: number): T | undefined => list[index];
const lookup = <V>(dict: Readonly<Record<string, V>>, key: string): V | undefined =>
  Object.hasOwn(dict, key) ? dict[key] : undefined;

const first = at([10, 20], 5);
//    ^? const first: number | undefined
console.log(first ?? "nothing", lookup({ a: 1 }, "toString"));
```

```text
nothing undefined
```

`Object.hasOwn` also protects against names such as `toString`, which each object inherits.
:::

:::remember
- `include` finds the start files; imports pull in the rest.
- `target` is syntax, `lib` is APIs, `types` is global packages (empty by default).
- `bundler` for bundlers, `nodenext` for Node.js and libraries.
- `strict` plus `noUncheckedIndexedAccess` is a strong start.
- `tsc --showConfig` and `tsc --explainFiles` answer "why?".
:::
