# Setting Up a React Project

:::goals
- Install Node.js and understand what npm, npx and `package.json` do
- Create a React app with the Vite template and walk through every file
- Trace the boot path: `index.html` → `main.jsx` → `createRoot` → `App`
- Understand `StrictMode`, the dev/build/preview scripts and the `dist` folder
- Use environment variables safely with Vite
- Install React DevTools and set up ESLint with the React Hooks rules
- Decide when to use a framework (Next.js, React Router framework mode) instead
:::

## Node.js and npm

:::eli10 The workshop and the hardware shop
To build a wooden toy you need a **workshop** (a place with power and tools) and a
**hardware shop** (where you buy screws and wheels). **Node.js** is the workshop: it
lets JavaScript run on your computer, outside a browser, so tools like Vite can work.
**npm** is the hardware shop: it downloads ready-made code packages (like React) into
your project.
:::

You do not need Node.js to *run* a React app in the browser. You need it to *build* one:
the dev server, the bundler, the linter and the test runner are all Node programs.

```bash
# Check your versions (use the current LTS: Node 22 or 24)
node -v     # → v22.x or v24.x
npm -v      # → 10.x or 11.x
```

:::tip Use a version manager
Install Node through a version manager such as **nvm**, **fnm** or **Volta**. Different
projects often need different Node versions, and a version manager lets you switch per
project. Add a `.nvmrc` file containing `22` so the whole team uses the same version.
:::

Three tools come with Node:

| Tool  | What it does                                       | Example                       |
|-------|----------------------------------------------------|-------------------------------|
| `npm` | Installs packages and runs scripts                 | `npm install react`           |
| `npx` | Runs a package's command without installing it     | `npx vite --version`          |
| `node`| Runs a JavaScript file                             | `node script.js`              |

Alternatives to npm that use the same registry: **pnpm** (fast, disk-efficient, popular
in monorepos), **Yarn** and **Bun**. The commands are almost identical.

### package.json and the lock file

`package.json` is your project's ID card: its name, scripts and dependencies.

```json
{
  "name": "my-app",
  "private": true,
  "version": "0.0.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "lint": "eslint .",
    "preview": "vite preview"
  },
  "dependencies": {
    "react": "^19.2.0",
    "react-dom": "^19.2.0"
  },
  "devDependencies": {
    "@vitejs/plugin-react": "^5.0.0",
    "eslint": "^9.0.0",
    "eslint-plugin-react-hooks": "^7.0.0",
    "vite": "^7.0.0"
  }
}
```

- **`dependencies`** ship with your app (React itself).
- **`devDependencies`** are only needed to build and check the app (Vite, ESLint).
- `^19.2.0` means "19.2.0 or any newer 19.x version".
- **`package-lock.json`** records the *exact* version of every installed package so
  every developer and the CI server install the same tree. Always commit it.

:::note Version numbers in this book
The exact minor versions in templates change often. The ideas in this chapter apply to
Vite 6 and 7, React 19.x and ESLint 9 flat config. If your template looks slightly
different, trust the template and use this chapter to understand *why* each piece exists.
:::

## Creating a Project with Vite

:::eli10 A ready-made kit
Instead of cutting every piece of wood yourself, you buy a kit with the pieces already
shaped and a manual. **Vite** (French for "fast", said "veet") is the kit maker. One
command gives you a working React project with a super-fast development server.
:::

```bash
npm create vite@latest my-app -- --template react
# or with TypeScript:
npm create vite@latest my-app -- --template react-ts

cd my-app
npm install
npm run dev
```

```text
  VITE v7.x  ready in 300 ms

  ➜  Local:   http://localhost:5173/
  ➜  Network: use --host to expose
```

Open the URL and you will see the starter page with a counter button. Edit `App.jsx`,
save, and the browser updates instantly without losing state. That is **Hot Module
Replacement (HMR)** with **React Fast Refresh**.

:::warning Create React App is deprecated
Older tutorials use `npx create-react-app`. The React team officially deprecated Create
React App in February 2025. It is slow and no longer maintained. Use Vite (or another
modern build tool) for a plain React app, or a framework such as Next.js.
:::

