# Testing and the React Error Decoder

:::goals
- Write typed component tests with Vitest and Testing Library
- Build typed test data and mocks without `any`
- Read long React type errors from the bottom up
- Fix the 20 most common React and TypeScript errors
- Know which assertions are acceptable and which hide a bug
:::

## Typed component tests

:::eli10 A test drive
Types check that the steering wheel fits into the car. Only a test drive tells you whether the car turns left when you turn left. You want both.
:::

Types prove that props have the right **shape**. Tests prove that the component does the right **thing**.

```tsx nocheck norun
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { Counter, type CounterProps } from "./Counter";

function setup(overrides: Partial<CounterProps> = {}) {
  const props = { start: 0, onChange: vi.fn<CounterProps["onChange"]>(), ...overrides };
  render(<Counter {...props} />);
  return { user: userEvent.setup(), props };
}

test("counts up and reports the new value", async () => {
  const { user, props } = setup({ start: 4 });
  await user.click(screen.getByRole("button", { name: /add/i }));
  expect(props.onChange).toHaveBeenCalledWith(5);
});
```

- `vi.fn<CounterProps["onChange"]>()` creates a mock with the **real signature**. If the prop changes, the test stops compiling.
- `Partial<CounterProps>` for overrides keeps each test short.
- `getByRole` returns `HTMLElement`. If you need `value`, narrow the element: `getByRole<HTMLInputElement>("textbox")`.

### Test data factories

```ts
type User = {
  id: number;
  name: string;
  role: "admin" | "member";
  address: { city: string };
};

let nextId = 1;
function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: nextId++,
    name: "Test User",
    role: "member",
    address: { city: "Lisbon" },
    ...overrides,
  };
}

const admin = makeUser({ role: "admin" });
console.log(admin.id, admin.role, makeUser().id);
```

```text
1 admin 2
```

When `User` gets a new field, you fix one factory and not 80 tests. Never write `{} as User` in tests. It hides exactly the case in which the component reads a field that is missing.

### Testing hooks

```tsx nocheck norun
import { act, renderHook } from "@testing-library/react";

test("useToggle flips the value", () => {
  const { result } = renderHook(() => useToggle());
  act(() => result.current[1]());
  expect(result.current[0]).toBe(true);
});
```

### Tests for types

For generic components and hooks, test the types as well:

```ts nocheck norun
import { expectTypeOf, test } from "vitest";

test("useToggle returns a tuple", () => {
  expectTypeOf(useToggle).returns.toEqualTypeOf<readonly [boolean, () => void]>();
});
```

Run them with `vitest --typecheck`. In plain files, `// @ts-expect-error` does a similar job: it fails when the line below has **no** error.

## Reading long errors

:::eli10 The last page of the detective story
A detective story has 300 pages, but the name of the culprit is on the last one. Long type errors work the same way: read the last line first.
:::

```tsx
type Item = { id: number; label: string };
type MenuProps = { items: Item[]; onPick: (item: Item) => void };
const Menu = ({ items, onPick }: MenuProps) =>
  items.map((i) => (
    <button key={i.id} onClick={() => onPick(i)}>
      {i.label}
    </button>
  ));

export default function App() {
  // Error: Type 'string' is not assignable to type 'number'.
  return <Menu items={[{ id: "1", label: "Home" }]} onPick={(item) => console.log(item)} />;
}
```

A method that always works:

1. **Read the last line.** It names the two types that do not fit.
2. **Find the property** which it is about. The indentation above is the path to it.
3. **Hover both sides:** what the component wants, and what you pass.
4. **Move the value out** into a variable with a type annotation. The error then appears at the exact field.
5. In JSX, "not assignable to type 'IntrinsicAttributes & …'" simply means "the props do not fit".

## The decoder

### Props and JSX

