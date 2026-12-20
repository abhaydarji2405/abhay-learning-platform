# Mini Project: Task Manager

:::goals
- Plan a real app with the Thinking in React process
- Build it step by step: add, toggle, delete, filter, edit inline, clear completed
- Keep state minimal and derive counts and filtered lists
- Update arrays immutably and pass callbacks down the tree
- Persist tasks to `localStorage` with a lazy initialiser and a small effect
- Style it with CSS Modules and `clsx`, with accessible markup
- Read a complete, working final code listing and extend it on your own
:::

## What We Are Building

:::eli10 Your own to-do notebook
We are building a digital notebook for your to-do list. You can write a new task, tick
it off when done, fix a spelling mistake, throw away a task, and choose to see only the
unfinished ones. When you close the notebook and open it again tomorrow, your tasks are
still there.
:::

```text
┌──────────────────────────────────────────────┐
│  Tasks                                       │
│  [ What needs to be done?          ] [Add]   │
│  ─────────────────────────────────────────── │
│  [x] Learn JSX                       [Delete]│
│  [ ] Learn state  (double-click to edit)     │
│  [ ] Build the task app              [Delete]│
│  ─────────────────────────────────────────── │
│  2 tasks left   [All] [Active] [Done]        │
│                           [Clear completed]  │
└──────────────────────────────────────────────┘
```

Features:

1. Add a task (ignore empty input).
2. Toggle a task done / not done.
3. Delete a task.
4. Filter: All, Active, Done.
5. Edit a task inline (double-click, Enter saves, Escape cancels).
6. Show counts ("2 tasks left") and "Clear completed."
7. Save tasks to `localStorage` so they survive a reload.

Start a fresh project:

```bash
npm create vite@latest task-manager -- --template react
cd task-manager
npm install
npm install clsx
npm run dev
```

## Step 1: Plan with Thinking in React

:::eli10 Draw before you build
Before building, we draw boxes around the parts of the picture and give each box a
name. Then we decide what the app must *remember* (state) and what it can *work out*
(derived values).
:::

### Component hierarchy

```mermaid
flowchart TD
  A["App: tasks, filter"] --> B["TaskForm"]
  A --> C["TaskList"]
  C --> D["TaskItem: isEditing, draft"]
  A --> E["TaskFooter"]
  E --> F["FilterBar"]
```

| Component    | Responsibility                                       | Concepts used           |
|--------------|------------------------------------------------------|-------------------------|
| `App`        | Owns tasks and filter; defines all task operations   | State, lifting state up |
| `TaskForm`   | Controlled input to create a task                    | Forms, events           |
| `TaskList`   | Renders visible tasks or an empty message            | Lists, keys, conditions |
| `TaskItem`   | Shows one task; toggles, deletes, edits inline       | Callbacks, local state  |
| `TaskFooter` | Shows counts, filter buttons, clear completed        | Derived values          |
| `FilterBar`  | Three buttons to choose a filter                     | Controlled component    |

### Minimal state

| Data                          | State?  | Why                                          |
|-------------------------------|---------|----------------------------------------------|
| The list of tasks             | **Yes** | Changes over time, cannot be computed        |
| Current filter                | **Yes** | Changes with user clicks                     |
| Text in the "new task" input  | **Yes** | Local to `TaskForm`                          |
| Is a task being edited + draft| **Yes** | Local UI state, lives in `TaskItem`          |
| Visible (filtered) tasks      | No      | `tasks` + `filter`                           |
| Count of active tasks         | No      | `tasks.filter(t => !t.done).length`          |
| "Has completed tasks?"        | No      | `tasks.some(t => t.done)`                    |

The task shape:

```js
{ id: "6f1c…", text: "Learn JSX", done: false, createdAt: 1734500000000 }
```

## Step 2: A Static Version

Build the UI with hardcoded data and props only. No state yet.

