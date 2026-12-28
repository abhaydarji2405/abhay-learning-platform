# Unions and Narrowing

:::goals
- Combine types with `|` and understand what you may do with a union
- Narrow a union with `typeof`, `in`, `instanceof`, equality and truthiness checks
- Explain control flow analysis: how the type changes line by line
- Avoid the classic truthiness bugs with `0` and `""`
- Write your own type guard function
- Know why narrowing is sometimes lost inside callbacks
:::

## A value that can be one of several things

:::eli10 The mystery present
A wrapped present is either a book or a ball. Before opening it you can only do things that work for both: carry
it, shake it. You cannot read it or kick it yet. Once you feel that it is round, you know: it is a ball, so you
may kick it. A union is the wrapped present, and narrowing is feeling its shape.
:::

```ts
function show(id: string | number) {
  console.log("id:", id); // fine: works for both
  // Error: Property 'toUpperCase' does not exist on type 'string | number'.
  return id.toUpperCase();
}
```

With a union, you may only use what **every** member supports. To do more, first find out which one you have:

```ts
function show(id: string | number) {
  if (typeof id === "string") {
    return id.toUpperCase();
    //     ^? (parameter) id: string
  }
  return id.toFixed(1);
  //     ^? (parameter) id: number
}
console.log(show("ab-1"), show(7));
```

```text
AB-1 7.0
```

Look at the two hovers. The same variable has a different type on different lines. The compiler follows your `if`
like a reader would: inside the block it must be a string, and after the `return` only a number is left. This is
called **narrowing**, and the engine behind it is **control flow analysis**.

```mermaid
flowchart TD
  A["id: string | number"] --> B{"typeof id === 'string'?"}
  B -->|"yes"| C["id: string"]
  B -->|"no"| D["id: number"]
```

## The narrowing toolbox

:::eli10 Different ways to guess an animal
Does it bark? Does it have feathers? Is it exactly my cat Tom? Different questions, same goal: find out which
animal it is.
:::

### `typeof` for primitives

`typeof` recognises `"string"`, `"number"`, `"boolean"`, `"bigint"`, `"symbol"`, `"undefined"`, `"function"` and
`"object"`.

:::warning `typeof null` is `"object"`
A famous JavaScript accident. TypeScript knows about it and keeps `null` in the type, so you cannot forget:
:::

```ts
function keysOf(value: object | null) {
  if (typeof value === "object") {
    // Error: No overload matches this call.
    return Object.keys(value);
  }
  return [];
}
```

Add `&& value !== null` and it compiles.

### Equality

```ts
type Status = "draft" | "live" | "archived";

function badge(status: Status, previous: Status | null) {
  if (status === "archived") return "grey";
  status;
  // ^? (parameter) status: "draft" | "live"
  if (previous !== null) return `${previous} -> ${status}`;
  return status;
}
console.log(badge("live", "draft"), badge("archived", null));
```

```text
draft -> live grey
```

Comparing with a literal removes or keeps exactly that member. `value != null` (two signs) is a handy exception to
"always use three": it removes both `null` and `undefined`.

### `in` for objects

```ts
type Fish = { swim: () => string };
type Bird = { fly: () => string };

function moveIt(animal: Fish | Bird) {
  if ("swim" in animal) return animal.swim();
  return animal.fly();
}
console.log(moveIt({ fly: () => "flap flap" }));
```

```text
flap flap
```

### `instanceof` for classes

```ts
function describe(when: Date | string) {
  const date = when instanceof Date ? when : new Date(when);
  return date.toISOString().slice(0, 10);
}
console.log(describe(new Date(0)), describe("2026-03-01"));
```

```text
1970-01-01 2026-03-01
```

`instanceof` works for classes (`Date`, `Error`, `Map`, your own). It cannot work with an `interface` or `type`,
because those do not exist at runtime.

### `Array.isArray`

```ts
function toList(value: string | string[]): string[] {
  return Array.isArray(value) ? value : [value];
}
console.log(toList("a"), toList(["b", "c"]));
```

