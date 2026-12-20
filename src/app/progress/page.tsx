import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { getTracks } from "@/lib/content/loader";
import { trackLite } from "@/lib/content/lite";
import { ProgressDashboard } from "@/components/progress/ProgressDashboard";

export const metadata: Metadata = pageMetadata({
  title: "My progress",
  description: "Chapters completed, review streak and mastered cards, with backup and restore. Saved in your browser.",
  path: "/progress",
  // personal, browser-only data: nothing useful for search results
  noindex: true,
});

export default function ProgressPage() {
  return <ProgressDashboard tracks={getTracks().map(trackLite)} />;
}
