# Three Small Projects

:::goals
- Combine everything from this volume in complete programs
- Split a program into small functions
- Keep calculation apart from input and output
- Test your functions with assert
:::

## How to start a project

:::eli10 Building with bricks
Nobody builds a castle in one go. You build a wall, look at it, then the next wall. If something falls down, you know which brick you touched last.
:::

1. Write in plain words what the program should do.
2. Decide how the data looks: a list? A dictionary?
3. Write the smallest version that does something.
4. Run it. Then add one thing. Run it again.

One rule makes programs easy to test: **functions calculate, and only `main` prints and asks.**

## Project 1: expense tracker

You note what you spend. The program shows the total per category and warns when a budget is exceeded.

```python
from collections import defaultdict

def parse_line(line):
    """'2026-12-01, food, 12.50' -> a dictionary"""
    day, category, amount = (part.strip() for part in line.split(","))
    cents = round(float(amount) * 100)
    if cents <= 0:
        raise ValueError("the amount must be positive")
    return {"day": day, "category": category.lower(), "cents": cents}

def read_expenses(text):
    expenses, problems = [], []
    for number, line in enumerate(text.strip().splitlines(), start=1):
        try:
            expenses.append(parse_line(line))
        except ValueError as e:
            problems.append(f"line {number}: {e}")
    return expenses, problems

def totals(expenses):
    result = defaultdict(int)
    for e in expenses:
        result[e["category"]] += e["cents"]
    return dict(result)

def over_budget(sums, budgets):
    return {c: s - budgets[c] for c, s in sums.items() if c in budgets and s > budgets[c]}

def main():
    text = """
    2026-12-01, Food, 12.50
    2026-12-02, travel, 40
    2026-12-02, food, 31.20
    2026-12-03, food
    2026-12-04, fun, minus five
    """
    expenses, problems = read_expenses(text)
    sums = totals(expenses)
    for category, cents in sorted(sums.items(), key=lambda p: -p[1]):
        print(f"{category:<8}{cents / 100:>8.2f}")
    for category, cents in over_budget(sums, {"food": 4000, "travel": 5000}).items():
        print(f"Over budget: {category} by {cents / 100:.2f}")
    for p in problems:
        print("Problem in", p)

if __name__ == "__main__":
    main()
```

```text
food       43.70
travel     40.00
Over budget: food by 3.70
Problem in line 4: not enough values to unpack (expected 3, got 2)
Problem in line 5: could not convert string to float: 'minus five'
```

Look at the structure: one function reads a line, one collects, one calculates, one compares. None of them prints. Bad lines are reported, not hidden, and the good ones still count.

## Project 2: tic-tac-toe

The board is a list with nine places. Players take turns, and the program knows who has won.

```python
LINES = [(0, 1, 2), (3, 4, 5), (6, 7, 8), (0, 3, 6), (1, 4, 7), (2, 5, 8), (0, 4, 8), (2, 4, 6)]

def draw(board):
    rows = [" | ".join(board[i:i + 3]) for i in (0, 3, 6)]
    return "\n--+---+--\n".join(rows)

def winner(board):
    for a, b, c in LINES:
        if board[a] != " " and board[a] == board[b] == board[c]:
            return board[a]
    return None

def best_move(board, me, other):
    free = [i for i, field in enumerate(board) if field == " "]
    for player in (me, other):              # win, or stop the other one
        for i in free:
            if winner(board[:i] + [player] + board[i + 1:]) == player:
                return i
    for i in (4, 0, 2, 6, 8, 1, 3, 5, 7):   # centre, corners, sides
        if i in free:
            return i

def play():
    board = [" "] * 9
    me, other = "X", "O"
    while " " in board and not winner(board):
        board[best_move(board, me, other)] = me
        me, other = other, me
    return board

board = play()
print(draw(board))
print("Winner:", winner(board) or "nobody")
```

```text
O | O | X
--+---+--
X | X | O
--+---+--
O | X | X
Winner: nobody
```

Two careful players always end in a draw. `best_move` does not change the board: it tries each move on a new list. To play against the computer, replace one side by `int(input("Field 0-8: "))` and check that the field is free.

## Project 3: a to-do list that survives

The tasks are saved in a JSON file.

