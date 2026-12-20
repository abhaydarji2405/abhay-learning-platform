# Building Custom Hooks

:::goals
- Know what makes a function a custom hook and how to name it
- Understand that custom hooks share **logic**, never **state**
- Compose hooks out of other hooks
- Choose a return shape: tuple vs object
- Build 16 production-quality hooks step by step
- Test custom hooks with `renderHook`
:::

## What is a custom hook?

:::eli10 Your own Lego piece
React gives you basic Lego bricks: `useState`, `useEffect`, `useRef`... A custom hook is a new
piece you glue together from those bricks, like a "wheel" piece made from four basic bricks. Now
any time you need a wheel, you grab your piece instead of rebuilding it. Every car that uses the
wheel piece gets its **own** wheels, though; they don't share one wheel.
:::

A custom hook is a **JavaScript function whose name starts with `use` and that calls other
hooks**. That's the whole definition.

```jsx
// Before: logic inside the component
function StatusBar() {
  const [isOnline, setIsOnline] = useState(true);
  useEffect(() => {
    const on = () => setIsOnline(true);
    const off = () => setIsOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return <p>{isOnline ? 'Online' : 'Offline'}</p>;
}

// After: logic extracted into a reusable hook
function StatusBar() {
  const isOnline = useOnlineStatus();
  return <p>{isOnline ? 'Online' : 'Offline'}</p>;
}
```

### Rules and conventions

- **Name starts with `use` + capital letter**: `useOnlineStatus`, not `useonline` or
  `getOnlineStatus`. The linter relies on it.
- **Only call it at the top level** of components or other hooks (all Rules of Hooks apply).
- **It must call at least one hook.** Otherwise it's a regular function; don't prefix it.
- **Keep it pure during render.** Side effects go in effects or returned event handlers.
- **Name it after the purpose, not the lifecycle.** `useChatRoom(roomId)` is good;
  `useMount(fn)` or `useEffectOnce(fn)` hide what's going on and fight React's model.

### Sharing logic, not state

```jsx
function useCounter() {
  const [count, setCount] = useState(0);
  return [count, () => setCount((c) => c + 1)];
}

function A() {
  const [n, inc] = useCounter();
  return <button onClick={inc}>A: {n}</button>;
}
function B() {
  const [n, inc] = useCounter();
  return <button onClick={inc}>B: {n}</button>;
}
// Clicking A doesn't change B: each call has its own state
```

To share **state**, lift it up, put it in context, or use an external store
(`useSyncExternalStore`, Redux, Zustand). A custom hook can wrap any of those (like
`useCart()` reading a context).

### Composing hooks

Custom hooks can call other custom hooks. Data flows between them on every render, like pipes:

```jsx
function SearchPage() {
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebounce(query, 300);                  // hook 1
  const { data, status } = useFetch(`/api/search?q=${debouncedQuery}`); // hook 2
  const isMobile = useMediaQuery('(max-width: 640px)');            // hook 3
  // ...
}
```

Because every hook re-runs on each render, the output of one is always fresh input for the next.

### Return shapes: tuple or object?

| Shape                  | Example                                     | Use when                                 |
|------------------------|---------------------------------------------|------------------------------------------|
| Single value           | `const isOnline = useOnlineStatus()`        | One thing to return                      |
| Tuple `[a, b]`         | `const [on, toggle] = useToggle()`          | 2 values, mirrors `useState`, callers rename freely |
| Object `{ a, b, c }`   | `const { data, error, status } = useFetch()` | 3+ values, optional parts, self-documenting |

:::tip Make returned functions stable
Callers may put returned functions in effect dependencies or pass them to memoised children.
Wrap them in `useCallback` (or rely on the React Compiler) so they don't change every render.
For tuples, `as const` in TypeScript keeps the tuple types precise.
:::

## The hook collection

Each hook below includes the code, a usage example and notes on the important decisions.

### 1. useToggle

