"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, ChevronDown, Map as MapIcon } from "lucide-react";
import { Flap } from "@/components/ui/Flap";
import { TrackGlyph } from "@/components/ui/TrackGlyph";
import type { NavTrack } from "./SiteHeader";

const lineColors = (t: NavTrack) => ({ "--accent": t.accent, "--accent-ink": t.accentInk }) as React.CSSProperties;
const isOn = (t: NavTrack, pathname: string) => pathname === t.href || pathname.startsWith(`${t.href}/`);

function Glyph({ track, size = "size-9" }: { track: NavTrack; size?: string }) {
  return (
    <span
      className={`grid flex-none place-items-center rounded-[11px] border-2 font-display text-[0.72rem] font-bold ${size}`}
      style={{ borderColor: "var(--line)", color: "var(--line-ink)", background: "color-mix(in srgb, var(--line) 14%, var(--surface))" }}
    >
      <TrackGlyph glyph={track.glyph} size={18} />
    </span>
  );
}

/**
 * Desktop: "Courses" opens a departure board. The lines are on the left; the one under the pointer shows its
 * courses on the right, like the sign over a platform. The header gives it a new `key` per page, which closes it.
 */
export function CourseBoard({ tracks, pathname }: { tracks: NavTrack[]; pathname: string }) {
  const current = tracks.find((t) => isOn(t, pathname));
  const [open, setOpen] = useState(false);
  const [visit, setVisit] = useState(0);
  const [slug, setSlug] = useState(current?.slug ?? tracks[0]?.slug);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const closing = useRef(0);
  const switching = useRef(0);
  const openedAt = useRef(0);
  const track = tracks.find((t) => t.slug === slug) ?? tracks[0];

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (root.current?.contains(document.activeElement)) button.current?.focus();
      setOpen(false);
    };
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  useEffect(
    () => () => {
      window.clearTimeout(closing.current);
      window.clearTimeout(switching.current);
    },
    [],
  );

  const show = () => {
    window.clearTimeout(closing.current);
    if (!open) openedAt.current = Date.now();
    setOpen(true);
  };
  // after choosing a link: a new key removes the board at once, so no half-faded copy lingers over the next page
  const leave = () => {
    window.clearTimeout(closing.current);
    window.clearTimeout(switching.current);
    setOpen(false);
    setVisit((v) => v + 1);
  };
  // a short wait, so crossing other lines on the way to the stops does not switch the board
  const preview = (next: string) => {
    window.clearTimeout(switching.current);
    switching.current = window.setTimeout(() => setSlug(next), 90);
  };

  return (
    <div
      ref={root}
      onPointerEnter={(e) => e.pointerType === "mouse" && show()}
      onPointerLeave={(e) => {
        if (e.pointerType !== "mouse") return;
        closing.current = window.setTimeout(() => setOpen(false), 180);
      }}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false);
      }}
    >
      <button
        ref={button}
        type="button"
        // hovering has just opened it: a click right after must not close it again
        onClick={() => (open && Date.now() - openedAt.current > 350 ? setOpen(false) : show())}
        aria-expanded={open}
        aria-controls="course-board"
        className={`relative flex items-center gap-1.5 rounded-full px-[15px] py-[9px] text-[0.9rem] font-medium transition-colors hover:bg-surface-2 ${
          current ? "text-brand" : open ? "text-fg" : "text-muted hover:text-fg"
        } ${open ? "after:absolute after:inset-x-[-28px] after:top-full after:h-6" : ""}`}
      >
        Courses
        <ChevronDown size={14} className={`transition-transform duration-300 ${open ? "rotate-180" : ""}`} />
        {current && <ActiveBar />}
      </button>

      <AnimatePresence key={visit}>
        {open && track && (
          <motion.div
            id="course-board"
            initial={{ opacity: 0, y: -10, clipPath: "inset(0px 0px 100% 0px round 24px)" }}
            animate={{ opacity: 1, y: 0, clipPath: "inset(-10px -60px -30% -60px round 24px)" }}
            exit={{ opacity: 0, y: -6, transition: { duration: 0.14 } }}
            transition={{ duration: 0.38, ease: [0.16, 1, 0.3, 1] }}
            className="absolute inset-x-5 top-[calc(100%-2px)] mx-auto max-h-[calc(100dvh-84px)] max-w-[1000px] overflow-y-auto overscroll-contain rounded-[24px] border border-line-strong bg-surface shadow-[var(--shadow-lg)] sm:inset-x-8"
          >
            <div className="grid grid-cols-[336px_minmax(0,1fr)]">
              <ul className="border-r border-line p-2.5">
                {tracks.map((t) => (
                  <li key={t.slug}>
                    <Link
                      href={t.href}
                      onClick={leave}
                      onPointerEnter={() => preview(t.slug)}
                      onPointerLeave={() => window.clearTimeout(switching.current)}
                      onFocus={() => setSlug(t.slug)}
                      aria-current={isOn(t, pathname) ? "page" : undefined}
                      data-on={t.slug === track.slug || undefined}
                      style={lineColors(t)}
                      className="board-row line-c relative flex items-center gap-3 rounded-xl py-1.5 pl-3.5 pr-3 transition-colors"
                    >
                      <Glyph track={t} />
                      <span className="min-w-0 flex-1 truncate font-display text-[0.95rem] font-semibold tracking-tight text-fg">{t.title}</span>
                      <span aria-hidden className="flex gap-[3px]">
                        {t.courses.map((c) => (
                          <span key={c.href} className="size-[5px] rounded-full" style={{ background: "var(--line)" }} />
                        ))}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>

              <div key={track.slug} style={lineColors(track)} className="line-c flex flex-col p-7">
                <p className="font-display text-[2rem] font-semibold leading-none tracking-[-0.04em] text-fg">
                  <Flap text={track.title} />
                </p>
                <p className="mt-3 max-w-[52ch] text-[0.93rem] leading-relaxed text-muted">{track.tagline}</p>

                <ol className="board-sign relative my-auto flex py-8" style={{ "--count": track.courses.length } as React.CSSProperties}>
                  {track.courses.map((c, i) => (
                    <li key={c.href} className="min-w-0 flex-1" style={{ "--n": i } as React.CSSProperties}>
                      <Link href={c.href} onClick={leave} className="group relative flex h-full flex-col items-center rounded-xl px-1.5 pb-2 text-center">
                        <span className="metro-dot">{i + 1}</span>
                        <span className="mt-3 font-display text-[0.9rem] font-semibold leading-[1.25] tracking-tight text-fg group-hover:underline group-hover:underline-offset-4">
                          {c.title}
                        </span>
                        <span className="mt-2 font-mono text-[0.66rem] leading-relaxed text-muted">
                          {c.chapters} chapters
                          <span className="block">{c.level.replace(" → ", " to ")}</span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ol>

                <div className="flex flex-wrap items-center gap-2.5">
                  <Link href={track.href} onClick={leave} data-track="menu_open_track" className="btn btn-primary btn-sm">
                    Open {track.title} <ArrowRight size={14} />
                  </Link>
                  <Link href="/#paths" onClick={leave} data-track="menu_subject_map" className="btn btn-ghost btn-sm">
                    <MapIcon size={14} /> See the map
                  </Link>
                </div>
              </div>
            </div>
            <Soon />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Phones and tablets: the same lines as a list. The name opens the subject, the arrow unfolds its courses. */
export function CourseLines({ tracks, pathname, onNavigate }: { tracks: NavTrack[]; pathname: string; onNavigate: () => void }) {
  const [open, setOpen] = useState(() => tracks.find((t) => isOn(t, pathname))?.slug ?? null);
  return (
    <div className="overflow-hidden rounded-[20px] border border-line bg-surface">
      <ul>
        {tracks.map((t) => {
          const shown = open === t.slug;
          return (
            <li key={t.slug} style={lineColors(t)} className="line-c border-b border-line">
              <div className="board-row relative flex items-center" data-on={shown || undefined}>
                <Link href={t.href} onClick={onNavigate} className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pl-3.5">
                  <Glyph track={t} />
                  <span className="min-w-0 flex-1 font-display text-[0.98rem] font-semibold leading-tight tracking-tight text-fg">{t.title}</span>
                </Link>
                <button
                  type="button"
                  onClick={() => setOpen(shown ? null : t.slug)}
                  aria-expanded={shown}
                  aria-label={`${t.title}: show the ${t.courses.length} courses`}
                  className="flex h-12 flex-none items-center gap-2 pl-3 pr-4 font-mono text-[0.7rem] text-muted"
                >
                  {t.courses.length} courses
                  <ChevronDown size={16} className={`transition-transform duration-300 ${shown ? "rotate-180" : ""}`} />
                </button>
              </div>
              <div className="reveal" data-open={shown}>
                <div>
                  <ol className="metro-list py-2 pl-2.5 pr-2" key={String(shown)}>
                    {t.courses.map((c, i) => (
                      <li key={c.href} style={{ "--n": i } as React.CSSProperties}>
                        <Link href={c.href} onClick={onNavigate}>
                          <span className="metro-dot">{i + 1}</span>
                          <span className="min-w-0 flex-1">
                            <span className="block font-display text-[0.93rem] font-semibold leading-snug tracking-tight text-fg">{c.title}</span>
                            <span className="mt-0.5 block font-mono text-[0.66rem] text-muted">{c.chapters} chapters</span>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ol>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      <Soon />
    </div>
  );
}

function Soon() {
  return (
    <div className="flex items-stretch border-t border-line bg-surface-2 first:border-t-0">
      <span aria-hidden className="metro-works w-4 flex-none" />
      <p className="px-4 py-3 text-[0.85rem] text-muted">
        <strong className="font-semibold text-fg">New topics are coming soon.</strong> They will open here as new lines.
      </p>
    </div>
  );
}

export function ActiveBar() {
  return (
    <motion.span
      layoutId="nav-bar"
      className="absolute bottom-[3px] left-1/2 h-[2px] w-4 -translate-x-1/2 rounded-full bg-brand-fill"
      transition={{ type: "spring", stiffness: 420, damping: 34 }}
    />
  );
}
