# Events

:::goals
- Send and receive events with EventEmitter
- Handle errors in events
- Wait for events with await
- Avoid memory leaks
:::

## Ringing the bell

:::eli10 The school bell
The caretaker rings the bell. He does not know who hears it: one class runs into the yard, the kitchen begins to serve, the teacher packs her bag. Everybody reacts in their own way. If there is a new class next year, the caretaker does not have to learn anything new.
:::

Many things in Node.js work this way: a server reports "a request has come", a file reports "a piece has been read". Behind it is the class `EventEmitter`:

```js
import { EventEmitter } from "node:events";

class Shop extends EventEmitter {
  order(product) {
    console.log("order:", product);
    this.emit("ordered", { product, at: "10:00" });
  }
}

const shop = new Shop();
shop.on("ordered", (e) => console.log("  mail about", e.product));
shop.on("ordered", (e) => console.log("  warehouse packs", e.product));
shop.once("ordered", () => console.log("  first order: champagne!"));

shop.order("tea");
shop.order("mug");
console.log("listeners:", shop.listenerCount("ordered"));
```

```text
order: tea
  mail about tea
  warehouse packs tea
  first order: champagne!
order: mug
  mail about mug
  warehouse packs mug
listeners: 2
```

- `on`: every time. `once`: only the first time. `off`: no longer.
- `emit` calls all listeners **one after the other, immediately**. It is not a queue and not asynchronous. A slow listener stops the sender.

## The special event "error"

If an emitter reports `error` and nobody listens, the program ends:

```js
import { EventEmitter } from "node:events";

const e = new EventEmitter();
e.on("error", (err) => console.log("handled:", err.message));
e.emit("error", new Error("connection lost"));

try { new EventEmitter().emit("error", new Error("nobody listens")); } catch (err) { console.log("thrown:", err.message); }
```

```text
handled: connection lost
thrown: nobody listens
```

So: every stream, every server, every connection pool needs an `error` listener. A forgotten one is a frequent reason for crashes in the middle of the night. (Example: `pool.on("error", …)` with PostgreSQL, when the database closes an idle connection.)

## Listeners with async

```js
import { EventEmitter } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";

const e = new EventEmitter({ captureRejections: true });
e.on("error", (err) => console.log("arrived at error:", err.message));
e.on("job", async () => { await sleep(1); throw new Error("mail server is down"); });

e.emit("job");
console.log("emit does not wait");
await sleep(10);
```

```text
emit does not wait
arrived at error: mail server is down
```

Without `captureRejections`, this would be an unhandled rejection and would end the program.

## Waiting for events

```js
import { EventEmitter, on, once } from "node:events";

const door = new EventEmitter();
setTimeout(() => door.emit("open", "Ana"), 5);
const [who] = await once(door, "open", { signal: AbortSignal.timeout(1000) });
console.log(who, "came in");

const sensor = new EventEmitter();
setTimeout(() => { for (const t of [20, 21, 22]) sensor.emit("temperature", t); }, 1);
let sum = 0, n = 0;
for await (const [t] of on(sensor, "temperature")) {
  sum += t;
  if (++n === 3) break;
}
console.log("average", sum / n);
```

```text
Ana came in
average 21
```

`once` also throws if an `error` event comes first. That fits nicely, for example: `await once(server, "listening")`.

## Memory leaks

```js
import { EventEmitter } from "node:events";

const app = new EventEmitter();
process.on("warning", (w) => console.log("warning:", w.name, w.count));

for (let request = 0; request < 11; request++) app.on("shutdown", () => {});      // never removed!
await new Promise((ok) => setTimeout(ok, 5));
```

```text
warning: MaxListenersExceededWarning 11
```

If every request registers a listener on something that lives for ever, the list grows without end. From the eleventh on, Node.js warns. Do not simply raise the limit: look for where the `off` is missing. The simplest way is a signal:

```js
import { EventEmitter, addAbortListener } from "node:events";

const app = new EventEmitter();
const request = new AbortController();
const onShutdown = () => {};
app.on("shutdown", onShutdown);
addAbortListener(request.signal, () => app.off("shutdown", onShutdown));
request.abort();                                                                  // request is finished
console.log(app.listenerCount("shutdown"));
```

```text
0
```

## Events in your own program

Events separate parts from each other: the order does not know that there are mails. But use them with care:

| Good | Better a normal call |
|---|---|
| several unknown receivers | exactly one receiver |
| "something has happened" | "do this and give me the result" |
| the sender should not know the receivers | the order matters |

And: they exist only in the memory of **this** process. If the program crashes, they are gone. If an event must not be lost ("send the invoice"), you need the database or a queue (volume 2).

A typed variant with a list of all events makes programs safer:

```js
import { EventEmitter } from "node:events";

const EVENTS = Object.freeze({ ORDER_PLACED: "order.placed", ORDER_PAID: "order.paid" });
const bus = new EventEmitter();
bus.on(EVENTS.ORDER_PAID, ({ id }) => console.log("paid", id));
console.log(bus.emit(EVENTS.ORDER_PAID, { id: 7 }), bus.emit("order.payed", { id: 8 }));
```

```text
paid 7
true false
```

`emit` returns `false` if nobody listens: here because of a typing mistake.

## Practice

:::question Q1. Does emit run asynchronously?
**Answer:** No. All listeners are called immediately, one after the other, before `emit` returns.
:::

:::question Q2. What happens with an error event without a listener?
**Answer:** The error is thrown and usually ends the program.
:::

:::question Q3. What is the difference between on and once?
**Answer:** `on` reacts every time, `once` only the first time and then removes itself.
:::

:::question Q4. What does the MaxListenersExceededWarning mean?
**Answer:** Suspiciously many listeners are on one emitter. Usually, they are added again and again and never removed: a memory leak.
:::

:::question Q5. When is an event the wrong tool?
**Answer:** If you need a result, if the order matters, or if the message must survive a crash.
:::

:::exercise A countdown
Write a class `Countdown` that sends `tick` with the remaining number, then `done`, and can be cancelled.

**Solution**

```js
import { EventEmitter, once } from "node:events";

class Countdown extends EventEmitter {
  #timer;
  start(n) {
    this.#timer = setInterval(() => {
      if (n > 0) this.emit("tick", n--);
      else { this.cancel(); this.emit("done"); }
    }, 2);
    return this;
  }
  cancel() { clearInterval(this.#timer); }
}

const c = new Countdown().start(3);
c.on("tick", (n) => console.log(n));
await once(c, "done");
console.log("lift-off");
```

```text
3
2
1
lift-off
```
:::

:::exercise Build your own
Write a tiny event bus with `on` (which returns a function for signing off) and `emit`. An error in one listener must not stop the others.

**Solution**

```js
function createBus() {
  const listeners = new Map();
  return {
    on(name, fn) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(fn);
      return () => listeners.get(name).delete(fn);
    },
    emit(name, data) {
      const errors = [];
      for (const fn of [...(listeners.get(name) ?? [])]) try { fn(data); } catch (e) { errors.push(e.message); }
      return errors;
    },
  };
}

const bus = createBus();
bus.on("x", () => { throw new Error("oops"); });
const off = bus.on("x", (d) => console.log("got", d));
console.log(bus.emit("x", 1));
off();
console.log(bus.emit("x", 2));
```

```text
got 1
[ 'oops' ]
[ 'oops' ]
```

The copy `[…]` is important: a listener may sign off while the list is being worked through.
:::

:::remember
- `on`, `once`, `off`, `emit`; `emit` is synchronous.
- Always listen to `error`.
- `await once(…)` and `for await … on(…)`.
- Registering without signing off is a leak.
- Events live only in this process.
:::
