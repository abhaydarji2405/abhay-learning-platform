import { ogContentType, ogSize, renderOg } from "@/lib/og";

export const alt = "Learning Lab: free interactive JavaScript, TypeScript, React, Python, FastAPI, Node.js, SQL and AWS EC2 courses by Abhay Darji";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return renderOg({
    title: "Learn anything, from your first line to expert.",
    kicker: "javascript · react · python · node.js · sql · aws",
    meta: "explanations · runnable code · practice · review",
  });
}
