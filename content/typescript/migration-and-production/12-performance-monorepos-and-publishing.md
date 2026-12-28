# Performance, Monorepos and Publishing

:::goals
- Measure why type checking is slow and fix the usual causes
- Use the parallel options of the native compiler
- Structure a monorepo with project references
- Publish a library with correct types for every kind of user
- Keep a public type API stable
:::

## Measure first

:::eli10 The slow morning
You are always late for school. Before you buy faster shoes, look at the clock: perhaps you need two minutes for the way, and thirty for breakfast.
:::

```bash
npx tsc --noEmit --extendedDiagnostics
```

| Line | A high value means |
|---|---|
| Files, Lines of Library | Too many files are included, such as `dist` or huge type packages |
| Instantiations | Complex generic types are computed very often |
| Memory used | The project should be split |
| Check time | The normal place for most of the time |

Next, look at the cause:

```bash
npx tsc --explainFiles | less           # why is this file here at all?
npx tsc --noEmit --generateTrace trace  # a timeline for the browser's performance view
```

## The usual causes

| Cause | Solution |
|---|---|
| `include` covers `dist`, `coverage`, generated files | Tighten `include` |
| `skipLibCheck` is off | Turn it on |
| No memory between runs | `"incremental": true` |
| Barrel files (`index.ts` that re-exports 200 modules) | Import directly from the file |
| Huge unions (more than a few thousand members) | `string` plus a runtime check |
| Deep conditional types over large objects | Simplify, name intermediate results |
| Large object types joined with `&` | `interface … extends …` |
| Inferred return types of enormous functions | Write the return type |

Why `interface extends` is faster than `&`: an interface is computed once and stored under its name. An intersection must often be compared member by member. For small types you will not notice any difference.

```ts
interface Base { id: string; createdAt: Date }
interface Post extends Base { title: string }      // checked once, clear errors
type PostToo = Base & { title: string };           // fine for small types

// An explicit return type stops the compiler from comparing the whole object again and again
export function createPost(title: string): Post {
  return { id: "1", createdAt: new Date(0), title };
}
const post: PostToo = createPost("Hello");
console.log(post.title);
```

```text
Hello
```

## The native compiler

:::eli10 More cooks
The old kitchen had one cook. The new kitchen has four, who work at the same time, and each of them is faster. The dishes are the same.
:::

TypeScript 7 is a native program that uses several processor cores. Microsoft measured full builds of large projects at 8 to 12 times the previous speed. You get most of it for free. Two options control the parallel work:

```bash
npx tsc --noEmit --checkers 8    # how many type checkers work in parallel (default 4)
npx tsc --build --builders 4     # how many projects are built at once
npx tsc --singleThreaded         # for comparison, or on tiny CI machines
```

More checkers need more memory, since each of them keeps its own data. Try 2, 4 and 8 on your CI machine and keep the best.

## Monorepos and project references

:::eli10 A row of houses
In one huge house with 100 rooms, you have to walk through everything to find a mistake. In a row of small houses, only the house that has changed is inspected.
:::

```text noout
packages/
  shared/    tsconfig.json   src/index.ts
  api/       tsconfig.json   src/server.ts    uses shared
  web/       tsconfig.json   src/main.tsx     uses shared
tsconfig.base.json
tsconfig.json                                 lists all projects
```

