# Headers, Cookies, Forms and Files

:::goals
- Read and set headers and cookies
- Receive forms and uploads
- Check uploads before you accept them
- Work with the raw request when nothing else helps
:::

## Headers

:::eli10 The label on the parcel
A parcel has things inside, and a label outside: sender, weight, "fragile". The label is not the present, but the postman needs it. Headers are the label of a request.
:::

```python local
from typing import Annotated
from fastapi import FastAPI, Header, Response
from fastapi.testclient import TestClient

app = FastAPI()

@app.get("/hello")
def hello(
    response: Response,
    user_agent: Annotated[str | None, Header()] = None,
    accept_language: Annotated[str, Header()] = "en",
):
    response.headers["X-Version"] = "1.2"
    return {"agent": user_agent, "text": "Ciao" if accept_language.startswith("it") else "Hello"}

r = TestClient(app).get("/hello", headers={"Accept-Language": "it-IT"})
print(r.json(), r.headers["x-version"])
```

```text
{'agent': 'testclient', 'text': 'Ciao'} 1.2
```

`user_agent` becomes `User-Agent`: FastAPI replaces `_` by `-`, and capital letters do not matter in headers.

Some you will meet often:

| Header | Direction | Meaning |
|---|---|---|
| `Authorization` | request | proof of who you are |
| `Content-Type` | both | format of the body |
| `Accept`, `Accept-Language` | request | wanted format, language |
| `Location` | response | address of the new thing |
| `Cache-Control`, `ETag` | response | may it be kept? |
| `Retry-After` | response | come back in … seconds |
| `X-Request-ID` | both | number to follow a request through all logs |

## Cookies

:::eli10 The stamp on your hand
At a festival you get a stamp on your hand. You can go out and come in again without showing the ticket each time. A cookie is such a stamp: the server gives it to the browser, and the browser shows it each time.
:::

```python local
from typing import Annotated
from fastapi import Cookie, FastAPI, Response
from fastapi.testclient import TestClient

app = FastAPI()

@app.post("/login")
def login(response: Response):
    response.set_cookie("session", "abc123", httponly=True, secure=True,
                        samesite="lax", max_age=3600)
    return "welcome"

@app.get("/me")
def me(session: Annotated[str | None, Cookie()] = None):
    return session or "who are you?"

@app.post("/logout")
def logout(response: Response):
    response.delete_cookie("session", httponly=True, secure=True, samesite="lax")

client = TestClient(app, base_url="https://testserver")
print(client.get("/me").json())
print(client.post("/login").headers["set-cookie"])
print(client.get("/me").json())
```

```text
who are you?
session=abc123; HttpOnly; Max-Age=3600; Path=/; SameSite=lax; Secure
abc123
```

| Option | Protects against |
|---|---|
| `httponly` | scripts in the page that steal the cookie |
| `secure` | reading it on the way: only sent with HTTPS |
| `samesite="lax"` | other websites that send requests in your name |
| `max_age` | cookies that live forever |

## Forms

HTML forms do not send JSON. For them there is `Form`:

```python local
from typing import Annotated
from fastapi import FastAPI, Form
from fastapi.testclient import TestClient
from pydantic import BaseModel, Field

class Contact(BaseModel):
    name: str = Field(min_length=1)
    text: str = Field(max_length=500)

app = FastAPI()

@app.post("/contact")
def contact(form: Annotated[Contact, Form()]):
    return f"thank you, {form.name}"

print(TestClient(app).post("/contact", data={"name": "Ana", "text": "hi"}).json())
```

```text
thank you, Ana
```

A request has only **one** body. So a route takes either JSON or a form, not both.

## Uploads

```python local
from typing import Annotated
from uuid import uuid4
from pathlib import Path
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.testclient import TestClient

app = FastAPI()
FOLDER = Path("uploads")
FOLDER.mkdir()
MAX = 1_000_000
SIGNATURES = {b"\x89PNG": ".png", b"\xff\xd8\xff": ".jpg"}

@app.post("/photos", status_code=201)
def upload(photo: Annotated[UploadFile, File(description="PNG or JPEG, up to 1 MB")]):
    start = photo.file.read(4)
    suffix = next((s for sig, s in SIGNATURES.items() if start.startswith(sig)), None)
    if suffix is None:
        raise HTTPException(415, "only PNG and JPEG")
    path, size = FOLDER / f"{uuid4().hex}{suffix}", len(start)
    try:
        with path.open("wb") as out:
            out.write(start)
            while chunk := photo.file.read(64 * 1024):      # piece by piece
                size += len(chunk)
                if size > MAX:
                    raise HTTPException(413, "too big")
                out.write(chunk)
    except HTTPException:
        path.unlink()
        raise
    return {"size": size, "suffix": path.suffix, "original": photo.filename}

client = TestClient(app)
png = b"\x89PNG" + b"0" * 100
print(client.post("/photos", files={"photo": ("cat.png", png)}).json())
print(client.post("/photos", files={"photo": ("cat.png", b"#!/bin/sh")}).status_code)
print(client.post("/photos", files={"photo": ("big.png", png * 20_000)}).status_code)
print(len(list(FOLDER.iterdir())), "file saved")
```

