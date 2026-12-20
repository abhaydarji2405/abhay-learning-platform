# Objects in Depth

:::goals
- Understand **property descriptors**: `value`, `writable`, `enumerable`, `configurable`,
  `get`, `set`
- Define properties precisely with `Object.defineProperty`, `defineProperties` and
  `getOwnPropertyDescriptors`
- Use **accessor properties** for computed and validated values
- Know the exact **key ordering** rules and which APIs enumerate what
- Lock objects with `preventExtensions`, `seal` and `freeze`, and write a **deep freeze**
- Use `Object.hasOwn` and **Symbol keys** correctly
- Control type conversion with `toString`, `valueOf` and `Symbol.toPrimitive`
:::

Volume 1 covered creating objects, reading and writing properties, spread and destructuring.
This chapter opens the hood: every property has hidden settings that control how it behaves.

## Property descriptors

:::eli10 Every property has a settings panel
Think of each property as a light switch on a wall. You can see the switch (its value). But
behind a small panel there are three more switches:
- **writable**: can you change the value?
- **enumerable**: does it show up when someone lists all the switches?
- **configurable**: can you remove the switch or change these panel settings?

Normally all three are ON. You can turn them off to protect a property.
:::

Every property is either a **data property** or an **accessor property**.

| Descriptor key | Data property | Accessor property | Meaning |
|----------------|:---:|:---:|---------|
| `value` | yes | no | The stored value |
| `writable` | yes | no | Can `value` be changed with assignment? |
| `get` | no | yes | Function called on read |
| `set` | no | yes | Function called on write |
| `enumerable` | yes | yes | Shows up in `for...in`, `Object.keys`, spread, JSON |
| `configurable` | yes | yes | Can be deleted, or its descriptor changed |

```js
const user = { name: "Ana" };
console.log(Object.getOwnPropertyDescriptor(user, "name"));
// → { value: "Ana", writable: true, enumerable: true, configurable: true }
```

## `Object.defineProperty` and `defineProperties`

`defineProperty` creates or modifies a single property with full control.

:::warning Defaults are `false`
Properties created by normal assignment have all flags `true`. Properties created by
`defineProperty` default **every missing flag to `false`**. This is a very common surprise.
:::

```js
"use strict";
const config = {};
Object.defineProperty(config, "apiUrl", {
  value: "https://api.example.com",
  // writable, enumerable, configurable all default to false
});

console.log(config.apiUrl);       // → "https://api.example.com"
console.log(Object.keys(config)); // → [] (not enumerable)
try {
  config.apiUrl = "hacked";       // TypeError in strict mode
} catch (e) {
  console.log(e.message);         // → Cannot assign to read only property 'apiUrl' ...
}
try {
  delete config.apiUrl;           // TypeError: Cannot delete property
} catch (e) {
  console.log(e.constructor.name); // → "TypeError"
}
```

In sloppy mode, the failed assignment and delete are **silently ignored** instead.

### Defining several properties

```js
const product = Object.defineProperties({}, {
  id:    { value: 101, enumerable: true },
  name:  { value: "Lamp", enumerable: true, writable: true },
  _cost: { value: 12, writable: true }, // hidden from listing
  price: {
    enumerable: true,
    get() { return +(this._cost * 1.5).toFixed(2); },
  },
});

console.log(Object.keys(product));  // → ["id", "name", "price"]
console.log(product.price);         // → 18
console.log(JSON.stringify(product)); // → {"id":101,"name":"Lamp","price":18}
```

### Reading all descriptors: `getOwnPropertyDescriptors`

This is the correct way to **copy getters and setters**. Spread and `Object.assign` call getters
and copy their **values**, losing the accessor.

```js
const source = {
  first: "Ana",
  last: "Silva",
  get full() { return `${this.first} ${this.last}`; },
};

const spreadCopy = { ...source };
console.log(Object.getOwnPropertyDescriptor(spreadCopy, "full"));
// → { value: "Ana Silva", writable: true, ... }  getter lost!

const trueCopy = Object.defineProperties({}, Object.getOwnPropertyDescriptors(source));
trueCopy.first = "Bea";
console.log(trueCopy.full); // → "Bea Silva" (getter kept)

// Clone with the same prototype and descriptors:
const clone = Object.create(
  Object.getPrototypeOf(source),
  Object.getOwnPropertyDescriptors(source)
);
```

