# Scope, Closures and Functions as Values

:::goals
- Say where a name is known and where it is not
- Use global and nonlocal, and know why you rarely should
- Pass functions to other functions
- Write lambdas in the right places
- Understand closures
:::

## Where is a name known?

:::eli10 Rooms in a house
A toy in your room can be used in your room. Things in the living room can be used by everyone in the house. If you look for scissors, you search your room first, then the living room, then you ask the neighbours.
:::

Python looks for a name in this order, called **LEGB**:

1. **L**ocal: inside the current function
2. **E**nclosing: functions around it
3. **G**lobal: the file
4. **B**uilt-in: `print`, `len` and so on

```python
colour = "blue"               # global

def outer():
    size = 5                  # enclosing for inner
    def inner():
        shape = "circle"      # local
        return colour, size, shape
    return inner()

print(outer())
```

```text
('blue', 5, 'circle')
```

Names inside a function disappear when it ends:

```python
def f():
    secret = 42

f()
print(secret)
```

```text
NameError: name 'secret' is not defined
```

`if`, `for` and `while` do **not** make a new room. A name that is created in a loop still exists after it.

## Assigning makes a name local

```python
counter = 0

def increase():
    counter = counter + 1

increase()
```

```text
UnboundLocalError: cannot access local variable 'counter' where it is not associated with a value
```

Because the function assigns to `counter`, Python treats the name as local in the **whole** function. On the right side it has no value yet.

`global counter` would fix it. But functions that change global names are hard to test and to understand: you cannot see from the call what will change. Better: take it in, and give it back.

```python
def increase(counter):
    return counter + 1

counter = increase(0)
print(counter)
```

```text
1
```

:::warning Do not hide built-ins
`list = [1, 2]` works, and later `list("abc")` fails, because your name covers Python's. The same goes for `id`, `type`, `sum`, `input`, `max` and `file` names like `random.py`.
:::

## Functions are values

A function is an object like a number or a list. Without brackets you talk **about** it. With brackets you **call** it.

```python
def shout(text):
    return text.upper() + "!"

speak = shout                 # no brackets: nothing is called
print(speak("hello"))

actions = {"shout": shout, "count": len}
print(actions["count"]("hello"))

def twice(f, value):
    return f(f(value))

print(twice(shout, "hey"))
```

```text
HELLO!
5
HEY!!
```

A dictionary of functions often replaces a long chain of `if` and `elif`.

## lambda: a small function without a name

```python
people = [{"name": "Bo", "age": 25}, {"name": "Ana", "age": 31}]
print(sorted(people, key=lambda p: p["age"])[0]["name"])
print(max(["fig", "banana", "kiwi"], key=lambda w: len(w)))
```

```text
Bo
banana
```

`lambda p: p["age"]` is a function that takes `p` and returns `p["age"]`. It can hold only one expression. Use it where a small function is needed once, mostly as `key`. If you want to give it a name, write `def`.

## Closures: functions with a memory

:::eli10 A backpack
A child leaves home with a backpack. Home is far away now, but everything in the backpack is still there. A function that is created inside another function takes the names it needs along in its backpack.
:::

```python
def make_counter(start=0):
    count = start
    def next_number():
        nonlocal count        # change the name in the function around us
        count += 1
        return count
    return next_number

tickets = make_counter()
orders = make_counter(100)
print(tickets(), tickets(), orders(), tickets())
```

```text
1 2 101 3
```

`make_counter` has long ended, but `count` lives on, because the inner function still needs it. Each call of `make_counter` packs a new backpack. `nonlocal` is only needed when you **assign**; reading works without it.

A useful example, a function that makes functions:

```python
def discount(percent):
    def apply(price):
        return round(price * (1 - percent / 100), 2)
    return apply

student = discount(20)
vip = discount(50)
print(student(9.99), vip(9.99))
```

```text
7.99 5.0
```

:::warning Closures keep the name, not the value
```python
functions = [lambda: i for i in range(3)]
print([f() for f in functions])
fixed = [lambda i=i: i for i in range(3)]
print([f() for f in fixed])
```

```text
[2, 2, 2]
[0, 1, 2]
```

All three functions look at the same `i`, and after the loop it is 2. The default value `i=i` is calculated at once and freezes it.
:::

## map, filter and their modern form

```python
numbers = [1, 2, 3, 4]
print(list(map(lambda n: n * n, numbers)))
print(list(filter(lambda n: n % 2, numbers)))
print([n * n for n in numbers if n % 2])     # usually nicer
```

```text
[1, 4, 9, 16]
[1, 3]
[1, 9]
```

## Practice

:::question Q1. In which order does Python look for a name?
**Answer:** Local, enclosing functions, global (the file), built-in. The first hit wins. If there is none, you get a `NameError`.
:::

:::question Q2. Why does counter = counter + 1 inside a function fail for a global counter?
**Answer:** The assignment makes `counter` local for the whole function. The right side then reads a local name that has no value yet: `UnboundLocalError`.
:::

:::question Q3. What is the difference between f and f()?
**Answer:** `f` is the function itself, which can be stored or passed on. `f()` calls it and gives the result.
:::

:::question Q4. What is a closure?
**Answer:** A function together with the names from the function around it that it still needs. These names stay alive as long as the inner function does.
:::

:::question Q5. When should you use a lambda?
**Answer:** For a tiny function that is used in one place, such as the `key` of `sorted`. Everything longer or used twice deserves a `def` with a name.
:::

:::exercise A calculator without if
Write `calculate(a, sign, b)` for `+ - * /` with a dictionary. An unknown sign raises a `ValueError`.

**Solution**

```python
import operator

OPERATIONS = {"+": operator.add, "-": operator.sub, "*": operator.mul, "/": operator.truediv}

def calculate(a, sign, b):
    if sign not in OPERATIONS:
        raise ValueError(f"Unknown sign: {sign}")
    return OPERATIONS[sign](a, b)

print(calculate(6, "*", 7), calculate(1, "/", 4))
print(calculate(2, "?", 2))
```

```text
42 0.25

ValueError: Unknown sign: ?
```

A new operation is one more line in the dictionary. The module `operator` has the usual signs as functions.
:::

:::exercise A function that remembers
Write `once(f)`: the returned function calls `f` only the first time, and later returns the stored result.

**Solution**

```python
def once(f):
    done = False
    result = None
    def wrapper():
        nonlocal done, result
        if not done:
            result = f()
            done = True
        return result
    return wrapper

def load():
    print("loading…")
    return {"theme": "dark"}

settings = once(load)
print(settings())
print(settings())
```

```text
loading…
{'theme': 'dark'}
{'theme': 'dark'}
```

"loading…" appears once. This idea, a function that wraps another function, is called a decorator. Volume 3 has a chapter about it.
:::

:::remember
- Names are searched in the order local, enclosing, global, built-in.
- Assigning inside a function makes a local name. Prefer parameters and return values to `global`.
- Functions are values: store them, pass them, return them.
- `lambda` is for tiny one-time functions.
- A closure remembers the names around it, not a copy of their values.
:::
