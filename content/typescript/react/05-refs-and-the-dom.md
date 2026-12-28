# Refs, the DOM and Imperative Handles

:::goals
- Type refs to DOM elements and refs that hold values
- Handle `null` correctly, because an element may not be there
- Pass `ref` as a normal prop in React 19, and read older `forwardRef` code
- Use callback refs with cleanup
- Expose a small, typed API with `useImperativeHandle`
- Type effects, timers and observers
:::

## Two uses for one hook

:::eli10 A sticky note and a leash
A ref can be a sticky note in your pocket: you write on it, and nobody else notices. Or it can be a leash: one end in your hand, the other end on a real dog, the DOM element. Before the dog arrives, the leash is empty.
:::

```tsx
import { useEffect, useRef } from "react";

export default function App() {
  const input = useRef<HTMLInputElement>(null); // the leash
  //    ^? const input: React.RefObject<HTMLInputElement | null>
  const renders = useRef(0);                    // the sticky note
  //    ^? const renders: React.RefObject<number>

  useEffect(() => {
    renders.current++;
    input.current?.focus();
  });

  return <input ref={input} placeholder="I get the focus" />;
}
```

- For an element, write `useRef<HTMLInputElement>(null)`. The type of `current` is `HTMLInputElement | null`, since the element does not exist during the first render.
- For a value, give a start value. `current` has that type.
- In React 19, `useRef` always needs an argument. `useRef<number>()` is an error; write `useRef<number | undefined>(undefined)`.

### Which element type?

| JSX | Type |
|---|---|
| `<input>` | `HTMLInputElement` |
| `<button>` | `HTMLButtonElement` |
| `<div>` | `HTMLDivElement` |
| `<a>` | `HTMLAnchorElement` |
| `<dialog>` | `HTMLDialogElement` |
| `<svg>` | `SVGSVGElement` |
| Not sure | `ComponentRef<"video">` finds it for you |

```tsx
import { useRef, type ComponentRef } from "react";

type VideoElement = ComponentRef<"video">;
//   ^? type VideoElement = HTMLVideoElement

export default function App() {
  const wrong = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      {/* Error: Type 'RefObject<HTMLDivElement | null>' is not assignable to type 'Ref<HTMLButtonElement> | undefined'. */}
      <button ref={wrong}>A div ref does not fit a button</button>
      <dialog ref={dialog}>Hello <button onClick={() => dialog.current?.close()}>Close</button></dialog>
      <button onClick={() => dialog.current?.showModal()}>Open</button>
    </>
  );
}
export type { VideoElement };
```

## Dealing with `null`

:::eli10 Is anybody home?
You ring before you walk in. Usually somebody is there, but you still ring.
:::

```tsx
import { useEffect, useRef } from "react";

export default function App() {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx) return; // two things can be missing: the element and the context
    ctx.fillStyle = "seagreen";
    ctx.fillRect(10, 10, el.width - 20, el.height - 20);
  }, []);

  return <canvas ref={canvas} width={160} height={80} />;
}
```

Copy `ref.current` into a `const` first. Narrowing a `const` also holds inside callbacks, while narrowing `ref.current` is lost there. Avoid `canvas.current!`; the day the canvas is rendered behind a condition, it crashes.

## Timers and other values

```tsx
import { useEffect, useRef, useState } from "react";

export default function App() {
  const [seconds, setSeconds] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  function stop() {
    if (timer.current !== null) clearInterval(timer.current);
    timer.current = null;
  }
  function start() {
    stop();
    timer.current = setInterval(() => setSeconds((s) => s + 1), 1000);
  }
  useEffect(() => stop, []); // clean up when the component goes away

  return (
    <>
      {seconds}s <button onClick={start}>Start</button> <button onClick={stop}>Stop</button>
    </>
  );
}
```

`ReturnType<typeof setInterval>` is right in browsers (`number`) and in Node.js (`Timeout`). An effect must return nothing or a cleanup **function**. This is why an `async` effect is an error:

```tsx
import { useEffect } from "react";

export default function App() {
  // Error: Argument of type '() => Promise<void>' is not assignable to parameter of type
  //        'EffectCallback'.
  useEffect(async () => {}, []);
  useEffect(() => {
    void (async () => console.log("do the async work in an inner function"))();
  }, []);
  return null;
}
```

