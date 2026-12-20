import type { Metadata } from "next";
import Link from "next/link";
import { pageMetadata } from "@/lib/seo";
import { site } from "@/config/site";
import { PageTransition } from "@/components/ui/PageTransition";

export const metadata: Metadata = pageMetadata({
  title: "Privacy",
  description: `${site.name} has no accounts and no server-side storage. Your progress stays in your own browser.`,
  path: "/privacy",
});

const sections: { title: string; body: React.ReactNode }[] = [
  {
    title: "No account, no server storage",
    body: (
      <>
        There is nothing to sign up for. Your completed chapters, review cards, streak and playground code are saved in your own
        browser&apos;s <code>localStorage</code>. They never leave your device unless you export a backup from{" "}
        <Link href="/progress">My progress</Link>. Clearing your browser data removes them.
      </>
    ),
  },
  {
    title: "Code you run",
    body: (
      <>
        Code in lessons and the <Link href="/playground">playground</Link> runs inside your browser, in a sandboxed worker or
        iframe. It is not sent to any server. When a React or library example imports a package, the browser downloads it from
        the public <a href="https://esm.sh" rel="noopener">esm.sh</a> CDN, which sees an ordinary request for that file. SQL
        examples run on PostgreSQL compiled to WebAssembly and served by this site, so your queries and their data stay in your
        browser too.
      </>
    ),
  },
  {
    title: "Analytics",
    body: (
      <>
        The site uses Google Tag Manager and Google Analytics 4 to see which courses are useful and where people get stuck. It
        records page views and actions such as opening a chapter, running an example, revealing an answer, finishing a chapter,
        or what you type into site search. It never receives your code, your answers or your progress backup. Google Analytics
        sets cookies to tell visits apart. You can block it with any content blocker and the site keeps working.
      </>
    ),
  },
  {
    title: "Hosting",
    body: (
      <>
        The site is a set of static pages served by Vercel, which keeps standard server logs (such as IP address and user agent)
        for security and reliability.
      </>
    ),
  },
  {
    title: "Questions",
    body: (
      <>
        {site.name} is built and maintained by{" "}
        <a href={site.author.url} rel="author noopener">
          {site.author.name}
        </a>
        . Get in touch through that site.
      </>
    ),
  },
];

export default function PrivacyPage() {
  return (
    <PageTransition>
      <div className="mx-auto max-w-[760px] px-6 pb-10 pt-14 sm:px-8">
        <span className="eyebrow">Privacy</span>
        <h1 className="mt-5 text-[clamp(2.2rem,5vw,3.4rem)] font-semibold leading-[1.05] text-fg">Your learning stays with you.</h1>
        <p className="lede mt-5">
          The short version: no account, anonymous usage analytics, and your progress lives only in your browser.
        </p>
        <div className="mt-12 flex flex-col">
          {sections.map((s, i) => (
            <section key={s.title} className="grid gap-3 border-t border-line py-8 sm:grid-cols-[56px_1fr]">
              <span className="font-mono text-[0.75rem] text-brand">{String(i + 1).padStart(2, "0")}</span>
              <div>
                <h2 className="text-[1.3rem] font-semibold text-fg">{s.title}</h2>
                <p className="mt-3 leading-relaxed text-muted [&_a]:text-fg [&_a]:underline [&_a]:decoration-brand-line [&_a]:underline-offset-4 hover:[&_a]:text-brand [&_code]:font-mono [&_code]:text-[0.9em] [&_code]:text-fg">
                  {s.body}
                </p>
              </div>
            </section>
          ))}
        </div>
        <p className="mt-4 font-mono text-[0.72rem] text-mute-2">Last updated 20 December 2026</p>
      </div>
    </PageTransition>
  );
}
