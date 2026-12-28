# Errors and Debugging

:::goals
- Tell expected errors from bugs
- Build your own error classes
- Handle the last catch correctly
- Search with the debugger instead of guessing
:::

## Two kinds of errors

:::eli10 Rain and a hole in the roof
It rains: that is annoying but normal, so you take an umbrella. A hole in the roof is something else: it must be repaired. In programs, "the user does not exist" is rain. "undefined is not a function" is a hole in the roof.
:::

| | Expected error | Bug |
|---|---|---|
| Example | not found, no network, wrong input | typing mistake, wrong type, forgotten case |
| React | handle: message, repeat, plan B | log, end the request, **repair the code** |
| Catch | exactly there | only at the outermost place |

## Your own classes

```js
class AppError extends Error {
  constructor(message, { code, status = 500, cause, ...details } = {}) {
    super(message, { cause });
    this.name = this.constructor.name;
    Object.assign(this, { code, status, details });
  }
}
class NotFound extends AppError {
  constructor(what, id) { super(`${what} ${id} does not exist`, { code: "not_found", status: 404, what, id }); }
}

try { throw new NotFound("order", 7); }
catch (e) { console.log(e.name, e.status, e.message, e.details, e instanceof AppError); }
```

```text
NotFound 404 order 7 does not exist { what: 'order', id: 7 } true
```

Always throw `Error` objects, never text: `throw "broken"` has no place where it came from (*stack*).

## Passing on with a reason

```js
async function loadConfig() {
  try { return JSON.parse("{ broken"); }
  catch (error) { throw new Error("Configuration cannot be read", { cause: error }); }
}

try { await loadConfig(); }
catch (e) {
  for (let x = e; x; x = x.cause) console.log("-", x.name + ":", x.message.slice(0, 40));
}
```

```text
- Error: Configuration cannot be read
- SyntaxError: Expected property name or '}' in JSON at
```

`cause` keeps the original error. Without it, you would only know *that* something is broken, but not why.

:::warning Do not swallow
`catch {}` is one of the most expensive lines in programming: the program goes on as if nothing had happened, and the damage appears somewhere completely different. Catch only what you can handle, and let the rest through.
:::

## The last net

```js norun
process.on("uncaughtException", (error, origin) => {
  log.fatal({ err: error, origin }, "unexpected, stopping");
  process.exitCode = 1;
  shutdown();                       // finish requests, then end
});
```

After an unexpected error, nobody knows what state the program is in. So: log, end, start again (systemd, Docker or Kubernetes do it). Do **not** simply go on.

Unhandled promise errors also arrive here.

## Reading a stack trace

```text noout
TypeError: Cannot read properties of undefined (reading 'price')
    at total (/app/src/cart.js:12:31)          ← here it happened
    at checkout (/app/src/orders.js:48:17)     ← called from here
    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)
```

Read from the top: the first line of **your** code is usually the right one. Here: line 12, column 31 in `cart.js`; something was `undefined`, and `.price` was read from it.

| Message | Usually means |
|---|---|
| `Cannot read properties of undefined` | a value is missing: forgotten `await`? wrong name? |
| `x is not a function` | wrong import (default or name?) |
| `ERR_MODULE_NOT_FOUND` | ending `.js` is missing, or not installed |
| `EADDRINUSE` | the port is already used by another program |
| `ECONNREFUSED` | nobody listens there: is the database running? |
| `ERR_HTTP_HEADERS_SENT` | you answered twice; a `return` is missing |
| `heap out of memory` | too much in memory: leak or huge data |

## The debugger

`console.log` is fine for one question. With the debugger, you can look at everything:

- **VS Code**: click to the left of the line number (red dot), then F5, or use the "JavaScript Debug Terminal".
- **Chrome**: `node --inspect-brk app.js`, then open `chrome://inspect`.

F10 = next line, F11 = into the function, F5 = continue. Useful are *conditional breakpoints* ("stop only if `id === 118`") and *logpoints*, which print without changing the code.

```js
import { inspect } from "node:util";

const deep = { order: { items: [{ product: { name: "tea" } }] } };
console.log(deep);
console.log(inspect(deep, { depth: null, compact: true, breakLength: 200 }));
console.log(new Error("where am I?").stack.split("\n").length > 1);
```

```text
{ order: { items: [ [Object] ] } }
{ order: { items: [ { product: { name: 'tea' } } ] } }
true
```

`NODE_DEBUG=http node app.js` shows what Node.js does inside. Many packages listen to `DEBUG=*`.

## Finding systematically

1. **Reproduce**: a small example in which it always happens.
2. **Halve**: does it happen in the first half of the code? In the last hundred changes? (`git bisect`)
3. **Suppose and check**: "I think `user` is empty here." Look, do not believe.
4. **Repair the cause**, not the sign. `if (user)` around it hides the mistake.
5. **A test** that would have found it.

## Finding memory leaks

If memory grows for hours: `node --inspect`, in Chrome under *Memory*, take two snapshots at an interval, and compare them: what has increased? Typical: a `Map` as a cache without a limit, listeners that are never removed, large objects held by a closure.

```js
class Limited extends Map {
  constructor(max) { super(); this.max = max; }
  set(key, value) {
    super.delete(key);
    super.set(key, value);
    if (this.size > this.max) super.delete(this.keys().next().value);       // the oldest one goes
    return this;
  }
}
const cache = new Limited(2);
cache.set("a", 1).set("b", 2).set("c", 3);
console.log([...cache.keys()]);
```

```text
[ 'b', 'c' ]
```

## Practice

:::question Q1. What is the difference between an expected error and a bug?
**Answer:** The expected one belongs to normal operation and is handled. A bug is a mistake in the code and must be repaired.
:::

:::question Q2. What is cause for?
**Answer:** To pass on an error with a better description and still keep the original one.
:::

:::question Q3. Why should a program end after an uncaughtException?
**Answer:** Its state is unknown: half-finished changes, open connections. A clean restart is safer.
:::

:::question Q4. What does ERR_HTTP_HEADERS_SENT tell you?
**Answer:** An answer was sent twice, usually because a `return` is missing after the first `res.json(…)`.
:::

:::question Q5. Where do you look first in a stack trace?
**Answer:** At the message and the first line that shows a file of your own.
:::

:::exercise What is missing?
```js norun
app.get("/users/:id", async (req, res) => {
  const user = db.findUser(req.params.id);
  if (!user) res.status(404).json({ error: "not found" });
  res.json({ name: user.name.toUpperCase() });
});
```
You get `Cannot read properties of undefined (reading 'toUpperCase')`, although the user exists.

**Solution**

`await` is missing before `db.findUser`: `user` is a promise, which has no `name`. In addition, `return` is missing before `res.status(404)…`: without it, the code goes on, and with a missing user the second answer would follow.
:::

:::exercise A result instead of an exception
Write `attempt(promise)`, which returns `[error, value]`. When is that nicer than `try`?

**Solution**

```js
async function attempt(promise) {
  try { return [null, await promise]; }
  catch (error) { return [error, null]; }
}

const [error, value] = await attempt(Promise.reject(new Error("no network")));
console.log(error?.message, value);
const [, ok] = await attempt(Promise.resolve(42));
console.log(ok);
```

```text
no network null
42
```

Nice with several expected errors in a row, without nested `try` blocks. The danger: you forget to look at `error`. For most code, `try`/`catch` is clearer.
:::

:::remember
- Expected errors are handled, bugs are repaired.
- Own classes with `code` and `status`; `cause` keeps the reason.
- Never swallow, never throw text.
- Uncaught: log, end in order, restart.
- Debugger, halving, checking instead of guessing.
:::
