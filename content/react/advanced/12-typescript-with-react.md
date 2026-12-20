# TypeScript with React

:::goals
- Type props with `type` or `interface`, including `children` as `ReactNode`
- Type events, `useState`, `useReducer` and `useRef` correctly (React 19 types)
- Model "either this or that" props with discriminated unions
- Write generic components (typed `List`, `Select`) and polymorphic components
- Reuse native props with `ComponentProps` and `ComponentPropsWithoutRef`
- Type context with a safe hook, type custom hooks, and use utility types and `satisfies`
- Read and fix the most common TypeScript errors in React code
:::

## Why TypeScript with React

:::eli10 Labels on every box
Moving house is easier when every box has a label: "Kitchen — plates — fragile". You
can't put the TV in the plate box by accident. TypeScript labels every prop and value, so
the editor stops you from passing the wrong thing before you even run the app.
:::

TypeScript catches wrong props, missing props, typos and `null` bugs at build time. It
also makes components **self-documenting**: hover a component and you see exactly what
it accepts. This chapter assumes TypeScript 5.x and `@types/react` 19.

```bash
npm install -D typescript @types/react @types/react-dom
```

## Typing props

```tsx
type GreetingProps = {
  name: string;
  age?: number;                // optional
  tone: "friendly" | "formal"; // union of literals
  onWave: (times: number) => void;
};

export function Greeting({ name, age, tone, onWave }: GreetingProps) {
  return (
    <p onClick={() => onWave(2)}>
      {tone === "friendly" ? "Hey" : "Good day"}, {name}
      {age !== undefined && ` (${age})`}
    </p>
  );
}

<Greeting name="Ana" tone="friendly" onWave={n => console.log(n)} />;
// <Greeting name="Ana" tone="rude" />  -> error: "rude" not assignable; onWave missing
```

### `type` or `interface`?

Both work for props. Practical differences:

| | `type` | `interface` |
|---|---|---|
| Unions (`A \| B`) | Yes | No |
| Extending | `A & B` | `extends` (with clearer errors) |
| Declaration merging | No | Yes (can be reopened) |
| Mapped/conditional types | Yes | No |

Pick one convention for the team. Many React codebases use `type` for props because
discriminated unions (below) need it.

### Children

```tsx
import type { ReactNode } from "react";

type CardProps = {
  title: string;
  children: ReactNode; // anything renderable: elements, strings, numbers, arrays, null
};

export function Card({ title, children }: CardProps) {
  return (
    <section>
      <h2>{title}</h2>
      {children}
    </section>
  );
}
```

| Type | Accepts |
|---|---|
| `ReactNode` | Anything React can render (use this for `children` by default) |
| `ReactElement` | Only a JSX element (not strings or null) |
| `React.JSX.Element` | What a JSX expression evaluates to |
| `PropsWithChildren<P>` | Adds `children?: ReactNode` to `P` |

:::note `React.FC`
`const Card: React.FC<CardProps> = ...` is fine, but since `@types/react` 18 it no longer
adds `children` automatically, and it doesn't support generics. Most teams type the
props parameter directly instead, as shown above.
:::

## Typing events

:::eli10 Different envelopes for different letters
A click and a key press are different kinds of letters. TypeScript wants to know which
envelope you're opening, so it can tell you what's inside (mouse position, which key).
:::

```tsx
import type { ChangeEvent, FormEvent, KeyboardEvent, MouseEvent } from "react";

export function SearchBox({ onSearch }: { onSearch: (q: string) => void }) {
  const [q, setQ] = useState("");

  function handleChange(e: ChangeEvent<HTMLInputElement>) {
    setQ(e.target.value);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") setQ("");
  }

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    onSearch(q);
  }

  function handleClear(e: MouseEvent<HTMLButtonElement>) {
    console.log(e.clientX);
    setQ("");
  }

  return (
    <form onSubmit={handleSubmit}>
      <input value={q} onChange={handleChange} onKeyDown={handleKeyDown} />
      <button type="button" onClick={handleClear}>Clear</button>
    </form>
  );
}
```

Shortcuts:

- **Inline handlers infer types automatically**:
  `<input onChange={e => setQ(e.target.value)} />` — `e` is already typed.
