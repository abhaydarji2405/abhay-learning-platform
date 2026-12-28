# Logs, Metrics and Traces

:::goals
- Know what each of the three signals answers
- Write structured logs with a request ID
- Measure the four most important numbers
- Follow a request through several services
- Set alarms that people take seriously
:::

## Three ways to look inside

:::eli10 At the doctor
You have a thermometer (metrics): one number that says at once whether something is wrong. You have a diary (logs): what exactly happened, and when. And you have an X-ray film (traces): it follows the way through the body and shows where it gets stuck.
:::

| Signal | Question | Example |
|---|---|---|
| **Metrics** | Is something wrong? How much? | 2.3 % errors since 14:05 |
| **Traces** | Where does it get stuck? | 480 of 520 ms in the payment service |
| **Logs** | What exactly happened? | "card declined, order 118" |

```mermaid
flowchart LR
  A["Alarm from a metric"] --> B["Trace shows the slow part"] --> C["Log line explains why"]
```

## Structured logs

One JSON object for each line, always with a request ID:

```python local
import contextvars
import json
import logging
import sys
import time
import uuid
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient

request_id = contextvars.ContextVar("request_id", default="-")

class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        data = {"level": record.levelname, "message": record.getMessage(),
                "request_id": request_id.get(), **getattr(record, "data", {})}
        if record.exc_info:
            data["error"] = self.formatException(record.exc_info)
        return json.dumps(data, default=str)

handler = logging.StreamHandler(sys.stdout)
handler.setFormatter(JsonFormatter())
log = logging.getLogger("shop")
log.addHandler(handler)
log.setLevel("INFO")

app = FastAPI()

@app.middleware("http")
async def access_log(request: Request, call_next):
    request_id.set(request.headers.get("x-request-id", uuid.uuid4().hex))
    start, status = time.perf_counter(), 500
    try:
        response = await call_next(request)
        status = response.status_code
        response.headers["X-Request-ID"] = request_id.get()
        return response
    finally:
        route = request.scope.get("route")
        log.info("request", extra={"data": {
            "method": request.method, "route": getattr(route, "path", "unknown"),
            "status": status, "fast": time.perf_counter() - start < 1}})

@app.get("/orders/{order_id}")
async def order(order_id: int):
    log.info("order loaded", extra={"data": {"order_id": order_id}})
    return order_id

TestClient(app).get("/orders/118", headers={"X-Request-ID": "abc"})
```

```text
{"level": "INFO", "message": "order loaded", "request_id": "abc", "order_id": 118}
{"level": "INFO", "message": "request", "request_id": "abc", "method": "GET", "route": "/orders/{order_id}", "status": 200, "fast": true}
```

(In real logs, write the time in milliseconds instead of `fast`.) Now you can search for `request_id = abc` and see everything that happened in this request, across all services that pass the header on. Write the **pattern** of the route (`/orders/{order_id}`) and not the address. Otherwise there is an own group for each order.

What does **not** belong in: passwords, tokens, complete bodies, card numbers, more personal data than needed.

## Metrics: the golden four

1. **Traffic**: requests per second
2. **Errors**: share of 5xx
3. **Duration**: as percentiles
4. **Saturation**: how full are processor, memory, pool, threads?

:::eli10 Why not the average?
Nine children wait one minute for the slide, and one waits an hour. On average they wait seven minutes. That is true for nobody. So we ask: how long does the unlucky one in a hundred wait?
:::

```python
import statistics

times = [20] * 980 + [3000] * 20                 # milliseconds
cuts = statistics.quantiles(times, n=100)
print("average:", statistics.mean(times), "| p50:", cuts[49], "| p95:", cuts[94], "| p99:", cuts[98])
```

```text
average: 79.6 | p50: 20.0 | p95: 20.0 | p99: 3000.0
```

The average of 80 ms looks fine. But one user in fifty waits for three seconds. p99 shows it. A page with 30 requests hits such a slow one nearly every second time.

A metric is usually a counter or a **histogram** with boxes ("up to 100 ms", "up to 250 ms" …). Prometheus collects them every 15 seconds, and Grafana draws them. Never use user IDs as a label: each value creates an own series, and a million of them kill Prometheus.

## Traces with OpenTelemetry

**OpenTelemetry** is the common standard. A **trace** is the way of one request, and a **span** is one step:

```text noout
POST /orders                                       520 ms
├─ SELECT products                                  4 ms
├─ POST payments.example/charge                   480 ms   ← here
└─ INSERT orders, COMMIT                           11 ms
```

```bash
uv add opentelemetry-distro opentelemetry-exporter-otlp
uv run opentelemetry-bootstrap -a requirements | uv add -r -
OTEL_SERVICE_NAME=shop-api OTEL_EXPORTER_OTLP_ENDPOINT=http://collector:4317 \
  opentelemetry-instrument fastapi run app/main.py
```

