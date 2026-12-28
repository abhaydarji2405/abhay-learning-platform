# Variance and Soundness

:::goals
- Explain covariance, contravariance and invariance with everyday examples
- Predict when `Box<Dog>` fits into `Box<Animal>`
- Know why method parameters are checked less strictly
- List the places where TypeScript is deliberately unsound
- Use `in` and `out` annotations where they help
- Turn on the options that close the biggest holes
:::

## Does a box of dogs count as a box of animals?

:::eli10 Two machines at the farm
Machine one **gives** you a dog. Your friend wants a machine that gives an animal. Fine: a dog is an animal. Machine two **washes** dogs. Your friend wants a machine that washes animals. Not fine: they may put in an elephant. For things that come **out**, being more specific is good. For things that go **in**, being more general is good.
:::

`Dog` fits into `Animal`. Does `Something<Dog>` fit into `Something<Animal>`? It depends on what `Something` does with it:

```ts
type Animal = { name: string };
type Dog = { name: string; bark(): string };

type Producer<T> = () => T;            // T comes out
type Consumer<T> = (value: T) => void; // T goes in
type Both<T> = (value: T) => T;        // in and out

declare let p: { dog: Producer<Dog>; animal: Producer<Animal> };
declare let c: { dog: Consumer<Dog>; animal: Consumer<Animal> };
declare let b: { dog: Both<Dog>; animal: Both<Animal> };

p.animal = p.dog; // ok: covariant
c.dog = c.animal; // ok: contravariant (the other way round)
// Error: Type 'Consumer<Dog>' is not assignable to type 'Consumer<Animal>'.
c.animal = c.dog;
// Error: Type 'Both<Dog>' is not assignable to type 'Both<Animal>'.
b.animal = b.dog;
// Error: Type 'Both<Animal>' is not assignable to type 'Both<Dog>'.
b.dog = b.animal;
```

| Name | Where `T` appears | Rule |
|---|---|---|
| Covariant | Output: return values, read-only properties | `Dog` version fits into `Animal` version |
| Contravariant | Input: function parameters | `Animal` version fits into `Dog` version |
| Invariant | Both | Only the exact type fits |
| Bivariant | Method parameters (special case) | Either direction is accepted |

You rarely say these words at work, but they explain errors such as `Type 'Dispatch<A>' is not assignable to type 'Dispatch<B>'`: a state setter is a consumer, so it goes the other way.

## The method exception

```ts
type Animal = { name: string };
type Dog = { name: string; bark(): string };

interface WithMethod<T> { handle(value: T): void }
interface WithProperty<T> { handle: (value: T) => void }

declare const m: WithMethod<Dog>;
declare const p: WithProperty<Dog>;

const m2: WithMethod<Animal> = m; // accepted, although it is unsafe
// Error: Type 'WithProperty<Dog>' is not assignable to type 'WithProperty<Animal>'.
const p2: WithProperty<Animal> = p;
```

With `strictFunctionTypes`, the compiler checks function-typed **properties** correctly and leaves **methods** loose. The reason is practical: if methods were strict, `Dog[]` would not fit into `Animal[]` (because of `push`), and most real programs would stop compiling.

:::tip Write callbacks as properties
In your own types, use `onSelect: (item: T) => void` and not `onSelect(item: T): void`. You get the stricter check for free.
:::

## Where TypeScript is unsound on purpose

:::eli10 A fence with a few gates
The fence around the playground keeps children off the road. There are a few gates, because grown-ups need to get in and out. You should know where the gates are.
:::

A type system is **sound** if a value always has the type it claims. TypeScript chose usefulness over perfection. These are the main gates:

```ts
type Animal = { name: string };
type Dog = { name: string; bark: () => string };

// 1. Mutable arrays are covariant
const dogs: Dog[] = [{ name: "Rex", bark: () => "woof" }];
const animals: Animal[] = dogs; // same array, wider view
animals.push({ name: "Tom the cat" });
const barks = dogs.map((d) => typeof d.bark); // the second "dog" cannot bark
console.log(barks);

// 2. Indexing
const list: number[] = [];
const first = list[0]; // number, they say
console.log(first);

// 3. Assertions and any
const n = JSON.parse('"text"') as number;
console.log(typeof n);

// 4. Object.keys and wider values
const wide = { a: 1, b: "two" };
const narrow: { a: number } = wide;
for (const [key, value] of Object.entries(narrow)) console.log(key, typeof value);
```

```text
[ 'function', 'undefined' ]
undefined
string
a number
b string
```

The last loop is typed `value: number`, and still a string came out. Knowing the gates tells you where a runtime check is worth it.

| Gate | How to close it |
|---|---|
| Arrays are covariant | Take `readonly T[]` as parameters; `push` is then impossible |
| `list[0]` may be missing | `noUncheckedIndexedAccess` |
| `any` spreads | Lint rules `no-explicit-any` and `no-unsafe-*` |
| `as` and `!` | Guards, `satisfies`, code review |
| Optional and `undefined` mixed up | `exactOptionalPropertyTypes` |
| Type guards that lie | Keep them tiny and tested |
| Outside data | Validate at the border |

## Variance annotations

You may write the variance on a type parameter: `out` for output, `in` for input, `in out` for both. The compiler checks that it is true:

```ts
interface Source<out T> { read: () => T }
interface Sink<in T> { write: (value: T) => void }
interface Channel<in out T> { read: () => T; write: (value: T) => void }

// Error: Type 'Wrong<sub-T>' is not assignable to type 'Wrong<super-T>' as implied by
//        variance annotation.
interface Wrong<out T> { write: (value: T) => void }

declare const texts: Source<"a">;
const strings: Source<string> = texts;
```

