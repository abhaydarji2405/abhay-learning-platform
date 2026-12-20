# Scope, Hoisting & the Temporal Dead Zone

:::goals
- Explain what scope is and name the four kinds: global, function, block and module
- Understand lexical scope and how the engine walks the scope chain
- Recognise shadowing and when it helps or hurts
- Predict exactly how `var`, `let`, `const`, functions and classes are hoisted
- Explain the Temporal Dead Zone and why it exists
- Solve the classic `var` + `setTimeout` loop puzzle three different ways
- Use `globalThis` and avoid polluting the global scope
:::

## What Is Scope?

:::eli10 Rooms in a house
Think of your code as a house with rooms. Each room has its own toys (variables). If
you're in the bedroom, you can use the bedroom toys **and** the toys in the hallway and
the living room around it. But someone in the living room **can't** reach into your
bedroom. **Scope** is the set of rules for "which toys can I reach from where I'm
standing?"
:::

**Scope** is the region of code where a name (variable, function, class) is visible.

```js
const house = "shared";          // global: visible everywhere

function bedroom() {
  const teddy = "mine";          // function scope: only inside bedroom
  console.log(house, teddy);     // → shared mine
}

bedroom();
console.log(teddy);              // → ReferenceError: teddy is not defined
```

## The Four Kinds of Scope

### Global scope

Names declared outside any function, block or module. Visible everywhere.

```js
// In a classic <script> (not a module)
var appName = "Shop";      // becomes window.appName
let version = 2;           // global, but NOT on window
function helper() {}       // becomes window.helper

console.log(window.appName); // → "Shop"
console.log(window.version); // → undefined
```

:::concept Two parts of the global scope
The global scope has two layers:

1. The **global object** (`window` / `globalThis`): holds `var` declarations, function
   declarations and built-ins like `Array` and `setTimeout`.
2. A **declarative record** for `let`, `const` and `class` at the top level. These are
   global but are **not** properties of `window`.

All classic `<script>` tags on a page share both layers. That's why two scripts that both
declare `let config` cause `SyntaxError: Identifier 'config' has already been declared`.
:::

### Function scope

Every function creates its own scope. Parameters and everything declared inside
(including `var`) live there.

```js
function order() {
  var dish = "pasta";
  if (true) {
    var drink = "juice";  // var ignores blocks → function-scoped
  }
  console.log(dish, drink); // → pasta juice
}
order();
console.log(typeof dish);   // → "undefined"
```

### Block scope

Any `{ }` (if, for, while, plain blocks, switch) creates a scope for `let`, `const`, and
`class`, but **not** for `var`.

```js
{
  let a = 1;
  const b = 2;
  var c = 3;
}
console.log(typeof a, typeof b, c); // → undefined undefined 3

for (let i = 0; i < 2; i++) {}
console.log(typeof i);              // → "undefined"  (i stayed in the loop)

for (var j = 0; j < 2; j++) {}
console.log(j);                     // → 2  (j leaked out)
```

:::note Function declarations inside blocks
In strict mode (modules, classes), a function declared inside a block is block-scoped. In
sloppy scripts, legacy "web compatibility" rules make it partly leak out. Avoid declaring
functions inside blocks; use `const fn = () => {}` instead.
:::

### Module scope

Each ES module file has its own top-level scope. Top-level names are private to the file
unless you `export` them, and they never touch `window`.

```js
// cart.js (a module)
const items = [];                     // private to this file
export function addItem(item) {       // shared through export
  items.push(item);
}
```

## Lexical Scope

:::eli10 Where you were born, not where you visit
A function remembers the rooms around the place where it was **written** (born), not the
place where it's **called** (visiting). If you're born in the kitchen, you can always
reach the kitchen's toys, even if someone later carries you into the garage.
:::

JavaScript uses **lexical** (static) scope: the variables a function can see are decided
by **where the function is written in the source code**.

```js
const name = "global";

function printName() {
  console.log(name);   // looks up where printName was written
}

function run() {
  const name = "inside run";
  printName();         // called here, but that doesn't matter
}

run(); // → "global"
```

If JavaScript used **dynamic** scope, this would print `"inside run"`. It doesn't. (The
one thing in JS that *is* decided by the call site is `this`, which is why `this` confuses
people. Arrow functions make `this` lexical too.)

