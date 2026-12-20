# Error Boundaries & Resilient UIs

:::goals
- Understand what happens to a React app when a component throws
- Know exactly which errors error boundaries catch and which they miss
- Write an error boundary class from scratch
- Use `react-error-boundary`: `FallbackComponent`, `resetKeys`, `onReset`, `useErrorBoundary`
- Place boundaries at the right granularity for a resilient UI
- Use React 19 root error options: `onCaughtError`, `onUncaughtError`, `onRecoverableError`
- Send errors with useful context to a monitoring service
:::

## What happens when a component throws?

:::eli10 A circuit breaker in your house
If one lamp shorts out, a circuit breaker turns off just that room so the whole house
doesn't burn down. Without a breaker, the main fuse blows and the whole house goes dark.
An error boundary is a circuit breaker for a part of your screen.
:::

If a component throws during rendering and nothing catches it, React **unmounts the
whole tree** under the root. The user sees a blank white page. React chose this on
purpose: showing a half-broken UI (wrong prices, wrong account) is worse than showing
nothing.

```jsx
function PriceTag({ product }) {
  // product.price is undefined -> TypeError while rendering
  return <span>{product.price.toFixed(2)}</span>;
}
```

One bad record from the API should not take down the whole checkout page. An **error
boundary** catches errors in the tree **below** it and renders a fallback instead.

```mermaid
flowchart TD
  App["App"] --> EB1["ErrorBoundary - page"]
  EB1 --> Header["Header"]
  EB1 --> EB2["ErrorBoundary - widget"]
  EB2 --> Widget["PriceTag throws"]
  EB2 -.->|"shows fallback"| FB["Widget fallback"]
  EB1 --> Footer["Footer still works"]
```

## What error boundaries catch and don't catch

| Error thrown in... | Caught by a boundary? |
|---|---|
| Rendering (function body, JSX) | Yes |
| Lifecycle methods, `useEffect`, `useLayoutEffect` | Yes |
| Constructors of child class components | Yes |
| Rejected promise read with `use()` / Suspense data | Yes |
| Async Actions in `startTransition` (React 19) | Yes |
| Failed `lazy()` import | Yes |
| **Event handlers** (`onClick`, `onChange`) | **No** |
| **Async code** (`setTimeout`, `.then`, `await` in effects) | **No** |
| **Server-side rendering** (on the server) | **No** — handled by the SSR API |
| **The boundary component itself** | **No** — goes to the next boundary up |

:::concept Why event handlers are not caught
Error boundaries work during React's **render and commit** phases, where React controls
the call stack and can unwind to the nearest boundary. An `onClick` runs later, after
rendering finished, triggered by the browser. React's UI is still consistent at that
point, so there is nothing to "recover"; you handle the error with `try/catch` like in
normal JavaScript. Async callbacks run on a completely different call stack, so React
cannot catch them either.
:::

### Getting event-handler and async errors into a boundary

You can move an error into the render phase yourself. The classic trick sets state with
an updater that throws:

```jsx
function SaveButton() {
  const [, setState] = useState();

  async function save() {
    try {
      await api.save();
    } catch (err) {
      setState(() => {
        throw err; // re-thrown during render -> nearest boundary catches it
      });
    }
  }

  return <button onClick={save}>Save</button>;
}
```

`react-error-boundary` wraps this pattern in a clean hook (`useErrorBoundary`), shown
below. React 19 Actions also help: an error thrown in an async function passed to
`startTransition` (or a form `action`) reaches the nearest error boundary automatically.

```jsx
function DeleteButton({ id }) {
  const [isPending, startTransition] = useTransition();
  return (
    <button
      disabled={isPending}
      onClick={() =>
        startTransition(async () => {
          await deleteItem(id); // if this throws, the error boundary shows
        })
      }
    >
      Delete
    </button>
  );
}
```

