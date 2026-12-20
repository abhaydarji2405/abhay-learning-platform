# useMemo and useCallback: Skipping Work

:::goals
- Understand referential equality and why `{} !== {}` matters in React
- Use `useMemo` to cache expensive calculations and keep object identities stable
- Use `useCallback` to keep function identities stable
- Pair them correctly with `React.memo`
- Recognise when memoisation is useless or harmful
- Measure before optimising with the React DevTools Profiler
- Understand what the React Compiler (v1.0, October 2025) does and what it means for these hooks
:::

## First: referential equality

:::eli10 Twins are not the same person
Two twins look exactly alike, but they're two different people. In JavaScript, two objects that
look the same (`{ a: 1 }` and `{ a: 1 }`) are still two different objects. React asks "is this the
**same** person as last time?" not "does this person look the same?". Every time your component
runs, it creates new twins: new objects, new arrays, new functions.
:::

```js
1 === 1;                       // → true   primitives compare by value
'hi' === 'hi';                 // → true
{ a: 1 } === { a: 1 };         // → false  different objects
[1, 2] === [1, 2];             // → false
(() => {}) === (() => {});     // → false  different functions

const a = { x: 1 };
const b = a;
a === b;                       // → true   same reference
Object.is(a, b);               // → true   React uses Object.is
```

Every render runs your component function from the top, so every object, array and function
declared inside it is **brand new**:

```jsx
function Parent() {
  const style = { color: 'red' };          // new object each render
  const items = [1, 2, 3];                 // new array each render
  const handleClick = () => {};            // new function each render
  return <Child style={style} items={items} onClick={handleClick} />;
}
```

Usually that's completely fine. It matters in three situations:

1. The value is a **prop of a memoised child** (`React.memo`): a new reference defeats the memo.
2. The value is a **dependency** of `useEffect`, `useMemo` or `useCallback`: a new reference
   re-runs them every render.
3. The value is a **context provider value**: a new reference re-renders every consumer.

`useMemo` and `useCallback` solve these by returning the **same reference** until dependencies
change. `useMemo` also skips **expensive calculations**.

## useMemo

### Signature

```jsx
const cachedValue = useMemo(calculateValue, dependencies);
```

| Part             | What it is                                                             |
|------------------|------------------------------------------------------------------------|
| `calculateValue` | Pure function with no arguments that returns the value to cache        |
| `dependencies`   | Every reactive value used inside `calculateValue` (required)           |
| Returns          | First render: result of `calculateValue()`. Later: the cached result if deps are unchanged (`Object.is`), otherwise a fresh calculation |

### Example 1: skip an expensive calculation

```jsx
import { useMemo, useState } from 'react';

function TodoList({ todos, tab, theme }) {
  // Without useMemo, this filters 10,000 todos whenever `theme` changes too
  const visibleTodos = useMemo(
    () => filterTodos(todos, tab),
    [todos, tab]
  );

  return (
    <ul className={theme}>
      {visibleTodos.map((t) => <li key={t.id}>{t.text}</li>)}
    </ul>
  );
}
```

When `theme` changes, `todos` and `tab` are the same references, so React returns the cached
array without calling `filterTodos`.

### Example 2: a stable object for a memoised child or an effect

```jsx
function Map({ lat, lng, zoom }) {
  const options = useMemo(() => ({ center: { lat, lng }, zoom }), [lat, lng, zoom]);

  useEffect(() => {
    const map = createMap(options);
    return () => map.destroy();
  }, [options]);    // only re-runs when lat/lng/zoom change
  // ...
}
```

(Even better here: build `options` **inside** the effect and depend on `lat`, `lng`, `zoom`
directly. Prefer that when you can.)

### Example 3: derived data for many children

```jsx
function Dashboard({ orders }) {
  const stats = useMemo(() => {
    let revenue = 0;
    const byCountry = new Map();
    for (const o of orders) {
      revenue += o.total;
      byCountry.set(o.country, (byCountry.get(o.country) ?? 0) + o.total);
    }
    return { revenue, byCountry, count: orders.length };
  }, [orders]);

  return (
    <>
      <RevenueCard revenue={stats.revenue} />
      <CountryChart data={stats.byCountry} />   {/* memo child gets stable Map */}
    </>
  );
}
```

