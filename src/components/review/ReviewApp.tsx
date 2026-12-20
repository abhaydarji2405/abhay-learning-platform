"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, Brain, CalendarClock, Eye, Layers, LoaderCircle, RotateCcw, Sparkles, Trophy } from "lucide-react";
import type { QuestionRecord } from "@/lib/content/types";
import { mastered, progress, useHydrated, useNow, useProgress, type Grade } from "@/lib/progress/store";
import { track as trackEvent } from "@/lib/analytics";

export interface ReviewTrack {
  slug: string;
  title: string;
  accent: string;
  courses: { slug: string; title: string }[];
}

const NEW_PER_SESSION = 12;
const DAY = 86_400_000;
const INTERVALS = [0, 1, 3, 7, 16, 35];

type Scope = "read" | "all";

const GRADES: { g: Grade; label: string; key: string; cls: string }[] = [
  { g: "again", label: "Again", key: "1", cls: "border-rose-500/40 text-rose-500 hover:bg-rose-500/10 dark:text-rose-300" },
  { g: "hard", label: "Hard", key: "2", cls: "border-amber-500/40 text-amber-600 hover:bg-amber-500/10 dark:text-amber-300" },
  { g: "good", label: "Good", key: "3", cls: "border-emerald-500/40 text-emerald-600 hover:bg-emerald-500/10 dark:text-emerald-300" },
  { g: "easy", label: "Easy", key: "4", cls: "border-sky-500/40 text-sky-600 hover:bg-sky-500/10 dark:text-sky-300" },
];

function nextInterval(box: number, g: Grade) {
  if (g === "again") return "10 min";
  const b = g === "hard" ? Math.max(1, box) : g === "good" ? Math.min(5, box + 1) : Math.min(5, box + 2);
  const d = INTERVALS[b];
  return d === 0 ? "now" : d === 1 ? "1 day" : `${d} days`;
}

