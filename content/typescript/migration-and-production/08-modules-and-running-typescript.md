# Modules, Resolution and Running TypeScript

:::goals
- Tell ES modules and CommonJS apart, and know which one your file is
- Fix the most common import errors
- Understand `bundler` and `nodenext` resolution
- Run TypeScript directly in Node.js, and know the limits
- Choose between type stripping, `tsx`, a bundler and `tsc`
:::

## Two module systems

:::eli10 Two kinds of plugs
Europe and the UK have different plugs. Both bring electricity, and with an adapter you can use each in the other country. JavaScript has two kinds of modules, for historical reasons. Most problems with imports are a missing adapter.
:::

| | ES modules (ESM) | CommonJS (CJS) |
|---|---|---|
| Syntax | `import`, `export` | `require`, `module.exports` |
| Works in browsers | Yes | No |
| File extensions in Node.js imports | Required | Optional |
| `await` at the top level | Yes | No |
| `__dirname` | `import.meta.dirname` | Yes |

For Node.js, **the nearest `package.json` and the extension** decide what a file is:

| File | `"type": "module"` | Without it |
|---|---|---|
| `a.js`, `a.ts` | ESM | CJS |
| `a.mjs`, `a.mts` | ESM | ESM |
| `a.cjs`, `a.cts` | CJS | CJS |

**Recommendation:** put `"type": "module"` into every new project, and write `import` and `export` only.

## How an import is resolved

`moduleResolution` tells TypeScript how to find a file. It must do the same as the program that really loads the files later.

```mermaid
flowchart TD
  A["Who loads your files at runtime?"] --> B["A bundler: Vite, Next.js, webpack"]
  A --> C["Node.js itself"]
  A --> D["Others will: it is a library"]
  B --> E["module esnext, moduleResolution bundler"]
  C --> F["module nodenext"]
  D --> F
```

With `bundler`, `import "./user"` finds `user.ts`. With `nodenext`, you must write the full name, since Node.js does not guess:

```ts nocheck norun
import { load } from "./user";    // error TS2835 with nodenext
import { load } from "./user.js"; // right when tsc writes .js files
import { load } from "./user.ts"; // right when Node.js runs the .ts files directly
```

Why `./user.js`, when the file is called `user.ts`? TypeScript does not change your import paths, and after compiling there is a `user.js`. If you prefer to write `.ts`, use `rewriteRelativeImportExtensions`, which changes the ending when files are written.

### Short names

There are two ways to avoid `../../../`:

```json
{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }
```

`paths` is only for the compiler. Bundlers need the same setting: in Vite, `resolve.tsconfigPaths: true` reads it from your `tsconfig.json`, and Next.js does so automatically. Node.js does not know `paths` at all.

For code that runs in Node.js, use **subpath imports** in `package.json`. Node.js, bundlers and TypeScript all understand them:

```json
{ "type": "module", "imports": { "#/*": "./src/*" } }
```

```ts nocheck norun
import { load } from "#/users/load.ts";
```

The short form `#/` needs a recent Node.js version. Older ones need at least one letter after `#`, for example `#src/*`.

## `import type`

```ts nocheck norun
import type { User } from "./types.ts";            // removed completely
import { createUser, type NewUser } from "./users.ts"; // only NewUser is removed
import {} from "./polyfill.ts";                    // stays, since it has a side effect
export type { User } from "./types.ts";
```

With `verbatimModuleSyntax`, the rule is simple: what has `type` disappears, everything else stays. This prevents three problems: circular imports caused only by types, server code in the browser bundle, and errors when a tool strips types without knowing the other file.

## Common import errors

| Error | Cause | Solution |
|---|---|---|
| Relative import paths need explicit file extensions | `nodenext` without extension | Add `.js` or `.ts` |
| 'X' is a type and must be imported using a type-only import | `verbatimModuleSyntax` | `import type` |
| Module … can only be default-imported using the 'esModuleInterop' flag | An old CommonJS package | `import x from "x"`, not `import * as x` |
| `ERR_REQUIRE_ESM` at runtime | An old Node.js version loads an ES module with `require` | A newer Node.js (22+), or `await import("x")` |
| "exports is not defined in ES module scope" | CJS code with `"type": "module"` | Set `module: nodenext`, or rename to `.cts` |
| Importing a JSON file … requires a 'type: "json"' import attribute | Node.js rule for ESM | `import data from "./a.json" with { type: "json" }` |
| "does not provide an export named …" at runtime | A CJS package without named exports | `import pkg from "x"; const { a } = pkg;` |

When you do not understand why something is not found, ask the compiler:

```bash
npx tsc --noEmit --traceResolution | grep -A 20 "Resolving module 'some-package'"
```

## Running TypeScript in Node.js

:::eli10 Reading a text with notes
You can read a text with pencil notes in the margin aloud: you just skip the notes. Node.js does the same. It skips the types and runs the rest. But it does not check whether the notes are right.
:::

Current Node.js versions run TypeScript files directly:

```bash
node src/server.ts
node --watch src/server.ts
node --test "src/**/*.test.ts"
```

This is called **type stripping**. It is on by default since Node.js 22.18 and 23.6, and officially stable since 24.12 and 25.2. The types are replaced by spaces, so the line numbers in errors are right without a source map.

It has rules:

- **Only erasable syntax.** `enum`, `namespace` with code, parameter properties and `import x = require()` need generated code, and they fail. Use the `erasableSyntaxOnly` option and TypeScript tells you early.
- **`import type` is required** for types. Otherwise Node.js looks for an export that does not exist.
- **File extensions are required**: `./user.ts`.
- **No `tsconfig.json`.** `paths` and `target` are ignored.
- **Not inside `node_modules`.** Libraries must publish JavaScript.
- **No `.tsx`.**
- **No type checks.** Run `tsc --noEmit` separately.

