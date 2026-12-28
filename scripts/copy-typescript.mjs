// Copies the TypeScript compiler (the JavaScript-based 6.x) and the type definitions it needs into
// public/runner/typescript, so the playground and the lessons can type-check code in the browser.
// Runs before `dev` and `build`.
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const modules = path.join(root, "node_modules");
const out = path.join(root, "public/runner/typescript");
const read = (f) => fs.readFileSync(path.join(modules, f), "utf8");
const versionOf = (pkg) => JSON.parse(read(`${pkg}/package.json`)).version;

const version = versionOf("typescript");
if (Number(version.split(".")[0]) > 6)
  throw new Error(`typescript ${version} is the native compiler and cannot run in the browser: keep "typescript" at ^6 in package.json.`);

const TYPE_PACKAGES = [
  // [package on disk, files to ship]
  ["@types/react", ["package.json", "index.d.ts", "global.d.ts", "jsx-runtime.d.ts", "jsx-dev-runtime.d.ts"]],
  ["@types/react-dom", ["package.json", "index.d.ts", "client.d.ts"]],
  ["csstype", ["package.json", "index.d.ts"]],
];
const stampText = ["typescript", ...TYPE_PACKAGES.map(([p]) => p)].map((p) => `${p}@${versionOf(p)}`).join("\n");
const stamp = path.join(out, ".version");
if (fs.existsSync(stamp) && fs.readFileSync(stamp, "utf8") === stampText) process.exit(0);

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
fs.copyFileSync(path.join(modules, "typescript/lib/typescript.js"), path.join(out, "typescript.js"));

// one JSON file: { "/lib/lib.es5.d.ts": "...", "/node_modules/@types/react/index.d.ts": "..." }
const files = {};
for (const f of fs.readdirSync(path.join(modules, "typescript/lib")))
  if (/^lib\..*\.d\.ts$/.test(f) && !/webworker|scripthost/.test(f)) files[`/lib/${f}`] = read(`typescript/lib/${f}`);
for (const [pkg, list] of TYPE_PACKAGES) for (const f of list) files[`/node_modules/${pkg}/${f}`] = read(`${pkg}/${f}`);
fs.writeFileSync(path.join(out, "libs.json"), JSON.stringify(files));
fs.writeFileSync(stamp, stampText);
console.log(`typescript ${version}: copied the compiler and ${Object.keys(files).length} type files to public/runner/typescript`);
