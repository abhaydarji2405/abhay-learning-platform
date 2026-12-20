# useState: A Component's Memory

:::goals
- Read the `useState` signature and know exactly what it returns
- Use lazy initial state to avoid repeating expensive work
- Use updater functions (`setCount(c => c + 1)`) and know when they are required
- Understand batching and "state as a snapshot"
- Update objects and arrays immutably
- Know the `Object.is` bail-out and why mutation breaks re-rendering
- Reset state with a `key`, store functions in state, and avoid derived-state bugs
- Apply the "adjust state when a prop changes" pattern correctly
:::

## The idea

:::eli10 A sticky note React keeps for you
A normal variable inside a component is like writing on a whiteboard that gets wiped clean every
time the component redraws. `useState` is a sticky note that React keeps **for** you. Each time
the component redraws, React hands you the same sticky note back. When you want to change it, you
don't scribble on it yourself; you ask React (`setCount`), and React redraws the component with
the new note.
:::

Why can't a normal variable do this?

```jsx
function Counter() {
  let count = 0;                       // reset to 0 on EVERY render
  return (
    <button onClick={() => { count++; console.log(count); }}>
      {count}                          {/* always shows 0 */}
    </button>
  );
}
```

Two things are missing: (1) local variables don't survive between renders, and (2) changing a
local variable does not tell React to render again. `useState` gives you both.

## Signature

```jsx
const [state, setState] = useState(initialState);
```

| Part             | What it is                                                              |
|------------------|-------------------------------------------------------------------------|
| `initialState`   | Value used on the **first** render only. Any type. Or a function (lazy init). |
| `state`          | The current value for this render                                       |
| `setState(next)` | Schedules a re-render with `next` as the new value                      |
| `setState(fn)`   | Updater form: `fn(prevState)` returns the next value                    |
| Return value of `setState` | `undefined` (it does not return the new state)                |

Key facts:

- `setState` has a **stable identity**: it is the same function on every render. That is why
  you may leave it out of effect dependency arrays.
- The initial value is **ignored after the first render**.
- Calling `setState` does **not** change `state` in the code that is currently running.

## Basic example

```jsx
import { useState } from 'react';

export default function Counter() {
  const [count, setCount] = useState(0);

  return (
    <div>
      <p>You clicked {count} times</p>
      <button onClick={() => setCount(count + 1)}>+1</button>
      <button onClick={() => setCount(0)}>Reset</button>
    </div>
  );
}
```

A form with several fields:

```jsx
function SignupForm() {
  const [email, setEmail] = useState('');
  const [agree, setAgree] = useState(false);

  return (
    <form onSubmit={(e) => { e.preventDefault(); console.log({ email, agree }); }}>
      <input value={email} onChange={(e) => setEmail(e.target.value)} />
      <label>
        <input
          type="checkbox"
          checked={agree}
          onChange={(e) => setAgree(e.target.checked)}
        />
        I agree
      </label>
      <button disabled={!agree || !email}>Sign up</button>
    </form>
  );
}
```

## Lazy initial state

:::eli10 Don't bake a cake you'll throw away
If your sticky note's first value needs a lot of work (like reading 10,000 items from storage),
you only want to do that work **once**. Passing a function says "React, call this only the very
first time".
:::

```jsx
// ❌ createInitialTodos() runs on EVERY render, result thrown away after the first
const [todos, setTodos] = useState(createInitialTodos());

// ✅ React calls the function only on the first render
const [todos, setTodos] = useState(createInitialTodos);

// ✅ same thing with an inline arrow (handy when you need arguments)
const [draft, setDraft] = useState(() => localStorage.getItem('draft') ?? '');
```

Notice the difference: `createInitialTodos()` (called, passes the result) vs
`createInitialTodos` (the function itself). In StrictMode during development React calls your
initializer **twice** to help you catch impure initializers; the second result is discarded.

## Updater functions

