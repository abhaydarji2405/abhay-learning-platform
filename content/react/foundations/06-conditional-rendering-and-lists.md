# Conditional Rendering and Lists

:::goals
- Show or hide UI with `if`, early returns, ternaries and `&&`
- Avoid the classic `0 &&` bug and other falsy-value traps
- Return `null` to render nothing, and know what that does (and does not) do
- Render lists from arrays with `map`
- Understand keys: what they are, why React needs them, and why index keys break
- Choose stable IDs, and use keys deliberately to reset component state
- Filter and sort lists without mutating state
:::

## Conditional Rendering

:::eli10 A light switch
Conditional rendering is a light switch for parts of your page. If the user is logged
in, switch on the "Welcome back" sign; if not, switch on the "Sign in" button. React
just checks the switch each time it draws the screen.
:::

Because JSX is just JavaScript, you use normal JavaScript to decide what to show. There
is no special `v-if` or `*ngIf`.

### 1. if statements and early returns

Use `if` **outside** the JSX when whole branches differ.

```jsx
function Greeting({ user }) {
  if (!user) {
    return <button>Sign in</button>;
  }
  return <h2>Welcome back, {user.name}!</h2>;
}
```

**Early returns** are great for loading, error and empty states. They keep the "happy
path" at the bottom, un-nested.

```jsx
function OrderList({ status, orders, error }) {
  if (status === "loading") return <Spinner />;
  if (status === "error") return <ErrorMessage error={error} />;
  if (orders.length === 0) return <EmptyState text="No orders yet" />;

  return (
    <ul>
      {orders.map((o) => <li key={o.id}>{o.title}</li>)}
    </ul>
  );
}
```

:::warning Early returns must come after all hooks
Hooks must run in the same order every render. An early return *before* a hook means
that hook is sometimes skipped:

```jsx
function Profile({ user }) {
  if (!user) return null;               // ❌ returns before useState sometimes
  const [tab, setTab] = useState("posts");
  // ...
}
```
Call all hooks first, then return early.
:::

### 2. Assigning JSX to a variable

When only part of the markup changes, store it in a variable.

```jsx
function Item({ name, isPacked }) {
  let content = name;
  if (isPacked) {
    content = <del>{name} ✔</del>;
  }
  return <li className="item">{content}</li>;
}
```

### 3. The ternary operator `? :`

Use a ternary **inside** JSX to choose between two options.

```jsx
function Item({ name, isPacked }) {
  return (
    <li className={isPacked ? "item packed" : "item"}>
      {isPacked ? <del>{name}</del> : name}
    </li>
  );
}
```

:::tip Do not nest ternaries deeply
`a ? x : b ? y : c ? z : w` is hard to read. Use early returns, a variable with
`if/else`, or a lookup object instead:

```jsx
const STATUS_BADGE = {
  active: <Badge color="green">Active</Badge>,
  paused: <Badge color="amber">Paused</Badge>,
  closed: <Badge color="gray">Closed</Badge>,
};

function StatusCell({ status }) {
  return STATUS_BADGE[status] ?? <Badge>Unknown</Badge>;
}
```
:::

### 4. Logical AND `&&`

Use `&&` to render something **or nothing**.

```jsx
function Inbox({ unread }) {
  return (
    <div>
      <h1>Inbox</h1>
      {unread.length > 0 && <p>You have {unread.length} unread messages.</p>}
    </div>
  );
}
```

`a && b` returns `a` if `a` is falsy, otherwise `b`. When the left side is `false`,
React renders nothing because `false` is ignored.

## The `0 &&` Bug

:::eli10 The sneaky zero
Imagine a sign that says "if you have cookies, show the cookie jar." When you have
zero cookies, instead of showing nothing, a big "0" appears on the wall. That is
because React draws numbers, even zero, and `0 && anything` gives back `0`.
:::

```jsx
function Cart({ items }) {
  return (
    <div>
      {items.length && <p>{items.length} items in your cart</p>}
    </div>
  );
}
// With items = [] the page shows: 0
```

