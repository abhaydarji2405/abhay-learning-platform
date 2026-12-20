# Module Federation Hands-On

:::goals
- Understand the Module Federation vocabulary: host, remote, container, exposes, remotes, shared and `remoteEntry.js`
- Build a working `shell` host with `products` and `cart` remotes using webpack 5
- Rebuild the same setup with Module Federation 2.0 (`@module-federation/enhanced`) on Rspack, and see how Vite fits in
- Share React, React DOM and the router as singletons, and fix the famous "eager consumption" error
- Load remotes lazily with `React.lazy`, `Suspense` and error boundaries so one broken team cannot break the page
- Choose remotes at runtime from a manifest, share TypeScript types, and version remotes safely
:::

Chapter 7 explained *why* teams split a frontend into micro-frontends, and Chapter 8 compared the
ways to stitch them together. This chapter is the workshop. You will build a real Module
Federation setup step by step, break it on purpose, and fix it.

## The Big Idea of Module Federation

:::eli10 Sharing toys between houses
Imagine three houses on one street. Each family has its own toys. Normally, if you want to play
with your neighbour's train set, you must buy your own copy. Module Federation is like a
magic window between houses: your neighbour puts the train set on the windowsill, and you can
reach through and play with it, live, without buying a copy. And if both houses already own
the same ball (React), you agree to play with just one ball so the game rules stay the same.
:::

Module Federation (MF) lets one JavaScript application load code from another application
**at runtime**, as if it were a normal `import`. The code is built and deployed separately,
but in the browser it behaves like part of the same app.

Before Module Federation, the options were weak:

- **npm packages** (build-time): the host must rebuild and redeploy to get a new version.
- **iframes**: fully isolated, but heavy, hard to style and hard to communicate with.
- **script tags + globals**: works, but you hand-roll loading, versioning and sharing.

Module Federation solves these by making the **bundler** aware of other bundles.

### The vocabulary

| Term | Meaning |
|------|---------|
| Host | The app that loads code from others (our `shell`) |
| Remote | An app that exposes code to others (`products`, `cart`) |
| Container | The runtime object a remote creates; it has `init()` and `get()` |
| `exposes` | The list of modules a remote offers, like a public menu |
| `remotes` | The list of remotes a host can load from, with their URLs |
| `shared` | Libraries that should be loaded once and reused, like React |
| `remoteEntry.js` | The small entry file of a remote: the container plus its menu |

An app can be a host and a remote at the same time. This is called **bidirectional**
federation. Keep it rare: cycles make reasoning hard.

```mermaid
flowchart LR
  B["Browser"] -->|"loads"| S["shell host"]
  S -->|"fetch remoteEntry.js"| P["products remote"]
  S -->|"fetch remoteEntry.js"| C["cart remote"]
  P -->|"uses shared"| R["react singleton"]
  C -->|"uses shared"| R
  S -->|"provides"| R
```

:::concept What actually happens at runtime
1. The browser loads the host's `main.js`.
2. When the host first needs `products/ProductList`, the MF runtime downloads
   `http://localhost:3001/remoteEntry.js`. That script registers a **container** (in MF 1.0
   it is a global variable named after the remote, e.g. `window.products`).
3. The host calls `container.init(shareScope)`. The **share scope** is a shared registry of
   library versions (`react@19.2.0` from shell, `react@19.2.0` from products, ...). Each app
   adds what it has; the runtime picks one version per library using the `shared` rules.
4. The host calls `container.get('./ProductList')`. That returns a factory; the remote
   downloads the chunk(s) for that module and returns the module.
5. Your code receives it as a normal module, usually wrapped in `React.lazy`.

The key point: `remoteEntry.js` is tiny. It is a *menu* and a *loader*, not the whole app.
The real code arrives in separate chunks only when requested.
:::

## Project Layout for the Example

We will build three apps in one folder (they could just as well live in three repos):

```text
mf-shop/
├── shell/      host       → http://localhost:3000
│   ├── src/index.js
│   ├── src/bootstrap.jsx
│   ├── src/App.jsx
│   └── webpack.config.js
├── products/   remote     → http://localhost:3001
│   ├── src/index.js
│   ├── src/bootstrap.jsx
│   ├── src/ProductList.jsx
│   └── webpack.config.js
└── cart/       remote     → http://localhost:3002
    ├── src/index.js
    ├── src/bootstrap.jsx
    ├── src/CartWidget.jsx
    └── webpack.config.js
```

Each app installs the same core packages:

```bash
npm i react@19 react-dom@19 react-router@7
npm i -D webpack webpack-cli webpack-dev-server html-webpack-plugin \
  babel-loader @babel/core @babel/preset-react @babel/preset-env
```

