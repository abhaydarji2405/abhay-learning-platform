# The Output Gauntlet

:::goals
- Practise a reliable method for predicting what any JavaScript snippet prints
- Revise hoisting, scope and the temporal dead zone
- Revise closures, `this` binding, prototypes and classes
- Revise type coercion and equality traps
- Revise the event loop, promises and `async`/`await` ordering
- Finish with 40 verified "what does this print?" challenges and three fix-it exercises
:::

:::eli10 Be a detective, not a guesser
A detective doesn't guess who did it. They follow clues in order: who was where, at what time.
For each snippet you'll do the same: first find what happens **right now** (synchronous code),
then what happens **just after** (microtasks), then what happens **later** (tasks/timers). Step
by step, the answer reveals itself.
:::

## How to Solve Any Output Puzzle

:::concept The five-step method
1. **Creation phase:** hoist `function` declarations (fully) and `var` (as `undefined`). `let`,
   `const` and `class` are in the temporal dead zone until their line runs.
2. **Run the synchronous code** top to bottom. Write down each log. Remember: promise executors
   and code before the first `await` run synchronously.
3. **Track two queues on paper:** a microtask queue (`then`/`catch`/`finally` callbacks, `await`
   continuations, `queueMicrotask`) and a task queue (timers in order of due time, then creation
   order).
4. **Drain all microtasks**, appending new ones to the back as they're created. A `then` callback
   is only queued when its promise settles. Returning a promise from `then`/`async` costs **two
   extra ticks**.
5. **Take one task**, run it, drain microtasks again. Repeat.

For `this`: look at **how the function is called** (`obj.fn()`, plain `fn()`, `new`, `call/bind`),
except arrows, which use the `this` of where they were written.
:::

Every answer below was verified by running the code in Node.js 22. Unless a snippet says
`'use strict'`, assume a CommonJS file or a classic browser script. Snippets that depend on the
environment have been avoided or made strict so the answer is the same everywhere.

## Hoisting and Scope

:::question Q1. Hoisting a `var`
```js
console.log(a);
var a = 1;
console.log(a);
```
**Answer:** `undefined`, then `1`.

The declaration `var a` is hoisted and initialised to `undefined`; the assignment `= 1` stays
where it is.
:::

:::question Q2. Function declaration vs function expression
```js
console.log(typeof hoisted, typeof notHoisted);
function hoisted() {}
var notHoisted = function () {};
```
**Answer:** `function undefined`

Function declarations are hoisted with their body. For the expression, only the `var` is hoisted
(as `undefined`).
:::

:::question Q3. The temporal dead zone
```js
let x = 1;
{
  console.log(x);
  let x = 2;
}
```
**Answer:** `ReferenceError: Cannot access 'x' before initialization`

The inner `let x` is hoisted to the top of the block but stays uninitialised (TDZ) until its line.
It **shadows** the outer `x` for the whole block, so the log doesn't fall back to the outer `1`.
:::

:::question Q4. Shadowing inside a function
```js
var x = 1;
function f() {
  console.log(x);
  var x = 2;
}
f();
```
**Answer:** `undefined`

Inside `f`, `var x` is hoisted to the top of the function, shadowing the global `x`. At the log,
the local `x` exists but is still `undefined`.
:::

:::question Q5. Function and var with the same name
```js
console.log(typeof foo);
var foo = 'bar';
function foo() {}
console.log(typeof foo);
```
**Answer:** `function`, then `string`.

During creation, the function declaration wins over the bare `var foo` declaration. Then, when
the code runs, `foo = 'bar'` overwrites it.
:::

## Closures

:::question Q6. `var` in a loop with timers
```js
for (var i = 0; i < 3; i++) setTimeout(() => console.log(i), 0);
```
**Answer:** `3 3 3`

There is one function-scoped `i`. All three callbacks close over the same variable and run after
the loop has finished, when `i` is `3`.
:::

