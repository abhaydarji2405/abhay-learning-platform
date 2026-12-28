# Files and Paths

:::goals
- Read, write, copy and delete files
- Build paths that work on every system
- Write safely, without half files
- Protect against dangerous file names
:::

## The most important functions

:::eli10 The filing cabinet
In a filing cabinet, you can look at a sheet, put a new one in, add a line, move a folder, or throw something away. The computer can do the same. Just remember: the shredder has no "back" button.
:::

```js
import { appendFile, copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";

await mkdir("data/old", { recursive: true });                // also creates the folders in between
await writeFile("data/list.txt", "tea\n");                   // overwrites!
await appendFile("data/list.txt", "mug\n");
console.log((await readFile("data/list.txt", "utf8")).trimEnd().split("\n"));

await copyFile("data/list.txt", "data/old/copy.txt");
await rename("data/list.txt", "data/shopping.txt");
console.log(await readdir("data"));

const info = await stat("data/shopping.txt");
console.log(info.size, "bytes, file:", info.isFile());
await rm("data", { recursive: true, force: true });           // deletes everything, without asking
```

```text
[ 'tea', 'mug' ]
[ 'old', 'shopping.txt' ]
8 bytes, file: true
```

There are three families: `node:fs/promises` (with `await`, take this one), `node:fs` with callbacks, and with `…Sync`. The last one blocks; use it only at the start and in small scripts.

Without `"utf8"`, `readFile` returns a **Buffer** (raw bytes, next chapter).

## Does the file exist?

Do not ask first and then open. In between, somebody can delete it. Simply try:

```js
import { readFile, writeFile } from "node:fs/promises";

async function readJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return fallback;               // does not exist
    throw new Error(`Cannot read ${path}`, { cause: error });   // everything else is a real problem
  }
}

console.log(await readJson("settings.json", { theme: "light" }));
await writeFile("settings.json", "{ broken");
try { await readJson("settings.json"); } catch (e) { console.log(e.message, "|", e.cause.name); }
```

```text
{ theme: 'light' }
Cannot read settings.json | SyntaxError
```

| Code | Meaning |
|---|---|
| `ENOENT` | does not exist |
| `EACCES`, `EPERM` | no permission |
| `EEXIST` | exists already |
| `EISDIR`, `ENOTDIR` | is (not) a folder |
| `EMFILE` | too many files open at the same time |
| `ENOSPC` | disk full |

## Paths

Never glue paths together with `+ "/" +`. Windows uses `\`, others `/`.

```js
import path from "node:path/posix";                 // normally: "node:path"

console.log(path.join("/data", "photos", "../music", "a.mp3"));
console.log(path.resolve("/data", "b.txt"), path.dirname("/data/b.txt"));
console.log(path.parse("/data/song.final.mp3"));
console.log(path.relative("/data/photos", "/data/music/a.mp3"));
```

```text
/data/music/a.mp3
/data/b.txt /data
{
  root: '/',
  dir: '/data',
  base: 'song.final.mp3',
  ext: '.mp3',
  name: 'song.final'
}
../music/a.mp3
```

`join` puts together, `resolve` makes a complete path out of it, starting from the folder in which the program was started.

## The attack with two dots

:::eli10 "The box next to it, please"
A child may look into box number 5. It says: "Box 5, and then the one next door, and then the cupboard with the sweets." If you simply carry out what is said, the child ends up at the sweets.
:::

If a file name comes from outside, `../../etc/passwd` can be in it (*path traversal*):

```js
import path from "node:path/posix";

function safePath(base, name) {
  const root = path.resolve(base);
  const full = path.resolve(root, "." + path.sep + name);
  if (full !== root && !full.startsWith(root + path.sep)) throw new Error("not allowed: " + name);
  return full;
}

console.log(safePath("/srv/uploads", "cat.jpg"));
for (const bad of ["../../etc/passwd", "a/../../secret"])
  try { safePath("/srv/uploads", bad); } catch (e) { console.log(e.message); }