```text
[ 'a' ] [ 'b', 'c' ]
```

This "one or many" helper is worth remembering. It gets rid of the union at the door so the rest of the function
is simple.

## Truthiness, and the bug it hides

:::eli10 An empty cup is still a cup
You ask "do you have a cup?" and your friend looks inside, sees it is empty, and says no. But they do have a cup!
Checking whether something is "truthy" confuses *empty* with *missing*.
:::

`if (value)` removes `null` and `undefined`, but it also skips `0`, `""` and `NaN`:

```ts
function describeStock(count?: number) {
  if (!count) return "unknown";
  return `${count} left`;
}
function describeStockFixed(count?: number) {
  if (count === undefined) return "unknown";
  return `${count} left`;
}
console.log(describeStock(0), "/", describeStockFixed(0));
```

```text
unknown / 0 left
```

The compiler is happy with both versions, because in both the type is right. Only the second one is correct. Use
truthiness for objects, and explicit checks for numbers and strings. For the same reason, prefer `??` (missing)
over `||` (falsy) when you set defaults.

## Narrowing with early returns

:::eli10 A bouncer at the door
The bouncer turns away anyone who should not be inside. Once the party starts, nobody inside needs to show a ticket
again.
:::

Deal with the odd cases first and leave. What remains is narrowed for the whole rest of the function:

```ts
type Cart = { items: string[]; coupon?: string };

function checkout(cart: Cart | null): string {
  if (!cart) return "No cart";
  if (cart.items.length === 0) return "Cart is empty";
  if (cart.coupon === undefined) return `${cart.items.length} items`;

  return `${cart.items.length} items with ${cart.coupon.toUpperCase()}`;
}
console.log(checkout(null));
console.log(checkout({ items: ["pen"], coupon: "ten" }));
```

```text
No cart
1 items with TEN
```

## Your own type guards

:::eli10 Training the helper
You teach the helper a new question: "if it purrs and has whiskers, it is a cat". From then on, whenever the answer
is yes, the helper knows it is a cat.
:::

A function that returns a boolean does not normally narrow the caller's variable. Give it the special return type
`value is Type` and it does:

```ts
type Admin = { name: string; permissions: string[] };
type Guest = { name: string };

function isAdmin(user: Admin | Guest): user is Admin {
  return "permissions" in user;
}

function menu(user: Admin | Guest) {
  if (isAdmin(user)) return user.permissions.join(", ");
  return `${user.name} may only read`;
}
console.log(menu({ name: "Ana", permissions: ["edit", "delete"] }));
console.log(menu({ name: "Bo" }));
```

```text
edit, delete
Bo may only read
```

Since TypeScript 5.5 the compiler can **infer** simple guards, which makes `filter` do the right thing:

```ts
const found = ["a", null, "b", undefined].filter((x) => x != null);
//    ^? const found: string[]
console.log(found);
```

```text
[ 'a', 'b' ]
```

:::warning A type guard is a promise you make
The compiler does not check that the body proves the claim. `return true` would compile and lie to every caller.
Keep guards small and test them.
:::

## When narrowing is lost

:::eli10 Milk in the fridge
You check: there is milk. Then you go to school. When you come home, is there still milk? Someone may have drunk it.
A callback runs later, so an earlier check may no longer be true.
:::

```ts
let current: string | null = "Ana";

if (current !== null) {
  console.log(current.length);
  setTimeout(() => {
    // Error: 'current' is possibly 'null'.
    console.log(current.length);
  }, 0);
}
current = "Benjamin";
```

```text
3
8
```

`current` is a `let` that is assigned again later, so by the time the callback runs it could be anything. Copy it to
a `const` first and the narrowing survives:

```ts
let current: string | null = "Ana";
const name = current;
if (name !== null) setTimeout(() => console.log(name.length), 0);
```

```text
3
```

Since TypeScript 5.4, narrowing also survives in callbacks for `let` variables and parameters that are never
assigned again after the check.

