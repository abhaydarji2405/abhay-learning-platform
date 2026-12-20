# useTransition and useDeferredValue: Keeping the UI Responsive

:::goals
- Understand concurrent rendering in plain words: interruptible, prioritised rendering
- Separate urgent updates (typing, clicking) from non-urgent ones (big lists, new pages)
- Use `useTransition`, `startTransition` and `isPending`
- Pass async functions to transitions (React 19 Actions) and know the `await` caveat
- Use `useDeferredValue`, including React 19's `initialValue`
- Compare debouncing/throttling with deferred values
- Understand how transitions and deferred values interact with Suspense
:::

## Concurrent rendering in plain words

:::eli10 The polite chef
Before React 18, React was a chef who, once he started cooking a huge banquet, would not stop
until it was finished. If you asked for a glass of water in the middle, you had to wait for the
whole banquet.

Now React is a polite chef. If you mark the banquet as **"not urgent"** (a transition), the chef
cooks it in small steps. When you ask for water (you type a letter), the chef pauses the banquet,
gives you water immediately, then goes back to cooking. If you change the banquet order halfway,
he throws away the half-cooked one and starts the new one.
:::

Rendering in React 18+ can be **concurrent**: React can start rendering an update, pause to
handle something more urgent, and resume or discard the work. This is opt-in per update: only
updates marked as **transitions** (or deferred values) are rendered this way.

| Kind of update | Examples                                    | Expectation                 |
|----------------|---------------------------------------------|-----------------------------|
| **Urgent**     | Typing, clicking, pressing, hovering        | Instant feedback (< 100 ms) |
| **Non-urgent** | Filtering a big list, switching tabs, navigating, rendering charts | Can lag a little |

:::concept Lanes and time slicing
Internally, every update gets a **lane** (a priority bit). Discrete events like clicks and typing
get `SyncLane`; transitions get one of several `TransitionLanes`. When React renders a transition
it uses a **work loop that yields** to the browser about every 5 ms (`shouldYield()`), so input
events can be handled. If an urgent update arrives, React pauses the transition, renders the
urgent update, commits it, and then **restarts** the transition with the latest state. Because
render is pure, throwing work away is safe. The commit phase is never interrupted, so the user
never sees a half-rendered tree.
:::

## useTransition

### Signature

```jsx
const [isPending, startTransition] = useTransition();
```

| Part                       | What it is                                                          |
|----------------------------|---------------------------------------------------------------------|
| `isPending`                | `true` while the transition's update is still rendering (or its async action is running) |
| `startTransition(action)`  | Runs `action` immediately; state updates called inside are marked as transitions |
| `action`                   | A function that calls one or more `set` functions. In React 19 it can be `async` |
| Arguments to `useTransition` | None                                                              |

There is also a standalone `startTransition` imported from `react` for code outside
components (no `isPending`).

### Basic example: tab switching

```jsx
import { useState, useTransition } from 'react';

function TabContainer() {
  const [tab, setTab] = useState('about');
  const [isPending, startTransition] = useTransition();

  function selectTab(next) {
    startTransition(() => {
      setTab(next);           // non-urgent: rendering the tab can be interrupted
    });
  }

  return (
    <>
      <nav style={{ opacity: isPending ? 0.6 : 1 }}>
        <button onClick={() => selectTab('about')}>About</button>
        <button onClick={() => selectTab('posts')}>Posts (slow)</button>
        <button onClick={() => selectTab('contact')}>Contact</button>
      </nav>
      {tab === 'about' && <AboutTab />}
      {tab === 'posts' && <PostsTab />}     {/* renders 1,000 slow items */}
      {tab === 'contact' && <ContactTab />}
    </>
  );
}
```

Without the transition, clicking "Posts" freezes the page until all posts render; clicking
"Contact" during that time does nothing. With the transition, the click on "Contact" interrupts
the slow render and the UI stays responsive. `isPending` lets you dim the old content while the
new tab renders.

### What happens step by step

```text
click "Posts"
  ├─ urgent render: isPending = true      (commits immediately → dim nav)
  └─ transition render: tab = 'posts'     (yields every ~5ms)
        user clicks "Contact" midway
        ├─ urgent render: isPending stays true, transition restarted with tab='contact'
        └─ transition render: tab = 'contact' → commit → isPending = false
```