```jsx
import { useCallback, useState } from 'react';

export function useToggle(initial = false) {
  const [value, setValue] = useState(initial);
  const toggle = useCallback((next) => {
    // accept an explicit boolean, otherwise flip
    setValue((v) => (typeof next === 'boolean' ? next : !v));
  }, []);
  return [value, toggle];
}

// usage
function Faq({ q, a }) {
  const [open, toggle] = useToggle();
  return (
    <div>
      <button aria-expanded={open} onClick={() => toggle()}>{q}</button>
      {open && <p>{a}</p>}
    </div>
  );
}
```

`onClick={toggle}` would pass the click event as `next`; the `typeof next === 'boolean'` check
makes that safe anyway.

### 2. useCounter

```jsx
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));  // module level

export function useCounter(
  initial = 0,
  { min = -Infinity, max = Infinity, step = 1 } = {}
) {
  const [count, setCount] = useState(initial);

  const increment = useCallback(
    () => setCount((c) => clamp(c + step, min, max)), [step, min, max]);
  const decrement = useCallback(
    () => setCount((c) => clamp(c - step, min, max)), [step, min, max]);
  const reset = useCallback(() => setCount(initial), [initial]);
  const set = useCallback((n) => setCount(clamp(n, min, max)), [min, max]);

  return { count, increment, decrement, reset, set };
}

// usage
function Quantity() {
  const { count, increment, decrement } = useCounter(1, { min: 1, max: 10 });
  return (
    <div>
      <button onClick={decrement} disabled={count === 1}>-</button>
      <span>{count}</span>
      <button onClick={increment} disabled={count === 10}>+</button>
    </div>
  );
}
```

### 3. useLocalStorage

```jsx
export function useLocalStorage(key, initialValue) {
  const [value, setValue] = useState(() => {
    if (typeof window === 'undefined') return initialValue;   // SSR safe
    try {
      const raw = window.localStorage.getItem(key);
      return raw !== null ? JSON.parse(raw) : initialValue;
    } catch {
      return initialValue;                                      // corrupt JSON
    }
  });

  // write when the value changes
  useEffect(() => {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // quota exceeded or private mode: ignore or report
    }
  }, [key, value]);

  // sync when another tab changes the same key
  useEffect(() => {
    function onStorage(e) {
      if (e.key !== key || e.storageArea !== window.localStorage) return;
      try {
        setValue(e.newValue !== null ? JSON.parse(e.newValue) : initialValue);
      } catch { /* ignore */ }
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [key, initialValue]);

  const remove = useCallback(() => {
    window.localStorage.removeItem(key);
    setValue(initialValue);
  }, [key, initialValue]);

  return [value, setValue, remove];
}

// usage
function Settings() {
  const [theme, setTheme] = useLocalStorage('theme', 'light');
  return (
    <select value={theme} onChange={(e) => setTheme(e.target.value)}>
      <option value="light">Light</option>
      <option value="dark">Dark</option>
    </select>
  );
}
```

Notes:

- `setValue` is the real React setter, so updater functions work:
  `setTodos((t) => [...t, todo])`.
- The lazy initializer reads storage only once.
- With SSR, the server renders `initialValue`; if storage differs, the client's first render
  differs from the HTML (hydration mismatch). For SSR apps, read storage in an effect after
  hydration, or use the `useSyncExternalStore` version from Chapter 11.
- `initialValue` is a dependency of the sync effect, so pass a primitive or a module-level
  constant. An inline object (`useLocalStorage('prefs', {})`) is new every render and would
  re-subscribe the `storage` listener each time.

### 4. useDebounce (value)

```jsx
export function useDebounce(value, delay = 300) {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(id);      // value changed before delay → cancel
  }, [value, delay]);

  return debounced;
}

// usage
function UserSearch() {
  const [text, setText] = useState('');
  const query = useDebounce(text, 400);
  const { data } = useFetch(query ? `/api/users?q=${encodeURIComponent(query)}` : null);
  return (
    <>
      <input value={text} onChange={(e) => setText(e.target.value)} />
      <ul>{data?.map((u) => <li key={u.id}>{u.name}</li>)}</ul>
    </>
  );
}
```

