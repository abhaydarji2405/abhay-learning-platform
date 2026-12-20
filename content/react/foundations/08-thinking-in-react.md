# Thinking in React and Lifting State Up

:::goals
- Apply the five-step "Thinking in React" process to a real UI
- Break a mockup into a component hierarchy
- Build a static version first, then find the minimal state
- Stop storing values you can compute: derived values
- Lift state up to share it between siblings, with a single source of truth
- Understand controlled vs uncontrolled *components* (not just inputs)
- Know exactly when React preserves or resets state: tree position and keys
:::

## The Five Steps of Thinking in React

:::eli10 Building a LEGO set from a picture
When you get a picture of a LEGO spaceship, you do not start gluing random bricks. You
(1) look at the picture and spot the big parts: wings, cockpit, engines; (2) build a
model that looks right but does not move yet; (3) decide which parts need to move;
(4) decide where the motor goes so all moving parts can reach it; (5) connect the
buttons to the motor. Thinking in React is the same five steps.
:::

The React docs describe a process for turning a design into components:

1. **Break the UI into a component hierarchy.**
2. **Build a static version** (props only, no state).
3. **Find the minimal but complete representation of UI state.**
4. **Identify where your state should live.**
5. **Add inverse data flow** (children update parent state via callbacks).

We will apply each step to a worked example: a searchable product table.

### The design and the data

```text
┌──────────────────────────────────────────┐
│ [ Search...                     ]        │  ← SearchBar
│ [x] Only show products in stock          │
├──────────────────────────────────────────┤
│ Name              Price                  │  ← ProductTable
│ FRUITS                                   │  ← ProductCategoryRow
│ Apple             $1                     │  ← ProductRow
│ Dragonfruit       $1                     │
│ Passionfruit      $2   (red, out of stock)│
│ VEGETABLES                               │
│ Spinach           $2                     │
│ Pumpkin           $4   (red)             │
│ Peas              $1                     │
└──────────────────────────────────────────┘
```

```js
const PRODUCTS = [
  { category: "Fruits", price: "$1", stocked: true, name: "Apple" },
  { category: "Fruits", price: "$1", stocked: true, name: "Dragonfruit" },
  { category: "Fruits", price: "$2", stocked: false, name: "Passionfruit" },
  { category: "Vegetables", price: "$2", stocked: true, name: "Spinach" },
  { category: "Vegetables", price: "$4", stocked: false, name: "Pumpkin" },
  { category: "Vegetables", price: "$1", stocked: true, name: "Peas" },
];
```

## Step 1: Break the UI into a Component Hierarchy

Draw boxes around every part of the mockup and name them. Useful guides:

- **Single responsibility**: a component should ideally do one thing. If it grows,
  split it.
- **Match the data model**: UI often maps neatly to the JSON shape. Each component
  matches one piece of the data.
- **Design system names**: designers often already named layers in their tool.

```mermaid
flowchart TD
  A["FilterableProductTable"] --> B["SearchBar"]
  A --> C["ProductTable"]
  C --> D["ProductCategoryRow"]
  C --> E["ProductRow"]
```

| Component              | Responsibility                                  |
|------------------------|-------------------------------------------------|
| FilterableProductTable | The whole app; holds everything together        |
| SearchBar              | Receives user input                             |
| ProductTable           | Shows and filters the list based on input       |
| ProductCategoryRow     | Shows a heading for each category               |
| ProductRow             | Shows one product                               |

## Step 2: Build a Static Version

:::eli10 A cardboard model first
Architects build a cardboard model before the real building. It shows the shape but
nothing works: the doors do not open. A static version is your cardboard model: it
renders the data with props, and has no state and no interactivity yet.
:::

Build top-down (start at the root) for simple apps, or bottom-up (start at leaf
components, with tests) for bigger ones. **Do not use state yet**: state is for data
that changes over time, and a static version has none.