:::tip Each remote must also run on its own
A good remote can be opened directly at its own URL and works as a mini app. This "standalone
mode" lets the team develop and test without the shell. The `bootstrap.jsx` file does this.
:::

## Build It: webpack 5 ModuleFederationPlugin

### The `products` remote

The component the remote will expose:

```jsx
// products/src/ProductList.jsx
const PRODUCTS = [
  { id: 'p1', name: 'Red Kite', price: 12 },
  { id: 'p2', name: 'Blue Yo-yo', price: 5 },
];

export default function ProductList({ onAdd }) {
  return (
    <ul className="products-list">
      {PRODUCTS.map((p) => (
        <li key={p.id}>
          {p.name} — ${p.price}
          <button onClick={() => onAdd?.(p)}>Add to cart</button>
        </li>
      ))}
    </ul>
  );
}
```

The async boundary entry file and the real bootstrap:

```js
// products/src/index.js
import('./bootstrap'); // async boundary: see "eager consumption" below
```

```jsx
// products/src/bootstrap.jsx  (standalone mode)
import { createRoot } from 'react-dom/client';
import ProductList from './ProductList';

const el = document.getElementById('root');
if (el) {
  createRoot(el).render(<ProductList onAdd={(p) => console.log('add', p)} />);
}
```

The full webpack config:

```js
// products/webpack.config.js
const HtmlWebpackPlugin = require('html-webpack-plugin');
const { ModuleFederationPlugin } = require('webpack').container;
const deps = require('./package.json').dependencies;

module.exports = {
  mode: 'development',
  entry: './src/index.js',
  output: {
    publicPath: 'auto', // chunks load from wherever remoteEntry.js came from
    uniqueName: 'products',
    clean: true,
  },
  resolve: { extensions: ['.js', '.jsx'] },
  devServer: {
    port: 3001,
    headers: { 'Access-Control-Allow-Origin': '*' },
    historyApiFallback: true,
  },
  module: {
    rules: [
      {
        test: /\.jsx?$/,
        exclude: /node_modules/,
        use: {
          loader: 'babel-loader',
          options: {
            presets: ['@babel/preset-env',
              ['@babel/preset-react', { runtime: 'automatic' }]],
          },
        },
      },
    ],
  },
  plugins: [
    new ModuleFederationPlugin({
      name: 'products',               // container name (must be a valid JS identifier)
      filename: 'remoteEntry.js',     // the "menu" file
      exposes: {
        './ProductList': './src/ProductList.jsx',
      },
      shared: {
        react: { singleton: true, requiredVersion: deps.react },
        'react-dom': { singleton: true, requiredVersion: deps['react-dom'] },
      },
    }),
    new HtmlWebpackPlugin({ templateContent: '<div id="root"></div>' }),
  ],
};
```

### The `cart` remote

The `cart` remote is almost identical. It exposes a widget that takes items as a prop:

```jsx
// cart/src/CartWidget.jsx
export default function CartWidget({ items = [] }) {
  const total = items.reduce((sum, i) => sum + i.price, 0);
  return (
    <aside className="cart-widget" aria-label="Cart">
      Cart: {items.length} items · ${total}
    </aside>
  );
}
```

```js
// cart/webpack.config.js  (only the parts that differ from products)
new ModuleFederationPlugin({
  name: 'cart',
  filename: 'remoteEntry.js',
  exposes: { './CartWidget': './src/CartWidget.jsx' },
  shared: {
    react: { singleton: true, requiredVersion: deps.react },
    'react-dom': { singleton: true, requiredVersion: deps['react-dom'] },
  },
}),
// devServer.port: 3002, output.uniqueName: 'cart'
```

### The `shell` host

```js
// shell/webpack.config.js
const HtmlWebpackPlugin = require('html-webpack-plugin');
const { ModuleFederationPlugin } = require('webpack').container;
const deps = require('./package.json').dependencies;

module.exports = {
  mode: 'development',
  entry: './src/index.js',
  output: { publicPath: 'auto', uniqueName: 'shell', clean: true },
  resolve: { extensions: ['.js', '.jsx'] },
  devServer: { port: 3000, historyApiFallback: true },
  module: {
    rules: [
      {
        test: /\.jsx?$/,
        exclude: /node_modules/,
        use: {
          loader: 'babel-loader',
          options: {
            presets: ['@babel/preset-env',
              ['@babel/preset-react', { runtime: 'automatic' }]],
          },
        },
      },
    ],
  },
  plugins: [
    new ModuleFederationPlugin({
      name: 'shell',
      remotes: {
        // alias: 'containerName@url'
        products: 'products@http://localhost:3001/remoteEntry.js',
        cart: 'cart@http://localhost:3002/remoteEntry.js',
      },
      shared: {
        react: { singleton: true, requiredVersion: deps.react },
        'react-dom': { singleton: true, requiredVersion: deps['react-dom'] },
        'react-router': { singleton: true, requiredVersion: deps['react-router'] },
      },
    }),
    new HtmlWebpackPlugin({ templateContent: '<div id="root"></div>' }),
  ],
};
```

