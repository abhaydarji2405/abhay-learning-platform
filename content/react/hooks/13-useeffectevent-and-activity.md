# useEffectEvent and the Activity Component (React 19.2)

:::goals
- Understand the stale-closure problem in effects and why "just add it to deps" sometimes fails
- Separate **reactive** logic (should re-sync) from **non-reactive** logic (should read latest)
- Use `useEffectEvent` correctly, including its strict rules
- Know what people did before 19.2 (the latest-ref pattern) and why the hook is better
- Use `<Activity mode="visible | hidden">` to keep state, pre-render and defer hidden work
- Know exactly what happens to state, DOM and effects inside a hidden Activity
:::

:::note Version check
Both features in this chapter became **stable in React 19.2** (October 2025). Before that,
`useEffectEvent` existed only as `experimental_useEffectEvent` in experimental builds, and
`<Activity>` was an experimental API previously known as "Offscreen". If your project is on React
19.0 or 19.1, upgrade to use them. To lint `useEffectEvent` correctly, use a recent
`eslint-plugin-react-hooks` (6.1 or later).
:::

## The problem: effects that read too much

:::eli10 The doorbell and the radio
You set up a doorbell (an effect) that rings when a friend arrives in **room "music"**. Whenever
the room changes, you must reinstall the doorbell, that's correct. But the doorbell's chime should
also use whatever **volume** the radio is at right now. Volume isn't a reason to reinstall the
doorbell! You just want to **peek** at the current volume when it rings.

`useEffectEvent` is the "peek at the latest value" button. The effect re-runs only for the things
that really matter (the room), and the peek always sees the newest volume.
:::

Here's the classic case: a chat room shows a notification when connected. The notification uses
the current `theme`.

```jsx
function ChatRoom({ roomId, theme }) {
  useEffect(() => {
    const connection = createConnection(serverUrl, roomId);
    connection.on('connected', () => {
      showNotification('Connected!', theme);
    });
    connection.connect();
    return () => connection.disconnect();
  }, [roomId, theme]);    // theme is read inside → the linter requires it

  return <h1>Welcome to {roomId}</h1>;
}
```

The code is correct by the rules, but the behaviour is wrong: **switching the theme disconnects
and reconnects the chat**. Theme isn't a reason to reconnect.

The tempting "fix" is a bug:

```jsx
useEffect(() => {
  // ...uses theme...
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [roomId]);   // ❌ theme is stale: the notification uses the theme from mount time
```

That's a **stale closure**: the callback closed over the `theme` value from the render when the
effect last ran.

## The fix: useEffectEvent

```jsx
import { useEffect, useEffectEvent } from 'react';

function ChatRoom({ roomId, theme }) {
  const onConnected = useEffectEvent(() => {
    showNotification('Connected!', theme);     // always reads the latest theme
  });

  useEffect(() => {
    const connection = createConnection(serverUrl, roomId);
    connection.on('connected', () => {
      onConnected();                           // call the Effect Event
    });
    connection.connect();
    return () => connection.disconnect();
  }, [roomId]);                                // ✅ only roomId: no lint error

  return <h1>Welcome to {roomId}</h1>;
}
```

Now changing `theme` does not reconnect, and when the connection happens, the notification uses
whatever `theme` is current at that moment.

## Signature

```jsx
const onSomething = useEffectEvent(callback);
```

| Part       | What it is                                                                 |
|------------|----------------------------------------------------------------------------|
| `callback` | A function containing non-reactive logic. It sees the **latest** props and state when called. It can take arguments |
| Returns    | An **Effect Event** function. Call it only from inside effects (or other Effect Events) |

:::warning The rules of useEffectEvent
1. **Only call it from inside effects** (`useEffect`, `useLayoutEffect`, `useInsertionEffect`) or
   from other Effect Events. **Never during render** (React throws).
2. **Don't pass it to other components or hooks** as a prop or argument. Declare it right next to
   the effect that uses it.
3. **Don't list it in dependency arrays.** It isn't reactive; the latest linter knows this and
   won't ask for it.
4. **Don't use it to silence the linter** for values that *should* re-sync the effect. Ask:
   "should a change to this value restart the effect?" If yes, it's a dependency.
