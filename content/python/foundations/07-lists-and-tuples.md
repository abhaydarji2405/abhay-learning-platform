# Lists and Tuples

:::goals
- Create, read and change lists
- Sort in any order you want
- Write list comprehensions
- Explain copies, and why a list inside a list surprises people
- Choose between a list and a tuple
:::

## Lists keep things in order

:::eli10 A shopping list
You write things under each other. You can add one at the end, squeeze one in between, cross one out, or look at the third one. The order stays as you wrote it, and "milk" may stand there twice.
:::

```python
shopping = ["milk", "bread", "eggs"]
shopping.append("tea")            # at the end
shopping.insert(1, "butter")      # before position 1
shopping.remove("bread")          # the first one with this value
last = shopping.pop()             # take the last one out
shopping[0] = "oat milk"
print(shopping, last)
print(len(shopping), "eggs" in shopping, shopping.index("eggs"))
```

```text
['oat milk', 'butter', 'eggs'] tea
3 True 2
```

Slices work as with strings: `items[:2]`, `items[-1]`, `items[::-1]`. A list may mix types, but lists of one kind are easier to handle.

## Methods change the list and return nothing

```python
numbers = [3, 1, 2]
result = numbers.sort()
print(result, numbers)
```

```text
None [1, 2, 3]
```

`sort`, `append`, `reverse` and `extend` change the list itself and return `None`. `numbers = numbers.sort()` therefore destroys your list. This is one of the most frequent mistakes.

## Sorting

`sorted(x)` gives a new list. `x.sort()` changes the list. Both understand `key` and `reverse`:

```python
words = ["pear", "Fig", "banana", "kiwi"]
print(sorted(words))                     # capital letters come first
print(sorted(words, key=str.lower))
print(sorted(words, key=len, reverse=True))

people = [("Ana", 31), ("Bo", 25), ("Cy", 31)]
print(sorted(people, key=lambda p: (-p[1], p[0])))   # oldest first, then by name
```

```text
['Fig', 'banana', 'kiwi', 'pear']
['banana', 'Fig', 'kiwi', 'pear']
['banana', 'pear', 'kiwi', 'Fig']
[('Ana', 31), ('Cy', 31), ('Bo', 25)]
```

`key` is a function. Python calls it once for each item and compares the results. A tuple as a key means "first by this, then by that".

:::note Stable sorting
Items with an equal key keep their old order. So you can sort by name first and by age afterwards, and people of the same age stay sorted by name.
:::

## List comprehensions

:::eli10 A small factory line
Things come in on one side, each one is changed, the bad ones are thrown away, and a new row comes out on the other side. The old row stays as it was.
:::

```python
prices = [5, 20, 12, 8]
with_tax = [round(p * 1.2, 2) for p in prices]
cheap = [p for p in prices if p < 10]
print(with_tax, cheap)
print([(x, y) for x in "ab" for y in (1, 2)])
```

```text
[6.0, 24.0, 14.4, 9.6] [5, 8]
[('a', 1), ('a', 2), ('b', 1), ('b', 2)]
```

Read it as: **what** — **for each** — **if**. When it no longer fits on one line, write a normal loop.

## Copies

```python
a = [1, 2, 3]
b = a            # the same list, second name
c = a.copy()     # a new list (also: a[:] or list(a))
a.append(4)
print(b, c)
```

```text
[1, 2, 3, 4] [1, 2, 3]
```

`copy` only copies the outer list. Inner lists are shared:

```python
import copy

week = [["maths"], ["art"]]
shallow = week.copy()
deep = copy.deepcopy(week)
week[0].append("music")
print(shallow)
print(deep)
```

```text
[['maths', 'music'], ['art']]
[['maths'], ['art']]
```

```mermaid
flowchart LR
  W["week"] --> L1["outer list"]
  S["shallow copy"] --> L2["another outer list"]
  L1 --> M["the same inner list"]
  L2 --> M
```

The same thing happens with `*`:

```python
wrong = [[0] * 3] * 2             # two names for ONE row
right = [[0] * 3 for _ in range(2)]
wrong[0][0] = 9
right[0][0] = 9
print(wrong)
print(right)
```

```text
[[9, 0, 0], [9, 0, 0]]
[[9, 0, 0], [0, 0, 0]]
```

