"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** One statement's result, as sent by public/runner/sql-worker.js. */
export interface SqlResult {
  sql: string;
  line: number;
  tag: string;
  fields: { name: string; numeric: boolean }[];
  rows: (string | null)[][];
  /** rows the statement returned (only the first 500 are sent) */
  total: number;
  notices: string[];
  error: { message: string; code: string; detail: string; hint: string; where: string; line: number | null } | null;
  ms: number;
}

export type SqlStatus = "idle" | "starting" | "running" | "done" | "stopped";

type Listener = (msg: { type: string; [k: string]: unknown }) => void;

/* ---------- one shared worker per tab ---------- */

const WATCHDOG_MS = 15000;
let worker: Worker | null = null;
let warm = false;
let lastPong = 0;
let watchdog: number | null = null;
const listeners = new Map<string, Listener>();

function killWorker(reason: string) {
  if (watchdog !== null) window.clearInterval(watchdog);
  watchdog = null;
  worker?.terminate();
  worker = null;
  warm = false;
  for (const [id, l] of listeners) l({ type: "fatal", id, message: reason });
  listeners.clear();
}

function getWorker() {
  if (worker) return worker;
  const w = new Worker("/runner/sql-worker.js", { type: "module", name: "postgres" });
  w.onmessage = (ev: MessageEvent) => {
    const d = ev.data || {};
    lastPong = performance.now();
    if (d.type === "done") warm = true;
    if (d.id && listeners.has(d.id)) listeners.get(d.id)!(d);
  };
  w.onerror = (ev) => {
    ev.preventDefault();
    killWorker(ev.message || "The database engine crashed.");
  };
  lastPong = performance.now();
  watchdog = window.setInterval(() => {
    if (!listeners.size) return; // idle: nothing to watch
    if (performance.now() - lastPong > WATCHDOG_MS) {
      killWorker(
        `Stopped after ${WATCHDOG_MS / 1000}s without a response. The query may never finish (for example a recursive query with no end), or it is too heavy for the in-browser database.`
      );
      return;
    }
    w.postMessage({ type: "ping" });
  }, 1000);
  worker = w;
  return w;
}

/** True once PostgreSQL has started in this tab (later runs are fast). */
export const sqlEngineWarm = () => warm;

/* ---------- hook ---------- */

export function useSqlRunner() {
  const [results, setResults] = useState<SqlResult[]>([]);
  const [status, setStatus] = useState<SqlStatus>("idle");
  const [fatal, setFatal] = useState<string | null>(null);
  const [duration, setDuration] = useState<number | null>(null);
  const [firstStart, setFirstStart] = useState(false);
  const idRef = useRef<string | null>(null);

  useEffect(
    () => () => {
      if (idRef.current) listeners.delete(idRef.current);
    },
    []
  );

  const run = useCallback((code: string) => {
    if (idRef.current) listeners.delete(idRef.current);
    const id = `q${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    idRef.current = id;
    setResults([]);
    setFatal(null);
    setDuration(null);
    setFirstStart(!warm);
    setStatus("starting");
    const batch: SqlResult[] = [];
    let raf: number | null = null;
    const flush = () => {
      raf = null;
      setResults([...batch]);
    };
    listeners.set(id, (m) => {
      if (idRef.current !== id) return;
      if (m.type === "phase") setStatus(m.phase === "running" ? "running" : "starting");
      else if (m.type === "result") {
        batch.push(m.result as SqlResult);
        if (raf === null) raf = requestAnimationFrame(flush);
      } else if (m.type === "done") {
        if (raf !== null) cancelAnimationFrame(raf);
        flush();
        setDuration(m.ms as number);
        setStatus("done");
        listeners.delete(id);
      } else if (m.type === "fatal") {
        if (raf !== null) cancelAnimationFrame(raf);
        flush();
        setFatal(String(m.message));
        setStatus("stopped");
        listeners.delete(id);
      }
    });
    const w = getWorker();
    lastPong = performance.now(); // the watchdog only counts silence while a run is active
    w.postMessage({ type: "run", id, code });
  }, []);

  const stop = useCallback(() => {
    if (!idRef.current || !listeners.has(idRef.current)) return;
    killWorker("Stopped.");
  }, []);

  const clear = useCallback(() => {
    setResults([]);
    setFatal(null);
    setDuration(null);
    setStatus("idle");
  }, []);

  return { results, status, fatal, duration, firstStart, run, stop, clear };
}
