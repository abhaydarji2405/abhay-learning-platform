# Project: Three Tiers in Two Zones

:::goals
- Build a complete, highly available system
- Describe everything as code
- Test failures on purpose
- Finish the course with a checklist
:::

:::eli10 The finished town
In the first volume, you built a single stall. Now you are building a small town: a market square where everybody may enter, a district with workshops for which you need a badge, and a treasury to which only the workshops have a key. And everything exists twice, on both sides of the river.
:::

## The plan

```mermaid
flowchart TB
  U["Users"] --> R["Route 53: api.shop.example"] --> L["ALB, ACM certificate, WAF"]
  subgraph V["VPC 10.0.0.0/16"]
    subgraph ZA["Zone a"]
      PA["public 10.0.0.0/24"]
      AA["app 10.0.10.0/24: EC2"]
      DA[("db 10.0.20.0/24: RDS primary")]
    end
    subgraph ZB["Zone b"]
      PB["public 10.0.1.0/24"]
      AB["app 10.0.11.0/24: EC2"]
      DB[("db 10.0.21.0/24: RDS standby")]
    end
  end
  L --> AA
  L --> AB
  AA --> DA
  AB --> DA
  DA -. "copies" .-> DB
  AA -. "endpoints" .-> S["S3, ECR, Secrets Manager, CloudWatch, SSM"]
```

| Requirement | Solution |
|---|---|
| a server may fail | Auto Scaling group, min 2, health check ELB |
| a zone may fail | everything in two zones, RDS Multi-AZ |
| nobody gets to the servers | private subnets, groups refer to each other, Session Manager |
| no secrets in the code | role, Secrets Manager |
| updates without interruption | instance refresh with going back |
| at most 5 minutes of data lost | RDS point-in-time recovery |

## The code

Terraform, in four files. The network (`network.tf`) with the well-known module:

```text noout
module "vpc" {
  source           = "terraform-aws-modules/vpc/aws"
  version          = "~> 6.0"
  name             = "shop"
  cidr             = "10.0.0.0/16"
  azs              = ["eu-central-1a", "eu-central-1b"]
  public_subnets   = ["10.0.0.0/24", "10.0.1.0/24"]
  private_subnets  = ["10.0.10.0/24", "10.0.11.0/24"]
  database_subnets = ["10.0.20.0/24", "10.0.21.0/24"]
  enable_nat_gateway = true
  single_nat_gateway = true          # learning: one. Production: one per zone
}
```

Firewall (`security.tf`):

```text noout
resource "aws_security_group" "lb" {
  name_prefix = "lb-"
  vpc_id      = module.vpc.vpc_id
}
resource "aws_security_group" "app" {
  name_prefix = "app-"
  vpc_id      = module.vpc.vpc_id
}
resource "aws_security_group" "db" {
  name_prefix = "db-"
  vpc_id      = module.vpc.vpc_id
}

resource "aws_vpc_security_group_ingress_rule" "world_to_lb" {
  for_each          = toset(["80", "443"])
  security_group_id = aws_security_group.lb.id
  ip_protocol       = "tcp"
  from_port         = each.value
  to_port           = each.value
  cidr_ipv4         = "0.0.0.0/0"
}
resource "aws_vpc_security_group_ingress_rule" "lb_to_app" {
  security_group_id            = aws_security_group.app.id
  referenced_security_group_id = aws_security_group.lb.id
  ip_protocol                  = "tcp"
  from_port                    = 8000
  to_port                      = 8000
}
resource "aws_vpc_security_group_ingress_rule" "app_to_db" {
  security_group_id            = aws_security_group.db.id
  referenced_security_group_id = aws_security_group.app.id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}
resource "aws_vpc_security_group_egress_rule" "out" {
  for_each          = { lb = aws_security_group.lb.id, app = aws_security_group.app.id }
  security_group_id = each.value
  ip_protocol       = "-1"
  cidr_ipv4         = "0.0.0.0/0"
}
```

Database (`database.tf`):

