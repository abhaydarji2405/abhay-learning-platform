# Generics: First Steps

:::goals
- Explain what problem generics solve that `any` and unions do not
- Write generic functions and let the compiler infer the type argument
- Limit a type parameter with `extends`
- Write generic types, interfaces and classes
- Use `keyof` to read properties safely
- Know when a generic is not needed
:::

## The problem

:::eli10 A box that remembers
You put a toy car into a magic box and close it. When you open it later, the label still says "toy car". If you had put in a sandwich, the
label would say "sandwich". The box works for everything, and it remembers what you put in. A generic is that label.
:::

You want a function that returns the first item of any list. Without generics, you have two bad options:

```ts
function firstAny(items: any[]): any {
  return items[0];
}
function firstUnknown(items: unknown[]): unknown {
  return items[0];
}
const a = firstAny([1, 2]);
//    ^? const a: any
const b = firstUnknown([1, 2]);
//    ^? const b: unknown
```

`any` forgets everything and `unknown` is safe but useless. A **type parameter** connects the input to the output:

```ts
function first<T>(items: T[]): T | undefined {
  return items[0];
}

const n = first([1, 2, 3]);
//    ^? const n: number | undefined
const s = first(["a", "b"]);
//    ^? const s: string | undefined
console.log(n, s);
```

```text
1 a
```

Read `<T>` as: "for some type T, which I will learn when you call me". `T` is a **parameter for types**, as `items` is a parameter for values.
When you call `first([1, 2, 3])`, the compiler sees numbers and fills in `T = number`. You could write `first<number>([1, 2, 3])`, but you rarely
need to.

:::note Names
`T` is only a habit. In real code, a descriptive name helps when there is more than one: `<Item, Key>`.
:::

## Several type parameters

```ts
function mapValues<Input, Output>(items: Input[], change: (item: Input) => Output): Output[] {
  const result: Output[] = [];
  for (const item of items) result.push(change(item));
  return result;
}

const lengths = mapValues(["pear", "fig"], (word) => word.length);
//    ^? const lengths: number[]
const pair = <A, B>(a: A, b: B): [A, B] => [a, b];
const p = pair("age", 31);
//    ^? const p: [string, number]
console.log(lengths, p);
```

```text
[ 4, 3 ] [ 'age', 31 ]
```

In the first call, `Input` comes from the array. That tells the compiler what `word` is, and the callback's result gives `Output`. Nobody wrote a type.

## Constraints: "any type, as long as…"

:::eli10 "Must be taller than this line"
A ride is open to everyone taller than the line on the wall. It does not matter who you are; it matters that you reach the line. `extends` draws the line.
:::

```ts
function longest<T>(a: T, b: T): T {
  // Error: Property 'length' does not exist on type 'T'.
  return a.length >= b.length ? a : b;
}
```

`T` could be anything, including a number, which has no `length`. State the minimum you need:

```ts
function longest<T extends { length: number }>(a: T, b: T): T {
  return a.length >= b.length ? a : b;
}
console.log(longest("pear", "fig"), longest([1], [2, 3]));
// Error: Argument of type 'number' is not assignable to parameter of type '{ length:
//        number; }'.
longest(10, 20);
```

```text
pear [ 2, 3 ]
```

Why not simply write `(a: { length: number }, b: { length: number }): { length: number }`? Because the result would be only "something with a length". With
`T`, a string goes in and a **string** comes out.

## `keyof`: safe property names

:::eli10 The labels on the drawers
You may only ask for a drawer that is really in the cupboard. If there is no "socks" drawer, the shopkeeper tells you right away.
:::

`keyof T` is the union of the property names of `T`. With it you can write a function that takes a key and knows the type of the value:

```ts
type User = { name: string; age: number };
type UserKey = keyof User; // "name" | "age"

function get<T, K extends keyof T>(obj: T, key: K): T[K] {
  return obj[key];
}

const user: User = { name: "Ana", age: 31 };
const age = get(user, "age");
//    ^? const age: number
console.log(age);
// Error: Argument of type '"email"' is not assignable to parameter of type 'keyof User'.
get(user, "email");
```

```text
31
```

`T[K]` means "the type of property K in T". This pattern, `<T, K extends keyof T>`, is behind `Pick`, form libraries, table components and typed stores. It
is worth learning by heart.

## Generic types

Types can have parameters too. You have already used one: `Array<number>`.

```ts
type ApiResponse<Data> = {
  status: number;
  data: Data;
  receivedAt: string;
};

interface Page<Item> {
  items: Item[];
  next: string | null;
}

type Course = { slug: string; hours: number };
const response: ApiResponse<Page<Course>> = {
  status: 200,
  receivedAt: "10:00",
  data: { items: [{ slug: "typescript", hours: 40 }], next: null },
};
console.log(response.data.items[0].slug);
```

```text
typescript
```

A type parameter can have a default, which saves typing in the common case:

```ts
type Result<T, E = Error> = { ok: true; value: T } | { ok: false; error: E };
const good: Result<number> = { ok: true, value: 1 };
const bad: Result<number, string> = { ok: false, error: "no" };
console.log(good.ok, bad.ok);
```

```text
true false
```

## Generic classes

