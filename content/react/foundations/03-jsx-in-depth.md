# JSX in Depth

:::goals
- Understand what JSX is and why React uses it
- See exactly what JSX compiles to with the modern `react/jsx-runtime` transform
- Learn every JSX rule: single root, closed tags, camelCase, `className`, `htmlFor`
- Embed JavaScript expressions, spread props, write inline styles and comments
- Use fragments to group elements without extra DOM nodes
- Understand JSX auto-escaping, XSS safety and the dangerous escape hatches
- Know that React elements are plain, immutable JavaScript objects
:::

## What JSX Is

:::eli10 A recipe written in pictures
Imagine a recipe card where, instead of writing "put a tomato on the bread," you draw
the sandwich. Anyone can see at a glance what it should look like. JSX is a way to
"draw" your UI inside JavaScript using tags that look like HTML. Before the browser sees
it, a tool turns the drawing back into normal JavaScript instructions.
:::

**JSX** (JavaScript XML) is a syntax extension that lets you write HTML-like markup
inside JavaScript:

```jsx
const element = <h1 className="title">Hello, world</h1>;
```

This is **not** a string and **not** HTML. Browsers cannot run it directly. A compiler
(Babel, SWC, esbuild, TypeScript, Oxc — Vite handles this for you) turns it into plain
JavaScript function calls.

Why does React use JSX instead of separate HTML templates?

- **Markup and logic live together.** Rendering logic (conditions, loops, formatting)
  is tightly connected to markup, so React keeps them in one place: the component.
- **It is just JavaScript.** No special template language to learn for loops or
  conditions: you use `map`, `if`, ternaries and variables.
- **Tooling.** Editors, type checkers and linters understand it fully: you get
  autocompletion for props and errors for typos.

:::note JSX is optional but universal
You can write React without JSX by calling `createElement` yourself, but almost nobody
does. JSX is also not React-only: Preact, Solid and others use it with different
compilers.
:::

## What JSX Compiles To

:::eli10 The translation machine
JSX is like writing a letter in your own shorthand. Before posting it, a translation
machine rewrites the shorthand into full words the browser can read. The shorthand
`<h1>` becomes the full sentence "please make an element of type h1."
:::

Since React 17, compilers use the **automatic JSX runtime**. They import helper
functions from `react/jsx-runtime` for you. You no longer need `import React from
"react"` at the top of every file.

### Input

```jsx
function Greeting({ name }) {
  return (
    <div className="box">
      <h1>Hello</h1>
      <p>Welcome, {name}!</p>
    </div>
  );
}
```

### Output (automatic runtime, production)

```js
import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";

function Greeting({ name }) {
  return _jsxs("div", {
    className: "box",
    children: [
      _jsx("h1", { children: "Hello" }),
      _jsxs("p", { children: ["Welcome, ", name, "!"] }),
    ],
  });
}
```

Things to notice:

- Each tag becomes a call: `jsx(type, props, key?)`.
- **`children` is just a prop.** Text and nested elements go into `props.children`.
- `jsxs` is used when there are several static children (an array); `jsx` for one.
  This lets React skip the "missing key" warning for children you wrote by hand.
- A lowercase tag (`"div"`) becomes a **string**; a capitalised tag (`Greeting`)
  becomes a **reference** to your function.
- In development, the compiler uses `jsxDEV` from `react/jsx-dev-runtime`, which also
  passes the file name and line number for better error messages.

```jsx
<Greeting name="Asha" />
// compiles to:
_jsx(Greeting, { name: "Asha" });

<li key={item.id}>{item.text}</li>
// compiles to (key is passed separately, not inside props):
_jsx("li", { children: item.text }, item.id);
```

### The classic runtime (legacy)

Before React 17, JSX compiled to `React.createElement`:

```js
React.createElement(
  "div",
  { className: "box" },
  React.createElement("h1", null, "Hello"),
  React.createElement("p", null, "Welcome, ", name, "!"),
);
```

That is why old code had `import React from "react"` in every file: the compiled code
referenced the `React` variable. `createElement` still exists and works, but you will
mostly see it in old code or in libraries that build elements dynamically.

:::concept Why capitalisation matters
The compiler decides based on the first letter. `<button>` → the string `"button"`
(a built-in DOM element). `<Button>` → the variable `Button` (your component). If you
name a component `button`, React tries to create an HTML element called `button` and
ignores your function. Dotted names like `<Menu.Item>` are also treated as references,
so `<motion.div>` works even though it starts lowercase.
:::

