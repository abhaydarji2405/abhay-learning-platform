# useLayoutEffect and useInsertionEffect

:::goals
- See the exact order of render, commit, insertion effects, layout effects, paint and effects
- Use `useLayoutEffect` to measure the DOM before the user sees anything
- Build a tooltip that positions itself without flicker
- Understand the cost: layout effects block painting
- Know how `useLayoutEffect` behaves with server rendering
- Understand `useInsertionEffect` and why only CSS-in-JS library authors need it
:::

## The timeline first

:::eli10 Painting a room
Imagine React is redecorating a room:

1. **Render**: React draws a plan on paper ("the sofa goes here").
2. **Commit**: workers move the furniture to match the plan. The curtains are still closed.
3. **Insertion effects**: someone hangs the wallpaper (styles) before anyone measures anything.
4. **Layout effects**: you measure the room with the curtains still closed. If the sofa doesn't
   fit, you move it now. Nobody has seen anything yet.
5. **Paint**: the curtains open. Everyone sees the room.
6. **Effects**: you do the jobs that don't change how the room looks: tell your friends, set a
   reminder, start the music.
:::

```text
 setState / first mount
        │
        ▼
 ┌─────────────┐   pure: call components, build new tree, diff
 │   RENDER    │   (can be paused/restarted in concurrent mode)
 └─────────────┘
        │
        ▼
 ┌─────────────────────────── COMMIT (synchronous, can't be interrupted) ──┐
 │ 1. useInsertionEffect cleanups + setups   (styles injected)              │
 │ 2. DOM mutations applied                  (nodes inserted/updated)       │
 │ 3. refs attached                                                          │
 │ 4. useLayoutEffect cleanups + setups      (DOM is final, not yet painted) │
 └──────────────────────────────────────────────────────────────────────────┘
        │
        ▼
   BROWSER PAINTS   ← the user sees pixels now
        │
        ▼
 useEffect cleanups + setups   (asynchronous, after paint)
```

:::note Precise ordering detail
In React's implementation, insertion effects fire during the mutation phase (with DOM mutations),
before layout effects run and before refs are attached. The key guarantee for library authors:
when `useInsertionEffect` runs, **no layout effect has had a chance to read the DOM yet**.
:::

```mermaid
flowchart LR
  A["Render"] --> B["Commit DOM changes"]
  B --> C["useInsertionEffect"]
  C --> D["Attach refs"]
  D --> E["useLayoutEffect"]
  E --> F["Browser paint"]
  F --> G["useEffect"]
```

## useLayoutEffect

### Signature

```jsx
useLayoutEffect(setup, dependencies?);
```

| Parameter      | Meaning                                                                 |
|----------------|-------------------------------------------------------------------------|
| `setup`        | Runs after DOM mutations, **before the browser paints**. May return cleanup. |
| `dependencies` | Same rules as `useEffect`                                               |
| Returns        | `undefined`                                                             |

The API is identical to `useEffect`. Only the **timing** differs.

### Basic example: measure an element

```jsx
import { useLayoutEffect, useRef, useState } from 'react';

function MeasuredBox({ children }) {
  const ref = useRef(null);
  const [height, setHeight] = useState(0);

  useLayoutEffect(() => {
    const { height } = ref.current.getBoundingClientRect();
    setHeight(height);           // re-renders synchronously, before paint
  }, [children]);

  return (
    <>
      <div ref={ref}>{children}</div>
      <p>The box above is {Math.round(height)}px tall</p>
    </>
  );
}
```

:::concept Why setState inside a layout effect causes no flicker
When a layout effect calls `setState`, React processes that update **synchronously**, re-renders,
and commits again, all before returning control to the browser. The browser only paints the final
result. With `useEffect`, the first (wrong) frame is painted, then the effect updates state and a
second frame is painted: that's the flicker.
:::

### Real-world example: a tooltip that never overflows

A tooltip wants to appear **above** its target, but if there's no room at the top of the window,
it should flip **below**. You can't know the tooltip's height until it is in the DOM.

```jsx
import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

function Tooltip({ targetRect, children }) {
  const ref = useRef(null);
  const [tooltipHeight, setTooltipHeight] = useState(0);

  useLayoutEffect(() => {
    const { height } = ref.current.getBoundingClientRect();
    setTooltipHeight(height);
  }, []);

  let top = targetRect.top - tooltipHeight - 8;     // try above
  if (top < 0) top = targetRect.bottom + 8;          // not enough room: flip below

  return createPortal(
    <div
      ref={ref}
      role="tooltip"
      style={{ position: 'fixed', left: targetRect.left, top, pointerEvents: 'none' }}
    >
      {children}
    </div>,
    document.body
  );
}

function ButtonWithTooltip({ label, tip }) {
  const btnRef = useRef(null);
  const [rect, setRect] = useState(null);

  return (
    <>
      <button
        ref={btnRef}
        onPointerEnter={() => setRect(btnRef.current.getBoundingClientRect())}
        onPointerLeave={() => setRect(null)}
      >
        {label}
      </button>
      {rect && <Tooltip targetRect={rect}>{tip}</Tooltip>}
    </>
  );
}
```

