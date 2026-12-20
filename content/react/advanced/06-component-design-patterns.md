# Component Design Patterns

:::goals
- Separate data from display with the container/presentational idea
- Write and judge higher-order components (`withAuth`, `withLogger`) and render props
- Replace both with custom hooks, the modern default
- Build compound components (Tabs, Accordion) that share state through context
- Make components controlled, uncontrolled, or both ("controllable")
- Give users control with the state reducer pattern and prop getters
- Understand headless components, slots, the polymorphic `as` prop and providers
- Choose the right pattern for a problem
:::

## Why patterns matter

:::eli10 LEGO instructions
LEGO bricks can build anything, but some ways of connecting them are much sturdier than
others. Patterns are tried-and-tested ways of connecting React pieces so they are easy
to reuse, change and test.
:::

Every pattern in this chapter answers one question: **how do I share logic or structure
between components without copying code and without making them rigid?** Patterns come
and go with React's features. Hooks (2019) replaced most HOCs and render props, but you
will still meet both in older code and in libraries, so you must understand them.

## Container / presentational

:::eli10 Chef and waiter
The chef (container) gets ingredients and cooks. The waiter (presentational) only
carries plates and makes them look nice. The waiter doesn't care where the food came
from.
:::

- **Presentational** components receive data via props and render UI. No fetching, no
  global state. Easy to test and preview in Storybook.
- **Container** components fetch data, hold state, and pass it down.

```jsx
// Presentational
export function UserList({ users, onSelect }) {
  return (
    <ul>
      {users.map(u => (
        <li key={u.id}>
          <button onClick={() => onSelect(u.id)}>{u.name}</button>
        </li>
      ))}
    </ul>
  );
}

// Container
export function UserListContainer() {
  const { data: users = [] } = useQuery({ queryKey: ["users"], queryFn: fetchUsers });
  const navigate = useNavigate();
  return <UserList users={users} onSelect={id => navigate(`/users/${id}`)} />;
}
```

:::note Still useful, but not a strict rule
Dan Abramov, who popularized the split, later said he no longer recommends enforcing it
everywhere, because hooks let any component get data cleanly. Keep the **idea**: make
leaf UI components pure and data-free where it helps reuse and testing. With React
Server Components (Chapter 11), the "container" is often a server component that fetches
and passes data to client components.
:::

## Higher-order components (HOCs)

:::eli10 A phone case
A phone case wraps your phone and adds features (a stand, a card holder) without
changing the phone. A HOC wraps a component and adds features without changing it.
:::

A HOC is a **function that takes a component and returns a new component** with extra
behaviour.

```jsx
// withLogger: logs mount and unmount
export function withLogger(WrappedComponent) {
  const name = WrappedComponent.displayName || WrappedComponent.name || "Component";

  function WithLogger(props) {
    useEffect(() => {
      console.log(`${name} mounted`);
      return () => console.log(`${name} unmounted`);
    }, []);
    return <WrappedComponent {...props} />;
  }

  WithLogger.displayName = `withLogger(${name})`;
  return WithLogger;
}
```

```jsx
// withAuth: only render when logged in, otherwise redirect
export function withAuth(WrappedComponent, { role } = {}) {
  function WithAuth(props) {
    const { user, isLoading } = useAuth();
    if (isLoading) return <Spinner />;
    if (!user) return <Navigate to="/login" replace />;
    if (role && !user.roles.includes(role)) return <Forbidden />;
    return <WrappedComponent {...props} user={user} />;
  }
  const name = WrappedComponent.displayName || WrappedComponent.name;
  WithAuth.displayName = `withAuth(${name})`;
  return WithAuth;
}

const AdminPage = withAuth(AdminDashboard, { role: "admin" });
```

:::warning HOC pitfalls
- **Never create a HOC inside render.** `const Safe = withAuth(Page)` inside a component
  creates a new component type every render: state is lost and everything remounts.
  Always apply HOCs at module level.
- **Prop name collisions.** Two HOCs that both inject `user` or `data` silently
  overwrite each other.
