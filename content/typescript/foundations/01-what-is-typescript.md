# What TypeScript Is and Why It Exists

:::goals
- Explain what TypeScript adds to JavaScript and what it leaves alone
- Describe what happens to types when your code runs (type erasure)
- Read your first compiler error and fix it
- Tell the difference between a compile-time error and a runtime error
- Know what TypeScript cannot catch, and why
- Place the current version (TypeScript 7) in the history of the language
:::

## JavaScript with a spell checker

:::eli10 Labels on lunch boxes
Imagine a school kitchen with a hundred closed lunch boxes. You open one hoping for a sandwich
and find soup, which spills everywhere. Now imagine every box has a label: "sandwich", "soup",
"fruit". You know what is inside **before** you open it. TypeScript puts labels on the values
in your program, and a helper reads every label and shouts "that one is soup!" before anyone
opens the box.
:::

JavaScript lets you put any value anywhere. That is flexible, and it is also why this happens:

```js
function totalPrice(price, quantity) {
  return price * quantity;
}

console.log(totalPrice(10, 3));       // 30
console.log(totalPrice("ten", 3));    // NaN: no error, just a wrong answer
console.log(totalPrice(10));          // NaN: we forgot the quantity
```

Nothing crashes. The wrong number travels through your program and shows up on somebody's
invoice. **TypeScript** is JavaScript plus **types**: small notes that say what kind of value
goes where. A program called the **compiler** reads the notes and checks them.

```ts
function totalPrice(price: number, quantity: number) {
  return price * quantity;
}

console.log(totalPrice(10, 3));
// Error: Argument of type 'string' is not assignable to parameter of type 'number'.
console.log(totalPrice("ten", 3));
// Error: Expected 2 arguments, but got 1.
console.log(totalPrice(10));
```

Both mistakes are found while you type, with the exact line and the reason. You never had to run
the code, open a browser, or click the button that triggers the bug.

:::tip Try it now
On the website, press **Check types** under this example to see the same errors, or open it in the
playground and fix the two bad calls.
:::

## Every JavaScript program is the starting point

:::eli10 A bigger box of crayons
JavaScript is a box of crayons. TypeScript is the same box with a few extra colours. Everything
you could draw before, you can still draw. You just have a few more tools.
:::

TypeScript is a **superset** of JavaScript: JavaScript syntax is TypeScript syntax. Variables,
functions, classes, promises, array methods and modules all work exactly as you know them.
TypeScript adds:

| Added by TypeScript | Example | Exists when the program runs? |
|---|---|---|
| Type annotations | `let age: number` | No |
| Type definitions | `type User = { name: string }` | No |
| Interfaces | `interface Shape { area(): number }` | No |
| Generics | `function first<T>(items: T[])` | No |
| Assertions | `value as string` | No |
| Enums, namespaces, parameter properties | `enum Color { Red }` | Yes (older features) |

Almost everything is in the "No" group, and that is the most important idea in this chapter.

## Types disappear before the code runs

:::eli10 Scaffolding around a building
Builders put scaffolding around a house while they work. It keeps everyone safe and shows where
things go. When the house is finished, the scaffolding is taken away and nobody who lives there
ever sees it. Types are scaffolding.
:::

Browsers and Node.js run JavaScript. Before TypeScript code runs, the types are **erased**:

```ts norun
// what you write
interface User {
  name: string;
  age: number;
}

const user: User = { name: "Asha", age: 31 };

function greet(person: User): string {
  return `Hello, ${person.name}`;
}
```

```js norun
// what actually runs
const user = { name: "Asha", age: 31 };

function greet(person) {
  return `Hello, ${person.name}`;
}
```

The `interface` is gone. The annotations are gone. What is left is the JavaScript you would have
written yourself. Three consequences follow, and they explain a surprising number of later
chapters:

1. **Types cost nothing at runtime.** No extra bytes, no slower code.
2. **You cannot ask about a type while the program runs.** There is no `if (x is User)`, because
   `User` no longer exists.
3. **Types do not change behaviour.** `Number("5")` converts a string to a number.
   `"5" as unknown as number` converts nothing; it only silences the checker.

```ts
const input = "5";
const lied = input as unknown as number; // no conversion happens
const real = Number(input);

console.log(typeof lied, lied + 1);
console.log(typeof real, real + 1);
```

