# The Type Challenge Gauntlet

:::goals
- Test types automatically with `Expect` and `Equal`
- Solve a graded series of type-level problems
- Recognise which tool a problem needs: mapped, conditional, `infer` or recursion
- Debug a type step by step when the hover makes no sense
- Know how to test types in a real project
:::

## Tests for types

:::eli10 The answer key
You solve a puzzle, and there is an answer key on the back. If your answer matches, everything stays quiet. If not, a red light goes on. `Expect<Equal<…>>` is the answer key.
:::

```ts
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

type Tests = [
  Expect<Equal<Exclude<"a" | "b", "a">, "b">>,
  Expect<Equal<keyof { x: 1 }, "x">>,
];
// Error: Type 'false' does not satisfy the constraint 'true'.
type Fails = Expect<Equal<string, "text">>;
```

Copy the first three lines into each challenge. In a project, `expectTypeOf` from Vitest does the same job with nicer messages, and you will see it in the tooling chapter.

## How to attack a type problem

1. **Write the tests first.** Two or three inputs with the expected results.
2. **Pick the tool:**

| The problem says… | You need |
|---|---|
| "for each property…" | A mapped type |
| "only the properties that…" | A mapped type with `as` |
| "if it is a… then…" | A conditional type |
| "the type inside…" | `infer` |
| "for every item, at any length" | Recursion with `infer Head, ...infer Tail` |
| "strings that look like…" | A template literal type |
| "for each member of the union" | Distribution |

3. **Do one step at a time**, and give each step a name so that you can hover it.
4. **Check the edge cases:** `never`, `any`, the empty tuple, optional properties, unions.

:::tip Debugging a type
Replace the result of each branch with a label: `T extends X ? "branch 1" : "branch 2"`. The hover then shows which way it went. To see an intermediate value, return it: `? { debug: Head } : …`.
:::

## Warm-up

Try each one before you open the solution. Every solution compiles with its tests.

:::exercise First and last of a tuple
Write `First<T>` and `Last<T>`. An empty tuple gives `never`.

**Solution**

```ts
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

type First<T extends readonly unknown[]> = T extends readonly [infer F, ...unknown[]]
  ? F
  : never;
type Last<T extends readonly unknown[]> = T extends readonly [...unknown[], infer L]
  ? L
  : never;

type Tests = [
  Expect<Equal<First<[1, 2, 3]>, 1>>,
  Expect<Equal<Last<[1, 2, 3]>, 3>>,
  Expect<Equal<First<[]>, never>>,
];
```

`T[0]` would also work for `First`, but it gives `undefined` for an empty tuple.
:::

:::exercise Merge two objects
Write `Merge<A, B>` in which the properties of `B` win.

**Solution**

```ts
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

type Merge<A, B> = {
  [K in keyof A | keyof B]: K extends keyof B ? B[K] : K extends keyof A ? A[K] : never;
};

type Tests = [
  Expect<Equal<Merge<{ a: 1; b: 1 }, { b: 2; c: 2 }>, { a: 1; b: 2; c: 2 }>>,
];
```

This maps over the union of both key sets and asks for each key who owns it. (It loses optional markers, because it is not homomorphic. `Omit<A, keyof B> & B` keeps them.)
:::

:::exercise Tuple to object
Turn `["a", "b"]` into `{ a: "a"; b: "b" }`.

**Solution**

```ts
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

type TupleToObject<T extends readonly PropertyKey[]> = { [K in T[number]]: K };

type Tests = [Expect<Equal<TupleToObject<["a", "b"]>, { a: "a"; b: "b" }>>];
```

`T[number]` is the union of the elements, and a mapped type accepts any union of keys.
:::

## Medium

:::exercise Is it a union?
Write `IsUnion<T>`.

**Solution**

```ts
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

type IsUnion<T, Copy = T> =
  [T] extends [never] ? false
  : T extends unknown ? ([Copy] extends [T] ? false : true) : never;

type Tests = [
  Expect<Equal<IsUnion<"a" | "b">, true>>,
  Expect<Equal<IsUnion<string>, false>>,
  Expect<Equal<IsUnion<never>, false>>,
];
```

Distribution splits `T` into its members, while `Copy` remains whole. If the whole does not fit into a single member, there was more than one.
:::

:::exercise Union to intersection
Turn `{ a: 1 } | { b: 2 }` into `{ a: 1 } & { b: 2 }`.

**Solution**

```ts
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

type UnionToIntersection<U> =
  (U extends unknown ? (value: U) => void : never) extends (value: infer I) => void ? I : never;

type Tests = [
  Expect<Equal<UnionToIntersection<{ a: 1 } | { b: 2 }>, { a: 1 } & { b: 2 }>>,
];
```

The union becomes a union of functions. One parameter that suits **all** of those functions must satisfy every one of them, because parameters are contravariant. So `infer I` gives the intersection.
:::

:::exercise Trim and split a list
Turn `"red, green ,blue"` into the tuple `["red", "green", "blue"]`.

**Solution**

```ts
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

type Trim<S extends string> = S extends ` ${infer R}` | `${infer R} ` ? Trim<R> : S;
type List<S extends string> =
  S extends `${infer Head},${infer Tail}` ? [Trim<Head>, ...List<Tail>] : [Trim<S>];

type Tests = [Expect<Equal<List<"red, green ,blue">, ["red", "green", "blue"]>>];
```

