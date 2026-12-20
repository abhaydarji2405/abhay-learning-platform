# Styling React Apps

:::goals
- Style components with plain global CSS and understand its scaling problems
- Use CSS Modules for locally scoped class names
- Set up and use Tailwind CSS v4 with Vite
- Understand CSS-in-JS (styled-components, Emotion) and its Server Components caveat
- Know when inline styles are the right tool
- Build conditional class names cleanly with `clsx`
- Compare approaches in one table and preview design tokens
:::

## The Styling Problem

:::eli10 Name tags at a big school
In a small class, calling "Sam!" works because there is only one Sam. In a school of
2,000 kids, there are ten Sams, and everybody turns around. CSS class names are like
first names: in a big app, two teams both write `.button` or `.title`, and their styles
clash. Each styling approach in this chapter is a different way to give every class
a unique full name.
:::

CSS was designed for documents, where every rule is **global**. In a component-based
app with hundreds of components and many developers, global CSS causes:

- **Name collisions**: two `.card` rules overwrite each other.
- **Specificity wars**: people add `!important` and long selectors to win.
- **Dead code fear**: nobody dares delete a rule because something might use it.
- **No link to components**: hard to know which CSS belongs to which component.

React itself has no opinion on styling. Any approach that produces CSS works. Let us
look at the main options.

## Plain CSS (Global Stylesheets)

```css
/* src/components/Button.css */
.btn {
  padding: 0.5rem 1rem;
  border-radius: 0.5rem;
  border: none;
  cursor: pointer;
}
.btn-primary { background: #4f46e5; color: white; }
.btn-ghost { background: transparent; color: #4f46e5; }
```

```jsx
// src/components/Button.jsx
import "./Button.css"; // Vite injects it into the page

export function Button({ variant = "primary", children, ...rest }) {
  return (
    <button className={`btn btn-${variant}`} {...rest}>
      {children}
    </button>
  );
}
```

Importing a `.css` file in a component does **not** scope it. Once loaded, the rules
apply to the whole page.

:::tip Make global CSS survivable with BEM
The **BEM** naming convention (Block__Element--Modifier) avoids collisions by hand:
`.card`, `.card__title`, `.card--featured`. It is simple and works everywhere, but it
relies on discipline. Global CSS is still the right place for resets, typography,
CSS variables (tokens) and base element styles.
:::

:::note Modern CSS helps a lot
Native CSS now has **nesting** (`.card { & .title { ... } }`), **cascade layers**
(`@layer reset, base, components;`) to control specificity, **`:has()`**, container
queries and **`@scope`**. These reduce the pain of global CSS considerably.
:::

## CSS Modules

:::eli10 Automatic surnames
CSS Modules are a machine that gives every class an automatic surname. You write
`.title` in `Card.module.css`, and the machine renames it `Card_title_x7f3a`. Now the
`.title` in another file becomes `Profile_title_k2p9q`. No more mix-ups, and you did
not have to invent the surnames yourself.
:::

Any file ending in **`.module.css`** is a CSS Module. Vite supports them out of the
box. Class names are **locally scoped** by default.

```css
/* src/components/Card.module.css */
.card {
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 1rem;
}
.title {
  font-size: 1.25rem;
  margin: 0 0 0.5rem;
}
.featured {
  border-color: #f59e0b;
}
```

```jsx
// src/components/Card.jsx
import styles from "./Card.module.css";

export function Card({ title, featured, children }) {
  return (
    <article className={`${styles.card} ${featured ? styles.featured : ""}`}>
      <h3 className={styles.title}>{title}</h3>
      {children}
    </article>
  );
}
```

```text
Rendered HTML (dev build):
<article class="_card_1x2y3_1 _featured_1x2y3_9">
  <h3 class="_title_1x2y3_5">Hello</h3>
</article>
```

:::concept How CSS Modules work
At build time, the bundler rewrites each class selector to a unique name (often based
on the file path and a hash) and gives your JS an object mapping the original name to
the generated one: `{ card: "_card_1x2y3_1", title: "..." }`. The CSS is still a
normal stylesheet with **zero runtime cost**. Unused class names in the JS object are
just strings; the CSS itself is not tree-shaken per class.
:::

Useful extras:

```css
/* Escape to global scope for a specific selector */
:global(.dark) .card { background: #111827; }

/* Reuse styles from another class (composition) */
.primaryButton {
  composes: button from "./Button.module.css";
  background: #4f46e5;
}
```

