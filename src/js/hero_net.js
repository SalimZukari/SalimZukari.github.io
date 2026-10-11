// Hub hero renderer: the Marvel network, stylised, with the week nodes in it.
// Pure canvas, no dependencies, no DOM beyond the 2D context it is handed
// (and offscreen canvases it builds once per scene).
//
// frame(ctx, scene, t, active) draws one deterministic picture for time t
// (seconds since the hero started). Same inputs, same pixels: no state is
// carried between calls and nothing random happens at draw time — every
// per-node/per-edge parameter is seeded once in createScene().
//   0 <= t < ENTRANCE : one-shot entrance, scattered -> formed
//   t >= ENTRANCE     : idle, periodic with period LOOP, so
//                       frame(ENTRANCE + LOOP) === frame(ENTRANCE)
// The entrance ends exactly on the idle picture (its offsets ease to zero
// with zero slope), so there is no cut between them.
//
// Idle motion, all on integer harmonics of LOOP so the loop closes:
//   - every node wanders a few px around its place (its own seeded path),
//   - a slow wave rolls left to right through the whole field,
//   - the network swells and settles about its centre,
//   - edge groups and node brightness breathe on offset phases.
// The structure stays put: a node's wander is capped so it never reaches a
// week label, a week node or the frame edge.
//
// Cost: nodes are sprite blits and the resting edges are stroked live, in a
// dozen batched paths (one per opacity bucket) — measured to hold the
// display rate; see scripts/hero_render.mjs perf. The full edge list, which
// only flashes once in the entrance, stays a pre-rendered layer.
//
// The same module is imported by the live hero (src/js/hub_hero.js) and by
// the dev-time Playwright renders (scripts/hero_render.mjs).

export const ENTRANCE = 2.5;
export const LOOP = 12;
export const REST_T = ENTRANCE; // the static picture used under reduced motion

const TAU = Math.PI * 2;
// Palette: --accent-2 for the network, --accent for week nodes, --text-faint
// for unpublished weeks, --bg behind hollow nodes (values from styles.css).
const CYAN = "55,230,255", PINK = "255,61,104", FAINT = "107,117,144", BG = "#0a0d16";
const rgba = (c, a) => `rgba(${c},${a})`;

const EDGE_ALPHA = 0.26;   // resting edge opacity (before length fade)
const SWEEP_ALPHA = 0.12;  // the full edge list, flashed once in the entrance
const BREATH = 0.012;      // whole-network swell (fraction of the distance to the centre)
const WANDER = 5;          // px: each node's own wander, per axis
const WAVE = 3.5;          // px: the travelling wave, per axis
const TWINKLE = 0.3;       // node brightness swing (fraction of its opacity)
const BOB = 2;             // px: week node bob
// Entrance beats, as fractions of ENTRANCE: nodes gather by GATHER_END; the
// full edge list then flashes in and thins out to the resting edges.
const GATHER_END = 0.7;
// Edge groups: each breathes on an integer harmonic of the loop, phases
// spread so the field never pulses in unison.
const GROUPS = [{ f: 1, ph: 0 }, { f: 1, ph: TAU / 3 }, { f: 2, ph: (2 * TAU) / 3 }];
const LEN_LEVELS = [0.4, 0.7, 1];
// What a node's wander keeps clear of around each week node: the drawn node
// (plus its bob) and the DOM label above/below it (.hero-week-num: 2px off
// the 44px hit circle, 13px tall, 3px hover lift).
const KEEP_DISC = 26, LABEL_NEAR = 21, LABEL_FAR = 41;
const labelHalfW = (w) => (`WEEK 00${w.status === "live" ? "" : " · SOON"}`.length * (0.6 * 11.52 + 2)) / 2 + 3;

const clamp01 = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x);
const smoother = (x) => { x = clamp01(x); return x * x * x * (x * (6 * x - 15) + 10); };

function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(w, h) {
  return typeof OffscreenCanvas !== "undefined"
    ? new OffscreenCanvas(w, h)
    : Object.assign(document.createElement("canvas"), { width: w, height: h });
}

// Portrait stages use "tall"; landscape ones the widest variant whose
// minWidth the stage reaches (the layout file says where each one starts).
export function pickVariant(layout, W, H) {
  if (W / H < 1.2) return "tall";
  const { wide, mid } = layout.variants;
  return !mid || W >= wide.minWidth ? "wide" : "mid";
}

