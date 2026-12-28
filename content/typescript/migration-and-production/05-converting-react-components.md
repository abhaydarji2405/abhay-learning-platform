# React from JavaScript to TypeScript 2: The Conversion Cookbook

:::goals
- Translate PropTypes and `defaultProps` into types
- Convert class components, HOCs, context, Redux connect and forms
- Handle the JavaScript habits that TypeScript does not like
- Convert the entry point, tests and stories
- Look up the before and after for every common pattern
:::

:::eli10 A phrase book
When you travel you do not learn the grammar first. You open the phrase book: "Where is the station?" on the left, the other language on the right. This chapter is a phrase book from React in JavaScript to React in TypeScript.
:::

## PropTypes

Before:

```jsx norun
import PropTypes from "prop-types";

function ProductCard({ product, onAdd, size, children, renderBadge }) { /* … */ }

ProductCard.propTypes = {
  product: PropTypes.shape({
    id: PropTypes.string.isRequired,
    title: PropTypes.string.isRequired,
    tags: PropTypes.arrayOf(PropTypes.string),
  }).isRequired,
  onAdd: PropTypes.func.isRequired,
  size: PropTypes.oneOf(["sm", "lg"]),
  children: PropTypes.node,
  renderBadge: PropTypes.func,
};
ProductCard.defaultProps = { size: "sm" };
```

After:

```tsx
import type { ReactNode } from "react";

type Product = { id: string; title: string; tags?: string[] };

type ProductCardProps = {
  product: Product;
  onAdd: (id: string) => void; // look at the call to find the signature
  size?: "sm" | "lg";
  children?: ReactNode;
  renderBadge?: (product: Product) => ReactNode;
};

function ProductCard({
  product,
  onAdd,
  size = "sm",
  children,
  renderBadge,
}: ProductCardProps) {
  return (
    <article data-size={size}>
      <h3>
        {product.title} {renderBadge?.(product)}
      </h3>
      {children}
      <button onClick={() => onAdd(product.id)}>Add</button>
    </article>
  );
}

export default function App() {
  return (
    <ProductCard product={{ id: "1", title: "Tea" }} onAdd={(id) => console.log(id)}>
      Green
    </ProductCard>
  );
}
```

| PropTypes | TypeScript |
|---|---|
| `string`, `number`, `bool` | `string`, `number`, `boolean` |
| `X.isRequired` | `x: X` |
| Without `isRequired` | `x?: X` |
| `func` | The real signature: `(id: string) => void` |
| `node` | `ReactNode` |
| `element` | `ReactElement` |
| `elementType` | `ComponentType<Props>` or `ElementType` |
| `oneOf(["a", "b"])` | `"a" \| "b"` |
| `oneOfType([A, B])` | `A \| B` |
| `arrayOf(X)` | `X[]` |
| `objectOf(X)` | `Record<string, X>` |
| `shape({…})` | `{ … }` |
| `instanceOf(Date)` | `Date` |
| `any`, `object`, `array` | Find out the real type |

:::warning React 19 ignores PropTypes
React 19 no longer checks `propTypes`, and `defaultProps` of function components have no effect. If you upgrade React and move to TypeScript, convert `defaultProps` into default parameters **before** the upgrade, or values will silently be `undefined`. Note the difference: a default replaces only `undefined` and not `null`, in both styles.
:::

PropTypes check at runtime, and types do not. For data from outside, add a schema.

## Class components

Before:

```jsx norun
class Timer extends React.Component {
  state = { seconds: 0 };
  componentDidMount() { this.id = setInterval(this.tick, 1000); }
  componentWillUnmount() { clearInterval(this.id); }
  tick = () => this.setState((s) => ({ seconds: s.seconds + this.props.step }));
  render() { return <p>{this.state.seconds}</p>; }
}
```

After:

```tsx
import { Component } from "react";

type TimerProps = { step?: number };
type TimerState = { seconds: number };

class Timer extends Component<TimerProps, TimerState> {
  state: TimerState = { seconds: 0 };
  private id: ReturnType<typeof setInterval> | undefined; // fields must be declared

  componentDidMount() {
    this.id = setInterval(this.tick, 1000);
  }
  componentWillUnmount() {
    clearInterval(this.id);
  }
  tick = () => {
    const { step = 1 } = this.props;
    this.setState((s) => ({ seconds: s.seconds + step }));
  };
  render() {
    return <p>{this.state.seconds}</p>;
  }
}
export default Timer;
```

- `Component<Props, State>` types `this.props`, `this.state` and `setState`.
- Every field needs a declaration.
- Do not rewrite a class into a function in the same step. Convert first.

Classes are still needed for **error boundaries**:

```tsx
import { Component, type ErrorInfo, type ReactNode } from "react";

type BoundaryProps = {
  fallback: (error: Error, reset: () => void) => ReactNode;
  children: ReactNode;
};
type BoundaryState = { error: Error | null };

class ErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { error: null };
  static getDerivedStateFromError(error: unknown): BoundaryState {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.log("report:", error.message, info.componentStack?.split("\n").length);
  }
  render() {
    const { error } = this.state;
    return error
      ? this.props.fallback(error, () => this.setState({ error: null }))
      : this.props.children;
  }
}

function Bomb(): ReactNode {
  throw new Error("Boom");
}
export default function App() {
  return (
    <ErrorBoundary fallback={(e) => <p>Something broke: {e.message}</p>}>
      <Bomb />
    </ErrorBoundary>
  );
}
```

`Bomb` needs an explicit return type. Otherwise it is inferred as `void`, which cannot be rendered.

## Context

| Before | After |
|---|---|
| `createContext()` | `createContext<Value \| null>(null)` |
| `useContext(X)` everywhere | A hook `useX()` that throws without a provider |

```tsx
import { createContext, useContext, type ReactNode } from "react";

type I18n = { t: (key: string) => string };
const I18nContext = createContext<I18n | null>(null);

export function useI18n(): I18n {
  const value = useContext(I18nContext);
  if (!value) throw new Error("useI18n needs <I18nProvider>");
  return value;
}
export function I18nProvider({
  words,
  children,
}: {
  words: Record<string, string>;
  children: ReactNode;
}) {
  return (
    <I18nContext.Provider value={{ t: (k) => words[k] ?? k }}>
      {children}
    </I18nContext.Provider>
  );
}
const Hello = () => <p>{useI18n().t("hello")}</p>;
export default function App() {
  return (
    <I18nProvider words={{ hello: "Bonjour" }}>
      <Hello />
    </I18nProvider>
  );
}
```

## Forms and events

Before:

```jsx norun
const handleChange = (e) => setForm({ ...form, [e.target.name]: e.target.value });
```

This one handler for all fields is common in JavaScript, and it is not type-safe: `name` could be anything. The quick conversion keeps the behaviour:

```tsx
import { useState, type ChangeEvent } from "react";

type Form = { name: string; city: string };

export default function App() {
  const [form, setForm] = useState<Form>({ name: "", city: "" });

  // quick: same behaviour, and the compiler trusts [e.target.name]
  const handleChange = (e: ChangeEvent<HTMLInputElement>) =>
    setForm({ ...form, [e.target.name]: e.target.value });

  // better: the field name is checked
  const update = (field: keyof Form) => (e: ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [field]: e.target.value }));

  return (
    <>
      <input name="name" value={form.name} onChange={handleChange} />
      <input value={form.city} onChange={update("city")} />
      <p>{form.name} {form.city}</p>
    </>
  );
}
```

:::note A gap to know about
`{ ...form, [text]: value }` with a key of type `string` compiles even when the value has the wrong type. The spread already satisfies `Form`, and TypeScript does not check the unknown key. Do not rely on an error here.
:::

## Redux: from `connect` to typed hooks

Before:

```jsx norun
const mapState = (state) => ({ count: state.cart.items.length });
export default connect(mapState, { clear })(CartButton);
```

