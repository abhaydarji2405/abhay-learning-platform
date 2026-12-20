# Arrays — Every Method

:::goals
- Create arrays with literals, `Array.from`, `Array.of` and `fill`, and avoid the `Array(n)` traps
- Know which methods **mutate** the array and which return a new one
- Master `map`, `filter` and `reduce`, including grouping, counting and flattening with `reduce`
- Search with `find`, `findIndex`, `findLast`, `findLastIndex`, `some`, `every`, `includes`, `indexOf`
- Use `flat`, `flatMap`, `join`, `concat`, `slice`, `at`, `keys`, `values`, `entries`
- Use the ES2023 copying methods `toSorted`, `toReversed`, `toSpliced`, `with`, and `Object.groupBy`/`Map.groupBy`
- Write correct sort comparators and understand sparse arrays, array-likes and performance
:::

## What Is an Array?

:::eli10 An array is a numbered row of lockers
Picture a row of school lockers. Each locker has a **number** on the door starting from
**0**, and each holds one thing: a book, a ball, even another little row of lockers. An
**array** is that row. You can open locker 2, add a new locker at the end, take one out,
or ask "how many lockers are there?"
:::

```js
const fruits = ["apple", "banana", "cherry"];
console.log(fruits[0]);       // → "apple"
console.log(fruits.length);   // → 3
console.log(fruits.at(-1));   // → "cherry"

fruits[1] = "blueberry";      // replace an item
console.log(fruits);          // → ["apple", "blueberry", "cherry"]

const mixed = [1, "two", { three: 3 }, [4], null]; // any types allowed
```

Arrays are **objects** with number-like keys and a special `length` property. `typeof []`
is `"object"`; use `Array.isArray(x)` to check.

## Creating Arrays

```js
// 1. Literal (use this most of the time)
const nums = [1, 2, 3];

// 2. Array.of: makes an array from its arguments
Array.of(3);                     // → [3]
Array.of(1, 2);                  // → [1, 2]

// 3. Array.from: from any iterable or array-like, with optional map
Array.from("abc");               // → ["a", "b", "c"]
Array.from(new Set([1, 1, 2]));  // → [1, 2]  (dedupe)
Array.from({ length: 3 }, (_, i) => i * 2); // → [0, 2, 4]

// 4. fill
new Array(3).fill(0);            // → [0, 0, 0]
```

:::warning The `Array(n)` constructor trap
`Array(3)` creates an array with `length` 3 but **no items** (three holes), not `[3]`.
`Array(1, 2)` creates `[1, 2]`. This inconsistency is why `Array.of` exists. Prefer
literals and `Array.from({ length: n }, fn)`.
:::

:::warning `fill` with an object shares one reference
```js
const grid = Array(2).fill([]);   // both slots hold THE SAME array
grid[0].push("x");
console.log(grid);                // → [["x"], ["x"]]

const safeGrid = Array.from({ length: 2 }, () => []); // a new array per slot
```
:::

```js
// Handy generators
const range = (start, end, step = 1) =>
  Array.from({ length: Math.ceil((end - start) / step) }, (_, i) => start + i * step);

console.log(range(0, 5));      // → [0, 1, 2, 3, 4]
console.log(range(0, 10, 3));  // → [0, 3, 6, 9]
```

## Mutating vs Non-Mutating

:::eli10 Changing the toy vs building a copy
Some methods change your actual row of lockers (**mutating**): they move things around
in the original. Others leave the original alone and build you a **brand-new row** with
the change (**non-mutating**). In React and Redux you almost always want the
"brand-new row" kind, so the app can notice something changed.
:::

| Mutates the original | Returns a new array/value (original untouched) |
|----------------------|------------------------------------------------|
| `push`, `pop` | `concat`, `slice` |
| `shift`, `unshift` | `map`, `filter`, `flat`, `flatMap` |
| `splice` | `toSpliced` (ES2023) |
| `sort` | `toSorted` (ES2023) |
| `reverse` | `toReversed` (ES2023) |
| `fill`, `copyWithin` | `with` (ES2023) |
| `arr[i] = x`, `arr.length = n` | `reduce`, `join`, `find`, `some`, `every`... |

:::tip Remember the trap three
`sort`, `reverse` and `splice` look like "query" methods but **mutate**. They're the
usual cause of "my React state changed but nothing re-rendered" bugs. Use `toSorted`,
`toReversed` and `toSpliced` instead.
:::

## Mutating Methods

### `push`, `pop`, `shift`, `unshift`