| Message | Usual cause | Fix |
|---|---|---|
| Property 'x' is missing in type … | A required prop was forgotten | Pass it, or make it optional |
| Property 'x' does not exist on type 'IntrinsicAttributes & …' | Misspelled prop, or `children` not declared | Check the name, add `children?: ReactNode` |
| 'X' cannot be used as a JSX component | It returns something React cannot render, or two versions of `@types/react` | Check the return value, run `npm ls @types/react` |
| Property 'foo' does not exist on type 'JSX.IntrinsicElements' | Component name in lowercase, or a custom element | Use a capital letter, or declare the element |
| Cannot find name 'div' / unexpected `<` | JSX in a `.ts` file | Rename it to `.tsx` |
| Could not find a declaration file for module 'react' | `@types/react` is missing | `npm i -D @types/react` |

### State, refs and hooks

| Message | Usual cause | Fix |
|---|---|---|
| Type 'X' is not assignable to type 'never' | `useState([])` | `useState<X[]>([])` |
| `… not assignable to parameter of type 'SetStateAction<null>'` | `useState(null)` | `useState<X \| null>(null)` |
| 'ref.current' is possibly 'null' | The element may not exist yet | `ref.current?.focus()` or an `if` |
| Expected 1 arguments, but got 0 (`useRef`) | React 19 types | `useRef<T \| undefined>(undefined)` |
| `Argument of type '() => Promise<void>' is not assignable to parameter of type 'EffectCallback'` | An `async` effect | An async function inside the effect |
| This expression is not callable. Not all constituents of type 'boolean \| (() => void)' are callable | A hook returns an array, not a tuple | `as const` |

### Events and data

| Message | Usual cause | Fix |
|---|---|---|
| Parameter 'e' implicitly has an 'any' type | The handler was moved out of the JSX | `(e: ChangeEvent<HTMLInputElement>)` |
| Property 'value' does not exist on type 'EventTarget' | `target` of a non-change event | `e.currentTarget.value` |
| Type 'string' is not assignable to type '"a" \| "b"' | The value was widened to `string` | `as const`, an annotation, or a check |
| 'x' is possibly 'undefined' | `find`, an optional prop, an index | Handle the missing case |
| Type 'void[]' is not assignable to type 'ReactNode' | `{}` in `map` without `return` | Return the JSX or use `( … )` |
| Object is of type 'unknown' | `catch (e)`, `json()` | Narrow it with `instanceof` or a schema |

### See three of them live

```tsx
import { useRef, useState } from "react";

const colours = ["red", "green"];

export default function App() {
  const input = useRef<HTMLInputElement>(null);
  const [size, setSize] = useState<"s" | "l">("s");
  const options = { size: "l" };

  function apply() {
    // Error: 'input.current' is possibly 'null'.
    input.current.focus();
    // Error: Argument of type 'string' is not assignable to parameter of type
    //        'SetStateAction<"s" | "l">'.
    setSize(options.size);
  }
  return (
    <>
      <input ref={input} /> <button onClick={apply}>{size}</button>
      {/* Error: Type 'void[]' is not assignable to type 'ReactNode'. */}
      <p>{colours.map((c) => { <b>{c}</b>; })}</p>
    </>
  );
}
```

## Good and bad escapes

| Escape | Verdict |
|---|---|
| `as const` | Always fine, as it only makes types more exact |
| `satisfies T` | Always fine, since it only checks |
| `document.getElementById("root")!` in `main.tsx` | Fine: one line, and a mistake shows at once |
| `value as T` after a check that the compiler cannot follow | Acceptable, with a comment |
| `// @ts-expect-error` with a reason | Acceptable, and it reports when it is no longer needed |
| `as any`, `// @ts-ignore` | Almost never: errors nearby disappear too |
| `as unknown as T` | A sign that the types are wrong somewhere else |

## Practice

:::question Q1. Do types replace component tests?
**Answer:** No. Types check that the parts fit together. Tests check the behaviour: a click calls the callback with the right value, an error is displayed.
:::

:::question Q2. Why write `vi.fn<Props["onSave"]>()` and not just `vi.fn()`?
**Answer:** The mock then has the same signature as the real function. Wrong calls in the test become compile errors, also when the prop changes later.
:::