Two small types with one job each are easier to read than one that does everything.
:::

:::exercise Make some keys nullable
Write `Nullify<T, K>` that adds `null` to the chosen keys and leaves the others, including their modifiers, as they are.

**Solution**

```ts
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

type Nullify<T, K extends keyof T> = { [P in keyof T]: P extends K ? T[P] | null : T[P] };

type Tests = [
  Expect<Equal<Nullify<{ a: 1; readonly b?: 2 }, "a">, { a: 1 | null; readonly b?: 2 }>>,
];
```

Mapping over `keyof T` copies `readonly` and `?` for you.
:::

## Hard

:::exercise A typed `get` with array indexes
Extend the path type so that `"users.0.name"` works.

**Solution**

```ts
type Get<T, P extends string> =
  P extends `${infer Key}.${infer Rest}` ? Get<Step<T, Key>, Rest> : Step<T, P>;
type Step<T, Key extends string> =
  Key extends keyof T ? T[Key]
  : T extends readonly (infer Item)[] ? (Key extends `${number}` ? Item | undefined : undefined)
  : undefined;

type Data = { users: { name: string }[]; total: number };
type A = Get<Data, "total">;
//   ^? type A = number
type B = Get<Data, "users.0">;
//   ^? type B = {
//          name: string;
//      } | undefined
type C = Get<Data, "nothing.here">;
//   ^? type C = undefined
```

An index into an array may be out of range, so the honest answer includes `undefined`.
:::

:::exercise Exhaustive matcher
Write `match(value).with(tag, fn)….done()` for a discriminated union, where `done()` is an error while cases are missing.

**Solution**

```ts
type Tagged = { kind: string };

class Matcher<All extends Tagged, Left extends Tagged, Out = never> {
  declare readonly left: Left; // only for the compiler
  #value: All;
  #result: { out: unknown } | undefined;
  constructor(value: All, result?: { out: unknown }) {
    this.#value = value;
    this.#result = result;
  }
  with<K extends Left["kind"], R>(kind: K, fn: (value: Extract<All, { kind: K }>) => R) {
    const hit = !this.#result && this.#value.kind === kind;
    const result = hit
      ? { out: fn(this.#value as Extract<All, { kind: K }>) }
      : this.#result;
    return new Matcher<All, Exclude<Left, { kind: K }>, Out | R>(this.#value, result);
  }
  done(this: Matcher<All, never, Out>): Out {
    return this.#result?.out as Out;
  }
}
const match = <T extends Tagged>(value: T) => new Matcher<T, T>(value);

type Shape = { kind: "circle"; r: number } | { kind: "square"; side: number };
const describe = (s: Shape) =>
  match(s)
    .with("circle", (c) => `circle ${c.r}`)
    .with("square", (q) => q.side)
    .done();
//   ^? (method) Matcher<Shape, never, string | number>.done(this: Matcher<Shape, never,
//        string | number>): string | number
console.log(describe({ kind: "square", side: 3 }));

// Error: The 'this' context of type 'Matcher<Shape, { kind: "square"; side: number; },
//        number>' is not assignable to method's 'this' of type 'Matcher<Shape, never,
//        number>'.
match({ kind: "circle", r: 1 } as Shape).with("circle", () => 1).done();
```

```text
3
```

`Left` shrinks with every `with`, and `done` can only be called when it is `never`. The declared field `left` gives the compiler something to compare; a type
parameter that no property uses would be ignored. Libraries such as `ts-pattern` are built on this idea.
:::

## Practice

:::question Q1. Why does `Equal` not simply test `A extends B` and `B extends A`?
**Answer:** That tests assignability in both directions, and `any` passes against everything. The function trick compares the types for identity, so `any` and `string` count as different, and so do `{ a: 1 }` and `{ readonly a: 1 }`.
:::

:::question Q2. Which tool do you need for "remove all methods from a type"?
**Answer:** A mapped type with an `as` clause whose condition gives `never` for functions.
:::

:::question Q3. A recursive type works for three items and fails for 200. What do you try?
**Answer:** Make it tail recursive with an accumulator. If it is still too deep, ask whether a plain `string` or an array type would do.
:::

:::question Q4. Why does wrapping in `[T]` appear in so many solutions?
**Answer:** It switches off distribution, which is needed when asking about a union as a whole, and when testing for `never`.
:::

:::question Q5. What does contravariance have to do with `UnionToIntersection`?
**Answer:** `infer` in a parameter position collects candidates that must satisfy all the functions, which makes an intersection. In a return position you would get a union.
:::

:::question Q6. How would you explain to a colleague that a clever type should be removed?
**Answer:** Ask which real mistake it catches, how often it needs changes, how readable its errors are, and whether it slows the editor. If the answers are poor, a simpler type plus a test is better.
:::

:::remember
- Test types with `Expect<Equal<…>>`, and write the tests first.
- Match the wording of the problem to a tool: mapped, conditional, `infer`, recursion, template, distribution.
- Name the steps and hover each one.
- Check `never`, `any`, empty tuples and optional properties.
- A type that nobody can maintain is worse than a simple one.
:::
