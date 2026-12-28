/**
 * The subject map on the home page. Every track is a line, every course a stop.
 *
 * Each line is a list of corner points, drawn once for wide screens and once for phones. The first point is
 * the badge, stops are spread evenly over the rest unless `stops` places them. Lines cross where the subjects really meet: FastAPI runs
 * through Python, databases and API standards to EC2. A track without a layout still gets a button under the map.
 */
export type Point = [number, number];
export type MapSize = "wide" | "tall";
type Side = "below" | "right";

export interface LineLayout {
  /** Shorter name for the map label. */
  label?: string;
  side: Side;
  wide: Point[];
  tall: Point[];
  /** Distance of each stop from the badge, to land on a crossing. Ignored when the number of courses changes. */
  stops?: Partial<Record<MapSize, number[]>>;
  /** Subjects that go well after this one. */
  next: string[];
}

export const MAP: Record<MapSize, { w: number; h: number; from: number }> = {
  wide: { w: 760, h: 630, from: 74 },
  tall: { w: 360, h: 492, from: 46 },
};

export const LINES: Record<string, LineLayout> = {
  javascript: {
    side: "below",
    wide: [[70, 120], [330, 120], [410, 200], [560, 200]],
    tall: [[34, 96], [140, 96], [204, 160], [276, 160]],
    next: ["typescript", "react", "nodejs"],
  },
  typescript: {
    side: "right",
    wide: [[230, 48], [230, 170], [310, 250], [470, 250]],
    tall: [[98, 32], [98, 128], [170, 200], [244, 200]],
    stops: { wide: [112, 206, 300, 395] },
    next: ["react", "nodejs"],
  },
  react: {
    label: "React",
    side: "right",
    wide: [[470, 48], [470, 290]],
    tall: [[244, 32], [244, 228]],
    stops: { wide: [62, 107, 152, 202, 242], tall: [46, 86, 128, 168, 196] },
    next: ["typescript", "nodejs"],
  },
  python: {
    side: "below",
    wide: [[70, 300], [230, 300], [300, 370], [370, 370]],
    tall: [[34, 240], [94, 240], [144, 290], [180, 290]],
    next: ["fastapi", "databases"],
  },
  databases: {
    side: "below",
    wide: [[70, 430], [620, 430]],
    tall: [[34, 340], [310, 340]],
    stops: { wide: [74, 187, 300, 420, 550], tall: [46, 96, 146, 200, 276] },
    next: ["api-and-database-standards", "fastapi"],
  },
  fastapi: {
    side: "right",
    wide: [[370, 310], [370, 500], [430, 560], [465, 560]],
    tall: [[180, 250], [180, 394], [228, 442], [236, 442]],
    stops: { wide: [60, 185, 310], tall: [40, 140, 220] },
    next: ["databases", "aws-ec2"],
  },
  "api-and-database-standards": {
    label: "API & DB Standards",
    side: "below",
    wide: [[70, 560], [180, 560], [245, 495], [620, 495]],
    tall: [[34, 442], [84, 442], [136, 390], [310, 390]],
    stops: { wide: [74, 327, 577], tall: [46, 168, 298] },
    next: ["fastapi", "nodejs"],
  },
  nodejs: {
    side: "below",
    wide: [[690, 110], [650, 110], [560, 200], [560, 560]],
    tall: [[326, 96], [320, 96], [276, 140], [276, 442]],
    stops: { wide: [74, 397, 527], tall: [46, 268, 370] },
    next: ["databases", "aws-ec2"],
  },
  "aws-ec2": {
    side: "below",
    wide: [[690, 560], [465, 560]],
    tall: [[326, 442], [236, 442]],
    stops: { wide: [130, 225], tall: [50, 90] },
    next: ["fastapi", "nodejs"],
  },
};

/** The lines that are still being built: "new topics coming soon". */
export const SOON = {
  badge: { wide: [690, 330] as Point, tall: [326, 262] as Point },
  wide: [
    [[690, 330], [640, 330], [600, 290], [600, 262]],
    [[690, 330], [690, 212]],
    [[690, 330], [600, 330]],
  ] as Point[][],
  tall: [
    [[326, 262], [298, 234], [298, 206]],
    [[326, 262], [326, 176]],
  ] as Point[][],
};

export function lengthOf(points: Point[]) {
  let sum = 0;
  for (let i = 1; i < points.length; i++) sum += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  return sum;
}

function pointAt(points: Point[], distance: number): Point {
  let left = distance;
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1];
    const [bx, by] = points[i];
    const seg = Math.hypot(bx - ax, by - ay);
    if (left <= seg || i === points.length - 1) {
      const t = Math.min(1, left / seg);
      return [round(ax + (bx - ax) * t), round(ay + (by - ay) * t)];
    }
    left -= seg;
  }
  return points[0];
}

/** Evenly spaced stops: the first one a little after the badge, the last one at the end of the line. */
export function stopsOf(points: Point[], count: number, from: number, fixed?: number[]) {
  const total = lengthOf(points);
  if (fixed?.length === count) return fixed.map((d) => ({ at: pointAt(points, d), d: Math.min(d, total) }));
  return Array.from({ length: count }, (_, i) => {
    const d = count === 1 ? total : from + ((total - from) * i) / (count - 1);
    return { at: pointAt(points, d), d };
  });
}

/** SVG path with softly rounded corners. */
export function pathOf(points: Point[], radius = 16) {
  let d = `M${points[0].join(" ")}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = points[i];
    const cut = (to: Point): Point => {
      const len = Math.hypot(to[0] - px, to[1] - py);
      const t = Math.min(radius, len / 2) / len;
      return [round(px + (to[0] - px) * t), round(py + (to[1] - py) * t)];
    };
    d += `L${cut(points[i - 1]).join(" ")}Q${px} ${py} ${cut(points[i + 1]).join(" ")}`;
  }
  return `${d}L${points[points.length - 1].join(" ")}`;
}

/** Timing of a train that pauses at every stop, as a CSS `linear()` easing. */
export function trainTiming(stops: number[], total: number) {
  const WAIT = 46; // a pause, measured in the distance the train would have driven
  const time = total + stops.length * WAIT;
  const out = ["0 0%"];
  let waited = 0;
  for (const d of stops) {
    const p = round(d / total, 4);
    out.push(`${p} ${round(((d + waited) / time) * 100)}%`);
    waited += WAIT;
    out.push(`${p} ${round(((d + waited) / time) * 100)}%`);
  }
  return { easing: `linear(${out.join(", ")})`, seconds: round(time / 62, 1) };
}

function round(n: number, digits = 2) {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}
