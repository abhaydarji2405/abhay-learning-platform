"use client";

import { useEffect, useRef } from "react";
import { CircleAlert, Info, Lightbulb, LoaderCircle, Terminal, Timer, TriangleAlert } from "lucide-react";
import type { LogEntry, RunStatus } from "@/lib/runner/useRunner";

const LEVEL_STYLE: Record<string, string> = {
  log: "text-slate-200",
  debug: "text-slate-400",
  info: "text-sky-300",
  warn: "text-amber-200 bg-amber-400/[.07] border-l-2 border-amber-400/60",
  error: "text-rose-200 bg-rose-500/[.09] border-l-2 border-rose-400/70",
  group: "text-slate-100 font-semibold",
  hint: "text-violet-200 bg-violet-500/[.09] border-l-2 border-violet-400/60 font-sans",
  system: "text-slate-500 italic font-sans",
};

function LevelIcon({ level }: { level: string }) {
  if (level === "error") return <CircleAlert size={13} className="mt-[3px] flex-none text-rose-400" />;
  if (level === "warn") return <TriangleAlert size={13} className="mt-[3px] flex-none text-amber-400" />;
  if (level === "info") return <Info size={13} className="mt-[3px] flex-none text-sky-400" />;
  if (level === "hint") return <Lightbulb size={13} className="mt-[3px] flex-none text-violet-300" />;
  return <span className="mt-[9px] size-1 flex-none rounded-full bg-slate-600" />;
}

export function ConsoleView({
  logs,
  status,
  timers,
  duration,
  durationLabel = "sync part ran in",
  className = "",
  emptyText = "Press Run to see output here.",
  actions,
}: {
  logs: LogEntry[];
  status: RunStatus;
  timers: number;
  duration: number | null;
  durationLabel?: string;
  className?: string;
  emptyText?: string;
  /** extra controls shown at the right end of the console header */
  actions?: React.ReactNode;
}) {
  const logRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // keep the newest line visible by scrolling the log box only (never the page)
    const el = logRef.current;
    if (el && logs.length) el.scrollTop = el.scrollHeight;
  }, [logs.length]);

  return (
    <div className={`flex min-h-0 flex-col bg-[var(--code-bg)] ${className}`}>
      <div className="flex items-center gap-2 border-b border-white/[.06] px-3 py-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-500">
        <Terminal size={12} /> Console
        <span className="ml-auto flex items-center gap-3 normal-case tracking-normal">
          {status === "compiling" && (
            <span className="flex items-center gap-1 text-slate-400">
              <LoaderCircle size={12} className="animate-spin" /> preparing
            </span>
          )}
          {status === "running" && (
            <span className="flex items-center gap-1.5 text-emerald-400">
              <span className="size-1.5 animate-[pulse-dot_1s_ease-in-out_infinite] rounded-full bg-emerald-400" /> running
            </span>
          )}
          {timers > 0 && (
            <span className="flex items-center gap-1 text-amber-300" title="Timers still waiting to fire">
              <Timer size={12} /> {timers} timer{timers > 1 ? "s" : ""} pending
            </span>
          )}
          {duration !== null && <span className="text-slate-500">{durationLabel} {duration.toFixed(1)} ms</span>}
          {status === "stopped" && <span className="text-rose-400">stopped</span>}
        </span>
        {actions}
      </div>
      <div ref={logRef} className="min-h-0 flex-1 overflow-auto py-1 font-mono text-[12.5px] leading-[1.6]" role="log" aria-live="polite">
        {!logs.length && status === "idle" && (
          <p className="px-3 py-3 font-sans text-xs text-slate-500">{emptyText}</p>
        )}
        {logs.map((l) => (
          <div
            key={l.id}
            className={`flex gap-2 whitespace-pre-wrap break-words px-3 py-[3px] animate-[fade-in_.2s_ease-out] ${
              LEVEL_STYLE[l.level] ?? LEVEL_STYLE.log
            }`}
          >
            <LevelIcon level={l.level} />
            <span className="min-w-0 flex-1">{l.text}</span>
          </div>
        ))}
        {status === "done" && !logs.length && (
          <p className="px-3 py-3 font-sans text-xs text-slate-500">Finished with no console output.</p>
        )}
      </div>
    </div>
  );
}

export function PreviewFrame({
  doc,
  frameKey,
  frameRef,
  className = "",
  style,
}: {
  doc: string;
  frameKey: string;
  frameRef: React.RefObject<HTMLIFrameElement | null>;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <iframe
      key={frameKey}
      ref={frameRef}
      title="Preview"
      srcDoc={doc}
      sandbox="allow-scripts allow-modals allow-forms allow-popups"
      className={`w-full border-0 bg-transparent ${className}`}
      style={style}
    />
  );
}
