# Project: A Typed Task Board

:::goals
- Build a complete React app with TypeScript, from types to screen
- Start from the domain types and let everything follow
- Combine reducer, context, generic components, forms and storage
- Extend the finished app and let the compiler guide you
:::

:::eli10 Build the whole LEGO castle
You have learned walls, towers, doors and bridges. Now you build the castle. The plan comes first; the bricks then almost fall into place.
:::

You will build a small Kanban board with three columns, labels, a filter, an edit form and storage in the browser. Each step compiles on its own. The complete app is at the end.

```mermaid
flowchart LR
  A["Domain types"] --> B["Reducer"]
  B --> C["Storage with validation"]
  C --> D["Context and hooks"]
  D --> E["Components"]
  E --> F["App"]
```

## Step 1: the domain types

Always begin here. Ask which states exist and which must be impossible:

```ts
export const STATUSES = ["todo", "doing", "done"] as const;
export type Status = (typeof STATUSES)[number];

export const LABELS = {
  bug: { title: "Bug", color: "#dc2626" },
  feature: { title: "Feature", color: "#2563eb" },
  docs: { title: "Docs", color: "#16a34a" },
} as const satisfies Record<string, { title: string; color: string }>;
export type Label = keyof typeof LABELS;

declare const taskIdBrand: unique symbol;
export type TaskId = string & { readonly [taskIdBrand]: true };

export type Task = {
  readonly id: TaskId;
  title: string;
  status: Status;
  labels: readonly Label[];
  createdAt: number; // milliseconds: survives JSON, unlike Date
};
export type TaskDraft = Pick<Task, "title" | "labels">;
```

Decisions worth noticing:

- `STATUSES` and `LABELS` are **data**. The types are derived, and the screen can loop over them.
- `TaskId` is branded, so nobody passes a title where an id belongs.
- `createdAt` is a number, because the board is stored as JSON.

## Step 2: the reducer

```ts
type Status = "todo" | "doing" | "done";
type Label = "bug" | "feature" | "docs";
type Task = {
  readonly id: string;
  title: string;
  status: Status;
  labels: readonly Label[];
};

export type Action =
  | { type: "added"; id: string; draft: Pick<Task, "title" | "labels"> }
  | { type: "edited"; id: string; changes: Partial<Pick<Task, "title" | "labels">> }
  | { type: "moved"; id: string; to: Status }
  | { type: "removed"; id: string };

export function reducer(tasks: readonly Task[], action: Action): readonly Task[] {
  switch (action.type) {
    case "added":
      return [...tasks, { ...action.draft, id: action.id, status: "todo" }];
    case "edited":
      return tasks.map((t) => (t.id === action.id ? { ...t, ...action.changes } : t));
    case "moved":
      return tasks.map((t) => (t.id === action.id ? { ...t, status: action.to } : t));
    case "removed":
      return tasks.filter((t) => t.id !== action.id);
    default:
      return action satisfies never;
  }
}

let board: readonly Task[] = [];
board = reducer(board, {
  type: "added",
  id: "1",
  draft: { title: "Write types", labels: ["docs"] },
});
board = reducer(board, { type: "moved", id: "1", to: "doing" });
console.log(board);
```

```text
[
  { title: 'Write types', labels: [ 'docs' ], id: '1', status: 'doing' }
]
```

The id comes from outside, inside the action. A reducer must be pure: with `crypto.randomUUID()` in it, React's double call in development would create two different tasks. The type `edited` allows changes to `title` and `labels` only. The status has its own action.

:::tip Test it now
The reducer is a plain function. Ten lines of tests here are worth more than a hundred lines of tests on the screen.
:::

## Step 3: storage that does not trust itself

```ts
type Status = "todo" | "doing" | "done";
type Task = { id: string; title: string; status: Status };
const STATUSES: readonly string[] = ["todo", "doing", "done"];

function isTask(v: unknown): v is Task {
  if (typeof v !== "object" || v === null) return false;
  const t = v as Record<keyof Task, unknown>;
  return (
    typeof t.id === "string" &&
    typeof t.title === "string" &&
    typeof t.status === "string" &&
    STATUSES.includes(t.status)
  );
}

function parseTasks(raw: string | null): Task[] {
  if (raw === null) return [];
  try {
    const data: unknown = JSON.parse(raw);
    return Array.isArray(data) ? data.filter(isTask) : [];
  } catch {
    return [];
  }
}

console.log(
  parseTasks(
    '[{"id":"1","title":"Ok","status":"todo"},{"id":2},{"id":"3","title":"Old","status":"later"}]',
  ),
);
console.log(parseTasks("not json"), parseTasks(null));
```

```text
[ { id: '1', title: 'Ok', status: 'todo' } ]
[] []
```

