# useRef: A Box React Doesn't Watch

:::goals
- Understand a ref as a mutable box that survives renders but never triggers one
- Use DOM refs to focus, scroll, measure and play media
- Store timer ids, previous values and other "instance variables"
- Choose correctly between a ref and state
- Use callback refs, including React 19 ref cleanup functions
- Pass `ref` as a normal prop (React 19) and recognise `forwardRef` as legacy
- Know why you must not read or write `ref.current` during render
:::

## The idea

:::eli10 A secret pocket
`useState` is like a notice board: when you change it, everyone looks again (the component
re-renders). `useRef` is like a secret pocket in your jacket. You can put anything in it, take it
out, change it, and nobody looks again. The pocket stays with you every time you redraw, but
changing what's inside makes no noise.
:::

## Signature

```jsx
const ref = useRef(initialValue);
```

| Part            | What it is                                                         |
|-----------------|--------------------------------------------------------------------|
| `initialValue`  | Value of `ref.current` on the first render; ignored afterwards     |
| Returns         | A plain object `{ current: initialValue }` with the **same identity** on every render |
| `ref.current`   | Read and write freely (outside render); changing it does **not** re-render |

:::note TypeScript and React 19
In React 19's types, `useRef` requires an argument. Use `useRef<HTMLInputElement>(null)` for DOM
refs (its type is `RefObject<HTMLInputElement | null>`) and `useRef<number | undefined>(undefined)`
for mutable values. All refs are mutable in React 19 types; the old read-only `RefObject`
distinction was removed.
:::

## Two jobs of a ref

