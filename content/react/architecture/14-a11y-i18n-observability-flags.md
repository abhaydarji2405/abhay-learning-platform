# Accessibility, i18n, Observability and Feature Flags

:::goals
- Treat accessibility as an architecture concern, aiming at WCAG 2.2 level AA
- Bake accessibility into the design system and test it automatically and by hand
- Internationalize a React app: messages, ICU plurals, RTL, dates, numbers, lazy-loaded locales
- Design observability: structured logs, error tracking with source maps, RUM, tracing, alerts
- Build a feature-flag architecture that supports releases, experiments and kill switches
- Design an analytics event schema that stays clean for years
:::

These four topics share one trait: they are **cross-cutting**. They touch every feature, so
they must be designed once, centrally, and made easy for every team to use correctly. If each
team invents its own way, you get inconsistent, untested, expensive results.

## Accessibility as Architecture

:::eli10 Ramps, not just stairs
A good building has a ramp next to the stairs, lifts with braille buttons, and signs you can
read from far away. Builders don't add these after the building is finished; they are in the
plan from the start. Accessibility (a11y) is the same: a website everyone can use, whether
they use a mouse, a keyboard, a screen reader, a magnifier, or just have a broken arm today.
:::

About one in six people worldwide lives with a significant disability (WHO estimate), and
everyone is temporarily impaired sometimes (bright sunlight, a baby in one arm, a noisy train).
Many countries make accessibility a legal requirement; the European Accessibility Act became
enforceable for many products and services in June 2025, and US cases commonly reference WCAG.

### WCAG 2.2 in one page

The **Web Content Accessibility Guidelines** (WCAG) 2.2 became a W3C Recommendation in October
2023. Most organizations target **Level AA**. The guidelines group under four principles,
**POUR**:

| Principle      | Meaning                                  | Examples                              |
|----------------|------------------------------------------|---------------------------------------|
| Perceivable    | Users can sense the content              | Alt text, captions, 4.5:1 contrast    |
| Operable       | Users can operate the UI                 | Keyboard access, no traps, enough time |
| Understandable | Content and behaviour make sense         | Labels, clear errors, consistent nav  |
| Robust         | Works with assistive technology          | Valid roles, names, states            |

New in 2.2 and very relevant to app UIs: **Focus Not Obscured** (sticky headers must not hide
the focused element), **Target Size (Minimum)** (pointer targets at least 24×24 CSS pixels, or
enough spacing), **Dragging Movements** (anything done by dragging must have a single-pointer
alternative, such as buttons), **Consistent Help**, **Redundant Entry** (don't make users
retype info they already gave) and **Accessible Authentication** (no cognitive tests like
remembering a password without allowing paste or password managers). The old 4.1.1 Parsing
criterion was removed.

### Where accessibility lives in the architecture

```mermaid
flowchart TD
  T["Design tokens: contrast-safe colours, focus ring"] --> P["Primitives: Button, Input, Dialog"]
  P --> C["Composites: Combobox, DataTable, Menu"]
  C --> F["Feature screens"]
  L["Lint: jsx-a11y"] --> F
  AX["Automated: axe in unit and E2E tests"] --> F
  M["Manual: keyboard and screen reader passes"] --> F
```

The trick is to make the accessible thing the **easy default**:

- **Tokens** guarantee contrast. If the only text colours available pass 4.5:1 on their
  backgrounds, nobody can ship a failing combination by accident.
- **Primitives** handle the hard parts once: focus management in dialogs, roving tabindex in
  menus, `aria-expanded` on disclosure buttons. Headless libraries like Radix UI and React
  Aria (chapter 3) already do this well.
- **Component APIs force good input**: make `label` required on `TextField`, make `alt`
  required on `Image` (allow `alt=""` explicitly for decorative images).

```tsx
type TextFieldProps = {
  label: string;               // required: no unlabeled inputs possible
  hint?: string;
  error?: string;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'id'>;

export function TextField({ label, hint, error, ...input }: TextFieldProps) {
  const id = React.useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errId = error ? `${id}-err` : undefined;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {hint && <p id={hintId} className="hint">{hint}</p>}
      <input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={[hintId, errId].filter(Boolean).join(' ') || undefined}
        {...input}
      />
      {error && <p id={errId} role="alert">{error}</p>}
    </div>
  );
}
```

### Core habits every component needs

- **Semantic HTML first.** A `<button>` is focusable, clickable with Enter and Space, and
  announced as a button, for free. A `<div onClick>` is none of those.
