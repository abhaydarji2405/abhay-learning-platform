# Forms

:::goals
- Build controlled inputs for text, textarea, select, checkbox and radio
- Manage many inputs with one change handler
- Use uncontrolled inputs with `defaultValue` and refs, and read data with `FormData`
- Handle submit correctly and add simple, user-friendly validation
- Work with file inputs (always uncontrolled)
- Preview React 19 form actions: `<form action={fn}>` and `useActionState`
- Choose between controlled and uncontrolled approaches with confidence
:::

## Controlled Inputs

:::eli10 A puppet on strings
A **controlled input** is a puppet. It cannot move by itself. Every time the user
types, the puppet asks React, "May I show this letter?" React updates its state and
pulls the strings, and the puppet shows exactly what React says. React is always in
charge of what the input shows.
:::

In a **controlled** input, React state is the **single source of truth**. You pass the
current value with `value` and update it in `onChange`.

```jsx
import { useState } from "react";

export default function NameField() {
  const [name, setName] = useState("");

  return (
    <label>
      Name:{" "}
      <input value={name} onChange={(e) => setName(e.target.value)} />
      <p>Hello, {name || "stranger"}!</p>
    </label>
  );
}
```

The loop on every keystroke:

```mermaid
flowchart LR
  A["User types a key"] --> B["onChange fires"]
  B --> C["setName with e.target.value"]
  C --> D["React re-renders"]
  D --> E["input value equals name"]
  E --> A
```

Why bother? Because the value lives in state, you can:

- Show it elsewhere instantly ("Hello, Asha").
- Validate as the user types.
- Transform input (force uppercase, strip non-digits).
- Disable the submit button until the form is valid.
- Reset or pre-fill the form by setting state.

```jsx
function PhoneField() {
  const [phone, setPhone] = useState("");
  return (
    <input
      inputMode="numeric"
      value={phone}
      onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))}
    />
  );
}
```

:::concept React's onChange is the DOM's input event
In plain HTML, `change` fires when an input loses focus, and `input` fires on every
keystroke. React's `onChange` deliberately behaves like the native **`input`** event:
it fires on every change. This is why controlled inputs feel instant. React also
"restores" the controlled value after each event: if your handler does not update state,
React puts the old value back, which is why a controlled input without `onChange`
appears frozen.
:::

:::warning value without onChange
```jsx
<input value={name} />  // ❌ read-only: user cannot type
```
React warns: "You provided a `value` prop to a form field without an `onChange`
handler." Either add `onChange`, use `readOnly` deliberately, or use `defaultValue` for
an uncontrolled input.
:::

:::warning Switching between controlled and uncontrolled
```jsx
const [name, setName] = useState(); // undefined!
<input value={name} onChange={(e) => setName(e.target.value)} />
```
On the first render `value` is `undefined`, so React treats the input as
**uncontrolled**. After typing, it becomes controlled, and React warns: "A component is
changing an uncontrolled input to be controlled." Always initialise with a defined value:
`useState("")`. Watch for `null` from APIs too: `value={user.bio ?? ""}`.
:::

## Every Input Type

### textarea

In HTML, a textarea's text goes between the tags. In React, use `value`:

```jsx
const [bio, setBio] = useState("");
<textarea value={bio} onChange={(e) => setBio(e.target.value)} rows={4} />
<p>{bio.length}/200</p>
```

### select

Put `value` on the `<select>`, not `selected` on an `<option>`:

```jsx
const [country, setCountry] = useState("in");

<select value={country} onChange={(e) => setCountry(e.target.value)}>
  <option value="">Choose…</option>
  <option value="in">India</option>
  <option value="uk">United Kingdom</option>
  <option value="us">United States</option>
</select>
```

Multi-select uses an array:

```jsx
const [skills, setSkills] = useState(["react"]);

<select
  multiple
  value={skills}
  onChange={(e) =>
    setSkills(Array.from(e.target.selectedOptions, (o) => o.value))
  }
>
  <option value="react">React</option>
  <option value="redux">Redux</option>
  <option value="node">Node</option>
</select>
```

### checkbox

Checkboxes use `checked` and `e.target.checked` (a boolean), **not** `value`.

