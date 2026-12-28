import { Cog, Info, Lightbulb, Sparkles, Star, Target, TriangleAlert } from "lucide-react";
import type { Block } from "@/lib/content/types";
import { CodeBlock } from "./CodeBlock";
import { Mermaid } from "./Mermaid";
import { QuestionCard } from "./QuestionCard";
import { ExerciseCard } from "./ExerciseCard";

const BOX_META = {
  goals: { label: "What you'll learn", icon: Target },
  eli10: { label: "Explain like I'm 10", icon: Sparkles },
  concept: { label: "Under the hood", icon: Cog },
  tip: { label: "Pro tip", icon: Lightbulb },
  warning: { label: "Watch out", icon: TriangleAlert },
  note: { label: "Note", icon: Info },
  remember: { label: "Key takeaways", icon: Star },
} as const;

export function Callout({
  type,
  titleHtml,
  children,
}: {
  type: keyof typeof BOX_META;
  titleHtml?: string;
  children: React.ReactNode;
}) {
  const meta = BOX_META[type];
  const Icon = meta.icon;
  return (
    <aside className="callout" data-type={type}>
      <div className="callout-head">
        <span className="callout-icon">
          <Icon size={15} strokeWidth={2.3} />
        </span>
        <span className="callout-label">{meta.label}</span>
      </div>
      {titleHtml ? <div className="callout-title" dangerouslySetInnerHTML={{ __html: titleHtml }} /> : null}
      <div className="lesson-body">{children}</div>
    </aside>
  );
}

export interface BlockContext {
  chapterKey: string;
  chapterTitle: string;
  /** offer "Check types" on code blocks (from track.json) */
  typecheck?: boolean;
}

export function Blocks({ blocks, ctx }: { blocks: Block[]; ctx: BlockContext }) {
  return (
    <>
      {blocks.map((b, i) => {
        switch (b.kind) {
          case "html":
            return <div key={i} dangerouslySetInnerHTML={{ __html: b.html }} />;
          case "heading":
            if (b.level === 2)
              return (
                <h2
                  key={b.id}
                  id={b.id}
                  className="anchor-heading group mb-4 mt-14 flex items-baseline gap-3 text-[1.6rem] font-bold leading-tight tracking-tight text-fg"
                >
                  <span className="font-mono text-base font-semibold text-accent-ink dark:text-accent">{b.num}</span>
                  <span dangerouslySetInnerHTML={{ __html: b.html }} />
                  <a href={`#${b.id}`} className="anchor text-base text-muted no-underline" aria-label="Link to this section">
                    #
                  </a>
                </h2>
              );
            return (
              <h3 key={b.id} id={b.id} className="anchor-heading mb-3 mt-9 text-xl font-semibold tracking-tight text-fg">
                <span dangerouslySetInnerHTML={{ __html: b.html }} />
              </h3>
            );
          case "code":
            return <CodeBlock key={b.id} id={b.id} code={b.code} html={b.html} lang={b.lang} runtime={b.runtime} checkable={!!ctx.typecheck && b.checkable} />;
          case "mermaid":
            return <Mermaid key={b.id} id={b.id} code={b.code} />;
          case "box":
            return (
              <Callout key={i} type={b.type} titleHtml={b.titleHtml}>
                <Blocks blocks={b.blocks} ctx={ctx} />
              </Callout>
            );
          case "question":
            return (
              <QuestionCard
                key={b.id}
                id={b.id}
                cardId={`${ctx.chapterKey}#${b.id}`}
                num={b.num}
                titleHtml={b.titleHtml}
                prompt={b.prompt.length ? <Blocks blocks={b.prompt} ctx={ctx} /> : null}
              >
                <Blocks blocks={b.blocks} ctx={ctx} />
              </QuestionCard>
            );
          case "exercise":
            return (
              <ExerciseCard
                key={b.id}
                id={b.id}
                num={b.num}
                titleHtml={b.titleHtml}
                titleText={b.titleText}
                taskText={b.taskText}
                task={<Blocks blocks={b.task} ctx={ctx} />}
                solution={b.solution.length ? <Blocks blocks={b.solution} ctx={ctx} /> : null}
              />
            );
        }
      })}
    </>
  );
}

