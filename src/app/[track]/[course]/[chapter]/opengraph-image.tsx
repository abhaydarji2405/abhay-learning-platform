import { getAllChapterParams, getChapter } from "@/lib/content/loader";
import { ogContentType, ogSize, renderOg } from "@/lib/og";

export const alt = "Learning Lab chapter";
export const size = ogSize;
export const contentType = ogContentType;
export const dynamicParams = false;

export function generateStaticParams() {
  return getAllChapterParams();
}

export default async function Image({
  params,
}: {
  params: Promise<{ track: string; course: string; chapter: string }>;
}) {
  const { track, course, chapter } = await params;
  const data = getChapter(track, course, chapter);
  if (!data) return renderOg({ title: "Learning Lab" });
  const { chapter: ch, course: co } = data;
  return renderOg({
    title: ch.title,
    kicker: `${co.title}`,
    meta: `chapter ${ch.num} · ${ch.minutes} min read${ch.questions ? ` · ${ch.questions} questions` : ""}`,
  });
}