- Handler types: `React.ChangeEventHandler<HTMLInputElement>`,
  `React.MouseEventHandler<HTMLButtonElement>`, and so on — handy for props.
- Not sure of the type? Hover the `onChange` attribute in your editor.

:::warning `target` vs `currentTarget`
`e.currentTarget` is typed as the element the handler is attached to. `e.target` is the
element where the event started, which could be any child, so it's typed loosely
(`EventTarget`). Prefer `e.currentTarget` when reading attributes of the element you
attached the handler to. (`ChangeEvent` types `target` precisely for inputs.)
:::

## Typing hooks

### `useState`

```tsx
const [count, setCount] = useState(0);                 // inferred: number
const [user, setUser] = useState<User | null>(null);   // explicit: may be null
const [tags, setTags] = useState<string[]>([]);        // empty array needs a type

type Status = "idle" | "loading" | "success" | "error";
const [status, setStatus] = useState<Status>("idle");
```

:::warning `useState([])` becomes `never[]`
Without a type argument, `useState([])` infers `never[]`, and `setTags(["a"])` errors
with "Type 'string' is not assignable to type 'never'". Always give empty arrays and
`null` initial values an explicit type.
:::

### `useReducer` with a discriminated union of actions

```tsx
type State = { count: number; step: number };

type Action =
  | { type: "increment" }
  | { type: "decrement" }
  | { type: "setStep"; step: number }
  | { type: "reset" };

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "increment":
      return { ...state, count: state.count + state.step };
    case "decrement":
      return { ...state, count: state.count - state.step };
    case "setStep":
      return { ...state, step: action.step }; // `step` exists only on this action
    case "reset":
      return { count: 0, step: 1 };
    default: {
      const exhaustive: never = action; // error if a case is missing
      return exhaustive;
    }
  }
}

const [state, dispatch] = useReducer(reducer, { count: 0, step: 1 });
dispatch({ type: "setStep", step: 5 });
// dispatch({ type: "setStep" })  -> error: property 'step' is missing
```

### `useRef` (React 19 types)

```tsx
// DOM ref: start with null, React fills it in
const inputRef = useRef<HTMLInputElement>(null);
// type: RefObject<HTMLInputElement | null>
inputRef.current?.focus();

// Mutable value ref: holds anything you like
const timerRef = useRef<number | null>(null);
timerRef.current = window.setTimeout(() => {}, 1000);

const renders = useRef(0); // RefObject<number>
renders.current += 1;
```

:::note What changed in React 19 types
`useRef` now **requires an argument** (`useRef()` with no value is an error; use
`useRef<T>(undefined)`), and every ref object is mutable (`RefObject.current` is no
longer read-only). `MutableRefObject` is deprecated. Code written for React 18 types
sometimes needs small fixes.
:::

## Discriminated union props

:::eli10 A light switch, not a dimmer
Some components are "either this or that": a button is either a link (needs an
address) or an action (needs something to do), never half of each. A discriminated union
tells TypeScript "if it's a link, it must have `href`; if it's an action, it must have
`onClick`".
:::

```tsx
type LinkButtonProps = {
  kind: "link";
  href: string;
  label: string;
};

type ActionButtonProps = {
  kind: "action";
  onClick: () => void;
  label: string;
  disabled?: boolean;
};

type SmartButtonProps = LinkButtonProps | ActionButtonProps;

export function SmartButton(props: SmartButtonProps) {
  if (props.kind === "link") {
    return <a href={props.href}>{props.label}</a>; // props narrowed to LinkButtonProps
  }
  return (
    <button onClick={props.onClick} disabled={props.disabled}>
      {props.label}
    </button>
  );
}

<SmartButton kind="link" href="/docs" label="Docs" />;
<SmartButton kind="action" onClick={save} label="Save" />;
// <SmartButton kind="link" onClick={save} label="x" /> -> error: href missing
```

A very common real use is async state:

```tsx
type RemoteData<T> =
  | { status: "loading" }
  | { status: "error"; error: Error }
  | { status: "success"; data: T };
```

:::tip Destructuring narrows too (TS 4.6+)
If you destructure the discriminant together with the other fields
(`const { kind, ...rest } = props`), TypeScript can still narrow in many cases. But
destructuring fields that exist only on one variant **before** checking (`const { href }
= props`) is an error. Check the discriminant first.
:::