:::question Q3. Why is `@ts-expect-error` better than `@ts-ignore`?
**Answer:** It fails when there is no error on the next line. So it is removed when the problem is solved. `@ts-ignore` stays for ever, and hides future errors.
:::

:::question Q4. "Type 'void[]' is not assignable to type 'ReactNode'" appears in a `map`. What did you forget?
**Answer:** The `return`. An arrow function with braces returns nothing unless you say so. Use `return` or round brackets.
:::

:::question Q5. Where do you begin in a long error message?
**Answer:** With the last line. It names the innermost mismatch. The lines above are the path to it.
:::

:::question Q6. Suddenly no component can be used as a JSX component. What do you check first?
**Answer:** Whether there are two versions of `@types/react` in `node_modules`: `npm ls @types/react`. Align the versions, if necessary with `overrides` in `package.json`.
:::

:::exercise Fix five errors
Fix the component without `any`, `as` or `!`.

```tsx nocheck norun
import { useState, useRef } from "react";
function Search({ onResult }) {
  const [items, setItems] = useState([]);
  const box = useRef<HTMLInputElement>();
  function go(e) {
    e.preventDefault();
    setItems([...items, box.current.value]);
    onResult(items.length + 1);
  }
  return <form onSubmit={go}><input ref={box} />{items.map((i) => { <li>{i}</li> })}</form>;
}
```

**Solution**

```tsx
import { useRef, useState, type SubmitEvent } from "react";

type SearchProps = { onResult: (count: number) => void };

function Search({ onResult }: SearchProps) {
  const [items, setItems] = useState<string[]>([]);
  const box = useRef<HTMLInputElement>(null);

  function go(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    const text = box.current?.value.trim();
    if (!text) return;
    setItems([...items, text]);
    onResult(items.length + 1);
  }
  return (
    <form onSubmit={go}>
      <input ref={box} />
      <ul>{items.map((i) => <li key={i}>{i}</li>)}</ul>
    </form>
  );
}
export default function App() {
  return <Search onResult={(n) => console.log(n)} />;
}
```

Props type, element type of the state, `null` for the ref, event type, and a real return value in `map`. The last one was a bug: the list was never displayed.
:::

:::exercise A factory for nested data
Extend `makeUser` so that `makeUser({ address: { city: "Oslo" } })` keeps the other address fields.

**Solution**

```ts
type User = { id: number; name: string; address: { city: string; zip: string } };
type Overrides = Partial<Omit<User, "address">> & { address?: Partial<User["address"]> };

function makeUser({ address, ...rest }: Overrides = {}): User {
  return {
    id: 1,
    name: "Test User",
    ...rest,
    address: { city: "Lisbon", zip: "1000", ...address },
  };
}
console.log(makeUser({ address: { city: "Oslo" } }));
```

```text
{ id: 1, name: 'Test User', address: { city: 'Oslo', zip: '1000' } }
```

Explicit is good here. A general `DeepPartial` with a deep merge would be longer and harder to understand.
:::

:::exercise Test a type without a library
Check with `@ts-expect-error` that `Button` does not accept an unknown variant.

**Solution**

```tsx
type ButtonProps = { variant: "primary" | "ghost"; label: string };
const Button = ({ variant, label }: ButtonProps) => (
  <button className={variant}>{label}</button>
);

export const typeTests = [
  <Button key="1" variant="primary" label="ok" />,
  // @ts-expect-error: unknown variants must be refused
  <Button key="2" variant="huge" label="no" />,
];
export default Button;
```

If somebody loosens the type to `string`, the line has no error any more and the compiler reports "Unused '@ts-expect-error' directive".
:::

:::remember
- Types check the shape, tests check the behaviour.
- Type mocks with the real signature, and build data with factories.
- Read errors from the last line up. "IntrinsicAttributes" means that the props do not fit.
- `never[]`, `SetStateAction<null>` and implicit `any` have simple standard fixes.
- Prefer `@ts-expect-error` with a reason, and avoid `as any` and `@ts-ignore`.
:::