The cleanup is the debounce: each new `value` cancels the previous timer.

:::note Debouncing a callback instead of a value
Sometimes you want `debouncedSave(text)` rather than a debounced value:

```jsx
export function useDebouncedCallback(callback, delay = 300) {
  const timer = useRef(null);
  const latest = useRef(callback);
  useLayoutEffect(() => { latest.current = callback; });
  useEffect(() => () => clearTimeout(timer.current), []);      // cancel on unmount

  return useCallback((...args) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => latest.current(...args), delay);
  }, [delay]);
}
```

This returned function is called from event handlers, so it uses the latest-ref pattern rather
than `useEffectEvent` (Effect Events may only be called from effects).
:::

### 5. useThrottle (value)

```jsx
export function useThrottle(value, interval = 200) {
  const [throttled, setThrottled] = useState(value);
  const lastRun = useRef(0);

  useEffect(() => {
    const now = Date.now();
    const remaining = interval - (now - lastRun.current);

    if (remaining <= 0) {
      lastRun.current = now;           // leading edge: update immediately
      setThrottled(value);
      return;
    }
    const id = setTimeout(() => {      // trailing edge: last value wins
      lastRun.current = Date.now();
      setThrottled(value);
    }, remaining);
    return () => clearTimeout(id);
  }, [value, interval]);

  return throttled;
}

// usage: update a scroll indicator at most every 100ms
function ScrollProgress() {
  const [y, setY] = useState(0);
  useEventListener(window, 'scroll', () => setY(window.scrollY));
  const throttledY = useThrottle(y, 100);
  return <ProgressBar value={throttledY} />;
}
```

| Technique  | Fires                                    | Good for                      |
|------------|------------------------------------------|-------------------------------|
| Debounce   | Once, after input stops for `delay`      | Search boxes, autosave, resize end |
| Throttle   | At most once per `interval` while input continues | Scroll, mousemove, drag  |

### 6. usePrevious

```jsx
// State-based: safe under concurrent rendering, no ref reads during render
export function usePrevious(value) {
  const [current, setCurrent] = useState(value);
  const [previous, setPrevious] = useState(undefined);

  if (!Object.is(value, current)) {
    setPrevious(current);
    setCurrent(value);
  }
  return previous;
}

// usage
function Stock({ price }) {
  const prev = usePrevious(price);
  const dir = prev === undefined || prev === price ? '' : price > prev ? 'up' : 'down';
  return <span className={dir}>{price}</span>;
}
```

This returns the previous **different** value. The widely used ref version
(`useEffect(() => { ref.current = value })` + `return ref.current`) returns the value from the
previous **render** and reads a ref during render, which the React Compiler's lint rules flag.

### 7. useFetch (with abort + cache)

