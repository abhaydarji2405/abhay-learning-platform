"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, Construction, Play, Shuffle, Sparkles } from "lucide-react";
import { useHydrated, useProgress } from "@/lib/progress/store";
import { ProgressRing } from "@/components/ui/ProgressRing";
import { TrackGlyph } from "@/components/ui/TrackGlyph";
import { Flap } from "@/components/ui/Flap";
import type { CourseLite, TrackLite } from "./ProgressCards";
import { LINES, MAP, SOON, lengthOf, pathOf, stopsOf, trainTiming, type MapSize, type Point } from "./metro";

const SOON_ID = "soon";

const lineColors = (t: { accent: string; accentInk: string }) =>
  ({ "--accent": t.accent, "--accent-ink": t.accentInk }) as React.CSSProperties;

/** The subjects as a metro map: pick a line to see its courses. */
export function SubjectMap({ tracks }: { tracks: TrackLite[] }) {
  const state = useProgress();
  const hydrated = useHydrated();
  const root = useRef<HTMLDivElement>(null);
  const detail = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [stop, setStop] = useState<string | null>(null);
  const [seen, setSeen] = useState(false);
  const [live, setLive] = useState(false);

  // draw the lines on first sight, and run the trains only while the map is on screen
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => {
        setLive(e.isIntersecting);
        if (e.isIntersecting) setSeen(true);
      },
      { rootMargin: "-80px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // open on the subject the reader is already learning
  const current = hydrated ? tracks.find((t) => state.last?.href.startsWith(`${t.href}/`))?.slug : undefined;
  const selected = picked ?? current ?? tracks[0]?.slug;
  const done = (c: CourseLite) => c.chapters.length > 0 && c.chapters.every((x) => state.completed[x.key]);
  const unplaced = tracks.filter((t) => !LINES[t.slug]);

  const pick = (slug: string) => {
    setPicked(slug);
    setStop(null);
    // on a phone the details sit under the map: bring them into view
    requestAnimationFrame(() => {
      const top = detail.current?.getBoundingClientRect().top ?? 0;
      const hidden = top - (window.innerHeight - 300);
      if (hidden > 0) {
        const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        window.scrollBy({ top: hidden, behavior: calm ? "auto" : "smooth" });
      }
    });
  };

  const map = { tracks, selected, hover, stop, done, onPick: pick, onHover: setHover, onStop: setStop };

  return (
    <div ref={root} className="metro panel" data-seen={seen || undefined} data-live={live || undefined}>
      <div className="flex items-center justify-between gap-4 border-b border-line bg-surface-2 px-5 py-3.5 font-mono text-[0.7rem] text-muted sm:px-7">
        <span className="flex items-center gap-4">
          <span className="pulse-dot" /> Pick a line
        </span>
        <span>
          {tracks.length} subjects <span className="max-[360px]:hidden">· {tracks.reduce((n, t) => n + t.courses.length, 0)} courses</span>
        </span>
      </div>

      <div className="grid md:grid-cols-2 lg:min-h-[590px] lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="flex flex-col justify-center overflow-hidden px-2 py-4 sm:px-6 lg:py-6">
          <Network size="tall" className="mx-auto w-full max-w-[440px] lg:hidden" {...map} />
          <Network size="wide" className="max-lg:hidden" {...map} />
          {unplaced.length > 0 && (
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {unplaced.map((t) => (
                <button key={t.slug} type="button" onClick={() => pick(t.slug)} aria-pressed={selected === t.slug} className="chip hover:text-fg">
                  {t.title}
                </button>
              ))}
            </div>
          )}
        </div>

        <div ref={detail} id="line-detail" className="border-t border-line bg-surface md:border-l md:border-t-0">
          {tracks.map((t) => (
            <LineDetail
              key={t.slug}
              track={t}
              tracks={tracks}
              open={selected === t.slug}
              completed={hydrated ? state.completed : {}}
              stop={stop}
              onStop={setStop}
              onPick={pick}
            />
          ))}
          <section hidden={selected !== SOON_ID} aria-label="New topics" className="h-full p-6 sm:p-8">
            <div className="flex h-full flex-col justify-center">
              <span className="metro-works grid size-14 place-items-center rounded-2xl text-fg">
                <span className="grid size-10 place-items-center rounded-xl bg-surface">
                  <Construction size={20} />
                </span>
              </span>
              <h3 className="mt-6 text-[1.7rem] font-semibold leading-tight text-fg">
                {selected === SOON_ID && <Flap text="New topics are coming soon" />}
              </h3>
              <p className="mt-3 text-[15px] leading-relaxed text-muted">
                More subjects are on the way. Each one opens as a new line on this map and in the Courses menu.
              </p>
              <p className="mt-3 text-[15px] leading-relaxed text-muted">Until then, {tracks.length} lines are open.</p>
              <div className="mt-7">
                <button type="button" onClick={() => pick(current ?? tracks[0].slug)} className="btn btn-ghost">
                  Back to {tracks.find((t) => t.slug === (current ?? tracks[0].slug))?.title}
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>

      <div className="flex items-stretch border-t border-line">
        <span aria-hidden className="metro-works w-4 flex-none sm:w-7" />
        <p className="px-4 py-3.5 text-sm text-muted sm:px-5">
          <strong className="font-semibold text-fg">New topics are coming soon.</strong> The dashed lines on the map are being built.
        </p>
      </div>
    </div>
  );
}

/* ---------- the map ---------- */

interface MapState {
  tracks: TrackLite[];
  selected: string;
  hover: string | null;
  stop: string | null;
  done: (c: CourseLite) => boolean;
  onPick: (slug: string) => void;
  onHover: (slug: string | null) => void;
  onStop: (href: string | null) => void;
}

function Network({ size, className = "", tracks, selected, hover, stop, done, onPick, onHover, onStop }: MapState & { size: MapSize; className?: string }) {
  const { w, h, from } = MAP[size];
  const wide = size === "wide";
  const lines = tracks.flatMap((track, i) => {
    const layout = LINES[track.slug];
    if (!layout) return [];
    const points = layout[size];
    const stops = stopsOf(points, track.courses.length, from, layout.stops?.[size]);
    const total = lengthOf(points);
    return [{ track, layout, points, stops, total, d: pathOf(points, wide ? 18 : 10), train: trainTiming(stops.map((s) => s.d), total), i }];
  });
  // the picked line is drawn last, so it lies on top
  const drawn = [...lines].sort((a, b) => Number(a.track.slug === (hover ?? selected)) - Number(b.track.slug === (hover ?? selected)));
  const place = ([x, y]: Point) => ({ left: `${(x / w) * 100}%`, top: `${(y / h) * 100}%` });
  const lineProps = (track: TrackLite, i: number, total: number) => ({
    className: "metro-line line-c",
    "data-on": (hover ?? selected) === track.slug || undefined,
    style: { ...lineColors(track), "--len": total, "--delay": `${i * 90}ms` } as React.CSSProperties,
  });
  const hoverProps = (slug: string) => ({
    onPointerEnter: (e: React.PointerEvent) => e.pointerType === "mouse" && onHover(slug),
    onPointerLeave: () => onHover(null),
  });
  const tip = wide && stop ? lines.flatMap((l) => l.track.courses.map((c, i) => ({ c, l, at: l.stops[i].at }))).find((x) => x.c.href === stop) : undefined;

  return (
    <div className={`relative ${className}`} style={{ aspectRatio: `${w} / ${h}` }} data-size={size} data-focus={hover ?? undefined}>
      <svg viewBox={`0 0 ${w} ${h}`} className="absolute inset-0 h-full w-full overflow-visible" aria-hidden>
        {/* a river, as on every good metro map */}
        <path
          d={wide ? "M-60 222C120 170 150 250 290 330S420 580 720 740" : "M-40 196C60 160 70 210 130 262S190 450 350 570"}
          fill="none"
          stroke="var(--surface-2)"
          strokeWidth={wide ? 58 : 30}
          strokeLinecap="round"
        />
        {SOON[size].map((points, i) => (
          <path key={i} d={pathOf(points, 10)} className="metro-soon" data-on={selected === SOON_ID || hover === SOON_ID || undefined} />
        ))}
        {drawn.map(({ track, d, total, train, i }) => (
          <g key={track.slug} {...lineProps(track, i, total)}>
            <path d={d} className="metro-track" />
            <path
              d={d}
              className="metro-train"
              style={{ animationTimingFunction: train.easing, animationDuration: `${train.seconds}s`, animationDelay: `${1.6 + i * 0.35}s` }}
            />
            <path d={d} className="metro-hit" onClick={() => onPick(track.slug)} {...hoverProps(track.slug)} />
          </g>
        ))}
        {/* all stops lie above all lines, so a crossing line never covers one */}
        {drawn.map(({ track, total, stops, i }) => (
          <g key={track.slug} {...lineProps(track, i, total)}>
            {track.courses.map((course, n) => (
              <g key={course.slug} transform={`translate(${stops[n].at.join(" ")})`}>
                <g className="metro-stop" data-done={done(course) || undefined} data-on={stop === course.href || undefined} style={{ "--n": n } as React.CSSProperties}>
                  <circle r={wide ? 11 : 8} />
                  <text dy="0.36em">{n + 1}</text>
                </g>
              </g>
            ))}
          </g>
        ))}
      </svg>

      {/* stops are links on large screens; the panel lists the same links for keyboards and phones */}
      {wide &&
        lines.map(({ track, stops }) =>
          track.courses.map((c, n) => (
            <Link
              key={c.href}
              href={c.href}
              prefetch={false}
              tabIndex={-1}
              aria-hidden
              className="absolute size-8 -translate-x-1/2 -translate-y-1/2 rounded-full"
              // two lines can share a stop: the picked line's link lies on top
              style={{ ...place(stops[n].at), zIndex: track.slug === selected ? 1 : undefined }}
              onPointerEnter={() => {
                onHover(track.slug);
                onStop(c.href);
              }}
              onPointerLeave={() => {
                onHover(null);
                onStop(null);
              }}
            />
          )),
        )}

      {lines.map(({ track, layout, points }) => (
        <button
          key={track.slug}
          type="button"
          onClick={() => onPick(track.slug)}
          onFocus={(e) => e.currentTarget.matches(":focus-visible") && onHover(track.slug)}
          onBlur={() => onHover(null)}
          {...hoverProps(track.slug)}
          aria-pressed={selected === track.slug}
          aria-controls="line-detail"
          aria-label={`${track.title}, ${track.courses.length} courses`}
          className="metro-badge line-c"
          data-dim={(hover && hover !== track.slug) || undefined}
          style={{ ...place(points[0]), ...lineColors(track) }}
        >
          <span className="metro-glyph">
            <TrackGlyph glyph={track.glyph} size={wide ? 24 : 20} />
          </span>
          <span className="metro-label" data-side={layout.side}>
            {layout.label ?? track.title}
          </span>
        </button>
      ))}
      <button
        type="button"
        onClick={() => onPick(SOON_ID)}
        {...hoverProps(SOON_ID)}
        aria-pressed={selected === SOON_ID}
        aria-controls="line-detail"
        aria-label="New topics, coming soon"
        className="metro-badge"
        data-soon
        data-dim={(hover && hover !== SOON_ID) || undefined}
        style={place(SOON.badge[size])}
      >
        <span className="metro-glyph">
          <Construction size={wide ? 22 : 18} />
        </span>
        <span className="metro-label" data-side="below">
          Coming soon
        </span>
      </button>

      {tip && (
        <div
          aria-hidden
          className="metro-tip line-c"
          data-edge={tip.at[0] > w * 0.78 ? "right" : tip.at[0] < w * 0.22 ? "left" : undefined}
          style={{ ...place(tip.at), ...lineColors(tip.l.track) }}
        >
          <span className="block font-display text-[0.9rem] font-semibold leading-tight text-fg">{tip.c.title}</span>
          <span className="mt-1 block font-mono text-[0.68rem] text-muted">
            {tip.c.level} · {tip.c.chapters.length} chapters
          </span>
        </div>
      )}
    </div>
  );
}

/* ---------- the picked line ---------- */

function LineDetail({
  track,
  tracks,
  open,
  completed,
  stop,
  onStop,
  onPick,
}: {
  track: TrackLite;
  tracks: TrackLite[];
  open: boolean;
  completed: Record<string, number>;
  stop: string | null;
  onStop: (href: string | null) => void;
  onPick: (slug: string) => void;
}) {
  const all = track.courses.flatMap((c) => c.chapters);
  const count = all.filter((c) => completed[c.key]).length;
  const next = all.find((c) => !completed[c.key]) ?? all[0];
  const change = (LINES[track.slug]?.next ?? []).flatMap((slug) => tracks.find((t) => t.slug === slug) ?? []);

  // every line stays in the HTML, so the links are there for search engines too
  return (
    <section hidden={!open} aria-label={track.title} className="line-c h-full p-6 sm:p-8" style={lineColors(track)}>
      <div className="flex h-full flex-col">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className="text-[1.7rem] font-semibold leading-tight text-fg">{open ? <Flap text={track.title} /> : track.title}</h3>
            <p className="mt-2 text-[15px] leading-relaxed text-muted">{track.tagline}</p>
          </div>
          <ProgressRing value={all.length ? count / all.length : 0} size={52} stroke={4} color="var(--line)">
            <span className="text-[11px] font-bold tabular-nums text-fg">{all.length ? Math.round((count / all.length) * 100) : 0}%</span>
          </ProgressRing>
        </div>

        <ol className="metro-list mt-6">
          {track.courses.map((c, i) => {
            const finished = c.chapters.length > 0 && c.chapters.every((x) => completed[x.key]);
            return (
              <li key={c.slug} style={{ "--n": i } as React.CSSProperties}>
                <Link
                  href={c.href}
                  data-on={stop === c.href || undefined}
                  onPointerEnter={() => onStop(c.href)}
                  onPointerLeave={() => onStop(null)}
                  className="group"
                >
                  <span className="metro-dot" data-done={finished || undefined}>
                    {finished ? <Check size={13} strokeWidth={3.2} /> : i + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-display text-[0.98rem] font-semibold leading-snug tracking-tight text-fg">{c.title}</span>
                    <span className="mt-0.5 block font-mono text-[0.68rem] text-muted">
                      {c.level} · <span className="whitespace-nowrap">{c.chapters.length} chapters</span>
                    </span>
                  </span>
                  <ArrowRight size={15} className="flex-none text-muted transition-transform duration-300 group-hover:translate-x-1" />
                </Link>
              </li>
            );
          })}
        </ol>

        <div className="mt-auto pt-6">
          <div className="flex flex-wrap gap-2.5">
            <Link href={count ? next.href : track.href} data-track={count ? "track_card_continue" : "track_card_start"} className="btn btn-primary max-sm:flex-1">
              {count ? <Play size={15} /> : <Sparkles size={15} />}
              {count ? "Continue" : "Start learning"}
            </Link>
            {count > 0 && (
              <Link href={track.href} className="btn btn-ghost max-sm:flex-1">
                View path
              </Link>
            )}
          </div>
          {change.length > 0 && (
            <div className="mt-5 flex flex-wrap items-center gap-2 text-[0.82rem] text-muted">
              <Shuffle size={14} aria-hidden /> Change here for
              {change.map((t) => (
                <button key={t.slug} type="button" onClick={() => onPick(t.slug)} className="chip line-c metro-change" style={lineColors(t)}>
                  {LINES[t.slug]?.label ?? t.title}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
