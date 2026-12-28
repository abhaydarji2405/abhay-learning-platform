# Runtime Validation and Typed Errors

:::goals
- Know every place where outside data enters a program
- Write schemas with Zod, including refinements, transforms and unions
- Validate environment variables once, when the program starts
- Handle errors as values with a `Result` type, and know when to throw
- Pick a schema library and connect it with others
:::

## Types end where data begins

:::eli10 The guard at the gate
Inside the castle, everybody knows everybody. At the gate stands a guard who checks each visitor. Without the guard, the friendly trust inside the castle is dangerous.
:::

Types disappear when the program is built. So all data from outside needs a check at runtime:

```mermaid
flowchart LR
  A["HTTP requests"] --> G["Schema"]
  B["API responses"] --> G
  C["Environment variables"] --> G
  D["Files, storage, queues"] --> G
  G --> E["Typed code without further checks"]
```

One check at the border, and none inside. Checking the same thing in ten functions is as wrong as not checking at all.

## Zod in depth

```ts
import { z } from "zod";

const Address = z.object({ city: z.string().min(1), zip: z.string().regex(/^\d{4,5}$/) });

const Customer = z.object({
  id: z.uuid(),
  name: z.string().trim().min(2, "The name is too short"),
  email: z.email(),
  birthday: z.iso.date().optional(),
  address: Address.nullable(),
  tags: z.array(z.string()).max(10).default([]),
  plan: z.enum(["free", "pro"]),
});
type Customer = z.infer<typeof Customer>;

// schemas are values, so they can be derived from each other, like types
const NewCustomer = Customer.omit({ id: true });
const CustomerPatch = NewCustomer.partial();
type CustomerPatch = z.infer<typeof CustomerPatch>;

const result = NewCustomer.safeParse({ name: " A ", email: "x", address: null, plan: "gold" });
if (!result.success) console.log(z.flattenError(result.error).fieldErrors);
export type { Customer, CustomerPatch };
```

- **`parse`** throws, and **`safeParse`** returns `{ success, data }` or `{ success, error }`, which is a discriminated union.
- Unknown keys are **removed** by default. `z.strictObject` reports them, and `z.looseObject` keeps them.
- `z.flattenError` prepares messages for a form.

:::warning `partial()` and `default()`
A default inside a patch schema is dangerous: `CustomerPatch.parse({})` contains `tags: []` and would delete the customer's tags. Build the patch schema without defaults, and add them only in the schema for new records.
:::

### Unions and recursion

```ts
import { z } from "zod";

const Payment = z.discriminatedUnion("method", [
  z.object({ method: z.literal("card"), last4: z.string().length(4) }),
  z.object({ method: z.literal("invoice"), dueDays: z.number().int().positive() }),
]);
type Payment = z.infer<typeof Payment>;
//   ^? type Payment = {
//          method: "card";
//          last4: string;
//      } | {
//          method: "invoice";
//          dueDays: number;
//      }

const Comment = z.object({
  text: z.string(),
  get replies() {
    return z.array(Comment); // a getter allows a schema to refer to itself
  },
});
export { Payment, Comment };
```

### Rules across several fields

```ts
import { z } from "zod";

const Booking = z
  .object({ from: z.coerce.date(), to: z.coerce.date(), guests: z.coerce.number().int().min(1) })
  .refine((b) => b.to > b.from, { path: ["to"], error: "The end must be after the start" })
  .transform((b) => ({ ...b, nights: Math.round((+b.to - +b.from) / 86_400_000) }));

type Booking = z.output<typeof Booking>;
//   ^? type Booking = {
//          nights: number;
//          from: Date;
//          to: Date;
//          guests: number;
//      }
export const parseBooking = (input: unknown): Booking => Booking.parse(input);
```

`coerce` converts text from forms and URLs. Careful: `z.coerce.boolean()` turns the text `"false"` into `true`, since it is a non-empty string. Use `z.stringbool()`.

### Branded results

```ts
import { z } from "zod";

const Email = z.email().toLowerCase().brand<"Email">();
type Email = z.infer<typeof Email>;

function send(to: Email) {
  console.log("sending to", to);
}
send(Email.parse("Ana@Example.com"));
// Error: Argument of type 'string' is not assignable to parameter of type 'string &
//        $brand<"Email">'.
send("ana@example.com");
```

