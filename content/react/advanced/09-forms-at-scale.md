# Forms at Scale

:::goals
- Understand why big forms built with `useState` per field get slow and messy
- Use React Hook Form 7: `register`, `handleSubmit`, `formState`, `Controller`, `useFieldArray`
- Validate with a Zod schema through `zodResolver`, and share the schema with the server
- Show accessible error messages that screen readers announce
- Use React 19 form Actions (`useActionState`, `useFormStatus`) where they fit
- Handle server-side validation errors and build multi-step forms
:::

## Why forms get hard

:::eli10 A teacher checking every word as you write
Imagine a teacher who rereads your whole essay every time you type a single letter.
With 40 fields, that's a lot of rereading. Controlled inputs with one big state object do
that: each keystroke re-renders the whole form.
:::

A form with a handful of fields is easy with `useState`. Real forms have 20–100 fields,
nested objects, dynamic lists, async validation, server errors, and "dirty"/"touched"
tracking. Writing all that by hand leads to:

- **Re-render storms**: every keystroke re-renders the entire form component.
- **Boilerplate**: `value`, `onChange`, `onBlur`, error state per field.
- **Duplicated validation** between client and server.

React Hook Form (RHF) solves this by keeping field values in the **DOM** (uncontrolled
inputs) and in refs, and only re-rendering what subscribes to changes.

## React Hook Form basics

```bash
npm install react-hook-form zod @hookform/resolvers
```

```jsx
import { useForm } from "react-hook-form";

export function SignupForm() {
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({
    defaultValues: { email: "", age: 18 },
  });

  async function onSubmit(values) {
    // values = { email: "...", age: 21 } — only runs when valid
    await api.signup(values);
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate>
      <label htmlFor="email">Email</label>
      <input
        id="email"
        type="email"
        {...register("email", {
          required: "Email is required",
          pattern: { value: /^\S+@\S+\.\S+$/, message: "Enter a valid email" },
        })}
      />
      {errors.email && <p role="alert">{errors.email.message}</p>}

      <label htmlFor="age">Age</label>
      <input
        id="age"
        type="number"
        {...register("age", { valueAsNumber: true, min: { value: 13, message: "13+" } })}
      />
      {errors.age && <p role="alert">{errors.age.message}</p>}

      <button disabled={isSubmitting}>{isSubmitting ? "Saving…" : "Sign up"}</button>
    </form>
  );
}
```

:::concept What `register` returns
`register("email")` returns `{ name, ref, onChange, onBlur }`. Spreading it onto the
input gives RHF a **ref** to the DOM node. RHF reads the value from the DOM when it needs
it (on validation or submit) instead of storing it in React state on each keystroke.
The form component re-renders only when **subscribed** `formState` values change (for
example `errors` after validation). Reading `formState.isDirty` subscribes you to it, so
only destructure what you use.
:::

Useful `useForm` options and methods:

| API | Purpose |
|---|---|
| `defaultValues` | Initial values (always set them; also used for `isDirty` and `reset`) |
| `mode` | When to validate: `"onSubmit"` (default), `"onBlur"`, `"onChange"`, `"onTouched"`, `"all"` |
| `reset(values)` | Reset the form, e.g. after loading data or after submit |
| `setValue(name, v)` | Set a field programmatically |
| `watch(name)` / `useWatch` | Subscribe to a value (re-renders the subscriber) |
| `trigger(names)` | Run validation for some fields |
| `setError(name, err)` | Add an error manually (server errors) |
| `setFocus(name)` | Focus a field |

:::tip Watch narrowly
`watch()` with no arguments subscribes to **everything** and re-renders the whole form on
each keystroke — undoing RHF's main benefit. Use `useWatch({ control, name: "country" })`
inside a small child component that needs the value.
:::

## `Controller` for controlled components

Third-party inputs (date pickers, React Select, MUI, a custom `Toggle`) don't expose a
plain DOM input to register. Wrap them in `Controller`:

```jsx
import { Controller, useForm } from "react-hook-form";
import Select from "react-select";

const countryOptions = [
  { value: "in", label: "India" },
  { value: "us", label: "United States" },
];

export function ShippingForm() {
  const { control, handleSubmit } = useForm({ defaultValues: { country: null } });

  return (
    <form onSubmit={handleSubmit(console.log)}>
      <Controller
        name="country"
        control={control}
        rules={{ required: "Choose a country" }}
        render={({ field, fieldState }) => (
          <>
            <Select
              inputId="country"
              options={countryOptions}
              value={field.value}
              onChange={field.onChange}
              onBlur={field.onBlur}
              ref={field.ref}
            />
            {fieldState.error && <p role="alert">{fieldState.error.message}</p>}
          </>
        )}
      />
      <button>Continue</button>
    </form>
  );
}
```

