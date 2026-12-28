# Interfaces and Type Aliases

:::goals
- Name and reuse shapes with `type` and `interface`
- Extend interfaces and combine types with `&`
- Explain declaration merging and when it helps or hurts
- Choose between `type` and `interface` with clear reasons
- Describe objects that are also functions, and objects with methods
- Organise the types of a small project
:::

## Giving a shape a name

:::eli10 A nickname for a long description
"The tall girl with the red bike who lives next to the bakery" is a mouthful. After you say "that is Nina", you just say
Nina. A type alias and an interface are both ways to say "from now on, this shape is called …".
:::

```ts
type Coordinates = { lat: number; lng: number };

interface Place {
  name: string;
  position: Coordinates;
}

const cafe: Place = { name: "Blue Door", position: { lat: 18.52, lng: 73.85 } };
console.log(`${cafe.name} at ${cafe.position.lat}, ${cafe.position.lng}`);
```

```text
Blue Door at 18.52, 73.85
```

For an object shape the two are nearly the same. A `type` alias can name **anything**, while an `interface` only
describes objects (including functions and arrays):

```ts
type Id = string | number;                  // a union
type Pair = [string, number];               // a tuple
type Compare = (a: number, b: number) => number; // a function
type Name = Place["name"];                  // a type taken from another type

interface Place { name: string }
```

Neither exists at runtime. They are names for the compiler and for people.

## Extending and combining

:::eli10 A pizza menu
A Margherita has a base, tomato and cheese. A Funghi is "everything on a Margherita, plus mushrooms". You do not write
the whole list again.
:::

```ts
interface Animal {
  name: string;
}
interface Dog extends Animal {
  breed: string;
}
interface Puppy extends Dog {
  weeksOld: number;
}

type Timestamps = { createdAt: Date; updatedAt: Date };
type SavedDog = Dog & Timestamps; // & means "both at once"

const rex: Puppy = { name: "Rex", breed: "Beagle", weeksOld: 9 };
const saved: SavedDog = { ...rex, createdAt: new Date(0), updatedAt: new Date(0) };
console.log(saved.name, saved.createdAt.getUTCFullYear());
```

```text
Rex 1970
```

An interface may extend a type alias (if it is an object shape), and a type may intersect an interface, so you can mix
them freely.

### The difference shows when they conflict

```ts
interface Base {
  id: number;
}

// Error: Interface 'Broken' incorrectly extends interface 'Base'.
interface Broken extends Base {
  id: string;
}

type Silent = Base & { id: string }; // no error here…
type Id = Silent["id"];
//   ^? type Id = never
```

`extends` reports the conflict at once. `&` quietly builds a property that is both a number and a string, which is
`never`, and you find out later when nothing fits. For "take this object and change one field", use neither. Use `Omit`:

```ts
interface Base { id: number; label: string }
type WithTextId = Omit<Base, "id"> & { id: string };
const w: WithTextId = { id: "a1", label: "ok" };
console.log(w);
```

```text
{ id: 'a1', label: 'ok' }
```

## Declaration merging

:::eli10 Two people adding to one shopping list
If two people write on the same list on the fridge, the shop trip includes both. Two interfaces with the same name in the
same place become one bigger interface.
:::

```ts
interface AppConfig { theme: string }
interface AppConfig { language: string }

// Error: Property 'language' is missing in type '{ theme: string; }' but required in type
//        'AppConfig'.
const config: AppConfig = { theme: "dark" };
```

Two `type` aliases with one name are simply an error. Merging exists so that you can add to types you do not own. A common
use is telling TypeScript about something you attached to `window`:

```ts norun
declare global {
  interface Window {
    analytics: { track(event: string): void };
  }
}

window.analytics.track("page_view");
export {};
```

Inside your own app, merging is usually an accident: two files declare `interface User` in the global scope and silently
become one. Using modules (`import`/`export`) prevents it.

## Methods, functions with properties, constructors

```ts
interface Player {
  name: string;
  play(track: string): string;            // method
  stop: () => void;                       // property that holds a function
  readonly volume: number;
}

interface Greeter {
  (name: string): string;                 // the object can be called…
  language: string;                       // …and also has a property
}

const hello = ((name) => `Hello ${name}`) as Greeter;
hello.language = "en";
console.log(hello("Ana"), hello.language);

const radio: Player = { name: "Radio", volume: 5, play: (t) => `playing ${t}`, stop() {} };
console.log(radio.play("jazz"));
```

```text
Hello Ana en
playing jazz
```

:::concept Method or property syntax?
`play(track: string): string` and `play: (track: string) => string` look the same, but the compiler checks the parameters of
the **property** form more strictly (`strictFunctionTypes`). The method form is looser for historical reasons. For
callbacks in your own types, prefer the property form. The course on the type system explains why under "variance".
:::

## type or interface?

:::eli10 Pen or pencil
Both write. What annoys people is a page that switches every second word. Pick one for a reason and stay with it.
:::

| | `interface` | `type` |
|---|---|---|
| Object shapes | Yes | Yes |
| Unions, tuples, primitives, functions | No (functions yes) | Yes |
| Mapped and conditional types | No | Yes |
| Extend | `extends`, reports conflicts | `&`, may give `never` |
| Can be reopened (merging) | Yes | No |
| Shown in errors | By its name | Name, sometimes expanded |
| Speed on huge codebases | `extends` is cached, faster | Large `&` chains are slower |

