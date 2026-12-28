# Conditional Types and infer

:::goals
- Write `if/else` in the type system with `extends ? :`
- Pull a type out of another type with `infer`
- Explain distribution over unions, and switch it off when needed
- Read the source of `ReturnType`, `Awaited` and `Exclude`
- Return different types for different inputs, and know the limits
:::

## A question about types

:::eli10 The sorting machine
A machine at the airport looks at each suitcase. Is it bigger than the frame? Then it goes left. If not, right. A conditional type is that machine: it looks at a type, asks one question, and sends it one of two ways.
:::

```ts
type IsString<T> = T extends string ? "yes" : "no";

type A = IsString<"hello">;
//   ^? type A = "yes"
type B = IsString<42>;
//   ^? type B = "no"
```

`T extends string` asks: "is T assignable to string?", or in the language of sets: "is T inside string?" You can chain conditions like `else if`:

```ts
type TypeName<T> =
  T extends string ? "string"
  : T extends number ? "number"
  : T extends readonly unknown[] ? "array"
  : T extends (...args: never[]) => unknown ? "function"
  : "object";

type C = TypeName<string[]>;
//   ^? type C = "array"
type D = TypeName<() => void>;
//   ^? type D = "function"
```

## `infer`: catch a piece of the type

:::eli10 A stencil with a hole
You put a stencil over a drawing. The stencil says "a house with *something* on the roof". If the drawing is a house, you can see through the hole what is on the roof: a cat. `infer X` is the hole.
:::

```ts
type ElementOf<T> = T extends readonly (infer Item)[] ? Item : never;
type Unwrap<T> = T extends Promise<infer Value> ? Value : T;
type LastArg<F> = F extends (...args: [...infer _, infer Last]) => unknown ? Last : never;

type A = ElementOf<string[]>;
//   ^? type A = string
type B = Unwrap<Promise<{ id: number }>>;
//   ^? type B = {
//          id: number;
//      }
type C = LastArg<(a: string, b: number, c: Date) => void>;
//   ^? type C = Date
```

`infer` may only be written in the `extends` part of a conditional type. It declares a new type variable that exists in the "true" branch. Now you can read the built-ins:

```ts
type MyReturnType<F> = F extends (...args: never[]) => infer R ? R : never;
type MyParameters<F> = F extends (...args: infer P) => unknown ? P : never;
type MyAwaited<T> = T extends PromiseLike<infer V> ? MyAwaited<V> : T; // unwraps every level

type R = MyReturnType<() => Promise<number>>;
//   ^? type R = Promise<number>
type P = MyParameters<(name: string, age?: number) => void>;
//   ^? type P = [name: string, age?: number | undefined]
type W = MyAwaited<Promise<Promise<string>>>;
//   ^? type W = string
```

You can restrict what is caught (TypeScript 4.7+), which saves a second condition:

```ts
type FirstString<T> = T extends [infer S extends string, ...unknown[]] ? S : never;
type X = FirstString<["id", 1, 2]>;
//   ^? type X = "id"
type Y = FirstString<[1, "id"]>;
//   ^? type Y = never
```

## Distribution over unions

:::eli10 One at a time through the gate
A family arrives at the airport gate. The officer does not look at "the family". Each person goes through alone and gets their own answer, and then the family is together again on the other side.
:::

When the checked type is a **bare type parameter** and you pass a union, the condition runs once per member:

```ts
type ToArray<T> = T extends unknown ? T[] : never;
type A = ToArray<string | number>;
//   ^? type A = string[] | number[]

type MyExclude<T, U> = T extends U ? never : T;
type B = MyExclude<"a" | "b" | "c", "a">;
//   ^? type B = "b" | "c"
```

In the second example, `"a"` gives `never`, `"b"` gives `"b"`, `"c"` gives `"c"`, and `never` vanishes from the union. That is all that `Exclude` is.

Sometimes you want to ask about the union as a whole. Wrap both sides in a tuple, so that the parameter is no longer bare:

```ts
type ToOneArray<T> = [T] extends [unknown] ? T[] : never;
type C = ToOneArray<string | number>;
//   ^? type C = (string | number)[]
```

:::warning The empty union
`never` is a union with no members, so a distributive condition runs zero times and gives `never`, whichever branch you expected:
:::

```ts
type IsNeverWrong<T> = T extends never ? true : false;
type A = IsNeverWrong<never>;
//   ^? type A = never
type IsNever<T> = [T] extends [never] ? true : false;
type B = IsNever<never>;
//   ^? type B = true
```

`any` is odd as well: `any extends string ? 1 : 2` gives `1 | 2`, since `any` could go either way.

## Checking whether two types are equal

Libraries that test types need "exactly the same", not "assignable":

```ts
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

type Test1 = Expect<Equal<Pick<{ a: 1; b: 2 }, "a">, { a: 1 }>>;
// Error: Type 'false' does not satisfy the constraint 'true'.
type Test2 = Expect<Equal<any, string>>;
```

You do not need to memorise `Equal`. It works because the compiler compares two unresolved conditional types by identity. The last chapter of this course uses `Expect` and `Equal` to check your answers.

## Conditional return types

:::eli10 A vending machine with two slots
If you use the left slot you get a drink, and if you use the right slot you get a snack. The sign on the machine says exactly that, so you know what you get before you press.
:::

```ts
type Loaded<T extends "text" | "json"> = T extends "text" ? string : unknown;

function load<T extends "text" | "json">(kind: T, source: string): Loaded<T> {
  if (kind === "text") return source as Loaded<T>;
  return JSON.parse(source) as Loaded<T>;
}

const text = load("text", "hi");
//    ^? const text: string
const json = load("json", "[1]");
//    ^? const json: unknown
console.log(text, json);
```

