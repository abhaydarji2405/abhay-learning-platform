import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronRight, CircleHelp, Clock, CodeXml, Layers } from "lucide-react";
import { getTrack, getTracks } from "@/lib/content/loader";
import { courseLite } from "@/lib/content/lite";
import { CourseCard } from "@/components/home/ProgressCards";
import { PageTransition } from "@/components/ui/PageTransition";
import { TrackGlyph } from "@/components/ui/TrackGlyph";
import { JsonLd } from "@/components/seo/JsonLd";
import { breadcrumbLd, pageMetadata, providerLd } from "@/lib/seo";
import { absoluteUrl } from "@/config/site";

export const dynamicParams = false;

export function generateStaticParams() {
  return getTracks().map((t) => ({ track: t.slug }));
}

export async function generateMetadata(props: PageProps<"/[track]">): Promise<Metadata> {
  const { track } = await props.params;
  const t = getTrack(track);
  if (!t) return {};
  return pageMetadata({
    title: `${t.title} courses: ${t.tagline.replace(/\.$/, "")}`,
    description: t.description,
    path: t.href,
    keywords: t.keywords,
    imageAlt: `${t.title} courses on Learning Lab: ${t.courseList.length} free courses`,
  });
}

export default async function TrackPage(props: PageProps<"/[track]">) {
  const { track } = await props.params;
  const t = getTrack(track);
  if (!t) notFound();
  const chapters = t.courseList.flatMap((c) => c.chapters);
  const hours = Math.round(chapters.reduce((n, c) => n + c.minutes, 0) / 60);
  const questions = chapters.reduce((n, c) => n + c.questions, 0);

  const ld = [
    breadcrumbLd([{ name: t.title, path: t.href }]),
    {
      "@context": "https://schema.org",
      "@type": "ItemList",
      name: `${t.title} courses`,
      description: t.description,
      itemListElement: t.courseList.map((c, i) => ({
        "@type": "ListItem",
        position: i + 1,
        item: {
          "@type": "Course",
          name: c.title,
          description: c.subtitle,
          url: absoluteUrl(c.href),
          ...(c.keywords ? { keywords: c.keywords.join(", ") } : {}),
          provider: providerLd,
        },
      })),
    },
  ];

  return (
    <PageTransition>
      <JsonLd data={ld} />
      <div
        className="mx-auto max-w-[980px] px-6 pb-10 pt-10"
        style={{ ["--accent" as string]: t.accent, ["--accent-ink" as string]: t.accentInk }}
      >
        <nav className="flex items-center gap-1.5 text-sm text-muted">
          <Link href="/" className="hover:text-fg">Home</Link>
          <ChevronRight size={14} />
          <span className="text-fg-soft">{t.title}</span>
        </nav>

        <header className="relative mt-6 overflow-hidden rounded-[26px] border border-line bg-surface p-8 sm:p-10">
          <div
            aria-hidden
            className="pointer-events-none absolute -right-16 -top-24 size-80 rounded-full opacity-30 blur-3xl"
            style={{ background: t.accent }}
          />
          <div className="relative flex flex-wrap items-center gap-6">
            <span
              className="grid size-20 place-items-center rounded-3xl text-3xl font-black shadow-lg animate-pop"
              style={{ background: t.accent, color: "#0b0d12" }}
            >
              <TrackGlyph glyph={t.glyph} size={40} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-mono text-[0.72rem] uppercase tracking-[0.18em] text-accent-ink dark:text-accent">Learning track</p>
              <h1 className="mt-1 text-4xl font-extrabold tracking-tight text-fg sm:text-5xl">{t.title}</h1>
              <p className="mt-2 text-lg text-muted">{t.tagline}</p>
            </div>
          </div>
          <p className="relative mt-6 max-w-2xl leading-relaxed text-fg-soft">{t.description}</p>
          <div className="relative mt-6 flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted">
            <span className="flex items-center gap-1.5"><Layers size={15} /> {t.courseList.length} courses</span>
            <span className="flex items-center gap-1.5"><CodeXml size={15} /> {chapters.length} chapters</span>
            <span className="flex items-center gap-1.5"><Clock size={15} /> ~{hours} hours</span>
            <span className="flex items-center gap-1.5"><CircleHelp size={15} /> {questions} questions</span>
          </div>
        </header>

        <h2 className="mb-6 mt-14 text-2xl font-bold tracking-tight text-fg">Your path, step by step</h2>
        <ol className="relative space-y-6 before:absolute before:bottom-6 before:left-5 before:top-6 before:w-px before:bg-gradient-to-b before:from-[var(--accent)] before:to-transparent">
          {t.courseList.map((c, i) => (
            <CourseCard key={c.slug} course={courseLite(c)} index={i} />
          ))}
        </ol>
      </div>
    </PageTransition>
  );
}