```js
// shell/src/index.js
import('./bootstrap');
```

```jsx
// shell/src/bootstrap.jsx
import { createRoot } from 'react-dom/client';
import App from './App';

createRoot(document.getElementById('root')).render(<App />);
```

```jsx
// shell/src/App.jsx
import { lazy, Suspense, useState } from 'react';
import RemoteBoundary from './RemoteBoundary';

const ProductList = lazy(() => import('products/ProductList'));
const CartWidget = lazy(() => import('cart/CartWidget'));

export default function App() {
  const [items, setItems] = useState([]);
  return (
    <>
      <header>
        <h1>MF Shop</h1>
        <RemoteBoundary name="cart">
          <Suspense fallback={<span>Loading cart…</span>}>
            <CartWidget items={items} />
          </Suspense>
        </RemoteBoundary>
      </header>
      <main>
        <RemoteBoundary name="products">
          <Suspense fallback={<p>Loading products…</p>}>
            <ProductList onAdd={(p) => setItems((prev) => [...prev, p])} />
          </Suspense>
        </RemoteBoundary>
      </main>
    </>
  );
}
```

Run all three dev servers (`npx webpack serve` in each folder) and open
`http://localhost:3000`. Click "Add to cart": the `products` team's code calls a callback
owned by the shell, and the shell passes new props into the `cart` team's widget. Three
separately built apps, one page.

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as Shell 3000
  participant P as Products 3001
  participant C as Cart 3002
  B->>S: GET main.js
  S->>P: GET remoteEntry.js
  S->>C: GET remoteEntry.js
  S->>P: container.get ProductList
  P-->>S: chunk with ProductList
  S->>C: container.get CartWidget
  C-->>S: chunk with CartWidget
  S-->>B: render full page
```

:::warning `publicPath` mistakes cause 404s on chunks
If a remote uses `publicPath: '/'`, its chunks are requested from the *host's* origin
(`localhost:3000/src_ProductList.js`) and 404. Use `publicPath: 'auto'` (webpack works it out
from the script URL) or an absolute URL like `https://cdn.example.com/products/`.
:::

## Shared Dependencies in Depth

:::eli10 One referee for the match
If two teams bring their own referee to a football match, each referee follows slightly
different rules and the game falls apart. React is the referee: hooks, context and state
only work if every component on the page talks to the *same* copy. `singleton: true` means
"only one referee allowed".
:::

### The options you will actually use

| Option | What it does |
|--------|--------------|
| `singleton: true` | Only one version is ever loaded across all apps |
| `requiredVersion: '^19.0.0'` | The semver range this app accepts |
| `strictVersion: true` | Throw instead of warn when the range is not satisfied |
| `eager: true` | Put the library in the initial chunk instead of an async one |
| `import: false` | Never bundle a fallback; always use a provided copy |
| `shareScope: 'default'` | Which registry to share in (rarely changed) |

How the version is chosen (default behaviour): every app registers the version it bundles
in the share scope. For a singleton, the runtime picks one version for everyone (by default
the **highest** version registered) and only **warns** in the console if it does not satisfy
some app's `requiredVersion`. With `strictVersion: true` that app throws instead.

```text
shell    registers react 19.2.0   requiredVersion ^19.0.0
products registers react 19.1.1   requiredVersion ^19.0.0
cart     registers react 18.3.1   requiredVersion ^18.2.0

singleton → 19.2.0 is used by everyone
cart sees: "Unsatisfied version 19.2.0 of shared singleton module react
           (required ^18.2.0)"  ← a warning, and cart now runs on React 19
```

:::warning Duplicate React = "Invalid hook call"
If React is *not* shared as a singleton, each remote can load its own copy. Components still
render, but hooks inside a remote that reads the host's context fail with "Invalid hook call"
or context values come back `undefined`, because there are two different React internals.
Always share `react` and `react-dom` (and anything holding context: router, Redux's
`react-redux`, TanStack Query, your design system) as singletons.
:::

:::tip Share less than you think
Share libraries that **must** be single (React, router, state libs with context) and
large libraries used by most remotes. Do not share tiny utilities: each shared module adds
negotiation overhead and a separate chunk request. A rule of thumb: share frameworks, not
`lodash.debounce`.
:::

### The eager consumption error

Delete the `import('./bootstrap')` indirection in the shell, put the React code straight
into `index.js`, and reload. You get:

```text
Uncaught Error: Shared module is not available for eager consumption:
webpack/sharing/consume/default/react/react
```

