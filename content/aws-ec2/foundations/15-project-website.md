# Project: A Real Website

:::goals
- Use everything from this volume in one project
- Build a server that can be thrown away and rebuilt
- Set up a domain and HTTPS
- Clean up completely
:::

## The task

:::eli10 The pop-up shop
You open a shop that you can put up anywhere in ten minutes: the plan lies in a folder, the goods come from the warehouse, and the sign belongs to you. If the shop burns down, you put up the next one according to the same plan, and the customers notice hardly anything.
:::

A website with its own domain, HTTPS, daily backup and access without an open SSH port. The content lies in S3, so that the server itself is replaceable.

```mermaid
flowchart LR
  V["Visitor"] -- "shop.example, 443" --> E["Elastic IP"]
  E --> S["Security group: 80, 443"]
  S --> I["t4g.micro: Nginx"]
  I --- D["gp3, encrypted, daily snapshot"]
  I -- "role: may only read" --> B[("S3: the pages")]
  Y["You"] -- "Session Manager" --> I
```

## Step 1: content into S3

```bash
BUCKET=my-shop-web-$RANDOM
aws s3 mb "s3://$BUCKET"
mkdir -p site && echo '<h1>Hello from EC2</h1>' > site/index.html
aws s3 sync site "s3://$BUCKET"
```

## Step 2: a role for the instance

The server should be allowed to read this bucket and to use the Session Manager, and nothing else. Volume 2 explains roles in detail; here you use them for the first time.

```bash
aws iam create-role --role-name web --assume-role-policy-document \
  '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ec2.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
aws iam attach-role-policy --role-name web --policy-arn arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore
aws iam put-role-policy --role-name web --policy-name read-site --policy-document \
  "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":[\"s3:GetObject\",\"s3:ListBucket\"],\"Resource\":[\"arn:aws:s3:::$BUCKET\",\"arn:aws:s3:::$BUCKET/*\"]}]}"
aws iam create-instance-profile --instance-profile-name web
aws iam add-role-to-instance-profile --instance-profile-name web --role-name web
```

## Step 3: firewall

```bash
VPC=$(aws ec2 describe-vpcs --filters Name=is-default,Values=true --query 'Vpcs[0].VpcId' --output text)
SG=$(aws ec2 create-security-group --group-name web --description "website" --vpc-id "$VPC" --query GroupId --output text)
for PORT in 80 443; do
  aws ec2 authorize-security-group-ingress --group-id "$SG" --protocol tcp --port "$PORT" --cidr 0.0.0.0/0
done
```

Not a single rule for port 22.

## Step 4: the recipe for the server

`setup.sh`, as user data. Replace `BUCKET_NAME` first (`sed -i "s/BUCKET_NAME/$BUCKET/" setup.sh`, on a Mac `sed -i ''`):

```bash
#!/bin/bash
set -euxo pipefail
dnf update -y
dnf install -y nginx python3-pip augeas-libs

cat > /usr/local/bin/update-site <<'EOF'
#!/bin/bash
aws s3 sync s3://BUCKET_NAME /usr/share/nginx/html --delete
EOF
chmod +x /usr/local/bin/update-site
/usr/local/bin/update-site

cat > /etc/systemd/system/update-site.service <<'EOF'
[Service]
Type=oneshot
ExecStart=/usr/local/bin/update-site
EOF
cat > /etc/systemd/system/update-site.timer <<'EOF'
[Timer]
OnCalendar=*:0/5
[Install]
WantedBy=timers.target
EOF
systemctl enable --now nginx update-site.timer

python3 -m venv /opt/certbot
/opt/certbot/bin/pip install certbot certbot-nginx
ln -sf /opt/certbot/bin/certbot /usr/bin/certbot
```

Every five minutes, the server fetches changes from S3.

## Step 5: start

```bash
ID=$(aws ec2 run-instances \
  --image-id resolve:ssm:/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64 \
  --instance-type t4g.micro --security-group-ids "$SG" \
  --iam-instance-profile Name=web \
  --metadata-options HttpTokens=required \
  --block-device-mappings '[{"DeviceName":"/dev/xvda","Ebs":{"VolumeSize":10,"VolumeType":"gp3","Encrypted":true}}]' \
  --user-data file://setup.sh \
  --tag-specifications 'ResourceType=instance,Tags=[{Key=Name,Value=website},{Key=Project,Value=learn}]' \
                       'ResourceType=volume,Tags=[{Key=Backup,Value=daily},{Key=Project,Value=learn}]' \
  --query 'Instances[0].InstanceId' --output text)

ALLOC=$(aws ec2 allocate-address --query AllocationId --output text)
aws ec2 wait instance-running --instance-ids "$ID"
aws ec2 associate-address --instance-id "$ID" --allocation-id "$ALLOC"
aws ec2 describe-addresses --allocation-ids "$ALLOC" --query 'Addresses[0].PublicIp' --output text
```

