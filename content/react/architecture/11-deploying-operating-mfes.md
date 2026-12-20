# Deploying and Operating Micro-Frontends

:::goals
- Design an independent CI/CD pipeline per micro-frontend
- Host remotes on a CDN with the right cache headers for `remoteEntry.js` and hashed chunks
- Version every deploy immutably and roll back in seconds with an environment manifest
- Catch contract breaks between host and remotes before users do, with contract tests and a focused E2E strategy
- Monitor each MFE separately, enforce performance budgets, and stop duplicate React from sneaking in
- Migrate a monolith to micro-frontends safely with the strangler fig pattern and a phased plan
:::

Chapters 9 and 10 built and connected the micro-frontends. This chapter is about the day
after: shipping them, many times a day, by different teams, without breaking each other.
The main promise of micro-frontends is **independent deployment**. If teams still have to
coordinate every release, you paid the complexity cost and got none of the benefit.

:::eli10 A train station with many platforms
Think of a big train station. Each train company (team) runs its own trains on its own
timetable. The station (the host) doesn't rebuild itself every time a train changes. It
only has a departures board (the manifest) that says "the Products train is on platform
2.4.1". If a train breaks down, the board switches back to the old train in seconds. This
chapter is about running that station.
:::

## Independent CI/CD Pipelines

Each MFE has its own pipeline that can build, test and release without waiting for anyone.

```mermaid
flowchart LR
  A["Push to main"] --> B["Lint and typecheck"]
  B --> C["Unit tests"]
  C --> D["Build remote"]
  D --> E["Contract tests"]
  E --> F["Upload to CDN versioned path"]
  F --> G["Update staging manifest"]
  G --> H["E2E smoke on staging"]
  H --> I["Promote prod manifest"]
  I --> J["Monitor and auto rollback"]
```

Key properties of a good MFE pipeline:

- **Triggered only by its own code.** In a monorepo, use affected detection (Turborepo
  filters or `nx affected`, Chapter 6) so a change in `cart` does not rebuild `products`.
- **Builds once, deploys many.** The same artifact goes to staging and production. Only the
  manifest changes between environments.
- **Uploads are immutable.** A version path is never overwritten.
- **Release = manifest change.** Deploying files and *activating* them are separate steps.

Here is a GitHub Actions workflow for the `products` remote:

```yaml
# .github/workflows/products.yml
name: products
on:
  push:
    branches: [main]
    paths: ['apps/products/**', 'packages/**']

jobs:
  release:
    runs-on: ubuntu-latest
    permissions: { id-token: write, contents: read }
    env:
      VERSION: ${{ github.sha }}
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      - run: pnpm --filter products lint && pnpm --filter products typecheck
      - run: pnpm --filter products test
      - run: pnpm --filter products build
        env:
          PUBLIC_PATH: https://cdn.example.com/products/${{ env.VERSION }}/
      - run: pnpm --filter products test:contract
      - name: Upload immutable build
        run: ./scripts/upload.sh apps/products/dist products/$VERSION
      - name: Point staging at the new version
        run: ./scripts/set-manifest.sh staging products $VERSION
      - run: pnpm --filter e2e test:smoke -- --env staging
      - name: Promote to production
        run: ./scripts/set-manifest.sh production products $VERSION
```

:::tip Version naming
Use something unique and traceable: the git SHA, a semver from changesets, or both
(`2.4.1-a1b2c3d`). Show the version in a hidden `data-version` attribute or a debug panel
so support can see exactly what each user is running.
:::

## CDN Hosting and Cache Headers

:::eli10 The menu and the dishes
A restaurant's menu board changes when the chef adds a dish, so you look at it fresh each
visit. But a dish with a recipe number never changes: "Pasta #a1b2" is always the same
pasta. `remoteEntry.js` is the menu (check it often). Hashed chunks are the numbered dishes
(keep them forever).
:::

Remotes are static files, so a CDN (CloudFront, Fastly, Cloudflare, Azure Front Door) in
front of object storage is the normal setup. The trick is caching:

| File | Name changes when content changes? | Cache-Control |
|------|-----------------------------------|---------------|
| `chunk.[contenthash].js`, CSS, fonts | Yes | `public, max-age=31536000, immutable` |
| `remoteEntry.js` at a *mutable* URL | No | `no-cache` (revalidate every time) |
| `remoteEntry.js` at a *versioned* URL | Path has version | `public, max-age=31536000, immutable` |
| `mfe-manifest.json` | No | `no-cache` or `max-age=60` |
| `index.html` of the host | No | `no-cache` |

:::concept Why `remoteEntry.js` is the dangerous file
Webpack hashes chunk names but, by default, not `remoteEntry.js`, because hosts must know its
name in advance. If it sits at `https://cdn.example.com/products/remoteEntry.js` with
`max-age=86400`, browsers and the CDN keep serving yesterday's menu that points to
yesterday's chunks for a day. Worse, if old chunks were deleted, users get 404s.

Two safe designs:

1. **Mutable URL + `no-cache`**: browsers revalidate with an ETag on each load (a cheap 304
   when unchanged). Never delete old chunks immediately: users with an open tab still use them.
2. **Versioned URLs + a manifest** (recommended): `/products/2.4.1/remoteEntry.js` never
   changes, so it is cached forever. Only the small manifest file is `no-cache`. Rollback is
   a one-line manifest change and needs no CDN invalidation.
:::

Uploading with correct headers (AWS CLI example; any provider has an equivalent):

```bash
#!/usr/bin/env bash
# scripts/upload.sh <dist-dir> <prefix>
set -euo pipefail
DIST=$1; PREFIX=$2; BUCKET=s3://shop-mfe-assets

# Everything under a versioned prefix is immutable, including remoteEntry.js
aws s3 sync "$DIST" "$BUCKET/$PREFIX" \
  --cache-control "public,max-age=31536000,immutable" \
  --exclude "*.map"

# Source maps go to private storage for error tracking, not the public CDN
aws s3 sync "$DIST" "s3://shop-mfe-sourcemaps/$PREFIX" \
  --exclude "*" --include "*.map"
```

CORS is required because the host page (one origin) loads scripts and chunks from the CDN
(another origin). MF loads chunks with `<script>` tags, which do not need CORS unless you add
`crossorigin`; but `fetch`-based manifests, fonts, `@mf-types.zip`, and ES-module remotes
(Vite) do. Set `Access-Control-Allow-Origin` to your site origins on the CDN.

:::warning Do not delete old versions on deploy
A user who opened the site an hour ago still runs the old host code, which may lazy-load an
old chunk later. If you delete it, they get `ChunkLoadError`. Keep old versions for days or
weeks (an object-storage lifecycle rule can expire them), and handle `ChunkLoadError` by
offering a reload.
:::

## Versioning, Environments and Rollback

### The environment manifest

The manifest is the heart of independent deployment. One file per environment:

```json
// https://config.example.com/mfe/production.json
{
  "schemaVersion": 1,
  "remotes": {
    "products": {
      "entry": "https://cdn.example.com/products/2.4.1/mf-manifest.json",
      "version": "2.4.1"
    },
    "cart": {
      "entry": "https://cdn.example.com/cart/1.9.0/remoteEntry.js",
      "version": "1.9.0"
    }
  }
}
```

```mermaid
flowchart TD
  H["Host index.html"] -->|"fetch"| M["production.json manifest"]
  M -->|"products 2.4.1"| P["cdn products 2.4.1"]
  M -->|"cart 1.9.0"| C["cdn cart 1.9.0"]
  S["staging.json manifest"] -->|"products 2.5.0"| P2["cdn products 2.5.0"]
  S -->|"cart 1.9.0"| C
```

- **Staging and production run identical files**; only the manifest differs.
- **Promotion** copies one version from the staging manifest to production.
- **Rollback** writes the previous version back. Seconds, no rebuild.
- **Canary**: serve a second manifest (`production-canary.json`) to 5% of users, chosen at the
  edge by a cookie or a feature-flag service.
