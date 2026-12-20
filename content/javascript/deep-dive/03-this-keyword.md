# The `this` Keyword

:::goals
- Understand that `this` is decided by **how a function is called**, not where it is written
- Master the four binding rules: **default, implicit, explicit, `new`** and their precedence
- Know why **arrow functions** have lexical `this` and when that helps or hurts
- Handle `this` in **classes**, **callbacks** and **DOM event handlers**
- Know the differences between **strict** and **sloppy** mode, and what `globalThis` is
- Solve tricky `this` puzzles step by step
:::

## What is `this`?

:::eli10 "Me" depends on who is speaking
The word "me" means a different person depending on who says it. If Mia says "give it to me",
"me" is Mia. If Leo says the same sentence, "me" is Leo. The sentence is the same; the speaker
changed.

`this` in JavaScript works like "me". The same function can have a different `this` every time,
depending on **who called it**.
:::

`this` is a special binding that every **non-arrow** function gets when it is **called**. It is
not set when the function is defined. To find `this`, you look at the **call site**: the exact
place and way the function was invoked.

```js
function whoAmI() {
  return this?.name;
}

const mia = { name: "Mia", whoAmI };
const leo = { name: "Leo", whoAmI };

console.log(mia.whoAmI()); // → "Mia"
console.log(leo.whoAmI()); // → "Leo"
```

One function, two different `this` values, because it was called through two different objects.

## Rule 1: Default binding

:::eli10 Nobody is speaking
If a function is called all by itself, with no object in front of it, there is no "speaker".
In strict mode, `this` is just `undefined`. In old sloppy mode, JavaScript guesses and uses the
global object.
:::

A plain function call like `fn()` uses **default binding**.

```js
function showThis() {
  return this;
}

// Sloppy mode (classic script, no "use strict")
console.log(showThis() === globalThis); // → true

// Strict mode
function showThisStrict() {
  "use strict";
  return this;
}
console.log(showThisStrict()); // → undefined
```

:::note Modules and classes are always strict
Code inside ES modules (`import`/`export` files, `<script type="module">`) and inside `class`
bodies is automatically in strict mode. In modern apps built with Vite, Next.js or similar, your
code is almost always strict, so default binding gives `undefined`.
:::

## Rule 2: Implicit binding

When a function is called **as a method**, as in `obj.method()`, `this` is the object to the
left of the dot (the "context object").

```js
const counter = {
  count: 0,
  inc() {
    this.count++;
    return this.count;
  },
};

console.log(counter.inc()); // → 1
console.log(counter.inc()); // → 2
```

Only the **last** object in a chain matters:

```js
const app = {
  name: "app",
  user: {
    name: "user",
    getName() { return this.name; },
  },
};
console.log(app.user.getName()); // → "user"
```

### Lost `this` (implicit binding loss)

:::warning The most common `this` bug
When you take a method off its object and call it separately, the "dot" disappears and the call
falls back to default binding. `this` becomes `undefined` (strict) or `globalThis` (sloppy).
:::

```js
"use strict";
const user = {
  name: "Ana",
  greet() { return `Hi, ${this.name}`; },
};

const greet = user.greet;  // just a reference to the function
// greet();                // TypeError: Cannot read properties of undefined

setTimeout(user.greet, 0); // also loses this: the timer calls it as a plain function

[1].forEach(user.greet);   // also loses this (forEach calls it plainly)
```

What matters is the **call**, not the property access. `user.greet` evaluates to a plain function
value; the connection to `user` is gone unless the call happens immediately as `user.greet()`.

:::concept The Reference type
Internally, `user.greet` produces a **Reference** record: (base = `user`, name = `"greet"`).
When a call is made directly on a Reference, the base becomes `this`. Assigning it to a variable,
passing it as an argument, or wrapping it in some expressions (like `(0, user.greet)()` or
`(user.greet = user.greet)()`) turns it into a plain value and the base is lost. Plain
parentheses `(user.greet)()` keep the Reference, so `this` is still `user`.
:::

