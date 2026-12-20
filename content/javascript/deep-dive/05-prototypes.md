# Prototypes & the Prototype Chain

:::goals
- Understand `[[Prototype]]`, the hidden link every object has
- Never confuse `__proto__` with `.prototype` again
- Create objects with chosen prototypes using `Object.create`, and inspect or change them with
  `Object.getPrototypeOf` / `Object.setPrototypeOf`
- Know exactly how **property lookup** and **shadowing** work
- Understand constructor functions and `new`, and implement your own `myNew`
- Build prototypal inheritance by hand, and implement `instanceof` yourself
- Know the key `Object.prototype` methods and when to use **null-prototype** objects
:::

## The hidden link: `[[Prototype]]`

:::eli10 Asking your parents
Imagine you need a pencil. First you check your own pencil case. If it's not there, you ask your
mum. If she doesn't have one, she asks grandma. You keep going up the family until someone has a
pencil, or you reach the oldest person and they say "nobody has one".

Every JavaScript object has a hidden "parent" object it asks when it can't find a property
itself. That parent is its **prototype**, and the line of parents is the **prototype chain**.
:::

Every object has an internal slot called `[[Prototype]]`. It is either another object or `null`.
When you read a property that the object doesn't have, the engine follows `[[Prototype]]` and
looks there, and so on.

```js
const animal = {
  eats: true,
  walk() { return `${this.name} walks`; },
};

const rabbit = Object.create(animal); // rabbit.[[Prototype]] = animal
rabbit.name = "Bunny";
rabbit.jumps = true;

console.log(rabbit.jumps); // → true   (own property)
console.log(rabbit.eats);  // → true   (found on animal)
console.log(rabbit.walk()); // → "Bunny walks" (method from animal, this = rabbit)
console.log(rabbit.flies); // → undefined (not found anywhere)
```

```text
rabbit                       animal                   Object.prototype        
+------------------+         +------------------+     +---------------------+
| name: "Bunny"    |         | eats: true       |     | toString()          |
| jumps: true      |         | walk()           |     | hasOwnProperty()    |
| [[Prototype]] ---+-------> | [[Prototype]] ---+---> | [[Prototype]]: null |
+------------------+         +------------------+     +---------------------+
```

Notice: `walk` lives on `animal`, but `this` is `rabbit`. Methods found through the chain still
use the object they were called on (implicit binding from Chapter 3). That is how many objects
share one copy of a method.

## `__proto__` vs `.prototype`

This is the most confusing naming in JavaScript. They are **different things**.

| | `obj.__proto__` | `Fn.prototype` |
|---|---|---|
| Exists on | every object (via an accessor on `Object.prototype`) | functions (regular functions and classes) |
| Means | "**my** parent" (getter/setter for `[[Prototype]]`) | "the parent I will give to objects created with `new Fn()`" |
| Modern API | `Object.getPrototypeOf(obj)` | still `Fn.prototype` |

```js
function Car(model) {
  this.model = model;
}
Car.prototype.drive = function () {
  return `${this.model} goes vroom`;
};

const tesla = new Car("Model 3");

console.log(Object.getPrototypeOf(tesla) === Car.prototype); // → true
console.log(tesla.__proto__ === Car.prototype);             // → true (legacy accessor)
console.log(Car.prototype.constructor === Car);              // → true
console.log(tesla.drive());                                  // → "Model 3 goes vroom"
console.log(Object.getPrototypeOf(Car) === Function.prototype); // → true
```

```mermaid
flowchart LR
  T["tesla instance"] -->|"[[Prototype]]"| CP["Car.prototype: drive, constructor"]
  CP -->|"[[Prototype]]"| OP["Object.prototype"]
  OP -->|"[[Prototype]]"| N["null"]
  C["Car function"] -->|".prototype property"| CP
  CP -->|".constructor property"| C
  C -->|"[[Prototype]]"| FP["Function.prototype"]
  FP -->|"[[Prototype]]"| OP
```

