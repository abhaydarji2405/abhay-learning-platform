# Typing Props and Children

:::goals
- Type required, optional, default and callback props
- Choose the right type for `children` and for slots
- Accept every native attribute of an HTML element with `ComponentProps`
- Pass `className`, `style` and `ref` through correctly
- Decide whether to use `React.FC`
- Avoid the common design mistakes in prop types
:::

## Props are a function's parameters

:::eli10 The order form at the bakery
Name of the cake: required. Message on top: optional. Size: small, medium or large, nothing else. A good order form makes it impossible to order nonsense. A props type is the order form of a component.
:::

```tsx
type BadgeProps = {
  label: string;
  tone?: "info" | "success" | "danger"; // optional, only these words
  count?: number;
  onDismiss?: () => void; // an optional callback
};

function Badge({ label, tone = "info", count, onDismiss }: BadgeProps) {
  return (
    <span data-tone={tone}>
      {label}
      {count !== undefined && ` (${count})`}
      {onDismiss && (
        <button onClick={onDismiss} aria-label={`Dismiss ${label}`}>
          ×
        </button>
      )}
    </span>
  );
}

export default function App() {
  return (
    <p>
      <Badge label="New" />{" "}
      <Badge label="Errors" tone="danger" count={0} onDismiss={() => {}} />
    </p>
  );
}
```

- Give defaults in the destructuring. `defaultProps` no longer works for function components in React 19.
- `count !== undefined` and not `count &&`: with `count && …`, React would render a lonely `0`.
- Name callbacks `onSomething`, and describe what happened, not what the parent should do.

### `type` or `interface` for props?

Both work. Use `type` if you want unions of props (you will, in the patterns chapter), and be consistent.

## `children` and slots

```tsx
import type { ReactElement, ReactNode } from "react";

type PanelProps = {
  title: ReactNode;          // text or an element
  actions?: ReactNode;       // a "slot": the caller decides what goes there
  children: ReactNode;
};

function Panel({ title, actions, children }: PanelProps) {
  return (
    <section>
      <header>
        <h3>{title}</h3> {actions}
      </header>
      {children}
    </section>
  );
}

type TooltipProps = { text: string; children: ReactElement }; // exactly one element
const Tooltip = ({ text, children }: TooltipProps) => <span title={text}>{children}</span>;

export default function App() {
  return (
    <Panel title={<em>Team</em>} actions={<button>Add</button>}>
      <Tooltip text="Lead">
        <b>Ana</b>
      </Tooltip>
      {["Bo", "Cy"].map((n) => <div key={n}>{n}</div>)}
    </Panel>
  );
}
```

| You want | Type |
|---|---|
| Anything renderable (the normal case) | `ReactNode` |
| Exactly one element, for example to clone it | `ReactElement` |
| Only text | `string` |
| A function that renders (a render prop) | `(item: Item) => ReactNode` |
| A component to be rendered by you | `ComponentType<Props>` |

:::warning You cannot demand "only `<Tab>` as children"
Every JSX expression has the same type, so `children: ReactElement<TabProps>` is not enforced. If the structure matters, take data instead: `tabs={[{ label, content }]}`.
:::

## Accept everything a `<button>` accepts

:::eli10 The same socket, with a nicer lamp
If you build a nicer lamp, keep the normal plug. Then people can use it in every socket, just like the old one.
:::

Do not list `disabled`, `type`, `aria-label`, `onFocus` … yourself. Take the props of the element and add yours:

```tsx
import type { ComponentProps } from "react";

type ButtonProps = ComponentProps<"button"> & {
  variant?: "primary" | "ghost";
  loading?: boolean;
};

function Button({
  variant = "primary",
  loading,
  disabled,
  className,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || loading}
      className={["btn", `btn-${variant}`, className].filter(Boolean).join(" ")}
    >
      {loading ? "Please wait…" : children}
    </button>
  );
}

export default function App() {
  return (
    <form>
      <Button onClick={(e) => console.log(e.currentTarget.textContent)}>Save</Button>{" "}
      <Button variant="ghost" loading aria-label="Uploading">
        Upload
      </Button>
    </form>
  );
}
```

