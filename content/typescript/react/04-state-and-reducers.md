# Typing State and Reducers

:::goals
- Know when `useState` needs a type argument and when it does not
- Fix the `never[]` and "not assignable to null" errors
- Model screens as discriminated unions instead of several booleans
- Type `useReducer` with action unions and exhaustiveness checks
- Pass setters and dispatch functions as props with the right type
- Derive values instead of storing them
:::

## `useState`: inferred or explicit?

:::eli10 The label on a new jar
If you put cookies into a new jar, everybody knows that it is the cookie jar. If you put an empty jar on the shelf, you have to write a label, or nobody knows what belongs in it.
:::

```tsx
import { useState } from "react";

type User = { id: number; name: string };

export default function App() {
  const [count, setCount] = useState(0);
  //     ^? const count: number
  const [user, setUser] = useState<User | null>(null);
  //     ^? const user: User | null
  const [tags, setTags] = useState<string[]>([]);
  //     ^? const tags: string[]

  return (
    <>
      <button onClick={() => setCount((c) => c + 1)}>{count}</button>
      <button onClick={() => setUser({ id: 1, name: "Ana" })}>{user?.name ?? "Log in"}</button>
      <button onClick={() => setTags((t) => [...t, `tag${t.length}`])}>{tags.join(", ") || "Add"}</button>
    </>
  );
}
```

| Initial value | Write a type? |
|---|---|
| `0`, `""`, `false`, a full object | No, it is inferred |
| `null` or `undefined` | Yes: `useState<User \| null>(null)` |
| `[]` or `{}` | Yes: `useState<string[]>([])` |
| One of several literals | Yes: `useState<Status>("idle")` |

What happens if you forget:

```tsx
import { useState } from "react";

export default function App() {
  const [tags, setTags] = useState([]);
  //     ^? const tags: never[]
  const [user, setUser] = useState(null);
  const [status, setStatus] = useState("idle"); // string: any text is accepted

  function load() {
    // Error: Type 'string' is not assignable to type 'never'.
    setTags(["new"]);
    // Error: Object literal may only specify known properties, and 'name' does not exist
    //        in type '(prevState: null) => null'.
    setUser({ name: "Ana" });
    setStatus("laoding"); // a typo that nobody notices
  }
  return <button onClick={load}>{tags.length}{status}{String(user)}</button>;
}
```

When you see `never[]` or `not assignable to parameter of type 'SetStateAction<null>'`, look at the initial value.

:::warning Do not lie about the initial value
`useState<User>({} as User)` makes the errors go away, and `user.name.length` crash. If there may be no user yet, say so: `User | null`.
:::

## States that cannot contradict each other

:::eli10 One dial, not four switches
Four light switches for "loading", "error", "empty" and "done" can all be on at the same time. One dial can only point at one thing.
:::

```tsx
import { useState } from "react";

type State =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "success"; names: string[] };

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export default function App() {
  const [state, setState] = useState<State>({ status: "idle" });

  async function load(fail: boolean) {
    setState({ status: "loading" });
    await wait(400);
    setState(
      fail
        ? { status: "error", message: "Server is asleep" }
        : { status: "success", names: ["Ana", "Bo"] },
    );
  }

  return (
    <>
      <button onClick={() => load(false)}>Load</button>{" "}
      <button onClick={() => load(true)}>Fail</button>
      <View state={state} />
    </>
  );
}

function View({ state }: { state: State }) {
  switch (state.status) {
    case "idle":
      return <p>Press a button</p>;
    case "loading":
      return <p>Loading…</p>;
    case "error":
      return <p role="alert">{state.message}</p>;
    case "success":
      return (
        <ul>
          {state.names.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      );
  }
}
```

One `setState` replaces three. There is no moment in which `loading` is still `true` while an error is shown. `state.names` only exists in the success branch, so the compiler does not let you render data that is not there.

## `useReducer`

:::eli10 The librarian
You do not put books back yourself. You hand a slip to the librarian: "return book 12", "borrow book 7". Only the librarian touches the shelves, and only the slips on the official list are accepted.
:::

When several pieces of state change together, describe **what happened** as actions:

```tsx
import { useReducer } from "react";

type Item = { id: number; name: string; qty: number };
type State = { items: Item[]; coupon: string | null };

type Action =
  | { type: "added"; name: string }
  | { type: "quantityChanged"; id: number; qty: number }
  | { type: "couponApplied"; code: string }
  | { type: "cleared" };

const initial: State = { items: [], coupon: null };

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "added":
      return {
        ...state,
        items: [...state.items, { id: state.items.length + 1, name: action.name, qty: 1 }],
      };
    case "quantityChanged":
      return {
        ...state,
        items: state.items
          .map((i) => (i.id === action.id ? { ...i, qty: action.qty } : i))
          .filter((i) => i.qty > 0),
      };
    case "couponApplied":
      return { ...state, coupon: action.code };
    case "cleared":
      return initial;
    default:
      return action satisfies never;
  }
}

export default function App() {
  const [state, dispatch] = useReducer(reducer, initial);
  return (
    <>
      <button onClick={() => dispatch({ type: "added", name: "Tea" })}>Add tea</button>{" "}
      <button onClick={() => dispatch({ type: "couponApplied", code: "TEN" })}>
        Coupon
      </button>{" "}
      <button onClick={() => dispatch({ type: "cleared" })}>Clear</button>
      <ul>
        {state.items.map((i) => (
          <li key={i.id}>
            {i.name} × {i.qty}{" "}
            <button
              onClick={() =>
                dispatch({ type: "quantityChanged", id: i.id, qty: i.qty + 1 })
              }
            >
              +
            </button>
          </li>
        ))}
      </ul>
      {state.coupon && <p>Coupon {state.coupon}</p>}
    </>
  );
}
```

- Annotate **both parameters and the return type** of the reducer. `useReducer` then infers everything else.
- The return type matters: with `: State`, a misspelled property in a returned object is an error in the right case.
- `action satisfies never` makes a forgotten action a compile error.

```tsx
import { useReducer } from "react";

type Action = { type: "set"; value: number } | { type: "reset" };
const reducer = (state: number, action: Action): number =>
  action.type === "set" ? action.value : 0;

export default function App() {
  const [n, dispatch] = useReducer(reducer, 0);
  // Error: Argument of type '{ type: "set"; }' is not assignable to parameter of type
  //        'Action'.
  const wrongPayload = () => dispatch({ type: "set" });
  // Error: Type '"rest"' is not assignable to type '"set" | "reset"'. Did you mean
  //        '"reset"'?
  const wrongName = () => dispatch({ type: "rest" });
  return (
    <button
      onClick={() => {
        wrongPayload();
        wrongName();
      }}
    >
      {n}
    </button>
  );
}
```

### Payload style

Many teams put the data under `payload`. A map of payloads can generate the union:

```ts
type Payloads = {
  added: { name: string };
  removed: { id: number };
  cleared: undefined;
};
type Action = {
  [K in keyof Payloads]: Payloads[K] extends undefined ? { type: K } : { type: K; payload: Payloads[K] };
}[keyof Payloads];
type Removed = Extract<Action, { type: "removed" }>;
//   ^? type Removed = {
//          type: "removed";
//          payload: {
//              id: number;
//          };
//      }

const actions: Action[] = [{ type: "added", payload: { name: "Tea" } }, { type: "cleared" }];
console.log(actions.map((a) => a.type).join(" -> "));
```

```text
added -> cleared
```

## Passing setters down

```tsx
import { useState, type Dispatch, type SetStateAction } from "react";

type CounterProps = {
  value: number;
  onChange: (value: number) => void; // the simple, reusable choice
};
type AdvancedProps = {
  setValue: Dispatch<SetStateAction<number>>; // also accepts (old) => new
};

const Counter = ({ value, onChange }: CounterProps) => (
  <button onClick={() => onChange(value + 1)}>{value}</button>
);
const Advanced = ({ setValue }: AdvancedProps) => (
  <button onClick={() => setValue((v) => v * 2)}>double</button>
);

export default function App() {
  const [n, setN] = useState(1);
  return (
    <>
      <Counter value={n} onChange={setN} /> <Advanced setValue={setN} />
    </>
  );
}
```

`setN` fits into `(value: number) => void`, because a function that accepts more is allowed where less is needed. Prefer that simple type in props: the child does not have to know that the parent uses `useState`.

## Derive, do not store

```tsx
import { useMemo, useState } from "react";

type Course = { title: string; hours: number };
const COURSES: Course[] = [
  { title: "TypeScript", hours: 40 },
  { title: "React", hours: 60 },
  { title: "SQL", hours: 30 },
];

export default function App() {
  const [query, setQuery] = useState("");
  const [selectedTitle, setSelectedTitle] = useState<Course["title"] | null>(null);

  const visible = useMemo(
    () => COURSES.filter((c) => c.title.toLowerCase().includes(query.toLowerCase())),
    [query],
  );
  const selected = COURSES.find((c) => c.title === selectedTitle); // Course | undefined

  return (
    <>
      <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter" />
      {visible.map((c) => (
        <button key={c.title} onClick={() => setSelectedTitle(c.title)}>{c.title}</button>
      ))}
      {selected && <p>{selected.hours} hours</p>}
    </>
  );
}
```

Store the **id** of the selected item, not a copy of the object. A copy goes out of date when the list changes. `useMemo` infers its type from the callback.

## Practice

:::question Q1. Why does `useState([])` give `never[]`?
**Answer:** There is nothing in the array to infer from, so the element type is `never`, and nothing can be added. Write `useState<Item[]>([])`.
:::

:::question Q2. What is `Dispatch<SetStateAction<number>>`?
**Answer:** The type of the setter from `useState<number>`: a function that accepts either a new number or a function from the old number to the new one.
:::

