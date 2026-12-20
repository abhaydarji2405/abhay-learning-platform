# useEffect: Synchronising with the Outside World

:::goals
- Build the right mental model: an effect **synchronises** your component with an external system
- Master the three dependency forms: none, `[]`, and `[a, b]`
- Know exactly when setup and cleanup run, and why StrictMode runs effects twice
- Fetch data safely, handling race conditions with an ignore flag or `AbortController`
- Write subscriptions and timers that never leak
- Avoid object/function dependency pitfalls and infinite loops
- Recognise when you **don't** need an effect at all
- Decide confidently between an effect and an event handler
:::

## The mental model

:::eli10 A walkie-talkie link
React's job is to draw the screen from your data. But some things live **outside** React: a chat
server, a timer, the browser's title bar, a map widget, the window's size. An effect is like
setting up a walkie-talkie link between your component and one of those outside things:

- **Setup:** "Connect to room 'general'."
- **Cleanup:** "Disconnect from room 'general'."

Whenever the room name changes, React disconnects the old link and connects a new one. When the
component goes away, React disconnects for good.
:::

An **effect** is code that runs **after React has updated the screen**, to keep something outside
React in sync with your props and state.

Things that are "outside React":

- Network connections (WebSocket, chat server)
- Browser APIs: `document.title`, `localStorage`, `IntersectionObserver`, event listeners on
  `window`
- Timers: `setInterval`, `setTimeout`
- Third-party widgets: maps, charts, video players
- Data fetching (although a framework or library usually does this better)

Things that are **not** a reason for an effect: transforming data for rendering, handling a
user click, or resetting state when a prop changes. We will cover those later in "You might not
need an effect".

## Signature

```jsx
useEffect(setup, dependencies?);
```

| Parameter      | Meaning                                                                 |
|----------------|-------------------------------------------------------------------------|
| `setup`        | Function with your effect logic. May return a **cleanup** function.     |
| `dependencies` | Optional array of every reactive value the setup reads (props, state, values derived from them, functions declared in the component). |
| Returns        | `undefined`                                                             |

```jsx
useEffect(() => {
  // setup: connect, subscribe, start
  return () => {
    // cleanup: disconnect, unsubscribe, stop
  };
}, [dep1, dep2]);
```

:::warning The setup function must not be async
`useEffect(async () => { ... })` returns a Promise, but React expects nothing or a cleanup
function. Declare an async function **inside** the effect and call it.
:::

## The three dependency forms

| Form                       | Runs setup...                                   | Typical use                  |
|----------------------------|-------------------------------------------------|------------------------------|
| `useEffect(fn)`            | After **every** render                          | Rare; debugging, logging     |
| `useEffect(fn, [])`        | After the **first** render only (mount)         | One-time subscriptions       |
| `useEffect(fn, [a, b])`    | After mount and whenever `a` or `b` changed     | Most effects                 |

```jsx
function Demo({ roomId }) {
  const [count, setCount] = useState(0);

  useEffect(() => {
    console.log('every render');
  });

  useEffect(() => {
    console.log('mounted');
    return () => console.log('unmounted');
  }, []);

  useEffect(() => {
    console.log('connected to', roomId);
    return () => console.log('disconnected from', roomId);
  }, [roomId]);

  return <button onClick={() => setCount(count + 1)}>{count}</button>;
}
```

React compares each dependency with the previous render's value using `Object.is`. If **all**
are equal, the effect is skipped. If **any** differs, React runs the old cleanup, then the new
setup.

:::tip You don't choose dependencies, your code does
The dependency list is not a "run when" setting. It must contain **every reactive value the
effect reads**. The linter rule `react-hooks/exhaustive-deps` tells you what's missing. If you
don't want an effect to re-run for some value, change the **code** so it doesn't need that value
(move it inside the effect, outside the component, or use an updater function or
`useEffectEvent`).
:::

## The effect lifecycle and cleanup timing

Think about effects **one at a time**, not component lifecycles. Each effect does two things:
start syncing and stop syncing. It might do that many times while the component is on screen.

```jsx
function ChatRoom({ roomId }) {
  useEffect(() => {
    const connection = createConnection(roomId);
    connection.connect();
    return () => connection.disconnect();
  }, [roomId]);

  return <h1>Welcome to {roomId}</h1>;
}
```

Timeline as the user moves between rooms:

```text
mount  roomId="general"   → setup:   connect("general")
update roomId="travel"    → cleanup: disconnect("general")   (old values!)
                          → setup:   connect("travel")
update roomId="travel"    → (deps equal: nothing happens)
unmount                   → cleanup: disconnect("travel")
```

Notice: the cleanup closes over the **old** `roomId`. Each render's effect is a matching
setup/cleanup pair from the same snapshot.

```mermaid
sequenceDiagram
  participant R as React
  participant D as DOM and Browser
  participant E as Effect
  R->>R: Render - call the component
  R->>D: Commit - apply DOM changes
  D->>D: Browser paints
  R->>E: Run previous cleanup if deps changed
  R->>E: Run new setup
  Note over R,E: On unmount React runs the last cleanup
```

:::concept When exactly do effects run?
- Effects run **after commit**. React runs them asynchronously, usually **after the browser
  paints**, so they don't block the user from seeing the update.
- Exception: if the render was caused by a **discrete user input** (click, keypress), React
  flushes the effects synchronously before the browser paints the next frame, so the result of a
  click feels consistent. Don't depend on this detail; if you need "before paint" guarantees, use
  `useLayoutEffect` (Chapter 4).
- All cleanups from the previous render run before any new setups in the same commit.
- Effects run **child first, then parent** (same order as commit), so a parent's effect sees
  children already mounted.
- Effects never run on the server during SSR.

Internally, each effect is stored on its hook as an object `{ tag, create, destroy, deps }` and
linked into the fiber's `updateQueue`. The `tag` marks it as a passive effect (`useEffect`), a
layout effect, or an insertion effect, and whether it needs to fire this commit (deps changed).
:::

## StrictMode runs effects twice in development

In development, when your app is wrapped in `<StrictMode>`, React does an extra
**setup → cleanup → setup** cycle right after mounting each component.

```text
dev with StrictMode:   connect("general")  disconnect("general")  connect("general")
production:            connect("general")
```

:::eli10 The fire drill
StrictMode is a fire drill. React pretends your component left and came back, just to check that
your cleanup puts everything back the way it was. If your app breaks in the drill, it would also
break in real life (for example when the user navigates away and back, or with features like
`<Activity>` that hide and re-show components).
:::

The fix is **never** "turn off StrictMode" or "use a ref to run once". The fix is a correct
cleanup. If setup + cleanup + setup behaves the same as one setup from the user's point of view,
you're good.

| Setup                     | Matching cleanup                           |
|---------------------------|--------------------------------------------|
| `connection.connect()`    | `connection.disconnect()`                  |
| `addEventListener(...)`   | `removeEventListener(...)` (same function) |
| `setInterval(...)`        | `clearInterval(id)`                        |
| `fetch(...)`              | Ignore the result or `controller.abort()`  |
| `map.addLayer(...)`       | `map.removeLayer(...)`                     |
| Start an animation        | Reset to initial value                     |

:::note Things that should run once per app, not per component
Code like "check the auth token" or "init analytics" belongs **outside** components, at module
level or in your app's entry point:

```js
if (typeof window !== 'undefined') {
  checkAuthToken();
  initAnalytics();
}
```
:::

## Data fetching done right

The naive version has a bug:

```jsx
// ❌ race condition
function Profile({ userId }) {
  const [user, setUser] = useState(null);
  useEffect(() => {
    fetch(`/api/users/${userId}`)
      .then((r) => r.json())
      .then(setUser);
  }, [userId]);
  return <p>{user?.name}</p>;
}
```

:::eli10 The late letter
You ask your friend Alice for a letter, then change your mind and ask Bob. Bob's letter arrives
first, then Alice's letter arrives late and you read hers last. Now you think you're talking to
Bob but reading Alice's words. You need a way to say "ignore letters from old requests".
:::

If the user switches from user 1 to user 2 quickly and the response for user 1 arrives **after**
user 2's, the screen shows user 1 while the URL says user 2.

### Fix 1: the ignore flag

```jsx
function Profile({ userId }) {
  const [user, setUser] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let ignore = false;               // belongs to THIS effect run
    setUser(null);
    setError(null);

    fetch(`/api/users/${userId}`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data) => { if (!ignore) setUser(data); })
      .catch((err) => { if (!ignore) setError(err); });

    return () => { ignore = true; };  // cleanup marks this run as stale
  }, [userId]);

  if (error) return <p>Error: {error.message}</p>;
  if (!user) return <p>Loading…</p>;
  return <p>{user.name}</p>;
}
```

### Fix 2: `AbortController` (also cancels the network request)

