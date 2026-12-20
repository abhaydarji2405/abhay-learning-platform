# Proxy & Reflect

:::goals
- Understand what a **Proxy** is and how **traps** intercept object operations
- Use the main traps: `get`, `set`, `has`, `deleteProperty`, `ownKeys`,
  `getOwnPropertyDescriptor`, `defineProperty`, `apply`, `construct`
- Learn the **Reflect** API and why every trap should pair with it
- Build real tools: validation, default values, negative array indexes, logging, read-only
  views, and a **mini reactivity system** like Vue's `reactive()`
- Use **revocable proxies** and know the **invariants** you can't break
- Understand the **performance** cost and where Proxies are used in the wild (Immer, Vue, MobX)
:::

## What is a Proxy?

:::eli10 A receptionist in front of an office
Imagine an office (your object). Normally, anyone can walk in and grab or change things. Now you
put a receptionist (the Proxy) at the door. Every visitor has to go through the receptionist,
who can check their ID, write their name in a log book, say "that room doesn't exist", or hand
them a default answer. The office is the same, but every visit is now supervised.
:::

A **Proxy** wraps a **target** object and lets you intercept fundamental operations (reading a
property, writing, deleting, checking `in`, calling a function...) through a **handler** object
whose methods are called **traps**.

```js
const target = { name: "Ana" };

const handler = {
  get(target, property, receiver) {
    console.log(`reading ${String(property)}`);
    return Reflect.get(target, property, receiver);
  },
};

const proxy = new Proxy(target, handler);

console.log(proxy.name); // → "reading name" then "Ana"
proxy.age = 30;          // no set trap → goes straight to target
console.log(target.age); // → 30
```

If a trap is missing, the operation is forwarded to the target unchanged.

```mermaid
flowchart LR
  A["Your code: proxy.x"] --> B["Proxy"]
  B -->|"handler.get exists"| C["get trap runs"]
  B -->|"no trap"| D["Target object"]
  C -->|"Reflect.get"| D
  D --> E["value returned"]
```

## The traps

Every operation on an object maps to an internal method, and each internal method has a trap.

| Trap | Intercepts | Reflect equivalent |
|------|-----------|-------------------|
| `get` | `obj.x`, `obj[x]` | `Reflect.get` |
| `set` | `obj.x = v` | `Reflect.set` |
| `has` | `x in obj`, `with` | `Reflect.has` |
| `deleteProperty` | `delete obj.x` | `Reflect.deleteProperty` |
| `ownKeys` | `Object.keys`, `Reflect.ownKeys`, `for...in` | `Reflect.ownKeys` |
| `getOwnPropertyDescriptor` | `Object.getOwnPropertyDescriptor`, keys filtering | same name |
| `defineProperty` | `Object.defineProperty` | same name |
| `getPrototypeOf` | `Object.getPrototypeOf`, `instanceof` | same name |
| `setPrototypeOf` | `Object.setPrototypeOf` | same name |
| `isExtensible` / `preventExtensions` | those `Object.*` calls | same names |
| `apply` | calling a function proxy `fn()` | `Reflect.apply` |
| `construct` | `new Fn()` | `Reflect.construct` |

### `get` and `set`

```js
const user = new Proxy(
  { name: "Ana" },
  {
    get(target, prop, receiver) {
      return prop in target ? Reflect.get(target, prop, receiver) : `<no ${String(prop)}>`;
    },
    set(target, prop, value, receiver) {
      if (typeof value === "string") value = value.trim();
      return Reflect.set(target, prop, value, receiver); // must return true for success
    },
  }
);

user.city = "  Lisbon  ";
console.log(user.city);  // → "Lisbon"
console.log(user.email); // → "<no email>"
```

:::warning The `set` trap must return `true`
Returning `false` (or nothing, which is `undefined` → falsy) signals failure. In strict mode
that throws `TypeError: 'set' on proxy: trap returned falsish`. Returning
`Reflect.set(...)` gives the right boolean automatically.
:::

### `has` and `deleteProperty`

