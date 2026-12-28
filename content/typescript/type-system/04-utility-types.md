# Every Utility Type, Explained

:::goals
- Use each built-in utility type and know when it fits
- Rebuild the important ones yourself to see how they work
- Combine utilities to describe updates, API payloads and form state
- Avoid the traps of `Omit`, `Partial` and `Record`
- Write the small custom utilities that most projects need
:::

## Types that transform types

:::eli10 Cookie decorating tools
You have one cookie shape. One tool makes all the edges optional, one cuts a piece off, one keeps only the piece you point at. You never bake a new cookie; you change the one you have. Utility types are those tools.
:::

They are built in and global: nothing to import. All examples use this type:

```ts
interface User {
  id: string;
  name: string;
  email?: string;
  role: "admin" | "member";
}

type Draft = Partial<User>;             // every property optional
type Complete = Required<User>;         // every property required
type Frozen = Readonly<User>;           // nothing can be reassigned
type Preview = Pick<User, "id" | "name">;
type NewUser = Omit<User, "id">;

const preview: Preview = { id: "1", name: "Ana" };
const create = (input: NewUser): User => ({ id: "generated", ...input });
const update = (user: User, changes: Partial<NewUser>): User => ({ ...user, ...changes });

console.log(update(create({ name: "Bo", role: "member" }), { role: "admin" }), preview.name);
```

```text
{ id: 'generated', name: 'Bo', role: 'admin' } Ana
```

## Object utilities

| Utility | What it does | Typical use |
|---|---|---|
| `Partial<T>` | Makes all properties optional | Updates, drafts, test overrides |
| `Required<T>` | Makes all properties required | After defaults were applied |
| `Readonly<T>` | Makes all properties `readonly` | State, configuration |
| `Pick<T, K>` | Keeps the keys `K` | Small views of a big type |
| `Omit<T, K>` | Drops the keys `K` | "Everything but the id" |
| `Record<K, V>` | An object with keys `K` and values `V` | Lookup tables |

### Look inside them

Each one is a single line in `lib.es5.d.ts`. There is no magic:

```ts
type MyPartial<T> = { [K in keyof T]?: T[K] };
type MyRequired<T> = { [K in keyof T]-?: T[K] };
type MyReadonly<T> = { readonly [K in keyof T]: T[K] };
type MyPick<T, K extends keyof T> = { [P in K]: T[P] };
type MyRecord<K extends PropertyKey, V> = { [P in K]: V };
type MyOmit<T, K extends PropertyKey> = Pick<T, Exclude<keyof T, K>>;

type Test = MyOmit<{ a: 1; b: 2; c: 3 }, "b">;
//   ^? type Test = {
//          a: 1;
//          c: 3;
//      }
```

The next chapter teaches that syntax.

### Traps

:::warning `Omit` does not check the key
`Omit<User, "nmae">` compiles and omits nothing, because the built-in accepts any key. A stricter version catches typos:
:::

```ts
interface User { id: string; name: string }
type Loose = Omit<User, "nmae">; // no error, nothing removed

type StrictOmit<T, K extends keyof T> = Omit<T, K>;
// Error: Type '"nmae"' does not satisfy the constraint 'keyof User'.
type Strict = StrictOmit<User, "nmae">;
```

:::warning `Omit` and `Pick` flatten unions
On a discriminated union they look only at shared keys, so the variants melt into one:
:::

```ts
type Event_ =
  | { type: "click"; x: number; id: string }
  | { type: "key"; key: string; id: string };

type Broken = Omit<Event_, "id">;
//   ^? type Broken = {
//          type: "click" | "key";
//      }

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type Correct = DistributiveOmit<Event_, "id">;

const e: Correct = { type: "key", key: "Enter" };
console.log(e.type);
```

```text
key
```

`T extends unknown ? … : never` looks useless, but it makes TypeScript treat each member of the union separately. The conditional types chapter explains why.

**`Partial` and `Readonly` are shallow.** Nested objects stay as they were:

```ts
type Config = { server: { port: number; host: string } };
// Error: Property 'host' is missing in type '{ port: number; }' but required in type '{
//        port: number; host: string; }'.
const patch: Partial<Config> = { server: { port: 1 } };
const frozen: Readonly<Config> = { server: { port: 1, host: "a" } };
frozen.server.port = 2; // allowed: only `server` itself is read-only
console.log(frozen.server.port, patch.server?.port);
```

```text
2 1
```

You will build `DeepPartial` and `DeepReadonly` in the recursive types chapter.

## Union utilities

:::eli10 Sorting a bowl of sweets
`Extract` takes only the red ones out of the bowl. `Exclude` throws the red ones away and leaves the rest. `NonNullable` throws away the empty wrappers.
:::