```jsx
useEffect(() => {
  const controller = new AbortController();

  async function load() {
    try {
      const res = await fetch(`/api/users/${userId}`, { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setUser(await res.json());
    } catch (err) {
      if (err.name !== 'AbortError') setError(err);  // aborts are expected
    }
  }

  load();
  return () => controller.abort();   // cancels the in-flight request
}, [userId]);
```

| Approach            | Stops stale `setState` | Cancels network request | Works with any promise |
|---------------------|------------------------|-------------------------|------------------------|
| Ignore flag         | Yes                    | No                      | Yes                    |
| `AbortController`   | Yes (fetch rejects)    | Yes                     | Only APIs that accept `signal` |

:::tip In real apps, use a data library or your framework
Manual fetching in effects has more problems: no caching, no deduplication, waterfalls (child
fetches start after parent renders), no SSR, no retry. TanStack Query (`useQuery`), SWR, React
Router loaders, or Next.js Server Components solve these. Chapter 14 builds a `useFetch` hook
with abort + cache so you understand how they work; Chapter 15 summarises the library hooks.
:::

## Subscriptions

```jsx
function useWindowSize() {
  const [size, setSize] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));

  useEffect(() => {
    function handleResize() {
      setSize({ width: window.innerWidth, height: window.innerHeight });
    }
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  return size;
}
```

:::warning Same function reference for add and remove
`removeEventListener('resize', () => ...)` with a **new** arrow function removes nothing. Keep the
handler in a variable inside the effect and pass that same variable to both calls.
:::

For subscribing to external **stores** (data that can be read synchronously), prefer
`useSyncExternalStore` (Chapter 11): it avoids tearing in concurrent rendering.

## Timers

```jsx
function Stopwatch() {
  const [seconds, setSeconds] = useState(0);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (!running) return;                    // nothing to sync
    const id = setInterval(() => {
      setSeconds((s) => s + 1);              // updater: no `seconds` dependency
    }, 1000);
    return () => clearInterval(id);
  }, [running]);

  return (
    <>
      <p>{seconds}s</p>
      <button onClick={() => setRunning((r) => !r)}>{running ? 'Stop' : 'Start'}</button>
    </>
  );
}
```

If you wrote `setSeconds(seconds + 1)` and `[]` deps, the interval callback would forever see
`seconds = 0` (a **stale closure**) and the display would stick at 1. If you wrote
`setSeconds(seconds + 1)` with `[seconds]` deps, it works but tears down and recreates the
interval every second. The updater function is the clean fix.

## Dependency pitfalls

### Objects and functions created during render

Every render creates **new** object and function instances. `Object.is({}, {})` is `false`, so
an effect depending on them re-runs every render.

```jsx
// ❌ options is a new object every render → reconnects every render
function ChatRoom({ roomId }) {
  const [message, setMessage] = useState('');
  const options = { serverUrl: 'https://chat.example.com', roomId };

  useEffect(() => {
    const conn = createConnection(options);
    conn.connect();
    return () => conn.disconnect();
  }, [options]);   // changes on every keystroke in the message input!
  // ...
}
```

Fixes, best first:

```jsx
// ✅ 1. create the object INSIDE the effect; depend on primitives
useEffect(() => {
  const options = { serverUrl: 'https://chat.example.com', roomId };
  const conn = createConnection(options);
  conn.connect();
  return () => conn.disconnect();
}, [roomId]);

// ✅ 2. if it doesn't depend on props/state, move it OUTSIDE the component
const serverUrl = 'https://chat.example.com';

// ✅ 3. receiving an object prop? destructure primitives before the effect
function ChatRoom({ options }) {
  const { roomId, serverUrl } = options;
  useEffect(() => {
    const conn = createConnection({ roomId, serverUrl });
    conn.connect();
    return () => conn.disconnect();
  }, [roomId, serverUrl]);
}

// ✅ 4. last resort: memoise with useMemo / useCallback (Chapter 9)
```

Functions follow the same rules: declare helper functions **inside** the effect when only the
effect uses them.

### Infinite loops

```jsx
// ❌ loop: effect sets state → render → effect runs again (no deps) → ...
useEffect(() => {
  setCount(count + 1);
});

// ❌ loop: data is a new array each time, effect depends on it
const [data, setData] = useState([]);
useEffect(() => {
  setData([...data, 1]);
}, [data]);

// ❌ loop: object dependency recreated every render, effect sets state
const filters = { status: 'open' };
useEffect(() => { setRows(applyFilters(all, filters)); }, [filters]);
```