## The Scope Chain

When code uses a name, the engine looks in the **current** scope. If it's not there, it
looks in the **outer** scope, then the next outer one, all the way to the global scope.
That path is the **scope chain**.

```js
const level = "global";

function outer() {
  const a = "outer";

  function middle() {
    const b = "middle";

    function inner() {
      const c = "inner";
      console.log(c, b, a, level); // found at each level of the chain
    }
    inner();
  }
  middle();
}
outer(); // → inner middle outer global
```

```mermaid
flowchart LR
  A["inner scope: c"] -->|"not found? look outward"| B["middle scope: b"]
  B -->|"look outward"| C["outer scope: a"]
  C -->|"look outward"| D["global scope: level"]
  D -->|"still not found"| E["ReferenceError"]
```

The lookup only goes **outward**, never inward or sideways:

```js
function outer() {
  function inner() {
    const secret = 42;
  }
  inner();
  console.log(secret); // → ReferenceError (can't look inside inner)
}
```

:::concept Environment records
Under the hood, every scope is an **Environment Record** (a table of name → value) with a
pointer to its **outer** environment. When a function is created, it stores a hidden
reference (`[[Environment]]`) to the environment it was created in. When it's called, a
new environment is created for that call, whose outer pointer is that stored
`[[Environment]]`. This stored link is exactly what makes **closures** work: a function
keeps its birthplace's variables alive even after the outer function returns. Closures get
a full chapter in Volume 2.
:::

### Reading vs writing undeclared variables

```js
function setScore() {
  score = 10;       // no let/const/var!
}
setScore();
console.log(score); // sloppy mode: → 10 (an accidental global was created)
                    // strict mode: ReferenceError: score is not defined
```

Always declare variables; strict mode (and every module) turns this mistake into an error.

## Shadowing

:::eli10 Two kids named Sam
If there's a Sam in your class and a Sam in your family, when you say "Sam" at home,
everyone knows you mean your brother. The closer Sam **hides** (shadows) the other one.
:::

A variable in an inner scope with the same name as an outer one **shadows** it: inside
that scope, the outer one can't be reached by that name.

```js
const color = "blue";

function paint() {
  const color = "red";     // shadows the global color
  console.log(color);      // → "red"
}
paint();
console.log(color);        // → "blue" (unchanged)
```

```js
// Shadowing and the TDZ combine into a confusing error
const total = 100;
function calculate() {
  console.log(total);      // → ReferenceError! (not 100)
  const total = 50;        // this inner total shadows the outer one for the WHOLE block
}
calculate();
```

:::warning Accidental shadowing
Shadowing a variable you meant to update is a common bug:

```js
let count = 0;
function increment() {
  let count = 0;   // oops: a new local, the outer count never changes
  count++;
}
```
ESLint's `no-shadow` rule can flag this.
:::

:::note Illegal shadowing
You can shadow `var` with `let`, but not `let` with `var` in a nested block that would
make the `var` hoist into the same function scope:

```js
let x = 1;
{
  var x = 2; // SyntaxError: Identifier 'x' has already been declared
}
```
:::

## Hoisting

:::eli10 The teacher reads the attendance list first
Before class starts, the teacher reads the **attendance list** so they know every
student's name. Only then does the lesson begin. JavaScript does the same: before running
a scope's code, it scans for all declarations and registers the names. That's
**hoisting**. But each kind of name is registered differently: some are ready to use,
some are "here but not ready yet".
:::

Hoisting is **not** code physically moving up. It's the result of JavaScript processing
a scope in two phases:

1. **Creation phase**: scan the scope, create bindings for every declaration.
2. **Execution phase**: run the code line by line.

### How each declaration is hoisted

| Declaration | Hoisted? | Initial value before its line | Using it early |
|-------------|----------|-------------------------------|----------------|
| `var x` | yes | `undefined` | gives `undefined` |
| `let x` | yes | uninitialised (TDZ) | `ReferenceError` |
| `const x` | yes | uninitialised (TDZ) | `ReferenceError` |
| `function f() {}` | yes | the **whole function** | works |
| `class C {}` | yes | uninitialised (TDZ) | `ReferenceError` |
| `const f = () => {}` | as `const` | uninitialised (TDZ) | `ReferenceError` |
| `var f = function () {}` | as `var` | `undefined` | `TypeError: f is not a function` |
| `import` | yes | bound before the module runs | works |

