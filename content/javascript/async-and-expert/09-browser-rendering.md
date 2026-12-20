# How the Browser Renders a Page

:::goals
- Follow the full pipeline: HTML/CSS parsing → DOM + CSSOM → render tree → layout → paint → composite
- Understand the critical rendering path and what blocks the first paint
- Load scripts correctly with `defer`, `async` and `type="module"`
- Tell reflow, repaint and composite-only changes apart, and animate cheaply
- Detect and fix layout thrashing by batching reads and writes
- Understand long tasks and INP, and use a practical performance checklist
:::

## From Bytes to Pixels

:::eli10 Building a LEGO model from instructions
The browser receives instructions (HTML) and a style guide (CSS). First it sorts the bricks into
a family tree (DOM). It reads the style guide into a lookup book (CSSOM). Then it works out
which bricks are actually visible and what colour each one is (render tree), measures where each
brick goes (layout), colours them in (paint), and finally stacks the finished layers on the
table (composite).
:::

```mermaid
flowchart LR
  H["HTML bytes"] --> D["DOM"]
  C["CSS bytes"] --> O["CSSOM"]
  D --> R["Render tree"]
  O --> R
  R --> L["Layout"]
  L --> P["Paint"]
  P --> X["Composite"]
  X --> S["Pixels on screen"]
```

### 1. Parsing HTML → DOM

The browser reads bytes → characters → tokens (`<p>`, text, `</p>`) → nodes → the **DOM** tree.
Parsing is **incremental**: the browser can start building the DOM (and even fetching images)
before the whole HTML has downloaded.

A **preload scanner** runs ahead of the main parser, spotting `<link>`, `<script>` and `<img>`
URLs to start downloads early — even while the parser is blocked.

### 2. Parsing CSS → CSSOM

CSS is parsed into the **CSSOM** (CSS Object Model): rules with selectors and declarations.
Unlike HTML, CSS can't be used partially — a later rule can override an earlier one — so the
browser needs the **complete** CSSOM before it can render. That makes CSS **render-blocking**.

### 3. Style → Render tree

The browser matches selectors to DOM nodes and computes the final style of each element
("recalculate style"). The **render tree** (Chromium calls the result the layout tree) contains
only what will be drawn:

- `display: none` elements and `<head>` are **not** in it.
- `visibility: hidden` elements **are** in it (they take up space, just invisible).
- Pseudo-elements like `::before` **are** in it, though not in the DOM.

### 4. Layout (reflow)

Computes the **geometry**: exact position and size of every box, based on the viewport, the box
model, fonts and content. Layout of one element can affect others (siblings, parents), so it can
be expensive.

### 5. Paint

Turns boxes into draw commands — text, colours, borders, shadows, images — for each **layer**.

### 6. Composite

Layers are rasterised (often on the GPU) and combined in the right order. Elements with
`transform`, `opacity` animations, `will-change`, `<video>`, `<canvas>` and others can be
promoted to their own **compositor layer**. Moving such a layer doesn't need layout or paint —
the compositor thread just shifts it.

:::concept The threads involved
In Chromium the **main thread** does JS, style, layout and paint recording. The **compositor
thread** handles scrolling and composite-only animations even while the main thread is busy —
that's why a CSS `transform` animation can stay smooth during a long JS task, but a `left`
animation freezes. **Raster threads** and the **GPU process** turn layers into pixels.
:::

## The Critical Rendering Path

The **critical rendering path** is the minimum work needed for the first paint. Shorter is
faster.

```text
Download HTML ──▶ parse ──▶ find <link rel=stylesheet> ──▶ download CSS (blocks render)
                    │
                    └─▶ find <script> (no defer/async) ──▶ STOP parsing,
                         download + run script, then continue parsing
```

What blocks:

| Resource                         | Blocks parsing?   | Blocks rendering? |
|----------------------------------|-------------------|-------------------|
| `<link rel="stylesheet">`        | No*               | **Yes**           |
| Classic `<script>` (no attrs)    | **Yes**           | Yes (indirectly)  |
| `<script defer>`                 | No                | No                |
| `<script async>`                 | No (pauses to run)| No                |
| `<script type="module">`         | No (deferred)     | No                |
| `<img>`, fonts                   | No                | No (fonts can delay text) |

\* A classic script after a stylesheet must wait for that CSS to load (it might read styles),
so CSS indirectly blocks the parser too.

:::tip Optimising the critical path
- Inline the small **critical CSS** for above-the-fold content; load the rest normally.
- Use `media` on stylesheets that don't apply now (`media="print"`) — non-matching ones don't
  block rendering.
- Preload key resources: `<link rel="preload" href="/hero.webp" as="image">`.
- Preconnect to critical third-party origins: `<link rel="preconnect" href="https://cdn.x">`.
- Use `font-display: swap` (or `optional`) so text shows while fonts load.
:::

## Script Loading: `defer`, `async`, `module`

:::eli10 Three kinds of helpers at a party
- A **normal script** stops the party: "Everyone freeze until I've finished my speech!"
- An **async** script talks as soon as it arrives, interrupting whatever is happening, in
  whatever order helpers arrive.
- A **defer** script waits politely until the room is set up, then speaks — in the order they
  were listed.
:::

```html
<!-- blocks parsing while downloading AND running -->
<script src="a.js"></script>
<!-- downloads in parallel, runs ASAP, any order -->
<script src="b.js" async></script>
<!-- downloads in parallel, runs after parsing, in order -->
<script src="c.js" defer></script>
<!-- deferred by default; strict mode; can use import -->
<script type="module" src="d.js"></script>
```

```text
Legend:  = parsing   . parser paused   # downloading   R running

Classic:  parse ====.........=========
          fetch     ######
          run             RR

async:    parse =========..==========
          fetch ######
          run            RR           (runs the moment it arrives)

defer:    parse =====================
          fetch ######
          run                         RR  (after parsing, before DOMContentLoaded)
```

| Attribute     | Download   | Runs when                     | Order kept? | Use for                  |
|---------------|------------|-------------------------------|-------------|--------------------------|
| none          | blocking   | immediately                   | yes         | rarely (legacy)          |
| `async`       | parallel   | as soon as downloaded         | **no**      | independent: analytics   |
| `defer`       | parallel   | after parsing, before DCL     | yes         | your app scripts         |
| `module`      | parallel   | like `defer` (or `async` if set) | yes      | modern app code          |

:::note DOMContentLoaded vs load
`DOMContentLoaded` fires when the HTML is parsed and **deferred scripts** have run (it doesn't
wait for images or async scripts). `load` fires after everything — images, iframes, async
scripts — has finished loading.
:::

## Reflow, Repaint and Composite-Only Changes

:::eli10 Rearranging a room
- **Reflow (layout):** you move the sofa, so the table, the lamp and the rug all have to shift
  too. Lots of work.
- **Repaint:** you repaint the sofa red. Nothing moves; just new colour.
- **Composite-only:** the sofa is on a rolling platform; you just slide the whole platform. No
  measuring, no painting.
:::

| What you change                                  | Layout | Paint | Composite |
|--------------------------------------------------|:------:|:-----:|:---------:|
| Geometry: `width`, `top`, `margin`, add nodes    | ✔      | ✔     | ✔         |
| Looks: `color`, `background`, `box-shadow`      |        | ✔     | ✔         |
| `transform`, `opacity` (on its own layer)        |        |       | ✔         |

```css
/* Janky: animates layout every frame */
.slide-bad { transition: left 300ms; }
.slide-bad.open { left: 300px; }

/* Smooth: compositor only */
.slide-good { transition: transform 300ms; }
.slide-good.open { transform: translateX(300px); }
```

