# Thinking in Types

:::goals
- See a type as a set of values and use that picture to predict errors
- Explain structural typing and compare it with nominal typing
- Order types from `unknown` at the top to `never` at the bottom
- Understand why `|` allows more values but fewer operations
- Separate the type world from the value world
- Predict when one type is assignable to another
:::

## A type is a set of values

:::eli10 Hoops on the playground
Lay a big hoop on the ground: every animal stands inside. Inside it lay a smaller hoop: only dogs. Every dog is in both hoops, but a cat is only in the big one. A type is a hoop. Asking
"does this fit?" means asking "is the small hoop completely inside the big hoop?"
:::

This one picture explains most of the type system:

| Type | The set |
|---|---|
| `never` | The empty set |
| `"a"` | One value |
| `"a" \| "b"` | Two values |
| `boolean` | Two values: `true` and `false` |
| `string` | Endless, but only strings |
| `{ name: string }` | Every object with at least a string `name` |
| `unknown` | Everything |

**"A is assignable to B" means "A is a subset of B".** Now you can predict errors without memorising rules:

```ts
declare let letter: "a" | "b";
declare let text: string;

text = letter; // the set {a, b} is inside the set of all strings
// Error: Type 'string' is not assignable to type '"a" | "b"'.
letter = text; // most strings are not a or b
```

### Union and intersection as set operations

```ts
type A = "x" | "y" | "z";
type B = "y" | "z" | "w";

type Both = A & B;
//   ^? type Both = "y" | "z"
type Either = A | B;
//   ^? type Either = "x" | "y" | "z" | "w"
```

For literal types this feels natural. For objects it surprises people:

```ts
type Named = { name: string };
type Aged = { age: number };

type Person = Named & Aged; // must be in BOTH sets, so it needs both properties
const p: Person = { name: "Ana", age: 31 };
// Error: Type '{ name: string; }' is not assignable to type 'Person'.
const q: Person = { name: "Bo" };
console.log(p.name.length + (q.age ?? 0));
```

```text
3
```

`&` makes the **set of values smaller** and the **list of properties longer**. The more you demand of a value, the fewer values qualify. `|` does the opposite: more values, but you may only touch what they all share.

:::tip When a type confuses you
Ask two questions: "Which values are in this set?" and "Is every one of them also in the other set?" It is slower than guessing and it is always right.
:::

## Structural typing

:::eli10 If it fits the hole, it fits
A toddler's toy has a round hole. The toy does not ask "are you an official peg made by the peg company?" If it is round and small enough, it goes in. TypeScript looks at the shape, not the name.
:::

```ts
class Celsius { constructor(public degrees: number) {} }
class Fahrenheit { constructor(public degrees: number) {} }

const boil = (t: Celsius) => t.degrees >= 100;
console.log(boil(new Fahrenheit(212))); // compiles!
```

```text
true
```

Java or C# would refuse this, because they compare **names** (nominal typing). TypeScript compares **structure**, because JavaScript programs are full of anonymous objects. The cost is visible above: two ideas with the same shape are
interchangeable. When that is dangerous (degrees, currencies, ids), use a **branded type**, which has its own chapter in this course.

Structural typing also explains why extra properties are allowed:

```ts
interface HasLength {
  length: number;
}
const measure = (x: HasLength) => x.length;
console.log(
  measure("four"),
  measure([1, 2]),
  measure({ length: 9 }),
  measure((a: number, b: number) => a + b),
);
```

```text
4 2 9 2
```

A string, an array, an object and even a function (its number of parameters) are all in the set "things with a numeric `length`".

### The empty object type

```ts
const a: {} = "hello";
const b: {} = 42;
// Error: Type 'null' is not assignable to type '{}'.
const c: {} = null;
// Error: Type 'string' is not assignable to type 'object'.
const d: object = "hello";
const e: Record<string, never> = {}; // this one really means "no properties"
console.log(a, b, c, d, e);
```

```text
hello 42 null hello {}
```

`{}` does not mean "empty object". It means "anything that has at least zero properties": everything except `null` and `undefined`. Use `object` for "not a primitive", `Record<string, unknown>` for "some object with keys", and `unknown` for "anything".

## From top to bottom

```mermaid
flowchart TD
  U["unknown: everything"] --> O["object, string, number, null ..."]
  O --> L["literals and precise objects"]
  L --> N["never: nothing"]
```

`unknown` contains everything, so everything is assignable **to** it. `never` is inside every set, so it is assignable **to everything**. `any` breaks the diagram on purpose: it behaves as the top and the bottom at once.

Two identities follow, and conditional types use them all the time:

```ts
type T1 = string | never;
//   ^? type T1 = string
type T2 = string & unknown;
//   ^? type T2 = string
type T3 = string | unknown;
//   ^? type T3 = unknown
type T4 = string & never;
//   ^? type T4 = never
```

`never` is to `|` what 0 is to addition. `unknown` is to `&` what 1 is to multiplication.

## Two worlds: types and values

:::eli10 The recipe and the cake
A recipe lives on paper and a cake lives on a plate. You cannot eat the recipe and you cannot read the cake. Sometimes both have the same name, "apple cake", and only the situation tells you which one is meant.
:::

Each name lives in the type world, the value world, or both:

| Declaration | Creates a type | Creates a value |
|---|---|---|
| `type`, `interface` | Yes | No |
| `const`, `let`, `function` | No | Yes |
| `class`, `enum` | Yes | Yes |
| `import type { X }` | Yes | No |

Operators change their meaning with the world:

| Written in | `typeof x` | `a \| b` | `{ a: 1 }` | `x[y]` |
|---|---|---|---|---|
| Value world | A string such as `"object"` | Bitwise or | An object | Reads a property |
| Type world | The type of the variable | Union | An object type | Looks up a property's type |

