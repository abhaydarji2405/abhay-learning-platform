# Template Literal Types

:::goals
- Build string types from other types with `` `${A}-${B}` ``
- Validate formats such as routes, colours and CSS units
- Take strings apart with `infer`
- Generate event names, getters and CSS class names
- Type-check route parameters and translation placeholders
- Know the size limits, and when a plain `string` is better
:::

## Strings with a pattern

:::eli10 Fill in the blanks
"My name is ____ and I am ____ years old." The sentence is fixed and only the blanks change. A template literal type is a sentence with blanks, and it says what may go into each one.
:::

```ts
type Size = "sm" | "lg";
type Color = "red" | "blue";

type ClassName = `btn-${Color}-${Size}`;
//   ^? type ClassName = "btn-red-sm" | "btn-red-lg" | "btn-blue-sm" | "btn-blue-lg"
type Pixels = `${number}px`;
type Path = `/${string}`;

const width: Pixels = "12px";
const home: Path = "/home";
// Error: Type '"12em"' is not assignable to type '`${number}px`'.
const wrong: Pixels = "12em";
console.log(width, home, wrong);
```

```text
12px /home 12em
```

- With unions in the blanks you get **every combination**.
- With `string`, `number` or `boolean` in the blanks you get a **pattern** that accepts endlessly many strings.

:::warning Combinations multiply
Four unions of 20 members give 160,000 strings, and the compiler stops at 100,000 with "Expression produces a union type that is too complex to represent". Use a pattern with `string` when the list grows.
:::

## Taking strings apart

:::eli10 Cutting at the dotted line
You have a ticket "ROW-12". You cut at the dash: left is "ROW", right is "12". `infer` with a template is a pair of scissors that knows where the dash is.
:::

```ts
type Split2<S> = S extends `${infer Left}-${infer Right}` ? [Left, Right] : never;
type A = Split2<"row-12">;
//   ^? type A = ["row", "12"]
type B = Split2<"a-b-c">; // the first blank takes as little as possible
//   ^? type B = ["a", "b-c"]

type FileExt<S> = S extends `${string}.${infer Ext}` ? Ext : "none";
type C = FileExt<"photo.png">;
//   ^? type C = "png"

type ParseInt<S> = S extends `${infer N extends number}` ? N : never;
type D = ParseInt<"42">;
//   ^? type D = 42
```

The last one turns text into a **number** type, thanks to the constraint on `infer`.

### Going through the whole string

A recursive type handles any length:

```ts
type Split<S extends string, Sep extends string> =
  S extends `${infer Head}${Sep}${infer Tail}` ? [Head, ...Split<Tail, Sep>] : [S];

type Trim<S extends string> =
  S extends ` ${infer Rest}` | `${infer Rest} ` ? Trim<Rest> : S;

type Replace<S extends string, From extends string, To extends string> =
  S extends `${infer A}${From}${infer B}` ? `${A}${To}${Replace<B, From, To>}` : S;

type P = Split<"a.b.c", ".">;
//   ^? type P = ["a", "b", "c"]
type T = Trim<"  hi ">;
//   ^? type T = "hi"
type R = Replace<"a-b-c", "-", "_">;
//   ^? type R = "a_b_c"
```

## Real use 1: route parameters

:::eli10 The form writes itself
The address says "/users/:id/posts/:postId". You can see that two values are needed: an id and a postId. Now the compiler can see it too.
:::

```ts
type Params<Path extends string> =
  Path extends `${string}:${infer Param}/${infer Rest}` ? Param | Params<Rest>
  : Path extends `${string}:${infer Param}` ? Param
  : never;

type UserPost = Params<"/users/:userId/posts/:postId">;
//   ^? type UserPost = "userId" | "postId"

function buildPath<const Path extends string>(
  path: Path,
  params: Record<Params<Path>, string | number>,
): string {
  const values = params as Record<string, string | number>;
  return path.replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(values[name]));
}

console.log(buildPath("/users/:userId/posts/:postId", { userId: 7, postId: "hello world" }));
// Error: Object literal may only specify known properties, and 'id' does not exist in
//        type 'Record<"userId", string | number>'.
buildPath("/users/:userId", { id: 7 });
```

```text
/users/7/posts/hello%20world
```

