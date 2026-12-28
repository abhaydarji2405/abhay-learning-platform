# Deploying Node.js on EC2

:::goals
- Run a Node.js API on EC2
- Use all CPU cores
- Deploy a new version without a gap
- Know the differences to Python
:::

## The same kitchen, another cook

:::eli10 The food truck
You have built a food truck. Whether burgers or pancakes are sold in it, the truck needs the same things: electricity, water, a parking space, a sign. Load balancer, private network, database and role are the same as in the last chapter. Only the cook is different.
:::

```mermaid
flowchart LR
  L["ALB: 443"] -- "3000" --> N["Nginx (optional)"]
  subgraph I["EC2 t4g.small: 2 vCPU"]
    N --> A["node, process 1"]
    N --> B["node, process 2"]
  end
  A --> D[("RDS")]
  B --> D
```

Do you need Nginx behind an ALB? Not for HTTPS. It is useful to distribute to several processes, to deliver static files, and to swallow slow clients. Without it: `node:cluster` or one container per core.

## Way A: systemd with two processes

User data:

```bash
#!/bin/bash
set -euxo pipefail
dnf update -y && dnf install -y nginx jq
curl -fsSL https://rpm.nodesource.com/setup_26.x | bash - && dnf install -y nodejs
useradd --system --create-home --home-dir /srv/shop shop

aws s3 cp s3://my-shop-releases/shop-node-current.tar.gz /tmp/app.tar.gz    # contains dist and node_modules
install -d -o shop -g shop /srv/shop/app
tar xzf /tmp/app.tar.gz -C /srv/shop/app && chown -R shop:shop /srv/shop/app

install -d -m 700 /etc/shop
aws secretsmanager get-secret-value --secret-id shop/api --query SecretString --output text \
  | jq -r 'to_entries[] | "\(.key)=\(.value)"' > /etc/shop/env && chmod 600 /etc/shop/env

cat > /etc/systemd/system/shop@.service <<'EOF'
[Unit]
After=network-online.target
Wants=network-online.target
[Service]
User=shop
WorkingDirectory=/srv/shop/app
EnvironmentFile=/etc/shop/env
Environment=NODE_ENV=production HOST=127.0.0.1 PORT=300%i
ExecStart=/usr/bin/node --enable-source-maps --max-old-space-size=600 dist/server.js
Restart=always
RestartSec=2
TimeoutStopSec=35
NoNewPrivileges=true
ProtectSystem=strict
PrivateTmp=true
[Install]
WantedBy=multi-user.target
EOF

cat > /etc/nginx/conf.d/shop.conf <<'EOF'
upstream shop { server 127.0.0.1:3001; server 127.0.0.1:3002; keepalive 32; }
server {
  listen 3000;
  keepalive_timeout 65s;
  client_max_body_size 10m;
  location / {
    proxy_pass http://shop;
    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $http_x_forwarded_proto;
    proxy_next_upstream error timeout;
  }
}
EOF
systemctl enable --now shop@1 shop@2 nginx
```

Mind three details:

- Two proxies stand in front of Node.js (ALB and Nginx), so `app.set("trust proxy", 2)`.
- `X-Forwarded-Proto` is **passed on**, not set newly. Nginx sees only HTTP, and the app would otherwise believe that there is no HTTPS.
- `node_modules` are built in CI on the **same architecture**. Packages with compiled parts (argon2, sharp) built on x86 do not run on ARM.

## Way B: Docker

As in the last chapter, only with your Node.js image. Several processes: one container per core on different ports, or `cluster` in the container.

```bash
for i in 1 2; do
  docker run -d --name "shop-$i" --init --restart unless-stopped -p "127.0.0.1:300$i:3000" \
    --memory 800m -e NODE_OPTIONS=--max-old-space-size=600 --env-file /root/shop.env "$REPO/shop-node:$TAG"
done
```

`127.0.0.1:` in front of the port matters: without it, Docker opens the port to the whole network.

## Way C: pm2

```bash
npm install -g pm2
sudo -u shop pm2 start /srv/shop/app/ecosystem.config.cjs --env production
sudo -u shop pm2 save && pm2 startup systemd -u shop --hp /srv/shop
```

Convenient on a single server that you look after by hand (`pm2 reload`, `pm2 logs`, `pm2 monit`). In groups that replace themselves, systemd or Docker is simpler: one part fewer.

## Settings in the program