```text
string 51
number 6
```

:::concept Two separate jobs
The TypeScript compiler does two unrelated jobs. **Checking** reads your types and reports
errors. **Emitting** strips the types and writes JavaScript. They are independent: by default,
`tsc` still writes JavaScript when there are type errors. That is why many projects let a fast
tool (Vite, esbuild, SWC, Node.js itself) do the stripping and run `tsc --noEmit` only to check.
:::

## Reading your first compiler error

:::eli10 A note from a careful friend
An error message is not a telling-off. It is a note that says: "You gave me an apple here, but
you told me earlier this basket is for oranges. Which one did you mean?"
:::

```ts
const city = {
  name: "Pune",
  population: 3_100_000,
};

// Error: Property 'populaton' does not exist on type '{ name: string; population: number;
//        }'. Did you mean 'population'?
console.log(city.populaton);

let visitors: number = 0;
// Error: Type 'string' is not assignable to type 'number'.
visitors = "many";
```

A TypeScript message almost always has the shape **"what you gave" is not assignable to "what was
expected"**. Read it in that order:

- `Type 'string'` is what you gave.
- `is not assignable to` means "does not fit into".
- `type 'number'` is what the place expects.

Long messages are nested: the first line is the summary and each indented line goes one level
deeper. When a message is ten lines long, **read the last line first**. It names the exact
property that does not match.

```mermaid
flowchart LR
  A["You write .ts files"] --> B["Compiler checks the types"]
  B -->|"mistakes found"| C["Errors in the editor and the terminal"]
  B -->|"types erased"| D["Plain JavaScript"]
  D --> E["Browser or Node.js runs it"]
```

## Compile time and runtime

:::eli10 Checking the map and driving the road
Before a trip you check the map: "this road does not go to the beach". That is compile time.
Then you drive, and a tree has fallen across the road. That is runtime. A good map stops many
problems, but it cannot see the fallen tree.
:::

| | Compile time | Runtime |
|---|---|---|
| When | While you type or build | While the program is used |
| Who notices | You, in the editor | Your users |
| Example | Wrong argument type, misspelled property | Server is down, file is missing |
| Tool | TypeScript | `try/catch`, validation, tests |

TypeScript moves a large group of mistakes from the right column to the left one. These are the
ones it is best at:

- misspelled property and variable names
- forgetting that a value can be `null` or `undefined`
- calling a function with missing, extra or swapped arguments
- forgetting to handle one of the possible cases
- changing the shape of some data and missing one of the forty places that use it

That last point matters most in big projects. Rename a field, and the compiler hands you the
to-do list.

## What TypeScript cannot catch

:::warning Data from outside is a promise, not a proof
TypeScript checks the code it can see. It cannot see what a server will send tomorrow.
`JSON.parse` returns `any`, so the compiler believes whatever you claim about it.
:::

```ts
interface Settings {
  theme: string;
}

const fromServer = '{"colour":"dark"}'; // the field has a different name
const settings: Settings = JSON.parse(fromServer);

console.log(settings.theme); // the compiler believed us
```

```text
undefined
```

It also cannot catch wrong logic (`price + tax` where you meant `price * tax`), bad network
connections, or a slow page. You still need tests, and you need to **validate** outside data. The
last course in this track shows how to do that so that a type becomes a proof.

## A short history, and which version you are learning

:::eli10 A new engine in the same car
The steering wheel, the pedals and the road rules stayed the same. In 2026 the engine was
replaced with one that is about ten times faster.
:::

| Year | Version | Why it matters |
|---|---|---|
| 2012 | 0.8 | Microsoft releases TypeScript for large JavaScript apps |
| 2016 | 2.0 | `strictNullChecks`: `null` becomes visible in types |
| 2018 | 2.8, 3.0 | Conditional types, `unknown`, project references |
| 2020 | 4.1 | Template literal types |
| 2022 | 4.9 | The `satisfies` operator |
| 2023 | 5.0 | Standard decorators, `const` type parameters |
| 2026 | 6.0 | Modern defaults: `strict` is on. Last compiler written in JavaScript |
| 2026 | 7.0, 7.1 | Compiler rewritten in Go: full builds are typically 8 to 12 times faster |

