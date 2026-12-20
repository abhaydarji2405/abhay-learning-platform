# State and Events

:::goals
- Understand why ordinary local variables cannot drive the UI
- Use `useState` to give a component memory
- See state as a snapshot and follow the render cycle step by step
- Handle events: naming, passing arguments, propagation, capture and default actions
- Queue updates with updater functions and solve the `setCount` x3 puzzle
- Understand automatic batching in React 18 and 19
- Update objects and arrays immutably, including nested data
:::

## Why Local Variables Do Not Work

:::eli10 A goldfish memory
Every time React draws your component, it calls your function from the very top, like
a goldfish that forgets everything after each lap of the bowl. A normal variable is
forgotten the moment the lap ends. React needs a special notebook kept *outside* the
goldfish so it can remember things between laps. That notebook is **state**.
:::

Let us try to build a counter with a normal variable:

```jsx
export default function BrokenCounter() {
  let count = 0;

  function handleClick() {
    count = count + 1;
    console.log(count); // 1, 2, 3... it does change!
  }

  return <button onClick={handleClick}>Clicked {count} times</button>;
}
```

The button always says "Clicked 0 times." Two problems:

1. **Changing a local variable does not trigger a render.** React has no idea anything
   changed, so it never calls the component again.
2. **Local variables do not survive renders.** Even if something else caused a render,
   `let count = 0` would run again and reset it.

To update the screen, you need two things: **keep data between renders** and **tell
React to render again**. `useState` provides both.

## useState Basics

```jsx
import { useState } from "react";

export default function Counter() {
  const [count, setCount] = useState(0);
  //     ↑ current   ↑ setter          ↑ initial value (used on first render only)

  return (
    <button onClick={() => setCount(count + 1)}>
      Clicked {count} times
    </button>
  );
}
```

`useState(initialValue)` returns an array with exactly two items:

1. The **current state value** for this render.
2. A **setter function** that stores a new value *and* asks React to re-render.

We use array destructuring to name them. The convention is `[something, setSomething]`.

A component can have as many state variables as it needs:

```jsx
function SignupForm() {
  const [email, setEmail] = useState("");
  const [age, setAge] = useState(18);
  const [agreed, setAgreed] = useState(false);
  const [tags, setTags] = useState([]);
  // ...
}
```

### Lazy initial state

If the initial value is expensive to compute, pass a **function**. React calls it only
on the first render.

```jsx
// ❌ readSavedTodos() runs on EVERY render (result ignored after the first)
const [todos, setTodos] = useState(readSavedTodos());

// ✅ React calls the function once, on mount
const [todos, setTodos] = useState(() => readSavedTodos());
// or simply: useState(readSavedTodos)  — pass the function, do not call it
```

:::concept How React knows which state is which
Hooks have no names inside React. React stores each component's hooks in an ordered
list attached to the component's **fiber** (its internal record). On every render, the
first `useState` call reads slot 1, the second reads slot 2, and so on. That is why
**hooks must be called in the same order every render**: never inside `if`, loops or
nested functions. If you skip one, every later hook reads the wrong slot. This is the
"Rules of Hooks," enforced by the ESLint plugin from Chapter 2.
:::

:::note State is local and private
If you render `<Counter />` twice, each copy has its own independent `count`. State
belongs to a *position in the tree*, not to the function. Chapter 8 explores this.
:::

Volume 2 covers `useState` in full depth (including TypeScript typing, `useReducer` and
every other hook). Here we focus on what foundations need.

## State as a Snapshot

:::eli10 A photograph
When React renders your component, it hands you a photograph of the state at that
moment. You can look at the photo as long as you like, but it never changes. Calling
`setCount` does not change your photo; it asks React to take a *new* photo for the next
render.
:::

This is the most important mental model in this chapter:

```jsx
function Counter() {
  const [count, setCount] = useState(0);

  function handleClick() {
    setCount(count + 1);
    console.log(count); // → 0, not 1!
  }

  return <button onClick={handleClick}>{count}</button>;
}
```

`count` is a constant for this render. `setCount` does not change it; it schedules a new
render where `useState` will return the new value.

An even clearer example with a delay:

```jsx
function DelayedAlert() {
  const [count, setCount] = useState(0);

  function handleClick() {
    setCount(count + 5);
    setTimeout(() => {
      alert(count); // → 0, even 3 seconds later
    }, 3000);
  }

  return <button onClick={handleClick}>Add 5 ({count})</button>;
}
```

The alert shows `0` because the `setTimeout` callback closed over the `count` from the
render where the click happened. The UI shows 5, but that render's handler still sees
its own snapshot.

:::concept Snapshots are just closures
Every render calls your function again, so every render creates new local constants
and new handler functions. Each handler "remembers" the variables of the render that
created it (a JavaScript closure). This is why stale values appear in timers,
subscriptions and async code. It is not a React bug; it is how closures work. The
fixes are updater functions (below), refs and effects (Volume 2).
:::

## The Render Cycle

```mermaid
flowchart LR
  A["Event: user clicks"] --> B["Handler calls setCount"]
  B --> C["React queues update"]
  C --> D["Render: React calls Counter again"]
  D --> E["useState returns new value"]
  E --> F["New JSX snapshot"]
  F --> G["Commit: update changed DOM"]
  G --> H["Browser paints"]
```

1. **Trigger**: something calls a setter.
2. **Render**: React calls your component; `useState` returns the latest value.
3. **Commit**: React compares the new JSX with the previous one and updates only the
   DOM nodes that changed.

Chapter 10 explains each phase in depth.

:::tip Same value = no re-render
If you call a setter with a value that is the same as the current one (compared with
`Object.is`), React bails out: it may still call your component once, but it skips
re-rendering the children and does not touch the DOM. This
is why immutability matters so much: mutating an object and setting the same reference
looks like "no change."
:::

## Responding to Events

:::eli10 Doorbells
Event handlers are doorbells. You install a doorbell on the button (`onClick`), and
when someone presses it, your function runs. You do not ring it yourself; you just say
which function should run when it rings.
:::

```jsx
export default function Toolbar() {
  function handlePlay() {
    alert("Playing!");
  }

  return (
    <div>
      <button onClick={handlePlay}>Play</button>
      <button onClick={() => alert("Paused")}>Pause</button>
      <input onChange={(e) => console.log(e.target.value)} />
      <form onSubmit={(e) => { e.preventDefault(); console.log("sent"); }}>
        <button type="submit">Send</button>
      </form>
    </div>
  );
}
```

Common events:

| Event            | Fires when                                      | Common elements          |
|------------------|-------------------------------------------------|--------------------------|
| `onClick`        | Element is clicked or activated by keyboard     | button, a, div           |
| `onChange`       | Input value changes (every keystroke in React)  | input, textarea, select  |
| `onSubmit`       | Form is submitted                               | form                     |
| `onKeyDown`      | A key is pressed                                | input, any focusable     |
| `onFocus/onBlur` | Element gains/loses focus                       | input, button            |
| `onMouseEnter`   | Pointer enters (does not bubble)                | any                      |
| `onPointerDown`  | Mouse, touch or pen pressed                     | any                      |
| `onScroll`       | Element scrolls (does not bubble in React 17+)  | scrollable containers    |

### Naming conventions

- Props that receive handlers: `onSomething` (`onClick`, `onSave`, `onPlayMovie`).
- Functions that handle events: `handleSomething` (`handleClick`, `handleSave`).

```jsx
function Button({ onClick, children }) {
  return <button onClick={onClick}>{children}</button>;
}

function PlayButton({ movieName }) {
  function handlePlayClick() {
    alert(`Playing ${movieName}!`);
  }
  return <Button onClick={handlePlayClick}>Play "{movieName}"</Button>;
}
```

Name custom event props by **what they mean in your app** (`onPlayMovie`,
`onUploadImage`), not by the DOM event (`onClick`). This keeps components reusable.

### Passing arguments to handlers

```jsx
function FruitList({ fruits, onRemove }) {
  return (
    <ul>
      {fruits.map((fruit) => (
        <li key={fruit.id}>
          {fruit.name}
          <button onClick={() => onRemove(fruit.id)}>Remove</button>
          {/* ✅ arrow function passes the id */}
        </li>
      ))}
    </ul>
  );
}
```

Need both the event and your own argument?

```jsx
<button onClick={(e) => handleRemove(e, fruit.id)}>Remove</button>
```

