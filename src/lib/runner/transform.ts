import { resolveBare, resolveBareForWorker } from "./importmap";
import { needsCompiler, typescript } from "./typescript";

export type SourceLang = "js" | "ts" | "jsx" | "tsx";

export class CompileError extends Error {
  line?: number;
  column?: number;
  constructor(message: string, line?: number, column?: number) {
    super(message);
    this.name = "SyntaxError";
    this.line = line;
    this.column = column;
  }
}

type Sucrase = typeof import("sucrase");
let sucrase: Promise<Sucrase> | null = null;
const loadSucrase = () => (sucrase ??= import("sucrase"));

const IMPORT_RE =
  /(\bimport\s*(?:[\w$*{}\s,]+?\s*from\s*)?|\bexport\s*(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s*from\s*|\bimport\s*\(\s*)(['"])([^'"\n]+)\2/g;

function isBare(spec: string) {
  return !/^(\.{0,2}\/|https?:|blob:|data:|node:)/.test(spec);
}

export function rewriteImports(code: string, resolve: (spec: string) => string) {
  return code.replace(IMPORT_RE, (m, head: string, q: string, spec: string) =>
    isBare(spec) ? `${head}${q}${resolve(spec)}${q}` : m
  );
}

async function strip(code: string, transforms: ("jsx" | "typescript")[]) {
  const { transform } = await loadSucrase();
  try {
    return transform(code, {
      transforms,
      jsxRuntime: "automatic",
      production: false,
      disableESTransforms: true,
      keepUnusedImports: false,
      filePath: "App.tsx",
    }).code;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const m = msg.match(/\((\d+):(\d+)\)/);
    throw new CompileError(msg.replace(/\s*\(\d+:\d+\)\s*$/, ""), m ? +m[1] : undefined, m ? +m[2] + 1 : undefined);
  }
}

// ---------- React helpers: make lesson snippets runnable on their own ----------

const REACT_NAMES = [
  "useState", "useEffect", "useLayoutEffect", "useInsertionEffect", "useRef", "useMemo", "useCallback",
  "useContext", "useReducer", "useId", "useTransition", "useDeferredValue", "useSyncExternalStore",
  "useImperativeHandle", "useDebugValue", "useOptimistic", "useActionState", "useEffectEvent", "use",
  "createContext", "memo", "forwardRef", "lazy", "Suspense", "Fragment", "StrictMode", "startTransition",
  "createElement", "cloneElement", "Children", "isValidElement", "Component", "PureComponent", "Activity",
  "Profiler", "createRef",
];
const REACT_DOM_NAMES = ["createPortal", "flushSync", "useFormStatus"];

function importedNames(code: string, from: RegExp) {
  const names = new Set<string>();
  const re = /import\s+([\s\S]*?)\s+from\s+(['"])([^'"]+)\2/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) {
    if (!from.test(m[3])) continue;
    const clause = m[1];
    const named = clause.match(/\{([\s\S]*?)\}/);
    if (named)
      named[1].split(",").forEach((part) => {
        const local = part.trim().split(/\s+as\s+/).pop()?.trim();
        if (local) names.add(local.replace(/^type\s+/, ""));
      });
    const def = clause.replace(/\{[\s\S]*?\}/, "").replace(/\*\s+as\s+/, "").split(",")[0]?.trim();
    if (def) names.add(def);
  }
  return names;
}

function declared(code: string, name: string) {
  return new RegExp(`(?:function|const|let|var|class)\\s+${name}\\b|import\\s+${name}\\b`).test(code);
}

function used(code: string, name: string) {
  if (name === "use") return /(?<![.\w$])use\s*\(/.test(code);
  return new RegExp(`(?<![.\\w$'"/])${name}\\b(?!\\s*:)`).test(code);
}

export interface PrepareResult {
  code: string;
  notes: string[];
}

/** Add missing React imports and a default export so a snippet renders on its own. */
export function autoFixReact(source: string): PrepareResult {
  let code = source;
  const notes: string[] = [];

  // CSS imports have nothing to load in the preview
  code = code.replace(/^\s*import\s+['"][^'"]+\.(css|scss|sass|less)['"];?\s*$/gm, (m) => {
    notes.push(`Skipped ${m.trim()}: write CSS in the styles tab instead.`);
    return "";
  });

  const fromReact = importedNames(code, /^react$/);
  const fromDom = importedNames(code, /^react-dom(\/client)?$/);
  const add = (names: string[], have: Set<string>) =>
    names.filter((n) => !have.has(n) && !declared(code, n) && used(code, n));
  const missingReact = add(REACT_NAMES, fromReact);
  const missingDom = add(REACT_DOM_NAMES, fromDom);
  const header: string[] = [];
  if (/(?<![.\w$])React\./.test(code) && !fromReact.has("React")) header.push(`import * as React from "react";`);
  if (missingReact.length) header.push(`import { ${missingReact.join(", ")} } from "react";`);
  if (missingDom.length)
    header.push(`import { ${missingDom.join(", ")} } from "react-dom";`);
  if (header.length) notes.push(`Added: ${header.join(" ")}`);

  const rendersItself = /createRoot\s*\(|ReactDOM\.render\s*\(|hydrateRoot\s*\(/.test(code);
  if (!/export\s+default\b/.test(code) && !rendersItself) {
    let name: string | null = null;
    if (/(?:function|const|let|class)\s+App\b/.test(code)) name = "App";
    else {
      const re =
        /^(?:export\s+)?(?:function\s+([A-Z][\w$]*)\s*\(|(?:const|let)\s+([A-Z][\w$]*)\s*=\s*(?:\(|async\s*\(|[\w$]+\s*=>|memo\(|forwardRef\(|React\.memo\(|lazy\()|class\s+([A-Z][\w$]*)\s+extends\s+(?:React\.)?(?:Pure)?Component)/gm;
      let m: RegExpExecArray | null;
      while ((m = re.exec(code))) name = m[1] || m[2] || m[3];
    }
    if (name) {
      code += `\n\nexport default ${name};\n`;
      if (name !== "App") notes.push(`Rendering <${name} /> (the last component in the snippet).`);
    }
  }

  const relative = [...code.matchAll(/from\s+['"](\.{1,2}\/[^'"]+)['"]/g)].map((m) => m[1]);
  if (relative.length)
    notes.push(
      `This snippet imports ${relative.join(", ")} from another file of a bigger example. Paste that code into this file to run it.`
    );

  return { code: header.length ? header.join("\n") + "\n" + code : code, notes };
}

// ---------- public API ----------

export async function prepareWorkerCode(source: string, lang: SourceLang) {
  let code = source;
  // decorators, namespaces and `using` need the real compiler; everything else only needs its types removed
  if (lang === "ts" && needsCompiler(code)) code = await typescript("transpile", code);
  else if (lang === "ts" || lang === "tsx") code = await strip(code, lang === "tsx" ? ["typescript", "jsx"] : ["typescript"]);
  return rewriteImports(code, resolveBareForWorker);
}

export async function prepareReactCode(source: string, lang: SourceLang, autoFix = true) {
  const fixed = autoFix ? autoFixReact(source) : { code: source, notes: [] };
  const transforms: ("jsx" | "typescript")[] = lang === "ts" || lang === "tsx" ? ["typescript", "jsx"] : ["jsx"];
  const compiled = await strip(fixed.code, transforms);
  return { code: rewriteImports(compiled, resolveBare), notes: fixed.notes };
}

/** Top-level await anywhere in the code, e.g. `console.log(await load())`. Only parses, never runs it. */
function hasTopLevelAwait(code: string) {
  if (!/\bawait\b/.test(code)) return false;
  try {
    new Function(code);
    return false;
  } catch {
    return true;
  }
}

export async function prepareDomScript(source: string, lang: SourceLang) {
  let code = source;
  if (lang === "ts" || lang === "tsx") code = await strip(code, ["typescript"]);
  const isModule = /^\s*(import|export)\s/m.test(code) || hasTopLevelAwait(code);
  return { code: isModule ? rewriteImports(code, resolveBare) : code, isModule };
}

export function langFromFence(lang: string): SourceLang {
  const l = lang.toLowerCase();
  if (l === "ts" || l === "typescript") return "ts";
  if (l === "tsx") return "tsx";
  if (l === "jsx") return "jsx";
  return "js";
}
