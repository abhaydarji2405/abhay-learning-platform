# Generic Components

:::goals
- Write components whose props depend on each other through a type parameter
- Build a typed `List`, `Select`, `Table` and `Autocomplete`
- Constrain the parameter with `extends` and `keyof`
- Combine generics with `ref`, `memo` and context
- Know when a generic component is too much
:::

## The problem

:::eli10 A photo frame
A photo frame holds any photo. But when you put in a photo of your dog, you want to see your dog when you look at it, not "some photo". A generic component remembers what you put in.
:::

Without generics, a reusable list loses the type of its items:

```tsx
import type { ReactNode } from "react";

type LooseListProps = { items: unknown[]; render: (item: unknown) => ReactNode };
const LooseList = ({ items, render }: LooseListProps) => (
  <ul>
    {items.map((item, i) => (
      <li key={i}>{render(item)}</li>
    ))}
  </ul>
);

export default function App() {
  // Error: 'u' is of type 'unknown'.
  return <LooseList items={[{ name: "Ana" }]} render={(u) => u.name} />;
}
```

With a type parameter, `items` and `render` are linked:

```tsx
import type { Key, ReactNode } from "react";

type ListProps<T> = {
  items: readonly T[];
  getKey: (item: T) => Key;
  render: (item: T, index: number) => ReactNode;
  empty?: ReactNode;
};

function List<T>({ items, getKey, render, empty = "Nothing here" }: ListProps<T>) {
  if (items.length === 0) return <p>{empty}</p>;
  return (
    <ul>
      {items.map((item, i) => (
        <li key={getKey(item)}>{render(item, i)}</li>
      ))}
    </ul>
  );
}

const users = [
  { id: 1, name: "Ana" },
  { id: 2, name: "Bo" },
];

export default function App() {
  return (
    <>
      <List items={users} getKey={(u) => u.id} render={(u, i) => `${i + 1}. ${u.name}`} />
      <List
        items={["red", "green"]}
        getKey={(c) => c}
        render={(c) => <b>{c.toUpperCase()}</b>}
      />
    </>
  );
}
```

You never write `T` when you use it. It is inferred from `items`. If you ever have to, the syntax is `<List<User> items={…} />`.

:::note Arrow functions in `.tsx`
`const List = <T,>(props: ListProps<T>) => …`: the comma tells the compiler that this is not a tag. A `function` declaration avoids the question.
:::

## A `Select` that knows its options

```tsx
import { useState } from "react";

type SelectProps<T> = {
  options: readonly T[];
  value: T | null;
  onChange: (option: T) => void;
  getLabel: (option: T) => string;
  getValue: (option: T) => string | number;
};

function Select<T>({ options, value, onChange, getLabel, getValue }: SelectProps<T>) {
  return (
    <select
      value={value === null ? "" : getValue(value)}
      onChange={(e) => {
        const next = options.find((o) => String(getValue(o)) === e.target.value);
        if (next !== undefined) onChange(next);
      }}
    >
      <option value="" disabled>
        Choose…
      </option>
      {options.map((o) => (
        <option key={getValue(o)} value={getValue(o)}>
          {getLabel(o)}
        </option>
      ))}
    </select>
  );
}

type City = { code: string; name: string; people: number };
const cities: City[] = [
  { code: "LIS", name: "Lisbon", people: 545_000 },
  { code: "OSL", name: "Oslo", people: 709_000 },
];

export default function App() {
  const [city, setCity] = useState<City | null>(null);
  return (
    <>
      <Select
        options={cities}
        value={city}
        onChange={setCity}
        getLabel={(c) => c.name}
        getValue={(c) => c.code}
      />
      {city && <p>{city.people.toLocaleString("en")} people</p>}
    </>
  );
}
```

The whole object comes back, not a string that you must look up again.

### Constraint or function?

Instead of `getLabel` you can demand a certain shape: `function Select<T extends { id: string; label: string }>`. That makes it shorter to use, but every caller must have these fields. Functions fit all data. A good compromise is to accept a **key** of the item.

## A table with typed columns

:::eli10 The seating plan
Each seat on the plan has a number that really exists in the room. You cannot book seat 99 in a room with 50 seats. A typed table only lets you add columns that exist in the data.
:::