## Environment variables

Read them once, at the start, and fail immediately with a complete list of problems:

```ts nocheck norun
// src/env.ts
import { z } from "zod";

const Env = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().default(3000),
  DATABASE_URL: z.url(),
  FEATURE_CHAT: z.stringbool().default(false),
});

const parsed = Env.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid environment:\n" + z.prettifyError(parsed.error));
  process.exit(1);
}
export const env = parsed.data;
```

Then forbid `process.env` everywhere else with an ESLint rule.

## Errors: throw or return?

:::eli10 Fire alarm and shopping list
If the kitchen is on fire, you shout, and everybody runs out. If the shop has no apples, you do not shout "fire". You come home and say "no apples". Throw for fires. Return a result for missing apples.
:::

TypeScript does not know which errors a function throws. There is no `throws` in a signature. For **expected** failures, put them into the return type:

```ts
type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };
const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
const err = <const E>(error: E): Result<never, E> => ({ ok: false, error });

type Account = { id: string; cents: number };
const accounts = new Map<string, Account>([["a", { id: "a", cents: 500 }]]);

function withdraw(id: string, cents: number) {
  const account = accounts.get(id);
  if (!account) return err({ type: "not-found", id });
  if (account.cents < cents) return err({ type: "too-little", missing: cents - account.cents });
  account.cents -= cents;
  return ok(account.cents);
}

function message(id: string, cents: number): string {
  const result = withdraw(id, cents);
  if (result.ok) return `New balance: ${result.value}`;
  switch (result.error.type) {
    case "not-found":
      return `No account ${result.error.id}`;
    case "too-little":
      return `${result.error.missing} cents are missing`;
  }
}
console.log(message("a", 100), "|", message("a", 900), "|", message("b", 1));
```

```text
New balance: 400 | 500 cents are missing | No account b
```

The return type of `withdraw` was inferred, with both errors in it. If you add a third one, `message` no longer returns a string in all cases, and the compiler complains.

| Situation | Do |
|---|---|
| A bug: "this cannot happen" | `throw` |
| The database is down, and nobody here can help | `throw`, and catch at the top |
| Invalid input, not found, not allowed, out of stock | Return a `Result` or a union |
| A library throws | Catch it at the border, and turn it into one of the above |

### Error classes with a cause

```ts
class AppError extends Error {
  constructor(message: string, readonly code: "CONFIG" | "UPSTREAM", options?: ErrorOptions) {
    super(message, options);
    this.name = "AppError";
  }
}

function loadConfig(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw new AppError("The configuration cannot be read", "CONFIG", { cause });
  }
}
try {
  loadConfig("{oops");
} catch (e) {
  if (e instanceof AppError) console.log(e.code, "|", e.message, "|", (e.cause as Error).name);
}
```

```text
CONFIG | The configuration cannot be read | SyntaxError
```

`cause` keeps the original error for the log, while the message stays understandable.

## Which library?

| Library | Strength |
|---|---|
| **Zod** | Most widely used, many integrations; `zod/mini` for small bundles |
| **Valibot** | Very small bundles, since only what you use is included |
| **ArkType** | Schemas in TypeScript syntax: `type({ age: "number > 0" })`; very fast |
| **TypeBox**, **Ajv** | Based on JSON Schema |

Zod, Valibot, ArkType and others share a small common interface, **Standard Schema**. Forms, routers and API tools which accept it work with any of them:

```ts
interface StandardSchema<Output> {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (
      value: unknown,
    ) =>
      | { readonly value: Output; readonly issues?: undefined }
      | { readonly issues: readonly { readonly message: string }[] };
  };
}

function check<T>(schema: StandardSchema<T>, value: unknown): T {
  const result = schema["~standard"].validate(value);
  if (result.issues) throw new Error(result.issues.map((i) => i.message).join(", "));
  return result.value;
}

const positive: StandardSchema<number> = {
  "~standard": {
    version: 1,
    vendor: "me",
    validate: (v) =>
      typeof v === "number" && v > 0
        ? { value: v }
        : { issues: [{ message: "Not positive" }] },
  },
};
console.log(check(positive, 5));
```

