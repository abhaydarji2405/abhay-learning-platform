# Load Balancers

:::goals
- Distribute requests to several servers
- Choose between ALB, NLB and GWLB
- Set up health checks correctly
- Read the errors 502, 503 and 504
:::

## The person at the entrance

:::eli10 The supermarket queue
Five tills are open. At the entrance stands somebody who looks where the queue is shortest and sends you there. If a cashier feels ill, nobody is sent to her any more. You only notice that it goes quickly.
:::

A **load balancer** has one name to the outside, and several servers behind it:

```mermaid
flowchart LR
  U["Users"] -- "443" --> L["Load balancer in zones a and b"]
  L --> T{{"Target group: health check /health/ready"}}
  T -- healthy --> A["Server 1, zone a"]
  T -- healthy --> B["Server 2, zone b"]
  T -. "ill: gets nothing" .-x C["Server 3, zone a"]
```

What it gives you:

- **A failure** of one server is hardly noticed.
- **Growing**: simply add servers.
- **Updates** without interruption: one after the other.
- **HTTPS** in one place; the servers can be private and need no public address.

## The kinds

| | Application (ALB) | Network (NLB) | Gateway (GWLB) |
|---|---|---|---|
| Understands | HTTP, HTTPS, gRPC, WebSocket | TCP, UDP, TLS | everything |
| Decides by | path, host, header | address and port | – |
| Fixed IP possible | no (only the name) | **yes** | – |
| For | **websites and APIs** | extremely many connections, games, MQTT, fixed address | firewalls by other makers |

For nearly all web applications: **ALB**.

## The parts

- **Listener**: "I listen on port 443 with this certificate."
- **Rule**: "`/api/*` → group API, everything else → group web."
- **Target group**: the servers, with port and health check.

```mermaid
flowchart LR
  L1["Listener 80"] --> R["Redirect to 443"]
  L2["Listener 443, certificate"] --> R1{"Rule"}
  R1 -- "api.shop.example" --> G1["Target group API: port 8000"]
  R1 -- "/admin/*, only from the office" --> G2["Target group admin"]
  R1 -- "otherwise" --> G3["Target group web: port 3000"]
```

## Building one

```bash
TG=$(aws elbv2 create-target-group --name shop-api --protocol HTTP --port 8000 --vpc-id "$VPC" \
  --health-check-path /health/ready --health-check-interval-seconds 10 \
  --healthy-threshold-count 2 --unhealthy-threshold-count 2 \
  --query 'TargetGroups[0].TargetGroupArn' --output text)
aws elbv2 modify-target-group-attributes --target-group-arn "$TG" \
  --attributes Key=deregistration_delay.timeout_seconds,Value=30

LB=$(aws elbv2 create-load-balancer --name shop --subnets "$PUB_A" "$PUB_B" --security-groups "$SG_LB" \
  --query 'LoadBalancers[0].LoadBalancerArn' --output text)
aws elbv2 create-listener --load-balancer-arn "$LB" --protocol HTTPS --port 443 \
  --certificates CertificateArn="$CERT" --ssl-policy ELBSecurityPolicy-TLS13-1-2-2021-06 \
  --default-actions Type=forward,TargetGroupArn="$TG"
aws elbv2 create-listener --load-balancer-arn "$LB" --protocol HTTP --port 80 \
  --default-actions 'Type=redirect,RedirectConfig={Protocol=HTTPS,Port=443,StatusCode=HTTP_301}'

aws elbv2 register-targets --target-group-arn "$TG" --targets Id="$ID1" Id="$ID2"
aws elbv2 describe-target-health --target-group-arn "$TG" --query 'TargetHealthDescriptions[].[Target.Id,TargetHealth.State,TargetHealth.Reason]' --output table
```

An ALB needs subnets in at least **two** zones. Security groups: load balancer from everybody, servers **only** from the group of the load balancer.

## Health checks

| Setting | Meaning | Good value |
|---|---|---|
| Path | what is asked | `/health/ready` |
| Interval | how often | 10 s |
| Healthy after | successes in a row | 2 |
| Unhealthy after | failures in a row | 2 |
| Timeout | waiting for the answer | 3–5 s |
| Expected | status | 200 |

A failed server therefore gets no more requests after about 20 seconds.

```js
function simulate(results, { up = 2, down = 2, interval = 10 }) {
  let healthy = true, row = 0;
  return results.map((ok, i) => {
    row = ok === healthy ? 0 : row + 1;
    if (row >= (healthy ? down : up)) { healthy = !healthy; row = 0; }
    return `${i * interval}s ${ok ? "ok" : "--"} ${healthy ? "gets requests" : "gets nothing"}`;
  });
}
console.log(simulate([true, false, true, false, false, false, true, true], {}).join("\n"));
```