- **Preview environments**: a pull request gets its own manifest that points one remote at
  the PR build and everything else at production, so reviewers see the change in context.

```ts
// scripts/set-manifest.ts  (run in CI)
import { readFile, writeFile } from 'node:fs/promises';

const [env, remote, version] = process.argv.slice(2);
const file = `manifests/${env}.json`;
const manifest = JSON.parse(await readFile(file, 'utf8'));

const previous = manifest.remotes[remote]?.version;
manifest.remotes[remote] = {
  entry: `https://cdn.example.com/${remote}/${version}/mf-manifest.json`,
  version,
  previous, // keep one step of history for instant rollback
};

await writeFile(file, JSON.stringify(manifest, null, 2));
console.log(`${env}: ${remote} ${previous} → ${version}`);
// then upload the file with Cache-Control: no-cache
```

:::tip Keep a history, not just "previous"
Store every manifest change (a git repo of manifests, or a small database with audit log).
"Who changed production, when, from what, to what" answers most incident questions, and makes
rollback a revert.
:::

### Automatic rollback

Wire monitoring to the manifest: if the error rate for a remote jumps after promotion, a
job writes the previous version back.

```mermaid
sequenceDiagram
  participant CI as CI pipeline
  participant M as Manifest store
  participant U as Users
  participant O as Monitoring
  CI->>M: set products to 2.5.0
  U->>M: load manifest
  U->>O: errors tagged products 2.5.0
  O->>O: error rate above threshold
  O->>CI: trigger rollback job
  CI->>M: set products back to 2.4.1
  U->>M: next load gets 2.4.1
```

## Contract Tests Between Host and Remotes

:::eli10 Checking the plug fits before shipping the lamp
Before a lamp factory ships, it checks that the plug fits the standard socket. It doesn't
need to visit every house. A contract test checks that the remote still fits the shape the
host expects, without starting the whole website.
:::

A **contract** is everything the host relies on: exposed module names, the props they
accept, the events they publish, the mount function's signature. Contract tests run in the
*remote's* pipeline, so a breaking change fails *before* deploy.

```ts
// packages/contracts/src/products.ts  (owned jointly, versioned)
export const PRODUCTS_CONTRACT = {
  exposes: ['./ProductList', './Routes'] as const,
  events: ['cart:add-requested'] as const,
};

