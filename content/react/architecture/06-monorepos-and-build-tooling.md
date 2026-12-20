# Monorepos and Build Tooling

:::goals
- Compare monorepos and polyrepos and know when each fits
- Set up pnpm workspaces with shared packages (ui, config, utils, types)
- Use Turborepo pipelines, local caching and remote caching
- Use Nx's project graph, `affected` commands, generators and module boundary rules
- Version shared packages (fixed vs independent, Changesets)
- Explain what a bundler does and compare Vite, webpack 5, Rspack, esbuild, Rolldown and Turbopack
- Master module formats, tree shaking, `sideEffects`, code splitting, source maps and environment config
:::

## Monorepo vs Polyrepo

:::eli10 One big house or many small houses
A family can live in one big house with many rooms (a monorepo) or in several small houses on the same street (polyrepos). In the big house, it's easy to borrow sugar from the kitchen next door and everyone follows the same house rules. But it needs good organisation, or everyone fights over the bathroom. In separate houses, each family does what it wants, but borrowing sugar means a walk, and every house might have different rules.
:::

A **monorepo** holds many projects (apps and packages) in one Git repository. A **polyrepo** setup gives each project its own repository.

:::warning Monorepo does not mean monolith
A monorepo is about **where code lives**. A monolith is about **how it's deployed**. A monorepo can contain 15 independently deployed apps and micro-frontends. A polyrepo app can still be one giant deploy.
:::

| Topic | Monorepo | Polyrepo |
|---|---|---|
| Sharing code | Import directly, change atomically | Publish packages, bump versions |
| Cross-project change | One PR updates library and all callers | Many PRs across repos, in order |
| Consistency (lint, TS, deps) | Easy to enforce once | Drifts per repo |
| CI | Needs smart tooling (affected, caching) | Simple per repo |
| Access control | Coarser (CODEOWNERS helps) | Per repo |
| Repo size and tooling | Can get large; needs care | Small and simple |
| Team autonomy | Shared rules | High |

**Choose a monorepo when** several apps share code (design system, API client, types), you want atomic changes across them, and you can invest in tooling. **Choose polyrepos when** projects are truly independent, owned by separate organisations, or need strict access separation.

## pnpm Workspaces

:::eli10 A shared toy cupboard
Instead of every child buying their own copy of the same toy, the family keeps one in a shared cupboard and everybody borrows it. pnpm stores each package version once on your computer and links it into every project that needs it.
:::

pnpm is a fast, disk-efficient package manager. It stores packages in a global content-addressable store and links them into `node_modules`. Its node_modules layout is **strict**: a package can only import dependencies it declares, which catches "phantom dependency" bugs that npm and Yarn classic hide.

```text
acme/
  pnpm-workspace.yaml
  package.json
  turbo.json
  apps/
    web/            # Next.js storefront
    admin/          # Vite SPA
  packages/
    ui/             # design system
    api-client/     # typed HTTP client
    utils/
    types/
    config-eslint/
    config-typescript/
```

```text
# pnpm-workspace.yaml
packages:
  - "apps/*"
  - "packages/*"
```

```json
// package.json (root)
{
  "name": "acme",
  "private": true,
  "packageManager": "pnpm@10.12.0",
  "scripts": {
    "build": "turbo run build",
    "dev": "turbo run dev",
    "lint": "turbo run lint",
    "test": "turbo run test",
    "typecheck": "turbo run typecheck"
  },
  "devDependencies": {
    "turbo": "^2.5.0",
    "typescript": "^5.8.0"
  }
}
```

An app depends on a workspace package using the `workspace:` protocol:

```json
// apps/admin/package.json
{
  "name": "@acme/admin",
  "private": true,
  "dependencies": {
    "@acme/ui": "workspace:*",
    "@acme/api-client": "workspace:*",
    "react": "^19.2.0",
    "react-dom": "^19.2.0"
  }
}
```

```bash
pnpm install                         # links all workspace packages
pnpm --filter @acme/admin dev        # run a script in one package
pnpm --filter "@acme/admin..." build # admin AND everything it depends on
pnpm --filter "...[origin/main]" test  # packages changed since main
pnpm add zod --filter @acme/api-client
```

