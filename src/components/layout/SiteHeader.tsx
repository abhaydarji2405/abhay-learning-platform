"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, ArrowUpRight, Menu, Search, X } from "lucide-react";
import { site } from "@/config/site";
import { ThemeToggle } from "./ThemeToggle";
import { Logo } from "./Brand";
import { ActiveBar, CourseBoard, CourseLines } from "./CoursesMenu";

export { Logo };

export interface NavTrack {
  slug: string;
  title: string;
  tagline: string;
  href: string;
  accent: string;
  accentInk: string;
  glyph: string;
  courses: { title: string; href: string; volume: string; level: string; chapters: number }[];
}

export function openPalette() {
  window.dispatchEvent(new Event("lp:open-palette"));
}

export function SiteHeader({ tracks }: { tracks: NavTrack[] }) {
  const pathname = usePathname();
  const [scrolled, setScrolled] = useState(false);
  const [menu, setMenu] = useState(false);
  const [visit, setVisit] = useState(0);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // after choosing a link: a new key removes the menu at once, so no half-closed copy lingers over the next page
  const leaveMenu = () => {
    setMenu(false);
    setVisit((v) => v + 1);
  };

  const [lastPath, setLastPath] = useState(pathname);
  if (lastPath !== pathname) {
    // close the menu after navigating in another way, such as the back button
    setLastPath(pathname);
    if (menu) leaveMenu();
  }

  const links = [
    { href: "/playground", label: "Playground", active: pathname.startsWith("/playground") },
    { href: "/review", label: "Review", active: pathname.startsWith("/review") },
    { href: "/progress", label: "Progress", active: pathname.startsWith("/progress") },
  ];
  const firstChapter = tracks[0]?.courses[0]?.href ?? "/";

  return (
    <header
      style={{ viewTransitionName: "site-header" }}
      className={`sticky top-0 z-40 border-b transition-[background-color,border-color] duration-400 ${
        scrolled || menu ? "glass border-line" : "border-transparent"
      }`}
    >
      <div className="relative mx-auto flex h-[68px] max-w-[1400px] items-center gap-4 px-5 sm:px-8">
        <Logo />

        <nav className="mx-auto hidden items-center gap-1 lg:flex" aria-label="Main">
          <CourseBoard key={pathname} tracks={tracks} pathname={pathname} />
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

      <AnimatePresence key={visit}>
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
              <CourseLines tracks={tracks} pathname={pathname} onNavigate={leaveMenu} />
              <div className="flex flex-wrap gap-2 border-t border-line pt-4">
                {links.map((l) => (
                  <Link key={l.href} href={l.href} onClick={leaveMenu} className="btn btn-ghost btn-sm">
                    {l.label}
                  </Link>
                ))}
                <a href={site.mainSite} rel="author noopener" className="btn btn-ghost btn-sm">
                  Built by {site.author.name} <ArrowUpRight size={14} />
                </a>
              </div>
              <Link href={firstChapter} onClick={leaveMenu} data-track="mobile_menu_start" className="btn btn-primary w-full">
                Start learning <ArrowRight size={16} />
              </Link>
            </div>
          </motion.nav>
        )}
      </AnimatePresence>
    </header>
  );
}
