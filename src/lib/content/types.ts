export type RuntimeKind = "js" | "react" | "web" | "sql" | "python";

export type BoxType =
  | "goals"
  | "eli10"
  | "concept"
  | "tip"
  | "warning"
  | "note"
  | "question"
  | "exercise"
  | "remember";

export type Block =
  | { kind: "html"; html: string }
  | { kind: "heading"; level: 2 | 3; id: string; html: string; num?: string; practice?: boolean }
  | { kind: "code"; id: string; lang: string; code: string; html: string; runtime: RuntimeKind | null; checkable: boolean }
  | { kind: "mermaid"; id: string; code: string }
  | { kind: "box"; type: Exclude<BoxType, "question" | "exercise">; titleHtml: string; blocks: Block[] }
  | { kind: "question"; id: string; num: number; titleHtml: string; titleText: string; prompt: Block[]; blocks: Block[] }
  | {
      kind: "exercise";
      id: string;
      num: number;
      titleHtml: string;
      titleText: string;
      task: Block[];
      solution: Block[];
      taskText: string;
    };

export interface TocItem {
  id: string;
  text: string;
  num: string;
  practice?: boolean;
}

export interface TrackMeta {
  slug: string;
  title: string;
  tagline: string;
  description: string;
  accent: string;
  accentInk: string;
  glyph: string;
  order: number;
  runtime: RuntimeKind;
  /** code blocks get a "Check types" button (the TypeScript track) */
  typecheck?: boolean;
  /** extra search keywords for the <meta> tags and structured data */
  keywords?: string[];
  courses: string[];
}

export interface CourseMeta {
  slug: string;
  track: string;
  title: string;
  subtitle: string;
  level: string;
  accent: string;
  accentInk: string;
  glyph: string;
  order: number;
  volume: string;
  keywords?: string[];
}

export interface ChapterSummary {
  slug: string;
  track: string;
  course: string;
  num: number;
  title: string;
  minutes: number;
  questions: number;
  exercises: number;
  href: string;
  key: string;
}

export interface Chapter extends ChapterSummary {
  blocks: Block[];
  toc: TocItem[];
  goals: Block | null;
}

export interface CourseWithChapters extends CourseMeta {
  chapters: ChapterSummary[];
  href: string;
}

export interface TrackWithCourses extends TrackMeta {
  courses: string[];
  courseList: CourseWithChapters[];
  href: string;
}

export interface QuestionRecord {
  id: string;
  track: string;
  course: string;
  chapter: string;
  chapterTitle: string;
  courseTitle: string;
  href: string;
  question: string;
  /** Code or context shown with the question (before **Answer**). */
  prompt?: string;
  answer: string;
}

export interface SearchRecord {
  id: string;
  title: string;
  chapter: string;
  course: string;
  track: string;
  href: string;
  text: string;
  kind: "chapter" | "section";
}
