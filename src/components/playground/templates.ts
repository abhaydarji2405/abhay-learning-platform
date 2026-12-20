import type { PlaygroundState } from "@/lib/runner/share";

export interface Template {
  id: string;
  label: string;
  group: "JavaScript" | "React" | "State" | "Web" | "SQL";
  state: PlaygroundState;
}

const BASE_CSS = `body {
  font-family: system-ui, sans-serif;
  padding: 24px;
}
button {
  font: inherit;
  padding: 8px 16px;
  border-radius: 10px;
  border: 1px solid #8884;
  background: #c6f24e;
  color: #0a0d04;
  font-weight: 600;
  cursor: pointer;
}
button:hover { filter: brightness(1.1); }
`;

export const TEMPLATES: Template[] = [
  {
    id: "js-event-loop",
    label: "Event loop order",
    group: "JavaScript",
    state: {
      mode: "javascript",
      code: `// Guess the order before you press Run (⌘/Ctrl + Enter)
console.log("1. script start");

setTimeout(() => console.log("5. timeout (macrotask)"), 0);

Promise.resolve()
  .then(() => console.log("3. promise (microtask)"))
  .then(() => console.log("4. second microtask"));

queueMicrotask(() => console.log("3b. queueMicrotask"));

console.log("2. script end");
`,
    },
  },
  {
    id: "js-closures",
    label: "Closures & async/await",
    group: "JavaScript",
    state: {
      mode: "javascript",
      code: `function makeCounter() {
  let count = 0; // private: only the inner functions can see it
  return {
    inc: () => ++count,
    get: () => count,
  };
}

const c = makeCounter();
c.inc();
c.inc();
console.log("count:", c.get());

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  console.time("both");
  const [a, b] = await Promise.all([
    wait(300).then(() => "first"),
    wait(200).then(() => "second"),
  ]);
  console.timeEnd("both");
  console.log(a, b);
  console.table([{ name: "Ada", age: 36 }, { name: "Linus", age: 28 }]);
}

main();
`,
    },
  },
  {
    id: "ts-basics",
    label: "TypeScript generics",
    group: "JavaScript",
    state: {
      mode: "typescript",
      code: `type Result<T> = { ok: true; value: T } | { ok: false; error: string };

function parseAge(input: string): Result<number> {
  const n = Number(input);
  return Number.isInteger(n) && n >= 0
    ? { ok: true, value: n }
    : { ok: false, error: \`"\${input}" is not an age\` };
}

function groupBy<T, K extends PropertyKey>(items: T[], key: (item: T) => K) {
  return items.reduce((acc, item) => {
    (acc[key(item)] ||= []).push(item);
    return acc;
  }, {} as Record<K, T[]>);
}

for (const s of ["42", "-3", "abc"]) {
  const r = parseAge(s);
  console.log(r.ok ? \`age = \${r.value}\` : \`error: \${r.error}\`);
}

console.log(groupBy(["apple", "avocado", "banana"], (w) => w[0]));
`,
    },
  },
  {
    id: "react-counter",
    label: "Counter (useState)",
    group: "React",
    state: {
      mode: "react",
      code: `import { useState } from "react";

export default function App() {
  const [count, setCount] = useState(0);
  return (
    <div className="card">
      <h1>Count: {count}</h1>
      <div className="row">
        <button onClick={() => setCount((c) => c - 1)}>−</button>
        <button onClick={() => setCount((c) => c + 1)}>+</button>
      </div>
      <p>Open the console: every click logs the new value.</p>
      {console.log("rendered with", count) ?? null}
    </div>
  );
}
`,
      css: BASE_CSS + `.card { text-align: center; }
.row { display: flex; gap: 8px; justify-content: center; }
`,
    },
  },
  {
    id: "react-hooks",
    label: "Hooks tour (effect, ref, memo)",
    group: "React",
    state: {
      mode: "react",
      code: `import { useEffect, useMemo, useRef, useState } from "react";

function useDebounced(value, ms = 400) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id); // cleanup runs before the next effect
  }, [value, ms]);
  return v;
}

const WORDS = ["apple", "apricot", "banana", "blueberry", "cherry", "grape", "mango", "melon", "peach", "pear"];

export default function App() {
  const [query, setQuery] = useState("");
  const debounced = useDebounced(query);
  const inputRef = useRef(null);


  const results = useMemo(() => {
    console.log("filtering for", JSON.stringify(debounced));
    return WORDS.filter((w) => w.includes(debounced.toLowerCase()));
  }, [debounced]);

  return (
    <div>
      <input ref={inputRef} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search fruit…" />{" "}
      <button onClick={() => inputRef.current.focus()}>Focus (useRef)</button>
      <ul>{results.map((w) => <li key={w}>{w}</li>)}</ul>
    </div>
  );
}
`,
      css: BASE_CSS + `input { font: inherit; padding: 8px 12px; border-radius: 10px; border: 1px solid #8886; width: 100%; max-width: 320px; }
`,
    },
  },
  {
    id: "react-ts",
    label: "Typed props (TSX)",
    group: "React",
    state: {
      mode: "react",
      ts: true,
      code: `import { useState, type ReactNode } from "react";

interface Tab {
  id: string;
  label: string;
  content: ReactNode;
}

function Tabs({ tabs, initial }: { tabs: Tab[]; initial?: string }) {
  const [active, setActive] = useState(initial ?? tabs[0].id);
  return (
    <div>
      <div role="tablist" className="tabs">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={t.id === active} onClick={() => setActive(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel">{tabs.find((t) => t.id === active)?.content}</div>
    </div>
  );
}

export default function App() {
  return (
    <Tabs
      tabs={[
        { id: "a", label: "Overview", content: <p>Types catch mistakes before you run.</p> },
        { id: "b", label: "Details", content: <p>Try passing a tab without a label.</p> },
      ]}
    />
  );
}
`,
      css: BASE_CSS + `.tabs { display: flex; gap: 6px; margin-bottom: 12px; }
.tabs [aria-selected="false"] { background: transparent; color: inherit; }
`,
    },
  },
  {
    id: "redux-toolkit",
    label: "Redux Toolkit + react-redux",
    group: "State",
    state: {
      mode: "react",
      code: `import { configureStore, createSlice } from "@reduxjs/toolkit";
import { Provider, useDispatch, useSelector } from "react-redux";

// 1. A slice = state + reducers + generated actions
const todos = createSlice({
  name: "todos",
  initialState: [{ id: 1, text: "Learn Redux flow", done: false }],
  reducers: {
    added(state, action) {
      state.push({ id: Date.now(), text: action.payload, done: false }); // Immer makes this safe
    },
    toggled(state, action) {
      const t = state.find((t) => t.id === action.payload);
      if (t) t.done = !t.done;
    },
  },
});

// 2. The store, with a tiny logging middleware so you can watch the flow
const logger = (api) => (next) => (action) => {
  console.log("dispatch →", action.type, action.payload ?? "");
  const result = next(action);
  console.log("new state →", api.getState().todos.length, "todos");
  return result;
};

const store = configureStore({
  reducer: { todos: todos.reducer },
  middleware: (gdm) => gdm().concat(logger),
});

function TodoApp() {
  const items = useSelector((s) => s.todos);
  const dispatch = useDispatch();
  return (
    <div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const input = e.currentTarget.elements.text;
          if (input.value.trim()) dispatch(todos.actions.added(input.value.trim()));
          input.value = "";
        }}
      >
        <input name="text" placeholder="Add a todo" /> <button>Add</button>
      </form>
      <ul>
        {items.map((t) => (
          <li key={t.id} onClick={() => dispatch(todos.actions.toggled(t.id))} className={t.done ? "done" : ""}>
            {t.text}
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function App() {
  return (
    <Provider store={store}>
      <TodoApp />
    </Provider>
  );
}
`,
      css: BASE_CSS + `input { font: inherit; padding: 8px 12px; border-radius: 10px; border: 1px solid #8886; }
li { cursor: pointer; padding: 4px 0; }
.done { text-decoration: line-through; opacity: .5; }
`,
    },
  },
  {
    id: "rtk-query",
    label: "RTK Query (data fetching)",
    group: "State",
    state: {
      mode: "react",
      code: `import { configureStore } from "@reduxjs/toolkit";
import { createApi, fakeBaseQuery } from "@reduxjs/toolkit/query/react";
import { Provider } from "react-redux";
import { useState } from "react";

// A fake server so the example works offline
const db = { users: ["Ada", "Grace", "Linus"] };
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

const api = createApi({
  reducerPath: "api",
  baseQuery: fakeBaseQuery(),
  tagTypes: ["User"],
  endpoints: (b) => ({
    getUsers: b.query({
      queryFn: async () => {
        console.log("fetching users…");
        await delay(600);
        return { data: [...db.users] };
      },
      providesTags: ["User"],
    }),
    addUser: b.mutation({
      queryFn: async (name) => {
        await delay(300);
        db.users.push(name);
        return { data: name };
      },
      invalidatesTags: ["User"], // refetches getUsers automatically
    }),
  }),
});

const store = configureStore({
  reducer: { [api.reducerPath]: api.reducer },
  middleware: (gdm) => gdm().concat(api.middleware),
});

function Users() {
  const { data, isLoading, isFetching } = api.useGetUsersQuery();
  const [addUser, { isLoading: saving }] = api.useAddUserMutation();
  const [name, setName] = useState("");
  if (isLoading) return <p>Loading…</p>;
  return (
    <div>
      <ul style={{ opacity: isFetching ? 0.5 : 1 }}>{data.map((u) => <li key={u}>{u}</li>)}</ul>
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New user" />{" "}
      <button disabled={!name || saving} onClick={() => addUser(name).then(() => setName(""))}>
        {saving ? "Saving…" : "Add"}
      </button>
    </div>
  );
}

export default function App() {
  return (
    <Provider store={store}>
      <Users />
    </Provider>
  );
}
`,
      css: BASE_CSS + `input { font: inherit; padding: 8px 12px; border-radius: 10px; border: 1px solid #8886; }
`,
    },
  },
  {
    id: "zustand",
    label: "Zustand store",
    group: "State",
    state: {
      mode: "react",
      code: `import { create } from "zustand";

const useCart = create((set, get) => ({
  items: [],
  add: (name) => set((s) => ({ items: [...s.items, name] })),
  clear: () => set({ items: [] }),
  count: () => get().items.length,
}));

function AddButtons() {
  const add = useCart((s) => s.add); // subscribes only to "add"
  console.log("AddButtons rendered");
  return ["🍎", "🍌", "🍇"].map((f) => <button key={f} onClick={() => add(f)}>{f}</button>);
}

function Cart() {
  const items = useCart((s) => s.items);
  const clear = useCart((s) => s.clear);
  return (
    <p>
      Cart: {items.join(" ") || "empty"} <button onClick={clear}>Clear</button>
    </p>
  );
}

export default function App() {
  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div style={{ display: "flex", gap: 8 }}><AddButtons /></div>
      <Cart />
    </div>
  );
}
`,
      css: BASE_CSS,
    },
  },
  {
    id: "react-router",
    label: "React Router",
    group: "State",
    state: {
      mode: "react",
      code: `import { MemoryRouter, Routes, Route, Link, useParams, NavLink } from "react-router";

const posts = { 1: "Hello routing", 2: "Nested routes", 3: "Loaders and actions" };

function Post() {
  const { id } = useParams();
  return <h2>{posts[id] ?? "Not found"}</h2>;
}

export default function App() {
  return (
    <MemoryRouter>
      <nav style={{ display: "flex", gap: 12 }}>
        <NavLink to="/">Home</NavLink>
        {Object.keys(posts).map((id) => (
          <NavLink key={id} to={\`/posts/\${id}\`}>Post {id}</NavLink>
        ))}
      </nav>
      <Routes>
        <Route path="/" element={<p>Pick a post. <Link to="/posts/2">Or jump to #2</Link></p>} />
        <Route path="/posts/:id" element={<Post />} />
      </Routes>
    </MemoryRouter>
  );
}
`,
      css: BASE_CSS + `a { color: #7aa30a; }
a.active { font-weight: 700; text-decoration: none; }
`,
    },
  },
  {
    id: "tanstack-query",
    label: "TanStack Query",
    group: "State",
    state: {
      mode: "react",
      code: `import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { useState } from "react";

const client = new QueryClient();
const fakeFetch = (page) =>
  new Promise((r) => setTimeout(() => r(Array.from({ length: 3 }, (_, i) => \`Item \${page * 3 + i + 1}\`)), 500));

function List() {
  const [page, setPage] = useState(0);
  const { data, isPending, isFetching } = useQuery({
    queryKey: ["items", page],
    queryFn: () => fakeFetch(page),
    staleTime: 10_000, // go back a page: served from cache instantly
  });
  return (
    <div>
      {isPending ? <p>Loading…</p> : <ul>{data.map((d) => <li key={d}>{d}</li>)}</ul>}
      <button disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Prev</button>{" "}
      <button onClick={() => setPage((p) => p + 1)}>Next</button> {isFetching && "⏳"}
    </div>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={client}>
      <List />
    </QueryClientProvider>
  );
}
`,
      css: BASE_CSS,
    },
  },
  {
    id: "web-page",
    label: "HTML + CSS + JS page",
    group: "Web",
    state: {
      mode: "web",
      html: `<main>
  <h1>Event delegation</h1>
  <ul id="list">
    <li>Click me</li>
    <li>Or me</li>
  </ul>
  <button id="add">Add item</button>
</main>
`,
      css: BASE_CSS + `li { cursor: pointer; padding: 6px 0; }
li.picked { color: #7aa30a; font-weight: 700; }
`,
      code: `const list = document.querySelector("#list");

// One listener on the parent handles every <li>, even new ones
list.addEventListener("click", (e) => {
  const li = e.target.closest("li");
  if (!li) return;
  li.classList.toggle("picked");
  console.log("clicked:", li.textContent);
});

document.querySelector("#add").addEventListener("click", () => {
  const li = document.createElement("li");
  li.textContent = "Item " + (list.children.length + 1);
  list.append(li);
});
`,
    },
  },
  {
    id: "sql-explore",
    label: "Explore the sample shop database",
    group: "SQL",
    state: {
      mode: "sql",
      code: `-- Every run starts from a fresh copy of the sample "shop" database.
-- Tables: customers, categories, products, orders, order_items, reviews, employees

-- 1. How many rows does each table have?
SELECT 'customers' AS table_name, count(*) AS rows FROM customers
UNION ALL SELECT 'categories',  count(*) FROM categories
UNION ALL SELECT 'products',    count(*) FROM products
UNION ALL SELECT 'orders',      count(*) FROM orders
UNION ALL SELECT 'order_items', count(*) FROM order_items
UNION ALL SELECT 'reviews',     count(*) FROM reviews
UNION ALL SELECT 'employees',   count(*) FROM employees;

-- 2. Look at a few rows
SELECT id, name, city, country FROM customers ORDER BY id LIMIT 5;

-- 3. The five most expensive products
SELECT name, price, stock
FROM products
ORDER BY price DESC
LIMIT 5;
`,
    },
  },
  {
    id: "sql-joins",
    label: "Joins and grouping: revenue per customer",
    group: "SQL",
    state: {
      mode: "sql",
      code: `-- Revenue per customer from orders that were not cancelled
SELECT c.name,
       count(DISTINCT o.id)                    AS orders,
       sum(oi.quantity * oi.unit_price)        AS revenue
FROM customers c
JOIN orders o       ON o.customer_id = c.id AND o.status <> 'cancelled'
JOIN order_items oi ON oi.order_id = o.id
GROUP BY c.name
ORDER BY revenue DESC;

-- Customers who never ordered (anti-join)
SELECT c.name
FROM customers c
LEFT JOIN orders o ON o.customer_id = c.id
WHERE o.id IS NULL;
`,
    },
  },
  {
    id: "sql-windows",
    label: "Window functions: rank and running total",
    group: "SQL",
    state: {
      mode: "sql",
      code: `-- Rank employees by salary inside each department
SELECT department, name, salary,
       rank()       OVER (PARTITION BY department ORDER BY salary DESC) AS rank,
       dense_rank() OVER (PARTITION BY department ORDER BY salary DESC) AS dense_rank
FROM employees
ORDER BY department, salary DESC;

-- Monthly revenue with a running total
WITH monthly AS (
  SELECT date_trunc('month', o.ordered_at)::date AS month,
         sum(oi.quantity * oi.unit_price)        AS revenue
  FROM orders o
  JOIN order_items oi ON oi.order_id = o.id
  WHERE o.status <> 'cancelled'
  GROUP BY 1
)
SELECT month, revenue,
       sum(revenue) OVER (ORDER BY month) AS running_total
FROM monthly
ORDER BY month;
`,
    },
  },
  {
    id: "sql-recursive",
    label: "Recursive CTE: the org chart",
    group: "SQL",
    state: {
      mode: "sql",
      code: `-- Walk the employees tree from the CEO down
WITH RECURSIVE org AS (
  SELECT id, name, title, manager_id, 1 AS depth, name::text AS path
  FROM employees
  WHERE manager_id IS NULL
  UNION ALL
  SELECT e.id, e.name, e.title, e.manager_id, org.depth + 1, org.path || ' > ' || e.name
  FROM employees e
  JOIN org ON e.manager_id = org.id
)
SELECT repeat('    ', depth - 1) || name AS employee, title
FROM org
ORDER BY path;
`,
    },
  },
  {
    id: "sql-index",
    label: "EXPLAIN: what an index changes",
    group: "SQL",
    state: {
      mode: "sql",
      code: `-- db: empty
-- Build a table with 100,000 rows, then compare plans before and after an index.
CREATE TABLE events (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    integer NOT NULL,
  kind       text NOT NULL,
  created_at timestamptz NOT NULL
);

INSERT INTO events (user_id, kind, created_at)
SELECT (random() * 5000)::int,
       (ARRAY['view', 'click', 'buy'])[1 + (random() * 2)::int],
       timestamptz '2025-01-01' + (g || ' minutes')::interval
FROM generate_series(1, 100000) AS g;
ANALYZE events;

EXPLAIN ANALYZE SELECT count(*) FROM events WHERE user_id = 42;

CREATE INDEX events_user_id_idx ON events (user_id);

EXPLAIN ANALYZE SELECT count(*) FROM events WHERE user_id = 42;
`,
    },
  },
  {
    id: "sql-empty",
    label: "Empty database: design your own tables",
    group: "SQL",
    state: {
      mode: "sql",
      code: `-- db: empty
-- This run starts with an empty database. Create tables, add data, query it.
CREATE TABLE authors (
  id   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE
);

CREATE TABLE books (
  id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title     text NOT NULL,
  author_id integer NOT NULL REFERENCES authors (id),
  published date
);

INSERT INTO authors (name) VALUES ('Ada'), ('Linus');
INSERT INTO books (title, author_id, published) VALUES
  ('Engines of Thought', 1, '2024-03-01'),
  ('Kernel Notes', 2, '2023-11-15'),
  ('More Engines', 1, NULL);

SELECT a.name, count(b.id) AS books
FROM authors a
LEFT JOIN books b ON b.author_id = a.id
GROUP BY a.name
ORDER BY a.name;
`,
    },
  },
];

export const DEFAULT_TEMPLATE = TEMPLATES[0];
