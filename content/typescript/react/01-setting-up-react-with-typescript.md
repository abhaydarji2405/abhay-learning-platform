# Setting Up React with TypeScript

:::goals
- Start a new React project with TypeScript in Vite or Next.js
- Explain each option in a React `tsconfig.json`
- Know when a file is `.ts` and when it is `.tsx`
- Understand what JSX becomes and which types describe it
- Import SVGs, CSS modules and environment variables without errors
- Set up a safe workflow: editor, `tsc`, lint and CI
:::

## Why React and TypeScript fit together

:::eli10 LEGO with matching studs
React apps are built from small bricks that plug into each other. Without types, any brick can be pushed onto any other, and the tower falls later. With types, bricks that do not match simply do not click.
:::

A component is a function and its props are the parameters. Everything you know about typing functions applies. In return you get:

- autocomplete for every prop, and an error for each missing or misspelled one
- safe refactoring: rename a prop and see all the places to change
- components that document themselves on hover
- no more "cannot read properties of undefined" in the middle of a render

```tsx
type GreetingProps = { name: string; unread?: number };

function Greeting({ name, unread = 0 }: GreetingProps) {
  return (
    <p>
      Hello, {name}! You have {unread} new {unread === 1 ? "message" : "messages"}.
    </p>
  );
}

export default function App() {
  return <Greeting name="Ana" unread={3} />;
}
```

Press **Run & preview** to see it, then **Check types**. Change `unread={3}` to `unread="3"` and check again.

## Starting a project

```bash
npm create vite@latest my-app -- --template react-ts    # a single-page app
npx create-next-app@latest my-site                      # a full-stack app with Next.js
```

Adding TypeScript to an **existing** JavaScript project is a topic of its own. The migration course walks through it file by file.

Both templates install the type packages. If you do it by hand, these are the ones you need:

```bash
npm install react react-dom
npm install --save-dev typescript @types/react @types/react-dom
```

React itself is written without TypeScript, so its types live in `@types/react`. Keep the major version equal to your React version: `react@19` goes with `@types/react@19`.

## The tsconfig, line by line

:::eli10 The instructions on the box
The building set comes with a sheet: which bricks you have, how strict to be, what the finished model is for. You write the sheet once.
:::

```json
{
  "compilerOptions": {
    "target": "es2023",
    "lib": ["es2023", "dom"],
    "module": "esnext",
    "moduleResolution": "bundler",
    "jsx": "react-jsx",

    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noFallthroughCasesInSwitch": true,

    "noEmit": true,
    "isolatedModules": true,
    "verbatimModuleSyntax": true,
    "allowImportingTsExtensions": true,
    "skipLibCheck": true,
    "types": ["vite/client"],

    "paths": { "@/*": ["./src/*"] }
  },
  "include": ["src"]
}
```

| Option | Why it is here |
|---|---|
| `lib` with `dom` | `document`, events and all element types |
| `moduleResolution: bundler` | Imports are resolved the way Vite, Next.js or webpack does it |
| `jsx: react-jsx` | The modern JSX transform: no `import React` needed |
| `noEmit` | The bundler writes the files; TypeScript only checks |
| `isolatedModules` | Warns about code that a file-by-file compiler cannot handle |
| `verbatimModuleSyntax` | You write `import type` for types, so nothing extra is bundled |
| `types: ["vite/client"]` | Types for `import.meta.env`, images and CSS modules |
| `paths` | `@/components/Button` instead of `../../../components/Button` |

:::note Next.js
Next.js writes most of these for you and adds its own plugin, which checks things like route parameters. The template uses `"jsx": "react-jsx"` too. Remember to add the same `paths` to your test runner.
:::

## `.ts` or `.tsx`?

JSX is only allowed in `.tsx` files. Use `.tsx` for components and `.ts` for everything else (hooks without JSX, helpers, API code). Inside `.tsx`, two pieces of TypeScript syntax collide with JSX:

```tsx
// <T>(x: T) => x      would be read as an HTML tag called T
const identity = <T,>(x: T) => x; // the comma makes it clear

// <User>value         the old assertion style does not work here
const value: unknown = "a";
const text = value as string; // always use `as`

export default function App() {
  return <p>{identity(text)}</p>;
}
```

## What JSX is, for the compiler

:::eli10 Short for a longer sentence
"BRB" is short for "be right back". JSX is short for a function call. The compiler expands it and then checks the call.
:::

`<Greeting name="Ana" />` becomes roughly `jsx(Greeting, { name: "Ana" })`. The props are an ordinary object, so the errors are the ordinary object errors:

```tsx
type ButtonProps = { label: string; onPress: () => void };
const Button = ({ label, onPress }: ButtonProps) => <button onClick={onPress}>{label}</button>;

// Error: Property 'onPress' is missing in type '{ label: string; }' but required in type
//        'ButtonProps'.
export const a = <Button label="Save" />;
// Error: Type 'number' is not assignable to type 'string'.
export const b = <Button label={42} onPress={() => {}} />;
// Error: Type '{ label: string; onPress: () => void; colour: string; }' is not assignable
//        to type 'IntrinsicAttributes & ButtonProps'.
export const c = <Button label="Save" onPress={() => {}} colour="red" />;
// Error: Type '{ children: string; onclick: () => void; }' is not assignable to type
//        'DetailedHTMLProps<ButtonHTMLAttributes<HTMLButtonElement>, HTMLButtonElement>'.
export const d = <button onclick={() => {}}>Save</button>;
```

A **lowercase** tag such as `<button>` is looked up in the list of HTML elements. A **capitalised** tag must be a variable that is a component. That is why component names must start with a capital letter.

| Type | Meaning |
|---|---|
| `ReactNode` | Anything React can render: elements, text, numbers, arrays, `null` |
| `ReactElement` | Exactly one JSX element |
| `ComponentType<P>` | A component (function or class) that takes props `P` |
| `ComponentProps<"button">` | The props of an HTML element or of your component |

You will use `ReactNode` and `ComponentProps` nearly every day. The next chapter covers them.

### Should you type the return value of a component?

Usually not. It is inferred, and React accepts any `ReactNode`. What matters is whether the component can be **used**:

```tsx
const Title = () => "Just text"; // fine: text is a ReactNode
const Broken = () => ({ text: "an object" });

export const ok = <Title />;
// Error: 'Broken' cannot be used as a JSX component.
export const bad = <Broken />;
```

## Assets, CSS modules and environment variables

TypeScript only understands code. For `import logo from "./logo.svg"`, someone has to declare what that means. `vite/client` and Next.js do it for the common cases. For anything else, add a small declaration file:

```ts nocheck norun
// src/assets.d.ts
declare module "*.glsl" {
  const source: string;
  export default source;
}

// src/env.d.ts: names and types of your own variables (Vite)
interface ImportMetaEnv {
  readonly VITE_API_URL: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
```

If you see "Cannot find module './photo.webp' or its corresponding type declarations", the file is not missing. The **declaration** is.

:::warning Environment variables are strings, or missing
Declaring `VITE_API_URL: string` is a promise. If the variable is not set, you get `undefined` at runtime. Check it once when the app starts.
:::

## A safe workflow

```mermaid
flowchart LR
  A["You type"] --> B["Editor shows errors"]
  B --> C["Dev server strips types and reloads"]
  C --> D["Commit"]
  D --> E["CI: tsc --noEmit, eslint, tests"]
  E --> F["Deploy"]
```

```json
{
  "scripts": {
    "dev": "vite",
    "typecheck": "tsc --noEmit",
    "lint": "eslint .",
    "test": "vitest run",
    "build": "npm run typecheck && vite build"
  }
}
```

The dev server **does not check types**. Without `typecheck` in the build, an app full of type errors can be deployed.

## Practice