Details that matter:

- `{...rest}` comes **after** your defaults and **before** the props that must win.
- Take `className` out and combine it, or the caller's classes would replace yours.
- In React 19, `ref` is an ordinary prop and part of `ComponentProps`, so it is forwarded by `...rest` too. `forwardRef` is no longer needed for new components.

### Replace a native prop

If your prop has the same name but another type, remove the original first:

```tsx
import type { ComponentProps } from "react";

type NumberFieldProps = Omit<ComponentProps<"input">, "value" | "onChange" | "type"> & {
  value: number;
  onChange: (value: number) => void;
};

function NumberField({ value, onChange, ...rest }: NumberFieldProps) {
  return (
    <input
      {...rest}
      type="number"
      value={value}
      onChange={(e) => onChange(e.currentTarget.valueAsNumber || 0)}
    />
  );
}

export default function App() {
  return <NumberField value={5} min={0} onChange={(n) => console.log(n + 1)} />;
}
```

With a plain `&`, `onChange` would have to be both functions at once, and nobody could call it properly.

### Props of a component you did not write

```tsx
import type { ComponentProps } from "react";

const Avatar = (props: { src: string; size?: 24 | 48 }) => (
  <img src={props.src} width={props.size ?? 24} alt="" />
);

type AvatarProps = ComponentProps<typeof Avatar>;
//   ^? type AvatarProps = {
//          src: string;
//          size?: 24 | 48;
//      }
type Size = NonNullable<AvatarProps["size"]>;
//   ^? type Size = 24 | 48

export const big: Size = 48;
export default Avatar;
```

## `style` and data attributes

```tsx
import type { CSSProperties } from "react";

const box: CSSProperties = { padding: 12, borderRadius: 8, textAlign: "center" };

// CSS variables are not in the type, so extend it once
type CSSVars = CSSProperties & Record<`--${string}`, string | number>;
const themed: CSSVars = { "--accent": "#c6f24e", color: "var(--accent)" };

// Error: Type '"middle"' is not assignable to type 'TextAlign | undefined'.
export const wrong: CSSProperties = { textAlign: "middle" };

export default function App() {
  return <div style={{ ...box, ...themed }} data-testid="box">Styled</div>;
}
```

Attributes that begin with `data-` are always allowed in JSX.

## `React.FC`: yes or no?

```tsx
import type { FC, ReactNode } from "react";

type CardProps = { title: string; children?: ReactNode };

const CardA: FC<CardProps> = ({ title, children }) => <div>{title}{children}</div>;
function CardB({ title, children }: CardProps) {
  return <div>{title}{children}</div>;
}
export { CardA, CardB };
```

Both are correct. Since the types for React 18, `FC` no longer adds `children` behind your back, which was the main complaint. What remains: `FC` cannot be used for **generic** components, and it is more to type. Most code bases annotate the parameter, as in `CardB`. Do not spend time changing working code from
one to the other.

## Designing good props

:::eli10 A remote with too many buttons
A remote with fifty buttons is hard to use and easy to press wrong. The best remotes have a few buttons that always make sense.
:::

| Instead of | Use |
|---|---|
| `isPrimary`, `isDanger`, `isGhost` booleans | `variant: "primary" \| "danger" \| "ghost"` |
| `data: any` | The exact type, or a generic |
| `user: User` when only the name is shown | `name: string` |
| `onChange: Function` | `onChange: (value: string) => void` |
| `items?: Item[]` with a check everywhere | `items: Item[]` and let the parent pass `[]` |
| Ten optional props for two different modes | A discriminated union |

`Function` and `any` switch checking off exactly where a component needs it the most, which is at its border.

## Practice

:::question Q1. Which type should `children` have by default?
**Answer:** `ReactNode`. It covers elements, text, numbers, arrays, fragments, `null` and booleans.
:::

:::question Q2. How do you let your `Input` accept every attribute that `<input>` accepts?
**Answer:** `type InputProps = ComponentProps<"input"> & { … }`, then spread the rest onto the element with `{...rest}`.
:::