:::eli10 "Add one to whatever it is" vs "make it 6"
`setCount(count + 1)` says "make it 6" (if count was 5 when you clicked). `setCount(c => c + 1)`
says "add one to whatever it is by then". If you queue several changes, only the second style adds
up correctly.
:::

```jsx
function Counter() {
  const [count, setCount] = useState(0);

  function plusThreeBroken() {
    setCount(count + 1);   // setCount(0 + 1)
    setCount(count + 1);   // setCount(0 + 1)
    setCount(count + 1);   // setCount(0 + 1)
  }                        // → count becomes 1, not 3

  function plusThree() {
    setCount((c) => c + 1); // 0 → 1
    setCount((c) => c + 1); // 1 → 2
    setCount((c) => c + 1); // 2 → 3
  }                         // → count becomes 3

  return <button onClick={plusThree}>{count}</button>;
}
```

React puts every `setCount` call into a **queue**. During the next render it processes the queue
in order. A plain value replaces the state; an updater function receives the result of the
previous item in the queue.

```text
queue for plusThreeBroken:   [ 1, 1, 1 ]          → 1
queue for plusThree:         [ c=>c+1, c=>c+1, c=>c+1 ]  0→1→2→3
mixed: setCount(5); setCount(c => c + 1); setCount(42)
                             [ 5, c=>c+1, 42 ]    5→6→42  → 42
```

When should you use the updater form?

- When the next state depends on the previous one **and** you may queue more than one update.
- Inside effects, intervals, or callbacks that would otherwise capture a stale `count`.
- When you want to remove a state variable from an effect's dependency list.

```jsx
useEffect(() => {
  const id = setInterval(() => {
    setSeconds((s) => s + 1);  // ✅ no need to depend on `seconds`
  }, 1000);
  return () => clearInterval(id);
}, []);
```

:::tip Naming updater arguments
Use the first letter of the state (`c` for count, `t` for todos) or `prev`. Updater functions must
be **pure**: no side effects, no API calls. In StrictMode React calls them twice to check.
:::

## Batching

React 18+ **batches** all state updates that happen in the same event, timeout, promise or
native handler into a single re-render. This is called **automatic batching**.

```jsx
function Profile() {
  const [name, setName] = useState('');
  const [age, setAge] = useState(0);
  console.log('render');

  async function load() {
    const user = await fetchUser();
    setName(user.name);   // not rendered yet
    setAge(user.age);     // not rendered yet
  }                       // → ONE render after both updates

  return <button onClick={load}>Load</button>;
}
```

:::note History
Before React 18, updates were only batched inside React event handlers. Updates inside
`setTimeout`, promises and native listeners each caused their own render. Since React 18 with
`createRoot`, batching is automatic everywhere.
:::

If you truly need the DOM updated immediately (rare: for example to scroll to a newly added
item), use `flushSync` from `react-dom`:

```jsx
import { flushSync } from 'react-dom';

function addItem(item) {
  flushSync(() => {
    setItems((list) => [...list, item]);
  });                                          // DOM is updated here
  listRef.current.lastChild.scrollIntoView();  // safe to read the new node
}
```

## State is a snapshot

:::eli10 A photo, not a live video
Every render is a photo. Inside that photo, `count` has one fixed value. Calling `setCount` asks
React to take a **new** photo later. It does not change the photo you are standing in.
:::

```jsx
function Snapshot() {
  const [count, setCount] = useState(0);

  function handleClick() {
    setCount(count + 5);
    console.log(count);          // → 0  (still this render's value)
    setTimeout(() => {
      console.log(count);        // → 0  (closure captured this render)
    }, 2000);
  }

  return <button onClick={handleClick}>{count}</button>;
}
```

If you need the new value right away, compute it into a variable first:

```jsx
function handleClick() {
  const next = count + 5;
  setCount(next);
  analytics.track('count', next); // ✅ use `next`, not `count`
}
```

