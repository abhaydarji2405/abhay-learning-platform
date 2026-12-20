"use client";

import { useEffect } from "react";
import { useReportWebVitals } from "next/web-vitals";
import { track, type EventName } from "@/lib/analytics";

/** Sends one event when a (server-rendered) page mounts, e.g. page_not_found with the broken URL. */
export function TrackOnMount({ event }: { event: EventName }) {
  useEffect(() => {
    track(event, { link_url: window.location.pathname });
  }, [event]);
  return null;
}

/**
 * Site-wide listeners:
 * - cta_click for any element with data-track="<name>" (works in server components too,
 *   because it is a plain attribute read by one delegated click listener).
 * - web_vitals for LCP, INP, CLS, FCP and TTFB, so speed can be compared by page.
 */
export function AnalyticsEvents() {
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const el = (e.target as Element | null)?.closest<HTMLElement>("[data-track]");
      if (!el) return;
      const href = el instanceof HTMLAnchorElement ? el.href : undefined;
      track("cta_click", {
        link_text: el.dataset.track,
        link_url: href ? new URL(href).pathname : undefined,
      });
    };
    document.addEventListener("click", onClick, { capture: true });
    return () => document.removeEventListener("click", onClick, { capture: true });
  }, []);

  useReportWebVitals((metric) => {
    track("web_vitals", {
      metric_name: metric.name,
      // CLS is a small unitless score; scale it so GA4 can sum and average it as an integer
      metric_value: Math.round(metric.name === "CLS" ? metric.value * 1000 : metric.value),
      metric_rating: metric.rating,
    });
  });

  return null;
}
