# Variables & Data Types

:::goals
- Declare variables with `let`, `const` and `var`, and know when to use each
- Name things well and follow JavaScript naming rules and conventions
- Know all 7 primitive types, including `BigInt` and `Symbol`
- Understand objects as the one non-primitive type (arrays and functions included)
- Use `typeof` correctly, including its famous quirks like `typeof null`
- Explain copy-by-value vs copy-by-reference with memory diagrams
- Tell the difference between "changing a variable" and "changing an object" (mutability)
:::

## What Is a Variable?

:::eli10 A variable is a labelled box
Imagine you have a box and you stick a label on it that says `score`. You put the number
`10` inside. Later you can look in the box ("what is my score?") or swap what's inside
("now my score is 20"). A **variable** is a name (the label) that points to a value
(what's inside).
:::

```js
let score = 10;       // create a box called "score", put 10 in it
console.log(score);   // → 10
score = 20;           // swap the contents
console.log(score);   // → 20
```

The two parts are the **declaration** (`let score`) and the **assignment** (`= 10`). You can
do them separately:

```js
let city;             // declared, not assigned
console.log(city);    // → undefined
city = "Pune";
console.log(city);    // → "Pune"
```

## `let`, `const` and `var`

:::eli10 Three kinds of boxes
- `const` is a box with a **lock on the label**. Once you put something in, you can't swap
  it for something else.
- `let` is a normal box. You can swap what's inside whenever you want.
- `var` is an **old-style** box from before 2015. It ignores some walls (blocks) and can be
  used before it's made, which confuses people. We keep it only for old code.
:::

```js
const PI = 3.14159;
PI = 3;               // → TypeError: Assignment to constant variable.

let count = 0;
count = count + 1;    // fine → 1

var legacy = "old";
var legacy = "again"; // allowed! var can be re-declared (a source of bugs)

let modern = "new";
let modern = "again"; // → SyntaxError: Identifier 'modern' has already been declared
```

| | `var` | `let` | `const` |
|---|---|---|---|
| Scope | function | block `{ }` | block `{ }` |
| Re-assign | yes | yes | no |
| Re-declare in same scope | yes | no | no |
| Hoisted | yes, as `undefined` | yes, but in TDZ | yes, but in TDZ |
| Creates `window` property at top level | yes | no | no |
| Must be initialised | no | no | yes |

```js
if (true) {
  var a = 1;
  let b = 2;
  const c = 3;
}
console.log(a);  // → 1           (var ignores the block)
console.log(b);  // → ReferenceError: b is not defined
```

:::warning `const` does not mean "frozen"
`const` locks the **binding** (which value the name points to), not the **value**. If the
value is an object or array, you can still change what's inside it.

```js
const user = { name: "Zoya" };
user.name = "Zara";      // allowed: changing the object's contents
console.log(user.name);  // → "Zara"

user = { name: "Other" }; // → TypeError: the binding itself is locked
```

To stop changes inside, use `Object.freeze` (see the Objects chapter).
:::

:::tip Which one should I use?
Use **`const` by default**. Switch to **`let`** only when you really need to re-assign
(counters, accumulators, values that change in a loop). **Avoid `var`** in new code. This
makes code easier to read: when you see `let`, you know "this changes later".
:::

:::note Hoisting and the TDZ
`let` and `const` can't be used before their declaration line: that area is called the
**Temporal Dead Zone**. `var` can be, but it gives `undefined`. Chapter 6 explains this in
detail.
:::

## Naming Variables

Rules (the engine enforces these):

- Names can contain letters, digits, `_` and `$`.
- Names **cannot start with a digit**: `1st` is invalid, `first` is fine.
- Names are **case-sensitive**: `total` and `Total` are different variables.
- You can't use **reserved words**: `let`, `class`, `return`, `function`, `if`, `new`, ...
- Unicode letters are allowed (`const café = 1`), but stick to ASCII in team code.

Conventions (the team enforces these):

| Style | Use for | Example |
|-------|---------|---------|
| `camelCase` | variables, functions | `userName`, `getTotal` |
| `PascalCase` | classes, React components | `ShoppingCart`, `UserCard` |
| `UPPER_SNAKE_CASE` | true constants known before running | `MAX_RETRIES`, `API_URL` |
| `_leadingUnderscore` | "private by convention" (old style) | `_cache` |
| `isX` / `hasX` / `canX` | booleans | `isOpen`, `hasError` |

```js
// Hard to read
let d = 7;
let x = true;

// Clear
const daysUntilDeadline = 7;
const isLoggedIn = true;
```

:::tip Good names are documentation
A name should say **what** a value means, not **how** it is stored. Prefer
`activeUsers` over `arr2`, and `retryDelayMs` over `delay` (the unit is in the name).
:::

## The Two Families of Types

:::eli10 Simple things vs containers
There are two families of values. **Primitives** are simple, single things: a number, a
word, yes/no. You can't open them up and change their insides. **Objects** are containers
that hold other things: a backpack with pockets, a list, a toy machine (a function).
:::

JavaScript has **8 types**: 7 primitives and 1 object type.

| Type | Example | `typeof` result |
|------|---------|-----------------|
| `undefined` | `undefined` | `"undefined"` |
| `null` | `null` | `"object"` (historic bug) |
| `boolean` | `true`, `false` | `"boolean"` |
| `number` | `42`, `3.14`, `NaN`, `Infinity` | `"number"` |
| `bigint` | `9007199254740993n` | `"bigint"` |
| `string` | `"hi"`, `'hi'`, `` `hi` `` | `"string"` |
| `symbol` | `Symbol("id")` | `"symbol"` |
| `object` | `{}`, `[]`, `new Date()`, functions | `"object"` / `"function"` |

## The 7 Primitives

### `undefined` and `null`

:::eli10 Empty box vs box with "nothing" written on a note
`undefined` is a box that **nobody has filled yet**. `null` is a box where someone
**deliberately put a note saying "nothing"**. Both mean "no value", but `null` is on
purpose.
:::

```js
let a;
console.log(a);                 // → undefined (never assigned)

const user = { name: "Ian" };
console.log(user.age);          // → undefined (missing property)

function noReturn() {}
console.log(noReturn());        // → undefined (no return value)

let selectedItem = null;        // "nothing selected" – set on purpose
```

:::tip Convention
Let the language produce `undefined`. When **you** want to say "empty on purpose", use
`null`. APIs like `document.querySelector` return `null` when nothing is found, and JSON
supports `null` but not `undefined`.
:::

### `boolean`

Just `true` and `false`. Comparisons produce booleans.

```js
const isAdult = 20 >= 18;   // → true
const hasItems = [].length > 0; // → false
```

### `number`

One number type for integers and decimals: a **64-bit floating point** value (IEEE 754
"double").

```js
const age = 30;
const price = 19.99;
const big = 1_000_000;        // underscores for readability → 1000000
const hex = 0xff;             // → 255
const binary = 0b1010;        // → 10
const octal = 0o17;           // → 15
const sci = 2.5e3;            // → 2500

console.log(10 / 0);          // → Infinity
console.log(-10 / 0);         // → -Infinity
console.log("abc" * 2);       // → NaN ("Not a Number")
console.log(typeof NaN);      // → "number"  (yes, really)
console.log(0.1 + 0.2);       // → 0.30000000000000004
```

Integers are only exact up to `Number.MAX_SAFE_INTEGER` (2^53 − 1 = 9,007,199,254,740,991).
Floating point and its traps are covered in Chapter 7.

### `bigint`

:::eli10 A number with no ceiling
Normal numbers are like a calculator screen: after a certain size, they start rounding.
`BigInt` is like writing a number on a roll of paper that never ends. It can be as big as
you need, but only whole numbers.
:::

```js
console.log(9007199254740991 + 2);    // → 9007199254740992 (wrong! rounded)
console.log(9007199254740991n + 2n);  // → 9007199254740993n (exact)

const id = BigInt("123456789012345678901234567890");
console.log(typeof id);               // → "bigint"

console.log(7n / 2n);                 // → 3n (integer division, rounds toward zero)
console.log(1n + 1);                  // → TypeError: Cannot mix BigInt and other types
console.log(1n + BigInt(1));          // → 2n
console.log(1n == 1, 1n === 1);       // → true false
```

Use BigInt for very large IDs (like database IDs from Twitter/X or Snowflake),
cryptography, or exact large-integer maths. Don't use it for money with decimals.

### `string`

Text. Three quote styles; backticks make **template literals** that allow `${}`
interpolation and multi-line text.

```js
const first = 'Mira';
const last = "Shah";
const greeting = `Hello, ${first} ${last}!`;   // → "Hello, Mira Shah!"
const multi = `Line 1
Line 2`;
console.log(greeting.length);                  // → 17
console.log(greeting[0]);                      // → "H"
```

Strings are **immutable**: methods return new strings and never change the original.
Chapter 7 covers every useful string method.

### `symbol`

:::eli10 A name tag that can never be copied
A `Symbol` is a guaranteed-unique ID. Even if two symbols have the same description, they
are different, like two kids both named "Sam" who are still different people.
:::

```js
const id1 = Symbol("id");
const id2 = Symbol("id");
console.log(id1 === id2);          // → false (always unique)
console.log(id1.description);      // → "id"

const user = { name: "Kai" };
const secret = Symbol("secret");
user[secret] = 42;

console.log(Object.keys(user));    // → ["name"]   (symbols are hidden from normal loops)
console.log(JSON.stringify(user)); // → {"name":"Kai"}
console.log(user[secret]);         // → 42
```

Uses: unique property keys that can't clash with other code, and **well-known symbols**
that let you hook into language behaviour, such as `Symbol.iterator` (make an object usable
in `for...of`) and `Symbol.toPrimitive` (control type conversion).

```js
// Symbol.for uses a global registry: same key → same symbol
console.log(Symbol.for("app") === Symbol.for("app")); // → true
```

## Objects: The One Non-Primitive Type

Everything that isn't a primitive is an **object**: plain objects, arrays, functions,
dates, maps, sets, regular expressions, errors, class instances.

```js
const person = { name: "Lena", age: 28 };     // plain object
const scores = [90, 85, 77];                  // array (an object with number keys)
function greet() { return "hi"; }             // function (a callable object)
const today = new Date();                     // date object

greet.description = "says hi";               // functions can hold properties too
console.log(greet.description);               // → "says hi"
```

:::concept Primitive wrappers (autoboxing)
How can `"hi".toUpperCase()` work if strings are primitives with no properties? When you
access a property on a primitive, the engine temporarily wraps it in an object
(`String`, `Number`, `Boolean`, `Symbol`, `BigInt`), calls the method from
`String.prototype`, then throws the wrapper away.

```js
const s = "hi";
s.extra = 123;          // set on a temporary wrapper that is discarded
console.log(s.extra);   // → undefined
```

Never create wrappers yourself with `new String("x")`: they are objects, so
`new String("a") === "a"` is `false` and `if (new Boolean(false))` is truthy.
`null` and `undefined` have no wrappers, which is why `null.x` throws a `TypeError`.
:::

## `typeof` and Its Quirks

`typeof` returns a string describing a value's type.

```js
typeof undefined;          // → "undefined"
typeof true;               // → "boolean"
typeof 42;                 // → "number"
typeof 42n;                // → "bigint"
typeof "hi";               // → "string"
typeof Symbol();           // → "symbol"
typeof {};                 // → "object"
typeof [];                 // → "object"     (arrays are objects)
typeof null;               // → "object"     (famous bug)
typeof function () {};     // → "function"   (special case for callable objects)
typeof class {};           // → "function"   (classes are functions)
typeof NaN;                // → "number"
typeof notDeclaredAtAll;   // → "undefined"  (no ReferenceError!)
```

:::concept Why is `typeof null === "object"`?
In the first JavaScript engine (1995), values were stored with a small **type tag** in
their lowest bits. Objects had the tag `000`. `null` was represented as the NULL pointer,
which was all zeros, so its tag also read as `000` → "object". A fix was proposed for
ES2015 but rejected because it would break too many existing websites. It will never
change.
:::

:::warning `typeof` and the TDZ
`typeof` is safe for **undeclared** names, but not for `let`/`const` names in their
Temporal Dead Zone:

```js
console.log(typeof later);  // → ReferenceError: Cannot access 'later' before initialization
let later = 1;
```
:::

### Reliable type checks

```js
value === null;                     // check for null
value == null;                      // null OR undefined (the one good use of ==)
Array.isArray(value);               // arrays (works across iframes too)
typeof value === "function";        // functions
Number.isNaN(value);                // NaN, without coercion
value instanceof Date;              // objects built by a constructor

// Precise tag for any value
Object.prototype.toString.call(null);        // → "[object Null]"
Object.prototype.toString.call([]);          // → "[object Array]"
Object.prototype.toString.call(new Date());  // → "[object Date]"
```

```js
function typeOf(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}
console.log(typeOf(null), typeOf([]), typeOf({})); // → null array object
```

## Primitives vs References: How Values Are Copied

This is one of the most important ideas in JavaScript. It explains countless bugs, and it
is the reason React and Redux insist on "immutable updates".

:::eli10 Photocopy vs house address
**Primitives are copied like a photocopy.** If I photocopy your drawing and scribble on my
copy, your drawing is fine.

**Objects are shared like a house address.** If I write your home address on a paper and
give it to a friend, we both have the address to the **same house**. If my friend paints
the front door red, you'll see a red door too. Copying the address did not copy the house.
:::

### Copy by value (primitives)

```js
let a = 10;
let b = a;   // copy the VALUE 10 into b
b = 20;

console.log(a); // → 10  (unchanged)
console.log(b); // → 20
```

```text
After let b = a;          After b = 20;
+-----+------+            +-----+------+
|  a  |  10  |            |  a  |  10  |
+-----+------+            +-----+------+
|  b  |  10  |            |  b  |  20  |
+-----+------+            +-----+------+
Two independent boxes.
```

### Copy by reference (objects)

```js
const original = { score: 10 };
const copy = original;  // copy the REFERENCE (the address), not the object
copy.score = 99;

console.log(original.score); // → 99  (same object!)
console.log(original === copy); // → true
```

```text
   STACK (names)                  HEAP (objects)
+----------+-----------+
| original |  0x01A4 --+------>  +----------------+
+----------+-----------+    +--> | { score: 99 }  |  address 0x01A4
| copy     |  0x01A4 --+----+    +----------------+
+----------+-----------+
Both names hold the same address → one shared object.
```

### Re-assigning vs mutating

```js
let p1 = { name: "A" };
let p2 = p1;

p2 = { name: "B" };   // RE-ASSIGN: p2 now points to a NEW object
console.log(p1.name); // → "A"  (p1 untouched)

let p3 = p1;
p3.name = "C";        // MUTATE: change the shared object
console.log(p1.name); // → "C"
```

```text
p2 = { name: "B" }                 p3.name = "C"
p1 ---> { name: "A" }              p1 --+
p2 ---> { name: "B" }  (new)       p3 --+--> { name: "C" }  (same object changed)
```

### Functions receive copies too

JavaScript is always **pass by value**, but for objects, the value being passed **is the
reference**. This is sometimes called "pass by sharing".

```js
function addPoint(player) {
  player.points += 1;       // mutates the caller's object
}
function replacePlayer(player) {
  player = { points: 0 };   // only changes the local parameter
}

const hero = { points: 5 };
addPoint(hero);
console.log(hero.points);   // → 6
replacePlayer(hero);
console.log(hero.points);   // → 6  (replacement didn't leak out)
```

### Comparing values

Primitives compare by **value**. Objects compare by **identity** (same address?).

```js
console.log("hi" === "hi");          // → true
console.log({ a: 1 } === { a: 1 }); // → false (two different objects)
console.log([] === []);              // → false

const x = [1, 2];
const y = x;
console.log(x === y);                // → true (same reference)
```

### Making real copies

```js
const settings = { theme: "dark", layout: { cols: 2 } };

// Shallow copies: new outer object, nested objects still shared
const s1 = { ...settings };
const s2 = Object.assign({}, settings);

s1.theme = "light";          // fine, settings.theme still "dark"
s1.layout.cols = 3;          // shared nested object!
console.log(settings.layout.cols); // → 3

// Deep copy: every level is new
const deep = structuredClone(settings);
deep.layout.cols = 4;
console.log(settings.layout.cols); // → 3 (untouched)
```

```text
Shallow copy with spread:

settings --> { theme: "dark",  layout: ---+ }
                                          +--> { cols: 3 }   <- shared!
s1       --> { theme: "light", layout: ---+ }
```

:::warning Shallow copies only go one level deep
Spread (`...`), `Object.assign`, `Array.from` and `slice` copy only the top level. Nested
objects are still shared. Use `structuredClone` for a deep copy of plain data (it does not
copy functions, DOM nodes or class prototypes).
:::

:::concept Where do values really live?
The "primitives on the stack, objects on the heap" picture is a helpful **mental model**,
not a promise. Engines are free to optimise. In V8, small integers ("Smis") are stored
directly inside the pointer; most other values, including strings and doubles, actually
live on the heap. What matters for behaviour is the **semantics**: primitives are
immutable and compared by value, so it is impossible to tell whether they were shared or
copied. Objects are mutable and compared by identity, so sharing is visible.
:::

## Mutability

:::eli10 Stickers vs stone carvings
A **mutable** thing is like a sticker book: you can add, remove and swap stickers. An
**immutable** thing is like a stone carving: to "change" it, you must carve a new stone.
Primitives are stone carvings. Objects are sticker books.
:::

```js
// Primitives are immutable
let word = "cat";
word.toUpperCase();     // returns "CAT" but does NOT change word
console.log(word);      // → "cat"
word[0] = "b";          // silently ignored (TypeError in strict mode)
console.log(word);      // → "cat"
word = "bat";           // re-assignment makes word point to a NEW string
```

```js
// Objects are mutable
const list = [1, 2, 3];
list.push(4);           // changes the array in place
console.log(list);      // → [1, 2, 3, 4]
```

### Immutable updates (the React/Redux way)

Instead of changing an object, create a new one with the change applied. The old object
stays the same, so anyone holding it sees consistent data, and a quick `===` check tells
you "something changed".

```js
const state = { user: "Ana", todos: ["read"] };

// Mutable (avoid in React state)
// state.todos.push("code");

// Immutable
const next = { ...state, todos: [...state.todos, "code"] };

console.log(state.todos);           // → ["read"]
console.log(next.todos);            // → ["read", "code"]
console.log(state === next);        // → false  (React sees a change)
console.log(state.user === next.user); // → true (unchanged parts are reused)
```

:::tip Why frameworks love immutability
React compares the old and new state with `Object.is`. If you mutate and pass the same
object, React thinks "nothing changed" and skips the re-render. Creating new objects makes
change detection a cheap reference check instead of a deep comparison.
:::

## Practice

:::question Q1. What is the difference between `let`, `const` and `var`?
**Answer:** `var` is function-scoped, can be re-declared, and is hoisted with the value
`undefined`; at the top level it creates a property on `window`. `let` and `const` are
block-scoped, can't be re-declared in the same scope, and are hoisted into the Temporal
Dead Zone (using them before the declaration throws). `const` must be initialised and its
binding can't be re-assigned, though an object it points to can still be mutated.
:::

:::question Q2. List all the primitive types in JavaScript.
**Answer:** `undefined`, `null`, `boolean`, `number`, `bigint`, `string` and `symbol`.
Everything else (arrays, functions, dates, maps...) is an `object`.
:::

:::question Q3. Why does `typeof null` return `"object"`?
**Answer:** It's a bug from the first implementation. Values had a type tag in their low
bits; objects used `000`, and `null` was the all-zero pointer, so it looked like an
object. It can't be fixed without breaking the web. Check for null with `value === null`.
:::

:::question Q4. What does this print?
```js
const a = { n: 1 };
const b = a;
b.n = 2;
const c = { ...a };
c.n = 3;
console.log(a.n, b.n, c.n);
```
**Answer:** `2 2 3`. `b` holds the same reference as `a`, so `b.n = 2` changes the shared
object. `c` is a new (shallow-copied) object, so changing `c.n` does not affect `a`.
:::

:::question Q5. Is JavaScript pass-by-value or pass-by-reference?
**Answer:** Always **pass-by-value**. For objects, the value passed is a reference
(sometimes called pass-by-sharing). The function can mutate the shared object, but
re-assigning the parameter inside the function doesn't affect the caller's variable.
A true pass-by-reference language would let the function replace the caller's variable.
:::

:::question Q6. What's the difference between `undefined` and `null`?
**Answer:** `undefined` means a value was never assigned (missing variable value, missing
property, missing argument, function with no `return`). `null` is an intentional "empty"
value that a programmer assigns. `typeof undefined` is `"undefined"`, `typeof null` is
`"object"`. `null == undefined` is `true`, but `null === undefined` is `false`. JSON
supports `null`, not `undefined`.
:::

:::question Q7. When would you use `BigInt`, and what can't you do with it?
**Answer:** Use it for integers beyond `Number.MAX_SAFE_INTEGER` (2^53 − 1), such as
64-bit IDs or exact large-integer maths. You can't mix it with `number` in arithmetic
without converting (`1n + 1` throws), it has no decimals (`7n / 2n` is `3n`), `Math`
methods don't accept it, and `JSON.stringify` throws on it unless you add a `toJSON`.
:::

:::question Q8. What does this print?
```js
let s = "hello";
s[0] = "J";
s.toUpperCase();
console.log(s);
```
**Answer:** `hello`. Strings are immutable: index assignment is ignored (a `TypeError` in
strict mode) and `toUpperCase()` returns a new string that was never stored.
:::

:::exercise Write a `getType` helper
Write `getType(value)` that returns a precise lowercase type name: `"null"`, `"array"`,
`"date"`, `"regexp"`, `"map"`, `"set"`, `"function"`, `"object"`, plus the normal
primitive names.

**Solution**

```js
function getType(value) {
  if (value === null) return "null";
  const basic = typeof value;
  if (basic !== "object") return basic; // primitives and "function"
  // "[object Array]" → "array"
  return Object.prototype.toString.call(value).slice(8, -1).toLowerCase();
}

console.log(getType(null));        // → "null"
console.log(getType([1, 2]));      // → "array"
console.log(getType(new Date()));  // → "date"
console.log(getType(/x/));         // → "regexp"
console.log(getType(new Map()));   // → "map"
console.log(getType(() => {}));    // → "function"
console.log(getType(10n));         // → "bigint"
```

Why it works: `typeof` handles primitives and functions. For objects,
`Object.prototype.toString` returns an internal tag like `[object Date]`; slicing off
`"[object "` and `"]"` leaves the type name.
:::

:::exercise Fix the shared-state bug
This code is meant to create two independent carts, but adding to one changes both. Fix it.

```js
const emptyCart = { items: [] };
const cartA = emptyCart;
const cartB = emptyCart;
cartA.items.push("apple");
console.log(cartB.items); // → ["apple"]  (bug!)
```

**Solution**

```js
function createCart() {
  return { items: [] };       // a brand-new object every call
}

const cartA = createCart();
const cartB = createCart();
cartA.items.push("apple");
console.log(cartB.items);     // → []

// Or deep-copy a template:
const template = { items: [] };
const cartC = structuredClone(template);
```

Why it works: each call to `createCart` builds a new object and a new array, so the carts
share no references. Note that `{ ...emptyCart }` alone would **not** fix it: the `items`
array would still be shared (shallow copy).
:::

:::exercise Immutable update
Given `state`, produce `next` where the second todo is marked `done: true`, without
mutating `state`. Verify `state` is unchanged and that the first todo object is reused.

```js
const state = {
  filter: "all",
  todos: [
    { id: 1, text: "Learn let/const", done: true },
    { id: 2, text: "Learn types", done: false },
  ],
};
```

**Solution**

```js
const next = {
  ...state,
  todos: state.todos.map((todo) =>
    todo.id === 2 ? { ...todo, done: true } : todo
  ),
};

console.log(state.todos[1].done);                 // → false (unchanged)
console.log(next.todos[1].done);                  // → true
console.log(next.todos[0] === state.todos[0]);    // → true  (reused)
console.log(next.todos === state.todos);          // → false (new array)
```

Why it works: spread creates a new outer object, `map` creates a new array, and only the
changed todo gets a new object. Everything else is shared safely because it wasn't
changed. This is exactly how Redux reducers update state.
:::

:::remember
- Use `const` by default, `let` when you must re-assign, and avoid `var`.
- `const` locks the binding, not the object: its contents can still change.
- There are 7 primitives (`undefined`, `null`, `boolean`, `number`, `bigint`, `string`, `symbol`) and one object type.
- `typeof null` is `"object"` (a historic bug); `typeof` of a function is `"function"`; use `Array.isArray` for arrays.
- Primitives are copied by value and compared by value. Objects are copied by reference and compared by identity.
- JavaScript is always pass-by-value; for objects, the value is a reference.
- Spread and `Object.assign` make shallow copies; `structuredClone` makes deep copies of plain data.
- Immutable updates (new objects instead of mutation) make change detection cheap, which is why React and Redux rely on them.
:::
