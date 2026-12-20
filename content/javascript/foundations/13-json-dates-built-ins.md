# JSON, Dates & Useful Built-ins

:::goals
- Convert data to and from JSON with `JSON.stringify` and `JSON.parse`
- Use the replacer, space, `toJSON` and reviver features, and know exactly what JSON drops
- Work with `Date` safely: 0-based months, parsing rules, time zones and date maths
- Format dates for humans with `Intl.DateTimeFormat` and `Intl.RelativeTimeFormat`
- Know what Temporal is and where it stands today
- Deep-copy data with `structuredClone` and know its limits
- Generate random values and IDs correctly with `Math.random`, `crypto.randomUUID` and `crypto.getRandomValues`
- Schedule work with `setTimeout`, `setInterval` and `clearTimeout`
:::

## JSON

:::eli10 JSON is a universal postcard
Two computers want to share a toy list, but one speaks JavaScript and the other speaks
Python. So they write the list on a **postcard** in a simple format both understand:
text with curly braces, square brackets, quotes and commas. That postcard format is
**JSON** (JavaScript Object Notation). `JSON.stringify` writes the postcard;
`JSON.parse` reads it back into real objects.
:::

JSON is a **text** format. It looks like JavaScript objects, but it's stricter:

| JSON allows | JSON does not allow |
|-------------|---------------------|
| objects `{}`, arrays `[]` | functions, `undefined`, symbols |
| strings in **double** quotes | single quotes, template literals |
| numbers (finite) | `NaN`, `Infinity`, BigInt, hex, leading zeros |
| `true`, `false`, `null` | comments, trailing commas |
| keys in double quotes | unquoted keys |

```json
{
  "id": 42,
  "name": "Asha",
  "tags": ["admin", "beta"],
  "active": true,
  "manager": null
}
```

## `JSON.stringify`

```js
const user = { id: 42, name: "Asha", tags: ["admin"], active: true };

const text = JSON.stringify(user);
console.log(text);          // → '{"id":42,"name":"Asha","tags":["admin"],"active":true}'
console.log(typeof text);   // → "string"
```

### What gets dropped or changed

```js
const tricky = {
  a: undefined,             // dropped
  b: () => 1,               // dropped
  c: Symbol("s"),           // dropped
  d: NaN,                   // → null
  e: Infinity,              // → null
  f: new Date(0),           // → ISO string (Date has toJSON)
  g: [undefined, () => 1],  // in arrays: → null (to keep positions)
  h: new Map([[1, 2]]),     // → {} (Map has no enumerable own properties)
  i: new Set([1]),          // → {}
  k: -0,                    // → 0
};

console.log(JSON.stringify(tricky));
// → {"d":null,"e":null,"f":"1970-01-01T00:00:00.000Z","g":[null,null],"h":{},"i":{},"k":0}
```

| Value | In an object | In an array | At the top level |
|-------|--------------|-------------|------------------|
| `undefined`, function, symbol | key removed | `null` | returns `undefined` |
| `NaN`, `Infinity` | `null` | `null` | `"null"` |
| `Date` | ISO string | ISO string | ISO string |
| `Map`, `Set` | `{}` | `{}` | `"{}"` |
| `BigInt` | **TypeError** | **TypeError** | **TypeError** |
| circular reference | **TypeError** | **TypeError** | n/a |

:::warning Silent data loss
`JSON.stringify` doesn't warn you. A `Map` silently becomes `{}`, `undefined` fields
vanish, and Dates come back as **strings**, not `Date` objects. Convert special types
yourself (see replacer and reviver below).
:::

```js
const a = {};
a.self = a;
JSON.stringify(a); // → TypeError: Converting circular structure to JSON
```

### Pretty printing with `space`

```js
const data = { a: 1, b: [1, 2] };
console.log(JSON.stringify(data, null, 2));
```

```text
{
  "a": 1,
  "b": [
    1,
    2
  ]
}
```

`space` can be a number (1–10 spaces) or a string like `"\t"`.

### The replacer

