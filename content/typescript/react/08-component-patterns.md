# Component Patterns with Types

:::goals
- Make impossible prop combinations impossible with unions
- Build polymorphic components with an `as` prop, and know their cost
- Type render props, compound components and slots
- Type higher-order components
- Build variant systems with `Record`
- Choose the simplest pattern that solves the problem
:::

## Discriminated props

:::eli10 Train ticket or plane ticket
A train ticket has a platform. A plane ticket has a gate. No ticket has both. If the form asks for both, people will fill in nonsense.
:::

A button is sometimes a link. With optional props, everything can be mixed. A union allows only sensible combinations:

```tsx
import type { ReactNode } from "react";

type Common = { children: ReactNode };
type ActionProps =
  | (Common & { href: string; newTab?: boolean; onClick?: never })
  | (Common & { onClick: () => void; href?: never; newTab?: never });

function Action(props: ActionProps) {
  if (props.href !== undefined) {
    return (
      <a href={props.href} target={props.newTab ? "_blank" : undefined} rel="noreferrer">
        {props.children}
      </a>
    );
  }
  return (
    <button type="button" onClick={props.onClick}>
      {props.children}
    </button>
  );
}

export const both = (
  // Error: Type '{ children: string; href: string; onClick: () => void; }' is not
  //        assignable to type 'IntrinsicAttributes & ActionProps'.
  <Action href="/x" onClick={() => {}}>
    Both
  </Action>
);
// Error: Type '{ children: string; }' is not assignable to type 'IntrinsicAttributes &
//        ActionProps'.
export const neither = <Action>Neither</Action>;

export default function App() {
  return (
    <>
      <Action href="/docs" newTab>
        Docs
      </Action>{" "}
      <Action onClick={() => console.log("hi")}>Say hi</Action>
    </>
  );
}
```

`onClick?: never` means "this prop may not be given here". Keep the props in one object until you have checked: if you destructure first, `href` and `onClick` are separate variables and the link between them can get lost.

### "If A, then also B"

```tsx
type Dismissible =
  { dismissible: true; onDismiss: () => void } | { dismissible?: false; onDismiss?: never };

type BannerProps = { text: string } & Dismissible;

function Banner(props: BannerProps) {
  return (
    <p>
      {props.text} {props.dismissible && <button onClick={props.onDismiss}>Close</button>}
    </p>
  );
}
// Error: Type '{ text: string; dismissible: true; }' is not assignable to type
//        'IntrinsicAttributes & BannerProps'.
export const wrong = <Banner text="Sale" dismissible />;

export default function App() {
  return <Banner text="Sale" dismissible onDismiss={() => console.log("closed")} />;
}
```

A warning about `Omit` on unions: `Omit<BannerProps, "text">` merges the union into one object and loses the rule. Use a distributive version: `T extends unknown ? Omit<T, K> : never`.

## Variants with `Record`

```tsx
import type { ComponentProps } from "react";

const VARIANTS = {
  primary: { background: "#3178c6", color: "white" },
  subtle: { background: "#eef2ff", color: "#1e3a8a" },
  danger: { background: "#dc2626", color: "white" },
} satisfies Record<string, React.CSSProperties>;
const SIZES = { sm: 6, md: 10, lg: 14 } as const;

type ButtonProps = ComponentProps<"button"> & {
  variant?: keyof typeof VARIANTS;
  size?: keyof typeof SIZES;
};

function Button({ variant = "primary", size = "md", style, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      style={{ ...VARIANTS[variant], padding: SIZES[size], ...style }}
    />
  );
}

export default function App() {
  return (
    <>
      <Button>Save</Button>{" "}
      <Button variant="subtle" size="sm">
        Cancel
      </Button>{" "}
      <Button variant="danger" size="lg">
        Delete
      </Button>
    </>
  );
}
```

The data is the single source of truth. Add `warning` to `VARIANTS`, and the prop accepts it. Libraries such as `cva` do the same for Tailwind classes. (`React.CSSProperties` works without an import because `@types/react` also declares a global `React` namespace. In modules, an explicit `import type` is clearer.)

## Polymorphic components

:::eli10 One costume, different actors
The same costume can be worn by a singer or a dancer. If the dancer wears it, dance steps are allowed. If the singer wears it, songs are allowed.
:::

`<Text as="label" htmlFor="x">` should be allowed, `<Text as="p" htmlFor="x">` should not:

```tsx
import type { ComponentPropsWithRef, ElementType, ReactNode } from "react";

type TextProps<E extends ElementType> = {
  as?: E;
  size?: "sm" | "lg";
  children?: ReactNode;
} & Omit<ComponentPropsWithRef<E>, "as" | "size" | "children">;

function Text<E extends ElementType = "span">({ as, size = "sm", ...rest }: TextProps<E>) {
  const Tag: ElementType = as ?? "span";
  return <Tag {...rest} data-size={size} />;
}

// Error: Type '{ children: string; as: "p"; href: string; }' is not assignable to type
//        'IntrinsicAttributes & { as?: "p" | undefined; size?: "sm" | "lg" | undefined;
//        children?: ReactNode; } &
//        Omit<DetailedHTMLProps<HTMLAttributes<HTMLParagraphElement>,
//        HTMLParagraphElement>, "as" | ... 1 more ... | "children">'.
export const wrong = <Text as="p" href="/x">Not a link</Text>;

export default function App() {
  return (
    <>
      <Text>Plain</Text> <Text as="h2" size="lg">Title</Text>{" "}
      <Text as="a" href="/docs">Link</Text>
    </>
  );
}
```

The price is high: slower type checking, complicated errors, and autocomplete that is sometimes empty. Many modern libraries use an `asChild` prop or a `render` prop instead, where the caller supplies the element:

```tsx
import { cloneElement, type ReactElement, type ReactNode } from "react";

type StyledProps = { className?: string; children?: ReactNode };
type ChipProps = { render?: ReactElement<StyledProps>; children: ReactNode };

function Chip({ render = <span />, children }: ChipProps) {
  return cloneElement(render, { className: "chip", children });
}

export default function App() {
  return <><Chip>New</Chip> <Chip render={<a href="/tags/ts" />}>TypeScript</Chip></>;
}
```

`<a href="/tags/ts" />` is checked as a normal link, with no type tricks.

## Render props

```tsx
import { useState, type ReactNode } from "react";

type HoverProps = { children: (hovered: boolean) => ReactNode };

function Hover({ children }: HoverProps) {
  const [hovered, setHovered] = useState(false);
  return (
    <span onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}>
      {children(hovered)}
    </span>
  );
}

export default function App() {
  return <Hover>{(h) => <b>{h ? "Hello!" : "Hover me"}</b>}</Hover>;
}
```

`children` can be a function. Hooks have replaced most render props, but they remain useful when the **parent** decides on the markup, as in lists and tables.

## Compound components

:::eli10 A tea set
Cup, saucer and pot belong together. You can arrange them on the table as you like, but they share the same pattern.
:::

```tsx
import { createContext, use, useId, useState, type ReactNode } from "react";

type Ctx = { open: string | null; toggle: (id: string) => void };
const AccordionContext = createContext<Ctx | null>(null);

function Accordion({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<string | null>(null);
  const toggle = (id: string) => setOpen((o) => (o === id ? null : id));
  return <AccordionContext value={{ open, toggle }}>{children}</AccordionContext>;
}

function Item({ title, children }: { title: string; children: ReactNode }) {
  const ctx = use(AccordionContext);
  if (!ctx) throw new Error("Accordion.Item must be inside Accordion");
  const id = useId();
  const isOpen = ctx.open === id;
  return (
    <section>
      <button aria-expanded={isOpen} onClick={() => ctx.toggle(id)}>{title}</button>
      {isOpen && <div>{children}</div>}
    </section>
  );
}
Accordion.Item = Item; // TypeScript understands properties added to a function

export default function App() {
  return (
    <Accordion>
      <Accordion.Item title="What is TypeScript?">JavaScript with types.</Accordion.Item>
      <Accordion.Item title="Is it hard?">Not one step at a time.</Accordion.Item>
    </Accordion>
  );
}
```

The parts share state through a private context. With React Server Components, export the parts separately (`AccordionItem`), because dotted properties do not cross the client border.

## Higher-order components

A higher-order component (HOC) takes a component and returns another one. You will find them in older code, and they can almost always be replaced by a hook:

```tsx
import { useEffect, useState, type ComponentType } from "react";

type Injected = { now: Date };

function withClock<P extends Injected>(Wrapped: ComponentType<P>) {
  return function WithClock(props: Omit<P, keyof Injected>) {
    const [now, setNow] = useState(() => new Date());
    useEffect(() => {
      const id = setInterval(() => setNow(new Date()), 1000);
      return () => clearInterval(id);
    }, []);
    return <Wrapped {...({ ...props, now } as unknown as P)} />;
  };
}

const Clock = ({ now, label }: Injected & { label: string }) => (
  <p>
    {label}: {now.toLocaleTimeString()}
  </p>
);
const LiveClock = withClock(Clock);

export default function App() {
  return <LiveClock label="Local time" />;
}
```

- `P extends Injected`: the wrapped component must accept what the HOC provides.
- `Omit<P, keyof Injected>`: the caller must not pass `now`.
- The assertion is a known limit: the compiler cannot prove that `Omit<P, K>` plus `K` gives `P` again.

## Which pattern when?