### What is "expensive"?

Measure it:

```jsx
console.time('filter');
const visibleTodos = filterTodos(todos, tab);
console.timeEnd('filter');   // → filter: 0.15ms
```

If it's consistently **above ~1 ms**, memoising it may help. Test with CPU throttling (DevTools
→ Performance → 4x slowdown) because your laptop is faster than your users' phones. Also test in
a production build; development mode is slower.

## useCallback

### Signature

```jsx
const cachedFn = useCallback(fn, dependencies);
```

| Part           | What it is                                                               |
|----------------|--------------------------------------------------------------------------|
| `fn`           | The function to cache. React doesn't call it; it returns it to you       |
| `dependencies` | Every reactive value referenced inside `fn`                              |
| Returns        | The same function as last render if deps are unchanged; otherwise the new `fn` |

:::concept useCallback is useMemo for functions
These two lines are equivalent:

```jsx
const handle = useCallback((id) => onSelect(id), [onSelect]);
const handle = useMemo(() => (id) => onSelect(id), [onSelect]);
```

`useMemo` caches the **result** of calling a function; `useCallback` caches **the function
itself**. Note that `useCallback` doesn't stop the function from being **created** each render
(the arrow is still evaluated); it just returns the old one instead of the new one.
:::

### Example: stable handler for a memoised child

```jsx
import { memo, useCallback, useState } from 'react';

const ShippingForm = memo(function ShippingForm({ onSubmit }) {
  console.log('ShippingForm rendered');   // expensive tree
  return <form onSubmit={(e) => { e.preventDefault(); onSubmit({ zip: '411001' }); }} />;
});

function ProductPage({ productId, referrer, theme }) {
  const handleSubmit = useCallback(
    (orderDetails) => {
      post(`/product/${productId}/buy`, { referrer, orderDetails });
    },
    [productId, referrer]
  );

  return (
    <div className={theme}>
      <ShippingForm onSubmit={handleSubmit} />  {/* skips re-render on theme change */}
    </div>
  );
}
```

Remove `useCallback` and `handleSubmit` is new on every render, so `memo` sees a changed prop and
`ShippingForm` re-renders whenever `theme` changes.

### Reducing dependencies with updater functions

```jsx
// ❌ todos in deps → handleAdd changes every time todos changes
const handleAdd = useCallback((text) => {
  setTodos([...todos, { id: nextId++, text }]);
}, [todos]);

// ✅ updater → no dependency on todos → never changes
const handleAdd = useCallback((text) => {
  setTodos((t) => [...t, { id: nextId++, text }]);
}, []);
```

### Functions used by effects

```jsx
function ChatRoom({ roomId }) {
  const createOptions = useCallback(() => ({ serverUrl, roomId }), [roomId]);

  useEffect(() => {
    const conn = createConnection(createOptions());
    conn.connect();
    return () => conn.disconnect();
  }, [createOptions]);
}
```

This works, but the simpler fix is to declare `createOptions` **inside** the effect and depend on
`roomId` directly. Reach for `useCallback` here only when the function must also be used outside
the effect.

### Custom hooks should return stable functions

```jsx
function useRouter() {
  const { dispatch } = useContext(RouterStateContext);

  const navigate = useCallback((url) => {
    dispatch({ type: 'navigate', url });
  }, [dispatch]);

  const goBack = useCallback(() => {
    dispatch({ type: 'back' });
  }, [dispatch]);

  return { navigate, goBack };
}
```

Callers may put `navigate` in effect deps or pass it to memoised children, so library-style hooks
should keep returned functions stable.

## React.memo: the partner

`useMemo`/`useCallback` alone don't stop renders. They only matter when something **compares**
the reference.