:::tip pnpm catalogs keep versions in sync
pnpm 9.5+ supports **catalogs**: define a dependency version once in `pnpm-workspace.yaml` and reference it with `"react": "catalog:"` in every package. One edit upgrades React everywhere, preventing drift.

```text
# pnpm-workspace.yaml
catalog:
  react: ^19.2.0
  react-dom: ^19.2.0
  typescript: ^5.8.0
```
:::

### Internal packages: compiled or "just-in-time"

Two ways to consume a shared package inside the monorepo:

1. **Compiled packages**: each package builds to `dist/` (with `tsup`, `tsc` or Vite library mode). Apps import the built output. Clean boundaries; cacheable builds; but a build step before every change is visible.
2. **Just-in-time (source) packages**: `exports` points straight at `.ts` source, and the app's bundler compiles it. No build step, instant changes; but every app compiles the package and needs compatible config. Next.js needs `transpilePackages` for this.

```json
// packages/utils/package.json — a just-in-time internal package
{
  "name": "@acme/utils",
  "private": true,
  "type": "module",
  "exports": {
    ".": "./src/index.ts",
    "./dates": "./src/dates.ts"
  }
}
```

### Shared config packages

```json
// packages/config-typescript/base.json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "jsx": "react-jsx",
    "skipLibCheck": true,
    "isolatedModules": true,
    "verbatimModuleSyntax": true
  }
}
```

```json
// apps/admin/tsconfig.json
{
  "extends": "@acme/config-typescript/base.json",
  "include": ["src"]
}
```

The same idea works for ESLint (`@acme/config-eslint` exporting a flat config array), Prettier, Vitest and Tailwind presets.

## Turborepo

:::eli10 Homework that remembers
Imagine if, whenever you did the exact same maths problem twice, you could just look up your previous answer instead of working it out again. Turborepo does that for builds and tests: if nothing changed, it replays the old result in milliseconds.
:::

Turborepo (by Vercel, now written in Rust, v2.x) is a **task runner** for JavaScript monorepos. It:

- Runs tasks (`build`, `test`, `lint`) across packages in the right order, in parallel.
- **Caches** task outputs by hashing inputs (source files, dependencies, env vars, config).
- Shares that cache across machines with **remote caching**.

```json
// turbo.json (Turborepo 2.x)
{
  "$schema": "https://turborepo.com/schema.json",
  "tasks": {
    "build": {
      "dependsOn": ["^build"],
      "inputs": ["$TURBO_DEFAULT$", ".env.production"],
      "outputs": ["dist/**", ".next/**", "!.next/cache/**"],
      "env": ["VITE_API_URL", "NEXT_PUBLIC_*"]
    },
    "lint": {
      "dependsOn": ["^lint"]
    },
    "typecheck": {
      "dependsOn": ["^typecheck"]
    },
    "test": {
      "dependsOn": ["^build"],
      "outputs": ["coverage/**"]
    },
    "dev": {
      "cache": false,
      "persistent": true
    }
  }
}
```

Key ideas:

- `"dependsOn": ["^build"]` — the caret means "first run `build` in all my **dependencies**". So `@acme/ui` builds before `@acme/admin`.
- `outputs` — files to save in the cache and restore on a cache hit.
- `env` — environment variables that affect the output; they are part of the hash. Forgetting one means a cached build with the wrong API URL.
- `persistent: true` — long-running tasks like dev servers.

```mermaid
flowchart LR
  T["types: build"] --> U["ui: build"]
  T --> A["api-client: build"]
  U --> W["web: build"]
  A --> W
  U --> AD["admin: build"]
  A --> AD
```

```text
$ turbo run build
 Tasks:    6 successful, 6 total
Cached:    5 cached, 6 total
  Time:    1.92s >>> FULL TURBO
```

### Remote caching

The local cache helps one developer. **Remote caching** shares results across the team and CI: if CI already built `@acme/ui` at this exact hash, your laptop downloads the output instead of rebuilding.

```bash
npx turbo login     # Vercel Remote Cache (free tier) or a self-hosted server
npx turbo link
# In CI: set TURBO_TOKEN and TURBO_TEAM env vars
```

Self-hosted options implement the open Remote Cache API (for example `ducktors/turborepo-remote-cache` on S3).

