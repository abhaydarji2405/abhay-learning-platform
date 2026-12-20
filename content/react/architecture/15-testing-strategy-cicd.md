# Testing Strategy and CI/CD

:::goals
- Compare the testing pyramid and the testing trophy, and choose a balance for your app
- Know what unit, integration, end-to-end, visual regression and contract tests each catch
- Mock the network properly with Mock Service Worker (MSW 2.x) and build good test data
- Design a CI pipeline: lint, typecheck, test, build, preview deploy, E2E
- Use preview environments and trunk-based development
- Release safely with blue/green, canary and feature-flag releases
- Set quality gates: coverage, bundle size budgets, Lighthouse CI
:::

The React Advanced volume taught **how** to write tests with Vitest, React Testing Library
and Playwright. This chapter is about **strategy**: which tests to write, where they run, and
how they combine with your pipeline so every merge to `main` can go to production safely.

## Why a Testing Strategy?

:::eli10 Checking a cake
A baker checks the cake in different ways. They taste each ingredient (is the sugar sweet?),
taste the batter (do the ingredients work together?), and finally eat a slice of the finished
cake (is it actually good?). Tasting only ingredients misses a cake that is burnt. Eating only
finished cakes is slow and wasteful. A good baker mixes all three.
:::

Tests exist to give you **confidence to change code**. Every test has a cost (writing,
running, maintaining, flaking) and a value (bugs it catches, how much it tells you when it
fails). A strategy picks the cheapest mix that gives enough confidence.

Questions a strategy answers:

- What kinds of tests do we write, roughly in what proportion?
- What do we mock, and what do we keep real?
- Where does each kind run (pre-commit, PR, nightly, after deploy)?
- What blocks a merge, and what only warns?

## Pyramid vs Trophy

```text
     Testing pyramid               Testing trophy
     (Mike Cohn)                   (Kent C. Dodds)

        /\   E2E                        ___
       /  \                            / E \        E2E
      /----\  Integration             |-----|
     /      \                         |     |       Integration (biggest)
    /--------\                        |     |
   /   Unit   \  (biggest)             \---/        Unit
  /____________\                       |___|        Static (types, lint)
```

**The pyramid** says: many fast unit tests, fewer integration tests, very few slow E2E tests.
It came from backend and early UI testing where E2E tools were slow and flaky.

**The trophy** (2018) adds **static analysis** at the base (TypeScript and ESLint catch typos
and wrong types for almost free) and makes **integration tests** the biggest part, because for
UIs they give the most confidence per unit of effort: render a feature with its real child
components and real hooks, mock only the network, and interact like a user.

:::concept The guiding principle
"The more your tests resemble the way your software is used, the more confidence they can
give you." Tests that check implementation details (internal state, which hook was called,
CSS class names) break when you refactor even though nothing is broken for users. Tests that
use roles, labels and visible text survive refactors and fail only when behaviour changes.
:::

In practice, for a React app in 2026:

| Layer        | Tooling                                      | Share of tests | Speed     |
|--------------|----------------------------------------------|----------------|-----------|
| Static       | TypeScript strict, ESLint                    | Always on      | Instant   |
| Unit         | Vitest                                       | ~20–30%        | ms        |
| Integration  | Vitest + Testing Library + MSW (jsdom/browser) | ~50–60%      | 10s of ms |
| E2E          | Playwright                                   | ~5–10%         | seconds   |
| Visual       | Chromatic / Playwright screenshots           | Key components | seconds   |
| Contract     | Pact or schema checks                        | Per API / MFE  | ms        |

:::tip Shape follows risk
A utility library is mostly unit tests. A form-heavy dashboard is mostly integration tests.
A payment flow deserves E2E tests even if they are slow. Draw the shape from where your bugs
actually come from.
:::

## The Kinds of Tests

### Unit tests

:::eli10 Testing one brick
Before building a wall, you check one brick: is it solid? Unit tests check one small piece
(a function, a hook, a reducer) all by itself.
:::