```jsx
const [agree, setAgree] = useState(false);

<label>
  <input
    type="checkbox"
    checked={agree}
    onChange={(e) => setAgree(e.target.checked)}
  />
  I accept the terms
</label>
```

A group of checkboxes stored as an array:

```jsx
const TOPPINGS = ["cheese", "olives", "mushrooms"];

function Toppings() {
  const [selected, setSelected] = useState([]);

  function toggle(topping) {
    setSelected((prev) =>
      prev.includes(topping)
        ? prev.filter((t) => t !== topping)
        : [...prev, topping],
    );
  }

  return TOPPINGS.map((t) => (
    <label key={t}>
      <input
        type="checkbox"
        checked={selected.includes(t)}
        onChange={() => toggle(t)}
      />
      {t}
    </label>
  ));
}
```

### radio buttons

All radios in a group share a `name`. Each one is `checked` when its value matches
state.

```jsx
const [size, setSize] = useState("m");

{["s", "m", "l"].map((s) => (
  <label key={s}>
    <input
      type="radio"
      name="size"
      value={s}
      checked={size === s}
      onChange={(e) => setSize(e.target.value)}
    />
    {s.toUpperCase()}
  </label>
))}
```

### number and range

`e.target.value` is **always a string**, even for `type="number"`. Convert it.

```jsx
const [qty, setQty] = useState(1);
<input
  type="number"
  min={1}
  value={qty}
  onChange={(e) => setQty(e.target.valueAsNumber || 0)}
/>

const [volume, setVolume] = useState(50);
<input type="range" min={0} max={100} value={volume}
       onChange={(e) => setVolume(Number(e.target.value))} />
```

:::tip Allow empty number fields
Forcing `Number("")` gives `0`, so users cannot clear the field to type a new number.
A common trick is to keep the raw string in state and convert when you use it:
`const [qtyText, setQtyText] = useState("1"); const qty = Number(qtyText);`
:::

| Input type     | Prop to control | Read new value from         |
|----------------|-----------------|-----------------------------|
| text, email... | `value`         | `e.target.value`            |
| textarea       | `value`         | `e.target.value`            |
| select         | `value`         | `e.target.value`            |
| select multiple| `value` (array) | `e.target.selectedOptions`  |
| checkbox       | `checked`       | `e.target.checked`          |
| radio          | `checked`       | `e.target.value`            |
| number, range  | `value`         | `e.target.valueAsNumber`    |
| file           | (uncontrolled)  | `e.target.files`            |

## Multiple Inputs with One Handler

:::eli10 One mailbox with labelled slots
Instead of a separate mailbox for every letter type, you have one mailbox with labelled
slots. Each input wears a label (its `name`), and one handler puts the value into the
slot with the same name.
:::

```jsx
import { useState } from "react";

const INITIAL = {
  firstName: "",
  email: "",
  role: "dev",
  newsletter: true,
  bio: "",
};

export default function ProfileForm() {
  const [form, setForm] = useState(INITIAL);

  function handleChange(e) {
    const { name, type, value, checked } = e.target;
    setForm((prev) => ({
      ...prev,
      [name]: type === "checkbox" ? checked : value,
    }));
  }

  return (
    <form>
      <input name="firstName" value={form.firstName} onChange={handleChange} />
      <input name="email" type="email" value={form.email} onChange={handleChange} />
      <select name="role" value={form.role} onChange={handleChange}>
        <option value="dev">Developer</option>
        <option value="design">Designer</option>
      </select>
      <label>
        <input
          name="newsletter"
          type="checkbox"
          checked={form.newsletter}
          onChange={handleChange}
        />
        Newsletter
      </label>
      <textarea name="bio" value={form.bio} onChange={handleChange} />
      <button type="button" onClick={() => setForm(INITIAL)}>Reset</button>
      <pre>{JSON.stringify(form, null, 2)}</pre>
    </form>
  );
}
```

The `[name]: value` syntax is a **computed property key**: the input's `name`
attribute picks which field to update.

## Submitting a Form

