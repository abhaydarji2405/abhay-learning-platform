# How JavaScript Runs

:::goals
- Explain what JavaScript is and where it runs (browsers, servers, phones, even watches)
- Describe what a JavaScript engine does, from source text to fast machine code
- Understand the JIT pipeline: parse → AST → bytecode → optimised code → deoptimisation
- Know the difference between the browser and Node.js as "homes" for JavaScript
- Run your own code three ways: the DevTools console, the `node` command and a `<script>` tag
- Get a first feel for the "single thread" idea that the async volume builds on
- Turn on strict mode and know exactly what it changes
:::

## What JavaScript Is

:::eli10 JavaScript is the "doing" language of the web
Think of a web page like a house. **HTML** is the walls and rooms (the structure). **CSS** is
the paint, carpets and furniture (the look). **JavaScript** is the electricity: it makes the
lights switch on, the doorbell ring and the garage door open when you press a button.
Without JavaScript, a page just sits there. With it, the page can *do* things.
:::

JavaScript (JS) is a **high-level, dynamically typed, garbage-collected, multi-paradigm**
programming language. Let's unpack each word:

| Word | Meaning in plain terms |
|------|------------------------|
| High-level | You don't manage memory addresses or CPU registers yourself |
| Dynamically typed | A variable can hold a number now and a string later; types are checked while running |
| Garbage-collected | Memory you stop using is cleaned up for you automatically |
| Multi-paradigm | You can write in procedural, object-oriented or functional style |
| Single-threaded | One piece of your JS runs at a time on the main thread (more below) |

The official name of the language standard is **ECMAScript**. A committee called **TC39**
adds features each year. "ES2015" (also called ES6) was the big modern update that gave us
`let`, `const`, arrow functions, classes, modules and promises. Since then there has been a
new version every year: ES2016, ES2017 ... ES2025.

```js
// A tiny taste of JavaScript
const name = "Asha";
const items = [3, 5, 8];
const total = items.reduce((sum, n) => sum + n, 0);

console.log(`Hi ${name}, your total is ${total}`);
// → Hi Asha, your total is 16
```

:::note JavaScript is not Java
The names are similar only because of 1995 marketing. Brendan Eich created JavaScript at
Netscape in about ten days. Java and JavaScript are as related as "car" and "carpet".
:::

## The Engine: The Translator Inside Your Browser

:::eli10 The engine is a super-fast translator
Your computer's processor only understands tiny number-instructions (machine code). You write
JavaScript, which is more like English. The **engine** is a translator that reads your
JavaScript and turns it into instructions the processor can follow. A really clever
translator also notices which sentences you say over and over and prepares a faster,
pre-translated version of them.
:::

Every place that runs JavaScript ships an engine:

| Engine | Used by |
|--------|---------|
| **V8** | Chrome, Edge, Opera, Node.js, Deno |
| **SpiderMonkey** | Firefox |
| **JavaScriptCore** (JSC) | Safari, Bun |
| Hermes | React Native (optimised for mobile start-up) |

All of them implement the same ECMAScript specification, so your code behaves the same.
They compete on **speed** and **memory use**.

### The pipeline: from text to fast machine code

Modern engines use **JIT (Just-In-Time) compilation**. They do not fully compile everything
before running (like C), and they do not only interpret line by line (like old JS engines).
They do both, and they upgrade "hot" code while the program runs.

```mermaid
flowchart LR
  A["Source code text"] --> B["Parser"]
  B --> C["AST - Abstract Syntax Tree"]
  C --> D["Ignition interpreter - bytecode"]
  D -->|"runs and collects type feedback"| E["Profiler"]
  E -->|"hot function"| F["Optimising compiler - TurboFan"]
  F --> G["Fast machine code"]
  G -->|"assumption broken"| D
```

Step by step, using V8's names:

1. **Parsing.** The engine reads your text and turns it into tokens (`const`, `name`, `=`,
   `"Asha"`), then into an **AST**, a tree that describes the program's structure. Syntax
   errors are found here, *before any code runs*.
2. **Bytecode.** The **Ignition** interpreter turns the AST into compact bytecode and starts
   running it straight away. Start-up is fast because nothing expensive has happened yet.
3. **Profiling.** While running, the engine records *type feedback*: "this function was
   called 10,000 times and `a` and `b` were always small integers".
