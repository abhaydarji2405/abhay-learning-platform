# Objects

:::goals
- Create objects with literals, shorthand properties, shorthand methods and computed keys
- Read, add, update and delete properties with dot and bracket notation
- Check for properties correctly: `in` vs `Object.hasOwn` vs `!== undefined`
- Use `Object.keys`, `values`, `entries`, `fromEntries` and `assign`, and iterate objects
- Read nested data safely with `?.` and give defaults with `??`
- Write methods, take a first look at `this`, and use getters and setters
- Protect objects with `Object.freeze`, `seal` and `preventExtensions` (and know they're shallow)
- Compare objects correctly, by reference or by content
:::

## What Is an Object?

:::eli10 An object is a labelled backpack
An object is like a backpack with **labelled pockets**. One pocket says `name` and holds
"Riya". Another says `age` and holds `10`. Another says `sayHi` and holds an action she
can do. You find things by the **label**, not by a number like in an array.
:::

An object is a collection of **properties**. Each property is a **key** (a string or a
symbol) and a **value** (anything, including other objects and functions).

```js
const student = {
  name: "Riya",
  age: 10,
  hobbies: ["chess", "drawing"],
  address: { city: "Jaipur", pin: "302001" },
  sayHi() {
    return `Hi, I'm ${this.name}`;
  },
};

console.log(student.name);           // → "Riya"
console.log(student.hobbies[1]);     // → "drawing"
console.log(student.address.city);   // → "Jaipur"
console.log(student.sayHi());        // → "Hi, I'm Riya"
```

## Object Literal Superpowers

### Shorthand properties

When a variable has the same name as the key, write it once.

```js
const name = "Kabir";
const age = 12;

const oldWay = { name: name, age: age };
const user = { name, age };          // same result
console.log(user);                   // → { name: "Kabir", age: 12 }
```

### Shorthand methods

```js
const calculator = {
  add(a, b) { return a + b; },             // shorthand method
  subtract: function (a, b) { return a - b; }, // older long form
};
console.log(calculator.add(2, 3));         // → 5
```

### Computed keys

Put any expression in `[ ]` to compute the key name.

```js
const key = "color";
const theme = {
  [key]: "red",
  [`${key}Dark`]: "maroon",
  [1 + 1]: "two",
};
console.log(theme); // → { "2": "two", color: "red", colorDark: "maroon" }
```

```js
// Very common in React form handlers
function handleChange(state, event) {
  const { name, value } = event.target;
  return { ...state, [name]: value };   // update the field named by the input
}
```

## Accessing Properties: Dot vs Bracket

```js
const car = { brand: "Tata", "top speed": 180, 2024: "model year" };

car.brand;            // → "Tata"   (dot: key must be a valid identifier)
car["brand"];         // → "Tata"   (bracket: any string)
car["top speed"];     // → 180      (spaces need brackets)
car[2024];            // → "model year" (number key becomes the string "2024")

const field = "brand";
car[field];           // → "Tata"   (dynamic key from a variable)
car.field;            // → undefined (looks for a key literally named "field")
```

| Use dot when | Use bracket when |
|--------------|------------------|
| the key is a fixed, valid identifier | the key is in a variable |
| | the key has spaces, dashes or starts with a digit |
| | the key is a symbol |

:::concept All keys are strings (or symbols)
Property keys are always **strings** or **symbols**. Anything else is converted to a
string. That's why `obj[1]` and `obj["1"]` are the same property, and using an object as a
key gives `"[object Object]"`:

```js
const cache = {};
const keyA = { id: 1 };
const keyB = { id: 2 };
cache[keyA] = "A";
cache[keyB] = "B";             // same key "[object Object]"!
console.log(cache[keyA]);      // → "B"
```
If you need objects as keys, use a `Map` (Volume 2).
:::

## Adding, Updating and Deleting

```js
const book = { title: "Wings of Fire" };

book.author = "A. P. J. Abdul Kalam";  // add
book.title = "Wings of Fire (2nd ed.)"; // update
book["pages"] = 180;                    // add with bracket
delete book.pages;                      // remove