```jsx
const cache = new Map();   // url → data (module-level: shared by all components)

export function useFetch(url, { ttl = 30_000 } = {}) {
  const [state, setState] = useState(() => {
    const hit = url && cache.get(url);
    return hit && Date.now() - hit.time < ttl
      ? { status: 'success', data: hit.data, error: null }
      : { status: url ? 'loading' : 'idle', data: undefined, error: null };
  });
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    if (!url) {
      setState({ status: 'idle', data: undefined, error: null });
      return;
    }
    const hit = cache.get(url);
    const fresh = hit && Date.now() - hit.time < ttl;
    if (fresh && reloadToken === 0) {
      setState({ status: 'success', data: hit.data, error: null });
      return;
    }

    const controller = new AbortController();
    // keep showing stale data while revalidating
    setState((s) => ({ status: 'loading', data: hit?.data ?? s.data, error: null }));

    fetch(url, { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        cache.set(url, { data, time: Date.now() });
        setState({ status: 'success', data, error: null });
      })
      .catch((error) => {
        if (error.name === 'AbortError') return;
        setState((s) => ({ status: 'error', data: s.data, error }));
      });

    return () => controller.abort();
  }, [url, ttl, reloadToken]);

  const refetch = useCallback(() => {
    if (url) cache.delete(url);
    setReloadToken((t) => t + 1);
  }, [url]);

  return { ...state, isLoading: state.status === 'loading', refetch };
}

// usage
function Repo({ name }) {
  const url = `https://api.github.com/repos/${name}`;
  const { data, error, isLoading, refetch } = useFetch(url);
  if (error) {
    return <p>Error: {error.message} <button onClick={refetch}>Retry</button></p>;
  }
  if (isLoading && !data) return <p>Loading…</p>;
  return <p>{data.full_name}: ⭐ {data.stargazers_count}</p>;
}
```

Decisions explained:

- **Abort** on URL change or unmount prevents race conditions and wasted bandwidth.
- **Module-level cache** with a TTL makes revisits instant (stale-while-revalidate light).
- **`null` URL** means "don't fetch yet" (dependent queries).
- **`refetch`** clears the cache entry and bumps a token to re-run the effect.

:::tip This is why TanStack Query exists
Our hook still lacks request deduplication, retries, background refetch on focus, garbage
collection, mutations and invalidation, pagination, and devtools. Build this once to understand
it; use TanStack Query (`useQuery`) or your framework's data layer in production (Chapter 15).
:::

### 8. useAsync

For **imperative** async work triggered by events (submit, click), not by render.

```jsx
export function useAsync(asyncFn) {
  const [state, setState] = useState({ status: 'idle', data: undefined, error: null });
  const callId = useRef(0);
  const latestFn = useRef(asyncFn);
  useLayoutEffect(() => { latestFn.current = asyncFn; });

  useEffect(() => () => { callId.current++; }, []);   // invalidate on unmount

  const run = useCallback(async (...args) => {
    const id = ++callId.current;                    // only the latest call may set state
    setState((s) => ({ ...s, status: 'pending', error: null }));
    try {
      const data = await latestFn.current(...args);
      if (id === callId.current) setState({ status: 'success', data, error: null });
      return data;
    } catch (error) {
      if (id === callId.current) setState({ status: 'error', data: undefined, error });
      throw error;
    }
  }, []);

  return { ...state, run, isPending: state.status === 'pending' };
}

// usage
function DeleteButton({ id }) {
  const { run, isPending, error } = useAsync((itemId) => api.deleteItem(itemId));
  return (
    <>
      <button disabled={isPending} onClick={() => run(id).catch(() => {})}>
        {isPending ? 'Deleting…' : 'Delete'}
      </button>
      {error && <small>{error.message}</small>}
    </>
  );
}
```

The call-id counter ensures that if `run` is called twice, only the latest result wins. In React
19 you can often replace this hook with `useTransition` + async actions or `useActionState`
(Chapters 10 and 12).

### 9. useEventListener

```jsx
export function useEventListener(target, type, handler, options) {
  const onEvent = useEffectEvent((e) => handler(e));   // React 19.2

  useEffect(() => {
    const el = target && 'current' in target ? target.current : target;
    if (!el?.addEventListener) return;
    const listener = (e) => onEvent(e);
    el.addEventListener(type, listener, options);
    return () => el.removeEventListener(type, listener, options);
  }, [target, type, options]);
}

// usage
useEventListener(window, 'keydown', (e) => {
  if (e.key === 'Escape') onClose();      // latest onClose, no re-subscribe
});
```

For React versions before 19.2, replace `useEffectEvent` with the latest-ref pattern
(`useRef` + `useLayoutEffect` updating `ref.current`).

### 10. useOnClickOutside

```jsx
export function useOnClickOutside(ref, handler) {
  const onOutside = useEffectEvent((event) => handler(event));

  useEffect(() => {
    function listener(event) {
      const el = ref.current;
      if (!el || el.contains(event.target)) return;   // inside: ignore
      onOutside(event);
    }
    document.addEventListener('pointerdown', listener);
    return () => document.removeEventListener('pointerdown', listener);
  }, [ref]);
}

