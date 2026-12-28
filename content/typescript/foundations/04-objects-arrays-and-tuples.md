# Objects, Arrays and Tuples

:::goals
- Describe the shape of an object, including optional and read-only properties
- Type arrays, arrays of objects and nested data
- Use tuples when position matters
- Explain excess property checks and why they only sometimes appear
- Model dictionaries with index signatures and `Record`
- Update data without mutating it, with the compiler's help
:::

## Object types

:::eli10 A form with named boxes
A library card form has boxes: name, address, phone. A form with no name is refused. A form with the
name written in the phone box is refused too. An object type is that empty form: it says which boxes
there are and what may be written in each one.
:::

```ts
type Book = {
  title: string;
  pages: number;
  author: { name: string; country: string }; // objects can be nested
};

const book: Book = {
  title: "The Kite",
  pages: 210,
  author: { name: "R. Mehta", country: "India" },
};

console.log(`${book.title} by ${book.author.name}`);

// Error: Property 'author' is missing in type '{ title: string; pages: number; }' but
//        required in type 'Book'.
const draft: Book = { title: "Untitled", pages: 0 };
```

```text
The Kite by R. Mehta
```

### Optional properties

A `?` means "this box may be left empty". Reading it gives you the type **or** `undefined`, so the
compiler makes you deal with the empty case:

```ts
type Profile = {
  name: string;
  nickname?: string;
};

function displayName(p: Profile) {
  // Error: 'p.nickname' is possibly 'undefined'.
  console.log(p.nickname.length);
  return p.nickname ?? p.name; // use the nickname, or fall back to the name
}

console.log(displayName({ name: "Leo", nickname: "Lion" }));
```

```text
4
Lion
```

