import type { Template } from "./templates";

// Every example is type-checked in the editor. An error that belongs to the example is announced in a comment.

const CSS = `body { font-family: system-ui, sans-serif; padding: 24px; }
button, input, select { font: inherit; padding: 6px 12px; border-radius: 8px; border: 1px solid #8886; margin: 2px; }
button { background: #60a5fa; color: #08101f; font-weight: 600; cursor: pointer; }
[role="alert"] { color: #e11d48; }
`;

export const TYPESCRIPT_TEMPLATES: Template[] = [
  {
    id: "ts-tour",
    label: "TypeScript in one minute",
    group: "TypeScript",
    state: {
      mode: "typescript",
      code: `// Hover any name to see its type. Errors are underlined while you type.
interface User {
  name: string;
  age: number;
  email?: string; // optional
}

const users: User[] = [
  { name: "Ana", age: 31, email: "ana@example.com" },
  { name: "Bo", age: 17 },
];

function firstWhere<T>(items: T[], test: (item: T) => boolean): T | undefined {
  return items.find(test);
}

const adult = firstWhere(users, (u) => u.age >= 18);
//    ^?

console.log(adult?.name.toUpperCase());
console.log(users.map((u) => u.email ?? "no email"));

// Error: one property has the wrong type. Open "Problems", then fix it.
const broken: User = { name: "Cy", age: "42" };
console.log(broken.age);
`,
    },
  },
  {
    id: "ts-unions",
    label: "Unions and narrowing",
    group: "TypeScript",
    state: {
      mode: "typescript",
      code: `type Payment =
  | { method: "card"; last4: string }
  | { method: "paypal"; email: string }
  | { method: "invoice"; dueDays: number };

function describe(p: Payment): string {
  switch (p.method) {
    case "card":
      return \`Card ending in \${p.last4}\`; // here p is the card payment
    case "paypal":
      return \`PayPal account \${p.email}\`;
    case "invoice":
      return \`Invoice, due in \${p.dueDays} days\`;
    default:
      return p satisfies never; // add a fourth method above, and this line becomes an error
  }
}

const payments: Payment[] = [
  { method: "card", last4: "4242" },
  { method: "invoice", dueDays: 30 },
];
payments.forEach((p) => console.log(describe(p)));

function format(value: string | number | Date | null) {
  if (value === null) return "-";
  if (typeof value === "number") return value.toFixed(2);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return value.trim();
  //     ^?
}
console.log(format(3.14159), format(new Date(0)), format("  hi "), format(null));
`,
    },
  },
  {
    id: "ts-basics",
    label: "Generics: Result and groupBy",
    group: "TypeScript",
    state: {
      mode: "typescript",
      code: `type Result<T> = { ok: true; value: T } | { ok: false; error: string };

function parseAge(input: string): Result<number> {
  const n = Number(input);
  return Number.isInteger(n) && n >= 0
    ? { ok: true, value: n }
    : { ok: false, error: \`"\${input}" is not an age\` };
}

function groupBy<T, K extends PropertyKey>(items: readonly T[], key: (item: T) => K) {
  const groups: Partial<Record<K, T[]>> = {};
  for (const item of items) (groups[key(item)] ??= []).push(item);
  return groups;
}

for (const s of ["42", "-3", "abc"]) {
  const r = parseAge(s);
  console.log(r.ok ? \`age = \${r.value}\` : \`error: \${r.error}\`);
}

const byLength = groupBy(["fig", "kiwi", "plum", "yam"], (w) => (w.length > 3 ? "long" : "short"));
//    ^?
console.log(byLength);
`,
    },
  },
  {
    id: "ts-utility",
    label: "Utility, mapped and keyof types",
    group: "TypeScript",
    state: {
      mode: "typescript",
      code: `interface Product {
  id: number;
  name: string;
  price: number;
  tags: string[];
}

type Draft = Omit<Product, "id">;
//   ^?
type Patch = Partial<Draft>;
//   ^?

// your own mapped type: one setter for each property
type Setters<T> = {
  [K in keyof T & string as \`set\${Capitalize<K>}\`]: (value: T[K]) => void;
};
type ProductSetters = Setters<Pick<Product, "name" | "price">>;
//   ^?

function update<T, K extends keyof T>(item: T, key: K, value: T[K]): T {
  return { ...item, [key]: value };
}

const pen: Product = { id: 1, name: "Pen", price: 2, tags: ["office"] };
console.log(update(pen, "price", 3));

const patch: Patch = { price: 5 };
console.log({ ...pen, ...patch });

const log: ProductSetters = {
  setName: (v) => console.log("name", v.toUpperCase()),
  setPrice: (v) => console.log("price", v.toFixed(2)),
};
log.setName("pencil");
log.setPrice(1.5);
`,
    },
  },
  {
    id: "ts-conditional",
    label: "Conditional and template literal types",
    group: "TypeScript",
    state: {
      mode: "typescript",
      code: `// Read the parameter names out of a route, at compile time
type Params<Path extends string> =
  Path extends \`\${string}:\${infer Name}/\${infer Rest}\` ? Name | Params<Rest>
  : Path extends \`\${string}:\${infer Name}\` ? Name
  : never;

type Names = Params<"/users/:userId/posts/:postId">;
//   ^?

function link<Path extends string>(path: Path, params: Record<Params<Path>, string | number>): string {
  return path.replace(/:(\\w+)/g, (_, name: string) => String((params as Record<string, unknown>)[name]));
}

console.log(link("/users/:userId/posts/:postId", { userId: 7, postId: "intro" }));

// Error: a parameter is missing
console.log(link("/users/:userId", {}));

type Unwrap<T> = T extends Promise<infer Inner> ? Unwrap<Inner> : T;
type Answer = Unwrap<Promise<Promise<number>>>;
//   ^?
const answer: Answer = 42;
console.log(answer);
`,
    },
  },
  {
    id: "ts-validate",
    label: "Check unknown data (a tiny Zod)",
    group: "TypeScript",
    state: {
      mode: "typescript",
      code: `type Parser<T> = (value: unknown) => T;
type Infer<P> = P extends Parser<infer T> ? T : never;

const fail = (expected: string, got: unknown): never => {
  throw new Error(\`expected \${expected}, got \${JSON.stringify(got)}\`);
};
const string: Parser<string> = (v) => (typeof v === "string" ? v : fail("text", v));
const number: Parser<number> = (v) => (typeof v === "number" ? v : fail("a number", v));
const array = <T>(item: Parser<T>): Parser<T[]> => (v) => (Array.isArray(v) ? v.map(item) : fail("a list", v));
const object = <S extends Record<string, Parser<unknown>>>(shape: S): Parser<{ [K in keyof S]: Infer<S[K]> }> => (v) => {
  if (typeof v !== "object" || v === null) return fail("an object", v);
  const source = v as Record<string, unknown>;
  return Object.fromEntries(Object.entries(shape).map(([k, parse]) => [k, parse(source[k])])) as {
    [K in keyof S]: Infer<S[K]>;
  };
};

const Course = object({ title: string, lessons: array(object({ name: string, minutes: number })) });
type Course = Infer<typeof Course>;
//   ^?

const course = Course(JSON.parse('{"title":"TypeScript","lessons":[{"name":"Types","minutes":12}]}'));
console.log(course.lessons[0].minutes + 1);

try {
  Course({ title: "Broken", lessons: [{ name: "Types", minutes: "12" }] });
} catch (e) {
  console.log((e as Error).message);
}
`,
    },
  },
  {
    id: "ts-decorators",
    label: "Decorators and using",
    group: "TypeScript",
    state: {
      mode: "typescript",
      code: `// Browsers cannot run this syntax yet: the compiler translates it. See "JS output".
function logged<This, Args extends unknown[], R>(
  method: (this: This, ...args: Args) => R,
  context: ClassMethodDecoratorContext,
) {
  return function (this: This, ...args: Args): R {
    console.log(\`-> \${String(context.name)}(\${args.join(", ")})\`);
    return method.apply(this, args);
  };
}

class Calculator {
  @logged
  add(a: number, b: number) {
    return a + b;
  }
}
console.log(new Calculator().add(2, 3));

function open(name: string) {
  console.log("open", name);
  return { read: () => \`text of \${name}\`, [Symbol.dispose]: () => console.log("close", name) };
}

function demo() {
  using file = open("notes.txt"); // closed automatically at the end of the block
  console.log(file.read());
}
demo();
`,
    },
  },
  {
    id: "ts-challenge",
    label: "Type challenge: make it green",
    group: "TypeScript",
    state: {
      mode: "typescript",
      code: `// Replace each \`unknown\` until "Problems" shows no errors.
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

// 1. the type of the elements of an array
type ElementOf<T> = unknown;

// 2. all properties may also be null
type Nullable<T> = unknown;

// 3. the first word of a text
type FirstWord<S extends string> = unknown;

type Tests = [
  // Error: this is what you have to fix
  Expect<Equal<ElementOf<string[]>, string>>,
  // Error: and this
  Expect<Equal<Nullable<{ a: 1 }>, { a: 1 | null }>>,
  // Error: and this
  Expect<Equal<FirstWord<"hello big world">, "hello">>,
];

console.log("Types have no effect here: look at Problems");
export type { Tests };
`,
    },
  },
  {
    id: "tsx-form",
    label: "React form with typed events",
    group: "TypeScript",
    state: {
      mode: "react",
      ts: true,
      code: `import { useState, type SubmitEvent } from "react";

const PLANS = ["free", "pro", "team"] as const;
type Plan = (typeof PLANS)[number];
type Signup = { email: string; plan: Plan };

export default function App() {
  const [form, setForm] = useState<Signup>({ email: "", plan: "free" });
  const [saved, setSaved] = useState<Signup | null>(null);

  const set = <K extends keyof Signup>(key: K, value: Signup[K]) => setForm((f) => ({ ...f, [key]: value }));

  function handleSubmit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaved(form);
  }

  return (
    <form onSubmit={handleSubmit}>
      <input type="email" required placeholder="Email" value={form.email} onChange={(e) => set("email", e.target.value)} />
      <select
        value={form.plan}
        onChange={(e) => {
          const plan = PLANS.find((p) => p === e.target.value);
          if (plan) set("plan", plan); // set("plan", e.target.value) would be an error: try it
        }}
      >
        {PLANS.map((p) => (
          <option key={p}>{p}</option>
        ))}
      </select>
      <button>Join</button>
      {saved && (
        <p>
          {saved.email} chose <b>{saved.plan}</b>
        </p>
      )}
    </form>
  );
}
`,
      css: CSS,
    },
  },
  {
    id: "tsx-generic",
    label: "Generic React component",
    group: "TypeScript",
    state: {
      mode: "react",
      ts: true,
      code: `import { useState, type Key, type ReactNode } from "react";

type ListProps<T> = {
  items: readonly T[];
  getKey: (item: T) => Key;
  render: (item: T) => ReactNode;
  onPick?: (item: T) => void;
};

function List<T>({ items, getKey, render, onPick }: ListProps<T>) {
  return (
    <ul>
      {items.map((item) => (
        <li key={getKey(item)}>
          <button onClick={() => onPick?.(item)}>{render(item)}</button>
        </li>
      ))}
    </ul>
  );
}

const cities = [
  { code: "LIS", name: "Lisbon", people: 545_000 },
  { code: "OSL", name: "Oslo", people: 709_000 },
];

export default function App() {
  const [city, setCity] = useState<(typeof cities)[number] | null>(null);
  return (
    <>
      {/* hover "c": the type comes from items */}
      <List items={cities} getKey={(c) => c.code} render={(c) => c.name} onPick={setCity} />
      {city && <p>{city.people.toLocaleString("en")} people live in {city.name}.</p>}
    </>
  );
}
`,
      css: CSS,
    },
  },
  {
    id: "tsx-migrate",
    label: "Migrate this React component from JS",
    group: "TypeScript",
    state: {
      mode: "react",
      ts: true,
      code: `import { useRef, useState } from "react";

// This component was written in JavaScript. Add types until "Problems" is empty.
// Hints: type the props, useState<string[]>([]), useRef<HTMLInputElement>(null), SubmitEvent<HTMLFormElement>

// Error: the props have no type
function TodoList({ title, onCount }) {
  const [items, setItems] = useState([]);
  const input = useRef(null);

  // Error: the event has no type
  function add(e) {
    e.preventDefault();
    // Error: the types of the ref and of the state are missing
    const text = input.current.value.trim();
    if (!text) return;
    // Error: without a type, the list can hold nothing at all
    setItems([...items, text]);
    input.current.value = "";
    onCount(items.length + 1);
  }

  return (
    <form onSubmit={add}>
      <h3>{title}</h3>
      <input ref={input} placeholder="What to do?" /> <button>Add</button>
      <ul>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </form>
  );
}

export default function App() {
  const [count, setCount] = useState(0);
  return (
    <>
      <TodoList title="Migration" onCount={setCount} />
      <p>{count} things to do</p>
    </>
  );
}
`,
      css: CSS,
    },
  },
];
