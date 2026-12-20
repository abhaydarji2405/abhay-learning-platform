# Strings, Numbers & Math

:::goals
- Create strings and use template literals, including multi-line text and tagged templates
- Use every everyday string method: `slice`, `substring`, `split`, `includes`, `padStart`, `replaceAll`, `at`, `trim`, `localeCompare` and more
- Understand why strings are immutable and how Unicode and emoji affect `length`
- Understand the `number` type, floating point and why `0.1 + 0.2 !== 0.3`
- Compare decimals safely with `Number.EPSILON` and handle money correctly
- Use `Number` methods, `parseInt`/`parseFloat` correctly and avoid their traps
- Use `Math` helpers, `BigInt` and `Intl.NumberFormat` for real-world formatting
:::

## Strings

:::eli10 A string is a bead necklace of letters
A **string** is a row of characters threaded together like beads on a necklace: `"cat"` is
the beads `c`, `a`, `t`. Each bead has a position number starting at **0**. You can look
at any bead, count the beads, or make a **new** necklace from parts of the old one. But
the beads are glued: you can't swap one bead in the original necklace.
:::

```js
const single = 'Hello';
const double = "Hello";
const backtick = `Hello`;

console.log(single === double);   // → true (same value)
console.log("It's fine");         // mix quotes to avoid escaping
console.log('Say "hi"');
console.log("Line 1\nLine 2");    // \n new line, \t tab, \\ backslash
console.log("Hello".length);      // → 5
console.log("Hello"[1]);          // → "e"
```

## Template Literals

Backticks give you three superpowers: **interpolation**, **multi-line strings** and
**tagged templates**.

```js
const user = { name: "Isha", cart: [120, 80] };

const message = `Hi ${user.name}, you have ${user.cart.length} items
costing ₹${user.cart.reduce((a, b) => a + b, 0)}.`;

console.log(message);
// → Hi Isha, you have 2 items
// → costing ₹200.
```

Anything inside `${}` is an expression: maths, function calls, ternaries.

```js
const count = 1;
console.log(`${count} ${count === 1 ? "item" : "items"}`); // → "1 item"
```

:::concept Tagged templates
A **tag** is a function placed right before a template literal. It receives the static
string parts and the interpolated values separately, so it can transform them. Libraries
like styled-components (`` styled.div`...` ``), GraphQL (`` gql`...` ``) and SQL helpers
use this.

```js
function highlight(strings, ...values) {
  return strings.reduce(
    (out, str, i) => out + str + (i < values.length ? `[${values[i]}]` : ""),
    ""
  );
}
const item = "book";
const price = 299;
console.log(highlight`The ${item} costs ${price}.`);
// → "The [book] costs [299]."

// Built-in tag: String.raw keeps backslashes as typed
console.log(String.raw`C:\new\table`); // → C:\new\table
```

`strings` always has one more element than `values`. Tags can escape HTML, translate
text or build safe parameterised queries.
:::

## Strings Are Immutable

```js
let word = "milk";
word[0] = "s";          // ignored (TypeError in strict mode)
console.log(word);      // → "milk"

word.toUpperCase();     // returns a NEW string
console.log(word);      // → "milk"

word = word.toUpperCase(); // re-assign to keep the result
console.log(word);      // → "MILK"
```

Every string method **returns a new string**. None of them change the original.

:::concept Building strings in loops
Because strings are immutable, `s += x` creates a new string each time. Modern engines
optimise this with "ropes" (a tree of pieces joined lazily), so `+=` in a loop is usually
fine. For very large outputs, collecting parts in an array and calling `join("")` once is
clear and predictable.
:::

## String Methods

### Extracting parts: `slice`, `substring`, `at`