:::concept Missing and undefined are slightly different
`nickname?: string` accepts both a missing key and `nickname: undefined`. Usually that is fine. When the
difference matters (for example, an update where "missing" means "leave it" and "undefined" means "clear
it"), turn on `exactOptionalPropertyTypes`, which only allows the key to be missing.
:::

### Read-only properties

```ts
type Order = {
  readonly id: string;
  total: number;
};

const order: Order = { id: "A-17", total: 40 };
order.total = 45;
// Error: Cannot assign to 'id' because it is a read-only property.
order.id = "A-18";
console.log(order);
```

```text
{ id: 'A-18', total: 45 }
```

`readonly` is a compile-time promise only. The output shows that the assignment still happened at
runtime. If you need real protection, use `Object.freeze`, which TypeScript also understands.

## Excess property checks

:::eli10 The customs officer at the front door
When you hand a parcel over fresh at the counter, the officer opens it and says "there is something in
here that is not on the form". If the parcel comes from your own shelf, already packed earlier, they only
check that everything on the form is inside, and ignore the extras.
:::

```ts
type Options = { width: number; color?: string };
declare function draw(options: Options): void;

// Error: Object literal may only specify known properties, but 'colour' does not exist in
//        type 'Options'. Did you mean to write 'color'?
draw({ width: 10, colour: "red" });

const saved = { width: 10, colour: "red" };
draw(saved); // no error!
```

Why the difference? TypeScript is **structural**: a value fits a type if it has at least the needed
properties. Extras are normally harmless, so `saved` is accepted. But when you write an object literal
directly in place, an unknown property is almost certainly a typo, so the compiler adds an extra check for
that case only.

:::warning The trap
Moving an object into a variable first silently turns the typo check off. Annotate the variable
(`const saved: Options = …`) and the check comes back.
:::

## Arrays

:::eli10 An egg box
An egg box holds eggs, as many as you like, and only eggs. `string[]` is a box that holds strings. If you
try to put a stone in, the lid does not close.
:::

```ts
const tags: string[] = ["new", "sale"];
const prices: Array<number> = [10, 20]; // same thing, longer spelling
const people: { name: string; age: number }[] = [
  { name: "Ana", age: 34 },
  { name: "Ben", age: 17 },
];

const adults = people.filter((p) => p.age >= 18).map((p) => p.name);
//    ^? const adults: string[]
console.log(adults, tags.length + prices.length);

// Error: Argument of type 'number' is not assignable to parameter of type 'string'.
tags.push(5);
```

```text
[ 'Ana' ] 4
```

Types flow through `filter`, `map` and `reduce` without any annotation from you. That flow is what makes
TypeScript pleasant.

### Read-only arrays

When a function only reads a list, say so. The caller learns that their array is safe:

```ts
function average(values: readonly number[]) {
  // Error: Property 'sort' does not exist on type 'readonly number[]'.
  values.sort();
  return values.reduce((a, b) => a + b, 0) / values.length;
}
console.log(average([4, 8, 6]));
```

```text
6
```

A normal array can be passed to a `readonly` parameter. The reverse is not allowed, because the function
might change a list that promised not to change.

:::tip Use the copying methods
`toSorted`, `toReversed`, `toSpliced` and `with` (ES2023) return a new array and work on read-only arrays.
They replace the old habit of writing `[...items].sort()`.
:::

### The index that is not there

```ts
const queue: string[] = [];
const next = queue[0];
//    ^? const next: string
console.log(next);
```

```text
undefined
```

The type says `string`; the value is `undefined`. TypeScript trusts you here because checking every index
would be noisy. Turn on `noUncheckedIndexedAccess` to make it honest:

```ts
// @noUncheckedIndexedAccess: true
const queue: string[] = [];
const next = queue[0];
//    ^? const next: string | undefined
console.log(next?.toUpperCase() ?? "queue is empty");
```

```text
queue is empty
```

This option is not part of `strict`, but it is recommended for new projects.

## Tuples: arrays with fixed positions

:::eli10 A bus ticket
On a bus ticket the first number is the seat and the second is the price. Nobody writes "seat" next to
it; the position tells you. If you swap them, you pay 14 and sit in seat 250.
:::

A tuple type lists the type of each position:

```ts
type Point = [x: number, y: number]; // the names are only labels for humans
const start: Point = [3, 7];
const [x, y] = start;
console.log(x + y);

// Error: Type '[number]' is not assignable to type 'Point'.
const wrong: Point = [3];
// Error: Tuple type 'Point' of length '2' has no element at index '2'.
console.log(start[2]);

function minMax(values: number[]): [min: number, max: number] {
  return [Math.min(...values), Math.max(...values)];
}
const [low, high] = minMax([4, 9, 2]);
console.log(low, high);
```

```text
10
undefined
2 9
```

You already know one famous tuple: React's `useState` returns `[value, setValue]`.

Tuples may have optional items `[number, number?]` and a rest part:

```ts
type LogLine = [level: "info" | "error", ...parts: string[]];

const line: LogLine = ["error", "disk", "is", "full"];
const [level, ...parts] = line;
//               ^? const parts: string[]
console.log(level.toUpperCase(), parts.join(" "));
```

```text
ERROR disk is full
```

:::tip Object or tuple?
Use a tuple when there are two or three items and the order is obvious, or when callers should choose
their own names. In every other case an object is clearer: `{ min, max }` needs no explanation.
:::

## Dictionaries: when you do not know the keys

:::eli10 A phone book
You cannot list everyone in a phone book in advance. But you know the rule: every entry is a name, and
next to each name there is a phone number.
:::

```ts
const stock: Record<string, number> = { apple: 4, pear: 0 };
stock.mango = 12;

for (const [fruit, count] of Object.entries(stock)) {
  console.log(`${fruit}: ${count}`);
}

type Stock = { [fruit: string]: number }; // the same type, written as an index signature
const more: Stock = { fig: 3 };
console.log(more.fig, more.kiwi);
```

```text
apple: 4
pear: 0
mango: 12
3 undefined
```

If you **do** know the keys, use them. The compiler then insists that every key is present:

```ts
type Size = "s" | "m" | "l";

const labels: Record<Size, string> = { s: "Small", m: "Medium", l: "Large" };
// Error: Property 'l' is missing in type '{ s: string; m: string; }' but required in type
//        'Record<Size, string>'.
const partial: Record<Size, string> = { s: "Small", m: "Medium" };
console.log(labels.m, Object.keys(partial).length);
```

```text
Medium 2
```

For a dictionary that changes a lot, `Map<string, number>` is often the better choice: it has a real size,
any type of key, and `get` honestly returns `number | undefined`.

## Changing data without mutation

```ts
type Todo = { readonly id: number; readonly text: string; readonly done: boolean };

const todos: readonly Todo[] = [
  { id: 1, text: "Learn tuples", done: false },
  { id: 2, text: "Drink water", done: false },
];

const toggle = (list: readonly Todo[], id: number): Todo[] =>
  list.map((t) => (t.id === id ? { ...t, done: !t.done } : t));

console.log(toggle(todos, 2));
console.log("original:", todos[1].done);
```

```text
[
  { id: 1, text: 'Learn tuples', done: false },
  { id: 2, text: 'Drink water', done: true }
]
original: false
```

With `readonly` everywhere, the compiler rejects accidental mutation. This is exactly what React and Redux
need.

## Practice

:::question Q1. Why does this compile even though `Pet` has no `age`?
```ts nocheck norun
type Pet = { name: string };
const rex = { name: "Rex", age: 3 };
const pet: Pet = rex;
```
**Answer:** Types are structural. `rex` has everything a `Pet` needs, and extra properties are fine. The
excess property check only applies to an object literal written directly where the type is expected.
:::

:::question Q2. What is the type of `p.city` if the type says `city?: string`?
**Answer:** `string | undefined`. You must handle the missing case with `?.`, `??` or an `if`.
:::

:::question Q3. Does `readonly` stop a value from changing at runtime?
**Answer:** No. It is erased like every other type. It stops *your code* from compiling if it assigns to the
property. Use `Object.freeze` for a runtime guarantee.
:::

:::question Q4. When is a tuple a better choice than an array?
**Answer:** When the number of items is fixed and each position has its own meaning, like `[x, y]` or
`[value, setValue]`. An array means "any number of items of the same type".
:::

:::question Q5. What is the difference between `Record<string, number>` and `Record<"a" | "b", number>`?
**Answer:** The first is an open dictionary: any key is allowed and none is required. The second requires
exactly the keys `a` and `b`; leaving one out is an error.
:::

:::question Q6. `const first = items[0]` has type `Item` but the array may be empty. How do you fix that?
**Answer:** Turn on `noUncheckedIndexedAccess`, which makes the type `Item | undefined`, or use
`items.at(0)`, whose type already includes `undefined`.
:::

:::exercise Model a playlist
A playlist has an id that never changes, a name, an optional description, and a list of songs. Each song
has a title and a length as minutes and seconds. Write the types and a function that returns the total
number of seconds.

**Solution**

```ts
type Song = { title: string; length: [minutes: number, seconds: number] };
type Playlist = { readonly id: string; name: string; description?: string; songs: Song[] };

function totalSeconds(playlist: Playlist): number {
  return playlist.songs.reduce((sum, { length: [m, s] }) => sum + m * 60 + s, 0);
}

const morning: Playlist = {
  id: "p1",
  name: "Morning",
  songs: [
    { title: "Sunrise", length: [3, 20] },
    { title: "Coffee", length: [2, 45] },
  ],
};
console.log(totalSeconds(morning));
```

```text
365
```

The tuple keeps minutes and seconds in a fixed order, and its labels show up in the editor.
:::

:::exercise Count words
Write `countWords(text)` that returns how often each word appears, using a dictionary type.

**Solution**

```ts
function countWords(text: string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const word of text.toLowerCase().split(/\s+/).filter(Boolean)) {
    counts[word] = (counts[word] ?? 0) + 1;
  }
  return counts;
}
console.log(countWords("the cat and the hat and the bat"));
```

```text
{ the: 3, cat: 1, and: 2, hat: 1, bat: 1 }
```

`counts[word] ?? 0` handles the first time a word is seen. With `noUncheckedIndexedAccess` on, the compiler
would force you to write it.
:::

:::exercise Remove an item without mutating
Write `removeAt(items, index)` for a list of strings. It must not change the original, and it must refuse to
compile if someone adds a mutation later.

**Solution**

```ts
function removeAt(items: readonly string[], index: number): string[] {
  return items.toSpliced(index, 1);
}

const colors = ["red", "green", "blue"];
console.log(removeAt(colors, 1), colors.length);
```

```text
[ 'red', 'blue' ] 3
```

The `readonly string[]` parameter removes `splice`, `push` and `sort` from the menu, so a future mutation is
a compile error.
:::

:::remember
- An object type lists property names and types; `?` marks optional and `readonly` marks fixed.
- Extra properties are allowed, except in an object literal written in place.
- `T[]` holds any number of `T`; a tuple `[A, B]` has fixed positions.
- `items[0]` may lie about being present. Turn on `noUncheckedIndexedAccess`.
- `Record<Keys, Value>` with known keys forces you to supply every one.
- Mark inputs `readonly` when you only read them.
:::
