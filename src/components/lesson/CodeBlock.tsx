"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, Copy, ExternalLink, Pencil, Play, RotateCcw, ShieldCheck, Square } from "lucide-react";
import type { RuntimeKind } from "@/lib/content/types";
import { useRunner } from "@/lib/runner/useRunner";
import { useSqlRunner } from "@/lib/runner/sql";
import { SqlResults } from "@/components/playground/SqlResults";
import { langFromFence } from "@/lib/runner/transform";
import { modeFor, playgroundHref } from "@/lib/runner/share";
import { ConsoleView, PreviewFrame } from "@/components/playground/RunnerOutput";
import { TypeResults, type TypeStatus } from "@/components/playground/TypeResults";
import { typescript, type TsCheckResult, type TsLang } from "@/lib/runner/typescript";
import type { EditorLang } from "@/components/playground/CodeEditor";
import { track } from "@/lib/analytics";

const CodeEditor = dynamic(() => import("@/components/playground/CodeEditor"), {
  ssr: false,
  loading: () => <div className="skeleton m-3 h-32" />,
});

const LANG_LABEL: Record<string, string> = {
  js: "JavaScript",
  javascript: "JavaScript",
  jsx: "JSX",
  ts: "TypeScript",
  typescript: "TypeScript",
  tsx: "TSX",
  html: "HTML",
  css: "CSS",
  json: "JSON",
  bash: "Terminal",
  sh: "Terminal",
  text: "",
  yaml: "YAML",
  yml: "YAML",
  graphql: "GraphQL",
  diff: "Diff",
  sql: "PostgreSQL",
  pgsql: "PostgreSQL",
  plpgsql: "PL/pgSQL",
  postgresql: "PostgreSQL",
  psql: "psql",
  mysql: "MySQL",
  sqlite: "SQLite",
  mongosh: "MongoDB shell",
  mongodb: "MongoDB shell",
  redis: "redis-cli",
  cypher: "Cypher",
  prisma: "Prisma schema",
  python: "Python",
  py: "Python",
  http: "HTTP",
  nginx: "Nginx",
  dockerfile: "Dockerfile",
  toml: "TOML",
  ini: "Config",
};

const RUNTIME_LABEL: Record<RuntimeKind, string> = { js: "Run", react: "Run & preview", web: "Run in page", sql: "Run query", python: "Run" };

function editorLang(lang: string): EditorLang {
  const l = lang.toLowerCase();
  if (l === "html") return "html";
  if (l === "css") return "css";
  if (l === "ts" || l === "typescript") return "ts";
  if (l === "tsx") return "tsx";
  if (l === "jsx") return "jsx";
  if (l === "sql") return "sql";
  if (l === "python" || l === "py") return "python";
  return "js";
}

