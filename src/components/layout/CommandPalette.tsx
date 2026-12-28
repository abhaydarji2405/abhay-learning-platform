"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import type MiniSearch from "minisearch";
import { BookOpen, Brain, CodeXml, CornerDownLeft, Hash, Moon, Search, Sun, Trophy } from "lucide-react";
import type { SearchRecord } from "@/lib/content/types";
import type { NavTrack } from "./SiteHeader";
import { setTheme, useTheme } from "./ThemeToggle";
import { track } from "@/lib/analytics";

interface Item {
  id: string;
  title: string;
  subtitle: string;
  href?: string;
  action?: () => void;
  icon: React.ComponentType<{ size?: number }>;
  snippet?: string;
}

let indexPromise: Promise<MiniSearch<SearchRecord>> | null = null;
function loadIndex() {
  indexPromise ??= (async () => {
    const [{ default: MiniSearchCtor }, records] = await Promise.all([
      import("minisearch"),
      fetch("/search-index.json").then((r) => r.json() as Promise<SearchRecord[]>),
    ]);
    const ms = new MiniSearchCtor<SearchRecord>({
      fields: ["title", "chapter", "text"],
      storeFields: ["title", "chapter", "course", "track", "href", "text", "kind"],
      searchOptions: { boost: { title: 3, chapter: 1.5 }, prefix: true, fuzzy: 0.2 },
    });
    ms.addAll(records);
    return ms;
  })();
  return indexPromise;
}

function snippet(text: string, q: string) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const lower = text.toLowerCase();
  let at = -1;
  for (const w of words) {
    at = lower.indexOf(w);
    if (at >= 0) break;
  }
  const start = Math.max(0, at - 50);
  return (start > 0 ? "…" : "") + text.slice(start, start + 150) + (text.length > start + 150 ? "…" : "");
}