```js
const stack = [1, 2];
stack.push(3, 4);        // → returns new length 4; stack is [1, 2, 3, 4]
stack.pop();             // → returns 4; stack is [1, 2, 3]

const queue = [1, 2];
queue.unshift(0);        // → returns 3; queue is [0, 1, 2]
queue.shift();           // → returns 0; queue is [1, 2]
```

```text
        unshift →  [ 0 | 1 | 2 | 3 ]  ← push
        shift   ←                      → pop
          (start: slow, O(n))    (end: fast, O(1))
```

:::concept Why `shift`/`unshift` are slower
Adding or removing at the **end** is O(1): nothing else moves. Adding or removing at the
**start** means every other element's index changes, which is O(n) in general. For a
real queue with many items, use an index pointer or a linked structure instead of
`shift` in a hot loop.
:::

### `splice`: the Swiss army knife

`splice(start, deleteCount, ...itemsToInsert)` removes and/or inserts in place and
**returns the removed items**.

```js
const a = [1, 2, 3, 4, 5];
const removed = a.splice(1, 2);   // remove 2 items from index 1
console.log(removed, a);          // → [2, 3] [1, 4, 5]

const b = [1, 2, 3, 4, 5];
b.splice(1, 0, "x", "y");         // insert without removing
console.log(b);                   // → [1, "x", "y", 2, 3, 4, 5]

const c = [1, 2, 3];
c.splice(-1, 1, "z");             // replace the last item
console.log(c);                   // → [1, 2, "z"]
```

:::warning `splice` vs `slice`
One letter apart, opposite behaviour. `slice(start, end)` **copies** a part and never
mutates. `splice(start, count, ...items)` **cuts** the original. Memory aid: s**p**lice
**p**ermanently changes.
:::

### `sort` and `reverse`

```js
const letters = ["c", "a", "b"];
letters.sort();                   // mutates and returns the same array
console.log(letters);             // → ["a", "b", "c"]
letters.reverse();
console.log(letters);             // → ["c", "b", "a"]
```

Sorting gets its own section below because of the comparator trap.

### `fill` and `copyWithin`

```js
console.log([1, 2, 3, 4].fill(0, 1, 3));   // → [1, 0, 0, 4] (value, start, end)
console.log([1, 2, 3, 4, 5].copyWithin(0, 3)); // → [4, 5, 3, 4, 5]
// copyWithin(target, start, end): copy items 3..end to position 0
```

`copyWithin` is rare in app code; it exists mainly for typed-array performance work.

## Transforming: `map`, `filter`, `forEach`

:::eli10 The factory line
Imagine items moving along a conveyor belt. **`map`** is a machine that changes every
item (paints each toy red). **`filter`** is a gate that lets only some items through
(only the red toys). **`forEach`** is a worker who looks at each item and does something,
but doesn't put anything back on the belt.
:::

All of these take a callback `(element, index, array) => ...`.

### `map`: transform every item

```js
const prices = [100, 250, 80];
const withTax = prices.map((p) => p * 1.18);
console.log(withTax);             // → [118, 295, 94.39999999999999] (floats! see Ch. 7)
const doubled = prices.map((p) => p * 2);
console.log(doubled);             // → [200, 500, 160]

const users = [{ id: 1, name: "Ana" }, { id: 2, name: "Ben" }];
const names = users.map((u) => u.name);          // → ["Ana", "Ben"]
const labels = users.map((u, i) => `${i + 1}. ${u.name}`); // → ["1. Ana", "2. Ben"]
```

`map` always returns an array of the **same length**. If you don't use the result, you
wanted `forEach`.

### `filter`: keep matching items

```js
const nums = [5, 12, 8, 130, 44];
const big = nums.filter((n) => n > 10);          // → [12, 130, 44]

const todos = [
  { text: "Read", done: true },
  { text: "Code", done: false },
];
const pending = todos.filter((t) => !t.done);    // → [{ text: "Code", done: false }]

// Remove falsy values
console.log([0, "a", "", null, "b"].filter(Boolean)); // → ["a", "b"]

// Remove an item immutably (common in React)
const without = todos.filter((t) => t.text !== "Read");
```

### `forEach`: run a side effect

```js
["a", "b"].forEach((letter, i) => console.log(i, letter)); // → 0 a, 1 b
const result = [1, 2].forEach((n) => n * 2);
console.log(result);              // → undefined (forEach returns nothing)
```

:::warning `forEach` can't `break` and doesn't `await`
To stop early, use `for...of`, `some`, `every` or `find`. For `async` work, use
`for...of` with `await` or `Promise.all(arr.map(...))`.
:::

