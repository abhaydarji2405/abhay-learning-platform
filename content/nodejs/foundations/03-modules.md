# Modules

:::goals
- Split code into files with import and export
- Use the built-in modules
- Explain the difference between ESM and CommonJS
- Avoid circular imports
:::

## Drawers instead of a heap

:::eli10 The kitchen drawers
If all cutlery, pots and spices lay in one heap, cooking would be terrible. So there are drawers with labels. A module is a drawer: it shows some things to the outside (export), and what is private stays inside.
:::

A file is a module. What you want to share is exported:

```js norun
// money.js
const CENTS = 100;                                    // private: only visible here

export function format(cents) {
  return (cents / CENTS).toFixed(2) + " €";
}
export const VAT = 0.19;
export default function withVat(cents) {              // at most one default per file
  return Math.round(cents * (1 + VAT));
}
```

```js norun
// main.js
import withVat, { format, VAT } from "./money.js";
import { format as show } from "./money.js";          // another name
import * as money from "./money.js";                  // everything as one object

console.log(format(withVat(1000)));                   // 11.90 €
```

Rules:

- For your own files: with `./` **and with the ending** `.js`.
- Prefer names to `default`. Then everybody uses the same name, and the editor can rename it.
- A module runs only **once**, at the first import. All others get the same result. So a module can hold something shared, such as a database pool.

## Three kinds of modules

```js norun
import { readFile } from "node:fs/promises";    // 1. built into Node.js
import express from "express";                  // 2. a package from npm (node_modules)
import { format } from "./money.js";            // 3. your own file
```

The prefix `node:` makes clear that it is built in. The most important ones:

| Module | For |
|---|---|
| `node:fs/promises` | files |
| `node:path`, `node:url` | paths and addresses |
| `node:http` | server |
| `node:events`, `node:stream` | events and data streams |
| `node:crypto` | random numbers, hashes, encryption |
| `node:os`, `node:process` | computer and process |
| `node:test`, `node:assert` | tests |
| `node:child_process`, `node:worker_threads` | other programs and threads |
| `node:sqlite` | a small database |
| `node:util` | helpers |

```js
import { randomInt, randomUUID } from "node:crypto";
import { availableParallelism } from "node:os";
import { basename, extname, join } from "node:path/posix";

console.log(randomUUID().length, randomInt(1, 7) <= 6, availableParallelism() >= 1);
console.log(join("a", "..", "b", "c.txt"), basename("/x/photo.JPG"), extname("/x/photo.JPG"));
```

```text
36 true true
b/c.txt photo.JPG .JPG
```

## ESM and CommonJS

There are two systems, because Node.js is older than the standard:

| | ES modules (ESM) | CommonJS (CJS) |
|---|---|---|
| Write | `import` / `export` | `require()` / `module.exports` |
| Ending | `.mjs`, or `.js` with `"type": "module"` | `.cjs`, or `.js` without it |
| `await` outside functions | yes | no |
| For | everything new | old projects |

**Always take ESM for new things:** `"type": "module"` in `package.json`.

You will still see CommonJS often:

```js norun
const { format } = require("./money.cjs");
module.exports = { total };
```

Both can use each other: ESM can `import` a CommonJS package. And since Node.js 22, `require()` can also load ES modules, as long as they have no `await` at the top level.

## Where am I?

```js
import { basename } from "node:path";

console.log(basename(import.meta.filename));                       // this file
console.log(typeof import.meta.dirname);                           // its folder
console.log(new URL("./data.json", import.meta.url).protocol);
```

```text
main.mjs
string
file:
```

Important: relative paths with `readFile("data.json")` start at the folder in which you **started** the program, not where the file lies. If you want a file next to your module: `join(import.meta.dirname, "data.json")`.

In CommonJS, these are called `__filename` and `__dirname`.

## Importing later

`import()` as a function loads only when it is needed. That makes the start faster, or allows optional parts:

```js
async function checksum(text, algorithm) {
  const { createHash } = await import("node:crypto");
  return createHash(algorithm).update(text).digest("hex").slice(0, 12);
}
console.log(await checksum("hello", "sha256"));
```

```text
2cf24dba5fb0
```

JSON can be imported, too: `import config from "./config.json" with { type: "json" };`.

## In a circle

If `a.js` imports `b.js`, and `b.js` imports `a.js`, one of them gets something unfinished: `ReferenceError: Cannot access 'x' before initialization`.

```mermaid
flowchart LR
  A["orders.js"] --> B["customers.js"]
  B --> A
  A2["orders.js"] --> C["shared.js"]
  B2["customers.js"] --> C
```

The solution: put the shared part into a third file (right side). A circle almost always means that something is in the wrong drawer.

## How to divide?

- One topic for each file. Between 50 and 300 lines is comfortable.
- By **topic**, not by kind: `orders/` with routes, logic and database, instead of `controllers/`, `models/`, `services/` with 40 files each.
- Export little. What is not exported can be changed without fear.

## Practice

:::question Q1. How often does the code of a module run if ten files import it?
**Answer:** Once. All of them get the same exports.
:::

:::question Q2. What does "type": "module" do?
**Answer:** Files ending in `.js` in this project are treated as ES modules, with `import` and `export`.
:::

:::question Q3. Why node:fs instead of fs?
**Answer:** It is clear that the module is built in and does not come from a package with the same name.
:::

:::question Q4. Why does readFile("data.json") sometimes not find the file?
**Answer:** The path starts at the folder from which the program was started. Use `import.meta.dirname` for files next to the module.
:::

:::question Q5. What do you do about a circular import?
**Answer:** Put the shared part into a separate module that both import.
:::

:::exercise Three files
Divide this: a list of tasks in memory, functions to add and to tick off, and a program that uses them. Which files with which exports?

**Solution**

```js norun
// tasks.js
const tasks = [];                                       // private
let nextId = 1;
export function add(title) { const t = { id: nextId++, title, done: false }; tasks.push(t); return t; }
export function finish(id) { const t = tasks.find((x) => x.id === id); if (!t) throw new Error("not found"); t.done = true; }
export const open = () => tasks.filter((t) => !t.done);

// main.js
import { add, finish, open } from "./tasks.js";
const a = add("water plants"); add("read"); finish(a.id);
console.log(open().map((t) => t.title));                // [ 'read' ]
```

The list itself is not exported. Nobody can change it past the functions. Two files are enough here.
:::

:::exercise Translate
Turn it into ESM: `const fs = require("fs"); const { join } = require("path"); module.exports = function read(n) { return fs.readFileSync(join(__dirname, n), "utf8"); };`

**Solution**

```js norun
import { readFileSync } from "node:fs";
import { join } from "node:path";

export function read(name) {
  return readFileSync(join(import.meta.dirname, name), "utf8");
}
```
:::

:::remember
- One file = one module; export little.
- Own files with `./` and ending, built-in ones with `node:`.
- ESM for everything new, CommonJS in old projects.
- Modules run once and can hold shared things.
- Circles: move the shared part into a third file.
:::
