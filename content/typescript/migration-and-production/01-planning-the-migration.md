# Planning a Migration from JavaScript

:::goals
- Decide whether and how to migrate an existing JavaScript project
- Compare the big-bang, the step-by-step and the JSDoc strategy
- Choose the order in which to convert files
- Measure progress and prevent the project from sliding back
- Avoid the mistakes that make teams give up half-way
:::

## You do not have to stop the world

:::eli10 Changing the wheels of a moving train
You cannot stop the train for three months. But a train has many wheels, and you can change one at each station. JavaScript and TypeScript files can live in the same project, so you can change one file at each station.
:::

TypeScript was designed for this. With `allowJs`, a `.ts` file may import a `.js` file and the other way round. The app works after **every** converted file. You can pause for a month and nothing is broken.

## Is it worth it?

| Good reasons | Weak reasons |
|---|---|
| The project will live for years | "Everyone does it" |
| Several people work on it | A prototype that you will throw away |
| Refactoring is scary | A tiny script |
| Many bugs are "undefined is not a function" | Hoping that it will fix a poor architecture |
| New people take weeks to understand the data | Hoping that you will not need tests |

Studies of public bugs suggest that around 15 % of them would have been found by a type checker. The larger benefit is harder to count: safe renaming, autocomplete and types as documentation.

## Three strategies

```mermaid
flowchart TD
  A["JavaScript project"] --> B["How large is it?"]
  B --> C["Below 50 files: convert all at once"]
  B --> D["Larger: file by file"]
  B --> E["No build step wanted: JSDoc types"]
  D --> F["Then turn on strict step by step"]
```

### 1. All at once

Rename everything on one day, let a tool add `any` or `@ts-expect-error` where needed, and clean up later. Large companies have done this with codemods such as `ts-migrate`.

- **For:** no mixed state, and one set of rules
- **Against:** a huge change, conflicts with everybody's branches, thousands of `any`

### 2. File by file (recommended for most)

Convert the files that you touch anyway, plus a few each week.

- **For:** no risk, the team learns along the way, real types instead of `any`
- **Against:** takes months, and needs a rule that new files are TypeScript

### 3. JSDoc in JavaScript files

You keep `.js` files and write the types in comments. The compiler checks them with `checkJs`.

- **For:** no compile step, ideal for small libraries and as a first step
- **Against:** more to type, and some features are missing. A whole chapter covers it.

You can combine them: first JSDoc on the most important files, then file by file.

## In which order?

:::eli10 Building a wall
You begin with the bottom row. If you start at the top, the bricks hang in the air.
:::

Begin with the **leaves**, meaning files that import nothing from your project: helpers, constants, API types. Then the files that use only those, and so on. The entry point comes last.

```mermaid
flowchart TD
  A["App.jsx (last)"] --> B["pages"]
  B --> C["components"]
  C --> D["hooks"]
  D --> E["api.js, utils.js (first)"]
```

Why this way round? If `utils.js` is untyped, each file that imports it gets `any` or poorly guessed types. Convert `utils` first, and every file above it becomes easier.

Find the leaves with a small script or with a tool:

```bash
npx madge --leaves --extensions js,jsx src     # files without own imports
npx madge --circular --extensions js,jsx src   # circles, better untangled first
```

A second ranking that pays off quickly is **by pain**: convert early what is imported most often and what breaks most often.

```bash
git log --since="6 months ago" --name-only --format= -- src | sort | uniq -c | sort -rn | head -20
```

## A plan for eight weeks

| Week | Step | Result |
|---|---|---|
| 1 | Install TypeScript with `allowJs`, `strict` on, `tsc --noEmit` in CI | Nothing changes for users |
| 1 | Rule: new files are `.ts` or `.tsx` | The JavaScript part stops growing |
| 2 | Types of the domain: `User`, `Order`, API responses | The most important words are defined |
| 2–3 | Utilities, constants, API client | The bottom row stands |
| 4–6 | Hooks, shared components, pages | The visible part |
| 7 | Entry points, configuration, tests | No `.js` left in `src` |
| 8 | Remove `any`, turn on further strict options | Real safety |

Keep each pull request small, and **do not mix renaming with refactoring**. A pull request should say either "converted, behaviour unchanged" or "changed behaviour". Reviewers can check the former in two minutes.

:::tip Rename and edit in two commits
Git recognises a renamed file only if most of it stays the same. Commit the rename (`git mv a.js a.ts`) first, then the edits. History and `git blame` survive.
:::

## Strict from the start or later?

You will read two pieces of advice. Both work, but for different projects:

- **`strict: true` from the first day.** Each converted file is finished. Files take longer. Best for file-by-file migration.
- **`strict: false`, tightened later.** Files are converted quickly and must be visited again. Best for all-at-once.

Since TypeScript 6, `strict` is on by default. If you want the second way, you must write `"strict": false`. The chapter on strictness shows how to turn it on in steps.

## Measure, and do not slide back

:::eli10 The ratchet
A ratchet is a wheel with a small hook. It turns forward, and it cannot turn back.
:::

Count something in CI and let the number only go down:

```ts
type Budget = { js: number; any: number; expectError: number };

function check(now: Budget, allowed: Budget): string[] {
  const keys = Object.keys(allowed) as (keyof Budget)[];
  return keys
    .filter((k) => now[k] > allowed[k])
    .map((k) => `${k}: ${now[k]} is more than the allowed ${allowed[k]}`);
}

const allowed: Budget = { js: 120, any: 45, expectError: 10 };
console.log(check({ js: 118, any: 47, expectError: 9 }, allowed));
```

```text
[ 'any: 47 is more than the allowed 45' ]
```

Useful numbers are the count of `.js` files, of `any`, and of `@ts-expect-error`. The tool `type-coverage` reports the percentage of names whose type is not `any`. Make the progress visible to the team, as a small chart in the README does wonders.

## Mistakes that make teams give up

| Mistake | Better |
|---|---|
| Waiting for a "TypeScript sprint" | Start with one file today |
| Typing everything perfectly at once | `unknown` or a rough type first, and improve later |
| Silencing everything with `any` | `unknown`, or `@ts-expect-error` with a reason |
| Copying types from the API by hand | Generate them, or derive them from schemas |
| One person converts everything | Everyone converts files, and one person helps |
| Refactoring while converting | Convert first and note the ideas |
| Type checking only in the editor | `tsc --noEmit` in CI from day one |

Expect to find real bugs. When the compiler complains about code that "has always worked", check first whether it really works. Write a ticket when you find something, and do not quietly change behaviour inside a rename.

## Practice

:::question Q1. Can JavaScript and TypeScript files import each other?
**Answer:** Yes. With `allowJs`, the compiler reads both. Bundlers handle the mix without any special settings.
:::

:::question Q2. Why convert leaf files first?
**Answer:** Types flow from the imported file into the importing one. If the bottom is typed, everything above gets good types automatically.
:::

:::question Q3. Why should renaming and refactoring be separate?
**Answer:** A pure conversion must not change behaviour and is quick to review. Mixed changes hide bugs and make it impossible to say what caused a problem.
:::

:::question Q4. When is JSDoc a better choice than `.ts` files?
**Answer:** When there should be no build step, for example in a small library, in scripts or configuration files, or as a trial before the real migration.
:::

:::question Q5. What does a ratchet in CI do?
**Answer:** It stores the current number of problems and fails when it grows. The project can only get better.
:::

:::question Q6. The compiler reports an error in old code that works in production. What do you do?
**Answer:** Find out whether there is an input that breaks it. Often there is a rare bug. If so, record it and fix it separately. If not, make the type more precise.
:::

:::exercise Find the conversion order
Write a function which takes a map of imports and returns the files in an order in which each file comes after everything it imports.

**Solution**

```ts
type Graph = Record<string, readonly string[]>;

function conversionOrder(graph: Graph): string[] {
  const done = new Set<string>();
  const active = new Set<string>();
  function visit(file: string) {
    if (done.has(file)) return;
    if (active.has(file)) throw new Error(`Circular import at ${file}`);
    active.add(file);
    for (const dependency of graph[file] ?? []) visit(dependency);
    active.delete(file);
    done.add(file);
  }
  Object.keys(graph).forEach(visit);
  return [...done];
}

console.log(conversionOrder({
  "App.jsx": ["Cart.jsx", "useUser.js"],
  "Cart.jsx": ["format.js"],
  "useUser.js": ["api.js"],
  "api.js": ["format.js"],
  "format.js": [],
}));
```

```text
[ 'format.js', 'Cart.jsx', 'api.js', 'useUser.js', 'App.jsx' ]
```

This is a topological sort. The first entry is the best first file.
:::

:::exercise Write the rules for your team
Write five short rules for a migration that will run next to normal work.

**Solution**

1. New files are `.ts` or `.tsx`.
2. If you change more than 20 lines of a `.js` file, convert it first, in its own commit.
3. No new `any`. Use `unknown`, or `@ts-expect-error` with a reason.
4. A conversion does not change behaviour.
5. `tsc --noEmit` must be green before merging.

Rules that fit on a card are followed. A ten-page guide is not.
:::

:::exercise Estimate the effort
You have 300 files. Ten sample files took 250 minutes in total. Two people have four hours a week each. Write the estimate as a function.

**Solution**

```ts
type Sample = { files: number; minutes: number };
type Team = { people: number; hoursPerWeek: number };

function estimateWeeks(files: number, sample: Sample, team: Team, reserve = 1.3): number {
  const hours = (files * (sample.minutes / sample.files) * reserve) / 60;
  return Math.ceil(hours / (team.people * team.hoursPerWeek));
}
console.log(estimateWeeks(300, { files: 10, minutes: 250 }, { people: 2, hoursPerWeek: 4 }));
```

```text
21
```

Pick the ten samples from all layers and not only the easy helpers. The reserve covers the bugs you will find.
:::

:::remember
- JavaScript and TypeScript live together, so migrate file by file.
- Start with the leaves and the domain types. The entry point comes last.
- Separate conversion from refactoring, and rename in its own commit.
- New files are TypeScript, CI runs `tsc`, and a ratchet prevents sliding back.
- `unknown` and `@ts-expect-error` are better placeholders than `any`.
:::