```jsx
const Row = memo(function Row({ item, onSelect }) {
  return <li onClick={() => onSelect(item.id)}>{item.name}</li>;
});
```

`memo(Component)` makes React skip re-rendering `Row` when **all props are `Object.is` equal** to
last time. You can pass a custom comparison `memo(Row, (prev, next) => prev.item.id ===
next.item.id)`, but it's rarely needed and easy to get wrong.

| Situation                                    | Child re-renders? |
|----------------------------------------------|-------------------|
| Plain child, parent re-renders               | Yes, always       |
| `memo` child, primitive props unchanged      | No                |
| `memo` child, new object/function prop       | **Yes** (memo wasted) |
| `memo` child, props memoised with `useMemo`/`useCallback` | No   |
| `memo` child reads a context that changed    | Yes               |
| `memo` child, its own state changed          | Yes               |
| `memo` child receives `children` JSX         | **Yes**: JSX elements are new objects each render |

:::warning children breaks memo
`<MemoCard><p>Hello</p></MemoCard>` passes a new `children` element every render, so `MemoCard`
always re-renders. Memoise the element (`useMemo(() => <p>Hello</p>, [])`) or restructure.
:::

## When memoisation is useless or harmful

:::eli10 Don't put a lock on a cardboard box
Memoising is like writing down an answer so you don't have to work it out again. If the sum is
"2 + 2", writing it down takes longer than just doing it. And if you write it on the wrong page
(wrong dependencies), you'll read the wrong answer later.
:::

```jsx
// ❌ useless: cheap calculation
const fullName = useMemo(() => `${first} ${last}`, [first, last]);

// ❌ useless: child isn't memoised, nothing compares the reference
const handleClick = useCallback(() => setOpen(true), []);
return <button onClick={handleClick}>Open</button>;   // DOM element, no memo

// ❌ useless: a dependency changes every render anyway
const config = { size };                                // new object
const value = useMemo(() => compute(config), [config]); // recomputes every render

// ❌ harmful: missing dependency → stale value bug
const total = useMemo(() => price * qty, [price]);      // qty changes ignored!
```

Costs of memoising:

- More code to read and maintain.
- Dependency arrays to keep correct (bugs when wrong).
- Memory to keep the cached value and old deps.
- A comparison on every render.

### Fix the structure first

Often you don't need memoisation at all if you restructure:

1. **Move state down.** If only a small part of the tree uses some state, put the state there
   so fewer components re-render.
2. **Lift content up / pass `children`.** A wrapper that owns state and receives `children`
   doesn't re-render those children when its state changes.
3. **Keep render pure** and avoid unnecessary effects that set state.

```jsx
// ❌ typing re-renders the expensive tree
function Page() {
  const [text, setText] = useState('');
  return (
    <>
      <input value={text} onChange={(e) => setText(e.target.value)} />
      <ExpensiveTree />
    </>
  );
}

// ✅ state moved down: ExpensiveTree is no longer affected
function Page() {
  return (
    <>
      <SearchInput />
      <ExpensiveTree />
    </>
  );
}
function SearchInput() {
  const [text, setText] = useState('');
  return <input value={text} onChange={(e) => setText(e.target.value)} />;
}
```

## Measure first

1. Install React DevTools → **Profiler** tab → record an interaction.
2. Look at the flame graph: which components rendered and how long they took.
3. Enable "Highlight updates when components render" to see unnecessary renders.
4. Use the `<Profiler id="x" onRender={...}>` component for numbers in code.
5. React 19.2 adds **Performance Tracks** in Chrome DevTools' Performance panel, showing the
   Scheduler and Components tracks alongside the browser's own timeline.

```jsx
import { Profiler } from 'react';

function onRender(id, phase, actualDuration, baseDuration) {
  const actual = actualDuration.toFixed(1);
  const base = baseDuration.toFixed(1);
  console.log(`${id} ${phase}: ${actual}ms (base ${base}ms)`);
}

<Profiler id="ProductGrid" onRender={onRender}>
  <ProductGrid />
</Profiler>
```

## How they work under the hood

