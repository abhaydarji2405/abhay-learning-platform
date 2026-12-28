# Security Groups

:::goals
- Decide who may reach your server
- Write rules correctly, also between groups
- Understand "stateful"
- Tell security groups from network ACLs
:::

## The doorkeeper

:::eli10 The guest list
In front of each server stands a doorkeeper with a list: "Everybody may go to door 80. Only Ana may go to door 22." Whoever is not on the list does not even get an answer. Whoever was let in may also get out again; nobody asks a second time.
:::

A **security group** is a firewall directly in front of the network card of an instance. It knows only permissions. **What is not allowed is forbidden.**

A rule consists of:

| Part | Example |
|---|---|
| direction | inbound (in) or outbound (out) |
| protocol | TCP, UDP, ICMP (ping) |
| port | 443, or 8000–8010 |
| source or destination | address range, another group, a prefix list |
| description | "HTTPS for everybody" |

A new group: **nothing** in, **everything** out.

## Addresses with a slash

`203.0.113.10/32` means exactly one address, `10.0.0.0/16` means all that begin with `10.0`, `0.0.0.0/0` means the whole world. `::/0` is the whole world for IPv6. The number says how many bits are fixed.

```js
const toNumber = (ip) => ip.split(".").reduce((n, part) => n * 256 + Number(part), 0);
function contains(cidr, ip) {
  const [base, bits] = cidr.split("/");
  const size = 2 ** (32 - Number(bits));
  return Math.floor(toNumber(base) / size) === Math.floor(toNumber(ip) / size);
}
const rules = [{ port: 443, from: "0.0.0.0/0" }, { port: 22, from: "203.0.113.10/32" }, { port: 5432, from: "10.0.0.0/16" }];
const allowed = (ip, port) => rules.some((r) => r.port === port && contains(r.from, ip));

for (const [ip, port] of [["8.8.8.8", 443], ["8.8.8.8", 22], ["203.0.113.10", 22], ["10.0.7.9", 5432], ["10.1.0.1", 5432]])
  console.log(ip.padEnd(13), port, allowed(ip, port) ? "comes in" : "no answer");
```

```text
8.8.8.8       443 comes in
8.8.8.8       22 no answer
203.0.113.10  22 comes in
10.0.7.9      5432 comes in
10.1.0.1      5432 no answer
```

## Groups as a source

:::eli10 The staff badge
Instead of writing 30 names on the list, you write: "Everybody with the badge *kitchen* may go into the pantry." If somebody new comes into the kitchen, they get the badge, and the list stays the same.
:::

A rule may name **another security group** as its source. Then it applies to all instances that belong to it, no matter which address they have:

```mermaid
flowchart LR
  W["Internet"] -- "443" --> LB["sg-lb: load balancer"]
  LB -- "8000 only from sg-lb" --> APP["sg-app: API servers"]
  APP -- "5432 only from sg-app" --> DB["sg-db: database"]
  W -. "nothing" .-x APP
  W -. "nothing" .-x DB
```

```bash
aws ec2 authorize-security-group-ingress --group-id "$SG_LB"  --protocol tcp --port 443  --cidr 0.0.0.0/0
aws ec2 authorize-security-group-ingress --group-id "$SG_APP" --protocol tcp --port 8000 --source-group "$SG_LB"
aws ec2 authorize-security-group-ingress --group-id "$SG_DB"  --protocol tcp --port 5432 --source-group "$SG_APP"
```

That is the most important pattern in this chapter. It continues to work when servers are added or replaced.

Rules between groups work only over **private** addresses. If the app calls the database by its public address, the rule does not fit.

## Stateful

If a request may come in, the answer may go out **automatically**, no matter what the outbound rules say. And the other way round. That is called *stateful*: the doorkeeper remembers who is in conversation.

## Typical rules

| Server | Inbound |
|---|---|
| Website | 80 and 443 from `0.0.0.0/0` and `::/0` |
| API behind a load balancer | app port only from the group of the load balancer |
| PostgreSQL | 5432 only from the app group |
| Redis | 6379 only from the app group |
| Administration | none (Session Manager), or 22 from your address `/32` |

:::warning Never open to the world
22 (SSH), 3389 (Windows), 5432, 3306, 6379, 27017, 9200 (databases). Robots scan the entire internet all the time. A new open port is found within minutes.
:::

## Outbound

By default, everything may go out. Strict environments limit that: only 443, only to certain targets. Then stolen data cannot be sent out easily. But remember what your server needs: updates, AWS services, DNS.

## Good to know

- Changes take effect **immediately**, without a restart. Existing connections can continue for a while.
- An instance can have several groups; all permissions add up. Default limits: 5 groups per network card, 60 inbound and 60 outbound rules per group. Both can be raised.
- A group belongs to one VPC.
- There is no "forbid". To lock out a single address, you need a network ACL or AWS WAF.
- The `default` group allows everything between its own members. Do not use it.
- You cannot delete a group while something uses it or another group mentions it.

## Network ACLs: the garden fence

There is a second firewall around the whole **subnet**:

| | Security group | Network ACL |
|---|---|---|
| Stands in front of | a network card | a subnet |
| Knows | only allow | allow and deny |
| Remembers connections | yes (stateful) | **no** (stateless): answers need their own rules |
| Order | does not matter | by number, the first match counts |
| Standard | nothing in | everything allowed |

Usually, the ACL stays as it is, and you work with security groups. Whoever changes an ACL often forgets the answers: they go to random high ports (1024–65535).

## Searching for mistakes

- **Reachability Analyzer** (in the console under VPC): "Why can A not reach B on port 5432?" It names the blocking rule. Each analysis costs about 10 cents.
- **VPC Flow Logs**: record who tried to reach whom, with `ACCEPT` or `REJECT`.

```text noout
2 123456789012 eni-0a1b 198.51.100.7 10.0.1.25 51812 22 6 3 180 1766900000 1766900060 REJECT OK
```

Read: from `198.51.100.7` to `10.0.1.25`, port 22, protocol 6 (TCP), refused.

## Practice

:::question Q1. What does a new security group allow?
**Answer:** Nothing in, everything out.
:::

:::question Q2. Why do you not need an outbound rule for the answer to a request?
**Answer:** Security groups are stateful: answers to allowed connections may always pass.
:::

:::question Q3. Why is a group as a source better than an address?
**Answer:** Servers come and go with new addresses. The group applies automatically to all members.
:::

:::question Q4. What is the difference between /32 and /0?
**Answer:** `/32` is exactly one address, `/0` are all.
:::

:::question Q5. How do you lock out a single attacker's address?
**Answer:** Not with a security group, because it only knows permissions. With a network ACL or AWS WAF.
:::

:::exercise Three layers
Write the inbound rules for: website (load balancer), two API servers on port 3000, Redis, PostgreSQL. Administration with Session Manager.

**Solution**

`sg-lb`: 80 and 443 from everybody. `sg-api`: 3000 from `sg-lb`. `sg-redis`: 6379 from `sg-api`. `sg-db`: 5432 from `sg-api`. No port 22 anywhere. No public address except at the load balancer.
:::

:::exercise How many addresses?
How many addresses are in a /24, /28 and /16?

**Solution**

```js
for (const bits of [28, 24, 16]) console.log("/" + bits, 2 ** (32 - bits), "addresses");
```

```text
/28 16 addresses
/24 256 addresses
/16 65536 addresses
```

In a subnet, AWS keeps five of them for itself.
:::

:::remember
- Only permissions; everything else gets no answer.
- Groups as sources: load balancer → app → database.
- Stateful: answers are always allowed.
- Never open databases and administration to the world.
- Timed out? First look here.
:::