The second argument controls what's included. It can be an **array of keys** (an
allow-list) or a **function** called for every key/value.

```js
const account = { name: "Asha", password: "secret", age: 30 };

// Allow-list
console.log(JSON.stringify(account, ["name", "age"]));
// → {"name":"Asha","age":30}

// Function: return undefined to drop, or a new value to replace
const json = JSON.stringify(account, (key, value) => {
  if (key === "password") return undefined;     // remove secrets
  return value;
});
console.log(json); // → {"name":"Asha","age":30}

// Make Map, Set and BigInt serialisable
const replacer = (key, value) => {
  if (value instanceof Map) return { __type: "Map", entries: [...value] };
  if (value instanceof Set) return { __type: "Set", values: [...value] };
  if (typeof value === "bigint") return { __type: "BigInt", value: value.toString() };
  return value;
};
console.log(JSON.stringify({ m: new Map([["x", 1]]), n: 10n }, replacer));
// → {"m":{"__type":"Map","entries":[["x",1]]},"n":{"__type":"BigInt","value":"10"}}
```

:::concept How the replacer is called
The function is first called with key `""` and the **whole value** (the root), then for
every property, depth-first. `this` is the object that holds the current key. Values are
passed **after** `toJSON` is applied, which is why a Date already arrives as a string
(use `this[key]` to see the original Date).
:::

### `toJSON`: let an object describe itself

If an object has a `toJSON()` method, `JSON.stringify` uses its return value.

```js
class Money {
  constructor(cents, currency) {
    this.cents = cents;
    this.currency = currency;
  }
  toJSON() {
    return { amount: this.cents / 100, currency: this.currency };
  }
}

console.log(JSON.stringify({ price: new Money(1999, "INR") }));
// → {"price":{"amount":19.99,"currency":"INR"}}
```

That's how `Date` works: `Date.prototype.toJSON` returns `toISOString()`.

## `JSON.parse`

```js
const parsed = JSON.parse('{"id":42,"tags":["a","b"]}');
console.log(parsed.tags[1]); // → "b"

JSON.parse("[1, 2, 3]");     // → [1, 2, 3]
JSON.parse('"hello"');       // → "hello"
JSON.parse("true");          // → true

JSON.parse("{'a': 1}");      // → SyntaxError (single quotes)
JSON.parse('{"a": 1,}');     // → SyntaxError (trailing comma)
JSON.parse("");              // → SyntaxError (empty string)
```

:::tip Always guard `JSON.parse` on untrusted input
Data from `localStorage`, URLs, files or APIs can be missing or corrupted. Wrap the parse
in `try`/`catch` and fall back to a default (see the `safeParse` exercise in Chapter 12).
:::

### The reviver

The second argument to `parse` is a function that can transform each value on the way
in, bottom-up. It's the natural partner of a replacer.

```js
const json = '{"title":"Launch","at":"2025-01-15T10:30:00.000Z"}';

const event = JSON.parse(json, (key, value) => {
  if (key === "at") return new Date(value);   // revive the Date
  return value;
});

console.log(event.at instanceof Date);        // → true
console.log(event.at.getUTCHours());          // → 10

// Generic ISO-date reviver
const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const dateReviver = (key, value) =>
  typeof value === "string" && ISO_DATE.test(value) ? new Date(value) : value;
```

:::warning JSON numbers and big IDs
`JSON.parse` turns every number into a JS `number`, so IDs bigger than 2^53 − 1 are
silently rounded: `JSON.parse('{"id": 9007199254740993}').id` gives
`9007199254740992`. That's why APIs send big IDs as **strings**. (Newer engines add
`context.source` to the reviver so you can read the raw text; check support before
relying on it.)
:::

### Common JSON uses

```js
// Save and load from localStorage (which only stores strings)
const prefs = { theme: "dark", fontSize: 16 };
localStorage.setItem("prefs", JSON.stringify(prefs));
const loaded = JSON.parse(localStorage.getItem("prefs") ?? "{}");

// Send to a server
await fetch("/api/prefs", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(prefs),
});

// Read a JSON response (parsing is done for you)
const res = await fetch("/api/user");
const userData = await res.json();
```

