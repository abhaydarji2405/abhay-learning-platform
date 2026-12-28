# Recursive Types and Type-Level Programming

:::goals
- Model trees, menus and JSON with types that refer to themselves
- Write deep versions of `Partial` and `Readonly`
- Compute paths such as `"address.city"` for nested data
- Use tuples as lists: head, tail, reverse, length
- Understand recursion limits and tail recursion
- Judge when type-level programming is worth it
:::

## Types that contain themselves

:::eli10 Nesting dolls
Open a wooden doll and there is a smaller doll inside. Open that one, and there is another. You can describe all of them in one sentence: "a doll has a doll inside, or nothing". A recursive type is that sentence.
:::

```ts
type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

interface MenuItem {
  label: string;
  children?: MenuItem[];
}

const menu: MenuItem = {
  label: "Courses",
  children: [{ label: "TypeScript", children: [{ label: "Foundations" }] }, { label: "React" }],
};

const count = (item: MenuItem): number =>
  1 + (item.children ?? []).reduce((sum, child) => sum + count(child), 0);
console.log(count(menu));

const ok: Json = { tags: ["a", 1, null], nested: { deep: true } };
// Error: Type '{ when: Date; }' is not assignable to type 'Json'.
const bad: Json = { when: new Date() };
console.log(typeof ok, typeof bad);
```

```text
4
object object
```

`Json` is worth keeping in your project. It is a more honest type than `any` for "something that survives `JSON.stringify`".

## Deep utilities

`Partial` and `Readonly` stop at the first level. A type that calls itself goes all the way down:

```ts
type Primitive = string | number | boolean | bigint | symbol | null | undefined;
type Builtin = Primitive | Date | RegExp | ((...args: never[]) => unknown);

type DeepReadonly<T> =
  T extends Builtin ? T
  : T extends Map<infer K, infer V> ? ReadonlyMap<DeepReadonly<K>, DeepReadonly<V>>
  : T extends Set<infer U> ? ReadonlySet<DeepReadonly<U>>
  : { readonly [K in keyof T]: DeepReadonly<T[K]> };

type DeepPartial<T> =
  T extends Builtin ? T
  : T extends readonly unknown[] ? T // replace lists as a whole
  : { [K in keyof T]?: DeepPartial<T[K]> };

type Config = { server: { port: number; tags: string[] }; started: Date };

const config: DeepReadonly<Config> = { server: { port: 1, tags: ["a"] }, started: new Date(0) };
// Error: Cannot assign to 'port' because it is a read-only property.
config.server.port = 2;
// Error: Property 'push' does not exist on type 'readonly string[]'.
config.server.tags.push("b");

const patch: DeepPartial<Config> = { server: { port: 3000 } };
console.log(patch.server?.port);
```

```text
3000
```

:::warning Decide what counts as a leaf
Without the `Builtin` line, a `Date` would be taken apart into an object with optional methods. Every deep type needs a list of things it must not enter: dates, functions, maps, class instances.
:::

## Paths into nested data

:::eli10 Directions to a room
"Go to the house, then the kitchen, then the drawer." Written down: `house.kitchen.drawer`. The compiler can list all directions that lead somewhere, and tell you what you will find at the end.
:::

```ts
type Path<T> = T extends readonly unknown[] | Date | ((...args: never[]) => unknown)
  ? never
  : T extends object
    ? { [K in keyof T & string]: K | `${K}.${Path<T[K]>}` }[keyof T & string]
    : never;

type PathValue<T, P extends string> =
  P extends `${infer K}.${infer Rest}`
    ? K extends keyof T ? PathValue<T[K], Rest> : never
    : P extends keyof T ? T[P] : never;

type Settings = { theme: string; editor: { font: { size: number; name: string } } };
type AllPaths = Path<Settings>;
//   ^? type AllPaths = "theme" | "editor" | "editor.font" | "editor.font.size" |
//        "editor.font.name"

function get<T extends object, P extends Path<T>>(obj: T, path: P): PathValue<T, P> {
  const value = path.split(".").reduce<unknown>((o, key) => (o as Record<string, unknown>)[key], obj);
  return value as PathValue<T, P>;
}

const settings: Settings = { theme: "dark", editor: { font: { size: 14, name: "Mono" } } };
const size = get(settings, "editor.font.size");
//    ^? const size: number
console.log(size + 1);
// Error: Argument of type '"editor.font.weight"' is not assignable to parameter of type
//        '"theme" | "editor" | "editor.font" | "editor.font.size" | "editor.font.name"'.
get(settings, "editor.font.weight");
```

