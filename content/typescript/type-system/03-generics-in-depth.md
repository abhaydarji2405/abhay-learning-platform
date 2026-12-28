# Generics in Depth

:::goals
- Explain how the compiler infers type arguments and where it looks
- Control inference with constraints, `const` type parameters and `NoInfer`
- Solve "I want to pass one type argument and infer the rest"
- Use defaults, dependent parameters and generic function types
- Read and fix generic errors such as "could be instantiated with a different subtype"
- Follow a checklist for good generic APIs
:::

## How inference works

:::eli10 The detective
A detective looks at footprints, a hat and a train ticket and concludes: "it was the baker". If two clues disagree, the detective asks for help. The compiler collects clues for `T` from every argument in the same way.
:::

For each call, the compiler matches your arguments against the parameter types and collects **candidates** for each type parameter. Then it picks the best one.

```ts
declare function pair<T>(a: T, b: T): T[];

const same = pair(1, 2);
//    ^? const same: number[]
// Error: Argument of type 'string' is not assignable to parameter of type 'number'.
const clash = pair(1, "two");
const helped = pair<string | number>(1, "two");
//    ^? const helped: (string | number)[]
```

With the candidates `number` and `string`, the compiler does **not** silently invent `number | string`, because that would hide mistakes. The first candidate wins and the second argument is reported. Say what you want when you really mean a union.

Literals are widened, unless something asks for the literal:

```ts
declare function box<T>(value: T): { value: T };
declare function tag<T extends string>(value: T): { value: T };

const a = box("red");
//    ^? const a: {
//           value: string;
//       }
const b = tag("red");
//    ^? const b: {
//           value: "red";
//       }
```

A constraint that includes primitives (`extends string`) tells the compiler that you care about the exact value.

## `const` type parameters

:::eli10 "Write down exactly what I said"
Normally the helper writes a summary: "a list of words". Sometimes you want the exact words. `const T` says: please write it down word for word.
:::

```ts
declare function routes<T extends readonly string[]>(paths: T): T;
declare function exactRoutes<const T extends readonly string[]>(paths: T): T;

const loose = routes(["/", "/about"]);
//    ^? const loose: string[]
const exact = exactRoutes(["/", "/about"]);
//    ^? const exact: readonly ["/", "/about"]
```

Without `const`, every caller would need to write `as const`. Use the modifier (TypeScript 5.0+) in functions whose types depend on literal input: route tables, column definitions, configuration builders. Give the constraint `readonly`, or
the inferred read-only tuple will not fit.

## `NoInfer`: "do not take clues from here"

```ts
declare function light1<C extends string>(options: C[], initial: C): void;
light1(["red", "green"], "blue"); // no error: "blue" became a clue for C

declare function light2<C extends string>(options: C[], initial: NoInfer<C>): void;
// Error: Argument of type '"blue"' is not assignable to parameter of type '"red" |
//        "green"'.
light2(["red", "green"], "blue");
```

Both parameters used to be sources for `C`, so the wrong value simply widened it. `NoInfer<C>` (TypeScript 5.4+) says: check against `C` here, but do not learn from here. It is the right tool for "default value", "initial state" and "fallback"
parameters.

## Partial inference

:::eli10 All or nothing
In some restaurants you order the whole menu or leave everything to the chef. You cannot say "I choose the soup and you choose the rest". TypeScript has the same rule for type arguments.
:::

If you write one type argument, you must write all of them (or they fall back to their defaults):

```ts
declare function read<T, K extends keyof T>(key: K): T[K];
type User = { name: string; age: number };

// Error: Expected 2 type arguments, but got 1.
read<User>("age");
```

The usual solution is **currying**: split the call in two, one part explicit and one inferred.

```ts
type User = { name: string; age: number };

const reader =
  <T>() =>
  <K extends keyof T>(key: K) =>
  (obj: T): T[K] => obj[key];

const getAge = reader<User>()("age");
//    ^? const getAge: (obj: User) => number
console.log(getAge({ name: "Ana", age: 31 }));
```

```text
31
```

That is why several libraries have an odd-looking `create<State>()(…)`. The first empty call exists only so that you can state one type.

## Constraints that depend on each other