- **First rule of ARIA:** don't use ARIA if a native element does the job. ARIA changes what
  is **announced**, not how it **behaves**; `role="button"` on a div still needs `tabIndex`
  and key handlers.
- **Visible focus.** Never `outline: none` without a replacement. Use `:focus-visible`.
- **Focus management on route changes and dialogs.** When a dialog opens, move focus into it,
  trap it, and return it to the trigger on close. In SPAs, move focus to the new page's `<h1>`
  (or announce the title) after navigation.
- **Live regions** for async updates ("3 results found", "Saved"): `aria-live="polite"`.
- **Respect user settings**: `prefers-reduced-motion`, `prefers-color-scheme`, browser zoom
  to 200% and 400% reflow.

```tsx
// Announce async results without stealing focus
export function ResultsAnnouncer({ count }: { count: number }) {
  return (
    <div aria-live="polite" aria-atomic="true" className="visually-hidden">
      {count === 0 ? 'No results' : `${count} results available`}
    </div>
  );
}
```

```css
.visually-hidden {
  position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
  overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0;
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    transition: none !important;
  }
}
```

### Testing accessibility

Automated tools catch roughly a third of WCAG issues (missing labels, contrast, invalid ARIA).
The rest needs humans: is the focus order logical? Does the screen reader announcement make
sense? Can you finish the checkout with only a keyboard?

```ts
// Vitest + Testing Library + vitest-axe (or jest-axe)
import { render } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { SignupForm } from './SignupForm';

test('signup form has no detectable a11y violations', async () => {
  const { container } = render(<SignupForm />);
  expect(await axe(container)).toHaveNoViolations();
});
```

```ts
// Playwright + @axe-core/playwright on a real page
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test('checkout page is accessible', async ({ page }) => {
  await page.goto('/checkout');
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);
});
```

A layered approach:

1. **Lint** with `eslint-plugin-jsx-a11y` (catches `<img>` without alt, click handlers on
   non-interactive elements).
2. **Unit/component tests** with axe, and Testing Library queries by role (`getByRole`) —
   if you can't find it by role and name, a screen reader user can't either.
3. **Storybook a11y addon** on every design-system component.
4. **E2E axe scans** on key pages in CI.
5. **Manual passes** each release on core journeys: keyboard only, VoiceOver (macOS/iOS),
   NVDA (Windows), TalkBack (Android), 200% zoom.

:::warning Overlays don't fix accessibility
"One line of JavaScript makes your site accessible" overlay products do not fix the
underlying markup, often interfere with real assistive technology, and have not protected
companies in lawsuits. Fix the components instead.
:::

:::tip Query by role in tests
`screen.getByRole('button', { name: /save/i })` tests behaviour **and** accessibility at
once. Prefer it to `getByTestId`. Testing Library's priority guide puts role queries first
for this reason.
:::

## Internationalization (i18n)

:::eli10 A menu in every language
A restaurant that welcomes tourists prints its menu in many languages, writes prices in the
local money, and for some languages prints the page from right to left. The chef doesn't cook
differently; only the menu changes. i18n means building your app so the "menu" can be swapped
without touching the "kitchen".
:::

Vocabulary:

- **Internationalization (i18n)**: engineering the app so it **can** be translated and
  formatted for any locale.
- **Localization (l10n)**: actually providing the translations and local formats for one locale.
- **Locale**: a language plus region, written as a BCP 47 tag: `en-US`, `en-GB`, `hi-IN`,
  `ar-EG`, `pt-BR`.

### Never concatenate strings

```tsx
// Bad: word order and plural rules differ between languages
<p>{'You have ' + count + ' new ' + (count === 1 ? 'message' : 'messages')}</p>
```

Languages have different plural categories (Arabic has six: zero, one, two, few, many, other;
Japanese has one). The **ICU MessageFormat** syntax handles this:

```json
{
  "inbox.count":
    "{count, plural, =0 {No new messages} one {# new message} other {# new messages}}",
  "greeting": "Hello {name}, welcome back!",
  "order.status":
    "{status, select, shipped {On its way} delivered {Delivered} other {Processing}}"
}
```

### react-intl (FormatJS)

