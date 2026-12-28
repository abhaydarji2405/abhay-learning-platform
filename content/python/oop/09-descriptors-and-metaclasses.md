# How Classes Work Inside

:::goals
- Follow what Python does when you read an attribute
- Write a descriptor to reuse the logic of a property
- React to new subclasses with `__init_subclass__`
- Understand metaclasses, and why you hardly need them
:::

This chapter is for the curious. You can write excellent Python without it. But it takes the magic out of libraries such as Django, SQLAlchemy and Pydantic.

## What happens at obj.name

:::eli10 Looking for your glasses
First you ask the person who always knows where they are. Then you look in your own pockets. Then on the family shelf. If they are nowhere, you ask your grandmother, who has an answer for everything.
:::

```mermaid
flowchart TD
  A["obj.name"] --> B{"Class has a data descriptor, for example a property?"}
  B -- yes --> C["use it"]
  B -- no --> D{"In the object's own attributes?"}
  D -- yes --> E["return it"]
  D -- no --> F{"In the class or its parents?"}
  F -- yes --> G["return it; functions become methods"]
  F -- no --> H{"Is there a __getattr__?"}
  H -- yes --> I["call it"]
  H -- no --> J["AttributeError"]
```

`__getattr__` is grandmother: it is asked only when everything else failed.

```python
class Config:
    def __init__(self, data):
        self._data = data
    def __getattr__(self, name):
        try:
            return self._data[name]
        except KeyError:
            raise AttributeError(f"no setting named {name!r}") from None

c = Config({"host": "localhost", "port": 8000})
print(c.host, c.port, hasattr(c, "user"))
```

```text
localhost 8000 False
```

## Descriptors: a property that you can reuse

In chapter 2, the same check was written for width and for height. A **descriptor** is an object that lives in the class and handles reading and writing for one attribute.

```python
class Positive:
    def __set_name__(self, owner, name):      # Python tells us our name
        self.name = "_" + name

    def __get__(self, obj, owner=None):
        if obj is None:                       # asked through the class
            return self
        return getattr(obj, self.name)

    def __set__(self, obj, value):
        if value <= 0:
            raise ValueError(f"{self.name[1:]} must be positive, got {value}")
        setattr(obj, self.name, value)

class Rectangle:
    width = Positive()
    height = Positive()
    def __init__(self, width, height):
        self.width, self.height = width, height

r = Rectangle(3, 4)
r.width = 10
print(r.width * r.height)
r.height = -2
```

```text
40

ValueError: height must be positive, got -2
```

A descriptor is a class with `__get__`, `__set__` or `__delete__`. You use descriptors all the time: `property`, `classmethod`, `cached_property` and even normal functions are descriptors. That is how `self` gets into a method:

```python
class Dog:
    def bark(self):
        return "woof"

rex = Dog()
bound = Dog.__dict__["bark"].__get__(rex, Dog)    # what rex.bark does
print(bound(), bound.__self__ is rex)
```

```text
woof True
```

In SQLAlchemy, `User.name` is a descriptor. On the class it gives a column for queries, and on an object the value.

## `__init_subclass__`: notice new children

```python
class Plugin:
    registry = {}

    def __init_subclass__(cls, /, name=None, **kwargs):
        super().__init_subclass__(**kwargs)
        Plugin.registry[name or cls.__name__.lower()] = cls

class Csv(Plugin):
    pass

class Excel(Plugin, name="xlsx"):
    pass

print({k: v.__name__ for k, v in Plugin.registry.items()})
```

```text
{'csv': 'Csv', 'xlsx': 'Excel'}
```

The parent keeps a list of its children, and nobody has to register anything by hand.

## Classes are objects too

If everything is an object, what is the class of a class?

```python
class Dog:
    pass

print(type(Dog()).__name__, type(Dog), type(type))

Cat = type("Cat", (), {"legs": 4, "speak": lambda self: "meow"})
print(Cat().speak(), Cat.legs)
```

```text
Dog <class 'type'> <class 'type'>
meow 4
```

`type` is the class of all classes. The `class` statement is a comfortable way to call `type(name, parents, attributes)`.

:::eli10 The factory of the factories
Cookies are made with a cutter. And who makes the cutters? A cutter factory. A metaclass is the cutter factory. Hardly anyone who bakes needs to think about it.
:::

A **metaclass** is your own class instead of `type`. It can change classes while they are created:

```python
class NoLowercase(type):
    def __new__(mcls, name, bases, namespace):
        if not name[0].isupper():
            raise TypeError(f"class name {name!r} must start with a capital letter")
        return super().__new__(mcls, name, bases, namespace)

class Base(metaclass=NoLowercase):
    pass

class Good(Base):
    pass

print("Good is fine")

class bad(Base):
    pass
```