Best for pure logic: formatters, reducers, selectors, validation, utility functions.

```ts
// price.ts
export function formatPrice(cents: number, currency = 'USD', locale = 'en-US') {
  const fmt = new Intl.NumberFormat(locale, { style: 'currency', currency });
  return fmt.format(cents / 100);
}

// price.test.ts
import { describe, it, expect } from 'vitest';
import { formatPrice } from './price';

describe('formatPrice', () => {
  it('formats cents as dollars', () => {
    expect(formatPrice(1999)).toBe('$19.99');
  });
  it('supports other locales', () => {
    expect(formatPrice(1999, 'EUR', 'de-DE')).toBe('19,99\u00a0€');
  });
});
```

### Integration tests

:::eli10 Testing a room
Now check a whole room: do the door, light switch and window all work together? Integration
tests render a real feature (many components together) and use it like a person would.
:::

```tsx
// ProductSearch.test.tsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from '../test/server';
import { renderWithProviders } from '../test/render';
import { ProductSearch } from './ProductSearch';

it('shows matching products after typing', async () => {
  server.use(
    http.get('/api/products', ({ request }) => {
      const q = new URL(request.url).searchParams.get('q');
      return HttpResponse.json([{ id: '1', name: `Red ${q}` }]);
    }),
  );
  const user = userEvent.setup();
  renderWithProviders(<ProductSearch />);

  await user.type(screen.getByRole('searchbox', { name: /search products/i }), 'shoe');

  expect(await screen.findByRole('option', { name: 'Red shoe' })).toBeInTheDocument();
});
```

Note what is real: the component tree, hooks, TanStack Query cache, routing. What is fake:
only the network, via MSW.

### End-to-end tests

:::eli10 Testing the whole house
Finally, someone actually lives in the house for a day: walks in the front door, cooks, takes
a shower. E2E tests drive a real browser through a real deployed app, like a robot user.
:::

```ts
// e2e/checkout.spec.ts (Playwright)
import { test, expect } from '@playwright/test';

test('guest can buy a product', async ({ page }) => {
  await page.goto('/products/red-shoe');
  await page.getByRole('button', { name: 'Add to cart' }).click();
  await page.getByRole('link', { name: /cart \(1\)/i }).click();
  await page.getByRole('button', { name: 'Checkout' }).click();

  await page.getByLabel('Email').fill('guest@example.com');
  await page.getByLabel('Card number').fill('4242 4242 4242 4242');
  await page.getByRole('button', { name: 'Pay' }).click();

  await expect(page.getByRole('heading', { name: 'Thank you!' })).toBeVisible();
});
```

Keep E2E for **critical journeys** (sign up, log in, search, checkout, the one thing your
product exists for). Run them against a preview deployment on every PR, and a small smoke set
against production after every deploy.

:::warning Flaky tests destroy trust
A test that fails 1 in 20 runs teaches the team to click "re-run" and ignore red builds.
Causes: fixed `sleep`s, shared test data, animations, real third-party services, test order
dependence. Use Playwright's auto-waiting assertions (`await expect(...).toBeVisible()`),
isolated data per test, and quarantine flaky tests with a ticket and an owner, quickly.
:::

### Visual regression tests

:::eli10 Spot the difference
Remember "spot the difference" puzzles? Visual tests take a picture of each component and
compare it with yesterday's picture. If a button moved two pixels or turned pink, the robot
spots it.
:::

Functional tests don't notice that a CSS change made the header overlap the menu. Visual
tests do. Options: Chromatic (Storybook-based, cloud), Playwright's `toHaveScreenshot()`,
Percy, Argos, Lost Pixel.

```ts
test('pricing card looks right', async ({ page }) => {
  await page.goto('/iframe.html?id=pricing-card--pro');   // a Storybook story
  await expect(page).toHaveScreenshot('pricing-card-pro.png', {
    maxDiffPixelRatio: 0.01,
  });
});
```