:::warning Cache poisoning and wrong hashes
A cache is only correct if the hash includes **everything** that affects output. Common mistakes: environment variables not listed in `env` (Turborepo 2's strict env mode helps by hiding unlisted vars from tasks), generated files not in `inputs`, or tasks that read files outside the package. Also protect remote caches: only trusted CI should write to them, and Turborepo supports signing artifacts.
:::

### Only build what changed

```bash
turbo run test --filter="...[origin/main]"   # changed packages + dependents
turbo run build --affected                    # Turborepo 2.1+ shorthand in CI
```

## Nx

:::eli10 A map of the whole town
Nx draws a map of every house in town and every road between them. When one house changes, Nx looks at the map and knows exactly which other houses might be affected — and only checks those.
:::

Nx is a build system and monorepo toolkit (works with any package manager, and with non-JS projects too). Compared to Turborepo, it is larger and more opinionated, with extra features:

| Feature | What it does |
|---|---|
| Project graph | Analyses imports to know how projects depend on each other |
| `affected` | Runs tasks only for projects affected by a change |
| Computation caching | Local + remote (Nx Cloud or self-hosted) |
| Generators | Scaffold apps, libraries, components with consistent setup |
| Executors / plugins | Inferred tasks for Vite, Next.js, Jest, Playwright, Module Federation |
| Module boundary rules | Tag projects and restrict which tags may depend on which |
| Distributed execution | Split CI tasks across many machines (Nx Agents) |

```bash
npx create-nx-workspace@latest acme
npx nx graph                           # interactive dependency graph in the browser
npx nx affected -t lint test build     # only affected projects, base = main
npx nx g @nx/react:library feature-cart --directory=libs/cart/feature
```

### Module boundaries with tags

```json
// libs/cart/feature/project.json
{
  "name": "cart-feature",
  "tags": ["scope:cart", "type:feature"]
}
```

```js
// eslint.config.js
import nx from "@nx/eslint-plugin";

export default [
  ...nx.configs["flat/react"],
  {
    files: ["**/*.ts", "**/*.tsx"],
    rules: {
      "@nx/enforce-module-boundaries": ["error", {
        depConstraints: [
          { sourceTag: "type:app", onlyDependOnLibsWithTags: ["type:feature", "type:ui",
            "type:data-access", "type:util"] },
          { sourceTag: "type:feature", onlyDependOnLibsWithTags: ["type:ui",
            "type:data-access", "type:util"] },
          { sourceTag: "type:ui", onlyDependOnLibsWithTags: ["type:ui", "type:util"] },
          { sourceTag: "scope:cart", onlyDependOnLibsWithTags: ["scope:cart",
            "scope:shared"] },
        ],
      }],
    },
  },
];
```

Now a `scope:cart` library importing `scope:checkout` code fails lint — Conway's law, enforced by tooling.

:::tip Turborepo or Nx?
Turborepo is small and easy to add to an existing pnpm workspace: a `turbo.json` and you're running. Nx offers much more (generators, boundaries, distributed CI, rich plugins, first-class Module Federation support) at the cost of more concepts. Small-to-medium JS monorepos often start with Turborepo; large organisations with many teams often choose Nx. Both cache and run affected tasks well.
:::

## Versioning Shared Packages

Inside a monorepo, apps usually consume packages via `workspace:*`, so there's no versioning between them — every commit is consistent. Versioning matters when packages are **published** for consumers outside the repo (other repos, micro-frontends built separately, open source).

| Strategy | How | Good for |
|---|---|---|
| Fixed / locked | All packages share one version, bump together | Tightly coupled suites (e.g. Angular, Babel) |
| Independent | Each package has its own version | Loosely related packages |

**Changesets** (Chapter 3) handles both: each PR records which packages changed and how (patch/minor/major); the release step bumps versions, updates internal dependents and writes changelogs. In `.changeset/config.json`, `"fixed"` and `"linked"` groups control which packages move together.

## What a Bundler Does

:::eli10 Packing for a trip
You have 500 things scattered around your room. You can't carry them one by one to the car. You pack them into a few suitcases, leave behind what you won't use, fold things to make them smaller, and label each suitcase. A bundler packs your hundreds of code files into a few small, labelled files the browser can carry quickly.
:::

A bundler takes your source modules and produces optimised files for the browser. The main steps:

```mermaid
flowchart LR
  E["Entry: main.tsx"] --> R["Resolve imports"]
  R --> T["Transform: TS, JSX, CSS"]
  T --> G["Build module graph"]
  G --> TS["Tree shake unused exports"]
  TS --> CS["Split into chunks"]
  CS --> M["Minify"]
  M --> O["Output hashed files and source maps"]
```

1. **Resolve** — turn `import x from "react"` into a file path (node_modules, aliases, `exports` field).
2. **Transform** — TypeScript → JS, JSX → function calls, modern syntax → target syntax, CSS Modules → class maps, images → URLs.
3. **Graph** — follow imports from the entry points to build a dependency graph.
4. **Tree shake** — drop exports nobody imports.
5. **Chunk** — split code into files: entry chunks, lazy chunks for `import()`, shared vendor chunks.
6. **Minify** — shorten names, remove whitespace and dead code.
7. **Emit** — write files with **content hashes** in the names (`index-3f9a1c.js`) for long-term caching, plus source maps and a manifest.

In development, the goals change: speed of starting and **Hot Module Replacement (HMR)** — swapping a changed module in the running app without a full reload, keeping React state via React Refresh.

## The Bundler Landscape

| Tool | Written in | Role | Notes |
|---|---|---|---|
| webpack 5 | JS | Full bundler | Huge plugin ecosystem; Module Federation origin |
| Rspack | Rust | webpack-compatible bundler | Drop-in for most webpack configs, 5–10× faster; MF 2.0 built in |
| Vite | JS + native tools | Dev server + build | Native ESM dev, Rollup/Rolldown for build |
| esbuild | Go | Very fast bundler/transformer | Used inside other tools; limited code splitting options |
| Rollup | JS | Library-focused bundler | Great tree shaking, clean ESM output |
| Rolldown | Rust | Rollup-compatible bundler | Powers Vite's future; `rolldown-vite` |
| Turbopack | Rust | Next.js bundler | Default for `next dev` in 15, builds stable in 16 |
| Parcel | JS + Rust | Zero-config bundler | Simple setup |

### Vite

Vite (Vite 6 in late 2024, Vite 7 in mid-2025) changed frontend DX:

- **Dev**: serves source files as **native ES modules**. The browser requests modules on demand; Vite transforms each one when requested. Dependencies are **pre-bundled** once with esbuild (CommonJS → ESM, and many small files → one). Startup is near-instant regardless of app size.
- **Build**: uses **Rollup** for production bundles (tree shaking, chunking), with esbuild for transforms and minification.
- **Rolldown**: a Rust rewrite of Rollup by the Vite team (VoidZero). It's available as `rolldown-vite` and is planned to become Vite's default bundler, unifying dev and build on one fast tool. Check your Vite version's docs for status.

```ts
// vite.config.ts
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  return {
    plugins: [react()],
    build: {
      target: "es2022",
      sourcemap: "hidden",           // generate maps but don't reference them
      rollupOptions: {
        output: {
          manualChunks: {
            react: ["react", "react-dom"],
            charts: ["recharts"],
          },
        },
      },
    },
    server: { proxy: { "/api": env.VITE_API_PROXY ?? "http://localhost:8080" } },
  };
});
```

:::note Vite 7 baseline
Vite 7 requires Node 20.19+ / 22.12+ and changed the default build target to "baseline widely available" browsers. Vite 6 introduced the Environment API (used by frameworks for SSR and edge targets). Always check the migration guide when upgrading majors.
:::

### webpack 5

webpack bundles everything (even in dev), configured with **loaders** (transform files) and **plugins** (hook into the build). It's slower than modern tools but extremely flexible, and it's where **Module Federation** was born (Chapters 8–9).

```js
// webpack.config.js (webpack 5)
const HtmlWebpackPlugin = require("html-webpack-plugin");

module.exports = (env, argv) => ({
  entry: "./src/main.tsx",
  output: {
    filename: "[name].[contenthash].js",
    publicPath: "auto",
    clean: true,
  },
  resolve: { extensions: [".tsx", ".ts", ".js"] },
  module: {
    rules: [
      { test: /\.tsx?$/, use: "swc-loader", exclude: /node_modules/ },
      { test: /\.css$/, use: ["style-loader", "css-loader"] },
      { test: /\.(png|svg|jpg)$/, type: "asset" },
    ],
  },
  optimization: { splitChunks: { chunks: "all" } },
  devtool: argv.mode === "production" ? "source-map" : "eval-cheap-module-source-map",
  plugins: [new HtmlWebpackPlugin({ template: "./index.html" })],
});
```

### Rspack

Rspack (ByteDance, v1.0 in 2024) reimplements webpack's architecture in Rust. Most webpack configs, loaders and many plugins work unchanged, with builtin fast replacements (`builtin:swc-loader`, `rspack.HtmlRspackPlugin`, `rspack.CssExtractRspackPlugin`). **Rsbuild** is a higher-level, Vite-like tool built on Rspack. Rspack is the easiest speed-up for a big webpack app — especially one using Module Federation, since MF 2.0 is built in.

### esbuild

esbuild (Go) is extremely fast at transforming and bundling. It's used **inside** Vite, tsup and many tools. On its own it's great for libraries, scripts and simple apps, but its code-splitting and plugin options are more limited than Rollup or webpack for large apps.

### Turbopack

Turbopack is Vercel's Rust bundler for Next.js. It became the default for `next dev` in Next.js 15 and is stable for production builds in Next.js 16 (default there). It uses fine-grained, function-level incremental computation — when one file changes, only the affected work is redone.

## Module Formats

:::eli10 Different plug shapes
Code modules are like electrical plugs. Old ones (CommonJS) are one shape, new ones (ES Modules) another. Most devices now use the new shape, but some old ones are still around, so tools carry adapters.
:::

| Format | Syntax | Where | Static? |
|---|---|---|---|
| ES Modules (ESM) | `import` / `export` | Browsers, Node, bundlers | Yes — analysable at build time |
| CommonJS (CJS) | `require` / `module.exports` | Node (legacy default) | No — runtime calls |
| UMD | Wrapper working as CJS, AMD or global | Old libraries for `<script>` tags | No |
| IIFE | Self-running function, sets a global | Script tags, widgets | No |
| SystemJS | `System.register` | Legacy loader; used with single-spa import maps | Dynamic |

ESM's `import`/`export` are **static**: bundlers can see what's used without running code. That's what makes tree shaking possible. CommonJS's `require` can be computed (`require(name)`), so bundlers can't safely remove unused parts.

```json
// A dual-format library package.json
{
  "name": "@acme/date-utils",
  "type": "module",
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "import": "./dist/index.js",
      "require": "./dist/index.cjs"
    }
  },
  "sideEffects": false
}
```

:::note Node can now require ESM
Node 22.12+ (and 20.19+) support `require()` of synchronous ES modules by default, easing the CJS/ESM split. Many libraries now ship ESM-only. For new packages, ESM-first is the sensible default.
:::

## Tree Shaking and `sideEffects`

:::eli10 Shaking a tree to drop dead leaves
You shake an apple tree. The dead leaves fall off and only the healthy branches with apples stay. Tree shaking shakes your code: functions nobody uses fall off and don't get packed.
:::

```ts
// math.ts
export const add = (a: number, b: number) => a + b;
export const multiply = (a: number, b: number) => a * b;

// main.ts
import { add } from "./math";
console.log(add(2, 3));
// → multiply is removed from the production bundle
```

Tree shaking needs:

1. **ESM** syntax (static imports/exports).
2. Code the bundler can prove is **side-effect free** if unused.
3. A production build (minifier removes dead code).

A **side effect** is code that does something when a module is merely imported: patching globals, registering a custom element, importing CSS, writing to `window`.

```ts
// polyfill.ts — has a side effect: must NOT be dropped even if nothing is imported
Array.prototype.last = function () { return this[this.length - 1]; };
```

The `"sideEffects"` field in `package.json` tells bundlers which files are safe to skip entirely if none of their exports are used:

```json
{
  "sideEffects": ["*.css", "./src/polyfills.ts"]
}
```

`false` means "every file is pure". A list means "only these have side effects".

:::warning Things that defeat tree shaking
- `import * as utils from "./utils"` then `utils[name]` — dynamic access keeps everything.
- CommonJS libraries (classic `lodash` instead of `lodash-es`).
- Top-level code with possible side effects, such as `export const x = createThing()` — the bundler can't tell if `createThing` is pure. Add `/*#__PURE__*/` annotations in libraries.
- Barrel files re-exporting modules with side effects (Chapter 2).
- Babel or TypeScript compiling ESM to CommonJS before the bundler sees it (`"module": "commonjs"`).
- Wrongly marking a file with side effects as `sideEffects: false` — e.g. CSS imports silently disappear.
:::

## Code Splitting

:::eli10 Bring only today's books
You don't carry every schoolbook every day — just the ones for today's lessons. Code splitting sends only the code needed for the current page, and fetches the rest when you need it.
:::

Three kinds of split:

1. **Entry points** — separate apps or pages each have their own entry.
2. **Dynamic `import()`** — the bundler creates a separate chunk loaded on demand.
3. **Vendor / shared chunks** — common dependencies split out so they're cached separately and shared between chunks.

```tsx
import { lazy, Suspense } from "react";

// Route-level split: the settings code loads only when visited
const Settings = lazy(() => import("./pages/Settings"));

// Interaction-level split: heavy library loads on click
async function exportPdf(data: Report) {
  const { generatePdf } = await import("./pdf/generate");   // separate chunk
  return generatePdf(data);
}

export function App() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Settings />
    </Suspense>
  );
}
```

:::tip Where to split
Split by **route** first (biggest win, easiest), then by **heavy, rarely used features** (editors, charts, PDF export, maps), then **below-the-fold** widgets. Don't split tiny components — each chunk costs a request and some overhead. Prefetch likely next routes on hover or when idle so lazy loading doesn't feel slow (Chapter 12).
:::

## Source Maps

A **source map** maps minified output back to original source, so stack traces and debuggers show `Cart.tsx:42` instead of `index-3f9a.js:1:88213`.

| Setting | Meaning |
|---|---|
| `source-map` (webpack) / `sourcemap: true` (Vite) | Full separate `.map` files, referenced by a comment |
| `hidden-source-map` / `sourcemap: "hidden"` | Map files generated but not referenced — upload them to an error tracker |
| `eval-cheap-module-source-map` | Fast dev option (webpack) |
| none | No maps |

:::concept Should production have public source maps?
Public source maps expose your original code to anyone. That's often fine (frontend code isn't secret — never put secrets in it anyway), and it helps debugging in the field. Many teams prefer **hidden** source maps uploaded to Sentry or similar (Chapter 14), then deleted from the public server, so error stacks are readable without publishing the code.
:::

