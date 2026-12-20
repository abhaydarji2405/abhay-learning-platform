# The DOM & Events

:::goals
- Picture the DOM as a tree of nodes and move around it confidently
- Select, create, update and remove elements efficiently (including `DocumentFragment`)
- Know the difference between attributes and properties, and use `classList` and `dataset`
- Master `addEventListener` and its options: `once`, `passive`, `capture`, `signal`
- Understand the three event phases and use event delegation
- Choose correctly between `preventDefault`, `stopPropagation` and `stopImmediatePropagation`
- Create and dispatch custom events, and see how events meet the event loop
:::

## The DOM Tree

:::eli10 A family tree for your page
Your HTML is a family tree. `<html>` is the great-grandparent. `<body>` is its child. A `<ul>`
inside the body has `<li>` children, and those `<li>`s are siblings. The **DOM** (Document
Object Model) is that family tree turned into JavaScript objects, so your code can find any
family member, change them, add new babies, or remove someone.
:::

```html
<body>
  <main id="app">
    <h1 class="title">Todos</h1>
    <ul>
      <li>Learn DOM</li>
      <li>Learn events</li>
    </ul>
  </main>
</body>
```

```text
document
 └─ html
     ├─ head
     └─ body
         └─ main#app
             ├─ h1.title ── "Todos"   (text node)
             └─ ul
                 ├─ li ── "Learn DOM"
                 └─ li ── "Learn events"
```

The browser parses HTML into this tree. Every box is a **node**. The important node types:

| Node type      | Example                  | `nodeType` |
|----------------|--------------------------|------------|
| Element        | `<li>`, `<div>`          | 1          |
| Text           | the words inside an `li` | 3          |
| Comment        | `<!-- note -->`          | 8          |
| Document       | `document`               | 9          |
| DocumentFragment | `new DocumentFragment()` | 11       |

:::concept Nodes vs elements
`childNodes` includes text and comment nodes (even whitespace between tags!). `children`
includes only elements. Similarly `firstChild` vs `firstElementChild`, `nextSibling` vs
`nextElementSibling`. Most of the time you want the **Element** versions.
:::

### Moving around the tree

```js
const list = document.querySelector('ul');
list.parentElement;          // <main id="app">
list.children;               // HTMLCollection [li, li]  (live)
list.firstElementChild;      // first <li>
list.lastElementChild;       // last <li>
list.children[0].nextElementSibling; // second <li>
list.closest('main');        // nearest ancestor (or itself) matching the selector
list.contains(list.children[0]);     // → true
```

## Selecting Elements

```js
document.getElementById('app');               // fastest, one element or null
document.querySelector('.title');             // first match (any CSS selector) or null
document.querySelectorAll('ul > li');         // static NodeList of all matches
document.getElementsByClassName('title');     // LIVE HTMLCollection
document.getElementsByTagName('li');          // LIVE HTMLCollection

// Scope a search to part of the tree
const app = document.getElementById('app');
app.querySelectorAll('li');

// Test an element against a selector
app.matches('main#app');                      // → true
```

:::warning Live vs static collections
`getElementsBy*` and `children` return **live** collections that update when the DOM changes.
Looping over a live collection while removing items skips elements:

```js
const items = document.getElementsByClassName('item');
for (let i = 0; i < items.length; i++) {
  items[i].remove();   // collection shrinks → every other item is skipped!
}
```

`querySelectorAll` returns a **static** `NodeList` — a snapshot — which is safer. Convert to an
array with `Array.from(nodeList)` or `[...nodeList]` to use `map` and `filter`.
:::

## Creating, Updating and Removing

