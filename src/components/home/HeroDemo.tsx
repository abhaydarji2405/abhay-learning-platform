"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Play } from "lucide-react";

const DEMOS = [
  {
    file: "closures.js",
    code: `function counter() {
  let count = 0;          // lives in the backpack
  return () => ++count;
}

const next = counter();
next(); next();
console.log(next());`,
    output: ["3"],
    note: "Closures remember their variables",
  },
  {
    file: "event-loop.js",
    code: `console.log("start");
setTimeout(() => console.log("timeout"), 0);
Promise.resolve().then(() => console.log("promise"));
console.log("end");`,
    output: ["start", "end", "promise", "timeout"],
    note: "Microtasks run before timers",
  },
  {
    file: "cartSlice.js",
    code: `const cart = createSlice({
  name: "cart",
  initialState: { items: [] },
  reducers: {
    added: (s, a) => { s.items.push(a.payload) },
  },
});
store.dispatch(cart.actions.added("Mug"));
console.log(store.getState().cart.items);`,
    output: ["[ 'Mug' ]"],
    note: "Redux flow: dispatch → reducer → state",
  },
  {
    file: "payment.ts",
    code: `type Payment =
  | { method: "card"; last4: string }
  | { method: "paypal"; email: string };

function label(p: Payment) {
  if (p.method === "card") return p.last4;
  return p.last4;   // only cards have this
}`,
    output: ["Property 'last4' does not exist on", "type '{ method: \"paypal\"; … }'."],
    note: "TypeScript finds the bug before you run",
  },
  {
    file: "shapes.py",
    code: `from dataclasses import dataclass

@dataclass
class Point:
    x: int
    y: int

print(Point(2, 3))
print(Point(2, 3) == Point(2, 3))`,
    output: ["Point(x=2, y=3)", "True"],
    note: "Real Python, right in your browser",
  },
  {
    file: "main.py",
    code: `app = FastAPI()

class Item(BaseModel):
    price: float = Field(gt=0)

@app.post("/items", status_code=201)
def create(item: Item):
    return item`,
    output: ['POST {"price": 9.5}  201 Created', 'POST {"price": -1}   422 greater than 0'],
    note: "FastAPI checks the data for you",
  },
  {
    file: "orders.sql",
    code: `SELECT status, count(*) AS orders
FROM orders
GROUP BY status
ORDER BY orders DESC, status
LIMIT 2;`,
    output: ["  status   | orders", " delivered |     17", " paid      |      3"],
    note: "SQL runs on real PostgreSQL",
  },
];

export function HeroDemo() {
  const [i, setI] = useState(0);
  // typing progress is tagged with the demo index, so switching demos starts from zero without an effect reset
  const [typedState, setTyped] = useState({ i: 0, n: 0 });
  const [outFor, setShowOut] = useState(-1);
  const reduced = useReducedMotion() ?? false;
  const demo = DEMOS[i];
  const typed = reduced ? demo.code.length : typedState.i === i ? typedState.n : 0;
  const showOut = reduced || outFor === i;

  useEffect(() => {
    if (reduced) {
      const t = setTimeout(() => setI((x) => (x + 1) % DEMOS.length), 6000);
      return () => clearTimeout(t);
    }
    let n = 0;
    const iv = setInterval(() => {
      n += 2;
      setTyped({ i, n });
      if (n >= demo.code.length) {
        clearInterval(iv);
        setTimeout(() => setShowOut(i), 350);
      }
    }, 22);
    const next = setTimeout(() => setI((x) => (x + 1) % DEMOS.length), demo.code.length * 11 + 4200);
    return () => {
      clearInterval(iv);
      clearTimeout(next);
    };
  }, [i, demo.code.length, reduced]);

  return (
    <div className="relative">
      <div className="panel relative">
        <div className="panel-bar">
          <span className="size-[9px] rounded-full bg-[#ff5f57]" />
          <span className="size-[9px] rounded-full bg-[#febc2e]" />
          <span className="size-[9px] rounded-full bg-[#28c840]" />
          <AnimatePresence mode="wait">
            <motion.span
              key={demo.file}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              className="ml-2 min-w-0 truncate font-mono text-[0.72rem] text-mute-2"
            >
              ~/learning-lab/{demo.file}
            </motion.span>
          </AnimatePresence>
          <span className="chip chip-accent ml-auto !py-1">
            <Play size={11} fill="currentColor" /> Run
          </span>
        </div>
        <pre className="h-[236px] overflow-hidden px-6 py-5 font-mono text-[13px] leading-[1.75] text-fg">
          <code>
            {demo.code.slice(0, typed)}
            <span className="ml-px inline-block h-4 w-[7px] translate-y-[3px] animate-[pulse-dot_1s_steps(2)_infinite] bg-brand-fill" />
          </code>
        </pre>
        <div className="h-[124px] border-t border-line bg-surface-2/50 px-6 py-3.5 font-mono text-[12.5px]">
          <p className="mb-1.5 text-[10.5px] uppercase tracking-[0.18em] text-mute-2">Console</p>
          <AnimatePresence>
            {showOut &&
              demo.output.map((line, k) => (
                <motion.p
                  key={`${i}-${k}`}
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: k * 0.12 }}
                  className="whitespace-pre text-brand"
                >
                  <span className="mr-2 text-mute-2">›</span>
                  {line}
                </motion.p>
              ))}
          </AnimatePresence>
        </div>
      </div>
      <AnimatePresence mode="wait">
        <motion.div
          key={demo.note}
          initial={{ opacity: 0, y: 10, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
          className="glass absolute -bottom-5 -left-4 flex items-center rounded-full border border-line px-4 py-2.5 font-mono text-[12px] text-fg shadow-[var(--shadow)] sm:-left-8"
        >
          <span className="pulse-dot mr-3" />
          {demo.note}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

export function CountUp({ to, suffix = "" }: { to: number; suffix?: string }) {
  const [n, setN] = useState(0);
  const reduced = useReducedMotion() ?? false;
  useEffect(() => {
    if (reduced) return;
    const start = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / 1400);
      setN(Math.round(to * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to, reduced]);
  return (
    <span className="tabular-nums">
      {(reduced ? to : n).toLocaleString()}
      {suffix}
    </span>
  );
}
