"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { CircleHelp, Eye, EyeOff, RotateCcw, ThumbsUp } from "lucide-react";
import { progress, useProgress } from "@/lib/progress/store";
import { track } from "@/lib/analytics";

export function QuestionCard({
  id,
  cardId,
  num,
  titleHtml,
  prompt,
  children,
}: {
  id: string;
  cardId: string;
  num: number;
  titleHtml: string;
  prompt?: React.ReactNode;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const state = useProgress();
  const card = state.cards[cardId];
  const graded = card && card.last > 0;
  const knew = card && card.box > 0;

  return (
    <section id={id} className="callout anchor-heading" data-type="question">
      <div className="callout-head">
        <span className="callout-icon">
          <CircleHelp size={15} strokeWidth={2.3} />
        </span>
        <span className="callout-label">Question {num}</span>
        <AnimatePresence>
          {graded && (
            <motion.span
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              className={`ml-auto rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                knew ? "bg-emerald-500/15 text-emerald-500 dark:text-emerald-300" : "bg-amber-500/15 text-amber-600 dark:text-amber-300"
              }`}
            >
              {knew ? "Knew it" : "In review"}
            </motion.span>
          )}
        </AnimatePresence>
      </div>
      <div className="callout-title" dangerouslySetInnerHTML={{ __html: titleHtml }} />
      {prompt ? <div className="lesson-body pt-1">{prompt}</div> : null}

      <div className="reveal" data-open={open}>
        <div>
          <div className="lesson-body pt-1">{children}</div>
        </div>
      </div>

      <div className="mb-3 mt-1 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            if (!open) track("question_reveal", { position: num });
            setOpen(!open);
          }}
          className="btn btn-ghost btn-sm"
          aria-expanded={open}
        >
          {open ? <EyeOff size={14} /> : <Eye size={14} />}
          {open ? "Hide answer" : "Think, then show the answer"}
        </button>
        <AnimatePresence>
          {open && (
            <motion.div
              initial={{ opacity: 0, x: -6 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -6 }}
              className="flex items-center gap-2"
            >
              <span className="text-xs text-muted">Did you know it?</span>
              <button
                type="button"
                onClick={() => {
                  progress.grade(cardId, "good");
                  track("question_self_grade", { grade: "good", surface: "lesson", position: num });
                }}
                className="btn btn-sm border border-emerald-500/30 bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/20 dark:text-emerald-300"
              >
                <ThumbsUp size={13} /> Yes
              </button>
              <button
                type="button"
                onClick={() => {
                  progress.grade(cardId, "again");
                  track("question_self_grade", { grade: "again", surface: "lesson", position: num });
                }}
                className="btn btn-sm border border-amber-500/30 bg-amber-500/10 text-amber-600 hover:bg-amber-500/20 dark:text-amber-300"
              >
                <RotateCcw size={13} /> Review again
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
}
