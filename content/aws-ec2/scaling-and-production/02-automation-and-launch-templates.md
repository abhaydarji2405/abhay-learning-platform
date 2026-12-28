# Automation and Launch Templates

:::goals
- Save launch settings in a template with versions
- Describe infrastructure as code
- Create everything with Terraform and delete it again
- Run commands on many servers
:::

## Never by hand twice

:::eli10 The Lego instructions
You have built a great castle. Tomorrow, you should build the same one for your cousin. Without instructions, you would forget half of it. If you write down each step, anybody can build the castle, even ten times, and it always looks the same.
:::

What was clicked by hand is not written down anywhere. Nobody knows why port 8081 is open. That is called a *snowflake server*: each one unique, none repeatable.

## Launch templates

A **launch template** stores everything you have entered so far with `run-instances`: image, type, groups, role, disks, user data, tags.

```bash
aws ec2 create-launch-template --launch-template-name shop-api --launch-template-data '{
  "ImageId": "resolve:ssm:/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64",
  "InstanceType": "t4g.small",
  "IamInstanceProfile": { "Name": "shop-api" },
  "SecurityGroupIds": ["sg-0app"],
  "MetadataOptions": { "HttpTokens": "required", "HttpPutResponseHopLimit": 2 },
  "BlockDeviceMappings": [{ "DeviceName": "/dev/xvda", "Ebs": { "VolumeSize": 20, "VolumeType": "gp3", "Encrypted": true } }],
  "TagSpecifications": [{ "ResourceType": "instance", "Tags": [{ "Key": "Name", "Value": "shop-api" }] }],
  "UserData": "'"$(base64 < setup.sh | tr -d '\n')"'"
}'

aws ec2 run-instances --launch-template LaunchTemplateName=shop-api,Version='$Latest' --subnet-id subnet-0abc
```

- Templates have **versions**. You never change version 3, you create version 4. Going back = using version 3 again.
- `$Latest` is the newest, `$Default` the one you have declared the standard.
- Auto Scaling (chapter 4) needs such a template. The predecessor *launch configuration* gets no new features and is not available to new accounts.

## Infrastructure as code

A text file describes **what** should exist. A tool compares it with reality and does the difference.

| Tool | Language | Notes |
|---|---|---|
| **Terraform** / OpenTofu | HCL | for all clouds, very widespread |
| **CloudFormation** | YAML, JSON | from AWS, nothing to install |
| **AWS CDK** | TypeScript, Python … | real code, becomes CloudFormation |
| **Pulumi** | TypeScript, Python … | for all clouds |

### An example with Terraform

`main.tf`:

```text noout
terraform {
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }
  }
}

provider "aws" {
  region = "eu-central-1"
  default_tags { tags = { Project = "learn", ManagedBy = "terraform" } }
}

variable "my_name" { type = string }

data "aws_ssm_parameter" "al2023" {
  name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64"
}

resource "aws_security_group" "web" {
  name_prefix = "web-"
  description = "HTTP from everywhere"
}

resource "aws_vpc_security_group_ingress_rule" "http" {
  security_group_id = aws_security_group.web.id
  ip_protocol       = "tcp"
  from_port         = 80
  to_port           = 80
  cidr_ipv4         = "0.0.0.0/0"
}

resource "aws_vpc_security_group_egress_rule" "all" {
  security_group_id = aws_security_group.web.id
  ip_protocol       = "-1"
  cidr_ipv4         = "0.0.0.0/0"
}

resource "aws_instance" "web" {
  ami                         = data.aws_ssm_parameter.al2023.value
  instance_type               = "t4g.micro"
  vpc_security_group_ids      = [aws_security_group.web.id]
  user_data                   = file("setup.sh")
  user_data_replace_on_change = true
  metadata_options { http_tokens = "required" }
  root_block_device {
    volume_type = "gp3"
    encrypted   = true
  }
  tags = { Name = "web-${var.my_name}" }
  lifecycle { ignore_changes = [ami] }
}

output "url" { value = "http://${aws_instance.web.public_ip}" }
```