```text
Good is fine

TypeError: class name 'bad' must start with a capital letter
```

`ABCMeta` (behind `ABC`) and `EnumMeta` (behind `Enum`) are metaclasses. For your own programs, take the simplest tool that works:

1. a function or a normal class,
2. a class decorator such as `@dataclass`,
3. `__init_subclass__` or a descriptor,
4. a metaclass, and only if nothing else works.

## A class decorator

```python
def add_repr(cls):
    def __repr__(self):
        values = ", ".join(f"{k}={v!r}" for k, v in vars(self).items())
        return f"{cls.__name__}({values})"
    cls.__repr__ = __repr__
    return cls

@add_repr
class Song:
    def __init__(self, title, seconds):
        self.title, self.seconds = title, seconds

print(Song("Rain", 210))
```

```text
Song(title='Rain', seconds=210)
```

`@dataclass` works like this, with more care.

## `__new__`: before `__init__`

`__new__` creates the object, and `__init__` fills it. You need `__new__` only when you inherit from immutable types, because after creation it is too late to change them:

```python
class Percent(float):
    def __new__(cls, value):
        return super().__new__(cls, max(0.0, min(100.0, value)))
    def __str__(self):
        return f"{float(self):.0f} %"

print(Percent(42), Percent(250), Percent(10) + 5)
```

```text
42 % 100 % 15.0
```

## Practice

:::question Q1. When is __getattr__ called?
**Answer:** Only when the normal search has found nothing. (`__getattribute__` would be called for each access, and you should leave it alone.)
:::

:::question Q2. What is a descriptor good for?
**Answer:** For logic at reading or writing an attribute that several attributes or classes should share. A property does the same for one attribute.
:::

:::question Q3. How does self get into a method?
**Answer:** Functions are descriptors. When you read `obj.method`, the function's `__get__` returns a bound method that remembers `obj` and passes it as the first argument.
:::

:::question Q4. What is type(Dog) for a normal class Dog?
**Answer:** `type`. Classes are objects, and `type` is the class that creates them.
:::

:::question Q5. You want a list of all subclasses. Do you need a metaclass?
**Answer:** No. `__init_subclass__` in the parent is enough and much easier to read.
:::

:::exercise A typed field
Write a descriptor `Typed(kind)`, which accepts only values of this type, and use it for a class `Person` with a name and an age.

**Solution**

```python
class Typed:
    def __init__(self, kind):
        self.kind = kind
    def __set_name__(self, owner, name):
        self.name = name
    def __get__(self, obj, owner=None):
        return self if obj is None else obj.__dict__[self.name]
    def __set__(self, obj, value):
        if not isinstance(value, self.kind):
            raise TypeError(f"{self.name} must be {self.kind.__name__}, got {value!r}")
        obj.__dict__[self.name] = value

class Person:
    name = Typed(str)
    age = Typed(int)
    def __init__(self, name, age):
        self.name, self.age = name, age

p = Person("Ana", 31)
print(p.name, p.age)
p.age = "old"
```

```text
Ana 31

TypeError: age must be int, got 'old'
```

The value lies in the object under the same name. The descriptor still wins, because it has a `__set__` (a *data descriptor*).
:::

:::exercise A mini-Pydantic
A base class `Model` reads the annotations of its children and creates objects from keyword arguments, with conversion and an error for missing fields.

**Solution**

```python
import annotationlib

class Model:
    def __init_subclass__(cls):
        cls._fields = annotationlib.get_annotations(cls)

    def __init__(self, **data):
        for name, kind in self._fields.items():
            if name in data:
                setattr(self, name, kind(data[name]))
            elif hasattr(type(self), name):
                setattr(self, name, getattr(type(self), name))
            else:
                raise TypeError(f"{name} is missing")

    def __repr__(self):
        return f"{type(self).__name__}({vars(self)})"

class User(Model):
    name: str
    age: int
    city: str = "Rome"

print(User(name="Ana", age="31"))
User(name="Bo")
```

```text
User({'name': 'Ana', 'age': 31, 'city': 'Rome'})

TypeError: age is missing
```

Forty years of ideas in 20 lines. The real Pydantic does this with a core written in Rust and far better error messages. (`annotationlib` is new in Python 3.14. Older versions use `cls.__annotations__`.)
:::

:::remember
- Order of the search: data descriptor, object, class, `__getattr__`.
- A descriptor is a reusable property with `__get__` and `__set__`.
- Methods, properties and class methods are all built with descriptors.
- `__init_subclass__` replaces most metaclasses.
- Know this to understand libraries. Use it rarely.
:::