```js
const hidden = new Proxy(
  { _secret: 1, visible: 2 },
  {
    has(target, prop) {
      return String(prop).startsWith("_") ? false : Reflect.has(target, prop);
    },
    deleteProperty(target, prop) {
      if (String(prop).startsWith("_")) throw new Error(`Cannot delete ${String(prop)}`);
      return Reflect.deleteProperty(target, prop);
    },
    ownKeys(target) {
      return Reflect.ownKeys(target).filter((k) => !String(k).startsWith("_"));
    },
  }
);

console.log("_secret" in hidden);  // → false
console.log(Object.keys(hidden));  // → ["visible"]
delete hidden.visible;             // OK
// delete hidden._secret;          // Error: Cannot delete _secret
```

### `apply` and `construct` (function proxies)

The target must be a function for these.

```js
function sum(a, b) { return a + b; }

const timedSum = new Proxy(sum, {
  apply(target, thisArg, args) {
    const start = performance.now();
    const result = Reflect.apply(target, thisArg, args);
    const ms = (performance.now() - start).toFixed(3);
    console.log(`${target.name}(${args.join(", ")}) took ${ms}ms`);
    return result;
  },
});
console.log(timedSum(2, 3)); // → "sum(2, 3) took 0.010ms" then 5

class Service {}
const SingletonService = new Proxy(Service, {
  construct(target, args, newTarget) {
    if (!target.instance) target.instance = Reflect.construct(target, args, newTarget);
    return target.instance;
  },
});
console.log(new SingletonService() === new SingletonService()); // → true
```

## Reflect: the partner API

:::eli10 The receptionist's rulebook
When the receptionist decides "OK, let this visitor through", they need to do exactly what
would've happened without them: open the right door, follow all the building's rules. `Reflect`
is that rulebook. It does the default action, precisely.
:::

`Reflect` is a built-in namespace with one method per trap. Each method does **exactly** what
the default operation would do and returns a useful result.

```js
const o = {};
console.log(Reflect.set(o, "x", 1));          // → true
console.log(Reflect.get(o, "x"));             // → 1
console.log(Reflect.has(o, "x"));             // → true
console.log(Reflect.ownKeys({ a: 1, [Symbol("s")]: 2 })); // → ["a", Symbol(s)]
console.log(Reflect.defineProperty(Object.freeze({}), "y", { value: 1 })); // → false
// Object.defineProperty on a frozen object would THROW; Reflect returns false instead.
```

### Why pair traps with Reflect?

**1. Correct `this` for getters via `receiver`.** The `receiver` is the object the operation
started on (usually the proxy, or an object inheriting from it). `Reflect.get(target, prop,
receiver)` runs getters with `this = receiver`. Plain `target[prop]` runs them with
`this = target`, bypassing the proxy.

```js
const base = {
  _name: "base",
  get name() { return this._name; },
};

const bad = new Proxy(base, {
  get(target, prop) {
    if (prop === "_name") return "intercepted";
    return target[prop]; // getter runs with this = target → reads target._name directly
  },
});

const good = new Proxy(base, {
  get(target, prop, receiver) {
    if (prop === "_name") return "intercepted";
    return Reflect.get(target, prop, receiver); // getter runs with this = proxy
  },
});

console.log(bad.name);  // → "base"         (trap bypassed for _name)
console.log(good.name); // → "intercepted"  (getter's this._name went through the proxy)
```

**2. Correct return values.** `Reflect.set`, `Reflect.deleteProperty` and
`Reflect.defineProperty` return booleans, exactly what traps must return.

**3. Inheritance works.** If an object inherits from a proxy, the `receiver` is the child
object, and `Reflect.set` will create the property on the child (like normal assignment), not
on the target.

:::tip Default pattern
Write every trap as: do your extra work, then `return Reflect.<trap>(...arguments)`. Passing
the same arguments in the same order is the safest way to keep default behaviour.
:::

## Use case: validation