```jsx
// src/App.jsx (static version)
const SAMPLE = [
  { id: "1", text: "Learn JSX", done: true },
  { id: "2", text: "Learn state", done: false },
];

function TaskItem({ task }) {
  return (
    <li>
      <input type="checkbox" checked={task.done} readOnly />
      <span>{task.text}</span>
      <button>Delete</button>
    </li>
  );
}

function TaskList({ tasks }) {
  return (
    <ul>
      {tasks.map((task) => (
        <TaskItem key={task.id} task={task} />
      ))}
    </ul>
  );
}

export default function App() {
  return (
    <main>
      <h1>Tasks</h1>
      <form>
        <input placeholder="What needs to be done?" />
        <button>Add</button>
      </form>
      <TaskList tasks={SAMPLE} />
      <footer>1 task left</footer>
    </main>
  );
}
```

Concepts: components, props, lists with **stable keys** (Chapters 4 and 6). The
checkbox uses `readOnly` for now to avoid the "value without onChange" warning.

## Step 3: Add Tasks

The task list becomes **state** in `App` (the closest common parent of the form and
the list). The form owns its own input text (local state) and reports new tasks up via
a callback.

```jsx
// src/components/TaskForm.jsx
import { useState } from "react";

export function TaskForm({ onAdd }) {
  const [text, setText] = useState("");

  function handleSubmit(e) {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;   // ignore empty tasks
    onAdd(trimmed);         // inverse data flow
    setText("");            // clear the controlled input
  }

  return (
    <form onSubmit={handleSubmit}>
      <label htmlFor="new-task" className="visually-hidden">New task</label>
      <input
        id="new-task"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="What needs to be done?"
        autoComplete="off"
      />
      <button type="submit" disabled={!text.trim()}>Add</button>
    </form>
  );
}
```

```jsx
// in App.jsx
const [tasks, setTasks] = useState([]);

function addTask(text) {
  const task = { id: crypto.randomUUID(), text, done: false, createdAt: Date.now() };
  setTasks((prev) => [task, ...prev]); // new array, newest first
}

// <TaskForm onAdd={addTask} />
```

Concepts: **controlled input** (Chapter 7), **`onSubmit` + `preventDefault`**,
**updater function** and **immutable add** (Chapter 5), **ID created once when the item
is created**, never during render (Chapter 6).

:::tip Why the ID is created in the event handler
`crypto.randomUUID()` and `Date.now()` are impure (different every call). Calling them
in an event handler is fine: handlers are allowed side effects. Calling them during
render would give a new ID on every render and break keys.
:::

## Step 4: Toggle and Delete

Each operation is a small function in `App` that returns a new array. `TaskItem` gets
callbacks.

```jsx
// in App.jsx
function toggleTask(id) {
  setTasks((prev) =>
    prev.map((t) => (t.id === id ? { ...t, done: !t.done } : t)),
  );
}

function deleteTask(id) {
  setTasks((prev) => prev.filter((t) => t.id !== id));
}
```

```jsx
// src/components/TaskItem.jsx (first version)
export function TaskItem({ task, onToggle, onDelete }) {
  return (
    <li>
      <input
        type="checkbox"
        checked={task.done}
        onChange={() => onToggle(task.id)}
        aria-label={`Mark "${task.text}" as ${task.done ? "not done" : "done"}`}
      />
      <span>{task.text}</span>
      <button onClick={() => onDelete(task.id)} aria-label={`Delete "${task.text}"`}>
        Delete
      </button>
    </li>
  );
}
```

Concepts: **immutable update with `map` and spread**, **immutable remove with
`filter`**, **passing arguments to handlers** with an arrow function, **events flow up**
(Chapters 4 and 5).

:::warning A tempting mistake
```jsx
function toggleTask(id) {
  const task = tasks.find((t) => t.id === id);
  task.done = !task.done;          // ❌ mutates state
  setTasks([...tasks]);            // new array, but same mutated object
}
```
It seems to work, but you mutated the previous state's object. Any memoised child or
"undo" feature that kept the old array now sees the changed object. Always create a new
object for the item you change.
:::

## Step 5: Filter the List

The filter is state; the visible list is **derived**.

```jsx
// src/filters.js
export const FILTERS = {
  all: () => true,
  active: (task) => !task.done,
  done: (task) => task.done,
};

export const FILTER_LABELS = { all: "All", active: "Active", done: "Done" };
```

```jsx
// in App.jsx
const [filter, setFilter] = useState("all");
const visibleTasks = tasks.filter(FILTERS[filter]); // derived, never stored
```