```python
import json
from pathlib import Path

FILE = Path("tasks.json")

def load():
    try:
        return json.loads(FILE.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return []

def save(tasks):
    FILE.write_text(json.dumps(tasks, indent=2), encoding="utf-8")

def add(tasks, title):
    new_id = max((t["id"] for t in tasks), default=0) + 1
    return tasks + [{"id": new_id, "title": title, "done": False}]

def finish(tasks, task_id):
    if not any(t["id"] == task_id for t in tasks):
        raise KeyError(f"no task with number {task_id}")
    return [t | {"done": True} if t["id"] == task_id else t for t in tasks]

def show(tasks):
    lines = [f"[{'x' if t['done'] else ' '}] {t['id']} {t['title']}" for t in tasks]
    return "\n".join(lines) or "nothing to do"

def run(command):
    tasks = load()
    match command.split(maxsplit=1):
        case ["add", title]:
            tasks = add(tasks, title)
        case ["done", number]:
            tasks = finish(tasks, int(number))
        case ["list"]:
            pass
        case _:
            return "Commands: add TEXT, done NUMBER, list"
    save(tasks)
    return show(tasks)

for command in ["list", "add Buy milk", "add Learn Python", "done 1", "help"]:
    print(">", command)
    print(run(command))
```

```text
> list
nothing to do
> add Buy milk
[ ] 1 Buy milk
> add Learn Python
[ ] 1 Buy milk
[ ] 2 Learn Python
> done 1
[x] 1 Buy milk
[ ] 2 Learn Python
> help
Commands: add TEXT, done NUMBER, list
```

`add` and `finish` return a **new** list. The file is only touched in `load` and `save`. So you could replace the file by a database later and keep everything else.

## Test your functions

`assert` does nothing if a condition is true, and stops the program if it is false:

```python
def fahrenheit(celsius):
    return celsius * 9 / 5 + 32

assert fahrenheit(0) == 32
assert fahrenheit(100) == 212
assert fahrenheit(-40) == -40
print("all tests passed")
```

```text
all tests passed
```

Write the special cases first: empty, zero, negative, very long. Volume 4 shows pytest, the tool that professionals use.

## Practice

:::question Q1. Why should functions return results instead of printing them?
**Answer:** A result can be tested, stored, added or shown in another way. Printed text is lost for the program.
:::

:::question Q2. In project 1, why are amounts stored in cents?
**Answer:** Whole numbers are exact. Adding many floats collects small errors.
:::

:::question Q3. What happens in project 3 if the file tasks.json is damaged?
**Answer:** `json.loads` raises a `JSONDecodeError`, and the program stops. That is right: returning an empty list would overwrite the user's tasks at the next save.
:::

:::question Q4. Why does best_move build a new list for each try?
**Answer:** Trying a move on the real board would change it, and each try would have to be undone. A copy cannot leave traces.
:::

:::question Q5. What is a good first step for a new program?
**Answer:** Describe it in plain words, choose the shape of the data, and write the smallest version that does something. Then add one thing at a time.
:::

:::exercise Add a command
Give the to-do list the command `delete NUMBER`. Write the function first.

**Solution**

```python
def delete(tasks, task_id):
    rest = [t for t in tasks if t["id"] != task_id]
    if len(rest) == len(tasks):
        raise KeyError(f"no task with number {task_id}")
    return rest

tasks = [{"id": 1, "title": "a", "done": False}, {"id": 2, "title": "b", "done": False}]
print(delete(tasks, 1))

# in run():
#     case ["delete", number]:
#         tasks = delete(tasks, int(number))
```

```text
[{'id': 2, 'title': 'b', 'done': False}]
```
:::

:::exercise Caesar's secret writing
Write `shift(text, n)`: each letter moves `n` places in the alphabet, z is followed by a, and other characters stay. Then decode.

**Solution**

```python
def shift(text, n):
    result = []
    for c in text:
        if c.isascii() and c.isalpha():
            start = ord("A") if c.isupper() else ord("a")
            c = chr((ord(c) - start + n) % 26 + start)
        result.append(c)
    return "".join(result)

secret = shift("Meet me at Zoe's!", 3)
print(secret)
print(shift(secret, -3))
```

```text
Phhw ph dw Crh'v!
Meet me at Zoe's!
```

`% 26` leads back to the start of the alphabet. It also works for negative numbers in Python, so the same function decodes. This is a game, not real protection: there are only 25 keys to try.
:::

:::remember
- Small steps, and run after each one.
- Functions calculate. Only the outermost part reads, prints and saves.
- Report bad input; do not hide it.
- Prefer new values to changing old ones.
- `assert` is the simplest test. Start with the special cases.
:::