For reusable wrappers, the `useController({ name, control, rules })` hook returns the
same `field` and `fieldState` without the render prop.

## Dynamic lists with `useFieldArray`

:::eli10 A shopping list you can grow
Some forms are like shopping lists: you add rows, remove rows, maybe reorder them.
`useFieldArray` keeps track of every row and gives each one a stable name tag.
:::

```jsx
import { useFieldArray, useForm } from "react-hook-form";

export function InvoiceForm() {
  const { register, control, handleSubmit } = useForm({
    defaultValues: { items: [{ description: "", qty: 1, price: 0 }] },
  });
  const { fields, append, remove, move } = useFieldArray({ control, name: "items" });

  return (
    <form onSubmit={handleSubmit(console.log)}>
      {fields.map((field, index) => (
        <fieldset key={field.id}> {/* use field.id, never the index */}
          <legend>Item {index + 1}</legend>
          <input
            aria-label="Description"
            {...register(`items.${index}.description`, { required: true })}
          />
          <input
            aria-label="Quantity"
            type="number"
            {...register(`items.${index}.qty`, { valueAsNumber: true, min: 1 })}
          />
          <input
            aria-label="Price"
            type="number"
            step="0.01"
            {...register(`items.${index}.price`, { valueAsNumber: true })}
          />
          <button type="button" onClick={() => remove(index)}>Remove</button>
          {index > 0 && (
            <button type="button" onClick={() => move(index, index - 1)}>Up</button>
          )}
        </fieldset>
      ))}
      <button type="button" onClick={() => append({ description: "", qty: 1, price: 0 })}>
        Add item
      </button>
      <button type="submit">Save</button>
    </form>
  );
}
```

:::warning useFieldArray rules
- Use `field.id` (generated by RHF) as the `key`. Index keys break when removing or
  reordering: values jump between rows.
- Always `append` a complete object with all fields, not `append({})`.
- Buttons inside a form default to `type="submit"`; give action buttons
  `type="button"`.
:::

## Schema validation with Zod

:::eli10 One rulebook for everyone
Instead of every referee inventing rules, there's one printed rulebook. Zod is the
rulebook: the browser checks it for quick feedback, and the server checks the same rules
for safety.
:::

Inline rules don't scale and can't be shared with the server. A **schema** describes the
data shape and rules once.

```js
// schemas/signup.js — shared by client and server
import { z } from "zod";

export const signupSchema = z
  .object({
    name: z.string().trim().min(2, "Name must be at least 2 characters"),
    email: z.email("Enter a valid email"),
    age: z.number().int().min(13, "You must be 13 or older"),
    password: z
      .string()
      .min(8, "At least 8 characters")
      .regex(/[0-9]/, "Include at least one number"),
    confirm: z.string(),
    plan: z.enum(["free", "pro"]),
  })
  .refine(data => data.password === data.confirm, {
    message: "Passwords do not match",
    path: ["confirm"], // attach the error to the confirm field
  });
```

:::note Zod 3 vs Zod 4
This chapter uses **Zod 4** (2025). In Zod 3, email was written `z.string().email()`
(still accepted in Zod 4 but deprecated), and error helpers differ (`error.flatten()`
in v3 vs `z.flattenError(error)` in v4). `@hookform/resolvers` v5 supports both.
:::

```jsx
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { signupSchema } from "./schemas/signup";

export function SignupForm() {
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(signupSchema),
    mode: "onTouched", // validate after the user leaves a field, then on change
    defaultValues: {
      name: "", email: "", age: 18, password: "", confirm: "", plan: "free",
    },
  });

  return (
    <form onSubmit={handleSubmit(values => api.signup(values))} noValidate>
      <Field label="Name" error={errors.name} {...register("name")} />
      <Field label="Email" type="email" error={errors.email} {...register("email")} />
      <Field
        label="Age"
        type="number"
        error={errors.age}
        {...register("age", { valueAsNumber: true })}
      />
      <Field label="Password" type="password" error={errors.password}
             {...register("password")} />
      <Field label="Confirm password" type="password" error={errors.confirm}
             {...register("confirm")} />
      <button disabled={isSubmitting}>Create account</button>
    </form>
  );
}
```