```js
function createValidated(schema) {
  return new Proxy({}, {
    set(target, prop, value, receiver) {
      const validator = schema[prop];
      if (!validator) throw new TypeError(`Unknown field "${String(prop)}"`);
      const error = validator(value);
      if (error) throw new TypeError(`${String(prop)}: ${error}`);
      return Reflect.set(target, prop, value, receiver);
    },
  });
}

const person = createValidated({
  name: (v) =>
    typeof v === "string" && v.length > 0 ? null : "must be a non-empty string",
  age: (v) => (Number.isInteger(v) && v >= 0 ? null : "must be a non-negative integer"),
});

person.name = "Ana";
person.age = 30;
try { person.age = -1; } catch (e) { console.log(e.message); }
// → "age: must be a non-negative integer"
try { person.nickname = "A"; } catch (e) { console.log(e.message); }
// → 'Unknown field "nickname"'
```

## Use case: default values

```js
const withDefaults = (target, defaultValue) =>
  new Proxy(target, {
    get(t, prop, receiver) {
      return Reflect.has(t, prop) ? Reflect.get(t, prop, receiver) : defaultValue;
    },
  });

const wordCounts = withDefaults({}, 0);
for (const w of "a b a c a".split(" ")) wordCounts[w]++;
console.log({ ...wordCounts }); // → { a: 3, b: 1, c: 1 }
```

`wordCounts[w]++` reads `0` for a missing word, then sets `1`. No `?? 0` needed.

## Use case: negative array indexes

```js
function negativeArray(arr) {
  return new Proxy(arr, {
    get(target, prop, receiver) {
      if (typeof prop === "string" && /^-\d+$/.test(prop)) {
        prop = String(target.length + Number(prop));
      }
      return Reflect.get(target, prop, receiver);
    },
    set(target, prop, value, receiver) {
      if (typeof prop === "string" && /^-\d+$/.test(prop)) {
        prop = String(target.length + Number(prop));
      }
      return Reflect.set(target, prop, value, receiver);
    },
  });
}

const letters = negativeArray(["a", "b", "c", "d"]);
console.log(letters[-1]);  // → "d"
letters[-2] = "C";
console.log([...letters]); // → ["a", "b", "C", "d"]
console.log(letters.length, Array.isArray(letters)); // → 4 true
```

:::note Today you have `.at()`
`arr.at(-1)` (ES2022) gives negative indexing for reads without a Proxy. The Proxy version still
shows how property keys always arrive as **strings** (or symbols), even for numeric access.
`Array.isArray` sees through proxies of arrays.
:::

## Use case: logging and tracing

```js
function traced(obj, label = "obj") {
  return new Proxy(obj, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value === "function") {
        return function (...args) {
          const shown = args.map((a) => JSON.stringify(a)).join(", ");
          console.log(`${label}.${String(prop)}(${shown})`);
          return Reflect.apply(value, this === receiver ? target : this, args);
        };
      }
      console.log(`${label}.${String(prop)} → ${JSON.stringify(value)}`);
      return value;
    },
    set(target, prop, value, receiver) {
      console.log(`${label}.${String(prop)} = ${JSON.stringify(value)}`);
      return Reflect.set(target, prop, value, receiver);
    },
  });
}

const cart = traced({ items: [], add(x) { this.items.push(x); } }, "cart");
cart.add("apple");
// → cart.add("apple")
cart.total = 1;
// → cart.total = 1
```

:::concept Proxies and built-ins with internal slots
Objects like `Map`, `Set`, `Date` and class instances with `#private` fields store data in
internal slots, not properties. Calling `proxiedMap.get(k)` runs `Map.prototype.get` with
`this = proxy`, and the proxy has no `[[MapData]]` slot: `TypeError: Method Map.prototype.get
called on incompatible receiver`. Fix it by binding methods to the target in the `get` trap
(as the tracer above does by calling with `target`). Vue's reactivity has special "collection
handlers" for this exact reason.
:::

## Use case: a mini reactivity system

:::eli10 Spreadsheet cells that update themselves
In a spreadsheet, if cell C1 is `= A1 + B1`, changing A1 automatically updates C1. The
spreadsheet remembers "C1 depends on A1 and B1". We can build the same thing: a Proxy notices
which properties a function **reads**, and when one of them is **written**, it re-runs that
function.
:::