:::warning `__proto__` is legacy
`obj.__proto__` is defined in Annex B of the spec ("for web compatibility") and doesn't work on
null-prototype objects. Use `Object.getPrototypeOf` and `Object.setPrototypeOf` instead.
The `__proto__` key inside an object **literal** (`{ __proto__: proto }`) is a separate,
standard feature and is fine to use.
:::

## Creating objects with a prototype

### `Object.create(proto, descriptors?)`

```js
const vehicleProto = {
  describe() { return `${this.wheels} wheels`; },
};

const bike = Object.create(vehicleProto, {
  wheels: { value: 2, enumerable: true, writable: true },
});
console.log(bike.describe()); // → "2 wheels"

const literal = { __proto__: vehicleProto, wheels: 4 }; // also standard
console.log(literal.describe()); // → "4 wheels"
```

### `Object.getPrototypeOf` and `Object.setPrototypeOf`

```js
const base = { hello() { return "hi"; } };
const obj = {};
Object.setPrototypeOf(obj, base);
console.log(obj.hello());                         // → "hi"
console.log(Object.getPrototypeOf(obj) === base); // → true
console.log(base.isPrototypeOf(obj));             // → true
```

:::warning `setPrototypeOf` is slow
Changing an object's prototype after creation invalidates engine optimisations (hidden classes
and inline caches) for that object and code that touched it. Set the prototype at creation time
with `Object.create`, a class, or `{ __proto__: x }`. Also, cycles are not allowed: setting
`a`'s prototype to `b` when `b` already inherits from `a` throws `TypeError`.
:::

## Property lookup and shadowing

### Reading: walk up the chain

```mermaid
flowchart TD
  A["read obj.key"] --> B["Own property on obj?"]
  B -->|"yes"| C["return it, or call getter"]
  B -->|"no"| D["proto = obj.[[Prototype]]"]
  D --> E["proto is null?"]
  E -->|"yes"| F["return undefined"]
  E -->|"no"| G["obj = proto"]
  G --> B
```

### Writing: usually creates an own property (shadowing)

:::eli10 A sticker over the family recipe
Grandma's recipe book says "add 2 eggs". You don't change grandma's book. You put a sticker
on your own copy saying "add 3 eggs". From now on, you read your sticker first. Grandma's book
is unchanged. That's **shadowing**.
:::

```js
const proto = { greeting: "hello" };
const child = Object.create(proto);

child.greeting = "hey"; // creates an OWN property on child
console.log(child.greeting); // → "hey"
console.log(proto.greeting); // → "hello" (unchanged)

delete child.greeting;
console.log(child.greeting); // → "hello" (prototype visible again)
```

:::concept The three cases when assigning `obj.key = value`
If `key` is not an own property but **is** found up the chain:
1. It's a normal **writable data property** → a new own property is created on `obj`
   (shadowing).
2. It's a **non-writable** data property → the assignment silently fails (sloppy) or throws
   `TypeError` (strict). No shadow is created!
3. It's an **accessor** (has a setter) → the setter on the prototype is called with
   `this = obj`. No own property is created.
`Object.defineProperty(obj, key, ...)` always creates an own property and skips these rules.
:::

```js
"use strict";
const frozenProto = Object.freeze({ id: 1 });
const kid = Object.create(frozenProto);
try {
  kid.id = 2;
} catch (e) {
  console.log(e.constructor.name); // → "TypeError"
}

const withSetter = {
  set name(v) { this._name = v.toUpperCase(); },
};
const k2 = Object.create(withSetter);
k2.name = "ana";
console.log(Object.keys(k2)); // → ["_name"] (setter ran, no own "name")
console.log(k2._name);        // → "ANA"
```

### Mutating a shared object on the prototype