:::tip Kebab-case class names
`styles["card-title"]` works but is awkward. Use camelCase class names in modules
(`.cardTitle`), or configure Vite's `css.modules.localsConvention: "camelCase"` so
`styles.cardTitle` maps to `.card-title`.
:::

## Tailwind CSS

:::eli10 A huge box of stickers
Tailwind is a giant box of tiny stickers, each doing one job: "padding 4," "blue
background," "rounded corners." Instead of writing a new style rule, you put the right
stickers on your element. When you build the app, Tailwind keeps only the stickers you
actually used.
:::

Tailwind is a **utility-first** CSS framework: you style by composing small,
single-purpose classes directly in your markup.

### Setup with Vite (Tailwind v4)

```bash
npm install tailwindcss @tailwindcss/vite
```

```js
// vite.config.js
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
});
```

```css
/* src/index.css */
@import "tailwindcss";

/* Customise your design tokens with @theme (v4) */
@theme {
  --color-brand: #4f46e5;
  --font-display: "Inter", sans-serif;
}
```

:::note Tailwind v3 vs v4
Tailwind v4 (2025) replaced `tailwind.config.js` and the three `@tailwind` directives
with a single `@import "tailwindcss"` and CSS-based configuration (`@theme`). It finds
your template files automatically. Many existing projects still use v3; the class
names are mostly the same.
:::

### Using it

```jsx
export function Button({ variant = "primary", children, ...rest }) {
  const base =
    "inline-flex items-center gap-2 rounded-lg px-4 py-2 font-medium " +
    "focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50";
  const variants = {
    primary: "bg-brand text-white hover:bg-indigo-700",
    ghost: "bg-transparent text-brand hover:bg-indigo-50",
  };
  return (
    <button className={`${base} ${variants[variant]}`} {...rest}>
      {children}
    </button>
  );
}

export function ProfileCard({ name, role }) {
  return (
    <div className="flex items-center gap-4 rounded-xl border p-4 shadow-sm
                    md:p-6 dark:border-gray-700 dark:bg-gray-900">
      <div className="size-12 rounded-full bg-gray-200" />
      <div>
        <p className="text-lg font-semibold">{name}</p>
        <p className="text-sm text-gray-500">{role}</p>
      </div>
    </div>
  );
}
```

Prefixes such as `hover:`, `focus-visible:`, `md:` (responsive) and `dark:` apply a
utility only in that state or breakpoint.

:::warning Never build Tailwind class names dynamically
Tailwind scans your source files for complete class names. It cannot see names built
at runtime:

```jsx
<div className={`bg-${color}-500`} />        // ❌ bg-red-500 never generated

const BG = { red: "bg-red-500", green: "bg-green-500" };
<div className={BG[color]} />                // ✅ full names appear in source
```
:::

:::tip Merging conflicting Tailwind classes
If a component accepts a `className` prop, a caller's `p-2` and your `p-4` may conflict
(whichever comes later in the *CSS file* wins, not in the class string). The
`tailwind-merge` library's `twMerge` resolves conflicts so the last class in the string
wins. Many teams combine it with `clsx` into a `cn()` helper (used by shadcn/ui).
:::

## CSS-in-JS

:::eli10 Writing the paint colour on the toy itself
Instead of keeping a separate paint chart (a CSS file), CSS-in-JS writes the paint
instructions right on the toy (the component, in JavaScript). Because the instructions
are JavaScript, they can change depending on the toy's settings (props).
:::

Libraries like **styled-components** and **Emotion** let you write real CSS inside
JavaScript, scoped to a component, with props driving the styles.

```jsx
// styled-components
import styled, { css } from "styled-components";

const Button = styled.button`
  padding: 0.5rem 1rem;
  border-radius: 8px;
  border: none;
  background: ${(p) => (p.$variant === "ghost" ? "transparent" : "#4f46e5")};
  color: ${(p) => (p.$variant === "ghost" ? "#4f46e5" : "white")};

  &:hover {
    opacity: 0.9;
  }

  ${(p) =>
    p.$fullWidth &&
    css`
      width: 100%;
    `}
`;

export function Toolbar() {
  return (
    <>
      <Button>Save</Button>
      <Button $variant="ghost" $fullWidth>Cancel</Button>
    </>
  );
}
```

The `$` prefix ("transient props") stops styled-components from passing those props
to the DOM element.

```jsx
// Emotion with the css prop (requires the Emotion JSX setup)
/** @jsxImportSource @emotion/react */
import { css } from "@emotion/react";

const card = css`
  padding: 16px;
  border-radius: 12px;
