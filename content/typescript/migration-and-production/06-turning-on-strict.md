# React from JavaScript to TypeScript 3: Turning On Strict

:::goals
- Turn on strict options one at a time in a large project
- Fix the typical errors of `noImplicitAny` and `strictNullChecks`
- Work through hundreds of errors in a sensible order
- Replace `any` and unnecessary assertions
- Reach `noUncheckedIndexedAccess` and beyond
:::

:::eli10 Tidying a messy room
You do not tidy everything at once. First you pick up all the clothes. Then all the books. After each step the room is a bit better, and you make a rule: no more clothes on the floor.
:::

If you converted with `strict: true` from the beginning, you can skim this chapter. If you started loosely, this is how to finish.

## One option at a time

Since TypeScript 6, `strict` is on by default. A loose project says so explicitly and then turns on one family member after the other:

```json
{
  "compilerOptions": {
    "strict": false,
    "noImplicitAny": true,
    "strictBindCallApply": true,
    "useUnknownInCatchVariables": true,
    "strictNullChecks": false
  }
}
```

A good order, from cheap to expensive:

| Step | Option | Typical effort |
|---|---|---|
| 1 | `noImplicitThis`, `strictBindCallApply`, `strictBuiltinIteratorReturn` | Minutes |
| 2 | `useUnknownInCatchVariables` | An hour |
| 3 | `noImplicitAny` | Days |
| 4 | `strictNullChecks` | The big one |
| 5 | `strictFunctionTypes`, `strictPropertyInitialization` | Hours |
| 6 | Replace all of them by `"strict": true` | One line |
| 7 | `noUncheckedIndexedAccess` | Days, optional |

Count the errors before you decide:

```bash
npx tsc --noEmit --strictNullChecks | grep -c "error TS"
npx tsc --noEmit --strictNullChecks | grep "error TS" | sed -E 's/\(.*//' | sort | uniq -c | sort -rn | head
```

The second line shows the files with the most errors. Often one badly typed helper causes a third of them.

## How to do it without a freeze

Three ways, from simple to thorough:

1. **Everything in one go**, for fewer than about 200 errors.
2. **Suppress and pay back.** Turn the option on, put `// @ts-expect-error TODO strict` above each error with a script, and forbid new ones. When code is fixed, TypeScript itself reports the comments that are no longer needed.
3. **By folder.** A second configuration checks the finished folders strictly.

```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": { "strict": true },
  "include": ["src/utils", "src/api", "src/hooks"]
}
```

Run `tsc --noEmit -p tsconfig.strict.json` in CI, and add folders to the list. Note that imported files are checked as well, even outside the listed folders. So here, too, begin with the leaves.

## `noImplicitAny`

```ts
// Error: Parameter 'w' implicitly has an 'any' type.
const area = (w, h) => w * h;

const handlers = { onSave: (id: number) => id };
function call(name: string) {
  // Error: Element implicitly has an 'any' type because expression of type 'string' can't
  //        be used to index type '{ onSave: (id: number) => number; }'.
  return handlers[name];
}
console.log(area(2, 3), call("onSave"));
```

| Situation | Fix |
|---|---|
| Parameters | Write the type; look at the callers |
| An extracted event handler | `(e: ChangeEvent<HTMLInputElement>)` |
| `obj[key]` with a `string` key | `key: keyof typeof obj`, or `Record<string, T>` |
| A module without types | `@types/…`, or `declare module "x"` in a `.d.ts` file |
| `let x;` assigned later | Often fine, as TypeScript follows the assignments |

## `strictNullChecks`

:::eli10 The empty box
Without this option, every box might be empty, and nobody tells you. With it, a box that might be empty has a sticker "may be empty". You will find many stickers. Each one was always true.
:::

This option finds the most real bugs. You need five standard answers:

```ts
type User = { name: string; manager?: { name: string; phone: string | null } };
const users: User[] = [{ name: "Ana" }, { name: "Bo", manager: { name: "Cy", phone: null } }];

// 1. a default
const phone = (u: User) => u.manager?.phone ?? "no phone";

// 2. an early return
function call(u: User) {
  if (!u.manager?.phone) return "cannot call";
  return `calling ${u.manager.phone}`;
}

// 3. throw when it would be a bug
function mustFind(name: string): User {
  const user = users.find((u) => u.name === name);
  if (!user) throw new Error(`No user called ${name}`);
  return user;
}

// 4. remove empty values from a list
const managers = users.map((u) => u.manager).filter((m) => m !== undefined);
//    ^? const managers: {
//           name: string;
//           phone: string | null;
//       }[]

// 5. fix the source: the type was wrong, the value can never be null
type Loaded = Required<Pick<User, "manager">>;
const loaded: Loaded = { manager: { name: "Cy", phone: "123" } };

console.log(phone(users[1]), "|", call(users[0]), "|", mustFind("Bo").name, managers.length, loaded.manager.phone);
```

```text
no phone | cannot call | Bo 1 123
```

Number 5 is the most important. If you write `user!.manager!` in twenty places, then the type is wrong, not the twenty places. **Fix the type where the value is created**, and the errors disappear everywhere.

:::warning Do not answer with `!`
`!` says "trust me" and removes the check without replacing it. Search for `!.` after your migration, and count it like `any`.
:::

### In React

| Error | Answer |
|---|---|
| `user` is possibly `null` in a page behind the login | A hook `useUser()` that throws, instead of a check in each component |
| `useParams().id` is `string \| undefined` | Check once at the top of the page |
| `data` is possibly `undefined` | Handle `isPending` and `isError` first |
| `ref.current` is possibly `null` | `?.` |
| `items.find(…)` | Return early with "not found" |

## `strictPropertyInitialization`

```ts
class Report {
  // Error: Property 'title' has no initializer and is not definitely assigned in the
  //        constructor.
  title: string;
  rows: string[] = [];           // give it a value
  author?: string;               // or admit that it may be missing
  constructor(readonly id: number) {}
}
console.log(new Report(1).rows.length);
```

`title!: string` is only right if a framework fills the field, as some dependency injection or database tools do.

## Getting rid of `any`

`strict` only forbids the *implicit* `any`. Written ones remain, and they spread:

```ts
const config: any = { retries: 3 };
const retries = config.retires;   // a typo: undefined
const next = retries + 1;         // any
console.log(next);                // NaN
```

```text
NaN
```

| Instead of | Write |
|---|---|
| `data: any` from outside | `unknown` plus a check or a schema |
| `(...args: any[]) => any` | A generic: `<A extends unknown[], R>(fn: (...args: A) => R)` |
| `obj: any` for "some object" | `Record<string, unknown>` or `object` |
| `as any` to reach a missing property | Extend the type, or module augmentation |
| `any` in a type parameter, `Promise<any>` | The real type, or `unknown` |
| `// eslint-disable-next-line … any` | `@ts-expect-error` with a reason |

`typescript-eslint` finds not only written ones but also the places to which `any` spreads: the rules `no-explicit-any`, `no-unsafe-assignment`, `no-unsafe-member-access` and `no-unsafe-return`.

## Beyond strict

`noUncheckedIndexedAccess` is the next most useful option. The typical answers:

```ts
// @noUncheckedIndexedAccess: true
const scores = [7, 9, 4];

const [first = 0] = scores;                       // a default while destructuring
const last = scores.at(-1) ?? 0;                  // the same with at()
for (const [i, s] of scores.entries()) if (s > 8) console.log(i, s); // no index access at all

function max(list: readonly [number, ...number[]]) { // a type for "at least one"
  return list.reduce((a, b) => Math.max(a, b));
}
const atLeastOne = <T>(list: T[]): list is [T, ...T[]] => list.length > 0;
console.log(first, last, atLeastOne(scores) ? max(scores) : "empty");
```

```text
1 9
7 4 9
```

## Are we done?

- `"strict": true`, and no single `strict…` options left
- `allowJs` removed, and no `.js` files in `src`
- No `TODO strict`
- `any` and `!` near zero, and forbidden by ESLint
- `tsc --noEmit` and ESLint with type information in CI
- `prop-types` and `@babel/preset-flow` uninstalled

## Practice

:::question Q1. Which strict option finds the most bugs, and why?
**Answer:** `strictNullChecks`. Reading a property of `null` or `undefined` is the most common runtime error in JavaScript, and this option makes each possible place visible.
:::