:::tip Animate only `transform` and `opacity`
These can run on the compositor thread at 60–120 fps even if JavaScript is busy. Use
`will-change: transform` sparingly to promote an element **before** an animation starts — every
layer costs GPU memory, so don't put it on everything. CSS `contain: layout paint` and
`content-visibility: auto` also limit how much work changes can cause.
:::

## Layout Thrashing (Forced Synchronous Layout)

:::eli10 Measuring while building
Imagine building a tower and after every single brick you stop and measure the whole tower with
a tape measure. Building takes forever. Better: place all bricks, then measure once.
:::

Normally the browser is lazy: you change styles, and it recalculates layout **once**, later,
before painting. But if you **read** a layout property after **writing** styles, the browser must
calculate layout **right now** to give you a correct answer. That's a **forced synchronous
layout**. Doing it in a loop is **layout thrashing**.

Properties that force layout when read include: `offsetWidth/Height/Top/Left`,
`clientWidth/Height`, `scrollTop/Height`, `getBoundingClientRect()`, `getComputedStyle()`
(for layout values), `innerText`, `focus()`, `scrollIntoView()`.

```js
// BAD: write → read → write → read ... forces layout on every iteration
const boxes = document.querySelectorAll('.box');
for (const box of boxes) {
  const width = box.parentElement.offsetWidth;   // READ (forces layout)
  box.style.width = width / 2 + 'px';            // WRITE (invalidates layout)
}
```

```js
// GOOD: all reads first, then all writes → one layout
const widths = Array.from(boxes, (box) => box.parentElement.offsetWidth); // reads
boxes.forEach((box, i) => {
  box.style.width = widths[i] / 2 + 'px';                                // writes
});
```

:::concept Batching across components
In a large app, different components read and write at different times. Libraries like
**fastdom** queue reads and writes and flush them in rAF: all reads first, then all writes.
`ResizeObserver` and `IntersectionObserver` give you measurements without forcing layout,
because the browser delivers them at a point where layout is already up to date. DevTools'
Performance panel marks forced layouts with a purple bar and a red triangle "Forced reflow"
warning.
:::

## `requestAnimationFrame` for Visual Work

`requestAnimationFrame` (covered in the event loop chapter) is the right place for visual
updates: it runs right before style/layout/paint, once per frame.

```js
// Smooth progress bar driven by time, not by how often callbacks fire
function animateProgress(el, duration) {
  const start = performance.now();
  function frame(now) {
    const t = Math.min((now - start) / duration, 1);
    el.style.transform = `scaleX(${t})`;            // composite-only
    if (t < 1) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
```

Read-then-write in rAF to avoid thrashing:

```js
let scheduled = false;
window.addEventListener('scroll', () => {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(() => {
    scheduled = false;
    const y = window.scrollY;                       // read once
    header.classList.toggle('shrunk', y > 80);      // write
  });
}, { passive: true });
```

## Long Tasks and INP

:::eli10 The busy shop assistant
You press the bell at a shop counter. If the assistant is in the middle of a 10-minute job, you
wait 10 minutes before they even look at you. A **long task** is that 10-minute job. **INP**
measures how long customers wait after pressing the bell until they see a response.
:::

- A **long task** is any task taking **more than 50 ms** on the main thread. While it runs,
  the page can't respond to input or paint.
- **INP (Interaction to Next Paint)** is a Core Web Vital (replaced FID in March 2024). It
  measures, for clicks, taps and key presses, the time from the input to the next frame being
  painted, and reports roughly the worst one over the page's life. **Good: ≤ 200 ms.**

An interaction's latency has three parts:

```text
input ─▶ [ input delay ] ─▶ [ processing ] ─▶ [ presentation delay ] ─▶ paint
          main thread busy     your event        style, layout,
          with other tasks     listeners run     paint
```

How to improve INP:

1. **Reduce input delay:** break up long tasks so input can be handled sooner.
2. **Reduce processing time:** do less in handlers; defer non-urgent work.
3. **Reduce presentation delay:** keep DOM small, avoid huge re-renders and layout thrashing.

```js
// Show feedback first, defer the heavy part until after the next paint
button.addEventListener('click', async () => {
  button.disabled = true;
  spinner.hidden = false;                      // visual feedback
  await yieldToMain();                         // let the browser paint now
  const result = heavyComputation();           // or move to a Web Worker
  render(result);
});

function yieldToMain() {
  if (globalThis.scheduler?.yield) return scheduler.yield();
  return new Promise((resolve) => setTimeout(resolve, 0));
}
```

:::tip In React
React 18+'s concurrent rendering does this for you for state updates marked with
`startTransition` / `useTransition` / `useDeferredValue`: it renders in small chunks and yields
to the browser, so typing stays responsive while a big list re-renders.
:::

### Other Core Web Vitals

| Metric | Measures                        | Good      | Common fixes                                 |
|--------|---------------------------------|-----------|----------------------------------------------|
| LCP    | Largest content paint (loading) | ≤ 2.5 s   | Optimise hero image, preload, fast server    |
| INP    | Responsiveness                  | ≤ 200 ms  | Break long tasks, smaller handlers, workers  |
| CLS    | Layout shift (visual stability) | ≤ 0.1     | Set image sizes, reserve space for ads/embeds|

## Practical Performance Checklist

**Loading**

- Use `defer` or `type="module"` for scripts; `async` only for independent third parties.
- Code-split by route; lazy-load below-the-fold components (`import()`).
- Compress (Brotli), cache with hashed filenames + long `Cache-Control`.
- Optimise images: modern formats (AVIF/WebP), `srcset`/`sizes`, `loading="lazy"` below the
  fold, `fetchpriority="high"` on the LCP image.
- Always set `width`/`height` (or `aspect-ratio`) on media to avoid layout shift.
- Preconnect/preload only what's truly critical.

**Runtime**

- Keep main-thread tasks under 50 ms; yield in long loops; move heavy CPU work to workers.
- Animate `transform`/`opacity`; avoid animating layout properties.
- Batch DOM reads and writes; avoid forced layouts in loops.
- Debounce/throttle high-frequency handlers; use passive listeners for scroll/touch.
- Virtualise long lists (render only visible rows).
- Reduce DOM size (Lighthouse warns above ~1,400 nodes).
- Use `content-visibility: auto` for long off-screen sections.

**Measure**

- Lab: Lighthouse, DevTools Performance panel (look for red long tasks and purple layout).
- Field: `web-vitals` library or CrUX; real users on real devices are what count.

## Practice

:::question Q1. Why is CSS render-blocking but images are not?
**Answer:** Rendering without the final CSS would show unstyled content and then re-render
(a "flash of unstyled content"), and later rules can change earlier ones, so the browser waits
for the complete CSSOM. Images don't change the layout of other content if sized correctly, so
the page can render and fill them in later.
:::

:::question Q2. What's the difference between `defer` and `async`?
**Answer:** Both download in parallel without blocking parsing. `async` runs as soon as the file
arrives, in any order, possibly before parsing ends. `defer` runs after parsing finishes, in
document order, before `DOMContentLoaded`. Use `defer` for app code, `async` for independent
scripts like analytics.
:::

:::question Q3. Which is cheaper to animate: `left` or `transform: translateX()`? Why?
**Answer:** `transform`. Changing `left` triggers layout, paint and composite every frame on
the main thread. `transform` on a composited layer only needs the compositor to move the layer,
which can happen off the main thread.
:::

:::question Q4. What is layout thrashing?
**Answer:** Alternating DOM writes and layout reads (like `offsetWidth`) in a loop, forcing the
browser to recalculate layout synchronously each time. Fix by batching all reads, then all
writes, or by scheduling them in `requestAnimationFrame`.
:::