## Environment Configuration

:::eli10 Same toy, different batteries
The same toy car can run with practice batteries at home or the special long-life ones for a race. Environment config lets the same app use test servers during development and real servers in production.
:::

Bundlers replace environment variables **at build time** — they become literal strings in the bundle.

```ts
// Vite: only VITE_-prefixed variables are exposed to client code
const apiUrl = import.meta.env.VITE_API_URL;
const isProd = import.meta.env.PROD;

// Next.js: only NEXT_PUBLIC_-prefixed variables reach the browser
const key = process.env.NEXT_PUBLIC_MAPS_KEY;
```

```text
# .env.development
VITE_API_URL=http://localhost:8080

# .env.production
VITE_API_URL=https://api.acme.com
```

```ts
// Type-safe env (Vite): src/vite-env.d.ts
interface ImportMetaEnv {
  readonly VITE_API_URL: string;
  readonly VITE_SENTRY_DSN?: string;
}
interface ImportMeta { readonly env: ImportMetaEnv }
```

:::warning Anything in the bundle is public
The prefix rules (`VITE_`, `NEXT_PUBLIC_`) exist to stop you leaking server secrets, but anything you do expose is readable by every user. Never put API secrets, private keys or database URLs in client env vars. Validate env at startup (for example with Zod) so a missing variable fails the build, not production.
:::

