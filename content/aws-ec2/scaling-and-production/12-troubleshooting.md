# Troubleshooting

:::goals
- Search systematically instead of guessing
- Solve the 20 most frequent problems
- Rescue an instance that no longer starts
- Learn from mistakes
:::

## Like a doctor

:::eli10 The lamp does not work
The lamp stays dark. A bad electrician immediately tears open the wall. A good one asks: Is the plug in? Does the bulb work in another lamp? Is there electricity in the other rooms? With three questions, they know where to look.
:::

The method:

1. **What exactly** happens? Read the message, word for word.
2. **Since when**, and what was changed just before? (CloudTrail, deployment)
3. **Whom** does it hit: everybody, one server, one zone?
4. **Halve**: does it work from the inside (`curl localhost`)? Then the problem is in front of it.
5. Change **one** thing, look, only then the next one.

```mermaid
flowchart TD
  A["Does not answer"] --> B{"Status checks?"}
  B -- "system red" --> B1["Stop + start"]
  B -- "instance red" --> B2["Console output, rescue disk"]
  B -- "3/3 green" --> C{"Inside: curl localhost?"}
  C -- no --> C1["Program: systemctl, journalctl, port"]
  C -- yes --> D{"From another server in the VPC?"}
  D -- no --> D1["Security group, 127.0.0.1 instead of 0.0.0.0"]
  D -- yes --> E["Public IP, route, DNS, load balancer"]
```

## Connecting

| Sign | Cause | Solution |
|---|---|---|
| `Connection timed out` | security group, no public IP, no route | chapters 8, 9 in volume 1 |
| `Connection refused` | program is not running or listens on another port | `ss -ltnp` |
| `Permission denied (publickey)` | wrong user or key | `ec2-user`, `ubuntu` |
| instance missing in the Session Manager | role, agent, no way out to AWS | attach the policy, wait 5 minutes, check NAT or endpoints |
| public IP has changed | stop + start | Elastic IP |

## Starting

| Sign | Cause | Solution |
|---|---|---|
| `InsufficientInstanceCapacity` | AWS has no room in this zone | another zone or type |
| `VcpuLimitExceeded` | your limit | Service Quotas |
| `UnauthorizedOperation` | rights | decode the message: `aws sts decode-authorization-message` |
| goes immediately from `pending` to `terminated` | disk limit, encrypted snapshot without key rights | `StateReason` in `describe-instances` |
| user data does nothing | first line, error in the script | `/var/log/cloud-init-output.log` |
| `exec format error` | wrong architecture | ARM ↔ x86 |

## Running

| Sign | Cause | Solution |
|---|---|---|
| slow, CPU low | credits empty, disk limit, waiting for the database | `CPUCreditBalance`, `iostat -x 1`, traces |
| process disappears | memory full, the kernel killed it | `dmesg -T \| grep -i oom`, larger or repair the leak |
| `No space left on device` | logs, Docker, old packages | `du`, `docker system prune`, enlarge |
| space is free but the error stays | inodes used up | `df -i`, many tiny files |
| `df` shows full, `du` finds nothing | deleted file is still open | `sudo lsof +L1`, restart the program |
| `Too many open files` | connections are not closed, limit too low | `LimitNOFILE=65535` in systemd |
| time is wrong, signatures invalid | clock | `chronyc tracking` |

The first 60 seconds on a sick server:

```bash
uptime                          # load: compared to the number of CPUs
free -m                         # "available" is what counts
df -h; df -i                    # disk, inodes
top -b -n1 | head -20           # who needs what?
sudo dmesg -T | tail -20        # kernel: OOM, disk errors
sudo ss -ltnp                   # who listens where?
ss -s                           # number of connections
iostat -x 1 3                   # disk (package sysstat)
journalctl -p err --since "1 hour ago"
```

Interpreting the load:

```js
function interpret({ load, cpus, availableMb, totalMb, diskPercent, ioWait }) {
  const found = [];
  if (load / cpus > 1.5) found.push(ioWait > 20 ? "waits for the disk" : "too little CPU");
  if (availableMb / totalMb < 0.1) found.push("memory is nearly full");
  if (diskPercent > 90) found.push("disk is nearly full");
  return found.length ? found : ["nothing striking: look at database, network, foreign services"];
}
console.log(interpret({ load: 7.8, cpus: 2, availableMb: 900, totalMb: 1900, diskPercent: 40, ioWait: 45 }));
console.log(interpret({ load: 0.3, cpus: 2, availableMb: 80, totalMb: 1900, diskPercent: 96, ioWait: 1 }));
console.log(interpret({ load: 0.2, cpus: 2, availableMb: 1200, totalMb: 1900, diskPercent: 50, ioWait: 0 }));
```

