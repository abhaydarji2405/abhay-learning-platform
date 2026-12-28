import { ogContentType, ogSize, renderOg } from "@/lib/og";

export const alt = "Learning Lab Python playground: write and run real Python in the browser";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return renderOg({
    title: "Python playground",
    kicker: "classes · generators · asyncio · sqlite",
    meta: "real python, running in your browser",
  });
}