### Build once, deploy many

Build-time variables mean you need a **separate build per environment** — but best practice is to build **one artifact** and promote it from staging to production, so what you tested is exactly what you ship. Solution: load runtime config.

```ts
// Runtime config: the same bundle reads /config.json served per environment
export type AppConfig = { apiUrl: string; sentryDsn?: string; flags: string[] };

export async function loadConfig(): Promise<AppConfig> {
  const res = await fetch("/config.json", { cache: "no-store" });
  if (!res.ok) throw new Error("Missing runtime config");
  return res.json();
}

// main.tsx
const config = await loadConfig();               // top-level await (ES2022)
createRoot(document.getElementById("root")!).render(
  <ConfigProvider value={config}><App /></ConfigProvider>,
);
```

The deploy pipeline writes a different `config.json` per environment (or the server injects `window.__CONFIG__` into the HTML). This pattern also matters for micro-frontends, where the shell needs per-environment remote URLs (Chapter 11).

## Practice

:::question Q1. What's the difference between a monorepo and a monolith?
**Answer:** A monorepo is a repository strategy: many projects in one Git repo. A monolith is a deployment/architecture strategy: one application deployed as a unit. A monorepo can hold many independently deployed apps and micro-frontends; a polyrepo app can still be a monolith.
:::

:::question Q2. What does `"dependsOn": ["^build"]` mean in Turborepo?
**Answer:** Before running this package's `build`, run the `build` task in all of its workspace **dependencies** first (the caret means "dependencies"). Without the caret, `"dependsOn": ["lint"]` would mean "run my own `lint` task first".
:::