```jsx
// src/components/FilterBar.jsx
import clsx from "clsx";
import { FILTER_LABELS } from "../filters.js";
import styles from "../App.module.css";

export function FilterBar({ value, onChange }) {
  return (
    <div role="group" aria-label="Filter tasks" className={styles.filters}>
      {Object.entries(FILTER_LABELS).map(([key, label]) => (
        <button
          key={key}
          type="button"
          aria-pressed={value === key}
          className={clsx(styles.filterButton, value === key && styles.selected)}
          onClick={() => onChange(key)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
```

Concepts: **derived values** (Chapter 8), **controlled component** (`value` +
`onChange`, Chapter 8), **lookup objects instead of `if` chains** (Chapter 6),
**`clsx`** and **CSS Modules** (Chapter 9), **`aria-pressed`** for toggle buttons.

## Step 6: Derived Counts and Clear Completed

```jsx
// in App.jsx
const activeCount = tasks.filter((t) => !t.done).length;
const completedCount = tasks.length - activeCount;

function clearCompleted() {
  setTasks((prev) => prev.filter((t) => !t.done));
}
```

```jsx
// src/components/TaskFooter.jsx
import { FilterBar } from "./FilterBar.jsx";
import styles from "../App.module.css";

export function TaskFooter({
  activeCount,
  completedCount,
  filter,
  onFilterChange,
  onClearCompleted,
}) {
  return (
    <footer className={styles.footer}>
      <span aria-live="polite">
        {activeCount} {activeCount === 1 ? "task" : "tasks"} left
      </span>
      <FilterBar value={filter} onChange={onFilterChange} />
      {completedCount > 0 && (
        <button type="button" onClick={onClearCompleted}>
          Clear completed ({completedCount})
        </button>
      )}
    </footer>
  );
}
```

Concepts: **derived counts**, **pluralisation with a ternary**, **conditional rendering
with a real boolean** (`completedCount > 0`, avoiding the `0 &&` bug from Chapter 6),
**`aria-live`** so screen readers announce changes.

## Step 7: Edit Inline

:::eli10 A sticky note over the task
When you double-click a task, we place a sticky note (an input box) right on top of it,
with the old text already written. Press Enter to keep the new text, or Escape to peel
the sticky note off and keep the old text.
:::

Whether a task is being edited is **local UI state**: no other component cares. So it
lives in `TaskItem`, not in `App`.

```jsx
// src/components/TaskItem.jsx (final)
import { useState } from "react";
import clsx from "clsx";
import styles from "../App.module.css";

export function TaskItem({ task, onToggle, onDelete, onEdit }) {
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(task.text);

  function startEditing() {
    setDraft(task.text); // start from the latest text
    setIsEditing(true);
  }

  function commit() {
    const trimmed = draft.trim();
    if (!trimmed) onDelete(task.id);              // empty text deletes the task
    else if (trimmed !== task.text) onEdit(task.id, trimmed);
    setIsEditing(false);
  }

  function handleKeyDown(e) {
    if (e.key === "Enter") commit();
    if (e.key === "Escape") {
      setDraft(task.text);
      setIsEditing(false);
    }
  }

  return (
    <li className={clsx(styles.item, task.done && styles.done)}>
      <input
        type="checkbox"
        checked={task.done}
        onChange={() => onToggle(task.id)}
        aria-label={`Mark "${task.text}" as ${task.done ? "not done" : "done"}`}
      />
      {isEditing ? (
        <input
          className={styles.editInput}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          onBlur={commit}
          autoFocus
          aria-label="Edit task"
        />
      ) : (
        <span
          className={styles.text}
          onDoubleClick={startEditing}
          title="Double-click to edit"
        >
          {task.text}
        </span>
      )}
      {!isEditing && (
        <>
          <button type="button" onClick={startEditing}
                  aria-label={`Edit "${task.text}"`}>
            Edit
          </button>
          <button type="button" onClick={() => onDelete(task.id)}
                  aria-label={`Delete "${task.text}"`}>
            Delete
          </button>
        </>
      )}
    </li>
  );
}
```

```jsx
// in App.jsx
function editTask(id, text) {
  setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, text } : t)));
}
```