```text noout
resource "aws_db_instance" "shop" {
  identifier                  = "shop"
  engine                      = "postgres"
  engine_version              = "18"
  instance_class              = "db.t4g.small"
  allocated_storage           = 20
  max_allocated_storage       = 100
  storage_type                = "gp3"
  storage_encrypted           = true
  multi_az                    = true
  db_name                     = "shop"
  username                    = "admin1"
  manage_master_user_password = true
  db_subnet_group_name        = module.vpc.database_subnet_group_name
  vpc_security_group_ids      = [aws_security_group.db.id]
  backup_retention_period     = 14
  deletion_protection         = true
  final_snapshot_identifier   = "shop-final"
}
```

Servers and load balancer (`app.tf`):

```text noout
resource "aws_launch_template" "app" {
  name_prefix            = "shop-"
  image_id               = data.aws_ssm_parameter.al2023.value
  instance_type          = "t4g.small"
  update_default_version = true
  vpc_security_group_ids = [aws_security_group.app.id]
  iam_instance_profile { name = aws_iam_instance_profile.app.name }
  metadata_options { http_tokens = "required" }
  user_data = base64encode(templatefile("setup.sh.tftpl", { image = var.image, region = "eu-central-1" }))
  block_device_mappings {
    device_name = "/dev/xvda"
    ebs {
      volume_size = 20
      volume_type = "gp3"
      encrypted   = true
    }
  }
}

resource "aws_autoscaling_group" "app" {
  name_prefix               = "shop-"
  min_size                  = 2
  max_size                  = 6
  vpc_zone_identifier       = module.vpc.private_subnets
  target_group_arns         = [aws_lb_target_group.app.arn]
  health_check_type         = "ELB"
  health_check_grace_period = 180
  launch_template {
    id      = aws_launch_template.app.id
    version = aws_launch_template.app.latest_version
  }
  instance_refresh {
    strategy = "Rolling"
    preferences {
      min_healthy_percentage = 100
      max_healthy_percentage = 150
      auto_rollback          = true
    }
  }
}

resource "aws_autoscaling_policy" "requests" {
  name                   = "requests-per-server"
  autoscaling_group_name = aws_autoscaling_group.app.name
  policy_type            = "TargetTrackingScaling"
  target_tracking_configuration {
    target_value = 1000          # requests per server and minute
    predefined_metric_specification {
      predefined_metric_type = "ALBRequestCountPerTarget"
      resource_label         = "${aws_lb.shop.arn_suffix}/${aws_lb_target_group.app.arn_suffix}"
    }
  }
}

resource "aws_lb" "shop" {
  name            = "shop"
  subnets         = module.vpc.public_subnets
  security_groups = [aws_security_group.lb.id]
}

resource "aws_lb_target_group" "app" {
  name                 = "shop-app"
  port                 = 8000
  protocol             = "HTTP"
  vpc_id               = module.vpc.vpc_id
  deregistration_delay = 30
  health_check {
    path                = "/health/ready"
    interval            = 10
    healthy_threshold   = 2
    unhealthy_threshold = 2
  }
}
```

In addition: the role (chapter 1), the listeners with certificate (chapter 3), the Route 53 alias (chapter 7) and the start script from chapter 5 or 6, depending on whether your API is written in Python or Node.js. For the infrastructure, that makes no difference.

A new version is then only `terraform apply -var image=…:abc123`: a new launch template version, and the group replaces the servers step by step.

## Does it survive?

Do not believe it, test it. During every test, a loop runs on your laptop:

```bash
while true; do curl -s -o /dev/null -m 3 -w '%{http_code} ' https://api.shop.example/health/ready; sleep 1; done
```

| Test | Expected |
|---|---|
| terminate an instance | hardly an error, a new one after 2–4 minutes |
| `systemctl stop shop` on one server | after ~20 s no more requests, later replaced |
| `aws rds reboot-db-instance --db-instance-identifier shop --force-failover` | 1–2 minutes of errors, then by itself again |
| load with `k6` or `autocannon` | more servers after a few minutes, later fewer |
| deliver a version that does not start | the refresh goes back, users notice nothing |

