# Decorators, Mixins and this Types

:::goals
- Write standard decorators for methods, fields, accessors and classes
- Tell standard decorators from the older experimental ones
- Build fluent APIs with polymorphic `this`
- Share behaviour between classes with mixins
- Use `using` to clean up resources automatically
- Understand namespaces and triple-slash comments when you meet them
:::

## Decorators

:::eli10 Gift wrap
You have a present and put wrapping paper around it. It is still the same present, but now it has a bow. A decorator wraps a method or a class and adds something: a note in a log, a timer, a check.
:::

A decorator is a function that receives the thing being decorated and may return a replacement. Standard decorators are supported since TypeScript 5.0 with no configuration:

```ts
type Method<This, Args extends unknown[], R> = (this: This, ...args: Args) => R;

function logged<This, Args extends unknown[], R>(
  original: Method<This, Args, R>,
  context: ClassMethodDecoratorContext<This, Method<This, Args, R>>,
) {
  const name = String(context.name);
  return function (this: This, ...args: Args): R {
    const result = original.apply(this, args);
    console.log(`${name}(${args.join(", ")}) -> ${result}`);
    return result;
  };
}

class Calculator {
  @logged
  add(a: number, b: number) {
    return a + b;
  }
}
new Calculator().add(2, 3);
```

```text
add(2, 3) -> 5
```

The types look heavy, but the pattern is always the same: take `This`, `Args` and `R`, and return a function with the same signature. After that, a call with the wrong arguments is still an error.

### A decorator with options

A decorator **factory** is a function that returns a decorator:

```ts
function clamp(min: number, max: number) {
  return function <This>(
    target: ClassAccessorDecoratorTarget<This, number>,
    _context: ClassAccessorDecoratorContext<This, number>,
  ): ClassAccessorDecoratorResult<This, number> {
    return {
      set(value) {
        target.set.call(this, Math.min(max, Math.max(min, value)));
      },
    };
  };
}

class Player {
  @clamp(0, 10) accessor volume = 5;
}
const p = new Player();
p.volume = 99;
console.log(p.volume);

class Wrong {
  // Error: Unable to resolve signature of property decorator when called as an
  //        expression.
  @clamp(0, 10) accessor name = "text";
}
```

```text
10
```

`accessor` creates a field with a hidden getter and setter, which gives the decorator something to wrap. The decorator is typed for numbers, so using it on a string is an error.

### Registering things with `addInitializer`

```ts
const commands = new Map<string, () => string>();

function command(name: string) {
  return function <This>(
    method: (this: This) => string,
    context: ClassMethodDecoratorContext<This>,
  ) {
    context.addInitializer(function () {
      commands.set(name, method.bind(this));
    });
  };
}

class App {
  constructor(private title: string) {}
  @command("help")
  showHelp() {
    return `Help for ${this.title}`;
  }
}
new App("Lab");
console.log(commands.get("help")?.());
```

```text
Help for Lab
```

:::warning Two kinds of decorators
Frameworks such as Angular and NestJS were built on the **old** decorators (`"experimentalDecorators": true`). They receive other arguments (`target, propertyKey, descriptor`), can decorate parameters, and are not compatible with the standard ones. If a tutorial shows
`target: any, key: string`, it is about the old kind. Follow the framework you use. In new code without a framework, use the standard.
:::

Browsers and Node.js do not run decorators natively yet, so they need a compiler or bundler step. They are also not "erasable".

## Polymorphic `this`

:::eli10 "Give it back to me"
You hand your bike to someone to pump the tyres. They should give back **your** bike and not "a bike".
:::

If a method returns `this`, subclasses keep their own type through a chain:

```ts
class Query {
  protected parts: string[] = [];
  where(condition: string): this {
    this.parts.push(`where ${condition}`);
    return this;
  }
  toString() {
    return this.parts.join(" ");
  }
}
class PagedQuery extends Query {
  limit(n: number): this {
    this.parts.push(`limit ${n}`);
    return this;
  }
}
console.log(String(new PagedQuery().where("age > 18").limit(10)));
```

```text
where age > 18 limit 10
```