:::question Q7. `let` in a loop with timers
```js
for (let i = 0; i < 3; i++) setTimeout(() => console.log(i), 0);
```
**Answer:** `0 1 2`

`let` creates a **new binding per iteration**, so each callback closes over its own `i`.
:::

:::question Q8. Independent counters
```js
function makeCounter() { let c = 0; return () => ++c; }
const a = makeCounter();
const b = makeCounter();
console.log(a(), a(), b());
```
**Answer:** `1 2 1`

Each call to `makeCounter` creates a new scope with its own `c`. `a` and `b` don't share state.
:::

:::question Q9. Snapshot vs live variable
```js
let count = 0;
const log = (() => {
  const snapshot = count;
  return () => console.log(snapshot, count);
})();
count = 5;
log();
```
**Answer:** `0 5`

`snapshot` copied the **value** `0` when the IIFE ran. `count` is read **live** from the closure
when `log` runs. This is exactly the "stale closure" bug in React effects: a value captured once
never updates.
:::

## `this`

:::question Q10. Losing `this` by extracting a method
```js
'use strict';
const obj = { name: 'obj', getName() { return this.name; } };
const getName = obj.getName;
console.log(obj.getName());
try { console.log(getName()); } catch (e) { console.log(e.constructor.name); }
```
**Answer:** `obj`, then `TypeError`.

`obj.getName()` is a method call, so `this` is `obj`. `getName()` is a plain call; in strict mode
`this` is `undefined`, and reading `undefined.name` throws a `TypeError`.
:::

:::question Q11. Regular function vs arrow inside a method
```js
'use strict';
const obj = {
  name: 'obj',
  regular() { return [1].map(function () { return this?.name; }); },
  arrow() { return [1].map(() => this.name); },
};
console.log(obj.regular(), obj.arrow());
```
**Answer:** `[ undefined ] [ 'obj' ]`

The regular callback is called by `map` as a plain function (`this` is `undefined` in strict
mode). The arrow has no own `this`; it uses `arrow()`'s `this`, which is `obj`.
:::

:::question Q12. Binding twice
```js
'use strict';
const user = { name: 'Asha', greet() { return 'Hi ' + this?.name; } };
const { greet } = user;
const bound = user.greet.bind(user);
const rebound = bound.bind({ name: 'Ravi' });
console.log(greet(), '|', bound(), '|', rebound());
```
**Answer:** `Hi undefined | Hi Asha | Hi Asha`

Destructuring loses `this`. A bound function's `this` is fixed forever; binding it again can add
arguments but cannot change `this`.
:::

:::question Q13. Class field arrow vs method
```js
class Btn {
  label = 'save';
  handleArrow = () => this.label;
  handleMethod() { return this?.label; }
}
const b = new Btn();
const { handleArrow, handleMethod } = b;
console.log(handleArrow(), handleMethod());
```
**Answer:** `save undefined`

A class-field arrow is created per instance inside the constructor, capturing that instance as
`this`. A method lives on the prototype and gets `this` from the call; class bodies are strict,
so a detached call has `this === undefined`. (This is why old React class components used arrow
fields for event handlers.)
:::

:::question Q14. `call` on an arrow
```js
function outer() {
  const arrow = () => this.id;
  return arrow.call({ id: 'call' });
}
console.log(outer.call({ id: 'outer' }));
```
**Answer:** `outer`

Arrows ignore the `this` passed by `call`, `apply` and `bind`. Its `this` is `outer`'s `this`,
which was set to `{ id: 'outer' }`.
:::

## Prototypes and Classes

:::question Q15. Changing a prototype method later
```js
function Person(name) { this.name = name; }
Person.prototype.greet = function () { return 'Hi ' + this.name; };
const p = new Person('Asha');
Person.prototype.greet = function () { return 'Hello ' + this.name; };
console.log(p.greet());
```
**Answer:** `Hello Asha`

Methods are looked up on the prototype **at call time**. `p` links to the same prototype object,
which now holds the new `greet`.
:::

