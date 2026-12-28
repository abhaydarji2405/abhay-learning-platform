# Setup and First Programs

:::goals
- Install Node.js and change versions
- Run programs, and restart them automatically
- Read arguments and environment variables
- Write a small command-line tool
:::

## Installing

:::eli10 The tool box
Before you build a tree house, you put a hammer and nails ready. It is the same here: install once, look whether everything is there, and then start.
:::

On nodejs.org, there is an installer for each system. If you have several projects, take a **version manager**, for example `fnm` or `nvm`:

```bash
fnm install 26        # or: nvm install 26
fnm use 26
node --version        # v26.…
npm --version
```

Put a file `.node-version` with the content `26` into your project. Then everybody uses the same version.

As an editor, VS Code is a good start: it knows JavaScript and TypeScript, shows mistakes, and has a debugger.

## Running

Create the file `hello.mjs`:

```js
const name = "Ana";
console.log(`Hello ${name}!`);
```

```text
Hello Ana!
```

```bash
node hello.mjs             # run it
node --watch hello.mjs     # run it again with each change
node                       # the REPL: try single lines, end with Ctrl+D
node --eval "console.log(2 ** 10)"
```

Why `.mjs`? It means "modern module". In a project with `"type": "module"` in `package.json`, a simple `.js` is enough. The next chapter explains it.

## console can do more

```js
console.table([{ name: "tea", price: 4.5 }, { name: "mug", price: 9 }]);
console.error("this goes to stderr, not to stdout");
console.dir({ a: { b: { c: { d: 1 } } } }, { depth: null });
console.assert(1 + 1 === 2, "this only appears if it is wrong");
```

```text
┌─────────┬───────┬───────┐
│ (index) │ name  │ price │
├─────────┼───────┼───────┤
│ 0       │ 'tea' │ 4.5   │
│ 1       │ 'mug' │ 9     │
└─────────┴───────┴───────┘
{
  a: { b: { c: { d: 1 } } }
}
```

`console.log` is for results (stdout), `console.error` for messages (stderr). Then `node script.mjs > result.txt` writes only the results into the file. (Here you see only stdout.)

## Arguments

What stands behind the file name arrives in `process.argv`. The first two entries are Node.js itself and your file:

```bash
node greet.mjs Ana --times 2 --loud
```

`parseArgs` takes it apart:

```js
import { parseArgs } from "node:util";

const args = ["Ana", "--times", "2", "--loud"];               // normally: process.argv.slice(2)
const { values, positionals } = parseArgs({
  args,
  allowPositionals: true,
  options: { times: { type: "string", short: "t", default: "1" }, loud: { type: "boolean", default: false } },
});

let text = `Hello ${positionals[0] ?? "you"}!`;
if (values.loud) text = text.toUpperCase();
for (let i = 0; i < Number(values.times); i++) console.log(text);
```

```text
HELLO ANA!
HELLO ANA!
```

Unknown options lead to a clear error.

## Environment variables

:::eli10 Notes on the door
The program is the same everywhere, but at each place there is a note on the door: "Here is the kitchen", "Here is the garden". The program reads the note and knows how to behave.
:::

Settings and secrets do not belong in the code. They come from outside:

```js
process.env.PORT ??= "3000";                      // default, if nothing was set
const port = Number(process.env.PORT);
if (!Number.isInteger(port) || port < 0) throw new Error("PORT must be a number");
console.log(port, typeof process.env.PORT, process.env.DOES_NOT_EXIST);
```

```text
3000 string undefined
```

- Values are **always text**. `"false"` is also true in an `if`!
- For development, a file `.env`, which Node.js can read itself:

```bash
node --env-file=.env app.mjs            # error if it is missing
node --env-file-if-exists=.env app.mjs
```

`.env` belongs into `.gitignore`. Instead, put a `.env.example` without real secrets into Git.

## Reading input

```js local
import { createInterface } from "node:readline/promises";
import { Readable } from "node:stream";

const input = Readable.from(["Ana\n"]);           // normally: process.stdin
const rl = createInterface({ input });
const name = await rl.question("What is your name? ");
console.log(`Hello ${name}!`);
rl.close();
```

```text
Hello Ana!
```