4. **Optimising.** Hot functions are sent to an optimising compiler (V8 has **Sparkplug**
   as a quick baseline compiler, **Maglev** as a mid-tier compiler and **TurboFan** as the top
   tier). It produces machine code that *assumes* the types it saw.
5. **Deoptimising.** If an assumption breaks (suddenly `a` is a string), the engine throws
   the optimised code away and falls back to bytecode. This is called a **deopt**.

```js
function add(a, b) {
  return a + b;
}

// Called many times with numbers → V8 optimises "add" for numbers
for (let i = 0; i < 100_000; i++) add(i, 1);

// Now called with strings → the "numbers only" assumption breaks → deopt
add("a", "b"); // → "ab"  (still correct, just slower for a moment)
```

:::concept Hidden classes and inline caches
Objects in JS look like flexible dictionaries, but V8 secretly gives every object a
**hidden class** (also called a *shape* or *map*) that describes its layout: "property `x`
at slot 0, property `y` at slot 1". Objects created the same way share a hidden class.

When code reads `point.x`, V8 stores an **inline cache**: "last time, the object had shape
S1 and `x` was at slot 0". Next time, if the shape matches, the lookup is one memory read.

Practical rules that follow from this:

- Create objects with the **same properties in the same order** (constructors and object
  literals do this naturally).
- Avoid adding properties later or using `delete` on hot objects; it changes the shape.
- Keep a function's arguments the same types. A function that sees one shape is
  *monomorphic* (fastest); 2–4 shapes is *polymorphic*; more is *megamorphic* (slow path).
:::

:::warning Don't micro-optimise for the engine first
Write clear code. Engines are excellent at optimising normal, readable code. Only change
code "for V8" after a profiler shows that the function is actually hot.
:::

### Memory: stack, heap and garbage collection

Engines keep two main memory areas:

- The **call stack**: a small, fast, ordered area that tracks which function is running and
  its local values.
- The **heap**: a large, unordered area where objects, arrays and functions live.

The **garbage collector (GC)** finds heap objects that nothing can reach any more and frees
them. V8 uses a *generational* collector: most objects die young, so a fast "minor GC"
(Scavenger) cleans the young generation often, and a slower "major GC" (Mark-Compact) cleans
the old generation rarely. Much of this work runs on helper threads so your page stays
smooth.

```js
function makeUser() {
  const user = { name: "Ravi" }; // object created on the heap
  return user.name;
}
makeUser();
// After the call, nothing references { name: "Ravi" } → it can be collected.
```

## Where JavaScript Lives: Browser vs Node.js

:::eli10 Same language, different houses
JavaScript is like a person who can live in different houses. In the **browser house**
there is a window, a screen and a mouse, so JS can change what you see. In the **Node.js
house** there is a filing cabinet and a phone line, so JS can read files and answer network
calls. The person (the language) is the same; the tools in each house are different.
:::

The language itself (variables, functions, arrays, promises) is identical. What differs is
the set of **host APIs** that the environment adds on top.

| Feature | Browser | Node.js |
|---------|---------|---------|
| Engine | V8 / SpiderMonkey / JSC | V8 |
| Global object | `window` (also `self`) | `global` |
| Universal global | `globalThis` | `globalThis` |
| Page access | `document`, DOM, CSS | none |
| Files | only via user pickers | `fs` module |
| Network | `fetch`, WebSocket | `fetch` (Node 18+), `http`, `net` |
| Modules | ES modules (`<script type="module">`) | ES modules and CommonJS |
| Timers | `setTimeout`, `requestAnimationFrame` | `setTimeout`, `setImmediate` |

```js
// Works in both: part of the language or shared web-standard APIs
console.log(typeof globalThis);  // → "object"
console.log(typeof setTimeout);  // → "function"

// Only in a browser
// document.querySelector("h1").textContent = "Hello";

// Only in Node.js
// import { readFile } from "node:fs/promises";
```

:::concept The runtime = engine + host APIs + event loop
The engine only knows ECMAScript: it has no idea what a "click", a "file" or a "timer" is.
A **runtime** (the browser, Node.js, Deno, Bun) wraps the engine and provides:

1. **Host APIs** (DOM, `fetch`, `fs`, timers).
2. A **task queue** where finished background work waits.
3. An **event loop** that moves waiting callbacks onto the call stack when it is empty.

Node.js uses the **libuv** library for its event loop and thread pool. Browsers have their
own implementation defined by the HTML specification.
:::

## Running Your Code

### 1. The browser console

