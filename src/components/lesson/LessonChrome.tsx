"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeft, ArrowRight, Check, ChevronRight, CircleCheck, PanelLeft, PartyPopper, X } from "lucide-react";
import { progress, useHydrated, useProgress } from "@/lib/progress/store";
import { ProgressBar } from "@/components/ui/ProgressRing";
import type { TocItem } from "@/lib/content/types";
import { track as trackEvent } from "@/lib/analytics";

export interface SidebarCourse {
  slug: string;
  title: string;
  href: string;
  volume: string;
  chapters: { key: string; title: string; href: string; num: number }[];
}

export function LessonSidebar({
  trackTitle,
  trackHref,
  courses,
  currentKey,
  currentCourse,
}: {
  trackTitle: string;
  trackHref: string;
  courses: SidebarCourse[];
  currentKey: string;
  currentCourse: string;
}) {
  const [mobile, setMobile] = useState(false);
  const [lastKey, setLastKey] = useState(currentKey);
  if (lastKey !== currentKey) {
    setLastKey(currentKey);
    setMobile(false);
  }
  const body = <SidebarBody {...{ trackTitle, trackHref, courses, currentKey, currentCourse }} />;
  return (
    <>
      <aside className="sticky top-20 hidden h-[calc(100dvh-6rem)] w-72 flex-none overflow-y-auto pb-10 pr-2 lg:block">{body}</aside>

      <button
        type="button"
        onClick={() => setMobile(true)}
        className="glass fixed bottom-5 left-5 z-30 flex items-center gap-2 rounded-full border border-line px-4 py-2.5 text-sm font-medium text-fg shadow-lg lg:hidden"
      >
        <PanelLeft size={16} /> Chapters
      </button>
      <AnimatePresence>
        {mobile && (
          <motion.div
            className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm lg:hidden"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setMobile(false)}
          >
            <motion.div
              className="absolute inset-y-0 left-0 w-[86%] max-w-sm overflow-y-auto border-r border-line bg-bg p-4"
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ type: "spring", stiffness: 380, damping: 38 }}
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => setMobile(false)}
                className="mb-2 ml-auto grid size-8 place-items-center rounded-lg border border-line"
                aria-label="Close"
              >
                <X size={15} />
              </button>
              {body}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

function SidebarBody({
  trackTitle,
  trackHref,
  courses,
  currentKey,
  currentCourse,
}: {
  trackTitle: string;
  trackHref: string;
  courses: SidebarCourse[];
  currentKey: string;
  currentCourse: string;
}) {
  const state = useProgress();
  const hydrated = useHydrated();
  const [openCourses, setOpenCourses] = useState<Record<string, boolean>>({ [currentCourse]: true });

  return (
    <nav aria-label="Course chapters">
      <Link href={trackHref} className="mb-4 inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-wider text-muted hover:text-fg">
        {trackTitle}
      </Link>
      <div className="space-y-2">
        {courses.map((c) => {
          const done = c.chapters.filter((ch) => state.completed[ch.key]).length;
          const isOpen = !!openCourses[c.slug];
          return (
            <div key={c.slug} className={`rounded-2xl border transition-colors ${isOpen ? "border-line bg-surface/60" : "border-transparent"}`}>
              <button
                type="button"
                onClick={() => setOpenCourses((o) => ({ ...o, [c.slug]: !o[c.slug] }))}
                className="flex w-full items-center gap-2 rounded-2xl px-3 py-2.5 text-left hover:bg-surface-2/60"
                aria-expanded={isOpen}
              >
                <ChevronRight size={14} className={`flex-none text-muted transition-transform duration-300 ${isOpen ? "rotate-90" : ""}`} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[11px] font-medium uppercase tracking-wider text-muted">{c.volume}</span>
                  <span className={`block truncate text-sm font-semibold ${c.slug === currentCourse ? "text-fg" : "text-fg-soft"}`}>{c.title}</span>
                </span>
                {hydrated && (
                  <span className="text-[11px] tabular-nums text-muted">
                    {done}/{c.chapters.length}
                  </span>
                )}
              </button>
              <div className="reveal" data-open={isOpen}>
                <div>
                  <ol className="relative space-y-0.5 px-2 pb-2">
                    {c.chapters.map((ch) => {
                      const active = ch.key === currentKey;
                      const complete = !!state.completed[ch.key];
                      return (
                        <li key={ch.key} className="relative">
                          {active && (
                            <motion.span
                              layoutId="sidebar-active"
                              className="absolute inset-0 rounded-xl bg-surface-3/70 ring-1 ring-line-strong"
                              transition={{ type: "spring", stiffness: 400, damping: 36 }}
                            />
                          )}
                          <Link
                            href={ch.href}
                            className={`relative flex items-start gap-2.5 rounded-xl px-2.5 py-2 text-[13.5px] leading-snug transition-colors ${
                              active ? "text-fg" : "text-muted hover:text-fg"
                            }`}
                          >
                            <span
                              className={`mt-0.5 grid size-5 flex-none place-items-center rounded-full border text-[10px] font-semibold tabular-nums transition-colors ${
                                complete
                                  ? "border-transparent bg-brand-fill text-on-brand"
                                  : active
                                    ? "border-accent text-accent-ink dark:text-accent"
                                    : "border-line-strong"
                              }`}
                            >
                              {complete ? <Check size={11} strokeWidth={3} /> : ch.num}
                            </span>
                            <span>{ch.title}</span>
                          </Link>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </nav>
  );
}

export function TableOfContents({ items }: { items: TocItem[] }) {
  const [active, setActive] = useState<string | null>(items[0]?.id ?? null);
  useEffect(() => {
    const els = items.map((i) => document.getElementById(i.id)).filter(Boolean) as HTMLElement[];
    const io = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActive(visible[0].target.id);
      },
      { rootMargin: "-80px 0px -70% 0px" }
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [items]);

  if (!items.length) return null;
  return (
    <nav aria-label="On this page" className="sticky top-20 hidden max-h-[calc(100dvh-6rem)] w-60 flex-none overflow-y-auto pb-10 xl:block">
      <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted">On this page</p>
      <ul className="relative space-y-0.5 border-l border-line">
        {items.map((i) => (
          <li key={i.id} className="relative">
            {active === i.id && (
              <motion.span
                layoutId="toc-active"
                className="absolute -left-px top-0 h-full w-0.5 rounded-full bg-accent"
                transition={{ type: "spring", stiffness: 500, damping: 40 }}
              />
            )}
            <a
              href={`#${i.id}`}
              className={`block py-1 pl-4 text-[13px] leading-snug transition-colors ${
                active === i.id ? "font-medium text-fg" : i.practice ? "text-accent-ink dark:text-accent" : "text-muted hover:text-fg"
              }`}
            >
              {i.text}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function ReadingProgress() {
  const [p, setP] = useState(0);
  useEffect(() => {
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const el = document.getElementById("lesson-article");
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const total = rect.height - window.innerHeight * 0.6;
        setP(Math.max(0, Math.min(1, -rect.top / Math.max(1, total))));
      });
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(raf);
    };
  }, []);
  return (
    <div className="fixed inset-x-0 top-16 z-30 h-0.5" aria-hidden>
      <div
        className="h-full origin-left bg-gradient-to-r from-accent to-brand-2"
        style={{ transform: `scaleX(${p})`, transition: "transform .15s linear" }}
      />
    </div>
  );
}

export function VisitTracker(props: { chapterKey: string; href: string; title: string; course: string; track: string }) {
  const { chapterKey, href, title, course, track } = props;
  useEffect(() => {
    progress.visit({ key: chapterKey, href, title, course, track });
    trackEvent("chapter_view", { content_title: title });
  }, [chapterKey, href, title, course, track]);

  // chapter_read_progress at 25/50/75/100% of the article scrolled past, once each per visit
  useEffect(() => {
    const reached = new Set<number>();
    let raf = 0;
    const check = () => {
      const el = document.getElementById("lesson-article");
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const seen = Math.min(1, (window.innerHeight - rect.top) / Math.max(1, rect.height));
      for (const m of [25, 50, 75, 100]) {
        if (seen * 100 >= m - 1 && !reached.has(m)) {
          reached.add(m);
          trackEvent("chapter_read_progress", { percent: m });
        }
      }
    };
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(check);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(raf);
    };
  }, [chapterKey]);
  return null;
}

interface NavLink {
  href: string;
  title: string;
}

export function LessonFooter({
  chapterKey,
  prev,
  next,
  courseProgress,
}: {
  chapterKey: string;
  prev: NavLink | null;
  next: NavLink | null;
  courseProgress: { keys: string[]; title: string };
}) {
  const state = useProgress();
  const done = !!state.completed[chapterKey];
  const [burst, setBurst] = useState(0);
  const count = courseProgress.keys.filter((k) => state.completed[k]).length;

  return (
    <div className="mt-16 space-y-6">
      <div className="card glow-ring relative overflow-hidden p-6 sm:p-7">
        <div className="flex flex-col items-start gap-5 sm:flex-row sm:items-center">
          <div className="flex-1">
            <p className="text-lg font-semibold text-fg">{done ? "Chapter complete. Nice work!" : "Finished reading and practising?"}</p>
            <p className="mt-1 text-sm text-muted">
              {count} of {courseProgress.keys.length} chapters done in {courseProgress.title}.
            </p>
            <ProgressBar value={count / Math.max(1, courseProgress.keys.length)} className="mt-3 max-w-sm" />
          </div>
          <div className="relative">
            <AnimatePresence>
              {burst > 0 && (
                <motion.span
                  key={burst}
                  className="pointer-events-none absolute inset-0 grid place-items-center text-emerald-400"
                  initial={{ scale: 0.6, opacity: 1 }}
                  animate={{ scale: 2.4, opacity: 0 }}
                  transition={{ duration: 0.8, ease: "easeOut" }}
                >
                  <PartyPopper size={28} />
                </motion.span>
              )}
            </AnimatePresence>
            <button
              type="button"
              onClick={() => {
                progress.setComplete(chapterKey, !done);
                const total = courseProgress.keys.length;
                const nowDone = count + (done ? -1 : 1);
                trackEvent(done ? "chapter_uncomplete" : "chapter_complete", { completed_count: nowDone, total_count: total });
                if (!done && nowDone === total) trackEvent("course_complete", { content_title: courseProgress.title, total_count: total });
                if (!done) setBurst((b) => b + 1);
              }}
              className={`btn ${done ? "btn-ghost" : "btn-primary"} px-5 py-3`}
              aria-pressed={done}
            >
              <CircleCheck size={17} />
              {done ? "Completed" : "Mark as complete"}
            </button>
          </div>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {prev ? (
          <Link href={prev.href} transitionTypes={["nav-back"]} data-track="lesson_prev" className="card lift group p-5">
            <span className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-muted">
              <ArrowLeft size={13} className="transition-transform group-hover:-translate-x-1" /> Previous
            </span>
            <span className="mt-1.5 block font-semibold text-fg">{prev.title}</span>
          </Link>
        ) : (
          <span />
        )}
        {next && (
          <Link href={next.href} transitionTypes={["nav-forward"]} data-track="lesson_next" className="card lift group p-5 text-right">
            <span className="flex items-center justify-end gap-1.5 text-xs font-medium uppercase tracking-wider text-muted">
              Next <ArrowRight size={13} className="transition-transform group-hover:translate-x-1" />
            </span>
            <span className="mt-1.5 block font-semibold text-fg">{next.title}</span>
          </Link>
        )}
      </div>
    </div>
  );
}
