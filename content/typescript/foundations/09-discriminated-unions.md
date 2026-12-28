# Discriminated Unions

:::goals
- Model "one of several shapes" with a shared literal field
- Narrow with `switch` and prove that every case is handled
- Replace groups of booleans with states that cannot contradict each other
- Represent success and failure as values with a `Result` type
- Refactor a loose object into a precise union
:::

## One field that tells you everything

:::eli10 Coloured parcels
The post office uses three colours of parcel. Red ones contain ice cream, blue ones contain books, green ones contain
plants. You look at the colour and you know exactly how to handle what is inside, without opening it. A discriminated union
is a set of shapes, each with its own colour.
:::

```ts
type Shape =
  | { kind: "circle"; radius: number }
  | { kind: "square"; side: number }
  | { kind: "rectangle"; width: number; height: number };

function area(shape: Shape): number {
  switch (shape.kind) {
    case "circle":
      return Math.PI * shape.radius ** 2;
    case "square":
      return shape.side ** 2;
    case "rectangle":
      return shape.width * shape.height;
  }
}

console.log(area({ kind: "circle", radius: 2 }).toFixed(1));
console.log(area({ kind: "rectangle", width: 3, height: 4 }));

// Error: Object literal may only specify known properties, and 'radius' does not exist in
//        type '{ kind: "square"; side: number; }'.
area({ kind: "square", radius: 3 });
```

```text
12.6
12
```

Three parts make it work:

1. Every member has the same property (`kind`), called the **discriminant** or tag.
2. Its type is a different **literal** in each member.
3. Checking that property narrows the whole object.

Inside `case "circle"`, the compiler knows that `radius` exists and that `side` does not. The tag can have any name: `type`,
`status` and `kind` are common.

## Proving that you handled every case

:::eli10 A checklist before the flight
The pilot does not say "I think I checked everything". There is a list, and the plane does not leave while one box is empty.
:::

What happens when a colleague adds `{ kind: "triangle"; … }`? You want the compiler to walk you to every place that must
change. In the function above it already does, because `area` promises a `number` and would now have a path that returns
nothing. For code that does not return a value, use `never`:

```ts
type Shape =
  | { kind: "circle"; radius: number }
  | { kind: "square"; side: number }
  | { kind: "triangle"; base: number; height: number };

function assertNever(value: never): never {
  throw new Error(`Unhandled case: ${JSON.stringify(value)}`);
}

function draw(shape: Shape): void {
  switch (shape.kind) {
    case "circle":
      console.log("drawing a circle");
      break;
    case "square":
      console.log("drawing a square");
      break;
    default:
      // Error: Argument of type '{ kind: "triangle"; base: number; height: number; }' is
      //        not assignable to parameter of type 'never'.
      assertNever(shape);
  }
}
```

If every case is handled, nothing is left and `shape` is `never` in the `default` branch, so the call compiles. If one is
forgotten, the leftover does not fit into `never`, and the message names the missing member. This is called **exhaustiveness
checking**. It turns "remember to update all the switches" into a compile error.

:::tip A shorter version
In an expression, `shape satisfies never` does the same without a helper function:
`default: throw new Error(shape satisfies never)`.
:::

## Make impossible states impossible

:::eli10 A traffic light with three switches
If each lamp has its own switch, someone can turn on red and green together and cars crash. If there is one dial with the
positions red, yellow and green, that accident cannot happen.
:::

This is how loading data is often modelled:

```ts
interface LooseState {
  isLoading: boolean;
  error?: string;
  data?: string[];
}

const nonsense: LooseState = { isLoading: true, error: "Failed", data: ["a"] }; // which is it?
```

Three fields give eight combinations, and only four make sense. Say what you mean instead:

```ts
type State =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "success"; data: string[] };

function render(state: State): string {
  switch (state.status) {
    case "idle":
      return "Press search";
    case "loading":
      return "Loading…";
    case "error":
      return `Something went wrong: ${state.message}`;
    case "success":
      return state.data.length ? state.data.join(", ") : "Nothing found";
  }
}

for (const s of [
  { status: "loading" },
  { status: "error", message: "offline" },
  { status: "success", data: ["pear", "fig"] },
] satisfies State[]) {
  console.log(render(s));
}
```

```text
Loading…
Something went wrong: offline
pear, fig
```

Now `data` exists **only** in the success state. You cannot read it while loading, and you cannot forget the error. This one
idea removes more bugs from user interfaces than any other in this course.

```mermaid
flowchart LR
  I["idle"] -->|"search"| L["loading"]
  L -->|"response"| S["success with data"]
  L -->|"failure"| E["error with message"]
  E -->|"retry"| L
  S -->|"search again"| L
```

## Errors as values: the Result type

:::eli10 The honest vending machine
A bad machine takes your coin, and if something is wrong it falls over. An honest machine gives you either a drink or a note
that says "out of lemonade". You look at which one you got.
:::

`throw` is invisible in types: nothing in a function's signature says that it may fail. For failures you **expect** (bad input,
not found), return them:

```ts
type Result<T, E = string> = { ok: true; value: T } | { ok: false; error: E };

function parseAge(text: string): Result<number> {
  const age = Number(text);
  if (!Number.isInteger(age)) return { ok: false, error: `"${text}" is not a whole number` };
  if (age < 0 || age > 130) return { ok: false, error: `${age} is out of range` };
  return { ok: true, value: age };
}

for (const text of ["42", "abc", "200"]) {
  const result = parseAge(text);
  if (result.ok) console.log("age", result.value);
  else console.log("error:", result.error);
}

// Error: Property 'value' does not exist on type 'Result<number, string>'.
console.log(parseAge("7").value);
```

```text
age 42
error: "abc" is not a whole number
error: 200 is out of range
7
```

The caller cannot reach `value` without checking `ok`. Keep `throw` for bugs and for situations no caller can handle.

## Destructuring and tags

TypeScript follows a tag that you destructured, as long as the variables are `const` or never reassigned parameters:

```ts
type Msg = { type: "text"; body: string } | { type: "image"; url: string; alt: string };

function preview({ type, ...rest }: Msg): string {
  return type === "text" ? "text" : `image with ${Object.keys(rest).length} fields`;
}
function label(msg: Msg): string {
  const { type } = msg;
  return type === "text" ? msg.body : msg.alt; // still narrows `msg`
}
console.log(preview({ type: "image", url: "/a.png", alt: "A cat" }));
console.log(label({ type: "image", url: "/a.png", alt: "A cat" }));
```

```text
image with 2 fields
A cat
```

:::warning Destructure only what all members share
`const { type, body } = msg` is an error, because `body` does not exist on every member. Check the tag first, then read the
special fields.
:::

You can also narrow on more than strings: `true`/`false` (as in `ok`), numbers (`statusCode: 404`), `null`, and even
`undefined` work as tags.

## Practice

:::question Q1. What makes a union "discriminated"?
**Answer:** All members share a property whose type is a different literal in each one. Checking that property tells the compiler
which member it has.
:::

:::question Q2. Why does this not narrow?
```ts nocheck norun
type A = { type: string; a: number } | { type: string; b: number };
```
**Answer:** The tag is `string` in both members, not a literal. A check like `x.type === "a"` proves nothing. Use
`type: "a"` and `type: "b"`.
:::

:::question Q3. What does `assertNever(value)` do at compile time and at runtime?
**Answer:** At compile time it is an error unless every case was handled, because only `never` fits its parameter. At runtime it
throws if a value arrives that the types did not know about, such as a new status from the server.
:::

:::question Q4. How many combinations can three independent booleans represent, and why does it matter?
**Answer:** Eight. If only three or four make sense, the rest are states your code can fall into by accident. A union lists only
the valid ones.
:::

:::question Q5. When should a function return a `Result` and when should it throw?
**Answer:** Return a `Result` for failures the caller is expected to handle, such as invalid input. Throw for bugs and
unrecoverable problems. The signature then tells the truth about what can go wrong.
:::