Run them on the **design system** (every story, every theme) and a few key pages. Render in a
fixed environment (same browser version, fonts, OS, ideally in Docker) or you will get noise.

### Contract tests

:::eli10 A pinky promise between teams
The kitchen promises the waiter: "When you ask for soup, I will give you a bowl with a spoon."
The waiter promises: "I will only ask for things on the menu." A contract test checks both
sides keep their promise, without needing the whole restaurant open.
:::

Contract tests verify that two separately deployed things agree on an interface:

- **Frontend ↔ API**: consumer-driven contracts with **Pact**: the frontend tests record the
  requests and the response shape they need; the API's CI verifies it can satisfy them.
  Lighter option: validate responses against the OpenAPI schema, or generate typed clients
  from it so drift fails the build.
- **Host ↔ micro-frontend** (chapter 11): the host checks that each remote still exposes the
  modules and prop types it expects, for example by loading `remoteEntry.js` in a test and
  asserting exports, or with Module Federation's generated type packages.

```ts
// A lightweight runtime contract check with Zod at the API boundary
import { z } from 'zod';

export const Product = z.object({
  id: z.string(),
  name: z.string(),
  priceCents: z.number().int().nonnegative(),
  inStock: z.boolean(),
});
export type Product = z.infer<typeof Product>;

// In a contract test against the staging API:
it('GET /api/products matches the contract', async () => {
  const res = await fetch(`${process.env.STAGING_URL}/api/products?limit=5`);
  const body = await res.json();
  expect(() => z.array(Product).parse(body)).not.toThrow();
});
```

## Test Data and Mocking the Network with MSW

:::eli10 A pretend shop
To practise being a cashier, you don't need a real shop with real money. You set up a pretend
shop with toy money that behaves the same way. MSW is a pretend server that answers your app's
requests exactly like the real one, so your app doesn't know the difference.
:::

**Mock Service Worker** intercepts requests at the network level: a Service Worker in the
browser, and request interception in Node. Your code uses real `fetch`, real Axios, real
TanStack Query; nothing in your app is mocked. The same handlers work in unit tests, Storybook,
Playwright and local development.

```ts
// src/mocks/handlers.ts (MSW 2.x API)
import { http, HttpResponse, delay } from 'msw';
import { db } from './db';

export const handlers = [
  http.get('/api/products', ({ request }) => {
    const q = new URL(request.url).searchParams.get('q') ?? '';
    return HttpResponse.json(db.products.filter((p) => p.name.includes(q)));
  }),

  http.post('/api/cart', async ({ request }) => {
    const item = (await request.json()) as { productId: string; qty: number };
    await delay(150);
    return HttpResponse.json({ ok: true, item }, { status: 201 });
  }),

  http.get('/api/me', () =>
    HttpResponse.json({ message: 'Unauthorized' }, { status: 401 })),
];
```

```ts
// src/test/server.ts
import { setupServer } from 'msw/node';
import { handlers } from '../mocks/handlers';
export const server = setupServer(...handlers);

// vitest.setup.ts
import { beforeAll, afterEach, afterAll } from 'vitest';
import { server } from './src/test/server';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());   // remove per-test overrides
afterAll(() => server.close());
```

Per-test overrides make error states easy:

```ts
it('shows a retry button when the API fails', async () => {
  server.use(http.get('/api/products', () => HttpResponse.error()));   // network error
  renderWithProviders(<ProductSearch />);
  expect(await screen.findByRole('button', { name: /try again/i })).toBeVisible();
});
```

:::note MSW version note
MSW 2.0 (late 2023) replaced the `rest.get(..., (req, res, ctx) => res(ctx.json(...)))` API
with `http.get(..., () => HttpResponse.json(...))`, built on the standard Fetch API `Request`
and `Response`. Older tutorials use the 1.x API; it no longer works on 2.x.
:::

