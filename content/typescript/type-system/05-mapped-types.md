# Mapped Types

:::goals
- Read and write `{ [K in Keys]: … }`
- Add and remove `?` and `readonly` with `+` and `-`
- Rename and filter keys with `as`
- Turn an object type into a union and back
- Understand homomorphic mapped types, and how arrays and tuples behave
:::

## A loop over keys

:::eli10 A stamp for every page
You have a notebook with ten pages and a stamp. You go through it page by page and put the stamp on each. A mapped type goes through the keys of a type one by one and does the same thing to each.
:::

```ts
type Flags<T> = { [K in keyof T]: boolean };

type Settings = { theme: string; fontSize: number };
type Visible = Flags<Settings>;
//   ^? type Visible = {
//          theme: boolean;
//          fontSize: boolean;
//      }
```

Read it as: "for each key `K` in the keys of `T`, make a property `K` whose type is `boolean`". Inside, `T[K]` is the original type of the property:

```ts
type Getters<T> = { [K in keyof T]: () => T[K] };
type Nullable<T> = { [K in keyof T]: T[K] | null };

type Settings = { theme: string; fontSize: number };
const g: Getters<Settings> = { theme: () => "dark", fontSize: () => 14 };
const n: Nullable<Settings> = { theme: null, fontSize: 14 };
console.log(g.theme(), n.theme);
```

```text
dark null
```

The part after `in` can be any union of keys, not only `keyof T`:

```ts
type Weekday = "mon" | "tue" | "wed";
type Hours = { [D in Weekday]?: [open: number, close: number] };
const shop: Hours = { mon: [9, 17] };
console.log(shop.mon?.[1], shop.tue);
```

```text
17 undefined
```

## Modifiers

`?` and `readonly` can be added (`+`, the default) or removed (`-`):

```ts
type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type Concrete<T> = { [K in keyof T]-?: T[K] };
type Locked<T> = { +readonly [K in keyof T]+?: T[K] };

type Row = { readonly id: string; note?: string };
type A = Mutable<Row>;
//   ^? type A = {
//          id: string;
//          note?: string | undefined;
//      }
type B = Concrete<Row>;
//   ^? type B = {
//          readonly id: string;
//          note: string;
//      }
type C = Locked<Row>;
//   ^? type C = {
//          readonly id?: string | undefined;
//          readonly note?: string | undefined;
//      }
```

`-?` also removes `undefined` from the property's type, which is exactly how `Required` works.

:::concept Homomorphic mapped types
When you write `[K in keyof T]`, the result **copies** the modifiers of `T`: an optional property stays optional. This is called a homomorphic mapped type. When you map over a plain union of keys (`[K in "a" | "b"]`), there is nothing to copy, so all properties are
required. That is why `Pick` keeps `?` but `Record` does not.
:::

## Renaming keys with `as`

:::eli10 New name tags at the door
Each guest gets a new name tag when they come in: "Ana" becomes "getAna". If the tag you hand over is blank (`never`), the guest does not come in.
:::

```ts
type Getters<T> = {
  [K in keyof T & string as `get${Capitalize<K>}`]: () => T[K];
};

type UserGetters = Getters<{ name: string; age: number }>;
//   ^? type UserGetters = {
//          getName: () => string;
//          getAge: () => number;
//      }
```

The `as` clause computes the new key. If it gives `never`, the property is dropped, which makes `as` a **filter** as well:

```ts
type OnlyStrings<T> = { [K in keyof T as T[K] extends string ? K : never]: T[K] };
type WithoutMethods<T> = {
  [K in keyof T as T[K] extends (...args: never[]) => unknown ? never : K]: T[K];
};

interface User {
  id: number;
  name: string;
  city: string;
  save(): void;
}
type Text = OnlyStrings<User>;
//   ^? type Text = {
//          name: string;
//          city: string;
//      }
type Data = WithoutMethods<User>;
//   ^? type Data = {
//          id: number;
//          name: string;
//          city: string;
//      }
```

