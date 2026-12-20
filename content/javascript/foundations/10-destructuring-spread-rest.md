# Destructuring, Spread & Rest

:::goals
- Unpack values from arrays and objects with destructuring
- Use default values, renaming, nested patterns and skipping items
- Swap variables in one line
- Destructure function parameters (the way React components read props)
- Use spread `...` to copy and combine arrays and objects, and to pass arguments
- Use rest `...` to collect "everything else" in parameters and patterns
- Understand that spread copies are shallow, and what that means for nested data
:::

## Destructuring: Unpacking in One Step

:::eli10 Unpacking a lunchbox
When you open a lunchbox, you take out the sandwich, the apple and the juice and put
each on the table in its own spot. **Destructuring** does that with data: it takes things
out of an array or object and puts each into its own named variable, all in one line.
:::

```js
// Without destructuring
const user = { name: "Neha", age: 14, city: "Surat" };
const name1 = user.name;
const age1 = user.age;

// With destructuring
const { name, age } = user;
console.log(name, age); // → Neha 14
```

The pattern on the **left** of `=` mirrors the shape of the data on the **right**.

## Array Destructuring

Array destructuring works **by position**.

```js
const rgb = [255, 128, 0];
const [red, green, blue] = rgb;
console.log(red, green, blue); // → 255 128 0

// Skip items with empty commas
const [first, , third] = ["a", "b", "c"];
console.log(first, third);     // → a c

// Fewer variables than items: the rest are ignored
const [x] = [10, 20, 30];
console.log(x);                // → 10

// More variables than items: missing ones are undefined
const [p, q, r] = [1, 2];
console.log(r);                // → undefined
```

### Defaults

A default is used when the value at that position is `undefined`.

```js
const [a = 1, b = 2, c = 3] = [10, undefined, null];
console.log(a, b, c); // → 10 2 null  (null is a real value, no default)
```

### Swapping variables

```js
let left = "L";
let right = "R";
[left, right] = [right, left];
console.log(left, right); // → R L
```

:::concept How the swap works
The right side `[right, left]` creates a **temporary array** `["R", "L"]` first. Then the
pattern on the left assigns its items to `left` and `right`. No temp variable is needed in
your code, but an array is created under the hood (engines optimise it well).

Watch out for a missing semicolon on the previous line: `foo()` followed by a line
starting with `[` is parsed as `foo()[...]`.
:::

### Destructuring any iterable

Array patterns work with **any iterable**: strings, Sets, Maps, generators.

```js
const [firstChar, ...others] = "hello";
console.log(firstChar, others);    // → h ["e", "l", "l", "o"]

const [[key, value]] = new Map([["theme", "dark"]]);
console.log(key, value);           // → theme dark
```

### Real-world: React's `useState`

```js
// useState returns a pair: [currentValue, setterFunction]
// const [count, setCount] = useState(0);

// Array destructuring lets you name the pair anything you like:
// const [isOpen, setIsOpen] = useState(false);
```

This is why `useState` returns an array, not an object: array destructuring lets each
caller choose names freely.

## Object Destructuring

Object destructuring works **by key name**, so order doesn't matter.

```js
const product = { id: 7, title: "Pen", price: 20, stock: 100 };

const { title, price } = product;
console.log(title, price); // → Pen 20

const { missing } = product;
console.log(missing);      // → undefined
```

### Renaming

Use `key: newName` to store a property in a variable with a different name.

```js
const { title: productName, price: cost } = product;
console.log(productName, cost); // → Pen 20
// console.log(title)           // the name "title" was NOT created here
```

:::eli10 Read the colon as "goes into"
In `{ title: productName }`, read it as "the **title** goes into **productName**". The
left side is where to look; the right side is the new variable's name.
:::

### Defaults (and renaming with defaults)

```js
const settings = { theme: "dark", fontSize: undefined, lang: null };

const {
  theme = "light",
  fontSize = 16,
  lang = "en",
  layout: pageLayout = "grid",   // rename AND default
} = settings;

console.log(theme, fontSize, lang, pageLayout); // → dark 16 null grid
```

Again, defaults only kick in for `undefined`, not for `null`.

