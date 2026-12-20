# Tricky Corners of the Language

:::goals
- Know every behaviour that changes in **strict mode**
- Write **tagged template literals**, including a safe `html` escaping tag
- Avoid **automatic semicolon insertion** (ASI) traps
- Understand the **comma operator**, `void`, and **labels**
- Handle `NaN`, `-0`, `typeof null`, **sparse arrays**, **getter traps** and **number
  precision** correctly
- Explain `Array(3)` vs `[3]` and `["1","2","3"].map(parseInt)`
- Know why `eval` and `with` are avoided
- Survive a 25-snippet "predict the output" gauntlet
:::

JavaScript was designed in 10 days in 1995 and can never break old websites, so its odd corners
are here to stay. Knowing them makes you the person on the team who can explain the "impossible"
bug in five minutes.

## Strict mode

:::eli10 Playing with the referee watching
Sloppy mode is like playing football in the park with no referee: if you make a mistake,
nobody stops you, and the game gets weird. Strict mode brings in a referee who blows the whistle
(throws an error) the moment you break a rule. It feels stricter, but games are fairer and
bugs get caught early.
:::

Enable strict mode with `"use strict";` at the top of a script or function. **ES modules and
class bodies are always strict**, so most modern code already runs in strict mode.

| Behaviour | Sloppy mode | Strict mode |
|-----------|-------------|-------------|
| Assign to undeclared variable | Creates a global | `ReferenceError` |
| `this` in plain function call | `globalThis` | `undefined` |
| Assign to read-only / getter-only property | Silently ignored | `TypeError` |
| Add property to non-extensible object | Silently ignored | `TypeError` |
| `delete` non-configurable property | Returns `false` | `TypeError` |
| `delete plainVariable` | Returns `false` | `SyntaxError` |
| Duplicate parameter names | Allowed | `SyntaxError` |
| Legacy octal `010` | Means 8 | `SyntaxError` (use `0o10`) |
| `with` statement | Allowed | `SyntaxError` |
| `arguments` and parameters | Linked (aliased) | Independent |
| `arguments.callee` | Works | `TypeError` |
| `eval` creates variables in caller | Yes | No (own scope) |
| Reserved words `let`, `static`, `yield`, `implements`... as names | Allowed | `SyntaxError` |
| Primitive `this` via `call` | Boxed into object | Kept as primitive |

```js
function sloppyArgs(a) {
  arguments[0] = 99;
  return a;
}
function strictArgs(a) {
  "use strict";
  arguments[0] = 99;
  return a;
}
console.log(sloppyArgs(1), strictArgs(1)); // → 99 1
```

:::warning `"use strict"` placement
The directive only works as the **first statement** of a script or function body. Placed later,
it's just a useless string expression. A function with default, rest or destructured parameters
can't contain `"use strict"` at all (SyntaxError).
:::

## Tagged template literals

:::eli10 A helper who reads your note before anyone else
A template literal is a note with blanks filled in: `` `Hi ${name}` ``. A **tagged** template
puts a helper in front of it: `` helper`Hi ${name}` ``. The helper gets the fixed words and the
filled-in values separately, and decides how to glue them together. It can clean, translate or
check the values first.
:::

A tag is a function called with:

1. `strings`: an array of the literal text pieces (with a `.raw` property holding unprocessed
   text).
2. `...values`: the evaluated `${}` expressions.

`strings.length` is always `values.length + 1`.

```js
function inspect(strings, ...values) {
  console.log(strings);       // → ["Hello ", ", you are ", " years old"]
  console.log(values);        // → ["Ana", 30]
  console.log(strings.raw[0]); // → "Hello "
}
const name = "Ana";
const age = 30;
inspect`Hello ${name}, you are ${age} years old`;
```

### Build an `html` escaping tag

Inserting user input into HTML without escaping leads to **XSS** (cross-site scripting). A tag
can escape every interpolated value automatically.

