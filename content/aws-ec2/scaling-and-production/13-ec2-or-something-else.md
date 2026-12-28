# EC2 or Something Else?

:::goals
- Know the neighbours of EC2: Lightsail, ECS, Fargate, EKS, Lambda
- Choose by the task instead of fashion
- Compare costs honestly
- Know the way from one to the other
:::

## How do you want to travel?

:::eli10 Bicycle, bus, taxi
With your own **car** (EC2), you drive wherever you like, but you must fill it up and repair it. With the **bus** (containers on Fargate), you only get on; somebody else drives. A **taxi** (Lambda) comes when you call it and costs only while you are sitting in it. None is always the best.
:::

```mermaid
flowchart LR
  A["EC2: you look after the system"] --> B["ECS or EKS on EC2: containers, your servers"] --> C["Fargate: containers without servers"] --> D["Lambda: only functions"]
  A -. "more control" .- A
  D -. "less work" .- D
```

## The candidates

| | You deliver | AWS takes care of | Limits |
|---|---|---|---|
| **EC2** | everything from the system up | hardware | none that matter |
| **Lightsail** | the same, simplified | fixed monthly price | small, few options |
| **ECS on Fargate** | container image | servers, scaling | no access to the host, no GPU |
| **ECS on EC2** | image + servers | placing the containers | you patch the servers |
| **EKS** | Kubernetes objects | control plane | much knowledge needed |
| **Lambda** | a function | everything | 15 minutes, 10 GB memory |
| **Elastic Beanstalk** | code | builds the EC2 environment for you | less freedom |
| **AWS Batch** | jobs | queue, servers | only for jobs |

## When is EC2 right?

- You need **full control**: kernel, drivers, special software, graphics cards.
- **Old programs** that nobody can put into a container.
- **Steady, high load**: with a Savings Plan, it is the cheapest.
- Licences that are bound to hardware.
- You want to **learn** how everything fits together.

When not? If you only want to run a container or a function and nobody in the team wants to patch servers.

## Containers: ECS in short

```mermaid
flowchart TB
  S["Service: always 3 tasks"] --> T1["Task: container"]
  S --> T2["Task: container"]
  S --> T3["Task: container"]
  D["Task definition: image, CPU, memory, role, ports"] --> S
  L["Load balancer"] --> T1
  L --> T2
  L --> T3
```

You will recognise the words: the *task definition* is the launch template, the *service* is the Auto Scaling group. Each task has its **own role**. A deployment is a new version of the task definition.

There is also a middle way, **ECS Managed Instances**: AWS chooses, starts and patches the EC2 instances for your containers.

## Lambda in short

```js
// handler.js
export const handler = async (event) => {
  const { name = "world" } = JSON.parse(event.body ?? "{}");
  return { statusCode: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ hello: name }) };
};

console.log(await handler({ body: '{"name":"Ana"}' }));
```

```text
{
  statusCode: 200,
  headers: { 'content-type': 'application/json' },
  body: '{"hello":"Ana"}'
}
```

Very good for: reacting to events (file arrives in S3), irregular traffic, small tasks. Difficult with: long calculations, permanent connections, very many database connections (→ RDS Proxy), very steady high load (price).

## Calculating

```js
const HOURS = 730;
const lambda = (requests, ms, gb) => (requests / 1e6) * 0.2 + requests * (ms / 1000) * gb * 0.0000166667;
const ec2 = (count, perHour) => count * perHour * HOURS;
const fargate = (count, vcpu, gb) => count * (vcpu * 0.04048 + gb * 0.004445) * HOURS;

console.log("requests/month  Lambda   2×t4g.small  2×Fargate (0.5 vCPU, 1 GB)");
for (const n of [100_000, 1e6, 10e6, 100e6])
  console.log(n.toLocaleString("en").padStart(13), ("$" + lambda(n, 100, 0.5).toFixed(2)).padStart(9), ("$" + ec2(2, 0.0168).toFixed(2)).padStart(12), ("$" + fargate(2, 0.5, 1).toFixed(2)).padStart(12));
```