## Generic components

:::eli10 A shape-shifting box
A generic list is a box that becomes a "box of users" or a "box of products" depending
on what you put in. TypeScript remembers what went in, so whatever comes out has the
right label.
:::

```tsx
type ListProps<T> = {
  items: T[];
  getKey: (item: T) => string | number;
  renderItem: (item: T) => ReactNode;
  emptyText?: string;
};

export function List<T>({ items, getKey, renderItem, emptyText = "Nothing here" }:
  ListProps<T>) {
  if (items.length === 0) return <p>{emptyText}</p>;
  return <ul>{items.map(item => <li key={getKey(item)}>{renderItem(item)}</li>)}</ul>;
}

type User = { id: number; name: string; email: string };

<List
  items={users}                      // T is inferred as User
  getKey={u => u.id}
  renderItem={u => <b>{u.email}</b>} // u is User: autocomplete works
/>;
```

### A typed `Select`

```tsx
type SelectProps<T> = {
  options: readonly T[];
  value: T | null;
  onChange: (value: T) => void;
  getLabel: (option: T) => string;
  getValue: (option: T) => string;
  label: string;
};

export function Select<T>({ options, value, onChange, getLabel, getValue, label }:
  SelectProps<T>) {
  const id = useId();
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={value ? getValue(value) : ""}
        onChange={e => {
          const found = options.find(o => getValue(o) === e.target.value);
          if (found) onChange(found);
        }}
      >
        <option value="" disabled>Choose…</option>
        {options.map(o => (
          <option key={getValue(o)} value={getValue(o)}>{getLabel(o)}</option>
        ))}
      </select>
    </>
  );
}
```

:::warning Generic arrow functions in `.tsx`
`const List = <T>(props: ListProps<T>) => ...` is parsed as a JSX tag in `.tsx` files.
Write `<T,>` (with a trailing comma) or `<T extends unknown>`, or use a `function`
declaration.
:::

## Reusing native props: `ComponentProps`

Wrapper components should accept everything the underlying element accepts:

```tsx
import type { ComponentProps, ComponentPropsWithoutRef } from "react";

type ButtonProps = ComponentProps<"button"> & {
  variant?: "primary" | "secondary";
};

export function Button({ variant = "primary", className, ...rest }: ButtonProps) {
  return <button className={`btn btn-${variant} ${className ?? ""}`} {...rest} />;
}

<Button type="submit" disabled aria-label="Save" onClick={e => e.currentTarget} />;
```

| Helper | Meaning |
|---|---|
| `ComponentProps<"input">` | All props of `<input>` (in React 19 types this includes `ref`) |
| `ComponentPropsWithoutRef<"input">` | Same but without `ref` |
| `ComponentPropsWithRef<"input">` | Explicitly with `ref` |
| `ComponentProps<typeof MyComp>` | Props of your own or a library's component |

```tsx
// Extract props of a library component you can't import types from
type DatePickerProps = ComponentProps<typeof DatePicker>;

// Override a native prop's type with Omit
type NumberInputProps = Omit<ComponentProps<"input">, "onChange" | "value"> & {
  value: number;
  onChange: (value: number) => void;
};
```

## Polymorphic components

Chapter 6 introduced the `as` prop. Typing it so the allowed props change with `as`:

```tsx
import type { ComponentPropsWithoutRef, ElementType, ReactNode } from "react";

type TextOwnProps<E extends ElementType> = {
  as?: E;
  size?: "sm" | "md" | "lg";
  children?: ReactNode;
};

type TextProps<E extends ElementType> = TextOwnProps<E> &
  Omit<ComponentPropsWithoutRef<E>, keyof TextOwnProps<E>>;

export function Text<E extends ElementType = "span">({
  as, size = "md", ...rest
}: TextProps<E>) {
  const Component = as ?? "span";
  return <Component className={`text-${size}`} {...rest} />;
}

<Text>Plain span</Text>;
<Text as="a" href="/home">Link with href</Text>;       // href allowed
<Text as="label" htmlFor="email">Email</Text>;        // htmlFor allowed
// <Text as="span" href="/x">x</Text>  -> error: href doesn't exist on span
```