// Builds everything frame() needs for a W x H (CSS px) canvas drawn at dpr.
// weeks is the manifest from weeks.js in week order; it supplies status,
// nothing is hardcoded here. Returns null if the layout has fewer slots than
// weeks.
export function createScene(layout, weeks, W, H, dpr = 1) {
  const kind = pickVariant(layout, W, H);
  const v = layout.variants[kind];
  if (v.weeks.length < weeks.length) return null;
  const pad = Math.min(W, H) * layout.padFrac;
  const sc = Math.max(0.8, Math.min(1.1, Math.min(W, H) / 440));
  const toPx = (x, y) => [pad + x * (W - 2 * pad), pad + y * (H - 2 * pad)];
  const rand = mulberry32(0x5eed);
  const cx = W / 2, cy = H / 2;

  const nodes = v.pos.map(([nx, ny], i) => {
    const [x, y] = toPx(nx, ny);
    const d = layout.degree[i];
    return {
      x, y, d,
      r: (1.1 + 0.4 * Math.sqrt(d)) * sc,
      a: d === 0 ? 0.35 : 0.55 + 0.35 * Math.min(1, d / 40),
      // entrance: a seeded start point anywhere inside the frame; the node
      // eases in a straight line from there to its place, so it never
      // leaves the canvas on the way
      sx: pad + rand() * (W - 2 * pad), sy: pad + rand() * (H - 2 * pad),
    };
  });

  const anchors = weeks.map((w, i) => {
    const slot = v.weeks[i];
    const [x, y] = toPx(slot.x, slot.y);
    return { x, y, label: slot.label, tethers: slot.tethers, live: w.status === "live", ph: rand() * TAU, hw: labelHalfW(w) };
  });

  // Long edges are drawn fainter than short ones, so local structure reads
  // first and the few links that cross the whole frame stay in the background.
  const reach = 0.22 * Math.hypot(W, H);
  const edges = layout.edges.map(([a, b], k) => ({
    a, b, rest: layout.mutual[k] === 1,
    len: Math.max(0.3, Math.min(1, 1.35 - Math.hypot(nodes[a].x - nodes[b].x, nodes[a].y - nodes[b].y) / reach)),
    group: Math.floor(rand() * GROUPS.length),
  }));

  const incident = nodes.map(() => []);
  edges.forEach((e, k) => { incident[e.a].push(k); incident[e.b].push(k); });

  // Resting edges batched by (breathing group, length-fade level), so frame()
  // strokes a dozen paths, not hundreds.
  const restBatches = [];
  GROUPS.forEach((_, g) => LEN_LEVELS.forEach((lv) => {
    const list = edges.filter((ed) => ed.rest && ed.group === g &&
      LEN_LEVELS.reduce((m, l) => (Math.abs(l - ed.len) < Math.abs(m - ed.len) ? l : m)) === lv);
    if (list.length) restBatches.push({ g, alpha: EDGE_ALPHA * lv, ends: list.map((ed) => [ed.a, ed.b]) });
  }));

  // Idle motion parameters, seeded per node. Wander: per axis, a main
  // harmonic (1 or 2 cycles per loop) and a faint 3rd for an irregular path.
  // room: how far the node may move before it would touch a week node, a
  // week label or the frame edge; its whole motion is scaled down to fit.
  for (const n of nodes) {
    n.mx = [1 + Math.floor(rand() * 2), rand() * TAU, rand() * TAU];
    n.my = [1 + Math.floor(rand() * 2), rand() * TAU, rand() * TAU];
    n.tw = [1 + Math.floor(rand() * 3), rand() * TAU];
    let room = Math.min(n.x - n.r, W - n.x - n.r, n.y - n.r, H - n.y - n.r) - 1;
    for (const an of anchors) {
      room = Math.min(room, Math.hypot(n.x - an.x, n.y - an.y) - KEEP_DISC - n.r);
      const y0 = an.label === "up" ? an.y - LABEL_FAR : an.y + LABEL_NEAR;
      const ddx = Math.max(an.x - an.hw - n.x, 0, n.x - (an.x + an.hw));
      const ddy = Math.max(y0 - n.y, 0, n.y - (y0 + LABEL_FAR - LABEL_NEAR));
      room = Math.min(room, Math.hypot(ddx, ddy) - n.r - 1);
    }
    const reachX = WANDER + WAVE + BREATH * Math.abs(n.x - cx);
    const reachY = WANDER + WAVE + BREATH * Math.abs(n.y - cy);
    n.free = Math.max(0, Math.min(1, room / Math.hypot(reachX, reachY)));
  }

  // Sprites: a solid dot per distinct node radius (quarter-px steps) and the
  // week-node halos, drawn once.
  const dots = new Map();
  for (const n of nodes) {
    n.key = Math.round(n.r * 4) / 4;
    if (!dots.has(n.key)) dots.set(n.key, sprite(n.key, dpr, (g, c) => {
      g.fillStyle = rgba(CYAN, 1); g.beginPath(); g.arc(c, c, n.key, 0, TAU); g.fill();
    }));
  }
  const r7 = 7.5 * sc;
  const halo = (R, a) => sprite(R, dpr, (g, c) => {
    const grad = g.createRadialGradient(c, c, r7 * 0.5, c, c, R);
    grad.addColorStop(0, rgba(PINK, a)); grad.addColorStop(1, rgba(PINK, 0));
    g.fillStyle = grad; g.beginPath(); g.arc(c, c, R, 0, TAU); g.fill();
  });
  const sprites = { dots, halo: halo(r7 * 3, 0.26), haloOn: halo(r7 * 4.4, 0.5) };

  // The full edge list (minus the resting edges) at the formed positions,
  // for the entrance flash.
  const sweepLayer = makeCanvas(Math.round(W * dpr), Math.round(H * dpr));
  const sg = sweepLayer.getContext("2d");
  sg.setTransform(dpr, 0, 0, dpr, 0, 0);
  sg.lineWidth = 0.8 * sc;
  sg.strokeStyle = rgba(CYAN, SWEEP_ALPHA);
  sg.beginPath();
  for (const ed of edges) {
    if (ed.rest) continue;
    sg.moveTo(nodes[ed.a].x, nodes[ed.a].y); sg.lineTo(nodes[ed.b].x, nodes[ed.b].y);
  }
  sg.stroke();

  return { kind, W, H, sc, cx, cy, nodes, anchors, edges, incident, restBatches, sprites, sweepLayer };
}

