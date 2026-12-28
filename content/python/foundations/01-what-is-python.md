# What Is Python?

:::goals
- Explain what a program is and what Python does with it
- Describe what happens when you run a Python file
- Name the kinds of work Python is good at, and where it is not
- Run your first lines of code
:::

## A program is a list of instructions

:::eli10 A recipe for a very obedient cook
Imagine a cook who does exactly what the recipe says. The cook is fast and never gets tired, but never guesses. If the recipe says "put the egg in the bowl" and forgets "break it first", the whole egg lands in the bowl. A program is a recipe, and the computer is that cook.
:::

A **program** is a text file with instructions. A **programming language** is the set of words and rules for writing them. Python is such a language. It was first released in 1991 by Guido van Rossum, and its main idea is that code should be easy to **read**.

This is a complete Python program:

```python
print("Hello!")
print("Two plus three is", 2 + 3)
```

```text
Hello!
Two plus three is 5
```

`print` shows something on the screen. Text goes between quotes. Numbers do not.

:::tip Run it now
On the website, press **Run** under any Python example, change it, and run it again. Python itself is running inside your browser. Breaking an example is the fastest way to learn it.
:::

## The order matters

Python reads the file from top to bottom, one line after the other.

```python
print("1. Wake up")
print("2. Brush teeth")
print("3. Go to school")
```

```text
1. Wake up
2. Brush teeth
3. Go to school
```

If a line cannot be done, Python stops there and says why. The lines above it have already run:

```python
print("This line works")
print(10 / 0)
print("This line is never reached")
```

```text
This line works

ZeroDivisionError: division by zero
```

The last line of an error message is the most important one. It says **what** went wrong: you cannot divide by zero. You will learn to read these messages with ease in the chapter about errors.

## How Python runs your file

:::eli10 The interpreter at the meeting
Two people meet, but they speak different languages. An interpreter stands between them, listens to a sentence, and says it in the other language. Your computer's processor speaks only numbers. Python is the interpreter between you and the processor.
:::

```mermaid
flowchart LR
  A["Your file: hello.py"] --> B["Python checks the grammar"]
  B --> C["Bytecode: small, simple steps"]
  C --> D["Python's virtual machine runs the steps"]
  D --> E["Result on the screen"]
```

1. Python reads the file and checks the grammar. A missing bracket is found here, before anything runs. That is a `SyntaxError`.
2. It turns the text into **bytecode**: a list of small steps such as "load this value" and "add these two".
3. The **virtual machine**, a part of Python, performs the steps one by one.

You can look at the bytecode. You do not need to understand it now:

```python
import dis

def add(a, b):
    return a + b

steps = [step.opname for step in dis.get_instructions(add)]
print("RETURN_VALUE" in steps)
```

```text
True
```

:::concept Compiled or interpreted?
People often say "Python is interpreted, C is compiled". The truth is in between. A C program becomes processor instructions before you start it. A Python program becomes bytecode, and the virtual machine reads that bytecode while the program runs. This costs speed, but gives comfort: no build step, clear errors, and the same file runs on Windows, macOS and Linux.

The standard Python that you download is written in C and is called **CPython**. There are others, such as PyPy (faster for long calculations) and MicroPython (for tiny devices).
:::

## What is Python good for?

| Area | Examples of tools |
|---|---|
| Web servers and APIs | FastAPI, Django, Flask |
| Data and statistics | pandas, NumPy, Jupyter |
| Machine learning | PyTorch, scikit-learn |
| Automation and scripts | the standard library |
| Tests and tools | pytest, Ansible |
| Teaching | everything above, because it reads like English |

Python is a weaker choice for apps on phones, code inside a web page (that is JavaScript's home), and programs in which every microsecond counts, such as big 3D games.

:::note Is Python slow?
A loop in pure Python is much slower than the same loop in C. In practice, most programs spend their time waiting for a disk, a database or the network, and there the language hardly matters. For heavy calculations, Python calls libraries written in C, C++ or Rust. You write simple Python, and the fast code does the work.
:::

## Python is strict about spaces

In many languages, brackets show which lines belong together. In Python, the **indentation** (the spaces at the start of a line) does that.

```python
temperature = 31

if temperature > 30:
    print("It is hot.")
    print("Drink some water.")
print("This line always runs.")
```

```text
It is hot.
Drink some water.
This line always runs.
```

The two indented lines belong to the `if`. Use four spaces for each level. Your editor does this for you when you press Tab.

Wrong indentation is an error:

```python
if 5 > 2:
print("Five is bigger")
```

```text
IndentationError: expected an indented block after 'if' statement on line 1
```

## Comments: notes for humans

Everything after a `#` is ignored by Python. It is for the reader.

```python
# The price is in euros, without tax
price = 20
print(price * 1.21)  # 21 % tax
```

```text
24.2
```

Good comments say **why**, not what. `# add one` next to `x + 1` helps nobody.

## Versions

A new Python version comes out every October. This book teaches Python 3.15 (October 2026). Almost everything also works in 3.12 to 3.14, and new things are marked.

Python 2 ended in 2020. If an example on the internet says `print "hello"` without brackets, it is Python 2: look for a newer one.

## Practice

:::question Q1. What does an interpreter do?
**Answer:** It reads your program and carries out the instructions. Python first turns the text into bytecode, and its virtual machine then runs that bytecode step by step.
:::

:::question Q2. A file has five lines, and line three has an error like 10 / 0. Which lines run?
**Answer:** Lines one and two. Python runs from top to bottom and stops at line three. Lines four and five are never reached.
:::

:::question Q3. A file has a missing bracket in line three. Which lines run?
**Answer:** None. The grammar is checked for the whole file before it starts, so you get a `SyntaxError` and no output.
:::

:::question Q4. How does Python know which lines belong to an if?
**Answer:** By the indentation. The lines with four extra spaces below the `if` belong to it. The first line without them is outside again.
:::

:::question Q5. When is Python a poor choice?
**Answer:** For code in web pages, phone apps, and programs where each microsecond counts. For servers, data, automation and learning it is excellent.
:::

:::exercise Introduce yourself
Print three lines: your name, your favourite food, and the number of hours in a week (let Python calculate it).

**Solution**

```python
print("My name is Sam")
print("I like pancakes")
print("A week has", 24 * 7, "hours")
```

```text
My name is Sam
I like pancakes
A week has 168 hours
```

`print` can take several values. It puts a space between them.
:::

:::exercise Repair the program
This program has three mistakes. Find them before you run it.

```python norun
print("Good morning)
if 3 > 1
print("Three is more")
```

**Solution**

```python
print("Good morning")
if 3 > 1:
    print("Three is more")
```

```text
Good morning
Three is more
```

The closing quote was missing, the `if` line needs a colon at the end, and the line that belongs to the `if` must be indented.
:::

:::remember
- A program is a list of instructions; Python performs them from top to bottom.
- Python checks the grammar first, turns the text into bytecode, and runs it.
- The last line of an error message tells you what went wrong.
- Indentation (four spaces) shows which lines belong together.
- `#` starts a comment. Use comments to say why.
:::
