# React 19 Hooks and APIs: use, useActionState, useFormStatus, useOptimistic

:::goals
- Read promises with `use(promise)` together with Suspense and Error Boundaries
- Read context conditionally with `use(Context)`
- Understand **Actions**: async transitions that handle pending state, errors and forms
- Use `<form action={fn}>` and `formAction` on buttons
- Manage form results, errors and pending state with `useActionState`
- Build submit buttons that know their form's status with `useFormStatus`
- Show instant UI with `useOptimistic`
- Combine all four in one complete feature
:::

## The big picture: Actions

:::eli10 Posting a letter
Sending data to a server is like posting a letter. Before React 19 you had to do everything
yourself: write "sending…" on a sticky note, take it down when the letter arrived, write an error
note if the letter got lost, and clear the envelope afterwards.

React 19 gives you a **post office**. You hand it the letter (an **Action**), and it automatically
tracks "sending…", reports problems, clears the form, and even lets you pretend the letter already
arrived (optimistic UI) so the app feels instant.
:::

An **Action** is a function that does an async mutation (often a network request), run inside a
transition. In React 19:

- `startTransition(async () => {...})` runs an Action (Chapter 10).
- `<form action={fn}>` runs `fn(formData)` as an Action when the form submits.
- `useActionState` wraps an Action and remembers its **last result** (data or errors).
- `useFormStatus` lets any component **inside** a form read its pending status.
- `useOptimistic` shows a temporary value **while** an Action runs.

Before, a typical submit looked like this:

```jsx
// React 18 style: lots of manual state
function UpdateName() {
  const [name, setName] = useState('');
  const [error, setError] = useState(null);
  const [isPending, setIsPending] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setIsPending(true);
    const err = await updateName(name);
    setIsPending(false);
    if (err) setError(err);
  }
  // ...
}
```

React 19 versions of the same thing are much shorter, as you'll see.

## use: read a promise or a context

### Signature

```jsx
const value = use(resource);
```

| Part       | What it is                                                                 |
|------------|----------------------------------------------------------------------------|
| `resource` | A **Promise** or a **Context** object                                      |
| Returns    | For a promise: its resolved value (suspends until then). For a context: the nearest provider value |
| Throws     | A rejected promise's error goes to the nearest Error Boundary              |

`use` is an **API**, not a hook in the strict sense: it may be called inside `if` statements and
loops. It must still be called during render of a component or hook, and **not inside
`try/catch`**.

### use(promise) with Suspense

```jsx
import { use, Suspense } from 'react';
import { ErrorBoundary } from 'react-error-boundary';

function Comments({ commentsPromise }) {
  const comments = use(commentsPromise);   // suspends until resolved
  return (
    <ul>
      {comments.map((c) => <li key={c.id}>{c.text}</li>)}
    </ul>
  );
}

function Post({ commentsPromise }) {
  return (
    <ErrorBoundary fallback={<p>Could not load comments.</p>}>
      <Suspense fallback={<p>Loading comments…</p>}>
        <Comments commentsPromise={commentsPromise} />
      </Suspense>
    </ErrorBoundary>
  );
}
```

```mermaid
sequenceDiagram
  participant C as Comments
  participant R as React
  participant S as Suspense boundary
  C->>R: use promise - still pending
  R->>S: show fallback
  Note over R: promise resolves
  R->>C: render again
  C->>R: use promise - returns value
  R->>S: show content
```

