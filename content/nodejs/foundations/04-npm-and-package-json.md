# npm and package.json

:::goals
- Read and write a package.json
- Install packages and understand version numbers
- Use the lock file and scripts
- Choose packages carefully
:::

## The biggest library in the world

:::eli10 Borrowing instead of building
You do not have to build every toy yourself. In the town library, there are millions, for free. But look before you borrow: is it complete? Has somebody played with it recently? And do not carry home ten boxes if you only need one ball.
:::

**npm** is two things: a huge collection of packages (npmjs.com), and the program that installs them. It comes with Node.js.

```bash
mkdir shop && cd shop
npm init -y                      # creates package.json
npm pkg set type=module
npm install express              # needed for running
npm install --save-dev vitest    # only for development
```

```json
{
  "name": "shop",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "engines": { "node": ">=26" },
  "scripts": {
    "dev": "node --watch --env-file=.env src/server.js",
    "start": "node src/server.js",
    "test": "vitest run",
    "check": "npm run test && npm audit"
  },
  "dependencies": { "express": "^5.3.0" },
  "devDependencies": { "vitest": "^5.1.2" }
}
```

`"private": true` prevents that you publish the project by mistake.

## What lies where?

```mermaid
flowchart LR
  P["package.json: what I want"] --> L["package-lock.json: what exactly was installed"]
  L --> N["node_modules/: the files"]
```

| | In Git? |
|---|---|
| `package.json` | yes |
| `package-lock.json` | **yes** |
| `node_modules/` | **no** (`.gitignore`) |

## Version numbers

`5.3.0` = **big . medium . small** (*semantic versioning*):

- small (patch): a mistake was repaired
- medium (minor): something new, nothing broken
- big (major): **something can break**

| Written | Allows |
|---|---|
| `^5.3.0` | 5.3.0 up to below 6.0.0 (the default) |
| `~5.3.0` | 5.3.0 up to below 5.4.0 |
| `5.3.0` | exactly this one |

```js
const parse = (v) => v.split(".").map(Number);
const newer = (a, b) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]; return true; };

function allows(range, version) {
  const sign = range[0], min = parse(range.replace(/^[\^~]/, "")), v = parse(version);
  if (!newer(v, min)) return false;
  if (sign === "^") return min[0] > 0 ? v[0] === min[0] : v[0] === 0 && v[1] === min[1];
  if (sign === "~") return v[0] === min[0] && v[1] === min[1];
  return v.join() === min.join();
}

console.log(allows("^5.3.0", "5.9.1"), allows("^5.3.0", "6.0.0"), allows("~5.3.0", "5.4.0"), allows("^0.45.4", "0.46.0"));
```

```text
true false false false
```

The last example shows a special rule: with a zero at the front, the *medium* number may break something.

## npm install or npm ci?

- `npm install`: for working; may change the lock file.
- **`npm ci`**: for servers and CI; installs **exactly** what is in the lock file and stops if something does not fit.

Without a lock file, you and the server get different versions, and "it works on my computer" begins.

## Scripts

`npm run dev` runs the command from `scripts`. Programs from `node_modules/.bin` are found automatically. Without npm, even faster: `node --run dev`.

`npx` runs a package without installing it permanently: `npx prettier . --check`.

## Keeping it up to date

```bash
npm outdated                 # what is old?
npm update                   # within the allowed range
npm install express@latest   # also over a major version
npm audit                    # known security holes
npm ls some-package          # who brings this package along?
npm explain some-package     # why is it here?
```

Automatic pull requests from Renovate or Dependabot save work.

## Choosing carefully

Each package can do everything that you can do: read files, send data. In recent years, there have been several attacks in which popular packages were infected for a few hours. So:

1. **Do you need it at all?** Node.js can now do a lot itself: `fetch`, tests, `.env`, colours (`util.styleText`), arguments, UUIDs, SQLite.
2. Look: last version, open problems, number of downloads, how many packages does it bring along?
3. Type the name carefully: `expres` instead of `express` could be a trap (*typosquatting*).
4. Install scripts are a typical way in. Allow them only for packages that need them (`npm config set ignore-scripts true`, or the list of allowed ones in newer npm and pnpm).
5. Wait a few days before you take brand-new versions: `npm config set min-release-age 7`. Infected versions are usually discovered quickly.

```js
import { styleText, stripVTControlCharacters } from "node:util";

const text = styleText(["bold", "green"], "no package needed", { validateStream: false });
console.log(stripVTControlCharacters(text), text.length > 17);
```

```text
no package needed true
```

## Other managers and big projects

**pnpm** is faster, saves space (each version lies only once on the disk) and is stricter. **Yarn** and **Bun** exist as well. Choose one for each project and write it down: `"packageManager": "pnpm@10.0.0"`.

**Workspaces** hold several packages in one repository:

```json
{ "private": true, "workspaces": ["apps/*", "packages/*"] }
```

## Publishing your own package

```json
{
  "name": "@you/money",
  "version": "1.0.0",
  "type": "module",
  "exports": { ".": { "types": "./dist/index.d.ts", "default": "./dist/index.js" } },
  "files": ["dist"],
  "license": "MIT"
}
```

`exports` determines what others may import, `files` what is delivered. Look at it before with `npm pack --dry-run`, then `npm publish --access public`. Best from CI with *trusted publishing*, without a stored password.

## Practice

:::question Q1. What is the package-lock.json for?
**Answer:** It notes the exact version of every package, also the indirect ones. So everybody installs exactly the same.
:::

:::question Q2. What does ^5.3.0 allow?
**Answer:** All versions from 5.3.0 to below 6.0.0.
:::

:::question Q3. When do you use npm ci?
**Answer:** On servers and in CI: it installs exactly from the lock file and changes nothing.
:::

:::question Q4. What is the difference between dependencies and devDependencies?
**Answer:** The first ones are needed when the program runs. The others only for working on it, such as tests and tools; on the server, you leave them out (`npm ci --omit=dev`).
:::

:::question Q5. Why should you be careful with new packages?
**Answer:** Foreign code has the same rights as yours. An infected or badly maintained package can read secrets or break your program.
:::

:::exercise Read the ranges
Which versions fit `~1.4.2`: 1.4.1, 1.4.9, 1.5.0, 2.4.2?

**Solution**

Only 1.4.9. 1.4.1 is older, with 1.5.0 the medium number is different, with 2.4.2 the big one.
:::

:::exercise Clean up
A project has `moment`, `uuid`, `dotenv`, `node-fetch`, `rimraf`, `lodash` (only for `_.chunk`). What do you need today?

**Solution**

Probably none of them. `Intl.DateTimeFormat` and `Temporal` (built into Node.js 26) for dates; `crypto.randomUUID()`; `node --env-file`; `fetch`; `fs.rm(path, { recursive: true, force: true })`; and `chunk` is three lines:

```js
const chunk = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));
console.log(chunk([1, 2, 3, 4, 5], 2));
```

```text
[ [ 1, 2 ], [ 3, 4 ], [ 5 ] ]
```

Six packages less that could have a security hole.
:::

:::remember
- `package.json` says what you want, the lock file what is installed; both into Git.
- `^` stays below the next major version.
- `npm ci` on the server, `npm install` when working.
- `scripts` collect all commands of the project.
- First ask whether Node.js can do it itself.
:::
