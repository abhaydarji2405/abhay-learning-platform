# Disks: EBS Volumes

:::goals
- Know what EBS is and how it differs from the local disk
- Choose the right volume type
- Attach, format and enlarge a disk
- Understand IOPS and throughput
:::

## The disk on the cable

:::eli10 The external hard drive
**EBS** (*Elastic Block Store*) is like an external hard drive. It does not sit inside the computer but is connected by a cable. If the computer breaks, you plug the drive into another one, and all your files are still there.
:::

A disk is called a **volume**. It

- lies in **one** zone and can only be attached there,
- is kept several times within the zone, so that a broken device does no harm,
- costs by **size**, no matter how much of it is full, and also when the instance is stopped,
- is normally attached to one instance (an instance can have several).

```mermaid
flowchart LR
  subgraph Z["Zone a"]
    I["Instance"] --- R["Root volume 8 GiB: system"]
    I --- D["Data volume 100 GiB: database"]
  end
  D -. "snapshot" .-> S[("S3: copy for the whole Region")]
  S -. "new volume" .-> E["Volume in zone b"]
```

## Two numbers for speed

:::eli10 The supermarket
**IOPS** = how many customers can pay per second. **Throughput** = how many full trolleys go through per second. Many people with one yoghurt each: you need many tills. A few people with full trolleys: you need a wide door.
:::

- **IOPS**: read and write operations per second. Important for databases, many small accesses.
- **Throughput** (MiB/s): amount per second. Important for videos, logs, backups.

## The types

| Type | Kind | Size | Max. IOPS | Max. throughput | For |
|---|---|---|---|---|---|
| **gp3** | SSD | 1 GiB–64 TiB | 80,000 | 2,000 MiB/s | **nearly everything** |
| gp2 | SSD, old | 1 GiB–16 TiB | 16,000 | 250 MiB/s | change to gp3 |
| **io2** | SSD, guaranteed | 4 GiB–64 TiB | 256,000 | 4,000 MiB/s | critical databases |
| st1 | hard disk | 125 GiB–16 TiB | 500 | 500 MiB/s | large logs, one after the other |
| sc1 | hard disk | 125 GiB–16 TiB | 250 | 250 MiB/s | rarely needed data |

`st1` and `sc1` cannot be the root disk.

**gp3** always contains 3,000 IOPS and 125 MiB/s, no matter how small the disk is. You can buy more separately. With the old **gp2**, speed depended on the size (3 IOPS per GiB). Changing from gp2 to gp3 works while running and saves about 20 %.

```js
function gp3({ gib, iops = 3000, throughput = 125 }) {                     // example prices for Virginia
  return gib * 0.08 + Math.max(0, iops - 3000) * 0.005 + Math.max(0, throughput - 125) * 0.04;
}
console.log("100 GiB:              $" + gp3({ gib: 100 }).toFixed(2), "per month");
console.log("100 GiB, 6000 IOPS:   $" + gp3({ gib: 100, iops: 6000 }).toFixed(2));
console.log("500 GiB, 500 MiB/s:   $" + gp3({ gib: 500, throughput: 500 }).toFixed(2));
```

```text
100 GiB:              $8.00 per month
100 GiB, 6000 IOPS:   $23.00
500 GiB, 500 MiB/s:   $55.00
```

:::note The instance limits too
Every instance type has its own limit towards EBS. A fast disk on a small instance is like a fire hose on a garden tap. Look for *EBS bandwidth* in the table of types.
:::

## Attaching an additional disk

```bash
VOL=$(aws ec2 create-volume --availability-zone eu-central-1a --size 20 --volume-type gp3 --encrypted \
  --query VolumeId --output text)
aws ec2 wait volume-available --volume-ids "$VOL"
aws ec2 attach-volume --volume-id "$VOL" --instance-id "$ID" --device /dev/sdf
```

Then on the instance. A new disk is like an empty sheet of paper without lines; it first needs a **file system**:

```bash
lsblk                                   # which disks are there?
```

```text noout
NAME          MAJ:MIN RM  SIZE RO TYPE MOUNTPOINTS
nvme0n1       259:0    0    8G  0 disk
├─nvme0n1p1   259:1    0    8G  0 part /
nvme1n1       259:5    0   20G  0 disk
```