1. **Point at a DOM node** (or a component's imperative handle).
2. **Remember a value** that shouldn't trigger a re-render: timer ids, previous values,
   "is mounted" flags, the latest callback, an external library instance.

## Job 1: DOM refs

Pass the ref object to a JSX element's `ref` attribute. React sets `ref.current` to the DOM node
after it's created and back to `null` when it's removed.

### Focus an input

```jsx
import { useRef } from 'react';

function SearchBar() {
  const inputRef = useRef(null);

  return (
    <>
      <input ref={inputRef} placeholder="Search…" />
      <button onClick={() => inputRef.current.focus()}>Focus search</button>
    </>
  );
}
```

### Scroll to an item

```jsx
function Gallery({ images }) {
  const listRef = useRef(null);

  function scrollToIndex(index) {
    const node = listRef.current.querySelectorAll('li')[index];
    node.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
  }

  return (
    <>
      <nav>
        {images.map((img, i) => (
          <button key={img.id} onClick={() => scrollToIndex(i)}>{i + 1}</button>
        ))}
      </nav>
      <ul ref={listRef} className="carousel">
        {images.map((img) => (
          <li key={img.id}><img src={img.src} alt={img.alt} /></li>
        ))}
      </ul>
    </>
  );
}
```

### Play and pause media

```jsx
function VideoPlayer({ src }) {
  const videoRef = useRef(null);
  const [playing, setPlaying] = useState(false);

  function toggle() {
    const next = !playing;
    setPlaying(next);
    if (next) videoRef.current.play();
    else videoRef.current.pause();
  }

  return (
    <>
      <video
        ref={videoRef}
        src={src}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
      />
      <button onClick={toggle}>{playing ? 'Pause' : 'Play'}</button>
    </>
  );
}
```

### Measure a node

```jsx
function useElementWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      setWidth(entry.contentRect.width);
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);

  return [ref, width];
}

function Card() {
  const [ref, width] = useElementWidth();
  return <div ref={ref}>{width > 400 ? <WideLayout /> : <NarrowLayout />}</div>;
}
```

:::tip When is ref.current set?
React sets DOM refs during the **commit** phase, after DOM mutations and before layout effects.
So refs are available in event handlers, `useLayoutEffect` and `useEffect`, but **not** during the
first render (they're still `null`).
:::

## Job 2: remembering values

### Timer ids

```jsx
function Stopwatch() {
  const [startTime, setStartTime] = useState(null);
  const [now, setNow] = useState(null);
  const intervalRef = useRef(null);   // the id doesn't affect what's shown

  function handleStart() {
    setStartTime(Date.now());
    setNow(Date.now());
    clearInterval(intervalRef.current);
    intervalRef.current = setInterval(() => setNow(Date.now()), 10);
  }

  function handleStop() {
    clearInterval(intervalRef.current);
  }

  const seconds = startTime && now ? (now - startTime) / 1000 : 0;

  return (
    <>
      <h1>{seconds.toFixed(3)}s</h1>
      <button onClick={handleStart}>Start</button>
      <button onClick={handleStop}>Stop</button>
    </>
  );
}
```

If `intervalRef` were a normal `let` variable, it would reset on each render and `handleStop`
couldn't find the id. If it were state, setting it would cause a useless re-render.

### Previous value

```jsx
function usePrevious(value) {
  const ref = useRef(undefined);
  useEffect(() => {
    ref.current = value;       // update AFTER render
  }, [value]);
  return ref.current;          // returns value from the previous committed render
}

function Price({ amount }) {
  const prev = usePrevious(amount);
  const trend = prev === undefined ? '' : amount > prev ? '▲' : amount < prev ? '▼' : '';
  return <span>{amount} {trend}</span>;
}
```

:::warning This classic usePrevious reads a ref during render
`return ref.current` during render technically breaks the "don't read refs during render" rule
and the React Compiler's lint rule flags it. It works in practice for display purposes, but the
**state-based** version is the one that's safe under concurrent rendering:

```jsx
function usePrevious(value) {
  const [current, setCurrent] = useState(value);
  const [previous, setPrevious] = useState(undefined);
  if (value !== current) {          // adjust during render (Chapter 2 pattern)
    setPrevious(current);
    setCurrent(value);
  }
  return previous;
}
```

Chapter 14 discusses both versions.
:::

### Latest callback (the "latest ref" pattern)

```jsx
function useLatest(value) {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;   // keep it fresh after each commit
  });
  return ref;
}
```

This pattern lets long-lived subscriptions call the newest callback without re-subscribing. In
React 19.2, `useEffectEvent` is the official replacement for most uses (Chapter 13).

### Instance of a non-React library

```jsx
function MapView({ center, zoom }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);       // the Map instance lives here

  useEffect(() => {
    const map = new MapLibrary(containerRef.current, { center, zoom });
    mapRef.current = map;
    return () => {
      map.destroy();
      mapRef.current = null;
    };
  }, []);                            // create once

  useEffect(() => {
    mapRef.current?.setView(center, zoom);   // sync props into the instance
  }, [center, zoom]);

  return <div ref={containerRef} style={{ height: 400 }} />;
}
```

## Refs vs state

| Question                                      | `useRef`                    | `useState`                 |
|-----------------------------------------------|-----------------------------|----------------------------|
| Survives re-renders?                          | Yes                         | Yes                        |
| Changing it re-renders?                       | **No**                      | Yes                        |
| Mutable?                                      | Yes: `ref.current = x`      | No: call `setX(x)`         |
| Value updates...                              | Immediately                 | On the next render (snapshot) |
| Safe to read during render?                   | **No** (except lazy init)   | Yes                        |
| Use for                                       | DOM nodes, timers, instance values | Anything shown on screen |

:::tip The one question
**"Does the screen need to change when this value changes?"** Yes → state. No → ref.
:::

```jsx
// Demonstrates the difference
function Compare() {
  const [stateCount, setStateCount] = useState(0);
  const refCount = useRef(0);

  return (
    <>
      <button onClick={() => setStateCount(stateCount + 1)}>
        state: {stateCount}       {/* updates on screen */}
      </button>
      <button onClick={() => { refCount.current++; console.log(refCount.current); }}>
        ref (see console)         {/* number grows in console, screen doesn't change */}
      </button>
    </>
  );
}
```

:::concept How useRef works inside React
On mount, `useRef` creates `{ current: initialValue }` and stores that object in the hook's
`memoizedState`. On updates it simply returns the same object. That's it. You could almost write
it as:

```js
function useRef(initialValue) {
  const [ref] = useState(() => ({ current: initialValue }));
  return ref;
}
```

The object is never replaced, and React never looks at `.current` to decide anything, which is
why mutating it doesn't schedule a render.
:::

## Don't read or write refs during render

Rendering must be **pure**: same props and state in, same JSX out. A ref's value can change
without React knowing, so reading it during render makes output unpredictable, especially in
concurrent rendering where React may render a component several times before committing.

```jsx
function Bad() {
  const renders = useRef(0);
  renders.current++;                 // ❌ write during render
  return <p>Rendered {renders.current} times</p>;  // ❌ read during render
}
```

In StrictMode the component renders twice, so the number jumps by 2. In concurrent rendering,
renders that are thrown away still increment it.

Allowed places to read/write refs: **event handlers and effects**.

The one exception is **lazy initialisation**, which is deterministic:

```jsx
function VideoPlayer() {
  const playerRef = useRef(null);
  if (playerRef.current === null) {
    playerRef.current = new ExpensivePlayer();  // ✅ runs once, same result every time
  }
  // ...
}
```

`useRef(new ExpensivePlayer())` would construct a player on **every** render and throw it away.
The `if (ref.current === null)` pattern avoids that.

## Callback refs

Instead of a ref object, you can pass a **function** to the `ref` attribute. React calls it with
the DOM node when it's attached, and (before React 19) with `null` when it's detached.

```jsx
function AutoFocusInput() {
  return <input ref={(node) => node?.focus()} />;
}
```

Callback refs shine when:

- You need to run code when a node appears (measure, observe, focus).
- You render a **list** of items and need a ref for each one.
- The node may change (conditional rendering) and you need to know.

### A ref for every item in a list

```jsx
function CatList({ cats }) {
  const itemsRef = useRef(new Map());

  function scrollToCat(id) {
    itemsRef.current.get(id)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  return (
    <>
      {cats.map((c) => (
        <button key={c.id} onClick={() => scrollToCat(c.id)}>{c.name}</button>
      ))}
      <ul>
        {cats.map((cat) => (
          <li
            key={cat.id}
            ref={(node) => {
              itemsRef.current.set(cat.id, node);
              return () => itemsRef.current.delete(cat.id);  // React 19 cleanup
            }}
          >
            <img src={cat.imageUrl} alt={cat.name} />
          </li>
        ))}
      </ul>
    </>
  );
}
```

## Ref cleanup functions (React 19)

React 19 lets a callback ref **return a cleanup function**, just like an effect. React calls the
cleanup when the element is removed (or when the callback ref changes).

```jsx
function ObservedBox() {
  const [visible, setVisible] = useState(false);

  // stable callback ref: created once, so the observer isn't rebuilt every render
  const observe = useCallback((node) => {
    const observer = new IntersectionObserver(([entry]) => {
      setVisible(entry.isIntersecting);
    });
    observer.observe(node);
    return () => observer.disconnect();   // React 19: cleanup on detach
  }, []);

  return <div ref={observe}>{visible ? 'In view' : 'Out of view'}</div>;
}
```

| Behaviour                          | Before React 19              | React 19+                                   |
|------------------------------------|------------------------------|---------------------------------------------|
| On attach                          | `ref(node)`                  | `ref(node)`                                 |
| On detach (no cleanup returned)    | `ref(null)`                  | `ref(null)` (still supported)               |
| On detach (cleanup returned)       | n/a                          | cleanup runs, `ref(null)` is **not** called |

:::warning Inline callback refs run again when the function changes
An inline arrow is a new function every render. React detaches the old callback (cleanup or
`ref(null)`) and attaches the new one (`ref(node)`) on every render. For cheap work that's fine.
For expensive work (observers, libraries), make the callback stable with `useCallback` or move
the logic into an effect with a ref object.
:::

:::note TypeScript gotcha with implicit returns
Because a callback ref can now return a cleanup, TypeScript rejects
`ref={(node) => (instance = node)}`, since that returns the assignment. Use a block body:
`ref={(node) => { instance = node; }}`.
:::

## Passing refs to your own components

### React 19: `ref` is just a prop

```jsx
// React 19+: function components receive ref as a regular prop
function TextInput({ label, ref, ...rest }) {
  return (
    <label>
      {label}
      <input ref={ref} {...rest} />
    </label>
  );
}

function Form() {
  const nameRef = useRef(null);
  return (
    <>
      <TextInput label="Name" ref={nameRef} />
      <button onClick={() => nameRef.current.focus()}>Edit name</button>
    </>
  );
}
```

### Before React 19: `forwardRef` (legacy)

```jsx
import { forwardRef } from 'react';

// Legacy API: still works in React 19, but planned for deprecation
const TextInput = forwardRef(function TextInput({ label, ...rest }, ref) {
  return (
    <label>
      {label}
      <input ref={ref} {...rest} />
    </label>
  );
});
```

| Topic                      | `forwardRef` (≤ 18)                 | ref as prop (19+)                    |
|----------------------------|-------------------------------------|--------------------------------------|
| How the component gets ref | Second argument `(props, ref)`      | `props.ref`                          |
| Wrapping needed            | Yes                                 | No                                   |
| TypeScript                 | `forwardRef<HTMLInputElement, Props>` | `ref?: React.Ref<HTMLInputElement>` in props |
| Status                     | Legacy; a codemod migrates it       | Recommended                          |

:::note Class components are different
`ref` on a **class** component still gives you the class instance, and `ref` is not passed to
it as a prop. The "ref as prop" change applies to function components.
:::

## Common mistakes

:::warning useRef pitfalls
1. **Expecting a re-render** after `ref.current = x`. Refs are silent; use state for UI.
2. **Reading `ref.current` during render** to decide what to show.
3. **Using a DOM ref during the first render** (it's `null` until commit).
4. **`useRef(expensive())`** constructs on every render; use the `null` check pattern.
5. **Putting `ref.current` in a dependency array.** It's mutable; React won't notice changes.
   Use a callback ref or state instead.
6. **Reading `ref.current` in an effect cleanup** for a DOM node: it may already point at a new
   node or `null`. Copy it into a variable inside the effect.
7. **Manipulating DOM that React manages** (removing children React rendered). Only modify DOM
   React doesn't control, or non-destructive things like focus and scroll.
:::

```jsx
// Mistake 6 fixed: capture the node in the effect
useEffect(() => {
  const node = ref.current;          // captured now
  node.addEventListener('scroll', onScroll);
  return () => node.removeEventListener('scroll', onScroll);
}, [onScroll]);
```

## When to use, when not to

| Use `useRef` for...                                 | Don't use it for...                        |
|-----------------------------------------------------|--------------------------------------------|
| Focusing, scrolling, measuring, media control       | Data shown on screen (use state)           |
| Interval/timeout ids, AbortControllers, sockets     | Values computed from props (derive)        |
| Instances of non-React libraries                    | Avoiding dependency arrays (use `useEffectEvent`) |
| Flags that don't affect output                      | Reading during render                      |
| Exposing a DOM node to a parent (ref as prop)       | Driving declarative UI imperatively        |

## useRef compared with similar tools

| Tool                    | Persists? | Re-renders? | Notes                                 |
|-------------------------|-----------|-------------|---------------------------------------|
| `useRef`                | Yes       | No          | Mutable box                           |
| `useState`              | Yes       | Yes         | Immutable snapshot per render         |
| Module-level `let`      | Yes       | No          | **Shared by all instances**: usually a bug |
| `createRef()`           | No        | No          | Creates a new ref each call: for classes |
| `useImperativeHandle`   | n/a       | n/a         | Customises what a parent's ref receives |
| Callback ref            | n/a       | No          | Runs code when a node attaches/detaches |

## Practice

:::question Q1. What does the screen show after clicking the button three times?
```jsx
function C() {
  const count = useRef(0);
  return <button onClick={() => count.current++}>{count.current}</button>;
}
```
**Answer:** It still shows `0`. `count.current` becomes 3, but changing a ref never triggers a
re-render, so the screen isn't updated. If something else re-renders the component later, it would
show 3.
:::

:::question Q2. When should a value live in a ref instead of state?
**Answer:** When it must survive re-renders but changing it should not change what's on screen,
for example timer ids, AbortControllers, DOM nodes, library instances, or the latest callback.
If the UI depends on it, use state.
:::

:::question Q3. Why is `ref.current` null in this log?
```jsx
function A() {
  const ref = useRef(null);
  console.log(ref.current);
  return <div ref={ref} />;
}
```
**Answer:** During the first render the `<div>` doesn't exist yet. React attaches DOM refs during
commit, after render. Read it in an effect or event handler instead.
:::

:::question Q4. What changed about refs in React 19?
**Answer:** (1) Function components receive `ref` as a normal prop, so `forwardRef` is no longer
needed (and is planned for deprecation). (2) Callback refs can return a cleanup function, called
when the element detaches. (3) In TypeScript, `useRef` requires an argument and all ref objects
are mutable.
:::

:::question Q5. Why is a module-level variable a bad replacement for useRef?
**Answer:** A module-level variable is shared by **every instance** of the component (and every
user on a server). Two `<Stopwatch />` components would overwrite each other's timer id. A ref is
per component instance.
:::

:::question Q6. What's wrong with `useEffect(() => {...}, [ref.current])`?
**Answer:** React compares deps only when the component re-renders, and changing `ref.current`
doesn't cause a re-render. So the effect won't run when the ref changes, and the value used may
be stale. Use a callback ref (which runs when the node changes) or store the node in state.
:::

:::exercise OTP input with auto-advance
Build a 6-box one-time-code input. Typing a digit moves focus to the next box; Backspace in an
empty box moves to the previous one. Use a list of refs.

**Solution**

```jsx
function OtpInput({ length = 6, onComplete }) {
  const [values, setValues] = useState(() => Array(length).fill(''));
  const inputs = useRef([]);

  function handleChange(i, e) {
    const digit = e.target.value.replace(/\D/g, '').slice(-1);
    const next = values.with(i, digit);
    setValues(next);
    if (digit && i < length - 1) inputs.current[i + 1].focus();
    if (next.every(Boolean)) onComplete?.(next.join(''));
  }

  function handleKeyDown(i, e) {
    if (e.key === 'Backspace' && !values[i] && i > 0) {
      inputs.current[i - 1].focus();
    }
  }

  return (
    <div role="group" aria-label="One-time code">
      {values.map((v, i) => (
        <input
          key={i}
          ref={(node) => { inputs.current[i] = node; }}
          value={v}
          inputMode="numeric"
          maxLength={1}
          aria-label={`Digit ${i + 1}`}
          onChange={(e) => handleChange(i, e)}
          onKeyDown={(e) => handleKeyDown(i, e)}
        />
      ))}
    </div>
  );
}
```

One ref object holds an array of nodes, filled by callback refs. Focus moves only in event
handlers, never during render. The digits themselves are state because they're displayed.
:::

:::exercise Debounced save with a timer ref
Write `<NoteEditor />` that saves the note to `localStorage` 800 ms after the user stops typing,
and saves immediately on unmount if a save is pending.

**Solution**

```jsx
function NoteEditor() {
  const [text, setText] = useState(() => localStorage.getItem('note') ?? '');
  const timerRef = useRef(null);
  const pendingRef = useRef(null);

  function save(value) {
    localStorage.setItem('note', value);
    pendingRef.current = null;
  }

  function handleChange(e) {
    const value = e.target.value;
    setText(value);
    pendingRef.current = value;
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => save(value), 800);
  }

  useEffect(() => {
    return () => {
      clearTimeout(timerRef.current);
      if (pendingRef.current !== null) save(pendingRef.current);  // flush on unmount
    };
  }, []);

  return <textarea value={text} onChange={handleChange} />;
}
```

The timer id and pending value don't affect rendering, so they live in refs. The unmount cleanup
flushes any unsaved text. (In StrictMode the dev-only cleanup flush simply saves early, which is
harmless.)
:::

:::exercise Migrate forwardRef to React 19
Rewrite this component for React 19 without `forwardRef`, keeping TypeScript types.

```tsx
const Button = forwardRef<HTMLButtonElement, { variant: 'primary' | 'ghost' }>(
  function Button({ variant, ...rest }, ref) {
    return <button ref={ref} className={variant} {...rest} />;
  }
);
```

**Solution**

```tsx
type ButtonProps = React.ComponentProps<'button'> & {
  variant: 'primary' | 'ghost';
};

function Button({ variant, ref, ...rest }: ButtonProps) {
  return <button ref={ref} className={variant} {...rest} />;
}
```

`React.ComponentProps<'button'>` already includes `ref?: Ref<HTMLButtonElement>` in React 19
types, so `ref` is destructured like any other prop.
:::

:::remember
- `useRef(initial)` returns the same `{ current }` object every render.
- Changing `ref.current` never re-renders: use refs for values the UI doesn't show.
- DOM refs are set during commit: use them in effects and event handlers, not during render.
- Don't read or write refs during render (except deterministic lazy initialisation).
- Callback refs run when nodes attach/detach; in React 19 they can return a cleanup.
- React 19: `ref` is a normal prop for function components; `forwardRef` is legacy.
- State for what's on screen, refs for everything else that must persist.
:::
