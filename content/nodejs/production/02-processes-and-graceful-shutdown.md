# Processes and Graceful Shutdown

:::goals
- Use all CPU cores
- Decide between cluster, pm2, containers and systemd
- Shut down without losing a request
- Build health checks that say the right thing
:::

## One process, one core

:::eli10 One cook, eight stoves
Your cook can only work at one stove. The kitchen has eight. Either you hire eight cooks (processes), or seven stoves stay cold. All cooks take orders from the same counter.
:::

JavaScript in a Node.js process uses **one** core. For more, you start several processes. There are these ways:

| Way | How | When |
|---|---|---|
| **Several containers** | the platform starts N copies | the usual way today |
| **node:cluster** | one main process, N workers on one port | one server without containers |
| **pm2** | tool with cluster, restart, log | one server, comfortable |
| **systemd** with `shop@1`, `shop@2` | several services behind Nginx | one Linux server |
| `worker_threads` | not for requests, but for calculations | see volume 1 |

```js
import cluster from "node:cluster";
import { createServer } from "node:http";
import { availableParallelism } from "node:os";

if (cluster.isPrimary) {
  const count = Math.min(2, availableParallelism());
  for (let i = 0; i < count; i++) cluster.fork();
  let ready = 0;
  cluster.on("listening", async (worker, { port }) => {
    if (++ready < count) return;
    const ids = new Set();
    for (let i = 0; i < 10; i++) ids.add(await (await fetch(`http://localhost:${port}`, { headers: { Connection: "close" } })).text());
    console.log("answers came from", ids.size, "processes");
    for (const w of Object.values(cluster.workers)) w.disconnect();
  });
} else {
  createServer((req, res) => res.end(String(process.pid))).listen(0);
}
```

```text
answers came from 2 processes
```

The processes **share no memory**. A `Map` as a cache or session store exists once per process. What everybody must know belongs in Redis or the database.

How many? As many as cores, or a bit less if the database is on the same machine. And remember: pool size × processes = connections (next chapter).

## pm2

```js norun
// ecosystem.config.cjs
module.exports = { apps: [{
  name: "shop", script: "src/server.js", instances: "max", exec_mode: "cluster",
  max_memory_restart: "500M", kill_timeout: 35_000, wait_ready: true, listen_timeout: 10_000,
  env_production: { NODE_ENV: "production" },
}] };
```

```bash
pm2 start ecosystem.config.cjs --env production
pm2 reload shop          # one process after the other, without a gap
pm2 logs shop
pm2 startup && pm2 save  # also after a reboot
```

With `wait_ready`, your program tells pm2 when it is ready: `process.send?.("ready")`. In containers, you do **not** need pm2: the platform does that job.

## Shutting down politely

:::eli10 The shop closes
At six, the shop closes. A bad shop turns off the light immediately, and the customers stand in the dark. A good shop locks the entrance, serves everybody who is still inside, and only then turns off the light.
:::

With each new version, the platform sends **SIGTERM**, waits (often 10–30 seconds), and then kills with SIGKILL. In between, you must:

```mermaid
flowchart TD
  A["SIGTERM"] --> B["readiness answers 503"]
  B --> C["wait a few seconds: load balancer notices it"]
  C --> D["server.close(): no new connections"]
  D --> E["finish running requests"]
  E --> F["close pool, Redis, queue"]
  F --> G["process ends by itself"]
  A -. "after 25 s" .-> X["emergency: exit(1)"]
```

A complete example. It starts a server, sends itself the signal while a request is running, and the request still gets its answer:

```js local
import express from "express";
import { setTimeout as sleep } from "node:timers/promises";

const app = express();
let stopping = false;
app.get("/health/live", (req, res) => res.json({ status: "alive" }));
app.get("/health/ready", (req, res) => (stopping ? res.status(503).json({ status: "stopping" }) : res.json({ status: "ready" })));
app.get("/slow", async (req, res) => { await sleep(300); res.json({ done: true }); });

const pool = { end: async () => console.log("4. pool closed") };
const server = app.listen(0);