### Real-world example: filtering a big list while typing

A controlled input **must** update urgently, otherwise typing lags. Split the state in two: the
text in the input (urgent) and the query used for filtering (transition).

```jsx
function ProductSearch({ products }) {
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [isPending, startTransition] = useTransition();

  function handleChange(e) {
    setText(e.target.value);               // urgent: the input updates instantly
    startTransition(() => {
      setQuery(e.target.value);            // non-urgent: the heavy list
    });
  }

  return (
    <>
      <input value={text} onChange={handleChange} placeholder="Search 10,000 products" />
      {isPending && <small>Updating…</small>}
      <SlowList products={products} query={query} />
    </>
  );
}
```

:::warning Never put a controlled input's own value in a transition
`startTransition(() => setText(e.target.value))` makes the input itself non-urgent. React may
delay the update, and the input will feel broken (characters can lag or appear out of order).
Keep the input's value urgent; transition only the expensive downstream state, or use
`useDeferredValue`.
:::

### Async actions (React 19)

In React 19, the function passed to `startTransition` can be **async**. These are called
**Actions**. `isPending` becomes `true` when the action starts and stays `true` until the async
function finishes **and** the resulting updates are committed.

```jsx
function UpdateName() {
  const [name, setName] = useState('');
  const [error, setError] = useState(null);
  const [isPending, startTransition] = useTransition();

  function handleSubmit() {
    startTransition(async () => {
      const err = await updateName(name);     // network request
      if (err) {
        setError(err);
        return;
      }
      startTransition(() => {                 // see the caveat below
        redirect('/profile');
      });
    });
  }

  return (
    <>
      <input value={name} onChange={(e) => setName(e.target.value)} />
      <button onClick={handleSubmit} disabled={isPending}>
        {isPending ? 'Saving…' : 'Update'}
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
```

Benefits compared with manual `isLoading` state:

- Pending state is automatic and is reset only after the final UI commits.
- Errors thrown inside an Action propagate to the nearest Error Boundary.
- Actions compose with `useOptimistic`, `useActionState` and `<form action>` (Chapter 12).

:::warning The await caveat
State updates that happen **after an `await`** inside an async transition are currently **not**
automatically marked as transitions, because React loses the async context. Wrap them in another
`startTransition`:

```jsx
startTransition(async () => {
  await saveDraft();
  startTransition(() => {
    setPage('/done');       // ✅ still a transition
  });
});
```

This is a known limitation that React plans to lift when JavaScript gets async context
(`AsyncContext` proposal). Updates **before** the first `await` are fine.
:::

### Transitions and Suspense

Transitions change how Suspense behaves. Without a transition, if a newly shown component
suspends (loading data or code), React **replaces the already-visible content** with the nearest
`<Suspense>` fallback. With a transition, React **keeps showing the old content** while the new
content loads in the background, and uses `isPending` to signal progress.

```jsx
function App() {
  const [page, setPage] = useState('/');
  const [isPending, startTransition] = useTransition();

  function navigate(url) {
    startTransition(() => setPage(url));
  }

  return (
    <Layout isPending={isPending}>
      <Suspense fallback={<BigSpinner />}>
        <Router page={page} navigate={navigate} />
      </Suspense>
    </Layout>
  );
}
```

Clicking a link that loads a lazy page no longer flashes a full-page spinner: the old page stays
visible (dimmed via `isPending`) until the new one is ready. This is why routers (React Router,
Next.js) wrap navigations in transitions automatically.

:::tip Already-revealed content vs new content
Transitions only avoid **hiding content that's already on screen**. A brand-new `<Suspense>`
boundary that appears for the first time will still show its fallback. That's usually what you
want: nested boundaries let parts of the page stream in.
:::

### Rules and limits of useTransition

- Only wrap **state updates** (`set` functions). You can't use transitions for text input values
  that must be synchronous.
- The function you pass runs **immediately and synchronously** (it's not delayed like
  `setTimeout`); only the state updates inside it are marked low priority.
- `startTransition` inside a `setTimeout` callback must be called inside the timeout, not
  around it: `setTimeout(() => startTransition(() => setX(1)))`.
