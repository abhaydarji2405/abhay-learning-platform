# Classes

:::goals
- Type fields, constructors, methods, getters and setters
- Choose between `private`, `protected`, `public` and JavaScript's `#private`
- Check a class against an interface with `implements`
- Use abstract classes and `override` safely
- Explain why a class is both a value and a type
- Decide between a class, a plain object and a function
:::

## Fields and constructors

:::eli10 A cookie cutter
A class is a cookie cutter and each object is a cookie. TypeScript lets you write on the cutter: "every cookie has a name and a
number of chocolate chips".
:::

```ts
class Account {
  readonly owner: string;
  balance = 0; // the type is inferred from the value

  constructor(owner: string, opening = 0) {
    this.owner = owner;
    this.balance = opening;
  }

  deposit(amount: number): this {
    this.balance += amount;
    return this;
  }
}

const account = new Account("Ana", 50).deposit(25).deposit(5);
console.log(account.owner, account.balance);
// Error: Cannot assign to 'owner' because it is a read-only property.
account.owner = "Bo";
```

```text
Ana 80
```

Returning `this` gives you chaining, and the return type `this` keeps working in subclasses.

A field must have a value by the end of the constructor. That is `strictPropertyInitialization`, part of `strict`:

```ts
class Timer {
  // Error: Property 'startedAt' has no initializer and is not definitely assigned in the
  //        constructor.
  startedAt: Date;
  label?: string; // optional: fine to leave out
}
console.log(Object.keys(new Timer()));
```

```text
[ 'startedAt', 'label' ]
```

The fix is to initialise it, make it optional, or (only when something else really sets it) write `startedAt!: Date`.

## Who may touch what

:::eli10 Rooms in a house
The living room is public. The bedroom is for the family (protected). Your diary drawer is yours alone (private). With TypeScript's
`private` there is a sign on the drawer. With JavaScript's `#`, there is a lock.
:::

```ts
class Diary {
  public title = "2026";
  protected pages: string[] = [];
  private mood = "good";
  #secret = "likes jazz";

  write(text: string) {
    this.pages.push(`${text} (${this.mood}, ${this.#secret.length})`);
    return this.pages.length;
  }
}

const diary = new Diary();
console.log(diary.write("Hello"));
// Error: Property 'mood' is private and only accessible within class 'Diary'.
console.log(diary.mood);
console.log(Object.keys(diary));
```

```text
1
good
[ 'title', 'pages', 'mood' ]
```

`private` is erased, so the value is visible at runtime, and the output proves it. `#secret` is a real JavaScript feature: outside code
cannot reach it, and it does not even appear in `Object.keys`.

| Modifier | Inside the class | Subclasses | Outside | Enforced at runtime |
|---|---|---|---|---|
| `public` (default) | Yes | Yes | Yes | |
| `protected` | Yes | Yes | No | No |
| `private` | Yes | No | No | No |
| `#name` | Yes | No | No | **Yes** |

Prefer `#name` in new code when you want real privacy. `private` is common in existing code and in frameworks.

:::note Parameter properties
`constructor(private readonly db: Database) {}` declares and assigns a field in one go. It is popular in Angular and NestJS. It creates
code, so it is not allowed with `erasableSyntaxOnly` or when Node.js runs the file directly.
:::

## Getters and setters

```ts
class Temperature {
  #celsius = 0;

  get fahrenheit(): number {
    return this.#celsius * 1.8 + 32;
  }
  set celsius(value: number | string) { // may accept more than the getter returns
    const n = Number(value);
    if (Number.isNaN(n)) throw new Error("Not a number");
    this.#celsius = n;
  }
  get celsius(): number {
    return this.#celsius;
  }
}

const t = new Temperature();
t.celsius = "100";
console.log(t.celsius, t.fahrenheit);
```

```text
100 212
```

## Interfaces and `implements`

:::eli10 The driving test
A licence says you can steer, brake and park. It does not teach you to drive; it only confirms that you can. `implements` is the
test, not the lesson.
:::

