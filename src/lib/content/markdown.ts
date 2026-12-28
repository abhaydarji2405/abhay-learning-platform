import "server-only";
import { Marked, type Token, type Tokens } from "marked";
import hljs from "highlight.js";
import type { Block, BoxType, RuntimeKind, TocItem } from "./types";

const BOX_TYPES: BoxType[] = [
  "goals",
  "eli10",
  "concept",
  "tip",
  "warning",
  "note",
  "question",
  "exercise",
  "remember",
];

const HLJS_LANG: Record<string, string> = {
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  javascript: "javascript",
  ts: "typescript",
  tsx: "typescript",
  typescript: "typescript",
  html: "xml",
  xml: "xml",
  css: "css",
  scss: "scss",
  json: "json",
  bash: "bash",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  yaml: "yaml",
  yml: "yaml",
  diff: "diff",
  graphql: "graphql",
  http: "http",
  nginx: "nginx",
  sql: "pgsql",
  pgsql: "pgsql",
  plpgsql: "pgsql",
  postgresql: "pgsql",
  psql: "pgsql",
  mysql: "sql",
  sqlite: "sql",
  tsql: "sql",
  python: "python",
  py: "python",
  ruby: "ruby",
  rb: "ruby",
  java: "java",
  go: "go",
  toml: "ini",
  ini: "ini",
  dockerfile: "dockerfile",
  mongodb: "javascript",
  mongosh: "javascript",
  prisma: "typescript",
  properties: "properties",
};

export function escapeHtml(s: string) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function slugify(s: string) {
  return s
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/&[a-z]+;/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64);
}