If `where` returned `Query`, then `.limit` after it would be an error. As a type, `this` means "the type of whatever object this was called on".

A builder can go further and record in a type parameter what has been set, so that `build()` only exists when nothing is missing:

```ts
type Fields = { host: string; port: number };

class Builder<Missing extends keyof Fields = keyof Fields> {
  declare readonly missing: Missing; // only for the compiler, never set at runtime
  #values: Partial<Fields> = {};
  set<K extends Missing>(key: K, value: Fields[K]): Builder<Exclude<Missing, K>> {
    this.#values[key] = value;
    return this as unknown as Builder<Exclude<Missing, K>>;
  }
  build(this: Builder<never>): Fields {
    return { ...this.#values } as Fields;
  }
}

console.log(new Builder().set("host", "localhost").set("port", 80).build());
// Error: The 'this' context of type 'Builder<"port">' is not assignable to method's
//        'this' of type 'Builder<never>'.
new Builder().set("host", "localhost").build();
```

```text
{ host: 'localhost', port: 80 }
```

## Mixins

:::eli10 Toppings
Vanilla ice cream is fine. Add sprinkles, or sauce, or both, on any flavour. A mixin is a topping for classes: a function that takes a class and gives back a class with something extra.
:::

```ts
type Constructor<T = object> = new (...args: any[]) => T;

function Timestamped<Base extends Constructor>(Base: Base) {
  return class extends Base {
    readonly createdAt = new Date(0);
  };
}
function Tagged<Base extends Constructor<{ name: string }>>(Base: Base) {
  return class extends Base {
    tags = new Set<string>();
    describe() {
      return `${this.name} [${[...this.tags].join(", ")}]`;
    }
  };
}

class Note {
  constructor(public name: string) {}
}
class RichNote extends Tagged(Timestamped(Note)) {}

const note = new RichNote("Groceries");
note.tags.add("home");
console.log(note.describe(), note.createdAt.getTime());
```

```text
Groceries [home] 0
```

The constraint `Constructor<{ name: string }>` says "only for classes that have a name". This is one of the few places where `any[]` is required: the compiler insists that a mixin constructor has a single rest parameter of type `any[]`.

Mixins are clever, and like all clever things they make code harder to follow. Two plain helper functions are often enough.

## `using`: automatic clean-up

:::eli10 The door that closes itself
A good fridge door swings shut when you let go. You cannot forget to close it.
:::

```ts
function openFile(name: string) {
  console.log("open", name);
  return {
    read: () => `contents of ${name}`,
    [Symbol.dispose]() {
      console.log("close", name);
    },
  };
}

function firstLine() {
  using file = openFile("a.txt");
  return file.read(); // closed after the return value was computed, even if this throws
}
console.log(firstLine());
```

```text
open a.txt
close a.txt
contents of a.txt
```

`using` (TypeScript 5.2+) calls `[Symbol.dispose]()` when the block ends, in reverse order for several resources. `await using` does the same with `[Symbol.asyncDispose]`. It suits files, locks, database connections and test servers. An object without a dispose method is a compile
error.

## Things you will meet in older code

- **Namespaces** (`namespace Geometry { export … }`) grouped code before JavaScript had modules. Use files with `import` and `export` instead. They live on in `.d.ts` files. The old spelling `module Geometry {}` is an error since TypeScript 7.
- **Triple-slash references** (`/// <reference types="node" />`) load types into a file. The `types` option in `tsconfig.json` is the usual replacement.
- **`import x = require("x")`** and **`export =`** describe CommonJS modules. You will see them in older type packages.

```ts
namespace Geometry {
  export const area = (w: number, h: number) => w * h;
}
console.log(Geometry.area(2, 3)); // works, but a module is better
```

```text
6
```

## Practice

:::question Q1. What does a method decorator receive and what may it return?
**Answer:** The original function and a context object (name, kind, whether it is static or private, `addInitializer`). It may return a new function that replaces the method.
:::

:::question Q2. When does a decorator run: when the class is defined or when an object is created?
**Answer:** When the class is defined, once. The wrapper it returns runs on each call. Code in `addInitializer` runs for every instance.
:::