Open any page, press **F12** (or **Cmd+Option+J** on Mac / **Ctrl+Shift+J** on Windows) and
pick the **Console** tab. Type JavaScript and press Enter.

```js
2 + 2
// → 4
document.title
// → "the page's title"
```

:::tip Console shortcuts
- `$0` is the element currently selected in the Elements panel.
- `$_` is the result of the last expression.
- Press Shift+Enter for a new line without running.
- Top-level `await` works in the console: `await fetch("/api").then(r => r.json())`.
:::

### 2. Node.js in a terminal

Install Node.js (the LTS version), then:

```bash
node --version       # check it is installed
node                 # opens the interactive REPL; type .exit to leave
node hello.js        # run a file
node --watch app.js  # re-run automatically when the file changes (Node 18.11+)
```

```js
// hello.js
const hour = new Date().getHours();
console.log(hour < 12 ? "Good morning" : "Good afternoon");
```

### 3. A `<script>` tag in an HTML page

```html
<!doctype html>
<html>
  <head>
    <title>My first page</title>
    <!-- type="module" is deferred automatically and runs in strict mode -->
    <script type="module" src="./main.js"></script>
  </head>
  <body>
    <button id="btn">Click me</button>
  </body>
</html>
```

```js
// main.js
const btn = document.querySelector("#btn");
btn.addEventListener("click", () => {
  btn.textContent = "Clicked!";
});
```

:::concept Script loading: blocking, async, defer, module
A plain `<script src>` in the `<head>` **stops HTML parsing** until the file downloads and
runs. That is why old tutorials put scripts at the end of `<body>`. Modern options:

| Attribute | Downloads | Runs | Order kept? |
|-----------|-----------|------|-------------|
| none | blocks parsing | immediately | yes |
| `async` | in parallel | as soon as ready | no |
| `defer` | in parallel | after HTML is parsed | yes |
| `type="module"` | in parallel | like `defer` | yes |

Use `defer` or `type="module"` for app code. Use `async` for independent scripts like
analytics.
:::

## The Single Thread Idea (A Preview)

:::eli10 One cook in the kitchen
Imagine a restaurant with only **one cook**. The cook can only chop one onion at a time.
But the cook is smart: when the soup needs 20 minutes to boil, the cook doesn't stand and
stare at the pot. They set a **timer** and start chopping something else. When the timer
rings, they come back to the soup. JavaScript is that one cook. Timers, network requests
and file reads are the "pots on the stove" handled by the kitchen (the runtime).
:::

JavaScript runs your code on **one main thread** with **one call stack**. Only one function
runs at a time, and it runs **to completion** before anything else starts.

```js
console.log("1: order taken");

setTimeout(() => {
  console.log("3: soup is ready");
}, 0);

console.log("2: chopping onions");
```

```text
1: order taken
2: chopping onions
3: soup is ready
```

Even with a delay of `0`, the timer callback waits until the current code finishes and the
call stack is empty. The **event loop** then picks it up.

```mermaid
flowchart LR
  A["Call stack - runs your code"] -->|"setTimeout, fetch"| B["Runtime APIs"]
  B -->|"done, callback queued"| C["Task queue"]
  C -->|"event loop: stack empty?"| A
```

:::warning Long code freezes the page
Because there is one thread, a long-running loop blocks everything: clicks, scrolling and
painting all wait. A loop that runs for 3 seconds makes the page feel frozen for 3 seconds.

```js
const start = Date.now();
while (Date.now() - start < 3000) {} // page is frozen for 3 s
```

Split heavy work into chunks, move it to a **Web Worker**, or do it on the server.
:::

:::note More in the async volume
Microtasks vs macrotasks, promises, `async`/`await` and the exact event-loop order are
covered in depth in *JavaScript Volume 3*. For now, remember: one thread, run to completion,
callbacks wait in a queue.
:::

## Strict Mode

:::eli10 Strict mode is the "no sloppy work" rule
Early JavaScript was very forgiving. If you made a typo in a variable name, it quietly
created a brand-new global variable instead of telling you. **Strict mode** is like a
teacher who says, "No guessing. If something is wrong, tell me loudly." It turns silent
mistakes into real errors.
:::

Turn it on by putting the string `"use strict";` at the top of a file or function:

```js
"use strict";

function setTotal() {
  totl = 100; // typo for "total"
}

setTotal();
// → ReferenceError: totl is not defined
// Without strict mode, this silently created window.totl = 100
```

