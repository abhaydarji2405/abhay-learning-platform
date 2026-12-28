# Your First Instance

:::goals
- Start a server and open a website on it
- Understand every field of the form
- Do the same with one command
- Delete everything again
:::

## What we will build

:::eli10 A stall in ten minutes
Today you open a stall: you choose a place (Region), a ready-made stall (image), its size (type), a lock (firewall), and a note for the assistant about what to do in the morning (user data). Ten minutes later the first customer comes.
:::

```mermaid
flowchart LR
  B["Your browser"] -- "http, port 80" --> S["Security group: port 80 open"]
  S --> I["t3.micro with Amazon Linux"]
  I --> N["Nginx shows your page"]
```

## In the console, step by step

Open **EC2** → check the Region at the top right → **Launch instance**.

| Field | Choose | Meaning |
|---|---|---|
| Name | `my-first-server` | only a tag |
| Image (AMI) | Amazon Linux 2023 | the operating system, already installed |
| Instance type | `t3.micro` | 2 virtual CPUs, 1 GiB memory |
| Key pair | *Proceed without a key pair* | we enter through the browser; keys come in chapter 7 |
| Network | default VPC, *Auto-assign public IP: Enable* | reachable from outside |
| Firewall | *Create security group*, tick **Allow HTTP traffic from the internet** and **Allow SSH traffic from: My IP** | who may enter? |
| Storage | 8 GiB gp3 | the disk |
| Advanced → Metadata version | V2 only | safer, chapter 13 |
| Advanced → User data | the text below | runs once at the first start |

```bash
#!/bin/bash
dnf install -y nginx
echo "<h1>Hello from $(hostname)</h1>" > /usr/share/nginx/html/index.html
systemctl enable --now nginx
```

Click **Launch instance**. After about a minute, the state is *Running*, and after two or three, *Status check: 3/3 checks passed*.

Copy the **Public IPv4 address** and open `http://` followed by this address in the browser. Your page appears.

:::warning http, not https
The button *open address* in the console uses `https://`. We do not have a certificate yet, so that fails. Type `http://` yourself.
:::

## Entering

Select the instance → **Connect** → *EC2 Instance Connect* → **Connect**. A terminal opens in the browser:

```bash
whoami                         # ec2-user
cat /etc/os-release | head -2
free -h                        # memory
df -h /                        # disk
nproc                          # number of CPUs
systemctl status nginx
sudo tail /var/log/cloud-init-output.log      # what did the user data do?
```

You are now inside a computer that is perhaps thousands of kilometres away.

:::note If the browser connection is refused
Instance Connect in the browser comes from addresses of AWS, not from yours. Allow SSH in the security group for the prefix list `com.amazonaws.<region>.ec2-instance-connect` in addition, or use the Session Manager (chapter 7).
:::

## The same with commands

Clicking is good for learning. But could you repeat it exactly in three months? A command is a recipe:

```bash
VPC=$(aws ec2 describe-vpcs --filters Name=is-default,Values=true --query 'Vpcs[0].VpcId' --output text)

SG=$(aws ec2 create-security-group --group-name first-web --description "web server" \
  --vpc-id "$VPC" --query GroupId --output text)
aws ec2 authorize-security-group-ingress --group-id "$SG" --protocol tcp --port 80 --cidr 0.0.0.0/0

ID=$(aws ec2 run-instances \
  --image-id resolve:ssm:/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64 \
  --instance-type t3.micro \
  --security-group-ids "$SG" \
  --metadata-options HttpTokens=required \
  --user-data file://setup.sh \
  --tag-specifications 'ResourceType=instance,Tags=[{Key=Name,Value=my-first-server}]' \
  --query 'Instances[0].InstanceId' --output text)

aws ec2 wait instance-status-ok --instance-ids "$ID"
aws ec2 describe-instances --instance-ids "$ID" --query 'Reservations[0].Instances[0].PublicIpAddress' --output text
```

`resolve:ssm:…` always finds the newest image. IDs such as `ami-0abc…` are different in each Region and become old.

## If the page does not appear

Go from the outside to the inside:

```mermaid
flowchart TD
  A["Page does not load"] --> B{"http:// and the right address?"}
  B -- yes --> C{"State running, checks 3/3?"}
  C -- yes --> D{"Security group: port 80 from 0.0.0.0/0?"}
  D -- yes --> E{"Inside: curl localhost works?"}
  E -- no --> F["Look at cloud-init-output.log and systemctl status nginx"]
  E -- yes --> G["Public IP present? Subnet with a way to the internet?"]
```

| Browser says | Usually |
|---|---|
| waits for ever (*timeout*) | firewall, no public address |
| *connection refused* at once | firewall open, but no program is listening |
| an error page from Nginx | everything works except the content |

## Cleaning up

An instance costs money as long as it runs. So after each exercise:

1. EC2 → *Instances* → select → *Instance state* → **Terminate (delete) instance**.
2. *Volumes*: is a disk left over? Delete it.
3. *Elastic IPs*: is one left over? Release it.
4. *Security Groups*: delete `first-web` (free, but tidy).

```bash
aws ec2 terminate-instances --instance-ids "$ID"
aws ec2 wait instance-terminated --instance-ids "$ID"
aws ec2 delete-security-group --group-id "$SG"
```

## Practice

:::question Q1. What does the image (AMI) decide?
**Answer:** The operating system and what is already installed.
:::

:::question Q2. When does the user data script run?
**Answer:** Once at the first start of the instance, as root.
:::

:::question Q3. The browser waits for ever. What do you suspect first?
**Answer:** The security group. It silently drops packets, so there is no answer at all.
:::

:::question Q4. Why not write a fixed AMI ID into scripts?
**Answer:** It is only valid in one Region and points to an old image after some time.
:::

:::question Q5. What do you check after deleting?
**Answer:** Leftover disks, Elastic IPs, snapshots and load balancers. They cost money without an instance as well.
:::

:::exercise Change the page
Add the date and the free memory to the page, without starting a new instance.

**Solution**

```bash
echo "<h1>$(hostname)</h1><p>$(date)</p><pre>$(free -h)</pre>" | sudo tee /usr/share/nginx/html/index.html
```

It shows the state at the time of the command. For live values, you need a program, for example one of the APIs from the other courses.
:::

:::exercise Describe it in your own words
Explain to a friend in five sentences what happened between "Launch" and the first page.

**Solution**

AWS looked for a computer with space and reserved 2 CPUs and 1 GiB for me. It created a disk from the image and attached it. The computer started, got a private and a public address, and the firewall was put in front. At the first start, my script installed Nginx and wrote a page. My browser asked this address on port 80, the firewall let it through, and Nginx answered.
:::

:::remember
- Image + type + network + firewall + disk = instance.
- User data runs once at the first start.
- *Timeout* → firewall. *Refused* → no program.
- Commands instead of clicks, so that you can repeat it.
- Always terminate at the end.
:::