```ts
interface Storage_ {
  get(key: string): string | undefined;
  set(key: string, value: string): void;
}

class MemoryStorage implements Storage_ {
  #data = new Map<string, string>();
  get(key: string) {
    return this.#data.get(key);
  }
  set(key: string, value: string) {
    this.#data.set(key, value);
  }
}

// Error: Class 'BrokenStorage' incorrectly implements interface 'Storage_'.
class BrokenStorage implements Storage_ {
  get(key: string) {
    return key;
  }
}

function remember(storage: Storage_) {
  storage.set("lang", "en");
  return storage.get("lang");
}
console.log(remember(new MemoryStorage()));
```

```text
en
```

`implements` only **checks**. It adds no code and no types: method parameters still need their own annotations. And since types are
structural, a plain object `{ get, set }` would work in `remember` too, with no class at all. That is very handy in tests.

## Inheritance, `abstract` and `override`

```ts
abstract class Report {
  constructor(readonly title: string) {}

  abstract body(): string; // each subclass must supply this

  print(): string {
    return `== ${this.title} ==\n${this.body()}`;
  }
}

class SalesReport extends Report {
  #total: number;
  constructor(total: number) {
    super("Sales");
    this.#total = total;
  }
  override body(): string {
    return `Total: ${this.#total}`;
  }
}

console.log(new SalesReport(120).print());
// Error: Cannot create an instance of an abstract class.
new Report("Nothing");
```

```text
== Sales ==
Total: 120
```

Turn on `noImplicitOverride` and every method that replaces a parent method must say `override`. If somebody renames the parent's method,
your `override` becomes an error instead of a method that is silently never called.

:::warning Keep inheritance shallow
One level is usually fine. Three levels means that you have to read four files to understand one method. When you want to share behaviour, pass
in a helper object (composition) before you reach for `extends`.
:::

## A class is a value and a type

:::eli10 The cutter and the cookie shape
The word "star" can mean the metal cutter in the drawer or the shape of the cookie. From the sentence you know which one is meant.
:::

```ts
class Point {
  static readonly origin = new Point(0, 0);
  x: number;
  y: number;
  constructor(x: number, y: number) {
    this.x = x;
    this.y = y;
  }
}

const p: Point = { x: 3, y: 4 }; // type: any object with this shape fits
console.log(p instanceof Point, Point.origin instanceof Point);

function create(Kind: typeof Point, n: number): Point { // typeof Point: the class itself
  return new Kind(n, n);
}
console.log(create(Point, 2));
```

```text
false true
Point { x: 2, y: 2 }
```

- `Point` as a type is an **instance**.
- `typeof Point` as a type is the **class** (the thing you can call `new` on).

:::concept When classes are not structural
A class with a `private`, `protected` or `#private` member can no longer be imitated by a plain object. Two classes that look the same but each
declare their own `private id` are not compatible. This is one of the few places where TypeScript cares about the name and not only the shape.
:::

## Class, object or function?

Reach for a class when you have **state and behaviour that belong together**, several instances, and `instanceof` checks (custom errors are a
good example). Otherwise, functions and plain typed objects are easier to test, copy and send as JSON.

```ts
class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "HttpError";
    this.status = status;
  }
}

try {
  throw new HttpError(404, "No such course");
} catch (e) {
  if (e instanceof HttpError && e.status === 404) console.log(`${e.name}: ${e.message}`);
}
```

```text
HttpError: No such course
```

## Practice

:::question Q1. What is the difference between `private x` and `#x`?
**Answer:** `private` is checked by the compiler and erased, so runtime code can still reach the field. `#x` is JavaScript's own privacy, enforced
by the engine and invisible from outside.
:::

:::question Q2. Does `implements` change the class?
**Answer:** No. It only verifies that the class fits the interface. It adds no members and does not give types to your parameters.
:::