```jsx
export default function LoginForm() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState("idle"); // idle | submitting | error

  async function handleSubmit(e) {
    e.preventDefault(); // stop the browser's full-page submit
    setStatus("submitting");
    try {
      await login({ email, password });
      setStatus("idle");
    } catch {
      setStatus("error");
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      <input type="email" value={email} onChange={(e) => setEmail(e.target.value)}
             required />
      <input type="password" value={password}
             onChange={(e) => setPassword(e.target.value)} required />
      <button type="submit" disabled={status === "submitting"}>
        {status === "submitting" ? "Signing in…" : "Sign in"}
      </button>
      {status === "error" && <p role="alert">Wrong email or password.</p>}
    </form>
  );
}
```

:::tip Use onSubmit, not onClick on the button
Handling `onSubmit` on the `<form>` means pressing **Enter** in any field also
submits, and the browser's built-in validation (`required`, `type="email"`, `min`)
runs first. Clicking a submit button and pressing Enter both fire `submit`.
:::

:::warning Buttons inside forms submit by default
A `<button>` inside a `<form>` has `type="submit"` by default. A "Cancel" or "Add row"
button will submit the form unless you write `type="button"`.
:::

## Uncontrolled Inputs

:::eli10 Letting the input keep its own notebook
An **uncontrolled** input keeps its own notebook. React does not watch every letter.
When you need the answer (usually on submit), you walk over and read the notebook.
It is less work for React, but React does not know the value until you ask.
:::

In an **uncontrolled** input, the **DOM** holds the value. You set a starting value
with `defaultValue` (or `defaultChecked`) and read it when needed.

### Reading with a ref

```jsx
import { useRef } from "react";

export default function QuickSearch({ onSearch }) {
  const inputRef = useRef(null);

  function handleSubmit(e) {
    e.preventDefault();
    onSearch(inputRef.current.value);
    inputRef.current.select();
  }

  return (
    <form onSubmit={handleSubmit}>
      <input ref={inputRef} defaultValue="react" />
      <button>Search</button>
    </form>
  );
}
```

`useRef` gives you a box (`{ current: ... }`) that React fills with the DOM node.
Volume 2 covers refs in depth.

### Reading with FormData

`FormData` reads every named field of a form at once. No refs, no state.

```jsx
export default function SignupForm() {
  function handleSubmit(e) {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);

    const email = formData.get("email");             // single value
    const topics = formData.getAll("topics");        // all checked values
    const data = Object.fromEntries(formData);       // plain object (last value wins)

    console.log({ email, topics, data });
    e.currentTarget.reset(); // clear the form
  }

  return (
    <form onSubmit={handleSubmit}>
      <input name="email" type="email" defaultValue="" required />
      <select name="plan" defaultValue="pro">
        <option value="free">Free</option>
        <option value="pro">Pro</option>
      </select>
      <label><input type="checkbox" name="topics" value="react" /> React</label>
      <label><input type="checkbox" name="topics" value="redux" /> Redux</label>
      <label><input type="checkbox" name="terms" defaultChecked /> Terms</label>
      <button>Sign up</button>
    </form>
  );
}
```

```text
{ email: "a@b.com", topics: ["react","redux"],
  data: { email: "a@b.com", plan: "pro", topics: "redux", terms: "on" } }
```

:::note FormData details
- Only fields with a `name` attribute are included.
- Unchecked checkboxes are **missing**; checked ones send their `value` (default `"on"`).
- Disabled fields are not included.
- Values are strings (or `File` objects for file inputs). Convert numbers yourself.
:::

## Controlled vs Uncontrolled: Which One?

| Question                                    | Controlled             | Uncontrolled          |
|---------------------------------------------|------------------------|-----------------------|
| Where is the value?                         | React state            | DOM                   |
| Initial value prop                          | `value` / `checked`    | `defaultValue` / `defaultChecked` |
| Instant validation / formatting             | Easy                   | Harder                |
| Show value elsewhere as user types          | Easy                   | Needs extra events    |
| Re-renders per keystroke                    | Yes                    | No                    |
| Amount of code                              | More                   | Less                  |
| Works with React 19 form actions            | Yes                    | Yes, very naturally   |
| File inputs                                 | Not possible           | Always                |

:::tip Rule of thumb
Use **controlled** inputs when the UI must react to each change (live validation,
dependent fields, search-as-you-type, formatting). Use **uncontrolled** inputs (with
`FormData` or form actions) for simple "fill in and submit" forms. Large forms often use
a library like **React Hook Form**, which is uncontrolled under the hood for
performance, plus a schema validator like **Zod**.
:::