```ts
function assign<Target extends object, Key extends keyof Target>(
  target: Target,
  key: Key,
  update: (old: Target[Key]) => Target[Key],
): Target {
  return { ...target, [key]: update(target[key]) };
}

const state = { count: 1, name: "a" };
console.log(assign(state, "count", (n) => n + 1));

function merge<A extends object, B extends object>(a: A, b: B): Omit<A, keyof B> & B {
  return { ...a, ...b };
}
const merged = merge({ id: 1, name: "x" }, { id: "one" });
console.log(merged.id.toUpperCase());
```

```text
{ count: 2, name: 'a' }
ONE
```

`merge` tells the truth about a spread: properties of `b` replace those of `a`. The plain `A & B` would give `id` the impossible type `number & string`.

## "Could be instantiated with a different subtype"

This is the most confusing generic error, and it always means the same thing:

```ts
interface Animal { name: string }

function rename<T extends Animal>(animal: T, name: string): T {
  // Error: Type '{ name: string; }' is not assignable to type 'T'.
  return { name };
}
```

:::eli10 You promised to give back the same thing
Someone lends you a red bicycle with a bell. You promised to give back "the same thing you gave me". Returning just any bicycle breaks the promise, even though it is a bicycle.
:::

The caller decides what `T` is. It may be a `Dog` with a `bark` method. You promised to return a `T`, but `{ name }` is only an `Animal`. Keep what you were given, or be honest and return `Animal`:

```ts
interface Animal { name: string }

function rename<T extends Animal>(animal: T, name: string): T {
  return { ...animal, name };
}
const dog = rename({ name: "Rex", legs: 4 }, "Max");
console.log(dog.legs, dog.name);
```

```text
4 Max
```

## Generic function types: where does the parameter go?

```ts
type A = <T>(value: T) => T;      // a function that works for EVERY T (the caller chooses)
type B<T> = (value: T) => T;      // a family of types; you choose T when you use B

const identity: A = (value) => value;
const double: B<number> = (n) => n * 2;
// Error: Type '(n: number) => number' is not assignable to type 'A'.
const notGeneric: A = (n: number) => n * 2;
console.log(identity("x"), double(4));
```

```text
x 8
```

If `<T>` stands before the parameters, whoever **calls** it picks the type. If it stands after the type's name, whoever **mentions the type** picks it.

You can also fix the type of a generic function without calling it. This is an instantiation expression (TypeScript 4.7+):

```ts
const makeStringSet = Set<string>;
const words = new makeStringSet(["a", "b", "a"]);
//    ^? const words: Set<string>
console.log(words.size);
```

```text
2
```

## Defaults and optional type parameters

```ts
interface Column<Row, Key extends keyof Row = keyof Row> {
  key: Key;
  title?: string;
  format?: (value: Row[Key], row: Row) => string;
}
type Product = { name: string; price: number };

const any: Column<Product> = { key: "name" };
const price: Column<Product, "price"> = { key: "price", format: (v) => `€${v.toFixed(2)}` };
console.log(any.key, price.format?.(3, { name: "pen", price: 3 }));
```

```text
name €3.00
```

A default may refer to earlier parameters. Required parameters cannot follow optional ones, as with function arguments.

## A checklist for generic APIs

1. **Use as few type parameters as you can.** Each one must link at least two places.
2. **Put the type parameter on the data, not on the function.** `<T>(items: T[])` infers better than `<Arr extends any[]>(items: Arr)`.
3. **Constrain with the minimum.** Ask for `{ id: string }`, not for `User`.
4. **Do not return a type parameter that appears nowhere else.** That is an assertion in disguise.
5. **Test the hover.** The user of your function sees the inferred type. If it is unreadable, simplify it.

:::concept Order of inference
The compiler first looks at arguments that do not need any context, then at callbacks whose parameters depend on what was found (so-called context-sensitive functions), from left to right. That is why data before callbacks, `map(items, (item) => …)`,
infers better than callbacks before data. TypeScript 6 improved one common case: a method written without `this` no longer counts as context-sensitive.
:::

## Practice

:::question Q1. Why does `pair(1, "two")` fail with `pair<T>(a: T, b: T)`?
**Answer:** The candidates for `T` are `number` and `string`. TypeScript does not create a union on its own here, because the two arguments were declared to be the same type. Pass `<string | number>` if you want that.
:::