### The `configurable: false` rules

Once a property is non-configurable:
- You **can't delete** it.
- You **can't** change `enumerable`, `configurable`, or switch between data/accessor.
- You **can** still change `writable` from `true` to `false` (one way only), and change
  `value` if `writable` is `true`.

```js
const o = {};
Object.defineProperty(o, "x", { value: 1, writable: true, configurable: false });
Object.defineProperty(o, "x", { value: 2 });        // OK (still writable)
Object.defineProperty(o, "x", { writable: false }); // OK (true → false)
try {
  Object.defineProperty(o, "x", { writable: true }); // false → true not allowed
} catch (e) {
  console.log(e.message); // → Cannot redefine property: x
}
```

## Accessor properties

:::eli10 A vending machine instead of a shelf
A data property is a shelf: you put something on it and take it off. An accessor property is a
vending machine: when you ask for something, a little machine runs and gives you a result. When
you put something in, the machine checks it first.
:::

```js
const temperature = {
  _celsius: 20,
  get fahrenheit() {
    return this._celsius * 9 / 5 + 32;
  },
  set fahrenheit(f) {
    if (typeof f !== "number") throw new TypeError("Must be a number");
    this._celsius = (f - 32) * 5 / 9;
  },
};

console.log(temperature.fahrenheit); // → 68
temperature.fahrenheit = 212;
console.log(temperature._celsius);   // → 100
```

### Lazy getter (compute once, then cache)

A getter can replace itself with a plain data property on first access.

```js
const report = {
  get expensiveStats() {
    console.log("computing...");
    const value = { total: 1_000_000 }; // pretend this is slow
    Object.defineProperty(this, "expensiveStats", { value, writable: false });
    return value;
  },
};

report.expensiveStats; // → "computing..."
report.expensiveStats; // (no log, cached)
```

### Getter-only and setter-only

- Getter without setter: assignment silently fails (sloppy) or throws `TypeError` (strict).
- Setter without getter: reading returns `undefined`.

## Enumeration and key ordering

### Which API sees which keys?

| API | Own? | Inherited? | Non-enumerable? | Symbols? |
|-----|:---:|:---:|:---:|:---:|
| `for...in` | yes | yes (enumerable) | no | no |
| `Object.keys` / `values` / `entries` | yes | no | no | no |
| `Object.getOwnPropertyNames` | yes | no | yes | no |
| `Object.getOwnPropertySymbols` | yes | no | yes | only symbols |
| `Reflect.ownKeys` | yes | no | yes | yes |
| `{ ...obj }` / `Object.assign` | yes | no | no | yes |
| `JSON.stringify` | yes | no | no | no |

### Ordering rules

:::eli10 Numbers line up first, then words in the order they arrived
When JavaScript lists an object's keys, it first lines up all the "number-like" keys from
smallest to biggest. Then come the normal word keys in the order you added them. Symbol keys go
last, also in the order you added them.
:::

The order for own keys (used by `Reflect.ownKeys`, `Object.keys`, `for...in`, `JSON.stringify`
and more, since ES2020 for `for...in`):

1. **Integer-like keys** (canonical array indices: `"0"`, `"1"`, ... up to 2^32 − 2) in
   **ascending numeric** order.
2. **String keys** in **insertion (creation)** order.
3. **Symbol keys** in insertion order.

```js
const obj = {
  b: 1,
  2: "two",
  a: 2,
  1: "one",
  [Symbol("s")]: 3,
  "-1": "neg",
  "01": "zero-one",
  1.5: "float",
};

console.log(Reflect.ownKeys(obj));
// → ["1", "2", "b", "a", "-1", "01", "1.5", Symbol(s)]
```

`"-1"`, `"01"` and `"1.5"` are not canonical array indices, so they're treated as ordinary
strings in insertion order.

:::warning Don't rely on order for numeric-looking IDs
If you store `{ "3": ..., "1": ..., "2": ... }` hoping to keep server order, you'll get
`1, 2, 3`. Use an array or a `Map` when order matters for numeric keys.
:::

## Locking objects: preventExtensions, seal, freeze

:::eli10 Three levels of lock
- **preventExtensions**: no new rooms can be added to the house, but you can remove or
  repaint existing rooms.
- **seal**: no new rooms, no removing rooms. You can still repaint.
- **freeze**: no new rooms, no removing, no repainting. The house is a museum piece.
:::

