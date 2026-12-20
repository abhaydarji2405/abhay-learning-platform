# Errors & Debugging

:::goals
- Recognise the built-in error types and what usually causes each one
- Throw errors and handle them with `try`/`catch`/`finally`
- Predict exactly how `finally` behaves, including when it overrides a `return`
- Create custom error classes and chain errors with `error.cause`
- Get a preview of how errors behave in async code
- Write defensive code that fails early and clearly
- Debug like a pro with DevTools: breakpoints, the `debugger` statement and the full console toolbox
:::

## What Is an Error?

:::eli10 The smoke alarm
An error is like a **smoke alarm**. When something goes wrong, it makes a loud noise so
you notice. If nobody listens, the whole house (your program) stops. `try`/`catch` is
like a grown-up who hears the alarm, checks what's wrong and decides what to do, so
everything else can keep going.
:::

When JavaScript hits a problem it can't continue from, it **throws** an error object.
The error travels up the call stack looking for a `catch`. If it finds none, it becomes
an **uncaught error**: the current script stops and the message appears in the console.

```js
console.log("start");
const user = null;
console.log(user.name);   // throws TypeError
console.log("end");       // never runs
```

```text
start
Uncaught TypeError: Cannot read properties of null (reading 'name')
    at <anonymous>:3:18
```

Every error object has:

| Property | Meaning |
|----------|---------|
| `name` | the error type, e.g. `"TypeError"` |
| `message` | a human description |
| `stack` | where it happened (non-standard but universal) |
| `cause` | the underlying error, if one was given (ES2022) |

## Built-in Error Types

| Type | Thrown when | Typical example |
|------|-------------|-----------------|
| `SyntaxError` | code (or JSON) can't be parsed | `JSON.parse("{bad")`, a missing `)` |
| `ReferenceError` | a name doesn't exist or is in the TDZ | `undefinedFn()`, using `let` too early |
| `TypeError` | a value is the wrong type for an operation | `null.x`, calling a non-function, writing to a frozen object (strict) |
| `RangeError` | a number is outside its allowed range | `new Array(-1)`, `(1).toFixed(101)`, stack overflow |
| `URIError` | URI functions get bad input | `decodeURIComponent("%")` |
| `EvalError` | legacy, not thrown by modern engines | |
| `AggregateError` | several errors at once | `Promise.any` when all promises reject |

```js
try { null.x; } catch (e) { console.log(e.name); }            // → TypeError
try { undefinedFn(); } catch (e) { console.log(e.name); }     // → ReferenceError
try { new Array(-1); } catch (e) { console.log(e.name); }     // → RangeError
try { JSON.parse("{bad"); } catch (e) { console.log(e.name); } // → SyntaxError
```

:::note Syntax errors in your own code can't be caught
A `SyntaxError` in the file itself happens during **parsing**, before any code runs, so a
`try`/`catch` in the same file never gets a chance. Only syntax errors produced at runtime
(like `JSON.parse` or `new Function("...")`) can be caught.
:::

## Throwing Errors

Use `throw` to signal a problem yourself.

```js
function withdraw(balance, amount) {
  if (typeof amount !== "number" || Number.isNaN(amount)) {
    throw new TypeError("Amount must be a number");
  }
  if (amount <= 0) {
    throw new RangeError("Amount must be positive");
  }
  if (amount > balance) {
    throw new Error("Insufficient funds");
  }
  return balance - amount;
}

console.log(withdraw(100, 30)); // → 70
withdraw(100, 500);             // → Uncaught Error: Insufficient funds
```

:::warning Always throw `Error` objects
JavaScript lets you `throw` anything: `throw "oops"` or `throw 404`. Don't. Strings and
numbers have no `stack`, no `name`, and break code that expects `error.message`. Always
throw an `Error` (or a subclass).

```js
try {
  throw "a string";
} catch (e) {
  console.log(e.message); // → undefined
  console.log(e instanceof Error); // → false
}
```
:::

## `try`, `catch`, `finally`

:::eli10 Try, catch the ball, then clean up
- **try**: "Let me try this tricky thing."
- **catch**: "If it goes wrong, I'll catch the problem and deal with it."
- **finally**: "Whatever happens, good or bad, I'll tidy up afterwards."
:::