What strict mode changes:

| Sloppy mode | Strict mode |
|-------------|-------------|
| Assigning to an undeclared variable creates a global | `ReferenceError` |
| `this` in a plain function call is the global object | `this` is `undefined` |
| Writing to a read-only property fails silently | `TypeError` |
| Deleting an undeletable property fails silently | `TypeError` |
| Duplicate parameter names are allowed | `SyntaxError` |
| `with` statement allowed | `SyntaxError` |
| Octal literal `010` allowed | `SyntaxError` (use `0o10`) |
| `arguments` tracks parameter changes | `arguments` is a separate copy |
| `eval` can create variables in the outer scope | `eval` has its own scope |

```js
"use strict";

function whoAmI() {
  return this;
}
console.log(whoAmI()); // → undefined   (sloppy mode: the global object)

const frozen = Object.freeze({ a: 1 });
frozen.a = 2;          // → TypeError: Cannot assign to read only property 'a'
```

:::tip You are probably already in strict mode
**ES modules** (`import`/`export`, `<script type="module">`, `.mjs` files) and the body of
every **class** are automatically strict. Most modern toolchains (Vite, Next.js, TypeScript
output) produce modules, so strict mode is on by default. You only need `"use strict"` in old
classic scripts or CommonJS files.
:::

:::warning "use strict" must be first
The directive only works as the **first statement** of a script or function. Anything
before it (except comments) makes it a plain, ignored string. Also, you cannot use
`"use strict"` inside a function that has default, rest or destructured parameters: that is
a `SyntaxError`.
:::

## A Quick Tour of Statements and Expressions

Before the next chapters, two words you will see everywhere:

- An **expression** produces a value: `2 + 3`, `name`, `isReady ? "yes" : "no"`, `fn()`.
- A **statement** performs an action: `let x = 5;`, `if (...) {}`, `for (...) {}`, `return x;`.

```js
const result = 2 + 3;        // "2 + 3" is an expression, the whole line is a statement
console.log(result > 4);     // "result > 4" is an expression → true
```

:::concept Automatic Semicolon Insertion (ASI)
JavaScript inserts missing semicolons in some places. This usually helps, but one rule
causes a famous bug: a line break right after `return` ends the statement.

```js
function getUser() {
  return
  {
    name: "Mia"
  };
}
console.log(getUser()); // → undefined  (ASI made it "return;")
```

Keep the opening brace on the same line as `return`. Whether you write semicolons or not,
use a formatter (Prettier) so the style is consistent and ASI traps are caught.
:::

## Practice

:::question Q1. What is the difference between JavaScript and ECMAScript?
**Answer:** ECMAScript is the **specification** (the rulebook) maintained by TC39.
JavaScript is the most popular **implementation** of that specification, plus the host APIs
a runtime adds. `Array.prototype.map` is ECMAScript; `document.querySelector` and `fetch`
come from the host (browser) and are not part of ECMAScript.
:::

:::question Q2. Is JavaScript interpreted or compiled?
**Answer:** Both. Modern engines use **JIT compilation**: source is parsed into an AST,
turned into bytecode that an interpreter runs immediately, and hot functions are compiled
into optimised machine code based on observed types. If those type assumptions break, the
engine deoptimises back to bytecode. So "interpreted" describes the start, "compiled"
describes hot paths.
:::

:::question Q3. What is a deoptimisation and how can code cause one?
**Answer:** The optimising compiler generates machine code that assumes certain types and
object shapes. When a call breaks that assumption (a number function suddenly gets a
string, or an object with a different hidden class arrives), the engine discards the
optimised code and returns to the bytecode interpreter. Mixing types in hot functions,
adding properties in different orders, and using `delete` on hot objects can all cause
deopts.
:::

:::question Q4. What does this print, and why?
```js
console.log("A");
setTimeout(() => console.log("B"), 0);
console.log("C");
```
**Answer:** `A`, `C`, `B`. The timer callback is placed in the task queue by the runtime.
The event loop can only run it after the current script finishes and the call stack is
empty, so `C` prints first even though the delay is `0`.
:::

:::question Q5. Name three things strict mode changes.
**Answer:** (1) Assigning to an undeclared variable throws `ReferenceError` instead of
creating a global. (2) `this` inside a plain function call is `undefined`, not the global
object. (3) Silent failures (writing to read-only properties, deleting non-deletable ones)
become `TypeError`s. Also: duplicate parameters and `with` are syntax errors.
:::

