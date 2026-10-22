// Pure computations for the Week 7 page, shared with the Node validator
// (scripts/week7_validate_browser.mjs), which checks each of them against the
// Python pipeline's output. No DOM, no d3.

// The four hero settings: provenance x list sentences. Each pair in week7.json
// carries its sentence count under each one (w, w3, wl, w3l).
export const SETTINGS = {
  "all|kept": "w",
  "all|dropped": "wl",
  "third|kept": "w3",
  "third|dropped": "w3l",
};
export const settingKey = (prov, lists) => `${prov}|${lists}`;
export const weightOf = (pair, key) => pair[SETTINGS[key]];

// Weight bins, inclusive, same as BINS in scripts/week7_analyze.py.
export const BIN_EDGES = [[1, 1], [2, 2], [3, 5], [6, 10], [11, Infinity]];
export function binOf(w) {
  for (let i = 0; i < BIN_EDGES.length; i++) if (w >= BIN_EDGES[i][0] && w <= BIN_EDGES[i][1]) return i;
  return -1;
}

// Share of pairs in each weight bin that are hyperlinked (either direction),
// under one setting; pairs with weight 0 under that setting drop out.
export function binShares(pairs, key) {
  const n = BIN_EDGES.map(() => 0), linked = BIN_EDGES.map(() => 0);
  for (const p of pairs) {
    const b = binOf(weightOf(p, key));
    if (b < 0) continue;
    n[b] += 1;
    if (p.h) linked[b] += 1;
  }
  return n.map((k, i) => ({ n: k, linked: linked[i], share: k ? linked[i] / k : null }));
}

// Precision of the co-mention network under one setting: share of pairs with
// weight >= 1 that are hyperlinked, and how many text-only pairs it has.
export function summary(pairs, key) {
  const live = pairs.filter((p) => weightOf(p, key) > 0);
  const both = live.filter((p) => p.h).length;
  return { pairs: live.length, both, textOnly: live.length - both, precision: live.length ? both / live.length : null };
}

// Hand label x automatic guess (handLabels.*.cross in the JSON).
export function crossTab(rows, order) {
  const out = {};
  for (const h of order) {
    out[h] = {};
    for (const g of order) out[h][g] = 0;
  }
  for (const r of rows) out[r.hand][r.guess] += 1;
  return out;
}

// Fate codes in week7_evidence.json, one letter per construction row.
export const FATE = { B: "both", T: "text only", L: "link only", N: "neither", U: "page not mapped" };

// Hyperlink direction between two page indices from the directed link list.
export function directionOf(linkSet, a, b) {
  const ab = linkSet.has(`${a}>${b}`), ba = linkSet.has(`${b}>${a}`);
  return ab && ba ? "both" : ab ? "ab" : ba ? "ba" : "none";
}

// Fixed vertical jitter for a pair, so dots never jump when a toggle changes.
export function jitter(a, b) {
  const h = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return h - Math.floor(h) - 0.5;
}
