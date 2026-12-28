# Functions

:::goals
- Write functions with parameters and return values
- Use default values, keyword arguments, *args and **kwargs
- Avoid the trap of mutable defaults
- Explain what happens when you pass a list to a function
- Write small functions that are easy to test
:::

## Give a piece of code a name

:::eli10 A coffee machine
You press one button. You do not care how the machine grinds and heats. You put something in (water, beans), and something comes out (coffee). Once the machine is built, everyone can use it, again and again. A function is such a machine.
:::

```python
def area(width, height):
    """Return the area of a rectangle."""
    return width * height

print(area(3, 4))
print(area(2, 2) + 10)
```

```text
12
14
```

- `width` and `height` are **parameters**: names for what comes in.
- `3` and `4` are **arguments**: the actual values.
- `return` ends the function and gives the result back.
- The text in three quotes is the **docstring**. `help(area)` shows it.

A function without `return` gives back `None`:

```python
def greet(name):
    print("Hello", name)

result = greet("Ana")
print(result)
```

```text
Hello Ana
None
```

:::warning print is not return
`print` shows something to a human. `return` hands a value to the program. A function that only prints cannot be used in a calculation. Let functions **return**, and print outside.
:::

## Keyword arguments and defaults

```python
def coffee(size="medium", milk=False, sugar=0):
    return f"{size} coffee, milk={milk}, sugar={sugar}"

print(coffee())
print(coffee("large"))
print(coffee(sugar=2, milk=True))
```

```text
medium coffee, milk=False, sugar=0
large coffee, milk=False, sugar=0
medium coffee, milk=True, sugar=2
```

With names, the call explains itself, and the order does not matter. Parameters with a default must come after those without.

## The famous trap: a list as default

```python
def add_item(item, basket=[]):       # wrong
    basket.append(item)
    return basket

print(add_item("apple"))
print(add_item("pear"))              # where does the apple come from?
```

```text
['apple']
['apple', 'pear']
```

The default is created **once**, when Python reads the `def`. All calls share it. The right way:

```python
def add_item(item, basket=None):
    if basket is None:
        basket = []
    basket.append(item)
    return basket

print(add_item("apple"), add_item("pear"))
```

```text
['apple'] ['pear']
```

## Any number of arguments

```python
def total(*numbers, currency="EUR", **extra):
    print("numbers:", numbers)
    print("extra:", extra)
    return f"{sum(numbers)} {currency}"

print(total(1, 2, 3, currency="USD", note="lunch"))

values = [4, 5]
options = {"currency": "GBP"}
print(total(*values, **options))     # unpack at the call
```

```text
numbers: (1, 2, 3)
extra: {'note': 'lunch'}
6 USD
numbers: (4, 5)
extra: {}
9 GBP
```

`*numbers` collects extra positional arguments in a tuple, and `**extra` collects extra named ones in a dictionary. At the call, the stars do the opposite: they spread a list or a dictionary out.

## Decide how arguments may be passed

```python
def transfer(amount, /, *, sender, receiver):
    return f"{amount}: {sender} -> {receiver}"

print(transfer(50, sender="Ana", receiver="Bo"))
print(transfer(50, "Ana", "Bo"))
```

```text
50: Ana -> Bo

TypeError: transfer() takes 1 positional argument but 3 were given
```

After `*`, arguments must be named. Here that prevents money from going the wrong way. Before `/`, they cannot be named, so you may rename them later.

## What does the function get?

:::eli10 Sharing the address of a house
You give a painter the address of your house, not a copy of the house. If the painter paints the door red, your door is red. If the painter moves to another house, your house stays as it is.
:::

```python
def change(items, number):
    items.append(4)      # changes the caller's list
    number += 1          # only moves the local name
    items = ["new"]      # only moves the local name
    return number

numbers = [1, 2, 3]
n = 10
change(numbers, n)
print(numbers, n)
```

```text
[1, 2, 3, 4] 10
```

