# Real Time, Files and Background Jobs

:::goals
- Send live events with SSE
- Talk in both directions with WebSockets
- Move long work into a queue with workers
- Never lose an event, with the outbox
- Let browsers upload directly to a file store
:::

## Three ways to live data

:::eli10 Radio, telephone, asking again
You want to know the football score. You can ask every minute (polling). You can switch on the radio, which tells you as soon as something happens (server-sent events). Or you can phone a friend in the stadium, and both of you talk (WebSocket).
:::

| | Direction | Good for |
|---|---|---|
| Polling | client asks again and again | rare changes, simplest |
| SSE | server → client | notifications, progress, text from an AI model |
| WebSocket | both | chat, games, editing together |

## Server-sent events

```python local
import asyncio
from collections.abc import AsyncIterable
from typing import Annotated
from fastapi import FastAPI, Header
from fastapi.sse import EventSourceResponse, ServerSentEvent
from fastapi.testclient import TestClient

app = FastAPI()

@app.get("/progress", response_class=EventSourceResponse)
async def progress(last_event_id: Annotated[int, Header()] = 0) -> AsyncIterable[ServerSentEvent]:
    for step in range(last_event_id + 1, 4):
        await asyncio.sleep(0.001)
        yield ServerSentEvent(data={"percent": step * 33}, event="progress", id=str(step))
    yield ServerSentEvent(data="ok", event="done")

client = TestClient(app)
print(client.get("/progress", headers={"Last-Event-ID": "2"}).text)
```

```text
event: progress
data: {"percent": 99}
id: 3

event: done
data: "ok"
```

In the browser:

```js norun
const source = new EventSource("/progress");
source.addEventListener("progress", (e) => console.log(JSON.parse(e.data).percent));
source.addEventListener("done", () => source.close());
```

The browser connects again on its own and sends the last `id` in the header `Last-Event-ID`, so nothing is lost. FastAPI sends a sign of life every 15 seconds. If you use Nginx, switch off its buffer for this path (volume 3).

## WebSockets

```python local
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.testclient import TestClient

class Room:
    def __init__(self):
        self.people: dict[WebSocket, str] = {}

    async def join(self, ws: WebSocket, name: str):
        await ws.accept()
        self.people[ws] = name

    async def send_all(self, message: dict):
        for ws in list(self.people):
            try:
                await ws.send_json(message)
            except RuntimeError:                      # connection is dead
                self.people.pop(ws, None)

app, room = FastAPI(), Room()

@app.websocket("/chat")
async def chat(ws: WebSocket, name: str):
    await room.join(ws, name)
    try:
        while True:
            text = await ws.receive_text()
            await room.send_all({"from": name, "text": text[:500]})
    except WebSocketDisconnect:
        room.people.pop(ws, None)
        await room.send_all({"from": "system", "text": f"{name} left"})

with TestClient(app) as client:                       # "with": one event loop for both
    with client.websocket_connect("/chat?name=ana") as ana:
        with client.websocket_connect("/chat?name=bo") as bo:
            ana.send_text("hi")
            print(bo.receive_json())
            ana.receive_json()
        print(ana.receive_json())
```

```text
{'from': 'ana', 'text': 'hi'}
{'from': 'system', 'text': 'bo left'}
```

What you need for real use:

- **Login**: check the cookie or a short-lived ticket before `accept()`. CORS does not apply to WebSockets, so check the `Origin` header yourself.
- **Several servers**: Ana is on server 1 and Bo on server 2. Each server must pass messages on, for example through Redis pub/sub:

```mermaid
flowchart LR
  A["Ana"] <--> S1["Server 1"]
  B["Bo"] <--> S2["Server 2"]
  S1 <--> R["Redis pub/sub"]
  S2 <--> R
```

- The client connects again after an interruption, with growing pauses, and loads what it has missed.

## Long work belongs into a queue