export function ReviewApp({ tracks }: { tracks: ReviewTrack[] }) {
  const state = useProgress();
  const hydrated = useHydrated();
  const [all, setAll] = useState<QuestionRecord[] | null>(null);
  const [error, setError] = useState(false);
  const [track, setTrack] = useState<string>("all");
  const [course, setCourse] = useState<string>("all");
  const [scope, setScope] = useState<Scope | null>(null);
  const [queue, setQueue] = useState<string[] | null>(null);
  const [pos, setPos] = useState(0);
  const [shown, setShown] = useState(false);
  const [tally, setTally] = useState<Record<Grade, number>>({ again: 0, hard: 0, good: 0, easy: 0 });

  useEffect(() => {
    fetch("/questions.json")
      .then((r) => r.json())
      .then((d: QuestionRecord[]) => setAll(d))
      .catch(() => setError(true));
  }, []);

  // default scope: chapters already opened, if any
  const effectiveScope: Scope = scope ?? (Object.keys(state.visited).length ? "read" : "all");

  const byId = useMemo(() => new Map((all ?? []).map((q) => [q.id, q])), [all]);

  const pool = useMemo(() => {
    if (!all) return [];
    return all.filter((q) => {
      if (track !== "all" && q.track !== track) return false;
      if (course !== "all" && q.course !== course) return false;
      if (effectiveScope === "read") {
        const key = `${q.track}/${q.course}/${q.chapter}`;
        if (!state.visited[key] && !state.completed[key] && !state.cards[q.id]) return false;
      }
      return true;
    });
  }, [all, track, course, effectiveScope, state.visited, state.completed, state.cards]);

  const now = useNow();
  const due = pool.filter((q) => state.cards[q.id] && state.cards[q.id].due <= now);
  const fresh = pool.filter((q) => !state.cards[q.id]);
  const masteredCount = pool.filter((q) => mastered(state.cards[q.id])).length;
  const nextDue = pool
    .map((q) => state.cards[q.id]?.due)
    .filter((d): d is number => !!d && d > now)
    .sort((a, b) => a - b)[0];

  const start = () => {
    const ids = [...due.sort((a, b) => state.cards[a.id].due - state.cards[b.id].due), ...fresh.slice(0, NEW_PER_SESSION)].map((q) => q.id);
    trackEvent("review_session_start", {
      session_size: ids.length,
      total_count: due.length,
      scope: effectiveScope,
      content_name: course !== "all" ? course : track !== "all" ? track : "all",
    });
    setQueue(ids);
    setPos(0);
    setShown(false);
    setTally({ again: 0, hard: 0, good: 0, easy: 0 });
  };

  const current = queue && pos < queue.length ? byId.get(queue[pos]) : undefined;

  const grade = useCallback(
    (g: Grade) => {
      if (!current || !queue) return;
      progress.grade(current.id, g);
      trackEvent("review_card_grade", { grade: g, surface: "review", content_name: current.courseTitle });
      setTally((t) => ({ ...t, [g]: t[g] + 1 }));
      const nextQueue = g === "again" ? [...queue, current.id] : queue; // "again": see it again this session
      if (g === "again") setQueue(nextQueue);
      if (pos + 1 >= nextQueue.length) {
        const graded = Object.values(tally).reduce((a, b) => a + b, 0) + 1;
        const knew = tally.good + tally.easy + (g === "good" || g === "easy" ? 1 : 0);
        trackEvent("review_session_complete", { session_size: graded, completed_count: knew, percent: Math.round((knew / graded) * 100) });
      }
      setShown(false);
      setPos((p) => p + 1);
    },
    [current, queue, pos, tally]
  );

  const endEarly = () => {
    if (queue) trackEvent("review_session_end", { completed_count: pos, session_size: queue.length });
    setQueue(null);
  };

  useEffect(() => {
    if (!current) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest("input, textarea, select, [contenteditable]")) return;
      if ((e.key === " " || e.key === "Enter") && !shown) {
        e.preventDefault();
        setShown(true);
      } else if (shown) {
        const hit = GRADES.find((x) => x.key === e.key);
        if (hit) grade(hit.g);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, shown, grade]);

  const courses = tracks.find((t) => t.slug === track)?.courses ?? [];

  // ------------------------------------------------------------------ session view
  if (queue && current) {
    const card = state.cards[current.id];
    const box = card?.box ?? 0;
    return (
      <div className="mx-auto max-w-3xl px-5 pb-16 pt-8">
        <div className="mb-6 flex items-center gap-4">
          <button className="btn btn-ghost btn-sm" onClick={endEarly}>
            End session
          </button>
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-2">
            <motion.div
              className="h-full rounded-full bg-gradient-to-r from-brand-fill to-brand-2"
              animate={{ width: `${(pos / queue.length) * 100}%` }}
              transition={{ type: "spring", stiffness: 120, damping: 20 }}
            />
          </div>
          <span className="text-sm tabular-nums text-muted">
            {pos + 1} / {queue.length}
          </span>
        </div>

        <AnimatePresence mode="wait">
          <motion.article
            key={`${current.id}-${pos}`}
            initial={{ opacity: 0, x: 40, rotate: 1.5 }}
            animate={{ opacity: 1, x: 0, rotate: 0 }}
            exit={{ opacity: 0, x: -40, rotate: -1.5 }}
            transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
            className="card overflow-hidden"
          >
            <div className="flex flex-wrap items-center gap-2 border-b border-line px-6 py-3 text-xs text-muted">
              <span className="rounded-full bg-surface-2 px-2.5 py-1 font-medium text-fg-soft">{current.courseTitle}</span>
              <span className="truncate">{current.chapterTitle}</span>
              <span className="ml-auto">{card ? `box ${box} · seen ${card.reviews}×` : <span className="text-brand">new</span>}</span>
            </div>
            <div className="lesson px-6 py-7 text-lg font-semibold leading-snug text-fg" dangerouslySetInnerHTML={{ __html: current.question }} />
            {current.prompt ? (
              <div className="lesson -mt-3 px-6 pb-6" dangerouslySetInnerHTML={{ __html: current.prompt }} />
            ) : null}

            <AnimatePresence initial={false}>
              {shown ? (
                <motion.div
                  key="answer"
                  initial={{ opacity: 0, height: 0, rotateX: -12 }}
                  animate={{ opacity: 1, height: "auto", rotateX: 0 }}
                  transition={{ duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
                  style={{ transformOrigin: "top" }}
                  className="overflow-hidden border-t border-dashed border-line-strong bg-surface-2/50"
                >
                  <div className="lesson px-6 py-6" dangerouslySetInnerHTML={{ __html: current.answer }} />
                  <div className="px-6 pb-4">
                    <Link href={current.href} className="inline-flex items-center gap-1 text-sm text-brand hover:underline">
                      Read it in the lesson <ArrowRight size={14} />
                    </Link>
                  </div>
                </motion.div>
              ) : null}
            </AnimatePresence>

            <div className="border-t border-line bg-surface px-6 py-4">
              {!shown ? (
                <button className="btn btn-primary w-full py-3" onClick={() => setShown(true)}>
                  <Eye size={16} /> Show answer <span className="kbd ml-2 !border-black/15 !bg-black/10 !text-on-brand">Space</span>
                </button>
              ) : (
                <div>
                  <p className="mb-3 text-center text-sm text-muted">How well did you know it?</p>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {GRADES.map((x) => (
                      <motion.button
                        key={x.g}
                        whileTap={{ scale: 0.95 }}
                        onClick={() => grade(x.g)}
                        className={`rounded-xl border bg-surface px-3 py-2.5 text-sm font-semibold transition-colors ${x.cls}`}
                      >
                        {x.label}
                        <span className="mt-0.5 block text-[11px] font-normal opacity-75">
                          {nextInterval(box, x.g)} · <span className="font-mono">{x.key}</span>
                        </span>
                      </motion.button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </motion.article>
        </AnimatePresence>
      </div>
    );
  }

  // ------------------------------------------------------------------ finished view
  if (queue && !current) {
    const total = Object.values(tally).reduce((a, b) => a + b, 0);
    return (
      <div className="mx-auto max-w-xl px-5 pb-20 pt-16 text-center">
        <motion.div
          initial={{ scale: 0.5, rotate: -20, opacity: 0 }}
          animate={{ scale: 1, rotate: 0, opacity: 1 }}
          transition={{ type: "spring", stiffness: 260, damping: 16 }}
          className="mx-auto grid size-20 place-items-center rounded-3xl bg-gradient-to-br from-amber-300 to-orange-500 text-white shadow-xl"
        >
          <Trophy size={36} />
        </motion.div>
        <h1 className="mt-6 text-3xl font-bold text-fg">Session complete</h1>
        <p className="mt-2 text-muted">
          {total} answers graded. Cards you found hard come back sooner; easy ones wait longer.
        </p>
        <div className="mt-8 grid grid-cols-4 gap-3">
          {GRADES.map((x) => (
            <div key={x.g} className="card p-3">
              <p className="text-2xl font-bold tabular-nums text-fg">{tally[x.g]}</p>
              <p className="text-xs text-muted">{x.label}</p>
            </div>
          ))}
        </div>
        <div className="mt-8 flex justify-center gap-3">
          <button className="btn btn-primary" onClick={start} disabled={!due.length && !fresh.length}>
            <RotateCcw size={15} /> Another round
          </button>
          <button className="btn btn-ghost" onClick={() => setQueue(null)}>
            Back to overview
          </button>
        </div>
      </div>
    );
  }

  // ------------------------------------------------------------------ overview
  const loading = !all && !error;
  const sessionSize = due.length + Math.min(NEW_PER_SESSION, fresh.length);
  return (
    <div className="mx-auto max-w-4xl px-5 pb-20 pt-10">
      <header className="animate-fade-up">
        <p className="text-sm font-semibold uppercase tracking-wider text-brand">Review</p>
        <h1 className="mt-2 text-4xl font-extrabold tracking-tight text-fg">Remember what you learn</h1>
        <p className="mt-3 max-w-2xl text-lg text-muted">
          Questions from every chapter become flashcards. Grade yourself honestly: the ones you miss come back in minutes, the ones
          you know wait days, then weeks.
        </p>
      </header>

      <div className="card mt-8 p-5">
        <div className="flex flex-wrap items-center gap-2">
          <Chip on={track === "all"} onClick={() => (setTrack("all"), setCourse("all"))}>
            All subjects
          </Chip>
          {tracks.map((t) => (
            <Chip key={t.slug} on={track === t.slug} onClick={() => (setTrack(t.slug), setCourse("all"))} accent={t.accent}>
              {t.title}
            </Chip>
          ))}
        </div>
        <AnimatePresence>
          {track !== "all" && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              className="overflow-hidden"
            >
              <div className="flex flex-wrap gap-2 pt-3">
                <Chip small on={course === "all"} onClick={() => setCourse("all")}>
                  Every course
                </Chip>
                {courses.map((c) => (
                  <Chip small key={c.slug} on={course === c.slug} onClick={() => setCourse(c.slug)}>
                    {c.title}
                  </Chip>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-4 text-sm">
          <span className="text-muted">Questions from</span>
          <div className="flex rounded-xl border border-line bg-surface-2 p-1">
            {(
              [
                ["read", "Chapters I've opened"],
                ["all", "Everything"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setScope(id)}
                className={`relative rounded-lg px-3 py-1 text-xs font-semibold ${effectiveScope === id ? "text-fg" : "text-muted"}`}
              >
                {effectiveScope === id && (
                  <motion.span layoutId="scope-pill" className="absolute inset-0 rounded-lg bg-surface shadow-sm ring-1 ring-line" />
                )}
                <span className="relative">{label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-6 grid gap-4 sm:grid-cols-4">
        <Stat icon={CalendarClock} label="Due now" value={hydrated ? due.length : 0} tone="text-rose-400" loading={loading} />
        <Stat icon={Sparkles} label="New" value={fresh.length} tone="text-violet-400" loading={loading} />
        <Stat icon={Trophy} label="Mastered" value={hydrated ? masteredCount : 0} tone="text-amber-400" loading={loading} />
        <Stat icon={Layers} label="In this set" value={pool.length} tone="text-sky-400" loading={loading} />
      </div>

      <div className="mt-8 text-center">
        {error ? (
          <p className="text-rose-400">Could not load the questions. Check your connection and refresh.</p>
        ) : loading ? (
          <p className="flex items-center justify-center gap-2 text-muted">
            <LoaderCircle size={16} className="animate-spin" /> Loading questions…
          </p>
        ) : pool.length === 0 ? (
          <div className="card p-8">
            <Brain className="mx-auto text-muted" size={32} />
            <p className="mt-3 font-semibold text-fg">No questions here yet</p>
            <p className="mt-1 text-sm text-muted">
              Open a chapter first, or switch to <button className="text-brand underline" onClick={() => setScope("all")}>Everything</button>.
            </p>
          </div>
        ) : sessionSize === 0 ? (
          <div className="card p-8">
            <Trophy className="mx-auto text-amber-400" size={32} />
            <p className="mt-3 font-semibold text-fg">All caught up</p>
            <p className="mt-1 text-sm text-muted">
              Nothing is due{nextDue ? ` until ${new Date(nextDue).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}` : ""}.
              {nextDue && nextDue - now > DAY ? " Come back then, or keep reading." : ""}
            </p>
          </div>
        ) : (
          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
            onClick={start}
            className="btn btn-primary glow-ring px-8 py-4 text-base"
          >
            <Brain size={18} /> Start a session · {sessionSize} cards
          </motion.button>
        )}
        {!loading && sessionSize > 0 && (
          <p className="mt-3 text-xs text-muted">
            {due.length} due + up to {NEW_PER_SESSION} new. Keys: Space to reveal, 1–4 to grade.
          </p>
        )}
      </div>
    </div>
  );
}

function Chip({
  on,
  onClick,
  children,
  accent,
  small,
}: {
  on: boolean;
  onClick: () => void;
  children: React.ReactNode;
  accent?: string;
  small?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className={`flex items-center gap-2 rounded-full border transition-all ${small ? "px-3 py-1 text-xs" : "px-3.5 py-1.5 text-sm"} ${
        on ? "border-transparent bg-fg font-semibold text-bg" : "border-line text-fg-soft hover:border-line-strong hover:text-fg"
      }`}
    >
      {accent && <span className="size-2 rounded-full" style={{ background: accent }} />}
      {children}
    </button>
  );
}

function Stat({
  icon: Icon,
  label,
  value,
  tone,
  loading,
}: {
  icon: typeof Brain;
  label: string;
  value: number;
  tone: string;
  loading: boolean;
}) {
  return (
    <div className="card p-4">
      <div className="flex items-center gap-2 text-xs text-muted">
        <Icon size={14} className={tone} /> {label}
      </div>
      {loading ? <div className="skeleton mt-2 h-8 w-14" /> : <p className="mt-1 text-3xl font-bold tabular-nums text-fg">{value}</p>}
    </div>
  );
}