console.log(book);
// → { title: "Wings of Fire (2nd ed.)", author: "A. P. J. Abdul Kalam" }

console.log(book.price);                // → undefined (missing, no error)
```

:::warning `delete` and performance
`delete` changes an object's hidden class (shape), which can make hot code slower in V8.
In performance-sensitive code or immutable updates, create a new object without the key
instead:

```js
const { pages, ...bookWithoutPages } = book; // rest syntax (Chapter 10)
```
Setting `obj.key = undefined` is also not the same as deleting: the key still exists.
:::

## Checking If a Property Exists

```js
const proto = { inherited: true };
const settings = Object.create(proto);   // settings inherits from proto
settings.theme = "dark";
settings.volume = 0;
settings.title = undefined;

console.log("theme" in settings);              // → true
console.log("inherited" in settings);          // → true  (in checks the prototype chain)
console.log(Object.hasOwn(settings, "inherited")); // → false (own properties only)
console.log(Object.hasOwn(settings, "title")); // → true  (exists, value is undefined)

console.log(settings.volume !== undefined);    // → true
console.log(settings.title !== undefined);     // → false (wrong: the key exists!)
console.log(settings.volume ? "yes" : "no");   // → "no"  (wrong: 0 is falsy)
```

| Check | Own props | Inherited props | Detects key with `undefined` value |
|-------|-----------|-----------------|-----------------------------------|
| `"key" in obj` | yes | yes | yes |
| `Object.hasOwn(obj, "key")` | yes | no | yes |
| `obj.hasOwnProperty("key")` | yes | no | yes |
| `obj.key !== undefined` | yes | yes | no |
| `if (obj.key)` | yes | yes | no, and fails for `0`, `""`, `false` |

:::tip Use `Object.hasOwn`
`Object.hasOwn(obj, key)` (ES2022) is the modern replacement for
`obj.hasOwnProperty(key)`. It also works on objects created with `Object.create(null)`
(which have no `hasOwnProperty` method) and can't be fooled by an object that has its own
property called `hasOwnProperty`.
:::

## The `Object` Static Methods

:::eli10 Turning a backpack inside out
Sometimes you want to look at a backpack's contents as a list: "all the labels", "all
the things", or "label-and-thing pairs". `Object.keys`, `Object.values` and
`Object.entries` turn the backpack into those lists, and `Object.fromEntries` packs a list
of pairs back into a backpack.
:::

```js
const scores = { math: 90, science: 85, art: 70 };

Object.keys(scores);     // → ["math", "science", "art"]
Object.values(scores);   // → [90, 85, 70]
Object.entries(scores);  // → [["math", 90], ["science", 85], ["art", 70]]
```

All three return only **own, enumerable, string-keyed** properties, in the standard order
(integer-like keys ascending, then strings in insertion order).

### Transforming objects with entries → map → fromEntries

```js
// Add 5 bonus points to every subject
const boosted = Object.fromEntries(
  Object.entries(scores).map(([subject, score]) => [subject, score + 5])
);
console.log(boosted); // → { math: 95, science: 90, art: 75 }

// Keep only passing subjects
const passed = Object.fromEntries(
  Object.entries(scores).filter(([, score]) => score >= 80)
);
console.log(passed);  // → { math: 90, science: 85 }

// Map or URLSearchParams → object
const params = Object.fromEntries(new URLSearchParams("q=js&page=2"));
console.log(params);  // → { q: "js", page: "2" }
```

### `Object.assign`

Copies own enumerable properties from sources into a target, **mutating** the target,
and returns it.

```js
const target = { a: 1 };
const result = Object.assign(target, { b: 2 }, { a: 3 });
console.log(result === target, target); // → true { a: 3, b: 2 }

// Copy without mutating: use an empty object as the target
const merged = Object.assign({}, { a: 1 }, { b: 2 });
// Modern equivalent
const merged2 = { ...{ a: 1 }, ...{ b: 2 } };
```

Later sources win on key conflicts. Both `assign` and spread are **shallow**.

:::concept `assign` vs spread
They're nearly identical, with one difference: `Object.assign` **invokes setters** on the
target (it uses assignment), while spread **defines** new properties on a fresh object.
Spread can't mutate an existing object; `assign` can.
:::

## Iterating Objects

```js
const prices = { tea: 20, coffee: 35, juice: 50 };