:::question Q16. Replacing the whole prototype object
```js
function Car() {}
const c1 = new Car();
Car.prototype = { wheels: 4 };
const c2 = new Car();
console.log(c1.wheels, c2.wheels, c1 instanceof Car, c2 instanceof Car);
```
**Answer:** `undefined 4 false true`

`c1` still links to the **old** prototype object. `instanceof` checks whether `Car.prototype`
(now the new object) is in the chain — it is for `c2`, not for `c1`.
:::

:::question Q17. Writing through the prototype chain
```js
const base = { count: 0, inc() { this.count++; } };
const child = Object.create(base);
child.inc();
console.log(child.count, base.count, Object.hasOwn(child, 'count'));
```
**Answer:** `1 0 true`

`this.count++` reads `count` from the prototype (`0`) but **writes** a new own property on
`child`. Assignments never modify the prototype's data property; they create a shadowing one.
:::

:::question Q18. `new this()` and `super`
```js
class A { static create() { return new this(); } who() { return 'A'; } }
class B extends A { who() { return 'B' + super.who(); } }
console.log(B.create().who(), Object.getPrototypeOf(B) === A);
```
**Answer:** `BA true`

`B.create()` calls the inherited static method with `this === B`, so it creates a `B`.
`super.who()` calls `A.prototype.who`. Classes inherit statics because `B`'s prototype is `A`.
:::

## Coercion and Equality

:::question Q19. The plus and minus operators
```js
console.log(1 + '2', '3' - 1, '3' * '4', true + 1);
console.log([] + [], [] + {}, 1 + null, 1 + undefined);
```
**Answer:** `'12'`, `2`, `12`, `2`, `''`, `'[object Object]'`, `1`, `NaN`

`+` with a string concatenates; `-` and `*` always convert to numbers. `true` → 1. Arrays and
objects convert to strings via `toString` (`[]` → `''`, `{}` → `'[object Object]'`). `null` →
`0`, `undefined` → `NaN`.
:::

:::question Q20. Loose equality
```js
console.log(0 == '', null == undefined, null == 0, NaN == NaN);
console.log([1] == 1, '0' == false, [] == ![]);
```
**Answer:** `true true false false true true true`

- `0 == ''`: `''` → `0`.
- `null == undefined` is a special rule; `null` equals nothing else, so `null == 0` is false.
- `NaN` never equals anything.
- `[1] == 1`: `[1]` → `'1'` → `1`.
- `'0' == false`: both become `0`.
- `[] == ![]`: `![]` is `false` (arrays are truthy), then `[]` → `''` → `0` and `false` → `0`.
:::

:::question Q21. `typeof`
```js
console.log(typeof null, typeof NaN, typeof []);
console.log(typeof function () {}, typeof notDeclared);
```
**Answer:** `object number object function undefined`

`typeof null === 'object'` is a historical bug. `NaN` is a number. Arrays are objects (use
`Array.isArray`). `typeof` on an undeclared variable doesn't throw — it returns `'undefined'`.
:::

:::question Q22. Default sort and array to string
```js
console.log([10, 1, 2].sort(), [1, 2, 3] + '', String([null, undefined, 1]));
```
**Answer:** `[1, 10, 2]`, `'1,2,3'`, `',,1'`

Default `sort` compares **strings** (`'10' < '2'`). Arrays join with commas, and `null`/
`undefined` become empty strings when joined.
:::

:::question Q23. Floating point
```js
console.log(0.1 + 0.2 === 0.3);
console.log((0.1 + 0.2).toFixed(2));
console.log(Math.abs(0.3 - (0.1 + 0.2)) < Number.EPSILON);
```
**Answer:** `false '0.30' true`

`0.1 + 0.2` is `0.30000000000000004` in binary floating point. Compare with a tolerance, or work
in integers (cents) for money.
:::

