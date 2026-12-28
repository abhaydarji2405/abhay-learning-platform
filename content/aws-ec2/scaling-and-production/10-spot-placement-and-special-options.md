# Spot, Placement and Special Options

:::goals
- Use Spot instances safely
- Place instances near or far from each other
- Know Dedicated Hosts, Capacity Reservations and graphics cards
- Decide when special things are worth it
:::

## Spot: the last-minute offer

:::eli10 The empty seats
A bus company sells the empty seats at the last minute for a third of the price. The condition: if a passenger with a normal ticket comes, you must get out at the next stop. You hear the announcement two minutes before. For a trip without an appointment, that is great. For the way to the exam, not.
:::

**Spot** instances are free capacity of AWS, up to 90 % cheaper. AWS can take them back with a **notice of 2 minutes**.

| Good | Not good |
|---|---|
| workers that process a queue | a single database |
| calculations with intermediate results | a server that must not disappear |
| CI and tests | long jobs that cannot continue |
| part of a web group | everything without a second copy |

### Not being surprised

1. Allow **many types** and all zones. The more places to choose from, the more rarely you are interrupted. Strategy: `price-capacity-optimized`.
2. Keep state outside: queue, S3, database.
3. Ask for the notice every 5 seconds:

```js
async function watch(fetchNotice, { onNotice, every = 5000, sleep }) {
  for (;;) {
    const r = await fetchNotice();                          // GET …/latest/meta-data/spot/instance-action (with a token)
    if (r.status === 200) return onNotice(await r.json());
    await sleep(every);                                     // 404 = everything is fine
  }
}

const answers = [{ status: 404 }, { status: 404 }, { status: 200, json: async () => ({ action: "terminate", time: "2026-12-28T14:02:00Z" }) }];
let waited = 0;
await watch(async () => answers.shift(), {
  sleep: async (ms) => { waited += ms; },
  onNotice: async ({ action, time }) => console.log(`${action} at ${time}: take no new jobs, save, log out (after ${waited / 1000} s)`),
});
```

```text
terminate at 2026-12-28T14:02:00Z: take no new jobs, save, log out (after 10 s)
```

In an Auto Scaling group, **Capacity Rebalancing** helps: AWS often reports earlier that the risk is rising, and the group starts a replacement in advance.

```bash
aws ec2 run-instances … --instance-market-options 'MarketType=spot,SpotOptions={SpotInstanceType=one-time}'
aws ec2 describe-spot-price-history --instance-types m7g.large --product-descriptions "Linux/UNIX" --max-items 5
```

How long does a job take with interruptions?

```js
function run({ minutes, saveEvery, interruptedAt }) {
  let done = 0, clock = 0;
  const stops = [...interruptedAt];
  while (done < minutes) {
    const next = stops[0] ?? Infinity, untilEnd = clock + (minutes - done);
    if (untilEnd <= next) { clock = untilEnd; break; }
    done = saveEvery ? done + Math.floor((next - clock) / saveEvery) * saveEvery : 0;       // everything since the last saving is lost
    clock = next + 3; stops.shift();                                                        // 3 minutes until the replacement works
  }
  return clock;
}
const situation = { minutes: 120, interruptedAt: [50, 110] };
console.log("without saving:", run({ ...situation, saveEvery: 0 }), "min | saving every 5 min:", run({ ...situation, saveEvery: 5 }), "min");
```

```text
without saving: 233 min | saving every 5 min: 128 min
```

## Placement groups: near or far

:::eli10 Seating plan
Two children who work together should sit next to each other so that they can whisper (cluster). Three children who all have the only copy of the homework should **not** sit in the same bus (spread).
:::

| Kind | Meaning | For | Limit |
|---|---|---|---|
| **Cluster** | close together, one zone | very fast network between them: simulations | one zone fails: everything gone |
| **Spread** | each on different hardware | a few very important servers | 7 running per zone |
| **Partition** | groups on separate racks | Kafka, Cassandra, HDFS | 7 partitions per zone |

```bash
aws ec2 create-placement-group --group-name brains --strategy spread
aws ec2 run-instances … --placement GroupName=brains
```