```js
const o = { v: 1, f() { return this?.v; } };
console.log(o.f());            // → 1
console.log((o.f)());          // → 1         grouping keeps the reference
console.log((0, o.f)());       // → undefined comma operator returns a plain value
console.log((o.f = o.f)());    // → undefined assignment returns a plain value
```

(In sloppy mode, the last two return `globalThis.v`, which is usually `undefined` too.)

## Rule 3: Explicit binding

You can choose `this` yourself with `call`, `apply` or `bind`. Chapter 4 covers them in depth.

```js
function introduce(greeting, punctuation) {
  return `${greeting}, I'm ${this.name}${punctuation}`;
}

const sam = { name: "Sam" };

console.log(introduce.call(sam, "Hello", "!"));    // → "Hello, I'm Sam!"
console.log(introduce.apply(sam, ["Hey", "?"]));   // → "Hey, I'm Sam?"

const samIntro = introduce.bind(sam);
console.log(samIntro("Yo", "."));                  // → "Yo, I'm Sam."
```

`bind` returns a **new function** with `this` permanently fixed ("hard binding"). Calling it as a
method of another object won't change it:

```js
const other = { name: "Other", samIntro };
console.log(other.samIntro("Hi", "")); // → "Hi, I'm Sam"
```

:::note Primitives as `this`
In strict mode, `fn.call(5)` gives `this === 5`. In sloppy mode, primitives are **boxed**
(`this` becomes a `Number` object) and `null`/`undefined` are replaced by `globalThis`.
:::

## Rule 4: `new` binding

Calling a function with `new` creates a brand-new object and uses it as `this`.

```js
function Person(name) {
  // this = Object.create(Person.prototype)  (done for you)
  this.name = name;
  // return this                             (done for you)
}

const p = new Person("Zoe");
console.log(p.name); // → "Zoe"
```

What `new` does (Chapter 5 implements it as `myNew`):

1. Creates an empty object.
2. Links its `[[Prototype]]` to `Constructor.prototype`.
3. Calls the constructor with `this` = the new object.
4. If the constructor returns an **object**, that object is the result; otherwise the new
   object is returned.

## Precedence of the rules

If several rules could apply, which wins?

```mermaid
flowchart TD
  A["Is it an arrow function?"] -->|"yes"| B["this = outer this, lexical"]
  A -->|"no"| C["Called with new?"]
  C -->|"yes"| D["this = the new object"]
  C -->|"no"| E["Called with call, apply, or a bound function?"]
  E -->|"yes"| F["this = the given object"]
  E -->|"no"| G["Called as obj.method?"]
  G -->|"yes"| H["this = obj"]
  G -->|"no"| I["Default: undefined in strict, globalThis in sloppy"]
```

**new > explicit (bind/call/apply) > implicit (obj.method) > default.** Arrow functions sit
outside this list: they ignore all four rules.

### Proving the precedence

```js
function setName(name) { this.name = name; }

// explicit beats implicit
const a = { setName };
const b = {};
a.setName.call(b, "B");
console.log(a.name, b.name); // → undefined "B"

// new beats bind
const bound = setName.bind(a);
const instance = new bound("fresh");
console.log(a.name);         // → undefined   (bind was ignored for this)
console.log(instance.name);  // → "fresh"
```

:::concept Why `new` can override `bind`
A bound function is an exotic object with internal slots `[[BoundTargetFunction]]`,
`[[BoundThis]]` and `[[BoundArguments]]`. Its `[[Construct]]` method ignores `[[BoundThis]]`
and constructs the target function with a fresh object, while still prepending the bound
arguments. So `new` beats `bind` for `this`, but bound **arguments** are kept.
:::

## Arrow functions: lexical `this`

:::eli10 Arrows borrow the "me" from their parent
An arrow function doesn't have its own "me". When it says "me", it means whoever "me" was in the
place where the arrow was written. It's like a little kid who points at their parent when asked
"who are you with?".
:::

Arrow functions do not have their own `this`, `arguments`, `super` or `new.target`. They use the
values from the enclosing scope, captured when the arrow is **created**. `call`, `apply`, `bind`
and `new` cannot change it (arrows can't be used with `new` at all).

```js
const team = {
  name: "Rockets",
  members: ["Ana", "Ben"],
  list() {
    // arrow: this = team (from list's this)
    return this.members.map((m) => `${m} plays for ${this.name}`);
  },
  listBroken() {
    // regular function: this = undefined inside map's callback
    return this.members.map(function (m) {
      return `${m} plays for ${this?.name}`;
    });
  },
};

