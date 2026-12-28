# Connecting to Instances

:::goals
- Understand SSH keys
- Get in with SSH, Instance Connect and Session Manager
- Reach private servers
- Repair "Permission denied" and "timed out"
:::

## Key and lock

:::eli10 The padlock
You buy a padlock with one key. You can give the open lock to anybody: whoever snaps it shut can lock something for you, but only you can open it. The lock is the **public key**, and it lies on the server. The key is the **private key**, and it never leaves your computer.
:::

**SSH** (*Secure Shell*) opens an encrypted terminal on another computer. Instead of a password, you prove that you have the private key.

```mermaid
sequenceDiagram
  participant Y as Your computer (private key)
  participant S as Server (public key)
  Y->>S: I am ec2-user
  S-->>Y: Then sign this random number
  Y->>S: signature
  S->>S: checks with the public key
  S-->>Y: Welcome
```

The private key is never sent.

## Way 1: SSH with a key pair

```bash
ssh-keygen -t ed25519 -f ~/.ssh/ec2-learn                 # better with a passphrase
aws ec2 import-key-pair --key-name ec2-learn --public-key-material fileb://~/.ssh/ec2-learn.pub
# start the instance with --key-name ec2-learn, then:
ssh -i ~/.ssh/ec2-learn ec2-user@203.0.113.10
```

Or let AWS create the pair: then you download the `.pem` file **once**, and never again.

```bash
chmod 400 my-key.pem          # only you may read it, otherwise SSH refuses
```

The right user name depends on the image:

| Image | User |
|---|---|
| Amazon Linux | `ec2-user` |
| Ubuntu | `ubuntu` |
| Debian | `admin` |
| Red Hat | `ec2-user` or `cloud-user` |
| Windows | `Administrator` (Remote Desktop, port 3389) |

More comfortable with `~/.ssh/config`:

```text noout
Host shop
  HostName 203.0.113.10
  User ec2-user
  IdentityFile ~/.ssh/ec2-learn
```

Then `ssh shop` and `scp file.txt shop:/tmp/` are enough.

## Way 2: EC2 Instance Connect

AWS places a temporary public key on the server for 60 seconds. You need no permanent key, and rights are managed with IAM:

- In the browser: *Connect* → *EC2 Instance Connect*.
- In the terminal: `aws ec2-instance-connect ssh --instance-id "$ID"`.

It works with Amazon Linux and Ubuntu. Port 22 must be open for it.

### Without a public address

An **EC2 Instance Connect Endpoint** is a guarded door into your private network. The servers need no public IP, and the endpoint itself costs nothing:

```bash
aws ec2 create-instance-connect-endpoint --subnet-id subnet-0abc
aws ec2-instance-connect ssh --instance-id "$ID" --connection-type eice
```

One endpoint per VPC is enough.

## Way 3: Session Manager

:::eli10 The caretaker calls you
With SSH, you knock at the door from outside, so there must be a door. With the **Session Manager**, it is the other way round: a caretaker lives inside and calls the headquarters. If you want to talk to him, you go to the headquarters. Your house has no door to the street at all.
:::

A small program on the instance (*SSM Agent*, already present in Amazon Linux 2023 and Ubuntu) opens a connection **outwards** to AWS.

```bash
aws ssm start-session --target "$ID"          # needs the Session Manager plugin on your computer
```

What it needs:

1. the agent is running,
2. the instance has an IAM role with the policy `AmazonSSMManagedInstanceCore` (volume 2, chapter 1),
3. a way out to AWS: internet, or VPC endpoints.

Advantages: **no open port**, no keys, rights by IAM, everything can be logged. Tunnels work as well, for example to a database:

```bash
aws ssm start-session --target "$ID" --document-name AWS-StartPortForwardingSessionToRemoteHost \
  --parameters '{"host":["shop.abc.eu-central-1.rds.amazonaws.com"],"portNumber":["5432"],"localPortNumber":["5433"]}'
```

After that, `psql -h localhost -p 5433` works on your computer.

## Which way?

| | Open port | Keys | Public IP | Log |
|---|---|---|---|---|
| SSH with a key | 22 | yours | yes, or bastion | own |
| Instance Connect | 22 (from AWS) | none | yes | CloudTrail |
| Instance Connect Endpoint | 22 only internally | none | **no** | CloudTrail |
| **Session Manager** | **none** | none | **no** | complete |

Recommendation: Session Manager for real systems, Instance Connect for learning, classic SSH if a tool demands it.

An older solution is the **bastion**: a small server at the edge through which everybody enters, `ssh -J bastion private-server`. Today, you rarely need it.

## When it does not work

| Message | Reason | Solution |
|---|---|---|
| `Connection timed out` | the packet never arrives | security group (port 22 from **your** current IP), public IP, route |
| `Connection refused` | the server is there, but SSH is not running | wait a minute after the start, check the port |
| `Permission denied (publickey)` | wrong user or wrong key | check the table above, `-i` |
| `UNPROTECTED PRIVATE KEY FILE` | others can read the file | `chmod 400` |
| `REMOTE HOST IDENTIFICATION HAS CHANGED` | another computer now has this IP | if expected: `ssh-keygen -R 203.0.113.10` |

`ssh -v …` shows each step.

### Key lost?

1. Session Manager or Instance Connect: enter, and add a new public key to `~/.ssh/authorized_keys`.
2. If neither works: stop the instance, attach the root disk to another instance, add the key there, and go back.

The lost key itself cannot be fetched again.

## Practice

:::question Q1. Which part of the key pair lies on the server?
**Answer:** The public one, in `~/.ssh/authorized_keys`. The private one stays with you.
:::

:::question Q2. What is the user name on Ubuntu?
**Answer:** `ubuntu`. On Amazon Linux it is `ec2-user`.
:::

:::question Q3. Why does Session Manager need no open port?
**Answer:** The agent on the instance itself opens a connection outwards to AWS.
:::

:::question Q4. Yesterday SSH worked, today it says "timed out". You changed nothing. Why?
**Answer:** Your home address (IP) has probably changed, and the security group only allows the old one.
:::

:::question Q5. Why chmod 400?
**Answer:** So that only you can read the file. SSH refuses private keys that others can read.
:::

:::exercise A team of five
Five people need access to 20 servers without public addresses. One person leaves next month. How do you solve it?

**Solution**

Session Manager with IAM Identity Center: each person has their own account in a group that may start sessions. No keys on the servers. When the person leaves, you switch off the account, and all accesses are gone at once. With shared SSH keys, you would have to exchange keys on 20 servers.
:::

:::exercise Which message?
(a) The security group has no rule for port 22. (b) You use `ec2-user` on Ubuntu. (c) The SSH service crashed. What do you see each time?

**Solution**

(a) `Connection timed out`. (b) `Permission denied (publickey)`. (c) `Connection refused`.
:::

:::remember
- Public key on the server, private key with you.
- The user name depends on the image.
- Session Manager: no port, no key, no public IP.
- Timed out = network. Denied = key or name. Refused = service.
:::