## Practice

:::question Q1. Which properties can you use on `string | string[]` without narrowing?
**Answer:** Only what both have, for example `.length`, `.slice()`, `.includes()` and `.indexOf()`. The results may
themselves be unions: `slice` gives `string | string[]`.
:::

:::question Q2. Why can you not write `if (x instanceof User)` when `User` is an interface?
**Answer:** `instanceof` runs at runtime and needs a real class. An interface is erased. Check a property with `in`, use
a literal tag field, or write a type guard.
:::

:::question Q3. What is wrong here?
```ts nocheck norun
function setVolume(v?: number) {
  const volume = v || 50;
}
```
**Answer:** `setVolume(0)` gives 50, because `0` is falsy. Use `v ?? 50`, which only replaces `null` and `undefined`.
:::

:::question Q4. What does `x is Fish` do that `boolean` does not?
**Answer:** It tells the compiler that when the function returns `true`, the argument has type `Fish`. The caller's
variable is narrowed in the `if` branch, and in the `else` branch `Fish` is removed.
:::

:::question Q5. A variable was narrowed, but inside a callback the error is back. Why?
**Answer:** The callback may run after the variable has been reassigned, so the check cannot be trusted. Save the value
in a `const` before the callback.
:::

:::question Q6. What is the type of `x` after `if (typeof x === "string") return;` when `x: string | number | null`?
**Answer:** `number | null`. The string case left the function, so it is removed from the union.
:::

:::exercise Format any value
Write `format(value)` for `string | number | boolean | Date | null`. Numbers get two decimals, dates become
`YYYY-MM-DD`, `null` becomes `"-"`.

**Solution**

```ts
function format(value: string | number | boolean | Date | null): string {
  if (value === null) return "-";
  if (typeof value === "number") return value.toFixed(2);
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return value;
}
console.log([null, 3, true, new Date(0), "ok"].map(format).join(" "));
```

```text
- 3.00 yes 1970-01-01 ok
```

By the last line only `string` is left, so no check is needed. If someone adds another type to the union, that line
becomes an error.
:::

:::exercise Error messages from anywhere
In a `catch` block the value has type `unknown`: it could be an `Error`, a string or anything else. Write
`messageOf(e)`.

**Solution**

```ts
function messageOf(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === "string") return e;
  if (typeof e === "object" && e !== null && "message" in e) return String(e.message);
  return "Unknown error";
}
console.log(
  messageOf(new Error("boom")),
  messageOf("bad"),
  messageOf({ message: 404 }),
  messageOf(7),
);
```

```text
boom bad 404 Unknown error
```

Each check narrows `unknown` a little more. After `"message" in e`, the compiler knows the property exists, with type
`unknown`, so `String()` finishes the job.
:::

:::exercise Split a mixed list
Given `(string | number)[]`, return `{ words, numbers }` with precise types and no assertions.

**Solution**

```ts
function split(items: (string | number)[]) {
  return {
    words: items.filter((x) => typeof x === "string"),
    numbers: items.filter((x) => typeof x === "number"),
  };
}
const parts = split(["a", 1, "b", 2]);
//    ^? const parts: {
//           words: string[];
//           numbers: number[];
//       }
console.log(parts);
```

```text
{ words: [ 'a', 'b' ], numbers: [ 1, 2 ] }
```

The compiler infers `x is string` for the first callback and `x is number` for the second (TypeScript 5.5+).
:::

:::remember
- A union `A | B` lets you use only what both share, until you narrow it.
- Narrow with `typeof`, `===`, `in`, `instanceof`, `Array.isArray` or your own guard.
- The compiler follows your control flow; early returns keep code flat and types precise.
- Check `=== undefined` or use `??` for numbers and strings. Truthiness hides `0` and `""`.
- `value is T` turns a boolean function into a guard, and the compiler trusts you.
- Narrowing does not survive into callbacks if the variable is reassigned. Use a `const`.
:::