### Chaining

```js
const orders = [
  { id: 1, total: 500, status: "paid" },
  { id: 2, total: 1200, status: "pending" },
  { id: 3, total: 300, status: "paid" },
];

const paidIds = orders
  .filter((o) => o.status === "paid")
  .map((o) => o.id);
console.log(paidIds); // → [1, 3]
```

## `reduce`: Combine Everything into One Value

:::eli10 A snowball rolling downhill
`reduce` is like rolling a snowball down a hill of snow. You start with a small ball
(the **initial value**). At each step, the ball picks up the next bit of snow (the next
item) and gets bigger. At the bottom, you have one big snowball: the **result**.
:::

```js
array.reduce((accumulator, currentItem, index, array) => newAccumulator, initialValue);
```

```js
const nums = [1, 2, 3, 4];
const sum = nums.reduce((total, n) => total + n, 0);
console.log(sum); // → 10
```

```text
step   accumulator   n    returns
 1         0         1       1
 2         1         2       3
 3         3         3       6
 4         6         4      10   ← final result
```

### Always pass an initial value

```js
[].reduce((a, b) => a + b, 0);   // → 0
[].reduce((a, b) => a + b);      // → TypeError: Reduce of empty array with no initial value
```

Without an initial value, the first element is used as the accumulator and iteration
starts at index 1. That breaks on empty arrays and when the accumulator type differs from
the items (like building an object from an array of strings).

### Recipe: counting

```js
const words = ["apple", "bob", "apple", "cat", "bob", "apple"];
const counts = words.reduce((acc, word) => {
  acc[word] = (acc[word] ?? 0) + 1;
  return acc;
}, {});
console.log(counts); // → { apple: 3, bob: 2, cat: 1 }
```

### Recipe: grouping

```js
const people = [
  { name: "Asha", city: "Pune" },
  { name: "Ravi", city: "Delhi" },
  { name: "Meera", city: "Pune" },
];

const byCity = people.reduce((acc, person) => {
  (acc[person.city] ??= []).push(person.name);
  return acc;
}, {});
console.log(byCity); // → { Pune: ["Asha", "Meera"], Delhi: ["Ravi"] }
```

(ES2024 has a built-in for this: `Object.groupBy`, below.)

### Recipe: indexing by id (array → lookup object)

```js
const usersById = [{ id: 7, name: "Ana" }, { id: 9, name: "Ben" }]
  .reduce((acc, u) => {
    acc[u.id] = u;
    return acc;
  }, {});
console.log(usersById[9].name); // → "Ben"
```

This "normalised" shape is exactly what Redux Toolkit's `createEntityAdapter` produces.

### Recipe: flattening

```js
const nested = [[1, 2], [3], [4, 5]];
const flat = nested.reduce((acc, arr) => acc.concat(arr), []);
console.log(flat); // → [1, 2, 3, 4, 5]
// Built-in: nested.flat()
```

### Recipe: max, min, and several results at once

```js
const scores = [72, 95, 88, 61];
const stats = scores.reduce(
  (acc, s) => ({
    min: Math.min(acc.min, s),
    max: Math.max(acc.max, s),
    sum: acc.sum + s,
  }),
  { min: Infinity, max: -Infinity, sum: 0 }
);
console.log(stats, stats.sum / scores.length);
// → { min: 61, max: 95, sum: 316 } 79
```

### Recipe: running a pipeline

```js
const pipeline = [(x) => x + 1, (x) => x * 10, (x) => `Result: ${x}`];
console.log(pipeline.reduce((value, fn) => fn(value), 4)); // → "Result: 50"
```

`reduceRight` does the same from the last item to the first:

```js
console.log([1, 2, 3, 4].reduceRight((acc, n) => acc + n, "")); // → "4321"
```

:::tip Readability first
`reduce` can do anything, which is also its danger. If a `for...of` loop or a
`filter().map()` chain is clearer, use that. Spreading the accumulator inside `reduce`
(`{ ...acc, [k]: v }`) on large arrays is O(n²): mutate the local accumulator instead,
which is safe because you created it.
:::

## Searching

### `find`, `findIndex`, `findLast`, `findLastIndex`

```js
const nums = [5, 12, 8, 130, 44];
nums.find((n) => n > 10);          // → 12    (first matching item)
nums.findIndex((n) => n > 10);     // → 1
nums.findLast((n) => n > 10);      // → 44    (ES2023, searches from the end)
nums.findLastIndex((n) => n > 10); // → 4

nums.find((n) => n > 1000);        // → undefined
nums.findIndex((n) => n > 1000);   // → -1
```

