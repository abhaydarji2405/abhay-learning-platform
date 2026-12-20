# Component Architecture and Design Systems

:::goals
- Organise components in layers: primitives, composites, features and pages
- Separate presentational components from smart (container) components — and know the modern hook-based version
- Design reusable component APIs: naming, composition, controlled vs uncontrolled, polymorphism and prop forwarding
- Build design tokens and theming with CSS custom properties, including dark mode
- Build, document, test, version and publish a component library with Storybook and Changesets
- Use headless UI libraries (Radix, React Aria) and bake accessibility into the system
:::

## Component Layers

:::eli10 Kitchen ingredients to full meals
A kitchen has basic ingredients (flour, eggs, sugar). You mix them into simple things (dough, batter). Those become dishes (a cake). Dishes are served as a full meal on a table. You never put raw flour on the dinner table, and the flour doesn't know it'll become a birthday cake. Components work the same way: small, simple pieces combine into bigger ones.
:::

```mermaid
flowchart TD
  P["Pages: CheckoutPage"] --> F["Feature components: PaymentForm, CartSummary"]
  F --> C["Composites: FormField, Card, Dialog, DataTable"]
  C --> PR["Primitives: Button, Input, Text, Stack, Icon"]
  PR --> T["Design tokens: colour, spacing, type"]
```

| Layer | Knows about business? | Fetches data? | Lives in |
|---|---|---|---|
| Tokens | No | No | `packages/tokens` |
| Primitives | No | No | `packages/ui` |
| Composites | No | No | `packages/ui` |
| Feature components | Yes | Sometimes (via hooks) | `features/*` |
| Pages | Yes | Yes (route loaders, queries) | `pages/*` or `app/` routes |

Rules that keep layers healthy:

- **Lower layers never import upper layers.** A `Button` never imports `useCart`.
- **Primitives are dumb and flexible.** They accept `className`, forward refs and pass through native props.
- **Business words appear only from the feature layer up.** `Card` is fine in `ui`; `ProductCard` belongs to a feature or entity.

## Presentational vs Smart Components

:::eli10 The puppet and the puppeteer
A puppet looks great and moves, but it doesn't decide anything. The puppeteer decides what happens and pulls the strings. A presentational component is the puppet: it shows things based on props. A smart component is the puppeteer: it gets data and decides what to pass down.
:::

The classic pattern (Dan Abramov, 2015):

- **Presentational**: receives data and callbacks via props, renders UI, no data fetching, easy to put in Storybook.
- **Smart / container**: fetches data, holds state, passes props to presentational components.

```tsx
// Presentational — pure UI, trivially testable in Storybook
type UserListViewProps = {
  users: { id: string; name: string }[];
  onSelect: (id: string) => void;
};

export function UserListView({ users, onSelect }: UserListViewProps) {
  return (
    <ul>
      {users.map((u) => (
        <li key={u.id}>
          <button onClick={() => onSelect(u.id)}>{u.name}</button>
        </li>
      ))}
    </ul>
  );
}
```

```tsx
// Smart — owns data and behaviour
export function UserList() {
  const { data = [] } = useUsers();
  const navigate = useNavigate();
  return <UserListView users={data} onSelect={(id) => navigate(`/users/${id}`)} />;
}
```

:::concept The modern take: hooks replaced most containers
Dan Abramov later said he no longer recommends splitting every component this way, because **custom hooks** now carry the "smart" logic. Today the useful idea is: keep components that belong to the design system or are reused widely **presentational**, and put data logic in hooks (`useUsers`) that feature components call. With React Server Components (React 19, Next.js App Router), the split appears naturally again: a server component fetches data and passes it to client components for interactivity. The Advanced React volume (Volume 3) covers RSC in detail.
:::

## Designing Reusable Component APIs

:::eli10 A good remote control
A good TV remote has the buttons you need, named clearly, in the place you expect. It doesn't have 80 tiny buttons for every possible thing. And it works with any TV of that brand. A good component API is the same: few clear props, familiar names, and it plays well with others.
:::

### 1. Naming props

