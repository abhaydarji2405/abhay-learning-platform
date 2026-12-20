# useImperativeHandle: A Remote Control for Your Component

:::goals
- Understand what "imperative" means and why React usually avoids it
- Read the `useImperativeHandle` signature and its dependency array
- Expose a limited API (`focus`, `scrollToBottom`, `play`) instead of a raw DOM node
- Write it with React 19's ref-as-prop and with legacy `forwardRef`
- Type imperative handles in TypeScript
- Know when an imperative API is appropriate, and when props are the better answer
:::

## Declarative vs imperative

:::eli10 A TV with a remote
Normally in React, a parent tells a child **what** it should look like with props: "be open",
"show this text". That's like writing a wish list. React makes it happen.

Sometimes you need to tell a child to **do** something right now: "focus!", "play!", "scroll to the
bottom!". That's like pressing a button on a remote control. `useImperativeHandle` lets a child
component build its own little remote control with only the buttons it wants to give the parent.
The parent can't open the TV and fiddle with the wires.
:::

- **Declarative**: describe the result. `<Modal isOpen={true} />`.
- **Imperative**: give a command. `modalRef.current.open()`.

React prefers declarative code because it's easier to follow: the UI is a function of state.
But some browser features are inherently commands with no prop equivalent:

- Focus an input, select its text
- Scroll an element into view, scroll to a position
- Play, pause, seek a video
- Trigger an animation
- Measure a node

For these, a ref is the tool. `useImperativeHandle` decides **what** the parent receives
through that ref.

## Signature

```jsx
useImperativeHandle(ref, createHandle, dependencies?);
```