`handleSubmit` receives **parsed** values from Zod (trimmed name, typed number). In
TypeScript, `z.infer<typeof signupSchema>` gives the form's type for free (Chapter 12).

## Accessible error messages

A reusable `Field` component that wires labels and errors correctly:

```jsx
import { useId } from "react";

export function Field({ label, error, hint, ref, ...inputProps }) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint && hintId, error && errorId].filter(Boolean).join(" ");

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {hint && <p id={hintId} className="hint">{hint}</p>}
      <input
        id={id}
        ref={ref} // React 19: ref arrives as a normal prop from register()
        aria-invalid={error ? "true" : "false"}
        aria-describedby={describedBy || undefined}
        {...inputProps}
      />
      {error && (
        <p id={errorId} className="error" role="alert">
          {error.message}
        </p>
      )}
    </div>
  );
}
```

Checklist:

- Every input has a visible `<label>` linked with `htmlFor`/`id` (placeholders are not
  labels).
- `aria-invalid="true"` marks invalid fields; `aria-describedby` links the error text,
  so a screen reader reads "Email, invalid entry, Enter a valid email".
- `role="alert"` (or an `aria-live` region) announces new errors.
- After a failed submit, focus the first invalid field — RHF does this by default
  (`shouldFocusError: true`) when inputs are registered with refs.
- Don't rely on color alone; include text and/or an icon.
- For long forms, show an error summary at the top with links to each field.

## React 19 Actions with forms

Volume 2 covers `useActionState`, `useFormStatus` and `useOptimistic` in depth. In short,
React 19 lets a `<form>` take a function as its `action`. React calls it with the
`FormData`, tracks pending state, and (in frameworks) can run it on the server.

```jsx
import { useActionState } from "react";
import { useFormStatus } from "react-dom";

async function subscribe(prevState, formData) {
  const email = formData.get("email");
  if (!String(email).includes("@")) return { error: "Enter a valid email" };
  await api.subscribe(email);
  return { success: true };
}

function SubmitButton() {
  const { pending } = useFormStatus(); // reads the parent <form>'s status
  return <button disabled={pending}>{pending ? "Joining…" : "Join"}</button>;
}

export function Newsletter() {
  const [state, formAction] = useActionState(subscribe, {});
  return (
    <form action={formAction}>
      <input name="email" type="email" aria-describedby="nl-msg" />
      <SubmitButton />
      <p id="nl-msg" role="status">
        {state.error ?? (state.success ? "Thanks for joining!" : "")}
      </p>
    </form>
  );
}
```

**When to use which?**

| Need | Choose |
|---|---|
| Simple form, posts to a Server Action, progressive enhancement | React 19 Actions |
| Large/complex form, live validation, field arrays, dirty tracking | React Hook Form |
| Both | RHF for client UX + call a Server Action in `onSubmit` |

:::warning Uncontrolled form reset in React 19
After a successful form `action`, React 19 **automatically resets** uncontrolled fields
in that `<form>`. That's usually what you want, but if you return errors and want to keep
the user's input, return the submitted values in state and set them as `defaultValue`,
or use controlled inputs.
:::

## Server-side validation

:::eli10 The bouncer at the door
Client-side validation is a friendly sign that says "No sneakers". It helps honest
visitors. The bouncer at the door (server validation) is what actually stops people,
because anyone can ignore a sign.
:::

Client validation is for **user experience**; anyone can bypass it with DevTools or
`curl`. The server must validate **again**, using the same schema:

```js
// Server Action (Next.js) or API route — runs on the server
"use server";
import { z } from "zod";
import { signupSchema } from "@/schemas/signup";

export async function signupAction(values) {
  const parsed = signupSchema.safeParse(values);
  if (!parsed.success) {
    return { ok: false, fieldErrors: z.flattenError(parsed.error).fieldErrors };
  }
  if (await db.user.exists({ email: parsed.data.email })) {
    return { ok: false, fieldErrors: { email: ["This email is already registered"] } };
  }
  await db.user.create(parsed.data);
  return { ok: true };
}
```

Map server errors back into RHF with `setError`:

```jsx
const { setError, handleSubmit } = useForm({ resolver: zodResolver(signupSchema) });

async function onSubmit(values) {
  const result = await signupAction(values);
  if (!result.ok) {
    for (const [field, messages] of Object.entries(result.fieldErrors ?? {})) {
      setError(field, { type: "server", message: messages[0] }, { shouldFocus: true });
    }
    if (result.formError) setError("root.server", { message: result.formError });
  }
}

// In JSX: {errors.root?.server && <p role="alert">{errors.root.server.message}</p>}
```

