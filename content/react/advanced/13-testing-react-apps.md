# Testing React Apps

:::goals
- Understand the testing trophy and what kind of test gives the most confidence
- Set up Vitest (or Jest) with React Testing Library
- Query the DOM like a user, in the right priority (`getByRole` first)
- Simulate users with `user-event` and wait for async UI with `findBy` and `waitFor`
- Mock modules and timers, and mock the network with MSW
- Test custom hooks, and components that need context, TanStack Query or Redux
- Use snapshots sparingly, add automated accessibility checks, and write Playwright E2E tests
- Decide what to test and what not to
:::

## Why test, and which tests?

:::eli10 Checking a car before a road trip
You could check every screw one by one (unit tests), or start the engine and drive
around the block (integration tests), or do the whole trip with luggage (end-to-end
tests). Checking screws is fast but doesn't tell you the car drives. The whole trip
proves everything but takes all day. Driving around the block gives the most
confidence for the time spent.
:::

Tests let you change code without fear. The question is **which** tests give the most
confidence per minute of writing and running. Kent C. Dodds' **testing trophy** answers
it for frontend apps:

```text
              ___________
             /   E2E     \        few: real browser, whole app (Playwright)
            /-------------\
           |  Integration  |      MOST: several components together, mocked network
           |               |
            \-------------/
             \   Unit    /        some: pure functions, hooks, tricky logic
              \_________/
             [   Static  ]        always: TypeScript + ESLint
```

- **Static**: TypeScript and ESLint catch typos and type errors for free.
- **Unit**: a function or hook in isolation. Fast, precise, but can pass while the app is
  broken.
- **Integration**: render a feature (a form with its inputs, validation and submit),
  interact like a user, and check the result. Best value for React apps.
- **E2E**: drive a real browser against the running app. Highest confidence, slowest,
  most brittle. Use for critical flows (sign up, checkout).

:::tip The guiding principle
"The more your tests resemble the way your software is used, the more confidence they
can give you." Test **behaviour users see**, not implementation details like state
variable names or which hook you used.
:::

## Setup: Vitest + React Testing Library

```bash
npm install -D vitest jsdom @testing-library/react @testing-library/dom \
  @testing-library/user-event @testing-library/jest-dom
```

```ts
// vite.config.ts
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",          // a fake browser DOM in Node
    globals: true,                 // describe/it/expect without imports
    setupFiles: ["./src/test/setup.ts"],
  },
});
```

```ts
// src/test/setup.ts
import "@testing-library/jest-dom/vitest"; // adds toBeInTheDocument(), toHaveValue()...
```

Add scripts to `package.json`:

```json
{ "scripts": { "test": "vitest", "test:run": "vitest run" } }
```

:::note Jest
Jest works the same way with `testEnvironment: "jsdom"` (the `jest-environment-jsdom`
package) and `@testing-library/jest-dom` in setup. The APIs in this chapter (`vi.fn`,
`vi.mock`) map to `jest.fn`, `jest.mock`. Vitest is the common choice for Vite projects
because it reuses the Vite config and is fast.
:::

## Your first test

```jsx
// Counter.jsx
export function Counter() {
  const [count, setCount] = useState(0);
  return (
    <>
      <p>Count: {count}</p>
      <button onClick={() => setCount(c => c + 1)}>Increment</button>
    </>
  );
}
```

```jsx
// Counter.test.jsx
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Counter } from "./Counter";

test("increments when the button is clicked", async () => {
  const user = userEvent.setup();
  render(<Counter />);

  expect(screen.getByText("Count: 0")).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Increment" }));

  expect(screen.getByText("Count: 1")).toBeInTheDocument();
});
```

Arrange (render), act (click), assert (check what the user sees). No access to `count`
state, no shallow rendering, no component internals.

## Query priority

:::eli10 Find things the way a person would
A person doesn't find the "Buy" button by its secret ID number. They look for a button
that says "Buy". Tests should find elements the same way — and if a test can't find
the button by its name, maybe a screen-reader user can't either.
:::

Testing Library recommends this order:

| Priority | Query | Use for |
|---|---|---|
| 1 | `getByRole("button", { name: /save/i })` | Almost everything: buttons, links, headings, textboxes, checkboxes |
| 2 | `getByLabelText("Email")` | Form fields |
| 3 | `getByPlaceholderText` | Only if there's no label (fix that instead!) |
| 4 | `getByText` | Non-interactive text (paragraphs, messages) |
| 5 | `getByDisplayValue` | Current value of filled inputs |
| 6 | `getByAltText`, `getByTitle` | Images, titled elements |
| 7 | `getByTestId` | Last resort, when nothing user-visible identifies it |

