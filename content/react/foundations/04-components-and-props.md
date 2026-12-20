# Components and Props

:::goals
- Write function components and follow React's naming and file conventions
- Pass data with props, destructure them and give them default values
- Use the special `children` prop to build wrapper components
- Pass functions as props so children can talk to parents
- Understand why props are read-only and why components must be pure
- Prefer composition over inheritance and understand one-way data flow
- Type props with JSDoc or TypeScript, and recognise prop drilling
:::

## Function Components

:::eli10 A cookie cutter
A component is a cookie cutter. You design the shape once (a star), and then you can
stamp out as many star cookies as you like. Props are the toppings: same star shape,
but one gets chocolate chips and another gets sprinkles.
:::

A **component** is a JavaScript function that returns JSX (or `null`). That is all.

```jsx
function Welcome() {
  return <h1>Welcome to the team!</h1>;
}

// Arrow functions work the same way
const Goodbye = () => <p>See you tomorrow.</p>;

export default function App() {
  return (
    <>
      <Welcome />
      <Goodbye />
    </>
  );
}
```

A component can return:

- JSX (one root element or a Fragment)
- A string or number (rendered as text)
- `null`, `undefined` or `false` (renders nothing)
- An array of elements (with keys)

### Naming and file conventions

| Convention                                   | Example                           |
|----------------------------------------------|-----------------------------------|
| Components use **PascalCase**                | `UserCard`, `TodoList`            |
| One main component per file, file named same | `UserCard.jsx` exports `UserCard` |
| Hooks start with `use`                       | `useCart`, `useDebounce`          |
| Event handler props start with `on`          | `onSelect`, `onClose`             |
| Handler functions start with `handle`        | `handleSelect`, `handleClose`     |
| Boolean props read like questions            | `isOpen`, `hasError`, `disabled`  |

:::warning Never define a component inside another component
```jsx
function Parent() {
  // ❌ A brand-new Child function is created on every render
  function Child() {
    return <input />;
  }
  return <Child />;
}
```
Because `Child` is a new function each time `Parent` renders, React sees a *different
component type* and throws away the old one, including its state and DOM (an input
loses focus and its text). Always define components at the top level of the module.
:::

### Exporting and importing

```jsx
// Button.jsx
export default function Button() { /* ... */ }   // default export
export function IconButton() { /* ... */ }        // named export

// App.jsx
import Button, { IconButton } from "./Button.jsx";
```

:::tip Prefer named exports in larger codebases
Named exports keep names consistent across imports (you cannot accidentally rename
`Button` to `Btn`), work better with auto-import and refactoring tools, and make barrel
files (`index.js`) simpler. Default exports are still common for route modules and
lazy-loaded pages because `React.lazy` expects a default export.
:::

## Props: Passing Data In

:::eli10 Ordering at a café
When you order a sandwich, you tell the cook: "brown bread, cheese, no onions." The
cook uses the same recipe for everyone but follows *your* instructions. Props are your
instructions to a component.
:::

**Props** (short for "properties") are the inputs of a component. You pass them like
HTML attributes, and React collects them into a single object that becomes the
function's **first argument**.

```jsx
function Greeting(props) {
  return <h1>Hello, {props.name}! You have {props.count} messages.</h1>;
}

export default function App() {
  return (
    <>
      <Greeting name="Asha" count={3} />
      <Greeting name="Ben" count={0} />
    </>
  );
}
```

```text
Hello, Asha! You have 3 messages.
Hello, Ben! You have 0 messages.
```

Props can be **any** JavaScript value:

```jsx
<Profile
  name="Asha"                         // string
  age={29}                            // number
  isAdmin={true}                      // boolean (or just: isAdmin)
  tags={["react", "css"]}             // array
  address={{ city: "Pune" }}          // object
  onSave={() => console.log("save")}  // function
  avatar={<img src="/a.png" alt="" />} // JSX element
/>
```