## `ref` as a prop

:::eli10 Pass the leash on
Your component is a dog walker. The owner gives you a leash, and you clip it on to the dog. In React 19 the leash is handed over like any other thing. Earlier, you needed a special licence for it, called `forwardRef`.
:::

```tsx
import { useRef, type ComponentProps, type Ref } from "react";

// explicit
type FieldProps = { label: string; ref?: Ref<HTMLInputElement> };
const Field = ({ label, ref }: FieldProps) => (
  <label>
    {label} <input ref={ref} />
  </label>
);

// or included automatically with ComponentProps
const Fancy = (props: ComponentProps<"input">) => <input className="fancy" {...props} />;

export default function App() {
  const a = useRef<HTMLInputElement>(null);
  const b = useRef<HTMLInputElement>(null);
  return (
    <>
      <Field label="Name" ref={a} /> <Fancy ref={b} />
      <button onClick={() => (a.current?.value ? b : a).current?.focus()}>
        Next empty field
      </button>
    </>
  );
}
```

`Ref<T>` accepts both kinds of refs: ref objects and callback refs. For props, use `Ref` and not `RefObject`.

### The older `forwardRef`

```tsx
import { forwardRef, type ComponentPropsWithoutRef } from "react";

type Props = ComponentPropsWithoutRef<"input"> & { label: string };

// type arguments: first the element, then the props (the parameters come the other way round)
const Field = forwardRef<HTMLInputElement, Props>(function Field({ label, ...rest }, ref) {
  return <label>{label} <input ref={ref} {...rest} /></label>;
});
export default Field;
```

It still works, and libraries that support React 18 need it. For your own code in React 19, use the plain prop.

## Callback refs

A function as `ref` runs when the element appears. In React 19 it may return a cleanup function:

```tsx
import { useState } from "react";

export default function App() {
  const [width, setWidth] = useState(0);

  return (
    <div
      ref={(el) => {
        if (!el) return;
        const observer = new ResizeObserver(([entry]) =>
          setWidth(Math.round(entry.contentRect.width)),
        );
        observer.observe(el);
        return () => observer.disconnect();
      }}
    >
      I am {width} pixels wide
    </div>
  );
}
```

:::warning Do not return something by accident
`ref={(el) => (list.current = el)}` returns the element, and TypeScript 5+ with React 19 types reports an error, because a ref may only return a cleanup function. Use braces: `ref={(el) => { list.current = el; }}`.
:::

A `Map` of refs for a list:

```tsx
import { useRef } from "react";

const names = ["Ana", "Bo", "Cy"];

export default function App() {
  const rows = useRef(new Map<string, HTMLLIElement>());
  return (
    <>
      <button
        onClick={() => rows.current.get("Cy")?.scrollIntoView({ behavior: "smooth" })}
      >
        Go to Cy
      </button>
      <ul>
        {names.map((n) => (
          <li
            key={n}
            ref={(el) => {
              if (el) rows.current.set(n, el);
              return () => {
                rows.current.delete(n);
              };
            }}
          >
            {n}
          </li>
        ))}
      </ul>
    </>
  );
}
```

## `useImperativeHandle`: a small remote control

:::eli10 A remote with two buttons
You do not give a guest the insides of your TV. You give them a remote with "play" and "stop".
:::

```tsx
import { useImperativeHandle, useRef, useState, type Ref } from "react";

export type PlayerHandle = { play: () => void; seek: (seconds: number) => void };

function Player({ ref }: { ref?: Ref<PlayerHandle> }) {
  const [status, setStatus] = useState("stopped");
  useImperativeHandle(ref, () => ({
    play: () => setStatus("playing"),
    seek: (s) => setStatus(`at ${s}s`),
  }), []);
  return <p>Player: {status}</p>;
}

export default function App() {
  const player = useRef<PlayerHandle>(null);
  return (
    <>
      <Player ref={player} />
      <button onClick={() => player.current?.play()}>Play</button>
      <button onClick={() => player.current?.seek(30)}>30 s</button>
    </>
  );
}
```

The parent sees only `play` and `seek`. Use this for actions such as focus, scroll or play. For data, use props.

## Practice