```bash
terraform init                            # fetches the AWS provider
terraform plan  -var my_name=ana          # shows what would happen
terraform apply -var my_name=ana
terraform destroy -var my_name=ana        # everything gone again, nothing forgotten
```

The plan is the most valuable part. Read it before each `yes`:

```text noout
  # aws_instance.web must be replaced
-/+ resource "aws_instance" "web" {
      ~ user_data = "…" -> "…" # forces replacement
Plan: 1 to add, 0 to change, 1 to destroy.
```

`-/+` means: delete and create new. For a web server, that is fine. For a database, it would be a catastrophe.

```mermaid
flowchart LR
  G["Files in Git"] --> P["plan: compare"]
  S[("State: what I created")] --> P
  R["Reality in AWS"] --> P
  P --> D["Differences"] --> A["apply"] --> R
  A --> S
```

Terraform remembers in the **state** what belongs to it. In a team, the state lies in S3 with a lock, not on a laptop. It can contain secrets, so protect it.

:::warning No more clicks
Whoever changes something by hand in the console afterwards creates a difference (*drift*). The next `apply` sets it back. Rule: look in the console, change in Git.
:::

### In a team

Pull request → automatic `plan` as a comment → another person reads it → merge → `apply` in CI, with a role via OIDC instead of keys. Separate accounts for test and production.

## Commands on many servers

With the **Systems Manager**, without SSH:

```bash
aws ssm send-command --document-name AWS-RunShellScript \
  --targets "Key=tag:Name,Values=shop-api" \
  --parameters 'commands=["systemctl is-active nginx","df -h / | tail -1"]' \
  --max-concurrency 25% --max-errors 1
```

- **Patch Manager** installs security updates in a time window.
- **State Manager** makes sure that a setting is always there.
- **Inventory** shows which programs run where.

## Repair or replace?

| | Pets | Cattle |
|---|---|---|
| Name | "zeus", "athena" | `i-0abc…` |
| Ill? | nurse it | replace it |
| Update | by hand on the server | new image, new instances |
| Knowledge | in the head of one person | in Git |

The second column is called **immutable infrastructure**: servers are never changed after the start. That makes everything repeatable.

## Practice

:::question Q1. What is a launch template?
**Answer:** A stored set of all launch settings of an instance, with versions.
:::

:::question Q2. What does terraform plan show?
**Answer:** Which things would be created, changed or deleted, without doing it.
:::

:::question Q3. What does "forces replacement" mean?
**Answer:** The change is not possible on the existing thing. It will be deleted and created again.
:::

:::question Q4. What is drift?
**Answer:** The difference between code and reality, usually caused by changes by hand.
:::

:::question Q5. Where does the state belong in a team?
**Answer:** In a shared, protected place with a lock, for example S3, not in Git and not on a laptop.
:::

:::exercise Read the plan
"Plan: 0 to add, 1 to change, 1 to destroy", affected: `aws_db_instance.shop` will be destroyed. You had only renamed the resource in the file. What do you do?

**Solution**

Stop! Terraform sees a removed and possibly a new resource. Tell it that only the name has changed: `moved { from = aws_db_instance.shop  to = aws_db_instance.main }`. The next plan then shows "0 to destroy". In addition: `lifecycle { prevent_destroy = true }` and `deletion_protection` for databases.
:::

:::exercise Which tool?
(a) Same start settings for ten servers. (b) VPC, load balancer, servers and database for three environments. (c) Today, urgently restart a program on 40 servers. (d) Install a package that should be on all future servers.

**Solution**

(a) launch template (b) Terraform or CDK (c) Systems Manager Run Command (d) image (AMI) or user data in the template, then replace the servers.
:::

:::remember
- What is not written down cannot be repeated.
- Launch template = launch settings with versions.
- Terraform: read the plan, then apply; destroy cleans up.
- Look by hand, change in Git.
- Replace instead of repair.
:::
