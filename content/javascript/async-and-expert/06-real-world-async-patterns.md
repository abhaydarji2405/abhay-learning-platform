# Real-World Async Patterns

:::goals
- Use `fetch` correctly: status checks, body parsing, error types
- Cancel work with `AbortController`, `AbortSignal.timeout()` and `AbortSignal.any()`
- Add timeouts, retries with exponential backoff and jitter, and polling
- Limit concurrency with a promise pool and serialise work with a queue
- De-duplicate and cache requests
- Implement debounce and throttle (leading and trailing) from scratch
- Fix race conditions where stale responses overwrite fresh ones
:::

## `fetch` in Depth

:::eli10 Ordering by mail
`fetch` is like mailing an order form. The first letter you get back is just the **envelope**
(status and headers). You still have to open it and read the contents (`.json()`), which is a
second wait. And a letter saying "Sorry, out of stock" (404) is still a letter that arrived —
the post office only "fails" if the letter could not be delivered at all.
:::

```js
const response = await fetch('/api/users/1');   // wait #1: headers arrive
const user = await response.json();             // wait #2: body downloaded & parsed
```

### `fetch` only rejects on network failure

```js
const res = await fetch('/api/missing');
console.log(res.ok);      // → false
console.log(res.status);  // → 404
// No exception! 404 and 500 are "successful" HTTP exchanges.
```

`fetch` rejects (throws with `await`) only when:

- the network fails (offline, DNS failure, connection refused) → `TypeError`
- CORS blocks the response → `TypeError` (you can't see why, by design)
- the request is aborted → `DOMException` named `AbortError` (or `TimeoutError`)

So always check `res.ok` (status 200–299):

```js
class HttpError extends Error {
  constructor(response, body) {
    super(`HTTP ${response.status} ${response.statusText}`);
    this.name = 'HttpError';
    this.status = response.status;
    this.body = body;
  }
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: { Accept: 'application/json', ...options.headers },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');  // error bodies may not be JSON
    throw new HttpError(res, body);
  }
  if (res.status === 204) return null;              // No Content: .json() would throw
  return res.json();
}
```

### Sending data

```js
const created = await fetchJson('/api/todos', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ title: 'Learn fetch' }),
});

// Form data and files: let the browser set the multipart Content-Type boundary
const form = new FormData();
form.append('avatar', fileInput.files[0]);
await fetch('/api/avatar', { method: 'POST', body: form });
```

:::warning Fetch gotchas
- The body can be read **only once**. Call `res.clone()` first if you need it twice.
- Cookies: same-origin requests send them by default (`credentials: 'same-origin'`).
  Cross-origin needs `credentials: 'include'` and the right CORS headers on the server.
- Don't set `Content-Type` for `FormData` — the browser must add the boundary.
- `res.json()` on an empty body throws `SyntaxError`.
:::

:::concept What's in a `Response`
`status`, `statusText`, `ok`, `headers` (a `Headers` object: `res.headers.get('etag')`),
`redirected`, `url`, `type` (`basic`, `cors`, `opaque`) and `body` (a `ReadableStream`). Body
readers: `json()`, `text()`, `blob()`, `arrayBuffer()`, `formData()` and `bytes()` (newer). An
`opaque` response (from `mode: 'no-cors'`) has status 0 and no readable body.
:::

## Cancellation with `AbortController`

:::eli10 The "never mind" button
You ordered a pizza, then changed your mind. `AbortController` is the phone you use to call
back and say "never mind". The **controller** is your phone; the **signal** is the line you gave
the pizza shop so they can hear you.
:::

```js
const controller = new AbortController();

fetch('/api/big-report', { signal: controller.signal })
  .then((res) => res.json())
  .then(render)
  .catch((err) => {
    if (err.name === 'AbortError') return console.log('Cancelled');
    throw err;
  });

cancelButton.onclick = () => controller.abort();
```

- `controller.abort(reason?)` sets `signal.aborted = true`, `signal.reason`, and fires an
  `abort` event.
- `fetch` rejects with the abort reason (by default a `DOMException` named `AbortError`).
- A controller is **single-use**: once aborted, create a new one.

### Making your own functions abortable

```js
function sleep(ms, { signal } = {}) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();                     // already aborted? fail fast
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true }
    );
  });
}

const c = new AbortController();
sleep(5000, { signal: c.signal }).catch((e) => console.log(e.name)); // → AbortError
c.abort();
```

### `AbortSignal.timeout()` and `AbortSignal.any()`

```js
// Abort automatically after 5 s → rejects with DOMException 'TimeoutError'
const res = await fetch('/api/slow', { signal: AbortSignal.timeout(5000) });

// Combine: abort on user click OR after 5 s, whichever is first
const userCancel = new AbortController();
const signal = AbortSignal.any([userCancel.signal, AbortSignal.timeout(5000)]);
await fetch('/api/slow', { signal });
```

```js
try {
  await fetch(url, { signal });
} catch (err) {
  if (err.name === 'TimeoutError') showMessage('The server is slow, try again');
  else if (err.name === 'AbortError') {/* user cancelled: do nothing */}
  else throw err;
}
```

:::note Support
`AbortSignal.timeout()` is in all modern browsers since 2022 and Node 17.3+. `AbortSignal.any()`
landed in 2023–2024 (Chrome 116, Firefox 124, Safari 17.4, Node 20.3).
:::

:::tip Abort is also for event listeners
`addEventListener(type, fn, { signal })` removes the listener when the signal aborts. One
`controller.abort()` can clean up many listeners at once — perfect for component unmount.
:::

## Timeouts with `Promise.race`

For promise APIs that don't accept a signal:

```js
function withTimeout(promise, ms, message = 'Timed out') {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const data = await withTimeout(loadFromIndexedDb(), 2000);
```

:::warning race ignores, abort stops
`withTimeout` stops *waiting*, but the underlying work continues. For `fetch`, prefer
`AbortSignal.timeout()` which actually cancels the request and frees the connection.
:::

## Retry with Exponential Backoff and Jitter

:::eli10 Knocking on a busy friend's door
If your friend doesn't answer, you don't hammer the door every second. You wait 1 second, then
2, then 4... And if 100 kids are all knocking, each waits a slightly *random* time so they
don't all knock at exactly the same moment.
:::

```js
async function retry(fn, {
  retries = 3,
  baseDelay = 300,       // ms
  maxDelay = 10_000,
  shouldRetry = () => true,
  signal,
} = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn({ attempt, signal });
    } catch (error) {
      if (attempt >= retries || !shouldRetry(error) || signal?.aborted) throw error;
      const exp = Math.min(maxDelay, baseDelay * 2 ** attempt);
      const delay = Math.random() * exp;            // "full jitter"
      await sleep(delay, { signal });               // abortable sleep from above
    }
  }
}

// Retry only errors that make sense to retry
const isRetryable = (e) =>
  e.name === 'TypeError' ||                         // network failure
  (e instanceof HttpError && (e.status >= 500 || e.status === 429));

const user = await retry(() => fetchJson('/api/user'), { shouldRetry: isRetryable });
```

:::concept Why jitter?
If a server goes down, thousands of clients fail at the same moment. With plain exponential
backoff they all retry at 300 ms, 600 ms, 1200 ms — synchronized waves that knock the server
over again ("thundering herd"). Randomising the delay ("full jitter": random between 0 and the
exponential cap) spreads the retries out. This is the approach recommended by AWS's
architecture guidance.
:::

:::warning Don't retry everything
Never retry `400` (bad request), `401`/`403` (auth) or `404`. Only retry **idempotent**
requests (GET, PUT, DELETE) unless the API supports idempotency keys — retrying a `POST
/payments` could charge twice. Respect a `Retry-After` header on `429`/`503`.
:::

## Concurrency-Limited Promise Pool

:::eli10 Checkout lanes
A supermarket has 3 checkout lanes. 50 customers arrive. Only 3 are served at a time; as soon
as one lane is free, the next customer steps up. That's a pool with a limit of 3.
:::

```js
async function promisePool(tasks, limit) {
  const results = new Array(tasks.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < tasks.length) {
      const index = nextIndex++;           // claim a task (safe: single thread)
      results[index] = await tasks[index]();
    }
  }

  const workers = Array.from({ length: Math.min(limit, tasks.length) }, worker);
  await Promise.all(workers);
  return results;
}

// tasks are FUNCTIONS, so nothing starts until a worker calls them
const urls = Array.from({ length: 50 }, (_, i) => `/api/items/${i}`);
const tasks = urls.map((url) => () => fetchJson(url));
const items = await promisePool(tasks, 5);   // at most 5 requests in flight
```

Tested with 5 tasks and a limit of 2: results come back in input order and at most 2 run at the
same time.

:::concept Why `nextIndex++` is safe
Two workers can't grab the same index, because JavaScript runs one piece of code at a time:
`const index = nextIndex++` runs completely before any other worker resumes. No locks needed —
a nice benefit of the single-threaded model.
:::

:::tip Variations
- Want failures not to stop the pool? Wrap each task: `results[i] = await task().then(ok, err)`
  with `allSettled`-style objects.
- Want results as they finish? Make the pool an async generator that `yield`s.
- Libraries: `p-limit`, `p-map`, `p-queue`.
:::

## Sequential Queue

Sometimes operations must not overlap — e.g. saving a document (save #2 must not reach the
server before save #1).

```js
function createQueue() {
  let tail = Promise.resolve();
  return function enqueue(task) {
    const result = tail.then(() => task());
    tail = result.catch(() => {});   // keep the queue alive after a failure
    return result;                   // caller still sees success or failure
  };
}

const enqueue = createQueue();
enqueue(() => save({ v: 1 }));
enqueue(() => save({ v: 2 }));   // starts only after save v1 settles
```

The queue is a promise chain: each task waits on the previous one's tail.

## Request De-duplication and Caching

:::eli10 Asking the same question twice
Three classmates ask the teacher the same question at the same time. A smart teacher answers
**once** and all three hear the answer. And if someone asks again a minute later, she says
"I just told you" (cache).
:::

### In-flight de-duplication

```js
const inFlight = new Map();

function dedupedFetchJson(url) {
  if (inFlight.has(url)) return inFlight.get(url);
  const promise = fetchJson(url).finally(() => inFlight.delete(url));
  inFlight.set(url, promise);
  return promise;
}

// Three components mount at once → ONE network request
await Promise.all([
  dedupedFetchJson('/api/me'),
  dedupedFetchJson('/api/me'),
  dedupedFetchJson('/api/me'),
]);
```

### Cache with time-to-live (stale data expires)

```js
function createCachedFetcher(ttl = 30_000) {
  const cache = new Map(); // url → { promise, expires }

  return function get(url) {
    const hit = cache.get(url);
    if (hit && hit.expires > Date.now()) return hit.promise;

    const promise = fetchJson(url).catch((err) => {
      cache.delete(url);           // never cache failures
      throw err;
    });
    cache.set(url, { promise, expires: Date.now() + ttl });
    return promise;
  };
}
```

Caching the **promise** (not the value) gives de-duplication for free: concurrent callers share
the pending promise.

:::tip This is what TanStack Query and RTK Query do
Data-fetching libraries in React are built on these exact ideas: de-duplication, caching with
stale times, retries with backoff, cancellation on unmount, and refetch on focus. Knowing the
raw patterns makes those libraries easy to reason about.
:::

## Polling

```js
async function poll(fn, { interval = 2000, until, signal, maxAttempts = Infinity }) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const result = await fn({ signal });
    if (until(result)) return result;
    await sleep(interval, { signal });
  }
  throw new Error('Polling gave up');
}

// Wait for an export job to finish
const job = await poll(() => fetchJson('/api/exports/42'), {
  until: (j) => j.status === 'done' || j.status === 'failed',
  interval: 3000,
  signal: AbortSignal.timeout(120_000),
});
```

:::warning Use a loop, not `setInterval`, for async polling
`setInterval(async () => await fetch(...), 2000)` fires every 2 s even if the previous request
hasn't finished, so slow responses pile up and can arrive out of order. A loop with `await
sleep()` waits for each response before scheduling the next. Also pause polling when the tab is
hidden (Page Visibility API, Browser APIs chapter).
:::

## Debounce

:::eli10 The elevator door
An elevator door waits for people to stop coming in. Every time someone steps in, the timer
restarts. The door closes only after nobody has entered for a few seconds. That's **debounce**:
act only after things have been quiet for a while.
:::

Use it for search-as-you-type, window resize end, autosave, form validation.

```js
function debounce(fn, wait, { leading = false, trailing = true } = {}) {
  let timer = null;
  let lastArgs = null;
  let lastThis = null;

  function debounced(...args) {
    lastArgs = args;
    lastThis = this;
    const callNow = leading && timer === null;   // first call in a quiet period

    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (trailing && lastArgs) fn.apply(lastThis, lastArgs);
      lastArgs = lastThis = null;
    }, wait);

    if (callNow) {
      fn.apply(this, args);
      lastArgs = lastThis = null;                // don't repeat it on the trailing edge
    }
  }

  debounced.cancel = () => {
    clearTimeout(timer);
    timer = null;
    lastArgs = lastThis = null;
  };

  debounced.flush = () => {
    if (timer !== null && lastArgs) {
      const [args, ctx] = [lastArgs, lastThis];
      debounced.cancel();
      fn.apply(ctx, args);
    }
  };

  return debounced;
}
```

Calling three debounced versions 5 times, 20 ms apart, with `wait = 100`:

```text
leading only    → fires once at   0 ms with 1
trailing (def.) → fires once at ~180 ms with 5   (100 ms after the last call)
both            → fires at 0 ms with 1 AND at ~180 ms with 5
both, 1 call    → fires once (leading); no duplicate trailing call
```

```js
const search = debounce((q) => fetchResults(q), 300);
input.addEventListener('input', (e) => search(e.target.value));
```

## Throttle

:::eli10 The water fountain button
A water fountain gives one squirt per second no matter how fast you mash the button. That's
**throttle**: run at most once every N milliseconds while things keep happening.
:::

Use it for scroll and pointer-move handlers, resize during dragging, rate-limited APIs.

A simple version (leading edge only):

```js
function throttleSimple(fn, wait) {
  let last = 0;
  return function (...args) {
    const now = Date.now();
    if (now - last >= wait) {
      last = now;
      fn.apply(this, args);
    }
  };
}
```

The problem: the **final** call is often dropped (e.g. the last scroll position). The full
version adds a trailing call:

```js
function throttle(fn, wait, { leading = true, trailing = true } = {}) {
  let timer = null;
  let lastArgs = null;
  let lastThis = null;
  let lastCall = 0;

  function invoke() {
    lastCall = Date.now();
    fn.apply(lastThis, lastArgs);
    lastArgs = lastThis = null;
  }

  function throttled(...args) {
    const now = Date.now();
    if (!lastCall && !leading) lastCall = now;    // skip the leading call
    lastArgs = args;
    lastThis = this;
    const remaining = wait - (now - lastCall);

    if (remaining <= 0 || remaining > wait) {     // window passed (or clock moved back)
      if (timer) { clearTimeout(timer); timer = null; }
      invoke();
    } else if (!timer && trailing) {
      timer = setTimeout(() => {
        timer = null;
        lastCall = leading ? Date.now() : 0;
        if (lastArgs) invoke();
      }, remaining);
    }
  }

  throttled.cancel = () => {
    clearTimeout(timer);
    timer = null;
    lastCall = 0;
    lastArgs = lastThis = null;
  };

  return throttled;
}
```

Calling it 12 times, 20 ms apart, with `wait = 100`:

```text
default (leading + trailing) → 1 @0, 5 @100, 10 @200, 12 @300
leading: false               → 5 @100, 10 @200, 12 @300
trailing: false              → 1 @0, 6 @110, 11 @210
```

| Need                                     | Use                            |
|------------------------------------------|--------------------------------|
| Wait until the user **stops** typing     | debounce (trailing)            |
| Respond to the first click, ignore spam  | debounce (leading) or throttle |
| Update at a steady rate while scrolling  | throttle                       |
| Sync visual updates with frames          | `requestAnimationFrame`        |

:::tip In React
Create the debounced function **once** (`useMemo`/`useRef`), not on every render, and call
`.cancel()` in the effect cleanup. Otherwise each render makes a new timer and debouncing
silently stops working.
:::

## Race Conditions: Stale Responses

:::eli10 Two letters arriving out of order
You mail "send me cats" and a second later "send me dogs". The dog letter comes back first,
then the cat letter arrives late and you show cats — but you wanted dogs! The newest question
must win, not the slowest answer.
:::

```js
// BUG: responses can arrive out of order
input.addEventListener('input', async (e) => {
  const results = await fetchJson(`/api/search?q=${e.target.value}`);
  renderResults(results);   // a slow "ca" response may overwrite "cat"
});
```

### Fix 1 — ignore stale responses (request id)

```js
let latestRequest = 0;