:::concept How a state update flows through React
1. `setCount(x)` creates an **update object** and appends it to the hook's queue (a circular
   linked list on the hook).
2. React marks the fiber (and its parents, up to the root) as having pending work and schedules a
   render with a **lane** (priority). A click gets a high-priority lane; a transition gets a
   lower one (Chapter 10).
3. On the next render, when your component calls `useState` again, the update dispatcher walks
   the queue, applies each update in order, and returns the final value.
4. React diffs the new JSX against the old and commits only the DOM changes.

Because the queue is processed during the *next* render, your current code never sees the new
value.
:::

## Objects and arrays: replace, never mutate

React compares the old and new state with `Object.is`. If you mutate an object and set the same
reference, React sees "same value" and may skip the render.

```jsx
const [user, setUser] = useState({ name: 'Ana', address: { city: 'Pune' } });

// ❌ mutation: same reference, React may not re-render, and old snapshots get changed too
user.name = 'Bea';
setUser(user);

// ✅ create a new object
setUser({ ...user, name: 'Bea' });

// ✅ nested: copy every level you change
setUser((u) => ({ ...u, address: { ...u.address, city: 'Delhi' } }));
```

Arrays have a cheat sheet:

| Goal      | Avoid (mutates)                  | Prefer (returns new array)               |
|-----------|----------------------------------|------------------------------------------|
| Add       | `push`, `unshift`                | `[...arr, x]`, `[x, ...arr]`             |
| Remove    | `splice`, `pop`, `shift`         | `arr.filter(i => i.id !== id)`           |
| Replace   | `arr[i] = x`, `splice`           | `arr.map(i => i.id === id ? x : i)` or `arr.with(i, x)` |
| Insert    | `splice`                         | `arr.toSpliced(i, 0, x)` or slice + spread |
| Sort      | `sort`, `reverse`                | `arr.toSorted()`, `arr.toReversed()`     |

```jsx
function TodoList() {
  const [todos, setTodos] = useState([{ id: 1, text: 'Learn hooks', done: false }]);

  const add = (text) =>
    setTodos((t) => [...t, { id: crypto.randomUUID(), text, done: false }]);

  const toggle = (id) =>
    setTodos((t) =>
      t.map((todo) => (todo.id === id ? { ...todo, done: !todo.done } : todo))
    );

  const remove = (id) => setTodos((t) => t.filter((todo) => todo.id !== id));

  return (
    <ul>
      {todos.map((todo) => (
        <li key={todo.id} onClick={() => toggle(todo.id)}>
          {todo.done ? '✔ ' : ''}{todo.text}
          <button onClick={(e) => { e.stopPropagation(); remove(todo.id); }}>x</button>
        </li>
      ))}
    </ul>
  );
}
```

:::tip Deeply nested state? Use Immer
Copying five levels by hand is error-prone. The `use-immer` package (Chapter 8) lets you write
`draft.address.city = 'Delhi'` and produces an immutable copy for you. Even better: keep state
flat and normalised so deep copies are rarely needed.
:::

### One object or several `useState` calls?

| Use several `useState`s when...        | Use one object (or `useReducer`) when...        |
|-----------------------------------------|------------------------------------------------|
| Values change independently             | Values always change together (x and y of a point) |
| Simple types (string, boolean, number)  | A form with many fields handled by one handler |
| You want minimal re-render reasoning    | Update logic is complex: move to `useReducer` |

Remember: unlike class `setState`, the hook setter **does not merge** objects. `setUser({ name })`
throws away `address`. Always spread the old object.

## The `Object.is` bail-out

If the new state is identical to the current state (compared with `Object.is`), React skips
re-rendering the children.

```jsx
const [count, setCount] = useState(0);
setCount(0);           // same value → bail out, no re-render of children

Object.is(NaN, NaN);   // → true  (unlike ===)
Object.is(0, -0);      // → false (unlike ===)
Object.is({}, {});     // → false (different objects)
```