```ts
type Status = "draft" | "review" | "live" | "archived" | null;

type Public = Extract<Status, "live" | "archived">;
//   ^? type Public = "live" | "archived"
type Editable = Exclude<Status, "live" | "archived">;
//   ^? type Editable = "draft" | "review" | null
type Real = NonNullable<Status>;
//   ^? type Real = "draft" | "review" | "live" | "archived"

type Shape = { kind: "circle"; r: number } | { kind: "square"; side: number };
type Circle = Extract<Shape, { kind: "circle" }>; // pick one member by its tag
//   ^? type Circle = {
//          kind: "circle";
//          r: number;
//      }
```

`Omit` removes **properties** from an object. `Exclude` removes **members** from a union. Mixing them up is very common.

## Function utilities

```ts
function createOrder(customer: string, lines: { sku: string }[], express = false) {
  return { id: 1, customer, lines, express };
}

type Args = Parameters<typeof createOrder>;
//   ^? type Args = [customer: string, lines: {
//          sku: string;
//      }[], express?: boolean | undefined]
type Order = ReturnType<typeof createOrder>;
type FirstArg = Parameters<typeof createOrder>[0];
//   ^? type FirstArg = string

function withLog<F extends (...args: never[]) => unknown>(name: string, fn: F) {
  return (...args: Parameters<F>): ReturnType<F> => {
    console.log("calling", name);
    return fn(...args) as ReturnType<F>;
  };
}
const logged = withLog("createOrder", createOrder);
const order: Order = logged("Ana", [{ sku: "A" }]);
console.log(order.id);
```

```text
calling createOrder
1
```

| Utility | Gives you |
|---|---|
| `Parameters<F>` | A tuple of the parameter types |
| `ReturnType<F>` | The return type |
| `ConstructorParameters<C>` | The parameters of `new C(…)` |
| `InstanceType<C>` | The type of `new C(…)` |
| `ThisParameterType<F>`, `OmitThisParameter<F>` | Read or drop the `this` parameter |
| `Awaited<T>` | What you get after `await`, at any depth |
| `NoInfer<T>` | `T`, but not used as a source for inference |

`Awaited` and `ReturnType` together answer a daily question, "what does this async function give me?":

```ts
async function loadUser() {
  return { name: "Ana", visits: [1, 2, 3] };
}
type LoadedUser = Awaited<ReturnType<typeof loadUser>>;
//   ^? type LoadedUser = {
//          name: string;
//          visits: number[];
//      }
type Deep = Awaited<Promise<Promise<number>>>;
//   ^? type Deep = number
```

:::concept Overloads
On an overloaded function, `Parameters` and `ReturnType` only see the **last** overload. This is a known limit. For such functions, write the type by hand.
:::

## String utilities

```ts
type Loud = Uppercase<"hello">;
//   ^? type Loud = "HELLO"
type Name = Capitalize<"name">;
//   ^? type Name = "Name"
type Handler = `on${Capitalize<"click" | "focus">}`;
//   ^? type Handler = "onClick" | "onFocus"
type Quiet = Uncapitalize<Lowercase<"URL">>;
//   ^? type Quiet = "url"
```

These four are built into the compiler. They are most useful in combination with template literal types.

## Combining utilities

Real types are often two or three utilities deep. Give the steps names, so that the reader can follow:

```ts
interface Product {
  id: string;
  name: string;
  price: number;
  description?: string;
  createdAt: Date;
  updatedAt: Date;
}

type Generated = "id" | "createdAt" | "updatedAt";
type CreateProduct = Omit<Product, Generated>;
type UpdateProduct = Pick<Product, "id"> & Partial<CreateProduct>;
type ProductRow = Record<keyof Product, string>; // everything as text for a CSV export

const change: UpdateProduct = { id: "p1", price: 12 };
console.log(Object.keys(change));
```

```text
[ 'id', 'price' ]
```

## The missing ones

Most projects add a handful of their own. These five are worth keeping in a `types/utils.ts`:

```ts
/** Expand intersections, so that hovers are readable. */
type Prettify<T> = { [K in keyof T]: T[K] } & {};
/** Make only some keys optional or required. */
type PartialBy<T, K extends keyof T> = Prettify<Omit<T, K> & Partial<Pick<T, K>>>;
type RequiredBy<T, K extends keyof T> = Prettify<Omit<T, K> & Required<Pick<T, K>>>;
/** The union of all value types. */
type ValueOf<T> = T[keyof T];
/** At least one element. */
type NonEmpty<T> = [T, ...T[]];

interface User { id: string; name: string; email?: string }
type Signup = PartialBy<User, "id">;
//   ^? type Signup = {
//          name: string;
//          email?: string | undefined;
//          id?: string | undefined;
//      }
type Contact = RequiredBy<User, "email">;

const contact: Contact = { id: "1", name: "Ana", email: "a@example.com" };
const signup: Signup = { name: "Bo" };
const newest = (items: NonEmpty<string>) => items[0].toUpperCase();
console.log(contact.email.length, signup.name, newest(["ts 7", "ts 6"]));
// Error: Argument of type '[]' is not assignable to parameter of type 'NonEmpty<string>'.
newest([]);
```