Query **variants**:

| Variant | No match | Many matches | Async? | Use |
|---|---|---|---|---|
| `getBy...` | Throws | Throws | No | Element should be there now |
| `queryBy...` | Returns `null` | Throws | No | Assert something is **absent** |
| `findBy...` | Rejects | Rejects | Yes (waits, default 1s) | Element appears **later** |
| `getAllBy` / `queryAllBy` / `findAllBy` | — | Returns array | — | Lists |

```jsx
expect(screen.queryByRole("alert")).not.toBeInTheDocument(); // absent
expect(await screen.findByText("Saved!")).toBeVisible();      // appears later

const list = screen.getByRole("list", { name: "Cart" });
expect(within(list).getAllByRole("listitem")).toHaveLength(3); // scoped queries
```

:::tip Discover queries
`screen.debug()` prints the current DOM. `screen.logTestingPlaygroundURL()` gives a link
that suggests the best query for each element. Use `getByRole` with a `name` option —
roles come from semantic HTML (`<button>`, `<nav>`, `<h2>`) and ARIA.
:::

## Simulating users with `user-event`

`user-event` simulates **full interactions** (pointer down, focus, key down, input,
key up, click) instead of firing a single synthetic event like `fireEvent`. It catches
bugs such as typing into a disabled input.

```jsx
test("submits the login form", async () => {
  const user = userEvent.setup();
  const onSubmit = vi.fn();
  render(<LoginForm onSubmit={onSubmit} />);

  await user.type(screen.getByLabelText("Email"), "ana@example.com");
  await user.type(screen.getByLabelText("Password"), "s3cret!");
  await user.click(screen.getByRole("checkbox", { name: "Remember me" }));
  await user.click(screen.getByRole("button", { name: "Sign in" }));

  expect(onSubmit).toHaveBeenCalledWith({
    email: "ana@example.com",
    password: "s3cret!",
    remember: true,
  });
});
```

Other useful calls: `user.keyboard("{Enter}")`, `user.tab()`, `user.selectOptions(select,
"pro")`, `user.clear(input)`, `user.upload(input, file)`, `user.hover(el)`.

:::warning Always await user-event
All `user-event` v14 methods return promises. Forgetting `await` means the assertion runs
before the interaction finishes, causing flaky tests and "not wrapped in act(...)"
warnings.
:::

## Async utilities: `findBy` and `waitFor`

```jsx
test("loads and shows the user", async () => {
  render(<UserProfile id="1" />);

  expect(screen.getByText(/loading/i)).toBeInTheDocument();
  expect(await screen.findByRole("heading", { name: "Ana" })).toBeInTheDocument();
  expect(screen.queryByText(/loading/i)).not.toBeInTheDocument();
});
```

`waitFor(callback)` retries the callback until it stops throwing (or times out). Use it
for assertions that aren't about an element appearing:

```jsx
await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
```

:::warning waitFor mistakes
- Don't put side effects (clicks) inside `waitFor` — it may run them many times.
- Prefer `findBy` over `waitFor(() => getBy...)`; it's shorter and gives better errors.
- Put one assertion per `waitFor` so failures are clear.
- `waitForElementToBeRemoved(() => screen.queryByText("Loading"))` waits for removal.
:::

## Mocking modules and timers

### Modules

```jsx
// UserGreeting.jsx imports { getCurrentUser } from "./api"
import { vi } from "vitest";
import { getCurrentUser } from "./api";

vi.mock("./api", () => ({
  getCurrentUser: vi.fn(),
}));

test("greets the user", async () => {
  vi.mocked(getCurrentUser).mockResolvedValue({ name: "Ana" });
  render(<UserGreeting />);
  expect(await screen.findByText("Hello, Ana")).toBeInTheDocument();
});
```

`vi.mock` calls are **hoisted** to the top of the file, so they apply before imports.
Use `vi.spyOn(object, "method")` to observe or replace a single method, and restore with
`vi.restoreAllMocks()` (or `restoreMocks: true` in config).

:::warning Mock at the boundary
Mocking your own child components or hooks couples tests to implementation and lets real
bugs slip through. Mock things at the **edges** of your app: the network (MSW), the
clock, browser APIs that jsdom lacks (`IntersectionObserver`, `matchMedia`), and
third-party services.
:::

### Timers