:::tip Polymorphic types get complicated fast
Supporting `ref` too, plus default elements, makes these types long. Many design
systems use the `asChild` approach (Radix `Slot`) instead, which avoids polymorphic
generics entirely.
:::

## Typing context with a safe hook

```tsx
import { createContext, use, useMemo, useState, type ReactNode } from "react";

type User = { id: string; name: string };

type AuthContextValue = {
  user: User | null;
  login: (user: User) => void;
  logout: () => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const value = useMemo<AuthContextValue>(
    () => ({ user, login: setUser, logout: () => setUser(null) }),
    [user]
  );
  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth(): AuthContextValue {
  const ctx = use(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within <AuthProvider>");
  return ctx; // narrowed: never null for callers
}
```

Callers never deal with `null` checks, and forgetting the provider fails loudly.

## Typing custom hooks

```tsx
// Tuple return: use `as const` so the types stay positional
export function useToggle(initial = false) {
  const [on, setOn] = useState(initial);
  const toggle = useCallback(() => setOn(v => !v), []);
  return [on, toggle] as const; // readonly [boolean, () => void]
}

// Without `as const` the type would be (boolean | (() => void))[]
```

```tsx
// Generic hook
export function useLocalStorage<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    const raw = localStorage.getItem(key);
    return raw !== null ? (JSON.parse(raw) as T) : initial;
  });

  useEffect(() => {
    localStorage.setItem(key, JSON.stringify(value));
  }, [key, value]);

  return [value, setValue] as const;
}

const [theme, setTheme] = useLocalStorage<"light" | "dark">("theme", "light");
```

:::warning `as T` is a promise, not a check
`JSON.parse(raw) as T` tells TypeScript to trust you; it doesn't verify the data. For
data from storage, URLs or APIs, validate at runtime (for example with Zod:
`schema.parse(JSON.parse(raw))`) and let TypeScript infer from the schema.
:::

### Types from Zod schemas

```tsx
import { z } from "zod";

const ProductSchema = z.object({
  id: z.string(),
  name: z.string(),
  price: z.number().nonnegative(),
  tags: z.array(z.string()),
});

type Product = z.infer<typeof ProductSchema>; // { id: string; name: string; ... }

async function fetchProduct(id: string): Promise<Product> {
  const json = await fetch(`/api/products/${id}`).then(r => r.json());
  return ProductSchema.parse(json); // runtime check + static type
}
```

## Utility types you'll use daily

| Utility | Result | Typical use |
|---|---|---|
| `Partial<T>` | All properties optional | Update payloads, form drafts |
| `Required<T>` | All properties required | After defaults are applied |
| `Pick<T, "a" \| "b">` | Only some properties | A card that shows just name and avatar |
| `Omit<T, "a">` | All but some | Wrapper that controls one prop itself |
| `Record<K, V>` | Object with keys `K` and values `V` | Lookup maps |
| `Readonly<T>` | Can't reassign properties | Props, config |
| `ReturnType<typeof fn>` | Return type of a function | Types of hook results |
| `Parameters<typeof fn>` | Tuple of parameter types | Wrapping functions |
| `Awaited<T>` | Unwrap a promise type | Results of async functions |
| `NonNullable<T>` | Remove `null` and `undefined` | After a check |

```tsx
type User = { id: string; name: string; email: string; avatarUrl: string };

type UserPreview = Pick<User, "name" | "avatarUrl">;
type NewUser = Omit<User, "id">;
type UserPatch = Partial<Omit<User, "id">>;
const roleLabels: Record<"admin" | "editor" | "viewer", string> = {
  admin: "Administrator",
  editor: "Editor",
  viewer: "Viewer", // missing a key would be an error
};
```

## `satisfies`

:::eli10 Checking homework without rewriting it
`satisfies` is a teacher who checks your homework follows the rules, but doesn't
rewrite your answers in their own words. You keep your exact answers (precise types) and
still know they follow the rules.
:::

`satisfies` (TS 4.9+) checks a value against a type **without widening** it:

```tsx
type Route = { path: string; title: string };

// With a type annotation, keys become `string` and you lose autocompletion
const routesA: Record<string, Route> = {
  home: { path: "/", title: "Home" },
  about: { path: "/about", title: "About" },
};
routesA.contact; // no error — typo-prone

// With satisfies: checked against Record<string, Route>, but keys stay exact
const routes = {
  home: { path: "/", title: "Home" },
  about: { path: "/about", title: "About" },
} satisfies Record<string, Route>;

routes.about.path; // ok
// routes.contact  -> error: property 'contact' does not exist
```

