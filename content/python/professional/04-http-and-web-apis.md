# Using Web APIs

:::goals
- Call APIs with httpx
- Handle status codes, time limits and repeats
- Write a small client class
- Load many things at the same time
- Test without a network
:::

## A letter and an answer

:::eli10 Ordering by post
You send a letter with an order to a shop. The shop sends back a parcel or a note: "sold out", "address unknown". Each letter gets exactly one answer. Web APIs work like that, only faster.
:::

A **request** has a method (`GET`, `POST` …), an address, headers and sometimes a body. The **response** has a status code, headers and a body, mostly JSON.

```python norun
import httpx

r = httpx.get("https://api.example.com/users", params={"page": 2}, timeout=5)
r.raise_for_status()          # an error for 4xx and 5xx
for user in r.json()["items"]:
    print(user["name"])

httpx.post("https://api.example.com/users", json={"name": "Ana"},
           headers={"Authorization": "Bearer TOKEN"})
```

| Status | Meaning | What do you do? |
|---|---|---|
| 2xx | it worked | use the data |
| 3xx | it is somewhere else | `follow_redirects=True` |
| 400, 422 | your request is wrong | repair it, do not repeat it |
| 401, 403 | who are you? / not allowed | check the key |
| 404 | does not exist | often a normal case |
| 429 | too many requests | wait, then try again |
| 5xx | the server has a problem | wait, then try again |

In this chapter, a *mock transport* plays the server, so that the examples run without a network.

```python local
import httpx

def server(request):
    if request.url.path == "/users/1":
        return httpx.Response(200, json={"id": 1, "name": "Ana"})
    return httpx.Response(404, json={"detail": "not found"})

with httpx.Client(base_url="https://api.test", transport=httpx.MockTransport(server)) as client:
    r = client.get("/users/1")
    print(r.status_code, r.json(), r.headers["content-type"])
    r = client.get("/users/9")
    print(r.status_code, r.is_success)
    r.raise_for_status()
```

```text
200 {'id': 1, 'name': 'Ana'} application/json
404 False

httpx.HTTPStatusError: Client error '404 Not Found' for url 'https://api.test/users/9'
```

:::note requests, httpx or urllib?
`requests` is the old classic and only works synchronously. `httpx` looks almost the same, has time limits switched on, and can work with async and HTTP/2. `urllib` is built in and enough for simple scripts without packages.
:::

## Use a client

`httpx.get()` opens a new connection each time. A `Client` keeps connections open and reuses them, which is several times faster for many requests to one server. It also holds the common address, headers and time limits.

## Time limits, always

```python norun
timeout = httpx.Timeout(10, connect=3)     # 3 s to connect, 10 s for everything else
client = httpx.Client(timeout=timeout)
```

A request without a time limit can hang forever, and your program with it.

## Repeat, but politely

```python local
import httpx
import random
import time

RETRY = {429, 500, 502, 503, 504}

def get(client, url, attempts=4, base=0.01):
    for n in range(attempts):
        try:
            r = client.get(url)
            if r.status_code not in RETRY:
                r.raise_for_status()
                return r.json()
            wait = float(r.headers.get("retry-after", 0))
        except httpx.TransportError:
            wait = 0
        print("attempt", n + 1, "failed")
        time.sleep(max(wait, base * 2 ** n * random.uniform(0.5, 1)))
    raise RuntimeError(f"{url}: no success after {attempts} attempts")

answers = iter([httpx.Response(503), httpx.Response(429, headers={"retry-after": "0.01"}),
                httpx.Response(200, json={"ok": True})])
client = httpx.Client(base_url="https://api.test",
                      transport=httpx.MockTransport(lambda request: next(answers)))
print(get(client, "/x"))
```

```text
attempt 1 failed
attempt 2 failed
{'ok': True}
```

- Wait longer each time: 1 s, 2 s, 4 s. This is **exponential backoff**.
- Add some chance (**jitter**), so that a thousand clients do not all come back in the same second.
- Respect `Retry-After`.
- Repeat only what may be done twice. `GET` is safe. For `POST`, a payment could happen twice; use an *idempotency key* if the API offers one.

## A class for each API

Hide the details in one place. The rest of the program should not know about addresses and status codes:

```python local
from dataclasses import dataclass
from collections.abc import Iterator
import httpx

class ApiError(Exception):
    pass

@dataclass(frozen=True)
class User:
    id: int
    name: str

class UsersApi:
    def __init__(self, token: str, transport: httpx.BaseTransport | None = None):
        self._http = httpx.Client(
            base_url="https://api.test", timeout=5, transport=transport,
            headers={"Authorization": f"Bearer {token}"},
        )

    def get(self, user_id: int) -> User | None:
        r = self._http.get(f"/users/{user_id}")
        if r.status_code == 404:
            return None
        if r.is_error:
            raise ApiError(f"status {r.status_code}: {r.text[:100]}")
        data = r.json()
        return User(data["id"], data["name"])

    def all(self) -> Iterator[User]:
        cursor = None
        while True:                            # page after page
            params = {"cursor": cursor} if cursor else {}
            page = self._http.get("/users", params=params).raise_for_status().json()
            yield from (User(u["id"], u["name"]) for u in page["items"])
            cursor = page["next"]
            if cursor is None:
                return

def server(request):
    if request.url.path != "/users":
        return httpx.Response(404)
    if request.url.params.get("cursor") == "p2":
        return httpx.Response(200, json={"items": [{"id": 3, "name": "Cy"}], "next": None})
    items = [{"id": 1, "name": "Ana"}, {"id": 2, "name": "Bo"}]
    return httpx.Response(200, json={"items": items, "next": "p2"})

api = UsersApi("secret", httpx.MockTransport(server))
print([u.name for u in api.all()], api.get(99))
```