:::question Q1. Why is `ref.current` possibly `null` even though the JSX clearly has the element?
**Answer:** During the first render the element does not exist yet, and after unmounting it is gone. It may also sit behind a condition. The type covers all of these moments.
:::

:::question Q2. What is the difference between `Ref<T>` and `RefObject<T>`?
**Answer:** `RefObject<T>` is an object with `current`. `Ref<T>` is wider: a ref object, a callback function or `null`. Use `Ref<T>` for props.
:::

:::question Q3. Why is `useEffect(async () => …)` an error?
**Answer:** An async function returns a promise, but an effect may only return nothing or a cleanup function. Define an async function inside and call it.
:::

:::question Q4. In which order do the type arguments of `forwardRef` come?
**Answer:** First the ref type and then the props: `forwardRef<HTMLInputElement, Props>`. The parameters are the other way round: `(props, ref)`.
:::

:::question Q5. When should you use a ref and not state?
**Answer:** When a change must not cause a render: timer ids, previous values, DOM elements. If the screen depends on it, it belongs in state.
:::

:::question Q6. Why copy `ref.current` into a constant before narrowing?
**Answer:** `current` can change at any time, so narrowing is lost inside callbacks. A `const` cannot change.
:::

:::exercise `useClickOutside`
Write a hook that calls a function when a click happens outside of an element.

**Solution**

```tsx
import { useEffect, useRef, useState, type RefObject } from "react";

function useClickOutside(ref: RefObject<HTMLElement | null>, onOutside: () => void) {
  useEffect(() => {
    const listener = (e: PointerEvent) => {
      if (e.target instanceof Node && !ref.current?.contains(e.target)) onOutside();
    };
    document.addEventListener("pointerdown", listener);
    return () => document.removeEventListener("pointerdown", listener);
  }, [ref, onOutside]);
}

export default function App() {
  const [open, setOpen] = useState(true);
  const box = useRef<HTMLDivElement>(null);
  useClickOutside(box, () => setOpen(false));
  return open ? (
    <div ref={box}>Click outside to close me</div>
  ) : (
    <button onClick={() => setOpen(true)}>Open</button>
  );
}
```

Here `PointerEvent` is the browser's event, because the listener is attached to `document` and not in JSX. `contains` needs a `Node`, so `instanceof` narrows the target.
:::

:::exercise `usePrevious`
Return the value from the previous render, or `undefined` at first.

**Solution**

```tsx
import { useState } from "react";

function usePrevious<T>(value: T): T | undefined {
  const [pair, setPair] = useState<{ now: T; before: T | undefined }>({
    now: value,
    before: undefined,
  });
  if (pair.now !== value) setPair({ now: value, before: pair.now });
  return pair.now !== value ? pair.now : pair.before;
}

export default function App() {
  const [n, setN] = useState(1);
  const before = usePrevious(n);
  return (
    <button onClick={() => setN(n * 2)}>
      {before ?? "nothing"} → {n}
    </button>
  );
}
```

Many versions of this hook read a ref while rendering, which React advises against. Storing the pair in state follows the rules, and the return type tells the truth about the first render.
:::

:::exercise A form field with `focus` and `clear`
Expose a handle with exactly these two functions.

**Solution**

```tsx
import { useImperativeHandle, useRef, type Ref } from "react";

type FieldHandle = { focus: () => void; clear: () => void };

function Field({ label, ref }: { label: string; ref?: Ref<FieldHandle> }) {
  const input = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => ({
    focus: () => input.current?.focus(),
    clear: () => {
      if (input.current) input.current.value = "";
    },
  }), []);
  return <label>{label} <input ref={input} defaultValue="text" /></label>;
}

export default function App() {
  const field = useRef<FieldHandle>(null);
  return (
    <>
      <Field label="Title" ref={field} />
      <button onClick={() => { field.current?.clear(); field.current?.focus(); }}>Reset</button>
    </>
  );
}
```

The component has two refs: a private one for the element, and the public handle.
:::

:::remember
- `useRef<HTMLInputElement>(null)` for elements, `useRef(0)` for values. An argument is always required.
- Copy `current` into a `const`, check for `null`, then use it.
- In React 19, `ref` is a normal prop of type `Ref<T>`. `forwardRef` is for older code.
- Callback refs may only return a cleanup function.
- Effects return nothing or a cleanup function, never a promise.
:::
