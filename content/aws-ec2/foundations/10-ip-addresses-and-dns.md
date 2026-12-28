# IP Addresses and DNS

:::goals
- Tell private, public and Elastic IPs apart
- Know which address changes when
- Connect a domain with your server
- Use IPv6 sensibly
:::

## Three kinds of addresses

:::eli10 Room number, street address, post box
Your **private address** is your room number: it is valid only in the house. Your **public address** is the street address of a hotel: anybody can find it, but the next time you stay there, you get another room. An **Elastic IP** is a post box that belongs to you: you can move as often as you like, and the post still arrives.
:::

| | Private IPv4 | Public IPv4 | Elastic IP |
|---|---|---|---|
| Example | `10.0.0.25` | `18.194.7.31` | `3.120.55.9` |
| Reachable from | the VPC | everywhere | everywhere |
| After stop + start | same | **new** | same |
| Can be moved to another instance | (with the network card) | no | **yes** |
| Price | free | $0.005 per hour | $0.005 per hour, **also when unused** |

```js
const month = (count) => (count * 0.005 * 730).toFixed(2);
console.log("one public address: $" + month(1), "per month, ten: $" + month(10));
```

```text
one public address: $3.65 per month, ten: $36.50
```

Public IPv4 addresses have become scarce, and that is why they cost. So one for the load balancer, and none for the servers behind it.

## Elastic IP

```bash
ALLOC=$(aws ec2 allocate-address --query AllocationId --output text)
aws ec2 associate-address --instance-id "$ID" --allocation-id "$ALLOC"

# give it back
aws ec2 disassociate-address --association-id eipassoc-0abc
aws ec2 release-address --allocation-id "$ALLOC"
```

By default, you get 5 per Region. When do you need one?

- A single server with a domain.
- A partner who only lets in certain addresses.
- Quick exchange: move the address from the broken server to the new one.

If you have a load balancer, you do **not** need any: its DNS name stays the same.

## Names instead of numbers

:::eli10 The phone book
Nobody remembers the number of the pizzeria. You look under "Pizzeria Roma". **DNS** is the phone book of the internet: name in, number out.
:::

The most important entries:

| Type | Meaning | Example |
|---|---|---|
| **A** | name → IPv4 | `shop.example → 3.120.55.9` |
| **AAAA** | name → IPv6 | |
| **CNAME** | name → another name | `www → shop.example` |
| **ALIAS** (only Route 53) | like CNAME, but also for the main domain | `shop.example → load balancer` |
| **MX** | where do mails go? | |
| **TXT** | texts, for example as proof | |

A `CNAME` is not allowed for the main domain (`shop.example`), only for subdomains. That is why Route 53 has *Alias*: free of charge, and it follows the changing addresses of the load balancer.

```mermaid
sequenceDiagram
  participant B as Browser
  participant R as Name server of your provider
  participant Z as Route 53
  participant S as Your server
  B->>R: Where is shop.example?
  R->>Z: Where is shop.example?
  Z-->>R: 3.120.55.9, valid for 300 s
  R-->>B: 3.120.55.9 (remembers it for 300 s)
  B->>S: request to 3.120.55.9
```

### Connecting your domain

1. EC2: create an Elastic IP and attach it.
2. At your domain provider (or in **Route 53** in a *hosted zone*): entry type **A**, name `api`, value = Elastic IP, TTL 300.
3. Check:

```bash
dig +short api.shop.example
curl -I http://api.shop.example
```

**TTL** says for how many seconds others may remember the answer. Before a move: set it to 60 a day earlier. Then everybody has the new address after one minute.

## DNS inside the VPC

Each instance has an internal name, such as `ip-10-0-0-25.eu-central-1.compute.internal`. Nicer are your own: a **private hosted zone** in Route 53, for example `db.shop.internal → 10.0.20.15`. Only your VPC sees it.

The public name `ec2-3-120-55-9.eu-central-1.compute.amazonaws.com` is clever: asked from outside it gives the public address, from inside the private one. So use this name or the private address within your network. Traffic over the public address costs money and does not fit rules between security groups.

## IPv6

IPv6 addresses such as `2a05:d014:abc::25` exist in huge numbers, so they are free. Each one is unique worldwide; "private" is decided only by route and firewall.

- Give the VPC an IPv6 range (*Amazon-provided*), and each subnet a `/64`.
- Route `::/0 →` internet gateway, or *egress-only* for private subnets.
- Security groups need **separate rules** for IPv6 (`::/0`).

Not every visitor and not every service has IPv6. So offer both (*dual-stack*).

## Network interfaces

The address belongs not to the instance but to its **network interface** (ENI), a virtual network card. An instance has at least one. You can move additional ones to another instance, with address and security groups. A replaced server thus keeps its private address.

How many addresses fit depends on the type: a `t3.micro` can have 2 interfaces with 2 IPv4 addresses each.

## Practice

:::question Q1. Your website is gone after stop + start. The domain points to the old address. What do you do?
**Answer:** Attach an Elastic IP and enter it into the DNS. Then the address no longer changes.
:::

:::question Q2. When does an Elastic IP cost money?
**Answer:** Always, as long as it belongs to you: attached, unused, or attached to a stopped instance.
:::

:::question Q3. What does an A record do?
**Answer:** It assigns an IPv4 address to a name.
:::

:::question Q4. What is the TTL for?
**Answer:** It says how long others may remember the answer. Short means changes arrive quickly.
:::

:::question Q5. Why does ip addr on the server not show the public address?
**Answer:** The internet gateway translates. The server itself only has the private one.
:::

:::exercise Move without interruption
Your server at `3.1.1.1` is replaced by a new one, without an Elastic IP. In which order do you proceed?

**Solution**

1. One day before: TTL to 60. 2. Set up and test the new server (`curl --resolve api.shop.example:443:3.2.2.2 https://api.shop.example/health`). 3. Change the A record. 4. Watch the log of the old one until nobody comes any more, at least a few hours. 5. Switch off the old one, TTL back up. With an Elastic IP or a load balancer, all this would take a few seconds.
:::

:::exercise Find wasted addresses
Write the command that lists all Elastic IPs that are not attached.

**Solution**

```bash
aws ec2 describe-addresses --query "Addresses[?AssociationId==null].[PublicIp,AllocationId]" --output table
```

It must be run in every Region you use.
:::

:::remember
- Private stays, public changes with stop + start, Elastic stays.
- Every public IPv4 costs about $3.65 a month.
- A record for addresses, Alias for load balancers.
- Lower the TTL before a move.
- Inside the VPC, use private addresses.
:::
