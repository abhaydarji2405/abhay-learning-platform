"use client";

import { Fragment } from "react";
import { CircleAlert, Database, Info, LoaderCircle } from "lucide-react";
import type { SqlResult, SqlStatus } from "@/lib/runner/sql";

type Group = { kind: "tags"; items: SqlResult[] } | { kind: "one"; item: SqlResult };

/** Consecutive statements with nothing to show except their tag are shown on one line. */
function group(results: SqlResult[]): Group[] {
  const out: Group[] = [];
  for (const r of results) {
    const plain = !r.error && !r.fields.length && !r.notices.length;
    const last = out[out.length - 1];
    if (plain && last?.kind === "tags") last.items.push(r);
    else if (plain) out.push({ kind: "tags", items: [r] });
    else out.push({ kind: "one", item: r });
  }
  return out;
}

const firstLine = (sql: string) => {
  const l = sql.split("\n").find((x) => x.trim() && !x.trim().startsWith("--")) ?? sql;
  return l.trim().length > 80 ? `${l.trim().slice(0, 77)}…` : l.trim();
};

export function SqlResults({
  results,
  status,
  fatal,
  duration,
  firstStart,
  className = "",
  emptyText = "Press Run to execute the SQL on a fresh copy of the sample shop database.",
  actions,
}: {
  results: SqlResult[];
  status: SqlStatus;
  fatal: string | null;
  duration: number | null;
  firstStart: boolean;
  className?: string;
  emptyText?: string;
  actions?: React.ReactNode;
}) {
  const many = results.length > 1;
  const errors = results.filter((r) => r.error).length;
  return (
    <div className={`flex min-h-0 flex-col bg-[var(--code-bg)] ${className}`}>
      <div className="flex items-center gap-2 border-b border-white/[.06] px-3 py-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-500">
        <Database size={12} /> Results
        <span className="ml-auto flex items-center gap-3 normal-case tracking-normal">
          {status === "starting" && (
            <span className="flex items-center gap-1.5 text-slate-400">
              <LoaderCircle size={12} className="animate-spin" />
              {firstStart ? "starting PostgreSQL in your browser (first run downloads ~5 MB)" : "preparing a fresh database"}
            </span>
          )}
          {status === "running" && (
            <span className="flex items-center gap-1.5 text-emerald-400">
              <span className="size-1.5 animate-[pulse-dot_1s_ease-in-out_infinite] rounded-full bg-emerald-400" /> running
            </span>
          )}
          {status === "done" && duration !== null && (
            <span className={errors ? "text-rose-300" : "text-slate-500"}>
              {results.length} statement{results.length === 1 ? "" : "s"}
              {errors ? ` · ${errors} error${errors > 1 ? "s" : ""}` : ""} · {duration < 1000 ? `${Math.round(duration)} ms` : `${(duration / 1000).toFixed(1)} s`}
            </span>
          )}
          {status === "stopped" && <span className="text-rose-400">stopped</span>}
        </span>
        {actions}
      </div>
      <div className="min-h-0 flex-1 overflow-auto py-1.5 font-mono text-[12.5px] leading-[1.6]" role="log" aria-live="polite">
        {status === "idle" && !results.length && <p className="px-3 py-3 font-sans text-xs text-slate-500">{emptyText}</p>}
        {group(results).map((g, i) =>
          g.kind === "tags" ? (
            <div key={i} className="flex flex-wrap gap-1.5 px-3 py-1.5">
              {g.items.map((r, k) => (
                <span
                  key={k}
                  title={r.sql}
                  className="rounded-md border border-white/[.07] bg-white/[.03] px-1.5 py-px text-[11.5px] text-emerald-300/90"
                >
                  {r.tag || "OK"}
                </span>
              ))}
            </div>
          ) : (
            <Statement key={i} r={g.item} showSql={many} />
          )
        )}
        {fatal && (
          <div className="mx-3 my-2 flex gap-2 rounded-lg border-l-2 border-rose-400/70 bg-rose-500/[.09] px-3 py-2 font-sans text-[12.5px] text-rose-200">
            <CircleAlert size={14} className="mt-0.5 flex-none text-rose-400" />
            <span>{fatal}</span>
          </div>
        )}
        {status === "done" && !results.length && (
          <p className="px-3 py-3 font-sans text-xs text-slate-500">No SQL statements to run.</p>
        )}
      </div>
    </div>
  );
}