```js
const users = [{ id: 1, name: "Ana" }, { id: 2, name: "Ben" }];
const ben = users.find((u) => u.id === 2);
console.log(ben?.name); // → "Ben"
```

### `some` and `every`

```js
const ages = [12, 19, 25];
ages.some((a) => a >= 18);   // → true   (at least one)
ages.every((a) => a >= 18);  // → false  (not all)

[].some((x) => x > 5);       // → false  (nothing matched)
[].every((x) => x > 5);      // → true   (vacuous truth: no item failed)
```

Both **stop early**: `some` at the first `true`, `every` at the first `false`.

### `includes`, `indexOf`, `lastIndexOf`

```js
const tags = ["js", "css", "js"];
tags.includes("css");       // → true
tags.indexOf("js");         // → 0
tags.lastIndexOf("js");     // → 2
tags.indexOf("html");       // → -1

[NaN].includes(NaN);        // → true  (SameValueZero)
[NaN].indexOf(NaN);         // → -1    (strict equality)
[{ id: 1 }].includes({ id: 1 }); // → false (different object)
```

:::tip Which search method?
- Need the **item**? `find` / `findLast`.
- Need the **position**? `findIndex` (with a condition) or `indexOf` (exact value).
- Need **yes/no**? `includes` (exact value) or `some` (condition).
- For repeated lookups in big lists, build a `Set` or a lookup object once: `Set.has` is
  O(1) while `includes` is O(n).
:::

## Combining, Slicing and Converting

### `concat` and spread

```js
const a = [1, 2];
const b = [3, 4];
a.concat(b, 5);        // → [1, 2, 3, 4, 5]
[...a, ...b, 5];       // → same, more common today
[1].concat([2, [3]]);  // → [1, 2, [3]] (only one level is unpacked)
```

### `slice`

```js
const letters = ["a", "b", "c", "d", "e"];
letters.slice(1, 3);   // → ["b", "c"]   (end excluded)
letters.slice(-2);     // → ["d", "e"]
letters.slice();       // → shallow copy of the whole array
```

### `at`

```js
const items = ["first", "middle", "last"];
items.at(0);    // → "first"
items.at(-1);   // → "last"   (instead of items[items.length - 1])
```

### `join`

```js
["2025", "06", "01"].join("-");   // → "2025-06-01"
[1, 2, 3].join();                 // → "1,2,3" (default separator is a comma)
[1, null, undefined, 3].join("-");// → "1---3" (null/undefined become "")
```

### `flat` and `flatMap`

```js
const nested = [1, [2, [3, [4]]]];
nested.flat();          // → [1, 2, [3, [4]]]  (depth 1 by default)
nested.flat(2);         // → [1, 2, 3, [4]]
nested.flat(Infinity);  // → [1, 2, 3, 4]

// flatMap = map then flat(1), in one pass
const sentences = ["hello world", "hi"];
sentences.flatMap((s) => s.split(" ")); // → ["hello", "world", "hi"]

// flatMap can also filter: return [] to drop, [x] to keep, [x, y] to expand
[1, 2, 3].flatMap((n) => (n % 2 ? [n, n * 10] : [])); // → [1, 10, 3, 30]
```

### `keys`, `values`, `entries`

These return **iterators**, used with `for...of` or spread.

```js
const colors = ["red", "green"];
[...colors.keys()];     // → [0, 1]
[...colors.values()];   // → ["red", "green"]
[...colors.entries()];  // → [[0, "red"], [1, "green"]]

for (const [i, color] of colors.entries()) {
  console.log(`${i}: ${color}`); // → 0: red, 1: green
}
```

## ES2023 Change-by-Copy Methods

:::eli10 Ask for a changed copy
These four methods are polite twins of the "trap three". Instead of rearranging your
original lockers, they build a new row with the change and leave yours exactly as it was.
:::

| Mutating | Copying twin (ES2023) |
|----------|----------------------|
| `sort(fn)` | `toSorted(fn)` |
| `reverse()` | `toReversed()` |
| `splice(i, n, ...x)` | `toSpliced(i, n, ...x)` |
| `arr[i] = x` | `with(i, x)` |

```js
const original = [3, 1, 2];

const sorted = original.toSorted();          // → [1, 2, 3]
const reversed = original.toReversed();      // → [2, 1, 3]
const spliced = original.toSpliced(1, 1);    // → [3, 2]
const replaced = original.with(0, 99);       // → [99, 1, 2]
const lastReplaced = original.with(-1, 0);   // → [3, 1, 0]

console.log(original);                       // → [3, 1, 2]  (untouched)
```