```js
// Create
const li = document.createElement('li');
li.textContent = 'Practice events';
li.className = 'todo';

// Insert
const ul = document.querySelector('ul');
ul.append(li);                    // at the end (accepts nodes and strings, many args)
ul.prepend('First!');             // at the start
ul.firstElementChild.before(document.createElement('hr'));
li.after('— done soon');
li.replaceWith(li.cloneNode(true)); // swap a node

// Remove
li.remove();

// Older API you'll still see
ul.appendChild(li);
ul.insertBefore(li, ul.firstChild);
ul.removeChild(li);
```

`insertAdjacentHTML` / `insertAdjacentElement` insert relative to an element:

```js
ul.insertAdjacentHTML('beforeend', '<li>Parsed from a string</li>');
// positions: 'beforebegin' | 'afterbegin' | 'beforeend' | 'afterend'
```

### `textContent` vs `innerText` vs `innerHTML`

| Property      | Reads / writes                     | Notes                                   |
|---------------|------------------------------------|-----------------------------------------|
| `textContent` | All text, raw                      | Fast, safe, ignores CSS                 |
| `innerText`   | Visible text, as rendered          | Triggers layout (slow), respects CSS    |
| `innerHTML`   | HTML markup string                 | Parses HTML: **XSS risk** with user data|

:::warning Never put user input in `innerHTML`
```js
comment.innerHTML = userInput;  // userInput = '<img src=x onerror="stealCookies()">'
```
This runs the attacker's script (Cross-Site Scripting). Use `textContent` for text, or build
elements with `createElement`. If you must render user HTML, sanitise it (e.g. DOMPurify, or the
newer `setHTML()` Sanitizer API where supported). React escapes text by default for this reason
— `dangerouslySetInnerHTML` is named to scare you.
:::

### `DocumentFragment`: batch inserts

:::eli10 Packing a box before moving
Instead of carrying 1,000 books to the new shelf one at a time, you pack them in a box (the
fragment) away from the shelf, then put the whole box on the shelf in one trip.
:::

```js
const fragment = document.createDocumentFragment();
for (let i = 0; i < 1000; i++) {
  const li = document.createElement('li');
  li.textContent = `Item ${i}`;
  fragment.append(li);           // not in the page yet: no layout work
}
ul.append(fragment);             // ONE insertion; the fragment empties itself
```

:::concept Do fragments still matter?
Modern browsers already batch DOM changes made in one task and only lay out/paint once at the
end (see the Rendering chapter). Fragments still help by touching the live tree once, which
fires one `MutationObserver` record batch and avoids repeated style invalidation. You can also
pass many nodes at once: `ul.append(...nodes)` or `ul.replaceChildren(...nodes)`. `<template>`
elements hold a fragment in `template.content` that you clone with `cloneNode(true)`.
:::

## Attributes vs Properties, `classList`, `dataset`

:::eli10 The birth certificate and the person
An **attribute** is what's written on the birth certificate (the HTML). A **property** is the
real, current person (the JavaScript object). The certificate says "born with brown hair", but
the person may have dyed it blue since. When the user types in an input, the *property* changes;
the *attribute* still shows what the HTML said.
:::

```html
<input id="name" value="Asha">
```

```js
const input = document.getElementById('name');
// user types "Ravi"
input.value;                   // → "Ravi"   (property: current value)
input.getAttribute('value');   // → "Asha"   (attribute: initial value)
input.defaultValue;            // → "Asha"   (property mirroring the attribute)

input.setAttribute('value', 'X'); // changes the default; the shown value stays "Ravi"
```

Many attributes are *reflected* as properties (`id`, `className` ↔ `class`, `href`,
`htmlFor` ↔ `for`), but some differ:

```js
link.getAttribute('href');  // → "/about"                    (what you wrote)
link.href;                  // → "https://site.com/about"    (resolved absolute URL)

checkbox.checked;           // current checked state (boolean)
checkbox.hasAttribute('checked'); // initial state only
```

### `classList`

```js
el.classList.add('active', 'big');
el.classList.remove('big');
el.classList.toggle('open');              // add if missing, remove if present
el.classList.toggle('dark', isDarkMode);  // force on/off
el.classList.contains('active');          // → true
el.classList.replace('active', 'inactive');
```

