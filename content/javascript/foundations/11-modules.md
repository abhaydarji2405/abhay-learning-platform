# Modules

:::goals
- Explain why modules exist and what problems they solve
- Use ES module named and default exports, and every `import` form
- Re-export from "barrel" files and understand their trade-offs
- Understand live bindings, module scope, strict mode and that modules run once
- Load code on demand with dynamic `import()` and use top-level `await`
- Compare CommonJS (`require`/`module.exports`) with ES modules and handle interop
- Explain tree shaking and how to write tree-shakable code
- Know what import maps are for
:::

## Why Modules?

:::eli10 Labelled toy boxes instead of one big pile
Imagine every toy in the house dumped into **one giant pile** in the living room. It's
hard to find anything, two kids might both call their toy "Ted", and someone might break
someone else's toy by accident. **Modules** are labelled toy boxes. Each box keeps its
toys private and only puts out the ones it wants to **share** (export). Other boxes ask
for exactly what they need (import).
:::

Before modules, every `<script>` shared **one global scope**:

```html
<script src="utils.js"></script>   <!-- defines var format = ... -->
<script src="charts.js"></script>  <!-- also defines var format = ...  (overwrites!) -->
<script src="app.js"></script>     <!-- which "format" is this? depends on order -->
```

Problems: name clashes, hidden dependencies (you must load files in the right order),
no privacy, and no way for tools to know what's used. Developers invented workarounds:
IIFEs, the "module pattern", then **CommonJS** (Node.js, 2009) and **AMD** (RequireJS).
In 2015, **ES modules (ESM)** became the official standard, now supported in every
browser and in Node.js.

Modules give you:

- **Own scope**: top-level variables are private to the file.
- **Explicit dependencies**: `import` lines show exactly what a file needs.
- **Explicit public API**: only `export`ed names are visible.
- **Load once**: a module runs once, no matter how many files import it.
- **Static structure**: tools can analyse imports to bundle and tree-shake.

## Exporting

### Named exports

A module can have **many** named exports.

```js
// math.js
export const PI = 3.14159;

export function area(r) {
  return PI * r * r;
}

export class Circle {
  constructor(r) { this.r = r; }
}

// Or export a list at the end (often clearer)
const E = 2.71828;
function round2(n) { return Math.round(n * 100) / 100; }
export { E, round2 as roundTwo };   // rename while exporting
```

### Default export

A module can have **at most one** default export: "the main thing this file provides".

```js
// Button.jsx
export default function Button({ label }) {
  return <button>{label}</button>;
}

// config.js
export default { apiUrl: "/api", retries: 3 };   // default can be any expression
```

:::tip Named vs default exports
Many teams prefer **named exports** for everything:

- The name is fixed, so search, rename refactors and auto-imports work reliably.
- Typos fail at build time (`import { Buton }` is an error; a default import accepts any
  name).
- Tree shaking is simpler.

Defaults are still common for React components, and some frameworks require them (e.g.,
Next.js `page.tsx` and `layout.tsx` files, and `React.lazy` expects a module with a
default export).
:::

## Importing

```js
// Named imports (names must match the exports)
import { area, PI } from "./math.js";

// Rename on import
import { area as circleArea } from "./math.js";

// Default import (you choose the name)
import Button from "./Button.jsx";

// Default + named together
import React, { useState, useEffect } from "react";

// Everything as a namespace object
import * as math from "./math.js";
console.log(math.area(2), math.PI);

// Side-effect only: run the module, import nothing
import "./polyfills.js";
import "./styles.css";            // via a bundler

// Import JSON with an import attribute (ES2025)
import data from "./data.json" with { type: "json" };
```

:::concept Import rules
- `import` declarations must be at the **top level** of a module (not inside `if` or
  functions). Use dynamic `import()` for conditional loading.
- They're **hoisted**: all imports are resolved and linked before any code in the module
  runs, regardless of where they appear in the file.
- The specifier must be a **string literal**: `import x from someVariable` is a syntax
  error.
- In the browser, specifiers must be full or relative URLs (`"./math.js"`, with the
  extension). Bare specifiers like `"react"` need a bundler or an import map.
:::

## Re-exports and Barrel Files

```js
// components/index.js (a "barrel")
export { default as Button } from "./Button.jsx";
export { default as Modal } from "./Modal.jsx";
export { Card, CardHeader } from "./Card.jsx";
export * from "./icons.js";               // re-export all named exports
export * as utils from "./utils.js";      // re-export as a namespace (ES2020)

// elsewhere
import { Button, Modal, Card } from "./components";
```