```js
function Team() {}
Team.prototype.members = []; // shared by ALL instances (bug!)

const t1 = new Team();
const t2 = new Team();
t1.members.push("Ana");      // reads members from prototype, then mutates it
console.log(t2.members);     // → ["Ana"]  oops
```

:::warning Never put mutable data on a prototype
Prototypes should hold **methods** (shared behaviour). Put per-instance data in the constructor
(`this.members = []`) or in class fields.
:::

## Constructor functions and `new`

Before `class` (ES2015), constructor functions were the way to make many similar objects.

```js
function User(name, email) {
  this.name = name;
  this.email = email;
}
User.prototype.contact = function () {
  return `Mail ${this.name} at ${this.email}`;
};

const u = new User("Ana", "ana@example.com");
console.log(u.contact()); // → "Mail Ana at ana@example.com"
```

### What `new` does, step by step

1. Create a new empty object.
2. Set its `[[Prototype]]` to `Constructor.prototype` (if that is an object; otherwise
   `Object.prototype`).
3. Call the constructor with `this` = the new object and the given arguments.
4. If the constructor returns an object (or function), return that. Otherwise return the new
   object.

### Implementing `myNew`

```js
function myNew(Constructor, ...args) {
  if (typeof Constructor !== "function") {
    throw new TypeError(`${Constructor} is not a constructor`);
  }
  // 1 + 2: create object linked to the prototype
  const proto =
    Constructor.prototype !== null && typeof Constructor.prototype === "object"
      ? Constructor.prototype
      : Object.prototype;
  const obj = Object.create(proto);

  // 3: run the constructor with this = obj
  const result = Constructor.apply(obj, args);

  // 4: object/function return value wins, otherwise the new object
  const isObject =
    result !== null && (typeof result === "object" || typeof result === "function");
  return isObject ? result : obj;
}

const u2 = myNew(User, "Ben", "ben@example.com");
console.log(u2.contact());       // → "Mail Ben at ben@example.com"
console.log(u2 instanceof User); // → true

function ReturnsObj() { this.a = 1; return { b: 2 }; }
function ReturnsPrim() { this.a = 1; return 42; }
console.log(myNew(ReturnsObj));  // → { b: 2 }
console.log(myNew(ReturnsPrim)); // → ReturnsPrim { a: 1 }
```