```js
const ESCAPES = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (ch) => ESCAPES[ch]);

// Mark trusted HTML so nested templates aren't double-escaped
class SafeHtml {
  constructor(value) { this.value = value; }
  toString() { return this.value; }
}

function html(strings, ...values) {
  const out = strings.reduce((acc, str, i) => {
    if (i === 0) return str;
    const v = values[i - 1];
    const rendered = Array.isArray(v)
      ? v.map((x) => (x instanceof SafeHtml ? x.value : escapeHtml(x))).join("")
      : v instanceof SafeHtml
        ? v.value
        : escapeHtml(v ?? "");
    return acc + rendered + str;
  }, "");
  return new SafeHtml(out);
}

const userInput = `<img src=x onerror="alert('hacked')">`;
const items = ["<b>bold?</b>", "safe"];

const page = html`
  <h1>Welcome, ${userInput}</h1>
  <ul>${items.map((i) => html`<li>${i}</li>`)}</ul>
`;
console.log(String(page));
// → <h1>Welcome, &lt;img src=x onerror=&quot;alert(&#39;hacked&#39;)&quot;&gt;</h1>
// → <ul><li>&lt;b&gt;bold?&lt;/b&gt;</li><li>safe</li></ul>
```

:::note Where you'll see tags
`String.raw` (built-in: keeps backslashes), `styled-components` and Emotion
(`` styled.div`color: red;` ``), GraphQL's `` gql`...` ``, Lit's `` html`...` ``, and SQL
libraries that turn values into query parameters to prevent SQL injection. React's JSX escapes
text automatically for the same reason.
:::

```js
console.log(String.raw`C:\new\table`); // → "C:\new\table" (no newline or tab)
```

:::concept Strings arrays are cached per call site
For a given tagged template in your source code, the engine passes the **same frozen
`strings` array** every time it runs. Libraries like Lit use it as a cache key: "have I parsed
this template before?". That's a cheap way to compile a template once and reuse it.
:::

## Automatic semicolon insertion (ASI)

:::eli10 A helper who adds full stops for you
If you forget a full stop at the end of a sentence, a helpful teacher sometimes adds one. But
the teacher only adds it when the next word **can't** continue the sentence. If it **could**
continue, they don't, and two sentences get glued into a weird one.
:::

The parser inserts a semicolon when:

1. The next token can't be parsed as part of the current statement **and** there's a line break
   before it, or it's `}`.
2. The end of the input is reached.
3. After certain **restricted productions** if a line break follows: `return`, `break`,
   `continue`, `throw`, `yield`, postfix `++`/`--`, and before `=>`.

### Trap 1: `return` on its own line

```js
function getConfig() {
  return
  {
    debug: true
  };
}
console.log(getConfig()); // → undefined   (became "return;")
```

### Trap 2: lines starting with `(`, `[`, `` ` ``, `+`, `-`, `/`

```js
const a = 1
const b = a
[1, 2].forEach((n) => console.log(n))
// Parsed as: const b = a[1, 2].forEach(...)  → a[2] is undefined → TypeError
```

```js
const greet = function () { return "hi"; }
(function () { console.log("IIFE"); })()
// Parsed as: const greet = function () {...}(function () {...})()
// The first function is called with the second one as its argument → "hi",
// then "hi"() is called → TypeError: ... is not a function
```

### Trap 3: postfix operators

```js
let i = 1
let j = 2
i
++
j
console.log(i, j); // → 1 3  (parsed as "i; ++j;")
```

:::tip How to stay safe
Either always write semicolons, or use a no-semicolon style **with a linter/Prettier** that adds
a defensive `;` before lines starting with `(`, `[` or `` ` ``. Never put a line break after
`return`, `throw`, `break`, `continue` or before `=>`.
:::

## The comma operator

The comma operator evaluates each operand left to right and returns the **last** one.

```js
const x = (1, 2, 3);
console.log(x); // → 3

// Useful in for loops with two counters
for (let i = 0, j = 10; i < j; i++, j--) {
  if (i === 3) console.log(i, j); // → 3 7
}

// And in concise reducers (see Chapter 12)
const counts = ["a", "b", "a"].reduce(
  (acc, k) => ((acc[k] = (acc[k] ?? 0) + 1), acc),
  {}
);
console.log(counts); // → { a: 2, b: 1 }