```js
function parseSettings(text) {
  try {
    const settings = JSON.parse(text);
    console.log("Parsed!");
    return settings;
  } catch (error) {
    console.log(`Bad settings: ${error.message}`);
    return { theme: "light" };            // fall back to defaults
  } finally {
    console.log("Done parsing");          // always runs
  }
}

parseSettings('{"theme":"dark"}');
// → Parsed!
// → Done parsing

parseSettings("not json");
// → Bad settings: Unexpected token 'o', "not json" is not valid JSON
// → Done parsing
```

```mermaid
flowchart TD
  A["try block runs"] -->|"no error"| C["finally runs"]
  A -->|"error thrown"| B["catch block runs"]
  B --> C
  C --> D["continue, or return / rethrow"]
```

### Optional catch binding

If you don't need the error object (ES2019):

```js
function isValidJson(text) {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}
console.log(isValidJson("{}"), isValidJson("{")); // → true false
```

### Catch only what you can handle

`catch` catches **everything** thrown inside `try`, including your own typos. Check the
error type and **rethrow** what you don't expect.

```js
try {
  const data = JSON.parse(input);
  procesData(data);              // typo! ReferenceError
} catch (error) {
  if (error instanceof SyntaxError) {
    console.log("Invalid JSON, using defaults");
  } else {
    throw error;                 // not ours to handle: let it bubble up
  }
}
```

:::warning Never swallow errors silently
`catch (e) {}` with an empty body hides bugs forever. At minimum, log the error. If you
deliberately ignore an error, write a comment explaining why.
:::

### Keep `try` blocks small

```js
// Too broad: which line failed?
try {
  const user = getUser();
  const order = buildOrder(user);
  sendEmail(user, order);
  updateUI(order);
} catch (e) { /* ... */ }

// Focused: handle the risky operation where it happens
const user = getUser();
const order = buildOrder(user);
try {
  sendEmail(user, order);
} catch (error) {
  console.warn("Email failed, order still saved", error);
}
updateUI(order);
```

## How `finally` Really Behaves

`finally` runs **no matter how** the `try`/`catch` ends: normal completion, `return`,
`break`, `continue` or a thrown error.

```js
function test() {
  try {
    return "from try";
  } finally {
    console.log("finally still runs");
  }
}
console.log(test());
// → finally still runs
// → from try
```

### `finally` can override a `return`

:::concept Completion records
Internally, each block finishes with a **completion record**: "normal", "return value",
"throw error", "break" or "continue". When `finally` completes normally, the `try`/`catch`
completion is kept. But if `finally` itself **returns** or **throws**, its completion
**replaces** the earlier one: the original return value or error is discarded.
:::

```js
function a() {
  try {
    return "try";
  } finally {
    return "finally";       // overrides!
  }
}
console.log(a()); // → "finally"

function b() {
  try {
    throw new Error("boom");
  } finally {
    return "swallowed";     // the error disappears!
  }
}
console.log(b()); // → "swallowed"

function c() {
  let x = 1;
  try {
    return x;               // return value (1) is captured now
  } finally {
    x = 2;                  // changing x doesn't change the captured value
  }
}
console.log(c()); // → 1
```

:::warning Don't `return` or `throw` from `finally`
Returning from `finally` silently hides errors and overrides results. ESLint's
`no-unsafe-finally` rule flags it. Use `finally` only for cleanup: closing connections,
hiding spinners, releasing locks, resetting flags.
:::

```js
// Classic UI pattern
async function save() {
  setLoading(true);
  try {
    await api.save(form);
    showToast("Saved");
  } catch (error) {
    showToast(`Save failed: ${error.message}`);
  } finally {
    setLoading(false);      // spinner hides on success AND failure
  }
}
```

## Custom Error Classes

:::eli10 Different alarm sounds
A house can have different alarms: a smoke alarm, a burglar alarm, a flood alarm. Each
sound tells you exactly what's wrong and what to do. **Custom errors** are different
alarm sounds for your app: `ValidationError`, `NotFoundError`, `NetworkError`.
:::

```js
class AppError extends Error {
  constructor(message, options) {
    super(message, options);       // passes message and { cause } to Error
    this.name = this.constructor.name;
  }
}

class ValidationError extends AppError {
  constructor(field, message, options) {
    super(message, options);
    this.field = field;
  }
}

class NotFoundError extends AppError {
  constructor(resource, id) {
    super(`${resource} with id ${id} was not found`);
    this.resource = resource;
    this.id = id;
    this.status = 404;
  }
}

function validateEmail(email) {
  if (!email.includes("@")) {
    throw new ValidationError("email", "Email must contain @");
  }
}

try {
  validateEmail("bad-email");
} catch (error) {
  if (error instanceof ValidationError) {
    console.log(`${error.name} on ${error.field}: ${error.message}`);
    // → ValidationError on email: Email must contain @
  } else {
    throw error;
  }
}
```