input.addEventListener('input', async (e) => {
  const requestId = ++latestRequest;
  const results = await fetchJson(`/api/search?q=${encodeURIComponent(e.target.value)}`);
  if (requestId !== latestRequest) return;   // a newer search started: ignore this one
  renderResults(results);
});
```

### Fix 2 — abort the previous request (better)

```js
let controller = null;

const search = debounce(async (query) => {
  controller?.abort();                         // cancel the old request on the wire
  controller = new AbortController();
  try {
    const results = await fetchJson(
      `/api/search?q=${encodeURIComponent(query)}`,
      { signal: controller.signal }
    );
    renderResults(results);
  } catch (err) {
    if (err.name !== 'AbortError') showError(err);
  }
}, 250);

input.addEventListener('input', (e) => search(e.target.value));
```

Aborting both prevents the stale render **and** saves bandwidth and server work. Combined with
debounce, typing "react" sends one request instead of five.

:::concept The same bug in React
In `useEffect`, a fetch that resolves after the component re-rendered with new props (or
unmounted) causes the same stale-overwrite bug. The standard fix is the cleanup function:

```js
useEffect(() => {
  const controller = new AbortController();
  fetchJson(`/api/users/${id}`, { signal: controller.signal })
    .then(setUser)
    .catch((e) => { if (e.name !== 'AbortError') setError(e); });
  return () => controller.abort();   // runs before the next effect and on unmount
}, [id]);
```
:::

## Cancellation Patterns Summary

| Pattern                 | Stops the work? | Use for                                   |
|-------------------------|-----------------|-------------------------------------------|
| Ignore flag / request id| No              | APIs that can't be cancelled              |
| `AbortController`       | Yes             | `fetch`, your own abortable functions     |
| `AbortSignal.timeout`   | Yes             | Deadlines                                 |
| `AbortSignal.any`       | Yes             | User cancel + timeout + unmount combined  |
| `Promise.race` timeout  | No              | Waiting on non-abortable promises         |
| Async generator `break` | Yes (cleanup)   | Streams and pagination                    |

:::tip Pass signals all the way down
Design async functions to accept `{ signal }` and pass it to every `fetch`, `sleep` and nested
call. Cancellation then flows through the whole operation with one `abort()` at the top.
:::

## Practice

:::question Q1. Does `fetch` reject on a 500 response?
**Answer:** No. It resolves with `res.ok === false` and `res.status === 500`. It rejects only for
network errors, CORS failures and aborts. Always check `res.ok`.
:::

:::question Q2. What's the difference between debounce and throttle?
**Answer:** Debounce waits until calls *stop* for `wait` ms, then runs once (or runs on the
first call with `leading`). Throttle runs at most once per `wait` ms *while* calls keep coming.
Debounce suits "user finished typing"; throttle suits "update during scroll".
:::

:::question Q3. Why add jitter to exponential backoff?
**Answer:** Without randomness, many clients that failed together retry together, creating
synchronized load spikes. Random delays spread retries over time so the recovering server isn't
overwhelmed again.
:::

:::question Q4. Why cache the promise instead of the resolved value?
**Answer:** Caching the promise immediately covers callers who ask while the request is still
in flight, so they share one request (de-duplication). Remember to delete the entry on failure
so errors aren't cached.
:::

:::question Q5. Why is `setInterval` a poor fit for polling an API?
**Answer:** It fires on schedule regardless of whether the previous request finished, so slow
responses can overlap, pile up and arrive out of order. A loop that awaits each request and then
sleeps guarantees one request at a time.
:::

:::question Q6. How does `AbortSignal.any` help in a component?
**Answer:** You can combine an unmount signal, a user "cancel" signal and a timeout into one
signal and pass it to `fetch`. Whichever fires first aborts the request; the error's `name`
(`AbortError` vs `TimeoutError`) tells you which kind it was.
:::

:::question Q7. Why does a promise pool take functions instead of promises?
**Answer:** A promise represents work that has already started. To control *when* work starts
(and how many run at once), the pool needs functions it can call later.
:::

:::exercise Abortable retry
Make `retry` stop immediately (no further attempts, no waiting) when its `signal` aborts, and
make it reject with the signal's reason.

**Solution**

```js
async function retry(fn, { retries = 3, baseDelay = 200, signal } = {}) {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    try {
      return await fn({ attempt, signal });
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      if (attempt >= retries) throw error;
      const delay = Math.random() * baseDelay * 2 ** attempt;
      await sleep(delay, { signal });   // rejects with signal.reason on abort
    }
  }
}
```

`throwIfAborted()` checks before each attempt, the catch block prefers the abort reason, and the
abortable `sleep` cuts the waiting short.
:::

:::exercise Pool that reports progress and keeps going on failure
Extend `promisePool` with an `onProgress(done, total)` callback, and make it return
`allSettled`-style results instead of failing fast.

**Solution**

```js
async function promisePoolSettled(tasks, limit, onProgress = () => {}) {
  const results = new Array(tasks.length);
  let nextIndex = 0;
  let done = 0;

  async function worker() {
    while (nextIndex < tasks.length) {
      const i = nextIndex++;
      try {
        results[i] = { status: 'fulfilled', value: await tasks[i]() };
      } catch (reason) {
        results[i] = { status: 'rejected', reason };
      }
      onProgress(++done, tasks.length);
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  return results;
}
```

Each worker catches its own errors, so one failure doesn't stop the others, and `Promise.all`
over the workers never rejects.
:::

:::exercise `latest(fn)` — only the newest call resolves
Write `latest(asyncFn)` that returns a wrapper. When the wrapper is called again before the
previous call finishes, the previous call's promise should never resolve (it's stale), and its
request should be aborted. `asyncFn` receives `(signal, ...args)`.

**Solution**

```js
function latest(asyncFn) {
  let controller = null;
  return async function (...args) {
    controller?.abort();
    const current = new AbortController();
    controller = current;
    try {
      const result = await asyncFn(current.signal, ...args);
      if (current.signal.aborted) return new Promise(() => {}); // stale: never settle
      return result;
    } catch (err) {
      if (current.signal.aborted) return new Promise(() => {});
      throw err;
    }
  };
}

const searchLatest = latest((signal, q) =>
  fetchJson(`/api/search?q=${encodeURIComponent(q)}`, { signal })
);
```

Returning a forever-pending promise means stale callers' `.then` never runs. (A never-settling
promise is garbage-collected once nothing references it.) Some teams prefer resolving with a
sentinel such as `{ stale: true }` — that's more explicit and easier to test.
:::

:::remember
- `fetch` rejects only for network/CORS/abort — **check `res.ok`**; handle 204 and non-JSON
  error bodies.
- `AbortController` cancels; `AbortSignal.timeout()` adds deadlines; `AbortSignal.any()`
  combines signals. Pass `signal` all the way down.
- `Promise.race` timeouts stop waiting but not the work.
- Retry only retryable errors and idempotent requests, with **exponential backoff + jitter**.
- A **pool** limits concurrency; a **queue** serialises; caching the **promise** de-duplicates.
- **Debounce** = after things go quiet; **throttle** = at most once per interval; both support
  leading/trailing edges.
- Stale responses: ignore by request id, or better, **abort the previous request**.
:::