```js
const s = "JavaScript";
//         0123456789

console.log(s.slice(0, 4));     // → "Java"   (end index not included)
console.log(s.slice(4));        // → "Script"
console.log(s.slice(-6));       // → "Script" (negative counts from the end)
console.log(s.slice(4, -2));    // → "Scri"

console.log(s.substring(0, 4)); // → "Java"
console.log(s.substring(4, 0)); // → "Java"   (swaps arguments if start > end)
console.log(s.slice(4, 0));     // → ""       (slice doesn't swap)
console.log(s.substring(-3));   // → "JavaScript" (negatives become 0)

console.log(s.at(0));           // → "J"
console.log(s.at(-1));          // → "t"      (ES2022; s[-1] is undefined)
console.log(s.charAt(1));       // → "a"
```

| Method | Negative indexes | start > end |
|--------|------------------|-------------|
| `slice(start, end)` | count from end | returns `""` |
| `substring(start, end)` | treated as 0 | swaps them |
| `substr(start, length)` | legacy, avoid | |

:::tip Just use `slice`
`slice` works the same on strings and arrays and supports negative indexes. `substr` is
deprecated (Annex B legacy).
:::

### Searching: `includes`, `startsWith`, `endsWith`, `indexOf`

```js
const email = "dev@example.com";

console.log(email.includes("@"));          // → true
console.log(email.startsWith("dev"));      // → true
console.log(email.endsWith(".com"));       // → true
console.log(email.indexOf("e"));           // → 1   (first position)
console.log(email.lastIndexOf("e"));       // → 10
console.log(email.indexOf("z"));           // → -1  (not found)
console.log(email.search(/\d/));           // → -1  (regex search)
```

All of these are **case-sensitive**. Lower-case both sides for a case-insensitive check:
`text.toLowerCase().includes(query.toLowerCase())`.

### Splitting and joining

```js
console.log("a,b,,c".split(","));        // → ["a", "b", "", "c"]
console.log("hello".split(""));           // → ["h", "e", "l", "l", "o"]
console.log("a b   c".split(/\s+/));      // → ["a", "b", "c"]
console.log("1-2-3".split("-", 2));       // → ["1", "2"] (limit)
console.log(["2025", "01", "09"].join("-")); // → "2025-01-09"
```

### Changing case and trimming

```js
console.log("Hello".toUpperCase());       // → "HELLO"
console.log("Hello".toLowerCase());       // → "hello"
console.log("  padded  ".trim());         // → "padded"
console.log("  padded  ".trimStart());    // → "padded  "
console.log("  padded  ".trimEnd());      // → "  padded"
```

### Padding and repeating

```js
console.log("5".padStart(3, "0"));        // → "005"   (great for clocks, IDs)
console.log("abc".padEnd(6, "."));        // → "abc..."
console.log("ha".repeat(3));              // → "hahaha"

const card = "4111111111111234";
console.log(card.slice(-4).padStart(card.length, "*")); // → "************1234"
```

### Replacing

```js
const text = "red apple, red cherry";

console.log(text.replace("red", "green"));     // → "green apple, red cherry" (first only)
console.log(text.replaceAll("red", "green"));  // → "green apple, green cherry"
console.log(text.replace(/red/g, "green"));    // → same, using a global regex

// Replacement function
console.log("price: 10, 20".replace(/\d+/g, (n) => n * 2)); // → "price: 20, 40"
```

:::warning `replace` with a string only replaces the first match
This surprised people for 20 years. Use `replaceAll` (ES2021) or a regex with the `g`
flag. Note: `replaceAll` with a regex **requires** the `g` flag, otherwise it throws a
`TypeError`.
:::

### Matching with regular expressions

```js
console.log("a1b2c3".match(/\d/g));   // → ["1", "2", "3"]
console.log("no digits".match(/\d/g)); // → null (not []!)

for (const m of "a1 b2".matchAll(/(\w)(\d)/g)) {
  console.log(m[0], m[1], m[2]);      // → a1 a 1, then b2 b 2
}
```

### Comparing and sorting with `localeCompare`

