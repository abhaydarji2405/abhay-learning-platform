# collections, itertools and functools

:::goals
- Pick the right container beyond list and dict
- Combine and slice streams with itertools
- Use partial, reduce and friends
- Use heapq and bisect for sorted data
:::

These modules come with Python and are fast, because they are written in C. If you know them, you write less.

## collections

```python
from collections import ChainMap, Counter, OrderedDict, defaultdict, deque

votes = Counter("abracadabra")
print(votes.most_common(2), votes["z"], votes.total())
print(Counter(a=3, b=1) - Counter(a=1, b=5))        # negative counts disappear

last = deque(maxlen=3)                               # keeps only the newest three
for page in ["home", "shop", "cart", "pay"]:
    last.append(page)
last.rotate(1)
print(last)

tree = defaultdict(lambda: defaultdict(int))
tree["2026"]["dec"] += 5
print(tree["2026"]["dec"])

settings = ChainMap({"port": 9000}, {"port": 8000, "host": "localhost"})
print(settings["port"], settings["host"])            # first map that knows it
```

```text
[('a', 5), ('b', 2)] 0 11
Counter({'a': 2})
deque(['pay', 'shop', 'cart'], maxlen=3)
5
9000 localhost
```

## itertools: building blocks for streams

:::eli10 Train tracks
Imagine toy train tracks: switches, loops, bridges. Each piece does one simple thing. You put them together, and the train (your data) runs over them.
:::

```python
from itertools import (accumulate, batched, chain, combinations, cycle, groupby,
                       islice, pairwise, permutations, product, zip_longest)

print(list(chain([1, 2], (3,), "x")))
print(list(accumulate([5, 10, 20])))                 # running total
print(list(pairwise([1, 4, 9, 16])))                 # neighbours
print(list(batched("abcdefg", 3)))
print(list(islice(cycle("AB"), 5)))
print(list(zip_longest([1, 2, 3], "ab", fillvalue="-")))
print(list(product([0, 1], repeat=2)))
print(len(list(permutations("abc"))), list(combinations("abc", 2)))
```

```text
[1, 2, 3, 'x']
[5, 15, 35]
[(1, 4), (4, 9), (9, 16)]
[('a', 'b', 'c'), ('d', 'e', 'f'), ('g',)]
['A', 'B', 'A', 'B', 'A']
[(1, 'a'), (2, 'b'), (3, '-')]
[(0, 0), (0, 1), (1, 0), (1, 1)]
6 [('a', 'b'), ('a', 'c'), ('b', 'c')]
```

`groupby` puts **neighbours** with the same key together. So sort first:

```python
from itertools import groupby

people = [("Ana", "Rome"), ("Bo", "Oslo"), ("Cy", "Rome")]
city = lambda p: p[1]
print([(k, len(list(g))) for k, g in groupby(people, key=city)])
print([(k, len(list(g))) for k, g in groupby(sorted(people, key=city), key=city)])
```

```text
[('Rome', 1), ('Oslo', 1), ('Rome', 1)]
[('Oslo', 1), ('Rome', 2)]
```

The first result lists Rome twice. If you do not want to sort, use a `defaultdict(list)`.

A typical use of `groupby` without sorting: runs of equal values.

```python
from itertools import groupby

def compress(text):
    return "".join(f"{c}{len(list(g))}" for c, g in groupby(text))

print(compress("aaabccd"))
```

```text
a3b1c2d1
```

## functools

```python
from functools import partial, reduce
import operator

to_binary = partial(int, base=2)            # a function with one argument already set
print(to_binary("1011"))

print(reduce(operator.mul, [1, 2, 3, 4]))   # ((1*2)*3)*4
get_name = operator.itemgetter("name")
print(sorted([{"name": "Bo"}, {"name": "Ana"}], key=get_name))
```

```text
11
24
[{'name': 'Ana'}, {'name': 'Bo'}]
```

`reduce` is rarely the clearest way. For sums, products and extremes there are `sum`, `math.prod`, `max` and `min`.

## heapq: always the smallest first