```text
5
```

(Simplified: the real interface also allows asynchronous validation.)

## Practice

:::question Q1. Why is a TypeScript type not enough for a request body?
**Answer:** Types are gone at runtime. The body is whatever the client sends. Only code that runs, such as a schema, can check it.
:::

:::question Q2. `parse` or `safeParse`?
**Answer:** `safeParse` when invalid input is normal and you want to respond to it, as in forms and APIs. `parse` when it is a bug or a wrong configuration.
:::

:::question Q3. What is the danger of `default()` in a schema for updates?
**Answer:** Missing fields are filled with the default and overwrite existing data.
:::

:::question Q4. Why does TypeScript not know which errors a function throws?
**Answer:** JavaScript can throw any value anywhere, also deep inside libraries. That is why `catch` gives `unknown`. Expected errors belong in the return type.
:::

:::question Q5. What does `z.coerce.boolean()` make of `"false"`?
**Answer:** `true`, because it works like `Boolean("false")`. Use `z.stringbool()`.
:::

:::question Q6. Where should `process.env` be read?
**Answer:** In one file that validates it when the program starts. All others import the typed result.
:::

:::exercise A schema for settings with versions
Old data has `{ v: 1, dark: true }`, new data `{ v: 2, theme: "dark" }`. Write a parser that accepts both and always returns the new shape.

**Solution**

```ts
import { z } from "zod";

const V1 = z.object({ v: z.literal(1), dark: z.boolean() });
const V2 = z.object({ v: z.literal(2), theme: z.enum(["dark", "light", "system"]) });

const Settings = z
  .discriminatedUnion("v", [V1, V2])
  .transform((s): z.infer<typeof V2> => (s.v === 2 ? s : { v: 2, theme: s.dark ? "dark" : "light" }))
  .catch({ v: 2, theme: "system" });
export type Settings = z.infer<typeof Settings>;
//          ^? type Settings = {
//                 v: 2;
//                 theme: "dark" | "light" | "system";
//             }

console.log(Settings.parse({ v: 1, dark: true }), Settings.parse("broken"));
```

The rest of the program only knows version 2. `catch` gives a safe value for broken data.
:::

:::exercise Collect several results
Write `all(results)` which turns a list of results into one result with all values, or with **all** errors.

**Solution**

```ts
type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };

function all<T, E>(results: readonly Result<T, E>[]): Result<T[], E[]> {
  const errors = results.filter((r) => !r.ok).map((r) => r.error);
  if (errors.length > 0) return { ok: false, error: errors };
  return { ok: true, value: results.filter((r) => r.ok).map((r) => r.value) };
}

const parse = (s: string): Result<number, string> =>
  Number.isNaN(Number(s))
    ? { ok: false, error: `${s} is not a number` }
    : { ok: true, value: Number(s) };

console.log(all(["1", "2"].map(parse)), all(["1", "x", "y"].map(parse)));
```

```text
{ ok: true, value: [ 1, 2 ] } { ok: false, error: [ 'x is not a number', 'y is not a number' ] }
```

`filter((r) => !r.ok)` narrows the union by itself, because TypeScript infers the type guard.
:::

:::exercise Wrap a throwing function
Write `attempt(fn)` that turns any throwing or rejecting function into a `Result` with an `Error`.

**Solution**

```ts
type Result<T> = { ok: true; value: T } | { ok: false; error: Error };

async function attempt<T>(fn: () => T | Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, value: await fn() };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e : new Error(String(e)) };
  }
}

const good = await attempt(() => JSON.parse('{"a":1}') as unknown);
const bad = await attempt(async () => { throw "just text"; });
console.log(good, bad.ok ? "" : bad.error.message);
```

```text
{ ok: true, value: { a: 1 } } just text
```

Use it at the border to libraries. If you wrap every line with it, you lose the advantages of exceptions.
:::

:::remember
- Validate at the border once, and trust types inside.
- The schema is the source. Derive types, patches and forms from it.
- Check the environment when the program starts, and stop with a clear message.
- Expected failures belong in the return type; bugs are thrown.
- `coerce` with care, and no defaults in patch schemas.
:::
