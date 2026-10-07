// Pure computations for the Week 6 page, shared with the Node validator
// (scripts/week6_validate_browser.mjs), which checks each of them against the
// Python pipeline's output. No DOM, no d3.

export const DIST_CATS = ["1", "2", "3", "4", "5+", "unr"];
export const FAR_CATS = new Set(["3", "4", "5+", "unr"]);

// Bits on every contributing term in week6.json: which name definitions count
// it as a name, and whether it is a female pronoun.
export const BIT = { a: 1, b: 2, c: 4, pronoun: 8 };
export const isName = (flags, def) => (flags & BIT[def]) !== 0;

// A pair "survives" masking if it is still in the top k of either page.
// Same rule as rec["fate"] in scripts/week6_analyze.py.
export function fate(ranks, k) {
  return Math.min(...ranks) <= k ? "survive" : "collapse";
}

// The automatic label: names supply at least `cut` of the cosine.
export const nameDriven = (share, cut) => share >= cut;

// Counts for one definition over the close-but-far pairs (summary in the JSON).
export function summarise(pairs, def, cut, k) {
  const far = pairs.filter((p) => p.far);
  return {
    nFar: far.length,
    nameDriven: far.filter((p) => nameDriven(p.share[def], cut)).length,
    survive: far.filter((p) => fate(p.rank[def], k) === "survive").length,
    collapse: far.filter((p) => fate(p.rank[def], k) === "collapse").length,
  };
}

// Hand label x automatic label (handLabels.cross in the JSON).
export function crossTab(pairs, def, cut, order) {
  const out = {};
  for (const l of order) out[l] = { name: 0, notName: 0 };
  for (const p of pairs) {
    if (!p.far) continue;
    out[p.hand][nameDriven(p.share[def], cut) ? "name" : "notName"] += 1;
  }
  return out;
}

// A cosine as a stacked bar: the listed terms' contributions, then whatever the
// unlisted terms add. Contributions are exact per-term products of unit vectors,
// so they add up to the cosine; the remainder is never negative.
export function segments(terms, cos, def) {
  let x = 0;
  const segs = terms.map(([term, value, flags]) => {
    const s = { term, value, x0: x, name: def ? isName(flags, def) : false, pronoun: isName(flags, "pronoun") };
    x += value;
    return s;
  });
  const rest = Math.max(0, cos - x);
  return { segs, rest, total: x + rest };
}

// Fixed horizontal jitter inside a distance column, so dots never jump when a
// control changes.
export function jitter(a, b) {
  const h = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return (h - Math.floor(h)) - 0.5;
}