- Multiple ongoing transitions are currently **batched together**.
- Transitions don't make rendering faster; they make it **interruptible**. If a single
  component takes 500 ms to render, it still blocks for 500 ms; split it into smaller components.

## useDeferredValue

### Signature

```jsx
const deferredValue = useDeferredValue(value, initialValue?);
```

| Part           | What it is                                                                 |
|----------------|----------------------------------------------------------------------------|
| `value`        | The value you want a "lagging" copy of (usually primitive or memoised)     |
| `initialValue` | React 19+: optional value to use on the **initial** render, then a background render switches to `value` |
| Returns        | On urgent renders: the **old** value. Then React re-renders in the background with the new value |

:::eli10 The slow-motion copy
Imagine you're typing and a big TV screen shows the results. `useDeferredValue` gives the TV a copy
of your text that's allowed to be "a moment behind". Your keyboard always feels instant. The TV
catches up as soon as it can, and if you keep typing, it skips straight to the newest text.
:::

### Basic example

```jsx
import { useDeferredValue, useState, memo } from 'react';

function SearchPage({ products }) {
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const isStale = query !== deferredQuery;

  return (
    <>
      <input value={query} onChange={(e) => setQuery(e.target.value)} />
      <div style={{ opacity: isStale ? 0.5 : 1, transition: 'opacity 0.2s' }}>
        <SlowList products={products} query={deferredQuery} />
      </div>
    </>
  );
}

// memo is REQUIRED: otherwise SlowList re-renders on every urgent render too
const SlowList = memo(function SlowList({ products, query }) {
  const q = query.toLowerCase();
  const filtered = products.filter((p) => p.name.toLowerCase().includes(q));
  return <ul>{filtered.map((p) => <SlowItem key={p.id} product={p} />)}</ul>;
});
```

How it plays out when the user types "a":

```text
1. urgent render:     query="a", deferredQuery=""  → input updates, SlowList skipped
2. background render: query="a", deferredQuery="a" → SlowList renders (interruptible)
   user types "ab" during step 2 → React abandons it and starts again with "ab"
```

:::warning useDeferredValue needs memo
The urgent render re-renders the component that owns `query`. If `SlowList` isn't wrapped in
`memo` (or optimised by the React Compiler), it re-renders on the urgent pass anyway with the
same old props, and you gain nothing.
:::

### `initialValue` (React 19)

```jsx
function SearchResults({ query }) {
  // First render shows '' quickly (e.g. an empty state), then renders the real query
  const deferredQuery = useDeferredValue(query, '');
  return <Results query={deferredQuery} />;
}
```

Without `initialValue`, the first render has nothing older to show, so it renders with `value`
directly (no deferral on mount). With it, the first render uses the cheap `initialValue` and React
schedules a background re-render with the real value. Useful for fast first paint of something
heavy.

### Deferred values and Suspense

If `deferredQuery` causes a component to suspend (for example `use(fetchResults(query))`), the
background render suspends, but the user keeps seeing the **old results** instead of the
fallback. Combined with the `isStale` dimming, you get a "show stale results while loading"
experience with no extra code.

```jsx
function SearchPage() {
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  return (
    <>
      <input value={query} onChange={(e) => setQuery(e.target.value)} />
      <Suspense fallback={<p>Loading…</p>}>
        <div style={{ opacity: query !== deferredQuery ? 0.5 : 1 }}>
          <SearchResults query={deferredQuery} />  {/* suspends while fetching */}
        </div>
      </Suspense>
    </>
  );
}
```

## useTransition vs useDeferredValue

| Question                                  | `useTransition`                         | `useDeferredValue`                      |
|-------------------------------------------|-----------------------------------------|-----------------------------------------|
| What do you wrap?                         | The **state update** (`setX`)           | A **value** you receive                 |
| Need access to the setter?                | Yes                                     | No: works with props from a parent/library |
| Pending indicator                         | `isPending`                             | Compare `value !== deferredValue`       |
| Async work (Actions)                      | Yes (React 19)                          | No                                      |
| Typical use                               | Navigation, tab switches, form actions  | Search results, charts from typed input |

Rule of thumb: if you **own the update**, use `useTransition`. If you only **receive a value**,
use `useDeferredValue`.

## Debounce vs deferred value