// A square sprite of radius R (CSS px) rendered at dpr.
function sprite(R, dpr, paint) {
  const half = Math.ceil(R + 1);
  const size = Math.ceil(2 * half * dpr);
  const c = makeCanvas(size, size);
  const g = c.getContext("2d");
  g.scale(dpr, dpr);
  paint(g, half);
  return { c, half };
}

function blit(ctx, sp, x, y, scale = 1) {
  const h = sp.half * scale;
  ctx.drawImage(sp.c, x - h, y - h, 2 * h, 2 * h);
}

// The clock: entrance progress e, scatter D (1 -> 0 over the entrance), idle
// phase u in [0, 1) and the swell k. Exposed for dev checks.
export function clock(t) {
  const e = t < ENTRANCE ? Math.max(0, t) / ENTRANCE : 1;
  const u = ((((t - ENTRANCE) % LOOP) + LOOP) % LOOP) / LOOP;
  return { e, D: 1 - smoother(e / GATHER_END), u, k: BREATH * Math.sin(TAU * u) };
}

const groupBreath = (g, u) => 0.55 + 0.45 * Math.sin(TAU * GROUPS[g].f * u + GROUPS[g].ph);

// Node positions at t. Idle motion comes in as the nodes arrive (1 - D), so
// it is fully on, with no step, when the entrance hands over to the loop.
export function positions(s, t) {
  const { D, u, k } = clock(t);
  const on = 1 - D;
  const a = TAU * u;
  return s.nodes.map((n) => {
    const m = on * n.free;
    // the wave rolls left to right, one crest per loop
    const w = a - (TAU * n.x) / s.W;
    const dx = k * (n.x - s.cx)
      + WANDER * (0.8 * Math.sin(n.mx[0] * a + n.mx[1]) + 0.2 * Math.sin(3 * a + n.mx[2]))
      + WAVE * Math.sin(w);
    const dy = k * (n.y - s.cy)
      + WANDER * (0.8 * Math.sin(n.my[0] * a + n.my[1]) + 0.2 * Math.sin(3 * a + n.my[2]))
      + WAVE * Math.cos(w + (Math.PI * n.y) / s.H);
    return [n.x + D * (n.sx - n.x) + m * dx, n.y + D * (n.sy - n.y) + m * dy];
  });
}