:::question Q6. Why is `document` undefined in Node.js but `setTimeout` works in both?
**Answer:** Neither is part of ECMAScript. Both are **host APIs**. Browsers provide the
DOM (`document`) because they render pages. Node.js has no page, so no DOM. Timers are
useful in both environments, so both runtimes provide `setTimeout` (with slightly different
internals: Node's returns a `Timeout` object, browsers return a number).
:::

:::question Q7. What does this function return?
```js
function config() {
  return
    { debug: true };
}
console.log(config());
```
**Answer:** `undefined`. Automatic Semicolon Insertion places a semicolon right after
`return` because a line break follows it. The object literal below is never reached
(it is parsed as an unreachable block). Keep the `{` on the same line as `return`.
:::

:::question Q8. What is the difference between `defer` and `async` on a script tag?
**Answer:** Both download in parallel without blocking HTML parsing. `async` runs the
script as soon as it arrives, in any order, possibly before the HTML is fully parsed.
`defer` waits until parsing is finished and then runs scripts **in document order**.
Module scripts behave like `defer` by default.
:::

:::exercise Detect your environment
Write a function `getEnvironment()` that returns `"browser"`, `"node"` or `"unknown"`
without throwing an error in any environment.

**Solution**

```js
function getEnvironment() {
  if (typeof window !== "undefined" && typeof window.document !== "undefined") {
    return "browser";
  }
  if (
    typeof process !== "undefined" &&
    process.versions != null &&
    process.versions.node != null
  ) {
    return "node";
  }
  return "unknown";
}

console.log(getEnvironment()); // → "node" when run with `node`
```

Why it works: `typeof` is the only operator that does **not** throw for an undeclared
identifier; it returns `"undefined"`. Writing `if (window)` in Node.js would throw a
`ReferenceError`.
:::

:::exercise Measure a blocking loop
Write code that logs `"tick"` with `setTimeout(..., 0)`, then runs a loop that blocks for
about 500 ms, then logs how long the timer actually waited.

**Solution**

```js
const scheduled = performance.now();

setTimeout(() => {
  const waited = Math.round(performance.now() - scheduled);
  console.log(`tick after ${waited} ms`);
}, 0);

const start = performance.now();
while (performance.now() - start < 500) {
  // busy-wait: the single thread is occupied
}
console.log("loop done");
```

```text
loop done
tick after 500 ms   (roughly)
```

Why it works: the timer becomes ready almost immediately, but the event loop cannot run
its callback until the synchronous loop releases the thread. This shows why heavy
synchronous work delays every callback.
:::

:::exercise Spot the strict-mode errors
Add `"use strict";` to the top of this file. Which lines now throw, and why?

```js
function sum(a, a) { return a + a; }
count = 0;
const settings = Object.freeze({ theme: "dark" });
settings.theme = "light";
```

**Solution**

- Line 1: `SyntaxError: Duplicate parameter name not allowed in this context`. Because it
  is a syntax error, the whole file fails to parse and **nothing** runs.
- If you fix line 1, line 2 throws `ReferenceError: count is not defined`.
- If you fix line 2 (`let count = 0;`), line 4 throws `TypeError: Cannot assign to read
  only property 'theme'`.

```js
"use strict";
function sum(a, b) { return a + b; }
let count = 0;
const settings = Object.freeze({ theme: "dark" });
const next = { ...settings, theme: "light" }; // make a new object instead
```

Why it matters: strict mode moves bugs from "silently wrong data" to "loud error at the
exact line", which is much easier to debug.
:::

:::remember
- JavaScript is a high-level, dynamically typed, garbage-collected language; ECMAScript is its specification, updated every year by TC39.
- An engine (V8, SpiderMonkey, JavaScriptCore) parses code into an AST, runs bytecode, and JIT-compiles hot functions into optimised machine code.
- Optimised code relies on type feedback and hidden classes; breaking those assumptions causes a deopt. Consistent object shapes and argument types help.
- A runtime = engine + host APIs + event loop. Browsers add the DOM; Node.js adds files, processes and networking.
- JavaScript runs one piece of code at a time on one thread; callbacks wait in a queue until the stack is empty.
- Long synchronous work freezes the page; chunk it or move it to a worker.
- Strict mode turns silent mistakes into errors. Modules and classes are strict automatically.
- Use `defer` or `type="module"` for app scripts so HTML parsing isn't blocked.
:::
