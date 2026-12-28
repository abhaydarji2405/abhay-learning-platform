# keyof, typeof and Indexed Access

:::goals
- Read the keys of a type with `keyof` and the type of a value with `typeof`
- Look up property types with `T[K]`, including nested and array types
- Derive types from constants so that code has one source of truth
- Write getters, setters and update functions that link a key to its value
- Handle `keyof` on unions, index signatures and arrays
:::

## Three small tools that work together

:::eli10 The cupboard with labels
`typeof` takes a photo of a cupboard. `keyof` reads the labels on its drawers. `T[K]` tells you what kind of thing is inside one drawer. With these three you can describe any cupboard without measuring it yourself.
:::

```ts
const settings = { theme: "dark", fontSize: 14, plugins: ["git", "spell"] };

type Settings = typeof settings;
type Key = keyof typeof settings;
//   ^? type Key = "fontSize" | "plugins" | "theme"
type Font = Settings["fontSize"];
//   ^? type Font = number
type Plugin = Settings["plugins"][number];
//   ^? type Plugin = string
type Mixed = Settings["theme" | "fontSize"];
//   ^? type Mixed = string | number
```

- `keyof T` gives a union of the property names.
- `T["name"]` gives the type of one property, and `T["a" | "b"]` the union of two.
- `T[number]` gives the element type of an array.
- `T[keyof T]` gives the union of **all** value types.

The quotes matter: `Settings["theme"]` uses a literal **type**. `Settings[theme]` would look for a type called `theme`.

## Derive, do not repeat

:::eli10 One master key list
If the caretaker keeps one list of keys and everybody copies from it, the copies are right. If five people keep their own list, four are wrong by Friday.
:::

Types that repeat the same information drift apart. Derive them:

```ts
interface Order {
  id: string;
  status: "open" | "paid" | "shipped";
  customer: { name: string; address: { city: string; zip: string } };
  lines: { sku: string; quantity: number }[];
}

type Status = Order["status"];
//   ^? type Status = "open" | "paid" | "shipped"
type Address = Order["customer"]["address"];
//   ^? type Address = {
//          city: string;
//          zip: string;
//      }
type Line = Order["lines"][number];
//   ^? type Line = {
//          sku: string;
//          quantity: number;
//      }

const shipping = (address: Address, lines: Line[]): string =>
  `${lines.length} parcels to ${address.city}`;
console.log(shipping({ city: "Pune", zip: "411001" }, [{ sku: "A", quantity: 1 }]));
```

```text
1 parcels to Pune
```

The same works for functions you did not write:

```ts
declare function createClient(options: { url: string; retries?: number }): {
  get(path: string): Promise<{ status: number }>;
};

type Options = Parameters<typeof createClient>[0];
//   ^? type Options = {
//          url: string;
//          retries?: number;
//      }
type Client = ReturnType<typeof createClient>;
type GetResult = Awaited<ReturnType<Client["get"]>>;
//   ^? type GetResult = {
//          status: number;
//      }
```

A library may forget to export the type of its options. You never need to copy it by hand.

## Linking a key to its value

:::eli10 The right plug for each socket
If you choose the round socket, you need the round plug. It is not enough that the plug is *some* plug that exists in the house.
:::

This setter looks fine but is too loose:

```ts
type Form = { name: string; age: number; subscribed: boolean };

function setLoose(form: Form, key: keyof Form, value: Form[keyof Form]) {
  return { ...form, [key]: value };
}
const form: Form = { name: "Ana", age: 31, subscribed: true };
console.log(setLoose(form, "age", "very old")); // compiles, and is wrong
```

```text
{ name: 'Ana', age: 'very old', subscribed: true }
```

`value` may be **any** of the value types, whatever the key is. Add a type parameter to connect the two:

```ts
type Form = { name: string; age: number; subscribed: boolean };

function set<K extends keyof Form>(form: Form, key: K, value: Form[K]): Form {
  return { ...form, [key]: value };
}
const form: Form = { name: "Ana", age: 31, subscribed: true };
console.log(set(form, "age", 32));
// Error: Argument of type 'string' is not assignable to parameter of type 'number'.
set(form, "age", "very old");
```

```text
{ name: 'Ana', age: 32, subscribed: true }
```

At the call, `K` becomes `"age"`, so `Form[K]` becomes `number`. You will use this pattern for form handlers, stores, translation functions and event emitters.

:::warning Inside the function, `K` is still unknown
Within `set`, `Form[K]` could be any of the three types, so `if (key === "age") value.toFixed()` does not narrow `value`. Checking one variable does not narrow another one that is only linked by a generic. A union of tuples
(`[key: "age", value: number] | …`) narrows both.
:::

```ts
type Form = { name: string; age: number };
type Change = { [K in keyof Form]: [key: K, value: Form[K]] }[keyof Form];
//   ^? type Change = [key: "name", value: string] | [key: "age", value: number]

function describe(...[key, value]: Change): string {
  return key === "age" ? `age is ${value.toFixed(0)}` : `name is ${value.toUpperCase()}`;
}
console.log(describe("age", 30.7), "/", describe("name", "ana"));
```

```text
age is 31 / name is ANA
```

The type `Change` builds one tuple per key and then collects them with `[keyof Form]`. The mapped types chapter explains that trick step by step.

## `keyof` in special cases

### Unions and intersections

```ts
type Cat = { name: string; meow: () => void };
type Dog = { name: string; bark: () => void };

type Shared = keyof (Cat | Dog);
//   ^? type Shared = "name"
type All = keyof (Cat & Dog);
//   ^? type All = "name" | "meow" | "bark"
```

For a union you only get the **common** keys, because only those are safe to read. To get the keys of every member, distribute over the union:

```ts
type AllKeys<T> = T extends unknown ? keyof T : never;
type Keys = AllKeys<{ a: 1; b: 2 } | { a: 1; c: 3 }>;
//   ^? type Keys = "a" | "b" | "c"
```

### Index signatures, arrays and numbers

```ts
type A = keyof { [key: string]: boolean };
//   ^? type A = string | number
type B = keyof { [key: number]: boolean };
//   ^? type B = number
type C = keyof Record<"x" | "y", 1>;
//   ^? type C = "x" | "y"
type D = Extract<keyof string[], "length" | "push">;
//   ^? type D = "length" | "push"
```

A string index signature also accepts numbers, because JavaScript turns `obj[0]` into `obj["0"]`. When you need string keys only, write `keyof T & string` or `Extract<keyof T, string>`.

## Iterating over keys

```ts
const prices = { pen: 2, book: 9 };

for (const key in prices) {
  // Error: Element implicitly has an 'any' type because expression of type 'string' can't
  //        be used to index type '{ pen: number; book: number; }'.
  console.log(prices[key]);
}
for (const [name, price] of Object.entries(prices)) {
  console.log(name, price.toFixed(2)); // the simplest way
}

const keysOf = <T extends object>(obj: T) => Object.keys(obj) as (keyof T & string)[];
for (const key of keysOf(prices)) console.log(key, prices[key]);
```

```text
2
9
pen 2.00
book 9.00
pen 2
book 9
```

`Object.entries` is usually what you want. `keysOf` is an assertion: use it only for objects you created yourself, where you know that there are no extra keys.

## Practice

:::question Q1. What is `T[number]` when `T` is `string[]`, and when `T` is `readonly ["a", "b"]`?
**Answer:** `string` for the array and `"a" | "b"` for the tuple. Indexing with `number` means "whatever any numeric position holds".
:::

:::question Q2. What does `keyof (A | B)` contain?
**Answer:** Only the keys that `A` and `B` share. Reading any other key would be unsafe, because the value may be the member without it.
:::