// It also strips `this` from method references (Chapter 3)
const obj = { f() { return this; } };
console.log((0, obj.f)() === obj); // → false
```

:::warning Commas that aren't operators
Commas in function arguments, array literals, object literals and `let a, b` declarations are
**separators**, not the comma operator. `Math.max(1, 2)` is two arguments, while
`Math.max((1, 2))` is one argument, `2`.
:::

## `void`

`void expr` evaluates `expr` and returns `undefined`.

```js
console.log(void 0);         // → undefined
console.log(void "anything"); // → undefined

// Arrow that intentionally returns nothing (avoid leaking a return value)
const button = { onClick: null };
button.onClick = () => void doSomething();
function doSomething() { return "secret"; }
console.log(button.onClick()); // → undefined

// Run an async IIFE without a floating-promise lint warning
void (async () => { /* ... */ })();
```

`void 0` was historically used as a safe `undefined`, because in ES3 the global `undefined`
could be reassigned. Minifiers still emit it because it's shorter.

## Labels

A **label** names a loop or block so `break` and `continue` can target it. Useful for breaking
out of nested loops.

```js
const grid = [
  [1, 2, 3],
  [4, 99, 6],
  [7, 8, 9],
];

let found = null;
search: for (let r = 0; r < grid.length; r++) {
  for (let c = 0; c < grid[r].length; c++) {
    if (grid[r][c] === 99) {
      found = [r, c];
      break search; // exits BOTH loops
    }
  }
}
console.log(found); // → [1, 1]
```

```js
// Label on a block (rare)
checks: {
  if (!Array.isArray(grid)) break checks;
  console.log("grid is an array");
}
```

:::warning The accidental label
`() => { value: 1 }` returns `undefined`, not an object: the braces are a function body, and
`value:` is a **label** on the expression statement `1`. Wrap object literals in parentheses:
`() => ({ value: 1 })`.
:::

## NaN and -0

### NaN

`NaN` ("Not a Number") is a **number** value meaning "invalid numeric result". It's the only
value not equal to itself.

```js
console.log(typeof NaN);          // → "number"
console.log(NaN === NaN);         // → false
console.log(Number.isNaN(NaN));   // → true
console.log(isNaN("hello"));      // → true   (global isNaN converts first: misleading)
console.log(Number.isNaN("hello")); // → false (no conversion: correct)
console.log([NaN].indexOf(NaN));  // → -1   (uses ===)
console.log([NaN].includes(NaN)); // → true (uses SameValueZero)
console.log(Object.is(NaN, NaN)); // → true
```

### -0

IEEE-754 numbers have a sign bit, so there are two zeros.

```js
const negZero = -0;
console.log(negZero === 0);          // → true
console.log(Object.is(negZero, 0));  // → false
console.log(1 / negZero);            // → -Infinity
console.log(String(negZero), JSON.stringify(negZero)); // → "0" "0"
console.log(Math.round(-0.4));       // → -0
console.log(Math.sign(-0));          // → -0
console.log([-0].includes(0));       // → true
```

Where `-0` matters: direction (a velocity that rounded to zero while moving left), and
`Object.is`-based comparisons such as React's state bail-out: `setValue(-0)` when the state is
`0` **does** trigger a re-render.

### Equality algorithms summary

| Algorithm | Used by | NaN equals NaN? | +0 equals -0? |
|-----------|---------|:---:|:---:|
| `==` (loose) | `==` | no | yes |
| `===` (strict) | `===`, `indexOf`, `switch` | no | yes |
| SameValueZero | `includes`, `Map`, `Set` | yes | yes |
| SameValue | `Object.is`, React state/deps | yes | no |

## `typeof` quirks

```js
console.log(typeof null);          // → "object"  (historic bug)
console.log(typeof function () {}); // → "function"
console.log(typeof class {});      // → "function"
console.log(typeof []);            // → "object"
console.log(typeof 10n);           // → "bigint"
console.log(typeof Symbol());      // → "symbol"
console.log(typeof undeclaredVar); // → "undefined" (no ReferenceError!)
```

:::concept Why `typeof null === "object"`
In the very first JavaScript engine, values were stored with a small **type tag** in their low
bits. Objects had tag `0`. `null` was represented as the NULL pointer, all zeros, so its tag
read as `0` → "object". A proposal to fix it in ES2015 was rejected because it would break
existing websites. Check for null explicitly: `value === null`.
:::

```js
// TDZ makes typeof throw
try {
  typeof later; // ReferenceError: Cannot access 'later' before initialization
  let later = 1;
} catch (e) {
  console.log(e.constructor.name); // → "ReferenceError"
}

