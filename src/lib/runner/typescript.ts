// Client for public/runner/ts-worker.js: the real TypeScript compiler, shared by every editor on the page.

export type TsLang = "ts" | "tsx" | "js" | "jsx";

export interface TsDiagnostic {
  from: number;
  to: number;
  line: number;
  column: number;
  code: number;
  severity: "error" | "warning";
  message: string;
}
export interface TsCheckResult {
  diagnostics: TsDiagnostic[];
  /** answers to `// ^?` comments */
  queries: { line: number; text: string }[];
  /** imported packages whose types are not available here (treated as `any`) */
  untyped: string[];
}
export interface TsHover {
  from: number;
  to: number;
  text: string;
  docs: string;
}
export interface TsCompletion {
  label: string;
  kind: string;
  sort: string;
}

interface Ops {
  check: { args: [code: string, lang: TsLang]; result: TsCheckResult };
  hover: { args: [code: string, lang: TsLang, pos: number]; result: TsHover | null };
  complete: { args: [code: string, lang: TsLang, pos: number]; result: TsCompletion[] };
  emit: { args: [code: string, lang: TsLang]; result: { js: string; dts: string } };
  transpile: { args: [code: string]; result: string };
}

type Waiting = { resolve: (value: never) => void; reject: (error: Error) => void };

let worker: Worker | null = null;
let seq = 0;
const waiting = new Map<number, Waiting>();

function failAll(message: string) {
  for (const w of waiting.values()) w.reject(new Error(message));
  waiting.clear();
  worker?.terminate();
  worker = null;
}

function getWorker() {
  if (worker) return worker;
  worker = new Worker("/runner/ts-worker.js");
  worker.onmessage = (ev: MessageEvent<{ id: number; result?: { value: never }; error?: string }>) => {
    const { id, result, error } = ev.data;
    const w = waiting.get(id);
    if (!w) return;
    waiting.delete(id);
    if (result) w.resolve(result.value);
    else w.reject(new Error(error ?? "The type checker failed"));
  };
  worker.onerror = (ev) => {
    ev.preventDefault();
    failAll(ev.message || "The type checker could not be loaded");
  };
  return worker;
}

export function typescript<K extends keyof Ops>(op: K, ...args: Ops[K]["args"]): Promise<Ops[K]["result"]> {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    waiting.set(id, { resolve, reject });
    getWorker().postMessage({ id, op, args });
  });
}

/** Syntax the light-weight compiler cannot handle: decorators, namespaces with code, `using`, `accessor`.
 *  Same expression as NEEDS_COMPILER in public/runner/ts-check.js. */
const NEEDS_COMPILER =
  /^\s*@[A-Za-z_]\w*[\s(.]|^\s*(?:export\s+)?(?:declare\s+)?namespace\s+\w|^\s*(?:await\s+)?using\s+\w+\s*=|^\s*(?:static\s+|private\s+|public\s+)*accessor\s+\w/m;
export const needsCompiler = (code: string) => NEEDS_COMPILER.test(code);
