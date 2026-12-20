"use client";

import { useSyncExternalStore } from "react";

export type Grade = "again" | "hard" | "good" | "easy";

export interface CardState {
  box: number; // 0..5 (Leitner box)
  due: number; // epoch ms
  reviews: number;
  last: number;
}

export interface LastVisit {
  key: string;
  href: string;
  title: string;
  course: string;
  track: string;
  at: number;
}

export interface ProgressState {
  v: 1;
  completed: Record<string, number>;
  visited: Record<string, number>;
  last: LastVisit | null;
  cards: Record<string, CardState>;
  days: string[];
}

const KEY = "learning-lab:progress:v1";
const EMPTY: ProgressState = { v: 1, completed: {}, visited: {}, last: null, cards: {}, days: [] };
const DAY = 86_400_000;
const INTERVALS = [0, 1, 3, 7, 16, 35]; // days per box

let state: ProgressState = EMPTY;
let loaded = false;
const listeners = new Set<() => void>();

function read(): ProgressState {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw) as ProgressState;
    return { ...EMPTY, ...parsed };
  } catch {
    return EMPTY;
  }
}

function ensure() {
  if (!loaded && typeof window !== "undefined") {
    state = read();
    loaded = true;
    window.addEventListener("storage", (e) => {
      if (e.key === KEY) {
        state = read();
        listeners.forEach((l) => l());
      }
    });
  }
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function commit(next: ProgressState) {
  const t = today();
  if (next.days[next.days.length - 1] !== t) next = { ...next, days: [...next.days, t].slice(-400) };
  state = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* storage full or blocked */
  }
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void) {
  ensure();
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function getSnapshot() {
  ensure();
  return state;
}

function getServerSnapshot() {
  return EMPTY;
}

export function useProgress() {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

const noopSubscribe = () => () => {};

/** current time, refreshed every 30 s; 0 during prerender so server and client markup match */
let nowValue = 0;
function subscribeNow(cb: () => void) {
  nowValue = Date.now();
  const id = setInterval(() => {
    nowValue = Date.now();
    cb();
  }, 30_000);
  return () => clearInterval(id);
}
export function useNow() {
  return useSyncExternalStore(
    subscribeNow,
    () => nowValue || (nowValue = Date.now()),
    () => 0
  );
}
/** true after hydration; lets UI avoid showing "0%" flashes before local data is read */
export function useHydrated() {
  return useSyncExternalStore(noopSubscribe, () => true, () => false);
}

export const progress = {
  setComplete(key: string, done: boolean) {
    ensure();
    const completed = { ...state.completed };
    if (done) completed[key] = Date.now();
    else delete completed[key];
    commit({ ...state, completed });
  },
  visit(v: Omit<LastVisit, "at">) {
    ensure();
    commit({ ...state, last: { ...v, at: Date.now() }, visited: { ...state.visited, [v.key]: Date.now() } });
  },
  grade(id: string, grade: Grade) {
    ensure();
    const prev = state.cards[id] ?? { box: 0, due: 0, reviews: 0, last: 0 };
    let box = prev.box;
    if (grade === "again") box = 0;
    else if (grade === "hard") box = Math.max(1, box);
    else if (grade === "good") box = Math.min(5, box + 1);
    else box = Math.min(5, box + 2);
    const now = Date.now();
    const due = grade === "again" ? now + 10 * 60_000 : now + INTERVALS[box] * DAY;
    commit({ ...state, cards: { ...state.cards, [id]: { box, due, reviews: prev.reviews + 1, last: now } } });
  },
  exportJson() {
    ensure();
    return JSON.stringify(state, null, 2);
  },
  importJson(json: string) {
    const parsed = JSON.parse(json) as ProgressState;
    if (parsed.v !== 1 || typeof parsed.completed !== "object") throw new Error("This is not a progress backup file.");
    commit({ ...EMPTY, ...parsed });
  },
  reset() {
    commit({ ...EMPTY, days: [] });
  },
};

export function streak(days: string[]) {
  if (!days.length) return 0;
  const set = new Set(days);
  let n = 0;
  const d = new Date();
  // today counts if active; otherwise start from yesterday
  if (!set.has(fmt(d))) d.setDate(d.getDate() - 1);
  while (set.has(fmt(d))) {
    n++;
    d.setDate(d.getDate() - 1);
  }
  return n;
}

function fmt(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function mastered(card?: CardState) {
  return !!card && card.box >= 3;
}
