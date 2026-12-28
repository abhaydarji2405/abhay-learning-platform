import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronRight, Clock, CircleHelp, Keyboard } from "lucide-react";
import { getAllChapterParams, getChapter, getChapterSeo } from "@/lib/content/loader";
import { JsonLd } from "@/components/seo/JsonLd";
import { breadcrumbLd, freeOffer, isoDuration, pageMetadata, personLd, plain, providerLd } from "@/lib/seo";
import { absoluteUrl } from "@/config/site";
import { Blocks, Callout } from "@/components/lesson/Blocks";
import {
  LessonFooter,
  LessonSidebar,
  TableOfContents,
  VisitTracker,
} from "@/components/lesson/LessonChrome";
import { PageTransition } from "@/components/ui/PageTransition";

export const dynamicParams = false;

export function generateStaticParams() {
  return getAllChapterParams();
}

export async function generateMetadata(props: PageProps<"/[track]/[course]/[chapter]">): Promise<Metadata> {
  const { track, course, chapter } = await props.params;
  const data = getChapter(track, course, chapter);
  if (!data) return {};
  const seo = getChapterSeo(track, course, chapter);
  return pageMetadata({
    title: `${data.chapter.title} · ${data.course.title}`,
    description: chapterDescription(data.chapter.title, data.course.title, data.chapter.num, seo?.goals ?? []),
    path: data.chapter.href,
    type: "article",
    keywords: data.course.keywords && [data.chapter.title, ...data.course.keywords],
    imageAlt: `${data.chapter.title}, chapter ${data.chapter.num} of ${data.course.title} on Learning Lab`,
  });
}

/** "Learn to explain X; describe Y. Free lesson with runnable code…", kept near 160 characters. */
function chapterDescription(title: string, course: string, num: number, goals: string[]) {
  const tail = " Free lesson with runnable code and practice questions.";
  const budget = 165 - tail.length;
  let lead = "";
  for (const g of goals.map((x) => plain(x).replace(/[.;:]$/, ""))) {
    const next = lead ? `${lead}; ${g.charAt(0).toLowerCase()}${g.slice(1)}` : `Learn to ${g.charAt(0).toLowerCase()}${g.slice(1)}`;
    if (next.length > budget) break;
    lead = next;
  }
  return lead ? `${lead}.${tail}` : `${course}, chapter ${num}: ${title}.${tail}`;
}

export default async function ChapterPage(props: PageProps<"/[track]/[course]/[chapter]">) {
  const { track, course, chapter } = await props.params;
  const data = getChapter(track, course, chapter);
  if (!data) notFound();
  const { chapter: ch, course: co, track: tr, prev, next } = data;

  const blockContext = { chapterKey: ch.key, chapterTitle: ch.title, typecheck: tr.typecheck };

  const sidebarCourses = tr.courseList.map((c) => ({
    slug: c.slug,
    title: c.title,
    href: c.href,
    volume: c.volume,
    chapters: c.chapters.map((x) => ({ key: x.key, title: x.title, href: x.href, num: x.num })),
  }));

  const seo = getChapterSeo(track, course, chapter)!;
  const url = absoluteUrl(ch.href);
  const ld: Record<string, unknown>[] = [
    breadcrumbLd([
      { name: tr.title, path: tr.href },
      { name: co.title, path: co.href },
      { name: ch.title, path: ch.href },
    ]),
    {
      "@context": "https://schema.org",
      "@type": ["TechArticle", "LearningResource"],
      "@id": `${url}#article`,
      headline: ch.title,
      name: ch.title,
      description: chapterDescription(ch.title, co.title, ch.num, seo.goals),
      url,
      mainEntityOfPage: url,
      inLanguage: "en",
      image: absoluteUrl(`${ch.href}/opengraph-image`),
      dateModified: seo.modified.toISOString(),
      author: personLd,
      publisher: providerLd,
      isAccessibleForFree: true,
      learningResourceType: "Lesson",
      educationalLevel: co.level,
      timeRequired: isoDuration(ch.minutes),
      keywords: [tr.title, co.title, ...seo.headings.slice(0, 8)].join(", "),
      about: seo.headings.slice(0, 8).map((h) => ({ "@type": "Thing", name: h })),
      isPartOf: {
        "@type": "Course",
        "@id": `${absoluteUrl(co.href)}#course`,
        name: co.title,
        description: co.subtitle,
        url: absoluteUrl(co.href),
        provider: providerLd,
        offers: freeOffer,
      },
      position: ch.num,
    },
  ];
  if (seo.questions.length)
    ld.push({
      "@context": "https://schema.org",
      "@type": "Quiz",
      name: `${ch.title}: practice questions`,
      about: ch.title,
      educationalLevel: co.level,
      hasPart: seo.questions.slice(0, 20).map((q) => ({
        "@type": "Question",
        name: plain(q.titleHtml, 300),
        url: `${url}#${q.id}`,
        acceptedAnswer: { "@type": "Answer", text: plain(q.answerHtml, 900) },
      })),
    });

  return (
    <div
      style={{ ["--accent" as string]: co.accent, ["--accent-ink" as string]: co.accentInk }}
      className="mx-auto flex max-w-[1440px] gap-8 px-4 pt-6 sm:px-6 xl:gap-12"
    >
      <VisitTracker chapterKey={ch.key} href={ch.href} title={ch.title} course={co.title} track={tr.title} />
      <LessonSidebar
        trackTitle={tr.title}
        trackHref={tr.href}
        courses={sidebarCourses}
        currentKey={ch.key}
        currentCourse={co.slug}
      />

      <div className="min-w-0 flex-1">
        <JsonLd data={ld} />
        <PageTransition>
          <article id="lesson-article" className="lesson mx-auto max-w-3xl pb-10">
            <nav aria-label="Breadcrumb" className="mb-6 flex flex-wrap items-center gap-1 text-sm text-muted">
              <Link href={tr.href} className="hover:text-fg">
                {tr.title}
              </Link>
              <ChevronRight size={14} />
              <Link href={co.href} className="hover:text-fg">
                {co.title}
              </Link>
            </nav>

            <header className="mb-8 animate-fade-up">
              <p className="mb-4 inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1 font-mono text-[0.7rem] uppercase tracking-[0.14em] text-accent-ink dark:text-accent">
                <span className="size-1.5 rounded-full bg-accent" /> Chapter {ch.num} of {co.chapters.length}
              </p>
              <h1 className="text-balance text-4xl font-semibold leading-[1.08] tracking-[-0.04em] text-fg sm:text-[3.2rem]">{ch.title}</h1>
              <div className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted">
                <span className="flex items-center gap-1.5">
                  <Clock size={15} /> {ch.minutes} min read
                </span>
                <span className="flex items-center gap-1.5">
                  <CircleHelp size={15} /> {ch.questions} questions
                </span>
                <span className="flex items-center gap-1.5">
                  <Keyboard size={15} /> {ch.exercises} coding challenges
                </span>
              </div>
            </header>

            {ch.goals && ch.goals.kind === "box" && (
              <Callout type="goals" titleHtml="">
                <Blocks blocks={ch.goals.blocks} ctx={blockContext} />
              </Callout>
            )}

            <Blocks blocks={ch.blocks} ctx={blockContext} />

            <LessonFooter
              chapterKey={ch.key}
              prev={prev ? { href: prev.href, title: prev.title } : null}
              next={next ? { href: next.href, title: next.title } : null}
              courseProgress={{ keys: co.chapters.map((c) => c.key), title: co.title }}
            />
          </article>
        </PageTransition>
      </div>

      <TableOfContents items={ch.toc} />
    </div>
  );
}