- Follow **HTML and platform names** where they exist: `disabled`, `value`, `onChange`, `type`, `href`, `placeholder`.
- Booleans read as states: `isLoading` or `loading`, `open`, `selected`. Pick one style per library and stick to it.
- Events are `onSomething`: `onOpenChange`, `onValueChange`. Handlers inside are `handleSomething`.
- Visual options are **enums, not booleans**: `variant="primary" | "secondary" | "danger"` instead of `primary`, `secondary`, `danger` booleans that can conflict.
- Size: `size="sm" | "md" | "lg"`.

```tsx
// Avoid: conflicting booleans
<Button primary danger small />

// Prefer: one variant, one size
<Button variant="danger" size="sm" />
```

### 2. Composition over configuration

:::eli10 Lego, not a giant toy with switches
A toy with 40 switches can do only what its maker imagined. A bag of Lego can build things nobody imagined. Composition means giving people pieces to put together instead of one big thing with lots of switches.
:::

```tsx
// Configuration: every new need adds a prop
<Card
  title="Plan"
  subtitle="Monthly"
  image="/pro.png"
  footerButtons={[{ label: "Buy", onClick: buy }]}
  showBadge
  badgeText="Popular"
/>
```

```tsx
// Composition: callers assemble the parts they need
<Card>
  <Card.Media src="/pro.png" alt="" />
  <Card.Header>
    <Card.Title>Plan</Card.Title>
    <Badge>Popular</Badge>
  </Card.Header>
  <Card.Body>Monthly</Card.Body>
  <Card.Footer>
    <Button onClick={buy}>Buy</Button>
  </Card.Footer>
</Card>
```

The compound component pattern (Advanced React, Volume 3) shares state between parts through context. Composition keeps the core component small and lets callers handle odd cases without new props.

### 3. Controlled vs uncontrolled — support both

A reusable input-like component should work **uncontrolled** (it keeps its own state, with a `defaultValue`) and **controlled** (parent owns state via `value` + `onChange`). Here is a reusable hook for that:

```tsx
import { useCallback, useState } from "react";

export function useControllableState<T>({
  value,
  defaultValue,
  onChange,
}: {
  value?: T;
  defaultValue: T;
  onChange?: (v: T) => void;
}) {
  const [internal, setInternal] = useState(defaultValue);
  const isControlled = value !== undefined;
  const current = isControlled ? value : internal;

  const setValue = useCallback(
    (next: T) => {
      if (!isControlled) setInternal(next);
      onChange?.(next);
    },
    [isControlled, onChange],
  );

  return [current, setValue] as const;
}
```

```tsx
type ToggleProps = {
  pressed?: boolean;
  defaultPressed?: boolean;
  onPressedChange?: (p: boolean) => void;
  children: React.ReactNode;
};

export function Toggle({ pressed, defaultPressed = false,
  onPressedChange, children }: ToggleProps) {
  const [on, setOn] = useControllableState({
    value: pressed, defaultValue: defaultPressed, onChange: onPressedChange,
  });
  return (
    <button aria-pressed={on} onClick={() => setOn(!on)}>{children}</button>
  );
}

// Uncontrolled
<Toggle defaultPressed>Bold</Toggle>
// Controlled
<Toggle pressed={bold} onPressedChange={setBold}>Bold</Toggle>
```

:::warning Switching between controlled and uncontrolled
If `value` starts as `undefined` and later becomes a string, the component flips from uncontrolled to controlled. React warns about this for native inputs. In your own components, decide based on the first render, or document that `value` must never be `undefined` when controlled (use `""` or `null` for "empty").
:::

### 4. Forwarding props, refs and `className`

Primitives should feel like the native element they wrap.

```tsx
// React 19: ref is a normal prop for function components — no forwardRef needed
import type { ComponentPropsWithRef } from "react";
import clsx from "clsx";
import styles from "./Button.module.css";

type ButtonProps = ComponentPropsWithRef<"button"> & {
  variant?: "primary" | "secondary" | "danger";
  size?: "sm" | "md" | "lg";
};

export function Button({
  variant = "primary",
  size = "md",
  className,
  type = "button",          // safer default than the HTML default "submit"
  ...rest                    // includes ref, onClick, aria-*, data-*, disabled
}: ButtonProps) {
  return (
    <button
      type={type}
      className={clsx(styles.button, styles[variant], styles[size], className)}
      {...rest}
    />
  );
}
```