### Nested destructuring

```js
const order = {
  id: 501,
  customer: {
    name: "Arjun",
    address: { city: "Kochi", pin: "682001" },
  },
  items: [
    { sku: "A1", qty: 2 },
    { sku: "B7", qty: 1 },
  ],
};

const {
  customer: {
    name: customerName,
    address: { city },
  },
  items: [firstItem, { sku: secondSku }],
} = order;

console.log(customerName, city, firstItem.sku, secondSku); // → Arjun Kochi A1 B7
// Note: "customer", "address" and "items" are NOT variables; they're just the path.
```

:::warning Destructuring `undefined` or `null` throws
```js
const { name } = undefined;        // → TypeError: Cannot destructure property 'name'
const { address: { city } } = {};  // → TypeError: address is undefined

// Fix: give the nested object a default
const { address: { city: c } = {} } = {};
console.log(c);                    // → undefined (no crash)
```
:::

### Computed keys and destructuring into existing variables

```js
const field = "email";
const { [field]: emailValue } = { email: "a@b.co" };
console.log(emailValue); // → "a@b.co"

// Assigning to already-declared variables needs parentheses
let w, h;
({ width: w, height: h } = { width: 100, height: 50 });
console.log(w, h);       // → 100 50
```

Without the parentheses, the `{` at the start of a statement is parsed as a block,
causing a `SyntaxError`.

### Destructuring primitives

Object patterns also work on primitives (they get wrapped):

```js
const { length } = "hello";
console.log(length);     // → 5

const { toFixed } = 5;   // works, though rarely useful
```

## Destructuring Function Parameters

:::eli10 Ordering by name instead of by position
Imagine ordering at a café by shouting a list: "Large, no, yes, two!" Nobody knows what
that means. It's much clearer to say "size: large, sugar: no, milk: yes, cups: two".
Passing **one object** and destructuring it in the parameters is ordering by name.
:::

```js
// Positional: what do true and false mean at the call site?
function createButton(label, primary, disabled, size) { /* ... */ }
createButton("Save", true, false, "lg");

// Named options with destructuring and defaults
function createButtonBetter({
  label,
  primary = false,
  disabled = false,
  size = "md",
} = {}) {
  return { label, primary, disabled, size };
}

console.log(createButtonBetter({ label: "Save", primary: true }));
// → { label: "Save", primary: true, disabled: false, size: "md" }

console.log(createButtonBetter());
// → { label: undefined, primary: false, disabled: false, size: "md" }
```

:::tip Always add `= {}` to an object parameter
Without the trailing `= {}`, calling `createButtonBetter()` with no argument tries to
destructure `undefined` and throws. The `= {}` gives the whole parameter a default empty
object, and then each field's default fills in.
:::

### React components read props this way

```jsx
// props is one object; destructuring picks the fields and sets defaults
function Avatar({ src, alt = "User avatar", size = 40, ...rest }) {
  return <img src={src} alt={alt} width={size} height={size} {...rest} />;
}

// <Avatar src="/me.png" className="rounded" />
// rest → { className: "rounded" } is forwarded to <img>
```

### Destructuring in loops and callbacks

```js
const users = [
  { id: 1, name: "Ana", role: "admin" },
  { id: 2, name: "Ben", role: "user" },
];

for (const { name, role } of users) {
  console.log(`${name} (${role})`);
}

const names = users.map(({ name }) => name);        // → ["Ana", "Ben"]

for (const [key, value] of Object.entries({ a: 1, b: 2 })) {
  console.log(key, value);                          // → a 1, b 2
}
```

## Spread `...`

:::eli10 Spreading cards on a table
You have a deck of cards in a box. **Spread** is tipping the box over and spreading all
the cards out on the table, one by one. Now you can put them into a new box, mix them
with another deck, or hand them out to players.
:::