:::note `myNew` vs real `new` with classes
Calling a `class` constructor with `apply` throws ("Class constructor cannot be invoked without
'new'"). A spec-faithful version would use `Reflect.construct(Constructor, args)`, but then
you're just calling the real `new`. `myNew` is a teaching tool for constructor functions.
:::

### `new.target`

Inside a function, `new.target` is the constructor if called with `new`, otherwise `undefined`.

```js
function Strict(name) {
  if (!new.target) return new Strict(name); // allow calling without new
  this.name = name;
}
console.log(Strict("x").name); // → "x"
```

## Prototypal inheritance by hand

Let's build `Animal` → `Dog` without classes.

```js
function Animal(name) {
  this.name = name;
}
Animal.prototype.speak = function () {
  return `${this.name} makes a sound`;
};

function Dog(name, breed) {
  Animal.call(this, name); // 1. inherit instance properties
  this.breed = breed;
}

// 2. inherit methods: Dog.prototype's parent is Animal.prototype
Dog.prototype = Object.create(Animal.prototype);
// 3. fix constructor (Object.create's object has none of its own)
Object.defineProperty(Dog.prototype, "constructor", {
  value: Dog,
  writable: true,
  configurable: true,
  enumerable: false,
});

// 4. add/override methods
Dog.prototype.speak = function () {
  const base = Animal.prototype.speak.call(this); // like super.speak()
  return `${base}: Woof!`;
};

// 5. static inheritance (so Dog.staticMethod finds Animal.staticMethod)
Object.setPrototypeOf(Dog, Animal);

const rex = new Dog("Rex", "Lab");
console.log(rex.speak());             // → "Rex makes a sound: Woof!"
console.log(rex instanceof Dog);      // → true
console.log(rex instanceof Animal);   // → true
console.log(rex.constructor === Dog); // → true
```

```text
rex { name, breed }
  └─[[Prototype]]─> Dog.prototype { constructor: Dog, speak }
                      └─[[Prototype]]─> Animal.prototype { constructor: Animal, speak }
                                          └─[[Prototype]]─> Object.prototype
                                                              └─[[Prototype]]─> null
```

:::warning Don't use `Dog.prototype = new Animal()`
Older tutorials did this. It runs the `Animal` constructor at setup time (with no name) and puts
instance data (`name: undefined`) on the shared prototype. `Object.create(Animal.prototype)`
links the chain without calling the constructor.
:::

## `instanceof` and implementing it

`a instanceof F` asks: "Does `F.prototype` appear anywhere in `a`'s prototype chain?"

```js
function myInstanceOf(obj, Constructor) {
  if (typeof Constructor !== "function") {
    throw new TypeError("Right-hand side of instanceof is not callable");
  }
  // Primitives are never instances
  if (obj === null || (typeof obj !== "object" && typeof obj !== "function")) {
    return false;
  }
  const target = Constructor.prototype;
  let proto = Object.getPrototypeOf(obj);
  while (proto !== null) {
    if (proto === target) return true;
    proto = Object.getPrototypeOf(proto);
  }
  return false;
}

console.log(myInstanceOf(rex, Animal));   // → true
console.log(myInstanceOf([], Object));    // → true
console.log(myInstanceOf(5, Number));     // → false
console.log(myInstanceOf(new Number(5), Number)); // → true
```

:::concept `Symbol.hasInstance` and realms
`instanceof` first checks `Constructor[Symbol.hasInstance]`; if present, it calls that.
So classes can customise `instanceof`:
`class Even { static [Symbol.hasInstance](n) { return n % 2 === 0; } }` then `2 instanceof Even`
is `true`. Also, `instanceof` fails across **realms** (iframes, workers, Node `vm`): an array
from an iframe is not `instanceof Array` of the parent page because each realm has its own
`Array.prototype`. Use `Array.isArray` for arrays.
:::

## `Object.prototype` methods you should know

| Method | What it does |
|--------|-------------|
| `hasOwnProperty(key)` | Own property? (prefer static `Object.hasOwn(obj, key)`) |
| `isPrototypeOf(obj)` | Is this object in `obj`'s chain? |
| `propertyIsEnumerable(key)` | Own and enumerable? |
| `toString()` | `"[object Type]"`; used for type checks |
| `valueOf()` | Primitive value for conversions (returns `this` by default) |
| `toLocaleString()` | Locale-aware string, calls `toString` by default |

```js
const proto = { inherited: 1 };
const o = Object.create(proto);
o.own = 2;

console.log("inherited" in o);              // → true   (in checks the chain)
console.log(Object.hasOwn(o, "inherited")); // → false
console.log(Object.keys(o));                // → ["own"] (own enumerable only)
for (const k in o) console.log(k);          // → "own" then "inherited"
```

:::tip `in` vs `hasOwn` vs `for...in`
`in` and `for...in` see inherited enumerable properties. `Object.keys`, `Object.entries`,
`Object.hasOwn` and spread `{...o}` only see **own** properties. Inherited data leaking into
`for...in` loops is why older code always wrapped the body in `if (hasOwnProperty...)`.
:::

## Null-prototype objects

:::eli10 A kid with no family
A null-prototype object has no parents to ask. It only knows what you put inside it. That makes
it a perfectly clean box for storing anything, even keys like `"toString"` or `"__proto__"`.
:::

```js
const dict = Object.create(null);
dict.toString = "just a string, not a method";
dict.__proto__ = "also just a key";

console.log(Object.keys(dict));       // → ["toString", "__proto__"]
console.log("constructor" in dict);   // → false
console.log(Object.getPrototypeOf(dict)); // → null
// `${dict}` → TypeError: Cannot convert object to primitive value
```

Why use them:

- **Safe dictionaries** for user-provided keys: no accidental hits on `toString`,
  `constructor`, etc.
- **Prototype pollution defence**: assigning `obj["__proto__"]` on a normal object changes its
  prototype; on a null-prototype object it's just a key.

```js
// Prototype pollution in a naive merge
function naiveMerge(target, source) {
  for (const key in source) {
    if (typeof source[key] === "object" && source[key] !== null) {
      target[key] ??= {};
      naiveMerge(target[key], source[key]);
    } else {
      target[key] = source[key];
    }
  }
  return target;
}

const payload = JSON.parse('{"__proto__": {"isAdmin": true}}');
naiveMerge({}, payload);
console.log({}.isAdmin); // → true  !!! every object is now "admin"
delete Object.prototype.isAdmin; // clean up
```

The fix: skip `"__proto__"`, `"constructor"` and `"prototype"` keys, use `Object.hasOwn`, or
merge into null-prototype objects or a `Map`.

:::tip When to prefer `Map`
For a dictionary that changes often, has non-string keys, or needs ordering and size, use a
`Map` (Chapter 10). Use `Object.create(null)` when you need a plain object shape (for example,
to pass to JSON or existing APIs).
:::

## Performance notes

- **Lookups through long chains** are a bit slower on first access, but engines cache the
  location (inline caches), so normal chains are fast.
- **Methods on the prototype** save memory: one function for a million instances.
- **Don't modify built-in prototypes** (`Array.prototype.myThing = ...`). It can clash with
  future standard methods (this is why `Array.prototype.flatten` had to be named `flat`) and
  breaks expectations in other code.

## Practice

:::question Q1. What is the difference between `__proto__` and `prototype`?
**Answer:** `obj.__proto__` (better: `Object.getPrototypeOf(obj)`) is the object's own parent
in the chain. `Fn.prototype` is a property on functions: the object that will become the
`[[Prototype]]` of instances created with `new Fn()`. So `new Fn().__proto__ === Fn.prototype`.
:::

:::question Q2. What does this print?
```js
function A() {}
A.prototype.x = 1;
const a = new A();
A.prototype = { x: 2 };
const b = new A();
console.log(a.x, b.x, a instanceof A);
```

**Answer:** `1 2 false`. `a` was linked to the **old** prototype object. Reassigning
`A.prototype` only affects future instances. `instanceof` checks the **current** `A.prototype`,
which isn't in `a`'s chain anymore.
:::

:::question Q3. What happens when you assign to a property that exists only on the prototype?
**Answer:** If it is a writable data property, a new own property is created on the object
(shadowing). If it's read-only, the assignment fails (throws in strict mode). If it is an
accessor, the prototype's setter runs with `this` = the object.
:::

:::question Q4. What does `new` do?
**Answer:** It creates a new object, links its `[[Prototype]]` to `Constructor.prototype`, calls
the constructor with `this` set to that object, and returns the object unless the constructor
returns another object or function.
:::

:::question Q5. Why is `Object.create(null)` useful?
**Answer:** It creates an object with no prototype, so there are no inherited keys like
`toString` or `__proto__`. It's a safe dictionary for arbitrary keys and helps prevent prototype
pollution.
:::

:::question Q6. What does this print?
```js
const parent = { greet() { return "hi from " + this.name; }, name: "parent" };
const child = Object.create(parent);
child.name = "child";
console.log(child.greet(), Object.hasOwn(child, "greet"));
```

**Answer:** `"hi from child false"`. `greet` is found on the prototype but called with
`this = child`. It's not an own property of `child`.
:::

:::question Q7. Why does `[] instanceof Array` sometimes return `false`?
**Answer:** When the array comes from another realm (an iframe or a Node `vm` context), it
inherits from that realm's `Array.prototype`, which is a different object. Use `Array.isArray`,
which works across realms.
:::

:::exercise Implement `Object.create` (without the second argument)
Write `objectCreate(proto)` without using `Object.create` or `setPrototypeOf`.

**Solution**

```js
function objectCreate(proto) {
  if (proto !== null && typeof proto !== "object" && typeof proto !== "function") {
    throw new TypeError("Object prototype may only be an Object or null");
  }
  function F() {}
  F.prototype = proto;
  const obj = new F();
  if (proto === null) {
    // new F() falls back to Object.prototype when F.prototype isn't an object,
    // so null needs the legacy accessor (or setPrototypeOf) in practice.
    obj.__proto__ = null;
  }
  return obj;
}

const base = { hello() { return "hello"; } };
const o = objectCreate(base);
console.log(o.hello(), Object.getPrototypeOf(o) === base); // → "hello" true
```

Why it works: `new F()` links the new object to `F.prototype`, which we set to `proto`. This was
Douglas Crockford's original ES3 polyfill.
:::

:::exercise Print the full prototype chain
Write `chainOf(obj)` that returns an array of names describing each link up to `null`.

**Solution**

```js
function chainOf(obj) {
  const names = [];
  let cur = Object.getPrototypeOf(obj);
  while (cur !== null) {
    const name =
      Object.hasOwn(cur, "constructor") && typeof cur.constructor === "function"
        ? `${cur.constructor.name}.prototype`
        : "(anonymous object)";
    names.push(name);
    cur = Object.getPrototypeOf(cur);
  }
  names.push("null");
  return names;
}

class A {}
class B extends A {}
console.log(chainOf(new B()));
// → ["B.prototype", "A.prototype", "Object.prototype", "null"]
console.log(chainOf([]));
// → ["Array.prototype", "Object.prototype", "null"]
```

Why it works: we repeatedly follow `[[Prototype]]` with `Object.getPrototypeOf` until we hit
`null`, using each prototype's own `constructor` to label it.
:::

:::exercise Safe deep merge that blocks prototype pollution
Write `safeMerge(target, source)` that deep-merges plain objects but ignores dangerous keys.

**Solution**

```js
const BLOCKED = new Set(["__proto__", "constructor", "prototype"]);

const isPlainObject = (v) => {
  if (v === null || typeof v !== "object") return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};

function safeMerge(target, source) {
  for (const key of Object.keys(source)) {
    if (BLOCKED.has(key)) continue;
    const value = source[key];
    if (isPlainObject(value)) {
      if (!isPlainObject(target[key])) target[key] = {};
      safeMerge(target[key], value);
    } else {
      target[key] = value;
    }
  }
  return target;
}

const evil = JSON.parse('{"__proto__": {"isAdmin": true}, "theme": {"dark": true}}');
const result = safeMerge({ theme: { size: 12 } }, evil);
console.log(result);     // → { theme: { size: 12, dark: true } }
console.log({}.isAdmin); // → undefined
```

Why it works: `Object.keys` only returns own keys (JSON.parse creates `"__proto__"` as an own
key), and we skip the three keys that can reach prototypes.
:::

:::remember
- Every object has a hidden `[[Prototype]]` link; lookups walk this **prototype chain** until
  they find the key or reach `null`.
- `Fn.prototype` is what instances of `new Fn()` get as their `[[Prototype]]`;
  `Object.getPrototypeOf(obj)` reads an object's own link.
- Writing a property usually creates an own property (**shadowing**), except for read-only
  inherited properties and inherited setters.
- `new` = create object + link prototype + call constructor + return object.
- `instanceof` checks whether `Fn.prototype` is in the chain (customisable with
  `Symbol.hasInstance`).
- Put **methods** on prototypes, **data** on instances.
- Use `Object.create(null)` or `Map` for dictionaries; guard against prototype pollution.
- Avoid `__proto__` accessor and `setPrototypeOf` in hot code; set prototypes at creation.
:::
