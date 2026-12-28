# Docker

:::goals
- Explain images, containers, layers and volumes
- Write a small and safe Dockerfile
- Start app, database and Redis together with Compose
- Find mistakes in containers
:::

## A ship container for software

:::eli10 The lunch box
"It works on my computer" helps nobody. So you do not only send the recipe but the whole lunch box: food, fork, napkin. Whoever opens it finds exactly the same, wherever they are. An image is the packed lunch box, and a container is one that is open on the table.
:::

| Word | Meaning |
|---|---|
| **Image** | a finished package: system files, Python, packages, your code; never changes |
| **Container** | a running process made from an image, with its own files and network |
| **Dockerfile** | the instructions to build an image |
| **Registry** | the store for images: Docker Hub, GHCR, ECR |
| **Volume** | storage that survives the container |

A container is **not** a small virtual machine. It is a normal process of the host that sees only its own files and network. That is why it starts in milliseconds.

## The Dockerfile

```dockerfile
# syntax=docker/dockerfile:1
FROM python:3.14-slim AS build
COPY --from=ghcr.io/astral-sh/uv:0.9 /uv /bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --locked --no-dev --no-install-project

FROM python:3.14-slim
RUN useradd --system --uid 1001 app
WORKDIR /app
COPY --from=build /app/.venv /app/.venv
COPY app ./app
COPY migrations ./migrations
COPY alembic.ini ./
ENV PATH="/app/.venv/bin:$PATH" PYTHONUNBUFFERED=1
USER app
EXPOSE 8000
CMD ["fastapi", "run", "app/main.py", "--port", "8000", "--proxy-headers"]
```

Why like this?

- **Order**: packages change rarely, code often. Docker keeps each step as a **layer** and repeats only from the first changed one. With `COPY . .` at the start, all packages would be installed again after each comma.
- **Two stages**: uv and its cache stay in the first one. The final image is smaller.
- **`USER app`**: if somebody breaks in, they are not root.
- **`CMD` with brackets** (exec form): the app itself receives SIGTERM. With `CMD fastapi run …`, a shell would receive it and not pass it on, and each stop would take 10 seconds and cut off requests.
- **`slim`** instead of `alpine`: with Alpine, some packages have to be compiled.
- **`PYTHONUNBUFFERED`**: log lines appear at once.

`.dockerignore` keeps out what does not belong inside:

```text noout
.git
.venv
.env
__pycache__
tests
```

:::warning No secrets in images
`ENV JWT_SECRET=…` or `COPY .env` puts the secret into a layer. Everybody who has the image can read it, even if a later step deletes it. Hand in secrets at the start.
:::

## Build and run

```bash
docker build -t shop-api:1.4.0 .
docker run --rm -p 8000:8000 --env-file .env shop-api:1.4.0
```

`-p 8000:8000` connects port 8000 of your computer with port 8000 of the container. Inside, the app must listen on `0.0.0.0`; `fastapi run` does.

## Everything together: Compose

```yaml
# compose.yaml
services:
  api:
    build: .
    ports: ["127.0.0.1:8000:8000"]
    environment:
      DATABASE_URL: postgresql+asyncpg://shop:dev@db:5432/shop
      REDIS_URL: redis://redis:6379/0
    depends_on:
      db: { condition: service_healthy }
      migrate: { condition: service_completed_successfully }
    develop:
      watch:
        - { action: sync+restart, path: ./app, target: /app/app }

  migrate:
    build: .
    command: ["alembic", "upgrade", "head"]
    environment:
      DATABASE_URL: postgresql+asyncpg://shop:dev@db:5432/shop
    depends_on:
      db: { condition: service_healthy }

  db:
    image: postgres:18
    environment: { POSTGRES_USER: shop, POSTGRES_PASSWORD: dev, POSTGRES_DB: shop }
    volumes: ["db:/var/lib/postgresql"]
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U shop -d shop"]
      interval: 2s

  redis:
    image: redis:8

volumes:
  db:
```