// Reliable checks
const isObject = (v) => v !== null && typeof v === "object";
console.log(isObject(null), isObject({}), Array.isArray([])); // → false true true
```

## Sparse arrays and `Array(3)` vs `[3]`

:::eli10 Empty parking spaces vs parked empty boxes
`Array(3)` is a parking lot with 3 spaces painted but **no cars**: the spaces don't really exist
yet. `[undefined, undefined, undefined]` is 3 spaces each holding an **empty box**. They look the
same from far away, but many array methods skip the truly empty spaces.
:::

```js
console.log(Array(3));       // → [ <3 empty items> ]
console.log([3]);            // → [3]
console.log(Array(3, 4));    // → [3, 4]   (2+ args = elements)
console.log(Array.of(3));    // → [3]      (always elements)
// Array(-1);                // RangeError: Invalid array length
// Array(2.5);               // RangeError
```

A **hole** is an index with no property at all, different from an index holding `undefined`.

```js
const holes = [1, , 3];          // hole at index 1
const filled = [1, undefined, 3];

console.log(1 in holes, 1 in filled); // → false true
console.log(holes.length);            // → 3

holes.forEach((x) => console.log("forEach", x)); // → forEach 1, forEach 3 (skips hole)
for (const x of holes) console.log("for-of", x); // → 1, undefined, 3 (iterator fills holes)
console.log(holes.map((x) => x * 2));            // → [2, <1 empty item>, 6]
console.log(Object.keys(holes));                 // → ["0", "2"]
console.log(JSON.stringify(holes));              // → "[1,null,3]"
```

Which operations skip holes vs treat them as `undefined`:

| Skips holes | Treats holes as `undefined` |
|-------------|----------------------------|
| `forEach`, `map` (keeps hole), `filter` (removes), `reduce`, `some`, `every`, `for...in`, `Object.keys` | `for...of`, spread `[...]`, `Array.from`, `find`, `findIndex`, `includes`, `at`, `join`, ES2023 `toSorted`/`with` |

```js
// The classic bug
console.log(Array(3).map((_, i) => i));       // → [ <3 empty items> ]  map skips holes!
console.log(Array.from({ length: 3 }, (_, i) => i)); // → [0, 1, 2]
console.log([...Array(3)].map((_, i) => i));  // → [0, 1, 2]
console.log(Array(3).fill(0));                // → [0, 0, 0]
```

```js
// Holes also appear from writing past the end or setting length
const arr = [1, 2, 3];
arr[6] = 7;
console.log(arr.length, arr); // → 7 [1, 2, 3, <3 empty items>, 7]
arr.length = 2;
console.log(arr);             // → [1, 2]  (truncates!)
```

:::tip Avoid holes
Holey arrays are also slower: V8 tracks "elements kinds", and an array that has ever had holes
(`HOLEY_ELEMENTS`) can't go back to the faster packed kind. Create arrays with
`Array.from({ length })`, `new Array(n).fill(x)`, or by pushing.
:::

## `parseInt` with `map`

```js
console.log(["1", "2", "3"].map(parseInt)); // → [1, NaN, NaN]
```

Why: `map` calls `callback(value, index, array)`, and `parseInt(string, radix)` takes the index
as the **radix**:

```text
parseInt("1", 0)  → radix 0 means "auto" (10)  → 1
parseInt("2", 1)  → radix 1 is invalid          → NaN
parseInt("3", 2)  → "3" is not a binary digit   → NaN
```

```js
console.log(["1", "2", "3"].map(Number));                  // → [1, 2, 3]
console.log(["1", "2", "3"].map((s) => parseInt(s, 10)));  // → [1, 2, 3]
console.log(["10", "10", "10", "10"].map(parseInt));       // → [10, NaN, 2, 3]
```

More `parseInt` surprises:

```js
console.log(parseInt("08"));         // → 8 (ES5+ no longer treats leading 0 as octal)
console.log(parseInt("12px"));       // → 12 (stops at first invalid char)
console.log(Number("12px"));         // → NaN (strict)
console.log(parseInt(0.0000005));    // → 5   !!
console.log(parseInt(null, 36));     // → 1112745 ("null" in base 36)
```

`parseInt(0.0000005)` is 5 because the number is first converted to a string: `"5e-7"`, and
parsing stops at `"e"`. Always pass strings and a radix to `parseInt`, or use `Number()` /
`Math.trunc()`.

## Getter traps

Getters run code on every read, which creates surprises.

```js
// 1. Getters run on every access
const sensor = { get reading() { return Math.random(); } };
console.log(sensor.reading === sensor.reading); // → false (almost certainly)