:::question Q3. Why `Omit<ComponentProps<"input">, "onChange">` before you add your own `onChange`?
**Answer:** An intersection would require a function that fits both signatures. Removing the native one first replaces it.
:::

:::question Q4. What does this render when `items` is empty?
```tsx nocheck norun
{items.length && <List items={items} />}
```
**Answer:** `0`. The expression evaluates to the number `0`, which React renders. TypeScript does not complain, because a number is a valid `ReactNode`. Write `items.length > 0 && …`.
:::

:::question Q5. Do you still need `forwardRef` in React 19?
**Answer:** Not for new components. `ref` is a normal prop of function components. You will still see `forwardRef` in older code and libraries, and it works.
:::

:::question Q6. Why is `onSave: Function` a bad prop type?
**Answer:** `Function` accepts any function and calling it returns `any`. Neither the arguments nor the result are checked. Write the signature.
:::

:::exercise An `IconButton` that must be accessible
Build `IconButton` with an `icon` and a **required** `label` that becomes `aria-label`. It accepts all other button props, but not `children` or `aria-label`.

**Solution**

```tsx
import type { ComponentProps, ReactNode } from "react";

type IconButtonProps = Omit<ComponentProps<"button">, "children" | "aria-label"> & {
  icon: ReactNode;
  label: string;
};

function IconButton({ icon, label, ...rest }: IconButtonProps) {
  return (
    <button type="button" title={label} {...rest} aria-label={label}>
      {icon}
    </button>
  );
}

// Error: Property 'label' is missing in type '{ icon: string; }' but required in type '{
//        icon: ReactNode; label: string; }'.
export const wrong = <IconButton icon="🗑" />;

export default function App() {
  return <IconButton icon="🗑" label="Delete" onClick={() => console.log("deleted")} />;
}
```

The type system enforces an accessibility rule that people usually forget.
:::

:::exercise A `Stack` layout component
Build `Stack` with `gap` limited to 4, 8, 16 or 24, `direction` row or column, and all props of a `div`.

**Solution**

```tsx
import type { ComponentProps } from "react";

type StackProps = ComponentProps<"div"> & {
  gap?: 4 | 8 | 16 | 24;
  direction?: "row" | "column";
};

function Stack({ gap = 8, direction = "column", style, ...rest }: StackProps) {
  return <div {...rest} style={{ display: "flex", flexDirection: direction, gap, ...style }} />;
}

export default function App() {
  return (
    <Stack direction="row" gap={16} id="toolbar">
      <button>One</button>
      <button>Two</button>
    </Stack>
  );
}
```

Limiting `gap` to a scale keeps the design consistent. `children` comes along inside `rest`.
:::

:::exercise Replace the booleans
Rewrite the props so that contradictory combinations cannot be written.

```tsx nocheck norun
type AlertProps = { text: string; isError?: boolean; isSuccess?: boolean; isWarning?: boolean };
```

**Solution**

```tsx
type Tone = "error" | "success" | "warning" | "info";
type AlertProps = { text: string; tone?: Tone };

const ICON: Record<Tone, string> = { error: "✖", success: "✔", warning: "⚠", info: "ℹ" };

function Alert({ text, tone = "info" }: AlertProps) {
  return (
    <p role={tone === "error" ? "alert" : "status"}>
      {ICON[tone]} {text}
    </p>
  );
}

export default function App() {
  return (
    <>
      <Alert text="Saved" tone="success" />
      <Alert text="Could not connect" tone="error" />
    </>
  );
}
```

Three booleans had eight combinations. One union has four, and all of them make sense. `Record<Tone, string>` forces you to add an icon for each new tone.
:::

:::remember
- Annotate the props parameter and put defaults in the destructuring.
- `children: ReactNode` by default. Use named slots for more than one place.
- `ComponentProps<"button">` plus `...rest` gives you all native attributes and `ref`.
- Use `Omit` before you replace a native prop.
- Prefer a `variant` union to several booleans, and never use `any` or `Function` in props.
:::