This is how typed routers work. The path string is the only source of truth, and forgetting a parameter is a compile error.

## Real use 2: translation placeholders

```ts
type Placeholders<S extends string> =
  S extends `${string}{${infer Name}}${infer Rest}` ? Name | Placeholders<Rest> : never;

const messages = {
  welcome: "Welcome back, {name}!",
  cart: "{count} items for {name}",
  bye: "See you soon",
} as const;
type Messages = typeof messages;

function t<K extends keyof Messages>(
  key: K,
  ...args: Placeholders<Messages[K]> extends never
    ? []
    : [values: Record<Placeholders<Messages[K]>, string | number>]
): string {
  const values: Record<string, string | number> = args[0] ?? {};
  return messages[key].replace(/\{(\w+)\}/g, (_, name: string) => String(values[name]));
}

console.log(t("cart", { count: 2, name: "Ana" }), "/", t("bye"));
// Error: Expected 2 arguments, but got 1.
t("welcome");
```

```text
2 items for Ana / See you soon
```

The rest parameter with a conditional tuple makes the second argument **required only when the text has placeholders**.

## Real use 3: names built from other names

```ts
type Entity = "user" | "order";
type Action = "created" | "deleted";
type Topic = `${Entity}.${Action}`;
type TopicOrWildcard = Topic | `${Entity}.*`;

type PayloadOf<T extends Topic> = T extends `${infer E}.${infer A}` ? { entity: E; action: A } : never;
type Payload = PayloadOf<"order.deleted">;
//   ^? type Payload = {
//          entity: "order";
//          action: "deleted";
//      }

const subscribe = (topic: TopicOrWildcard) => console.log("listening to", topic);
subscribe("user.*");
subscribe("order.created");
```

```text
listening to user.*
listening to order.created
```

And converting the style of keys, which is common when a backend uses `snake_case`:

```ts
type CamelCase<S extends string> =
  S extends `${infer Head}_${infer Tail}` ? `${Head}${Capitalize<CamelCase<Tail>>}` : S;

type CamelKeys<T> =
  T extends readonly (infer Item)[] ? CamelKeys<Item>[]
  : T extends object ? { [K in keyof T as K extends string ? CamelCase<K> : K]: CamelKeys<T[K]> }
  : T;

type ApiUser = { user_id: number; home_address: { zip_code: string }[] };
type User = CamelKeys<ApiUser>;
//   ^? type User = {
//          userId: number;
//          homeAddress: {
//              zipCode: string;
//          }[];
//      }

const toCamel = (key: string) => key.replace(/_(\w)/g, (_, c: string) => c.toUpperCase());
function camelize<T>(value: T): CamelKeys<T> {
  if (Array.isArray(value)) return value.map((v) => camelize(v)) as CamelKeys<T>;
  if (typeof value !== "object" || value === null) return value as CamelKeys<T>;
  const pairs = Object.entries(value).map(([k, v]) => [toCamel(k), camelize(v)]);
  return Object.fromEntries(pairs) as CamelKeys<T>;
}
const user = camelize({ user_id: 1, home_address: [{ zip_code: "411001" }] });
console.log(user.homeAddress[0].zipCode);
```

```text
411001
```

The runtime code and the type do the same conversion. They must be tested together, because the compiler cannot check that they agree.

## When not to

:::eli10 A safe with ten locks for a sandwich
You can build a safe with ten locks for your sandwich. But then lunch takes an hour. Use the amount of protection that the thing deserves.
:::

Good uses: a small set of names, patterns that catch real typos, libraries that many people use. Poor uses: validating an email address or a date in the type system (`` `${number}-${number}-${number}` `` accepts `"99-99-99"`), and parsing whole languages. For those, use a runtime check and a branded type.

:::note Emoji and special characters
Since TypeScript 7, `infer` treats a character such as 😀 as one unit. Before that it was cut into two halves. Only types that go through strings character by character notice the difference.
:::

## Practice

:::question Q1. How many members does `` `${"a" | "b"}${1 | 2 | 3}` `` have?
**Answer:** Six: every combination of the two unions (`"a1"`, `"a2"`, `"a3"`, `"b1"`, `"b2"`, `"b3"`).
:::

