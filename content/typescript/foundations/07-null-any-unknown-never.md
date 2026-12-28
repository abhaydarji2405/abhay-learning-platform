# Null Safety, any, unknown and never

:::goals
- Handle `null` and `undefined` with `?.`, `??` and narrowing
- Explain why `any` is contagious and how to keep it out
- Use `unknown` for values you have not checked yet
- Understand `never` and where it appears
- Use assertions (`as`, `!`) only when you know more than the compiler
- Choose between `@ts-expect-error` and `@ts-ignore`
:::

## Null safety

:::eli10 Checking the chair before sitting down
Before you sit, you glance: is the chair there? If somebody moved it, you fall. Most crashes in JavaScript are someone
sitting on a chair that was not there. With `strict` on, TypeScript reminds you to look every time a chair might be
missing.
:::

`null` and `undefined` are separate types. A `string` is never `null` unless you say so:

```ts norun
const users = [{ name: "Ana", email: "ana@example.com" }, { name: "Bo" }];

const cy = users.find((u) => u.name === "Cy");
//    ^? const cy: {
//           name: string;
//           email: string;
//       } | {
//           name: string;
//           email?: undefined;
//       } | undefined
// Error: 'cy' is possibly 'undefined'.
console.log(cy.name);
```

`find` may find nothing, so its result includes `undefined`. Here are the tools for dealing with it:

```ts
type Address = { city: string; zip?: string };
type Person = { name: string; address?: Address | null };

const ana: Person = { name: "Ana", address: { city: "Pune" } };
const bo: Person = { name: "Bo" };

console.log(ana.address?.city, bo.address?.city);    // ?. stops at null or undefined
console.log(bo.address?.city ?? "no address");       // ?? gives a fallback
console.log(ana.address?.zip?.padStart(6, "0"));     // chains stay short

let cache: string | undefined;
cache ??= "computed once";                           // assign only if missing
console.log(cache);
```

```text
Pune undefined
no address
undefined
computed once
```

:::tip null or undefined?
JavaScript gives you `undefined` for things that are absent (missing property, no return value). Many teams use
`undefined` everywhere and keep `null` for "deliberately empty", often because a JSON API or a database uses it. Either
choice is fine; mixing them without a rule is not.
:::

## `any`: the off switch

:::eli10 A blindfold for the helper
`any` puts a blindfold on your helper. They cannot complain, but they also cannot warn you. And everyone who holds
hands with the blindfolded helper gets a blindfold too.
:::

```ts norun
const data: any = { name: "Ana" };
const upper = data.nmae.toUppercase; // three mistakes and no errors
//    ^? const upper: any
```

Everything you touch on an `any` is `any` as well. It **spreads** through assignments, return values and function
results, and turns checking off wherever it goes. Common sources:

| Source of `any` | What to do |
|---|---|
| `JSON.parse(...)`, `response.json()` | Store it in an `unknown` variable, then validate |
| Parameters without a type | `strict` reports them |
| A package without types | Install `@types/…` or write a small declaration |
| `catch (e)` in old settings | `strict` makes it `unknown` |
| `as any` to silence an error | Read the error first; there is nearly always a better fix |

:::concept any breaks both rules at once
Most types have an order: a `Dog` fits into `Animal`, not the other way round. `any` fits into everything **and**
everything fits into it. It is a hole in the type system, made on purpose so that JavaScript code could be moved over
step by step.
:::

## `unknown`: the safe version

:::eli10 A sealed box
`any` says "do whatever you like with the box". `unknown` says "there is something in the box; open it and look before
you use it".
:::

```ts
const raw: unknown = JSON.parse('{"name":"Ana","age":31}');

// Error: 'raw' is of type 'unknown'.
console.log(raw.name);

if (
  typeof raw === "object" && raw !== null &&
  "name" in raw && typeof raw.name === "string"
) {
  console.log(raw.name.toUpperCase());
}
```

You can put anything **into** an `unknown`, but you can take nothing **out** without checking. Use it for:

- the result of parsing or fetching
- values caught in `catch`
- parameters of functions that really accept anything, such as a logger

```ts
function toText(value: unknown): string {
  return typeof value === "string" ? value : (JSON.stringify(value) ?? String(value));
}
console.log(toText("hi"), toText({ a: 1 }), toText(undefined));
```

```text
hi {"a":1} undefined
```

## `never`: nothing fits here

:::eli10 A door painted on a wall
A painted door looks like a door, but nobody can ever walk through it. `never` is the type of things that cannot happen.
:::

`never` is the empty type: no value has it. You will meet it in three places.

**1. Functions that do not come back:**

```ts
function fail(message: string): never {
  throw new Error(message);
}

function port(value: string | undefined): number {
  const text = value ?? fail("PORT is missing");
  //    ^? const text: string
  return Number(text);
}
console.log(port("3000"));
```

```text
3000
```

Because `fail` never returns, `string | never` is just `string`. The union drops it.

**2. When narrowing has used up all the options.** This lets you prove that you handled every case, a trick the next
chapters use heavily.

**3. As a sign that something is impossible.** If a hover shows `never` where you expected data, you have asked for a
combination that cannot exist:

```ts
type Impossible = string & number;
//   ^? type Impossible = never
```

| Type | What fits into it | What you can do with it |
|---|---|---|
| `any` | Everything | Everything, unchecked |
| `unknown` | Everything | Nothing until you narrow |
| `never` | Nothing | Everything (but you will never have one) |

## Assertions: `as` and `!`