```tsx
import type { ReactNode } from "react";

type Column<Row> = {
  [K in keyof Row & string]: {
    key: K;
    title: string;
    align?: "left" | "right";
    format?: (value: Row[K], row: Row) => ReactNode;
  };
}[keyof Row & string];

type TableProps<Row> = {
  rows: readonly Row[];
  columns: readonly Column<Row>[];
  rowKey: keyof Row;
};

function Table<Row>({ rows, columns, rowKey }: TableProps<Row>) {
  return (
    <table>
      <thead>
        <tr>
          {columns.map((c) => (
            <th key={c.key}>{c.title}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={String(row[rowKey])}>
            {columns.map((c) => (
              <td key={c.key} style={{ textAlign: c.align }}>
                {c.format ? c.format(row[c.key], row) : String(row[c.key])}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const orders = [
  { id: 1, customer: "Ana", total: 1999, paidAt: new Date(2026, 0, 5) as Date | null },
  { id: 2, customer: "Bo", total: 500, paidAt: null },
];

export default function App() {
  return (
    <Table
      rows={orders}
      rowKey="id"
      columns={[
        { key: "customer", title: "Customer" },
        {
          key: "total",
          title: "Total",
          align: "right",
          format: (cents) => `€${(cents / 100).toFixed(2)}`,
        },
        {
          key: "paidAt",
          title: "Paid",
          format: (d) => d?.toLocaleDateString("en") ?? "open",
        },
      ]}
    />
  );
}
```

`Column<Row>` maps over the keys and builds a **union** with one member per column. That is why `format` for `"total"` receives a `number`, and for `"paidAt"` a `Date | null`. With `key: keyof Row; format: (value: Row[keyof Row]) => …` you would get a union of all types everywhere.

```tsx
type Column<Row> = {
  [K in keyof Row & string]: { key: K; format?: (value: Row[K]) => string };
}[keyof Row & string];
type Order = { customer: string; total: number };

export const columns: Column<Order>[] = [
  { key: "total", format: (n) => n.toFixed(2) },
  // Error: Type '"custmer"' is not assignable to type '"customer" | "total"'. Did you
  //        mean '"customer"'?
  { key: "custmer" },
  // Error: Property 'toFixed' does not exist on type 'string'. Did you mean 'fixed'?
  { key: "customer", format: (s) => s.toFixed(2) },
];
```

## Props that change with other props

```tsx
import { useState } from "react";

type PickerProps<T, Multi extends boolean> = {
  options: readonly T[];
  label: (option: T) => string;
  multiple: Multi;
  value: Multi extends true ? T[] : T | null;
  onChange: (value: Multi extends true ? T[] : T | null) => void;
};

function Picker<T, Multi extends boolean>(props: PickerProps<T, Multi>) {
  const { options, label, multiple } = props;
  const selected = (multiple ? props.value : [props.value]) as T[];
  const onChange = props.onChange as (v: T[] | T | null) => void;

  function toggle(option: T) {
    const isOn = selected.includes(option);
    if (multiple)
      onChange(isOn ? selected.filter((o) => o !== option) : [...selected, option]);
    else onChange(isOn ? null : option);
  }
  return options.map((o) => (
    <button key={label(o)} aria-pressed={selected.includes(o)} onClick={() => toggle(o)}>
      {selected.includes(o) ? "● " : "○ "}
      {label(o)}
    </button>
  ));
}

export default function App() {
  const [one, setOne] = useState<string | null>("a");
  const [many, setMany] = useState<number[]>([1]);
  return (
    <>
      <p>
        <Picker
          options={["a", "b"]}
          label={(s) => s}
          multiple={false}
          value={one}
          onChange={setOne}
        />
      </p>
      <p>
        <Picker
          options={[1, 2, 3]}
          label={String}
          multiple
          value={many}
          onChange={setMany}
        />
      </p>
    </>
  );
}
```

For callers this is exact. Inside, the compiler cannot connect `multiple` with the type of `value`, so two assertions are needed. Keep them at the top of the function, in one place. Often two components (`Picker` and `MultiPicker`) are simpler.

## Generics with `memo` and `ref`

`memo` returns a component type and forgets the type parameter in some versions of the types. Refs are easy in React 19:

```tsx
import { memo, useRef, type ReactNode, type Ref } from "react";

type ListProps<T> = {
  items: readonly T[];
  render: (item: T) => ReactNode;
  ref?: Ref<HTMLUListElement>;
};

function ListBase<T>({ items, render, ref }: ListProps<T>) {
  return (
    <ul ref={ref}>
      {items.map((item, i) => (
        <li key={i}>{render(item)}</li>
      ))}
    </ul>
  );
}
const List = memo(ListBase) as typeof ListBase; // keep the generic signature

export default function App() {
  const ul = useRef<HTMLUListElement>(null);
  return (
    <>
      <List ref={ul} items={[1, 2, 3]} render={(n) => n * 2} />
      <button onClick={() => console.log(ul.current?.children.length)}>Count</button>
    </>
  );
}
```

`as typeof ListBase` is a well-known and safe assertion: at runtime the memoised component is used in the same way.

## When not to use generics

- The type parameter appears only once in the props. Then it connects nothing, and `unknown` or `ReactNode` will do.
- There is only one kind of data. A `UserTable` is easier to read than `Table<User>`.
- You need several conditional types to make it work. Take the hint and write two components.

## Practice

:::question Q1. How does TypeScript find `T` in `<List items={users} … />`?
**Answer:** By inference from the props, like the arguments of a function call. `items` has the type `User[]`, so `T` is `User`, and `render` receives a `User`.
:::