```ts
class Stack<T> {
  #items: T[] = [];
  push(item: T): void {
    this.#items.push(item);
  }
  pop(): T | undefined {
    return this.#items.pop();
  }
  get size(): number {
    return this.#items.length;
  }
}

const history = new Stack<string>();
history.push("/home");
history.push("/about");
console.log(history.pop(), history.size);
// Error: Argument of type 'number' is not assignable to parameter of type 'string'.
history.push(404);
```

```text
/about 1
```

Here you must write `<string>`, because an empty stack gives the compiler nothing to infer from. The built-in `Map<K, V>`, `Set<T>` and `Promise<T>` work the
same way.

## When not to use a generic

:::eli10 A name tag for nobody
If you write a name tag and nobody ever reads it, you did not need it.
:::

A type parameter is useful when it appears **at least twice**: it links two places. If it appears once, it links nothing:

```ts
function printBad<T>(value: T): void { console.log(value); }        // T is used once
function print(value: unknown): void { console.log(value); }        // same thing, simpler

function sizeBad<T extends string[]>(list: T): number { return list.length; }
function size(list: string[]): number { return list.length; }       // same thing, simpler
print(size(["a", "b"]));
```

```text
2
```

:::warning A generic that lies
`function parse<T>(json: string): T { return JSON.parse(json); }` looks elegant. `T` appears only in the return type, so nothing is checked: it is an
assertion in disguise. Return `unknown`, or take a validator as an argument.
:::

## Practice

:::question Q1. What is the difference between `function f(x: any): any` and `function f<T>(x: T): T`?
**Answer:** The first forgets the type: the result is `any` and nothing after it is checked. The second links input and output: give it a `number` and you get a
`number` back.
:::

:::question Q2. What does `T extends { id: string }` mean?
**Answer:** `T` may be any type that has at least a string `id`. Inside the function you may use `id`, and the caller still gets the full original type back.
:::

:::question Q3. What is `keyof { a: number; b: string }`?
**Answer:** `"a" | "b"`, a union of the property names as literal types.
:::

:::question Q4. When must you write the type argument yourself?
**Answer:** When there is nothing to infer it from, such as `new Set<string>()`, `useState<User | null>(null)`, or when you want a wider type than the one that
would be inferred.
:::

:::question Q5. Is this generic useful? `function log<T>(x: T): void`
**Answer:** No. `T` is used once and links nothing. `x: unknown` says the same thing more clearly.
:::

:::question Q6. What is the return type of `get(user, "name")` with `get<T, K extends keyof T>(obj: T, key: K): T[K]`?
**Answer:** `string`, the type of `name`. `K` is inferred as the literal `"name"`, so `T[K]` is `User["name"]`.
:::

:::exercise groupBy
Write `groupBy(items, getKey)` that returns a `Map` from key to the list of items with that key.

**Solution**

```ts
function groupBy<Item, Key>(items: readonly Item[], getKey: (item: Item) => Key): Map<Key, Item[]> {
  const groups = new Map<Key, Item[]>();
  for (const item of items) {
    const key = getKey(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

const byLength = groupBy(["fig", "pear", "kiwi"], (w) => w.length);
//    ^? const byLength: Map<number, string[]>
console.log(byLength.get(4));
```

```text
[ 'pear', 'kiwi' ]
```

`Item` links the list, the callback and the result. `Key` links the callback's result with the map's keys.
:::

:::exercise pluck
Write `pluck(items, key)` that takes a list of objects and returns the values of one property, correctly typed.

**Solution**

```ts
function pluck<T, K extends keyof T>(items: readonly T[], key: K): T[K][] {
  return items.map((item) => item[key]);
}

const courses = [{ title: "Types", hours: 8 }, { title: "React", hours: 12 }];
const hours = pluck(courses, "hours");
//    ^? const hours: number[]
console.log(hours, pluck(courses, "title"));
```

```text
[ 8, 12 ] [ 'Types', 'React' ]
```

`T[K][]` reads as "an array of: the type of property K in T".
:::

:::exercise A cache with a time limit
Write a class `Cache<V>` with `set(key, value)` and `get(key)`. Values older than `ttl` milliseconds are treated as missing. Accept a `now` function so that it
can be tested.

**Solution**

```ts
class Cache<V> {
  #store = new Map<string, { value: V; at: number }>();
  #ttl: number;
  #now: () => number;
  constructor(ttl: number, now: () => number = Date.now) {
    this.#ttl = ttl;
    this.#now = now;
  }
  set(key: string, value: V): void {
    this.#store.set(key, { value, at: this.#now() });
  }
  get(key: string): V | undefined {
    const hit = this.#store.get(key);
    return hit && this.#now() - hit.at < this.#ttl ? hit.value : undefined;
  }
}

let clock = 0;
const cache = new Cache<number>(100, () => clock);
cache.set("answer", 42);
console.log(cache.get("answer"));
clock = 150;
console.log(cache.get("answer"));
```

```text
42
undefined
```

The class works for any value type, and `get` returns exactly the type that went in, or `undefined`.
:::

:::remember
- A type parameter is a variable for types. It links inputs to outputs.
- Let the compiler infer it; write it only when there is nothing to infer from.
- `T extends X` sets a minimum; the full type is kept.
- `<T, K extends keyof T>` with `T[K]` gives type-safe property access.
- If a type parameter appears only once, you probably do not need it.
:::
