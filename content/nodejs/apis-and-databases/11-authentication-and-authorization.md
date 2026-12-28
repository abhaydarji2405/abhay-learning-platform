# Authentication and Authorization

:::goals
- Store passwords safely
- Build a login with sessions, and one with tokens
- Check permissions and ownership
- Protect against the usual attacks
:::

## Who are you? May you do that?

:::eli10 The swimming pool
At the entrance, you show your ticket: that is authentication. With it, you get a wristband. With a blue band you may go to the big pool, with a green one only to the small one: that is authorization. The band opens your locker, but not the one next to it.
:::

## Passwords

Never store them, only a slow, salted hash with **Argon2id**:

```js local
import argon2 from "argon2";

const options = { type: argon2.argon2id, memoryCost: 19 * 1024, timeCost: 2, parallelism: 1 };
const hash = await argon2.hash("correct horse battery", options);
console.log(hash.split("$").slice(1, 4).join(" "));
console.log(await argon2.verify(hash, "correct horse battery"), await argon2.verify(hash, "wrong"));
console.log("same password, other hash:", hash !== (await argon2.hash("correct horse battery", options)));
```

```text
argon2id v=19 m=19456,t=2,p=1
true false
same password, other hash: true
```

Without a package: `crypto.scrypt`, built into Node.js. Node.js 26 also contains `crypto.argon2`.

Rules for passwords: at least 12 characters, no compulsory special characters, compare with lists of known passwords, allow password managers and pasting.

## Way 1: sessions with a cookie

For websites, this is the best choice. The cookie contains only a random number; the data lie on the server:

```js local
import { createHash, randomBytes } from "node:crypto";
import argon2 from "argon2";
import express from "express";
import request from "supertest";

const users = new Map([["ana@example.com", { id: 1, hash: await argon2.hash("correct horse battery"), role: "customer" }]]);
const sessions = new Map();                                             // really: database or Redis, with an expiry time
const fingerprint = (token) => createHash("sha256").update(token).digest("hex");
const DUMMY = await argon2.hash("nobody has this one");

const app = express().use(express.json());
app.use((req, res, next) => {
  const token = /(?:^|; )sid=([^;]+)/.exec(req.get("cookie") ?? "")?.[1];
  const session = token && sessions.get(fingerprint(token));
  if (session && session.expires > Date.now()) { req.user = session.user; req.sid = fingerprint(token); }
  next();
});

app.post("/login", async (req, res) => {
  const { email, password } = req.body ?? {};
  if (typeof email !== "string" || typeof password !== "string" || password.length > 200) return res.status(422).json({ code: "invalid" });
  const user = users.get(email.toLowerCase());
  const ok = await argon2.verify(user?.hash ?? DUMMY, password);         // always calculate: takes the same time
  if (!user || !ok) return res.status(401).json({ code: "wrong_email_or_password" });
  const token = randomBytes(32).toString("base64url");                   // a NEW session with each login
  sessions.set(fingerprint(token), { user: { id: user.id, role: user.role }, expires: Date.now() + 14 * 86_400_000 });
  res.cookie("sid", token, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 14 * 86_400_000 }).json({ id: user.id });
});
app.post("/logout", (req, res) => { sessions.delete(req.sid); res.clearCookie("sid").sendStatus(204); });
app.get("/me", (req, res) => (req.user ? res.json(req.user) : res.status(401).json({ code: "login_required" })));

const api = request(app);
console.log((await api.post("/login").send({ email: "ana@example.com", password: "nope" })).body);
const r = await api.post("/login").send({ email: "ana@example.com", password: "correct horse battery" });
const cookie = r.headers["set-cookie"][0];
console.log(cookie.replace(/sid=[^;]+/, "sid=…").replace(/Expires=[^;]+; /, ""));
console.log((await api.get("/me").set("Cookie", cookie.split(";")[0])).body);
await api.post("/logout").set("Cookie", cookie.split(";")[0]);
console.log((await api.get("/me").set("Cookie", cookie.split(";")[0])).status);
```