```jsx
function ProductCategoryRow({ category }) {
  return (
    <tr>
      <th colSpan={2}>{category}</th>
    </tr>
  );
}

function ProductRow({ product }) {
  const name = product.stocked ? (
    product.name
  ) : (
    <span style={{ color: "red" }}>{product.name}</span>
  );
  return (
    <tr>
      <td>{name}</td>
      <td>{product.price}</td>
    </tr>
  );
}

function ProductTable({ products }) {
  const rows = [];
  let lastCategory = null;

  products.forEach((product) => {
    if (product.category !== lastCategory) {
      rows.push(
        <ProductCategoryRow key={product.category} category={product.category} />,
      );
    }
    rows.push(<ProductRow key={product.name} product={product} />);
    lastCategory = product.category;
  });

  return (
    <table>
      <thead>
        <tr><th>Name</th><th>Price</th></tr>
      </thead>
      <tbody>{rows}</tbody>
    </table>
  );
}

function SearchBar() {
  return (
    <form>
      <input type="text" placeholder="Search..." />
      <label>
        <input type="checkbox" /> Only show products in stock
      </label>
    </form>
  );
}

function FilterableProductTable({ products }) {
  return (
    <div>
      <SearchBar />
      <ProductTable products={products} />
    </div>
  );
}

export default function App() {
  return <FilterableProductTable products={PRODUCTS} />;
}
```

Data flows one way: from `App` down to each row through props.

## Step 3: Find the Minimal but Complete State

:::eli10 Only write down what you cannot work out
In a test, you do not need to memorise "2 + 3 = 5" if you know how to add. You only
need to remember the numbers 2 and 3. State is the same: only store the things you
cannot work out from other things.
:::

The principle is **DRY (Don't Repeat Yourself)**. Find the absolute minimum state;
compute everything else on demand.

List every piece of data in the example:

1. The original list of products
2. The search text the user typed
3. The value of the checkbox
4. The filtered list of products

For each one, ask three questions:

| Question                                         | If yes → not state |
|--------------------------------------------------|--------------------|
| Does it stay unchanged over time?                | It is a constant   |
| Is it passed in from a parent via props?         | It is a prop       |
| Can you compute it from existing state or props? | It is derived      |

| Data                | Unchanged? | From props? | Computable? | State? |
|---------------------|------------|-------------|-------------|--------|
| Product list        | -          | Yes         | -           | No     |
| Search text         | No         | No          | No          | **Yes**|
| In-stock checkbox   | No         | No          | No          | **Yes**|
| Filtered list       | -          | -           | Yes         | No     |

Only **two** pieces of state: `filterText` and `inStockOnly`.

## Derived Values: Don't Store What You Can Compute

This is one of the most common mistakes in React codebases, even senior ones.

```jsx
// ❌ Redundant state that must be kept in sync by hand
function Cart({ items }) {
  const [total, setTotal] = useState(0);
  const [count, setCount] = useState(0);

  useEffect(() => {
    setTotal(items.reduce((s, i) => s + i.price * i.qty, 0));
    setCount(items.length);
  }, [items]);
  // Extra render on every change, and a moment where total is wrong
}

// ✅ Derived during render
function Cart({ items }) {
  const total = items.reduce((s, i) => s + i.price * i.qty, 0);
  const count = items.length;
  // Always correct, no effect, no extra render
}
```

More examples:

| Redundant state                              | Derive it instead                             |
|----------------------------------------------|-----------------------------------------------|
| `fullName` alongside `first` and `last`      | `` `${first} ${last}` ``                      |
| `isFormValid` alongside the form values      | `validate(values)` result                     |
| `selectedItem` (a copy of an object)         | Store `selectedId`; find the item             |
| `filteredTodos` alongside `todos` and filter | `todos.filter(...)`                           |
| `hasItems` alongside `items`                 | `items.length > 0`                            |

:::warning Duplicated objects get out of sync
```jsx
const [items, setItems] = useState(initialItems);
const [selectedItem, setSelectedItem] = useState(items[0]); // ❌ a copy
```
If the user edits `items[0].title`, `selectedItem` still holds the old object. Store
the **ID** and look it up:

```jsx
const [selectedId, setSelectedId] = useState(initialItems[0].id);
const selectedItem = items.find((i) => i.id === selectedId); // ✅ always fresh
```
:::

:::concept Why derived values are better
- **No synchronisation bugs**: one source of truth, nothing to forget to update.
- **No extra renders**: an effect that sets state after render causes a second render.
- **Simpler code**: no effects, no dependency arrays.
- **Performance is rarely an issue**: JavaScript can loop over thousands of items in
  a millisecond. If a computation is genuinely expensive, memoise it with `useMemo`
  (Volume 2) or let the React Compiler do it, but still derive it.
:::

:::tip Mirroring props in state
`const [color, setColor] = useState(props.color)` copies the prop only on the first
render. Later prop changes are ignored. Use the prop directly. If you truly want an
"initial value" that the component then owns, name the prop `initialColor` or
`defaultColor` to make the intent clear.
:::

## Step 4: Identify Where State Should Live

For each piece of state:

1. Find **every component that renders something based on it**.
2. Find their **closest common parent**.
3. Put the state there (or higher, or in a new component created just to hold it).

In our example:

- `ProductTable` needs both values to filter the list.
- `SearchBar` needs both values to display the input and checkbox.
- Their closest common parent is `FilterableProductTable`.

```jsx
function FilterableProductTable({ products }) {
  const [filterText, setFilterText] = useState("");
  const [inStockOnly, setInStockOnly] = useState(false);

  return (
    <div>
      <SearchBar filterText={filterText} inStockOnly={inStockOnly} />
      <ProductTable
        products={products}
        filterText={filterText}
        inStockOnly={inStockOnly}
      />
    </div>
  );
}
```

`ProductTable` now filters during render:

```jsx
function ProductTable({ products, filterText, inStockOnly }) {
  const rows = [];
  let lastCategory = null;
  const query = filterText.toLowerCase();

  products.forEach((product) => {
    if (!product.name.toLowerCase().includes(query)) return;
    if (inStockOnly && !product.stocked) return;
    if (product.category !== lastCategory) {
      rows.push(
        <ProductCategoryRow key={product.category} category={product.category} />,
      );
    }
    rows.push(<ProductRow key={product.name} product={product} />);
    lastCategory = product.category;
  });

  return (
    <table>
      <thead><tr><th>Name</th><th>Price</th></tr></thead>
      <tbody>{rows}</tbody>
    </table>
  );
}
```

## Step 5: Add Inverse Data Flow

Now the inputs show the state, but typing does nothing: they are controlled inputs with
no way to change the parent's state. The parent passes down the **setters** (or
handler functions), and the child calls them.