`;

export function Card({ children }) {
  return <div css={card}>{children}</div>;
}
```

Pros: true scoping, styles colocated with components, dynamic styles from props, full
CSS features (nesting, media queries), theming through a provider.

:::warning The Server Components and performance caveat
Runtime CSS-in-JS libraries generate and inject styles **in the browser while
rendering**, using React context for themes. This means:

- They do **not work in React Server Components**. In Next.js App Router, any file using
  them must be a Client Component (`"use client"`), plus a special style registry for
  SSR.
- They add JavaScript and runtime work on every render, which can hurt performance in
  large apps and during concurrent rendering.

The styled-components maintainers put the library into **maintenance mode** in 2025.
For new projects, prefer zero-runtime options: CSS Modules, Tailwind, or
compile-time CSS-in-JS such as **Vanilla Extract**, **Panda CSS**, **StyleX** or
**Linaria**, which extract static CSS files at build time.
:::

## Inline Styles

You met the `style` prop in Chapter 3. It is perfect for values that are truly dynamic
and computed at runtime.

```jsx
function ProgressBar({ percent }) {
  return (
    <div className="track">
      <div className="fill" style={{ width: `${percent}%` }} />
    </div>
  );
}

function Avatar({ color }) {
  // Set a CSS variable inline, style it in CSS
  return <div className="avatar" style={{ "--avatar-bg": color }} />;
}
```

```css
.avatar {
  background: var(--avatar-bg, #ddd);
}
.avatar:hover {
  filter: brightness(1.1); /* hover works because the rule lives in CSS */
}
```

:::tip The CSS variable trick
Passing a CSS custom property through `style` gives you the best of both worlds: the
dynamic value comes from JavaScript, while pseudo-classes, media queries and
transitions stay in real CSS.
:::

:::warning Limits of inline styles
No `:hover`, `:focus`, `::before`, media queries or keyframes. Higher specificity than
classes (hard to override). Every element carries its own style string. Use them for
dynamic values only.
:::

## Conditional Classes with clsx

:::eli10 A checklist for clothes
Choosing class names with lots of `if`s is like getting dressed by writing a long
sentence: "shirt, and if cold then jumper, and if rainy then coat..." `clsx` is a
checklist: tick the items that apply, and it hands you the finished outfit.
:::

Joining class strings by hand gets messy:

```jsx
// ❌ Hard to read, leaves extra spaces and "false" strings
className={"btn " + (active ? "btn-active " : "") + (size === "lg" ? "btn-lg" : "")}
```

**clsx** (tiny, about 240 bytes) builds a class string from strings, objects and arrays,
skipping falsy values:

```bash
npm install clsx
```

```jsx
import clsx from "clsx";

function Tab({ active, disabled, size = "md", className, children }) {
  return (
    <button
      className={clsx(
        "tab",                       // always
        `tab-${size}`,               // computed string
        { "tab-active": active, "tab-disabled": disabled }, // object: key if truthy
        className,                   // caller's extra classes (may be undefined)
      )}
      disabled={disabled}
    >
      {children}
    </button>
  );
}

// clsx("a", false, null, { b: true, c: 0 }, ["d", undefined]) → "a b d"
```

It works the same with CSS Modules:

```jsx
import clsx from "clsx";
import styles from "./Tab.module.css";

<button className={clsx(styles.tab, active && styles.active)} />
```

And with Tailwind plus `tailwind-merge`:

```js
// src/lib/cn.js
import clsx from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs) {
  return twMerge(clsx(inputs));
}

// cn("px-4 py-2", isCompact && "px-2") → "py-2 px-2"
```

:::note classnames vs clsx
The older `classnames` package has the same API. `clsx` is a smaller, faster drop-in
replacement and is the common choice today.
:::

## Comparison Table

| Approach               | Scoping     | Zero runtime | RSC-safe | Best for                      |
|------------------------|-------------|--------------|----------|-------------------------------|
| Global CSS             | None (BEM)  | Yes          | Yes      | Resets, tokens, small apps    |
| CSS Modules            | Automatic   | Yes          | Yes      | Component CSS, any size app   |
| Tailwind CSS           | Utilities   | Yes          | Yes      | Fast UI work, design systems  |
| Runtime CSS-in-JS      | Automatic   | No           | No       | Existing codebases, theming   |
| Zero-runtime CSS-in-JS | Automatic   | Yes          | Yes      | Type-safe design systems      |
| Inline styles          | Element     | Small cost   | Yes      | Truly dynamic values          |