export function CodeBlock({
  id,
  code,
  html,
  lang,
  runtime,
  checkable = false,
}: {
  id: string;
  code: string;
  html: string;
  lang: string;
  runtime: RuntimeKind | null;
  /** show "Check types", which runs the TypeScript compiler in the browser */
  checkable?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [source, setSource] = useState(code);
  const [ran, setRan] = useState(false);
  const [types, setTypes] = useState<{ status: TypeStatus; code: string; result: TsCheckResult | null; error?: string }>({
    status: "idle",
    code: "",
    result: null,
  });
  const runner = useRunner();
  const sqlRunner = useSqlRunner();
  const isSql = runtime === "sql";
  const isText = lang === "text" || lang === "plaintext";
  // query results and console.table output are results, not diagrams
  const isTable = isText && (/^\(\d+ rows?\)$/m.test(code) || code.includes("(index)"));
  const isDiagram = isText && !isTable && /[┌┐└┘│─►▶]|[+|][-=]{3,}/.test(code);
  const label = isDiagram ? "Diagram" : LANG_LABEL[lang] ?? lang.toUpperCase();
  const firstLine = code.split("\n")[0];
  const fileName = firstLine.match(/^\s*(?:\/\/|#|<!--)\s*([\w./@-]+\.[a-z]{1,5})\b/i)?.[1];

  const run = useCallback(() => {
    if (!runtime) return;
    setRan(true);
    track("code_run", { surface: "lesson", runtime, mode: lang.toLowerCase(), edited: source !== code });
    if (runtime === "sql") {
      sqlRunner.run(source);
      return;
    }
    runner.run({
      runtime,
      lang: runtime === "python" ? "python" : lang.toLowerCase() === "html" ? "html" : langFromFence(lang),
      code: source,
    });
  }, [runtime, lang, source, code, runner, sqlRunner]);

  const checkTypes = async () => {
    track("code_check_types", { surface: "lesson", mode: lang.toLowerCase(), edited: source !== code });
    setTypes((t) => ({ status: "checking", code: source, result: t.code === source ? t.result : null }));
    try {
      const result = await typescript("check", source, lang.toLowerCase() as TsLang);
      setTypes({ status: "done", code: source, result });
    } catch (e) {
      setTypes({ status: "failed", code: source, result: null, error: e instanceof Error ? e.message : String(e) });
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(source);
      track("code_copy", { surface: "lesson", runtime: runtime ?? "none", mode: lang.toLowerCase() });
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {}
  };

  const router = useRouter();
  const openInPlayground = () => {
    track("code_open_playground", { surface: "lesson", runtime: runtime ?? "none", mode: lang.toLowerCase() });
    const s = modeFor(runtime ?? (lang.toLowerCase() === "tsx" ? "react" : "js"), lang);
    const state = s.mode === "web" && lang.toLowerCase() === "html" ? { ...s, html: source, code: "" } : { ...s, code: source };
    router.push(playgroundHref(state));
  };

  const busy = isSql
    ? sqlRunner.status === "running" || sqlRunner.status === "starting"
    : runner.status === "running" || runner.status === "compiling";
  const canStop = busy && (runtime === "js" || runtime === "python" || isSql);
  const showFrame = !!runner.frame;

  if (isText && !isDiagram && code.split("\n").length <= 40) {
    // plain output / pseudo-code: lighter panel
    return (
      <div className="my-5 overflow-hidden rounded-2xl border border-line bg-surface-2">
        <pre className="overflow-x-auto px-4 py-3.5 font-mono text-[13px] leading-[1.65] text-fg-soft">
          <code dangerouslySetInnerHTML={{ __html: html }} />
        </pre>
      </div>
    );
  }

  return (
    <div id={id} className="group/code my-6 overflow-hidden rounded-2xl border border-[var(--code-border)] bg-[var(--code-bg)] shadow-[0_18px_40px_-24px_rgba(0,0,0,.6)]">
      <div className="flex items-center gap-2 border-b border-white/[.06] px-3 py-2">
        <span className="flex gap-1.5 pl-1" aria-hidden>
          <span className="size-2.5 rounded-full bg-[#ff5f57]/80" />
          <span className="size-2.5 rounded-full bg-[#febc2e]/80" />
          <span className="size-2.5 rounded-full bg-[#28c840]/80" />
        </span>
        <span className="ml-2 truncate font-mono text-[11.5px] text-slate-400">{fileName ?? label}</span>
        {fileName && label && <span className="hidden text-[10px] uppercase tracking-wider text-slate-600 sm:inline">{label}</span>}
        <div className="ml-auto flex items-center gap-1">
          {(runtime || checkable) && (
            <>
              <IconButton
                label={editing ? "Reset code" : "Edit this code"}
                onClick={() => {
                  if (editing) {
                    setSource(code);
                    setEditing(false);
                  } else {
                    setEditing(true);
                    track("code_edit", { surface: "lesson", runtime: runtime ?? "none", mode: lang.toLowerCase() });
                  }
                }}
              >
                {editing ? <RotateCcw size={13} /> : <Pencil size={13} />}
              </IconButton>
              <IconButton label="Open in playground" onClick={openInPlayground}>
                <ExternalLink size={13} />
              </IconButton>
            </>
          )}
          <IconButton label={copied ? "Copied" : "Copy code"} onClick={copy}>
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={copied ? "y" : "n"}
                initial={{ scale: 0.5, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.5, opacity: 0 }}
                transition={{ duration: 0.15 }}
              >
                {copied ? <Check size={13} className="text-[#c6f24e]" /> : <Copy size={13} />}
              </motion.span>
            </AnimatePresence>
          </IconButton>
          {checkable && (
            <button
              type="button"
              onClick={checkTypes}
              disabled={types.status === "checking"}
              title="Check types with the TypeScript compiler"
              className="ml-1 flex items-center gap-1.5 rounded-full border border-sky-300/30 bg-sky-400/10 px-3 py-1 font-display text-xs font-semibold text-sky-200 transition-all hover:bg-sky-400/20 active:scale-95 disabled:opacity-60"
            >
              <ShieldCheck size={12} />
              <span className="hidden sm:inline">Check types</span>
              <span className="sm:hidden">Types</span>
            </button>
          )}
          {runtime && (
            <button
              type="button"
              onClick={canStop ? (isSql ? sqlRunner.stop : runner.stop) : run}
              className="ml-1 flex items-center gap-1.5 rounded-full bg-[#c6f24e] px-3 py-1 font-display text-xs font-semibold text-[#0a0d04] transition-all hover:shadow-[0_0_0_1px_rgba(198,242,78,.3),0_8px_24px_-8px_rgba(198,242,78,.5)] active:scale-95"
            >
              {canStop ? <Square size={11} fill="currentColor" /> : <Play size={11} fill="currentColor" />}
              {canStop ? "Stop" : RUNTIME_LABEL[runtime]}
            </button>
          )}
        </div>
      </div>

      {editing ? (
        <CodeEditor value={source} onChange={setSource} lang={editorLang(lang)} onRun={runtime ? run : checkTypes} maxHeight="520px" autoFocus typecheck={checkable} />
      ) : (
        <pre className="code-scroll max-h-[620px] overflow-auto px-4 py-3.5 text-[13.5px] leading-[1.7] text-slate-200">
          <code className="hljs" dangerouslySetInnerHTML={{ __html: html }} />
        </pre>
      )}

      {types.status !== "idle" && types.code === source && (
        <TypeResults code={types.code} result={types.result} status={types.status} error={types.error} className="max-h-80 border-t border-white/[.06]" />
      )}

      <div className="reveal" data-open={ran}>
        <div>
          {showFrame && runner.frame && (
            <div className="border-t border-white/[.06] bg-[var(--bg)]">
              <PreviewFrame
                doc={runner.frame.doc}
                frameKey={runner.frame.key}
                frameRef={runner.frameRef}
                style={{ height: Math.min(460, Math.max(140, (runner.frameHeight ?? 160) + 4)) }}
              />
            </div>
          )}
          {isSql ? (
            <SqlResults
              results={sqlRunner.results}
              status={sqlRunner.status}
              fatal={sqlRunner.fatal}
              duration={sqlRunner.duration}
              firstStart={sqlRunner.firstStart}
              className="max-h-[30rem] border-t border-white/[.06]"
            />
          ) : (
            <ConsoleView
              logs={runner.logs}
              status={runner.status}
              timers={runner.timers}
              duration={runner.duration}
              durationLabel={runtime === "python" ? "ran in" : undefined}
              className="max-h-72 border-t border-white/[.06]"
              emptyText={runtime === "react" ? "Console output from the component appears here." : "Press Run to see output here."}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className="grid size-7 place-items-center rounded-md text-slate-400 transition-colors hover:bg-white/[.07] hover:text-white"
    >
      {children}
    </button>
  );
}
