import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { site } from "@/config/site";
import { getTracks } from "@/lib/content/loader";
import { ByAuthor, Logo } from "./Brand";

export function SiteFooter() {
  const tracks = getTracks();
  return (
    <footer className="relative mt-28 overflow-hidden border-t border-line bg-bg-soft">
      <div className="mx-auto grid max-w-[1200px] gap-10 px-6 pb-6 pt-16 sm:px-8 md:grid-cols-[1.5fr_1fr_1fr_1fr]">
        <div>
          <Logo withAuthor={false} />
          <p className="mt-5 max-w-sm text-[0.93rem] leading-relaxed text-muted">
            Free courses explained simply and built up to expert depth. Read, run the code, practise, and let review bring back
            what you missed. Everything runs in your browser.
          </p>
          <ByAuthor pre="Built by" className="mt-6" />
        </div>
        <FooterCol title="Learn">
          {tracks.map((t) => (
            <FooterLink key={t.slug} href={t.href}>
              {t.title}
            </FooterLink>
          ))}
        </FooterCol>
        <FooterCol title="Practise">
          <FooterLink href="/playground">Playground</FooterLink>
          <FooterLink href="/playground/typescript">TypeScript playground</FooterLink>
          <FooterLink href="/playground/python">Python playground</FooterLink>
          <FooterLink href="/review">Review cards</FooterLink>
          <FooterLink href="/progress">My progress</FooterLink>
        </FooterCol>
        <FooterCol title="Project">
          <FooterLink href="/#paths">All courses</FooterLink>
          <FooterLink href="/privacy">Privacy</FooterLink>
          <a
            href={site.author.url}
            rel="author noopener"
            className="inline-flex items-center gap-1 text-[0.93rem] text-muted transition-colors hover:text-brand"
          >
            Built by {site.author.name} <ArrowUpRight size={13} />
          </a>
        </FooterCol>
      </div>
      <div aria-hidden className="footer-word mt-10 px-4">LEARNING LAB</div>
      <div className="mx-auto flex max-w-[1200px] flex-col gap-2 border-t border-line px-6 py-6 font-mono text-[0.72rem] text-mute-2 sm:flex-row sm:justify-between sm:px-8">
        <span>
          © {new Date().getFullYear()} {site.name} · Built by{" "}
          <a href={site.author.url} rel="author noopener" className="transition-colors hover:text-brand">
            {site.author.name}
          </a>
        </span>
        <span>Runs entirely in your browser. No account needed.</span>
      </div>
    </footer>
  );
}

function FooterCol({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="mb-4 font-mono text-[0.68rem] uppercase tracking-[0.18em] text-mute-2">{title}</p>
      <div className="flex flex-col items-start gap-2.5">{children}</div>
    </div>
  );
}

function FooterLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="text-[0.93rem] text-muted transition-colors hover:text-brand">
      {children}
    </Link>
  );
}