:::question Q24. Objects as keys
```js
const a = {};
const b = { key: 'b' };
const c = { key: 'c' };
a[b] = 123;
a[c] = 456;
console.log(a[b], Object.keys(a));
```
**Answer:** `456 [ '[object Object]' ]`

Plain-object keys are strings (or symbols). Both `b` and `c` convert to `'[object Object]'`, so
the second assignment overwrites the first. Use a `Map` to key by object identity.
:::

## Event Loop

:::question Q25. Tasks vs microtasks
```js
console.log('A');
setTimeout(() => console.log('B'));
queueMicrotask(() => console.log('C'));
Promise.resolve().then(() => console.log('D'));
console.log('E');
```
**Answer:** `A E C D B`

Sync first (`A E`), then the microtask queue in order (`C D`), then the timer task (`B`).
:::

:::question Q26. Timers with different delays
```js
setTimeout(() => console.log(1), 10);
setTimeout(() => console.log(2), 0);
setTimeout(() => console.log(3), 5);
Promise.resolve().then(() => setTimeout(() => console.log(4), 0));
```
**Answer:** `2 4 3 1`

Timers run in order of **due time**. Timer 4 is created a moment later (in a microtask) with a 0
delay, so it's due right after timer 2 and well before 3 (5 ms) and 1 (10 ms).
:::

:::question Q27. A promise created inside a `then`
```js
setTimeout(() => console.log('t1'), 0);
Promise.resolve()
  .then(() => {
    console.log('p1');
    Promise.resolve().then(() => console.log('p2'));
  })
  .then(() => console.log('p3'));
```
**Answer:** `p1 p2 p3 t1`

While running `p1`, the inner `then` queues `p2`. When the `p1` callback returns, its promise
fulfils and queues `p3` — behind `p2`. All microtasks finish before the timer.
:::

:::question Q28. `setInterval` cleared inside itself
```js
let n = 0;
const id = setInterval(() => {
  n++;
  console.log('tick', n);
  if (n === 2) clearInterval(id);
}, 0);
Promise.resolve().then(() => console.log('micro'));
```
**Answer:** `micro`, `tick 1`, `tick 2`

The microtask runs right after the script. Each interval tick is a separate task; clearing it on
the second tick stops further ticks.
:::

## Promises

:::question Q29. Reject, then resolve
```js
new Promise((resolve, reject) => {
  reject('no');
  resolve('yes');
})
  .then((v) => console.log('then', v))
  .catch((e) => console.log('catch', e));
```
**Answer:** `catch no`

The first settle call wins; `resolve('yes')` is ignored. The rejection skips the `then` and lands
in `catch`.
:::

:::question Q30. Throwing a non-error and recovering
```js
Promise.resolve(1)
  .then((x) => { throw x + 1; })
  .catch((x) => x + 1)
  .then((x) => console.log(x));
```
**Answer:** `3`

`throw 2` rejects with the value `2` (any value can be thrown). `catch` receives `2` and returns
`3`, which fulfils the next promise.
:::

:::question Q31. The second argument to `then`
```js
Promise.reject(new Error('A'))
  .then(
    () => console.log('ok'),
    (e) => { console.log('handled', e.message); throw new Error('B'); }
  )
  .then(
    () => console.log('ok2'),
    (e) => console.log('handled', e.message)
  );
```
**Answer:** `handled A`, `handled B`

The first `onRejected` handles `A`, then throws `B`, which rejects the next promise and is
handled by the second `onRejected`.
:::

:::question Q32. `finally` is transparent — unless it throws
```js
Promise.resolve('value')
  .finally(() => 'ignored')
  .then((v) => console.log(v))
  .finally(() => { throw new Error('F'); })
  .catch((e) => console.log(e.message));
```
**Answer:** `value`, `F`

The first `finally`'s return value is ignored, so `'value'` passes through. The second `finally`
throws, replacing the (undefined) value with a rejection caught by `catch`.
:::

