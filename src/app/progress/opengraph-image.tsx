import { ogContentType, ogSize, renderOg } from "@/lib/og";

export const alt = "Learning Lab: track your progress";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return renderOg({
    title: "My progress",
    kicker: "chapters · streak · mastered cards",
    meta: "saved in your browser, with backup and restore",
  });
}
