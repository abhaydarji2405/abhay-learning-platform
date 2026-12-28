"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Atom,
  Braces,
  Check,
  ChevronDown,
  Database,
  Eraser,
  FileCode2,
  Globe,
  Play,
  RotateCcw,
  Share2,
  Square,
  SquareTerminal,
  Zap,
} from "lucide-react";
import { useRunner } from "@/lib/runner/useRunner";
import { useSqlRunner } from "@/lib/runner/sql";
import { SqlResults } from "./SqlResults";
import { decodeState, playgroundHref, type PlaygroundMode, type PlaygroundState } from "@/lib/runner/share";
import { ConsoleView, PreviewFrame } from "./RunnerOutput";
import type { EditorLang } from "./CodeEditor";
import { TEMPLATES, type Template } from "./templates";
import { TypeResults } from "./TypeResults";
import { typescript, type TsCheckResult } from "@/lib/runner/typescript";
import { track } from "@/lib/analytics";

const CodeEditor = dynamic(() => import("./CodeEditor"), {
  ssr: false,
  loading: () => <div className="skeleton m-4 h-48" />,
});

const SAVE_KEY = "learning-lab:playground:v1";

const MODES: { id: PlaygroundMode; label: string; icon: typeof Braces }[] = [
  { id: "javascript", label: "JavaScript", icon: Braces },
  { id: "typescript", label: "TypeScript", icon: FileCode2 },
  { id: "python", label: "Python", icon: SquareTerminal },
  { id: "react", label: "React", icon: Atom },
  { id: "web", label: "HTML/CSS/JS", icon: Globe },
  { id: "sql", label: "SQL", icon: Database },
];

type FileId = "code" | "css" | "html";
type OutputTab = "console" | "problems" | "js" | "dts";

function filesFor(s: PlaygroundState): { id: FileId; name: string; lang: EditorLang }[] {
  if (s.mode === "react")
    return [
      { id: "code", name: s.ts ? "App.tsx" : "App.jsx", lang: s.ts ? "tsx" : "jsx" },
      { id: "css", name: "styles.css", lang: "css" },
    ];
  if (s.mode === "web")
    return [
      { id: "html", name: "index.html", lang: "html" },
      { id: "css", name: "styles.css", lang: "css" },
      { id: "code", name: "script.js", lang: "js" },
    ];
  if (s.mode === "typescript") return [{ id: "code", name: "index.ts", lang: "ts" }];
  if (s.mode === "python") return [{ id: "code", name: "main.py", lang: "python" }];
  if (s.mode === "sql") return [{ id: "code", name: "query.sql", lang: "sql" }];
  return [{ id: "code", name: "index.js", lang: "js" }];
}

function firstTemplate(mode: PlaygroundMode): Template {
  return TEMPLATES.find((t) => t.state.mode === mode) ?? TEMPLATES[0];
}

interface Saved {
  current: PlaygroundState;
  drafts: Partial<Record<PlaygroundMode, PlaygroundState>>;
  strict: boolean;
  autoRun: boolean;
}

function loadSaved(): Saved | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    return raw ? (JSON.parse(raw) as Saved) : null;
  } catch {
    return null;
  }
}

function useDrag(onMove: (e: PointerEvent) => void) {
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    if (!dragging) return;
    const move = (e: PointerEvent) => onMove(e);
    const up = () => setDragging(false);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    document.body.style.userSelect = "none";
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.style.userSelect = "";
    };
  }, [dragging, onMove]);
  return { dragging, start: () => setDragging(true) };
}