:::question Q6. Must the tag be called `kind`?
**Answer:** No. Any shared property with literal types works. `type`, `status`, `ok` and `event` are all common.
:::

:::exercise Notifications
A notification is an email (`to`, `subject`), an SMS (`phone`) or a push (`deviceId`, optional `badge`). Write `describe` so
that adding a new kind causes a compile error.

**Solution**

```ts
type Notification_ =
  | { kind: "email"; to: string; subject: string }
  | { kind: "sms"; phone: string }
  | { kind: "push"; deviceId: string; badge?: number };

function describe(n: Notification_): string {
  switch (n.kind) {
    case "email":
      return `Email to ${n.to}: ${n.subject}`;
    case "sms":
      return `SMS to ${n.phone}`;
    case "push":
      return `Push to ${n.deviceId} (badge ${n.badge ?? 0})`;
    default:
      return n satisfies never;
  }
}
console.log(describe({ kind: "push", deviceId: "d-9" }));
```

```text
Push to d-9 (badge 0)
```

`n satisfies never` compiles only while all kinds are handled.
:::

:::exercise Refactor the loose payment
Rewrite this type so that a card payment always has the last four digits, a transfer always has an IBAN, and cash has neither.

```ts norun
type Payment = { method: string; last4?: string; iban?: string; amount: number };
```

**Solution**

```ts
type Payment = { amount: number } & (
  | { method: "card"; last4: string }
  | { method: "transfer"; iban: string }
  | { method: "cash" }
);

function receipt(p: Payment): string {
  switch (p.method) {
    case "card":
      return `${p.amount} by card ending ${p.last4}`;
    case "transfer":
      return `${p.amount} from ${p.iban}`;
    case "cash":
      return `${p.amount} in cash`;
  }
}
console.log(receipt({ method: "card", last4: "4242", amount: 30 }));
// Error: Argument of type '{ method: "transfer"; amount: number; }' is not assignable to
//        parameter of type 'Payment'.
receipt({ method: "transfer", amount: 30 });
```

```text
30 by card ending 4242
```

The shared field goes outside and `&` adds it to every member. The optional fields became required exactly where they belong.
:::

:::exercise A tiny state machine
A door is open, closed or locked (with a code). Write `next(door, action)` for the actions `open`, `close`, `lock` (with a code)
and `unlock` (with a code). Invalid actions return the door unchanged.

**Solution**

```ts
type Door = { state: "open" } | { state: "closed" } | { state: "locked"; code: string };
type Action =
  | { type: "open" }
  | { type: "close" }
  | { type: "lock"; code: string }
  | { type: "unlock"; code: string };

function next(door: Door, action: Action): Door {
  if (door.state === "closed" && action.type === "open") return { state: "open" };
  if (door.state === "open" && action.type === "close") return { state: "closed" };
  if (door.state === "closed" && action.type === "lock")
    return { state: "locked", code: action.code };
  if (door.state === "locked" && action.type === "unlock" && action.code === door.code) {
    return { state: "closed" };
  }
  return door;
}

const actions: Action[] = [
  { type: "close" },
  { type: "lock", code: "42" },
  { type: "open" },
  { type: "unlock", code: "42" },
];
let door: Door = { state: "open" };
for (const a of actions) {
  door = next(door, a);
  console.log(a.type, "->", door.state);
}
```

```text
close -> closed
lock -> locked
open -> locked
unlock -> closed
```

This is the same pattern as a Redux reducer or React's `useReducer`: a state union, an action union, and a function between them.
:::

:::remember
- Give each shape a shared property with its own literal value, and switch on it.
- Use `never` (`assertNever` or `satisfies never`) so that new cases cannot be forgotten.
- Replace groups of booleans and optional fields with a union of valid states.
- Return a `Result` for failures the caller should handle.
- Check the tag first, then read the fields that belong to it.
:::
