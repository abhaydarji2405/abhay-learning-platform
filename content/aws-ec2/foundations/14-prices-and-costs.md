# Prices and Costs

:::goals
- Know everything that costs money
- Choose between On-Demand, Savings Plans and Spot
- Estimate the bill beforehand
- Find and prevent waste
:::

## The taxi meter

:::eli10 Taxi, season ticket, last-minute
**On-Demand** is a taxi: you get in whenever you want, and the meter runs. A **Savings Plan** is a season ticket: you promise to pay for a year, and each journey is much cheaper. **Spot** is the last-minute offer: very cheap, but if somebody pays the full price, you must get out at the next stop.
:::

| | On-Demand | Savings Plan | Reserved Instance | Spot |
|---|---|---|---|---|
| Discount | – | up to 66 % (*Compute*), up to 72 % (*EC2 Instance*) | up to 72 % | up to 90 % |
| Promise | none | an amount per hour for 1 or 3 years | certain type for 1 or 3 years | none |
| Can be taken away? | no | no | no | **yes, 2 minutes' notice** |
| For | beginning, irregular | everything that always runs | special cases, databases (RDS) | calculations, tests, workers |

*Compute Savings Plans* apply to any type, any Region, and also to Fargate and Lambda. *EC2 Instance Savings Plans* are cheaper but bound to a family in a Region. Three years and payment in advance give the highest discount.

Advice: run for one or two months, look at what is permanently needed, and cover about 70 % of that with a one-year Compute Savings Plan.

## What costs money?

Example prices for Virginia, end of 2026. Other Regions differ.

| What | About | Easily overlooked |
|---|---|---|
| Instance `t3.micro` | $0.0104/hour ≈ $7.60/month | |
| Instance `m7g.large` | $0.0816/hour ≈ $60/month | |
| EBS gp3 | $0.08/GB-month | also when stopped |
| Snapshots | $0.05/GB-month | pile up |
| Public IPv4 | $0.005/hour ≈ $3.65/month | each one |
| Data **out** to the internet | $0.09/GB, first 100 GB per month free | videos! |
| Data **in** | free | |
| Between zones | $0.01/GB in each direction | database in another zone |
| NAT gateway | $0.045/hour ≈ $33/month + $0.045/GB | the most frequent surprise |
| Load balancer (ALB) | $0.0225/hour ≈ $16/month + usage | |
| CloudWatch logs | $0.50/GB written | debug logs |

Linux is billed per **second**, at least 60 seconds.

```js
const HOURS = 730;
function bill({ servers = 0, perHour = 0, discount = 0, gb = 0, snapshotsGb = 0, ipv4 = 0, outGb = 0, nat = 0, natGb = 0, alb = 0 }) {
  const parts = {
    servers: servers * perHour * HOURS * (1 - discount), disks: gb * 0.08, snapshots: snapshotsGb * 0.05, addresses: ipv4 * 0.005 * HOURS,
    traffic: Math.max(0, outGb - 100) * 0.09, nat: nat * 0.045 * HOURS + natGb * 0.045, alb: alb * 0.0225 * HOURS,
  };
  const used = Object.entries(parts).filter(([, v]) => v > 0).map(([k, v]) => `${k} ${v.toFixed(0)}`);
  return `$${Object.values(parts).reduce((a, b) => a + b).toFixed(0)}  (${used.join(", ")})`;
}
console.log("small website:   ", bill({ servers: 1, perHour: 0.0104, gb: 8, ipv4: 1, outGb: 20 }));
console.log("API with 2 zones:", bill({ servers: 2, perHour: 0.0816, gb: 60, snapshotsGb: 50, ipv4: 4, outGb: 300, nat: 2, natGb: 100, alb: 1 }));
console.log("the same, better:", bill({ servers: 2, perHour: 0.0816, discount: 0.27, gb: 60, snapshotsGb: 50, ipv4: 2, outGb: 300, alb: 1 }));
```

```text
small website:    $12  (servers 8, disks 1, addresses 4)
API with 2 zones: $246  (servers 119, disks 5, snapshots 3, addresses 15, traffic 18, nat 70, alb 16)
the same, better: $136  (servers 87, disks 5, snapshots 3, addresses 7, traffic 18, alb 16)
```

The last line replaces the NAT gateways with free endpoints and covers the servers with a Savings Plan (example discount). For real offers, use the **AWS Pricing Calculator** (calculator.aws).

## Finding out where the money goes