// active: index into scene.anchors of the hovered/focused live week, or -1.
export function frame(ctx, s, t, active = -1) {
  const { W, H, sc } = s;
  const { e, D, u } = clock(t);
  ctx.clearRect(0, 0, W, H);

  const P = positions(s, t);
  const lit = new Set();
  const hotEdges = new Set();
  if (active >= 0 && s.anchors[active] && s.anchors[active].live) {
    for (const i of s.anchors[active].tethers) {
      lit.add(i);
      for (const ek of s.incident[i]) hotEdges.add(ek);
    }
  }
  const dim = lit.size ? 0.45 : 1;

  // --- edges -------------------------------------------------------------
  // No edges while nodes are still gathering; the resting edges fade in once
  // they have arrived, and the full edge list flashes once.
  const restIn = smoother((e - 0.62) / 0.33);
  const flash = e > 0.68 && e < 0.98 ? Math.sin((Math.PI * (e - 0.68)) / 0.3) : 0;
  if (flash > 0) {
    ctx.globalAlpha = flash * dim;
    ctx.drawImage(s.sweepLayer, 0, 0, W, H);
  }
  if (restIn > 0) {
    ctx.lineWidth = 0.8 * sc;
    ctx.strokeStyle = rgba(CYAN, 1);
    for (const b of s.restBatches) {
      ctx.globalAlpha = b.alpha * restIn * groupBreath(b.g, u) * dim;
      ctx.beginPath();
      for (const [i, j] of b.ends) { ctx.moveTo(P[i][0], P[i][1]); ctx.lineTo(P[j][0], P[j][1]); }
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  if (hotEdges.size) {
    ctx.strokeStyle = rgba(CYAN, 0.5);
    ctx.lineWidth = 1 * sc;
    ctx.beginPath();
    for (const ek of hotEdges) { const ed = s.edges[ek], p = P[ed.a], q = P[ed.b]; ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); }
    ctx.stroke();
  }

  // --- ambient nodes ------------------------------------------------------
  const fadeIn = 0.35 + 0.65 * smoother(e / 0.5);
  const tw = TWINKLE * (1 - D);
  const a = TAU * u;
  s.nodes.forEach((n, i) => {
    if (lit.has(i)) return;
    ctx.globalAlpha = Math.min(1, n.a * (1 + tw * Math.sin(n.tw[0] * a + n.tw[1]))) * fadeIn * dim;
    blit(ctx, s.sprites.dots.get(n.key), P[i][0], P[i][1]);
  });
  ctx.globalAlpha = 1;
  for (const i of lit) blit(ctx, s.sprites.dots.get(s.nodes[i].key), P[i][0], P[i][1], 1.4);

  // --- week nodes and their tethers --------------------------------------
  const A = s.anchors.map((an) => [an.x, an.y + BOB * sc * Math.sin(a + an.ph)]);
  const tetherIn = smoother((e - 0.45) / 0.45);
  s.anchors.forEach((an, i) => {
    const on = i === active && an.live;
    ctx.setLineDash(an.live ? [] : [2 * sc, 4 * sc]);
    ctx.strokeStyle = an.live
      ? rgba(PINK, on ? 0.9 : 0.3 * tetherIn * (lit.size ? 0.6 : 1))
      : rgba(FAINT, 0.35 * tetherIn);
    ctx.lineWidth = (on ? 1.6 : 1) * sc;
    ctx.beginPath();
    for (const ni of an.tethers) { ctx.moveTo(A[i][0], A[i][1]); ctx.lineTo(P[ni][0], P[ni][1]); }
    ctx.stroke();
  });
  ctx.setLineDash([]);

  s.anchors.forEach((an, i) => {
    const [x, y] = A[i];
    const r = 7.5 * sc;
    if (!an.live) {
      ctx.fillStyle = BG;
      ctx.strokeStyle = rgba(FAINT, 0.85);
      ctx.lineWidth = 1.4 * sc;
      ctx.setLineDash([2.5 * sc, 2.5 * sc]);
      ctx.beginPath(); ctx.arc(x, y, r * 0.9, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.setLineDash([]);
      return;
    }
    const on = i === active;
    blit(ctx, on ? s.sprites.haloOn : s.sprites.halo, x, y);
    // entrance: one ripple per live week, staggered, finished before e = 1
    const q = (e - 0.5 - (i * 0.2) / Math.max(1, s.anchors.length - 1)) / 0.28;
    if (q > 0 && q < 1) {
      ctx.strokeStyle = rgba(PINK, 0.55 * (1 - q));
      ctx.lineWidth = 1.5 * sc;
      ctx.beginPath(); ctx.arc(x, y, r * (1 + 4 * q), 0, TAU); ctx.stroke();
    }
    ctx.fillStyle = rgba(PINK, 1);
    ctx.beginPath(); ctx.arc(x, y, r * (on ? 1.3 : 1), 0, TAU); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.beginPath(); ctx.arc(x, y, r * 0.32, 0, TAU); ctx.fill();
  });
}