:::tip Why custom errors help
- `instanceof` checks let you handle each kind differently (show a form message for
  `ValidationError`, a 404 page for `NotFoundError`, a retry button for `NetworkError`).
- Extra fields (`field`, `status`, `code`) carry structured data, so you don't parse
  message strings.
- `this.name = this.constructor.name` makes logs and stack traces show the right name.
:::

## Chaining Errors with `cause`

When you catch a low-level error and throw a higher-level one, keep the original as the
**cause** (ES2022). Nothing is lost for debugging.

```js
async function loadProfile(id) {
  try {
    const response = await fetch(`/api/users/${id}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch (error) {
    throw new Error(`Could not load profile ${id}`, { cause: error });
  }
}

try {
  await loadProfile(42);
} catch (error) {
  console.log(error.message);       // → Could not load profile 42
  console.log(error.cause.message); // → HTTP 500  (or the network error)
}
```

Modern DevTools and Node.js print the whole chain of causes in the stack output.

## Errors in Async Code (Preview)

:::eli10 The alarm rings after you've left the room
A `try`/`catch` only listens while you're standing in the room. If you set a timer that
goes off later, you've already left, so your `try`/`catch` can't hear it. With
`async`/`await`, you **wait in the room** until the timer finishes, so you hear the
alarm.
:::

```js
// try/catch does NOT catch errors thrown later in a callback
try {
  setTimeout(() => {
    throw new Error("Too late!");   // uncaught: the try has already finished
  }, 0);
} catch (e) {
  console.log("never runs");
}

// Promises: handle with .catch or await inside try/catch
fetch("/bad-url")
  .then((r) => r.json())
  .catch((error) => console.log("Caught:", error.message));

async function load() {
  try {
    const r = await fetch("/bad-url");   // await makes the rejection throw here
    return await r.json();
  } catch (error) {
    console.log("Caught:", error.message);
  }
}
```

:::warning Unhandled rejections
A rejected promise with no handler triggers an `unhandledrejection` event in browsers and,
by default since Node 15, **crashes** the Node.js process. Always `await` promises inside
`try`/`catch`, or attach `.catch()`. Volume 3 covers async error handling in depth.
:::

### Global safety nets

```js
// Browser: last-resort logging (send to your monitoring tool)
window.addEventListener("error", (event) => {
  console.error("Uncaught:", event.error);
});
window.addEventListener("unhandledrejection", (event) => {
  console.error("Unhandled promise rejection:", event.reason);
});

// Node.js
process.on("uncaughtException", (err) => { /* log, then exit */ });
process.on("unhandledRejection", (reason) => { /* log */ });
```

These are for **reporting**, not recovery. In React, **error boundaries** catch rendering
errors in a component tree (covered in the React volumes).

## Defensive Coding

:::eli10 Check the ladder before you climb
A careful builder checks that the ladder is steady **before** climbing, instead of
finding out halfway up. Defensive code checks inputs and assumptions early, so problems
show up at the bottom of the ladder, with a clear message, not as a confusing crash later.
:::

### Fail fast with clear messages

```js
function createInvoice({ customerId, items } = {}) {
  if (!customerId) {
    throw new ValidationError("customerId", "customerId is required");
  }
  if (!Array.isArray(items) || items.length === 0) {
    throw new ValidationError("items", "items must be a non-empty array");
  }
  // From here on, the data is known to be valid
  return { customerId, total: items.reduce((s, i) => s + i.price * i.qty, 0) };
}
```

### Assertions

```js
function assert(condition, message) {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
}

function average(nums) {
  assert(Array.isArray(nums), "nums must be an array");
  assert(nums.length > 0, "nums must not be empty");
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}
```

### Handle the "impossible" case

```js
function statusColor(status) {
  switch (status) {
    case "success": return "green";
    case "warning": return "orange";
    case "error":   return "red";
    default:
      throw new Error(`Unhandled status: ${status}`); // surfaces new statuses early
  }
}
```

### Return result objects for expected failures

Not every failure should be an exception. For **expected** outcomes (invalid user input,
"not found"), returning a result is often clearer:

```js
function parseAge(input) {
  const age = Number(input);
  if (!Number.isInteger(age) || age < 0 || age > 150) {
    return { ok: false, error: "Please enter a valid age" };
  }
  return { ok: true, value: age };
}

