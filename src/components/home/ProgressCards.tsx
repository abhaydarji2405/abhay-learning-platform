"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { ArrowRight, Brain, Check, CircleHelp, Clock, Flame, Play, Sparkles, Trophy } from "lucide-react";
import { streak, useHydrated, useNow, useProgress } from "@/lib/progress/store";
import { ProgressBar, ProgressRing } from "@/components/ui/ProgressRing";
import { TrackGlyph } from "@/components/ui/TrackGlyph";

export interface ChapterLite {
  key: string;
  href: string;
  title: string;
  num: number;
  minutes: number;
  questions: number;
  exercises: number;
}

export interface CourseLite {
  slug: string;
  title: string;
  subtitle: string;
  level: string;
  volume: string;
  href: string;
  accent: string;
  accentInk: string;
  glyph: string;
  chapters: ChapterLite[];
}

export interface TrackLite {
  slug: string;
  title: string;
  tagline: string;
  description: string;
  href: string;
  accent: string;
  accentInk: string;
  glyph: string;
  courses: CourseLite[];
}

function firstOpen(chapters: ChapterLite[], completed: Record<string, number>) {
  return chapters.find((c) => !completed[c.key]) ?? chapters[0];
}

export function TrackCard({ track, index }: { track: TrackLite; index: number }) {
  const state = useProgress();
  const hydrated = useHydrated();
  const all = track.courses.flatMap((c) => c.chapters);
  const done = all.filter((c) => state.completed[c.key]).length;
  const pct = all.length ? done / all.length : 0;
  const nextCh = firstOpen(all, state.completed);
  const hours = Math.round(all.reduce((n, c) => n + c.minutes, 0) / 60);

  return (
    <motion.div
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-60px" }}
      transition={{ duration: 0.6, delay: index * 0.08, ease: [0.22, 1, 0.36, 1] }}
      style={{ ["--accent" as string]: track.accent, ["--accent-ink" as string]: track.accentInk }}
      className="card lift group relative flex flex-col overflow-hidden p-7 sm:p-8"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute -right-16 -top-16 size-60 rounded-full opacity-[.14] blur-3xl transition-opacity duration-500 group-hover:opacity-30"
        style={{ background: track.accent }}
      />
      <div className="relative flex items-start justify-between gap-4">
        <span
          className="grid size-14 place-items-center rounded-2xl border border-line font-display text-xl font-bold transition-transform duration-500 group-hover:-rotate-6 group-hover:scale-105"
          style={{ background: `color-mix(in srgb, ${track.accent} 16%, transparent)`, color: track.accent }}
        >
          <TrackGlyph glyph={track.glyph} size={26} />
        </span>
        <ProgressRing value={hydrated ? pct : 0} size={58}>
          <span className="text-xs font-bold tabular-nums text-fg">{hydrated ? Math.round(pct * 100) : 0}%</span>
        </ProgressRing>
      </div>
      <h3 className="relative mt-6 text-[1.7rem] font-semibold text-fg">{track.title}</h3>
      <p className="relative mt-2 text-[15px] leading-relaxed text-muted">{track.description}</p>
      <div className="relative mt-5 flex flex-wrap gap-2">
        {track.courses.map((c) => (
          <Link
            key={c.slug}
            href={c.href}
            className="chip hover:border-brand-line hover:text-fg"
          >
            {c.title}
          </Link>
        ))}
      </div>
      <div className="relative mt-auto flex flex-wrap items-center gap-3 pt-7">
        <Link href={done ? nextCh.href : track.href} data-track={done ? "track_card_continue" : "track_card_start"} className="btn btn-primary">
          {done ? <Play size={15} /> : <Sparkles size={15} />}
          {done ? "Continue" : "Start learning"}
        </Link>
        <Link href={track.href} className="btn btn-ghost">
          View path <ArrowRight size={15} />
        </Link>
        <span className="ml-auto font-mono text-[0.7rem] text-mute-2">
          {track.courses.length} courses · {all.length} chapters · ~{hours}h
        </span>
      </div>
    </motion.div>
  );
}

export function ContinueCard() {
  const state = useProgress();
  const hydrated = useHydrated();
  const now = useNow();
  const s = streak(state.days);
  const completed = Object.keys(state.completed).length;
  const due = Object.values(state.cards).filter((c) => c.due <= now).length;

  if (!hydrated) return <div className="skeleton h-[112px] w-full rounded-[20px]" />;

  if (!state.last)
    return (
      <div className="card flex flex-col gap-4 p-6 sm:flex-row sm:items-center">
        <span className="grid size-12 flex-none place-items-center rounded-2xl border border-brand-line bg-brand-soft text-brand">
          <Sparkles size={22} />
        </span>
        <div className="flex-1">
          <p className="font-display text-lg font-semibold tracking-tight text-fg">New here? Start with JavaScript Foundations.</p>
          <p className="text-sm text-muted">Your progress is saved in this browser automatically. No account needed.</p>
        </div>
        <Link href="/javascript/foundations" data-track="new_visitor_begin" className="btn btn-primary">
          Begin <ArrowRight size={15} />
        </Link>
      </div>
    );

  return (
    <div className="card grid gap-5 p-6 sm:grid-cols-[1fr_auto] sm:items-center">
      <div className="min-w-0">
        <p className="eyebrow">Continue where you left off</p>
        <p className="mt-2 truncate font-display text-xl font-semibold tracking-tight text-fg">{state.last.title}</p>
        <p className="truncate text-sm text-muted">
          {state.last.track} · {state.last.course}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Stat icon={Flame} label="day streak" value={s} tone="text-orange-400" />
        <Stat icon={Trophy} label="chapters done" value={completed} tone="text-emerald-400" />
        <Stat icon={Brain} label="cards due" value={due} tone="text-violet-400" />
        <Link href={state.last.href} data-track="resume_last_chapter" className="btn btn-primary">
          <Play size={15} /> Resume
        </Link>
      </div>
    </div>
  );
}