```bash
sudo file -s /dev/nvme1n1               # "data" = empty. If something else appears: STOP
sudo mkfs -t xfs /dev/nvme1n1           # deletes everything on it!
sudo mkdir /data && sudo mount /dev/nvme1n1 /data

UUID=$(sudo blkid -s UUID -o value /dev/nvme1n1)
echo "UUID=$UUID /data xfs defaults,nofail 0 2" | sudo tee -a /etc/fstab
sudo mount -a && df -h /data
```

`/etc/fstab` attaches the disk again after each restart. `nofail` is important: without it, the server does not start if the disk is missing.

:::warning mkfs deletes
Never run `mkfs` on a disk with data, such as one you have created from a snapshot. Just mount that one.
:::

## Enlarging, while running

```bash
aws ec2 modify-volume --volume-id "$VOL" --size 50
```

Then on the instance, tell the system about the new space:

```bash
sudo growpart /dev/nvme0n1 1            # only if there is a partition (root disk)
sudo xfs_growfs -d /                    # xfs (Amazon Linux)
sudo resize2fs /dev/nvme0n1p1           # ext4 (Ubuntu)
df -h
```

- Only larger, never smaller. To shrink: a new small disk, copy, exchange.
- Type, IOPS and throughput can also be changed while running.
- Up to four changes per volume within 24 hours, one after the other.

## The local disk: instance store

:::eli10 The whiteboard in the hotel room
Some hotel rooms have a whiteboard. It is right there and very quick to use. But when you leave, it is wiped. Whoever writes their only copy of the homework on it has bad luck.
:::

Types with a `d` in the name (such as `m7gd`) have fast SSDs directly in the computer. They are included in the price and extremely fast, but **everything is lost** with stop, hibernate, terminate or a hardware failure. Only a reboot leaves it alone.

Good for: temporary files, caches, sorting, databases that keep several copies on several servers.

| | EBS | Instance store |
|---|---|---|
| Survives stop | yes | **no** |
| Enlarge | yes | no |
| Snapshot | yes | no |
| Speed | good to very good | excellent |

## Encryption

Tick *encrypted*, that is all. There is no loss of speed that you would notice. Switch it on for the whole Region, so that nobody forgets it:

```bash
aws ec2 enable-ebs-encryption-by-default
```

An existing unencrypted disk cannot be switched over. Way: snapshot → copy with encryption → new disk.

## One disk for several?

- **Multi-Attach** (only io1/io2): several instances in one zone. But a normal file system breaks if two write at the same time. For special cluster software only.
- For shared files, take **EFS** (next chapter) or S3.

## Practice

:::question Q1. Can a disk from zone a be attached to an instance in zone b?
**Answer:** Not directly. Create a snapshot and from it a new disk in zone b.
:::

:::question Q2. What is the difference between IOPS and throughput?
**Answer:** IOPS is the number of accesses per second, throughput the amount of data per second.
:::

:::question Q3. Which type do you take if you do not know?
**Answer:** gp3.
:::

:::question Q4. When is data on the instance store lost?
**Answer:** With stop, hibernate, terminate and hardware failure. Not with a reboot.
:::

:::question Q5. Why does df still show the old size after enlarging?
**Answer:** Only the disk is larger. The partition and the file system must be enlarged as well (`growpart`, then `xfs_growfs` or `resize2fs`).
:::

:::exercise The disk is full
"No space left on device." How do you proceed?

**Solution**

`df -h` (which disk?), `sudo du -xh / --max-depth=2 | sort -h | tail` (what takes the space?). Often it is logs, old Docker images (`docker system prune`) or packages. Delete them. If you really need more: enlarge while running. Then set an alarm at 80 %. If `df -h` shows space but it still does not work: `df -i`, perhaps too many tiny files.
:::

:::exercise Move the database
A PostgreSQL with 40 GB lies on the root disk. Why is an own disk better, and how do you move it?

**Solution**

Own disk: separate snapshots, own size and speed, the system does not break if the data fills up, and it is easy to attach to a new server. Way: attach a gp3 disk, format, mount it as `/data`; stop PostgreSQL; `sudo rsync -a` to `/data`; change `data_directory`; start; test; then delete the old folder. Make a snapshot first.
:::

:::remember
- EBS = network disk in one zone, survives stop.
- gp3 for nearly everything; 3,000 IOPS and 125 MiB/s included.
- New: format, mount, `fstab` with `nofail`.
- Larger yes, smaller no.
- Instance store: fast, but wiped after a stop.
:::
