import { getCourse, getTrack, getTracks } from "@/lib/content/loader";
import { ogContentType, ogSize, renderOg } from "@/lib/og";

export const alt = "Learning Lab course";
export const size = ogSize;
export const contentType = ogContentType;
export const dynamicParams = false;

export function generateStaticParams() {
  return getTracks().flatMap((t) => t.courseList.map((c) => ({ track: t.slug, course: c.slug })));
}

export default async function Image({ params }: { params: Promise<{ track: string; course: string }> }) {
  const { track, course } = await params;
  const t = getTrack(track);
  const c = getCourse(track, course);
  return renderOg({
    title: c?.title ?? "Learning Lab",
    kicker: c ? `${c.volume} · ${c.level}` : t?.title,
    meta: c ? `${c.chapters.length} chapters · ${c.chapters.reduce((n, x) => n + x.questions, 0)} practice questions` : undefined,
  });
}