:::concept Eager bail-out and "one extra render"
When the queue is empty, React can compute the new state **eagerly** at the moment you call
`setState` and skip scheduling a render entirely if it is equal. If the queue is not empty, React
has to render the component to find out the final value; if it turns out equal, React throws the
result away and **does not re-render the children**. So occasionally you will see your component
function run once even though the state did not change. That is expected; don't rely on render
counts for logic.
:::

## Resetting state with a `key`

React keeps state as long as the **same component type** renders at the **same position** in
the tree. Give the component a different `key` and React treats it as a brand-new component:
state is destroyed and recreated.

```jsx
function App() {
  const [userId, setUserId] = useState('u1');
  return (
    <>
      <UserPicker onPick={setUserId} />
      {/* new userId → new key → fresh ProfileEditor with empty draft */}
      <ProfileEditor key={userId} userId={userId} />
    </>
  );
}

function ProfileEditor({ userId }) {
  const [draft, setDraft] = useState('');   // resets automatically per user
  return <textarea value={draft} onChange={(e) => setDraft(e.target.value)} />;
}
```

This is the cleanest way to "reset a form when the selected item changes". It replaces a
fragile effect like `useEffect(() => setDraft(''), [userId])` which renders stale data first.

## Storing functions in state

Because `useState(fn)` and `setState(fn)` treat functions specially (lazy init and updater),
you must wrap a function you want to **store**:

```jsx
// ❌ React calls validateEmail as an initializer and stores its RESULT
const [validator, setValidator] = useState(validateEmail);

// ✅ store the function itself
const [validator, setValidator] = useState(() => validateEmail);
setValidator(() => validatePhone);  // ✅ updater returns the function
```

## Derived state: the classic anti-pattern

:::eli10 Don't write down what you can work out
If you know someone's birth year, you don't also keep a note of their age; you work it out when
needed. Keeping both means one day they'll disagree.
:::

```jsx
// ❌ fullName duplicates firstName + lastName and can get out of sync
const [firstName, setFirstName] = useState('');
const [lastName, setLastName] = useState('');
const [fullName, setFullName] = useState('');
useEffect(() => setFullName(`${firstName} ${lastName}`), [firstName, lastName]);

// ✅ compute during render
const fullName = `${firstName} ${lastName}`;
```

The effect version renders twice (once stale, once correct) and adds a bug surface. Rules:

- If you can compute it from props or other state, **don't put it in state**.
- If the computation is expensive, wrap it in `useMemo` (Chapter 9).
- Don't copy a prop into state (`useState(props.color)`) unless you deliberately want to
  ignore later changes. If so, name it `initialColor` to make that clear.

Store **ids**, not copies of objects:

```jsx
// ❌ selectedItem is a copy; editing items leaves it stale
const [selectedItem, setSelectedItem] = useState(items[0]);

// ✅ store the id, derive the object
const [selectedId, setSelectedId] = useState(items[0].id);
const selectedItem = items.find((i) => i.id === selectedId);
```

## Adjusting state when a prop changes (the "previous props" pattern)

Sometimes you really need to change *some* state when a prop changes, but resetting everything
with a `key` is too much. React supports setting state **during render** for the *same*
component, guarded by a comparison with a stored previous value:

```jsx
function List({ items }) {
  const [selection, setSelection] = useState(null);
  const [prevItems, setPrevItems] = useState(items);

  if (items !== prevItems) {      // prop changed since last render
    setPrevItems(items);
    setSelection(null);           // adjust state right away
  }

  return <ItemList items={items} selection={selection} onSelect={setSelection} />;
}
```

React sees the setState calls during render, throws away the JSX from this render, and
immediately re-renders the component **before** updating children or the DOM. So the user never
sees the stale selection (unlike the effect version, which paints once with stale data).

:::warning Rules for setting state during render
- Only update the state of the **component currently rendering**, never another component.
- Always guard with a condition, or you create an infinite loop
  (*"Too many re-renders"*).