:::warning Don't create the promise during a client render
```jsx
function Comments() {
  const comments = use(fetch('/api/comments').then((r) => r.json())); // ❌
}
```
Every render creates a **new** promise, so React suspends again forever (and warns about an
"uncached promise"). The promise must be **stable**: created by a Server Component and passed down,
created once outside render (module level, a loader, an event handler), or cached by a library or
framework (TanStack Query's `useSuspenseQuery`, Next.js, React Router).
:::

A simple cache for learning purposes:

```jsx
const cache = new Map();

export function fetchJSON(url) {
  if (!cache.has(url)) {
    cache.set(url, fetch(url).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    }));
  }
  return cache.get(url);              // same promise for the same url
}

function UserName({ id }) {
  const user = use(fetchJSON(`/api/users/${id}`));  // ✅ stable per url
  return <span>{user.name}</span>;
}
```

### Server Component → Client Component streaming

The most important real-world pattern: a Server Component **starts** a fetch without awaiting it
and passes the promise to a Client Component, which reads it with `use`. The server streams the
rest of the page immediately; the comments stream in when ready.

```jsx
// app/posts/[id]/page.jsx (Server Component)
import { Suspense } from 'react';
import { Comments } from './comments';

export default async function Page({ params }) {
  const { id } = await params;
  const post = await getPost(id);              // awaited: needed right away
  const commentsPromise = getComments(id);     // NOT awaited: streamed later
  return (
    <article>
      <h1>{post.title}</h1>
      <Suspense fallback={<p>Loading comments…</p>}>
        <Comments commentsPromise={commentsPromise} />
      </Suspense>
    </article>
  );
}
```

```jsx
// app/posts/[id]/comments.jsx
'use client';
import { use } from 'react';

export function Comments({ commentsPromise }) {
  const comments = use(commentsPromise);
  return comments.map((c) => <p key={c.id}>{c.text}</p>);
}
```

Volume 3 covers Server Components in depth.

### Handling rejections

`use` can't be wrapped in `try/catch`. Two options:

```jsx
// 1. An Error Boundary around the component (shown above)

// 2. Provide a fallback value on the promise itself
const safePromise = commentsPromise.catch(() => []);   // resolves to [] on error
```

### use(context)

```jsx
function Heading({ children }) {
  if (children == null) return null;
  const theme = use(ThemeContext);      // ✅ after an early return: allowed for `use`
  return <h1 className={theme}>{children}</h1>;
}
```

Chapter 7 compared `use(Context)` with `useContext`.

### use vs other approaches

| Approach                          | Loading state         | Where data starts loading   | Caching          |
|-----------------------------------|-----------------------|-----------------------------|------------------|
| `useEffect` + `useState`          | Manual                | After render (waterfall)    | Manual           |
| `use(promise)` + Suspense         | Suspense fallback     | Wherever the promise was created | Must be provided |
| `useSuspenseQuery` (TanStack)     | Suspense fallback     | On render, deduped by key   | Built in         |
| Server Component `await`          | Streaming + Suspense  | On the server               | Framework        |

## Forms with actions

In React 19 `<form action>` accepts a **function**. React calls it with the form's `FormData`
inside a transition.

```jsx
function NewsletterForm() {
  async function subscribe(formData) {
    const email = formData.get('email');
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

- Calls `event.preventDefault()` and runs the action as a transition.
- After the action **succeeds**, it **resets uncontrolled fields** automatically. (To reset
  manually from elsewhere, use `requestFormReset(formElement)` from `react-dom`.)
- If the action throws, the error goes to the nearest Error Boundary (unless you handle it, e.g.
  with `useActionState`).
- Works with **Server Functions** (`'use server'`) so the form can even submit before
  JavaScript loads (progressive enhancement) in frameworks like Next.js.

Different buttons can trigger different actions with `formAction`:

```jsx
<form action={saveDraft}>
  <textarea name="body" />
  <button type="submit">Save draft</button>
  <button type="submit" formAction={publish}>Publish</button>
</form>
```

## useActionState

:::note Name history
During the React 19 canary period this hook was called `useFormState` and lived in `react-dom`.
It was renamed to `useActionState` and moved to `react` before the stable release. Use
`useActionState`.
:::

### Signature

```jsx
const [state, formAction, isPending] = useActionState(action, initialState, permalink?);
```

| Part             | What it is                                                              |
|------------------|-------------------------------------------------------------------------|
| `action`         | `async (previousState, payload) => newState`. For forms, `payload` is `FormData` |
| `initialState`   | State before the action has ever run                                    |
| `permalink`      | Optional URL for progressive enhancement with Server Functions before hydration |
| `state`          | The value returned by the last completed action (or `initialState`)    |
| `formAction`     | A wrapped action to pass to `<form action>` / `formAction`, or call yourself |
| `isPending`      | `true` while an action is running                                       |

:::eli10 A form with a memory
`useActionState` is a form that remembers what happened last time you pressed submit: "it worked",
"email already taken", "you have 3 items". Each submit gets to look at the last result and return
a new one.
:::

### Basic example

```jsx
import { useActionState } from 'react';

async function signup(prevState, formData) {
  const email = formData.get('email');
  const password = formData.get('password');

  if (!email.includes('@')) {
    return { ok: false, error: 'Please enter a valid email.', email };
  }
  const res = await fetch('/api/signup', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
    headers: { 'Content-Type': 'application/json' },
  });
  if (!res.ok) {
    return { ok: false, error: 'That email is already registered.', email };
  }
  return { ok: true, error: null, email: '' };
}

