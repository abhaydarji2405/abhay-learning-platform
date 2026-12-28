# Branded Types, Guards and Assertion Functions

:::goals
- Keep values with the same shape apart by using branded types
- Create branded values only through a validating function
- Write type guards, assertion functions and `asserts` conditions
- Parse, don't validate: turn a check into a type
- Build a small validation library with inferred types
:::

## When the shape is not enough

:::eli10 Two glasses of clear liquid
One glass holds water and the other holds vinegar. They look the same. If you drink the wrong one, you will be sorry. So you put a sticker on the vinegar. The liquid does not change; the sticker tells you what it is.
:::

Structural typing sees no difference between two strings:

```ts
function transfer(from: string, to: string, cents: number) {
  return `${cents} from ${from} to ${to}`;
}
const userId = "u-1";
const accountId = "acc-9";
console.log(transfer(userId, accountId, 500)); // compiles, but a user id is not an account
```

```text
500 from u-1 to acc-9
```

A **branded type** adds a sticker that exists only for the compiler:

```ts
declare const brand: unique symbol;
type Brand<T, Name extends string> = T & { readonly [brand]: Name };

type UserId = Brand<string, "UserId">;
type AccountId = Brand<string, "AccountId">;

const userId = "u-1" as UserId;
const accountId = "acc-9" as AccountId;

function close(account: AccountId): string {
  return `closed ${account.toUpperCase()}`; // still a normal string
}
console.log(close(accountId));
// Error: Argument of type 'UserId' is not assignable to parameter of type 'AccountId'.
close(userId);
// Error: Argument of type 'string' is not assignable to parameter of type 'AccountId'.
close("acc-9");
```

```text
closed ACC-9
```

At runtime a `UserId` is just a string: no wrapper, no cost. You can use it wherever a string is wanted, but not the other way round.

## Parse, don't validate

:::eli10 The stamp in your passport
The officer checks your papers once and puts a stamp in your passport. After that, nobody inside the country asks for your papers again. They look at the stamp.
:::

A brand becomes really valuable when the **only** way to get one is through a check:

```ts
declare const brand: unique symbol;
type Brand<T, Name extends string> = T & { readonly [brand]: Name };

type Email = Brand<string, "Email">;
type Cents = Brand<number, "Cents">;

function parseEmail(text: string): Email {
  const clean = text.trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(clean)) throw new Error(`Not an email: ${text}`);
  return clean as Email; // the only place with `as Email` in the whole code base
}
const cents = (n: number): Cents => {
  if (!Number.isSafeInteger(n)) throw new Error("Cents must be whole");
  return n as Cents;
};

function sendInvoice(to: Email, amount: Cents) {
  console.log(`invoice of ${(amount / 100).toFixed(2)} to ${to}`);
}
sendInvoice(parseEmail(" Ana@Example.com "), cents(1999));
// Error: Argument of type 'string' is not assignable to parameter of type 'Email'.
sendInvoice("ana@example.com", 19.99);
```

```text
invoice of 19.99 to ana@example.com
invoice of 0.20 to ana@example.com
```

`sendInvoice` does not check its input again, because the type proves that somebody did. A function that returns `boolean` (validate) throws that knowledge away; a function that returns `Email` (parse) keeps it.

Good candidates for a brand: ids of different tables, money, units (metres and feet), sanitised HTML, absolute URLs, validated dates. Do not brand everything. Brand the things that hurt when they are mixed up.

## Type guards, revisited

You know `value is T`. Three details matter in practice:

```ts
type Circle = { kind: "circle"; r: number };
type Square = { kind: "square"; side: number };
type Shape = Circle | Square;

const isCircle = (s: Shape): s is Circle => s.kind === "circle";

function show(s: Shape) {
  if (isCircle(s)) return s.r;
  return s.side; // the else branch excludes Circle
}
const shapes: Shape[] = [{ kind: "circle", r: 1 }, { kind: "square", side: 2 }];
const circles = shapes.filter(isCircle);
//    ^? const circles: Circle[]
const allCircles = shapes.every(isCircle); // also narrows `shapes` itself inside an `if`
console.log(show(shapes[1]), circles.length, allCircles);

const isKind = <K extends Shape["kind"]>(kind: K) =>
  (s: Shape): s is Extract<Shape, { kind: K }> => s.kind === kind;
console.log(shapes.find(isKind("square"))?.side);
```