// Best: for...of over entries
for (const [item, price] of Object.entries(prices)) {
  console.log(`${item}: ₹${price}`);
}

// Just keys or values
for (const item of Object.keys(prices)) console.log(item);
const total = Object.values(prices).reduce((sum, p) => sum + p, 0); // → 105

// for...in also works, but includes inherited enumerable keys
for (const key in prices) {
  if (Object.hasOwn(prices, key)) console.log(key);
}
```

:::tip Counting properties
Objects don't have `length`. Use `Object.keys(obj).length`. To check if an object is
empty: `Object.keys(obj).length === 0`.
:::

## Optional Chaining and Nullish Defaults

Real-world data (API responses, configs, props) is often partially missing.

```js
const response = {
  user: {
    profile: { name: "Dev", social: null },
    preferences: { theme: "", fontSize: 0 },
  },
};

// Safe reads
response.user?.profile?.name;            // → "Dev"
response.user?.profile?.social?.twitter; // → undefined (no crash on null)
response.order?.items?.[0]?.price;       // → undefined

// Defaults that respect valid falsy values
const theme = response.user?.preferences?.theme ?? "light"; // → ""  (kept)
const size = response.user?.preferences?.fontSize ?? 16;    // → 0   (kept)
const lang = response.user?.preferences?.lang ?? "en";      // → "en"

// Wrong: || replaces valid 0 and ""
const sizeWrong = response.user?.preferences?.fontSize || 16; // → 16
```

### Merging defaults with options

```js
const DEFAULTS = { retries: 3, timeout: 5000, verbose: false };

function request(url, options = {}) {
  const config = { ...DEFAULTS, ...options };   // options override defaults
  return config;
}
console.log(request("/api", { timeout: 1000 }));
// → { retries: 3, timeout: 1000, verbose: false }
```

:::warning Spread defaults and `undefined`
With spread, an option explicitly set to `undefined` **overrides** the default:

```js
console.log({ ...DEFAULTS, timeout: undefined }.timeout); // → undefined
```
If callers might pass `undefined`, use destructuring defaults (Chapter 10) or `??` per
field.
:::

## Methods and a First Look at `this`

:::eli10 "Me" depends on who's talking
The word "me" changes meaning depending on **who says it**. When Riya says "my name",
she means Riya's name. When Kabir says it, he means Kabir's. In a method, `this` is like
"me": it means **the object the method was called on**, decided at the moment of the call.
:::

```js
const riya = {
  name: "Riya",
  introduce() {
    return `I am ${this.name}`;
  },
};
const kabir = { name: "Kabir", introduce: riya.introduce }; // borrow the method

console.log(riya.introduce());  // → "I am Riya"   (this = riya)
console.log(kabir.introduce()); // → "I am Kabir"  (this = kabir)
```

The rule for regular functions: **`this` is the object to the left of the dot at call
time.**

```js
const intro = riya.introduce;   // detach the method
intro();
// → TypeError: Cannot read properties of undefined (reading 'name')
//   in strict mode / modules: no object to the left of the dot, so this = undefined
```

:::warning Losing `this` in callbacks
Passing a method as a callback detaches it:

```js
setTimeout(riya.introduce, 0);               // this is not riya
setTimeout(() => riya.introduce(), 0);       // fix 1: call it on the object
setTimeout(riya.introduce.bind(riya), 0);    // fix 2: bind
```
The full rules for `this` (`call`, `apply`, `bind`, `new`, arrow functions and classes)
are covered in Volume 2.
:::

## Getters and Setters

:::eli10 A smart pocket
A **getter** is a pocket that works something out when you open it, like a pocket that
always shows today's date. A **setter** is a pocket that checks what you put in, like a
piggy bank that refuses buttons and only accepts coins.
:::

```js
const temperature = {
  celsius: 25,

  get fahrenheit() {                 // read like a property, runs a function
    return this.celsius * 9 / 5 + 32;
  },

  set fahrenheit(f) {                // assignment runs this function
    this.celsius = (f - 32) * 5 / 9;
  },
};