```text
13 Bo TS 7
Uncaught TypeError: Cannot read properties of undefined (reading 'toUpperCase')
```

:::tip Learn Prettify first
When a hover shows `Omit<Pick<…> & …>`, wrap the type in `Prettify` for a moment and hover again. It changes nothing except how the type is displayed.
:::

## Practice

:::question Q1. What is the difference between `Omit` and `Exclude`?
**Answer:** `Omit<T, K>` removes properties from an object type. `Exclude<U, M>` removes members from a union. `Omit` uses `Exclude` internally, on the union of keys.
:::

:::question Q2. Why is `Partial<T>` a poor type for a function that needs at least one change?
**Answer:** It also accepts `{}`. If at least one key is required, use a union, for example `{ [K in keyof T]: Pick<T, K> & Partial<T> }[keyof T]`.
:::

:::question Q3. What does `Record<"a" | "b", number>` require that `{ [k: string]: number }` does not?
**Answer:** Both keys must be present and no others are known. With the index signature, any key is allowed and none is required.
:::

:::question Q4. `Omit<ShapeUnion, "id">` lost the variants. Why?
**Answer:** `Omit` is not distributive. It computes `keyof` of the union, which contains only the shared keys, and builds one object from them. Use a distributive version.
:::

:::question Q5. How do you type the result of an async function that you did not write?
**Answer:** `Awaited<ReturnType<typeof fn>>`. `ReturnType` gives `Promise<X>` and `Awaited` unwraps it.
:::

:::question Q6. Is `Readonly<T>` deep?
**Answer:** No. It protects only the first level. Nested objects can still be changed, so you need a recursive type or `as const` on the literal.
:::

:::exercise Require at least one
Write `AtLeastOne<T>`: all properties are optional, but at least one must be there. Use it for a search filter.

**Solution**

```ts
type AtLeastOne<T> = { [K in keyof T]: Required<Pick<T, K>> & Partial<Omit<T, K>> }[keyof T];

type Filter = AtLeastOne<{ name: string; city: string }>;

const search = (filter: Filter) => Object.keys(filter).join("+");
console.log(search({ city: "Pune" }), search({ name: "Ana", city: "Pune" }));
// Error: Argument of type '{}' is not assignable to parameter of type 'Filter'.
search({});
```

```text
city name+city
```

The mapped type builds one variant per key, in which that key is required. Reading all of them with `[keyof T]` turns them into a union.
:::

:::exercise Either one or the other
Write `XOR<A, B>`: an object may match `A` or `B`, but not both.

**Solution**

```ts
type Without<A, B> = { [K in Exclude<keyof A, keyof B>]?: never };
type XOR<A, B> = (Without<A, B> & B) | (Without<B, A> & A);

type Login = XOR<{ email: string }, { phone: string }>;
const a: Login = { email: "a@example.com" };
const b: Login = { phone: "123" };
// Error: Type '{ email: string; phone: string; }' is not assignable to type 'Login'.
const c: Login = { email: "a@example.com", phone: "123" };
console.log(Object.keys(a), Object.keys(b), Object.keys(c).length);
```

```text
[ 'email' ] [ 'phone' ] 2
```

`?: never` means "this key may only be missing". It is a handy way to forbid a property.
:::

:::exercise A typed test factory
Write `makeFactory(defaults)` that returns a function that accepts overrides and gives a complete object.

**Solution**

```ts
function makeFactory<T extends object>(defaults: T) {
  return (overrides: Partial<T> = {}): T => ({ ...defaults, ...overrides });
}

const makeUser = makeFactory({ id: "u1", name: "Test User", admin: false });
console.log(makeUser(), makeUser({ admin: true }).admin);
// Error: Object literal may only specify known properties, and 'nmae' does not exist in
//        type 'Partial<{ id: string; name: string; admin: boolean; }>'.
makeUser({ nmae: "typo" });
```

```text
{ id: 'u1', name: 'Test User', admin: false } true
```

Tests mention only what matters to them, and typos in the overrides are caught.
:::

:::remember
- `Partial`, `Required`, `Readonly`, `Pick`, `Omit` and `Record` work on objects and are shallow.
- `Exclude`, `Extract` and `NonNullable` work on unions.
- `Parameters`, `ReturnType` and `Awaited` read types from functions.
- `Omit` accepts wrong keys and flattens unions. Use `StrictOmit` and `DistributiveOmit`.
- Name the steps when you combine utilities, and use `Prettify` to read the result.
:::
