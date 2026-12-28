# Functions

:::goals
- Type parameters, return values, optional, default and rest parameters
- Describe a function as a type, and pass callbacks safely
- Explain contextual typing: why callbacks usually need no annotations
- Know what `void` really means and how it differs from `undefined`
- Use overloads when the return type depends on the arguments
- Decide when to write return types
:::

## Parameters and return values

:::eli10 A vending machine
A vending machine says: "I take coins, I give drinks." You know what to put in and what comes out without
opening the machine. A function's types are the sign on the front.
:::

```ts
function area(width: number, height: number): number {
  return width * height;
}

const perimeter = (width: number, height: number): number => 2 * (width + height);

console.log(area(3, 4), perimeter(3, 4));
// Error: Expected 2 arguments, but got 3.
area(3, 4, 5);
```

```text
12 14
```

Parameters **must** be annotated. The compiler cannot see every future caller, so it refuses to guess:

```ts
// Error: Parameter 'n' implicitly has an 'any' type.
function double(n) {
  return n * 2;
}
console.log(double(4));
```

```text
8
```

This rule is called `noImplicitAny` and it is part of `strict`.

### Should you write the return type?

The compiler can infer it. Writing it anyway moves errors to the right place:

```ts
type User = { id: number; name: string };

function findUser(users: User[], id: number): User {
  // Error: Type 'User | undefined' is not assignable to type 'User'.
  return users.find((u) => u.id === id);
}
```

Without `: User`, this function would compile, silently return `User | undefined`, and the error would appear
in some other file that uses it. A good rule: **write return types on exported functions**, and let small
local helpers infer. Fast tools and large projects benefit too, as the performance chapter explains.

## Optional, default and rest parameters

:::eli10 Ordering a sandwich
"One cheese sandwich" is enough. You may add "with pickles". If you say nothing about the bread, you get
white bread. And you can name as many extras as you want at the end.
:::

```ts
function sandwich(filling: string, sauce?: string, bread = "white", ...extras: string[]) {
  const parts = [`${filling} on ${bread}`];
  if (sauce) parts.push(`with ${sauce}`);
  if (extras.length) parts.push(`plus ${extras.join(", ")}`);
  return parts.join(" ");
}

console.log(sandwich("cheese"));
console.log(sandwich("tofu", "chilli", "rye", "onion", "corn"));
```

```text
cheese on white
tofu on rye with chilli plus onion, corn
```

- `sauce?: string` may be left out. Inside, its type is `string | undefined`.
- `bread = "white"` is optional too, and its type is inferred from the default.
- `...extras: string[]` collects the rest.

:::tip More than three parameters? Use an object
`createUser("Ana", true, false, "eu")` is unreadable, and two booleans are easy to swap. Named options are
checked by name:
:::

```ts
type CreateUserOptions = { name: string; admin?: boolean; region?: "eu" | "us" };

function createUser({ name, admin = false, region = "eu" }: CreateUserOptions) {
  return `${name} (${admin ? "admin" : "member"}, ${region})`;
}
console.log(createUser({ name: "Ana", region: "us" }));
```

```text
Ana (member, us)
```

Notice the position of the type: it comes after the whole destructuring pattern. Writing `{ name: string }`
inside the pattern would mean "rename `name` to `string`", which is ordinary JavaScript.

## Functions as types

:::eli10 A job advert
"Wanted: someone who takes a letter and returns a stamp." The advert does not name a person. Anyone who can
do that job may apply. A function type is a job advert for functions.
:::

```ts
type Formatter = (value: number) => string;

const euro: Formatter = (v) => `€${v.toFixed(2)}`;
const percent: Formatter = (v) => `${Math.round(v * 100)}%`;

function printAll(values: number[], format: Formatter) {
  console.log(values.map(format).join(" | "));
}
printAll([1.5, 20], euro);
printAll([0.25, 0.9], percent);
```

```text
€1.50 | €20.00
25% | 90%
```

The parameter name in the type (`value`) is only documentation. The implementation may call it anything.

### Contextual typing