### Test data factories

Hard-coded giant JSON fixtures rot. Factories create valid objects with sensible defaults and
let each test override only what it cares about:

```ts
// test/factories.ts
import { faker } from '@faker-js/faker';
import type { Product } from '../api/schemas';

let seq = 0;
export function buildProduct(overrides: Partial<Product> = {}): Product {
  seq += 1;
  return {
    id: `p_${seq}`,
    name: faker.commerce.productName(),
    priceCents: faker.number.int({ min: 100, max: 50_000 }),
    inStock: true,
    ...overrides,
  };
}

// in a test
const outOfStock = buildProduct({ inStock: false });
```

:::tip Seed randomness
If you use Faker, call `faker.seed(123)` in setup so failures are reproducible. Random data
that changes every run turns real bugs into "flaky" ones.
:::

## The CI Pipeline

:::eli10 A car factory line
On a car factory line, each station checks one thing: the frame, the paint, the engine, the
brakes. A car that fails any station is pulled off the line before it reaches a customer. A
CI pipeline is a factory line for your code: each stage checks one thing, cheapest first.
:::

**Continuous Integration** means everyone merges small changes into `main` often, and every
change is automatically verified. **Continuous Delivery** means `main` is always deployable;
**Continuous Deployment** means every green merge actually deploys.

```mermaid
flowchart LR
  PR["Pull request"] --> I["Install with frozen lockfile"]
  I --> L["Lint and format check"]
  I --> T["Typecheck"]
  I --> U["Unit and integration tests"]
  L --> B["Build"]
  T --> B
  U --> B
  B --> G["Bundle size and Lighthouse gates"]
  B --> P["Preview deploy"]
  P --> E["E2E and visual tests on preview"]
  E --> M["Merge to main"]
  M --> D["Deploy to production"]
```

Principles:

- **Fail fast, cheapest first.** Lint and typecheck take seconds; run them in parallel with
  tests. Don't wait 10 minutes for E2E to learn about a missing semicolon.
- **Cache** dependencies (pnpm store) and build outputs. In monorepos, run only what is
  **affected** by the change (`turbo run test --filter=...[origin/main]`, `nx affected -t
  test`, chapter 6) with remote caching.
- **Build once, deploy many.** The same artifact goes to preview, staging and production;
  environment differences come from runtime config, not rebuilds.
- **Keep it under ~10 minutes** for the PR path. Slow CI makes people batch changes, which
  makes changes riskier.

```yaml
# .github/workflows/ci.yml
name: CI
on:
  pull_request:
  push:
    branches: [main]

concurrency:
  group: ci-${{ github.ref }}
  cancel-in-progress: true

jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      - run: pnpm turbo run lint typecheck test build --affected
        env:
          TURBO_TOKEN: ${{ secrets.TURBO_TOKEN }}
          TURBO_TEAM: ${{ vars.TURBO_TEAM }}
      - uses: actions/upload-artifact@v4
        with: { name: web-dist, path: apps/web/dist }

  e2e:
    needs: verify
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      - run: pnpm exec playwright install --with-deps chromium
      # BASE_URL points at the PR's preview deployment; if unset, the Playwright
      # config's webServer option starts `vite preview` locally instead.
      - run: pnpm --filter web exec playwright test
        env:
          BASE_URL: ${{ vars.PREVIEW_BASE_URL }}
      - uses: actions/upload-artifact@v4
        if: failure()
        with: { name: playwright-report, path: apps/web/playwright-report }
```

(Action major versions move over time; pin them, ideally to commit SHAs, and let Dependabot
or Renovate update them.)

:::warning CI secrets and pull requests from forks
Workflows triggered by `pull_request` from forks don't get secrets, by design. Avoid
`pull_request_target` with a checkout of the PR's code: it runs untrusted code with your
secrets. Give jobs minimal `permissions:` and prefer OIDC to long-lived cloud keys.
:::