```text
2 1 false
2
```

1. A guard works in **both** directions: when it returns `false`, the type is excluded. If your guard returns `false` for some real circles, the else branch is wrong.
2. Guards work with `filter`, `find` and `every`.
3. A function can **return** a guard, as `isKind` does.

## Assertion functions

:::eli10 The lifeguard who closes the pool
A guard answers "yes" or "no" and you decide. An assertion function is stricter: if the answer is no, it blows the whistle and everything stops. If you are still swimming, everything is fine.
:::

```ts
function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function assertIsString(value: unknown): asserts value is string {
  assert(typeof value === "string", `Expected text, got ${typeof value}`);
}

function greet(name: unknown, times?: number) {
  assertIsString(name);
  assert(times !== undefined, "times is required");
  // from here on: name is a string and times is a number
  return `${name.toUpperCase()}! `.repeat(times).trim();
}
console.log(greet("hi", 2));
try {
  greet(42);
} catch (e) {
  console.log((e as Error).message);
}
```

```text
HI! HI!
Expected text, got number
```

- `asserts value is T`: if the function returns, `value` is a `T`.
- `asserts condition`: if the function returns, the condition was true, and the compiler narrows accordingly.

:::warning They need an explicit type
Assertion functions must be declared with a visible type. As a `const` arrow without an annotation, calling it gives "Assertions require every name in the call target to be declared with an explicit type annotation". Use a `function` declaration.
:::

| | Guard (`is`) | Assertion (`asserts`) | Parser |
|---|---|---|---|
| On failure | Returns `false` | Throws | Throws or returns an error |
| Result | Narrows in `if` | Narrows from here on | A **new**, typed value |
| Use when | Both cases are normal | Failure is a bug | Data comes from outside |

## A tiny validation library

:::eli10 Building with bricks
One brick checks for text, another for numbers. Put them together and you can check a whole form. And because each brick knows what it checks, the finished thing knows its own type.
:::

This is the idea behind Zod, Valibot and ArkType, in about 30 lines:

```ts
type Parser<T> = (value: unknown, path?: string) => T;
type Infer<P> = P extends Parser<infer T> ? T : never;

const fail = (path: string, expected: string): never => {
  throw new Error(`${path || "value"}: expected ${expected}`);
};
const string: Parser<string> = (v, p = "") => (typeof v === "string" ? v : fail(p, "string"));
const number: Parser<number> = (v, p = "") => (typeof v === "number" ? v : fail(p, "number"));
const optional =
  <T>(inner: Parser<T>): Parser<T | undefined> =>
  (v, p) => (v === undefined ? undefined : inner(v, p));
const array =
  <T>(item: Parser<T>): Parser<T[]> =>
  (v, p = "") => (Array.isArray(v) ? v.map((x, i) => item(x, `${p}[${i}]`)) : fail(p, "array"));
const object =
  <S extends Record<string, Parser<unknown>>>(shape: S): Parser<{ [K in keyof S]: Infer<S[K]> }> =>
  (v, p = "") => {
    if (typeof v !== "object" || v === null) return fail(p, "object");
    const source = v as Record<string, unknown>;
    const pairs = Object.entries(shape).map(([key, parse]) => {
      return [key, parse(source[key], p ? `${p}.${key}` : key)];
    });
    return Object.fromEntries(pairs) as { [K in keyof S]: Infer<S[K]> };
  };

const course = object({
  title: string,
  lessons: array(object({ name: string, minutes: number })),
  note: optional(string),
});
type Course = Infer<typeof course>;
//   ^? type Course = {
//          title: string;
//          lessons: {
//              name: string;
//              minutes: number;
//          }[];
//          note: string | undefined;
//      }

const good = course(JSON.parse('{"title":"TS","lessons":[{"name":"Intro","minutes":5}]}'));
console.log(good.lessons[0].minutes + 1);
try {
  course(JSON.parse('{"title":"TS","lessons":[{"name":"Intro","minutes":"5"}]}'));
} catch (e) {
  console.log((e as Error).message);
}
```

```text
6
lessons[0].minutes: expected number
```

