# What React Is and Why It Exists

:::goals
- Understand the real problem React solves: keeping the screen in sync with changing data
- Compare imperative (step-by-step DOM code) and declarative (describe-the-result) UI code
- See the same counter built in vanilla JavaScript and in React, side by side
- Learn the "component" idea that every React app is built on
- Know the difference between a SPA and an MPA, and a library and a framework
- Get a map of the React ecosystem: routing, state, data fetching, frameworks
- Understand where React sits between your code and the browser
:::

## The Problem: Keeping the Screen in Sync

:::eli10 The scoreboard keeper
Imagine you keep score at a football match using a big wall scoreboard. Every time
something happens, you climb a ladder, find the right tile, and swap the number by hand.
If you forget one tile, the scoreboard is wrong. Now imagine a magic scoreboard: you just
shout "Home 2, Away 1!" and it fixes every tile by itself. React is that magic scoreboard.
You say what the screen *should* show, and React does the climbing.
:::

Every web page is made of a tree of objects called the **DOM** (Document Object Model).
When you write `<h1>Hello</h1>` in HTML, the browser builds an `h1` object in memory and
paints it on the screen. JavaScript can change these objects: add new ones, remove old
ones, change their text. That is how pages become interactive.

The hard part is not *changing* the DOM. The hard part is **remembering what to change**
when your data changes. Think about a shopping cart:

- The cart icon in the header shows the item count.
- The cart page lists every item.
- The checkout button is disabled when the cart is empty.
- A "free shipping" banner appears when the total is over 50.

When the user adds one item, four different parts of the page must update. With plain
DOM code, *you* must remember all four. Add a fifth feature next month and you must
remember five. Forget one, and the screen lies to the user. This is called a
**synchronisation bug**, and it was the most common bug in large web apps before
libraries like React.

```text
   Data changes                 You must update by hand
  ┌─────────────┐      ┌──────────────────────────────────────┐
  │ cart.items  │ ───► │ header badge, cart list, checkout     │
  │ gets +1     │      │ button, shipping banner, page title...│
  └─────────────┘      └──────────────────────────────────────┘
                         miss one = screen shows wrong data
```

React's big idea: **UI is a function of state**.

```text
   UI = f(state)
```

You write a function that takes your data (state) and returns what the screen should
look like. When the data changes, React calls your function again and updates only the
parts of the real DOM that are different. You never write "find this element and change
its text" again.

:::concept Why "UI = f(state)" is so powerful
If the UI is always computed from state, then the screen can never drift out of sync
with the data. There is only one source of truth (the state), and one direction of flow
(state → UI). Bugs become easier to find: if the screen is wrong, either the state is
wrong or the function is wrong. You never have to ask "which event handler forgot to
update the badge?"
:::

## Imperative vs Declarative

:::eli10 Giving directions vs giving an address
**Imperative** is giving a taxi driver every turn: "left, straight 200 m, right at the
bakery, stop." **Declarative** is giving the address: "Take me to 12 Park Street." The
driver (React) figures out the turns. If the road changes, the address still works.
:::

- **Imperative code** describes *how* to do something, step by step.
- **Declarative code** describes *what* the result should be.

Plain DOM code is imperative. React code is declarative. Let us see the difference with
the classic example: a counter with a button.

### The counter in vanilla JavaScript

```html
<!-- index.html -->
<div id="app">
  <p id="label">You clicked 0 times</p>
  <button id="btn">Click me</button>
  <p id="warning" hidden>That is a lot of clicks!</p>
</div>
<script src="counter.js"></script>
```

```js
// counter.js — imperative: we manage every DOM change ourselves
let count = 0;

const label = document.getElementById("label");
const button = document.getElementById("btn");
const warning = document.getElementById("warning");

button.addEventListener("click", () => {
  count = count + 1;                                  // 1. update data
  label.textContent = `You clicked ${count} times`;   // 2. update text
  if (count >= 10) {                                  // 3. show/hide warning
    warning.hidden = false;
  } else {
    warning.hidden = true;
  }
});
```

Notice the three jobs we do by hand: change the data, find each element, and change it.
Every new feature adds more "find and change" lines.

### The same counter in React

```jsx
// Counter.jsx — declarative: we describe the screen for any count
import { useState } from "react";

export default function Counter() {
  const [count, setCount] = useState(0);

  return (
    <div>
      <p>You clicked {count} times</p>
      <button onClick={() => setCount(count + 1)}>Click me</button>
      {count >= 10 && <p>That is a lot of clicks!</p>}
    </div>
  );
}
```