```tsx
import { IntlProvider, FormattedMessage, useIntl } from 'react-intl';

function Inbox({ count }: { count: number }) {
  const intl = useIntl();
  return (
    <section aria-label={intl.formatMessage({ id: 'inbox.label' })}>
      <FormattedMessage id="inbox.count" values={{ count }} />
      <p>{intl.formatNumber(1234.5, { style: 'currency', currency: 'EUR' })}</p>
      <p>{intl.formatDate(new Date(), { dateStyle: 'medium' })}</p>
    </section>
  );
}

type AppProps = { locale: string; messages: Record<string, string> };

export function App({ locale, messages }: AppProps) {
  return (
    <IntlProvider locale={locale} messages={messages} defaultLocale="en">
      <Inbox count={3} />
    </IntlProvider>
  );
}
```

### i18next / react-i18next

```ts
// i18n.ts
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import resourcesToBackend from 'i18next-resources-to-backend';

i18n
  .use(initReactI18next)
  .use(resourcesToBackend((lng: string, ns: string) =>
    import(`./locales/${lng}/${ns}.json`)))       // lazy-load per locale + namespace
  .init({
    lng: 'en',
    fallbackLng: 'en',
    ns: ['common'],
    defaultNS: 'common',
    interpolation: { escapeValue: false },          // React already escapes
  });

export default i18n;
```

```tsx
import { useTranslation, Trans } from 'react-i18next';

function Cart({ count }: { count: number }) {
  const { t, i18n } = useTranslation('cart');
  return (
    <>
      <h2>{t('title')}</h2>
      <p>{t('items', { count })}</p>
      <Trans i18nKey="terms" components={{ link: <a href="/terms" /> }} />
      <button onClick={() => i18n.changeLanguage('ar')}>العربية</button>
    </>
  );
}
```

i18next uses suffix keys for plurals (`items_one`, `items_other`, based on `Intl.PluralRules`)
by default, with an ICU plugin available if you prefer ICU syntax.

### Formatting with the built-in Intl APIs

You often don't need a library for formats. The `Intl` API ships in every modern browser:

```js
new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(1234.5);
// → "1.234,50 €"
new Intl.NumberFormat('en-IN').format(12345678);
// → "1,23,45,678"
new Intl.DateTimeFormat('en-GB', { dateStyle: 'long' }).format(new Date(2026, 0, 5));
// → "5 January 2026"
new Intl.RelativeTimeFormat('en', { numeric: 'auto' }).format(-1, 'day');
// → "yesterday"
new Intl.PluralRules('ar').select(3);
// → "few"
new Intl.ListFormat('en', { type: 'conjunction' }).format(['A', 'B', 'C']);
// → "A, B, and C"
```

### Right-to-left (RTL) languages

Arabic, Hebrew, Persian and Urdu read right to left. Set `dir` on `<html>` and use **CSS
logical properties** so layout flips automatically:

```css
/* Physical (breaks in RTL)       Logical (flips automatically) */
/* margin-left: 1rem;  */         .card { margin-inline-start: 1rem; }
/* padding-right: 2rem; */        .card { padding-inline-end: 2rem; }
/* text-align: left;   */         .card { text-align: start; }
/* left: 0;            */         .badge { inset-inline-start: 0; }
```

```tsx
useEffect(() => {
  document.documentElement.lang = locale;
  document.documentElement.dir = ['ar', 'he', 'fa', 'ur'].includes(locale.split('-')[0])
    ? 'rtl' : 'ltr';
}, [locale]);
```

Icons that show direction (back arrows, progress chevrons) must mirror; logos and media
controls usually should not.

### i18n architecture decisions

```mermaid
flowchart LR
  DEV["Developer adds key in code"] --> EX["Extract keys in CI"]
  EX --> TMS["Translation management system"]
  TMS -->|"translators work"| JSON["Locale JSON files"]
  JSON --> CDN["CDN or bundle chunks"]
  CDN -->|"lazy import per locale"| APP["App at runtime"]
```

- **Where does the locale come from?** URL (`/fr/products`, best for SEO and shareable links),
  then user setting, then `Accept-Language`, then default. Put it in the URL for public pages.
- **Lazy-load** only the active locale (and split by namespace or route) so you don't ship
  40 languages to every user.
- **Pseudo-localization** in development (`[Ŝéţţîñĝš !!!]`, 30% longer) reveals hard-coded
  strings and layouts that break with longer text. German is often ~30% longer than English.
- **Type-safe keys**: generate TypeScript types from the default locale so `t('typo')` fails
  the build.
- **Server rendering**: render with the right locale on the server to avoid a flash of
  English; Next.js App Router apps commonly use a `[locale]` segment with next-intl.