You can also map over a union of **objects** and take the key from inside each one. This turns a discriminated union into a lookup table:

```ts
type Event_ =
  | { type: "login"; user: string }
  | { type: "score"; points: number };

type Handlers = {
  [E in Event_ as E["type"]]: (event: E) => string;
};

const handlers: Handlers = {
  login: (e) => `${e.user} logged in`,
  score: (e) => `${e.points} points`,
};

function handle<T extends Event_["type"]>(event: Extract<Event_, { type: T }>): string {
  const handler = handlers[event.type as T] as (e: typeof event) => string;
  return handler(event);
}
console.log(handle({ type: "score", points: 3 }), "/", handle({ type: "login", user: "Ana" }));
```

```text
3 points / Ana logged in
```

Each handler receives exactly its own event type. If you add an event to the union, the `handlers` object is an error until you handle it.

## From object to union

Map every key to something, then read all values with `[keyof T]`:

```ts
type Settings = { theme: "light" | "dark"; fontSize: number };

type ChangeOf<T> = { [K in keyof T]: { key: K; value: T[K] } }[keyof T];
type Change = ChangeOf<Settings>;
//   ^? type Change = {
//          key: "theme";
//          value: "light" | "dark";
//      } | {
//          key: "fontSize";
//          value: number;
//      }

const apply = (change: Change) =>
  change.key === "fontSize" ? change.value.toFixed(1) : change.value.toUpperCase();
console.log(apply({ key: "fontSize", value: 14 }), apply({ key: "theme", value: "dark" }));
```

```text
14.0 DARK
```

Step by step: first an object `{ theme: { key: "theme"; … }; fontSize: { key: "fontSize"; … } }`, then the union of its two values. It is the most useful trick in this chapter, and you will see it in reducers, forms and event systems.

:::warning Optional properties add `undefined`
If `Settings` had optional keys, the union would contain `undefined`, because the modifiers are copied. Write `[K in keyof T]-?:` to avoid it.
:::

## Arrays and tuples

A homomorphic mapped type over an array maps its **elements**, not `length` or `push`:

```ts
type Promised<T> = { [K in keyof T]: Promise<T[K]> };

type List = Promised<string[]>;
//   ^? type List = Promise<string>[]
type Tuple = Promised<[string, number]>;
//   ^? type Tuple = [Promise<string>, Promise<number>]

declare function all<T extends readonly unknown[]>(items: readonly [...{ [K in keyof T]: () => T[K] }]): T;
const values = all([() => 1, () => "two"]);
//    ^? const values: [number, string]
```

The compiler also works **backwards** here: from a tuple of functions, it infers the tuple of results. That is how `Promise.all` and `useQueries` keep the type of each position.

## A complete example: form state

```ts
type FieldState<V> = { value: V; error?: string; touched: boolean };
type FormState<T> = { [K in keyof T]: FieldState<T[K]> };
type Validators<T> = { [K in keyof T]?: (value: T[K]) => string | undefined };

function createForm<T extends object>(initial: T, validators: Validators<T>) {
  const state = {} as FormState<T>;
  for (const key in initial) state[key] = { value: initial[key], touched: false };

  return {
    state,
    set<K extends keyof T>(key: K, value: T[K]) {
      state[key] = { value, touched: true, error: validators[key]?.(value) };
    },
  };
}

const form = createForm(
  { name: "", age: 0 },
  { age: (n) => (n < 18 ? "Must be an adult" : undefined) },
);
form.set("age", 12);
form.set("name", "Ana");
console.log(form.state.age, form.state.name.touched);
// Error: Argument of type 'string' is not assignable to parameter of type 'number'.
form.set("age", "12");
```

```text
{ value: 12, touched: true, error: 'Must be an adult' } true
```

One plain object describes the whole form. The state, the validators and the setter are all derived from it.

## Practice

