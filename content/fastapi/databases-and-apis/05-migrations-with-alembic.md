# Migrations With Alembic

:::goals
- Explain why create_all is not enough
- Create, check and run migrations
- Change big tables without stopping the app
- Go back when something goes wrong
:::

## Tables change

:::eli10 Renovating while people live there
You cannot tear down a house and build it again each time you want another window: people live in it. You write a list: step 1, step 2, step 3. Every house in the street gets the same steps in the same order. Migrations are this list for databases.
:::

`Base.metadata.create_all` creates **missing** tables. It never changes existing ones. If you add a column to the class, the table stays as it is, and the app crashes.

A **migration** is a small file with two functions: `upgrade` (one step forward) and `downgrade` (one step back). They are in Git, together with the code.

```bash
uv add alembic
uv run alembic init -t async migrations
```

In `migrations/env.py` you tell Alembic where your models and the address are:

```python norun
from app.config import get_settings
from app.models import Base            # must import ALL models

config.set_main_option("sqlalchemy.url", str(get_settings().database_url).replace("%", "%%"))
target_metadata = Base.metadata
```

## The daily way

```mermaid
flowchart LR
  A["Change the model"] --> B["alembic revision --autogenerate"]
  B --> C["Read and correct the file"]
  C --> D["alembic upgrade head"]
  D --> E["Test, then commit both"]
```

```bash
uv run alembic revision --autogenerate -m "add phone to users"
uv run alembic upgrade head        # run everything that is missing
uv run alembic current             # where am I?
uv run alembic history
uv run alembic downgrade -1        # one step back
uv run alembic check               # do models and migrations fit? good for CI
```

The file looks like this:

```python norun
"""add phone to users"""
import sqlalchemy as sa
from alembic import op

revision = "8f3a1c2b4d5e"
down_revision = "1a2b3c4d5e6f"         # the step before

def upgrade() -> None:
    op.add_column("users", sa.Column("phone", sa.Text(), nullable=True))

def downgrade() -> None:
    op.drop_column("users", "phone")
```

Alembic remembers the current step in a table named `alembic_version`.

:::warning Always read what autogenerate wrote
It compares the models with the database. It does **not** understand a renamed column: it sees one that is gone and a new one, and it would delete your data. Write `op.alter_column("users", "name", new_column_name="full_name")` yourself.
:::

A small demonstration without files:

```python local
import sqlalchemy as sa
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext

engine = sa.create_engine("sqlite://")
with engine.begin() as conn:
    conn.execute(sa.text("CREATE TABLE users (id INTEGER NOT NULL PRIMARY KEY, name TEXT NOT NULL)"))

    metadata = sa.MetaData()
    sa.Table("users", metadata,
             sa.Column("id", sa.Integer, primary_key=True),
             sa.Column("full_name", sa.Text, nullable=False))
    for change in compare_metadata(MigrationContext.configure(conn), metadata):
        print(change[0], change[3].name)
```

```text
add_column full_name
remove_column name
```

There it is: a rename is seen as "add" and "remove".

## Names for constraints

Without a name you cannot delete a constraint later. Set a pattern once:

```python local
from sqlalchemy import MetaData
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

class Base(DeclarativeBase):
    metadata = MetaData(naming_convention={
        "ix": "%(table_name)s_%(column_0_N_name)s_idx",
        "uq": "%(table_name)s_%(column_0_N_name)s_key",
        "ck": "%(table_name)s_%(constraint_name)s_check",
        "fk": "%(table_name)s_%(column_0_N_name)s_fkey",
        "pk": "%(table_name)s_pkey",
    })

class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(unique=True)

print(sorted(str(c.name) for c in User.__table__.constraints))
```

```text
['users_email_key', 'users_pkey']
```

## Changes without an interruption

During a deployment, the **old and the new version of your app run at the same time**. So the database has to fit both. Each dangerous change becomes several harmless ones: **expand, migrate, contract**.

Rename `name` to `full_name`:

```mermaid
flowchart TD
  A["1. Add full_name, may be NULL"] --> B["2. New app writes both, reads the old one"]
  B --> C["3. Copy old rows in small portions"]
  C --> D["4. New app reads and writes only full_name"]
  D --> E["5. Later: delete name"]
```

| Change | Harmless in PostgreSQL? |
|---|---|
| add a column (also with a constant default) | yes |
| create an index | only with `CONCURRENTLY` |
| `NOT NULL` on a big table | first a `CHECK … NOT VALID`, then `VALIDATE`, then `SET NOT NULL` |
| add a foreign key | first `NOT VALID`, then `VALIDATE` |
| change the type of a column | usually rewrites the whole table: use a new column |
| delete a column | only when no running version uses it |

```python norun
def upgrade() -> None:
    with op.get_context().autocommit_block():      # not allowed inside a transaction
        op.create_index("orders_customer_id_idx", "orders", ["customer_id"],
                        postgresql_concurrently=True)
```

Set a limit for waiting. Otherwise a migration that waits for a lock blocks everybody behind it:

```python norun
op.execute("SET lock_timeout = '3s'")
```

## Where do migrations run?

**Before** the new version starts, as an own step in the deployment: `alembic upgrade head`. Not in the lifespan of the app, where four workers would start it at the same time.

## Practice

:::question Q1. Why is create_all not enough?
**Answer:** It only creates missing tables. It does not add columns, change types or remove anything in existing ones.
:::

:::question Q2. What does alembic upgrade head do?
**Answer:** It runs all migrations that this database has not seen yet, in their order.
:::

:::question Q3. What does autogenerate do when you rename a column?
**Answer:** It writes "drop the old one, add a new one". The data would be lost. Replace it by `alter_column` with `new_column_name`.
:::

:::question Q4. Why must the database fit the old and the new app at the same time?
**Answer:** During a rolling deployment both versions run for some minutes, and you may have to go back to the old one.
:::

:::question Q5. What does CONCURRENTLY do for an index?
**Answer:** The table can still be written to while the index is built. It takes longer and may not run inside a transaction.
:::

:::exercise Add a required column
`orders` has 50 million rows. Add `currency`, required, with "EUR" for all old rows. Plan the steps.

**Solution**

1. `ALTER TABLE orders ADD COLUMN currency text NOT NULL DEFAULT 'EUR'`. Since PostgreSQL 11, this is instant for a constant default, because the value is not written into each row. 2. Deploy the app that always sends a currency. 3. Later remove the default, so that nobody forgets it.

If the value had to be calculated for each row: add the column with `NULL` allowed, fill it in portions of 10,000 rows, and only then make it required.
:::

:::exercise Copy in portions
Write the loop that copies `name` to `full_name` in small portions.

**Solution**

```python local
import sqlalchemy as sa

engine = sa.create_engine("sqlite://", poolclass=sa.StaticPool)
with engine.begin() as c:
    c.execute(sa.text("CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, full_name TEXT)"))
    c.execute(sa.text("INSERT INTO users (name) VALUES (:n)"), [{"n": f"user {i}"} for i in range(25)])

step = sa.text("""
    UPDATE users SET full_name = name
    WHERE id IN (SELECT id FROM users WHERE full_name IS NULL AND name IS NOT NULL
                 ORDER BY id LIMIT :size)""")
rounds = 0
while True:
    with engine.begin() as c:                  # a new short transaction each time
        if c.execute(step, {"size": 10}).rowcount == 0:
            break
    rounds += 1
print(rounds, "rounds")
```

```text
3 rounds
```

Short transactions hold locks only for a moment. The loop can be stopped and started again at any time.
:::

:::remember
- Every change of a table is a file in Git.
- `--autogenerate` writes a draft; you read and correct it.
- Expand, migrate, contract: old and new versions must both work.
- Indexes `CONCURRENTLY`, with a `lock_timeout`.
- Migrations run once, before the new version starts.
:::
