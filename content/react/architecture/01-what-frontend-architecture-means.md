# What Frontend Architecture Means

:::goals
- Explain frontend architecture in plain words, and why it matters more as apps and teams grow
- Name the goals of a good architecture: scalable code and teams, maintainability, performance, reliability and developer experience
- Read quality attributes as trade-offs, not as a checklist you can max out
- Apply core design principles to UI code: separation of concerns, single responsibility, dependency inversion, cohesion and coupling, DRY vs WET vs AHA
- Understand Conway's law and how team shape becomes code shape
- Write an Architecture Decision Record (ADR) using a ready template
- Describe what a frontend architect actually does day to day
:::

## Architecture in One Picture

:::eli10 Architecture is city planning
Imagine you are building a city. On day one there are three houses, and you can put them anywhere. But a city grows. Soon there are schools, shops, hospitals, roads, water pipes and power lines. If nobody planned where things go, the fire truck can't reach the hospital, the water pipes run under the school, and every new house means digging up the whole street.

City planners decide **zones** (homes here, shops there), **roads** (how places connect), and **rules** (no factory next to a school). They don't design every house. They make it easy for many builders to work at the same time without getting in each other's way.

Frontend architecture is city planning for your app. Components are the houses. Folders and packages are the zones. Imports and APIs are the roads. Lint rules and conventions are the building codes.
:::

Frontend architecture is the set of **big decisions** about how a user-facing application is organised, built, delivered and changed over time. It answers questions like:

- How is the code split into modules, features and packages?
- Where does state live, and how does data flow from the server to the screen?
- How is the page rendered — in the browser, on the server, at build time, at the edge?
- How do many teams work on one product without blocking each other?
- How do we ship safely, measure quality and recover from mistakes?

A good working definition: **architecture is the set of decisions that are expensive to change later.** Choosing a button colour is not architecture. Choosing between a single app and micro-frontends, or between client rendering and server rendering, is — because reversing it can cost months.

:::concept Architecture vs design vs implementation
Think of three zoom levels.

| Level | Question | Example |
|---|---|---|
| Architecture | How do the big parts fit and talk? | Monorepo with a shell app and feature packages |
| Design | How is one part shaped inside? | The cart feature uses a reducer and an API adapter |
| Implementation | How is this line written? | `items.reduce((sum, i) => sum + i.price, 0)` |

The lines are blurry. A rule of thumb: if a decision affects more than one team, or more than one deploy, or would take weeks to undo, treat it as architecture and write it down.
:::

## Why Frontend Architecture Became a Thing

Twenty years ago, the "frontend" was a few HTML templates and some jQuery. The server did the heavy lifting. Today the browser runs full applications: routing, caching, real-time updates, offline mode, complex forms and design systems. A large product might have 50+ frontend engineers across 8 teams, shipping several times a day.

Three forces pushed architecture onto the frontend:

1. **Size of code.** Hundreds of thousands of lines of TypeScript need structure, or nobody can find anything.
2. **Size of teams.** When many teams share one codebase, the main risk is not bugs — it is people blocking each other.
3. **User expectations.** Users expect fast loads on slow phones, accessibility, and zero downtime. These are system-level properties you can't add at the end.

## The Goals of a Good Frontend Architecture

:::eli10 What does a good city give its people?
A good city lets people get around quickly (performance), keeps working when one road is closed (reliability), lets new neighbourhoods be added without tearing down old ones (scalability), is easy to repair (maintainability), and is pleasant for the workers who build it (developer experience).
:::

### Scalability — of code and of teams

Scalability on the frontend has two meanings:

- **Code scalability**: adding the 200th feature is about as easy as adding the 20th. Build times, test times and mental load don't explode.
- **Team scalability**: adding the 5th team doesn't slow down the other 4. Teams can own areas, change them, and deploy without a meeting.

Most frontend architecture choices — feature folders, monorepos, micro-frontends — are really about **team scalability**.

### Maintainability

How cheaply can you change the code safely? Signals of good maintainability:

- A new engineer can find where a feature lives in minutes.
- Changing one feature rarely breaks another (low coupling).
- Tests tell you quickly and clearly when something breaks.
- Dead code can be deleted with confidence.

### Performance