### `dataset` — custom `data-*` attributes

```html
<button data-user-id="42" data-action="delete">Delete</button>
```

```js
btn.dataset.userId;        // → "42"  (always a string; kebab-case → camelCase)
btn.dataset.action;        // → "delete"
btn.dataset.confirmed = 'yes'; // adds data-confirmed="yes"
delete btn.dataset.action;     // removes the attribute
```

### Styles

```js
el.style.backgroundColor = 'tomato';        // inline style (camelCase)
el.style.setProperty('--accent', '#09f');   // CSS custom property
getComputedStyle(el).width;                 // final computed value, e.g. "320px"
```

:::tip Prefer classes over inline styles
Toggle a class and keep the visual rules in CSS. It's easier to maintain, themeable, and lets
the browser optimise. Use inline styles for truly dynamic values (positions, CSS variables).
:::

## Event Listeners

:::eli10 A doorbell
`addEventListener` installs a doorbell on an element. You say which button press to listen for
("click") and what to do when it rings (your function). You can install many doorbells on one
door, and remove them later.
:::

```js
const button = document.querySelector('button');

function handleClick(event) {
  console.log('clicked', event.target);
}

button.addEventListener('click', handleClick);
button.removeEventListener('click', handleClick); // must be the SAME function reference
```

:::warning You can't remove an anonymous listener
`removeEventListener('click', () => {...})` does nothing, because it's a new, different
function. Keep a reference — or use an `AbortSignal` (below).
:::

`onclick = fn` also works but allows only one handler per event per element, and assigning
again replaces it. `addEventListener` is preferred.

### Listener options

```js
el.addEventListener('click', handler, {
  once: true,      // auto-remove after the first call
  passive: true,   // promise not to call preventDefault() → smoother scrolling
  capture: true,   // listen in the capture phase (see below)
  signal,          // remove when this AbortSignal aborts
});
```

```js
// Clean up many listeners at once
const controller = new AbortController();
window.addEventListener('resize', onResize, { signal: controller.signal });
window.addEventListener('scroll', onScroll, { signal: controller.signal, passive: true });
document.addEventListener('keydown', onKey, { signal: controller.signal });

// later (e.g. component unmount)
controller.abort();   // all three removed
```

:::concept Why `passive` matters
For `touchstart`, `touchmove` and `wheel`, the browser must wait for your listener to finish
before scrolling, in case you call `preventDefault()` to stop the scroll. A slow listener makes
scrolling janky. `passive: true` tells the browser "I won't prevent it", so it can scroll
immediately on the compositor thread. Chrome and Firefox default `touchstart`/`touchmove`/`wheel`
listeners on `window`, `document` and `body` to passive.
:::

### The event object

```js
document.addEventListener('click', (event) => {
  event.type;            // "click"
  event.target;          // the element actually clicked (deepest)
  event.currentTarget;   // the element whose listener is running now
  event.eventPhase;      // 1 capture, 2 at target, 3 bubble
  event.timeStamp;       // ms since page load
  event.isTrusted;       // true if from the user, false if dispatched by script
  event.clientX;         // mouse position (MouseEvent / PointerEvent)
  event.key;             // for KeyboardEvent, e.g. "Enter"
});
```

:::warning `this` in listeners
In a regular `function` listener, `this` is `event.currentTarget`. In an arrow function, `this`
comes from the outer scope (Volume 2, `this` chapter). Use `event.currentTarget` explicitly —
it works in both.
:::

## Propagation: Capturing and Bubbling

:::eli10 A letter delivered through a building
A letter for apartment 3B is delivered from the top: the building's front door, then floor 3,
then apartment 3B (**capturing**, going down). After 3B reads it, the news travels back up:
floor 3 hears about it, then the front door (**bubbling**, going up). Anyone along the way can
listen.
:::

