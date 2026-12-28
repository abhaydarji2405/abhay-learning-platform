# Deploying to a Linux Server

:::goals
- Put a Node.js API on a server, step by step
- Keep it running with systemd
- Set up HTTPS with Nginx or Caddy
- Compare server, container service and platform
:::

## The plan

:::eli10 The ice cream stall
You rent a place (server), hang up a sign (DNS), employ somebody who opens every morning (systemd), and a cashier who stands at the front, while the ice cream maker works undisturbed at the back (Nginx in front of Node.js).
:::

```mermaid
flowchart LR
  I["Internet: 80, 443"] --> F["Firewall"] --> N["Nginx: HTTPS, compression, static files"]
  N -- "127.0.0.1:3001" --> A["shop@1"]
  N -- "127.0.0.1:3002" --> B["shop@2"]
  A --> P[("PostgreSQL")]
  B --> P
  S["systemd"] -. starts, watches .-> A
  S -.-> B
```

Why Nginx in front? It handles HTTPS, slow clients, compression and static files, distributes to several processes, and only it needs the special ports 80 and 443.

## 1. Server and user

Ubuntu 26.04 LTS. The EC2 course shows how to rent one.

```bash
ssh ubuntu@203.0.113.10
sudo apt update && sudo apt upgrade -y
sudo apt install -y nginx postgresql git
sudo ufw allow OpenSSH && sudo ufw allow 80,443/tcp && sudo ufw enable

curl -fsSL https://deb.nodesource.com/setup_26.x | sudo -E bash -
sudo apt install -y nodejs && node --version

sudo useradd --system --create-home --home-dir /srv/shop --shell /usr/sbin/nologin shop
```

`nvm` is made for developers. On a server, install Node.js for the whole system, so that systemd finds it.

## 2. DNS and database

An **A record** `api.shop.example` → `203.0.113.10`. Then:

```bash
sudo -u postgres psql -c "CREATE ROLE shop LOGIN PASSWORD 'a-long-random-password'"
sudo -u postgres createdb --owner shop shop
```

## 3. Code

```bash
sudo -u shop git clone https://github.com/you/shop-api.git /srv/shop/app
cd /srv/shop/app
sudo -u shop npm ci && sudo -u shop npm run build && sudo -u shop npm prune --omit=dev
```

`/etc/shop/env`, owner root, rights 600:

```text noout
NODE_ENV=production
HOST=127.0.0.1
DATABASE_URL=postgres://shop:a-long-random-password@localhost/shop
JWT_SECRET=…
```

## 4. systemd

`/etc/systemd/system/shop@.service`: the `@` makes a template of it. `%i` becomes 1, 2, …

```ini
[Unit]
Description=Shop API %i
After=network-online.target postgresql.service
Wants=network-online.target

[Service]
User=shop
WorkingDirectory=/srv/shop/app
EnvironmentFile=/etc/shop/env
Environment=PORT=300%i
ExecStart=/usr/bin/node --enable-source-maps dist/server.js
Restart=always
RestartSec=2
KillSignal=SIGTERM
TimeoutStopSec=35
MemoryMax=600M
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now shop@1 shop@2
systemctl status 'shop@*'
journalctl -u 'shop@*' -f
curl http://127.0.0.1:3001/health/ready
```

With this, you do not need pm2. pm2 is just as possible: `pm2 startup` then registers itself with systemd.

## 5. Nginx and HTTPS

`/etc/nginx/sites-available/shop`:

```nginx
upstream shop {
    server 127.0.0.1:3001 max_fails=2 fail_timeout=5s;
    server 127.0.0.1:3002 max_fails=2 fail_timeout=5s;
    keepalive 32;
}
map $http_upgrade $connection_upgrade { default upgrade; '' ''; }

server {
    listen 80;
    server_name api.shop.example;
    client_max_body_size 10m;
    gzip on;
    gzip_types application/json;

    location / {
        proxy_pass http://shop;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Request-ID $request_id;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_read_timeout 30s;
        proxy_next_upstream error timeout;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/shop /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d api.shop.example          # certificate, port 443, renewal
curl https://api.shop.example/health/ready
```

