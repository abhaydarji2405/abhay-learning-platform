# Monitoring with CloudWatch

:::goals
- Know which numbers EC2 delivers and which are missing
- Install the CloudWatch agent
- Collect logs and search them
- Set alarms that help
:::

## The nurse

:::eli10 The nurse on the ward
A nurse looks at every bed regularly: temperature, pulse, breathing. She writes it on a chart. If a number is too high, she calls the doctor. She does not wait until the patient falls out of bed. **CloudWatch** is this nurse for your servers.
:::

| Part | Job |
|---|---|
| **Metrics** | numbers over time |
| **Logs** | texts of your programs |
| **Alarms** | "if a number is too high for too long, then …" |
| **Dashboards** | everything on one page |
| **EventBridge** | reacts to events ("instance stopped") |

## What EC2 measures by itself

| Metric | Meaning |
|---|---|
| `CPUUtilization` | CPU in percent |
| `CPUCreditBalance` | the battery of T instances |
| `NetworkIn`, `NetworkOut` | network traffic |
| `EBSReadOps`, `EBSWriteOps`, `EBSIOBalance%` | disk |
| `StatusCheckFailed` | hardware or system broken |

Every 5 minutes free of charge, every minute with *detailed monitoring* (costs).

:::warning What is missing
**Memory** and **full disks** are not included. AWS sees your computer only from the outside, like somebody in front of the house: they see the electricity meter, but not whether the wardrobe is full.
:::

## The CloudWatch agent

It looks from the inside:

```bash
sudo dnf install -y amazon-cloudwatch-agent
```

`/opt/aws/amazon-cloudwatch-agent/etc/config.json`:

```json
{
  "metrics": {
    "append_dimensions": { "InstanceId": "${aws:InstanceId}", "AutoScalingGroupName": "${aws:AutoScalingGroupName}" },
    "aggregation_dimensions": [["AutoScalingGroupName"]],
    "metrics_collected": {
      "mem": { "measurement": ["mem_used_percent"] },
      "swap": { "measurement": ["swap_used_percent"] },
      "disk": { "measurement": ["used_percent", "inodes_free"], "resources": ["/", "/data"] }
    }
  },
  "logs": {
    "logs_collected": { "files": { "collect_list": [
      { "file_path": "/var/log/nginx/error.log", "log_group_name": "/shop/nginx", "log_stream_name": "{instance_id}", "retention_in_days": 30 },
      { "file_path": "/var/log/cloud-init-output.log", "log_group_name": "/shop/start", "log_stream_name": "{instance_id}", "retention_in_days": 14 }
    ] } }
  }
}
```

```bash
sudo /opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-ctl -a fetch-config -m ec2 -s \
  -c file:/opt/aws/amazon-cloudwatch-agent/etc/config.json
```

The role needs `CloudWatchAgentServerPolicy`. The log of the start (`cloud-init-output.log`) is worth its weight in gold with Auto Scaling: the server is often already gone when you want to look.

## Logs

A **log group** (`/shop/api`) contains streams, one per server. Give every group a retention time; by default, logs are kept **for ever** and cost.

**Logs Insights** searches through all servers at once:

```text noout
fields @timestamp, request_id, route, status, ms
| filter status >= 500
| stats count(*) as errors, avg(ms) as average by route
| sort errors desc
| limit 20
```

If your app writes JSON, the fields are recognised by themselves. That is the reason for structured logs.

Making numbers out of logs: a **metric filter** counts lines, for example all with `"level":"error"`. Or your app writes the *Embedded Metric Format*:

```js
const emit = (ms, route) => console.log(JSON.stringify({
  _aws: { Timestamp: 1766900000000, CloudWatchMetrics: [{ Namespace: "Shop", Dimensions: [["route"]], Metrics: [{ Name: "Duration", Unit: "Milliseconds" }] }] },
  route, Duration: ms, request_id: "r-81",
}));
emit(42, "/v1/orders");
```

```text
{"_aws":{"Timestamp":1766900000000,"CloudWatchMetrics":[{"Namespace":"Shop","Dimensions":[["route"]],"Metrics":[{"Name":"Duration","Unit":"Milliseconds"}]}]},"route":"/v1/orders","Duration":42,"request_id":"r-81"}
```

From this line, CloudWatch creates a metric, without an additional request to AWS.

## Alarms