// usage
function Dropdown() {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useOnClickOutside(ref, () => setOpen(false));
  return (
    <div ref={ref}>
      <button onClick={() => setOpen((o) => !o)}>Menu</button>
      {open && <ul className="menu"><li>Profile</li><li>Logout</li></ul>}
    </div>
  );
}
```

`pointerdown` covers mouse, touch and pen, and fires before focus moves. Portaled content (menus
rendered into `document.body`) is outside `ref` in the DOM, so accept an array of refs if you
use portals.

### 11. useMediaQuery

```jsx
export function useMediaQuery(query, serverFallback = false) {
  const subscribe = useCallback(
    (callback) => {
      const mql = window.matchMedia(query);
      mql.addEventListener('change', callback);
      return () => mql.removeEventListener('change', callback);
    },
    [query]
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => serverFallback
  );
}

// usage
function Layout({ children }) {
  const isMobile = useMediaQuery('(max-width: 640px)');
  const prefersDark = useMediaQuery('(prefers-color-scheme: dark)');
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const Shell = isMobile ? MobileShell : DesktopShell;
  return <Shell reduceMotion={reduceMotion} dark={prefersDark}>{children}</Shell>;
}
```

Prefer CSS media queries for pure styling; use this hook when the **component tree** must differ.

### 12. useWindowSize

```jsx
let size = { width: 0, height: 0 };
const serverSize = { width: 0, height: 0 };

function getSize() {
  if (size.width !== window.innerWidth || size.height !== window.innerHeight) {
    size = { width: window.innerWidth, height: window.innerHeight };   // cached object
  }
  return size;
}

function subscribe(callback) {
  window.addEventListener('resize', callback);
  return () => window.removeEventListener('resize', callback);
}

export function useWindowSize() {
  return useSyncExternalStore(subscribe, getSize, () => serverSize);
}

// usage
function Canvas() {
  const { width, height } = useWindowSize();
  return <canvas width={width} height={height} />;
}
```

Every component re-renders on each resize event that changes the size. If that's too often,
combine with `useThrottle`, or read only the dimension you need (`useWindowWidth` from Chapter 11).

### 13. useInterval (Dan Abramov's pattern)

`setInterval` and hooks clash: the callback closes over old state, and recreating the interval on
every render resets its timing. Dan Abramov's well-known solution keeps the **latest callback in a
ref** and the interval itself depends only on `delay`.

```jsx
export function useInterval(callback, delay) {
  const savedCallback = useRef(callback);

  // remember the latest callback after every commit
  useLayoutEffect(() => {
    savedCallback.current = callback;
  }, [callback]);

  // set up the interval; only restart when delay changes
  useEffect(() => {
    if (delay === null) return;                // null pauses
    const id = setInterval(() => savedCallback.current(), delay);
    return () => clearInterval(id);
  }, [delay]);
}

// usage
function Countdown({ from = 10 }) {
  const [n, setN] = useState(from);
  const [running, setRunning] = useState(true);

  useInterval(() => {
    if (n <= 1) setRunning(false);
    setN(n - 1);                               // reads latest n, no stale closure
  }, running ? 1000 : null);

  return <p>{n}</p>;
}
```

Why it works: the interval calls `savedCallback.current()`, which always points at the callback
from the latest render. The React 19.2 version replaces the ref with `useEffectEvent`
(Chapter 13):

```jsx
export function useInterval(callback, delay) {
  const onTick = useEffectEvent(callback);
  useEffect(() => {
    if (delay === null) return;
    const id = setInterval(() => onTick(), delay);
    return () => clearInterval(id);
  }, [delay]);
}
```

### 14. useIntersectionObserver

```jsx
export function useIntersectionObserver({
  root = null,
  rootMargin = '0px',
  threshold = 0,            // a number, or a stable (module-level) array
  freezeOnceVisible = false,
} = {}) {
  const [entry, setEntry] = useState(null);
  const frozen = freezeOnceVisible && entry?.isIntersecting;

  // callback ref: works even if the element mounts later or changes
  const ref = useCallback(
    (node) => {
      if (!node || frozen) return;
      const observer = new IntersectionObserver(([e]) => setEntry(e), {
        root, rootMargin, threshold,
      });
      observer.observe(node);
      return () => observer.disconnect();        // React 19 ref cleanup
    },
    [root, rootMargin, threshold, frozen]
  );

  return [ref, entry, Boolean(entry?.isIntersecting)];
}