```text
['Ana', 'Bo', 'Cy'] None
```

The generator hides the pages. The caller sees one stream of users.

## Many at once

```python local
import asyncio
import httpx

async def server(request):
    await asyncio.sleep(0.01)
    return httpx.Response(200, json={"path": request.url.path})

async def main():
    gate = asyncio.Semaphore(5)
    async with httpx.AsyncClient(base_url="https://api.test",
                                 transport=httpx.MockTransport(server)) as client:
        async def load(n):
            async with gate:
                return (await client.get(f"/items/{n}")).json()["path"]
        print(await asyncio.gather(*(load(n) for n in range(4))))

asyncio.run(main())
```

```text
['/items/0', '/items/1', '/items/2', '/items/3']
```

## Big files

Do not load a film into memory. Take it in pieces:

```python norun
with httpx.stream("GET", url) as r, open("film.mp4", "wb") as f:
    r.raise_for_status()
    for chunk in r.iter_bytes():
        f.write(chunk)
```

## Practice

:::question Q1. What does raise_for_status do?
**Answer:** It raises an error for status codes from 400 on. Without it, an error page is treated like good data.
:::

:::question Q2. Which responses are worth another try?
**Answer:** 429, 500, 502, 503, 504 and connection problems. A 400, 401, 403 or 404 will not get better by repeating.
:::

:::question Q3. Why use a Client instead of httpx.get?
**Answer:** It reuses open connections, and it holds the common settings. That is faster and shorter.
:::

:::question Q4. What is jitter good for?
**Answer:** It spreads the repeats of many clients over time. Otherwise all come back at the same moment and knock the server over again.
:::

:::question Q5. Where does the API key belong?
**Answer:** In an environment variable and then in a header. Never in the code and not in the address, because addresses land in log files.
:::

:::exercise A weather client
Write `temperature(client, city)`: it calls `/weather?city=…`, returns the number, `None` for an unknown city, and raises a clear error if the field is missing. Test it with a mock transport.

**Solution**

```python local
import httpx

def temperature(client, city):
    r = client.get("/weather", params={"city": city})
    if r.status_code == 404:
        return None
    data = r.raise_for_status().json()
    try:
        return float(data["temp"])
    except (KeyError, TypeError, ValueError) as e:
        raise ValueError(f"unexpected answer: {data}") from e

def server(request):
    match request.url.params["city"]:
        case "Rome": return httpx.Response(200, json={"temp": 12.5})
        case "Oslo": return httpx.Response(200, json={"error": "sensor"})
        case _: return httpx.Response(404)

client = httpx.Client(base_url="https://api.test", transport=httpx.MockTransport(server))
print(temperature(client, "Rome"), temperature(client, "Atlantis"))
temperature(client, "Oslo")
```

```text
12.5 None

ValueError: unexpected answer: {'error': 'sensor'}
```

Never trust an answer blindly, even with status 200.
:::

:::exercise Stop asking a dead server
Write a **circuit breaker**: after three errors in a row it refuses at once for 30 seconds, instead of waiting for a time limit each time.

**Solution**

```python
class CircuitOpen(Exception):
    pass

class Breaker:
    def __init__(self, limit=3, pause=30, clock=None):
        self.limit, self.pause, self.clock = limit, pause, clock
        self.errors, self.open_until = 0, 0

    def call(self, f):
        if self.clock() < self.open_until:
            raise CircuitOpen("not trying, the service is down")
        try:
            result = f()
        except ConnectionError:
            self.errors += 1
            if self.errors >= self.limit:
                self.open_until = self.clock() + self.pause
            raise
        self.errors = 0
        return result

now, real_calls = 0, 0
def broken():
    global real_calls
    real_calls += 1
    raise ConnectionError

b = Breaker(clock=lambda: now)
for _ in range(10):
    try:
        b.call(broken)
    except (ConnectionError, CircuitOpen):
        pass
print("real calls:", real_calls)
now = 31
print(b.call(lambda: "it works again"))
```

```text
real calls: 3
it works again
```

The breaker protects both sides: your program stays quick, and the other server gets time to recover.
:::

:::remember
- One `Client`, always a time limit, `raise_for_status`.
- Repeat only for 429, 5xx and connection problems, with growing pauses and jitter.
- One class for each foreign API, with your own types and errors.
- Page through with a generator, load at the same time with a limit.
- Test with a mock transport.
:::
