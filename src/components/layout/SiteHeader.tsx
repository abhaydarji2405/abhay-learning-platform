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
                  className="absolute left-1/2 top-full mt-3 grid max-h-[calc(100dvh-100px)] w-[780px] -translate-x-1/2 grid-cols-3 gap-1 overflow-y-auto rounded-[20px] border border-line bg-surface p-2.5 shadow-[var(--shadow-lg)]"
                >
                  {tracks.map((t) => (
                    <Link key={t.slug} href={t.href} className="flex items-center gap-3 rounded-2xl p-3 transition-colors hover:bg-surface-2">
                      <span
                        className="grid size-10 flex-none place-items-center rounded-xl font-display text-xs font-bold"
                        style={{ background: `color-mix(in srgb, ${t.accent} 16%, transparent)`, color: t.accent }}
                      >
                        <TrackGlyph glyph={t.glyph} size={18} />
                      </span>
                      <span className="min-w-0">
                        <span className="block font-display font-semibold leading-tight tracking-tight text-fg">{t.title}</span>
                        <span className="mt-1 block font-mono text-[11px] text-mute-2">{t.courses.length} courses</span>
                      </span>
                    </Link>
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
            <div className="max-h-[calc(100dvh-68px)] space-y-5 overflow-y-auto overscroll-contain px-5 py-5">
              <div className="grid grid-cols-2 gap-1.5">
                {tracks.map((t) => (
                  <Link key={t.slug} href={t.href} className="flex items-center gap-2.5 rounded-xl px-2 py-2.5 hover:bg-surface-2">
                    <span
                      className="grid size-9 flex-none place-items-center rounded-xl font-display text-xs font-bold"
                      style={{ background: `color-mix(in srgb, ${t.accent} 16%, transparent)`, color: t.accent }}
                    >
                      <TrackGlyph glyph={t.glyph} size={17} />
                    </span>
                    <span className="min-w-0 font-display text-[0.95rem] font-semibold leading-tight text-fg">{t.title}</span>
                  </Link>
                ))}
              </div>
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