:::concept Why Vite is fast in development
Older bundlers (webpack in CRA) bundled your *whole* app before the dev server could
start. Vite serves your source files as native **ES modules** directly to the browser and
only transforms a file when the browser asks for it. Dependencies (like React) are
pre-bundled once with a very fast tool (esbuild, and in newer versions Rolldown). So
startup time stays nearly constant as your app grows. For production, Vite does a real
optimised bundle (tree-shaking, minification, code-splitting).
:::

## Folder Walkthrough

```text
my-app/
├── node_modules/         ← installed packages (never commit)
├── public/
│   └── vite.svg          ← copied as-is to the output, served at /vite.svg
├── src/
│   ├── assets/
│   │   └── react.svg     ← imported in code, processed and hashed by Vite
│   ├── App.css
│   ├── App.jsx           ← your root component
│   ├── index.css         ← global styles
│   └── main.jsx          ← entry point: mounts React into the page
├── .gitignore
├── eslint.config.js      ← lint rules (flat config)
├── index.html            ← the single HTML page (yes, at the root)
├── package.json
├── package-lock.json
└── vite.config.js        ← Vite settings and plugins
```

| File / folder     | Purpose                                                       |
|-------------------|---------------------------------------------------------------|
| `index.html`      | The entry point Vite serves. Loads `/src/main.jsx`            |
| `src/main.jsx`    | Finds `#root`, creates a React root, renders `<App />`        |
| `src/App.jsx`     | The top of your component tree                                |
| `public/`         | Static files that keep their exact name (favicons, robots.txt)|
| `src/assets/`     | Files imported from code; Vite adds a content hash to names   |
| `vite.config.js`  | Plugins (`@vitejs/plugin-react`), aliases, server options     |

:::tip public/ vs src/assets/
Put a file in `public/` when something outside your code needs its exact URL (for
example `/favicon.ico` or `/robots.txt`). Put it in `src/assets/` and `import` it when
your component uses it. Imported assets get a hashed filename like `logo-a1b2c3.svg`,
which lets browsers cache them forever and still get new versions after a deploy.
:::

### vite.config.js

```js
// vite.config.js
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // Optional extras you will often add later:
  // resolve: { alias: { "@": "/src" } },
  // server: { port: 3000, proxy: { "/api": "http://localhost:8080" } },
});
```

`@vitejs/plugin-react` compiles JSX and enables Fast Refresh. It can also run the
**React Compiler** through Babel when you opt in (covered in Volume 3).

## The Boot Path: From index.html to App

:::eli10 A relay race
Starting a React app is a relay race with four runners. The browser hands the baton to
`index.html`. `index.html` hands it to `main.jsx`. `main.jsx` hands it to React through
`createRoot`. React hands it to your `App` component, which draws the screen.
:::

```mermaid
flowchart LR
  A["Browser requests /"] --> B["index.html"]
  B -->|"script type module"| C["src/main.jsx"]
  C -->|"createRoot"| D["React root"]
  D -->|"render App"| E["App component"]
  E --> F["DOM inside div#root"]
```

### Step 1: index.html

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <link rel="icon" type="image/svg+xml" href="/vite.svg" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>My App</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.jsx"></script>
  </body>
</html>
```

The page is almost empty. The only important parts are the empty `<div id="root">` (the
spot React will fill) and the module script pointing at `main.jsx`.

### Step 2: main.jsx

```jsx
// src/main.jsx
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App.jsx";

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
```

- `createRoot(domNode)` creates a **React root**: a container React fully manages.
- `.render(element)` tells React what to show inside it. You normally call this once.
- `import "./index.css"` loads global CSS; Vite injects it into the page.

### Step 3: App.jsx

```jsx
// src/App.jsx
import { useState } from "react";
import "./App.css";