(With `output: process.stdout`, the question would also appear on the screen.)

## Ending and exit codes

A program ends by itself when nothing is left to do. Its **exit code** tells others whether it worked: `0` = good, everything else = error.

```js
process.exitCode = 2;                              // is used when the program ends
process.on("exit", (code) => console.log("ends with code", code));
console.log("still finishing my work");
process.exitCode = 0;
```

```text
still finishing my work
ends with code 0
```

`process.exitCode = 1` is better than `process.exit(1)`, because the latter stops at once, even in the middle of writing.

## A complete tool

```js
#!/usr/bin/env node
import { readdir, stat, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

await mkdir("demo/photos", { recursive: true });                  // something to look at
await writeFile("demo/a.txt", "x".repeat(1500));
await writeFile("demo/photos/b.jpg", "x".repeat(52_000));

async function* files(folder) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) yield* files(path);
    else yield { path: path.replaceAll("\\", "/"), size: (await stat(path)).size };
  }
}

const list = await Array.fromAsync(files("demo"));
list.sort((a, b) => b.size - a.size);
for (const { path, size } of list) console.log(`${(size / 1000).toFixed(1).padStart(7)} kB  ${path}`);
console.log("total:", list.reduce((sum, f) => sum + f.size, 0), "bytes");
```

```text
   52.0 kB  demo/photos/b.jpg
    1.5 kB  demo/a.txt
total: 53500 bytes
```

The first line (`#!…`) allows you to start the file directly on macOS and Linux, after `chmod +x size.mjs`.

## Practice

:::question Q1. What does node --watch do?
**Answer:** It restarts the program automatically when a file changes.
:::

:::question Q2. Which type do environment variables have?
**Answer:** Always text, or `undefined` if they do not exist. Convert and check them at the start.
:::

:::question Q3. What is the difference between console.log and console.error?
**Answer:** `log` writes to stdout (results), `error` to stderr (messages). They can be redirected separately.
:::

:::question Q4. What does an exit code of 1 mean?
**Answer:** The program failed. Other programs, for example CI, react to it.
:::

:::question Q5. What is a version manager for?
**Answer:** It installs several Node.js versions next to each other and switches between them for each project.
:::

:::exercise A calculator
Write a tool: `node calc.mjs 3 x 4` prints 12. Handle `+ - x /` and wrong input with exit code 1.

**Solution**

```js
function calc([a, op, b]) {
  const [x, y] = [Number(a), Number(b)];
  const ops = { "+": x + y, "-": x - y, x: x * y, "/": x / y };
  if (Number.isNaN(x) || Number.isNaN(y) || !Object.hasOwn(ops, op)) throw new Error("usage: calc 3 x 4");
  return ops[op];
}

for (const args of [["3", "x", "4"], ["1", "/", "8"], ["three", "+", "4"]])
  try { console.log(calc(args)); } catch (e) { console.log("error:", e.message); }
```

```text
12
0.125
error: usage: calc 3 x 4
```

With real arguments: `calc(process.argv.slice(2))`, and in `catch`: `process.exitCode = 1`. `*` would be a special character in the shell, therefore `x`.
:::

:::exercise Settings with a check
Write a function `readConfig(env)` that returns `port` (default 3000) and `databaseUrl` (required), and reports **all** mistakes at once.

**Solution**

```js
function readConfig(env) {
  const problems = [];
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) problems.push(`PORT is not valid: ${env.PORT}`);
  if (!env.DATABASE_URL) problems.push("DATABASE_URL is missing");
  if (problems.length) throw new Error(problems.join("; "));
  return { port, databaseUrl: env.DATABASE_URL };
}

console.log(readConfig({ DATABASE_URL: "postgres://…" }));
try { readConfig({ PORT: "abc" }); } catch (e) { console.log(e.message); }
```

```text
{ port: 3000, databaseUrl: 'postgres://…' }
PORT is not valid: abc; DATABASE_URL is missing
```
:::

:::remember
- LTS version, version manager, `.node-version`.
- `node file.mjs`, `--watch`, `--env-file`.
- Arguments with `parseArgs`, settings from the environment, always checked.
- Results to stdout, messages to stderr, exit code 0 or not.
- Many tools need no additional package.
:::
