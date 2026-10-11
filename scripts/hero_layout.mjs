// Precomputes the hub hero's network layout (dev time only; nothing here runs
// in the visitor's browser). Reads data/processed/analysis.json as-is and the
// week manifest src/js/weeks.js, and writes data/processed/hero_layout.json:
//   - degree: undirectedDegree per character (node size in the hero)
//   - edges:  the real undirected edge list, as index pairs
//   - mutual: 1 where both pages link to each other (the edges drawn at rest)
//   - variants.wide / .mid / .tall: a seeded force-directed layout of the
//     full edge list for a landscape, a narrower landscape (half-screen
//     laptop windows) and a portrait hero, plus one slot per week in the
//     manifest, placed in a gap inside the network, with its label side and
//     the ambient nodes it is tethered to.
// Deterministic (seeded PRNG, fixed iteration count): re-running it on
// unchanged inputs writes an identical file.
//
// Usage: node scripts/hero_layout.mjs   (or: npm run layout:hero)
// Re-run when analysis.json changes or a week is added to/removed from
// weeks.js. Changing a week's status (coming -> live) needs no re-run.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { WEEKS } from "../src/js/weeks.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const IN = join(ROOT, "data/processed/analysis.json");
const OUT = join(ROOT, "data/processed/hero_layout.json");

const ITERATIONS = 700;
const GRAVITY = 1.2;
const CORNER_FILL = 0.85;  // 0 = elliptical outline, 1 = fill the box corners
const TETHERS = 3;          // ambient nodes each week node connects to
// One variant per hero shape. aspect: the box the force layout spreads into.
// clear: the smallest stage (CSS px) the variant is used at. Slots are placed
// and cleared there, because the labels are fixed-size text while the network
// scales with the stage, so the smallest stage is the tightest and every
// larger one only adds room. minWidth: the hero uses the widest landscape
// variant whose minWidth the stage reaches (portrait stages, W/H < 1.2, use
// tall). Stage sizes follow .hero-net in styles.css: the container width
// (viewport minus 40px, minus a scrollbar if any, max 1140) by
// clamp(340px, (100vw - 40px) * 0.386, 440px), or 560px tall under 700px.
const VARIANTS = {
  wide: { aspect: 1140 / 440, clear: [920, 355], minWidth: 920, xs: [0.07, 0.93], seed: 20261011 },
  mid: { aspect: 780 / 340, clear: [640, 340], minWidth: 0, xs: [0.08, 0.9], seed: 20261013 },
  tall: { aspect: 350 / 560, clear: [300, 560], seed: 20261012 },
};
const PAD_FRAC = 0.04;
// Kept clear of ambient nodes around each week node: a disc, plus the box its
// "WEEK 0N" label occupies above or below it.
const DISC_PX = 30;
const LABEL_OFFSET_PX = 32, LABEL_HALF_H_PX = 9, NODE_MARGIN_PX = 5;
// Label half-width: Courier at 0.72rem (11.52px, 0.6em advance) plus 2px
// letter-spacing per character; coming weeks read "WEEK 07 · SOON".
const labelHalfW = (w) => (`WEEK 00${w.status === "live" ? "" : " · SOON"}`.length * (0.6 * 11.52 + 2)) / 2 + 4;
const WEEKS_SORTED = [...WEEKS].sort((a, b) => a.n - b.n);

function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const data = JSON.parse(readFileSync(IN, "utf8"));
const ids = data.nodes.map((n) => n.id);
const index = new Map(ids.map((id, i) => [id, i]));
const degree = data.nodes.map((n) => n.undirectedDegree);
const inGiant = data.nodes.map((n) => n.isInLargestComponent);

const directed = new Set();
const seen = new Set();
const edges = [];
for (const { source, target } of data.edges) {
  const a = index.get(source), b = index.get(target);
  directed.add(`${a}>${b}`);
  const key = a < b ? `${a}-${b}` : `${b}-${a}`;
  if (a === b || seen.has(key)) continue;
  seen.add(key);
  edges.push(a < b ? [a, b] : [b, a]);
}
if (edges.length !== data.stats.numUndirectedEdges) {
  throw new Error(`edge count ${edges.length} != stats ${data.stats.numUndirectedEdges}`);
}
const mutual = edges.map(([a, b]) => (directed.has(`${a}>${b}`) && directed.has(`${b}>${a}`) ? 1 : 0));

