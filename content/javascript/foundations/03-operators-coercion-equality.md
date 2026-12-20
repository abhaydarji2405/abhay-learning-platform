# Operators, Type Coercion & Equality

:::goals
- Use arithmetic, assignment, comparison and logical operators confidently
- Understand short-circuiting and why `&&` and `||` return values, not just booleans
- Use `??`, `?.` and the logical assignment operators `||=`, `&&=`, `??=`
- Explain `==` vs `===` using the real coercion rules (ToPrimitive, ToNumber, ToString)
- Handle the strange values `NaN` and `-0`, and know when to use `Object.is`
- Memorise the complete falsy list
- Solve classic coercion puzzles like `[] + {}` and `[] == ![]` by reasoning, not guessing
:::

## Operators at a Glance

:::eli10 Operators are the verbs of maths and logic
Values are the nouns (`5`, `"cat"`, `true`). **Operators** are little action symbols
that do something with them: `+` adds, `>` compares, `!` flips yes to no. An expression
like `5 + 3` is a tiny sentence: "five plus three".
:::

| Group | Operators |
|-------|-----------|
| Arithmetic | `+ - * / % **` `++ --` unary `+ -` |
| Assignment | `= += -= *= /= %= **=` `||= &&= ??=` |
| Comparison | `== != === !==` `< > <= >=` |
| Logical | `&& || !` `??` |
| Other | `?.` `?:` `typeof` `instanceof` `in` `delete` `void` `,` |
| Bitwise | `& | ^ ~ << >> >>>` |

## Arithmetic Operators

```js
console.log(7 + 2);    // → 9
console.log(7 - 2);    // → 5
console.log(7 * 2);    // → 14
console.log(7 / 2);    // → 3.5   (no integer division; use Math.trunc)
console.log(7 % 2);    // → 1     (remainder)
console.log(2 ** 10);  // → 1024  (exponent, ES2016)
console.log(-7 % 3);   // → -1    (sign follows the left operand)
```

:::warning `%` is remainder, not modulo
In maths, "-7 mod 3" is `2`. JavaScript's `%` keeps the sign of the left side, giving `-1`.
For a true modulo (useful for wrapping indexes in carousels), use:

```js
const mod = (n, m) => ((n % m) + m) % m;
console.log(mod(-1, 5)); // → 4   (wraps to the last slide)
```
:::

### Increment and decrement

```js
let a = 5;
console.log(a++); // → 5  (postfix: return old value, then add)
console.log(a);   // → 6
console.log(++a); // → 7  (prefix: add first, then return)
```

### Unary plus and minus

Unary `+` converts a value to a number. It is the shortest way to write `Number(x)`.

```js
console.log(+"42");     // → 42
console.log(+"");       // → 0
console.log(+"4px");    // → NaN
console.log(+true);     // → 1
console.log(-"3");      // → -3
```

## Assignment Operators

```js
let total = 10;
total += 5;   // total = total + 5   → 15
total -= 3;   // → 12
total *= 2;   // → 24
total /= 4;   // → 6
total **= 2;  // → 36
total %= 5;   // → 1
```

Assignment is itself an expression that returns the assigned value, which allows chains:

```js
let x, y;
x = y = 3;          // y = 3 runs first, returns 3, then x = 3
console.log(x, y);  // → 3 3
```

## Comparison Operators

```js
console.log(5 > 3);       // → true
console.log(5 >= 5);      // → true
console.log("apple" < "banana"); // → true (dictionary order by UTF-16 code units)
console.log("Z" < "a");   // → true (uppercase letters have smaller codes)
console.log("10" < "9");  // → true (both strings: compares "1" vs "9")
console.log(10 < "9");    // → false (one number: "9" becomes 9)
```

:::warning Comparing strings of digits
If **both** sides are strings, `<` compares character by character, so `"10" < "9"`. Data
from inputs and URLs is always a string; convert it with `Number()` before comparing.
:::

