# Events and Forms

:::goals
- Let inline handlers infer their event type, and name the type when you extract them
- Use the current React event types, including `SubmitEvent`
- Tell `target` and `currentTarget` apart
- Type controlled inputs, selects, checkboxes and whole form objects
- Read a form with `FormData` and validate it
- Build a reusable, type-safe form hook
:::

## Let the compiler do the work

:::eli10 The sign at the counter
If you stand at the counter with the sign "Parcels", nobody asks you whether you brought a parcel. The place already says it. A function written directly inside `onClick` stands at the right counter, so its event type is known.
:::

```tsx
import { useState } from "react";

export default function App() {
  const [text, setText] = useState("");
  return (
    <>
      <input value={text} onChange={(e) => setText(e.target.value)} />
      <button onClick={(e) => console.log(e.clientX, text)}>Send</button>
    </>
  );
}
```

`e` is typed in both handlers although you wrote nothing. Annotations are needed only when you move the function out of the JSX:

```tsx
import type { ChangeEvent, KeyboardEvent, MouseEvent, SubmitEvent } from "react";

function handleChange(e: ChangeEvent<HTMLInputElement>) {
  console.log(e.target.value);
}
function handleKey(e: KeyboardEvent<HTMLInputElement>) {
  if (e.key === "Escape") e.currentTarget.blur();
}
function handleClick(e: MouseEvent<HTMLButtonElement>) {
  console.log(e.currentTarget.name, e.shiftKey);
}
function handleSubmit(e: SubmitEvent<HTMLFormElement>) {
  e.preventDefault();
}

export default function App() {
  return (
    <form onSubmit={handleSubmit}>
      <input onChange={handleChange} onKeyDown={handleKey} />
      <button name="send" onClick={handleClick}>Send</button>
    </form>
  );
}
```

:::tip Do not memorise the names
Write the handler inline, hover `e`, copy the type, and then move the function out. Or hover the attribute `onChange` itself.
:::

| Event | Type | Common elements |
|---|---|---|
| `onClick` | `MouseEvent<T>` | `HTMLButtonElement`, `HTMLDivElement` |
| `onChange` | `ChangeEvent<T>` | `HTMLInputElement`, `HTMLSelectElement`, `HTMLTextAreaElement` |
| `onSubmit` | `SubmitEvent<T>` | `HTMLFormElement` |
| `onKeyDown` | `KeyboardEvent<T>` | `HTMLInputElement` |
| `onFocus`, `onBlur` | `FocusEvent<T>` | `HTMLInputElement` |
| `onPointerMove` | `PointerEvent<T>` | Any |
| `onDrop`, `onPaste` | `DragEvent<T>`, `ClipboardEvent<T>` | Any |

:::warning `FormEvent` is deprecated
Older code uses `FormEvent<HTMLFormElement>` for `onSubmit`. Recent versions of `@types/react` 19 mark it as deprecated, because no such event exists. Use `SubmitEvent`, imported from `"react"`. Without the import you would get the browser's own `SubmitEvent`, which is a different type.
:::

You can type the **whole handler** instead of the event, which is convenient for arrow functions and props:

```tsx
import type { ChangeEventHandler, ComponentProps } from "react";

const onChange: ChangeEventHandler<HTMLInputElement> = (e) => console.log(e.target.value);
type OnPaste = NonNullable<ComponentProps<"textarea">["onPaste"]>;
const onPaste: OnPaste = (e) => console.log(e.clipboardData.getData("text"));

export default function App() {
  return (
    <>
      <input onChange={onChange} />
      <textarea onPaste={onPaste} />
    </>
  );
}
```

## `target` and `currentTarget`

:::eli10 Who rang the bell?
A doorbell is on the house. The finger pressed the bell button, but the house has the bell. `target` is what was touched. `currentTarget` is the thing with the bell, the element where you attached the handler.
:::

```tsx
import type { MouseEvent } from "react";

function handle(e: MouseEvent<HTMLUListElement>) {
  // Error: Property 'dataset' does not exist on type 'EventTarget'.
  console.log(e.target.dataset);
  if (e.target instanceof HTMLElement) console.log("clicked", e.target.dataset.id);
  console.log("list has", e.currentTarget.children.length, "items");
}

export default function App() {
  return (
    <ul onClick={handle}>
      <li data-id="1">One</li>
      <li data-id="2">Two</li>
    </ul>
  );
}
```

`currentTarget` has the precise type. `target` could be any child, so it is a general `EventTarget`. The exception is `ChangeEvent`, where `target` is the input.

## Controlled inputs