// Fruchterman-Reingold in a box of the given aspect (width/height), with an
// anisotropic gravity so the giant component spreads to the box's shape and
// small components / isolates settle near its rim instead of flying off.
function forceLayout(aspect, seed) {
  const n = ids.length;
  const rand = mulberry32(seed);
  const x = new Float64Array(n), y = new Float64Array(n);
  for (let i = 0; i < n; i++) { x[i] = (rand() - 0.5) * aspect; y[i] = rand() - 0.5; }
  const k = Math.sqrt(aspect / n) * 0.9;
  const dx = new Float64Array(n), dy = new Float64Array(n);
  for (let it = 0; it < ITERATIONS; it++) {
    const temp = 0.06 * (1 - it / ITERATIONS) + 0.002;
    dx.fill(0); dy.fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let ex = x[i] - x[j], ey = y[i] - y[j];
        let d2 = ex * ex + ey * ey;
        if (d2 < 1e-9) { ex = 1e-4; ey = 0; d2 = 1e-8; }
        const f = (k * k) / d2;
        dx[i] += ex * f; dy[i] += ey * f; dx[j] -= ex * f; dy[j] -= ey * f;
      }
    }
    for (const [a, b] of edges) {
      const ex = x[a] - x[b], ey = y[a] - y[b];
      const d = Math.sqrt(ex * ex + ey * ey) || 1e-6;
      const f = d / k;
      dx[a] -= ex * f; dy[a] -= ey * f; dx[b] += ex * f; dy[b] += ey * f;
    }
    for (let i = 0; i < n; i++) {
      dx[i] -= x[i] * (GRAVITY / aspect); dy[i] -= y[i] * GRAVITY * aspect * aspect;
      const d = Math.sqrt(dx[i] * dx[i] + dy[i] * dy[i]) || 1e-9;
      const s = Math.min(d, temp) / d;
      x[i] += dx[i] * s; y[i] += dy[i] * s;
    }
  }
  return normalise(x, y);
}

// Fit the layout to the frame. Force-directed layouts come out as a blob,
// dense in the middle and thin at the rim, which leaves the frame's edges
// empty. So, around the giant component's centre, each node keeps its
// direction and its rank by distance from the centre, but the distances are
// remapped so the nodes cover the area evenly, then pushed out towards the
// corners of the box. Neighbourhoods and angular order are untouched; only
// the radial spacing changes. Nodes outside the giant component (isolates,
// small components) go to the rim in the direction they were pushed.
function normalise(x, y) {
  const n = ids.length;
  const giant = ids.map((_, i) => i).filter((i) => inGiant[i]);
  const mean = (arr) => arr.reduce((s, v) => s + v, 0) / arr.length;
  const cx = mean(giant.map((i) => x[i])), cy = mean(giant.map((i) => y[i]));
  const sdx = Math.sqrt(mean(giant.map((i) => (x[i] - cx) ** 2)));
  const sdy = Math.sqrt(mean(giant.map((i) => (y[i] - cy) ** 2)));
  const polar = ids.map((_, i) => {
    const ex = (x[i] - cx) / sdx, ey = (y[i] - cy) / sdy;
    return { th: Math.atan2(ey, ex), rho: Math.hypot(ex, ey) };
  });
  const order = [...giant].sort((a, b) => polar[a].rho - polar[b].rho || a - b);
  const rho = new Float64Array(n);
  order.forEach((i, k) => { rho[i] = 0.99 * Math.sqrt((k + 0.5) / order.length); });
  for (let i = 0; i < n; i++) if (!inGiant[i]) rho[i] = 0.9 + 0.08 * (((i * 2654435761) >>> 0) / 4294967296);
  const m = 0.03;
  return ids.map((_, i) => {
    const { th } = polar[i];
    const c = Math.cos(th), s = Math.sin(th);
    const square = 1 / Math.max(Math.abs(c), Math.abs(s));
    const r = rho[i] * (1 + CORNER_FILL * (square - 1));
    const px = 0.5 + 0.5 * (1 - 2 * m) * r * c, py = 0.5 + 0.5 * (1 - 2 * m) * r * s;
    return [Math.min(1 - m, Math.max(m, px)), Math.min(1 - m, Math.max(m, py))];
  });
}