:::warning Time zones are not locales
`en-US` tells you how to **format**, not **which time zone** the user is in. Store instants
in UTC (ISO strings), carry the user's IANA time zone (`Asia/Kolkata`) separately, and pass
`timeZone` to `Intl.DateTimeFormat`. The `Temporal` API (shipping in browsers from 2025-2026,
check support) makes this much safer than `Date`.
:::

:::tip Leave room for translators
Give translators context: a description per key (react-intl `description`, i18next comments),
screenshots, and the max length. "Save" as a verb and "Save" as a noun may translate differently.
:::

## Observability

:::eli10 A car dashboard
A car has a speedometer, a fuel gauge, and warning lights. You don't open the bonnet every
five minutes; the dashboard tells you when something is wrong, and the mechanic's computer
tells them exactly what. Observability is the dashboard for your app running on thousands of
users' devices you will never see.
:::

Your code runs on devices you don't control, with networks, extensions and browser versions you
didn't test. Without observability you learn about bugs from angry tweets. The aim: **know
something is broken before users tell you, and know why.**

The classic three pillars, adapted for frontends:

| Pillar   | Frontend form                                     | Question it answers          |
|----------|---------------------------------------------------|------------------------------|
| Logs     | Structured events from the client                 | What happened?               |
| Metrics  | Web Vitals, error rates, API latency (RUM)        | How much, how fast, how often? |
| Traces   | A user action followed across browser and servers | Where did the time go?       |

Plus **error tracking** (grouped exceptions with stack traces) and **session replay**
(privacy-filtered recordings of what the user did), which are frontend specialities.

```mermaid
flowchart LR
  APP["React app"] -->|"errors, breadcrumbs"| ET["Error tracker e.g. Sentry"]
  APP -->|"web vitals, timings"| RUM["RUM pipeline"]
  APP -->|"structured logs"| LOG["Log collector"]
  APP -->|"traceparent header"| API["Backend services"]
  API -->|"spans"| TR["Tracing backend"]
  ET --> AL["Alerts to on-call"]
  RUM --> DASH["Dashboards and SLOs"]
  TR --> DASH
```

### Structured logging

Logs should be **data**, not sentences. A JSON object with consistent fields can be searched,
counted and joined with backend logs.

```ts
// logger.ts — tiny structured client logger with batching
type Level = 'debug' | 'info' | 'warn' | 'error';
type LogEvent = {
  level: Level; msg: string; ts: string;
  sessionId: string; release: string; route: string;
  [key: string]: unknown;
};

const queue: LogEvent[] = [];
const sessionId = crypto.randomUUID();

export function log(level: Level, msg: string, fields: Record<string, unknown> = {}) {
  queue.push({
    level, msg, ts: new Date().toISOString(), sessionId,
    release: import.meta.env.VITE_RELEASE, route: location.pathname, ...fields,
  });
  if (queue.length >= 20) flush();
}

function flush() {
  if (queue.length === 0) return;
  const body = JSON.stringify(queue.splice(0));
  navigator.sendBeacon('/api/logs', body);   // survives page unload
}

addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flush();
});
```

Every log carries **release** (which build), **session id**, **route**, and ideally a
**trace id**, so you can answer "did this start with release 4.12?".

### Error tracking with Sentry and source maps

```ts
// main.tsx (Sentry JavaScript SDK v8+/v9+ API)
import * as Sentry from '@sentry/react';

Sentry.init({
  dsn: import.meta.env.VITE_SENTRY_DSN,
  release: import.meta.env.VITE_RELEASE,          // must match uploaded source maps
  environment: import.meta.env.MODE,
  integrations: [
    Sentry.browserTracingIntegration(),
    Sentry.replayIntegration({ maskAllText: true, blockAllMedia: true }),
  ],
  tracesSampleRate: 0.1,                          // 10% of transactions
  tracePropagationTargets: [/^https:\/\/api\.example\.com/],
  replaysSessionSampleRate: 0,
  replaysOnErrorSampleRate: 1.0,                  // replay only sessions with errors
  beforeSend(event) {
    // scrub PII before it leaves the browser
    if (event.request?.headers) delete event.request.headers.Authorization;
    return event;
  },
});
```

React 19 adds root-level error hooks, a clean place to report errors:

```tsx
import { createRoot } from 'react-dom/client';
import * as Sentry from '@sentry/react';

const root = createRoot(document.getElementById('root')!, {
  onUncaughtError: Sentry.reactErrorHandler(),
  onCaughtError: Sentry.reactErrorHandler(),      // errors caught by error boundaries
  onRecoverableError: Sentry.reactErrorHandler(),
});
root.render(<App />);
```

