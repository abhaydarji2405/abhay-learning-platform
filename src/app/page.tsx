import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Brain, CodeXml } from "lucide-react";
import { getStats, getTracks } from "@/lib/content/loader";
import { trackLite } from "@/lib/content/lite";
import { ContinueCard, TrackCard } from "@/components/home/ProgressCards";
import { CountUp, HeroDemo } from "@/components/home/HeroDemo";
import { Mesh } from "@/components/home/Mesh";
import { TypedRole } from "@/components/home/TypedRole";
import { PageTransition } from "@/components/ui/PageTransition";
import { site } from "@/config/site";

export const metadata: Metadata = {
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    siteName: site.name,
    locale: site.locale,
    url: "/",
    title: site.homeTitle,
    description: site.description,
  },
};

const STEPS = [
  {
    title: "Understand",
    text: "Every idea starts with a plain-words explanation and an everyday picture, then goes deep into how it really works underneath.",
  },
  {
    title: "Run",
    text: "Most examples run right inside the lesson. Edit it, break it, fix it. React examples render a live preview, TypeScript is checked by the real compiler, and Python and PostgreSQL run right in your browser. What needs a server of your own, like Node.js or AWS, shows its real output.",
  },
  {
    title: "Practise",
    text: "Each chapter closes with questions whose answers stay hidden until you try, and coding challenges with full solutions.",
  },
  {
    title: "Remember",
    text: "Missed questions become flashcards that come back in minutes, then days, then weeks, right before you would forget them.",
  },
];

const TOPICS = [
  "Closures",
  "The event loop",
  "Promises & async/await",
  "Prototypes",
  "this, call, apply, bind",
  "Every React hook",
  "Server Components",
  "Suspense",
  "Redux Toolkit",
  "RTK Query",
  "React Router",
  "Performance",
  "Testing",
  "Design systems",
  "Micro-frontends",
  "Module Federation",
  "Type narrowing",
  "Generics",
  "Conditional types",
  "Typed React props & hooks",
  "JavaScript to TypeScript",
  "tsconfig",
  "SQL joins",
  "Window functions",
  "Data modeling",
  "PostgreSQL indexes",
  "EXPLAIN",
  "Transactions & MVCC",
  "Zero-downtime migrations",
  "MongoDB",
  "Redis",
  "Sharding",
  "Python classes",
  "Decorators",
  "Generators",
  "asyncio",
  "FastAPI",
  "Pydantic",
  "SQLAlchemy",
  "REST API design",
  "HTTP status codes",
  "Pagination",
  "Netflix's database",
  "Node.js streams",
  "Express & Fastify",
  "JWT & OAuth",
  "Docker",
  "Nginx",
  "EC2 instances",
  "Security groups",
  "Load balancers",
  "Auto Scaling",
];