:::question Q3. Why must environment variables be declared in Turborepo's `env` (or inputs), and what goes wrong if you forget?
**Answer:** They're part of the cache key. If `VITE_API_URL` affects the build output but isn't in the hash, Turborepo may restore a cached build made with a different value — e.g. a production build pointing at the staging API. Strict env mode helps by hiding undeclared variables from tasks.
:::

:::question Q4. Why is Vite's dev server fast to start even for huge apps?
**Answer:** It doesn't bundle the app in dev. It serves source files as native ES modules and transforms each one on demand when the browser requests it, so startup cost doesn't grow with app size. Dependencies are pre-bundled once with esbuild and cached. Production builds still bundle (Rollup, moving to Rolldown).
:::

:::question Q5. What makes tree shaking possible, and what does `"sideEffects": false` tell the bundler?
**Answer:** ES module `import`/`export` are static, so the bundler can see which exports are used without running code, and drop unused ones in production. `"sideEffects": false` promises that importing any file of the package has no effect except providing exports, so the bundler can skip entire files whose exports aren't used. List CSS and polyfill files if they do have side effects.
:::

:::question Q6. What does this print in a production Vite build, and what's in the bundle?
```ts
// flags.ts
export const enabled = true;
console.log("flags loaded");
export const unused = () => "never";

// main.ts
import { enabled } from "./flags";
console.log(enabled);
```
**Answer:**
```text
flags loaded
true
```
The module's top-level `console.log` is a side effect, so it stays. The unused `unused` export is removed. The constant `enabled` may even be inlined as `true`.
:::

