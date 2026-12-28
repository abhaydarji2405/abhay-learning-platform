# Dictionaries and Sets

:::goals
- Store and find values by key
- Handle missing keys without errors
- Count and group data
- Use sets to compare groups
- Explain why looking up a key is so fast
:::

## Dictionaries: look it up

:::eli10 A phone book
You want Ana's number. You do not read the whole book. You go to "Ana", and there it is. The name is the key, and the number is the value. Each key exists only once.
:::

```python
phone = {"Ana": 5551, "Bo": 5552}
print(phone["Ana"])
phone["Cy"] = 5553        # add
phone["Ana"] = 9999       # change
del phone["Bo"]           # remove
print(phone, len(phone))
print("Ana" in phone, 9999 in phone)   # "in" looks at keys
```

```text
5551
{'Ana': 9999, 'Cy': 5553} 2
True False
```

A dictionary remembers the order in which keys were added.

## Missing keys

```python
phone = {"Ana": 5551}
print(phone.get("Zoe"))            # None instead of an error
print(phone.get("Zoe", "unknown"))
print(phone["Zoe"])
```

```text
None
unknown

KeyError: 'Zoe'
```

Use `d[key]` when the key **must** be there: an error is then helpful. Use `get` when it may be missing.

## Walking through

```python
stock = {"apple": 3, "pear": 0, "fig": 7}
for fruit, count in stock.items():
    print(f"{fruit:<6} {count}")
print(list(stock), list(stock.values()))
print({f: c for f, c in stock.items() if c > 0})   # dict comprehension
print(max(stock, key=stock.get))                   # the key with the biggest value
```

```text
apple  3
pear   0
fig    7
['apple', 'pear', 'fig'] [3, 0, 7]
{'apple': 3, 'fig': 7}
fig
```

## Counting and grouping

These two patterns appear in almost every program:

```python
from collections import Counter, defaultdict

text = "the cat and the dog and the bird"
counts = {}
for word in text.split():
    counts[word] = counts.get(word, 0) + 1
print(counts)
print(Counter(text.split()).most_common(2))   # the same, ready-made

people = [("Ana", "Rome"), ("Bo", "Oslo"), ("Cy", "Rome")]
by_city = defaultdict(list)                   # a missing key starts as an empty list
for name, city in people:
    by_city[city].append(name)
print(dict(by_city))
```

```text
{'the': 3, 'cat': 1, 'and': 2, 'dog': 1, 'bird': 1}
[('the', 3), ('and', 2)]
{'Rome': ['Ana', 'Cy'], 'Oslo': ['Bo']}
```

## Dictionaries in dictionaries

Data from the internet usually looks like this:

```python
user = {
    "name": "Ana",
    "address": {"city": "Rome", "zip": "00100"},
    "tags": ["admin", "beta"],
}
print(user["address"]["city"], user["tags"][0])
print(user.get("company", {}).get("name", "no company"))
```

```text
Rome admin
no company
```

## Merging

```python
defaults = {"colour": "blue", "size": 10}
chosen = {"size": 12}
print(defaults | chosen)              # the right side wins
print({**defaults, "bold": True})     # older spelling, still common
```

```text
{'colour': 'blue', 'size': 12}
{'colour': 'blue', 'size': 10, 'bold': True}
```

## What can be a key?

Anything that never changes: text, numbers, tuples, `frozenset`. Not lists or dictionaries.

```python
board = {(0, 0): "rook", (0, 1): "knight"}
print(board[(0, 1)])
board[[0, 2]] = "bishop"
```

```text
knight

TypeError: cannot use 'list' as a dict key (unhashable type: 'list')
```

## Why a dictionary is fast

Python turns each key into a number, its **hash**. The hash says in which drawer the value lies. So Python opens one drawer and does not search all of them. That takes the same time for ten keys and for ten million. If a key could change, its hash would change too, and it would lie in the wrong drawer. That is why keys must be immutable (the exact word is *hashable*).

```mermaid
flowchart LR
  K["key: Ana"] --> H["hash: a big number"] --> D["drawer number 5"] --> V["value: 5551"]
```

## Sets: each thing once

:::eli10 A guest list
Your name is on the list or not. Being on it twice makes no sense, and nobody asks for the order.
:::

```python
colours = {"red", "blue", "red"}
print(len(colours), "red" in colours)
colours.add("green")
colours.discard("blue")
print(sorted(colours))
print(sorted(set([3, 1, 3, 2, 1])))
```

