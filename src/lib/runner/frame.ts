import { IMPORT_MAP } from "./importmap";

const js = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028|\u2029/g, " ");

function baseStyles(theme: "light" | "dark") {
  const dark = theme === "dark";
  return `
  :root { color-scheme: ${dark ? "dark" : "light"}; }
  html, body { margin: 0; }
  body { font: 15px/1.55 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; padding: 16px;
    background: ${dark ? "#0b1020" : "#ffffff"}; color: ${dark ? "#e2e8f0" : "#0f172a"}; }
  button { font: inherit; cursor: pointer; padding: 6px 12px; border-radius: 8px;
    border: 1px solid ${dark ? "#334155" : "#cbd5e1"}; background: ${dark ? "#1e293b" : "#f8fafc"}; color: inherit; }
  button:hover { border-color: ${dark ? "#64748b" : "#94a3b8"}; }
  input, select, textarea { font: inherit; padding: 6px 10px; border-radius: 8px;
    border: 1px solid ${dark ? "#334155" : "#cbd5e1"}; background: ${dark ? "#0f172a" : "#fff"}; color: inherit; }
  a { color: ${dark ? "#7dd3fc" : "#0369a1"}; }
  ul { padding-left: 20px; }`;
}

function head(runId: string, origin: string, theme: "light" | "dark", css: string, withImportMap: boolean) {
  return `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<script src="${origin}/runner/inspect.js"></script>
<script src="${origin}/runner/console-shim.js"></script>
<script src="${origin}/runner/bridge.js" data-run="${runId}" data-origin="${origin}"></script>
${withImportMap ? `<script type="importmap">${JSON.stringify(IMPORT_MAP)}</script>` : ""}
<style>${baseStyles(theme)}</style>
<style id="user-css">${css.replace(/<\/style/gi, "<\\/style")}</style>`;
}

export interface FrameOptions {
  runId: string;
  origin: string;
  theme: "light" | "dark";
  strictMode?: boolean;
}

/** Document that imports the compiled module and renders its default export. */
export function reactDocument(code: string, css: string, o: FrameOptions) {
  const boot = `
const code = ${js(code)};
const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
try {
  const mod = await import(url);
  const rootEl = document.getElementById("root");
  const App = mod.default;
  if (App === undefined) {
    if (!/createRoot\\s*\\(|ReactDOM\\.render|hydrateRoot/.test(code)) {
      console.info("Nothing to render: export a component, e.g. export default function App() { ... }. Console output above still ran.");
    }
    __lpDone();
  } else {
    const React = await import("react");
    const { createRoot } = await import("react-dom/client");
    const root = createRoot(rootEl, {
      onUncaughtError(error) { __lpReport(error, "Uncaught "); __lpShowError(error); },
      onCaughtError(error) { __lpReport(error, "Caught by an error boundary: "); },
    });
    const el = React.createElement(App);
    root.render(${o.strictMode === false ? "el" : "React.createElement(React.StrictMode, null, el)"});
    __lpDone();
  }
} catch (e) {
  __lpReport(e, "Uncaught ");
  __lpShowError(e);
  __lpDone({ failed: true });
} finally {
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}`;
  return `<!doctype html><html><head>${head(o.runId, o.origin, o.theme, css, true)}</head>
<body><div id="root"></div><script type="module">${boot.replace(/<\/script/gi, "<\\/script")}</script></body></html>`;
}

/** Plain HTML + CSS + JS page (DOM lessons and the HTML playground). */
export function webDocument(html: string, css: string, script: { code: string; isModule: boolean } | null, o: FrameOptions) {
  const s = script
    ? `<script${script.isModule ? ' type="module"' : ""}>${script.code.replace(/<\/script/gi, "<\\/script")}
${script.isModule ? "" : ""}</script>`
    : "";
  const done = `<script>window.addEventListener("load", function () { __lpDone(); });</script>`;
  const isFullDoc = /<html[\s>]|<head[\s>]|<body[\s>]/i.test(html);
  if (isFullDoc) {
    const h = head(o.runId, o.origin, o.theme, css, true);
    let doc = html;
    if (/<head[^>]*>/i.test(doc)) doc = doc.replace(/<head[^>]*>/i, (m) => `${m}${h}`);
    else doc = doc.replace(/<html[^>]*>/i, (m) => `${m}<head>${h}</head>`);
    if (/<\/body>/i.test(doc)) doc = doc.replace(/<\/body>/i, `${s}${done}</body>`);
    else doc += s + done;
    return doc;
  }
  return `<!doctype html><html><head>${head(o.runId, o.origin, o.theme, css, true)}</head>
<body>${html}${s}${done}</body></html>`;
}