Users feel performance as: how fast the page shows something useful (LCP), how fast it responds to clicks (INP), and whether the layout jumps around (CLS). Architecture decides most of this: rendering strategy, bundle size, data fetching patterns and caching. Chapter 12 covers performance engineering in depth.

### Reliability

The app keeps working, or fails gracefully, when things go wrong: an API is slow, a third-party script fails, a feature has a bug. Architecture choices that help: error boundaries per area, timeouts and retries in the API layer, feature flags to switch off broken features, and isolation so one team's bug doesn't take down the whole page.

### Developer Experience (DX)

DX is how it feels to work in the codebase: fast dev server, quick tests, clear errors, good types, simple local setup. DX is not a luxury. Slow feedback loops make engineers skip tests and batch changes, which makes releases riskier. Good DX is a multiplier on every other goal.

:::tip Write goals as measurable targets
"Fast" is not a goal. "LCP under 2.5 s at the 75th percentile on mobile" is. "Maintainable" is vague. "A new engineer ships a small change in their first week" is testable. Measurable goals end debates and show whether a change helped.
:::

## Quality Attributes and Trade-offs

:::eli10 You can't have everything
A car can be very fast, very safe, very cheap, or carry lots of people. A race car is fast but holds one person. A bus holds many but is slow. You choose the car for the trip. Architecture works the same: every choice makes some things better and some things worse.
:::

Engineers call the "-ilities" **quality attributes**: performance, scalability, maintainability, security, accessibility, testability, reliability, observability, and so on. The key insight: **they pull against each other**. An architect's main job is to choose the right trade-offs for the product and the organisation, and to make those trade-offs visible.

| You gain | You often pay with | Example |
|---|---|---|
| Team independence | Duplication, larger bundles | Micro-frontends each ship their own code |
| Raw performance | Simplicity, flexibility | Hand-tuned rendering, fewer abstractions |
| Consistency | Speed of change | Every UI change goes through the design system team |
| Flexibility (generic code) | Readability | A "configurable everything" table component |
| SEO and fast first paint | Infra cost and complexity | Server-side rendering with Node servers |
| Strong type safety | Up-front effort | Generated API types, strict TypeScript |

:::concept The "it depends" answer, done well
When someone asks "Should we use micro-frontends?" the honest answer is "it depends". A senior answer says **on what**: "It depends on how many teams we have, whether they need independent deploys, and whether we can afford some performance cost. With 3 teams and one release train, no. With 10 teams blocked on a shared release, probably yes." Always name the forces, the options and the cost of each.
:::

### Common forces that shape frontend trade-offs

- **Team size and number of teams**
- **Release frequency** — weekly train vs many deploys per day
- **Audience** — logged-in dashboard vs public SEO pages
- **Devices** — fast desktops vs low-end Android phones
- **Lifetime** — a 3-month campaign site vs a 10-year platform
- **Regulation** — accessibility law, data privacy, security audits

## Core Design Principles for UI Code

These principles come from general software design. Here they are applied to React and the frontend.

### Separation of Concerns

:::eli10 Different rooms for different jobs
In a house, the kitchen is for cooking, the bedroom for sleeping, the bathroom for washing. You could cook in the bedroom, but it would be messy and smelly. Code is the same: keep fetching data, business rules and drawing the screen in their own "rooms".
:::

In a React app, common concerns are: **rendering** (JSX), **UI state** (open/closed, selected tab), **server data** (fetching, caching), **business rules** (price calculations, permissions) and **side effects** (analytics, logging).

Here is a component that mixes everything:

```tsx
// Everything in one place: hard to test, hard to reuse
export function OrderSummary({ orderId }: { orderId: string }) {
  const [order, setOrder] = useState<any>(null);

  useEffect(() => {
    fetch(`/api/orders/${orderId}`)
      .then((r) => r.json())
      .then((data) => setOrder(data));
  }, [orderId]);

  if (!order) return <p>Loading…</p>;

  // Business rule hidden inside the view
  const total = order.items.reduce(
    (s: number, i: any) => s + i.price * i.qty, 0,
  ) * (order.country === "DE" ? 1.19 : 1.2);

  return <h2>Total: {total.toFixed(2)}</h2>;
}
```

The same feature with concerns separated:

```ts
// domain/order.ts — pure business rules, no React
export interface OrderItem { price: number; qty: number }
export interface Order { id: string; country: string; items: OrderItem[] }

const VAT: Record<string, number> = { DE: 0.19, GB: 0.2 };

export function orderTotal(order: Order): number {
  const net = order.items.reduce((s, i) => s + i.price * i.qty, 0);
  return net * (1 + (VAT[order.country] ?? 0.2));
}
```

```ts
// api/orders.ts — data access only
import type { Order } from "../domain/order";
import { http } from "../shared/http";

export const getOrder = (id: string) => http.get<Order>(`/orders/${id}`);
```

```tsx
// features/order/useOrder.ts — server state hook (TanStack Query 5)
import { useQuery } from "@tanstack/react-query";
import { getOrder } from "../../api/orders";

export const useOrder = (id: string) =>
  useQuery({ queryKey: ["order", id], queryFn: () => getOrder(id) });
```

```tsx
// features/order/OrderSummary.tsx — rendering only
import { orderTotal } from "../../domain/order";
import { useOrder } from "./useOrder";

export function OrderSummary({ orderId }: { orderId: string }) {
  const { data: order, isPending, error } = useOrder(orderId);
  if (isPending) return <p>Loading…</p>;
  if (error) return <p role="alert">Could not load order.</p>;
  return <h2>Total: {orderTotal(order).toFixed(2)}</h2>;
}
```

Now `orderTotal` can be unit-tested with plain inputs, the API can be mocked in one place, and the component is tiny.

:::warning Separation of concerns is not separation of file types
Putting all `.css` in one folder, all hooks in another and all components in a third is separating **technologies**, not **concerns**. A "concern" is a job, like "checkout" or "pricing". Chapter 2 shows why grouping by feature usually beats grouping by file type.
:::

### Single Responsibility Principle (SRP)

A module should have **one reason to change**. In UI terms: if a component changes when the design changes **and** when the pricing rule changes **and** when the API changes, it has three responsibilities.

:::tip A quick SRP smell test
Try to describe the component in one sentence without the word "and". "It shows a product card" — good. "It fetches products and filters them and tracks analytics and shows a card" — split it.
:::

### Dependency Inversion for UI

:::eli10 Wall sockets
Your lamp doesn't care which power station makes the electricity. It just plugs into a standard socket. The socket is the agreement. You can switch from coal to solar and the lamp still works.
:::

The dependency inversion principle says: **high-level code should depend on abstractions, not on concrete details.** In React, a component should depend on "something that can load users", not on `axios` or a specific URL.

```tsx
// The abstraction (the "socket")
export interface UserRepository {
  getUser(id: string): Promise<{ id: string; name: string }>;
}

// Provide it through context
const UserRepoContext = createContext<UserRepository | null>(null);

export function useUserRepo(): UserRepository {
  const repo = use(UserRepoContext); // React 19: use() can read context
  if (!repo) throw new Error("UserRepoContext missing");
  return repo;
}

// Real implementation
export const httpUserRepo: UserRepository = {
  getUser: (id) => fetch(`/api/users/${id}`).then((r) => r.json()),
};

// Test or Storybook implementation
export const fakeUserRepo: UserRepository = {
  getUser: async (id) => ({ id, name: "Ada" }),
};
```

```tsx
<UserRepoContext value={httpUserRepo}>  {/* React 19 context as provider */}
  <App />
</UserRepoContext>
```

The component calls `useUserRepo().getUser(id)` and never knows where users come from. This makes testing, Storybook and swapping backends easy.

:::concept Where dependency inversion pays off
You don't need an interface for every fetch. It pays off at **boundaries**: the API client, analytics, feature flags, auth, storage, and anything a micro-frontend receives from its host. These are exactly the places that change vendor or differ between environments.
:::

### High Cohesion, Low Coupling

:::eli10 Lego bags
When you buy a Lego set, the pieces for each step come in their own bag. Everything for step 3 is in bag 3 (high cohesion). Bag 3 doesn't need pieces from bag 7 (low coupling). If bag 7 goes missing, you can still finish steps 1 to 6.
:::

- **Cohesion**: things that change together live together. The cart's components, hooks, types and tests sit in one `cart/` folder.
- **Coupling**: how much one module knows about another's insides. Low coupling means modules talk through small, stable public APIs.

```ts
// High coupling: reaching into another feature's internals
import { cartReducer } from "@/features/cart/store/internal/reducer";

// Low coupling: using the feature's public API
import { useCartCount } from "@/features/cart";
```

