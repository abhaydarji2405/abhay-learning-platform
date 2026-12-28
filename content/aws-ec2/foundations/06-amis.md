# Images: AMIs

:::goals
- Know what an AMI contains
- Choose a safe image
- Create your own image
- Share, copy and clean up images
:::

## The template

:::eli10 The baking tin
With one baking tin, you make a hundred identical cakes. An **AMI** (*Amazon Machine Image*) is such a tin for computers. You start it, and out comes a computer with exactly this content. The cakes have nothing to do with each other afterwards: if you eat one, the others remain.
:::

An AMI contains:

- one or more **snapshots**: the content of the disks (system, programs, files),
- **who** may use it,
- which disks are attached at the start,
- the architecture (`x86_64` or `arm64`) and other properties.

```mermaid
flowchart LR
  A["AMI"] --> I1["Instance 1"]
  A --> I2["Instance 2"]
  A --> I3["Instance 3"]
  I1 -- "create image" --> B["Your own AMI, version 2"]
  B --> J1["New instances with everything installed"]
```

An AMI belongs to **one** Region and has a different ID in each.

## Where images come from

| Source | Trust | Costs |
|---|---|---|
| Quick Start: Amazon Linux, Ubuntu, Debian, Windows, Red Hat, SUSE | high, by the makers | some with a licence (Windows, Red Hat) |
| Your own | as good as you make it | storage of the snapshots |
| Marketplace: companies with finished products | check the seller | often per hour |
| Community: by anybody | **careful!** | – |

:::warning Community images
Anybody can publish an image called "Ubuntu fast 26.04". It could contain a back door. Always check the *owner*. Ubuntu is published by the account `099720109477` (Canonical), Amazon Linux by `amazon`.
:::

### Which Linux?

| | Amazon Linux 2023 | Ubuntu LTS |
|---|---|---|
| Made by | AWS | Canonical |
| Packages | `dnf install` | `apt install` |
| User | `ec2-user` | `ubuntu` |
| AWS tools | CLI and Session Manager agent are included | the agent is included, the CLI must be installed |
| Advantage | fits EC2, starts quickly | many instructions on the internet |
| Support | until June 2029 | 5 years, longer with Ubuntu Pro |

Amazon Linux **2** (without the 023) has been out of support since 30 June 2026. If you still meet it, plan the move.

### Finding the newest one

```bash
# Amazon Linux 2023 for ARM
aws ssm get-parameter --name /aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64 \
  --query Parameter.Value --output text

# Ubuntu 26.04 LTS
aws ssm get-parameter --name /aws/service/canonical/ubuntu/server/26.04/stable/current/amd64/hvm/ebs-gp3/ami-id \
  --query Parameter.Value --output text
```

In `run-instances` or launch templates, you write directly `resolve:ssm:/aws/service/…`.

## Creating your own image

Why? Installing 20 packages takes minutes at each start, and tomorrow a package could be different or missing. With a **golden image**, everything is already inside: start in one minute, and always the same.

```bash
IMAGE=$(aws ec2 create-image --instance-id "$ID" --name "shop-2026-12-28" \
  --description "Nginx + Node 26" --query ImageId --output text)
aws ec2 wait image-available --image-ids "$IMAGE"
```

By default, the instance is restarted so that everything on the disk is complete. `--no-reboot` avoids that, but then files that are just being written may be broken.

Before you create it, remove what does **not** belong inside:

```bash
sudo rm -f /etc/ssh/ssh_host_*  /home/*/.ssh/authorized_keys  /root/.ssh/authorized_keys
sudo rm -rf /var/log/* /tmp/* ~/.aws ~/.bash_history
sudo cloud-init clean --logs --machine-id
```

Otherwise all your servers would have the same secret host keys, and passwords would travel along. After removing `authorized_keys`, you no longer get in with your key; so do this as the very last step.

### Better: automatically

Clicking images by hand is quickly forgotten. Two tools build them according to a recipe:

- **EC2 Image Builder**: an AWS service, builds regularly, tests and distributes.
- **Packer** by HashiCorp: a text file in Git.

```mermaid
flowchart LR
  R["Recipe in Git"] --> B["Build instance starts"] --> S["Installs, updates, tests"] --> A["AMI with date"] --> D["Instances are replaced"]
  T["Every week"] --> R
```

### Bake or cook at the start?

| | Everything in the image | Everything in user data |
|---|---|---|
| Start time | seconds to 1 minute | several minutes |
| Changes | build a new image | change the script |
| Dependent on foreign servers | no | yes, at each start |

A good middle way: system, language and agents in the image; the current version of your app and the settings at the start.

## Copying and sharing

```bash
aws ec2 copy-image --source-region eu-central-1 --source-image-id "$IMAGE" --region us-east-1 --name shop-2026-12-28
aws ec2 modify-image-attribute --image-id "$IMAGE" --launch-permission "Add=[{UserId=210987654321}]"
```

Encrypted images can only be shared if the key is shared as well, and never with the standard key `aws/ebs`.

## Cleaning up

An image consists of two things: the entry and its snapshots. The snapshots cost.

```bash
aws ec2 deregister-image --image-id "$IMAGE" --delete-associated-snapshots
```

Without the option, the snapshots stay behind and cost further. Running instances are not affected by the deletion of an image. With *Recycle Bin* rules, you can get accidentally deleted images back for some days. **Data Lifecycle Manager** creates and deletes images automatically.

## Practice

:::question Q1. What is an AMI?
**Answer:** A template from which instances are started: the content of the disks plus some properties.
:::

:::question Q2. You change a file on an instance. Does the AMI change?
**Answer:** No. Instance and image are independent after the start. You would have to create a new image.
:::

:::question Q3. Why does an AMI ID from Frankfurt not work in Virginia?
**Answer:** AMIs belong to a Region. Copy it, then it has a new ID there.
:::

:::question Q4. What is a golden image?
**Answer:** A prepared image of your own with everything installed, from which all servers start identically and quickly.
:::

:::question Q5. What is left if you only deregister an image?
**Answer:** Its snapshots, and they continue to cost money.
:::

:::exercise Image or script?
An auto scaling group needs new servers within one minute if many visitors come. The installation takes 6 minutes at the moment. What do you suggest?

**Solution**

An own image with system, Node.js, Nginx and the app's packages. At the start, user data only fetches the current version of the app and the settings. Build the image weekly, so that security updates are inside.
:::

:::exercise Check an image
A forum recommends `ami-0fancy` "with everything preinstalled". How do you check it?

**Solution**

`aws ec2 describe-images --image-ids ami-0fancy --query 'Images[0].[OwnerId,ImageOwnerAlias,Name,CreationDate]'`. If the owner is an unknown number and not `amazon`, `aws-marketplace` or the known account of the maker: do not use it. Installing it yourself takes ten minutes.
:::

:::remember
- AMI = tin, instance = cake.
- Only images from known owners.
- Golden images: quick and always the same start.
- Remove keys and logs before creating one.
- When deleting, delete the snapshots too.
:::
