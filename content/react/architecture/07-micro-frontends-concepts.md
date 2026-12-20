# Micro-Frontends: Concepts

:::goals
- Explain micro-frontends (MFEs) with a simple analogy and a precise definition
- Know the real reasons teams adopt them: independent teams, independent deploys, tech freedom, incremental migration
- Recognise when NOT to use them, and what they cost
- Compare vertical (page-level) and horizontal (fragment-level) splits
- Draw boundaries using domain-driven design and team topologies
- Use a decision checklist to decide if MFEs fit your situation
:::

## What Are Micro-Frontends?

:::eli10 The food court
Think of a food court in a shopping mall. There's a pizza stall, a noodle stall, a burger stall and an ice-cream stall. Each stall has its own cooks, its own kitchen, its own menu, and opens or changes recipes whenever it wants — without asking the others. But they all share one seating area, one set of trays, one entrance and the same rules about cleanliness. Customers experience **one** food court.

Micro-frontends are a food court for a website. Each team runs its own "stall" (a part of the site), builds and ships it on its own schedule, and the visitor still sees one website. The "seating area" is the shell app that holds everything together.
:::

The term was popularised by ThoughtWorks (Technology Radar, 2016) and Cam Jackson's article on martinfowler.com (2019). A good definition:

> **Micro-frontends are an architectural style where independently deliverable frontend applications are composed into a greater whole.**

The key word is **independently deliverable**. An MFE is owned by one team, built in its own pipeline, and deployed without redeploying the rest of the site.

```mermaid
flowchart TD
  U["User sees one website"] --> SH["Shell or host app: layout, routing, auth"]
  SH --> S["Search MFE: Team Discover"]
  SH --> P["Product MFE: Team Catalogue"]
  SH --> C["Cart and checkout MFE: Team Checkout"]
  SH --> A["Account MFE: Team Identity"]
  S --> API1["Search API"]
  P --> API2["Catalogue API"]
  C --> API3["Orders API"]
  A --> API4["Identity API"]
```

### MFEs are microservices for the frontend

Backend teams split monoliths into **microservices** so each team owns a service end to end. But often the frontend remained one big monolith that every team had to change — the "frontend monolith" bottleneck:

```text
Before:                              After:
  Team A ─┐                            Team A: UI A + Service A
  Team B ─┼─> one frontend monolith    Team B: UI B + Service B
  Team C ─┘       + Service A,B,C      Team C: UI C + Service C
```

With MFEs, a team can own a **vertical slice** of the product: from database to UI. They can ship a feature without coordinating a release with five other teams.

## Why Teams Adopt Micro-Frontends

:::eli10 Why the food court works
If the noodle stall wants to try a new recipe, it doesn't need the pizza stall's permission. If the burger stall's grill breaks, people can still buy pizza. If the mall wants to replace the old ice-cream stall with a new frozen-yoghurt one, it can swap just that stall without closing the whole mall.
:::

### 1. Independent teams

Each team owns a business area (cart, search, account) end to end. Fewer meetings, fewer merge conflicts, clearer ownership. This is the **main** reason — MFEs are mostly an **organisational** solution.

### 2. Independent deployments

Each MFE ships on its own schedule. A bug fix in the cart deploys in 15 minutes without waiting for the weekly release train or for other teams' code to be ready. A failed deploy rolls back just one MFE.

### 3. Technology freedom (with limits)

Teams can upgrade dependencies on their own timeline — or in rare cases use a different framework. Realistically, most organisations standardise on one framework (say React) and use the freedom to **upgrade incrementally**: one MFE moves to React 19 while others are still on 18 (with care — see shared dependencies in Chapter 9).

### 4. Incremental migration

The most common real-world use: **replacing a legacy frontend piece by piece**. A 10-year-old AngularJS or jQuery app can't be rewritten in one go. With MFEs, new React pages are added beside the old app, and legacy pages are retired one at a time (the strangler fig pattern, Chapter 11).

### 5. Smaller, focused codebases

Each MFE is smaller — faster builds, faster tests, easier onboarding for that team.

:::concept It's about scaling the organisation
Remember Conway's law (Chapter 1). If you have 3 teams, a well-structured monolith (or modular monorepo) gives you most of the benefits with fewer costs. MFEs start paying off when **coordination** between many teams becomes the main bottleneck — when people wait on each other's releases, reviews and merge queues more than they wait on code.
:::

## When NOT to Use Micro-Frontends

:::eli10 Don't build a food court for a lemonade stand
If you're one kid selling lemonade, building a food court with four separate kitchens would be silly. You'd spend all day cleaning kitchens instead of selling lemonade.
:::

