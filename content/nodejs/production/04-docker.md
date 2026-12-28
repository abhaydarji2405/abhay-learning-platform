# Docker

:::goals
- Write a small and safe image for Node.js
- Start app, database and Redis together
- Know the settings for memory and signals
- Avoid the usual mistakes
:::

## Everything in one box

:::eli10 The lunch box
If you say "take something to eat along", everybody brings something different. If you hand out a packed lunch box, everybody has the same: bread, apple, spoon. A Docker image is such a box: your program, the right Node.js and all packages. It runs the same on your laptop and on the server.
:::

- **Image**: the packed box, unchangeable.
- **Container**: a running program out of this box.
- **Registry**: the shelf from which servers fetch images.

## The Dockerfile

```dockerfile
# syntax=docker/dockerfile:1
FROM node:26-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:26-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/migrations ./migrations
USER node
EXPOSE 3000
CMD ["node", "--enable-source-maps", "dist/server.js"]
```

`.dockerignore`:

```text noout
node_modules
dist
.git
.env*
coverage
```

Why like this?

| Line | Reason |
|---|---|
| two `FROM` | compilers and test tools stay behind, the final image is small |
| first `package*.json`, then the rest | packages are only installed again if they have changed |
| `npm ci` | exactly the versions from the lock file |
| `USER node` | not root |
| `CMD ["node", …]` | the signal SIGTERM arrives at Node.js |
| `slim` instead of `alpine` | fewer surprises with packages that contain compiled parts |
| fixed version `26` | not `latest`: an update should be your decision |

If you write plain JavaScript without a build step, leave out `npm run build` and copy `src`.

```bash
docker build -t shop-api:1.4.0 .
docker run --rm -p 3000:3000 --env-file .env --init --memory 512m shop-api:1.4.0
```

## Memory

The container has a limit, and JavaScript has its own. If the container uses more than allowed, the kernel kills it (exit code **137**, *OOMKilled*). Set the JavaScript limit to about 75 %:

```bash
docker run --memory 512m -e NODE_OPTIONS="--max-old-space-size=384" shop-api:1.4.0
```

The remainder is for buffers, threads and Node.js itself.

## Compose: everything together

```yaml
# compose.yaml
services:
  api:
    build: { context: ., target: build }
    command: ["node", "--watch", "src/server.js"]
    init: true
    ports: ["127.0.0.1:3000:3000"]
    environment:
      DATABASE_URL: postgres://shop:dev@db:5432/shop
      REDIS_URL: redis://redis:6379
    depends_on:
      db: { condition: service_healthy }
      migrate: { condition: service_completed_successfully }
    develop:
      watch:
        - { action: sync, path: ./src, target: /app/src }
        - { action: rebuild, path: package-lock.json }

  migrate:
    build: { context: ., target: build }
    command: ["node", "scripts/migrate.js"]
    environment: { DATABASE_URL: postgres://shop:dev@db:5432/shop }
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

```bash
docker compose up --watch
docker compose exec db psql -U shop
docker compose down            # with -v, the data are deleted as well!
```

```mermaid
flowchart LR
  L["Your laptop: localhost:3000"] --> A["api"]
  A -- "db:5432" --> D[("db")]
  A -- "redis:6379" --> R[("redis")]
  D --- V["volume db"]
```

:::warning localhost in a container
Inside the `api` container, `localhost` is the container itself. The database is called `db`. And the app must listen on `0.0.0.0`, not on `127.0.0.1`.
:::

## Health check without curl

The slim image contains no `curl`. Node.js can do it itself:

```dockerfile
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/health/live').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
```

Platforms such as Kubernetes and ECS have their own checks and do not look at this line, or only partly.

## Looking inside

```bash
docker ps
docker logs -f shop-api
docker exec -it shop-api sh
docker inspect shop-api --format '{{.State.ExitCode}} {{.State.OOMKilled}}'
docker stats
```

## For production

- Tag with the Git commit, never only `latest`.
- No secrets in the image: whoever has the image can read them. Hand them in when starting.
- Data in volumes or managed services, never only in the container.
- Look for known holes: `docker scout cves shop-api:1.4.0` or `trivy image`.
- Build again regularly, so that security updates of the base get in.
- `--read-only --tmpfs /tmp --cap-drop ALL`: the container needs few rights.

## Practice

:::question Q1. What is the difference between an image and a container?
**Answer:** The image is the unchangeable package, the container a running program started from it.
:::

:::question Q2. Why are the package files copied before the code?
**Answer:** Docker remembers each step. If only code changes, the installed packages come from the cache.
:::

:::question Q3. What does exit code 137 mean?
**Answer:** The process was killed with SIGKILL, often because it needed more memory than allowed.
:::

:::question Q4. Why does the app not find its database under localhost?
**Answer:** In a container, `localhost` is the container itself. Use the name of the service, such as `db`.
:::

:::question Q5. Why are .env files excluded?
**Answer:** So that passwords do not end up in the image, where everybody with access could read them.
:::

:::exercise Improve this
```dockerfile
FROM node:latest
COPY . .
RUN npm install
ENV JWT_SECRET=abc
CMD npm run dev
```

**Solution**

Fixed version and `slim`; `WORKDIR /app`; first the package files, then `npm ci --omit=dev`; `.dockerignore`; no secret in the image; `USER node`; `CMD ["node", "src/server.js"]` instead of a development command; `NODE_ENV=production`.
:::

:::exercise A worker
The queue worker uses the same code. Add it to Compose.

**Solution**

```yaml
  worker:
    build: { context: ., target: build }
    command: ["node", "src/worker.js"]
    init: true
    environment:
      DATABASE_URL: postgres://shop:dev@db:5432/shop
      REDIS_URL: redis://redis:6379
    depends_on:
      db: { condition: service_healthy }
    restart: unless-stopped
```

The same image, another command. That way, both always have the same version.
:::

:::remember
- Two stages, `npm ci`, `USER node`, `node` as the direct command.
- JavaScript memory about 75 % of the container limit.
- Compose for development: names instead of `localhost`.
- No secrets and no data in the image.
- Tags from the commit, regular rebuilds.
:::
