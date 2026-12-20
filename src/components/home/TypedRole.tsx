"use client";

import { useEffect, useState } from "react";
import { useReducedMotion } from "motion/react";

/** Mono line with a lime bar that types and erases each phrase, like the role line on abhaydarji.com. */
export function TypedRole({ phrases }: { phrases: string[] }) {
  const reduced = useReducedMotion() ?? false;
  const [state, setState] = useState({ i: 0, n: 0, deleting: false });

  useEffect(() => {
    if (reduced) return;
    const full = phrases[state.i];
    const done = !state.deleting && state.n === full.length;
    const empty = state.deleting && state.n === 0;
    const delay = done ? 1900 : empty ? 300 : state.deleting ? 28 : 55;
    const t = setTimeout(() => {
      setState((s) => {
        if (done) return { ...s, deleting: true };
        if (empty) return { i: (s.i + 1) % phrases.length, n: 0, deleting: false };
        return { ...s, n: s.n + (s.deleting ? -1 : 1) };
      });
    }, delay);
    return () => clearTimeout(t);
  }, [state, phrases, reduced]);

  const text = reduced ? phrases[0] : phrases[state.i].slice(0, state.n);
  return (
    <p className="flex items-center gap-3.5 font-mono text-[clamp(.85rem,2.2vw,1.05rem)] text-fg">
      <span className="h-[1.4em] w-[3px] flex-none rounded-sm bg-brand-fill" />
      <span>
        <span className="text-brand">{text}</span>
        <span aria-hidden className="ml-px inline-block h-[1.05em] w-[0.55em] translate-y-[3px] animate-[pulse-dot_1s_steps(2)_infinite] bg-brand-fill/70" />
      </span>
      <span className="sr-only">{phrases.join(", ")}</span>
    </p>
  );
}
