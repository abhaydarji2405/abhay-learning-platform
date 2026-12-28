import { ogContentType, ogSize, renderOg } from "@/lib/og";

export const alt = "Learning Lab TypeScript playground: type checking, hover types, JavaScript output and React preview in the browser";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return renderOg({
    title: "TypeScript playground",
    kicker: "type errors · hover types · js output · react tsx",
    meta: "the real typescript compiler, running in your browser",
  });
}