:::note Before React 19
In React 18 and earlier, function components needed `forwardRef` to receive a `ref`. React 19 made `ref` a regular prop; `forwardRef` still works but will be deprecated in a future version. Libraries that support React 18 still use `forwardRef`.
:::

:::tip Merge, don't overwrite
When a component sets its own `onClick` or `className` **and** accepts one from the caller, merge them: call both handlers, join both class names. Overwriting the caller's handler is a classic bug in reusable components.
:::

### 5. Polymorphism: the `as` prop and `asChild`

Sometimes a "Button" should render as a link: `<Button as="a" href="/pricing">`. Two common patterns:

**The `as` prop** — the component renders whatever element you pass:

```tsx
import type { ComponentPropsWithoutRef, ElementType } from "react";

type TextProps<E extends ElementType> = {
  as?: E;
  tone?: "default" | "muted";
} & Omit<ComponentPropsWithoutRef<E>, "as">;

export function Text<E extends ElementType = "span">(
  { as, tone = "default", ...rest }: TextProps<E>,
) {
  const Component = as ?? "span";
  return <Component data-tone={tone} {...rest} />;
}

<Text as="h1">Title</Text>
<Text as="label" htmlFor="email">Email</Text>   // htmlFor is type-checked
```

**The `asChild` / `Slot` pattern** (popularised by Radix) — the component merges its props onto its single child:

```tsx
import { Slot } from "@radix-ui/react-slot";

function Button({ asChild, ...props }: { asChild?: boolean } & ButtonProps) {
  const Comp = asChild ? Slot : "button";
  return <Comp className="btn" {...props} />;
}

// Renders an <a> with the button's styles and behaviour
<Button asChild>
  <Link to="/pricing">See pricing</Link>
</Button>
```

:::concept Why `asChild` is gaining ground
Typed `as` props get complicated (generic types for every element, ref types, router links with their own props). `asChild` keeps the child's own type checking: the `Link` checks its own `to` prop. It also composes: several `asChild` wrappers can stack behaviours on one element. The trade-off is that the child must accept and spread props and ref.
:::

### 6. API design checklist

| Check | Why |
|---|---|
| Spreads `...rest` onto the root element | Callers can add `aria-*`, `data-*`, `id`, events |
| Accepts `className` (and merges it) | Layout tweaks without forking |
| Accepts `ref` | Focus management, measuring, popovers |
| Uses platform names | Less to learn |
| Enums for variants | No impossible combinations |
| Supports controlled and uncontrolled | Works in forms and in complex state |
| Has accessible defaults | `type="button"`, labels, focus ring |
| Small surface area | Easier to keep stable |

## Design Tokens

:::eli10 The paint box everyone shares
Imagine every artist in a school could mix their own blue. You'd get 40 slightly different blues. Instead, the school gives everyone the same paint box with named colours: "Sky blue", "Night blue". Design tokens are that shared paint box — named colours, spacings and font sizes everybody uses.
:::

A **design token** is a named design decision stored as data: `color.primary = #2563eb`, `space.4 = 16px`. Tokens are the single source of truth shared by design tools (Figma variables) and code.

Tokens usually have **tiers**:

| Tier | Example | Meaning |
|---|---|---|
| Primitive (core) | `blue-600: #2563eb` | The raw palette. No meaning. |
| Semantic (alias) | `color-action-primary: {blue-600}` | A role in the UI |
| Component | `button-primary-bg: {color-action-primary}` | One component's use |

Components use **semantic** tokens, never primitives. Then a theme swaps semantic values without touching components.

### Tokens as CSS custom properties

```css
/* tokens.css — generated from JSON by a tool like Style Dictionary */
:root {
  /* primitives */
  --blue-600: #2563eb;
  --blue-400: #60a5fa;
  --gray-50: #f9fafb;
  --gray-900: #111827;

  /* semantic (light theme) */
  --color-bg: var(--gray-50);
  --color-text: var(--gray-900);
  --color-action: var(--blue-600);

  /* spacing scale (4px base) */
  --space-1: 0.25rem;
  --space-2: 0.5rem;
  --space-4: 1rem;
  --space-8: 2rem;

  /* typography */
  --font-sans: "Inter", system-ui, sans-serif;
  --text-sm: 0.875rem;
  --text-md: 1rem;
  --text-lg: 1.25rem;
  --radius-md: 0.5rem;
}
```

