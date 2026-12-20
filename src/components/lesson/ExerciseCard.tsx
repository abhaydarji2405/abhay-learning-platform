"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CodeXml, Eye, EyeOff, Keyboard } from "lucide-react";
import { playgroundHref } from "@/lib/runner/share";
import { track } from "@/lib/analytics";

export function ExerciseCard({
  id,
  num,
  titleHtml,
  titleText,
  taskText,
  task,
  solution,
}: {
  id: string;
  num: number;
  titleHtml: string;
  titleText: string;
  taskText: string;
  task: React.ReactNode;
  solution: React.ReactNode | null;
}) {
  const [open, setOpen] = useState(false);
  const router = useRouter();

  const tryIt = () => {
    const lines = taskText.match(/.{1,86}(\s|$)/g) ?? [taskText];
    const isReact = /\b(React|component|hook|JSX|useState|useEffect|Redux)\b/i.test(`${titleText} ${taskText}`);
    const starter = isReact
      ? `// Challenge: ${titleText}\n${lines.map((l) => `// ${l.trim()}`).join("\n")}\n\nexport default function App() {\n  return <div>Start here</div>;\n}\n`
      : `// Challenge: ${titleText}\n${lines.map((l) => `// ${l.trim()}`).join("\n")}\n\n`;
    track("exercise_try", { content_name: titleText.slice(0, 100), position: num, mode: isReact ? "react" : "javascript" });
    router.push(playgroundHref({ mode: isReact ? "react" : "javascript", code: starter, title: titleText }));
  };

  return (
    <section id={id} className="callout anchor-heading" data-type="exercise">
      <div className="callout-head">
        <span className="callout-icon">
          <Keyboard size={15} strokeWidth={2.3} />
        </span>
        <span className="callout-label">Coding challenge {num}</span>
      </div>
      <div className="callout-title" dangerouslySetInnerHTML={{ __html: titleHtml }} />
      <div className="lesson-body">{task}</div>

      <div className="mb-3 flex flex-wrap gap-2">
        <button type="button" onClick={tryIt} className="btn btn-sm btn-primary">
          <CodeXml size={14} /> Try it in the playground
        </button>
        {solution && (
          <button
            type="button"
            onClick={() => {
              if (!open) track("exercise_solution_reveal", { content_name: titleText.slice(0, 100), position: num });
              setOpen(!open);
            }}
            className="btn btn-ghost btn-sm"
            aria-expanded={open}
          >
            {open ? <EyeOff size={14} /> : <Eye size={14} />}
            {open ? "Hide solution" : "Show solution"}
          </button>
        )}
      </div>

      {solution && (
        <div className="reveal" data-open={open}>
          <div>
            <div className="mb-2 mt-1 inline-flex items-center gap-1.5 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-300">
              Solution
            </div>
            <div className="lesson-body">{solution}</div>
          </div>
        </div>
      )}
    </section>
  );
}
