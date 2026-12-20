import Link from "next/link";
import { site } from "@/config/site";

/**
 * Learning Lab mark: the bracket frame shared by Abhay Darji's tools (see JSONWorks),
 * with a lab flask inside. Drawn in currentColor so it can sit in lime or in text colour.
 */
export function LabMark({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden className={className}>
      <path
        d="M12 5.5 7.5 8v16L12 26.5M20 5.5 24.5 8v16L20 26.5"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M14.4 10h3.2v4.2l3.6 6c.65 1.1-.15 2.5-1.4 2.5h-7.6c-1.25 0-2.05-1.4-1.4-2.5l3.6-6z"
        fill="currentColor"
        opacity=".9"
      />
      <path d="M13.6 10h4.8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

/** The "AD" monogram from abhaydarji.com. */
export function AuthorMark({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="4 7 32 26" fill="none" aria-hidden className={className}>
      <path
        d="M5.5 31 12.4 9 19.3 31M7.2 25.5h10.4M23.6 9v22a11 11 0 0 0 0-22"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** "AD  BY / Abhay Darji" link back to the main site, as on JSONWorks. */
export function ByAuthor({ pre = "by", className = "" }: { pre?: string; className?: string }) {
  return (
    <a
      href={site.author.url}
      rel="author noopener"
      aria-label={`Built by ${site.author.name}, visit ${site.author.url.replace(/^https?:\/\//, "")}`}
      className={`group/by inline-flex items-center gap-2 text-muted transition-colors hover:text-fg ${className}`}
    >
      <AuthorMark className="w-[22px] flex-none transition-colors group-hover/by:text-brand" />
      <span className="flex flex-col leading-none">
        <span className="font-mono text-[0.55rem] uppercase tracking-[0.18em] text-mute-2">{pre}</span>
        <span className="mt-[3px] whitespace-nowrap font-display text-[0.86rem] font-semibold tracking-[-0.02em]">
          {site.author.name}
        </span>
      </span>
    </a>
  );
}

export function Logo({ withAuthor = true }: { withAuthor?: boolean }) {
  return (
    <span className="inline-flex items-center gap-3.5">
      <Link href="/" className="group inline-flex items-center gap-2.5 text-fg" aria-label={`${site.name}, home`}>
        <LabMark className="w-[28px] flex-none text-brand transition-transform duration-500 group-hover:-rotate-6" />
        <span className="whitespace-nowrap font-display text-[1.06rem] font-bold tracking-[-0.03em]">{site.name}</span>
      </Link>
      {withAuthor && (
        <span className="hidden items-center gap-3.5 sm:flex">
          <span aria-hidden className="h-6 w-px bg-line-strong" />
          <ByAuthor />
        </span>
      )}
    </span>
  );
}