```text
{'size': 104, 'suffix': '.png', 'original': 'cat.png'}
415
413
1 file saved
```

Why so careful? The name, the extension and the content type come from the client and may be lies. So:

1. check the first bytes, not the name,
2. limit the size,
3. choose your own file name,
4. do not load everything into memory.

`UploadFile` keeps small files in memory and big ones on disk. Several files: `list[UploadFile]`. In addition, `FastAPI(max_body_size=…)` limits the size of every request.

:::tip Big files past your server
In production, let the browser upload directly to a file store such as S3. Your API only creates a signed address that is valid for a few minutes. Volume 2 shows how.
:::

## The raw request

```python local
import hashlib
import hmac
from fastapi import FastAPI, HTTPException, Request
from fastapi.testclient import TestClient

KEY = b"shared secret"
app = FastAPI()

@app.post("/webhook")
async def webhook(request: Request):
    body = await request.body()                       # exactly these bytes were signed
    good = hmac.new(KEY, body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(good, request.headers.get("x-signature", "")):
        raise HTTPException(401, "wrong signature")
    return {"client": request.client.host, "event": (await request.json())["event"]}

client = TestClient(app)
body = b'{"event": "paid"}'
sign = hmac.new(KEY, body, hashlib.sha256).hexdigest()
print(client.post("/webhook", content=body, headers={"X-Signature": sign}).json())
print(client.post("/webhook", content=b'{"event": "free"}', headers={"X-Signature": sign}).status_code)
```

```text
{'client': 'testclient', 'event': 'paid'}
401
```

`Request` gives access to everything: `request.url`, `request.headers`, `request.client`, `request.state`. Use it only if the normal parameters are not enough, because it does not appear in the documentation.

## Practice

:::question Q1. How does FastAPI find the header User-Agent for the parameter user_agent?
**Answer:** With `Header()`, underscores become hyphens, and capital letters do not matter.
:::

:::question Q2. What does httponly do for a cookie?
**Answer:** JavaScript in the page cannot read it. If somebody manages to run a script in your page, they cannot steal the session.
:::

:::question Q3. Why can a route not take JSON and a form at the same time?
**Answer:** A request has one body with one content type.
:::

:::question Q4. Why check the first bytes of a file?
**Answer:** The name and content type are only claims of the client. The first bytes show the real format, though a careful server also opens and re-encodes pictures.
:::

:::question Q5. Why does a webhook need the raw body?
**Answer:** The signature was calculated over exactly these bytes. If you read the JSON and write it again, spaces or the order may differ, and the signature no longer fits.
:::

:::exercise Language choice
Return a greeting in the language of the query `lang`, else of the cookie `lang`, else of the header `Accept-Language`, else English. Save the choice from the query in the cookie.

**Solution**

```python local
from typing import Annotated
from fastapi import Cookie, Depends, FastAPI, Header, Query, Response
from fastapi.testclient import TestClient

TEXTS = {"en": "Hello", "it": "Ciao", "de": "Hallo"}

def language(
    response: Response,
    query: Annotated[str | None, Query(alias="lang")] = None,
    cookie: Annotated[str | None, Cookie(alias="lang")] = None,
    header: Annotated[str, Header(alias="accept-language")] = "en",
) -> str:
    if query in TEXTS:
        response.set_cookie("lang", query)
    return next(x for x in (query, cookie, header[:2], "en") if x in TEXTS)

app = FastAPI()

@app.get("/")
def home(lang: Annotated[str, Depends(language)]):
    return TEXTS[lang]

client = TestClient(app)
print(client.get("/", headers={"Accept-Language": "de-AT"}).json())
print(client.get("/?lang=it").json(), client.get("/").json(), client.get("/?lang=xx").json())
```

```text
Hallo
Ciao Ciao Ciao
```
:::

:::exercise Read a CSV
Accept a CSV file with the columns `name,cents` and return the number of good rows and a list of the bad line numbers.

**Solution**

```python local
import csv
import io
from fastapi import FastAPI, UploadFile
from fastapi.testclient import TestClient

app = FastAPI()

@app.post("/import")
def import_csv(file: UploadFile):
    good, bad = 0, []
    text = io.TextIOWrapper(file.file, encoding="utf-8", newline="")
    for number, row in enumerate(csv.DictReader(text), start=2):
        try:
            assert row["name"]
            int(row["cents"])
            good += 1
        except (AssertionError, KeyError, TypeError, ValueError):
            bad.append(number)
    return {"good": good, "bad_lines": bad}

data = "name,cents\nTea,350\nMug,abc\n,5\n"
print(TestClient(app).post("/import", files={"file": ("p.csv", data)}).json())
```

```text
{'good': 1, 'bad_lines': [3, 4]}
```

`TextIOWrapper` turns the byte stream into lines of text without reading the whole file.
:::

:::remember
- `Header()`, `Cookie()`, `Form()`, `UploadFile` as parameters.
- Session cookies: `httponly`, `secure`, `samesite`.
- Uploads: check content and size, choose your own name, read in pieces.
- `Request` for special cases, such as signed webhooks.
- Everything a client sends is only a claim.
:::