## React Elements Are Plain Objects

:::eli10 A shopping list, not the shopping
A React element is a shopping list: "one h1 with the text Hello." It is not the actual
food in your fridge. Writing the list is quick and cheap. React later reads the list
and does the real shopping (creates DOM nodes).
:::

Calling `jsx()` does not create a DOM node. It returns a small, plain JavaScript object
called a **React element**:

```jsx
const el = <h1 className="title">Hello</h1>;
console.log(el);
```

```text
{
  $$typeof: Symbol(react.transitional.element),
  type: "h1",
  key: null,
  props: { className: "title", children: "Hello" },
  _owner: null,
  _store: {}            ← development only
}
```

| Field       | Meaning                                                           |
|-------------|-------------------------------------------------------------------|
| `$$typeof`  | A Symbol marking this as a genuine React element                  |
| `type`      | A string for DOM tags, or a function/class for components         |
| `key`       | Identity among siblings (lists); `null` if none                   |
| `props`     | All attributes, plus `children`; in React 19 also `ref`           |
| `_owner`    | Internal: which component created it (for dev warnings)           |

Elements are **immutable**. Once created, you cannot change their props or children. To
show something different, you create a new element (by rendering again). In development,
React freezes `element.props` so mutation throws in strict-mode JavaScript.

```jsx
const el = <p>Hi</p>;
el.props.children = "Bye";
// → TypeError: Cannot assign to read only property 'children' (dev build)
```