export interface ProductListProps {
  currency: 'USD' | 'EUR';
  onAddToCart: (item: { id: string; price: number }) => void;
}
```

```ts
// apps/products/test/contract.test.tsx  (runs after build, Vitest)
import { test, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { PRODUCTS_CONTRACT, type ProductListProps } from '@shop/contracts';
import federationConfig from '../federation.config';
import ProductList from '../src/ProductList';

test('exposes every module the host relies on', () => {
  for (const name of PRODUCTS_CONTRACT.exposes) {
    expect(federationConfig.exposes).toHaveProperty(name);
  }
});

test('ProductList honours its props contract', () => {
  const onAddToCart = vi.fn();
  const props: ProductListProps = { currency: 'EUR', onAddToCart };
  render(<ProductList {...props} />);
  fireEvent.click(screen.getAllByRole('button', { name: /add to cart/i })[0]);
  expect(onAddToCart).toHaveBeenCalledWith(
    expect.objectContaining({ id: expect.any(String), price: expect.any(Number) }),
  );
});
```

Because `ProductListProps` is imported from the shared contracts package, TypeScript also
fails the build if the remote's component no longer accepts the contract's props. On the
host side, the same package drives a **consumer test**: the host renders a fake remote that
follows the contract to prove the host calls it correctly.

:::concept Consumer-driven contracts
In the "consumer-driven" style (popularised by Pact for APIs), each *consumer* (host)
publishes what it uses, and the *provider* (remote) runs all consumers' expectations in its
pipeline. For MFEs, a simple version is enough: a contracts package with types plus a few
behaviour tests, a changelog, and a rule that removing anything requires a major version
and a deprecation period.
:::

## End-to-End Testing Strategy

E2E tests across many independently deployed apps get slow and flaky fast. Keep them thin:

- **Per-MFE E2E in isolation**: each remote's pipeline runs Playwright against its
  standalone mode or a host with only that remote swapped, with network calls mocked.
- **A small cross-MFE smoke suite** (10–20 critical journeys: sign in, search, add to cart,
  checkout) runs against staging after any manifest change.
- **Synthetic monitoring**: the same smoke journeys run against production every few minutes.

```ts
// e2e/smoke/checkout.spec.ts  (Playwright)
import { test, expect } from '@playwright/test';

test('a shopper can add a product and see it in the cart', async ({ page }) => {
  await page.goto('/products');
  await page.getByRole('button', { name: /add to cart/i }).first().click();
  await expect(page.getByLabel(/items in cart/i)).toHaveText('1');
  await page.getByRole('link', { name: /cart/i }).click();
  await expect(page.getByRole('heading', { name: /your cart/i })).toBeVisible();
});
```

:::warning Do not gate every remote on every other remote's E2E
If the cart pipeline must pass the entire product suite, teams are coupled again through
CI. Gate a remote on its own tests, its contract tests and the shared smoke suite only.
:::

## Monitoring per Micro-Frontend

When something breaks on a page built by five teams, the first question is "whose is it?".
Monitoring must answer that automatically.

:::eli10 Name tags on lunchboxes
If every lunchbox in the fridge has a name tag, you know whose yogurt leaked. Tag every
error, metric and log with the MFE's name and version.
:::

- **Errors** (Sentry, Datadog, New Relic and others): tag each event with `mfe` and
  `mfe.version`. Route alerts to the owning team.
- **Source maps** per remote version, uploaded privately so stack traces are readable.
- **Load metrics**: time to load each `remoteEntry.js` and first render, load failure rate,
  `ChunkLoadError` count.
- **Web Vitals** (Chapter 12) with an attribution field saying which MFE owned the LCP
  element or the slow interaction.

```ts
// host: attribute errors to a remote based on the script URL in the stack
import * as Sentry from '@sentry/react';

const REMOTE_PATTERN = /cdn\.example\.com\/([a-z-]+)\/([\w.-]+)\//;

Sentry.init({
  dsn: import.meta.env.VITE_SENTRY_DSN,
  release: `shell@${__APP_VERSION__}`,
  beforeSend(event) {
    const frames = event.exception?.values?.[0]?.stacktrace?.frames ?? [];
    for (const f of [...frames].reverse()) {
      const m = f.filename?.match(REMOTE_PATTERN);
      if (m) {
        event.tags = { ...event.tags, mfe: m[1], 'mfe.version': m[2] };
        break;
      }
    }
    return event;
  },
});
```

```ts
// host: measure how long each remote takes to load
export async function timedImport<T>(name: string, load: () => Promise<T>) {
  const start = performance.now();
  try {
    const mod = await load();
    performance.measure(`mfe:${name}:load`, { start });
    return mod;
  } catch (err) {
    navigator.sendBeacon('/rum', JSON.stringify({ type: 'mfe-load-fail', name }));
    throw err;
  }
}

const Cart = lazy(() => timedImport('cart', () => import('cart/CartWidget')));
```

:::tip Handle ChunkLoadError gracefully
After a deploy, a long-open tab may request a chunk that is gone. Catch errors whose `name`
is `ChunkLoadError` in the remote's error boundary and show "A new version is available.
Reload" instead of a generic error.
:::

## Performance Budgets

Every MFE adds a `remoteEntry.js`, its chunks, and maybe its own copy of a library. Ten teams
each adding "just 40 KB" is 400 KB. Budgets make the cost visible per team.

| Budget | Example limit (gzip) | Checked by |
|--------|----------------------|------------|
| Host initial JS | 120 KB | size-limit in host CI |
| Each `remoteEntry.js` | 10 KB | size-limit in remote CI |
| Each remote's initial chunk | 60 KB | size-limit in remote CI |
| Page LCP at p75 | 2.5 s | RUM dashboard alert |
| INP at p75 | 200 ms | RUM dashboard alert |

```json
// apps/products/.size-limit.json
[
  { "name": "remoteEntry", "path": "dist/remoteEntry.js", "limit": "10 KB" },
  { "name": "ProductList", "path": "dist/__federation_expose_ProductList*.js",
    "limit": "60 KB" }
]
```

:::note Chunk names vary by bundler
The exact filename of an exposed module's chunk depends on the bundler and plugin version.
Inspect your `dist` folder (or the MF 2.0 `mf-manifest.json`, which lists each expose's
assets) and set paths accordingly.
:::

## Avoiding Duplicate React

Duplicate React is the most common and most expensive MFE mistake: it adds ~60 KB+ gzip per
copy and breaks hooks and context (Chapter 9).

How duplicates sneak in:

- A remote forgets to list `react` in `shared`.
- A remote marks React `eager: true` and bundles it into its entry.
- Version ranges do not overlap and a remote uses `strictVersion`, falling back to its own.
- A library depends on React through a different path (e.g. a nested `node_modules/react`).

Detect it at runtime and in CI:

```ts
// host dev-only check: are there multiple React copies?
if (import.meta.env.DEV) {
  const seen = new Set<string>();
  const observer = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      if (/react-dom/.test(e.name)) seen.add(e.name);
      if (seen.size > 1) console.error('Multiple react-dom downloads:', [...seen]);
    }
  });
  observer.observe({ type: 'resource', buffered: true });
}
```

```bash
# CI: fail if a remote's build bundled its own copy of react-dom
if grep -rl "react-dom.production" apps/products/dist --include="*.js" \
   | grep -v "shared" ; then
  echo "react-dom appears bundled in products, check the shared config"; exit 1