// usage: lazy-load an image
function LazyImage({ src, alt }) {
  const [ref, , isVisible] = useIntersectionObserver({
    rootMargin: '200px',
    freezeOnceVisible: true,
  });
  return (
    <div ref={ref} style={{ minHeight: 200 }}>
      {isVisible ? <img src={src} alt={alt} /> : null}
    </div>
  );
}

// usage: infinite scroll sentinel
function Feed({ loadMore, hasMore }) {
  const [sentinelRef, , atBottom] = useIntersectionObserver({ rootMargin: '400px' });
  useEffect(() => {
    if (atBottom && hasMore) loadMore();
  }, [atBottom, hasMore, loadMore]);
  return (
    <>
      <PostList />
      <div ref={sentinelRef} aria-hidden="true" />
    </>
  );
}
```

Using a callback ref (instead of a ref object + effect) means the observer attaches whenever the
node appears, even if it's rendered conditionally later. The ref cleanup function requires React
19; in older versions, handle `node === null` to disconnect.

### 15. useOnlineStatus (useSyncExternalStore)

```jsx
function subscribe(callback) {
  window.addEventListener('online', callback);
  window.addEventListener('offline', callback);
  return () => {
    window.removeEventListener('online', callback);
    window.removeEventListener('offline', callback);
  };
}

export function useOnlineStatus() {
  const isOnline = useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true                                  // server: assume online
  );
  useDebugValue(isOnline ? 'Online' : 'Offline');
  return isOnline;
}

// usage
function SaveButton({ onSave }) {
  const isOnline = useOnlineStatus();
  return (
    <button onClick={onSave} disabled={!isOnline}>
      {isOnline ? 'Save' : 'Reconnecting…'}
    </button>
  );
}
```

`navigator.onLine === true` only means "connected to a network", not "the internet works".
Combine with failed-request detection for critical flows.

### 16. useCopyToClipboard

```jsx
export function useCopyToClipboard({ resetAfter = 2000 } = {}) {
  const [copied, setCopied] = useState(null);     // the copied text, or null
  const [error, setError] = useState(null);
  const timer = useRef(null);

  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = useCallback(async (text) => {
    if (!navigator?.clipboard) {
      setError(new Error('Clipboard API not available'));
      return false;
    }
    try {
      await navigator.clipboard.writeText(text);   // needs a secure context (https)
      setCopied(text);
      setError(null);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(null), resetAfter);
      return true;
    } catch (err) {
      setError(err);                                // permission denied, etc.
      setCopied(null);
      return false;
    }
  }, [resetAfter]);

  return { copied, error, copy };
}

// usage
function CodeBlock({ code }) {
  const { copied, copy } = useCopyToClipboard();
  return (
    <div className="code">
      <pre>{code}</pre>
      <button onClick={() => copy(code)}>{copied ? 'Copied!' : 'Copy'}</button>
    </div>
  );
}
```

Call `copy` from a user gesture (click); browsers may refuse clipboard writes otherwise.

## Testing custom hooks with renderHook

`renderHook` from `@testing-library/react` renders a tiny test component that calls your hook
and gives you its latest return value in `result.current`.

```bash
npm install --save-dev vitest @testing-library/react jsdom
```

```jsx
// useCounter.test.jsx
import { renderHook, act } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import { useCounter } from './useCounter';