```js
console.log(["b", "a", "C"].sort());
// → ["C", "a", "b"]  (default sort compares UTF-16 codes: uppercase first)

console.log(["b", "a", "C"].sort((x, y) => x.localeCompare(y)));
// → ["a", "b", "C"]  (human, alphabet order)

// Numeric option: "item2" before "item10"
const files = ["item10", "item9", "item1"];
files.sort((x, y) => x.localeCompare(y, undefined, { numeric: true }));
console.log(files); // → ["item1", "item9", "item10"]

// Case- and accent-insensitive equality
const same = "Résumé".localeCompare("resume", undefined, { sensitivity: "base" }) === 0;
console.log(same); // → true
```

:::tip `Intl.Collator` for big lists
`localeCompare` creates locale data on every call. When sorting thousands of strings,
create one collator and reuse it:

```js
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
bigList.sort(collator.compare);
```
:::

### Method cheat sheet

| Method | Returns | Example |
|--------|---------|---------|
| `at(i)` | character | `"abc".at(-1)` → `"c"` |
| `slice(s, e)` | substring | `"hello".slice(1, 3)` → `"el"` |
| `includes(x)` | boolean | `"hello".includes("ell")` → `true` |
| `startsWith/endsWith` | boolean | `"a.js".endsWith(".js")` → `true` |
| `indexOf(x)` | index or -1 | `"hello".indexOf("l")` → `2` |
| `split(sep)` | array | `"a-b".split("-")` → `["a","b"]` |
| `trim()` | string | `" x ".trim()` → `"x"` |
| `padStart(n, c)` | string | `"7".padStart(2, "0")` → `"07"` |
| `replaceAll(a, b)` | string | `"aa".replaceAll("a", "b")` → `"bb"` |
| `repeat(n)` | string | `"-".repeat(3)` → `"---"` |
| `toUpperCase()` | string | `"a".toUpperCase()` → `"A"` |
| `localeCompare(b)` | -1, 0, 1 | `"a".localeCompare("b")` → `-1` |
| `normalize()` | string | NFC/NFD Unicode forms |

## Unicode, Emoji and `length`

:::eli10 Some beads are double beads
Most letters are one bead. But some characters, like many emoji, are made of **two
beads glued together**, and some (like a family emoji) are several emoji glued with
invisible connector beads. `length` counts beads, not the pictures you see.
:::