:::concept Props are just a function argument
React calls your component like `Greeting({ name: "Asha", count: 3 })`. There is no
magic binding. This is why everything you know about JavaScript functions applies:
destructuring, default parameters, rest parameters, closures. When the parent renders
again with new values, React calls `Greeting` again with a new props object.
:::

## Destructuring and Default Values

Destructuring in the parameter list is the most common style. It documents which props
a component expects, right at the top.

```jsx
function Avatar({ src, alt, size = 48, rounded = true }) {
  return (
    <img
      src={src}
      alt={alt}
      width={size}
      height={size}
      style={{ borderRadius: rounded ? "50%" : 4 }}
    />
  );
}

<Avatar src="/asha.png" alt="Asha" />            // size 48, rounded
<Avatar src="/ben.png" alt="Ben" size={96} />    // size 96
<Avatar src="/x.png" alt="X" size={undefined} /> // size 48 (undefined → default)
<Avatar src="/x.png" alt="X" size={null} />      // size null (NOT the default!)
```

:::warning Defaults apply only to undefined
JavaScript default parameters kick in only when the value is `undefined`. Passing
`null`, `0`, `""` or `false` keeps that value. If an API returns `null` for "missing,"
convert it: `size={data.size ?? undefined}` or handle `null` inside the component.
:::

:::note defaultProps is gone for function components
Older code used `Avatar.defaultProps = { size: 48 }`. React 19 removed `defaultProps`
support for function components (it still works for class components). Use default
parameter values instead. Similarly, `propTypes` checks were removed in React 19 and
are silently ignored; use TypeScript for prop checking.
:::

### Rest props

Collect "everything else" and pass it along:

```jsx
function Card({ title, children, ...rest }) {
  // rest might contain className, id, data-*, aria-*, onClick...
  return (
    <section className="card" {...rest}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}
```

## The children Prop

:::eli10 A gift box
A gift box does not care what is inside. It just wraps whatever you put in it with nice
paper and a bow. A component that uses `children` is a gift box: you put any JSX
between its opening and closing tags, and it wraps it.
:::

Whatever you put **between** a component's tags arrives as `props.children`.

```jsx
function Panel({ title, children }) {
  return (
    <div className="panel">
      <h2 className="panel-title">{title}</h2>
      <div className="panel-body">{children}</div>
    </div>
  );
}

export default function App() {
  return (
    <Panel title="Account">
      <p>Signed in as asha@example.com</p>
      <button>Sign out</button>
    </Panel>
  );
}
```

`children` can be a string, one element, an array of elements, a function, or nothing.
Treat it as an **opaque** value: render it with `{children}` and avoid inspecting it.

### Multiple "slots"

When a component needs several holes, pass JSX through named props:

```jsx
function Layout({ header, sidebar, children }) {
  return (
    <div className="layout">
      <header>{header}</header>
      <aside>{sidebar}</aside>
      <main>{children}</main>
    </div>
  );
}

<Layout header={<NavBar />} sidebar={<Filters />}>
  <ProductGrid />
</Layout>
```

:::concept Why children-based composition helps performance
When a parent component re-renders because of its own state, elements passed in as
`children` were created by the *grandparent*, so they are the same objects as before.
React sees identical element references and can skip re-rendering them. This
"lift content up" pattern is a simple performance tool that needs no memoisation.
Volume 3 covers this in detail.
:::

:::note The Children API is legacy
React has a `Children` utility (`Children.map`, `Children.count`, `Children.only`) and
`cloneElement` for inspecting and modifying children. They still work but react.dev
lists them as legacy because they make code fragile. Prefer explicit props, render
props or context instead.
:::

## Passing Functions as Props

:::eli10 A walkie-talkie
Props normally flow down, like a parent handing a note to a child. But what if the
child needs to tell the parent something? The parent gives the child a walkie-talkie
(a function). When something happens, the child presses the button (calls the
function), and the parent hears it.
:::

Data flows **down** through props. Events flow **up** through callback functions that
the parent passes down.

