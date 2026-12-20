# Execution Context & the Call Stack

:::goals
- Understand what an **execution context** is and why every piece of JavaScript runs inside one
- Walk through the **creation phase** and the **execution phase** step by step
- Tell the difference between the **variable environment** and the **lexical environment**
- Learn what **environment records** and the **outer reference** are, and how scope lookup really works
- Trace the **call stack** frame by frame for real programs
- Understand **stack overflow**, recursion depth, and how to avoid blowing the stack
:::

In Volume 1 you learned the rules of scope and hoisting: `var` is hoisted as `undefined`,
`let` and `const` live in a "temporal dead zone", and function declarations are fully hoisted.
This chapter explains **why** those rules exist. Once you see the machinery, hoisting, scope,
closures and `this` stop being rules to memorise and become things you can reason about.

## What is an execution context?

:::eli10 A desk for every job
Imagine a big office. Every time someone gets a new job to do, they get a fresh desk. On the desk
there is a notepad with all the names (variables) they need, a sticky note saying "who asked me
to do this" (`this`), and a phone number to call the desk next door if they can't find a name on
their own notepad (the outer reference). When the job is finished, the desk is cleared away.

In JavaScript, that desk is called an **execution context**.
:::

An **execution context** is the environment in which a piece of code is evaluated. The engine
keeps track of three things for each one:

| Part | What it holds |
|------|---------------|
| **Lexical Environment** | `let`, `const`, `class`, function declarations, plus a link to the outer environment |
| **Variable Environment** | `var` declarations (and, in function contexts, the function's own bindings) |
| **this binding** | The value of `this` for this code |

There are three kinds of execution context:

1. **Global execution context** — created once, when your script starts. There is only one.
2. **Function execution context** — created **every time a function is called** (not when it is
   defined).
3. **Eval execution context** — created for code run by `eval`. You will almost never use this.

Modules also get their own **module environment**, which sits between the global scope and the
module's top-level code. That is why a top-level `const` inside an ES module does not leak to
`globalThis`.

:::concept Spec vocabulary
The ECMAScript specification describes an execution context as a record with components such as
`LexicalEnvironment`, `VariableEnvironment`, `PrivateEnvironment` (for class `#private` names),
`Realm` and `Function`. You do not need the exact names to write code, but knowing that "scope"
is a real data structure (an **Environment Record** plus an **outer** pointer) is what lets you
explain closures precisely.
:::

## The global execution context

When a script starts, before any of your lines run, the engine creates the global execution
context. It does this in two phases.

### Creation phase (the setup)

:::eli10 Reading the recipe before cooking
Before a chef starts cooking, they read the whole recipe and lay out every bowl they will need.
They don't fill the bowls yet; they just put them on the counter with labels. That is the
creation phase: JavaScript scans your code and makes a labelled slot for every variable and
function.
:::

During the creation phase the engine:

1. Creates the **global object** (`window` in browsers, `global` in Node, always reachable as
   `globalThis`).
2. Sets `this` to the global object (in scripts; in modules `this` is `undefined`).
3. Scans for declarations:
   - `var x` → creates a slot `x` and sets it to `undefined`.
   - `function f() {}` → creates a slot `f` and stores the **whole function** in it.
   - `let`/`const`/`class` → creates a slot but leaves it **uninitialized** (the TDZ).

### Execution phase (the doing)

Now the engine runs the code line by line, assigning values and calling functions.

```js
console.log(a);        // → undefined   (slot exists, value undefined)
console.log(greet());  // → "hi"        (whole function was stored)
// console.log(b);     // ReferenceError: Cannot access 'b' before initialization

var a = 10;
let b = 20;
function greet() { return "hi"; }

console.log(a, b);     // → 10 20
```

Here is a snapshot of the global context at the two moments:

```text
AFTER CREATION PHASE                    AFTER EXECUTION PHASE
+------------------------------+        +------------------------------+
| Global Execution Context     |        | Global Execution Context     |
|  this  -> globalThis         |        |  this  -> globalThis         |
|  a     : undefined   (var)   |        |  a     : 10                  |
|  greet : <function>          |        |  greet : <function>          |
|  b     : <uninitialized>     |        |  b     : 20                  |
|  outer : null                |        |  outer : null                |
+------------------------------+        +------------------------------+
```

:::warning Hoisting is not "moving code to the top"
People say declarations are "moved to the top". Nothing moves. The engine simply creates the
slots during the creation phase, before running a single line. Thinking of it as "two passes"
is more accurate and explains the TDZ: the `let` slot exists but is not initialized until the
line with `let` runs.
:::

## Function execution contexts

Every **call** creates a brand-new function execution context. Call the same function three
times and you get three separate contexts, each with its own local variables.

### Creation phase for a function

1. Create a new environment record for the function.
2. Bind the **parameters** to the passed arguments (missing ones become `undefined`).
3. Create the `arguments` object (only for non-arrow functions).
4. Hoist `var` declarations (as `undefined`) and function declarations (fully).
5. Create TDZ slots for `let`/`const`/`class`.
6. Decide the value of `this` (Chapter 3 covers the rules).
7. Set the **outer reference** to the environment where the function was **defined**.

### Execution phase for a function

Run the body line by line. When `return` is hit (or the body ends), the context is popped and the
return value is handed back to the caller.

```js
var x = 1;

function outer(a) {
  var y = 2;
  function inner(b) {
    var z = 3;
    return a + b + x + y + z;
  }
  return inner(4);
}

console.log(outer(5)); // → 15   (5 + 4 + 1 + 2 + 3)
```

```text
inner's context while running:
+------------------------------+
| inner EC                     |
|  b : 4                       |
|  z : 3                       |
|  outer ---------------------------+
+------------------------------+    |
                                    v
                    +------------------------------+
                    | outer EC                     |
                    |  a : 5                       |
                    |  y : 2                       |
                    |  inner : <function>          |
                    |  outer --------------------------+
                    +------------------------------+   |
                                                       v
                                       +------------------------------+
                                       | Global                       |
                                       |  x : 1, outer : <function>   |
                                       |  outer : null                |
                                       +------------------------------+
```

When `inner` looks for `x`, it checks its own record, then follows the outer pointer to
`outer`'s record, then to the global record, where it finds `x = 1`. That chain of records is
the **scope chain**.

## Lexical environment vs variable environment

:::eli10 Two drawers in the same desk
Each desk has two drawers. The old drawer (**variable environment**) is where `var` lives. The new
drawer (**lexical environment**) is where `let` and `const` live. The new drawer can be split
into small trays for each `{ block }`, so a `let` inside an `if` only lives in that tray.
The old drawer has no trays, which is why `var` ignores blocks.
:::

When a function starts, both point to the same environment record. The difference appears when
the engine enters a **block** (`{ ... }`, `if`, `for`, `try`):

- A new **lexical environment** is created for the block, holding its `let`/`const`/`class`.
  Its outer reference is the previous lexical environment.
- The **variable environment** does **not** change. `var` inside the block still goes into the
  function's variable environment.

```js
function demo() {
  var a = 1;
  let b = 2;
  if (true) {
    var a2 = 3;   // goes to the function's variable environment
    let b2 = 4;   // goes to a new block lexical environment
    console.log(a, b, a2, b2); // → 1 2 3 4
  }
  console.log(a2);  // → 3
  // console.log(b2); // ReferenceError: b2 is not defined
}
demo();
```

```text
While inside the if-block:

  Block Env { b2: 4 } --outer--> Function Env { a: 1, a2: 3, b: 2 } --outer--> Global
          ^
          |
   current LexicalEnvironment

  VariableEnvironment still points at Function Env.
```

## Environment records and the outer reference

An **environment record** is a table of name → value bindings. There are a few kinds:

| Record type | Created for | Holds |
|-------------|-------------|-------|
| Declarative | functions, blocks, `catch` | `let`, `const`, `class`, parameters, function-local `var` |
| Object | the global object part, `with` | Properties of an object, treated as variables |
| Global | the global scope | Combines an object record (`var`, function decls on `globalThis`) and a declarative record (top-level `let`/`const`) |
| Function | function calls | A declarative record that also tracks `this`, `super`, `new.target` |
| Module | ES modules | Top-level module bindings, including live import bindings |

The **outer reference** is set from where the code was **written**, not where it is called.
This is called **lexical scoping** (or static scoping).

```js
const name = "global";

function printName() {
  console.log(name);
}

function caller() {
  const name = "caller";
  printName();
}

caller(); // → "global"
```

`printName` was written at the top level, so its outer reference points to the global
environment. It does not matter that `caller` called it.

:::concept Why top-level `let` is not on `window`
The global environment record is split in two. `var` and function declarations at the top of a
classic script go into the **object record** (backed by `globalThis`), so `var x = 1` makes
`window.x === 1`. Top-level `let`/`const`/`class` go into the **declarative record**, which is
not backed by an object, so `let y = 2` does **not** create `window.y`.
:::

```js
// In a classic browser script (not a module):
var v = 1;
let l = 2;
console.log(window.v); // → 1
console.log(window.l); // → undefined
```

## The call stack

:::eli10 A stack of plates
Picture a stack of plates in a cafeteria. You can only put a plate on top and take a plate off
the top. Every time a function is called, a new plate (its execution context) goes on top. When
the function finishes, its plate is taken off. The plate on top is always the one being worked
on right now. That stack is the **call stack**.
:::

The call stack is a LIFO (last in, first out) structure that tracks which execution context is
running. JavaScript has **one** call stack per agent (per thread), which is why we say JS is
**single-threaded**: it can only do one thing at a time on that stack.

### Step-by-step trace

```js
function multiply(a, b) {
  return a * b;
}

function square(n) {
  return multiply(n, n);
}

function printSquare(n) {
  const result = square(n);
  console.log(result);
}

printSquare(4); // → 16
```

```text
Step 1        Step 2          Step 3           Step 4           Step 5
                                               +-----------+
                              +-----------+    | multiply  |
              +-----------+   | square    |    | square    |    +-----------+
              |printSquare|   |printSquare|    |printSquare|    |printSquare|
+--------+    +-----------+   +-----------+    +-----------+    +-----------+
| global |    | global    |   | global    |    | global    |    | global    |
+--------+    +-----------+   +-----------+    +-----------+    +-----------+

Step 6: multiply returned 16, square returns 16 -> popped
Step 7: console.log pushed, prints 16, popped
Step 8: printSquare popped. Only global remains.
```

```mermaid
sequenceDiagram
  participant G as "Global"
  participant P as "printSquare"
  participant S as "square"
  participant M as "multiply"
  G->>P: "call printSquare 4"
  P->>S: "call square 4"
  S->>M: "call multiply 4 4"
  M-->>S: "return 16"
  S-->>P: "return 16"
  P->>P: "console.log 16"
  P-->>G: "return undefined"
```

### Reading the stack in an error

The stack you see in an error message is the call stack at the moment the error was created.

```js
function a() { b(); }
function b() { c(); }
function c() { throw new Error("boom"); }
a();
```

```text
Uncaught Error: boom
    at c (app.js:3:22)
    at b (app.js:2:16)
    at a (app.js:1:16)
    at app.js:4:1
```

Read it from top (most recent) to bottom (oldest). The top line is where the error happened.

:::tip Use `console.trace()`
`console.trace("here")` prints the current call stack without throwing. It's handy to find out
"who called this function?" when debugging an unexpected re-render or an event firing twice.
:::

### The call stack and async code

The call stack only holds **synchronous** work. When you call `setTimeout`, `fetch` or `await`,
the callback is **not** placed on the stack right away. It waits in a queue and is pushed onto
the stack only when the stack is empty. Volume 3 covers the event loop in depth; for now remember:

```js
console.log("1");
setTimeout(() => console.log("2"), 0);
console.log("3");
// → 1
// → 3
// → 2   (pushed only after the stack is empty)
```

## Stack overflow and recursion depth

:::eli10 Too many plates
If you keep putting plates on the stack and never take any off, eventually the stack touches the
ceiling and falls over. When a function keeps calling itself forever, the call stack fills up and
JavaScript throws a **stack overflow** error.
:::

Each frame takes memory. Engines cap the stack size, so infinite or very deep recursion fails:

```js
function forever() {
  return forever();
}
forever();
// RangeError: Maximum call stack size exceeded
```

### How deep can you go?

The limit depends on the engine, the platform and the size of each frame (more locals → bigger
frame → fewer frames fit). You can measure it roughly:

```js
let depth = 0;
function dive() {
  depth++;
  dive();
}
try {
  dive();
} catch (e) {
  console.log(e instanceof RangeError, depth);
  // → true  ~10000 in Chrome/Node (varies by version and frame size)
}
```

:::warning Do not rely on a specific depth
Typical limits are on the order of ten thousand frames, but they change between Chrome, Firefox,
Safari, Node versions, and even between functions with different numbers of local variables.
Code that recurses over user data (deep JSON, long linked lists, huge trees) must not assume the
stack is big enough.
:::

### Tail calls

ES2015 specified **proper tail calls** (PTC): if a function's last action is `return f(...)`,
the engine may reuse the current frame. In practice **only Safari (JavaScriptCore) implements
it**. Chrome, Firefox and Node do not, so you cannot depend on tail calls to avoid overflow.

```js
// Tail-recursive form (still overflows in V8 for large n)
function sumTo(n, acc = 0) {
  if (n === 0) return acc;
  return sumTo(n - 1, acc + n);
}
console.log(sumTo(1000));    // → 500500
// sumTo(1e6);               // RangeError in Chrome/Node
```

### Fixes for deep recursion

**1. Convert to a loop.** Most recursion over a list or counter becomes a simple loop.

```js
function sumToLoop(n) {
  let acc = 0;
  for (let i = 1; i <= n; i++) acc += i;
  return acc;
}
console.log(sumToLoop(1e6)); // → 500000500000
```

**2. Use an explicit stack.** For trees and graphs, manage your own array instead of the call
stack. Arrays live on the heap and can grow far larger.

```js
function countNodes(root) {
  let count = 0;
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    count++;
    for (const child of node.children ?? []) stack.push(child);
  }
  return count;
}

const tree = { children: [{ children: [] }, { children: [{ children: [] }] }] };
console.log(countNodes(tree)); // → 4
```

**3. Trampolining.** Return a function ("thunk") instead of calling recursively; a loop keeps
calling until a non-function comes back. The stack never grows.

```js
function trampoline(fn) {
  return (...args) => {
    let result = fn(...args);
    while (typeof result === "function") result = result();
    return result;
  };
}

const sumT = trampoline(function sum(n, acc = 0) {
  if (n === 0) return acc;
  return () => sum(n - 1, acc + n);
});

console.log(sumT(1e6)); // → 500000500000
```

:::concept What lives on the stack vs the heap
Each frame stores small, fixed-size things: return address, references to the environment,
and (after optimisation) some local primitive values. Objects, arrays, closures and strings
live on the **heap**; the frame only holds a reference to them. When an inner function captures
variables (a closure), the engine moves those variables into a heap-allocated **context object**
so they can outlive the frame. Chapter 13 goes deeper on memory.
:::

## Putting it all together

Let's trace a slightly tricky program completely.

```js
var count = 0;

function makeAdder(step) {
  let total = 0;
  return function add() {
    total += step;
    count++;
    return total;
  };
}

const addTwo = makeAdder(2);
console.log(addTwo()); // → 2
console.log(addTwo()); // → 4
console.log(count);    // → 2
```

1. **Global creation:** `count = undefined`, `makeAdder = <fn>`, `addTwo = <uninitialized>`.
2. **Global execution:** `count = 0`. Call `makeAdder(2)`.
3. **makeAdder EC pushed:** `step = 2`, `total = <TDZ>` → `total = 0`. Creates `add`, whose
   outer reference = makeAdder's environment. Returns `add`. **makeAdder EC popped**, but its
   environment record survives because `add` still points to it.
4. `addTwo = add`.
5. **addTwo() EC pushed:** looks up `total` (found in makeAdder's environment), `step` (same),
   `count` (global). Returns 2. Popped.
6. Second call: same environment record, so `total` is now 4.

Step 3 is the heart of closures, the topic of the next chapter: **a popped context's environment
can stay alive if something still references it.**

```mermaid
flowchart LR
  A["addTwo function object"] -->|"outer reference"| B["makeAdder env: step 2, total 4"]
  B -->|"outer reference"| C["Global env: count 2, makeAdder, addTwo"]
  C -->|"outer reference"| D["null"]
```

## Practice

:::question Q1. What are the two phases of creating an execution context, and what happens in each?
**Answer:** In the **creation phase** the engine creates the environment records, binds
parameters, hoists `var` (as `undefined`) and function declarations (fully), creates TDZ slots
for `let`/`const`/`class`, sets `this`, and links the outer reference. In the **execution
phase** it runs the code line by line, assigning values and calling functions.
:::

:::question Q2. What does this print?
```js
console.log(typeof foo);
console.log(typeof bar);
var foo = function () {};
function bar() {}
```

**Answer:** `"undefined"` then `"function"`. `foo` is a `var`, so it is hoisted as `undefined`
(the function expression is only assigned during execution). `bar` is a function declaration,
so the whole function is stored during the creation phase.
:::

:::question Q3. What is the difference between the variable environment and the lexical environment?
**Answer:** Both start as the same record when a function begins. The **variable environment**
holds `var` bindings and never changes during the function. The **lexical environment** changes
as you enter blocks: each block gets a new record for its `let`/`const`/`class` with an outer
link to the previous one. That's why `var` is function-scoped and `let` is block-scoped.
:::

:::question Q4. What does this print, and why?
```js
let x = "outer";
function show() { console.log(x); }
function run() {
  let x = "inner";
  show();
}
run();
```

**Answer:** `"outer"`. Scope is lexical: `show`'s outer reference is the environment where it was
**defined** (global), not where it was called (`run`).
:::

:::question Q5. Why does a top-level `var` appear on `window` but a top-level `let` does not?
**Answer:** The global environment record has two parts. `var` and function declarations go into
the **object record**, backed by the global object. `let`/`const`/`class` go into the
**declarative record**, which is not an object, so they never become properties of `window`.
In ES modules neither leaks, because module code has its own module environment.
:::

:::question Q6. What does this print?
```js
function f() {
  console.log(a);
  if (false) { var a = 1; }
}
f();
```

**Answer:** `undefined`. `var` hoisting happens during the creation phase regardless of whether
the block runs, so `a` exists in the function's variable environment with value `undefined`.
:::

:::question Q7. Why can't you rely on tail calls to prevent stack overflow in JavaScript?
**Answer:** Proper tail calls are in the ES2015 spec, but only Safari's JavaScriptCore implements
them. V8 (Chrome, Node, Edge) and SpiderMonkey (Firefox) do not, so a tail-recursive function
still grows the stack. Use loops, an explicit stack, or a trampoline instead.
:::

:::question Q8. What does this print?
```js
function a() {
  console.log("a start");
  b();
  console.log("a end");
}
function b() {
  console.log("b");
  setTimeout(() => console.log("timeout"), 0);
}
a();
console.log("global end");
```

**Answer:**
```text
a start
b
a end
global end
timeout
```
The timeout callback only runs after the call stack is completely empty.
:::

:::exercise Flatten deeply nested arrays without recursion
Write `flattenDeep(arr)` that flattens arrays of any depth **without** recursion, so it works
even for arrays nested 100,000 levels deep.

**Solution**

```js
function flattenDeep(arr) {
  const stack = [...arr];
  const out = [];
  while (stack.length) {
    const item = stack.pop();
    if (Array.isArray(item)) {
      stack.push(...item); // push children back to be processed
    } else {
      out.push(item);
    }
  }
  return out.reverse(); // we processed from the end
}

console.log(flattenDeep([1, [2, [3, [4]], 5]])); // → [1, 2, 3, 4, 5]

// Build a 100k-deep array and test
let deep = [42];
for (let i = 0; i < 100000; i++) deep = [deep];
console.log(flattenDeep(deep)); // → [42]
```

Why it works: we use our own heap-allocated array as the stack, so the call stack never grows.
For very wide arrays `push(...item)` could hit argument limits; a loop that pushes one by one
avoids that.
:::

:::exercise Measure the maximum recursion depth
Write `maxDepth()` that returns how many frames your environment allows before a `RangeError`.

**Solution**

```js
function maxDepth() {
  let depth = 0;
  function go() {
    depth++;
    go();
  }
  try {
    go();
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
  }
  return depth;
}

console.log(maxDepth()); // → a number like 10473 (varies)
```

Why it works: each call increments `depth` before recursing; when the engine throws
`RangeError: Maximum call stack size exceeded`, we catch it and report how far we got.
:::

:::exercise Trampoline a mutual recursion
`isEven` and `isOdd` call each other. Make them work for `n = 1_000_000` using a trampoline.

**Solution**

```js
function trampoline(fn) {
  return (...args) => {
    let r = fn(...args);
    while (typeof r === "function") r = r();
    return r;
  };
}

function _isEven(n) { return n === 0 ? true : () => _isOdd(n - 1); }
function _isOdd(n)  { return n === 0 ? false : () => _isEven(n - 1); }

const isEven = trampoline(_isEven);
console.log(isEven(1_000_000)); // → true
console.log(isEven(7));         // → false
```

Why it works: each step returns a thunk instead of calling the next function, so the
trampoline's `while` loop drives the computation with a constant stack depth.
:::

:::remember
- Every piece of JS runs inside an **execution context**: global, function (one per call), or eval.
- Each context is built in two phases: **creation** (make slots, hoist, set `this`, link outer)
  then **execution** (run lines).
- `var` lives in the **variable environment**; `let`/`const` live in **lexical environments**
  that are created per block.
- Scope is a chain of **environment records** joined by **outer references**, fixed where code
  is **written** (lexical scope).
- The **call stack** is LIFO; the top frame is what's running now. Async callbacks wait until it
  is empty.
- Deep recursion causes `RangeError: Maximum call stack size exceeded`; fix with loops, an
  explicit stack, or trampolines. Don't count on tail-call optimisation outside Safari.
- An environment can outlive its frame if a function still references it: that is a closure.
:::