:::question Q7. Turborepo vs Nx — name two things Nx offers that plain Turborepo doesn't.
**Answer:** Any two of: code generators for scaffolding; module boundary enforcement with tags (`@nx/enforce-module-boundaries`); a project graph inferred from imports with an interactive visualiser; distributed task execution across CI machines (Nx Agents); a rich plugin ecosystem with inferred tasks, including Module Federation support.
:::

:::question Q8. Why do teams prefer "build once, deploy many", and how do they handle per-environment config?
**Answer:** So the exact artifact that was tested in staging is promoted to production — no rebuild that could differ. Since bundlers inline env vars at build time, per-environment values are loaded at runtime instead: a `config.json` fetched at startup, or values injected into the HTML by the server/CDN.
:::

:::exercise Set up a pnpm + Turborepo workspace
Write the minimal files for a workspace with `apps/web` (Vite React app) depending on `packages/ui`, where `ui` must build before `web`, test outputs go to `coverage/`, and `dev` is never cached.

**Solution**

```text
# pnpm-workspace.yaml
packages:
  - "apps/*"
  - "packages/*"
```

```json
// package.json (root)
{
  "private": true,
  "packageManager": "pnpm@10.12.0",
  "scripts": { "build": "turbo run build", "dev": "turbo run dev",
               "test": "turbo run test" },
  "devDependencies": { "turbo": "^2.5.0" }
}
```

```json
// packages/ui/package.json
{
  "name": "@acme/ui",
  "type": "module",
  "exports": { ".": { "types": "./dist/index.d.ts", "import": "./dist/index.js" } },
  "sideEffects": false,
  "scripts": { "build": "tsup src/index.ts --format esm --dts" },
  "peerDependencies": { "react": "^19.0.0" }
}
```

