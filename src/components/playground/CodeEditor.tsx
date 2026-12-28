"use client";

import { useMemo } from "react";
import CodeMirror, { EditorView, keymap, Prec } from "@uiw/react-codemirror";
import { javascript } from "@codemirror/lang-javascript";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { python } from "@codemirror/lang-python";
import { indentUnit } from "@codemirror/language";
import { PostgreSQL, sql } from "@codemirror/lang-sql";
import { tokyoNight } from "@uiw/codemirror-theme-tokyo-night";
import type { TsCheckResult } from "@/lib/runner/typescript";
import { typeScriptExtensions } from "./tsExtensions";

export type EditorLang = "js" | "ts" | "jsx" | "tsx" | "html" | "css" | "sql" | "python";

/** Sample "shop" database tables, for SQL autocomplete (see public/runner/datasets/shop.sql). */
const SHOP_SCHEMA = {
  customers: ["id", "name", "email", "city", "country", "joined_on"],
  categories: ["id", "name", "parent_id"],
  products: ["id", "name", "category_id", "price", "stock", "added_on"],
  orders: ["id", "customer_id", "status", "ordered_at", "shipped_at"],
  order_items: ["order_id", "product_id", "quantity", "unit_price"],
  reviews: ["id", "product_id", "customer_id", "rating", "comment", "created_at"],
  employees: ["id", "name", "title", "department", "manager_id", "salary", "hired_on"],
};

const surface = EditorView.theme(
  {
    "&": { backgroundColor: "var(--code-bg) !important", fontSize: "13.5px" },
    ".cm-gutters": { backgroundColor: "var(--code-bg) !important", borderRight: "1px solid rgb(148 163 184 / .1)" },
    ".cm-content": { fontFamily: "var(--font-mono)", padding: "12px 0" },
    ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.65" },
    ".cm-activeLine": { backgroundColor: "rgb(148 163 184 / .06) !important" },
    ".cm-activeLineGutter": { backgroundColor: "rgb(148 163 184 / .08) !important" },
    "&.cm-focused": { outline: "none" },
    ".cm-cursor": { borderLeftColor: "#a78bfa", borderLeftWidth: "2px" },
  },
  { dark: true }
);

export default function CodeEditor({
  value,
  onChange,
  lang,
  onRun,
  minHeight,
  maxHeight,
  height,
  autoFocus,
  ariaLabel = "Code editor",
  typecheck = false,
  onTypes,
}: {
  value: string;
  onChange: (v: string) => void;
  lang: EditorLang;
  onRun?: () => void;
  minHeight?: string;
  maxHeight?: string;
  height?: string;
  autoFocus?: boolean;
  ariaLabel?: string;
  /** check types while typing, with hovers and completions from the TypeScript compiler (ts and tsx only) */
  typecheck?: boolean;
  /** result of each type check; must be a stable function */
  onTypes?: (result: TsCheckResult | null, error?: string) => void;
}) {
  const typed = typecheck && (lang === "ts" || lang === "tsx");
  const extensions = useMemo(() => {
    const language =
      lang === "sql"
        ? sql({ dialect: PostgreSQL, schema: SHOP_SCHEMA, upperCaseKeywords: true })
        : lang === "python"
        ? [python(), indentUnit.of("    ")]
        : lang === "html"
        ? html()
        : lang === "css"
          ? css()
          : javascript({ jsx: lang === "jsx" || lang === "tsx" || lang === "js", typescript: lang === "ts" || lang === "tsx" });
    const run = Prec.highest(
      keymap.of([
        {
          key: "Mod-Enter",
          run: () => {
            onRun?.();
            return true;
          },
        },
        {
          key: "Mod-s",
          run: () => {
            onRun?.();
            return true;
          },
        },
      ])
    );
    const types = typed ? typeScriptExtensions(lang === "tsx" ? "tsx" : "ts", onTypes) : [];
    return [language, surface, run, types, EditorView.lineWrapping, EditorView.contentAttributes.of({ "aria-label": ariaLabel })];
  }, [lang, onRun, ariaLabel, typed, onTypes]);

  return (
    <CodeMirror
      value={value}
      onChange={onChange}
      theme={tokyoNight}
      extensions={extensions}
      minHeight={minHeight}
      maxHeight={maxHeight}
      height={height}
      autoFocus={autoFocus}
      basicSetup={{
        lineNumbers: true,
        foldGutter: false,
        highlightActiveLine: true,
        autocompletion: !typed, // the type checker brings its own completions
        bracketMatching: true,
        closeBrackets: true,
        indentOnInput: true,
        tabSize: lang === "python" ? 4 : 2,
      }}
    />
  );
}
