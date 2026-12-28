# Loops: Doing Things Again

:::goals
- Repeat code with for and while
- Use range, enumerate and zip instead of counting by hand
- Leave or skip a round with break and continue
- Recognise and avoid endless loops
:::

## for: once for each thing

:::eli10 Handing out cookies
You stand in front of a line of children with a box of cookies. For each child you do the same: say the name, hand over a cookie. You do not count the children first. You stop when the line is empty. That is a `for` loop.
:::

```python
children = ["Ana", "Bo", "Cy"]
for child in children:
    print("A cookie for", child)
print("Done")
```

```text
A cookie for Ana
A cookie for Bo
A cookie for Cy
Done
```

The name after `for` gets the next value in each round. A `for` loop works on everything that can give its values one by one: lists, strings, dictionaries, files, ranges.

## range: counting

```python
print(list(range(5)))
print(list(range(2, 6)))
print(list(range(0, 20, 5)))
print(list(range(3, 0, -1)))
```

```text
[0, 1, 2, 3, 4]
[2, 3, 4, 5]
[0, 5, 10, 15]
[3, 2, 1]
```

As with slices, the end is not included. `range(5)` gives five numbers and starts at 0. A range does not store its numbers; it calculates them when needed. `range(1_000_000_000)` costs almost no memory.

## enumerate and zip

You often need the position as well. Do not count by hand:

```python
runners = ["Mia", "Tom", "Eva"]
times = [12.1, 12.8, 13.0]

for place, name in enumerate(runners, start=1):
    print(place, name)

for name, time in zip(runners, times):
    print(f"{name}: {time} s")
```

```text
1 Mia
2 Tom
3 Eva
Mia: 12.1 s
Tom: 12.8 s
Eva: 13.0 s
```

`enumerate` gives pairs of position and value. `zip` walks through several lists at once, like the two sides of a zipper. It stops at the shortest list. `zip(a, b, strict=True)` raises an error if the lengths differ, which is usually what you want.

## while: as long as

```python
savings = 100
years = 0
while savings < 200:
    savings *= 1.07     # 7 % interest
    years += 1
print(years, "years,", round(savings, 2))
```

```text
11 years, 210.49
```

Use `for` when you know what to go through, and `while` when you wait for something to happen.

:::warning Endless loops
If nothing in the loop changes the condition, it never ends. In a terminal, stop it with Ctrl+C. On the website, press Stop. Check each `while`: which line brings me closer to the end?
:::

## break and continue

```python
for number in [3, 8, -1, 5, 0, 9]:
    if number < 0:
        continue       # skip this round
    if number == 0:
        break          # leave the loop
    print(number, "squared is", number ** 2)
```

```text
3 squared is 9
8 squared is 64
5 squared is 25
```

A loop can have an `else`. It runs when the loop was **not** left with `break`. Read it as "nothing found":

```python
def first_divisor(n):
    for d in range(2, int(n ** 0.5) + 1):
        if n % d == 0:
            print(n, "can be divided by", d)
            break
    else:
        print(n, "is a prime number")

first_divisor(91)
first_divisor(97)
```

```text
91 can be divided by 7
97 is a prime number
```

## Loops inside loops

```python
for row in range(1, 4):
    line = ""
    for column in range(1, 4):
        line += f"{row * column:4}"
    print(line)
```

```text
   1   2   3
   2   4   6
   3   6   9
```

The inner loop runs completely for each round of the outer one. Two loops of 1,000 rounds are 1,000,000 steps. Slow programs often hide such a pair.

## The classic loop recipes

```python
numbers = [4, 8, 15, 16, 23, 42]

total = 0
for n in numbers:          # collect one result
    total += n

evens = []
for n in numbers:          # choose some
    if n % 2 == 0:
        evens.append(n)

biggest = numbers[0]
for n in numbers:          # find the best
    if n > biggest:
        biggest = n

print(total, evens, biggest)
print(sum(numbers), [n for n in numbers if n % 2 == 0], max(numbers))
```

```text
108 [4, 8, 16, 42] 42
108 [4, 8, 16, 42] 42
```

The last line does the same with built-in tools. Write the loop once to understand it. Then use `sum`, `max`, `any`, `all` and the short list form, which you will learn in the next chapter.

:::warning Do not change a list while you walk through it
Removing items during the loop moves the rest forward, and the loop skips one. Build a new list instead.

```python
numbers = [1, 2, 2, 3]
for n in numbers:
    if n == 2:
        numbers.remove(n)
print(numbers)                              # one 2 is still there!
print([n for n in [1, 2, 2, 3] if n != 2])  # right
```

```text
[1, 2, 3]
[1, 3]
```
:::

:::concept What for really does
`for x in things` asks `things` for an **iterator**, an object that knows how to give the next value. The loop calls `next()` on it again and again, until the iterator says "I am empty" with a special signal named `StopIteration`. So a loop needs neither a length nor positions. That is why it also works on a file of 50 GB: only one line is in memory at a time.
:::

## Practice

:::question Q1. How many numbers does range(3, 10) give, and which is the last?
**Answer:** Seven numbers, 3 to 9. The end is not included, and the count is 10 - 3.
:::

:::question Q2. When do you choose while instead of for?
**Answer:** When you do not know how many rounds you need: until the user types "quit", until the money is enough, until a server answers.
:::

:::question Q3. What is the difference between break and continue?
**Answer:** `break` leaves the whole loop. `continue` only ends the current round and goes on with the next one.
:::

:::question Q4. When does the else of a loop run?
**Answer:** When the loop came to its normal end, without `break`. It is useful for "searched everything, found nothing".
:::

:::question Q5. Why is for i in range(len(names)) usually not needed?
**Answer:** `for name in names` gives the values directly, and `enumerate(names)` adds the position when you need it. Both are shorter and cannot be off by one.
:::

:::exercise FizzBuzz
Go from 1 to 15. For multiples of 3 print Fizz, of 5 Buzz, of both FizzBuzz, else the number. Print everything in one line.

**Solution**

```python
for n in range(1, 16):
    word = ("Fizz" if n % 3 == 0 else "") + ("Buzz" if n % 5 == 0 else "")
    print(word or n, end=" ")
print()
```

```text
1 2 Fizz 4 Buzz Fizz 7 8 Fizz Buzz 11 Fizz 13 14 FizzBuzz
```

`word or n` gives the number when the word is empty. `end=" "` replaces the line break that `print` adds.
:::

:::exercise Guessing game without a player
The secret is 37, between 1 and 100. Let the computer guess: always try the middle, then throw away the wrong half. Count the guesses.

**Solution**

```python
secret = 37
low, high = 1, 100
guesses = 0

while True:
    guess = (low + high) // 2
    guesses += 1
    print(guess, end=" ")
    if guess == secret:
        break
    if guess < secret:
        low = guess + 1
    else:
        high = guess - 1

print("\nfound in", guesses, "guesses")
```

```text
50 25 37
found in 3 guesses
```

This is **binary search**. Each guess halves the rest, so 100 numbers need at most 7 guesses, and a billion numbers only 30.
:::

:::remember
- `for` goes through things, `while` repeats as long as a condition is true.
- Use `enumerate` for positions and `zip` for several lists.
- `break` leaves the loop, `continue` skips a round, `else` means "no break".
- Never remove items from the list you are looping over.
- Look for a built-in first: `sum`, `min`, `max`, `any`, `all`.
:::
