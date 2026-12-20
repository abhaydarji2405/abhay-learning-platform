// SQL runner: PostgreSQL (PGlite, WebAssembly) in a module worker.
// One worker serves every SQL block on the page. Each run gets a fresh database: a copy of
// the sample "shop" data, or an empty one when the script starts with `-- db: empty`.
import { PGlite, protocol } from "./pglite/index.js";
import { createDatabase, runScript } from "./sql-engine.js";

const MAX_ROWS = 500;
let seedText = null;

async function seed() {
  if (seedText === null) {
    const res = await fetch(new URL("../downloads/shop.sql", import.meta.url));
    if (!res.ok) throw new Error(`Could not load the sample database (${res.status})`);
    seedText = await res.text();
  }
  return seedText;
}

function slim(r) {
  return {
    sql: r.sql,
    line: r.line,
    tag: r.tag,
    fields: r.fields,
    rows: r.rows.slice(0, MAX_ROWS),
    total: r.rows.length,
    notices: r.notices,
    error: r.error,
    ms: r.ms,
  };
}

let queue = Promise.resolve();

self.onmessage = (ev) => {
  const d = ev.data || {};
  if (d.type === "ping") {
    self.postMessage({ type: "pong" });
    return;
  }
  if (d.type !== "run") return;
  const { id, code } = d;
  queue = queue.then(async () => {
    const t0 = performance.now();
    let db;
    try {
      self.postMessage({ type: "phase", id, phase: "starting" });
      db = await createDatabase(PGlite, {
        sql: code,
        seed: await seed(),
        loadExtension: async (mod) => (await import(`./pglite/contrib/${mod}.js`))[mod],
      });
      self.postMessage({ type: "phase", id, phase: "running" });
      const results = await runScript(db, protocol, code, {
        onResult: (r) => self.postMessage({ type: "result", id, result: slim(r) }),
      });
      self.postMessage({ type: "done", id, ms: performance.now() - t0, statements: results.length });
    } catch (e) {
      self.postMessage({ type: "fatal", id, message: e && e.message ? e.message : String(e) });
    } finally {
      try {
        await db?.close();
      } catch {
        /* already closed */
      }
    }
  });
};

self.postMessage({ type: "ready" });
