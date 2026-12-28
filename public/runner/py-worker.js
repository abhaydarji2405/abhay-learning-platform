// Python runner: one module worker per tab keeps CPython (Pyodide) warm. Each run gets a clean
// namespace and an empty folder. An endless loop blocks this worker; the page then replaces it.
import { loadPyodide } from "./pyodide/pyodide.mjs";
import { createPython } from "./py-engine.js";

const ready = createPython(loadPyodide, { indexURL: new URL("./pyodide/", import.meta.url).href });
ready.then(
  (py) => self.postMessage({ type: "ready", version: py.version }),
  (e) => self.postMessage({ type: "fatal", message: `Python could not start: ${e?.message ?? e}` })
);

let queue = Promise.resolve();
self.onmessage = (ev) => {
  const d = ev.data || {};
  if (d.type === "ping") return self.postMessage({ type: "pong" });
  if (d.type !== "run") return;
  queue = queue.then(async () => {
    try {
      const py = await ready;
      self.postMessage({ type: "started", id: d.id });
      const t0 = performance.now();
      let sent = 0;
      const error = await py.run(d.code, (stream, text) => {
        sent += text.length;
        if (sent < 400_000) self.postMessage({ type: "text", id: d.id, stream, text });
      });
      self.postMessage({ type: "done", id: d.id, error, ms: performance.now() - t0 });
    } catch (e) {
      self.postMessage({ type: "done", id: d.id, error: String(e?.message ?? e), ms: 0 });
    }
  });
};