const result = parseAge("abc");
if (!result.ok) console.log(result.error); // → Please enter a valid age
```

:::tip Exceptions vs results
Use **exceptions** for things that shouldn't happen in normal operation (bugs, broken
invariants, unavailable services). Use **result values** for outcomes the caller is
expected to handle as part of normal flow (form validation, optional lookups). And
validate data at the **boundaries** (user input, API responses, storage) so the core of
your app can trust its data. Libraries like Zod do this declaratively.
:::

## Debugging with DevTools

:::eli10 Being a detective
Debugging is detective work. The **console** is your notebook where you write clues.
**Breakpoints** let you freeze time at any moment and look around the crime scene: what
is every variable holding right now? Then you step forward one line at a time to see
exactly where things go wrong.
:::

### The `console` toolbox

```js
console.log("plain message", { a: 1 });
console.info("informational");
console.warn("warning: shown in yellow");
console.error("error: shown in red, with a stack trace");
console.debug("verbose: hidden unless 'Verbose' level is enabled");

// Tables for arrays of objects
console.table([
  { name: "Ana", score: 91 },
  { name: "Ben", score: 78 },
]);

// Groups for nested output
console.group("Checkout");
console.log("validating cart");
console.log("charging card");
console.groupEnd();
console.groupCollapsed("Details (collapsed by default)");
console.log("hidden until expanded");
console.groupEnd();

// Timing
console.time("sort");
[...Array(100_000).keys()].sort((a, b) => b - a);
console.timeEnd("sort");          // → sort: 12.3 ms (varies)
console.timeLog("label");         // log an intermediate time for a running timer

// Counting
function render() { console.count("render"); }
render(); render();               // → render: 1, render: 2
console.countReset("render");

// Stack trace: who called this?
function deep() { console.trace("how did we get here?"); }
deep();

// Assert: logs only when the condition is false
console.assert(1 === 2, "math is broken"); // → Assertion failed: math is broken

// Inspect an object's properties (useful for DOM elements)
console.dir(document.body);

// Styled output
console.log("%cBig blue text", "color: royalblue; font-size: 16px");
```

:::warning `console.log` of objects is live in DevTools
In browser DevTools, a logged object is shown **by reference**. When you expand it later,
you may see its **current** values, not the values at log time. To capture a snapshot,
log a copy: `console.log(structuredClone(obj))` or `console.log(JSON.stringify(obj))`.
:::

### Breakpoints

In Chrome DevTools, open **Sources** (Firefox: **Debugger**), find your file
(Cmd/Ctrl+P), and click a line number to set a breakpoint. When execution reaches that
line, it pauses.

| Breakpoint type | Use it when |
|-----------------|-------------|
| Line breakpoint | you know roughly where the bug is |
| Conditional breakpoint | pause only when `userId === 42` (right-click line number) |
| Logpoint | log a message without editing code (right-click → Add logpoint) |
| DOM breakpoint | pause when an element changes (Elements panel → Break on) |
| XHR/fetch breakpoint | pause when a request URL contains some text |
| Event listener breakpoint | pause on any `click`, `keydown`, etc. |
| Exception breakpoint | "Pause on uncaught/caught exceptions" |

While paused, you can:

- **Hover** over variables to see their values.
- Check the **Scope** panel (local, closure, global variables).
- Check the **Call Stack** panel (how you got here) and click a frame to jump to it.
- Add **Watch** expressions that update as you step.
- Type in the **Console**: it runs in the paused scope.

Stepping controls:

| Button | Shortcut (Chrome) | Does |
|--------|-------------------|------|
| Resume | F8 | run until the next breakpoint |
| Step over | F10 | run the current line, don't enter functions |
| Step into | F11 | enter the function called on this line |
| Step out | Shift+F11 | finish the current function and return to the caller |
| Step | F9 | step to the next statement, including into async code |

### The `debugger` statement

```js
function calculateTotal(items) {
  let total = 0;
  for (const item of items) {
    debugger;               // pauses here when DevTools is open
    total += item.price * item.qty;
  }
  return total;
}
```

If DevTools is closed, `debugger` does nothing. Remove it before committing (ESLint's
`no-debugger` rule helps).

:::tip A debugging routine that works
1. **Reproduce** the bug reliably. Write down the exact steps.
2. **Read the error**: the message and the top of the stack trace usually point to the
   exact line.
3. **Form a guess**, then **test it** with a breakpoint or a log, rather than changing
   code randomly.
4. **Narrow it down**: comment out halves, use `git bisect` for regressions.
5. **Fix the cause**, not the symptom, and add a test so it stays fixed.
6. For production bugs, rely on **source maps** and error monitoring (e.g., Sentry) to see
   original file names and line numbers.
:::

:::concept Source maps
Production code is bundled and minified: `a.js:1:48213` is useless. A **source map**
(`.map` file) maps each position in the generated code back to the original file, line
and column. DevTools loads it automatically when the bundle ends with a
`//# sourceMappingURL=...` comment, so breakpoints and stack traces show your real
source. Teams often upload source maps privately to their monitoring service instead of
serving them publicly.
:::

