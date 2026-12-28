import { autocompletion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { linter, lintGutter, type Diagnostic } from "@codemirror/lint";
import { StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, hoverTooltip, WidgetType, type DecorationSet } from "@codemirror/view";
import { typescript, type TsCheckResult, type TsLang } from "@/lib/runner/typescript";

const KIND: Record<string, string> = {
  var: "variable",
  let: "variable",
  const: "constant",
  "local var": "variable",
  parameter: "variable",
  function: "function",
  "local function": "function",
  method: "method",
  property: "property",
  getter: "property",
  class: "class",
  interface: "interface",
  type: "type",
  enum: "enum",
  keyword: "keyword",
  module: "namespace",
  string: "text",
};

/** The type shown after a `// ^?` comment. */
class TypeAnswer extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  eq(other: TypeAnswer) {
    return other.text === this.text;
  }
  toDOM() {
    const span = document.createElement("span");
    span.className = "cm-type-answer";
    span.textContent = ` ${this.text}`;
    return span;
  }
}

const setAnswers = StateEffect.define<{ pos: number; text: string }[]>();
const answers = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    let next = value.map(tr.changes);
    for (const e of tr.effects)
      if (e.is(setAnswers))
        next = Decoration.set(e.value.map((a) => Decoration.widget({ widget: new TypeAnswer(a.text), side: 1 }).range(a.pos)));
    return next;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const theme = EditorView.theme(
  {
    ".cm-type-answer": { color: "#7dd3fc", fontStyle: "normal", whiteSpace: "pre-wrap" },
    ".cm-tooltip": { backgroundColor: "#141824", border: "1px solid rgb(148 163 184 / .25)", borderRadius: "10px", overflow: "hidden", color: "#e2e8f0" },
    ".cm-ts-hover": { maxWidth: "min(560px, 86vw)", maxHeight: "320px", overflow: "auto", padding: "8px 12px", fontSize: "12.5px", lineHeight: "1.55" },
    ".cm-ts-hover pre": { fontFamily: "var(--font-mono)", whiteSpace: "pre-wrap", margin: "0" },
    ".cm-ts-hover p": { margin: "6px 0 0", color: "#94a3b8", whiteSpace: "pre-wrap", fontFamily: "var(--font-sans)" },
    ".cm-diagnostic": { padding: "6px 12px", fontSize: "12.5px", whiteSpace: "pre-wrap", maxWidth: "min(620px, 86vw)", maxHeight: "260px", overflow: "auto" },
    ".cm-diagnostic-error": { borderLeft: "3px solid #fb7185" },
    ".cm-diagnosticSource": { color: "#64748b" },
    ".cm-tooltip-autocomplete ul li[aria-selected]": { backgroundColor: "#334155", color: "#fff" },
    ".cm-gutter-lint": { width: "14px" },
    ".cm-lint-marker": { width: "9px", height: "9px" },
  },
  { dark: true }
);

/** Type checking, hover types, completions and `// ^?` answers for a TypeScript editor. */
export function typeScriptExtensions(lang: TsLang, onResult?: (r: TsCheckResult | null, error?: string) => void): Extension {
  const check = linter(
    async (view): Promise<Diagnostic[]> => {
      const code = view.state.doc.toString();
      try {
        const result = await typescript("check", code, lang);
        if (view.state.doc.toString() !== code) return []; // typed on in the meantime: the next check follows
        onResult?.(result);
        const lines = view.state.doc;
        view.dispatch({
          effects: setAnswers.of(
            result.queries
              .filter((q) => q.line <= lines.lines && /\^\?\s*$/.test(lines.line(q.line).text) && q.text)
              .map((q) => ({ pos: lines.line(q.line).to, text: q.text.replace(/\n\s*/g, " ") }))
          ),
        });
        return result.diagnostics.map((d) => ({
          from: Math.min(d.from, lines.length),
          to: Math.min(Math.max(d.to, d.from), lines.length),
          severity: d.severity,
          source: `TS${d.code}`,
          message: d.message,
        }));
      } catch (e) {
        onResult?.(null, e instanceof Error ? e.message : String(e));
        return [];
      }
    },
    { delay: 450 }
  );

  const hover = hoverTooltip(async (view, pos) => {
    const info = await typescript("hover", view.state.doc.toString(), lang, pos).catch(() => null);
    if (!info) return null;
    return {
      pos: info.from,
      end: info.to,
      above: true,
      create() {
        const dom = document.createElement("div");
        dom.className = "cm-ts-hover";
        const pre = dom.appendChild(document.createElement("pre"));
        pre.textContent = info.text;
        if (info.docs) dom.appendChild(document.createElement("p")).textContent = info.docs;
        return { dom };
      },
    };
  });

  const complete = async (ctx: CompletionContext): Promise<CompletionResult | null> => {
    const word = ctx.matchBefore(/[\w$]*/);
    const before = ctx.state.sliceDoc(Math.max(0, ctx.pos - 1), ctx.pos);
    if (!ctx.explicit && !(word && word.from < word.to) && !/[."'`<]/.test(before)) return null;
    const list = await typescript("complete", ctx.state.doc.toString(), lang, ctx.pos).catch(() => []);
    if (!list.length || ctx.aborted) return null;
    return {
      from: word?.from ?? ctx.pos,
      options: list.map((c) => ({ label: c.label, type: KIND[c.kind] ?? "variable", boost: c.sort <= "11" ? 20 : 0 })),
      validFor: /^[\w$]*$/,
    };
  };

  return [answers, check, lintGutter(), hover, autocompletion({ override: [complete] }), theme];
}