function Stat({ icon: Icon, label, value, tone }: { icon: typeof Flame; label: string; value: number; tone: string }) {
  return (
    <div className="flex items-center gap-2 rounded-full border border-line bg-surface-2 px-3.5 py-2">
      <Icon size={16} className={tone} />
      <span className="text-sm font-bold tabular-nums text-fg">{value}</span>
      <span className="font-mono text-[0.68rem] text-mute-2">{label}</span>
    </div>
  );
}

export function CourseCard({ course, index }: { course: CourseLite; index: number }) {
  const state = useProgress();
  const hydrated = useHydrated();
  const done = course.chapters.filter((c) => state.completed[c.key]).length;
  const pct = course.chapters.length ? done / course.chapters.length : 0;
  const nextCh = firstOpen(course.chapters, state.completed);
  const q = course.chapters.reduce((n, c) => n + c.questions, 0);
  const minutes = course.chapters.reduce((n, c) => n + c.minutes, 0);

  return (
    <motion.li
      initial={{ opacity: 0, x: -16 }}
      whileInView={{ opacity: 1, x: 0 }}
      viewport={{ once: true, margin: "-40px" }}
      transition={{ duration: 0.55, delay: index * 0.06, ease: [0.22, 1, 0.36, 1] }}
      className="relative pl-16"
      style={{ ["--accent" as string]: course.accent, ["--accent-ink" as string]: course.accentInk }}
    >
      <span
        className={`absolute left-0 top-6 grid size-10 place-items-center rounded-full border font-mono text-sm font-medium ${
          hydrated && done === course.chapters.length && done > 0 ? "border-transparent bg-brand-fill text-on-brand" : "border-line bg-surface"
        }`}
        style={hydrated && done === course.chapters.length && done > 0 ? undefined : { color: course.accent }}
      >
        {hydrated && done === course.chapters.length && done > 0 ? <Check size={18} strokeWidth={3} /> : String(index + 1).padStart(2, "0")}
      </span>
      <div className="card lift group overflow-hidden p-6">
        <div className="flex flex-wrap items-start gap-4">
          <div className="min-w-0 flex-1">
            <p className="font-mono text-[0.68rem] uppercase tracking-[0.14em] text-accent-ink dark:text-accent">
              {course.volume} · {course.level}
            </p>
            <Link href={course.href} className="mt-1.5 block font-display text-[1.35rem] font-semibold tracking-tight text-fg hover:text-brand">
              {course.title}
            </Link>
            <p className="mt-1.5 text-[15px] text-muted">{course.subtitle}</p>
          </div>
          <ProgressRing value={hydrated ? pct : 0} size={50} stroke={4}>
            <span className="text-[11px] font-bold tabular-nums">{hydrated ? Math.round(pct * 100) : 0}%</span>
          </ProgressRing>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-muted">
          <span>{course.chapters.length} chapters</span>
          <span className="flex items-center gap-1">
            <Clock size={14} /> ~{Math.round(minutes / 60)}h
          </span>
          <span className="flex items-center gap-1">
            <CircleHelp size={14} /> {q} questions
          </span>
          <Link href={nextCh.href} data-track={done ? "course_card_continue" : "course_card_start"} className="btn btn-ghost btn-sm ml-auto">
            {done ? "Continue" : "Start"} <ArrowRight size={14} />
          </Link>
        </div>
      </div>
    </motion.li>
  );
}

export function ChapterList({ chapters }: { chapters: ChapterLite[] }) {
  const state = useProgress();
  const hydrated = useHydrated();
  const done = chapters.filter((c) => state.completed[c.key]).length;
  return (
    <div>
      <div className="mb-5 flex items-center gap-4">
        <ProgressBar value={hydrated ? done / Math.max(1, chapters.length) : 0} className="flex-1" />
        <span className="text-sm tabular-nums text-muted">
          {hydrated ? done : 0}/{chapters.length} complete
        </span>
      </div>
      <ol className="stagger space-y-2.5">
        {chapters.map((c) => {
          const complete = !!state.completed[c.key];
          const visited = !!state.visited[c.key];
          return (
            <li key={c.key}>
              <Link href={c.href} transitionTypes={["nav-forward"]} className="card lift group flex items-center gap-4 p-4 sm:p-5">
                <span
                  className={`grid size-10 flex-none place-items-center rounded-full font-mono text-[0.8rem] tabular-nums transition-colors ${
                    complete ? "bg-brand-fill text-on-brand" : "bg-surface-2 text-accent-ink dark:text-accent"
                  }`}
                >
                  {complete ? <Check size={17} strokeWidth={3} /> : String(c.num).padStart(2, "0")}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-display text-[1.02rem] font-semibold tracking-tight text-fg transition-colors group-hover:text-brand">{c.title}</span>
                  <span className="mt-1 flex flex-wrap gap-x-4 font-mono text-[0.68rem] text-mute-2">
                    <span>{c.minutes} min</span>
                    <span>{c.questions} questions</span>
                    <span>{c.exercises} challenges</span>
                    {hydrated && visited && !complete && <span className="text-amber-500 dark:text-amber-300">in progress</span>}
                  </span>
                </span>
                <ArrowRight size={17} className="flex-none text-muted transition-transform duration-300 group-hover:translate-x-1 group-hover:text-fg" />
              </Link>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