export default function App() {
  const [count, setCount] = useState(0);

  return (
    <main>
      <h1>Hello, React</h1>
      <button onClick={() => setCount((c) => c + 1)}>
        count is {count}
      </button>
    </main>
  );
}
```

:::concept What createRoot really does
`createRoot` from `react-dom/client` creates a **FiberRoot**: the internal object that
holds the current component tree, the update queue and the scheduler state. It also
attaches React's event listeners to the root container (React listens for events on
the root and dispatches them to your handlers, rather than adding a listener to every
button). Calling `root.render()` schedules the first render. `root.unmount()` removes
everything and cleans up.

`createRoot` (React 18+) enables **concurrent features** such as transitions and
automatic batching. The old `ReactDOM.render` API was removed in React 19. For pages
that were server-rendered, you use `hydrateRoot(domNode, <App />)` instead, which
attaches to existing HTML rather than creating it.
:::

:::note Root options in React 19
`createRoot` accepts an options object. Useful ones are `onUncaughtError`,
`onCaughtError` (errors caught by an error boundary) and `onRecoverableError`. These are
great places to send errors to a monitoring service.

```jsx
createRoot(container, {
  onUncaughtError: (error, errorInfo) => {
    reportToMonitoring(error, errorInfo.componentStack);
  },
}).render(<App />);
```
:::

## StrictMode

:::eli10 The strict teacher
`StrictMode` is a strict teacher who checks your homework twice in development. If your
answer changes the second time, something is wrong with your method. It never runs
when the app is live for real users; it only helps you while you build.
:::

`<StrictMode>` turns on extra **development-only** checks for everything inside it:

1. **Components render twice** (component body, `useState`/`useMemo`/`useReducer`
   initialisers and updater functions). This exposes impure rendering.
2. **Effects run setup → cleanup → setup** once more on mount. This exposes missing
   cleanup functions.
3. **Ref callbacks run twice** on mount (React 19). This exposes missing ref cleanup.
4. **Warnings for deprecated APIs** such as legacy lifecycle methods.

```jsx
import { useEffect } from "react";

function Clock() {
  console.log("render");                  // logs twice in development
  useEffect(() => {
    console.log("effect setup");
    const id = setInterval(() => {}, 1000);
    return () => {
      console.log("effect cleanup");
      clearInterval(id);
    };
  }, []);
  return <p>Tick</p>;
}
```

```text
render
render              ← second render (React DevTools shows it dimmed)
effect setup
effect cleanup      ← StrictMode simulates unmount
effect setup        ← ...and remount
```

:::warning "My API is called twice!"
New React developers often remove `StrictMode` because they see two network requests
in development. Do not. The double call is showing you that your effect does not clean
up (for example, it does not ignore or abort a stale request). Fix the effect, keep
`StrictMode`. In production, everything runs once. Chapter 10 and Volume 2 explain this
further.
:::

## Scripts: dev, build, preview

| Command           | What it does                                                 | Used for          |
|-------------------|--------------------------------------------------------------|-------------------|
| `npm run dev`     | Starts the dev server with HMR at `localhost:5173`           | Daily development |
| `npm run build`   | Creates an optimised production bundle in `dist/`            | Deploying         |
| `npm run preview` | Serves `dist/` locally so you can test the production build  | Final check       |
| `npm run lint`    | Runs ESLint over the project                                 | Code quality, CI  |

```bash
npm run build
```

```text
vite v7.x building for production...
✓ 32 modules transformed.
dist/index.html                   0.46 kB │ gzip:  0.30 kB
dist/assets/index-B9x1k2Lp.css    1.39 kB │ gzip:  0.72 kB
dist/assets/index-Dq3fV8aZ.js   195.10 kB │ gzip: 61.20 kB
✓ built in 820ms
```

The `dist/` folder is a plain static website: HTML, CSS and JS files. You can host it on
any static host (Netlify, Vercel, S3 + CloudFront, GitHub Pages, Nginx).

:::warning SPA hosting needs a fallback route
In an SPA, URLs like `/products/42` do not exist as files on the server. If a user
refreshes that page, the server returns 404 unless you configure it to serve
`index.html` for unknown paths (a "history API fallback" or "rewrite"). Every static
host has a setting for this. Forgetting it is a classic production bug.
:::

:::tip Development and production builds are different
The development build includes helpful warnings, StrictMode checks and readable code.
It is much slower. Never measure performance with `npm run dev`. Use `npm run build`
and `npm run preview`, or the React profiler on a production profiling build.
:::

## Environment Variables

:::eli10 Labels on jars
You have the same recipe at home and at a restaurant, but the restaurant uses a bigger
oven. Instead of writing two recipes, you put a label "oven size" on a jar and read the
label when you cook. Environment variables are those labels: the same code reads
different settings in development, testing and production.
:::

Vite loads variables from `.env` files in the project root:

```text
.env                  # loaded in every mode
.env.local            # every mode, ignored by git (your personal values)
.env.development      # only with `vite` (dev)
.env.production       # only with `vite build`
.env.production.local # production, ignored by git
```

```bash
# .env.development
VITE_API_URL=http://localhost:8080/api
VITE_FEATURE_NEW_CHECKOUT=true
DB_PASSWORD=supersecret   # NOT exposed to client code (no VITE_ prefix)
```

```jsx
// Only variables starting with VITE_ are exposed to your code
const apiUrl = import.meta.env.VITE_API_URL;