Damaged entries are dropped, and good ones are kept. In a real project you would use a Zod schema.

## Step 4: the complete app

Read it from top to bottom. Each part is something you know from an earlier chapter.

```tsx
import {
  createContext,
  use,
  useEffect,
  useReducer,
  useState,
  type ComponentProps,
  type Dispatch,
  type ReactNode,
  type SubmitEvent,
} from "react";

// ---------- domain ----------
const STATUSES = ["todo", "doing", "done"] as const;
type Status = (typeof STATUSES)[number];
const STATUS_TITLE: Record<Status, string> = {
  todo: "To do",
  doing: "Doing",
  done: "Done",
};

const LABELS = {
  bug: { title: "Bug", color: "#dc2626" },
  feature: { title: "Feature", color: "#2563eb" },
  docs: { title: "Docs", color: "#16a34a" },
} as const;
type Label = keyof typeof LABELS;
const LABEL_KEYS = Object.keys(LABELS) as Label[];
const isLabel = (v: unknown): v is Label => LABEL_KEYS.some((k) => k === v);

type Task = {
  readonly id: string;
  title: string;
  status: Status;
  labels: readonly Label[];
};
type Draft = Pick<Task, "title" | "labels">;

type Action =
  | { type: "added"; id: string; draft: Draft }
  | { type: "edited"; id: string; changes: Partial<Draft> }
  | { type: "moved"; id: string; to: Status }
  | { type: "removed"; id: string };

function reducer(tasks: readonly Task[], action: Action): readonly Task[] {
  switch (action.type) {
    case "added":
      return [...tasks, { ...action.draft, id: action.id, status: "todo" }];
    case "edited":
      return tasks.map((t) => (t.id === action.id ? { ...t, ...action.changes } : t));
    case "moved":
      return tasks.map((t) => (t.id === action.id ? { ...t, status: action.to } : t));
    case "removed":
      return tasks.filter((t) => t.id !== action.id);
    default:
      return action satisfies never;
  }
}

// ---------- storage ----------
const KEY = "task-board";
function load(): readonly Task[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(data) ? data.flatMap((d) => toTask(d) ?? []) : [];
  } catch {
    return [];
  }
}
function toTask(v: unknown): Task | null {
  if (typeof v !== "object" || v === null) return null;
  const { id, title, status, labels } = v as Partial<Record<keyof Task, unknown>>;
  const known = STATUSES.find((s) => s === status);
  if (typeof id !== "string" || typeof title !== "string" || !known) return null;
  return {
    id,
    title,
    status: known,
    labels: Array.isArray(labels) ? labels.filter(isLabel) : [],
  };
}
function save(tasks: readonly Task[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(tasks));
  } catch {
    // private mode or full storage: keep working without saving
  }
}

// ---------- context ----------
type Board = { tasks: readonly Task[]; dispatch: Dispatch<Action> };
const BoardContext = createContext<Board | null>(null);

function BoardProvider({ children }: { children: ReactNode }) {
  const [tasks, dispatch] = useReducer(reducer, undefined, load);
  useEffect(() => save(tasks), [tasks]);
  return <BoardContext value={{ tasks, dispatch }}>{children}</BoardContext>;
}
function useBoard(): Board {
  const board = use(BoardContext);
  if (!board) throw new Error("useBoard needs <BoardProvider>");
  return board;
}

// ---------- small building blocks ----------
type ButtonProps = ComponentProps<"button"> & { tone?: "plain" | "main" };
const Button = ({ tone = "plain", style, ...rest }: ButtonProps) => (
  <button
    type="button"
    {...rest}
    style={{
      background: tone === "main" ? "#3178c6" : "#e5e7eb",
      color: tone === "main" ? "white" : "#111",
      border: 0,
      borderRadius: 6,
      padding: "4px 10px",
      ...style,
    }}
  />
);

type ChipsProps<T extends string> = {
  options: readonly T[];
  selected: readonly T[];
  onChange: (selected: T[]) => void;
  render: (option: T) => ReactNode;
};
function Chips<T extends string>({ options, selected, onChange, render }: ChipsProps<T>) {
  const toggle = (o: T) =>
    onChange(selected.includes(o) ? selected.filter((s) => s !== o) : [...selected, o]);
  return options.map((o) => (
    <label key={o} style={{ marginRight: 8 }}>
      <input type="checkbox" checked={selected.includes(o)} onChange={() => toggle(o)} />{" "}
      {render(o)}
    </label>
  ));
}
const LabelName = ({ label }: { label: Label }) => (
  <span style={{ color: LABELS[label].color, fontWeight: 600 }}>{LABELS[label].title}</span>
);

// ---------- form ----------
type TaskFormProps = {
  initial?: Draft;
  submitText: string;
  onSubmit: (draft: Draft) => void;
};
function TaskForm({
  initial = { title: "", labels: [] },
  submitText,
  onSubmit,
}: TaskFormProps) {
  const [labels, setLabels] = useState<readonly Label[]>(initial.labels);
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    const title = String(new FormData(e.currentTarget).get("title") ?? "").trim();
    if (!title) return setError("A task needs a title");
    setError(null);
    onSubmit({ title, labels });
    e.currentTarget.reset();
    setLabels([]);
  }
  return (
    <form onSubmit={handleSubmit} style={{ margin: "8px 0" }}>
      <input
        name="title"
        defaultValue={initial.title}
        placeholder="What needs to be done?"
        aria-invalid={error !== null}
      />{" "}
      <Button type="submit" tone="main">
        {submitText}
      </Button>
      <div>
        <Chips
          options={LABEL_KEYS}
          selected={labels}
          onChange={setLabels}
          render={(l) => <LabelName label={l} />}
        />
      </div>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

// ---------- board ----------
function TaskCard({ task }: { task: Task }) {
  const { dispatch } = useBoard();
  const [mode, setMode] = useState<"view" | "edit">("view");
  const position = STATUSES.indexOf(task.status);
  const previous = STATUSES.at(position - 1);
  const next = STATUSES[position + 1] as Status | undefined;

  if (mode === "edit") {
    return (
      <TaskForm
        initial={task}
        submitText="Save"
        onSubmit={(changes) => {
          dispatch({ type: "edited", id: task.id, changes });
          setMode("view");
        }}
      />
    );
  }
  return (
    <article
      style={{ border: "1px solid #d1d5db", borderRadius: 8, padding: 8, marginBottom: 8 }}
    >
      <strong>{task.title}</strong>
      <div>
        {task.labels.map((l) => (
          <span key={l} style={{ marginRight: 6 }}>
            <LabelName label={l} />
          </span>
        ))}
      </div>
      {position > 0 && previous && (
        <Button
          aria-label={`Move to ${STATUS_TITLE[previous]}`}
          onClick={() => dispatch({ type: "moved", id: task.id, to: previous })}
        >
          ←
        </Button>
      )}{" "}
      {next && (
        <Button
          aria-label={`Move to ${STATUS_TITLE[next]}`}
          onClick={() => dispatch({ type: "moved", id: task.id, to: next })}
        >
          →
        </Button>
      )}{" "}
      <Button onClick={() => setMode("edit")}>Edit</Button>{" "}
      <Button onClick={() => dispatch({ type: "removed", id: task.id })}>Delete</Button>
    </article>
  );
}

function BoardView() {
  const { tasks, dispatch } = useBoard();
  const [filter, setFilter] = useState<Label[]>([]);
  const visible = tasks.filter((t) => filter.every((l) => t.labels.includes(l)));

  return (
    <main style={{ fontFamily: "system-ui" }}>
      <TaskForm
        submitText="Add"
        onSubmit={(draft) => dispatch({ type: "added", id: crypto.randomUUID(), draft })}
      />
      <p>
        Filter:{" "}
        <Chips
          options={LABEL_KEYS}
          selected={filter}
          onChange={setFilter}
          render={(l) => LABELS[l].title}
        />
      </p>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12 }}>
        {STATUSES.map((status) => {
          const column = visible.filter((t) => t.status === status);
          return (
            <section key={status}>
              <h3>
                {STATUS_TITLE[status]} ({column.length})
              </h3>
              {column.map((t) => (
                <TaskCard key={t.id} task={t} />
              ))}
            </section>
          );
        })}
      </div>
    </main>
  );
}

export default function App() {
  return (
    <BoardProvider>
      <BoardView />
    </BoardProvider>
  );
}
```