```text
15
```

Form libraries use this for field names such as `"address.city"`. The mapped type creates, for every key, the key itself plus the key joined with every path below it, and then collects them all into a union.

## Tuples as lists

With `infer` and spread, a tuple behaves like a list in a functional language:

```ts
type Head<T extends readonly unknown[]> = T extends readonly [infer H, ...unknown[]] ? H : never;
type Tail<T extends readonly unknown[]> = T extends readonly [unknown, ...infer R] ? R : [];
type Reverse<T extends readonly unknown[]> =
  T extends readonly [infer H, ...infer R] ? [...Reverse<R>, H] : [];
type Join<T extends readonly string[], Sep extends string> =
  T extends readonly [infer H extends string, ...infer R extends string[]]
    ? R["length"] extends 0 ? H : `${H}${Sep}${Join<R, Sep>}`
    : "";

type L = [1, 2, 3];
type A = [Head<L>, Tail<L>, Reverse<L>, L["length"]];
//   ^? type A = [1, [2, 3], [3, 2, 1], 3]
type B = Join<["a", "b", "c"], "/">;
//   ^? type B = "a/b/c"
```

`T["length"]` on a tuple is an exact number. That makes counting possible, since there is no arithmetic in the type system:

```ts
type BuildTuple<N extends number, Acc extends unknown[] = []> =
  Acc["length"] extends N ? Acc : BuildTuple<N, [...Acc, unknown]>;

type Add<A extends number, B extends number> =
  [...BuildTuple<A>, ...BuildTuple<B>]["length"];
type Sum = Add<20, 22>;
//   ^? type Sum = 42

type FixedArray<T, N extends number, Acc extends T[] = []> =
  Acc["length"] extends N ? Acc : FixedArray<T, N, [...Acc, T]>;
const rgb: FixedArray<number, 3> = [255, 0, 10];
// Error: Type '[number, number]' is not assignable to type '[number, number, number]'.
const tooShort: FixedArray<number, 3> = [255, 0];
console.log(rgb.length, tooShort.length);
```

```text
3 2
```

## Limits and tail recursion

:::eli10 A stack of plates
Every time a type calls itself, the compiler puts a plate on a stack. Too many plates and it all falls down, so there is a limit. If the last thing you do is hand your plate to the next person, the stack never grows.
:::

- Normal recursion stops at a depth of about 50. TypeScript 7 says "Instantiations of type 'X' appear infinitely circular"; older versions say "Type instantiation is excessively deep and possibly infinite".
- **Tail-recursive** conditional types, whose branch is directly the recursive call, may go to 1,000. The trick is to carry the result along in an extra parameter (an accumulator):

```ts
// not tail recursive: something is still done with the result
type Rev1<T extends unknown[]> = T extends [infer H, ...infer R] ? [...Rev1<R>, H] : [];

// tail recursive: the result travels in Acc
type Rev2<T extends unknown[], Acc extends unknown[] = []> =
  T extends [infer H, ...infer R] ? Rev2<R, [H, ...Acc]> : Acc;

type Same = [Rev1<[1, 2, 3]>, Rev2<[1, 2, 3]>];
//   ^? type Same = [[3, 2, 1], [3, 2, 1]]
```

When you hit the limit in application code, the answer is usually not a cleverer type but a simpler one.

## Is it worth it?

| Question | If yes | If no |
|---|---|---|
| Will many people call this? | A clever type pays off | Keep it simple |
| Does it catch mistakes that really happen? | Keep it | Remove it |
| Can a colleague change it in a year? | Fine | Add tests and comments, or simplify |
| Is the editor still fast? | Fine | Limit the depth |

