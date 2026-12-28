# Processes and Worker Threads

:::goals
- Start other programs safely
- Move heavy calculations into worker threads
- Choose between worker, child process and cluster
- React to signals
:::

## Helpers

:::eli10 The cook and the assistants
The cook must not stand at the mixer for an hour, or nobody gets any food. So an assistant does the mixing. The cook only says "Please mix this", and is told when it is finished. Meanwhile, the cook goes on cooking.
:::

| | What | Memory | For |
|---|---|---|---|
| **Worker thread** | second JavaScript thread in the same process | separate, can share some | calculating in JavaScript |
| **Child process** | another program | completely separate | `git`, `ffmpeg`, Python |
| **Cluster** | several copies of the server | completely separate | using all cores for requests |

None of them is needed for **waiting** (database, network). The event loop does that best.

## Worker threads

```js local
import { Worker } from "node:worker_threads";
import { once } from "node:events";

const code = `
  const { parentPort, workerData } = require("node:worker_threads");
  let count = 0;
  for (let n = 2; n < workerData.to; n++) {
    let prime = true;
    for (let d = 2; d * d <= n; d++) if (n % d === 0) { prime = false; break; }
    if (prime) count++;
  }
  parentPort.postMessage(count);
`;

let others = 0;
const timer = setInterval(() => others++, 1);
const worker = new Worker(code, { eval: true, workerData: { to: 300_000 } });     // normally: new URL("./primes.js", import.meta.url)
const [count] = await once(worker, "message");
clearInterval(timer);
console.log(count, "primes. The main thread stayed free:", others > 3);
```

```text
25997 primes. The main thread stayed free: true
```

Data are **copied** when they are sent (*structured clone*). With large amounts, that costs time. An `ArrayBuffer` can be handed over instead (`transferList`), or shared (`SharedArrayBuffer`).

Starting a worker takes about 10 to 50 ms. So you do not start one for each task, but keep a few and give them work: a **worker pool**. Do not write it yourself; the package **Piscina** does it well:

```js norun
import { Piscina } from "piscina";
const pool = new Piscina({ filename: new URL("./resize.js", import.meta.url).href, maxThreads: 4 });
app.post("/thumbnail", async (req, res) => res.type("webp").send(await pool.run(req.body)));
```

If the work takes more than a second or two, a job queue with separate worker programs is usually better (volume 2, chapter 12).

## Other programs

```js local
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
const { stdout } = await run(process.execPath, ["-p", "6 * 7"], { timeout: 5000 });
console.log("result:", stdout.trim());

try { await run(process.execPath, ["-e", "console.error('no space'); process.exit(3)"]); }
catch (e) { console.log("code", e.code, "|", e.stderr.trim()); }

const child = spawn(process.execPath, ["-e", "for (let i = 1; i < 4; i++) console.log('step', i)"]);
for await (const piece of child.stdout.setEncoding("utf8")) process.stdout.write(piece);
```

```text
result: 42
code 3 | no space
step 1
step 2
step 3
```

- `execFile` collects the output and gives it back at the end. `spawn` delivers it as a stream: for a lot of output or long-running programs.
- Always with `timeout` or `signal`.

:::warning Never exec with foreign text
``exec(`convert ${name} out.png`)`` starts a shell. If `name` is `a.png; rm -rf ~`, the second command runs as well (*command injection*). With `execFile` and `spawn`, the arguments are a list and are never interpreted by a shell.
:::

A file name may also begin with `-` and be understood as an option. Put `--` before it, or `./`.

## Cluster: using all cores

One Node.js process uses one core for your code. For a server with 8 cores, start several processes that share the port:

```js norun
import cluster from "node:cluster";
import { availableParallelism } from "node:os";

if (cluster.isPrimary) {
  for (let i = 0; i < availableParallelism(); i++) cluster.fork();
  cluster.on("exit", (worker, code) => { if (!worker.exitedAfterDisconnect) cluster.fork(); });
} else {
  await import("./server.js");
}
```

Today, you rarely write this yourself: containers (one process each, several containers) or `pm2` do it. Volume 3 explains it. Remember: the processes **share no memory**. Sessions and counters belong into Redis or the database.

## Signals

The operating system tells your program things through signals:

| Signal | Comes from | Meaning |
|---|---|---|
| `SIGINT` | Ctrl+C | please stop |
| `SIGTERM` | Docker, systemd, Kubernetes | please stop |
| `SIGKILL` | after a time limit, or lack of memory | killed; cannot be caught |

```js local
import { setTimeout as sleep } from "node:timers/promises";

let stopping = false;
process.on("SIGTERM", async () => {
  if (stopping) return;
  stopping = true;
  console.log("finishing work …");
  await sleep(10);
  console.log("connections closed");
  clearInterval(work);
});
const work = setInterval(() => {}, 1000);
process.kill(process.pid, "SIGTERM");
```

```text
finishing work …
connections closed
```

If nothing is left to do, the program ends by itself with code 0.

## Practice

:::question Q1. When do you need a worker thread?
**Answer:** For long calculations in JavaScript that would block the event loop. Not for waiting for databases or networks.
:::

:::question Q2. What is the difference between spawn and execFile?
**Answer:** `spawn` delivers the output as a stream while the program runs. `execFile` collects it and returns it at the end.
:::

:::question Q3. Why is exec with user input dangerous?
**Answer:** It starts a shell that also executes characters such as `;` and `$( )`. With a list of arguments, that is not possible.
:::

:::question Q4. Do cluster processes share variables?
**Answer:** No. Each has its own memory.
:::

:::question Q5. Which signal can you not catch?
**Answer:** `SIGKILL`. The process ends immediately, without cleaning up.
:::

:::exercise Choose
(a) Create a PDF with 200 pages in JavaScript. (b) 500 database queries. (c) Convert a video with ffmpeg. (d) An API uses only one of 8 cores.

**Solution**

(a) Worker thread or a job in a separate program. (b) Neither: `mapLimit` with the event loop. (c) `spawn("ffmpeg", […])`, in a job. (d) Several processes: containers, cluster or pm2.
:::

:::exercise A program with a memory limit
Write `runScript(code, ms)`, which runs foreign JavaScript code in a child process, with a time limit and without access to files. Is this safe enough for code by strangers?

**Solution**

```js local
import { execFile } from "node:child_process";
import { promisify } from "node:util";

async function runScript(code, ms = 1000) {
  try {
    const { stdout } = await promisify(execFile)(process.execPath,
      ["--permission", "--max-old-space-size=64", "-e", code], { timeout: ms, env: {}, maxBuffer: 10_000 });
    return stdout.trim();
  } catch (e) { return e.killed ? "stopped: too slow" : /ERR_ACCESS_DENIED/.test(e.stderr) ? "stopped: no access" : "error"; }
}

console.log(await runScript("console.log(1 + 1)"));
console.log(await runScript("while (true);", 300));
console.log(await runScript("require('fs').readFileSync('/etc/hosts')"));
```

```text
2
stopped: too slow
stopped: no access
```

The permission model of Node.js protects against mistakes, but is **not** meant as a prison for hostile code. For strangers, you need stronger walls: separate small virtual machines (Firecracker, gVisor) without network and without secrets.
:::

:::remember
- Waiting: event loop. Calculating: worker thread. Other programs: child process. More cores: more processes.
- `execFile` and `spawn` with a list of arguments, never `exec` with foreign text.
- Workers cost time to start; keep a pool.
- Processes share no memory.
- React to `SIGTERM`: finish, close, end.
:::