```js
// React state update, before and after ES2023
setItems((items) => [...items].sort(byName));   // old: copy, then sort
setItems((items) => items.toSorted(byName));    // new: one clear step

setItems((items) => items.with(index, updatedItem)); // replace one item
```

:::note Support
`toSorted`, `toReversed`, `toSpliced` and `with` are ES2023: Chrome 110+, Firefox 115+,
Safari 16+, Node 20+. They're also available on typed arrays (except `toSpliced`).
`with` throws a `RangeError` for an out-of-range index rather than growing the array.
:::

## Grouping: `Object.groupBy` and `Map.groupBy`

ES2024 added built-in grouping.

```js
const people = [
  { name: "A", age: 21 },
  { name: "B", age: 15 },
  { name: "C", age: 30 },
];

const groups = Object.groupBy(people, (p) => (p.age >= 18 ? "adult" : "minor"));
console.log(groups.adult); // → [{ name: "A", age: 21 }, { name: "C", age: 30 }]
console.log(groups.minor); // → [{ name: "B", age: 15 }]

// Map.groupBy allows any key type (objects, booleans) and keeps key types
const byIsAdult = Map.groupBy(people, (p) => p.age >= 18);
console.log(byIsAdult.get(true).length); // → 2
```

:::concept Details of `Object.groupBy`
- It's a static method on `Object`, not `Array.prototype.groupBy` (that name broke old
  websites that had added their own `groupBy`).
- It works on any **iterable**, not just arrays.
- The result is a **null-prototype object**: no inherited keys like `toString`, so a group
  named `"constructor"` is safe. But `groups.hasOwnProperty` doesn't exist; use
  `Object.hasOwn(groups, key)`.
- Group arrays contain the **same** element references (not copies).
- Support: Chrome 117+, Firefox 119+, Safari 17.4+, Node 21+.
:::

## Sorting Properly

### The default sort compares strings

```js
[10, 1, 5, 100].sort();
// → [1, 10, 100, 5]   (!!)
```

:::concept Why numbers sort "wrongly"
Without a comparator, `sort` converts every element to a **string** and compares UTF-16
code units. `"10"` comes before `"5"` because `"1"` < `"5"`. `undefined` values are always
moved to the end, and holes after them.
:::

### Comparator rules

The comparator `(a, b) => number` returns:

- a **negative** number → `a` comes first
- a **positive** number → `b` comes first
- `0` → keep their relative order

```js
const nums = [10, 1, 5, 100];
nums.toSorted((a, b) => a - b);  // → [1, 5, 10, 100]  ascending
nums.toSorted((a, b) => b - a);  // → [100, 10, 5, 1]  descending

const users = [
  { name: "Zoe", age: 30 },
  { name: "adam", age: 25 },
  { name: "Ben", age: 30 },
];

// Strings: use localeCompare
users.toSorted((a, b) => a.name.localeCompare(b.name));
// → adam, Ben, Zoe

// Multiple keys: age descending, then name
users.toSorted((a, b) => b.age - a.age || a.name.localeCompare(b.name));
// → Ben (30), Zoe (30), adam (25)

// Dates
events.toSorted((a, b) => a.date - b.date); // Date objects subtract to numbers
```

:::warning Comparator pitfalls
- **Returning a boolean**: `(a, b) => a > b` returns `true`/`false` (1/0), never negative.
  Results are inconsistent across engines. Always return a negative, zero or positive
  number.
- **Subtraction with huge or non-numeric values** can overflow or give `NaN`; for strings
  use `localeCompare`.
- **Inconsistent comparators** (random, or rules that contradict each other) give
  unpredictable order. Never shuffle with `sort(() => Math.random() - 0.5)`; it's biased.
  Use Fisher–Yates (see exercises).
:::

:::note Stable sort
Since ES2019, `sort` is **stable**: items that compare equal keep their original order.
That's why sorting by one key, then by another, works predictably.
:::

## Sparse Arrays and Holes

:::eli10 Lockers that were never built
A sparse array is a row where some locker numbers exist on paper but there's **no locker
there at all**. That's different from a locker that exists and contains "nothing"
(`undefined`).
:::

