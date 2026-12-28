# Authentication: Who Are You?

:::goals
- Store passwords safely
- Create and check JWT access tokens
- Renew logins with refresh tokens
- Decide between tokens and sessions
- Avoid the usual security holes of a login
:::

## Two questions

:::eli10 The hotel
At the reception you show your passport: that is **authentication**, who are you? You get a key card. The card opens your room and the pool, but not the kitchen: that is **authorization**, what may you do? Nobody asks for your passport at every door. The card is enough, until it expires.
:::

This chapter is about the first question.

```mermaid
sequenceDiagram
  participant A as App
  participant S as API
  participant D as Database
  A->>S: POST /token with email and password
  S->>D: load the user
  S->>S: compare the hash
  S-->>A: access token, valid for 15 minutes
  A->>S: GET /me, Authorization: Bearer token
  S->>S: check signature and expiry
  S-->>A: the user
```

## Passwords

```python local
from pwdlib import PasswordHash

passwords = PasswordHash.recommended()               # Argon2id
stored = passwords.hash("correct horse")
print(stored[:30], "…")
print(passwords.verify("correct horse", stored), passwords.verify("wrong", stored))
```

```text
$argon2id$v=19$m=65536,t=3,p=4 …
True False
```

- Never store the password itself. The hash cannot be turned back.
- Rules that help: at least 12 characters, allow long ones (up to 64 or more), and refuse passwords from known leaks. Rules such as "one special character" help little.
- `verify` calculates for about 50 to 100 ms on purpose. In `async def`, run it in a thread.

## What is a JWT?

:::eli10 The wristband
At a festival you get a wristband: "Ana, VIP, valid until Sunday", with a seal that only the organisers can make. Every guard can read it and check the seal, without calling the office. But if you lose it, another person can walk in with it until Sunday.
:::

A **JSON Web Token** has three parts: header, content and signature. The content is only encoded, **not secret**:

```python local
import base64
import json
from datetime import UTC, datetime, timedelta
import jwt

KEY = "a-secret-with-at-least-32-characters!!"
now = datetime.now(UTC)
token = jwt.encode({"sub": "7", "exp": now + timedelta(minutes=15)}, KEY, algorithm="HS256")

content = token.split(".")[1]
print(json.loads(base64.urlsafe_b64decode(content + "=="))["sub"], "<- anybody can read this")
print(jwt.decode(token, KEY, algorithms=["HS256"])["sub"])

old = jwt.encode({"sub": "7", "exp": now - timedelta(minutes=1)}, KEY, algorithm="HS256")
for name, bad in [("expired", old), ("changed", token[:-2] + "xx")]:
    try:
        jwt.decode(bad, KEY, algorithms=["HS256"])
    except jwt.InvalidTokenError as e:
        print(name, "->", type(e).__name__)
```

```text
7 <- anybody can read this
7
expired -> ExpiredSignatureError
changed -> DecodeError
```

Always give the list `algorithms`. Never put secrets into a token. Create the key with `openssl rand -hex 32` and keep it in the environment.

## The complete login