:::eli10 You can't eat before the shopping arrives
The app tries to use React *immediately* when the page starts. But shared React is not
picked yet: the runtime still has to ask all the neighbours "which version do you have?".
That takes a moment (network). The `import('./bootstrap')` line says "wait for the shopping
to arrive, then cook".
:::

:::concept Why the async boundary fixes it
With `shared`, webpack turns `import React from 'react'` into a **consume** step that is
asynchronous: it must first initialise the share scope and maybe download a remote's copy.
Code in the initial entry chunk runs synchronously, so it cannot wait. A dynamic
`import('./bootstrap')` creates an async chunk; before running it, webpack resolves all
shared modules that chunk needs. Everything inside `bootstrap.jsx` can then use React
synchronously.

There are two other fixes, both with costs:

- `eager: true` on `react` in the host: React goes into the initial chunk and no negotiation
  happens for the host. Downside: the host always ships its own React even if a better
  version exists, and remotes marked eager can double-download React.
- **MF 2.0 `experiments.asyncStartup: true`** (in `@module-federation/enhanced`, recent 0.x
  versions): the plugin makes the entry startup async automatically, so you no longer need a
  hand-written `bootstrap` file. Check the version you use before relying on it.
:::

## The Same Setup with Module Federation 2.0 on Rspack

Module Federation 2.0 is the next generation, maintained by the Module Federation
organisation (ByteDance Web Infra with the webpack author Zack Jackson). It is published as
`@module-federation/enhanced` (still 0.x versions at the time of writing; the APIs below are
stable across recent releases). It adds:

- A **runtime** you can call directly (`loadRemote`, `registerRemotes`), usable without a bundler
  plugin.
- A **manifest** file (`mf-manifest.json`) describing exposes, shared and assets, so hosts can
  preload and devtools can inspect.
- **Type sharing** (`dts`): remotes publish their TypeScript types; hosts download them.
- **Runtime plugins** to hook into loading (retry, auth headers, fallbacks).
- The same plugin for webpack, Rspack, Rsbuild and (via a separate package) Vite.

```mermaid
flowchart TD
  A["@module-federation/enhanced"] --> B["webpack plugin"]
  A --> C["rspack plugin"]
  A --> D["runtime API"]
  A --> E["dts plugin"]
  F["@module-federation/vite"] --> D
  G["@module-federation/rsbuild-plugin"] --> C
```

### Rspack remote

Rspack is a webpack-compatible bundler written in Rust (Chapter 6). Most webpack configs
port with small changes; the loader becomes Rspack's built-in SWC loader.

```bash
npm i -D @rspack/core @rspack/cli @module-federation/enhanced
```

```js
// products/rspack.config.js
const rspack = require('@rspack/core');
const { ModuleFederationPlugin } = require('@module-federation/enhanced/rspack');
const deps = require('./package.json').dependencies;

module.exports = {
  entry: './src/index.js',
  output: { publicPath: 'auto', uniqueName: 'products' },
  resolve: { extensions: ['.js', '.jsx', '.ts', '.tsx'] },
  devServer: { port: 3001, headers: { 'Access-Control-Allow-Origin': '*' } },
  module: {
    rules: [
      {
        test: /\.[jt]sx?$/,
        exclude: /node_modules/,
        loader: 'builtin:swc-loader',
        options: {
          jsc: {
            parser: { syntax: 'typescript', tsx: true },
            transform: { react: { runtime: 'automatic' } },
          },
        },
      },
    ],
  },
  plugins: [
    new ModuleFederationPlugin({
      name: 'products',
      filename: 'remoteEntry.js',
      manifest: true,                 // also emit mf-manifest.json
      dts: true,                      // generate and serve @mf-types.zip
      exposes: { './ProductList': './src/ProductList.tsx' },
      shared: {
        react: { singleton: true, requiredVersion: deps.react },
        'react-dom': { singleton: true, requiredVersion: deps['react-dom'] },
      },
    }),
    new rspack.HtmlRspackPlugin({ templateContent: '<div id="root"></div>' }),
  ],
};
```

### Rspack host

```js
// shell/rspack.config.js (plugin part)
new ModuleFederationPlugin({
  name: 'shell',
  remotes: {
    // MF 2.0 can point at the manifest instead of remoteEntry.js
    products: 'products@http://localhost:3001/mf-manifest.json',
    cart: 'cart@http://localhost:3002/mf-manifest.json',
  },
  dts: true, // download remote types into ./@mf-types
  shared: {
    react: { singleton: true, requiredVersion: deps.react },
    'react-dom': { singleton: true, requiredVersion: deps['react-dom'] },
    'react-router': { singleton: true, requiredVersion: deps['react-router'] },
  },
}),
```

