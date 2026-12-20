# Portals, Fragments & Refs Advanced

:::goals
- Render modals, tooltips and toasts outside their parent DOM node with `createPortal`
- Predict how events bubble through portals (React tree, not DOM tree)
- Manage focus correctly in modals: move it in, trap it, restore it
- Use Fragments, including keyed Fragments in lists
- Pass refs between components with React 19's "ref as a prop"
- Measure elements with callback refs (and React 19 ref cleanup functions)
- Know when `flushSync` is needed and why it is rare
:::

## Portals

:::eli10 A teleporting window
Imagine your toy lives in your bedroom (its parent), but you want it displayed in the
front window so the whole street sees it. A portal teleports where the toy is
**shown**, while it still "belongs" to your bedroom: if it cries, your parents in the
bedroom still hear it.
:::

Normally a component's DOM output is placed inside its parent's DOM node. That breaks
for things that must float above everything: modals, tooltips, dropdowns, toasts. A
parent with `overflow: hidden`, `transform` or a low `z-index` stacking context will clip
or bury them.

`createPortal(children, domNode, key?)` renders `children` into **another DOM node**,
while keeping them in the **same place in the React tree**.

```jsx
import { createPortal } from "react-dom";

export function Modal({ open, onClose, children }) {
  if (!open) return null;
  return createPortal(
    <div className="backdrop" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        {children}
      </div>
    </div>,
    document.body
  );
}
```

```jsx
function Card() {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ overflow: "hidden" }}> {/* would clip a normal child */}
      <button onClick={() => setOpen(true)}>Details</button>
      <Modal open={open} onClose={() => setOpen(false)}>
        <p>I render inside document.body, not inside this card.</p>
      </Modal>
    </div>
  );
}
```

What stays the same for portal content:

- It reads **context** from its React parents (theme, auth, router all work).
- It is unmounted when the parent unmounts.
- **Events bubble to React ancestors**, as described next.

:::tip Use a dedicated container
Instead of `document.body`, many apps add `<div id="modal-root"></div>` next to the app
root in `index.html` and portal into it. It keeps the DOM tidy and makes stacking order
predictable. In SSR, `document` does not exist on the server, so only create portals
after mount (for example, behind a `mounted` state set in an effect).
:::

## Event bubbling through portals

:::eli10 The family tree beats the street address
Your cousin lives across town (a different DOM address), but at a family dinner they
still sit with your family. React events follow the **family tree** (React components),
not the street address (DOM position).
:::

An event fired inside a portal bubbles up through **React ancestors**, even though in
the real DOM the portal node is somewhere else.

```jsx
function Parent() {
  return (
    <div onClick={() => console.log("Parent saw the click")}>
      <Modal open onClose={() => {}}>
        <button>Click me</button>
      </Modal>
    </div>
  );
}
```

```text
// Clicking the button inside the modal logs:
Parent saw the click
```

This surprises people: a click inside a modal triggers an `onClick` on a card far
"behind" it, and the card's handler might open something else or close the modal.

:::warning Fixes for unwanted bubbling
- Call `e.stopPropagation()` at the portal's root element if ancestors must not hear
  its events.
- Or check `e.currentTarget.contains(e.target)` (a DOM check) in the ancestor handler.
- Native listeners added with `addEventListener` on `document` follow the **DOM**, not
  React, so "click outside" logic must account for portal content (check both the
  trigger and the portal node).
:::

:::concept Why React does this
Since React 17, React attaches its event listeners to the **root container**, not to
`document`. It catches native events there and dispatches its own synthetic events by
walking the **fiber tree** from the target fiber upward. Portal fibers are children of
their React parents in the fiber tree, so the walk naturally passes through them. This
keeps components self-contained: a `<Menu>` can listen for events from its own portal
dropdown without knowing where the dropdown is in the DOM.
:::

## Focus management in modals

:::eli10 A spotlight that follows the speaker
When a show starts on stage, the spotlight moves to the stage. When the show ends, the
spotlight goes back to where the audience was. Keyboard focus is the spotlight for
people using the keyboard or a screen reader.
:::