## Simple Validation

:::eli10 A friendly gatekeeper
Validation is a friendly gatekeeper who checks your ticket before you enter. A good
gatekeeper tells you exactly what is wrong ("your ticket is for tomorrow"), and does
not shout at you before you have even reached the gate.
:::

Start with the browser's **built-in validation**: `required`, `type="email"`,
`minLength`, `maxLength`, `min`, `max`, `pattern`. It is free, accessible and works
without JavaScript.

```jsx
<input name="username" required minLength={3} maxLength={20}
       pattern="[a-z0-9_]+" title="lowercase letters, numbers and _" />
```

For custom rules and nicer messages, validate in JavaScript. A clean pattern:

1. Write a **pure** `validate(values)` function that returns an errors object.
2. Track which fields the user has **touched** so you do not show errors too early.
3. Compute errors during render (derived state), do not store them.

```jsx
import { useState } from "react";

function validate({ email, password, confirm }) {
  const errors = {};
  if (!email) errors.email = "Email is required";
  else if (!/^\S+@\S+\.\S+$/.test(email)) errors.email = "Enter a valid email";
  if (password.length < 8) errors.password = "At least 8 characters";
  if (confirm !== password) errors.confirm = "Passwords do not match";
  return errors;
}

export default function RegisterForm({ onRegister }) {
  const [values, setValues] = useState({ email: "", password: "", confirm: "" });
  const [touched, setTouched] = useState({});
  const [submitted, setSubmitted] = useState(false);

  const errors = validate(values); // derived on every render
  const isValid = Object.keys(errors).length === 0;
  const show = (field) => (touched[field] || submitted) && errors[field];

  function handleChange(e) {
    setValues((v) => ({ ...v, [e.target.name]: e.target.value }));
  }
  function handleBlur(e) {
    setTouched((t) => ({ ...t, [e.target.name]: true }));
  }
  function handleSubmit(e) {
    e.preventDefault();
    setSubmitted(true);
    if (isValid) onRegister(values);
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      {["email", "password", "confirm"].map((field) => (
        <div key={field}>
          <input
            name={field}
            type={field === "email" ? "email" : "password"}
            placeholder={field}
            value={values[field]}
            onChange={handleChange}
            onBlur={handleBlur}
            aria-invalid={Boolean(show(field))}
            aria-describedby={`${field}-error`}
          />
          {show(field) && (
            <p id={`${field}-error`} role="alert">{errors[field]}</p>
          )}
        </div>
      ))}
      <button type="submit">Create account</button>
    </form>
  );
}
```

:::warning Client validation is for users, not security
Anyone can bypass browser code with DevTools or by calling your API directly. Always
validate again on the server. Client-side validation only makes the experience better.
:::

:::tip Accessible errors
Link the error text to the input with `aria-describedby`, set `aria-invalid`, and use
`role="alert"` (or a live region) so screen readers announce new errors. Move focus to
the first invalid field on submit for long forms.
:::

## File Inputs

:::eli10 A sealed envelope
A file input is like a sealed envelope from the user's computer. For safety, a web page
is never allowed to put a file *into* the envelope; only the user can. So React cannot
control it. You can only open the envelope and look at what the user chose.
:::

`<input type="file">` is **always uncontrolled**: its value is read-only for security.

```jsx
import { useState } from "react";

export default function AvatarUpload() {
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState("");

  function handleFileChange(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("Please choose an image");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setError("Max size is 2 MB");
      return;
    }
    setError("");
    setPreview(URL.createObjectURL(file)); // revoke it later (Volume 2: effects)
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const formData = new FormData(e.currentTarget); // includes the File
    await fetch("/api/avatar", { method: "POST", body: formData });
  }

  return (
    <form onSubmit={handleSubmit}>
      <input type="file" name="avatar" accept="image/*" onChange={handleFileChange} />
      {error && <p role="alert">{error}</p>}
      {preview && <img src={preview} alt="Preview" width={120} />}
      <button disabled={!preview}>Upload</button>
    </form>
  );
}
```

:::note Sending files
When you pass a `FormData` as the `fetch` body, the browser sets the
`multipart/form-data` header with the correct boundary. Do **not** set `Content-Type`
yourself, or the boundary will be missing and the server cannot parse the upload. To
clear a file input, reset the form or change the input's `key`.
:::