async function shutdown(signal, { notice = 100, limit = 25_000 } = {}) {      // notice: 5–10 s in production
  if (stopping) return;
  stopping = true;
  console.log(`1. ${signal}: not ready any more`);
  setTimeout(() => { console.error("too slow, ending hard"); process.exit(1); }, limit).unref();
  await sleep(notice);                                                         // still answers everything!
  console.log("2. no new connections");
  const closed = new Promise((ok) => server.close(ok));                        // also closes idle connections
  await closed;
  await pool.end();
  console.log("5. ending with code", process.exitCode ?? 0);
}
for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => shutdown(signal));

server.on("listening", async () => {
  const base = `http://localhost:${server.address().port}`;
  const slow = fetch(`${base}/slow`).then(async (r) => console.log("3. running request finished:", await r.json()));
  await sleep(50);
  process.kill(process.pid, "SIGTERM");
  await sleep(20);
  console.log("   ready:", (await fetch(`${base}/health/ready`)).status, "live:", (await fetch(`${base}/health/live`)).status);
  await slow;
});
```

```text
1. SIGTERM: not ready any more
   ready: 503 live: 200
2. no new connections
3. running request finished: { done: true }
4. pool closed
5. ending with code 0
```

- Why wait first? The load balancer only notices after its next check that you no longer want requests. If you close immediately, requests hit a closed door (502).
- `server.close()` closes idle connections as well. Long-lived ones (SSE, WebSocket) you must end yourself; after a limit, `server.closeAllConnections()` helps.
- Do not call `process.exit(0)` at the end. If everything is closed, Node.js ends by itself. If it does not, something is still open, and that is good to know.

:::warning npm start swallows signals
In a container, start with `CMD ["node", "src/server.js"]`, not with `npm start`. npm stands in between, and the signal may not arrive or not arrive properly.
:::

## Health checks

| | `/health/live` | `/health/ready` |
|---|---|---|
| Question | Is the process alive? | May requests come? |
| If not | restart | do not send any requests, but let it live |
| Checks | nothing except "I answer" | shutting down? pool OK? |

**Never** check the database in `live`. If it is down, all your processes would be restarted for nothing, and when it comes back, nobody is there.

## After an unexpected error

```js norun
process.on("uncaughtException", (error) => { log.fatal({ err: error }, "crash"); shutdown("uncaughtException"); process.exitCode = 1; });
```

After such an error, the state is unknown. Finish politely, and let the platform start a new process.

## Practice

:::question Q1. Why several processes?
**Answer:** One process uses only one core for JavaScript. Several processes use all cores, and if one crashes, the others continue.
:::

:::question Q2. What is the problem with a Map as a cache in several processes?
**Answer:** Each process has its own. One could still return old values after another has deleted them.
:::

:::question Q3. What comes first after SIGTERM?
**Answer:** Readiness to 503, then wait briefly so that the load balancer sends nothing new, and only then `server.close()`.
:::

:::question Q4. Why does the live check not ask the database?
**Answer:** A database failure would restart all processes, which does not help and makes everything worse.
:::

:::question Q5. What is the emergency timer for?
**Answer:** If a request hangs, the process would otherwise never end. It must be finished before the platform sends SIGKILL.
:::

:::exercise Fit the times together
The platform kills after 30 s. The load balancer checks every 5 s and removes after 2 failures. The longest request may take 15 s. Choose `notice` and `limit`.

**Solution**

Notice: 2 × 5 s = 10 s, better 11 s. After that at most 15 s for running requests = 26 s. Limit: 28 s, shortly before the 30 s. Close! Better: check every 2 s, then a notice of 5 s is enough. Or allow the platform 60 s.
:::

:::exercise A worker as well
What does polite shutdown look like for a queue worker?

**Solution**

After SIGTERM, take no new job, finish the running one, then close the connections (BullMQ: `await worker.close()`). If the job lasts longer than the limit, it is broken off and must be able to run again: so jobs are idempotent and long ones are divided into steps.
:::

:::remember
- One process per core; containers, cluster, pm2 or systemd.
- Processes share no memory.
- SIGTERM: not ready → wait → close → finish → close the pool → end.
- `live` = am I alive, `ready` = send me requests.
- Start `node` directly in the container.
:::