Concepts: **local state vs lifted state** (Chapter 8), **conditional rendering with a
ternary**, **keyboard events** (`onKeyDown`, `e.key`), **`onBlur`**, **fragments**,
and a visible **Edit button** so the feature works without a mouse.

:::concept Why keys matter here
Each `TaskItem` has its own `isEditing` and `draft` state. Because the list uses
`key={task.id}`, that state stays attached to the right task when tasks are added to
the top, deleted or filtered. With `key={index}`, adding a task while editing would move
the edit box onto a different task (Chapter 6's bug, live in your app).
:::

:::note autoFocus
`autoFocus` focuses the edit input when it mounts. React handles it in the commit phase.
For more control (for example, selecting the text), use a ref and an effect; Volume 2
covers `useRef` and focus management.
:::

## Step 8: Persist to localStorage

Two parts: **read once** when the app starts, and **write** whenever `tasks` changes.

```jsx
// src/storage.js
const KEY = "task-manager:v1";

export function loadTasks() {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return []; // corrupted JSON or storage disabled
  }
}

export function saveTasks(tasks) {
  try {
    localStorage.setItem(KEY, JSON.stringify(tasks));
  } catch {
    // Storage full or blocked (private mode): ignore, app still works in memory
  }
}
```

```jsx
// in App.jsx
import { useEffect, useState } from "react";
import { loadTasks, saveTasks } from "./storage.js";

const [tasks, setTasks] = useState(loadTasks); // lazy initialiser: runs once

useEffect(() => {
  saveTasks(tasks);
}, [tasks]); // after every render where tasks changed
```

- **Lazy initialiser**: `useState(loadTasks)` passes the function, so reading and
  parsing storage happens only on the first render (Chapter 5).
- **Effect**: writing to `localStorage` is a side effect, so it does not belong in
  render. `useEffect` runs it *after* React commits, and only when `tasks` changed.
  This is the first real effect in this book; Volume 2 explains effects fully.

:::warning Why not save inside each handler?
You could call `saveTasks` in `addTask`, `toggleTask`, etc. But you would need the
*next* tasks array inside each handler and must remember to do it in every new handler.
Synchronising "React state → external system" is exactly what effects are for. The
versioned key (`:v1`) lets you migrate the data shape later.
:::

:::tip Syncing across tabs
If the user has the app open in two tabs, they can overwrite each other. Listening to
the `storage` event (fired in *other* tabs when storage changes) fixes this. Volume 2
builds a `useLocalStorage` hook with `useSyncExternalStore` that handles it.
:::

## Step 9: Styling

```css
/* src/App.module.css */
.app {
  max-width: 560px;
  margin: 3rem auto;
  padding: 1.5rem;
  border-radius: 16px;
  background: var(--card, #fff);
  box-shadow: 0 10px 30px rgb(0 0 0 / 0.08);
  font-family: system-ui, sans-serif;
}
.form { display: flex; gap: 0.5rem; margin-bottom: 1rem; }
.form input { flex: 1; padding: 0.6rem 0.8rem; font-size: 1rem; }
.list { list-style: none; padding: 0; margin: 0; }
.item {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.6rem 0;
  border-bottom: 1px solid #eee;
}
.text { flex: 1; cursor: text; }
.done .text { text-decoration: line-through; color: #9ca3af; }
.editInput { flex: 1; padding: 0.3rem 0.5rem; font-size: 1rem; }
.footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin-top: 1rem;
  font-size: 0.9rem;
}
.filters { display: flex; gap: 0.25rem; }
.filterButton {
  border: 1px solid transparent;
  background: none;
  padding: 0.2rem 0.6rem;
  border-radius: 6px;
  cursor: pointer;
}
.selected { border-color: #6366f1; color: #4f46e5; }
.empty { color: #6b7280; text-align: center; padding: 1rem 0; }
```

```css
/* src/index.css (global) */
.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
```

## Final Code Listing

Folder structure:

```text
src/
├── components/
│   ├── FilterBar.jsx
│   ├── TaskFooter.jsx
│   ├── TaskForm.jsx
│   ├── TaskItem.jsx
│   └── TaskList.jsx
├── App.jsx
├── App.module.css
├── filters.js
├── index.css
├── main.jsx
└── storage.js
```

`FilterBar.jsx`, `TaskFooter.jsx`, `TaskItem.jsx` (final), `filters.js`, `storage.js`
and the CSS are exactly as shown in the steps above. Here are the remaining files.

```jsx
// src/main.jsx
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App.jsx";

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
```

```jsx
// src/components/TaskForm.jsx
import { useState } from "react";
import styles from "../App.module.css";

export function TaskForm({ onAdd }) {
  const [text, setText] = useState("");

  function handleSubmit(e) {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;
    onAdd(trimmed);
    setText("");
  }

  return (
    <form onSubmit={handleSubmit} className={styles.form}>
      <label htmlFor="new-task" className="visually-hidden">New task</label>
      <input
        id="new-task"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="What needs to be done?"
        autoComplete="off"
      />
      <button type="submit" disabled={!text.trim()}>Add</button>
    </form>
  );
}
```

```jsx
// src/components/TaskList.jsx
import { TaskItem } from "./TaskItem.jsx";
import styles from "../App.module.css";

const EMPTY_MESSAGES = {
  all: "No tasks yet. Add your first one above!",
  active: "Nothing left to do. Nice work!",
  done: "No completed tasks yet.",
};

export function TaskList({ tasks, filter, onToggle, onDelete, onEdit }) {
  if (tasks.length === 0) {
    return <p className={styles.empty}>{EMPTY_MESSAGES[filter]}</p>;
  }

  return (
    <ul className={styles.list}>
      {tasks.map((task) => (
        <TaskItem
          key={task.id}
          task={task}
          onToggle={onToggle}
          onDelete={onDelete}
          onEdit={onEdit}
        />
      ))}
    </ul>
  );
}
```

```jsx
// src/App.jsx
import { useEffect, useState } from "react";
import { TaskForm } from "./components/TaskForm.jsx";
import { TaskList } from "./components/TaskList.jsx";
import { TaskFooter } from "./components/TaskFooter.jsx";
import { FILTERS } from "./filters.js";
import { loadTasks, saveTasks } from "./storage.js";
import styles from "./App.module.css";

export default function App() {
  // ── State: only what cannot be computed ─────────────────────────
  const [tasks, setTasks] = useState(loadTasks);
  const [filter, setFilter] = useState("all");

  // ── Sync with localStorage (side effect after commit) ───────────
  useEffect(() => {
    saveTasks(tasks);
  }, [tasks]);

  // ── Derived values: computed on every render ────────────────────
  const visibleTasks = tasks.filter(FILTERS[filter]);
  const activeCount = tasks.filter((t) => !t.done).length;
  const completedCount = tasks.length - activeCount;

  // ── Operations: each returns a new array ────────────────────────
  function addTask(text) {
    const task = {
      id: crypto.randomUUID(),
      text,
      done: false,
      createdAt: Date.now(),
    };
    setTasks((prev) => [task, ...prev]);
  }

  function toggleTask(id) {
    setTasks((prev) =>
      prev.map((t) => (t.id === id ? { ...t, done: !t.done } : t)),
    );
  }

  function editTask(id, text) {
    setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, text } : t)));
  }

  function deleteTask(id) {
    setTasks((prev) => prev.filter((t) => t.id !== id));
  }

  function clearCompleted() {
    setTasks((prev) => prev.filter((t) => !t.done));
  }

  return (
    <main className={styles.app}>
      <h1>Tasks</h1>
      <TaskForm onAdd={addTask} />
      <TaskList
        tasks={visibleTasks}
        filter={filter}
        onToggle={toggleTask}
        onDelete={deleteTask}
        onEdit={editTask}
      />
      {tasks.length > 0 && (
        <TaskFooter
          activeCount={activeCount}
          completedCount={completedCount}
          filter={filter}
          onFilterChange={setFilter}
          onClearCompleted={clearCompleted}
        />
      )}
    </main>
  );
}
```

### Concept map

| Feature                   | Concept                                   | Chapter |
|---------------------------|-------------------------------------------|---------|
| Component tree            | Components, props, composition            | 4       |
| New task input            | Controlled input, submit handling         | 7       |
| Add / toggle / delete     | Immutable array updates, updater functions| 5       |
| Callbacks from items      | One-way data flow, lifting state up       | 4, 8    |
| Filter + counts           | Derived values, minimal state             | 8       |
| Empty messages, footer    | Conditional rendering, the `0 &&` trap    | 6       |
| Stable list identity      | Keys from IDs                             | 6       |
| Inline edit               | Local UI state, keyboard events           | 5, 8    |
| Styling                   | CSS Modules, `clsx`, accessibility        | 9       |
| Persistence               | Lazy initial state, first effect          | 5, Vol 2|
| Double render in dev      | StrictMode, purity                        | 2, 10   |

:::tip Check your purity with StrictMode
Open the console and watch: thanks to `StrictMode`, each component renders twice in
development, yet nothing duplicates. No task is added twice, no ID changes. That is
proof that rendering is pure and that side effects live only in handlers and the
effect.
:::

## Extension Ideas

Ranked from easy to advanced. Each one practises concepts from this volume or prepares
you for the next.

1. **Task count in the tab title**: set `document.title` to something like
   "(2) Tasks" in an effect that depends on `activeCount`.
2. **"Toggle all" checkbox**: mark everything done or not done in one click.
3. **Priorities and due dates**: add fields to the task shape, show overdue tasks in
   red, sort by due date (derived, with `toSorted`).
4. **Filter in the URL**: use React Router's `useSearchParams` so `?filter=active` is
   shareable (Chapter 12).
5. **Move up / move down**: reorder with immutable swaps (Chapter 5).
6. **Undo delete**: keep the last deleted task and show an "Undo" toast for 5 seconds.
7. **Refactor to `useReducer`**: move all operations into a reducer (Volume 2), then to
   a Redux Toolkit slice (Volume 4).
8. **Sync to a backend**: replace `localStorage` with an API and TanStack Query, with
   optimistic updates (Volumes 2 and 3).
9. **Tests**: write React Testing Library tests for adding, toggling and filtering
   (Volume 3).

## Practice

:::question Q1. Why does `App` own `tasks`, but `TaskItem` owns `isEditing`?
**Answer:** `tasks` is needed by several components (form adds, list shows, footer
counts), so it lives in their closest common parent, `App`. `isEditing` and `draft`
matter only to one task's row, so they stay local to `TaskItem`. State should be as
low as possible but as high as necessary.
:::

:::question Q2. Why is `visibleTasks` not stored in state?
**Answer:** It can be computed from `tasks` and `filter`. Storing it would duplicate
data and require keeping it in sync (an effect, an extra render, possible stale UI).
Computing it during render is always correct and cheap.
:::

:::question Q3. Why is `useState(loadTasks)` better than `useState(loadTasks())`?
**Answer:** Passing the function makes it a lazy initialiser: React calls it only on
the first render. `loadTasks()` would read and parse `localStorage` on every render and
then throw the result away.
:::

:::question Q4. What would break if TaskItem used `key={index}`?
**Answer:** Local state (`isEditing`, `draft`) would be tied to positions, not tasks.
Adding a task at the top, deleting one or changing the filter while editing would move
the edit box and draft text to a different task. React would also update every row
instead of inserting one.
:::

:::question Q5. Why is saving to localStorage done in useEffect rather than during render?
**Answer:** Writing to storage is a side effect. Render must be pure because React may
render several times or discard renders (StrictMode, concurrent features). Effects run
after commit and only when their dependencies (`tasks`) change.
:::

:::question Q6. Why does the footer use `tasks.length > 0 &&` instead of `tasks.length &&`?
**Answer:** With an empty list, `tasks.length && ...` evaluates to `0`, and React would
render the text "0" on the page. A real boolean (`> 0`) renders nothing when false.
:::

:::question Q7. Each operation uses `setTasks(prev => ...)`. Is the updater form necessary here?
**Answer:** For single updates per click, `setTasks(tasks.map(...))` would work. The
updater form is still the safer default: it always builds on the latest state, so it
stays correct if several updates are queued in one event, if the function is called
from async code, or if it is later reused in a "toggle all" loop.
:::

:::exercise Toggle all
Add a "Mark all as done" checkbox above the list. It is checked when every task is
done, and clicking it marks all tasks done (or all not done if they already are).
Hide it when there are no tasks.

**Solution**

```jsx
// in App.jsx
const allDone = tasks.length > 0 && activeCount === 0;

function toggleAll() {
  setTasks((prev) => {
    const makeDone = prev.some((t) => !t.done);
    return prev.map((t) => (t.done === makeDone ? t : { ...t, done: makeDone }));
  });
}

// in the JSX, above <TaskList />
{tasks.length > 0 && (
  <label>
    <input type="checkbox" checked={allDone} onChange={toggleAll} />
    Mark all as done
  </label>
)}
```

Why it works: `allDone` is derived. Inside the updater, `makeDone` is computed from the
latest state, and items that already have the right value keep the same object
reference (cheaper for memoised children).
:::

:::exercise Undo delete
After deleting a task, show "Task deleted. Undo" for 5 seconds. Clicking Undo restores
the task at its original position.

**Solution**

```jsx
// in App.jsx
const [lastDeleted, setLastDeleted] = useState(null); // { task, index }

function deleteTask(id) {
  const index = tasks.findIndex((t) => t.id === id);
  if (index === -1) return;
  setLastDeleted({ task: tasks[index], index });
  setTasks((prev) => prev.filter((t) => t.id !== id));
}

function undoDelete() {
  if (!lastDeleted) return;
  const { task, index } = lastDeleted;
  setTasks((prev) => prev.toSpliced(Math.min(index, prev.length), 0, task));
  setLastDeleted(null);
}

useEffect(() => {
  if (!lastDeleted) return;
  const id = setTimeout(() => setLastDeleted(null), 5000);
  return () => clearTimeout(id); // reset the timer if another delete happens
}, [lastDeleted]);

// JSX
{lastDeleted && (
  <div role="status">
    Task deleted. <button onClick={undoDelete}>Undo</button>
  </div>
)}
```

Why it works: the deleted task and its index are stored so it can be reinserted with
the immutable `toSpliced`. The effect starts a timer whenever `lastDeleted` changes and
cleans it up if a new delete (or undo) happens first.
:::

:::exercise Sort by priority
Add a `priority` field (`"high" | "medium" | "low"`, default `"medium"`) chosen with a
select in `TaskForm`. Show high-priority tasks first, then by newest. Do not store the
sorted list.

**Solution**

```jsx
// TaskForm: add a controlled select and pass both values up
const [priority, setPriority] = useState("medium");
// ...in handleSubmit:
onAdd(trimmed, priority);
setPriority("medium");
// ...in JSX:
<select value={priority} onChange={(e) => setPriority(e.target.value)}>
  <option value="high">High</option>
  <option value="medium">Medium</option>
  <option value="low">Low</option>
</select>
```

```jsx
// App.jsx
const RANK = { high: 0, medium: 1, low: 2 };

function addTask(text, priority = "medium") {
  const task = { id: crypto.randomUUID(), text, priority, done: false,
                 createdAt: Date.now() };
  setTasks((prev) => [task, ...prev]);
}

const visibleTasks = tasks
  .filter(FILTERS[filter])
  .toSorted(
    (a, b) =>
      RANK[a.priority ?? "medium"] - RANK[b.priority ?? "medium"] ||
      b.createdAt - a.createdAt,
  );
```

Why it works: the sort is derived during render with the non-mutating `toSorted`. The
`?? "medium"` fallback keeps old tasks (saved before the field existed) working. This
is a small data migration problem; bumping the storage key version is another option.
:::

:::remember
- Plan first: component tree, minimal state, then where each piece of state lives.
- Shared data (`tasks`, `filter`) lives in `App`; UI-only state (`isEditing`) stays local.
- Derive filtered lists and counts during render; never store them.
- Every operation returns a new array with `map`, `filter`, spread or `toSpliced`.
- Create IDs in event handlers, never during render, and use them as keys.
- Use a lazy initialiser to read storage once and an effect to write it after commit.
- Accessible details matter: labels, `aria-pressed`, `aria-live`, keyboard editing.
- StrictMode's double render proves your components are pure.
:::