There is no `getElementById`, no `textContent`, no `hidden = true`. We only say:
"For this count, the screen looks like this." When `setCount` runs, React calls
`Counter` again, gets the new description, compares it with the old one, and changes
only what differs (here, the text inside `<p>` and maybe the warning).

| Question                         | Vanilla JS (imperative)       | React (declarative)          |
|----------------------------------|-------------------------------|------------------------------|
| Who updates the DOM?             | You, line by line             | React                        |
| Where is the UI described?       | Split: HTML + JS mutations    | One place: the component     |
| Adding a new derived element     | New find-and-change code      | One more line of JSX         |
| Risk of screen and data drifting | High                          | Very low                     |
| Performance tuning               | Manual                        | Automatic diffing + tools    |

:::warning Declarative does not mean "no imperative code ever"
Sometimes you still need direct DOM access: focusing an input, measuring an element,
playing a video, or using a non-React library like a map widget. React gives you
**refs** and **effects** for those cases (covered in Volume 2). The rule is: be
declarative by default, imperative only at the edges.
:::

## The Component Idea

:::eli10 LEGO bricks
A LEGO castle is built from small bricks. Some bricks are plain, some are special
(windows, doors). You can build a tower once and copy it four times. React apps are
built the same way: small pieces called **components** that snap together into bigger
pieces, until the whole app is one big component.
:::

A **component** is a reusable piece of UI. In modern React a component is just a
JavaScript function that returns JSX (the HTML-like syntax you saw above).

```jsx
function Avatar() {
  return <img src="/me.png" alt="My profile" width={48} />;
}

function UserCard() {
  return (
    <div className="card">
      <Avatar />
      <h2>Asha Patel</h2>
      <p>Frontend Engineer</p>
    </div>
  );
}

export default function App() {
  return (
    <main>
      <UserCard />
      <UserCard />
    </main>
  );
}
```

Components can be **nested** (a `UserCard` contains an `Avatar`) and **reused** (two
`UserCard`s). A page becomes a tree of components:

```mermaid
flowchart TD
  A["App"] --> B["Header"]
  A --> C["ProductList"]
  A --> D["Footer"]
  B --> E["Logo"]
  B --> F["CartBadge"]
  C --> G["ProductCard"]
  C --> H["ProductCard"]
  G --> I["AddToCartButton"]
```

Each component owns one job. `CartBadge` only knows how to show a number. `ProductCard`
only knows how to show one product. This separation makes code easier to read, test and
reuse, and lets different team members work on different parts at the same time.

:::concept Components are about cohesion, not file types
Old web development split code by *technology*: all HTML in one file, all CSS in
another, all JS in a third. React splits code by *concern*: everything about the
`ProductCard` (its markup, logic and often its styles) lives together. This is called
**colocation**. It is easier to change a feature when all its pieces sit in one place.
:::

## Where React Came From

:::note A short history
React was created at Facebook by Jordan Walke and open-sourced in 2013. Facebook's
newsfeed and chat had exactly the synchronisation bugs described above (the famous
"phantom unread message count"). React 16 (2017) introduced the **Fiber** engine.
React 16.8 (2019) introduced **Hooks**, which made function components the standard.
React 18 (2022) added concurrent rendering and automatic batching. React 19 (2024) added
Actions, `use`, form actions and Server Components as stable features. React 19.2 (2025)
added `<Activity>`, `useEffectEvent` and better performance tracks in DevTools.
:::

## SPA vs MPA

:::eli10 One house with sliding walls vs many houses
A **multi-page app** is like walking from house to house: every time you go to a new
page, you leave one house and enter a completely new one (the browser loads a whole new
HTML file). A **single-page app** is one big house with magic sliding walls: you stay
in the same house, and the walls rearrange to show a new room. It feels faster because
you never leave.
:::

- **MPA (Multi-Page Application):** every navigation asks the server for a new HTML
  page. The browser throws away the old page and loads the new one. Classic examples:
  traditional PHP sites, server-rendered Rails or Django apps.
- **SPA (Single-Page Application):** the server sends one HTML file once. After that,
  JavaScript swaps the content when the URL changes. The page never fully reloads.

```mermaid
flowchart LR
  A1["MPA: click link"] --> A2["Server sends new HTML"]
  A2 --> A3["Full page reload"]
  B1["SPA: click link"] --> B2["JS updates URL"]
  B2 --> B3["React swaps components"]
```