5. **It's not an event handler replacement.** For button clicks, use a normal function.
:::

## Reactive vs non-reactive logic

The whole idea is to split code inside an effect into two kinds:

| Kind              | Question it answers                        | Where it goes        |
|-------------------|--------------------------------------------|----------------------|
| **Reactive**      | "What should cause re-synchronisation?"    | Effect + dependencies |
| **Non-reactive**  | "What should I read at the moment it fires?" | `useEffectEvent`   |

```mermaid
flowchart LR
  A["Value changes"] --> B["Should the effect restart?"]
  B -->|"yes: roomId, url, userId"| C["Put it in the effect deps"]
  B -->|"no: theme, cart count, latest callback"| D["Read it inside useEffectEvent"]
```

## Real-world examples

### 1. Analytics: log page visits with the latest cart size

```jsx
function Page({ url }) {
  const { items } = useCart();

  const onVisit = useEffectEvent((visitedUrl) => {
    logVisit(visitedUrl, items.length);   // latest cart size, not a reason to re-log
  });

  useEffect(() => {
    onVisit(url);                         // pass reactive values as arguments
  }, [url]);                              // log once per URL change
}
```

:::tip Pass reactive values as arguments
`onVisit(url)` is clearer than reading `url` inside the event. It shows that a change in `url`
is what triggered this call, and it pins the value used to the effect run that called it (useful
when the call is delayed, for example inside a `setTimeout`).
:::

### 2. An interval that calls the latest callback

```jsx
function useInterval(callback, delay) {
  const onTick = useEffectEvent(callback);

  useEffect(() => {
    if (delay === null) return;              // null pauses the interval
    const id = setInterval(() => onTick(), delay);
    return () => clearInterval(id);
  }, [delay]);                               // re-create only when the delay changes
}

function Counter() {
  const [count, setCount] = useState(0);
  const [step, setStep] = useState(1);
  useInterval(() => setCount(count + step), 1000);   // always uses latest count/step
  return (
    <>
      <p>{count}</p>
      <input
        type="number"
        value={step}
        onChange={(e) => setStep(Number(e.target.value))}
      />
    </>
  );
}
```

Changing `step` doesn't reset the interval timing, yet the next tick uses the new step.

### 3. A global event listener with latest props

```jsx
function useKeyPress(key, handler) {
  const onKey = useEffectEvent((e) => {
    if (e.key === key) handler(e);       // latest key and handler
  });

  useEffect(() => {
    const listener = (e) => onKey(e);    // call the Effect Event from inside the effect
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);                                // subscribe once
}

// useKeyPress('Escape', () => closeModal(modalId));  // inline handler is fine
```

:::note Is `[]` honest here?
Yes. The effect reads `onKey`, but Effect Events are not reactive and must not be listed. The
listener is added once; every keypress runs the latest `key` and `handler`.
:::

### 4. Debounced autosave that reads the latest draft

```jsx
function Editor({ docId }) {
  const [draft, setDraft] = useState('');

  const onSave = useEffectEvent(() => {
    saveDraft(docId, draft);           // latest draft at save time
  });

  useEffect(() => {
    const id = setInterval(() => onSave(), 5000);   // autosave every 5s
    return () => clearInterval(id);
  }, [docId]);                         // restart the schedule only when doc changes

  return <textarea value={draft} onChange={(e) => setDraft(e.target.value)} />;
}
```

## Before 19.2: the latest-ref pattern