## Practice

:::question Q1. Name the main built-in error types and a cause for each.
**Answer:** `SyntaxError` (unparsable code or `JSON.parse` input), `ReferenceError`
(undeclared name or TDZ access), `TypeError` (wrong type: reading a property of `null`,
calling a non-function, assigning to a `const` or frozen property in strict mode),
`RangeError` (invalid length, `toFixed(101)`, stack overflow), `URIError` (bad
`decodeURIComponent` input), `AggregateError` (multiple errors, e.g. from `Promise.any`).
:::

:::question Q2. What does this print?
```js
function f() {
  try {
    console.log("A");
    return "B";
  } catch {
    return "C";
  } finally {
    console.log("D");
  }
}
console.log(f());
```
**Answer:** `A`, `D`, `B`. The `try` logs A and prepares to return `"B"`; `finally` runs
before the function actually returns, logging D; then `"B"` is returned and logged.
:::

:::question Q3. What does this print?
```js
function g() {
  try {
    throw new Error("x");
  } catch (e) {
    return "catch";
  } finally {
    return "finally";
  }
}
console.log(g());
```
**Answer:** `finally`. A `return` in `finally` replaces the completion of the `catch`
block. This is why returning from `finally` is considered dangerous.
:::

:::question Q4. Why should you throw `Error` objects instead of strings?
**Answer:** `Error` objects carry a `stack` trace, a `name` and a `message`, work with
`instanceof` checks, support `cause`, and are what monitoring tools and other code expect.
A thrown string has none of that, so `error.message` is `undefined` and you lose the
location of the problem.
:::

:::question Q5. Why doesn't this `catch` run?
```js
try {
  setTimeout(() => { throw new Error("late"); }, 100);
} catch (e) {
  console.log("caught");
}
```
**Answer:** The `try` block finishes immediately after scheduling the timer. The callback
runs 100 ms later on a fresh call stack, when the `try`/`catch` is no longer active, so
the error is uncaught. Put the `try`/`catch` inside the callback, or use promises with
`await` inside `try`.
:::

:::question Q6. What is `error.cause` for?
**Answer:** It links a higher-level error to the lower-level error that caused it:
`throw new Error("Could not save order", { cause: originalError })`. You keep a
meaningful message for the caller without losing the original details for debugging.
DevTools and Node print the cause chain.
:::

:::question Q7. Name five `console` methods besides `log` and what they're for.
**Answer:** `console.table` (arrays/objects as a table), `console.group`/`groupEnd`
(nested, collapsible output), `console.time`/`timeEnd` (measure duration),
`console.trace` (print the call stack), `console.count` (count calls by label),
`console.assert` (log only when a condition fails), `console.dir` (inspect properties),
`console.warn`/`error` (levels with styling and stacks).
:::

:::question Q8. What's the difference between a breakpoint and a logpoint?
**Answer:** A breakpoint **pauses** execution so you can inspect scope, the call stack
and step through code. A logpoint **doesn't pause**: it prints a message (which can
include expressions) to the console every time the line runs, like a temporary
`console.log` you don't have to add to the code.
:::

:::exercise Retry with custom errors
Write `retry(fn, attempts)` that calls `fn` (a synchronous function) up to `attempts`
times. If every attempt fails, throw a `RetryError` that includes the number of attempts
and the last error as its `cause`.

**Solution**