:::question Q2. How do you pass a type argument in JSX?
**Answer:** After the component name: `<List<User> items={[]} … />`. This helps when there is nothing to infer from, as with an empty array.
:::

:::question Q3. Why build `Column<Row>` as a mapped type followed by `[keyof Row]`?
**Answer:** It gives a union with one object type per key, in which `key` and the parameter of `format` belong together.
:::

:::question Q4. Why can `React.FC` not be used for a generic component?
**Answer:** `FC<Props>` fixes the props type when you write it. There is no place for a type parameter that is chosen at each use.
:::

:::question Q5. What does `memo(ListBase) as typeof ListBase` fix?
**Answer:** `memo` can replace the generic signature with a fixed one, where `T` becomes `unknown`. The assertion brings the original signature back.
:::

:::question Q6. `items: readonly T[]` or `items: T[]` in props?
**Answer:** `readonly T[]`. It accepts normal and read-only arrays, and it promises the caller that the component does not change them.
:::

:::exercise A typed `Autocomplete`
Search in the fields that the caller names, and only fields that hold text are allowed.

**Solution**

```tsx
import { useState } from "react";

type TextKeys<T> = { [K in keyof T]-?: T[K] extends string ? K : never }[keyof T];

type AutocompleteProps<T> = {
  items: readonly T[];
  searchIn: readonly TextKeys<T>[];
  onPick: (item: T) => void;
};

function Autocomplete<T>({ items, searchIn, onPick }: AutocompleteProps<T>) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const text = (item: T) => searchIn.map((k) => String(item[k])).join(" ");
  const hits = q ? items.filter((i) => text(i).toLowerCase().includes(q)) : [];
  return (
    <>
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Type a name"
      />
      {hits.map((i) => (
        <button key={text(i)} onClick={() => onPick(i)}>
          {text(i)}
        </button>
      ))}
    </>
  );
}

const people = [
  { id: 1, name: "Ana Silva", city: "Lisbon" },
  { id: 2, name: "Bo Berg", city: "Oslo" },
];

export default function App() {
  const [id, setId] = useState<number>();
  return (
    <>
      <Autocomplete
        items={people}
        searchIn={["name", "city"]}
        onPick={(p) => setId(p.id)}
      />
      <p>Picked: {id ?? "nobody"}</p>
    </>
  );
}
```

`searchIn={["id"]}` is an error, because `id` is a number.
:::

:::exercise `Show`
Write `<Show when={value}>{(value) => …}</Show>`, where the function gets the value without `null` and `undefined`.

**Solution**

```tsx
import type { ReactNode } from "react";

type ShowProps<T> = {
  when: T;
  fallback?: ReactNode;
  children: (value: NonNullable<T>) => ReactNode;
};
function Show<T>({ when, fallback = null, children }: ShowProps<T>) {
  return when === null || when === undefined ? fallback : children(when);
}

const user = { name: "Ana" } as { name: string } | null;

export default function App() {
  return <Show when={user} fallback="Signed out">{(u) => <b>{u.name}</b>}</Show>;
}
```

The check `=== null || === undefined` narrows `T` to `T & {}`, which is what `NonNullable<T>` means.
:::

:::exercise Typed tabs from data
Build `Tabs` which receives an object of tabs and a `start` that must be one of its keys.

**Solution**

```tsx
import { useState, type ReactNode } from "react";

type TabsProps<Id extends string> = {
  tabs: Record<Id, { title: string; content: ReactNode }>;
  start: NoInfer<Id>;
};

function Tabs<Id extends string>({ tabs, start }: TabsProps<Id>) {
  const [active, setActive] = useState<Id>(start);
  return (
    <>
      <div role="tablist">
        {(Object.keys(tabs) as Id[]).map((id) => (
          <button
            key={id}
            role="tab"
            aria-selected={id === active}
            onClick={() => setActive(id)}
          >
            {tabs[id].title}
          </button>
        ))}
      </div>
      <div role="tabpanel">{tabs[active].content}</div>
    </>
  );
}

const tabs = {
  code: { title: "Code", content: <code>let x = 1</code> },
  docs: { title: "Docs", content: "Read me" },
};
// Error: Type '"help"' is not assignable to type '"code" | "docs"'.
export const wrong = <Tabs tabs={tabs} start="help" />;

export default function App() {
  return <Tabs tabs={tabs} start="docs" />;
}
```

`NoInfer` makes sure that the ids come only from `tabs`. Otherwise `"help"` would be added to `Id`, and the error would appear in the wrong place.
:::

:::remember
- A generic component links props: what goes in as `T` comes back as `T`.
- `T` is inferred from the props. Write `<List<User> …>` only when you must.
- Pass functions such as `getKey`, or a key of the item, to stay flexible.
- Build per-key unions with a mapped type and an index.
- `memo(X) as typeof X` keeps the generics. Prefer two simple components to one with many conditions.
:::