console.log(temperature.fahrenheit); // → 77     (no parentheses)
temperature.fahrenheit = 212;
console.log(temperature.celsius);    // → 100
```

```js
// Validation in a setter
const account = {
  _balance: 0,
  get balance() { return this._balance; },
  set balance(value) {
    if (typeof value !== "number" || value < 0) {
      throw new RangeError("Balance must be a non-negative number");
    }
    this._balance = value;
  },
};
account.balance = 500;
console.log(account.balance); // → 500
account.balance = -10;        // → RangeError
```

:::concept Property descriptors
Every property has hidden attributes, called its **descriptor**:

- Data properties: `value`, `writable`, `enumerable`, `configurable`.
- Accessor properties: `get`, `set`, `enumerable`, `configurable`.

```js
console.log(Object.getOwnPropertyDescriptor({ a: 1 }, "a"));
// → { value: 1, writable: true, enumerable: true, configurable: true }

const product = {};
Object.defineProperty(product, "id", {
  value: 42,
  writable: false,      // can't change
  enumerable: false,    // hidden from keys/for...in/JSON
  configurable: false,  // can't delete or redefine
});
console.log(product.id, Object.keys(product)); // → 42 []
```
`defineProperty` defaults every attribute to `false`, unlike normal assignment, which
sets them all to `true`. `Object.freeze` works by setting `writable` and `configurable`
to `false` on every property.
:::

## Protecting Objects: `freeze`, `seal`, `preventExtensions`

:::eli10 Three levels of locking
- **preventExtensions**: "No new pockets", but you can still swap or remove things.
- **seal**: "No new pockets and no removing pockets", but you can still change what's
  inside.
- **freeze**: "Nothing changes at all". But only the **outer** backpack is locked: a
  smaller bag inside is still unlocked!
:::

| | Add props | Delete props | Change values |
|---|---|---|---|
| `Object.preventExtensions` | no | yes | yes |
| `Object.seal` | no | no | yes |
| `Object.freeze` | no | no | no |

```js
"use strict";

const frozen = Object.freeze({ a: 1, nested: { b: 2 } });
frozen.a = 9;          // → TypeError in strict mode (silently ignored in sloppy)
frozen.nested.b = 3;   // allowed! freeze is SHALLOW
console.log(frozen.nested.b); // → 3

const sealed = Object.seal({ a: 1 });
sealed.a = 2;          // ok
sealed.b = 3;          // → TypeError (can't add)
delete sealed.a;       // → TypeError (can't delete)

console.log(Object.isFrozen(frozen), Object.isSealed(sealed)); // → true true
```

### Deep freeze

```js
function deepFreeze(obj) {
  for (const value of Object.values(obj)) {
    if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
      deepFreeze(value);
    }
  }
  return Object.freeze(obj);
}

const config = deepFreeze({ api: { url: "/v1", retries: 3 } });
config.api.retries = 10;  // TypeError in strict mode; ignored otherwise
console.log(config.api.retries); // → 3
```

:::tip Where freezing helps
Freeze constant configuration and lookup tables to catch accidental writes. Redux
Toolkit and Immer automatically freeze state in development so mutations throw early.
Freezing has a small cost and doesn't make code faster, so don't freeze everything.
:::

:::note `const` vs `freeze`
`const` stops **re-assigning the variable**. `freeze` stops **changing the object**. You
often want both: `const CONFIG = Object.freeze({...})`.
:::

## Comparing Objects

```js
const a = { x: 1 };
const b = { x: 1 };
const c = a;