```bash
TOPIC=$(aws sns create-topic --name shop-alarm --query TopicArn --output text)
aws sns subscribe --topic-arn "$TOPIC" --protocol email --notification-endpoint you@shop.example

aws cloudwatch put-metric-alarm --alarm-name shop-disk-full \
  --namespace CWAgent --metric-name disk_used_percent \
  --dimensions Name=AutoScalingGroupName,Value=shop-api \
  --statistic Maximum --period 300 --evaluation-periods 3 --datapoints-to-alarm 3 \
  --threshold 80 --comparison-operator GreaterThanThreshold \
  --treat-missing-data notBreaching --alarm-actions "$TOPIC" --ok-actions "$TOPIC"
```

Three states: `OK`, `ALARM`, `INSUFFICIENT_DATA`. "3 of 3 measurements over 80 %" prevents a false alarm because of a single peak:

```js
function alarm(values, { threshold = 80, evaluate = 3, needed = 2 } = {}) {
  return values.map((_, i) => {
    const recent = values.slice(Math.max(0, i - evaluate + 1), i + 1);
    return recent.filter((v) => v > threshold).length >= needed ? "ALARM" : "OK";
  });
}
console.log(alarm([40, 95, 50, 60, 85, 88, 70, 91, 60, 50]).join(" "));
```

```text
OK OK OK OK OK ALARM ALARM ALARM OK OK
```

The single peak of 95 raises no alarm, but two high values out of three do.

### Which alarms?

| Alarm | Why |
|---|---|
| 5xx rate of the load balancer > 2 % for 5 min | users see errors |
| `TargetResponseTime` p95 > 1 s for 10 min | users wait |
| `UnHealthyHostCount` > 0 for 10 min | servers are ill |
| disk > 80 % | time to react |
| memory > 90 % for 15 min | shortly before the crash |
| `CPUCreditBalance` < 20 | soon it will be slow |
| RDS: free space, connections, CPU | the database pulls everything along |
| check from outside (*Synthetics*, Route 53) | even if everything else is down |
| costs (budget) | |

Do not send them only by e-mail. Important ones to the phone (PagerDuty, Opsgenie, SMS), all others to a channel. A **composite alarm** combines several, so that one failure does not send 30 messages.

Alarms can also **act**: *reboot*, *recover*, start more servers, call a Lambda function.

## Who did that? CloudTrail

:::eli10 The visitors' book
CloudWatch says: "The door has been open since 3 o'clock." CloudTrail says: "Bo opened it, from this address."
:::

**CloudTrail** records every call to the AWS API. The last 90 days are free under *Event history*. Whoever wants to keep them longer creates a trail to S3.

```bash
aws cloudtrail lookup-events --lookup-attributes AttributeKey=EventName,AttributeValue=TerminateInstances \
  --query 'Events[].[EventTime,Username,Resources[0].ResourceName]' --output table
```

## Costs

Metrics of your own ~$0.30 per month each, logs $0.50 per GB written, alarms $0.10 each. The most expensive are usually **debug logs** in production and metrics with the instance ID as a dimension for servers that change all the time.

Alternatives: Grafana with Prometheus and Loki, Datadog, New Relic. The ideas are the same.

## Practice

:::question Q1. Which two important values does EC2 not deliver by itself?
**Answer:** Memory usage and free space on the disks. You need the agent for that.
:::

:::question Q2. What is the difference between CloudWatch and CloudTrail?
**Answer:** CloudWatch measures how things are doing. CloudTrail records who did what with the AWS API.
:::

:::question Q3. Why should each log group have a retention time?
**Answer:** By default, logs stay for ever, and you pay for them for ever.
:::

:::question Q4. Why evaluate several measurements for an alarm?
**Answer:** A short peak should wake nobody up. Only what lasts is a problem.
:::

:::question Q5. Why send the start log to CloudWatch?
**Answer:** If a new server fails and is deleted immediately, that is the only place where you can still read the reason.
:::

:::exercise Build a dashboard
Which eight pictures belong on one page for the shop?

**Solution**

Requests per minute; 5xx rate; p50/p95 of the response time; healthy servers; CPU and memory of the group; database: connections, CPU, free space; oldest job in the queue; orders per hour. The last one is the most important: it shows whether the *business* works, even if all technical lamps are green.
:::

:::exercise Slow without a reason
CPU 15 %, memory 50 %, but the app has been sluggish since 14:00. `t3.medium`, standard mode. What do you look at?

**Solution**

`CPUCreditBalance`: at 0, the CPU is limited to the baseline, and 15–20 % **is** then the maximum. Also `EBSIOBalance%` for the disk. Solution: switch to unlimited or an M type. If neither fits: database and foreign services.
:::

:::remember
- CPU and network by themselves; memory and disk only with the agent.
- Logs as JSON, with a retention time, searched with Insights.
- Alarms on what users feel, plus disk and credits.
- CloudTrail tells who did it.
- One dashboard, with a number from the business.
:::