```js
console.log(a);     // → undefined
var a = 1;

console.log(sayHi()); // → "hi"
function sayHi() { return "hi"; }

console.log(b);     // → ReferenceError: Cannot access 'b' before initialization
let b = 2;

new Car();          // → ReferenceError: Cannot access 'Car' before initialization
class Car {}

greet();            // → TypeError: greet is not a function
var greet = function () {};
```

What the engine effectively sees for the `var` example:

```js
var a;              // declaration registered at creation phase
console.log(a);     // undefined
a = 1;              // assignment stays where it was
```

### Function vs `var` with the same name

```js
console.log(typeof thing); // → "function"
var thing = "string now";
function thing() {}
console.log(typeof thing); // → "string"
```

During creation, function declarations win over plain `var` declarations. Then, during
execution, the assignment `thing = "string now"` overwrites it.

:::tip Avoid hoisting puzzles entirely
Declare variables at the top of their block with `const`/`let`, define things before you
use them, and let ESLint's `no-use-before-define` rule catch mistakes. The one useful
hoisting habit: put the main function at the top of a file and helper **function
declarations** below.
:::

## The Temporal Dead Zone (TDZ)

:::eli10 Reserved seat with a "not ready" sign
When the teacher reads the attendance list, `let` and `const` students get a **reserved
seat with a "not ready" sign**. The seat exists (so nobody else can take the name), but if
you try to talk to that student before they arrive, the teacher says "Error! Not here
yet!" The time between the start of the room and the student's arrival is the **Temporal
Dead Zone**.
:::

The TDZ is the period from the **start of the scope** until the **declaration line is
executed**. During that time, the binding exists but is uninitialised, and any access
throws a `ReferenceError`.

```js
{
  // ---- TDZ for `fruit` starts here ----
  console.log(typeof fruit); // → ReferenceError (even typeof!)
  // ---- still in TDZ ----
  let fruit = "mango";       // TDZ ends: fruit is initialised
  console.log(fruit);        // → "mango"
}
```

"Temporal" means it's about **time** (execution order), not position in the code:

```js
function show() {
  console.log(message);  // fine IF called after the declaration has run
}

// show();                // → ReferenceError: still in TDZ
const message = "hello";
show();                   // → "hello"  (TDZ is over)
```

More TDZ cases:

```js
let x = x + 1;           // → ReferenceError: x is in its own TDZ on the right side

function f(a = b, b = 1) {}
f();                     // → ReferenceError: b is in TDZ when a's default runs

const { size = size } = {};     // → ReferenceError: size is in its own TDZ
```

:::concept Why does the TDZ exist?
1. **Catch bugs**: using a variable before it has a meaningful value is almost always a
   mistake. `var` silently gives `undefined`; the TDZ fails loudly.
2. **Make `const` sound**: a `const` must never be observed with two different values.
   If it were initialised to `undefined` like `var`, you could read `undefined` first and
   the real value later.
3. **Shadowing is predictable**: an inner `let x` shadows the outer `x` for the whole
   block, from the first line, so you never accidentally read the outer one.
:::

## The Classic: `var` in a Loop with `setTimeout`

This is probably the most famous scope puzzle in JavaScript.

```js
for (var i = 0; i < 3; i++) {
  setTimeout(() => console.log(i), 100);
}
```

```text
3
3
3
```

:::eli10 One shared whiteboard
With `var`, there's **one** whiteboard with the number `i` on it, shared by everyone.
Three kids each get a note: "In a little while, read the whiteboard." By the time they
read it, the loop has finished and the whiteboard says 3. All three read 3.
:::

Why: `var i` is function-scoped (here, global), so there is **one** `i`. The three arrow
functions all close over that same `i`. The callbacks run after the loop finishes, when
`i` is `3`.

```text
Loop runs first (synchronous):      Later, timers fire:
i = 0 → schedule cb1               cb1 reads i → 3
i = 1 → schedule cb2               cb2 reads i → 3
i = 2 → schedule cb3               cb3 reads i → 3
i = 3 → loop ends
       one shared i = 3
```

### Fix 1: use `let` (the modern answer)