Alternatively, use a `data-*` attribute and read it from the event:

```jsx
function handleRemove(e) {
  const id = e.currentTarget.dataset.id;
  // ...
}
<button data-id={fruit.id} onClick={handleRemove}>Remove</button>
```

:::tip Inline arrow functions are fine
Creating a new arrow function per render is cheap. It only matters when the child is
memoised with `memo` and you need a stable function (see `useCallback` in Volume 2, or
let the React Compiler handle it). Do not prematurely "optimise" every handler.
:::

## Synthetic Events

:::eli10 A universal remote
Different TV brands have different remotes. React gives you one universal remote that
works the same on every browser. That remote is the **synthetic event**.
:::

React passes your handler a **SyntheticEvent**: a cross-browser wrapper around the
native event with the same interface (`target`, `currentTarget`, `preventDefault()`,
`stopPropagation()`, `key`, `clientX`...). If you need the original, it is in
`e.nativeEvent`.

```jsx
function Search() {
  function handleKeyDown(e) {
    console.log(e.type);          // → "keydown"
    console.log(e.key);           // → "Enter"
    console.log(e.target.value);  // the input's current text
    console.log(e.nativeEvent);   // the real browser KeyboardEvent
    if (e.key === "Escape") e.currentTarget.blur();
  }
  return <input onKeyDown={handleKeyDown} />;
}
```

:::concept Event delegation at the root
React does not attach a listener to every button. Since React 17 it attaches one
listener per event type to the **root container** (the `#root` div). When you click a
button, the native event bubbles up to the root; React then walks its own fiber tree
from the target upwards and calls your `onClick` handlers in order. This saves memory
and lets several React versions coexist on one page. (Before React 17, listeners were
on `document`, which caused conflicts with `e.stopPropagation()` in non-React code.)
Event pooling, which reused event objects and made `e.target` null after async code,
was removed in React 17.
:::

## Event Propagation in React

:::eli10 Shouting up the stairs
When you click a button inside a box inside a room, the click is like a shout that
travels up the stairs: first the button hears it, then the box, then the room. Any of
them can react. One of them can also say "shh!" (`stopPropagation`) so nobody higher
up hears it.
:::

React events **bubble** like DOM events: the target's handler runs first, then each
parent's.

```jsx
export default function Toolbar() {
  return (
    <div className="toolbar" onClick={() => console.log("toolbar")}>
      <button onClick={() => console.log("play")}>Play</button>
    </div>
  );
}
// Click "Play" →
// play
// toolbar
```

### stopPropagation

```jsx
function Button({ onClick, children }) {
  return (
    <button
      onClick={(e) => {
        e.stopPropagation(); // parent onClick will NOT run
        onClick();
      }}
    >
      {children}
    </button>
  );
}
```

### preventDefault

Stops the **browser's default action**: following a link, submitting a form (page
reload), checking a checkbox.

```jsx
<form onSubmit={(e) => { e.preventDefault(); save(); }}>...</form>
<a href="/docs" onClick={(e) => { e.preventDefault(); openModal(); }}>Docs</a>
```

| Method                | Stops parent handlers? | Stops browser default? |
|-----------------------|------------------------|------------------------|
| `e.stopPropagation()` | Yes                    | No                     |
| `e.preventDefault()`  | No                     | Yes                    |

### Capture phase: onClickCapture

Every React event also has a **capture** version. Capture handlers run on the way
*down* (parent first), before any bubbling handler. They run even if a child calls
`stopPropagation` during bubbling.

```jsx
export default function Tracker() {
  return (
    <div
      onClickCapture={() => console.log("1. capture: div")}
      onClick={() => console.log("4. bubble: div")}
    >
      <section
        onClickCapture={() => console.log("2. capture: section")}
        onClick={() => console.log("3. bubble: section")}
      >
        <button>Click</button>
      </section>
    </div>
  );
}
```

```text
1. capture: div
2. capture: section
3. bubble: section
4. bubble: div
```

```mermaid
flowchart TD
  A["div onClickCapture"] -->|"capture goes down"| B["section onClickCapture"]
  B --> C["button target"]
  C -->|"bubble goes up"| D["section onClick"]
  D --> E["div onClick"]
```

