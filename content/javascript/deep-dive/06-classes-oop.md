# Classes & OOP

:::goals
- See that `class` is **syntax sugar** over prototypes, and what it adds beyond sugar
- Use constructors, methods, public fields, `static` members and `static` blocks
- Protect data with **private** `#fields` and `#methods`, and check them with `#x in obj`
- Write getters and setters, and use `extends`, `super` and method overriding correctly
- Build abstract-like base classes and **mixins**
- Decide between **composition** and **inheritance**
- Apply the **SOLID** principles in JavaScript
:::

## Classes are blueprints

:::eli10 A cookie cutter
A class is like a cookie cutter. The cutter itself is not a cookie; it's the shape you press
into dough to make cookies. Every cookie you make (an **instance**) has the same shape, but you
can decorate each one differently (its own data). The decorating instructions everyone shares
(methods) are written once on the cutter's instruction card (the prototype).
:::

```js
class Player {
  constructor(name, score = 0) {
    this.name = name;
    this.score = score;
  }

  addPoints(points) {
    this.score += points;
    return this;
  }

  toString() {
    return `${this.name}: ${this.score}`;
  }
}

const p = new Player("Ana");
p.addPoints(10).addPoints(5);
console.log(`${p}`); // → "Ana: 15"
```

## Classes are sugar over prototypes

The class above does nearly the same as this constructor function (Chapter 5):

```js
function PlayerFn(name, score = 0) {
  this.name = name;
  this.score = score;
}
PlayerFn.prototype.addPoints = function (points) {
  this.score += points;
  return this;
};
```

```js
console.log(typeof Player);                          // → "function"
console.log(Object.getOwnPropertyNames(Player.prototype));
// → ["constructor", "addPoints", "toString"]
console.log(Object.getPrototypeOf(p) === Player.prototype); // → true
```