| Parameter       | Meaning                                                                |
|-----------------|------------------------------------------------------------------------|
| `ref`           | The ref your component received from its parent (the `ref` prop in React 19, or `forwardRef`'s second argument) |
| `createHandle`  | Function with no arguments that returns the object to expose           |
| `dependencies`  | Optional. Reactive values used inside `createHandle`. If omitted, the handle is recreated after every render |
| Returns         | `undefined`                                                            |

After commit, React sets `ref.current = createHandle()`. When the component unmounts (or the
handle is recreated), React sets it back to `null` first.

## Basic example (React 19)

```jsx
import { useImperativeHandle, useRef } from 'react';

function FancyInput({ ref, ...props }) {
  const inputRef = useRef(null);          // the real DOM node, kept private

  useImperativeHandle(ref, () => ({
    focus() {
      inputRef.current.focus();
    },
    clear() {
      inputRef.current.value = '';
    },
  }), []);

  return <input ref={inputRef} className="fancy" {...props} />;
}

function Form() {
  const fancyRef = useRef(null);
  return (
    <>
      <FancyInput ref={fancyRef} defaultValue="hello" />
      <button onClick={() => fancyRef.current.focus()}>Focus</button>
      <button onClick={() => fancyRef.current.clear()}>Clear</button>
      {/* fancyRef.current.style = ... → undefined: the DOM node isn't exposed */}
    </>
  );
}
```

The parent can call `focus()` and `clear()` only. It cannot change styles, remove the node, or
read attributes. That's the point: **encapsulation**.

## The same with forwardRef (React 18 and older)

```jsx
import { forwardRef, useImperativeHandle, useRef } from 'react';

// Legacy style: still works in React 19, but forwardRef is planned for deprecation
const FancyInput = forwardRef(function FancyInput(props, ref) {
  const inputRef = useRef(null);

  useImperativeHandle(ref, () => ({
    focus: () => inputRef.current.focus(),
    clear: () => { inputRef.current.value = ''; },
  }), []);

  return <input ref={inputRef} {...props} />;
});
```

The hook is identical; only how the component receives `ref` differs.

## Real-world examples

### A chat log that exposes `scrollToBottom`

```jsx
function MessageList({ messages, ref }) {
  const containerRef = useRef(null);
  const lastRef = useRef(null);

  useImperativeHandle(ref, () => ({
    scrollToBottom(behavior = 'smooth') {
      lastRef.current?.scrollIntoView({ behavior, block: 'end' });
    },
    isAtBottom() {
      const el = containerRef.current;
      return el.scrollHeight - el.scrollTop - el.clientHeight < 4;
    },
  }), []);

  return (
    <div ref={containerRef} className="messages">
      {messages.map((m, i) => (
        <p key={m.id} ref={i === messages.length - 1 ? lastRef : undefined}>{m.text}</p>
      ))}
    </div>
  );
}

function ChatWindow({ messages, onSend }) {
  const listRef = useRef(null);

  function handleSend(text) {
    onSend(text);
    // wait for React to render the new message, then scroll
    requestAnimationFrame(() => listRef.current.scrollToBottom());
  }

  return (
    <>
      <MessageList ref={listRef} messages={messages} />
      <Composer onSend={handleSend} />
    </>
  );
}
```

:::tip Use flushSync when you need the DOM right now
Instead of `requestAnimationFrame`, you can wrap the state update in `flushSync` so React commits
immediately, then call the imperative method on the next line. Only do this when the parent owns
the state being updated.
:::

### A video player with play / pause / seek

```jsx
function Player({ src, ref }) {
  const videoRef = useRef(null);

  useImperativeHandle(ref, () => ({
    play: () => videoRef.current.play(),
    pause: () => videoRef.current.pause(),
    seek: (seconds) => { videoRef.current.currentTime = seconds; },
    get currentTime() { return videoRef.current.currentTime; },   // getter
  }), []);

  return <video ref={videoRef} src={src} controls />;
}

function Lesson() {
  const playerRef = useRef(null);
  return (
    <>
      <Player ref={playerRef} src="/intro.mp4" />
      <button onClick={() => playerRef.current.seek(90)}>Jump to 1:30</button>
      <button onClick={() => alert(playerRef.current.currentTime)}>Where am I?</button>
    </>
  );
}
```

### A form that exposes `validate()` and `reset()`

```jsx
function AddressForm({ ref, onSubmit }) {
  const [values, setValues] = useState({ street: '', city: '' });
  const [errors, setErrors] = useState({});
  const streetRef = useRef(null);

  function runValidation(v) {
    const next = {};
    if (!v.street) next.street = 'Required';
    if (!v.city) next.city = 'Required';
    return next;
  }

  useImperativeHandle(ref, () => ({
    validate() {
      const result = runValidation(values);
      setErrors(result);
      if (result.street) streetRef.current.focus();
      return Object.keys(result).length === 0;
    },
    reset() {
      setValues({ street: '', city: '' });
      setErrors({});
    },
  }), [values]);  // handle reads `values`, so it's a dependency

  const set = (k) => (e) => setValues((v) => ({ ...v, [k]: e.target.value }));

  return (
    <fieldset>
      <input ref={streetRef} value={values.street} onChange={set('street')} />
      {errors.street && <small>{errors.street}</small>}
      <input value={values.city} onChange={set('city')} />
      {errors.city && <small>{errors.city}</small>}
    </fieldset>
  );
}

function Checkout() {
  const shippingRef = useRef(null);
  const billingRef = useRef(null);

  function handlePay() {
    const ok = [shippingRef, billingRef].every((r) => r.current.validate());
    if (ok) submitOrder();
  }

  return (
    <>
      <AddressForm ref={shippingRef} />
      <AddressForm ref={billingRef} />
      <button onClick={handlePay}>Pay</button>
    </>
  );
}
```

This is a legitimate use in multi-step wizards where the parent's "Next" button must trigger
validation inside each child. In many apps, though, lifting state up or using a form library
(React Hook Form, Chapter 15) is simpler.

### Exposing the DOM node **and** extra methods

Sometimes a parent needs the real node (for a positioning library) and a custom method:

```jsx
function Popover({ ref, children }) {
  const nodeRef = useRef(null);
  useImperativeHandle(ref, () => ({
    get node() { return nodeRef.current; },
    shake() {
      nodeRef.current.animate(
        [{ transform: 'translateX(0)' }, { transform: 'translateX(6px)' },
         { transform: 'translateX(-6px)' }, { transform: 'translateX(0)' }],
        { duration: 300 }
      );
    },
  }), []);
  return <div ref={nodeRef} className="popover">{children}</div>;
}
```

## TypeScript

```tsx
import { useImperativeHandle, useRef, type Ref } from 'react';

export type PlayerHandle = {
  play: () => Promise<void>;
  pause: () => void;
  seek: (seconds: number) => void;
};

type PlayerProps = { src: string; ref?: Ref<PlayerHandle> };

export function Player({ src, ref }: PlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);

  useImperativeHandle(ref, () => ({
    play: () => videoRef.current!.play(),
    pause: () => videoRef.current!.pause(),
    seek: (s) => { videoRef.current!.currentTime = s; },
  }), []);

  return <video ref={videoRef} src={src} />;
}

// parent
const playerRef = useRef<PlayerHandle>(null);
```

Export the handle type so parents can type their ref.

## How it works under the hood

:::concept useImperativeHandle is a layout effect
Internally, `useImperativeHandle` is implemented as a **layout effect** whose job is to assign
the ref:

```js
function useImperativeHandle(ref, create, deps) {
  const effectDeps = deps ? [...deps, ref] : undefined;  // ref is always a dep
  useLayoutEffect(() => {
    if (typeof ref === 'function') {
      const inst = create();
      const cleanup = ref(inst);          // callback ref (may return cleanup in 19)
      return () => {
        if (typeof cleanup === 'function') cleanup();
        else ref(null);
      };
    } else if (ref != null) {
      ref.current = create();             // object ref
      return () => { ref.current = null; };
    }
  }, effectDeps);
}
```

This explains the behaviour:

- The handle is set **during commit**, so the parent can use it in its own effects and event
  handlers, but not during render.
- Parents' layout effects run after children's, so a parent's `useLayoutEffect` can already call
  `childRef.current.focus()`.
- Without a dependency array, the handle is recreated after every render (fine, but wasteful).
- If the handle reads state (like `values` above) and you forget it in deps, the methods see
  stale values: the same stale-closure rules as effects.
:::

## When to use it, when not to

:::eli10 Remote controls are for emergencies
If you can tell the TV what to show by changing the channel number on a sticky note (props), do
that. Use the remote's buttons only for things the sticky note can't say, like "start playing now".
:::

| Good use                                              | Better without it                                   |
|-------------------------------------------------------|-----------------------------------------------------|
| `focus()`, `blur()`, `select()` on custom inputs      | `open()`/`close()` on a modal → use an `isOpen` prop |
| `scrollToBottom()`, `scrollToIndex(i)` in lists       | `setValue(x)` → make the input controlled            |
| `play()`, `pause()`, `seek()` on media                | `setTab(i)` → pass `activeTab` and `onTabChange`    |
| Triggering an animation (`shake()`)                   | Reading child data → lift state up                   |
| Wrapping a non-React widget's API                     | Anything expressible as props                        |
| Library components (design systems) exposing focus   | Passing data between siblings                        |

```jsx
// ❌ imperative where declarative is simpler
modalRef.current.open();
<Modal ref={modalRef} />

// ✅ declarative
const [isOpen, setIsOpen] = useState(false);
<Modal isOpen={isOpen} onClose={() => setIsOpen(false)} />
```

## Common mistakes

:::warning useImperativeHandle pitfalls
1. **Using it for things props can express** (open/close, values, tabs). It hides data flow.
2. **Missing dependencies** when methods read props/state → stale values.
3. **Calling handle methods during the parent's render**: `ref.current` is `null` on first render.
4. **Exposing the whole DOM node anyway** (`useImperativeHandle(ref, () => inputRef.current)`):
   then you don't need the hook; just pass `ref` straight to the element.
5. **Forgetting the ref prop in React 18 projects**: without `forwardRef`, `ref` isn't passed to
   function components before React 19 (it's stripped and you get a warning).
6. **Returning a new object without deps** and putting the handle in a parent effect's deps:
   the parent's effect re-runs every render.
:::

## Comparison with similar approaches

| Approach                         | Parent gets            | Encapsulated? | Use when                          |
|----------------------------------|------------------------|---------------|-----------------------------------|
| Pass `ref` to a DOM element      | The DOM node           | No            | Parent needs the node itself      |
| `useImperativeHandle`            | A custom object        | Yes           | Parent needs a few commands       |
| Callback props (`onX`)           | Events from the child  | Yes           | Child tells parent something happened |
| Lifting state up                 | Control over the data  | Yes           | Parent decides what the child shows |
| Context                          | Shared state/commands  | Yes           | Deeply nested children need commands |

## Practice

:::question Q1. What does `useImperativeHandle` do in one sentence?
**Answer:** It customises the value a parent receives through a ref, so instead of the raw DOM node
the parent gets an object with only the methods you choose to expose.
:::

:::question Q2. Why is the DOM node "hidden" from the parent in the FancyInput example?
**Answer:** The component attaches its own private `inputRef` to the `<input>`, and the parent's
`ref` is assigned the object returned by `createHandle`, which contains only `focus` and `clear`.
The node is never placed in the parent's ref.
:::

:::question Q3. When is `ref.current` set to the handle?
**Answer:** During the commit phase, in a layout effect. It's `null` during the parent's first
render, and available in the parent's effects and event handlers.
:::

:::question Q4. Why is `modalRef.current.open()` usually a design smell?
**Answer:** Whether a modal is open is **state** that can be expressed as a prop (`isOpen`). Making
it imperative hides the source of truth inside the child, makes the parent unable to render
based on it, and breaks the "UI is a function of state" model.
:::

:::question Q5. What happens if the handle uses `values` but deps are `[]`?
**Answer:** The handle is created once with the first render's `values`. Calling `validate()`
later reads the stale initial values. Add `values` to the dependency array (or omit deps so it's
recreated every render).
:::

:::question Q6. How do you write this in a React 18 codebase?
**Answer:** Wrap the component in `forwardRef((props, ref) => ...)` and pass the second argument
`ref` to `useImperativeHandle`. React 18 strips `ref` from props of function components, so
`forwardRef` is required there.
:::

:::exercise Searchable list with keyboard API
Create `<SearchableList items={items} ref={ref} />` exposing `focusSearch()` and
`highlight(index)`. `highlight` should scroll the item into view and mark it with
`aria-selected`.

**Solution**

```jsx
function SearchableList({ items, ref }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);
  const inputRef = useRef(null);
  const itemRefs = useRef([]);

  const visible = items.filter((i) => i.toLowerCase().includes(query.toLowerCase()));

  useImperativeHandle(ref, () => ({
    focusSearch() {
      inputRef.current.focus();
      inputRef.current.select();
    },
    highlight(index) {
      setActive(index);
      itemRefs.current[index]?.scrollIntoView({ block: 'nearest' });
    },
  }), []);

  return (
    <div>
      <input ref={inputRef} value={query} onChange={(e) => setQuery(e.target.value)} />
      <ul role="listbox">
        {visible.map((item, i) => (
          <li
            key={item}
            role="option"
            aria-selected={i === active}
            ref={(n) => { itemRefs.current[i] = n; }}
          >
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}
```

`setActive` is a stable function and refs are stable, so the handle needs no dependencies. The
parent can call `ref.current.highlight(3)` from a keyboard shortcut handler.
:::

:::exercise Wrap a third-party widget
You have a non-React `Chart` class with `new Chart(el, data)`, `.update(data)`,
`.exportPng()` and `.destroy()`. Write `<ChartView data={data} ref={ref} />` that keeps the chart
in sync with `data` declaratively and exposes only `exportPng()` imperatively.

**Solution**

```jsx
function ChartView({ data, ref }) {
  const containerRef = useRef(null);
  const chartRef = useRef(null);

  useEffect(() => {
    const chart = new Chart(containerRef.current, []);  // create once, empty
    chartRef.current = chart;
    return () => { chart.destroy(); chartRef.current = null; };
  }, []);

  useEffect(() => {
    chartRef.current?.update(data);  // runs right after creation on mount, then on change
  }, [data]);

  useImperativeHandle(ref, () => ({
    exportPng: () => chartRef.current?.exportPng(),
  }), []);

  return <div ref={containerRef} style={{ height: 300 }} />;
}
```

Data flows declaratively through the `data` prop; only the genuinely imperative action (export)
is exposed. The chart instance stays private. Effects run in the order they're declared, so on
mount the chart is created first and then filled with `data` by the second effect; no dependency
rule needs to be silenced.
:::

:::exercise Refactor imperative to declarative
Refactor this so the parent no longer needs a ref.

```jsx
function Tabs({ ref, tabs }) {
  const [active, setActive] = useState(0);
  useImperativeHandle(ref, () => ({ select: setActive }), []);
  return tabs.map((t, i) => (
    <button key={t} aria-pressed={i === active} onClick={() => setActive(i)}>{t}</button>
  ));
}
// parent: tabsRef.current.select(2)
```

**Solution**

```jsx
function Tabs({ tabs, active, onChange }) {
  return tabs.map((t, i) => (
    <button key={t} aria-pressed={i === active} onClick={() => onChange(i)}>{t}</button>
  ));
}

function Parent() {
  const [active, setActive] = useState(0);
  return (
    <>
      <Tabs tabs={['A', 'B', 'C']} active={active} onChange={setActive} />
      <button onClick={() => setActive(2)}>Go to C</button>
    </>
  );
}
```

The selected tab is state that the parent wants to control, so it becomes a controlled prop. The
parent can now also render things based on `active`, which was impossible when it was hidden
inside the child.
:::

:::remember
- `useImperativeHandle(ref, () => handle, deps)` controls what a parent's ref receives.
- Use it to expose a **small** set of commands (`focus`, `scroll`, `play`), not the DOM node.
- React 19: receive `ref` as a prop. Older React: wrap the component in `forwardRef`.
- It runs as a layout effect: the handle exists after commit, not during render.
- List every value the handle's methods read in deps, or they'll be stale.
- Prefer props and lifted state for anything declarative (open, value, selected tab).
:::
