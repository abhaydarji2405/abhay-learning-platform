# Basic Types and Inference

:::goals
- Use the primitive types: `string`, `number`, `boolean`, `bigint` and `symbol`
- Let the compiler infer types, and know when to write them yourself
- Explain why `const` and `let` get different types for the same value
- Use literal types to allow only certain values
- Convert between types correctly at the edges of your program
:::

## The primitive types

:::eli10 Three drawers in a desk
One drawer is for words, one for numbers, one for yes/no cards. If each thing goes into its own
drawer, you never look for a number among the words. The primitive types are those drawers.
:::

Write a type after a name with a colon. This is a **type annotation**:

```ts
const product: string = "Notebook";
const price: number = 4.5;         // whole and decimal numbers are the same type
const inStock: boolean = true;
const atoms: bigint = 9_007_199_254_740_993n; // whole numbers of any size
const id: symbol = Symbol("id");   // a unique key

console.log(product, price, inStock, atoms, typeof id);
```

```text
Notebook 4.5 true 9007199254740993n symbol
```

:::warning Lowercase, always
Write `string`, not `String`. The capitalised names are JavaScript's wrapper **objects**, and using
them as types causes confusing errors. The same goes for `Number`, `Boolean` and `Object`.
:::

```ts
function shout(text: String) {
  // Error: Type 'String' is not assignable to type 'string'.
  const plain: string = text;
  return plain;
}
```

## Inference: the compiler works it out

:::eli10 A friend who pays attention
If you say "I'm putting my umbrella by the door", your friend does not ask "is it an umbrella?" They
saw it. The compiler watches what you assign and remembers.
:::

You do not need to annotate what is obvious. The compiler **infers** the type from the value:

```ts
let score = 10;
//  ^? let score: number
const names = ["Mia", "Leo"];
//    ^? const names: string[]
const user = { name: "Mia", age: 30 };
//    ^? const user: {
//           name: string;
//           age: number;
//       }

score = 11;
// Error: Type 'string' is not assignable to type 'number'.
score = "eleven";
```

The type is fixed at the moment of declaration. `score` is a `number` for the rest of its life even
though you never wrote the word.

### When should you write the type?

| Situation | Write it? | Why |
|---|---|---|
| `const total = price * 2` | No | Obvious from the value |
| Function parameters | **Yes** | The compiler cannot see who will call you |
| Function return types | Often | Catches mistakes inside the function (more in the functions chapter) |
| An empty array or object | **Yes** | There is nothing to infer from |
| Data from outside (`JSON.parse`, `fetch`) | **Yes**, after validating | It would be `any` |
| Object that must match a shape | **Yes** | Errors appear here, not far away |

```ts
const errors: string[] = []; // without the annotation, the editor has nothing to go on
errors.push("Name is required");

// Error: Argument of type 'number' is not assignable to parameter of type 'string'.
errors.push(404);
console.log(errors.length);
```

:::tip Annotate the borders, infer the inside
Give types to what crosses a border: function parameters, exported functions, module boundaries,
outside data. Let the compiler infer the local variables in between. You get full safety with little
typing.
:::

## const, let and literal types

:::eli10 A name badge in pen or pencil
Written in pen (`const`), the badge will say "Sam" forever, so we know it is exactly "Sam". Written in
pencil (`let`), someone may change it to another name, so all we know is that it will be some name.
:::

```ts
const fixed = "north";
//    ^? const fixed: "north"
let changing = "north";
//  ^? let changing: string
console.log(fixed, changing);
```

`fixed` can never be anything but `"north"`, so its type is the exact value `"north"`, a **literal
type**. `changing` may be reassigned, so the compiler **widens** its type to `string`.

A literal type on its own is not very useful. Several of them joined with `|` ("or") are one of the
most useful things in TypeScript:

```ts
type Direction = "north" | "south" | "east" | "west";

function move(direction: Direction) {
  console.log(`Moving ${direction}`);
}

move("north");
// Error: Argument of type '"nort"' is not assignable to parameter of type 'Direction'.
move("nort");
```

```text
Moving north
Moving nort
```