- Prefer, in order: compute during render → reset with `key` → this pattern → an effect.
:::

## Common mistakes

:::warning useState pitfalls
1. **Expecting the new value right after `setState`.** State is a snapshot; read the value you
   passed in instead.
2. **`setCount(count + 1)` in loops or repeated calls.** Use `setCount(c => c + 1)`.
3. **Mutating objects/arrays** (`push`, `obj.x = 1`) then setting the same reference.
4. **Forgetting to spread** when updating one field of an object; the hook setter does not merge.
5. **Calling `setState` during render without a guard** → "Too many re-renders".
6. **`onClick={setCount(count + 1)}`** calls it during render. Use `onClick={() => setCount(count + 1)}`.
7. **Duplicating props or derived data in state** so it goes stale.
8. **Storing a function** without wrapping it in `() => fn`.
:::

## When to use, when not to

| Use `useState` for...                              | Don't use it for...                          |
|----------------------------------------------------|----------------------------------------------|
| Data that changes and must update the UI           | Values computable from props/state (derive)  |
| Form inputs, toggles, selected ids, UI flags       | Values that must not trigger a render (`useRef`) |
| Simple, independent pieces of local state          | Complex interdependent updates (`useReducer`) |
| State owned by one component (or lifted to a parent) | App-wide shared state (context / Redux)    |
| Server data in tiny apps                           | Server cache in real apps (TanStack Query)   |

## useState compared with similar hooks

| Hook          | Stores a value? | Re-renders on change? | Best for                       |
|---------------|-----------------|-----------------------|--------------------------------|
| `useState`    | Yes             | Yes                   | Simple local UI state          |
| `useReducer`  | Yes             | Yes                   | Many related updates, actions  |
| `useRef`      | Yes (`.current`)| **No**                | Timers, DOM nodes, mutable boxes |
| `useMemo`     | Yes (cached)    | n/a (recomputed from deps) | Derived expensive values  |
| `useSyncExternalStore` | No (reads external) | Yes, when store changes | External stores   |

:::concept useState is a tiny useReducer
Inside React, `useState` is implemented as `useReducer` with a built-in reducer:

```js
function basicStateReducer(state, action) {
  return typeof action === 'function' ? action(state) : action;
}
```

That explains both behaviours: a function is treated as an updater; anything else replaces the
state.
:::

## Practice

:::question Q1. What does this log after one click?
```jsx
const [n, setN] = useState(0);
function click() {
  setN(n + 1);
  setN(n + 1);
  console.log(n);
}
```
**Answer:** It logs `0`, and after the re-render `n` is `1`. Both calls queue `0 + 1`, and the
log reads the snapshot value of this render.
:::

:::question Q2. What is the final value after one click?
```jsx
setScore(10);
setScore((s) => s * 2);
setScore((s) => s + 1);
```
**Answer:** `21`. The queue is processed in order: replace with 10, then 10 × 2 = 20, then
20 + 1 = 21.
:::

:::question Q3. What is the difference between `useState(expensive())` and `useState(expensive)`?
**Answer:** The first calls `expensive()` on every render and throws the result away after the
first render. The second passes the function itself, so React calls it only once, on the first
render (lazy initialisation). In StrictMode development it may be called twice to detect
impurity.
:::

:::question Q4. Why doesn't this component re-render after clicking?
```jsx
const [list, setList] = useState([1, 2]);
const add = () => { list.push(3); setList(list); };
```
**Answer:** `list.push` mutates the existing array, then `setList` receives the **same
reference**. `Object.is(old, new)` is `true`, so React bails out. Use `setList([...list, 3])`
or `setList(l => [...l, 3])`.
:::

:::question Q5. How do you reset a component's entire state when a prop changes?
**Answer:** Render it with a `key` tied to that prop: `<Editor key={userId} />`. A different key
makes React unmount the old instance and mount a fresh one, so all its state (and its children's
state) starts over. This avoids a stale render that an effect-based reset would cause.
:::