:::question Q3. Why is `value: Form[keyof Form]` not good enough in a setter?
**Answer:** It is the union of all value types and is not linked to the key, so `set("age", "text")` compiles. Use `<K extends keyof Form>(key: K, value: Form[K])`.
:::

:::question Q4. How do you get the type of the options of a function that a library does not export?
**Answer:** `Parameters<typeof fn>[0]`. For the result use `ReturnType<typeof fn>`, and wrap it in `Awaited` if the function is async.
:::

:::question Q5. What does `T[keyof T]` give?
**Answer:** The union of the types of all properties. For `{ a: string; b: number }` it is `string | number`.
:::

:::question Q6. Why is `keyof { [k: string]: X }` equal to `string | number`?
**Answer:** Object keys written as numbers are converted to strings, so a string index signature can be read with a number as well.
:::

:::exercise A typed translation function
Given a dictionary object, write `t(key)` that accepts only existing keys and returns the text, with placeholders filled from an optional record.

**Solution**

```ts
const en = { hello: "Hello {name}", bye: "Goodbye", count: "{n} items" } as const;
type MessageKey = keyof typeof en;

function t(key: MessageKey, values: Record<string, string | number> = {}): string {
  return en[key].replace(/\{(\w+)\}/g, (_, name: string) =>
    String(values[name] ?? `{${name}}`),
  );
}
console.log(t("hello", { name: "Ana" }), "/", t("count", { n: 3 }), "/", t("bye"));
// Error: Argument of type '"helo"' is not assignable to parameter of type '"hello" |
//        "bye" | "count"'.
t("helo");
```

```text
Hello Ana / 3 items / Goodbye
Uncaught TypeError: Cannot read properties of undefined (reading 'replace')
```

The dictionary is the only place where keys are listed. In the template literal chapter, you will make the placeholders type-safe too.
:::

:::exercise sortBy with a safe key
Write `sortBy(items, key)` that only accepts keys whose values are strings or numbers.

**Solution**

```ts
type SortableKey<T> = { [K in keyof T]: T[K] extends string | number ? K : never }[keyof T];

function sortBy<T>(items: readonly T[], key: SortableKey<T>): T[] {
  return items.toSorted((a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0));
}

const books = [
  { title: "Zen", pages: 90, tags: ["calm"] },
  { title: "Ada", pages: 300, tags: ["math"] },
];
console.log(sortBy(books, "title").map((b) => b.title), sortBy(books, "pages")[0].title);
// Error: Argument of type '"tags"' is not assignable to parameter of type 'SortableKey<{
//        title: string; pages: number; tags: string[]; }>'.
sortBy(books, "tags");
```

```text
[ 'Ada', 'Zen' ] Zen
```

`SortableKey` keeps the key when its value can be compared and turns it into `never` otherwise. Reading all values with `[keyof T]` collects the names and drops the `never`s.
:::

:::exercise Read a nested path
Write `getIn(obj, a, b)` that reads two levels deep with full type safety.

**Solution**

```ts
function getIn<T, A extends keyof T, B extends keyof T[A]>(obj: T, a: A, b: B): T[A][B] {
  return obj[a][b];
}

const user = { name: "Ana", address: { city: "Pune", zip: 411001 } };
const zip = getIn(user, "address", "zip");
//    ^? const zip: number
console.log(zip + 1, getIn(user, "address", "city"));
```

```text
411002 Pune
```

Each parameter is constrained by the previous one. After you type `"address"`, the editor offers only `city` and `zip`.
:::

:::remember
- `typeof value` copies a type, `keyof T` lists its keys, `T[K]` looks one up.
- Derive types from constants, functions and larger types instead of repeating them.
- `<K extends keyof T>(key: K, value: T[K])` links a key to its value.
- `keyof` of a union gives only the shared keys.
- `T[keyof T]` is the union of all values; `T[number]` is the element type.
- Use `Object.entries` to loop; assert key types only for objects you control.
:::