// 2. Spread/assign/JSON call getters and freeze the value
const live = { get now() { return Date.now(); } };
const snapshot = { ...live };
console.log(typeof Object.getOwnPropertyDescriptor(snapshot, "now").get); // → "undefined"

// 3. Destructuring calls the getter once
let hits = 0;
const counter = { get value() { return ++hits; } };
const { value } = counter;
console.log(value, value, hits); // → 1 1 1

// 4. Logging may call getters (DevTools shows "(...)" until you click)
```

```js
// 5. A class field with the same name shadows a parent getter
class Base {
  get kind() { return "base"; }
}
class Child extends Base {
  kind = "child-field";   // defines an own data property on the instance
}
console.log(new Child().kind); // → "child-field"

// 6. Object.assign triggers target setters, spread does not
const target = { set x(v) { console.log("setter ran with", v); } };
Object.assign(target, { x: 1 }); // → "setter ran with 1"
const spread = { ...target, x: 1 }; // no log: creates a data property
```

:::warning Expensive or side-effecting getters
A getter that does heavy work (or a network call, or mutation) looks like a cheap property to
callers, who may read it in a loop or in a React render. Keep getters cheap and side-effect
free; make expensive work an explicit method or cache it.
:::

## Number precision

:::eli10 Writing 1/3 with a fixed number of digits
Try writing one third as a decimal: 0.3333... You have to stop somewhere, so it's never exact.
Computers store numbers in binary, and in binary even 0.1 goes on forever. So tiny rounding
errors creep in.
:::

All JS numbers are IEEE-754 **64-bit floats**: about 15–17 significant decimal digits.

```js
console.log(0.1 + 0.2);                 // → 0.30000000000000004
console.log(0.1 + 0.2 === 0.3);         // → false
console.log(Math.abs(0.1 + 0.2 - 0.3) < Number.EPSILON); // → true
console.log((1.005).toFixed(2));        // → "1.00" (1.005 is really 1.00499999...)
console.log(0.1 * 3);                   // → 0.30000000000000004
console.log(9007199254740993);          // → 9007199254740992
console.log(Number.MAX_SAFE_INTEGER);   // → 9007199254740991 (2^53 - 1)
console.log(Number.isSafeInteger(2 ** 53)); // → false
console.log(2 ** 53 === 2 ** 53 + 1);   // → true
```

Fixes:

```js
// 1. Money: work in integer cents
const priceCents = 1999;
const totalCents = priceCents * 3;                 // 5997, exact
console.log((totalCents / 100).toFixed(2));        // → "59.97"

// 2. Display: format with Intl
console.log(new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" })
  .format(59.97)); // → "$59.97"

// 3. Compare with tolerance
const nearlyEqual = (a, b, eps = 1e-9) =>
  Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b));
console.log(nearlyEqual(0.1 + 0.2, 0.3)); // → true

// 4. Big integers (IDs from databases, crypto): BigInt
const big = 9007199254740993n;
console.log(big + 1n);   // → 9007199254740994n
// big + 1;             // TypeError: Cannot mix BigInt and other types
```

:::warning Large IDs in JSON
`JSON.parse('{"id": 9007199254740993}')` silently gives `9007199254740992`. If your backend
sends 64-bit IDs (Twitter/X, Snowflake IDs), have it send them as **strings**.
:::

## `eval` and `with`: why not

### `eval`

`eval(string)` runs a string as code.

```js
const x = 10;
console.log(eval("x * 2")); // → 20 (direct eval sees local scope)