```css
/* Button.module.css */
.button {
  font-family: var(--font-sans);
  font-size: var(--text-md);
  padding: var(--space-2) var(--space-4);
  border-radius: var(--radius-md);
}
.primary {
  background: var(--color-action);
  color: white;
}
```

### Tokens as data

```json
// tokens/color.json (W3C Design Tokens Community Group format)
{
  "color": {
    "blue": {
      "600": { "$type": "color", "$value": "#2563eb" }
    },
    "action": {
      "primary": { "$type": "color", "$value": "{color.blue.600}" }
    }
  }
}
```

A build tool such as **Style Dictionary** (v4+ supports the DTCG format) turns this JSON into CSS variables, a TypeScript object, iOS and Android values — one source, many platforms.

:::note DTCG specification
The W3C Design Tokens Community Group format (`$type`, `$value`, `{alias}` references) reached its first stable version in 2025. Figma variables, Tokens Studio and Style Dictionary can import and export it, so designers and developers can share one file.
:::

## Theming and Dark Mode

:::eli10 Day and night lighting
A theatre uses the same stage and the same actors for a day scene and a night scene. Only the lights change. Theming is changing the "lights" (token values) while the components stay the same.
:::

Because components use semantic variables, a theme is just a different set of values:

```css
/* Dark theme overrides semantic tokens only */
[data-theme="dark"] {
  --color-bg: var(--gray-900);
  --color-text: var(--gray-50);
  --color-action: var(--blue-400);
  color-scheme: dark;   /* native form controls and scrollbars go dark too */
}

/* Respect the OS setting when the user hasn't chosen */
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    --color-bg: var(--gray-900);
    --color-text: var(--gray-50);
    --color-action: var(--blue-400);
    color-scheme: dark;
  }
}
```

```tsx
// ThemeProvider.tsx
import { createContext, use, useEffect, useState } from "react";

type Theme = "light" | "dark" | "system";
const ThemeCtx = createContext<{ theme: Theme; setTheme: (t: Theme) => void } | null>(
  null,
);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<Theme>(
    () => (localStorage.getItem("theme") as Theme) ?? "system",
  );

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", theme);
    localStorage.setItem("theme", theme);
  }, [theme]);

  return <ThemeCtx value={{ theme, setTheme }}>{children}</ThemeCtx>;
}

export const useTheme = () => {
  const ctx = use(ThemeCtx);
  if (!ctx) throw new Error("useTheme must be inside ThemeProvider");
  return ctx;
};
```

:::warning The dark-mode flash
If the theme is applied in a React effect, the page first paints in light mode, then flips — a "flash of incorrect theme". With SSR it's even more visible. Fix it with a tiny **blocking inline script** in the `<head>` that reads `localStorage` and sets `data-theme` before first paint. Libraries such as `next-themes` do exactly this. Also, `localStorage` doesn't exist on the server — guard it in SSR code.
:::

```html
<script>
  try {
    const t = localStorage.getItem("theme");
    if (t === "light" || t === "dark") {
      document.documentElement.setAttribute("data-theme", t);
    }
  } catch {}
</script>
```

:::tip Multi-brand theming
The same trick scales to brands: `[data-brand="acme"]` overrides semantic tokens. A white-label product can serve 20 brands from one component library. Keep the number of semantic tokens manageable (dozens, not thousands) so each brand theme stays reviewable.
:::

## Headless UI Libraries

:::eli10 A car without the paint job
A headless library gives you a car with a perfect engine, brakes and steering — but no paint and no seats covers. You choose how it looks. The hard, dangerous parts (brakes = keyboard handling, accessibility) are done properly by experts.
:::

Building an accessible combobox, menu or dialog from scratch is hard: focus trapping, keyboard navigation, ARIA roles, screen-reader announcements, typeahead, scroll locking, portals. **Headless** libraries provide the behaviour and accessibility with **no styles**, so your design system controls the look.