How available is it, calculated?

```js
const minutes = (a) => Math.round((1 - a) * 365 * 24 * 60);
const show = (name, a) => console.log(name.padEnd(38), (a * 100).toFixed(3) + " %", String(minutes(a)).padStart(6), "minutes down per year");
const row = (...parts) => parts.reduce((a, b) => a * b, 1);                    // all must work
const either = (...parts) => 1 - parts.reduce((a, b) => a * (1 - b), 1);        // one is enough

show("one server, one database", row(0.995, 0.995));
show("two servers, one database", row(0.9999, either(0.995, 0.995), 0.995));
show("two servers, database with standby", row(0.9999, either(0.995, 0.995), 0.9995));
```

```text
one server, one database               99.002 %   5243 minutes down per year
two servers, one database              99.488 %   2693 minutes down per year
two servers, database with standby     99.938 %    328 minutes down per year
```

The values are assumptions, but the result is typical: two servers alone bring little if the only database remains the weakest point.

## What it costs

About per month: 2 × `t4g.small` $25, ALB $16, NAT gateway $33, public addresses $11, RDS `db.t4g.small` Multi-AZ $50, disks and logs $10 → **about $145**. The NAT gateway can be replaced by endpoints, and a Savings Plan lowers the servers.

:::warning Clean up
Switch off `deletion_protection`, then `terraform destroy`. Afterwards look for leftover snapshots, log groups and the state bucket.
:::

## The final checklist

- [ ] everything in Git, nothing clicked
- [ ] two zones for every layer
- [ ] only the load balancer is public
- [ ] roles instead of keys, IMDSv2, encryption
- [ ] health checks, grace period, polite shutdown fit together
- [ ] alarms: 5xx, response time, unhealthy servers, disk, database
- [ ] restore practised, time noted
- [ ] budget, tags, no forgotten resources
- [ ] a runbook that somebody else has tried out

## What you can do now

You started with "What is a server?". Now you can explain and build networks, disks, images, roles, load balancers, scaling, monitoring and recovery. The next steps: AWS certification *Solutions Architect – Associate* (this course covers a large part of the EC2 topics), containers with ECS, and above all: run something of your own and look after it for a few months.

## Practice

:::question Q1. Which failures does this system survive without human help?
**Answer:** The failure of a program, a server, a whole zone and the primary database, each with at most a short interruption.
:::

:::question Q2. Which failure does it not survive?
**Answer:** The failure of the whole Region, a wrong `DELETE` (only with a restore), and a bug in all servers at the same time.
:::

:::question Q3. Why is a second server alone not enough?
**Answer:** The single database remains the weakest link. A chain is only as strong as its weakest link.
:::

:::question Q4. Why does the app group name no addresses in the rule for the database?
**Answer:** The servers change all the time. The rule names the group, and so every new server is allowed automatically.
:::

:::question Q5. How do you deliver a new version?
**Answer:** With a new launch template version. The instance refresh starts new servers, waits until they are healthy, and removes the old ones.
:::

:::exercise Make it cheaper for testing
The test environment should cost under $40 a month. What do you change?

**Solution**

RDS without Multi-AZ, `db.t4g.micro`; one server (min 1), switched off at night and on weekends with a schedule; no NAT gateway: servers in public subnets with strict security groups; share the load balancer with another test environment. Use the same Terraform code with other variables, so that both environments remain similar.
:::

:::exercise Add a worker
Orders should trigger mails that are sent in the background. Extend the plan.

**Solution**

SQS queue with a dead letter queue; a second Auto Scaling group with the same image but another command, without a load balancer, scaled by "messages per worker", with Spot; own role: may receive and delete messages and read the mail secret; the API role may only send messages; alarm on the age of the oldest message. In code: a second launch template and a second group, about 40 lines.
:::

:::remember
- Three layers, two zones, one entrance.
- Everything as code, replaceable at any time.
- Test failures instead of hoping.
- The weakest link decides.
- Afterwards: clean up, or keep an eye on the costs.
:::