console.log(team.list());       // → ["Ana plays for Rockets", "Ben plays for Rockets"]
console.log(team.listBroken()); // → ["Ana plays for undefined", "Ben plays for undefined"]
```

### When arrows are the wrong choice

```js
const shop = {
  items: 3,
  // BAD: arrow as a method, this is the module/global this, not shop
  count: () => this?.items,
  // GOOD
  countOk() { return this.items; },
};
console.log(shop.count());   // → undefined
console.log(shop.countOk()); // → 3
```

:::warning Don't use arrows for object methods or prototype methods
Object literals do not create a scope for `this`. An arrow defined directly in an object literal
takes `this` from the surrounding code (module top level → `undefined`). Use method shorthand
for methods, and arrows for callbacks **inside** methods.
:::

```js
const fn = () => this;
console.log(fn.call({ x: 1 }) === fn()); // → true, call can't change an arrow's this
```

## `this` in classes

Class bodies are strict. Methods are on the prototype and follow normal rules, so they can lose
`this` when passed around.

```js
class Clicker {
  count = 0;

  increment() {
    this.count++;
  }
}

const c = new Clicker();
const inc = c.increment;
// inc(); // TypeError: Cannot read properties of undefined (reading 'count')
```

Three fixes:

```js
class Clicker2 {
  count = 0;

  // Fix 1: class field holding an arrow function (one copy per instance)
  increment = () => {
    this.count++;
  };
}

class Clicker3 {
  count = 0;
  constructor() {
    // Fix 2: bind in the constructor
    this.increment = this.increment.bind(this);
  }
  increment() { this.count++; }
}

// Fix 3: wrap at the call site
const c3 = new Clicker3();
setTimeout(() => c3.increment(), 0);
```

:::tip Which fix to pick
Arrow class fields are the most readable and were standard in React class components. They do
create one function per instance and are not on the prototype (so they can't be overridden via
`super.method()`). For classes with many instances, prefer prototype methods and wrap or bind at
the call site.
:::

### `this` in static methods

Inside a `static` method, `this` is the class itself (or the subclass it was called on).

```js
class Model {
  static create() { return new this(); }
}
class User extends Model {}
console.log(User.create() instanceof User); // → true
```

## `this` in callbacks

Every API decides how it calls your callback.

| Caller | How it calls your function | `this` inside a regular function |
|--------|---------------------------|----------------------------------|
| `setTimeout(fn)` | host decides | `window` in browsers, a `Timeout` in Node |
| `arr.forEach(fn, thisArg)` | `fn.call(thisArg, ...)` | `thisArg` or `undefined` |
| `promise.then(fn)` | plain call | `undefined` |
| `el.addEventListener("click", fn)` | `fn.call(el, event)` | the element |

```js
const helper = {
  prefix: ">> ",
  print(items) {
    items.forEach(function (i) {
      console.log(this.prefix + i);
    }, this); // thisArg
  },
};
helper.print(["a", "b"]); // → ">> a"  ">> b"
```

:::note Timers are special in browsers
Browser `setTimeout` calls the callback with `this` set to `window` even in strict mode, because
it is a host API, not a JS function call. Node's `setTimeout` sets `this` to the `Timeout`
object. Never rely on either; use arrows or `bind`.
:::

## `this` in DOM event handlers

```html
<button id="btn">Click</button>
```

```js
const btn = document.getElementById("btn");

btn.addEventListener("click", function (event) {
  console.log(this === btn);               // → true
  console.log(this === event.currentTarget); // → true
});

