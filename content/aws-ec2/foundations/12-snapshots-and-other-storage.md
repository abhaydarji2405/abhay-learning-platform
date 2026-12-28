# Snapshots, S3 and EFS

:::goals
- Back up disks with snapshots and restore them
- Automate backups
- Tell EBS, EFS and S3 apart
- Choose the right storage for a task
:::

## Snapshots

:::eli10 The photo of the drawing
Before you go on drawing, you take a photo of your picture. If you spoil something, you can draw it again from the photo. The second photo needs little space, because you only photograph the corners that have changed.
:::

A **snapshot** is a copy of an EBS disk at one moment. It lies in S3 storage and is valid for the whole Region, not only for one zone.

```bash
SNAP=$(aws ec2 create-snapshot --volume-id "$VOL" --description "before the update" --query SnapshotId --output text)
aws ec2 wait snapshot-completed --snapshot-ids "$SNAP"

aws ec2 create-volume --snapshot-id "$SNAP" --availability-zone eu-central-1b --volume-type gp3
```

- The first one contains all used blocks, each further one only the **changes**. You can nevertheless delete any of them; AWS keeps what the others still need.
- It shows the moment of the **start**. You can go on working while it is being completed.
- Costs about $0.05 per GB and month. The archive costs a quarter of that, but takes up to 72 hours to fetch.

How much do daily snapshots cost?

```js
const disk = 100, used = 60, changedPerDay = 2, days = 14, price = 0.05;
const stored = used + changedPerDay * (days - 1);
console.log(`${stored} GB instead of ${used * days} GB: $${(stored * price).toFixed(2)} per month`, `(disk of ${disk} GiB, ${used} used)`);
```

```text
86 GB instead of 840 GB: $4.30 per month (disk of 100 GiB, 60 used)
```

### Is the copy usable?

A snapshot is like pulling the plug: what was still in memory is missing. Databases such as PostgreSQL can deal with that (they repair themselves with their journal), as long as everything lies on **one** disk. With several disks, use `create-snapshots` for the whole instance, so that all are from the same moment. For complete safety, stop writing for a moment or use the tools of the database (`pg_dump`, `pg_basebackup`).

### First access is slow

A disk from a snapshot is ready at once, but the blocks are only fetched when they are first read. That makes a database sluggish at first. Remedies: read everything once (`sudo dd if=/dev/nvme1n1 of=/dev/null bs=1M`), pay for a guaranteed initialization rate, or *Fast Snapshot Restore* (expensive).

## Automatically

By hand, backups are forgotten. Two services do it by a schedule:

- **Data Lifecycle Manager**: simple rules for snapshots and images. "Every day at 3 o'clock, all disks with the tag `Backup=daily`, keep 14."
- **AWS Backup**: also for databases, EFS, S3; with copies in other Regions and accounts, and with locks against deletion.

```mermaid
flowchart LR
  V["Disk with tag Backup=daily"] -- "3:00" --> S1["Snapshot"]
  S1 -- "copy" --> R["Other Region"]
  S1 -- "after 14 days" --> X["is deleted"]
```

:::warning A backup is only one if it has been restored
Put a restore test in your calendar every three months. And keep one copy where an attacker with your password cannot delete it: in a separate account.
:::

## Three kinds of storage

:::eli10 Desk drawer, shared cupboard, warehouse
**EBS** is the drawer in your desk: fast and only for you. **EFS** is the cupboard in the corridor: everybody in the office puts folders in and takes them out. **S3** is a huge warehouse: you hand in a parcel, get a number, and with that number you can fetch it from anywhere.
:::

| | EBS | EFS | S3 |
|---|---|---|---|
| Kind | disk | shared folder | objects under a name |
| Attached to | one instance | thousands at the same time | everything, by HTTPS |
| Valid for | one zone | whole Region | whole Region (names worldwide) |
| Size | you order it | grows by itself | grows by itself |
| Price per GB (about) | $0.08 | $0.30, less for rarely used data | $0.023, archive much less |
| Speed | very fast | medium | first byte takes ~20–100 ms |
| For | system, database | shared files of old programs | pictures, backups, downloads, logs |

### EFS in short

```bash
sudo dnf install -y amazon-efs-utils
sudo mkdir /shared
sudo mount -t efs -o tls fs-0abc:/ /shared
```

The security group of EFS must allow port **2049** from your servers. For Windows and other needs, there is **FSx**.

### S3 in short

```bash
aws s3 cp backup.dump s3://my-shop-backups/2026-12-28/
aws s3 sync ./dist s3://my-shop-web --delete
aws s3 presign s3://my-shop-backups/2026-12-28/backup.dump --expires-in 600
```

- Uploads by users, videos and backups belong here, not on the disk of the server. Then servers are replaceable.
- By default, everything is private. Leave *Block Public Access* switched on; publish through CloudFront.
- Lifecycle rules move old things automatically into cheaper classes or delete them.
- The instance gets access through a role, without keys (volume 2, chapter 1).

## Which storage for what?

```mermaid
flowchart TD
  A{"What do you store?"} -- "system, database files" --> B["EBS gp3"]
  A -- "pictures, videos, backups, logs" --> C["S3"]
  A -- "same folder on several servers" --> D["EFS"]
  A -- "temporary, must be extremely fast" --> E["Instance store"]
  A -- "short-lived, shared data" --> F["Redis"]
```

## Practice

:::question Q1. Is a snapshot bound to a zone?
**Answer:** No, it is valid in the whole Region. From it you can create disks in any zone, and copy it to other Regions.
:::

:::question Q2. You delete the oldest snapshot. Are the newer ones broken?
**Answer:** No. AWS keeps all blocks that newer ones still need.
:::

:::question Q3. Where do pictures uploaded by users belong?
**Answer:** Into S3. Then all servers see them, and no server is irreplaceable.
:::

:::question Q4. When is EFS the right choice?
**Answer:** When several servers at the same time need normal files in the same folder.
:::

:::question Q5. Why is a database slow right after restoring from a snapshot?
**Answer:** The blocks are only fetched from S3 at the first access.
:::

:::exercise Backup plan
A shop with a PostgreSQL on EC2. At most one hour of data may be lost, and it must be back within two hours. Design a plan.

**Solution**

Snapshots every hour (Data Lifecycle Manager), keep 24 hourly and 14 daily ones; in addition, a `pg_dump` every night to S3 in another account, with a lock against deletion. Even better: continuous archiving of the journal (WAL) to S3, then only minutes are lost. Practise the restore quarterly with a stopwatch. Or use RDS, which does all that.
:::

:::exercise Move to another Region
How do you bring an instance from Frankfurt to Ireland?

**Solution**

Create an image (AMI) → `copy-image` to `eu-west-1` → start there from the new image, with a new security group, new network and possibly a new key pair, because all of these belong to the Region → test → change DNS → clean up the old one.
:::

:::remember
- Snapshot = photo of a disk, only changes, valid for the Region.
- Automate, copy into another account, practise restoring.
- EBS: one server. EFS: many servers. S3: everything else.
- User files and backups belong in S3.
:::