Press **Run & preview**, add some tasks and reload. Count the annotations: apart from the types at the top, there are hardly any. Good domain types make the rest easy.

## Step 5: let the compiler guide a change

Your team wants a new column, `"review"`. Add it to `STATUSES` and press **Check types**:

- `STATUS_TITLE` is an error, because `Record<Status, string>` is missing a title.
- Everything else, from the buttons to the grid to the storage, already works.

That is the reward for deriving types from data: the compiler gives you the to-do list for each change.

## Practice

:::question Q1. Why begin with the domain types?
**Answer:** Reducer, storage, components and tests depend on them. Good types there make most of the other annotations unnecessary, and wrong states cannot be written down.
:::

:::question Q2. Why is the task's id created outside of the reducer?
**Answer:** Reducers must be pure. React may call them twice, and a random id would differ between the calls. It also makes tests predictable.
:::

:::question Q3. Why does `STATUSES[position + 1]` have an assertion to `Status | undefined`?
**Answer:** Without `noUncheckedIndexedAccess`, TypeScript claims that each index gives a `Status`. Past the end you get `undefined`. The assertion only makes the type more careful, and with the option switched on you can remove it.
:::

:::question Q4. Why does `load` check data that the app itself has stored?
**Answer:** It may come from an older version, from another tab, or from a curious user with developer tools. Storage is outside of your program.
:::