### DRY vs WET vs AHA

:::eli10 Copying homework vs a shared template
If you write the same paragraph in five essays, fixing a typo means fixing it five times (that's why people say "Don't Repeat Yourself"). But if you force five very different essays to share one template, each essay gets weird to fit the template. Sometimes copying is fine until you're sure the things are really the same.
:::

- **DRY** — Don't Repeat Yourself. Every piece of *knowledge* should have one home. Note: knowledge, not characters. Two lines that look the same but mean different things are not duplication.
- **WET** — Write Everything Twice. A reaction to over-DRY code: it's okay to repeat once or twice before abstracting.
- **AHA** — Avoid Hasty Abstractions (Kent C. Dodds). Prefer duplication over the wrong abstraction. Abstract once you see the real pattern.

```tsx
// The wrong abstraction: one component bent to fit every case
<Card
  variant="product"
  showPrice
  hidePriceOnMobile
  isUserCard={false}
  showAvatarIfUser
  legacyLayout={page === "search"}
/>
```

When a shared component gains a flag for each new caller, the abstraction is wrong. Prefer composition (Chapter 3): small parts that callers assemble.

:::warning Sandi Metz's rule
"Duplication is far cheaper than the wrong abstraction." If you find a shared function full of `if (caller === ...)` branches, inline it back into the callers, then look for the real shared idea.
:::

## Conway's Law

:::eli10 The school play
If three classes each make one act of a school play without talking much, the play will have three very different acts with awkward jumps between them. The shape of the play copies the shape of the groups who made it.
:::

Melvin Conway (1967): *"Organizations which design systems are constrained to produce designs which are copies of the communication structures of these organizations."*

On the frontend this shows up everywhere:

- One big team → one big app, usually a monolith.
- A "platform team" plus feature teams → a shared design system plus feature packages.
- Independent product teams with separate managers and roadmaps → micro-frontends or separately deployed apps.

```mermaid
flowchart LR
  T1["Search team"] --> M1["search module"]
  T2["Checkout team"] --> M2["checkout module"]
  T3["Platform team"] --> M3["design system and shell"]
  M1 --> M3
  M2 --> M3
```

**The Inverse Conway Manoeuvre**: if you want a certain architecture, shape the teams first. Want independently deployable checkout? Give checkout a team that owns it end to end.

:::tip Use Conway's law as a diagnostic
When two teams keep stepping on each other in the same files, the module boundary doesn't match the team boundary. Either move the boundary in code or change team ownership. Tools like a `CODEOWNERS` file make ownership explicit:

```text
# .github/CODEOWNERS
/packages/checkout/   @shop/checkout-team
/packages/search/     @shop/search-team
/packages/ui/         @shop/design-system
```
:::

## Architecture Decision Records (ADRs)

:::eli10 A diary for big choices
Imagine you find a weird rule in your family: "Never park on the left side of the driveway." Nobody remembers why. Was there a drain? An angry neighbour? If someone had written it down with the reason, you'd know whether the rule still makes sense. ADRs are that note for code.
:::

An **ADR** is a short document that records one significant decision: the context, the options, what was chosen and the consequences. ADRs live in the repo (for example `docs/adr/0007-use-tanstack-query.md`) so they are versioned with the code and reviewed in pull requests.

Why they matter:

- New people learn **why**, not just **what**.
- You avoid re-arguing the same decision every six months.
- When the context changes, you can see which decisions to revisit.

### ADR template

```text
# ADR-0007: Use TanStack Query for server state

Status: Accepted            (Proposed | Accepted | Deprecated | Superseded by ADR-00xx)
Date: 2026-03-14
Deciders: Web platform group

## Context
We fetch data with hand-written useEffect calls in 140 places. We see duplicate
requests, no caching, inconsistent loading states and race conditions on fast
navigation. Redux holds server data in 3 slices that drift out of date.

## Decision drivers
- Remove duplicate requests and race conditions
- Consistent loading/error states
- Small migration cost; works with our REST API
- Good devtools and TypeScript support

## Options considered
1. Keep useEffect + Redux slices
2. RTK Query
3. TanStack Query v5
4. SWR

## Decision
Use TanStack Query v5 for all server state. Redux stays for client-only global state.

## Consequences
+ Caching, dedupe, retries and background refresh out of the box
+ Less Redux boilerplate
- Two state tools to learn (Query + Redux)
- Migration of 140 call sites over ~3 sprints; old pattern banned for new code via lint

## Follow-ups
- Lint rule: no fetch inside useEffect in features/
- Revisit if we move to React Server Components for most pages
```

:::tip Keep ADRs short and immutable
An ADR is usually one page. Once accepted, don't edit the decision. If you change your mind, write a new ADR that **supersedes** the old one and link them. The history is the point.
:::

:::note Lightweight alternatives
Some teams use "RFCs" for bigger proposals that need discussion, then record the outcome as an ADR. Tools like `adr-tools` or the MADR template (Markdown ADR) can generate numbered files, but a plain Markdown file is enough.
:::

## The Role of a Frontend Architect

:::eli10 The head gardener
A head gardener doesn't plant every flower. They decide where the paths go, which plants grow well together, and they teach the other gardeners. They still get their hands dirty, but their main job is helping everyone else's work grow well.
:::

The title varies — Staff Engineer, Principal Engineer, Frontend Architect, Tech Lead — but the job usually includes:

1. **Setting technical direction.** Choosing frameworks, rendering strategy, state approach, monorepo tooling. Writing ADRs and RFCs.
2. **Defining boundaries.** Which team owns which module. How modules talk. What is shared and what is not.
3. **Guarding quality attributes.** Performance budgets, accessibility standards, security practices, observability.
4. **Building paved roads.** Templates, generators, lint rules and CI checks that make the right way the easy way.
5. **Reviewing and mentoring.** Design reviews, code reviews on risky changes, pairing, teaching patterns.
6. **Working across disciplines.** With design (design system), backend (API contracts, BFFs), product (trade-offs and timelines), and SRE/DevOps (deploys, CDN, monitoring).
7. **Managing technical debt.** Making debt visible, putting it on the roadmap, and paying it down in steps.

```mermaid
flowchart TD
  A["Frontend architect"] --> B["Direction: ADRs and RFCs"]
  A --> C["Boundaries and ownership"]
  A --> D["Quality budgets"]
  A --> E["Paved roads: tooling and templates"]
  A --> F["Mentoring and reviews"]
  A --> G["Partners: design, backend, product, SRE"]
```

:::warning The ivory-tower architect
An architect who only draws diagrams and never ships code loses touch fast. Their decisions stop matching reality, and teams quietly ignore them. Good architects ship code regularly, prototype before deciding, and measure the result after.
:::

### How architects make decisions

A repeatable loop:

1. **Understand the problem and constraints** — talk to teams, read metrics, list forces.
2. **List options** — including "do nothing".
3. **Prototype the risky part** — a spike of one or two days beats a week of debate.
4. **Decide and record** — ADR with trade-offs.
5. **Enable** — docs, codemods, lint rules, examples.
6. **Measure** — did the metric move? Revisit if not.

:::concept Reversible vs irreversible decisions
Amazon calls these "two-way doors" and "one-way doors". Choosing a date-formatting library is a two-way door: decide fast, change later if needed. Choosing micro-frontends or a rendering framework is closer to a one-way door: spend time, prototype, write an ADR. Good architects move fast on two-way doors and slow down on one-way doors.
:::

## Architecture Smells to Watch For

| Smell | What it looks like | Likely cause |
|---|---|---|
| Shotgun surgery | One small change touches 15 files in 6 folders | Low cohesion, grouped by file type |
| God component | A 1,500-line component with 30 `useState` | Missing separation of concerns |
| Circular imports | `a` imports `b` imports `a`; weird `undefined` at runtime | No module boundaries |
| Prop drilling 8 levels deep | Props passed through components that don't use them | Missing composition or context |
| "Utils" dumping ground | `utils.ts` with 90 unrelated functions | No ownership of shared code |
| Fear of deleting | Nobody knows if code is used | No tests, no ownership, no boundaries |
| Merge-queue traffic jam | PRs wait hours to merge | Too many teams in one deploy unit |

## Practice

:::question Q1. In one sentence, what is frontend architecture?
**Answer:** The set of significant, hard-to-reverse decisions about how a frontend is structured, rendered, delivered and evolved, so that many people can change it safely and users get a fast, reliable experience. A practical test: if a decision affects several teams or would take weeks to undo, it's architecture.
:::

:::question Q2. Scalability has two meanings on the frontend. What are they, and which one drives most architecture choices?
**Answer:** **Code scalability** (adding features doesn't make the codebase exponentially harder) and **team scalability** (adding teams doesn't slow the others down). Most structural choices — feature folders, monorepos, module boundaries, micro-frontends — are mainly about team scalability.
:::

:::question Q3. Give two examples of quality attributes that trade against each other, and explain the trade-off.
**Answer:** (1) **Team independence vs performance**: micro-frontends let teams deploy alone, but can ship duplicate code and more network requests. (2) **Consistency vs speed of change**: a strict design system makes the UI uniform but every new pattern waits on the system team. Others: flexibility vs readability, SEO via SSR vs infra cost.
:::

:::question Q4. What is the difference between DRY and AHA? When would you deliberately duplicate code?
**Answer:** DRY says each piece of knowledge should have one home. AHA ("Avoid Hasty Abstractions") says don't abstract until you understand the real pattern, because the wrong abstraction is worse than duplication. Duplicate deliberately when two pieces of code look alike but change for different reasons (different owners or business rules), or when you've only seen the pattern once or twice.
:::

:::question Q5. Explain Conway's law and the Inverse Conway Manoeuvre with a frontend example.
**Answer:** Conway's law: systems copy the communication structure of the organisation that builds them. Example: three teams sharing one React app with no boundaries produce tangled code where features import each other freely. The Inverse Conway Manoeuvre shapes teams to get the architecture you want — e.g. create a dedicated checkout team owning `packages/checkout` end to end if you want checkout to be independently deployable.
:::

:::question Q6. What goes into an ADR, and why should you not edit an accepted one?
**Answer:** Title, status, date, context, decision drivers, options considered, the decision, consequences (positive and negative) and follow-ups. You don't edit an accepted ADR because its value is the historical record of what was known and decided at the time. If the decision changes, write a new ADR that supersedes it and link the two.
:::

:::question Q7. How does dependency inversion help testing in a React app?
**Answer:** Components depend on an abstraction (for example a `UserRepository` interface provided through context) instead of a concrete `fetch` call. In tests or Storybook you provide a fake implementation, so the component renders with predictable data and no network. It also lets you swap the real implementation (REST to GraphQL) without touching components.
:::

:::question Q8. Name three "architecture smells" and the principle each one breaks.
**Answer:** **Shotgun surgery** breaks high cohesion (related code is scattered). **God component** breaks single responsibility and separation of concerns. **Reaching into another feature's internals** breaks low coupling (no public API). Others: circular imports (no boundaries), a giant `utils.ts` (no ownership).
:::

:::exercise Separate the concerns
Refactor this component so the business rule is a pure, tested function and the data fetching lives in its own hook.

```tsx
export function Discount({ userId }: { userId: string }) {
  const [user, setUser] = useState<any>(null);
  useEffect(() => {
    fetch(`/api/users/${userId}`).then((r) => r.json()).then(setUser);
  }, [userId]);
  if (!user) return null;
  const pct = user.orders > 10 ? 15 : user.isStudent ? 10 : 0;
  return <p>Your discount: {pct}%</p>;
}
```

**Solution**

```ts
// domain/discount.ts
export interface Customer { orders: number; isStudent: boolean }

export function discountPercent(c: Customer): number {
  if (c.orders > 10) return 15;
  if (c.isStudent) return 10;
  return 0;
}
```

```ts
// domain/discount.test.ts (Vitest)
import { describe, it, expect } from "vitest";
import { discountPercent } from "./discount";

describe("discountPercent", () => {
  it("gives loyal customers 15", () => {
    expect(discountPercent({ orders: 11, isStudent: true })).toBe(15);
  });
  it("gives students 10", () => {
    expect(discountPercent({ orders: 2, isStudent: true })).toBe(10);
  });
  it("gives others 0", () => {
    expect(discountPercent({ orders: 0, isStudent: false })).toBe(0);
  });
});
```

```tsx
// features/discount/useCustomer.ts
import { useQuery } from "@tanstack/react-query";
import type { Customer } from "../../domain/discount";

export const useCustomer = (id: string) =>
  useQuery({
    queryKey: ["customer", id],
    queryFn: async (): Promise<Customer> => {
      const res = await fetch(`/api/users/${id}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
  });