Every event dispatched at an element travels in three phases:

1. **Capture phase:** from `window` down through ancestors to the target's parent.
2. **Target phase:** at the target itself.
3. **Bubble phase:** from the target's parent back up to `window`.

```mermaid
flowchart TD
  W["window"] -->|"1 capture"| D["document"]
  D -->|"1 capture"| B["body"]
  B -->|"1 capture"| U["ul"]
  U -->|"2 target"| L["li, the clicked element"]
  L -->|"3 bubble"| U2["ul"]
  U2 -->|"3 bubble"| B2["body"]
  B2 -->|"3 bubble"| D2["document"]
```

By default listeners run in the **bubble** phase. Pass `{ capture: true }` (or `true`) to run in
the capture phase.

```html
<div id="outer"><button id="inner">Click</button></div>
```

```js
const log = (msg) => () => console.log(msg);
outer.addEventListener('click', log('outer capture'), { capture: true });
outer.addEventListener('click', log('outer bubble'));
inner.addEventListener('click', log('inner listener'));
```

Clicking the button prints:

```text
outer capture
inner listener
outer bubble
```

:::note Not every event bubbles
`focus`, `blur`, `mouseenter`, `mouseleave`, `load` and `scroll` (on elements) don't bubble.
Use the bubbling versions `focusin`/`focusout` and `mouseover`/`mouseout` for delegation, or
listen in the capture phase (capture works even for non-bubbling events). Check
`event.bubbles`.
:::

## Event Delegation

:::eli10 One receptionist instead of one per office
Instead of hiring a doorbell-listener for every one of 500 offices, you hire **one** receptionist
at the main entrance. Every visitor passes the entrance anyway (bubbling), and the
receptionist checks which office they want.
:::

Attach **one** listener to a common ancestor and figure out the real target from
`event.target`:

```html
<ul id="todo-list">
  <li data-id="1">Buy milk <button class="delete">×</button></li>
  <li data-id="2">Walk dog <button class="delete">×</button></li>
</ul>
```

```js
const list = document.getElementById('todo-list');

list.addEventListener('click', (event) => {
  const button = event.target.closest('button.delete');
  if (!button || !list.contains(button)) return;     // click wasn't on a delete button
  const item = button.closest('li');
  console.log('delete todo', item.dataset.id);
  item.remove();
});

// Items added later work automatically — no new listeners needed
list.insertAdjacentHTML(
  'beforeend',
  '<li data-id="3">Read book <button class="delete">×</button></li>'
);
```

Benefits:

- **One listener** instead of hundreds → less memory, faster setup.
- **Dynamic content** works automatically.
- **Easy cleanup** — remove one listener.

:::tip Use `closest`, not `event.target` directly
If the button contains an icon `<svg>`, `event.target` may be the `<svg>` or its `<path>`, not
the button. `event.target.closest('button.delete')` walks up to the element you care about.
:::

:::concept React uses delegation
React 17+ attaches one listener per event type to the **root container**, not to each element.
It builds its own "synthetic event" propagation through the React component tree. That's why
`e.stopPropagation()` in React stops React handlers, and why native listeners added with
`addEventListener` on `document` fire after React's root listener.
:::

## `preventDefault` vs `stopPropagation` vs `stopImmediatePropagation`

| Method                       | Default action | Travel  | Same-element listeners |
|------------------------------|----------------|---------|------------------------|
| `preventDefault()`           | stopped        | goes on | still run              |
| `stopPropagation()`          | happens        | stopped | still run              |
| `stopImmediatePropagation()` | happens        | stopped | stopped                |

```js
// preventDefault: stop the form from reloading the page
form.addEventListener('submit', (e) => {
  e.preventDefault();
  sendWithFetch(new FormData(form));
});

// stopPropagation: clicks inside the modal shouldn't reach the backdrop's listener
modal.addEventListener('click', (e) => e.stopPropagation());
backdrop.addEventListener('click', closeModal);

// stopImmediatePropagation: also blocks listeners registered later on the same element
button.addEventListener('click', (e) => {
  if (!isAllowed()) e.stopImmediatePropagation();
});
button.addEventListener('click', doTheThing); // skipped when not allowed
```