Dynamic, prop-driven styles are easiest with runtime CSS-in-JS and inline styles; the
other approaches handle them with class lookups or CSS variables.

:::tip How to choose
For a new project in 2025-2026, the common, safe defaults are **Tailwind CSS** or
**CSS Modules**, with **CSS variables** for theming and `clsx` for conditional classes.
Choose based on team preference and design system needs. Consistency matters more than
the choice: pick one main approach per codebase.
:::

## Design Tokens: A Preview

:::eli10 The paint palette
An artist does not mix a new blue for every painting. They keep a palette of named
colours: "sky blue," "night blue." Design tokens are the app's palette: named values for
colours, spacing, fonts and shadows that everyone uses, so the whole app looks like it
was painted by one artist.
:::

**Design tokens** are named design decisions stored in one place: `color-primary`,
`space-4`, `radius-md`, `font-body`. Components use tokens instead of raw values like
`#4f46e5` or `16px`.

```css
/* src/styles/tokens.css */
:root {
  --color-bg: #ffffff;
  --color-text: #111827;
  --color-primary: #4f46e5;
  --space-2: 0.5rem;
  --space-4: 1rem;
  --radius-md: 0.5rem;
  --font-body: "Inter", system-ui, sans-serif;
}

[data-theme="dark"] {
  --color-bg: #0b1020;
  --color-text: #e5e7eb;
  --color-primary: #818cf8;
}
```

```css
/* Button.module.css uses tokens, never raw values */
.button {
  background: var(--color-primary);
  color: var(--color-bg);
  padding: var(--space-2) var(--space-4);
  border-radius: var(--radius-md);
  font-family: var(--font-body);
}
```

```jsx
// Switching theme is one attribute change; no component re-renders needed
function ThemeToggle() {
  return (
    <button
      onClick={() => {
        const root = document.documentElement;
        root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
      }}
    >
      Toggle theme
    </button>
  );
}
```

:::concept Why tokens matter at scale
Tokens separate **what** a value means (primary colour) from **what** it is (`#4f46e5`).
Rebranding becomes a one-file change. Dark mode becomes a second set of values. Tokens
can be exported from design tools (Figma variables) and shared across web, iOS and
Android with tools like Style Dictionary. Volume 5 covers design systems and token
architecture in depth.
:::

## Practice

:::question Q1. Why does importing a .css file into a component not scope its styles?
**Answer:** A plain `.css` import just tells the bundler to include the stylesheet on
the page. CSS rules are global, so `.title` in that file applies to every element with
class `title` anywhere. Only CSS Modules (or similar tools) rewrite class names to make
them local.
:::

:::question Q2. How do CSS Modules achieve scoping, and what does it cost at runtime?
**Answer:** At build time, each class selector is renamed to a unique generated name,
and the JS import receives an object mapping original to generated names. The output
is ordinary static CSS, so there is no runtime styling cost.
:::

:::question Q3. Why does a Tailwind class built with a template string fail?
**Answer:** For example, ``className={`text-${size}`}``. Tailwind generates only the
classes it finds as complete strings in your source files at build time. A class
assembled at runtime (like `text-lg` from a template) does not appear in the source, so its CSS is never generated. Map values to
full class names instead.
:::

:::question Q4. Why are runtime CSS-in-JS libraries a problem with React Server Components?
**Answer:** They generate styles during rendering in the browser and rely on React
context (for themes) and client-side injection. Server Components cannot use context
or client-only hooks, so components using these libraries must be Client Components,
and SSR needs a special style registry. They also add runtime cost.
:::

:::question Q5. When are inline styles the right choice?
**Answer:** For values that are dynamic and computed at runtime: a progress width, a
user-chosen colour, a position from a drag. Better yet, set a CSS variable inline and
use it from a class, so hover states and media queries still work in CSS.
:::

:::question Q6. What does `clsx("btn", { active: false, big: true }, null, ["x"])` return?
**Answer:** `"btn big x"`. Falsy values and object keys with falsy values are skipped.
:::

:::question Q7. What are design tokens and why use CSS variables for them?
**Answer:** Named design decisions (colours, spacing, fonts) defined once and reused
everywhere. CSS variables make them available to every styling approach, and can be
switched at runtime (dark mode, brand themes) by changing a selector or attribute,
without re-rendering React components.
:::

:::exercise Button variants with CSS Modules and clsx
Build a `Button` with props `variant` (`"primary" | "secondary" | "danger"`), `size`
(`"sm" | "md" | "lg"`), `loading` (shows "…" and disables) and an extra `className`.

