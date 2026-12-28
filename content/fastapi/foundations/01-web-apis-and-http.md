# Web APIs and HTTP

:::goals
- Explain what an API is and who uses it
- Read an HTTP request and its response
- Know what FastAPI adds to Python
- Name the parts that work together
:::

## What is an API?

:::eli10 The waiter between table and kitchen
You sit at a table, and the kitchen is behind a door. You do not walk into the kitchen. You tell the waiter what you want, from the menu. The waiter brings your wish to the kitchen and comes back with the food. The menu says what you can order. An API is waiter and menu for programs.
:::

An **API** (application programming interface) is a set of agreed calls between programs. A **web API** uses the language of the web, HTTP. A phone app, a website and a partner company can all talk to the same API:

```mermaid
flowchart LR
  A["Website"] --> API
  B["Phone app"] --> API
  C["Partner company"] --> API
  API["Your FastAPI server"] --> D["Database"]
  API --> E["Payment service"]
```

The apps never touch the database. The API decides who may do what.

## One request, one response

```text noout
POST /orders HTTP/1.1                    method, path
Host: api.shop.example                   headers: facts about the request
Content-Type: application/json
Authorization: Bearer eyJhbGci...

{"product_id": 7, "count": 2}            body: the data
```

```text noout
HTTP/1.1 201 Created                     status code
Content-Type: application/json
Location: /orders/118

{"id": 118, "status": "new"}
```

| Part | Question it answers |
|---|---|
| Method | what should happen? `GET` read, `POST` create, `PUT` replace, `PATCH` change, `DELETE` remove |
| Path | with what? `/orders/118` |
| Query | with which options? `?page=2&sort=date` |
| Headers | extra facts: format, language, who is asking |
| Body | the data itself, usually JSON |
| Status code | how did it go? 2xx good, 4xx your mistake, 5xx my mistake |

HTTP has **no memory**. Each request must bring everything the server needs, for example the proof of who you are. That sounds inconvenient, but it means any server can answer any request, and so you can run many of them.

## What FastAPI does

FastAPI is a Python framework for APIs. You write normal functions with type hints. From these hints, FastAPI

1. reads values out of the address, headers and body,
2. converts and checks them, and answers with a clear error if something is wrong,
3. turns your result into JSON,
4. writes the documentation, with a page to try everything out.

```python local
from fastapi import FastAPI
from fastapi.testclient import TestClient

app = FastAPI()

@app.get("/square/{number}")
def square(number: int) -> dict[str, int]:
    return {"result": number * number}

client = TestClient(app)
print(client.get("/square/7").json())
bad = client.get("/square/seven")
print(bad.status_code, bad.json()["detail"][0]["msg"])
```

```text
{'result': 49}
422 Input should be a valid integer, unable to parse string as an integer
```

One word, `int`, did the conversion, the check, the error message and the documentation.

:::note TestClient in this book
`TestClient` calls the app directly, without a server and a network. The examples can therefore show real answers. In the next chapter you start a real server.
:::

## Who does what?

```mermaid
flowchart TD
  B["Client: browser or app"] -- HTTP --> U["Uvicorn: the server, speaks HTTP"]
  U -- ASGI --> S["Starlette: routing, requests, responses"]
  S --> F["FastAPI: parameters, dependencies, docs"]
  F --> P["Pydantic: checks and converts data"]
  F --> Y["Your functions"]
```

- **Uvicorn** opens the network port and translates HTTP to Python.
- **ASGI** is the agreed plug between servers and Python apps. That is why you can exchange the server.
- **Starlette** is the web framework below FastAPI.
- **Pydantic** checks data. Its core is written in Rust and is fast.

## FastAPI, Flask or Django?

| | FastAPI | Flask | Django |
|---|---|---|---|
| Made for | APIs | small web apps | big websites with pages |
| Checks data | yes, from type hints | with extra packages | with forms or extra packages |
| Documentation | automatic | extra package | extra package |
| Database | you choose | you choose | its own ORM, admin pages |
| async | from the start | partly | partly |

If you need an admin interface and HTML pages ready on the first day, Django is a good choice. For an API behind an app or a JavaScript website, FastAPI is.

## Practice

:::question Q1. Why does the phone app not talk to the database directly?
**Answer:** Then everybody with the app would hold the password of the database. The API checks who is asking and what they may see. It can also change the database without breaking the apps.
:::

:::question Q2. What does it mean that HTTP is stateless?
**Answer:** The server does not remember earlier requests. Each request brings along everything that is needed, for example a token. So any server can handle it.
:::

:::question Q3. What is the difference between 4xx and 5xx?
**Answer:** With 4xx, the client made a mistake: wrong data, not logged in, wrong address. With 5xx, the server failed, although the request may be fine.
:::

:::question Q4. Which jobs does the type hint int do in FastAPI?
**Answer:** It converts the text from the address into a number, checks it, creates the error message, and appears in the documentation.
:::

:::question Q5. What is Uvicorn?
**Answer:** The server program. It accepts connections, reads HTTP, and calls your app through ASGI.
:::

:::exercise Read a request
What does this request ask for, and which answer do you expect? `GET /books?author=Orwell&limit=5` with the header `Accept: application/json`.

**Solution**

It reads books (GET changes nothing), only those by Orwell, five at most, and wants JSON. Expected: status 200 and a list with up to five books. If there are none, the answer is an **empty list** with 200, not 404: the collection exists, it is just empty.
:::

:::exercise Design a menu
Which calls does a to-do app need? Write down method and path for: all tasks, one task, a new task, mark as done, delete.

**Solution**

| Wish | Call |
|---|---|
| all tasks | `GET /tasks` |
| one task | `GET /tasks/7` |
| a new task | `POST /tasks` |
| mark as done | `PATCH /tasks/7` with `{"done": true}` |
| delete | `DELETE /tasks/7` |

The path names a **thing**, and the method says what to do with it. `POST /deleteTask?id=7` would mix both.
:::

:::remember
- An API is a menu for programs. A web API speaks HTTP.
- Request: method, path, headers, body. Response: status, headers, body.
- HTTP has no memory; each request is complete.
- FastAPI turns type hints into checks, conversion and documentation.
- Uvicorn serves, Starlette routes, Pydantic checks, and you write functions.
:::