:::warning Avoid `stopPropagation` as a habit
It breaks delegated listeners higher up — analytics, "click outside to close" menus, focus
traps — in ways that are hard to debug. Prefer checking `event.target` in the outer handler
(`if (modal.contains(e.target)) return;`). Use `event.defaultPrevented` to see whether someone
else already handled it.
:::

Default actions you commonly prevent: link navigation, form submission, context menu, text
selection on drag, page scroll on arrow keys / space in custom widgets.

## Custom Events

```js
// Create and dispatch
const event = new CustomEvent('cart:add', {
  detail: { productId: 42, qty: 1 },   // your payload
  bubbles: true,                       // let ancestors hear it
  cancelable: true,                    // allow preventDefault()
  composed: false,                     // cross Shadow DOM boundaries?
});

// returns false if a listener called preventDefault()
const allowed = productCard.dispatchEvent(event);

// Listen anywhere above it
document.addEventListener('cart:add', (e) => {
  console.log('add to cart', e.detail.productId);
});
```

You can also make any object an event hub with `EventTarget`:

```js
class Store extends EventTarget {
  #state = { count: 0 };
  increment() {
    this.#state.count++;
    this.dispatchEvent(new CustomEvent('change', { detail: this.#state }));
  }
}

const store = new Store();
store.addEventListener('change', (e) => console.log('count', e.detail.count));
store.increment(); // → count 1
```

:::concept `dispatchEvent` is synchronous
`dispatchEvent` runs all listeners **immediately**, before it returns — like a function call,
not like a queued task. Only events coming from the browser (user input, network) arrive as
tasks through the event loop. This is why, in Puzzle 16 of the event loop chapter,
`button.click()` runs both listeners before any microtask.
:::

## Events and the Event Loop

- A real user click is queued as a **task**. Its listeners run one after another; after
  **each** listener returns (stack empty), microtasks run.
- High-frequency events (`mousemove`, `pointermove`, `scroll`, `resize`) are aligned with
  frames by modern browsers — usually dispatched at most once per frame, just before rAF.
- Because rendering waits for your listener to finish, a slow handler delays the next paint.
  This is measured by **INP** (Interaction to Next Paint) — see the Rendering chapter.

```js
button.addEventListener('click', () => {
  button.textContent = 'Saving...';
  // Expensive work here delays the paint of "Saving..."
  requestAnimationFrame(() => {
    setTimeout(doExpensiveWork, 0);  // run after the next paint
  });
});
```

## Practice

:::question Q1. What's the difference between `event.target` and `event.currentTarget`?
**Answer:** `target` is the element where the event started (e.g. the inner `<span>` clicked).
`currentTarget` is the element whose listener is running right now (e.g. the `<ul>` with the
delegated listener). With delegation they're usually different.
:::

:::question Q2. In what order do capture and bubble listeners fire?
**Answer:** Capture listeners from the outermost ancestor (`window`) down to the target's parent,
then the target's own listeners (since 2021, browsers run the target's capture listeners before
its non-capture ones), then bubble listeners from the parent back up to `window`.
:::

:::question Q3. Why use event delegation?
**Answer:** One listener on a parent handles events for many children through bubbling: less
memory, no re-binding for dynamically added items, and simpler cleanup. Use `closest()` to find
the relevant element from `event.target`.
:::

:::question Q4. Why does changing an `<input>`'s `value` attribute not change what's shown?
**Answer:** The `value` attribute sets the **default** value. Once the user (or script) changes
the `value` **property**, the property is the source of truth. Set `input.value = 'x'` to change
what's shown.
:::