:::question Q3. What does "Property 'x' has no initializer and is not definitely assigned in the constructor" mean?
**Answer:** The field is declared as always present, but nothing gives it a value. Initialise it, assign it in the constructor, or make it optional.
Use `x!: T` only if something outside the constructor really sets it.
:::

:::question Q4. What is the type `typeof Account` as opposed to `Account`?
**Answer:** `Account` describes an instance. `typeof Account` describes the class itself: its constructor and static members.
:::

:::question Q5. Why mark methods with `override`?
**Answer:** The compiler then checks that the parent really has such a method. Renames and typos become errors instead of methods that never get
called.
:::

:::question Q6. Can you create an instance of an abstract class?
**Answer:** No. It exists to be extended. Subclasses must supply every abstract member before `new` is allowed.
:::

:::exercise A typed event emitter
Write a class `Emitter` for the events `login` (a user name) and `logout` (no data). `on` must reject unknown events and wrong callbacks.

**Solution**

```ts
type Events = { login: [user: string]; logout: [] };

class Emitter {
  #handlers: { [K in keyof Events]?: ((...args: Events[K]) => void)[] } = {};

  on<K extends keyof Events>(event: K, handler: (...args: Events[K]) => void): this {
    const list: ((...args: Events[K]) => void)[] = this.#handlers[event] ?? [];
    list.push(handler);
    (this.#handlers as Record<K, typeof list>)[event] = list;
    return this;
  }
  emit<K extends keyof Events>(event: K, ...args: Events[K]): void {
    this.#handlers[event]?.forEach((handler) => handler(...args));
  }
}

const bus = new Emitter().on("login", (user) => console.log("welcome", user));
bus.on("logout", () => console.log("bye"));
bus.emit("login", "Ana");
bus.emit("logout");
// Error: Expected 2 arguments, but got 1.
bus.emit("login");
```

```text
welcome Ana
bye
welcome undefined
```

The tuple type `Events` lists the arguments of each event. `<K extends keyof Events>` links the event name to them. The next chapter and the
second course explain that syntax in detail.
:::

:::exercise Replace a class with functions
Rewrite this so that it needs no class, and compare.

```ts norun
class Cart {
  items: number[] = [];
  add(price: number) { this.items.push(price); }
  total() { return this.items.reduce((a, b) => a + b, 0); }
}
```

**Solution**

```ts
type Cart = { readonly items: readonly number[] };

const add = (cart: Cart, price: number): Cart => ({ items: [...cart.items, price] });
const total = (cart: Cart): number => cart.items.reduce((a, b) => a + b, 0);

const empty: Cart = { items: [] };
console.log(total(add(add(empty, 5), 7)), empty.items.length);
```

```text
12 0
```

The data is plain JSON, nothing is mutated, and each function can be tested alone. This is the style React state and Redux prefer.
:::

:::exercise Abstract shapes
Create an abstract `Shape` with an abstract `area()` and a method `isBiggerThan(other)`. Add `Circle` and `Square`.

**Solution**

```ts
abstract class Shape {
  abstract area(): number;
  isBiggerThan(other: Shape): boolean {
    return this.area() > other.area();
  }
}
class Circle extends Shape {
  #r: number;
  constructor(r: number) {
    super();
    this.#r = r;
  }
  override area() {
    return Math.PI * this.#r ** 2;
  }
}
class Square extends Shape {
  #side: number;
  constructor(side: number) {
    super();
    this.#side = side;
  }
  override area() {
    return this.#side ** 2;
  }
}
console.log(new Circle(1).isBiggerThan(new Square(2)));
```

```text
false
```

`isBiggerThan` is written once against the abstract type and works for every shape.
:::

:::remember
- Annotate fields and constructor parameters; every required field needs a value.
- `#x` is truly private. `private` is a compile-time sign.
- `implements` checks a class; it adds nothing.
- Mark replaced methods with `override`, and keep inheritance shallow.
- `Point` is the instance type, `typeof Point` is the class.
- Plain objects and functions are often simpler than a class.
:::