**Source maps** turn `a.b is not a function at main.4f3c.js:1:48213` into
`cart.total is not a function at CartSummary.tsx:42`. Generate them at build time, upload
them to the error tracker tagged with the same `release`, and usually **don't** serve them
publicly:

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { sentryVitePlugin } from '@sentry/vite-plugin';

export default defineConfig({
  build: { sourcemap: 'hidden' },   // generate maps, but no sourceMappingURL comment
  plugins: [
    react(),
    sentryVitePlugin({
      org: 'acme', project: 'web',
      authToken: process.env.SENTRY_AUTH_TOKEN,   // CI secret, never VITE_*
      sourcemaps: { filesToDeleteAfterUpload: ['./dist/**/*.map'] },
    }),
  ],
});
```

:::concept Error boundaries per area
Wrap each major area (and each micro-frontend, chapter 10) in its own error boundary that
reports with tags (`team: checkout`, `mfe: cart`). Then alerts route to the owning team, and
one crashing widget shows a fallback instead of a white screen. Remember error boundaries do
not catch errors in event handlers or async code; report those explicitly (or let the global
`error` / `unhandledrejection` handlers that SDKs install catch them).
:::

### RUM and tracing

**Real User Monitoring** collects performance data from real sessions: Web Vitals (chapter 12),
route-change durations, API latency as the user experienced it, long tasks. Slice it by
release, route, device class and country.

**Distributed tracing** connects a click in the browser to the backend spans it caused. The
browser sends a W3C `traceparent` header on API calls; backend services continue the same
trace. OpenTelemetry provides a vendor-neutral browser SDK; most vendors (Sentry, Datadog,
Honeycomb, Grafana) accept OTel data.

```text
traceparent: 00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01
             version-trace id (16 bytes)-------parent span id--flags
```

### Alerting that people trust

- Alert on **symptoms users feel**: error rate per route, crash-free sessions, p75 LCP/INP
  regressions after a release, checkout success rate. Not on every single exception.
- Define **SLOs** ("99.5% of checkout page loads complete without a JS error over 28 days")
  and alert on **burn rate** (how fast you are using the error budget).
- Route by ownership tags so the right team is paged.
- Every alert links to a dashboard and a runbook.

:::warning Privacy and cost
Client telemetry can capture personal data (emails in URLs, form values in replays). Mask by
default, scrub in `beforeSend`, respect consent (GDPR/ePrivacy), and set retention limits.
Sample high-volume data; sending every event from every user is expensive and rarely useful.
:::

:::tip Tag everything with the release
If every log, error and RUM event carries the release id, "what changed?" becomes a filter,
not an investigation. Inject it at build time (`VITE_RELEASE=$GIT_SHA`).
:::

## Feature Flags and A/B Testing

:::eli10 Light switches for features
Imagine every new room in a house has a light switch outside it. The builders can finish a
room while the switch stays off, so nobody walks in. On opening day you flip it on for family
first, then friends, then everyone. If the room floods, you flip it off in one second,
without rebuilding the house. Feature flags are those switches for code.
:::

A **feature flag** is a runtime decision: "should this user see feature X?" It separates
**deploying** code (putting it on servers) from **releasing** it (letting users use it).

Kinds of flags (Martin Fowler's / Pete Hodgson's taxonomy):

| Type          | Lifetime        | Example                                   |
|---------------|-----------------|-------------------------------------------|
| Release       | Days to weeks   | Hide unfinished new checkout              |
| Experiment    | Weeks           | A/B test two button texts                 |
| Ops/kill switch | Long-lived    | Turn off recommendations if the API is down |
| Permission    | Long-lived      | Beta features for premium customers       |

### Architecture

```mermaid
flowchart LR
  DASH["Flag dashboard"] --> SVC["Flag service"]
  SVC -->|"rules and segments"| EDGE["Edge or SDK evaluation"]
  EDGE -->|"bootstrap values in HTML"| APP["React app"]
  SVC -->|"streaming updates"| APP
  APP -->|"exposure events"| AN["Analytics"]
  AN --> EXP["Experiment results"]
```

Key design decisions:

- **Where is the flag evaluated?** Server/edge evaluation avoids flicker and keeps targeting
  rules private; client SDKs can update live. A good pattern: evaluate on the server, embed
  the values in the HTML (bootstrap), let the client SDK take over for live updates.
- **Stable bucketing**: the same user must always get the same variant. Hash
  `flagKey + userId` into a number from 0 to 99 and compare with the rollout percentage.
- **One abstraction**: wrap the vendor (LaunchDarkly, Statsig, Unleash, GrowthBook, ConfigCat)
  behind your own hook, ideally using the vendor-neutral **OpenFeature** standard, so you can
  switch providers and mock flags in tests.

```tsx
// flags.tsx — a thin, typed abstraction
import { createContext, use, type ReactNode } from 'react';