| Topic                  | MPA                              | SPA                                    |
|------------------------|----------------------------------|----------------------------------------|
| First load             | Fast, small HTML per page        | Slower, downloads the JS app first     |
| Next navigations       | Full reload each time            | Instant, no reload                     |
| SEO                    | Easy, HTML is ready              | Harder unless pre-rendered or SSR      |
| State between pages    | Lost on reload                   | Kept in memory                         |
| Server work            | Renders every page               | Mostly serves JSON APIs                |

:::concept The modern answer is "both"
Frameworks like Next.js and React Router (framework mode) render the first page on the
server (fast first load, good SEO), then "hydrate" it into an SPA in the browser (instant
navigations). This is called **SSR + hydration**. React Server Components go further:
some components run only on the server and send no JavaScript to the browser at all.
Volume 3 covers this in depth.
:::

## Library vs Framework

:::eli10 A toolbox vs a ready-made kitchen
A **library** is a toolbox. You decide what to build and pick the tools you need. A
**framework** is a fully fitted kitchen. The cupboards, oven and sink are already in
place; you cook inside its layout. React is the toolbox. Next.js is a kitchen built
around that toolbox.
:::

The classic rule is **"who calls whom"**:

- With a **library**, *your code* calls the library when it needs it.
- With a **framework**, *the framework* calls your code at the right moments
  (this is called **inversion of control**).

React calls itself "the library for web and native user interfaces." It handles one job
very well: turning state into UI. It does **not** decide your routing, data fetching,
folder structure, build tool or server. You pick those.

| Concern          | React (library) gives you | You choose (or a framework chooses) |
|------------------|---------------------------|-------------------------------------|
| UI rendering     | Yes                       | -                                   |
| Component state  | Yes (`useState`, etc.)    | -                                   |
| Routing          | No                        | React Router, TanStack Router       |
| Global state     | Context only              | Redux Toolkit, Zustand, Jotai       |
| Data fetching    | `use`, Suspense primitives| TanStack Query, RTK Query, SWR      |
| Build tool       | No                        | Vite, Rsbuild, Next.js (Turbopack)  |
| Server rendering | APIs only                 | Next.js, React Router framework     |

:::note Is React "really" just a library?
In practice the line is blurry. Even plain React calls your component functions (that
is inversion of control), and React 19 includes Server Components and Actions that need
a framework or bundler to work. It is fair to say: React is a UI library that is
designed to be the foundation of frameworks.
:::

## The React Ecosystem Map

:::eli10 React is the engine, the ecosystem is the rest of the car
An engine alone cannot take you to school. You also need wheels, seats and a steering
wheel. React is the engine. The ecosystem gives you the rest: a steering wheel
(routing), a boot to store luggage (state management), a fuel line (data fetching).
:::

```mermaid
flowchart TD
  R["React core"] --> RT["Routing"]
  R --> ST["State management"]
  R --> DF["Data fetching"]
  R --> FW["Frameworks"]
  R --> UI["Styling and UI kits"]
  RT --> RT1["React Router 7, TanStack Router"]
  ST --> ST1["Redux Toolkit, Zustand, Jotai, Context"]
  DF --> DF1["TanStack Query, RTK Query, SWR"]
  FW --> FW1["Next.js, React Router framework, Expo"]
  UI --> UI1["Tailwind, CSS Modules, MUI, shadcn/ui"]
```

| Area            | Popular choices (2025-2026)                     | Covered in    |
|-----------------|-------------------------------------------------|---------------|
| Build tool      | Vite, Rsbuild, Turbopack (inside Next.js)       | This volume   |
| Routing         | React Router 7, TanStack Router                 | This volume   |
| Local state     | `useState`, `useReducer`                        | Volume 2      |
| Shared state    | Context, Redux Toolkit, Zustand, Jotai          | Volumes 2, 4  |
| Server data     | TanStack Query 5, RTK Query                     | Volumes 3, 4  |
| Frameworks      | Next.js App Router, React Router framework mode | Volume 3      |
| Forms           | React 19 Actions, React Hook Form, Zod          | Volume 2      |
| Styling         | Tailwind CSS, CSS Modules, styled-components    | This volume   |
| Testing         | Vitest, React Testing Library, Playwright       | Volume 3      |
| Mobile          | React Native, Expo                              | -             |
| Architecture    | Feature folders, micro-frontends, monorepos     | Volume 5      |

:::tip Learn the core first, then the ecosystem
Many beginners jump straight into Next.js or Redux and get confused about which part
is "React" and which part is the tool. Learn components, props, state, effects and
rendering first. Every tool in the ecosystem is built on these ideas, so learning them
becomes much easier later.
:::