The cure is nearly always: **don't set state in an effect from data you could compute during
render**. The third example should be `const rows = applyFilters(all, filters)` during render.

### Lying about dependencies

```jsx
// ❌ suppressing the linter = stale closure bug
useEffect(() => {
  const id = setInterval(() => console.log(count), 1000);
  return () => clearInterval(id);
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, []);  // logs the first count forever
```

If you need to read the latest value **without** re-running the effect, React 19.2's
`useEffectEvent` is the official tool (Chapter 13).

## You might not need an effect

:::eli10 Effects are the emergency exit
Effects are a door out of React. Use the door when you actually need to go outside (a server, a
timer, the browser). Don't use it just to walk from one room of the house to another; there are
normal hallways for that (calculating during render, event handlers, keys).
:::

### 1. Transforming data for rendering

```jsx
// ❌ extra state + extra render
const [visible, setVisible] = useState([]);
useEffect(() => setVisible(todos.filter((t) => !t.done)), [todos]);

// ✅ compute during render (wrap in useMemo only if it's measurably slow)
const visible = todos.filter((t) => !t.done);
```

### 2. Resetting all state when a prop changes

```jsx
// ❌ renders once with the old comment, then clears it
useEffect(() => setComment(''), [userId]);

// ✅ give the component a key
<Profile key={userId} userId={userId} />
```

### 3. Adjusting some state when a prop changes

Use the "previous value during render" pattern from Chapter 2, or better, derive the value.

### 4. Event-specific logic

```jsx
// ❌ the notification fires whenever `product.isInCart` becomes true,
//    including after a page reload that restores the cart
useEffect(() => {
  if (product.isInCart) showNotification(`Added ${product.name}!`);
}, [product]);

// ✅ it happened BECAUSE the user clicked: put it in the handler
function handleBuyClick() {
  addToCart(product);
  showNotification(`Added ${product.name}!`);
}
```

### 5. Sending a POST because a button was pressed

```jsx
// ❌ effect triggered by state that a click set
const [jsonToSubmit, setJsonToSubmit] = useState(null);
useEffect(() => {
  if (jsonToSubmit) post('/api/register', jsonToSubmit);
}, [jsonToSubmit]);

// ✅ just do it in the submit handler
function handleSubmit(e) {
  e.preventDefault();
  post('/api/register', { firstName, lastName });
}
```

Logging an analytics "page viewed" event **is** a good effect, because it happens because the
component was displayed, not because of a specific click.

### 6. Chains of effects

```jsx
// ❌ each effect sets state that triggers the next: many renders, hard to follow
useEffect(() => { if (card?.gold) setGoldCount((c) => c + 1); }, [card]);
useEffect(() => { if (goldCount > 3) { setRound((r) => r + 1); setGoldCount(0); } },
  [goldCount]);
useEffect(() => { if (round > 5) setGameOver(true); }, [round]);

// ✅ compute what you can during render, update the rest in the event handler
const isGameOver = round > 5;

function handlePlaceCard(nextCard) {
  if (isGameOver) throw new Error('Game already ended.');
  setCard(nextCard);
  if (nextCard.gold) {
    if (goldCount < 3) {
      setGoldCount(goldCount + 1);
    } else {
      setGoldCount(0);
      setRound(round + 1);
    }
  }
}
```

### 7. Notifying a parent about a state change

```jsx
// ❌ child updates, effect then tells the parent: two render passes
useEffect(() => { onChange(isOn); }, [isOn, onChange]);

// ✅ update both in the same event
function updateToggle(next) {
  setIsOn(next);
  onChange(next);
}
// ✅✅ or lift the state up and make the component fully controlled
```

### 8. Initialising the app once

Put it at module level, not in `useEffect(() => {...}, [])` in `App` (StrictMode runs it twice
and it would run again if `App` remounted).

## Effects vs event handlers

This is the single most useful question to ask: **why does this code run?**

| Question                         | Event handler                 | Effect                                  |
|----------------------------------|-------------------------------|-----------------------------------------|
| Runs because of...               | A specific user interaction   | The component being displayed / synced  |
| Runs when...                     | The user clicks/types/submits | After render, when deps change          |
| Reactive?                        | No: runs once per interaction | Yes: re-runs when values it reads change |
| Example                          | Send message on "Send" click  | Stay connected to the selected room     |