function SignupForm() {
  const [state, formAction, isPending] = useActionState(signup, {
    ok: false, error: null, email: '',
  });

  if (state.ok) return <p>Check your inbox to confirm your account.</p>;

  return (
    <form action={formAction}>
      <input name="email" type="email" defaultValue={state.email} />
      <input name="password" type="password" minLength={8} required />
      <button disabled={isPending}>{isPending ? 'Creating…' : 'Sign up'}</button>
      {state.error && <p role="alert">{state.error}</p>}
    </form>
  );
}
```

Notes:

- The action receives the **previous state first**, then the form data. Forgetting this
  argument order is the most common bug.
- Return field values (like `email`) in the state if you want to re-fill inputs after the
  automatic reset.
- Actions queue: if the user submits twice quickly, the second call receives the first call's
  result as `prevState`, in order.

### Using it outside a form

You can call `formAction` yourself with any payload, but it must run inside a transition:

```jsx
function AddToCart({ productId }) {
  const [count, addAction, isPending] = useActionState(
    async (prev, id) => {
      const res = await api.addToCart(id);
      return res.cartCount;
    },
    0
  );

  return (
    <button
      disabled={isPending}
      onClick={() => startTransition(() => addAction(productId))}
    >
      Add to cart ({count})
    </button>
  );
}
```

Calling `addAction` directly from `onClick` without `startTransition` triggers a warning and
`isPending` won't update.

### Server Functions

With a framework, the action can be a Server Function. Validation errors return to the client as
state without writing any API route:

```jsx
// actions.js
'use server';
export async function createTodo(prevState, formData) {
  const title = formData.get('title');
  if (!title) return { error: 'Title is required' };
  await db.todo.create({ data: { title } });
  return { error: null };
}
```

```jsx
'use client';
import { useActionState } from 'react';
import { createTodo } from './actions';

export function TodoForm() {
  const [state, action, pending] = useActionState(createTodo, { error: null });
  return (
    <form action={action}>
      <input name="title" />
      <button disabled={pending}>Add</button>
      {state.error && <p>{state.error}</p>}
    </form>
  );
}
```

## useFormStatus

### Signature

```jsx
import { useFormStatus } from 'react-dom';

const { pending, data, method, action } = useFormStatus();
```

| Field     | What it is                                                                 |
|-----------|----------------------------------------------------------------------------|
| `pending` | `true` while the **parent** `<form>` is submitting                         |
| `data`    | The `FormData` being submitted (or `null` when not submitting)             |
| `method`  | `'get'` or `'post'`                                                        |
| `action`  | The function (or URL) passed to the form's `action`                        |

:::eli10 A button that can feel its form
`useFormStatus` is like a button that can feel whether the envelope it's attached to is "being
posted right now". It only works when the button is **inside** the envelope (the form).
:::

### The rule: must be inside the form

`useFormStatus` reads the status of the `<form>` that **renders the component**, from **above**
it. It doesn't work in the same component that renders the `<form>`.

```jsx
// ❌ pending is always false: this component renders the form itself
function Form() {
  const { pending } = useFormStatus();
  return <form action={submit}><button disabled={pending}>Send</button></form>;
}

// ✅ a child component inside the form
function SubmitButton({ children }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} aria-busy={pending}>
      {pending ? 'Sending…' : children}
    </button>
  );
}