:::question Q6. Why can you omit `setCount` from a `useEffect` dependency array?
**Answer:** React guarantees the setter function has a stable identity for the lifetime of the
component. It never changes, so including it is harmless but unnecessary; the linter knows this
and doesn't require it.
:::

:::question Q7. Is it okay to call `setState` during render?
**Answer:** Only for the component that is currently rendering, and only inside a condition that
eventually stops it (the "previous props" pattern). React discards the render output and
re-renders immediately. Calling another component's setter during render, or an unguarded
setter, is a bug ("Too many re-renders").
:::

:::exercise Build a multi-step counter with history and undo
Create a counter with `+1`, `+5` (which must add 5 using five queued updates), and **Undo**,
which goes back to the previous value. Store history in state.

**Solution**

```jsx
function HistoryCounter() {
  const [history, setHistory] = useState([0]);
  const value = history[history.length - 1];    // derived, not stored

  const add = (n) => setHistory((h) => [...h, h[h.length - 1] + n]);

  function addFive() {
    for (let i = 0; i < 5; i++) {
      setHistory((h) => [...h, h[h.length - 1] + 1]); // queued updaters
    }
  }

  const undo = () => setHistory((h) => (h.length > 1 ? h.slice(0, -1) : h));

  return (
    <div>
      <p>{value}</p>
      <button onClick={() => add(1)}>+1</button>
      <button onClick={addFive}>+5</button>
      <button onClick={undo} disabled={history.length === 1}>Undo</button>
    </div>
  );
}
```

`value` is derived from `history` instead of being separate state. Updater functions make five
queued additions work. Note: `+5` adds five history entries; undo steps back one at a time.
:::

:::exercise Immutable nested update
Given state `{ team: { name: 'Core', members: [{ id: 1, name: 'Ana', skills: ['js'] }] } }`,
write a `addSkill(memberId, skill)` function that adds a skill without mutation.

**Solution**

```jsx
const [org, setOrg] = useState({
  team: { name: 'Core', members: [{ id: 1, name: 'Ana', skills: ['js'] }] },
});

function addSkill(memberId, skill) {
  setOrg((o) => ({
    ...o,
    team: {
      ...o.team,
      members: o.team.members.map((m) =>
        m.id === memberId ? { ...m, skills: [...m.skills, skill] } : m
      ),
    },
  }));
}
```

Every level on the path to the change (`org`, `team`, `members`, the member, `skills`) is copied.
Untouched siblings keep their references, which lets memoised children skip rendering.
:::

:::exercise Selection that survives a list refresh
A `<ProductList products={products} />` keeps `selectedId` in state. When `products` changes,
the selection should be cleared **only** if the selected product no longer exists. Do it without
`useEffect`.

**Solution**

```jsx
function ProductList({ products }) {
  const [selectedId, setSelectedId] = useState(null);

  // derive: if the id is gone, treat as nothing selected
  const selected = products.find((p) => p.id === selectedId) ?? null;

  return (
    <ul>
      {products.map((p) => (
        <li
          key={p.id}
          aria-selected={p.id === selected?.id}
          onClick={() => setSelectedId(p.id)}
        >
          {p.name}
        </li>
      ))}
    </ul>
  );
}
```

No state needs adjusting at all: storing the id and deriving `selected` makes the "missing
product" case naturally fall back to `null`. Deriving beats syncing.
:::

:::remember
- `const [value, setValue] = useState(initial)`; the initial value is used once.
- Pass a function for expensive initial values: `useState(() => compute())`.
- Use updater functions `setX(prev => next)` when the next state depends on the previous one.
- Updates are batched; state is a snapshot for the current render.
- Never mutate: create new objects and arrays; the setter does not merge.
- React bails out when `Object.is(old, new)` is true.
- Reset a component with a `key`; derive values instead of syncing them with effects.
- Wrap functions you want to store: `useState(() => fn)`.
:::