## Dates

:::eli10 A stopwatch that started in 1970
Inside every JavaScript `Date` is just **one number**: how many milliseconds have passed
since midnight, 1 January 1970, in London (UTC). That moment is called the **Unix
epoch**. Everything else (year, month, hour, "Wednesday") is worked out from that number
when you ask, using the time zone of the computer.
:::

```js
const now = new Date();
console.log(now.getTime());   // → e.g. 1765432109876  (ms since the epoch)
console.log(Date.now());      // → same kind of number, without creating a Date

const epoch = new Date(0);
console.log(epoch.toISOString()); // → "1970-01-01T00:00:00.000Z"
```

### Creating dates

```js
new Date();                          // now
new Date(1736937000000);             // from a timestamp (ms)
new Date(2025, 0, 15);               // 15 Jan 2025, 00:00 LOCAL time
new Date(2025, 0, 15, 14, 30);       // 15 Jan 2025, 14:30 local
new Date(Date.UTC(2025, 0, 15));     // 15 Jan 2025, 00:00 UTC
new Date("2025-01-15T10:30:00Z");    // ISO string with Z → UTC
new Date("2025-01-15T10:30:00+05:30"); // ISO with offset
```

### Pitfall 1: months are 0-based

```js
const d = new Date(2025, 1, 10);     // month 1 is FEBRUARY
console.log(d.toDateString());       // → "Mon Feb 10 2025"

console.log(d.getMonth());           // → 1  (February)
console.log(d.getDate());            // → 10 (day of month, 1-based!)
console.log(d.getDay());             // → 1  (day of week: 0 = Sunday)
```

| Getter | Range | Note |
|--------|-------|------|
| `getFullYear()` | e.g. 2025 | never use the legacy `getYear()` |
| `getMonth()` | 0–11 | **0 = January** |
| `getDate()` | 1–31 | day of the month |
| `getDay()` | 0–6 | **0 = Sunday** |
| `getHours()` | 0–23 | |
| `getTime()` | ms | timestamp, time-zone independent |

Every getter has a UTC twin: `getUTCFullYear()`, `getUTCMonth()`, `getUTCHours()`...

### Pitfall 2: overflow rolls over silently

```js
console.log(new Date(2025, 1, 31).toDateString()); // → "Mon Mar 03 2025" (no Feb 31)
console.log(new Date(2025, 12, 1).toDateString()); // → "Thu Jan 01 2026"

const jan31 = new Date(2025, 0, 31);
jan31.setMonth(1);                     // "add a month"
console.log(jan31.toDateString());     // → "Mon Mar 03 2025" (not Feb 28!)
```

The rollover is also a handy trick: day `0` of a month is the **last day of the previous
month**.

```js
const daysInFeb2025 = new Date(2025, 2, 0).getDate(); // month 2 = March, day 0
console.log(daysInFeb2025); // → 28
```

### Pitfall 3: parsing strings and time zones

:::warning Date-only strings are UTC, date-time strings are local
```js
// Machine in India (UTC+05:30):
new Date("2025-01-15");        // → 15 Jan 2025, 05:30 IST  (parsed as UTC midnight!)
new Date("2025-01-15T00:00");  // → 15 Jan 2025, 00:00 IST  (parsed as LOCAL)
```
A user in New York (UTC−5) who parses `"2025-01-15"` sees **14 January** in local time.
This causes "off by one day" bugs in date pickers.

Only the ISO format (`YYYY-MM-DDTHH:mm:ss.sssZ`) is guaranteed by the spec. Strings like
`"01/02/2025"` or `"15 Jan 2025"` are parsed in engine-specific ways. Never rely on them.
:::

```js
// An invalid date doesn't throw, it becomes "Invalid Date" with NaN inside
const bad = new Date("not a date");
console.log(bad.getTime());           // → NaN
console.log(Number.isNaN(bad.getTime())); // → true (the right validity check)
```