:::eli10 The emergency room
In an emergency room, it does not matter who came first. The most urgent patient is next. Nobody sorts the whole waiting room for that; it is enough to know who is most urgent right now.
:::

```python
import heapq

tasks = []
heapq.heappush(tasks, (3, "clean up"))
heapq.heappush(tasks, (1, "fire!"))
heapq.heappush(tasks, (2, "answer mail"))
while tasks:
    print(heapq.heappop(tasks))
print(heapq.nlargest(2, [5, 1, 9, 7]), list(heapq.merge([1, 4], [2, 3])))
```

```text
(1, 'fire!')
(2, 'answer mail')
(3, 'clean up')
[9, 7] [1, 2, 3, 4]
```

`nlargest(10, a_million_things)` does not sort everything, and needs hardly any memory.

:::warning Equal priorities
With equal numbers, Python compares the next part of the tuple. If that is a dictionary, you get a `TypeError`. Put a counter between: `(priority, next(counter), task)`.
:::

## bisect: search in sorted lists

```python
import bisect

limits = [50, 65, 80, 90]
grades = ["F", "D", "C", "B", "A"]
print([grades[bisect.bisect(limits, points)] for points in (49, 65, 89, 100)])

times = [900, 1000, 1200]
bisect.insort(times, 1100)
print(times)
```

```text
['F', 'C', 'B', 'A']
[900, 1000, 1100, 1200]
```

`bisect` finds the place in a list of a million entries with 20 comparisons.

## Which one is the fastest?

| Need | Structure | Cost for n entries |
|---|---|---|
| add and take at the end | `list` | constant |
| add and take at both ends | `deque` | constant |
| find by key | `dict`, `set` | constant |
| always the smallest | `heapq` | log n |
| find in sorted data | `bisect` | log n to find, n to insert |
| count | `Counter` | constant for each item |

## Practice

:::question Q1. Why must you usually sort before groupby?
**Answer:** `groupby` only joins neighbours with an equal key. Without sorting, the same key can appear in several groups.
:::

:::question Q2. What does deque(maxlen=100) do when it is full?
**Answer:** It adds the new entry and drops the one at the other end. That is ideal for "the last 100 events".
:::

:::question Q3. What is the difference between combinations and permutations?
**Answer:** For combinations the order does not matter: AB is the same as BA. For permutations both count.
:::

:::question Q4. You need the ten largest of a million numbers. What do you use?
**Answer:** `heapq.nlargest(10, numbers)`. It goes through once and keeps only ten.
:::

:::question Q5. What does partial do?
**Answer:** It creates a new function in which some arguments are already filled in.
:::

:::exercise Most common word pairs
Find the most common pair of neighbouring words in a text.

**Solution**

```python
from collections import Counter
from itertools import pairwise

text = "to be or not to be that is the question to be sure"
pairs = Counter(pairwise(text.split()))
print(pairs.most_common(1))
```

```text
[(('to', 'be'), 3)]
```
:::

:::exercise A rate limiter
Write a class that allows at most `n` calls in `seconds`. The time is handed in, so that it can be tested.

**Solution**

```python
from collections import deque

class RateLimit:
    def __init__(self, n, seconds):
        self.n, self.seconds, self.calls = n, seconds, deque()

    def allow(self, now):
        while self.calls and self.calls[0] <= now - self.seconds:
            self.calls.popleft()
        if len(self.calls) >= self.n:
            return False
        self.calls.append(now)
        return True

limit = RateLimit(2, seconds=10)
print([limit.allow(t) for t in (0, 1, 2, 10, 10.5, 11)])
```

```text
[True, True, False, True, False, True]
```

Old entries leave on the left, new ones come in on the right. That is what a `deque` is made for. APIs protect themselves in this way.
:::

:::remember
- `Counter`, `defaultdict`, `deque` solve most everyday cases.
- `itertools` works on streams: `chain`, `batched`, `pairwise`, `groupby`, `islice`.
- `groupby` needs sorted data.
- `heapq` for "the most urgent next", `bisect` for sorted lists.
- Look here before you write a clever loop.
:::