## Tuples: lists that are finished

A **tuple** has round brackets and cannot be changed. Use it for a fixed group in which each place has a meaning: a point, a date, a row of a table.

```python
point = (3, 7)
x, y = point               # unpacking
first, *middle, last = [1, 2, 3, 4, 5]
print(x, y, first, middle, last)
single = (5,)              # the comma makes the tuple, not the brackets
print(type(single).__name__, type((5)).__name__)
point[0] = 4
```

```text
3 7 1 [2, 3, 4] 5
tuple int

TypeError: 'tuple' object does not support item assignment
```

Functions return several values as a tuple. Tuples can be keys of a dictionary; lists cannot.

| | List | Tuple |
|---|---|---|
| Can change | yes | no |
| Typical use | many things of one kind | few things with different meanings |
| Example | all prices | one price with currency |
| Key in a dictionary | no | yes, if everything in it is immutable |

## Lists as stacks and queues

```python
from collections import deque

stack = []
stack.append("a"); stack.append("b")
print(stack.pop())         # last in, first out

queue = deque(["Ana", "Bo"])
queue.append("Cy")
print(queue.popleft())     # first in, first out
```

```text
b
Ana
```

:::concept What is fast and what is slow
A list is one row of places in memory, each with the address of an object.

| Operation | Cost |
|---|---|
| `items[i]`, `append`, `pop()` | always fast |
| `x in items`, `remove`, `index` | looks at each item: slow for long lists |
| `insert(0, x)`, `pop(0)` | moves everything by one place: slow |

For many "is it in there?" questions use a set, and for work at both ends use a `deque`.
:::

## Practice

:::question Q1. What is wrong with numbers = numbers.sort()?
**Answer:** `sort` changes the list and returns `None`, so `numbers` is `None` afterwards. Write `numbers.sort()` alone, or `numbers = sorted(numbers)`.
:::

:::question Q2. a = [1]; b = a; b.append(2). What is a?
**Answer:** `[1, 2]`. Both names belong to the same list. `b = a.copy()` would make a second list.
:::

:::question Q3. What is a shallow copy?
**Answer:** A new outer list with the same inner objects. A change inside an inner list is visible in both. `copy.deepcopy` copies the inner objects as well.
:::

:::question Q4. When is a tuple better than a list?
**Answer:** For a small fixed group with a meaning for each place, such as `(latitude, longitude)`, as a dictionary key, and to show that nothing should change.
:::

:::question Q5. Why is pop(0) slow on a long list?
**Answer:** All other items move one place to the front. `deque.popleft()` does not need to move anything.
:::

:::exercise Top three
From these scores, print the names of the three best players, best first: Ana 71, Bo 88, Cy 95, Di 88, Ed 60. Equal scores are ordered by name.

**Solution**

```python
scores = [("Ana", 71), ("Bo", 88), ("Cy", 95), ("Di", 88), ("Ed", 60)]
best = sorted(scores, key=lambda s: (-s[1], s[0]))[:3]
print([name for name, _ in best])
```

```text
['Cy', 'Bo', 'Di']
```

The minus turns the order around for the number only, while names stay alphabetical.
:::

:::exercise Turn a table around
Rows become columns: `[[1, 2, 3], [4, 5, 6]]` becomes `[[1, 4], [2, 5], [3, 6]]`.

**Solution**

```python
table = [[1, 2, 3], [4, 5, 6]]
print([list(column) for column in zip(*table)])
```

```text
[[1, 4], [2, 5], [3, 6]]
```

`*table` hands over each row as its own argument, so `zip` takes the first of each row, then the second, and so on.
:::

:::exercise Remove duplicates, keep the order

**Solution**

```python
names = ["Bo", "Ana", "Bo", "Cy", "Ana"]
print(list(dict.fromkeys(names)))
```

```text
['Bo', 'Ana', 'Cy']
```

A dictionary keeps each key once, in the order of its first appearance. `set(names)` would lose the order.
:::

:::remember
- Lists change, tuples do not.
- Methods such as `sort` and `append` return `None`.
- `sorted(items, key=…)` sorts by anything.
- `[f(x) for x in items if test(x)]` builds a new list.
- `b = a` is not a copy, and `copy()` copies only the outer list.
:::