:::tip Async field checks
For "is this username taken?", debounce a request on blur or change (or use a Zod
`refine` with an async function and `parseAsync`), but still check again on the server
at submit time — another user may take the name in between.
:::

## Multi-step forms (wizards)

:::eli10 A board game with checkpoints
A long journey is split into levels. You must finish level 1's rules before moving on,
and your progress is saved, so you don't restart from zero if you go back.
:::

Strategy: **one `useForm` for the whole wizard** (so values persist across steps),
validate **only the current step's fields** with `trigger`, and submit at the end.

```jsx
import { FormProvider, useForm, useFormContext } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";

const schema = z.object({
  name: z.string().min(1, "Required"),
  email: z.email("Enter a valid email"),
  street: z.string().min(1, "Required"),
  city: z.string().min(1, "Required"),
  cardholder: z.string().min(1, "Required"),
});

const steps = [
  { title: "You", fields: ["name", "email"], Component: StepYou },
  { title: "Address", fields: ["street", "city"], Component: StepAddress },
  { title: "Payment", fields: ["cardholder"], Component: StepPayment },
];

export function CheckoutWizard() {
  const [step, setStep] = useState(0);
  const methods = useForm({
    resolver: zodResolver(schema),
    defaultValues: { name: "", email: "", street: "", city: "", cardholder: "" },
    shouldUnregister: false, // keep values of steps that are not mounted (default)
  });
  const { Component, fields, title } = steps[step];
  const isLast = step === steps.length - 1;

  async function next() {
    const valid = await methods.trigger(fields); // validate this step only
    if (valid) setStep(s => s + 1);
  }

  return (
    <FormProvider {...methods}>
      <form onSubmit={methods.handleSubmit(values => api.checkout(values))}>
        <h2>Step {step + 1} of {steps.length}: {title}</h2>
        <Component />
        {step > 0 && (
          <button type="button" onClick={() => setStep(s => s - 1)}>Back</button>
        )}
        {isLast ? (
          <button type="submit">Place order</button>
        ) : (
          <button type="button" onClick={next}>Next</button>
        )}
      </form>
    </FormProvider>
  );
}

function StepYou() {
  const { register, formState: { errors } } = useFormContext();
  return (
    <>
      <Field label="Name" error={errors.name} {...register("name")} />
      <Field label="Email" error={errors.email} {...register("email")} />
    </>
  );
}
// StepAddress and StepPayment follow the same shape
```

Extra polish for real wizards:

- Put the step in the URL (`?step=2`) so Back/Forward work and refresh keeps the place.
- Save drafts to `sessionStorage` (`watch` + debounce, or `useEffect` on `useWatch`) and
  restore with `reset(saved)`.
- Move focus to the step heading when the step changes, for screen-reader users.
- If steps depend on earlier answers, compute the step list from watched values.

## Practice

:::question Q1. Why is React Hook Form faster than one `useState` per field?
**Answer:** It uses uncontrolled inputs: values live in the DOM and are read through refs
when needed. Typing does not cause React state updates, so the form doesn't re-render on
each keystroke. Only components subscribed to specific `formState` values or watched
fields re-render.
:::

:::question Q2. When do you need `Controller` instead of `register`?
**Answer:** When the input doesn't expose a native input element with standard
`onChange`/`onBlur`/`ref`, such as React Select, date pickers, MUI components or custom
toggles. `Controller` (or `useController`) adapts RHF to a controlled `value`/`onChange`
API.
:::

:::question Q3. Why use `field.id` instead of the index as key in `useFieldArray`?
**Answer:** When a row is removed or moved, indexes shift. With index keys React reuses
the wrong DOM inputs for the wrong rows, so uncontrolled values appear to jump. RHF's
generated `field.id` stays with each row.
:::

:::question Q4. If the client validates with Zod, why validate again on the server?
**Answer:** Client code can be bypassed: anyone can send a request directly. Client
validation is for fast feedback; server validation protects data integrity and security.
Sharing one schema keeps the rules identical in both places.
:::

:::question Q5. What do `aria-invalid` and `aria-describedby` do for an error message?
**Answer:** `aria-invalid="true"` tells assistive technology the field's value is
invalid. `aria-describedby` points to the id of the error text (and hints), so screen
readers read the message when the field is focused.
:::