:::tip Rules that prevent most date bugs
1. **Store and send** instants as ISO strings in UTC (`date.toISOString()`) or as epoch
   milliseconds.
2. **Convert to local time only for display**, using `Intl.DateTimeFormat`.
3. For "calendar dates" with no time (birthdays, due dates), store the string
   `"2025-01-15"` and treat it as a plain date; don't turn it into a `Date` at midnight.
4. Never parse non-ISO strings with `new Date(string)`.
:::

### Date mutation and maths

`Date` objects are **mutable**: setters change the object in place.

```js
const start = new Date(2025, 0, 15);
const end = start;               // same object!
end.setDate(end.getDate() + 7);
console.log(start.toDateString()); // → "Wed Jan 22 2025" (start changed too)

// Copy first
const due = new Date(start);     // or new Date(start.getTime())
due.setDate(due.getDate() + 30); // adding days handles month rollover

// Difference between dates
const a = new Date(2025, 0, 1);
const b = new Date(2025, 2, 1);
const diffDays = Math.round((b - a) / (1000 * 60 * 60 * 24)); // dates subtract to ms
console.log(diffDays); // → 59
```

:::warning "A day" isn't always 24 hours
In time zones with daylight saving time, some local days are 23 or 25 hours long. Adding
`24 * 60 * 60 * 1000` ms can land on the wrong calendar day. Use `setDate(getDate() + n)`
for calendar days, and `Math.round` when converting a ms difference to days.
:::

## Formatting Dates with `Intl`

### `Intl.DateTimeFormat`

```js
const launch = new Date(Date.UTC(2025, 0, 15, 10, 30)); // 10:30 UTC

const indiaFmt = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "full",
  timeStyle: "short",
  timeZone: "Asia/Kolkata",
});
console.log(indiaFmt.format(launch));
// → "Wednesday, 15 January 2025 at 4:00 pm"

const usFmt = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "America/New_York",
});
console.log(usFmt.format(launch));
// → "Jan 15, 2025, 5:30 AM"

// Pick exactly the parts you want
const short = new Intl.DateTimeFormat("en-GB", {
  weekday: "short", day: "numeric", month: "short", year: "numeric",
});
console.log(short.format(new Date(2025, 0, 15))); // → "Wed, 15 Jan 2025"

// The user's own time zone
console.log(Intl.DateTimeFormat().resolvedOptions().timeZone); // e.g. "Asia/Kolkata"
```

:::note Exact output can vary
`Intl` output depends on the CLDR locale data shipped with the browser or Node version,
so spacing and punctuation can differ slightly (some use a narrow no-break space before
"AM"). Never compare formatted strings in tests; compare the underlying dates.
:::

`date.toLocaleDateString(locale, options)` and `toLocaleTimeString` are shortcuts that
create a formatter each call; reuse one `Intl.DateTimeFormat` in lists.

### `Intl.RelativeTimeFormat`

```js
const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
console.log(rtf.format(-1, "day"));   // → "yesterday"
console.log(rtf.format(0, "day"));    // → "today"
console.log(rtf.format(2, "week"));   // → "in 2 weeks"
console.log(rtf.format(-3, "hour"));  // → "3 hours ago"

const always = new Intl.RelativeTimeFormat("en"); // numeric: "always" (default)
console.log(always.format(-1, "day"));            // → "1 day ago"
```

A "time ago" helper that picks the right unit:

```js
const UNITS = [
  ["year", 60 * 60 * 24 * 365],
  ["month", 60 * 60 * 24 * 30],
  ["week", 60 * 60 * 24 * 7],
  ["day", 60 * 60 * 24],
  ["hour", 60 * 60],
  ["minute", 60],
  ["second", 1],
];

function timeAgo(date, now = new Date(), locale = "en") {
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const seconds = Math.round((date - now) / 1000);
  for (const [unit, secondsInUnit] of UNITS) {
    if (Math.abs(seconds) >= secondsInUnit || unit === "second") {
      return rtf.format(Math.round(seconds / secondsInUnit), unit);
    }
  }
}

const now = new Date(2025, 0, 15, 12, 0);
console.log(timeAgo(new Date(2025, 0, 15, 11, 15), now)); // → "45 minutes ago"
console.log(timeAgo(new Date(2025, 0, 14, 12, 0), now));  // → "yesterday"
console.log(timeAgo(new Date(2025, 0, 29, 12, 0), now));  // → "in 2 weeks"
```

