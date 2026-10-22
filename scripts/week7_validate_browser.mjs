// Validates the in-browser Week 7 computations (src/js/week7_core.js) against
// the Python pipeline's output (data/processed/week7.json, week7_evidence.json):
//   - the share hyperlinked in each weight bin, for all four provenance x list settings
//   - precision and the text-only count of each setting
//   - both hand-label x automatic-guess cross-tabs
//   - the hyperlink direction of every pair, from the shipped directed link list
//   - every pair the hero can show has evidence sentences, and every fate code is known
// Usage: node scripts/week7_validate_browser.mjs   (or: npm run validate:week7)
// Prints a JSON report and exits non-zero on any mismatch.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SETTINGS, binShares, summary, crossTab, directionOf, FATE } from "../src/js/week7_core.js";

const load = (name) => JSON.parse(readFileSync(fileURLToPath(new URL(`../data/processed/${name}`, import.meta.url)), "utf8"));
const d = load("week7.json");
const e = load(d.meta.evidenceFile);
const pairs = d.pairs;
const failures = [];
const close = (a, b) => (a == null && b == null) || Math.abs(a - b) < 6e-4;

const bins = [];
for (const key of Object.keys(SETTINGS)) {
  const got = binShares(pairs, key), want = d.null.settings[key].bins;
  got.forEach((g, i) => {
    const ok = g.n === want[i].n && g.linked === want[i].linked && close(g.share, want[i].share);
    if (!ok) failures.push(`bin ${key} ${want[i].bin}`);
  });
  bins.push({ key, ok: got.every((g, i) => g.n === want[i].n) });
}
const prs = [];
for (const [key, py] of [["all|kept", "all|kept"], ["all|dropped", "all|dropped"], ["third|kept", "third|kept"], ["third|dropped", "third|dropped"]]) {
  const got = summary(pairs, key), want = d.comparison.pr[py];
  const ok = got.pairs === want.pairs && got.both === want.both && close(got.precision, want.precision);
  prs.push({ key, browser: got, python: want, ok });
  if (!ok) failures.push(`summary ${key}`);
}
const H = d.handLabels;
const textRows = pairs.filter((p) => p.hand).map((p) => ({ hand: p.hand, guess: p.guess }));
const ctT = crossTab(textRows, Object.keys(H.textLabels));
const ctL = crossTab(H.link.rows, Object.keys(H.linkLabels));
const same = (a, b) => Object.keys(b).every((h) => Object.keys(b[h]).every((g) => a[h][g] === b[h][g]));
if (textRows.length !== H.text.n) failures.push("text sample size");
if (!same(ctT, H.text.cross)) failures.push("text cross-tab");
if (!same(ctL, H.link.cross)) failures.push("link cross-tab");
const links = new Set(d.links.map(([s, t]) => `${s}>${t}`));
let dirs = 0;
for (const p of pairs) {
  dirs += 1;
  if (directionOf(links, p.a, p.b) !== p.dir) failures.push(`direction ${p.a}-${p.b}`);
  if ((p.dir !== "none") !== p.h) failures.push(`h vs dir ${p.a}-${p.b}`);
  const ev = e.pairs[`${p.a}-${p.b}`];
  if (!ev || ev.n !== p.w || !ev.s.length) failures.push(`evidence ${p.a}-${p.b}`);
  const f = e.fates[`${p.a}-${p.b}`];
  if (!f || f[0] !== (p.h ? "B" : "T")) failures.push(`fate ${p.a}-${p.b}`);
}
for (const f of Object.values(e.fates)) if ([...f].some((c) => !FATE[c])) failures.push(`fate code ${f}`);

console.log(JSON.stringify({ checked: { pairs: pairs.length, directions: dirs, fates: Object.keys(e.fates).length }, bins, prs, failures }, null, 1));
if (failures.length) process.exit(1);