An accessible modal must:

1. **Move focus into** the modal when it opens (first field, or the dialog itself).
2. **Trap focus**: Tab and Shift+Tab cycle inside the modal only.
3. **Close on Escape**.
4. **Restore focus** to the element that opened it when it closes.
5. Hide the background from assistive technology (`aria-modal="true"`, or `inert` on
   the rest of the page).

### Option 1: the native `<dialog>` element (recommended)

`dialog.showModal()` gives you a top layer (no z-index fights), a backdrop, focus
moving into the dialog, an inert background, and Escape to close — for free.

```jsx
import { useEffect, useRef } from "react";

export function Dialog({ open, onClose, title, children }) {
  const ref = useRef(null);

  useEffect(() => {
    const dialog = ref.current;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby="dialog-title"
      onClose={onClose} // fires on Escape and on dialog.close()
    >
      <h2 id="dialog-title">{title}</h2>
      {children}
      <button onClick={onClose}>Close</button>
    </dialog>
  );
}
```

Modern browsers restore focus to the previously focused element when a modal dialog
closes. Because `showModal()` uses the browser's **top layer**, you usually don't need
a portal at all.

### Option 2: a custom modal with a hand-written focus trap

```jsx
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select, textarea, ' +
  '[tabindex]:not([tabindex="-1"])';

export function CustomModal({ onClose, labelId, children }) {
  const panelRef = useRef(null);

  useEffect(() => {
    const previouslyFocused = document.activeElement;
    const panel = panelRef.current;
    const first = panel.querySelector(FOCUSABLE);
    (first ?? panel).focus();

    function onKeyDown(e) {
      if (e.key === "Escape") onClose();
      if (e.key !== "Tab") return;
      const items = [...panel.querySelectorAll(FOCUSABLE)];
      if (items.length === 0) return;
      const firstEl = items[0];
      const lastEl = items[items.length - 1];
      if (e.shiftKey && document.activeElement === firstEl) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && document.activeElement === lastEl) {
        e.preventDefault();
        firstEl.focus();
      }
    }

    panel.addEventListener("keydown", onKeyDown);
    return () => {
      panel.removeEventListener("keydown", onKeyDown);
      previouslyFocused?.focus?.(); // restore focus on close
    };
  }, [onClose]);

  return createPortal(
    <div className="backdrop">
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelId}
        tabIndex={-1}
        className="modal"
      >
        {children}
      </div>
    </div>,
    document.body
  );
}
```

:::warning Effects with unstable callbacks
The effect above depends on `onClose`. If the parent passes a new inline function every
render, the effect re-runs, and focus jumps back to the first field on every parent
render. Pass a stable callback (`useCallback`), read it through `useEffectEvent`
(React 19.2, see Volume 2), or let React Compiler stabilize it.
:::

:::tip Use battle-tested primitives
Focus traps have many edge cases (iframes, shadow DOM, elements that become disabled,
nested modals). In production, prefer the native `<dialog>` or a headless library such
as Radix UI, React Aria or Headless UI. Chapter 14 covers accessibility in depth.
:::

## Fragments

:::eli10 An invisible lunch bag
You want to hand over three snacks but the rule says "one item only". A Fragment is an
invisible bag: it counts as one item, but once handed over, the bag disappears and
only the snacks remain.
:::

A component must return one node. Fragments group children **without adding a DOM
element**, which matters for tables, flex/grid layouts and valid HTML.

```jsx
function Columns() {
  return (
    <>
      <td>Name</td>
      <td>Email</td>
    </>
  );
}
// <tr><Columns /></tr> -> valid HTML: <tr><td>..</td><td>..</td></tr>
// With a <div> wrapper, the table would be invalid.
```

### Keyed Fragments

The short syntax `<>...</>` can't take a key. When mapping a list where each item
renders **several siblings**, use `<Fragment key>`:

```jsx
import { Fragment } from "react";

function Glossary({ terms }) {
  return (
    <dl>
      {terms.map(term => (
        <Fragment key={term.id}>
          <dt>{term.word}</dt>
          <dd>{term.meaning}</dd>
        </Fragment>
      ))}
    </dl>
  );
}
```