const indirect = eval;
// indirect("x * 2") runs in GLOBAL scope → x may be undefined there
```

Why to avoid it:

- **Security**: running strings that include user input allows code injection. Content Security
  Policy (CSP) usually blocks it (`unsafe-eval`).
- **Performance**: a direct `eval` can read and create variables in the surrounding scope, so
  engines must keep all of that scope unoptimised.
- **Tooling**: minifiers can't rename variables near `eval`; linters and type checkers can't
  analyse it.

Alternatives: `JSON.parse` for data, a lookup object instead of building function names, and
(if you truly need dynamic code, like a REPL) `new Function("a", "b", "return a + b")`, which
runs in global scope only. It is still subject to CSP.

### `with`

`with (obj) { ... }` adds `obj`'s properties to the scope chain.

```js
// Sloppy mode only
// with (Math) { console.log(max(1, 2), PI); } // → 2 3.14159...
```

Why it's banned in strict mode: inside `with`, the meaning of every identifier depends on
**runtime** properties of `obj`. `with (o) { x = 1 }` might set `o.x` or a global `x`. Code is
ambiguous to read and impossible to optimise. Use destructuring instead:
`const { max, PI } = Math;`.

## The gauntlet: 25 snippets

Cover the answers and predict each output. Answers and explanations follow the list.

```js
// 1
console.log(typeof null, typeof undefined, typeof NaN);

// 2
console.log([1, 2, 3] + [4, 5]);

// 3
console.log(["10", "10", "10"].map(parseInt));

// 4
console.log(Array(3).length, [3].length, Array(3, 4));

// 5
console.log(NaN === NaN, Object.is(NaN, NaN), [NaN].includes(NaN), [NaN].indexOf(NaN));

// 6
console.log(0 === -0, Object.is(0, -0), 1 / -0);

// 7
function f7() {
  return
  { ok: true };
}
console.log(f7());

// 8
const a8 = [1, 2, 3];
a8[10] = 11;
console.log(a8.length, a8.filter(() => true).length);

// 9
console.log((1, 2, 3), void "hi");

// 10
console.log(typeof typeof 1);

// 11
console.log(!!"0", !!"", !!" ", !![], !!{});

// 12
console.log([] == ![]);

// 13
console.log(null == 0, null >= 0, undefined == null);

// 14
console.log(9007199254740992 === 9007199254740993);

// 15
console.log("b" + "a" + +"a" + "a");

// 16
let x16 = 1;
{
  try { console.log(x16); } catch (e) { console.log(e.name); }
  let x16 = 2;
}

// 17
console.log([..."hello"].length, "😀".length, [..."😀"].length);

// 18
const o18 = { get v() { return {}; } };
console.log(o18.v === o18.v);

// 19
console.log([1, 2, 3].at(-1), [1, 2, 3][-1]);

// 20
outer: for (let i = 0; i < 3; i++) {
  for (let j = 0; j < 3; j++) {
    if (j === 1) continue outer;
    if (i === 2) break outer;
    console.log(i, j);
  }
}

// 21
console.log(Math.max(), Math.min());

// 22
console.log([10, 1, 2].sort(), [10, 1, 2].sort((a, b) => a - b));

// 23
const k23 = {};
const b23 = { key: "b" };
const c23 = { key: "c" };
k23[b23] = 123;
k23[c23] = 456;
console.log(k23[b23]);

// 24
console.log(1 < 2 < 3, 3 > 2 > 1);