```jsx
function FilterableProductTable({ products }) {
  const [filterText, setFilterText] = useState("");
  const [inStockOnly, setInStockOnly] = useState(false);

  return (
    <div>
      <SearchBar
        filterText={filterText}
        inStockOnly={inStockOnly}
        onFilterTextChange={setFilterText}
        onInStockOnlyChange={setInStockOnly}
      />
      <ProductTable
        products={products}
        filterText={filterText}
        inStockOnly={inStockOnly}
      />
    </div>
  );
}

function SearchBar({
  filterText,
  inStockOnly,
  onFilterTextChange,
  onInStockOnlyChange,
}) {
  return (
    <form>
      <input
        type="text"
        value={filterText}
        placeholder="Search..."
        onChange={(e) => onFilterTextChange(e.target.value)}
      />
      <label>
        <input
          type="checkbox"
          checked={inStockOnly}
          onChange={(e) => onInStockOnlyChange(e.target.checked)}
        />{" "}
        Only show products in stock
      </label>
    </form>
  );
}
```

```mermaid
flowchart TD
  A["FilterableProductTable: filterText, inStockOnly"] -->|"values + onChange callbacks"| B["SearchBar"]
  A -->|"values"| C["ProductTable"]
  B -.->|"onFilterTextChange text"| A
  C --> D["ProductRow"]
```

The app is complete. Data flows down; events flow up; the state lives in exactly one
place.

## Lifting State Up

:::eli10 One remote for two TVs
Two kids each have a TV and a remote. They want both TVs to always show the same
channel. If each kid keeps their own remote, the TVs drift apart. So they give both
remotes to Mum (the parent). Mum holds the one remote, and both TVs follow it. That is
**lifting state up**.
:::

When two components need to change **together**, remove state from both, move it to
their closest common parent, and pass it down via props.

### Before: each panel owns its own state

```jsx
function Panel({ title, children }) {
  const [isActive, setIsActive] = useState(false);
  return (
    <section>
      <h3>{title}</h3>
      {isActive ? <p>{children}</p> : (
        <button onClick={() => setIsActive(true)}>Show</button>
      )}
    </section>
  );
}

export default function Accordion() {
  return (
    <>
      <Panel title="About">React is a UI library.</Panel>
      <Panel title="History">Open-sourced in 2013.</Panel>
    </>
  );
}
```

Both panels can be open at once. We want **only one open at a time**. Neither panel
can know about the other, so the state must move up.

### After: the parent owns "which one is active"