```jsx
test("hides the toast after 3 seconds", async () => {
  vi.useFakeTimers();
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  render(<ToastDemo />);

  await user.click(screen.getByRole("button", { name: "Show toast" }));
  expect(screen.getByRole("status")).toHaveTextContent("Saved");

  act(() => vi.advanceTimersByTime(3000));
  expect(screen.queryByRole("status")).not.toBeInTheDocument();

  vi.useRealTimers();
});
```

Wrap manual timer advances in `act` (import it from `react`) so React flushes the
resulting updates. Tell `user-event` about fake timers with `advanceTimers`, or it will
wait for real time and hang.

## Mocking the network with MSW

:::eli10 A pretend post office
Instead of sending real letters, your tests send letters to a pretend post office that
always replies with the answer you prepared. Your app doesn't know it's pretend, so
everything else works exactly like in real life.
:::

Mock Service Worker intercepts requests at the network level (in Node via interceptors,
in the browser via a Service Worker). Your components, `fetch`, TanStack Query and Axios
run unchanged.

```bash
npm install -D msw
```

```js
// src/test/handlers.js — MSW 2.x syntax
import { http, HttpResponse } from "msw";

export const handlers = [
  http.get("/api/users/:id", ({ params }) =>
    HttpResponse.json({ id: params.id, name: "Ana" })
  ),
  http.post("/api/todos", async ({ request }) => {
    const body = await request.json();
    return HttpResponse.json({ id: "t1", ...body }, { status: 201 });
  }),
];
```

```js
// src/test/server.js
import { setupServer } from "msw/node";
import { handlers } from "./handlers";
export const server = setupServer(...handlers);

// src/test/setup.ts (add)
import { server } from "./server";
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
```

Override per test for error cases:

```jsx
test("shows an error when the server fails", async () => {
  server.use(
    http.get("/api/users/:id", () => new HttpResponse(null, { status: 500 }))
  );
  renderWithProviders(<UserProfile id="1" />);
  expect(await screen.findByRole("alert")).toHaveTextContent(/could not load/i);
});
```

:::tip Reuse MSW handlers everywhere
The same handlers can power the dev server (browser worker), Storybook and tests, so
your mocks stay consistent. Relative URLs like `/api/users` need a base URL in Node; set
one in your API client or use absolute URLs in tests.
:::

## Testing custom hooks with `renderHook`

```jsx
import { act, renderHook } from "@testing-library/react";
import { useCounter } from "./useCounter";

test("useCounter increments and resets", () => {
  const { result } = renderHook(() => useCounter({ initial: 5 }));

  expect(result.current.count).toBe(5);
  act(() => result.current.inc());
  expect(result.current.count).toBe(6);
  act(() => result.current.reset());
  expect(result.current.count).toBe(5);
});

test("reacts to new props", () => {
  const { result, rerender } = renderHook(({ value }) => useDebouncedValue(value, 0), {
    initialProps: { value: "a" },
  });
  rerender({ value: "b" });
  // ...assert with waitFor / fake timers
});
```

Read through `result.current` **after** each `act`, not from a stale destructured
variable. If a hook is only used by one component, testing it through that component is
often better.

## Components that need providers: custom render

Components that use the router, TanStack Query, a theme or Redux need providers. Create
a custom `render` once:

```jsx
// src/test/utils.jsx
import { render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { Provider } from "react-redux";
import { setupStore } from "../app/store";

export function renderWithProviders(
  ui,
  { route = "/", preloadedState, store = setupStore(preloadedState), ...options } = {}
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

  function Wrapper({ children }) {
    return (
      <Provider store={store}>
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={[route]}>{children}</MemoryRouter>
        </QueryClientProvider>
      </Provider>
    );
  }

  return { store, queryClient, ...render(ui, { wrapper: Wrapper, ...options }) };
}
```

```jsx
test("shows items from the preloaded cart", () => {
  renderWithProviders(<CartBadge />, {
    preloadedState: { cart: { items: [{ id: "1", qty: 2 }] } },
  });
  expect(screen.getByText("2")).toBeInTheDocument();
});
```

:::warning Fresh state per test
Create a **new** store and `QueryClient` in each render. Sharing them between tests leaks
cache and state, so test order starts to matter. Turn off retries, or error tests wait
through three retries with back-off.
:::

For Redux, prefer testing **connected components with a real store** (preloaded state)
over mocking `useSelector`. Volume 4 covers testing reducers, thunks and RTK Query.

## Snapshot tests (sparingly)

```jsx
test("renders the badge", () => {
  const { container } = render(<Badge tone="success">Paid</Badge>);
  expect(container.firstChild).toMatchInlineSnapshot(`
    <span class="badge badge-success">Paid</span>
  `);
});
```