export function Playground({ initialMode = "javascript" }: { initialMode?: PlaygroundMode }) {
  const [ready, setReady] = useState(false);
  const [state, setState] = useState<PlaygroundState>(() => firstTemplate(initialMode).state);
  const [drafts, setDrafts] = useState<Saved["drafts"]>({});
  const [file, setFile] = useState<FileId>("code");
  const [strict, setStrict] = useState(true);
  const [autoRun, setAutoRun] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [split, setSplit] = useState(50);
  const [vsplit, setVsplit] = useState(62);
  const [tab, setTab] = useState<OutputTab>("console");
  const [types, setTypes] = useState<{ result: TsCheckResult | null; error?: string }>({ result: null });
  const [emitted, setEmitted] = useState<{ js: string; dts: string } | null>(null);
  const runner = useRunner();
  const sqlRunner = useSqlRunner();
  const rootRef = useRef<HTMLDivElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);
  const firstRun = useRef(true);

  const files = filesFor(state);
  const active = files.find((f) => f.id === file) ?? files[0];
  const hasPreview = state.mode === "react" || state.mode === "web";
  const isSql = state.mode === "sql";
  const isTyped = state.mode === "typescript" || (state.mode === "react" && !!state.ts);
  const outputTabs: { id: OutputTab; label: string }[] = isTyped
    ? [
        { id: "console", label: "Console" },
        { id: "problems", label: "Problems" },
        ...(state.mode === "typescript"
          ? ([
              { id: "js", label: "JS output" },
              { id: "dts", label: ".d.ts" },
            ] as const)
          : []),
      ]
    : [];
  const activeTab = outputTabs.some((t) => t.id === tab) ? tab : "console";
  const busy = isSql
    ? sqlRunner.status === "running" || sqlRunner.status === "starting"
    : runner.status === "running" || runner.status === "compiling";

  // ---- load: shared link > autosave > default
  const loadFromHash = useCallback(() => {
    const s = decodeState(window.location.hash);
    if (!s) return false;
    setState(s);
    setFile(s.mode === "web" && !s.code && s.html ? "html" : "code");
    history.replaceState(null, "", window.location.pathname);
    firstRun.current = true;
    return true;
  }, []);

  useEffect(() => {
    // Restoring from localStorage / the URL hash has to wait until after hydration,
    // because the prerendered HTML cannot know either. This is a one-time sync on mount.
    /* eslint-disable react-hooks/set-state-in-effect */
    const saved = loadSaved();
    if (saved) {
      setDrafts(saved.drafts ?? {});
      setStrict(saved.strict ?? true);
      setAutoRun(saved.autoRun ?? true);
    }
    if (!loadFromHash()) {
      // a language page (/playground/typescript) opens in its language, with your last draft in it
      if (initialMode === "javascript") {
        if (saved?.current) setState(saved.current);
      } else setState(saved?.current.mode === initialMode ? saved.current : saved?.drafts?.[initialMode] ?? firstTemplate(initialMode).state);
    }
    setReady(true);
    /* eslint-enable react-hooks/set-state-in-effect */
    const onHash = () => loadFromHash();
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [loadFromHash, initialMode]);

  // ---- autosave (debounced)
  useEffect(() => {
    if (!ready) return;
    const id = setTimeout(() => {
      try {
        localStorage.setItem(
          SAVE_KEY,
          JSON.stringify({ current: state, drafts: { ...drafts, [state.mode]: state }, strict, autoRun } satisfies Saved)
        );
      } catch {
        /* storage full or blocked */
      }
    }, 400);
    return () => clearTimeout(id);
  }, [state, drafts, strict, autoRun, ready]);

  // ---- run
  const run = useCallback(() => {
    const s = state;
    if (s.mode === "sql") {
      sqlRunner.run(s.code);
    } else if (s.mode === "react") {
      runner.run({ runtime: "react", lang: s.ts ? "tsx" : "jsx", code: s.code, css: s.css, strictMode: strict });
    } else if (s.mode === "web") {
      runner.run({ runtime: "web", lang: "js", code: s.code, css: s.css, html: s.html });
    } else if (s.mode === "python") {
      runner.run({ runtime: "python", lang: "python", code: s.code });
    } else {
      runner.run({ runtime: "js", lang: s.mode === "typescript" ? "ts" : "js", code: s.code });
    }
  }, [state, strict, runner, sqlRunner]);

  const runRef = useRef(run);
  const stateRef = useRef(state);
  useEffect(() => {
    runRef.current = run;
    stateRef.current = state;
  }, [run, state]);
  const stableRun = useCallback(() => runRef.current(), []);
  /** a run the learner asked for (button or ⌘/Ctrl+Enter), as opposed to the automatic live re-run */
  const manualRun = useCallback((method: "button" | "keyboard") => {
    track("code_run", { surface: "playground", mode: stateRef.current.mode, method });
    runRef.current();
  }, []);
  const keyboardRun = useCallback(() => manualRun("keyboard"), [manualRun]);

  // first run after load, and live re-run for previews
  useEffect(() => {
    if (!ready) return;
    if (firstRun.current) {
      firstRun.current = false;
      stableRun();
      return;
    }
    if (!autoRun || !hasPreview) return;
    const id = setTimeout(stableRun, 700);
    return () => clearTimeout(id);
  }, [state, strict, ready, autoRun, hasPreview, stableRun]);

  // ---- types
  const onTypes = useCallback((result: TsCheckResult | null, error?: string) => setTypes({ result, error }), []);
  const wantsEmit = state.mode === "typescript" && (activeTab === "js" || activeTab === "dts");
  useEffect(() => {
    if (!wantsEmit) return;
    let live = true;
    const id = setTimeout(() => {
      typescript("emit", state.code, "ts").then(
        (out) => live && setEmitted(out),
        (e: unknown) => live && setEmitted({ js: `// ${e instanceof Error ? e.message : e}`, dts: "" })
      );
    }, 250);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [wantsEmit, state.code]);

  // ---- actions
  const update = (id: FileId, v: string) => setState((s) => ({ ...s, [id]: v }));

  const switchMode = (mode: PlaygroundMode) => {
    if (mode === state.mode) return;
    track("playground_mode_change", { mode });
    setDrafts((d) => ({ ...d, [state.mode]: state }));
    const next = drafts[mode] ?? firstTemplate(mode).state;
    setState(next);
    setFile(mode === "web" ? "html" : "code");
    setTypes({ result: null });
    setEmitted(null);
    runner.clear();
    sqlRunner.clear();
    firstRun.current = true;
  };

  const loadTemplate = (t: Template) => {
    setState(t.state);
    setFile(t.state.mode === "web" ? "html" : "code");
    setMenu(false);
    firstRun.current = true;
  };

  const reset = () => {
    const t = TEMPLATES.find((x) => x.state.mode === state.mode && x.label === state.title) ?? firstTemplate(state.mode);
    loadTemplate(t);
    track("playground_reset", { mode: state.mode });
    flash("Reset to the starter code");
  };

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 1800);
  };

  const share = async () => {
    const url = `${window.location.origin}${playgroundHref(state)}`;
    try {
      await navigator.clipboard.writeText(url);
      track("playground_share", { mode: state.mode, method: "clipboard" });
      flash("Link copied: anyone with it sees this code");
    } catch {
      track("playground_share", { mode: state.mode, method: "prompt" });
      window.prompt("Copy this link", url);
    }
  };

  // ---- resizers
  const onH = useCallback((e: PointerEvent) => {
    const r = rootRef.current?.getBoundingClientRect();
    if (!r) return;
    setSplit(Math.min(78, Math.max(22, ((e.clientX - r.left) / r.width) * 100)));
  }, []);
  const onV = useCallback((e: PointerEvent) => {
    const r = rightRef.current?.getBoundingClientRect();
    if (!r) return;
    setVsplit(Math.min(85, Math.max(15, ((e.clientY - r.top) / r.height) * 100)));
  }, []);
  const hDrag = useDrag(onH);
  const vDrag = useDrag(onV);
  const dragging = hDrag.dragging || vDrag.dragging;

  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenu(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menu]);

  // groups with an example for the current language come first
  const groups = useMemo(() => {
    const g: Record<string, Template[]> = {};
    for (const t of TEMPLATES) (g[t.group] ||= []).push(t);
    const fits = (list: Template[]) => (list.some((t) => t.state.mode === state.mode) ? 0 : 1);
    return Object.entries(g).sort((a, b) => fits(a[1]) - fits(b[1]));
  }, [state.mode]);

  return (
    <div className="flex flex-col lg:h-[calc(100dvh-4rem)] lg:min-h-[560px]">
      {/* click-away layer for the Examples menu: outside the toolbar, whose
          backdrop-blur would otherwise trap a fixed element inside it */}
      {menu && <div className="fixed inset-0 z-20" onClick={() => setMenu(false)} />}
      {/* toolbar: z-30 keeps its menus above the editor and result panes */}
      <div className="relative z-30 flex flex-wrap items-center gap-2 border-b border-line bg-surface/70 px-3 py-2 backdrop-blur sm:px-4">
        <div className="relative flex rounded-xl border border-line bg-surface-2 p-1" role="tablist" aria-label="Language">
          {MODES.map((m) => (
            <button
              key={m.id}
              role="tab"
              aria-selected={state.mode === m.id}
              onClick={() => switchMode(m.id)}
              className={`relative flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors sm:px-3 sm:text-[13px] ${
                state.mode === m.id ? "text-fg" : "text-muted hover:text-fg"
              }`}
            >
              {state.mode === m.id && (
                <motion.span
                  layoutId="pg-mode"
                  className="absolute inset-0 rounded-lg bg-surface shadow-sm ring-1 ring-line"
                  transition={{ type: "spring", stiffness: 500, damping: 38 }}
                />
              )}
              <m.icon size={14} className="relative" />
              <span className="relative hidden sm:inline">{m.label}</span>
            </button>
          ))}
        </div>

        <div className="relative">
          <button className="btn btn-ghost btn-sm" onClick={() => setMenu((v) => !v)} aria-expanded={menu}>
            Examples <ChevronDown size={14} className={`transition-transform ${menu ? "rotate-180" : ""}`} />
          </button>
          <AnimatePresence>
            {menu && (
              <>
                <motion.div
                  initial={{ opacity: 0, y: -6, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -6, scale: 0.98 }}
                  transition={{ duration: 0.16 }}
                  data-examples
                  className="absolute right-0 top-full z-40 mt-2 max-h-[min(70dvh,36rem)] w-[min(18rem,calc(100vw-1.5rem))] bg-surface sm:left-0 sm:right-auto overflow-y-auto overscroll-contain rounded-2xl border border-line p-2 shadow-2xl"
                >
                  {groups.map(([g, list]) => (
                    <div key={g} className="py-1">
                      <p className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-muted">{g}</p>
                      {list.map((t) => (
                        <button
                          key={t.id}
                          onClick={() => {
                            track("playground_template_load", { content_name: t.label, mode: t.state.mode });
                            loadTemplate({ ...t, state: { ...t.state, title: t.label } });
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm text-fg-soft hover:bg-surface-2 hover:text-fg"
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>
                  ))}
                </motion.div>
              </>
            )}
          </AnimatePresence>
        </div>

        {state.mode === "react" && (
          <>
            <Toggle label="TypeScript" on={!!state.ts} onChange={(v) => setState((s) => ({ ...s, ts: v }))} />
            <Toggle label="StrictMode" on={strict} onChange={setStrict} title="StrictMode renders twice in development to find bugs" />
          </>
        )}
        {hasPreview && <Toggle label="Live" on={autoRun} onChange={setAutoRun} title="Re-run as you type" icon={<Zap size={12} />} />}

        <div className="ml-auto flex items-center gap-1.5">
          <button className="btn btn-ghost btn-sm" onClick={reset} title="Back to the starter code">
            <RotateCcw size={14} /> <span className="hidden md:inline">Reset</span>
          </button>
          <button className="btn btn-ghost btn-sm" onClick={share} title="Copy a link to this code">
            <Share2 size={14} /> <span className="hidden md:inline">Share</span>
          </button>
          {busy && state.mode !== "react" && state.mode !== "web" ? (
            <button className="btn btn-sm bg-rose-500 text-white hover:bg-rose-600" onClick={isSql ? sqlRunner.stop : runner.stop}>
              <Square size={13} fill="currentColor" /> Stop
            </button>
          ) : (
            <button className="btn btn-primary btn-sm" onClick={() => manualRun("button")} title="Run (⌘/Ctrl + Enter)">
              <Play size={13} fill="currentColor" /> Run
              <span className="kbd ml-1 hidden !border-black/15 !bg-black/10 !text-on-brand lg:inline">⌘↵</span>
            </button>
          )}
        </div>
      </div>

      {/* panes */}
      <div ref={rootRef} className="relative flex min-h-0 flex-1 flex-col lg:flex-row">
        <section
          className="flex h-[55vh] min-w-0 flex-none flex-col bg-[var(--code-bg)] lg:h-auto lg:min-h-0 lg:flex-[0_0_auto]"
          style={{ flexBasis: `${split}%` }}
          aria-label="Editor"
        >
          <div className="flex items-center gap-1 border-b border-white/[.06] px-2 pt-1.5">
            {files.map((f) => (
              <button
                key={f.id}
                onClick={() => setFile(f.id)}
                className={`relative rounded-t-lg px-3 py-1.5 font-mono text-[12px] transition-colors ${
                  active.id === f.id ? "text-slate-100" : "text-slate-500 hover:text-slate-300"
                }`}
              >
                {f.name}
                {active.id === f.id && (
                  <motion.span layoutId="pg-file" className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-[#c6f24e]" />
                )}
              </button>
            ))}
            <span className="ml-auto pr-2 text-[11px] text-slate-600">autosaved</span>
          </div>
          <div className="min-h-0 flex-1 overflow-hidden">
            {ready ? (
              <CodeEditor
                key={`${state.mode}-${active.id}-${active.lang}`}
                value={(state[active.id] as string | undefined) ?? ""}
                onChange={(v) => update(active.id, v)}
                lang={active.lang}
                onRun={keyboardRun}
                height="100%"
                typecheck={isTyped}
                onTypes={onTypes}
                ariaLabel={`${active.name} editor`}
              />
            ) : (
              <div className="skeleton m-4 h-48" />
            )}
          </div>
        </section>

        <div
          role="separator"
          aria-orientation="vertical"
          onPointerDown={hDrag.start}
          className="group relative hidden w-1.5 flex-none cursor-col-resize bg-line transition-colors hover:bg-brand-fill lg:block"
        >
          <span className="absolute inset-y-0 -left-1.5 -right-1.5" />
        </div>

        <section ref={rightRef} className="flex h-[70vh] min-w-0 flex-none flex-col bg-surface lg:h-auto lg:min-h-0 lg:flex-1" aria-label="Output">
          {hasPreview && (
            <>
              <div className="relative min-h-0 bg-white dark:bg-[#0f1117]" style={{ flexBasis: `${vsplit}%` }}>
                {runner.frame ? (
                  <PreviewFrame
                    doc={runner.frame.doc}
                    frameKey={runner.frame.key}
                    frameRef={runner.frameRef}
                    className="absolute inset-0 h-full"
                  />
                ) : (
                  <div className="grid h-full place-items-center text-sm text-muted">Preview appears here</div>
                )}
                {dragging && <div className="absolute inset-0" />}
              </div>
              <div
                role="separator"
                aria-orientation="horizontal"
                onPointerDown={vDrag.start}
                className="h-1.5 flex-none cursor-row-resize bg-line transition-colors hover:bg-brand-fill"
              />
            </>
          )}
          {!!outputTabs.length && (
            <div className="flex flex-none items-center gap-1 border-b border-white/[.06] bg-[var(--code-bg)] px-2 pt-1" role="tablist" aria-label="Output">
              {outputTabs.map((t) => {
                const count = t.id === "problems" ? types.result?.diagnostics.length ?? 0 : 0;
                return (
                  <button
                    key={t.id}
                    role="tab"
                    aria-selected={activeTab === t.id}
                    onClick={() => setTab(t.id)}
                    className={`relative flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] font-medium transition-colors ${
                      activeTab === t.id ? "text-slate-100" : "text-slate-500 hover:text-slate-300"
                    }`}
                  >
                    {t.label}
                    {t.id === "problems" && types.result && (
                      <span
                        className={`rounded-full px-1.5 text-[10.5px] font-semibold ${
                          count ? "bg-rose-500/20 text-rose-200" : "bg-emerald-500/15 text-emerald-200"
                        }`}
                      >
                        {count || "✓"}
                      </span>
                    )}
                    {activeTab === t.id && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-sky-400" />}
                  </button>
                );
              })}
            </div>
          )}
          <div className="relative min-h-0 flex-1">
            {activeTab === "problems" ? (
              <TypeResults
                code={state.code}
                result={types.result}
                status={types.error ? "failed" : "checking"}
                error={types.error}
                className="absolute inset-0"
              />
            ) : activeTab !== "console" ? (
              <pre className="absolute inset-0 overflow-auto bg-[var(--code-bg)] px-4 py-3 font-mono text-[12.5px] leading-[1.65] text-slate-200">
                {!emitted
                  ? "// compiling…"
                  : activeTab === "js"
                    ? emitted.js || "// no JavaScript: the code holds only types"
                    : emitted.dts.trim() && emitted.dts.trim() !== "export {};"
                      ? emitted.dts
                      : "// Empty: a .d.ts file describes what the code exports.\n// Write `export` before a function, type or const to see it here."}
              </pre>
            ) : isSql ? (
              <SqlResults
                results={sqlRunner.results}
                status={sqlRunner.status}
                fatal={sqlRunner.fatal}
                duration={sqlRunner.duration}
                firstStart={sqlRunner.firstStart}
                className="absolute inset-0"
                emptyText="Press Run (⌘/Ctrl + Enter). Each run starts from a fresh copy of the sample shop database; start with -- db: empty for a blank one."
                actions={
                  <button
                    onClick={sqlRunner.clear}
                    className="rounded-md p-1 text-slate-500 hover:bg-white/10 hover:text-slate-200"
                    title="Clear results"
                    aria-label="Clear results"
                  >
                    <Eraser size={13} />
                  </button>
                }
              />
            ) : (
            <ConsoleView
              logs={runner.logs}
              status={runner.status}
              timers={runner.timers}
              duration={runner.duration}
              durationLabel={state.mode === "python" ? "ran in" : undefined}
              className="absolute inset-0"
              emptyText={hasPreview ? "console.log output from the preview shows here." : "Press Run (⌘/Ctrl + Enter) to see output here."}
              actions={
                <button
                  onClick={runner.clear}
                  className="rounded-md p-1 text-slate-500 hover:bg-white/10 hover:text-slate-200"
                  title="Clear console"
                  aria-label="Clear console"
                >
                  <Eraser size={13} />
                </button>
              }
            />
            )}
          </div>
        </section>
        {dragging && <div className="absolute inset-0 z-20 cursor-grabbing" />}
      </div>

      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.96 }}
            className="fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full bg-fg px-4 py-2 text-sm font-medium text-bg shadow-xl"
          >
            <Check size={15} /> {toast}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Toggle({
  label,
  on,
  onChange,
  title,
  icon,
}: {
  label: string;
  on: boolean;
  onChange: (v: boolean) => void;
  title?: string;
  icon?: React.ReactNode;
}) {
  return (
    <button
      role="switch"
      aria-checked={on}
      title={title}
      onClick={() => onChange(!on)}
      className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-medium text-fg-soft hover:bg-surface-2"
    >
      <span className={`relative h-4 w-7 rounded-full transition-colors ${on ? "bg-brand-fill" : "bg-line-strong"}`}>
        <motion.span
          className="absolute top-0.5 size-3 rounded-full bg-white shadow"
          animate={{ left: on ? 14 : 2 }}
          transition={{ type: "spring", stiffness: 600, damping: 35 }}
        />
      </span>
      {icon}
      {label}
    </button>
  );
}