btn.addEventListener("click", (event) => {
  console.log(this === btn); // → false (outer this)
  console.log(event.currentTarget === btn); // → true, use this instead
});
```

:::tip Prefer `event.currentTarget`
`event.currentTarget` always gives the element the listener is attached to, no matter whether
you use a regular or arrow function. It makes code clearer and safer to refactor. Note that
`event.target` is the element that was actually clicked, which may be a child.
:::

In React you never use `this` for DOM events; handlers are plain functions in function
components and receive a synthetic event.

## Strict vs sloppy mode summary

| Situation | Sloppy | Strict |
|-----------|--------|--------|
| `fn()` | `globalThis` | `undefined` |
| `fn.call(null)` | `globalThis` | `null` |
| `fn.call(5)` | `Number {5}` object | `5` |
| Top-level `this` in a script | `globalThis` | `globalThis` |
| Top-level `this` in a module | n/a (modules are strict) | `undefined` |
| Top-level `this` in Node CommonJS | `module.exports` | `module.exports` |

## `globalThis`

:::eli10 One name for "the whole world" object
Different places call the global object by different names: browsers call it `window` (or
`self` in workers), Node calls it `global`. `globalThis` is the one name that works everywhere.
:::

```js
globalThis.appVersion = "1.0.0";
console.log(globalThis.appVersion); // → "1.0.0"
console.log(typeof window !== "undefined" && window === globalThis); // true in browsers
```

`globalThis` was added in ES2020. Use it in universal code (SSR with Next.js, tests, workers)
instead of `window`.

## Tricky puzzles

Work them out with the flowchart: arrow? new? explicit? implicit? default?

```js
// Puzzle 1
const obj = {
  x: 10,
  getX() { return this.x; },
};
const { getX } = obj;
console.log(getX?.call(obj), (() => obj.getX())());
```

Answer: `10 10`. Destructuring loses `this`, but `call(obj)` restores it. The arrow calls
`obj.getX()` with implicit binding.

```js
// Puzzle 2
const a = {
  name: "a",
  outer() {
    const inner = () => this.name;
    function plain() { return this?.name; }
    return [inner(), plain()];
  },
};
console.log(a.outer());
```

Answer: `["a", undefined]` (strict). The arrow uses `outer`'s `this`; the plain function uses
default binding.

```js
// Puzzle 3
function Foo() {
  this.value = 1;
  return { value: 2 };
}
console.log(new Foo().value);
```

Answer: `2`. If a constructor returns an object, `new` returns that object instead.

```js
// Puzzle 4
const bound = function () { return this.n; }.bind({ n: 1 });
const twice = bound.bind({ n: 2 });
console.log(twice());
```

Answer: `1`. Binding a bound function cannot change `this`; the first bind wins.

```js
// Puzzle 5
const calc = {
  total: 0,
  add(n) { this.total += n; return this; },
};
console.log(calc.add(1).add(2).add(3).total);
```

Answer: `6`. Each method returns `this`, enabling **method chaining**.

## Practice

:::question Q1. What decides the value of `this` in a regular function?
**Answer:** The call site: how the function is invoked. `new fn()` → new object; `fn.call(x)` /
bound → `x`; `obj.fn()` → `obj`; plain `fn()` → `undefined` in strict mode or `globalThis` in
sloppy mode.
:::

:::question Q2. List the four binding rules in order of precedence.
**Answer:** `new` binding, then explicit binding (`call`/`apply`/`bind`), then implicit binding
(`obj.method()`), then default binding. Arrow functions are outside the rules: they always use
the lexically enclosing `this`.
:::

:::question Q3. Why does `setTimeout(obj.method, 100)` lose `this`?
**Answer:** `obj.method` is evaluated to a plain function value and handed to the timer. Later
the timer calls it without any object in front, so implicit binding doesn't apply. Fix with
`setTimeout(() => obj.method(), 100)` or `setTimeout(obj.method.bind(obj), 100)`.
:::

:::question Q4. Can you change an arrow function's `this` using `call` or `bind`?
**Answer:** No. Arrows have no own `this`; `call`/`apply`/`bind` can still pass arguments, but
the `this` argument is ignored. Arrows also can't be used with `new`.
:::

:::question Q5. What does this print?
```js
const person = {
  name: "Kai",
  hi: () => `hi ${this?.name}`,
  hello() { return `hello ${this.name}`; },
};
console.log(person.hi(), person.hello());
```

**Answer:** `"hi undefined hello Kai"` (in a module or strict context). The arrow takes `this`
from the surrounding scope, which is not `person`.
:::

:::question Q6. What does this print?
```js
function f() { return this; }
const g = f.bind(null);
console.log(g() === globalThis);
```

**Answer:** In sloppy mode `true` (null is replaced by `globalThis`). In strict mode `false`,
because `this` is exactly `null`.
:::

:::question Q7. What is `this` inside a regular function used as a DOM event listener?
**Answer:** The element the listener is attached to (same as `event.currentTarget`), because
`addEventListener` calls the listener with that element as `this`. With an arrow function you get
the outer `this` instead.
:::

:::exercise Make a method safe to pass around
Write `bindAll(obj, ...methodNames)` that replaces each named method on `obj` with a version
permanently bound to `obj`.

**Solution**

```js
function bindAll(obj, ...names) {
  for (const name of names) {
    const fn = obj[name];
    if (typeof fn !== "function") {
      throw new TypeError(`${name} is not a function`);
    }
    obj[name] = fn.bind(obj);
  }
  return obj;
}