```mermaid
flowchart LR
  Y["Your browser: localhost:8000"] --> A["api"]
  A -- "db:5432" --> D[("db")]
  A -- "redis:6379" --> R[("redis")]
  D --- V["volume db"]
```

:::warning localhost in a container
Inside a container, `localhost` is the **container itself**. The database is reached under the name of its service: `db`. This is the most frequent mistake with Compose.
:::

`docker compose up --build`, `docker compose watch` (copies changes while you work), `docker compose down` (add `-v` to delete the data as well).

## Look inside

```bash
docker ps                                  # what is running?
docker logs -f shop-api-1                  # its output
docker exec -it shop-api-1 sh              # a shell inside
docker inspect shop-api-1 --format '{{.State.ExitCode}} {{.State.OOMKilled}}'
docker stats                               # memory and CPU
```

| Sign | Probable reason |
|---|---|
| exits at once, code 1 | error at the start: read the logs |
| exit code 137 | killed from outside, often too little memory |
| "connection refused" to the database | wrong name, or the database is not ready |
| works inside, not outside | listens on 127.0.0.1, or `-p` is missing |
| architecture error at the start | built on an ARM Mac for an x86 server: `--platform linux/amd64` |

## For production

- A clear tag: version or commit (`shop-api:3f9a12b`). `latest` does not tell you what is running.
- Limits: `--memory 512m --cpus 1`.
- Rebuild regularly, so that security updates get in. Check with `docker scout cves` or Trivy.
- One container, one job. Nginx, app and database are three containers.
- Data belongs into volumes or managed services, never into the container.

## Practice

:::question Q1. What is the difference between an image and a container?
**Answer:** An image is the finished, unchangeable package. A container is a running process that was started from it. From one image you can start many containers.
:::

:::question Q2. Why are the packages copied before the code?
**Answer:** Docker reuses layers until the first change. If only the code changes, the slow installation of the packages is not repeated.
:::

:::question Q3. The app in a container cannot reach the database at localhost:5432. Why?
**Answer:** `localhost` is the container itself. In Compose, use the name of the service, for example `db:5432`.
:::

:::question Q4. Why CMD ["fastapi", "run"] and not CMD fastapi run?
**Answer:** With the list, the app is the main process and receives SIGTERM directly. It can finish its requests.
:::

:::question Q5. What does exit code 137 tell you?
**Answer:** The process was killed with SIGKILL, mostly because it used more memory than allowed.
:::

:::exercise Improve this file
```dockerfile
FROM python:latest
COPY . .
RUN pip install -r requirements.txt
ENV DB_PASSWORD=secret123
CMD python -m uvicorn app.main:app --reload
```

**Solution**

1. `latest` changes without warning: `python:3.14-slim`. 2. Code before packages: every change installs everything again. 3. A secret in the image. 4. `--reload` is only for development. 5. It listens on 127.0.0.1 and cannot be reached from outside: `--host 0.0.0.0`. 6. Shell form: SIGTERM does not arrive. 7. Runs as root. 8. No `.dockerignore`, so `.git` and `.env` get in.
:::

:::exercise A worker for jobs
The same project has a job worker (`python -m app.worker`). Add it to the Compose file.

**Solution**

```yaml
  worker:
    build: .
    command: ["python", "-m", "app.worker"]
    environment:
      DATABASE_URL: postgresql+asyncpg://shop:dev@db:5432/shop
      REDIS_URL: redis://redis:6379/0
    depends_on:
      db: { condition: service_healthy }
    restart: unless-stopped
```

The same image, another command. So API and worker always have the same version of the code.
:::

:::remember
- Image = package, container = running process, volume = data that stays.
- Packages first, then code; two stages; not as root; `CMD` as a list.
- In Compose, services find each other by name.
- No secrets and no data inside the image.
- Tag with version or commit, set limits, rebuild regularly.
:::