```ts
// @erasableSyntaxOnly: true
// Error: This syntax is not allowed when 'erasableSyntaxOnly' is enabled.
enum Level { Low, High }
class Point {
  // Error: This syntax is not allowed when 'erasableSyntaxOnly' is enabled.
  constructor(public x: number) {}
}
const LEVELS = { low: 0, high: 1 } as const; // erasable replacement
export { Level, Point, LEVELS };
```

The matching `tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "esnext",
    "module": "nodenext",
    "types": ["node"],
    "strict": true,
    "noEmit": true,
    "erasableSyntaxOnly": true,
    "verbatimModuleSyntax": true,
    "allowImportingTsExtensions": true,
    "skipLibCheck": true
  },
  "include": ["src"]
}
```

## Which tool for what?

| Tool | Checks types | Good for |
|---|---|---|
| `node file.ts` | No | Services and scripts on a current Node.js |
| `tsx file.ts` | No | Older Node.js, `enum`, `paths`, JSX |
| Vite, Next.js, esbuild | No | Web apps |
| `tsc` | **Yes** | Checking, and compiling libraries and services |
| Deno, Bun | Deno with `check` | Projects built on these runtimes |

The common pattern: a fast tool runs the code, and `tsc --noEmit` checks it, in the editor and in CI.

## Practice

:::question Q1. How does Node.js know whether `a.ts` is an ES module?
**Answer:** By the `"type"` field of the nearest `package.json`. `.mts` is always ESM and `.cts` always CommonJS.
:::

:::question Q2. Why do you write `import "./user.js"` for the file `user.ts`?
**Answer:** With `nodenext`, the path must be the one that exists at runtime. TypeScript does not change it, and the compiled file is called `user.js`.
:::

:::question Q3. `paths` works in the editor, but Node.js reports "Cannot find package '@/db'". Why?
**Answer:** `paths` is information for the compiler only. Use subpath imports (`"imports"` in `package.json`), or run the code with a tool that reads `paths`.
:::

:::question Q4. What does `node file.ts` not do?
**Answer:** It does not check types, does not read `tsconfig.json`, and does not support syntax that needs generated code, such as `enum`.
:::

:::question Q5. What is the benefit of `import type`?
**Answer:** It is guaranteed to disappear. No file is loaded at runtime, which avoids circular imports and keeps server modules out of the browser.
:::

:::question Q6. Which `moduleResolution` should a library use?
**Answer:** `nodenext`. It is the strictest, so the result works in Node.js and in bundlers.
:::

:::exercise Make a file erasable
Rewrite this so that Node.js can run it directly.

```ts nocheck norun
import { Db } from "./db"; // Db is only used as a type
enum Role { Admin = "admin", User = "user" }
export class Users {
  constructor(private db: Db, readonly role: Role = Role.User) {}
}
```

**Solution**

```ts
// @erasableSyntaxOnly: true
// in the real file: import type { Db } from "./db.ts";
type Db = { query(sql: string): string };

const Role = { Admin: "admin", User: "user" } as const;
type Role = (typeof Role)[keyof typeof Role];

export class Users {
  #db: Db;
  readonly role: Role;
  constructor(db: Db, role: Role = Role.User) {
    this.#db = db;
    this.role = role;
  }
  all() {
    return this.#db.query(`select * from users where role = '${this.role}'`);
  }
}
console.log(new Users({ query: (s) => s }).all());
```

```text
select * from users where role = 'user'
```

There were four changes: `import type`, the file extension, an object in place of the `enum`, and written-out fields. `#db` is even private at runtime.
:::

:::exercise Diagnose
A colleague has `"module": "esnext"`, `"moduleResolution": "bundler"`, compiles with `tsc` and starts `node dist/main.js`. Error: `Cannot find module '/app/dist/user'`. Explain and fix it.

**Solution**

`bundler` allows imports without an extension because a bundler would complete them. But here, no bundler is involved: Node.js loads the files, and it needs `./user.js`. Set `"module": "nodenext"`. TypeScript then reports every import without an extension, and the editor can fix them. The rule: the setting must match the
program that loads the files.
:::

:::exercise Read package.json `imports`
Write a function that resolves `#/a/b.ts` with a map like `{ "#/*": "./src/*" }`.

**Solution**

```ts
function resolveSubpath(specifier: string, imports: Record<string, string>): string | null {
  const exact = imports[specifier];
  if (exact) return exact;
  for (const [pattern, target] of Object.entries(imports)) {
    const [before = "", after] = pattern.split("*");
    if (after === undefined) continue;
    if (specifier.startsWith(before) && specifier.endsWith(after)) {
      const middle = specifier.slice(before.length, specifier.length - after.length);
      return target.replace("*", middle);
    }
  }
  return null;
}
const map = { "#/*": "./src/*", "#config": "./config/prod.ts" };
console.log(
  resolveSubpath("#/users/load.ts", map),
  resolveSubpath("#config", map),
  resolveSubpath("#x", map),
);
```

```text
./src/users/load.ts ./config/prod.ts null
```

The real algorithm also prefers the longest pattern. It is good to see that there is no magic in it.
:::

:::remember
- `"type": "module"` and ES modules everywhere.
- `bundler` when a bundler loads the files, `nodenext` when Node.js does.
- `import type` for types, best enforced with `verbatimModuleSyntax`.
- Node.js runs erasable TypeScript directly, and does not check it.
- When an import is not found: `--traceResolution`.
:::