```text
hi [ 1 ]
```

The caller gets a precise result. Inside the function you need assertions, because the compiler does not evaluate `Loaded<T>` while `T` is unknown.

:::tip Try overloads first
For two or three cases, overloads are easier to read and give better errors. Conditional return types are worth it when the result is **computed** from the input type, for instance in a library.
:::

### Deferred conditionals

```ts
type Flatten<T> = T extends readonly (infer U)[] ? U : T;

function flatten<T>(value: T): Flatten<T> {
  // Error: Type 'T' is not assignable to type 'Flatten<T>'.
  return Array.isArray(value) ? value[0] : value;
}
```

Until `T` is known, `Flatten<T>` stays unresolved, and nothing except a value of the very same type is assignable to it. When you see `is not assignable to type 'Flatten<T>'`, this is the reason.

## Practical recipes

```ts
type KeysMatching<T, V> = { [K in keyof T]-?: T[K] extends V ? K : never }[keyof T];
type OptionalKeys<T> = { [K in keyof T]-?: {} extends Pick<T, K> ? K : never }[keyof T];
type ArgsOf<T, M extends keyof T> = T[M] extends (...args: infer A) => unknown ? A : never;

interface Post {
  id: number;
  title: string;
  body: string;
  tags?: string[];
  publish(at: Date): void;
}
type TextKeys = KeysMatching<Post, string>;
//   ^? type TextKeys = "title" | "body"
type Optional = OptionalKeys<Post>;
//   ^? type Optional = "tags"
type PublishArgs = ArgsOf<Post, "publish">;
//   ^? type PublishArgs = [at: Date]
```

`{} extends Pick<T, K>` is a neat test: an empty object is assignable to `{ tags?: … }` but not to `{ title: string }`, so it finds the optional keys.

## Practice

:::question Q1. What does `infer` do?
**Answer:** It declares a type variable inside the `extends` clause and fills it with whatever is in that position when the pattern matches. You use the variable in the true branch.
:::

:::question Q2. What is `ToArray<string | number>` with `type ToArray<T> = T extends unknown ? T[] : never`?
**Answer:** `string[] | number[]`. The condition distributes over the union. `(string | number)[]` needs `[T] extends [unknown]`, or simply `T[]`.
:::

:::question Q3. Why does `T extends never ? true : false` not detect `never`?
**Answer:** `never` is the empty union. Distribution runs the condition for each member, there are none, and so the result is `never`. Use `[T] extends [never]`.
:::

:::question Q4. Write `Exclude` from memory.
**Answer:** `type Exclude<T, U> = T extends U ? never : T;`. For each member, drop it if it is assignable to `U` and keep it otherwise.
:::

:::question Q5. Why must the body of a function with a conditional return type use assertions?
**Answer:** While `T` is a parameter, the compiler does not know which branch applies, so it defers the type. It does not combine an `if` check on the value with the condition on the type.
:::

:::question Q6. What is the result of `any extends string ? 1 : 2`?
**Answer:** `1 | 2`. `any` is treated as possibly matching and possibly not matching.
:::

:::exercise Unwrap anything
Write `Unwrapped<T>` that gives the inside of a `Promise`, array, `Set` or `Map` (its values), and `T` itself otherwise.

**Solution**

```ts
type Unwrapped<T> =
  T extends Promise<infer U> ? U
  : T extends readonly (infer U)[] ? U
  : T extends ReadonlySet<infer U> ? U
  : T extends ReadonlyMap<unknown, infer U> ? U
  : T;

type A = Unwrapped<Map<string, Date>>;
//   ^? type A = Date
type B = Unwrapped<Set<1 | 2> | boolean>;
//   ^? type B = boolean | 2 | 1
```

The second result shows distribution at work: the set and the boolean are handled separately and then joined.
:::

:::exercise Props of an event map
Given `type Api = { getUser: (id: string) => Promise<User>; … }`, create a type in which each method is replaced by the type of the data it finally returns.

**Solution**

```ts
type User = { name: string };
type Api = {
  getUser: (id: string) => Promise<User>;
  countUsers: () => Promise<number>;
  version: string;
};

type ApiData<T> = {
  [K in keyof T as T[K] extends (...args: never[]) => unknown ? K : never]: T[K] extends (
    ...args: never[]
  ) => infer R
    ? Awaited<R>
    : never;
};
type Data = ApiData<Api>;
//   ^? type Data = {
//          getUser: User;
//          countUsers: number;
//      }
```

The `as` clause drops everything that is not a function, `infer R` catches the result, and `Awaited` opens the promise.
:::

:::exercise Overload or condition?
Write `wrap(value)`: it returns the array unchanged if it gets an array, and a one-item array otherwise. Do it with overloads.

**Solution**

```ts
function wrap<T>(value: readonly T[]): readonly T[];
function wrap<T>(value: T): readonly T[];
function wrap(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [value];
}

const a = wrap(5);
//    ^? const a: readonly number[]
const b = wrap(["x", "y"]);
//    ^? const b: readonly string[]
console.log(a, b);
```

```text
[ 5 ] [ 'x', 'y' ]
```

There is no assertion, and the hover is easy to read. The more specific overload comes first, or it would never be reached.
:::

:::remember
- `T extends U ? X : Y` asks "does T fit into U?"
- `infer` captures a part of a type that matches a pattern.
- A bare type parameter distributes over unions. Wrap it in `[T]` to stop that.
- `never` distributes to `never`. Test for it with `[T] extends [never]`.
- Conditional return types help callers but need assertions inside. Prefer overloads for a few cases.
:::
