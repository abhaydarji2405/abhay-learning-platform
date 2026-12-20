# call, apply & bind

:::goals
- Know exactly what `call`, `apply` and `bind` do and when to use each
- Compare them side by side, including return values and argument styles
- **Borrow methods** from other objects (array methods on array-likes, `Object.prototype.toString`)
- Use `bind` for **partial application**
- Understand what happens when you use `new` with a bound function
- Write complete **polyfills** for all three, using a `Symbol` as a temporary key
:::

## The big picture

:::eli10 Lending a tool with a name tag
Imagine you have a "Say my name" robot. Normally it says the name of whoever is holding it.
- `call` is like handing the robot to a friend for **one** use and saying "pretend Sam is
  holding you", plus telling it the extra words one by one.
- `apply` is the same, but you hand over the extra words in **one bag** (an array).
- `bind` makes a **copy** of the robot that will **always** think Sam is holding it, no matter
  who picks it up later. It doesn't speak yet; it waits until you press the button.
:::

All three live on `Function.prototype`, so every regular function has them. They let you
choose the `this` value (explicit binding from Chapter 3).

| Method | Calls now? | Arguments | Returns |
|--------|-----------|-----------|---------|
| `fn.call(thisArg, a, b, c)` | Yes | listed one by one | the function's result |
| `fn.apply(thisArg, [a, b, c])` | Yes | one array (or array-like) | the function's result |
| `fn.bind(thisArg, a, b)` | No | preset, more can be added later | a new bound function |

Memory trick: **A**pply takes an **A**rray. **C**all takes **C**ommas.

## `call`

```js
function describe(age, city) {
  return `${this.name}, ${age}, from ${city}`;
}

const ana = { name: "Ana" };
console.log(describe.call(ana, 28, "Lisbon")); // → "Ana, 28, from Lisbon"
```

### Using `call` to chain constructors (pre-class inheritance)

```js
function Animal(name) {
  this.name = name;
}
function Dog(name, breed) {
  Animal.call(this, name); // run Animal's setup on the new Dog object
  this.breed = breed;
}
const d = new Dog("Rex", "Lab");
console.log(d); // → Dog { name: "Rex", breed: "Lab" }
```

This is what `super(name)` does in classes, roughly (Chapter 6).

## `apply`

`apply` is the same as `call` but takes arguments as an array. Before spread syntax existed it
was the only way to pass a dynamic list of arguments.

```js
const nums = [5, 1, 9, 3];
console.log(Math.max.apply(null, nums)); // → 9
console.log(Math.max(...nums));          // → 9 (modern way)
```

`apply` accepts any **array-like** (an object with `length` and indexed keys):

```js
function sum() {
  return Array.prototype.reduce.call(arguments, (a, b) => a + b, 0);
}
console.log(sum.apply(null, { length: 3, 0: 1, 1: 2, 2: 3 })); // → 6
```

:::warning Huge arrays and argument limits
Both `fn.apply(null, bigArray)` and `fn(...bigArray)` push every element as an argument on the
stack. Engines have a limit (often in the tens or hundreds of thousands). `Math.max(...arr)` with
a million items can throw `RangeError`. For huge arrays use a loop or `reduce`.
:::

```js
const big = Array.from({ length: 1_000_000 }, (_, i) => i);
// Math.max(...big); // may throw RangeError: Maximum call stack size exceeded
const max = big.reduce((m, n) => (n > m ? n : m), -Infinity);
console.log(max); // → 999999
```

## `bind`

`bind` returns a **new function** whose `this` is fixed. Extra arguments are **preset** (partial
application).

```js
const module = {
  x: 42,
  getX() { return this.x; },
};

const unbound = module.getX;
const bound = module.getX.bind(module);

// console.log(unbound()); // TypeError in strict mode
console.log(bound());      // → 42
```

### Properties of a bound function

```js
function greet(greeting, name) { return `${greeting}, ${name}`; }
const hi = greet.bind(null, "Hi");

console.log(hi.name);   // → "bound greet"
console.log(hi.length); // → 1 (2 params minus 1 preset arg)
console.log(hi("Lea")); // → "Hi, Lea"
console.log("prototype" in hi); // → false, bound functions have no .prototype
```

:::concept Bound function exotic objects
`bind` creates a **bound function exotic object** with three internal slots:
`[[BoundTargetFunction]]`, `[[BoundThis]]` and `[[BoundArguments]]`. When called, it calls the
target with `[[BoundThis]]` and `[[BoundArguments]]` followed by the new arguments. Because
`[[BoundThis]]` is stored once, binding again (`bound.bind(other)`) creates a new wrapper whose
`this` is ignored: the innermost bind wins. Bound arguments, however, accumulate.
:::

