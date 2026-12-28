# Auto Scaling

:::goals
- Let the number of servers follow the traffic
- Replace broken servers automatically
- Roll out new versions through the group
- Avoid typical mistakes
:::

## The right number of helpers

:::eli10 The ice cream parlour
On a rainy day, one person behind the counter is enough. When the sun comes out, the boss calls two more. In the evening they go home. And if somebody feels ill, a replacement comes at once. The boss has three numbers in mind: at least one, at most five, right now three.
:::

An **Auto Scaling group** (ASG) looks after a number of equal instances:

- **Minimum**: never fewer.
- **Desired**: this many should be there now.
- **Maximum**: never more. That also protects your bill.

```mermaid
flowchart LR
  LT["Launch template: how does a server look?"] --> G
  subgraph G["Auto Scaling group: min 2, max 10"]
    A["Zone a: 1–5 servers"]
    B["Zone b: 1–5 servers"]
  end
  CW["CloudWatch: CPU, requests"] -- "more or fewer?" --> G
  G -- "registers automatically" --> TG["Target group of the load balancer"]
```

```bash
aws autoscaling create-auto-scaling-group --auto-scaling-group-name shop-api \
  --launch-template LaunchTemplateName=shop-api,Version='$Default' \
  --min-size 2 --max-size 10 --desired-capacity 2 \
  --vpc-zone-identifier "$PRIV_A,$PRIV_B" \
  --target-group-arns "$TG" \
  --health-check-type ELB --health-check-grace-period 90 \
  --default-instance-warmup 60
```

The group itself costs nothing, only the instances.

:::warning health-check-type ELB
By default, the group only asks "Is the computer running?" (type EC2). If your program has crashed but Linux is running, nothing happens. With `ELB`, the health check of the load balancer counts, and sick servers are replaced.
:::

The *grace period* protects new servers while they start. In the console it is 300 seconds, but with commands **0**: then a group can delete its servers again and again before they are ready.

## When more, when fewer?

### Target tracking: like a thermostat

You name a target value, and AWS regulates:

```bash
aws autoscaling put-scaling-policy --auto-scaling-group-name shop-api --policy-name cpu50 \
  --policy-type TargetTrackingScaling --target-tracking-configuration '{
    "PredefinedMetricSpecification": { "PredefinedMetricType": "ASGAverageCPUUtilization" },
    "TargetValue": 50 }'
```

The formula behind it is simple:

```js
const desired = (now, value, target, min, max) => Math.min(max, Math.max(min, Math.ceil(now * value / target)));

let servers = 2;
for (const load of [60, 130, 320, 700, 500, 200, 60]) {          // total load, 100 = one fully used server
  const perServer = Math.min(100, load / servers);
  const next = desired(servers, perServer, 50, 2, 10);
  console.log(`load ${String(load).padStart(3)}: ${String(servers).padStart(2)} servers at ${perServer.toFixed(0).padStart(3)} % → ${next}`);
  servers = next;
}
```

```text
load  60:  2 servers at  30 % → 2
load 130:  2 servers at  65 % → 3
load 320:  3 servers at 100 % → 6
load 700:  6 servers at 100 % → 10
load 500: 10 servers at  50 % → 10
load 200: 10 servers at  20 % → 4
load  60:  4 servers at  15 % → 2
```

At load 320, 7 servers would be right, but it only goes up to 6: a server at 100 % cannot show **how** overloaded it is. A second step is needed. "Requests per server" (`ALBRequestCountPerTarget`) is therefore often the better signal: it can grow beyond 100 %.

| Signal | Good for |
|---|---|
| CPU | programs that calculate |
| Requests per target | web APIs with similar requests |
| Length of the queue per worker | workers |
| Memory | seldom useful: it hardly falls again |

### By the clock and with foresight

- **Scheduled**: Monday to Friday at 7:30, at least 6. Good for known peaks.
- **Predictive**: learns the daily pattern of the last two weeks and starts in advance.
- **Step scaling**: own steps, for special cases.

### Quickly up, slowly down

Going up takes: measuring 1–3 minutes + starting + warming up. With a finished image (AMI), one minute is possible; with installing at the start, seven. For even faster starts, there is the **warm pool**: prepared, stopped servers.

## The life of a server in the group

```mermaid
stateDiagram-v2
  [*] --> Pending
  Pending --> PendingWait: lifecycle hook
  PendingWait --> InService: ready
  Pending --> InService
  InService --> Terminating: fewer, or unhealthy
  Terminating --> TerminatingWait: hook, save logs
  TerminatingWait --> Terminated
  Terminating --> Terminated
  Terminated --> [*]
```