```python local
from datetime import UTC, datetime, timedelta
from typing import Annotated

import jwt
from fastapi import Depends, FastAPI, HTTPException
from fastapi.security import OAuth2PasswordBearer, OAuth2PasswordRequestForm
from fastapi.testclient import TestClient
from pwdlib import PasswordHash
from pydantic import BaseModel

KEY, ALGORITHM, LIFETIME = "x" * 32, "HS256", timedelta(minutes=15)
passwords = PasswordHash.recommended()
DUMMY_HASH = passwords.hash("nobody has this password")
oauth2 = OAuth2PasswordBearer(tokenUrl="token")

class User(BaseModel):
    id: int
    email: str
    active: bool = True

USERS = {"ana@example.com": (User(id=7, email="ana@example.com"), passwords.hash("correct horse"))}

class Token(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int = int(LIFETIME.total_seconds())

def authenticate(email: str, password: str) -> User | None:
    user, stored = USERS.get(email.lower(), (None, DUMMY_HASH))
    ok = passwords.verify(password, stored)          # also calculate for unknown users
    return user if user and ok and user.active else None

def current_user(token: Annotated[str, Depends(oauth2)]) -> User:
    error = HTTPException(401, "invalid token", headers={"WWW-Authenticate": "Bearer"})
    try:
        user_id = int(jwt.decode(token, KEY, algorithms=[ALGORITHM],
                                 options={"require": ["exp", "sub"]})["sub"])
    except (jwt.InvalidTokenError, ValueError):
        raise error from None
    user = next((u for u, _ in USERS.values() if u.id == user_id), None)
    if user is None or not user.active:
        raise error
    return user

CurrentUser = Annotated[User, Depends(current_user)]
app = FastAPI()

@app.post("/token")
def login(form: Annotated[OAuth2PasswordRequestForm, Depends()]) -> Token:
    user = authenticate(form.username, form.password)
    if user is None:
        raise HTTPException(401, "wrong email or password", headers={"WWW-Authenticate": "Bearer"})
    claims = {"sub": str(user.id), "exp": datetime.now(UTC) + LIFETIME}
    return Token(access_token=jwt.encode(claims, KEY, algorithm=ALGORITHM))

@app.get("/me")
def me(user: CurrentUser) -> User:
    return user

client = TestClient(app)
r = client.post("/token", data={"username": "ana@example.com", "password": "correct horse"})
headers = {"Authorization": f"Bearer {r.json()['access_token']}"}
print(client.get("/me", headers=headers).json())
print(client.get("/me").status_code, client.get("/me", headers={"Authorization": "Bearer x"}).json())
for email in ("ana@example.com", "nobody@example.com"):
    print(client.post("/token", data={"username": email, "password": "guess"}).json())
```

```text
{'id': 7, 'email': 'ana@example.com', 'active': True}
401 {'detail': 'invalid token'}
{'detail': 'wrong email or password'}
{'detail': 'wrong email or password'}
```

Three careful details:

1. **One message** for "unknown email" and "wrong password". Otherwise an attacker can find out who has an account.
2. **The same time** for both. Without `DUMMY_HASH`, unknown users would get an answer 100 ms faster, which says the same.
3. The user is loaded at each request. A blocked user is out at once, although the token is still valid.

`OAuth2PasswordBearer` also adds the "Authorize" button to `/docs`.

## Refresh tokens

An access token cannot be taken back. So it should live only for minutes. But nobody wants to log in every 15 minutes. The solution is a second, long-lived token that is stored in the database and can be used only once:

```mermaid
sequenceDiagram
  participant A as App
  participant S as API
  A->>S: login
  S-->>A: access token (15 min) + refresh token R1 (30 days)
  Note over A: 15 minutes later
  A->>S: POST /refresh with R1
  S->>S: R1 valid? mark it as used
  S-->>A: new access token + R2
  Note over S: R1 used again? It was stolen: end all sessions
```

```python
import hashlib
import secrets

store: dict[str, dict] = {}           # table refresh_tokens: hash, user, family, used

def fingerprint(token): return hashlib.sha256(token.encode()).hexdigest()

def issue(user_id, family=None):
    token = secrets.token_urlsafe(32)
    store[fingerprint(token)] = {"user": user_id, "family": family or secrets.token_hex(4), "used": False}
    return token

def refresh(token):
    row = store.get(fingerprint(token))
    if row is None:
        raise PermissionError("unknown token")
    if row["used"]:                                   # somebody has a copy
        for key in [k for k, r in store.items() if r["family"] == row["family"]]:
            del store[key]
        raise PermissionError("token was used twice, please log in again")
    row["used"] = True
    return issue(row["user"], row["family"])

r1 = issue(7)
r2 = refresh(r1)
for token in (r1, r2):
    try:
        refresh(token)
    except PermissionError as e:
        print(e)
```

```text
token was used twice, please log in again
unknown token
```