function ContactForm() {
  return (
    <form action={sendMessage}>
      <textarea name="message" required />
      <SubmitButton>Send</SubmitButton>
    </form>
  );
}
```

This makes design-system components (buttons, spinners, disabled fieldsets) work in **any** form
without prop drilling `isPending`.

### Using `data` to show what is being submitted

```jsx
function SubmittingPreview() {
  const { pending, data } = useFormStatus();
  if (!pending) return null;
  return <p>Saving “{data.get('title')}”…</p>;
}
```

### useFormStatus vs isPending from useActionState

| Source                           | Scope                                   | Where to read it                     |
|----------------------------------|-----------------------------------------|--------------------------------------|
| `isPending` from `useActionState`| That specific action                    | The component that called the hook  |
| `pending` from `useFormStatus`   | Whatever the parent `<form>` is doing   | Any component nested in the form     |

## useOptimistic

### Signature

```jsx
const [optimisticState, addOptimistic] = useOptimistic(state, updateFn?);
```

| Part              | What it is                                                              |
|-------------------|-------------------------------------------------------------------------|
| `state`           | The real ("confirmed") state to show when no action is pending          |
| `updateFn`        | Optional `(currentState, optimisticValue) => newOptimisticState`. Without it, the optimistic value replaces the state |
| `optimisticState` | `state` with all pending optimistic updates applied                     |
| `addOptimistic`   | Call with an optimistic value **inside an Action/transition**           |

:::eli10 Pretend it already worked
When you press "like" on a photo, the heart turns red **immediately**, even though the server
hasn't answered yet. If the server says "oops", the heart goes back. `useOptimistic` is that
"pretend it already worked" trick, and React automatically stops pretending when the action
finishes.
:::

### Basic example: a like button

```jsx
import { useOptimistic, useState, startTransition } from 'react';

function LikeButton({ postId, initialLiked, initialCount }) {
  const [liked, setLiked] = useState(initialLiked);
  const [count, setCount] = useState(initialCount);

  const [optimistic, setOptimistic] = useOptimistic(
    { liked, count },
    (current, nextLiked) => ({
      liked: nextLiked,
      count: current.count + (nextLiked ? 1 : -1),
    })
  );

  function handleClick() {
    const next = !optimistic.liked;
    startTransition(async () => {
      setOptimistic(next);                         // instant UI
      try {
        const res = await api.setLike(postId, next);
        startTransition(() => {                    // confirm with server truth
          setLiked(res.liked);
          setCount(res.count);
        });
      } catch {
        // nothing to do: when the action ends, React drops the optimistic value
        // and shows the real (unchanged) state again → automatic rollback
      }
    });
  }

  return (
    <button onClick={handleClick} aria-pressed={optimistic.liked}>
      {optimistic.liked ? '♥' : '♡'} {optimistic.count}
    </button>
  );
}
```

### How it works

```text
click   → action starts → addOptimistic(true)  → shows ♥ 11   (optimistic)
          ...network...
success → setLiked/setCount(server values)     → state = ♥ 11
          action ends → optimistic layer removed → shows real state ♥ 11
failure → action ends, real state never changed → shows ♡ 10   (rollback)
```

:::concept Optimistic updates are a temporary layer
React keeps the optimistic updates in a queue on the hook while the surrounding transition is
pending. On each render, `optimisticState = pending updates folded over state with updateFn`.
When the transition (Action) completes, the queue is cleared and you see the real `state`. If
`state` changed during the action (e.g. you set it from the server response), the `updateFn` is
re-applied to the **new** state for any still-pending updates, so concurrent actions stay
consistent.

Calling `addOptimistic` **outside** a transition/Action logs a warning and the value is
immediately discarded, because there's no pending action to tie it to.
:::

### Real-world example: chat messages

```jsx
function Chat({ messages, sendMessage }) {
  const [optimisticMessages, addOptimisticMessage] = useOptimistic(
    messages,
    (current, text) => [...current, { id: `temp-${current.length}`, text, sending: true }]
  );

  async function formAction(formData) {
    const text = formData.get('message');
    addOptimisticMessage(text);   // form actions already run inside a transition
    await sendMessage(text);      // parent updates `messages` when the server confirms
  }

  return (
    <>
      {optimisticMessages.map((m) => (
        <p key={m.id} style={{ opacity: m.sending ? 0.5 : 1 }}>
          {m.text} {m.sending && <small>(sending…)</small>}
        </p>
      ))}
      <form action={formAction}>
        <input name="message" autoComplete="off" />
        <button type="submit">Send</button>
      </form>
    </>
  );
}
```

## Complete example: a guestbook using all four

Requirements:

- Load existing entries with `use` and Suspense.
- Submit with a form action; show validation errors (`useActionState`).
- Show "Posting…" in a reusable submit button (`useFormStatus`).
- Show the new entry instantly (`useOptimistic`), roll back on failure.

```jsx
// api.js (pretend server)
let entries = [{ id: 1, name: 'Ana', text: 'Great site!' }];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function fetchEntries() {
  await wait(800);
  return [...entries];
}

