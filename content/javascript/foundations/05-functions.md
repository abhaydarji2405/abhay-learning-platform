# Functions

:::goals
- Write functions as declarations, expressions and arrow functions
- Explain the real differences between them: hoisting, `this`, `arguments` and `new`
- Use parameters, default values, rest parameters and the `arguments` object
- Treat functions as values: store them, pass them, return them
- Write callbacks and simple higher-order functions
- Know what an IIFE is and why it was so popular
- Tell pure functions from impure ones
- Write recursive functions with a clear base case, and know their limits
:::

## What Is a Function?

:::eli10 A function is a recipe
A recipe has a **name** ("Pancakes"), a list of **ingredients** you bring (flour, eggs,
milk) and **steps**. At the end you get a **result** (pancakes!). You write the recipe once
and can cook it as many times as you like, with different ingredients each time.
In code, the ingredients are **parameters**, the steps are the **body**, and the result is
the **return value**.
:::

```js
function makePancakes(eggs, cupsOfFlour) {   // parameters
  const count = eggs * 4 + cupsOfFlour * 2;  // body
  return `${count} pancakes`;                // return value
}

console.log(makePancakes(2, 1));  // arguments 2 and 1 → "10 pancakes"
console.log(makePancakes(3, 2));  // → "16 pancakes"
```

- **Parameters** are the names in the definition (`eggs`, `cupsOfFlour`).
- **Arguments** are the actual values passed in a call (`2`, `1`).

## Three Ways to Create a Function

### 1. Function declaration

```js
function greet(name) {
  return `Hello, ${name}`;
}
```

### 2. Function expression

A function created inside an expression, usually assigned to a variable.

```js
const greet = function (name) {
  return `Hello, ${name}`;
};

// Named function expression: the name is visible only inside the function
const factorial = function fact(n) {
  return n <= 1 ? 1 : n * fact(n - 1);
};
```

### 3. Arrow function (ES2015)

```js
const greet = (name) => `Hello, ${name}`;       // implicit return

const add = (a, b) => {
  const sum = a + b;
  return sum;                                    // block body needs return
};

const double = n => n * 2;                       // one param: parens optional
const getConfig = () => ({ theme: "dark" });     // return an object: wrap in ()
```

:::warning Returning an object from an arrow
`() => { theme: "dark" }` returns `undefined`! The braces are read as a **block** and
`theme:` as a label. Wrap the object in parentheses: `() => ({ theme: "dark" })`.
:::

## The Real Differences

:::eli10 Same job, different personalities
All three kinds of function can do the same work, but they have different
"personalities". Declarations are **early birds** (ready before the code reaches them).
Arrow functions are **borrowers**: they don't have their own `this`; they borrow it from
where they were written. Regular functions decide `this` based on **who called them**.
:::

| Feature | Declaration | Expression | Arrow |
|---------|-------------|------------|-------|
| Hoisted (callable before its line) | yes | no | no |
| Own `this` | yes (set by the call) | yes | no, lexical |
| Own `arguments` | yes | yes | no |
| Can be called with `new` | yes | yes | no, `TypeError` |
| Has `prototype` property | yes | yes | no |
| Good for object methods | yes | yes | usually no |
| Good for callbacks | ok | ok | yes |

### Hoisting

```js
console.log(square(4));   // → 16  (declarations are fully hoisted)
function square(n) {
  return n * n;
}

console.log(cube(2));     // → ReferenceError: Cannot access 'cube' before initialization
const cube = (n) => n ** 3;
```

### `this`

A full chapter on `this` comes in Volume 2. Here is the key difference:

```js
const counter = {
  count: 0,
  incrementRegular() {
    setTimeout(function () {
      // regular function: `this` is decided by how setTimeout calls it
      // → not `counter` (undefined in strict mode, or the global object)
      console.log(this === counter); // → false
    }, 0);
  },
  incrementArrow() {
    setTimeout(() => {
      // arrow: borrows `this` from incrementArrow → counter
      this.count++;
      console.log(this.count);       // → 1
    }, 0);
  },
};
counter.incrementRegular();
counter.incrementArrow();
```

