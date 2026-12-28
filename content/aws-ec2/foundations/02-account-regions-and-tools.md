# Account, Regions and Tools

:::goals
- Set up an AWS account safely
- Understand Regions and Availability Zones
- Know the console, CLI and code
- Set a budget before anything else
:::

## The account

:::eli10 The master key
The first user of your account can do **everything**: also delete everything and spend all the money. It is like the master key of a school. You do not carry that around with you. You lock it in the safe and use a normal key for every day.
:::

After signing up at aws.amazon.com (with e-mail, phone and card), do this **immediately**:

1. Protect the **root user** with a long password and a second factor (**MFA**): an app or, better, a passkey.
2. Create **no** access keys for root.
3. Create a user for yourself in **IAM Identity Center** and work only with that.
4. Set up a **budget** (below).

### The free plan

New accounts can choose the *free plan*: you get $100 of credit at the beginning and can earn up to $100 more with small tasks. It ends after 6 months or when the credit is used up. In this time, only certain small types are allowed (for example `t3.micro`, `t4g.micro`, `t4g.small`). What is not covered by the credit is not billed there; the account is closed unless you change to the paid plan.

:::warning Check this yourself
Offers and prices change. The page aws.amazon.com/free says what applies today. Older articles still describe "12 months free", which applies only to old accounts.
:::

## Budget: your smoke detector

In the console: *Billing and Cost Management* → *Budgets* → *Create budget* → *Monthly cost budget*, for example $10, with e-mails at 50 %, 80 % and 100 %.

A budget **warns**, it does not switch anything off. The warning can be several hours late. The best protection is still to clean up after each exercise.

## Regions

:::eli10 Branches of a shop
A big shop has branches in many cities. You go to the nearest one, because the way is short. What you leave in the locker in Berlin is not in the locker in Madrid.
:::

A **Region** is a place in the world with several data centres, for example `us-east-1` (Virginia), `eu-central-1` (Frankfurt), `ap-south-1` (Mumbai). Nearly everything in EC2 belongs to **one** Region.

Choose by:

1. **Distance**: near your users. Light needs time too.
2. **Law**: some data must stay in a certain country.
3. **Price**: differences of 20 % and more. Virginia is often the cheapest.
4. **Offer**: new types come to large Regions first.

:::tip "My server is gone!"
At the top right of the console, you choose the Region. If a list is empty, you are nearly always in the wrong one.
:::

## Availability Zones

:::eli10 Two houses in the same street
You keep a copy of your homework at your grandmother's. She lives close by, so that you get there quickly, but in another house: if yours has a burst pipe, hers is still dry.
:::

An **Availability Zone** (AZ) is one or more data centres within a Region, with its own electricity and network. Zones are called `eu-central-1a`, `-1b`, `-1c`. They are some kilometres apart: far enough for a fire not to hit both, near enough for about 1 ms.

```mermaid
flowchart TB
  subgraph R["Region eu-central-1 (Frankfurt)"]
    subgraph A["Zone a"]
      A1["Instance"] --- D1["Disk"]
    end
    subgraph B["Zone b"]
      B1["Instance"] --- D2["Disk"]
    end
    subgraph C["Zone c"]
      C1["free"]
    end
  end
  A1 <-- "about 1 ms" --> B1
```

An instance and its disk always lie in **one** zone. If something must not fail, it runs in two or three.

The letters are mixed for each account: your `a` can be another person's `b`. Whoever needs to know exactly uses the zone ID, such as `euc1-az2`.

## Three ways to operate AWS

| Way | Good for |
|---|---|
| **Console**: the website | looking around, learning, single things |
| **CLI**: commands `aws …` | repeating, scripts |
| **Code**: Terraform, CloudFormation, CDK, SDKs | everything that should last; can be checked in Git |

All three send the same requests to the same API. What you click today, you can write down tomorrow.

### Installing the CLI

```bash
# macOS
curl "https://awscli.amazonaws.com/AWSCLIV2.pkg" -o AWSCLIV2.pkg && sudo installer -pkg AWSCLIV2.pkg -target /

aws --version
aws configure sso          # signs in through the browser, with short-lived keys
aws sso login --profile learn
export AWS_PROFILE=learn AWS_REGION=eu-central-1
aws sts get-caller-identity
```

```text noout
{
    "UserId": "AROA…:ana",
    "Account": "123456789012",
    "Arn": "arn:aws:sts::123456789012:assumed-role/AWSReservedSSO_Admin/ana"
}
```

`get-caller-identity` answers "Who am I?". It is the first command when something does not work.

No installation needed: **CloudShell**, a terminal in the console (symbol at the top or bottom), is already signed in.

:::warning Access keys
`AKIA…` keys are passwords for the API. They must never get into code, Git, images or chats. Robots find them on GitHub within minutes and start expensive servers. Use `aws sso login`, and roles on servers (volume 2, chapter 1).
:::

### Reading the answers

```bash
aws ec2 describe-instances \
  --filters "Name=instance-state-name,Values=running" \
  --query "Reservations[].Instances[].{id:InstanceId,type:InstanceType,ip:PublicIpAddress}" \
  --output table
```

`--filters` selects on the side of AWS, `--query` picks fields, `--output` is `json`, `table` or `text`. `--dry-run` only checks whether you would be allowed to.

## Names for everything

- **ID**: `i-0abc…` (instance), `vol-…` (disk), `sg-…` (security group), `ami-…` (image).
- **ARN**: the complete name worldwide, `arn:aws:ec2:eu-central-1:123456789012:instance/i-0abc`.
- **Tag**: your own label, key and value. Give everything at least `Name`, `Project`, `Environment`. Later you can sort costs by them and find what is left over.

## Practice

:::question Q1. Why do you not work with the root user?
**Answer:** It may do everything, and its rights can hardly be limited. If it is stolen, everything is lost.
:::

:::question Q2. What is the difference between a Region and a zone?
**Answer:** A Region is a place in the world with several zones. A zone is one or more data centres within it, with its own electricity.
:::

:::question Q3. Does a budget stop your servers?
**Answer:** No, it only sends a message, and possibly hours later.
:::

:::question Q4. The list of instances is empty although you started one. What do you check?
**Answer:** The Region at the top right, and whether you are in the right account.
:::

:::question Q5. What are tags good for?
**Answer:** For finding, sorting and assigning costs: who does this belong to, and may it be deleted?
:::

:::exercise Choose a Region
A shop for customers in Germany, with data of patients. Which Region, and how many zones?

**Solution**

`eu-central-1` (Frankfurt): near the customers and in the EU. At least two zones, because the shop should continue if one fails. The law about health data must be checked in addition; the Region alone is not enough.
:::

:::exercise Read a name
What does `arn:aws:ec2:ap-south-1:123456789012:volume/vol-0aa1` tell you?

**Solution**

```js
const [, partition, service, region, account, resource] = "arn:aws:ec2:ap-south-1:123456789012:volume/vol-0aa1".split(":");
console.log({ partition, service, region, account, resource });
```

```text
{
  partition: 'aws',
  service: 'ec2',
  region: 'ap-south-1',
  account: '123456789012',
  resource: 'volume/vol-0aa1'
}
```

A disk (EBS volume) in Mumbai, in the account 123456789012.
:::

:::remember
- Lock away root, MFA everywhere, a budget first.
- Region = place, zone = separate data centres in it.
- Console for looking, CLI and code for repeating.
- `aws sts get-caller-identity`: who am I?
- Tags on everything, access keys nowhere.
:::