```text
{ code: 'wrong_email_or_password' }
sid=…; Max-Age=1209600; Path=/; HttpOnly; Secure; SameSite=Lax
{ id: 1, role: 'customer' }
401
```

- `httpOnly`: JavaScript cannot read it. `secure`: only over HTTPS. `sameSite: "lax"`: other websites cannot send POST requests with it.
- Only the **fingerprint** is stored. Whoever steals the table cannot use the sessions.
- Logging out works at once, everywhere.

## Way 2: tokens

For apps and several services: a short-lived signed JWT, plus a refresh token.

```js local
import { SignJWT, jwtVerify, errors } from "jose";

const key = new TextEncoder().encode("a-secret-with-at-least-32-characters!");
const issue = (user, lifetime = "10m") => new SignJWT({ role: user.role })
  .setProtectedHeader({ alg: "HS256" }).setSubject(String(user.id))
  .setIssuer("https://auth.shop.example").setAudience("shop-api").setIssuedAt().setExpirationTime(lifetime).sign(key);

async function authenticate(token) {
  const { payload } = await jwtVerify(token, key, { algorithms: ["HS256"], issuer: "https://auth.shop.example", audience: "shop-api" });
  return { id: Number(payload.sub), role: payload.role };
}

const token = await issue({ id: 1, role: "customer" });
console.log(await authenticate(token));
const [h, , s] = token.split(".");
const forged = [h, Buffer.from('{"sub":"1","role":"admin"}').toString("base64url"), s].join(".");
for (const bad of [forged, await issue({ id: 1 }, "-1m"), "nonsense"])
  try { await authenticate(bad); } catch (e) { console.log(e instanceof errors.JOSEError, e.code); }
```

```text
{ id: 1, role: 'customer' }
true ERR_JWS_SIGNATURE_VERIFICATION_FAILED
true ERR_JWT_EXPIRED
true ERR_JWS_INVALID
```

If the tokens come from a login service (Auth0, Cognito, Keycloak), check them with its public keys:

```js norun
import { createRemoteJWKSet, jwtVerify } from "jose";
const keys = createRemoteJWKSet(new URL("https://login.example/.well-known/jwks.json"));      // loads and caches
const { payload } = await jwtVerify(token, keys, { algorithms: ["RS256", "ES256"], issuer, audience });
```

**Refresh tokens** are random values in the database, valid once. If an already used one appears, it was stolen: delete the whole chain.

```mermaid
sequenceDiagram
  participant A as App
  participant S as Server
  A->>S: login
  S-->>A: access (10 min) + refresh R1
  A->>S: access expired, send R1
  S-->>A: new access + R2, R1 is used
  Note over A,S: somebody sends R1 again
  S-->>A: 401, all sessions of this chain end
```

## Authorization

```js local
import express from "express";
import request from "supertest";

const RIGHTS = { customer: ["orders:read"], support: ["orders:read", "orders:read:all"], admin: ["orders:read", "orders:read:all", "orders:refund"] };
const can = (user, right) => RIGHTS[user?.role]?.includes(right) ?? false;
const requires = (right) => (req, res, next) =>
  !req.user ? res.status(401).json({ code: "login_required" }) : can(req.user, right) ? next() : res.status(403).json({ code: "forbidden" });

const orders = [{ id: 1, customerId: 7 }, { id: 2, customerId: 8 }];
// the owner is part of the query, not a check afterwards that one can forget
const findOrder = (id, user) => orders.find((o) => o.id === id && (can(user, "orders:read:all") || o.customerId === user.id));

const app = express();
app.use((req, res, next) => { const [id, role] = (req.get("X-Test-User") ?? "").split(":"); if (id) req.user = { id: Number(id), role }; next(); });
app.get("/orders/:id", requires("orders:read"), (req, res) => {
  const order = findOrder(Number(req.params.id), req.user);
  return order ? res.json(order) : res.status(404).json({ code: "not_found" });            // 404, not 403
});
app.post("/orders/:id/refunds", requires("orders:refund"), (req, res) => res.sendStatus(201));

const as = (user, method, path) => request(app)[method](path).set("X-Test-User", user).then((r) => r.status);
console.log("own", await as("7:customer", "get", "/orders/1"), "| foreign", await as("7:customer", "get", "/orders/2"),
  "| support", await as("9:support", "get", "/orders/2"), "| refund", await as("9:support", "post", "/orders/2/refunds"),
  await as("1:admin", "post", "/orders/2/refunds"), "| nobody", (await request(app).get("/orders/1")).status);
```

