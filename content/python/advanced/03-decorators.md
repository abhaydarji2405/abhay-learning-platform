# Decorators

:::goals
- Explain what the @ sign does
- Write a decorator that works with any function
- Write decorators with parameters
- Use decorators to measure, repeat, cache and check
:::

## Gift wrap

:::eli10 The wrapped present
You put paper around a present. Inside it is the same thing, but now there is a ribbon on it, and it makes a sound when you open it. A decorator puts paper around a function: something happens before and after, and the function itself stays the same.
:::

You already know two things: functions are values, and an inner function remembers its surroundings. Together they make a decorator:

```python
def loud(f):
    def wrapper():
        print("before")
        f()
        print("after")
    return wrapper

def hello():
    print("hello")

hello = loud(hello)      # wrap it
hello()
```

```text
before
hello
after
```

`@loud` above the function is the short form of `hello = loud(hello)`:

```python
def loud(f):
    def wrapper():
        print("before")
        f()
    return wrapper

@loud
def hello():
    print("hello")

hello()
```

```text
before
hello
```

## The complete form

A good wrapper accepts all arguments, returns the result, and keeps the name and docstring:

```python
from functools import wraps

def log_calls(f):
    @wraps(f)                                  # copies name, docstring and so on
    def wrapper(*args, **kwargs):
        result = f(*args, **kwargs)
        print(f"{f.__name__}{args} -> {result}")
        return result
    return wrapper

@log_calls
def add(a, b):
    """Add two numbers."""
    return a + b

add(2, 3)
print(add.__name__, "|", add.__doc__)
```

```text
add(2, 3) -> 5
add | Add two numbers.
```

Learn this form by heart. Without `@wraps`, `add.__name__` would be `wrapper`, and help, error messages and tools such as FastAPI would be confused.

## Decorators with parameters

`@repeat(3)` needs one more floor: `repeat(3)` is called first and **returns** the decorator.

```python
import time
from functools import wraps

def retry(times, errors=(ConnectionError,), wait=0.0):
    def decorator(f):
        @wraps(f)
        def wrapper(*args, **kwargs):
            for attempt in range(1, times + 1):
                try:
                    return f(*args, **kwargs)
                except errors as e:
                    print(f"attempt {attempt}: {e}")
                    if attempt == times:
                        raise
                    time.sleep(wait * 2 ** attempt)
        return wrapper
    return decorator

answers = iter([None, None, "data"])

@retry(times=3)
def fetch():
    answer = next(answers)
    if answer is None:
        raise ConnectionError("no answer")
    return answer

print(fetch())
```

```text
attempt 1: no answer
attempt 2: no answer
data
```

Read from outside to inside: parameters → function → call.

## Several decorators

```python
def tag(name):
    def decorator(f):
        return lambda *a: f"<{name}>{f(*a)}</{name}>"
    return decorator

@tag("b")
@tag("i")
def text(s):
    return s

print(text("hi"))
```

```text
<b><i>hi</i></b>
```

The one closest to the function is applied first. It is the innermost paper.

## Decorators that you get for free

```python
import time
from functools import cache, lru_cache

@cache
def fib(n):
    return n if n < 2 else fib(n - 1) + fib(n - 2)

start = time.perf_counter()
print(fib(90))
print(time.perf_counter() - start < 0.1)

@lru_cache(maxsize=2)
def load(name):
    print("loading", name)
    return name.upper()

load("a"); load("a"); load("b"); load("c"); load("a")
print(load.cache_info())
```

```text
2880067194370816120
True
loading a
loading b
loading c
loading a
CacheInfo(hits=1, misses=4, maxsize=2, currsize=2)
```

Without `@cache`, `fib(90)` would call itself more than a quintillion times. The cache keeps results by arguments, so the arguments must be hashable, and the function must always give the same answer for the same input.

:::warning Do not cache methods without a thought
`@cache` on a method keeps every object alive, because `self` is part of the key. For values that belong to one object, use `cached_property`.
:::

Others that you have met: `@property`, `@classmethod`, `@dataclass`, `@total_ordering`, `@contextmanager`. In FastAPI, `@app.get("/")` registers a function and returns it unchanged. So a decorator does not have to wrap at all:

```python
ROUTES = {}

def route(path):
    def register(f):
        ROUTES[path] = f
        return f
    return register

@route("/")
def home():
    return "Welcome"

print(ROUTES["/"](), list(ROUTES))
```

```text
Welcome ['/']
```

## A decorator as a class

If a decorator has to remember something, a class can be clearer:

```python
from functools import update_wrapper

class count_calls:
    def __init__(self, f):
        update_wrapper(self, f)
        self.f, self.calls = f, 0
    def __call__(self, *args, **kwargs):
        self.calls += 1
        return self.f(*args, **kwargs)

@count_calls
def ping():
    return "pong"

ping(); ping()
print(ping.calls)
```

```text
2
```

## With type hints

So that the editor still knows the parameters of the wrapped function:

```python
from collections.abc import Callable
from functools import wraps

def shout[**P](f: Callable[P, str]) -> Callable[P, str]:
    @wraps(f)
    def wrapper(*args: P.args, **kwargs: P.kwargs) -> str:
        return f(*args, **kwargs).upper()
    return wrapper

@shout
def greet(name: str, polite: bool = False) -> str:
    return f"good day {name}" if polite else f"hi {name}"

print(greet("Ana", polite=True))
```

```text
GOOD DAY ANA
```

`P` stands for "all parameters of the function".

## Practice

:::question Q1. What does @deco above def f mean?
**Answer:** The same as `f = deco(f)` after the definition. The name `f` then belongs to whatever `deco` returned.
:::

:::question Q2. Why do you need @wraps?
**Answer:** Without it, the wrapped function has the name and docstring of `wrapper`. Error messages, documentation and libraries that look at the function get wrong information.
:::

:::question Q3. When does the decorator run, and when the wrapper?
**Answer:** The decorator runs once, when the function is defined, usually at import. The wrapper runs at each call.
:::

:::question Q4. Why does a decorator with parameters have three levels?
**Answer:** The first takes the parameters, the second takes the function, and the third takes the arguments of each call.
:::

:::question Q5. Which functions are suited for @cache?
**Answer:** Functions that always return the same result for the same arguments, have no effects, and whose arguments are hashable. Not `now()` or `random()`.
:::

:::exercise Stopwatch
Write `@timed`, which prints how long a function took, also when it raises an error.

**Solution**

```python
import time
from functools import wraps

def timed(f):
    @wraps(f)
    def wrapper(*args, **kwargs):
        start = time.perf_counter()
        try:
            return f(*args, **kwargs)
        finally:
            ms = (time.perf_counter() - start) * 1000
            print(f"{f.__name__} took", "more" if ms >= 20 else "less", "than 20 ms")
    return wrapper

@timed
def slow():
    time.sleep(0.03)
    return "ok"

print(slow())
```

```text
slow took more than 20 ms
ok
```

`finally` prints the time in both cases, and the `return` in `try` still delivers the result. Use `perf_counter`, not `time.time`: the normal clock may be corrected while you measure.
:::

:::exercise Only for admins
Write `@requires(role)` for functions whose first argument is a user dictionary. Others get a `PermissionError`.

**Solution**

```python
from functools import wraps

def requires(role):
    def decorator(f):
        @wraps(f)
        def wrapper(user, *args, **kwargs):
            if role not in user.get("roles", []):
                raise PermissionError(f"{user['name']} needs the role {role}")
            return f(user, *args, **kwargs)
        return wrapper
    return decorator

@requires("admin")
def delete(user, what):
    return f"{user['name']} deleted {what}"

print(delete({"name": "Ana", "roles": ["admin"]}, "photo"))
delete({"name": "Bo"}, "photo")
```

```text
Ana deleted photo

PermissionError: Bo needs the role admin
```
:::

:::remember
- `@d` means `f = d(f)`.
- Standard form: `@wraps(f)`, `*args, **kwargs`, return the result.
- Parameters add one more function around it.
- `@cache` for pure functions.
- A decorator may also only register the function, like `@app.get`.
:::