```text
0s ok gets requests
10s -- gets requests
20s ok gets requests
30s -- gets requests
40s -- gets nothing
50s -- gets nothing
60s ok gets nothing
70s ok gets requests
```

A single hiccup changes nothing. That is intended.

If **all** servers are unhealthy, the load balancer sends requests to all of them anyway (*fail open*). So never let the health check depend on something that hits everybody at once.

## When a server leaves

Before a server is removed, the load balancer sends it nothing new and waits for running requests: the *deregistration delay*, by default **300 seconds**. For APIs with short requests, 30 are enough, and deployments become much faster.

## Important settings

- **Idle timeout**: 60 seconds. If nothing flows on a connection for that long, it is closed. For Server-Sent Events, send a sign of life every 20 seconds. Your server must keep connections open **longer** (Node.js: `keepAliveTimeout = 65_000`; Uvicorn: `--timeout-keep-alive 65`).
- **Stickiness**: the same user always gets the same server, by a cookie. Better not to need it: sessions in Redis.
- **Algorithm**: *round robin* (in turn) or *least outstanding requests* (whoever has the least to do); the second is better if requests take different lengths of time.
- **Slow start**: new servers get few requests at first.
- **Access logs** to S3.
- **AWS WAF** can be put in front: a filter against attacks and too many requests.

Your app sees the load balancer as the client. The real address is in `X-Forwarded-For`, the protocol in `X-Forwarded-Proto`. Express: `trust proxy: 1`. Uvicorn: `--proxy-headers --forwarded-allow-ips='*'`, which is allowed only because the security group lets nobody but the load balancer in.

## Reading errors

| Code | Meaning | Look at |
|---|---|---|
| **502** | the server broke off or answered nonsense | app log, crash, keep-alive too short |
| **503** | no healthy server in the group | target health, port, security group |
| **504** | no answer within the limit | slow query, blocked app |
| **460** | the client gave up | slow answer |

In CloudWatch, there are two different numbers: `HTTPCode_ELB_5XX_Count` (from the load balancer) and `HTTPCode_Target_5XX_Count` (from your app). That says at once on which side the problem lies.

Target `unhealthy`? The reason is in the list:

| Reason | Usually |
|---|---|
| `Target.Timeout` | security group does not let the load balancer in |
| `Target.FailedHealthChecks` | app is not listening on this port |
| `Target.ResponseCodeMismatch` | the path answers 404 or 301 |

## Costs

About $16 per month plus usage (*LCU*), plus the public addresses in each zone. One load balancer can serve many applications using rules by host name.

## Practice

:::question Q1. What is the difference between listener and target group?
**Answer:** The listener receives requests on a port. The target group contains the servers to which it passes them on.
:::

:::question Q2. When do you take an NLB instead of an ALB?
**Answer:** If it is not HTTP, if you need a fixed IP address, or with extremely many connections.
:::

:::question Q3. Why must the server keep connections open longer than the load balancer?
**Answer:** Otherwise the server closes a connection just when the load balancer wants to use it, and the user gets a 502.
:::

:::question Q4. What does the deregistration delay do?
**Answer:** It gives running requests time to finish before the server is removed.
:::

:::question Q5. All targets are "unhealthy: Target.Timeout". First suspicion?
**Answer:** The security group of the servers does not allow the port from the group of the load balancer.
:::

:::exercise Rules
`shop.example` shows the website, `api.shop.example` the API, `shop.example/old/*` should lead to `/archive`, and maintenance mode should be possible. Which rules?

**Solution**

By priority: 1. (only during maintenance) everything → *fixed response* 503 with a short text. 2. Host `api.shop.example` → group API. 3. Path `/old/*` → *redirect* 301 to `/archive`. Default: group web. The numbers decide the order, the first match counts.
:::

:::exercise Always 301
The health check to `/` answers 301, and all servers are unhealthy. Why, and what are the solutions?

**Solution**

The app sends HTTP requests to HTTPS, and the check comes over HTTP. Best: an own path `/health/ready` that is excluded from the redirect. Leave the redirect to the load balancer (listener 80) altogether. Do not simply allow 301 as "healthy", since Nginx would then answer correctly even if the app behind it were dead.
:::

:::remember
- One name outside, several servers inside, at least two zones.
- Listener → rule → target group → healthy server.
- Servers let in only the load balancer.
- Idle timeout 60 s: server keep-alive 65 s.
- 502 app, 503 nobody healthy, 504 too slow.
:::