```js
console.log(1 < 2 < 3);   // → true   (1 < 2 → true → true < 3 → 1 < 3 → true)
console.log(3 > 2 > 1);   // → false  (3 > 2 → true → true > 1 → 1 > 1 → false)
```

Comparisons are evaluated left to right, and the boolean result gets coerced to a number.
Write `a < b && b < c` instead.

## Logical Operators and Short-Circuiting

:::eli10 The lazy gatekeepers
`&&` is a gatekeeper who says: "I'll check the first thing. If it's **bad**, I stop right
there and give it to you. If it's good, I give you the second thing."

`||` says: "I'll check the first thing. If it's **good**, I give it to you right away. If
not, I give you the second thing."

Neither checks more than it needs to. That laziness is called **short-circuiting**.
:::

The key fact many people miss: `&&` and `||` **return one of the original values**, not
necessarily `true` or `false`.

```js
console.log(true && "hello");  // → "hello"  (first truthy → return second)
console.log(0 && "hello");     // → 0        (first falsy → return it)
console.log("" || "default");  // → "default"
console.log("Ana" || "default"); // → "Ana"
console.log(null || 0 || "x"); // → "x"      (first truthy, or the last value)
console.log(1 && 2 && 3);      // → 3        (all truthy → the last value)
console.log(!"hello");         // → false
console.log(!!"hello");        // → true     (double NOT = convert to boolean)
```

| Expression | Returns |
|------------|---------|
| `a && b` | `a` if `a` is falsy, otherwise `b` |
| `a || b` | `a` if `a` is truthy, otherwise `b` |
| `!a` | always a boolean |

Short-circuiting means the right side **doesn't run** if it isn't needed:

```js
const user = null;
user && console.log(user.name);   // nothing runs, no error

function loadConfig() {
  console.log("loading...");
  return { theme: "dark" };
}
const cached = { theme: "light" };
const config = cached || loadConfig(); // loadConfig never called
```

:::tip Common patterns (React uses these a lot)
```js
// Guard: only call if it exists
callback && callback();

// Conditional rendering in JSX
// {isLoggedIn && <Dashboard />}

// Fallback value
const title = props.title || "Untitled";
```
:::

:::warning `&&` in JSX with numbers
`{items.length && <List />}` renders the number `0` when the list is empty, because `&&`
returns the falsy `0` itself and React renders numbers. Use
`{items.length > 0 && <List />}`.
:::

## Nullish Coalescing `??`

:::eli10 Only replace what's truly missing
`||` replaces anything "bad-looking": `0`, `""`, `false`, `null`, `undefined`. But what if
`0` is a real answer, like "volume is 0"? `??` is pickier: it only replaces **`null` or
`undefined`**, the truly missing values.
:::

```js
const volume = 0;
console.log(volume || 50);  // → 50  (wrong! 0 was a valid setting)
console.log(volume ?? 50);  // → 0   (correct)

console.log("" ?? "x");     // → ""
console.log(false ?? true); // → false
console.log(null ?? "x");   // → "x"
console.log(undefined ?? "x"); // → "x"
```

:::warning Mixing `??` with `&&` or `||`
You can't combine `??` with `&&` or `||` without parentheses. It's a `SyntaxError` on
purpose, to avoid confusing precedence:

```js
// a || b ?? c        → SyntaxError
(a || b) ?? c;        // OK
```
:::

## Optional Chaining `?.`

:::eli10 Knock before you open
Normally, if you try to open a door inside a room that doesn't exist, you crash.
`?.` knocks first: "Is anything here?" If the answer is `null` or `undefined`, it quietly
gives back `undefined` instead of crashing.
:::

```js
const order = { customer: { address: null } };

console.log(order.customer.address.city);
// → TypeError: Cannot read properties of null (reading 'city')

console.log(order.customer.address?.city);   // → undefined
console.log(order.payment?.card?.last4);     // → undefined

// Works for brackets and function calls too
const key = "name";
console.log(order.customer?.[key]);          // → undefined
order.onSave?.();                            // call only if it exists
const first = order.items?.[0];              // safe array access
```