const view = {
  label: "Save",
  onClick() { return `clicked ${this.label}`; },
};
bindAll(view, "onClick");
const handler = view.onClick;
console.log(handler()); // → "clicked Save"
```

Why it works: `bind` produces a new function with `this` hard-wired, stored as an own property
that shadows the original method.
:::

:::exercise Fluent query builder
Build a `query()` builder supporting `.select(...fields)`, `.from(table)`,
`.where(cond)` and `.build()`, where each method returns `this` for chaining.

**Solution**

```js
function query() {
  return {
    _fields: ["*"],
    _table: "",
    _where: [],
    select(...fields) { this._fields = fields; return this; },
    from(table) { this._table = table; return this; },
    where(cond) { this._where.push(cond); return this; },
    build() {
      const where = this._where.length ? ` WHERE ${this._where.join(" AND ")}` : "";
      return `SELECT ${this._fields.join(", ")} FROM ${this._table}${where}`;
    },
  };
}

console.log(query().select("id", "name").from("users").where("age > 18").build());
// → "SELECT id, name FROM users WHERE age > 18"
```

Why it works: each call is implicit binding (`builder.method()`), so `this` is the builder;
returning `this` lets the next call chain on the same object.
:::

:::exercise Fix the broken timer class
This class prints `NaN` every second. Fix it two different ways.

```js
class Stopwatch {
  constructor() { this.seconds = 0; }
  start() { this.id = setInterval(this.tick, 1000); }
  tick() { this.seconds++; console.log(this.seconds); }
}
```

**Solution**

```js
// Way 1: arrow wrapper at the call site
class StopwatchA {
  constructor() { this.seconds = 0; }
  start() { this.id = setInterval(() => this.tick(), 1000); }
  stop() { clearInterval(this.id); }
  tick() { this.seconds++; console.log(this.seconds); }
}

// Way 2: arrow class field
class StopwatchB {
  seconds = 0;
  start() { this.id = setInterval(this.tick, 1000); }
  stop() { clearInterval(this.id); }
  tick = () => { this.seconds++; console.log(this.seconds); };
}
```

Why it works: in the broken version the timer calls `tick` as a plain function, so `this` is not
the instance (in browsers it's `window`, making `window.seconds` become `NaN`). Both fixes ensure
`this` refers to the instance.
:::

:::remember
- `this` is set at **call time** by how the function is called.
- Precedence: **new > explicit (call/apply/bind) > implicit (obj.fn()) > default**.
- Default binding gives `undefined` in strict mode (modules, classes) and `globalThis` in sloppy.
- Passing `obj.method` as a value **loses** `this`; wrap with an arrow or `bind`.
- Arrow functions have **lexical** `this`; great for callbacks inside methods, wrong for methods.
- A bound function can't be re-bound, but `new` overrides bound `this`.
- In DOM listeners, prefer `event.currentTarget` over `this`.
- Use `globalThis` for the global object in universal code.
:::