export type Flags = {
  newCheckout: boolean;
  searchRanking: 'control' | 'semantic';
  maxUploadMb: number;
};

const defaults: Flags = { newCheckout: false, searchRanking: 'control', maxUploadMb: 10 };
const FlagsContext = createContext<Flags>(defaults);

type ProviderProps = { value: Partial<Flags>; children: ReactNode };

export function FlagsProvider({ value, children }: ProviderProps) {
  return <FlagsContext value={{ ...defaults, ...value }}>{children}</FlagsContext>;
}

export function useFlag<K extends keyof Flags>(key: K): Flags[K] {
  const flags = use(FlagsContext);
  return flags[key];
}

// usage
function CheckoutButton() {
  const newCheckout = useFlag('newCheckout');
  return newCheckout ? <NewCheckout /> : <LegacyCheckout />;
}
```

(`<Context value>` as a provider and `use(Context)` are React 19 APIs; on React 18 use
`<Context.Provider>` and `useContext`.)

```ts
// Deterministic bucketing (FNV-1a hash), same result every time for the same user
export function bucket(flagKey: string, userId: string): number {
  let h = 0x811c9dc5;
  for (const ch of `${flagKey}:${userId}`) {
    h ^= ch.codePointAt(0)!;
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) % 100;   // 0..99
}

export const inRollout = (flag: string, user: string, percent: number) =>
  bucket(flag, user) < percent;
```

### A/B testing basics

An experiment assigns users randomly (but stably) to variants, records an **exposure event**
when the user actually sees the variant, then compares a **primary metric** (conversion,
retention) between groups.

- Decide the metric and sample size **before** starting; don't stop the test the moment it
  looks good (peeking inflates false positives).
- Log exposure only when the variant is **rendered**, not when the flag is fetched, or you
  dilute results with users who never saw it.
- Watch **guardrail metrics** (errors, page speed, revenue) so a "winning" variant doesn't
  quietly break something.

:::warning Flag debt
Every flag doubles the number of code paths. Give each release flag an owner and an expiry
date, add a lint rule or a CI report listing stale flags, and delete the flag and the old
branch soon after 100% rollout. Long-lived flag spaghetti is a real source of outages.
:::

:::tip Avoid flicker
Rendering the default, then switching to the variant after the SDK loads, causes layout shift
(CLS) and biased experiments. Bootstrap flag values from the server into the first render,
or hold just that component in a skeleton until flags are known.
:::

## Analytics Event Design

:::eli10 A diary with a fixed format
If every kid in class writes their diary in a different way, the teacher can never compare
them. If everyone writes "date, what I did, where, with whom", the teacher can count how many
went to the park. Analytics events need the same fixed format, or the data becomes useless.
:::

Analytics answers product questions ("how many users finish onboarding?"). Bad event design
is permanent pain: inconsistent names, missing properties, events nobody can trust.

### A tracking plan

Agree on a schema and naming convention. A common style is **Object + Action** in past tense:

| Event              | Required properties                         | Fired when                  |
|--------------------|---------------------------------------------|-----------------------------|
| `Product Viewed`   | `productId`, `category`, `price`, `currency` | Product page rendered       |
| `Product Added`    | `productId`, `quantity`, `source`           | Item added to cart          |
| `Checkout Started` | `cartId`, `itemCount`, `value`              | Checkout page loaded        |
| `Order Completed`  | `orderId`, `value`, `currency`, `coupon?`   | Server confirms payment     |

Every event also gets **context** added automatically: anonymous id, user id (if logged in),
session id, timestamp, page, referrer, app version, experiment variants.

### Type-safe tracking

```ts
// analytics.ts — compile-time checked events
type Events = {
  'Product Viewed': {
    productId: string; category: string; price: number; currency: string;
  };
  'Product Added': {
    productId: string; quantity: number; source: 'pdp' | 'listing' | 'search';
  };
  'Checkout Started': { cartId: string; itemCount: number; value: number };
};

type Sink = (name: string, props: Record<string, unknown>) => void;
const sinks: Sink[] = [];
export const addSink = (s: Sink) => sinks.push(s);