```text
requests/month  Lambda   2×t4g.small  2×Fargate (0.5 vCPU, 1 GB)
      100,000     $0.10       $24.53       $36.04
    1,000,000     $1.03       $24.53       $36.04
   10,000,000    $10.33       $24.53       $36.04
  100,000,000   $103.33       $24.53       $36.04
```

Example prices for Virginia, without load balancer, free quotas and traffic. With 100 million requests, two small servers would hardly be enough. But the direction is right: **little and irregular → Lambda, much and steady → servers**.

:::warning The most expensive part is missing
Your working time. An evening of patching costs more than a year of the difference between EC2 and Fargate. For small teams, less work is usually the cheaper choice.
:::

## A decision tree

```mermaid
flowchart TD
  A{"Special hardware, old software, own kernel?"} -- yes --> E["EC2"]
  A -- no --> B{"Short tasks, irregular?"}
  B -- yes --> L["Lambda"]
  B -- no --> C{"Do you have a container image?"}
  C -- no --> C2["Make one, it pays off"] --> D
  C -- yes --> D{"Does the team know Kubernetes and need it?"}
  D -- yes --> K["EKS"]
  D -- no --> F{"Large steady load, somebody looks after servers?"}
  F -- no --> G["ECS on Fargate"]
  F -- yes --> H["ECS on EC2 with a Savings Plan"]
```

## Databases and others

The same question is asked for every part: do it yourself on EC2, or take a managed service?

| Yourself on EC2 | Managed |
|---|---|
| PostgreSQL, MySQL | **RDS**, **Aurora** |
| MongoDB | Atlas, DocumentDB |
| Redis | **ElastiCache** |
| RabbitMQ | **SQS**, Amazon MQ |
| Nginx as a distributor | **ALB** |
| cron | **EventBridge Scheduler** |

A managed database costs perhaps double the bare instance. In return, it takes over backups, failover and updates. Do it yourself only if you have a good reason and time.

## Changing step by step

You need not decide for ever:

1. App on EC2 with systemd.
2. The same app as a Docker image on EC2.
3. The same image on ECS with Fargate, behind the same load balancer; shift the traffic with weights.
4. Single tasks (thumbnails, reports) as Lambda.

What makes the change easy: settings through environment variables, no state on the server, logs to the standard output, a health check. All that you have already learned.

## Practice

:::question Q1. What is the main difference between ECS on EC2 and Fargate?
**Answer:** On EC2, the servers belong to you, and you patch them. With Fargate, there are no visible servers.
:::

:::question Q2. When is Lambda unsuitable?
**Answer:** With tasks over 15 minutes, permanent connections, and very steady high load.
:::

:::question Q3. Which ECS words correspond to launch template and Auto Scaling group?
**Answer:** Task definition and service.
:::

:::question Q4. Why is the cheapest server price not always the cheapest solution?
**Answer:** The working time for care, updates and failures must be included.
:::

:::question Q5. What makes an app easy to move?
**Answer:** Container image, settings through environment variables, no local state, logs to the standard output, health check.
:::

:::exercise Choose
(a) A picture is uploaded, three sizes should be created. (b) API with constantly 500 requests per second, team of eight. (c) A training run with 8 graphics cards. (d) WordPress for a club. (e) An old Windows program with a dongle licence.

**Solution**

(a) Lambda, triggered by S3. (b) ECS, Fargate or EC2 with a Savings Plan. (c) EC2 P type, or AWS Batch. (d) Lightsail or a WordPress provider. (e) EC2 with Windows, possibly a Dedicated Host.
:::

:::exercise "We need Kubernetes!"
Your team of four has one API and one worker. A colleague demands EKS. What do you say?

**Solution**

Ask about the reason: which problem should it solve? Two services run on ECS or an Auto Scaling group with a tenth of the effort. Kubernetes brings its own network, updates several times a year, many additional programs, and $73 a month for the control plane alone. It pays off with dozens of services, several teams or several clouds. The images can be moved later without changes.
:::

:::remember
- EC2: full control, full responsibility.
- Containers on Fargate: a good standard for APIs.
- Lambda: irregular, short, event-driven.
- Count your working time too.
- Build so that moving is easy.
:::