:::question Q1. Do you still need `import React from "react"` in each file?
**Answer:** No, not with `"jsx": "react-jsx"`. The compiler adds the import for JSX itself. You only import what you use, such as `useState`.
:::

:::question Q2. Why does `const f = <T>(x: T) => x` fail in a `.tsx` file?
**Answer:** `<T>` looks like a JSX tag. Write `<T,>` or `<T extends unknown>`, or use a `function` declaration.
:::

:::question Q3. Vite shows the page without errors, but the editor underlines a prop. Who is right?
**Answer:** The editor. Vite only removes types. Run `tsc --noEmit` to see the same error in the terminal.
:::

:::question Q4. What is the difference between `<button>` and `<Button>` for the compiler?
**Answer:** Lowercase names are looked up in the built-in list of HTML elements (`JSX.IntrinsicElements`). Capitalised names must be a component in scope.
:::

:::question Q5. Which package holds React's types, and which version do you need?
**Answer:** `@types/react` (and `@types/react-dom`), with the same major version as `react`. A mismatch causes odd errors like "'X' cannot be used as a JSX component".
:::

:::question Q6. What does `isolatedModules` protect you from?
**Answer:** From TypeScript features that need knowledge of other files, such as re-exporting a type without `type`. Fast compilers handle one file at a time and would produce wrong code.
:::

:::exercise Type your first component
Convert this JavaScript component. `status` may only be `"online"` or `"away"`, and `lastSeen` is optional.

```jsx
function UserRow({ name, status, lastSeen }) {
  return <li>{name} ({status}) {lastSeen && `last seen ${lastSeen}`}</li>;
}
```

**Solution**

```tsx
type UserRowProps = {
  name: string;
  status: "online" | "away";
  lastSeen?: string;
};

function UserRow({ name, status, lastSeen }: UserRowProps) {
  return (
    <li>
      {name} ({status}) {lastSeen && `last seen ${lastSeen}`}
    </li>
  );
}

export default function App() {
  return (
    <ul>
      <UserRow name="Ana" status="online" />
      <UserRow name="Bo" status="away" lastSeen="10:42" />
    </ul>
  );
}
```

The props type is the documentation. `status="offline"` is now an error.
:::

:::exercise Read the error
What is wrong, and how do you fix it?

```tsx norun
type CardProps = { title: string };
const Card = ({ title }: CardProps) => <h2>{title}</h2>;

// Error: Type '{ children: string; title: string; }' is not assignable to type
//        'IntrinsicAttributes & CardProps'.
export const view = <Card title="Hi">Some text</Card>;
```

**Solution**

```tsx
import type { ReactNode } from "react";

type CardProps = { title: string; children?: ReactNode };
const Card = ({ title, children }: CardProps) => (
  <section>
    <h2>{title}</h2>
    {children}
  </section>
);

export default function App() {
  return <Card title="Hi">Some text</Card>;
}
```

What is written between the tags is the prop `children`. A component has to declare it like every other prop.
:::

:::exercise Check an environment variable once
Write `requireEnv(env, name)` that returns the value or throws, and use it to build a `config` object.

**Solution**

```ts
function requireEnv(env: Record<string, string | undefined>, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

const env = { VITE_API_URL: "https://api.example.com" }; // import.meta.env in a real app
export const config = { apiUrl: requireEnv(env, "VITE_API_URL") } as const;
console.log(config.apiUrl);
```

```text
https://api.example.com
```

The rest of the app imports `config` and never touches `import.meta.env`. If something is missing, you find out on the first page load and not in the middle of a payment.
:::

:::remember
- Use the `react-ts` template or Next.js. Add `@types/react` with the same major version as React.
- `.tsx` for JSX, `.ts` for the rest. Write `<T,>` for generic arrows.
- JSX is a function call and props are an object, so you know the errors already.
- The dev server does not check types. Put `tsc --noEmit` into build and CI.
- Declare files that are not code (`*.svg`, `*.glsl`) in a `.d.ts` file.
:::