Micro-frontends are a heavy tool. Don't use them when:

- **The team is small** (one or two teams, under ~15–20 frontend engineers). Coordination is cheap; MFE overhead is not.
- **The product is young.** Domain boundaries aren't clear yet. Splitting too early creates the wrong boundaries, and moving them later is painful.
- **Performance is critical and budgets are tight** (e.g. a content site where every KB matters). MFEs tend to add JavaScript, requests and runtime overhead.
- **The UI is highly interconnected.** If every screen needs data and state from every area (a spreadsheet, a design tool), there are no clean seams to cut along.
- **You don't have the platform maturity.** MFEs need solid CI/CD, observability, a design system and someone owning the shell. Without those, you get chaos.
- **The real problem is code quality.** If the monolith is messy, MFEs give you several messy apps plus integration problems. Fix structure first (Chapter 2).

:::warning The "distributed monolith"
The worst outcome: MFEs that must still be deployed together because they share mutable state, import each other's internals, or rely on exact versions of each other. You pay all the costs of distribution and get none of the independence. The test: **can each MFE be deployed alone, on any day, without telling other teams?** If not, it's a distributed monolith.
:::

## The Costs of Micro-Frontends

Every benefit comes with a price. List them honestly before deciding.

| Cost | What happens | Mitigation |
|---|---|---|
| Duplication | Each MFE bundles its own copies of libraries | Shared dependencies via Module Federation; agreed versions |
| Payload and performance | More JS, more requests, slower first load | Performance budgets per MFE, shared runtime, lazy loading |
| UX consistency | Buttons, spacing and behaviour drift between teams | Shared design system package, visual review |
| Operational complexity | Many pipelines, deploys, environments, URLs | Platform team, templates, manifests |
| Integration testing | Bugs appear only when MFEs run together | Contract tests, E2E smoke tests on the composed app |
| Cross-cutting concerns | Auth, analytics, i18n, error tracking must work everywhere | Shell provides them; shared SDK |
| Version skew | Remote A expects shared lib v2, host provides v1 | Semver discipline, shared singletons, version checks |
| Debugging | Errors cross app boundaries; source maps per MFE | Per-MFE tagging in logs and error tracking |
| Cognitive load | New engineers must understand composition, not just React | Docs, a reference MFE template |

:::concept Performance cost, concretely
Suppose a monolith ships React once (≈ 60 KB gzipped for react + react-dom). With four MFEs that each bundle React, users download it four times — 240 KB — and four React roots run on one page. Module Federation's shared singletons solve the duplication, but only if versions are compatible. Even then, each MFE adds its own runtime, chunk requests and initialisation. Budget for it, and measure Core Web Vitals per route.
:::

## Vertical vs Horizontal Splits

:::eli10 Slicing a cake two ways
You can cut a cake into slices from top to bottom (vertical) — each person gets a full slice with every layer. Or you can split it in layers (horizontal) — one person gets the frosting, another the sponge. Vertical is simpler to share. Horizontal means everyone has to work together to make one slice.
:::

### Vertical split (page-level, route-based)

