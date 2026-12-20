// Copied from the Database Mastery book build (Database-Learning-Guides/build/sql-engine.mjs).
// Keep both copies in sync.
// Shared SQL engine for the Database series.
// Used by the PDF checks (Node) and by the Learning Lab website (browser worker), so it
// must stay dependency-free: the caller passes in a PGlite instance and its `protocol`.

/** Split a script into statements the way psql does (strings, quoted names, $$ bodies, comments). */
export function splitSql(src) {
  const out = [];
  const n = src.length;
  let start = 0;
  let i = 0;
  let hasCode = false;
  // SQL-standard bodies (CREATE FUNCTION ... BEGIN ATOMIC ... END) contain
  // semicolons; like psql, count BEGIN/CASE vs END inside such a statement.
  let words = [];
  let depth = 0;
  const push = (end) => {
    const raw = src.slice(start, end);
    if (hasCode) {
      const lead = raw.length - raw.trimStart().length;
      const line = src.slice(0, start + lead).split("\n").length;
      out.push({ text: raw.trim(), line });
    }
    hasCode = false;
    words = [];
    depth = 0;
  };
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === "-" && d === "-") {
      const j = src.indexOf("\n", i);
      i = j < 0 ? n : j;
      continue;
    }
    if (c === "/" && d === "*") {
      let depth = 1;
      i += 2;
      while (i < n && depth) {
        if (src[i] === "/" && src[i + 1] === "*") (depth++, (i += 2));
        else if (src[i] === "*" && src[i + 1] === "/") (depth--, (i += 2));
        else i++;
      }
      continue;
    }
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    hasCode = true;
    if (c === "'") {
      const isE = i > 0 && /[eE]/.test(src[i - 1]) && (i < 2 || !/[\w$]/.test(src[i - 2]));
      i++;
      while (i < n) {
        if (isE && src[i] === "\\") {
          i += 2;
          continue;
        }
        if (src[i] === "'") {
          if (src[i + 1] === "'") {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (c === '"') {
      i++;
      while (i < n) {
        if (src[i] === '"') {
          if (src[i + 1] === '"') {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (c === "$" && !(i > 0 && /[\w$]/.test(src[i - 1]))) {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(src.slice(i, i + 64));
      if (m) {
        const end = src.indexOf(m[0], i + m[0].length);
        i = end < 0 ? n : end + m[0].length;
        continue;
      }
    }
    if (/[A-Za-z_]/.test(c) && !(i > 0 && /[\w$]/.test(src[i - 1]))) {
      let j = i + 1;
      while (j < n && /[\w$]/.test(src[j])) j++;
      const w = src.slice(i, j).toLowerCase();
      if (words.length < 8) words.push(w);
      if (depth > 0) {
        if (w === "begin" || w === "case") depth++;
        else if (w === "end") depth--;
      } else if (w === "begin" && words[0] === "create" && /^\s+atomic\b/i.test(src.slice(j, j + 20)) &&
        (words.includes("function") || words.includes("procedure"))) {
        depth = 1;
      }
      i = j;
      continue;
    }
    if (c === ";" && depth === 0) {
      push(i + 1);
      start = i + 1;
    }
    i++;
  }
  push(n);
  return out;
}

/** Options a code block can set in its first comment lines, e.g. `-- db: empty`, `-- expect: error`. */
export function blockDirectives(sql) {
  const head = sql.split("\n").slice(0, 6).join("\n");
  return {
    empty: /^\s*--\s*db:\s*empty\b/im.test(head),
    expectError: /^\s*--\s*expect:\s*error\b/im.test(sql),
  };
}

const NUMERIC_OIDS = new Set([20, 21, 23, 26, 700, 701, 790, 1700]);

/**
 * Run every statement separately (like psql does), continuing after errors.
 * Returns one result per statement:
 * { sql, line, tag, fields:[{name, numeric}], rows:[[string|null]], notices:[string], error, ms }
 */
export async function runScript(db, protocol, sql, { onResult } = {}) {
  const results = [];
  for (const st of splitSql(sql)) {
    const notices = [];
    const t0 = performance.now();
    let messages = [];
    let thrown = null;
    try {
      ({ messages } = await db.execProtocol(protocol.serialize.query(st.text), {
        throwOnError: false,
        onNotice: (nm) => notices.push(formatNotice(nm)),
      }));
    } catch (e) {
      thrown = e;
    }
    const res = { sql: st.text, line: st.line, tag: "", fields: [], rows: [], notices, error: null, ms: 0 };
    for (const m of messages) {
      if (m.name === "rowDescription") res.fields = m.fields.map((f) => ({ name: f.name, numeric: NUMERIC_OIDS.has(f.dataTypeID) }));
      else if (m.name === "dataRow") res.rows.push(m.fields);
      else if (m.name === "commandComplete") res.tag = m.text;
      else if (m.name === "error") res.error = errorInfo(m, st);
    }
    if (thrown && !res.error) res.error = errorInfo(thrown, st);
    res.ms = performance.now() - t0;
    results.push(res);
    onResult?.(res);
  }
  return results;
}

function formatNotice(nm) {
  const sev = nm.severity || "NOTICE";
  return `${sev}:  ${nm.message}${nm.detail ? `\nDETAIL:  ${nm.detail}` : ""}${nm.hint ? `\nHINT:  ${nm.hint}` : ""}`;
}

function errorInfo(e, st) {
  const pos = Number(e.position) || 0;
  const lineInStmt = pos ? st.text.slice(0, pos - 1).split("\n").length - 1 : 0;
  return {
    message: e.message || String(e),
    code: e.code || "",
    detail: e.detail || "",
    hint: e.hint || "",
    where: e.where || "",
    line: pos ? st.line + lineInStmt : null,
  };
}

/* ---------------- psql-style text output ---------------- */

const width = (s) => [...s].length;

export function formatTable(fields, rows) {
  const cells = rows.map((r) => r.map((v) => (v === null ? "" : String(v))));
  const multi = cells.some((r) => r.some((v) => v.includes("\n")));
  const w = fields.map((f, i) =>
    Math.max(width(f.name), ...cells.map((r) => Math.max(...r[i].split("\n").map(width))), 0)
  );
  const center = (s, n) => {
    const left = Math.floor((n - width(s)) / 2);
    return " ".repeat(left) + s + " ".repeat(n - width(s) - left);
  };
  const lines = [];
  lines.push(" " + fields.map((f, i) => center(f.name, w[i])).join(" | ") + " ");
  lines.push(fields.map((_, i) => "-".repeat(w[i] + 2)).join("+"));
  for (const r of cells) {
    const parts = r.map((v) => v.split("\n"));
    const h = multi ? Math.max(...parts.map((p) => p.length)) : 1;
    for (let k = 0; k < h; k++) {
      const row = parts.map((p, i) => {
        const v = p[k] ?? "";
        return fields[i].numeric ? v.padStart(w[i]) : v + " ".repeat(w[i] - width(v));
      });
      lines.push((" " + row.join(" | ")).replace(/\s+$/, ""));
    }
  }
  lines.push(`(${rows.length} row${rows.length === 1 ? "" : "s"})`);
  return lines.join("\n");
}

/** Everything a psql session would print for these results. */
export function formatResults(results) {
  const out = [];
  for (const r of results) {
    const block = [...r.notices];
    if (r.error) {
      block.push(`ERROR:  ${r.error.message}`);
      if (r.error.detail) block.push(`DETAIL:  ${r.error.detail}`);
      if (r.error.hint) block.push(`HINT:  ${r.error.hint}`);
    } else if (r.fields.length) block.push(formatTable(r.fields, r.rows));
    else if (r.tag) block.push(r.tag);
    out.push(block.join("\n"));
  }
  return out.join("\n\n");
}

/* ---------------- database setup ---------------- */

/** Extensions PGlite ships, by the name used in CREATE EXTENSION → module file in dist/contrib. */
export const EXTENSIONS = {
  amcheck: "amcheck", auto_explain: "auto_explain", bloom: "bloom", btree_gin: "btree_gin",
  btree_gist: "btree_gist", citext: "citext", cube: "cube", dict_int: "dict_int", dict_xsyn: "dict_xsyn",
  earthdistance: "earthdistance", fuzzystrmatch: "fuzzystrmatch", hstore: "hstore", intarray: "intarray",
  isn: "isn", lo: "lo", ltree: "ltree", moddatetime: "moddatetime", pageinspect: "pageinspect",
  pg_buffercache: "pg_buffercache", pg_freespacemap: "pg_freespacemap",
  pg_stat_statements: "pg_stat_statements", pg_surgery: "pg_surgery", pg_trgm: "pg_trgm",
  pg_visibility: "pg_visibility", pg_walinspect: "pg_walinspect", pgcrypto: "pgcrypto", seg: "seg",
  tablefunc: "tablefunc", tcn: "tcn", tsm_system_rows: "tsm_system_rows",
  tsm_system_time: "tsm_system_time", unaccent: "unaccent", "uuid-ossp": "uuid_ossp",
};

/** Extension names a script asks for with CREATE EXTENSION. */
export function wantedExtensions(sql) {
  const names = new Set();
  for (const m of sql.matchAll(/create\s+extension\s+(?:if\s+not\s+exists\s+)?("?)([\w-]+)\1/gi)) {
    const n = m[2].toLowerCase();
    if (EXTENSIONS[n]) names.add(n);
    if (n === "earthdistance") names.add("cube");
  }
  return [...names];
}

const templates = new Map();

/** A data-dir snapshot of the seeded (or empty) database, built once and reused for every run. */
async function template(PGlite, key, seed) {
  if (!templates.has(key)) {
    templates.set(
      key,
      (async () => {
        const db = await PGlite.create();
        if (seed) await db.exec(seed);
        const dump = await db.dumpDataDir("none");
        await db.close();
        return dump;
      })()
    );
  }
  return templates.get(key);
}

/**
 * Create a fresh database for one run: a copy of the sample "shop" data, or an empty
 * database when the script starts with `-- db: empty`.
 * loadExtension(moduleName) must resolve to the PGlite extension object.
 */
export async function createDatabase(PGlite, { sql, seed, loadExtension }) {
  const extensions = {};
  for (const name of wantedExtensions(sql)) {
    const mod = EXTENSIONS[name];
    extensions[mod] = await loadExtension(mod);
  }
  const { empty } = blockDirectives(sql);
  const loadDataDir = await template(PGlite, empty ? "empty" : "shop", empty ? "" : seed);
  const db = await PGlite.create({ extensions, loadDataDir });
  await db.exec("SET TimeZone = 'UTC';");
  return db;
}