:::question Q33. All four combinators at once
```js
const p1 = new Promise((r) => setTimeout(() => r('p1'), 20));
const p2 = new Promise((_, j) => setTimeout(() => j('p2 failed'), 10));
Promise.all([p1, p2, 3]).then(console.log).catch((e) => console.log('all:', e));
Promise.allSettled([p1, p2]).then((r) => console.log(r.map((x) => x.status)));
Promise.race([p1, p2]).catch((e) => console.log('race:', e));
Promise.any([p1, p2]).then((v) => console.log('any:', v));
```
**Answer:**
```text
race: p2 failed
all: p2 failed
[ 'fulfilled', 'rejected' ]
any: p1
```
At 10 ms `p2` rejects: `all` and `race` both reject. Surprise — `race` prints first! `all`'s
rejection must pass through the extra promise created by `.then(console.log)` before reaching
`.catch`, costing one more microtask. At 20 ms `p1` fulfils: `allSettled` completes and `any`
fulfils with `p1` (rejections are ignored while a success is still possible).
:::

:::question Q34. Resolving with a promise costs extra ticks
```js
const p = Promise.resolve();
new Promise((r) => r(p)).then(() => console.log('A'));
p.then(() => console.log('B'))
  .then(() => console.log('C'))
  .then(() => console.log('D'));
```
**Answer:** `B C A D`

Resolving a new promise **with** `p` doesn't fulfil it immediately: one microtask calls `p.then`
(the thenable job), a second one fulfils the outer promise, and only then is `A` queued — level
with `D`'s chain step, but queued just before it.
:::

## Practice

The final round: promise identity, `async`/`await` and everything mixed.

:::question Q35. Is it the same promise?
```js
const p = Promise.resolve(1);
console.log(Promise.resolve(p) === p, new Promise((r) => r(p)) === p);
```
**Answer:** `true false`

`Promise.resolve` returns a native promise unchanged. `new Promise` always creates a new object
(which then adopts `p`).
:::

:::question Q36. What an async function returns
```js
async function f() { return 1; }
const r = f();
console.log(r instanceof Promise, typeof r.then);
r.then(console.log);
console.log('end');
```
**Answer:** `true function`, `end`, `1`

An async function always returns a promise. Its `then` callback runs as a microtask after the
synchronous `end`.
:::

:::question Q37. Awaiting another async function
```js
async function a() { console.log('a1'); await b(); console.log('a2'); }
async function b() { console.log('b'); }
a().then(() => console.log('a done'));
Promise.resolve().then(() => console.log('p1')).then(() => console.log('p2'));
console.log('sync');
```
**Answer:** `a1 b sync a2 p1 a done p2`

`b()` runs synchronously and returns a fulfilled promise; `await` queues `a`'s continuation (m1).
`p1` is queued (m2). After `sync`: m1 prints `a2` and fulfils `a()`'s promise → queues `a done`
(m3). m2 prints `p1` → queues `p2` (m4). Then m3, m4.
:::

:::question Q38. `return` vs `return await` inside `try`
```js
const fail = () => Promise.reject(new Error('x'));
async function noAwait() { try { return fail(); } catch { return 'caught'; } }
async function withAwait() { try { return await fail(); } catch { return 'caught'; } }
noAwait().then(console.log, (e) => console.log('rejected', e.message));
withAwait().then(console.log);
```
**Answer:** `caught`, then `rejected x`

`noAwait` returns the rejected promise without awaiting, so its `catch` never runs and the
rejection reaches the caller (after the two extra adoption ticks). `withAwait` throws at the
`await` inside `try`, so it catches and resolves with `'caught'` — sooner.
:::

:::question Q39. `forEach` with an async callback
```js
const results = [];
[1, 2, 3].forEach(async (n) => {
  await null;
  results.push(n);
});
console.log(results.length);
setTimeout(() => console.log(results.length), 0);
```
**Answer:** `0`, then `3`

`forEach` doesn't wait for the returned promises. Each callback pauses at `await null`; the
pushes happen in microtasks after the synchronous log, but before the timer.
:::