| Operation | Add props | Delete props | Change values | Reconfigure |
|-----------|:---:|:---:|:---:|:---:|
| normal object | yes | yes | yes | yes |
| `Object.preventExtensions` | no | yes | yes | yes |
| `Object.seal` | no | no | yes | no |
| `Object.freeze` | no | no | no | no |

Checks: `Object.isExtensible`, `Object.isSealed`, `Object.isFrozen`.

```js
"use strict";
const settings = Object.freeze({
  theme: "dark",
  layout: { sidebar: true },
});

try { settings.theme = "light"; } catch (e) { console.log("blocked"); } // → "blocked"
settings.layout.sidebar = false;       // nested object is NOT frozen!
console.log(settings.layout.sidebar);  // → false
console.log(Object.isFrozen(settings)); // → true
```

:::concept What freeze does internally
`Object.freeze(obj)` calls `[[PreventExtensions]]` and then sets every own property to
`configurable: false` and (for data properties) `writable: false`. It's **shallow**: values that
are objects are untouched. Accessor properties still run their setters (freeze can't stop a
setter writing elsewhere). Frozen arrays can't `push`, `pop` or `sort` (those throw in strict
mode). Private `#fields` are not properties, so freeze doesn't affect them.
:::

### Deep freeze implementation

```js
function deepFreeze(obj, seen = new WeakSet()) {
  if (obj === null || (typeof obj !== "object" && typeof obj !== "function")) return obj;
  if (seen.has(obj)) return obj; // handle cycles
  seen.add(obj);

  // Freeze children first (Reflect.ownKeys includes symbols and non-enumerables)
  for (const key of Reflect.ownKeys(obj)) {
    const desc = Object.getOwnPropertyDescriptor(obj, key);
    if (desc && "value" in desc) deepFreeze(desc.value, seen); // skip getters
  }
  return Object.freeze(obj);
}

const state = deepFreeze({
  user: { name: "Ana", roles: ["admin"] },
  [Symbol("meta")]: { version: 1 },
});
console.log(Object.isFrozen(state.user.roles)); // → true
// state.user.name = "Bea"; // TypeError in strict mode, ignored in sloppy
```

:::tip Freeze in development to catch mutations
Redux Toolkit does exactly this: in development, Immer auto-freezes state so accidental
mutations throw. Use `deepFreeze` in tests or dev builds to catch bugs, but skip it in hot
production paths; freezing large trees costs time.
:::

## `Object.hasOwn`

`Object.hasOwn(obj, key)` (ES2022) is the safe, short replacement for
`Object.prototype.hasOwnProperty.call(obj, key)`.

```js
const dict = Object.create(null);
dict.apple = 1;

console.log(Object.hasOwn(dict, "apple"));      // → true
console.log(Object.hasOwn({ a: 1 }, "toString")); // → false (inherited)
console.log("toString" in {});                  // → true  (in checks the chain)

const tricky = { hasOwnProperty: () => true };
console.log(tricky.hasOwnProperty("nope"));     // → true (overridden, wrong)
console.log(Object.hasOwn(tricky, "nope"));     // → false (correct)
```

## Symbol keys

Symbols are unique property keys (Chapter 9 covers them fully). As keys they:

- Never collide with string keys or other symbols.
- Are skipped by `for...in`, `Object.keys`, and `JSON.stringify`.
- Are copied by spread and `Object.assign`.
- Are visible to `Object.getOwnPropertySymbols` and `Reflect.ownKeys` (so they're hidden, not
  private).

```js
const ID = Symbol("id");
const record = { name: "Ana", [ID]: 42 };

console.log(Object.keys(record));          // → ["name"]
console.log(JSON.stringify(record));       // → {"name":"Ana"}
console.log({ ...record }[ID]);            // → 42
console.log(Object.getOwnPropertySymbols(record)); // → [Symbol(id)]
```

:::tip Use symbol keys for library metadata
Attaching `obj[Symbol("myLib.cache")] = ...` lets a library tag user objects without clashing
with user keys and without showing up in JSON or `Object.keys`. For truly private
per-object data, use a `WeakMap` or `#private` fields instead.
:::

## Converting objects to primitives

:::eli10 Asking an object to become a simple value
Sometimes JavaScript needs a simple value (a number or a string) but you gave it an object,
like `obj + 1` or `` `${obj}` ``. So it asks the object: "Please turn into something simple".
The object can answer using `Symbol.toPrimitive`, `valueOf` or `toString`.
:::