:::eli10 The dry cleaner
You bring a coat. Nobody cleans it while you wait at the counter. You get a slip with a number: "ready on Friday". In the back room, others work through the pile. If one of them is ill, the pile stays where it is, and nothing is lost.
:::

A request should be finished in less than a second. Creating a PDF, converting a film, sending 10,000 mails: that goes to a **worker**, a process of its own.

```mermaid
sequenceDiagram
  participant C as Client
  participant A as API
  participant Q as Queue
  participant W as Worker
  C->>A: POST /reports
  A->>Q: job 17
  A-->>C: 202 Accepted, Location /reports/17
  Q->>W: job 17
  W->>W: works for two minutes
  C->>A: GET /reports/17
  A-->>C: status running
  W->>A: result saved
  C->>A: GET /reports/17
  A-->>C: status done, link to the file
```

| Tool | Character |
|---|---|
| Celery | the classic; many features, much configuration |
| ARQ, Taskiq | small, async, Redis |
| Dramatiq, RQ | simple, sync |
| a table in PostgreSQL | no additional server; often enough |

The last one is worth understanding, because it shows what every queue does:

```python local
import sqlite3
from datetime import datetime, timedelta

db = sqlite3.connect(":memory:")
db.execute("""CREATE TABLE jobs (
    id INTEGER PRIMARY KEY, kind TEXT, state TEXT DEFAULT 'waiting',
    attempts INT DEFAULT 0, run_after TEXT)""")

def take(now):
    with db:                       # PostgreSQL: … ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED
        return db.execute("""
            UPDATE jobs SET state = 'running', attempts = attempts + 1
            WHERE id = (SELECT id FROM jobs WHERE state = 'waiting' AND run_after <= ?
                        ORDER BY id LIMIT 1)
            RETURNING id, kind, attempts""", (now.isoformat(),)).fetchone()

def work(now, handlers, max_attempts=3):
    job = take(now)
    if job is None:
        return False
    job_id, kind, attempts = job
    try:
        handlers[kind]()
        state, later = "done", now
    except Exception as e:
        state = "failed" if attempts >= max_attempts else "waiting"
        later = now + timedelta(seconds=10 * 2 ** attempts)       # wait longer each time
        print(f"job {job_id}, attempt {attempts}: {e}")
    with db:
        db.execute("UPDATE jobs SET state = ?, run_after = ? WHERE id = ?",
                   (state, later.isoformat(), job_id))
    return True

now = datetime(2026, 12, 28)
db.executemany("INSERT INTO jobs (kind, run_after) VALUES (?, ?)",
               [("mail", now.isoformat()), ("pdf", now.isoformat())])

def broken(): raise RuntimeError("no paper")
for minute in range(5):
    while work(now + timedelta(minutes=minute), {"mail": lambda: None, "pdf": broken}):
        pass
print(db.execute("SELECT kind, state, attempts FROM jobs").fetchall())
```

```text
job 2, attempt 1: no paper
job 2, attempt 2: no paper
job 2, attempt 3: no paper
[('mail', 'done', 1), ('pdf', 'failed', 3)]
```

Every queue can deliver a job **twice**, for example if a worker dies right after its work. So jobs must be idempotent: "set the status to sent", not "add one".

## The outbox: save and send

You save an order and then send an event to a queue. What if the server crashes between the two? The order exists, and nobody packs it. A transaction over both does not exist.

```mermaid
flowchart LR
  A["API"] -- one transaction --> T[("orders + outbox")]
  R["Relay: reads the outbox"] --> T
  R --> Q["Queue, mail, webhook"]
```

Write the event into a table `outbox` **in the same transaction** as the order. A small process reads it, sends the event, and marks it. If it crashes, it sends the event again: at least once, never lost.

## Big files past the API

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant S as File store (S3)
  B->>A: I want to upload cat.jpg, 3 MB
  A->>A: allowed? size and type fine?
  A-->>B: signed address, valid for 5 minutes
  B->>S: PUT the file directly
  B->>A: finished
  A->>S: check size and type, then save the key