:::warning Barrel file costs
Barrels give tidy imports, but in large apps they can:

- slow down dev servers and tests (importing one component loads the whole barrel and
  everything it imports),
- defeat tree shaking if any re-exported module has side effects,
- create circular-import problems.

Many large codebases limit barrels to library entry points and import directly from
files inside the app. (Next.js offers `optimizePackageImports` to soften this for
libraries.)
:::

## Live Bindings

:::eli10 A window, not a photo
When you import something, you don't get a **photo** of the value taken at import time.
You get a **window** looking into the other module's variable. If that module changes
the variable, you see the new value through the window. But you can't reach through the
window and change it yourself.
:::

```js
// counter.js
export let count = 0;
export function increment() {
  count++;
}

// main.js
import { count, increment } from "./counter.js";

console.log(count);   // → 0
increment();
console.log(count);   // → 1   (live: we see the updated value)

count = 10;           // → TypeError: Assignment to constant variable.
                      //   (imports are read-only from the importer's side)
```

:::concept ESM bindings vs CommonJS copies
In ESM, an import is a **live, read-only binding** to the exporter's variable. In
CommonJS, `const { count } = require("./counter")` copies the **value** at that moment;
later changes in the module aren't visible through that copy (unless you read
`counter.count` from the exports object each time).

Live bindings are also what make **circular imports** partly workable in ESM: module A
can import from B while B imports from A, because bindings are connected before either
runs. But reading a binding before its module has executed still hits the TDZ, so
circular dependencies remain a design smell.
:::

## Module Scope, Strict Mode and Running Once

```js
// analytics.js
console.log("analytics module evaluated");
const events = [];                 // private to this module
export const track = (e) => events.push(e);
export const count = () => events.length;

// a.js
import { track } from "./analytics.js";
track("a");

// b.js
import { track, count } from "./analytics.js";
track("b");
console.log(count());              // → 2 (one shared module instance)

// "analytics module evaluated" prints only ONCE
```

Facts about every ES module:

| Fact | Consequence |
|------|-------------|
| Own top-level scope | `const x` at the top is private; nothing goes on `window` |
| Always strict mode | no accidental globals, `this` in functions is `undefined` |
| Top-level `this` is `undefined` | not `window` |
| Evaluated once, then cached | modules are natural singletons (shared state!) |
| Deferred in browsers | `<script type="module">` runs after HTML parsing |
| CORS rules apply | module scripts must be served over HTTP(S) with proper headers |

:::warning Module state is shared by everyone
Because a module runs once, a top-level `let cache = {}` is shared by every importer. That
is useful for singletons (a store, a logger), but on a **server** (Node.js, Next.js server
components) it's shared across **all users' requests**. Never keep per-user data in module
scope on the server.
:::

## How Modules Load

:::concept The three phases
ES modules load in three phases:

1. **Construction**: find each file, download/read it, parse it into a *module record*,
   and follow its `import`s to build the full **module graph**. No code runs yet.
2. **Instantiation (linking)**: create the module environments and wire every import to
   its export's memory location (live bindings). Function declarations are initialised;
   `let`/`const`/`class` exports stay in the TDZ.
3. **Evaluation**: run each module's top-level code, dependencies first (depth-first,
   post-order), each exactly once.

Because the structure is known before anything runs, the browser can fetch dependencies
in parallel and tools can analyse the graph statically.
:::

```mermaid
flowchart LR
  A["main.js"] --> B["api.js"]
  A --> C["ui.js"]
  C --> D["format.js"]
  B --> D
  D -->|"evaluated first, once"| E["Module cache"]
```

## Dynamic `import()`

:::eli10 Fetch the toy box only when you need it
Static imports load every box at the start. Dynamic `import()` lets you say: "Only when
someone opens the drawing app, go fetch the paint box." The page starts faster because it
doesn't download things nobody is using yet.
:::

`import(specifier)` is a function-like expression that returns a **promise** for the
module's namespace object. It works anywhere: inside functions, `if`s, event handlers, and
even in classic (non-module) scripts.

```js
const button = document.querySelector("#export");

button.addEventListener("click", async () => {
  // The PDF library downloads only when the user clicks
  const { exportToPdf } = await import("./pdf-export.js");
  exportToPdf(document.body);
});

// Default exports appear as the "default" property
const { default: Chart } = await import("./Chart.js");

// Conditional loading
const locale = navigator.language.startsWith("hi") ? "hi" : "en";
const messages = await import(`./i18n/${locale}.js`);
```