// 25
var name25 = "outer";
(function () {
  console.log(name25);
  var name25 = "inner";
})();
```

### Answers

| # | Output | Why |
|---|--------|-----|
| 1 | `object undefined number` | `typeof null` bug; `NaN` is a number |
| 2 | `1,2,34,5` | Arrays become strings `"1,2,3"` + `"4,5"` |
| 3 | `[10, NaN, 2]` | Radix 0 → 10, radix 1 invalid, radix 2 → `"10"` = 2 |
| 4 | `3 1 [3, 4]` | One numeric arg = length; two args = elements |
| 5 | `false true true -1` | `===`/`indexOf` fail on NaN; `Object.is`/`includes` work |
| 6 | `true false -Infinity` | `===` ignores the sign of zero |
| 7 | `undefined` | ASI inserts `;` after `return` |
| 8 | `11 4` | Holes at 3–9 count in length but `filter` skips them |
| 9 | `3 undefined` | Comma returns last; `void` returns `undefined` |
| 10 | `string` | `typeof 1` is the string `"number"` |
| 11 | `true false true true true` | Only `""` is falsy here; `"0"`, `" "`, `[]`, `{}` are truthy |
| 12 | `true` | `![]` → `false` → `0`; `[]` → `""` → `0`; `0 == 0` |
| 13 | `false true true` | `null` only `==` `undefined`; but `>=` converts null to `0` |
| 14 | `true` | Beyond 2^53 both literals round to the same float |
| 15 | `baNaNa` | `+"a"` is `NaN`, concatenated as a string |
| 16 | `ReferenceError` | Block's `let x16` shadows the outer one; read is in its TDZ |
| 17 | `5 2 1` | The emoji is 2 UTF-16 code units but 1 code point |
| 18 | `false` | Each getter call creates a new object |
| 19 | `3 undefined` | `at` supports negatives; `[-1]` is the property `"-1"` |
| 20 | `0 0` then `1 0` | `continue outer` skips j=1,2; `break outer` stops at i=2 |
| 21 | `-Infinity Infinity` | Identity values for max/min of nothing |
| 22 | `[1, 10, 2] [1, 2, 10]` | Default sort compares strings |
| 23 | `456` | Both object keys become `"[object Object]"` |
| 24 | `true false` | `(1<2)<3` → `true<3` → `1<3`; `(3>2)>1` → `true>1` → `1>1` |
| 25 | `undefined` | Inner `var name25` is hoisted inside the IIFE, shadowing outer |

## Practice

:::question Q1. Name five things that behave differently in strict mode.
**Answer:** Assigning to undeclared variables throws; `this` in plain calls is `undefined`;
writes to read-only or non-extensible targets throw; `with` and legacy octal literals are
syntax errors; `arguments` is no longer aliased to parameters; duplicate parameter names are
errors; `eval` gets its own scope.
:::

:::question Q2. What arguments does a template tag function receive?
**Answer:** First, an array of the static string parts (frozen, with a `.raw` array of
unprocessed text, and identical for every evaluation of that call site). Then each interpolated
value as a separate argument. There's always one more string than values.
:::

:::question Q3. Why does `["1", "2", "3"].map(parseInt)` return `[1, NaN, NaN]`?
**Answer:** `map` passes `(value, index, array)`, so `parseInt` receives the index as its radix:
`parseInt("1", 0)` → 1 (auto radix), `parseInt("2", 1)` → NaN (invalid radix),
`parseInt("3", 2)` → NaN (`3` isn't a binary digit). Use `map(Number)` or pass radix 10.
:::

:::question Q4. What is the difference between a hole and `undefined` in an array?
**Answer:** A hole means the index has no property at all (`i in arr` is false); `undefined`
means the property exists with value `undefined`. Methods like `forEach`, `map`, `filter` and
`reduce` skip holes, while `for...of`, spread and `Array.from` treat them as `undefined`.
:::

:::question Q5. How do you compare decimal numbers safely?
**Answer:** Don't use `===` on computed floats. Compare with a tolerance
(`Math.abs(a - b) < Number.EPSILON` for values near 1, or a relative epsilon), work in integers
(cents) for money, and use `BigInt` for integers beyond `Number.MAX_SAFE_INTEGER`.
:::

:::question Q6. Why is `eval` discouraged?
**Answer:** It's a security risk (code injection, blocked by strict CSPs), it prevents engine
optimisations because direct eval can access and create local variables, and it breaks
minification and static analysis. Use `JSON.parse`, lookup tables, or in rare cases
`new Function`.
:::

:::question Q7. What does this return and why: `const make = () => { id: 1 };`
**Answer:** `make()` returns `undefined`. The braces are parsed as a function body, and `id:` is
a label for the expression statement `1`. Wrap in parentheses: `() => ({ id: 1 })`.
:::

:::exercise Write a `dedent` template tag
Create a tag `dedent` that removes common leading indentation and the first/last empty lines, so
multi-line template literals can be indented with the code.

**Solution**

```js
function dedent(strings, ...values) {
  const raw = strings.reduce(
    (acc, s, i) => acc + s + (i < values.length ? values[i] : ""),
    ""
  );
  const lines = raw.replace(/^\n/, "").replace(/\n[ \t]*$/, "").split("\n");
  const indents = lines
    .filter((l) => l.trim().length > 0)
    .map((l) => l.match(/^[ \t]*/)[0].length);
  const min = indents.length ? Math.min(...indents) : 0;
  return lines.map((l) => l.slice(min)).join("\n");
}