What happens on hover:

1. First render: `tooltipHeight = 0`, so the tooltip is placed with a guess.
2. Commit: the tooltip `div` is in the DOM, not painted.
3. Layout effect: measure the real height → `setTooltipHeight(42)`.
4. React re-renders synchronously with the correct `top`, commits.
5. Paint: the user sees the tooltip only in its final position.

### The flicker demo

Swap `useLayoutEffect` for `useEffect` and slow the CPU in DevTools (Performance tab → CPU 6x
slowdown). You will see the tooltip appear in the wrong place for one frame, then jump. Here is a
minimal demo you can paste into a sandbox:

```jsx
function Flicker({ useLayout }) {
  const [width, setWidth] = useState(0);
  const ref = useRef(null);
  const useSomeEffect = useLayout ? useLayoutEffect : useEffect;

  useSomeEffect(() => {
    // pretend work so the bad frame is visible
    const start = performance.now();
    while (performance.now() - start < 100) {}
    setWidth(ref.current.offsetWidth);
  }, []);

  return (
    <div ref={ref} style={{ background: width ? 'green' : 'red', color: 'white' }}>
      {width ? `Measured ${width}px` : 'NOT MEASURED YET'}
    </div>
  );
}

// <Flicker useLayout={false} /> → you see a red flash first
// <Flicker useLayout={true} />  → only green is ever painted
```

:::warning Don't choose hooks dynamically in real code
`useLayout ? useLayoutEffect : useEffect` is only safe here because the prop never changes for a
given instance. In real code, pick one hook. Changing which hook is called between renders breaks
the Rules of Hooks.
:::

### The cost: it blocks painting

Everything inside `useLayoutEffect` (and any re-render it triggers) runs before the user sees
anything. Heavy work here makes the app feel frozen. Rules of thumb:

- Read layout (`getBoundingClientRect`, `offsetWidth`, `scrollHeight`) and maybe set state once.
- Don't fetch data or do slow computations in it.
- Prefer CSS when possible: `position: sticky`, CSS anchor positioning, flexbox, `clamp()` often
  remove the need to measure at all.

:::tip Avoid layout thrashing
Reading layout forces the browser to calculate styles and layout synchronously. Reading, then
writing a style, then reading again in a loop forces repeated "reflows". Batch reads first, then
writes. Libraries like Floating UI already handle tooltip/popover positioning efficiently.
:::

### Other real uses

```jsx
// Keep a chat scrolled to the bottom when new messages arrive (no visible jump)
function ChatLog({ messages }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    el.scrollTop = el.scrollHeight;
  }, [messages.length]);
  return <div ref={ref} className="log">{messages.map(renderMessage)}</div>;
}

// Restore a textarea's auto-height before paint
function AutoGrowTextarea(props) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [props.value]);
  return <textarea ref={ref} {...props} />;
}
```

### Server-side rendering

Layout effects **never run on the server**, because there is no layout to measure. Historically
React logged a warning when a component using `useLayoutEffect` rendered on the server. React 19
removed that warning, but the underlying issue is unchanged: the server HTML is rendered without
the measured value, so the first paint after hydration can still jump.

Options:

| Option                                          | When                                  |
|-------------------------------------------------|---------------------------------------|
| Accept the initial state and render a sensible default | Small, non-critical adjustments |
| Render the component only on the client (lazy, or a `mounted` flag) | Popovers, tooltips, measurers |
| Replace measurement with CSS                    | Whenever possible                     |
| Switch to `useEffect`                           | When a one-frame jump is acceptable   |

```jsx
// Client-only rendering with a mounted flag
function ClientOnly({ children, fallback = null }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted ? children : fallback;
}
```

:::note The "isomorphic layout effect" trick
Libraries that support old React versions often write
`const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;`
to silence the old server warning. With React 19 you rarely need it, but you will see it in
library code.
:::

### When to use / when not to use

| Use `useLayoutEffect` when...                             | Use `useEffect` when...                  |
|-----------------------------------------------------------|------------------------------------------|
| You read layout and must adjust before the user sees it   | The work doesn't affect what's painted   |
| Positioning tooltips, popovers, menus by measurement      | Fetching, subscribing, logging           |
| Scroll restoration that must not jump                     | Anything slow                            |
| Synchronising DOM properties that cause visible flicker   | You're unsure (start here, switch on flicker) |

## useInsertionEffect