:::question Q2. Why use `@ts-expect-error` and not `@ts-ignore` for the interim?
**Answer:** TypeScript reports unused `@ts-expect-error` comments. So you notice when an error has been fixed, and the list becomes shorter by itself.
:::

:::question Q3. You write `order!.customer!.name` in many places. What is really wrong?
**Answer:** The type is too loose for these places. Create a type for a loaded order in which `customer` is required, and check once where the data arrives.
:::

:::question Q4. Does `strict: true` forbid `any`?
**Answer:** Only the implicit one. Written `any` is allowed. Use `typescript-eslint` to report it.
:::

:::question Q5. Why do errors in one helper file deserve attention first?
**Answer:** Types flow upwards. One helper that returns `any` or `T | null` causes errors in each file that uses it.
:::

:::question Q6. What is the simplest answer to `list[0]` being possibly `undefined`?
**Answer:** A default (`const [first = 0] = list`), a `for…of` loop without an index, or an early return for an empty list.
:::

:::exercise Make it strict
Fix this function without `!`, `any` or `as`.

```ts nocheck norun
function getCity(user) {
  const primary = user.addresses.find((a) => a.primary);
  return primary.city.toUpperCase();
}
```

**Solution**

```ts
type Address = { city: string; primary: boolean };
type User = { addresses?: Address[] };

function getCity(user: User): string | undefined {
  return user.addresses?.find((a) => a.primary)?.city.toUpperCase();
}
console.log(getCity({ addresses: [{ city: "Oslo", primary: true }] }), getCity({}));
```

```text
OSLO undefined
```

The return type passes the question "what if there is none?" on to the caller, who knows what to display.
:::

:::exercise Remove any from a cache
```ts nocheck norun
const cache: any = {};
function memo(fn: any) {
  return (arg: any) => (cache[arg] ??= fn(arg));
}
```

**Solution**

```ts
function memo<A extends string | number, R>(fn: (arg: A) => R): (arg: A) => R {
  const cache = new Map<A, R>();
  return (arg) => {
    const hit = cache.get(arg);
    if (hit !== undefined || cache.has(arg)) return hit as R;
    const result = fn(arg);
    cache.set(arg, result);
    return result;
  };
}
let calls = 0;
const square = memo((n: number) => (calls++, n * n));
console.log(square(4), square(4), calls);
```

```text
16 16 1
```

While typing it, two bugs came to light. All functions shared one cache, so `memo(double)` and `memo(square)` would return each other's results. And because `??=` treats `null` and `undefined` as missing, such results were computed again on every call. A `Map` per function solves both.
:::

:::exercise Write a suppression script
Given the output of `tsc`, produce for each file the list of lines that need a `// @ts-expect-error` comment.

**Solution**

```ts
function linesToSuppress(output: string): Map<string, number[]> {
  const result = new Map<string, Set<number>>();
  for (const m of output.matchAll(/^(.+?)\((\d+),\d+\): error TS\d+/gm)) {
    const [, file = "", line = ""] = m;
    const lines = result.get(file) ?? new Set<number>();
    result.set(file, lines.add(Number(line)));
  }
  // from bottom to top, so that inserting a line does not move the others
  return new Map([...result].map(([f, l]) => [f, [...l].sort((a, b) => b - a)]));
}

console.log(linesToSuppress(`src/a.ts(3,5): error TS2532: Object is possibly 'undefined'.
src/a.ts(3,9): error TS2532: Object is possibly 'undefined'.
src/a.ts(10,1): error TS7006: Parameter 'x' implicitly has an 'any' type.
src/b.tsx(7,2): error TS2322: Type 'null' is not assignable.`));
```

```text
Map(2) { 'src/a.ts' => [ 10, 3 ], 'src/b.tsx' => [ 7 ] }
```

A `Set` avoids two comments for one line. In JSX, the comment must be written as `{/* @ts-expect-error */}`.
:::

:::remember
- Turn on one option at a time, and end with a single `"strict": true`.
- Sort the errors by file. Repair helpers first.
- Null errors: default, early return, throw, filter, or fix the type at its source.
- `!` and `any` only hide problems. Count them and let ESLint forbid them.
- `noUncheckedIndexedAccess` is the best next step.
:::