console.log(import.meta.env.MODE);  // → "development" or "production"
console.log(import.meta.env.DEV);   // → true in dev
console.log(import.meta.env.PROD);  // → true in a production build
console.log(import.meta.env.DB_PASSWORD); // → undefined (blocked)
```

:::warning Client env variables are public
Anything in `import.meta.env.VITE_*` is **replaced into your JavaScript bundle at build
time**. Anyone can open DevTools and read it. Never put secrets (private API keys,
database passwords, signing secrets) in a frontend env variable. Secrets belong on a
server. The `VITE_` prefix exists to stop you leaking server-only values by accident.
:::

:::concept Build-time, not run-time
Because values are baked in during `vite build`, changing `.env.production` after the
build does nothing. You must rebuild. Teams that want "build once, deploy to many
environments" usually load a small `config.json` at startup, or inject a
`window.__CONFIG__` script from the server, instead of using build-time variables.
:::

For TypeScript, declare your variables so you get autocompletion:

```ts
// src/vite-env.d.ts
/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_API_URL: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
```

## React Developer Tools

:::eli10 X-ray glasses
React DevTools are X-ray glasses for your app. The normal browser tools show you
HTML tags. React DevTools show you the *components* behind them, with their props and
state, and let you see which parts re-render.
:::

Install the **React Developer Tools** extension for Chrome, Edge or Firefox. You get two
new tabs in the browser DevTools:

- **Components** — the component tree. Select a component to see and edit its props,
  state and hooks. Use the "eye" icon to jump to the matching DOM node, and the `<>`
  icon to jump to its source.
- **Profiler** — record an interaction and see which components rendered, how long
  each took, and *why* it rendered (enable "Record why each component rendered").

:::tip Highlight re-renders
In the Components tab settings, turn on "Highlight updates when components render."
Coloured boxes flash around every component that re-renders. It is the fastest way to
spot unnecessary renders. In React 19.2 you can also use the **Performance tab** in
Chrome DevTools, which shows custom React tracks (Scheduler and Components) on the
timeline.
:::

## ESLint and the React Hooks Rules

:::eli10 Spell check for code
ESLint is spell check for code. It underlines mistakes before you even run the app.
The React Hooks plugin is a special dictionary that knows React's rules, such as
"only call hooks at the top level."
:::

The Vite template ships with ESLint 9 using the **flat config** format:

```js
// eslint.config.js (similar to the Vite React template)
import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import { defineConfig, globalIgnores } from "eslint/config";