describe('useCounter', () => {
  test('starts at the initial value', () => {
    const { result } = renderHook(() => useCounter(5));
    expect(result.current.count).toBe(5);
  });

  test('increments and respects max', () => {
    const { result } = renderHook(() => useCounter(9, { max: 10 }));
    act(() => result.current.increment());
    act(() => result.current.increment());
    expect(result.current.count).toBe(10);
  });
});
```

`act()` makes sure React has processed the update and re-rendered before you assert.

### Changing props with rerender

```jsx
import { vi } from 'vitest';
import { useDebounce } from './useDebounce';

test('debounces the value', () => {
  vi.useFakeTimers();
  const { result, rerender } = renderHook(({ value }) => useDebounce(value, 300), {
    initialProps: { value: 'a' },
  });

  rerender({ value: 'ab' });
  expect(result.current).toBe('a');           // not yet

  act(() => vi.advanceTimersByTime(300));
  expect(result.current).toBe('ab');          // now updated
  vi.useRealTimers();
});
```

### Async hooks with waitFor

```jsx
import { renderHook, waitFor } from '@testing-library/react';

test('useFetch loads data', async () => {
  globalThis.fetch = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ name: 'react' }),
  });

  const { result } = renderHook(() => useFetch('/api/repo'));
  expect(result.current.isLoading).toBe(true);

  await waitFor(() => expect(result.current.status).toBe('success'));
  expect(result.current.data).toEqual({ name: 'react' });
});
```

### Hooks that need a provider

```jsx
test('useCart reads from the provider', () => {
  const wrapper = ({ children }) => <CartProvider>{children}</CartProvider>;
  const { result } = renderHook(() => useCart(), { wrapper });
  expect(result.current.items).toEqual([]);
});
```

:::tip What to test
Test behaviour through the hook's public API: returned values after actions, effects visible
from outside (calls to mocked APIs, timers), and cleanup (no updates after unmount; call
`unmount()` from `renderHook`'s result). Don't test React itself (that `useState` stores values).
:::

## Common mistakes

:::warning Custom hook pitfalls
1. **Expecting shared state** between components that call the same hook.
2. **Lifecycle-named hooks** (`useMount`, `useUpdateEffect`) that hide intent and dodge
   dependency rules.
3. **Returning new functions/objects every render** → consumers' effects re-run.
4. **Forgetting cleanup** in hooks that subscribe, time or fetch.
5. **Calling hooks conditionally inside the custom hook** → Rules of Hooks apply inside too.
6. **Prefixing non-hook helpers with `use`**.
7. **Hooks that do too much** (`useEverything`). Small, focused, composable hooks are easier to
   test and reuse.
:::

## When to extract a custom hook

| Extract when...                                               | Don't extract when...                     |
|---------------------------------------------------------------|-------------------------------------------|
| Two or more components duplicate the same hook logic          | It's used once and short                  |
| An effect talks to an external system (give it a clear name)  | You'd only rename `useState`              |
| You want to test stateful logic in isolation                  | The abstraction would need many flags     |
| A component is hard to read because of hook plumbing          | It hides important data flow from readers |

## Practice

:::question Q1. What makes a function a custom hook?
**Answer:** Its name starts with `use` followed by a capital letter, and it calls at least one
other hook. Everything else (arguments, return shape) is up to you.
:::

:::question Q2. Two components call `useToggle()`. Toggling one doesn't affect the other. Why?
**Answer:** Each call to a hook creates independent state stored on the calling component's
fiber. Custom hooks reuse **logic**, not **state**.
:::

:::question Q3. Why does `useInterval` keep the callback in a ref (or Effect Event)?
**Answer:** So the interval can call the latest callback (with fresh state) without being torn
down and recreated on every render, which would reset its timing. The effect depends only on
`delay`.
:::

:::question Q4. When should a hook return a tuple vs an object?
**Answer:** A tuple for two closely related values (like `useState`), because callers can name
them freely. An object for three or more values or optional parts, because names are
self-documenting and order doesn't matter.
:::

:::question Q5. What does `act()` do in hook tests?
**Answer:** It runs the code that causes updates and flushes React's work (renders, effects)
before returning, so `result.current` reflects the updated state when you assert.
:::

:::question Q6. Why does useIntersectionObserver use a callback ref instead of a ref object?
**Answer:** A callback ref runs whenever the node attaches or detaches, even when the element is
rendered conditionally or replaced. An effect with a ref object only re-runs when its
dependencies change, and `ref.current` changes don't trigger it, so it can miss new nodes.
:::

:::exercise Build useHover
Write `useHover()` that returns `[ref, isHovered]` using a callback ref with React 19 cleanup.

**Solution**

```jsx
export function useHover() {
  const [hovered, setHovered] = useState(false);

  const ref = useCallback((node) => {
    if (!node) return;
    const enter = () => setHovered(true);
    const leave = () => setHovered(false);
    node.addEventListener('pointerenter', enter);
    node.addEventListener('pointerleave', leave);
    return () => {
      node.removeEventListener('pointerenter', enter);
      node.removeEventListener('pointerleave', leave);
      setHovered(false);
    };
  }, []);

  return [ref, hovered];
}