- **Wrapper hell.** `withRouter(withTheme(withAuth(withLogger(Page))))` makes DevTools
  deep and props hard to trace ("where does `theme` come from?").
- **Static methods are lost.** Static properties on the wrapped component are not
  copied (libraries used `hoist-non-react-statics`).
- **Refs.** Before React 19, refs didn't pass through without `forwardRef`. In React 19
  `ref` is a regular prop and passes through `{...props}`.
- Always set a `displayName` for debugging.
:::

HOCs are still fine for **cross-cutting wrappers that decide whether/what to render**
(auth gates, error boundaries via `withErrorBoundary`, feature flags) and in codebases
using class components.

## Render props

:::eli10 A fill-in-the-blank card
A render prop component says: "I'll do the hard work of figuring things out. You tell
me what to draw with the results." It hands you the results and you fill in the picture.
:::

A component with a render prop takes a **function** that returns JSX and calls it with
its internal state.

```jsx
function MouseTracker({ render }) {
  const [pos, setPos] = useState({ x: 0, y: 0 });
  return (
    <div
      style={{ height: 200 }}
      onPointerMove={e => setPos({ x: e.clientX, y: e.clientY })}
    >
      {render(pos)}
    </div>
  );
}

<MouseTracker render={({ x, y }) => <p>Pointer at {x}, {y}</p>} />;
```

Often `children` is used as the function ("function as child"):

```jsx
<MouseTracker>{({ x, y }) => <Crosshair x={x} y={y} />}</MouseTracker>
```

Libraries still use render props when the caller must control **rendering inside** the
component's own markup, for example Formik's `<Field>`, React Router's `<Await>`,
TanStack Virtual list rows, or `fallbackRender` in `react-error-boundary`.

:::warning Render prop drawbacks
- Nesting several of them creates a "pyramid" of callbacks.
- The inline function is new every render, which defeats `memo` on the component.
- Logic can only be used inside JSX, not in other hooks or plain code.
:::

## Custom hooks: the modern replacement

:::eli10 A recipe card instead of a chef
A HOC hires a chef who cooks inside a box. A custom hook is just the recipe card: any
component can read it and cook the dish itself, in its own kitchen.
:::

Custom hooks share **stateful logic** without changing the component tree. Volume 2
teaches how to write them; here is the comparison:

```jsx
// The same logic as MouseTracker, as a hook
function usePointerPosition(ref) {
  const [pos, setPos] = useState({ x: 0, y: 0 });
  useEffect(() => {
    const el = ref.current;
    const onMove = e => setPos({ x: e.clientX, y: e.clientY });
    el.addEventListener("pointermove", onMove);
    return () => el.removeEventListener("pointermove", onMove);
  }, [ref]);
  return pos;
}

function Canvas() {
  const ref = useRef(null);
  const { x, y } = usePointerPosition(ref);
  const { user } = useAuth(); // combining logic is trivial
  return <div ref={ref}>Hi {user.name}, pointer at {x},{y}</div>;
}
```

| | HOC | Render props | Custom hook |
|---|---|---|---|
| Adds wrapper components | Yes | Yes | No |
| Clear where values come from | No | Yes | Yes |
| Name collisions | Possible | No | No (you name the variables) |
| Combine several | Nesting | Nesting | Just call them |
| Can decide whether to render | Yes | Yes | No (the component decides) |

Rule: **reach for a custom hook first**. Use a HOC or a component only when you need to
wrap or replace rendering.

## Compound components

:::eli10 A board game box
A board game comes with a board, pieces and dice. Each piece is separate, but they only
make sense together, and they share the same game. Compound components are pieces like
`<Tabs.List>` and `<Tabs.Panel>` that share hidden state through their parent box.
:::

Instead of one component with a huge config prop:

```jsx
<Tabs tabs={[{ label: "A", content: <A /> }, { label: "B", content: <B /> }]}
      tabClassName="..." renderLabel={...} />
```

...give users **pieces** they can arrange freely, sharing state via context:

```jsx
import { createContext, use, useId, useState } from "react";

const TabsContext = createContext(null);

function useTabs() {
  const ctx = use(TabsContext);
  if (!ctx) throw new Error("Tabs.* components must be inside <Tabs>");
  return ctx;
}

export function Tabs({ defaultValue, children }) {
  const [value, setValue] = useState(defaultValue);
  const baseId = useId();
  return (
    <TabsContext value={{ value, setValue, baseId }}>
      <div className="tabs">{children}</div>
    </TabsContext>
  );
}

function List({ children }) {
  return <div role="tablist">{children}</div>;
}

function Tab({ value, children }) {
  const { value: selected, setValue, baseId } = useTabs();
  const isSelected = selected === value;
  return (
    <button
      role="tab"
      id={`${baseId}-tab-${value}`}
      aria-selected={isSelected}
      aria-controls={`${baseId}-panel-${value}`}
      tabIndex={isSelected ? 0 : -1}
      onClick={() => setValue(value)}
    >
      {children}
    </button>
  );
}

function Panel({ value, children }) {
  const { value: selected, baseId } = useTabs();
  if (selected !== value) return null;
  return (
    <div
      role="tabpanel"
      id={`${baseId}-panel-${value}`}
      aria-labelledby={`${baseId}-tab-${value}`}
    >
      {children}
    </div>
  );
}

Tabs.List = List;
Tabs.Tab = Tab;
Tabs.Panel = Panel;
```

```jsx
<Tabs defaultValue="profile">
  <Tabs.List>
    <Tabs.Tab value="profile">Profile</Tabs.Tab>
    <Tabs.Tab value="billing">Billing</Tabs.Tab>
  </Tabs.List>
  <p className="hint">Anything can go between the pieces.</p>
  <Tabs.Panel value="profile"><ProfileForm /></Tabs.Panel>
  <Tabs.Panel value="billing"><BillingForm /></Tabs.Panel>
</Tabs>
```

(A complete tabs widget also needs arrow-key navigation between tabs; see Chapter 14.)

### Accordion with single or multiple open items

```jsx
const AccordionContext = createContext(null);
const ItemContext = createContext(null);

export function Accordion({ multiple = false, children }) {
  const [open, setOpen] = useState(() => new Set());
  const toggle = id =>
    setOpen(prev => {
      const next = new Set(multiple ? prev : []);
      if (prev.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return <AccordionContext value={{ open, toggle }}>{children}</AccordionContext>;
}

Accordion.Item = function Item({ id, children }) {
  return <ItemContext value={id}><div className="acc-item">{children}</div></ItemContext>;
};

Accordion.Trigger = function Trigger({ children }) {
  const { open, toggle } = use(AccordionContext);
  const id = use(ItemContext);
  return (
    <button aria-expanded={open.has(id)} aria-controls={`acc-${id}`}
            onClick={() => toggle(id)}>
      {children}
    </button>
  );
};

Accordion.Content = function Content({ children }) {
  const { open } = use(AccordionContext);
  const id = use(ItemContext);
  return open.has(id) ? <div id={`acc-${id}`}>{children}</div> : null;
};
```

:::concept Why context instead of `React.Children.map` + `cloneElement`
Older compound components used `React.Children.map(children, c => cloneElement(c, {...}))`
to inject props. That breaks as soon as a user wraps a piece in a `<div>` or another
component, because only **direct** children are cloned. Context reaches pieces at any
depth. React's docs now list `Children` and `cloneElement` as legacy-style APIs to avoid
in new code.
:::

## Controlled vs uncontrolled, and "controllable" components

:::eli10 Driving yourself vs a driving instructor
Uncontrolled: you drive the car yourself (the component keeps its own state).
Controlled: an instructor with dual pedals decides everything (the parent owns the
state). A "controllable" car works either way: alone, or with an instructor if one is
present.
:::

- **Uncontrolled**: the component owns its state. The parent may give a
  `defaultValue`, then stays out of it.
- **Controlled**: the parent owns the state and passes `value` + `onChange`.

Good reusable components support **both**, like native `<input>` does:

```jsx
function useControllableState({ value, defaultValue, onChange }) {
  const [internal, setInternal] = useState(defaultValue);
  const isControlled = value !== undefined;
  const current = isControlled ? value : internal;

  const setValue = useCallback(
    next => {
      const resolved = typeof next === "function" ? next(current) : next;
      if (!isControlled) setInternal(resolved);
      onChange?.(resolved);
    },
    [isControlled, current, onChange]
  );

  return [current, setValue];
}

export function Toggle({ checked, defaultChecked = false, onCheckedChange, label }) {
  const [on, setOn] = useControllableState({
    value: checked,
    defaultValue: defaultChecked,
    onChange: onCheckedChange,
  });
  return (
    <button role="switch" aria-checked={on} onClick={() => setOn(v => !v)}>
      {label}: {on ? "On" : "Off"}
    </button>
  );
}
```

```jsx
<Toggle label="Wi-Fi" defaultChecked />                       {/* uncontrolled */}
<Toggle label="Bluetooth" checked={bt} onCheckedChange={setBt} /> {/* controlled */}
```

:::warning Never switch between controlled and uncontrolled
If `value` starts as `undefined` and later becomes a string, the component flips modes
mid-life. React warns about this for inputs ("A component is changing an uncontrolled
input to be controlled"). Use `""` instead of `undefined` for empty controlled inputs.
:::

## State reducer pattern

:::eli10 A referee who can overrule
The component plays the game with its own rules, but before each move it asks a
referee (you): "I want to do this — OK?" The referee can say yes, or change the move.
:::

Popularized by Kent C. Dodds and Downshift, this pattern lets users **customize how
state changes** without forking the component. The component computes its proposed
change, then passes it through a user-supplied reducer.

```jsx
export const toggleActions = { toggle: "toggle", reset: "reset" };

export function toggleReducer(state, action) {
  switch (action.type) {
    case toggleActions.toggle:
      return { on: !state.on };
    case toggleActions.reset:
      return { on: false };
    default:
      throw new Error(`Unhandled action: ${action.type}`);
  }
}

export function useToggle({ reducer = toggleReducer } = {}) {
  const [state, dispatch] = useReducer(reducer, { on: false });
  return {
    on: state.on,
    toggle: () => dispatch({ type: toggleActions.toggle }),
    reset: () => dispatch({ type: toggleActions.reset }),
  };
}
```

```jsx
// User: "Don't allow toggling more than 4 times"
function LimitedToggle() {
  const [clicks, setClicks] = useState(0);
  const tooMany = clicks >= 4;

  const { on, toggle, reset } = useToggle({
    reducer(state, action) {
      if (tooMany && action.type === toggleActions.toggle) return state; // overrule
      return toggleReducer(state, action); // fall back to default behaviour
    },
  });

  return (
    <>
      <button onClick={() => { toggle(); setClicks(c => c + 1); }}>
        {on ? "On" : "Off"}
      </button>
      {tooMany && <button onClick={() => { reset(); setClicks(0); }}>Reset</button>}
    </>
  );
}
```

## Prop getters

:::eli10 A pre-packed kit
Instead of telling you "attach the battery, the wire, the switch, and label it", the
toy shop gives you a kit that already has everything connected. You can still add your
own sticker on top.
:::

A hook returns functions like `getButtonProps()` that produce **all the props** an
element needs (ARIA, handlers, ids), and that **merge** user props safely.

```jsx
const callAll = (...fns) => (...args) => fns.forEach(fn => fn?.(...args));

export function useDisclosure() {
  const [open, setOpen] = useState(false);
  const id = useId();

  const getToggleProps = ({ onClick, ...props } = {}) => ({
    "aria-expanded": open,
    "aria-controls": id,
    onClick: callAll(onClick, () => setOpen(o => !o)),
    ...props,
  });

  const getPanelProps = (props = {}) => ({ id, hidden: !open, ...props });

  return { open, getToggleProps, getPanelProps };
}
```

```jsx
function Faq() {
  const { getToggleProps, getPanelProps } = useDisclosure();
  return (
    <>
      <button {...getToggleProps({ onClick: () => track("faq_open") })}>
        Shipping?
      </button>
      <div {...getPanelProps({ className: "panel" })}>Ships in 2 days.</div>
    </>
  );
}
```

The user's `onClick` runs **and** the internal toggle runs. With plain spreading
(`{...toggleProps} onClick={mine}`) the user would accidentally replace the internal
handler.

## Headless components

:::eli10 A car engine without the body
A headless component is the engine, wheels and steering (behaviour and state) with no
paint or body (no markup or styles). You build the body to look however you like.
:::

Headless libraries provide **logic and accessibility** but no visual design:

- **Downshift** — combobox/select logic via hooks and prop getters.
- **TanStack Table** — sorting, filtering, pagination, grouping; you render the `<table>`.
- **Radix UI Primitives / React Aria / Headless UI / Ark UI** — unstyled accessible
  dialogs, menus, popovers, tabs (Radix and Headless UI as components, React Aria as
  hooks and components).
- **shadcn/ui** is a popular collection of copy-into-your-repo components built on such
  primitives plus Tailwind.

```jsx
import {
  useReactTable, getCoreRowModel, getSortedRowModel, flexRender,
} from "@tanstack/react-table";

const columns = [
  { accessorKey: "name", header: "Name" },
  { accessorKey: "age", header: "Age" },
];

export function PeopleTable({ data }) {
  const [sorting, setSorting] = useState([]);
  const table = useReactTable({
    data,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  return (
    <table className="my-design-system-table">
      <thead>
        {table.getHeaderGroups().map(hg => (
          <tr key={hg.id}>
            {hg.headers.map(h => (
              <th key={h.id} onClick={h.column.getToggleSortingHandler()}>
                {flexRender(h.column.columnDef.header, h.getContext())}
                {{ asc: " (asc)", desc: " (desc)" }[h.column.getIsSorted()] ?? ""}
              </th>
            ))}
          </tr>
        ))}
      </thead>
      <tbody>
        {table.getRowModel().rows.map(row => (
          <tr key={row.id}>
            {row.getVisibleCells().map(cell => (
              <td key={cell.id}>
                {flexRender(cell.column.columnDef.cell, cell.getContext())}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
```

:::tip Why design systems love headless
Accessibility (focus, keyboard, ARIA) is the hardest part of widgets and is the same in
every brand. Styling differs per brand. Headless libraries let a design system own the
look while reusing proven behaviour.
:::

## Slots pattern

:::eli10 A picture frame with labelled holes
A frame has holes labelled "photo", "title" and "date". You decide what goes into each
hole; the frame decides where the holes are.
:::

Pass **named pieces of UI** as props, not just one `children`:

```jsx
export function Card({ header, media, footer, children }) {
  return (
    <article className="card">
      {header && <header className="card-header">{header}</header>}
      {media}
      <div className="card-body">{children}</div>
      {footer && <footer className="card-footer">{footer}</footer>}
    </article>
  );
}

<Card
  header={<h3>Blue Sneakers</h3>}
  media={<img src="/shoe.jpg" alt="Blue sneakers" />}
  footer={<button>Add to cart</button>}
>
  Lightweight running shoe.
</Card>;
```

Slots keep layout in the component and content with the caller. They are also the
basis of layouts in Next.js App Router (parallel routes are "slots" like `@modal`).

## Polymorphic `as` prop

:::eli10 A costume box
The same actor can wear a doctor costume or a pirate costume. A polymorphic component is
one component that can render as a `button`, an `a` link or a router `Link`, keeping its
styles.
:::

```jsx
export function Button({ as: Component = "button", variant = "primary", ...props }) {
  return <Component className={`btn btn-${variant}`} {...props} />;
}

<Button onClick={save}>Save</Button>               {/* <button> */}
<Button as="a" href="/docs">Docs</Button>          {/* <a> */}
<Button as={Link} to="/settings">Settings</Button> {/* router Link */}
```

Chapter 12 shows how to type this correctly in TypeScript (the props must change with
`as`). Radix uses an alternative called **`asChild`**: the component merges its props
into its single child element instead of rendering its own tag:

```jsx
<Dialog.Trigger asChild>
  <MyFancyButton>Open</MyFancyButton>
</Dialog.Trigger>
```

:::warning Semantics still matter
`<Button as="div" onClick={...}>` produces a div that is not keyboard-focusable and is not
announced as a button. Polymorphism should switch between **meaningful** elements
(button, link), not turn interactive things into divs.
:::

## Provider pattern

The provider pattern is "a component that owns some state or service and exposes it to
a subtree through context, with a custom hook to read it". You have seen it in Chapter 2
and in libraries: `QueryClientProvider`, Redux `<Provider>`, `ThemeProvider`,
`RouterProvider`. Best practices recap:

- Export only the provider and a hook (`useTheme`), not the raw context.
- The hook throws if the provider is missing.
- Memoize the value; split fast and slow data.
- Allow injection for tests (`<AuthProvider initialUser={fakeUser}>`).

## Choosing a pattern

| Problem | Reach for |
|---|---|
| Reuse stateful logic (fetching, timers, subscriptions) | Custom hook |
| Conditionally render or wrap a whole component (auth gate) | HOC or wrapper component |
| Caller controls rendering of internal data | Render prop / function child |
| Group of pieces sharing state (Tabs, Menu, Select) | Compound components + context |
| Component used both standalone and parent-driven | Controllable state |
| Let callers override internal state transitions | State reducer |
| Many ARIA attributes and handlers to wire safely | Prop getters |
| Same behaviour, different design systems | Headless components |
| Fixed layout, flexible content in several places | Slots |
| Same styles on different elements | Polymorphic `as` / `asChild` |
| App-wide services or config | Provider + custom hook |
| Keep data fetching out of UI pieces | Container/presentational or RSC |

## Practice

:::question Q1. Why do custom hooks replace most HOCs and render props?
**Answer:** They share stateful logic without adding wrapper components, make it obvious
where each value comes from (you name the variables), avoid prop collisions, compose by
simply calling several hooks, and can be used in any order inside the component. HOCs
and render props remain useful when you must wrap or control rendering.
:::

:::question Q2. What is wrong with this code?
```jsx
function Page() {
  const Protected = withAuth(Dashboard);
  return <Protected />;
}
```
**Answer:** `withAuth` runs on every render and returns a **new component type** each
time. React sees a different type, unmounts the old `Protected` and mounts a new one,
losing all state and re-running effects. Apply the HOC once at module level.
:::

:::question Q3. Why do modern compound components use context instead of `cloneElement`?
**Answer:** `cloneElement` via `Children.map` only reaches direct children. Wrapping a
piece in a `div` or custom component breaks it. Context reaches descendants at any depth,
works with fragments and conditionals, and keeps the API flexible.
:::

:::question Q4. What makes a component "controllable"?
**Answer:** It works in both modes: if the parent passes `value` (not `undefined`), the
component uses it and reports changes via `onChange` (controlled); otherwise it keeps its
own state initialized from `defaultValue` (uncontrolled). It must not switch modes during
its lifetime.
:::

:::question Q5. What problem do prop getters solve compared with returning a props object?
**Answer:** They merge the caller's props with the internal ones safely, especially event
handlers: `getToggleProps({ onClick })` composes both handlers. Spreading a plain object
and then passing your own `onClick` would override the internal one and break behaviour.
:::

:::question Q6. Explain the state reducer pattern in one sentence and name a library using it.
**Answer:** The component sends every internal state change through a reducer the caller
can replace or wrap, so callers can modify or veto transitions without forking the
component; Downshift is the best-known example.
:::

:::question Q7. What is a headless component and why would a design-system team pick one?
**Answer:** A component or hook providing behaviour, state and accessibility without
markup or styling (TanStack Table, Downshift, Radix Primitives, React Aria). A design
team gets proven keyboard and ARIA behaviour while keeping full control of the look.
:::

:::exercise Build a compound `Select`-like `Menu`
Create `Menu`, `Menu.Button`, `Menu.List` and `Menu.Item` sharing open state via
context. Clicking the button toggles the list; clicking an item calls its `onSelect` and
closes the menu.

**Solution**

```jsx
import { createContext, use, useId, useState } from "react";

const MenuContext = createContext(null);
const useMenu = () => {
  const ctx = use(MenuContext);
  if (!ctx) throw new Error("Menu parts must be inside <Menu>");
  return ctx;
};

export function Menu({ children }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <MenuContext value={{ open, setOpen, id }}>
      <div className="menu">{children}</div>
    </MenuContext>
  );
}

Menu.Button = function MenuButton({ children }) {
  const { open, setOpen, id } = useMenu();
  return (
    <button aria-haspopup="menu" aria-expanded={open} aria-controls={id}
            onClick={() => setOpen(o => !o)}>
      {children}
    </button>
  );
};

Menu.List = function MenuList({ children }) {
  const { open, id } = useMenu();
  return open ? <ul role="menu" id={id}>{children}</ul> : null;
};

Menu.Item = function MenuItem({ onSelect, children }) {
  const { setOpen } = useMenu();
  return (
    <li role="menuitem" tabIndex={-1}
        onClick={() => { onSelect?.(); setOpen(false); }}>
      {children}
    </li>
  );
};
```

Why it works: one provider per `Menu` holds the state; each piece reads it from context,
so pieces can be placed anywhere inside. (Full keyboard support is covered in Chapter 14.)
:::

:::exercise Make an input "controllable"
Write `SearchInput` that accepts `value`, `defaultValue` and `onValueChange`, works in
both modes, and shows a clear button.

**Solution**

```jsx
import { useState } from "react";

export function SearchInput({ value, defaultValue = "", onValueChange }) {
  const [inner, setInner] = useState(defaultValue);
  const isControlled = value !== undefined;
  const current = isControlled ? value : inner;

  const update = next => {
    if (!isControlled) setInner(next);
    onValueChange?.(next);
  };

  return (
    <div className="search">
      <input type="search" value={current} onChange={e => update(e.target.value)} />
      {current && <button onClick={() => update("")} aria-label="Clear">x</button>}
    </div>
  );
}
```

Why it works: the controlled check decides the source of truth; every change goes through
`update`, which writes local state only in uncontrolled mode but always notifies the
parent.
:::

:::exercise Add a state reducer to a counter hook
Write `useCounter({ reducer })` with actions `inc` and `dec`. Then use it to build a
counter that can never go below 0 or above 10, without editing `useCounter`.

**Solution**

```jsx
import { useReducer } from "react";

export function counterReducer(state, action) {
  switch (action.type) {
    case "inc": return { count: state.count + 1 };
    case "dec": return { count: state.count - 1 };
    default: throw new Error(action.type);
  }
}

export function useCounter({ reducer = counterReducer, initial = 0 } = {}) {
  const [state, dispatch] = useReducer(reducer, { count: initial });
  return {
    count: state.count,
    inc: () => dispatch({ type: "inc" }),
    dec: () => dispatch({ type: "dec" }),
  };
}

function clampReducer(state, action) {
  const next = counterReducer(state, action);
  return next.count < 0 || next.count > 10 ? state : next;
}

export function ClampedCounter() {
  const { count, inc, dec } = useCounter({ reducer: clampReducer });
  return (
    <>
      <button onClick={dec}>-</button> {count} <button onClick={inc}>+</button>
    </>
  );
}
```

Why it works: the caller's reducer reuses the default reducer to compute the proposed
state, then vetoes it when out of range by returning the old state (which also makes
React bail out of re-rendering).
:::

:::remember
- Custom hooks are the default way to share logic; HOCs and render props are for
  wrapping or controlling rendering.
- Never create HOCs (or components, or `lazy` types) during render.
- Compound components share state via context and give users flexible pieces.
- Controllable components work both controlled (`value`/`onChange`) and uncontrolled
  (`defaultValue`); never switch modes.
- State reducers let callers veto or change transitions; prop getters merge props safely.
- Headless libraries give behaviour + accessibility; you own the markup and styles.
- Slots place named content; `as`/`asChild` change the rendered element.
- Pick the simplest pattern that fits the problem (see the table).
:::
