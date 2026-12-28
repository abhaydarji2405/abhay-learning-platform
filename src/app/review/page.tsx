import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { getTracks } from "@/lib/content/loader";
import { ReviewApp } from "@/components/review/ReviewApp";

export const metadata: Metadata = pageMetadata({
  title: "Review flashcards",
  description:
    "Spaced-repetition flashcards built from every chapter's practice questions, so JavaScript, TypeScript, Python, React, API and database concepts stick.",
  path: "/review",
});

export default function ReviewPage() {
  const tracks = getTracks().map((t) => ({
    slug: t.slug,
    title: t.title,
    accent: t.accent,
    courses: t.courseList.map((c) => ({ slug: c.slug, title: c.title })),
  }));
  return <ReviewApp tracks={tracks} />;
}