JavaScript strings are sequences of **UTF-16 code units**. Characters outside the Basic
Multilingual Plane (most emoji, some rare scripts) take **two** code units (a "surrogate
pair").

```js
console.log("😀".length);        // → 2  (two code units)
console.log([..."😀"].length);   // → 1  (spread iterates by code point)
console.log("👨‍👩‍👧".length);       // → 8
console.log([..."👨‍👩‍👧"].length);  // → 5  (3 people + 2 zero-width joiners)

// Count what a human sees: grapheme clusters
const seg = new Intl.Segmenter("en", { granularity: "grapheme" });
console.log([...seg.segment("👨‍👩‍👧")].length); // → 1
```

:::warning Cutting strings with emoji
`"😀abc".slice(0, 1)` returns half a surrogate pair, which shows as `�`. When truncating
user text (e.g., "show first 50 characters"), use `Intl.Segmenter` or at least
`[...str].slice(0, n).join("")`.
:::

:::concept Normalisation
`"é"` can be stored as one code point (U+00E9) or as `"e"` + a combining accent
(U+0301). They look identical but `===` says they're different. Use `normalize()` before
comparing user input:

```js
const a = "café";                 // precomposed
const b = "cafe\u0301";           // e + combining accent
console.log(a === b);             // → false
console.log(a.normalize() === b.normalize()); // → true (NFC by default)
```
:::

## Numbers

:::eli10 One kind of number, stored in a fixed-size box
JavaScript uses one kind of number for everything: `5`, `-3`, `2.75`. Every number is
squeezed into the same fixed-size box (64 bits). Whole numbers fit perfectly up to a very
big limit. But some decimals, like `0.1`, can't be written exactly in the computer's
binary language, just like `1/3` can't be written exactly in decimal (`0.3333...`). So
tiny rounding errors sneak in.
:::

```js
console.log(typeof 42, typeof 4.2);  // → number number
console.log(42 === 42.0);            // → true (no separate integer type)
console.log(1_000_000);              // → 1000000 (numeric separators)
console.log(0xff, 0b1010, 0o17, 1e3); // → 255 10 15 1000
```

### Special values

```js
console.log(1 / 0);          // → Infinity
console.log(-1 / 0);         // → -Infinity
console.log(0 / 0);          // → NaN
console.log(Number.MAX_VALUE);       // → 1.7976931348623157e+308
console.log(Number.MIN_VALUE);       // → 5e-324 (smallest positive)
console.log(Number.MAX_SAFE_INTEGER); // → 9007199254740991 (2^53 - 1)
console.log(2 ** 53 + 1);            // → 9007199254740992 (precision lost!)
```

## Floating Point: Why `0.1 + 0.2 !== 0.3`

```js
console.log(0.1 + 0.2);          // → 0.30000000000000004
console.log(0.1 + 0.2 === 0.3);  // → false
console.log(0.1 * 3);            // → 0.30000000000000004
```

:::concept IEEE 754 double precision
Every JS number is a 64-bit IEEE 754 double: **1 sign bit, 11 exponent bits, 52 fraction
bits** (53 bits of precision with the hidden leading 1).

```text
| sign (1) | exponent (11) |           fraction (52)                    |
```

Binary can only represent fractions whose denominator is a power of 2 exactly (`0.5`,
`0.25`, `0.375`). `0.1` is `1/10`, and 10 has a factor of 5, so in binary it's an endless
repeating pattern (`0.0001100110011...`). It gets rounded to the nearest representable
value, slightly more than 0.1. The same happens to `0.2`. Their sum rounds to a value just
above 0.3, while the literal `0.3` rounds to a value just below it.

This isn't a JavaScript bug. Python, Java, C# and C (with `double`) give the same result.

Integers are exact up to 2^53. Beyond that, the gap between representable numbers is
larger than 1, so some integers can't be stored:

```js
console.log(9007199254740993);     // → 9007199254740992
console.log(Number.isSafeInteger(2 ** 53)); // → false
```
:::

### Comparing decimals with `Number.EPSILON`

`Number.EPSILON` (about `2.22e-16`) is the gap between `1` and the next representable
number. Use a tolerance when comparing results of decimal maths:

```js
function nearlyEqual(a, b, epsilon = Number.EPSILON) {
  return Math.abs(a - b) < epsilon * Math.max(1, Math.abs(a), Math.abs(b));
}
console.log(nearlyEqual(0.1 + 0.2, 0.3));  // → true
console.log(nearlyEqual(1000.1 + 0.2, 1000.3)); // → true (relative tolerance)
```

:::warning A fixed EPSILON is only right near 1
`Math.abs(a - b) < Number.EPSILON` works for values around 1, but the rounding error grows
with the size of the numbers. Scale the tolerance relative to the values (as above) or
choose a tolerance that fits your domain (e.g., `0.001` for UI pixels).
:::

### Handling money

:::tip Store money in the smallest unit
Never store money as floating-point rupees or dollars. Store **integer paise/cents**, do
maths on integers, and format only for display.

```js
const priceCents = 1999;              // ₹19.99
const qty = 3;
const totalCents = priceCents * qty;  // 5997, exact
console.log((totalCents / 100).toFixed(2)); // → "59.97"
```
For complex financial maths (interest, currency conversion), use a decimal library or
`BigInt` with a fixed scale.
:::

## Number Methods

### Checking numbers

```js
Number.isInteger(5);          // → true
Number.isInteger(5.0);        // → true  (5.0 is the same value as 5)
Number.isInteger(5.1);        // → false
Number.isInteger("5");        // → false (no coercion)

Number.isSafeInteger(2 ** 53 - 1); // → true
Number.isSafeInteger(2 ** 53);     // → false

Number.isFinite(42);          // → true
Number.isFinite(Infinity);    // → false
Number.isFinite("12");        // → false (no coercion)
isFinite("12");               // → true  (global version coerces, avoid)

Number.isNaN(NaN);            // → true
```

:::tip Prefer `Number.isX` over global `isX`
The global `isNaN` and `isFinite` coerce their argument first, giving misleading results
for strings. The `Number.` versions don't coerce.
:::

### Formatting numbers

```js
const n = 1234.5678;
console.log(n.toFixed(2));        // → "1234.57"  (string, rounded)
console.log(n.toPrecision(6));    // → "1234.57"  (significant digits)
console.log((0.000123).toExponential(1)); // → "1.2e-4"
console.log((255).toString(2));   // → "11111111" (binary)
console.log((255).toString(16));  // → "ff"
```

:::warning `toFixed` rounding surprises
`toFixed` rounds the **stored binary value**, not the decimal you typed:

```js
console.log((1.005).toFixed(2)); // → "1.00"  (1.005 is stored as 1.00499999...)
console.log((1.45).toFixed(1));  // → "1.4"
console.log((2.5).toFixed(0));   // → "3"
```
Also remember `toFixed` returns a **string**. Use `Intl.NumberFormat` for display and
integer maths for exact values.
:::

## Converting Strings to Numbers

```js
Number("42");        // → 42
Number("  42  ");    // → 42   (whitespace ok)
Number("42px");      // → NaN  (whole string must be numeric)
Number("");          // → 0    (surprise!)
Number(null);        // → 0
Number(undefined);   // → NaN
Number("1_000");     // → NaN  (separators only work in code literals)
+"3.14";             // → 3.14 (same as Number)

parseInt("42px");    // → 42   (reads until the first invalid char)
parseInt("px42");    // → NaN
parseFloat("3.14abc"); // → 3.14
parseInt("1e3");     // → 1
parseFloat("1e3");   // → 1000
```

### `parseInt` pitfalls

```js
// 1. Always pass the radix
parseInt("08");        // → 8 today (very old engines gave 0: octal)
parseInt("0x1F");      // → 31 (hex prefix detected!)
parseInt("101", 2);    // → 5  (binary)
parseInt("ff", 16);    // → 255

// 2. It converts its argument to a string first
parseInt(0.0000005);   // → 5   ("5e-7" → reads "5")
parseInt(null, 36);    // → 1112745 ("null" is a valid base-36 number!)

// 3. The famous map bug
["1", "2", "3"].map(parseInt); // → [1, NaN, NaN]
```

:::concept Why `["1","2","3"].map(parseInt)` fails
`map` calls its callback with **three** arguments: `(value, index, array)`. `parseInt`
accepts **two**: `(string, radix)`. So the calls are:

- `parseInt("1", 0)` → radix 0 means "auto" → `1`
- `parseInt("2", 1)` → radix 1 is invalid → `NaN`
- `parseInt("3", 2)` → `"3"` isn't a binary digit → `NaN`

Fix: `["1", "2", "3"].map(Number)` or `.map((s) => parseInt(s, 10))`.
:::

| Use | When |
|-----|------|
| `Number(x)` / `+x` | strict conversion; whole value must be numeric |
| `parseInt(x, 10)` | read a leading integer from text like `"42px"` |
| `parseFloat(x)` | read a leading decimal from text like `"3.5rem"` |
| `Math.trunc(x)` | drop the decimal part of a number (not `parseInt`) |

## The `Math` Object

`Math` is a built-in object full of helpers. It isn't a constructor (`new Math()` throws).

```js
// Rounding
Math.round(4.5);    // → 5
Math.round(-4.5);   // → -4  (rounds .5 towards +Infinity)
Math.floor(4.7);    // → 4   (down)
Math.floor(-4.5);   // → -5
Math.ceil(4.1);     // → 5   (up)
Math.ceil(-4.5);    // → -4
Math.trunc(-4.5);   // → -4  (drop decimals)

// Min / max
Math.max(3, 9, 1);           // → 9
Math.min(...[3, 9, 1]);      // → 1   (spread an array)
Math.max();                  // → -Infinity (empty)

// Powers and roots
Math.pow(2, 8);     // → 256 (same as 2 ** 8)
Math.sqrt(81);      // → 9
Math.cbrt(27);      // → 3
Math.hypot(3, 4);   // → 5   (distance)

// Others
Math.abs(-7);       // → 7
Math.sign(-3);      // → -1
Math.PI;            // → 3.141592653589793
Math.random();      // → 0 ≤ x < 1
```

### Useful recipes

```js
// Random integer in [min, max] inclusive
const randomInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
console.log(randomInt(1, 6)); // dice roll

// Clamp a value between limits
const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
console.log(clamp(150, 0, 100)); // → 100

// Round to N decimal places (for display maths)
const roundTo = (n, places) => {
  const f = 10 ** places;
  return Math.round((n + Number.EPSILON) * f) / f;
};
console.log(roundTo(1.005, 2)); // → 1.01

// Percentage
const percent = (part, total) => (total === 0 ? 0 : (part / total) * 100);
```

:::warning `Math.max(...hugeArray)`
Spreading a very large array (hundreds of thousands of items) into `Math.max` can exceed
the engine's argument limit and throw `RangeError`. Use `reduce` for huge arrays:
`arr.reduce((m, x) => (x > m ? x : m), -Infinity)`.
:::

:::note `Math.random` is not secure
`Math.random()` is fine for games and UI, but predictable. For tokens, IDs and anything
security-related, use `crypto.getRandomValues()` or `crypto.randomUUID()` (Chapter 13).
:::

## BigInt in Practice

```js
const big = 2n ** 64n;
console.log(big);                  // → 18446744073709551616n

const fromString = BigInt("9007199254740993");
console.log(fromString + 2n);      // → 9007199254740995n

console.log(BigInt(Number.MAX_SAFE_INTEGER) + 2n); // → 9007199254740993n (exact)

// Converting back (may lose precision!)
console.log(Number(123n));         // → 123
console.log(String(123n));         // → "123"

// Comparisons across types work
console.log(10n > 5, 10n == 10);   // → true true
```

| Can do | Can't do |
|--------|----------|
| `+ - * / % **` between BigInts | mix with `number` in arithmetic |
| Compare with numbers (`<`, `==`) | use `Math.*` functions |
| Convert to/from string | have decimals (`5n / 2n` → `2n`) |
| Use as Map keys, in Sets | `JSON.stringify` without a `toJSON` |
| | use unary `+` (`+1n` throws) |

```js
// Serialise BigInt safely in JSON
const data = { id: 12345678901234567890n };
const json = JSON.stringify(data, (key, value) =>
  typeof value === "bigint" ? value.toString() : value
);
console.log(json); // → {"id":"12345678901234567890"}
```

:::tip When to reach for BigInt
Large IDs from APIs (64-bit database IDs arrive as strings for exactly this reason),
cryptography, high-precision timestamps (`process.hrtime.bigint()` in Node), and exact
integer maths beyond 2^53. Don't use it for everyday counting: it's slower than numbers.
:::

## Formatting with `Intl.NumberFormat`

:::eli10 A translator for numbers
Different countries write numbers differently. In India, one million two hundred
thousand rupees is written `₹12,00,000`. In the US, `$1,200,000`. In Germany,
`1.200.000 €`. `Intl.NumberFormat` is a built-in translator that writes numbers the way
each country expects.
:::

```js
const amount = 1234567.891;

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
console.log(inr.format(amount)); // → "₹12,34,567.89"

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
console.log(usd.format(amount)); // → "$1,234,567.89"

const eur = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
console.log(eur.format(amount)); // → "1.234.567,89 €"

// Compact, percent, units
const fmt = (opts) => new Intl.NumberFormat("en", opts);
console.log(fmt({ notation: "compact" }).format(1234567));   // → "1.2M"
console.log(fmt({ style: "percent" }).format(0.256));        // → "26%"
console.log(fmt({ style: "unit", unit: "kilometer-per-hour" }).format(50)); // → "50 km/h"
console.log(fmt({ maximumFractionDigits: 1 }).format(3.14159)); // → "3.1"

// Shortcut for one-off formatting
console.log((1234567.891).toLocaleString("en-IN")); // → "12,34,567.891"
```

:::tip Create the formatter once
Building an `Intl.NumberFormat` is relatively expensive; calling `.format()` is cheap.
In a React list of 1,000 prices, create the formatter once (outside the component or in
a memo) and reuse it, rather than calling `toLocaleString` in every row.
:::

:::concept `formatToParts` for custom styling
`formatToParts` returns the pieces so you can style them separately (e.g., a smaller
currency symbol):

```js
const parts = inr.formatToParts(1999.5);
console.log(parts.map((p) => `${p.type}:${p.value}`).join(" | "));
// → currency:₹ | integer:1 | group:, | integer:999 | decimal:. | fraction:50
```
:::

## Practice

:::question Q1. What's the difference between `slice` and `substring`?
**Answer:** Both return the part between `start` and `end` (exclusive). `slice` treats
negative indexes as counting from the end and returns `""` when `start > end`.
`substring` turns negatives into `0` and swaps the arguments when `start > end`. `slice`
is generally preferred and also exists on arrays.
:::

:::question Q2. Why is `0.1 + 0.2 !== 0.3`, and how do you compare decimals?
**Answer:** Numbers are IEEE 754 binary doubles, and `0.1`, `0.2` and `0.3` can't be
represented exactly in binary, so small rounding errors appear. Compare with a tolerance,
for example `Math.abs(a - b) < Number.EPSILON * Math.max(1, Math.abs(a), Math.abs(b))`,
or avoid the problem by using integers (cents) for exact values.
:::

:::question Q3. What does `["1", "2", "3"].map(parseInt)` return and why?
**Answer:** `[1, NaN, NaN]`. `map` passes `(value, index)`, which `parseInt` reads as
`(string, radix)`. Radix `0` means auto (→ 1), radix `1` is invalid (→ NaN), and `"3"`
isn't a valid binary digit (→ NaN). Use `.map(Number)`.
:::

:::question Q4. What does this print?
```js
console.log("😀".length, [..."😀"].length);
console.log("abc".at(-1), "abc"[-1]);
console.log("a-b-c".replace("-", "+"));
```
**Answer:** `2 1`, then `c undefined`, then `a+b-c`. The emoji is a surrogate pair (two
UTF-16 code units) but one code point. Bracket access doesn't support negative indexes;
`at` does. `replace` with a string pattern replaces only the first match.
:::

:::question Q5. What is `Number.MAX_SAFE_INTEGER` and what happens beyond it?
**Answer:** `2^53 - 1` (9,007,199,254,740,991). Beyond it, doubles can't represent every
integer, so values round to the nearest representable one: `2 ** 53 + 1` evaluates to
`2 ** 53`. Comparisons and arithmetic become wrong. Use `BigInt` for larger exact integers
and keep large IDs as strings.
:::

:::question Q6. Why are strings called immutable when `let s = "a"; s += "b";` works?
**Answer:** `+=` doesn't modify the original string; it creates a **new** string `"ab"`
and re-assigns the variable `s` to it. The original `"a"` is unchanged. Immutability is
about the value, not the variable.
:::

:::question Q7. Why does `(1.005).toFixed(2)` give `"1.00"`?
**Answer:** The literal `1.005` is stored as the closest double, which is slightly less
than 1.005 (1.00499999999999989...). `toFixed` rounds that stored value, so it rounds
down. For display use `Intl.NumberFormat`; for exact maths use integers.
:::

:::question Q8. Which is better for user input: `Number()` or `parseInt()`?
**Answer:** Usually `Number()`, because it rejects partial garbage (`Number("12abc")` is
`NaN`), whereas `parseInt("12abc")` happily returns `12`. But watch for
`Number("") === 0`: check for empty input first. Use `parseInt(x, 10)` only when you
intentionally want to read a leading number from text like `"42px"`.
:::

:::exercise Title-case and truncate
Write `titleCase(str)` that capitalises the first letter of every word, and
`truncate(str, max)` that cuts text to `max` visible characters (emoji-safe) and adds
"…" if it was cut.

**Solution**

```js
function titleCase(str) {
  return str
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function truncate(str, max) {
  const seg = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const chars = Array.from(seg.segment(str), (s) => s.segment);
  return chars.length <= max ? str : chars.slice(0, max - 1).join("") + "…";
}

console.log(titleCase("  the QUICK brown   fox ")); // → "The Quick Brown Fox"
console.log(truncate("Hello 👋 world", 8));         // → "Hello 👋…"
console.log(truncate("short", 10));                 // → "short"
```

Why it works: splitting on `/\s+/` handles repeated spaces. `Intl.Segmenter` splits by
what users see as characters, so emoji are never cut in half.
:::

:::exercise Format a price tag
Write `formatPrice(cents, locale, currency)` that takes integer cents and returns a
formatted string, plus `addPrices(...prices)` that sums decimal price strings like
`"19.99"` exactly.

**Solution**

```js
function formatPrice(cents, locale = "en-IN", currency = "INR") {
  return new Intl.NumberFormat(locale, { style: "currency", currency })
    .format(cents / 100);
}

function addPrices(...prices) {
  const totalCents = prices.reduce((sum, p) => {
    const [whole, frac = ""] = p.split(".");
    return sum + Number(whole) * 100 + Number(frac.padEnd(2, "0").slice(0, 2));
  }, 0);
  return totalCents;
}

const total = addPrices("0.10", "0.20", "19.99");
console.log(total);                                  // → 2029 (exact)
console.log(formatPrice(total));                     // → "₹20.29"
console.log(formatPrice(123456789, "en-US", "USD")); // → "$1,234,567.89"
```

Why it works: parsing the string into whole and fractional parts avoids ever creating the
inexact float `0.1`. All arithmetic happens on integers, and floats appear only at the
final display step. (This simple parser assumes non-negative prices.)
:::

:::exercise Safe number parsing
Write `toNumber(input)` that returns a number for valid numeric strings (allowing
surrounding spaces and a single decimal point) and `null` for anything else, including
empty strings, `"12px"` and `"Infinity"`.

**Solution**

```js
function toNumber(input) {
  if (typeof input === "number") return Number.isFinite(input) ? input : null;
  if (typeof input !== "string") return null;
  const trimmed = input.trim();
  if (trimmed === "") return null;           // Number("") would be 0
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;      // rejects NaN and Infinity
}

console.log(toNumber(" 42 "));     // → 42
console.log(toNumber("3.5"));      // → 3.5
console.log(toNumber(""));         // → null
console.log(toNumber("12px"));     // → null
console.log(toNumber("Infinity")); // → null
console.log(toNumber(null));       // → null
```

Why it works: `Number` is strict about the whole string. The explicit empty check fixes
its one surprising case, and `Number.isFinite` rejects both `NaN` and `Infinity` without
coercion.
:::

:::remember
- Strings are immutable UTF-16 sequences; every method returns a new string.
- Prefer `slice` and `at` (both support negative indexes); use `replaceAll` or a `g` regex to replace every match.
- `length` counts UTF-16 code units; use spread or `Intl.Segmenter` for emoji-safe counting and cutting.
- Use `localeCompare` or `Intl.Collator` (with `numeric: true`) for human sorting.
- Numbers are 64-bit floats: decimals can be inexact, integers are exact only up to 2^53 − 1.
- Compare decimals with a relative tolerance; store money as integer cents.
- Use `Number()` for strict conversion and `parseInt(x, 10)` only for leading numbers; never `map(parseInt)`.
- Use `BigInt` for huge exact integers and `Intl.NumberFormat` for locale-aware display.
:::