This is the core idea of Vue 3's `reactive()` and `effect()`, Solid, MobX and Preact signals.

```js
const targetMap = new WeakMap(); // target -> Map(prop -> Set(effects))
let activeEffect = null;

function track(target, prop) {
  if (!activeEffect) return;
  let depsMap = targetMap.get(target);
  if (!depsMap) targetMap.set(target, (depsMap = new Map()));
  let deps = depsMap.get(prop);
  if (!deps) depsMap.set(prop, (deps = new Set()));
  deps.add(activeEffect);
}

function trigger(target, prop) {
  const effects = targetMap.get(target)?.get(prop);
  if (effects) [...effects].forEach((fn) => fn());
}

const reactiveCache = new WeakMap();

function reactive(obj) {
  if (reactiveCache.has(obj)) return reactiveCache.get(obj);
  const proxy = new Proxy(obj, {
    get(target, prop, receiver) {
      track(target, prop);
      const value = Reflect.get(target, prop, receiver);
      // deep reactivity: wrap nested objects lazily
      return value !== null && typeof value === "object" ? reactive(value) : value;
    },
    set(target, prop, value, receiver) {
      const old = target[prop];
      const ok = Reflect.set(target, prop, value, receiver);
      if (ok && !Object.is(old, value)) trigger(target, prop);
      return ok;
    },
  });
  reactiveCache.set(obj, proxy);
  return proxy;
}

function effect(fn) {
  const run = () => {
    activeEffect = run;
    try {
      fn();
    } finally {
      activeEffect = null;
    }
  };
  run(); // run once to collect dependencies
  return run;
}

function computed(getter) {
  const result = reactive({ value: undefined });
  effect(() => { result.value = getter(); });
  return result;
}
```

Using it:

```js
const state = reactive({ count: 1, user: { name: "Ana" } });
const doubled = computed(() => state.count * 2);

effect(() => {
  console.log(`count=${state.count} doubled=${doubled.value} user=${state.user.name}`);
});
// → count=1 doubled=2 user=Ana

state.count = 5;
// → count=5 doubled=10 user=Ana   (logged twice in this simple version; see note)
state.user.name = "Bea";
// → count=5 doubled=10 user=Bea
state.count = 5;
// (nothing: value didn't change)
```

```mermaid
sequenceDiagram
  participant E as "effect fn"
  participant P as "reactive proxy"
  participant D as "dependency map"
  E->>P: "read state.count"
  P->>D: "track count -> effect"
  Note over E,D: "later"
  P->>P: "state.count = 5"
  P->>D: "trigger count"
  D->>E: "re-run effect"
```

:::note What real libraries add
This mini version re-runs effects synchronously and may run one twice when both a value and a
computed it depends on change. Vue adds: scheduling and batching (effects run once per tick),
cleanup of stale dependencies before each re-run, nested effects, lazy cached computeds, array
and collection handling, `readonly`/`shallowReactive`, and a `ref()` for primitives. But the
heart is exactly this: **track on get, trigger on set**.
:::

## Revocable proxies

`Proxy.revocable(target, handler)` returns `{ proxy, revoke }`. After `revoke()`, any operation
on the proxy throws `TypeError`. Great for handing out temporary access.

```js
function grantTemporaryAccess(resource, ms) {
  const { proxy, revoke } = Proxy.revocable(resource, {});
  setTimeout(revoke, ms);
  return proxy;
}

const secretDoc = { title: "Plans", body: "..." };
const access = grantTemporaryAccess(secretDoc, 50);
console.log(access.title); // → "Plans"
setTimeout(() => {
  try { access.title; } catch (e) { console.log(e.message); }
  // → "Cannot perform 'get' on a proxy that has been revoked"
}, 100);
```

After revocation, the proxy drops its references to target and handler, so they can be garbage
collected even if the revoked proxy is still referenced.

## Invariants: rules a trap can't break

The engine checks trap results against the target to keep the language consistent. For
example:

- `get` must return the actual value for a **non-writable, non-configurable** own property.
- `has` can't hide a non-configurable own property, or any property of a non-extensible target.
- `ownKeys` must include all non-configurable own keys and must return exactly the target's
  keys if it is non-extensible.
- `getPrototypeOf` must return the real prototype if the target is non-extensible.

```js
const frozen = Object.freeze({ id: 1 });
const liar = new Proxy(frozen, { get: () => 999 });
try {
  liar.id;
} catch (e) {
  console.log(e.constructor.name); // → "TypeError" (invariant violated)
}
```

## Performance notes

- A trapped operation is much slower than a plain property access (often 10x–100x in micro
  benchmarks), because engines can't use their inline caches and must call your handler.
- Proxies can't be "optimised away", so avoid them in hot inner loops (per-pixel, per-frame,
  large numeric arrays).
- The cost is usually fine for app-level state (Vue, MobX, Immer drafts) where the number of
  accesses per user action is modest.
- Identity: `proxy !== target`. Keep a `WeakMap` cache (as `reactive` does) so the same target
  always gets the same proxy, or `===` checks and memoization break.

:::tip Where you've already met Proxies
- **Immer**: `draft` objects in Redux Toolkit reducers are Proxies that record writes.
- **Vue 3**: `reactive()` and `ref()` internals.
- **MobX**: observable objects.
- **Valtio**: proxy-based React state.
- **Testing**: Jest/Vitest mocks for modules and auto-mocks use Proxy-like behaviour.
:::

## Practice

:::question Q1. What is a Proxy and what are traps?
**Answer:** A Proxy is an object wrapping a target that intercepts fundamental operations via a
handler. Each handler method (trap) corresponds to an internal method: `get`, `set`, `has`,
`deleteProperty`, `ownKeys`, `apply`, `construct`, etc. Missing traps forward to the target.
:::

:::question Q2. Why use `Reflect.get(target, prop, receiver)` instead of `target[prop]`?
**Answer:** `Reflect.get` passes the `receiver` so getters run with `this` = the proxy (or the
inheriting object), keeping all later accesses intercepted. It also mirrors default behaviour
exactly. `target[prop]` runs getters on the raw target, silently bypassing the proxy.
:::

:::question Q3. What happens if a `set` trap returns `false` in strict mode?
**Answer:** The assignment throws `TypeError` ("trap returned falsish"). In sloppy mode it
silently fails. Return `Reflect.set(...)` or `true` for success.
:::

:::question Q4. Why does `new Proxy(new Map(), {}).get("x")` throw?
**Answer:** `Map.prototype.get` needs the `[[MapData]]` internal slot on `this`. The proxy is
`this`, and proxies don't have the target's internal slots. Fix by returning methods bound to
the target from a `get` trap.
:::

:::question Q5. How does a Proxy-based reactivity system know what to re-run?
**Answer:** While an effect runs, it's stored as the "active effect". Every `get` trap records
(target, property) → active effect in a dependency map (**track**). A `set` trap looks up
effects registered for that property and re-runs them (**trigger**).
:::

:::question Q6. What is a revocable proxy?
**Answer:** A proxy created with `Proxy.revocable` that comes with a `revoke()` function. After
revoking, every operation on the proxy throws `TypeError` and the proxy releases its target and
handler. Useful for temporary or capability-based access.
:::

:::question Q7. What does this print?
```js
const p = new Proxy({}, {
  get: (t, k) => (k in t ? t[k] : k.toString().toUpperCase()),
});
p.a = 1;
console.log(p.a, p.b, typeof p[Symbol.iterator]);
```

**Answer:** `1 "B" "string"`. `a` exists, so 1. `b` is missing → `"B"`. `Symbol.iterator` is
missing → its `toString()` is `"Symbol(Symbol.iterator)"`, uppercased to a string. (This is why
default-value proxies should check `typeof prop === "symbol"`.)
:::

:::exercise Read-only deep proxy
Write `readonly(obj)` that returns a deep read-only proxy: any write or delete at any depth
throws.

**Solution**

