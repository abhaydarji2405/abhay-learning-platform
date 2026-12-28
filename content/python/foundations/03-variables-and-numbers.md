# Variables and Numbers

:::goals
- Store values under names and change them
- Explain why a variable is a label and not a box
- Calculate with whole numbers and decimal numbers
- Avoid the classic trap with 0.1 + 0.2
- Convert between text and numbers
:::

## Variables

:::eli10 Name tags
Imagine a balloon on a string. You tie a name tag to it: "mine". Now you can say "mine" and everyone knows which balloon. You can tie the same tag to another balloon later. You can also tie two tags to one balloon. A variable is a name tag, not a box.
:::

```python
age = 12
name = "Lena"
age = age + 1      # calculate the right side first, then move the name tag
print(name, "is", age)
```

```text
Lena is 13
```

`=` does not mean "is equal". It means "give this name to the value on the right".

Rules for names: letters, digits and `_`, not starting with a digit, and capital letters matter (`age` and `Age` are different). Python people write `first_name`, not `firstName`. Constants that never change are written `MAX_SIZE`.

## Two names, one value

```python
a = [1, 2]
b = a           # a second name for the same list
b.append(3)
print(a)
print(a is b)   # is it the same object?
```

```text
[1, 2, 3]
True
```

`b = a` copied nothing. Both names point to one list, so a change is visible through both. For numbers and text you never notice this, because they cannot be changed: `age + 1` creates a new number.

```mermaid
flowchart LR
  a["name a"] --> L["list 1, 2, 3"]
  b["name b"] --> L
```

:::concept Mutable and immutable
Objects that can change are **mutable**: lists, dictionaries, sets. Objects that cannot are **immutable**: numbers, strings, `True`, `None`, tuples. This single difference explains most "why did my value change?" surprises. We come back to it in the chapters about lists and functions.
:::

## Types

Each value has a **type**. The name does not.

```python
for value in [42, 3.5, "42", True, None]:
    print(repr(value), type(value).__name__)
```

```text
42 int
3.5 float
'42' str
True bool
None NoneType
```

`int` is a whole number, `float` a decimal number, `str` text, `bool` yes or no, and `None` means "nothing here".

## Calculating

```python
print(7 + 2, 7 - 2, 7 * 2)
print(7 / 2)     # division always gives a float
print(7 // 2)    # how many whole times does 2 fit?
print(7 % 2)     # what is left over?
print(7 ** 2)    # to the power of
print(2 + 3 * 4, (2 + 3) * 4)
```

```text
9 5 14
3.5
3
1
49
14 20
```

`//` and `%` belong together. They answer many everyday questions:

```python
minutes = 135
print(minutes // 60, "h", minutes % 60, "min")
print(10 % 2 == 0)    # even?
print(divmod(135, 60))
```

```text
2 h 15 min
True
(2, 15)
```

There is a short form for "change and store":

```python
score = 10
score += 5     # the same as score = score + 5
score *= 2
print(score)
```

```text
30
```

## Whole numbers have no limit

Many languages stop at about 9 quintillion. Python's `int` grows as needed:

```python
print(2 ** 100)
people = 8_200_000_000    # _ makes long numbers readable
print(people)
```

```text
1267650600228229401496703205376
8200000000
```

## Decimal numbers are not exact

:::eli10 A third of a cake in numbers
Try to write one third as 0.333… You can never finish, so you stop somewhere. Computers count with only 0 and 1. For them, even 0.1 never ends, so they stop somewhere too. The tiny rest that is cut off shows up in the result.
:::

```python
print(0.1 + 0.2)
print(0.1 + 0.2 == 0.3)
print(round(0.1 + 0.2, 2) == 0.3)
```

```text
0.30000000000000004
False
True
```

This is not a Python bug. Every language with this kind of number does it. Two rules help:

- Never compare floats with `==`. Use `math.isclose`.
- Never use floats for money. Count in cents as `int`, or use `Decimal`.