During the migration, `connect` can stay. Type it with `ConnectedProps`:

```tsx
import { configureStore } from "@reduxjs/toolkit";
import { connect, Provider, type ConnectedProps } from "react-redux";

type RootState = { cart: { items: string[] } };
const clear = () => ({ type: "cart/clear" }) as const;

const connector = connect((state: RootState) => ({ count: state.cart.items.length }), {
  clear,
});
type CartButtonProps = ConnectedProps<typeof connector> & { label: string };

const CartButton = ({ label, count, clear }: CartButtonProps) => (
  <button onClick={() => clear()}>
    {label}: {count}
  </button>
);
export const ConnectedCartButton = connector(CartButton);

// a small store, to try it here
const start: RootState = { cart: { items: ["tea", "mug"] } };
const store = configureStore({
  reducer: (state: RootState = start, action: { type: string }): RootState =>
    action.type === "cart/clear" ? { cart: { items: [] } } : state,
});
export default function App() {
  return (
    <Provider store={store}>
      <ConnectedCartButton label="Clear cart" />
    </Provider>
  );
}
```

Convert the store first (`RootState`, `AppDispatch`, typed hooks, as shown in the React course), then the slices, and the components last. An old reducer with `switch` and string constants gets a union of actions:

```ts
const ADD = "cart/add" as const;
const CLEAR = "cart/clear" as const;

const add = (id: string) => ({ type: ADD, id });
const clear = () => ({ type: CLEAR });
type CartAction = ReturnType<typeof add> | ReturnType<typeof clear>;
//   ^? type CartAction = {
//          type: "cart/add";
//          id: string;
//      } | {
//          type: "cart/clear";
//      }

function cart(state: readonly string[] = [], action: CartAction): readonly string[] {
  switch (action.type) {
    case ADD:
      return [...state, action.id];
    case CLEAR:
      return [];
    default:
      return state; // Redux also sends its own actions: do not use `never` here
  }
}
console.log(cart(cart(undefined, add("a")), add("b")));
```

```text
[ 'a', 'b' ]
```

## Habits that TypeScript does not like

### An object that grows

```ts
// before:  const params = {}; params.page = 1; if (q) params.q = q;
const q: string | undefined = "tea";
const params: { page: number; q?: string } = { page: 1 };
if (q) params.q = q;

// or in one go
const same = { page: 1, ...(q ? { q } : {}) };
console.log(params, same);
```

```text
{ page: 1, q: 'tea' } { page: 1, q: 'tea' }
```

### Functions with many forms of arguments

```ts
// before: function track(event, data, callback) { if (typeof data === "function") … }
type Data = Record<string, string | number>;
function track(event: string, callback: () => void): void;
function track(event: string, data: Data, callback?: () => void): void;
function track(event: string, dataOrCallback: Data | (() => void), callback?: () => void) {
  const data = typeof dataOrCallback === "function" ? {} : dataOrCallback;
  const done = typeof dataOrCallback === "function" ? dataOrCallback : callback;
  console.log(event, data);
  done?.();
}
track("open", () => console.log("done"));
track("buy", { total: 5 });
```

```text
open {}
done
buy { total: 5 }
```

First describe what exists. Later replace it by an options object.

### Truthy checks that hide a bug

```ts
type Item = { name: string; stock?: number };
const before = (i: Item) => (i.stock ? `${i.stock} left` : "unknown");
const after = (i: Item) => (i.stock !== undefined ? `${i.stock} left` : "unknown");

console.log(before({ name: "Tea", stock: 0 }), "|", after({ name: "Tea", stock: 0 }));
```

```text
unknown | 0 left
```

The type `stock?: number` makes you ask what `0` means. This is one of the bugs that migrations uncover all the time.

### `Object.keys`, `filter(Boolean)` and `reduce`