That records FastAPI, SQLAlchemy, httpx and Redis without changes in your code. The ID of the trace travels in the header `traceparent` to the next service. For your own steps:

```python local
from opentelemetry import trace
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter

memory = InMemorySpanExporter()
provider = TracerProvider()
provider.add_span_processor(SimpleSpanProcessor(memory))
trace.set_tracer_provider(provider)
tracer = trace.get_tracer("shop")

with tracer.start_as_current_span("place order") as span:
    span.set_attribute("order.items", 3)
    with tracer.start_as_current_span("calculate discount"):
        pass

for s in memory.get_finished_spans():
    print(s.name, "| child of:", bool(s.parent), "|", dict(s.attributes))
```

```text
calculate discount | child of: True | {}
place order | child of: False | {'order.items': 3}
```

Keep only a part of the normal traces (for example 5 %), but all with errors.

## Errors: Sentry and others

A tool such as Sentry collects exceptions, groups equal ones, and shows which version brought them. That is often the first useful thing for a small team: `sentry_sdk.init(dsn=…)`, and you know about errors before users write.

## Alarms

An alarm wakes somebody up. So it must be about something that hurts **users** and can be **acted on**:

- Good: "More than 2 % of all requests have failed for 5 minutes."
- Bad: "CPU over 80 %." Perhaps everything is fine.

An **SLO** (service level objective) is a goal such as "99.9 % of all requests succeed within 500 ms, in 30 days". The rest is your **error budget**:

```python
def allowed_minutes(goal_percent, days=30):
    return round(days * 24 * 60 * (100 - goal_percent) / 100, 1)

for goal in (99, 99.9, 99.99):
    print(goal, "% ->", allowed_minutes(goal), "minutes per month")
```

```text
99 % -> 432.0 minutes per month
99.9 % -> 43.2 minutes per month
99.99 % -> 4.3 minutes per month
```

If the budget is used up, the team works on stability and not on features. Also set an alarm for silence: "no order in the last hour" finds failures that produce no error at all.

## Practice

:::question Q1. What do metrics, traces and logs answer?
**Answer:** Metrics: is something wrong, and how much? Traces: in which part? Logs: what exactly happened?
:::

:::question Q2. Why use percentiles instead of the average?
**Answer:** The average hides the slow requests. p95 and p99 show what the unlucky users experience.
:::

:::question Q3. What is a request ID good for?
**Answer:** It connects all log lines of one request, also across several services.
:::

:::question Q4. Why log the pattern of a route and not the address?
**Answer:** `/orders/1`, `/orders/2` and so on would be thousands of different entries. With the pattern, they form one group.
:::

:::question Q5. What makes a good alarm?
**Answer:** It is about something that users feel, somebody can do something about it now, and it is rare enough to be taken seriously.
:::

:::exercise Read the numbers
Traffic normal, errors 0 %, p50 = 30 ms, p99 = 5,000 ms, processor 10 %. What do you suspect?

**Solution**

Most requests are fine, and a few wait, for something and not for the processor. The round number 5,000 is a hint: it looks like a time limit, for example `pool_timeout=5` or that of a partner service. Open a trace of a slow request. It shows which step takes the five seconds.
:::

:::exercise Measure it yourself
Write a small class `Histogram` with fixed limits and a function that estimates in which box p95 lies.

**Solution**

```python
import bisect

class Histogram:
    LIMITS = [10, 50, 100, 250, 500, 1000]
    def __init__(self):
        self.boxes = [0] * (len(self.LIMITS) + 1)
    def observe(self, ms):
        self.boxes[bisect.bisect_left(self.LIMITS, ms)] += 1
    def percentile(self, p):
        goal, seen = sum(self.boxes) * p / 100, 0
        for limit, n in zip([*self.LIMITS, float("inf")], self.boxes):
            seen += n
            if seen >= goal:
                return limit

h = Histogram()
for ms in [5] * 900 + [80] * 60 + [700] * 40:
    h.observe(ms)
print("p50 up to", h.percentile(50), "| p95 up to", h.percentile(95), "| p99 up to", h.percentile(99))
```

```text
p50 up to 10 | p95 up to 100 | p99 up to 1000
```

Seven numbers instead of a thousand values. The histograms of several servers can simply be added; averages and percentiles cannot.
:::

:::remember
- Metric → trace → log: alarm, place, reason.
- JSON logs with a request ID, without secrets.
- Watch traffic, errors, p95/p99 and saturation.
- OpenTelemetry records most things without code.
- Alarms are for the pain of users, not for full processors.
:::
