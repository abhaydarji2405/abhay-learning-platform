# CI/CD and Zero Downtime

:::goals
- Check and deliver every change automatically
- Replace versions without a gap
- Change the database without breaking the old version
- Go back quickly
:::

## The assembly line

:::eli10 The toy factory
Each toy car runs along the belt. The first station checks the wheels, the second the paint, the third packs it. If one station says no, the belt stops, and no broken car gets into the shop. Nobody has to remember anything.
:::

- **CI** (*continuous integration*): every change is checked immediately.
- **CD** (*continuous delivery*): what has passed goes online with one click or automatically.

```mermaid
flowchart LR
  A["Pull request"] --> B["Lint, types, tests, audit"] --> C["Merge"] --> D["Image, tagged with the commit"]
  D --> E["Test system"] --> F["Migrations"] --> G["Production, step by step"] --> H{"Healthy?"}
  H -- yes --> J["Done"]
  H -- no --> I["Back to the old image"]
```

```yaml
# .github/workflows/ci.yml
name: CI
on: [pull_request, workflow_call]
permissions: { contents: read }

jobs:
  check:
    runs-on: ubuntu-latest
    services:
      postgres:
        image: postgres:18
        env: { POSTGRES_PASSWORD: test }
        ports: ["5432:5432"]
        options: --health-cmd "pg_isready" --health-interval 2s --health-retries 15
    env:
      DATABASE_URL: postgres://postgres:test@localhost:5432/postgres
    steps:
      - uses: actions/checkout@v6
      - uses: actions/setup-node@v6
        with: { node-version-file: .nvmrc, cache: npm }
      - run: npm ci
      - run: npm run lint
      - run: npm run types
      - run: node scripts/migrate.js
      - run: npm test
      - run: npm audit --omit=dev --audit-level=high
```

```yaml
# .github/workflows/deploy.yml
name: Deploy
on: { push: { branches: [main] } }
permissions: { contents: read, packages: write, id-token: write }
concurrency: production

jobs:
  test: { uses: ./.github/workflows/ci.yml }
  image:
    needs: test
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
      - uses: docker/setup-buildx-action@v3
      - uses: docker/login-action@v3
        with: { registry: ghcr.io, username: "${{ github.actor }}", password: "${{ secrets.GITHUB_TOKEN }}" }
      - uses: docker/build-push-action@v6
        with:
          push: true
          tags: ghcr.io/${{ github.repository }}:${{ github.sha }}
          cache-from: type=gha
          cache-to: type=gha,mode=max
  deploy:
    needs: image
    runs-on: ubuntu-latest
    environment: production
    steps:
      - uses: actions/checkout@v6
      - run: ./deploy.sh "$GITHUB_SHA"
```

- **The same image** goes to the test system and to production. Only the settings differ.
- `id-token: write`: GitHub proves its identity to AWS (OIDC). Then you need no stored access keys.
- `environment: production` can require that a person agrees.

## Three ways to replace

| | How | Advantage | Price |
|---|---|---|---|
| **Rolling** | one after the other | simple, no additional servers | two versions run at the same time |
| **Blue/green** | second set, then switch over | back within seconds | double the servers for a short time |
| **Canary** | first 5 % of the traffic | mistakes hit few people | needs good measurements |

With all three, **both versions run at the same time** for a while. That has consequences for the database.

## Migrations in two steps

:::eli10 Moving the light switch
You want to move the light switch in the hall. Whoever simply breaks off the old one leaves everybody in the dark. So: first install the new one, then tell everybody, and only when nobody uses the old one any more do you remove it.
:::

Renaming the column `name` to `full_name`:

| Step | Database | Code |
|---|---|---|
| 1 | add `full_name` (may be empty) | |
| 2 | | writes both, reads `name` |
| 3 | fill old rows in small portions | |
| 4 | | reads `full_name` |
| 5 | | writes only `full_name` |
| 6 | remove `name` | |

Between each step, there is a deployment that you can take back. This pattern is called **expand and contract**.

Run migrations in **one** separate job before the new version, not at the start of each process: with ten containers, ten would run at the same time. A lock helps in addition:

```js local
import pg from "pg";

const migrations = [
  ["0001_products", "CREATE TABLE products (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL)"],
  ["0002_price", "ALTER TABLE products ADD COLUMN price_cents int NOT NULL DEFAULT 0"],
];

async function migrate(url, schema) {
  const db = new pg.Client({ connectionString: url, options: `-c search_path=${schema} -c lock_timeout=5s` });
  await db.connect();
  const done = [];
  try {
    await db.query("SELECT pg_advisory_lock(hashtext($1))", [`migrations-${schema}`]);         // only one at a time
    await db.query("CREATE TABLE IF NOT EXISTS _migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    const known = new Set((await db.query("SELECT name FROM _migrations")).rows.map((r) => r.name));
    for (const [name, sql] of migrations) {
      if (known.has(name)) continue;
      await db.query("BEGIN");
      try { await db.query(sql); await db.query("INSERT INTO _migrations (name) VALUES ($1)", [name]); await db.query("COMMIT"); done.push(name); }
      catch (e) { await db.query("ROLLBACK"); throw e; }
    }
  } finally { await db.end(); }                                                                  // also releases the lock
  return done;
}

const schema = `mig_${process.pid}`, admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
await admin.connect();
await admin.query(`CREATE SCHEMA ${schema}`);
const results = await Promise.all([1, 2, 3].map(() => migrate(process.env.DATABASE_URL, schema)));
console.log("three at the same time:", results.map((r) => r.length).sort());
await admin.query(`DROP SCHEMA ${schema} CASCADE`);
await admin.end();
```

```text
three at the same time: [ 0, 0, 2 ]
```

One of the three did both steps, the other two found nothing left to do.

`lock_timeout` is important: an `ALTER TABLE` that waits for a lock also blocks all queries behind it.

## Going back

1. **The old image again**: `./deploy.sh <old commit>`. That must take one minute, and you must have practised it.
2. **Never migrate the database backwards** in a hurry. Because of expand and contract, the old version still fits.
3. **Feature flags**: the new thing is delivered but switched off. Switching off is faster than any deployment.

```js
import { createHash } from "node:crypto";

const enabled = (flag, userId, percent) =>
  createHash("sha256").update(`${flag}:${userId}`).digest().readUInt32BE(0) % 100 < percent;

const users = Array.from({ length: 10_000 }, (_, i) => i);
console.log(Math.round(users.filter((u) => enabled("new-checkout", u, 10)).length / 100), "%");
console.log("stays the same for a user:", enabled("new-checkout", 7, 50) === enabled("new-checkout", 7, 50));
```

```text
10 %
stays the same for a user: true
```

## Several repositories, several servers

- A **test system** with the same structure, but smaller and with invented data.
- **Infrastructure as code** (Terraform, CDK): servers and rules in Git as well.
- After each deployment, check automatically: open the most important pages, look at the number of errors for 10 minutes.

## Practice

:::question Q1. What is the difference between CI and CD?
**Answer:** CI checks every change automatically. CD brings checked changes online automatically or with one click.
:::

:::question Q2. Why must migrations also fit the old version?
**Answer:** During the replacement, both versions run at the same time, and after going back, the old one runs again.
:::

:::question Q3. Why not migrate at the start of the app?
**Answer:** With several copies, they would do it at the same time. In addition, a failed migration would prevent all of them from starting.
:::

:::question Q4. What is a canary deployment?
**Answer:** First, a small part of the traffic gets the new version. Only if everything looks good do the others follow.
:::

:::question Q5. Why tag images with the commit?
**Answer:** So you know exactly which code is running and can go back to a certain version.
:::

:::exercise Dangerous or not?
(a) `ADD COLUMN note text` (b) `DROP COLUMN phone` together with the code that no longer uses it (c) `ALTER COLUMN price TYPE bigint` on 200 million rows (d) `CREATE INDEX` on a large table.

**Solution**

(a) Harmless. (b) Dangerous: the old version still running reads `phone`; first the code, in the next deployment the column. (c) Dangerous: the table is rewritten and blocked; instead a new column, fill it in portions, switch over. (d) Blocks writing; `CREATE INDEX CONCURRENTLY`, outside a transaction.
:::

:::exercise Pipeline too slow
The pipeline takes 20 minutes: installation 4, lint 1, tests 10, image 5. What do you do?

**Solution**

Cache for npm; lint, types and tests as parallel jobs; divide the tests into 4 parts (`vitest --shard=1/4`); layer cache for the image; build the image parallel to the tests and only deploy when both are finished. The result is about 4 minutes. The longest single part now decides.
:::

:::remember
- Every change through the same automatic belt.
- One image for all environments, tagged with the commit.
- Replace step by step, with a health check.
- Expand and contract: the old version always still fits.
- Practise going back; feature flags are even faster.
:::