:::concept How `?.` short-circuits
If the part before `?.` is `null` or `undefined`, **the rest of the chain is skipped**,
including function calls and other property reads in the same chain.

```js
let calls = 0;
const obj = null;
obj?.a.b.c(calls++);  // whole chain skipped, no error
console.log(calls);    // → 0
```

But the check is only for `null`/`undefined`. `0?.toFixed(1)` works normally (`"0.0"`),
because `0` is a real value.
:::

:::tip Combine `?.` and `??`
```js
const city = order.customer?.address?.city ?? "Unknown";
```
Don't sprinkle `?.` everywhere "just in case": it hides bugs where data should exist. Use it
where a value is **legitimately** optional.
:::

## Logical Assignment: `||=`, `&&=`, `??=`

ES2021 combined logical operators with assignment. The assignment only happens when
needed (it short-circuits too).

```js
const options = { retries: 0, title: "", debug: null };

options.title ||= "Untitled";  // assign if falsy     → "Untitled"
options.retries ??= 3;          // assign if null/undef → stays 0
options.debug ??= false;        // → false
options.title &&= options.title.toUpperCase(); // assign if truthy → "UNTITLED"

console.log(options);
// → { retries: 0, title: "UNTITLED", debug: false }
```

| Operator | Means | Assigns when `a` is |
|----------|-------|---------------------|
| `a ||= b` | `a || (a = b)` | falsy |
| `a &&= b` | `a && (a = b)` | truthy |
| `a ??= b` | `a ?? (a = b)` | `null` or `undefined` |

```js
// Lazy cache initialisation
const cache = {};
function getList(key) {
  cache[key] ??= [];   // create the array only the first time
  return cache[key];
}
getList("a").push(1);
getList("a").push(2);
console.log(cache);    // → { a: [1, 2] }
```

## Truthy and Falsy

:::eli10 Yes-ish and no-ish
When JavaScript needs a yes/no answer (in an `if`, `&&`, `||`, `!`), it squints at the
value and decides whether it feels like "yes" (**truthy**) or "no" (**falsy**). There's a
short list of no-ish values. **Everything else** is yes-ish.
:::

The complete falsy list (memorise it; there are only 8):

| Falsy value | Type |
|-------------|------|
| `false` | boolean |
| `0` | number |
| `-0` | number |
| `0n` | bigint |
| `""` (empty string) | string |
| `null` | null |
| `undefined` | undefined |
| `NaN` | number |

Everything else is truthy, including these surprises:

```js
Boolean("0");        // → true   (non-empty string)
Boolean("false");    // → true
Boolean(" ");        // → true   (a space is a character)
Boolean([]);         // → true   (every object is truthy)
Boolean({});         // → true
Boolean(function(){}); // → true
Boolean(-1);         // → true
Boolean(Infinity);   // → true
Boolean(new Boolean(false)); // → true (a wrapper object!)
```

:::note `document.all`
There is exactly one object that is falsy: the legacy browser value `document.all`. It
exists only for compatibility with ancient websites. You'll never need it, but now you know
why the spec says "almost every object".
:::

## Type Coercion

:::eli10 The automatic translator
Sometimes you ask JavaScript to do something with two values that don't match, like adding
a number to a word. Instead of refusing, JavaScript quietly **translates** one of them so
the operation can happen. That automatic translating is called **coercion**. It's
helpful when you expect it and confusing when you don't.
:::

**Explicit** conversion is when you do it on purpose: `Number("5")`, `String(5)`,
`Boolean(x)`. **Implicit** coercion is when an operator does it for you: `"5" * 2`.

### The three conversions

The spec defines abstract operations that every operator uses.

**ToNumber**