This track teaches **TypeScript 7**. Every example was also compiled with TypeScript 6, and
almost all of it is the same in 5.x. Where a feature needs a certain version, the text says so.

:::note Do I have to learn JavaScript first?
You need basic JavaScript: variables, functions, objects, arrays. You do not need to be an
expert. TypeScript will teach you some JavaScript on the way, because its errors point at the
language's sharp edges.
:::

## Practice

:::question Q1. What happens to an `interface` when TypeScript code is turned into JavaScript?
**Answer:** It is erased. Interfaces, type aliases and annotations exist only for the compiler. The
JavaScript that runs has no trace of them, which is why you cannot check `x instanceof MyInterface`.
:::

:::question Q2. What does this print, and does TypeScript convert the value?
```ts
const n = "10" as unknown as number;
console.log(n + 5);
```
**Answer:** It prints `105`. An assertion (`as`) changes what the compiler believes, not the value.
At runtime `n` is still the string `"10"`, so `+` joins strings. Use `Number("10")` to convert.
:::

:::question Q3. Name two mistakes TypeScript catches and two it does not.
**Answer:** It catches misspelled properties, wrong or missing arguments, and possible `null`
values. It does not catch wrong business logic, a server that sends unexpected data, network
failures, or poor performance.
:::

:::question Q4. In "Type 'string' is not assignable to type 'number'", which type did you supply?
**Answer:** `string`. The first type is what you gave; the second is what the place expects.
:::

:::question Q5. Does a type error stop `tsc` from writing JavaScript?
**Answer:** Not by default. Checking and emitting are separate jobs. Set `noEmitOnError` to stop
output when there are errors.
:::

:::question Q6. Why is renaming a property safer in a TypeScript project?
**Answer:** The compiler checks every use of that property in every file. After the rename, each
place that still uses the old name becomes an error, so you get a complete list of what to fix.
:::

:::exercise Label the shopping cart
A shop's `addLine` function sometimes receives the quantity as text from an input box. Add types
so that the mistake is caught before the code runs, then fix the call.

```js
function addLine(name, price, quantity) {
  return `${name}: ${price * quantity}`;
}
console.log(addLine("Pen", 2, "3 pens"));
```

**Solution**

```ts
function addLine(name: string, price: number, quantity: number): string {
  return `${name}: ${price * quantity}`;
}

const typed = "3"; // from an input box: always a string
console.log(addLine("Pen", 2, Number(typed)));
```

```text
Pen: 6
```

With the annotations in place, passing `typed` directly is an error, so you are reminded to
convert it.
:::

:::exercise Find the two bugs with types only
Do not run the code. Which lines are wrong, and what will the compiler say?

```ts nocheck norun
const book = { title: "Dune", pages: 412 };
console.log(book.titel.toUpperCase());
const half: string = book.pages / 2;
```

**Solution**

```ts norun
const book = { title: "Dune", pages: 412 };
// Error: Property 'titel' does not exist on type '{ title: string; pages: number; }'. Did
//        you mean 'title'?
console.log(book.titel.toUpperCase());
// Error: Type 'number' is not assignable to type 'string'.
const half: string = book.pages / 2;
```

The first is a typo, and the compiler suggests the right name. The second puts a number in a
place labelled `string`.
:::

:::exercise Predict the erased code
Write the JavaScript that remains after the types are removed.

```ts norun
type Status = "open" | "closed";
const shops: { name: string; status: Status }[] = [{ name: "Corner", status: "open" }];
const isOpen = (s: { status: Status }): boolean => s.status === "open";
```

**Solution**

```js
const shops = [{ name: "Corner", status: "open" }];
const isOpen = (s) => s.status === "open";
console.log(shops.filter(isOpen).length); // 1
```

The `type` line disappears completely. The values and the logic stay exactly as they were.
:::

:::remember
- TypeScript is JavaScript plus types that a compiler checks before the code runs.
- Types are erased. They never change what the program does and cost nothing at runtime.
- "Type A is not assignable to type B" means: you gave A, this place needs B.
- `as` changes what the compiler believes, never the value itself.
- TypeScript cannot see outside data or wrong logic. Validate and test those.
- TypeScript 7 is the current version; strict checking is on by default.
:::