export default function Home() {
  const stats = getStats();
  const tracks = getTracks().map(trackLite);
  const firstCourse = tracks[0]?.courses[0]?.href ?? "/";

  return (
    <PageTransition>
      {/* ---------- hero ---------- */}
      <section className="relative -mt-[68px] overflow-hidden pt-[68px]">
        <Mesh className="absolute inset-0 h-full w-full [mask-image:radial-gradient(ellipse_90%_80%_at_50%_30%,#000_40%,transparent_85%)]" />
        <div className="relative mx-auto grid max-w-[1200px] grid-cols-[minmax(0,1fr)] items-center gap-12 px-6 pb-20 pt-14 sm:px-8 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.9fr)] lg:gap-16 lg:pb-28 lg:pt-24">
          <div className="stagger">
            <p className="inline-flex items-center gap-2.5 rounded-full border border-line bg-surface py-[7px] pl-3 pr-4 font-mono text-[0.74rem] text-muted">
              <span className="pulse-dot" />
              {stats.chapters} chapters · {stats.runnable.toLocaleString()} runnable examples
            </p>
            <h1 className="mt-7 text-balance text-[clamp(2.6rem,6.4vw,4.6rem)] font-semibold leading-[1.02] tracking-[-0.045em] text-fg">
              Learn anything, from your first line to <span className="text-brand">expert.</span>
            </h1>
            <div className="mt-6">
              <TypedRole
                phrases={[
                  "JavaScript, from scope to the event loop",
                  "React, every hook explained",
                  "Redux Toolkit and RTK Query",
                  "Frontend architecture and micro-frontends",
                  "TypeScript, from your first type to conditional types",
                  "React in JavaScript, migrated to TypeScript",
                  "SQL, from your first SELECT to window functions",
                  "PostgreSQL internals, indexes and the planner",
                  "Migrations, NoSQL and distributed data",
                  "Python, from print() to asyncio",
                  "FastAPI and Node.js, up to production",
                  "API standards, and databases like Netflix's",
                  "AWS EC2, explained like you are ten",
                ]}
              />
            </div>
            <p className="lede mt-5 max-w-[58ch] text-[clamp(1rem,1.6vw,1.13rem)]">
              Courses explained simply and built up to expert depth. Read a lesson, run the code beside it, answer the questions,
              and let <strong className="font-semibold text-fg">spaced review</strong> bring back what you missed.
            </p>
            <div className="mt-9 flex flex-wrap gap-3 max-sm:[&>a]:basis-full">
              <Link href={firstCourse} data-track="home_hero_start" className="btn btn-primary">
                Start learning <ArrowRight size={17} />
              </Link>
              <Link href="/playground" data-track="home_hero_playground" className="btn btn-ghost">
                <CodeXml size={17} /> Open playground
              </Link>
              <Link href="/review" data-track="home_hero_review" className="btn btn-ghost">
                <Brain size={17} /> Review cards
              </Link>
            </div>
            <dl className="mt-12 grid max-w-xl grid-cols-2 gap-6 sm:grid-cols-4">
              {[
                { k: "Chapters", v: stats.chapters },
                { k: "Questions", v: stats.questions },
                { k: "Challenges", v: stats.exercises },
                { k: "Hours", v: stats.hours, s: "+" },
              ].map((s) => (
                <div key={s.k} className="flex flex-col-reverse border-l border-line pl-4">
                  <dt className="mt-1 font-mono text-[0.68rem] uppercase tracking-[0.16em] text-mute-2">{s.k}</dt>
                  <dd className="font-display text-3xl font-semibold tracking-tight text-fg">
                    <CountUp to={s.v} suffix={s.s} />
                  </dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="animate-fade-up [animation-delay:.25s]">
            <HeroDemo />
          </div>
        </div>
      </section>

      {/* ---------- topics marquee ---------- */}
      <div className="marquee" aria-label="Topics covered">
        <div className="marquee-track">
          {[...TOPICS, ...TOPICS].map((t, i) => (
            <span
              key={i}
              aria-hidden={i >= TOPICS.length}
              className="flex items-center gap-11 whitespace-nowrap font-display text-[0.95rem] font-medium text-muted"
            >
              {t}
              <span aria-hidden className="text-brand">
                ✦
              </span>
            </span>
          ))}
        </div>
      </div>

      <section className="mx-auto mt-16 max-w-[1200px] px-6 sm:px-8">
        <ContinueCard />
      </section>

      {/* ---------- tracks ---------- */}
      <section id="paths" className="mx-auto mt-24 scroll-mt-24 max-w-[1200px] px-6 sm:px-8">
        <div className="mb-12 flex flex-wrap items-end justify-between gap-6">
          <div className="flex flex-col gap-4">
            <span className="eyebrow">Choose your path</span>
            <h2 className="text-[clamp(2rem,4.6vw,3.3rem)] font-semibold leading-[1.05] text-fg">
              What do you want
              <br />
              to master?
            </h2>
          </div>
          <p className="lede max-w-md">Each track is a sequence of courses. Follow it in order, or jump straight to the topic you need.</p>
        </div>
        <div className="grid gap-6 md:grid-cols-2 md:[&>*:last-child:nth-child(odd)]:col-span-2">
          {tracks.map((t, i) => (
            <TrackCard key={t.slug} track={t} index={i} />
          ))}
        </div>
        <div className="mt-6 flex items-center gap-4 rounded-[20px] border border-dashed border-line-strong px-6 py-5 text-sm text-muted">
          <span className="chip chip-accent">Soon</span>
          <p>More subjects are on the way. Each new track is just a folder of chapters, so this library can grow to anything.</p>
        </div>
      </section>

      {/* ---------- how it works (ledger) ---------- */}
      <section className="mx-auto mt-28 max-w-[1200px] px-6 sm:px-8">
        <div className="mb-8 flex flex-col gap-4">
          <span className="eyebrow">How you learn here</span>
          <h2 className="text-[clamp(2rem,4.6vw,3.3rem)] font-semibold leading-[1.05] text-fg">
            Four steps,
            <br />
            every chapter.
          </h2>
        </div>
        <ol className="border-t border-line">
          {STEPS.map((s, i) => (
            <li key={s.title} className="led">
              <span className="led-n pt-1.5 font-mono text-[0.8rem] text-mute-2 transition-colors">0{i + 1}</span>
              <h3 className="text-[clamp(1.15rem,2.5vw,1.7rem)] font-semibold text-fg">{s.title}</h3>
              <p className="text-[0.96rem] leading-[1.78] text-muted">{s.text}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* ---------- closing call to action ---------- */}
      <section className="mx-auto mt-28 max-w-[1200px] px-6 sm:px-8">
        <div className="panel relative px-8 py-14 text-center sm:px-14">
          <div aria-hidden className="pointer-events-none absolute -right-24 -top-40 size-[420px] rounded-full bg-brand-soft blur-[90px]" />
          <span className="eyebrow center relative">Ready when you are</span>
          <h2 className="relative mx-auto mt-5 max-w-2xl text-[clamp(1.9rem,4vw,3rem)] font-semibold leading-[1.08] text-fg">
            Open chapter one and run your first line.
          </h2>
          <div className="relative mt-8 flex flex-wrap justify-center gap-3">
            <Link href={firstCourse} data-track="home_footer_start" className="btn btn-primary">
              Start learning <ArrowRight size={17} />
            </Link>
            <Link href="/playground" data-track="home_footer_playground" className="btn btn-ghost">
              Try the playground
            </Link>
          </div>
        </div>
      </section>
    </PageTransition>
  );
}