Each package is a project with its own rules:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "composite": true,
    "rootDir": "src",
    "outDir": "dist"
  },
  "include": ["src"],
  "references": [{ "path": "../shared" }]
}
```

The root only points to them:

```json
{ "files": [], "references": [{ "path": "packages/shared" }, { "path": "packages/api" }, { "path": "packages/web" }] }
```

```bash
npx tsc --build            # builds everything in the right order, only what has changed
npx tsc --build --watch
npx tsc --build --clean
```

- **`composite`** switches on `declaration` and `incremental` and demands that all files are covered by `include`.
- `api` sees only the **`.d.ts` files** of `shared` and not its source code. If you change the inside of a function in `shared`, `api` does not need to be checked again.
- References also enforce the architecture: `shared` cannot import from `api`.

With workspaces (npm, pnpm, Yarn), packages import each other by name, `import { x } from "@acme/shared"`. A **condition** in `exports` lets your own tools use the source directly, so that nobody has to build before starting the dev server:

```json
{
  "name": "@acme/shared",
  "exports": {
    ".": {
      "@acme/source": "./src/index.ts",
      "types": "./dist/index.d.ts",
      "default": "./dist/index.js"
    }
  }
}
```

Set `"customConditions": ["@acme/source"]` in the `tsconfig.base.json`. Tools such as Turborepo or Nx additionally remember the results of tests and builds.

## `isolatedDeclarations`

```ts
// @isolatedDeclarations: true
// @declaration: true
// Error: Function must have an explicit return type annotation with
//        --isolatedDeclarations.
export const twice = (n: number) => n * 2;
export const ok = (n: number): number => n * 2;
const internal = (n: number) => n * 3; // not exported: no rule
export const limit = 10;               // simple values are clear
console.log(internal(1));
```

With this option, every export must show its type. Then fast tools can write `.d.ts` files one file at a time, without the type checker, and in parallel. It is meant for libraries and large monorepos. A side effect is that your public API becomes visible in the source code.

## Publishing a library

A minimal modern package:

```json
{
  "name": "tiny-format",
  "version": "1.0.0",
  "type": "module",
  "exports": {
    ".": { "types": "./dist/index.d.ts", "default": "./dist/index.js" },
    "./money": { "types": "./dist/money.d.ts", "default": "./dist/money.js" }
  },
  "files": ["dist"],
  "sideEffects": false,
  "engines": { "node": ">=22" },
  "scripts": {
    "build": "tsc",
    "prepublishOnly": "npm run build && npx publint && npx @arethetypeswrong/cli --pack --profile esm-only"
  }
}
```

```json
{
  "compilerOptions": {
    "target": "es2023",
    "lib": ["es2023"],
    "module": "nodenext",
    "types": [],
    "strict": true,
    "exactOptionalPropertyTypes": true,
    "declaration": true,
    "declarationMap": true,
    "isolatedDeclarations": true,
    "rootDir": "src",
    "outDir": "dist",
    "sourceMap": true
  },
  "include": ["src"]
}
```

- **ES modules only** is fine today: Node.js 22 and later can load them even with `require`.
- **`types` comes first** in each block, because the first matching condition wins.
- **`files`** decides what is uploaded. Look at it with `npm pack --dry-run`.
- If your types mention types from another package, that package belongs in `dependencies` or `peerDependencies`. `@types/react` is usually an optional peer dependency.
- For a CommonJS version as well, use `tsdown` or a similar bundler, which writes both with matching types.

### Your types are a public API

:::eli10 A promise to strangers
If you tell your brother "dinner is at seven", you can change it easily. If you print it on 1,000 invitations, you cannot.
:::

| Change | Major version? |
|---|---|
| Remove or rename an export | Yes |
| A new **required** parameter or property in an input type | Yes |
| A new **optional** parameter | No |
| A new property in a **returned** object | No |
| A new member in a returned union | Often yes: a `switch` with `never` breaks |
| Accept a wider type | No |
| Raise the minimum TypeScript version | Say it clearly; many do it in a minor version |

Further tips for library types: export every type that users will need. Keep errors readable, as a `string` with a runtime check may be nicer than a type with 200 lines. Give type parameters names such as `TItem`, because users see them on hover. And test the types, also with the oldest version of TypeScript you support.

## Practice

:::question Q1. Type checking takes 90 seconds. What is your first step?
**Answer:** Measure: `tsc --noEmit --extendedDiagnostics`, then `--explainFiles` to see whether unwanted files are included. Only then change code.
:::

:::question Q2. What does `composite` do?
**Answer:** It makes a project referable. It switches on `declaration` and `incremental`, and requires all files to be covered by `include`.
:::

:::question Q3. Why does a change inside a function of `shared` not cause a new check of `api`?
**Answer:** `api` depends on the `.d.ts` files of `shared`. As long as the declarations stay the same, nothing has changed for `api`.
:::

:::question Q4. What is the advantage of `isolatedDeclarations`?
**Answer:** `.d.ts` files can be written from a single file without type checking. That is quick, parallel, and possible in other tools.
:::

:::question Q5. Why must `"types"` be the first entry in `exports`?
**Answer:** Conditions are read from top to bottom, and the first match wins. If `default` came first, TypeScript would never reach `types`.
:::

:::question Q6. You add a new member to a returned status union. Is this a breaking change?
**Answer:** For users with exhaustive checks, yes, since their code no longer compiles. Treat it as a major change, or document that the union may grow.
:::

:::exercise Speed up a union
This type generates 4,096 strings. With six digits it would be more than 16 million, and the compiler refuses. Replace it with something quick which still helps.

```ts nocheck norun
type Hex = "0" | "1" | /* … */ "f";
type Color = `#${Hex}${Hex}${Hex}`;
```

**Solution**

```ts
declare const brand: unique symbol;
type HexColor = `#${string}` & { readonly [brand]: "HexColor" };