```js
for (let i = 0; i < 3; i++) {
  setTimeout(() => console.log(i), 100);
}
// → 0, 1, 2
```

With `let`, the spec creates a **fresh binding of `i` for every iteration**, copying the
current value into it before the update step. Each callback closes over its own `i`.

```text
iteration 1: { i: 0 } ← cb1
iteration 2: { i: 1 } ← cb2
iteration 3: { i: 2 } ← cb3
```

### Fix 2: an IIFE (the pre-2015 answer)

```js
for (var i = 0; i < 3; i++) {
  (function (j) {
    setTimeout(() => console.log(j), 100);
  })(i);
}
// → 0, 1, 2
```

Each IIFE call creates a new function scope with its own parameter `j`.

### Fix 3: pass the value to `setTimeout`

```js
for (var i = 0; i < 3; i++) {
  setTimeout((n) => console.log(n), 100, i); // extra args go to the callback
}
// → 0, 1, 2
```

:::warning The same bug appears with event handlers
```js
var buttons = document.querySelectorAll("button");
for (var i = 0; i < buttons.length; i++) {
  buttons[i].onclick = () => console.log(`Button ${i}`); // every button logs the length
}
```
Using `let` (or `forEach`, whose callback gets its own parameter) fixes it.
:::

## `globalThis`

Different environments name the global object differently: `window` (browser main
thread), `self` (web workers), `global` (Node.js). ES2020 added **`globalThis`**, which
works everywhere.

```js
globalThis.appVersion = "1.0.0";
console.log(globalThis.appVersion); // → "1.0.0" in browser, worker or Node

console.log(globalThis === window); // → true in a browser page
```

:::warning Don't pollute the global scope
Global variables can be overwritten by any script (including third-party ones), make
dependencies invisible, and stay in memory forever. Prefer modules, pass values as
arguments, or use a single well-named namespace if you truly must share globally.
:::

## Scope Cheat Sheet

| Question | Answer |
|----------|--------|
| Does `var` respect `if`/`for` blocks? | No, only functions |
| Does `let`/`const` respect blocks? | Yes |
| Can an inner function see outer variables? | Yes (scope chain) |
| Can an outer function see inner variables? | No |
| Is scope decided at write time or call time? | Write time (lexical) |
| Can you use a `function` declaration before its line? | Yes |
| Can you use a `let`/`const`/`class` before its line? | No (TDZ) |
| What does `var` give before its line? | `undefined` |
| Are top-level `let`/`const` on `window`? | No |

## Practice

:::question Q1. What is lexical scope?
**Answer:** Scope determined by where code is **written**, not where it's called. A
function can access variables of the scopes that surround its definition. This is fixed
when the code is parsed, which is also why closures can remember those variables.
:::

:::question Q2. What does this print?
```js
var x = 1;
function f() {
  console.log(x);
  var x = 2;
}
f();
```
**Answer:** `undefined`. Inside `f`, `var x` is hoisted to the top of the function and
initialised to `undefined`, shadowing the global `x`. The `console.log` runs before the
assignment `x = 2`.
:::

:::question Q3. What does this print?
```js
let y = 1;
function g() {
  console.log(y);
  let y = 2;
}
g();
```
**Answer:** `ReferenceError: Cannot access 'y' before initialization`. The inner `let y`
is hoisted for the whole function body and shadows the outer `y`, but it's in the TDZ when
`console.log` runs.
:::

:::question Q4. What is the Temporal Dead Zone?
**Answer:** The time between entering a scope and the execution of a `let`, `const` or
`class` declaration. The binding exists (so it shadows outer names) but is uninitialised;
any read, write or `typeof` throws a `ReferenceError`. It exists to catch use-before-
initialisation bugs and to guarantee that a `const` is only ever seen with one value.
:::

:::question Q5. Are `let` and `const` hoisted?
**Answer:** Yes. Their bindings are created when the scope is entered (which is why they
shadow outer variables from the first line of the block), but they are **not
initialised** until their declaration runs. So they're hoisted, but in the TDZ, unlike
`var`, which is hoisted and initialised to `undefined`.
:::