```ts norun
interface User { name: string }
// Error: 'User' only refers to a type, but is being used as a value here.
console.log(User);

const user = { name: "Ana" };
// Error: 'user' refers to a value, but is being used as a type here. Did you mean 'typeof
//        user'?
type Wrong = user;
type Right = typeof user;
const again: Right = { name: "Bo" };
console.log(again);
```

The two messages look different but say the same thing: you used a name from one world in the other.

## Assignability of functions and objects

Objects are compared property by property. Functions are compared the other way round for parameters:

```ts
type Animal = { name: string };
type Dog = { name: string; bark: () => void };

let petAnimal = (a: Animal) => console.log("petting", a.name);
let petDog = (d: Dog) => d.bark();

petDog = petAnimal; // fine: someone who can pet any animal can pet a dog
// Error: Type '(d: Dog) => void' is not assignable to type '(a: Animal) => void'.
petAnimal = petDog; // not fine: this one would try to make a fish bark
petDog({ name: "Rex", bark: () => console.log("woof") });
```

This reversal is called **contravariance**, and a later chapter explores it. For now, remember the sentence in the comment: someone who can handle **any animal** can do the job of someone who only handles dogs.

## Freshness and widening in one place

```ts
type Point = { x: number; y: number };

// Error: Object literal may only specify known properties, and 'z' does not exist in type
//        'Point'.
const p1: Point = { x: 1, y: 2, z: 3 };       // a fresh literal: extra keys are checked
const raw = { x: 1, y: 2, z: 3 };
const p2: Point = raw;                         // not fresh: structure is enough
const p3: Point = { ...raw };                  // a spread is not checked for extras either
console.log(Object.keys(p2).length, Object.keys(p3).length, p1.x);
```

```text
3 3 1
```

This is why `Object.keys(point)` returns `string[]` and not `("x" | "y")[]`: the value may really have more keys than its type says, as the output shows.

## Practice

:::question Q1. Which set is bigger: `string` or `"a" | "b" | string`?
**Answer:** They are the same. `"a"` and `"b"` are already in `string`, so the union collapses to `string`. (That is also why editors lose autocomplete for such unions; `(string & {})` is a known trick to keep it.)
:::

:::question Q2. Why does an intersection of two object types have more properties?
**Answer:** `A & B` contains the values that are in both sets. To be in both, an object must have the properties of `A` and those of `B`. Fewer values, more requirements.
:::

:::question Q3. What is `string & number`, and why?
**Answer:** `never`. No value is both a string and a number, so the set is empty.
:::

:::question Q4. Why does `Object.keys(user)` return `string[]`?
**Answer:** Types are structural, so an object may have more properties than its type lists. Returning `(keyof User)[]` would be a promise that the compiler cannot keep.
:::

:::question Q5. What fits into the type `{}`?
**Answer:** Everything except `null` and `undefined`, including strings and numbers. It requires zero properties, not "an object".
:::

:::question Q6. "'User' only refers to a type, but is being used as a value here." What went wrong?
**Answer:** `User` is an interface or a type alias. It is erased, so it cannot be used in normal code such as `console.log(User)` or `x instanceof User`.
:::

:::exercise Predict the assignments
Which lines are errors? Decide with sets before you check.

```ts norun nocheck
declare let a: { id: number };
declare let b: { id: number; name: string };
declare let c: { id: 1 | 2 };
a = b;
b = a;
a = c;
c = a;
```

**Solution**

```ts norun
declare let a: { id: number };
declare let b: { id: number; name: string };
declare let c: { id: 1 | 2 };
a = b;
// Error: Property 'name' is missing in type '{ id: number; }' but required in type '{ id:
//        number; name: string; }'.
b = a;
a = c;
// Error: Type '{ id: number; }' is not assignable to type '{ id: 1 | 2; }'.
c = a;
```

`b` demands more than `a`, so its set is smaller and it fits into `a`. The same goes for `c`, whose `id` is more specific. The other direction fails.
:::

:::exercise Say what you mean instead of `{}`
Replace each `{}` with a better type: a function that accepts any non-null value, one that accepts any object with string keys, and one that accepts anything at all.

**Solution**

```ts
const notNull = (value: NonNullable<unknown>) => typeof value;
const countKeys = (value: Record<string, unknown>) => Object.keys(value).length;
const describe = (value: unknown) => (value === null ? "null" : typeof value);

console.log(notNull(0), countKeys({ a: 1, b: 2 }), describe(null));
// Error: Argument of type 'string' is not assignable to parameter of type 'Record<string,
//        unknown>'.
countKeys("text");
```

```text
number 2 null
```

`NonNullable<unknown>` is `{}` under a name that explains itself.
:::

:::exercise Autocomplete plus any string
Write a type `Color` that suggests `"red"`, `"green"` and `"blue"` in the editor but accepts any other string too.

**Solution**

```ts
type Color = "red" | "green" | "blue" | (string & {});

const paint = (color: Color) => `painting it ${color}`;
console.log(paint("red"), "/", paint("#c6f24e"));
```

```text
painting it red / painting it #c6f24e
```

`string & {}` contains the same values as `string`, but the compiler does not merge it with the literals, so the suggestions survive.
:::

:::remember
- A type is a set of values. "Assignable" means "subset".
- `|` makes the set bigger; `&` makes it smaller and adds requirements.
- TypeScript compares structure, not names. Extra properties are fine unless the literal is fresh.
- `unknown` is the top, `never` the bottom; `never` disappears from unions.
- `{}` means "not null or undefined", not "empty object".
- Types and values are separate worlds; `typeof` is the bridge from values to types.
:::