:::warning Not every error should go to a boundary
A failed "Save" is usually a **recoverable, expected** error: show an inline message
and keep the form. Reserve boundaries for **unexpected** errors where the UI can't
continue. Don't replace a whole form with a fallback because the server said "email
already taken".
:::

## Writing an error boundary class

There is still no hook equivalent: an error boundary must be a **class component** with
one or both of these methods:

- `static getDerivedStateFromError(error)` — runs during render; return new state to
  show the fallback.
- `componentDidCatch(error, info)` — runs in the commit phase; use it for side effects
  like logging. `info.componentStack` shows where it happened.

```jsx
import { Component } from "react";

export class ErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error }; // next render shows the fallback
  }

  componentDidCatch(error, info) {
    logError(error, { componentStack: info.componentStack });
  }

  reset = () => this.setState({ error: null });

  render() {
    if (this.state.error) {
      return (
        <div role="alert">
          <p>Something went wrong.</p>
          <button onClick={this.reset}>Try again</button>
        </div>
      );
    }
    return this.props.children;
  }
}
```

```jsx
<ErrorBoundary>
  <PriceTag product={product} />
</ErrorBoundary>
```

:::note Development vs production
In development, React (and your bundler's overlay) still shows the error loudly even
when a boundary catches it, so you notice it. In production only the fallback is shown.
:::

:::concept How React unwinds to a boundary
When a component throws during the render phase, React stops working on that fiber and
walks **up** the `return` pointers looking for a class fiber with
`getDerivedStateFromError`. It marks that boundary to re-render with the error state and
throws away the unfinished work below it. If no boundary is found, the root is
unmounted. React may retry the render once synchronously before giving up, to rule out
errors caused by concurrent interleaving.
:::

## `react-error-boundary`: the practical choice

Writing classes everywhere is clunky. The `react-error-boundary` package gives you a
ready-made, flexible boundary.

```bash
npm install react-error-boundary
```

### `FallbackComponent`, `onError`, `onReset`

```jsx
import { ErrorBoundary } from "react-error-boundary";

function ErrorFallback({ error, resetErrorBoundary }) {
  return (
    <div role="alert" className="error-card">
      <h2>This section failed to load</h2>
      <pre>{error.message}</pre>
      <button onClick={resetErrorBoundary}>Try again</button>
    </div>
  );
}

export function OrdersPanel() {
  return (
    <ErrorBoundary
      FallbackComponent={ErrorFallback}
      onError={(error, info) => logError(error, info.componentStack)}
      onReset={() => queryClient.resetQueries({ queryKey: ["orders"] })}
    >
      <OrdersTable />
    </ErrorBoundary>
  );
}
```

Three ways to give a fallback (pick one):

| Prop | Use when |
|---|---|
| `fallback={<p>Oops</p>}` | Static fallback, no reset button needed |
| `FallbackComponent={Comp}` | A reusable component receiving `{ error, resetErrorBoundary }` |
| `fallbackRender={({ error, resetErrorBoundary }) => ...}` | Inline render function |

### `resetKeys`: reset automatically when something changes

:::eli10 Try again when the situation changes
If the TV shows "no signal" on channel 5, switching to channel 6 should try again
automatically. You shouldn't have to press a reset button first.
:::

```jsx
function UserPage({ userId }) {
  return (
    <ErrorBoundary FallbackComponent={ErrorFallback} resetKeys={[userId]}>
      <UserProfile userId={userId} />
    </ErrorBoundary>
  );
}
```

When any value in `resetKeys` changes (compared with `Object.is`), the boundary clears its
error and renders the children again. Perfect for "navigate to another item" flows.

### `useErrorBoundary`: push errors from handlers

```jsx
import { useErrorBoundary } from "react-error-boundary";

function ExportButton() {
  const { showBoundary } = useErrorBoundary();

  async function handleExport() {
    try {
      await exportCsv();
    } catch (error) {
      showBoundary(error); // nearest boundary renders its fallback
    }
  }

  return <button onClick={handleExport}>Export</button>;
}
```

The hook also returns `resetBoundary()`, which a fallback component can call.

### `withErrorBoundary` HOC

```jsx
import { withErrorBoundary } from "react-error-boundary";

const SafeChart = withErrorBoundary(Chart, {
  FallbackComponent: ErrorFallback,
  onError: logError,
});
```

## Granular boundaries: designing resilient UIs

:::eli10 Watertight rooms on a ship
Big ships have walls that split the hull into rooms. If one room floods, you close its
door and the ship keeps sailing. Put error boundaries around independent parts so one
leak doesn't sink everything.
:::

Use layers:

1. **Root boundary** — last line of defense: a full-page "Something went wrong, reload"
   screen. Never let users see a blank page.
2. **Route/page boundary** — a broken page keeps the nav bar and lets users go elsewhere.
3. **Widget boundaries** — independent panels (charts, feeds, recommendations) fail
   alone with a small inline message.

```jsx
export function DashboardPage() {
  return (
    <ErrorBoundary FallbackComponent={PageError}>
      <h1>Dashboard</h1>
      <div className="grid">
        <ErrorBoundary FallbackComponent={WidgetError}>
          <RevenueChart />
        </ErrorBoundary>
        <ErrorBoundary FallbackComponent={WidgetError}>
          <ActivityFeed />
        </ErrorBoundary>
        <ErrorBoundary fallback={null}>
          <Recommendations /> {/* non-essential: just hide it */}
        </ErrorBoundary>
      </div>
    </ErrorBoundary>
  );
}
```

### Pairing error boundaries with Suspense

Data-loading sections have three states: loading, error, success. Put the error
boundary **outside** Suspense so it also catches rejected promises:

```jsx
function AsyncSection({ children, name }) {
  return (
    <ErrorBoundary FallbackComponent={WidgetError}>
      <Suspense fallback={<Skeleton label={name} />}>{children}</Suspense>
    </ErrorBoundary>
  );
}
```

:::tip Router error elements
React Router has its own per-route `errorElement` / `ErrorBoundary` that catches render
and loader errors. Next.js App Router uses `error.tsx` files (a Client Component that
receives `error` and `reset`) per route segment, plus `global-error.tsx` for the root
layout. These are error boundaries managed by the framework — use them for routes, and
`react-error-boundary` for widgets inside pages.
:::

:::warning Retrying without fixing the cause
`resetErrorBoundary` re-renders the same children. If the cause (bad cached data, a
failed query) is still there, it fails again immediately. Clear the cause in `onReset`:
reset the query, clear the bad state, or navigate away.
:::

## React 19 root error options

React 19 changed how errors are reported and added three options to `createRoot` and
`hydrateRoot`:

```jsx
import { createRoot } from "react-dom/client";

const root = createRoot(document.getElementById("root"), {
  // Error caught by an error boundary
  onCaughtError(error, errorInfo) {
    monitoring.captureException(error, {
      level: "warning",
      extra: { componentStack: errorInfo.componentStack },
    });
  },
  // Error NOT caught by any boundary (the root will unmount)
  onUncaughtError(error, errorInfo) {
    monitoring.captureException(error, {
      level: "fatal",
      extra: { componentStack: errorInfo.componentStack },
    });
    showFullPageCrashScreen();
  },
  // React recovered automatically, e.g. a hydration mismatch was fixed by
  // re-rendering on the client
  onRecoverableError(error, errorInfo) {
    monitoring.captureMessage(`Recoverable: ${error.message}`);
  },
});

root.render(<App />);
```

| Option | Fires when | Default behaviour |
|---|---|---|
| `onCaughtError` | A boundary caught the error | `console.error` |
| `onUncaughtError` | No boundary caught it | `window.reportError` |
| `onRecoverableError` | React recovered on its own | `window.reportError` (or `console.error`) |

:::note What changed in React 19
React 18 re-threw caught errors and logged them twice, which made reporting noisy and
duplicated. React 19 reports each error **once** through these channels and no longer
re-throws. That makes these options the single best place to hook up monitoring.
:::

## Logging to monitoring services

:::eli10 A black box on an airplane
When something goes wrong in a plane, the black box records what happened right before.
Your monitoring service is the app's black box: it records the error, where it
happened, and what the user was doing.
:::

A good error report includes:

- The **error** and its JavaScript stack (with source maps uploaded, so it's readable).
- The **component stack** (`errorInfo.componentStack`).
- **Context**: user id (not personal data), route, release version, feature flags.
- **Breadcrumbs**: recent clicks, navigations and network calls.

```jsx
// monitoring.js — a thin wrapper so you can swap vendors (Sentry, Datadog, ...)
export function logError(error, extra = {}) {
  if (import.meta.env.DEV) {
    console.error(error, extra);
    return;
  }
  navigator.sendBeacon?.(
    "/api/client-errors",
    JSON.stringify({
      message: error?.message,
      stack: error?.stack,
      url: location.href,
      release: import.meta.env.VITE_RELEASE,
      ...extra,
    })
  );
}
```

Also catch what React never sees:

```js
window.addEventListener("error", e => logError(e.error ?? e.message));
window.addEventListener("unhandledrejection", e => logError(e.reason));
```

:::tip Vendor SDKs integrate with React
Sentry, Datadog and similar SDKs provide their own `ErrorBoundary` components and helpers
for React 19's root options (for example Sentry's `reactErrorHandler`). Use them if your
team already uses that vendor; the concepts above stay the same.
:::

:::warning Don't leak secrets in error messages
Error fallbacks visible to users should not print raw messages that may contain SQL,
tokens or internal URLs. Show a friendly message and an error id; send the details to
monitoring only.
:::

## Practice

:::question Q1. Which of these does an error boundary catch?
1. A `TypeError` thrown inside `render`
2. An error thrown inside `onClick`
3. An error thrown inside `useEffect`
4. A rejected promise in `setTimeout`

**Answer:** 1 and 3. Rendering and effects run under React's control. Event handlers (2)
and async callbacks (4) run outside React's render/commit stack; handle them with
`try/catch`, `showBoundary`, or React 19 transitions/Actions.
:::

:::question Q2. Why must an error boundary still be a class component?
**Answer:** Boundaries rely on the class lifecycle methods
`static getDerivedStateFromError` and `componentDidCatch`, and React has not added a hook
equivalent. In practice you write one class (or use `react-error-boundary`) and use it
everywhere as a normal component.
:::

:::question Q3. What is the difference between `getDerivedStateFromError` and `componentDidCatch`?
**Answer:** `getDerivedStateFromError` runs in the render phase and must be pure: it
returns state that switches the UI to the fallback. `componentDidCatch` runs in the
commit phase and is for side effects like logging, and it receives the component stack.
:::

:::question Q4. What does `resetKeys` do in `react-error-boundary`?
**Answer:** It is an array of values. When any value changes after an error was
caught, the boundary resets itself and tries to render its children again. It is useful
when the user navigates to a different id or changes a filter.
:::

:::question Q5. An error is thrown inside the error boundary's own fallback. What happens?
**Answer:** A boundary can't catch its own errors. The error propagates to the next
boundary up the tree; if there is none, the root unmounts and `onUncaughtError` fires.
Keep fallbacks extremely simple.
:::

:::question Q6. When would `onRecoverableError` fire?
**Answer:** When React hit an error but recovered by itself — typically a hydration
mismatch or a server rendering error inside a Suspense boundary that React fixed by
rendering that part on the client. The UI is fine, but you should log it because it
often reveals a real bug (and costs performance).
:::

:::question Q7. Why put the error boundary outside the Suspense boundary, not inside?
**Answer:** If the data request rejects, the error is thrown from the suspended
component. A boundary outside Suspense catches it and replaces the whole section
(including the loading state) with an error fallback. Inside Suspense, it would only
wrap part of the content and the order of states becomes confusing.
:::

:::exercise Build a minimal ErrorBoundary with resetKeys
Write a class `ErrorBoundary` that accepts `fallback` (a function
`({ error, reset }) => JSX`), `onError`, and `resetKeys`. It must reset when any
reset key changes.

**Solution**

```jsx
import { Component } from "react";

const changed = (a = [], b = []) =>
  a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]));

export class ErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    this.props.onError?.(error, info);
  }

  componentDidUpdate(prevProps) {
    if (this.state.error && changed(prevProps.resetKeys, this.props.resetKeys)) {
      this.reset();
    }
  }

  reset = () => this.setState({ error: null });

  render() {
    const { error } = this.state;
    if (error) return this.props.fallback({ error, reset: this.reset });
    return this.props.children;
  }
}
```

Why it works: the error state switches rendering to the fallback. `componentDidUpdate`
compares old and new reset keys after each update and clears the error when they differ.
:::

:::exercise Route an async click error to the boundary
Using `react-error-boundary`, make a `RefreshButton` whose failed `await refresh()`
shows the nearest boundary's fallback.

**Solution**

```jsx
import { ErrorBoundary, useErrorBoundary } from "react-error-boundary";

function RefreshButton({ refresh }) {
  const { showBoundary } = useErrorBoundary();
  return (
    <button
      onClick={async () => {
        try {
          await refresh();
        } catch (e) {
          showBoundary(e);
        }
      }}
    >
      Refresh
    </button>
  );
}

export function Panel({ refresh }) {
  return (
    <ErrorBoundary
      fallbackRender={({ error, resetErrorBoundary }) => (
        <div role="alert">
          Failed: {error.message}
          <button onClick={resetErrorBoundary}>Retry</button>
        </div>
      )}
    >
      <RefreshButton refresh={refresh} />
    </ErrorBoundary>
  );
}
```

Why it works: `showBoundary` stores the error in state so it is re-thrown during the next
render, where the boundary can catch it.
:::

:::exercise Wire React 19 root error reporting
Set up `createRoot` so caught errors are logged as warnings, uncaught errors as fatal and
also render a static "Please reload" message, and recoverable errors are counted.

**Solution**

```jsx
import { createRoot } from "react-dom/client";
import { App } from "./App.jsx";
import { logError } from "./monitoring.js";

const container = document.getElementById("root");
let recoverableCount = 0;

const root = createRoot(container, {
  onCaughtError: (error, info) =>
    logError(error, { level: "warning", stack: info.componentStack }),
  onUncaughtError: (error, info) => {
    logError(error, { level: "fatal", stack: info.componentStack });
    container.textContent = "Something went wrong. Please reload the page.";
  },
  onRecoverableError: (error) => {
    recoverableCount += 1;
    logError(error, { level: "info", recoverableCount });
  },
});

root.render(<App />);
```

Why it works: React 19 calls each handler once per error. After an uncaught error the
React tree is unmounted, so writing plain text into the container is safe.
:::

:::remember
- Without a boundary, a render error unmounts the whole React tree.
- Boundaries catch render, effect, lifecycle, `use()`/Suspense and async Action errors.
- They do not catch event handlers, plain async code, SSR, or their own errors.
- A boundary is a class with `getDerivedStateFromError` (UI) and `componentDidCatch` (log).
- `react-error-boundary` adds `FallbackComponent`, `resetKeys`, `onReset`,
  `useErrorBoundary().showBoundary`.
- Layer boundaries: root, route, widget. Put them outside Suspense boundaries.
- React 19 root options `onCaughtError`, `onUncaughtError`, `onRecoverableError` are the
  best hook for monitoring.
- Show friendly messages to users; send details to monitoring.
:::
