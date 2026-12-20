import { Atom } from "lucide-react";

/**
 * A track's badge text. Short ASCII glyphs ("JS", "TS", "CSS") render as text;
 * symbol glyphs that system fonts draw tiny are swapped for an icon.
 */
const ICONS: Record<string, typeof Atom> = { "⚛": Atom };

export function TrackGlyph({ glyph, size = 20 }: { glyph: string; size?: number }) {
  const Icon = ICONS[glyph];
  if (Icon) return <Icon size={size} strokeWidth={2.2} aria-hidden />;
  return <>{glyph}</>;
}