| Library | Style | Notes |
|---|---|---|
| Radix Primitives | Unstyled components, `asChild` | Very popular; basis of shadcn/ui |
| React Aria (Adobe) | Hooks and components | Deep a11y and i18n; `react-aria-components` |
| Headless UI (Tailwind Labs) | Unstyled components | Smaller set, Tailwind-friendly |
| Base UI (from MUI/Radix authors) | Unstyled components | Newer; 1.0 released in 2025 |
| Ariakit | Components and hooks | Strong a11y focus |

```tsx
// A Dialog using Radix, styled with our tokens via CSS Modules
import * as Dialog from "@radix-ui/react-dialog";
import styles from "./ConfirmDialog.module.css";

export function ConfirmDialog(
  { onConfirm, children }: { onConfirm: () => void; children: React.ReactNode },
) {
  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>{children}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className={styles.overlay} />
        <Dialog.Content className={styles.content}>
          <Dialog.Title>Delete project?</Dialog.Title>
          <Dialog.Description>This cannot be undone.</Dialog.Description>
          <Dialog.Close asChild><button>Cancel</button></Dialog.Close>
          <button onClick={onConfirm}>Delete</button>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
```

Radix handles: focus trap inside the dialog, `Esc` to close, returning focus to the trigger, `aria-labelledby`/`aria-describedby` wiring, scroll lock and click-outside.

:::concept shadcn/ui: copy, don't install
shadcn/ui is not a package you install as a dependency. A CLI **copies** component source (built on Radix or Base UI, styled with Tailwind) into your repo. You own and edit the code. That's great for customisation and terrible if you wanted automatic upstream fixes — you take on maintenance. It's a valid "design system starter" strategy for product teams.
:::

## Accessibility Built In

:::eli10 Ramps built into the building
It's much cheaper to build a ramp when you build a school than to add one later. If every door in the design system already has a ramp, every building made from it is accessible automatically.
:::

The design system is the best place for accessibility because one fix reaches every screen. Bake in:

- **Semantic elements** by default: `<button>` not `<div onClick>`; `<a href>` for navigation.
- **Visible focus**: a `:focus-visible` ring that meets contrast (WCAG 2.2 adds focus-appearance and "focus not obscured" criteria).
- **Colour contrast** baked into tokens: 4.5:1 for normal text, 3:1 for large text and UI components.
- **Labels required by type**: make `label` or `aria-label` required in the `IconButton` props.
- **Target size**: at least 24×24 CSS px (WCAG 2.2 AA, 2.5.8).
- **Reduced motion**: respect `prefers-reduced-motion` in animations.

```tsx
// Type system enforces an accessible name
type IconButtonProps = Omit<ComponentPropsWithRef<"button">, "children"> & {
  icon: React.ReactNode;
  label: string;      // required: becomes aria-label
};

export function IconButton({ icon, label, ...rest }: IconButtonProps) {
  return (
    <button type="button" aria-label={label} {...rest}>
      <span aria-hidden="true">{icon}</span>
    </button>
  );
}
```

```css
.button:focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}
@media (prefers-reduced-motion: reduce) {
  * { animation-duration: 0.01ms !important; transition-duration: 0.01ms !important; }
}
```

Chapter 14 covers accessibility as architecture in more depth.

## Building a Component Library

:::eli10 A shop that sells your Lego bricks
Once you've designed great bricks, other teams want them. A component library is a little shop: it shows every brick (Storybook), explains how to use it (docs), checks bricks aren't broken (tests), puts version numbers on boxes (versioning), and ships them to other teams (publishing).
:::

```mermaid
flowchart LR
  A["Tokens JSON"] --> B["Style Dictionary build"]
  B --> C["packages/ui components"]
  C --> D["Storybook docs and tests"]
  D --> E["Visual regression check"]
  E --> F["Changesets version bump"]
  F --> G["Publish to npm registry"]
  G --> H["Product apps upgrade"]
```

### Storybook

Storybook (v8/v9 at the time of writing) renders each component in isolation with **stories** — named examples of states.