They do not change behaviour. They are documentation, they give clearer errors in library code, and in very large recursive types they can save the compiler work. In application code you almost never need them.

## Mutability is the real problem

:::concept Reading is covariant, writing is contravariant
Look at the table again. A read-only collection only gives values out, so it is safely covariant. A collection that you can write to does both and should be invariant. That is why `readonly string[]` parameters are not just polite; they are the reason the assignment is **safe**.
:::

```ts
type Animal = { name: string };
type Dog = { name: string; bark: () => string };

function names(animals: readonly Animal[]): string[] {
  // Error: Property 'push' does not exist on type 'readonly Animal[]'.
  animals.push({ name: "surprise" });
  return animals.map((a) => a.name);
}
const dogs: Dog[] = [{ name: "Rex", bark: () => "woof" }];
console.log(names(dogs));
```

```text
[ 'Rex', 'surprise' ]
```

## Variance in React code

```ts
type Item = { id: string };
type Product = { id: string; price: number };

type ListProps<T> = { items: readonly T[]; onSelect: (item: T) => void };
declare function renderItems(props: ListProps<Item>): void;

declare const productProps: ListProps<Product>;
// Error: Argument of type 'ListProps<Product>' is not assignable to parameter of type
//        'ListProps<Item>'.
renderItems(productProps);

declare function renderAny<T extends Item>(props: ListProps<T>): void;
renderAny(productProps); // a generic keeps the exact type
```

A list component that only knows `Item` might call `onSelect` with a plain `Item`, but your callback needs a `price`. The error is right. Making the component generic is the correct fix, and the React course uses it a lot.

## Practice

:::question Q1. Is `() => Dog` assignable to `() => Animal`?
**Answer:** Yes. Return types are covariant: whoever expects an animal is happy with a dog.
:::

:::question Q2. Is `(d: Dog) => void` assignable to `(a: Animal) => void`?
**Answer:** No, not with `strictFunctionTypes`. The function needs a dog, but callers of the second type may pass any animal. Parameters are contravariant.
:::

:::question Q3. Why does TypeScript allow `const animals: Animal[] = dogs`?
**Answer:** For convenience. It is safe for reading, which is what most code does, and forbidding it would make arrays painful. It is unsound if you then push a non-dog through `animals`.
:::

:::question Q4. What is the difference between `handle(x: T): void` and `handle: (x: T) => void` in an interface?
**Answer:** The method form is checked bivariantly (loosely). The property form is checked contravariantly under `strictFunctionTypes`. Prefer the property form for callbacks.
:::

:::question Q5. What does "sound" mean, and is TypeScript sound?
**Answer:** Sound means that a value never has a different type than the compiler claims. TypeScript is not sound. It trades some guarantees for usability, and you should know where.
:::

:::question Q6. When would you write `out T`?
**Answer:** In a library type, to document and check that `T` is only produced, or to speed up comparisons of large recursive types. It does not make anything assignable that was not before.
:::

:::exercise Make the cache safe to share
`Registry<Dog>` should be usable where a reader of animals is expected, but not where someone wants to add animals. Split the interface.

**Solution**

```ts
type Animal = { name: string };
type Dog = { name: string; bark: () => string };

interface Reader<out T> { get: (id: string) => T | undefined }
interface Writer<in T> { set: (id: string, value: T) => void }
interface Registry<T> extends Reader<T>, Writer<T> {}

function createRegistry<T>(): Registry<T> {
  const store = new Map<string, T>();
  return { get: (id) => store.get(id), set: (id, value) => void store.set(id, value) };
}

const dogs = createRegistry<Dog>();
dogs.set("r", { name: "Rex", bark: () => "woof" });

const readAnimals: Reader<Animal> = dogs;
// Error: Type 'Registry<Dog>' is not assignable to type 'Writer<Animal>'.
const writeAnimals: Writer<Animal> = dogs;
console.log(readAnimals.get("r")?.name, typeof writeAnimals);
```

```text
Rex object
```

Small interfaces with one direction each are easier to pass around than one big one.
:::

:::exercise Find the lie
This compiles and crashes. Explain which gate it goes through and fix it with types.

```ts norun
const queue: string[] = [];
const next: string = queue[0];
console.log(next.toUpperCase());
```

**Solution**

```ts
// @noUncheckedIndexedAccess: true
const queue: string[] = [];
// Error: Type 'string | undefined' is not assignable to type 'string'.
const wrong: string = queue[0];

const next = queue.shift(); // already typed string | undefined
console.log(next?.toUpperCase() ?? "nothing to do", wrong);
```

```text
nothing to do undefined
```

Indexing an array claims that the element exists. The option makes the compiler admit that it might not.
:::

:::exercise Fix the callback type
A `Button` type accepts handlers. Change it so that a handler that needs too much is rejected.

```ts norun
interface ButtonProps { onPress(event: { x: number }): void }
const props: ButtonProps = {
  onPress: (event: { x: number; pressure: number }) => console.log(event.pressure.toFixed()),
};
```

**Solution**

```ts norun
interface ButtonProps { onPress: (event: { x: number }) => void }
const props: ButtonProps = {
  // Error: Type '(event: { x: number; pressure: number; }) => void' is not assignable to
  //        type '(event: { x: number; }) => void'.
  onPress: (event: { x: number; pressure: number }) => console.log(event.pressure.toFixed()),
};
```

With method syntax the compiler looked away. With property syntax it sees that the button never sends a `pressure`.
:::

:::remember
- Output positions are covariant, input positions contravariant, both together invariant.
- Methods are checked loosely; function properties strictly. Prefer properties for callbacks.
- TypeScript is unsound in known places: mutable arrays, indexing, `any`, assertions, guards.
- `readonly` parameters are the cheapest way to make things safe.
- `in` and `out` document variance; you seldom need them in applications.
:::