:::concept What classes add beyond sugar
Classes are **not only** sugar. Differences from constructor functions:
1. Calling a class without `new` throws `TypeError`.
2. Class bodies are always in **strict mode**.
3. Methods are **non-enumerable** (they don't show up in `for...in`).
4. Methods have no `.prototype` and can't be used with `new`.
5. Class declarations are hoisted but stay in the **TDZ** (like `let`).
6. `extends` sets up **both** chains: instance prototypes and the constructors themselves
   (so static methods are inherited).
7. Derived classes must call `super()` before using `this`; the **parent** creates the object,
   which is what lets you subclass built-ins like `Array`, `Error` and `Map`.
8. Only classes support **private** `#names`, `static` blocks, and `super` in field
   initialisers.
:::

## Constructor and methods

- `constructor` runs when you call `new`. There can be only one. If you leave it out, an empty
  one is created (for derived classes: `constructor(...args) { super(...args); }`).
- Methods go on `Class.prototype` and are shared by all instances.
- Methods can have computed names, be generators, or be async.

```js
const methodName = "shout";

class Speaker {
  constructor(words) { this.words = words; }

  [methodName]() { return this.words.toUpperCase(); }   // computed name

  *[Symbol.iterator]() { yield* this.words.split(" "); } // generator method

  async later() {                                        // async method
    await new Promise((r) => setTimeout(r, 10));
    return this.words;
  }
}

const s = new Speaker("hello there");
console.log(s.shout());  // → "HELLO THERE"
console.log([...s]);     // → ["hello", "there"]
s.later().then(console.log); // → "hello there"
```

## Public class fields

Fields (ES2022) declare per-instance properties right in the class body.

```js
class Cart {
  items = [];               // each instance gets its own array
  currency = "USD";
  createdAt = Date.now();   // evaluated per instance

  add(item) { this.items.push(item); }
}

const a = new Cart();
const b = new Cart();
a.add("apple");
console.log(a.items, b.items); // → ["apple"] []
```

:::concept When fields are initialised
Fields are defined with `Object.defineProperty` semantics (`[[Define]]`, not `[[Set]]`), so
they won't trigger setters inherited from a parent. For a base class they're initialised right
before the constructor body runs. In a derived class they're initialised **immediately after
`super()` returns**. That means the parent constructor cannot see the child's fields yet:
if the parent constructor calls an overridden method that reads a child field, it sees
`undefined`.
:::

```js
class Base {
  constructor() { this.describe(); }
  describe() {}
}
class Child extends Base {
  label = "child";
  describe() { console.log("label is", this.label); }
}
new Child(); // → "label is undefined" (field not set yet)
```

## Static members and static blocks

`static` members belong to the class itself, not instances. Use them for factories, constants,
caches and utilities.

```js
class Temperature {
  static #instances = 0;          // private static
  static ABSOLUTE_ZERO_C = -273.15;

  static fromFahrenheit(f) {
    return new Temperature(((f - 32) * 5) / 9);
  }

  static get count() { return Temperature.#instances; }

  constructor(celsius) {
    if (celsius < Temperature.ABSOLUTE_ZERO_C) throw new RangeError("Too cold");
    this.celsius = celsius;
    Temperature.#instances++;
  }
}

const t = Temperature.fromFahrenheit(212);
console.log(t.celsius);          // → 100
console.log(Temperature.count);  // → 1
console.log(t.fromFahrenheit);   // → undefined (not on instances)
```

### Static initialisation blocks (ES2022)

A `static { ... }` block runs once when the class is defined. It can run multi-step setup and
access private names.

```js
class Config {
  static settings;

  static {
    const env = globalThis.process?.env?.NODE_ENV ?? "development";
    Config.settings = Object.freeze({
      env,
      debug: env !== "production",
    });
  }
}
console.log(Config.settings.debug); // → true (in development)
```

## Private fields and methods

:::eli10 A diary with a lock
Public fields are like a notice board everyone can read and scribble on. A `#private` field is
like a diary with a lock: only code written **inside** the class has the key. Even other code
holding the object can't open it.
:::

```js
class BankAccount {
  #balance = 0;              // private field
  #log = [];

  constructor(owner) {
    this.owner = owner;
  }

  deposit(amount) {
    this.#validate(amount);
    this.#balance += amount;
    this.#log.push(`+${amount}`);
    return this.#balance;
  }

  get balance() { return this.#balance; }   // read-only public view

  #validate(amount) {                       // private method
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new RangeError("Amount must be a positive number");
    }
  }
}

const acct = new BankAccount("Ana");
acct.deposit(100);
console.log(acct.balance);   // → 100
console.log(acct["#balance"]); // → undefined (not a string key)
// acct.#balance;            // SyntaxError outside the class
console.log(Object.keys(acct)); // → ["owner"]
```

:::concept How `#private` really works
Private names are not properties. Each `#name` is a unique private key stored in a hidden
per-object list. You can't reach them with `Object.keys`, `Reflect.ownKeys`, `JSON.stringify`,
or a Proxy. They are **lexically scoped** to the class body: even a subclass can't access the
parent's `#fields`. Accessing `#x` on an object that doesn't have it throws `TypeError` (unlike
public properties, which return `undefined`).
:::

### Brand checks with `#x in obj`

ES2022 lets you safely check whether an object has a private field, without try/catch.

```js
class Money {
  #cents;
  constructor(cents) { this.#cents = cents; }

  static isMoney(obj) {
    return #cents in obj;  // true only for real Money instances
  }

  equals(other) {
    return Money.isMoney(other) && this.#cents === other.#cents;
  }
}

console.log(Money.isMoney(new Money(5)));  // → true
console.log(Money.isMoney({ cents: 5 }));  // → false
console.log(new Money(5).equals(new Money(5))); // → true
```

:::tip Private `#` vs TypeScript `private`
TypeScript's `private` keyword is checked only at compile time; at runtime the property is
public. JavaScript `#private` is enforced by the engine. In TypeScript you can use both; prefer
`#` when real encapsulation matters (libraries, security-sensitive data).
:::

## Getters and setters

Accessors look like properties but run code.

```js
class Rectangle {
  #width = 0;
  #height = 0;

  constructor(width, height) {
    this.width = width;   // goes through the setter
    this.height = height;
  }

  get width() { return this.#width; }
  set width(value) {
    if (value <= 0) throw new RangeError("width must be positive");
    this.#width = value;
  }

  get height() { return this.#height; }
  set height(value) {
    if (value <= 0) throw new RangeError("height must be positive");
    this.#height = value;
  }

  get area() { return this.#width * this.#height; } // computed, read-only
}

const r = new Rectangle(3, 4);
console.log(r.area); // → 12
r.width = 5;
console.log(r.area); // → 20
r.area = 100;        // silently ignored in sloppy mode; TypeError in strict (no setter)
```

:::warning Infinite recursion with setters
`set name(v) { this.name = v; }` calls itself forever. Store the value in a different place: a
`#private` field or a backing `_name` property.
:::

## Inheritance with `extends` and `super`

```js
class Shape {
  constructor(name) { this.name = name; }
  area() { return 0; }
  describe() { return `${this.name} with area ${this.area().toFixed(2)}`; }
  static create(...args) { return new this(...args); }
}

class Circle extends Shape {
  constructor(radius) {
    super("Circle");     // must come before using this
    this.radius = radius;
  }
  area() { return Math.PI * this.radius ** 2; }  // override
}

class Square extends Shape {
  constructor(side) {
    super("Square");
    this.side = side;
  }
  area() { return this.side ** 2; }
  describe() {
    return `${super.describe()} (side ${this.side})`; // call parent version
  }
}

const shapes = [new Circle(1), Square.create(2)];
shapes.forEach((s) => console.log(s.describe()));
// → "Circle with area 3.14"
// → "Square with area 4.00 (side 2)"
```

```mermaid
flowchart LR
  I["square instance"] -->|"[[Prototype]]"| SP["Square.prototype"]
  SP -->|"[[Prototype]]"| P["Shape.prototype"]
  P -->|"[[Prototype]]"| O["Object.prototype"]
  SQ["Square class"] -->|"[[Prototype]]"| SH["Shape class"]
  SH -->|"[[Prototype]]"| FP["Function.prototype"]
```

### `super` rules

- `super(...)` calls the parent constructor. Required in a derived constructor before `this`,
  otherwise `ReferenceError: Must call super constructor...`.
- `super.method()` calls the parent's method with the current `this`.
- `super` is bound via the method's `[[HomeObject]]`, fixed at definition time. Copying a method
  to another object does not change what `super` refers to.

### Extending built-ins

```js
class ValidationError extends Error {
  constructor(field, message) {
    super(message);
    this.name = "ValidationError";
    this.field = field;
  }
}

try {
  throw new ValidationError("email", "Email is required");
} catch (e) {
  console.log(e instanceof ValidationError, e instanceof Error); // → true true
  console.log(`${e.name}: ${e.field} - ${e.message}`);
  // → "ValidationError: email - Email is required"
}

class Stack extends Array {
  peek() { return this.at(-1); }
}
const st = Stack.from([1, 2, 3]);
console.log(st.peek(), st instanceof Stack); // → 3 true
console.log(st.map((x) => x * 2) instanceof Stack); // → true (Symbol.species)
```

## Abstract-like patterns

JavaScript has no `abstract` keyword (TypeScript does). You can still enforce the idea.

```js
class Repository {
  constructor() {
    if (new.target === Repository) {
      throw new TypeError("Repository is abstract; extend it instead");
    }
    // Check required methods are implemented
    for (const method of ["findById", "save"]) {
      if (typeof this[method] !== "function") {
        throw new TypeError(`${new.target.name} must implement ${method}()`);
      }
    }
  }

  // Template method: shared algorithm using abstract steps
  async upsert(entity) {
    const existing = await this.findById(entity.id);
    return this.save({ ...existing, ...entity });
  }
}

class MemoryRepo extends Repository {
  #data = new Map();
  async findById(id) { return this.#data.get(id); }
  async save(entity) { this.#data.set(entity.id, entity); return entity; }
}

// new Repository(); // TypeError: Repository is abstract
const repo = new MemoryRepo();
await repo.upsert({ id: 1, name: "Ana" });
console.log(await repo.upsert({ id: 1, age: 30 })); // → { id: 1, name: "Ana", age: 30 }
```

(Top-level `await` works in ES modules.)

## Mixins

:::eli10 Sticker packs for classes
A class can only have one parent. But sometimes you want to add several abilities, like
"can fly" and "can swim". Mixins are like sticker packs: you stick extra abilities onto a class
without making it a child of each one.
:::

A **mixin** is a function that takes a base class and returns a new class extending it.

```js
const Serializable = (Base) =>
  class extends Base {
    toJSON() { return { type: this.constructor.name, ...this }; }
  };

const Eventful = (Base) =>
  class extends Base {
    #handlers = {};
    on(evt, fn) { (this.#handlers[evt] ??= []).push(fn); return this; }
    emit(evt, data) { (this.#handlers[evt] ?? []).forEach((fn) => fn(data)); }
  };

class Model {
  constructor(props) { Object.assign(this, props); }
}

class User extends Serializable(Eventful(Model)) {
  rename(name) {
    this.name = name;
    this.emit("change", { name });
  }
}

const user = new User({ name: "Ana" });
user.on("change", (d) => console.log("changed to", d.name));
user.rename("Bea");                 // → "changed to Bea"
console.log(JSON.stringify(user));  // → {"type":"User","name":"Bea"}
```

```text
User -> Serializable(...) -> Eventful(...) -> Model -> Object
```

:::warning Mixin pitfalls
Mixins create deep, hard-to-read chains, and two mixins defining the same method silently
override each other. Use them sparingly. In React, mixins were removed long ago in favour of
hooks; in plain JS, composition (below) is often clearer.
:::

## Composition vs inheritance

:::eli10 LEGO vs family trees
Inheritance says "a Dog **is an** Animal" and builds family trees. Composition says "a Robot
**has a** motor, **has a** camera" and snaps LEGO pieces together. Family trees get messy when
you need a flying fish robot dog. LEGO pieces just snap.
:::

Inheritance problem: the "gorilla-banana" problem. You wanted a banana, but you got the gorilla
holding it and the whole jungle.

```js
// Composition: small behaviours, combined as needed
const canWalk = (state) => ({
  walk: () => `${state.name} walks`,
});
const canSwim = (state) => ({
  swim: () => `${state.name} swims`,
});
const canFly = (state) => ({
  fly: () => `${state.name} flies`,
});

function createDuck(name) {
  const state = { name };
  return { ...canWalk(state), ...canSwim(state), ...canFly(state) };
}

function createPenguin(name) {
  const state = { name };
  return { ...canWalk(state), ...canSwim(state) }; // no fly, no override hacks
}

console.log(createDuck("Donald").fly());    // → "Donald flies"
console.log(createPenguin("Pingu").swim()); // → "Pingu swims"
console.log("fly" in createPenguin("P"));   // → false
```

| | Inheritance | Composition |
|---|---|---|
| Relationship | "is a" | "has a" / "can do" |
| Coupling | Tight (child depends on parent internals) | Loose |
| Flexibility | Fixed at class definition | Mix and match at runtime |
| Good for | Stable taxonomies, framework base classes, `Error` subclasses | Most app code, UI (React components and hooks) |

:::tip Favour composition
"Favour composition over inheritance" (Gang of Four). React is built on this: you compose
components via `children` and props, and share logic with custom hooks, never by extending
component classes.
:::

## SOLID in JavaScript

SOLID is five design principles for maintainable object-oriented code.

### S: Single Responsibility

A module/class should have one reason to change.

```js
// Bad: one class fetches, formats and renders
// Good: split responsibilities
class UserApi {
  async getUser(id) { return { id, first: "Ana", last: "Silva" }; }
}
const formatUserName = (u) => `${u.first} ${u.last}`;
class UserView {
  render(text) { return `<h1>${text}</h1>`; }
}

const user = await new UserApi().getUser(1);
console.log(new UserView().render(formatUserName(user))); // → "<h1>Ana Silva</h1>"
```

### O: Open/Closed

Open for extension, closed for modification. Add behaviour without editing existing code.

```js
const discountStrategies = {
  none: (total) => total,
  student: (total) => total * 0.8,
  blackFriday: (total) => total * 0.5,
};

function checkout(total, type = "none") {
  return discountStrategies[type](total);
}

discountStrategies.loyalty = (total) => total * 0.9; // extend, don't modify checkout
console.log(checkout(100, "loyalty")); // → 90
```

### L: Liskov Substitution

Subclasses must work anywhere the parent works, without surprises.

```js
class Rect {
  constructor(w, h) { this.w = w; this.h = h; }
  setWidth(w) { this.w = w; }
  area() { return this.w * this.h; }
}
class Sq extends Rect {
  setWidth(w) { this.w = w; this.h = w; } // changes height too: breaks expectations
}

function stretch(rect) {
  rect.setWidth(10);
  return rect.area(); // caller expects 10 * original height
}
console.log(stretch(new Rect(2, 3))); // → 30
console.log(stretch(new Sq(3, 3)));   // → 100  (surprise: violates LSP)
```

Fix: don't make `Sq` a subclass of `Rect`; give both a common `Shape` interface with `area()`.

### I: Interface Segregation

Don't force code to depend on methods it doesn't use. In JS: keep props/option objects small
and focused.

```js
// Instead of one giant "Printer" with print, scan, fax...
const printer = { print: (doc) => `printing ${doc}` };
const scanner = { scan: () => "scanned" };
const allInOne = { ...printer, ...scanner };
console.log(allInOne.scan()); // → "scanned"
```

### D: Dependency Inversion

Depend on abstractions, not concrete details. Pass dependencies in (dependency injection).

```js
class OrderService {
  constructor({ paymentGateway, logger = console }) {
    this.paymentGateway = paymentGateway; // any object with charge()
    this.logger = logger;
  }
  async placeOrder(amount) {
    const receipt = await this.paymentGateway.charge(amount);
    this.logger.log("charged", receipt.id);
    return receipt;
  }
}

// Production would pass a real Stripe/PayPal adapter. Tests pass a fake:
const fakeGateway = { charge: async (amt) => ({ id: "test-1", amt }) };
const service = new OrderService({ paymentGateway: fakeGateway });
await service.placeOrder(50); // → logs "charged test-1"
```

## Practice

:::question Q1. Is `class` just syntactic sugar?
**Answer:** Mostly, since classes still use prototypes. But classes add real behaviour: they
throw if called without `new`, are strict, have non-enumerable methods, TDZ hoisting, proper
built-in subclassing (parent allocates `this`), inherited statics, private `#names` and static
blocks, which constructor functions can't replicate.
:::

:::question Q2. What does this print?
```js
class A {
  name = "A";
  constructor() { console.log(this.getName()); }
  getName() { return this.name; }
}
class B extends A {
  name = "B";
}
new B();
```

**Answer:** `"A"`. When `A`'s constructor runs, `A`'s field `name = "A"` is set, but `B`'s field
is only set after `super()` returns. So `this.name` is still `"A"` at that moment.
:::

:::question Q3. Why must you call `super()` before using `this` in a derived class?
**Answer:** In derived classes the parent constructor creates and initialises the object.
Until `super()` runs, `this` doesn't exist (it's in a TDZ-like state), so using it throws a
`ReferenceError`. This design is what lets classes properly subclass built-ins such as `Array`.
:::