```

```text
/srv/uploads/cat.jpg
not allowed: ../../etc/passwd
not allowed: a/../../secret
```

The safest way: do not use the user's name at all. Store the file under your own (`crypto.randomUUID()`) and keep the original name in the database.

## Writing without half files

If the program crashes while writing, half a file is left. The trick: write to another file, then **rename**. Renaming is one step for the operating system:

```js
import { open, readFile, rename, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";

async function writeAtomic(path, text) {
  const temp = `${path}.${randomUUID()}.tmp`;
  const file = await open(temp, "wx");                   // x: error if it already exists
  try {
    await file.writeFile(text);
    await file.sync();                                   // really onto the disk
  } catch (e) { await rm(temp, { force: true }); throw e; }
  finally { await file.close(); }
  await rename(temp, path);
}

await writeAtomic("state.json", JSON.stringify({ count: 1 }));
console.log(await readFile("state.json", "utf8"));
```

```text
{"count":1}
```

Whoever reads the file sees either the old or the new state, never half of it.

`await using file = await open(…)` closes the file automatically at the end of the block, without `finally`.

## Finding and watching

```js
import { glob, mkdir, writeFile } from "node:fs/promises";

await mkdir("src/api", { recursive: true });
for (const f of ["src/app.js", "src/api/users.js", "src/readme.md"]) await writeFile(f, "");
const found = await Array.fromAsync(glob("src/**/*.js"));
console.log(found.map((f) => f.replaceAll("\\", "/")).sort());
```

```text
[ 'src/api/users.js', 'src/app.js' ]
```

`for await (const event of watch("src", { recursive: true }))` reports changes. That is how `node --watch` works. Attention: often several events come for one change.

Temporary files belong into `os.tmpdir()`, best with `mkdtemp`, which creates a folder with a unique name.

## Big files

`readFile` loads everything into memory. With 2 GB, that is a problem. Line by line, only one line is in memory:

```js
import { open, writeFile } from "node:fs/promises";

await writeFile("log.txt", Array.from({ length: 1000 }, (_, i) => `${i % 50 ? "INFO" : "ERROR"} line ${i}`).join("\n"));
let errors = 0;
const file = await open("log.txt");
for await (const line of file.readLines()) if (line.startsWith("ERROR")) errors++;
console.log(errors);
```

```text
20
```

Chapter 10 shows more about streams.

## Practice

:::question Q1. Why should you not check first whether a file exists?
**Answer:** Between checking and opening, it can disappear or be created. Try it and handle the error `ENOENT`.
:::

:::question Q2. What is path traversal?
**Answer:** With `../` in a file name, an attacker gets out of the intended folder. Resolve the path and check whether it still lies inside.
:::

:::question Q3. How do you prevent half-written files?
**Answer:** Write into a temporary file and then rename it. Renaming happens in one step.
:::

:::question Q4. What does readFile return without "utf8"?
**Answer:** A Buffer with raw bytes. Right for pictures; for text you need the encoding.
:::

:::question Q5. What does the option recursive do for mkdir and rm?
**Answer:** `mkdir` creates missing folders in between and does not complain if it exists. `rm` deletes a folder with all its content.
:::

:::exercise Diary
Write `add(text)` and `last(n)` for a diary in a file with one JSON object per line. Why is this format good for appending?

**Solution**

```js
import { appendFile, readFile } from "node:fs/promises";

const FILE = "diary.ndjson";
const add = (text) => appendFile(FILE, JSON.stringify({ text, words: text.split(" ").length }) + "\n");
async function last(n) {
  const lines = (await readFile(FILE, "utf8")).trimEnd().split("\n");
  return lines.slice(-n).map((l) => JSON.parse(l));
}

await add("sun all day");
await add("rain\nand wind");
console.log(await last(1));
```

```text
[ { text: 'rain\nand wind', words: 2 } ]
```

A normal JSON array would have to be read, extended and written completely each time. Here only one line is added, and a broken line does not destroy the others. The line break in the text becomes `\n` in the JSON and disturbs nobody.
:::

:::exercise Tidy up
Delete all `.tmp` files in a folder that are older than one hour. Show first what would be deleted.

**Solution**

```js
import { mkdir, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";

await mkdir("work", { recursive: true });
for (const f of ["a.tmp", "b.tmp", "c.txt"]) await writeFile(join("work", f), "x");
const old = new Date(Date.now() - 2 * 3600_000);
await utimes(join("work", "a.tmp"), old, old);                 // make it look old

async function tidy(folder, { dryRun = true } = {}) {
  for (const name of await readdir(folder)) {
    if (!name.endsWith(".tmp")) continue;
    const path = join(folder, name);
    if (Date.now() - (await stat(path)).mtimeMs < 3600_000) continue;
    console.log(dryRun ? "would delete" : "delete", name);
    if (!dryRun) await rm(path);
  }
}
await tidy("work");
await tidy("work", { dryRun: false });
console.log(await readdir("work"));
```

```text
would delete a.tmp
delete a.tmp
[ 'b.tmp', 'c.txt' ]
```

A trial run as the default is a good habit for everything that deletes.
:::

:::remember
- `node:fs/promises`, errors by `error.code`.
- Paths with `join` and `resolve`, never glued.
- Names from outside: check that the path stays inside.
- Write into a temporary file, then rename.
- Big files line by line or as a stream.
:::