## React 19 Form Actions: A Teaser

:::eli10 A smart postbox
Normally you write the whole "posting" routine yourself: stop the page from reloading,
collect the letters, say "sending...", then clean up. React 19 gives forms a smart
postbox: you just say "when this form is posted, run this function," and React handles
the boring steps for you.
:::

React 19 lets you pass a **function** to a form's `action` prop. React calls it with
the form's `FormData` when the form is submitted. No `preventDefault`, no `onSubmit`.

```jsx
export default function Newsletter() {
  async function subscribe(formData) {
    const email = formData.get("email");
    await api.subscribe(email);
  }

  return (
    <form action={subscribe}>
      <input name="email" type="email" required />
      <button type="submit">Subscribe</button>
    </form>
  );
}
```

What React does for you:

- Prevents the full-page navigation.
- Runs your function inside a **transition** (Volume 2), so the UI stays responsive.
- **Resets uncontrolled fields** automatically after the action finishes successfully.
- Works with **Server Functions** in frameworks (the form can even work before
  JavaScript loads, called progressive enhancement).

`useActionState` adds state that the action returns (for messages and errors) plus a
pending flag:

```jsx
import { useActionState } from "react";

async function subscribeAction(prevState, formData) {
  const email = formData.get("email");
  if (!email.includes("@")) return { ok: false, message: "Invalid email" };
  await api.subscribe(email);
  return { ok: true, message: `Subscribed ${email}!` };
}

export default function Newsletter() {
  const [state, formAction, isPending] = useActionState(subscribeAction, {
    ok: false,
    message: "",
  });

  return (
    <form action={formAction}>
      <input name="email" type="email" />
      <button disabled={isPending}>{isPending ? "Saving…" : "Subscribe"}</button>
      {state.message && <p>{state.message}</p>}
    </form>
  );
}
```

:::note Go deeper in Volume 2
Volume 2 covers `useActionState`, `useFormStatus` (read the parent form's pending state
from a child button), `useOptimistic` (show the result before the server confirms) and
`useTransition` in full detail, with error handling and server function examples.
:::

## Practice

:::question Q1. What makes an input "controlled"?
**Answer:** Its displayed value comes from React (`value` or `checked` prop) and every
change goes through a handler that updates state. React state is the single source of
truth, and the DOM always shows what state says.
:::

:::question Q2. Why does this input not let the user type?
```jsx
const [name, setName] = useState("");
<input value={name} />
```
**Answer:** It is controlled (`value` is set) but has no `onChange`, so state never
changes. After each keystroke React restores the value to `""`. Add
`onChange={e => setName(e.target.value)}` or use `defaultValue`.
:::

:::question Q3. What does the "changing an uncontrolled input to be controlled" warning mean?
**Answer:** The `value` prop was `undefined` (or `null`) on an earlier render, making
the input uncontrolled, and later became a defined value. Initialise state with `""`
(or `false` for checkboxes) and guard API values with `?? ""`.
:::

:::question Q4. Why is a file input always uncontrolled?
**Answer:** For security, browsers do not let scripts set a file input's value (that
would let pages pick files from your disk). You can only read `e.target.files` after
the user selects files.
:::

:::question Q5. What is the difference between `value`/`checked` and `defaultValue`/`defaultChecked`?
**Answer:** `value`/`checked` make the field controlled: React sets the value on every
render. `defaultValue`/`defaultChecked` only set the initial value once; after that the
DOM owns the value (uncontrolled), and changing the prop later has no effect.
:::

:::question Q6. Which fields does `new FormData(form)` include?
**Answer:** Enabled fields with a `name` attribute. Checked checkboxes and radios are
included (value defaults to `"on"`), unchecked ones are omitted. Multiple fields with
the same name produce multiple entries (use `getAll`). File inputs produce `File`
objects; everything else is a string.
:::

:::question Q7. What does `<form action={fn}>` do differently from `onSubmit` in React 19?
**Answer:** React calls `fn(formData)` for you, prevents the default navigation, runs
it as a transition (with pending state available via `useFormStatus` /
`useActionState`), and resets uncontrolled fields after success. It also supports
Server Functions for progressive enhancement in frameworks.
:::