**Solution**

```css
/* Button.module.css */
.button { border: 0; border-radius: 8px; cursor: pointer; font-weight: 600; }
.primary { background: var(--color-primary, #4f46e5); color: white; }
.secondary { background: #e5e7eb; color: #111827; }
.danger { background: #dc2626; color: white; }
.sm { padding: 4px 8px; font-size: 0.875rem; }
.md { padding: 8px 16px; }
.lg { padding: 12px 24px; font-size: 1.125rem; }
.loading { opacity: 0.7; cursor: progress; }
```

```jsx
import clsx from "clsx";
import styles from "./Button.module.css";

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  className,
  children,
  ...rest
}) {
  return (
    <button
      className={clsx(
        styles.button,
        styles[variant],
        styles[size],
        loading && styles.loading,
        className,
      )}
      disabled={loading || rest.disabled}
      aria-busy={loading}
      {...rest}
    >
      {loading ? "…" : children}
    </button>
  );
}
```

Why it works: each variant and size maps to a scoped class looked up by name; `clsx`
combines them and skips falsy values. Note that `{...rest}` comes last, so a caller's
explicit `disabled` still applies.
:::

:::exercise Tailwind status pill
Using Tailwind, build `StatusPill` for `status` values `"online"`, `"away"` and
`"offline"`, each with its own colours, without building class names dynamically.

**Solution**

```jsx
const STYLES = {
  online: "bg-green-100 text-green-800 ring-green-600/20",
  away: "bg-amber-100 text-amber-800 ring-amber-600/20",
  offline: "bg-gray-100 text-gray-600 ring-gray-500/20",
};

const DOT = {
  online: "bg-green-500",
  away: "bg-amber-500",
  offline: "bg-gray-400",
};

export function StatusPill({ status = "offline" }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5
                  text-xs font-medium ring-1 ring-inset ${STYLES[status]}`}
    >
      <span className={`size-1.5 rounded-full ${DOT[status]}`} />
      {status}
    </span>
  );
}
```

Why it works: every class name appears in full in the source, so Tailwind generates
them all. The lookup objects keep variants readable and type-safe.
:::

:::exercise Theme switch with tokens
Create a light/dark theme using CSS variables on `<html data-theme>`, a `ThemeToggle`
that remembers the choice in `localStorage`, and a card that uses only tokens.

**Solution**

```css
/* tokens.css */
:root { --bg: #fff; --text: #111827; --card: #f9fafb; --border: #e5e7eb; }
[data-theme="dark"] { --bg: #0b1020; --text: #e5e7eb; --card: #111827;
                      --border: #374151; }
body { background: var(--bg); color: var(--text); }
.card { background: var(--card); border: 1px solid var(--border);
        border-radius: 12px; padding: 16px; }
```

```jsx
// main.jsx — apply the saved theme before React renders (no flash)
document.documentElement.dataset.theme = localStorage.getItem("theme") ?? "light";
```

```jsx
// ThemeToggle.jsx
import { useState } from "react";
import "./tokens.css";

export function ThemeToggle() {
  const [theme, setTheme] = useState(
    () => document.documentElement.dataset.theme ?? "light",
  );

  function toggle() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.dataset.theme = next; // side effects live in
    localStorage.setItem("theme", next);           // the event handler
  }

  return <button onClick={toggle}>Theme: {theme}</button>;
}

export function Card({ children }) {
  return <div className="card">{children}</div>;
}
```

Why it works: colours live in variables; switching the attribute swaps every value at
once, purely in CSS. The initial theme is applied once at startup, outside React, so
rendering stays pure (the initialiser only *reads* the DOM). All writes happen in the
event handler. Volume 2 shows a version built on `useSyncExternalStore`.
:::

:::remember
- Global CSS is simple but collides at scale; use it for resets, tokens and base styles.
- CSS Modules (`*.module.css`) scope class names at build time with zero runtime cost.
- Tailwind v4: `@import "tailwindcss"` + `@tailwindcss/vite`; never build class names
  dynamically.
- Runtime CSS-in-JS needs Client Components with RSC and costs runtime; prefer
  zero-runtime tools for new projects.
- Inline styles are for dynamic values; pass CSS variables to keep hover and media
  queries in CSS.
- `clsx` builds conditional class strings; `twMerge` resolves Tailwind conflicts.
- Design tokens (CSS variables) give one source of truth for colours, spacing and themes.
:::