:::question Q6. How does `useFormStatus` know which form is pending?
**Answer:** It reads the status of the nearest parent `<form>` that it is rendered inside,
like a context. That's why it must be used in a component rendered inside the form (for
example a `SubmitButton`), not in the component that renders the `<form>` itself.
:::

:::question Q7. How do you validate only the current step in a multi-step form?
**Answer:** Keep one `useForm` for all steps and call `trigger(["field1", "field2"])` with
the current step's field names before moving on. It runs the resolver but only reports
errors for those fields; the full schema runs again on final submit.
:::

:::exercise Password change form with Zod
Build a form with `current`, `next` and `confirm` password fields. Rules: all required,
`next` at least 10 characters and different from `current`, `confirm` equals `next`.
Show accessible errors.

**Solution**

```jsx
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";

const schema = z
  .object({
    current: z.string().min(1, "Enter your current password"),
    next: z.string().min(10, "Use at least 10 characters"),
    confirm: z.string().min(1, "Confirm your new password"),
  })
  .refine(d => d.next !== d.current, {
    message: "New password must be different",
    path: ["next"],
  })
  .refine(d => d.confirm === d.next, {
    message: "Passwords do not match",
    path: ["confirm"],
  });

export function ChangePassword({ onSave }) {
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm({
    resolver: zodResolver(schema),
    defaultValues: { current: "", next: "", confirm: "" },
  });

  return (
    <form onSubmit={handleSubmit(onSave)} noValidate>
      <Field label="Current password" type="password" error={errors.current}
             {...register("current")} />
      <Field label="New password" type="password" error={errors.next}
             {...register("next")} />
      <Field label="Confirm new password" type="password" error={errors.confirm}
             {...register("confirm")} />
      <button disabled={isSubmitting}>Change password</button>
    </form>
  );
}
```

Why it works: `refine` checks cross-field rules and `path` attaches each error to the
right field, which the `Field` component renders with `aria-invalid` and
`aria-describedby`.
:::

:::exercise Map server errors into the form
The server returns `{ ok: false, errors: { username: "Taken" }, message: "Fix errors" }`.
Show the username error on the field and the message at the top.

**Solution**

```jsx
export function ProfileForm() {
  const { register, handleSubmit, setError, formState: { errors } } = useForm({
    defaultValues: { username: "" },
  });

  async function onSubmit(values) {
    const res = await fetch("/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(values),
    }).then(r => r.json());

    if (!res.ok) {
      Object.entries(res.errors ?? {}).forEach(([name, message]) =>
        setError(name, { type: "server", message })
      );
      setError("root.server", { message: res.message });
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)}>
      {errors.root?.server && <p role="alert">{errors.root.server.message}</p>}
      <Field label="Username" error={errors.username} {...register("username")} />
      <button>Save</button>
    </form>
  );
}
```

Why it works: `setError` injects errors into `formState.errors` exactly like client
validation. `root.*` keys hold form-level errors that aren't tied to a field.
:::

:::exercise Total of a dynamic invoice
Extend the invoice form so it shows a live total (`qty * price` summed) without
re-rendering the whole form on every keystroke.

**Solution**

```jsx
import { useWatch } from "react-hook-form";

function InvoiceTotal({ control }) {
  const items = useWatch({ control, name: "items" }) ?? [];
  const total = items.reduce(
    (sum, it) => sum + (Number(it.qty) || 0) * (Number(it.price) || 0),
    0
  );
  return <p aria-live="polite">Total: {total.toFixed(2)}</p>;
}

// Inside InvoiceForm's JSX:
// <InvoiceTotal control={control} />
```

Why it works: `useWatch` subscribes only `InvoiceTotal` to the `items` values, so only
this small component re-renders while typing. `aria-live="polite"` announces total
changes to screen readers without interrupting.
:::

:::remember
- Big forms need a library: RHF keeps inputs uncontrolled and re-renders minimally.
- `register` for native inputs, `Controller`/`useController` for controlled widgets,
  `useFieldArray` (keyed by `field.id`) for dynamic rows.
- Use a Zod schema with `zodResolver`, and reuse it on the server.
- Accessible errors: labels, `aria-invalid`, `aria-describedby`, `role="alert"`, focus
  the first error.
- React 19 Actions (`useActionState`, `useFormStatus`) suit simple, server-posted forms.
- Always validate on the server; map server errors back with `setError`.
- Multi-step: one form, `trigger` per step, URL step state, saved drafts.
:::