:::concept The hook stores [value, deps]
On mount, `useMemo` calls `calculateValue()` and stores `[value, deps]` in the hook's
`memoizedState`. On update it compares each new dependency with the stored one using `Object.is`
(`areHookInputsEqual`). If all are equal, it returns the stored value; otherwise it recalculates
and stores the new pair. `useCallback` stores `[fn, deps]` the same way, without calling `fn`.

Important details:
- **It's a cache of size one.** Only the last value is kept. Toggling between two deps values
  recalculates each time.
- **It's a performance hint, not a guarantee.** React may throw away the cache (for example
  when a component suspends during its first mount, or in future features). Code must still be
  correct if the value is recalculated.
- In StrictMode development, React calls `calculateValue` twice on the first render to detect
  impurity.
:::

## The React Compiler (v1.0, October 2025)

:::eli10 A robot that writes the notes for you
Remembering where to put `useMemo` and `useCallback` is tiring and easy to get wrong. The React
Compiler is a robot that reads your components when you build your app and adds the "write the
answer down" notes automatically, in exactly the right places, with the right dependencies.
:::

The **React Compiler** is a build-time tool (a Babel plugin, also integrated into Vite, Next.js
and Expo setups) that analyses your components and hooks and **automatically memoises** values,
functions and JSX. Version **1.0** was released as stable in **October 2025**. It works with
React 17, 18 and 19 (older versions need the `react-compiler-runtime` package).

```bash
npm install --save-dev --save-exact babel-plugin-react-compiler@latest
```

```js
// vite.config.js
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [
    react({
      babel: { plugins: ['babel-plugin-react-compiler'] },
    }),
  ],
});
```

Next.js 16 supports it with `reactCompiler: true` in `next.config`.

What the compiler does, conceptually:

```jsx
// You write:
function TodoList({ todos, tab, theme }) {
  const visible = filterTodos(todos, tab);
  const handleClick = (id) => console.log(id);
  return <List items={visible} onClick={handleClick} className={theme} />;
}

// The compiler emits something like (simplified):
function TodoList({ todos, tab, theme }) {
  const $ = useMemoCache(6);           // internal cache slots
  let visible;
  if ($[0] !== todos || $[1] !== tab) {
    visible = filterTodos(todos, tab);
    $[0] = todos; $[1] = tab; $[2] = visible;
  } else {
    visible = $[2];
  }
  // ...the handler and the JSX element are cached the same way
}
```

It can even memoise **conditionally** and after early returns, which hand-written hooks can't.

### What this means for useMemo and useCallback

| Question                                          | Answer with the Compiler                          |
|---------------------------------------------------|---------------------------------------------------|
| Do I still need to write `useMemo`/`useCallback`? | Mostly no for new code. The compiler handles it.  |
| Should I delete existing ones?                    | Not blindly. Removing them can change effect behaviour. Leave them or remove carefully with tests. |
| Is there still a use for manual memoisation?      | Yes, as an escape hatch: e.g. to guarantee a stable dependency for an effect, or in code the compiler skips |
| Do I still need `React.memo`?                     | Usually not; the compiler memoises JSX so children are skipped |
| What does the compiler require?                   | Code that follows the Rules of React: pure render, no mutation of props/state, hooks rules |
| What if a component breaks the rules?             | The compiler skips (bails out of) that component; it still works, just without optimisation |

:::tip Lint with the compiler rules
Recent `eslint-plugin-react-hooks` versions include compiler-powered rules in their recommended
preset. They report code the compiler can't optimise (mutating props, reading refs in render,
setting state in render). Enable them even before turning on the compiler: they flag real bugs.
You can opt a component out with the `"use no memo"` directive while you fix it.
:::

:::note You still need to understand memoisation
Even with the compiler, you need to know referential equality to debug effects that fire too
often, to read existing codebases (millions of lines use these hooks), and to reason about
context values and library APIs. The compiler removes the busywork, not the concept.
:::

## Common mistakes