| Input | Result |
|-------|--------|
| `undefined` | `NaN` |
| `null` | `0` |
| `true` / `false` | `1` / `0` |
| `""` or `"   "` | `0` |
| `" 42 "` | `42` (whitespace trimmed) |
| `"42px"` | `NaN` |
| `"0x1A"` | `26` |
| Symbol | `TypeError` |
| BigInt | `TypeError` with unary `+`; use `Number(10n)` |
| Object | ToPrimitive (hint "number"), then ToNumber |

**ToString**

| Input | Result |
|-------|--------|
| `undefined` / `null` | `"undefined"` / `"null"` |
| `true` | `"true"` |
| `-0` | `"0"` |
| `[1, 2]` | `"1,2"` |
| `[]` | `""` |
| `[null]`, `[undefined]` | `""` |
| `{}` | `"[object Object]"` |
| Symbol | `TypeError` implicitly; `String(sym)` works |

**ToBoolean**: the truthy/falsy table above.

### ToPrimitive: how objects become primitives

:::concept The ToPrimitive algorithm
When an operator needs a primitive from an object, it calls **ToPrimitive(obj, hint)**.
The hint is `"number"`, `"string"` or `"default"`.

1. If the object has a `[Symbol.toPrimitive]` method, call it with the hint. Use the
   result (it must be a primitive, or `TypeError`).
2. Otherwise, if the hint is `"string"`, try `toString()` then `valueOf()`.
3. Otherwise (hint `"number"` or `"default"`), try `valueOf()` then `toString()`.
4. The first method that returns a primitive wins. If neither does, `TypeError`.

Which hint is used:

- `"string"`: template literals, `String(obj)`, using an object as a property key.
- `"number"`: maths operators `- * / %`, unary `+`, comparisons `< >`.
- `"default"`: binary `+` and `==`. Ordinary objects treat it like `"number"`;
  `Date` treats it like `"string"`.

For plain objects and arrays, `valueOf()` returns the object itself (not a primitive), so
`toString()` decides the result: `"[object Object]"` for objects, comma-joined items for
arrays.
:::

```js
const price = {
  amount: 99,
  valueOf() { return this.amount; },
  toString() { return `₹${this.amount}`; },
};

console.log(price * 2);     // → 198        (hint number → valueOf)
console.log(`${price}`);    // → "₹99"      (hint string → toString)
console.log(price + 1);     // → 100        (hint default → valueOf for plain objects)

const temp = {
  [Symbol.toPrimitive](hint) {
    return hint === "string" ? "25°C" : 25;
  },
};
console.log(`${temp}`, temp + 5, temp * 2); // → 25°C 30 50
```

### The `+` operator: strings win

Binary `+` is special because it does two jobs: adding numbers and joining strings.

1. ToPrimitive both sides (hint `"default"`).
2. If **either** side is now a string, convert both to strings and **concatenate**.
3. Otherwise, convert both to numbers and **add**.

```js
console.log(1 + 2);         // → 3
console.log("1" + 2);       // → "12"
console.log(1 + 2 + "3");   // → "33"   (left to right: 3 + "3")
console.log("1" + 2 + 3);   // → "123"
console.log(true + 1);      // → 2
console.log(null + 1);      // → 1      (null → 0)
console.log(undefined + 1); // → NaN
console.log([1, 2] + [3]);  // → "1,23" (arrays → strings)
```

All the other maths operators (`- * / % **`) only do numbers:

```js
console.log("10" - 2);   // → 8
console.log("10" * "2"); // → 20
console.log("abc" - 1);  // → NaN
console.log([2] * [3]);  // → 6   ("2" * "3")
```

:::tip Convert explicitly at the edges
Read values from forms, URLs and storage, then convert them **once**, right away:
`const qty = Number(input.value);`. After that, your code works with real numbers and
coercion surprises disappear.
:::

## Equality: `==` vs `===`

:::eli10 Strict twin check vs relaxed check
`===` (strict equality) asks: "Are these **exactly** the same type **and** the same value?"
No translating allowed.

