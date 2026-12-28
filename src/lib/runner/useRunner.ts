"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RuntimeKind } from "@/lib/content/types";
import { reactDocument, webDocument } from "./frame";
import { pythonWarm, runPython } from "./python";
import { CompileError, prepareDomScript, prepareReactCode, prepareWorkerCode, type SourceLang } from "./transform";

export type LogLevel = "log" | "info" | "warn" | "error" | "debug" | "group" | "hint" | "system";
export interface LogEntry {
  id: number;
  level: LogLevel;
  text: string;
}
export type RunStatus = "idle" | "compiling" | "running" | "done" | "stopped";

export interface RunRequest {
  runtime: RuntimeKind;
  lang: SourceLang | "html" | "python";
  code: string;
  css?: string;
  html?: string;
  strictMode?: boolean;
  autoFix?: boolean;
}

const MAX_LOGS = 800;
const WATCHDOG_MS = 3000;

let seq = 0;

function currentTheme(): "light" | "dark" {
  if (typeof document === "undefined") return "dark";
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

export function useRunner() {
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [status, setStatus] = useState<RunStatus>("idle");
  const [timers, setTimers] = useState(0);
  const [duration, setDuration] = useState<number | null>(null);
  const [frame, setFrame] = useState<{ doc: string; key: string } | null>(null);
  const [frameHeight, setFrameHeight] = useState<number | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const watchdogRef = useRef<number | null>(null);
  const lastPongRef = useRef(0);
  const runIdRef = useRef("");
  const stopPythonRef = useRef<(() => void) | null>(null);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const bufferRef = useRef<LogEntry[]>([]);
  const flushRef = useRef<number | null>(null);
  const droppedRef = useRef(0);

  const flush = useCallback(() => {
    flushRef.current = null;
    const batch = bufferRef.current;
    bufferRef.current = [];
    if (!batch.length) return;
    setLogs((prev) => {
      let next = prev;
      for (const e of batch) {
        if (e.level === ("clear" as LogLevel)) next = [];
        else next = next === prev ? [...prev, e] : (next.push(e), next);
      }
      if (next.length > MAX_LOGS) {
        droppedRef.current += next.length - MAX_LOGS;
        next = next.slice(next.length - MAX_LOGS);
      }
      return next;
    });
  }, []);

  const push = useCallback(
    (level: LogLevel, text: string) => {
      bufferRef.current.push({ id: ++seq, level, text });
      if (flushRef.current === null) flushRef.current = requestAnimationFrame(flush);
    },
    [flush]
  );

  /** show buffered output now, so that it never appears after "finished" */
  const flushNow = useCallback(() => {
    if (flushRef.current !== null) cancelAnimationFrame(flushRef.current);
    flush();
  }, [flush]);

  const killWorker = useCallback(() => {
    if (watchdogRef.current !== null) window.clearInterval(watchdogRef.current);
    watchdogRef.current = null;
    workerRef.current?.terminate();
    workerRef.current = null;
    stopPythonRef.current?.();
    stopPythonRef.current = null;
    setTimers(0);
  }, []);

  const stop = useCallback(() => {
    const hadWorker = !!workerRef.current || !!stopPythonRef.current;
    killWorker();
    if (frame) setFrame(null);
    if (hadWorker || frame) {
      push("system", "Stopped.");
      setStatus("stopped");
    }
  }, [frame, killWorker, push]);

  const clear = useCallback(() => {
    bufferRef.current = [];
    droppedRef.current = 0;
    setLogs([]);
  }, []);

  // messages from preview frames
  useEffect(() => {
    function onMessage(ev: MessageEvent) {
      const d = ev.data;
      if (!d || d.__lp !== true || d.runId !== runIdRef.current) return;
      if (frameRef.current && ev.source !== frameRef.current.contentWindow) return;
      if (d.type === "console") push(d.level, d.text);
      else if (d.type === "status" && d.phase === "done") setStatus("done");
      else if (d.type === "size" && typeof d.height === "number") setFrameHeight(d.height);
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [push]);

  useEffect(() => () => killWorker(), [killWorker]);

  const run = useCallback(
    async (req: RunRequest) => {
      killWorker();
      clear();
      setDuration(null);
      setFrameHeight(null);
      const runId = `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
      runIdRef.current = runId;
      setStatus("compiling");
      const origin = window.location.origin;
      try {
        if (req.runtime === "python") {
          setFrame(null);
          if (!pythonWarm()) push("system", "Starting Python (about 6 MB, only the first time)…");
          // print() sends pieces of lines: show whole lines
          const rest = { out: "", err: "" };
          const emit = (stream: "out" | "err", text: string, last = false) => {
            const lines = (rest[stream] + text).split("\n");
            rest[stream] = last ? "" : lines.pop()!;
            const block = lines.join("\n");
            if (block || (!last && lines.length)) push(stream === "out" ? "log" : "warn", block);
          };
          const finish = () => {
            stopPythonRef.current = null;
            for (const s of ["out", "err"] as const) if (rest[s]) emit(s, "", true);
          };
          stopPythonRef.current = runPython(req.code, {
            onStart: () => setStatus("running"),
            onText: emit,
            onDone: (error, ms) => {
              finish();
              if (error) push("error", error);
              flushNow();
              setDuration(ms);
              setStatus("done");
            },
            onFatal: (message) => {
              finish();
              push("error", message);
              setStatus("stopped");
            },
          });
          return;
        }
        if (req.lang === "python") throw new Error("Python code needs the Python runtime.");
        if (req.runtime === "js") {
          setFrame(null);
          const code = await prepareWorkerCode(req.code, req.lang === "html" ? "js" : req.lang);
          const worker = new Worker("/runner/js-worker.js");
          workerRef.current = worker;
          lastPongRef.current = performance.now();
          worker.onmessage = (ev: MessageEvent) => {
            const d = ev.data || {};
            if (workerRef.current !== worker) return;
            if (d.type === "pong") lastPongRef.current = performance.now();
            else if (d.type === "console") push(d.level, d.text);
            else if (d.type === "status") {
              if (typeof d.timers === "number") setTimers(d.timers);
              if (d.phase === "done") {
                flushNow();
                setDuration(d.ms);
                setStatus("done");
              }
            } else if (d.type === "ready") {
              lastPongRef.current = performance.now();
            }
          };
          worker.onerror = (ev) => {
            ev.preventDefault();
            push("error", ev.message || "The worker crashed.");
          };
          watchdogRef.current = window.setInterval(() => {
            if (!workerRef.current) return;
            if (performance.now() - lastPongRef.current > WATCHDOG_MS) {
              killWorker();
              push(
                "error",
                `Stopped after ${WATCHDOG_MS / 1000}s: the code never gave control back (an infinite loop or a very heavy calculation).`
              );
              setStatus("stopped");
              return;
            }
            workerRef.current.postMessage({ type: "ping" });
          }, 500);
          setStatus("running");
          worker.postMessage({ type: "run", code });
          return;
        }

        const theme = currentTheme();
        if (req.runtime === "react") {
          const { code, notes } = await prepareReactCode(req.code, req.lang === "html" ? "jsx" : req.lang, req.autoFix !== false);
          notes.forEach((n) => push("system", n));
          setFrame({ key: runId, doc: reactDocument(code, req.css ?? "", { runId, origin, theme, strictMode: req.strictMode }) });
        } else {
          let script: { code: string; isModule: boolean } | null = null;
          let html = req.html ?? "";
          if (req.lang === "html") html = req.code;
          else if (req.code.trim()) script = await prepareDomScript(req.code, req.lang);
          setFrame({ key: runId, doc: webDocument(html, req.css ?? "", script, { runId, origin, theme }) });
        }
        setStatus("running");
      } catch (e) {
        if (e instanceof CompileError) {
          push("error", `SyntaxError: ${e.message}${e.line ? ` (line ${e.line}${e.column ? `:${e.column}` : ""})` : ""}`);
        } else {
          push("error", e instanceof Error ? `${e.name}: ${e.message}` : String(e));
        }
        setStatus("done");
      }
    },
    [clear, flushNow, killWorker, push]
  );

  return { logs, status, timers, duration, frame, frameRef, frameHeight, run, stop, clear };
}