## Preview Environments

:::eli10 A model home
Before selling a house, builders open a model home that buyers can walk through. A preview
environment is a model home for each pull request: a real, clickable copy of the app with
just that change in it.
:::

Every PR gets its own URL (`pr-1234.preview.example.com`) built from that branch. Platforms
like Vercel and Netlify do this out of the box; on AWS or Kubernetes you script it (one S3
prefix or namespace per PR, torn down when the PR closes).

Why they matter:

- Designers, PMs and QA review the **real thing**, not screenshots.
- E2E and visual tests run against a production-like build.
- For micro-frontends, a preview of one remote can be loaded into the shared host by
  overriding the remote's URL (via an import-map override or a query parameter the host
  honours in non-production), so teams test in context.

:::tip Seed data for previews
Point previews at a staging API with seeded data, or at MSW in the browser for pure-frontend
changes. Never at production data with real customers' information.
:::

## Trunk-Based Development

:::eli10 One shared notebook
Imagine a class writing one story together. If each kid writes their chapter in a separate
notebook for a month, combining them at the end is a mess: names change, plots clash. If
everyone adds a paragraph to the one shared notebook every day, it stays a single story.
:::

In **trunk-based development**, everyone integrates into `main` (the trunk) at least daily,
through short-lived branches (hours to a day or two) and small PRs. Unfinished work hides
behind **feature flags** (chapter 14), so `main` is always releasable.

Compared with long-lived feature branches (GitFlow-style), it means: fewer merge conflicts,
earlier feedback, smaller and safer deploys. It requires: fast, reliable CI; good test
coverage of behaviour; feature flags; and a culture of small changes.

```text
Trunk-based:   main  --o--o--o--o--o--o--o--o--  (deploy any green commit)
                        \_/   \_/  \__/
                     small branches, merged within a day

Long-lived:    main  --o-----------------------o--
                        \__o--o--o--o--o--o__/    (big painful merge)
```

The DORA research program consistently links trunk-based development, small batches and
deployment automation with higher software delivery performance (lead time, deploy frequency,
change failure rate, time to restore).

## Release Strategies

:::eli10 Trying a new recipe
A restaurant with a new recipe can switch the whole menu at once (risky), keep the old kitchen
ready in case (blue/green), let only one table taste it first (canary), or cook it but only
serve it to people who ask (feature flag).
:::

### Blue/green

Two identical production environments. **Blue** serves users; you deploy to **green**, test it,
then switch traffic in one step. Rollback = switch back.

For static frontends this is natural: each build is uploaded to an immutable, versioned
location (`/releases/4f3c9a/`), and "switching" means pointing `index.html` (or the CDN origin,
or the manifest the host reads) at the new version. Hashed assets from the old version stay
available so users mid-session don't get 404s on lazy chunks.

### Canary

Send a small percentage of traffic (1%, then 10%, 50%, 100%) to the new version, watching
error rates and Web Vitals at each step. Automatic rollback if guardrail metrics degrade.

```mermaid
flowchart LR
  U["Users"] --> LB["CDN or edge router"]
  LB -->|"95 percent"| V1["Release 4.11 stable"]
  LB -->|"5 percent"| V2["Release 4.12 canary"]
  V2 --> MON["Monitoring: errors, vitals"]
  MON -->|"healthy"| PROM["Promote to 100 percent"]
  MON -->|"regression"| RB["Roll back"]
```

Make the assignment **sticky** (cookie-based) so one user doesn't bounce between versions on
each request, which would mix chunk versions.

### Feature-flag releases

Deploy the code dark (flag off), then release by flipping the flag for internal users, beta
users, a percentage, everyone. Rollback is a flag flip, no deploy. This is the finest-grained
control and works alongside the infrastructure strategies above.

