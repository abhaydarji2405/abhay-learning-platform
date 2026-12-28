import { compressToEncodedURIComponent, decompressFromEncodedURIComponent } from "lz-string";
import type { RuntimeKind } from "@/lib/content/types";

export type PlaygroundMode = "javascript" | "typescript" | "react" | "web" | "sql" | "python";

export interface PlaygroundState {
  mode: PlaygroundMode;
  ts?: boolean; // React with TypeScript
  code: string; // JS/TS/JSX source (or page script in web mode)
  css?: string;
  html?: string;
  title?: string;
}

export function encodeState(s: PlaygroundState) {
  return compressToEncodedURIComponent(JSON.stringify(s));
}

export function decodeState(hash: string): PlaygroundState | null {
  try {
    const raw = hash.replace(/^#/, "").replace(/^code=/, "");
    if (!raw) return null;
    const json = decompressFromEncodedURIComponent(raw);
    if (!json) return null;
    const s = JSON.parse(json) as PlaygroundState;
    return typeof s.code === "string" ? s : null;
  } catch {
    return null;
  }
}

/** TypeScript and Python have their own pages (same playground, own title and description for search engines). */
export const playgroundPath = (mode: PlaygroundMode) =>
  mode === "typescript" || mode === "python" ? `/playground/${mode}` : "/playground";

export function playgroundHref(s: PlaygroundState) {
  return `${playgroundPath(s.mode)}#code=${encodeState(s)}`;
}

export function modeFor(runtime: RuntimeKind, lang: string): PlaygroundState {
  const l = lang.toLowerCase();
  if (runtime === "sql") return { mode: "sql", code: "" };
  if (runtime === "python") return { mode: "python", code: "" };
  if (runtime === "react") return { mode: "react", ts: l === "tsx" || l === "ts", code: "" };
  if (runtime === "web") {
    if (l === "html") return { mode: "web", code: "", html: "" };
    return { mode: "web", code: "", html: "" };
  }
  return { mode: l === "ts" || l === "typescript" ? "typescript" : "javascript", code: "" };
}