## Temporal: The Future of Dates

:::eli10 A new, better clock is being installed
The old `Date` was built in 10 days in 1995 and copied from an old Java design. It has
bugs we can't fix without breaking websites. So the language is getting a **brand-new
set of date tools** called **Temporal**, built carefully with separate tools for "a
calendar date", "a time on the wall clock" and "an exact moment in a specific time zone".
:::

```js
// Temporal examples (where supported, or with a polyfill)
const today = Temporal.Now.plainDateISO();             // e.g. 2025-01-15
const due = today.add({ months: 1 });                   // immutable: returns a new value
const birthday = Temporal.PlainDate.from("2015-08-21"); // no time, no time zone
const meeting = Temporal.ZonedDateTime.from(
  "2025-03-10T09:00[America/New_York]"
);
const inIndia = meeting.withTimeZone("Asia/Kolkata");   // same instant, other zone
const age = today.since(birthday, { largestUnit: "year" }).years;
```

| Problem with `Date` | Temporal's fix |
|---------------------|----------------|
| Mutable | all objects are immutable |
| 0-based months | months are 1–12 |
| Only "local" or "UTC" | full IANA time-zone support |
| One type for everything | `PlainDate`, `PlainTime`, `PlainDateTime`, `ZonedDateTime`, `Instant`, `Duration` |
| Unreliable parsing | strict ISO 8601 / RFC 9557 parsing |
| Awkward maths | `add`, `subtract`, `until`, `since`, `round` with calendar-aware rules |

:::note Temporal status (stated honestly)
Temporal reached **Stage 3** of the TC39 process in 2021, after which engines began
implementing it. **Firefox shipped it first (version 139, 2025)**, and other engines have
been rolling it out since; it is expected to become part of the official standard once
two engines ship it. At the time of writing it is **not available in every browser or in
all Node.js LTS versions** (for example, Node 22 does not include it). Before using it in
production, check current support on MDN or caniuse, and use a polyfill such as
`@js-temporal/polyfill` or `temporal-polyfill` where needed. Until then, libraries like
`date-fns`, Day.js or Luxon cover the same needs.
:::

## `structuredClone`: Real Deep Copies

`structuredClone(value)` (all modern browsers, Node 17+) makes a **deep copy** using the
same algorithm the browser uses to send data to workers and store it in IndexedDB.

```js
const original = {
  date: new Date(0),
  tags: new Set(["a"]),
  map: new Map([["k", { deep: true }]]),
  nested: { list: [1, 2, 3] },
};
original.self = original;                  // circular references are fine

const copy = structuredClone(original);
copy.nested.list.push(4);

console.log(original.nested.list);         // → [1, 2, 3] (independent)
console.log(copy.date instanceof Date);    // → true      (types preserved)
console.log(copy.map.get("k"));            // → { deep: true }
console.log(copy.self === copy);           // → true      (cycle preserved)
```

| Copies correctly | Can't clone / loses |
|------------------|---------------------|
| objects, arrays, nested data | functions → `DataCloneError` |
| `Date`, `RegExp`, `Map`, `Set` | DOM nodes → `DataCloneError` |
| typed arrays, `ArrayBuffer`, `Blob`, `File` | class prototypes (instances become plain objects) |
| `Error` objects | getters/setters (copied as values), property descriptors |
| circular references | symbols as keys (skipped) |

```js
class Point { constructor() { this.x = 1; } move() {} }
const p = structuredClone(new Point());
console.log(p instanceof Point, p);   // → false { x: 1 }

structuredClone({ fn() {} });         // → DataCloneError: fn() {} could not be cloned.
```

