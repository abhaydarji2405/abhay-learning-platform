// Copies the PGlite (PostgreSQL in WebAssembly) browser files into public/runner/pglite,
// so SQL examples run against a self-hosted database engine. Runs before `dev` and `build`.
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const src = path.join(root, "node_modules/@electric-sql/pglite/dist");
const out = path.join(root, "public/runner/pglite");
const keep = (f) => /^(index\.js|chunk-[\w-]+\.js|pglite\.(wasm|data)|initdb\.wasm|[\w-]+\.tar\.gz)$/.test(f);

const version = JSON.parse(fs.readFileSync(path.join(src, "../package.json"), "utf8")).version;
const stamp = path.join(out, ".version");
if (fs.existsSync(stamp) && fs.readFileSync(stamp, "utf8") === version) process.exit(0);

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, "contrib"), { recursive: true });
let n = 0;
for (const f of fs.readdirSync(src)) if (keep(f)) (fs.copyFileSync(path.join(src, f), path.join(out, f)), n++);
for (const f of fs.readdirSync(path.join(src, "contrib")))
  if (f.endsWith(".js")) (fs.copyFileSync(path.join(src, "contrib", f), path.join(out, "contrib", f)), n++);
fs.writeFileSync(stamp, version);
console.log(`pglite ${version}: copied ${n} files to public/runner/pglite`);