```text
own 200 | foreign 404 | support 200 | refund 403 201 | nobody 401
```

**Closed by default**: put the check `requires login` in front of all routes and keep a short list of public ones. Then a forgotten check is no hole.

## The usual attacks

| Attack | Protection |
|---|---|
| Trying passwords | limit per account **and** address, growing waiting time, second factor |
| Stolen password lists | compare with known lists (Have I Been Pwned), passkeys |
| XSS steals tokens | cookie with `httpOnly`; no tokens in `localStorage` |
| CSRF | `SameSite`, check the `Origin` header, only accept JSON |
| Finding out accounts | same answer, same time |
| Password reset | random token, stored as a hash, 30 minutes, once; end all sessions afterwards |

**Passkeys** (WebAuthn) replace passwords by fingerprint or face: nothing that could be stolen or guessed. The package `@simplewebauthn/server` helps.

Do not build everything yourself: **Better Auth** and **Passport** are libraries, Auth0, Clerk, Cognito and Keycloak are complete services.

## Practice

:::question Q1. Why Argon2 and not SHA-256 for passwords?
**Answer:** SHA-256 is very fast, so attackers can try billions per second. Argon2id is slow on purpose and needs a lot of memory.
:::

:::question Q2. Why is a hash calculated even if the user does not exist?
**Answer:** So that the answer takes the same time. Otherwise an attacker could measure which addresses exist.
:::

:::question Q3. What is the advantage of sessions over JWTs?
**Answer:** They can be ended at once, and the cookie contains no data. The price is one look into the store for each request.
:::

:::question Q4. Which things do you check in a JWT?
**Answer:** Signature with a fixed list of algorithms, expiry time, issuer and audience.
:::

:::question Q5. Why 404 for a foreign order?
**Answer:** 403 would confirm that it exists. In addition, the query with the owner simply finds nothing.
:::

:::exercise Log out everywhere
"Log out on all devices", with sessions and with JWTs. How?

**Solution**

Sessions: `DELETE FROM sessions WHERE user_id = $1`, effective at once. JWTs: delete all refresh tokens; the access tokens still work until they expire (at most 10 minutes). If that is too long, store `token_version` with the user, write it into the token, and compare it with each request. But then you ask the database each time and have given up the advantage of JWTs.
:::

:::exercise Find the hole
```js norun
app.get("/invoices/:id", requireLogin, async (req, res) => {
  const { rows } = await pool.query("SELECT * FROM invoices WHERE id = $1", [req.params.id]);
  res.json(rows[0]);
});
app.patch("/me", requireLogin, async (req, res) => { await users.update(req.user.id, req.body); res.sendStatus(204); });
```

**Solution**

1. Everybody can read every invoice: `AND customer_id = $2` with `req.user.id` is missing. 2. A missing invoice gives 200 with an empty body instead of 404. 3. `req.body` goes unchecked into the update: `{"role": "admin"}` makes you an administrator. A strict schema with allowed fields is needed.
:::

:::remember
- Argon2id for passwords, the same answer and time for all errors.
- Websites: session cookie with `httpOnly`, `secure`, `sameSite`.
- Apps: short JWT + single-use refresh token.
- Owner in the query; everything closed by default.
- Take proven libraries and services.
:::
