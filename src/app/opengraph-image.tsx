import { ogContentType, ogSize, renderOg } from "@/lib/og";

export const alt = "Learning Lab: free interactive JavaScript, TypeScript, React, SQL and database courses by Abhay Darji";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return renderOg({
    title: "Learn anything, from your first line to expert.",
    kicker: "javascript · typescript · react · sql",
    meta: "explanations · runnable code · practice · review",
  });
}
