# Your First API

:::goals
- Create a project and start the server
- Use the automatic documentation
- Write routes with different methods
- Understand reload and what happens at the start
:::

## Set up

```bash
uv init shop-api
cd shop-api
uv add "fastapi[standard]"
```

`[standard]` also installs Uvicorn, the `fastapi` command and what is needed for forms and tests. File `main.py`:

```python norun
from fastapi import FastAPI

app = FastAPI(title="Shop API", version="1.0.0")

@app.get("/")
def home() -> dict[str, str]:
    return {"message": "Hello from the shop"}
```

```bash
uv run fastapi dev main.py
```

```text noout
server   Server started at http://127.0.0.1:8000
server   Documentation at http://127.0.0.1:8000/docs
```

Open `http://127.0.0.1:8000` in the browser. You see your JSON.

- `127.0.0.1` (also `localhost`) is your own computer. Nobody else can reach it.
- `8000` is the **port**, a kind of door number, because many programs can listen on one computer.
- `fastapi dev` restarts the server each time you save a file. For production there is `fastapi run`.

## The page /docs

:::eli10 A menu that cooks
Imagine a menu in which you tap on a dish, and it appears on the table for you to taste. `/docs` is such a menu. It lists all calls, and you can try each one with a click.
:::

Open `http://127.0.0.1:8000/docs`. Nobody had to write this page. FastAPI describes your API in a file named `/openapi.json`, in the standard format **OpenAPI**. The page reads that file. Other tools can read it too and create, for example, a client for TypeScript.

## Routes

A **route** connects a method and a path with a function:

```python local
from fastapi import FastAPI
from fastapi.testclient import TestClient

app = FastAPI()
tasks: dict[int, str] = {1: "buy tea"}

@app.get("/tasks")
def list_tasks():
    """All tasks, by number."""
    return tasks

@app.post("/tasks", status_code=201)
def create_task(title: str):
    new_id = max(tasks, default=0) + 1
    tasks[new_id] = title
    return {"id": new_id, "title": title}

@app.delete("/tasks/{task_id}", status_code=204)
def delete_task(task_id: int):
    tasks.pop(task_id, None)

client = TestClient(app)
print(client.post("/tasks", params={"title": "read"}).json())
print(client.get("/tasks").json())
print(client.delete("/tasks/1").status_code, client.get("/tasks").json())
print(client.put("/tasks").status_code, client.get("/nothing").json())
```

```text
{'id': 2, 'title': 'read'}
{'1': 'buy tea', '2': 'read'}
204 {'2': 'read'}
405 {'detail': 'Not Found'}
```

- The same path with another method is another route.
- The docstring appears in `/docs`.
- An unknown path gives 404, and a known path with the wrong method gives 405. FastAPI does both on its own.
- Dictionaries, lists, dataclasses and Pydantic models become JSON.

:::warning The order counts
Routes are tried from top to bottom.

```python local
from fastapi import FastAPI
from fastapi.testclient import TestClient

app = FastAPI()

@app.get("/users/me")            # must come first
def me():
    return "that is you"

@app.get("/users/{user_id}")
def user(user_id: int):
    return user_id

client = TestClient(app)
print(client.get("/users/me").json(), client.get("/users/5").json())
```

```text
that is you 5
```

The other way round, `/users/me` would reach the second route, and "me" is not an int: error 422.
:::

## What happens at the start

```mermaid
sequenceDiagram
  participant T as Terminal
  participant U as Uvicorn
  participant M as main.py
  T->>U: fastapi dev main.py
  U->>M: import the file
  M->>M: app = FastAPI(), each @app.get registers a route
  M-->>U: the app
  U->>U: open port 8000 and wait
  Note over U: from now on: request in, response out
```

The decorators run **once**, at the import. The functions run at **each request**.

The dictionary `tasks` lives in the memory of the server. After a restart it is empty again, and with two server processes each has its own. That is fine for learning. Real data goes into a database (volume 2).

## Call it from somewhere else

```bash
curl http://127.0.0.1:8000/tasks
curl -X POST "http://127.0.0.1:8000/tasks?title=read"
```

From a web page: `const tasks = await (await fetch("http://127.0.0.1:8000/tasks")).json()`. If page and API have different addresses, you also need CORS (chapter 10).

## Practice

:::question Q1. What is the difference between fastapi dev and fastapi run?
**Answer:** `dev` restarts after each change and listens only on your own computer. `run` is for production: no reload, reachable from outside, and it can start several workers.
:::

:::question Q2. Where does the page /docs come from?
**Answer:** FastAPI creates a description in the OpenAPI format from your routes and type hints. The page is a tool named Swagger UI that shows it.
:::

:::question Q3. A browser shows 405 Method Not Allowed. What does that mean?
**Answer:** The path exists, but not with this method. The address line of a browser always sends GET, so you cannot test a POST route with it. Use `/docs` or curl.
:::

:::question Q4. Why is data in a global dictionary not enough?
**Answer:** It disappears at each restart, and several server processes do not share it.
:::

:::question Q5. Why does /users/me have to stand before /users/{user_id}?
**Answer:** The first route that fits wins. `{user_id}` fits to "me" as well.
:::

:::exercise A dice API
Write `GET /roll`, which returns a random number from 1 to 6, and `GET /roll/{count}` for several dice.

**Solution**

```python local
import secrets
from fastapi import FastAPI
from fastapi.testclient import TestClient

app = FastAPI()

def die() -> int:
    return secrets.randbelow(6) + 1

@app.get("/roll")
def roll_one():
    return {"roll": die()}

@app.get("/roll/{count}")
def roll_many(count: int):
    rolls = [die() for _ in range(count)]
    return {"rolls": rolls, "sum": sum(rolls)}

client = TestClient(app)
r = client.get("/roll/3").json()
print(len(r["rolls"]), r["sum"] == sum(r["rolls"]), 1 <= client.get("/roll").json()["roll"] <= 6)
```

```text
3 True True
```

What happens with `/roll/1000000000`? The server would calculate for a long time. The next chapter shows how to set limits.
:::

:::exercise Health check
Servers are often asked: "Are you alive?" Write `GET /health`, which returns the status and the version, and keep it out of the documentation.

**Solution**

```python local
from fastapi import FastAPI
from fastapi.testclient import TestClient

app = FastAPI(version="1.4.0")

@app.get("/health", include_in_schema=False)
def health():
    return {"status": "ok", "version": app.version}

client = TestClient(app)
print(client.get("/health").json(), "/health" in client.get("/openapi.json").json()["paths"])
```

```text
{'status': 'ok', 'version': '1.4.0'} False
```
:::

:::remember
- `uv add "fastapi[standard]"`, then `fastapi dev main.py`.
- `@app.get("/path")` registers the function below it.
- `/docs` shows and tries everything; `/openapi.json` is for tools.
- Special paths come before paths with a placeholder.
- Memory is not storage.
:::