:::question Q4. How do `#private` fields differ from closures or `_underscore` conventions?
**Answer:** `_underscore` is only a naming convention; the property is public. Closures give true
privacy but per-instance functions. `#private` fields give engine-enforced privacy while methods
stay shared on the prototype; they're invisible to reflection, Proxies and JSON, and only code
inside the class body can access them.
:::

:::question Q5. What does `#field in obj` do?
**Answer:** It's an ergonomic brand check (ES2022): returns `true` if `obj` has that private
field (was constructed by this class), `false` otherwise, without throwing. Useful in static
`isX()` helpers and `equals` methods.
:::

:::question Q6. When would you choose composition over inheritance?
**Answer:** When behaviours are mixed in different combinations, when you need to swap behaviour
at runtime, or when a subclass would have to override/disable parent behaviour. Inheritance fits
stable "is-a" hierarchies like custom `Error` types. In UI code (React), composition is the
default.
:::

:::question Q7. What does this print?
```js
class Counter {
  static count = 0;
  constructor() { Counter.count++; }
}
class Sub extends Counter {}
new Sub(); new Sub();
console.log(Counter.count, Sub.count, Object.hasOwn(Sub, "count"));
```

**Answer:** `2 2 false`. `Sub` inherits static members through its prototype (`Sub.[[Prototype]]
=== Counter`), so `Sub.count` reads `Counter.count`. The constructor increments
`Counter.count` explicitly.
:::