```tsx
// Button.stories.tsx — Component Story Format 3
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { Button } from "./Button";

const meta = {
  component: Button,
  args: { children: "Save", onClick: fn() },
  tags: ["autodocs"],           // auto-generated docs page
} satisfies Meta<typeof Button>;
export default meta;

type Story = StoryObj<typeof meta>;

export const Primary: Story = {};
export const Danger: Story = { args: { variant: "danger", children: "Delete" } };
export const Disabled: Story = { args: { disabled: true } };
```

:::note Storybook package names
In Storybook 9, test utilities moved from `@storybook/test` to `storybook/test`, and the framework packages are named like `@storybook/react-vite` or `@storybook/nextjs-vite`. On Storybook 8 use `@storybook/test` and `@storybook/react`. Check the version in your repo.
:::

Stories double as tests:

```tsx
import { expect, userEvent, within } from "storybook/test";

export const ClickCallsHandler: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Save" }));
    await expect(args.onClick).toHaveBeenCalledOnce();
  },
};
```

### Testing a component library

| Test type | Tool | Catches |
|---|---|---|
| Unit / interaction | Vitest + Testing Library, Storybook play functions | Behaviour bugs |
| Accessibility | axe via `@storybook/addon-a11y`, jest-axe / vitest-axe | Missing labels, contrast, roles |
| Visual regression | Chromatic, Playwright screenshots, Loki | Unintended pixel changes |
| Type tests | `tsc`, `expectTypeOf` | Broken public types |

Visual regression is the big one for a design system: a padding change in `Button` might silently shift 300 screens. Snapshot every story, and review diffs in the pull request.

### Versioning with Changesets

**Semantic versioning** for libraries:

- **Patch** (1.4.2 → 1.4.3): bug fix, no API change.
- **Minor** (1.4.3 → 1.5.0): new feature, backwards compatible.
- **Major** (1.5.0 → 2.0.0): breaking change — renamed prop, removed component, changed default.

**Changesets** is a tool for versioning in monorepos. Each PR adds a small markdown file describing the change and its bump type.

```bash
pnpm changeset        # interactive: pick packages + bump type + summary
```

```text
---
"@acme/ui": minor
---

Add `size="xs"` to Button and IconButton.
```

On release, `changeset version` bumps versions and writes `CHANGELOG.md`; `changeset publish` publishes to the registry. The Changesets GitHub Action automates this with a "Version Packages" PR.

### Publishing a library package

```json
// packages/ui/package.json
{
  "name": "@acme/ui",
  "version": "2.3.0",
  "type": "module",
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "import": "./dist/index.js"
    },
    "./styles.css": "./dist/styles.css"
  },
  "files": ["dist"],
  "sideEffects": ["**/*.css"],
  "peerDependencies": {
    "react": "^18.3.0 || ^19.0.0",
    "react-dom": "^18.3.0 || ^19.0.0"
  },
  "scripts": {
    "build": "tsup src/index.ts --format esm --dts && node scripts/copy-css.mjs"
  }
}
```

:::warning React must be a peer dependency
If your library lists `react` under `dependencies`, the app may install **two copies of React**. Hooks then fail with "Invalid hook call" because the library's components use a different React instance. Always put `react` and `react-dom` in `peerDependencies` (and in `devDependencies` for local development). The same rule matters a lot for micro-frontends (Chapter 9).
:::

:::tip Ship ESM, declare side effects
Ship ES modules so apps can tree-shake. Set `"sideEffects"` to `false`, or list only the files that have side effects (like CSS imports), so bundlers can drop unused components. Many libraries also use `"use client"` directives at the top of interactive components so they work in React Server Component apps.
:::

### Governance: who decides what goes in?

- A **design system team** owns the core; product teams **contribute** through a documented process (proposal → design review → PR).
- Components start in a feature, and get **promoted** into the library once 2–3 teams need them.
- Deprecate before removing: mark a prop as deprecated in types (`/** @deprecated use variant */`) and log a dev warning for one major version.

## Practice