```js
function list(a, b, c) { return [this.tag, a, b, c]; }
const b1 = list.bind({ tag: "first" }, 1);
const b2 = b1.bind({ tag: "second" }, 2);
console.log(b2(3)); // → ["first", 1, 2, 3]
```

## Borrowing methods

:::eli10 Borrowing your neighbour's ladder
You don't need to buy a ladder if your neighbour has one. In JavaScript, if an object doesn't
have a method but another one does, you can "borrow" it with `call` and point it at your object.
:::

### Array methods on array-likes

`arguments`, `NodeList`, `HTMLCollection` and strings look like arrays but may lack methods.

```js
function joinArgs() {
  return Array.prototype.join.call(arguments, "-");
}
console.log(joinArgs("a", "b", "c")); // → "a-b-c"

// Strings are array-like too
const upperChars = Array.prototype.map.call("abc", (ch) => ch.toUpperCase());
console.log(upperChars); // → ["A", "B", "C"]
```

:::tip Modern alternatives
Today you would usually write `Array.from(arguments)`, `[...arguments]`, rest parameters
`(...args)`, or `Array.from(nodeList)`. Borrowing still matters for understanding library code
and polyfills.
:::

### Reliable type checks with `Object.prototype.toString`

```js
const typeOf = (v) => Object.prototype.toString.call(v).slice(8, -1);

console.log(typeOf([]));          // → "Array"
console.log(typeOf(null));        // → "Null"
console.log(typeOf(new Date()));  // → "Date"
console.log(typeOf(/x/));         // → "RegExp"
console.log(typeOf(new Map()));   // → "Map"
```

### Safe `hasOwnProperty`

An object might override `hasOwnProperty` or have no prototype at all.

```js
const dict = Object.create(null);
dict.key = 1;
// dict.hasOwnProperty("key"); // TypeError: not a function
console.log(Object.prototype.hasOwnProperty.call(dict, "key")); // → true
console.log(Object.hasOwn(dict, "key")); // → true (ES2022, preferred)
```

## Partial application with `bind`

`bind(null, ...presets)` is a built-in way to partially apply a function when you don't care
about `this`.

```js
function fetchJson(baseUrl, path) {
  return `GET ${baseUrl}${path}`;
}

const api = fetchJson.bind(null, "https://api.example.com");
console.log(api("/users")); // → "GET https://api.example.com/users"
console.log(api("/posts")); // → "GET https://api.example.com/posts"
```

```js
// Event handlers with preset data (outside React)
function handleClick(id, event) {
  console.log(`item ${id} clicked at`, event.clientX);
}
// button.addEventListener("click", handleClick.bind(null, 7));
```

:::warning Bind creates a new function every time
`el.addEventListener("click", fn.bind(obj))` followed by
`el.removeEventListener("click", fn.bind(obj))` **does not remove** the listener: each `bind`
returns a different function. Store the bound function in a variable and remove that same one.
:::

## Bound functions and `new`

If you call a bound function with `new`, the bound `this` is **ignored**, but bound arguments
are still used. The result is an instance of the **original** function.

```js
function Point(x, y) {
  this.x = x;
  this.y = y;
}

const YAxisPoint = Point.bind({ ignored: true }, 0);
const p = new YAxisPoint(5);

console.log(p);                       // → Point { x: 0, y: 5 }
console.log(p instanceof Point);      // → true
console.log(p instanceof YAxisPoint); // → true (instanceof checks the target's prototype)
```

## Polyfills

Writing these by hand is a classic way to prove you understand `this`. We'll make them
spec-faithful where it matters.

### The key trick: implicit binding with a temporary property

To call `fn` with a chosen `this`, temporarily attach `fn` to that object and call it as a
method. Implicit binding then sets `this`. Use a `Symbol` as the key so we never overwrite or
collide with a real property and nothing shows up in normal enumeration.

```mermaid
flowchart LR
  A["fn.myCall ctx, args"] --> B["Box ctx if primitive"]
  B --> C["ctx at symbolKey = fn"]
  C --> D["result = ctx at symbolKey with args"]
  D --> E["delete ctx at symbolKey"]
  E --> F["return result"]
```

### `myCall`

```js
Function.prototype.myCall = function (context, ...args) {
  if (typeof this !== "function") {
    throw new TypeError("myCall must be called on a function");
  }
  // null/undefined → globalThis (sloppy behaviour); primitives → wrapper objects
  const ctx = context == null ? globalThis : Object(context);
  const key = Symbol("fn");
  ctx[key] = this;            // `this` here is the function being called
  try {
    return ctx[key](...args); // implicit binding: this = ctx
  } finally {
    delete ctx[key];          // always clean up, even if fn throws
  }
};

function show(greeting) { return `${greeting}, ${this.name}`; }
console.log(show.myCall({ name: "Ivy" }, "Hello")); // → "Hello, Ivy"
```