```

```python norun
import boto3
from botocore.config import Config

s3 = boto3.client("s3", config=Config(signature_version="s3v4"))

@app.post("/uploads")
def start_upload(data: UploadIn, user: CurrentUser) -> dict:
    key = f"users/{user.id}/{uuid4()}"
    url = s3.generate_presigned_url(
        "put_object",
        Params={"Bucket": "shop-uploads", "Key": key,
                "ContentType": data.content_type, "ContentLength": data.size},
        ExpiresIn=300,
    )
    return {"url": url, "key": key}
```

Your server never sees the bytes, so ten uploads of 2 GB each do not trouble it. Store only the key in the database, and create signed addresses for reading as well.

## Practice

:::question Q1. SSE or WebSocket for a progress bar?
**Answer:** SSE. Only the server speaks, the browser reconnects on its own, and it is normal HTTP.
:::

:::question Q2. Why is 202 the right status for a long job?
**Answer:** The request was accepted but is not finished. `Location` shows where the state can be asked for.
:::

:::question Q3. Why must jobs be idempotent?
**Answer:** A queue may deliver a job twice after a crash. The second run must not do any damage.
:::

:::question Q4. What problem does the outbox solve?
**Answer:** Saving in the database and sending a message cannot be done in one transaction. The outbox saves the event together with the data, and a second process sends it reliably.
:::

:::question Q5. Why do chats with two servers need something like Redis?
**Answer:** Each server knows only its own connections. Redis pub/sub passes messages on between the servers.
:::

:::exercise 202 and a status
Write `POST /reports` and `GET /reports/{id}` with a dictionary as the store. The status is `waiting`, `running`, `done` or `failed`.

**Solution**

```python local
from itertools import count
from typing import Literal
from fastapi import BackgroundTasks, FastAPI, HTTPException, Response
from fastapi.testclient import TestClient
from pydantic import BaseModel

class Report(BaseModel):
    id: int
    status: Literal["waiting", "running", "done", "failed"] = "waiting"
    url: str | None = None

app, reports, ids = FastAPI(), {}, count(1)

def create_file(report: Report):
    report.status = "running"
    try:
        report.url, report.status = f"/files/{report.id}.pdf", "done"
    except Exception:
        report.status = "failed"
        raise

@app.post("/reports", status_code=202)
def start(tasks: BackgroundTasks, response: Response) -> Report:
    report = reports.setdefault(n := next(ids), Report(id=n))
    tasks.add_task(create_file, report)
    response.headers.update({"Location": f"/reports/{n}", "Retry-After": "2"})
    return report.model_copy()

@app.get("/reports/{report_id}")
def status(report_id: int) -> Report:
    if report_id not in reports:
        raise HTTPException(404, "no such report")
    return reports[report_id]

client = TestClient(app)
r = client.post("/reports")
print(r.status_code, r.json()["status"], client.get(r.headers["location"]).json())
```

```text
202 waiting {'id': 1, 'status': 'done', 'url': '/files/1.pdf'}
```

For real work, replace the dictionary by a table and `BackgroundTasks` by a queue. The API stays the same.
:::

:::exercise Which tool?
(a) Show the price of a share live. (b) Resize a photo after the upload. (c) A drawing board for five people. (d) Send an invoice after the payment.

**Solution**

(a) SSE. (b) A job in a queue. (c) WebSocket. (d) A job through the outbox: the payment is saved, so the invoice must not get lost; and idempotent, so that it is not sent twice.
:::

:::remember
- SSE for one direction, WebSocket for both, polling if it is rare.
- Requests are short; long work goes to workers, with 202.
- Jobs may run twice: make them idempotent.
- Outbox: the event is saved together with the data.
- Files go directly to the file store with a signed address.
:::