### The algorithm (OrdinaryToPrimitive)

When an object is converted, the engine uses a **hint**: `"string"`, `"number"` or `"default"`.

1. If `obj[Symbol.toPrimitive]` exists, call it with the hint. It must return a primitive.
2. Otherwise:
   - hint `"string"`: try `toString()`, then `valueOf()`.
   - hint `"number"` or `"default"`: try `valueOf()`, then `toString()`.
   - Use the first one that returns a primitive. If neither does, throw `TypeError`.

| Operation | Hint |
|-----------|------|
| `` `${obj}` ``, `String(obj)`, property key `x[obj]` | `"string"` |
| `+obj`, `obj * 2`, `obj > 1`, `Number(obj)`, `Math.max(obj)` | `"number"` |
| `obj + x`, `obj == x` | `"default"` |

```js
const price = {
  amount: 9.99,
  currency: "USD",
  valueOf() { return this.amount; },
  toString() { return `${this.amount} ${this.currency}`; },
};

console.log(price * 2);     // → 19.98         (number hint → valueOf)
console.log(`${price}`);    // → "9.99 USD"    (string hint → toString)
console.log(price + 1);     // → 10.99         (default hint → valueOf)
console.log(String(price)); // → "9.99 USD"
```

### `Symbol.toPrimitive` gives full control

```js
const money = {
  cents: 1999,
  [Symbol.toPrimitive](hint) {
    if (hint === "number") return this.cents / 100;
    if (hint === "string") return `$${(this.cents / 100).toFixed(2)}`;
    return this.cents / 100; // "default"
  },
};

console.log(+money);        // → 19.99
console.log(`${money}`);    // → "$19.99"
console.log(money + 1);     // → 20.99
console.log(money > 10);    // → true
```

:::note Dates are special
`Date.prototype[Symbol.toPrimitive]` treats the `"default"` hint as `"string"`. That's why
`date + 1` gives a string like `"Thu Dec 18 2026 ...1"` while `date - 1` gives a number.
:::

```js
const d = new Date(0);
console.log(typeof (d + 1)); // → "string"
console.log(typeof (d - 1)); // → "number"
```

### Classic puzzles

```js
console.log([] + []);        // → ""            both become "" via toString
console.log([] + {});        // → "[object Object]"
console.log([1, 2] + [3]);   // → "1,23"
console.log({} + 1);         // → "[object Object]1" (as an expression)
console.log([5] * 2);        // → 10            "5" → 5
console.log([1, 2] * 2);     // → NaN           "1,2" → NaN
```

:::warning `{} + []` in the console
Typing `{} + []` at the start of a line in a console may give `0`, because `{}` is parsed as an
empty **block**, leaving `+[]` → `0`. Inside an expression like `console.log({} + [])` it's
`"[object Object]"`. Same characters, different parse.
:::

## Practice

:::question Q1. What are the default descriptor values for a property created by `defineProperty`?
**Answer:** `writable`, `enumerable` and `configurable` all default to `false` (and `value` to
`undefined`). Properties created by normal assignment or object literals default to `true` for
all three.
:::

:::question Q2. What's the difference between `seal` and `freeze`?
**Answer:** Both prevent adding and deleting properties and make them non-configurable. `freeze`
also makes data properties non-writable, so values can't change. `seal` still allows changing
existing values. Both are shallow.
:::

:::question Q3. What does this print?
```js
const o = { 10: "a", 2: "b", z: "c", y: "d" };
console.log(Object.keys(o).join(","));
```

**Answer:** `"2,10,z,y"`. Integer-like keys come first in ascending order, then string keys in
insertion order.
:::

:::question Q4. Why doesn't `{...obj}` copy getters?
**Answer:** Spread (like `Object.assign`) reads each enumerable own property with `[[Get]]`,
which runs the getter, and then defines a plain data property with that value. To copy
accessors, use `Object.defineProperties({}, Object.getOwnPropertyDescriptors(obj))`.
:::

:::question Q5. What does this print?
```js
const v = {
  valueOf() { return 42; },
  toString() { return "hello"; },
};
console.log(v + "", `${v}`, v * 1);
```