## Step 6: domain and HTTPS

An A record `shop.example` → this address. Wait until `dig +short shop.example` shows it. Then set the name and fetch the certificate:

```bash
aws ssm start-session --target "$ID"
echo 'server { listen 80; server_name shop.example; root /usr/share/nginx/html; }' | sudo tee /etc/nginx/conf.d/shop.conf
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d shop.example --agree-tos -m you@shop.example --redirect
echo '0 3,15 * * * root /usr/bin/certbot renew -q' | sudo tee /etc/cron.d/certbot
sudo dnf install -y cronie && sudo systemctl enable --now crond
```

Certificates from Let's Encrypt are valid for a short time only, so the automatic renewal is not optional.

## Step 7: backup

In the console: *EC2 → Lifecycle Manager → Create policy → EBS snapshot policy*, target tag `Backup=daily`, daily at 3:00, keep 7.

Do you need it at all? The pages lie in S3, the recipe in Git. The only thing worth saving here is the certificate, and that can be fetched again. That is the beauty of replaceable servers. For a server with a database, the backup is indispensable.

## Step 8: test

- [ ] `curl -I http://shop.example` leads to `https`.
- [ ] Change `site/index.html`, `aws s3 sync`, visible after five minutes at most.
- [ ] `sudo reboot`: is the page back after one minute?
- [ ] From outside, `nc -vz <address> 22` gets no answer.
- [ ] **Fire drill**: terminate the instance and start a new one with the same command, attach the address, fetch the certificate. How long does it take?

## Step 9: clean up

```bash
aws ec2 terminate-instances --instance-ids "$ID" && aws ec2 wait instance-terminated --instance-ids "$ID"
aws ec2 release-address --allocation-id "$ALLOC"
aws ec2 delete-security-group --group-id "$SG"
aws s3 rb "s3://$BUCKET" --force
aws iam remove-role-from-instance-profile --instance-profile-name web --role-name web
aws iam delete-instance-profile --instance-profile-name web
aws iam delete-role-policy --role-name web --policy-name read-site
aws iam detach-role-policy --role-name web --policy-arn arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore
aws iam delete-role --role-name web
```

Also delete the Lifecycle Manager policy, its snapshots and the DNS entry.

:::note Is that the best way for a static page?
No. S3 with CloudFront is cheaper and needs no server. Here, the server is the exercise. In volume 2, a real API runs on it.
:::

## Practice

:::question Q1. Why does the content lie in S3 and not only on the server?
**Answer:** So that the server can be replaced at any time without losing anything.
:::

:::question Q2. How does the server get access to S3 without keys?
**Answer:** Through its IAM role. It gets short-lived credentials from the metadata service.
:::

:::question Q3. Why is an Elastic IP useful here?
**Answer:** The DNS entry can remain, even if the server is replaced or stopped.
:::

:::question Q4. How do you get into the server without port 22?
**Answer:** With the Session Manager, whose agent opens the connection from the inside.
:::

:::question Q5. What happens to the page if S3 has a short problem?
**Answer:** Nothing. The last version lies on the disk; only updates have to wait.
:::

:::exercise What is still a single point of failure?
Name everything whose failure takes the page offline.

**Solution**

The one instance, its zone, Nginx, a full disk, the expired certificate, the DNS provider, the domain (not renewed!), and you, if only you know how it works. Volume 2 removes the first two with a load balancer and auto scaling.
:::

:::exercise Turn it into a template
Where would you keep all these commands so that a colleague can build the same thing tomorrow?

**Solution**

In Git, as infrastructure as code: Terraform or CloudFormation instead of single commands, because these tools know what already exists, only change the differences, and can delete everything again with one command (`terraform destroy`). Volume 2, chapter 2.
:::

:::remember
- Content in S3, recipe in Git, server replaceable.
- Role instead of keys, Session Manager instead of port 22.
- Elastic IP + A record + automatic certificate.
- Practise the fire drill.
- Clean up with a list.
:::