:::note Rspack's built-in plugin
Rspack also ships `rspack.container.ModuleFederationPlugin` in `@rspack/core`. In Rspack
1.x it is built on the MF 2.0 runtime, but the full feature set (dts, manifest tooling,
devtools) comes from `@module-federation/enhanced/rspack`, which is what the MF docs
recommend. If you use **Rsbuild**, use `@module-federation/rsbuild-plugin` instead.
:::

### A note on Vite

Vite builds native ES modules with Rollup (Rolldown in newer versions), not webpack chunks.
Module Federation support comes from a plugin:

- `@module-federation/vite` — the official MF 2.0 plugin. It speaks the same runtime and
  manifest format, so a Vite remote can be consumed by a webpack or Rspack host and the
  other way round (with care around module formats).
- `@originjs/vite-plugin-federation` — the older community plugin. It is not compatible with
  the MF 2.0 runtime; prefer the official one for new projects.

```ts
// products/vite.config.ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { federation } from '@module-federation/vite';

export default defineConfig({
  server: { port: 3001, origin: 'http://localhost:3001' },
  build: { target: 'esnext' },
  plugins: [
    react(),
    federation({
      name: 'products',
      filename: 'remoteEntry.js',
      exposes: { './ProductList': './src/ProductList.tsx' },
      shared: {
        react: { singleton: true },
        'react-dom': { singleton: true },
      },
    }),
  ],
});
```

:::warning Mixed bundlers are possible, not free
A Vite remote emits an ES module `remoteEntry.js`; a webpack host must be told to load it as a
module (MF 2.0 remote config supports `type: 'module'`). Test the exact pairing you plan to
ship. Teams usually standardise on one bundler per organisation to avoid these edge cases.
:::

## Lazy Loading Remotes Safely

A remote is a network request to another team's server. It can be slow, it can 404, and it
can throw while rendering. The host must survive all three.

:::eli10 Ordering pizza for a party
When you order pizza, you put snacks on the table while you wait (Suspense fallback). If the
pizza shop is closed, you don't cancel the party: you put out sandwiches instead (error
boundary fallback). The party (your page) keeps going either way.
:::

```jsx
// shell/src/RemoteBoundary.jsx
import { Component } from 'react';

export default class RemoteBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    // Tag the error with the remote name so the right team is alerted
    window.reportError?.(Object.assign(error, { remote: this.props.name }));
    console.error(`[remote:${this.props.name}]`, error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return this.props.fallback ?? (
        <div role="status">This section is unavailable right now.</div>
      );
    }
    return this.props.children;
  }
}
```

There are three failure points and each is caught by something different:

| Failure | Caught by |
|---------|-----------|
| `remoteEntry.js` fails to load (404, CORS, offline) | The rejected `import()` → error boundary |
| The chunk loads but the module throws on import | The rejected `import()` → error boundary |
| The component throws while rendering | The error boundary |
| Slow network | `Suspense` fallback shows meanwhile |

### Retrying a failed remote

`React.lazy` caches a rejected promise forever. To offer a "Try again" button, create a new
lazy component on retry:

```jsx
import { lazy, Suspense, useState } from 'react';
import RemoteBoundary from './RemoteBoundary';

function useRetryableLazy(factory) {
  const [attempt, setAttempt] = useState(0);
  // A new lazy() each attempt, so React calls the factory again
  const [Comp, setComp] = useState(() => lazy(factory));
  const retry = () => {
    setComp(() => lazy(factory));
    setAttempt((a) => a + 1);
  };
  return [Comp, retry, attempt];
}

export function ProductsSection(props) {
  const [ProductList, retry, attempt] =
    useRetryableLazy(() => import('products/ProductList'));
  return (
    <RemoteBoundary
      key={attempt} // reset the boundary on retry
      name="products"
      fallback={<button onClick={retry}>Products failed. Try again</button>}
    >
      <Suspense fallback={<p>Loading products…</p>}>
        <ProductList {...props} />
      </Suspense>
    </RemoteBoundary>
  );
}
```

:::tip MF 2.0 has a retry plugin
With `@module-federation/enhanced` you can register the `@module-federation/retry-plugin`
runtime plugin, which retries failed `remoteEntry` and chunk requests automatically (with a
fallback URL list). Use it in addition to an error boundary, not instead of one.
:::

## Dynamic Remotes at Runtime

Hard-coding `products@http://localhost:3001/remoteEntry.js` in the webpack config means the URL
is baked into the shell's build. To move a remote to a new URL, or to roll it back, you would
have to rebuild the shell. That defeats independent deployment.

:::eli10 A phone book instead of memorising numbers
Instead of memorising every friend's phone number (hard-coded URLs), you keep a phone book
(a manifest file). When a friend changes their number, you just update the phone book.
Nobody has to "rebuild" your brain.
:::