| Strategy      | Rollback speed | Granularity       | Infra cost  | Best for                  |
|---------------|----------------|-------------------|-------------|---------------------------|
| Big bang      | Redeploy       | Whole app         | Low         | Tiny apps, internal tools |
| Blue/green    | Seconds        | Whole app         | Medium      | Whole-version switches    |
| Canary        | Seconds        | % of traffic      | Medium      | Catching regressions early |
| Feature flags | Instant        | Feature, user     | Vendor/tool | Product changes, tests    |

:::warning Skew between frontend and backend
During any rollout, old frontends talk to new backends and vice versa. Make API changes
backward compatible (expand, migrate, contract): add new fields first, deploy clients that
use them, then remove old fields much later. Next.js and Vercel offer "skew protection" for
the frontend-server pair; other setups need versioned assets and tolerant APIs.
:::

## Quality Gates

:::eli10 The height bar at a ride
Theme park rides have a "you must be this tall" sign. No exceptions, no arguing with the staff.
Quality gates are those signs for code: if the bundle is too big or the score too low, the
change can't ride to production.
:::

A **quality gate** is an automated check that blocks a merge (or warns) when a measurable
threshold is crossed.

### Coverage

```ts
// vitest.config.ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    setupFiles: ['./vitest.setup.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      thresholds: { lines: 80, functions: 80, branches: 75, statements: 80 },
      exclude: ['**/*.stories.tsx', '**/mocks/**', '**/*.d.ts'],
    },
  },
});
```

:::concept Coverage is a floor, not a goal
Coverage tells you which lines **ran**, not which behaviours were **checked**. A test with no
assertions can reach 100%. Use coverage to find untested areas and to stop it falling; review
test quality in code review. Mutation testing (Stryker) measures whether tests actually catch
changes, if you want a stronger signal.
:::

### Bundle size budgets

In `package.json`, using the size-limit tool:

```json
{
  "size-limit": [
    { "path": "dist/assets/index-*.js", "limit": "170 kB", "gzip": true },
    { "path": "dist/assets/vendor-*.js", "limit": "120 kB", "gzip": true }
  ],
  "scripts": { "size": "size-limit" }
}
```

Run `pnpm size` in CI and post the diff on the PR, so "this PR adds 40 kB" is visible before
merge. Tie budgets to the performance goals in chapter 12.

### Lighthouse CI

```js
// lighthouserc.js
module.exports = {
  ci: {
    collect: {
      url: ['http://localhost:4173/', 'http://localhost:4173/products'],
      startServerCommand: 'pnpm preview',
      numberOfRuns: 3,                         // reduce noise
    },
    assert: {
      assertions: {
        'categories:performance': ['error', { minScore: 0.9 }],
        'categories:accessibility': ['error', { minScore: 0.95 }],
        'largest-contentful-paint': ['warn', { maxNumericValue: 2500 }],
        'cumulative-layout-shift': ['error', { maxNumericValue: 0.1 }],
        'total-blocking-time': ['warn', { maxNumericValue: 200 }],
      },
    },
    upload: { target: 'temporary-public-storage' },
  },
};
```

Lighthouse is a **lab** test: it can't measure INP (which needs real interactions) and varies
between runs. Use it to catch regressions; use RUM (chapter 12) for the truth about users.

### A sensible gate list

| Gate                          | Blocks merge? | Why                              |
|-------------------------------|---------------|----------------------------------|
| Lint, format, typecheck       | Yes           | Cheap, objective                 |
| Unit + integration tests      | Yes           | Core behaviour                   |
| E2E critical journeys         | Yes           | Money paths                      |
| Coverage does not drop        | Yes (soft floor) | Prevents erosion              |
| Bundle size budget            | Yes           | Performance regressions are sneaky |
| Lighthouse scores             | Warn or block | Noisy; use several runs          |
| Visual diffs                  | Needs approval | Humans decide if change is intended |
| Dependency audit (high/critical) | Yes        | Supply chain (chapter 13)        |

## Practice

