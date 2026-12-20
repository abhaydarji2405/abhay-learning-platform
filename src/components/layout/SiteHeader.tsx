"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, ArrowUpRight, ChevronDown, Menu, Search, X } from "lucide-react";
import { site } from "@/config/site";
import { ThemeToggle } from "./ThemeToggle";
import { Logo } from "./Brand";
import { TrackGlyph } from "@/components/ui/TrackGlyph";

export { Logo };

export interface NavTrack {
  slug: string;
  title: string;
  href: string;
  accent: string;
  glyph: string;
  courses: { title: string; href: string; volume: string }[];
}

export function openPalette() {
  window.dispatchEvent(new Event("lp:open-palette"));
}

export function SiteHeader({ tracks }: { tracks: NavTrack[] }) {
  const pathname = usePathname();
  const [scrolled, setScrolled] = useState(false);
  const [menu, setMenu] = useState(false);
  const [courses, setCourses] = useState(false);
  const closeTimer = useRef<number | null>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const [lastPath, setLastPath] = useState(pathname);
  if (lastPath !== pathname) {
    // close menus after navigating
    setLastPath(pathname);
    setMenu(false);
    setCourses(false);
  }

  const isCourses = tracks.some((t) => pathname.startsWith(t.href));
  const links = [
    { href: "/playground", label: "Playground", active: pathname.startsWith("/playground") },
    { href: "/review", label: "Review", active: pathname.startsWith("/review") },
    { href: "/progress", label: "Progress", active: pathname.startsWith("/progress") },
  ];
  const firstChapter = tracks[0]?.courses[0]?.href ?? "/";

  const openCourses = () => {
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    setCourses(true);
  };
  const closeCourses = () => {
    closeTimer.current = window.setTimeout(() => setCourses(false), 120);
  };

  return (
    <header
      style={{ viewTransitionName: "site-header" }}
      className={`sticky top-0 z-40 border-b transition-[background-color,border-color] duration-400 ${
        scrolled || menu ? "glass border-line" : "border-transparent"
      }`}
    >
      <div className="mx-auto flex h-[68px] max-w-[1400px] items-center gap-4 px-5 sm:px-8">
        <Logo />

        <nav className="mx-auto hidden items-center gap-1 lg:flex" aria-label="Main">
          <div className="relative" onMouseEnter={openCourses} onMouseLeave={closeCourses}>
            <button
              type="button"
              onClick={() => setCourses((v) => !v)}
              aria-expanded={courses}
              className={`relative flex items-center gap-1.5 rounded-full px-[15px] py-[9px] text-[0.9rem] font-medium transition-colors hover:bg-surface-2 ${
                isCourses ? "text-brand" : "text-muted hover:text-fg"
              }`}
            >
              Courses
              <ChevronDown size={14} className={`transition-transform duration-300 ${courses ? "rotate-180" : ""}`} />
              {isCourses && <ActiveBar />}
            </button>
            <AnimatePresence>
              {courses && (
                <motion.div
                  initial={{ opacity: 0, y: 8, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 6, scale: 0.98 }}
                  transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                  className="absolute left-1/2 top-full mt-3 grid w-[580px] -translate-x-1/2 grid-cols-2 gap-1 rounded-[20px] border border-line bg-surface p-2 shadow-[var(--shadow-lg)]"
                >
                  {tracks.map((t) => (
                    <div key={t.slug} className="rounded-2xl p-2">
                      <Link href={t.href} className="flex items-center gap-2.5 rounded-xl p-2 transition-colors hover:bg-surface-2">
                        <span
                          className="grid size-9 place-items-center rounded-xl font-display text-xs font-bold"
                          style={{ background: `color-mix(in srgb, ${t.accent} 16%, transparent)`, color: t.accent }}
                        >
                          <TrackGlyph glyph={t.glyph} size={17} />
                        </span>
                        <span className="font-display font-semibold tracking-tight text-fg">{t.title}</span>
                      </Link>
                      <ul className="mt-1 space-y-0.5">
                        {t.courses.map((c) => (
                          <li key={c.href}>
                            <Link
                              href={c.href}
                              className="group/c flex items-baseline gap-2 rounded-lg px-2 py-1.5 text-sm text-muted transition-colors hover:bg-surface-2 hover:text-fg"
                            >
                              <span className="font-mono text-[10px] text-mute-2 group-hover/c:text-brand">
                                {c.volume.replace(/\D+/g, "").padStart(2, "0")}
                              </span>
                              {c.title}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
          {links.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              aria-current={l.active ? "page" : undefined}
              className={`relative rounded-full px-[15px] py-[9px] text-[0.9rem] font-medium transition-colors hover:bg-surface-2 ${
                l.active ? "text-brand" : "text-muted hover:text-fg"
              }`}
            >
              {l.label}
              {l.active && <ActiveBar />}
            </Link>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-2 lg:ml-0">
          <button
            type="button"
            onClick={openPalette}
            className="group hidden h-10 items-center gap-2 rounded-full border border-line bg-surface pl-3.5 pr-2 text-sm text-muted transition-colors hover:border-brand-line hover:text-fg sm:flex"
          >
            <Search size={15} />
            <span className="pr-4">Search</span>
            <span className="kbd">⌘K</span>
          </button>
          <button type="button" onClick={openPalette} aria-label="Search" className="icon-btn sm:hidden">
            <Search size={17} />
          </button>
          <ThemeToggle />
          <Link href={firstChapter} data-track="header_start" className="btn btn-primary btn-sm hidden xl:inline-flex">
            Start learning <ArrowRight size={15} />
          </Link>
          <button
            type="button"
            onClick={() => setMenu((v) => !v)}
            aria-label="Menu"
            aria-expanded={menu}
            className="icon-btn lg:hidden"
          >
            {menu ? <X size={17} /> : <Menu size={17} />}
          </button>
        </div>
      </div>

      <AnimatePresence>
        {menu && (
          <motion.nav
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
            className="overflow-hidden border-t border-line lg:hidden"
            aria-label="Mobile"
          >
            <div className="space-y-5 px-5 py-5">
              {tracks.map((t) => (
                <div key={t.slug}>
                  <Link href={t.href} className="font-display text-lg font-semibold text-fg">
                    {t.title}
                  </Link>
                  <div className="mt-1 grid grid-cols-2 gap-1">
                    {t.courses.map((c) => (
                      <Link key={c.href} href={c.href} className="rounded-lg px-2 py-1.5 text-sm text-muted hover:bg-surface-2">
                        {c.title}
                      </Link>
                    ))}
                  </div>
                </div>
              ))}
              <div className="flex flex-wrap gap-2 border-t border-line pt-4">
                {links.map((l) => (
                  <Link key={l.href} href={l.href} className="btn btn-ghost btn-sm">
                    {l.label}
                  </Link>
                ))}
                <a href={site.mainSite} rel="author noopener" className="btn btn-ghost btn-sm">
                  Built by {site.author.name} <ArrowUpRight size={14} />
                </a>
              </div>
              <Link href={firstChapter} data-track="mobile_menu_start" className="btn btn-primary w-full">
                Start learning <ArrowRight size={16} />
              </Link>
            </div>
          </motion.nav>
        )}
      </AnimatePresence>
    </header>
  );
}

function ActiveBar() {
  return (
    <motion.span
      layoutId="nav-bar"
      className="absolute bottom-[3px] left-1/2 h-[2px] w-4 -translate-x-1/2 rounded-full bg-brand-fill"
      transition={{ type: "spring", stiffness: 420, damping: 34 }}
    />
  );
}
