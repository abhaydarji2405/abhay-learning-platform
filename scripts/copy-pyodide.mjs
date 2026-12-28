// Copies Pyodide (CPython in WebAssembly) into public/runner/pyodide, so Python examples run
// from this site and not from a CDN. Runs before `dev` and `build`.
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const src = path.join(root, "node_modules/pyodide");
const out = path.join(root, "public/runner/pyodide");
const files = ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"];

const { version } = JSON.parse(fs.readFileSync(path.join(src, "package.json"), "utf8"));
const stamp = path.join(out, ".version");
if (fs.existsSync(stamp) && fs.readFileSync(stamp, "utf8") === version) process.exit(0);

fs.mkdirSync(out, { recursive: true });
for (const f of files) fs.copyFileSync(path.join(src, f), path.join(out, f));
fs.writeFileSync(stamp, version);
console.log(`pyodide ${version}: copied ${files.length} files to public/runner/pyodide`);