fi
```

:::tip Look at the share scope in the browser
In the console, MF 2.0 exposes its runtime state on `window.__FEDERATION__` (and the Module
Federation Chrome DevTools extension shows it visually). You can see which app provided each
shared library and which version won. In webpack 5 MF 1.0, inspect
`__webpack_share_scopes__.default` from the host's context.
:::

## Migrating a Monolith: the Strangler Fig Pattern

:::eli10 The strangler fig tree
A strangler fig is a plant that grows around an old tree, a little at a time. Eventually the
fig stands on its own and the old tree is gone, but there was never a day with no tree.
You migrate a big old app the same way: build new parts around it, piece by piece, while the
old app keeps working.
:::

The opposite, a "big bang rewrite", freezes features for months and usually fails. The
strangler fig keeps shipping value every sprint.

```mermaid
flowchart LR
  U["Users"] --> E["Edge router or host shell"]
  E -->|"/checkout"| N1["New checkout MFE"]
  E -->|"/account"| N2["New account MFE"]
  E -->|"everything else"| L["Legacy monolith"]
  N1 --> API["Existing APIs"]
  N2 --> API
  L --> API
```

### A phased plan

**Phase 0: Prepare (2–4 weeks)**
- Measure the baseline: Web Vitals, error rate, build and deploy times.
- Map domains and team ownership (Chapter 7). Pick boundaries that match teams.
- Agree on contracts: shared dependency list, design tokens, auth contract, event catalogue.
- Extract the design system into a package both old and new code can use.

**Phase 1: Put a front door in place**
- Introduce a routing layer: an edge router (CDN rules, a reverse proxy) or a thin host shell
  that renders the legacy app for all routes. Nothing visible changes. Ship it.
- Move login to the host or a shared session so both worlds see the same user.

**Phase 2: First slice**
- Pick a low-risk, high-learning route (an account settings page, not checkout).
- Build it as an MFE with its own pipeline, CDN path and manifest entry.
- Route that path to the new MFE behind a feature flag; compare metrics; ramp to 100%.

**Phase 3: Repeat by domain**
- Move one domain at a time. Delete the legacy code for each moved route immediately, so
  the monolith actually shrinks.
- Legacy pieces that are hard to move can be wrapped and *exposed as remotes* themselves, so
  new pages can reuse them during the transition.

**Phase 4: Retire**
- When the monolith only serves a few routes, move them or rebuild them, then delete it.
- Remove the compatibility layers (old global CSS, bridge events) you added.

:::warning Two common migration failures
- **Never deleting legacy code**: the "temporary" two-system period becomes permanent and
  every feature is built twice.
- **Mixed shell inside the legacy app**: injecting React MFEs into a legacy page with its own
  global CSS and an old React version causes style and version clashes. Use iframes or Web
  Components with Shadow DOM as a bridge where versions differ (Chapter 8).
:::

## Practice

:::question Q1. Why do hashed chunks get `immutable` caching but a mutable `remoteEntry.js` gets `no-cache`?
**Answer:** A hashed chunk's name changes whenever its content changes, so a given URL
always means the same bytes and can be cached forever. `remoteEntry.js` keeps the same name
across deploys; if it were cached for a day, users would keep loading the old container
pointing at old chunks. `no-cache` makes the browser revalidate (cheap with an ETag) so new
deploys appear immediately. With versioned paths, `remoteEntry.js` can be immutable too.
:::

:::question Q2. How does a manifest make rollback fast?
**Answer:** All versions are already uploaded to immutable paths. The manifest just maps
each remote name to the active version's URL. Rolling back means writing the previous
version into the manifest; the next page load uses it. There is no rebuild, no redeploy of
the host, and no CDN invalidation of large files, only the tiny no-cache manifest.
:::

:::question Q3. What is a contract test for a micro-frontend, and where does it run?
**Answer:** A test that checks the remote still satisfies what consumers rely on: exposed
module names, prop types and behaviour, events published, and mount signature. It runs in
the remote's pipeline before deploy, using a shared contracts package, so breaking changes
are caught by the team that makes them.
:::

:::question Q4. A user gets `ChunkLoadError` a few hours after a release. What happened and how do you prevent it?
**Answer:** Their tab loaded an older `remoteEntry.js` or host bundle, which later tried to
lazy-load a chunk that was deleted or replaced during the release. Prevent it by never
deleting old versions on deploy (expire them later with a lifecycle rule), using immutable
versioned paths, and catching `ChunkLoadError` in error boundaries with a "reload to update"
prompt.
:::

:::question Q5. How do you know which team owns an error on a page with five MFEs?
**Answer:** Tag every error with the MFE name and version. Remotes can tag their own
errors (each with its own error boundary and logger context), and the host can attribute
uncaught errors by matching stack frame URLs to the CDN path pattern
(`/products/2.4.1/...`). Alerts route by tag to the owning team.
:::

:::question Q6. What is the strangler fig pattern and why is it preferred over a rewrite?
**Answer:** You put a routing layer in front of the legacy app and move one route or
domain at a time to new code, deleting the old code as you go, until the legacy app is gone.
It delivers value continuously, limits risk to one slice at a time, allows measuring and
rolling back each step, and avoids the long feature freeze that makes big-bang rewrites
fail.
:::

:::question Q7. Name three ways duplicate React sneaks into a federated app.
**Answer:** A remote omits `react` from `shared`; a remote marks React `eager: true` so it
is bundled in its entry; version ranges do not overlap and `strictVersion` makes the remote
fall back to its own copy. Also: a dependency resolving to a nested `node_modules/react`.
:::

:::exercise Write a manifest rollback script
Given a manifest file with entries of the shape `{ entry, version, previous }`, write a
Node script `rollback.ts <env> <remote>` that swaps the remote back to `previous`, refuses
if there is no previous version, and prints what it did.

**Solution**

```ts
import { readFile, writeFile } from 'node:fs/promises';