:::concept Why $$typeof is a Symbol: an XSS defence
Imagine a server bug lets a user store JSON like
`{"type": "div", "props": {"dangerouslySetInnerHTML": {"__html": "<img onerror=...>"}}}`
and your code renders it as `{userData}`. If React accepted any object with `type` and
`props`, that would inject HTML. But JSON cannot contain Symbols, so the fake object
has no valid `$$typeof`, and React refuses to render it ("Objects are not valid as a
React child"). In React 19 the symbol changed from `react.element` to
`react.transitional.element`, and `element.ref` moved into `props.ref`.
:::

:::note Elements vs components vs instances
- A **component** is the function (or class) you write: `function Button() {}`.
- An **element** is the object describing what to render: `<Button />`.
- An **instance / fiber** is React's internal record for a mounted component, holding
  its state and hooks. You never create these yourself.
:::

## The Rules of JSX

:::eli10 Grammar rules
Every language has grammar. In English you start a sentence with a capital letter. JSX
also has a few grammar rules. Break one and the compiler refuses to translate your
"letter."
:::

### Rule 1: Return a single root element

A component returns one value. Two sibling tags are two values, which a function cannot
return.

```jsx
// ❌ Syntax error: Adjacent JSX elements must be wrapped in an enclosing tag
function Bad() {
  return (
    <h1>Title</h1>
    <p>Text</p>
  );
}

// ✅ Wrap in a parent element...
function GoodDiv() {
  return (
    <div>
      <h1>Title</h1>
      <p>Text</p>
    </div>
  );
}

// ✅ ...or in a Fragment (no extra DOM node)
function GoodFragment() {
  return (
    <>
      <h1>Title</h1>
      <p>Text</p>
    </>
  );
}
```

Why: `return jsx("h1") jsx("p")` is not valid JavaScript. A function returns one thing.

### Rule 2: Close every tag

HTML forgives `<br>` and `<img>`. JSX does not.

```jsx
<img src="/logo.png" alt="Logo" />   // ✅ self-closing
<br />                               // ✅
<input type="text" />                // ✅
<div></div>                          // ✅
<MyComponent />                      // ✅ components can self-close too
<img src="/logo.png">                // ❌ unclosed
```

### Rule 3: camelCase most attributes

JSX attributes become JavaScript object keys, and many DOM properties are camelCase.

| HTML                   | JSX                       | Why                                 |
|------------------------|---------------------------|-------------------------------------|
| `class`                | `className`               | `class` is a JS reserved word       |
| `for`                  | `htmlFor`                 | `for` is a JS reserved word         |
| `onclick`              | `onClick`                 | Event props are camelCase           |
| `tabindex`             | `tabIndex`                | DOM property name                   |
| `maxlength`            | `maxLength`               | DOM property name                   |
| `style="color: red"`   | `style={{ color: "red" }}`| Style is an object                  |
| `data-id`, `aria-label`| `data-id`, `aria-label`   | Kept hyphenated (exceptions)        |

```jsx
<label htmlFor="email" className="label">Email</label>
<input id="email" type="email" maxLength={50} tabIndex={0}
       aria-describedby="email-help" data-testid="email-input" />
```

:::warning class still "works" but is wrong
If you write `class="box"`, React prints a warning ("Invalid DOM property `class`. Did
you mean `className`?") but usually renders it anyway. Do not rely on this. Linters and
TypeScript will flag it.
:::

## Embedding JavaScript with Curly Braces

:::eli10 Windows into JavaScript land
JSX is like a sheet of paper. Curly braces `{ }` cut a little window in the paper.
Through the window you can put *any JavaScript value*: a number, a variable, a
calculation, a function call.
:::

Inside JSX, `{ }` holds any JavaScript **expression** (something that produces a value).

```jsx
const user = { first: "Asha", last: "Patel", age: 29 };
const formatName = (u) => `${u.first} ${u.last}`;

function Profile() {
  return (
    <section>
      <h2>{formatName(user)}</h2>                    {/* function call */}
      <p>Age next year: {user.age + 1}</p>           {/* arithmetic */}
      <p>{user.age >= 18 ? "Adult" : "Minor"}</p>   {/* ternary */}
      <p>Today is {new Date().toLocaleDateString()}</p>
      <img src={`/avatars/${user.first}.png`} alt={user.first} />
    </section>
  );
}
```

You can use braces in two places:

1. **As children** (between tags): `<p>{value}</p>`
2. **As attribute values**: `<img src={url} />` (no quotes around the braces)

```jsx
<img src="{url}" />   // ❌ passes the literal string "{url}"
<img src={url} />     // ✅ passes the variable's value
<img src="/logo.png" /> // ✅ plain strings can use quotes
```

### Statements are not allowed inside braces

`if`, `for`, `switch` and `const` are **statements**, not expressions, so they cannot
go inside `{ }`.

```jsx
// ❌ Not allowed
<p>{if (loggedIn) { "Welcome" }}</p>

// ✅ Use an expression instead
<p>{loggedIn ? "Welcome" : "Please sign in"}</p>

// ✅ Or compute it before the return
let message;
if (loggedIn) message = "Welcome";
else message = "Please sign in";
return <p>{message}</p>;
```

### What each value renders as

| Value inside `{ }`                     | Renders                                   |
|----------------------------------------|-------------------------------------------|
| String, number                         | As text (`0` renders "0")                 |
| `true`, `false`, `null`, `undefined`   | Nothing                                   |
| React element                          | That element                              |
| Array                                  | Each item, in order (needs keys)          |
| Plain object `{a: 1}`                  | **Error**: objects are not valid children |
| Function                               | Nothing, plus a warning                   |
| Promise (React 19)                     | Suspends if used with `use`; not directly |

```jsx
<p>{["a", "b", "c"]}</p>       // → abc
<p>{false}</p>                // → (empty)
<p>{0}</p>                    // → 0   ← watch out with && (Chapter 6)
<p>{{ name: "Asha" }}</p>     // → Error: Objects are not valid as a React child
<p>{JSON.stringify({ name: "Asha" })}</p> // → {"name":"Asha"}
```

:::tip The double curly in style is not special syntax
`style={{ color: "red" }}` is just an object literal `{ color: "red" }` inside the JSX
braces `{ }`. Outer braces: "JavaScript window." Inner braces: "an object."
:::

## JSX Is an Expression

Because JSX compiles to a function call that returns an object, **JSX itself is a
value**. You can store it in variables, pass it to functions, return it, and put it in
arrays and objects.

```jsx
const icon = <span aria-hidden="true">★</span>;

function getBadge(level) {
  if (level === "gold") return <strong>{icon} Gold</strong>;
  return <span>Member</span>;
}

const sections = {
  home: <h1>Home</h1>,
  about: <h1>About</h1>,
};

export default function Page({ level, tab }) {
  return (
    <div>
      {getBadge(level)}
      {sections[tab] ?? <h1>Not found</h1>}
    </div>
  );
}
```

:::concept Why this matters for patterns
Because JSX is a value, advanced patterns become simple: passing JSX as props ("slots"
like `header={<Title />}`), returning JSX from functions (render props), storing UI in
lookup tables, and mapping arrays to arrays of elements. There is no template compiler
deciding what is allowed: anything JavaScript can do with a value, you can do with JSX.
:::

## Attributes and Spreading Props

You can pass any number of attributes. When you already have them in an object, use
the **spread** syntax:

```jsx
const inputProps = {
  type: "email",
  placeholder: "you@example.com",
  required: true,
};

<input {...inputProps} />
// same as:
<input type="email" placeholder="you@example.com" required={true} />
```

Order matters: **later wins**.

```jsx
<Button {...props} type="button" />  // type is always "button"
<Button type="button" {...props} />  // props.type can override "button"
```

A common use is forwarding "the rest" of the props to a DOM element:

```jsx
function TextInput({ label, id, ...rest }) {
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      <input id={id} {...rest} />
    </div>
  );
}

<TextInput id="name" label="Name" placeholder="Your name" maxLength={40} />
```

### Boolean attributes

```jsx
<input disabled />            // same as disabled={true}
<input disabled={false} />    // attribute omitted
<input disabled={isLoading} />
```

:::warning Spreading everything onto a DOM element
`<div {...props}>` will pass unknown props like `isActive` or `variant` to the DOM, and
React warns: "React does not recognize the `isActive` prop on a DOM element." Always
destructure your component's own props out first, then spread only `...rest`.
:::

## Inline Styles

The `style` attribute takes an **object** with camelCase CSS property names.

```jsx
function Banner({ highlight }) {
  const styles = {
    backgroundColor: highlight ? "#fef3c7" : "white",
    padding: 16,             // → "16px" (number means px)
    borderRadius: "0.5rem",  // string for other units
    lineHeight: 1.5,         // unitless properties stay unitless
    zIndex: 10,
    "--accent": "#6366f1",   // CSS custom properties keep their name
  };
  return <div style={styles}>Sale today!</div>;
}
```

- Numbers become pixels for most properties (`width: 100` → `100px`).
- Unitless properties (`lineHeight`, `opacity`, `zIndex`, `flex`, `fontWeight`) stay as
  numbers.
- Vendor prefixes start with a capital letter: `WebkitLineClamp`. `ms` is lowercase:
  `msTransition`.

:::tip Prefer classes over inline styles
Inline styles cannot express `:hover`, media queries or pseudo-elements, and they make
every element carry its own copy of the styles. Use inline styles for truly dynamic
values (a progress bar width, a colour picked by the user, a CSS variable). Use classes
for everything else. Chapter 9 compares styling approaches.
:::

## Fragments

:::eli10 An invisible rubber band
A fragment is an invisible rubber band around several items. It holds them together so
you can hand them over as one bundle, but when they land on the table the rubber band
disappears. No extra box is left behind.
:::

```jsx
import { Fragment } from "react";

function Columns() {
  return (
    <>
      <td>Name</td>
      <td>Age</td>
    </>
  );
}

// A <div> here would produce invalid HTML: <tr><div><td>...</td></div></tr>
function Row() {
  return (
    <tr>
      <Columns />
    </tr>
  );
}
```

The short syntax `<>...</>` cannot take attributes. When you need a **key** (in a list),
use the long form:

```jsx
function Glossary({ items }) {
  return (
    <dl>
      {items.map((item) => (
        <Fragment key={item.id}>
          <dt>{item.term}</dt>
          <dd>{item.description}</dd>
        </Fragment>
      ))}
    </dl>
  );
}
```

:::concept When fragments matter
Extra wrapper `div`s break CSS layouts (flex and grid children), semantic HTML
(`ul > li`, `table > tr > td`, `dl > dt/dd`) and accessibility trees. Fragments avoid
this. Internally, a fragment is a special element type (`Symbol(react.fragment)`) that
the reconciler "flattens": its children are placed directly in the parent.
:::

## Comments in JSX

```jsx
function Card() {
  return (
    <div>
      {/* This is a JSX comment */}
      <h2>Title</h2>
      {/*
        Multi-line comments
        work too
      */}
      <p
        // line comments are allowed between attributes
        className="body"
      >
        Text
      </p>
    </div>
  );
}
```

`<!-- HTML comments -->` do **not** work in JSX; they would be rendered as text or cause
a syntax error.

## Whitespace in JSX

JSX trims whitespace at the start and end of lines and removes lines that contain only
whitespace. Spaces *within* a line are kept.

```jsx
<p>
  Hello
  {name}
</p>
// → "Hello" + name with NO space between: "HelloAsha"

<p>
  Hello{" "}
  {name}
</p>
// → "Hello Asha"   ({" "} inserts an explicit space)
```

## Auto-Escaping and XSS Safety

:::eli10 The glass case
When you put a user's message in JSX, React puts it inside a glass case. People can
read it, but they cannot reach through the glass to press buttons. Even if the message
says `<script>stealCookies()</script>`, React shows those letters as plain text instead
of running them.
:::

**XSS (Cross-Site Scripting)** happens when an attacker gets their HTML or script to
run on your page. React escapes every string you put in JSX:

```jsx
const comment = '<img src=x onerror="alert(document.cookie)">';

function Comment() {
  return <p>{comment}</p>;
}
```

```text
Screen shows the literal text:
<img src=x onerror="alert(document.cookie)">
No image, no script.
```

Under the hood `react-dom` sets text with `textContent` (or creates text nodes), never
`innerHTML`, so the browser never parses the string as HTML.

### The escape hatch: dangerouslySetInnerHTML

Sometimes you really need to render HTML (for example, a CMS article or markdown that
was converted to HTML). React makes this deliberately awkward:

```jsx
import DOMPurify from "dompurify";

function Article({ html }) {
  const clean = DOMPurify.sanitize(html);
  return <article dangerouslySetInnerHTML={{ __html: clean }} />;
}
```

The long name and the `__html` object exist so it is impossible to use by accident and
easy to search for in code review.

:::warning Where React does NOT protect you
- **`dangerouslySetInnerHTML`** with unsanitised input. Always sanitise (DOMPurify).
- **URLs from users**: `<a href={userUrl}>`. A `javascript:alert(1)` URL runs code when
  clicked. React 19 blocks `javascript:` URLs in `href` and `src` (earlier versions only
  warned), but you should still validate URLs (allow only `http:`, `https:`, `mailto:`).
- **Spreading user-controlled objects as props**: `<div {...userJson} />` could set
  `dangerouslySetInnerHTML` or event handlers.
- **Server-side rendering** of state into `<script>` tags without escaping.
- **Direct DOM access** through refs: `ref.current.innerHTML = userInput`.
:::

## JSX with TypeScript

In `.tsx` files TypeScript checks your JSX: every attribute must exist on the element or
component, with the right type.

```tsx
type GreetingProps = { name: string; excited?: boolean };

function Greeting({ name, excited = false }: GreetingProps) {
  return <h1>Hello, {name}{excited ? "!" : "."}</h1>;
}

<Greeting name="Asha" />          // ✅
<Greeting />                      // ❌ Property 'name' is missing
<Greeting name="Asha" exited />   // ❌ 'exited' does not exist (typo caught)
```

## Practice

:::question Q1. What does `<Button color="red">Save</Button>` compile to with the automatic runtime?
**Answer:**

```js
import { jsx as _jsx } from "react/jsx-runtime";
_jsx(Button, { color: "red", children: "Save" });
```

The capitalised tag becomes a reference to `Button`, attributes become props, and the
text becomes `props.children`.
:::

:::question Q2. Why do older React files have `import React from "react"` everywhere?
**Answer:** The classic JSX transform compiled JSX to `React.createElement(...)`, so the
`React` variable had to be in scope. Since React 17 the automatic runtime imports
`jsx` from `react/jsx-runtime` for you, so the import is no longer needed for JSX.
:::

:::question Q3. What does this render?
```jsx
<div>{[1, 2].map((n) => n * 2)}{true}{null}{"x"}{0}</div>
```
**Answer:** `24x0`. The array renders each number (2 and 4), `true` and `null` render
nothing, `"x"` renders as text and `0` renders as "0".
:::

:::question Q4. Why must a component return a single root element?
**Answer:** JSX compiles to function calls. Two siblings at the top level would be two
values, and a JavaScript `return` can only return one. Wrap them in a parent element or
a Fragment, which compiles to a single `jsx(Fragment, { children: [...] })` call.
:::

:::question Q5. Is a React element the same as a DOM node?
**Answer:** No. A React element is a lightweight, immutable plain object
(`{ $$typeof, type, key, props }`) that describes what should appear. `react-dom` later
creates or updates real DOM nodes based on it. Creating elements is cheap; touching the
DOM is the expensive part.
:::

:::question Q6. How does React protect against XSS, and where can XSS still happen?
**Answer:** React escapes all strings rendered as children or attributes (it uses text
nodes, not `innerHTML`), and the Symbol `$$typeof` stops JSON objects from being treated
as elements. XSS can still happen through `dangerouslySetInnerHTML`, unvalidated URLs,
spreading untrusted objects as props, direct DOM manipulation via refs, and unsafe SSR
serialisation.
:::

:::question Q7. What is wrong with `<img src="{photoUrl}" />`?
**Answer:** The quotes make it a literal string, so the browser requests a URL literally
named `{photoUrl}`. Use braces without quotes: `<img src={photoUrl} />`.
:::

:::question Q8. When must you use `<Fragment>` instead of `<>`?
**Answer:** When you need to pass a `key` (for example, when mapping a list where each
item renders several siblings). The short syntax cannot take any attributes.
:::

:::exercise Convert HTML to JSX
Convert this HTML snippet into a valid JSX component called `SignupForm`.

```html
<form class="form" onsubmit="return false">
  <label for="email">Email</label>
  <input id="email" type="email" maxlength="60" autofocus>
  <br>
  <input type="checkbox" checked> Subscribe
  <!-- submit button -->
  <button style="background-color: teal; font-size: 18px">Join</button>
</form>
```

**Solution**

```jsx
export default function SignupForm() {
  return (
    <form className="form" onSubmit={(e) => e.preventDefault()}>
      <label htmlFor="email">Email</label>
      <input id="email" type="email" maxLength={60} autoFocus />
      <br />
      <input type="checkbox" defaultChecked /> Subscribe
      {/* submit button */}
      <button style={{ backgroundColor: "teal", fontSize: 18 }}>Join</button>
    </form>
  );
}
```

Why it works: `class` → `className`, `for` → `htmlFor`, attributes camelCased, every
tag closed, the comment moved into braces, the style string became an object, and the
event handler became a function. `checked` without an `onChange` would make React warn
about a read-only controlled input, so `defaultChecked` is used (Chapter 7).
:::

:::exercise Write JSX without JSX
Write the following JSX using only `createElement` from `react`:

```jsx
<ul className="list">
  <li>One</li>
  <li>Two</li>
</ul>
```

**Solution**

```js
import { createElement } from "react";

const list = createElement(
  "ul",
  { className: "list" },
  createElement("li", null, "One"),
  createElement("li", null, "Two"),
);
```

Why it works: `createElement(type, props, ...children)` is the classic API. Children
are passed as extra arguments, and React stores them in `props.children`.
:::

:::exercise Safe link component
Build a `SafeLink` component that renders `<a>` only if `href` starts with `http://`,
`https://` or `mailto:`. Otherwise render the text in a `<span>`. External links should
open in a new tab safely.

**Solution**

```jsx
const SAFE_PROTOCOLS = ["http:", "https:", "mailto:"];

function isSafeUrl(href) {
  try {
    const url = new URL(href, window.location.origin);
    return SAFE_PROTOCOLS.includes(url.protocol);
  } catch {
    return false;
  }
}

export function SafeLink({ href, children, ...rest }) {
  if (!isSafeUrl(href)) return <span>{children}</span>;
  const external = !href.startsWith("/");
  return (
    <a
      href={href}
      {...rest}
      {...(external && { target: "_blank", rel: "noopener noreferrer" })}
    >
      {children}
    </a>
  );
}
```

Why it works: parsing with `new URL` normalises tricks like `JaVaScRiPt:` or leading
spaces, and an allow-list is safer than a block-list. `rel="noopener noreferrer"`
prevents the new tab from controlling the original page via `window.opener`. Spreading
`false` is harmless: `{...false}` adds nothing.
:::

:::remember
- JSX is syntax sugar that compiles to `jsx(type, props, key)` calls from
  `react/jsx-runtime` (or `React.createElement` in the classic runtime).
- A React element is a plain, immutable object: `{ $$typeof, type, key, props }`.
- `children` is just a prop. Lowercase tags are DOM elements; capitalised are components.
- Rules: one root (or Fragment), close every tag, camelCase, `className`, `htmlFor`.
- `{ }` holds expressions only; `true/false/null/undefined` render nothing; `0` renders.
- `style` takes an object; numbers mean px; prefer classes for static styling.
- React escapes strings automatically; `dangerouslySetInnerHTML` and user URLs are
  your responsibility.
- JSX is an expression: store it, pass it, return it, map it.
:::
