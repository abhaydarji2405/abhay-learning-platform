# What Is Node.js?

:::goals
- Explain what Node.js is and what it is good for
- Compare JavaScript in the browser and on the server
- Understand the idea "one thread, never wait"
- Run a first program
:::

## JavaScript leaves the browser

:::eli10 The waiter who does not wait
In one restaurant, each table has its own waiter. He brings the order to the kitchen and stands there until the food is ready. For 100 tables, you need 100 waiters. In the other restaurant, one single waiter brings the order to the kitchen, goes on to the next table at once, and fetches the food when the kitchen rings a bell. One waiter, 100 tables. Node.js is the second restaurant.
:::

For a long time, JavaScript ran only in web pages. **Node.js** is a program that runs JavaScript directly on a computer, without a browser. It consists of three parts:

```mermaid
flowchart TD
  A["Your JavaScript"] --> B["V8: the engine from Chrome, turns JavaScript into fast machine code"]
  A --> C["Node.js library: files, network, processes"]
  C --> D["libuv: event loop, talks to the operating system"]
```

What is it used for?

- **Web servers and APIs**, chats, live updates
- **Tools** for developers: Vite, ESLint and TypeScript are built with it or run on it
- **Scripts**: rename files, fetch data, automate tasks
- **Desktop apps** (Electron: VS Code, Slack)

It fits especially well to programs that *wait a lot*: for databases, files, other services. It fits less well to programs that calculate for a long time, such as video editing. Chapter 12 shows a way out for these.

## Browser or Node.js?

The language is the same. What lies around it is different:

| | Browser | Node.js |
|---|---|---|
| `document`, `window` | yes | no |
| files, processes, server | no | yes |
| `fetch`, `URL`, timers, `crypto`, `WebSocket` | yes | yes |
| global object | `globalThis` | `globalThis` |
| Who chooses the version? | the visitor | **you** |

The last line is pleasant: on the server, you know exactly which version is running, and you can use the newest language features.

```js
console.log("Node.js", process.version.split(".")[0], "on", process.platform === "win32" ? "Windows" : "a Unix system");
console.log(typeof document, typeof fetch, typeof process);

const words = ["node", "is", "fun"];
console.log(words.map((w) => w.toUpperCase()).join(" "));
```

```text
Node.js v26 on a Unix system
undefined function object
NODE IS FUN
```

## One thread that never waits

```js
import { readFile, writeFile } from "node:fs/promises";

await writeFile("note.txt", "hello from the file");
console.log("1. ask for the file");
const reading = readFile("note.txt", "utf8").then((text) => console.log("3. the file says:", text));
console.log("2. do something else meanwhile");
await reading;
```

```text
1. ask for the file
2. do something else meanwhile
3. the file says: hello from the file
```

Your code runs in **one** thread, line by line. When it asks for a file, Node.js gives the job to the operating system and goes on. When the file is there, your function is called. The place where this is organised is called the **event loop** (chapter 5).

From this follows the most important rule of Node.js:

:::warning Do not block the event loop
If your code calculates for two seconds, **all** users wait for two seconds. There is only one waiter, and he must not sit down.
:::

## Your first server

Six lines, and no other program is needed:

```js local
import { createServer } from "node:http";

const server = createServer((request, response) => {
  response.end(`Hello! You asked for ${request.url}\n`);
});
server.listen(0);                                          // 0 = any free port
await new Promise((ok) => server.once("listening", ok));

const answer = await fetch(`http://localhost:${server.address().port}/tea`);
console.log(answer.status, (await answer.text()).trim());
server.close();
```

```text
200 Hello! You asked for /tea
```

Normally you write `server.listen(3000)`, open `http://localhost:3000` in the browser, and leave the program running.

## Versions

| Kind | Example | For |
|---|---|---|
| **LTS** (long-term support) | 24, 26 | everything serious |
| Current | the newest | trying things out |

LTS versions get security updates for about 30 months. This book uses **Node.js 26**, LTS since October 2026. Almost everything also works in 24.

There are relatives: **Deno** and **Bun**. They also run JavaScript and TypeScript on the server and understand most Node.js programs. Node.js is by far the most widespread, and what you learn here helps you with all three.

## Practice

:::question Q1. What is Node.js?
**Answer:** A program that runs JavaScript outside the browser. It combines the V8 engine with functions for files, network and processes.
:::

:::question Q2. What does not exist in Node.js?
**Answer:** `document` and `window`: there is no page.
:::

:::question Q3. Why can one thread serve thousands of users?
**Answer:** Most of the time, a server waits for databases and networks. Node.js does not stand still meanwhile but serves others.
:::

:::question Q4. What happens if a function calculates for three seconds?
**Answer:** Nothing else runs in this time. All users wait.
:::

:::question Q5. Which version do you choose for a company project?
**Answer:** The newest LTS version, because it gets security updates for a long time.
:::

:::exercise Suitable or not?
(a) A chat with 10,000 people. (b) Calculating the weather for a week. (c) An API in front of a database. (d) A script that renames 500 photos.

**Solution**

(a) Very suitable: much waiting, little calculation. (b) Not directly: pure calculation; take another language or worker threads. (c) Very suitable, the classic case. (d) Suitable: short and practical.
:::

:::exercise Predict the order
```js
console.log("A");
setTimeout(() => console.log("B"), 0);
console.log("C");
```
In which order do the letters appear?

**Solution**

```js
console.log("A");
setTimeout(() => console.log("B"), 0);
console.log("C");
```

```text
A
C
B
```

Also with 0 milliseconds, "B" has to wait until the running code is finished.
:::

:::remember
- Node.js = V8 + library + event loop.
- The same language as in the browser, but files and network instead of a page.
- One thread that never waits; never block it.
- Good for APIs, live apps, tools and scripts.
- Use the LTS version.
:::