```text
[ 'waits for the disk' ]
[ 'memory is nearly full', 'disk is nearly full' ]
[ 'nothing striking: look at database, network, foreign services' ]
```

## It no longer starts

"Instance status check" stays red, no login possible. First look at the screen:

```bash
aws ec2 get-console-output --instance-id "$ID" --latest --output text | tail -50
aws ec2 get-console-screenshot --instance-id "$ID" --query ImageData --output text | base64 -d > screen.jpg
```

Frequent causes: a wrong line in `/etc/fstab` (without `nofail`), a full disk, a broken kernel update, a firewall in the system (`ufw`) without SSH.

With the **EC2 Serial Console**, you get in as if by keyboard and screen, even without a network. It must be allowed in the account beforehand, and a user with a password must exist.

### The rescue operation

:::eli10 Changing the bed
The patient cannot get up. So you bring them into the bed of a healthy room, treat them there, and bring them back.
:::

```mermaid
flowchart LR
  A["Stop the sick instance"] --> B["Snapshot!"] --> C["Detach the root disk"] --> D["Attach it to a helper as a second disk"]
  D --> E["Mount, repair, unmount"] --> F["Attach it again as /dev/xvda"] --> G["Start"]
```

```bash
# on the helper, in the same zone
lsblk
sudo mount -o nouuid /dev/nvme1n1p1 /mnt          # nouuid: both disks come from the same image (xfs)
sudo nano /mnt/etc/fstab
sudo tail -50 /mnt/var/log/messages
sudo umount /mnt
```

`EC2Rescue` and the automation `AWSSupport-ExecuteEC2Rescue` do much of this automatically. If your servers are replaceable, you do not need all of that: delete it, the group starts a new one.

## Load balancer and scaling

| Sign | Look at |
|---|---|
| 502 sporadically | keep-alive (65 s), crashes |
| 502 always | port, app dead, protocol HTTP ↔ HTTPS |
| 503 | target group empty or all unhealthy |
| 504 | slow queries, app blocks |
| servers are constantly replaced | tab *Activity*, grace period, start log |

## After the fire: the report

A short text without blame. Not "Bo made a mistake", but "How could a mistake of this kind take everything down?"

1. What did users notice, from when to when?
2. Timeline: noticed, understood, repaired.
3. Causes: ask "Why?" five times.
4. What was good? What was luck?
5. Three measures, each with a name and a date.

## Practice

:::question Q1. What is the difference between "timed out" and "refused"?
**Answer:** With *timed out*, the packet gets no answer, usually firewall or route. With *refused*, the computer answers, but no program is listening.
:::

:::question Q2. It works with curl on the server, but not from outside. What do you check?
**Answer:** Whether the program listens on `0.0.0.0` instead of `127.0.0.1`, then security group, public IP and route.
:::

:::question Q3. A program disappears again and again without a message in its log. Why?
**Answer:** Probably the kernel killed it because memory was full. `dmesg` shows "Out of memory: Killed process".
:::

:::question Q4. df says full, du finds only half. Why?
**Answer:** A deleted file is still held open by a program. The space becomes free only when it ends.
:::

:::question Q5. Why change only one thing at a time?
**Answer:** Otherwise you do not know what helped, and perhaps you have built in a new mistake.
:::

:::exercise Case 1
Since this morning, nobody can reach the site. Status checks 3/3. `curl localhost` on the server works. The security group is right. Yesterday evening, the server was stopped and started to change the type.

**Solution**

Stop + start gave it a new public address, and the DNS still points to the old one. At once: change the A record. Permanently: Elastic IP or load balancer.
:::

:::exercise Case 2
The API answers for exactly 6 hours, then nothing works any more until you restart it. CPU low, memory normal, log: "timeout exceeded when trying to connect".

**Solution**

The database pool is used up: somewhere, a connection is not given back, for example in an error branch without `finally`. Each error loses one, and after 6 hours all 10 are gone. Prove it: `SELECT state, count(*), max(now() - state_change) FROM pg_stat_activity GROUP BY 1` shows old connections "idle in transaction" or "idle". Repair the code, and in addition set `idle_in_transaction_session_timeout`.
:::

:::remember
- Read, since when, halve, one change.
- Timed out: network. Refused: program. Denied: key.
- First 60 seconds: load, memory, disk, dmesg, ports.
- System check red: stop + start. Does not boot: rescue disk or replace.
- Write reports without blame.
:::
