# Enums, as const and satisfies

:::goals
- Use numeric and string enums, and know what they become in JavaScript
- Explain the problems with numeric and `const` enums
- Replace enums with `as const` objects or literal unions
- Use `satisfies` to check a value without losing its exact type
- Build lookup tables that stay in sync with a union
:::

## Enums

:::eli10 The buttons in a lift
A lift has buttons: ground, first, second. You cannot press "blue". An enum is a small panel of allowed buttons, each with a
name.
:::

```ts
enum Direction {
  Up,
  Down,
}
enum Role {
  Admin = "admin",
  Viewer = "viewer",
}

function can(role: Role): boolean {
  return role === Role.Admin;
}

console.log(Direction.Up, Direction.Down, Role.Viewer, can(Role.Admin));
// Error: Argument of type '"admin"' is not assignable to parameter of type 'Role'.
can("admin");
```

```text
0 1 viewer true
```

Enums are one of the few TypeScript features that **create code**. `Role` becomes a real object at runtime. Look at what a numeric
enum turns into:

```ts
enum Direction { Up, Down }
console.log(Direction);
console.log(Direction[0], Object.keys(Direction).length);
```

```text
{ '0': 'Up', '1': 'Down', Up: 0, Down: 1 }
Up 4
```

A numeric enum also maps backwards, from number to name. So `Object.keys` gives four keys for two members, a well-known surprise
when people try to loop over an enum.

### Why many teams avoid enums today

| Issue | Detail |
|---|---|
| Not erasable | Node.js cannot run a file with an `enum` by only stripping types |
| Numeric enums are easy to break | Inserting a member in the middle changes all later numbers |
| Strings do not fit | `"admin"` is refused where `Role` is wanted, even though it is the same text |
| `const enum` | Is inlined at build time and causes trouble with bundlers and published libraries |

Enums are not wrong, and you will meet them in existing code. For new code there is a simpler tool.

## Literal unions and `as const` objects

:::eli10 A list on the wall
You do not need a special lift panel. A list on the wall that says "only these three words" does the job, and everyone can read it.
:::

**Only need the type?** A union is enough. It has autocomplete, needs no import, and disappears at runtime:

```ts
type Role = "admin" | "editor" | "viewer";
const role: Role = "editor";
console.log(role);
```

```text
editor
```

**Also need the values at runtime** (to loop over, or show in a menu)? Write the values once and derive the type:

```ts
const ROLES = ["admin", "editor", "viewer"] as const;
type Role = (typeof ROLES)[number];
//   ^? type Role = "admin" | "editor" | "viewer"

const isRole = (text: string): text is Role => (ROLES as readonly string[]).includes(text);

console.log(ROLES.length, isRole("editor"), isRole("king"));
```

```text
3 true false
```

Read `(typeof ROLES)[number]` from the inside: take the type of the array, then the type of any element at a number index.

**Want names as well, like an enum?** Use an object:

```ts
const Status = {
  Active: "active",
  Paused: "paused",
} as const;
type Status = (typeof Status)[keyof typeof Status];
//   ^? type Status = "active" | "paused"

const s: Status = Status.Paused; // use it like an enum…
const t: Status = "active";      // …or pass the plain string
console.log(s, t, Object.values(Status));
```

```text
paused active [ 'active', 'paused' ]
```

A value and a type may share a name, because they live in different worlds. `keyof typeof Status` means "the keys of that object",
and indexing with them gives "the values".

## `satisfies`: check, but keep the details

:::eli10 The teacher who does not rewrite your essay
One teacher checks your essay and replaces it with a summary: "an essay about animals". Another teacher checks that it follows the
rules and gives you back your own words. `satisfies` is the second teacher.
:::

An annotation checks a value but then **forgets** the details:

```ts
type Color = string | [r: number, g: number, b: number];

const annotated: Record<string, Color> = { primary: "#c6f24e", danger: [255, 60, 60] };
// Error: Property 'toUpperCase' does not exist on type 'Color'.
annotated.primary.toUpperCase();
annotated.whatever; // no error: any key is allowed

const palette = {
  primary: "#c6f24e",
  danger: [255, 60, 60],
} satisfies Record<string, Color>;

console.log(palette.primary.toUpperCase(), palette.danger[0]);
// Error: Property 'whatever' does not exist on type '{ primary: string; danger: [number,
//        number, number]; }'.
palette.whatever;
```

```text
#C6F24E 255
```

With `satisfies`, the compiler checked that every value is a `Color`, and still remembers that `primary` is a string and `danger` a
tuple.

| You write | Checked? | Type you get back |
|---|---|---|
| `const x: T = value` | Yes | `T` (details lost) |
| `const x = value as T` | Hardly | `T` (you are trusted) |
| `const x = value satisfies T` | Yes | The value's own precise type |
| `const x = value as const satisfies T` | Yes | Precise, read-only and literal |