:::exercise Build an `EventEmitter` class
Implement `on`, `off`, `once` and `emit` with private storage.

**Solution**

```js
class EventEmitter {
  #listeners = new Map(); // event -> Set of fns

  on(event, fn) {
    if (!this.#listeners.has(event)) this.#listeners.set(event, new Set());
    this.#listeners.get(event).add(fn);
    return () => this.off(event, fn); // return an unsubscribe function
  }

  off(event, fn) {
    this.#listeners.get(event)?.delete(fn);
  }

  once(event, fn) {
    const wrapper = (...args) => {
      this.off(event, wrapper);
      fn(...args);
    };
    return this.on(event, wrapper);
  }

  emit(event, ...args) {
    // copy so listeners removed during emit don't break iteration
    for (const fn of [...(this.#listeners.get(event) ?? [])]) fn(...args);
  }
}

const bus = new EventEmitter();
const stop = bus.on("msg", (m) => console.log("A got", m));
bus.once("msg", (m) => console.log("B got", m));
bus.emit("msg", 1); // → "A got 1"  "B got 1"
bus.emit("msg", 2); // → "A got 2"
stop();
bus.emit("msg", 3); // (nothing)
```

Why it works: private `#listeners` hides internals; `Set` prevents duplicate handlers; `once`
wraps the handler and removes itself after the first call.
:::