:::eli10 "Trust me, I'm the doctor"
Sometimes you really do know better than the helper. You may say "trust me". But if you are wrong, nobody will warn you,
and it will be your fault.
:::

```ts norun
const canvas = document.querySelector("#game") as HTMLCanvasElement; // you know the tag
const root = document.getElementById("root")!;                       // you know it exists
```

- `value as Type` tells the compiler to treat the value as another related type.
- `value!` removes `null` and `undefined`.

Neither does anything at runtime. If `#root` is missing, `root!` is still `null` and the crash comes later, far from the
cause. A check costs one line and gives a clear message:

```ts norun
const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root element");
root.append("ready");
```

TypeScript blocks assertions that are plainly wrong:

```ts
const n = 5;
// Error: Conversion of type 'number' to type 'string' may be a mistake because neither
//        type sufficiently overlaps with the other. If this was intentional, convert the
//        expression to 'unknown' first.
const s = n as string;
```

You can force it with `as unknown as string`. When you see that double assertion in a code review, ask why.

:::tip Better than `as`
Before writing `as`, try: an annotation (`const x: T = …`), `satisfies`, a type guard, or a type parameter such as
`querySelector<HTMLCanvasElement>("#game")`. Annotations are checked. Assertions are trusted.
:::

## Silencing an error on purpose

```ts
// @ts-expect-error: testing that a wrong call is rejected
Math.max("1");
```

- `// @ts-expect-error` hides the error on the next line, and **becomes an error itself** when there is nothing left to
  hide. It cleans up after itself.
- `// @ts-ignore` hides the error forever, even after it was fixed.

Always use the first, and add the reason.

## Practice

:::question Q1. What is the difference between `any` and `unknown`?
**Answer:** Both accept every value. `any` then lets you do anything unchecked, and spreads. `unknown` lets you do nothing
until you narrow it. Use `unknown` for values you have not checked.
:::

:::question Q2. What is the type of `a?.b?.c` if `c` is a `number`?
**Answer:** `number | undefined`. If any link in the chain is `null` or `undefined`, the whole expression gives
`undefined`.
:::

:::question Q3. Why is `user!.name` risky?
**Answer:** `!` only removes `null` and `undefined` from the *type*. If `user` is missing at runtime, the code still crashes,
and you turned off the warning that would have told you.
:::

:::question Q4. What does this return?
```ts nocheck norun
const port = Number(process.env.PORT) ?? 3000;
```
**Answer:** `NaN` when `PORT` is not set, never 3000. `Number(undefined)` is `NaN`, which is not `null` or `undefined`, so
`??` keeps it. Put the fallback inside: `Number(process.env.PORT ?? 3000)`.
:::

:::question Q5. A function has return type `never`. Name two ways its body can satisfy that.
**Answer:** It always throws an error, or it loops forever. In both cases no caller ever gets a value back.
:::

:::question Q6. Why prefer `@ts-expect-error` over `@ts-ignore`?
**Answer:** When the underlying problem goes away, `@ts-expect-error` reports "Unused directive", so you remove it.
`@ts-ignore` stays silent and may later hide a completely different error on that line.
:::

:::exercise Read a config safely
Write `readPort(json: string)` that returns the `port` number from a JSON text, or `3000` if it is missing or not a
number. Do not use `any` or `as`.

**Solution**

```ts
function readPort(json: string): number {
  const config: unknown = JSON.parse(json);
  if (
    typeof config === "object" && config !== null &&
    "port" in config && typeof config.port === "number"
  ) {
    return config.port;
  }
  return 3000;
}
console.log(readPort('{"port":8080}'), readPort('{"port":"x"}'), readPort("null"));
```

```text
8080 3000 3000
```

`config: unknown` stops the `any` from `JSON.parse` at the door. Every later use must be proven.
:::

:::exercise Remove the assertions
Rewrite this so that it cannot crash and uses neither `!` nor `as`.

```ts nocheck norun
function initials(user?: { first?: string; last?: string }) {
  return (user!.first![0] + user!.last![0]) as string;
}
```

**Solution**

```ts
function initials(user?: { first?: string; last?: string }): string {
  const letters = [user?.first?.at(0), user?.last?.at(0)];
  return letters.filter((l) => l !== undefined).join("").toUpperCase() || "?";
}
console.log(initials({ first: "ana", last: "dar" }), initials({ first: "bo" }), initials());
```

```text
AD B ?
```

Optional chaining turns "crash" into "undefined", and the filter removes the gaps with a correct type.
:::

:::exercise An `assertDefined` helper
Write a helper that throws a readable error when a value is missing and otherwise returns it without `null` or
`undefined` in the type.

**Solution**

```ts
function assertDefined<T>(value: T, name: string): NonNullable<T> {
  if (value === null || value === undefined) throw new Error(`${name} is missing`);
  return value;
}

const env: Record<string, string | undefined> = { HOST: "localhost" };
const host = assertDefined(env.HOST, "HOST");
//    ^? const host: string
console.log(host.toUpperCase());
```

```text
LOCALHOST
```

This is a safe replacement for `!`: the same convenience, plus a clear failure in the right place. `<T>` is a generic, and
you will meet it properly in a few chapters.
:::

:::remember
- With `strict`, `null` and `undefined` must be handled before you use a value.
- `?.` stops, `??` falls back, `??=` fills in.
- `any` turns checking off and spreads. `unknown` accepts everything and forces a check.
- `never` is the type of what cannot happen.
- `as` and `!` are unchecked promises. Prefer annotations, guards and early errors.
- Use `@ts-expect-error` with a reason, never `@ts-ignore`.
:::
