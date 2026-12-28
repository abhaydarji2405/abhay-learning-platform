# Authentication and Security

:::goals
- Tell authentication and authorization apart
- Choose between session, API key, token and OAuth
- Understand the login with OAuth 2 and OpenID Connect
- Know the rules that every API needs
:::

## Two questions

:::eli10 The school trip
At the bus, the teacher asks: "Who are you?" and looks at the list. That is **authentication**. Then: "Are you allowed to sit at the front?" That is **authorization**. You can be on the list and still not be allowed to drive the bus.
:::

First who, then what. 401 belongs to the first question, 403 to the second one.

## The ways to show who you are

| Way | Good for | How |
|---|---|---|
| **Session cookie** | websites | random number in a cookie, data on the server |
| **API key** | servers of partners | long secret in a header |
| **Access token (JWT)** | apps, several services | signed ticket, valid for minutes |
| **OAuth 2** | access in the name of a user | "This app may see my calendar" |
| **mTLS** | machines in high-security areas | both sides show certificates |

Basic Auth (name and password in each request) is only acceptable inside, over HTTPS.

## API keys

```js
import { createHash, randomBytes } from "node:crypto";

const makeKey = () => `shop_live_${randomBytes(24).toString("base64url")}`;
const hash = (key) => createHash("sha256").update(key).digest("hex");

const key = makeKey();                       // shown to the customer ONCE
const row = { hash: hash(key), hint: key.slice(-4), scopes: ["orders:read"], last_used: null };

console.log(key.slice(0, 10), key.length, "|", Object.keys(row).join(", "));
console.log(hash(key) === row.hash, hash(key + "x") === row.hash);
```

```text
shop_live_ 42 | hash, hint, scopes, last_used
true false
```

- Store only the hash. A fast hash is enough here, because the key is long and random (unlike a password).
- The prefix (`shop_live_`, `shop_test_`) shows the kind, and scanners for secrets find it when it lands on GitHub.
- Give each key only the rights it needs, an expiry date, and let customers have two at the same time, so that they can change them without a gap.

## Tokens

A **JWT** has three parts: header, content, signature. Everybody can read the content, but nobody can change it without breaking the signature.

```js
import { createHmac } from "node:crypto";

const b64 = (x) => Buffer.from(JSON.stringify(x)).toString("base64url");
const sign = (text) => createHmac("sha256", "server-secret").update(text).digest("base64url");

const body = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: "usr_3", scope: "orders:read", exp: 1798453800 })}`;
const token = `${body}.${sign(body)}`;

const [h, p, s] = token.split(".");
console.log(JSON.parse(Buffer.from(p, "base64url")));
const forged = b64({ sub: "usr_1", scope: "admin", exp: 1798453800 });
console.log("real:", sign(`${h}.${p}`) === s, "| forged:", sign(`${h}.${forged}`) === s);
```

```text
{ sub: 'usr_3', scope: 'orders:read', exp: 1798453800 }
real: true | forged: false
```

In real code, always use a library, and check: signature, `exp` (expired?), `iss` (who issued it?), `aud` (is it for me?), and allow only the algorithms that you expect.

**Access tokens** live for 5 to 15 minutes and cannot be called back. A **refresh token** lives for weeks, is stored in the database, can be used only once, and gives a new pair.

## OAuth 2 and OpenID Connect

:::eli10 The key for the valet
Some expensive cars have a second key for the parking attendant. It opens the door and starts the engine, but not the boot, and only for a few kilometres. You do not give away your main key. OAuth gives other apps such a small key.
:::

"Sign in with …" works like this (*authorization code flow with PKCE*):

```mermaid
sequenceDiagram
  participant U as User
  participant A as App
  participant I as Login service
  participant P as API
  A->>U: go to the login service
  U->>I: password, passkey, "yes, allowed"
  I-->>A: a code, valid for one minute
  A->>I: code + proof that I started this (PKCE)
  I-->>A: access token, refresh token, ID token
  A->>P: Authorization: Bearer access token
