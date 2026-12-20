# Control Flow & Loops

:::goals
- Make decisions with `if`/`else if`/`else`, the ternary operator and `switch`
- Understand `switch` fall-through, and use it on purpose or avoid it safely
- Repeat work with `for`, `while` and `do...while`
- Know exactly when to use `for...of` vs `for...in` (and why `for...in` on arrays is risky)
- Control loops with `break`, `continue` and labels
- Write flatter, cleaner code with guard clauses and early returns
- Pick the right loop for the job, including array methods
:::

## What Is Control Flow?

:::eli10 Choose-your-own-adventure
Normally, code runs top to bottom, like reading a book page by page. **Control flow** lets
the story change: "If you open the red door, go to page 10. Otherwise, go to page 20."
**Loops** say: "Read this page again until you find the key."
:::

## `if`, `else if`, `else`

```js
const temperature = 31;

if (temperature > 30) {
  console.log("Hot day: drink water");
} else if (temperature > 20) {
  console.log("Nice day");
} else {
  console.log("Grab a jacket");
}
// → Hot day: drink water
```

The condition can be **any** expression. It's converted to a boolean using the
truthy/falsy rules from Chapter 3.

```js
const username = "";
if (username) {
  console.log(`Welcome, ${username}`);
} else {
  console.log("Please enter a name"); // → runs, "" is falsy
}
```

:::warning Always use braces
Without braces, only the **next single statement** belongs to the `if`. Adding a second
line later creates a bug that's hard to see.

```js
if (isAdmin)
  showPanel();
  deleteAll();   // ALWAYS runs! Indentation lies.
```
:::

:::warning `=` inside a condition
`if (x = 5)` **assigns** 5 to `x` and is always truthy. You meant `===`. Linters catch
this with the `no-cond-assign` rule.
:::

## Guard Clauses and Early Returns

:::eli10 Check the tickets at the door
A cinema checks your ticket **at the door**. If you don't have one, you're turned away
right there. They don't let you walk in, sit down, watch half the film and *then* check.
A **guard clause** checks bad cases first and leaves early, so the main path stays simple.
:::

```js
// Nested "arrow code": hard to read
function checkout(cart, user) {
  if (user) {
    if (cart.items.length > 0) {
      if (user.hasPaymentMethod) {
        return "Order placed";
      } else {
        return "Add a payment method";
      }
    } else {
      return "Cart is empty";
    }
  } else {
    return "Please log in";
  }
}

// Guard clauses: flat and clear
function checkoutClean(cart, user) {
  if (!user) return "Please log in";
  if (cart.items.length === 0) return "Cart is empty";
  if (!user.hasPaymentMethod) return "Add a payment method";
  return "Order placed";
}
```

:::tip Happy path at the bottom
Handle errors and edge cases first, each with an early `return` (or `throw`, or
`continue` in a loop). The successful "happy path" ends up unindented at the bottom, which
is easy to read and review.
:::

## The Ternary Operator

`condition ? valueIfTrue : valueIfFalse` is an **expression**, so it produces a value.
That makes it perfect for assignments, template literals and JSX.

```js
const age = 17;
const status = age >= 18 ? "adult" : "minor";
console.log(status); // → "minor"

// Ternaries work inside template literals too
const article = status === "adult" ? "an" : "a";
console.log(`You are ${article} ${status}`); // → You are a minor
```

```js
// Chained ternaries can work, formatted one per line
const grade = (score) =>
  score >= 90 ? "A" :
  score >= 75 ? "B" :
  score >= 50 ? "C" :
  "F";
console.log(grade(82)); // → "B"
```

:::tip Ternary or `if`?
Use the ternary to **choose a value**. Use `if` to **do actions** (side effects) or when
there are more than two or three branches. Deeply nested ternaries hurt readability.
:::

## `switch`

:::eli10 A vending machine
A `switch` is like a vending machine. You press a button (the value), and the machine
jumps straight to the matching slot. But this machine has a quirk: unless there's a wall
(`break`) after your slot, it keeps dropping snacks from the next slots too!
:::

