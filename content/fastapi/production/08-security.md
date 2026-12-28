# Security of an API

:::goals
- Know the most important risks for APIs
- Close the typical holes in FastAPI
- Protect secrets, network and dependencies
- React correctly if something happens
:::

## Several locks

:::eli10 A castle
A castle does not have only one door. There is a ditch, a wall, a gate and a guard in front of the treasure. If one fails, the next one is still there. That is called defence in depth.
:::

```mermaid
flowchart LR
  A["Attacker"] --> B["Network: only 443 open, DDoS protection"]
  B --> C["Proxy: TLS, sizes, limits"]
  C --> D["Login: who are you?"]
  D --> E["Check: is it yours?"]
  E --> F["Validation: is the data right?"]
  F --> G["Database user with few rights"]
```

## The OWASP list for APIs

| Risk | Meaning | Protection |
|---|---|---|
| Broken object level authorization | access to foreign things by changing the ID | owner in every query |
| Broken authentication | weak login | limits, Argon2, short tokens |
| Broken property level authorization | reading or writing forbidden fields | own input and output models |
| Unrestricted resource consumption | expensive requests without a limit | limits for size, time and number |
| Broken function level authorization | admin routes for everybody | permissions, closed by default |
| Abuse of business flows | robots buy all tickets | limits for each customer, captcha |
| SSRF | server loads addresses given by users | list of allowed hosts |
| Misconfiguration | debug, open CORS, default passwords | checklist, automatic checks |
| Forgotten versions | the old `/v1` without protection | inventory, switch off |
| Unsafe use of other APIs | blindly trusting partners | check their answers too |

The first three make up most real incidents. They are not found by firewalls, because the requests look normal. Only your code and your tests can do it.

## In FastAPI

```python local
from fastapi import FastAPI
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.testclient import TestClient
from pydantic import BaseModel, ConfigDict

class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")

class ProfileUpdate(Strict):
    name: str = ""

production = True
app = FastAPI(
    docs_url=None if production else "/docs",       # only if the API is not public
    openapi_url=None if production else "/openapi.json",
    max_body_size=1_000_000,
)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["api.shop.example", "testserver"])

@app.middleware("http")
async def headers(request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Strict-Transport-Security"] = "max-age=31536000"
    response.headers["Cache-Control"] = "no-store"
    return response

@app.patch("/me")
def update(data: ProfileUpdate): return data

client = TestClient(app)
print(client.patch("/me", json={"name": "Ana", "is_admin": True}).status_code)
print(client.patch("/me", json={"name": "x" * 2_000_000}).status_code)
print(client.get("/docs").status_code, client.get("/x", headers={"Host": "evil.example"}).status_code)
```

```text
422
413
404 400
```

Hiding `/docs` is no protection, only less information for curious people.

## Addresses from users (SSRF)

A user enters an address for a webhook or a picture, and your server calls it. An attacker enters `http://169.254.169.254/…` and reads the cloud keys of your server.

```python
import ipaddress
import socket
from urllib.parse import urlsplit

def check_url(url: str, resolve=socket.getaddrinfo) -> str:
    parts = urlsplit(url)
    if parts.scheme != "https" or not parts.hostname or parts.port not in (None, 443):
        raise ValueError("only https on port 443")
    addresses = {info[4][0] for info in resolve(parts.hostname, 443)}
    for a in addresses:
        if not ipaddress.ip_address(a).is_global:
            raise ValueError("not a public address")
    return addresses.pop()                    # connect to exactly THIS address

fake = lambda host, port: [(0, 0, 0, "", ({"good.example": "93.184.216.34"}.get(host, "10.0.0.5"), port))]
print(check_url("https://good.example/hook", fake))
for bad in ["http://good.example", "https://intern.example/"]:
    try:
        check_url(bad, fake)
    except ValueError as e:
        print(bad, "->", e)
```

```text
93.184.216.34
http://good.example -> only https on port 443
https://intern.example/ -> not a public address
```

If you check the name and then connect by name, the DNS answer may change in between. So connect to the checked address, do not follow redirects, and send such requests through a separate proxy if you can.

## Secrets

```mermaid
flowchart LR
  V["Secret store: AWS Secrets Manager, Vault, Doppler"] -- at the start --> A["App: only in memory"]
  G["Git"] -. never .-> A
  I["Image"] -. never .-> A
```

- Different secrets for development, test and production.
- Change them regularly and be able to do it without a gap: for a while accept the old and the new key, sign only with the new one.
- Tools such as `gitleaks` in pre-commit and CI find secrets before they leave the house.

## The database

- The app's user may only read and write rows. Only the user for migrations may change tables.
- Not reachable from the internet. TLS also inside: `?ssl=verify-full`.
- Encrypted backups, stored in another account.

## Dependencies

`uv.lock` with checksums, `uvx pip-audit` in CI, automatic updates with Renovate or Dependabot. Wait a few days with brand-new versions (`exclude-newer` in uv): poisoned packages are usually discovered in that time.

## If it happens

:::eli10 The fire drill
At school you practise what to do in case of fire: stay calm, go out, meet in the yard, count. If you think about it only when it burns, it is too late.
:::

1. **Contain**: take the affected part off the network, declare keys invalid, end sessions.
2. **Keep evidence**: save logs before you repair.
3. **Find the way in** and close it.
4. **Inform**: in the EU, a leak of personal data must be reported within 72 hours.
5. **Learn**: write down what happened, without blaming anyone.

Have a contact for finders of security holes: `/.well-known/security.txt`.

## Practice

:::question Q1. What is defence in depth?
**Answer:** Several protections behind each other. If one fails or was forgotten, the next one stops the attack.
:::

:::question Q2. Why does a firewall not find broken object level authorization?
**Answer:** The request looks completely normal: a logged-in user reads an order. Only the app knows that it is not theirs.
:::

:::question Q3. What is SSRF?
**Answer:** The attacker makes your server send a request to an address of their choice, for example into your inner network.
:::

:::question Q4. Which rights does the app's database user need?
**Answer:** SELECT, INSERT, UPDATE and DELETE on its tables. No rights to create or delete tables or users.
:::

:::question Q5. How do you change a signing key without logging everybody out?
**Answer:** For a while the app accepts both keys but signs only with the new one. When the old tokens have expired, remove the old key.
:::

:::exercise Find the holes
```python norun
@app.get("/invoices/{id}")
def invoice(id: int, user: CurrentUser):
    return db.get(Invoice, id)

@app.patch("/me")
def me(data: dict, user: CurrentUser):
    for k, v in data.items(): setattr(user, k, v)

@app.post("/avatar-from-url")
def avatar(url: str): return httpx.get(url, follow_redirects=True).content
```

**Solution**

1. Every user can read every invoice: the owner is missing in the query. All columns are sent, because there is no output model. 2. `data: dict` allows any field, including `is_admin` and `password_hash`. 3. SSRF, in addition without login, without a limit for size and time, and it returns the content of inner addresses to the attacker.
:::

:::exercise Limits for a search
`GET /search?q=` runs an expensive query. Name four limits.

**Solution**

Length of `q` (3 to 100 characters), `limit` at most 50, a rate limit for each user or address, a `statement_timeout` of 2 seconds in the database, and at most five searches at the same time (`max_concurrency`). Any four are right. Together they keep one user from blocking all others.
:::

:::remember
- Owner in the query, own models, closed by default: that stops most incidents.
- Limit everything: size, time, number.
- Never load addresses from users without checking them.
- Secrets in a store, few rights for the database user.
- Have a plan for the bad day.
:::