**Answer:** `"42 hello 42"`. `v + ""` uses the default hint → `valueOf` → 42 → `"42"`. Template
literal uses the string hint → `toString` → `"hello"`. Multiplication uses the number hint →
42.
:::

:::question Q6. Is `Object.freeze` enough to make Redux state immutable?
**Answer:** No, it's shallow. Nested objects and arrays can still be mutated. You need a
recursive deep freeze (what Immer does in development builds of Redux Toolkit), or simply follow
immutable update patterns.
:::

:::question Q7. Why prefer `Object.hasOwn(obj, k)` over `obj.hasOwnProperty(k)`?
**Answer:** `hasOwnProperty` can be shadowed by an own property of the same name, and doesn't
exist on null-prototype objects. `Object.hasOwn` is a static function that always works.
:::

:::exercise Create a read-only view of an object
Write `readonlyView(obj)` returning a new object whose properties are getters that read from
`obj` (so changes to `obj` are visible) but can't be assigned.

**Solution**

```js
function readonlyView(obj) {
  const view = {};
  for (const key of Reflect.ownKeys(obj)) {
    Object.defineProperty(view, key, {
      get: () => obj[key],
      enumerable: Object.getOwnPropertyDescriptor(obj, key).enumerable,
      configurable: false,
    });
  }
  return Object.preventExtensions(view);
}

const state = { count: 1 };
const view = readonlyView(state);
state.count = 2;
console.log(view.count); // → 2
try { view.count = 99; } catch { /* TypeError in strict mode */ }
console.log(view.count); // → 2
```

Why it works: getter-only accessors can't be assigned, non-configurable prevents redefining, and
`preventExtensions` blocks new keys. A Proxy version (Chapter 11) would also handle keys added
later.
:::

:::exercise Implement `Object.freeze`-like `lock(obj)`
Without calling `Object.freeze`, implement `lock(obj)` using `defineProperty` and
`preventExtensions`, then verify with `Object.isFrozen`.

**Solution**

```js
function lock(obj) {
  for (const key of Reflect.ownKeys(obj)) {
    const desc = Object.getOwnPropertyDescriptor(obj, key);
    const update = { configurable: false };
    if ("value" in desc) update.writable = false; // only data properties
    Object.defineProperty(obj, key, update);
  }
  Object.preventExtensions(obj);
  return obj;
}

const o = lock({ a: 1, get b() { return 2; } });
console.log(Object.isFrozen(o)); // → true
```

Why it works: "frozen" is defined as non-extensible with every own property non-configurable and
every data property non-writable, exactly what we set.
:::

:::exercise A `Money` class with smart conversion
Write a `Money` class that prints as `"€12.50"` in strings, compares with `<`/`>` numerically,
and throws if you try to add two Money objects with different currencies using a method `plus`.

**Solution**

```js
class Money {
  constructor(amount, currency = "EUR") {
    this.amount = amount;
    this.currency = currency;
  }
  plus(other) {
    if (other.currency !== this.currency) {
      throw new TypeError(`Cannot add ${other.currency} to ${this.currency}`);
    }
    return new Money(this.amount + other.amount, this.currency);
  }
  [Symbol.toPrimitive](hint) {
    if (hint === "string") {
      return new Intl.NumberFormat("en-IE", {
        style: "currency",
        currency: this.currency,
      }).format(this.amount);
    }
    return this.amount;
  }
}

const a = new Money(12.5);
const b = new Money(7.5);
console.log(`${a}`);           // → "€12.50"
console.log(a > b);            // → true
console.log(`${a.plus(b)}`);   // → "€20.00"
```

Why it works: `Symbol.toPrimitive` receives the hint; template literals ask for `"string"`,
comparisons ask for `"number"`.
:::

:::remember
- Each property has a descriptor: data (`value`, `writable`) or accessor (`get`, `set`), plus
  `enumerable` and `configurable`.
- `defineProperty` defaults flags to **false**; normal assignment defaults them to **true**.
- Copy getters with `getOwnPropertyDescriptors`, not spread.
- Key order: integer keys ascending → string keys by insertion → symbols by insertion.
- `preventExtensions` < `seal` < `freeze`; all are **shallow**. Write `deepFreeze` for nested data.
- Use `Object.hasOwn` instead of `hasOwnProperty`.
- Symbol keys are hidden from keys/JSON but not private.
- Conversion uses hints: `Symbol.toPrimitive` first, then `valueOf`/`toString` in hint order.
:::