:::tip Which copy method?
- **One level** (`{ ...obj }`, `[...arr]`): updating state, small changes.
- **Deep copy of data** (`structuredClone`): snapshots, undo history, test fixtures.
- **`JSON.parse(JSON.stringify(x))`**: the old trick; loses Dates, Maps, `undefined` and
  fails on cycles. Prefer `structuredClone`.
:::

## Random Numbers and IDs

### `Math.random`

`Math.random()` returns a float in `[0, 1)`: 0 included, 1 excluded.

```js
const randomInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

console.log(randomInt(1, 6));                 // dice: 1..6
console.log(pick(["rock", "paper", "scissors"]));
```

:::warning `Math.random` is not cryptographically secure
Its output is predictable if someone observes enough values. Never use it for
passwords, tokens, session IDs, invite codes or anything security-related.
:::

### `crypto.randomUUID` and `crypto.getRandomValues`

The Web Crypto API is available in all modern browsers (secure contexts, i.e. HTTPS or
localhost) and in Node.js as the global `crypto`.

```js
const id = crypto.randomUUID();
console.log(id);          // → e.g. "3b241101-e2bb-4255-8caf-4136c566a962" (v4 UUID)

// Secure random bytes
const bytes = new Uint8Array(16);
crypto.getRandomValues(bytes);

// Secure random integer in [0, max) without modulo bias
function secureRandomInt(max) {
  const limit = Math.floor(0x100000000 / max) * max;  // largest multiple of max
  const buf = new Uint32Array(1);
  do {
    crypto.getRandomValues(buf);
  } while (buf[0] >= limit);                           // reject the biased tail
  return buf[0] % max;
}
console.log(secureRandomInt(10)); // → 0..9
```

:::tip IDs in React lists
Use stable IDs from your data as `key`s. If items are created on the client, generate
the ID **once** when creating the item (`{ id: crypto.randomUUID(), text }`), never during
render. For accessibility IDs that must match between server and client rendering, React
provides the `useId` hook.
:::

## Timers: `setTimeout` Basics

:::eli10 A kitchen timer
`setTimeout` is a kitchen timer: "In 2 minutes, remind me to check the cake." You can
keep doing other things while it counts down. `clearTimeout` is turning the timer off
before it rings. `setInterval` is a timer that rings again and again.
:::

```js
// Run once after ~1000 ms
const timerId = setTimeout(() => {
  console.log("1 second passed");
}, 1000);

// Pass arguments to the callback
setTimeout((name) => console.log(`Hi ${name}`), 500, "Asha");

// Cancel before it runs
const reminder = setTimeout(() => console.log("never shown"), 5000);
clearTimeout(reminder);

// Repeat every 1000 ms until cleared
let ticks = 0;
const intervalId = setInterval(() => {
  ticks++;
  console.log(`tick ${ticks}`);
  if (ticks === 3) clearInterval(intervalId);
}, 1000);
```

