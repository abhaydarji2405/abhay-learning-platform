import "server-only";
import type { CourseWithChapters, TrackWithCourses } from "./types";
import type { CourseLite, TrackLite } from "@/components/home/ProgressCards";

export function courseLite(c: CourseWithChapters): CourseLite {
  return {
    slug: c.slug,
    title: c.title,
    subtitle: c.subtitle,
    level: c.level,
    volume: c.volume,
    href: c.href,
    accent: c.accent,
    accentInk: c.accentInk,
    glyph: c.glyph,
    chapters: c.chapters.map((x) => ({
      key: x.key,
      href: x.href,
      title: x.title,
      num: x.num,
      minutes: x.minutes,
      questions: x.questions,
      exercises: x.exercises,
    })),
  };
}

export function trackLite(t: TrackWithCourses): TrackLite {
  return {
    slug: t.slug,
    title: t.title,
    tagline: t.tagline,
    description: t.description,
    href: t.href,
    accent: t.accent,
    accentInk: t.accentInk,
    glyph: t.glyph,
    courses: t.courseList.map(courseLite),
  };
}