**Lifecycle hooks** stop the process so that you can do something, such as finishing jobs before the end.

Servers disappear at any time. So:

- no data on the disk (sessions, uploads → Redis, S3),
- logs immediately to CloudWatch,
- polite shutdown with SIGTERM,
- no scheduled task on "server 1", because there is no server 1.

## New versions: instance refresh

```bash
aws ec2 create-launch-template-version --launch-template-name shop-api --source-version 4 \
  --launch-template-data '{"ImageId":"ami-0new"}'
aws ec2 modify-launch-template --launch-template-name shop-api --default-version 5

aws autoscaling start-instance-refresh --auto-scaling-group-name shop-api --preferences '{
  "MinHealthyPercentage": 100, "MaxHealthyPercentage": 150, "InstanceWarmup": 60,
  "CheckpointPercentages": [20, 100], "CheckpointDelay": 300, "AutoRollback": true }' \
  --desired-configuration '{"LaunchTemplate":{"LaunchTemplateName":"shop-api","Version":"5"}}'
```

It first creates new servers (up to 150 %), waits until they are healthy, and then removes old ones. After 20 % it pauses for five minutes: time to look at the errors. If something goes wrong, `AutoRollback` returns to the old version.

## Mixing types and prices

A group can use several types, and Spot in addition:

```json
{
  "LaunchTemplate": {
    "LaunchTemplateSpecification": { "LaunchTemplateName": "shop-api", "Version": "$Default" },
    "Overrides": [{ "InstanceType": "m7g.large" }, { "InstanceType": "m8g.large" }, { "InstanceType": "c7g.large" }]
  },
  "InstancesDistribution": {
    "OnDemandBaseCapacity": 2, "OnDemandPercentageAboveBaseCapacity": 25,
    "SpotAllocationStrategy": "price-capacity-optimized"
  }
}
```

Two safe servers always, and above that three quarters cheap Spot.

## Frequent mistakes

| Sign | Cause |
|---|---|
| servers come and go in a circle | grace period too short, or the app never gets healthy: look at *Activity* |
| "Terminated" by hand, and it comes back | that is exactly its job: change *desired* |
| grows but it does not get faster | the bottleneck is the database |
| too many database connections | servers × processes × pool: calculate with the **maximum** |
| shrinks in the middle of a job | *instance scale-in protection* or lifecycle hook |
| no new servers | limit (*Service Quotas*) or no capacity: allow more types |

The tab **Activity** of the group tells the reason for every start and every end.

## Even a single server

A group with min = max = 1 is a cheap insurance: if the instance or its zone fails, a new one starts by itself in another zone. Conditions: image and user data set up everything, and the data lies elsewhere.

## Practice

:::question Q1. What do min, max and desired mean?
**Answer:** Never fewer than min, never more than max; desired is the currently wanted number, which the policies change.
:::

:::question Q2. Why health check type ELB?
**Answer:** So that servers are also replaced when only the program has crashed and the computer itself is still running.
:::

:::question Q3. Why should servers in a group store nothing locally?
**Answer:** They can be deleted at any time. Everything local is then lost.
:::

:::question Q4. What is target tracking?
**Answer:** You give a target value, such as 50 % CPU, and AWS changes the number of servers so that it is reached.
:::

:::question Q5. You terminate an instance, and a new one appears. Why?
**Answer:** The group keeps the desired number. Lower *desired* or delete the group.
:::

:::exercise Choose numbers
Normally 3 servers are enough, at peaks 9. If a zone fails (of three), it should still go on well. The database allows 200 connections, each server uses up to 20. Min, max?

**Solution**

Min: with 3 zones and one failing, 3 must remain → min 5 (for example 2+2+1), better 6 (2 per zone). Max: 200 / 20 = 10, minus reserve for administration and for additional servers during a deployment (150 %!) → max 9 is too tight with 150 %. Either use PgBouncer/RDS Proxy or reduce the pool to 10. Calculating the connections is part of scaling.
:::

:::exercise The endless circle
New servers run for two minutes, become "unhealthy" and are deleted. In the image, everything is right. The user data needs 4 minutes. Solution?

**Solution**

Grace period to 300 seconds, so that it works at once. Then remove the real cause: put the installation into the image, so that the start takes less than one minute, and set the grace period to 90. Look at `/var/log/cloud-init-output.log`, for which you temporarily suspend the process `Terminate` of the group (`aws autoscaling suspend-processes`).
:::

:::remember
- Template + group + target group = servers that look after themselves.
- Health check type `ELB`, sensible grace period.
- Target tracking like a thermostat; requests per server for APIs.
- Servers are disposable: nothing important on them.
- Instance refresh for new versions, with automatic going back.
:::