// const [ref, hovered] = useHover();
// <div ref={ref}>{hovered ? 'Hi!' : 'Hover me'}</div>
```

The callback ref is stable (`useCallback` with `[]`), so listeners attach once per node. Cleanup
removes listeners and resets state when the node goes away.
:::

:::exercise Build useFormFields
Write `useFormFields(initial)` returning `{ values, bind, reset }` where
`bind('email')` returns `{ name, value, onChange }` for an input.

**Solution**

```jsx
export function useFormFields(initial) {
  const [values, setValues] = useState(initial);

  const bind = useCallback(
    (name) => ({
      name,
      value: values[name] ?? '',
      onChange: (e) => {
        const { type, checked, value } = e.target;
        setValues((v) => ({ ...v, [name]: type === 'checkbox' ? checked : value }));
      },
    }),
    [values]
  );

  const reset = useCallback(() => setValues(initial), [initial]);
  return { values, bind, reset };
}

// const { values, bind } = useFormFields({ email: '', agree: false });
// <input {...bind('email')} />
```

The updater form keeps `onChange` correct even with rapid typing. (For checkboxes you would bind
`checked` instead of `value`; real projects usually reach for React Hook Form, Chapter 15.)
:::

:::exercise Test useToggle
Write tests for `useToggle` covering: default false, toggle flips, explicit boolean sets, and a
stable `toggle` identity across renders.

**Solution**

```jsx
import { renderHook, act } from '@testing-library/react';
import { expect, test } from 'vitest';
import { useToggle } from './useToggle';

test('defaults to false and flips', () => {
  const { result } = renderHook(() => useToggle());
  expect(result.current[0]).toBe(false);
  act(() => result.current[1]());
  expect(result.current[0]).toBe(true);
});

test('accepts an explicit value', () => {
  const { result } = renderHook(() => useToggle(true));
  act(() => result.current[1](true));
  expect(result.current[0]).toBe(true);
  act(() => result.current[1](false));
  expect(result.current[0]).toBe(false);
});

test('toggle identity is stable', () => {
  const { result, rerender } = renderHook(() => useToggle());
  const first = result.current[1];
  act(() => first());
  rerender();
  expect(result.current[1]).toBe(first);
});
```

The last test protects consumers who put `toggle` in dependency arrays or pass it to memoised
children.
:::

:::remember
- A custom hook = a `use`-prefixed function that calls hooks; it shares logic, not state.
- Name hooks by purpose (`useOnlineStatus`), not lifecycle (`useMount`).
- Compose hooks like pipes: the output of one is the input to the next on every render.
- Return a tuple for two values, an object for more; keep returned functions stable.
- Always clean up subscriptions, timers and requests.
- Use `useSyncExternalStore` for browser/external stores, `useEffectEvent` for latest-callback needs.
- Test hooks with `renderHook`, `act`, `rerender` and `waitFor`.
:::
