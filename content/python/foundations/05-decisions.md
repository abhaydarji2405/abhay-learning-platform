# Decisions: if, and, or, match

:::goals
- Compare values and combine conditions
- Write if, elif and else
- Know what counts as true and false in Python
- Tell == and is apart
- Use match for several shapes of data
:::

## Yes or no

:::eli10 The doorman
A doorman asks one question: "Do you have a ticket?" Yes: you go in. No: you go home. A computer decides everything like that, with many small yes-or-no questions.
:::

```python
print(5 > 3, 5 == 3, 5 != 3, 5 >= 5)
print("apple" < "banana")     # alphabetical
print(1 < 5 < 10)             # both must be true
```

```text
True False True True
True
True
```

`==` asks "are they equal?". `=` gives a name. The answer is a `bool`: `True` or `False`, with a capital letter.

## if, elif, else

```python
temperature = 18

if temperature > 30:
    print("Swimming")
elif temperature > 15:
    print("A walk")
else:
    print("Stay inside")
```

```text
A walk
```

Python tests from top to bottom and takes the **first** one that is true. So the order matters: put the strictest test first.

```mermaid
flowchart TD
  A["over 30?"] -- yes --> S["Swimming"]
  A -- no --> B["over 15?"]
  B -- yes --> W["A walk"]
  B -- no --> I["Stay inside"]
```

## and, or, not

```python
age = 15
with_parent = True

print(age >= 18 or with_parent)
print(age >= 18 and with_parent)
print(not with_parent)
print((age >= 12 and with_parent) or age >= 18)
```

```text
True
False
False
True
```

`and` is stronger than `or`, like `*` before `+`. Use brackets anyway: the next reader will thank you.

Python stops as soon as the answer is clear. This is called **short circuit**, and it protects you:

```python
basket = []
if len(basket) > 0 and basket[0] == "apple":
    print("An apple first")
else:
    print("No apple first")
```

```text
No apple first
```

The second part would fail for an empty list. It is never tried.

## Truthy and falsy

Every value can be used as a condition. These count as false: `False`, `None`, `0`, `0.0`, `""`, `[]`, `{}`, `set()`. Everything else counts as true.

```python
for value in [0, 1, "", "0", [], [0], None]:
    print(repr(value), bool(value))
```

```text
0 False
1 True
'' False
'0' True
[] False
[0] True
None False
```

So write `if names:` and not `if len(names) > 0:`.

:::warning Zero is a value too
`if discount:` is false for a discount of 0. If 0 is allowed and only "missing" matters, ask precisely: `if discount is not None:`.
:::

`and` and `or` return one of their values, not just `True` or `False`:

```python
name = ""
print(name or "Guest")
print(None or 0 or "last")
```

```text
Guest
last
```

## == or is?

:::eli10 Twins
Two twins look the same. Are they equal? Yes. Are they the same person? No. `==` asks "do they look the same?", and `is` asks "is it the same one?".
:::

```python
a = [1, 2]
b = [1, 2]
print(a == b)
print(a is b)
```

```text
True
False
```

Use `is` only for `None`, `True`, `False` and special single objects. For everything else use `==`.

## A decision inside a line

```python
age = 20
label = "adult" if age >= 18 else "child"
print(label)
```

```text
adult
```

This is fine for short choices. With more than one condition, use normal `if` lines.

## Membership

```python
colour = "green"
if colour in ("red", "green", "blue"):
    print("A base colour")
```

```text
A base colour
```

:::warning The most famous wrong condition
`if colour == "red" or "green":` is always true. Python reads it as `(colour == "red") or ("green")`, and a non-empty text counts as true. Write `colour in ("red", "green")`.
:::

## match: compare the shape

`match` compares a value with patterns. It is more than a chain of `elif`, because a pattern can also take the value apart.

```python
def handle(command):
    match command.split():
        case ["go", ("north" | "south") as direction]:
            return f"You walk {direction}"
        case ["take", item]:
            return f"You take the {item}"
        case ["say", *words] if words:
            return "You say: " + " ".join(words)
        case []:
            return "Say something"
        case _:
            return "I do not understand"

for c in ["go north", "take lamp", "say hello there", "", "fly"]:
    print(handle(c))
```

```text
You walk north
You take the lamp
You say: hello there
Say something
I do not understand
```

- `["take", item]` matches a list of two whose first part is `"take"`, and puts the second into `item`.
- `|` means "or", `*words` collects the rest, and `if` adds a condition.
- `_` matches everything, like `else`.

It works well with dictionaries, for example data from a web service:

```python
event = {"type": "payment", "amount": 250, "currency": "EUR"}

match event:
    case {"type": "payment", "amount": int(amount)} if amount > 100:
        print("Large payment:", amount)
    case {"type": "payment"}:
        print("Payment")
    case {"type": other}:
        print("Unknown event", other)
```

```text
Large payment: 250
```

:::warning A plain name catches everything
`case limit:` does not compare with your variable `limit`. It matches anything and stores it in `limit`. Compare with fixed values, with a dotted name such as `Color.RED`, or with an `if` after the pattern.
:::

## Practice

:::question Q1. What is the difference between = and ==?
**Answer:** `=` gives a name to a value. `==` asks whether two values are equal and answers `True` or `False`.
:::

:::question Q2. Why is if x == "a" or "b" always true?
**Answer:** The right side is the text `"b"` alone, and a non-empty text counts as true. Correct: `if x in ("a", "b")`.
:::

:::question Q3. Which of these are false in an if: 0, "0", [], [0], None?
**Answer:** `0`, `[]` and `None`. The text `"0"` and the list `[0]` are not empty, so they count as true.
:::

:::question Q4. When do you use is?
**Answer:** For `None` (`if x is None`) and other single objects. It asks for the same object, not for equal contents.
:::

:::question Q5. Two elif conditions are both true. Which block runs?
**Answer:** Only the first one. After it, Python leaves the whole `if` statement.
:::

:::exercise Ticket price
Under 6: free. 6 to 17: 5. 18 to 64: 12. From 65: 8. On Wednesdays, everyone pays at most 5. Write a function `price(age, weekday)`.

**Solution**

```python
def price(age, weekday):
    if age < 6:
        base = 0
    elif age < 18:
        base = 5
    elif age < 65:
        base = 12
    else:
        base = 8
    return min(base, 5) if weekday == "Wednesday" else base

print(price(4, "Monday"), price(30, "Monday"), price(30, "Wednesday"), price(70, "Friday"))
```

```text
0 12 5 8
```

Each `elif` only needs one comparison, because the earlier tests already removed the smaller ages. `min` expresses "at most 5".
:::

:::exercise Leap year
A year is a leap year if it can be divided by 4, but not if it can be divided by 100, unless it can be divided by 400.

**Solution**

```python
def is_leap(year):
    return year % 4 == 0 and (year % 100 != 0 or year % 400 == 0)

print([y for y in (1900, 2000, 2023, 2024, 2100) if is_leap(y)])
```

```text
[2000, 2024]
```

The function returns the condition itself. `if condition: return True else: return False` would say the same in four lines.
:::

:::remember
- `if`, `elif`, `else`: the first true test wins.
- Empty things, zero and `None` count as false.
- Use `==` for equal values, and `is` only for `None` and friends.
- `x in (…)` replaces a chain of `or`.
- `match` compares the shape of data and takes it apart.
:::