You will see this in many codebases (and in Chapter 14's `useInterval`):

```jsx
function useLatestCallback(callback) {
  const ref = useRef(callback);
  useLayoutEffect(() => {
    ref.current = callback;               // updated after every commit
  });
  return useCallback((...args) => ref.current(...args), []);
}
```

| Aspect                         | Latest-ref pattern                     | `useEffectEvent`                     |
|--------------------------------|----------------------------------------|--------------------------------------|
| Reads latest values            | Yes                                    | Yes                                  |
| Stable identity                | Yes                                    | Not guaranteed; don't rely on it     |
| Lint support                   | Linter can't tell it's non-reactive    | Linter understands it                |
| Safe to call during render     | No (but nothing stops you)             | No (React throws)                    |
| Can be passed to children      | Yes (sometimes misused)                | No (by design)                       |
| Official                       | Community pattern                      | Built-in since 19.2                  |

:::concept How useEffectEvent works inside React
React stores your latest callback on the hook. During the **commit** phase, before any of the
component's effects run, React swaps in the callback from the render being committed. The
function returned by the hook forwards calls to that stored callback. Because the swap happens at
commit, an effect always calls the version matching the committed UI, never one from a render that
was thrown away (which a ref updated during render could do in concurrent mode).

Calling it during render throws because during render the "latest committed" callback may not
match what's being rendered. Its identity is intentionally not part of the contract, which is why
you must not put it in deps or pass it around.
:::

## The `<Activity>` component

:::eli10 Putting a toy in the cupboard instead of the bin
When you stop showing a component with `{show && <Tabs />}`, React **throws it in the bin**: all
its state is gone. Next time, you start over.

`<Activity mode="hidden">` puts the component **in the cupboard** instead. It's out of sight, it
stops making noise (its effects stop), but everything inside is kept exactly as it was. When you
take it out again (`mode="visible"`), it's right where you left it. React can even prepare toys
in the cupboard ahead of time, so they're ready the moment you want them.
:::

### Signature

```jsx
import { Activity } from 'react';

<Activity mode="visible">{children}</Activity>
<Activity mode="hidden">{children}</Activity>
```

| Prop       | What it is                                                         |
|------------|--------------------------------------------------------------------|
| `mode`     | `'visible'` (default) or `'hidden'`                                |
| `children` | The UI to show, or keep hidden but alive                           |

### What "hidden" does

| Aspect            | `mode="hidden"`                                                      |
|-------------------|----------------------------------------------------------------------|
| DOM               | Kept, but hidden with `display: none`                                |
| React state       | **Preserved** (`useState`, `useReducer`, refs)                       |
| DOM state         | Preserved (typed text in uncontrolled inputs, scroll positions)      |
| Effects           | **Cleaned up** (unmounted). Re-created when visible again            |
| Updates/rendering | Still processed, at **low priority**, after visible work is done     |
| First render while hidden | Rendered in the background ("pre-rendering"), effects not run |

### Basic example: tabs that keep their state

```jsx
import { Activity, useState } from 'react';

function App() {
  const [tab, setTab] = useState('home');

  return (
    <>
      <nav>
        <button onClick={() => setTab('home')}>Home</button>
        <button onClick={() => setTab('compose')}>Compose</button>
      </nav>

      <Activity mode={tab === 'home' ? 'visible' : 'hidden'}>
        <Home />
      </Activity>
      <Activity mode={tab === 'compose' ? 'visible' : 'hidden'}>
        <Compose />   {/* draft text survives switching tabs */}
      </Activity>
    </>
  );
}
```

With `{tab === 'compose' && <Compose />}`, a half-written message would be lost on every tab
switch.

### Pre-rendering what the user will probably need next

```jsx
function Course({ lessonId, nextLessonId }) {
  return (
    <>
      <Lesson id={lessonId} />
      {/* render the next lesson in the background: data/code start loading now */}
      <Activity mode="hidden">
        <Lesson id={nextLessonId} />
      </Activity>
    </>
  );
}
```

Hidden content renders at low priority, so it doesn't slow down the visible lesson. If `Lesson`
uses Suspense-enabled data fetching (`use` with a cached promise, a framework loader, or
`useSuspenseQuery`), its data starts loading early. Note: effects don't run while hidden, so
data fetched **in `useEffect`** won't be pre-loaded.

### Effects inside a hidden Activity

```jsx
function Clock() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    console.log('start ticking');
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      console.log('stop ticking');
      clearInterval(id);
    };
  }, []);
  return <p>{new Date(now).toLocaleTimeString()}</p>;
}

// visible → hidden:  "stop ticking"   (state `now` is kept)
// hidden → visible:  "start ticking"  (continues from preserved state)
```

This is exactly the **setup → cleanup → setup** cycle that StrictMode rehearses in development.
Components with correct cleanups work inside `<Activity>` automatically.

:::warning DOM side effects that keep going while hidden
`display: none` doesn't stop everything. A `<video>` or `<audio>` element keeps playing, and an
`<iframe>` keeps running. Add an effect cleanup that pauses media, so hiding stops it:

```jsx
function VideoTab({ src }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const video = ref.current;
    return () => video.pause();   // runs when the Activity becomes hidden
  }, []);
  return <video ref={ref} src={src} controls />;
}
```
:::

### Activity vs other ways to hide UI

| Technique                         | State kept? | Effects running? | Rendering priority     | DOM kept? |
|-----------------------------------|-------------|------------------|------------------------|-----------|
| `{show && <X />}`                 | No          | No (unmounted)   | n/a                    | No        |
| CSS `display: none` / `hidden` attr | Yes       | **Yes** (still subscribed) | Normal       | Yes       |
| `<Activity mode="hidden">`        | **Yes**     | **No** (cleaned up) | **Low** (background) | Yes      |
| Lift state up / store             | Yes (outside) | n/a            | n/a                    | No        |

:::tip When to use Activity
- Tabs, sidebars, and multi-step flows where users go back and forth and expect their state.
- Pre-rendering likely next screens (next lesson, next step, a hovered link's page).
- Back/forward navigation that should restore the previous screen instantly.

Be mindful of memory: every hidden tree stays in memory. Don't keep hundreds of hidden screens
alive; limit to the few the user is likely to return to.
:::

:::concept How Activity works
Under the hood, Activity is the long-awaited "Offscreen" feature. When `mode="hidden"`:

1. React hides the host nodes (sets `display: none` on the top-level DOM nodes of the subtree).
2. It disconnects the subtree's effects by running their cleanups, like an unmount, but keeps the
   fibers (and therefore all hook state) alive.
3. Updates inside the hidden subtree are scheduled on an idle/offscreen lane, so React only works
   on them when nothing visible needs attention.

When it becomes visible again, React unhides the DOM, re-runs effects (layout effects first, then
passive effects), and renders any pending updates at normal priority. Activity boundaries also
take part in server rendering and selective hydration, much like Suspense boundaries do; the
exact SSR behaviour of hidden content is a detail to check in the React docs for your version.
:::

## Practice

:::question Q1. What problem does useEffectEvent solve?
**Answer:** It lets an effect read the **latest** props/state for non-reactive logic without
adding those values to the dependency array, so the effect doesn't re-synchronise when they
change and doesn't use stale values either.
:::

:::question Q2. Where may you call a function returned by useEffectEvent?
**Answer:** Only from inside effects (or other Effect Events). Not during render, not as an
event handler passed to JSX, and not passed to other components or hooks.
:::

:::question Q3. Should an Effect Event be listed in the dependency array?
**Answer:** No. Effect Events are non-reactive by design. The latest
`eslint-plugin-react-hooks` understands this and won't ask for it. Listing it is unnecessary and
could re-run the effect needlessly.
:::

:::question Q4. In this code, which values belong in deps and which in an Effect Event?
```jsx
useEffect(() => {
  const sub = api.subscribe(channelId, (msg) => {
    if (!muted) playSound(volume);
    addMessage(msg);
  });
  return () => sub.unsubscribe();
}, [/* ? */]);
```
**Answer:** `channelId` is reactive (changing it must resubscribe), so it's a dependency.
`muted` and `volume` only need their latest values when a message arrives, so move that logic into
an Effect Event: `const onMessage = useEffectEvent((msg) => { if (!muted) playSound(volume);
addMessage(msg); });` and use deps `[channelId]`. (`addMessage`, if it's a state setter or stable
function, can go in either place.)
:::

:::question Q5. What happens to state and effects when an Activity becomes hidden?
**Answer:** State (React and DOM) is preserved and the DOM is hidden with `display: none`.
Effects are cleaned up as if unmounting, and are set up again when the Activity becomes visible.
Updates continue at low priority.
:::

:::question Q6. Why does a hidden video keep playing inside Activity, and how do you fix it?
**Answer:** Activity hides DOM with `display: none`, which doesn't pause media. Add an effect
(often `useLayoutEffect`) whose cleanup calls `video.pause()`; Activity runs cleanups when
hiding.
:::

:::question Q7. Why does StrictMode's double effect run matter more with Activity?
**Answer:** Activity really does clean up and re-run effects every time content is hidden and
shown. StrictMode's dev-only setup → cleanup → setup cycle is a rehearsal of that. Components that
pass StrictMode's check work correctly inside Activity.
:::

:::exercise Fix the reconnecting chat
This component reconnects whenever `user.name` or `notificationsEnabled` change. Make it
reconnect only when `roomId` changes, while still using the latest values.

```jsx
function Room({ roomId, user, notificationsEnabled }) {
  useEffect(() => {
    const conn = connect(roomId);
    conn.on('message', (m) => {
      if (notificationsEnabled && m.author !== user.name) notify(m.text);
    });
    return () => conn.close();
  }, [roomId, user.name, notificationsEnabled]);
}
```

**Solution**

```jsx
function Room({ roomId, user, notificationsEnabled }) {
  const onMessage = useEffectEvent((m) => {
    if (notificationsEnabled && m.author !== user.name) notify(m.text);
  });

  useEffect(() => {
    const conn = connect(roomId);
    conn.on('message', (m) => onMessage(m));
    return () => conn.close();
  }, [roomId]);
}
```

Whether to notify is decided at the moment a message arrives, using the latest props. Only the
room is a reason to reconnect.
:::

:::exercise Wizard that keeps every step's state
Build a 3-step `<Wizard>` where each step has its own form state. Going back and forth must keep
what the user typed, and the next step should be pre-rendered.

**Solution**

```jsx
import { Activity, useState } from 'react';

const steps = [AccountStep, ProfileStep, ConfirmStep];

function Wizard() {
  const [current, setCurrent] = useState(0);

  return (
    <div>
      {steps.map((Step, i) => (
        <Activity key={i} mode={i === current ? 'visible' : 'hidden'}>
          <Step />
        </Activity>
      ))}
      <button disabled={current === 0} onClick={() => setCurrent((c) => c - 1)}>
        Back
      </button>
      <button
        disabled={current === steps.length - 1}
        onClick={() => setCurrent((c) => c + 1)}
      >
        Next
      </button>
    </div>
  );
}

function AccountStep() {
  const [email, setEmail] = useState('');
  return (
    <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" />
  );
}
```

All steps stay mounted: the visible one renders normally, the hidden ones keep their state and
render in the background (which also pre-renders upcoming steps). For a real wizard you'd also
collect values in a parent or a form library to submit them at the end.
:::

:::exercise useEventListener with useEffectEvent
Write `useEventListener(target, type, handler)` that subscribes once per `target`/`type` and
always calls the latest `handler`.

**Solution**

```jsx
function useEventListener(target, type, handler, options) {
  const onEvent = useEffectEvent((event) => handler(event));

  useEffect(() => {
    const el = target && 'current' in target ? target.current : target;
    if (!el?.addEventListener) return;
    const listener = (e) => onEvent(e);
    el.addEventListener(type, listener, options);
    return () => el.removeEventListener(type, listener, options);
  }, [target, type, options]);
}

// usage
useEventListener(window, 'resize', () => setWidth(window.innerWidth));
useEventListener(buttonRef, 'pointerdown', (e) => console.log(e.pointerType));
```

The handler can be an inline arrow that changes every render without re-subscribing. Pass a
stable `options` object (or a boolean) to avoid resubscribing because of a new object.
:::

:::remember
- Stale closures happen when an effect reads a value it doesn't list as a dependency.
- `useEffectEvent(fn)` returns a function that always sees the latest props/state.
- Call Effect Events only from effects; never in render, never pass them around, never list in deps.
- Reactive values (should restart the effect) → deps; values to "peek at" → Effect Event.
- Both `useEffectEvent` and `<Activity>` are stable from React 19.2.
- `<Activity mode="hidden">` keeps state and DOM, cleans up effects, and renders at low priority.
- Use Activity for tabs, wizards, back navigation and pre-rendering; pause media in cleanups.
:::
