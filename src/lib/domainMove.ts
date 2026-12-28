/**
 * The site moved from learning.abhaydarji.com to learninglab.abhaydarji.com. Progress lives in localStorage,
 * which browsers keep per address, so a plain redirect would lose it.
 *
 * This script runs in <head>, before React reads localStorage:
 * - On the old address it loads the logo from the new one. Only if that works does it send the reader there,
 *   to the same page, with their progress in the part after "#" (which is never sent to a server).
 * - On the new address it adds that progress to what is already there and cleans the address bar.
 *
 * Remove it when nobody visits the old address any more.
 */
const OLD_HOST = "learning.abhaydarji.com";

function move(oldHost: string, newOrigin: string) {
  const P = "learning-lab:progress:v1";
  const G = "learning-lab:playground:v1";
  const MARK = "#lab-move=";
  type Num = Record<string, number>;
  type Any = Record<string, unknown>;
  const isObj = (x: unknown): x is Any => !!x && typeof x === "object" && !Array.isArray(x);
  const parse = (s: unknown): Any => {
    try {
      const v: unknown = JSON.parse(s as string);
      return isObj(v) ? v : {};
    } catch {
      return {};
    }
  };
  try {
    const hash = location.hash;
    const moved = hash.startsWith(MARK);
    if (location.hostname === oldHost) {
      if (moved) return; // the new address sent us back: stay, or it would never end
      const probe = new Image();
      probe.onload = () => {
        const data = { p: localStorage.getItem(P), g: localStorage.getItem(G), t: localStorage.getItem("theme"), h: hash };
        location.replace(newOrigin + location.pathname + location.search + MARK + encodeURIComponent(JSON.stringify(data)));
      };
      probe.src = `${newOrigin}/brand/icon-192.png?move`;
      return;
    }
    if (!moved) return;
    const data = parse(decodeURIComponent(hash.slice(MARK.length)));
    const back = typeof data.h === "string" && data.h.startsWith("#") ? data.h : "";
    history.replaceState(null, "", location.pathname + location.search + back);

    const theirs = parse(data.p);
    if (theirs.v === 1) {
      const mine = parse(localStorage.getItem(P));
      const nums = (x: unknown): Num => Object.fromEntries(Object.entries(isObj(x) ? x : {}).filter((e): e is [string, number] => typeof e[1] === "number"));
      const days = (x: unknown) => (Array.isArray(x) ? x.filter((d) => /^\d{4}-\d\d-\d\d$/.test(d)) : []);
      const cards: Record<string, Any> = {};
      for (const from of [theirs.cards, mine.cards])
        for (const [id, c] of Object.entries(isObj(from) ? from : {}))
          if (isObj(c) && ["box", "due", "reviews", "last"].every((k) => typeof c[k] === "number") && !((cards[id]?.last as number) > (c.last as number))) cards[id] = c;
      const l = theirs.last;
      const last = isObj(l) && ["key", "href", "title", "course", "track"].every((k) => typeof l[k] === "string") && /^\/[^/\\]/.test(l.href as string) ? l : null;
      const merged = {
        v: 1,
        completed: { ...nums(theirs.completed), ...nums(mine.completed) },
        visited: { ...nums(theirs.visited), ...nums(mine.visited) },
        last: mine.last ?? last,
        cards,
        days: [...new Set([...days(theirs.days), ...days(mine.days)])].sort().slice(-400),
      };
      localStorage.setItem(P, JSON.stringify(merged));
    }
    const isCode = (x: unknown) => isObj(x) && typeof x.mode === "string" && typeof x.code === "string";
    const draft = parse(data.g);
    if (!localStorage.getItem(G) && isCode(draft.current) && Object.values(isObj(draft.drafts) ? draft.drafts : {}).every(isCode)) localStorage.setItem(G, data.g as string);
    if (!localStorage.getItem("theme") && (data.t === "light" || data.t === "dark")) localStorage.setItem("theme", data.t);
  } catch {
    /* storage blocked: the page works without it */
  }
}

export const domainMoveScript = (siteUrl: string) => `(${move.toString()})(${JSON.stringify(OLD_HOST)},${JSON.stringify(new URL(siteUrl).origin)})`;
