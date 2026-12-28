# Foundations Projects

:::goals
- Combine unions, generics and narrowing in three small programs
- Design types first and let them guide the code
- Validate outside data before trusting it
- Practise reading errors by changing requirements
- Review everything from this course with questions and challenges
:::

## How to work through a project

:::eli10 Draw the house before you build it
A builder draws the rooms first. If the bathroom has no door, you want to see it on paper, not when the walls are up. In TypeScript the drawing is your types.
:::

For each project: (1) write the types, (2) write the function signatures, (3) fill in the bodies, (4) change a requirement and let the errors guide you. Try each step
yourself before you read on.

## Project 1: an expense tracker

**Requirements.** Record expenses with an amount in cents, a category and a date. Read them from text, report totals per category, and never crash on bad input.

Types first. Money is stored in cents so that there are no rounding surprises:

```ts
const CATEGORIES = ["food", "travel", "home"] as const;
type Category = (typeof CATEGORIES)[number];

interface Expense {
  readonly id: number;
  readonly cents: number;
  readonly category: Category;
  readonly date: string; // YYYY-MM-DD
}

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const isCategory = (text: string): text is Category =>
  (CATEGORIES as readonly string[]).includes(text);

function parseLine(line: string, id: number): Result<Expense> {
  const [date, category, amount, ...rest] = line.split(",").map((part) => part.trim());
  if (!date || !category || !amount || rest.length) {
    return { ok: false, error: `line ${id}: expected "date, category, amount"` };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
    return { ok: false, error: `line ${id}: bad date ${date}` };
  if (!isCategory(category))
    return { ok: false, error: `line ${id}: unknown category ${category}` };
  const cents = Math.round(Number(amount) * 100);
  if (!Number.isFinite(cents) || cents <= 0) {
    return { ok: false, error: `line ${id}: bad amount ${amount}` };
  }
  return { ok: true, value: { id, cents, category, date } };
}

function totals(expenses: readonly Expense[]): Record<Category, number> {
  const sum: Record<Category, number> = { food: 0, travel: 0, home: 0 };
  for (const e of expenses) sum[e.category] += e.cents;
  return sum;
}

const input = `2026-01-03, food, 12.50
2026-01-04, travel, 40
2026-01-04, pets, 9
2026-01-05, food, 7.25`;

const results = input.split("\n").map((line, i) => parseLine(line, i + 1));
const expenses = results.filter((r) => r.ok).map((r) => r.value);
const errors = results.filter((r) => !r.ok).map((r) => r.error);

for (const [category, cents] of Object.entries(totals(expenses))) {
  console.log(category.padEnd(7), (cents / 100).toFixed(2));
}
console.log(errors);
```

```text
food    19.75
travel  40.00
home    0.00
[ 'line 3: unknown category pets' ]
```

What to notice:

- `CATEGORIES` is the only list. The type, the runtime check and the totals all follow it.
- After `isCategory`, the text **is** a `Category`. No assertion was needed.
- `Record<Category, number>` in `totals` will be an error the moment you add a category.

:::tip Change a requirement
Add `"health"` to `CATEGORIES`. The compiler takes you to the one place that needs a decision. That is what "let the types guide you" means.
:::

## Project 2: an undoable text editor

**Requirements.** A document supports insert, delete and uppercase. Every action can be undone and redone.

```ts
type Action =
  | { type: "insert"; at: number; text: string }
  | { type: "delete"; at: number; length: number }
  | { type: "uppercase" };

interface History<State> {
  readonly past: readonly State[];
  readonly present: State;
  readonly future: readonly State[];
}

function edit(doc: string, action: Action): string {
  switch (action.type) {
    case "insert":
      return doc.slice(0, action.at) + action.text + doc.slice(action.at);
    case "delete":
      return doc.slice(0, action.at) + doc.slice(action.at + action.length);
    case "uppercase":
      return doc.toUpperCase();
    default:
      return action satisfies never;
  }
}

const start = <S>(present: S): History<S> => ({ past: [], present, future: [] });
const push = <S>(h: History<S>, next: S): History<S> =>
  next === h.present ? h : { past: [...h.past, h.present], present: next, future: [] };

function undo<S>(h: History<S>): History<S> {
  const previous = h.past.at(-1);
  if (previous === undefined) return h;
  return { past: h.past.slice(0, -1), present: previous, future: [h.present, ...h.future] };
}
function redo<S>(h: History<S>): History<S> {
  const [next, ...rest] = h.future;
  if (next === undefined) return h;
  return { past: [...h.past, h.present], present: next, future: rest };
}

const script: Action[] = [
  { type: "insert", at: 0, text: "hello world" },
  { type: "delete", at: 5, length: 6 },
  { type: "uppercase" },
];
let h = start("");
for (const action of script) h = push(h, edit(h.present, action));
console.log(h.present);
h = undo(undo(h));
console.log(h.present);
console.log(redo(h).present, h.past.length);
```

```text
HELLO
hello world
hello 1
```

`History<State>` knows nothing about text. The same four functions would work for a drawing or a form. That is a good test of a generic: could somebody use it for
something you did not think of?

## Project 3: a typed settings loader

**Requirements.** Load settings from JSON. Missing fields get defaults, wrong types are reported by name, and unknown fields are ignored.