:::question Q40. Sequential and parallel side by side
```js
const order = [];
const wait = (ms, v) =>
  new Promise((r) => setTimeout(() => { order.push(v); r(v); }, ms));
async function seq() { await wait(30, 'a'); await wait(10, 'b'); }
async function par() { await Promise.all([wait(30, 'c'), wait(10, 'd')]); }
await Promise.all([seq(), par()]);   // in an ES module
console.log(order.join(' '));
```
**Answer:** `d a c b`

At the start, timers are created for `a` (30 ms), `c` (30 ms) and `d` (10 ms) — `b`'s timer is
only created after `a` finishes. So: `d` at 10 ms, `a` and `c` at 30 ms (`a` was scheduled
first), and `b` at ~40 ms.
:::

:::exercise Fix the loop three ways
Make this print `0 1 2` instead of `3 3 3`, in three different ways.

```js
for (var i = 0; i < 3; i++) setTimeout(() => console.log(i), 0);
```

**Solution**

```js
// 1. Block scoping: a fresh binding per iteration
for (let i = 0; i < 3; i++) setTimeout(() => console.log(i), 0);

// 2. An IIFE creates a new scope that captures the current value
for (var i = 0; i < 3; i++) {
  ((j) => setTimeout(() => console.log(j), 0))(i);
}

// 3. Pass the value as an extra setTimeout argument
for (var i = 0; i < 3; i++) setTimeout((j) => console.log(j), 0, i);
```

All three give each callback its own copy of the value instead of sharing one `var`.
:::

:::exercise Fix the lost `this`
`counter.start()` should log `1, 2, 3...` every second but logs `NaN`. Fix it in three ways.

```js
const counter = {
  count: 0,
  start() {
    setInterval(function () {
      this.count++;
      console.log(this.count);
    }, 1000);
  },
};
```

**Solution**

```js
// 1. Arrow function: uses start()'s this
start() {
  setInterval(() => { this.count++; console.log(this.count); }, 1000);
}

// 2. bind
start() {
  setInterval(function () { this.count++; console.log(this.count); }.bind(this), 1000);
}

// 3. Capture in a variable (pre-ES2015 style)
start() {
  const self = this;
  setInterval(function () { self.count++; console.log(self.count); }, 1000);
}
```

The timer calls the plain function without an object, so `this` isn't `counter` (it's the
global object in a browser script, or a `Timeout` object in Node). Arrows are the modern fix.
:::

:::exercise Make it print 1 2 3 4 5
Using exactly one `setTimeout`, one `Promise.resolve().then(...)`, one `queueMicrotask` and two
synchronous logs, write code that prints `1 2 3 4 5` — with the **timer written first** in the
source and the synchronous logs written last.

**Solution**

```js
setTimeout(() => console.log(5), 0);             // task: last
Promise.resolve().then(() => console.log(3));    // microtask #1
queueMicrotask(() => console.log(4));            // microtask #2
console.log(1);                                  // sync
console.log(2);                                  // sync
```

Source order doesn't decide output order — queue type does: synchronous code first, then
microtasks in the order they were queued, then tasks.
:::

:::remember
- Solve puzzles in order: **hoisting → sync code → microtasks (drain fully) → one task → repeat**.
- `var` is hoisted as `undefined`; `let`/`const` sit in the **TDZ**; function declarations are
  hoisted whole.
- Closures capture **variables**, not values — unless you copy the value.
- `this` depends on the **call site**; arrows take it from where they're defined; `bind` is final.
- Prototype lookups are live; writes create own properties.
- `+` with a string concatenates; `==` coerces; use `===`, `Object.is` and `Map` keys wisely.
- Promise ordering details: first settle wins, `finally` is transparent, extra `.then` links
  cost ticks, adopting a promise costs **two** extra ticks.
- An async function runs synchronously until the first `await`; `forEach` never waits.
:::