:::question Q1. What does `[K in keyof T]-?: T[K]` do?
**Answer:** It copies `T` and removes the `?` from each property, along with the `undefined` that the `?` added. That is `Required<T>`.
:::

:::question Q2. How do you remove a property while mapping?
**Answer:** Give the key the type `never` in the `as` clause: `[K in keyof T as K extends "id" ? never : K]: T[K]`.
:::

:::question Q3. Why does `Pick` keep optional properties optional, but `Record` does not?
**Answer:** `Pick` maps over keys that come from `keyof T`, so it is homomorphic and copies modifiers. `Record` maps over any union of keys, and there is no original property to copy from.
:::

:::question Q4. What does this produce?
```ts nocheck norun
type X = { [K in "a" | "b"]: K }["a" | "b"];
```
**Answer:** `"a" | "b"`. The mapped type gives `{ a: "a"; b: "b" }`, and reading both keys gives the union of the values.
:::

:::question Q5. What happens when you map over a tuple with `[K in keyof T]`?
**Answer:** You get a tuple of the same length with each element transformed. Methods such as `push` are left alone.
:::

:::question Q6. Why is `keyof T & string` needed in `` `get${Capitalize<K>}` ``?
**Answer:** Keys may be strings, numbers or symbols. `Capitalize` and template literals here need a string, so the intersection drops the others.
:::

:::exercise Event handler props
From `{ click: MouseData; focus: void }` create `{ onClick?: (data: MouseData) => void; onFocus?: () => void }`.

**Solution**

```ts
type EventProps<T> = {
  [K in keyof T & string as `on${Capitalize<K>}`]?: T[K] extends void
    ? () => void
    : (data: T[K]) => void;
};

type Props = EventProps<{ click: { x: number }; focus: void }>;
const props: Props = { onClick: (d) => console.log("x is", d.x) };
props.onClick?.({ x: 4 });
props.onFocus?.();
```

```text
x is 4
```

The new keys, the optional marker and the shape of each callback are all computed.
:::

:::exercise Deep getters object
Write a function `lazy(obj)` that returns an object in which each property is a function returning the original value, with a precise type.

**Solution**

```ts
type Lazy<T> = { readonly [K in keyof T]: () => T[K] };

function lazy<T extends object>(obj: T): Lazy<T> {
  const entries = Object.entries(obj).map(([key, value]) => [key, () => value]);
  return Object.fromEntries(entries) as Lazy<T>;
}

const l = lazy({ name: "Ana", tags: ["a"] });
const tags = l.tags();
//    ^? const tags: string[]
console.log(l.name(), tags);
```

```text
Ana [ 'a' ]
```

`Object.fromEntries` loses the exact keys, so the function ends with an assertion. The mapped type is what makes the assertion precise.
:::

:::exercise Diff of two objects
Write `diff(a, b)` that returns, for each changed key, `{ from, to }` with the right value types.

**Solution**

```ts
type Diff<T> = { [K in keyof T]?: { from: T[K]; to: T[K] } };

function diff<T extends object>(a: T, b: T): Diff<T> {
  const result: Diff<T> = {};
  for (const key in a) {
    if (!Object.is(a[key], b[key])) result[key] = { from: a[key], to: b[key] };
  }
  return result;
}

const d = diff({ name: "Ana", age: 30 }, { name: "Ana", age: 31 });
console.log(d, d.age && d.age.to - d.age.from);
```

```text
{ age: { from: 30, to: 31 } } 1
```

`d.age.to` is a `number`, so the subtraction compiles. The same type describes audit logs and "unsaved changes" banners.
:::

:::remember
- `{ [K in Keys]: X }` is a loop over keys that builds an object type.
- `+` and `-` add or remove `?` and `readonly`.
- `as` renames keys. Producing `never` removes them.
- `{ [K in keyof T]: … }[keyof T]` turns an object into a union.
- Mapping over `keyof T` copies modifiers and works on arrays and tuples.
:::
