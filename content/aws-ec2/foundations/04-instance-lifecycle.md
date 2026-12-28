# The Life of an Instance

:::goals
- Know all states and what they cost
- Tell stop, reboot, hibernate and terminate apart
- Know what survives and what is lost
- Protect against accidental deletion
:::

## The states

:::eli10 The rented flat
**Running**: you live there, and the rent counts. **Stopped**: you are on holiday. You pay no rent, but the storage for your furniture still costs something, and next time you may get another flat. **Terminated**: you have moved out. The flat is cleared, and there is no way back.
:::

```mermaid
stateDiagram-v2
  [*] --> pending: launch
  pending --> running
  running --> running: reboot
  running --> stopping: stop or hibernate
  stopping --> stopped
  stopped --> pending: start
  running --> shutting_down: terminate
  stopped --> terminated: terminate
  shutting_down --> terminated
  terminated --> [*]
```

| State | Instance costs? | Disk (EBS) costs? |
|---|---|---|
| `pending` | no | yes |
| `running` | **yes**, per second, at least 60 seconds | yes |
| `stopping` | no (yes, while hibernating) | yes |
| `stopped` | no | **yes** |
| `shutting-down`, `terminated` | no | only disks that were kept |

A public Elastic IP costs in every state.

## Reboot, stop, hibernate, terminate

| | Reboot | Stop + start | Hibernate + start | Terminate |
|---|---|---|---|---|
| Comparable to | restart button | switch off, on | close the laptop lid | throw away |
| Private IP | same | same | same | gone |
| Public IP | same | **new** | **new** | gone |
| Elastic IP | same | same | same | free again, still costs |
| Memory (RAM) | empty | empty | **kept** | gone |
| EBS disk | kept | kept | kept | root disk deleted |
| Instance store | kept | **lost** | **lost** | lost |
| Physical computer | same | usually another one | usually another one | – |

```bash
aws ec2 stop-instances  --instance-ids "$ID"
aws ec2 start-instances --instance-ids "$ID"
aws ec2 reboot-instances --instance-ids "$ID"
aws ec2 terminate-instances --instance-ids "$ID"
```

:::tip The oldest trick
If the *system status check* is red (AWS has a problem with the hardware), **stop + start** helps: your instance moves to another computer. A reboot does not help, because it stays on the same one.
:::

If a stop takes for ever: *Force stop*, as a last resort. The system then does not get the chance to write everything to the disk.

## Hibernating

The content of the memory is written to the disk, and at the next start your programs continue exactly where they were. Useful for things that take long to warm up. Conditions: it must be switched on **at launch**, the root disk is encrypted and large enough for the memory, and the type supports it. For normal servers, you rarely need it.

## What happens to the disks?

When terminating:

- **Root disk**: is deleted (`DeleteOnTermination = true` is the default).
- **Additional disks**: stay by default, and continue to cost.

Whoever wants to keep the root disk switches that off:

```bash
aws ec2 modify-instance-attribute --instance-id "$ID" \
  --block-device-mappings '[{"DeviceName":"/dev/xvda","Ebs":{"DeleteOnTermination":false}}]'
```

## Protection against accidents

- **Termination protection**: the instance cannot be deleted until you switch this off. For everything important.
- **Stop protection**: the same for stopping.

```bash
aws ec2 modify-instance-attribute --instance-id "$ID" --disable-api-termination
```

It does not protect against `sudo shutdown -h now` from the inside. What happens then is decided by *shutdown behavior*: `stop` (default) or `terminate`.

## Status checks

Three lamps, checked every minute:

| Check | Tests | Red? |
|---|---|---|
| **System** | electricity, network, hardware of AWS | stop + start, or wait |
| **Instance** | is your operating system reachable? | look into the log, reboot, repair |
| **EBS** | can the disk be reached? | stop + start, or replace the disk |

By default, AWS moves many instance types automatically to healthy hardware if the system check fails (*simplified automatic recovery*). ID, addresses and EBS disks remain; the content of the memory is lost.

```bash
aws ec2 describe-instance-status --instance-ids "$ID"
aws ec2 get-console-output --instance-id "$ID" --latest --output text | tail -30
```

The console output is the "screen" of the server. It shows even what happened before the network worked.

Sometimes AWS announces **scheduled events**: "The computer will be switched off on the 14th." Look at *Events* in the console and stop + start before the date.

## Saving money by switching off

A test server that runs only 10 hours on 5 days:

```js
const weekly = (hours) => hours;
const always = 24 * 7, office = 10 * 5;
console.log(`${weekly(office)} of ${always} hours: ${Math.round((1 - office / always) * 100)} % saved`);

const month = { instance: 0.0832 * 730, disk: 50 * 0.08 };                   // t3.large and 50 GB, example prices
console.log("always on: $" + (month.instance + month.disk).toFixed(2), " office hours: $" + (month.instance * office / always + month.disk).toFixed(2));
```

```text
50 of 168 hours: 70 % saved
always on: $64.74  office hours: $22.08
```

**EventBridge Scheduler** can call "stop instances" and "start instances" at fixed times, without a server of its own.

## Practice

:::question Q1. Do you pay for a stopped instance?
**Answer:** Not for the computer, but for its EBS disks and for an Elastic IP.
:::

:::question Q2. Which address changes when you stop and start?
**Answer:** The normal public one. The private one and an Elastic IP remain.
:::

:::question Q3. When does stop + start help more than a reboot?
**Answer:** When the hardware has a problem, because the instance then usually moves to another computer.
:::

:::question Q4. What happens to the root disk when terminating?
**Answer:** By default, it is deleted. Additional disks stay.
:::

:::question Q5. What does hibernate keep that stop does not?
**Answer:** The content of the memory, and with it the running programs.
:::

:::exercise What is still there?
An instance has a file in `/home`, a file on the instance store, a running program and a normal public IP. What is left after (a) reboot, (b) stop + start?

**Solution**

(a) Both files and the IP. The program only if it starts automatically (`systemctl enable`). (b) The file in `/home`. The instance store is empty, the IP is new, and the program again only with automatic start.
:::

:::exercise The strange bill
Somebody terminated all instances in March and nevertheless pays $24 a month. What do you look for?

**Solution**

Additional EBS disks that were kept (300 GB × $0.08 = $24), snapshots, Elastic IPs, load balancers, NAT gateways, in **all** Regions. The *Cost Explorer*, grouped by *Usage type* and *Region*, shows it.
:::

:::remember
- `running` costs; `stopped` costs only disks and Elastic IPs.
- Reboot: same computer. Stop + start: usually a new one, and a new public IP.
- Terminate is final; the root disk goes too.
- Protect important things against deletion.
- System check red → stop + start.
:::