:::exercise Immutable `Vector` value object
Create a `Vector` class with private `#x`, `#y`, getters, `add`, `scale`, `equals` (using a
brand check) and `toString`. Every operation returns a new vector.

**Solution**

```js
class Vector {
  #x; #y;
  constructor(x, y) {
    this.#x = x;
    this.#y = y;
    Object.freeze(this);
  }
  get x() { return this.#x; }
  get y() { return this.#y; }
  add(v) { return new Vector(this.#x + v.x, this.#y + v.y); }
  scale(k) { return new Vector(this.#x * k, this.#y * k); }
  equals(v) { return #x in v && v.#x === this.#x && v.#y === this.#y; }
  toString() { return `Vector(${this.#x}, ${this.#y})`; }
}

const v = new Vector(1, 2).add(new Vector(3, 4)).scale(2);
console.log(`${v}`);                        // → "Vector(8, 12)"
console.log(v.equals(new Vector(8, 12)));   // → true
console.log(v.equals({ x: 8, y: 12 }));     // → false
```

Why it works: private fields are not affected by `Object.freeze` (they're not properties) but
there are no setters, so values can't change. `#x in v` rejects look-alike plain objects.
:::

:::exercise Write a `Timestamped` mixin
Create a mixin `Timestamped(Base)` that adds `createdAt` and `touch()` (updates `updatedAt`).
Apply it to a `Note` class.

**Solution**

```js
const Timestamped = (Base) =>
  class extends Base {
    createdAt = new Date();
    updatedAt = this.createdAt;
    touch() {
      this.updatedAt = new Date();
      return this;
    }
  };

class Note {
  constructor(text) { this.text = text; }
}

class TimedNote extends Timestamped(Note) {
  edit(text) {
    this.text = text;
    return this.touch();
  }
}

const n = new TimedNote("draft");
console.log(n.text, n.createdAt instanceof Date); // → "draft" true
setTimeout(() => {
  n.edit("final");
  console.log(n.updatedAt > n.createdAt); // → true
}, 5);
```

Why it works: the mixin returns an anonymous class extending whatever base it receives; its
fields initialise after `super()` (the `Note` constructor), so `text` and timestamps all exist.
:::

:::remember
- Classes build on prototypes but add strict mode, `new`-only calls, non-enumerable methods,
  TDZ, proper built-in subclassing and private names.
- Public fields are per-instance; in derived classes they're set **after** `super()` returns.
- `static` members and `static {}` blocks belong to the class; statics are inherited.
- `#private` fields/methods are engine-enforced and invisible to reflection; check with
  `#x in obj`.
- `super()` must run before `this` in derived constructors; `super.method()` calls the parent.
- No `abstract` keyword: use `new.target` checks and template methods.
- Mixins add abilities but create deep chains; **favour composition**.
- SOLID: single responsibility, open/closed, Liskov substitution, interface segregation,
  dependency inversion.
:::