export async function postEntry({ name, text }) {
  await wait(1000);
  if (text.toLowerCase().includes('spam')) throw new Error('Rejected as spam');
  const entry = { id: Date.now(), name, text };
  entries = [...entries, entry];
  return entry;
}
```

```jsx
// Guestbook.jsx
import { Suspense, use, useActionState, useOptimistic, useState, startTransition }
  from 'react';
import { useFormStatus } from 'react-dom';
import { fetchEntries, postEntry } from './api';

const entriesPromise = fetchEntries();          // created once, outside render

export default function GuestbookPage() {
  return (
    <Suspense fallback={<p>Loading guestbook…</p>}>
      <Guestbook entriesPromise={entriesPromise} />
    </Suspense>
  );
}

function Guestbook({ entriesPromise }) {
  const initialEntries = use(entriesPromise);    // 1. use(promise)
  const [entries, setEntries] = useState(initialEntries);

  const [optimisticEntries, addOptimisticEntry] = useOptimistic(  // 4. useOptimistic
    entries,
    (current, draft) => [...current, { ...draft, id: 'pending', pending: true }]
  );

  const [formState, formAction] = useActionState(                // 2. useActionState
    async (prevState, formData) => {
      const name = formData.get('name').trim();
      const text = formData.get('text').trim();
      if (!name || !text) {
        return { error: 'Name and message are both required.', name, text };
      }
      addOptimisticEntry({ name, text });       // instant entry
      try {
        const saved = await postEntry({ name, text });
        startTransition(() => setEntries((e) => [...e, saved]));
        return { error: null, name: '', text: '' };
      } catch (err) {
        return { error: err.message, name, text };   // optimistic entry disappears
      }
    },
    { error: null, name: '', text: '' }
  );

  return (
    <section>
      <h2>Guestbook</h2>
      <ul>
        {optimisticEntries.map((e) => (
          <li key={e.id} style={{ opacity: e.pending ? 0.5 : 1 }}>
            <strong>{e.name}</strong>: {e.text} {e.pending && <em>(posting…)</em>}
          </li>
        ))}
      </ul>

      <form action={formAction}>
        <input name="name" placeholder="Your name" defaultValue={formState.name} />
        <textarea name="text" placeholder="Say hi" defaultValue={formState.text} />
        <SubmitButton />
        {formState.error && <p role="alert">{formState.error}</p>}
      </form>
    </section>
  );
}

function SubmitButton() {
  const { pending } = useFormStatus();          // 3. useFormStatus
  return (
    <button type="submit" disabled={pending}>
      {pending ? 'Posting…' : 'Sign the guestbook'}
    </button>
  );
}
```

```mermaid
flowchart TD
  A["User submits form"] --> B["useActionState action runs in a transition"]
  B --> C["Validation fails?"]
  C -->|"yes"| D["Return error state"]
  C -->|"no"| E["addOptimisticEntry: entry appears at 50 percent opacity"]
  E --> F["await postEntry"]
  F -->|"success"| G["setEntries in transition, return cleared state"]
  F -->|"failure"| H["Return error, optimistic entry removed"]
  B --> I["useFormStatus: button shows Posting"]
