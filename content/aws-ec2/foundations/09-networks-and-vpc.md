# Networks and VPC

:::goals
- Understand VPC, subnet, route table and gateways
- Tell public and private subnets apart
- Plan address ranges
- Know the way of a packet
:::

## Your own neighbourhood

:::eli10 A small town
A **VPC** is your own little town with a wall around it. The **subnets** are its streets. The **route table** is the signpost at the corner: "To the market: this way. To the outside world: through the gate." The **internet gateway** is the town gate. Streets whose signpost points to the gate are public, the others are private.
:::

**VPC** means *Virtual Private Cloud*: your private network in a Region. Nobody else is in it.

```mermaid
flowchart TB
  W["Internet"] <--> G["Internet gateway"]
  subgraph V["VPC 10.0.0.0/16"]
    subgraph Z1["Zone a"]
      P1["Public subnet 10.0.0.0/24: load balancer, NAT"]
      A1["Private subnet 10.0.10.0/24: app"]
      D1["Private subnet 10.0.20.0/24: database"]
    end
    subgraph Z2["Zone b"]
      P2["Public subnet 10.0.1.0/24: load balancer"]
      A2["Private subnet 10.0.11.0/24: app"]
      D2["Private subnet 10.0.21.0/24: database"]
    end
  end
  G <--> P1
  G <--> P2
  P1 --> A1 --> D1
  P2 --> A2 --> D2
```

## The parts

| Part | Job |
|---|---|
| **VPC** | the network, with an address range |
| **Subnet** | a part of it, always in **one** zone |
| **Route table** | where to go for which address? |
| **Internet gateway** | connection to the internet, free of charge |
| **NAT gateway** | private servers may go out, nobody comes in |
| **Network interface** (ENI) | the network card of an instance |
| **Endpoint** | private way to AWS services such as S3 |

## Public or private?

There is no switch "public". A subnet is public if its route table contains `0.0.0.0/0 → internet gateway`. For an instance to be reachable from the internet, **four** things are necessary:

1. a public IP address,
2. a route to the internet gateway,
3. a security group that allows it,
4. a program that listens.

Public route table:

| Destination | Target |
|---|---|
| `10.0.0.0/16` | local |
| `0.0.0.0/0` | `igw-0abc` |

Private route table:

| Destination | Target |
|---|---|
| `10.0.0.0/16` | local |
| `0.0.0.0/0` | `nat-0abc` |

`local` is always there: all subnets of a VPC can reach each other (if the security groups allow it). If several lines fit, the **most exact** one wins.

## The default VPC

In each Region, a finished VPC `172.31.0.0/16` with one public subnet per zone is waiting. It is good for learning. For real systems, build your own with private subnets.

## Planning addresses

Allowed are private ranges: `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`. The VPC may be between `/16` and `/28`.

A small tool that divides a VPC:

```js
const toNumber = (ip) => ip.split(".").reduce((n, p) => n * 256 + Number(p), 0);
const toIp = (n) => [24, 16, 8, 0].map((s) => Math.floor(n / 2 ** s) % 256).join(".");
function* subnets(cidr, bits) {
  const [base, own] = cidr.split("/");
  const size = 2 ** (32 - bits), end = toNumber(base) + 2 ** (32 - Number(own));
  for (let n = toNumber(base); n < end; n += size) yield { cidr: `${toIp(n)}/${bits}`, last: toIp(n + size - 1), usable: size - 5 };
}
const all = [...subnets("10.0.0.0/16", 20)];
console.log(all.length, "subnets, the first ones:");
console.table(all.slice(0, 3));
```

```text
16 subnets, the first ones:
┌─────────┬────────────────┬───────────────┬────────┐
│ (index) │ cidr           │ last          │ usable │
├─────────┼────────────────┼───────────────┼────────┤
│ 0       │ '10.0.0.0/20'  │ '10.0.15.255' │ 4091   │
│ 1       │ '10.0.16.0/20' │ '10.0.31.255' │ 4091   │
│ 2       │ '10.0.32.0/20' │ '10.0.47.255' │ 4091   │
└─────────┴────────────────┴───────────────┴────────┘
```

AWS keeps 5 addresses per subnet for itself (the first four and the last one).

Rules:

- Better too large than too small. You cannot change the size of a subnet afterwards.
- No overlapping with your office or other VPCs: networks with the same addresses cannot be connected.
- Same structure in each zone.

## NAT gateway: out, but not in

:::eli10 The secretary's office
The children in the classroom may send letters, but the address of the school is on them. Answers come to the office, and the office knows to whom they belong. Nobody outside can write directly to a child, because nobody knows the classroom.
:::

