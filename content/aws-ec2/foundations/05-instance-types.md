# Instance Types

:::goals
- Read names such as m7g.large
- Find the right family
- Understand CPU credits
- Choose the size by measuring
:::

## A garage full of vehicles

:::eli10 Bicycle, lorry, racing car
Nobody moves house with a bicycle, and nobody fetches bread with a lorry. AWS has hundreds of "vehicles". Some are strong at calculating, some have a lot of memory, some have a lot of luggage space. You choose the one that fits the task.
:::

## Reading the name

```text noout
        m   7   g   d  .  large
        │   │   │   │      └─ size
        │   │   │   └─ additional: local disk (d), more network (n) …
        │   │   └─ processor: g Graviton, i Intel, a AMD
        │   └─ generation: higher is newer
        └─ family
```

```js
function read(type) {
  const [, family, generation, options, size] = /^([a-z]+?)(\d+)([a-z-]*)\.(.+)$/.exec(type);
  const families = { t: "burstable", m: "balanced", c: "computing", r: "memory", x: "very much memory", i: "fast local disks", g: "graphics card", p: "training models" };
  const processor = options.includes("g") ? "Graviton (ARM)" : options.includes("a") ? "AMD" : "Intel";
  return `${type}: ${families[family] ?? family}, generation ${generation}, ${processor}, size ${size}${options.includes("d") ? ", with local disk" : ""}`;
}
for (const t of ["t3.micro", "m7g.large", "c7i.xlarge", "r8gd.2xlarge", "m7a.medium"]) console.log(read(t));
```

```text
t3.micro: burstable, generation 3, Intel, size micro
m7g.large: balanced, generation 7, Graviton (ARM), size large
c7i.xlarge: computing, generation 7, Intel, size xlarge
r8gd.2xlarge: memory, generation 8, Graviton (ARM), size 2xlarge, with local disk
m7a.medium: balanced, generation 7, AMD, size medium
```

## The families

| Letter | Strong in | GiB per vCPU | For example |
|---|---|---|---|
| **T** | short efforts, cheap | varies | small websites, tests |
| **M** | balanced | 4 | normal APIs, medium databases |
| **C** | calculating | 2 | video, busy web servers, games |
| **R** | memory | 8 | databases, caches |
| **X**, **U** | extremely much memory | 16+ | SAP, huge databases |
| **I**, **D** | local disks | 8 | search, data stores |
| **G**, **P**, **Trn**, **Inf** | graphics and AI chips | | pictures, AI |
| **Hpc** | calculating with many | | science |

If you do not know: start with **T**, and change to **M** if the load is permanent.

## Sizes

Each step up doubles everything, including the price:

| Size | vCPU | Memory (M family) |
|---|---|---|
| `medium` | 1 | 4 GiB |
| `large` | 2 | 8 GiB |
| `xlarge` | 4 | 16 GiB |
| `2xlarge` | 8 | 32 GiB |
| … | … | … |
| `metal` | the whole computer without a hypervisor | |

A **vCPU** is a virtual processor. With Intel and many AMD types, it is one half of a core (*hyper-threading*); with Graviton and newer AMD types, a whole core.

Network and disk speed also grow with the size. "Up to 12.5 Gbit/s" means: for a short time. Small sizes have a lower permanent speed.

## Graviton: the processors by AWS

Types with **g** contain Graviton processors with the **ARM** architecture. They are usually cheaper for the same work. The newest generation is Graviton5, for example in M9g, C9g and T9g.

Condition: your software must exist for ARM. Python, Node.js, Java, PostgreSQL, Nginx and Docker do. It gets difficult with old finished programs and some compiled packages. Images must fit too: `arm64` instead of `x86_64`.

## T: with a savings account

:::eli10 The battery
A T instance is like a scooter with a battery. If you roll slowly, the battery charges. Uphill, you use the full power, and the battery empties. When it is empty, you can only roll slowly, or you pay for additional electricity.
:::

Each T instance has a **baseline**: this share of the CPU it may use permanently. If it uses less, it collects **credits**. One credit = one vCPU at 100 % for one minute.

| Type (t3, t4g) | vCPU | Baseline per vCPU | Credits per hour | Maximum |
|---|---|---|---|---|
| nano | 2 | 5 % | 6 | 144 |
| micro | 2 | 10 % | 12 | 288 |
| small | 2 | 20 % | 24 | 576 |
| medium | 2 | 20 % | 24 | 576 |
| large | 2 | 30 % | 36 | 864 |
| xlarge | 4 | 40 % | 96 | 2,304 |

How long does a full battery last at full power?