A simple rule that works well: **use `interface` for objects that others will extend (public APIs, class contracts), and
`type` for everything else**, or use `type` everywhere except when you need merging. Consistency beats either choice.

## Where to put types

- Keep a type next to the code that owns it. `Cart` belongs in `cart.ts`, not in a giant `types.ts`.
- Export a type when another module needs it, and import it with `import type`.
- Derive instead of repeating. `Pick<User, "id" | "name">` follows `User` when it changes.
- Name things by what they are: `User`, `OrderStatus`. Prefixes like `IUser` or `TUser` add nothing.

```ts
interface User { id: string; name: string; email: string; passwordHash: string }

type PublicUser = Omit<User, "passwordHash">;
type UserPatch = Partial<Pick<User, "name" | "email">>;

function toPublic({ passwordHash, ...rest }: User): PublicUser {
  return rest;
}
function applyPatch(user: User, patch: UserPatch): User {
  return { ...user, ...patch };
}

const ana: User = { id: "1", name: "Ana", email: "a@example.com", passwordHash: "x9" };
console.log(toPublic(applyPatch(ana, { name: "Anna" })));
```

```text
{ id: '1', name: 'Anna', email: 'a@example.com' }
```

## Practice

:::question Q1. Name two things a `type` can do that an `interface` cannot.
**Answer:** A type alias can name a union (`"a" | "b"`), a tuple, a primitive, or a mapped or conditional type. An interface
can only describe an object-like shape.
:::

:::question Q2. What happens when you declare the same interface twice in one file?
**Answer:** They merge into one interface with the members of both. If the same property has different types, that is an
error. Doing it with `type` is always an error.
:::

:::question Q3. What is the type of `x` in `type A = { x: string } & { x: number }`?
**Answer:** `string & number`, which is `never`, because no value is both. No useful `A` can be created. Use `Omit` to
replace a property.
:::

:::question Q4. Can an interface extend a type alias?
**Answer:** Yes, as long as the alias is an object type with known members. It cannot extend a union.
:::

:::question Q5. Why do some teams prefer `extends` over `&` for performance?
**Answer:** An interface is a named, cached type and its conflicts are checked once. Big intersections are recomputed and
merged each time they are compared, which adds up in very large projects.
:::

:::question Q6. How do you add a `session` property to a type that comes from a library?
**Answer:** With declaration merging: reopen the library's interface inside `declare module "library" { … }` (called module
augmentation) or inside `declare global { … }` for global types.
:::

:::exercise Types for a small shop
Model `Product`, `DigitalProduct` (a product with a `downloadUrl`) and `CartLine` (a product with a quantity). Write
`lineTotal`.

**Solution**

```ts
interface Product { id: string; name: string; price: number }
interface DigitalProduct extends Product { downloadUrl: string }
type CartLine = { product: Product; quantity: number };

const lineTotal = ({ product, quantity }: CartLine): number => product.price * quantity;

const ebook: DigitalProduct = { id: "e1", name: "TS Notes", price: 9, downloadUrl: "/e1.pdf" };
console.log(lineTotal({ product: ebook, quantity: 2 }));
```

```text
18
```

A `DigitalProduct` can be used anywhere a `Product` is wanted, because it has everything a `Product` has. `CartLine`
**contains** a product instead of extending it, because a line is not a kind of product.
:::

:::exercise Replace a property safely
An API sends dates as strings. Create `ApiEvent` from `Event_` without repeating the other fields, and a function that
converts it.

**Solution**

```ts
interface CalendarEvent { title: string; room: string; startsAt: Date }
type ApiEvent = Omit<CalendarEvent, "startsAt"> & { startsAt: string };

const fromApi = (e: ApiEvent): CalendarEvent => ({ ...e, startsAt: new Date(e.startsAt) });

const event = fromApi({ title: "Demo", room: "B2", startsAt: "2026-05-04T10:00:00Z" });
console.log(event.startsAt.getUTCHours(), event.room);
```

```text
10 B2
```

If `CalendarEvent` gains a field, `ApiEvent` gains it as well.
:::

:::exercise A callable counter
Describe and build a function that counts how often it was called, readable at `counter.calls`, with a `reset()` method.

**Solution**

```ts
interface Counter {
  (): number;
  calls: number;
  reset(): void;
}

function createCounter(): Counter {
  const counter = Object.assign(() => ++counter.calls, {
    calls: 0,
    reset(): void {
      counter.calls = 0;
    },
  }) as Counter;
  return counter;
}

const c = createCounter();
c();
c();
console.log(c.calls);
c.reset();
console.log(c.calls);
```

```text
2
0
```

The interface has a call signature plus properties. The assertion is needed because the function refers to itself while it
is being built.
:::

:::remember
- `type` names anything; `interface` names object shapes and can be extended and merged.
- `extends` reports conflicts; `&` can silently create `never`.
- Interfaces with the same name in the same scope merge. Use it for global and library types only.
- Derive types with `Pick`, `Omit` and `Partial` so that there is one source of truth.
- Choose one style for your team and stay consistent.
:::