The fix: the shell downloads a small **manifest** at startup and registers remotes from it.

```json
// https://config.example.com/mfe-manifest.prod.json
{
  "products": "https://cdn.example.com/products/2.4.1/mf-manifest.json",
  "cart": "https://cdn.example.com/cart/1.9.0/remoteEntry.js"
}
```

With the MF 2.0 runtime:

```js
// shell/src/index.js
import { init, loadRemote } from '@module-federation/enhanced/runtime';

fetch('/mfe-manifest.json')
  .then((r) => r.json())
  .then((manifest) => {
    init({
      name: 'shell',
      remotes: Object.entries(manifest).map(([name, entry]) => ({ name, entry })),
    });
    return import('./bootstrap'); // render only after remotes are registered
  });
```

```jsx
// shell/src/App.jsx
import { lazy } from 'react';
import { loadRemote } from '@module-federation/enhanced/runtime';

// loadRemote resolves to the module object; lazy() uses its default export
const ProductList = lazy(() => loadRemote('products/ProductList'));
```

:::note Runtime API versions
In newer `@module-federation/enhanced` releases the recommended API is
`createInstance({ name, remotes })`, which returns an instance with `loadRemote` and
`registerRemotes` methods; the global `init` + `loadRemote` style still works. If the bundler
plugin is also configured, the runtime reuses its share scope. Pick one style per codebase.
:::

If you are on plain webpack 5 without MF 2.0, you can load a container by hand. It is
worth knowing because it shows exactly what the plugin does for you:

```js
// Manual loading of a webpack 5 container (MF 1.0 style)
function loadScript(url) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = url;
    s.async = true;
    s.onload = resolve;
    s.onerror = () => reject(new Error(`Failed to load ${url}`));
    document.head.append(s);
  });
}

export async function loadRemoteModule(url, scope, module) {
  await loadScript(url);
  await __webpack_init_sharing__('default');     // fill the share scope
  const container = window[scope];               // e.g. window.products
  await container.init(__webpack_share_scopes__.default);
  const factory = await container.get(module);   // e.g. './ProductList'
  return factory();
}

// usage
const ProductList = lazy(() =>
  loadRemoteModule(manifest.products, 'products', './ProductList'));
```

```mermaid
flowchart LR
  A["shell starts"] --> B["fetch mfe-manifest.json"]
  B --> C["register remotes"]
  C --> D["render shell"]
  D --> E["user opens Products"]
  E --> F["load products remoteEntry"]
  F --> G["render ProductList"]
```

## Sharing TypeScript Types

`import('products/ProductList')` has no types by default: TypeScript does not know the
module exists. You have three options, from simplest to best.

**1. Hand-written declarations** (fine for a demo, drifts quickly):

```ts
// shell/src/remotes.d.ts
declare module 'products/ProductList' {
  import type { ComponentType } from 'react';
  export interface Product { id: string; name: string; price: number }
  const ProductList: ComponentType<{ onAdd?: (p: Product) => void }>;
  export default ProductList;
}
```

**2. A shared contracts package** (`@shop/contracts`) in a monorepo or private registry, with
the prop types of every exposed module. Remotes implement it; the host imports types from it.

**3. The MF 2.0 dts plugin** (`dts: true`): when the remote builds, it emits an
`@mf-types.zip` next to `remoteEntry.js`. The host plugin downloads it into an `@mf-types`
folder during dev and build. Point TypeScript at it:

```json
// shell/tsconfig.json
{
  "compilerOptions": {
    "baseUrl": ".",
    "paths": { "*": ["./@mf-types/*"] }
  }
}
```

```tsx
// Now this is fully typed:
const ProductList = lazy(() => import('products/ProductList'));
<ProductList onAdd={(p) => p.price.toFixed(2)} />; // p is Product
```

:::warning Types are a build-time promise, not a runtime guarantee
Types come from whatever version of the remote was downloaded when you built. If the
`products` team deploys a breaking change later, your shell still compiles but breaks at
runtime. Types must be backed by **contract tests** and versioning discipline (Chapter 11).
:::

## Versioning Remotes

Module Federation removes the *build-time* coupling. It does not remove the *contract*
coupling: the host still depends on the shape of `ProductList`'s props.

:::eli10 Keep the socket shape the same
A plug socket in your wall never changes shape, even though the power company upgrades its
power stations all the time. Your exposed module is the socket. Change what is behind it as
much as you like, but don't change the socket's shape without warning everyone.
:::

Practical rules:

- **Treat every exposed module as a public API.** Props added = minor change. Props removed or
  renamed = breaking change.
- **Expose new versions side by side** when you must break: `./ProductList` and
  `./ProductListV2`. Remove the old one only when no host uses it.
