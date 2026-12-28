# What Is the Cloud?

:::goals
- Explain the cloud and EC2 in simple words
- Know what a virtual machine is
- Decide between buying and renting
- Know who is responsible for what
:::

## A computer you rent

:::eli10 The library for computers
You want to read a book for one week. You could buy it, or borrow it from the library. In the **cloud**, you borrow computers: today one, tomorrow ten, next week none. You pay only for the time you use them. Somebody else owns the building, pays for the electricity and repairs what breaks.
:::

A **server** is a computer that runs all day and answers other computers: it delivers websites, stores data, sends mail. It has no screen, and it stands in a **data centre**: a hall with thousands of computers, cooling, guards and emergency power.

**AWS** (*Amazon Web Services*) is the largest rental company for such computers. **EC2** (*Elastic Compute Cloud*) is the AWS service that rents out computers. *Elastic* means: it can become larger and smaller, like a rubber band.

A rented computer in EC2 is called an **instance**.

## Virtual machines

:::eli10 Flats in a house
A house can have one family, or eight flats with eight families. Each flat has its own door, its own kitchen and its own lock. The families do not see each other. A big computer in the data centre is the house, and a **virtual machine** is a flat.
:::

A program called a *hypervisor* divides a large computer into several virtual ones. Each gets a fixed share of processor and memory, and behaves like a computer of its own, with its own operating system. At AWS, this is done by the **Nitro** system: special chips that take care of network and disks, so that the main processor belongs entirely to you.

```mermaid
flowchart TB
  subgraph H["One physical computer (host)"]
    N["Nitro: divides, separates, connects"]
    A["Your instance: Linux, 2 CPUs"]
    B["Instance of another customer"]
    C["Another one: Windows"]
  end
  N --- A
  N --- B
  N --- C
```

## Buy or rent?

| | Own server | EC2 |
|---|---|---|
| Start | weeks: order, install | one minute |
| Payment | much at the beginning | per second of use |
| Too small? | buy a new one | change the type, restart |
| Too large? | bad luck | make it smaller |
| Broken hardware | you drive there | AWS takes care of it, you start a new one |
| 10 servers for one evening | impossible | 10 clicks, or one command |
| Constant heavy load for years | often cheaper | more expensive, but with discounts |

What does it cost? A small server costs about one cent per hour. Let us calculate:

```js
const perHour = 0.0104;                       // t3.micro in Virginia, example price in dollars
const hours = 730;                            // hours in an average month
console.log("whole month:  $" + (perHour * hours).toFixed(2));
console.log("office hours: $" + (perHour * 8 * 21).toFixed(2));
console.log("one evening, 10 servers, 4 hours: $" + (perHour * 10 * 4).toFixed(2));
```

```text
whole month:  $7.59
office hours: $1.75
one evening, 10 servers, 4 hours: $0.42
```

Disk and network come on top. Chapter 14 is only about costs.

## What people use EC2 for

- Websites and APIs, such as the FastAPI and Node.js projects of the other courses.
- Databases, if you want to look after them yourself.
- Calculating: converting videos, simulations, training models with graphics cards.
- Game servers, build machines, test environments.
- As a building block: many other AWS services run on EC2 inside.

## Three levels of renting

:::eli10 Pizza
You can rent an empty kitchen and do everything yourself. You can buy a frozen pizza and only bake it. Or you order it, and it comes hot to the door.
:::

| Level | You get | You take care of | Example |
|---|---|---|---|
| **IaaS**: empty kitchen | a computer | system, programs, data | **EC2** |
| **PaaS**: frozen pizza | a place for your code | code, data | Elastic Beanstalk, Render |
| **SaaS**: delivery service | a finished program | only your content | Gmail, Slack |

EC2 gives you the most freedom and the most work. That is exactly why you learn the most with it: you see all the parts that are hidden elsewhere.

## Who takes care of what?

AWS calls it the **shared responsibility model**:

| AWS takes care of | You take care of |
|---|---|
| building, electricity, cooling | updates of the operating system |
| hardware, hypervisor | your programs and their settings |
| the network between the data centres | firewall rules (security groups) |
| destroying old disks | passwords, keys, permissions |
| | backups and encryption |

:::warning The most expensive misunderstanding
"It is in the cloud, so it is backed up and safe." No. If you delete a disk or leave a door open, AWS does not stop you.
:::

## The parts at a glance

You will meet these words again and again. One sentence each is enough for now:

```mermaid
flowchart LR
  U["You"] --> K["Key or role: may I enter?"]
  K --> S["Security group: firewall"]
  S --> I["Instance: the computer"]
  AMI["AMI: template with the system"] --> I
  T["Type: how much power?"] --> I
  I --- E["EBS: the disk"]
  I --- IP["IP address: where is it?"]
```

## Practice

:::question Q1. What is an EC2 instance?
**Answer:** A virtual computer that you rent from AWS.
:::

:::question Q2. What does "elastic" mean here?
**Answer:** The amount of computers and their size can be changed at any time, and you pay only for what you use.
:::

:::question Q3. What does a hypervisor do?
**Answer:** It divides one physical computer into several virtual ones and separates them from each other.
:::

:::question Q4. Who installs security updates in your Linux on EC2?
**Answer:** You do. AWS takes care of the hardware and the hypervisor.
:::

:::question Q5. When can an own server be cheaper?
**Answer:** With steady heavy load over years, if you have people who look after it.
:::

:::exercise Which level?
IaaS, PaaS or SaaS? (a) Google Docs (b) a rented Linux computer (c) a service to which you give your code and which starts it (d) an online shop system with a monthly fee.

**Solution**

(a) SaaS (b) IaaS (c) PaaS (d) SaaS.
:::

:::exercise Whose fault is it?
(a) A power cut in the data centre. (b) Somebody guesses the password "admin123" of your database. (c) A Linux update was missing for two years. (d) A broken processor.

**Solution**

AWS: (a) and (d). You: (b) and (c). Even with (a), you can prepare yourself by running in two data centres.
:::

:::remember
- Cloud = renting computers, by the second.
- EC2 instance = a virtual computer in the AWS data centre.
- Nitro divides the hardware and separates customers.
- AWS looks after the hardware, you look after everything on it.
:::