`key` is the only attribute a stable-React Fragment accepts. (Fragment refs exist as an
experimental/canary feature at the time of writing; they are not part of stable 19.2.)

:::concept Fragments and state
A Fragment is invisible in the DOM but **visible to reconciliation**. Changing
`<><Input /></>` to `<Input />` between renders changes the tree structure, and React may
reset `Input`'s state. A conditionally added wrapper (Fragment or `div`) is a classic
source of "my input lost its value" bugs.
:::

## Refs across components

Volume 2 covers `useRef` and `useImperativeHandle`. Here we focus on **passing refs
between components**.

:::eli10 Lending someone your TV remote
A ref is a remote control for a real DOM element. Sometimes a parent needs the remote
for a button that lives inside a child component. The child can hand the remote up.
:::

### React 19: `ref` is a regular prop

In React 19, function components receive `ref` as a normal prop. Just pass it on to the
DOM element:

```jsx
function TextInput({ label, ref, ...rest }) {
  return (
    <label>
      {label}
      <input ref={ref} {...rest} />
    </label>
  );
}

export function SearchForm() {
  const inputRef = useRef(null);
  return (
    <>
      <TextInput label="Search" ref={inputRef} />
      <button onClick={() => inputRef.current.focus()}>Focus search</button>
    </>
  );
}
```

### Legacy: `forwardRef`

Before React 19, `ref` was stripped from props and you had to wrap the component:

```jsx
import { forwardRef } from "react";

const TextInput = forwardRef(function TextInput({ label, ...rest }, ref) {
  return (
    <label>
      {label}
      <input ref={ref} {...rest} />
    </label>
  );
});
```

:::note forwardRef status
`forwardRef` still works in React 19 but is no longer needed for function components,
and React plans to deprecate it in a future version. A codemod can convert components.
Libraries that support React 18 still use it.
:::

### Exposing a limited API

Combine a ref prop with `useImperativeHandle` to expose methods instead of the raw DOM
node:

```jsx
function VideoPlayer({ src, ref }) {
  const videoRef = useRef(null);
  useImperativeHandle(ref, () => ({
    play: () => videoRef.current.play(),
    pause: () => videoRef.current.pause(),
  }), []);
  return <video ref={videoRef} src={src} />;
}
```

### Merging refs

When a component needs its **own** ref to a node and must also forward the parent's
ref, merge them with a callback ref:

```jsx
function mergeRefs(...refs) {
  return node => {
    const cleanups = refs.map(ref => {
      if (typeof ref === "function") return ref(node);
      if (ref) ref.current = node;
    });
    return () => {
      refs.forEach((ref, i) => {
        if (typeof cleanups[i] === "function") cleanups[i]();
        else if (typeof ref === "function") ref(null);
        else if (ref) ref.current = null;
      });
    };
  };
}

function AutoSizeTextarea({ ref, ...props }) {
  const localRef = useRef(null);
  // ...use localRef for measuring
  return <textarea ref={mergeRefs(localRef, ref)} {...props} />;
}
```

:::warning Inline callback refs run on every render
`ref={mergeRefs(a, b)}` creates a new function each render, so React detaches the old
ref and attaches the new one after every commit. That's correct but wasteful; wrap it in
`useCallback` or `useMemo` (or rely on React Compiler) if the component re-renders a lot.
:::

## Callback refs for measuring

:::eli10 A doorbell when the guest arrives
A normal ref is a mailbox: you have to go and check if something is there. A callback ref
is a doorbell: React rings it the moment the element arrives (and again when it leaves).
:::

A callback ref is a function React calls with the DOM node after it is attached.
It's the right tool when you need to **react** to a node appearing — for example to
measure it — especially if the node appears conditionally (a `useRef` + `useEffect`
would miss later mounts).