## Lookup tables that cannot go out of date

:::eli10 A coat rack with names
There is one hook for each child, with the name above it. If a new child joins the class and has no hook, you see it at once.
:::

Replace a long `switch` that only maps values with a record keyed by the union:

```ts
type Status = "todo" | "doing" | "done";

const STATUS = {
  todo: { label: "To do", color: "grey" },
  doing: { label: "In progress", color: "blue" },
  done: { label: "Done", color: "green" },
} as const satisfies Record<Status, { label: string; color: string }>;

const badge = (status: Status) => `${STATUS[status].label} (${STATUS[status].color})`;
console.log(badge("doing"));

type Label = (typeof STATUS)[Status]["label"];
//   ^? type Label = "To do" | "In progress" | "Done"
```

```text
In progress (blue)
```

Add `"blocked"` to `Status`, and the table is an error until you fill it in.

## Practice

:::question Q1. Which of these exist at runtime: `enum`, `type`, `interface`, `as const` object?
**Answer:** The `enum` and the object. An enum compiles to a JavaScript object. `as const` is erased, but the object it was written on
is ordinary JavaScript. Types and interfaces disappear.
:::

:::question Q2. How many keys does `Object.keys(E)` give for `enum E { A, B, C }`?
**Answer:** Six: `"0"`, `"1"`, `"2"`, `"A"`, `"B"`, `"C"`. Numeric enums also store the reverse mapping. String enums do not.
:::

:::question Q3. What does `(typeof LIST)[number]` mean when `LIST = ["a", "b"] as const`?
**Answer:** The union of the elements, `"a" | "b"`. Without `as const` it would be `string`.
:::

:::question Q4. When do you use `satisfies` instead of an annotation?
**Answer:** When you want the value checked against a type but still need its precise inferred type afterwards: exact keys, literal
values, or which member of a union each property is. Config objects, routes and themes are typical.
:::

:::question Q5. Why is a numeric enum in a database risky?
**Answer:** The stored number depends on the order in the source. Insert a new member before others and old rows change their meaning. Use
string values.
:::

:::question Q6. Can a type and a constant have the same name?
**Answer:** Yes. Types and values have separate namespaces. `const Status = {…}` with `type Status = …` is a common pattern, and one
import brings both.
:::

:::exercise Convert an enum
Replace this enum so that the file runs in Node.js without a build step, keeping `LogLevel.Warn` working.

```ts norun
enum LogLevel { Debug = "debug", Warn = "warn", Error = "error" }
```

**Solution**

```ts
const LogLevel = { Debug: "debug", Warn: "warn", Error: "error" } as const;
type LogLevel = (typeof LogLevel)[keyof typeof LogLevel];

function log(level: LogLevel, message: string) {
  console.log(`[${level}] ${message}`);
}
log(LogLevel.Warn, "disk is almost full");
log("error", "disk is full");
```

```text
[warn] disk is almost full
[error] disk is full
```

Existing uses stay the same, and plain strings are accepted as well.
:::

:::exercise Typed routes
Create a `routes` object where every value must start with `/`, but the exact keys and paths are still known.

**Solution**

```ts
const routes = {
  home: "/",
  course: "/typescript",
  playground: "/playground",
} as const satisfies Record<string, `/${string}`>;

type RouteName = keyof typeof routes;
//   ^? type RouteName = "home" | "course" | "playground"
const go = (name: RouteName) => console.log("going to", routes[name]);
go("playground");
// Error: Argument of type '"blog"' is not assignable to parameter of type '"home" |
//        "course" | "playground"'.
go("blog");
```

```text
going to /playground
going to undefined
```

`` `/${string}` `` is a template literal type: any text that starts with a slash. Try to add `about: "about"` and see the error.
:::

:::exercise A select menu from one source
From a single constant, derive a `Size` type, the list of options for a menu, and a check for text that comes from a URL.

**Solution**

```ts
const SIZES = { s: "Small", m: "Medium", l: "Large" } as const;
type Size = keyof typeof SIZES;

const options = Object.entries(SIZES).map(([value, label]) => ({ value, label }));
const isSize = (text: string): text is Size => Object.hasOwn(SIZES, text);

const fromUrl = "m";
console.log(options.length, isSize(fromUrl) ? SIZES[fromUrl] : "unknown", isSize("toString"));
```

```text
3 Medium false
```

`Object.hasOwn` is used instead of `in`, because `"toString" in SIZES` would be `true`.
:::

:::remember
- Enums create runtime code. Literal unions and `as const` objects do the same job with plain JavaScript.
- `(typeof LIST)[number]` turns a constant list into a union.
- `(typeof OBJ)[keyof typeof OBJ]` turns a constant object into a union of its values.
- `satisfies` checks a value and keeps its precise type.
- `Record<Union, …>` tables force you to handle new members.
:::