function hex(value: string): HexColor {
  if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)) throw new Error(`Not a colour: ${value}`);
  return value as HexColor;
}
const accent = hex("#3178c6");
console.log(accent);
```

```text
#3178c6
```

The shape is checked by a regular expression at runtime, and the brand remembers it. The compiler has nothing to compute.
:::

:::exercise References in the right order
Given the references of all packages, compute what can be built **at the same time**, in waves.

**Solution**

```ts
function waves(references: Record<string, readonly string[]>): string[][] {
  const result: string[][] = [];
  const done = new Set<string>();
  let left = Object.keys(references);
  while (left.length > 0) {
    const ready = left.filter((p) => (references[p] ?? []).every((r) => done.has(r)));
    if (ready.length === 0) throw new Error(`Circular references: ${left.join(", ")}`);
    result.push(ready);
    ready.forEach((p) => done.add(p));
    left = left.filter((p) => !done.has(p));
  }
  return result;
}
console.log(
  waves({
    shared: [],
    ui: ["shared"],
    api: ["shared"],
    web: ["ui", "shared"],
    e2e: ["web", "api"],
  }),
);
```

```text
[ [ 'shared' ], [ 'ui', 'api' ], [ 'web' ], [ 'e2e' ] ]
```

This is what `tsc --build --builders 4` does. A long chain of projects gains little, and a wide tree gains much.
:::

:::exercise Review a package.json
What is wrong?

```json
{
  "name": "my-lib",
  "main": "src/index.ts",
  "exports": { ".": { "default": "./dist/index.js", "types": "./dist/index.d.ts" } },
  "devDependencies": { "zod": "^4.0.0", "typescript": "^7.1.0" }
}
```

The public types contain `z.ZodType`.

**Solution**

- `main` points to a `.ts` file. Node.js does not strip types inside `node_modules`. Remove it, because `exports` is enough.
- `types` stands after `default` and is never reached. Put it first.
- `zod` appears in the public types, so it must be in `dependencies` or `peerDependencies`. Otherwise it is missing for users.
- `"type": "module"` is missing, so Node.js reads `dist/index.js` as CommonJS.
- `files` is missing, so everything gets uploaded, including tests and sources.

`publint` and `@arethetypeswrong/cli` report most of these.
:::

:::remember
- Measure with `--extendedDiagnostics` before you change anything.
- Tight `include`, `skipLibCheck`, `incremental`, few barrel files, no giant unions.
- TypeScript 7 checks in parallel: tune `--checkers` and `--builders`.
- Project references: `composite`, `references`, `tsc --build`.
- Publish ES modules with `types` first, check with `publint`, and treat types as public API.
:::