Snapshots record output and fail when it changes. Problems:

- Big snapshots get approved without reading ("just press `u`").
- They fail on harmless markup changes and pass on real behaviour bugs.

Use them for **small, stable** outputs (a serializer, a tiny component, an error message
format), preferably **inline** so reviewers see them. Prefer explicit assertions.

## Accessibility checks with axe

```bash
npm install -D jest-axe
```

```jsx
import { axe, toHaveNoViolations } from "jest-axe";
expect.extend(toHaveNoViolations);

test("signup form has no detectable a11y violations", async () => {
  const { container } = render(<SignupForm />);
  expect(await axe(container)).toHaveNoViolations();
});
```

`axe-core` finds problems like missing labels, invalid ARIA, buttons without names and
duplicate ids. It works with Vitest too (`vitest-axe` is an alternative wrapper).

:::note What axe can't do in jsdom
jsdom doesn't compute layout or real styles, so color-contrast checks don't work there.
Automated tools catch only part of accessibility issues; keyboard and screen-reader
testing are still needed (Chapter 14). Playwright with `@axe-core/playwright` can run axe
in a real browser.
:::

## End-to-end tests with Playwright

```bash
npm init playwright@latest
```

```ts
// playwright.config.ts (excerpt)
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  use: { baseURL: "http://localhost:5173", trace: "on-first-retry" },
  webServer: { command: "npm run dev", url: "http://localhost:5173" },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
});
```

```ts
// e2e/checkout.spec.ts
import { test, expect } from "@playwright/test";

test("user can buy a product", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Blue Sneakers" }).click();
  await page.getByRole("button", { name: "Add to cart" }).click();
  await page.getByRole("link", { name: /cart/i }).click();

  await expect(page.getByRole("heading", { name: "Your cart" })).toBeVisible();
  await page.getByRole("button", { name: "Checkout" }).click();
  await page.getByLabel("Card number").fill("4242 4242 4242 4242");
  await page.getByRole("button", { name: "Pay" }).click();

  await expect(page.getByText("Thank you for your order")).toBeVisible();
});
```

Playwright **auto-waits** for elements to be visible and enabled before acting, and
`expect(locator)` assertions retry until they pass, so you rarely need manual waits. Its
locators mirror Testing Library's role-based queries. Use `page.route()` to stub network
calls where needed, the trace viewer to debug failures, and `npx playwright codegen` to
record a first draft.

:::tip Keep E2E tests few and focused
Cover the critical money and sign-in paths, run them in CI against a preview deployment,
and seed test data through APIs rather than clicking through setup screens.
:::

:::note Vitest Browser Mode
Vitest also has a Browser Mode that runs component tests in a real browser (via
Playwright or WebdriverIO) instead of jsdom. It's useful when jsdom's gaps (layout, real
CSS, some browser APIs) get in the way.
:::

## What to test, and what not to

| Test | Don't test |
|---|---|
| What the user sees after an action | Internal state values or variable names |
| Form validation messages and submit payloads | That `useState` was called |
| Loading, empty, error and success states | Third-party library internals |
| Accessibility basics (roles, labels) | Exact CSS class names (unless they are the API) |
| Edge cases: empty lists, long text, permissions | Implementation details that change in refactors |
| Bug regressions (write the test that would have caught it) | Trivial components with no logic |

A good test **fails when the feature breaks** and **passes after a refactor** that keeps
behaviour the same.

## Practice

:::question Q1. What does the testing trophy recommend for React apps?
**Answer:** A base of static analysis (TypeScript, ESLint), some unit tests for pure
logic, the **most** effort on integration tests (features rendered together, user-like
interaction, mocked network), and a few end-to-end tests for critical flows. Integration
tests give the best confidence for their cost.
:::

:::question Q2. Why is `getByRole` the preferred query?
**Answer:** It finds elements the way users and assistive technology do — by role and
accessible name. It encourages semantic, accessible markup, and tests keep working
through refactors that don't change what the user experiences. If `getByRole` can't find
your button, a screen reader user probably can't either.
:::

:::question Q3. When do you use `getBy`, `queryBy` and `findBy`?
**Answer:** `getBy` when the element must exist now (throws otherwise). `queryBy` to
assert absence (returns `null`). `findBy` when the element appears asynchronously (returns
a promise that retries until found or times out).
:::

:::question Q4. Why is `user-event` preferred over `fireEvent`?
**Answer:** `user-event` simulates the full sequence of browser events a real interaction
produces (focus, pointer, keyboard, input), respects disabled states and focus, and
types character by character. `fireEvent` dispatches a single event, which can hide bugs
that real users would hit.
:::