```tsx
import { useState } from "react";

const PLANS = ["free", "pro", "team"] as const;
type Plan = (typeof PLANS)[number];
const isPlan = (v: string): v is Plan => (PLANS as readonly string[]).includes(v);

type Signup = { email: string; age: number | null; plan: Plan; terms: boolean };

export default function App() {
  const [form, setForm] = useState<Signup>({
    email: "",
    age: null,
    plan: "free",
    terms: false,
  });

  const set = <K extends keyof Signup>(key: K, value: Signup[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        console.log(form);
      }}
    >
      <input
        type="email"
        value={form.email}
        onChange={(e) => set("email", e.target.value)}
      />
      <input
        type="number"
        value={form.age ?? ""}
        onChange={(e) => set("age", e.target.value === "" ? null : e.target.valueAsNumber)}
      />
      <select
        value={form.plan}
        onChange={(e) => isPlan(e.target.value) && set("plan", e.target.value)}
      >
        {PLANS.map((p) => (
          <option key={p}>{p}</option>
        ))}
      </select>
      <label>
        <input
          type="checkbox"
          checked={form.terms}
          onChange={(e) => set("terms", e.target.checked)}
        />
        I agree
      </label>
      <button disabled={!form.terms}>Join</button>
    </form>
  );
}
```

- **Text**: `e.target.value` is always a `string`, also for `type="number"`. Use `valueAsNumber` or convert.
- **Empty number field**: `null` in state, `""` in the input. `0` and "nothing" are not the same.
- **Select**: the value is a `string` to the compiler. A guard turns it into your union without lying.
- **Checkbox**: read `checked`, not `value`.
- **`set`** links each key to its value type, the pattern from the chapter on `keyof`.

## Uncontrolled forms with `FormData`

:::eli10 Collect the papers at the end
A teacher does not look at every letter while you write. At the end she collects the papers and reads them all at once.
:::

For many forms you do not need state for each field. Read everything when the form is submitted:

```tsx
import { useState, type SubmitEvent } from "react";

type Contact = { name: string; message: string };
type Errors = Partial<Record<keyof Contact, string>>;

function readContact(data: FormData): { value?: Contact; errors: Errors } {
  const name = String(data.get("name") ?? "").trim();
  const message = String(data.get("message") ?? "").trim();
  const errors: Errors = {};
  if (!name) errors.name = "Please tell us your name";
  if (message.length < 10) errors.message = "At least 10 characters, please";
  return Object.keys(errors).length ? { errors } : { value: { name, message }, errors };
}

export default function App() {
  const [errors, setErrors] = useState<Errors>({});

  function handleSubmit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    const result = readContact(new FormData(e.currentTarget));
    setErrors(result.errors);
    if (result.value) console.log("sending", result.value);
  }

  return (
    <form onSubmit={handleSubmit}>
      <p><input name="name" placeholder="Name" /> {errors.name}</p>
      <p><textarea name="message" placeholder="Message" /> {errors.message}</p>
      <button>Send</button>
    </form>
  );
}
```

`FormData.get` returns `string | File | null`, and TypeScript makes you handle all three. The function that turns `FormData` into a `Contact` has no React in it, so you can test it alone. React 19 actions, covered later in this course, use exactly this style.

## A reusable form hook

```tsx
import { useState, type ComponentProps } from "react";

type Validators<T> = { [K in keyof T]?: (value: T[K], all: T) => string | undefined };
type StringKeys<T> = { [K in keyof T]-?: T[K] extends string ? K : never }[keyof T] &
  string;

function useForm<T extends object>(initial: T, validators: Validators<T> = {}) {
  const [values, setValues] = useState(initial);
  const [touched, setTouched] = useState<Partial<Record<keyof T, boolean>>>({});

  const errorFor = <K extends keyof T>(key: K) => validators[key]?.(values[key], values);
  const setValue = <K extends keyof T>(key: K, value: T[K]) =>
    setValues((v) => ({ ...v, [key]: value }));

  /** Props for a text input. Only offered for fields that hold text. */
  const field = (name: StringKeys<T>): ComponentProps<"input"> => ({
    name,
    value: values[name] as string,
    onChange: (e) => setValue(name, e.target.value as T[typeof name]),
    onBlur: () => setTouched((t) => ({ ...t, [name]: true })),
    "aria-invalid": Boolean(touched[name] && errorFor(name)),
  });

  const isValid = (Object.keys(initial) as (keyof T)[]).every((k) => !errorFor(k));
  return {
    values,
    setValue,
    field,
    isValid,
    error: (k: keyof T) => (touched[k] ? errorFor(k) : undefined),
  };
}

export default function App() {
  const form = useForm(
    { email: "", city: "", seats: 1 },
    { email: (v) => (v.includes("@") ? undefined : "Enter an email address") },
  );
  // Error: Argument of type '"seats"' is not assignable to parameter of type
  //        'StringKeys<{ email: string; city: string; seats: number; }>'.
  form.field("seats");
  return (
    <form>
      <input {...form.field("email")} placeholder="Email" /> {form.error("email")}
      <input {...form.field("city")} placeholder="City" />
      <button type="button" onClick={() => form.setValue("seats", form.values.seats + 1)}>
        Seats: {form.values.seats}
      </button>
      <button disabled={!form.isValid}>Book</button>
    </form>
  );
}
```

One `initial` object gives the types for everything: the names, the validators and the values. For large forms use a library such as React Hook Form or TanStack Form. They are built on the same idea and add performance and nested fields.

## Custom events between components