```python
import math
from decimal import Decimal

print(math.isclose(0.1 + 0.2, 0.3))
print(Decimal("0.10") + Decimal("0.20"))   # note the quotes
print(1999 + 501, "cents")
```

```text
True
0.30
2500 cents
```

:::warning Rounding can surprise you
`round(2.5)` is 2 and `round(3.5)` is 4: Python rounds a half to the **even** neighbour. That is fair in statistics, but not what you learned at school. For invoices, use `Decimal` with an explicit rule.
:::

## Converting

```python
print(int("42") + 1)
print(float("3.5"))
print(str(42) + "!")
print(int(3.99))        # cuts off, does not round
print(int("ff", 16))    # text in base 16
```

```text
43
3.5
42!
3
255
```

Python does not mix text and numbers for you. That is a good thing: a guess would hide mistakes.

```python
print("Age: " + 42)
```

```text
TypeError: can only concatenate str (not "int") to str
```

## Useful helpers

```python
import math

print(abs(-5), min(3, 1, 2), max(3, 1, 2), sum([1, 2, 3]))
print(round(3.14159, 2))
print(math.sqrt(16), math.floor(3.7), math.ceil(3.2), math.pi)
```

```text
5 1 3 6
3.14
4.0 3 4 3.141592653589793
```

## Several names at once

```python
x, y = 3, 7
x, y = y, x        # swap without a helper variable
print(x, y)
```

```text
7 3
```

## Practice

:::question Q1. What does b = a do when a is a list?
**Answer:** It gives the same list a second name. Nothing is copied. Changing the list through `b` is visible through `a`.
:::

:::question Q2. What are 17 // 5 and 17 % 5?
**Answer:** 3 and 2. Five fits three whole times into 17, and 2 is left over. Together: 3 × 5 + 2 = 17.
:::

:::question Q3. Why is 0.1 + 0.2 == 0.3 false?
**Answer:** 0.1, 0.2 and 0.3 cannot be stored exactly in base two. Each has a tiny error, and the errors do not cancel out. Compare with `math.isclose`.
:::

:::question Q4. What is the difference between int(3.99) and round(3.99)?
**Answer:** `int` cuts off everything after the point and gives 3. `round` goes to the nearest whole number and gives 4.
:::

:::question Q5. How should you store a price of 19.99?
**Answer:** As whole cents (`1999`) or as `Decimal("19.99")`. A float would collect rounding errors.
:::

:::question Q6. Why does Decimal("0.1") have quotes?
**Answer:** `Decimal(0.1)` first creates the inexact float and then copies its error. With the text, `Decimal` gets exactly one tenth.
:::

:::exercise Change machine
A drink costs 1.35 and the customer pays with 5.00. Work in cents. Print how many 2-euro, 1-euro, 50-, 20-, 10- and 5-cent coins they get back.

**Solution**

```python
rest = 500 - 135
for coin in [200, 100, 50, 20, 10, 5]:
    count = rest // coin
    rest = rest % coin
    if count:
        print(count, "x", coin / 100)
print("left over:", rest)
```

```text
1 x 2.0
1 x 1.0
1 x 0.5
1 x 0.1
1 x 0.05
left over: 0
```

`//` says how many coins fit, and `%` says how much is still to pay. Cents as `int` keep everything exact.
:::

:::exercise Seconds to a clock
Turn 9876 seconds into hours, minutes and seconds.

**Solution**

```python
seconds = 9876
hours, rest = divmod(seconds, 3600)
minutes, secs = divmod(rest, 60)
print(f"{hours}:{minutes:02}:{secs:02}")
```

```text
2:44:36
```

`divmod` gives both results at once. `:02` means "at least two digits, filled with zeros"; the next chapter explains it.
:::

:::remember
- A variable is a name for an object. `=` moves the name; it never copies the object.
- `/` gives a float, `//` the whole part, `%` the rest.
- `int` has no size limit. `float` is not exact.
- Money: whole cents or `Decimal("…")`, never `float`.
- Convert with `int()`, `float()` and `str()`. Python never guesses.
:::
