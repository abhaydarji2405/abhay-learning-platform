# IAM Roles for Instances

:::goals
- Understand users, roles and policies
- Give an instance rights without keys
- Write small, exact policies
- Find out why something is forbidden
:::

## The badge

:::eli10 The visitor badge
In a hospital, you do not get the keys of the building as a helper. In the morning, you get a badge: "Kitchen, valid today." With it, certain doors open. In the evening it is worthless. If you lose it, nothing terrible happens. An **IAM role** is such a badge for a program.
:::

**IAM** (*Identity and Access Management*) decides for each request to AWS: may this one do that?

| Word | Meaning |
|---|---|
| **User** | a person or program with permanent keys; avoid it if possible |
| **Role** | a badge that somebody can put on; gives short-lived keys |
| **Policy** | the list of what is allowed, as JSON |
| **Instance profile** | the holder with which a role is attached to an instance |

```mermaid
sequenceDiagram
  participant P as Your program (SDK)
  participant M as Metadata service
  participant S as STS
  participant B as S3
  M->>S: badge for role shop-api, please
  S-->>M: keys, valid for some hours
  P->>M: which keys do I have?
  M-->>P: temporary keys
  P->>B: get file, signed with them
  B->>B: does the policy allow it?
  B-->>P: file
```

Your code contains **nothing** about it. `new S3Client({})` in Node.js and `boto3.client("s3")` in Python find the keys by themselves and renew them.

## A policy

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ReadAndWriteUploads",
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject"],
      "Resource": "arn:aws:s3:::my-shop-uploads/*"
    },
    {
      "Sid": "ReadOwnSecrets",
      "Effect": "Allow",
      "Action": "secretsmanager:GetSecretValue",
      "Resource": "arn:aws:secretsmanager:eu-central-1:123456789012:secret:shop/*"
    }
  ]
}
```

Read it as a sentence: "*Allow* the actions *get and put objects* on *all objects in this bucket*." A `Condition` can add more: only from this VPC, only with this tag, only encrypted.

### The rules of the decision

1. Everything is forbidden at first.
2. An `Allow` permits.
3. A `Deny` beats every `Allow`.

A tiny version of it:

```js
const matches = (pattern, value) => new RegExp("^" + pattern.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$").test(value);
const list = (x) => [x].flat();
function decide(statements, action, resource) {
  const fits = statements.filter((s) => list(s.Action).some((a) => matches(a, action)) && list(s.Resource).some((r) => matches(r, resource)));
  if (fits.some((s) => s.Effect === "Deny")) return "forbidden (Deny)";
  return fits.some((s) => s.Effect === "Allow") ? "allowed" : "forbidden (nothing allows it)";
}
const policy = [
  { Effect: "Allow", Action: "s3:*", Resource: "arn:aws:s3:::shop/*" },
  { Effect: "Deny", Action: "s3:DeleteObject", Resource: "arn:aws:s3:::shop/invoices/*" },
];
for (const [a, r] of [["s3:GetObject", "shop/a.png"], ["s3:DeleteObject", "shop/a.png"], ["s3:DeleteObject", "shop/invoices/1.pdf"], ["ec2:StopInstances", "x"]])
  console.log(a.padEnd(18), r.padEnd(20), decide(policy, a, `arn:aws:s3:::${r}`));
```

```text
s3:GetObject       shop/a.png           allowed
s3:DeleteObject    shop/a.png           allowed
s3:DeleteObject    shop/invoices/1.pdf  forbidden (Deny)
ec2:StopInstances  x                    forbidden (nothing allows it)
```

## Creating a role for an instance

```bash
aws iam create-role --role-name shop-api --assume-role-policy-document '{
  "Version": "2012-10-17",
  "Statement": [{ "Effect": "Allow", "Principal": { "Service": "ec2.amazonaws.com" }, "Action": "sts:AssumeRole" }] }'
aws iam put-role-policy --role-name shop-api --policy-name shop --policy-document file://policy.json
aws iam attach-role-policy --role-name shop-api --policy-arn arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore

aws iam create-instance-profile --instance-profile-name shop-api
aws iam add-role-to-instance-profile --instance-profile-name shop-api --role-name shop-api
aws ec2 associate-iam-instance-profile --instance-id "$ID" --iam-instance-profile Name=shop-api
```

A role has **two** policies: the *trust policy* (who may put on the badge? here: EC2) and the permissions (what does it open?).

In the console, all of this is a few clicks, and the instance profile is created without you noticing.

An instance has **one** role. All programs on it share it. If two programs need different rights, separate them onto different instances or take containers (ECS gives each task its own role).

Check on the instance:

```bash
aws sts get-caller-identity          # …assumed-role/shop-api/i-0abc…
aws s3 ls s3://my-shop-uploads
```

## As little as possible

:::eli10 The baker's key
The boy who brings the rolls needs the key to the garden gate, not to the safe. If he loses it, only the garden is open.
:::

This is called *least privilege*.

- No `"Action": "*"` and no `"Resource": "*"` where a name is possible.
- `AmazonS3FullAccess` allows deleting **all** buckets of the account. Write your own small policy.
- **IAM Access Analyzer** creates a policy from what the role has really done during the last weeks.
- Start narrow and add what is missing. The other way round never happens.

## Secrets

```bash
aws secretsmanager create-secret --name shop/database --secret-string '{"url":"postgres://…"}'
```

```js norun
import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
const { SecretString } = await new SecretsManagerClient({}).send(new GetSecretValueCommand({ SecretId: "shop/database" }));
const { url } = JSON.parse(SecretString);
```

| | Secrets Manager | Parameter Store |
|---|---|---|
| Price | about $0.40 per secret and month | free (standard) |
| Automatic change of passwords | yes | no |
| For | database passwords | settings, simple secrets (`SecureString`) |

## Access denied: how to search

```text noout
AccessDenied: User: arn:aws:sts::123456789012:assumed-role/shop-api/i-0abc is not authorized to perform:
s3:PutObject on resource: "arn:aws:s3:::my-shop-uploads/a.png" because no identity-based policy allows the s3:PutObject action
```

The message says it all: **who**, **what**, **on what**, **why**. Check in this order:

1. Is it the role that you expect? If not, an old key in `~/.aws/credentials` or in an environment variable wins over the role.
2. Is the action in the policy, spelled correctly?
3. Does the resource fit? `s3:ListBucket` needs the bucket (`…:::name`), `s3:GetObject` the objects (`…:::name/*`).
4. Is there a `Deny` in the bucket policy or from the organisation?
5. Encrypted? Then `kms:Decrypt` is missing.

## Practice

:::question Q1. Why a role instead of access keys on the server?
**Answer:** The keys of the role are short-lived and renew themselves. Nothing lies in files that could be stolen or forgotten.
:::

:::question Q2. What happens if one policy allows and another denies?
**Answer:** `Deny` always wins.
:::

:::question Q3. Which two policies does a role have?
**Answer:** The trust policy (who may take it on) and the permissions (what it may do).
:::

:::question Q4. Your program on EC2 uses the wrong identity. Why?
**Answer:** Environment variables or `~/.aws/credentials` contain old keys. These are used before the role.
:::

:::question Q5. Why is AmazonS3FullAccess dangerous?
**Answer:** It allows everything in all buckets of the account. If the app is broken into, all files are at risk.
:::

:::exercise Write a policy
The worker reads from `s3://videos-raw` and writes to `s3://videos-ready`. It must not delete anything.

**Solution**

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": "s3:ListBucket", "Resource": "arn:aws:s3:::videos-raw" },
    { "Effect": "Allow", "Action": "s3:GetObject", "Resource": "arn:aws:s3:::videos-raw/*" },
    { "Effect": "Allow", "Action": "s3:PutObject", "Resource": "arn:aws:s3:::videos-ready/*" }
  ]
}
```

`PutObject` can overwrite existing files. If that must not happen, switch on *versioning* in the bucket.
:::

:::exercise ListBucket does not work
`"Action": "s3:ListBucket", "Resource": "arn:aws:s3:::shop/*"`. Why is listing refused?

**Solution**

Listing is an action on the **bucket**, not on objects. Correct: `arn:aws:s3:::shop` without `/*`. If only a folder may be listed: `"Condition": {"StringLike": {"s3:prefix": "uploads/*"}}`.
:::

:::remember
- Role = short-lived badge, no keys on servers.
- Everything is forbidden; `Allow` opens; `Deny` always wins.
- Exact actions, exact resources.
- Secrets in Secrets Manager or the Parameter Store.
- First question with errors: `aws sts get-caller-identity`.
:::