```ts
const totals = { tea: 3, milk: 5 };
for (const name of Object.keys(totals) as (keyof typeof totals)[]) console.log(name, totals[name]);

const found = [1, null, 2].filter((x) => x !== null);
//    ^? const found: number[]
const byId = [{ id: "a", n: 1 }].reduce<Record<string, number>>((acc, x) => {
  acc[x.id] = x.n;
  return acc;
}, {});
console.log(found, byId);
```

```text
tea 3
milk 5
[ 1, 2 ] { a: 1 }
```

- `Object.keys` gives `string[]` on purpose, because objects can have more keys than their type tells.
- `filter(Boolean)` does not narrow. Write the condition.
- `reduce` with `{}` needs the type argument.

## The entry point

Last, rename `main.jsx` and change `index.html`:

```tsx nocheck norun
// src/main.tsx
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";

const container = document.getElementById("root");
if (!container) throw new Error("#root is missing in index.html");
createRoot(container).render(<StrictMode><App /></StrictMode>);
```

```html norun
<script type="module" src="/src/main.tsx"></script>
```

## Tests and stories

Convert the tests **after** the component. Untouched tests are your proof that the conversion did not change anything.

```tsx nocheck norun
// Button.stories.tsx
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "./Button";

const meta = { component: Button, args: { children: "Save" } } satisfies Meta<typeof Button>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Primary: Story = { args: { variant: "primary" } };
```

## The quick reference

| JavaScript | TypeScript |
|---|---|
| `useState(null)` | `useState<User \| null>(null)` |
| `useState([])` | `useState<Item[]>([])` |
| `useRef()` | `useRef<HTMLInputElement>(null)` or `useRef<T \| undefined>(undefined)` |
| `useReducer(reducer, init)` | Type the reducer: `(s: State, a: Action): State` |
| `useCallback((e) => …)` | `useCallback((e: MouseEvent<HTMLButtonElement>) => …, [])` |
| `createContext()` | `createContext<T \| null>(null)` |
| `forwardRef((props, ref) => …)` | `forwardRef<HTMLInputElement, Props>(…)`, or `ref` as a prop in React 19 |
| `memo(Component)` | Unchanged; generic components need `as typeof Component` |
| `lazy(() => import("./Page"))` | Unchanged; the page needs a default export |
| `React.Children.map(children, …)` | Unchanged; check `isValidElement<Props>(child)` first |
| `cloneElement(child, { active: true })` | `child: ReactElement<{ active?: boolean }>` |
| `(props) => <X {...props} />` | `(props: ComponentProps<typeof X>) => …` |
| `module.exports = …` | `export …` |
| `catch (e) { e.message }` | `e instanceof Error ? e.message : String(e)` |

## Practice

:::question Q1. How do you find the signature for `PropTypes.func.isRequired`?
**Answer:** Look at how the component calls the function and what the parents pass. PropTypes do not record it.
:::

:::question Q2. Which replacement is there for `defaultProps` in function components?
**Answer:** Default values in the destructured parameters. React 19 ignores `defaultProps` on function components.
:::

:::question Q3. Should a class component become a function during the migration?
**Answer:** Not in the same step. Convert it with `Component<Props, State>`. Rewriting is a refactoring with its own risks.
:::

:::question Q4. Why must the reducer's `default` branch return the state and not use `never`?
**Answer:** Redux sends internal actions, such as the one for initialisation, which are not part of your union. With `useReducer`, only your own actions arrive, so `never` is fine there.
:::

:::question Q5. Why does `Object.keys(user)` return `string[]`?
**Answer:** A value may have more properties than its type says. TypeScript does not promise something that could be false.
:::

:::question Q6. When do you convert the tests?
**Answer:** After the component. As long as the old tests are unchanged and green, you know that the behaviour is the same.
:::

:::exercise Translate PropTypes
```jsx norun
Table.propTypes = {
  rows: PropTypes.arrayOf(PropTypes.object).isRequired,
  columns: PropTypes.arrayOf(
    PropTypes.shape({ key: PropTypes.string, title: PropTypes.node }),
  ).isRequired,
  onSort: PropTypes.func,
  sort: PropTypes.oneOf(["asc", "desc", null]),
};
```

