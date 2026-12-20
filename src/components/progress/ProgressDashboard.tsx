"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { motion } from "motion/react";
import { ArrowRight, BookOpenCheck, Brain, Download, Flame, Trash2, Trophy, Upload } from "lucide-react";
import { mastered, progress, streak, useHydrated, useProgress } from "@/lib/progress/store";
import { ProgressBar, ProgressRing } from "@/components/ui/ProgressRing";
import type { TrackLite } from "@/components/home/ProgressCards";
import { track } from "@/lib/analytics";

function lastNDays(n: number) {
  const out: string[] = [];
  const d = new Date();
  d.setDate(d.getDate() - (n - 1));
  for (let i = 0; i < n; i++) {
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
    d.setDate(d.getDate() + 1);
  }
  return out;
}

export function ProgressDashboard({ tracks }: { tracks: TrackLite[] }) {
  const state = useProgress();
  const hydrated = useHydrated();
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const all = tracks.flatMap((t) => t.courses.flatMap((c) => c.chapters));
  const done = hydrated ? all.filter((c) => state.completed[c.key]).length : 0;
  const cards = hydrated ? Object.values(state.cards) : [];
  const masteredN = cards.filter((c) => mastered(c)).length;
  const days = hydrated ? state.days : [];
  const active = new Set(days);
  const heat = hydrated ? lastNDays(84) : [];

  const exportFile = () => {
    const blob = new Blob([progress.exportJson()], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `learning-lab-progress-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    track("progress_export", { completed_count: done });
    setMsg({ ok: true, text: "Backup downloaded." });
  };

  const importFile = async (f: File) => {
    try {
      progress.importJson(await f.text());
      track("progress_import", { success: true });
      setMsg({ ok: true, text: "Progress restored from the backup." });
    } catch (e) {
      track("progress_import", { success: false });
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not read that file." });
    }
  };

  return (
    <div className="mx-auto max-w-5xl px-5 pb-20 pt-10">
      <header className="animate-fade-up">
        <p className="text-sm font-semibold uppercase tracking-wider text-brand">Your progress</p>
        <h1 className="mt-2 text-4xl font-extrabold tracking-tight text-fg">How far you&apos;ve come</h1>
        <p className="mt-3 max-w-2xl text-muted">
          Progress lives in this browser only (no account needed). Download a backup to move it to another device.
        </p>
      </header>

      <div className="stagger mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Big icon={BookOpenCheck} tone="text-emerald-400" label="Chapters complete" value={`${done}`} sub={`of ${all.length}`} />
        <Big icon={Flame} tone="text-orange-400" label="Day streak" value={`${streak(days)}`} sub={`${days.length} active days`} />
        <Big icon={Brain} tone="text-violet-400" label="Cards reviewed" value={`${cards.length}`} sub={`${cards.reduce((n, c) => n + c.reviews, 0)} reviews`} />
        <Big icon={Trophy} tone="text-amber-400" label="Cards mastered" value={`${masteredN}`} sub="known for a week or more" />
      </div>

      <section className="card mt-6 p-6">
        <h2 className="text-sm font-semibold text-fg">Last 12 weeks</h2>
        <div className="mt-4 grid auto-cols-max grid-flow-col grid-rows-7 justify-start gap-1 overflow-x-auto pb-1" aria-label="Activity calendar">
          {!hydrated && <div className="skeleton row-span-7 h-[136px] w-[200px]" />}
          {heat.map((d, i) => (
            <motion.span
              key={d}
              initial={{ opacity: 0, scale: 0.4 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ delay: i * 0.004 }}
              title={d}
              className={`size-3.5 rounded-[4px] ${active.has(d) ? "bg-brand-fill" : "bg-surface-3"}`}
            />
          ))}
        </div>
      </section>

      <section className="mt-10 space-y-6">
        {tracks.map((t) => {
          const ch = t.courses.flatMap((c) => c.chapters);
          const d = hydrated ? ch.filter((c) => state.completed[c.key]).length : 0;
          return (
            <div key={t.slug} className="card p-6" style={{ ["--accent" as string]: t.accent }}>
              <div className="flex flex-wrap items-center gap-4">
                <ProgressRing value={ch.length ? d / ch.length : 0} size={60} stroke={5}>
                  <span className="text-xs font-bold tabular-nums">{Math.round((d / Math.max(1, ch.length)) * 100)}%</span>
                </ProgressRing>
                <div className="flex-1">
                  <h2 className="text-xl font-bold text-fg">{t.title}</h2>
                  <p className="text-sm text-muted">
                    {d} of {ch.length} chapters
                  </p>
                </div>
                <Link href={t.href} className="btn btn-ghost btn-sm">
                  Open <ArrowRight size={14} />
                </Link>
              </div>
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                {t.courses.map((c) => {
                  const cd = hydrated ? c.chapters.filter((x) => state.completed[x.key]).length : 0;
                  return (
                    <Link key={c.slug} href={c.href} className="group rounded-xl border border-line p-3.5 transition-colors hover:border-line-strong">
                      <div className="flex items-center justify-between text-sm">
                        <span className="font-medium text-fg group-hover:underline">{c.title}</span>
                        <span className="tabular-nums text-muted">
                          {cd}/{c.chapters.length}
                        </span>
                      </div>
                      <ProgressBar value={c.chapters.length ? cd / c.chapters.length : 0} color={c.accent} className="mt-2" />
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        })}
      </section>

      <section className="card mt-10 p-6">
        <h2 className="text-lg font-bold text-fg">Backup</h2>
        <p className="mt-1 text-sm text-muted">Save your progress to a file, or restore it on another browser.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button className="btn btn-ghost btn-sm" onClick={exportFile}>
            <Download size={14} /> Download backup
          </button>
          <button className="btn btn-ghost btn-sm" onClick={() => fileRef.current?.click()}>
            <Upload size={14} /> Restore from file
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) importFile(f);
              e.target.value = "";
            }}
          />
          {confirmReset ? (
            <span className="flex items-center gap-2 text-sm">
              <span className="text-rose-400">Erase all progress?</span>
              <button
                className="btn btn-sm bg-rose-500 text-white hover:bg-rose-600"
                onClick={() => {
                  track("progress_reset", { completed_count: done });
                  progress.reset();
                  setConfirmReset(false);
                  setMsg({ ok: true, text: "Progress erased." });
                }}
              >
                Yes, erase
              </button>
              <button className="btn btn-ghost btn-sm" onClick={() => setConfirmReset(false)}>
                Cancel
              </button>
            </span>
          ) : (
            <button className="btn btn-ghost btn-sm text-rose-400" onClick={() => setConfirmReset(true)}>
              <Trash2 size={14} /> Reset
            </button>
          )}
        </div>
        {msg && <p className={`mt-3 text-sm ${msg.ok ? "text-emerald-400" : "text-rose-400"}`}>{msg.text}</p>}
      </section>
    </div>
  );
}

function Big({
  icon: Icon,
  tone,
  label,
  value,
  sub,
}: {
  icon: typeof Brain;
  tone: string;
  label: string;
  value: string;
  sub: string;
}) {
  return (
    <div className="card lift p-5">
      <Icon size={20} className={tone} />
      <p className="mt-3 text-3xl font-bold tabular-nums text-fg">{value}</p>
      <p className="text-sm font-medium text-fg-soft">{label}</p>
      <p className="text-xs text-muted">{sub}</p>
    </div>
  );
}