```text
2 True
['green', 'red']
[1, 2, 3]
```

`{}` is an empty **dictionary**. An empty set is `set()`.

Sets answer questions about two groups:

```python
football = {"Ana", "Bo", "Cy"}
chess = {"Bo", "Di"}
print(sorted(football & chess))    # in both
print(sorted(football | chess))    # in at least one
print(sorted(football - chess))    # only football
print(sorted(football ^ chess))    # in exactly one
print({"Bo"} <= football)          # is it a part of?
```

```text
['Bo']
['Ana', 'Bo', 'Cy', 'Di']
['Ana', 'Cy']
['Ana', 'Cy', 'Di']
True
```

Sets have the same drawers as dictionaries, so `x in big_set` is fast. This matters more than you may think:

```python
import timeit

numbers = list(range(20_000))
as_set = set(numbers)
slow = timeit.timeit(lambda: 19_999 in numbers, number=200)
fast = timeit.timeit(lambda: 19_999 in as_set, number=200)
print("The set is more than 50 times faster:", slow > 50 * fast)
```

```text
The set is more than 50 times faster: True
```

:::note frozendict in Python 3.15
Python 3.15 adds a dictionary that cannot change. It can be a key itself and is safe to share.

```python local
settings = frozendict(host="localhost", port=8000)
print(settings["port"])
settings["port"] = 9000
```

```text
8000

TypeError: 'frozendict' object does not support item assignment
```
:::

## Which one do I take?

| Question | Take |
|---|---|
| Many things in an order? | list |
| A small fixed group? | tuple |
| Find something by a name or number? | dictionary |
| Only "is it there?" or "without duplicates"? | set |

## Practice

:::question Q1. What is the difference between d["x"] and d.get("x")?
**Answer:** With a missing key, `d["x"]` raises a `KeyError`, and `d.get("x")` returns `None`, or the default that you give as the second value.
:::

:::question Q2. Why can a list not be a key?
**Answer:** A list can change. Its hash would change as well, and the value could not be found again. Use a tuple.
:::

:::question Q3. How do you create an empty set?
**Answer:** `set()`. `{}` creates an empty dictionary.
:::

:::question Q4. You ask "is this ID in the collection?" a million times. List or set?
**Answer:** A set. It goes directly to the right drawer. A list compares item after item.
:::

:::question Q5. What does "in" check in a dictionary?
**Answer:** The keys. For values, write `value in d.values()`, which has to look at all of them.
:::

:::exercise Letter counter
Count the letters in "Mississippi" without a difference between capital and small letters. Print them sorted by count, then by letter.

**Solution**

```python
from collections import Counter

counts = Counter("Mississippi".lower())
for letter, n in sorted(counts.items(), key=lambda p: (-p[1], p[0])):
    print(letter, n)
```

```text
i 4
s 4
p 2
m 1
```
:::

:::exercise Compare two shopping lists
Yesterday: milk, eggs, tea. Today: eggs, bread, tea. What is new, what is gone, what stayed?

**Solution**

```python
yesterday = {"milk", "eggs", "tea"}
today = {"eggs", "bread", "tea"}
print("new:", today - yesterday)
print("gone:", yesterday - today)
print("stayed:", sorted(today & yesterday))
```

```text
new: {'bread'}
gone: {'milk'}
stayed: ['eggs', 'tea']
```

Programs use the same trick to find out which files were added or deleted.
:::

:::exercise Turn a dictionary around
From `{"Ana": "Rome", "Bo": "Oslo", "Cy": "Rome"}` make a dictionary from city to a list of names.

**Solution**

```python
home = {"Ana": "Rome", "Bo": "Oslo", "Cy": "Rome"}
cities = {}
for name, city in home.items():
    cities.setdefault(city, []).append(name)
print(cities)
```

```text
{'Rome': ['Ana', 'Cy'], 'Oslo': ['Bo']}
```

`setdefault` returns the value and first stores the default if the key is missing. Simply swapping keys and values would lose Ana, because "Rome" can exist only once as a key.
:::

:::remember
- A dictionary finds a value by its key, no matter how big it is.
- `get` for keys that may be missing, `[]` for keys that must be there.
- Loop with `.items()`. Count with `Counter`. Group with `defaultdict(list)`.
- Sets hold each value once and compare groups with `&`, `|`, `-`, `^`.
- Keys must be immutable.
:::