```jsx
import { useState } from "react";

function LikeButton({ liked, onToggle }) {
  return (
    <button onClick={onToggle} aria-pressed={liked}>
      {liked ? "♥ Liked" : "♡ Like"}
    </button>
  );
}

export default function Post() {
  const [liked, setLiked] = useState(false);

  function handleToggle() {
    setLiked((prev) => !prev);
  }

  return (
    <article>
      <p>React 19.2 is out!</p>
      <LikeButton liked={liked} onToggle={handleToggle} />
    </article>
  );
}
```

The child does not know *what* happens when it is clicked. It only reports the event.
That keeps `LikeButton` reusable: one parent may save to a server, another may just
update local state.

Callbacks can send data back up:

```jsx
function ColorPicker({ colors, onPick }) {
  return (
    <div>
      {colors.map((c) => (
        <button key={c} onClick={() => onPick(c)} style={{ background: c }}>
          {c}
        </button>
      ))}
    </div>
  );
}

// Parent: <ColorPicker colors={["red", "teal"]} onPick={(c) => setTheme(c)} />
```

:::warning Pass the function, do not call it
```jsx
<button onClick={handleClick}>OK</button>     // ✅ passes the function
<button onClick={handleClick()}>OK</button>   // ❌ calls it during render
<button onClick={() => remove(id)}>X</button> // ✅ wraps a call with arguments
```
`onClick={handleClick()}` runs `handleClick` while rendering and passes its *return
value* as the handler. If it sets state, you get an infinite render loop.
:::

## Props Are Read-Only

:::eli10 A borrowed library book
Props are like a book borrowed from the library. You can read it as much as you like,
but you must not scribble in it. If you want a different book, you ask the library
(the parent) to give you a new one.
:::

A component must **never** change its own props.

```jsx
function Price({ product }) {
  product.price = product.price * 0.9; // ❌ mutating props
  return <p>{product.price}</p>;
}

function PriceFixed({ product }) {
  const discounted = product.price * 0.9; // ✅ compute a new value
  return <p>{discounted}</p>;
}
```

Why? The props object belongs to the parent. If the child mutates it:

- The parent's data changes behind its back, creating confusing bugs.
- React cannot tell that anything changed, so the UI may not update.
- Rendering stops being predictable (render twice, get a different result).

If a value needs to change over time, it should be **state** owned by some component,
and the owner passes down both the value and a function to change it.

## Pure Components: Same Inputs, Same JSX

:::eli10 A calculator
A calculator always says `2 + 2 = 4`. It never says 5 on Tuesdays, and pressing `=`
does not secretly change the numbers in your notebook. React components should behave
like calculators: same props and state in, same JSX out, and no secret changes outside.
:::

React's most important rule: **rendering must be pure**. A pure function:

1. **Minds its own business.** It does not change variables or objects that existed
   before it was called.
2. **Same inputs → same output.** Given the same props, state and context, it returns
   the same JSX.

```jsx
// ❌ Impure: changes a variable outside the component during render
let guestCount = 0;

function Cup() {
  guestCount = guestCount + 1;
  return <h2>Tea cup for guest #{guestCount}</h2>;
}

export function TeaSetBroken() {
  return (<><Cup /><Cup /><Cup /></>);
}
// In StrictMode this shows #2, #4, #6 — React rendered each twice.
```

```jsx
// ✅ Pure: the output depends only on props
function Cup({ guest }) {
  return <h2>Tea cup for guest #{guest}</h2>;
}

export function TeaSet() {
  return (<><Cup guest={1} /><Cup guest={2} /><Cup guest={3} /></>);
}
```

**Local mutation is fine.** Creating and changing a new array *during* render is pure,
because nobody else can see it yet:

```jsx
function TeaGathering() {
  const cups = [];                       // created during this render
  for (let i = 1; i <= 3; i++) {
    cups.push(<Cup key={i} guest={i} />); // mutating our own local array: OK
  }
  return cups;
}
```

### Where side effects belong

Side effects (network calls, timers, changing the DOM, logging analytics, writing to
`localStorage`) are needed in real apps, just not *during render*. They belong:

1. **In event handlers** (first choice): `onClick`, `onSubmit`. Handlers do not run
   during render, so they do not need to be pure.
2. **In effects** (`useEffect`) when the side effect must happen *because the component
   is on screen*, not because of a specific event. Effects run after render.

:::concept Why React needs purity
React may call your component more than once per update, in a different order, or
throw away a render without committing it (concurrent rendering, transitions, Suspense,
StrictMode, the React Compiler's memoisation). All of these optimisations are safe
*only* if rendering is pure. Purity is what lets React pause, restart and reuse work.
:::

## Composition over Inheritance

:::eli10 Building with blocks, not family trees
In some languages you make a "SpecialButton" by saying "it is a child of Button, but
with changes" (inheritance). In React you make it by putting blocks together: a
SpecialButton *contains* a Button and adds an icon (composition). It is like
building with LEGO instead of drawing a family tree.
:::

React has no component inheritance for UI. The official docs say they have found no
use cases where component inheritance hierarchies are recommended. You build
specialised components by **composing** general ones.

```jsx
// General component
function Dialog({ title, children, footer }) {
  return (
    <div role="dialog" aria-labelledby="dialog-title" className="dialog">
      <h2 id="dialog-title">{title}</h2>
      <div>{children}</div>
      <footer>{footer}</footer>
    </div>
  );
}

// Specialised by composition
function ConfirmDialog({ message, onConfirm, onCancel }) {
  return (
    <Dialog
      title="Are you sure?"
      footer={
        <>
          <button onClick={onCancel}>Cancel</button>
          <button onClick={onConfirm}>Yes, continue</button>
        </>
      }
    >
      <p>{message}</p>
    </Dialog>
  );
}
```

| Need                                   | Composition technique                        |
|----------------------------------------|----------------------------------------------|
| Wrap arbitrary content                 | `children`                                   |
| Several holes                          | Named JSX props (slots)                      |
| Specialise a general component         | Wrap it and pre-fill props                   |
| Share logic, not UI                    | Custom hooks (Volume 2)                      |
| Share data deep in the tree            | Context (Volume 2)                           |
| Let the parent decide what to render   | Render props / functions as children         |

## One-Way Data Flow

:::eli10 A waterfall
Water in a waterfall only flows down. Data in React flows the same way: from parent to
child through props. If a child wants something changed upstream, it cannot push water
back up the waterfall. It calls a function the parent gave it, and the parent changes
the data at the top. Then the new water flows down again.
:::

```mermaid
flowchart TD
  A["App: owns state cartItems"] -->|"props: count"| B["Header"]
  A -->|"props: items, onRemove"| C["CartList"]
  C -->|"props: item, onRemove"| D["CartItem"]
  D -.->|"calls onRemove id"| A
```

- **State** lives in one component (the owner).
- It flows **down** as props.
- Changes are requested **up** by calling callbacks.
- The owner updates the state, React re-renders, and new props flow down.

:::concept One-way vs two-way binding
Frameworks like AngularJS (v1) popularised two-way binding: the input and the model
update each other automatically. It is convenient for small forms but makes large apps
hard to reason about, because any component can change shared data from anywhere.
React's one-way flow is more explicit: to know why data changed, you look for who
called the setter. This explicitness is also what Redux builds on (Volume 4).
:::

## Typing Props

Types catch mistakes like a missing prop or a typo before you run the code.

### With JSDoc (plain JavaScript)

```jsx
/**
 * @param {{
 *   name: string,
 *   count?: number,
 *   onSelect?: (name: string) => void
 * }} props
 */
export function UserBadge({ name, count = 0, onSelect }) {
  return <button onClick={() => onSelect?.(name)}>{name} ({count})</button>;
}
```

Editors such as VS Code read JSDoc and show hints and warnings (enable `checkJs` for
full checking).

### With TypeScript

```tsx
import type { ReactNode } from "react";

type ButtonProps = {
  variant?: "primary" | "secondary";
  disabled?: boolean;
  onClick?: () => void;
  children: ReactNode;
};

export function Button({
  variant = "primary",
  disabled = false,
  onClick,
  children,
}: ButtonProps) {
  return (
    <button className={`btn btn-${variant}`} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}
```

To accept all native button attributes as well, extend the built-in type:

```tsx
import type { ComponentProps } from "react";

type IconButtonProps = ComponentProps<"button"> & { icon: string };

export function IconButton({ icon, children, ...rest }: IconButtonProps) {
  return (
    <button {...rest}>
      <span aria-hidden="true">{icon}</span> {children}
    </button>
  );
}
```

:::tip ReactNode vs ReactElement vs JSX.Element
Use `ReactNode` for `children` and slot props: it accepts strings, numbers, elements,
arrays, `null` and more. `ReactElement` (and `JSX.Element`) means "exactly one React
element" and rejects strings. Avoid `React.FC` for typing components; a typed props
parameter is simpler and clearer.
:::

## A Preview of Prop Drilling

:::eli10 Passing a message along a line of people
Grandma wants to give a note to her great-grandchild at the end of a long line. She
hands it to her son, who hands it to his daughter, who hands it to the baby. The middle
people do not read the note; they just pass it on. That is prop drilling.
:::

**Prop drilling** is passing props through components that do not use them, only to get
data to a deeply nested child.

```jsx
function App() {
  const user = { name: "Asha", theme: "dark" };
  return <Dashboard user={user} />;
}
function Dashboard({ user }) {
  return <Sidebar user={user} />;        // does not use user
}
function Sidebar({ user }) {
  return <UserMenu user={user} />;       // does not use user
}
function UserMenu({ user }) {
  return <span>Hi, {user.name}</span>;   // finally uses it
}
```

A little drilling is fine, and explicit. It becomes painful when many layers forward
many props. Solutions, in the order you should consider them:

1. **Composition**: pass the finished `<UserMenu user={user} />` as `children` or a slot
   so the middle layers do not need to know about `user`.
2. **Context** (`createContext` + `useContext`): broadcast a value to any descendant
   (Volume 2).
3. **A state library** (Redux Toolkit, Zustand) for app-wide state (Volume 4).

```jsx
// Composition fix: middle layers just render children
function App() {
  const user = { name: "Asha" };
  return (
    <Dashboard>
      <Sidebar>
        <UserMenu user={user} />
      </Sidebar>
    </Dashboard>
  );
}
function Dashboard({ children }) { return <div className="dash">{children}</div>; }
function Sidebar({ children }) { return <aside>{children}</aside>; }
```

## Practice

:::question Q1. What exactly are props, technically?
**Answer:** A single plain object that React passes as the first argument to your
component function. JSX attributes become its keys, and nested JSX becomes
`props.children`. It is read-only from the child's point of view.
:::

:::question Q2. Why can't a child component modify its props?
**Answer:** Props are owned by the parent. Mutating them changes the parent's data
silently, React will not know to re-render, and rendering stops being pure and
predictable. To change data, the owner keeps it in state and passes down a callback.
:::

:::question Q3. What does "pure component" mean in React's rules?
**Answer:** During render, the component does not change anything that existed before
the render (no mutating props, globals, or external objects; no side effects), and it
returns the same JSX for the same props, state and context. Side effects go in event
handlers or effects.
:::

:::question Q4. What will this print, and why?
```jsx
function Label({ text = "Default" }) {
  return <span>{text}</span>;
}
// <Label text={null} />  and  <Label />
```
**Answer:** `<Label text={null} />` renders an empty span, because defaults only apply
to `undefined`. `<Label />` renders "Default". `null` renders nothing as a child.
:::

:::question Q5. Why should you not declare a component inside another component?
**Answer:** The inner function is recreated on every render, so React sees a new
component type each time. It unmounts the old subtree and mounts a new one, losing all
state and DOM (inputs lose focus and text) and wasting work.
:::

:::question Q6. How does a child send data to its parent?
**Answer:** The parent passes a function as a prop (for example `onSelect`). The child
calls it with the data (`onSelect(item)`). The parent's function usually updates
state, which re-renders the parent and flows new props down.
:::

:::question Q7. Why does React prefer composition over inheritance?
**Answer:** Composition with props, `children` and slots covers every UI reuse case in
a flexible, explicit way. Inheritance creates tight coupling between base and derived
components and fragile hierarchies. For shared non-UI logic, React uses custom hooks.
:::

:::exercise Build a reusable Alert component
Create an `Alert` component with props `type` (`"info"`, `"success"`, `"error"`, default
`"info"`), an optional `title`, `children` for the message, and an optional `onClose`.
Show a close button only when `onClose` is provided.

**Solution**

```jsx
const ICONS = { info: "ℹ", success: "✔", error: "✖" };

export function Alert({ type = "info", title, children, onClose }) {
  return (
    <div role="alert" className={`alert alert-${type}`}>
      <span aria-hidden="true">{ICONS[type]}</span>
      <div>
        {title && <strong>{title}</strong>}
        <div>{children}</div>
      </div>
      {onClose && (
        <button aria-label="Close" onClick={onClose}>×</button>
      )}
    </div>
  );
}

// Usage
<Alert type="success" title="Saved" onClose={() => setShow(false)}>
  Your profile was updated.
</Alert>
```

Why it works: `type` has a default, `title` and `onClose` are optional and rendered
conditionally, and `children` makes the message fully flexible (text, links, lists).
:::

:::exercise Fix the impure component
This component shows a different total each time it renders in StrictMode. Find the
bug and fix it.

```jsx
const cart = [{ price: 10 }, { price: 20 }];

function CartTotal({ taxRate }) {
  cart.push({ price: 5 }); // "add shipping"
  const total = cart.reduce((sum, i) => sum + i.price, 0);
  return <p>Total: {total * (1 + taxRate)}</p>;
}
```

**Solution**

```jsx
const cart = [{ price: 10 }, { price: 20 }];
const SHIPPING = 5;

function CartTotal({ items = cart, taxRate }) {
  const subtotal = items.reduce((sum, i) => sum + i.price, 0);
  const total = (subtotal + SHIPPING) * (1 + taxRate);
  return <p>Total: {total.toFixed(2)}</p>;
}
```

Why it works: the original mutated a module-level array during render, so every render
(including StrictMode's extra one) added another shipping item. The fix computes a new
value without touching anything outside the function.
:::

:::exercise Remove prop drilling with composition
`theme` is drilled through `Page` and `Toolbar`, which do not use it. Refactor so only
`App` and `ThemeButton` know about it, without using context.

```jsx
function App() {
  const theme = "dark";
  return <Page theme={theme} />;
}
function Page({ theme }) { return <main><Toolbar theme={theme} /></main>; }
function Toolbar({ theme }) { return <nav><ThemeButton theme={theme} /></nav>; }
function ThemeButton({ theme }) { return <button className={theme}>Go</button>; }
```

**Solution**

```jsx
function App() {
  const theme = "dark";
  return (
    <Page>
      <Toolbar>
        <ThemeButton theme={theme} />
      </Toolbar>
    </Page>
  );
}
function Page({ children }) { return <main>{children}</main>; }
function Toolbar({ children }) { return <nav>{children}</nav>; }
function ThemeButton({ theme }) { return <button className={theme}>Go</button>; }
```

Why it works: `App` builds the finished `ThemeButton` element and passes it down as
`children`. `Page` and `Toolbar` become generic layout components that render whatever
they are given.
:::

:::remember
- A component is a PascalCase function that returns JSX; define it at module top level.
- Props are one read-only object passed as the first argument; destructure them.
- Default values apply only when a prop is `undefined`. `defaultProps` and `propTypes`
  are gone for function components in React 19.
- `children` is whatever you put between tags; use named props for multiple slots.
- Data flows down via props; events flow up via callback props (`onX` / `handleX`).
- Rendering must be pure: no mutation of outside values, same inputs → same JSX.
- Compose components instead of inheriting from them.
- Prop drilling is fixed first by composition, then by context or a state library.
:::