// Week slots. Wide: evenly spaced across the full width in week order (so Tab
// order is left to right). Tall: two columns, read row by row. Within its
// column, each slot takes the height (and label side) where it displaces the
// fewest ambient nodes — a natural gap in the network — while staying
// surrounded by it, and not lining up with its neighbour.
function placeSlots(kind, pos, count) {
  const [W, H] = VARIANTS[kind].clear;
  const pad = Math.min(W, H) * PAD_FRAC;
  const px = pos.map(([x, y]) => [pad + x * (W - 2 * pad), pad + y * (H - 2 * pad)]);
  const hh = LABEL_HALF_H_PX + NODE_MARGIN_PX;
  const slots = [];
  const taken = [];
  for (let i = 0; i < count; i++) {
    const hw = labelHalfW(WEEKS_SORTED[i]) + NODE_MARGIN_PX;
    let xs, ys;
    if (kind !== "tall") {
      // evenly spaced in week order, each free to shift a little sideways
      // into a better gap, never past its neighbour (Tab order = left to right)
      const [x0, x1] = VARIANTS[kind].xs;
      const f = count === 1 ? 0.5 : i / (count - 1);
      const nominal = x0 + (x1 - x0) * f;
      const minX = i ? slots[i - 1].x + 0.04 : 0;
      xs = range(nominal - 0.02, nominal + 0.02, 0.01).filter((x) => x >= minX);
      ys = range(0.16, 0.84, 0.01);
    } else {
      const rows = Math.ceil(count / 2), r = Math.floor(i / 2), c = i % 2;
      xs = range(c ? 0.64 : 0.16, c ? 0.84 : 0.36, 0.02);
      const b0 = 0.05 + (0.9 * r) / rows, b1 = 0.05 + (0.9 * (r + 1)) / rows;
      ys = range(b0 + 0.04, b1 - 0.04, 0.01);
    }
    let best = null;
    for (const sx of xs) for (const sy of ys) for (const side of [-1, 1]) {
      const ax = pad + sx * (W - 2 * pad), ay = pad + sy * (H - 2 * pad), ly = ay + side * LABEL_OFFSET_PX;
      if (ly - hh < 2 || ly + hh > H - 2 || ax - hw < 2 || ax + hw > W - 2) continue;
      // keep clear of the week nodes and labels already placed
      const mine = boxesOf(ax, ay, ly, hw, hh);
      if (taken.some((b) => mine.some((m) => overlaps(m, b)))) continue;
      let hit = 0, ring = 0;
      for (const [x, y] of px) {
        const d = Math.hypot(x - ax, y - ay);
        if (d < DISC_PX + NODE_MARGIN_PX || (Math.abs(x - ax) < hw && Math.abs(y - ly) < hh)) hit++;
        else if (d < 110) ring++;
      }
      const prev = slots[i - 1];
      const flat = kind !== "tall" && prev && Math.abs(sy - prev.y) < 0.12 ? 4 : 0;
      // must sit inside the network: a thin neighbourhood costs heavily
      const cost = hit * 3 - ring + flat + Math.max(0, 12 - ring) * 4;
      if (!best || cost < best.cost) best = { x: sx, y: sy, side, cost };
    }
    if (!best) throw new Error(`no room for week slot ${i + 1} in the ${kind} layout`);
    slots.push(best);
    const bx = pad + best.x * (W - 2 * pad), by = pad + best.y * (H - 2 * pad);
    taken.push(...boxesOf(bx, by, by + best.side * LABEL_OFFSET_PX, hw, hh));
  }
  return slots.map(({ x, y, side }) => [x, y, side]);
}

// A week node's footprint: its clearance disc (as a square) and label box.
function boxesOf(ax, ay, ly, hw, hh) {
  const d = DISC_PX + NODE_MARGIN_PX;
  return [[ax - d, ay - d, ax + d, ay + d], [ax - hw, ly - hh, ax + hw, ly + hh]];
}
const overlaps = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