:::eli10 Hang the wallpaper first
Before anybody measures the room, the wallpaper must already be up, otherwise the measurements are
wrong. `useInsertionEffect` is the job "put the styles on the page" and it happens before anyone
(layout effects) measures. Only the people who make wallpaper (CSS-in-JS libraries) need it.
:::

### Signature

```jsx
useInsertionEffect(setup, dependencies?);
```

| Parameter      | Meaning                                                               |
|----------------|-----------------------------------------------------------------------|
| `setup`        | Runs before layout effects fire. Usually inserts `<style>` rules. May return cleanup. |
| `dependencies` | Same rules as `useEffect`                                             |
| Returns        | `undefined`                                                           |

### The problem it solves

Runtime CSS-in-JS libraries (styled-components, Emotion) generate CSS rules while rendering.
Where should they inject the `<style>` tag?

- **During render**: bad. Render may run many times, be thrown away in concurrent mode, and
  inserting styles during render forces the browser to recalculate styles over and over.
- **In `useLayoutEffect`**: too late. Another component's layout effect might measure an element
  **before** its styles exist, getting wrong sizes.
- **In `useInsertionEffect`**: just right. It runs after React knows the render is committed, but
  before any layout effect reads the DOM.

```jsx
// Simplified version of what a CSS-in-JS library does internally
const inserted = new Set();

function useCSS(rule) {
  const className = 'c' + hash(rule);
  useInsertionEffect(() => {
    if (!inserted.has(className)) {
      inserted.add(className);
      const style = document.createElement('style');
      style.textContent = `.${className} { ${rule} }`;
      document.head.appendChild(style);
    }
  }, [className, rule]);
  return className;
}

function Button({ children }) {
  const className = useCSS('padding: 8px 16px; border-radius: 6px;');
  return <button className={className}>{children}</button>;
}

function hash(str) {
  let h = 0;
  for (const ch of str) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return (h >>> 0).toString(36);
}
```

### Limitations

:::warning useInsertionEffect rules
- **It cannot update state.** Calling `setState` inside it is not allowed.
- **Refs are not attached yet** when it runs; you can't read DOM nodes through refs.
- It only runs on the client. On the server, libraries collect styles a different way.
- It may run before or after DOM updates of the same commit; don't rely on the DOM being updated.
- **You almost certainly don't need it in application code.** If you're not writing a styling
  library, use `useEffect` or `useLayoutEffect`.
:::

:::note The bigger picture
Many teams have moved away from runtime CSS-in-JS toward zero-runtime options (CSS Modules,
Tailwind, vanilla-extract, Panda CSS, StyleX) partly because runtime style injection competes with
concurrent rendering and Server Components. `useInsertionEffect` is the hook that makes runtime
libraries work as well as they can.
:::

## The three effect hooks compared

| Feature                    | `useInsertionEffect`        | `useLayoutEffect`           | `useEffect`               |
|----------------------------|-----------------------------|-----------------------------|---------------------------|
| Runs                       | Before layout effects       | After DOM changes, pre-paint | Usually after paint      |
| Blocks paint               | Yes                         | Yes                         | No                        |
| Can read layout            | Not reliably                | Yes                         | Yes (but user saw frame)  |
| Can set state              | **No**                      | Yes (sync re-render)        | Yes                       |
| Refs attached              | No                          | Yes                         | Yes                       |
| Runs on server             | No                          | No                          | No                        |
| Who uses it                | CSS-in-JS library authors   | Measuring, positioning      | Everyone, most of the time |

:::concept How React schedules the three kinds
Each effect hook pushes an effect object onto the fiber with a tag: `Insertion`, `Layout`, or
`Passive`. During commit React walks the tree several times:

1. **Mutation phase**: apply DOM changes; run insertion effect cleanups and setups; run layout
   effect cleanups for updated components.
2. **Layout phase**: attach refs; run layout effect setups (and class `componentDidMount` /
   `componentDidUpdate`, which have the same timing).
3. **Passive phase**: scheduled as a separate task; runs `useEffect` cleanups, then setups.

That's why `useLayoutEffect` is the true equivalent of `componentDidMount`/`componentDidUpdate`,
while `useEffect` runs a little later.
:::

## Practice

:::question Q1. Put these in order: paint, useEffect, useLayoutEffect, render, DOM mutation.
**Answer:** render → DOM mutation → useLayoutEffect → paint → useEffect. (useInsertionEffect, if
present, runs before useLayoutEffect.)
:::

:::question Q2. Why does setting state in useLayoutEffect not cause a visible flicker?
**Answer:** React processes the update synchronously and re-commits before yielding to the
browser. The browser never paints the intermediate state; it only paints the final result.
:::

:::question Q3. Why not use useLayoutEffect everywhere "to be safe"?
**Answer:** It blocks painting. Every millisecond spent inside it delays what the user sees,
making the app feel slow. It also doesn't run on the server. Use `useEffect` by default and switch
only when you see a flicker caused by measuring or adjusting layout.
:::