```json
// apps/web/package.json
{
  "name": "@acme/web",
  "private": true,
  "scripts": { "dev": "vite", "build": "vite build", "test": "vitest run --coverage" },
  "dependencies": { "@acme/ui": "workspace:*", "react": "^19.2.0",
                    "react-dom": "^19.2.0" }
}
```

```json
// turbo.json
{
  "$schema": "https://turborepo.com/schema.json",
  "tasks": {
    "build": { "dependsOn": ["^build"], "outputs": ["dist/**"] },
    "test": { "dependsOn": ["^build"], "outputs": ["coverage/**"] },
    "dev": { "cache": false, "persistent": true }
  }
}
```

Why it works: `workspace:*` links the local `ui` package; `^build` makes Turborepo build `ui` before `web`; outputs define what's cached; `dev` is persistent and uncached.
:::

:::exercise Make a library tree-shakeable
This library ships one CommonJS file and every app gets all 120 icons even if it uses one. Fix the packaging.

```json
{ "name": "@acme/icons", "main": "dist/index.js" }
```

**Solution**

```json
{
  "name": "@acme/icons",
  "type": "module",
  "exports": {
    ".": { "types": "./dist/index.d.ts", "import": "./dist/index.js" },
    "./*": { "types": "./dist/icons/*.d.ts", "import": "./dist/icons/*.js" }
  },
  "sideEffects": false,
  "files": ["dist"],
  "peerDependencies": { "react": "^18.3.0 || ^19.0.0" }
}
```

```ts
// src/index.ts — explicit re-exports, one file per icon
export { IconCart } from "./icons/IconCart";
export { IconUser } from "./icons/IconUser";
// ...
```

Build with `preserveModules` (Rollup/Vite library mode) or `tsup --format esm` with one entry per icon so each icon stays a separate module.

Why it works: ESM output lets bundlers see unused exports; `sideEffects: false` lets them skip whole icon files; per-icon subpath exports (`@acme/icons/IconCart`) give apps a direct path that never touches the barrel.
:::

:::exercise Runtime config loader with validation
Write a `loadConfig()` that fetches `/config.json`, validates it with Zod (`apiUrl` must be a URL, `env` one of `dev | staging | prod`, `flags` a string array defaulting to `[]`), and throws a readable error on failure.

**Solution**

```ts
import { z } from "zod";

const ConfigSchema = z.object({
  apiUrl: z.url(),                                   // Zod 4; Zod 3: z.string().url()
  env: z.enum(["dev", "staging", "prod"]),
  flags: z.array(z.string()).default([]),
});
export type AppConfig = z.infer<typeof ConfigSchema>;

export async function loadConfig(): Promise<AppConfig> {
  const res = await fetch("/config.json", { cache: "no-store" });
  if (!res.ok) throw new Error(`config.json: HTTP ${res.status}`);
  const result = ConfigSchema.safeParse(await res.json());
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid runtime config — ${issues}`);
  }
  return result.data;
}

// config.json → { "apiUrl": "https://api.acme.com", "env": "prod" }
// loadConfig() → { apiUrl: "https://api.acme.com", env: "prod", flags: [] }
```

Why it works: the bundle stays environment-agnostic; `no-store` avoids a cached config from another deploy; validation fails fast at startup with a clear message instead of a mysterious undefined URL later.
:::

:::remember
- Monorepo = one repo, many projects; it's not the same as a monolith. Choose it when apps share code and you can invest in tooling.
- pnpm workspaces link local packages with `workspace:*`, enforce declared dependencies, and catalogs keep versions aligned.
- Turborepo runs tasks in dependency order with content-hash caching; declare `outputs` and `env` correctly; share results with remote caching.
- Nx adds a project graph, `affected`, generators, tag-based module boundaries and distributed CI.
- A bundler resolves, transforms, builds a graph, tree-shakes, splits, minifies and emits hashed files; dev tools add HMR.
- Vite serves native ESM in dev and builds with Rollup (Rolldown next); Rspack is a fast webpack-compatible option; Turbopack powers Next.js.
- Tree shaking needs ESM, a correct `sideEffects` field and no dynamic access; barrels and CommonJS defeat it.
- Split code by route, then heavy features; prefetch likely next chunks.
- Use hidden source maps uploaded to error tracking; never put secrets in client env vars; prefer build once, deploy many with runtime config.
:::