:::note Limits of this polyfill
- It cannot reproduce strict-mode `this === null` or primitive `this` (we must box to attach a
  property). A real engine does this natively.
- If `ctx` is frozen or non-extensible, adding the symbol fails. A truly faithful polyfill is
  impossible without `call` itself; this is a teaching implementation.
:::

### `myApply`

```js
Function.prototype.myApply = function (context, argsArray) {
  if (typeof this !== "function") {
    throw new TypeError("myApply must be called on a function");
  }
  if (argsArray != null && typeof argsArray !== "object") {
    throw new TypeError("CreateListFromArrayLike called on non-object");
  }
  const ctx = context == null ? globalThis : Object(context);
  const key = Symbol("fn");
  ctx[key] = this;
  try {
    const args = argsArray == null ? [] : Array.from(argsArray); // supports array-likes
    return ctx[key](...args);
  } finally {
    delete ctx[key];
  }
};

console.log(Math.max.myApply(null, [3, 7, 2])); // → 7
console.log(show.myApply({ name: "Max" }, ["Hey"])); // → "Hey, Max"
```

### `myBind`

`bind` must handle three things: fixed `this`, preset arguments, and the `new` case.

```js
Function.prototype.myBind = function (context, ...presetArgs) {
  const target = this;
  if (typeof target !== "function") {
    throw new TypeError("myBind must be called on a function");
  }

  function bound(...laterArgs) {
    const args = [...presetArgs, ...laterArgs];
    // Called with new? Then `this` is an instance of bound → ignore context.
    if (new.target) {
      return Reflect.construct(target, args, new.target);
    }
    return target.apply(context, args);
  }

  // Keep instanceof working: bound.prototype links to target.prototype
  if (target.prototype) {
    bound.prototype = Object.create(target.prototype);
  }

  Object.defineProperty(bound, "name", { value: `bound ${target.name}` });
  Object.defineProperty(bound, "length", {
    value: Math.max(0, target.length - presetArgs.length),
  });
  return bound;
};

// Normal call
function add(a, b, c) { return this.base + a + b + c; }
const add10 = add.myBind({ base: 10 }, 1);
console.log(add10(2, 3));  // → 16
console.log(add10.name, add10.length); // → "bound add" 2

// new call
function Pt(x, y) { this.x = x; this.y = y; }
const P0 = Pt.myBind(null, 0);
const pt = new P0(9);
console.log(pt.x, pt.y, pt instanceof Pt); // → 0 9 true
```

:::concept Why `Reflect.construct` and `new.target`
`new.target` is `undefined` for a normal call and is the constructor for a `new` call. Using
`Reflect.construct(target, args, new.target)` creates an instance of `target` with the correct
prototype chain, and it even works if `target` is a `class` (classes can't be called with
`apply`, they must be constructed). An older ES5 polyfill used `this instanceof bound` to
detect `new`; that breaks if someone calls the bound function with a `this` that happens to
inherit from `bound.prototype`.
:::

### A pre-ES6 style `myBind` (for reference)

You may see this classic version in older code:

```js
Function.prototype.bindES5 = function (context) {
  var target = this;
  var preset = Array.prototype.slice.call(arguments, 1);
  function Noop() {}
  function bound() {
    var args = preset.concat(Array.prototype.slice.call(arguments));
    return target.apply(this instanceof Noop ? this : context, args);
  }
  if (target.prototype) Noop.prototype = target.prototype;
  bound.prototype = new Noop();
  return bound;
};
```

## Choosing between them

```mermaid
flowchart TD
  A["Need a specific this?"] -->|"no"| B["Just call fn normally or use spread"]
  A -->|"yes"| C["Call it right now?"]
  C -->|"no, later or as a callback"| D["bind"]
  C -->|"yes"| E["Args already in an array?"]
  E -->|"yes"| F["apply, or call with spread"]
  E -->|"no"| G["call"]
```

:::tip In modern code
- `call` is still common in library code and for borrowing methods.
- `apply` is mostly replaced by spread: `fn.call(ctx, ...arr)`.
- `bind` is mostly replaced by arrow functions for callbacks, but it is still the cleanest way
  to create a stable, `this`-fixed function to add **and** remove as an event listener.
:::

## Practice

:::question Q1. What is the difference between `call`, `apply` and `bind`?
**Answer:** `call` and `apply` invoke the function immediately with a chosen `this`; `call`
takes arguments one by one and `apply` takes one array-like. `bind` does not invoke: it returns a
new function with `this` (and optionally some leading arguments) fixed for later.
:::

:::question Q2. What does this print?
```js
const a = { v: 1 };
const b = { v: 2 };
function getV() { return this.v; }
const g = getV.bind(a).bind(b);
console.log(g(), getV.call(b));
```

**Answer:** `1 2`. A bound function can't be re-bound; the first `bind` wins. `call` on the
original function uses `b`.
:::