The function gets the same object under a new name. If it **changes** a mutable object, the caller sees it. If it gives the name another value, the caller sees nothing. So either change the argument and return nothing, like `list.sort`, or return something new and change nothing, like `sorted`. Do not do both.

## Type hints

```python
def average(numbers: list[float]) -> float:
    return sum(numbers) / len(numbers)

print(average([1, 2, 6]))
```

```text
3.0
```

Hints say what the function expects. Python does **not** check them while running. Editors and tools such as mypy do. A whole chapter in volume 3 is about them.

## Several results

```python
def min_max(numbers):
    return min(numbers), max(numbers)

low, high = min_max([4, 1, 9])
print(low, high)
```

```text
1 9
```

## A function that calls itself

```python
def countdown(n):
    if n == 0:             # the end: without it, this never stops
        return ["Go!"]
    return [n] + countdown(n - 1)

print(countdown(3))

def total_size(folder):
    return sum(total_size(x) if isinstance(x, list) else x for x in folder)

print(total_size([10, [5, 5, [1]], 20]))
```

```text
[3, 2, 1, 'Go!']
41
```

This is **recursion**. It fits data that contains itself: folders in folders, comments under comments. For simple counting, a loop is better: Python stops after about 1,000 nested calls with a `RecursionError`.

:::tip Good functions
- One job. If you need "and" to describe it, make two.
- A verb as a name: `load_users`, `is_valid`, `send_mail`.
- Few parameters. More than four usually want to be one object.
- Return early for special cases, so that the main path is not indented.
- No hidden effects. A function named `get_total` should not send mail.
:::

## Practice

:::question Q1. What is the difference between a parameter and an argument?
**Answer:** A parameter is the name in the `def` line. An argument is the value that you pass at the call.
:::

:::question Q2. What does a function return without a return statement?
**Answer:** `None`.
:::

:::question Q3. Why is def f(items=[]) dangerous?
**Answer:** The list is created once, when the function is defined, and all calls share it. Use `items=None` and create the list inside.
:::

:::question Q4. A function gets a list and appends to it. Does the caller see it?
**Answer:** Yes. Both have the same list object. If the function assigns a new list to its parameter, the caller does not see that.
:::

:::question Q5. What does the single star in def f(a, *, b) mean?
**Answer:** Everything after it must be passed by name: `f(1, b=2)`. `f(1, 2)` is an error.
:::

:::exercise Password check
Write `problems(password)`, which returns a list of what is wrong: shorter than 10 characters, no digit, no capital letter. An empty list means that it is fine.

**Solution**

```python
def problems(password: str) -> list[str]:
    found = []
    if len(password) < 10:
        found.append("at least 10 characters")
    if not any(c.isdigit() for c in password):
        found.append("at least one digit")
    if not any(c.isupper() for c in password):
        found.append("at least one capital letter")
    return found

for p in ["cat", "Elephant2026"]:
    print(p, problems(p) or "ok")
```

```text
cat ['at least 10 characters', 'at least one digit', 'at least one capital letter']
Elephant2026 ok
```

Returning all problems is more useful than `False`: the user can repair everything at once.
:::

:::exercise Your own max
Write `biggest(*numbers, default=None)` that returns the largest number without `max`. Without numbers it returns the default.

**Solution**

```python
def biggest(*numbers, default=None):
    result = default
    for i, n in enumerate(numbers):
        if i == 0 or n > result:
            result = n
    return result

print(biggest(3, 9, 2), biggest(-5, -2), biggest(default=0))
```

```text
9 -2 0
```

Starting with 0 would be wrong for negative numbers. The first number must win without a comparison.
:::

:::remember
- Parameters in, `return` out. Without `return` you get `None`.
- Defaults are created once. Never use a list or dictionary as default.
- `*args` and `**kwargs` collect; the same stars at a call spread out.
- Functions get the object itself, not a copy.
- Small, one job, a clear name, no surprises.
:::
