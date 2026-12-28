# Backups and Recovery

:::goals
- Decide how much loss and downtime is acceptable
- Survive the failure of a server, a zone and a Region
- Protect backups against deletion
- Practise the emergency
:::

## Two questions

:::eli10 The homework
Your laptop falls into the bath. First question: how old is your last copy? If you copied yesterday evening, today's work is gone. Second question: how long does it take until you can go on writing? That depends on whether a second laptop is ready.
:::

- **RPO** (*recovery point objective*): how much data may be lost **at most**? The age of the last copy.
- **RTO** (*recovery time objective*): how long may it be down **at most**?

```mermaid
flowchart LR
  B["Last backup 14:00"] -- "lost: RPO" --> F["Failure 14:40"] -- "down: RTO" --> R["Works again 15:30"]
```

Ask the people who pay: "What does an hour of downtime cost? What does a lost hour of orders cost?" Zero is possible, but expensive.

## What can fail?

| What | How often | Protection |
|---|---|---|
| a program | weekly | systemd, container restart |
| an instance | rarely | Auto Scaling group, replaceable servers |
| a disk | rarely | snapshots |
| a **person** deletes something | more often than you think | versions, backups, protection against deletion |
| a zone | every few years | two or three zones |
| a Region | very rarely | copies in another Region |
| an attacker with your keys | – | backups in **another account** |

Most data is lost not because of technology, but because of people. Copies in two zones do not help: a wrong `DELETE` is copied to the second zone within milliseconds.

## Four levels for the whole system

| Level | Second Region contains | RTO | Costs |
|---|---|---|---|
| **Backup and restore** | only copies | hours | very low |
| **Pilot light** | database runs, servers off | ~10–60 min | low |
| **Warm standby** | everything, but small | minutes | medium |
| **Active-active** | everything, full size | ~0 | double, complicated |

For most companies: two or three zones in one Region, plus backups in a second Region.

## The building blocks

**Instances**: image + launch template + code in Git. Nothing to back up, only to recreate.

**EBS**: snapshots by schedule, with a copy:

```bash
aws ec2 copy-snapshot --source-region eu-central-1 --source-snapshot-id "$SNAP" \
  --region eu-west-1 --encrypted --kms-key-id alias/backup
```

**RDS**: automatic backups with *point-in-time recovery*: back to any second of the last days (up to 35):

```bash
aws rds restore-db-instance-to-point-in-time --source-db-instance-identifier shop \
  --target-db-instance-identifier shop-rescue --restore-time 2026-12-28T13:59:00Z
```

It always creates a **new** database next to the old one. From it, you fetch the lost rows, or switch over.

**S3**: switch on *versioning*. Then deleting only puts a marker on top, and the old version is still there.

**AWS Backup** brings everything together in one plan: every hour, day, month; how long to keep; copies to another Region and account.

### How many copies?

Many recent ones, few old ones:

```js
function keep(dates, { daily = 7, weekly = 4, monthly = 3 }) {
  const kept = new Map(), newestFirst = dates.toSorted().reverse();
  const take = (name, count, group) => {
    const seen = new Set();
    for (const d of newestFirst) { const g = group(d); if (!seen.has(g) && seen.size < count) { seen.add(g); kept.set(d, [...(kept.get(d) ?? []), name]); } }
  };
  const week = (d) => { const t = new Date(d); t.setUTCDate(t.getUTCDate() - (t.getUTCDay() + 6) % 7); return t.toISOString().slice(0, 10); };
  take("day", daily, (d) => d); take("week", weekly, week); take("month", monthly, (d) => d.slice(0, 7));
  return kept;
}
const dates = Array.from({ length: 120 }, (_, i) => new Date(Date.UTC(2026, 7, 31 + i)).toISOString().slice(0, 10));
const kept = keep(dates, {});
console.log(`${kept.size} of ${dates.length} kept`);
for (const [d, why] of [...kept].slice(0, 3).concat([...kept].slice(-2))) console.log(d, why.join(", "));
```

```text
11 of 120 kept
2026-12-28 day, week, month
2026-12-27 day, week
2026-12-26 day
2026-11-30 month
2026-10-31 month
```

## Protecting the backups

:::eli10 The spare key
If the spare key hangs right next to the front door, it helps the burglar as well.
:::

- **3-2-1**: three copies, in two different places or kinds, one of them far away and separate.
- An own AWS **account** only for backups. Production may write into it, but not delete.
- **Vault Lock** (AWS Backup) and **Object Lock** (S3): nobody can delete for a set time, not even the administrator.
- Encryption with an own key. And think of the key: a copy without a key is worthless.

## Restoring

A backup nobody has ever restored is a hope, not a backup. Write a **runbook**, step by step, so that somebody who is woken up at 3 o'clock can follow it:

```text noout
DATABASE LOST OR DAMAGED
1. Set the maintenance page: ALB rule 1 → fixed response 503
2. Note the exact time of the damage: ________ (CloudTrail, app log)
3. Restore to one minute before: aws rds restore-db-instance-to-point-in-time …
4. Wait (last test: 22 minutes for 80 GB)
5. Attach security group sg-db. Check: SELECT max(created_at) FROM orders;
6. Change the secret shop/api to the new address, instance refresh
7. Test order. Remove the maintenance page
8. Do NOT delete the old database
```

### Practising

- **Quarterly**: restore the database into a separate network and count the rows.
- **Twice a year**: switch off a zone. The **AWS Fault Injection Service** does that in a controlled way.
- **Yearly**: build everything in an empty account from Git and backups.

Take the time with each one. The measured time is your real RTO.

## Practice

:::question Q1. What does RPO mean?
**Answer:** How much data may be lost at most, measured in time since the last copy.
:::

:::question Q2. Why does a second zone not replace a backup?
**Answer:** Mistakes are copied immediately. Whoever deletes a table deletes it in both zones.
:::

:::question Q3. What does point-in-time recovery do?
**Answer:** It restores a database to a freely chosen second, into a new instance.
:::

:::question Q4. Why keep backups in another account?
**Answer:** An attacker or a mistake with full rights in the main account cannot delete them there.
:::

:::question Q5. How do you find out your real RTO?
**Answer:** By practising and taking the time.
:::

:::exercise Choose a level
(a) Blog of a club. (b) Online shop with $2,000 turnover per hour. (c) Emergency call centre.

**Solution**

(a) Daily snapshots, restoring by hand: RPO 24 h, RTO one day. (b) Two zones with RDS Multi-AZ, point-in-time recovery (RPO 5 min), backups in a second Region, practised runbook (RTO under 1 h). (c) Active-active in two Regions, with independent alternatives such as the telephone network.
:::

:::exercise The wrong DELETE
At 11:20 somebody runs `DELETE FROM customers` without `WHERE`. It is noticed at 11:50. New orders have been coming in all the time. What do you do?

**Solution**

Maintenance page or at least stop writing to `customers`. Restore RDS to 11:19 **as a second database**. Export only the table `customers` from there (`pg_dump -t customers`) and insert it into the production one, so that the new orders of the last 30 minutes are kept. Afterwards: take away the right for `DELETE` by hand, use transactions, second pair of eyes.
:::

:::remember
- RPO = lost data, RTO = downtime. Decide them first.
- Servers are recreated, data is backed up.
- Several zones against failures, backups against people.
- Backups in another account, locked against deletion.
- Only practised recovery counts.
:::
