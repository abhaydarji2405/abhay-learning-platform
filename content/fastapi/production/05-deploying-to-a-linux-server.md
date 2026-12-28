# Deploying to a Linux Server

:::goals
- Put an API on a Linux server, step by step
- Keep it running with systemd
- Set up Caddy or Nginx with HTTPS
- Protect the server
- Choose between a server, containers and platforms
:::

## The plan

:::eli10 Your own shop in town
You rent a room (server), put up a sign with the address (DNS), hire somebody who opens the shop every morning, even after a power cut (systemd), and put a friendly doorman with a safe lock at the entrance (Caddy with HTTPS). Then you open.
:::

```mermaid
flowchart LR
  I["Internet: ports 80 and 443"] --> F["Firewall"]
  F --> C["Caddy: HTTPS"]
  C -- "127.0.0.1:8000" --> U["Uvicorn with 2 workers"]
  U --> P[("PostgreSQL, only local")]
  S["systemd"] -. starts and watches .-> C
  S -. starts and watches .-> U
```

You need a server with Ubuntu 26.04 LTS (for example EC2, Hetzner, DigitalOcean) and a domain. The EC2 course shows how to rent one on AWS.

## 1. Prepare the server

```bash
ssh ubuntu@203.0.113.10
sudo apt update && sudo apt upgrade -y
sudo apt install -y postgresql caddy git
sudo ufw allow OpenSSH && sudo ufw allow 80,443/tcp && sudo ufw enable

sudo useradd --system --create-home --home-dir /srv/shop --shell /usr/sbin/nologin shop
```

The app gets its own user without a login. If the app is broken into, the attacker has little.

## 2. DNS

At your domain provider: an **A record** `api.shop.example` → `203.0.113.10` (and AAAA for IPv6). Check with `dig +short api.shop.example`.

## 3. Database

```bash
sudo -u postgres psql -c "CREATE ROLE shop LOGIN PASSWORD 'a-long-random-password'"
sudo -u postgres createdb --owner shop shop
```

PostgreSQL listens only locally, which is what you want.

## 4. Code and settings

```bash
curl -LsSf https://astral.sh/uv/install.sh | sudo env UV_INSTALL_DIR=/usr/local/bin sh
sudo -u shop git clone https://github.com/you/shop-api.git /srv/shop/app
cd /srv/shop/app && sudo -u shop uv sync --locked --no-dev
```

`/etc/shop/env` (owner root, rights 600):

```text noout
DATABASE_URL=postgresql+asyncpg://shop:a-long-random-password@localhost/shop
JWT_SECRET=…
```

## 5. systemd: always running

`/etc/systemd/system/shop.service`:

```ini
[Unit]
Description=Shop API
After=network-online.target postgresql.service
Wants=network-online.target

[Service]
User=shop
WorkingDirectory=/srv/shop/app
EnvironmentFile=/etc/shop/env
ExecStartPre=/srv/shop/app/.venv/bin/alembic upgrade head
ExecStart=/srv/shop/app/.venv/bin/fastapi run app/main.py \
    --host 127.0.0.1 --port 8000 --workers 2 --proxy-headers
Restart=always
RestartSec=2
TimeoutStopSec=35
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=/srv/shop/uploads

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now shop
systemctl status shop
journalctl -u shop -f                 # the log, live
curl http://127.0.0.1:8000/health
```

`Restart=always` starts the app again after a crash, and `enable` starts it after a reboot. The lines from `NoNewPrivileges` on lock the process into its folder.

## 6. HTTPS with Caddy

`/etc/caddy/Caddyfile`:

```text noout
api.shop.example {
    encode zstd gzip
    request_body { max_size 10MB }
    reverse_proxy 127.0.0.1:8000 {
        health_uri /health
    }
}
```

```bash
sudo systemctl reload caddy
curl https://api.shop.example/health
```

That is all. Caddy gets a free certificate from Let's Encrypt, renews it, and sends HTTP to HTTPS.

The same with **Nginx**, which you will meet in many companies:

```nginx
server {
    listen 443 ssl;
    http2 on;
    server_name api.shop.example;
    ssl_certificate     /etc/letsencrypt/live/api.shop.example/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/api.shop.example/privkey.pem;
    client_max_body_size 10m;

    location / {
        proxy_pass http://127.0.0.1:8000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 30s;
    }

    location /chat {                              # WebSocket and SSE
        proxy_pass http://127.0.0.1:8000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_buffering off;
        proxy_read_timeout 1h;
    }
}
```

The certificate comes from `sudo certbot --nginx -d api.shop.example`.

## 7. A new version

```bash
cd /srv/shop/app
sudo -u shop git pull --ff-only
sudo -u shop uv sync --locked --no-dev
sudo systemctl restart shop
```

This interrupts the service for a few seconds. The next chapter shows how to do it without a gap and automatically.

## 8. Before you sleep well

- **SSH** only with keys: `PasswordAuthentication no`. Security updates: `sudo apt install unattended-upgrades`.
- **Backups**: each night `pg_dump -Fc shop > …`, stored in **another** place. Practise restoring it once.
- **Alarm**: a service from outside asks `/health` each minute and writes to you.
- **Disk**: full disks are a frequent reason for failures. Limit the journal with `SystemMaxUse=1G`.

## Server, containers or platform?

| | You take care of | Good for |
|---|---|---|
| Platform (FastAPI Cloud, Render, Railway, Fly) | code | first projects, small teams |
| Container service (ECS Fargate, Cloud Run) | image, settings | growing products |
| Own server | everything | learning, low cost, full control |
| Kubernetes | a lot, with experts | many services and teams |

Start with the simplest one that is enough. A single server with this setup can serve thousands of users per minute.

## Practice

:::question Q1. What does systemd do for the app?
**Answer:** It starts the app after a boot, restarts it after a crash, stops it cleanly, and collects its log.
:::

:::question Q2. Why does Uvicorn listen on 127.0.0.1 here?
**Answer:** Only the proxy on the same server should reach it. From outside, everybody has to go through HTTPS.
:::

:::question Q3. Why does the app have its own user without a login?
**Answer:** If somebody breaks into the app, they only have the few rights of this user, and not those of an administrator.
:::

:::question Q4. The browser shows 502. Which two commands do you use first?
**Answer:** `systemctl status shop` and `journalctl -u shop -n 50`. The proxy works, but the app behind it does not answer.
:::

:::question Q5. Which ports are open in the firewall?
**Answer:** 22 for SSH (better only from your address), 80 and 443. Not 8000 and not 5432.
:::

:::exercise Order the steps
Put them in order: open the firewall, set DNS, get the certificate, start the app, install the system updates, test with curl locally.

**Solution**

Updates → firewall → DNS → start the app → test locally with curl → certificate. The certificate comes last, because Let's Encrypt checks whether the domain really leads to your server and whether port 80 or 443 is open.
:::

:::exercise It does not start
`systemctl status` says: `status=203/EXEC`. The log is empty. What could it be?

**Solution**

203 means that systemd could not run the program in `ExecStart` at all: a wrong path, a missing `.venv`, or no rights for the user `shop`. Test it by hand: `sudo -u shop /srv/shop/app/.venv/bin/fastapi --version`. Often `uv sync` was run as root, and the Python that uv installed lies in root's home folder, where `shop` may not read.
:::

:::remember
- Firewall → proxy with HTTPS → app on 127.0.0.1 → local database.
- systemd starts, watches and logs.
- Caddy makes HTTPS automatic; Nginx needs certbot.
- Settings in a protected file, not in the code.
- Backups, updates and an alarm belong to the deployment.
:::