- **Deploy each build to an immutable, versioned path**: `/products/2.4.1/remoteEntry.js`.
  The manifest decides which version is live. Rollback = change one line in the manifest.
- **Be backwards-compatible with props.** Read new props with defaults so older hosts work.
- **Pin shared library ranges** across teams (e.g. everyone on `react@^19.2`), and upgrade
  React together on a planned date.

```text
cdn.example.com/products/
├── 2.4.0/remoteEntry.js   ← previous
├── 2.4.1/remoteEntry.js   ← live (manifest points here)
└── 2.5.0/remoteEntry.js   ← canary, used by 5% of users via a different manifest
```

:::concept Why not semver ranges for remotes?
npm resolves ranges at install time. Remotes are resolved at *runtime*, by URL. MF 2.0 can
attach a version to a remote and its manifest records versions, but nothing automatically
picks "the newest compatible 2.x". The manifest service (a JSON file on a CDN, or a small
API) is where you encode that decision. Chapter 11 covers how to run it in production.
:::

## Practice

:::question Q1. What is inside `remoteEntry.js`, and why is it small?
**Answer:** It holds the remote's **container**: a tiny runtime with `init(shareScope)` and
`get(moduleName)`, plus a map from exposed names to the chunk files that implement them and
the list of shared libraries the remote can provide. The actual component code lives in
separate chunks that are downloaded only when `get()` is called, so `remoteEntry.js` stays a
few KB.
:::

:::question Q2. What error do you get if the host renders React directly in `index.js`, and how do you fix it?
**Answer:** "Shared module is not available for eager consumption". Shared modules are
negotiated asynchronously, but code in the entry chunk runs synchronously. Fix it by making
`index.js` only `import('./bootstrap')` (an async boundary), or with `eager: true` on the
shared library (costly), or MF 2.0's `experiments.asyncStartup` in recent versions.
:::

:::question Q3. Why must `react` and `react-dom` be `singleton: true`?
**Answer:** Hooks and context rely on module-level state inside React (the current
dispatcher, the context registry). Two copies of React means a component rendered by copy A
cannot read hooks state or context created by copy B. Symptoms: "Invalid hook call",
`useContext` returning the default value, or router hooks throwing "useNavigate() may be
used only in the context of a Router".
:::

:::question Q4. A remote's chunks load from `localhost:3000` instead of `localhost:3001` and 404. What is wrong?
**Answer:** The remote's `output.publicPath` is relative to the page (e.g. `'/'`), so chunks
are resolved against the host's origin. Set `publicPath: 'auto'` or an absolute CDN URL in the
remote's config.
:::

:::question Q5. What does this print in the console, and does the app keep working?
```text
shell:    react 19.2.0, requiredVersion ^19.0.0, singleton
cart:     react 18.3.1, requiredVersion ^18.2.0, singleton
```
**Answer:** The singleton resolves to React 19.2.0 and the runtime logs a warning like
"Unsatisfied version 19.2.0 of shared singleton module react (required ^18.2.0)". The app
usually keeps running, with `cart` now on React 19, which may or may not be safe. If `cart`
had `strictVersion: true`, loading its module would throw instead. The real fix is aligning
versions across teams.
:::

:::question Q6. Why are dynamic remotes (a runtime manifest) better than hard-coded URLs?
**Answer:** With hard-coded URLs the remote's address is baked into the host's bundle, so
moving, promoting, or rolling back a remote requires rebuilding the host. A runtime manifest
moves that decision to a config file: you can deploy, canary, and roll back each remote
independently, and use different manifests per environment.
:::

:::question Q7. Does sharing TypeScript types with the dts plugin make remote changes safe?
**Answer:** No. Types are checked when the host builds, against the remote version present
at that moment. A later remote deploy can change the contract without the host rebuilding.
Types reduce mistakes during development; contract tests, versioned exposes and
backwards-compatible props protect production.
:::

:::question Q8. When would you choose `eager: true`?
**Answer:** Rarely. It is reasonable for a host that must render something instantly and
always uses its own React, or for small libraries needed at startup. It makes the initial
chunk bigger and can cause duplicate downloads, so the async bootstrap pattern is preferred.
:::

:::exercise Add a third remote: `account`
Add an `account` remote on port 3003 that exposes `./UserMenu`, a component receiving
`user` (`{ name: string }` or `null`) and `onLogin`. Wire it into the shell header with
lazy loading and an error boundary.

**Solution**

```js
// account/webpack.config.js (plugin part)
new ModuleFederationPlugin({
  name: 'account',
  filename: 'remoteEntry.js',
  exposes: { './UserMenu': './src/UserMenu.jsx' },
  shared: {
    react: { singleton: true, requiredVersion: deps.react },
    'react-dom': { singleton: true, requiredVersion: deps['react-dom'] },
  },
}),
// output.publicPath: 'auto', devServer.port: 3003
```