```js
const sparse = [1, , 3];         // a hole at index 1
console.log(sparse.length);      // → 3
console.log(1 in sparse);        // → false (no element there)
console.log(sparse[1]);          // → undefined (reading a hole gives undefined)

const arr = [1, 2, 3];
arr[10] = 11;                    // creates holes 3..9
console.log(arr.length);         // → 11

const cut = [1, 2, 3, 4];
cut.length = 2;                  // truncates!
console.log(cut);                // → [1, 2]
```

Methods treat holes inconsistently:

| Method | Holes |
|--------|-------|
| `forEach`, `map`, `filter`, `reduce`, `some`, `every` | skipped |
| `map` result | keeps the hole |
| `for...of`, spread, `Array.from` | treated as `undefined` |
| `includes`, `find`, `findIndex` | treated as `undefined` |
| `indexOf` | skipped |
| `join` | empty string |
| ES2023 `toSorted`, `with`... | converted to `undefined` |

```js
const s = [1, , 3];
console.log(s.map((x) => x * 2));   // → [2, <1 empty item>, 6]
console.log([...s]);                // → [1, undefined, 3]
console.log(s.includes(undefined)); // → true
console.log(s.indexOf(undefined));  // → -1
```

:::tip Avoid holes
Holes are slower (engines switch to a less optimised "holey" or dictionary storage) and
confusing. Never use `delete arr[i]` (it leaves a hole); use `splice` or `filter`.
:::

## Array-Like Objects

An **array-like** has a `length` and indexed elements but isn't a real array: `arguments`,
`NodeList`, `HTMLCollection`, strings, `{ length: 2, 0: "a", 1: "b" }`.

```js
const arrayLike = { length: 2, 0: "a", 1: "b" };
// arrayLike.map(...)                → TypeError: not a function

Array.from(arrayLike);               // → ["a", "b"]
Array.prototype.map.call("abc", (c) => c.toUpperCase()); // → ["A", "B", "C"]

// DOM
// const buttons = document.querySelectorAll("button"); // NodeList
// buttons.forEach(...)                   // NodeList has forEach
// Array.from(buttons).map(...)           // convert for map/filter
// [...buttons].filter(...)               // NodeList is iterable, spread works
```

:::note Iterable vs array-like
**Iterable** means it has `Symbol.iterator` (works with `for...of` and spread): arrays,
strings, Maps, Sets, NodeLists. **Array-like** means it has `length` and indexes.
`Array.from` accepts both; spread needs an iterable.
:::

## Performance Notes

:::concept How engines store arrays
V8 tracks an array's **elements kind**: packed small integers (fastest), packed doubles,
packed generic elements, and "holey" versions of each. Arrays only move towards more
general kinds, never back. Adding a string to a number array, or creating a hole, makes
the whole array slower for its lifetime. Very sparse arrays switch to slow dictionary
mode.

Practical tips:

- Keep arrays **homogeneous** (all numbers, or all objects of the same shape).
- Avoid holes: don't pre-size with `new Array(n)` and fill out of order; push in order or
  use `Array.from`.
- Prefer `push` / `pop` over `unshift` / `shift` for big arrays.
- For membership checks in a loop, convert to a `Set` first: `includes` inside a loop is
  O(n·m).
- Chaining `filter().map()` creates intermediate arrays: fine for UI-sized lists; for
  millions of items, combine steps in one loop or `reduce`.
- Measure with DevTools before optimising.
:::

```js
// O(n * m): includes inside filter
const blocked = ["u3", "u7", "u9"];
const visible1 = users.filter((u) => !blocked.includes(u.id));

// O(n + m): Set lookup is O(1)
const blockedSet = new Set(blocked);
const visible2 = users.filter((u) => !blockedSet.has(u.id));
```

## Big Cheat Sheet

