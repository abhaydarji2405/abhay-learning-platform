import { ogContentType, ogSize, renderOg } from "@/lib/og";

export const alt = "Learning Lab: free interactive JavaScript, React, SQL and database courses by Abhay Darji";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return renderOg({
    title: "Learn anything, from your first line to expert.",
    kicker: "javascript · react · sql · postgresql",
    meta: "explanations · runnable code · practice · review",
  });
}