```jsx
import { useState } from "react";

function Panel({ title, children, isActive, onShow }) {
  return (
    <section>
      <h3>{title}</h3>
      {isActive ? <p>{children}</p> : <button onClick={onShow}>Show</button>}
    </section>
  );
}

export default function Accordion() {
  const [activeIndex, setActiveIndex] = useState(0);
  return (
    <>
      <Panel
        title="About"
        isActive={activeIndex === 0}
        onShow={() => setActiveIndex(0)}
      >
        React is a UI library.
      </Panel>
      <Panel
        title="History"
        isActive={activeIndex === 1}
        onShow={() => setActiveIndex(1)}
      >
        Open-sourced in 2013.
      </Panel>
    </>
  );
}
```

The three steps of lifting state:

1. **Remove** state from the child components.
2. **Pass** hardcoded data from the common parent (as props).
3. **Add** state to the common parent and pass it down with event handlers.

### Single source of truth

For each unique piece of state, pick **one** component that owns it. This principle is
called having a **single source of truth**. It does not mean all state lives in one
place; it means each piece has exactly one owner. Some state lives near the leaves (a
dropdown's open flag), some near the top (the current user). You will move state up
and down as the app evolves; that is normal.

:::tip Lift as little as possible, as low as possible
Put state in the **closest** common parent, not at the top of the app "just in case."
State that is too high causes more components to re-render and makes the code harder
to follow. When many distant components need the same state, reach for context or a
store (Volumes 2 and 4) instead of lifting to the root.
:::

## Controlled and Uncontrolled Components

:::eli10 Remote-control car vs wind-up car
A **remote-control car** goes exactly where the person holding the remote steers it.
A **wind-up car** goes off on its own after you let it go. Components can be either: a
controlled component is steered by its parent through props; an uncontrolled component
drives itself with its own state.
:::

In Chapter 7 you saw this for inputs. The same idea applies to **your own components**:

- **Uncontrolled component**: keeps important information in its own local state.
  The parent cannot change it. (The first `Panel`, with its own `isActive`.)
- **Controlled component**: the important information is driven by props. The parent
  fully decides its behaviour. (The second `Panel`, with `isActive` and `onShow`.)

| Aspect                       | Uncontrolled                 | Controlled                      |
|------------------------------|------------------------------|---------------------------------|
| Where the state lives        | Inside the component         | In the parent                   |
| Easy to use                  | Yes, little setup            | Parent must wire props          |
| Parent can coordinate it     | No                           | Yes                             |
| Example props                | `defaultOpen`                | `open`, `onOpenChange`          |

Many component libraries support **both** modes, following the same naming as native
inputs:

```jsx
function Disclosure({ open: openProp, defaultOpen = false, onOpenChange, children }) {
  const [openState, setOpenState] = useState(defaultOpen);
  const isControlled = openProp !== undefined;
  const open = isControlled ? openProp : openState;

  function toggle() {
    const next = !open;
    if (!isControlled) setOpenState(next);
    onOpenChange?.(next);
  }

  return (
    <div>
      <button aria-expanded={open} onClick={toggle}>Toggle</button>
      {open && <div>{children}</div>}
    </div>
  );
}

// Uncontrolled: <Disclosure defaultOpen>Hi</Disclosure>
// Controlled:   <Disclosure open={isOpen} onOpenChange={setIsOpen}>Hi</Disclosure>
```

:::concept Why design systems do this
A controlled-or-uncontrolled API gives users simplicity by default (`defaultOpen`) and
full power when needed (`open` + `onOpenChange`). Libraries such as Radix UI, React
Aria and MUI follow this pattern. The rule: a component must not switch between
controlled and uncontrolled during its lifetime, just like inputs.
:::

## Preserving and Resetting State

:::eli10 Seats in a cinema
React remembers state by **seat number**, not by who is sitting there. If the same
kind of component stays in the same seat, it keeps its popcorn (state). If the seat is
emptied, the popcorn is thrown away. If a different kind of component sits down, it
gets new popcorn.
:::

State is not stored "inside" the component function. React stores it in the **tree**,
tied to the component's **position**. The rules:

1. **Same component type at the same position → state is preserved.**
2. **Component removed, or a different type at that position → state is destroyed.**
3. **Different key → treated as a different component → state is reset.**

### Same position, same type: preserved

```jsx
import { useState } from "react";

function Counter({ color }) {
  const [score, setScore] = useState(0);
  return (
    <button style={{ color }} onClick={() => setScore((s) => s + 1)}>
      {score}
    </button>
  );
}

export default function App() {
  const [fancy, setFancy] = useState(false);
  return (
    <div>
      {fancy ? <Counter color="purple" /> : <Counter color="black" />}
      <label>
        <input type="checkbox" checked={fancy}
               onChange={(e) => setFancy(e.target.checked)} />
        Fancy
      </label>
    </div>
  );
}
```

Click the counter to 5, then tick "Fancy." The score **stays 5**. Both branches render
a `Counter` as the first child of the `div`, so from React's point of view it is the
same component in the same spot with a new `color` prop.

:::concept React sees the tree, not your JSX
React does not know you wrote two different `<Counter />` tags in a ternary. It only
sees the element tree your component returns: "first child of div is a Counter." The
position in the returned tree is what matters, not the position in your source code.
:::

### Different type at the same position: reset

```jsx
{isPaused ? <p>See you later!</p> : <Counter />}
```

Switching to `<p>` destroys the `Counter` and its state. Switching back creates a new
`Counter` starting at 0. The same happens if the **parent** type changes: going from
`<div><Counter /></div>` to `<section><Counter /></section>` resets the whole subtree.

### Resetting state at the same position

Sometimes you **want** a reset. A scoreboard for two players should not carry Taylor's
score over to Sarah. Two options:

```jsx
// Option 1: render them at different positions
{isPlayerA && <Counter person="Taylor" />}
{!isPlayerA && <Counter person="Sarah" />}

// Option 2 (preferred): give each a key
{isPlayerA ? (
  <Counter key="Taylor" person="Taylor" />
) : (
  <Counter key="Sarah" person="Sarah" />
)}
```

Option 1 works because the `&&` expressions occupy two separate slots in the
children array: the first slot holds `false` when it is empty, so positions never
collide.

Option 2 works because **keys are part of a component's identity**, not only in lists.

```mermaid
flowchart TD
  A["Is the element at this position the same type?"] -->|"no"| R["Destroy old, mount new: state reset"]
  A -->|"yes"| B["Is the key the same?"]
  B -->|"no"| R
  B -->|"yes"| P["Update props: state preserved"]
```

:::warning Preserved state can surprise you
A classic bug: an "edit profile" form shows user A. The user clicks user B, but the
form still shows A's half-typed values, because the form is the same component at the
same position and its state is preserved. Fix it with `key={user.id}` on the form.
:::

:::tip Keeping state for removed components
To keep state for a component that is not visible (for example, chat drafts for
contacts you switched away from), either render all of them and hide the inactive ones
with CSS or `<Activity mode="hidden">` (React 19.2), or **lift the state up** (store
drafts by contact ID in the parent) or persist it (for example in `localStorage`).
:::

## Practice

:::question Q1. List the five steps of Thinking in React.
**Answer:** (1) Break the UI into a component hierarchy. (2) Build a static version
with props only. (3) Find the minimal complete set of state. (4) Decide which component
owns each piece of state (closest common parent). (5) Add inverse data flow: pass
callbacks so children can update the owner's state.
:::

:::question Q2. How do you decide if a piece of data should be state?
**Answer:** It is **not** state if it stays the same over time, if it comes from props,
or if it can be computed from existing state or props. What remains (values that change
because of user interaction or time and cannot be computed) is state.
:::

:::question Q3. Why is it a bug to store `filteredList` in state next to `list` and `query`?
**Answer:** It duplicates information. Every change to `list` or `query` must also
update `filteredList`, usually with an effect that causes an extra render and a moment
where the UI shows stale data. Computing it during render is always correct.
:::

:::question Q4. What does lifting state up mean, and when do you do it?
**Answer:** Moving state from child components into their closest common parent and
passing it back down as props, with callbacks to change it. You do it when two or more
components need to read or change the same data and stay in sync.
:::

:::question Q5. In what situation does React keep a component's state when the JSX changes?
**Answer:** When a component of the same type, with the same key (or no key), is
rendered at the same position in the tree. React updates its props and keeps its
state, even if you wrote it as a different JSX tag in a ternary.
:::

:::question Q6. What will the counter show after toggling?
```jsx
{show ? <div><Counter /></div> : <section><Counter /></section>}
```
The counter was at 3 before toggling.

**Answer:** 0. The parent element type changed from `div` to `section`, so React
destroys that whole subtree, including the `Counter` and its state, and mounts a new one.
:::

:::question Q7. What is the difference between a controlled and an uncontrolled component?
**Answer:** A controlled component's key information comes from props (the parent owns
the state and passes value + change callback). An uncontrolled component keeps that
information in its own state; the parent can at most set an initial value
(`defaultX`). Controlled is more flexible; uncontrolled is simpler to use.
:::