:::question Q2. When do you need `const T`?
**Answer:** When the function's types depend on the literal values of an argument, and you do not want every caller to write `as const`.
:::

:::question Q3. What does `NoInfer<T>` do?
**Answer:** It keeps that parameter from being a source for inferring `T`. The value is still checked against the `T` found elsewhere.
:::

:::question Q4. Explain "'Animal' is assignable to the constraint of type 'T', but 'T' could be instantiated with a different subtype".
**Answer:** The caller may choose a `T` with more properties than the constraint. Returning only the constraint's shape breaks the promise to return a `T`. Return the original value (possibly spread), or change the return type.
:::

:::question Q5. Why do some libraries use `create<State>()(fn)`?
**Answer:** TypeScript cannot infer some type arguments when you write others. Splitting the call lets you write `State` and have the second call infer the rest.
:::

:::question Q6. What is the difference between `type F<T> = (x: T) => T` and `type F = <T>(x: T) => T`?
**Answer:** In the first you pick `T` when you use the type. In the second the function itself is generic, and every caller picks `T`.
:::

:::exercise A typed `pick`
Write `pick(obj, keys)` that returns an object with only those keys and the exact type.

**Solution**

```ts
function pick<T extends object, const K extends keyof T>(obj: T, keys: readonly K[]): Pick<T, K> {
  const result = {} as Pick<T, K>;
  for (const key of keys) result[key] = obj[key];
  return result;
}

const user = { id: 1, name: "Ana", password: "x" };
const safe = pick(user, ["id", "name"]);
//    ^? const safe: Pick<{
//           id: number;
//           name: string;
//           password: string;
//       }, "id" | "name">
console.log(safe);
```

```text
{ id: 1, name: 'Ana' }
```

`K` is inferred from the array as `"id" | "name"`. The one assertion starts an empty object that the loop then fills.
:::

:::exercise A pipeline of two steps
Write `compose(f, g)` that returns `x => g(f(x))` and reports an error when the output of `f` does not fit the input of `g`.

**Solution**

```ts
function compose<A, B, C>(f: (a: A) => B, g: (b: B) => C): (a: A) => C {
  return (a) => g(f(a));
}

const lengthLabel = compose((s: string) => s.length, (n) => `${n} letters`);
//    ^? const lengthLabel: (a: string) => string
console.log(lengthLabel("kiwi"));
// Error: Argument of type '(s: string) => number' is not assignable to parameter of type
//        '(a: string) => string'.
compose((s: string) => s.length, (text: string) => text.trim());
```

```text
4 letters
```

`B` appears twice. It links the output of the first function to the input of the second.
:::

:::exercise createStore with two-step inference
Create `createStore<State>()(initial, actions)` where each action receives the state and returns a new one, and the returned store has methods with the same names.

**Solution**

```ts
const createStore =
  <State,>() =>
  <Actions extends Record<string, (state: State) => State>>(
    initial: State,
    actions: Actions,
  ) => {
    let state = initial;
    const bound = {} as { [K in keyof Actions]: () => void };
    for (const name in actions) bound[name] = () => void (state = actions[name](state));
    return { ...bound, get: () => state };
  };

const counter = createStore<{ n: number }>()(
  { n: 0 },
  {
    up: (s) => ({ n: s.n + 1 }),
    reset: () => ({ n: 0 }),
  },
);
counter.up();
counter.up();
console.log(counter.get());
// Error: Property 'down' does not exist on type '{ up: () => void; reset: () => void; } &
//        { get: () => { n: number; }; }'.
counter.down();
```

```text
{ n: 2 }
Uncaught TypeError: counter.down is not a function
```

You state `State`; the names of the actions are inferred. This is close to how Zustand types its stores.
:::

:::remember
- The compiler collects candidates for each type parameter from the arguments and does not invent unions.
- `extends string` and `const T` keep literal types. `NoInfer` removes a source of clues.
- Type arguments are all or nothing. Curry when you need to give one and infer the rest.
- "Different subtype" means the caller's `T` may be richer than your constraint.
- `<T>` before the parameters: the caller chooses. After the type name: the user of the type chooses.
- Few parameters, minimal constraints, readable hovers.
:::
