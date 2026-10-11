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
// Cheap by construction: edges are never stroked per frame (re-stroking
// hundreds of antialiased lines was measured to drop frames on an integrated
// GPU). The network's geometry only breathes as a whole (a slow scale about
// the centre), so the edges and nodes are pre-rendered into a few layers at
// their formed positions and each frame is a handful of blits, each edge
// layer's opacity breathing on its own phase. Only the moving parts — nodes
// while they gather, tethers, week nodes, a hover highlight — draw live.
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
const BREATH = 0.004;      // whole-network scale amplitude while idle
// Entrance beats, as fractions of ENTRANCE: nodes gather by GATHER_END; the
// full edge list then flashes in and thins out to the resting edges.
const GATHER_END = 0.7;
// Edge layers: each breathes on an integer harmonic of the loop, so the loop
// closes; phases are spread so the field never pulses in unison.
const GROUPS = [{ f: 1, ph: 0 }, { f: 1, ph: TAU / 3 }, { f: 2, ph: (2 * TAU) / 3 }];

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

export function pickVariant(W, H) {
  return W / H < 1.2 ? "tall" : "wide";
}

// Builds everything frame() needs for a W x H (CSS px) canvas drawn at dpr.
// weeks is the manifest from weeks.js in week order; it supplies status,
// nothing is hardcoded here. Returns null if the layout has fewer slots than
// weeks.
export function createScene(layout, weeks, W, H, dpr = 1) {
  const kind = pickVariant(W, H);
  const v = layout.variants[kind];
  if (v.weeks.length < weeks.length) return null;
  const pad = Math.min(W, H) * layout.padFrac;
  const sc = Math.max(0.8, Math.min(1.1, Math.min(W, H) / 440));
  const toPx = (x, y) => [pad + x * (W - 2 * pad), pad + y * (H - 2 * pad)];
  const rand = mulberry32(0x5eed);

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
    return { x, y, label: slot.label, tethers: slot.tethers, live: w.status === "live", ph: rand() * TAU };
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

  // Resting layers at their formed positions: one per edge group, one for
  // the nodes. Each edge carries its own (length-faded) opacity; frame() only
  // multiplies a layer's opacity as a whole.
  const layer = (paint) => {
    const c = makeCanvas(Math.round(W * dpr), Math.round(H * dpr));
    const g = c.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    paint(g);
    return c;
  };
  const edgeLayers = GROUPS.map((_, gi) => layer((g) => {
    g.lineWidth = 0.8 * sc;
    for (const ed of edges) {
      if (!ed.rest || ed.group !== gi) continue;
      g.strokeStyle = rgba(CYAN, EDGE_ALPHA * ed.len);
      g.beginPath(); g.moveTo(nodes[ed.a].x, nodes[ed.a].y); g.lineTo(nodes[ed.b].x, nodes[ed.b].y); g.stroke();
    }
  }));
  // every other edge, for the entrance flash
  const sweepLayer = layer((g) => {
    g.lineWidth = 0.8 * sc;
    g.strokeStyle = rgba(CYAN, SWEEP_ALPHA);
    g.beginPath();
    for (const ed of edges) {
      if (ed.rest) continue;
      g.moveTo(nodes[ed.a].x, nodes[ed.a].y); g.lineTo(nodes[ed.b].x, nodes[ed.b].y);
    }
    g.stroke();
  });
  const nodeLayer = layer((g) => {
    for (const n of nodes) { g.globalAlpha = n.a; blit(g, dots.get(n.key), n.x, n.y); }
  });

  return { kind, W, H, sc, cx: W / 2, cy: H / 2, nodes, anchors, edges, incident, sprites, edgeLayers, sweepLayer, nodeLayer };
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
// phase u in [0, 1) and the breathing scale k. Exposed for dev checks.
export function clock(t) {
  const e = t < ENTRANCE ? Math.max(0, t) / ENTRANCE : 1;
  const u = ((((t - ENTRANCE) % LOOP) + LOOP) % LOOP) / LOOP;
  return { e, D: 1 - smoother(e / GATHER_END), u, k: 1 + BREATH * Math.sin(TAU * u) };
}

const groupBreath = (g, u) => 0.7 + 0.3 * Math.sin(TAU * GROUPS[g].f * u + GROUPS[g].ph);

export function positions(s, t) {
  const { D, k } = clock(t);
  return s.nodes.map((n) => [
    s.cx + k * (n.x - s.cx) + D * (n.sx - n.x),
    s.cy + k * (n.y - s.cy) + D * (n.sy - n.y),
  ]);
}

// active: index into scene.anchors of the hovered/focused live week, or -1.
export function frame(ctx, s, t, active = -1) {
  const { W, H, sc } = s;
  const { e, D, u, k } = clock(t);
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
  // Always the pre-rendered layers, at the formed positions (breathing scale
  // k). No edges are drawn while nodes are still gathering; the resting edges
  // fade in once they have arrived, and the full edge list flashes once.
  const restIn = smoother((e - 0.62) / 0.33);
  const flash = e > 0.68 && e < 0.98 ? Math.sin((Math.PI * (e - 0.68)) / 0.3) : 0;
  if (restIn > 0 || flash > 0) {
    ctx.save();
    ctx.translate(s.cx, s.cy); ctx.scale(k, k); ctx.translate(-s.cx, -s.cy);
    if (flash > 0) { ctx.globalAlpha = flash * dim; ctx.drawImage(s.sweepLayer, 0, 0, W, H); }
    s.edgeLayers.forEach((c, g) => {
      ctx.globalAlpha = restIn * groupBreath(g, u) * dim;
      ctx.drawImage(c, 0, 0, W, H);
    });
    ctx.restore();
  }
  if (hotEdges.size) {
    ctx.strokeStyle = rgba(CYAN, 0.5);
    ctx.lineWidth = 1 * sc;
    ctx.beginPath();
    for (const ek of hotEdges) { const ed = s.edges[ek], p = P[ed.a], q = P[ed.b]; ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); }
    ctx.stroke();
  }

  // --- ambient nodes ------------------------------------------------------
  if (D === 0) {
    ctx.save();
    ctx.translate(s.cx, s.cy); ctx.scale(k, k); ctx.translate(-s.cx, -s.cy);
    ctx.globalAlpha = dim;
    ctx.drawImage(s.nodeLayer, 0, 0, W, H);
    ctx.restore();
  } else {
    const fadeIn = 0.35 + 0.65 * smoother(e / 0.5);
    s.nodes.forEach((n, i) => {
      ctx.globalAlpha = n.a * fadeIn * dim;
      blit(ctx, s.sprites.dots.get(n.key), P[i][0], P[i][1]);
    });
    ctx.globalAlpha = 1;
  }
  for (const i of lit) blit(ctx, s.sprites.dots.get(s.nodes[i].key), P[i][0], P[i][1], 1.4);

  // --- week nodes and their tethers --------------------------------------
  const A = s.anchors.map((an) => [an.x, an.y + 1.5 * sc * Math.sin(TAU * u + an.ph)]);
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