:::warning useMemo and useCallback pitfalls
1. **Memoising everything** "just in case" → noise, memory, and dependency bugs.
2. **Missing dependencies** → stale values. Let the linter fill them in.
3. **Object/array dependencies that change every render** → memo recalculates every time.
4. **`useCallback` without a memoised consumer** → no benefit.
5. **Side effects inside `useMemo`** (fetching, setting state) → use an effect instead.
6. **Relying on `useMemo` for correctness** (e.g. "this object must be created once") → use
   `useState(() => create())` or a ref, which are guaranteed.
7. **Forgetting `children` and inline JSX props** defeat `React.memo`.
:::

## When to use, when not to

| Use `useMemo` / `useCallback` when...                         | Skip them when...                            |
|----------------------------------------------------------------|----------------------------------------------|
| A calculation is measurably slow (> ~1 ms)                     | The calculation is trivial                   |
| Passing objects/functions to a `memo` child                    | The child isn't memoised / is a DOM element  |
| The value is an effect/hook dependency and must stay stable    | You can move it inside the effect            |
| Building a context value                                       | The React Compiler is enabled (it's automatic) |
| Returning functions from a reusable custom hook                | You haven't measured a problem               |

## Comparison

| Tool                       | Caches                 | Purpose                                  |
|----------------------------|------------------------|------------------------------------------|
| `useMemo(fn, deps)`        | Result of `fn()`       | Skip expensive work, stable objects      |
| `useCallback(fn, deps)`    | `fn` itself            | Stable function identity                 |
| `React.memo(Component)`    | Rendered output        | Skip re-rendering when props are equal   |
| `useState(() => x)`        | Value, forever         | Guaranteed one-time creation             |
| `useRef`                   | Mutable box            | Values that never trigger renders        |
| `cache(fn)` (RSC)          | Result per request     | Dedupe server data fetching (Volume 3)   |
| React Compiler             | Everything, automatically | Remove manual memoisation             |

## Practice

:::question Q1. What's the difference between useMemo and useCallback?
**Answer:** `useMemo(fn, deps)` calls `fn` and caches its **return value**. `useCallback(fn,
deps)` caches **the function itself** without calling it. `useCallback(fn, deps)` is the same as
`useMemo(() => fn, deps)`.
:::

:::question Q2. Does this useCallback improve performance?
```jsx
const onClick = useCallback(() => setOpen(true), []);
return <button onClick={onClick}>Open</button>;
```
**Answer:** No. `<button>` is a DOM element; React doesn't skip rendering it based on prop
identity, and nothing else compares the function. It only adds overhead. It helps only if the
function goes to a `memo` component, a hook dependency, or a context value.
:::

:::question Q3. Why does `MemoChild` still re-render here?
```jsx
const MemoChild = memo(Child);
function Parent() {
  const [n, setN] = useState(0);
  return <MemoChild config={{ dark: true }} onPick={() => {}} />;
}
```
**Answer:** `config` is a new object and `onPick` is a new function on every render of `Parent`,
so the shallow prop comparison fails. Hoist the constant object outside the component (or
`useMemo` it) and wrap the function in `useCallback`, or enable the React Compiler.
:::

:::question Q4. Can you rely on useMemo to run the calculation only once?
**Answer:** No. It's a performance optimisation; React may discard the cache. For a value that
must be created exactly once per component instance, use `useState(() => create())` or a ref with
lazy initialisation.
:::

:::question Q5. What does the React Compiler do and what does it need from your code?
**Answer:** At build time it analyses components and hooks and automatically inserts memoisation
for values, callbacks and JSX, so you rarely need `useMemo`, `useCallback` or `memo`. It requires
code that follows the Rules of React (pure rendering, no mutation of props/state, Rules of
Hooks); components that break them are skipped.
:::

:::question Q6. Name two ways to avoid re-renders without any memoisation.
**Answer:** (1) **Move state down** into the smallest component that needs it. (2) **Pass
children / lift content up** so a stateful wrapper receives elements created by its parent, which
React can skip when only the wrapper's state changes.
:::

:::exercise Optimise a slow list
`<ProductGrid>` re-renders 2,000 `ProductCard`s whenever the user types in a search box in the
same component, even though filtering only happens on "Apply". Optimise it.

```jsx
function ProductGrid({ products }) {
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const filtered = products.filter((p) => p.name.includes(query));
  return (
    <>
      <input value={draft} onChange={(e) => setDraft(e.target.value)} />
      <button onClick={() => setQuery(draft)}>Apply</button>
      {filtered.map((p) => (
        <ProductCard key={p.id} product={p} onAdd={() => addToCart(p.id)} />
      ))}
    </>
  );
}
```

**Solution**

```jsx
const ProductCard = memo(function ProductCard({ product, onAdd }) {
  return (
    <article>
      <h3>{product.name}</h3>
      <button onClick={() => onAdd(product.id)}>Add</button>
    </article>
  );
});

function ProductGrid({ products }) {
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');

  const filtered = useMemo(
    () => products.filter((p) => p.name.includes(query)),
    [products, query]
  );
  const handleAdd = useCallback((id) => addToCart(id), []);

  return (
    <>
      <input value={draft} onChange={(e) => setDraft(e.target.value)} />
      <button onClick={() => setQuery(draft)}>Apply</button>
      {filtered.map((p) => (
        <ProductCard key={p.id} product={p} onAdd={handleAdd} />
      ))}
    </>
  );
}
```

`memo` lets cards skip rendering when their props are equal. `handleAdd` is one stable function
taking the id (instead of a new closure per card). `filtered` keeps the same array and the same
product references while typing. An alternative with no memo at all: move `draft` and the input
into a separate `SearchBox` component that calls `onApply(draft)`.
:::

:::exercise Stable context value
Make this provider avoid re-rendering consumers when the parent re-renders for unrelated reasons.

```jsx
function SettingsProvider({ children }) {
  const [settings, setSettings] = useState(defaults);
  const update = (key, value) => setSettings({ ...settings, [key]: value });
  return <SettingsContext value={{ settings, update }}>{children}</SettingsContext>;
}
```

**Solution**

```jsx
function SettingsProvider({ children }) {
  const [settings, setSettings] = useState(defaults);

  const update = useCallback((key, value) => {
    setSettings((s) => ({ ...s, [key]: value }));   // updater: no deps
  }, []);

  const value = useMemo(() => ({ settings, update }), [settings, update]);

  return <SettingsContext value={value}>{children}</SettingsContext>;
}
```

The updater form removes `settings` from `update`'s dependencies, so `update` never changes. The
context value only changes when `settings` changes.
:::

:::exercise Spot the stale memo
Find and fix the bug.

```jsx
function Invoice({ items, taxRate }) {
  const total = useMemo(() => {
    const subtotal = items.reduce((s, i) => s + i.price * i.qty, 0);
    return subtotal * (1 + taxRate);
  }, [items]);
  return <p>Total: {total.toFixed(2)}</p>;
}
```

**Solution**

`taxRate` is used inside the calculation but missing from the dependency array, so changing the
tax rate shows a stale total until `items` changes.

```jsx
const total = useMemo(() => {
  const subtotal = items.reduce((s, i) => s + i.price * i.qty, 0);
  return subtotal * (1 + taxRate);
}, [items, taxRate]);
```

Better still: this calculation is cheap for typical invoices, so just compute it during render
without `useMemo`. The `exhaustive-deps` lint rule would have caught the bug.
:::

:::remember
- Objects, arrays and functions are new on every render; React compares with `Object.is`.
- `useMemo` caches a calculated value; `useCallback` caches a function.
- They only help when something compares the reference: `memo`, hook deps, context values.
- Memoise expensive work (measured > ~1 ms), not trivial work.
- Restructure first: move state down, pass children.
- `useMemo` is a hint, not a guarantee; use `useState`/refs for one-time creation.
- The React Compiler 1.0 (Oct 2025) memoises automatically for code that follows the Rules of React.
:::
