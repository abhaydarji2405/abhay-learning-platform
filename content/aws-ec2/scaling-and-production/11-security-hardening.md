# Security Hardening

:::goals
- Protect an EC2 environment in layers
- Close the most common holes
- Recognise attacks with GuardDuty and others
- Know what to do in an emergency
:::

## Many doors

:::eli10 The castle
A castle does not have just one wall. First comes the moat, then the wall, then the gate with guards, then the tower with the treasure in a chest. If somebody gets over the moat, they are still far from the treasure. That is called **defence in depth**.
:::

```mermaid
flowchart LR
  A["Internet"] --> B["CloudFront, WAF, Shield"] --> C["Load balancer, TLS"] --> D["Private subnet, security group"] --> E["Instance: patched, small role, IMDSv2"] --> F["Data: encrypted, own user"]
  G["CloudTrail, GuardDuty watch"] -.-> B
  G -.-> D
  G -.-> F
```

## How attackers really get in

1. **Stolen access keys** from Git, laptops, logs.
2. **Open ports**: databases, administration pages.
3. **Holes in the web app**: SSRF, injection, unpatched frameworks.
4. **Phishing**: a password without a second factor.
5. **Public** buckets, snapshots, images.

What they usually want: calculate cryptocurrency on large instances (your bill!), steal data, encrypt and blackmail.

## The list for the account

- [ ] root: passkey or MFA, no access keys, e-mail address of a group
- [ ] people through **IAM Identity Center** with MFA, no IAM users
- [ ] no permanent access keys; CI through OIDC
- [ ] separate accounts: production, test, backups, logs (**AWS Organizations**)
- [ ] **CloudTrail** in all Regions, into the log account
- [ ] forbid unused Regions with a *service control policy*
- [ ] budget and cost anomaly detection: often the first sign of a burglary

## The list for the network

- [ ] servers and databases in private subnets
- [ ] only the load balancer has a public address
- [ ] security groups that refer to each other, no `0.0.0.0/0` except 80/443
- [ ] no port 22 and 3389; Session Manager instead
- [ ] WAF rules: known attacks, limit per address, bots
- [ ] VPC Flow Logs switched on
- [ ] outbound only what is necessary, for particularly sensitive systems

A small checker for rules, as **AWS Config** or `aws ec2 describe-security-groups` could feed it:

```js
const SENSITIVE = { 22: "SSH", 3389: "RDP", 5432: "PostgreSQL", 3306: "MySQL", 6379: "Redis", 27017: "MongoDB", 9200: "OpenSearch" };
function check(groups) {
  return groups.flatMap((g) => g.IpPermissions.flatMap((p) => {
    const world = [...(p.IpRanges ?? []).map((r) => r.CidrIp), ...(p.Ipv6Ranges ?? []).map((r) => r.CidrIpv6)].some((c) => c === "0.0.0.0/0" || c === "::/0");
    if (!world) return [];
    if (p.IpProtocol === "-1") return [`${g.GroupName}: EVERYTHING is open to the world`];
    return Object.entries(SENSITIVE).filter(([port]) => port >= p.FromPort && port <= p.ToPort).map(([port, name]) => `${g.GroupName}: ${name} (${port}) is open to the world`);
  }));
}
console.log(check([
  { GroupName: "lb", IpPermissions: [{ IpProtocol: "tcp", FromPort: 443, ToPort: 443, IpRanges: [{ CidrIp: "0.0.0.0/0" }] }] },
  { GroupName: "db", IpPermissions: [{ IpProtocol: "tcp", FromPort: 5000, ToPort: 6000, IpRanges: [{ CidrIp: "0.0.0.0/0" }] }] },
  { GroupName: "old", IpPermissions: [{ IpProtocol: "-1", Ipv6Ranges: [{ CidrIpv6: "::/0" }] }] },
]));
```

```text
[
  'db: PostgreSQL (5432) is open to the world',
  'old: EVERYTHING is open to the world'
]
```

## The list for the instance

- [ ] **IMDSv2 only**, hop limit as small as possible
- [ ] small role: exact actions, exact resources
- [ ] all disks encrypted, as the default for the Region
- [ ] image from a trustworthy source, rebuilt weekly
- [ ] security updates: **Patch Manager**, or replacing the servers with a new image
- [ ] programs do not run as root; systemd or container limits
- [ ] secrets in Secrets Manager, never in user data, image or Git
- [ ] termination protection for what must not disappear

Updates on Amazon Linux 2023: new packages come in dated versions, so an update is repeatable:

```bash
sudo dnf check-release-update
sudo dnf upgrade --releasever=latest
```

Without `--releasever`, the server stays on the version of its image, and no newer packages appear. After a kernel update, a restart is necessary; `needs-restarting -r` tells you.

## Encryption

| Where | How |
|---|---|
| on the way | TLS: browser → load balancer, app → database (`sslmode=verify-full`) |
| on the disk | EBS, RDS, S3 with **KMS** |
| the key | KMS: nobody ever sees it, every use is recorded |

An own KMS key (*customer managed*, $1 per month) has the advantage that you decide who may use it, and that you can share encrypted snapshots with other accounts.

## The guards

| Service | Task |
|---|---|
| **GuardDuty** | recognises unusual things: mining, contact with known attackers, stolen role keys |
| **Inspector** | searches instances and images for known holes |
| **Security Hub** | collects everything on one page, checks standards |
| **Config** | records changes and reports violations of rules |
| **Access Analyzer** | what is reachable from outside? |
| **Macie** | finds personal data in S3 |

If you can switch on only one: **GuardDuty**. A few clicks, no agent.

Typical report: `UnauthorizedAccess:IAMUser/InstanceCredentialExfiltration.OutsideAWS` means that somebody is using the keys of the role of your instance from another place. Emergency!

## Emergency: a server has been taken over

1. **Do not switch it off.** Memory and traces would be gone.
2. **Isolate**: put it into a security group without any rules. Existing connections of tracked rules may continue, so in addition a deny in the network ACL.
3. Remove it from the load balancer and the Auto Scaling group (`detach`), so that a healthy one takes its place.
4. **Snapshot** of the disks for the investigation.
5. **Invalidate the role**: *Revoke active sessions* in IAM. All previously issued keys stop working.
6. Change all secrets the server knew.
7. CloudTrail: what did this role do? New users, new keys, instances in other Regions?
8. Close the hole, then start **new** servers from a clean image. Never "clean" the old one.
9. Inform: management, customers, authorities (GDPR: within 72 hours if personal data is affected).

```bash
QUARANTINE=$(aws ec2 create-security-group --group-name quarantine --description "no traffic" --vpc-id "$VPC" --query GroupId --output text)
aws ec2 revoke-security-group-egress --group-id "$QUARANTINE" --protocol all --port all --cidr 0.0.0.0/0
aws ec2 modify-instance-attribute --instance-id "$ID" --groups "$QUARANTINE"
aws ec2 create-snapshots --instance-specification InstanceId="$ID" --description "evidence"
```

## Practice

:::question Q1. What does defence in depth mean?
**Answer:** Several independent layers of protection, so that one hole alone is not enough.
:::

:::question Q2. Why not simply switch off a hacked server?
**Answer:** The memory with important traces would be lost. Isolate it and make snapshots.
:::

:::question Q3. What does GuardDuty do?
**Answer:** It evaluates logs and reports unusual behaviour, such as mining or stolen keys.
:::

:::question Q4. Why IMDSv2 only?
**Answer:** With version 1, a hole in the web app can reveal the keys of the role with a simple request.
:::

:::question Q5. What are separate accounts good for?
**Answer:** An intruder or a mistake in the test account does not reach production, and backups are safe there.
:::

:::exercise Clean-up list
You take over an old environment: one account for everything, root with access keys, 5 IAM users without MFA, port 22 open to the world, database publicly reachable, IMDSv1. What order?

**Solution**

Today: delete the root keys and switch on MFA; restrict the database to the app group; close port 22 (Session Manager); MFA for all; GuardDuty on. This week: IMDSv2 (first check with the metric `MetadataNoToken` who still uses version 1); rotate all keys; CloudTrail. This month: Identity Center, private subnets, separate accounts. In general: first what is reachable from outside.
:::

:::exercise SSRF
Your app loads pictures from addresses that users enter. Which layers prevent an attacker from getting the keys of the role?

**Solution**

App: refuses private and link-local addresses, checks the resolved IP. IMDSv2: a simple GET gets no answer. Hop limit 1: containers cannot reach the metadata. Small role: even stolen keys only open one bucket. GuardDuty: reports use from outside. Each one alone could fail; all together hardly.
:::

:::remember
- Layers: edge, network, instance, data, monitoring.
- No permanent keys, MFA everywhere.
- Nothing public except the load balancer.
- IMDSv2, small roles, encrypted disks, fresh images.
- Emergency: isolate, save evidence, revoke, replace.
:::