:::question Q3. What happens to bound `this` when the bound function is used with `new`?
**Answer:** It is ignored. `new` creates a fresh object from the target function's prototype and
calls the target with it as `this`. Bound arguments are still prepended.
:::

:::question Q4. Why do polyfills use a `Symbol` as the temporary key?
**Answer:** A Symbol is guaranteed unique, so it can't overwrite an existing property (like a
real `fn` key on the object) and it doesn't show up in `for...in`, `Object.keys` or
`JSON.stringify`, so the temporary attachment is invisible to other code.
:::

:::question Q5. What is the `length` of `function f(a, b, c) {}.bind(null, 1)`?
**Answer:** `2`. A bound function's `length` is the target's `length` minus the number of bound
arguments, never below 0.
:::

:::question Q6. Why doesn't this remove the listener?
```js
btn.addEventListener("click", this.onClick.bind(this));
btn.removeEventListener("click", this.onClick.bind(this));
```

**Answer:** Each `bind` call returns a brand-new function object. `removeEventListener` needs
the exact same function reference that was added. Store it once:
`this.handler = this.onClick.bind(this)` and use `this.handler` for both calls.
:::

:::question Q7. How would you get the largest number from an array without spread?
**Answer:** `Math.max.apply(null, arr)`. `apply` spreads the array into arguments. For very large
arrays, use `reduce` to avoid argument-count limits.
:::

:::exercise Implement `myCall` without using `call`, `apply` or `bind`
Write `Function.prototype.myCall2` that works for any `this` value and cleans up after itself,
even if the function throws.

**Solution**

```js
Function.prototype.myCall2 = function (ctx, ...args) {
  if (typeof this !== "function") throw new TypeError("Not callable");
  const target = ctx == null ? globalThis : Object(ctx);
  const key = Symbol("temp");
  Object.defineProperty(target, key, {
    value: this,
    configurable: true, // so we can delete it
    enumerable: false,  // stay hidden
  });
  try {
    return target[key](...args);
  } finally {
    delete target[key];
  }
};

function boom() { throw new Error(this.msg); }
const o = { msg: "bad" };
try { boom.myCall2(o); } catch (e) { console.log(e.message); } // → "bad"
console.log(Object.getOwnPropertySymbols(o).length);           // → 0 (cleaned up)
```

Why it works: `defineProperty` with `enumerable: false` hides the key; `finally` removes it even
when the function throws.
:::

:::exercise Write `bindLast`
Create `bindLast(fn, ...lastArgs)` that fixes the **last** arguments instead of the first.

**Solution**

```js
function bindLast(fn, ...lastArgs) {
  return function (...firstArgs) {
    return fn.apply(this, [...firstArgs, ...lastArgs]);
  };
}

const divide = (a, b) => a / b;
const half = bindLast(divide, 2);
console.log(half(10)); // → 5

const formatPrice = (amount, currency, locale) =>
  new Intl.NumberFormat(locale, { style: "currency", currency }).format(amount);
const usd = bindLast(formatPrice, "USD", "en-US");
console.log(usd(1234.5)); // → "$1,234.50"
```

Why it works: a closure keeps `lastArgs`; the returned function forwards its own `this` and puts
the preset arguments after the new ones.
:::

:::exercise Borrow array methods for a NodeList-like object
Given an array-like `{ 0: "a", 1: "b", 2: "c", length: 3 }`, use borrowed array methods
(no conversion to a real array) to get `"C-B-A"`.

**Solution**

```js
const arrayLike = { 0: "a", 1: "b", 2: "c", length: 3 };

const upper = Array.prototype.map.call(arrayLike, (s) => s.toUpperCase());
// map returns a real array; reverse and join it
console.log(upper.reverse().join("-")); // → "C-B-A"

// Or keep it fully borrowed:
const result = Array.prototype.reduceRight.call(
  arrayLike,
  (acc, s) => (acc ? `${acc}-${s.toUpperCase()}` : s.toUpperCase()),
  ""
);
console.log(result); // → "C-B-A"
```

Why it works: array methods are intentionally generic: they only need `length` and indexed
properties on `this`, so `call` lets any array-like use them.
:::

:::remember
- `call(ctx, a, b)` and `apply(ctx, [a, b])` run the function **now**; `bind(ctx, a)` returns a
  **new** function for later.
- **A**pply = **A**rray, **C**all = **C**ommas.
- Bound `this` can't be changed by another `bind`, `call` or implicit binding, but `new` ignores
  it. Bound arguments accumulate.
- Borrow generic methods with `call`: `Array.prototype.map.call(arrayLike, ...)`,
  `Object.prototype.toString.call(x)`.
- `bind(null, ...presets)` gives partial application.
- Polyfills attach the function under a unique `Symbol` key and call it as a method.
- `bind` creates a new function each time: store it if you need to remove a listener.
:::
