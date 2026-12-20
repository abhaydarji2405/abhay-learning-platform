import { ogContentType, ogSize, renderOg } from "@/lib/og";

export const alt = "Learning Lab review: spaced-repetition flashcards";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return renderOg({
    title: "Review cards",
    kicker: "spaced repetition",
    meta: "every chapter's practice questions, brought back when you need them",
  });
}
