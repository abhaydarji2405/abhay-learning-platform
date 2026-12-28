import "server-only";
import fs from "node:fs";
import path from "node:path";
import { blocksToHtml, parseChapter, stripHtml, type ParsedChapter, type ParseOptions } from "./markdown";
import type {
  Chapter,
  ChapterSummary,
  CourseMeta,
  CourseWithChapters,
  QuestionRecord,
  SearchRecord,
  TrackMeta,
  TrackWithCourses,
} from "./types";

const CONTENT_DIR = path.join(process.cwd(), "content");

interface LoadedChapter {
  summary: ChapterSummary;
  parsed: ParsedChapter;
  /** last edit of the chapter's markdown file (for sitemap lastmod and article dates) */
  modified: Date;
}

interface Library {
  tracks: TrackWithCourses[];
  chapters: Map<string, LoadedChapter>; // key: track/course/chapter
}

let cache: Library | null = null;
let cacheSignature = "";

// Parsed chapters, reused until the file changes (keeps `next dev` fast while still live-reloading edits).
const parseCache = new Map<string, { mtimeMs: number; num: number; parsed: ParsedChapter }>();

function parseFile(file: string, slug: string, num: number, options: ParseOptions): ParsedChapter {
  const { mtimeMs } = fs.statSync(file);
  const hit = parseCache.get(file);
  if (hit && hit.mtimeMs === mtimeMs && hit.num === num) return hit.parsed;
  const parsed = parseChapter(fs.readFileSync(file, "utf8"), slug, num, options);
  parseCache.set(file, { mtimeMs, num, parsed });
  return parsed;
}

/** A cheap fingerprint of content/ (names + modification times), walked at a fixed depth so builds can trace it. */
function contentSignature(): string {
  const stamp = (file: string) => `${file}:${fs.statSync(file).mtimeMs};`;
  let sig = "";
  for (const t of fs.readdirSync(CONTENT_DIR, { withFileTypes: true })) {
    if (!t.isDirectory()) continue;
    for (const c of fs.readdirSync(path.join(CONTENT_DIR, t.name), { withFileTypes: true })) {
      if (!c.isDirectory()) {
        sig += stamp(path.join(CONTENT_DIR, t.name, c.name));
        continue;
      }
      for (const f of fs.readdirSync(path.join(CONTENT_DIR, t.name, c.name))) sig += stamp(path.join(CONTENT_DIR, t.name, c.name, f));
    }
  }
  return sig;
}

function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(file, "utf8")) as T;
}

function load(): Library {
  if (cache && process.env.NODE_ENV === "production") return cache;
  // In development, rebuild only when something under content/ changed.
  const signature = process.env.NODE_ENV === "production" ? "" : contentSignature();
  if (cache && signature === cacheSignature) return cache;
  const chapters = new Map<string, LoadedChapter>();
  const tracks: TrackWithCourses[] = [];

  const trackDirs = fs
    .readdirSync(CONTENT_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(CONTENT_DIR, d.name, "track.json")));

  for (const dir of trackDirs) {
    const trackSlug = dir.name;
    const meta = readJson<Omit<TrackMeta, "slug">>(path.join(CONTENT_DIR, trackSlug, "track.json"));
    const courseSlugs = meta.courses?.length
      ? meta.courses
      : fs
          .readdirSync(path.join(CONTENT_DIR, trackSlug), { withFileTypes: true })
          .filter((d) => d.isDirectory())
          .map((d) => d.name);

    const courseList: CourseWithChapters[] = [];
    for (const courseSlug of courseSlugs) {
      const courseDir = path.join(CONTENT_DIR, trackSlug, courseSlug);
      if (!fs.existsSync(path.join(courseDir, "course.json"))) continue;
      const cmeta = readJson<Omit<CourseMeta, "slug" | "track">>(path.join(courseDir, "course.json"));
      const files = fs
        .readdirSync(courseDir)
        .filter((f) => /^\d+.*\.md$/.test(f))
        .sort();
      const summaries: ChapterSummary[] = files.map((file, i) => {
        const slug = file.replace(/^\d+-/, "").replace(/\.md$/, "");
        const filePath = path.join(courseDir, file);
        const parsed = parseFile(filePath, slug, i + 1, { runZod: meta.typecheck });
        const summary: ChapterSummary = {
          slug,
          track: trackSlug,
          course: courseSlug,
          num: i + 1,
          title: parsed.title,
          minutes: Math.max(3, Math.round(parsed.words / 200)),
          questions: parsed.blocks.filter((b) => b.kind === "question").length,
          exercises: parsed.blocks.filter((b) => b.kind === "exercise").length,
          href: `/${trackSlug}/${courseSlug}/${slug}`,
          key: `${trackSlug}/${courseSlug}/${slug}`,
        };
        chapters.set(summary.key, { summary, parsed, modified: fs.statSync(filePath).mtime });
        return summary;
      });
      courseList.push({
        ...cmeta,
        slug: courseSlug,
        track: trackSlug,
        chapters: summaries,
        href: `/${trackSlug}/${courseSlug}`,
      });
    }
    courseList.sort((a, b) => a.order - b.order);
    tracks.push({
      ...meta,
      slug: trackSlug,
      courses: courseList.map((c) => c.slug),
      courseList,
      href: `/${trackSlug}`,
    });
  }
  tracks.sort((a, b) => a.order - b.order);
  cache = { tracks, chapters };
  cacheSignature = signature;
  return cache;
}