```jsx
function ChatRoom({ roomId }) {
  const [message, setMessage] = useState('');

  // effect: we must be connected WHILE this room is shown
  useEffect(() => {
    const conn = createConnection(roomId);
    conn.connect();
    return () => conn.disconnect();
  }, [roomId]);

  // event handler: sending happens BECAUSE the user clicked
  function handleSend() {
    sendMessage(roomId, message);
    setMessage('');
  }

  return (
    <>
      <input value={message} onChange={(e) => setMessage(e.target.value)} />
      <button onClick={handleSend}>Send</button>
    </>
  );
}
```

## Common mistakes

:::warning useEffect pitfalls
1. **Using an effect to compute derived data** → extra render, stale flashes.
2. **Missing dependencies** (often hidden with eslint-disable) → stale closures.
3. **Objects/functions as dependencies** recreated every render → effect runs every render.
4. **No cleanup** for subscriptions, listeners and timers → memory leaks, duplicate handlers.
5. **Fetching without race handling** → wrong data on fast navigation.
6. **`async` setup function** → React receives a Promise instead of a cleanup.
7. **Using a ref to "only run once" in StrictMode** → hides a missing cleanup.
8. **Putting event logic in effects** → runs at the wrong times (on reload, on remount).
:::

## When to use, when not to

| Use `useEffect` for...                              | Don't use it for...                          |
|-----------------------------------------------------|----------------------------------------------|
| Connecting to a server, socket, or channel          | Calculating values from props/state          |
| Subscribing to browser events or observers          | Responding to a click or submit              |
| Controlling a non-React widget (map, chart, video)  | Resetting state when a prop changes (`key`)  |
| Logging "component displayed" analytics             | Passing data up to the parent                |
| Simple fetching in small apps (with race handling)  | Production data fetching (use a library)     |
| Syncing `document.title`, `localStorage`            | Measuring layout before paint (`useLayoutEffect`) |

## useEffect compared with similar hooks

| Hook                  | Runs when                                | Blocks paint? | Use for                         |
|-----------------------|------------------------------------------|---------------|---------------------------------|
| `useEffect`           | After paint (usually)                    | No            | Most side effects               |
| `useLayoutEffect`     | After DOM update, before paint           | Yes           | Measuring layout, avoiding flicker |
| `useInsertionEffect`  | Before layout effects, before DOM reads  | Yes           | Injecting `<style>` in CSS-in-JS libs |
| `useEffectEvent`      | Not an effect: a function you call from effects | n/a    | Reading latest values in effects |
| `useSyncExternalStore`| Subscribes during commit, reads in render | n/a          | External stores without tearing |

## Practice

:::question Q1. In what order do these logs appear when `id` changes from 1 to 2?
```jsx
useEffect(() => {
  console.log('setup', id);
  return () => console.log('cleanup', id);
}, [id]);
```
**Answer:**
```text
cleanup 1
setup 2
```
The cleanup from the previous run (which closed over `id = 1`) runs first, then the new setup
with `id = 2`.
:::

:::question Q2. Why does React run effects twice in development?
**Answer:** With `<StrictMode>`, React mounts, unmounts and remounts each component once in
development to check that every effect has a correct cleanup. If the user can't tell the
difference between "setup" and "setup → cleanup → setup", the effect is correct. This does not
happen in production.
:::

:::question Q3. What is wrong with this code and how do you fix it?
```jsx
useEffect(async () => {
  const res = await fetch('/api/data');
  setData(await res.json());
}, []);
```
**Answer:** The effect function is `async`, so it returns a Promise; React expects a cleanup
function or nothing. Also there's no race/unmount protection. Define the async function inside
the effect, call it, and return a cleanup that aborts or sets an ignore flag.
:::

:::question Q4. Why does this effect run after every render, even with a dependency array?
```jsx
const config = { theme };
useEffect(() => { applyConfig(config); }, [config]);
```
**Answer:** `config` is a new object on each render, and React compares dependencies with
`Object.is`, so it always sees a change. Depend on the primitive (`[theme]`) and build the object
inside the effect.
:::

:::question Q5. Should "show a toast after the user clicks Buy" go in an effect?
**Answer:** No. It happens **because of a specific interaction**, so it belongs in the click
handler. An effect would run whenever its dependencies change, for example after a page reload
that restores the cart, showing the toast at the wrong time.
:::

:::question Q6. What's the difference between the ignore flag and AbortController for fetches?
**Answer:** Both stop a stale response from updating state. The ignore flag just ignores the
result; the request still completes. `AbortController` actually cancels the HTTP request (saving
bandwidth) and makes `fetch` reject with an `AbortError`, which you must catch and ignore.
:::