```jsx
// account/src/UserMenu.jsx
export default function UserMenu({ user, onLogin }) {
  if (!user) return <button onClick={onLogin}>Sign in</button>;
  return <span>Hello, {user.name}</span>;
}
```

```js
// shell/webpack.config.js: add to remotes
account: 'account@http://localhost:3003/remoteEntry.js',
```

```jsx
// shell/src/App.jsx
const UserMenu = lazy(() => import('account/UserMenu'));
// inside <header>:
<RemoteBoundary name="account" fallback={<span />}>
  <Suspense fallback={null}>
    <UserMenu user={user} onLogin={() => setUser({ name: 'Ada' })} />
  </Suspense>
</RemoteBoundary>
```

Why it works: the remote only needs a container name, a `remoteEntry.js` filename, an
exposes map and the same shared singletons; the host only needs a new entry in `remotes`.
The fallback for the user menu is an empty span, so a broken account remote does not even
leave a visible error in the header.
:::

:::exercise Build a manifest-driven remote loader hook
Write `useRemoteComponent(scope, module)` that reads the remote URL from a global
`window.__MFE_MANIFEST__` (shape `{ [scope]: url }`) and returns a lazy component, using the
manual webpack 5 container API. The same `scope/module` pair must return the same component
across renders.

**Solution**

```jsx
import { lazy, useMemo } from 'react';

const scriptCache = new Map();

function loadScript(url) {
  if (!scriptCache.has(url)) {
    scriptCache.set(url, new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = url;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => {
        scriptCache.delete(url); // allow a later retry
        reject(new Error(`Remote failed: ${url}`));
      };
      document.head.append(s);
    }));
  }
  return scriptCache.get(url);
}

async function loadModule(scope, module) {
  const url = window.__MFE_MANIFEST__?.[scope];
  if (!url) throw new Error(`No manifest entry for ${scope}`);
  await loadScript(url);
  await __webpack_init_sharing__('default');
  const container = window[scope];
  await container.init(__webpack_share_scopes__.default);
  const factory = await container.get(module);
  return factory(); // { default: Component }
}

const componentCache = new Map();

export function useRemoteComponent(scope, module) {
  return useMemo(() => {
    const key = `${scope}/${module}`;
    if (!componentCache.has(key)) {
      componentCache.set(key, lazy(() => loadModule(scope, module)));
    }
    return componentCache.get(key);
  }, [scope, module]);
}
```

Why it works: the module-level `componentCache` keeps one `lazy` component per remote module,
so React does not remount it every render. `scriptCache` deduplicates script tags and
deletes failed entries so a retry can try again. `container.init` is safe to call more than
once in webpack 5 (later calls are ignored).
:::

:::exercise Fix the broken shared config
A team reports: the `cart` remote's `useCart()` hook (which reads a React context provided
by the shell's `CartProvider` in a shared `@shop/cart-state` package) always returns
`undefined`. Here is the cart config. Find and fix the bug.

```js
shared: {
  react: { singleton: true },
  'react-dom': { singleton: true },
}
```

**Solution**

The context object lives inside `@shop/cart-state`. Because that package is not shared, the
cart remote bundled its *own* copy, which created a *different* context object. The
shell's provider fills context A; the cart's hook reads context B, which has no provider.

```js
// In shell AND cart (and any remote using the package):
shared: {
  react: { singleton: true, requiredVersion: deps.react },
  'react-dom': { singleton: true, requiredVersion: deps['react-dom'] },
  '@shop/cart-state': {
    singleton: true,
    requiredVersion: deps['@shop/cart-state'],
  },
}
```

Why it works: a React context is identified by object identity. Anything that creates a
context (routers, state libraries, design-system theme providers) must be a singleton shared
module so every app reads the same object.
:::

:::remember
- Module Federation loads separately built and deployed code at runtime; `remoteEntry.js` is a small menu and loader.
- A host lists `remotes`, a remote lists `exposes`, and both list `shared` libraries.
- Share React, React DOM and every library that holds context as `singleton` with a `requiredVersion`.
- Use an async boundary (`import('./bootstrap')`) to avoid the "eager consumption" error.
- Use `publicPath: 'auto'` (or an absolute URL) in remotes so their chunks load from the right origin.
- Wrap every remote in `Suspense` plus an error boundary; a broken remote must not break the page.
- Prefer MF 2.0 (`@module-federation/enhanced`) for manifests, runtime API, dts types and plugins; it works with webpack, Rspack and, via `@module-federation/vite`, Vite.
- Resolve remote URLs from a runtime manifest so each remote can deploy and roll back on its own.
- Types do not protect production; treat exposed modules as versioned public APIs.
:::
