"use client";

import { useEffect, useRef } from "react";

/**
 * Site-wide pointer polish borrowed from abhaydarji.com:
 *  - a thin scroll-progress bar along the top edge
 *  - a lime dot + ring that trail the pointer (fine pointers only, never over code editors or previews)
 *  - a spotlight inside `.card` elements that follows the pointer (sets --mx / --my)
 */
export function PointerEffects() {
  const bar = useRef<HTMLDivElement>(null);
  const dot = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const max = document.documentElement.scrollHeight - innerHeight;
        if (bar.current) bar.current.style.transform = `scaleX(${max > 0 ? Math.min(1, scrollY / max) : 0})`;
      });
    };
    onScroll();
    addEventListener("scroll", onScroll, { passive: true });
    addEventListener("resize", onScroll);
    return () => {
      removeEventListener("scroll", onScroll);
      removeEventListener("resize", onScroll);
      cancelAnimationFrame(raf);
    };
  }, []);

  useEffect(() => {
    const fine = matchMedia("(hover: hover) and (pointer: fine)").matches;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let x = -100,
      y = -100,
      rx = -100,
      ry = -100,
      raf = 0,
      visible = false;

    const show = (on: boolean) => {
      if (on === visible) return;
      visible = on;
      dot.current?.classList.toggle("on", on);
      ring.current?.classList.toggle("on", on);
    };

    const loop = () => {
      rx += (x - rx) * 0.18;
      ry += (y - ry) * 0.18;
      if (dot.current) dot.current.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      if (ring.current) ring.current.style.transform = `translate3d(${rx}px, ${ry}px, 0)`;
      raf = requestAnimationFrame(loop);
    };

    const onMove = (e: PointerEvent) => {
      const t = e.target as Element | null;
      // card spotlight
      const card = t?.closest?.(".card") as HTMLElement | null;
      if (card) {
        const r = card.getBoundingClientRect();
        card.style.setProperty("--mx", `${e.clientX - r.left}px`);
        card.style.setProperty("--my", `${e.clientY - r.top}px`);
      }
      if (!fine || reduced || e.pointerType !== "mouse") return;
      x = e.clientX;
      y = e.clientY;
      // stay out of the way where precise text work happens
      const busy = !!t?.closest?.(".cm-editor, iframe, input, textarea, [contenteditable], pre");
      show(!busy);
      ring.current?.classList.toggle("grow", !busy && !!t?.closest?.("a, button, [role=button], [role=tab], summary"));
    };
    const onLeave = () => show(false);

    addEventListener("pointermove", onMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
    if (fine && !reduced) raf = requestAnimationFrame(loop);
    return () => {
      removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <>
      <div
        ref={bar}
        aria-hidden
        className="pointer-events-none fixed inset-x-0 top-0 z-[70] h-[2px] origin-left scale-x-0 bg-gradient-to-r from-brand-fill to-brand-2"
      />
      <div ref={dot} aria-hidden className="cursor" />
      <div ref={ring} aria-hidden className="cursor-ring" />
    </>
  );
}