:::question Q1. Name the four component layers in this chapter and one rule that keeps them healthy.
**Answer:** Primitives (Button, Input), composites (FormField, Dialog), feature components (PaymentForm) and pages. Key rule: lower layers never import upper layers, and business-specific words and data fetching only appear from the feature layer upward.
:::

:::question Q2. Is the presentational/container pattern still relevant with hooks?
**Answer:** Partly. Hooks took over most "container" logic, so you no longer need a wrapper component for every view. The idea is still useful: keep design-system and widely reused components presentational (props in, UI out), and move data logic into custom hooks. With Server Components the split reappears: server components fetch and pass data to client components.
:::

:::question Q3. Why should variants be enums rather than booleans?
**Answer:** Booleans allow impossible combinations (`primary danger secondary` all true) and the component must guess which wins. An enum (`variant="danger"`) allows exactly one value, is self-documenting and type-checked, and new variants don't add new props.
:::

:::question Q4. What problem do semantic tokens solve that primitive tokens don't?
**Answer:** Primitive tokens name raw values (`blue-600`); semantic tokens name roles (`color-action`). Components that use semantic tokens can be re-themed (dark mode, another brand) by remapping roles to different primitives, without changing any component code.
:::

:::question Q5. What causes the "flash of incorrect theme" and how do you fix it?
**Answer:** The theme is applied after the first paint — for example in a React effect or after hydration — so the page briefly shows the default theme. Fix: set `data-theme` before first paint with a small inline blocking script in `<head>` that reads the saved preference, and use CSS `prefers-color-scheme` for the "system" default.
:::

:::question Q6. Why do teams use headless libraries like Radix or React Aria instead of building everything?
**Answer:** Complex widgets (dialogs, menus, comboboxes, tabs) need focus management, keyboard support, ARIA wiring and screen-reader testing across browsers. Headless libraries provide that tested behaviour with zero styling, so the design system owns the look while getting accessibility right. The cost is a dependency and learning its API.
:::

:::question Q7. Why must `react` be a peer dependency of a component library?
**Answer:** So the app provides the single copy of React. If the library bundles or depends on its own React, the app may load two React instances; hooks called in library components use a different dispatcher and throw "Invalid hook call", and context doesn't cross between the copies.
:::

:::question Q8. What does this render?
```tsx
function Button({ className, ...rest }: React.ComponentProps<"button">) {
  return <button className="btn" {...rest} className={className} />;
}
<Button className="wide">Go</Button>
```
**Answer:** `<button class="wide">Go</button>`. The last `className` wins, so the library's `btn` class is lost. TypeScript also complains about the duplicate attribute in JSX. The fix is to merge: `className={clsx("btn", className)}`.
:::

:::exercise Build a polymorphic `Stack`
Build a `Stack` layout primitive that: renders a `div` by default, accepts an `as` prop, has `gap` from the spacing scale (`1 | 2 | 4 | 8`) and `direction` (`row | column`), and forwards all other props.

**Solution**

```tsx
import type { ComponentPropsWithoutRef, ElementType } from "react";

type Space = 1 | 2 | 4 | 8;

type StackProps<E extends ElementType> = {
  as?: E;
  gap?: Space;
  direction?: "row" | "column";
} & Omit<ComponentPropsWithoutRef<E>, "as">;

export function Stack<E extends ElementType = "div">({
  as,
  gap = 2,
  direction = "column",
  style,
  ...rest
}: StackProps<E>) {
  const Component = as ?? "div";
  return (
    <Component
      style={{
        display: "flex",
        flexDirection: direction,
        gap: `var(--space-${gap})`,
        ...style,
      }}
      {...rest}
    />
  );
}

// Usage
<Stack as="ul" gap={4} direction="row" aria-label="Actions">
  <li>One</li><li>Two</li>
</Stack>
```

Why it works: the generic `E` lets TypeScript check element-specific props; `gap` maps to a token CSS variable so spacing stays on-scale; the caller's `style` is merged last so it can still override.
:::

:::exercise Controlled and uncontrolled `Tabs`
Build a `Tabs` component that accepts either `value`/`onValueChange` (controlled) or `defaultValue` (uncontrolled), using the `useControllableState` hook from this chapter. Use proper ARIA roles.

**Solution**