Each MFE owns **whole pages** or route groups. Only one MFE is active on a page at a time (plus the shell's header/footer).

```text
/search/*     → Search MFE
/product/*    → Product MFE
/checkout/*   → Checkout MFE
/account/*    → Account MFE
```

```mermaid
flowchart LR
  R["URL router in shell"] -->|"/search"| S["Search MFE"]
  R -->|"/product"| P["Product MFE"]
  R -->|"/checkout"| C["Checkout MFE"]
  R -->|"/account"| A["Account MFE"]
```

**Pros:** simplest model; clear ownership; little communication between MFEs; easy to reason about performance per page; can even be separate apps linked by URLs.

**Cons:** shared elements (header, mini-cart) need a home; moving between MFEs may load new code.

### Horizontal split (fragment-level, composition on one page)

Several MFEs render **on the same page** at the same time: the product page shows the product (Team Catalogue), the "Add to cart" button and mini-cart (Team Checkout), and recommendations (Team Discover).

```mermaid
flowchart TD
  PAGE["Product page"] --> H["Header: shell team"]
  PAGE --> PD["Product details: Catalogue team"]
  PAGE --> BUY["Buy box and mini-cart: Checkout team"]
  PAGE --> REC["Recommendations: Discover team"]
```

**Pros:** each team owns its domain everywhere it appears; very flexible.

**Cons:** much more communication (when you add to cart, the mini-cart must update); layout and loading coordination; more risk of visual inconsistency; harder performance tuning (several teams' JS on one page).

:::tip Start vertical, go horizontal only where needed
Most successful MFE architectures are **mostly vertical** with a few well-defined horizontal fragments (header, mini-cart, recommendations widget). Fragments should have small, stable contracts: a few props in, a few events out.
:::

## Domain-Driven Boundaries

:::eli10 Drawing borders on a map
Countries are easiest to run when borders follow natural things like rivers and mountains, and when people on each side speak the same language. If you draw a border through the middle of a village, the villagers are always crossing it. Good MFE borders follow natural lines in the business, so teams rarely need to cross them.
:::

Where should one MFE end and another begin? **Domain-Driven Design (DDD)** gives a good answer: split along **bounded contexts** — areas of the business with their own language, rules and data.

Signs of a good boundary:

- The area has its **own vocabulary**. In "Catalogue", a product has variants and specs. In "Checkout", a product is a line item with a price and quantity. Same word, different meaning — a natural seam.
- It maps to a **backend service** or group of services owned by the same team.
- Most user journeys inside it don't need data from other areas.
- It changes for **business reasons** that are mostly independent of other areas.

Signs of a bad boundary:

- Two MFEs need to change together for most features.
- They share lots of state or call each other constantly.
- The split follows **technical layers** ("the forms MFE", "the tables MFE") rather than business capabilities.

```text
E-commerce bounded contexts → candidate MFEs
  Discovery   : home, search, category browse, recommendations
  Catalogue   : product details, reviews, Q&A
  Checkout    : cart, checkout, payment, order confirmation
  Identity    : sign-in, registration, account, addresses
  Support     : help centre, returns, chat
```

:::warning Don't split by technical layer
"The header MFE, the forms MFE, the tables MFE" is a horizontal technical split. Every feature then needs changes in several MFEs owned by different teams — the opposite of independence. Shared technical pieces belong in a **design system package** (a library), not in an MFE.
:::

## Team Topology

:::eli10 Who runs which stall
In the food court, each stall has its own cooks (stream-aligned teams). The mall management (platform team) keeps the lights on, cleans the seating area and sets the rules. A health inspector (enabling team) visits stalls to help them improve, then moves on.
:::

The book *Team Topologies* (Skelton and Pais) describes four team types that map well onto MFE organisations:

| Team type | In an MFE world | Owns |
|---|---|---|
| Stream-aligned | Feature teams | One or more MFEs + their backend services |
| Platform | Frontend platform team | Shell app, build templates, deploy pipeline, shared SDK |
| Complicated-subsystem | Specialist team | Design system, payments widget, video player |
| Enabling | Coaches | Help teams adopt practices (a11y, perf), then step back |

```mermaid
flowchart TD
  PT["Platform team: shell, pipelines, SDK"] --> T1["Team Discover"]
  PT --> T2["Team Catalogue"]
  PT --> T3["Team Checkout"]
  DS["Design system team"] --> T1
  DS --> T2
  DS --> T3
```

:::concept The shell is a product, not a dumping ground
The shell (host/container) should be **thin**: layout, top-level routing, auth bootstrapping, loading MFEs, error isolation, and cross-cutting services (analytics, feature flags, i18n). When feature logic creeps into the shell, the shell team becomes the new bottleneck — recreating the monolith problem in a new place. Give the shell an owner, a roadmap and a strict scope.
:::

## Composition Models at a Glance

Chapter 8 covers integration techniques in detail. Here's the map:

| Where composition happens | Techniques | Typical use |
|---|---|---|
| Build time | npm packages | Shared libraries (not true MFEs) |
| Server / edge | SSI, ESI, edge workers, server fragments | SEO-heavy content sites |
| Client (runtime) | Module Federation, single-spa, Web Components, iframes | App-like products, dashboards |

```mermaid
flowchart LR
  BT["Build-time: npm packages"] --> COUPLED["One deploy, tight coupling"]
  SS["Server or edge composition"] --> HTML["HTML assembled before browser"]
  CS["Client-side composition"] --> RT["JS loaded and mounted at runtime"]
```

## The Decision Checklist

:::eli10 Answer these before you build the food court
Do you have lots of different cooks who keep bumping into each other? Do they each want to open at different times? Can you afford separate kitchens? If most answers are "no", a well-organised single kitchen is better.
:::

Score each question. Lots of "yes" answers suggest MFEs may be worth it; mostly "no" suggests a modular monolith.

| # | Question | Yes points toward MFEs |
|---|---|---|
| 1 | Do we have 4+ frontend teams working on one product? | Team scale |
| 2 | Are teams blocked by shared releases, merge queues or code freezes? | Coordination pain |
| 3 | Do teams need to deploy at different cadences? | Independent delivery |
| 4 | Are there clear domain boundaries (bounded contexts) in the product? | Clean seams |
| 5 | Are we migrating a legacy frontend incrementally? | Strangler fig |
| 6 | Do we have (or can we fund) a platform team for the shell and pipelines? | Operational readiness |
| 7 | Do we have a shared design system to keep UX consistent? | Consistency |
| 8 | Can we accept some performance overhead and manage budgets? | Cost tolerance |
| 9 | Do we have mature CI/CD, monitoring and E2E testing? | Operational readiness |
| 10 | Would a modular monolith with enforced boundaries NOT solve the problem? | Alternatives considered |

:::tip Try the cheaper option first
Before MFEs, try: a **modular monolith** with feature packages in a monorepo (Chapter 6), enforced boundaries (Chapter 2), CODEOWNERS, and a faster CI with affected builds. Many teams find this solves 80% of the pain. If deploy coupling is still the bottleneck, you can later extract the most independent area into an MFE — the module boundaries you built make it easy.
:::

### Alternatives on a spectrum

```text
Less independence, less cost  ------------->  More independence, more cost

1. Monolith           one folder, one deploy
2. Modular monolith   enforced boundaries, still one deploy
3. Build-time         npm packages, container redeploys
   composition
4. Separate apps      monorepo, each route group deployed alone,
   linked by URL      joined by links and a reverse proxy
5. Runtime MFEs       Module Federation, single-spa
```

"Separately deployed apps linked by URL" deserves special mention: `/account` is one Next.js app and `/shop` is another, behind one domain with a reverse proxy (Next.js **multi-zones** does exactly this). It's the simplest kind of vertical MFE: no runtime integration at all, just links and a shared design system.

## Practice

:::question Q1. Define micro-frontends in one sentence and name the most important word in the definition.
**Answer:** Micro-frontends are an architectural style where independently deliverable frontend applications are composed into a greater whole. The key word is **independently** — each part is built, tested and deployed on its own by the team that owns it.
:::

:::question Q2. What is the main reason organisations adopt MFEs — technical or organisational?
**Answer:** Mainly organisational: letting many teams work and deploy independently without coordinating releases. Technical benefits (smaller codebases, incremental upgrades, legacy migration) are real but secondary. With few teams, a modular monolith usually gives most benefits at lower cost.
:::

:::question Q3. What is a "distributed monolith" in frontend terms, and how do you test for it?
**Answer:** A set of MFEs that are split into separate apps but still must be deployed together — because they share mutable state, import each other's internals, or depend on exact versions of each other. Test: can every MFE be deployed on its own, any day, without telling other teams? If not, it's a distributed monolith with all the costs and none of the benefits.
:::

:::question Q4. Compare vertical and horizontal splits.
**Answer:** Vertical: each MFE owns whole pages/routes; one MFE is active at a time; simple ownership and little communication. Horizontal: several MFEs render fragments on the same page; flexible, but needs more communication, coordination of layout and loading, and has higher risk of inconsistency and performance issues. Most systems are mostly vertical with a few horizontal fragments.
:::

:::question Q5. Why is "the forms MFE" or "the tables MFE" a bad boundary?
**Answer:** It's a technical-layer split. Every business feature needs forms and tables, so every feature would require changes in multiple MFEs owned by different teams — maximum coordination. Shared technical building blocks belong in a design-system library; MFEs should follow business capabilities (bounded contexts).
:::

:::question Q6. List five costs of micro-frontends.
**Answer:** Any five: duplicated dependencies and larger payloads; slower first load and more requests; UX inconsistency; more pipelines and operational complexity; harder integration testing; cross-cutting concerns (auth, analytics, i18n) needing a shared solution; version skew of shared libraries; harder debugging across boundaries; higher cognitive load for engineers.
:::

:::question Q7. What should the shell (host) own, and what should it never own?
**Answer:** It should own layout, top-level routing, auth bootstrapping, loading and error-isolating MFEs, and cross-cutting services like analytics, flags and i18n. It should never own feature or business logic — that turns the shell team into the new bottleneck and recreates the monolith.
:::

:::question Q8. A startup with 8 frontend engineers wants MFEs "to be ready for scale". What do you advise?
**Answer:** Don't adopt MFEs yet. With one or two teams, coordination is cheap and MFEs add duplication, performance cost and operational overhead, and domain boundaries are still changing. Build a modular monolith in a monorepo with enforced feature boundaries and public APIs. That keeps the option open: well-bounded modules can be extracted into MFEs later if team growth makes deploy coupling a real bottleneck.
:::

:::exercise Draw MFE boundaries for a travel site
A travel website has: flight search, hotel search, trip itineraries, booking and payment, user profile and loyalty points, help centre, and a header showing the user's points. Propose MFEs, their routes, owning teams, and which fragments (if any) are horizontal.

**Solution**

```text
MFE              Routes                     Team          Notes
Search           /, /flights/*, /hotels/*   Discovery     Flights + hotels share
                                                          search UX and APIs
Trips            /trips/*                   Trips         Itineraries, changes
Booking          /book/*                    Booking       Checkout + payment;
                                                          high compliance needs
Account          /account/*                 Identity      Profile, loyalty
Help             /help/*                    Support       Mostly content: could
                                                          be SSG, separate app
Shell            layout, auth, routing      Platform      Header, footer

Horizontal fragments:
- Loyalty points badge in the header → owned by Identity, exposed as a small
  component the shell renders; contract: no props, reads the session,
  emits "points:click".
```

Why it works: boundaries follow business capabilities with their own data and language; most pages are vertical; the single horizontal fragment has a tiny contract and a clear owner. Payment is isolated so its compliance-heavy release process doesn't slow other teams.
:::

:::exercise Score a real situation
A bank has 6 frontend teams on one React SPA. Releases are every 2 weeks and need sign-off from all teams; a bug in one area often blocks everybody's release. They have a design system and good CI, but no platform team. Score the checklist and recommend a plan.

**Solution**

```text
1 Four+ teams?                     yes (6)
2 Blocked by shared releases?      yes (bi-weekly train, cross-team sign-off)
3 Different cadences needed?       likely yes
4 Clear domain boundaries?         probably: accounts, payments, cards, loans
5 Legacy migration?                no
6 Platform team?                   NO  ← gap
7 Design system?                   yes
8 Accept perf overhead?            usually ok for a logged-in app
9 Mature CI/CD and monitoring?     yes
10 Tried a modular monolith?       unknown
```

Recommendation: the pain (release coupling across 6 teams) is the classic MFE trigger, but first (a) form a small platform team to own the shell and pipelines, (b) enforce module boundaries inside the SPA and introduce feature flags so unfinished work doesn't block releases — that may relieve the release train quickly. Then extract one well-bounded, frequently changing domain (e.g. cards) as a vertical MFE with Module Federation, measure deploy frequency and performance, and continue only if the results justify it.

Why it works: it addresses the real bottleneck, fills the missing capability before scaling out, and de-risks the move with a single pilot plus metrics.
:::

:::exercise Write the MFE contract for a fragment
The Checkout team exposes a mini-cart fragment that the shell and the Product MFE render. Write a TypeScript contract (props in, events out) that keeps it loosely coupled.

**Solution**

```ts
// packages/contracts/src/mini-cart.ts — published, semver-versioned
export interface MiniCartProps {
  /** ISO 4217 code chosen by the host, e.g. "EUR" */
  currency: string;
  /** BCP 47 locale from the host, e.g. "de-DE" */
  locale: string;
  /** Called when the user clicks "View cart"; host decides navigation */
  onViewCart?: () => void;
}

/** Events the fragment emits on window, for any listener */
export interface MiniCartEvents {
  "cart:item-added": { sku: string; quantity: number };
  "cart:count-changed": { count: number };
}

/** Events the fragment listens for */
export interface MiniCartCommands {
  "cart:add-item": { sku: string; quantity: number };
}

export const MINI_CART_CONTRACT_VERSION = "1.2.0";
```

Why it works: the host passes only environment-level data (currency, locale) and a navigation callback, so the fragment doesn't know about routes; other MFEs talk to the cart via typed events instead of importing its code; the contract is versioned separately so breaking changes are visible. Chapter 10 shows how to implement the typed event bus.
:::

:::remember
- Micro-frontends are independently deliverable frontend apps composed into one product — the food court with one seating area.
- The main driver is organisational: many teams shipping independently; migration of legacy frontends is the other big use case.
- Don't use MFEs for small teams, young products, tight performance budgets, highly interconnected UIs or immature platforms.
- Costs are real: duplication, payload, inconsistency, operations, testing, version skew and debugging.
- Avoid the distributed monolith: every MFE must be deployable alone, any day.
- Prefer vertical (route-level) splits; add horizontal fragments sparingly with tiny, versioned contracts.
- Draw boundaries along business bounded contexts, never along technical layers.
- Organise teams with team topologies: stream-aligned feature teams, a platform team for a thin shell, a design system team.
- Try a modular monolith first; extract an MFE when deploy coupling is the proven bottleneck.
:::