```js
function dayType(day) {
  switch (day) {
    case "Sat":
    case "Sun":
      return "Weekend";       // two cases share one body
    case "Fri":
      return "Almost weekend";
    default:
      return "Weekday";
  }
}
console.log(dayType("Sun")); // → "Weekend"
console.log(dayType("Tue")); // → "Weekday"
```

### Fall-through

Once a `case` matches, execution continues **through the following cases** until it hits
`break`, `return`, `throw`, or the end of the switch.

```js
const level = 2;
switch (level) {
  case 1:
    console.log("Level 1 perks");
  case 2:
    console.log("Level 2 perks");
  case 3:
    console.log("Level 3 perks");
    break;
  case 4:
    console.log("Level 4 perks");
}
```

```text
Level 2 perks
Level 3 perks
```

:::warning Forgetting `break`
Accidental fall-through is the #1 `switch` bug. If you fall through on purpose, add a
comment like `// falls through` so readers (and ESLint's `no-fallthrough` rule) know it's
intentional.
:::

:::concept How `switch` compares
`switch` uses **strict equality** (`===`). `switch ("1") { case 1: ... }` does **not**
match. Also, all cases share **one block scope**, so declaring the same `let` in two cases
is a `SyntaxError`. Wrap a case body in braces to give it its own scope:

```js
switch (action.type) {
  case "add": {
    const item = action.payload;   // scoped to this case
    return [...state, item];
  }
  case "remove": {
    const item = action.payload;   // no clash
    return state.filter((x) => x.id !== item.id);
  }
  default:
    return state;
}
```

This exact pattern is how classic Redux reducers are written.
:::

### `switch (true)` and lookup tables

```js
// switch(true) matches the first case expression that is true
function bmiLabel(bmi) {
  switch (true) {
    case bmi < 18.5: return "Underweight";
    case bmi < 25:   return "Normal";
    case bmi < 30:   return "Overweight";
    default:         return "Obese";
  }
}
```

For simple value → value mapping, an **object lookup** is often cleaner than `switch`:

```js
const STATUS_LABEL = {
  pending: "Waiting",
  shipped: "On the way",
  delivered: "Delivered",
};
const label = STATUS_LABEL[order.status] ?? "Unknown";
```

## Loops

:::eli10 Laps around a track
A loop is like running laps. You decide **how to start** (stand at the line), **when to
stop** (after 4 laps), and **what changes each lap** (count one more). Each lap, you do
the same exercise.
:::

### The classic `for` loop

```js
for (let i = 0; i < 3; i++) {
  console.log(`Lap ${i + 1}`);
}
// → Lap 1
// → Lap 2
// → Lap 3
```

The three parts: **initialiser** (`let i = 0`, runs once), **condition** (`i < 3`, checked
before each lap) and **update** (`i++`, runs after each lap). Any part can be empty:
`for (;;) {}` is an infinite loop.

```js
// Loop backwards, step by 2
const nums = [10, 20, 30, 40, 50];
for (let i = nums.length - 1; i >= 0; i -= 2) {
  console.log(nums[i]); // → 50, 30, 10
}
```

:::concept `let` in a `for` loop creates a new binding per iteration
With `let`, each iteration gets its **own copy** of `i`. Closures created inside the loop
remember the value for their iteration. With `var`, there's one shared `i`. This is why the
classic `setTimeout` puzzle prints `3 3 3` with `var` but `0 1 2` with `let`. Chapter 6
covers it fully.
:::

### `while`

Use `while` when you **don't know in advance** how many laps you'll need.

```js
let balance = 1000;
let years = 0;
while (balance < 2000) {
  balance *= 1.08;   // 8% growth per year
  years++;
}
console.log(`Doubled in ${years} years`); // → Doubled in 10 years
```

### `do...while`

The body runs **at least once**, then the condition is checked.

```js
let attempt = 0;
let success;
do {
  attempt++;
  success = Math.random() > 0.7;
  console.log(`Attempt ${attempt}: ${success ? "ok" : "retry"}`);
} while (!success && attempt < 5);
```

:::warning Infinite loops
If the condition never becomes false, the loop never ends and the page freezes (single
thread!). Always make sure something in the body moves towards the exit, and consider a
safety limit like `attempt < 5`.
:::

## `for...of` vs `for...in`

:::eli10 Values vs labels
`for...of` walks through the **things** in a box: "apple, banana, cherry".
`for...in` walks through the **labels** on an object's drawers: "name, age, city".
:::

### `for...of`: values of an iterable

Works on anything **iterable**: arrays, strings, `Map`, `Set`, `arguments`, `NodeList`,
generators.

```js
const fruits = ["apple", "banana", "cherry"];
for (const fruit of fruits) {
  console.log(fruit);
}
// → apple, banana, cherry

for (const ch of "hi👋") {
  console.log(ch);   // → "h", "i", "👋"  (handles emoji correctly)
}

// Need the index too? Use entries()
for (const [index, fruit] of fruits.entries()) {
  console.log(index, fruit); // → 0 apple, 1 banana, 2 cherry
}

const prices = new Map([["tea", 20], ["coffee", 35]]);
for (const [item, price] of prices) {
  console.log(`${item}: ₹${price}`);
}
```

```js
const user = { name: "Ava" };
for (const x of user) {}  // → TypeError: user is not iterable
```

Plain objects aren't iterable. Use `Object.entries`:

```js
for (const [key, value] of Object.entries({ name: "Ava", age: 9 })) {
  console.log(key, value); // → name Ava, age 9
}
```

### `for...in`: enumerable string keys

```js
const car = { brand: "Tata", model: "Nexon" };
for (const key in car) {
  console.log(key, car[key]); // → brand Tata, model Nexon
}
```

:::warning Don't use `for...in` on arrays
`for...in` gives **string** keys, includes **inherited** enumerable properties, and
includes any extra properties added to the array. Order is reliable for integer keys today,
but the other problems remain.

```js
const arr = [10, 20];
arr.extra = "oops";
Array.prototype.bad = "polluted";  // never do this, but libraries once did

for (const i in arr) console.log(i);
// → "0", "1", "extra", "bad"

for (const v of arr) console.log(v);
// → 10, 20
```
:::

| | `for...of` | `for...in` |
|---|---|---|
| Gives you | values | keys (strings) |
| Works on | iterables (arrays, strings, Map, Set) | any object |
| Inherited props | n/a | yes (enumerable ones) |
| Symbol keys | n/a | no |
| Use for | arrays, strings, Maps, Sets | rarely; prefer `Object.keys/entries` |

:::concept Property order of objects
Modern engines follow a defined order for own keys (used by `Object.keys`, `for...in`,
`JSON.stringify`): first **integer-like keys in ascending order**, then **string keys in
insertion order**, then symbols (for APIs that include them).

```js
const o = { b: 1, 2: "two", a: 2, 1: "one" };
console.log(Object.keys(o)); // → ["1", "2", "b", "a"]
```
:::

## `break`, `continue` and Labels

```js
// break: leave the loop completely
const numbers = [3, 8, 12, 5, 20];
for (const n of numbers) {
  if (n > 10) {
    console.log(`First big number: ${n}`); // → 12
    break;
  }
}

// continue: skip to the next iteration
for (const n of numbers) {
  if (n % 2 !== 0) continue;  // skip odd numbers
  console.log(n);             // → 8, 12, 20
}
```

### Labels for nested loops

A plain `break` only exits the **innermost** loop. A **label** lets you break or continue
an outer loop.

```js
const grid = [
  [1, 2, 3],
  [4, 5, 6],
  [7, 8, 9],
];

let found = null;
outer: for (let row = 0; row < grid.length; row++) {
  for (let col = 0; col < grid[row].length; col++) {
    if (grid[row][col] === 5) {
      found = { row, col };
      break outer;            // exits BOTH loops
    }
  }
}
console.log(found); // → { row: 1, col: 1 }
```

:::tip Prefer a function with `return`
Labels are legal but rare. Extracting the nested loop into a function and using `return`
is usually clearer:

```js
function findInGrid(grid, target) {
  for (let r = 0; r < grid.length; r++) {
    for (let c = 0; c < grid[r].length; c++) {
      if (grid[r][c] === target) return { row: r, col: c };
    }
  }
  return null;
}
```
:::

:::warning You can't `break` out of `forEach`
`break` and `continue` only work in real loops. Inside `array.forEach(cb)`, the callback is
a function: `return` only skips the current item, and `break` is a `SyntaxError`. If you
need to stop early, use `for...of`, `some`, `every`, `find` or `findIndex`.
:::

## Loops vs Array Methods

Modern JavaScript often replaces manual loops with array methods (Chapter 8 covers every
one). They state the **intent** of the loop.

```js
const orders = [
  { id: 1, total: 250, paid: true },
  { id: 2, total: 900, paid: false },
  { id: 3, total: 400, paid: true },
];

// Manual loop
let paidTotal = 0;
for (const o of orders) {
  if (o.paid) paidTotal += o.total;
}

// Array methods: "filter the paid ones, then sum them"
const paidTotal2 = orders
  .filter((o) => o.paid)
  .reduce((sum, o) => sum + o.total, 0);

console.log(paidTotal, paidTotal2); // → 650 650
```

### Choosing the right loop

| Situation | Best choice |
|-----------|-------------|
| Transform every item | `map` |
| Keep some items | `filter` |
| Combine into one value | `reduce` (or a simple `for...of` if clearer) |
| Find first match | `find` / `findIndex` / `some` |
| Values of an array, string, Map, Set | `for...of` |
| Need the index and early exit | classic `for` or `for...of` with `entries()` |
| Unknown number of repetitions | `while` |
| Must run at least once | `do...while` |
| Object's keys/values | `for...of` over `Object.entries(obj)` |
| `await` inside each step, in order | `for...of` (not `forEach`) |
| Hot path in performance-critical code | classic `for` (measure first) |

:::concept Performance notes
For everyday arrays (hundreds or a few thousand items), every loop style is fast enough;
choose the most readable one. Classic `for` can be a little faster in very hot paths
because it avoids creating an iterator and calling a callback per item, but modern engines
optimise `for...of` and `map` well. Chaining `filter().map()` creates an intermediate
array; for huge data you might combine steps into one `reduce` or loop. Measure with the
profiler before optimising.
:::

:::warning `forEach` and `async`
`array.forEach(async (x) => { await save(x); })` does **not** wait. `forEach` ignores the
returned promises, so all saves start at once and the code after it runs immediately. Use
`for...of` with `await` for sequential work, or `Promise.all(array.map(...))` for parallel
work. (Async is covered in depth in Volume 3.)
:::

## Practice

:::question Q1. What does this print?
```js
const x = 2;
switch (x) {
  case 1: console.log("one");
  case 2: console.log("two");
  case 3: console.log("three");
  default: console.log("default");
}
```
**Answer:** `two`, `three`, `default`. Case 2 matches and, with no `break`, execution falls
through every following case, including `default`.
:::

:::question Q2. Does `switch` use `==` or `===`?
**Answer:** `===` (strict equality). `switch ("2") { case 2: }` does not match. If input
comes from a form, convert it first, e.g. `switch (Number(value))`.
:::

:::question Q3. What's the difference between `for...of` and `for...in`?
**Answer:** `for...of` iterates the **values** of an iterable (arrays, strings, Maps,
Sets, generators) using the iterator protocol. `for...in` iterates the **enumerable string
keys** of any object, including inherited ones. Use `for...of` for arrays; for objects,
prefer `for...of` over `Object.entries(obj)`.
:::

:::question Q4. How do you stop a `forEach` early?
**Answer:** You can't, except by throwing an exception (a bad idea). `return` inside the
callback only ends that one call. Use `for...of` with `break`, or a method that stops
early by design: `some`, `every`, `find`, `findIndex`.
:::

:::question Q5. What does this print?
```js
let i = 0;
do {
  i++;
} while (i < 0);
console.log(i);
```
**Answer:** `1`. The `do...while` body runs once before the condition `i < 0` is checked.
:::

:::question Q6. What does this print?
```js
const o = { z: 1, 10: "a", y: 2, 2: "b" };
for (const k in o) console.log(k);
```
**Answer:** `2`, `10`, `z`, `y`. Integer-like keys come first in ascending numeric order,
then string keys in insertion order.
:::

:::question Q7. Why are guard clauses considered good practice?
**Answer:** They handle invalid or edge cases at the top with early `return`/`throw`, which
removes nesting. The main logic stays at the lowest indentation level, each condition is
read once, and adding a new check doesn't require restructuring the function.
:::

:::question Q8. What is wrong with this code?
```js
const ids = [1, 2, 3];
ids.forEach(async (id) => {
  await deleteItem(id);
});
console.log("All deleted");
```
**Answer:** `forEach` doesn't await the async callbacks, so "All deleted" logs before any
deletion finishes, and errors become unhandled rejections. Use
`for (const id of ids) await deleteItem(id);` for one-by-one, or
`await Promise.all(ids.map(deleteItem));` for parallel.
:::

:::exercise FizzBuzz, three ways
Print numbers 1 to 15. For multiples of 3 print "Fizz", of 5 print "Buzz", of both print
"FizzBuzz". Write it with `if/else`, then with a lookup approach, then as an array.

**Solution**

```js
// 1. if / else
for (let n = 1; n <= 15; n++) {
  if (n % 15 === 0) console.log("FizzBuzz");
  else if (n % 3 === 0) console.log("Fizz");
  else if (n % 5 === 0) console.log("Buzz");
  else console.log(n);
}

// 2. String building (easy to extend with 7 → "Bazz")
const rules = [[3, "Fizz"], [5, "Buzz"]];
for (let n = 1; n <= 15; n++) {
  let out = "";
  for (const [div, word] of rules) {
    if (n % div === 0) out += word;
  }
  console.log(out || n);
}

// 3. As an array
const result = Array.from({ length: 15 }, (_, i) => {
  const n = i + 1;
  return (n % 3 === 0 ? "Fizz" : "") + (n % 5 === 0 ? "Buzz" : "") || n;
});
console.log(result.join(" "));
// → 1 2 Fizz 4 Buzz Fizz 7 8 Fizz Buzz 11 Fizz 13 14 FizzBuzz
```

Why it works: version 2 uses `||` to fall back to the number when no rule matched,
and it scales to new rules without new branches.
:::

:::exercise Refactor to guard clauses
Rewrite this function using guard clauses so there is no nesting.

```js
function getDiscount(user) {
  if (user) {
    if (user.isMember) {
      if (user.years > 5) {
        return 20;
      } else {
        return 10;
      }
    } else {
      return 0;
    }
  } else {
    return 0;
  }
}
```

**Solution**

```js
function getDiscount(user) {
  if (!user?.isMember) return 0;
  if (user.years > 5) return 20;
  return 10;
}

console.log(getDiscount(null));                          // → 0
console.log(getDiscount({ isMember: false }));           // → 0
console.log(getDiscount({ isMember: true, years: 7 }));  // → 20
console.log(getDiscount({ isMember: true, years: 2 }));  // → 10
```

Why it works: the two "return 0" branches merge into one guard using `?.`, and the rest
is a straight line.
:::

:::exercise Find a pair that sums to a target
Given a sorted array of numbers and a target, return the first pair `[a, b]` that adds up
to the target, or `null`. Use a `while` loop with two pointers.

**Solution**

```js
function pairWithSum(sorted, target) {
  let left = 0;
  let right = sorted.length - 1;
  while (left < right) {
    const sum = sorted[left] + sorted[right];
    if (sum === target) return [sorted[left], sorted[right]];
    if (sum < target) left++;   // need a bigger sum
    else right--;               // need a smaller sum
  }
  return null;
}

console.log(pairWithSum([1, 3, 4, 6, 8, 11], 10)); // → [4, 6]
console.log(pairWithSum([1, 2, 3], 100));          // → null
```

Why it works: because the array is sorted, moving the left pointer increases the sum and
moving the right pointer decreases it. Each step discards one candidate, so it's O(n)
instead of the O(n²) nested-loop approach.
:::

:::remember
- `if`/`else` decide with truthy/falsy; always use braces.
- Guard clauses with early `return` keep the happy path flat and readable.
- The ternary chooses a **value**; `if` performs **actions**.
- `switch` uses `===` and falls through until `break`/`return`; wrap case bodies in `{}` for their own scope.
- `for...of` gives values of iterables; `for...in` gives keys (avoid it for arrays).
- `while` for unknown repetitions; `do...while` runs at least once.
- `break` exits a loop, `continue` skips one step, labels target outer loops; none of them work inside `forEach`.
- Prefer intent-revealing array methods; use `for...of` when you need `await` or early exit.
:::