export default defineConfig([
  globalIgnores(["dist"]),
  {
    files: ["**/*.{js,jsx}"],
    extends: [
      js.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
  },
]);
```

:::note Config names change between plugin versions
In `eslint-plugin-react-hooks` v5 the preset was `reactHooks.configs.recommended`;
v6 added `"recommended-latest"`; v7 uses `reactHooks.configs.flat.recommended` for flat
config. If one name fails, check the plugin's README for your installed version.
:::

The two most important rules:

| Rule                          | What it catches                                       |
|-------------------------------|-------------------------------------------------------|
| `react-hooks/rules-of-hooks`  | Hooks called in conditions, loops, or nested functions|
| `react-hooks/exhaustive-deps` | Effects/memos that forget a dependency                |

```jsx
function Profile({ userId, show }) {
  if (show) {
    const [name, setName] = useState(""); // ❌ rules-of-hooks: hook in a condition
  }

  useEffect(() => {
    fetchUser(userId);
  }, []); // ⚠ exhaustive-deps: missing dependency 'userId'
}
```

Version 6+ of the plugin also includes rules powered by the **React Compiler** (for
example, flagging mutation of props during render, or reading refs during render).
These catch real bugs even if you do not use the compiler.

:::warning Do not silence exhaustive-deps
When `exhaustive-deps` complains, the fix is almost never `// eslint-disable-next-line`.
Usually the effect is doing too much, or a function should move inside the effect, or
the value should not be state at all. Volume 2 shows each fix.
:::

`eslint-plugin-react-refresh` warns when a file exports both components and
non-components, because that breaks Fast Refresh (the file has to fully reload).

## When to Use a Framework Instead

:::eli10 Bike or car?
Vite + React is a great bike: light, simple, you control everything. A framework like
Next.js is a car: more parts, but it has a roof (server rendering), a boot (data
loading) and a map (routing) built in. For a short ride, take the bike. For a long trip
with passengers, take the car.
:::

The official React docs (react.dev, "Creating a React App") now recommend starting new
**full apps** with a framework, because most apps eventually need routing, data
fetching, code-splitting and server rendering, and frameworks solve these together.
The recommended frameworks are:

- **Next.js (App Router)** — full-stack React with Server Components, Server Functions,
  file-based routing and many rendering strategies.
- **React Router v7 (framework mode)** — the successor of Remix; file or config routes,
  loaders and actions, SSR, deploys anywhere.
- **Expo** — for React Native apps (iOS, Android, web).

The docs also describe **building from scratch** with Vite, Parcel or Rsbuild when a
framework does not fit.

| Situation                                              | Good choice                     |
|--------------------------------------------------------|---------------------------------|
| Learning React, small widgets, prototypes              | Vite + React                    |
| Internal dashboard behind a login, no SEO needs        | Vite + React Router (data mode) |
| Public site that needs SEO and fast first paint        | Next.js or React Router framework|
| Need Server Components, streaming, server functions    | Next.js App Router              |
| Embedding React into an existing non-React page        | Vite library build or plain React|
| Micro-frontend shell or module federation              | Vite/Rsbuild/webpack (Volume 5) |

:::tip This book uses Vite
Volumes 1 and 2 use Vite so you can see React without any framework magic. Once you
understand the core, frameworks become thin layers on top of knowledge you already have.
Volume 3 covers SSR, Server Components and Next.js.
:::

## Practice

:::question Q1. Why do we need Node.js for a React app that runs in the browser?
**Answer:** The browser runs the final JavaScript, but the *tools* that build it (Vite's
dev server, the JSX compiler, the bundler, ESLint, test runners) are Node programs.
Node is needed at development and build time, not in the user's browser.
:::

:::question Q2. Describe the boot sequence of a Vite React app.
**Answer:** The browser loads `index.html`, which contains `<div id="root">` and a
`<script type="module" src="/src/main.jsx">`. `main.jsx` calls
`createRoot(document.getElementById("root"))` and then `.render(<App />)`. React calls
`App`, builds the element tree and `react-dom` creates the DOM inside `#root`.
:::

:::question Q3. What does StrictMode do, and does it affect production?
**Answer:** In development only, it double-invokes component bodies and certain
callbacks to expose impure rendering, runs an extra effect cleanup + setup cycle to expose
missing cleanups, double-calls ref callbacks, and warns about deprecated APIs. It has no
effect in production builds.
:::

:::question Q4. Why can't you put a secret API key in VITE_API_KEY?
**Answer:** Vite replaces `import.meta.env.VITE_*` with the literal value in the bundle
at build time. The bundle is downloaded by every user, so anyone can read the key in
DevTools. Secrets must stay on a server (for example, behind your own API endpoint).
:::

:::question Q5. What is the difference between files in public/ and src/assets/?
**Answer:** Files in `public/` are copied to the output unchanged and served at a fixed
URL (`/robots.txt`). Files in `src/assets/` are imported from code; Vite processes them,
may inline small ones, and adds a content hash to the filename for long-term caching.
:::

:::question Q6. Why might a deployed SPA show 404 when the user refreshes /settings?
**Answer:** The server looks for a real file at `/settings` and finds none. In an SPA,
all routes are handled by JavaScript in `index.html`. The host must be configured to
rewrite unknown paths to `index.html` (history API fallback).
:::

:::question Q7. When does react.dev recommend a framework over Vite?
**Answer:** For new full applications, because most apps need routing, data fetching,
code splitting and often server rendering. Frameworks like Next.js and React Router
framework mode solve these together. Vite (building from scratch) is fine when you have
special constraints, are learning, or are adding React to an existing app.
:::

:::exercise Add a path alias
Configure Vite so you can write `import Button from "@/components/Button"` instead of
long relative paths like `../../../components/Button`.

**Solution**

```js
// vite.config.js
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath, URL } from "node:url";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
});
```

For editor support, add the same alias to `jsconfig.json` (or the `compilerOptions`
of `tsconfig.json`):

```json
{
  "compilerOptions": {
    "baseUrl": ".",
    "paths": { "@/*": ["src/*"] }
  }
}
```

Why it works: Vite rewrites `@/...` to the absolute `src` path when bundling. The
`paths` setting teaches your editor (and TypeScript) about the same alias.
:::

:::exercise Show the environment in the UI
Show a yellow "DEV" ribbon in the corner only in development, and show the API URL from
`VITE_API_URL` in the footer.

**Solution**

```jsx
// src/App.jsx
export default function App() {
  return (
    <>
      {import.meta.env.DEV && (
        <div style={{ position: "fixed", top: 0, right: 0,
                      background: "gold", padding: "4px 8px" }}>
          DEV
        </div>
      )}
      <h1>My App</h1>
      <footer>API: {import.meta.env.VITE_API_URL ?? "not set"}</footer>
    </>
  );
}
```

Why it works: `import.meta.env.DEV` is `true` only in dev. In a production build Vite
replaces it with `false`, and the minifier removes the dead branch entirely.
:::

:::exercise Proxy API calls in development
Your backend runs at `http://localhost:8080`. Calls to `/api/users` from the React app
fail with a CORS error in development. Fix it without changing the backend.

**Solution**

```js
// vite.config.js
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": {
        target: "http://localhost:8080",
        changeOrigin: true,
      },
    },
  },
});
```

```jsx
// Now call a same-origin URL:
const res = await fetch("/api/users");
```

Why it works: the browser talks to the Vite server (same origin, so no CORS). Vite
forwards `/api/*` to the backend server-to-server, where CORS does not apply. In
production, a reverse proxy (Nginx, CloudFront, API gateway) usually plays this role.
:::

:::remember
- Node.js runs the build tools; npm installs packages; commit `package-lock.json`.
- Create apps with `npm create vite@latest -- --template react`; CRA is deprecated.
- Boot path: `index.html` → `main.jsx` → `createRoot(#root).render(<App />)`.
- `StrictMode` double-runs renders and effects in development only, to expose bugs.
- `dev` for development, `build` for production `dist/`, `preview` to test the build.
- Only `VITE_*` variables reach the client, and they are public. Never put secrets there.
- Use React DevTools (Components + Profiler) and the React Hooks ESLint plugin.
- For full production apps, react.dev recommends a framework like Next.js or
  React Router framework mode.
:::