(The second line still prints in the output, because types are erased before the code runs. The
compiler's job was to warn you first.)

### The widening surprise

:::warning Values inside objects are widened
A property of a `const` object can still be changed, so its type is widened:
:::

```ts
type Direction = "north" | "south";
declare function move(d: Direction): void;

const step = { direction: "north" };
//    ^? const step: {
//           direction: string;
//       }
// Error: Argument of type 'string' is not assignable to parameter of type 'Direction'.
move(step.direction);

const fixedStep = { direction: "north" } as const; // read-only, keeps exact values
move(fixedStep.direction);

const typedStep: { direction: Direction } = { direction: "north" }; // or say what you mean
move(typedStep.direction);
```

`as const` means "treat this value as completely fixed": every property becomes `readonly` and keeps
its literal type. You will use it a lot.

## Numbers, strings and conversions

:::eli10 The coin machine
A machine that wants coins will not take a photo of a coin. You must change your note into real coins
first. TypeScript makes you do the exchange; it never pretends.
:::

Form inputs, URL parameters, environment variables and `localStorage` always give you strings.
Convert at the border, then keep the right type inside:

```ts
const raw = "42.50"; // from an <input>

const amount = Number(raw);
const whole = Number.parseInt(raw, 10);
const bad = Number("12 apples");

console.log(amount, whole, bad, Number.isNaN(bad));
console.log(String(amount), Boolean(""), Boolean("no"));
```

```text
42.5 42 NaN true
42.5 false true
```

:::concept `NaN` has type `number`
`Number("12 apples")` is `NaN`, and the type of `NaN` is `number`. The type system knows "this is a
number", not "this is a sensible number". Checking for `NaN` is your job at runtime.
:::

TypeScript also refuses arithmetic that JavaScript would quietly accept:

```ts
const today = "2026-01-05";
// Error: The left-hand side of an arithmetic operation must be of type 'any', 'number',
//        'bigint' or an enum type.
const nonsense = today * 2;
// Error: This comparison appears to be unintentional because the types 'number' and
//        'string' have no overlap.
const alwaysFalse = 5 === "5";
console.log(nonsense, alwaysFalse);
```

```text
NaN false
```

The second message says the comparison "appears to be unintentional". The compiler noticed that a
number can never equal a string, so the test is useless.

## Template strings and `typeof`

The `typeof` operator exists in JavaScript and gives a string at runtime. TypeScript adds a **second**
`typeof`, used where a type is expected, that copies the type of a value:

```ts
const defaults = { theme: "dark", fontSize: 14 };

type Settings = typeof defaults; // type position: copies the type
//   ^? type Settings = {
//          theme: string;
//          fontSize: number;
//      }

console.log(typeof defaults); // value position: ordinary JavaScript
const mine: Settings = { theme: "light", fontSize: 16 };
console.log(mine.theme);
```

```text
object
light
```

This keeps one source of truth: change `defaults`, and `Settings` follows.

## Practice

:::question Q1. What are the types of `a` and `b`?
```ts nocheck norun
const a = "yes";
let b = "yes";
```
**Answer:** `a` is the literal type `"yes"` because a `const` cannot be reassigned. `b` is `string`,
because a `let` may later hold any other string. This is called widening.
:::

:::question Q2. Should you write `const count: number = 0`?
**Answer:** You may, but it adds nothing: the compiler already infers `number`. Save annotations for
parameters, empty collections, public functions and outside data.
:::

:::question Q3. What is wrong with `function f(name: String)`?
**Answer:** `String` with a capital is the wrapper object type, not the primitive. Use `string`.
Values typed `String` cannot be assigned to `string`.
:::

:::question Q4. What does `as const` do to `{ size: "m" }`?
**Answer:** It makes every property `readonly` and keeps the literal types, giving
`{ readonly size: "m" }`. Without it, `size` is widened to `string`.
:::

:::question Q5. `Number("abc")` returns something of type `number`. Is that a mistake in TypeScript?
**Answer:** No. The result is `NaN`, a special value of the number type in JavaScript. Types describe
the kind of value, not its quality, so check with `Number.isNaN`.
:::

:::question Q6. What is the difference between the two uses of `typeof`?
**Answer:** In normal code, `typeof x` runs and gives a string such as `"object"`. After `type T =` or
a colon, `typeof x` is a type-level copy of `x`'s type and is erased.
:::

:::exercise Type the temperature converter
Write `toFahrenheit` and `toCelsius`, plus `convert(value, to)` where `to` is only `"C"` or `"F"`.

**Solution**

```ts
type Unit = "C" | "F";

const toFahrenheit = (c: number) => (c * 9) / 5 + 32;
const toCelsius = (f: number) => ((f - 32) * 5) / 9;

function convert(value: number, to: Unit): number {
  return to === "F" ? toFahrenheit(value) : toCelsius(value);
}

console.log(convert(100, "F"), convert(32, "C"));
// Error: Argument of type '"K"' is not assignable to parameter of type 'Unit'.
convert(20, "K");
```

```text
212 0
```

The literal union documents the choices and rejects `"K"` with a message that lists what is allowed.
:::

:::exercise Parse a price safely
Write `parsePrice(text)` that turns `"$1,299.50"` into `1299.5` and throws if the text is not a price.

**Solution**

```ts
function parsePrice(text: string): number {
  const cleaned = text.replace(/[$,\s]/g, "");
  const value = Number(cleaned);
  if (cleaned === "" || Number.isNaN(value)) throw new Error(`Not a price: "${text}"`);
  return value;
}

console.log(parsePrice("$1,299.50"));
try {
  parsePrice("free");
} catch (e) {
  console.log((e as Error).message);
}
```

```text
1299.5
Not a price: "free"
```

The type `number` cannot rule out `NaN`, so the function does it. After this border, the rest of the
program can trust the value. (The empty check matters because `Number("")` is `0`.)
:::

:::exercise Fix the widening error
This fails even though the value looks right. Give two different fixes.

```ts norun
type Method = "GET" | "POST";
declare function send(url: string, options: { method: Method }): void;

const options = { method: "POST" };
// Error: Argument of type '{ method: string; }' is not assignable to parameter of type '{
//        method: Method; }'.
send("/api/orders", options);
```

**Solution**

```ts norun
type Method = "GET" | "POST";
declare function send(url: string, options: { method: Method }): void;

const a = { method: "POST" } as const;
send("/api/orders", a);

const b: { method: Method } = { method: "POST" };
send("/api/orders", b);
```

`options.method` was widened to `string`. `as const` keeps the exact value; an annotation says which
values are allowed. Prefer the annotation when the object may change later.
:::

:::remember
- The everyday primitives are `string`, `number`, `boolean`, `bigint` and `symbol`, in lowercase.
- Let the compiler infer local variables; annotate parameters, empty collections and borders.
- `const` keeps the exact value as a literal type; `let` and object properties are widened.
- A union of literals such as `"C" | "F"` allows only those values.
- `as const` freezes a value's type; type-level `typeof` copies one.
- Types never convert. Use `Number()`, `String()` and check for `NaN`.
:::