console.log(a === b); // → false (different objects, same content)
console.log(a === c); // → true  (same reference)
```

:::eli10 Twins are not the same person
Two kids can look exactly alike (identical twins), but they're still two different
people. `===` on objects asks "Is this the **same person**?", not "Do they look the
same?"
:::

### Shallow equality (what React uses for props)

```js
function shallowEqual(objA, objB) {
  if (Object.is(objA, objB)) return true;
  if (typeof objA !== "object" || objA === null ||
      typeof objB !== "object" || objB === null) return false;

  const keysA = Object.keys(objA);
  const keysB = Object.keys(objB);
  if (keysA.length !== keysB.length) return false;

  return keysA.every(
    (key) => Object.hasOwn(objB, key) && Object.is(objA[key], objB[key])
  );
}

console.log(shallowEqual({ a: 1, b: "x" }, { b: "x", a: 1 })); // → true
console.log(shallowEqual({ a: { n: 1 } }, { a: { n: 1 } }));   // → false (nested differ)
```

`React.memo` and react-redux's `shallowEqual` work this way: compare each top-level value
with `Object.is`.

### Deep equality

```js
function deepEqual(x, y) {
  if (Object.is(x, y)) return true;
  if (typeof x !== "object" || typeof y !== "object" || x === null || y === null) {
    return false;
  }
  if (Array.isArray(x) !== Array.isArray(y)) return false;

  const keysX = Object.keys(x);
  const keysY = Object.keys(y);
  if (keysX.length !== keysY.length) return false;

  return keysX.every((k) => Object.hasOwn(y, k) && deepEqual(x[k], y[k]));
}

console.log(deepEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })); // → true
```

:::warning `JSON.stringify` for comparison is fragile
`JSON.stringify(a) === JSON.stringify(b)` fails when keys are in a different order
(`{a:1,b:2}` vs `{b:2,a:1}`), drops `undefined` and functions, and turns `NaN` into
`null` and Dates into strings. It's fine for a quick test; use a real deep-equal (like the
one above, or a library) in production.
:::

## Practice

:::question Q1. What's the difference between dot and bracket notation?
**Answer:** Dot notation needs a fixed key that's a valid identifier (`obj.name`).
Bracket notation takes any expression that evaluates to a string or symbol, so it works
for keys stored in variables, keys with spaces or dashes, numeric keys and symbols
(`obj[key]`, `obj["top speed"]`).
:::

:::question Q2. What's the difference between `"key" in obj` and `Object.hasOwn(obj, "key")`?
**Answer:** `in` returns `true` if the property exists anywhere on the object **or its
prototype chain**. `Object.hasOwn` returns `true` only for the object's **own**
properties. Both return `true` for a key whose value is `undefined`.
:::

:::question Q3. What does this print?
```js
const a = {};
const b = { key: "b" };
const c = { key: "c" };
a[b] = 123;
a[c] = 456;
console.log(a[b]);
```
**Answer:** `456`. Object keys are converted to strings; both `b` and `c` become
`"[object Object]"`, so the second assignment overwrites the first. Use a `Map` for object
keys.
:::

:::question Q4. Is `Object.freeze` deep?
**Answer:** No, it's shallow. It prevents adding, deleting and changing the object's own
properties, but nested objects remain mutable. Use a recursive `deepFreeze` for full
immutability. `const` is unrelated: it only stops re-assigning the variable.
:::

:::question Q5. What does this print?
```js
const user = {
  name: "Mo",
  getName() { return this.name; },
};
const fn = user.getName;
console.log(user.getName());
console.log(fn());
```
**Answer:** `"Mo"`, then (in strict mode or a module) a `TypeError` because `this` is
`undefined` when the method is called without an object. In sloppy scripts it returns
`window.name` (usually `""`). `this` is decided by how a function is called, not where
it's defined.
:::

:::question Q6. How do you transform every value of an object?
**Answer:** Convert to entries, map, and convert back:
`Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, transform(v)]))`. The same
pattern works for filtering (use `filter` in the middle) and renaming keys.
:::

:::question Q7. Why is `{ ...defaults, ...options }` a problem if `options.timeout` is `undefined`?
**Answer:** Spread copies every own enumerable property, including ones whose value is
`undefined`. So an explicit `timeout: undefined` overwrites the default. Destructuring
defaults (`{ timeout = 5000 } = options`) or `options.timeout ?? 5000` treat `undefined`
as missing.
:::

:::question Q8. Why are two identical object literals not equal with `===`?
**Answer:** `===` compares objects by **identity** (reference), not content. Two literals
create two separate objects in memory. To compare content, use a shallow or deep equality
function.
:::

:::exercise Pick and omit
Write `pick(obj, keys)` returning a new object with only the given keys, and
`omit(obj, keys)` returning a new object without them. Neither may mutate `obj`.

**Solution**

```js
function pick(obj, keys) {
  return Object.fromEntries(
    keys.filter((k) => Object.hasOwn(obj, k)).map((k) => [k, obj[k]])
  );
}