Type-level programs are programs. They need names, small steps and tests. The chapter with challenges shows how to test types.

## Practice

:::question Q1. Why does `Json` not accept a `Date`?
**Answer:** A `Date` is an object with methods, and its properties are functions, which are not in the `Json` union. `JSON.stringify` would turn it into a string, so the type is right to reject it.
:::

:::question Q2. Why do deep utility types treat `Date` and functions specially?
**Answer:** They are objects as well, so a mapped type would walk into them and produce a strange object with the same methods. They should be kept as they are.
:::

:::question Q3. What is `["a", "b"]["length"]` as a type, and why is that useful?
**Answer:** The literal `2`. Tuples know their exact length, so they can be used to count.
:::

:::question Q4. What makes a conditional type tail recursive?
**Answer:** The recursive call is the entire result of a branch, with nothing wrapped around it. The compiler can then reuse the same "plate" and allows up to 1,000 steps.
:::

:::question Q5. You see "Type instantiation is excessively deep and possibly infinite". What do you check?
**Answer:** Whether the recursion has an end, whether some input (such as `any`, or a type that refers to itself) never reaches it, and whether an accumulator or a depth limit is needed.
:::

:::question Q6. Name one good and one bad use of path types.
**Answer:** Good: field names in a form library, where typos in strings are common. Bad: huge generated API types with cycles, where the union explodes and the editor becomes slow.
:::

:::exercise Flatten a nested array type
Write `DeepFlat<T>` that gives the innermost element type of any nested array, and a function that flattens the value.

**Solution**

```ts
type DeepFlat<T> = T extends readonly (infer U)[] ? DeepFlat<U> : T;

function flatten<T>(value: readonly T[]): DeepFlat<T>[] {
  return value.flat(Infinity) as DeepFlat<T>[];
}

const flat = flatten([1, [2, [3, ["x"]]]]);
//    ^? const flat: (string | number)[]
console.log(flat);
```

```text
[ 1, 2, 3, 'x' ]
```

The conditional distributes over the union of element types, so strings and numbers are both found.
:::

:::exercise A comment tree
Write a recursive `Comment_` type and a function `findPath(comments, id)` that returns the list of authors from the top to the comment, or `null`.

**Solution**

```ts
interface Comment_ {
  id: number;
  author: string;
  replies: Comment_[];
}

function findPath(comments: Comment_[], id: number): string[] | null {
  for (const c of comments) {
    if (c.id === id) return [c.author];
    const below = findPath(c.replies, id);
    if (below) return [c.author, ...below];
  }
  return null;
}

const thread: Comment_[] = [
  { id: 1, author: "Ana", replies: [{ id: 2, author: "Bo", replies: [] }] },
  { id: 3, author: "Cy", replies: [] },
];
console.log(findPath(thread, 2), findPath(thread, 9));
```

```text
[ 'Ana', 'Bo' ] null
```

The recursive function has the same shape as the recursive type: one case for "found here" and one for "look below".
:::

:::exercise Limit the depth
Change `Path<T>` so that it goes at most three levels deep.

**Solution**

```ts
type Path<T, Depth extends unknown[] = []> = Depth["length"] extends 3
  ? never
  : T extends object
    ? {
        [K in keyof T & string]: K | `${K}.${Path<T[K], [...Depth, unknown]>}`;
      }[keyof T & string]
    : never;

type Tree = { value: 1; next: Tree };
type P = Path<Tree>;
//   ^? type P = "value" | "next" | "next.value" | "next.next" | "next.next.value" |
//        "next.next.next"
```

The tuple `Depth` grows by one at each level and its length is the counter. Without it, the self-referencing `Tree` would never end.
:::

:::remember
- A type may refer to itself: JSON, menus, comment threads.
- Deep utilities need a list of leaves (dates, functions, maps) where they stop.
- Path types join keys with template literals and collect them in a union.
- Tuples can count: `T["length"]` is exact.
- Use an accumulator for tail recursion (1,000 steps instead of about 50), and a depth counter for cycles.
- Clever types must earn their place.
:::
