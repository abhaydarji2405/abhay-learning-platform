# Domains and HTTPS

:::goals
- Understand how HTTPS works
- Use free certificates from AWS and Let's Encrypt
- Set up Route 53 with load balancer and failover
- Put CloudFront in front
:::

## The sealed envelope

:::eli10 Postcard and envelope
With HTTP, you send postcards: everybody on the way can read them and even write something on them. With HTTPS, you put the letter into an envelope that only the recipient can open. And the seal on it proves that the recipient really is who they say they are.
:::

HTTPS gives you three things: nobody can **read along**, nobody can **change** anything, and you know **who** you are talking to. For the third, there is the **certificate**: a trusted authority confirms "this key belongs to `shop.example`".

```mermaid
sequenceDiagram
  participant B as Browser
  participant L as Load balancer
  B->>L: Hello, I want shop.example
  L-->>B: certificate and public key
  B->>B: valid? right name? trusted authority?
  B->>L: agree on a secret key
  B->>L: everything encrypted from now on
```

## Certificates with ACM

**AWS Certificate Manager** gives free certificates for load balancers, CloudFront and API Gateway, and renews them automatically.

```bash
CERT=$(aws acm request-certificate --domain-name shop.example --subject-alternative-names "*.shop.example" \
  --validation-method DNS --query CertificateArn --output text)
aws acm describe-certificate --certificate-arn "$CERT" --query 'Certificate.DomainValidationOptions[0].ResourceRecord'
```

You enter the shown **CNAME** record into your DNS. That proves the domain is yours. **Leave it there for ever**, because it is needed for renewal.

- `*.shop.example` applies to `api.shop.example`, but not to `shop.example` itself and not to `a.b.shop.example`.
- For CloudFront, the certificate must be in the Region `us-east-1`.
- The free certificates cannot be downloaded. For a server of your own, there are exportable ones, which cost money, or Let's Encrypt.

### Directly on an instance: Let's Encrypt

Without a load balancer: **Caddy** does it by itself, or `certbot --nginx`. Conditions: the A record leads to the server, and port 80 or 443 is open.

The lifetime of all public certificates is getting shorter: ACM issues them for 198 days, and from 2029 at most 47 days will be allowed. Renewing by hand is no longer possible. So automate, and set an alarm for "expires in less than 14 days".

## Where does HTTPS end?

| Way | When |
|---|---|
| up to the ALB, then HTTP in the private network | usual, simple |
| up to the ALB, then HTTPS again to the server | if rules demand it; the server certificate may be self-signed |
| through an NLB directly to the server | if nobody in between may see anything |

## Route 53

**Route 53** is the DNS service of AWS. A **hosted zone** contains all entries of a domain ($0.50 per month).

If the domain was bought elsewhere: enter the four name servers of the hosted zone there.

```bash
aws route53 change-resource-record-sets --hosted-zone-id Z123 --change-batch '{
  "Changes": [{ "Action": "UPSERT", "ResourceRecordSet": {
    "Name": "api.shop.example", "Type": "A",
    "AliasTarget": { "HostedZoneId": "'"$LB_ZONE"'", "DNSName": "'"$LB_DNS"'", "EvaluateTargetHealth": true } } }] }'
```

The **Alias** follows the changing addresses of the load balancer. `$LB_ZONE` is the zone ID of the load balancer (`describe-load-balancers` → `CanonicalHostedZoneId`), not that of your domain.

### Clever answers

| Kind | Answer |
|---|---|
| Simple | always the same |
| **Weighted** | 90 % old, 10 % new: for trying out |
| **Latency** | the nearest Region |
| **Failover** | the second one if the first fails |
| Geolocation | by country |
| Multivalue | several healthy addresses |

```js
function answer(records, { healthy = () => true, random = Math.random } = {}) {
  const usable = records.filter((r) => healthy(r.name));
  const total = usable.reduce((s, r) => s + r.weight, 0);
  let n = random() * total;
  return usable.find((r) => (n -= r.weight) < 0)?.name ?? "nobody";
}
const records = [{ name: "old", weight: 90 }, { name: "new", weight: 10 }];
let seed = 1; const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;       // always the same chance
const count = Object.groupBy(Array.from({ length: 10_000 }, () => answer(records, { random })), (x) => x);
console.log(Object.fromEntries(Object.entries(count).map(([k, v]) => [k, Math.round(v.length / 100) + " %"])));
console.log("old is ill:", answer(records, { healthy: (n) => n !== "old", random }));
```