:::exercise Synced temperature inputs
Build two inputs, Celsius and Fahrenheit. Typing in either updates the other. Store
the minimal state.

**Solution**

```jsx
import { useState } from "react";

const toC = (f) => ((f - 32) * 5) / 9;
const toF = (c) => (c * 9) / 5 + 32;
const fmt = (n) => (Number.isFinite(n) ? String(Math.round(n * 100) / 100) : "");

function TempInput({ label, value, onChange }) {
  return (
    <label>
      {label}: <input value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

export default function Converter() {
  const [temp, setTemp] = useState({ scale: "c", value: "" });

  const num = parseFloat(temp.value);
  const celsius = temp.scale === "c" ? temp.value : fmt(toC(num));
  const fahrenheit = temp.scale === "f" ? temp.value : fmt(toF(num));

  return (
    <>
      <TempInput label="Celsius" value={celsius}
                 onChange={(v) => setTemp({ scale: "c", value: v })} />
      <TempInput label="Fahrenheit" value={fahrenheit}
                 onChange={(v) => setTemp({ scale: "f", value: v })} />
    </>
  );
}
```

Why it works: the state is only "what the user typed, and in which scale." The other
field is derived. Both `TempInput`s are controlled components; the state is lifted to
their common parent.
:::

:::exercise Refactor redundant state
Remove all redundant state from this component.