```js
function readonly(obj, cache = new WeakMap()) {
  if (obj === null || typeof obj !== "object") return obj;
  if (cache.has(obj)) return cache.get(obj);
  const proxy = new Proxy(obj, {
    get(target, prop, receiver) {
      return readonly(Reflect.get(target, prop, receiver), cache);
    },
    set(target, prop) {
      throw new TypeError(`Cannot set "${String(prop)}": object is read-only`);
    },
    deleteProperty(target, prop) {
      throw new TypeError(`Cannot delete "${String(prop)}": object is read-only`);
    },
    defineProperty(target, prop) {
      throw new TypeError(`Cannot define "${String(prop)}": object is read-only`);
    },
  });
  cache.set(obj, proxy);
  return proxy;
}

const config = readonly({ db: { host: "localhost", ports: [5432] } });
try { config.db.ports.push(1); } catch (e) { console.log(e.message); }
// → 'Cannot set "1": object is read-only'
console.log(config.db.host); // → "localhost"
```

Why it works: nested values are wrapped lazily on read, so every level is protected; the cache
keeps proxy identity stable.
:::

:::exercise Observable object with change history
Write `withHistory(obj)` returning `{ state, history, undo }` where `state` is a proxy recording
each change as `{ prop, from, to }` and `undo()` reverts the last change.

**Solution**

```js
function withHistory(obj) {
  const history = [];
  let undoing = false;

  const state = new Proxy(obj, {
    set(target, prop, value, receiver) {
      if (!undoing) history.push({ prop, from: target[prop], to: value });
      return Reflect.set(target, prop, value, receiver);
    },
  });

  function undo() {
    const last = history.pop();
    if (!last) return;
    undoing = true;
    if (last.from === undefined) delete state[last.prop];
    else state[last.prop] = last.from;
    undoing = false;
  }

  return { state, history, undo };
}

const { state, history, undo } = withHistory({ title: "Draft" });
state.title = "Final";
state.tags = ["news"];
console.log(history.length);  // → 2
undo();
undo();
console.log({ ...state });    // → { title: "Draft" }
```

Why it works: the `set` trap logs before applying; `undo` replays the previous value while a
flag suppresses logging of its own writes.
:::

:::exercise API client from a Proxy
Make `api` such that `api.users.get(1)` returns `"GET /users/1"` and
`api.posts.comments.post({ text: "hi" })` returns `'POST /posts/comments {"text":"hi"}'`, for any
path.

**Solution**

```js
const METHODS = new Set(["get", "post", "put", "delete"]);

function createApi(path = []) {
  return new Proxy(() => {}, {
    get(_, prop) {
      if (typeof prop === "symbol") return undefined;
      if (METHODS.has(prop)) {
        return (arg) => {
          const url = `/${path.join("/")}`;
          if (prop === "get" || prop === "delete") {
            return `${prop.toUpperCase()} ${url}${arg !== undefined ? `/${arg}` : ""}`;
          }
          return `${prop.toUpperCase()} ${url} ${JSON.stringify(arg)}`;
        };
      }
      return createApi([...path, prop]); // keep building the path
    },
  });
}

const api = createApi();
console.log(api.users.get(1));                       // → "GET /users/1"
console.log(api.posts.comments.post({ text: "hi" }));
// → 'POST /posts/comments {"text":"hi"}'
```

Why it works: each property access returns a new proxy with a longer path; HTTP method names
end the chain and return a function. This is the trick behind tRPC-style clients.
:::

:::remember
- A Proxy intercepts operations on a target via handler **traps**; missing traps forward.
- Pair every trap with the matching **Reflect** method and pass `receiver` to keep getters,
  setters and inheritance correct.
- `set`, `deleteProperty`, `defineProperty` traps must return booleans.
- Common uses: validation, defaults, negative indexes, logging, read-only views, API builders.
- Reactivity = **track** reads in `get`, **trigger** effects in `set` (Vue, MobX, Solid).
- Built-ins with internal slots (`Map`, `Set`, `Date`, `#private`) need special handling.
- `Proxy.revocable` gives revocable access; invariants stop traps from lying about frozen data.
- Proxies are slower than plain access; avoid them in hot loops and cache proxy identity.
:::