Private servers sometimes have to go out: updates, payment service. The **NAT gateway** stands in the public subnet and makes requests in their name.

It costs about $0.045 per hour **plus** $0.045 per GB. That is about $33 a month even without traffic, per gateway. For high availability, you need one per zone. How to save:

- **S3 and DynamoDB gateway endpoints**: free, and the traffic no longer goes through the NAT.
- **Interface endpoints** for other AWS services: a private address in your subnet, with an hourly price.
- **IPv6** with an *egress-only internet gateway*: out for free, not in.
- For learning: no NAT, but a public subnet with strict security groups.

## Creating a VPC

In the console: *VPC* → *Create VPC* → **VPC and more**. A picture shows everything that will be created: 2 zones, 2 public and 2 private subnets, S3 endpoint. For learning, choose *NAT gateways: None*.

With commands, you see the steps individually:

```bash
VPC=$(aws ec2 create-vpc --cidr-block 10.0.0.0/16 --query Vpc.VpcId --output text)
aws ec2 modify-vpc-attribute --vpc-id "$VPC" --enable-dns-hostnames
PUB=$(aws ec2 create-subnet --vpc-id "$VPC" --cidr-block 10.0.0.0/24 --availability-zone eu-central-1a --query Subnet.SubnetId --output text)
aws ec2 modify-subnet-attribute --subnet-id "$PUB" --map-public-ip-on-launch

IGW=$(aws ec2 create-internet-gateway --query InternetGateway.InternetGatewayId --output text)
aws ec2 attach-internet-gateway --vpc-id "$VPC" --internet-gateway-id "$IGW"
RT=$(aws ec2 create-route-table --vpc-id "$VPC" --query RouteTable.RouteTableId --output text)
aws ec2 create-route --route-table-id "$RT" --destination-cidr-block 0.0.0.0/0 --gateway-id "$IGW"
aws ec2 associate-route-table --route-table-id "$RT" --subnet-id "$PUB"
```

## The way of a packet

```mermaid
sequenceDiagram
  participant B as Browser
  participant G as Internet gateway
  participant N as Network ACL
  participant S as Security group
  participant I as Instance
  B->>G: to 203.0.113.10
  G->>G: translates into 10.0.0.25
  G->>N: subnet: allowed?
  N->>S: network card: allowed?
  S->>I: port 443
  I-->>B: answer the same way back
```

Interesting: the instance itself does not know its public address. `ip addr` only shows the private one. The gateway translates.

## Connecting networks

| For | Service |
|---|---|
| two VPCs | **VPC peering**: direct, not passed on |
| many VPCs and offices | **Transit Gateway** |
| your office over the internet | **Site-to-Site VPN** |
| your data centre with an own line | **Direct Connect** |
| a single service for others | **PrivateLink** |

## Practice

:::question Q1. What makes a subnet public?
**Answer:** A route `0.0.0.0/0` to an internet gateway in its route table.
:::

:::question Q2. What is a NAT gateway for?
**Answer:** Private servers can open connections to the internet through it, without being reachable from there.
:::

:::question Q3. Can a subnet lie in two zones?
**Answer:** No, always exactly in one. For two zones, you need two subnets.
:::

:::question Q4. Why must address ranges not overlap?
**Answer:** Otherwise you cannot connect the networks later, because an address would exist twice.
:::

:::question Q5. Which four things does an instance need to be reachable from the internet?
**Answer:** Public address, route to the internet gateway, permission in the security group, and a program that listens.
:::

:::exercise Private server without updates
A server in a private subnet cannot run `dnf update`. The security group allows everything out. What is missing?

**Solution**

A way to the internet: a NAT gateway in a public subnet, and in the private route table `0.0.0.0/0 → nat-…`. For Amazon Linux, an S3 gateway endpoint is enough, because its package sources lie in S3, and it costs nothing.
:::

:::exercise Your plan
Plan a VPC for a shop with three layers in three zones. Give the ranges.

**Solution**

VPC `10.20.0.0/16`. Public: `10.20.0.0/24`, `.1.0/24`, `.2.0/24`. App: `10.20.16.0/20`, `.32.0/20`, `.48.0/20` (space for thousands of containers). Database: `10.20.100.0/24`, `.101.0/24`, `.102.0/24`. Public subnets may be small, because only load balancers and NAT stand there.
:::

:::remember
- VPC = town, subnet = street in one zone, route table = signpost.
- Public = route to the internet gateway.
- App and database in private subnets.
- NAT gateways cost, S3 endpoints are free.
- Plan addresses large and without overlapping.
:::