:::question Q3. Why return `State` explicitly from a reducer?
**Answer:** So that each branch is checked against `State`. Without it, a typo in a returned object can turn the inferred return type into a union, and the error then shows up at `useReducer` with a long message.
:::

:::question Q4. What is wrong with `useState<User>({} as User)`?
**Answer:** The assertion claims that the empty object has all properties. Reading `user.name.length` compiles and crashes. Use `User | null` and handle the empty case.
:::

:::question Q5. When is a union state better than `isLoading`, `error` and `data`?
**Answer:** Whenever the three depend on each other. The union allows only valid combinations and ties each piece of data to the state in which it exists.
:::

:::question Q6. Why can `setN` be passed to a prop of type `(value: number) => void`?
**Answer:** Parameters are contravariant. The setter accepts `number | ((n: number) => number)`, which includes `number`, so it can do the job.
:::

:::exercise A multi-step wizard
Model a wizard with the steps `address` (nothing collected yet), `payment` (has an address) and `done` (has an order number). Render each step.

**Solution**

```tsx
import { useState } from "react";

type Wizard =
  | { step: "address" }
  | { step: "payment"; address: string }
  | { step: "done"; address: string; orderNo: number };

export default function App() {
  const [w, setW] = useState<Wizard>({ step: "address" });

  switch (w.step) {
    case "address":
      return (
        <button onClick={() => setW({ step: "payment", address: "12 Hill Road" })}>
          Use my address
        </button>
      );
    case "payment":
      return (
        <>
          <p>Ship to {w.address}</p>
          <button onClick={() => setW({ ...w, step: "done", orderNo: 1042 })}>Pay</button>
          <button onClick={() => setW({ step: "address" })}>Back</button>
        </>
      );
    case "done":
      return (
        <p>
          Order {w.orderNo} is on its way to {w.address}
        </p>
      );
  }
}
```

You cannot reach the payment step without an address, because the state cannot be written down.
:::

:::exercise Undo for any reducer
Write `withUndo(reducer)` that adds an `undo` action to any reducer.

**Solution**

```tsx
import { useReducer } from "react";

type Undoable<S> = { past: S[]; present: S };

function withUndo<S, A extends { type: string }>(reducer: (state: S, action: A) => S) {
  return (state: Undoable<S>, action: A | { type: "undo" }): Undoable<S> => {
    if (action.type === "undo") {
      const previous = state.past.at(-1);
      return previous === undefined
        ? state
        : { past: state.past.slice(0, -1), present: previous };
    }
    return {
      past: [...state.past, state.present],
      present: reducer(state.present, action as A),
    };
  };
}

type Action = { type: "add"; n: number } | { type: "double" };
const math = (s: number, a: Action) => (a.type === "add" ? s + a.n : s * 2);

export default function App() {
  const [state, dispatch] = useReducer(withUndo(math), { past: [], present: 1 });
  return (
    <>
      <b>{state.present}</b>{" "}
      <button onClick={() => dispatch({ type: "add", n: 3 })}>+3</button>{" "}
      <button onClick={() => dispatch({ type: "double" })}>×2</button>{" "}
      <button onClick={() => dispatch({ type: "undo" })} disabled={!state.past.length}>
        Undo
      </button>
    </>
  );
}
```

`S` and `A` are inferred from `math`, and the new reducer accepts its actions plus `undo`. The assertion is needed because `A` is still an unknown generic when it is narrowed.
:::

:::exercise Fix the types without assertions
```tsx nocheck norun
const [selected, setSelected] = useState({});
const [filters, setFilters] = useState({ sort: "price" });
setSelected({ id: 3, name: "Pen" });
setFilters({ sort: "prise" });
```

**Solution**

```tsx
import { useState } from "react";

type Product = { id: number; name: string };
type Filters = { sort: "price" | "name" };

export default function App() {
  const [selected, setSelected] = useState<Product | null>(null);
  const [filters, setFilters] = useState<Filters>({ sort: "price" });
  // Error: Type '"prise"' is not assignable to type '"price" | "name"'. Did you mean
  //        '"price"'?
  const typo = () => setFilters({ sort: "prise" });
  return (
    <button
      onClick={() => {
        setSelected({ id: 3, name: "Pen" });
        setFilters({ sort: "name" });
      }}
      onBlur={typo}
    >
      {selected?.name ?? "nothing"} sorted by {filters.sort}
    </button>
  );
}
```

`null` says "nothing selected yet", and the literal union catches the typo.
:::

:::remember
- `useState` infers from full values. Give a type for `null`, `[]`, `{}` and literal unions.
- Model screens as a union with a `status` tag.
- Annotate a reducer's state, action and return type; end with `satisfies never`.
- Pass `(value: T) => void` in props rather than `Dispatch<SetStateAction<T>>`, unless the child needs the updater form.
- Store ids and derive the rest.
:::
