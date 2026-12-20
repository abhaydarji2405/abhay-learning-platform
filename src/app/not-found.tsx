import Link from "next/link";
import type { Metadata } from "next";
import { Compass } from "lucide-react";
import { TrackOnMount } from "@/components/seo/AnalyticsEvents";

export const metadata: Metadata = { title: "Page not found", robots: { index: false, follow: true } };

export default function NotFound() {
  return (
    <div className="mx-auto flex max-w-lg flex-col items-center px-6 py-28 text-center">
      <TrackOnMount event="page_not_found" />
      <span className="grid size-16 place-items-center rounded-2xl bg-surface-2 text-brand animate-pop">
        <Compass size={30} />
      </span>
      <p className="mt-6 font-mono text-sm text-muted">404</p>
      <h1 className="mt-2 text-3xl font-bold text-fg">This page took a wrong turn</h1>
      <p className="mt-3 text-muted">The link may be old, or the chapter moved. Search with ⌘K or start from home.</p>
      <div className="mt-8 flex gap-3">
        <Link href="/" data-track="404_home" className="btn btn-primary">Go home</Link>
        <Link href="/playground" data-track="404_playground" className="btn btn-ghost">Open playground</Link>
      </div>
    </div>
  );
}