export function stripHtml(s: string) {
  return s
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

export function highlight(code: string, lang: string) {
  const l = HLJS_LANG[lang.toLowerCase()];
  if (l && hljs.getLanguage(l)) {
    try {
      return hljs.highlight(code, { language: l, ignoreIllegals: true }).value;
    } catch {
      /* fall through */
    }
  }
  return escapeHtml(code);
}

const REACT_HINT =
  /from\s+['"]react(?:-dom)?(?:\/[\w-]+)?['"]|<[A-Z][\w.]*[\s/>]|return\s*\(\s*<[\w>]|=>\s*\(\s*<[\w>]|\buse(?:State|Effect|Ref|Reducer|Context|Memo|Callback|Transition|Id|Optimistic|ActionState)\s*\(/;
/** A .ts file cannot hold JSX: there, `<T extends …>` and `<User>` are type syntax. Only imports and hooks count. */
const REACT_HINT_TS =
  /^\s*import\s+(?!type\b)[^;]*from\s+['"]react(?:-dom)?(?:\/[\w-]+)?['"]|\buse(?:State|Effect|Ref|Reducer|Context|Memo|Callback|Transition|Id|Optimistic|ActionState)\s*[<(]/m;
const DOM_HINT =
  /\bdocument\.|\bwindow\.(?!setTimeout|clearTimeout)|addEventListener\(|querySelector|getElementById|requestAnimationFrame|IntersectionObserver|ResizeObserver|MutationObserver|\bnavigator\.|new\s+Worker\(/;
const NODE_ONLY =
  /\bmodule\.exports\b|\brequire\(\s*['"]|from\s+['"]node:|import\(\s*['"]node:|\bprocess\.(?:argv|env|exit|cwd|version|platform|arch|memoryUsage|nextTick|on|once|stdout|stderr|stdin|hrtime|uptime|pid)\b|\bBuffer\.\w|\bsetImmediate\(|__dirname|\bexpress\(\)|createServer\(/;
/** Database drivers, ORMs and cloud SDKs: code using them needs a server, so it is shown, not run. */
const SERVER_LIBS =
  /(?:from\s+|import\s*\(\s*|import\s+)['"](?:pg|pg-pool|pg-promise|pg-cursor|pg-copy-streams|postgres|mysql2?|better-sqlite3|sqlite3|@prisma\/[\w-]+|prisma|drizzle-orm[\w/-]*|drizzle-kit|knex|kysely[\w/-]*|typeorm|sequelize|mongodb|mongoose|ioredis|redis|@redis\/[\w-]+|@neondatabase\/[\w-]+|@vercel\/postgres|@supabase\/[\w-]+|@aws-sdk\/[\w-]+|cassandra-driver|neo4j-driver|@elastic\/[\w-]+|@opensearch-project\/[\w-]+|kafkajs|bullmq|node-pg-migrate|testcontainers|@testcontainers\/[\w-]+|vitest|@electric-sql\/pglite[\w/-]*|dataloader|zod|fastify|hono|express)['"]/;

/** Python that needs a server, extra packages, threads, processes, time zone files or a terminal: shown, not run. */
const PY_LOCAL =
  /^\s*(?:from|import)\s+(?:fastapi|starlette|uvicorn|pydantic|pydantic_settings|sqlalchemy|sqlmodel|alembic|asyncpg|psycopg|pymongo|redis|aiosqlite|aiomysql|httpx|requests|jwt|pwdlib|pytest|hypothesis|numpy|pandas|boto3|threading|multiprocessing|subprocess|socket|socketserver|zoneinfo|concurrent|ctypes|curses|tkinter|venv|profiling|app|main)\b|\binput\(|\basyncio\.(?:to_thread|open_connection|start_server|create_subprocess)|run_in_executor|getsizeof\(|\.scrypt\(|http\.server|urlopen\(/m;

/** Can the browser's type checker handle this block? It knows the DOM and React, but no other packages. */
function isCheckable(lang: string, code: string, flags: string[]) {
  const typed = lang === "ts" || lang === "tsx" || ((lang === "js" || lang === "jsx") && flags.includes("check"));
  if (!typed || flags.includes("nocheck")) return false;
  const imports = [...code.matchAll(/^\s*(?:import|export)\b[^"';]*?from\s+["']([^"']+)["']/gm)].map((m) => m[1]);
  return imports.every((name) => /^react(?:-dom)?(?:\/|$)/.test(name));
}

export function detectRuntime(lang: string, code: string): RuntimeKind | null {
  const l = lang.toLowerCase();
  if (l === "html") return "web";
  if (l === "sql") return "sql";
  if (l === "python" || l === "py") return PY_LOCAL.test(code) ? null : "python";
  const isScript = ["js", "javascript", "mjs", "ts", "typescript", "jsx", "tsx"].includes(l);
  if (!isScript) return null;
  // `declare` promises a value that does not exist here: such examples can only be type-checked
  if (/^ts|^typescript/.test(l) && /^declare (?!global|module|const \w+: unique)/m.test(code)) return null;
  if (NODE_ONLY.test(code) || SERVER_LIBS.test(code)) return null;
  if (l === "jsx" || l === "tsx") return "react";
  if ((/^(ts|typescript)$/.test(l) ? REACT_HINT_TS : REACT_HINT).test(code)) return "react";
  if (DOM_HINT.test(code)) return "web";
  return "js";
}

/** Split a chapter into plain-markdown segments and `:::box` segments (fence aware). */
type Segment =
  | { type: "md"; text: string }
  | { type: "box"; box: BoxType; title: string; text: string };

function segment(md: string): Segment[] {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out: Segment[] = [];
  let buf: string[] = [];
  let fence: string | null = null;
  let open: { box: BoxType; title: string } | null = null;

  const flush = () => {
    const text = buf.join("\n");
    if (open) out.push({ type: "box", box: open.box, title: open.title, text });
    else if (text.trim()) out.push({ type: "md", text });
    buf = [];
  };

  for (const line of lines) {
    const f = line.match(/^\s*(`{3,}|~{3,})/);
    if (f) {
      if (!fence) fence = f[1];
      else if (line.trim().startsWith(fence) && line.trim().replace(/[`~]/g, "") === "") fence = null;
      buf.push(line);
      continue;
    }
    if (!fence) {
      const m = line.match(/^:::\s*([a-z0-9]+)\s*(.*)$/i);
      if (m && BOX_TYPES.includes(m[1].toLowerCase() as BoxType)) {
        flush();
        open = { box: m[1].toLowerCase() as BoxType, title: m[2].trim() };
        continue;
      }
      if (/^:::\s*$/.test(line)) {
        flush();
        open = null;
        continue;
      }
    }
    buf.push(line);
  }
  flush();
  return out;
}

interface Ctx {
  chapter: string;
  codeCount: number;
  mermaidCount: number;
  h2: number;
  chapterNum: number;
  ids: Set<string>;
  toc: TocItem[];
  sections: { id: string; title: string; text: string[] }[];
  options: ParseOptions;
}

export interface ParseOptions {
  /** examples that only need Zod run in the browser (the TypeScript track); elsewhere they belong to server code */
  runZod?: boolean;
}

function uniqueId(ctx: Ctx, base: string) {
  let id = base || "section";
  let n = 2;
  while (ctx.ids.has(id)) id = `${base}-${n++}`;
  ctx.ids.add(id);
  return id;
}

function makeMarked() {
  const marked = new Marked({ gfm: true });
  marked.use({
    renderer: {
      code({ text, lang }: Tokens.Code) {
        const language = (lang || "").trim().split(/\s+/)[0] || "text";
        return `<pre class="code-static"><code class="hljs">${highlight(text, language)}</code></pre>`;
      },
      table(token: Tokens.Table) {
        const cell = (c: Tokens.TableCell, tag: "th" | "td") =>
          `<${tag}${c.align ? ` style="text-align:${c.align}"` : ""}>${this.parser.parseInline(c.tokens)}</${tag}>`;
        const head = token.header.map((c) => cell(c, "th")).join("");
        const rows = token.rows.map((r) => `<tr>${r.map((c) => cell(c, "td")).join("")}</tr>`).join("");
        return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
      },
      link({ href, title, tokens }: Tokens.Link) {
        const text = this.parser.parseInline(tokens);
        const external = /^https?:/.test(href);
        return `<a href="${escapeHtml(href)}"${title ? ` title="${escapeHtml(title)}"` : ""}${
          external ? ' target="_blank" rel="noreferrer"' : ""
        }>${text}</a>`;
      },
    },
  });
  return marked;
}

const marked = makeMarked();

function decorate(html: string) {
  return html
    .replace(/<p><strong>Answer:?<\/strong>:?\s*/g, '<p><span class="answer-tag">Answer</span> ')
    .replace(/<p><strong>Solution:?<\/strong>:?<\/p>/g, "");
}

function plain(raw: string) {
  return raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/[*_#>|]/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function mdToBlocks(text: string, ctx: Ctx, inBox: boolean): Block[] {
  const tokens = marked.lexer(text);
  const links = tokens.links;
  const blocks: Block[] = [];
  let buffer: Token[] = [];

  const flush = () => {
    if (!buffer.length) return;
    const list = Object.assign([...buffer], { links }) as unknown as Parameters<typeof marked.parser>[0];
    const html = decorate(marked.parser(list));
    if (html.trim()) blocks.push({ kind: "html", html });
    buffer = [];
  };

  const sectionText = (raw: string) => {
    const s = ctx.sections[ctx.sections.length - 1];
    if (s) s.text.push(plain(raw));
  };

  for (const tok of tokens) {
    if (tok.type === "heading") {
      const h = tok as Tokens.Heading;
      if (h.depth === 1) continue; // chapter title, handled separately
      if ((h.depth === 2 || h.depth === 3) && !inBox) {
        flush();
        const html = marked.parseInline(h.text) as string;
        const textOnly = stripHtml(html);
        if (h.depth === 2) {
          ctx.h2 += 1;
          const num = `${ctx.chapterNum}.${ctx.h2}`;
          const id = uniqueId(ctx, slugify(textOnly));
          const practice = /^practice/i.test(textOnly);
          ctx.toc.push({ id, text: textOnly, num, practice });
          ctx.sections.push({ id, title: textOnly, text: [] });
          blocks.push({ kind: "heading", level: 2, id, html, num, practice });
        } else {
          const id = uniqueId(ctx, slugify(textOnly));
          blocks.push({ kind: "heading", level: 3, id, html });
          sectionText(textOnly);
        }
        continue;
      }
    }
    if (tok.type === "code") {
      const c = tok as Tokens.Code;
      const [first, ...flags] = (c.lang || "").trim().split(/\s+/);
      const lang = first.toLowerCase() || "text";
      const norun = flags.includes("norun") || flags.includes("local"); // local: the books run it, a browser cannot
      const forRuntime = ctx.options.runZod ? c.text.replace(/from\s+["']zod["']/g, "") : c.text;
      flush();
      if (lang === "mermaid") {
        blocks.push({ kind: "mermaid", id: `${ctx.chapter}-m${++ctx.mermaidCount}`, code: c.text });
      } else {
        blocks.push({
          kind: "code",
          id: `${ctx.chapter}-c${++ctx.codeCount}`,
          lang,
          code: c.text,
          html: highlight(c.text, lang),
          runtime: norun ? null : detectRuntime(lang, forRuntime),
          checkable: isCheckable(lang, c.text, flags),
        });
      }
      continue;
    }
    if (tok.type !== "space") sectionText(tok.raw);
    buffer.push(tok);
  }
  flush();
  return blocks;
}

export interface ParsedChapter {
  title: string;
  blocks: Block[];
  toc: TocItem[];
  goals: Block | null;
  words: number;
  sections: { id: string; title: string; text: string }[];
  questions: { id: string; titleHtml: string; promptHtml: string; answerHtml: string }[];
}

export function blocksToHtml(blocks: Block[]): string {
  return blocks
    .map((b) => {
      switch (b.kind) {
        case "html":
          return b.html;
        case "heading":
          return `<h${b.level + 1}>${b.html}</h${b.level + 1}>`;
        case "code":
          return `<pre class="code-static"><code class="hljs">${b.html}</code></pre>`;
        case "mermaid":
          return `<pre class="code-static"><code>${escapeHtml(b.code)}</code></pre>`;
        case "box":
          return blocksToHtml(b.blocks);
        case "question":
          return blocksToHtml([...b.prompt, ...b.blocks]);
        case "exercise":
          return blocksToHtml([...b.task, ...b.solution]);
      }
    })
    .join("\n");
}

export function parseChapter(md: string, chapter: string, chapterNum: number, options: ParseOptions = {}): ParsedChapter {
  const ctx: Ctx = {
    chapter,
    codeCount: 0,
    mermaidCount: 0,
    h2: 0,
    chapterNum,
    ids: new Set(),
    toc: [],
    sections: [{ id: "", title: "Introduction", text: [] }],
    options,
  };
  const titleMatch = md.match(/^#\s+(.+)$/m);
  const title = titleMatch ? stripHtml(marked.parseInline(titleMatch[1]) as string) : chapter;

  const blocks: Block[] = [];
  let goals: Block | null = null;
  let q = 0;
  let ex = 0;
  const questions: ParsedChapter["questions"] = [];

  for (const seg of segment(md)) {
    if (seg.type === "md") {
      blocks.push(...mdToBlocks(seg.text, ctx, false));
      continue;
    }
    const titleHtml = seg.title ? (marked.parseInline(seg.title) as string) : "";
    const titleText = stripHtml(titleHtml);
    const s = ctx.sections[ctx.sections.length - 1];
    if (s) s.text.push(plain(`${seg.title} ${seg.text}`));

    if (seg.box === "question") {
      q += 1;
      const id = `${chapter}-q${q}`;
      // Anything before the "**Answer**" line (code, context) belongs to the
      // question and stays visible; only the answer itself is hidden.
      const cut = seg.text.search(/^\*\*Answer\b/m);
      const promptMd = cut > 0 ? seg.text.slice(0, cut) : "";
      const prompt = promptMd.trim() ? mdToBlocks(promptMd, ctx, true) : [];
      const inner = mdToBlocks(prompt.length ? seg.text.slice(cut) : seg.text, ctx, true);
      const cleanTitle = titleHtml.replace(/^Q\d+\.\s*/, "");
      blocks.push({ kind: "question", id, num: q, titleHtml: cleanTitle, titleText: stripHtml(cleanTitle), prompt, blocks: inner });
      questions.push({ id, titleHtml: cleanTitle, promptHtml: blocksToHtml(prompt), answerHtml: blocksToHtml(inner) });
    } else if (seg.box === "exercise") {
      ex += 1;
      const parts = seg.text.split(/^\*\*Solution:?\*\*:?\s*$/m);
      const task = mdToBlocks(parts[0], ctx, true);
      const solution = parts.length > 1 ? mdToBlocks(parts.slice(1).join("\n"), ctx, true) : [];
      blocks.push({
        kind: "exercise",
        id: `${chapter}-e${ex}`,
        num: ex,
        titleHtml,
        titleText,
        task,
        solution,
        taskText: plain(parts[0]).slice(0, 600),
      });
    } else {
      const box: Block = {
        kind: "box",
        type: seg.box as Exclude<BoxType, "question" | "exercise">,
        titleHtml,
        blocks: mdToBlocks(seg.text, ctx, true),
      };
      if (seg.box === "goals" && !goals) goals = box;
      else blocks.push(box);
    }
  }

  const words = md.replace(/```[\s\S]*?```/g, " ").split(/\s+/).length;
  return {
    title,
    blocks,
    toc: ctx.toc,
    goals,
    words,
    questions,
    sections: ctx.sections
      .filter((s) => s.text.length)
      .map((s) => ({ id: s.id, title: s.title, text: s.text.join(" ").slice(0, 700) })),
  };
}