:::question Q1. What is the main difference between the testing pyramid and the testing trophy?
**Answer:** The pyramid makes unit tests the largest layer, with fewer integration and very
few E2E tests. The trophy adds static analysis (TypeScript, ESLint) as the base and makes
integration tests the largest layer, because for UIs they give the most confidence per cost:
they test real components together the way users use them, mocking only the network.
:::

:::question Q2. Why does MSW give more confidence than mocking `fetch` or a custom API hook with `vi.mock`?
**Answer:** MSW intercepts at the network layer, so your real `fetch`/Axios calls, request
building, headers, response parsing, TanStack Query caching and error handling all run. Mocking
`fetch` or your hook skips that code, so bugs in it go unnoticed, and tests become coupled to
implementation details. MSW handlers are also reusable in Storybook, Playwright and local dev.
:::

:::question Q3. What does this test actually prove, and what is wrong with it?
```tsx
it('renders', () => {
  const { container } = render(<Checkout />);
  expect(container).toBeTruthy();
});
```
**Answer:** It only proves rendering didn't throw synchronously. `container` is always truthy,
so the assertion can never fail. It adds coverage without checking behaviour. A better test
asserts something a user would see or do, e.g. `expect(screen.getByRole('button', { name:
'Pay' })).toBeEnabled()` after filling the form.
:::

:::question Q4. Explain canary releases and why sticky assignment matters for SPAs.
**Answer:** A canary sends a small share of traffic to the new version and watches metrics
before widening rollout, rolling back on regressions. SPAs load chunks lazily; if a user's
requests alternate between versions, the HTML from one version may request chunk files that
only exist (or differ) in the other, causing load errors. Sticky assignment (cookie) keeps
each user on one version for the session.
:::

:::question Q5. Why can't Lighthouse CI gate on INP, and what do you use instead?
**Answer:** INP measures latency of real user interactions across a whole visit; a Lighthouse
navigation run has no user interactions. Lighthouse reports Total Blocking Time as a lab proxy.
Use RUM (the `web-vitals` library feeding your analytics) to track INP at the 75th percentile
in production, and gate on TBT in CI as an early warning.
:::

:::question Q6. What are the prerequisites for trunk-based development to work?
**Answer:** Fast and reliable CI (so merging many times a day is cheap), good automated tests
of behaviour, feature flags to hide unfinished work, small PRs with quick reviews, and the
ability to deploy and roll back easily. Without these, frequent merges to `main` would break
things often.
:::

:::question Q7. A new API field is renamed from `price` to `priceCents`. How do you ship this without breaking anyone during rollout?
**Answer:** Use expand/contract. Expand: the API returns both `price` and `priceCents`.
Migrate: deploy frontends that read `priceCents` (falling back to `price`), wait until old
frontend versions are gone (cached tabs, mobile apps). Contract: remove `price` from the API.
A contract test pins the shape both sides rely on at each step.
:::

:::exercise Write MSW handlers and a test for loading, success and error states
Given a `<UserList />` that fetches `/api/users` and shows "Loading…", then a list of names, or
"Could not load users" with a Retry button, write MSW 2.x handlers and three tests.

**Solution**

```tsx
// UserList.test.tsx
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse, delay } from 'msw';
import { server } from '../test/server';
import { renderWithProviders } from '../test/render';
import { UserList } from './UserList';

const users = [{ id: '1', name: 'Ada' }, { id: '2', name: 'Linus' }];

it('shows loading then users', async () => {
  server.use(http.get('/api/users', async () => {
    await delay(50);
    return HttpResponse.json(users);
  }));
  renderWithProviders(<UserList />);
  expect(screen.getByText(/loading/i)).toBeInTheDocument();
  expect(await screen.findByText('Ada')).toBeInTheDocument();
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
});

it('shows an error and recovers on retry', async () => {
  let calls = 0;
  server.use(http.get('/api/users', () => {
    calls += 1;
    return calls === 1
      ? HttpResponse.json({ message: 'boom' }, { status: 500 })
      : HttpResponse.json(users);
  }));
  const user = userEvent.setup();
  renderWithProviders(<UserList />);

  expect(await screen.findByText(/could not load users/i)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: /retry/i }));
  expect(await screen.findByText('Linus')).toBeInTheDocument();
});

it('shows an empty state', async () => {
  server.use(http.get('/api/users', () => HttpResponse.json([])));
  renderWithProviders(<UserList />);
  expect(await screen.findByText(/no users yet/i)).toBeInTheDocument();
});
```