```

- The app never sees the password.
- **OAuth 2** is about *access*, **OpenID Connect** adds *who it is* (the ID token).
- The old "implicit" and "password" flows are out. OAuth 2.1 puts the good rules together: always PKCE, exact redirect addresses.
- Servers among themselves use the *client credentials flow*.

:::tip Do not build your own login service
Use a finished one: Keycloak, Auth0, Cognito, Clerk, Entra ID, or a well-maintained library. Your API only checks tokens.
:::

## Where does the browser keep the token?

In a cookie with `HttpOnly; Secure; SameSite=Lax`. JavaScript cannot read it, so a script that was smuggled in cannot steal it. `localStorage` can be read by every script on the page. With cookies, protect changing requests against **CSRF**: `SameSite`, plus checking the `Origin` header.

## Authorization

- **Roles** (RBAC): admin, editor, reader.
- **Rights** (scopes): `orders:read`, `orders:refund`.
- **Ownership**: only your own orders. The most important check, and the one most often forgotten.

```sql norun
SELECT * FROM orders WHERE id = $1 AND customer_id = $2;      -- $2 comes from the token
```

For complicated rules ("may see it if a member of the team that shared the folder"), there are own systems (ReBAC: OpenFGA, SpiceDB; policies: OPA, Cedar).

## CORS in three sentences

Browsers do not let a page of `shop.example` read answers of `api.example`, unless the API allows it with `Access-Control-Allow-Origin`. For special requests, they first ask with `OPTIONS`. CORS protects **users in the browser**, not your API: curl does not care about it.

## The minimum list

- [ ] HTTPS everywhere, HSTS on
- [ ] Everything is closed by default; public addresses are on a list
- [ ] Ownership is checked in each query, tested with a second user
- [ ] Passwords with Argon2id; passkeys if possible; second factor for admins
- [ ] Limits for login attempts and for everything expensive
- [ ] Input is checked, unknown fields are refused
- [ ] Errors and logs contain no secrets
- [ ] Keys can be changed without a gap

## Practice

:::question Q1. What is the difference between authentication and authorization?
**Answer:** Authentication: who are you? Authorization: may you do this?
:::

:::question Q2. Is the content of a JWT secret?
**Answer:** No. It is only encoded and can be read by everybody. The signature protects it against changes, not against reading.
:::

:::question Q3. Why do access tokens live only for minutes?
**Answer:** They are valid without asking the database, so they cannot be called back. If one is stolen, it is worthless soon.
:::

:::question Q4. What does OAuth give to a foreign app?
**Answer:** Limited access to certain data in the name of the user, without the password, and the user can take it back.
:::

:::question Q5. Does CORS protect your API from attackers?
**Answer:** No, only users in browsers from foreign websites. Everything outside a browser ignores CORS.
:::

:::exercise Choose the way
(a) A shop's own website. (b) A partner's server fetches orders each night. (c) A calendar app wants to read a user's appointments at your service. (d) Your order service calls your payment service.

**Solution**

(a) Session cookie, `HttpOnly`. (b) API key with few rights or OAuth client credentials. (c) OAuth 2 with authorization code and PKCE, scope `calendar:read`. (d) Short-lived tokens for services or mTLS, or the identity that the cloud gives (IAM).
:::

:::exercise An API key is on GitHub
A customer has published their key by mistake. What do you do in which order?

**Solution**

1. Declare the key invalid at once; deleting it on GitHub is not enough. 2. Give the customer a new one. 3. Look in the logs what was done with the old one, and from where. 4. Inform the customer. 5. For the future: a prefix that scanners recognise, alarms for unusual use, keys limited to addresses and rights.
:::

:::remember
- First who (401), then what (403).
- Cookie for browsers, key or client credentials for servers, OAuth for foreign apps.
- JWT: readable, signed, short-lived. Always check with a library.
- Ownership in every query.
- Everything closed by default, everything limited.
:::