Your own callbacks should pass **data**, not DOM events:

```tsx
type SearchProps = { onSearch: (query: string) => void };

function Search({ onSearch }: SearchProps) {
  return <input type="search" onChange={(e) => onSearch(e.target.value)} />;
}
export default function App() {
  return <Search onSearch={(q) => console.log(q.toUpperCase())} />;
}
```

If the prop were `onSearch: (e: ChangeEvent<HTMLInputElement>) => void`, every parent would depend on the fact that there is an `<input>` inside.

## Practice

:::question Q1. When do you need to write the type of an event?
**Answer:** Only when the handler is defined outside of the JSX attribute. Inline handlers get it from the context.
:::

:::question Q2. Why is `e.target.value` a `string` for `<input type="number">`?
**Answer:** The DOM always stores input values as text. The `type` attribute is a runtime value that the compiler does not follow. Use `valueAsNumber` or `Number(…)`.
:::

:::question Q3. `e.target` or `e.currentTarget`: which one is typed as the element with the handler?
**Answer:** `currentTarget`. `target` is where the event started, possibly a child.
:::

:::question Q4. What replaces `FormEvent` for `onSubmit`?
**Answer:** `SubmitEvent<HTMLFormElement>` imported from `"react"`. `FormEvent` still works but is marked as deprecated.
:::

:::question Q5. Why does `FormData.get()` return more than `string`?
**Answer:** A field can hold a file, and a field may not exist. The type is `File | string | null` (written `FormDataEntryValue | null`).
:::

:::question Q6. What is wrong with `set(key: keyof Form, value: any)`?
**Answer:** The value is not linked to the key, so `set("terms", "yes")` compiles. Use `<K extends keyof Form>(key: K, value: Form[K])`.
:::

:::exercise A typed `Select`
Write `Select` for a list of string options that calls `onChange` with one of **those** options, not with `string`.

**Solution**

```tsx
import { useState } from "react";

type SelectProps<T extends string> = {
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
};

function Select<T extends string>({ options, value, onChange }: SelectProps<T>) {
  return (
    <select
      value={value}
      onChange={(e) => {
        const next = options.find((o) => o === e.target.value);
        if (next !== undefined) onChange(next);
      }}
    >
      {options.map((o) => <option key={o}>{o}</option>)}
    </select>
  );
}

const SIZES = ["small", "medium", "large"] as const;

export default function App() {
  const [size, setSize] = useState<(typeof SIZES)[number]>("small");
  return (
    <>
      <Select options={SIZES} value={size} onChange={setSize} /> You chose {size}
    </>
  );
}
```

`find` returns an element of `options`, so its type is `T` and no assertion is needed.
:::

:::exercise Submit with Ctrl+Enter
Write a `useSubmitShortcut` function that returns an `onKeyDown` handler for a textarea and submits the surrounding form.

**Solution**

```tsx
import type { KeyboardEvent, SubmitEvent } from "react";

function submitOnCtrlEnter(e: KeyboardEvent<HTMLTextAreaElement>) {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    e.currentTarget.form?.requestSubmit();
  }
}

export default function App() {
  function handleSubmit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    console.log(new FormData(e.currentTarget).get("note"));
  }
  return (
    <form onSubmit={handleSubmit}>
      <textarea name="note" defaultValue="Press Ctrl+Enter" onKeyDown={submitOnCtrlEnter} />
    </form>
  );
}
```

A textarea may stand outside a form, so `form` can be `null`. The compiler reminded you to write `?.`. (No hook is needed, because there is no state.)
:::

:::exercise File upload with checks
Build a file input that accepts only images below 1 MB and shows a message for each problem.

**Solution**

```tsx
import { useState, type ChangeEvent } from "react";

type Check = { ok: true; file: File } | { ok: false; reason: string };

function checkImage(file: File | undefined): Check {
  if (!file) return { ok: false, reason: "No file chosen" };
  if (!file.type.startsWith("image/"))
    return { ok: false, reason: `${file.name} is not an image` };
  if (file.size > 1_000_000) return { ok: false, reason: "The file is larger than 1 MB" };
  return { ok: true, file };
}

export default function App() {
  const [result, setResult] = useState<Check | null>(null);
  const onChange = (e: ChangeEvent<HTMLInputElement>) =>
    setResult(checkImage(e.target.files?.[0]));
  return (
    <>
      <input type="file" accept="image/*" onChange={onChange} />
      {result && <p>{result.ok ? `Ready: ${result.file.name}` : result.reason}</p>}
    </>
  );
}
```

`files` can be `null` and the list can be empty. `files?.[0]` with a parameter of type `File | undefined` covers both.
:::

:::remember
- Inline handlers need no annotations. Extracted ones use `ChangeEvent`, `MouseEvent`, `SubmitEvent` from `"react"`.
- `currentTarget` is precise, `target` is not.
- Input values are text. Convert them, and use `null` for an empty number.
- Link keys and values with `<K extends keyof T>`.
- `FormData` plus a pure parse function handles most forms.
- Your own callbacks pass data, not DOM events.
:::