1. **Cost Explorer**: group by *Service*, then by *Usage type*, then by the tag `Project`. Strange names: `EUC1-BoxUsage:t3.micro` = running instance in Frankfurt, `EBS:VolumeUsage.gp3` = disk, `NatGateway-Bytes` = traffic through the NAT.
2. **Budgets** with e-mail (chapter 2).
3. **Cost Anomaly Detection**: free, reports unusual jumps.
4. **Compute Optimizer** and **Cost Optimization Hub**: suggestions for types that are too large.

Tags must be activated under *Cost allocation tags* before they appear in the evaluations.

## Saving: from easy to hard

| Measure | Effort | Typical |
|---|---|---|
| delete what nobody uses | 1 hour | 10–30 % |
| switch off test servers at night and on weekends | 1 hour | 70 % of them |
| gp2 → gp3 | minutes | 20 % of the disks |
| smaller type after measuring | hours | up to 50 % |
| Graviton (`g`) | days: test ARM | 10–20 % |
| Savings Plan | minutes, but a promise | 25–66 % |
| Spot for workers and tests | days | up to 90 % |
| traffic: compress, CDN | days | depends |

### The search for forgotten things

```bash
# disks that are attached to nothing
aws ec2 describe-volumes --filters Name=status,Values=available \
  --query "Volumes[].[VolumeId,Size,CreateTime]" --output table

# addresses without a use
aws ec2 describe-addresses --query "Addresses[?AssociationId==null].PublicIp"

# stopped instances
aws ec2 describe-instances --filters Name=instance-state-name,Values=stopped \
  --query "Reservations[].Instances[].[InstanceId,StateTransitionReason]" --output table

# old snapshots of your own
aws ec2 describe-snapshots --owner-ids self --query "Snapshots[?StartTime<'2026-06-01'].[SnapshotId,VolumeSize]" --output table
```

And that for **every** Region: `for r in $(aws ec2 describe-regions --query "Regions[].RegionName" --output text); do echo "== $r"; aws ec2 describe-instances --region "$r" --query "Reservations[].Instances[].InstanceId" --output text; done`

:::warning If the bill explodes
Hundreds of large instances in Regions you have never used: somebody has your keys. Deactivate the access keys, change passwords, check IAM users, stop the instances, and open a case with AWS Support **immediately**. In such cases, AWS is often accommodating, especially the first time.
:::

## Practice

:::question Q1. Which costs remain if you stop an instance?
**Answer:** Disks, snapshots and public Elastic IPs.
:::

:::question Q2. For what is Spot good, and for what not?
**Answer:** For work that may be interrupted: tests, calculations, workers. Not for a single database or a server that must not disappear.
:::

:::question Q3. What is a Savings Plan?
**Answer:** The promise to pay a fixed amount per hour for one or three years, for a considerable discount.
:::

:::question Q4. Which direction of traffic is free?
**Answer:** Into AWS. Outwards costs after the first 100 GB per month.
:::

:::question Q5. Why can a private subnet become expensive?
**Answer:** Because of the NAT gateway: a fixed price per hour, plus a price for each gigabyte.
:::

:::exercise Estimate
Two `t4g.small` ($0.0168) with 20 GB each and an ALB with 2 public addresses, 50 GB traffic. How much per month?

**Solution**

```js
const h = 730;
const total = 2 * 0.0168 * h + 40 * 0.08 + 0.0225 * h + 2 * 0.005 * h;
console.log("$" + total.toFixed(2), "plus the usage of the load balancer");
```

```text
$51.45 plus the usage of the load balancer
```

Traffic is under 100 GB and therefore free. Interesting: the load balancer costs nearly as much as both servers.
:::

:::exercise Save
A start-up: 6 × `m7g.xlarge` On-Demand at 12 % CPU day and night, three of them for tests; 2 TB of gp2; 40 unattached disks. What first?

**Solution**

1. Delete the 40 disks (snapshot first if unsure). 2. Test servers only during office hours: −70 %. 3. At 12 % CPU: two sizes smaller (`m7g.medium` or T4g), after looking at memory. 4. gp2 → gp3. 5. Only **then** a Savings Plan for what remains. Whoever starts with the Savings Plan ties themselves to the waste.
:::

:::remember
- Instance per second; disks, addresses, NAT and load balancer all the time.
- On-Demand to begin with, Savings Plan for what is permanent, Spot for what is interruptible.
- Outgoing traffic and NAT are the surprises.
- First delete, then make smaller, then promise.
- Budget and tags from the first day.
:::