function omit(obj, keys) {
  const drop = new Set(keys);
  return Object.fromEntries(
    Object.entries(obj).filter(([k]) => !drop.has(k))
  );
}

const user = { id: 1, name: "Ana", password: "secret", role: "admin" };
console.log(pick(user, ["id", "name"]));   // → { id: 1, name: "Ana" }
console.log(omit(user, ["password"]));     // → { id: 1, name: "Ana", role: "admin" }
console.log(user.password);                // → "secret" (unchanged)
```

Why it works: both build a fresh object with `Object.fromEntries`. Using a `Set` in `omit`
makes each membership check O(1).
:::

:::exercise Invert and count
Write `invert(obj)` that swaps keys and values (`{ a: "x" }` → `{ x: "a" }`), and
`countBy(arr, fn)` that returns how many items fall into each key returned by `fn`.

**Solution**

```js
const invert = (obj) =>
  Object.fromEntries(Object.entries(obj).map(([k, v]) => [v, k]));

function countBy(arr, fn) {
  const counts = {};
  for (const item of arr) {
    const key = fn(item);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

console.log(invert({ a: "x", b: "y" }));                  // → { x: "a", y: "b" }
console.log(countBy([1.2, 1.8, 2.1, 3.5], Math.floor));   // → { "1": 2, "2": 1, "3": 1 }
console.log(countBy(["one", "two", "three"], (s) => s.length)); // → { "3": 2, "5": 1 }
```

Why it works: entries let you treat an object like an array of pairs. The `??` default
starts each count at 0. Remember that numeric results become string keys.
:::

:::exercise Immutable nested update
Write `setIn(obj, path, value)` that returns a new object with the value at the dot path
replaced, copying only the objects along the path (structural sharing).

**Solution**

```js
function setIn(obj, path, value) {
  const [head, ...rest] = path.split(".");
  return {
    ...obj,
    [head]: rest.length === 0 ? value : setIn(obj?.[head] ?? {}, rest.join("."), value),
  };
}

const state = {
  user: { profile: { name: "Ana", city: "Pune" }, roles: ["admin"] },
  theme: "dark",
};

const next = setIn(state, "user.profile.city", "Goa");
console.log(next.user.profile.city);              // → "Goa"
console.log(state.user.profile.city);             // → "Pune" (untouched)
console.log(next.user.roles === state.user.roles); // → true  (shared, unchanged)
console.log(next.user === state.user);            // → false (copied along the path)
```

Why it works: each level spreads the current object and replaces only one key, recursing
down the path. Unchanged branches keep their references, which is exactly how Redux
reducers and Immer produce new state efficiently.
:::

:::remember
- Objects map string/symbol keys to values; non-string keys are converted to strings.
- Use shorthand properties, shorthand methods and computed keys `[expr]` to write compact literals.
- Use dot notation for fixed keys and bracket notation for dynamic or unusual keys.
- `in` includes inherited properties; `Object.hasOwn` checks only own ones.
- `Object.entries` → `map`/`filter` → `Object.fromEntries` is the standard way to transform objects.
- Use `?.` for optional data and `??` for defaults so `0`, `""` and `false` survive.
- In a method, `this` is the object before the dot at call time; detaching a method loses it.
- `freeze`, `seal` and `preventExtensions` are shallow; `===` compares objects by reference, so write shallow/deep equality for content.
:::
