# Strings: Working With Text

:::goals
- Create strings and take out parts of them
- Build messages with f-strings and format numbers in them
- Use the most important string methods
- Explain why strings never change
- Understand Unicode and bytes
:::

## Text is a row of characters

:::eli10 Beads on a string
A string is like a necklace of letter beads. Each bead has a place: the first is number 0, the next number 1. You can look at bead number 3, or at beads 2 to 5. But the necklace is closed. If you want another colour, you make a new necklace.
:::

```python
word = "Python"
print(len(word))
print(word[0], word[1], word[-1])   # -1 is the last one
```

```text
6
P y n
```

Counting starts at 0. Think of the number as "how many steps from the start".

Quotes: `'single'` and `"double"` are the same. Use the other kind when the text contains one. Three quotes allow several lines:

```python
print("It's easy")
print('She said "hi"')
print("""Line one
Line two""")
print("Tab:\tNew line:\nBackslash: \\")
```

```text
It's easy
She said "hi"
Line one
Line two
Tab:	New line:
Backslash: \
```

`\n` is a line break and `\t` a tab. In a **raw** string, `r"C:\new"`, the backslash is just a backslash. That is useful for Windows paths and regular expressions.

## Slices: a part of the text

`text[start:stop:step]` takes the characters from `start` up to, but **not including**, `stop`.

```python
word = "Python"
print(word[0:2])    # Py
print(word[2:])     # from 2 to the end
print(word[:2])     # from the start
print(word[-3:])    # the last three
print(word[::-1])   # backwards
```

```text
Py
thon
Py
hon
nohtyP
```

Why is the end not included? Because then `word[:2] + word[2:]` is the whole word again, and `stop - start` is the length.

A single wrong position is an error, but a slice simply takes what exists:

```python
word = "abc"
print(word[1:100])
print(word[100])
```

```text
bc

IndexError: string index out of range
```

## f-strings: text with values inside

Put an `f` before the quotes, and `{}` around anything Python should calculate:

```python
name = "Lena"
score = 0.8666
print(f"{name} has {score:.1%} correct")
print(f"{7 * 6} is the answer")
print(f"{score=}")      # name and value: great for finding mistakes
```

```text
Lena has 86.7% correct
42 is the answer
score=0.8666
```

After a colon comes the **format**:

```python
price = 1234567.891
print(f"{price:,.2f}")       # thousands separator, 2 decimals
print(f"{42:05}")            # 5 wide, filled with zeros
print(f"|{'left':<10}|{'right':>10}|{'mid':^10}|")
print(f"{255:x} {255:b}")    # base 16 and base 2
```

```text
1,234,567.89
00042
|left      |     right|   mid    |
ff 11111111
```

:::note Older styles
In old code you see `"Hi %s" % name` and `"Hi {}".format(name)`. They still work. Write f-strings.
:::

## Methods: what strings can do

```python
text = "  Hello World  "
print(text.strip())
print(text.strip().lower(), text.strip().upper())
print("a,b,c".split(","))
print("-".join(["2026", "12", "28"]))
print("good morning".replace("good", "great"))
print("photo.jpg".endswith(".jpg"), "photo.jpg".startswith("x"))
print("banana".count("a"), "banana".find("n"))
print("42".isdigit(), "world" in "hello world")
```

```text
Hello World
hello world HELLO WORLD
['a', 'b', 'c']
2026-12-28
great morning
True False
3 2
True True
```

| You want to | Use |
|---|---|
| remove spaces at the ends | `strip()` |
| remove a known start or end | `removeprefix("x")`, `removesuffix("x")` |
| split into a list | `split()` or `split(",")` |
| join a list | `", ".join(items)` |
| compare without capital letters | `casefold()` |
| test for a part | `"part" in text` |

:::tip Join looks backwards, but makes sense
The glue owns the method: `", ".join(names)`. It needs strings. For numbers write `", ".join(str(n) for n in numbers)`.
:::

## Strings never change

