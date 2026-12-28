"use client";

import { useEffect, useRef, useState } from "react";
import { useTheme } from "@/components/layout/ThemeToggle";

type MermaidApi = typeof import("mermaid").default;
let mermaidPromise: Promise<MermaidApi> | null = null;
let renderQueue: Promise<unknown> = Promise.resolve();

function cleanSequence(code: string) {
  if (!/^\s*sequenceDiagram/.test(code)) return code;
  return code
    .split("\n")
    .map((l) =>
      l
        .replace(/^(\s*(?:participant|actor)\s+\S+\s+as\s+)"(.*)"\s*$/, "$1$2")
        .replace(/^(\s*(?:participant|actor)\s+)"(.*)"\s*$/, "$1$2")
        .replace(/^([^:]*:\s*)"(.*)"\s*$/, "$1$2")
    )
    .join("\n");
}

/** The same chart from top to bottom, for places where left to right is too wide. */
const topDown = (code: string) => code.replace(/^(\s*(?:flowchart|graph)\s+)(?:LR|RL)\b/, "$1TB");

/** How much the chart shrinks to fit the width; below about 0.7 the text gets hard to read. */
function scaleIn(width: number, svg: string) {
  const w = Number(/viewBox="[-\d.]+ [-\d.]+ ([\d.]+)/.exec(svg)?.[1] ?? 1);
  return Math.min(1, width / w);
}

export function Mermaid({ id, code }: { id: string; code: string }) {
  const theme = useTheme();
  const ref = useRef<HTMLDivElement>(null);
  const [svg, setSvg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          io.disconnect();
        }
      },
      { rootMargin: "600px 0px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    const dark = theme === "dark";
    renderQueue = renderQueue.then(async () => {
      try {
        mermaidPromise ??= import("mermaid").then((m) => m.default);
        const mermaid = await mermaidPromise;
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: "base",
          fontFamily: "var(--font-inter), Inter, ui-sans-serif, system-ui",
          flowchart: { curve: "basis", padding: 14 },
          sequence: { mirrorActors: false },
          themeVariables: dark
            ? {
                darkMode: true,
                background: "transparent",
                primaryColor: "#171b24",
                primaryBorderColor: "#7c6bff",
                primaryTextColor: "#edf0f5",
                lineColor: "#69718a",
                secondaryColor: "#11141b",
                tertiaryColor: "#0b0d12",
                actorBkg: "#171b24",
                actorBorder: "#7c6bff",
                actorTextColor: "#edf0f5",
                signalColor: "#9aa3b5",
                signalTextColor: "#edf0f5",
                noteBkgColor: "#232c0e",
                noteTextColor: "#c6f24e",
                noteBorderColor: "#56760a",
                edgeLabelBackground: "#0b0d12",
                fontSize: "14px",
              }
            : {
                background: "transparent",
                primaryColor: "#f2f2ec",
                primaryBorderColor: "#5a45e0",
                primaryTextColor: "#12141a",
                lineColor: "#7c8496",
                secondaryColor: "#fefefc",
                tertiaryColor: "#ffffff",
                actorBkg: "#f2f2ec",
                actorBorder: "#5a45e0",
                noteBkgColor: "#f1f8dc",
                noteBorderColor: "#7aa30a",
                edgeLabelBackground: "#ffffff",
                fontSize: "14px",
              },
        });
        const source = cleanSequence(code);
        const key = `${id}-${dark ? "d" : "l"}`;
        let { svg } = await mermaid.render(`mmd-${key}`, source);
        const flipped = topDown(source);
        const width = (ref.current?.clientWidth ?? 700) - 40;
        if (flipped !== source && scaleIn(width, svg) < 0.72) {
          const other = (await mermaid.render(`mmt-${key}`, flipped)).svg;
          if (scaleIn(width, other) > scaleIn(width, svg) * 1.15) svg = other;
        }
        if (!cancelled) {
          setSvg(svg);
          setFailed(false);
        }
      } catch {
        if (!cancelled) setFailed(true);
        for (const p of ["dmmd", "dmmt"]) document.getElementById(`${p}-${id}-${dark ? "d" : "l"}`)?.remove();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [visible, theme, id, code]);

  return (
    <figure ref={ref} className="my-7 overflow-x-auto rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow)]">
      {failed ? (
        <pre className="font-mono text-xs text-muted">{code}</pre>
      ) : svg ? (
        <div className="mermaid-wrap flex justify-center animate-[fade-in_.5s_ease-out]" dangerouslySetInnerHTML={{ __html: svg }} />
      ) : (
        <div className="skeleton mx-auto h-48 w-full max-w-xl" />
      )}
    </figure>
  );
}
