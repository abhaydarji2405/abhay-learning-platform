// TypeScript in a classic worker: type checking, hovers, completions and emit for the playground and
// the lessons. The compiler (about 9 MB, 1.7 MB compressed) is loaded once, on first use.
// Request:  { id, op: "check" | "hover" | "complete" | "emit" | "transpile", args: [...] }
// Response: { id, result } or { id, error }
"use strict";

let ready = null;

function start() {
  ready ??= (async () => {
    const libs = fetch("/runner/typescript/libs.json").then((r) => {
      if (!r.ok) throw new Error(`Could not load the type definitions (${r.status})`);
      return r.json();
    });
    importScripts("/runner/typescript/typescript.js", "/runner/ts-check.js");
    return self.__lpCreateTsChecker(self.ts, await libs);
  })();
  return ready;
}

self.onmessage = async (ev) => {
  const { id, op, args } = ev.data;
  try {
    const checker = await start();
    self.postMessage({ id, result: { version: checker.version, value: checker[op](...args) } });
  } catch (e) {
    if (op !== "check") ready = ready && (await ready.catch(() => null)) ? ready : null;
    self.postMessage({ id, error: e instanceof Error ? e.message : String(e) });
  }
};
