# Setting Up TypeScript

:::goals
- Install TypeScript in a project and compile your first file
- Create a small `tsconfig.json` and explain each line in it
- Run TypeScript directly with Node.js, with no build step
- Use your editor to see types, errors and quick fixes
- Choose between `tsc`, a bundler and Node.js for different kinds of project
:::

## Three ways to run TypeScript

:::eli10 Three kitchens
You can cook the same meal in three kitchens. The playground is a toy kitchen: open it and play,
nothing to set up. Node.js is your own small kitchen at home. A full project with a build tool is a
restaurant kitchen, with more equipment because it feeds more people.
:::

| Way | Best for | Setup |
|---|---|---|
| Playground (on this site) | Learning, sharing a snippet | None |
| Node.js running `.ts` files | Scripts, small servers | Node.js 22.18 or newer |
| A project with `tsc` and a bundler | Web apps, libraries, teams | A few minutes |

You can finish this whole course in the playground. The rest of this chapter prepares you for real
projects.

## Installing the compiler

:::eli10 Pack your own toolbox
You could borrow the neighbour's tools, but theirs may be older or newer than yours. Keeping the
tools inside the project folder means everyone who opens the project has exactly the same ones.
:::

Install [Node.js](https://nodejs.org) first, then:

```bash
mkdir hello-ts && cd hello-ts
npm init -y
npm install --save-dev typescript @types/node
npx tsc --version        # Version 7.1.2 (or newer)
```

`typescript` gives you the `tsc` command (the **T**ype**S**cript **C**ompiler). `@types/node` holds
the types for Node.js built-ins such as `node:fs`. Both are development tools, so they go in
`devDependencies`.

:::warning Avoid a global install
`npm install -g typescript` gives every project on your machine the same version. When a teammate
has another one, you will see different errors for the same code. Install it per project and run it
with `npx tsc`.
:::

## Your first tsconfig.json

:::eli10 House rules
A `tsconfig.json` is the list of house rules on the fridge: which rooms belong to the house, how
strict we are, and where finished things go. The compiler reads it before doing anything.
:::

Run `npx tsc --init` to get a commented file, or write this one by hand:

```json
{
  "compilerOptions": {
    "target": "es2024",
    "module": "nodenext",
    "strict": true,
    "types": ["node"],
    "rootDir": "./src",
    "outDir": "./dist",
    "noEmitOnError": true
  },
  "include": ["src"]
}
```

| Option | Meaning in plain words |
|---|---|
| `target` | How modern the JavaScript output may be |
| `module` | Which import/export system to use (`nodenext` for Node.js) |
| `strict` | Turn on all the important checks. Always `true` for new code |
| `types` | Which global type packages to load |
| `rootDir` / `outDir` | Where the source is, and where the output goes |
| `noEmitOnError` | Write nothing if there are type errors |
| `include` | Which files belong to the project |

:::note What changed in TypeScript 6 and 7
Since TypeScript 6, `strict` is `true` when you leave it out, `types` is an empty list, and
`rootDir` is the folder of the `tsconfig.json`. Older tutorials rely on the previous defaults. If
`process` or `node:fs` is "not found", you probably need `"types": ["node"]`.
:::

The migration course explains every option that matters. These seven are enough for now.

## Compile and run

Create `src/index.ts`:

```ts
interface Task {
  title: string;
  done: boolean;
}

const tasks: Task[] = [
  { title: "Install TypeScript", done: true },
  { title: "Write a first type", done: false },
];

for (const task of tasks) {
  console.log(`${task.done ? "[x]" : "[ ]"} ${task.title}`);
}
```

```text
[x] Install TypeScript
[ ] Write a first type
```

```bash
npx tsc                  # checks the project and writes dist/index.js
node dist/index.js       # runs the JavaScript
npx tsc --watch          # stays open and rechecks every time you save
npx tsc --noEmit         # only checks, writes nothing
```

:::tip Learn these two commands first
`npx tsc --noEmit` answers "is my code correct?" and `npx tsc --watch` keeps answering it. Put the
first one in `package.json` as `"typecheck": "tsc --noEmit"` so nobody has to remember it.
:::

## Running TypeScript directly in Node.js

:::eli10 Reading with a highlighter ignored
If someone hands you a page with yellow notes in the margin, you can still read the story by
ignoring the notes. Modern Node.js reads a TypeScript file and ignores the type notes.
:::

Node.js 22.18+ and 24+ run `.ts` files with no flags and no build step:

```bash
node src/index.ts
```

Node replaces the types with blank space and runs what is left. Three things to know:

1. **Node does not check types.** It only skips them. Keep running `tsc --noEmit`.
2. **Only erasable syntax works.** `enum`, `namespace` and constructor parameter properties need real
   code to be generated, so Node rejects them unless you pass an extra flag.
3. **Imports need the real file name:** `import { add } from "./math.ts"`.

These options make the compiler enforce the same rules, so the editor warns you before Node does:

```json
{
  "compilerOptions": {
    "erasableSyntaxOnly": true,
    "verbatimModuleSyntax": true,
    "allowImportingTsExtensions": true,
    "noEmit": true
  }
}
```

## Web projects: let the bundler build, let tsc check

:::eli10 The baker and the inspector
One person bakes the bread fast. Another person checks that it is good. If the same person did both,
the shop would be slower.
:::

Browsers cannot run `.ts` files. A build tool such as Vite or Next.js strips the types, bundles the
files and reloads the page. It is fast because it **does not check types**.

```bash
npm create vite@latest my-app -- --template vanilla-ts   # plain TypeScript
npm create vite@latest my-app -- --template react-ts     # React and TypeScript
npx create-next-app@latest my-site                       # Next.js, TypeScript by default
```

```mermaid
flowchart LR
  A["src/*.ts"] --> B["Vite, esbuild or SWC"]
  B --> C["JavaScript for the browser"]
  A --> D["tsc --noEmit"]
  D --> E["Type errors in the editor and in CI"]
```

:::warning "It runs" does not mean "it type-checks"
A Vite dev server happily shows a page whose code is full of type errors. Always run
`tsc --noEmit` before you merge, and let your CI do it too.
:::

## Your editor is half of TypeScript

:::eli10 A co-driver with a map
You drive, and the person next to you reads the map aloud: "left turn coming, 30 zone ahead". You
could drive without them, but it is much nicer with them.
:::

VS Code has TypeScript support built in, and other editors get it through the language server.
Learn these moves early:

| Do this | To get |
|---|---|
| Hover a name | Its type and documentation |
| `Ctrl/Cmd + Space` | Every property that exists here |
| `F12` | Jump to the definition |
| `Shift + F12` | Every place this is used |
| `F2` | Rename it everywhere, safely |
| `Ctrl/Cmd + .` | Quick fix: add an import, add a missing property |

**Hovering** is the skill that separates people who fight TypeScript from people who enjoy it. When
you are confused, do not guess: hover and read what the compiler believes. In this course, a comment
like the one below shows what a hover would display at the caret.

```ts
const scores = [90, 72, 85];
const best = Math.max(...scores);
//    ^? const best: number
const labels = scores.map((s) => `${s} points`);
//    ^? const labels: string[]
console.log(best, labels);
```

```text
90 [ '90 points', '72 points', '85 points' ]
```

## Practice

:::question Q1. What is the difference between `tsc` and `tsc --noEmit`?
**Answer:** Both check the whole project. `tsc` also writes JavaScript files; `--noEmit` writes
nothing. Use `--noEmit` when another tool (Vite, Next.js, Node.js) handles the JavaScript.
:::

:::question Q2. Node.js can run `index.ts` directly. Does it report type errors?
**Answer:** No. It strips the types and runs the rest. You still need `tsc --noEmit` or your editor
to find type errors.
:::

:::question Q3. Why install TypeScript per project and not globally?
**Answer:** Different versions report different errors. A version in `devDependencies` is recorded in
the lock file, so every teammate and the CI server use the same compiler.
:::

:::question Q4. What does `strict` do, and what is its default in TypeScript 7?
**Answer:** It turns on a family of checks, such as catching possible `null` values and parameters
with no type. Since TypeScript 6 it is `true` when you do not set it.
:::

:::question Q5. Your build passes but the editor shows a red line. How can both be true?
**Answer:** The bundler only strips types and never checks them. The editor runs the real checker.
Believe the editor, and add a `tsc --noEmit` step to the build.
:::

:::question Q6. Which TypeScript syntax can Node.js not simply erase?
**Answer:** Syntax that creates code: `enum`, `namespace` with values, and parameter properties like
`constructor(private name: string)`. Turn on `erasableSyntaxOnly` to be told about them early.
:::

:::exercise Set up a checked script
Create a folder with a script `report.ts` that prints a total, runs directly with Node.js, and has an
`npm run typecheck` command.

**Solution**

```json
{
  "name": "report",
  "private": true,
  "type": "module",
  "scripts": {
    "start": "node report.ts",
    "typecheck": "tsc --noEmit"
  },
  "devDependencies": { "typescript": "^7.1.0", "@types/node": "^24.0.0" }
}
```

```ts
const sales: number[] = [120, 80, 45.5];
const total = sales.reduce((sum, n) => sum + n, 0);
console.log(`Total: ${total.toFixed(2)}`);
```

```text
Total: 245.50
```

`node report.ts` is instant because nothing is compiled first. `npm run typecheck` is the safety net.
:::

:::exercise Read the hover
Without running anything, write down the type of each variable. Then hover (or press Check types) to
see if you were right.

```ts norun nocheck
const a = "hello".length;
const b = ["x", "y"].join("-");
const c = [1, 2, 3].includes(2);
```

**Solution**

```ts
const a = "hello".length;
//    ^? const a: number
const b = ["x", "y"].join("-");
//    ^? const b: string
const c = [1, 2, 3].includes(2);
//    ^? const c: boolean
console.log(a, b, c);
```

```text
5 x-y true
```

You wrote no types, and the compiler still knows all of them. The next chapter explains how.
:::

:::exercise Fix the configuration
A teammate's project says it cannot find the name `process`, and compiled files land in
`dist/src/index.js` where `dist/index.js` was expected. Fix both.

**Solution**

```json
{
  "compilerOptions": {
    "types": ["node"],
    "rootDir": "./src",
    "outDir": "./dist"
  }
}
```

Since TypeScript 6, `types` starts empty, so Node's globals must be listed (and `@types/node`
installed). The default `rootDir` is now the project folder, so the `src` part is kept in the output
until you set `rootDir` to `./src`.
:::

:::remember
- Install TypeScript per project and run it with `npx tsc`.
- `tsconfig.json` holds the rules; keep `strict` on.
- Checking and producing JavaScript are separate. Bundlers and Node.js do not check types.
- Node.js 22.18+ runs `.ts` files directly if the syntax is erasable.
- Hover over things. It is the fastest way to learn what the compiler thinks.
:::