Why? `items.length` is `0`. `0 && <p>…</p>` evaluates to `0`. React ignores `false`,
`null`, `undefined` and `true`, but **renders numbers**, so a stray `0` appears. (In
React Native, this can even crash with "Text strings must be rendered within a
`<Text>` component.")

Fixes: make the left side a real boolean.

```jsx
{items.length > 0 && <p>{items.length} items</p>}   // ✅ comparison
{!!items.length && <p>{items.length} items</p>}     // ✅ double negation
{Boolean(items.length) && <p>…</p>}                 // ✅ explicit
{items.length ? <p>{items.length} items</p> : null} // ✅ ternary
```

| Left side value    | `value && <X />` renders |
|--------------------|--------------------------|
| `true`             | `<X />`                  |
| `false`            | nothing                  |
| `null`/`undefined` | nothing                  |
| `""` (empty string)| nothing (empty text)     |
| `0`                | **"0"**                  |
| `NaN`              | **"NaN"**                |
| `5`, `"hi"`, `[]`  | `<X />`                  |

:::tip Lint for it
Some teams enable a lint rule (for example `react/jsx-no-leaked-render` from
`eslint-plugin-react`) that flags non-boolean values on the left of `&&` in JSX.
:::

## Rendering Nothing with null

A component can return `null` to render nothing:

```jsx
function Warning({ message }) {
  if (!message) return null;
  return <div className="warning">{message}</div>;
}
```

:::concept Returning null is not unmounting the parent's decision
When `Warning` returns `null`, the component is still **mounted**: its state is kept,
its effects still run, and it re-renders when its props change. It just has no DOM
output. If you want to fully remove the component (and reset its state), the *parent*
should not render it: `{message && <Warning message={message} />}`. Choosing between
these matters for state, effects and performance.
:::

### Hiding vs not rendering

| Approach                              | DOM exists? | State kept? | Effects run? |
|---------------------------------------|-------------|-------------|--------------|
| `{show && <Panel />}`                 | No          | No (reset)  | No           |
| `<Panel />` returning `null`          | No          | Yes         | Yes          |
| `<Panel hidden={!show} />` / CSS      | Yes         | Yes         | Yes          |
| `<Activity mode="hidden">` (19.2)     | Yes, hidden | Yes         | Effects paused |

:::note Activity in React 19.2
React 19.2 added `<Activity mode="visible" | "hidden">`. It hides its children while
keeping their state and DOM, unmounts their effects while hidden, and renders updates
at low priority. It is ideal for tabs or screens the user is likely to return to.
Volume 3 covers it in depth.
:::

## Rendering Lists with map

:::eli10 A stamp machine
You have a list of names on paper and a stamp that prints a name badge. `map` is a
machine that takes each name, stamps a badge, and gives you back a pile of badges.
React then lays out the pile on the screen.
:::

```jsx
const people = [
  { id: "p1", name: "Asha", role: "Engineer" },
  { id: "p2", name: "Ben", role: "Designer" },
  { id: "p3", name: "Chen", role: "Engineer" },
];

export default function Team() {
  return (
    <ul>
      {people.map((person) => (
        <li key={person.id}>
          <b>{person.name}</b>: {person.role}
        </li>
      ))}
    </ul>
  );
}
```

`map` returns an array of elements; React renders arrays as siblings.

:::warning Arrow function body: parentheses vs braces
```jsx
people.map((p) => <li key={p.id}>{p.name}</li>);        // ✅ implicit return
people.map((p) => { <li key={p.id}>{p.name}</li>; });  // ❌ returns undefined
people.map((p) => { return <li key={p.id}>{p.name}</li>; }); // ✅ explicit return
```
With `{ }` after the arrow you must write `return`. This bug silently renders nothing.
:::

### Extracting a list item component

```jsx
function PersonRow({ person }) {
  return (
    <li>
      <b>{person.name}</b>: {person.role}
    </li>
  );
}

function Team({ people }) {
  return (
    <ul>
      {people.map((person) => (
        <PersonRow key={person.id} person={person} />
      ))}
    </ul>
  );
}
```

:::warning The key goes on the element inside map, not inside the child
The `key` belongs on the outermost element returned from `map` (here, `<PersonRow>`),
not on the `<li>` inside `PersonRow`. Also, `key` is **not passed as a prop**:
`PersonRow` cannot read `props.key`. If the child needs the ID, pass it separately:
`<PersonRow key={p.id} id={p.id} />`.
:::

## Keys: What They Are and Why React Needs Them

:::eli10 Name tags at a party
Imagine five kids at a party, and the teacher remembers them only by where they sit:
"seat 1, seat 2, seat 3." If two kids swap seats, the teacher gives the wrong presents.
If every kid wears a **name tag**, the teacher always knows who is who, no matter
where they sit. Keys are name tags for list items.
:::

When a list changes (items added, removed, reordered), React must match each new
element with the old one, so it can **keep** the right DOM node and state, **move** it,
or **destroy** it. A **key** is a string or number that uniquely identifies an item
among its siblings.

```mermaid
flowchart LR
  A["Old list keys: a, b, c"] --> B["Reconciler compares by key"]
  C["New list keys: c, a, b"] --> B
  B --> D["Same keys: keep and move DOM"]
  B --> E["New key: create"]
  B --> F["Missing key: destroy"]
```

Without keys (or with unstable ones), React matches by **position**: the first new item
is treated as the first old item, and so on. That is fine for static lists, but wrong
when the order or contents change.

### Rules of keys

1. **Unique among siblings.** Two lists can reuse the same keys; siblings cannot.
2. **Stable.** The same item must get the same key on every render.
3. **Not generated during render.** `key={Math.random()}` or `key={crypto.randomUUID()}`
   inside `map` creates a new key every render, so React destroys and recreates every
   item every time (slow, and state and focus are lost).

## Why Index Keys Break

Using the array index as a key (`key={index}`) is what React does by default when you
give no key (with a console warning). It works **only** if the list never reorders,
never has items inserted or removed in the middle, and items have no state.

Here is a demo that shows the bug. Each row has an uncontrolled text input (its value
lives in the DOM, which is a form of local state).

```jsx
import { useState } from "react";

export default function IndexKeyBug() {
  const [items, setItems] = useState([
    { id: "a", label: "Apple" },
    { id: "b", label: "Banana" },
  ]);

  function addToTop() {
    setItems((prev) => [{ id: crypto.randomUUID(), label: "Cherry" }, ...prev]);
  }

  return (
    <>
      <button onClick={addToTop}>Add Cherry to top</button>
      <h3>Index keys (broken)</h3>
      {items.map((item, index) => (
        <div key={index}>
          {item.label}: <input placeholder="note" />
        </div>
      ))}
      <h3>ID keys (correct)</h3>
      {items.map((item) => (
        <div key={item.id}>
          {item.label}: <input placeholder="note" />
        </div>
      ))}
    </>
  );
}
```

Steps:

1. Type "red" in the Apple input and "yellow" in the Banana input in **both** lists.
2. Click "Add Cherry to top."

```text
Index keys (broken)          ID keys (correct)
Cherry: [red     ]           Cherry: [        ]
Apple:  [yellow  ]           Apple:  [red     ]
Banana: [        ]           Banana: [yellow  ]
```

With index keys, React thinks: "key 0 still exists (it was Apple, now its label is
Cherry), key 1 still exists, and key 2 is new." So it **reuses** the first DOM input
for Cherry. The typed text stays at position 0 and now looks like it belongs to Cherry.
With ID keys, React knows "a" and "b" just moved down, and "new-id" is new.