:::question Q7. What does this display after 5 seconds?
```jsx
const [n, setN] = useState(0);
useEffect(() => {
  const id = setInterval(() => setN(n + 1), 1000);
  return () => clearInterval(id);
}, []);
```
**Answer:** `1`. The interval callback captured `n = 0` from the first render and never sees new
values, so it keeps setting `0 + 1`. Fix with `setN(c => c + 1)`.
:::

:::exercise Document title with unread count
Write a component `<Inbox messages={messages} />` that sets `document.title` to
`"(3) Inbox"` when there are 3 unread messages and to `"Inbox"` when there are none, and restores
the previous title when it unmounts.

**Solution**

```jsx
function Inbox({ messages }) {
  const unread = messages.filter((m) => !m.read).length;   // derived during render

  useEffect(() => {
    const previous = document.title;
    document.title = unread > 0 ? `(${unread}) Inbox` : 'Inbox';
    return () => { document.title = previous; };
  }, [unread]);   // depends on a number, not on the messages array

  return <MessageList messages={messages} />;
}
```

`unread` is computed during render (no state). The effect depends on a primitive, so it only runs
when the count changes, and the cleanup restores the title.
:::

:::exercise Search with race-safe fetching
Build `<SearchResults query={query} />` that fetches `/api/search?q=...` whenever `query`
changes (skip empty queries), shows loading and error states, and cancels the previous request.

**Solution**

```jsx
function SearchResults({ query }) {
  const [state, setState] = useState({ status: 'idle', data: [], error: null });

  useEffect(() => {
    if (!query.trim()) {
      setState({ status: 'idle', data: [], error: null });
      return;
    }
    const controller = new AbortController();
    setState((s) => ({ ...s, status: 'loading', error: null }));

    fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal: controller.signal })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data) => setState({ status: 'success', data, error: null }))
      .catch((error) => {
        if (error.name === 'AbortError') return;
        setState({ status: 'error', data: [], error });
      });

    return () => controller.abort();
  }, [query]);

  if (state.status === 'loading') return <p>Searching…</p>;
  if (state.status === 'error') return <p>Failed: {state.error.message}</p>;
  return <ul>{state.data.map((r) => <li key={r.id}>{r.title}</li>)}</ul>;
}
```

Each query gets its own controller. Changing the query aborts the old request in cleanup, so a
slow old response can never overwrite a newer one.
:::

:::exercise Remove the unnecessary effects
Refactor this component so it uses **zero** effects.

```jsx
function Cart({ items, onTotalChange }) {
  const [total, setTotal] = useState(0);
  const [coupon, setCoupon] = useState('');
  useEffect(() => {
    setTotal(items.reduce((sum, i) => sum + i.price * i.qty, 0));
  }, [items]);
  useEffect(() => { onTotalChange(total); }, [total, onTotalChange]);
  useEffect(() => { setCoupon(''); }, [items.length]);
  return <Summary total={total} coupon={coupon} onCoupon={setCoupon} />;
}
```

**Solution**

```jsx
function Cart({ items }) {
  const total = items.reduce((sum, i) => sum + i.price * i.qty, 0); // derived
  const [coupon, setCoupon] = useState('');
  const [prevCount, setPrevCount] = useState(items.length);

  if (items.length !== prevCount) {      // adjust during render
    setPrevCount(items.length);
    setCoupon('');
  }
  return <Summary total={total} coupon={coupon} onCoupon={setCoupon} />;
}
// The parent computes the total itself from `items` (it owns them),
// so `onTotalChange` is no longer needed.
```

`total` is derived. The parent already owns `items`, so it can compute the total too, removing
the "notify parent" effect. The coupon reset uses the previous-value pattern (or the parent could
render `<Cart key={items.length} />`).
:::

:::remember
- An effect synchronises a component with something **outside** React.
- Dependencies must list every reactive value the effect reads; the linter tells you.
- On change React runs the **old cleanup**, then the **new setup**; on unmount, the last cleanup.
- StrictMode's dev-only double run checks your cleanup. Fix cleanups, don't fight the drill.
- Handle fetch races with an ignore flag or `AbortController`; prefer a data library.
- New objects/functions as deps re-run effects every render: move them inside or outside.
- If it can be computed during render, compute it. If it's caused by a click, use the handler.
- Effects run after paint; use `useLayoutEffect` only when you must measure before paint.
:::