:::tip When to use capture handlers
Capture handlers are useful for analytics ("log every click in this area, even ones
that stop propagation") and for intercepting events before children see them. Most
app code never needs them.
:::

:::warning Event handlers are not render
Do not put side effects in the component body "because a click happened". Put them
*inside the handler*. Handlers can be impure: they can call APIs, change state, log,
and so on. Render cannot.
:::

## Queueing Updates and Updater Functions

:::eli10 Writing orders on a list
Imagine telling a waiter three times, "Make it count plus one." The waiter writes on
the order list "1, 1, 1" because each time you looked at the same old menu that said
0. But if you say, "Whatever it is by then, add one," three times, the cook does
0→1→2→3. That "whatever it is by then" is an **updater function**.
:::

### The puzzle

```jsx
export default function Counter() {
  const [count, setCount] = useState(0);

  return (
    <>
      <h1>{count}</h1>
      <button
        onClick={() => {
          setCount(count + 1);
          setCount(count + 1);
          setCount(count + 1);
        }}
      >
        +3?
      </button>
    </>
  );
}
```

Click once. The heading shows **1**, not 3. Why? In this render `count` is `0`, so you
called `setCount(0 + 1)` three times. You told React "set it to 1" three times.

### The fix: pass a function

```jsx
<button
  onClick={() => {
    setCount((c) => c + 1);
    setCount((c) => c + 1);
    setCount((c) => c + 1);
  }}
>
  +3
</button>
```

Now the heading shows **3**. An **updater function** receives the *pending* state
(the result of all earlier queued updates) and returns the next state.

| Queued update   | `n` it receives | Returns |
|-----------------|-----------------|---------|
| `c => c + 1`    | 0               | 1       |
| `c => c + 1`    | 1               | 2       |
| `c => c + 1`    | 2               | 3       |

### Mixing values and updaters

```jsx
setCount(count + 5);   // "replace with 5"   (count is 0)
setCount((c) => c + 1); // "add 1 to pending"
setCount(42);          // "replace with 42"
setCount((c) => c * 2); // "double pending"
```

| Queued update  | Pending before | Result |
|----------------|----------------|--------|
| `replace 5`    | 0              | 5      |
| `c => c + 1`   | 5              | 6      |
| `replace 42`   | 6              | 42     |
| `c => c * 2`   | 42             | 84     |

Final value: **84**. A plain value is treated like `() => value` (it ignores the
pending state).

:::tip When to use the updater form
Use `setX(prev => ...)` whenever the next state **depends on the previous state** and
there is any chance of multiple updates before the next render: counters, toggles
(`setOpen(o => !o)`), adding to arrays, and anything inside timers or async callbacks.
It also lets you avoid listing the state in effect dependencies. Name the parameter
after the state (`prevCount`, `c`, `todos`).
:::

:::warning Updaters must be pure
React may call updater functions twice in StrictMode to check they are pure. Never do
side effects inside them:

```jsx
setCount((c) => {
  api.save(c + 1); // ❌ side effect in an updater: runs twice in dev
  return c + 1;
});
```
:::

## Automatic Batching

:::eli10 Doing the shopping in one trip
If you need milk, eggs and bread, you do not drive to the shop three times. You write
a list and make one trip. React does the same: when several state updates happen
together, it makes **one** re-render with all of them.
:::

```jsx
function Profile() {
  const [name, setName] = useState("");
  const [age, setAge] = useState(0);
  const [saved, setSaved] = useState(false);
  console.log("render");

  function handleClick() {
    setName("Asha");
    setAge(29);
    setSaved(true);
    // → logs "render" ONCE, not three times
  }
  return <button onClick={handleClick}>Save</button>;
}
```

React waits until the event handler finishes, then processes all queued updates in
one render. This is **batching**.

Since **React 18** (with `createRoot`), batching is **automatic everywhere**: in event
handlers, promises, `setTimeout`, native event listeners and `fetch` callbacks.

```jsx
async function handleSave() {
  const user = await api.saveUser();
  setUser(user);       // ┐
  setLoading(false);   // ├ batched into one render (React 18+)
  setError(null);      // ┘
}
```

:::note History
In React 17 and earlier, only updates inside React event handlers were batched. Updates
in `setTimeout` or after `await` caused one render each. React 18's automatic batching
fixed that. If you ever need to force an update to be applied synchronously (rare, for
example to measure the DOM immediately), use `flushSync` from `react-dom`.
:::

```jsx
import { flushSync } from "react-dom";

function addItemAndScroll(item) {
  flushSync(() => {
    setItems((prev) => [...prev, item]);
  });
  // The DOM is updated here, so we can scroll to the new item
  listRef.current.lastChild.scrollIntoView();
}
```

## Updating Objects Immutably

:::eli10 Do not erase, write a new page
Think of state as a page in a notebook that React keeps a photo of. If you erase and
rewrite the same page, React compares the photo with the page, thinks "same page,"
and does nothing. Instead, take a **fresh page**, copy what you need, change what you
want, and give React the new page.
:::

React compares state with `Object.is`. Mutating an object keeps the same reference, so
React may not re-render, and other parts of the app that hold the old object see it
change unexpectedly.

```jsx
const [user, setUser] = useState({ name: "Asha", age: 29 });

// ❌ Mutation: same object, React may skip the update
user.age = 30;
setUser(user);

// ✅ New object with spread
setUser({ ...user, age: 30 });

// ✅ Updater form (safest when updates queue up)
setUser((prev) => ({ ...prev, age: prev.age + 1 }));
```

### Nested objects

Spread copies only **one level**. For nested data, copy every level you change.

```jsx
const [person, setPerson] = useState({
  name: "Asha",
  address: { city: "Pune", zip: "411001" },
});

// ❌ Mutates the nested address object
person.address.city = "Mumbai";

// ✅ Copy each level on the path to the change
setPerson((prev) => ({
  ...prev,
  address: { ...prev.address, city: "Mumbai" },
}));
```

### Handling many fields with one handler

```jsx
function ProfileForm() {
  const [form, setForm] = useState({ first: "", last: "", email: "" });

  function handleChange(e) {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value })); // computed property key
  }

  return (
    <>
      <input name="first" value={form.first} onChange={handleChange} />
      <input name="last" value={form.last} onChange={handleChange} />
      <input name="email" value={form.email} onChange={handleChange} />
    </>
  );
}
```

## Updating Arrays Immutably

Arrays in state are also read-only. Prefer methods that **return a new array**.

| Goal      | Avoid (mutates)                     | Prefer (returns new array)               |
|-----------|-------------------------------------|------------------------------------------|
| Add       | `push`, `unshift`                   | `[...arr, item]`, `[item, ...arr]`       |
| Remove    | `splice`, `pop`, `shift`            | `filter`, `toSpliced`                    |
| Replace   | `arr[i] = x`, `splice`              | `map`, `with(i, x)`                      |
| Insert    | `splice`                            | `toSpliced(i, 0, x)`, slice + spread     |
| Sort      | `sort`                              | `toSorted`, `[...arr].sort()`            |
| Reverse   | `reverse`                           | `toReversed`, `[...arr].reverse()`       |

`toSorted`, `toReversed`, `toSpliced` and `with` are ES2023 "change array by copy"
methods, supported in all modern browsers.

```jsx
const [todos, setTodos] = useState([
  { id: 1, text: "Learn JSX", done: true },
  { id: 2, text: "Learn state", done: false },
]);

// Add
setTodos((prev) => [...prev, { id: crypto.randomUUID(), text: "New", done: false }]);

// Remove
setTodos((prev) => prev.filter((t) => t.id !== idToRemove));

// Update one item (toggle)
setTodos((prev) =>
  prev.map((t) => (t.id === idToToggle ? { ...t, done: !t.done } : t)),
);

// Insert at index 1
setTodos((prev) => prev.toSpliced(1, 0, { id: 99, text: "Inserted", done: false }));

// Sort by text (new array)
setTodos((prev) => prev.toSorted((a, b) => a.text.localeCompare(b.text)));

// Move item up one position
setTodos((prev) => {
  const i = prev.findIndex((t) => t.id === id);
  if (i <= 0) return prev;
  const next = [...prev];
  [next[i - 1], next[i]] = [next[i], next[i - 1]]; // mutating our own copy is fine
  return next;
});
```

:::warning Copying the array is not enough for objects inside it
```jsx
const next = [...todos];
next[0].done = true;   // ❌ next is new, but next[0] is the SAME object as todos[0]
setTodos(next);
```
A shallow copy shares the item objects. Changing `next[0].done` also changes the old
state, which can break memoised children and "undo" history. Always create a new
object for the item you change, as `map` with `{ ...t, done: true }` does.
:::

### Nested arrays and deep updates

```jsx
// State: lists of cards on a board
const [board, setBoard] = useState({
  columns: [
    { id: "todo", cards: [{ id: "c1", title: "Write docs" }] },
    { id: "done", cards: [] },
  ],
});

// Rename card c1 in column "todo"
setBoard((prev) => ({
  ...prev,
  columns: prev.columns.map((col) =>
    col.id !== "todo"
      ? col
      : {
          ...col,
          cards: col.cards.map((card) =>
            card.id === "c1" ? { ...card, title: "Write better docs" } : card,
          ),
        },
  ),
}));
```

:::tip Deeply nested? Flatten it or use Immer
Deep spread chains are hard to read. Two common fixes: **normalise** state (store items
in a flat object keyed by id, like a database table) or use **Immer**, which lets you
write mutating code on a draft and produces an immutable result. Redux Toolkit uses
Immer internally (Volume 4).

```jsx
import { produce } from "immer";

setBoard(
  produce((draft) => {
    const col = draft.columns.find((c) => c.id === "todo");
    col.cards.find((c) => c.id === "c1").title = "Write better docs";
  }),
);
```
:::

:::concept Why immutability is worth it
- **Change detection is cheap.** React (and `memo`, `useMemo`, selectors) can check
  `prev !== next` instead of deep-comparing.
- **Time travel and undo.** Old states stay intact, so you can keep a history.
- **Predictability.** No other code can change your data behind your back.
- **Concurrent rendering safety.** React may render with one state while another is
  pending; mutation could leak half-finished changes into a render.
:::

## Practice

:::question Q1. Why doesn't changing a `let` variable update the screen?
**Answer:** Changing a local variable does not tell React to render again, and local
variables are recreated (reset) on every render anyway. State persists between renders
and its setter triggers a re-render.
:::

:::question Q2. What does this log when clicked once, starting at 0?
```jsx
function handleClick() {
  setCount(count + 1);
  console.log(count);
  setCount((c) => c + 10);
}
```
**Answer:** It logs `0`, because `count` is the snapshot for this render. After the
render, `count` becomes `11`: replace with 1, then 1 + 10.
:::

:::question Q3. What is the difference between `setCount(count + 1)` and `setCount(c => c + 1)`?
**Answer:** The first schedules "replace with the value computed from this render's
snapshot." The second queues a function that receives the latest pending state. When
several updates are queued in one event, or when called from async code with a stale
closure, only the updater form reliably builds on the latest value.
:::

:::question Q4. What is automatic batching and which React version introduced it everywhere?
**Answer:** Batching means React groups several state updates into a single re-render.
React 18 (with `createRoot`) made it automatic in all contexts: event handlers,
promises, timeouts and native listeners. Before 18, only React event handlers were
batched. `flushSync` opts out when needed.
:::

:::question Q5. What order do these logs appear in when the button is clicked?
```jsx
<div onClick={() => log("A")} onClickCapture={() => log("B")}>
  <button onClick={(e) => { e.stopPropagation(); log("C"); }}>Go</button>
</div>
```
**Answer:** `B`, then `C`. The capture handler on the div runs first (top-down). Then
the button's bubble handler runs and stops propagation, so the div's `onClick` ("A")
never runs.
:::

:::question Q6. Why is `todos.push(newTodo); setTodos(todos);` a bug?
**Answer:** `push` mutates the existing array, and `setTodos` receives the same
reference. React compares with `Object.is`, sees no change and may skip the render.
Even if something else re-renders, you have mutated the previous state. Use
`setTodos(prev => [...prev, newTodo])`.
:::

:::question Q7. What does `e.preventDefault()` do on a form submit, and why do you need it?
**Answer:** It stops the browser's default behaviour of submitting the form with a full
page navigation/reload. In an SPA you handle the data in JavaScript instead. (With React
19 form actions, `<form action={fn}>` handles this for you; see Chapter 7.)
:::

:::question Q8. What is wrong with `<button onClick={setOpen(!open)}>`?
**Answer:** It calls `setOpen` during render, not on click. Setting state during render
causes another render, which calls it again: "Too many re-renders." Use
`onClick={() => setOpen(o => !o)}`.
:::

:::exercise Counter with step and limits
Build a counter with a numeric "step" input, buttons "+", "−" and "Reset", that never
goes below 0 or above 100. Use updater functions.

**Solution**

```jsx
import { useState } from "react";

const clamp = (n) => Math.min(100, Math.max(0, n));

export default function StepCounter() {
  const [count, setCount] = useState(0);
  const [step, setStep] = useState(1);

  return (
    <div>
      <h2>{count}</h2>
      <label>
        Step:{" "}
        <input
          type="number"
          value={step}
          min={1}
          onChange={(e) => setStep(Number(e.target.value) || 1)}
        />
      </label>
      <button onClick={() => setCount((c) => clamp(c - step))}>−</button>
      <button onClick={() => setCount((c) => clamp(c + step))}>+</button>
      <button onClick={() => setCount(0)}>Reset</button>
    </div>
  );
}
```

Why it works: each change is derived from the previous count via an updater and
clamped to the range. `Number(...) || 1` guards against an empty input producing `0`
or `NaN`.
:::

:::exercise Immutable shopping cart
Write the state logic for a cart: `addItem(product)` (increase `qty` if already in
the cart), `removeItem(id)`, and `setQty(id, qty)` (remove if qty is 0). Items look
like `{ id, name, price, qty }`.

**Solution**

```jsx
import { useState } from "react";

export function useCartState() {
  const [items, setItems] = useState([]);

  function addItem(product) {
    setItems((prev) => {
      const exists = prev.some((i) => i.id === product.id);
      if (exists) {
        return prev.map((i) =>
          i.id === product.id ? { ...i, qty: i.qty + 1 } : i,
        );
      }
      return [...prev, { ...product, qty: 1 }];
    });
  }

  function removeItem(id) {
    setItems((prev) => prev.filter((i) => i.id !== id));
  }

  function setQty(id, qty) {
    setItems((prev) =>
      qty <= 0
        ? prev.filter((i) => i.id !== id)
        : prev.map((i) => (i.id === id ? { ...i, qty } : i)),
    );
  }

  const total = items.reduce((sum, i) => sum + i.price * i.qty, 0);
  return { items, total, addItem, removeItem, setQty };
}
```

Why it works: every operation returns a new array and new objects only for the items
that change. `total` is computed during render, not stored (Chapter 8). This function
is a **custom hook** (it calls `useState` and starts with `use`); Volume 2 covers them.
:::

:::exercise Stop the modal from closing
A modal closes when you click the dark backdrop. But clicking *inside* the modal also
closes it. Fix it two ways: with `stopPropagation`, and by checking the target.

```jsx
function Modal({ onClose, children }) {
  return (
    <div className="backdrop" onClick={onClose}>
      <div className="modal">{children}</div>
    </div>
  );
}
```

**Solution**

```jsx
// Fix 1: stop clicks inside the modal from bubbling to the backdrop
function Modal1({ onClose, children }) {
  return (
    <div className="backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        {children}
      </div>
    </div>
  );
}

// Fix 2: only close when the backdrop itself was clicked
function Modal2({ onClose, children }) {
  return (
    <div
      className="backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal">{children}</div>
    </div>
  );
}
```

Why it works: `e.target` is the element actually clicked; `e.currentTarget` is the
element whose handler is running. Fix 2 is often preferred because `stopPropagation`
also hides clicks from outer analytics or "click outside" logic.
:::

:::remember
- Local variables reset every render and do not trigger renders; state does both.
- `useState(initial)` returns `[value, setValue]`; the initial value is used once.
- State is a snapshot: `setX` does not change the variable in the current render.
- Setters trigger render → commit; setting an identical value bails out.
- Name handler props `onX` and handler functions `handleX`; pass functions, do not call them.
- React events bubble; use `stopPropagation`, `preventDefault` and `onXCapture` wisely.
- Use updater functions (`setX(prev => ...)`) when the next state depends on the previous.
- React 18+ batches all updates automatically; `flushSync` forces a sync update.
- Never mutate state: create new objects and arrays at every level you change.
:::