```jsx
import { useCallback, useState } from "react";

export function MeasuredBox() {
  const [height, setHeight] = useState(0);

  const measure = useCallback(node => {
    if (node !== null) setHeight(node.getBoundingClientRect().height);
  }, []);

  return (
    <>
      <div ref={measure}>
        <p>Some content of unknown height.</p>
      </div>
      <p>The box above is {Math.round(height)}px tall.</p>
    </>
  );
}
```

### React 19: cleanup functions for callback refs

In React 19, a callback ref can **return a cleanup function**. React calls it when the
node is detached, instead of calling the ref with `null`. This makes observers neat:

```jsx
function useElementSize() {
  const [size, setSize] = useState({ width: 0, height: 0 });

  const ref = useCallback(node => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });
    observer.observe(node);
    return () => observer.disconnect(); // React 19 ref cleanup
  }, []);

  return [ref, size];
}

function Panel() {
  const [ref, { width }] = useElementSize();
  return <section ref={ref}>{width > 600 ? <WideLayout /> : <NarrowLayout />}</section>;
}
```

:::warning Implicit returns in callback refs
Because returning a function now means "cleanup", TypeScript rejects
`ref={node => (instance = node)}` in React 19 types (it returns a value). Use a block
body: `ref={node => { instance = node; }}`.
:::

## `flushSync`

:::eli10 "Do it right now, not later"
React normally collects all your state changes and applies them together, like a waiter
collecting the whole table's order before going to the kitchen. `flushSync` says: "Take
this one order to the kitchen right now, I need it before I do the next thing."
:::

React batches updates and applies them later. Occasionally you need the DOM updated
**immediately**, in the same event handler, because the next line reads or uses it.

```jsx
import { flushSync } from "react-dom";

function ChatList() {
  const [messages, setMessages] = useState([]);
  const listRef = useRef(null);

  function addMessage(text) {
    flushSync(() => {
      setMessages(m => [...m, { id: crypto.randomUUID(), text }]);
    });
    // The DOM already contains the new message here
    listRef.current.lastElementChild.scrollIntoView({ behavior: "smooth" });
  }

  return (
    <ul ref={listRef}>
      {messages.map(m => <li key={m.id}>{m.text}</li>)}
    </ul>
  );
}
```

Other valid uses: integrating with non-React code that needs the DOM in sync, and
`window.print()` or `beforeprint` handlers that must see updated content.

:::warning flushSync is a last resort
It forces a synchronous render and commit, skipping batching and concurrent scheduling,
and it can hurt performance. Often a `useLayoutEffect` or `useEffect` that runs after
the render does the same job more cleanly. Calling `flushSync` inside a render or an
effect triggers a warning, because React is already rendering.
:::

## Practice

:::question Q1. A button inside a portal is clicked. Does a parent's `onClick` fire?
**Answer:** Yes, if that parent is a React ancestor of the portal. Synthetic events
bubble along the React tree, not the DOM tree. Native `addEventListener` handlers on DOM
ancestors of the original location do **not** see it, because in the DOM the portal is
elsewhere.
:::

:::question Q2. Why render modals in a portal at all?
**Answer:** Ancestors can clip or bury them: `overflow: hidden`, `transform`, `filter` or
`z-index` stacking contexts. A portal into `document.body` (or a modal root) places the
DOM at the top level while keeping React context and event bubbling. The native
`<dialog>` with `showModal()` solves the same problem via the browser's top layer.
:::

:::question Q3. List the five focus rules for an accessible modal.
**Answer:** Move focus into the modal when it opens; trap Tab/Shift+Tab inside it; close
on Escape; restore focus to the opener on close; hide/inert the background for assistive
technology (`aria-modal="true"` or `inert`). Also label it with `aria-labelledby`.
:::

:::question Q4. When do you need `<Fragment key>` instead of `<>`?
**Answer:** When mapping a list where each item returns multiple sibling elements, for
example `<dt>` + `<dd>` pairs. The short syntax can't take attributes, so you need the
explicit `Fragment` with a `key`.
:::

:::question Q5. How did passing a ref to a function component change in React 19?
**Answer:** `ref` is now a normal prop for function components, so you just destructure
it and pass it to the DOM element. Before React 19 you needed `forwardRef`, which still
works but is expected to be deprecated in the future.
:::