```

What each piece did:

| Piece            | Job in this feature                                          |
|------------------|--------------------------------------------------------------|
| `use`            | Read initial entries; Suspense shows the loading message     |
| `useActionState` | Run the submit, keep the last error and the typed values     |
| `useFormStatus`  | Let `SubmitButton` know the form is submitting, with no props |
| `useOptimistic`  | Show the new entry instantly; automatic rollback on failure  |

:::tip Keep the typed values on error
React resets uncontrolled fields when the action finishes without throwing. An action that
*returns* an error state counts as finished, so the fields are reset in that case too. The example
returns `name` and `text` in the state and renders them as `defaultValue`. React commits the new
`defaultValue` before it resets the form, so the reset brings the user's text back. If you need
full control over the values, use controlled inputs instead.
:::

## Common mistakes

:::warning React 19 form and data pitfalls
1. **`use(fetch(...))` created during render** → infinite suspense. Cache or lift the promise.
2. **`use` inside `try/catch`** → not allowed; use an Error Boundary or `promise.catch`.
3. **Wrong action argument order**: it's `(prevState, formData)` for `useActionState`, but just
   `(formData)` for a plain `<form action>`.
4. **`useFormStatus` in the component that renders the form** → always `pending: false`.
5. **Importing `useFormStatus` from `react`** → it comes from `react-dom`.
6. **Calling `addOptimistic` outside an Action/transition** → warning, no effect.
7. **Calling a `useActionState` action manually without `startTransition`** → warning, no
   pending state.
8. **Forgetting to update real state** after success → the optimistic item vanishes when the
   action ends.
:::

## When to use each

| Hook / API         | Use when...                                              | Not when...                         |
|--------------------|----------------------------------------------------------|-------------------------------------|
| `use(promise)`     | A stable promise comes from a server component, loader or cache | You'd create the promise in render |
| `use(context)`     | You need context after an early return or conditionally  | `useContext` reads fine             |
| `useActionState`   | Submissions that return results/errors                    | Pure client UI state                |
| `useFormStatus`    | Reusable buttons/inputs that react to their form's submit | Outside a `<form>`                  |
| `useOptimistic`    | Mutations that usually succeed (likes, messages, toggles) | Risky operations (payments)         |

## Comparison with older approaches and libraries

| Need                       | React 18 way                         | React 19 way                     | Library alternative             |
|----------------------------|--------------------------------------|----------------------------------|---------------------------------|
| Read async data            | `useEffect` + state                  | `use(promise)` + Suspense        | `useSuspenseQuery`              |
| Submit with pending/error  | `useState` x3 + handler              | `useActionState`                 | `useMutation`                   |
| Button knows form pending  | Pass `isPending` prop                | `useFormStatus`                  | React Hook Form `formState.isSubmitting` |
| Optimistic UI              | Manual state + rollback              | `useOptimistic`                  | `useMutation` `onMutate` + rollback |

## Practice

:::question Q1. How is `use` different from other hooks?
**Answer:** `use` may be called conditionally and in loops (but not in `try/catch`), and it
accepts either a promise (suspending until it resolves) or a context. Other hooks must be called
unconditionally at the top level.
:::

:::question Q2. Why does this component suspend forever?
```jsx
function Profile() {
  const user = use(fetch('/api/me').then((r) => r.json()));
  return <p>{user.name}</p>;
}
```
**Answer:** A new promise is created on every render. When the promise resolves, React re-renders,
which creates another pending promise, which suspends again. Promises passed to `use` must be
stable: created outside render, cached, or passed from a Server Component.
:::

:::question Q3. What arguments does a `useActionState` action receive?
**Answer:** `(previousState, payload)`. For forms, the payload is the `FormData`. The return value
becomes the new `state`. A plain `<form action={fn}>` function receives only `formData`.
:::

:::question Q4. Why is `pending` always false here?
```jsx
function Form() {
  const { pending } = useFormStatus();
  return <form action={save}><button disabled={pending}>Save</button></form>;
}
```
**Answer:** `useFormStatus` reads the status of a `<form>` **above** the calling component. This
component renders the form itself, so there's no parent form. Move the button into a child
component rendered inside the form.
:::

:::question Q5. How does `useOptimistic` roll back on failure?
**Answer:** Optimistic values only live while the surrounding Action/transition is pending. When
the action finishes, React discards them and shows the real `state`. If the server call failed and
you never updated the real state, the UI automatically returns to the previous value.
:::

:::question Q6. What happens to uncontrolled inputs after a successful form action?
**Answer:** React 19 automatically resets the form (like `form.reset()`) after the action
completes without throwing, even if it returned an error state. To keep values, return them in action state and render them, use
controlled inputs, or reset manually with `requestFormReset` when you choose.
:::

:::question Q7. What was `useFormState`?
**Answer:** The canary name of `useActionState`, exported from `react-dom`. It was renamed and moved
to `react` for the stable React 19 release, and `isPending` was added as a third return value.
:::

:::exercise Reusable submit button and pending fieldset
Create `<PendingFieldset>` that disables all its inputs while the parent form submits, and
`<Submit>` that shows a spinner. Use them in a profile form with a `useActionState` action.

**Solution**

```jsx
import { useFormStatus } from 'react-dom';
import { useActionState } from 'react';