:::question Q4. What can't you do inside useInsertionEffect?
**Answer:** You can't update state, and refs aren't attached yet, so you can't read DOM nodes
through refs. It's meant only for inserting style rules (or similar global DOM nodes) before
layout effects run.
:::

:::question Q5. Which class lifecycle methods have the same timing as useLayoutEffect?
**Answer:** `componentDidMount` and `componentDidUpdate` (and `componentWillUnmount` for its
cleanup). They run synchronously after DOM mutations and before paint. `useEffect` runs later,
usually after paint.
:::

:::question Q6. A popover measured with useLayoutEffect jumps after hydration in an SSR app. Why?
**Answer:** Layout effects don't run on the server, so the server HTML was rendered with the
initial (unmeasured) position. After hydration the layout effect measures and moves it. Fix by
rendering the popover only on the client, using CSS positioning, or accepting the default.
:::

:::exercise Auto-fit text
Write `<FitText text={text} maxSize={48} />` that shrinks the font size until the text fits on
one line inside its container, without any visible flash of overflowing text.

**Solution**

```jsx
function FitText({ text, maxSize = 48, minSize = 10 }) {
  const ref = useRef(null);
  const [size, setSize] = useState(maxSize);

  useLayoutEffect(() => {
    const el = ref.current;
    let s = maxSize;
    el.style.fontSize = `${s}px`;
    while (el.scrollWidth > el.clientWidth && s > minSize) {
      s -= 1;
      el.style.fontSize = `${s}px`;
    }
    setSize(s);
  }, [text, maxSize, minSize]);

  return (
    <div ref={ref} style={{ whiteSpace: 'nowrap', overflow: 'hidden', fontSize: size }}>
      {text}
    </div>
  );
}
```

The loop runs before paint, so the user only ever sees the final size. Writing `style.fontSize`
directly during the loop is fine because React will set the same value on the re-render.
:::

:::exercise Dropdown that flips up
A dropdown menu opens below a button. If it would overflow the bottom of the viewport, it should
open above instead. Implement the positioning hook `useFlipPosition(anchorRef, menuRef, open)`
that returns `'below'` or `'above'`.

**Solution**

```jsx
function useFlipPosition(anchorRef, menuRef, open) {
  const [placement, setPlacement] = useState('below');

  useLayoutEffect(() => {
    if (!open) return;
    const anchor = anchorRef.current.getBoundingClientRect();
    const menu = menuRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - anchor.bottom;
    const flip = spaceBelow < menu.height && anchor.top > menu.height;
    setPlacement(flip ? 'above' : 'below');
  }, [open, anchorRef, menuRef]);

  return placement;
}

function Dropdown({ label, items }) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef(null);
  const menuRef = useRef(null);
  const placement = useFlipPosition(anchorRef, menuRef, open);

  return (
    <div style={{ position: 'relative', display: 'inline-block' }}>
      <button ref={anchorRef} onClick={() => setOpen((o) => !o)}>{label}</button>
      {open && (
        <ul
          ref={menuRef}
          style={{
            position: 'absolute',
            [placement === 'below' ? 'top' : 'bottom']: '100%',
          }}
        >
          {items.map((i) => <li key={i}>{i}</li>)}
        </ul>
      )}
    </div>
  );
}
```

The layout effect measures both elements after the menu is in the DOM and decides the placement
before paint, so the menu never flashes in the wrong spot.
:::

:::exercise Explain the bug
A teammate injects CSS in `useLayoutEffect` inside a styling hook. Another component measures its
width in its own `useLayoutEffect` and sometimes gets the wrong value. Explain why and fix it.

**Solution**

Layout effects run child-first in tree order. If the measuring component's layout effect runs
before the styling hook's layout effect, the measured element doesn't have its styles yet, so its
width is wrong. Move the style injection into `useInsertionEffect`, which is guaranteed to run
before **any** layout effect:

```jsx
function useInjectedStyle(css) {
  useInsertionEffect(() => {
    const tag = document.createElement('style');
    tag.textContent = css;
    document.head.appendChild(tag);
    return () => tag.remove();
  }, [css]);
}
```

Now all styles exist before any component measures.
:::

:::remember
- Order: render → commit (insertion effects, DOM, refs, layout effects) → paint → effects.
- `useLayoutEffect` has the same API as `useEffect` but runs before paint and blocks it.
- Use it to measure and adjust layout so the user never sees a wrong frame.
- State updates inside a layout effect are processed synchronously before paint.
- Keep layout effects tiny; prefer CSS and `useEffect` whenever possible.
- Neither runs on the server; React 19 dropped the SSR warning, but hydration jumps can remain.
- `useInsertionEffect` is for CSS-in-JS libraries: inject styles before layout effects read DOM.
- It can't set state and refs aren't attached yet when it runs.
:::