You write the runtime check once, and the static type is derived from it. The two can never disagree. In real projects use a library; now you know what it does.

## Practice

:::question Q1. What does a brand cost at runtime?
**Answer:** Nothing. The brand property exists only in the type. The value is still an ordinary string or number.
:::

:::question Q2. Why should `as Email` appear in only one place?
**Answer:** Every assertion can be wrong. If only the parser creates an `Email`, the type proves that the check ran. A second `as Email` elsewhere destroys the guarantee.
:::

:::question Q3. What is the difference between `asserts x is T` and `x is T`?
**Answer:** The first throws when the check fails and narrows all following code. The second returns a boolean and narrows only inside the branches of an `if`.
:::

:::question Q4. A guard `isAdult(p): p is Adult` returns `false` for adults without an ID card. What goes wrong?
**Answer:** In the else branch the compiler concludes "not an Adult", which is false for some people. A guard must return `true` for **all** members of the type.
:::

:::question Q5. Can you add two `Cents` values and get `Cents`?
**Answer:** Not directly. `a + b` is a plain `number`, because arithmetic loses the brand. Write a small `add(a, b): Cents` function, which is also a good place to check the result.
:::

:::question Q6. "Parse, don't validate" in one sentence?
**Answer:** Do not just check data and return yes or no; return a new value whose type proves that it was checked.
:::

:::exercise Metres and feet
Brand two units, write a converter and a `sumMeters` function that cannot receive feet.

**Solution**

```ts
declare const unit: unique symbol;
type Meters = number & { readonly [unit]: "m" };
type Feet = number & { readonly [unit]: "ft" };

const meters = (n: number) => n as Meters;
const feet = (n: number) => n as Feet;
const toMeters = (f: Feet) => meters(f * 0.3048);
const sumMeters = (...all: Meters[]) => meters(all.reduce((a, b) => a + b, 0));

console.log(sumMeters(meters(1), toMeters(feet(10))).toFixed(3));
// Error: Argument of type 'Feet' is not assignable to parameter of type 'Meters'.
sumMeters(meters(1), feet(10));
```

```text
4.048
```

A famous spacecraft was lost because one program used pounds and another newtons. A brand turns that into a compile error.
:::

:::exercise assertNever with a message, and assertDefined
Write `assertDefined(value, name)` as an assertion function and use it to read two environment variables.

**Solution**

```ts
function assertDefined<T>(value: T, name: string): asserts value is NonNullable<T> {
  if (value === null || value === undefined) throw new Error(`Missing ${name}`);
}

const env: { HOST?: string; PORT?: string } = { HOST: "localhost" };
const { HOST, PORT } = env;
assertDefined(HOST, "HOST");
console.log(HOST.toUpperCase());
try {
  assertDefined(PORT, "PORT");
  console.log(PORT.length);
} catch (e) {
  console.log((e as Error).message);
}
```

```text
LOCALHOST
Missing PORT
```

Compare it with the version that returns the value: here you keep using the same variable.
:::

:::exercise Add a `union` parser
Extend the tiny library with `literal(value)` and `union(a, b)`, so that `union(literal("a"), literal("b"))` infers `"a" | "b"`.

**Solution**

```ts
type Parser<T> = (value: unknown) => T;
type Infer<P> = P extends Parser<infer T> ? T : never;

const literal =
  <const L extends string | number | boolean>(expected: L): Parser<L> =>
  (v) => {
    if (v !== expected) throw new Error(`expected ${expected}`);
    return expected;
  };
const union =
  <A, B>(a: Parser<A>, b: Parser<B>): Parser<A | B> =>
  (v) => {
    try {
      return a(v);
    } catch {
      return b(v);
    }
  };

const size = union(literal("small"), literal("large"));
type Size = Infer<typeof size>;
//   ^? type Size = "small" | "large"
console.log(size("large"));
```

```text
large
```

`const L` keeps the literal type, and `A | B` joins the two results.
:::

:::remember
- Brands keep same-shaped values apart, at no runtime cost.
- Create branded values in one checked place only.
- `is` guards must be right in both directions; `asserts` functions throw.
- Assertion functions need an explicit declaration.
- Parse outside data into a new typed value. Derive the type from the parser.
:::