Bundlers (Vite, webpack, Next.js) turn each dynamic import into a separate **chunk**,
which is the basis of **code splitting**. React's `lazy` builds on it:

```jsx
import { lazy, Suspense } from "react";

const SettingsPage = lazy(() => import("./SettingsPage.jsx")); // needs a default export

function App() {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <SettingsPage />
    </Suspense>
  );
}
```

:::tip Template strings in dynamic imports
Bundlers can only split code they can predict. `` import(`./i18n/${locale}.js`) `` works
because the folder and extension are fixed, so the bundler includes every file in
`./i18n/` as a possible chunk. A fully dynamic `import(userInput)` can't be bundled.
:::

## Top-Level `await`

In ES modules (ES2022), you can use `await` at the top level, outside any `async`
function.

```js
// config.js
const response = await fetch("/config.json");
export const config = await response.json();

// main.js
import { config } from "./config.js";   // waits until config.js has finished
console.log(config.apiUrl);
```

:::warning Top-level `await` blocks importers
A module with top-level `await` delays the evaluation of every module that imports it
(siblings that don't depend on it can still proceed). A slow request at the top of a
shared module can delay your whole app's start. Use it for genuinely required setup
(config, WASM init, dynamic fallbacks), not for data that could be loaded lazily. It is
**not** available in CommonJS or classic scripts.
:::

```js
// A common pattern: fallback when an optional dependency is missing
let compressor;
try {
  compressor = await import("fast-compressor");
} catch {
  compressor = await import("./slow-fallback-compressor.js");
}
```

## CommonJS

CommonJS (CJS) is Node.js's original module system. You'll still meet it in older
packages, config files and Node tooling.

```js
// math.cjs
const PI = 3.14159;
function area(r) { return PI * r * r; }

module.exports = { PI, area };        // export an object
// or: exports.area = area;           // add to the exports object

// app.cjs
const { area } = require("./math.cjs");
const fs = require("node:fs");
console.log(area(2));
```

### ESM vs CommonJS

| | ES modules | CommonJS |
|---|---|---|
| Syntax | `import` / `export` | `require()` / `module.exports` |
| Loading | asynchronous, graph built first | synchronous, on demand |
| Structure | static (analysable before running) | dynamic (`require` anywhere, computed paths) |
| Bindings | live, read-only | copied values |
| Top-level `await` | yes | no |
| Strict mode | always | only with `"use strict"` |
| Top-level `this` | `undefined` | `module.exports` |
| File-path globals | `import.meta.url`, `import.meta.dirname` | `__dirname`, `__filename` |
| Browser support | native | needs a bundler |
| Tree shaking | excellent | limited |

### How Node.js decides

- `.mjs` files are always ESM; `.cjs` files are always CommonJS.
- `.js` files follow the nearest `package.json`: `"type": "module"` → ESM, otherwise
  CommonJS.

```json
{
  "name": "my-app",
  "type": "module",
  "exports": {
    ".": {
      "import": "./dist/index.mjs",
      "require": "./dist/index.cjs"
    }
  }
}
```

:::concept Interop between the two
- ESM can import CommonJS: `import pkg from "./legacy.cjs"` gives `module.exports` as the
  default export (Node also tries to detect named exports).
- CommonJS can load ESM with dynamic `await import("./esm.mjs")`. Since Node 22.12 and
  Node 20.19, `require()` of a synchronous ES module (one without top-level `await`) also
  works by default.
- In ESM, there's no `__dirname`. Use `import.meta.dirname` (Node 20.11+) or
  `fileURLToPath(new URL(".", import.meta.url))`.
- The `"exports"` field in `package.json` controls what consumers can import and lets a
  package ship both formats ("dual packages").
:::

## Tree Shaking

:::eli10 Shaking the dead leaves off a tree
Imagine your app is a tree, and every function you could import is a leaf. Tree shaking
is giving the tree a good shake before shipping it: the leaves (code) that nothing is
using fall off, so the box you send to users is smaller.
:::

Bundlers like Rollup, Vite, esbuild and webpack analyse the **static** `import`/`export`
graph and drop exports that are never imported.

```js
// utils.js
export function used() { return "kept"; }
export function unused() { return "removed from the bundle"; }

// app.js
import { used } from "./utils.js";
console.log(used());
// The production bundle contains used() but not unused()
```

Tree shaking works well because ESM is static. It can't be sure about code that:

- uses CommonJS (`require` and `module.exports` are dynamic),
- has **side effects** at the top level (code that runs on import, like modifying
  globals or registering something),
- is accessed dynamically (`utils[name]`).

```js
// side-effectful module: the bundler must keep it, even if no export is used
window.myGlobal = "set on import";
export const helper = () => {};
```

:::tip Writing tree-shakable code
- Use ESM and **named exports**; avoid exporting one big object of functions
  (`export default { a, b, c }` is kept or dropped as a whole).
- Keep modules free of top-level side effects.
- Mark packages as side-effect free in `package.json`: `"sideEffects": false`, or list the
  files that do have side effects (like CSS): `"sideEffects": ["*.css"]`.
- Import specific functions: `import { debounce } from "lodash-es"`, not the whole
  CommonJS `lodash`.
- Check the result with a bundle analyser.
:::

## Import Maps

**Import maps** let the browser resolve **bare specifiers** like `"react"` without a
bundler, by mapping names to URLs.

```html
<script type="importmap">
{
  "imports": {
    "lodash-es/": "https://cdn.example.com/lodash-es@4.17.21/",
    "app/": "/src/"
  }
}
</script>

<script type="module">
  import debounce from "lodash-es/debounce.js";
  import { start } from "app/main.js";
  start();
</script>
```

:::note Where import maps fit
Import maps are supported in all modern browsers. They're useful for build-free
prototypes, documentation demos, and some micro-frontend setups that share dependencies
between independently deployed apps. Most production React apps still use a bundler for
minification, code splitting, JSX/TypeScript compilation and optimisation.
:::

## Practice

:::question Q1. What's the difference between named and default exports?
**Answer:** A module can have many **named** exports, imported with matching names in
braces (`import { a } from`), optionally renamed with `as`. It can have at most one
**default** export, imported without braces under any name you choose
(`import Anything from`). Named exports give consistent names and better refactoring;
defaults are convenient for "the one main thing" in a file.
:::

:::question Q2. What are live bindings?
**Answer:** In ES modules, an imported name is a read-only reference to the exporter's
variable, not a copy. If the exporting module updates the variable, importers see the new
value. Importers cannot assign to it. CommonJS `require` instead returns the exports
object, and destructuring it copies the current values.
:::

:::question Q3. What does this print?
```js
// state.js
export let value = 1;
export const setValue = (v) => { value = v; };

// main.js
import { value, setValue } from "./state.js";
import * as state from "./state.js";
setValue(5);
console.log(value, state.value);
```
**Answer:** `5 5`. Both the named import and the namespace property are live bindings to
the same variable in `state.js`.
:::

:::question Q4. When would you use dynamic `import()`?
**Answer:** To load code only when it's needed: route-level code splitting, heavy
features (editors, charts, PDF export) opened on user action, locale files, optional
dependencies, or to load ESM from CommonJS. It returns a promise of the module namespace
and bundlers turn it into a separate chunk.
:::

:::question Q5. Give four differences between ES modules and CommonJS.
**Answer:** (1) ESM uses `import`/`export`; CJS uses `require`/`module.exports`. (2) ESM is
static and resolved before execution; CJS `require` runs synchronously at runtime and can
be conditional. (3) ESM imports are live bindings; CJS gives copied values. (4) ESM is
always strict and supports top-level `await`; CJS isn't strict by default and has no
top-level `await`. Also: ESM has `import.meta`, CJS has `__dirname`; ESM tree-shakes
better.
:::

:::question Q6. Why can't bundlers tree-shake some code?
**Answer:** They can only remove code they can prove is unused and side-effect free.
CommonJS exports are dynamic, top-level side effects must be preserved, exporting one big
default object keeps all its members, and dynamic access like `utils[name]` hides which
exports are used. Marking packages with `"sideEffects": false` and using named ESM exports
helps.
:::

:::question Q7. How many times does a module's top-level code run if ten files import it?
**Answer:** Once. After evaluation, the module instance is cached in the module map and
every importer gets bindings to the same instance. That makes module-level variables
shared singletons, which is helpful in the browser but dangerous for per-user data on a
server.
:::

:::question Q8. What is a barrel file and what is the downside?
**Answer:** An `index.js` that re-exports from many files so consumers can import from one
path. The downside: importing one item may load and evaluate everything the barrel
re-exports, slowing dev servers and tests, risking circular imports, and hurting tree
shaking if any re-exported module has side effects.
:::

:::exercise Build a tiny module-style logger
Create a module `logger.js` that keeps private state (a list of entries and a level),
exports `setLevel`, `log`, `warn`, `getEntries` (returns a copy), and a live `entryCount`
binding. Show it being used from `main.js`.

**Solution**

```js
// logger.js
const LEVELS = { debug: 0, info: 1, warn: 2 };
let currentLevel = "info";
const entries = [];               // private
export let entryCount = 0;        // live binding

export function setLevel(level) {
  if (!(level in LEVELS)) throw new Error(`Unknown level: ${level}`);
  currentLevel = level;
}

function write(level, message) {
  if (LEVELS[level] < LEVELS[currentLevel]) return;
  entries.push({ level, message, at: Date.now() });
  entryCount = entries.length;
}

export const log = (msg) => write("info", msg);
export const warn = (msg) => write("warn", msg);
export const debug = (msg) => write("debug", msg);
export const getEntries = () => entries.map((e) => ({ ...e }));
```

```js
// main.js
import { log, warn, debug, setLevel, getEntries, entryCount } from "./logger.js";

debug("hidden");              // below "info", ignored
log("app started");
warn("low disk");
console.log(entryCount);      // → 2  (live binding)
setLevel("debug");
debug("now visible");
console.log(entryCount);      // → 3
console.log(getEntries().map((e) => e.message));
// → ["app started", "low disk", "now visible"]
```

Why it works: `entries` and `currentLevel` live in module scope, invisible to importers.
`getEntries` returns copies so callers can't mutate internal state, and `entryCount`
updates for every importer because imports are live bindings.
:::

:::exercise Lazy-load a feature with a cache
Write `loadFeature(name)` that dynamically imports `./features/${name}.js`, calls its
default export once to initialise it, and caches the result so repeated calls don't
re-initialise. Handle a failed import by returning `null` and logging the error.

**Solution**

```js
const cache = new Map();

export function loadFeature(name) {
  if (!cache.has(name)) {
    const promise = import(`./features/${name}.js`)
      .then((mod) => mod.default())         // initialise once
      .catch((error) => {
        console.error(`Failed to load feature "${name}"`, error);
        cache.delete(name);                 // allow a retry later
        return null;
      });
    cache.set(name, promise);               // cache the PROMISE, not the result
  }
  return cache.get(name);
}

// usage
const editor = await loadFeature("editor");
const again = await loadFeature("editor");  // same instance, no second init
console.log(editor === again);              // → true
```

Why it works: caching the promise immediately means two calls that happen at the same
time share one import, avoiding a race. The module system caches the module itself, but
our cache also stores the **initialised** result. Deleting on failure lets a later call
retry.
:::

:::exercise Convert CommonJS to ESM
Convert this CommonJS module and its consumer to ES modules. Keep the same behaviour,
including the file-path helper.

```js
// paths.cjs
const path = require("node:path");
const ROOT = __dirname;
function fromRoot(...parts) { return path.join(ROOT, ...parts); }
module.exports = { ROOT, fromRoot };

// app.cjs
const { fromRoot } = require("./paths.cjs");
console.log(fromRoot("data", "users.json"));
```

**Solution**

```js
// paths.mjs
import path from "node:path";

export const ROOT = import.meta.dirname; // Node 20.11+
// Older Node: path.dirname(fileURLToPath(import.meta.url)) from "node:url"

export function fromRoot(...parts) {
  return path.join(ROOT, ...parts);
}
```

```js
// app.mjs
import { fromRoot } from "./paths.mjs";
console.log(fromRoot("data", "users.json"));
```

Why it works: `require` becomes `import`, `module.exports = {...}` becomes named exports,
and `__dirname` (not available in ESM) becomes `import.meta.dirname`. Using `.mjs` (or
`"type": "module"` in `package.json`) tells Node to treat the files as ES modules.
:::

:::remember
- Modules give each file its own scope, explicit imports/exports, and run exactly once.
- Named exports can be many and keep consistent names; a module has at most one default export.
- Imports are hoisted, static and resolved before code runs; ESM imports are live, read-only bindings.
- ES modules are always strict, have `this === undefined` at the top level, and are deferred in browsers.
- Dynamic `import()` returns a promise and enables code splitting and `React.lazy`.
- Top-level `await` works in ES modules but delays everything that imports that module.
- CommonJS uses `require`/`module.exports`, loads synchronously and copies values; Node picks the format from `.mjs`/`.cjs` or `"type"`.
- Tree shaking relies on static ESM, named exports and side-effect-free modules.
:::