Spread **expands** an iterable (or an object's own properties) into individual items.

### Spread with arrays

```js
const veg = ["carrot", "pea"];
const fruit = ["apple", "mango"];

const all = [...veg, ...fruit];              // combine
console.log(all); // → ["carrot", "pea", "apple", "mango"]

const copy = [...veg];                       // shallow copy
const withExtra = ["start", ...veg, "end"];  // insert anywhere
const chars = [..."hi"];                     // → ["h", "i"]
const unique = [...new Set([1, 1, 2, 3, 3])];// → [1, 2, 3]
```

### Spread in function calls

```js
const nums = [5, 1, 9, 3];
console.log(Math.max(...nums));     // → 9  (instead of Math.max.apply(null, nums))

function greet(first, last) {
  return `Hello ${first} ${last}`;
}
const parts = ["Ada", "Lovelace"];
console.log(greet(...parts));       // → "Hello Ada Lovelace"

const date = new Date(...[2025, 0, 15]); // spread works with new, too
```

### Spread with objects (ES2018)

```js
const base = { theme: "dark", fontSize: 14 };
const user = { fontSize: 16, name: "Ira" };

const merged = { ...base, ...user };
console.log(merged); // → { theme: "dark", fontSize: 16, name: "Ira" }  (later wins)

const updated = { ...base, fontSize: 18 };   // copy with one change
const withDefaults = { fontSize: 12, ...user }; // user values override the default
```

:::concept What object spread copies
Object spread copies **own, enumerable** properties (including symbol keys) into a
**new** object using define semantics. It does **not** copy:

- the prototype (class instances become plain objects, losing their methods),
- getters as getters (it calls the getter and copies the **value**),
- non-enumerable properties.

```js
class Point {
  constructor(x) { this.x = x; }
  double() { return this.x * 2; }
}
const p = { ...new Point(3) };
console.log(p.x, typeof p.double); // → 3 "undefined"
```

Spreading `null` or `undefined` into an object is fine (nothing is copied):
`{ ...null }` → `{}`. That makes conditional spreading easy:

```js
const isAdmin = true;
const props = { name: "Ana", ...(isAdmin && { role: "admin" }) };
console.log(props); // → { name: "Ana", role: "admin" }
```
(`...false` also copies nothing.) Array spread is stricter: `[...null]` throws, because
`null` isn't iterable.
:::

## Rest `...`

:::eli10 "And the rest go in this bag"
Spread **unpacks**. Rest does the opposite: it **packs** whatever is left over into one
bag. "You take the first sweet, you take the second, and **the rest** go in this bag."
:::

Same three dots, opposite job. The rule: **on the left side of `=` or in a parameter
list, `...` is rest (collect). On the right side or in a call/literal, it's spread
(expand).**

### Rest in function parameters

```js
function logAll(level, ...messages) {
  console.log(`[${level}]`, messages);
}
logAll("warn", "disk", "almost", "full");
// → [warn] ["disk", "almost", "full"]

const sumAll = (...nums) => nums.reduce((a, b) => a + b, 0);
console.log(sumAll(1, 2, 3)); // → 6
```

### Rest in array destructuring

```js
const [winner, runnerUp, ...others] = ["Gold", "Silver", "Bronze", "4th", "5th"];
console.log(winner, runnerUp, others); // → Gold Silver ["Bronze", "4th", "5th"]

const [head, ...tail] = [1];
console.log(head, tail);               // → 1 []  (rest is always an array)
```

### Rest in object destructuring

```js
const user = { id: 1, password: "secret", name: "Ana", email: "a@x.io" };

const { password, ...safeUser } = user;  // remove a key without mutating
console.log(safeUser); // → { id: 1, name: "Ana", email: "a@x.io" }
```

:::warning Rest must be last
`const [...start, last] = arr;` and `function f(...args, last) {}` are `SyntaxError`s.
There can be only one rest element and it must come last. (To get the last item, use
`arr.at(-1)`.)
:::

### Spread vs rest summary

| Where | Name | Does |
|-------|------|------|
| `[...arr]`, `{ ...obj }` | spread | expands items/properties into a new literal |
| `fn(...args)` | spread | expands an iterable into separate arguments |
| `function f(...args)` | rest | collects remaining arguments into an array |
| `const [a, ...rest] = arr` | rest | collects remaining items into an array |
| `const { a, ...rest } = obj` | rest | collects remaining properties into an object |

## The Shallow-Copy Warning

:::eli10 Copying a folder of shortcuts
Spreading an object is like copying a folder full of **shortcuts**. The new folder is
yours, and you can add or remove shortcuts freely. But if a shortcut points to another
folder, both copies point to the **same** inner folder. Change something inside that
inner folder, and both see it.
:::

```js
const original = {
  name: "Team A",
  members: ["Ana", "Ben"],
  meta: { created: 2024 },
};

const copy = { ...original };

copy.name = "Team B";             // top level: independent
copy.members.push("Cal");         // nested: SHARED!
copy.meta.created = 2025;         // nested: SHARED!

console.log(original.name);       // → "Team A"
console.log(original.members);    // → ["Ana", "Ben", "Cal"]  (changed!)
console.log(original.meta.created); // → 2025                 (changed!)
```

```text
original ──► { name: "Team A", members ─┐, meta ─┐ }
                                         │        │
                                         ▼        ▼
                                  ["Ana","Ben"]  { created }
                                         ▲        ▲
                                         │        │
copy     ──► { name: "Team B", members ─┘, meta ─┘ }
```

### Correct nested updates

Spread **at every level you change**:

```js
const next = {
  ...original,
  members: [...original.members, "Cal"],
  meta: { ...original.meta, created: 2025 },
};
```

Or deep-clone when you truly need an independent copy:

```js
const deep = structuredClone(original);
deep.members.push("Zed");
console.log(original.members.includes("Zed")); // → false
```

:::tip Choosing a copy strategy
- **Updating state** (React/Redux): spread only along the path you change. Unchanged
  branches keep their references, so memoised components skip re-rendering. This is
  called **structural sharing**.
- **Truly independent copy** of plain data: `structuredClone`.
- **Deeply nested updates** everywhere: use Immer (built into Redux Toolkit), which lets
  you write "mutating" code that produces immutable updates.
:::

## Practice

:::question Q1. What does this print?
```js
const [a, b = 5, c = 10] = [1, null];
console.log(a, b, c);
```
**Answer:** `1 null 10`. Defaults apply only when the value is `undefined`. Position 1
holds `null` (a real value), so `b` is `null`. Position 2 is missing (`undefined`), so
`c` gets its default.
:::

:::question Q2. How do you swap two variables without a temporary variable?
**Answer:** With array destructuring: `[a, b] = [b, a];`. The right side builds a
temporary array of the current values, which the left pattern then assigns in the new
order.
:::

:::question Q3. What's the difference between spread and rest?
**Answer:** They use the same `...` syntax but do opposite things. **Spread** expands an
iterable or object into individual elements/properties (in array/object literals and
function calls). **Rest** collects multiple elements into a single array or object (in
parameter lists and destructuring patterns). Position tells them apart.
:::

:::question Q4. What does this print?
```js
const { a: { b } = { b: 2 } } = { a: undefined };
const { x: y = 3 } = {};
console.log(b, y, typeof x);
```
**Answer:** `2 3 "undefined"`. `a` is `undefined`, so the nested default `{ b: 2 }` is
used and `b` is `2`. In the second line, property `x` goes into variable `y`, which gets
the default `3`; no variable called `x` is created.
:::

:::question Q5. Why does `function f({ a, b }) {}` crash when called as `f()`, and how do you fix it?
**Answer:** With no argument the parameter is `undefined`, and destructuring `undefined`
throws `TypeError`. Fix it with a default for the whole parameter:
`function f({ a, b } = {}) {}`.
:::

:::question Q6. Is `{ ...obj }` a deep copy?
**Answer:** No, it's shallow. Top-level properties are copied, but nested objects and
arrays are shared by reference. Mutating nested data through the copy changes the
original. Use spread at every level you modify, or `structuredClone` for a full deep copy.
:::

:::question Q7. What does this print?
```js
const arr = [1, 2, 3];
const obj = { ...arr };
console.log(obj, [..."ab", ...[3]]);
```
**Answer:** `{ "0": 1, "1": 2, "2": 3 }` and `["a", "b", 3]`. Object spread copies an
array's own enumerable properties (its indexes). Array spread iterates the string
character by character and the array item by item.
:::

:::question Q8. Why does `useState` return an array instead of an object?
**Answer:** So callers can name the two values whatever they want with array
destructuring (`const [isOpen, setIsOpen] = useState(false)`). With an object, every call
would need renaming syntax like `const { value: isOpen, setValue: setIsOpen } = ...`.
:::

:::exercise Parse a config with defaults
Write `parseConfig(options)` that returns a full config. Use parameter destructuring with
defaults for `host` (`"localhost"`), `port` (`3000`), and a nested `db` object with `name`
(`"app"`) and `pool` (`5`). Calling with no argument must work.

**Solution**

```js
function parseConfig({
  host = "localhost",
  port = 3000,
  db: { name = "app", pool = 5 } = {},
} = {}) {
  return { host, port, db: { name, pool } };
}

console.log(parseConfig());
// → { host: "localhost", port: 3000, db: { name: "app", pool: 5 } }

console.log(parseConfig({ port: 8080, db: { pool: 20 } }));
// → { host: "localhost", port: 8080, db: { name: "app", pool: 20 } }
```

Why it works: the outer `= {}` handles a missing argument, the `= {}` after the `db`
pattern handles a missing `db`, and each field default fills in individual gaps.
:::

:::exercise Immutable list helpers
Using only spread, rest and destructuring (no mutating methods), write:
`insertAt(arr, index, item)`, `removeAt(arr, index)` and `moveItem(arr, from, to)`.

**Solution**

```js
const insertAt = (arr, index, item) => [
  ...arr.slice(0, index),
  item,
  ...arr.slice(index),
];

const removeAt = (arr, index) => [
  ...arr.slice(0, index),
  ...arr.slice(index + 1),
];

const moveItem = (arr, from, to) => insertAt(removeAt(arr, from), to, arr[from]);

const list = ["a", "b", "c", "d"];
console.log(insertAt(list, 1, "x"));  // → ["a", "x", "b", "c", "d"]
console.log(removeAt(list, 2));       // → ["a", "b", "d"]
console.log(moveItem(list, 0, 3));    // → ["b", "c", "d", "a"]
console.log(list);                    // → ["a", "b", "c", "d"] (unchanged)
```

Why it works: `slice` copies parts without mutating and spread stitches them into a new
array. `moveItem` is "remove, then insert", which is how drag-and-drop list reordering is
usually implemented. (ES2023's `toSpliced` can do the first two in one call.)
:::

:::exercise Split props
Write `splitProps(props, keys)` that returns `[picked, rest]`: an object with only the
listed keys, and an object with everything else. It's the pattern UI libraries use to
separate their own props from ones forwarded to the DOM.

**Solution**

```js
function splitProps(props, keys) {
  const picked = {};
  const rest = { ...props };
  for (const key of keys) {
    if (Object.hasOwn(rest, key)) {
      picked[key] = rest[key];
      delete rest[key];        // safe: rest is our own fresh copy
    }
  }
  return [picked, rest];
}

const props = { variant: "primary", size: "lg", onClick: () => {}, id: "save" };
const [own, domProps] = splitProps(props, ["variant", "size"]);
console.log(own);                  // → { variant: "primary", size: "lg" }
console.log(Object.keys(domProps)); // → ["onClick", "id"]
console.log(Object.keys(props).length); // → 4 (original untouched)
```

Why it works: we spread into a fresh object first, so deleting from `rest` never touches
the caller's `props`. Returning a pair lets callers name the results with array
destructuring. When the keys are known in advance, plain rest destructuring
(`const { variant, size, ...domProps } = props`) is even simpler.
:::

:::remember
- Array destructuring works by position; object destructuring works by key name.
- Defaults apply only for `undefined`, never for `null`.
- `{ key: newName = default }` renames and sets a default in one go.
- Destructuring `null`/`undefined` throws; add `= {}` defaults for parameters and nested patterns.
- `[a, b] = [b, a]` swaps variables.
- Spread expands (literals and calls); rest collects (parameters and patterns) and must be last.
- `const { secret, ...safe } = obj` removes keys without mutating.
- Spread copies are shallow: spread every level you change, or use `structuredClone`.
:::