function PendingFieldset({ children }) {
  const { pending } = useFormStatus();
  return <fieldset disabled={pending}>{children}</fieldset>;
}

function Submit({ children }) {
  const { pending } = useFormStatus();
  return <button type="submit">{pending ? <Spinner /> : children}</button>;
}

async function saveProfile(prev, formData) {
  const bio = formData.get('bio');
  if (bio.length > 160) return { error: 'Bio must be 160 characters or less.', bio };
  await api.saveProfile({ bio });
  return { error: null, bio, savedAt: new Date().toLocaleTimeString() };
}

function ProfileForm() {
  const [state, action] = useActionState(saveProfile, { error: null, bio: '' });
  return (
    <form action={action}>
      <PendingFieldset>
        <textarea name="bio" defaultValue={state.bio} />
      </PendingFieldset>
      <Submit>Save</Submit>
      {state.error && <p role="alert">{state.error}</p>}
      {state.savedAt && <p>Saved at {state.savedAt}</p>}
    </form>
  );
}
```

`<fieldset disabled>` disables every control inside it natively. Both helpers read the form status
without receiving props, so they work in any form.
:::

:::exercise Optimistic todo toggle
Given `todos` from props and an async `api.toggle(id)`, render checkboxes that flip instantly and
roll back if the API fails. The parent passes `onServerUpdate(todo)` to store confirmed results.

**Solution**

```jsx
function TodoChecklist({ todos, onServerUpdate }) {
  const [optimisticTodos, applyToggle] = useOptimistic(
    todos,
    (current, id) => current.map((t) => (t.id === id ? { ...t, done: !t.done } : t))
  );

  function toggle(id) {
    startTransition(async () => {
      applyToggle(id);
      try {
        const updated = await api.toggle(id);
        startTransition(() => onServerUpdate(updated));
      } catch {
        toast.error('Could not update. Please retry.');  // UI rolls back by itself
      }
    });
  }

  return (
    <ul>
      {optimisticTodos.map((t) => (
        <li key={t.id}>
          <label>
            <input type="checkbox" checked={t.done} onChange={() => toggle(t.id)} />
            {t.text}
          </label>
        </li>
      ))}
    </ul>
  );
}
```

The update function maps by id, so multiple quick toggles on different todos stack correctly.
When each action ends, React recomputes from the confirmed `todos` prop.
:::

:::exercise Suspense-driven detail panel
Build `<UserPanel userId={id} />` that shows a fallback while loading user details with `use`,
caches by id so switching back is instant, and shows an error message if the request fails.

**Solution**

```jsx
const userCache = new Map();

function getUser(id) {
  if (!userCache.has(id)) {
    userCache.set(id, fetch(`/api/users/${id}`).then((r) => {
      if (!r.ok) throw new Error('User not found');
      return r.json();
    }));
  }
  return userCache.get(id);
}

function UserDetails({ userId }) {
  const user = use(getUser(userId));
  return (
    <dl>
      <dt>Name</dt><dd>{user.name}</dd>
      <dt>Email</dt><dd>{user.email}</dd>
    </dl>
  );
}

function UserPanel({ userId }) {
  return (
    <ErrorBoundary key={userId} fallbackRender={({ error }) => <p>{error.message}</p>}>
      <Suspense fallback={<p>Loading user…</p>}>
        <UserDetails userId={userId} />
      </Suspense>
    </ErrorBoundary>
  );
}
```

The cache keeps one promise per id, so `use` gets a stable promise and revisiting a user is
instant. `key={userId}` on the Error Boundary resets the error when the id changes. (In production,
use TanStack Query's `useSuspenseQuery` for invalidation and memory limits.)
:::

:::remember
- `use(promise)` suspends until resolved; the promise must be stable (cached or from the server).
- `use` can be called conditionally; not inside `try/catch`. Errors go to Error Boundaries.
- Actions are async transitions; `<form action={fn}>` runs `fn(formData)` as one and resets the form.
- `useActionState(action, initial)` → `[state, formAction, isPending]`; action gets `(prev, payload)`.
- `useFormStatus()` (from `react-dom`) works only in components rendered **inside** a `<form>`.
- `useOptimistic(state, updateFn)` shows temporary values during an Action; rollback is automatic.
- Re-wrap state updates after `await` in `startTransition`.
:::