| You need | Use |
|---|---|
| Share logic | A custom hook |
| Two modes with different props | Discriminated props |
| Looks and sizes | `variant` with `Record` |
| The caller decides on the element | `render` or `asChild`; `as` only in design systems |
| The caller renders each item | A render prop, often generic |
| Parts that work together | Compound components with context |
| Wrap a component you do not own | A HOC |

## Practice

:::question Q1. What does `onClick?: never` in a union member mean?
**Answer:** The prop may be missing but cannot have a value. It forbids mixing the props of two variants and lets the compiler tell them apart.
:::

:::question Q2. Why check `props.href` before destructuring?
**Answer:** Narrowing works best on the whole object. After a rest or partly destructured pattern, the compiler often no longer knows which union member you have.
:::

:::question Q3. What are the disadvantages of an `as` prop?
**Answer:** Slow type checking, long error messages and weaker autocomplete. A `render` or `asChild` prop reaches the same goal with simple types.
:::

:::question Q4. What does `satisfies Record<string, CSSProperties>` give you that a type annotation does not?
**Answer:** It checks the values and keeps the exact keys, so `keyof typeof VARIANTS` is `"primary" | "subtle" | "danger"` and not `string`.
:::

:::question Q5. Why does a HOC need `Omit<P, keyof Injected>`?
**Answer:** The injected props are supplied by the HOC. The new component must not demand them from the caller.
:::

:::question Q6. How do compound components share state?
**Answer:** Through a context that the parent provides. The parts read it with a checking hook, so they fail with a clear message outside of the parent.
:::

:::exercise Input or textarea
Build `TextField` with `multiline`. With `multiline`, `rows` is allowed. Without it, `type` is allowed.

**Solution**

```tsx
import type { ComponentProps } from "react";

type SingleLine = { multiline?: false; rows?: never } & Omit<
  ComponentProps<"input">,
  "children"
>;
type MultiLine = { multiline: true } & ComponentProps<"textarea">;
type TextFieldProps = { label: string } & (SingleLine | MultiLine);

function TextField({ label, ...props }: TextFieldProps) {
  if (props.multiline) {
    const { multiline: _m, ...rest } = props;
    return (
      <label>
        {label} <textarea {...rest} />
      </label>
    );
  }
  const { multiline: _m, ...rest } = props;
  return (
    <label>
      {label} <input {...rest} />
    </label>
  );
}
// Error: Type '{ label: string; rows: number; }' is not assignable to type
//        'IntrinsicAttributes & TextFieldProps'.
export const wrong = <TextField label="Name" rows={3} />;

export default function App() {
  return (
    <>
      <TextField label="Email" type="email" /> <TextField label="Bio" multiline rows={3} />
    </>
  );
}
```

Taking only the common prop `label` out first keeps the union intact, and `props.multiline` narrows the rest. Without `rows?: never` the mistake would compile, because `rows` exists in one member of the union.
:::

:::exercise A confirm button with a render prop
`Confirm` manages "are you sure?" and lets the caller draw both states.

**Solution**

```tsx
import { useState, type ReactNode } from "react";

type ConfirmApi =
  | { asking: false; ask: () => void }
  | { asking: true; confirm: () => void; cancel: () => void };

function Confirm({
  onConfirm,
  children,
}: {
  onConfirm: () => void;
  children: (api: ConfirmApi) => ReactNode;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking) return children({ asking: false, ask: () => setAsking(true) });
  return children({
    asking: true,
    cancel: () => setAsking(false),
    confirm: () => {
      setAsking(false);
      onConfirm();
    },
  });
}

export default function App() {
  return (
    <Confirm onConfirm={() => console.log("deleted")}>
      {(c) =>
        c.asking ? (
          <>
            Sure? <button onClick={c.confirm}>Yes</button>{" "}
            <button onClick={c.cancel}>No</button>
          </>
        ) : (
          <button onClick={c.ask}>Delete</button>
        )
      }
    </Confirm>
  );
}
```

A discriminated union also works as the argument of a render prop: `confirm` does not exist before the question has been asked.
:::

:::exercise Replace a HOC with a hook
Rewrite `withClock` as `useClock()` and compare the types.

**Solution**

```tsx
import { useEffect, useState } from "react";

function useClock(intervalMs = 1000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

const Clock = ({ label }: { label: string }) => (
  <p>
    {label}: {useClock().toLocaleTimeString()}
  </p>
);
export default function App() {
  return <Clock label="Local time" />;
}
```

No generics, no `Omit`, no assertion. That is why hooks have replaced most HOCs.
:::

:::remember
- Use a union of props when props depend on each other, with `?: never` for forbidden ones.
- Narrow the props object before you destructure it.
- Variants: data with `satisfies`, props with `keyof typeof`.
- `as` props are powerful and costly. Prefer `render` or `asChild`.
- Hooks replace most HOCs and render props, and they are easier to type.
:::