:::question Q5. What does the generic `Chips` gain over a version for labels only?
**Answer:** It works for any union of strings, such as statuses, and `onChange` always gives back exactly that union.
:::

:::question Q6. What would change if tasks came from a server?
**Answer:** `load` and `save` would become queries and mutations, with a schema at the border. Domain types, forms and cards would remain almost the same.
:::

:::exercise Add a due date
Tasks get an optional `due` as ISO text (`"2026-05-01"`). Overdue tasks that are not done should be marked. Write the pure function first.

**Solution**

```ts
type IsoDate = `${number}-${number}-${number}`;
type Task = { status: "todo" | "doing" | "done"; due?: IsoDate };

const isIsoDate = (v: string): v is IsoDate =>
  /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

function isOverdue(task: Task, today: IsoDate): boolean {
  return task.status !== "done" && task.due !== undefined && task.due < today;
}

console.log(isOverdue({ status: "todo", due: "2026-04-30" }, "2026-05-01"));
console.log(isOverdue({ status: "done", due: "2026-04-30" }, "2026-05-01"));
console.log(isIsoDate("2026-13-40"), isIsoDate("2026-05-01"));
```

```text
true
false
false true
```

ISO dates sort like text, so `<` works. `today` is a parameter, which makes the function easy to test. In the form, use `<input type="date" name="due" />` and check the value with `isIsoDate`.
:::

:::exercise Undo the last action
Add undo with the `withUndo` helper from the chapter on state. Which types change?

**Solution**

```ts
type Undoable<S> = { past: readonly S[]; present: S };
type WithUndo<A> = A | { type: "undone" };

function withUndo<S, A extends { type: string }>(reducer: (s: S, a: A) => S) {
  const isUndo = (a: WithUndo<A>): a is { type: "undone" } => a.type === "undone";
  return ({ past, present }: Undoable<S>, action: WithUndo<A>): Undoable<S> => {
    if (isUndo(action)) {
      return past.length > 0
        ? { past: past.slice(0, -1), present: past[past.length - 1] }
        : { past, present };
    }
    return { past: [...past, present].slice(-50), present: reducer(present, action) };
  };
}

const count = withUndo((n: number, a: { type: "add"; by: number }) => n + a.by);
let state: Undoable<number> = { past: [], present: 0 };
state = count(state, { type: "add", by: 5 });
state = count(state, { type: "add", by: 2 });
state = count(state, { type: "undone" });
console.log(state);
```

```text
{ past: [ 0 ], present: 5 }
```

In the app, `Dispatch<Action>` becomes `Dispatch<WithUndo<Action>>`, and `tasks` becomes `state.present`. The compiler shows each of the places. The history is limited to 50 steps.
:::

:::exercise Drag and drop
Move cards by dragging. Which event types do you need, and how do you read the id safely?

**Solution**

```tsx
import { useState, type DragEvent } from "react";

type Status = "todo" | "done";
type Task = { id: string; title: string; status: Status };

export default function App() {
  const [tasks, setTasks] = useState<Task[]>([
    { id: "a", title: "Drag me", status: "todo" },
    { id: "b", title: "Me too", status: "todo" },
  ]);

  const start = (id: string) => (e: DragEvent<HTMLElement>) =>
    e.dataTransfer.setData("text/task-id", id);
  const drop = (to: Status) => (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    const id = e.dataTransfer.getData("text/task-id"); // "" if something else was dropped
    setTasks((all) => all.map((t) => (t.id === id ? { ...t, status: to } : t)));
  };

  return (["todo", "done"] as const).map((status) => (
    <section
      key={status}
      onDragOver={(e) => e.preventDefault()}
      onDrop={drop(status)}
      style={{ minHeight: 60, border: "1px dashed gray", margin: 8 }}
    >
      <b>{status}</b>
      {tasks
        .filter((t) => t.status === status)
        .map((t) => (
          <p key={t.id} draggable onDragStart={start(t.id)}>
            {t.title}
          </p>
        ))}
    </section>
  ));
}
```

An unknown id simply matches no task, so no check is needed. Keep the arrow buttons too: they work with the keyboard, and dragging does not.
:::

:::remember
- Domain types first, then the reducer, then storage, then the screen.
- Derive types from data (`as const`, `keyof typeof`, `Record`), and the compiler lists what a change needs.
- Keep reducers pure, and create ids and dates outside.
- Validate stored data like any other outside data.
- With good types at the core, components need few annotations.
:::