Great for config objects, theme tokens, route maps and query-key factories.

## Common errors and fixes

| Error message (shortened) | Usual cause | Fix |
|---|---|---|
| `Object is possibly 'null'` on `ref.current` | DOM refs start as `null` | `ref.current?.focus()` or check first |
| `Type 'string' is not assignable to type 'never'` | `useState([])` | `useState<string[]>([])` |
| `Property 'children' does not exist on type` | Props type lacks `children` | Add `children: ReactNode` |
| `JSX element type 'X' does not have any construct or call signatures` | Passing a component value typed wrongly | Type as `ElementType` or `ComponentType<P>` |
| `'X' cannot be used as a JSX component` | Mismatched `@types/react` versions | Align versions of `@types/react` and `@types/react-dom` |
| `Argument of type '{...}' is not assignable` on a union prop | Variant fields mixed | Use the discriminant properly |
| `Type 'Element' is not assignable to type 'string'` | Passing JSX to a `string` prop | Widen the prop to `ReactNode` |
| `Property 'value' does not exist on type 'EventTarget'` | Used `e.target` with a generic `Event` | Type the event (`ChangeEvent<HTMLInputElement>`) |

## Practice

:::question Q1. When should you use `ReactNode` vs `ReactElement` for a prop?
**Answer:** `ReactNode` accepts anything renderable (elements, strings, numbers,
fragments, arrays, `null`, `undefined`, booleans) — the right default for `children`
and content slots. `ReactElement` accepts only JSX elements; use it when you need to
inspect or clone an element, like a component that requires exactly one child element.
:::

:::question Q2. What does this infer, and what's the bug?
```tsx
const [items, setItems] = useState([]);
setItems(["a"]);
```
**Answer:** `items` is inferred as `never[]`, so `setItems(["a"])` fails: string is not
assignable to never. Give a type: `useState<string[]>([])`.
:::

:::question Q3. Why use a discriminated union for props instead of optional fields?
**Answer:** With `href?: string; onClick?: () => void`, nothing stops callers passing
both or neither. A union keyed by a literal field (`kind: "link" | "action"`) requires
exactly the right fields for each variant, and TypeScript narrows the props inside the
component after checking `kind`.
:::

:::question Q4. Why does `const Comp = <T>(p: Props<T>) => ...` fail in a `.tsx` file?
**Answer:** In `.tsx`, `<T>` is parsed as the start of a JSX element. Write `<T,>` or
`<T extends unknown>`, or use a `function` declaration.
:::

:::question Q5. What's the difference between `ComponentProps<"button">` and `ComponentPropsWithoutRef<"button">`?
**Answer:** Both give the native button's props. In React 19 types, `ComponentProps`
includes `ref`; `ComponentPropsWithoutRef` excludes it. Use the latter when your
component doesn't forward a ref or when combining with polymorphic types.
:::

:::question Q6. What does `satisfies` give you that a type annotation doesn't?
**Answer:** It validates that a value conforms to a type while keeping the value's own,
narrower inferred type (exact keys, literal values). An annotation replaces the inferred
type with the wider declared one, losing autocomplete of exact keys and literal types.
:::

:::question Q7. Why should a custom hook return `[a, b] as const`?
**Answer:** Without `as const`, TypeScript infers an array of a union type
(`(A | B)[]`), so each destructured item has the union type. `as const` makes it a
readonly tuple, keeping each position's exact type.
:::

:::exercise Type a generic `DataTable`
Create `DataTable<T>` taking `rows: T[]` and `columns` where each column has a `key`
that must be a key of `T`, a `header` string and an optional `render` function receiving
that key's value.

**Solution**

