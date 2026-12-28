# Modules, Async Code and the DOM

:::goals
- Export and import types with `import type`
- Type promises, `async` functions and parallel work
- Fetch data without letting `any` into your program
- Handle errors in `catch` blocks correctly
- Work with DOM elements and events in a type-safe way
- Know which `lib` and `types` settings give you which globals
:::

## Modules and types

:::eli10 Lending a tool or lending a photo of it
If you lend a friend your drill, the drill leaves your house. If you only send a photo so that they know what it looks like, nothing leaves. `import` brings the
real thing. `import type` brings only the photo.
:::

```ts nocheck norun
// cart.ts
export interface CartItem {
  name: string;
  price: number;
}
export function total(items: CartItem[]): number {
  return items.reduce((sum, item) => sum + item.price, 0);
}

// app.ts
import { total, type CartItem } from "./cart";
import type { User } from "./user"; // the whole import disappears at build time
```

- Types are exported and imported with the same syntax as values.
- `import type` (or `type` in front of one name) promises that only types are used, so the import is erased completely.
- With `verbatimModuleSyntax`, writing `type` is required for types. That makes the output predictable for fast tools, and it is recommended.

A file with no `import` or `export` is a **script** by default, and its names are global. If two files complain that they "cannot redeclare" a variable, add
`export {}` to each or set `"moduleDetection": "force"`.

## Promises and async functions

:::eli10 A ticket at the bakery
You order bread and get a ticket. The ticket is not the bread, but it says what you will get. `Promise<Bread>` is a ticket for bread. `await` means standing there
until the bread arrives.
:::

```ts norun
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function loadName(id: number): Promise<string> {
  await wait(5);
  return `user-${id}`;
}

const ticket = loadName(1);
//    ^? const ticket: Promise<string>
const name = await ticket;
//    ^? const name: string
console.log(name);
// Error: Property 'toUpperCase' does not exist on type 'Promise<string>'.
console.log(loadName(2).toUpperCase());
```

```text noout
user-1
```

An `async` function always returns a promise, so its return type is always `Promise<…>`. The last line is the most common async mistake, a forgotten `await`, and the
compiler finds it.

### Parallel work

```ts
const later = <T>(value: T, ms: number) =>
  new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));

const [user, count] = await Promise.all([later({ name: "Ana" }, 10), later(3, 5)]);
//     ^? const user: {
//            name: string;
//        }
console.log(user.name, count);

const results = await Promise.allSettled([later("ok", 1), Promise.reject(new Error("no"))]);
for (const r of results) {
  console.log(r.status === "fulfilled" ? r.value : `failed: ${r.reason.message}`);
}
```

```text
Ana 3
ok
failed: no
```

`Promise.all` keeps the type of each position (a tuple). `allSettled` gives a discriminated union with the tag `status`, exactly the pattern you know.

:::warning Forgotten promises
`save()` without `await` compiles: ignoring a result is legal. If it fails, nobody notices. The lint rule `no-floating-promises` catches this; the tooling chapter shows
how to turn it on.
:::

## Fetching data without `any`

`response.json()` returns `Promise<any>`. If you do nothing, `any` leaks into everything that follows. Stop it at the door:

```ts
interface Course {
  slug: string;
  chapters: number;
}

function isCourse(value: unknown): value is Course {
  return (
    typeof value === "object" && value !== null &&
    "slug" in value && typeof value.slug === "string" &&
    "chapters" in value && typeof value.chapters === "number"
  );
}

async function getCourse(url: string, get: typeof fetch): Promise<Course> {
  const response = await get(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body: unknown = await response.json();
  if (!isCourse(body)) throw new Error("Unexpected data from the server");
  return body;
}

// a pretend server, so that the example runs anywhere
const fake = (async () => ({ ok: true, json: async () => ({ slug: "ts", chapters: 14 }) })) as
  unknown as typeof fetch;
console.log(await getCourse("/api/course", fake));
```

```text
{ slug: 'ts', chapters: 14 }
```

Three habits: check `response.ok` (fetch does not throw for a 404), store the body as `unknown`, and validate it. Writing guards by hand gets boring, so real projects use a
library such as Zod. The fourth course covers it.

## Errors in `catch`

:::eli10 Catching with your eyes closed
Someone throws something to you. It could be a ball, but it could also be a shoe. Look at it before you decide what to do with it.
:::

JavaScript can throw anything, so with `strict` a caught value is `unknown`:

```ts
function risky(kind: number): never {
  if (kind === 1) throw new TypeError("wrong type");
  throw "just a string";
}

for (const kind of [1, 2]) {
  try {
    risky(kind);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.log(message);
  }
}
```

```text
wrong type
just a string
```

## The DOM

:::eli10 The remote control and the television
`document.querySelector` is a remote that says "give me the thing with this name". It cannot promise that the thing is there, and it does not know if it is a television
or a lamp unless you tell it.
:::

```ts norun
const form = document.querySelector("form");
//    ^? const form: HTMLFormElement | null
const email = document.querySelector<HTMLInputElement>("#email");
//    ^? const email: HTMLInputElement | null
const byId = document.getElementById("save");
//    ^? const byId: HTMLElement | null
```

- A plain tag name such as `"form"` gives the exact element type.
- For ids and classes, pass the type yourself: `querySelector<HTMLInputElement>("#email")`. That is an unchecked claim, so make sure that it is true.
- Everything may be `null`.

Events know their own type when the listener is written in place:

```html
<form>
  <input id="email" placeholder="you@example.com" />
  <button>Join</button>
</form>
<p id="out"></p>
<script>
  // This is the JavaScript that the TypeScript below compiles to.
  const form = document.querySelector("form");
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const email = document.querySelector("#email").value;
    document.querySelector("#out").textContent = `Welcome, ${email}!`;
  });
</script>
```

```ts norun
const form = document.querySelector("form");
const input = document.querySelector<HTMLInputElement>("#email");
const out = document.querySelector("#out");
if (!form || !input || !out) throw new Error("The page is missing an element");

form.addEventListener("submit", (event) => {
  //                             ^? (parameter) event: SubmitEvent
  event.preventDefault();
  out.textContent = `Welcome, ${input.value}!`;
});

document.addEventListener("click", (event) => {
  // Error: 'event.target' is possibly 'null'.
  console.log(event.target.id);
  if (event.target instanceof HTMLElement) console.log(event.target.id);
});
```

`event.target` is typed `EventTarget | null`, because a click may start on anything and an event may have no target. Use `instanceof` to narrow it, or `event.currentTarget` for the element you attached the
listener to.

## Which globals exist?

| You use | It comes from | Setting |
|---|---|---|
| `Map`, `Promise`, `toSorted` | The JavaScript version | `target` / `lib: ["es2024"]` |
| `document`, `fetch`, `localStorage` | The browser | `lib: ["dom"]` |
| `process`, `Buffer`, `node:fs` | Node.js | `types: ["node"]` and `@types/node` |
| `describe`, `it`, `expect` | A test runner | `types: ["vitest/globals"]` or an import |

If you leave out `lib`, you get the DOM and the features of your `target`. A Node.js project should set `"lib": ["es2024"]` so that `document` is an error there.

## Practice

:::question Q1. What does `import type` give you over a normal import?
**Answer:** A guarantee that the import is erased. There is no runtime dependency, no side effects and no circular import problem. With `verbatimModuleSyntax` it is required
for types.
:::

:::question Q2. What is the return type of `async function f() { return 5 }`?
**Answer:** `Promise<number>`. An async function always wraps its result in a promise.
:::

:::question Q3. Why is `const user: User = await res.json()` not safe?
**Answer:** `json()` returns `any`, which fits everything, so nothing is checked. If the server sends another shape, the type is a lie. Validate an `unknown` value.
:::

:::question Q4. Why is `error` in a `catch` block `unknown`?
**Answer:** Because `throw` accepts any value, including strings and `undefined`. Narrow it with `instanceof Error` before you read `message`.
:::

:::question Q5. What is the difference between `event.target` and `event.currentTarget`?
**Answer:** `target` is where the event started and may be a child element. `currentTarget` is the element that has the listener, and its type is known more precisely.
:::

:::question Q6. The compiler cannot find the name `process`. What is missing?
**Answer:** Node's types. Install `@types/node` and add `"types": ["node"]`, which is needed since TypeScript 6 because `types` is empty by default.
:::

:::exercise Timeout for any promise
Write `withTimeout(promise, ms)` that rejects if the promise takes longer than `ms`, and keeps its result type.

**Solution**

```ts
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const slow = new Promise<number>((resolve) => setTimeout(() => resolve(1), 50));
const fast = await withTimeout(Promise.resolve("quick"), 20);
//    ^? const fast: string
console.log(fast);
await withTimeout(slow, 10).catch((e: Error) => console.log(e.message));
```

```text
quick
Timed out after 10 ms
```

`Promise<never>` never produces a value, so it disappears from the union and the result is just `T`. `ReturnType<typeof setTimeout>` works in browsers and in Node.js,
where the timer types differ.
:::

:::exercise Load several things, keep what works
Write `loadAll(tasks)` that runs all tasks and returns `{ values, errors }`.

**Solution**

```ts
async function loadAll<T>(
  tasks: (() => Promise<T>)[],
): Promise<{ values: T[]; errors: string[] }> {
  const settled = await Promise.allSettled(tasks.map((task) => task()));
  return {
    values: settled.filter((r) => r.status === "fulfilled").map((r) => r.value),
    errors: settled.filter((r) => r.status === "rejected").map((r) => String(r.reason)),
  };
}

console.log(
  await loadAll([async () => 1, async () => Promise.reject("offline"), async () => 3]),
);
```

```text
{ values: [ 1, 3 ], errors: [ 'offline' ] }
```

`filter` narrows the union by its `status` tag, so `.value` and `.reason` are available without assertions.
:::

:::exercise A safe element finder
Write `mustFind(selector, Type)` that returns an element of the right class or throws a clear error, with no `as`.

**Solution**

```ts norun
function mustFind<T extends Element>(selector: string, Type: new () => T): T {
  const el = document.querySelector(selector);
  if (!(el instanceof Type)) throw new Error(`${selector} is not a ${Type.name}`);
  return el;
}

const box = mustFind("#email", HTMLInputElement);
//    ^? const box: HTMLInputElement
box.focus();
```

`new () => T` is the type of a class whose instances are `T`. The runtime `instanceof` check makes the type honest.
:::

:::remember
- `import type` is erased. Use it for everything that is only a type.
- `async` functions return `Promise<T>`; the compiler finds a forgotten `await` when you use the result.
- Treat `response.json()` and `JSON.parse` as `unknown` and validate.
- Caught errors are `unknown`. Check `instanceof Error`.
- DOM queries may return `null` and need a type argument for ids and classes.
- `lib` provides language and browser globals, `types` provides the rest.
:::