:::warning Don't use arrows as object methods
```js
const user = {
  name: "Ria",
  sayHi: () => `Hi, ${this?.name}`,  // `this` is NOT user
  sayHello() { return `Hello, ${this.name}`; },
};
console.log(user.sayHi());    // → "Hi, undefined"
console.log(user.sayHello()); // → "Hello, Ria"
```
The arrow takes `this` from where the object literal was written, not from the object.
At the top of an ES module that `this` is `undefined` (without the `?.` above you'd get a
`TypeError`); in an old classic script it's `window`. Either way, it is never `user`.
:::

### `arguments` and `new`

```js
function regular() {
  return arguments.length;
}
console.log(regular(1, 2, 3)); // → 3

const arrow = () => arguments.length;
// In a module: ReferenceError: arguments is not defined
// (arrows have no own `arguments`; they'd see an outer function's)

function Person(name) { this.name = name; }
const p = new Person("Om");       // works
const Arrow = (name) => {};
// new Arrow("x");                // → TypeError: Arrow is not a constructor
```

:::tip Which to use?
- **Arrow functions** for callbacks and short helpers (`map`, `filter`, event handlers in
  React components, promise chains). Their lexical `this` avoids a whole class of bugs.
- **Method shorthand** (`sayHello() {}`) for object and class methods.
- **Function declarations** for top-level named functions: hoisting lets you put the main
  logic at the top of the file and helpers below.
:::

## Parameters

### Missing and extra arguments

JavaScript never complains about the number of arguments.

```js
function info(name, age) {
  return `${name} is ${age}`;
}
console.log(info("Tara"));           // → "Tara is undefined" (missing → undefined)
console.log(info("Tara", 10, "x"));  // → "Tara is 10" (extra ignored)
console.log(info.length);            // → 2 (number of declared params)
```

### Default parameters

```js
function createUser(name = "Guest", role = "viewer") {
  return { name, role };
}
console.log(createUser());               // → { name: "Guest", role: "viewer" }
console.log(createUser("Neel"));         // → { name: "Neel", role: "viewer" }
console.log(createUser(undefined, "admin")); // → { name: "Guest", role: "admin" }
console.log(createUser(null));           // → { name: null, role: "viewer" }
```

:::concept How defaults really work
- A default is used **only when the argument is `undefined`** (missing or explicitly
  `undefined`). `null`, `0` and `""` are kept.