```js
class RetryError extends Error {
  constructor(attempts, options) {
    super(`Failed after ${attempts} attempts`, options);
    this.name = "RetryError";
    this.attempts = attempts;
  }
}

function retry(fn, attempts = 3) {
  let lastError;
  for (let i = 1; i <= attempts; i++) {
    try {
      return fn(i);
    } catch (error) {
      lastError = error;
      console.warn(`Attempt ${i} failed: ${error.message}`);
    }
  }
  throw new RetryError(attempts, { cause: lastError });
}

// Succeeds on the 3rd try
const value = retry((attempt) => {
  if (attempt < 3) throw new Error("flaky");
  return "ok";
});
console.log(value); // → "ok" (after two warnings)

try {
  retry(() => { throw new Error("always down"); }, 2);
} catch (e) {
  console.log(e.name, e.attempts, e.cause.message);
  // → RetryError 2 always down
}
```

Why it works: each failure is caught and remembered; a success returns immediately (the
`return` inside `try` exits the loop). Only when all attempts fail do we throw a single,
descriptive error that keeps the original as `cause`.
:::

:::exercise Safe JSON parse with typed errors
Write `safeParse(text, validate)` that returns `{ ok: true, data }` or
`{ ok: false, error }`. It should report invalid JSON and also data that fails the
`validate` function, without ever throwing.

**Solution**

```js
function safeParse(text, validate = () => true) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    return { ok: false, error: new Error("Invalid JSON", { cause: error }) };
  }
  if (!validate(data)) {
    return { ok: false, error: new Error("JSON did not match the expected shape") };
  }
  return { ok: true, data };
}

const isUser = (d) => typeof d?.name === "string" && Number.isInteger(d?.age);

console.log(safeParse('{"name":"Ana","age":30}', isUser));
// → { ok: true, data: { name: "Ana", age: 30 } }
console.log(safeParse("{oops", isUser).error.message);
// → "Invalid JSON"
console.log(safeParse('{"name":"Ana"}', isUser).error.message);
// → "JSON did not match the expected shape"
```

Why it works: only the risky call (`JSON.parse`) is inside `try`, and only its expected
error type is converted into a result. The caller handles all outcomes with a simple
`if (!result.ok)` check.
:::

:::exercise Find the bug with the debugger
This function should return the average rating of reviews with at least 10 characters
of text, but it returns `NaN` for some inputs. Use reasoning (or a breakpoint inside the
`reduce`) to find and fix both bugs.

```js
function averageRating(reviews) {
  const valid = reviews.filter((r) => r.text.length > 10);
  const total = valid.reduce((sum, r) => sum + r.rating);
  return total / valid.length;
}
console.log(averageRating([
  { text: "Great product!", rating: 5 },
  { text: "Bad", rating: 1 },
  { text: "Works as expected", rating: 4 },
]));
```

**Solution**

Bug 1: `reduce` has no initial value, so the first accumulator is the whole first
**object**, and `object + number` produces a string like `"[object Object]4"`, which then
divides to `NaN`. Bug 2: `> 10` excludes texts of exactly 10 characters ("at least 10"
means `>= 10`). Also guard against an empty list (division by zero gives `NaN`) and
missing `text`.

```js
function averageRating(reviews) {
  const valid = reviews.filter((r) => (r.text?.length ?? 0) >= 10);
  if (valid.length === 0) return 0;
  const total = valid.reduce((sum, r) => sum + r.rating, 0);
  return total / valid.length;
}

console.log(averageRating([
  { text: "Great product!", rating: 5 },
  { text: "Bad", rating: 1 },
  { text: "Works as expected", rating: 4 },
])); // → 4.5
```

Why it works: a breakpoint inside the `reduce` callback shows `sum` is an object on the
first call, which reveals bug 1 instantly. Reading the requirement carefully reveals
bug 2. Guards handle the edge cases.
:::

:::remember
- Errors are objects with `name`, `message`, `stack` and optional `cause`; always throw `Error` instances.
- Know the built-in types: `SyntaxError`, `ReferenceError`, `TypeError`, `RangeError`, `URIError`, `AggregateError`.
- `finally` always runs; a `return` or `throw` inside it overrides the `try`/`catch` result, so keep it for cleanup only.
- Catch only what you can handle, rethrow the rest, and never swallow errors silently.
- Extend `Error` for custom types with extra fields, and chain errors with `{ cause }`.
- `try`/`catch` can't catch errors from callbacks that run later; use `await` inside `try` or `.catch()`.
- Fail fast at boundaries with clear messages; use result objects for expected failures.
- Use DevTools breakpoints, conditional breakpoints, logpoints, `debugger` and `console.table/group/time/trace` to find bugs quickly.
:::