In `euro`, the parameter `v` has no annotation, yet it is known to be a number. The compiler looked at **where
the function is going** and worked backwards. This is contextual typing, and it is why callbacks stay short:

```ts
const words = ["kiwi", "fig", "banana"];
words.sort((a, b) => a.length - b.length);
//          ^? (parameter) a: string
words.forEach((word, index) => console.log(index, word));
```

```text
0 fig
1 kiwi
2 banana
```

:::warning Do not annotate callbacks out of habit
`words.map((w: string) => w.length)` works, but the annotation adds nothing and becomes wrong when the array's
type changes. Take the function out into its own variable and the context is lost, so there you do need types.
:::

### Fewer parameters are fine

```ts
type Handler = (event: string, time: number) => void;

const logEvent: Handler = (event) => console.log("event:", event); // ignores `time`
logEvent("click", 120);

// Error: Type '(event: string, time: number, user: string) => void' is not assignable to
//        type 'Handler'.
const needsMore: Handler = (event: string, time: number, user: string) => {};
```

```text
event: click
```

Ignoring information is safe. Requiring information nobody will send is not. That is also why
`["1", "2"].map(parseInt)` compiles: `parseInt` accepts a second parameter, and `map` really does pass one
(the index), with famously odd results.

## `void`: "do not use my result"

:::eli10 Posting a letter
You drop a letter in the box and walk away. The box might make a sound, but you do not wait for an answer.
:::

```ts
function log(message: string): void {
  console.log(message);
}

type Callback = () => void;
const numbers: number[] = [];
const add: Callback = () => numbers.push(1); // push returns a number, and that is fine
const result = add();
//    ^? const result: void
console.log(result, numbers);
```

```text
1 [ 1 ]
```

There are two rules, and they look contradictory until you see the reason:

- A function **declared** with `: void` must not return a value.
- A function **passed where** `() => void` is wanted may return anything; the caller promises to ignore it.

Without the second rule, `items.forEach((x) => list.push(x))` would be an error, because `push` returns a number.

| Return type | Meaning |
|---|---|
| `void` | The result should be ignored |
| `undefined` | It really returns `undefined`, and you may rely on it |
| `never` | It never returns at all: it throws or loops forever |

## Overloads

:::eli10 One counter, two kinds of ticket
At the station, if you say one city, you get a single ticket. If you say two, you get a return ticket. It is
the same counter, but what you say decides what you get.
:::

When the **return type depends on the arguments**, list the allowed combinations first and then write one
implementation:

```ts
function parse(input: string): string[];
function parse(input: string, asNumbers: true): number[];
function parse(input: string, asNumbers = false): string[] | number[] {
  const parts = input.split(",");
  return asNumbers ? parts.map(Number) : parts;
}

const words = parse("a,b");
//    ^? const words: string[]
const nums = parse("1,2", true);
//    ^? const nums: number[]
console.log(words, nums);
```

```text
[ 'a', 'b' ] [ 1, 2 ]
```

Callers only see the first two lines, not the implementation signature. The compiler tries overloads from top
to bottom, so put the most specific one first.

:::warning The implementation is not fully checked
TypeScript does not verify that each overload is really honoured by the body. You could return strings for
`asNumbers: true` and it would compile. Prefer a union parameter, or two functions with clear names
(`parseWords`, `parseNumbers`), and use overloads when nothing simpler fits.
:::

## `this` in functions

If a function relies on `this`, declare it as a fake first parameter. It is erased from the output:

```ts
type Counter = { count: number; step(this: Counter): number };

const counter: Counter = {
  count: 0,
  step() {
    return ++this.count;
  },
};
console.log(counter.step(), counter.step());

const loose = counter.step;
// Error: The 'this' context of type 'void' is not assignable to method's 'this' of type
//        'Counter'.
loose();
```

```text
1 2
```

The compiler caught the classic "lost `this`" bug. Inside a module, where `this` is `undefined`, that last call would
crash with "Cannot read properties of undefined".

## Practice

