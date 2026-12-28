# Deploying FastAPI on EC2

:::goals
- Run a FastAPI app on EC2 for real users
- Choose between systemd and Docker
- Connect to a database in RDS
- Build image, template and deployment
:::

## The picture

:::eli10 The restaurant opens
In the FastAPI course, you learned to cook. Now you rent a kitchen (EC2), order ingredients from the wholesaler (RDS), and hire a waiter at the entrance (load balancer). The recipe remains the same.
:::

```mermaid
flowchart LR
  U["Users"] -- "443" --> L["ALB"]
  subgraph P["Private subnets"]
    A1["EC2, zone a: Uvicorn, 2 workers"]
    A2["EC2, zone b: Uvicorn, 2 workers"]
    D[("RDS PostgreSQL, Multi-AZ")]
  end
  L -- "8000" --> A1
  L -- "8000" --> A2
  A1 -- "5432, TLS" --> D
  A2 --> D
  A1 -. "role" .-> S["Secrets Manager, S3, ECR"]
```

For the first try, one instance with a public address and Caddy is enough (FastAPI course, volume 3, chapter 5). This chapter shows the grown-up version.

## 1. The database: RDS

You could install PostgreSQL yourself. **RDS** takes care of installation, updates, backups and the standby copy.

```bash
aws rds create-db-subnet-group --db-subnet-group-name shop --db-subnet-group-description shop \
  --subnet-ids "$DB_A" "$DB_B"
aws rds create-db-instance --db-instance-identifier shop --engine postgres --engine-version 18 \
  --db-instance-class db.t4g.small --allocated-storage 20 --storage-type gp3 --storage-encrypted \
  --db-name shop --master-username admin1 --manage-master-user-password \
  --vpc-security-group-ids "$SG_DB" --db-subnet-group-name shop --no-publicly-accessible \
  --backup-retention-period 14 --deletion-protection            # production: also --multi-az
```

- `--manage-master-user-password`: the password is created in Secrets Manager. Nobody types it.
- For the app, create an **own** database user with fewer rights, and store its password as a separate secret `shop/api`.
- Security group: 5432 only from the group of the app.

:::note Your database, two zones
*Multi-AZ* keeps a standby in another zone. If the first fails, the name of the database points to the second one after one or two minutes. Your app only needs to reconnect: `pool_pre_ping=True`.
:::

## 2a. Way A: directly with systemd

User data for Amazon Linux 2023:

```bash
#!/bin/bash
set -euxo pipefail
dnf update -y && dnf install -y git jq
useradd --system --create-home --home-dir /srv/shop shop
curl -LsSf https://astral.sh/uv/install.sh | env UV_INSTALL_DIR=/usr/local/bin sh

aws s3 cp s3://my-shop-releases/current.tar.gz /tmp/app.tar.gz
install -d -o shop -g shop /srv/shop/app
tar xzf /tmp/app.tar.gz -C /srv/shop/app && chown -R shop:shop /srv/shop/app
cd /srv/shop/app && sudo -u shop /usr/local/bin/uv sync --locked --no-dev

install -d -m 700 /etc/shop
aws secretsmanager get-secret-value --secret-id shop/api --query SecretString --output text \
  | jq -r 'to_entries[] | "\(.key)=\(.value)"' > /etc/shop/env
chmod 600 /etc/shop/env

cat > /etc/systemd/system/shop.service <<'EOF'
[Unit]
After=network-online.target
Wants=network-online.target
[Service]
User=shop
WorkingDirectory=/srv/shop/app
EnvironmentFile=/etc/shop/env
ExecStart=/srv/shop/app/.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000 \
  --workers 2 --proxy-headers --forwarded-allow-ips=* --timeout-keep-alive 65 --timeout-graceful-shutdown 25
Restart=always
RestartSec=2
TimeoutStopSec=35
NoNewPrivileges=true
ProtectSystem=strict
PrivateTmp=true
[Install]
WantedBy=multi-user.target
EOF
systemctl enable --now shop
```

`--host 0.0.0.0` is right here, because the load balancer comes over the network. Only its security group is let in.

## 2b. Way B: with Docker

The same image as on your laptop, no differences. **ECR** is the image store of AWS.

```bash
aws ecr create-repository --repository-name shop-api --image-tag-mutability IMMUTABLE
REPO=123456789012.dkr.ecr.eu-central-1.amazonaws.com
aws ecr get-login-password | docker login --username AWS --password-stdin "$REPO"
docker build --platform linux/arm64 -t "$REPO/shop-api:$TAG" . && docker push "$REPO/shop-api:$TAG"
```

User data is then short:

```bash
#!/bin/bash
set -euxo pipefail
dnf install -y docker jq && systemctl enable --now docker
REPO=123456789012.dkr.ecr.eu-central-1.amazonaws.com
aws ecr get-login-password --region eu-central-1 | docker login --username AWS --password-stdin $REPO
aws secretsmanager get-secret-value --secret-id shop/api --query SecretString --output text \
  | jq -r 'to_entries[] | "\(.key)=\(.value)"' > /root/shop.env
docker run -d --name shop --restart unless-stopped -p 8000:8000 --env-file /root/shop.env \
  --log-driver awslogs --log-opt awslogs-group=/shop/api --log-opt awslogs-create-group=true \
  $REPO/shop-api:1.4.0
```

`--platform linux/arm64` must fit the instance (`t4g` = ARM). Otherwise: `exec format error`.

## 3. The role

`AmazonSSMManagedInstanceCore`, reading the secret `shop/api`, pulling images from ECR (`AmazonEC2ContainerRegistryPullOnly`), reading the releases in S3, writing logs. No more.

## 4. How many workers?

```js
const plan = ({ vcpu, memoryMb, perWorkerMb, poolPerWorker, servers, dbConnections }) => {
  const workers = Math.max(1, Math.min(vcpu, Math.floor((memoryMb * 0.75) / perWorkerMb)));
  const used = workers * poolPerWorker * servers;
  return { workers, connections: used, fits: used <= dbConnections * 0.8 };
};
console.log(plan({ vcpu: 2, memoryMb: 2048, perWorkerMb: 180, poolPerWorker: 10, servers: 2, dbConnections: 100 }));
console.log(plan({ vcpu: 2, memoryMb: 2048, perWorkerMb: 180, poolPerWorker: 10, servers: 6, dbConnections: 100 }));
```

```text
{ workers: 2, connections: 40, fits: true }
{ workers: 2, connections: 120, fits: false }
```

At six servers, it no longer fits: a smaller pool, or **RDS Proxy** in between.

## 5. Migrations

Exactly **once** per deployment, before the new servers start. For example with Run Command on one server, or as a step in CI that runs `alembic upgrade head` in the VPC. Not in the user data: there, several servers would do it at the same time.

## 6. Delivering a new version

```mermaid
sequenceDiagram
  participant G as GitHub Actions
  participant E as ECR
  participant T as Launch template
  participant A as Auto Scaling group
  G->>G: tests
  G->>E: image shop-api:abc123
  G->>G: migration
  G->>T: new version with abc123
  G->>A: instance refresh
  A->>A: new servers healthy? then old ones away
  A-->>G: finished, or rolled back
```

GitHub gets access through a role with OIDC, without stored keys:

```yaml
permissions: { id-token: write, contents: read }
steps:
  - uses: aws-actions/configure-aws-credentials@v5
    with: { role-to-assume: arn:aws:iam::123456789012:role/deploy-shop, aws-region: eu-central-1 }
```

## 7. Check

- [ ] `curl https://api.shop.example/health/ready` → 200
- [ ] Target group: all *healthy*
- [ ] terminate one instance: does the page stay up? Does a new one come?
- [ ] log group `/shop/api` shows requests with an ID
- [ ] `/docs` switched off or protected

## Costs per month (about)

2 × `t4g.small` $25, ALB $16 + 2 addresses $7, RDS `db.t4g.small` about $25 (Multi-AZ double), disks $5: about **$80**. For learning, delete it all in the evening.

## Practice

:::question Q1. Why RDS instead of PostgreSQL on EC2?
**Answer:** Backups, updates, standby and monitoring are included. You only take care of tables and queries.
:::

:::question Q2. Why does Uvicorn listen on 0.0.0.0 here?
**Answer:** The requests come from the load balancer over the network, not from the same computer. The security group lets only the load balancer in.
:::

:::question Q3. What does "exec format error" mean?
**Answer:** The image was built for another architecture, for example x86 on an ARM instance.
:::

:::question Q4. Why no migration in the user data?
**Answer:** Several servers start at the same time and would all migrate. It must happen once, before that.
:::

:::question Q5. Where does the database password come from?
**Answer:** From Secrets Manager, fetched at the start with the role of the instance.
:::

:::exercise 503 after the deployment
The target group says `Target.FailedHealthChecks`. How do you search?

**Solution**

Session Manager → `systemctl status shop` or `docker ps -a` → `journalctl -u shop -n 50` or `docker logs shop` → `curl -i localhost:8000/health/ready`. Typical: secret not found (role), database not reachable (security group), wrong port, wrong architecture. If it works locally: security group between load balancer and app.
:::

:::exercise systemd or Docker?
Your team has three Python APIs and one Node.js API. What do you choose?

**Solution**

Docker: the same way for all four, the same image from laptop to production, going back = the old tag. And later the step to ECS or Kubernetes is small. systemd is good for a single app on a small server, because there is less in between.
:::

:::remember
- Load balancer → app in private subnets → RDS.
- systemd or Docker; settings from Secrets Manager through the role.
- Workers × pool × servers < connections of the database.
- Migration once, then instance refresh.
- GitHub through OIDC, no stored keys.
:::