:::question Q5. Is a `visibility: hidden` element in the render tree? And `display: none`?
**Answer:** `visibility: hidden` is in the render tree (it takes space, just isn't painted).
`display: none` is not in the render tree at all and takes no space.
:::

:::question Q6. What is INP and what's a good value?
**Answer:** Interaction to Next Paint: the time from a user interaction (click, tap, key) to the
next frame painted, taking roughly the worst interaction over the page visit. Good is
≤ 200 ms; poor is > 500 ms. It replaced FID as a Core Web Vital in March 2024.
:::

:::question Q7. Why can a CSS transform animation stay smooth while JS blocks the main thread?
**Answer:** Composite-only animations of `transform` and `opacity` can be run by the compositor
thread, which doesn't wait for the main thread. Animations of layout properties need the main
thread and freeze when it's busy.
:::

:::exercise Fix the thrashing
Rewrite this so it causes only one layout:

```js
items.forEach((item) => {
  item.style.height = item.scrollHeight + 'px';
  item.classList.add('expanded');
});
```

**Solution**

```js
const heights = items.map((item) => item.scrollHeight);     // all reads
items.forEach((item, i) => {                                 // all writes
  item.style.height = heights[i] + 'px';
  item.classList.add('expanded');
});
```

In the original, reading `scrollHeight` after the previous item's write forced a fresh layout
each iteration. Now there's one layout for all reads, and the writes are batched until the next
frame.
:::

:::exercise A tiny read/write scheduler
Write `measure(fn)` and `mutate(fn)` that queue callbacks and run all measures, then all
mutates, in the next animation frame.

**Solution**

```js
const reads = [];
const writes = [];
let scheduled = false;

function schedule() {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(() => {
    scheduled = false;
    const r = reads.splice(0);
    const w = writes.splice(0);
    r.forEach((fn) => fn());       // all reads first: one layout at most
    w.forEach((fn) => fn());       // then all writes
    if (reads.length || writes.length) schedule(); // queued during flush
  });
}

export const measure = (fn) => { reads.push(fn); schedule(); };
export const mutate = (fn) => { writes.push(fn); schedule(); };

// usage
measure(() => {
  const h = panel.offsetHeight;
  mutate(() => { other.style.height = h + 'px'; });
});
```

This is the core idea of the fastdom library.
:::

:::exercise Chunk a big render
You must append 20,000 rows to a table. Write `appendInChunks(tbody, rows, chunkSize)` that adds
rows in chunks, yielding between chunks so the page stays responsive.

**Solution**

```js
async function appendInChunks(tbody, rows, chunkSize = 500) {
  for (let i = 0; i < rows.length; i += chunkSize) {
    const fragment = document.createDocumentFragment();
    for (const row of rows.slice(i, i + chunkSize)) {
      const tr = document.createElement('tr');
      for (const cell of row) {
        const td = document.createElement('td');
        td.textContent = cell;
        tr.append(td);
      }
      fragment.append(tr);
    }
    tbody.append(fragment);
    await new Promise((r) => setTimeout(r, 0));   // yield: input + paint can happen
  }
}
```

For truly large data, **virtualisation** (only rendering visible rows) is better than chunking,
because it keeps the DOM small.
:::

:::remember
- Pipeline: **DOM + CSSOM → render tree → layout → paint → composite**.
- CSS is **render-blocking**; classic scripts are **parser-blocking**.
- Use `defer` / `type="module"` for app scripts, `async` for independent ones.
- **Layout** (geometry) > **paint** (pixels) > **composite** (layers) in cost; animate
  `transform` and `opacity`.
- Reading layout after writing styles forces a **synchronous layout**; batch reads then writes.
- `requestAnimationFrame` = visual updates right before paint.
- Long tasks (> 50 ms) hurt **INP**; yield, shrink handlers, use workers. Good INP ≤ 200 ms.
:::
