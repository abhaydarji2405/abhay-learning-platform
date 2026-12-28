# Security

:::goals
- Know the most common attacks on Node.js APIs
- Build protection for each of them
- Look after packages and secrets
- Work through a checklist
:::

## Think like a burglar

:::eli10 The house
A burglar does not break down the armoured front door if the cellar window is open. He walks around the house and tries every handle. Security means closing **all** windows, not buying an even thicker door.
:::

Every input is foreign: body, query, header, cookie, file, webhook, and also the answers of other services.

## The most common holes

| Hole | Example | Protection |
|---|---|---|
| **Foreign data** (BOLA) | `/orders/8` shows somebody else's order | owner in the query |
| Too many fields | `{"role":"admin"}` in the body | strict schema, response schema |
| SQL and NoSQL injection | `' OR 1=1`, `{"$ne":""}` | parameters, check types |
| Command injection | file name `; rm -rf /` | `execFile` with a list, never `exec` |
| **SSRF** | `{"url":"http://169.254.169.254/…"}` | see below |
| Path traversal | `../../etc/passwd` | see below |
| Prototype pollution | `{"__proto__": …}` | schema, `Map`, no own deep merge |
| **ReDoS** | regular expression with exponential time | see below |
| Overload | huge bodies, thousands of requests | limits everywhere |

## Paths

```js
import path from "node:path";

function safePath(base, name) {
  const full = path.resolve(base, name);
  if (full !== base && !full.startsWith(base + path.sep)) throw new Error("outside of the folder");
  return full;
}
for (const name of ["photo.png", "a/../b.png", "../../etc/passwd", "/etc/passwd", "../uploads-secret/x"])
  try { console.log(name, "→", safePath("/srv/uploads", name)); } catch (e) { console.log(name, "→", e.message); }
```

```text
photo.png → /srv/uploads/photo.png
a/../b.png → /srv/uploads/b.png
../../etc/passwd → outside of the folder
/etc/passwd → outside of the folder
../uploads-secret/x → outside of the folder
```

`path.sep` matters: without it, `/srv/uploads-secret` would pass, because it starts with `/srv/uploads`. Even better: never use names from the client, but your own IDs.

## Calling foreign addresses (SSRF)

If users may give an address (webhook, picture from the web), your server fetches it, **from inside** your network. There, it reaches things that nobody outside can reach.

```js
import { BlockList, isIP } from "node:net";

const forbidden = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.168.0.0", 16], ["224.0.0.0", 3]])
  forbidden.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]]) forbidden.addSubnet(net, bits, "ipv6");

const isForbidden = (address) => { const v = isIP(address); return v === 0 || forbidden.check(address, v === 6 ? "ipv6" : "ipv4"); };
for (const a of ["8.8.8.8", "169.254.169.254", "10.1.2.3", "::1", "2606:4700::1111", "::ffff:127.0.0.1"]) console.log(a.padEnd(18), isForbidden(a) ? "forbidden" : "ok");
```

```text
8.8.8.8            ok
169.254.169.254    forbidden
10.1.2.3           forbidden
::1                forbidden
2606:4700::1111    ok
::ffff:127.0.0.1   forbidden
```

The check must happen **on the address that is really used**. Otherwise the attacker changes the DNS answer between check and call. So check during the connection:

```js norun
import { Agent } from "undici";
import { lookup } from "node:dns";

const guarded = new Agent({ connect: { lookup: (host, options, done) => lookup(host, { ...options, all: true }, (error, list) => {
  if (!error && list.some((a) => isForbidden(a.address))) error = new Error("address is not allowed");
  if (error) return done(error);
  options.all ? done(null, list) : done(null, list[0].address, list[0].family);
}) } });
await fetch(url, { dispatcher: guarded, redirect: "error", signal: AbortSignal.timeout(5000) });
```

In addition: only `https:`, refuse hosts that are bare IP addresses (`lookup` is not called for them), no redirects, and a limited size for the answer.

## Regular expressions that hang

```js
import { performance } from "node:perf_hooks";

const time = (regex, text) => { const t = performance.now(); regex.test(text); return performance.now() - t; };
const evil = /^(a+)+$/, good = /^a+$/;
for (let i = 0; i < 50; i++) time(evil, "aaaaaaaa!");                          // warm up
const slow = [21, 26].map((n) => time(evil, "a".repeat(n) + "!"));
console.log("5 characters more, many times slower:", slow[1] / slow[0] > 5, "| good one still under 1 ms:", time(good, "a".repeat(10_000) + "!") < 1);
```

```text
5 characters more, many times slower: true | good one still under 1 ms: true
```

With 40 characters, the bad one would block your process for more than an hour. Avoid nested repetitions such as `(a+)+` or `(.*)*`, limit the length first, and never accept patterns from users.

## Headers

`helmet()` sets them all. The most important ones:

| Header | Effect |
|---|---|
| `Strict-Transport-Security` | only HTTPS from now on |
| `Content-Security-Policy` | which scripts may run |
| `X-Content-Type-Options: nosniff` | the browser does not guess the type |
| `X-Frame-Options` / `frame-ancestors` | nobody embeds your page |

**CORS** is not a protection for your API. It only decides which *websites* may read the answers in a browser. `curl` does not care. Never `origin: "*"` together with cookies.

## Packages

Your app consists of 1 % your own code and 99 % foreign code. Attackers take over popular packages.

- `npm ci` with a lock file; read changes to the lock file in pull requests.
- `npm audit --omit=dev` in CI, updates weekly with Renovate or Dependabot.
- Wait a few days with brand-new versions (`min-release-age` in `.npmrc`): most attacks are noticed within hours.
- Installation scripts are a favourite entrance: `ignore-scripts=true` and allow exceptions.
- Fewer packages. Node.js can do many things itself: `fetch`, tests, `.env`, UUIDs, watching.
- Check the spelling: `expres` instead of `express` could be a trap.

## Limiting Node.js itself

The permission model takes away rights from the process:

```js
import { spawnSync } from "node:child_process";

const run = (...flags) => spawnSync(process.execPath, [...flags, "-e", `
  try { require("fs").readFileSync("/etc/hosts"); console.log("could read /etc/hosts"); } catch (e) { console.log(e.code, e.permission); }`],
  { encoding: "utf8", env: {} }).stdout.trim();
console.log(run());
console.log(run("--permission"));
```

```text
could read /etc/hosts
ERR_ACCESS_DENIED FileSystemRead
```

```bash
node --permission --allow-fs-read=/srv/shop --allow-net src/server.js
```

It is a second lock, not a prison for malicious code. In addition come the limits of the container or systemd.

## Secrets

- Never in Git. If it happens anyway: **change** the secret, deleting the commit is not enough.
- In production from a secret store (AWS Secrets Manager, Vault, platform).
- A different one for each environment, with as few rights as possible, exchanged regularly.
- Never in logs, error messages or URLs.
- Compare with `crypto.timingSafeEqual`, create with `crypto.randomBytes`, never `Math.random`.

## Checklist

1. Every route: login? permission? **owner**?
2. Every input: strict schema, size, length.
3. Every output: only listed fields, no internal errors.
4. Limits per user and per address; special ones for login and expensive routes.
5. HTTPS everywhere, cookies `HttpOnly`, `Secure`, `SameSite`.
6. Database not reachable from outside, app user without rights to change tables.
7. Packages checked, image up to date, not root.
8. Logs for logins, rights and money; alarm for unusual things.
9. Backups that somebody has restored.
10. Once a year, let somebody from outside try to break in.

## Practice

:::question Q1. Which hole is the most common one in APIs?
**Answer:** Access to foreign objects by changing the ID, because the check of the owner is missing.
:::

:::question Q2. What is SSRF?
**Answer:** An attacker makes your server call an address of their choice, for example internal services or the metadata of the cloud.
:::

:::question Q3. Does CORS protect against attackers with curl?
**Answer:** No. CORS is a rule for browsers. Real protection comes from login and permissions.
:::

:::question Q4. Why is a slow regular expression so bad, especially in Node.js?
**Answer:** It blocks the only thread. During that time, nobody gets an answer.
:::

:::question Q5. A password was committed yesterday and deleted again today. Enough?
**Answer:** No. It is still in the history, and somebody may have copied it. Change the password.
:::

:::exercise Find five holes
```js norun
app.get("/export", async (req, res) => {
  const { file, user } = req.query;
  const { rows } = await pool.query(`SELECT * FROM orders WHERE user_id = ${user}`);
  fs.writeFileSync("/tmp/" + file, JSON.stringify(rows));
  exec(`gzip /tmp/${file}`, () => res.sendFile("/tmp/" + file + ".gz"));
});
```

**Solution**

1. No login, no owner. 2. SQL injection with `user`. 3. Path traversal with `file`. 4. Command injection with `file` (`x; curl …`). 5. `writeFileSync` blocks everybody; no limit on the number of rows. Better: login, own ID from `req.user`, parameters, and a stream `query → JSON → createGzip() → res`, without any file.
:::

:::exercise Webhook addresses
Customers may register a URL to which you send events. Write down your rules.

**Solution**

Only `https`, only port 443; check the resolved address during the connection (`BlockList`); no redirects; 5 s time limit; only read the first 10 KB of the answer and never show it completely; signature with a secret per customer; sending from a separate network without access to internal things; after many failures, switch it off and inform the customer.
:::

:::remember
- All input is foreign; schema, parameters, limits.
- Owner in every query.
- Check addresses, paths and patterns of users especially strictly.
- Few, checked, slightly older packages.
- Several locks one behind the other.
:::