- Defaults are evaluated **at call time**, every call. `function f(list = []) {}` gets a
  fresh array each call (unlike Python's shared default).
- Later parameters can use earlier ones: `function f(a, b = a * 2) {}`.
- Parameters have their own scope and TDZ: `function f(a = b, b = 1) {}` throws if `a` is
  not passed, because `b` isn't initialised yet.
- `fn.length` counts only the parameters **before** the first default or rest parameter:
  `function f(a, b = 1, c) {}` has `length === 1`.
:::

```js
function makeId(prefix = "id", time = Date.now()) {
  return `${prefix}-${time}`;   // Date.now() runs on every call
}

function required(name) {
  throw new Error(`Missing parameter: ${name}`);
}
function connect(url = required("url")) {
  return `Connecting to ${url}`;
}
connect(); // → Error: Missing parameter: url
```

### Rest parameters

`...name` collects the remaining arguments into a **real array**.

```js
function sum(...numbers) {
  return numbers.reduce((total, n) => total + n, 0);
}
console.log(sum(1, 2, 3, 4)); // → 10
console.log(sum());           // → 0

function log(level, ...messages) {
  console.log(`[${level}]`, messages.join(" "));
}
log("INFO", "Server", "started", "on", 3000); // → [INFO] Server started on 3000
```

The rest parameter must be **last**, and there can be only one.

### The `arguments` object (legacy)

Before rest parameters, every regular function had `arguments`: an **array-like** object
(it has `length` and indexes but no array methods).

```js
function oldSum() {
  let total = 0;
  for (let i = 0; i < arguments.length; i++) total += arguments[i];
  return total;
}
console.log(oldSum(1, 2, 3)); // → 6

function toArray() {
  return Array.from(arguments); // or [...arguments]
}
console.log(toArray("a", "b")); // → ["a", "b"]
```

:::warning Prefer rest over `arguments`
`arguments` isn't a real array, doesn't exist in arrows, and in sloppy mode is "linked"
to the parameters (changing one changes the other). Rest parameters are clearer and work
everywhere.
:::

## Return Values

```js
function divide(a, b) {
  if (b === 0) return null;   // early return
  return a / b;
}

function noReturn() {
  const x = 1;
}
console.log(noReturn());      // → undefined (every function returns something)

// Return several values: use an object or array
function minMax(nums) {
  return { min: Math.min(...nums), max: Math.max(...nums) };
}
const { min, max } = minMax([4, 9, 1]);
console.log(min, max);        // → 1 9
```

## Functions Are Values (First-Class Functions)

:::eli10 Functions are just another toy in the toy box
In JavaScript, a function is a value like a number or a string. You can put it in a
variable, keep it in a list, hand it to a friend (pass it to another function), or get one
back as a present (return it). Languages that allow this have **first-class functions**.
:::

```js
// Store in a variable
const shout = (s) => s.toUpperCase() + "!";

// Store in an array or object
const steps = [(x) => x + 1, (x) => x * 2];
const tools = { shout, whisper: (s) => s.toLowerCase() };

// Pass to another function
function apply(fn, value) {
  return fn(value);
}
console.log(apply(shout, "hey"));   // → "HEY!"

// Return from a function
function multiplier(factor) {
  return (n) => n * factor;
}
const triple = multiplier(3);
console.log(triple(5));             // → 15

// Run a list of functions in order
console.log(steps.reduce((acc, fn) => fn(acc), 5)); // → (5 + 1) * 2 = 12
```

:::warning `fn` vs `fn()`
`fn` is the function itself. `fn()` **calls** it and gives you the result. A very common
React bug: `onClick={handleClick()}` calls the handler during render. You want
`onClick={handleClick}` or `onClick={() => handleClick(id)}`.
:::

## Callbacks

A **callback** is a function you pass to another function so it can "call you back"
later or for each item.

```js
// Synchronous callback: called right away, for each item
[1, 2, 3].forEach((n) => console.log(n * 10)); // → 10, 20, 30

// Asynchronous callback: called later
setTimeout(() => console.log("1 second later"), 1000);

// Event callback
// button.addEventListener("click", () => console.log("clicked"));

// Your own function that accepts a callback
function fetchUser(id, onDone) {
  const user = { id, name: "Dev" };   // pretend this came from a server
  onDone(user);
}
fetchUser(7, (user) => console.log(`Got ${user.name}`)); // → Got Dev
```

:::note Callback hell
Nesting many async callbacks ("do A, then inside do B, then inside do C") creates a
pyramid that's hard to read and handle errors in. Promises and `async`/`await` (Volume 3)
were invented to solve this.
:::

## Higher-Order Functions

A **higher-order function (HOF)** either takes a function as an argument, returns a
function, or both. `map`, `filter`, `reduce`, `setTimeout` and `addEventListener` are all
HOFs.

```js
// Takes a function
function repeat(times, action) {
  for (let i = 0; i < times; i++) action(i);
}
repeat(3, (i) => console.log(`Round ${i}`));

// Returns a function: a reusable "logger" factory
function withLogging(fn) {
  return function (...args) {
    console.log(`Calling ${fn.name} with`, args);
    const result = fn(...args);
    console.log(`Result:`, result);
    return result;
  };
}

const add = (a, b) => a + b;
const loggedAdd = withLogging(add);
loggedAdd(2, 3);
// → Calling add with [2, 3]
// → Result: 5
```

:::concept HOFs are the root of many patterns
Wrapping a function to add behaviour (logging, caching, retrying, debouncing, checking
permissions) is called **decoration**. The same idea powers React's higher-order
components, Redux middleware (`store => next => action => ...`) and Express middleware.
Closures (Volume 2) explain how the returned function "remembers" `fn`.
:::

## IIFE: Immediately Invoked Function Expression

:::eli10 A one-time-use room
An IIFE is like building a small private room, doing some work inside it, and leaving
immediately. Anything you set up in the room stays in the room. It doesn't mess up the
rest of the house.
:::

```js
(function () {
  const secret = "only in here";
  console.log("Runs immediately");
})();

console.log(typeof secret); // → "undefined"  (didn't leak)

// Arrow version, with a return value
const config = (() => {
  const env = "production";
  return { env, debug: env !== "production" };
})();
console.log(config); // → { env: "production", debug: false }
```

The first parentheses turn the function into an **expression** (a statement starting with
`function` would be a declaration, which can't be called immediately). The final `()`
calls it.

:::note Why IIFEs were everywhere
Before ES modules (2015) and `let`/`const`, `var` was function-scoped and every script
shared one global scope. IIFEs were the only way to create private variables and avoid
name clashes, the basis of the "module pattern" used by jQuery-era libraries. Today,
modules and block scope cover most of these cases. IIFEs are still handy for running
`async` code at the top level of a non-module script:
`(async () => { await init(); })();`
:::

:::warning Missing semicolon before an IIFE
```js
const a = 1
(function () {})()
// Parsed as: const a = 1(function () {})() → TypeError: 1 is not a function
```
If you write without semicolons, start the IIFE line with `;`.
:::

## Pure vs Impure Functions

:::eli10 A calculator vs a diary
A **pure** function is like a calculator: press `2 + 3` and you get `5`, every single
time, and the calculator doesn't change anything else in the room. An **impure** function
is like writing in a diary: it changes something outside itself, or its answer depends on
something that can change (like today's date).
:::

A function is **pure** if:

1. Same inputs → always the same output.
2. No **side effects**: it doesn't change anything outside itself (no mutation of
   arguments or globals, no network, no DOM, no logging, no random, no current time).

```js
// Pure
const addTax = (price, rate) => price * (1 + rate);

// Impure: depends on outside state
let taxRate = 0.18;
const addTaxImpure = (price) => price * (1 + taxRate);

// Impure: mutates its argument
function addItem(cart, item) {
  cart.push(item);       // side effect on the caller's array
  return cart;
}

// Pure version
const addItemPure = (cart, item) => [...cart, item];

// Impure: random and time
const rollDice = () => Math.floor(Math.random() * 6) + 1;
const stamp = () => new Date().toISOString();
```

:::tip Why purity matters
Pure functions are easy to **test** (no setup, no mocks), easy to **reason about**, safe
to **cache** (memoise) and safe to run in any order. React expects components and
reducers to be pure; Redux **requires** reducers to be pure. Real apps need side effects,
so keep them at the edges (event handlers, effects, thunks) and keep the core logic pure.
:::

## Recursion

:::eli10 Russian nesting dolls
Open a nesting doll, and there's a smaller doll inside. Open that, another smaller doll.
You keep going until you reach the tiny solid doll that doesn't open: that's the
**base case**. A **recursive** function solves a problem by calling itself on a smaller
version of the problem, until it reaches a case so small the answer is obvious.
:::

Every recursive function needs:

1. A **base case** that returns without recursing.
2. A **recursive case** that moves **closer** to the base case.

```js
function countdown(n) {
  if (n === 0) {              // base case
    console.log("Lift off!");
    return;
  }
  console.log(n);
  countdown(n - 1);           // smaller problem
}
countdown(3); // → 3, 2, 1, Lift off!

function factorial(n) {
  if (n <= 1) return 1;       // base case
  return n * factorial(n - 1);
}
console.log(factorial(5));    // → 120
```

```text
factorial(4)
= 4 * factorial(3)
      = 3 * factorial(2)
            = 2 * factorial(1)
                  = 1            ← base case
            = 2 * 1 = 2
      = 3 * 2 = 6
= 4 * 6 = 24
```

Recursion shines on **tree-shaped** data: nested comments, folder structures, menus, the
DOM, JSON.

```js
const folder = {
  name: "root",
  children: [
    { name: "a.txt" },
    { name: "src", children: [{ name: "index.js" }, { name: "app.js" }] },
  ],
};

function countFiles(node) {
  if (!node.children) return 1;                  // a file
  return node.children.reduce((sum, child) => sum + countFiles(child), 0);
}
console.log(countFiles(folder)); // → 3
```

:::concept The call stack and stack overflow
Each call adds a **frame** to the call stack. Deep recursion can run out of stack space:

```js
function forever(n) { return forever(n + 1); }
forever(0); // → RangeError: Maximum call stack size exceeded
```

The limit is engine-dependent (often around 10,000 frames). The spec includes **proper
tail calls** (ES2015), which would let `return f(x)` reuse a frame, but only Safari
implements them, so don't rely on that. For very deep data, convert recursion to a loop
with your own stack:

```js
function countFilesIterative(root) {
  let count = 0;
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (!node.children) count++;
    else stack.push(...node.children);
  }
  return count;
}
```
:::

:::warning Naive recursion can be exponentially slow
```js
const fib = (n) => (n < 2 ? n : fib(n - 1) + fib(n - 2));
fib(40); // takes seconds: ~330 million calls
```
The same sub-problems are recomputed again and again. Cache results (memoisation) or use
a loop.
:::

## Practice

:::question Q1. What's the difference between a function declaration and a function expression?
**Answer:** A declaration (`function name() {}` as a statement) is hoisted completely, so
it can be called before its line. An expression creates the function as part of an
expression (`const f = function () {}`), so it exists only after that line runs; with
`const`/`let` an early call hits the TDZ. Expressions can be anonymous, passed inline, or
invoked immediately (IIFE).
:::

:::question Q2. Give four differences between arrow functions and regular functions.
**Answer:** Arrow functions (1) have no own `this` (they use the surrounding `this`),
(2) have no own `arguments`, (3) can't be used with `new` and have no `prototype`, and
(4) have a concise body with implicit return. Also, `call`/`apply`/`bind` can't change an
arrow's `this`.
:::

:::question Q3. What does this print?
```js
function f(a, b = 2, ...rest) {
  return [a, b, rest, f.length];
}
console.log(f(1));
console.log(f(1, undefined, 3, 4));
console.log(f(1, null));
```
**Answer:** `[1, 2, [], 1]`, `[1, 2, [3, 4], 1]` and `[1, null, [], 1]`. Defaults apply
only for `undefined`; `null` is kept. `f.length` counts parameters before the first
default or rest, so it's `1`.
:::

:::question Q4. What is a higher-order function? Give examples.
**Answer:** A function that takes a function as an argument and/or returns a function.
Built-in examples: `map`, `filter`, `reduce`, `setTimeout`, `addEventListener`,
`Promise.then`. Custom examples: `debounce(fn, ms)`, `memoize(fn)`, React HOCs, Redux
middleware.
:::

:::question Q5. Is this function pure? Why?
```js
function addToCart(cart, item) {
  cart.items.push(item);
  return cart;
}
```
**Answer:** No. It mutates its argument (`cart.items.push`), which is a side effect
visible to the caller. A pure version returns a new object:
`({ ...cart, items: [...cart.items, item] })`.
:::

:::question Q6. Why does `() => { name: "A" }` return `undefined`?
**Answer:** The `{` after `=>` starts a block body, not an object literal. Inside the
block, `name:` is parsed as a statement label and `"A"` as an expression statement. There
is no `return`, so it returns `undefined`. Use `() => ({ name: "A" })`.
:::

:::question Q7. What are the two required parts of a recursive function?
**Answer:** A **base case** that returns a result without recursing, and a **recursive
case** that calls the function on a smaller input that moves towards the base case.
Missing or unreachable base cases cause infinite recursion and a `RangeError: Maximum call
stack size exceeded`.
:::

:::question Q8. What does this print?
```js
const obj = {
  name: "box",
  regular: function () { return this.name; },
  arrow: () => typeof this,
};
console.log(obj.regular(), obj.arrow());
```
**Answer:** In an ES module: `"box"` and `"undefined"`. The regular method gets
`this = obj` from the call `obj.regular()`. The arrow uses the `this` of the surrounding
scope, which is `undefined` at the top level of a module. (In a CommonJS file the top
level `this` is `module.exports`, so the arrow would report `"object"`.)
:::

:::exercise Write `once(fn)`
Create `once(fn)` that returns a new function which runs `fn` only the first time it's
called. Later calls return the first result without running `fn` again.

**Solution**

```js
function once(fn) {
  let called = false;
  let result;
  return function (...args) {
    if (!called) {
      called = true;
      result = fn.apply(this, args);
    }
    return result;
  };
}

const init = once(() => {
  console.log("Initialising...");
  return 42;
});
console.log(init()); // → Initialising... then 42
console.log(init()); // → 42 (no log)
```

Why it works: the returned function remembers `called` and `result` through a closure.
Using a regular function and `fn.apply(this, args)` keeps `this` and all arguments
working if `once` wraps a method.
:::

:::exercise Flatten a nested array recursively
Write `flatten(arr)` that flattens any depth of nesting without using `Array.prototype.flat`.

**Solution**

```js
function flatten(arr) {
  const out = [];
  for (const item of arr) {
    if (Array.isArray(item)) {
      out.push(...flatten(item)); // recursive case
    } else {
      out.push(item);             // base case: a plain value
    }
  }
  return out;
}

console.log(flatten([1, [2, [3, [4]], 5]])); // → [1, 2, 3, 4, 5]
```

Why it works: each nested array is a smaller version of the same problem. Plain values
end the recursion. (Built-in equivalent: `arr.flat(Infinity)`.)
:::

:::exercise Build a `pipe` function
Write `pipe(...fns)` that returns a function which passes its input through each function
from left to right.

**Solution**

```js
const pipe = (...fns) => (input) => fns.reduce((acc, fn) => fn(acc), input);

const trim = (s) => s.trim();
const lower = (s) => s.toLowerCase();
const slug = (s) => s.replace(/\s+/g, "-");

const toSlug = pipe(trim, lower, slug);
console.log(toSlug("  Hello World From JS  ")); // → "hello-world-from-js"
```

Why it works: `pipe` is a higher-order function that both takes functions (rest
parameter) and returns a function. `reduce` feeds each result into the next function.
`compose` is the same idea from right to left (`reduceRight`).
:::

:::remember
- Declarations are hoisted; expressions and arrows exist only after their line runs.
- Arrow functions have no own `this`, `arguments` or `prototype` and can't be used with `new`.
- Defaults apply only when an argument is `undefined`, and are evaluated on every call.
- Rest parameters give a real array; prefer them over the legacy `arguments` object.
- Functions are first-class values: store them, pass them as callbacks, return them.
- Higher-order functions take or return functions; they power `map`, middleware and decorators.
- Pure functions (same input → same output, no side effects) are easy to test and are required for Redux reducers.
- Recursion needs a base case and must move towards it; very deep recursion can overflow the stack.
:::
