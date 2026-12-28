# User Data and Metadata

:::goals
- Set up servers automatically at the first start
- Find mistakes in user data
- Ask an instance about itself
- Protect the metadata with IMDSv2
:::

## The note for the first day

:::eli10 The note on the fridge
A babysitter comes for the first time. On the fridge is a note: "Dinner is in the oven, bed at eight, the number of the doctor is …" They read it once and do everything on it. **User data** is this note for a new server.
:::

You hand over a text at launch. The program **cloud-init** reads it at the **first** start and runs it as root.

```bash
#!/bin/bash
set -euxo pipefail
dnf update -y
dnf install -y nginx git
curl -fsSL https://rpm.nodesource.com/setup_26.x | bash -
dnf install -y nodejs

cat > /etc/nginx/conf.d/health.conf <<'EOF'
server { listen 8080; location / { return 200 'ok'; } }
EOF
systemctl enable --now nginx
```

- `#!/bin/bash` must be the very first line.
- `set -euxo pipefail`: stop at the first error, and show each command in the log.
- It may be at most **16 KB**. For more: fetch a script from S3 and run it.
- It has no input: `dnf install -y`, not without `-y`.
- It runs only once. After changing it, the old instance does nothing; start a new one.

### Writing down instead of programming

cloud-init also understands lists. That is often clearer:

```yaml
#cloud-config
package_update: true
packages: [nginx, git]
write_files:
  - path: /etc/motd
    content: "Shop server. Changes only through Git!\n"
users:
  - default
  - name: deploy
    groups: wheel
runcmd:
  - systemctl enable --now nginx
```

### It did not work?

```bash
sudo cloud-init status --long
sudo less /var/log/cloud-init-output.log         # output of your script
sudo cloud-init query userdata                   # what did arrive?
```

Frequent mistakes: an empty line before `#!/bin/bash`; Windows line ends; no way to the internet, so that the installation fails; a command waits for an answer.

:::warning No secrets in user data
Everybody who may look at the instance settings, and every program on the instance, can read it. Fetch passwords from Secrets Manager or the Parameter Store.
:::

## Metadata: who am I?

:::eli10 The information desk
In a big hotel, you can call the number 0 from any room: "Which room am I in? What time is breakfast?" The desk only answers calls from inside the building. **Metadata** is such an information desk for your instance.
:::

At the address `169.254.169.254`, which works only on the instance itself, it can ask about itself:

```bash
TOKEN=$(curl -sX PUT http://169.254.169.254/latest/api/token -H "X-aws-ec2-metadata-token-ttl-seconds: 300")
md() { curl -s -H "X-aws-ec2-metadata-token: $TOKEN" "http://169.254.169.254/latest/meta-data/$1"; echo; }

md instance-id
md instance-type
md placement/availability-zone
md local-ipv4
md public-ipv4
md iam/security-credentials/            # name of the role
```

```text noout
i-0abc123def4567890
t3.micro
eu-central-1a
10.0.0.25
18.194.7.31
shop-api-role
```

On Amazon Linux, the short command `ec2-metadata --instance-id` does the same.

Useful for: labelling logs with the instance ID, finding the Region, noticing the end of a spot instance.

If you allow it at launch (`InstanceMetadataTags=enabled`), the instance also sees its own **tags**: `md tags/instance/Name`.

## Why there is a version 2

The information desk also gives out the **keys of the role**: short-lived credentials for AWS. The SDKs fetch them automatically. That is practical, and a target.

With the old version (IMDSv1), a simple `GET` was enough. If your website had a function "load a picture from this address", an attacker entered `http://169.254.169.254/latest/meta-data/iam/…` and got your keys (*SSRF*).

```mermaid
sequenceDiagram
  participant X as Attacker
  participant W as Your web app
  participant M as Metadata
  X->>W: load picture: http://169.254.169.254/…/iam/…
  W->>M: GET (without a token)
  alt IMDSv1 allowed
    M-->>W: keys of the role!
    W-->>X: keys
  else only IMDSv2
    M-->>W: 401: token is missing
  end
```

**IMDSv2** first requires a token, fetched with `PUT` and a special header. Most such holes cannot do that. In addition, a request that has been passed on by a proxy is refused, and the token does not travel further than the *hop limit* allows.

So always **demand** version 2:

```bash
aws ec2 run-instances … --metadata-options "HttpTokens=required,HttpPutResponseHopLimit=2"

aws ec2 modify-instance-metadata-options --instance-id "$ID" --http-tokens required      # existing one
aws ec2 modify-instance-metadata-defaults --http-tokens required                         # default for new ones in this Region
```

Images such as Amazon Linux 2023 set this by themselves. Hop limit: **1** if programs run directly on the server, **2** if programs in Docker containers need the role.

If you do not need metadata at all: `HttpEndpoint=disabled`.

## Many servers, one state

| Tool | For |
|---|---|
| **User data** | the first start |
| **AMI** (chapter 6) | what is the same everywhere |
| **Systems Manager Run Command** | one command on 100 servers |
| **Ansible** | describing and restoring a state |
| **Launch template** (volume 2) | all launch settings together, with versions |

The modern habit: do not repair servers, **replace** them. If something should change: new image or new user data, start new instances, delete the old ones.

## Practice

:::question Q1. When does user data run?
**Answer:** By default once, at the first start of the instance, with root rights.
:::

:::question Q2. Where do you see the output of the script?
**Answer:** In `/var/log/cloud-init-output.log`.
:::

:::question Q3. What is at 169.254.169.254?
**Answer:** The metadata service: ID, type, addresses, zone and the short-lived keys of the role. Only reachable from the instance itself.
:::

:::question Q4. What does IMDSv2 protect against?
**Answer:** Against attacks in which somebody makes your server read this address. Without a token, there is no answer.
:::

:::question Q5. Why does a password not belong in user data?
**Answer:** It can be read by everybody with the right to look at instance settings, and by all programs on the instance.
:::

:::exercise Page about itself
Write user data for a web page that shows its instance ID and zone.

**Solution**

```bash
#!/bin/bash
set -euo pipefail
dnf install -y nginx
T=$(curl -sX PUT http://169.254.169.254/latest/api/token -H "X-aws-ec2-metadata-token-ttl-seconds: 60")
md() { curl -s -H "X-aws-ec2-metadata-token: $T" "http://169.254.169.254/latest/meta-data/$1"; }
echo "<h1>$(md instance-id)</h1><p>$(md placement/availability-zone)</p>" > /usr/share/nginx/html/index.html
systemctl enable --now nginx
```

This page is useful in volume 2: behind a load balancer, you see which server answers.
:::

:::exercise Find the mistakes
```bash

#!/bin/bash
apt install nginx
export DB_PASSWORD=secret123
systemctl start nginx
```
The image is Amazon Linux.

**Solution**

1. Empty line before `#!/bin/bash`: it is not recognised as a script. 2. `apt` does not exist on Amazon Linux: `dnf`. 3. `-y` is missing. 4. A password in user data. 5. `start` without `enable`: after a reboot, Nginx does not run. 6. No `set -e`: errors are ignored.
:::

:::remember
- User data: script for the first start, 16 KB, as root, no secrets.
- Log: `/var/log/cloud-init-output.log`.
- Metadata under 169.254.169.254, only from the inside.
- Always `HttpTokens=required` (IMDSv2).
- Replace servers instead of repairing them.
:::