**Solution**

```tsx
import type { ReactNode } from "react";

type Row = Record<string, ReactNode>;
type TableProps = {
  rows: Row[];
  columns: { key: string; title: ReactNode }[];
  onSort?: (key: string) => void;
  sort?: "asc" | "desc" | null;
};

export function Table({ rows, columns, onSort, sort }: TableProps) {
  return (
    <table aria-label={sort ? `sorted ${sort}` : undefined}>
      <thead>
        <tr>
          {columns.map((c) => (
            <th key={c.key} onClick={() => onSort?.(c.key)}>
              {c.title}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            {columns.map((c) => (
              <td key={c.key}>{r[c.key]}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function App() {
  return (
    <Table
      columns={[{ key: "name", title: "Name" }, { key: "city", title: "City" }]}
      rows={[{ name: "Ana", city: "Lisbon" }, { name: "Bo", city: <b>Oslo</b> }]}
      onSort={(key) => console.log("sort by", key)}
    />
  );
}
```

`key` had no `isRequired`, but the component cannot work without it. So the type is stricter than the PropTypes were. Later you could make the table generic.
:::

:::exercise Convert a class with a bug
```jsx norun
class Search extends React.Component {
  state = { query: "" };
  onChange = (e) => this.setState({ qeury: e.target.value });
  render() { return <input value={this.state.query} onChange={this.onChange} />; }
}
```

**Solution**

```tsx
import { Component, type ChangeEvent } from "react";

type SearchState = { query: string };

export default class Search extends Component<object, SearchState> {
  state: SearchState = { query: "" };
  onChange = (e: ChangeEvent<HTMLInputElement>) => this.setState({ query: e.target.value });
  // Error: Object literal may only specify known properties, and 'qeury' does not exist
  //        in type 'SearchState | ((prevState: Readonly<SearchState>, props: object) =>
  //        SearchState | Pick<SearchState, "query"> | null) | Pick<...>'.
  oldVersion = () => this.setState({ qeury: "typo" });
  render() {
    return <input value={this.state.query} onChange={this.onChange} />;
  }
}
```

The typo `qeury` made the field impossible to type into. The conversion found it at once.
:::

:::exercise Convert a component that clones its children
```jsx norun
function RadioGroup({ value, onChange, children }) {
  return React.Children.map(children, (child) =>
    React.cloneElement(child, {
      checked: child.props.value === value,
      onChange: () => onChange(child.props.value),
    }),
  );
}
```

**Solution**

```tsx
import { Children, cloneElement, isValidElement, useState, type ReactNode } from "react";

type RadioProps = {
  value: string;
  label: string;
  checked?: boolean;
  onChange?: () => void;
};
const Radio = ({ label, checked = false, onChange }: RadioProps) => (
  <label>
    <input type="radio" checked={checked} onChange={onChange} /> {label}
  </label>
);

type RadioGroupProps = {
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
};
function RadioGroup({ value, onChange, children }: RadioGroupProps) {
  return Children.map(children, (child) => {
    if (!isValidElement<RadioProps>(child)) return child;
    const own = child.props.value;
    return cloneElement(child, { checked: own === value, onChange: () => onChange(own) });
  });
}

export default function App() {
  const [size, setSize] = useState("s");
  return (
    <RadioGroup value={size} onChange={setSize}>
      <Radio value="s" label="Small" />
      <Radio value="l" label="Large" />
    </RadioGroup>
  );
}
```

`isValidElement<RadioProps>` skips text and `null`, which crashed the old version. The type argument is a claim that nobody checks, and so a context would be a better design later.
:::

:::remember
- PropTypes translate almost word for word. Only `func`, `object` and `any` need research.
- Turn `defaultProps` into default parameters.
- Classes: `Component<Props, State>`, and declare each field.
- Typical finds: `0` treated as missing, typos in state, `null` children.
- Components first, their tests afterwards, the entry point last.
:::