:::question Q3. Why return `this` and not the class name from a chainable method?
**Answer:** In a subclass, `this` is the subclass, so its own methods stay available in the chain. With the class name, the chain falls back to the base type.
:::

:::question Q4. What is the difference between a mixin and inheritance?
**Answer:** `extends` has exactly one fixed parent. A mixin is a function that can add the same behaviour to many unrelated classes, and several mixins can be combined.
:::

:::question Q5. When is `[Symbol.dispose]` called for a `using` variable?
**Answer:** At the end of the block in which it is declared, no matter if the block ends normally, with `return`, or with an exception.
:::

:::question Q6. Your framework needs `experimentalDecorators`. Can you use standard decorators in the same project?
**Answer:** Not in the same `tsconfig` project. The option changes how every `@` in it is compiled.
:::

:::exercise A `memoize` decorator
Cache results by the first argument, separately for each object.

**Solution**

```ts
function memoize<This extends object, Arg, R>(
  original: (this: This, arg: Arg) => R,
  _context: ClassMethodDecoratorContext<This>,
) {
  const caches = new WeakMap<This, Map<Arg, R>>();
  return function (this: This, arg: Arg): R {
    const cache = caches.get(this) ?? new Map<Arg, R>();
    caches.set(this, cache);
    if (!cache.has(arg)) cache.set(arg, original.call(this, arg));
    return cache.get(arg) as R;
  };
}

class Prices {
  lookups = 0;
  @memoize
  priceOf(name: string) {
    this.lookups++;
    return name.length * 10;
  }
}
const prices = new Prices();
console.log(prices.priceOf("pen"), prices.priceOf("pen"), prices.lookups);
```

```text
30 30 1
```

The `WeakMap` lets the cache disappear together with the object. The signature only fits methods with one argument, so the compiler refuses it on others.
:::

:::exercise A disposable timer
Write `timer(label)` for use with `using`, which logs a message when the block ends.

**Solution**

```ts
function timer(label: string, now: () => number = () => performance.now()): Disposable {
  const start = now();
  return { [Symbol.dispose]: () => console.log(`${label}: ${now() - start} ms`) };
}

let clock = 0;
function work() {
  using _t = timer("work", () => clock);
  clock += 12;
  console.log("working");
}
work();
```

```text
working
work: 12 ms
```

`Disposable` is a built-in interface. Injecting `now` makes the example predictable.
:::

:::exercise A typed fluent validator
Write a class `Text_` with chainable `min(n)`, `max(n)` and `matches(regex)`, plus a subclass `Password` with `strong()`. The order of the calls must not matter.

**Solution**

```ts
class Text_ {
  protected rules: ((s: string) => string | null)[] = [];
  protected add(ok: (s: string) => boolean, message: string): this {
    this.rules.push((s) => (ok(s) ? null : message));
    return this;
  }
  min(n: number) {
    return this.add((s) => s.length >= n, `at least ${n} characters`);
  }
  max(n: number) {
    return this.add((s) => s.length <= n, `at most ${n} characters`);
  }
  matches(pattern: RegExp, message: string) {
    return this.add((s) => pattern.test(s), message);
  }
  check(value: string): string[] {
    return this.rules.map((rule) => rule(value)).filter((m) => m !== null);
  }
}
class Password extends Text_ {
  strong() {
    return this.matches(/\d/, "a digit").matches(/[A-Z]/, "a capital letter");
  }
}
console.log(new Password().min(8).strong().max(20).check("abc"));
```

```text
[ 'at least 8 characters', 'a digit', 'a capital letter' ]
```

`add` returns `this`, and the other methods inherit that type by inference, so `.strong()` is available after `.min(8)`.
:::

:::remember
- Standard decorators need no configuration, and are different from `experimentalDecorators`.
- Type a method decorator with `This`, `Args` and `R`, so that the signature survives.
- Return `this` from chainable methods.
- A mixin is a function from class to class. Use it sparingly.
- `using` closes resources at the end of a block.
- Namespaces and triple-slash comments are for old code and `.d.ts` files.
:::
