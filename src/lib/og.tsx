import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";

/**
 * Shared social-card renderer (Open Graph + Twitter), in the same layout as the other
 * abhaydarji.com tools: dark grid, lime top bar, pixel-mono type, the product mark,
 * and "by abhay darji" in the corner. Departure Mono is SIL OFL, see src/assets/fonts.
 */
export const ogSize = { width: 1200, height: 630 };
export const ogContentType = "image/png";

const LIME = "#c6f24e";
const BG = "#08090c";
const FG = "#edf0f5";
const MUTED = "#8a93a6";

// Read once per server instance (module scope), as the Next.js docs recommend.
const departure = readFile(join(process.cwd(), "src/assets/fonts/DepartureMono-Regular.otf"));

function Mark({ size, color, opacity = 1 }: { size: number; color: string; opacity?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" style={{ opacity }}>
      <path
        d="M12 5.5 7.5 8v16L12 26.5M20 5.5 24.5 8v16L20 26.5"
        stroke={color}
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M14.4 10h3.2v4.2l3.6 6c.65 1.1-.15 2.5-1.4 2.5h-7.6c-1.25 0-2.05-1.4-1.4-2.5l3.6-6z"
        fill={color}
        opacity=".9"
      />
      <path d="M13.6 10h4.8" stroke={color} strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function titleSize(title: string) {
  const n = title.length;
  if (n <= 18) return 84;
  if (n <= 30) return 68;
  if (n <= 48) return 56;
  if (n <= 72) return 46;
  return 40;
}

export interface OgCard {
  /** big headline */
  title: string;
  /** lime line under the title, e.g. "javascript · course 1" */
  kicker?: string;
  /** small grey line under the kicker */
  meta?: string;
}

export async function renderOg({ title, kicker, meta }: OgCard) {
  const font = await departure;
  const t = title.length > 96 ? `${title.slice(0, 93).trimEnd()}...` : title;
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          position: "relative",
          backgroundColor: BG,
          backgroundImage:
            "linear-gradient(rgba(255,255,255,0.045) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.045) 1px, transparent 1px)",
          backgroundSize: "48px 48px",
          color: FG,
          fontFamily: "Departure Mono",
        }}
      >
        {/* soft lime glow, top right */}
        <div
          style={{
            position: "absolute",
            top: -260,
            right: -200,
            width: 760,
            height: 760,
            borderRadius: 9999,
            backgroundImage: "radial-gradient(circle, rgba(198,242,78,0.16), rgba(198,242,78,0) 65%)",
            display: "flex",
          }}
        />
        <div style={{ height: 8, width: "100%", backgroundColor: LIME, display: "flex" }} />

        {/* big faded mark */}
        <div style={{ position: "absolute", right: 56, top: 150, display: "flex" }}>
          <Mark size={330} color={LIME} opacity={0.13} />
        </div>

        <div style={{ display: "flex", flexDirection: "column", flex: 1, padding: "52px 72px 0" }}>
          {/* product */}
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <Mark size={46} color={LIME} />
            <span style={{ fontSize: 30, letterSpacing: -0.5 }}>learning lab</span>
          </div>

          {/* headline */}
          <div style={{ display: "flex", flex: 1, alignItems: "center" }}>
            <div style={{ display: "flex", gap: 30, maxWidth: 860 }}>
              <div style={{ width: 8, backgroundColor: LIME, display: "flex", borderRadius: 2 }} />
              <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
                <div style={{ fontSize: titleSize(t), lineHeight: 1.12, letterSpacing: -1, display: "flex" }}>{t}</div>
                {kicker && <div style={{ fontSize: 30, color: LIME, display: "flex" }}>{kicker.toLowerCase()}</div>}
                {meta && <div style={{ fontSize: 24, color: MUTED, display: "flex" }}>{meta.toLowerCase()}</div>}
              </div>
            </div>
          </div>
        </div>

        {/* footer */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            margin: "0 72px",
            padding: "26px 0 40px",
            borderTop: "1px solid rgba(255,255,255,0.12)",
            fontSize: 24,
            color: MUTED,
          }}
        >
          <span style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <span style={{ width: 10, height: 10, borderRadius: 9999, backgroundColor: LIME, display: "flex" }} />
            free · runs in your browser
          </span>
          <span style={{ display: "flex" }}>
            by&nbsp;<span style={{ color: FG }}>abhay darji</span>
          </span>
        </div>
      </div>
    ),
    {
      ...ogSize,
      fonts: [{ name: "Departure Mono", data: font, style: "normal", weight: 400 }],
    }
  );
}