:::concept What exactly goes wrong
Keys tell React **identity**. With index keys, identity equals position. When you
insert at the top, every item's identity shifts by one. React updates each existing
node's *props* (labels change), but **state that is not driven by props** (DOM input
values, `useState` inside rows, focus, scroll position, animations, uncontrolled
form fields) stays with the *position*, not the item. You also lose performance: React
updates every row instead of inserting one.
:::

### Good sources of keys

| Data source                    | Key to use                                     |
|--------------------------------|------------------------------------------------|
| Database / API records         | The record's `id`                              |
| Items created in the browser   | `crypto.randomUUID()` **when created**, stored in the item |
| Static list that never changes | Index is acceptable                            |
| Unique strings (tags, slugs)   | The string itself                              |
| Composite uniqueness           | Combine: `` `${userId}-${date}` ``             |

```jsx
// ✅ Generate the ID once, when the item is created
function addTodo(text) {
  setTodos((prev) => [...prev, { id: crypto.randomUUID(), text, done: false }]);
}
```

:::warning Duplicate keys
If two siblings share a key, React warns ("Encountered two children with the same
key") and the behaviour is undefined: items may be duplicated or dropped during
updates. This often happens when data from an API contains duplicates, or when you use
a non-unique field like `name` as a key.
:::

## Keys to Reset State

:::eli10 A new name tag means a new person
If you change a kid's name tag, the teacher thinks a new kid arrived and the old one
left. Anything the teacher remembered about the old kid is forgotten. You can use this
on purpose: change the key, and React gives you a brand-new component with fresh state.
:::

Keys are not only for lists. On **any** element, changing the key tells React "this is
a different component now": it unmounts the old one (dropping its state) and mounts a
new one.

```jsx
import { useState } from "react";

function ChatInput({ contact }) {
  const [draft, setDraft] = useState("");
  return (
    <textarea
      value={draft}
      placeholder={`Message ${contact.name}`}
      onChange={(e) => setDraft(e.target.value)}
    />
  );
}

export default function Messenger({ contacts }) {
  const [selected, setSelected] = useState(contacts[0]);
  return (
    <div>
      {contacts.map((c) => (
        <button key={c.id} onClick={() => setSelected(c)}>{c.name}</button>
      ))}
      {/* Without key, the draft typed to Asha would still be there for Ben */}
      <ChatInput key={selected.id} contact={selected} />
    </div>
  );
}
```

This is the recommended way to "reset all state when a prop changes" instead of writing
an effect that clears state (Chapter 8 and Volume 2 explain why).

## Filtering and Sorting Lists

:::eli10 A sieve and a line-up
`filter` is a sieve: shake the list and only the items you want stay. `sort` is asking
everyone to line up by height. In React you never shake or rearrange the original list
in place; you make a new list for the screen.
:::

The key insight: **do not store the filtered or sorted list in state**. Store the
original list and the filter/sort settings, then compute the visible list during
render.

```jsx
import { useState } from "react";

const PRODUCTS = [
  { id: 1, name: "Keyboard", category: "tech", price: 49 },
  { id: 2, name: "Mug", category: "home", price: 12 },
  { id: 3, name: "Monitor", category: "tech", price: 199 },
  { id: 4, name: "Lamp", category: "home", price: 35 },
];

export default function ProductList() {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [sortBy, setSortBy] = useState("name");

  // Derived during render — never out of sync
  const visible = PRODUCTS
    .filter((p) => category === "all" || p.category === category)
    .filter((p) => p.name.toLowerCase().includes(query.toLowerCase()))
    .toSorted((a, b) =>
      sortBy === "price" ? a.price - b.price : a.name.localeCompare(b.name),
    );

  return (
    <div>
      <input
        placeholder="Search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <select value={category} onChange={(e) => setCategory(e.target.value)}>
        <option value="all">All</option>
        <option value="tech">Tech</option>
        <option value="home">Home</option>
      </select>
      <select value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
        <option value="name">Name</option>
        <option value="price">Price</option>
      </select>

      {visible.length === 0 ? (
        <p>No products match.</p>
      ) : (
        <ul>
          {visible.map((p) => (
            <li key={p.id}>{p.name} ({p.category}) — ${p.price}</li>
          ))}
        </ul>
      )}
      <p>{visible.length} of {PRODUCTS.length} shown</p>
    </div>
  );
}
```

:::warning sort() mutates
`Array.prototype.sort` sorts **in place** and returns the same array. Calling
`items.sort()` on a state or props array mutates it. Use `toSorted()` (ES2023) or copy
first: `[...items].sort()`. The same applies to `reverse()` → `toReversed()`.
:::

:::tip Expensive filtering?
Filtering a few hundred items on every keystroke is instant. If profiling shows it is
slow (thousands of items, heavy computations), wrap the computation in `useMemo` or let
the React Compiler memoise it, and consider `useDeferredValue` to keep typing smooth.
Both are covered in Volume 2. Do not add them by default.
:::

### Grouping lists

```jsx
function GroupedTeam({ people }) {
  const groups = Object.groupBy(people, (p) => p.role); // ES2024
  return (
    <>
      {Object.entries(groups).map(([role, members]) => (
        <section key={role}>
          <h3>{role}</h3>
          <ul>
            {members.map((m) => <li key={m.id}>{m.name}</li>)}
          </ul>
        </section>
      ))}
    </>
  );
}
```

## Practice

:::question Q1. What does `{count && <Badge count={count} />}` render when count is 0?
**Answer:** The text "0". `0 && x` evaluates to `0`, and React renders numbers. Use
`count > 0 && ...` or a ternary.
:::

:::question Q2. What is the difference between returning null from a child and not rendering it in the parent?
**Answer:** If the child returns `null`, it stays mounted: its state and effects
remain active, and it still re-renders. If the parent does not render it at all, React
unmounts it, runs effect cleanups, and its state is lost; next time it mounts fresh.
:::

:::question Q3. What is a key, and what must be true about it?
**Answer:** A key is a string or number that identifies an element among its siblings,
so React can match items between renders. It must be unique among siblings and stable
across renders (the same item always gets the same key), and should not be generated
during render.
:::

:::question Q4. When is using the index as a key acceptable?
**Answer:** When the list is static: items are never reordered, inserted or removed
(except possibly at the end), and the items have no local state or uncontrolled inputs.
For example, a fixed list of footer links.
:::

:::question Q5. Can a child component read props.key?
**Answer:** No. `key` (like `ref` in older React) is consumed by React and not passed
into props. If the child needs the ID, pass it under a different prop name.
:::

:::question Q6. How do you reset a form's state when the selected user changes?
**Answer:** Render the form with `key={user.id}`. When the key changes, React unmounts
the old form and mounts a new one with fresh state. This is simpler and more correct
than an effect that resets each state variable.
:::

:::question Q7. What does this render?
```jsx
const list = ["a", "b"];
<ul>{list.map((x) => { <li key={x}>{x}</li>; })}</ul>
```
**Answer:** An empty `<ul>`. The arrow function uses a block body `{ }` without
`return`, so `map` returns `[undefined, undefined]`, which renders nothing.
:::

:::exercise Status badge without nested ternaries
Write `OrderStatus` that shows: "Pending" (grey) for `pending`, "Shipped" (blue) for
`shipped`, "Delivered" (green) for `delivered`, "Cancelled" (red, with a reason) for
`cancelled`, and "Unknown" otherwise.

**Solution**

```jsx
const CONFIG = {
  pending: { label: "Pending", color: "gray" },
  shipped: { label: "Shipped", color: "blue" },
  delivered: { label: "Delivered", color: "green" },
  cancelled: { label: "Cancelled", color: "red" },
};

export function OrderStatus({ status, reason }) {
  const config = CONFIG[status] ?? { label: "Unknown", color: "black" };
  return (
    <span style={{ color: config.color }}>
      {config.label}
      {status === "cancelled" && reason ? `: ${reason}` : null}
    </span>
  );
}
```

Why it works: a lookup object replaces a chain of ternaries; `??` handles unknown
statuses; the reason uses a boolean condition so no stray values render.
:::

:::exercise Searchable, sortable contact list
Given `contacts = [{ id, name, email, favorite }]`, render a list with a search box
(matches name or email), a "favourites only" checkbox, and favourites always shown
first, then alphabetical. Do not mutate the input.

**Solution**

```jsx
import { useState } from "react";

export default function Contacts({ contacts }) {
  const [query, setQuery] = useState("");
  const [favOnly, setFavOnly] = useState(false);

  const q = query.trim().toLowerCase();
  const visible = contacts
    .filter((c) => !favOnly || c.favorite)
    .filter(
      (c) =>
        c.name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q),
    )
    .toSorted(
      (a, b) =>
        Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name),
    );

  return (
    <div>
      <input value={query} onChange={(e) => setQuery(e.target.value)} />
      <label>
        <input
          type="checkbox"
          checked={favOnly}
          onChange={(e) => setFavOnly(e.target.checked)}
        />
        Favourites only
      </label>
      <ul>
        {visible.map((c) => (
          <li key={c.id}>
            {c.favorite && "★ "}
            {c.name} &lt;{c.email}&gt;
          </li>
        ))}
      </ul>
    </div>
  );
}
```

Why it works: only the inputs (query, checkbox) are state; the visible list is derived.
The sort compares favourites first (`true` → 1) and falls back to name with `||`
because a `0` difference is falsy.
:::

:::exercise Fix the list
Find and fix three bugs in this component.

```jsx
function TagList({ tags }) {
  return (
    <div>
      {tags.length && <h4>Tags</h4>}
      {tags.sort().map((tag) => {
        <span key={Math.random()}>{tag}</span>;
      })}
    </div>
  );
}
```

**Solution**

```jsx
function TagList({ tags }) {
  return (
    <div>
      {tags.length > 0 && <h4>Tags</h4>}
      {tags.toSorted().map((tag) => (
        <span key={tag}>{tag}</span>
      ))}
    </div>
  );
}
```

Why it works: (1) `tags.length &&` rendered "0" for empty arrays; (2) `sort()` mutated
the `tags` prop; (3) the block-bodied arrow returned `undefined`, and the random key
would have recreated every span each render. Tags are unique strings, so the tag itself
is a stable key.
:::

:::remember
- Use `if`/early returns for whole branches, ternaries for either/or, `&&` for
  something-or-nothing.
- Never put a number on the left of `&&`: `0` and `NaN` render. Use `> 0` or `!!`.
- Returning `null` hides output but keeps the component mounted; not rendering unmounts.
- Render lists with `map`; put `key` on the outermost element returned from `map`.
- Keys give items identity: unique among siblings, stable, never random per render.
- Index keys break state and inputs when items are inserted, removed or reordered.
- Changing a key on purpose resets a component's state.
- Derive filtered/sorted lists during render; use `toSorted`, never `sort` on state.
:::
