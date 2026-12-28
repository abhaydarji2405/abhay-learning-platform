"use client";

import { CircleAlert, CircleCheck, LoaderCircle } from "lucide-react";
import type { TsCheckResult } from "@/lib/runner/typescript";

export type TypeStatus = "idle" | "checking" | "done" | "failed";

/** Are all errors on lines that a `// Error: …` comment announces? Then they are part of the lesson. */
function allAnnounced(code: string, result: TsCheckResult) {
  if (!result.diagnostics.length) return false;
  const lines = code.split("\n");
  const isComment = (l: string) => /^\s*(\/\/|\{?\/\*)/.test(l);
  return result.diagnostics.every((d) => {
    if (/(\/\/|\/\*)\s*Error:/.test(lines[d.line - 1] ?? "")) return true;
    let i = d.line - 2;
    while (i >= 0 && isComment(lines[i])) if (/(\/\/|\/\*)\s*Error:/.test(lines[i--])) return true;
    return false;
  });
}

/** Errors, `// ^?` answers and notes from a type check. */
export function TypeResults({
  code,
  result,
  status,
  error,
  className = "",
  onSelect,
}: {
  code: string;
  result: TsCheckResult | null;
  status: TypeStatus;
  error?: string;
  className?: string;
  /** called with the text position of a problem that was clicked */
  onSelect?: (pos: number) => void;
}) {
  const problems = result?.diagnostics ?? [];
  const answers = result?.queries.filter((q) => q.text) ?? [];
  return (
    <div className={`overflow-auto bg-[var(--code-bg)] font-mono text-[12.5px] leading-[1.6] ${className}`} role="status" aria-live="polite">
      {status === "checking" && !result && (
        <p className="flex items-center gap-2 px-3 py-3 font-sans text-xs text-slate-400">
          <LoaderCircle size={13} className="animate-spin" /> Checking types. The first check loads the TypeScript compiler (about 2 MB, once).
        </p>
      )}
      {status === "failed" && (
        <p className="border-l-2 border-rose-400/70 bg-rose-500/[.09] px-3 py-2 text-rose-200">The type checker could not run: {error}</p>
      )}
      {result && (
        <>
          <p className="flex flex-wrap items-center gap-2 px-3 py-2 font-sans text-xs text-slate-400">
            {problems.length ? (
              <>
                <CircleAlert size={13} className="text-rose-400" />
                <span className="font-semibold text-rose-200">
                  {problems.length} type {problems.length === 1 ? "error" : "errors"}
                </span>
                {allAnnounced(code, result) && <span>The comments in the code announce {problems.length === 1 ? "it" : "them"}. Can you fix {problems.length === 1 ? "it" : "them"}?</span>}
              </>
            ) : (
              <>
                <CircleCheck size={13} className="text-emerald-400" />
                <span className="font-semibold text-emerald-200">No type errors</span>
              </>
            )}
          </p>
          {problems.map((d, i) => (
            <button
              key={i}
              type="button"
              disabled={!onSelect}
              onClick={() => onSelect?.(d.from)}
              className="flex w-full gap-3 whitespace-pre-wrap break-words border-l-2 border-rose-400/70 bg-rose-500/[.07] px-3 py-1.5 text-left text-rose-100 enabled:hover:bg-rose-500/[.14]"
            >
              <span className="flex-none text-slate-500">
                {d.line}:{d.column}
              </span>
              <span className="min-w-0 flex-1">
                {d.message} <span className="text-slate-500">TS{d.code}</span>
              </span>
            </button>
          ))}
          {answers.map((q) => (
            <p key={q.line} className="flex gap-3 whitespace-pre-wrap break-words px-3 py-1 text-sky-200">
              <span className="flex-none text-slate-500">{q.line} ^?</span>
              <span className="min-w-0 flex-1">{q.text}</span>
            </p>
          ))}
          {!!result.untyped.length && (
            <p className="px-3 py-2 font-sans text-xs text-slate-500">
              The types of {result.untyped.join(", ")} are not loaded here, so imports from {result.untyped.length === 1 ? "it" : "them"} count as{" "}
              <code>any</code>.
            </p>
          )}
        </>
      )}
    </div>
  );
}