## How React Fits in the Browser

:::eli10 The translator
Your browser only understands HTML, CSS and plain JavaScript. React is like a translator
standing between you and the browser. You speak "components" to React, and React
speaks "DOM" to the browser.
:::

React is split into two main packages:

- **`react`** — the core. Knows about components, state, hooks and elements. Has no idea
  what a browser is.
- **`react-dom`** — the **renderer** for the web. Takes React's description and creates
  or updates real DOM nodes. (Other renderers exist: React Native for mobile, React
  Three Fiber for 3D, Ink for terminal apps.)

```mermaid
flowchart LR
  A["Your components"] -->|"return JSX"| B["react: builds element tree"]
  B -->|"reconciliation"| C["react-dom: renderer"]
  C -->|"minimal DOM changes"| D["Browser DOM"]
  D -->|"paint"| E["Pixels on screen"]
  E -->|"user clicks"| F["Event handler"]
  F -->|"setState"| A
```

A full loop looks like this:

1. The browser loads `index.html`, which has an empty `<div id="root"></div>` and a
   `<script>` that loads your bundled JavaScript.
2. Your code calls `createRoot(rootDiv).render(<App />)`.
3. React calls `App()`, which returns JSX. JSX becomes plain JavaScript objects called
   **React elements**.
4. `react-dom` turns those elements into real DOM nodes and inserts them into the root.
5. The user clicks. Your handler calls a state setter like `setCount`.
6. React calls the component again, compares the new elements with the old ones
   (**reconciliation**) and asks `react-dom` to apply only the differences.

```jsx
// main.jsx — the bridge between React and the page
import { createRoot } from "react-dom/client";
import App from "./App.jsx";

const rootElement = document.getElementById("root");
createRoot(rootElement).render(<App />);
```

:::concept Is the virtual DOM "faster than the DOM"?
A common myth says React is fast because "the virtual DOM is faster than the real DOM."
That is not quite right. Writing perfect hand-tuned DOM code is always at least as fast
as React, because React must also do its own work. React's real win is that it gives you
**good enough performance by default** while letting you write simple declarative code.
It batches updates, skips unchanged DOM nodes and lets you optimise when needed. The
"virtual DOM" is simply React's lightweight in-memory description of the UI (the
element tree), used to work out the minimal set of real DOM changes. Chapter 10 explains
this in detail.
:::

:::warning React is not the whole page
React only controls what is inside the root element you give it. You can mount React on
part of an existing page (for example, one widget inside a server-rendered site). It is
also possible to have several React roots on one page. Do not touch DOM nodes that
React manages with outside code, or React and your code will fight over them.
:::

## Why Teams Choose React

- **Huge ecosystem and community.** Almost every UI problem has a well-tested library.
- **Component model.** Reusable, testable pieces; design systems map naturally to it.
- **Learn once, write anywhere.** Same ideas for web (React DOM), mobile (React Native),
  desktop and more.
- **Stable, backwards-compatible evolution.** Meta runs React on huge products, so
  breaking changes are rare and come with codemods.
- **Hiring.** React is the most widely used UI library, so teams can find developers.

Trade-offs to be honest about:

- React is only the view layer, so you must choose and maintain many other tools.
- JSX and the "re-run the whole function" model feel strange at first.
- Bundle size is larger than tiny libraries like Preact or Svelte output.
- Performance problems (too many re-renders) are possible if you ignore how rendering
  works. The **React Compiler** (stable in 2025) now removes much of the manual
  memoisation work.

## Practice

:::question Q1. What problem does React mainly solve?
**Answer:** Keeping the UI in sync with changing data. Without React you must manually
find and update every DOM node affected by a data change. React lets you describe the UI
for any state (`UI = f(state)`) and updates the DOM for you, so the screen and the data
cannot drift apart.
:::

:::question Q2. Explain imperative vs declarative with a UI example.
**Answer:** Imperative code says *how*: "find the label, set its text to 5, un-hide the
warning." Declarative code says *what*: "the label shows `count`, and the warning is
visible when `count >= 10`." React components are declarative; React works out the
imperative DOM steps itself.
:::

:::question Q3. What is the difference between the react and react-dom packages?
**Answer:** `react` holds the core: components, elements, hooks, and reconciliation
logic that is platform-independent. `react-dom` is the renderer for browsers: it creates
and updates real DOM nodes and handles events. React Native is another renderer that
uses the same `react` package but draws native mobile views instead.
:::