export function getTracks(): TrackWithCourses[] {
  return load().tracks;
}

export function getTrack(slug: string) {
  return load().tracks.find((t) => t.slug === slug) ?? null;
}

export function getCourse(track: string, course: string) {
  return getTrack(track)?.courseList.find((c) => c.slug === course) ?? null;
}

export function getChapter(track: string, course: string, chapter: string) {
  const lib = load();
  const entry = lib.chapters.get(`${track}/${course}/${chapter}`);
  if (!entry) return null;
  const c = getCourse(track, course)!;
  const idx = c.chapters.findIndex((ch) => ch.slug === chapter);
  // previous / next continue across course boundaries within the track
  const t = getTrack(track)!;
  const flat = t.courseList.flatMap((co) => co.chapters);
  const fi = flat.findIndex((ch) => ch.key === entry.summary.key);
  const full: Chapter = {
    ...entry.summary,
    blocks: entry.parsed.blocks,
    toc: entry.parsed.toc,
    goals: entry.parsed.goals,
  };
  return {
    chapter: full,
    course: c,
    track: t,
    index: idx,
    prev: fi > 0 ? flat[fi - 1] : null,
    next: fi < flat.length - 1 ? flat[fi + 1] : null,
  };
}

/** Extra chapter data used only for SEO: intro text, practice Q&A and the file date. */
export function getChapterSeo(track: string, course: string, chapter: string) {
  const entry = load().chapters.get(`${track}/${course}/${chapter}`);
  if (!entry) return null;
  const goalsHtml = entry.parsed.goals ? blocksToHtml([entry.parsed.goals]) : "";
  return {
    goals: [...goalsHtml.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => stripHtml(m[1]).trim()).filter(Boolean),
    intro: entry.parsed.sections.find((s) => s.id && s.text.trim())?.text ?? "",
    headings: entry.parsed.toc.filter((t) => !t.practice).map((t) => t.text),
    questions: entry.parsed.questions,
    modified: entry.modified,
  };
}

/** Most recent edit per chapter key, plus the newest overall. */
export function getContentDates() {
  const byKey = new Map<string, Date>();
  let newest = new Date(0);
  for (const [key, c] of load().chapters) {
    byKey.set(key, c.modified);
    if (c.modified > newest) newest = c.modified;
  }
  return { byKey, newest };
}

export function getAllChapterParams() {
  return [...load().chapters.values()].map(({ summary }) => ({
    track: summary.track,
    course: summary.course,
    chapter: summary.slug,
  }));
}

export function getAllChapters(): ChapterSummary[] {
  return getTracks().flatMap((t) => t.courseList.flatMap((c) => c.chapters));
}

export function getQuestions(): QuestionRecord[] {
  const lib = load();
  const out: QuestionRecord[] = [];
  for (const t of lib.tracks)
    for (const c of t.courseList)
      for (const ch of c.chapters) {
        const entry = lib.chapters.get(ch.key)!;
        for (const q of entry.parsed.questions)
          out.push({
            id: `${ch.key}#${q.id}`,
            track: t.slug,
            course: c.slug,
            chapter: ch.slug,
            chapterTitle: ch.title,
            courseTitle: c.title,
            href: `${ch.href}#${q.id}`,
            question: q.titleHtml,
            ...(q.promptHtml ? { prompt: q.promptHtml } : {}),
            answer: q.answerHtml,
          });
      }
  return out;
}

export function getSearchRecords(): SearchRecord[] {
  const lib = load();
  const out: SearchRecord[] = [];
  for (const t of lib.tracks)
    for (const c of t.courseList)
      for (const ch of c.chapters) {
        const entry = lib.chapters.get(ch.key)!;
        out.push({
          id: ch.key,
          title: ch.title,
          chapter: ch.title,
          course: c.title,
          track: t.title,
          href: ch.href,
          text: entry.parsed.sections[0]?.text.slice(0, 300) ?? "",
          kind: "chapter",
        });
        for (const s of entry.parsed.sections) {
          if (!s.id) continue;
          out.push({
            id: `${ch.key}#${s.id}`,
            title: s.title,
            chapter: ch.title,
            course: c.title,
            track: t.title,
            href: `${ch.href}#${s.id}`,
            text: s.text,
            kind: "section",
          });
        }
      }
  return out;
}

export function getStats() {
  const chapters = getAllChapters();
  const lib = load();
  let code = 0;
  for (const { parsed } of lib.chapters.values()) {
    const walk = (bs: typeof parsed.blocks) => {
      for (const b of bs) {
        if (b.kind === "code" && b.runtime) code++;
        if (b.kind === "box") walk(b.blocks);
        if (b.kind === "question") walk([...b.prompt, ...b.blocks]);
        if (b.kind === "exercise") walk([...b.task, ...b.solution]);
      }
    };
    walk(parsed.blocks);
  }
  return {
    tracks: getTracks().length,
    courses: getTracks().reduce((n, t) => n + t.courseList.length, 0),
    chapters: chapters.length,
    questions: chapters.reduce((n, c) => n + c.questions, 0),
    exercises: chapters.reduce((n, c) => n + c.exercises, 0),
    runnable: code,
    hours: Math.round(chapters.reduce((n, c) => n + c.minutes, 0) / 60),
  };
}