```

```tsx
// features/discount/Discount.tsx
import { discountPercent } from "../../domain/discount";
import { useCustomer } from "./useCustomer";

export function Discount({ userId }: { userId: string }) {
  const { data } = useCustomer(userId);
  if (!data) return null;
  return <p>Your discount: {discountPercent(data)}%</p>;
}
```

Why it works: the rule is now a pure function with three tiny tests; fetching handles errors, caching and races in one place; the component just renders.
:::

:::exercise Write an ADR
Your team is debating whether to move from CSS-in-JS (runtime styled-components) to CSS Modules because of React Server Components and performance. Write a one-page ADR using the template from this chapter.

**Solution**

```text
# ADR-0012: Move from runtime CSS-in-JS to CSS Modules

Status: Accepted
Date: 2026-05-02

## Context
We use styled-components (runtime CSS-in-JS). We are adopting Next.js App Router
with React Server Components. Runtime CSS-in-JS needs client components and a
style registry, adds ~12 KB gzip of runtime, and injects styles during render,
which costs main-thread time on slow phones.

## Decision drivers
- Works in Server Components without extra wiring
- Zero runtime cost
- Scoped class names, no global leaks
- Incremental migration possible

## Options considered
1. Keep styled-components
2. CSS Modules + design tokens as CSS variables
3. Tailwind CSS
4. Zero-runtime CSS-in-JS (vanilla-extract, Linaria, Pigment CSS)