:::question Q4. Is React a library or a framework? Defend your answer.
**Answer:** React describes itself as a library because it focuses on one job (rendering
UI from state) and leaves routing, data fetching, build tools and server rendering to
other tools. However, it does call your code (inversion of control), and modern
features such as Server Components need a framework or bundler integration. A good answer
is: "a UI library designed to be the base of frameworks like Next.js."
:::

:::question Q5. What are the trade-offs between an SPA and an MPA?
**Answer:** An SPA gives instant navigations and keeps state in memory, but has a slower
first load (it must download the JS app) and needs extra work for SEO. An MPA has a fast
first paint and simple SEO, but every navigation reloads the page and loses in-memory
state. Modern frameworks combine both with server rendering plus hydration.
:::

:::question Q6. Is the virtual DOM faster than the real DOM?
**Answer:** Not by itself. Perfectly written manual DOM code can be faster. The virtual
DOM is a cheap in-memory description that lets React compute the minimum real DOM
changes automatically. The benefit is good performance by default with simple,
declarative code, not raw speed.
:::

:::question Q7. What does "UI = f(state)" mean in practice?
**Answer:** Your component is a function that receives data (props and state) and
returns a description of the UI. If you call it with the same data, you get the same UI.
To change the screen, you change the state, and React re-runs the function. You never
edit the screen directly.
:::

:::exercise Rewrite an imperative toggle declaratively
Here is imperative code for a "Show details" button. Rewrite it as a React component.

```js
let open = false;
const btn = document.getElementById("toggle");
const panel = document.getElementById("panel");
btn.addEventListener("click", () => {
  open = !open;
  panel.hidden = !open;
  btn.textContent = open ? "Hide details" : "Show details";
});
```

**Solution**

```jsx
import { useState } from "react";

export default function Details() {
  const [open, setOpen] = useState(false);

  return (
    <div>
      <button onClick={() => setOpen(!open)}>
        {open ? "Hide details" : "Show details"}
      </button>
      {open && <div>Here are the details.</div>}
    </div>
  );
}
```

Why it works: the button text and the panel are both computed from `open`. There is no
code that "remembers" to update the button; it is always derived from the state.
:::

:::exercise Draw a component tree
Break this page into components and draw the tree: a page with a top navigation bar
(logo, three links, a search box), a sidebar with categories, a grid of article cards
(each with image, title, author avatar) and a footer.

**Solution**

```text
App
├── NavBar
│   ├── Logo
│   ├── NavLinks
│   │   └── NavLink (x3)
│   └── SearchBox
├── Layout
│   ├── Sidebar
│   │   └── CategoryItem (xN)
│   └── ArticleGrid
│       └── ArticleCard (xN)
│           ├── CardImage
│           ├── CardTitle
│           └── AuthorAvatar
└── Footer
```

Why it works: each box has a single responsibility, and repeated items (`NavLink`,
`ArticleCard`, `CategoryItem`) become one reusable component rendered many times.
:::

:::exercise Cart badge in vanilla JS vs React
Write a tiny vanilla JS snippet where clicking "Add" increases a cart count shown in
**two** places (header badge and a summary line). Then write the React version and note
how many DOM update lines each needs.

**Solution**

```js
// Vanilla: two manual updates per click
let items = 0;
document.getElementById("add").addEventListener("click", () => {
  items += 1;
  document.getElementById("badge").textContent = items;
  document.getElementById("summary").textContent = `${items} items in cart`;
});
```

```jsx
// React: zero manual DOM updates
import { useState } from "react";

export default function Shop() {
  const [items, setItems] = useState(0);
  return (
    <>
      <header>Cart: <span>{items}</span></header>
      <button onClick={() => setItems(items + 1)}>Add</button>
      <p>{items} items in cart</p>
    </>
  );
}
```

Why it works: in React, both places read from the same state. Adding a third place is
one more `{items}` in JSX, not one more line in every event handler.
:::

:::remember
- React keeps the UI in sync with data: you describe the screen, React updates the DOM.
- Think "UI = f(state)": components are functions from data to UI.
- Declarative code says *what* the UI is; imperative code says *how* to change it.
- Apps are trees of small, reusable components that each do one job.
- SPAs swap content in the browser; MPAs reload pages; modern frameworks blend both.
- React is a UI library; routing, data, state and build tools come from the ecosystem.
- `react` is the core; `react-dom` is the browser renderer.
- The virtual DOM is a description used for diffing, not magic speed.
:::