function range(a, b, step) {
  const out = [];
  for (let v = a; v <= b + 1e-9; v += step) out.push(Math.round(v * 1000) / 1000);
  return out;
}

// Clear the ambient nodes out of each slot's disc and label box (in CSS px at
// the design size) so labels never sit on a node, then tether each slot to
// its nearest ambient nodes.
function placeWeeks(kind, pos, slots) {
  const [W, H] = VARIANTS[kind].clear;
  const pad = Math.min(W, H) * PAD_FRAC;
  const toPx = ([x, y]) => [pad + x * (W - 2 * pad), pad + y * (H - 2 * pad)];
  const fromPx = ([x, y]) => [
    Math.min(0.99, Math.max(0.01, (x - pad) / (W - 2 * pad))),
    Math.min(0.99, Math.max(0.01, (y - pad) / (H - 2 * pad))),
  ];
  const disc = DISC_PX + NODE_MARGIN_PX;
  const hh = LABEL_HALF_H_PX + NODE_MARGIN_PX;
  for (let pass = 0; pass < 4; pass++) {
    for (const [k, [sx, sy, side]] of slots.entries()) {
      const hw = labelHalfW(WEEKS_SORTED[k]) + NODE_MARGIN_PX;
      const [ax, ay] = toPx([sx, sy]);
      const ly = ay + side * LABEL_OFFSET_PX;
      for (const p of pos) {
        let [x, y] = toPx(p);
        const ex = x - ax, ey = y - ay, d = Math.hypot(ex, ey);
        if (d < disc) {
          const ux = d ? ex / d : 1, uy = d ? ey / d : 0;
          x = ax + ux * disc; y = ay + uy * disc;
        }
        if (Math.abs(x - ax) < hw && Math.abs(y - ly) < hh) {
          // leave through the nearest edge of the label box that doesn't face the node
          const exits = [
            [hw - (x - ax), () => { x = ax + hw; }],
            [hw + (x - ax), () => { x = ax - hw; }],
            [hh - (y - ly), () => { y = ly + hh; }],
            [hh + (y - ly), () => { y = ly - hh; }],
          ].filter((_, k) => !(k === 2 && side < 0) && !(k === 3 && side > 0));
          exits.sort((m, n) => m[0] - n[0])[0][1]();
        }
        const q = fromPx([x, y]); p[0] = q[0]; p[1] = q[1];
      }
    }
  }
  return slots.map(([sx, sy, side]) => {
    const [ax, ay] = toPx([sx, sy]);
    const tethers = pos
      .map((p, i) => { const [x, y] = toPx(p); return [Math.hypot(x - ax, y - ay), i]; })
      .filter(([, i]) => degree[i] > 0)
      .sort((a, b) => a[0] - b[0] || a[1] - b[1])
      .slice(0, TETHERS)
      .map(([, i]) => i);
    return { x: round(sx), y: round(sy), label: side < 0 ? "up" : "down", tethers };
  });
}

const round = (v) => Math.round(v * 10000) / 10000;

function variant(kind) {
  const { aspect, clear, minWidth, seed } = VARIANTS[kind];
  const pos = forceLayout(aspect, seed);
  const weeks = placeWeeks(kind, pos, placeSlots(kind, pos, WEEKS.length));
  return { design: clear, ...(minWidth !== undefined && { minWidth }), pos: pos.map(([x, y]) => [round(x), round(y)]), weeks };
}

const out = {
  meta: {
    source: "data/processed/analysis.json",
    sourceGeneratedAt: data.meta.generatedAt,
    script: "scripts/hero_layout.mjs",
    weekSlots: WEEKS.length,
    restingEdges: "mutual links only: both pages link to each other",
    note: "Dev-time precomputed layout for the hub hero. Positions are normalised to [0,1] per axis.",
  },
  padFrac: PAD_FRAC,
  degree,
  edges,
  mutual,
  variants: {
    wide: variant("wide"),
    mid: variant("mid"),
    tall: variant("tall"),
  },
};
writeFileSync(OUT, JSON.stringify(out));
console.log(
  `wrote ${OUT}: ${ids.length} nodes, ${edges.length} edges ` +
  `(${mutual.reduce((s, v) => s + v, 0)} mutual), ${WEEKS.length} week slots`,
);