```js
const types = { micro: [2, 12, 288], small: [2, 24, 576], large: [2, 36, 864] };
for (const [name, [cpus, perHour, max]] of Object.entries(types)) {
  const usedPerHour = cpus * 60;                                       // 100 % on all CPUs
  console.log(name.padEnd(6), "full power for", (max / (usedPerHour - perHour)).toFixed(1), "hours, full again after", max / perHour, "hours of rest");
}
```

```text
micro  full power for 2.7 hours, full again after 24 hours of rest
small  full power for 6.0 hours, full again after 24 hours of rest
large  full power for 10.3 hours, full again after 24 hours of rest
```

What happens when the account is empty?

- **Standard**: the instance is slowed down to the baseline. Everything suddenly becomes very sluggish.
- **Unlimited** (default for T3, T4g and T9g): it continues at full speed, and you pay a few cents per vCPU hour extra.

With permanent load, an M instance is therefore cheaper and calmer. Watch `CPUCreditBalance` in CloudWatch.

## Choosing

```mermaid
flowchart TD
  A["What is the bottleneck?"] --> B{"Known?"}
  B -- no --> T["Start small: t4g.small, measure for a week"]
  B -- "CPU always high" --> C["C family"]
  B -- "memory full" --> R["R family, or first look for a leak"]
  B -- "a bit of everything" --> M["M family"]
  B -- "short peaks" --> T2["T family"]
  B -- "graphics card" --> G["G or P family"]
```

1. Start small. Changing takes two minutes.
2. Measure CPU, memory, network, disk for one or two weeks.
3. Goal: CPU 40–60 % at normal peak times, memory under 80 %.
4. **Compute Optimizer** (free) makes suggestions from your measurements.
5. Better two small ones in two zones than one large one.

Memory does not appear in CloudWatch by itself. For that you need the CloudWatch agent (volume 2, chapter 8).

## Changing the type

```bash
aws ec2 stop-instances --instance-ids "$ID" && aws ec2 wait instance-stopped --instance-ids "$ID"
aws ec2 modify-instance-attribute --instance-id "$ID" --instance-type '{"Value":"t3.small"}'
aws ec2 start-instances --instance-ids "$ID"
```

It works only within the same architecture. From `t3` to `t4g` (Intel → ARM), you need a new instance with an ARM image.

Searching with commands:

```bash
aws ec2 describe-instance-types \
  --filters "Name=vcpu-info.default-vcpus,Values=2" "Name=memory-info.size-in-mib,Values=8192" "Name=current-generation,Values=true" \
  --query "InstanceTypes[].InstanceType" --output text
```

## Practice

:::question Q1. What does r8g.xlarge mean?
**Answer:** Family R (much memory), generation 8, Graviton processor, size xlarge with 4 vCPU and 32 GiB.
:::

:::question Q2. What is a CPU credit?
**Answer:** The right to use one vCPU fully for one minute.
:::

:::question Q3. Why does a t3.micro in standard mode become slow after hours of load?
**Answer:** The credits are used up. It is slowed down to its baseline of 10 % per vCPU.
:::

:::question Q4. When does your program not run on Graviton?
**Answer:** If it or one of its packages only exists for x86. Then you need a type with Intel or AMD.
:::

:::question Q5. Why is a newer generation usually the better choice?
**Answer:** It gives more power for the same or a slightly higher price, so it is cheaper per unit of work.
:::

:::exercise Find the family
(a) Redis with 50 GB of data. (b) Converting videos the whole night. (c) A club website with 100 visitors a day. (d) An API with constant medium load. (e) Creating pictures with AI.

**Solution**

(a) R. (b) C (or spot instances of it, volume 2). (c) T. (d) M. (e) G.
:::

:::exercise T or M?
A `t3.large` in unlimited mode runs at 60 % on both vCPUs all day. The baseline is 30 %. An additional vCPU hour costs $0.05. The normal price is $0.0832, a comparable M type costs $0.0960. What is cheaper?

**Solution**

```js
const extra = 2 * (0.6 - 0.3) * 0.05;               // 2 vCPUs, 30 points above the baseline
console.log("t3.large:", (0.0832 + extra).toFixed(4), " m type:", 0.0960);
```

```text
t3.large: 0.1132  m type: 0.096
```

The M type is cheaper. T only pays off if the average lies under the baseline.
:::

:::remember
- Family + generation + processor + size.
- T for peaks, M for normal, C for calculating, R for memory.
- One size larger = double everything, also the price.
- Credits: below the baseline save, above it use up.
- Start small, measure, change.
:::