```ts
const defaults = { theme: "dark", fontSize: 14, autosave: true };
type Settings = typeof defaults;

function loadSettings(json: string): { settings: Settings; problems: string[] } {
  const problems: string[] = [];
  const settings: Settings = { ...defaults };

  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return { settings, problems: ["not valid JSON"] };
  }
  if (typeof data !== "object" || data === null)
    return { settings, problems: ["not an object"] };

  const source: Record<string, unknown> = { ...data };
  function read<K extends keyof Settings>(key: K) {
    const value = source[key];
    if (value === undefined) return;
    if (typeof value === typeof defaults[key]) settings[key] = value as Settings[K];
    else problems.push(`${key}: expected ${typeof defaults[key]}, got ${typeof value}`);
  }
  read("theme");
  read("fontSize");
  read("autosave");
  return { settings, problems };
}

console.log(loadSettings('{"theme":"light","fontSize":"big","extra":1}'));
console.log(loadSettings("oops").problems);
```

```text
{
  settings: { theme: 'light', fontSize: 14, autosave: true },
  problems: [ 'fontSize: expected number, got string' ]
}
[ 'not valid JSON' ]
```

There is exactly one `as`, right after the runtime check that justifies it. When you need an assertion, put it next to its proof.

## Practice

:::question Q1. In project 1, why does `parseLine` return a `Result` instead of throwing?
**Answer:** Bad lines are expected. Returning them lets the program collect every problem and still use the good lines. The type also forces the caller to look at both cases.
:::

:::question Q2. Why is `CATEGORIES` declared with `as const`?
**Answer:** Without it, the array is `string[]` and `Category` would be `string`. `as const` keeps the exact values, so the type is the union of the three words.
:::

:::question Q3. What would happen in `edit` if you added an action type but no `case`?
**Answer:** `action satisfies never` becomes an error, because the new action is left over in the `default` branch.
:::

:::question Q4. Why does `undo` check `previous === undefined` and not `!previous`?
**Answer:** The state may be a falsy value such as the empty string, which is a valid document. `!previous` would refuse to undo to an empty text.
:::

:::question Q5. What does `K extends keyof Settings` add in project 3?
**Answer:** It links the key with the type of its value. `settings[key] = value as Settings[K]` is then checked for that one key, and a wrong key such as `read("color")` is an error.
:::

:::question Q6. Name one thing in these projects that TypeScript could not check for you.
**Answer:** That the date really exists (`2026-02-31` passes the pattern), that totals are correct, or that the text from the outside has the right shape. These need runtime checks and tests.
:::

:::exercise Add filters to the expense tracker
Write `filterExpenses(expenses, filter)` where the filter may contain `category`, `from` and `to`, all optional.

**Solution**

```ts
type Category = "food" | "travel" | "home";
interface Expense {
  cents: number;
  category: Category;
  date: string;
}
type Filter = Partial<Pick<Expense, "category">> & { from?: string; to?: string };

function filterExpenses(
  expenses: readonly Expense[],
  { category, from, to }: Filter,
): Expense[] {
  return expenses.filter(
    (e) =>
      (category === undefined || e.category === category) &&
      (from === undefined || e.date >= from) &&
      (to === undefined || e.date <= to),
  );
}

const list: Expense[] = [
  { cents: 500, category: "food", date: "2026-01-02" },
  { cents: 900, category: "travel", date: "2026-02-10" },
];
console.log(filterExpenses(list, { from: "2026-02-01" }).length);
```

```text
1
```

`YYYY-MM-DD` text sorts in date order, so simple comparison works.
:::

:::exercise Limit the history
Change `push` so that at most `max` past states are kept.

**Solution**

```ts
interface History<S> {
  readonly past: readonly S[];
  readonly present: S;
  readonly future: readonly S[];
}

function push<S>(h: History<S>, next: S, max = 100): History<S> {
  return { past: [...h.past, h.present].slice(-max), present: next, future: [] };
}

let h: History<number> = { past: [], present: 0, future: [] };
for (let i = 1; i <= 5; i++) h = push(h, i, 3);
console.log(h);
```

```text
{ past: [ 2, 3, 4 ], present: 5, future: [] }
```

A default parameter keeps the old calls working.
:::

:::exercise A typed quiz runner
Model questions that are either multiple choice (options and the index of the right one) or true/false. Write `grade(questions, answers)` that returns the score, with the correct
answer type for each kind.

**Solution**

```ts
type Question =
  | { kind: "choice"; text: string; options: string[]; correct: number }
  | { kind: "boolean"; text: string; correct: boolean };
type Answer = Question["correct"];
//   ^? type Answer = number | boolean

function grade(questions: readonly Question[], answers: readonly Answer[]): string {
  const points = questions.filter((q, i) => q.correct === answers[i]).length;
  return `${points}/${questions.length}`;
}

const quiz: Question[] = [
  { kind: "boolean", text: "Types exist at runtime", correct: false },
  { kind: "choice", text: "Safest type for JSON?", options: ["any", "unknown"], correct: 1 },
];
console.log(grade(quiz, [false, 0]));
```

```text
1/2
```

`Question["correct"]` collects the answer type from both members, so it can never get out of step with them.
:::

:::remember
- Design the types first, then the signatures, then the bodies.
- Keep one source of truth (`as const` lists, `typeof defaults`) and derive the rest.
- Validate at the border, then trust the types inside.
- Put each unavoidable `as` directly after the check that proves it.
- Change requirements and follow the errors: that is refactoring with TypeScript.
:::
