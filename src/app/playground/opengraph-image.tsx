import { ogContentType, ogSize, renderOg } from "@/lib/og";

export const alt = "Learning Lab playground: run JavaScript, TypeScript, React, HTML and SQL in the browser";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return renderOg({
    title: "Code playground",
    kicker: "javascript · typescript · react · html · sql",
    meta: "real postgresql in your browser, with a sample database",
  });
}