:::question Q5. Why use MSW instead of mocking `fetch` or your API module?
**Answer:** MSW intercepts at the network level, so your real data-fetching code
(fetch/Axios/TanStack Query, headers, JSON parsing, error handling) runs in tests. Tests
don't depend on which HTTP client you use, and the same handlers can be reused in
development and Storybook.
:::

:::question Q6. What's wrong with large snapshot tests?
**Answer:** They're hard to review, so changes are approved blindly; they fail on
harmless markup changes and don't express what behaviour matters. Keep snapshots small
and inline, and prefer explicit assertions.
:::

:::question Q7. Why should each test get a new `QueryClient` and store?
**Answer:** Caches and stores hold state. Sharing them lets data from one test leak into
another, making results depend on test order. Fresh instances isolate tests. Disabling
retries keeps error tests fast and deterministic.
:::

:::exercise Test a search filter
`ProductSearch` renders an input labelled "Search" and a list of products, filtering by
name as you type. Write a test that types "sho" and expects only "Shoes" and "Shorts"
to remain out of `["Shoes", "Shirt", "Shorts"]`.

**Solution**

```jsx
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ProductSearch } from "./ProductSearch";

test("filters products by name", async () => {
  const user = userEvent.setup();
  render(<ProductSearch products={["Shoes", "Shirt", "Shorts"]} />);

  await user.type(screen.getByLabelText("Search"), "sho");

  const items = within(screen.getByRole("list")).getAllByRole("listitem");
  expect(items.map(li => li.textContent)).toEqual(["Shoes", "Shorts"]);
  expect(screen.queryByText("Shirt")).not.toBeInTheDocument();
});
```

Why it works: it interacts through the label (like a user), scopes the query to the
list, and checks both what's present and what's absent.
:::

:::exercise Test loading, success and error with MSW
`TodoList` fetches `GET /api/todos` and shows "Loading…", then a list, or an alert
"Could not load todos" on failure. Write both tests.

**Solution**

```jsx
import { http, HttpResponse } from "msw";
import { screen } from "@testing-library/react";
import { server } from "../test/server";
import { renderWithProviders } from "../test/utils";
import { TodoList } from "./TodoList";

test("shows todos from the API", async () => {
  server.use(
    http.get("/api/todos", () =>
      HttpResponse.json([{ id: "1", title: "Write tests" }])
    )
  );
  renderWithProviders(<TodoList />);

  expect(screen.getByText("Loading…")).toBeInTheDocument();
  expect(await screen.findByText("Write tests")).toBeInTheDocument();
});

test("shows an error when the API fails", async () => {
  server.use(http.get("/api/todos", () => new HttpResponse(null, { status: 500 })));
  renderWithProviders(<TodoList />);

  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load todos");
});
```

Why it works: each test sets its own network response with `server.use`, and
`resetHandlers` in setup cleans it up afterwards. `findBy` waits for the async UI.
:::

:::exercise Test a debounce hook with fake timers
Test `useDebouncedValue(value, delay)` returns the old value until `delay` ms pass.

**Solution**

```jsx
import { act, renderHook } from "@testing-library/react";
import { useDebouncedValue } from "./useDebouncedValue";

test("updates only after the delay", () => {
  vi.useFakeTimers();
  const { result, rerender } = renderHook(
    ({ value }) => useDebouncedValue(value, 300),
    { initialProps: { value: "a" } }
  );

  rerender({ value: "ab" });
  expect(result.current).toBe("a");

  act(() => vi.advanceTimersByTime(299));
  expect(result.current).toBe("a");

  act(() => vi.advanceTimersByTime(1));
  expect(result.current).toBe("ab");

  vi.useRealTimers();
});
```

Why it works: fake timers let the test control time precisely; `act` flushes the state
update the timer triggers, and `result.current` always reads the latest value.
:::

:::remember
- Most confidence per effort: integration tests that use the app like a user.
- Query priority: `getByRole` > `getByLabelText` > text > ... > `getByTestId`.
- `getBy` now, `queryBy` for absence, `findBy` for later; always `await` user-event.
- Mock at the boundaries: network with MSW, timers with fake timers, missing browser APIs.
- `renderHook` for reusable hooks; a custom `renderWithProviders` with fresh store and
  `QueryClient` for connected components.
- Snapshots small and inline; axe for automated a11y checks; Playwright for a few
  critical E2E flows.
- Test behaviour, not implementation.
:::