export function track<E extends keyof Events>(name: E, props: Events[E]) {
  const payload = { ...props, ts: Date.now(), page: location.pathname };
  for (const sink of sinks) {
    try { sink(name, payload); } catch { /* analytics must never break the app */ }
  }
}

track('Product Added', { productId: 'p1', quantity: 2, source: 'pdp' }); // ok
// track('Product Added', { productId: 'p1' });  // TypeScript error: missing fields
```

Architecture tips:

- **One `track` function, many sinks**: product analytics, marketing pixels and your data
  warehouse can all receive the same event. Swap vendors without touching features.
- **Consent first**: queue or drop events until the user consents, per region.
- **Business-critical events server-side**: "Order Completed" should be sent by the server
  that confirms payment; ad blockers and closed tabs make client events lossy.
- **Version the schema** and validate it in CI (or with a schema registry) so a renamed
  property is caught before it breaks dashboards.

## Practice

:::question Q1. Name three success criteria that are new in WCAG 2.2 and explain one in a sentence.
**Answer:** Focus Not Obscured (Minimum), Target Size (Minimum), Dragging Movements,
Consistent Help, Redundant Entry, Accessible Authentication (Minimum). Example: Target Size
(Minimum) requires pointer targets to be at least 24×24 CSS pixels or have enough spacing so
users with tremors can hit them.
:::

:::question Q2. Why is `<div onClick={save}>Save</div>` an accessibility bug, and what is the fix?
**Answer:** A div is not focusable, not activated by Enter/Space, and is not announced as a
button, so keyboard and screen-reader users can't use it. The fix is `<button type="button"
onClick={save}>Save</button>`, which gets all of that for free. Adding `role="button"` alone
is not enough; you would also need `tabIndex={0}` and key handlers.
:::

:::question Q3. What does this print?
```js
const f = new Intl.PluralRules('en-US');
console.log(f.select(0), f.select(1), f.select(2));
const o = new Intl.PluralRules('en-US', { type: 'ordinal' });
console.log(o.select(1), o.select(2), o.select(3), o.select(11));
```
**Answer:**
```text
other one other
one two few other
```
English cardinal rules have only `one` and `other` (0 is `other`). Ordinal rules map to
1st/2nd/3rd/nth suffixes, and 11 is "11th", so it is `other`.
:::

:::question Q4. Why use CSS logical properties instead of `margin-left`?
**Answer:** Logical properties (`margin-inline-start`, `padding-inline-end`, `inset-inline-start`,
`text-align: start`) follow the writing direction. When `dir="rtl"` is set, they flip
automatically, so one stylesheet works for both LTR and RTL languages without overrides.
:::

:::question Q5. What is the difference between hidden source maps and public source maps, and why prefer hidden?
**Answer:** Both generate `.map` files. Public maps add a `sourceMappingURL` comment so any
browser can load the original source. Hidden maps (`sourcemap: 'hidden'` in Vite, `hidden-
source-map` in webpack) omit the comment; you upload the maps privately to the error tracker,
which uses them to un-minify stack traces. This keeps internals out of public view while still
giving readable errors.
:::

:::question Q6. Why should an A/B exposure event fire on render, not when the flag value is fetched?
**Answer:** Many users who fetch flags never reach the screen with the experiment. Counting
them as "exposed" dilutes the groups with people who could not have been influenced, making
real effects harder to detect and possibly biasing results. Exposure should mean "the user
actually saw variant B".
:::

:::question Q7. Error boundaries catch errors during rendering. Which errors do they miss, and how do you still observe them?
**Answer:** They miss errors in event handlers, async code (promises, `setTimeout`), errors
in the boundary itself, and server-side rendering errors. Observe them via global
`window.onerror` / `unhandledrejection` handlers (error-tracking SDKs install these), explicit
`captureException` in `catch` blocks, and React 19's `onUncaughtError` / `onCaughtError` root
options.
:::

:::exercise Build an accessible, i18n-ready "results count" component
Write `<ResultsCount count locale>` that renders a visible heading like "3 results" using
`Intl.PluralRules`/`Intl.NumberFormat` for English and Spanish, and announces changes politely
to screen readers.

**Solution**

```tsx
const MESSAGES = {
  en: { one: '{n} result', other: '{n} results', zero: 'No results' },
  es: { one: '{n} resultado', other: '{n} resultados', zero: 'Sin resultados' },
} as const;

type Locale = keyof typeof MESSAGES;