```jsx
function Team({ members }) {
  const [list, setList] = useState(members);
  const [selected, setSelected] = useState(members[0]);
  const [count, setCount] = useState(members.length);
  const [query, setQuery] = useState("");
  const [visible, setVisible] = useState(members);
  // ...effects that keep count and visible in sync...
}
```

**Solution**

```jsx
function Team({ members }) {
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState(members[0]?.id ?? null);

  const visible = members.filter((m) =>
    m.name.toLowerCase().includes(query.toLowerCase()),
  );
  const count = members.length;
  const selected = members.find((m) => m.id === selectedId) ?? null;

  return (
    <div>
      <input value={query} onChange={(e) => setQuery(e.target.value)} />
      <p>{visible.length} of {count}</p>
      <ul>
        {visible.map((m) => (
          <li key={m.id}>
            <button onClick={() => setSelectedId(m.id)}>{m.name}</button>
          </li>
        ))}
      </ul>
      {selected && <p>Selected: {selected.name}</p>}
    </div>
  );
}
```

Why it works: `list` mirrored a prop (use the prop), `count` and `visible` are
computable, and `selected` was a duplicated object, replaced by an ID. Only `query` and
`selectedId` are true state.
:::

:::exercise Reset a form when switching records
`EditContact` keeps the half-typed name when the user picks a different contact. Fix
it without using an effect.

```jsx
function EditContact({ contact, onSave }) {
  const [name, setName] = useState(contact.name);
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSave({ ...contact, name }); }}>
      <input value={name} onChange={(e) => setName(e.target.value)} />
      <button>Save</button>
    </form>
  );
}

// Parent: <EditContact contact={selectedContact} onSave={save} />
```

**Solution**

```jsx
// Parent
<EditContact
  key={selectedContact.id}
  contact={selectedContact}
  onSave={save}
/>
```

Why it works: `useState(contact.name)` only reads the prop on mount. A new key for each
contact makes React mount a fresh `EditContact`, so the initial state is read again
from the new contact.
:::

:::remember
- Thinking in React: hierarchy → static version → minimal state → state owner →
  inverse data flow.
- State is only what changes over time and cannot be computed or received as props.
- Derive values during render; store IDs, not copies of objects; do not mirror props.
- Lift shared state to the closest common parent; pass values down and callbacks up.
- Each piece of state has exactly one owner: a single source of truth.
- Controlled components are driven by props; uncontrolled ones own their state.
  Many components support both (`open` vs `defaultOpen`).
- React keeps state for the same type at the same position; different type, removal
  or a new key resets it.
:::