const name = "Ana";
const text = dedent`
    Hello ${name},
      Welcome aboard!
    Bye
  `;
console.log(text);
// → "Hello Ana,\n  Welcome aboard!\nBye"
```

Why it works: we join the pieces, trim the leading and trailing blank lines, find the smallest
indentation among non-empty lines, and slice it off every line.
:::

:::exercise Safe number parsing
Write `toNumber(input)` that returns a finite number or `null`, rejecting `""`, `"12px"`,
`null`, `undefined`, `NaN`, `Infinity`, booleans and arrays.

**Solution**

```js
function toNumber(input) {
  if (typeof input === "number") return Number.isFinite(input) ? input : null;
  if (typeof input !== "string") return null;
  const trimmed = input.trim();
  if (trimmed === "") return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

console.log(toNumber("42"), toNumber(" 3.5 "), toNumber("1e3"));      // → 42 3.5 1000
console.log(toNumber(""), toNumber("12px"), toNumber(null));          // → null null null
console.log(toNumber(true), toNumber([5]), toNumber("Infinity"));     // → null null null
```

Why it works: we only accept numbers and strings (no implicit `[5]` → 5 or `true` → 1), reject
empty strings (which `Number` turns into 0), and use `Number` (all-or-nothing) instead of
`parseInt` (which accepts prefixes).
:::

:::exercise Find the bugs
Each line below contains a classic trap. Explain and fix each.

```js
const ids = ["7", "8", "9"].map(parseInt);
const grid = Array(3).map(() => Array(3).fill(0));
const isEmpty = (v) => typeof v === "object" && Object.keys(v).length === 0;
const total = 0.1 + 0.2 === 0.3 ? "ok" : "precision";
```

**Solution**

```js
// 1. parseInt receives the index as radix → [7, NaN, NaN]
const ids = ["7", "8", "9"].map(Number); // → [7, 8, 9]

// 2. map skips holes → grid is [ <3 empty items> ]
const grid = Array.from({ length: 3 }, () => Array(3).fill(0)); // 3 separate rows

// 3. typeof null is "object" → Object.keys(null) throws TypeError
const isEmpty = (v) => v !== null && typeof v === "object" && Object.keys(v).length === 0;

// 4. floating point → compare with tolerance
const total = Math.abs(0.1 + 0.2 - 0.3) < Number.EPSILON ? "ok" : "precision"; // "ok"
```

Why it works: each fix addresses the root cause: argument mismatch, holes, the `typeof null`
quirk, and IEEE-754 rounding. Note `Array(3).fill(Array(3).fill(0))` would also be wrong: all
rows would be the **same** array.
:::

:::remember
- Modules and classes are strict: undeclared assignments, bad writes and `with` throw.
- Tagged templates receive `(strings, ...values)`; use them to escape HTML, build SQL params,
  CSS-in-JS and more.
- ASI won't save you after `return` or before lines starting with `(`, `[` or `` ` ``.
- Comma returns the last value; `void` returns `undefined`; labels let `break` exit nested
  loops.
- `NaN !== NaN`, `-0 === 0`; use `Number.isNaN` and `Object.is`. `typeof null` is `"object"`.
- `Array(3)` has holes; `map` skips holes; build arrays with `Array.from({ length })`.
- Never `map(parseInt)`; pass strings and radix 10, or use `Number`.
- Floats are approximate: use integer cents, tolerances, `Intl` formatting, and `BigInt`.
- Avoid `eval` and `with`: security, performance and readability.
:::