:::concept What the delay really means
The delay is a **minimum**, not a guarantee. When the time is up, the callback is put in
the task queue; it runs only when the call stack is empty (Chapter 1's "one cook"). Busy
code delays it further. Also:

- Browsers clamp nested timers (after 5 levels) to at least **4 ms**.
- Inactive background tabs throttle timers to about **once per second** or less.
- `setTimeout(fn, 0)` means "as soon as possible **after** the current code", which is
  later than promise callbacks (microtasks). Volume 3 explains the exact ordering.
- The delay is a 32-bit signed integer: values above ~24.8 days overflow and fire
  immediately.
:::

```js
console.log("A");
setTimeout(() => console.log("B"), 0);
Promise.resolve().then(() => console.log("C"));
console.log("D");
// → A, D, C, B
```

:::warning Always clean up timers in components
A timer that outlives its component can update state that no longer exists, or keep
running forever. In React, clear timers in the effect cleanup:

```jsx
useEffect(() => {
  const id = setInterval(refresh, 30_000);
  return () => clearInterval(id);
}, []);
```
For repeating work, a recursive `setTimeout` (schedule the next run at the end of the
current one) avoids overlapping runs when each run might take longer than the interval.
:::

## Practice

:::question Q1. What does this print?
```js
console.log(JSON.stringify({ a: undefined, b: null, c: [undefined], d: NaN }));
```
**Answer:** `{"b":null,"c":[null],"d":null}`. `undefined` properties are dropped from
objects but become `null` inside arrays (to preserve positions); `NaN` becomes `null`;
`null` stays `null`.
:::

:::question Q2. What are the three parameters of `JSON.stringify`?
**Answer:** `JSON.stringify(value, replacer, space)`. `replacer` is either an array of
keys to include or a function `(key, value)` that returns the value to use (or
`undefined` to drop it). `space` adds indentation for readability (a number of spaces up
to 10 or a string like `"\t"`).
:::

:::question Q3. Why does a Date become a string after a JSON round trip, and how do you fix it?
**Answer:** `Date.prototype.toJSON` returns `toISOString()`, so stringify writes a string.
`JSON.parse` has no way to know that the string was a date, so it stays a string. Fix it
with a reviver: `JSON.parse(text, (k, v) => k === "createdAt" ? new Date(v) : v)`, or
convert explicitly after parsing.
:::

:::question Q4. What does this print?
```js
const d = new Date(2025, 0, 31);
d.setMonth(d.getMonth() + 1);
console.log(d.getMonth(), d.getDate());
```
**Answer:** `2 3` (3 March). Months are 0-based, so `0` is January. Setting the month to
February while keeping day 31 overflows: Feb 2025 has 28 days, so it rolls to 3 March
(month index 2).
:::

:::question Q5. Why can `new Date("2025-01-15")` show 14 January for some users?
**Answer:** Date-only ISO strings are parsed as **UTC midnight**. When displayed in a time
zone behind UTC (like New York, UTC−5), local time is 7 pm on 14 January. Date-time
strings without an offset (`"2025-01-15T00:00"`) are parsed as local time instead. Keep
calendar dates as plain strings or use Temporal's `PlainDate`.
:::

:::question Q6. What does `structuredClone` copy that `JSON.parse(JSON.stringify(x))` doesn't?
**Answer:** `Date` (stays a Date), `Map`, `Set`, `RegExp`, typed arrays, `Blob`/`File`,
`undefined` values, `NaN`/`Infinity`, `BigInt`, and circular references. Neither copies
functions or class prototypes: `structuredClone` throws on functions, while the JSON trick
silently drops them.
:::

:::question Q7. Why shouldn't you use `Math.random` for a password reset token?
**Answer:** `Math.random` uses a fast, non-cryptographic generator whose future outputs can
be predicted from past ones. Security tokens must be unpredictable, so use
`crypto.getRandomValues` or `crypto.randomUUID` (and generate tokens on the server).
:::

:::question Q8. What does this print, and why?
```js
setTimeout(() => console.log("timeout"), 0);
Promise.resolve().then(() => console.log("promise"));
console.log("sync");
```
**Answer:** `sync`, `promise`, `timeout`. Synchronous code runs first. Then all
**microtasks** (promise callbacks) run before the next **task** (timer callback), even
with a 0 ms delay.
:::

:::exercise Save and restore app state
Write `saveState(key, state)` and `loadState(key, fallback)` for `localStorage` that
correctly round-trip `Date`, `Map` and `Set` values, and return `fallback` if the stored
data is missing or corrupted.

**Solution**

```js
function replacer(key, value) {
  const raw = this[key];                       // original, before toJSON
  if (raw instanceof Date) return { __type: "Date", value: raw.toISOString() };
  if (value instanceof Map) return { __type: "Map", value: [...value] };
  if (value instanceof Set) return { __type: "Set", value: [...value] };
  return value;
}

function reviver(key, value) {
  switch (value?.__type) {
    case "Date": return new Date(value.value);
    case "Map": return new Map(value.value);
    case "Set": return new Set(value.value);
    default: return value;
  }
}

function saveState(key, state) {
  localStorage.setItem(key, JSON.stringify(state, replacer));
}

function loadState(key, fallback) {
  const text = localStorage.getItem(key);
  if (text === null) return fallback;
  try {
    return JSON.parse(text, reviver);
  } catch {
    return fallback;
  }
}

saveState("app", { updated: new Date(), tags: new Set(["js"]), map: new Map([["a", 1]]) });
const restored = loadState("app", {});
console.log(restored.updated instanceof Date, restored.tags.has("js")); // → true true
```

Why it works: the replacer tags special types with `__type` and uses `this[key]` to see
the original Date (because `toJSON` has already turned `value` into a string). The reviver
rebuilds them. `try`/`catch` makes corrupted storage fall back safely.
:::

:::exercise Date helpers without a library
Write `addDays(date, n)` (without mutating the input), `isSameDay(a, b)`,
`daysBetween(a, b)` (calendar days, DST-safe) and `formatDate(date, locale)` that returns
something like "Wed, 15 Jan 2025".

**Solution**

```js
function addDays(date, n) {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + n);       // calendar-aware, handles month/year rollover
  return copy;
}

function isSameDay(a, b) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function daysBetween(a, b) {
  // Compare UTC midnights of the local calendar dates: immune to DST
  const utcA = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const utcB = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((utcB - utcA) / 86_400_000);
}

const fmt = new Intl.DateTimeFormat("en-GB", {
  weekday: "short", day: "numeric", month: "short", year: "numeric",
});
const formatDate = (date) => fmt.format(date);

const start = new Date(2025, 0, 30);
console.log(formatDate(addDays(start, 3)));                   // → "Sun, 2 Feb 2025"
console.log(isSameDay(start, new Date(2025, 0, 30, 23, 59))); // → true
console.log(daysBetween(new Date(2025, 0, 1), new Date(2025, 2, 1))); // → 59
console.log(start.getDate());                                 // → 30 (not mutated)
```

Why it works: `new Date(date)` copies before mutating. `setDate` lets `Date` handle
month lengths. Converting both dates to UTC midnight removes daylight-saving hour
differences before dividing by the length of a day.
:::

:::exercise Debounce with `setTimeout`
Write `debounce(fn, wait)` that delays calling `fn` until `wait` ms have passed since the
last call (useful for search boxes). Add a `cancel()` method.

**Solution**

```js
function debounce(fn, wait = 300) {
  let timerId;
  function debounced(...args) {
    clearTimeout(timerId);                       // restart the countdown
    timerId = setTimeout(() => fn.apply(this, args), wait);
  }
  debounced.cancel = () => clearTimeout(timerId);
  return debounced;
}

const search = debounce((q) => console.log(`Searching for "${q}"`), 300);
search("r");
search("re");
search("rea");
search("react");
// ~300 ms after the last call → Searching for "react"   (only once)
```

Why it works: every call clears the previous timer and starts a new one, so `fn` only
runs when calls stop for `wait` ms. The closure keeps `timerId` between calls, and
`fn.apply(this, args)` forwards the latest arguments and `this`.
:::

:::remember
- JSON is strict text: double-quoted keys and strings, no functions, `undefined`, comments or trailing commas.
- `JSON.stringify` drops `undefined`/functions/symbols, turns `NaN` into `null`, Dates into ISO strings, Maps/Sets into `{}`, and throws on BigInt and cycles.
- Use replacers, `toJSON` and revivers to control and restore special types; always guard `JSON.parse`.
- A `Date` is a millisecond timestamp; months are 0-based, `getDay` is the weekday, and invalid dates hold `NaN`.
- Date-only ISO strings parse as UTC, date-time strings without an offset parse as local time; store UTC, display with `Intl.DateTimeFormat`.
- `Intl.RelativeTimeFormat` produces "yesterday" or "in 2 weeks"; Temporal is the modern, immutable date API that is still rolling out across engines, so check support or use a polyfill.
- `structuredClone` deep-copies data (including Dates, Maps, Sets and cycles) but not functions or class prototypes.
- Use `crypto.randomUUID`/`getRandomValues` for anything security-related, and treat timer delays as minimums that you must clean up.
:::
