import { ogContentType, ogSize, renderOg } from "@/lib/og";

export const alt = "Learning Lab privacy";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return renderOg({ title: "Privacy", kicker: "no account · no tracking by default", meta: "your progress stays in your browser" });
}