export function ResultsCount({ count, locale }: { count: number; locale: Locale }) {
  const msgs = MESSAGES[locale];
  const n = new Intl.NumberFormat(locale).format(count);
  const category = new Intl.PluralRules(locale).select(count);
  const template = count === 0
    ? msgs.zero
    : category === 'one' ? msgs.one : msgs.other;
  const text = template.replace('{n}', n);
  return (
    <h2 aria-live="polite" aria-atomic="true">{text}</h2>
  );
}

// <ResultsCount count={1234} locale="es" /> → "1234 resultados"
// <ResultsCount count={1} locale="en" />    → "1 result"
```

Why it works: plural category comes from CLDR rules instead of `count === 1`, numbers are
formatted per locale (note: Spanish CLDR rules skip the grouping separator for four-digit
numbers, so 1234 stays "1234", while 12345 becomes "12.345"), and `aria-live` makes screen
readers announce updates without moving focus.
:::

:::exercise Write a percentage rollout hook
Implement `useRollout(flagKey, userId, percent)` that returns a stable boolean for the same
user, and a test that checks roughly `percent`% of 10,000 users are enabled.

**Solution**

```ts
import { useMemo } from 'react';

export function bucket(key: string, id: string): number {
  let h = 0x811c9dc5;
  for (const ch of `${key}:${id}`) {
    h ^= ch.codePointAt(0)!;
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) % 100;
}

export function useRollout(flagKey: string, userId: string, percent: number) {
  return useMemo(() => bucket(flagKey, userId) < percent, [flagKey, userId, percent]);
}
```

```ts
import { test, expect } from 'vitest';
import { bucket } from './rollout';

test('roughly 20% of users are in a 20% rollout', () => {
  let on = 0;
  for (let i = 0; i < 10_000; i++) if (bucket('newCheckout', `user-${i}`) < 20) on++;
  expect(on).toBeGreaterThan(1_700);
  expect(on).toBeLessThan(2_300);
});

test('same user always gets the same bucket', () => {
  expect(bucket('x', 'u1')).toBe(bucket('x', 'u1'));
});
```

Why it works: hashing `flagKey:userId` gives a deterministic, roughly uniform number, so
raising the percentage from 20 to 50 keeps the first 20% enabled (no users flip back and
forth), and different flags bucket users independently.
:::

:::exercise Create a typed analytics layer with consent queueing
Extend the `track` function so events are queued until consent is granted, then flushed in
order; events are dropped if consent is denied.

**Solution**

```ts
type Events = {
  'Signup Started': { method: 'email' | 'google' };
  'Signup Completed': { userId: string };
};
type Consent = 'unknown' | 'granted' | 'denied';

let consent: Consent = 'unknown';
const pending: Array<[string, Record<string, unknown>]> = [];
const sinks: Array<(n: string, p: Record<string, unknown>) => void> = [];

export const addSink = (s: (n: string, p: Record<string, unknown>) => void) => {
  sinks.push(s);
};

function send(name: string, props: Record<string, unknown>) {
  for (const s of sinks) {
    try { s(name, props); } catch { /* never break the app */ }
  }
}

export function track<E extends keyof Events>(name: E, props: Events[E]) {
  const payload = { ...props, ts: Date.now() };
  if (consent === 'granted') send(name, payload);
  else if (consent === 'unknown') pending.push([name, payload]);
  // denied: drop silently
}

export function setConsent(value: Exclude<Consent, 'unknown'>) {
  consent = value;
  const queued = pending.splice(0);
  if (value === 'granted') for (const [n, p] of queued) send(n, p);
}
```

Why it works: TypeScript enforces each event's properties; the queue preserves order and
original timestamps; `splice(0)` empties the queue in both cases so denied events are never
sent later.
:::

:::remember
- Accessibility is architecture: tokens, primitives and component APIs make the accessible path the default.
- Target WCAG 2.2 AA; know POUR and the new 2.2 criteria (focus not obscured, target size, dragging, auth).
- Semantic HTML first, ARIA second; test with axe automatically and with keyboard and screen readers by hand.
- Never concatenate translated strings; use ICU plurals and the `Intl` APIs for numbers, dates and lists.
- Support RTL with `dir` and CSS logical properties; lazy-load locales; put the locale in the URL for public pages.
- Observability = structured logs, error tracking with private source maps, RUM, traces, and symptom-based alerts.
- Tag every telemetry event with the release and the owning team; scrub personal data by default.
- Feature flags separate deploy from release; bucket users deterministically and delete flags after rollout.
- Design analytics events as a typed, versioned contract with consent handling and server-side critical events.
:::
