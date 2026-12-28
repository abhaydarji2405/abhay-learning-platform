"use client";

/** Client of public/runner/py-worker.js: one shared Python per tab, kept warm between runs. */

type Handlers = {
  onStart: () => void;
  onText: (stream: "out" | "err", text: string) => void;
  onDone: (error: string | null, ms: number) => void;
  /** the engine was stopped or crashed */
  onFatal: (message: string) => void;
};

const WATCHDOG_MS = 10_000;
let worker: Worker | null = null;
let warm = false;
let current: { id: string; handlers: Handlers; startedAt: number } | null = null;
let lastPong = 0;
let watchdog: number | null = null;

export const pythonWarm = () => warm;

function kill(message: string | null) {
  if (watchdog !== null) window.clearInterval(watchdog);
  watchdog = null;
  worker?.terminate();
  worker = null;
  warm = false;
  const run = current;
  current = null;
  if (message !== null) run?.handlers.onFatal(message);
}

function getWorker() {
  if (worker) return worker;
  const w = new Worker("/runner/py-worker.js", { type: "module", name: "python" });
  w.onmessage = (ev: MessageEvent) => {
    const d = ev.data || {};
    lastPong = performance.now();
    if (d.type === "ready") warm = true;
    else if (d.type === "fatal") kill(d.message);
    if (!current || d.id !== current.id) return;
    if (d.type === "started") {
      current.startedAt = performance.now();
      current.handlers.onStart();
    } else if (d.type === "text") current.handlers.onText(d.stream, d.text);
    else if (d.type === "done") {
      const { handlers } = current;
      current = null;
      handlers.onDone(d.error, d.ms);
    }
  };
  w.onerror = (ev) => {
    ev.preventDefault();
    kill(ev.message || "Python crashed.");
  };
  watchdog = window.setInterval(() => {
    if (!current?.startedAt) return; // still loading, or idle
    if (performance.now() - Math.max(lastPong, current.startedAt) > WATCHDOG_MS) {
      kill(`Stopped after ${WATCHDOG_MS / 1000}s: the program never gave control back (an endless loop or a very heavy calculation).`);
      return;
    }
    w.postMessage({ type: "ping" });
  }, 1000);
  worker = w;
  return w;
}

export function runPython(code: string, handlers: Handlers) {
  if (current) kill("Stopped, because another example was started."); // one Python per tab
  const id = Math.random().toString(36).slice(2);
  current = { id, handlers, startedAt: 0 };
  getWorker().postMessage({ type: "run", id, code });
  return () => {
    if (current?.id === id) kill(null);
  };
}