:::question Q1. Why must parameters be annotated when local variables usually are not?
**Answer:** A local variable has a value the compiler can inspect. A parameter gets its value from callers, who
may be in other files or not written yet. Without a type it would be `any`, which `strict` forbids. Callbacks
are the exception: their context supplies the types.
:::

:::question Q2. What is the type of `size` inside `function f(size = 10)`?
**Answer:** `number`, inferred from the default. For callers the parameter is optional. Inside the function it is
never `undefined`, because the default replaces it.
:::

:::question Q3. Why does `const f: () => void = () => 42` compile?
**Answer:** A `void` return in a function *type* means "the caller will ignore the result", so returning
something is harmless. A declaration `function f(): void { return 42 }` is an error.
:::

:::question Q4. What does this print?
```ts nocheck norun
console.log(["1", "2", "3"].map(parseInt));
```
**Answer:** `[ 1, NaN, NaN ]`. `map` passes the index as the second argument, and `parseInt` treats it as the
number base. TypeScript accepts it because both arguments are numbers. Write `map(Number)`.
:::

:::question Q5. When are overloads the right tool?
**Answer:** When different arguments give a different *return type* and a union would force every caller to
narrow. If only the inputs differ, use a union parameter or an optional one.
:::

:::question Q6. Why write the return type of an exported function?
**Answer:** It is a contract. If someone changes the body so that it returns something else, the error appears in
that function and not in every file that calls it. It also makes declaration files faster to produce.
:::

:::exercise A typed `pipe` for strings
Write `pipe(value, ...steps)` that passes a string through any number of string functions.

**Solution**

```ts
type Step = (text: string) => string;

function pipe(value: string, ...steps: Step[]): string {
  return steps.reduce((text, step) => step(text), value);
}

const slug = pipe(
  "  Hello Big World ",
  (s) => s.trim(),
  (s) => s.toLowerCase(),
  (s) => s.replaceAll(" ", "-"),
);
console.log(slug);
```

```text
hello-big-world
```

Because `steps` has a type, every `s` is known to be a string. The generics chapter lifts the "strings only"
limit.
:::

:::exercise Retry with options
Write `retry(task, options)` where `task` may throw. `times` defaults to 3 and an optional `onFail` receives the
attempt number.

**Solution**

```ts
type RetryOptions = { times?: number; onFail?: (attempt: number) => void };

function retry(task: () => string, { times = 3, onFail }: RetryOptions = {}): string {
  for (let attempt = 1; attempt <= times; attempt++) {
    try {
      return task();
    } catch {
      onFail?.(attempt);
    }
  }
  throw new Error(`Failed after ${times} attempts`);
}

let calls = 0;
const answer = retry(
  () => {
    if (++calls < 3) throw new Error("busy");
    return "done";
  },
  { onFail: (n) => console.log("attempt", n, "failed") },
);
console.log(answer);
```

```text
attempt 1 failed
attempt 2 failed
done
```

`= {}` makes the whole options object optional, and `onFail?.()` calls it only when it exists.
:::

:::exercise Overload `first`
`first(list)` returns one item or `undefined`; `first(list, n)` returns an array of `n` items. Write the
overloads for numbers.

**Solution**

```ts
function first(list: number[]): number | undefined;
function first(list: number[], n: number): number[];
function first(list: number[], n?: number): number | number[] | undefined {
  return n === undefined ? list[0] : list.slice(0, n);
}

const one = first([7, 8, 9]);
//    ^? const one: number | undefined
const two = first([7, 8, 9], 2);
//    ^? const two: number[]
console.log(one, two);
```

```text
7 [ 7, 8 ]
```

Without overloads, both calls would return `number | number[] | undefined`, and every caller would have to sort
that out.
:::

:::remember
- Annotate parameters. Annotate return types on exported functions.
- `x?: T` may be missing, `x = value` has a default, `...xs: T[]` collects the rest.
- Callbacks get their types from the place they are passed to.
- A callback may ignore parameters, but may not demand extra ones.
- `void` means "the result is ignored", not "returns undefined".
- Use overloads only when the return type depends on the arguments.
:::