## Decision
Option 2: CSS Modules with tokens exposed as CSS custom properties.

## Consequences
+ No runtime, works in RSC, plain CSS skills transfer
+ Dynamic styles via CSS variables and data-attributes
- Lose co-located JS-driven styles; some components need rework
- Two styling systems during migration (~2 quarters)

## Follow-ups
- Lint: no new styled-components imports outside legacy/
- Codemod for simple styled.div cases
```

Why it works: it states the forces (RSC, runtime cost), lists real options including alternatives, and is honest about the negative consequences.
:::

:::exercise Spot the coupling
A teammate wrote this in `features/checkout/Checkout.tsx`. List the coupling problems and show a better version.

```tsx
import { store } from "@/app/store";
import { selectItems } from "@/features/cart/store/selectors/internal";
import { formatPrice } from "@/features/product/components/ProductCard/utils";

export function Checkout() {
  const items = selectItems(store.getState());
  return <p>{items.length} items, {formatPrice(42)}</p>;
}
```

**Solution**

Problems: (1) imports the global `store` directly instead of using hooks, so it won't re-render on changes and can't be tested with a different store; (2) reaches into the cart feature's internal selector file; (3) borrows a helper from deep inside another feature's component folder, so a refactor of `ProductCard` breaks checkout.

```ts
// features/cart/index.ts — cart's public API
export { useCartItems } from "./hooks/useCartItems";
```

```ts
// shared/lib/format.ts — formatting lives in shared code
export const formatPrice = (v: number, currency = "EUR", locale = "en-GB") =>
  new Intl.NumberFormat(locale, { style: "currency", currency }).format(v);
```

```tsx
// features/checkout/Checkout.tsx
import { useCartItems } from "@/features/cart";
import { formatPrice } from "@/shared/lib/format";

export function Checkout() {
  const items = useCartItems();
  return <p>{items.length} items, {formatPrice(42)}</p>;
}
```

Why it works: checkout depends only on cart's public API and on shared code, so cart's internals and `ProductCard` can change freely.
:::

:::remember
- Frontend architecture is the set of decisions that are expensive to change: structure, rendering, data flow, delivery and team boundaries.
- Its goals are scalable code and teams, maintainability, performance, reliability and good developer experience — written as measurable targets.
- Quality attributes trade against each other; a senior engineer names the forces and the costs, not just "it depends".
- Separate concerns by job (rendering, state, data, rules), not by file type; keep one reason to change per module.
- Depend on abstractions at boundaries (API, auth, analytics, flags) so code is testable and swappable.
- Aim for high cohesion and low coupling; talk to other modules through public APIs.
- Prefer duplication over the wrong abstraction (AHA); DRY applies to knowledge, not look-alike lines.
- Conway's law: code copies team structure — shape teams and ownership to get the architecture you want.
- Record significant decisions as short, immutable ADRs that live in the repo.
:::