```tsx
import { createContext, use, useId } from "react";

type Ctx = { value: string; setValue: (v: string) => void; id: string };
const TabsCtx = createContext<Ctx | null>(null);
const useTabs = () => {
  const c = use(TabsCtx);
  if (!c) throw new Error("Tabs parts must be inside <Tabs>");
  return c;
};

export function Tabs({ value, defaultValue = "", onValueChange, children }: {
  value?: string; defaultValue?: string;
  onValueChange?: (v: string) => void; children: React.ReactNode;
}) {
  const [current, setValue] = useControllableState({
    value, defaultValue, onChange: onValueChange,
  });
  const id = useId();
  return <TabsCtx value={{ value: current, setValue, id }}>{children}</TabsCtx>;
}

export function TabList({ children }: { children: React.ReactNode }) {
  return <div role="tablist">{children}</div>;
}

export function Tab({ value, children }: { value: string; children: React.ReactNode }) {
  const t = useTabs();
  const selected = t.value === value;
  return (
    <button role="tab" type="button" id={`${t.id}-tab-${value}`}
      aria-selected={selected} aria-controls={`${t.id}-panel-${value}`}
      tabIndex={selected ? 0 : -1} onClick={() => t.setValue(value)}>
      {children}
    </button>
  );
}

export function TabPanel(
  { value, children }: { value: string; children: React.ReactNode },
) {
  const t = useTabs();
  if (t.value !== value) return null;
  return (
    <div role="tabpanel" id={`${t.id}-panel-${value}`}
      aria-labelledby={`${t.id}-tab-${value}`} tabIndex={0}>
      {children}
    </div>
  );
}
```

Why it works: the hook chooses between parent-owned and internal state; parts share state through context (compound components); `useId` creates stable, SSR-safe IDs to link tabs and panels. A production version would add arrow-key navigation between tabs — or you'd use Radix Tabs or React Aria, which include it.
:::

:::exercise Token-driven theme switch
Write the CSS for semantic tokens `--color-surface`, `--color-text` and `--color-border` with light defaults, a `[data-theme="dark"]` override, and a system default using `prefers-color-scheme`. Then write a `ThemeToggle` button that cycles light → dark → system using the `useTheme` hook from this chapter.

**Solution**

```css
:root {
  --color-surface: #ffffff;
  --color-text: #111827;
  --color-border: #e5e7eb;
  color-scheme: light;
}
[data-theme="dark"] {
  --color-surface: #0b1220;
  --color-text: #f3f4f6;
  --color-border: #1f2937;
  color-scheme: dark;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    --color-surface: #0b1220;
    --color-text: #f3f4f6;
    --color-border: #1f2937;
    color-scheme: dark;
  }
}
body { background: var(--color-surface); color: var(--color-text); }
```

```tsx
const order = ["light", "dark", "system"] as const;

export function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  const next = order[(order.indexOf(theme) + 1) % order.length];
  return (
    <button type="button" onClick={() => setTheme(next)}
      aria-label={`Theme: ${theme}. Switch to ${next}`}>
      {theme}
    </button>
  );
}
```

Why it works: components only reference semantic variables, so flipping `data-theme` re-themes the whole page with no re-render of components. The `:not([data-theme="light"])` guard lets an explicit light choice beat the OS dark setting.
:::

:::remember
- Layer components: tokens → primitives → composites → feature components → pages; lower layers never import upper ones.
- Keep reusable components presentational; put data logic in hooks (or in server components).
- Design APIs like the platform: native prop names, enums for variants, `...rest` spreading, merged `className`, `ref` support.
- Prefer composition (compound components, slots, `asChild`) over growing piles of configuration props.
- Support both controlled and uncontrolled usage for input-like components.
- Design tokens in tiers (primitive → semantic → component); components use semantic tokens; themes remap them via CSS variables.
- Avoid the theme flash with a blocking head script; respect `prefers-color-scheme` and `color-scheme`.
- Use headless libraries (Radix, React Aria, Base UI) for complex widgets and own the styling.
- A component library needs Storybook docs, interaction + a11y + visual tests, semantic versioning via Changesets, ESM output, `sideEffects` and React as a peer dependency.
:::
