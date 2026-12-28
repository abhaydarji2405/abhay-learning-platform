import type { MetadataRoute } from "next";
import { absoluteUrl } from "@/config/site";
import { getContentDates, getTracks } from "@/lib/content/loader";

export default function sitemap(): MetadataRoute.Sitemap {
  const { byKey, newest } = getContentDates();
  const latest = (keys: string[]) =>
    keys.reduce((d, k) => {
      const m = byKey.get(k);
      return m && m > d ? m : d;
    }, new Date(0));

  const pages: MetadataRoute.Sitemap = [
    { url: absoluteUrl("/"), lastModified: newest, changeFrequency: "weekly", priority: 1 },
    { url: absoluteUrl("/playground"), lastModified: newest, changeFrequency: "monthly", priority: 0.7 },
    { url: absoluteUrl("/playground/typescript"), lastModified: newest, changeFrequency: "monthly", priority: 0.7 },
    { url: absoluteUrl("/playground/python"), lastModified: newest, changeFrequency: "monthly", priority: 0.7 },
    { url: absoluteUrl("/review"), lastModified: newest, changeFrequency: "weekly", priority: 0.6 },
    { url: absoluteUrl("/privacy"), changeFrequency: "yearly", priority: 0.2 },
  ];

  const content = getTracks().flatMap((t) => {
    const trackKeys = t.courseList.flatMap((c) => c.chapters.map((ch) => ch.key));
    return [
      { url: absoluteUrl(t.href), lastModified: latest(trackKeys), changeFrequency: "weekly" as const, priority: 0.9 },
      ...t.courseList.flatMap((c) => [
        {
          url: absoluteUrl(c.href),
          lastModified: latest(c.chapters.map((ch) => ch.key)),
          changeFrequency: "weekly" as const,
          priority: 0.8,
        },
        ...c.chapters.map((ch) => ({
          url: absoluteUrl(ch.href),
          lastModified: byKey.get(ch.key),
          changeFrequency: "monthly" as const,
          priority: 0.7,
        })),
      ]),
    ];
  });

  return [...pages, ...content];
}