Why it works: each test overrides only the handler it needs; `resetHandlers()` in setup keeps
tests isolated. `findBy*` waits for async UI. If the app uses TanStack Query, disable retries
in the test `QueryClient` (`retry: false`) inside `renderWithProviders`, or the error test will
wait for retries. (Query list items by text: the ARIA `listitem` role does not take its
accessible name from its content, so `getByRole('listitem', { name })` would not match.)
:::

:::exercise Write a reusable `renderWithProviders` helper
Create a helper that renders UI with a fresh TanStack Query client (no retries), a memory
router at a given route, and returns the `user` from `userEvent.setup()`.

**Solution**

```tsx
// test/render.tsx
import type { ReactElement } from 'react';
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';

type Options = { route?: string };

export function renderWithProviders(ui: ReactElement, { route = '/' }: Options = {}) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false },
    },
  });
  const user = userEvent.setup();
  const result = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
  return { user, queryClient, ...result };
}
```

Why it works: a **new** `QueryClient` per test prevents cache leaking between tests;
`retry: false` makes error tests fast and deterministic; `MemoryRouter` (React Router 7 exports
it from `react-router`) lets you start at any URL without touching `window.location`.
:::

:::exercise Design a CI workflow with gates for a Vite app
Write a GitHub Actions job that installs with a frozen lockfile, runs lint, typecheck and tests
with coverage in parallel steps of one job, builds, enforces a bundle budget with size-limit,
and runs Lighthouse CI against `vite preview`.

**Solution**

```yaml
name: quality
on: [pull_request]
permissions:
  contents: read
jobs:
  quality:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      - name: Static checks
        run: |
          pnpm lint &
          pnpm typecheck &
          wait -n && wait -n
      - run: pnpm vitest run --coverage
      - run: pnpm build
      - run: pnpm size-limit
      - run: pnpm dlx @lhci/cli@0.14.x autorun
```

```json
{
  "scripts": {
    "lint": "eslint . --max-warnings 0",
    "typecheck": "tsc -b --noEmit",
    "build": "vite build",
    "preview": "vite preview --port 4173"
  }
}
```

Why it works: `--frozen-lockfile` guarantees reproducible installs. `wait -n` twice fails the
step if either background check fails (each `wait -n` returns that job's exit code; Bash
5.1+ on Ubuntu runners). Coverage thresholds in `vitest.config.ts` fail the test step when
coverage drops. `size-limit` and Lighthouse CI (configured by `lighthouserc.js`, which starts
`pnpm preview`) fail the job when budgets are exceeded. Pin the LHCI version you actually use.
:::

:::remember
- A testing strategy picks the cheapest mix of tests that gives confidence to change code.
- The trophy fits UIs: static checks base, integration tests as the biggest layer, few E2E tests.
- Test like a user (roles, labels, visible text); avoid implementation details.
- MSW 2.x (`http`, `HttpResponse`) mocks the network once for tests, Storybook and dev.
- Use visual tests for the design system and contract tests between separately deployed parts.
- CI runs cheapest checks first, caches aggressively, runs only affected projects, and builds once.
- Preview environments and trunk-based development with flags keep `main` always releasable.
- Blue/green, canary and flag releases make rollback fast; keep APIs backward compatible during skew.
- Gates on coverage, bundle size and Lighthouse stop slow regressions; RUM is the final truth.
:::