```tsx
import type { ReactNode } from "react";

type Column<T, K extends keyof T = keyof T> = {
  key: K;
  header: string;
  render?: (value: T[K], row: T) => ReactNode;
};

type DataTableProps<T> = {
  rows: T[];
  columns: Column<T>[];
  getRowKey: (row: T) => string | number;
};

export function DataTable<T>({ rows, columns, getRowKey }: DataTableProps<T>) {
  return (
    <table>
      <thead>
        <tr>{columns.map(c => <th key={String(c.key)}>{c.header}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map(row => (
          <tr key={getRowKey(row)}>
            {columns.map(c => (
              <td key={String(c.key)}>
                {c.render ? c.render(row[c.key], row) : String(row[c.key])}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

type Order = { id: number; total: number; status: "paid" | "open" };

<DataTable<Order>
  rows={orders}
  getRowKey={o => o.id}
  columns={[
    { key: "id", header: "#" },
    { key: "total", header: "Total", render: v => `$${Number(v).toFixed(2)}` },
    { key: "status", header: "Status" },
    // { key: "price", header: "x" }  -> error: "price" is not a key of Order
  ]}
/>;
```

Why it works: `key: keyof T` restricts columns to real fields. (Typing `render`'s value
per key exactly requires a mapped type over keys; this version types it as the union of
value types, which is a common practical trade-off.)
:::

:::exercise Discriminated `Alert` component
Build `Alert` where `variant: "info" | "success"` needs only `message`, but
`variant: "error"` also requires `onRetry`. Show a Retry button only for errors.

**Solution**

```tsx
type AlertProps =
  | { variant: "info" | "success"; message: string }
  | { variant: "error"; message: string; onRetry: () => void };

export function Alert(props: AlertProps) {
  return (
    <div role={props.variant === "error" ? "alert" : "status"}
         className={`alert alert-${props.variant}`}>
      {props.message}
      {props.variant === "error" && <button onClick={props.onRetry}>Retry</button>}
    </div>
  );
}

<Alert variant="info" message="Saved as draft" />;
<Alert variant="error" message="Upload failed" onRetry={upload} />;
// <Alert variant="error" message="x" />  -> error: onRetry is missing
```

Why it works: checking `props.variant === "error"` narrows `props` to the error variant,
where `onRetry` exists.
:::

:::exercise Typed context with a reducer
Type a `CartProvider` using `useReducer` with actions `add` (needs `item`), `remove`
(needs `id`) and `clear`, and expose `useCart()` returning `{ items, dispatch }`.

**Solution**

```tsx
import { createContext, use, useReducer, type Dispatch, type ReactNode } from "react";

type CartItem = { id: string; name: string; qty: number };
type CartAction =
  | { type: "add"; item: CartItem }
  | { type: "remove"; id: string }
  | { type: "clear" };

function cartReducer(items: CartItem[], action: CartAction): CartItem[] {
  switch (action.type) {
    case "add": {
      const existing = items.find(i => i.id === action.item.id);
      return existing
        ? items.map(i =>
            i.id === action.item.id ? { ...i, qty: i.qty + action.item.qty } : i
          )
        : [...items, action.item];
    }
    case "remove":
      return items.filter(i => i.id !== action.id);
    case "clear":
      return [];
  }
}

type CartContextValue = { items: CartItem[]; dispatch: Dispatch<CartAction> };
const CartContext = createContext<CartContextValue | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const [items, dispatch] = useReducer(cartReducer, []);
  return <CartContext value={{ items, dispatch }}>{children}</CartContext>;
}

export function useCart() {
  const ctx = use(CartContext);
  if (!ctx) throw new Error("useCart must be used within <CartProvider>");
  return ctx;
}
```

Why it works: the action union makes `dispatch({ type: "remove" })` without `id` a
compile error, and the switch is exhaustive, so TypeScript knows the function always
returns. (Memoize the context value in a real app, or rely on React Compiler.)
:::

:::remember
- Type props with `type`/`interface`; `children: ReactNode` by default.
- Use React's event types (`ChangeEvent<HTMLInputElement>`); inline handlers infer.
- Give `useState` a type for `null`/empty arrays; React 19 `useRef` needs an argument.
- Discriminated unions model "either/or" props and reducer actions.
- Generic components keep item types flowing; write `<T,>` in `.tsx` arrows.
- `ComponentProps<"el">` reuses native props; `Omit` to override.
- Context: `createContext<T | null>(null)` + a hook that throws.
- `as const` for tuples, `satisfies` for checked-but-precise objects, Zod for runtime
  validation with inferred types.
:::