| Method | Mutates? | Returns | One-line purpose |
|--------|----------|---------|------------------|
| `push(...x)` | yes | new length | add to end |
| `pop()` | yes | removed item | remove from end |
| `unshift(...x)` | yes | new length | add to start |
| `shift()` | yes | removed item | remove from start |
| `splice(i, n, ...x)` | yes | removed items | remove/insert anywhere |
| `sort(fn)` | yes | same array | sort in place |
| `reverse()` | yes | same array | reverse in place |
| `fill(v, s, e)` | yes | same array | fill a range |
| `copyWithin(t, s, e)` | yes | same array | copy a range inside |
| `toSorted(fn)` | no | new array | sorted copy |
| `toReversed()` | no | new array | reversed copy |
| `toSpliced(i, n, ...x)` | no | new array | spliced copy |
| `with(i, v)` | no | new array | copy with one item replaced |
| `map(fn)` | no | new array | transform each |
| `filter(fn)` | no | new array | keep matches |
| `reduce(fn, init)` | no | any value | combine into one |
| `reduceRight(fn, init)` | no | any value | combine from the end |
| `forEach(fn)` | no | `undefined` | side effect per item |
| `find(fn)` | no | item or `undefined` | first match |
| `findIndex(fn)` | no | index or -1 | first match position |
| `findLast(fn)` | no | item or `undefined` | last match |
| `findLastIndex(fn)` | no | index or -1 | last match position |
| `some(fn)` | no | boolean | any match? |
| `every(fn)` | no | boolean | all match? |
| `includes(v)` | no | boolean | contains value? |
| `indexOf(v)` | no | index or -1 | position of value |
| `lastIndexOf(v)` | no | index or -1 | last position of value |
| `flat(depth)` | no | new array | flatten nesting |
| `flatMap(fn)` | no | new array | map then flatten 1 level |
| `concat(...x)` | no | new array | join arrays |
| `slice(s, e)` | no | new array | copy a part |
| `join(sep)` | no | string | items to text |
| `at(i)` | no | item | read with negative index |
| `keys()` / `values()` / `entries()` | no | iterator | iterate indexes/values/pairs |
| `Array.from(x, fn)` | n/a | new array | from iterable/array-like |
| `Array.of(...x)` | n/a | new array | from arguments |
| `Array.isArray(x)` | n/a | boolean | is it an array? |
| `Object.groupBy(x, fn)` | n/a | object | group into object |
| `Map.groupBy(x, fn)` | n/a | Map | group into Map |

## Practice

:::question Q1. Name the array methods that mutate the original array.
**Answer:** `push`, `pop`, `shift`, `unshift`, `splice`, `sort`, `reverse`, `fill` and
`copyWithin` (plus index assignment and setting `length`). Their non-mutating ES2023
counterparts are `toSorted`, `toReversed`, `toSpliced` and `with`.
:::

:::question Q2. What does this print?
```js
console.log([10, 9, 1, 100].sort());
```
**Answer:** `[1, 10, 100, 9]`. Without a comparator, elements are compared as strings.
Use `.sort((a, b) => a - b)` for numeric order.
:::

:::question Q3. What's the difference between `map` and `forEach`?
**Answer:** `map` returns a **new array** of the same length containing each callback's
return value. `forEach` returns `undefined` and is only for side effects. Use `map` to
transform data (e.g., rendering lists in React) and `forEach` when you don't need a
result.
:::

:::question Q4. Why should you always pass an initial value to `reduce`?
**Answer:** Without it, `reduce` uses the first element as the accumulator and starts at
index 1. On an empty array it throws `TypeError`. And when the result type differs from
the element type (e.g., building an object or a sum of a property), the first element
would be the wrong type.
:::

:::question Q5. What do these return?
```js
[].some(() => true);
[].every(() => false);
[NaN].includes(NaN);
[NaN].indexOf(NaN);
```
**Answer:** `false`, `true`, `true`, `-1`. `some` on an empty array finds no match.
`every` on an empty array is vacuously true. `includes` uses SameValueZero (NaN equals
NaN), `indexOf` uses strict equality.
:::

:::question Q6. What's wrong with `Array(3).fill({})`?
**Answer:** All three slots hold the **same** object reference, so changing one changes
"all of them". Use `Array.from({ length: 3 }, () => ({}))` to create a new object per slot.
:::

:::question Q7. What's the difference between `find` and `filter`?
**Answer:** `find` returns the **first** matching element (or `undefined`) and stops
searching. `filter` returns a **new array** of all matching elements (possibly empty) and
always checks every element.
:::

:::question Q8. What does this print?
```js
const arr = [1, 2, 3];
const copy = arr;
const sorted = copy.sort((a, b) => b - a);
console.log(arr, sorted === arr);
```
**Answer:** `[3, 2, 1] true`. `copy` is the same reference as `arr`, and `sort` mutates in
place and returns the same array. Use `arr.toSorted(...)` to keep `arr` unchanged.
:::

:::question Q9. When would you use `Map.groupBy` instead of `Object.groupBy`?
**Answer:** When group keys aren't strings: booleans, numbers you want to keep as numbers,
or objects. `Object.groupBy` converts keys to strings (property keys); `Map.groupBy` keeps
the original key values and identity.
:::

