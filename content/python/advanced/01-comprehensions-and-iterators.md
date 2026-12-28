# Comprehensions and Iterators

:::goals
- Write list, set and dictionary comprehensions that stay readable
- Explain the difference between an iterable and an iterator
- Build your own iterator
- Avoid the trap of the empty iterator
:::

## Comprehensions in depth

:::eli10 Packing lunch boxes
"For each child that is here today, pack a sandwich." One sentence says for whom, which ones, and what. A comprehension is that sentence as code.
:::

```python
words = ["tea", "banana", "fig", "kiwi"]
print([w.upper() for w in words if len(w) > 3])      # list
print({len(w) for w in words} == {3, 6, 4})          # set
print({w: len(w) for w in words})                    # dictionary
print(sum(len(w) for w in words))                    # generator, no list is built
```

```text
['BANANA', 'KIWI']
True
{'tea': 3, 'banana': 6, 'fig': 3, 'kiwi': 4}
16
```

A condition at the end **filters**. A choice at the front **changes** the value:

```python
numbers = [1, -2, 3]
print([n for n in numbers if n > 0])
print([n if n > 0 else 0 for n in numbers])
```

```text
[1, 3]
[1, 0, 3]
```

Two `for` parts stand in the same order as nested loops:

```python
table = [[1, 2], [3, 4], [5]]
print([n for row in table for n in row])
print([[n * 10 for n in row] for row in table])
```

```text
[1, 2, 3, 4, 5]
[[10, 20], [30, 40], [50]]
```

With `:=` you can keep a result that you need twice:

```python
texts = ["12", "x", "7"]
def number(t):
    return int(t) if t.isdigit() else None
print([n * 2 for t in texts if (n := number(t)) is not None])
```

```text
[24, 14]
```

:::note New in Python 3.15: unpacking
`[*row for row in table]` puts the lists together, and `{**d for d in dictionaries}` merges dictionaries.

```python local
table = [[1, 2], [3, 4], [5]]
print([*row for row in table])
print({**d for d in [{"a": 1}, {"b": 2}]})
```

```text
[1, 2, 3, 4, 5]
{'a': 1, 'b': 2}
```
:::

:::tip When to stop
More than two `for` or `if` parts, or a line that breaks: write a loop. Never use a comprehension only for its side effect, such as `[print(x) for x in y]`.
:::

## Iterable and iterator

:::eli10 Book and bookmark
A book can be read by many people, again and again. Each reader has a bookmark that says "I am here". The book is the iterable. The bookmark is the iterator. A bookmark only moves forward, and at the end it is of no more use.
:::

- An **iterable** can give you an iterator: `iter(x)` works. Lists, strings, dictionaries, files, ranges.
- An **iterator** gives the next value: `next(it)` works. At the end it raises `StopIteration`.

```python
letters = ["a", "b"]
it = iter(letters)
print(next(it), next(it))
print(next(it, "nothing left"))
next(it)
```

```text
a b
nothing left

StopIteration
```

A `for` loop is only a comfortable form of this:

```python
it = iter(["a", "b"])
while True:
    try:
        x = next(it)
    except StopIteration:
        break
    print(x)
```

```text
a
b
```

## The trap: an iterator is used up

```python
squares = (n * n for n in range(4))
print(sum(squares))
print(sum(squares))               # empty now!

pairs = zip("ab", [1, 2])
print(list(pairs), list(pairs))
```

```text
14
0
[('a', 1), ('b', 2)] []
```

`zip`, `map`, `filter`, `enumerate`, `reversed`, files and generators can be used once. If you need the values twice, make a list.

## Your own iterable

```python
class Countdown:
    def __init__(self, start):
        self.start = start

    def __iter__(self):                # a new iterator for each loop
        n = self.start
        while n > 0:
            yield n
            n -= 1

c = Countdown(3)
print(list(c), list(c), max(c), 2 in c)
```

```text
[3, 2, 1] [3, 2, 1] 3 True
```

With `yield` (next chapter) this is short. Written by hand, an iterator needs `__iter__` and `__next__`:

```python
class CountdownIterator:
    def __init__(self, n):
        self.n = n
    def __iter__(self):
        return self
    def __next__(self):
        if self.n == 0:
            raise StopIteration
        self.n -= 1
        return self.n + 1

print(list(CountdownIterator(3)))
```

```text
[3, 2, 1]
```

## Unpacking everywhere

```python
first, *rest = "Python"
print(first, rest)
(a, b), c = (1, 2), 3
print(a, b, c)
print([*range(3), *"xy"], {**{"a": 1}, "b": 2})
for i, (name, age) in enumerate([("Ana", 31), ("Bo", 25)]):
    print(i, name, age)
```

```text
P ['y', 't', 'h', 'o', 'n']
1 2 3
[0, 1, 2, 'x', 'y'] {'a': 1, 'b': 2}
0 Ana 31
1 Bo 25
```

## Lazy is a superpower

Iterators calculate a value only when somebody asks. So they can work on things that do not fit into memory, or that never end:

```python
from itertools import count, islice, takewhile

evens = (n for n in count() if n % 2 == 0)       # endless
print(list(islice(evens, 5)))
print(list(takewhile(lambda n: n < 30, (n * n for n in count(1)))))
print(any(n > 3 for n in count()))               # stops at the first hit
```

```text
[0, 2, 4, 6, 8]
[1, 4, 9, 16, 25]
True
```

```python
import sys

as_list = [n for n in range(100_000)]
as_generator = (n for n in range(100_000))
print(sys.getsizeof(as_list) > 500_000, sys.getsizeof(as_generator) < 500)
```

```text
True True
```

## Practice

:::question Q1. What is the difference between an iterable and an iterator?
**Answer:** An iterable can be asked for an iterator, as often as you like. An iterator remembers a position, gives the next value and is used up at the end.
:::

:::question Q2. Why does the second sum of a generator give 0?
**Answer:** The first one used all values. An iterator cannot be rewound. Create a new one or keep a list.
:::

:::question Q3. Where does the if go in a comprehension?
**Answer:** At the end to filter: `[x for x in y if test]`. At the front, with `else`, to choose a value: `[a if test else b for x in y]`.
:::

:::question Q4. What does a for loop do at the end of the data?
**Answer:** It catches `StopIteration` from the iterator and leaves the loop.
:::

:::question Q5. sum([n for n in x]) or sum(n for n in x)?
**Answer:** The second. It adds values one by one and does not build a list first.
:::

:::exercise Flatten and filter
From orders, each with a list of items, collect all product names with a price over 5, without duplicates, sorted.

**Solution**

```python
orders = [
    {"id": 1, "items": [{"name": "tea", "price": 4}, {"name": "mug", "price": 9}]},
    {"id": 2, "items": [{"name": "mug", "price": 9}, {"name": "pot", "price": 25}]},
]
print(sorted({i["name"] for o in orders for i in o["items"] if i["price"] > 5}))
```

```text
['mug', 'pot']
```

The set removes duplicates, and `sorted` makes a list.
:::

:::exercise Pages
Write a class `Pages(items, size)` that gives lists of `size` items in a loop. It must work several times.

**Solution**

```python
class Pages:
    def __init__(self, items, size):
        self.items, self.size = items, size
    def __len__(self):
        return -(-len(self.items) // self.size)      # rounds up
    def __iter__(self):
        for start in range(0, len(self.items), self.size):
            yield self.items[start:start + self.size]

p = Pages(list(range(7)), 3)
print(len(p), list(p), list(p) == list(p))
```

```text
3 [[0, 1, 2], [3, 4, 5], [6]] True
```

`itertools.batched(items, 3)` does the same for any iterable and gives tuples.
:::

:::remember
- Comprehension: what, for each, if. Keep it to one or two parts.
- Iterable = book, iterator = bookmark.
- Iterators are used up after one pass.
- `for` = `iter` + `next` + `StopIteration`.
- Lazy values save memory and can be endless.
:::