:::question Q5. What's the problem with `getElementsByClassName` in a removal loop?
**Answer:** It returns a live `HTMLCollection` that shrinks as elements are removed, so index-based
loops skip items. Use `querySelectorAll` (static) or loop backwards.
:::

:::question Q6. What does `{ passive: true }` promise and why does it help?
**Answer:** It promises the listener won't call `preventDefault()`. The browser can then start
scrolling immediately instead of waiting for the listener, giving smoother scroll and touch
performance.
:::

:::question Q7. Does `element.dispatchEvent()` run listeners asynchronously?
**Answer:** No. It runs them synchronously and returns afterwards (returning `false` if any
listener called `preventDefault()` on a cancelable event).
:::

:::exercise Delegated tabs component
Given `<div class="tabs">` containing `<button data-tab="a">` buttons and `<section
data-panel="a">` panels, write one delegated listener that shows the clicked tab's panel and
marks the button active.

**Solution**

```js
function initTabs(root) {
  root.addEventListener('click', (event) => {
    const tab = event.target.closest('[data-tab]');
    if (!tab || !root.contains(tab)) return;
    const name = tab.dataset.tab;

    root.querySelectorAll('[data-tab]').forEach((btn) => {
      const active = btn === tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    root.querySelectorAll('[data-panel]').forEach((panel) => {
      panel.hidden = panel.dataset.panel !== name;
    });
  });
}

initTabs(document.querySelector('.tabs'));
```

One listener covers every tab, `closest` handles clicks on inner icons, and `hidden` plus
`aria-selected` keep it accessible.
:::

:::exercise "Click outside" to close
Write `onClickOutside(element, callback)` that calls `callback` when the user clicks anywhere
outside `element`. Return a cleanup function.

**Solution**

```js
function onClickOutside(element, callback) {
  const controller = new AbortController();
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!element.contains(event.target)) callback(event);
    },
    { capture: true, signal: controller.signal }
  );
  return () => controller.abort();
}

const stop = onClickOutside(menu, () => { menu.hidden = true; });
// later: stop();
```

Using the capture phase means inner `stopPropagation()` calls can't hide the click from us, and
`AbortController` makes cleanup one line.
:::

:::exercise Build a list efficiently and safely
Render an array of `{ id, name }` users into a `<ul>` using text (no `innerHTML` with user
data), in one DOM insertion, and support deleting via delegation.

**Solution**

```js
function renderUsers(ul, users) {
  const fragment = document.createDocumentFragment();
  for (const user of users) {
    const li = document.createElement('li');
    li.dataset.id = user.id;
    const name = document.createElement('span');
    name.textContent = user.name;            // safe even if name contains <script>
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'delete';
    del.textContent = 'Delete';
    li.append(name, del);
    fragment.append(li);
  }
  ul.replaceChildren(fragment);              // clear and insert in one go
}

function enableDelete(ul, onDelete) {
  ul.addEventListener('click', (e) => {
    const btn = e.target.closest('button.delete');
    if (!btn) return;
    const li = btn.closest('li');
    onDelete(li.dataset.id);
    li.remove();
  });
}
```
:::

:::remember
- The DOM is a **tree of nodes**; prefer Element APIs (`children`, `firstElementChild`).
- `querySelector(All)` for flexible selection; `querySelectorAll` is **static**,
  `getElementsBy*` are **live**.
- Use `textContent` for user data; `innerHTML` with user input is an **XSS** hole.
- Attributes are the initial HTML; **properties** are the live state.
- `addEventListener` options: `once`, `passive`, `capture`, `signal` (abort = cleanup).
- Events go **capture → target → bubble**; delegation uses bubbling + `closest()`.
- `preventDefault` stops the browser's action; `stopPropagation` stops travel;
  `stopImmediatePropagation` also stops sibling listeners.
- `dispatchEvent` is **synchronous**; user events arrive as **tasks**.
:::