function Statement({ r, showSql }: { r: SqlResult; showSql: boolean }) {
  const isPlan = r.fields.length === 1 && r.fields[0].name === "QUERY PLAN";
  return (
    <div className="px-3 py-1.5">
      {showSql && (
        <div className="mb-1 flex items-baseline gap-2 text-[11.5px] text-slate-500">
          <span className="text-slate-600">line {r.line}</span>
          <span className="min-w-0 truncate">{firstLine(r.sql)}</span>
          {r.tag && !r.error && <span className="ml-auto flex-none text-emerald-300/80">{r.tag}</span>}
        </div>
      )}
      {r.notices.map((n, k) => (
        <div key={k} className="mb-1 flex gap-2 whitespace-pre-wrap rounded-md bg-sky-400/[.07] px-2 py-1 text-sky-200">
          <Info size={13} className="mt-[3px] flex-none text-sky-400" />
          <span className="min-w-0">{n}</span>
        </div>
      ))}
      {r.error ? (
        <div className="whitespace-pre-wrap rounded-md border-l-2 border-rose-400/70 bg-rose-500/[.09] px-3 py-2 text-rose-200">
          <div className="flex gap-2">
            <CircleAlert size={13} className="mt-[3px] flex-none text-rose-400" />
            <span className="min-w-0">
              <b className="font-semibold">ERROR:</b> {r.error.message}
              {r.error.line !== null && <span className="text-rose-300/60"> (line {r.error.line})</span>}
            </span>
          </div>
          {r.error.detail && <div className="mt-1 pl-5 text-rose-200/80">DETAIL: {r.error.detail}</div>}
          {r.error.hint && <div className="mt-1 pl-5 text-amber-200/90">HINT: {r.error.hint}</div>}
          {r.error.where && <div className="mt-1 pl-5 text-rose-200/60">CONTEXT: {r.error.where}</div>}
        </div>
      ) : isPlan ? (
        <pre className="overflow-x-auto rounded-md bg-white/[.03] px-3 py-2 text-[12px] leading-[1.55] text-amber-100/90">
          {r.rows.map((row) => row[0]).join("\n")}
        </pre>
      ) : r.fields.length ? (
        <ResultTable r={r} />
      ) : (
        !showSql && <div className="text-emerald-300/90">{r.tag || "OK"}</div>
      )}
    </div>
  );
}

function ResultTable({ r }: { r: SqlResult }) {
  return (
    <>
      <div className="max-w-full overflow-x-auto rounded-lg border border-white/[.07]">
        <table className="w-max min-w-full border-collapse text-left text-[12.5px]">
          <thead>
            <tr className="bg-white/[.04]">
              {r.fields.map((f, i) => (
                <th
                  key={i}
                  className={`whitespace-nowrap border-b border-white/[.08] px-3 py-1.5 font-semibold text-slate-200 ${f.numeric ? "text-right" : ""}`}
                >
                  {f.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {r.rows.map((row, i) => (
              <tr key={i} className="odd:bg-transparent even:bg-white/[.015] hover:bg-white/[.04]">
                {row.map((v, k) => (
                  <td
                    key={k}
                    className={`max-w-[28rem] whitespace-pre-wrap break-words border-b border-white/[.04] px-3 py-1 align-top ${
                      r.fields[k]?.numeric ? "text-right tabular-nums text-sky-200" : "text-slate-200"
                    }`}
                  >
                    {v === null ? <span className="italic text-slate-600">NULL</span> : <Fragment>{v}</Fragment>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-1 text-[11.5px] text-slate-500">
        ({r.total} row{r.total === 1 ? "" : "s"}
        {r.total > r.rows.length ? `, showing the first ${r.rows.length}` : ""})
      </div>
    </>
  );
}