```js norun
const server = app.listen(PORT, HOST);
server.keepAliveTimeout = 65_000;          // longer than the 60 s of the ALB
server.headersTimeout = 66_000;
process.once("SIGTERM", () => shutdown());  // Node.js course, volume 3, chapter 2
```

If Nginx stands in between, its `keepalive_timeout` must be longer than 60 seconds. And Node.js must keep connections open longer than Nginx (its upstream limit is also 60 s).

A calculation of all the times during a deployment:

```js
function check({ notice, longestRequest, stopLimit, deregistration }) {
  const needed = notice + longestRequest;
  return [
    needed < stopLimit ? "ok:   process ends politely" : `PROBLEM: needs ${needed} s, is killed after ${stopLimit} s`,
    deregistration >= longestRequest ? "ok:   load balancer waits long enough" : "PROBLEM: load balancer cuts off requests",
  ];
}
console.log(check({ notice: 5, longestRequest: 20, stopLimit: 35, deregistration: 30 }));
console.log(check({ notice: 10, longestRequest: 30, stopLimit: 35, deregistration: 30 }));
```

```text
[
  'ok:   process ends politely',
  'ok:   load balancer waits long enough'
]
[
  'PROBLEM: needs 40 s, is killed after 35 s',
  'ok:   load balancer waits long enough'
]
```

## WebSockets and SSE

The ALB can do both. Keep in mind:

- idle timeout of 60 s: ping every 20–30 s, or raise it,
- during deployments, all lines break: clients must reconnect, with a random delay,
- several servers: messages through Redis (**ElastiCache**, Redis or Valkey),
- in Nginx: pass on the `Upgrade` header (Node.js course, volume 3, chapter 5).

## Delivering without a gap

**On one server** (restart the processes one after the other):

```bash
for i in 1 2; do
  sudo systemctl restart "shop@$i"
  until curl -fs "http://127.0.0.1:300$i/health/ready" >/dev/null; do sleep 1; done
done
```

**With a group**: a new launch template version with the new release, then *instance refresh* (chapter 4). No server is changed, all are replaced.

**With CodeDeploy**: an AWS service with an agent that delivers to existing servers step by step and goes back if an alarm rings.

## Python and Node.js compared

| | FastAPI | Node.js |
|---|---|---|
| Processes | `uvicorn --workers 2` | two services, cluster or containers |
| Packages | `uv sync --locked` | `npm ci` |
| Keep-alive | `--timeout-keep-alive 65` | `keepAliveTimeout` |
| Polite ending | built in, set a limit | write it yourself |
| Trust proxies | `--proxy-headers` | `trust proxy` |
| Memory per process | ~150–250 MB | ~80–200 MB |

## Practice

:::question Q1. Why two Node.js processes on a t4g.small?
**Answer:** It has two vCPUs, and one process uses only one for JavaScript. In addition, you can restart them one after the other.
:::

:::question Q2. Which value has trust proxy with ALB and Nginx?
**Answer:** 2, because two own proxies stand in front of the app.
:::

:::question Q3. Why must X-Forwarded-Proto be passed on by Nginx?
**Answer:** HTTPS ends at the ALB. Nginx sees HTTP. If it set the header itself, the app would think the user came without HTTPS.
:::

:::question Q4. Why build node_modules in CI on ARM?
**Answer:** Some packages contain compiled programs. They must fit the processor of the server.
:::

:::question Q5. What happens to WebSockets during a deployment?
**Answer:** The lines of the old server break. Clients must reconnect by themselves, delayed by chance.
:::

:::exercise Logged out behind HTTPS
After moving behind an ALB, login no longer works: the cookie with `secure: true` is not set. Why?

**Solution**

The app sees only HTTP, and the session library refuses to set a `secure` cookie on an insecure connection. Solution: `app.set("trust proxy", 1)` (or 2 with Nginx), so that Express reads `X-Forwarded-Proto: https`. Do not simply switch `secure` off.
:::

:::exercise Which way?
(a) A hobby project on one server. (b) Four services in a team of five, traffic that varies. (c) A company that already uses Kubernetes.

**Solution**

(a) systemd or pm2 with Caddy, no load balancer. (b) Docker images with an Auto Scaling group, or straight away ECS Fargate (chapter 13), because then there are no servers to look after. (c) As a container there.
:::

:::remember
- Everything around it is the same as with FastAPI.
- One process per vCPU; systemd template, containers or pm2.
- `trust proxy` = number of proxies; pass on the protocol.
- Keep-alive 65 s, polite shutdown, times that fit together.
- Packages for the right architecture.
:::
