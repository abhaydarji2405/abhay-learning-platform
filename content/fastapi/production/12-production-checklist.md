# The Production Checklist

:::goals
- Check an API before its first real user
- Know the reason for each point
- Plan the first weeks after the start
- See the whole system in one picture
:::

:::eli10 Before take-off
Pilots with twenty years of experience still go through a list before each flight. Not because they do not know it, but because everybody forgets something sometime.
:::

## The whole picture

```mermaid
flowchart TD
  U["Users"] --> C["CDN: pictures, public answers"]
  C --> L["Load balancer with HTTPS"]
  L --> A1["API container 1"]
  L --> A2["API container 2"]
  A1 --> B["PgBouncer or RDS Proxy"]
  A2 --> B
  B --> D[("PostgreSQL + standby")]
  A1 --> R[("Redis: cache, limits, queue")]
  A2 --> R
  R --> W["Workers: mails, reports"]
  W --> D
  A1 --> S["S3: files"]
  A1 -. logs, metrics, traces .-> O["Monitoring and alarms"]
  W -.-> O
  D -. backups .-> K["Backup store in another account"]
```

You now know each box and each arrow.

## API

- [ ] Every list has a limit and pages
- [ ] Errors have one format with a `code`; no traceback goes out
- [ ] POST calls that cost money have an idempotency key
- [ ] A version in the path (`/v1`); `openapi.json` is stored and compared in CI
- [ ] Separate models for input and output, `extra="forbid"`

## Security

- [ ] Every route has a login or is on the list of public ones, checked by a test
- [ ] Every query contains the owner; tests with a second user
- [ ] Rate limits, strict ones for login and password reset
- [ ] HTTPS only, CORS only for your own pages, secure cookies
- [ ] Secrets in a store; none in Git or in the image
- [ ] App without root, database not on the internet, user with few rights
- [ ] `pip-audit` in CI, automatic updates

## Database

- [ ] Rules in the database: `NOT NULL`, `UNIQUE`, `CHECK`, foreign keys
- [ ] Indexes for foreign keys and frequent filters
- [ ] Migrations run before the start, also fit the old version, and have a `lock_timeout`
- [ ] Connections calculated: servers × workers × pool × 2
- [ ] `statement_timeout`, `idle_in_transaction_session_timeout`
- [ ] Backups with point-in-time recovery; **restored once**

## Running it

- [ ] `fastapi run` without reload, workers fit the cores
- [ ] `--proxy-headers` only for your own proxy
- [ ] Graceful shutdown tested during load
- [ ] `/health/live` without the database, `/health/ready` with it
- [ ] Limits for memory and CPU
- [ ] At least two instances in two zones, if a failure costs money
- [ ] The way back to the old version: tested, under five minutes

## Watching

- [ ] JSON logs with a request ID, without personal secrets
- [ ] Traffic, errors, p95, p99, pool and queue on one dashboard
- [ ] Alarm for errors, time, full disk, expiring certificate and missing jobs
- [ ] A runbook for each alarm; everybody knows who is on duty

## Outside services

- [ ] A time limit for each call
- [ ] Repeats only for temporary errors, with jitter
- [ ] A plan B if the service is down
- [ ] Webhooks: signature, idempotent, answer quickly

## The settings, together

```python local
from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings

class Settings(BaseSettings):
    environment: str = "production"
    debug: bool = False
    database_url: SecretStr
    jwt_secret: SecretStr = Field(min_length=32)
    allowed_origins: list[str] = []

    @model_validator(mode="after")
    def safe_in_production(self):
        if self.environment == "production":
            problems = []
            if self.debug:
                problems.append("debug is on")
            if any(o == "*" or o.startswith("http://") for o in self.allowed_origins):
                problems.append("unsafe origin")
            if problems:
                raise ValueError(", ".join(problems))
        return self

try:
    Settings(database_url="postgresql://…", jwt_secret="x" * 32, debug=True, allowed_origins=["*"])
except ValueError as e:
    print(e.errors()[0]["msg"])
```

```text
Value error, debug is on, unsafe origin
```

The best checklist is one that the program checks itself.

## What does not have to be there on day one

Kubernetes, microservices, several regions, event sourcing, your own login system, a cache in front of everything. Each costs time forever. Start with one container, one PostgreSQL, one platform, and this list. Add things when a measurement asks for them.

## The first weeks

1. Look at errors and slow queries **every day**.
2. Talk to users: what do they really do with the API?
3. Do the first restore of a backup on purpose.
4. After the first incident: postmortem, a new test, a new point on the list.

## Practice

:::question Q1. You have only one hour before the start. Which five points do you check?
**Answer:** A sensible choice: login and ownership tested, backup restored, secrets not in Git, an alarm for errors, and the way back to the old version. These protect against damage that cannot be undone.
:::

:::question Q2. Why is "backup exists" not enough?
**Answer:** Only a restore shows that it is complete, readable and quick enough. Many have found out about broken backups in the worst moment.
:::

:::question Q3. Why should openapi.json be compared in CI?
**Answer:** Then an unintended change of the promise to clients, such as a renamed field, is noticed in the pull request.
:::

:::question Q4. What does Settings do with debug=True in production?
**Answer:** The app does not start. The mistake is noticed during the deployment and not after a leak.
:::

:::question Q5. Which parts can a small product leave out at the start?
**Answer:** Kubernetes, microservices, several regions, usually also Redis and read replicas. Not: backups, HTTPS, permissions, monitoring.
:::

:::exercise Check a real project
Take one of your projects and go through the list. Write down the three most dangerous gaps and what each would cost if it went wrong.

**Solution**

An example: 1. No tests with a second user: strangers might read data; cost: trust, and a report to the authorities. Repair today. 2. Backup on the same server: if the disk fails, everything is gone. Repair today. 3. No alarm: failures are reported by users. Repair this week. Put them in order by damage × probability, not by how much fun the repair is.
:::

:::exercise Explain it to a friend
Explain in ten sentences what happens between the click on "Buy" and the text "Thank you", with all stations of this book.

**Solution**

The browser finds the address through DNS and opens an encrypted connection to the load balancer. This one chooses a healthy container. Uvicorn reads the request, and middleware gives it an ID and counts it. FastAPI checks the token and loads the user. Pydantic checks the data. The service begins a transaction, sees with the idempotency key that the order is new, and lowers the stock with a condition in the `UPDATE`. It writes the order and an entry for the outbox, and commits. The API answers with 201. A worker reads the outbox and sends the confirmation. Logs, metrics and a trace were recorded on the way.
:::

:::remember
- A list beats memory, and an automatic check beats a list.
- Protect first against what cannot be undone: leaks and lost data.
- Simple systems fail less often and are repaired faster.
- After each incident, the list gets better.
- Now build something and put it online.
:::
