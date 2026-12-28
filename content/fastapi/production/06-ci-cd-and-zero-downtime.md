# CI/CD and Deployments Without a Gap

:::goals
- Build a pipeline from the commit to production
- Compare rolling, blue-green and canary deployments
- Use health checks correctly
- Go back quickly
:::

## The assembly line

:::eli10 From the bakery to the shelf
Each loaf goes through the same stations: baking, checking, packing, delivering. Nobody carries a single loaf to the customer in their hand. The line is always the same, so mistakes are rare, and if a loaf is burnt, it stops before the shop.
:::

```mermaid
flowchart LR
  A["Pull request"] --> B["Checks: lint, types, tests"]
  B --> C["Merge"]
  C --> D["Build the image once"]
  D --> E["Test system"]
  E --> F["Migrations"]
  F --> G["Production, step by step"]
  G --> H{"Healthy?"}
  H -- no --> I["Back to the old image"]
  H -- yes --> J["Done"]
```

**CI** (continuous integration) checks every change. **CD** (continuous delivery) brings it to users. Build the image **once** and use exactly this one everywhere. If you build again for production, you test one thing and deliver another.

```yaml
# .github/workflows/deploy.yml
name: Deploy
on:
  push:
    branches: [main]

permissions:
  contents: read
  packages: write

concurrency: production          # never two at the same time

jobs:
  test:
    uses: ./.github/workflows/ci.yml

  image:
    needs: test
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
      - uses: docker/setup-buildx-action@v3
      - uses: docker/login-action@v3
        with:
          registry: ghcr.io
          username: ${{ github.actor }}
          password: ${{ secrets.GITHUB_TOKEN }}
      - uses: docker/build-push-action@v6
        with:
          push: true
          tags: ghcr.io/${{ github.repository }}:${{ github.sha }}
          cache-from: type=gha
          cache-to: type=gha,mode=max

  deploy:
    needs: image
    runs-on: ubuntu-latest
    environment: production      # can ask a person for approval
    steps:
      - run: ./deploy.sh "${GITHUB_SHA}"
```

For AWS and others, use **OIDC**: GitHub gets a key that is valid for some minutes. Do not store permanent keys in the repository.

## Three ways to change versions

```mermaid
flowchart TD
  subgraph Rolling
    R1["v1 v1 v1"] --> R2["v2 v1 v1"] --> R3["v2 v2 v1"] --> R4["v2 v2 v2"]
  end
```

| | How | Good | Bad |
|---|---|---|---|
| **Rolling** | replace one server after the other | no additional servers | both versions at the same time |
| **Blue-green** | build everything new next to it, then switch over | back in seconds | double cost for a while |
| **Canary** | 5 % of the users first, then more | mistakes hit few | needs good measuring |

In all three, old and new versions run at the same time for a while. So the database must fit both: *expand, migrate, contract* (volume 2, chapter 5).

## Health checks: two different questions

```python local
from fastapi import FastAPI, HTTPException, Request
from fastapi.testclient import TestClient

app = FastAPI()
app.state.database_ok = True

@app.get("/health/live")
async def live():
    """Is the process alive? If not: restart it."""
    return {"status": "alive"}

@app.get("/health/ready")
async def ready(request: Request):
    """Can it work? If not: send no requests."""
    if not request.app.state.database_ok:           # in reality: SELECT 1 with a time limit
        raise HTTPException(503, "database is not reachable")
    return {"status": "ready"}

client = TestClient(app)
app.state.database_ok = False
print(client.get("/health/live").status_code, client.get("/health/ready").status_code)
```

```text
200 503
```

:::warning Do not ask the database in the live check
If the database is away for a minute, the platform would restart **all** app servers again and again. That makes a small problem a big one. "Live" checks only the process itself.
:::

Be careful with "ready" as well: if the database fails, all servers are "not ready" at once, and the load balancer has nobody left. Many teams therefore check only at the start.

## On a single server without a gap

With two containers behind Caddy:

```bash
#!/usr/bin/env bash
# deploy.sh NEW_TAG
set -euo pipefail
TAG=$1
IMAGE=ghcr.io/you/shop-api:$TAG
docker pull "$IMAGE"
docker run --rm --env-file /etc/shop/env --network shop "$IMAGE" alembic upgrade head

for color in blue green; do
  docker stop --time 30 "shop-$color" 2>/dev/null || true
  docker rm "shop-$color" 2>/dev/null || true
  docker run -d --name "shop-$color" --env-file /etc/shop/env \
    --network shop --restart unless-stopped "$IMAGE"
  for attempt in $(seq 30); do
    docker exec "shop-$color" python -c \
      "import urllib.request as r; r.urlopen('http://127.0.0.1:8000/health/ready', timeout=2)" \
      && continue 2
    sleep 1
  done
  echo "shop-$color is not healthy, stopping" >&2
  exit 1
done
```

```text noout
api.shop.example {
    reverse_proxy shop-blue:8000 shop-green:8000 {
        health_uri /health/ready
        health_interval 2s
        lb_try_duration 5s
    }
}
```

While one is replaced, the other one serves. If the first new one is not healthy, the script stops, and the old one goes on working.

## Go back

The fastest repair is usually the last version: `./deploy.sh OLD_TAG`. That works only if migrations never break the old version. So: go back first, search for the reason afterwards.

**Feature flags** separate "delivered" from "switched on". The new code is there but asleep. You switch it on for yourself, for 10 %, for everybody, and off again in seconds.

```python
import hashlib

def enabled(flag: str, user_id: int, percent: int) -> bool:
    number = int(hashlib.sha256(f"{flag}:{user_id}".encode()).hexdigest(), 16) % 100
    return number < percent

print(sum(enabled("new-checkout", u, 10) for u in range(10_000)) // 100, "% of the users")
print(enabled("new-checkout", 7, 50) == enabled("new-checkout", 7, 50))
```

```text
10 % of the users
True
```

The same user always gets the same answer, and different flags hit different users.

## Practice

:::question Q1. Why build the image only once?
**Answer:** What you tested should be exactly what you deliver. A second build could contain other package versions.
:::

:::question Q2. What is the difference between live and ready?
**Answer:** Live: is the process alive, or must it be restarted? Ready: can it take requests now, or should the load balancer leave it out?
:::

:::question Q3. What is a canary deployment?
**Answer:** The new version first gets a small part of the traffic. If errors or times get worse, you stop, and only few users noticed it.
:::

:::question Q4. When is "going back" impossible?
**Answer:** If a migration has removed or changed something that the old version needs. That is why you delete columns only one version later.
:::

:::question Q5. What are feature flags good for?
**Answer:** Code is delivered but switched on later, for some users, and can be switched off without a deployment.
:::

:::exercise A plan for a dangerous change
You replace the calculation of prices. Describe a careful way.

**Solution**

1. Deliver the new code behind a flag, switched off. 2. *Shadow mode*: calculate both, use the old result, and log differences. 3. Look at the differences and repair. 4. Switch it on for the team, then 5 %, 25 %, 100 %, and watch errors and sales. 5. After two weeks, delete the old code and the flag.
:::

:::exercise What is wrong with this pipeline?
Push → build → deploy to production → run tests → migrations.

**Solution**

The order. Tests must run before the deployment, otherwise users find the errors. Migrations must run before the new version starts, because the new code needs the new columns. Missing are a test system, a health check, and an automatic way back.
:::

:::remember
- One pipeline, one image, the same way each time.
- Rolling, blue-green, canary: old and new always overlap.
- Live = restart me? Ready = send me requests?
- First go back, then search.
- Feature flags separate delivering from switching on.
:::