:::exercise Implement `myMap`, `myFilter` and `myReduce`
Write your own versions as plain functions (don't modify `Array.prototype`). Support the
`(element, index, array)` callback signature and an optional initial value for reduce.

**Solution**

```js
function myMap(arr, fn) {
  const out = [];
  for (let i = 0; i < arr.length; i++) {
    if (i in arr) out[i] = fn(arr[i], i, arr); // skip holes like the real map
  }
  out.length = arr.length;
  return out;
}

function myFilter(arr, fn) {
  const out = [];
  for (let i = 0; i < arr.length; i++) {
    if (i in arr && fn(arr[i], i, arr)) out.push(arr[i]);
  }
  return out;
}

function myReduce(arr, fn, ...init) {
  let i = 0;
  let acc;
  if (init.length > 0) {
    acc = init[0];
  } else {
    while (i < arr.length && !(i in arr)) i++;   // find first real element
    if (i >= arr.length) {
      throw new TypeError("Reduce of empty array with no initial value");
    }
    acc = arr[i++];
  }
  for (; i < arr.length; i++) {
    if (i in arr) acc = fn(acc, arr[i], i, arr);
  }
  return acc;
}

console.log(myMap([1, 2, 3], (n) => n * 2));         // → [2, 4, 6]
console.log(myFilter([1, 2, 3, 4], (n) => n % 2));   // → [1, 3]
console.log(myReduce([1, 2, 3], (a, n) => a + n));   // → 6
console.log(myReduce([], (a, n) => a + n, 0));       // → 0
```

Why it works: it mirrors the spec. The rest parameter `...init` tells apart "no initial
value passed" from "initial value is `undefined`", which a plain parameter can't do.
:::

:::exercise Shuffle correctly (Fisher–Yates)
Write `shuffle(arr)` that returns a new, uniformly shuffled array without mutating the
input.

**Solution**

```js
function shuffle(arr) {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1)); // 0..i inclusive
    [out[i], out[j]] = [out[j], out[i]];           // swap
  }
  return out;
}

const deck = [1, 2, 3, 4, 5];
console.log(shuffle(deck)); // e.g. [3, 5, 1, 4, 2]
console.log(deck);          // → [1, 2, 3, 4, 5] (unchanged)
```

Why it works: each position from the end picks a random element from the not-yet-placed
part, so every permutation is equally likely. `sort(() => Math.random() - 0.5)` is biased
because sort algorithms assume a consistent comparator.
:::

:::exercise Shopping cart report
Given an array of cart lines, produce: total price, total quantity, the most expensive
line, and lines grouped by category, without mutating the input.

```js
const cart = [
  { name: "Pen", category: "stationery", price: 20, qty: 5 },
  { name: "Mouse", category: "electronics", price: 650, qty: 1 },
  { name: "Notebook", category: "stationery", price: 60, qty: 3 },
  { name: "Cable", category: "electronics", price: 199, qty: 2 },
];
```

**Solution**

```js
const lineTotal = (line) => line.price * line.qty;

const report = {
  totalPrice: cart.reduce((sum, line) => sum + lineTotal(line), 0),
  totalQty: cart.reduce((sum, line) => sum + line.qty, 0),
  mostExpensive: cart.toSorted((a, b) => lineTotal(b) - lineTotal(a))[0].name,
  byCategory: Object.groupBy(cart, (line) => line.category),
};

console.log(report.totalPrice);                      // → 1328
console.log(report.totalQty);                        // → 11
console.log(report.mostExpensive);                   // → "Mouse"
console.log(report.byCategory.stationery.map((l) => l.name)); // → ["Pen", "Notebook"]
```

Why it works: each question maps to one method: sums use `reduce` with an initial value,
the "most expensive" uses a non-mutating `toSorted` with a numeric comparator, and grouping
uses `Object.groupBy`. The original `cart` is never changed.
:::

:::remember
- Prefer array literals and `Array.from({ length }, fn)`; avoid `Array(n)` and `fill` with objects.
- `push/pop/shift/unshift/splice/sort/reverse/fill/copyWithin` mutate; `toSorted/toReversed/toSpliced/with` are their copying twins.
- `map` transforms, `filter` selects, `reduce` combines (always give an initial value), `forEach` only runs side effects.
- `find`/`findLast` return items, `findIndex`/`indexOf` return positions, `some`/`every`/`includes` return booleans.
- The default sort compares strings; always pass a comparator that returns negative, zero or positive.
- `Object.groupBy` and `Map.groupBy` (ES2024) replace hand-written grouping reducers.
- Holes in sparse arrays behave inconsistently and slow arrays down; avoid them.
- For repeated lookups, use a `Set` or lookup object instead of `includes` inside loops.
:::