- `keepalive 32` together with an empty `Connection` header keeps connections to Node.js open.
- In Express: `app.set("trust proxy", 1)`.
- Shorter with **Caddy**: `api.shop.example { reverse_proxy 127.0.0.1:3001 127.0.0.1:3002 }`, HTTPS included.

## 6. A new version without a gap

Because there are two processes, you restart them one after the other:

```bash
#!/usr/bin/env bash
set -euo pipefail
cd /srv/shop/app
sudo -u shop git pull --ff-only
sudo -u shop npm ci && sudo -u shop npm run build
sudo systemd-run --pipe --wait -p User=shop -p WorkingDirectory=/srv/shop/app \
  -p EnvironmentFile=/etc/shop/env /usr/bin/node dist/migrate.js

for i in 1 2; do
  sudo systemctl restart "shop@$i"
  for attempt in $(seq 30); do
    curl -fs "http://127.0.0.1:300$i/health/ready" >/dev/null && continue 2
    sleep 1
  done
  echo "shop@$i is not healthy, stopping here" >&2; exit 1
done
```

If the new version does not start, `shop@2` still runs with the old one, and users notice nothing.

:::warning The running program still reads files
`npm ci` deletes `node_modules` while the old version is running. If it then loads a package for the first time, it fails. Cleaner: every version in its own folder (`/srv/shop/releases/<commit>`) and a link `current`, or containers.
:::

## 7. Before you sleep well

SSH only with keys, automatic security updates (`unattended-upgrades`), nightly `pg_dump` to another place, an alarm from outside, `SystemMaxUse=1G` for the journal.

## Which way?

| | You take care of | Good for |
|---|---|---|
| Platform (Render, Railway, Fly) | code | start, small teams |
| Serverless (Lambda, Cloudflare Workers) | functions | irregular traffic |
| Container service (ECS Fargate, Cloud Run) | image | growing products |
| Own server | everything | learning, low cost, control |
| Kubernetes | a lot, with experts | many services |

With **serverless**, each copy processes few requests at a time and can disappear at any moment: no background work after the answer, no WebSockets in the usual way, and a pooler in front of the database.

## Practice

:::question Q1. Why does Node.js listen on 127.0.0.1 here?
**Answer:** Only Nginx on the same server should reach it. From outside, everybody has to go through HTTPS.
:::

:::question Q2. What is the advantage of two processes, even on one core?
**Answer:** You can restart them one after the other and thus deploy without a gap. A crash hits only one.
:::

:::question Q3. What does the @ in shop@.service mean?
**Answer:** It is a template. `shop@1` and `shop@2` are two services from the same file, with `%i` as the number.
:::

:::question Q4. Why not nvm on a server?
**Answer:** It installs Node.js in the home folder of one user and needs a shell. systemd and other users do not find it.
:::

:::question Q5. Nginx says "502 Bad Gateway". What do you check?
**Answer:** Is the app running (`systemctl status`), does it listen on the right port (`ss -ltnp`), what does its log say (`journalctl`)?
:::

:::exercise Release folders
Describe a deployment with `/srv/shop/releases/<commit>` and the link `current`. How do you go back?

**Solution**

Clone and build into the new folder, run the migrations, `ln -sfn releases/abc123 current`, then restart both processes. Going back: turn the link to the previous folder and restart, without building. Keep the last five folders. Important: `WorkingDirectory=/srv/shop/current`, and migrations must also fit the old version.
:::

:::exercise It works by hand, but not with systemd
`node dist/server.js` works as the user `ubuntu`; systemd says `status=1`. Name three possible reasons.

**Solution**

Environment variables are missing (`EnvironmentFile`); the user `shop` may not read or write a folder (`ProtectSystem=strict` forbids writing nearly everywhere); another folder as `WorkingDirectory`; the port is still taken by the program started by hand. `journalctl -u shop@1 -n 50` shows it.
:::

:::remember
- Firewall → Nginx or Caddy with HTTPS → several Node.js processes → database.
- systemd with a template: starts, restarts, logs, limits.
- `X-Forwarded-*` in Nginx and `trust proxy` in Express belong together.
- Restart one after the other, with a health check.
- Start small: a platform or one server is often enough.
:::