const [env, remote] = process.argv.slice(2);
if (!env || !remote) {
  console.error('usage: rollback <env> <remote>');
  process.exit(1);
}

const file = `manifests/${env}.json`;
const manifest = JSON.parse(await readFile(file, 'utf8'));
const current = manifest.remotes[remote];

if (!current?.previous) {
  console.error(`No previous version recorded for ${remote} in ${env}`);
  process.exit(1);
}

const from = current.version;
const to = current.previous;
manifest.remotes[remote] = {
  entry: current.entry.replace(`/${from}/`, `/${to}/`),
  version: to,
  previous: from, // rolling back twice returns to the new version
};

await writeFile(file, JSON.stringify(manifest, null, 2) + '\n');
console.log(`${env}: rolled back ${remote} ${from} → ${to}`);
```

Why it works: because builds live at immutable versioned paths, the only change needed is
the URL and version in the manifest. Keeping `previous` as the version we just left makes
the action reversible.
:::

:::exercise Configure cache headers for a remote
You deploy `products` to `https://cdn.example.com/products/<sha>/`. The host fetches
`https://config.example.com/mfe/production.json`. Write the `Cache-Control` value for each of
these files and justify it: `products/<sha>/remoteEntry.js`,
`products/<sha>/assets/ProductList.8f3a1.js`, `production.json`, the host's `index.html`,
and `products/<sha>/main.js.map`.