Store only the hash of the token. SHA-256 is enough here, because the token is long and random, unlike a password.

## Token or session?

| | Session in a cookie | JWT |
|---|---|---|
| Logout works at once | yes | only after it expires |
| Look-up at each request | yes (Redis: 1 ms) | not for the signature |
| For browsers | ideal with an `httponly` cookie | where do you store it safely? |
| For phone apps and other servers | possible | common |
| Danger | CSRF: use `samesite` and check the origin | theft by scripts |

For a website with its own backend, a session in a cookie is simpler and safer. Do not store tokens in `localStorage`: every script in the page can read it.

## Should you build it yourself?

Login also means: confirm the email, reset the password, a second factor, passkeys, "Sign in with Google", protection against millions of attempts. Consider a finished solution: Keycloak, Auth0, Cognito, Clerk, or the package `fastapi-users`. Your API then only checks the tokens, with a public key.

## Checklist

- Limit attempts for each account and each address.
- Links for resetting a password: random, valid for one hour, usable once, stored as a hash.
- After a password change: end all sessions.
- HTTPS everywhere. No tokens in addresses or logs.

## Practice

:::question Q1. What is the difference between authentication and authorization?
**Answer:** Authentication finds out who you are. Authorization decides what you may do.
:::

:::question Q2. Can a client read or change the content of a JWT?
**Answer:** It can read it, because it is only encoded. If it changes something, the signature no longer fits, and the server refuses the token.
:::

:::question Q3. Why verify a password against a dummy hash for unknown users?
**Answer:** So that the answer takes the same time. Otherwise the duration shows which email addresses are registered.
:::

:::question Q4. Why should an access token live only a few minutes?
**Answer:** It cannot be taken back easily. If it is stolen, the damage is limited to this time.
:::

:::question Q5. What does it mean if a refresh token is used twice?
**Answer:** Two parties have it, so one of them is probably a thief. The server ends the whole family of tokens, and the user must log in again.
:::

:::exercise API keys for programs
Other servers should use your API with a key. Write creation and checking. The key is shown only once, and the table holds only a hash.

**Solution**

```python
import hashlib
import hmac
import secrets

table: dict[str, dict] = {}

def create_key(owner: str) -> str:
    key_id, secret = secrets.token_hex(4), secrets.token_urlsafe(32)
    table[key_id] = {"owner": owner, "hash": hashlib.sha256(secret.encode()).hexdigest()}
    return f"shop_{key_id}.{secret}"

def check(key: str) -> str | None:
    key_id, _, secret = key.removeprefix("shop_").partition(".")
    row = table.get(key_id)
    given = hashlib.sha256(secret.encode()).hexdigest()
    return row["owner"] if row and hmac.compare_digest(row["hash"], given) else None

key = create_key("partner-1")
print(check(key), check(key[:-1] + "?"), key.startswith("shop_"))
```

```text
partner-1 None True
```

The ID in front finds the row quickly. The prefix `shop_` helps tools to find keys that were published by accident.
:::

:::exercise What is wrong here?
```python norun
@app.post("/login")
def login(email: str, password: str):
    user = db.find(email)
    if not user: raise HTTPException(404, "email not found")
    if user.password != password: raise HTTPException(401, "wrong password")
    return {"token": jwt.encode({"id": user.id, "role": user.role, "hash": user.password}, "secret")}
```

**Solution**

1. Email and password are query parameters and land in log files: use a form or JSON. 2. Two different messages reveal who has an account. 3. The password is stored in plain text. 4. The comparison does not take the same time. 5. The token never expires. 6. The key is "secret" and stands in the code. 7. The password is in the token, which anybody can read.
:::

:::remember
- Argon2 through `pwdlib`; the same message and time for all failures.
- A JWT is signed, not secret, and lives for minutes.
- Refresh tokens are stored as hashes and used once.
- For websites, sessions in `httponly` cookies are often better.
- Limit attempts, and think about a finished solution.
:::