Start all instances of a cluster group at the same time and with the same type. Otherwise, there is sometimes no more room (`InsufficientInstanceCapacity`).

Normal web applications need no placement group. Two zones are enough.

## Reserving capacity

- **On-Demand Capacity Reservation**: guarantees a place in a zone. You pay as if the instance were running, even if it is not. For the big day or an emergency plan.
- **Capacity Blocks for ML**: book graphics card servers for certain days.

A Savings Plan gives a discount, but **no** guarantee of a place. A Capacity Reservation guarantees the place, but gives no discount. Both can be combined.

## A computer all to yourself

| | Meaning | Reason |
|---|---|---|
| normal (*shared*) | several customers on one computer, strictly separated | nearly always right |
| **Dedicated Instance** | no other customers on the hardware | rules |
| **Dedicated Host** | a certain physical computer, you see its sockets and cores | licences (Oracle, Windows) by core |
| **metal** | without a hypervisor | own virtualisation, special tools |

## Special network and processors

- **Enhanced networking** (ENA): switched on by default in all modern types.
- **EFA**: a network card for supercomputing and training large models.
- **Jumbo frames**: larger packets (MTU 9001) within the VPC; outwards 1500.
- **Nitro Enclaves**: a closed-off room in the instance for extremely sensitive calculations.
- **CPU options**: switch off hyper-threading or cores, usually because of licences.

## Graphics cards and AI chips

| Family | Chip | For |
|---|---|---|
| **G** | NVIDIA | running models, graphics, video |
| **P** | NVIDIA, largest | training |
| **Trn** (Trainium) | AWS | training, cheaper |
| **Inf** (Inferentia) | AWS | running models |

Take the finished **Deep Learning AMIs**; the drivers are inside. New accounts have a limit of 0 for many of these types: request an increase in *Service Quotas* in good time. And switch them off: a large P instance costs more per day than a small server per year.

## Limits of your account

EC2 counts **vCPUs** per family and Region, for example "Running On-Demand Standard instances: 32 vCPUs", separately for Spot.

| Message | Meaning | Solution |
|---|---|---|
| `VcpuLimitExceeded` | **your** limit | request more in *Service Quotas* |
| `InsufficientInstanceCapacity` | **AWS** has no room there right now | another zone, another type, later |

## Practice

:::question Q1. How long before the end are you warned with Spot?
**Answer:** 2 minutes. The metadata and EventBridge show the notice.
:::

:::question Q2. Why allow several types with Spot?
**Answer:** Each type and zone is a separate pool. If one is empty, there is still room in another.
:::

:::question Q3. Which placement group for three database servers that should not fail together?
**Answer:** Spread, in addition distributed over zones.
:::

:::question Q4. Does a Savings Plan guarantee capacity?
**Answer:** No, only the price. For a guaranteed place, you need a Capacity Reservation.
:::

:::question Q5. What is the difference between VcpuLimitExceeded and InsufficientInstanceCapacity?
**Answer:** The first is the limit of your account, the second a lack of free hardware at AWS.
:::

:::exercise Video farm
2,000 videos per night, 10 minutes each on 4 vCPUs. By 6 o'clock everything must be ready. Design it cheaply.

**Solution**

Queue (SQS) with one message per video; Auto Scaling group with Spot, several C types with 4–8 vCPUs, all zones, scaled by the length of the queue; results to S3; the message is only deleted after the upload, so an interrupted video is automatically done again. 2,000 × 10 min = 333 hours → about 60 machines at the same time for 6 hours. From 4 o'clock on, allow On-Demand in addition if the queue is still long.
:::

:::exercise Which option?
(a) Oracle licence per physical core. (b) Black Friday, 100 servers must be there for certain. (c) A simulation in which 64 servers exchange data all the time.

**Solution**

(a) Dedicated Host. (b) On-Demand Capacity Reservation for these days. (c) Cluster placement group with EFA, all started at the same time.
:::

:::remember
- Spot: up to 90 % cheaper, 2 minutes' notice, only for what may be interrupted.
- Many types, state outside, save in between.
- Cluster = near, spread = apart, partition = groups.
- Reservation guarantees the place, Savings Plan the price.
- Request limits early.
:::