:::question Q6. What does this print, and how do you make it print 0 1 2?
```js
for (var i = 0; i < 3; i++) {
  setTimeout(function () { console.log(i); });
}
```
**Answer:** `3 3 3`. There's one function-scoped `i`, and the callbacks run after the loop
ends. Fixes: use `let i` (new binding per iteration), wrap the body in an IIFE that
receives `i`, or pass `i` as the third argument to `setTimeout`.
:::

:::question Q7. What does this print?
```js
console.log(typeof foo);
var foo = 1;
function foo() {}
console.log(typeof foo);
```
**Answer:** `"function"` then `"number"`. In the creation phase the function declaration
takes priority over the `var` declaration. During execution, `foo = 1` overwrites it.
:::

:::question Q8. What's the difference between `window.x` for `var x` and `let x` at the top level?
**Answer:** In a classic script, top-level `var x` and function declarations become
properties of the global object, so `window.x` works. Top-level `let`/`const`/`class` live
in a separate declarative record: they're global variables but `window.x` is `undefined`.
In modules, neither creates a property because module top-level scope isn't global.
:::

:::exercise Predict the scope chain
Predict the output, then explain each line.

```js
const a = "global a";
let b = "global b";

function outer() {
  const a = "outer a";
  function inner() {
    let b = "inner b";
    console.log(a, b);
  }
  inner();
  console.log(a, b);
}
outer();
console.log(a, b);
```

**Solution**

```text
outer a inner b
outer a global b
global a global b
```

`inner` finds its own `b`, then walks out to `outer` for `a`. `outer` has its own `a` but
no `b`, so it walks out to the global `b`. The global line sees only global names.
:::

:::exercise Build a counter without globals
Write `createCounter()` that returns an object with `increment`, `decrement` and
`value` methods. The count must not be accessible or changeable from outside except
through those methods.

**Solution**

```js
function createCounter(start = 0) {
  let count = start; // private: lives in createCounter's scope
  return {
    increment: () => ++count,
    decrement: () => --count,
    value: () => count,
  };
}

const c = createCounter(5);
c.increment();
c.increment();
c.decrement();
console.log(c.value()); // → 6
console.log(c.count);   // → undefined (no access to the variable)

const d = createCounter();
console.log(d.value()); // → 0 (independent scope per call)
```

Why it works: each call to `createCounter` creates a new function scope. The returned
arrow functions were written inside that scope, so through the scope chain (a closure)
they keep access to `count`. Nothing else can reach it.
:::

:::exercise Fix the button labels
This code should log "Clicked 0", "Clicked 1", "Clicked 2" for three handlers, but every
handler logs "Clicked 3". Fix it two different ways without changing `var` to `let` in the
first fix.

```js
var handlers = [];
for (var i = 0; i < 3; i++) {
  handlers.push(function () { console.log("Clicked " + i); });
}
handlers.forEach((h) => h());
```

**Solution**

```js
// Fix A: create a new scope per iteration with a factory function
var handlersA = [];
function makeHandler(n) {
  return function () { console.log("Clicked " + n); };
}
for (var i = 0; i < 3; i++) {
  handlersA.push(makeHandler(i));
}
handlersA.forEach((h) => h()); // → Clicked 0, Clicked 1, Clicked 2

// Fix B: let creates a fresh binding each iteration
const handlersB = [];
for (let k = 0; k < 3; k++) {
  handlersB.push(() => console.log("Clicked " + k));
}
handlersB.forEach((h) => h()); // → Clicked 0, Clicked 1, Clicked 2
```

Why it works: the bug is a single shared `i`. Both fixes give each handler its own
variable: a parameter in a new function scope (A) or a per-iteration `let` binding (B).
:::

:::remember
- Scope decides where a name is visible: global, function, block (`let`/`const`/`class`) and module.
- JavaScript scope is lexical: decided by where code is written, not where it's called.
- Name lookups walk the scope chain outward to the global scope, then throw `ReferenceError`.
- An inner declaration shadows an outer one for its whole block.
- All declarations are hoisted, differently: `var` → `undefined`, functions → ready to call, `let`/`const`/`class` → TDZ.
- The TDZ throws on any access (even `typeof`) before the declaration runs; it's about time, not position.
- `var` in a loop shares one binding; `let` creates a fresh one per iteration, which fixes the `setTimeout` puzzle.
- Use `globalThis` for the global object in any environment, and avoid creating globals.
:::