`==` (loose equality) says: "Let me translate them into the same type first, then
compare." Its translation rules are surprising, so most teams just use `===`.
:::

### Strict equality `===`

1. Different types → `false`.
2. Same type → compare values. Objects: same reference?
3. Two exceptions: `NaN === NaN` is `false`; `+0 === -0` is `true`.

```js
console.log(5 === 5);        // → true
console.log(5 === "5");      // → false
console.log(null === undefined); // → false
console.log({} === {});      // → false
console.log(NaN === NaN);    // → false
```

### Loose equality `==`: the real algorithm

:::concept IsLooselyEqual(x, y), simplified
1. Same type → behave like `===`.
2. `null == undefined` → `true`. `null` or `undefined` compared with **anything else** →
   `false`. (No conversion happens for them.)
3. Number vs String → convert the string to a number.
4. BigInt vs String → convert the string to a BigInt.
5. If either is a Boolean → convert the boolean to a number (`true` → 1, `false` → 0),
   then compare again.
6. Object vs primitive (string, number, bigint, symbol) → ToPrimitive the object, then
   compare again.
7. BigInt vs Number → compare their mathematical values.
8. Otherwise → `false`.
:::

```js
console.log(1 == "1");          // → true   (string → number)
console.log(0 == "");           // → true   ("" → 0)
console.log("0" == false);      // → true   (false → 0, "0" → 0)
console.log(null == undefined); // → true   (special rule)
console.log(null == 0);         // → false  (null only equals undefined)
console.log(undefined == 0);    // → false
console.log([1] == 1);          // → true   ([1] → "1" → 1)
console.log([1, 2] == "1,2");   // → true
console.log(NaN == NaN);        // → false
```

:::warning `null >= 0` is true but `null == 0` is false
Relational operators (`<`, `>=`) use ToNumber, so `null` becomes `0` and `0 >= 0` is
`true`. But `==` has the special rule that `null` only equals `null` or `undefined`. This
inconsistency is a classic trick question.
:::

:::tip The one good use of `==`
`value == null` is a short, readable way to check for **both** `null` and `undefined`:

```js
if (value == null) { /* value is null or undefined */ }
```
Many style guides (and ESLint's `eqeqeq` rule with the `"smart"` option) allow exactly
this one case and require `===` everywhere else.
:::

## `NaN`, `-0` and `Object.is`

### `NaN`

`NaN` ("Not a Number") is a **number** value meaning "this maths failed". It is the only
value in JavaScript that is **not equal to itself**.

```js
const result = Number("hello");
console.log(result);               // → NaN
console.log(result === NaN);       // → false (never works!)
console.log(Number.isNaN(result)); // → true  (correct check)
console.log(result !== result);    // → true  (the old trick)

// isNaN (global) coerces first, which is misleading:
console.log(isNaN("hello"));        // → true  ("hello" → NaN)
console.log(Number.isNaN("hello")); // → false (it's a string, not NaN)
```

`NaN` spreads: any maths with `NaN` gives `NaN`. (One curiosity: `NaN ** 0` is `1`.)

### Negative zero

JavaScript numbers have both `+0` and `-0`. They look and compare the same, but behave
differently in a few places.

```js
console.log(-0 === 0);       // → true
console.log(1 / 0);          // → Infinity
console.log(1 / -0);         // → -Infinity
console.log(String(-0));     // → "0"
console.log(Math.round(-0.4)); // → -0
console.log(Object.is(-0, 0)); // → false
```

Where it matters: direction of movement in animations and games (a velocity that reached
zero from the negative side), or `Math.sign` results.

### `Object.is`: SameValue equality

`Object.is(a, b)` is like `===` with the two exceptions fixed.

| Comparison | `==` | `===` | `Object.is` |
|------------|------|-------|-------------|
| `NaN, NaN` | false | false | **true** |
| `0, -0` | true | true | **false** |
| `"1", 1` | true | false | false |
| `null, undefined` | true | false | false |

:::concept Four equality algorithms
The spec actually has four:

1. **IsLooselyEqual** (`==`).
2. **IsStrictlyEqual** (`===`, `indexOf`, `switch`).
3. **SameValue** (`Object.is`). React uses this to compare state and props.
4. **SameValueZero**: like SameValue but treats `0` and `-0` as equal. Used by
   `includes`, `Map`, `Set`. That's why `[NaN].includes(NaN)` is `true` while
   `[NaN].indexOf(NaN)` is `-1`.
:::

```js
console.log([NaN].includes(NaN)); // → true  (SameValueZero)
console.log([NaN].indexOf(NaN));  // → -1    (strict equality)
console.log(new Set([NaN, NaN]).size); // → 1
```

## Operator Precedence

When an expression has several operators, **precedence** decides which runs first, and
**associativity** decides the order for operators of equal precedence.

```js
console.log(2 + 3 * 4);       // → 14   (* before +)
console.log((2 + 3) * 4);     // → 20
console.log(2 ** 3 ** 2);     // → 512  (** is right-associative: 2 ** 9)
console.log(!true || true);   // → true (! first)
console.log(1 || 0 && 0);     // → 1    (&& binds tighter than ||)
```

Rough order from highest to lowest: grouping `()` → member access `.` `[]` `?.` → calls →
`new` → postfix `++` → unary `! + - typeof ++x` → `**` → `* / %` → `+ -` →
`< > <= >= in instanceof` → `== != === !==` → `&&` → `|| ??` → `?:` → assignment → `,`.

:::tip When in doubt, add parentheses
Nobody remembers the whole table. Parentheses cost nothing and make intent clear to the
next reader.
:::

:::warning Unary minus and `**`
`-2 ** 2` is a `SyntaxError` because it's ambiguous. Write `(-2) ** 2` (→ 4) or
`-(2 ** 2)` (→ -4).
:::

## Classic Coercion Puzzles, Solved Step by Step

These puzzles are popular because they test whether you understand the rules. Solve each
by applying the algorithms above.

### `[] + {}`

1. `+` with objects → ToPrimitive both (hint default).
2. `[]` → `valueOf` returns the array (not primitive) → `toString()` → `""`.
3. `{}` → `toString()` → `"[object Object]"`.
4. One side is a string → concatenate: `"" + "[object Object]"`.

```js
console.log([] + {}); // → "[object Object]"
console.log([] + []); // → ""
```

:::note `{} + []` in the console
Typed at the **start of a statement**, `{}` is parsed as an empty **block**, not an object,
leaving `+[]`, which is `0`. Inside an expression, like `console.log({} + [])`, it gives
`"[object Object]"`.
:::

### `[] == ![]`

1. `![]`: `[]` is truthy, so `![]` is `false`. Now: `[] == false`.
2. Boolean operand → convert to number: `[] == 0`.
3. Object vs number → ToPrimitive `[]` → `""`. Now: `"" == 0`.
4. String vs number → `Number("")` is `0`. Now: `0 == 0` → `true`.

```js
console.log([] == ![]); // → true  (an array "equals" its own negation)
```

### More puzzles

```js
console.log("b" + "a" + +"a" + "a"); // → "baNaNa"  (+"a" is NaN)
console.log(true + true + true);     // → 3
console.log("3" - - "3");            // → 6     (3 - (-3))
console.log([] == "");               // → true  ("" == "")
console.log([0] == false);           // → true  ("0" == 0 → 0 == 0)
console.log([null] == "");           // → true  ([null] → "")
console.log(+[]);                    // → 0
console.log(+{});                    // → NaN   ("[object Object]" → NaN)
console.log(0.1 + 0.2 === 0.3);      // → false (floating point, Chapter 7)
console.log(typeof (1 / 0));         // → "number"
console.log("5" + 3 - 3);            // → 50    ("53" - 3)
```

:::tip How to avoid all of this in real code
- Always use `===` and `!==` (except `== null` if your team allows it).
- Convert types explicitly at input boundaries.
- Turn on ESLint `eqeqeq` and use TypeScript: most of these puzzles become compile errors.
:::

## Other Useful Operators

```js
// Ternary: condition ? ifTrue : ifFalse
const label = stock > 0 ? "In stock" : "Sold out";

// typeof and instanceof
typeof "x";                    // → "string"
[] instanceof Array;           // → true

// in: does the property exist (own or inherited)?
"length" in [];                // → true

// delete: remove an object property
const o = { a: 1, b: 2 };
delete o.a;                    // → true, o is now { b: 2 }

// void: evaluate and return undefined
void 0;                        // → undefined

// Comma: evaluate left to right, return the last
const n = (1, 2, 3);           // → 3
```

:::concept Bitwise operators in practice
Bitwise operators convert numbers to **32-bit signed integers**. You'll see them in
permission flags and low-level code:

```js
const READ = 1, WRITE = 2, EXEC = 4;    // 001, 010, 100
let perms = READ | WRITE;               // 011 → 3
console.log((perms & WRITE) !== 0);     // → true
perms &= ~WRITE;                        // remove WRITE → 1
console.log(5 >>> 0, -1 >>> 0);         // → 5 4294967295 (unsigned)
```

Old code uses `~~x` or `x | 0` to truncate decimals. Avoid it: it breaks for numbers above
2^31. Use `Math.trunc(x)`.
:::

## Practice

:::question Q1. What do `&&` and `||` return?
**Answer:** One of their operands, not necessarily a boolean. `a && b` returns `a` if `a`
is falsy, otherwise `b`. `a || b` returns `a` if `a` is truthy, otherwise `b`. Both
short-circuit: the right side isn't evaluated if the left side decides the result.
:::

:::question Q2. What's the difference between `||` and `??`?
**Answer:** `||` falls back when the left side is any **falsy** value (`0`, `""`, `false`,
`NaN`, `null`, `undefined`). `??` falls back **only** for `null` or `undefined`. Use `??`
for defaults when `0`, `""` or `false` are valid values (counts, empty text, toggles).
:::

:::question Q3. List all falsy values.
**Answer:** `false`, `0`, `-0`, `0n`, `""`, `null`, `undefined`, `NaN`. (Plus the legacy
`document.all` in browsers.) Everything else, including `"0"`, `"false"`, `[]` and `{}`, is
truthy.
:::

:::question Q4. What does this print?
```js
console.log(1 + "2" + 3);
console.log(1 + 2 + "3");
console.log("4" - 1 + "1");
```
**Answer:** `"123"`, `"33"`, `"31"`. Evaluation goes left to right. Once a string appears,
`+` concatenates. In the third line `"4" - 1` is the number `3` (minus only does numbers),
then `3 + "1"` is `"31"`.
:::

:::question Q5. Walk through why `[] == ![]` is `true`.
**Answer:** `![]` is `false` (arrays are truthy). `[] == false` → boolean becomes number:
`[] == 0`. Object vs number → ToPrimitive(`[]`) is `""`: `"" == 0`. String vs number →
`Number("")` is `0`: `0 == 0` → `true`.
:::

:::question Q6. How do you reliably check for `NaN`? Why does `x === NaN` fail?
**Answer:** Use `Number.isNaN(x)` (or `Object.is(x, NaN)`). `NaN` is the only value not
equal to itself, so `x === NaN` is always `false`. Avoid the global `isNaN`, which coerces
first: `isNaN("abc")` is `true` even though `"abc"` isn't `NaN`.
:::

:::question Q7. When is `Object.is` different from `===`?
**Answer:** In exactly two cases: `Object.is(NaN, NaN)` is `true` (but `===` gives
`false`), and `Object.is(0, -0)` is `false` (but `===` gives `true`). React uses
`Object.is` to decide whether state changed.
:::

:::question Q8. What does this print?
```js
const settings = { count: 0, name: "" };
settings.count ||= 10;
settings.name ??= "Guest";
console.log(settings);
```
**Answer:** `{ count: 10, name: "" }`. `||=` assigns because `0` is falsy. `??=` does not
assign because `""` is not `null` or `undefined`.
:::

:::question Q9. Why is `null >= 0` true while `null == 0` is false?
**Answer:** Relational operators convert both sides with ToNumber, so `null` becomes `0`
and `0 >= 0` is `true`. Loose equality has a special rule: `null` and `undefined` are only
equal to each other and nothing else, so `null == 0` is `false` without any conversion.
:::

:::exercise Safe nested getter
Write `get(obj, path, fallback)` that reads a nested value from a dot path like
`"user.address.city"` and returns `fallback` if any step is `null` or `undefined`. A value
of `0` or `""` must be returned as-is.

**Solution**

```js
function get(obj, path, fallback) {
  const keys = path.split(".");
  let current = obj;
  for (const key of keys) {
    current = current?.[key];
    if (current === undefined) break;
  }
  return current ?? fallback;
}

const data = { user: { address: { city: "Delhi", zip: 0 }, nick: "" } };
console.log(get(data, "user.address.city", "N/A"));  // → "Delhi"
console.log(get(data, "user.address.zip", 99));      // → 0
console.log(get(data, "user.nick", "anon"));         // → ""
console.log(get(data, "user.phone.mobile", "none")); // → "none"
```

Why it works: `?.[key]` safely stops on `null`/`undefined`, and `??` only replaces truly
missing values, so `0` and `""` survive.
:::

:::exercise Strict comparison helper with a twist
Write `sameValue(a, b)` that behaves exactly like `Object.is`, using only `===` and
arithmetic.

**Solution**

```js
function sameValue(a, b) {
  if (a === b) {
    // Distinguish +0 from -0: 1/+0 = Infinity, 1/-0 = -Infinity
    return a !== 0 || 1 / a === 1 / b;
  }
  // Only NaN is not equal to itself
  return a !== a && b !== b;
}

console.log(sameValue(NaN, NaN)); // → true
console.log(sameValue(0, -0));    // → false
console.log(sameValue(5, 5));     // → true
console.log(sameValue("5", 5));   // → false
```

Why it works: this is the classic polyfill for `Object.is`. It fixes the two places where
`===` differs from SameValue.
:::

:::exercise Predict and explain
Predict each result, then check in a console. Write one line explaining each.

```js
console.log("" || "a" && "b");
console.log(null ?? (0 || "x"));
console.log([2] * "3" + [1]);
console.log(!!"0" === !!0);
```

**Solution**

```text
"b"     → && runs first: "a" && "b" is "b"; then "" || "b" is "b"
"x"     → null ?? (...) uses the right side; 0 || "x" is "x"
"61"    → [2] * "3" is 6 (numbers only); then 6 + [1] → 6 + "1" → "61"
false   → !!"0" is true (non-empty string), !!0 is false
```

Why it matters: each line combines precedence, short-circuiting and coercion. Reasoning
through the rules beats memorising outputs.
:::

:::remember
- `&&` and `||` return one of their operands and short-circuit; `!` always returns a boolean.
- `??` falls back only for `null`/`undefined`; `||` falls back for every falsy value.
- `?.` stops the whole chain on `null`/`undefined`; combine with `??` for safe defaults.
- `||=`, `&&=`, `??=` assign only when needed.
- There are 8 falsy values: `false`, `0`, `-0`, `0n`, `""`, `null`, `undefined`, `NaN`.
- Binary `+` concatenates if either side becomes a string; all other maths operators convert to numbers.
- Objects become primitives through ToPrimitive: `Symbol.toPrimitive`, then `valueOf`/`toString` depending on the hint.
- Use `===`; `== null` is the only common exception. Use `Number.isNaN` and `Object.is` for edge cases.
:::