:::exercise Character-limited tweet box
Build a controlled textarea with a 280-character limit. Show the remaining count, turn
it red under 20, and disable the "Post" button when empty or over the limit.

**Solution**

```jsx
import { useState } from "react";

const LIMIT = 280;

export default function TweetBox({ onPost }) {
  const [text, setText] = useState("");
  const remaining = LIMIT - text.length;
  const canPost = text.trim().length > 0 && remaining >= 0;

  function handleSubmit(e) {
    e.preventDefault();
    if (!canPost) return;
    onPost(text.trim());
    setText("");
  }

  return (
    <form onSubmit={handleSubmit}>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={4}
        aria-describedby="remaining"
      />
      <p id="remaining" style={{ color: remaining < 20 ? "crimson" : "inherit" }}>
        {remaining}
      </p>
      <button type="submit" disabled={!canPost}>Post</button>
    </form>
  );
}
```

Why it works: only `text` is state; `remaining` and `canPost` are derived. Allowing
the user to go over the limit (instead of cutting input) is friendlier: they can see
and edit the extra text.
:::

:::exercise Uncontrolled contact form with FormData
Build a contact form (name, email, topic select, message, "urgent" checkbox) using no
state for the fields. On submit, build an object `{ name, email, topic, message,
urgent: boolean }`, log it, and reset the form.

**Solution**

```jsx
export default function ContactForm() {
  function handleSubmit(e) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const payload = {
      name: fd.get("name").trim(),
      email: fd.get("email"),
      topic: fd.get("topic"),
      message: fd.get("message"),
      urgent: fd.has("urgent"), // unchecked boxes are absent
    };
    console.log(payload);
    form.reset();
  }

  return (
    <form onSubmit={handleSubmit}>
      <input name="name" required placeholder="Name" />
      <input name="email" type="email" required placeholder="Email" />
      <select name="topic" defaultValue="support">
        <option value="support">Support</option>
        <option value="sales">Sales</option>
      </select>
      <textarea name="message" required />
      <label><input type="checkbox" name="urgent" /> Urgent</label>
      <button>Send</button>
    </form>
  );
}
```

Why it works: the DOM holds the values; `FormData` collects them on submit. `fd.has`
converts the checkbox to a boolean because unchecked boxes are not included.
:::

:::exercise Dependent selects
Build a form with a "Country" select and a "City" select. The city options depend on
the chosen country, and changing country must reset the city to the first option.

**Solution**

```jsx
import { useState } from "react";

const CITIES = {
  in: ["Mumbai", "Pune", "Delhi"],
  uk: ["London", "Leeds"],
  us: ["New York", "Austin"],
};

export default function LocationPicker() {
  const [country, setCountry] = useState("in");
  const [city, setCity] = useState(CITIES.in[0]);

  function handleCountryChange(e) {
    const next = e.target.value;
    setCountry(next);
    setCity(CITIES[next][0]); // reset in the same event, not in an effect
  }

  return (
    <>
      <select value={country} onChange={handleCountryChange}>
        <option value="in">India</option>
        <option value="uk">United Kingdom</option>
        <option value="us">United States</option>
      </select>
      <select value={city} onChange={(e) => setCity(e.target.value)}>
        {CITIES[country].map((c) => (
          <option key={c} value={c}>{c}</option>
        ))}
      </select>
      <p>{city}, {country.toUpperCase()}</p>
    </>
  );
}
```

Why it works: both selects are controlled. The city is reset inside the country
handler, so both updates are batched into one render. Resetting in a `useEffect` would
cause an extra render with an invalid city first.
:::

:::remember
- Controlled: `value`/`checked` + `onChange`; React state is the source of truth.
- Uncontrolled: `defaultValue`/`defaultChecked`; read with refs or `FormData`.
- Always initialise controlled values (`""`, `false`), never `undefined`.
- Checkboxes use `checked` + `e.target.checked`; radios share a `name`; values are strings.
- One handler can update many fields with `[e.target.name]: value`.
- Submit with `onSubmit` + `e.preventDefault()`; add `type="button"` to non-submit buttons.
- Derive validation errors during render; show them after blur or submit; re-validate on
  the server.
- File inputs are always uncontrolled. React 19 adds `<form action={fn}>` and
  `useActionState` (Volume 2).
:::
