import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, ChevronRight, CircleHelp, Clock, Dumbbell } from "lucide-react";
import { getCourse, getTrack, getTracks } from "@/lib/content/loader";
import { courseLite } from "@/lib/content/lite";
import { ChapterList } from "@/components/home/ProgressCards";
import { PageTransition } from "@/components/ui/PageTransition";
import { JsonLd } from "@/components/seo/JsonLd";
import { breadcrumbLd, freeOffer, isoDuration, pageMetadata, personLd, providerLd } from "@/lib/seo";
import { absoluteUrl } from "@/config/site";

export const dynamicParams = false;

export function generateStaticParams() {
  return getTracks().flatMap((t) => t.courseList.map((c) => ({ track: t.slug, course: c.slug })));
}

export async function generateMetadata(props: PageProps<"/[track]/[course]">): Promise<Metadata> {
  const { track, course } = await props.params;
  const c = getCourse(track, course);
  const t = getTrack(track);
  if (!c || !t) return {};
  return pageMetadata({
    title: `${c.title} (${c.volume})`,
    description: `${c.subtitle} ${c.chapters.length} free chapters with runnable code and practice questions.`,
    path: c.href,
    keywords: c.keywords,
    imageAlt: `${c.title}: free course on Learning Lab (${c.level})`,
  });
}

export default async function CoursePage(props: PageProps<"/[track]/[course]">) {
  const { track, course } = await props.params;
  const c = getCourse(track, course);
  const t = getTrack(track);
  if (!c || !t) notFound();
  const lite = courseLite(c);
  const minutes = c.chapters.reduce((n, x) => n + x.minutes, 0);
  const questions = c.chapters.reduce((n, x) => n + x.questions, 0);
  const exercises = c.chapters.reduce((n, x) => n + x.exercises, 0);
  const idx = t.courseList.findIndex((x) => x.slug === c.slug);
  const nextCourse = t.courseList[idx + 1];

  const ld = [
    breadcrumbLd([
      { name: t.title, path: t.href },
      { name: c.title, path: c.href },
    ]),
    {
      "@context": "https://schema.org",
      "@type": "Course",
      "@id": `${absoluteUrl(c.href)}#course`,
      name: c.title,
      description: c.subtitle,
      url: absoluteUrl(c.href),
      inLanguage: "en",
      educationalLevel: c.level,
      ...(c.keywords ? { keywords: c.keywords.join(", ") } : {}),
      teaches: c.chapters.map((x) => x.title),
      isAccessibleForFree: true,
      provider: providerLd,
      author: personLd,
      offers: freeOffer,
      timeRequired: isoDuration(minutes),
      hasCourseInstance: {
        "@type": "CourseInstance",
        courseMode: "Online",
        courseWorkload: isoDuration(minutes),
        instructor: personLd,
      },
      hasPart: c.chapters.map((x) => ({
        "@type": "LearningResource",
        name: x.title,
        url: absoluteUrl(x.href),
        position: x.num,
      })),
    },
  ];

  return (
    <PageTransition>
      <JsonLd data={ld} />
      <div
        className="mx-auto max-w-[880px] px-6 pb-10 pt-10"
        style={{ ["--accent" as string]: c.accent, ["--accent-ink" as string]: c.accentInk }}
      >
        <nav className="flex flex-wrap items-center gap-1.5 text-sm text-muted">
          <Link href="/" className="hover:text-fg">Home</Link>
          <ChevronRight size={14} />
          <Link href={t.href} className="hover:text-fg">{t.title}</Link>
          <ChevronRight size={14} />
          <span className="text-fg-soft">{c.title}</span>
        </nav>

        <header className="mt-8">
          <p className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1 text-xs font-semibold text-accent-ink dark:text-accent">
            <span className="size-2 rounded-full" style={{ background: c.accent }} />
            {c.volume} · {c.level}
          </p>
          <h1 className="mt-4 text-4xl font-extrabold tracking-tight text-fg sm:text-5xl">{c.title}</h1>
          <p className="mt-3 max-w-2xl text-lg text-muted">{c.subtitle}</p>
          <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-muted">
            <span className="flex items-center gap-1.5"><Clock size={15} /> ~{Math.round(minutes / 60)} hours</span>
            <span className="flex items-center gap-1.5"><CircleHelp size={15} /> {questions} questions</span>
            <span className="flex items-center gap-1.5"><Dumbbell size={15} /> {exercises} challenges</span>
          </div>
        </header>

        <div className="mt-10">
          <ChapterList chapters={lite.chapters} />
        </div>

        {nextCourse && (
          <Link
            href={nextCourse.href}
            transitionTypes={["nav-forward"]}
            data-track="next_course"
            className="card lift group mt-10 flex items-center gap-4 p-6"
          >
            <span className="min-w-0 flex-1">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted">Next course</span>
              <span className="mt-1 block text-lg font-bold text-fg">{nextCourse.title}</span>
              <span className="block text-sm text-muted">{nextCourse.subtitle}</span>
            </span>
            <ArrowRight className="text-muted transition-transform group-hover:translate-x-1 group-hover:text-fg" />
          </Link>
        )}
      </div>
    </PageTransition>
  );
}