:::question Q2. Which strings fit `` `${number}%` ``?
**Answer:** Any text that is a valid number followed by `%`, such as `"50%"` or `"1.5%"`. `"half%"` does not fit.
:::

:::question Q3. What does `` S extends `${infer A}.${infer B}` `` give for `"x.y.z"`?
**Answer:** `A` is `"x"` and `B` is `"y.z"`. A blank followed by fixed text matches as little as possible; the last one takes the rest.
:::

:::question Q4. Is `` `/${string}` `` checked at runtime?
**Answer:** No, like all types it is erased. A value from outside must be tested with something like `text.startsWith("/")`, ideally inside a type guard.
:::

:::question Q5. Why does this fail?
```ts nocheck norun
const id: string = "7";
const path: `/users/${number}` = `/users/${id}`;
```
**Answer:** `id` is a `string`, which could be `"abc"`. The pattern wants a `number` in that place. Also note that a template expression has type `string` unless the context asks for a pattern, or you add `as const`.
:::

:::question Q6. What is the risk of several large unions in one template?
**Answer:** The number of combinations multiplies. It slows down the compiler and ends in the "too complex to represent" error.
:::

:::exercise CSS spacing
Write a type `Spacing` that accepts `0`, or text such as `"4px"`, `"1.5rem"` and `"10%"`, and a function `toCss`.

**Solution**

```ts
type Unit = "px" | "rem" | "%";
type Spacing = 0 | `${number}${Unit}`;

const toCss = (value: Spacing): string => (value === 0 ? "0" : value);
console.log(toCss(0), toCss("1.5rem"));
// Error: Argument of type '"4em"' is not assignable to parameter of type 'Spacing'.
toCss("4em");
```

```text
0 1.5rem
```

`em` is not in the list of units, and the compiler notices. (`"4 px"` with a space would slip through, because
`"4 "` still counts as a number: patterns catch typos, they are not full validators.)
:::

:::exercise Parse a query string type
Write `Query<"page=1&sort=name">` that gives `{ page: string; sort: string }`.

**Solution**

```ts
type Query<S extends string> =
  S extends `${infer Pair}&${infer Rest}` ? Query<Pair> & Query<Rest>
  : S extends `${infer Key}=${string}` ? { [K in Key]: string }
  : {};
type Prettify<T> = { [K in keyof T]: T[K] } & {};

type Q = Prettify<Query<"page=1&sort=name">>;
//   ^? type Q = {
//          page: string;
//          sort: string;
//      }
```

Each pair becomes a small object, `&` joins them, and `Prettify` shows the result as one object.
:::

:::exercise Typed `on` function for an observable object
Write `watch(obj)` that returns the object with an `on` method accepting `"<key>Changed"` and a callback with the right value type.

**Solution**

```ts
type Watched<T> = T & {
  on<K extends keyof T & string>(event: `${K}Changed`, callback: (value: T[K]) => void): void;
};

function watch<T extends object>(target: T): Watched<T> {
  const callbacks = new Map<string, ((value: never) => void)[]>();
  const on = (event: string, callback: (value: never) => void) =>
    void callbacks.set(event, [...(callbacks.get(event) ?? []), callback]);

  return new Proxy(Object.assign({ ...target }, { on }), {
    set(obj, key, value) {
      Reflect.set(obj, key, value);
      callbacks.get(`${String(key)}Changed`)?.forEach((cb) => cb(value as never));
      return true;
    },
  }) as Watched<T>;
}

const person = watch({ name: "Ana", age: 30 });
person.on("ageChanged", (age) => console.log("age is now", age.toFixed(0)));
person.age = 31;
// Error: Argument of type '"agChanged"' is not assignable to parameter of type
//        '"ageChanged" | "nameChanged"'.
person.on("agChanged", () => {});
```

```text
age is now 31
```

The compiler infers `K` by matching `"ageChanged"` against the pattern, and that gives the callback its type.
:::

:::remember
- Template literal types describe strings with blanks. Unions multiply, and `string` or `number` make a pattern.
- `infer` inside a template cuts strings apart; recursion handles any length.
- Good targets: routes, event names, class names, translation keys.
- The type and the runtime code are separate. Test that they agree.
- Prefer a runtime check with a branded type for real formats such as emails and dates.
:::