**Solution**

```text
products/<sha>/remoteEntry.js          public, max-age=31536000, immutable
products/<sha>/assets/ProductList...js public, max-age=31536000, immutable
mfe/production.json                    no-cache
host index.html                        no-cache
products/<sha>/main.js.map             not on the public CDN at all
```

Why: everything under the `<sha>` path is never overwritten, so it can be cached forever,
including `remoteEntry.js`. The manifest and `index.html` keep the same URL but change on
release, so the browser must revalidate each time (`no-cache` still allows a fast 304 with an
ETag). Source maps go to private storage and are uploaded to the error tracker, so your
original source is not publicly downloadable.
:::

:::exercise Plan a strangler migration
A five-year-old React 16 + jQuery monolith has routes `/`, `/search`, `/product/:id`,
`/cart`, `/checkout`, `/account/*`. Three teams exist: Discovery, Purchase, Customer. Write
a phased plan with the first slice, routing approach, and how you handle the old React
version.

**Solution**

```text
Phase 0  Baseline vitals and errors. Ownership:
         Discovery = /, /search, /product/:id
         Purchase  = /cart, /checkout
         Customer  = /account/*
         Extract design tokens + a small @shop/ui package.
Phase 1  Add a host shell (React 19) at the edge. It renders the
         legacy app for all routes inside a container, owns login
         and the header. Ship with no visible change.
Phase 2  First slice: /account/* (Customer). Low risk, self-contained.
         Build as an MFE remote, route /account/* to it behind a flag,
         ramp 5% → 50% → 100%, delete the legacy account code.
Phase 3  Discovery moves /search and /product/:id, then /.
         Purchase moves /cart, then /checkout last (highest risk),
         with canary manifests and auto-rollback on error rate.
Phase 4  Legacy serves nothing → delete it, remove bridge events and
         old global CSS.
Old React: the legacy app is not federated with React 19. It is
mounted as a separate island (Web Component with Shadow DOM, or an
iframe for the most CSS-hostile pages) and talks to the host only
via custom events and the URL.
```

Why it works: each step ships alone and can be rolled back, team boundaries match
domains, risk grows gradually (account before checkout), and the version clash is contained
by isolation instead of forcing a single React version on day one.
:::

:::remember
- Independent deployment is the point; each MFE needs its own pipeline triggered only by its own changes.
- Build once, upload to immutable versioned paths, and release by changing an environment manifest.
- Hashed and versioned files get `max-age=31536000, immutable`; manifests, `index.html` and mutable `remoteEntry.js` get `no-cache`.
- Never delete old versions on deploy; handle `ChunkLoadError` with a reload prompt.
- Contract tests in the remote's pipeline catch breaking changes; keep cross-MFE E2E to a thin smoke suite.
- Tag every error and metric with MFE name and version, and route alerts to owners.
- Enforce per-MFE performance budgets and check for duplicate React in CI.
- Migrate monoliths with the strangler fig pattern: a front door first, then one domain at a time, deleting legacy code as you go.
:::
