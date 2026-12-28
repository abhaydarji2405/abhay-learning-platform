/**
 * Event tracking through Google Tag Manager's dataLayer.
 *
 * Every event is pushed as `{ event: "<name>", ...params }`. GTM forwards it to GA4 with the
 * tags in docs/gtm-container.json (import that file into the container once).
 *
 * Rules that keep the data clean:
 * - Only the parameter names in PARAM_KEYS are allowed, so GTM needs exactly one Data Layer
 *   Variable per name and GA4 one custom dimension/metric per name.
 * - Every push sets all other parameters to undefined. GTM merges pushes into one data model,
 *   so without this a value such as `grade` from one event would leak into the next event.
 * - Page context (page_type, content_track, content_course, content_chapter) is read from the
 *   URL and added to every event, so any event can be broken down by course or chapter.
 * - Never send code, progress backups or anything a learner typed except search terms.
 */

export const PARAM_KEYS = [
  // added to every event from the URL
  "page_type",
  "content_track",
  "content_course",
  "content_chapter",
  // event specific
  "content_title",
  "method",
  "surface",
  "runtime",
  "mode",
  "content_name",
  "grade",
  "percent",
  "success",
  "edited",
  "search_term",
  "result_count",
  "position",
  "link_url",
  "link_text",
  "completed_count",
  "total_count",
  "theme",
  "scope",
  "session_size",
  "metric_name",
  "metric_value",
  "metric_rating",
] as const;

export type ParamKey = (typeof PARAM_KEYS)[number];
export type EventParams = Partial<Record<Exclude<ParamKey, "page_type" | "content_track" | "content_course" | "content_chapter">, string | number | boolean>>;

/** Every event the site sends. Keep docs/analytics.md and docs/gtm-container.json in step. */
export const EVENTS = [
  // lessons
  "chapter_view",
  "chapter_read_progress",
  "chapter_complete",
  "chapter_uncomplete",
  "course_complete",
  "question_reveal",
  "question_self_grade",
  "exercise_try",
  "exercise_solution_reveal",
  // code blocks and playground
  "code_run",
  "code_check_types",
  "code_copy",
  "code_edit",
  "code_open_playground",
  "playground_mode_change",
  "playground_template_load",
  "playground_share",
  "playground_reset",
  // review
  "review_session_start",
  "review_card_grade",
  "review_session_complete",
  "review_session_end",
  // progress
  "progress_export",
  "progress_import",
  "progress_reset",
  // site
  "search_open",
  "search",
  "search_select",
  "theme_change",
  "cta_click",
  "page_not_found",
  "web_vitals",
] as const;

export type EventName = (typeof EVENTS)[number];

/** Routes that are not /[track]/[course]/[chapter] content. */
const STATIC_PAGES = new Set(["playground", "progress", "review", "privacy"]);

export function pageContext(pathname: string) {
  const parts = pathname.split("/").filter(Boolean);
  if (!parts.length) return { page_type: "home" };
  if (STATIC_PAGES.has(parts[0])) return { page_type: parts[0] };
  const [track, course, chapter] = parts;
  return {
    page_type: chapter ? "chapter" : course ? "course" : "track",
    content_track: track,
    content_course: course,
    content_chapter: chapter,
  };
}

type DataLayerWindow = Window & { dataLayer?: Record<string, unknown>[] };

export function track(event: EventName, params: EventParams = {}) {
  if (typeof window === "undefined") return;
  const payload: Record<string, unknown> = { event };
  for (const key of PARAM_KEYS) payload[key] = undefined;
  Object.assign(payload, pageContext(window.location.pathname), params);
  const w = window as DataLayerWindow;
  (w.dataLayer ||= []).push(payload);
  if (process.env.NODE_ENV !== "production") {
    const shown = Object.fromEntries(Object.entries(payload).filter(([, v]) => v !== undefined));
    console.debug("[analytics]", shown);
  }
}