```python
word = "cat"
word.upper()          # creates a new string, and nobody keeps it
print(word)
word = word.upper()   # keep the new one
print(word)
word[0] = "B"
```

```text
cat
CAT

TypeError: 'str' object does not support item assignment
```

Every method returns a **new** string. Forgetting to store the result is a classic beginner mistake.

:::concept Why build long texts with join
`text += part` in a loop makes a new string each time and copies everything so far. For ten pieces nobody cares. For a hundred thousand pieces, collect them in a list and use `"".join(parts)`, which copies only once.
:::

## Every language of the world

:::eli10 A phone book for letters
Every character in the world has a number, like people in a phone book. `A` is 65, `é` is 233, and the pizza symbol has one too. The list is called Unicode. To save text in a file, the numbers are turned into small packets called bytes. The usual way to pack them is called UTF-8.
:::

```python
print(ord("A"), chr(233))
word = "café"
data = word.encode("utf-8")
print(data, len(word), len(data))
print(data.decode("utf-8"))
```

```text
65 é
b'caf\xc3\xa9' 4 5
café
```

`str` is text. `bytes` (with a `b` in front) is raw data from files and networks. `encode` goes from text to bytes, and `decode` goes back. If you see `cafÃ©` somewhere, the bytes were decoded with the wrong table.

## Practice

:::question Q1. What is "Python"[1:4]?
**Answer:** `"yth"`: the positions 1, 2 and 3. Position 4 is not included.
:::

:::question Q2. After word = "cat" and word.upper(), what is word?
**Answer:** Still `"cat"`. `upper` returned a new string that was not stored.
:::

:::question Q3. What is the difference between split() and split(" ")?
**Answer:** `split()` cuts at any amount of white space and gives no empty pieces. `split(" ")` cuts at each single space, so two spaces in a row give an empty string.
:::

:::question Q4. How do you show 0.256 as 25.6 %?
**Answer:** `f"{0.256:.1%}"`. The `%` format multiplies by 100 and adds the sign.
:::

:::question Q5. Why can len(text) differ from the size of the file?
**Answer:** `len` counts characters. In UTF-8, one character takes 1 to 4 bytes. `é` takes 2.
:::

:::exercise Clean up names
A form sends `"  mARIA lopez "`. Turn it into `Maria Lopez` and create the initials `M.L.`

**Solution**

```python
raw = "  mARIA lopez "
name = raw.strip().title()
initials = "".join(part[0] + "." for part in name.split())
print(name, initials)
```

```text
Maria Lopez M.L.
```

`title` makes each first letter big and the rest small. Be careful: it also turns "o'neil" into "O'Neil" and "mcdonald" into "Mcdonald".
:::

:::exercise A receipt
Print these items as a table with right-aligned prices: Bread 2.5, Milk 1.29, Cheese 12.

**Solution**

```python
items = [("Bread", 2.5), ("Milk", 1.29), ("Cheese", 12)]
for name, price in items:
    print(f"{name:<10}{price:>8.2f}")
print("-" * 18)
print(f"{'Total':<10}{sum(p for _, p in items):>8.2f}")
```

```text
Bread         2.50
Milk          1.29
Cheese       12.00
------------------
Total        15.79
```

`<10` means left-aligned in 10 places, and `>8.2f` right-aligned in 8 places with 2 decimals.
:::

:::exercise Is it a palindrome?
Check whether "Never odd or even" reads the same backwards, ignoring spaces and capital letters.

**Solution**

```python
text = "Never odd or even"
letters = [c for c in text.casefold() if c.isalnum()]
print(letters == letters[::-1])
```

```text
True
```
:::

:::remember
- Positions start at 0, and `-1` is the last character. A slice does not include its end.
- Use f-strings: `f"{value:.2f}"`, and `f"{value=}"` while searching for a mistake.
- String methods return a new string. Store the result.
- `split` makes a list, `join` makes a string.
- `str` is text, `bytes` is data. Between them stand `encode` and `decode`, with UTF-8.
:::