:::question Q6. Why use a callback ref instead of `useRef` + `useEffect` to measure a node?
**Answer:** A callback ref runs exactly when the node is attached or detached, including
when it appears later because of a condition or moves to a different node. An effect
with `[]` runs once after the first commit and would miss nodes mounted later, and an
effect cannot depend on `ref.current` reliably.
:::

:::question Q7. What does this log?
```jsx
function handleClick() {
  flushSync(() => setCount(5));
  console.log(document.getElementById("count").textContent);
}
// <span id="count">{count}</span>, count was 0
```
**Answer:** `"5"`. `flushSync` renders and commits synchronously before returning, so the
DOM is already updated. Without `flushSync`, it would log `"0"`, since the update would
be applied after the handler finishes.
:::

:::exercise Tooltip in a portal with positioning
Build a `Tooltip` that shows `text` in a portal positioned above its child on hover and
focus. Measure the trigger with a ref.

**Solution**

```jsx
import { useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

export function Tooltip({ text, children }) {
  const triggerRef = useRef(null);
  const [pos, setPos] = useState(null);
  const id = useId();

  function show() {
    const r = triggerRef.current.getBoundingClientRect();
    setPos({ top: r.top + window.scrollY - 8, left: r.left + r.width / 2 });
  }
  const hide = () => setPos(null);

  return (
    <>
      <span
        ref={triggerRef}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        aria-describedby={pos ? id : undefined}
        tabIndex={0}
      >
        {children}
      </span>
      {pos &&
        createPortal(
          <div
            id={id}
            role="tooltip"
            style={{
              position: "absolute",
              top: pos.top,
              left: pos.left,
              transform: "translate(-50%, -100%)",
            }}
          >
            {text}
          </div>,
          document.body
        )}
    </>
  );
}
```

Why it works: the trigger is measured on hover or
focus, and the tooltip is absolutely positioned in `document.body`, so no ancestor can
clip it. `aria-describedby` links the tooltip text to the trigger for screen readers.
:::

:::exercise A `useMeasure` hook with React 19 ref cleanup
Write `useMeasure()` returning `[ref, rect]` that tracks the element's width and height
with `ResizeObserver` and disconnects when the node goes away.

**Solution**

```jsx
import { useCallback, useState } from "react";

export function useMeasure() {
  const [rect, setRect] = useState({ width: 0, height: 0 });
  const ref = useCallback(node => {
    if (!node) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setRect(prev =>
        prev.width === width && prev.height === height ? prev : { width, height }
      );
    });
    ro.observe(node);
    return () => ro.disconnect();
  }, []);
  return [ref, rect];
}
```

Why it works: React calls the callback with the node on attach and calls the returned
cleanup on detach. Returning `prev` when nothing changed avoids useless re-renders.
:::

:::exercise Forward a ref and keep a local one
Build `FancyInput` that forwards `ref` to its `<input>` **and** uses its own ref to
select all text on focus. Use the React 19 ref-as-prop style.

**Solution**

```jsx
import { useCallback, useRef } from "react";

export function FancyInput({ ref, ...props }) {
  const localRef = useRef(null);

  const setRefs = useCallback(
    node => {
      localRef.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    },
    [ref]
  );

  return <input ref={setRefs} onFocus={() => localRef.current.select()} {...props} />;
}
```

Why it works: a single callback ref writes the node into both refs. `useCallback` keeps
the callback stable so React doesn't detach and re-attach on every render.
:::

:::remember
- `createPortal(children, node)` moves DOM output, not React ownership: context and
  events still follow the React tree.
- Portal events bubble to React ancestors; stop propagation where needed.
- Modals: focus in, trap, Escape, restore, inert background. Prefer native `<dialog>`
  or a headless library.
- Fragments group without DOM; use `<Fragment key>` in lists of multiple siblings.
- React 19: `ref` is a normal prop; `forwardRef` is legacy.
- Callback refs fire on attach/detach; in React 19 they can return a cleanup.
- `flushSync` forces a synchronous update; use it rarely.
:::