```text
{ old: '90 %', new: '10 %' }
old is ill: new
```

**Failover** needs a *health check*: Route 53 asks your address from all over the world. If the main system fails, DNS points to a replacement, for example a simple page in S3: "We will be right back."

## CloudFront

:::eli10 The branch around the corner
The factory is in Frankfurt. Instead of every customer in Sydney ordering there, there is a branch around the corner with the most popular things in stock. Only what is missing is fetched from the factory.
:::

**CloudFront** (a *CDN*) keeps copies at hundreds of places around the world.

- pictures, scripts, videos: directly from nearby, your server does not notice anything,
- API answers: not cached, but the encrypted connection starts nearby, and the way to AWS is faster,
- protection: AWS Shield Standard included, WAF can be added,
- outgoing traffic is often cheaper; from EC2 to CloudFront it is free.

```mermaid
flowchart LR
  U["User in Sydney"] --> E["CloudFront Sydney"]
  E -- "/assets/*: from the cache" --> U
  E -- "/api/*: to the load balancer" --> L["ALB Frankfurt"]
  E -- "/uploads/*" --> S[("S3, private")]
```

Set the caching with `Cache-Control` from your app. For files with a fingerprint in the name (`app.3f2a.js`): `public, max-age=31536000, immutable`. For the API: `no-store` or short.

So that nobody bypasses CloudFront: in the security group, allow only the prefix list `com.amazonaws.global.cloudfront.origin-facing`, or make the load balancer private with *VPC origins*. And S3 only through *Origin Access Control*.

## Searching for mistakes

| Sign | Cause |
|---|---|
| certificate stays "Pending validation" | the CNAME is missing or was doubled (`_x.shop.example.shop.example`) |
| browser: name does not match | the certificate does not contain this subdomain |
| `DNS_PROBE_FINISHED_NXDOMAIN` | no entry, or the name servers are not set at the provider |
| redirect loop | load balancer → HTTP → app redirects to HTTPS → again … : `X-Forwarded-Proto` |
| old page still visible | browser or CloudFront cache: create an *invalidation*, look at the header `Age` |

```bash
dig +short api.shop.example
curl -vI https://api.shop.example 2>&1 | grep -E 'subject|expire|HTTP/'
echo | openssl s_client -connect api.shop.example:443 -servername api.shop.example 2>/dev/null | openssl x509 -noout -dates
```

## Practice

:::question Q1. Which three things does HTTPS guarantee?
**Answer:** Nobody reads along, nobody changes anything, and the other side is genuine.
:::

:::question Q2. Why leave the validation CNAME in the DNS?
**Answer:** ACM checks it again at each renewal. Without it, the certificate would expire.
:::

:::question Q3. What is an Alias record good for?
**Answer:** It points to AWS resources whose addresses change, and also works for the main domain.
:::

:::question Q4. Does *.shop.example also apply to shop.example?
**Answer:** No. Request both names in the certificate.
:::

:::question Q5. What does CloudFront bring for an API whose answers are not cached?
**Answer:** The connection is set up near the user, the way through the AWS network is quicker, and there is protection against attacks.
:::

:::exercise Trying out a new version
You want to send 5 % of the users to a completely new system. How, and what is the disadvantage of DNS for this?

**Solution**

Weighted records 95/5, TTL 60. Disadvantage: DNS answers are remembered, many users share one name server, and going back takes time. More exact: weights between two target groups in the **ALB** listener, taking effect at once, with stickiness so that a user does not jump back and forth.
:::

:::exercise Redirect loop
Browser: `ERR_TOO_MANY_REDIRECTS`. ALB with HTTPS, app on port 8000 redirects everything that is not HTTPS. Explain and solve.

**Solution**

The ALB speaks HTTP with the app. The app sees HTTP and answers "please use HTTPS". The browser asks again by HTTPS, and the ALB again by HTTP … Solution: remove the redirect from the app and do it with listener 80 of the ALB, or make the app read `X-Forwarded-Proto`.
:::

:::remember
- ACM: free, renews itself, for ALB and CloudFront.
- Certificates live shorter and shorter: only automatically.
- Alias for load balancers, failover with health checks.
- CloudFront brings files near and protects.
- Redirect in one place only.
:::
