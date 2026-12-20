import { getTrack, getTracks } from "@/lib/content/loader";
import { ogContentType, ogSize, renderOg } from "@/lib/og";

export const alt = "Learning Lab course track";
export const size = ogSize;
export const contentType = ogContentType;
export const dynamicParams = false;

export function generateStaticParams() {
  return getTracks().map((t) => ({ track: t.slug }));
}

export default async function Image({ params }: { params: Promise<{ track: string }> }) {
  const { track } = await params;
  const t = getTrack(track);
  const chapters = t?.courseList.reduce((n, c) => n + c.chapters.length, 0) ?? 0;
  return renderOg({
    title: t?.title ?? "Learning Lab",
    kicker: t ? `${t.courseList.length} courses · ${chapters} chapters` : undefined,
    meta: t?.tagline,
  });
}