:::eli10 Waiting vs working in the background
**Debounce** is "wait until the user stops typing for 300 ms, then do the work". **Deferred value**
is "start working right away, but drop everything instantly if the user types again".
:::

| Feature                         | Debounce / throttle             | `useDeferredValue` / transitions        |
|---------------------------------|---------------------------------|-----------------------------------------|
| Fixed delay                     | Yes (e.g. 300 ms)               | No: as fast as the device allows        |
| Fast device experience          | Still waits the full delay      | Updates almost instantly                |
| Slow device experience          | Render can still block when it runs | Render is interruptible             |
| Reduces **network requests**    | **Yes**                         | No (each value may fetch; use caching)  |
| Reduces **rendering work**      | Yes                             | Yes (skips abandoned renders)           |

They are complementary: use `useDeferredValue` for **rendering** cost, and debounce for
**network** cost (e.g. don't call the search API on every keystroke). Chapter 14 builds
`useDebounce` and `useThrottle`.

```jsx
function Search() {
  const [text, setText] = useState('');
  const debounced = useDebounce(text, 300);       // fewer API calls
  const results = useSearchQuery(debounced);       // e.g. TanStack Query
  const deferredResults = useDeferredValue(results); // smooth heavy rendering
  // ...
}
```

## Common mistakes

:::warning Transition and deferred-value pitfalls
1. **Transitioning a controlled input's value** → laggy, broken typing.
2. **`useDeferredValue` without `memo`** on the slow child → no benefit.
3. **Passing a new object each render** to `useDeferredValue` (`useDeferredValue({ q })`) → it
   always differs, causing extra background renders. Pass primitives or memoised values.
4. **Forgetting the second `startTransition` after `await`** in async actions.
5. **Expecting transitions to speed up a single slow component** → split it up instead.
6. **Using them to reduce network requests** → use debouncing or a query cache.
7. **`setTimeout(startTransition(...))` order mistakes** → call `startTransition` inside the
   timeout callback.
:::

## When to use, when not to

| Use transitions / deferred values when...                  | Don't when...                               |
|------------------------------------------------------------|---------------------------------------------|
| A state change triggers expensive rendering                | The render is already fast                  |
| You want to keep old content visible while new loads (Suspense) | You need the update to be synchronous   |
| Navigating, switching tabs, filtering big lists            | Updating a text input's own value           |
| Running async Actions with automatic pending state         | You only want fewer network calls (debounce) |

## Practice

:::question Q1. Does startTransition delay running the function you pass it?
**Answer:** No. The function runs immediately and synchronously. Only the state updates
scheduled inside it are marked as low priority, so their **rendering** can be interrupted.
:::

:::question Q2. Why must a controlled input's value not be updated in a transition?
**Answer:** Transitions are non-urgent and can be delayed or interrupted. The input must reflect
each keystroke immediately; otherwise typing lags or loses characters. Update the input's state
urgently and transition only the expensive derived state.
:::

:::question Q3. When does isPending become false for an async action?
**Answer:** After the async function has finished **and** all the state updates it caused have
been rendered and committed. That's why it works as a full "saving…" indicator in React 19.
:::

:::question Q4. What does this log when the user types "x" in an empty input?
```jsx
const [q, setQ] = useState('');
const d = useDeferredValue(q);
console.log(JSON.stringify([q, d]));
```
**Answer:**
```text
["x",""]
["x","x"]
```
First an urgent render where `q` is `'x'` but `d` is still the old `''`, then a background render
where both are `'x'`. (The initial mount logged `["",""]` before the user typed.)
:::

:::question Q5. How do transitions change Suspense behaviour?
**Answer:** Without a transition, a component that suspends replaces visible content with the
nearest fallback. Inside a transition, React keeps the previously shown content on screen while the
new content loads, and reports progress through `isPending`. Brand-new boundaries still show their
fallback.
:::

:::question Q6. Debounce or useDeferredValue for a search box that calls an API?
**Answer:** Both, for different reasons. Debounce reduces the number of API requests (network
cost). `useDeferredValue` keeps rendering of a large result list interruptible (rendering cost).
`useDeferredValue` alone doesn't reduce requests.
:::

:::question Q7. What's wrong here?
```jsx
startTransition(async () => {
  const data = await load();
  setItems(data);
});
```
**Answer:** `setItems` runs after an `await`, so it is not marked as a transition (React loses
the transition context across `await`). It will be treated as an urgent update. Wrap it:
`startTransition(() => setItems(data))`.
:::

:::exercise Smooth tab navigation with pending UI
Build a `<Tabs>` component whose panels can be slow. Clicking a tab should keep the old panel
visible (dimmed) until the new one is ready, and the clicked button should show a small spinner.

**Solution**

```jsx
function Tabs({ tabs }) {               // tabs: [{ id, label, Panel }]
  const [active, setActive] = useState(tabs[0].id);
  const [pendingId, setPendingId] = useState(null);
  const [isPending, startTransition] = useTransition();

  function select(id) {
    setPendingId(id);                   // urgent: mark which button is loading
    startTransition(() => {
      setActive(id);                    // non-urgent: render the heavy panel
    });
  }

  const ActivePanel = tabs.find((t) => t.id === active).Panel;

  return (
    <div>
      <div role="tablist">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={t.id === active}
            onClick={() => select(t.id)}
          >
            {t.label} {isPending && pendingId === t.id ? '⏳' : ''}
          </button>
        ))}
      </div>
      <div role="tabpanel" style={{ opacity: isPending ? 0.6 : 1 }}>
        <Suspense fallback={<p>Loading…</p>}>
          <ActivePanel />
        </Suspense>
      </div>
    </div>
  );
}
```

The urgent `setPendingId` gives instant feedback on the button. The transition keeps the old
panel visible (even if the new panel suspends, since the boundary already showed content) and
makes the heavy render interruptible.
:::

:::exercise Deferred chart
A `<Chart data={points} />` takes ~200 ms to render. A slider controls `smoothing`, which is used
to compute `points`. Make the slider feel instant.

**Solution**

```jsx
function SmoothedChart({ raw }) {
  const [smoothing, setSmoothing] = useState(5);
  const deferredSmoothing = useDeferredValue(smoothing);

  const points = useMemo(
    () => movingAverage(raw, deferredSmoothing),
    [raw, deferredSmoothing]
  );

  return (
    <>
      <input
        type="range" min={1} max={50}
        value={smoothing}
        onChange={(e) => setSmoothing(Number(e.target.value))}
      />
      <span>{smoothing}</span>
      <div style={{ opacity: smoothing !== deferredSmoothing ? 0.6 : 1 }}>
        <MemoChart data={points} />
      </div>
    </>
  );
}

const MemoChart = memo(Chart);
```

The slider and its label use the urgent `smoothing`. The chart uses the deferred value, and
`useMemo` + `memo` ensure the urgent render skips the heavy work entirely. While dragging, React
keeps abandoning stale chart renders and only finishes when it can.
:::

:::exercise Save button with an async action
Write a `<SaveButton onSave={asyncFn} />` that shows "Saving…" while the async function runs,
disables itself, and shows an error message if it throws, using `useTransition` (no manual
`isLoading` state).

**Solution**

```jsx
function SaveButton({ onSave }) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState(null);

  function handleClick() {
    setError(null);
    startTransition(async () => {
      try {
        await onSave();
      } catch (err) {
        startTransition(() => setError(err.message));   // after await: re-wrap
      }
    });
  }

  return (
    <>
      <button onClick={handleClick} disabled={isPending}>
        {isPending ? 'Saving…' : 'Save'}
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
```

`isPending` covers the entire async action. The error is caught locally (instead of bubbling to
an Error Boundary) and set inside a nested transition because it happens after `await`.
:::

:::remember
- Concurrent rendering lets React pause, resume and discard non-urgent renders.
- `const [isPending, startTransition] = useTransition()` marks state updates as non-urgent.
- Never transition a controlled input's own value; transition the expensive state instead.
- React 19: transitions accept async functions (Actions); re-wrap updates after `await`.
- Transitions keep visible content on screen instead of showing Suspense fallbacks.
- `useDeferredValue(value, initialValue?)` gives a lagging copy of a value; pair it with `memo`.
- Own the setter → `useTransition`; only have the value → `useDeferredValue`.
- Debounce reduces network work; deferred values reduce rendering work.
:::