export function CommandPalette({ tracks }: { tracks: NavTrack[] }) {
  const router = useRouter();
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  // query to start with the next time the palette opens (from ?q= or an lp:open-palette event)
  const [seed, setSeed] = useState("");
  const [found, setFound] = useState<{ q: string; items: Item[] }>({ q: "", items: [] });
  const [active, setActive] = useState(0);
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    // reset the query each time the palette opens (render-time adjustment, no effect needed)
    setWasOpen(open);
    if (open) {
      setQ(seed);
      setSeed("");
      setActive(0);
    }
  }
  const results = found.items;
  const loading = !!q.trim() && found.q !== q;
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const openMethod = useRef("button");

  const quick: Item[] = useMemo(
    () => [
      ...tracks.map((t) => ({ id: t.href, title: t.title, subtitle: "Course track", href: t.href, icon: BookOpen })),
      { id: "pg", title: "Open the playground", subtitle: "Write and run JavaScript, TypeScript, Python, React, HTML or SQL", href: "/playground", icon: CodeXml },
      { id: "pg-ts", title: "Open the TypeScript playground", subtitle: "Live type errors, types on hover, JavaScript output", href: "/playground/typescript", icon: CodeXml },
      { id: "pg-py", title: "Open the Python playground", subtitle: "Real Python in your browser, nothing to install", href: "/playground/python", icon: CodeXml },
      { id: "rv", title: "Review flashcards", subtitle: "Practice questions due today", href: "/review", icon: Brain },
      { id: "pr", title: "My progress", subtitle: "Completed lessons, streak and backups", href: "/progress", icon: Trophy },
      {
        id: "th",
        title: `Switch to ${theme === "dark" ? "light" : "dark"} theme`,
        subtitle: "Appearance",
        action: () => setTheme(theme === "dark" ? "light" : "dark", "palette"),
        icon: theme === "dark" ? Sun : Moon,
      },
    ],
    [tracks, theme]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName) ||
        (e.target as HTMLElement)?.isContentEditable;
      if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing)) {
        e.preventDefault();
        openMethod.current = e.key === "/" ? "slash" : "shortcut";
        setOpen((v) => !v);
      }
    };
    const onOpen = (e: Event) => {
      const preset = (e as CustomEvent<{ q?: string } | undefined>).detail?.q;
      if (preset) setSeed(preset);
      openMethod.current = preset ? "deeplink" : "button";
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("lp:open-palette", onOpen);
    // Site search deep link (used by the WebSite SearchAction in structured data): /?q=closures
    const params = new URLSearchParams(window.location.search);
    const initial = params.get("q")?.trim();
    if (initial) {
      params.delete("q");
      const rest = params.toString();
      window.history.replaceState(window.history.state, "", window.location.pathname + (rest ? `?${rest}` : "") + window.location.hash);
      window.dispatchEvent(new CustomEvent("lp:open-palette", { detail: { q: initial.slice(0, 120) } }));
    }
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("lp:open-palette", onOpen);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    track("search_open", { method: openMethod.current });
    setTimeout(() => inputRef.current?.focus(), 10);
    loadIndex().catch(() => {});
  }, [open]);

  useEffect(() => {
    let cancelled = false;
    if (!q.trim()) return;
    loadIndex()
      .then((ms) => {
        if (cancelled) return;
        const hits = ms.search(q).slice(0, 30);
        setFound({
          q,
          items: hits.map((h) => ({
            id: h.id as string,
            title: h.title as string,
            subtitle: h.kind === "chapter" ? `${h.track} · ${h.course}` : `${h.course} · ${h.chapter}`,
            href: h.href as string,
            icon: h.kind === "chapter" ? BookOpen : Hash,
            snippet: snippet(h.text as string, q),
          })),
        });
        setActive(0);
      })
      .catch(() => !cancelled && setFound({ q, items: [] }));
    return () => {
      cancelled = true;
    };
  }, [q]);

  useEffect(() => {
    const term = found.q.trim();
    if (!term) return;
    const id = setTimeout(() => track("search", { search_term: term.toLowerCase().slice(0, 100), result_count: found.items.length }), 1200);
    return () => clearTimeout(id);
  }, [found]);

  const items = q.trim() ? results : quick;

  const choose = useCallback(
    (item: Item, position: number) => {
      track("search_select", {
        search_term: q.trim() ? q.trim().toLowerCase().slice(0, 100) : undefined,
        content_name: item.title.slice(0, 100),
        link_url: item.href,
        position: position + 1,
        method: q.trim() ? "result" : "quick_link",
      });
      setOpen(false);
      if (item.action) item.action();
      else if (item.href) router.push(item.href);
    },
    [router, q]
  );

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[100] flex items-start justify-center bg-black/45 px-3 pt-[12vh] backdrop-blur-sm"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Search"
            initial={{ opacity: 0, y: -12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.98 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="card w-full max-w-2xl overflow-hidden"
            onKeyDown={(e) => {
              if (e.key === "Escape") setOpen(false);
              else if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((a) => Math.min(items.length - 1, a + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => Math.max(0, a - 1));
              } else if (e.key === "Enter" && items[active]) {
                e.preventDefault();
                choose(items[active], active);
              }
            }}
          >
            <div className="flex items-center gap-3 border-b border-line px-4">
              <Search size={18} className="text-muted" />
              <input
                ref={inputRef}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search closures, useEffect, Redux flow, event loop…"
                className="h-14 flex-1 bg-transparent text-base text-fg outline-none placeholder:text-muted"
                aria-label="Search lessons"
              />
              {loading && <span className="size-2 animate-[pulse-dot_1s_ease-in-out_infinite] rounded-full bg-brand-fill" />}
              <span className="kbd">Esc</span>
            </div>
            <div ref={listRef} className="max-h-[60vh] overflow-y-auto p-2">
              {!q.trim() && <p className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wider text-muted">Jump to</p>}
              {q.trim() && !loading && !results.length && (
                <p className="px-3 py-10 text-center text-sm text-muted">No lessons match “{q}”. Try a shorter word.</p>
              )}
              {items.map((item, i) => (
                <button
                  key={item.id}
                  data-index={i}
                  type="button"
                  onMouseMove={() => setActive(i)}
                  onClick={() => choose(item, i)}
                  className={`flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                    i === active ? "bg-surface-2" : ""
                  }`}
                >
                  <span
                    className={`mt-0.5 grid size-8 flex-none place-items-center rounded-lg border border-line ${
                      i === active ? "bg-brand-fill text-on-brand" : "bg-surface-2 text-muted"
                    } transition-colors`}
                  >
                    <item.icon size={15} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-fg">{item.title}</span>
                    <span className="block truncate text-xs text-muted">{item.subtitle}</span>
                    {item.snippet && <span className="mt-1 line-clamp-2 text-xs text-fg-soft/80">{item.snippet}</span>}
                  </span>
                  {i === active && <CornerDownLeft size={14} className="mt-2 text-muted" />}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-4 border-t border-line px-4 py-2 text-xs text-muted">
              <span>
                <span className="kbd">↑</span> <span className="kbd">↓</span> to move
              </span>
              <span>
                <span className="kbd">Enter</span> to open
              </span>
              <span className="ml-auto">
                <span className="kbd">/</span> or <span className="kbd">⌘K</span> anywhere
              </span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
